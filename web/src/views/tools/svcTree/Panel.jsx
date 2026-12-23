/** '고른 서비스' 칸(시안 화면 1 · 2 · 4 · 6 · C1 · C4) — 요약 · 추가 자료 · 장비 표. 장비는 고를 때 받아 온다(트리에는 폴더 합계만 있다). */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { numOrNull } from '../../../numOrNull.js';
import { Loading, ErrorBox, VmLink } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { BACKUP_MEMBER, BACKUP_UNKNOWN_TITLE } from '../svcInventoryText.js';
import { Ic, FolderIc, SortBtn } from './icons.jsx';
import { Bar, ExtraTile, Pill } from './parts.jsx';
import { deviceRange } from './svcTreeCorp.js';
import { API, int, gbParts, memParts, ioParts, netParts, pctText, partsText, usageTone, isHot, partTitle, stateOf, sortDeviceRows, maxOf, rowKeys, whereText, clock, descendants, pathOf, OFF_TEXT, CORP_OFF_TEXT, STATE_TEXT } from './svcTreeText.js';

const W = { base: { n: 17, t: 11, st: 8, f: 13, os: 18, vcpu: 8, mem: 9, disk: 9, host: 7 }, xt: { n: 11, t: 8, st: 6, f: 9, os: 13, vcpu: 5, mem: 6, disk: 6, host: 7 }, bm: { n: 30, st: 18, f: 24, os: 28 }, cbase: { n: 13, t: 9, st: 7, vn: 15, f: 11, os: 15, vcpu: 7, mem: 8, disk: 8, host: 7 }, cxt: { n: 10, t: 7, st: 5, vn: 11, f: 8, os: 11, vcpu: 5, mem: 6, disk: 6, host: 6 }, cbm: { n: 26, st: 14, vn: 22, f: 17, os: 21 }, x: { cpu: 5, mem: 5, io: 6, net: 6, gpu: 3, backup: 4, faults: 4 } };
const COLS = [['n', '이름'], ['t', '종류'], ['st', '상태'], ['f', '폴더'], ['os', 'OS · 모델'], ['vcpu', 'vCPU', 1], ['mem', '메모리', 1], ['disk', '디스크', 1], ['host', '호스트']];
// 시안 화면 2 — 'VM 만' 의 칸은 화면 1 과 같고(그림은 반 폭이라 줄여 그렸다 — 주석 ①), '물리 서버만' 은 넷이다
const BM_COLS = [['n', '이름'], ['st', '상태'], ['f', '폴더'], ['os', '모델']];
const MIN_W = { all: 860, vm: 860, bm: 560 };
// 법인 줄을 골랐을 때만 — 폴더 칸 바로 앞에 'vCenter' 칸 하나(장비가 놓인 폴더의 vCenter). 표가 그만큼 넓어진다
const withVc = (cols) => cols.flatMap((c) => (c[0] === 'f' ? [['vn', 'vCenter'], c] : [c])); const VC_W = 120;

const No = ({ cls = '', title }) => <td className={`no ${cls}`} title={title}>—</td>;
function XTd({ def, r, wait, fail }) {
  const v = r.x?.[def.k]; const cls = `x${def.k === 'backup' ? '' : ' n'}`;
  if (wait) return <td className={`no ${cls}`} title={fail ? '값을 받지 못했습니다' : '값을 받아 오는 중입니다'}>{fail ? '—' : '…'}</td>;
  if (def.k === 'backup') {
    if (r.t === 'bm') return <No cls={cls} title="백업은 VM 단위입니다" />;
    if (v === undefined) return <No cls={cls} title="해당 없음 — Bareos 를 쓰지 않는 법인" />;
    return <td className={cls} title={BACKUP_MEMBER[v]?.title || BACKUP_UNKNOWN_TITLE}><Pill k={v} /></td>;
  }
  if (def.k === 'faults') {
    if (v == null) return <No cls={cls} title="장애를 읽지 못했습니다" />;
    const n = numOrNull(typeof v === 'object' ? v.host : v); if (n == null) return <No cls={cls} title="호스트의 장애를 읽지 못했습니다" />;
    return <td className={cls} title={r.t === 'vm' ? '이 VM 이 올라간 호스트의 장애' : undefined}>{n > 0 ? <span style={{ color: '#fca5a5', fontWeight: 600 }}>{r.t === 'vm' ? `호스트 ${int(n)}` : int(n)}</span> : '0'}</td>;
  }
  const n = numOrNull(v);
  if (n == null) return <No cls={cls} title={def.k === 'gpu' && v === undefined ? 'GPU 없음' : '값 없음'} />;
  if (def.kind === 'max') return <td className={cls}><span className={isHot(n) ? 'svt-hot' : ''}>{pctText(n)}</span><Bar p={n} color={usageTone(n)} /></td>;
  const p = def.k === 'io' ? ioParts(n) : netParts(n); return <td className={cls}>{p[0]}<span className="u"> {p[1]}</span></td>;
}
const Mini = ({ v, max }) => <span className="svt-mb"><span style={{ width: `${max > 0 ? Math.max(0, Math.min(100, (v / max) * 100)) : 0}%` }} /></span>;

const DeviceRow = React.memo(function DeviceRow({ r, vc, corp, view, extras, got, fail, max, hit }) {
  const s = stateOf(r); const bm = r.t === 'bm'; const mem = memParts(r.mem); const disk = gbParts(r.disk);
  const name = bm || !r.id ? r.n : <VmLink name={r.n} vcenterId={r.vc || vc} vmId={r.id} className="svt-a" />;
  const st = <td><span className={`svt-dot${s.color ? '' : ' no'}`} style={s.color ? { background: s.color } : undefined} />{s.text}</td>;
  const os = <td className={`cut${r.os ? '' : ' no'}`} title={r.os || undefined}>{r.os || '—'}</td>;
  const vn = corp ? <td className="cut" title={r.vn || undefined}>{r.vn || '—'}</td> : null;
  const x = extras.map((d) => <XTd key={d.k} def={d} r={r} wait={!got.includes(d.k)} fail={fail} />);
  if (view === 'bm') return <tr className={hit ? 'hit' : ''}><td className="nm" title={r.n}>{name}</td>{st}{vn}<td className="cut" title={r.f}>{r.f}</td>{os}{x}</tr>;
  return (
    <tr className={hit ? 'hit' : ''}>
      <td className="nm" title={r.n}>{name}</td>
      <td><span className="svt-kd"><Ic n={bm ? 'server' : 'vm'} />{bm ? '물리 서버' : 'VM'}</span></td>{st}{vn}
      <td className="cut" title={r.f}>{r.f}</td>{os}
      {r.vcpu == null ? <No cls="n" /> : <td className="n" title={bm ? '물리 서버의 코어 수' : undefined}>{int(r.vcpu)}<Mini v={r.vcpu} max={max.vcpu} /></td>}
      {mem ? <td className="n">{mem[0]}<span className="u"> {mem[1]}</span><Mini v={r.mem} max={max.mem} /></td> : <No cls="n" />}
      {disk ? <td className="n">{disk[0]}<span className="u"> {disk[1]}</span><Mini v={r.disk} max={max.disk} /></td> : <No cls="n" />}
      {r.host ? <td className="cut" title={r.host}>{r.host}</td> : <No />}{x}
    </tr>
  );
});

export function DeviceTable({ data, vc, corp, view, extras, got, fail, q, narrow }) {
  const [sort, setSort] = useState(null); const box = useRef(null);
  const cols = view === 'bm' ? BM_COLS : COLS; const heads = corp ? withVc(cols) : cols; const w = W[`${corp ? 'c' : ''}${view === 'bm' ? 'bm' : extras.length ? 'xt' : 'base'}`];
  // 보기를 바꿔 없어진 칸으로 정렬해 두었으면 정렬을 푼다(보이지 않는 칸의 순서를 남기지 않는다)
  const live = sort && (heads.some(([k]) => k === sort.k) || extras.some((d) => `x.${d.k}` === sort.k)) ? sort : null;
  const rows = useMemo(() => sortDeviceRows(data.rows, live), [data.rows, live]); const max = useMemo(() => maxOf(data.rows), [data.rows]); const keys = useMemo(() => rowKeys(data.rows), [data.rows]);
  const word = q.trim().toLowerCase();
  // 찾은 장비가 표 아래쪽에 있으면 그 줄까지 내린다(표 안에서만) — 말이 바뀔 때와 표가 새로 열릴 때 한 번
  useLayoutEffect(() => {
    const el = box.current; const row = word && el ? el.querySelector('tr.hit') : null; if (!row) return;
    const top = (el.querySelector('thead')?.offsetHeight || 0) + 4; const a = el.getBoundingClientRect(); const b = row.getBoundingClientRect();
    if (b.bottom > a.bottom || b.top < a.top + top) el.scrollTop += b.top - a.top - top;
  }, [word]);
  if (!data.rows.length) return <div className="svt-none">이 서비스에 든 장비가 없습니다</div>;
  return (
    <div ref={box} className={`svt-sc svt-tb${extras.length ? ' xt' : ''}`} tabIndex={0} role="region" aria-label="장비 표">
      <STable sortable={false} className={`svt-t${extras.length ? ' xt' : ''}${narrow ? ' svt-pin' : ''}`} style={narrow ? { minWidth: MIN_W[view] + (corp ? VC_W : 0) + extras.length * 90 } : undefined}>
        <thead><tr>
          {heads.map(([k, label, n]) => <th key={k} className={n ? 'n' : ''} style={{ width: `${w[k]}%` }} aria-sort={live?.k === k ? (live.dir === 'asc' ? 'ascending' : 'descending') : undefined}><SortBtn k={k} label={label} sort={live} onSort={setSort} /></th>)}
          {extras.map((d) => { const k = `x.${d.k}`; return <th key={k} className={`x${d.k === 'backup' ? '' : ' n'}`} style={{ width: `${W.x[d.k]}%` }} aria-sort={live?.k === k ? (live.dir === 'asc' ? 'ascending' : 'descending') : undefined}><SortBtn k={k} label={d.label} sort={live} onSort={setSort} /></th>; })}
        </tr></thead>
        <tbody>{rows.map((r) => <DeviceRow key={keys.get(r)} r={r} vc={vc} corp={corp} view={view} extras={extras} got={got} fail={fail} max={max} hit={!!word && r.n.toLowerCase().includes(word)} />)}</tbody>
      </STable>
    </div>
  );
}

const Tile = ({ label, children }) => <div className="svt-sm"><div className="l">{label}</div><div className="v">{children}</div></div>;
const NoV = <span className="no">—</span>;

export function Panel({ tree, rev, node, st, view, off, extras, extraKey, nonce, q, narrow, folded, onFold, onRefresh, busy, height, panelRef }) {
  const [res, setRes] = useState(null);   // { at: 줄 id, view, got: 받은 추가 자료, data } · { at, err }
  const run = useLatest(); const at = node ? node.id : ''; const g = node?.corp && !node.root ? node.corp : null; const { corp, vc, k } = deviceRange(node);   // g = vCenter 가 여럿인 법인 줄(합친 줄은 제목 · 장비 줄의 칸이 vCenter 줄과 같다)
  const bad = node?.off || ''; const skip = !node || folded || !!bad;   // 읽지 못한 vCenter 의 값은 지금 값이 아니다 — 받지도 보이지도 않는다
  useEffect(() => {
    if (skip) return;
    // 같은 서비스 · 같은 보기의 지난 값은 새 값이 올 때까지 남긴다(깜빡임 없이) — 다른 보기의 줄은 남기지 않는다(없는 장비가 잠깐 보인다)
    run(fetchJson(`${API}/devices`, { corp, vc, k, view, off: off ? 1 : 0, extra: extraKey }), (data) => setRes({ at, view, off, got: extraKey.split(','), data }), (err) => setRes((cur) => (cur && cur.at === at && cur.view === view && cur.off === off && cur.data ? { ...cur, err } : { at, view, off, err })));
  }, [skip, at, corp, vc, k, view, off, extraKey, nonce, run]);
  // 폴더가 그 사이 바뀌었으면(장비 응답의 판이 트리와 다르거나 그 폴더가 없어졌으면) 트리도 한 번 다시 받는다 — 위의 합계와 아래의 장비가 서로 다른 때의 것이 되지 않게. 쓰기가 끊임없이 이어지는 동안에는 세 번까지만(그 뒤는 ‘새로 고침’)
  const now = res && res.at === at && res.view === view && res.off === off ? res : null; const other = now?.err ? (now.err.status === 404 ? `404|${at}` : '') : now?.data && now.data.rev !== rev ? now.data.rev : '';
  const asked = useRef({ rev: '', n: 0 });
  useEffect(() => { const a = asked.current; if (busy) return; if (!other) { if (now) a.n = 0; return; } if (a.rev === other || a.n >= 3) return; a.rev = other; a.n += 1; onRefresh(); }, [busy, other, now, onRefresh]);
  const height2 = height != null ? { height } : undefined;
  if (!node) return <section ref={panelRef} className="svt-pan line" aria-label="고른 서비스"><div style={{ fontSize: 13, color: '#9fb0c9' }}>서비스를 고르면 여기에 그 서비스에 든 자원이 나옵니다</div></section>;
  const path = pathOf(tree, node.id); const sub = descendants(tree, node.id); const mine = now; const data = mine?.data || null; const root = node.root;
  const title = root && !node.vcn ? `${node.n} / vm` : node.n; const side = g ? `vCenter ${int(g.n)}곳` : node.vcn || path.join(' › '); const warn = node.corp ? node.corp.lost : bad ? STATE_TEXT[bad] || '읽지 못함' : '';
  const head = (
    <div className="svt-pan-h">
      {root || g ? <span aria-hidden="true" className={`sq${node.hollow ? ' ho' : ''}`} style={{ width: 14, height: 14, borderRadius: 4, margin: '0 3px', flex: 'none', ...(node.hollow ? { borderColor: node.color } : { background: node.color }) }} /> : <FolderIc s={20} />}
      <h2>{title}</h2>
      {warn ? <span className="svt-un">{warn}</span> : null}
      <span className="p">{side}{sub ? ` · 하위 폴더 ${int(sub)}개 포함` : ''}</span>
      <button type="button" className="svt-btn sm" aria-expanded={!folded} onClick={onFold}>{folded ? '펴기' : '접기'}<Ic n={folded ? 'chevU' : 'chev'} s={12} w={2.4} /></button>
    </div>
  );
  if (folded) return <section ref={panelRef} className="svt-pan line" aria-label="고른 서비스">{head}</section>;
  const disk = gbParts(st.disk); const used = gbParts(st.used); const usedP = st.disk > 0 && st.used != null ? Math.min(100, (st.used / st.disk) * 100) : null; const mem = memParts(st.mem); const vmOn = view !== 'bm'; const n = data ? data.total : null;
  const cut = data && data.total > data.rows.length;
  if (bad) {
    return (
      <section ref={panelRef} className="svt-pan" aria-label="고른 서비스" style={height2}>
        {head}
        <div className="svt-pan-b">
          <div className={`svt-sms${view === 'bm' ? ' n3' : view === 'vm' ? ' n5' : ''}`}>{[vmOn && 'VM', view !== 'vm' && '물리 서버', ...(vmOn ? ['vCPU', '메모리', '디스크', '호스트'] : [])].filter(Boolean).map((l) => <Tile key={l} label={l}>{NoV}</Tile>)}</div>
          <div className="svt-dh"><h3>장비</h3></div>
          <div className="svt-none">{g ? CORP_OFF_TEXT : OFF_TEXT[bad] || OFF_TEXT.unread}</div>
        </div>
      </section>
    );
  }
  return (
    <section ref={panelRef} className="svt-pan" aria-label="고른 서비스" style={height2}>
      {head}
      <div className="svt-pan-b">
        <div className={`svt-sms${view === 'bm' ? ' n3' : view === 'vm' ? ' n5' : ''}`}>
          {vmOn ? <Tile label="VM">{int(st.vm)}<i>켜짐 {int(st.on)}</i></Tile> : null}
          {view !== 'vm' ? <Tile label="물리 서버">{int(st.bm)}{data && st.bm > 0 && !g ? <i>{whereText(data.where)}</i> : null}</Tile> : null}
          {vmOn ? <>
            <Tile label="vCPU">{st.vcpu == null ? NoV : int(st.vcpu)}<i title={partTitle(st.vcpuU)}>VM 할당 합계{st.vcpuU ? ` · ${int(st.vcpuU)}대 모름` : ''}</i></Tile>
            <Tile label="메모리">{mem ? <>{mem[0]}<span>{mem[1]}</span></> : NoV}<i title={partTitle(st.memU)}>VM 할당 합계{st.memU ? ` · ${int(st.memU)}대 모름` : ''}</i></Tile>
            <Tile label="디스크">{disk ? <>{disk[0]}<span>{disk[1]}</span></> : NoV}{used ? <i title={partTitle(st.usedU)}>사용 {partsText(used)}</i> : null}
              {usedP != null ? <b role="img" aria-label={`할당 ${partsText(disk)} 가운데 사용 ${partsText(used)}`}><b style={{ width: `${usedP}%` }} /></b> : null}</Tile>
            <Tile label="호스트">{int(st.hosts)}<i>VM 이 올라간 ESXi</i></Tile>
          </> : null}
        </div>
        {extras.length ? <>
          <div className="svt-xh"><b>추가 자료</b><span>{busy ? '값을 받아 오는 중…' : data?.at ? `${clock(data.at)} 에 수집한 값` : ''}</span><button type="button" className="svt-btn sm" onClick={onRefresh} disabled={busy}>새로 고침</button></div>
          <div className={`svt-sms${extras.length > 6 ? ' n7' : ''}`} style={{ marginTop: 0 }}>{extras.map((d) => <ExtraTile key={d.k} def={d} x={st.x[d.k]} busy={busy} top={data?.top?.[d.k]?.n || (data ? '' : ' ')} />)}</div>
        </> : null}
        <div className="svt-dh"><h3>장비{n != null ? <> <span>{int(n)}</span></> : null}</h3>
          {data ? <span>{view === 'bm' ? '' : view === 'vm' ? `VM ${int(data.vms)}` : `물리 서버 ${int(data.total - data.vms)} · VM ${int(data.vms)}`}{cut ? `${view === 'bm' ? '' : ' · '}앞의 ${int(data.rows.length)}대만 보입니다` : ''}</span> : null}</div>
        {mine?.err && !(busy && mine.err.status === 404) ? <ErrorBox error={mine.err} /> : null}
        {data ? <DeviceTable key={at} data={data} vc={node.vc} corp={!!g} view={view} extras={extras} got={mine.got} fail={!!mine.err} q={q} narrow={narrow} /> : mine?.err ? null : <Loading />}
        {data && data.rows.length && extras.some((d) => d.k === 'backup') ? <div className="svt-note">물리 서버에는 백업 값이 없습니다(백업은 VM 단위). 값이 없는 칸은 ‘—’ 로 두고, 마우스를 올리면 까닭이 나옵니다.</div> : null}
      </div>
    </section>
  );
}
