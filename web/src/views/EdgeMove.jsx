import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import { fmtTime } from '../util/fmt.js';
import Select from '../components/Select.jsx';
import { acceptNotes, agoText, CENTRAL, historyResultText, resultText, sourceKeyOf } from './edgeMoveText.js';

/**
 * 설정 › 엣지 › 담당 엣지 이관(결정 D7 · 2026-12-19 사용자 '법인별 엣지 수는 유동적' · 카드 답 '엣지 이관 화면 하나').
 *   엣지를 새로 두거나 걷어낼 때, 그 엣지가 맡던 장비(스토리지 · SAN 스위치 · PDU · Veeam · CVP)를 한 화면에서 골라 다른 엣지(또는 중앙)로 옮긴다.
 *   서버: GET/POST /admin/edge-move(관리자 · 전체 범위 · 관리자 판본). 엣지는 다음 설정 받기에서 새 몫을 받는다.
 *   v3.111(V10 — 설계 정렬): 법인 관리 vCenter 도 옮긴다(담당 엣지 corpAgent 만 바꾼다 · 비밀 이동 없음 · 중앙 직접으로는 옮기지 않음 · 작업 기록).
 */
export default function EdgeMove() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [source, setSource] = useState('');   // '' = 아직 고르지 않음 · CENTRAL = 중앙 직접 · 그 밖 = 엣지 이름(소문자 키)
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [target, setTarget] = useState(null);  // null = 고르지 않음 · '' = 중앙 · 이름
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const seq = useRef(0);
  const dataRef = useRef(null);   // 옮긴 뒤 다시 읽기가 실패해도 결과 카드를 오류 상자로 덮지 않는다(반증 L5)
  const [reloadErr, setReloadErr] = useState(null);
  const [hist, setHist] = useState(null);       // 결정 D7: 지난 이관(작업 기록) — null = 읽는 중
  const [histErr, setHistErr] = useState(null);
  const hseq = useRef(0);
  const loadHist = () => {
    const my = ++hseq.current;
    return fetchJson('/admin/edge-move/history')
      .then((d) => { if (my === hseq.current) { setHist(d); setHistErr(null); } })
      .catch((e) => { if (my === hseq.current) setHistErr(e?.message || '읽기 실패'); });
  };

  const load = () => {
    const my = ++seq.current;
    return fetchJson('/admin/edge-move')
      .then((d) => { if (my === seq.current) { dataRef.current = d; setData(d); setErr(null); setReloadErr(null); } })
      .catch((e) => { if (my === seq.current) { if (dataRef.current) setReloadErr(e?.message || '다시 읽기 실패'); else setErr(e); } });
  };
  useEffect(() => { load(); loadHist(); }, []);

  const kindLabel = useMemo(() => Object.fromEntries((data?.kinds || []).map((k) => [k.key, k.label])), [data]);
  const rows = useMemo(() => {
    if (!data || !source) return [];
    const needle = q.trim().toLowerCase();
    return (data.devices || []).filter((d) => sourceKeyOf(d.agent) === source
      && (kind === 'all' || d.kind === kind)
      && (!needle || `${d.name} ${d.host} ${d.type}`.toLowerCase().includes(needle)));
  }, [data, source, kind, q]);

  if (err) return <ErrorBox error={err} />;
  if (!data) return <Loading />;

  const edges = data.edges || [];
  const keyOf = (d) => `${d.kind}\u0000${d.id}`;
  const pickedRows = rows.filter((d) => picked.has(keyOf(d)));
  const allOn = rows.length > 0 && pickedRows.length === rows.length;
  const toggle = (d) => setPicked((p) => { const n = new Set(p); const k = keyOf(d); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleAll = () => setPicked((p) => { const n = new Set(p); for (const d of rows) { if (allOn) n.delete(keyOf(d)); else n.add(keyOf(d)); } return n; });
  const choose = (key) => { setSource(key); setPicked(new Set()); setTarget(null); setResult(null); };
  const sourceName = source === CENTRAL ? '중앙(직접 수집)' : (edges.find((e) => e.name.toLowerCase() === source)?.name || source);
  // 새 담당은 중앙이 아는 엣지만(서버 pickTarget 과 같은 규칙) — '등록부에만 있는 이름' 은 걷어낸 엣지일 수 있다.
  const targets = [{ value: '', label: '중앙(직접 수집)' }, ...edges.filter((e) => e.known).map((e) => ({ value: e.name, label: e.name }))]
    .filter((t) => sourceKeyOf(t.value) !== source);
  const targetEdge = target ? edges.find((e) => e.name === target) : null;
  const blockedNotes = target !== null ? acceptNotes(pickedRows, targetEdge?.accepts, kindLabel, { toCentral: target === '' }) : [];
  const overMax = pickedRows.length > (data.maxItems || 2000);
  const canMove = !data.isEdge && !busy && pickedRows.length > 0 && target !== null && !overMax;

  const move = async () => {
    const toText = target === '' ? '중앙(직접 수집)' : target;
    const vcN = pickedRows.filter((d) => d.kind === 'vcenter').length;   // v3.111 V10 — 법인 관리 vCenter 는 비밀이 중앙에 없다(옮기지 않음 · 새 엣지에 따로 넣는다)
    if (!window.confirm(`선택한 ${pickedRows.length}대의 담당을 '${sourceName}' 에서 '${toText}' 로 옮길까요?\n\n저장된 비밀번호는 그대로 갑니다. 각 엣지는 다음 설정 받기 때 새 몫을 받습니다.${vcN ? `\n\n법인 관리 vCenter ${vcN}대는 담당 엣지만 바뀝니다 — 계정 · 비밀번호는 중앙에 없어 옮기지 않습니다. 새 엣지의 vCenter 설정에 같은 id 로 등록해 두어야 수집이 이어집니다.` : ''}`)) return;
    setBusy(true);
    const r = await postJson('/admin/edge-move', { items: pickedRows.map((d) => ({ kind: d.kind, id: d.id })), to: target })
      .catch((e) => ({ ok: false, reason: e?.message || '저장 실패' }));
    setBusy(false);
    setResult({ ...r, toText });
    setPicked(new Set());
    await load();
    loadHist();
  };

  return (
    <div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        각 엣지는 다음 설정 받기 때 새 몫을 받고 옛 몫은 내려놓습니다. 새 담당은 중앙이 아는 엣지만 고를 수 있고, Veeam · 법인 관리 vCenter 는 개별 토큰을 받은 엣지만 받을 수 있습니다. 법인 관리 vCenter 는 담당 엣지만 바뀌고 비밀번호는 옮기지 않습니다(중앙에 없음 — 새 엣지에 등록해 두세요).
      </p>
      {data.isEdge && <div className="card" style={{ padding: 12, marginBottom: 12, borderColor: 'var(--amber)' }}>이 포탈은 엣지입니다. 담당 엣지는 중앙 포탈에서 바꿉니다(엣지의 등록부는 중앙 사본이라 다음 설정 받기에 되돌아갑니다).</div>}
      {(data.unreadable || []).length > 0 && (
        <div className="card" style={{ padding: 12, marginBottom: 12, borderColor: 'var(--red)' }}>
          등록부를 읽지 못한 종류: <b>{data.unreadable.map((u) => u.label).join(', ')}</b>. 이 종류의 장비는 목록에 없고(0대라는 뜻이 아닙니다) 옮길 수도 없습니다.
        </div>
      )}

      <b style={{ fontSize: 14 }}>1. 옮길 장비가 있는 곳 고르기</b>
      <div className="table-wrap" style={{ margin: '8px 0 18px' }}>
        <STable minWidth={640}>
          <thead><tr><th>담당</th><th>상태</th><th className="right">맡은 장비</th><th>종류별</th><th>마지막 연락</th><th data-nosort className="right">고르기</th></tr></thead>
          <tbody>
            {edges.map((e) => {
              const k = e.name.toLowerCase();
              return (
                <tr key={k} style={source === k ? { background: 'rgba(56,189,248,.10)' } : undefined}>
                  <td><b>{e.name}</b></td>
                  <td>{e.known ? <span className="muted">중앙이 아는 엣지</span> : <span style={{ color: 'var(--amber)' }}>등록부에만 있는 이름</span>}</td>
                  <td className="right tabular" data-sort={e.total}>{e.total}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{byKindText(e.byKind, kindLabel)}</td>
                  <td data-sort={e.lastContact ?? ''}>{agoText(e.lastContact)}</td>
                  <td className="right"><button className="tab" onClick={() => choose(k)}>보기</button></td>
                </tr>
              );
            })}
            <tr data-pin style={source === CENTRAL ? { background: 'rgba(56,189,248,.10)' } : undefined}>
              <td><b>중앙(직접 수집)</b></td>
              <td className="muted">—</td>
              <td className="right tabular">{data.central?.total || 0}</td>
              <td className="muted" style={{ fontSize: 12 }}>{byKindText(data.central?.byKind, kindLabel)}</td>
              <td className="muted">—</td>
              <td className="right"><button className="tab" onClick={() => choose(CENTRAL)}>보기</button></td>
            </tr>
          </tbody>
        </STable>
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: -10 }}>
        '등록부에만 있는 이름' 은 장비에 담당으로 적혀 있지만 중앙이 그 엣지를 알지 못하는 경우입니다(걷어낸 엣지이거나 이름이 바뀐 경우일 수 있습니다).
        마지막 연락은 이 포탈이 재시작한 뒤부터만 셉니다.
      </p>

      {source && (
        <>
          <div className="flex between wrap gap" style={{ alignItems: 'center', margin: '14px 0 6px' }}>
            <b style={{ fontSize: 14 }}>2. 옮길 장비 고르기 <span className="muted" style={{ fontWeight: 400 }}>· {sourceName} · {rows.length}대</span></b>
            <div className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <Select className="select" value={kind} onChange={(e) => { setKind(e.target.value); setPicked(new Set()); }}>
                <option value="all">모든 종류</option>
                {(data.kinds || []).map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
              </Select>
              <input className="input" style={{ width: 200, minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 · 주소 · 모델 찾기" />
            </div>
          </div>
          <div className="table-wrap">
            <STable minWidth={640}>
              <thead><tr>
                <th data-nosort style={{ width: 32 }}><input type="checkbox" aria-label="모두 고르기" checked={allOn} onChange={toggleAll} disabled={!rows.length} /></th>
                <th>종류</th><th>이름</th><th>주소</th><th>모델</th><th>켜짐</th>
              </tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={6} className="center muted" style={{ padding: 20 }}>이 담당의 장비가 없습니다{kind !== 'all' || q ? '(필터 적용 중)' : ''}.</td></tr>}
                {rows.map((d) => (
                  <tr key={keyOf(d)} style={picked.has(keyOf(d)) ? { background: 'rgba(56,189,248,.08)' } : undefined}>
                    <td><input type="checkbox" aria-label={`${d.name} 고르기`} checked={picked.has(keyOf(d))} onChange={() => toggle(d)} /></td>
                    <td>{kindLabel[d.kind] || d.kind}</td>
                    <td><b>{d.name}</b></td>
                    <td className="muted">{d.host || '—'}</td>
                    <td className="muted">{d.type || '—'}</td>
                    <td>{d.enabled ? '켜짐' : <span className="muted">꺼짐</span>}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>

          <div className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center', marginTop: 12 }}>
            <b style={{ fontSize: 14 }}>3. 새 담당</b>
            <Select className="select" value={target ?? '__none'} onChange={(e) => setTarget(e.target.value === '__none' ? null : e.target.value)} style={{ minWidth: 220 }}>
              <option value="__none">고르세요</option>
              {targets.map((t) => <option key={t.value || '__central'} value={t.value}>{t.label}</option>)}
            </Select>
            <button className="login-btn" style={{ flex: 'none', padding: '8px 14px', opacity: canMove ? 1 : 0.5 }} disabled={!canMove} onClick={move}>
              {busy ? '옮기는 중…' : `선택한 ${pickedRows.length}대 옮기기`}
            </button>
          </div>
          {overMax && <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: 6 }}>한 번에 {data.maxItems}대까지 옮길 수 있습니다 — 종류나 검색으로 나눠 옮기세요.</div>}
          {blockedNotes.map((t, i) => <div key={i} style={{ fontSize: 12, color: 'var(--amber)', marginTop: 6 }}>{t}</div>)}
        </>
      )}

      {reloadErr && <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: 10 }}>목록을 다시 읽지 못했습니다({reloadErr}) — 위 표는 옮기기 전 값일 수 있습니다.</div>}
      {result && (
        <div className="card" style={{ padding: 12, marginTop: 14, borderColor: result.ok ? 'var(--green)' : 'var(--amber)' }}>
          {(resultText(result) || []).map((line, i) => <div key={i} style={{ fontSize: 13 }}>{line}</div>)}
        </div>
      )}

      <div className="flex between wrap gap" style={{ alignItems: 'center', margin: '22px 0 6px' }}>
        <b style={{ fontSize: 14 }}>지난 이관 <span className="muted" style={{ fontWeight: 400 }}>· 작업 기록에서{hist?.limit ? ` 최신 ${hist.limit}줄까지` : ''}</span></b>
        <button className="tab" onClick={loadHist}>다시 읽기</button>
      </div>
      {histErr && <div style={{ fontSize: 12, color: 'var(--amber)' }}>이관 기록을 읽지 못했습니다({histErr}).</div>}
      {!histErr && !hist && <Loading />}
      {hist && (
        <div className="table-wrap">
          <STable minWidth={640}>
            <thead><tr><th>시각</th><th>사용자</th><th>결과</th><th>장비</th><th>내용</th></tr></thead>
            <tbody>
              {(hist.items || []).length === 0 && <tr><td colSpan={5} className="center muted" style={{ padding: 16 }}>기록된 이관이 없습니다.</td></tr>}
              {(hist.items || []).map((e, i) => (
                <tr key={`${e.at}-${i}`}>
                  <td className="tabular" data-sort={e.at}>{fmtTime(e.at)}</td>
                  <td>{e.user}</td>
                  <td>{historyResultText(e.action)}</td>
                  <td style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{e.target || '—'}</td>
                  <td className="muted" style={{ fontSize: 12, minWidth: 0, overflowWrap: 'anywhere' }}>{e.detail || '—'}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
      )}
      {hist?.partial && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>오래된 보관 파일은 읽기 상한 때문에 다 보지 못했습니다 — 더 오래된 이관은 설정 › 작업 기록의 기간 조회로 찾으세요.</div>}
    </div>
  );
}

function byKindText(byKind, kindLabel) {
  const parts = Object.entries(byKind || {}).filter(([, n]) => n > 0).map(([k, n]) => `${kindLabel[k] || k} ${n}`);
  return parts.length ? parts.join(' · ') : '—';
}
