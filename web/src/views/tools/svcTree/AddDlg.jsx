/** 찾아서 넣기(시안 화면 7) — 물리 서버 · VM. 이 폴더가 든 법인의 장비만 나온다(서버가 찾기 · 넣기 두 요청 모두에서 막는다). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { Loading } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { Ic, FolderIc, SortBtn } from './icons.jsx';
import { Dlg } from './SetDialogs.jsx';
import { API, int, cmpBy, stateOf, failText } from './svcTreeText.js';
import { splitTyped, wordsOf, markParts, addColumns, addMinWidth, addHints, atCorp, scopeText, placeOf, addSortValue, carryText, olderRev, lostText, q } from './svcSetText.js';

const K = {
  bm: { title: '물리 서버 넣기', thing: '서버', obj: '서버를', icon: 'server', foot: '다른 폴더에 든 서버를 고르면 그쪽에서 빠지고 이리로 옵니다 — 한 서버는 한 폴더에만 있습니다.' },
  vm: { title: 'VM 찾아 넣기', thing: 'VM', obj: 'VM 을', icon: 'vm', foot: '넣은 VM 은 포탈에서만 이 폴더로 옵니다 — vCenter 의 폴더는 그대로입니다. 설정의 ‘바꾼 곳’ 에 남아 되돌릴 수 있습니다.' },
};
const EMPTY = { addr: 'iDRAC 주소를 읽지 못함', sip: 'OS 접속 주소 등록 없음', tag: '서비스 태그를 읽지 못함', hn: '게스트가 알려 주지 않음', ip: 'IP 없음', model: '모델을 읽지 못함' };
export const Mark = ({ text, words }) => markParts(text, words).map(([s, on], i) => (on ? <mark key={i}>{s}</mark> : s));
const Val = ({ r, k, words }) => (r[k] ? <><Mark text={r[k]} words={words} />{k === 'ip' && r.ipN > 1 ? ` 외 ${int(r.ipN - 1)}` : ''}</> : <span className="nv" title={EMPTY[k]}>—</span>);
function Place({ r, short }) {
  const p = placeOf(r);
  if (p.t !== 'at') return <span className={`sva-pl ${p.t}`}>{p.t === 'here' ? (short ? '이미 있음' : '이미 이 폴더에 있음') : p.text}</span>;
  return <span className="sva-pl" title={p.text}><FolderIc s={13} /><span className="tx">{p.text}</span>{p.hidden ? <span className="svs-tag">뺌</span> : null}</span>;
}
const Power = ({ r }) => { const s = stateOf({ ...r, t: 'vm' }); return <span className="sva-pw"><i aria-hidden="true" style={s.color ? { background: s.color } : { border: '1px solid #6f7f9c' }} />{s.text}</span>; };
export const useNarrow = () => {
  const [v, setV] = useState(() => window.innerWidth <= 640);
  useEffect(() => { const on = () => setV(window.innerWidth <= 640); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return v;
};

/**
 * 찾기 하나 — 물리 서버 · VM · 스토리지 · 네트워크 장비 창이 함께 쓴다(말 나누기 · 늦게 온 응답 버리기 · 정렬 · 고르기). sortOf(줄, 칸) = 정렬 값.
 *   stale = 보낸 것이 '그 사이 바뀜' 으로 거절된 횟수 — 오를 때마다 고른 것을 비우고 다시 찾는다(옛 목록에서 고른 것을 새 번호로 보내면 남이 옮긴 것을 말없이 덮는다). 고른 줄마다 받은 때의 판(rev)을 함께 적는다. lost = 그렇게 비운 수(다시 고르면 0) — 말하지 않으면 ‘3대 넣기’ 가 말없이 1대만 넣는다.
 */
export function useFind({ kind, node, stale = 0, busy, sortOf }) {
  const run = useLatest(); const box = useRef(null);
  const [chips, setChips] = useState([]); const [text, setText] = useState(''); const [res, setRes] = useState(null); const [err, setErr] = useState(null); const [sort, setSort] = useState(null); const [picked, setPicked] = useState(() => new Map()); const [nonce, setNonce] = useState(0); const [lost, setLost] = useState(0);
  const words = useMemo(() => wordsOf(chips, text), [chips, text]); const ask = words.join(' ');
  // 열자마자 한 번(빈 말) — 어느 법인인지와 이 계정에 보이는 칸을 받는다. 그 뒤로는 적다가 잠깐 멈추면 찾는다
  useEffect(() => {
    const go = () => { run(fetchJson(`${API}/search`, { kind, vc: node.vc, k: node.k, q: ask || undefined }), (d) => { setRes({ ...d, ask, stale }); setErr(null); }, (e) => { setErr(e); }); };
    if (!ask) { go(); return undefined; } const t = setTimeout(go, 300); return () => clearTimeout(t);
  }, [ask, kind, node.vc, node.k, stale, nonce, run]);
  const had = useRef(0); had.current = picked.size;
  useEffect(() => { if (stale) { setLost(had.current); setPicked(new Map()); box.current?.focus(); } }, [stale]);   // 고른 것이 없어지면 ‘넣기’ 가 잠겨 초점이 창 밖으로 떨어진다 — 찾는 칸으로
  const type = (v) => { const s = splitTyped(chips, v); setChips(s.chips); setText(s.text); };
  const paste = (e) => { const v = e.clipboardData?.getData('text') || ''; if (!/[\s,]/.test(v.trim())) return; e.preventDefault(); const a = e.target.selectionStart ?? text.length; const b = e.target.selectionEnd ?? text.length; type(`${text.slice(0, a)}${v}${text.slice(b)} `); };
  const key = (e) => { if (e.key === 'Backspace' && !text && chips.length) { e.preventDefault(); setText(chips[chips.length - 1]); setChips(chips.slice(0, -1)); } };
  const clear = () => { setChips([]); setText(''); box.current?.focus(); }; const drop = (i) => { setChips(chips.filter((_, j) => j !== i)); box.current?.focus(); };

  const now = res && res.ask === ask && res.stale === stale ? res : null; const ready = !!ask && !!now && !err; const tokens = now?.tokens || []; const missed = useMemo(() => new Set(now?.missed || []), [now]);
  const rows = useMemo(() => { const list = ready ? now.rows || [] : []; return sort ? [...list].map((r, i) => [r, sortOf(r, sort.k), i]).sort((a, b) => cmpBy(a[1], b[1], sort.dir) || a[2] - b[2]).map((x) => x[0]) : list; }, [ready, now, sort, sortOf]);
  const flip = (r) => { if (r.here || r.dup || busy) return; setLost(0); setPicked((m) => { const n = new Map(m); if (n.has(r.key)) n.delete(r.key); else n.set(r.key, { ...r, rev: now.rev }); return n; }); };
  const many = words.length > 1; const cut = ready && tokens.length < new Set(words.map((w) => w.toLowerCase())).size ? tokens.length : 0;
  const none = ready && now.total === 0; const more = ready && now.total > (now.rows || []).length;   // 다 보이지 못할 때는 ‘맞는 서버 N’ 대신 ‘N대 중 M대’ 로 적는다(시안)
  const again = () => { setErr(null); setNonce((n) => n + 1); box.current?.focus(); };   // 실패한 찾기를 같은 말로 다시 — 말을 고쳤다 되돌리지 않아도 되게
  return { box, again, busy, lost, chips, text, words, ask, type, paste, key, clear, drop, res, err, now, ready, tokens, missed, rows, sort, setSort, picked, flip, many, cut, none, more };
}
/** 찾는 칸 — 적은 말은 조각(칩)으로. 못 찾은 말은 붉은 테. 보내는 동안은 잠근다: 거절되면 초점이 고칠 칸으로 가는데, 그때 치던 글자가 그 칸에 섞인다. */
export function FindBox({ f, hint }) {
  return (
    <label className="sva-q"><span className="svt-vh">찾을 말</span><Ic n="find" s={16} style={{ color: '#8b9bb4' }} />
      {f.chips.map((w, i) => <span key={w} className={`sva-tk sva-mono${f.missed.has(w.toLowerCase()) ? ' no' : ''}`}>{w}<button type="button" aria-label={`${w} 지우기`} disabled={f.busy} onClick={(e) => { e.preventDefault(); f.drop(i); }}><Ic n="close" s={11} w={2.4} style={{ opacity: .7 }} /></button></span>)}
      <input ref={f.box} data-first type="search" value={f.text} placeholder={f.chips.length ? '' : hint} autoComplete="off" spellCheck={false} disabled={f.busy} onChange={(e) => f.type(e.target.value)} onPaste={f.paste} onKeyDown={f.key} />
      {f.ask ? <button type="button" className="sva-x" style={{ width: 26, height: 26 }} aria-label="지우기" disabled={f.busy} onClick={(e) => { e.preventDefault(); f.clear(); }}><Ic n="close" s={14} w={2.2} /></button> : null}
    </label>
  );
}

/** 찾기가 실패했을 때 — 까닭과 ‘다시 찾기’. 공용 오류 상자(ErrorBox)를 쓰지 않는다: 그 상자의 ‘다시 시도’ 와 연결 회복은 쪽을 새로 고쳐 창에 적은 글을 지운다. */
export const FindErr = ({ f }) => <div className="sva-msg" role="alert"><div className="svs-er">찾지 못했습니다 — {failText(f.err)}</div><div><button type="button" className="svs-b" onClick={f.again}>다시 찾기</button></div></div>;

/** onGo(keys, rev) 의 rev = 고른 줄을 받은 때의 판 가운데 가장 오래된 것. */
export function AddDlg({ kind, node, path, busy, error, stale = 0, onClose, onGo }) {
  const c = K[kind]; const narrow = useNarrow(); const f = useFind({ kind, node, stale, busy, sortOf: addSortValue });
  const { words, ask, res, err, now, ready, tokens, missed, rows, sort, setSort, picked, flip, many, cut, none, more } = f;
  const show = res?.show; const cols = addColumns(kind, show, !!res?.corp?.multi); const [ph, hint] = addHints(kind, show);
  const n = picked.size; const over = res?.batch > 0 && n > res.batch; const carry = carryText([...picked.values()], node.n);
  const boxOf = (r) => <input type="checkbox" aria-label={`${r.n} 고르기`} checked={picked.has(r.key)} disabled={!!r.here || !!r.dup || busy} title={r.dup ? '같은 식별값을 가진 VM 이 둘 있어 고를 수 없습니다' : undefined} onChange={() => flip(r)} onClick={(e) => e.stopPropagation()} />;
  const cls = (r) => (r.here || r.dup ? 'dis' : picked.has(r.key) ? 'on' : '');

  const table = narrow ? (
    <div className={`sva-list ${kind}`} tabIndex={0} aria-label={`찾은 ${c.thing}`}>
      {rows.map((r, i) => (
        <label key={r.dup ? `${r.key}|${i}` : r.key} className={`sva-it ${cls(r)}`}>{boxOf(r)}
          <span className="ib"><span className="i1"><b><Mark text={r.n} words={tokens} /></b>{r.hv ? <span style={{ opacity: 0.65, fontWeight: 400 }}> Hyper-V</span> : null}<Place r={r} short /></span>
            {kind === 'vm' ? <span className="i2"><span><i>호스트 이름</i> <Val r={r} k="hn" words={tokens} /></span><span className="sva-mono"><i>IP</i> <Val r={r} k="ip" words={tokens} /></span>{r.vc ? <span><i>vCenter</i> {r.vc}</span> : null}</span>
              : <>{show?.addr ? <span className="i2 sva-mono"><span><i>iDRAC</i> <Val r={r} k="addr" words={tokens} /></span><span><i>서비스 IP</i> <Val r={r} k="sip" words={tokens} /></span></span> : null}
                <span className="s"><Val r={r} k="model" words={tokens} />{show?.tag ? <> · <Val r={r} k="tag" words={tokens} /></> : null}{r.vc ? ` · ${r.vc}` : ''}</span></>}
          </span></label>
      ))}
    </div>
  ) : (
    <div className="sva-list" tabIndex={0} aria-label={`찾은 ${c.thing}`}>
      <STable sortable={false} className="sva-t" style={{ minWidth: addMinWidth(cols) }}>
        <thead><tr><th style={{ width: 36 }}><span className="svt-vh">고르기</span></th>{cols.map(([k, label, w]) => <th key={k} style={w ? { width: w } : undefined} aria-sort={sort?.k === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}><SortBtn k={k} label={label} sort={sort} onSort={setSort} size={11} /></th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.dup ? `${r.key}|${i}` : r.key} className={cls(r)} onClick={() => flip(r)}>
              <td>{boxOf(r)}</td>
              {cols.map(([k]) => (k === 'at' ? <td key={k}><Place r={r} short={!show?.addr && kind === 'bm'} /></td> : k === 'st' ? <td key={k}><Power r={r} /></td> : k === 'n' ? <td key={k} className="nm" title={r.n}><Mark text={r.n} words={tokens} />{r.hv ? <span style={{ opacity: 0.65, fontWeight: 400 }}> Hyper-V</span> : null}</td>
                : k === 'vc' ? <td key={k} title={r.vc}>{r.vc}</td> : <td key={k} className={k === 'model' || k === 'hn' ? '' : 'sva-mono'} title={r[k] || undefined}><Val r={r} k={k} words={tokens} /></td>))}
            </tr>
          ))}
        </tbody>
      </STable>
    </div>
  );
  const at = atCorp(res?.corp); const thing = c.thing;
  return (
    <Dlg label={c.title} onClose={onClose} busy={busy} className="sva">
      <div className="sva-h">
        <span className="ic" aria-hidden="true"><Ic n={c.icon} s={18} /></span>
        <div style={{ flex: '1 1 auto', minWidth: 0 }}><h3>{c.title}</h3>{narrow ? null : <div className="s" style={{ marginTop: 2 }}>{q(node.n)} 에 넣을 {c.obj} 찾아서 고릅니다.</div>}</div>
        <button type="button" className="sva-x" aria-label="닫기" disabled={busy} onClick={onClose}><Ic n="close" s={16} w={2.2} /></button>
      </div>
      <div className="sva-sc">
        {res?.corp ? <span className="sva-scope"><Ic n="lock" s={13} w={2.2} /><span>{scopeText(res.corp)}</span></span> : null}
        <span className="s svs-2" title={path.join(' › ')}>넣을 곳: {(narrow ? path.slice(1) : path).join(' › ')}</span>
      </div>
      <FindBox f={f} hint={ph} />
      {narrow ? null : <div className="s sva-hint">{hint}</div>}
      {err ? <FindErr f={f} />
        : !ask ? <div className="sva-msg"><div className="s">찾을 말을 적으면 결과가 나옵니다. 창을 열자마자 {thing} 전체를 펼치지 않습니다 — 법인 하나에 {thing === 'VM' ? 'VM 이' : '서버가'} 수백 대일 수 있습니다.</div></div>
          : !ready ? <div className="sva-msg"><Loading /></div>
            : <>
              {many ? <div className="sva-cnt" style={{ fontSize: 13 }}><span><b>{int(tokens.length - missed.size)}개 찾음</b> {missed.size ? <span className="s">· {int(missed.size)}개 못 찾음</span> : null}</span></div>
                : none || more ? null : <div className="sva-cnt"><b>맞는 {thing} <span>{int(now.total)}</span></b>{n ? <span className="s">{int(n)}대 고름</span> : null}</div>}
              {more ? <div className="sva-msg" style={many ? { paddingTop: 6 } : undefined}><div><b>맞는 {thing} {int(now.total)}대</b> 중 {int(now.rows.length)}대를 보이고 있습니다. <span className="s">말을 더 적어 좁혀 주세요. 한 번에 보이는 수는 서버가 정한 한도입니다.</span></div></div> : null}
              {none ? <div className="sva-msg"><div>{many ? `적은 말에 맞는 ${thing}${thing === 'VM' ? ' 이' : '가'} ${at} 없습니다.` : `${q(words[0])} 에 맞는 ${thing}${thing === 'VM' ? ' 이' : '가'} ${at} 없습니다.`}</div><div className="s">다른 법인의 {thing}{thing === 'VM' ? ' 은' : '는'} 여기에 나오지 않습니다. 이름이나 주소의 일부만 적어도 찾습니다.</div></div> : table}
              {many && missed.size && !none ? <div className="sva-nb bad"><Ic n="info" s={15} /><span>못 찾은 것 — <span className="sva-mono">{[...missed].join(' · ')}</span>. {at} 그런 {thing}{thing === 'VM' ? ' 이' : '가'} 없습니다.</span></div> : null}
              {cut ? <div className="sva-nb bad"><Ic n="info" s={15} /><span>한 번에 찾을 수 있는 말은 {int(cut)}개까지입니다. 뒤에 적은 말은 찾지 않았습니다 — 나눠서 찾아 주세요.</span></div> : null}
            </>}
      {carry ? <div className="sva-nb"><Ic n="move" s={15} style={{ color: '#93c5fd' }} /><span><b>{carry[0]}</b>{carry[1]}</span></div> : null}
      {over ? <div className="sva-nb bad" role="alert"><Ic n="info" s={15} /><span>한 번에 {int(res.batch)}대까지 넣을 수 있습니다.</span></div> : null}
      {error ? <div className="sva-nb bad" role="alert"><Ic n="info" s={15} /><span>{error}{f.lost ? ` ${lostText(f.lost)}` : ''}</span></div> : null}
      <div className="sva-f">
        {narrow ? null : <span className="s">{c.foot}</span>}
        <span className="bt"><button type="button" className="svs-b" disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b p" disabled={busy || !n || over || !!err} onClick={() => onGo([...picked.keys()], olderRev(...[...picked.values()].map((r) => r.rev)))}>{n ? `${int(n)}대 넣기` : '넣기'}</button></span>
      </div>
    </Dlg>
  );
}
