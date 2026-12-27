/**
 * keyvault/UsageTab.jsx — 키볼트 › 사용 기록(시안 ② ‘나머지 탭’: 어느 기능이 · 어느 대상에 · 어느 계정으로 · 언제 · 결과 — 법인 · 구분 · 계정 · 대상으로 좁힌다) + 변경 이력(E3).
 *
 *  · 상시로 묻지 않는다 — 탭을 열 때 · 조건을 바꿀 때 · 다시 읽기. 글자는 입력이 잠깐 멈춘 뒤에 묻고, 늦게 온 이전 응답은 버린다(gen).
 *  · 보이는 줄은 언제나 ‘지금 조건의 것’ 이다: 다시 읽는 동안은 이전 줄을 흐리게 두고, 새 조건을 읽지 못하면 이전 줄을 지운다(다른 조건의 줄을 그 조건의 결과로 읽지 않게).
 *  · 기록 파일을 못 읽은 것 · 조건에 맞는 줄이 없는 것 · 아직 남기지 않는 구분은 서로 다른 말이다(kindsView.usageEmpty). 계정 이름을 못 읽은 것도 ‘지운 계정’ 이 아니다 — 까닭은 서버의 namesUnread.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { toneVar } from '../tools/toneVar.js';
import { dateTime } from '../sshAccessText.js';
import { Chip, Warn } from './kvParts.jsx';
import { agoText, num, unit } from './kvText.js';
import { featureName, historyRows, usageAccounts, usageAuth, usageEmpty, usagePath, usageResult } from './kindsView.js';
import './kv-kinds.css';

const FIRST = 500; const MORE = 2000;   // 한 번에 받는 줄(서버 상한 2000) — 잘린 수는 화면이 말한다
const PAGE = 100;                       // 처음 그리는 줄 — 정렬은 받은 줄 전체에서 한 뒤 자른다(STable limit)
const ALL = '*';                        // 법인 고르기의 ‘전체’ — '' 은 ‘법인에 넣지 않은 대상’ 이라 따로 둔다

/** 늦은 응답을 버리는 조회 하나. path 가 null 이면 묻지 않는다. at = 지금 resp 가 답한 주소. */
function useAsk(path, rev, timeoutMs = 60_000) {
  const [st, setSt] = useState({ loading: false, resp: null, at: '', err: null }); const gen = useRef(0);
  const load = useCallback(async () => {
    if (!path) return; const g = ++gen.current; setSt((p) => ({ ...p, loading: true, err: null }));
    try { const r = await fetchJson(path, {}, undefined, { timeoutMs }); if (g === gen.current) setSt({ loading: false, resp: r, at: path, err: null }); }
    catch (e) { if (g === gen.current) setSt((p) => ({ ...p, loading: false, err: e })); }
  }, [path, timeoutMs]);
  useEffect(() => { load(); return () => { gen.current += 1; }; }, [load, rev]);
  return [st, load];
}

export default function UsageTab({ kv }) {
  const v = kv.view; const [f, setF] = useState({ corp: null, kind: '', acct: '', limit: FIRST }); const [word, setWord] = useState(''); const [q, setQ] = useState(''); const [shown, setShown] = useState(PAGE);
  useEffect(() => { const t = setTimeout(() => { setQ(word.trim()); setShown(PAGE); }, 400); return () => clearTimeout(t); }, [word]);
  const path = usagePath({ ...f, q }); const [st, load] = useAsk(path, kv.rev);
  // 계정 고르기의 목록 — 계정으로 좁히지 않은 응답에서만 새로 만든다(좁힌 뒤의 응답에는 고른 계정뿐이라 다른 계정으로 바꿀 수 없다)
  const [accts, setAccts] = useState({ items: [], cut: 0 }); const corpName = kv.corpName;
  useEffect(() => { if (st.resp && !new URLSearchParams(st.at.split('?')[1] || '').get('acct')) setAccts(usageAccounts(st.resp.rows, corpName)); }, [st.resp, st.at]);   // eslint-disable-line react-hooks/exhaustive-deps -- 이름 풀이는 응답을 받은 때의 것으로 충분하다
  const pick = (x) => { setF((p) => ({ ...p, limit: FIRST, ...x })); setShown(PAGE); };
  const fresh = st.at === path; const r = fresh || st.loading ? st.resp : null; const rows = r?.rows || []; const kind = f.kind ? kv.kindOf(f.kind) : null;
  const filtered = f.corp !== null || !!f.kind || !!f.acct || !!q; const errs = Object.values(r?.errors || {});
  const open = (ref) => { kv.openTarget(ref); kv.go('accounts'); };
  const acctGone = f.acct && !accts.items.some((a) => a.id === f.acct);
  return (
    <div className="kv-k">
      <section className="kv-k-sec">
        <h4>사용 기록</h4>
        <p className="ssa-note">어느 기능이 · 어느 대상에 · 어느 계정으로 · 언제 붙었고 결과가 무엇이었는지입니다. 이 포탈이 베어메탈 서버에 직접 붙은 것만 적습니다 — 엣지가 수집하는 대상은 그 엣지 포탈에 있고, VM · iDRAC · 네트워크 장비는 아직 적지 않습니다.</p>
        <div className="kv-k-filter">
          <label>법인 <Select sort={false} className="select select-sm" value={f.corp === null ? ALL : f.corp} onChange={(e) => pick({ corp: e.target.value === ALL ? null : e.target.value, acct: '' })}><option value={ALL}>전체</option>{(v.corps || []).filter((c) => c.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="">법인을 모르는 대상(법인에 넣지 않음 · 지금 목록에 없음)</option></Select></label>
          <label>구분 <Select sort={false} className="select select-sm" value={f.kind} onChange={(e) => pick({ kind: e.target.value, acct: '' })}><option value="">전체</option>{(v.kinds || []).map((k) => <option key={k.key} value={k.key}>{k.name}</option>)}</Select></label>
          <label>계정 <Select sort={false} className="select select-sm" value={f.acct} onChange={(e) => pick({ acct: e.target.value })}><option value="">전체</option>{acctGone && <option value={f.acct}>고른 계정(지금 조건에 기록 없음)</option>}{accts.items.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></label>
          <label>대상 <input className="input" type="search" value={word} maxLength={80} placeholder="이름 · 주소 · 계정" onChange={(e) => setWord(e.target.value)} /></label>
          <div className="ssa-acts">{filtered && <button className="btn btn-sm" type="button" onClick={() => { setWord(''); setQ(''); pick({ corp: null, kind: '', acct: '' }); }}>조건 지우기</button>}<button className="btn btn-sm" type="button" disabled={st.loading} onClick={load}>{st.loading ? '읽는 중…' : '다시 읽기'}</button></div>
        </div>
        {v.corpsUnreadable && <p className="ssa-note" style={{ color: 'var(--red)' }}>법인 목록을 읽지 못해 법인으로는 좁힐 수 없습니다.</p>}
        {accts.cut > 0 && <p className="ssa-note">계정이 많아 고르기에 {num(accts.cut)}개를 싣지 않았습니다 — 대상 칸에 글자로 찾으세요.</p>}
        {st.err && <ErrorBox error={st.err} />}
        {r?.loadFailed && <Warn><b>못 읽음 — 사용 기록 파일을 읽지 못했습니다.</b> 아래는 이 포탈이 다시 적기 시작한 뒤의 것뿐입니다. 보이지 않는다고 쓰이지 않은 계정은 아닙니다.</Warn>}
        {errs.map((e) => <Warn key={e.code + e.reason}>{e.reason} 그 대상의 법인 · 구분을 맞추지 못해, 법인 · 구분으로 좁히면 빠집니다.</Warn>)}
        {(r?.namesUnread || []).map((x) => <Warn key={x}>{x}</Warn>)}
        {r && (
          <div className={`kv-k-tw${fresh ? '' : ' kv-k-old'}`} aria-busy={st.loading}>
            <STable minWidth={860} className="kv-k-table" limit={shown}>
              <thead><tr><th>기능</th><th>대상</th><th>법인 · 구분</th><th>계정</th><th>언제</th><th>결과</th></tr></thead>
              <tbody>
                {rows.map((x, i) => { const res = usageResult(x); return (
                  <tr key={`${x.ref || x.server}-${x.feature}-${x.acct}-${i}`}>
                    <td data-sort={featureName(x.feature, v)}>{featureName(x.feature, v)}</td>
                    <td data-sort={x.server}>{x.ref ? <button type="button" className="kv-k-link" onClick={() => open(x.ref)}>{x.server}</button> : x.server}{x.addr ? <span className="ssa-sub kv-k-under">{x.addr}</span> : <span className="ssa-sub kv-k-under">지금 목록에서 찾지 못한 대상</span>}</td>
                    <td data-sort={x.corp === null ? '' : `${kv.corpName(x.corp)} ${kv.kindOf(x.kind)?.name || x.kind}`}>{x.corp === null ? '모름' : <>{kv.corpName(x.corp)}<span className="ssa-sub kv-k-under">{kv.kindOf(x.kind)?.name || x.kind || '—'}</span></>}</td>
                    <td data-sort={x.who || ''}>{x.who || '이름 모름'}<span className="ssa-sub kv-k-under">{usageAuth(x.auth)}</span></td>
                    <td data-sort={x.lastAt || ''} className="kv-k-nowrap" title={x.firstAt ? `처음 ${dateTime(x.firstAt)}` : undefined}>{dateTime(x.lastAt)}<span className="ssa-sub kv-k-under">{agoText(x.lastAt)} · 모두 {unit(x.count, '번')}</span></td>
                    <td data-sort={res.t}><Chip tone={res.tone}>{res.t}</Chip>{res.sinceOk !== null && <span className="ssa-sub kv-k-under">마지막 성공 {res.sinceOk ? dateTime(res.sinceOk) : '모름(기록에 없음)'}</span>}</td>
                  </tr>
                ); })}
                {!rows.length && <tr><td colSpan={6} className="ssa-sub">{st.loading ? '읽는 중…' : usageEmpty(r, { kind, filtered })}</td></tr>}
              </tbody>
            </STable>
          </div>
        )}
        {!r && st.loading && <p className="ssa-note">읽는 중…</p>}
        {rows.length > 0 && (
          <div className="ssa-acts">
            <p className="ssa-note">{r.total > rows.length ? `${num(r.total)}건 가운데 최근 ${num(rows.length)}건을 읽었습니다(정렬도 이 안에서만).` : `${num(r.total)}건입니다.`}{rows.length > shown ? ` 지금 ${num(shown)}건까지 보입니다.` : ''}{r.total > rows.length && f.limit >= MORE ? ' 나머지는 조건을 좁혀 보세요.' : ''}</p>
            {rows.length > shown ? <button className="btn btn-sm" type="button" onClick={() => setShown((n) => n + PAGE * 2)}>더 보기</button>
              : r.total > rows.length && f.limit < MORE ? <button className="btn btn-sm" type="button" disabled={st.loading} onClick={() => { setF((p) => ({ ...p, limit: MORE })); setShown((n) => n + PAGE * 2); }}>더 읽기</button> : null}
          </div>
        )}
      </section>
      <History kv={kv} rows={r?.rows} named={r?.names} />
    </div>
  );
}

/** 변경 이력(E3) — 접어 두고, 펼 때 묻는다(감사 로그 파일을 훑는 조회라 탭을 열 때마다 하지 않는다). 값은 없다. */
function History({ kv, rows, named }) {
  const [open, setOpen] = useState(false); const [st, load] = useAsk(open ? '/settings/key-vault/history' : null, kv.rev); const r = st.resp; const v = kv.view;
  const list = useMemo(() => {
    const names = new Map([...(rows || []).filter((x) => x.ref).map((x) => [x.ref, x.server]), ...Object.entries(named || {})]); const kinds = new Map((v.kinds || []).map((k) => [k.key, k.name])); const corps = new Map((v.corps || []).map((c) => [c.id, c.name]));
    return historyRows(r, { corpName: (id) => corps.get(id) || id || '법인에 넣지 않은 대상', kindName: (k) => kinds.get(k) || k, refName: (ref) => names.get(ref) || '' });
  }, [r, rows, named, v]);
  return (
    <section className="ssa-sec">
      <div className="ssa-acts"><h4>변경 이력</h4><button className="btn btn-sm" type="button" aria-expanded={open} onClick={() => setOpen((x) => !x)}>{open ? '접기' : '펴기'}</button>{open && <button className="btn btn-sm" type="button" disabled={st.loading} onClick={load}>{st.loading ? '읽는 중…' : '다시 읽기'}</button>}</div>
      <p className="ssa-note">누가 · 언제 · 무엇을 바꿨는지입니다. 값(비밀번호 · 키 · 토큰)은 적지 않습니다.</p>
      {open && st.err && <ErrorBox error={st.err} />}
      {open && r?.unreadable && <Warn><b>키볼트 저장소의 이력을 읽지 못했습니다(못 읽음).</b> 아래는 감사 로그에 남은 것뿐입니다.</Warn>}
      {open && r && (
        <div className="kv-k-tw">
          <STable minWidth={640} className="kv-k-table">
            <thead><tr><th>언제</th><th>누가</th><th>무엇을</th><th>대상</th><th>결과</th></tr></thead>
            <tbody>
              {list.map((x, i) => (
                <tr key={`${x.at}-${i}`}><td data-sort={x.at || ''} className="kv-k-nowrap">{dateTime(x.at)}</td><td data-sort={x.who}>{x.who || <span className="ssa-sub">기록에 없음</span>}</td><td data-sort={x.what}>{x.raw ? <code>{x.what}</code> : x.what}</td>
                  <td data-sort={x.target}>{x.ref ? <button type="button" className="kv-k-link" onClick={() => { kv.openTarget(x.ref); kv.go('accounts'); }}>{x.target}</button> : x.target}</td>
                  <td data-sort={x.unread ? '' : x.res?.t || x.fail || '됨'}>{x.res ? <span style={x.res.tone === 'ok' ? undefined : { color: toneVar(x.res.tone) }}>{x.res.t}</span> : x.fail ? <span style={{ color: toneVar('bad') }}>안 됨 — {x.fail}</span> : x.unread ? '모름' : '됨'}</td></tr>
              ))}
              {!list.length && <tr><td colSpan={5} className="ssa-sub">{r.unreadable ? '모름 — 저장소의 이력을 읽지 못했고 감사 로그에도 없습니다.' : '바꾼 기록이 없습니다.'}</td></tr>}
            </tbody>
          </STable>
        </div>
      )}
      {open && !r && st.loading && <p className="ssa-note">읽는 중…</p>}
    </section>
  );
}
