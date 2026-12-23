/** 법인 고르기(시안 화면 C1 ~ C4 · SplitCorp — 결정 50 · 51) — 위 조작 줄의 단추 하나. 한 법인을 고른 동안만 옆에 ✕. 묶음이 법인 하나뿐이면 이름만. */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Ic } from './icons.jsx';
import { usePop } from './Pop.jsx';
import { int, statOf, countOf } from './svcTreeText.js';
import { PICK_FIND_AT } from './svcTreeCorp.js';

const ALL = '전체 법인';

function Opt({ on, all = false, name, sub, warn, n, bm, onPick }) {
  return (
    <button type="button" role="option" aria-selected={on} className={`svp-opt${on ? ' on' : ''}${all ? ' all' : ''}`} title={all ? `${name} · ${sub}` : name} onClick={onPick}>
      {on ? <Ic n="check" w={2.6} /> : <span className="ck" />}<span className="nm">{name}</span>
      {sub ? <span className="svp-os">{sub}</span> : null}{warn ? <span className="svp-os w">{warn}</span> : null}
      <span className={`ct${n == null ? ' no' : ''}`}>{n == null ? '—' : bm ? <><i>물리</i> {int(n)}</> : <>{int(n)} <i>VM</i></>}</span>
    </button>
  );
}

export function CorpList({ data, lay, view, off, narrow, onPick, onClose }) {
  const ref = useRef(null); const [q, setQ] = useState(''); const word = q.trim().toLowerCase(); const real = lay.groups.filter((g) => !g.none).length; const okAll = (data.vcs || []).some((v) => v.state === 'ok');
  const style = usePop(ref, '.svp-cpb', onClose, { narrow });
  // 열면 지금 고른 줄이 목록 안에 보이고, 초점은 찾기 칸(없으면 그 줄)에 둔다
  useLayoutEffect(() => {
    const box = ref.current; const ls = box?.querySelector('.ls'); const on = ls?.querySelector('.svp-opt.on'); if (on && on.offsetTop + on.offsetHeight > ls.scrollTop + ls.clientHeight) ls.scrollTop = on.offsetTop - ls.clientHeight / 2;
    (box?.querySelector('input') || on || ls?.querySelector('.svp-opt'))?.focus({ preventScroll: true });
  }, []);
  const key = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return; const list = [...ref.current.querySelectorAll('.svp-opt')]; const i = list.indexOf(document.activeElement); if (!list.length || (i < 0 && e.key !== 'ArrowDown')) return;
    e.preventDefault(); list[e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  };
  const bm = view === 'bm'; const count = (s) => countOf(statOf(s, { view, off }), view); const list = word ? lay.groups.filter((g) => (g.none ? g.label : g.name || g.label).toLowerCase().includes(word)) : lay.groups;
  return (
    <div ref={ref} className="svp-pop svp-cpop" style={style} role="dialog" aria-label="법인 고르기" onKeyDown={key}>
      {real >= PICK_FIND_AT ? <label className="fd"><span className="svp-vh">법인 이름 찾기</span><Ic n="find" w={2.2} /><input type="search" value={q} onChange={(e) => setQ(e.target.value.slice(0, 128))} placeholder="법인 이름 찾기" /></label> : null}
      <div className="svp-sc ls" role="listbox" aria-label="법인">
        <Opt on={!lay.cur} all name={ALL} sub={`법인 ${int(real)}곳 · vCenter ${int((data.vcs || []).length)}곳`} n={okAll ? count(data.total) : null} bm={bm} onPick={() => onPick(null)} /><div className="hr" aria-hidden="true" />
        {list.map((g) => <Opt key={g.id} on={lay.cur?.id === g.id} name={g.label} sub={narrow && g.short ? '' : `vCenter ${int(g.n)}곳`} warn={g.short} n={g.off ? null : count(g.s)} bm={bm} onPick={() => onPick(g)} />)}
        {word && !list.length ? <div className="svp-no">‘{q.trim()}’ 에 맞는 법인이 없습니다</div> : null}
      </div>
      <div className="ft">순서는 포탈의 법인 표시 순서입니다.{lay.empty ? ` vCenter 가 없는 법인 ${int(lay.empty)}곳은 목록에 없습니다.` : ''}</div>
    </div>
  );
}

/** 단추(와 ✕). open 은 조작 줄이 들고 있다 — 목록은 조작 줄의 자리 기준으로 뜬다. */
export function CorpButton({ lay, open, onOpen, onPick }) {
  if (lay.only) return <span className="svp-cpn" title={lay.only.label}><Ic n="corp" /><span className="nm">{lay.only.label}</span></span>;
  if (!lay.grouped) return null; const name = lay.cur ? lay.cur.label : ALL;
  return (
    <span className="svp-cp">
      <button type="button" className="svp-bt cp svp-cpb" aria-haspopup="dialog" aria-expanded={open} aria-label={`법인 고르기 — 지금 ${name}`} title={name} onClick={() => onOpen(!open)}><Ic n="corp" /><span className="nm">{name}</span><Ic n="chev" s={12} w={2.4} /></button>
      {lay.cur ? <button type="button" className="svp-bt x" aria-label="전체 법인으로" title="전체 법인으로" onClick={(e) => { e.currentTarget.previousElementSibling?.focus({ preventScroll: true }); onPick(null); }}><Ic n="close" s={12} w={2.4} /></button> : null}
    </span>
  );
}
