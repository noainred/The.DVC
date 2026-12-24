/**
 * 스토리지 · 네트워크 장비 직접 넣기(시안 README 15 · 16절 — SplitSetGearHand · SplitSetGearAdd · 400px 둘) — 넣기 창 · ‘고치기’ 창 · 고른 폴더 칸의 목록.
 *   넣기 창의 찾기는 물리 서버 · VM 창과 같은 것 하나(AddDlg.jsx useFind)다. 위에서 고른 것과 아래에 적은 것을 요청 하나로 함께 보낸다(결정 93).
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import './svcSetGear.css';
import { Loading } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { Ic, FolderIc2, SortBtn } from './icons.jsx';
import { Dlg } from './SetDialogs.jsx';
import { Mark, FindBox, FindErr, useFind, useNarrow } from './AddDlg.jsx';
import { int } from './svcTreeText.js';
import { addMinWidth, atCorp, scopeText, olderRev, lostText, q } from './svcSetText.js';
import { GEAR, HAND_TAG, HAND_EMPTY, gearRows, gearSub, gearTitle, gearNote, goneText, gearIntro, gearHints, gearColumns, basisOf, gearPlace, gearSortValue, gearNone, issueTexts, handStarted, handReady, handMissing, handBody, handOf, nameKey, sameName, sameHand, touchHand, heldNotes, gearLock, gearHidden, handLaw, handAbout, gearFoot, gearGo } from './svcSetGear.js';

const Tag = () => <span className="svs-tag">{HAND_TAG}</span>;

/** 고른 폴더 칸의 한 줄 묶음 — 직접 넣은 것만. 손으로 적은 것에는 ‘직접 적음’ 과 ‘고치기’. */
export function GearList({ g, own, ownErr, waiting, narrow, busy, error, onRemove, onEdit, onAdd }) {
  const rows = gearRows(own, g); const lost = gearHidden(own, g); const why = (r) => { const t = goneText(r); return t ? ` · ${t}` : ''; };
  return (
    <>
      {ownErr ? <div className="svs-er">목록을 받지 못했습니다.</div> : !own && waiting ? <Loading /> : null}
      {rows.length ? <div className={`svsg-lis${rows.length > 7 ? ' svt-sc svs-scr' : ''}`}>{rows.map((r) => (
        <div key={r.key} className={`svsg-li${r.hand ? ' hand' : ''}`} title={r.hand || r.memo ? gearTitle(r) : undefined}>
          {narrow ? <span className="a">{r.n}{r.hand ? <> <Tag /></> : null} <span className="svs-s">{gearSub(g, r)}{why(r)}</span></span>
            : <><span className="a">{r.n}{r.hand ? <Tag /> : null}</span><span className="svs-s b">{gearSub(g, r)}{why(r)}</span></>}
          {r.hand ? <button type="button" className="svs-b m" disabled={busy} aria-label={`${r.n} 고치기`} onClick={() => onEdit(r)}>고치기</button> : null}
          <button type="button" className="svs-b m" disabled={busy} aria-label={`${r.n} 폴더에서 빼기`} onClick={() => onRemove(r)}>폴더에서 빼기</button>
        </div>))}</div> : null}
      {lost ? <div className="svs-er">{lost}</div> : null}{error}
      <div className="svs-row"><button type="button" className="svs-b p" disabled={busy} onClick={onAdd}>{GEAR[g].title}…</button></div>
      <div className="svs-s">{gearNote(g, { narrow, hand: rows.some((r) => r.hand) })}</div>
    </>
  );
}

/** 적는 칸 넷 — 이름 · 종류(필수) · 모델 · 메모(선택). one = 한 줄에 하나씩(좁은 화면 · ‘고치기’ 창). errs = { name, kind } 비었거나 겹칠 때의 글 · notes = { 칸: 그 사이 남이 바꾼 값 }. */
function HandFields({ v, set, kinds, max, errs = {}, notes = {}, one, busy, first, onEnter }) {
  const id = useId(); const ref = useRef(null); const note = (k) => (notes[k] ? <div className="svs-er" id={`${id}${k}n`} role="status">{notes[k]}</div> : null); const by = (k) => [errs[k] && `${id}${k}e`, notes[k] && `${id}${k}n`].filter(Boolean).join(' ') || undefined;
  const enter = (e) => { if (onEnter && e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } };
  const text = (k, label, must, hint) => (
    <div className={`svsg-f ${k}`}>
      <label className="svsg-l" htmlFor={`${id}${k}`}>{label}<i className={must ? 'must' : ''}>{must ? '필수' : '선택'}</i></label>
      <input id={`${id}${k}`} {...(first && k === 'name' ? { 'data-first': true } : {})} type="text" className="svs-in" value={v[k]} maxLength={max?.[k] || undefined} placeholder={hint} autoComplete="off" spellCheck={false} disabled={busy}
        aria-required={must || undefined} aria-invalid={errs[k] ? true : undefined} aria-describedby={by(k)} onChange={(e) => set({ ...v, [k]: e.target.value })} onKeyDown={enter} />
      {errs[k] ? <div className="svs-er" id={`${id}${k}e`} role="alert">{errs[k]}</div> : null}{note(k)}
    </div>
  );
  return (
    <div ref={ref} className={`svsg-fs${one ? ' one' : ''}`}>
      <div className="svsg-r">
        {text('name', '이름', true)}
        <div className="svsg-f wide">
          <div className="svsg-l" id={`${id}kind`}>종류<i className="must">필수</i></div>
          <div className="svsg-ps" role="radiogroup" aria-labelledby={`${id}kind`} aria-required="true" aria-describedby={by('kind')}>
            {kinds.map((k) => (
              <label key={k} className={`svsg-pi${v.kind === k ? ' on' : ''}${busy ? ' off' : ''}`}>
                <input type="radio" className="svt-vh" name={`${id}k`} value={k} checked={v.kind === k} disabled={busy} onChange={() => set({ ...v, kind: k })} onClick={() => { if (v.kind === k) set({ ...v, kind: '' }); }} />{k}
              </label>
            ))}
          </div>
          {errs.kind ? <div className="svs-er" id={`${id}kinde`} role="alert">{errs.kind}</div> : null}{note('kind')}
        </div>
      </div>
      <div className="svsg-r">{text('model', '모델', false, '적지 않아도 됩니다')}{text('memo', '메모', false, '적지 않아도 됩니다')}</div>
    </div>
  );
}
/** 비어 있는 필수 칸으로 초점을 옮긴다. */
const focusMissing = (el, miss) => { (miss.name ? el?.querySelector('.svsg-f.name input') : el?.querySelector('.svsg-ps input'))?.focus(); };

function Basis({ g, r, short }) {
  const b = basisOf(g, r); if (!b) return <span className="nv">—</span>;
  return <span className="svsg-bs"><span className={`svsg-p ${b.tone}`}>{b.text}</span>{b.why && !short ? <span className="s">{b.why}</span> : null}</span>;
}
function PutAt({ r, short }) {
  const p = gearPlace(r, short); if (p.t !== 'at') return <span className={`sva-pl ${p.t}`}>{p.text}</span>;
  return <span className="sva-pl" title={p.text}><FolderIc2 s={13} /><span className="tx">{p.text}</span></span>;
}
const NONE_TEXT = { model: '모델을 읽지 못함', addr: '관리 주소를 읽지 못함', kind: '종류를 읽지 못함' };
const Cell = ({ r, k, words }) => (r[k] ? <Mark text={r[k]} words={words} /> : <span className="nv" title={r.hand ? '적지 않음' : NONE_TEXT[k]}>—</span>);

/** 넣기 창 — onGo(keys, hand | null, rev). errorCode 'hand-dup' = 적은 이름이 이미 있다(그 까닭은 이름 칸 아래에). */
export function GearDlg({ g, node, path, limits, kinds: all, busy, error, errorCode, stale = 0, onClose, onGo }) {
  const c = GEAR[g]; const narrow = useNarrow(); const sortOf = useCallback((r, k) => gearSortValue(g, r, k), [g]); const f = useFind({ kind: g, node, stale, busy, sortOf });
  const { words, ask, res, err, now, ready, tokens, missed, rows, sort, setSort, picked, flip, many, cut, none, more } = f;
  const kinds = all?.[g] || []; const [open, setOpen] = useState(true); const [hand, setHand] = useState(HAND_EMPTY); const [tried, setTried] = useState(false); const boxRef = useRef(null);
  const [dup, setDup] = useState(null); const sent = useRef('');   // 서버가 거절한 이름과 그 까닭 — 이름을 고치면 지운다
  useEffect(() => { if (error && errorCode === 'hand-dup') { setDup({ name: sent.current, text: error }); setOpen(true); } }, [error, errorCode]);
  useEffect(() => { if (dup) focusMissing(boxRef.current, { name: 1 }); }, [dup]);   // ‘넣기’ 는 이름을 고칠 때까지 잠긴다 — 고칠 칸으로
  const show = res?.show; const cols = gearColumns(g, show); const [ph, hint] = gearHints(g, show, narrow); const issue = issueTexts(res?.issue);
  const started = handStarted(hand); const ready1 = handReady(hand); const same = sameName([...(now?.rows || []), ...picked.values()], hand.name) || (dup && dup.name === nameKey(hand.name) ? dup.text : '');
  const miss = started && !ready1 && tried ? handMissing(hand) : {}; const errs = same ? { ...miss, name: same } : miss;
  const n = picked.size + (ready1 ? 1 : 0); const over = res?.batch > 0 && picked.size > res.batch; const [bold, tail] = gearFoot(g, { picked: picked.size, hand: ready1, narrow });
  // 적다 만 것을 말없이 빼고 넣지 않는다 — 빈 필수 칸을 알리고 그리로 간다
  const go = () => {
    if (started && !ready1) { setTried(true); setOpen(true); const m = handMissing(hand); requestAnimationFrame(() => focusMissing(boxRef.current, m)); return; }
    sent.current = ready1 ? nameKey(hand.name) : ''; onGo([...picked.keys()], ready1 ? hand : null, olderRev(...[...picked.values()].map((r) => r.rev)));
  };
  const boxOf = (r) => <input type="checkbox" aria-label={`${r.n} 고르기`} checked={picked.has(r.key)} disabled={!!r.here || busy} onChange={() => flip(r)} onClick={(e) => e.stopPropagation()} />;
  const cls = (r) => (r.here ? 'dis' : picked.has(r.key) ? 'on' : ''); const sub = g === 'st' ? 'model' : 'kind';

  const table = narrow ? (
    <div className="svsg-its" role="group" aria-label={`찾은 ${c.thing}`}>
      {rows.map((r) => { const b = basisOf(g, r); return (
        <label key={r.key} className={`sva-it ${cls(r)}`}>{boxOf(r)}
          <span className="ib"><span className="i1"><span className="svsg-nm"><b><Mark text={r.n} words={tokens} /></b>{r.hand ? <Tag /> : null}</span><PutAt r={r} short /></span>
            <span className="i2"><span><Cell r={r} k={sub} words={tokens} /></span>{show?.addr && !r.hand ? <span><i>관리 주소</i> <span className="sva-mono"><Cell r={r} k="addr" words={tokens} /></span></span> : null}</span>
            {b && b.tone !== 'hand' ? <span className="i2"><span><i>이 폴더에 이어진 근거</i> <Basis g={g} r={r} short /></span></span> : null}
          </span></label>
      ); })}
    </div>
  ) : (
    <div className="sva-list" tabIndex={0} aria-label={`찾은 ${c.thing}`} style={{ minHeight: Math.min(148, 34 + rows.length * 38) }}>
      <STable sortable={false} className="sva-t" style={{ minWidth: addMinWidth(cols) }}>
        <thead><tr><th style={{ width: 36 }}><span className="svt-vh">고르기</span></th>{cols.map(([k, label, w]) => <th key={k} style={w ? { width: w } : undefined} aria-sort={sort?.k === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}><SortBtn k={k} label={label} sort={sort} onSort={setSort} size={11} /></th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={cls(r)} onClick={() => flip(r)}>
              <td>{boxOf(r)}</td>
              {cols.map(([k]) => (k === 'n' ? <td key={k} className="nm" title={r.hand ? gearTitle(r) : r.n}><span className="svsg-nm"><span className="tx"><Mark text={r.n} words={tokens} /></span>{r.hand ? <Tag /> : null}</span></td>
                : k === 'how' ? <td key={k}><Basis g={g} r={r} /></td> : k === 'put' ? <td key={k}><PutAt r={r} /></td>
                  : <td key={k} className={k === 'addr' ? 'sva-mono' : ''} title={r[k] || undefined}><Cell r={r} k={k} words={tokens} /></td>))}
            </tr>
          ))}
        </tbody>
      </STable>
    </div>
  );
  const at = atCorp(res?.corp); const [none1, none2] = none ? gearNone(g, words, res.corp, issue.length > 0) : ['', ''];
  const count = !err && ready && !many && !none && !more ? <div className="svsg-cnt"><b>맞는 {c.thing} <span>{int(now.total)}</span></b>{picked.size ? <span className="s">{int(picked.size)}대 고름</span> : null}</div> : null;
  return (
    <Dlg label={c.title} onClose={onClose} busy={busy} className="sva svsg" over="svsg-ov">
      <div className="svsg-h">
        <span className="ic" aria-hidden="true"><Ic n={c.icon} s={18} /></span>
        <div style={{ flex: '1 1 auto', minWidth: 0 }}><h3>{c.title}</h3><div className="s" style={{ marginTop: 2 }}>{gearIntro(g, node.n, narrow)}</div></div>
        <button type="button" className="sva-x" aria-label="닫기" disabled={busy} onClick={onClose}><Ic n="close" s={16} w={2.2} /></button>
      </div>
      <div className="svsg-sc">
        {res?.corp ? <span className="sva-scope"><Ic n="lock" s={13} w={2.2} /><span>{scopeText(res.corp)}</span></span> : null}
        <span className="s svs-2" title={path.join(' › ')}>넣을 곳: {path.join(' › ')}</span>
      </div>
      <FindBox f={f} hint={ph} />
      {narrow && none ? null : <div className="s svsg-hint">{hint}</div>}
      {count}
      <div className="svsg-body" {...(narrow ? { tabIndex: 0, role: 'region', 'aria-label': `찾은 ${c.thing} · 적어 넣기` } : {})}>
        {err ? <FindErr f={f} />
          : !ask ? <div className="sva-msg"><div className="s">찾을 말을 적으면 결과가 나옵니다. 창을 열자마자 {c.thing} 전체를 펼치지 않습니다 — 법인 하나에 {c.thing}가 많을 수 있습니다.</div></div>
            : !ready ? <div className="sva-msg"><Loading /></div>
              : <>
                {many ? <div className="svsg-cnt" style={{ fontSize: 13 }}><span><b>{int(tokens.length - missed.size)}개 찾음</b> {missed.size ? <span className="s">· {int(missed.size)}개 못 찾음</span> : null}</span></div> : null}
                {more ? <div className="sva-msg" style={many ? { paddingTop: 6 } : undefined}><div><b>맞는 {c.thing} {int(now.total)}대</b> 중 {int(now.rows.length)}대를 보이고 있습니다. <span className="s">말을 더 적어 좁혀 주세요. 한 번에 보이는 수는 서버가 정한 한도입니다.</span></div></div> : null}
                {none ? <div className="svsg-none"><b>{none1}</b><div className="s">{none2}</div></div> : table}
                {many && missed.size && !none ? <div className="sva-nb bad"><Ic n="info" s={15} /><span>못 찾은 것 — <span className="sva-mono">{[...missed].join(' · ')}</span>. {issue.length ? '' : `${at} 그런 ${c.thing}가 없습니다.`}</span></div> : null}
                {cut ? <div className="sva-nb bad"><Ic n="info" s={15} /><span>한 번에 찾을 수 있는 말은 {int(cut)}개까지입니다. 뒤에 적은 말은 찾지 않았습니다 — 나눠서 찾아 주세요.</span></div> : null}
              </>}
        {issue.map((t) => <div key={t} className="sva-nb bad"><Ic n="info" s={15} /><span>{t}</span></div>)}
        {kinds.length ? (
          <div className="svsg-hw"><div ref={boxRef} className="svsg-hb">
            <div className="svsg-ht">
              <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><Ic n={open ? 'chev' : 'chevR'} s={14} w={2.4} style={{ color: '#9fb0c9' }} /><b>{c.hand}</b></button><Tag />
              {narrow ? null : <span className="s">{handAbout(g)}</span>}
            </div>
            {open ? <>
              {narrow ? <div className="s" style={{ marginTop: -4 }}>{handAbout(g)}</div> : null}
              <HandFields v={hand} set={setHand} kinds={kinds} max={limits?.hand} errs={errs} one={narrow} busy={busy} />
              <div className="s svsg-law"><Ic n="lock" s={13} w={2.2} style={{ color: '#bfdbfe' }} /><span>{handLaw(res?.corp)}</span></div>
            </> : null}
          </div></div>
        ) : null}
      </div>
      {over ? <div className="sva-nb bad out" role="alert"><Ic n="info" s={15} /><span>한 번에 {int(res.batch)}대까지 넣을 수 있습니다.</span></div> : null}
      {same && !open ? <div className="sva-nb bad out" role="alert"><Ic n="info" s={15} /><span>{same}</span></div> : null}
      {error && errorCode !== 'hand-dup' ? <div className="sva-nb bad out" role="alert"><Ic n="info" s={15} /><span>{error}{f.lost ? ` ${lostText(f.lost)}` : ''}</span></div> : f.lost ? <div className="sva-nb bad out" role="status"><Ic n="info" s={15} /><span>{lostText(f.lost)}</span></div> : null}
      <div className="svsg-ft">
        <span className="s">{bold ? <b>{bold}</b> : null}{tail}</span>
        <button type="button" className="svs-b" disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b p" disabled={gearLock({ busy, picked: picked.size, started, over, err: !!err, same })} onClick={go}>{gearGo(n)}</button>
      </div>
    </Dlg>
  );
}

/** ‘고치기’ 창 — 적어 둔 네 칸. 고치면 그 장비를 넣어 둔 모든 폴더에 함께 바뀐다(결정 96). row = 지금 받은 줄(다시 받으면 손대지 않은 칸은 새 값으로 바뀌고, 손댄 칸은 그 아래에 새 값을 적는다) · rev = 그 줄을 받은 때의 판. onGo(hand, rev). */
export function GearEditDlg({ g, row, rev, limits, kinds: all, busy, error, errorCode, onClose, onGo }) {
  const c = GEAR[g]; const [mine, setMine] = useState(null); const [tried, setTried] = useState(false); const [sent, setSent] = useState(''); const boxRef = useRef(null);   // mine = 손댄 칸 { v, was } · sent = 보낸 이름(겹쳤다는 까닭은 그 이름에만)
  const v = { ...handOf(row), ...(mine?.v || {}) }; const kinds = all?.[g] || []; const list = v.kind && !kinds.includes(v.kind) ? [...kinds, v.kind] : kinds;
  const set = (x) => setMine((m) => touchHand(m, row, x));
  const dupNow = errorCode === 'hand-dup'; const dup = dupNow && nameKey(v.name) === sent; const miss = { ...(tried ? handMissing(v) : {}), ...(dup ? { name: error } : {}) };   // 겹친 이름의 까닭은 이름 칸 아래에
  const go = () => { if (busy) return; const m = handMissing(v); if (Object.keys(m).length) { setTried(true); requestAnimationFrame(() => focusMissing(boxRef.current, m)); return; } setSent(nameKey(v.name)); onGo(handBody(v), rev, sameHand(row, v)); };
  useEffect(() => { if (error && errorCode === 'hand-dup') focusMissing(boxRef.current, { name: 1 }); }, [error, errorCode]);
  return (
    <Dlg label={c.edit} onClose={onClose} busy={busy} className="svs-cd svs-w svsg-ed">
      <h3>{c.edit}</h3>
      <div className="svs-s">{q(row.n)} 에 적어 둔 내용을 고칩니다.</div>
      <div ref={boxRef} className="svt-sc scr"><HandFields v={v} set={set} kinds={list} max={limits?.hand} errs={miss} notes={heldNotes(mine, row)} one busy={busy} first onEnter={go} /></div>
      <div className="svs-s">고치면 이 {c.thing}를 넣어 둔 모든 폴더에 함께 바뀝니다.</div>
      {error && !dupNow ? <div className="svs-er" role="alert">{error}</div> : null}
      <div className="svs-row end"><button type="button" className="svs-b" disabled={busy} onClick={onClose}>취소</button><button type="button" className="svs-b p" disabled={busy} onClick={go}>고치기</button></div>
    </Dlg>
  );
}
