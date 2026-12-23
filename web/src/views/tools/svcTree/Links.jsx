/**
 * 고른 자원에 이어진 스토리지 · 네트워크 장비와 데이터스토어의 표(시안 SplitStorage · SplitNetwork2 · SplitUnified — 결정 72 ~ 80 · 92 ~ 98).
 *   이음은 호스트 단위다. 자동으로 맞춘 것(확정 · 추정 · 후보)과 사람이 넣은 것(직접 넣음)을 줄마다 까닭과 함께 보인다. 계산하지 못한 쪽은 0 이 아니라 '—' + 까닭이고, 직접 넣은 줄은 그대로 나온다.
 */
import React, { useMemo, useState } from 'react';
import { STable } from '../../../components/STable.jsx';
import { numOrNull } from '../../../numOrNull.js';
import { Ic, nextSort } from './icons.jsx';
import { SETTINGS_HASH, int, gbParts, pctText, sortRows } from './svcTreeText.js';
import { HOW, WHY, issuesOf, gearCount, gearEmpty, howText, serversText, gearNotes, dsNote, gearSort, meterTone, ofText, hostNote } from './svcTreeSplit.js';

/** 정렬 상태와 정렬된 줄 — 방향을 풀면 서버가 준 순서. 없어진 칸의 순서는 남기지 않는다. value(줄, 칸) 이 null 이면 늘 맨 뒤. */
export function useSorted(rows, value, keys) {
  const [sort, setSort] = useState(null); const live = sort && keys.includes(sort.k) ? sort : null; const k = live?.k; const dir = live?.dir;
  const list = useMemo(() => sortRows(rows, value, k, dir), [rows, value, k, dir]);
  return [list, live, setSort];
}
/** 제목 칸 — 정렬 표시는 시안의 글자(⇅), 정렬한 칸은 공용 표와 같은 ▲ · ▼. icon=false(좁은 화면의 둘째 칸부터)면 정렬했을 때만 보인다. */
export function Th({ k, label, n, sort, onSort, icon = true, cls = '', w }) {
  const dir = sort?.k === k ? sort.dir : ''; const mark = dir ? (dir === 'asc' ? '▲' : '▼') : icon ? '⇅' : '';
  return (
    <th className={[n ? 'n' : '', cls].filter(Boolean).join(' ') || undefined} style={w ? { width: `${w}%` } : undefined} aria-sort={dir ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className={`svp-hb${dir ? ' on' : ''}`} onClick={() => onSort(nextSort(sort, k))} aria-label={`${label} 정렬${dir ? (dir === 'asc' ? ' — 지금 오름차순' : ' — 지금 내림차순') : ''}`}>
        {label}{mark ? <span aria-hidden="true"> {mark}</span> : null}
      </button>
    </th>
  );
}
/** 사용률 — 46 × 6 막대 + %. */
export const Meter = ({ p }) => <span className="svp-mt"><span aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, p))}%`, background: meterTone(p) }} /></span><span>{pctText(p)}</span></span>;

const How = ({ side, r }) => { const w = WHY[r.why]; return <span className="svp-hw"><span className={`svp-pl ${r.how}`}>{HOW[side][r.how] || '모름'}</span>{w ? <span>{w}</span> : null}</span>; };
const GEAR = {
  st: (t) => [['n', '스토리지'], ['model', '모델'], ['hosts', `${ofText(t)}의 VM 이 올라간 호스트`], ['how', '이어진 근거']],
  net: () => [['n', '네트워크 장비'], ['kind', '종류'], ['hosts', '이어진 서버'], ['how', '이어진 근거']],
};
/** 이어진 장비 표. side = 'st' | 'net' · top = 앞의 몇 줄만(통합 탭). */
export function GearTable({ side, g, t, top = 0, narrow }) {
  const cols = GEAR[side](t); const [rows, sort, onSort] = useSorted(g.rows || [], gearSort, cols.map((c) => c[0])); const list = top ? rows.slice(0, top) : rows;
  if (!list.length) return g.issue ? null : <div className="svp-nl">{gearEmpty(side, g)}</div>;
  return (
    <div className="svp-xs">
      <STable sortable={false} className={`svp-t st${narrow ? ' pin' : ''}`} style={narrow ? { minWidth: 640 } : undefined}>
        <thead><tr>{cols.map(([k, label], i) => <Th key={k} k={k} label={label} sort={sort} onSort={onSort} icon={!narrow || i === 0} />)}</tr></thead>
        <tbody>{list.map((r) => {
          const servers = serversText(r); const second = side === 'st' ? r.model : r.kind;
          return (
            <tr key={r.id}>
              <td className="nm" title={[r.n, r.memo].filter(Boolean).join('\n')}>{r.link && !r.hand ? <a className="svp-a" href={r.link}>{r.n}</a> : r.n}</td>
              <td className={second ? undefined : 'dim'} title={side === 'net' && r.model ? r.model : undefined}>{second || '—'}</td>
              <td className={servers ? undefined : 'dim'} title={servers ? undefined : '직접 넣은 장비라 어느 서버에 이어졌는지 계산하지 않습니다'}>{servers || '—'}</td>
              <td><How side={side} r={r} /></td>
            </tr>
          );
        })}</tbody>
      </STable>
    </div>
  );
}
export function StoreTable({ ds, t, top = 0, narrow }) {
  const cols = [['n', '데이터스토어'], ['type', '종류'], ['vms', `${ofText(t)} VM`, 1], ['cap', '전체 용량', 1], ['pct', '사용률']]; const [rows, sort, onSort] = useSorted(ds.rows || [], gearSort, cols.map((c) => c[0])); const list = top ? rows.slice(0, top) : rows;
  if (!list.length) return ds.issue ? null : <div className="svp-nl">{gearEmpty('ds', ds)}</div>;
  return (
    <div className="svp-xs">
      <STable sortable={false} className={`svp-t st${narrow ? ' pin' : ''}`} style={narrow ? { minWidth: 560 } : undefined}>
        <thead><tr>{cols.map(([k, label, n], i) => <Th key={k} k={k} label={label} n={n} sort={sort} onSort={onSort} icon={!narrow || i === 0} />)}</tr></thead>
        <tbody>{list.map((r) => {
          const cap = gbParts(r.cap); const p = numOrNull(r.pct);
          return (
            <tr key={r.id}>
              <td className="nm" title={r.at ? `${r.n} · ${r.at}` : r.n}>{r.n}{r.at ? <span className="u"> {r.at}</span> : null}{r.down ? <span className="y" title="vCenter 가 이 데이터스토어에 접근하지 못한다고 알렸습니다"> 접근 안 됨</span> : null}</td>
              <td className={r.type ? undefined : 'dim'}>{r.type || '—'}</td><td className="n">{int(r.vms)}</td>
              <td className={`n${cap ? '' : ' dim'}`}>{cap ? <>{cap[0]}<span className="u"> {cap[1]}</span></> : '—'}</td><td className={p == null ? 'dim' : undefined}>{p == null ? '—' : <Meter p={p} />}</td>
            </tr>
          );
        })}</tbody>
      </STable>
    </div>
  );
}

/** 묶음의 머리 — 제목 · 수 · 요약 · 오른쪽 글(아이콘은 통합 탭에서만). */
export const Head = ({ icon, title, n, nTitle, text, children }) => <div className="svp-sh">{icon ? <span className="ic"><Ic n={icon} s={16} w={1.8} /></span> : null}<b>{title}</b>{n != null ? <span className="n" title={nTitle || undefined}>{n}</span> : null}{text ? <span className="m">{text}</span> : null}{children}</div>;
const SIDE = { st: ['스토리지 장비', '자동으로 이어진 스토리지를 알 수 없습니다'], net: ['네트워크 장비', '자동으로 이어진 네트워크 장비를 다 알 수 없습니다'] };
export const Issues = ({ side, g }) => { const why = issuesOf(g); return why.length ? <div className="svp-nl y">{SIDE[side][1]} — {why.join(' · ')}</div> : null; };
const Notes = ({ list }) => list.filter(Boolean).map((x) => <div key={x} className="svp-nl">{x}</div>);
const num = (g) => { const n = gearCount(g); return n == null ? '—' : int(n); };
const Stores = ({ ds, t, top, narrow }) => {
  const why = issuesOf(ds); const n = gearCount(ds);
  return <><div className="svp-dsh">{ofText(t)}의 VM 이 쓰는 데이터스토어 <span title={dsNote(ds) || undefined}>{n == null ? '—' : int(n)}{n > 1 ? ' · VM 이 많은 순' : ''}</span></div>{why.length ? <div className="svp-nl y">데이터스토어를 알 수 없습니다 — {why.join(' · ')}</div> : null}<StoreTable ds={ds} t={t} top={top} narrow={narrow} />{n == null && !why.length ? <Notes list={[dsNote(ds)]} /> : null}</>;
};

/** 스토리지 탭 · 네트워크 탭. canSet = 설정을 열 수 있는 계정(아니면 설정으로 가는 글을 두지 않는다). */
export function GearTab({ side, links, t, canSet, narrow }) {
  const g = links[side]; const ds = links.ds;
  return (
    <>
      <Head title={SIDE[side][0]} n={num(g)} text={howText(side, g)}>{canSet ? <a className="more" href={SETTINGS_HASH}>직접 넣기 · 빼기는 설정에서 ›</a> : null}</Head>
      <Issues side={side} g={g} /><GearTable side={side} g={g} t={t} narrow={narrow} /><Notes list={gearNotes(side, g)} />
      {side === 'st' ? <>
        <Head title={`${ofText(t)}의 VM 이 쓰는 데이터스토어`} n={num(ds)} text={gearCount(ds) > 1 ? 'VM 이 많은 순' : ''} />
        {issuesOf(ds).length ? <div className="svp-nl y">데이터스토어를 알 수 없습니다 — {issuesOf(ds).join(' · ')}</div> : null}
        <StoreTable ds={ds} t={t} narrow={narrow} /><Notes list={[dsNote(ds)]} />
      </> : null}
    </>
  );
}
/** 통합 탭의 스토리지 · 네트워크 묶음 — 앞의 몇 줄과 '모두 보기'. */
export function GearSection({ side, links, t, narrow, onAll }) {
  const g = links[side];
  return (
    <section className="svp-se">
      <Head icon={side === 'st' ? 'layers' : 'net'} title={side === 'st' ? '스토리지' : '네트워크'} n={num(g)} nTitle={gearNotes(side, g).join('\n')} text={side === 'st' ? hostNote(t) : howText(side, g)}><button type="button" className="more" onClick={onAll}>{side === 'st' ? '스토리지' : '네트워크'} 모두 보기 ›</button></Head>
      <Issues side={side} g={g} /><GearTable side={side} g={g} t={t} top={4} narrow={narrow} />{gearCount(g) == null && !g.issue ? <Notes list={gearNotes(side, g)} /> : null}
      {side === 'st' ? <Stores ds={links.ds} t={t} top={3} narrow={narrow} /> : null}
    </section>
  );
}
