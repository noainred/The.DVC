/** 법인 고르기(시안 화면 C1 ~ C4 — 결정 50 · 51) — 위 요약의 머리 글 앞. 늘 보이는 것은 단추 하나, 한 법인을 고른 동안만 옆에 ✕. 묶음이 법인 하나뿐이면 이름만. */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ic } from './icons.jsx';
import { int, statOf, countOf } from './svcTreeText.js';
import { PICK_FIND_AT } from './svcTreeCorp.js';

const ALL = '전체 법인';

function Opt({ on, name, sub, warn, n, bm, onPick }) {
  return (
    <button type="button" role="option" aria-selected={on} className={`svt-opt${on ? ' on' : ''}`} title={name} onClick={onPick}>
      {on ? <Ic n="check" w={2.6} /> : <span className="ck" />}<span className="nm">{name}</span>
      {sub ? <span className="svt-sb">{sub}</span> : null}{warn ? <span className="svt-sb w">{warn}</span> : null}
      <span className={`ct${n == null ? ' no' : ''}`}>{n == null ? '—' : bm ? <><i>물리</i> {int(n)}</> : <>{int(n)} <i>VM</i></>}</span>
    </button>
  );
}

export function CorpList({ data, lay, view, off, narrow, onPick, onClose }) {
  const ref = useRef(null); const [q, setQ] = useState(''); const word = q.trim().toLowerCase(); const real = lay.groups.filter((g) => !g.none).length; const okAll = (data.vcs || []).some((v) => v.state === 'ok');
  useEffect(() => {
    const box = ref.current; const opener = box?.parentNode.querySelector('.svt-cpb');
    const out = (e) => { if (box && !box.contains(e.target) && !opener?.parentNode.contains(e.target)) onClose(); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', out); document.addEventListener('focusin', out); document.addEventListener('keydown', esc);   // focusin — Tab 으로 나가도 닫는다(열린 채면 초점이 목록에 가려진 칸으로 간다)
    // 닫으면 초점을 연 단추로 돌려준다 — 바깥의 다른 칸을 눌러 닫은 것이면 그 칸에 둔다
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('focusin', out); document.removeEventListener('keydown', esc); if (document.activeElement === document.body) opener?.focus({ preventScroll: true }); };
  }, [onClose]);
  // 열면 지금 고른 줄이 목록 안에 보이고, 초점은 찾기 칸(없으면 그 줄)에 둔다
  useLayoutEffect(() => {
    const box = ref.current; const ls = box?.querySelector('.ls'); const on = ls?.querySelector('.svt-opt.on'); if (on && on.offsetTop + on.offsetHeight > ls.scrollTop + ls.clientHeight) ls.scrollTop = on.offsetTop - ls.clientHeight / 2;
    (box?.querySelector('input') || on || ls?.querySelector('.svt-opt'))?.focus({ preventScroll: true });
  }, []);
  const key = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return; const list = [...ref.current.querySelectorAll('.svt-opt')]; const i = list.indexOf(document.activeElement); if (!list.length || (i < 0 && e.key !== 'ArrowDown')) return;
    e.preventDefault(); list[e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
  };
  const bm = view === 'bm'; const count = (s) => countOf(statOf(s, { view, off }), view); const list = word ? lay.groups.filter((g) => (g.none ? g.label : g.name || g.label).toLowerCase().includes(word)) : lay.groups;
  return (
    <div ref={ref} className="svt-cpop" role="dialog" aria-label="법인 고르기" onKeyDown={key}>
      {real >= PICK_FIND_AT ? <label className="fd"><span className="svt-vh">법인 이름 찾기</span><Ic n="find" w={2.2} /><input type="search" value={q} onChange={(e) => setQ(e.target.value.slice(0, 128))} placeholder="법인 이름 찾기" /></label> : null}
      <div className="svt-sc ls" role="listbox" aria-label="법인">
        <Opt on={!lay.cur} name={ALL} sub={`법인 ${int(real)}곳 · vCenter ${int((data.vcs || []).length)}곳`} n={okAll ? count(data.total) : null} bm={bm} onPick={() => onPick(null)} /><div className="hr" aria-hidden="true" />
        {list.map((g) => <Opt key={g.id} on={lay.cur?.id === g.id} name={g.label} sub={narrow && g.short ? '' : `vCenter ${int(g.n)}곳`} warn={g.short} n={g.off ? null : count(g.s)} bm={bm} onPick={() => onPick(g)} />)}
        {word && !list.length ? <div className="svt-none">‘{q.trim()}’ 에 맞는 법인이 없습니다</div> : null}
      </div>
      <div className="ft">순서는 포탈의 법인 표시 순서입니다.{lay.empty ? ` vCenter 가 없는 법인 ${int(lay.empty)}곳은 목록에 없습니다.` : ''}</div>
    </div>
  );
}

/** 단추(와 ✕). open 은 요약이 들고 있다 — 목록은 요약의 자리 기준으로 뜬다. */
export function CorpButton({ lay, open, onOpen, onPick }) {
  if (lay.only) return <span className="svt-cpn" title={lay.only.label}><Ic n="corp" /><span>{lay.only.label}</span></span>;
  if (!lay.grouped) return null; const name = lay.cur ? lay.cur.label : ALL;
  return (
    <span className="svt-cp">
      <button type="button" className={`svt-cpb${lay.cur || open ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`법인 고르기 — 지금 ${name}`} title={name} onClick={() => onOpen(!open)}><Ic n="corp" /><span>{name}</span><Ic n="chev" s={12} w={2.4} /></button>
      {lay.cur ? <button type="button" className="svt-cpx" aria-label="전체 법인으로 돌아가기" title="전체 법인으로 돌아가기" onClick={(e) => { e.currentTarget.previousElementSibling?.focus({ preventScroll: true }); onPick(null); }}><Ic n="close" s={13} w={2.4} /></button> : null}
    </span>
  );
}
