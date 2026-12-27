/**
 * keyvault/AccountsTab.jsx — 키볼트 ‘계정 — 법인 × 구분’ 탭(컨펌한 시안 2판 ② docs/design/key-vault/Vault.dc.html). 셈 · 칸 모양 · 문구는 accountsView.js 하나.
 *
 *  · 현황 표는 껍데기가 읽은 응답(kv.view.cells)으로, 고른 칸은 /scope 로 그린다. 상시로 묻지 않는다 — 고른 칸이 바뀌거나 껍데기가 다시 읽었을 때(kv.rev)만.
 *  · 다시 읽기가 실패하면 앞서 읽은 목록을 두고 띠로 말한다. 다른 칸으로 옮긴 뒤 늦게 온 응답은 버린다(gen).
 *  · 값(비밀번호 · 키)은 어느 칸에도 없다 — 서버가 싣지 않는다. 못 읽은 것은 ‘모름’ 이다(0 도 ‘없음’ 도 아니다).
 *  · 대상은 수천 줄일 수 있어 정렬한 뒤 앞의 줄만 그린다(STable limit). ‘모두 고르기’ 는 **그린 줄만** 고른다 — 보지 않은 대상이 함께 바뀌지 않게.
 *    고른 것이 있으면 동작 줄은 화면 아래에 붙박인다(표가 길어도 고른 채로 누를 수 있게).
 *  · 정지됐거나 거부된 구분 전체 계정은 그 표 바로 아래에서 한 대로 다시 확인하거나 정지를 푼다(본인 OTP). 스스로 다시 시도하지 않는다 — 누를 때 한 번이다.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { delJson, fetchJson, postJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { toneVar } from '../tools/toneVar.js';
import AccountForm, { useLive } from './AccountForm.jsx';
import TargetPanel from './TargetPanel.jsx';
import MembersBar from './MembersBar.jsx';
import { Chip, Mask, Name, Otp, Seg, StateChip, Tag, Warn, errText, errInline, must } from './kvParts.jsx';
import { acctFeaturesText, ageText, authText, expiryText, num, unit } from './kvText.js';
import * as V from './accountsView.js';
import './kv-accounts.css';

/** 한 칸의 계정 · 대상 — 열쇠(법인 · 구분)가 바뀌면 비우고, 같은 칸을 다시 읽을 때는 앞의 목록을 두고 읽는다. */
function useScope(corp, kind, rev, on = true) {
  const key = `${corp}\n${kind}`; const [st, setSt] = useState({ key: null, data: null, err: null, loading: true }); const gen = useRef(0);
  useEffect(() => {
    if (!on) return undefined;
    const g = ++gen.current; const ctl = new AbortController();
    setSt((p) => (p.key === key ? { ...p, loading: true } : { key, data: null, err: null, loading: true }));
    fetchJson('/settings/key-vault/scope', { corp, kind }, ctl.signal, { timeoutMs: 60_000 })
      .then((data) => { if (g === gen.current) setSt({ key, data, err: null, loading: false }); })
      .catch((err) => { if (g === gen.current) setSt((p) => ({ key, data: p.key === key ? p.data : null, err, loading: false })); });
    return () => { gen.current += 1; ctl.abort(); };
  }, [key, corp, kind, rev, on]);
  return st.key === key ? st : { key, data: null, err: null, loading: true };
}
const bringUp = (el, block = 'start') => { try { (el?.querySelector('.kv-card') || el)?.scrollIntoView({ behavior: 'smooth', block }); } catch { /* 옛 브라우저 */ } };   // 폼과 대상이 나란히 설 때 바깥 칸은 상자가 없다(display: contents) — 안의 카드로 간다
/** 열린 폼 · 대상 패널은 표 아래에 있다 — 열렸을 때 한 번 그 자리로 데려간다(위쪽이 다 그려진 뒤에 — 먼저 가면 밀려난다). */
function useReveal(active, ready) {
  const ref = useRef(null); const seen = useRef(null);
  useEffect(() => {
    if (!active) { seen.current = null; return; }
    if (!ready || seen.current === active) return;
    seen.current = active; bringUp(ref.current);
  }, [active, ready]);
  return ref;
}

export default function AccountsTab({ kv }) {
  const { view, rev, sel, setSel } = kv;
  const cur = useMemo(() => V.pickSel(view, sel), [view, sel]);
  const corp = cur ? cur.corp : ''; const kind = cur ? cur.kind : '';
  useEffect(() => { if (cur && (!sel || sel.corp !== cur.corp || sel.kind !== cur.kind)) setSel(cur); }, [cur, sel, setSel]);   // 처음 칸 · 사라진 칸을 껍데기에도 알린다(폼이 이 값으로 시작한다)
  const main = useScope(corp, kind, rev, !!cur && !kv.following);   // 주소로 연 대상을 읽는 동안에는 기다린다 — 곧 그 대상의 칸으로 옮긴다
  const mainDone = !!(main.data || main.err);
  const whole = useScope(corp, '', rev, !!cur && kind !== '' && mainDone);   // ‘같은 법인의 다른 구분’ — 법인 전체를 한 번(고른 칸을 먼저 읽고)
  const ready = !cur || (mainDone && (kind === '' || !!(whole.data || whole.err)));
  const formRef = useReveal(kv.form, ready); const targetRef = useReveal(kv.target, ready); const paneRef = useRef(null);
  const ix = useMemo(() => V.indexCells(view.cells), [view.cells]);
  const pickCell = (c, k) => { setSel({ corp: c, kind: k }); const el = paneRef.current; if (el && el.getBoundingClientRect().top > window.innerHeight * 0.7) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const openRef = useRef(null); openRef.current = (ref) => { if (kv.target === ref) bringUp(targetRef.current); else kv.openTarget(ref, { follow: false }); };   // 표의 줄이니 이미 이 칸이다
  const openTarget = useCallback((ref) => openRef.current(ref), []);   // 표의 줄이 kv 가 바뀔 때마다 다시 만들어지지 않게
  const f = kv.form;
  return (
    <div className="kv-a">
      <Census kv={kv} ix={ix} cur={cur} onPick={pickCell} />
      {cur && (
        <div className="kv-a-split" ref={paneRef}>
          <CorpList kv={kv} ix={ix} corp={corp} onPick={(id) => setSel({ corp: id, kind })} />
          <div className="kv-a-main">
            <KindButtons kv={kv} ix={ix} cur={cur} onPick={(k) => setSel({ corp, kind: k })} />
            <ScopePane key={`${corp}\n${kind}`} kv={kv} corp={corp} kind={kind} st={main} openTarget={openTarget} />
            {kind !== '' && <Siblings kv={kv} ix={ix} corp={corp} kind={kind} st={whole} />}
          </div>
        </div>
      )}
      {(f || kv.target) && (
        <div className="kv-a-openbox"><div className={`kv-a-open${f && kv.target ? ' both' : ''}`}>
          {f && <div ref={formRef} className="kv-a-slot form"><AccountForm key={`form ${f.k}`} kv={kv} /></div>}
          {kv.target && <div ref={targetRef} className="kv-a-slot target"><TargetPanel key={kv.target} kv={kv} /></div>}
        </div></div>
      )}
    </div>
  );
}

/* ── 법인 × 구분 현황 ─────────────────────────────────────────────── */
function Census({ kv, ix, cur, onPick }) {
  const { view } = kv; const [mode, setMode] = useState('kind');
  const cols = useMemo(() => V.columnsOf(view.kinds, mode), [view.kinds, mode]);
  const corps = V.corpsOf(view); const hidden = (view.kinds || []).filter((k) => k.hidden && !k.custom);
  const nameOf = (c) => V.corpLabel(view, c.id, c.name);
  return (
    <section className="kv-a-sec">
      <div className="kv-a-h">
        <h4>법인 × 구분 현황 — 계정이 걸린 대상 / 전체 대상</h4>
        <Seg items={V.MODES} value={mode} onChange={setMode} label="묶어 보기" />
      </div>
      <div className="kv-a-tw">
        <STable className="kv-a-t kv-a-census" minWidth={V.censusWidth(cols.length)}>
          <thead><tr>
            <th scope="col">법인</th>
            {cols.map((c) => <th key={c.key} scope="col" style={{ whiteSpace: 'normal' }} title="누르면 계정 없음이 많은 순으로 정렬합니다.">{c.label}{c.custom && <> <Tag>사용자</Tag></>}</th>)}
            <th scope="col" style={{ whiteSpace: 'normal' }} title="누르면 정지가 많은 순으로 정렬합니다(같으면 미확인이 많은 순).">정지 · 미확인</th>
          </tr></thead>
          <tbody>
            {corps.map((c) => {
              const stop = V.stopCell(V.corpSum(view, ix, c.id));
              return (
                <tr key={c.id || '_none'}>
                  <th scope="row" data-sort={nameOf(c)}>{nameOf(c)}</th>
                  {cols.map((col) => {
                    const x = V.cellOf(ix, c.id, col, view); const on = V.isCellOn(cur, c.id, col, view.kinds);
                    return (
                      <td key={col.key} data-sort={x.sort}>
                        {x.shape === 'dash' && <span className="kv-a-dim" title={x.title}>—</span>}
                        {x.shape === 'none' && <span className="kv-a-dim" title={x.title}>대상 없음</span>}
                        {(x.shape === 'count' || x.shape === 'unknown' || x.shape === 'held') && (
                          <button type="button" className={`kv-a-cell${on ? ' on' : ''}`} aria-pressed={on} title={x.title} onClick={() => onPick(c.id, V.kindOfCell(ix, c.id, col, view))}
                            aria-label={`${nameOf(c)} · ${col.label} — ${x.shape === 'count' ? `계정이 걸린 대상 ${num(x.sum.covered)} / 전체 ${num(x.sum.total)}` : x.shape === 'held' ? `대상 없음 · 구분 전체 계정 ${unit(x.held, '개')}` : '모름'}`}>
                            {x.shape === 'unknown' ? <>모름{x.held > 0 && <span>계정 {unit(x.held, '개')}</span>}</> : x.shape === 'held' ? <>대상 없음<span>계정 {unit(x.held, '개')}</span></> : <><b>{num(x.sum.covered)}</b> / {num(x.sum.total)}{x.sum.unknown > 0 && <span>모름 {num(x.sum.unknown)}</span>}<span className="kv-a-bar"><i className={x.bar.tone} style={{ width: `${x.bar.width}%` }} /></span></>}
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td data-sort={stop.sort} title={stop.title || undefined}>{stop.chips.length ? <span className="kv-a-chips">{stop.chips.map(([tone, text]) => <Chip key={text} tone={tone}>{text}</Chip>)}</span> : <span className="kv-a-dim">—</span>}</td>
                </tr>
              );
            })}
            {!corps.length && <tr><td colSpan={cols.length + 2} className="kv-a-dim">{V.noCorpsText(view)}</td></tr>}
          </tbody>
        </STable>
      </div>
      <p className="ssa-note">칸을 누르면 그 법인 · 그 구분이 아래에 열립니다. ‘대상 없음’ 은 0 이 아니라 그 법인에 그 종류의 대상이 없다는 뜻입니다. 대상 수를 읽지 못한 칸은 숫자 대신 ‘모름’ 으로 보입니다. 법인이 많아도 표 제목을 눌러 ‘계정 없음이 많은 순’ 으로 정렬합니다.{V.censusExtra(mode, hidden)}</p>
    </section>
  );
}

/* ── 법인 목록 · 구분 단추 ─────────────────────────────────────────── */
function CorpList({ kv, ix, corp, onPick }) {
  const { view } = kv; const [q, setQ] = useState(''); const [open, setOpen] = useState(false);
  const corps = useMemo(() => V.corpsOf(view).map((c) => ({ id: c.id, name: V.corpLabel(view, c.id, c.name) })), [view]);
  const { items, rest } = V.corpList(corps, { q, open, sel: corp });
  return (
    <div className="kv-card kv-a-corps">
      <label className="kv-a-fld">법인<input className="input" type="text" placeholder="법인 찾기" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      {items.map((c) => {
        const g = V.gapChip(V.corpSum(view, ix, c.id));
        return <button key={c.id || '_none'} type="button" className={`kv-a-corp${c.id === corp ? ' on' : ''}`} aria-pressed={c.id === corp} onClick={() => onPick(c.id)}><span>{c.name}</span><Chip tone={g.tone} title={g.title}>{g.text}</Chip></button>;
      })}
      {!items.length && <p className="ssa-note">{view.corpsUnreadable ? '모름' : '맞는 법인이 없습니다.'}</p>}
      {view.corpsUnreadable && <p className="ssa-note" style={{ color: toneVar('bad') }}>법인 목록을 읽지 못했습니다 — 여기에 없는 법인이 있을 수 있습니다.</p>}
      {rest > 0 && <button type="button" className="kv-a-corp" aria-expanded={false} onClick={() => setOpen(true)}><span className="kv-a-dim">그 밖 {num(rest)}개 법인</span><span className="kv-a-dim">펼치기</span></button>}
      {open && !q.trim() && corps.length > V.CORP_FOLD + 1 && <button type="button" className="kv-a-corp" aria-expanded onClick={() => setOpen(false)}><span className="kv-a-dim">법인 {num(corps.length)}개</span><span className="kv-a-dim">접기</span></button>}
      <p className="kv-a-foot">오른쪽 숫자는 계정이 없는 대상 수입니다.</p>
    </div>
  );
}
function KindButtons({ kv, ix, cur, onPick }) {
  const { view } = kv; const kinds = (view.kinds || []).filter((k) => !k.hidden || k.key === cur.kind);
  const one = (key, body) => <button key={key || '_all'} type="button" className={`kv-a-kind${cur.kind === key ? ' on' : ''}`} aria-pressed={cur.kind === key} onClick={() => onPick(key)}>{body}</button>;
  return (
    <div className="kv-top" role="group" aria-label="구분">
      {one('', '전체')}
      {kinds.map((k) => one(k.key, <>{k.name} <span className="kv-a-dim">{V.kindCount(ix, cur.corp, k, view)}</span></>))}
      <button type="button" className="kv-a-kind add" onClick={() => kv.go('kinds')}>구분 추가</button>
    </div>
  );
}

/* ── 고른 칸 — 걸린 계정 · 대상 ────────────────────────────────────── */
function ScopePane({ kv, corp, kind, st, openTarget }) {
  const { view } = kv; const k = kind ? kv.kindOf(kind) : null; const s = st.data; const listRef = useRef(null); const gone = V.goneCorpText(view, corp);
  const [filter, setFilter] = useState(V.EMPTY_FILTER);
  const nameOf = useCallback((key) => (view.kinds || []).find((x) => x.key === key)?.name || key, [view.kinds]);
  const showOwn = () => { setFilter({ ...V.EMPTY_FILTER, source: 'target' }); listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const title = `${V.corpLabel(view, corp, kv.corpName(corp))} › ${k ? k.name : '전체'} — 이 ${k ? '구분' : '법인'}에 걸린 계정`;
  if (!s) return <section className="kv-a-sec"><h4>{title}</h4>{st.err ? <ErrorBox error={st.err} /> : <p className="ssa-note">읽는 중…</p>}</section>;
  const miss = V.scopeUnread(view, s, kind);
  return (
    <>
      {st.err && <p className="ssa-banner" style={{ color: toneVar('bad') }}>다시 읽지 못했습니다 — 아래는 이전에 읽은 목록입니다({errInline(st.err)}).</p>}
      <section className="kv-a-sec">
        <h4>{title}</h4>
        {gone && <Warn>{gone}</Warn>}
        {miss.notes.map((x) => <Warn key={x}>{x}</Warn>)}
        <AccountsTable kv={kv} corp={corp} kind={kind} scope={s} nameOf={nameOf} unread={miss.accounts} showOwn={showOwn} />
        {s.notReady ? <p className="ssa-note">{s.notReady}</p> : k && !k.usable && k.notYet && <p className="ssa-note">{k.notYet}</p>}
      </section>
      <Targets kv={kv} scope={s} kind={kind} nameOf={nameOf} filter={filter} setFilter={setFilter} listRef={listRef} openTarget={openTarget} unread={miss.targets} />
    </>
  );
}

/** 제목 칸 폭 — 좁으면 제목을 두 줄로 접는다(STable 이 줄바꿈을 막으므로 칸이 덮어쓴다). ‘상태’ 까지 밀지 않고 보이게. */
const W = (pct) => ({ width: `${pct}%`, whiteSpace: 'normal' });
/** 만료일이 지났거나 90일 안이면 한 줄 — 그 밖에는 그리지 않는다. */
const Expiry = ({ ms, now }) => { const x = expiryText(ms, now); return x && <span className="kv-a-line"><Chip tone={x.tone}>{x.text}</Chip></span>; };
function AuthCell({ a }) {
  const key = V.keyLine(a);
  if (!a.auth) return <span className="kv-a-dim">—</span>;
  return (
    <>
      {a.auth === 'ssh-key' ? <>{authText(a.auth)}{a.keyName && ` ‘${a.keyName}’`}{key && <span className="kv-a-line">{key}</span>}{a.keyMissing && <span className="kv-a-line" style={{ color: toneVar('bad') }}>키가 목록에 없습니다</span>}</> : <>{authText(a.auth)} <Mask /></>}
      <Expiry ms={a.expires} />
    </>
  );
}
function AccountsTable({ kv, corp, kind, scope, nameOf, unread, showOwn }) {
  const { view } = kv; const now = scope.at || Date.now(); const accounts = V.orderAccounts(scope.accounts); const rows = scope.rows || [];
  const [retry, setRetry] = useState(''); const asked = retry ? accounts.find((a) => a.acct === retry) || null : null;
  return (
    <>
      <div className="kv-a-tw">
        <STable className="kv-a-t kv-a-accts" minWidth={690}>
          <thead><tr>
            <th scope="col" style={W(19)}>범위</th><th scope="col" style={W(11)}>계정</th><th scope="col" style={W(16)}>인증</th><th scope="col" style={W(17)}>허용 기능</th>
            <th scope="col" style={W(13)}>쓰는 대상</th><th scope="col" style={W(9)}>상태</th><th scope="col" style={W(7)}>값 나이</th><th scope="col" className="kv-a-pin" data-nosort>동작</th>
          </tr></thead>
          <tbody>
            {accounts.map((a) => {
              if (a.level === 'target') {
                const o = V.ownLine(a, scope.rows, now);
                return (
                  <tr key="target">
                    <th scope="row" data-sort="대상 전용">대상 전용 <span className="kv-a-dim">(아래 표)</span></th><td data-sort="">{o.count}</td><td data-sort={o.auth}>{o.auth}{o.exp && <span className="kv-a-line"><Chip tone={o.exp.tone}>{o.exp.text}</Chip></span>}</td><td className="kv-a-dim" data-sort="">{o.features}</td>
                    <td data-sort={a.uses ?? ''}>{o.uses}</td><td data-sort={V.ownRank(a)}><span className="kv-a-chips">{o.chips.map(([tone, text]) => <Chip key={text} tone={tone}>{text}</Chip>)}</span></td><td className="kv-a-dim">—</td>
                    <td className="kv-a-pin"><button className="btn btn-sm" type="button" onClick={showOwn}>보기</button></td>
                  </tr>
                );
              }
              const where = a.level === 'group' ? V.groupTitle(a) : a.level === 'kind' ? a.kindName || nameOf(a.kind) : '구분 전체'; const sub = V.accountSub(a, kind, nameOf);
              return (
                <tr key={`${a.level}|${a.kind}|${a.groupId || ''}|${a.os || ''}|${a.acct}`}>
                  <th scope="row" data-sort={where}><Name text={where} /> {a.level === 'base' && <Chip>기본 계정</Chip>}{a.level === 'kind' && <Tag>사용자 구분</Tag>}{sub && <span className="kv-a-line">{sub}</span>}</th>
                  <td className="kv-a-mono" data-sort={a.who || ''}>{a.who ? <Name text={a.who} /> : '모름'}</td>
                  <td data-sort={a.auth ? `${authText(a.auth)} ${a.keyName || ''}` : ''}><AuthCell a={a} /></td>
                  <td>{acctFeaturesText(a, view.features)}</td>
                  <td data-sort={a.uses ?? ''}>{unit(a.uses)}{a.splitN > 0 && <span className="kv-a-line">{unit(a.splitN)}는 자기 비밀번호</span>}{a.pending > 0 && <span className="kv-a-line">승인 대기 {unit(a.pending)}</span>}</td>
                  <td data-sort={V.rowSort(a).state}><StateChip state={a.state} why={V.accountWhy(a, now)} />{V.needsRetry(a, rows) && <button className="btn btn-sm kv-a-retry" type="button" aria-expanded={retry === a.acct} onClick={() => setRetry((p) => (p === a.acct ? '' : a.acct))}>다시 확인</button>}</td>
                  <td data-sort={a.setAt ? Math.max(0, now - a.setAt) : ''}>{ageText(a, now)}</td>
                  <td className="kv-a-pin"><button className="btn btn-sm" type="button" onClick={() => kv.openForm(V.accountPrefill(a, corp))}>열기</button></td>
                </tr>
              );
            })}
            {!accounts.length && <tr><td colSpan={8} className="kv-a-dim">{V.noAccountsText(unread, kind)}</td></tr>}
          </tbody>
        </STable>
      </div>
      {asked && <RetryCard key={asked.acct} kv={kv} a={asked} rows={rows} where={`${V.corpLabel(view, corp, kv.corpName(corp))} › ${nameOf(asked.kind)}`} onClose={() => setRetry('')} />}
    </>
  );
}
/** 정지됐거나 거부된 구분 전체 계정 하나 — 지금 저장된 값으로 고른 한 대에 한 번 로그인해 보거나(되면 정지가 풀린다), 확인 없이 정지만 푼다. 결과는 여기에 남는다. */
function RetryCard({ kv, a, rows, where, onClose }) {
  const items = V.retryTargets(a, rows); const [id, setId] = useState(''); const [otp, setOtp] = useState(''); const [busy, setBusy] = useState(''); const [out, setOut] = useState(null); const live = useLive(); const box = useRef(null);
  useEffect(() => { box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [out]);   // 열었을 때 · 결과가 붙어 길어졌을 때
  const cur = items.some((x) => x.id === id) ? id : items[0]?.id || ''; const stopped = a.state === 'stopped'; const base = `/settings/ssh-access/accounts/${encodeURIComponent(a.acct)}`; const off = !!busy || !otp.trim();
  const run = async (what) => {
    if (busy) return; setBusy(what); setOut(null); const code = otp.trim(); let res;
    try { res = V.retryText(what, must(what === 'verify' ? await postJson(`${base}/verify`, { serverId: cur, otp: code }, { timeoutMs: 120_000 }) : await delJson(`${base}/stop?otp=${encodeURIComponent(code)}`)), a.who); }
    catch (e) { res = { tone: 'bad', text: `${what === 'verify' ? '다시 확인' : '정지 풀기'}에 실패했습니다 — ${errText(e)}` }; }
    if (live()) { setBusy(''); setOtp(''); setOut(res); } else kv.say(`${where} — ${res.text}`, res.tone);   // 그 사이 다른 칸으로 옮겼으면 위의 알림으로
    kv.reload();
  };
  return (
    <div className="kv-card kv-a-retrybox" ref={box} role="group" aria-label={`${where} 계정 다시 확인`}>
      <div className="ssa-head"><h5>{where} — <span className="kv-a-mono">{a.who || '모름'}</span> 다시 확인</h5><button className="btn btn-sm" type="button" disabled={!!busy} onClick={onClose}>닫기</button></div>
      <p className="ssa-note">지금 저장된 값으로 고른 한 대에 한 번만 로그인합니다(실패해도 다시 시도하지 않습니다). 되면 계정 정지를 풀고 확인 기록을 남깁니다. ‘정지 풀기’ 는 로그인해 보지 않고 풉니다 — 값이 틀렸으면 다음 수집에서 다시 정지됩니다.</p>
      <div className="ssa-acts">
        {items.length > 0 && <label className="kv-a-fld">확인할 서버<Select sort={false} className="select" value={cur} disabled={!!busy} onChange={(e) => setId(e.target.value)}>{items.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.addr}){x.bad ? ' — 거부됨' : ''}</option>)}</Select></label>}
        <Otp value={otp} onChange={setOtp} />
        {items.length > 0 && <button className="btn primary" type="button" disabled={off} onClick={() => run('verify')}>{busy === 'verify' ? '확인 중…' : '한 대로 다시 확인'}</button>}
        {stopped && <button className="btn" type="button" disabled={off} onClick={() => run('resume')}>{busy === 'resume' ? '푸는 중…' : '정지 풀기'}</button>}
      </div>
      {!items.length && <p className="ssa-note">이 포탈에서 이 계정으로 붙는 서버가 없어 로그인해 볼 수 없습니다(승인 전이거나 엣지가 수집합니다).</p>}
      {out && <p role={out.tone === 'ok' ? 'status' : 'alert'} className="ssa-note" style={{ color: toneVar(out.tone) }}>{out.text}</p>}
    </div>
  );
}

function Targets({ kv, scope, kind, nameOf, filter, setFilter, listRef, openTarget, unread }) {
  const rows = useMemo(() => scope.rows || [], [scope.rows]); const now = scope.at || Date.now(); const catalog = kv.view.features;
  const [picked, setPicked] = useState(() => new Set()); const [ask, setAsk] = useState(''); const [shown, setShown] = useState([]); const [limit, setLimit] = useState(V.ROW_LIMIT); 
  const list = useMemo(() => V.filterRows(rows, filter), [rows, filter]);
  const chosen = useMemo(() => rows.filter((r) => picked.has(V.rowKey(r))), [rows, picked]);
  const states0 = useMemo(() => V.stateOptions(rows), [rows]); const sources0 = useMemo(() => V.sourceOptions(rows, nameOf), [rows, nameOf]);
  const states = V.keepOption(states0, filter.state, V.stateLabel(filter.state)); const sources = V.keepOption(sources0, filter.source, filter.source === 'target' ? '대상 전용' : '지금 목록에 없는 계정');
  const set = (patch) => { setLimit(V.ROW_LIMIT); setFilter((p) => ({ ...p, ...patch })); };
  const toggle = useCallback((key) => { setAsk(''); setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; }); }, []);
  const clear = useCallback(() => { setPicked(new Set()); setAsk(''); }, []);
  const on = shown.filter((x) => picked.has(x)).length; const all = shown.length > 0 && on === shown.length;
  const toggleAll = () => { setAsk(''); setPicked((p) => { const n = new Set(p); for (const x of shown) if (all) n.delete(x); else n.add(x); return n; }); };
  /** ‘승인’ — 그 줄 하나만 고른다. 고르면 동작 줄(기본 계정 승인 · 본인 OTP)이 화면 아래에 붙는다. 여기서 바로 바꾸지 않는다. */
  const approve = useCallback((r) => { setPicked(new Set([V.rowKey(r)])); setAsk(r.name); }, []);
  const away = useMemo(() => { const s = new Set(shown); return chosen.filter((r) => !s.has(V.rowKey(r))).length; }, [chosen, shown]);
  const note = V.limitNote(list.length, limit);
  /** 대상 한 줄(sel = 골랐나). 수천 줄에서 하나를 고를 때마다 모두 다시 만들지 않게, 고르지 않은 줄은 만들어 둔 것을 그대로 쓴다. */
  const line = useCallback((r, sel) => {
    const key = V.rowKey(r); const kindName = nameOf(r.kind); const so = V.rowSort(r, { kindName, now }); const rg = V.rangeOf(r, { kindName, catalog }); const wait = r.state === 'pending';
    return (
      <tr key={key} data-rowid={key} className={sel ? 'kv-a-picked' : undefined}>
        <td><input type="checkbox" checked={sel} onChange={() => toggle(key)} aria-label={`${r.name}${rg.only ? ` ${r.who}` : ''} 고르기`} /></td>
        <th scope="row" className="kv-a-name" data-sort={so.name}><Name text={r.name} /><span className="kv-a-line kv-a-mono">{r.addr}</span></th>
        <td data-sort={so.kind}>{kindName}{r.sub && <span className="kv-a-line">{r.sub}</span>}{r.kindMissing && <span className="kv-a-line" style={{ color: toneVar('bad') }}>‘{r.kindMissing}’ 구분을 찾지 못함</span>}</td>
        <td data-sort={so.who} className={`kv-a-mono${wait ? ' kv-a-dim' : ''}`}>{r.who ? <Name text={r.who} /> : '—'}</td>
        <td data-sort={so.auth} className={wait ? 'kv-a-dim' : undefined} title={[r.keyName && `키 ‘${r.keyName}’`, r.note && `메모 — ${r.note}`].filter(Boolean).join(' · ') || undefined}>{V.rowAuth(r)}<Expiry ms={r.expires} now={now} /></td>
        <td data-sort={so.range}>{rg.text}{rg.edge && <> · <span className="ssa-chip kv-a-edge" title={`엣지 ${rg.edge} 가 수집합니다`}>엣지 수집</span></>}{rg.split && <span className="kv-a-line">{rg.split}</span>}{rg.only && <span className="kv-a-line">{rg.only}</span>}</td>
        <td data-sort={so.state} title={r.whyMore || undefined}><StateChip state={r.state} why={r.why} /></td>
        <td data-sort={so.last}>{V.lastOk(r, now)}</td>
        <td data-sort={so.age}>{V.rowAge(r, now)}</td>
        <td className="kv-a-pin">{wait ? <button className="btn btn-sm" type="button" onClick={() => approve(r)}>승인</button> : <button className="btn btn-sm" type="button" onClick={() => openTarget(r.ref)}>열기</button>}</td>
      </tr>
    );
  }, [nameOf, now, catalog, toggle, approve, openTarget]);
  const plain = useMemo(() => list.map((r) => line(r, false)), [list, line]);
  const body = useMemo(() => (picked.size ? list.map((r, i) => (picked.has(V.rowKey(r)) ? line(r, true) : plain[i])) : plain), [list, picked, plain, line]);
  return (
    <section className="kv-a-sec col" ref={listRef}>
      <div className="kv-a-filters">
        <h4>대상 {V.targetsText(scope, unread)}{V.isFiltered(filter) && <span className="kv-a-dim"> · 조건에 맞는 {unit(V.targetCount(list))}</span>}</h4>
        <label className="kv-a-fld st">상태<Select sort={false} className="select" value={filter.state} onChange={(e) => set({ state: e.target.value })}><option value="">전체</option>{states.map((o) => <option key={o.value} value={o.value}>{o.label} ({num(o.n)})</option>)}</Select></label>
        <label className="kv-a-fld src">어느 계정을 쓰나<Select sort={false} className="select" value={filter.source} onChange={(e) => set({ source: e.target.value })}><option value="">전체</option>{sources.map((o) => <option key={o.value} value={o.value}>{o.label} ({num(o.n)})</option>)}</Select></label>
        <label className="kv-a-fld q">검색<input className="input" type="text" placeholder="대상 이름 · 주소 · 계정 이름" value={filter.q} onChange={(e) => set({ q: e.target.value })} /></label>
      </div>
      <div className="kv-a-tw">
        <STable className="kv-a-t kv-a-targets" minWidth={760} limit={limit} onOrder={setShown}>
          <thead><tr>
            <th scope="col" style={W(4)}><input type="checkbox" aria-label="모두 고르기" checked={all} disabled={!shown.length} ref={(el) => { if (el) el.indeterminate = on > 0 && !all; }} onChange={toggleAll} /></th>
            <th scope="col" style={W(16)}>대상</th><th scope="col" style={W(11)}>구분</th><th scope="col" style={W(10)}>쓰이는 계정</th><th scope="col" style={W(12)}>인증</th><th scope="col" style={W(14)}>어느 범위의 계정인가</th>
            <th scope="col" style={W(13)} title="누르면 봐야 할 것(정지 · 거부 · 모름 · 계정 없음)이 먼저 옵니다.">상태</th><th scope="col" style={W(8)}>마지막 성공</th><th scope="col" style={W(5)}>값 나이</th><th scope="col" className="kv-a-pin" data-nosort>동작</th>
          </tr></thead>
          <tbody>
            {body}
            {!list.length && <tr key="_empty"><td colSpan={10} className="kv-a-dim">{V.noTargetsText(unread, kind, rows.length > 0)}</td></tr>}
          </tbody>
        </STable>
      </div>
      {note && <p className="ssa-note">{note} <button className="btn btn-sm" type="button" onClick={() => setLimit((n) => n + V.ROW_LIMIT)}>{num(Math.min(V.ROW_LIMIT, list.length - limit))}줄 더 그리기</button></p>}
      {/* 아래 설명(두 줄로 보이는 까닭 · 승인 대기)은 MembersBar 가 함께 그린다 */}
      <div className={`kv-a-members${chosen.length ? ' on' : ''}`}>
        {ask && <p className="ssa-note" role="status">‘{ask}’ 을(를) 골랐습니다 — ‘기본 계정 승인’ 을 누르면 본인 OTP 를 묻고 승인합니다.</p>}
        <MembersBar kv={kv} rows={chosen} onDone={clear} />
        {away > 0 && <p className="ssa-note">고른 줄 가운데 {num(away)}줄은 지금 표에 보이지 않습니다(조건 · 그린 줄 수). <button className="btn btn-sm" type="button" onClick={clear}>고르기 비우기</button></p>}
      </div>
    </section>
  );
}

/* ── 같은 법인의 다른 구분 ─────────────────────────────────────────── */
function Siblings({ kv, ix, corp, kind, st }) {
  const { view } = kv; const kinds = V.siblingKinds(view, ix, { corp, kind }); if (!kinds.length) return null;
  const corpName = V.corpLabel(view, corp, kv.corpName(corp));
  return (
    <section className="kv-a-sec">
      <h4>같은 법인의 다른 구분은 이렇게 보입니다</h4>
      {st.err && <p className="ssa-note" style={{ color: toneVar('bad') }}>다른 구분을 {st.data ? '다시 ' : ''}읽지 못했습니다({errInline(st.err)}).</p>}
      <div className="kv-a-sibs">
        {kinds.map((k) => {
          const lines = st.data ? V.siblingLines(view, st.data, k) : undefined;
          return (
            <div key={k.key} className="kv-card">
              <h5>{corpName} › {k.name}</h5>
              {lines === undefined ? <p className="ssa-note">{st.err ? '모름' : '읽는 중…'}</p> : lines === null ? <p className="ssa-note">모름 — 이 종류의 목록을 읽지 못했습니다.</p>
                : <ul className="kv-dot">{lines.map((l, i) => <li key={`${i}|${l.b}`}><span><b>{l.b}</b> {l.t}{l.who && <span className="kv-a-mono">{l.who}</span>}{l.after}</span></li>)}</ul>}
              {V.siblingFoot(k.family) && <p className="ssa-note">{V.siblingFoot(k.family)}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
