import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, putJson, delJson, postDownload, canCsv, CSV_DENIED_NOTE } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { requireChanged } from '../changeResult.js';   // putJson · delJson 은 400 · 409 를 던지지 않고 본문을 돌려준다 — 실패 본문을 성공으로 읽지 않게(audit2727e)
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import {
  KIND_TEXT, NOW_TONE, FILE_TEXT, stampText, mbText, genLabel, sourceOptions, defaultSource, defaultOn, nowText, liveText, pickCounts, settingIssue,
} from './offlineExportText.js';

/**
 * 특수 기능 › 오프라인 포함 전체 내보내기(도구 키 offline-export · 관리자 · 범위 계정은 자기 vCenter 만).
 *
 * 사용자 요청(2026-12-07): "포탈에서 vcenter 데이터를 가지고 있으니까 특수기능에 off 라인 상태를 포함한 모든 정보를 온라인과 동일한 상태로 export".
 *   승인 시안 ① 내보내기 화면 · ② 보관 규칙 · ③ 엑셀 모양(docs/design/offline-inventory-export). 결정 D1~D8 권장안.
 *   접속 중인 vCenter 는 지금 값, 끊긴 vCenter 는 포탈이 디스크에 보관한 세대(최근본 · 일 세대 · 장애 직전 · 급변 직전)로 같은 엑셀 모양을 만든다.
 *
 * ⚠ 폴링하지 않는다 — 마운트 1회 + 버튼(무거운 조회가 아니지만 바뀌는 값이 아니다). 훅은 전부 조기 return 위. 문구에 백틱 금지.
 */
const NOTE = { fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'normal', lineHeight: 1.6 };
const TILE = { flex: '1 1 150px', minWidth: 0, background: 'var(--panel-2, rgba(255,255,255,0.03))', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px' };
const SETTING_KEYS = Object.freeze([
  ['latestIntervalMin', '최근본을 덮어쓰는 간격(분)'], ['dailyTime', '일 세대를 굳히는 시각(포탈 시각)'], ['dailyKeepDays', '일 세대 보존(일)'],
  ['eventKeepDays', '장애 직전 · 급변 직전 보존(일)'], ['dropPct', '급변으로 보는 감소 비율(%)'], ['maxMB', '보관 크기 상한(MB)'],
]);

export default function OfflineExportTool() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [picks, setPicks] = useState({});      // vcId → { on, source }
  const [files, setFiles] = useState([]);
  const [edition, setEdition] = useState('normal');
  const [form, setForm] = useState(null);      // 보관 설정 칸(글자 그대로 — 저장할 때 서버가 정규화)
  const [q, setQ] = useState('');

  const seq = useRef(0);   // 늦게 온 이전 응답은 버린다(web.md)
  const load = useCallback(() => { const my = ++seq.current; return fetchJson('/tools/offline-export').then((r) => {
    if (my !== seq.current) return;
    setData(r); setErr(null);
    const now = Date.now();
    setPicks((old) => {
      const next = {};
      for (const row of r.vcenters || []) {
        const prev = old[row.id];
        const opts = sourceOptions(row, r.offsetMin);
        const keep = prev && opts.some((o) => o.value === prev.source);
        const src = keep ? prev.source : defaultSource(row, now);
        next[row.id] = { on: prev ? prev.on && !!src : defaultOn(row, src), source: src };
      }
      return next;
    });
    setFiles((f) => (f.length ? f : r.defaultFiles || []));
    setForm((f) => f || { ...r.status.settings });
  }).catch((e) => { if (my === seq.current) setErr(e); }); }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (data?.vcenters || []).filter((r) => !q || `${r.name} ${r.region}`.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const counts = useMemo(() => pickCounts(data?.vcenters || [], picks), [data, picks]);
  const allGens = useMemo(() => (data?.vcenters || []).flatMap((r) => (r.archive?.gens || []).map((g) => ({ row: r, g }))), [data]);
  const formIssues = useMemo(() => (form && data ? Object.fromEntries(SETTING_KEYS.map(([k]) => [k, settingIssue(k, form[k], data.status.limits)])) : {}), [form, data]);

  if (err && !data) return <ErrorBox error={err} />;
  if (!data) return <Loading />;
  const off = data.offsetMin;
  const st = data.status;
  const setPick = (id, patch) => setPicks((p) => ({ ...p, [id]: { ...(p[id] || {}), ...patch } }));
  const chosen = (data.vcenters || []).filter((r) => picks[r.id]?.on && picks[r.id]?.source);

  const download = async () => {
    if (!chosen.length) { setMsg({ ok: false, text: 'vCenter 를 하나 이상 고르고 시점을 정하세요.' }); return; }
    setBusy('dl'); setMsg(null);
    try {
      await postDownload('/tools/offline-export/zip', { items: chosen.map((r) => ({ vcenterId: r.id, source: picks[r.id].source })), files, edition });
      setMsg({ ok: true, text: `압축 파일을 받았습니다(vCenter ${chosen.length}곳).` });
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };
  const saveSettings = async () => {
    setBusy('save'); setMsg(null);
    try {
      const num = (v) => (String(v ?? '').trim() === '' ? v : Number(v));
      const body = { ...form, ...Object.fromEntries(SETTING_KEYS.filter(([k]) => k !== 'dailyTime').map(([k]) => [k, num(form[k])])) };
      const r = requireChanged(await putJson('/tools/offline-export/settings', { settings: body, rev: st.rev }), '보관 설정을 저장하지 못했습니다.');
      setForm({ ...r.settings }); setMsg({ ok: true, text: '보관 설정을 저장했습니다.' });
      await load();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };
  const removeGen = async (row, g) => {
    if (!window.confirm(`${row.name} 의 ${genLabel(g, off)} 세대를 지웁니다. 되돌릴 수 없습니다 — 계속할까요?`)) return;
    setBusy(`del:${g.id}`); setMsg(null);
    try { requireChanged(await delJson(`/tools/offline-export/gen?vcenterId=${encodeURIComponent(row.id)}&id=${encodeURIComponent(g.id)}`), '세대를 지우지 못했습니다.'); setMsg({ ok: true, text: '세대를 지웠습니다.' }); await load(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(''); }
  };
  const settingsDirty = form && Object.keys(st.settings).some((k) => String(form[k]) !== String(st.settings[k]));
  const blocking = Object.values(formIssues).filter(Boolean).length;
  // 다시 불러오기가 실패했으면(예: 503 색인 못 읽음) 보이는 목록은 지난 값이다 — 저장 · 삭제 · 내려받기를 열지 않는다(web.md '조회 실패 상태로 저장 버튼을 열지 않는다')
  const stale = !!err;
  const manage = !!data.canManage && !stale;
  const MANAGE_NOTE = '설정 소유자(전체 범위) 계정만 할 수 있습니다';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0, flex: '1 1 520px' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>오프라인 포함 전체 내보내기</div>
            <div style={{ ...NOTE, marginTop: 4 }}>
              접속이 끊긴 vCenter 도 포탈이 디스크에 보관한 마지막 값으로, 접속 중인 vCenter 와 같은 엑셀 모양으로 내보냅니다. 보관본은 지금 값이 아니므로
              파일 이름 · 시트 기준 줄 · 자료 시점 열에 그 시각을 적습니다. 보관본에 없는 칸은 0 이나 빈칸이 아니라 ‘수집 안 됨’ 입니다.
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button className="tab" type="button" onClick={load} disabled={!!busy}>새로 불러오기</button>
            <button className="tab active" type="button" onClick={download} disabled={!!busy || stale || !chosen.length || !files.length || !canCsv()}
              title={!canCsv() ? CSV_DENIED_NOTE : '고른 vCenter 를 고른 시점으로 — vCenter 마다 파일, 전부 압축 파일 하나로'}>{busy === 'dl' ? '만드는 중…' : '압축 파일 내려받기'}</button>
          </div>
        </div>
        {msg && <div style={{ ...NOTE, marginTop: 8, color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}</div>}
        {stale && <div style={{ marginTop: 8 }}><ErrorBox error={err} /><div style={{ ...NOTE, color: 'var(--amber)' }}>아래 목록은 지난번에 불러온 값입니다 — 다시 불러오기에 성공할 때까지 내려받기 · 저장 · 삭제를 잠급니다.</div></div>}
        {st.emergencyStop && <div style={{ ...NOTE, marginTop: 8, color: 'var(--amber)' }}>긴급중단 중입니다 — 보관을 멈췄습니다(의도한 정지). 얼어 있는 값을 새 세대로 만들지 않고, 일 세대 조회(로그인)도 하지 않습니다. 해제 뒤 다음 수집이 끝나면 다시 돕니다.</div>}
        {st.edge && <div style={{ ...NOTE, marginTop: 8, color: 'var(--amber)' }}>이 포탈은 엣지입니다 — 보관은 중앙이 합니다(엣지는 실시간 칸만 하루 한 번 올립니다). 중앙 포탈에서 내보내세요.</div>}
        {!st.enabled && <div style={{ ...NOTE, marginTop: 8, color: 'var(--amber)' }}>인벤토리 보관이 꺼져 있습니다 — 새 세대를 만들지 않습니다(있는 세대는 내보낼 수 있습니다). 아래 보관 설정에서 켜세요.</div>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, minWidth: 0 }}>
        <div style={TILE}><div style={NOTE}>고른 vCenter</div><div style={{ fontSize: 20, fontWeight: 700 }}>{counts.total} <span style={NOTE}>/ {(data.vcenters || []).length}</span></div></div>
        <div style={TILE}><div style={NOTE}>지금 값으로</div><div style={{ fontSize: 20, fontWeight: 700, color: 'var(--green)' }}>{counts.current}</div></div>
        <div style={TILE}><div style={NOTE}>보관본으로</div><div style={{ fontSize: 20, fontWeight: 700, color: 'var(--amber)' }}>{counts.archived}</div></div>
        <div style={TILE}><div style={NOTE}>추적 기록(축약)으로</div><div style={{ fontSize: 20, fontWeight: 700, color: 'var(--red)' }}>{counts.roster}</div></div>
        <div style={{ ...TILE, flex: '2 1 300px' }}>
          <div style={NOTE}>보관 상태</div>
          <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
            {st.enabled ? '켜짐' : '꺼짐'}{st.usage ? ` · 세대 ${st.usage.gens}개 · ${mbText(st.usage.bytes)} / 상한 ${mbText(st.usage.maxBytes)}${st.usage.overCap ? ' · 상한 넘음' : ''}` : ''} · 다음 일 세대 {stampText(st.nextDaily, off)}
            {st.usage ? <span style={NOTE}> (크기는 세대마다 실시간 칸을 더한 값 — 함께 쓰는 칸은 디스크에서 한 벌이라 실제보다 크게 셉니다)</span> : null}
          </div>
          {st.lastError && <div style={{ ...NOTE, color: 'var(--amber)' }}>마지막 오류 {stampText(st.lastError.at, off)} — {st.lastError.message}</div>}
          {st.scoped && <div style={NOTE}>범위가 정해진 계정에는 함대 전체의 보관 크기 · 오류를 보이지 않습니다.</div>}
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>vCenter 와 내보낼 시점</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="vCenter · 지역 검색" aria-label="vCenter 검색" style={{ minWidth: 0, width: 200 }} />
            <button className="tab" type="button" onClick={() => setPicks((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, on: !!v.source }])))} disabled={!!busy}>전부 고르기</button>
            <button className="tab" type="button" onClick={() => setPicks((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, on: false }])))} disabled={!!busy}>모두 풀기</button>
          </div>
        </div>
        <div style={NOTE}>접속 중이면 지금 값, 끊겼으면 데이터 시각이 가장 새 보관본(대개 장애 직전)이 기본입니다. 최근 하루 안에 VM · 호스트 수가 급감해 아직 줄어든 채인 vCenter 는 급변 직전 세대가 기본입니다. vCenter 마다 다른 시점을 고를 수 있습니다.</div>
        {/* 1440px(사이드바 포함 카드 폭 약 1100px)에 맞춘다 — 머리글은 줄바꿈되지 않으므로 짧게, 시점 선택 상자 · 실시간 칸은 폭을 묶는다(Chromium 1440 측정: 1179 > 1103 으로 마지막 열이 잘렸다) */}
        <STable minWidth={980} style={{ fontSize: 12.5, marginTop: 8 }}>
          <thead><tr><th data-nosort>고르기</th><th>vCenter</th><th>지역</th><th>지금 상태</th><th data-nosort>내보낼 시점</th><th>VM</th><th>호스트</th><th title="실시간 전용 칸 — NIC MAC · UUID · 생성일 · 디스크 파일">실시간 칸</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const p = picks[r.id] || {};
              const opts = sourceOptions(r, off);
              const g = (r.archive?.gens || []).find((x) => `gen:${x.id}` === p.source);
              const vms = p.source === 'current' ? r.now?.vms : g ? g.vms : null;
              const hosts = p.source === 'current' ? r.now?.hosts : g ? g.hosts : null;
              return (
                <tr key={r.id}>
                  <td><input type="checkbox" checked={!!p.on} disabled={!p.source} onChange={(e) => setPick(r.id, { on: e.target.checked })} aria-label={`${r.name} 고르기`} /></td>
                  <td style={{ fontFamily: 'var(--mono, monospace)' }}>{r.name}</td>
                  <td>{r.region || '—'}</td>
                  <td style={{ color: NOW_TONE[r.now?.state] || 'inherit' }}>{nowText(r, off)}</td>
                  <td style={{ minWidth: 0, maxWidth: 260 }}>
                    {opts.length ? (
                      <Select className="select" sort={false} value={p.source || ''} onChange={(e) => setPick(r.id, { source: e.target.value, on: true })} aria-label={`${r.name} 시점`} style={{ minWidth: 0, width: '100%', maxWidth: 260 }}>
                        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </Select>
                    ) : <span style={NOTE}>내보낼 자료 없음 — 보관본 · 추적 기록이 없습니다</span>}
                  </td>
                  <td data-sort={vms ?? ''}>{vms ?? '—'}</td>
                  <td data-sort={hosts ?? ''}>{p.source === 'roster' ? '—' : (hosts ?? '—')}</td>
                  <td style={{ ...NOTE, minWidth: 150, maxWidth: 220 }}>{p.source ? liveText(r, p.source, off) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </STable>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, minWidth: 0 }}>
        <div className="card" style={{ flex: '2 1 560px', minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>내보낼 파일 — vCenter 마다 파일, 전부 압축 파일 하나로</div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36 }}><input type="checkbox" checked disabled /> <span>00 읽는법 — vCenter 별 자료 시점 · 종류(늘 넣습니다)</span></label>
          {(data.files || []).map((k) => (
            <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36 }}>
              <input type="checkbox" checked={files.includes(k)} onChange={(e) => setFiles((f) => (e.target.checked ? [...f, k] : f.filter((x) => x !== k)))} /> <span>{FILE_TEXT[k] || k}</span>
            </label>
          ))}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 8 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>판본
              <Select className="select" sort={false} value={edition} onChange={(e) => setEdition(e.target.value)} aria-label="판본">
                <option value="normal">일반 판본</option>
                {data.adminEdition && <option value="admin">관리자 판본</option>}
              </Select>
            </label>
          </div>
          <div style={{ ...NOTE, marginTop: 8 }}>
            일반 판본은 NIC MAC · 하드웨어(iDRAC) 열 · 데이터스토어 원격 호스트를 가립니다(VM · ESXi 호스트 이름은 그대로 — 인프라 자산 메일 일반 판본과 같은 규칙).
            보관본에는 지금 값(최근 재부팅 · iDRAC · Veeam · 게스트 디스크 수집 DB)을 섞지 않습니다 — 보관 시점과 다르기 때문입니다.
          </div>
        </div>
        <div className="card" style={{ flex: '1 1 360px', minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>보관본은 지금 값이 아닙니다</div>
          <div style={NOTE}>
            파일 이름에 보관 시각(예: 01_VM_이름_보관본_YYYYMMDD-HHMM.xlsx), 시트 기준 줄에 ‘보관본 — 그 시각에 읽은 값 · 지금 값이 아닙니다’, VM · 데이터스토어 · 네트워크의 모든 행 끝 열에 ‘자료 시점’ 을 적습니다.
            지금 값 · 보관본 · 추적 기록의 수는 한 합계로 더하지 않고 00 읽는법에 따로 셉니다. 내려받기는 동시에 한 건만 돌고 감사 기록에 남습니다.
          </div>
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>보관 설정 — 언제, 무엇을 디스크에 굳히나</div>
          <button className="tab active" type="button" onClick={saveSettings} disabled={!!busy || !manage || !settingsDirty || blocking > 0} title={!data.canManage ? MANAGE_NOTE : undefined}>{busy === 'save' ? '저장 중…' : '저장'}</button>
        </div>
        <div style={NOTE}>
          최근본(정한 간격마다 덮어씀) · 일 세대(하루 한 번 — 실시간 전용 칸도 함께) · 장애 직전(끊김이 {st.failConfirmMin ?? '—'}분 넘게 이어지면 그 직전의 마지막 정상 값 — 짧은 깜빡임은 굳히지 않음) · 급변 직전(VM · 호스트 수가 크게 줄면 줄기 전의 값).
          세대는 쓸 때 실시간 전용 칸을 함께 지닙니다(일 세대가 아닌 세대는 그 시각 이전의 가장 새 일 세대 조회분). 끊긴 vCenter 는 새 세대를 만들지 않고, vCenter 마다 마지막 한 벌은 보존 기간이 지나도 남깁니다.
          {data.canManage ? ' 이 계정은 설정 소유자라 저장할 수 있습니다.' : ` 저장 · 세대 삭제는 ${MANAGE_NOTE}.`}
        </div>
        {form && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '8px 16px', marginTop: 10 }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36, minWidth: 0 }}><input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> <span>인벤토리 보관 켜기</span></label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 36, minWidth: 0 }}><input type="checkbox" checked={!!form.liveDaily} onChange={(e) => setForm((f) => ({ ...f, liveDaily: e.target.checked }))} /> <span>일 세대에 실시간 전용 칸도 보관(vCenter 마다 하루 한 번 조회)</span></label>
            {SETTING_KEYS.map(([k, label]) => (
              <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span style={NOTE}>{label}{data.status.limits[k] ? ` · ${data.status.limits[k][1]}~${data.status.limits[k][2]} · 기본 ${data.status.limits[k][0]}` : ''}</span>
                <input className="input" value={form[k] ?? ''} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} aria-label={label} style={{ minWidth: 0 }} />
                {formIssues[k] && <span style={{ ...NOTE, color: 'var(--red)' }}>{formIssues[k]}</span>}
              </label>
            ))}
          </div>
        )}
        <div style={{ ...NOTE, marginTop: 8 }}>
          {st.scoped ? '' : `마지막 점검 ${stampText(st.lastTick?.at, off)}`}{st.lastPrune ? ` · 마지막 정리 ${stampText(st.lastPrune.at, off)}(지운 세대 ${st.lastPrune.removed}개)` : ''}
          {st.daily ? ` · 일 세대 진행 중 ${st.daily.done}/${st.daily.total}` : st.lastDaily ? ` · 마지막 일 세대 ${stampText(st.lastDaily.at, off)}(보관 ${st.lastDaily.wrote}곳 · 실시간 칸 ${st.lastDaily.live}곳${st.lastDaily.failed ? ` · 실패 ${st.lastDaily.failed}곳` : ''})` : ''}
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>보관 세대 ({allGens.length}개)</div>
        <div style={NOTE}>세대 삭제는 {MANAGE_NOTE}(감사 기록에 남습니다). 끊긴 vCenter 의 마지막 세대는 지우기 전에 한 번 더 생각하세요 — 되살릴 수 없습니다.</div>
        <STable minWidth={980} limit={300} style={{ fontSize: 12.5, marginTop: 8 }}>
          <thead><tr><th>vCenter</th><th>종류</th><th>자료 시점</th><th>보관한 시각</th><th>VM</th><th>호스트</th><th>실시간 칸</th><th>크기</th><th data-nosort>{''}</th></tr></thead>
          <tbody>
            {allGens.map(({ row, g }) => (
              <tr key={`${row.id}:${g.id}`}>
                <td>{row.name}</td>
                <td>{KIND_TEXT[g.kind] || g.kind}{g.drop ? ` (VM ${g.drop.vmsFrom ?? '?'} → ${g.drop.vmsTo ?? '?'})` : ''}</td>
                <td data-sort={g.at ?? ''}>{stampText(g.at, off)}</td>
                <td data-sort={g.savedAt ?? ''}>{stampText(g.savedAt, off)}</td>
                <td>{g.vms ?? '—'}</td>
                <td>{g.hosts ?? '—'}</td>
                <td style={NOTE}>{g.live ? `${stampText(g.live.at, off)} 조회분${g.live.copied ? '(앞선 일 세대)' : ''}${g.live.src === 'edge' ? '(엣지)' : ''}` : '보관 안 됨'}</td>
                <td data-sort={g.bytes ?? ''}>{mbText(g.bytes)}</td>
                <td><button className="tab" type="button" onClick={() => removeGen(row, g)} disabled={!!busy || !manage} title={!data.canManage ? MANAGE_NOTE : undefined}>{busy === `del:${g.id}` ? '지우는 중…' : '삭제'}</button></td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>
    </div>
  );
}
