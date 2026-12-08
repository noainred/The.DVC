import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { fetchJson, postJson, downloadFile } from '../../api.js';
import { Loading, ErrorBox, Modal } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { NOTE, MONO, ROW, GRID1, LINKBTN, Seg, Tiles, Pill } from './CvpNetParts.jsx';
import {
  CFG_VIEWS, CFG_NOTE, CHIPS, KIND_CHIPS, PERIODS, SEARCH_EXAMPLES, TONE,
  timeText, stateCell, failText, chipFilter, chipCounts, deviceTiles, feedTiles, searchTiles,
  pairText, noteText, diffSummary, lineStyle, SIGN, historyText, keyText, cvpRowText, groupTitle, groupDelta,
} from './cvpCfgText.js';

/**
 * CVP › 설정 백업(v3.60 — docs/design/cvp-config-backup). 관리자 전용(서버가 403 — ErrorBox 가 권한 안내로).
 * 마운트 1회 + 새로고침(폴링 없음). 판정은 서버(cvp/cfgbak) — 여기는 그리기만. 늦게 온 이전 응답은 버린다.
 */
export default function CvpCfgBackupView() {
  const [view, setView] = useState('devices');
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [reload, setReload] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/cfgbak').then((x) => { if (my === seq.current) setData(x); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [reload]);
  const refresh = () => setReload((x) => x + 1);
  return (
    <div style={GRID1}>
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={ROW}>
          <b style={{ fontSize: 15 }}>설정 백업</b>
          <Pill color={TONE.dim}>관리자 전용</Pill>
          <Pill color={TONE.dim}>읽기 전용 — 장비 설정을 고치거나 되돌리지 않습니다</Pill>
          <button type="button" className="btn" style={{ marginLeft: 'auto' }} onClick={refresh}>새로고침</button>
        </div>
        <div style={NOTE}><BoldText text={CFG_NOTE} /></div>
        <div style={ROW}>
          <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>보기</span>
          <Seg label="보기" value={view} onChange={setView} items={CFG_VIEWS} />
        </div>
        {data && data.settings && !data.settings.enabled && !data.worker?.demo && (
          <div className="banner">설정 백업이 <b>꺼져 있습니다</b>. ‘CVP 설정’ 탭의 설정 백업 구획에서 켜면 정한 시각부터 받습니다(지금 받기는 꺼져 있어도 됩니다).</div>
        )}
        {data && data.settingsUnreadable && <div className="banner" style={{ borderColor: 'var(--amber)' }}>설정 백업 설정 파일을 읽지 못했습니다 — 엣지에는 설정을 내려보내지 않고(현장 값 유지), 저장도 막았습니다.</div>}
      </div>
      {err && <ErrorBox error={err} />}
      {!data && !err && <Loading />}
      {data && view === 'devices' && <DevicesView data={data} onChanged={refresh} />}
      {data && view === 'feed' && <FeedView />}
      {data && view === 'search' && <SearchView />}
    </div>
  );
}

function DevicesView({ data, onChanged }) {
  const [chip, setChip] = useState('all');
  const [corp, setCorp] = useState('');
  const [sel, setSel] = useState(null);
  const devices = Array.isArray(data.devices) ? data.devices : [];
  const corps = [...new Set(devices.map((d) => d.corpName || ''))].sort();
  const inCorp = corp ? devices.filter((d) => (d.corpName || '') === corp) : devices;
  const counts = chipCounts(inCorp);
  const shown = chipFilter(inCorp, chip);
  const pick = sel && shown.find((d) => d.cvpId === sel.cvpId && d.key === sel.key) ? sel : (shown[0] ? { cvpId: shown[0].cvpId, key: shown[0].key } : null);
  return (<>
    <Tiles tiles={deviceTiles(data.tiles)} />
    {(data.cvps || []).some((c) => c.errKind) && (
      <div className="card" style={{ minWidth: 0 }}>
        <b style={{ fontSize: 13 }}>CVP 단위로 받지 못한 곳</b>
        {(data.cvps || []).filter((c) => c.errKind).map((c) => (
          <div key={c.cvpId} style={{ ...NOTE, marginTop: 4 }}><b>{c.cvpName}</b>{c.corpName ? ` · ${c.corpName}` : ''} — {cvpRowText(c)}{c.lastOkAt ? ` · 마지막으로 받은 때 ${timeText(c.lastOkAt)}` : ''}</div>
        ))}
      </div>
    )}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start', minWidth: 0 }}>
      <div className="card" style={{ flex: '1 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={ROW}>
          <b style={{ fontSize: 14 }}>장비</b>
          {corps.length > 1 && (
            <Select className="input" value={corp} onChange={(e) => setCorp(e.target.value)} aria-label="법인" style={{ maxWidth: 200 }}>
              <option value="">전 법인</option>
              {corps.map((c) => <option key={c || 'none'} value={c}>{c || '법인 미지정'}</option>)}
            </Select>
          )}
        </div>
        <div role="group" aria-label="상태로 거르기" style={ROW}>
          {CHIPS.map(([k, l]) => <button key={k} type="button" className={`tab${chip === k ? ' active' : ''}`} onClick={() => setChip(k)}>{l} <b style={MONO}>{counts[k]}</b></button>)}
        </div>
        {devices.length === 0 ? (
          <div style={NOTE}>아직 받은 설정이 없습니다. 설정 백업을 켜면 정한 시각에 받고, ‘지금 받기’ 로 바로 받을 수도 있습니다(CVP 수집이 장비 목록을 먼저 만들어야 합니다).</div>
        ) : (
          <STable className="v3-table" minWidth={460} limit={500}>
            <thead><tr><th>장비 · 법인</th><th>마지막 백업</th><th>마지막 변경</th><th>기준 대비</th></tr></thead>
            <tbody>
              {shown.map((d) => {
                const c = stateCell(d);
                const on = pick && pick.cvpId === d.cvpId && pick.key === d.key;
                return (
                  <tr key={`${d.cvpId}|${d.key}`} style={on ? { background: 'var(--row-sel, rgba(59,130,246,0.14))' } : undefined}>
                    <td data-sort={d.hostname}>
                      <button type="button" style={LINKBTN} onClick={() => setSel({ cvpId: d.cvpId, key: d.key })}>{d.hostname}</button>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{d.corpName || '법인 미지정'}{d.demo ? ' · 데모' : ''}</div>
                    </td>
                    <td data-sort={d.lastOkAt ?? ''} style={MONO} title={d.state === 'fail' ? '받지 못함 — 마지막으로 받은 때' : '마지막으로 받은(같음을 확인한) 때'}>{timeText(d.state === 'fail' ? d.lastOkAt : (d.checkedAt ?? d.lastOkAt))}</td>
                    <td data-sort={d.changedAt ?? ''} style={MONO}>{d.first ? '첫 판' : timeText(d.changedAt)}</td>
                    <td data-sort={d.state}><span title={c.title}><Pill color={c.tone}>{c.label}</Pill></span></td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
        )}
        <div style={NOTE}>표 제목을 누르면 정렬됩니다. 받지 못한 장비는 ‘같음’ 으로 쓰지 않고 마지막으로 받은 시각을 보입니다. {keyText(data.key)}</div>
      </div>
      <div style={{ flex: '999 1 620px', minWidth: 0 }}>
        {pick ? <DeviceDetail key={`${pick.cvpId}|${pick.key}`} target={pick} dev={devices.find((d) => d.cvpId === pick.cvpId && d.key === pick.key)} onChanged={onChanged} /> : <div className="card" style={NOTE}>장비를 고르면 비교가 보입니다.</div>}
      </div>
    </div>
  </>);
}

function DeviceDetail({ target, dev, onChanged }) {
  const [mode, setMode] = useState('base');
  const [at, setAt] = useState(null);
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/cfgbak/device', { cvpId: target.cvpId, key: target.key, mode, ...(at ? { at } : {}) })
      .then((x) => { if (my === seq.current) setR(x); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [target.cvpId, target.key, mode, at, tick]);
  const act = async (fn, okText) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: okText }); setTick((x) => x + 1); onChanged && onChanged(); }
    catch (e) { setMsg({ ok: false, err: e }); }
    finally { setBusy(false); }
  };
  const setBase = () => act(() => postJson('/tools/cvp/cfgbak/base', { cvpId: target.cvpId, key: target.key, ...(r?.b?.id ? { id: r.b.id } : {}) }), '이 판을 기준으로 삼았습니다 — 이제부터 이 판과 비교합니다.');
  const collect = () => act(() => postJson('/tools/cvp/cfgbak/collect', { cvpId: target.cvpId, key: target.key }), '받기를 요청했습니다 — 엣지 위임 CVP 는 다음 설정 pull(최대 몇 분) 뒤에 받습니다. 잠시 뒤 새로고침하세요.');
  const download = (id) => downloadFile(`/tools/cvp/cfgbak/version/download?id=${encodeURIComponent(id)}`).catch((e) => setMsg({ ok: false, err: e }));
  const openFull = (id) => fetchJson('/tools/cvp/cfgbak/version', { id }).then(setFull).catch((e) => setMsg({ ok: false, err: e }));
  return (
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={ROW}>
        <b style={{ ...MONO, fontSize: 15 }}>{dev?.hostname || target.key}</b>
        <Seg label="비교" value={mode} onChange={(m) => { setMode(m); }} items={[['base', '기준 대비'], ['prev', '직전 대비']]} />
        {at ? <button type="button" className="btn" onClick={() => setAt(null)}>최신 판으로</button> : null}
      </div>
      {dev?.state === 'fail' && <div className="banner" style={{ borderColor: 'var(--red)' }}>설정을 받지 못했습니다 — {failText(dev)}. 아래는 마지막으로 받은 판입니다.</div>}
      {err && <ErrorBox error={err} />}
      {!r && !err && <Loading />}
      {r && (<>
        {pairText(r) && <div style={{ ...NOTE, ...MONO }}>{pairText(r)}</div>}
        {r.diff ? (
          <div style={{ border: '1px solid var(--border)', borderRadius: 10, background: 'var(--bg-sunk, rgba(0,0,0,0.25))', overflowX: 'auto' }}>
            <div style={{ minWidth: 480, padding: '8px 0', ...MONO, fontSize: 12.5, lineHeight: 1.7 }}>
              {r.diff.hunks.length === 0 ? <div style={{ padding: '0 14px', color: 'var(--text-dim)' }}>(차이 0줄)</div> : r.diff.hunks.map((h, i) => (
                <div key={i} style={{ borderTop: i ? '1px dashed var(--border)' : 0 }}>
                  <div style={{ padding: '0 14px', ...lineStyle('@') }}><span style={{ display: 'inline-block', width: 22 }}>@</span>{h.head || '(맨 위)'}</div>
                  {h.lines.map((l, j) => (
                    <div key={j} style={{ padding: '0 14px', whiteSpace: 'pre', ...lineStyle(l.s) }}><span style={{ display: 'inline-block', width: 22, color: 'var(--text-dim)' }}>{SIGN[l.s] ?? ' '}</span>{l.t}</div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : <div style={NOTE}><BoldText text={noteText(r)} /></div>}
        {r.diff && <div style={NOTE}>{diffSummary(r.diff)}</div>}
        <div style={{ ...ROW, gap: '6px 14px', fontSize: 12, color: 'var(--text-dim)' }}><span>+ 더해진 줄</span><span>− 빠진 줄</span><span>~ 비밀 줄(값 없이 ‘바뀜’ 만)</span></div>
        <div style={ROW}>
          <button type="button" className="btn" disabled={busy || dev?.pending} onClick={collect} title={dev?.pending ? '이미 요청했습니다' : ''}>{dev?.pending ? '받기 요청됨' : '지금 받기'}</button>
          <button type="button" className="btn" disabled={busy || !r.b} onClick={setBase}>{at ? '이 판을 기준으로 삼기' : '지금 판을 기준으로 삼기'}</button>
          <button type="button" className="btn" disabled={!r.b} onClick={() => openFull(r.b.id)}>판 전체 보기</button>
          <button type="button" className="btn" disabled={!r.b} onClick={() => download(r.b.id)}>가린 판 내려받기</button>
        </div>
        {msg && (msg.ok ? <div className="banner" style={{ borderColor: 'var(--green)' }}>{msg.text}</div> : <ErrorBox error={msg.err} />)}
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div style={{ ...ROW, paddingBottom: 6 }}>
            <b style={{ fontSize: 13 }}>변경 이력</b>
            <span style={NOTE}>바뀐 판만 저장합니다 · 이 장비 {r.historyTotal}판{r.oldestAt ? ` · 가장 오래된 판 ${timeText(r.oldestAt)}` : ''}</span>
          </div>
          {(r.history || []).map((h) => (
            <div key={h.id} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center', padding: '6px 0', borderTop: '1px solid var(--border)', fontSize: 12.5 }}>
              <button type="button" style={{ ...LINKBTN, fontWeight: r.b?.id === h.id ? 700 : 400 }} onClick={() => setAt(h.id)} title="이 판을 ‘지금’ 자리에 놓고 비교합니다">{timeText(h.seenAt)}</button>
              {h.isBase ? <Pill color={TONE.blue}>기준</Pill> : null}
              <span style={{ color: 'var(--text)', overflowWrap: 'anywhere', flex: '1 1 240px', minWidth: 0 }}>{historyText(h)}</span>
            </div>
          ))}
          {r.device?.baseBy && <div style={{ ...NOTE, marginTop: 4 }}>기준: {timeText(r.device.baseAt)} · {r.device.baseBy}{r.device.baseNote ? ` · ${r.device.baseNote}` : ''}</div>}
        </div>
      </>)}
      {full && <FullVersion v={full} onClose={() => setFull(null)} />}
    </div>
  );
}

function FullVersion({ v, onClose }) {
  return (
    <Modal title={`판 전체 보기 — ${v.hostname}`} onClose={onClose} width={960} resizable>
      <div style={{ ...NOTE, marginBottom: 8 }}>처음 본 시각 {timeText(v.seenAt)} · {v.lines.length}줄 · 가린 줄 {v.secretLines}{v.centralMasked ? ` · 중앙이 더 가린 줄 ${v.centralMasked}` : ''}</div>
      <pre style={{ margin: 0, overflow: 'auto', ...MONO, fontSize: 12.5, lineHeight: 1.6, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>{v.lines.join('\n')}</pre>
    </Modal>
  );
}

function FeedView() {
  const [days, setDays] = useState('7');
  const [kind, setKind] = useState('all');
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null); setR(null);
    fetchJson('/tools/cvp/cfgbak/feed', { days, kind }).then((x) => { if (my === seq.current) setR(x); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [days, kind]);
  const maxBar = Math.max(1, ...((r?.bars || []).map((b) => b.n)));
  return (<>
    <div className="card" style={{ minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '10px 18px', alignItems: 'center' }}>
      <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>기간</span>
      <Seg label="기간" value={days} onChange={setDays} items={PERIODS} />
      <div role="group" aria-label="구획으로 거르기" style={ROW}>
        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>구획</span>
        {KIND_CHIPS.map(([k, l]) => <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} onClick={() => setKind(k)}>{l}</button>)}
      </div>
    </div>
    {err && <ErrorBox error={err} />}
    {!r && !err && <Loading />}
    {r && (<>
      <Tiles tiles={feedTiles(r.tiles)} />
      <div className="card" style={{ minWidth: 0 }}>
        <div style={ROW}><b style={{ fontSize: 14 }}>날짜별 바뀐 장비 수</b><span style={NOTE}>최근 14일 · 막대 위 숫자가 장비 수</span></div>
        <div style={{ overflowX: 'auto' }}>
          <div role="img" aria-label="최근 14일 날짜별 바뀐 장비 수" style={{ display: 'grid', gridTemplateColumns: 'repeat(14, minmax(34px, 1fr))', gap: 6, alignItems: 'end', minWidth: 560, height: 130, marginTop: 8 }}>
            {r.bars.map((b) => (
              <div key={b.day} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: '100%', minWidth: 0 }}>
                <span style={{ ...MONO, fontSize: 11.5 }}>{b.n || '·'}</span>
                <div style={{ width: '100%', maxWidth: 44, borderRadius: '4px 4px 0 0', background: b.n ? 'var(--accent-2)' : 'var(--border)', height: b.n ? Math.max(8, Math.round((b.n / maxBar) * 78)) : 3 }} />
                <span style={{ ...MONO, fontSize: 11, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{b.day}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      {r.groups.length === 0 && <div className="card" style={NOTE}>이 기간 · 이 구획에서 바뀐 설정이 없습니다(받은 {r.tiles.read}대 기준 — 받지 못한 {r.tiles.fail}대는 알 수 없습니다).</div>}
      {groupsByDay(r.groups).map(([day, list]) => (
        <div key={day} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
          <div style={ROW}><b style={{ ...MONO, fontSize: 13 }}>{day}</b><span style={NOTE}>변경 묶음 {list.length}개</span></div>
          {list.map((g, i) => (
            <div key={i} className="card" style={{ minWidth: 0, display: 'flex', flexWrap: 'wrap', gap: '10px 18px', alignItems: 'flex-start' }}>
              <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={ROW}>
                  <span style={{ ...MONO, fontSize: 12, color: 'var(--text-dim)' }}>{timeText(g.at).slice(6)}</span>
                  {g.corps.length ? <span style={{ fontSize: 12 }}>{g.corps.join(' · ')}</span> : null}
                  <Pill color={TONE.dim}>{groupDelta(g)}</Pill>
                  {g.drift ? <Pill color={TONE.amber}>기준에서 벗어남</Pill> : null}
                  {g.demo ? <span style={NOTE}>데모</span> : null}
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{groupTitle(g)}</div>
                <div style={ROW}>
                  {g.devices.map((d) => <span key={`${d.cvpId}|${d.key}`} style={{ ...MONO, fontSize: 12, padding: '1px 8px', border: '1px solid var(--border)', borderRadius: 6 }}>{d.hostname}</span>)}
                  {g.devicesTotal > g.devices.length ? <span style={NOTE}>외 {g.devicesTotal - g.devices.length}대</span> : null}
                </div>
              </div>
              <div style={{ flex: '2 1 420px', minWidth: 0, border: '1px solid var(--border)', borderRadius: 10, overflowX: 'auto' }}>
                <div style={{ minWidth: 360, padding: '6px 0', ...MONO, fontSize: 12.5, lineHeight: 1.7 }}>
                  {headsOf(g.lines).map((l, j) => (
                    <div key={j} style={{ padding: '0 14px', whiteSpace: 'pre', ...lineStyle(l.s) }}><span style={{ display: 'inline-block', width: 22, color: 'var(--text-dim)' }}>{SIGN[l.s] ?? ' '}</span>{l.t}</div>
                  ))}
                  {g.linesMore ? <div style={{ padding: '0 14px', color: 'var(--text-dim)' }}>… 바뀐 줄 {g.linesMore}개 더(장비별 비교에서 봅니다)</div> : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
      <div style={NOTE}>하루 한 번 받으므로 시각은 ‘바뀐 것을 처음 본 판’ 의 시각입니다. 하루 안에 바꿨다가 되돌린 변경은 보이지 않습니다.{r.truncated ? ' 기간 안의 변경이 많아 앞부분만 보입니다.' : ''}</div>
    </>)}
  </>);
}
/** 묶음 → 날짜별(순서 유지). */
function groupsByDay(groups) {
  const m = new Map();
  for (const g of groups || []) { if (!m.has(g.day)) m.set(g.day, []); m.get(g.day).push(g); }
  return [...m.entries()];
}
/** 바뀐 줄 앞에 구획 머리('@')를 끼운다(구획이 바뀔 때만). */
function headsOf(lines) {
  const out = []; let cur = null;
  for (const l of lines || []) {
    if (l.h !== cur) { if (l.h) out.push({ s: '@', t: l.h }); cur = l.h; }
    out.push({ s: l.s, t: l.t });
  }
  return out;
}

function SearchView() {
  const [q, setQ] = useState(SEARCH_EXAMPLES[0]);
  const [asked, setAsked] = useState(SEARCH_EXAMPLES[0]);
  const [mode, setMode] = useState('has');
  const [shape, setShape] = useState('');
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [dlErr, setDlErr] = useState(null);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null); setR(null); setShape('');
    fetchJson('/tools/cvp/cfgbak/search', { q: asked }).then((x) => { if (my === seq.current) setR(x); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [asked]);
  const go = (v) => { const t = String(v ?? q).trim(); setQ(t); setMode('has'); setAsked(t); };
  const rows = !r ? [] : mode === 'has' ? (shape ? r.has.filter((h) => h.lines.includes(shape)) : r.has) : mode === 'no' ? r.no : r.unknown;
  return (<>
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <form style={ROW} onSubmit={(e) => { e.preventDefault(); go(); }}>
        <label htmlFor="cfgq" style={{ fontSize: 12, color: 'var(--text-dim)' }}>찾을 글자</label>
        <input id="cfgq" className="input" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 260px', minWidth: 0, ...MONO }} />
        <button type="submit" className="btn primary">찾기</button>
      </form>
      <div role="group" aria-label="예" style={ROW}>
        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>예</span>
        {SEARCH_EXAMPLES.map((x) => <button key={x} type="button" className={`tab${asked === x ? ' active' : ''}`} style={MONO} onClick={() => go(x)}>{x}</button>)}
      </div>
      <div style={NOTE}>글자 그대로 찾습니다(정규식 아님 · 대소문자 구분 없음 · 3글자 이상). 비밀 값은 저장하지 않아 값으로는 찾을 수 없고, 그 줄이 있는지만 봅니다.</div>
    </div>
    {err && <ErrorBox error={err} />}
    {!r && !err && <Loading />}
    {r && (<>
      <Tiles tiles={searchTiles(r)} />
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start', minWidth: 0 }}>
        <div className="card" style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={ROW}><b style={{ fontSize: 14 }}>줄 모양별</b><span style={NOTE}>누르면 오른쪽 표가 그 줄로 좁혀집니다</span></div>
          {r.groups.length === 0 ? <div style={NOTE}>찾은 줄이 없습니다.</div> : r.groups.map((g) => (
            <button key={g.line} type="button" aria-pressed={shape === g.line} onClick={() => { setMode('has'); setShape(shape === g.line ? '' : g.line); }}
              style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center', width: '100%', minHeight: 40, padding: '6px 12px', borderRadius: 8, cursor: 'pointer', font: 'inherit', textAlign: 'left',
                border: `1px solid ${shape === g.line ? 'var(--accent)' : 'var(--border)'}`, background: shape === g.line ? 'rgba(59,130,246,0.14)' : 'transparent', color: 'var(--text)' }}>
              <span style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere', ...MONO, fontSize: 12.5 }}>{g.line}</span>
              <span style={{ ...MONO, fontWeight: 600 }}>{g.count}대</span>
            </button>
          ))}
        </div>
        <div className="card" style={{ flex: '999 1 600px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={ROW}>
            <b style={{ fontSize: 14 }}>장비</b>
            <Seg label="결과" value={mode} onChange={(m) => { setMode(m); if (m !== 'has') setShape(''); }} items={[['has', `있는 장비 ${r.counts.has}`], ['no', `없는 장비 ${r.counts.no}`], ['unknown', `알 수 없음 ${r.counts.unknown}`]]} />
            <button type="button" className="btn" onClick={() => { setDlErr(null); downloadFile(`/tools/cvp/cfgbak/search.csv?q=${encodeURIComponent(r.q)}`).catch(setDlErr); }}>표 내려받기(CSV)</button>
          </div>
          {dlErr && <ErrorBox error={dlErr} />}
          <STable className="v3-table" minWidth={560} limit={500}>
            <thead><tr><th>장비</th><th>법인</th><th>{mode === 'has' ? '찾은 줄' : '상태'}</th><th>판</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={`${x.cvpId}|${x.key}`}>
                  <td style={MONO}>{x.hostname}</td>
                  <td>{x.corpName || '—'}</td>
                  <td style={{ ...MONO, fontSize: 12, overflowWrap: 'anywhere' }}>{mode === 'has' ? x.lines.join(' | ') : mode === 'no' ? '줄 없음' : `알 수 없음 — ${x.reason}`}</td>
                  <td data-sort={x.at ?? ''} style={MONO}>{timeText(x.at)}</td>
                </tr>
              ))}
            </tbody>
          </STable>
          <div style={NOTE}>{mode === 'unknown' ? '설정을 받지 못했거나 받은 판이 없는 장비입니다. 줄이 있다고도 없다고도 말하지 않습니다.' : shape ? '줄 모양 하나로 좁힌 상태입니다 — 같은 줄을 다시 누르면 풀립니다.' : '가장 최근에 받은 판 기준입니다.'}</div>
        </div>
      </div>
    </>)}
  </>);
}

