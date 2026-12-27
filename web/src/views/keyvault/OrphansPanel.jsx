/**
 * keyvault/OrphansPanel.jsx — 등록부에 없는 서버의 비밀번호(시안 ⑤ E1 ‘서버가 사라져 남은 계정’). 포탈은 스스로 지우지 않으므로 사람이 보고 고른 것만 지운다(본인 OTP).
 *
 *  · 값은 보이지 않는다 — 접속처(주소 · 포트 · 계정 이름) · 넣은 때 · 지금 키로 열리는지만. 왜 남았는지는 포탈이 모른다(단정하지 않는다).
 *  · 수천 줄일 수 있어 정렬한 뒤 앞의 줄만 그린다. ‘모두 고르기’ 는 **그린 줄만** 고르고, 고른 뒤 정렬이 바뀌어 보이지 않게 된 것은 몇 건인지 말한다 — 지우면 되돌릴 수 없다.
 *  · 펼칠 때 한 번 읽는다. 지금 등록부에 돌아온 서버는 지우지 않는다(서버가 다시 대조한다).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchJson, postJson } from '../../api.js';
import { STable } from '../../components/STable.jsx';
import { toneVar } from '../tools/toneVar.js';
import { dateTime } from '../sshAccessText.js';
import { Chip, Otp, Warn, errText, must } from './kvParts.jsx';
import { useLive } from './AccountForm.jsx';
import { PATH, settle } from './accountForm.js';
import { ORPHAN_LIMIT, drawnState, orphanRows, orphansGoneText, toggleDrawn } from './orphansView.js';
import { limitNote } from './accountsView.js';
import { num } from './kvText.js';

export default function OrphansPanel({ kv, text, total }) {
  const [open, setOpen] = useState(false); const [st, setSt] = useState({ loading: false, resp: null, err: '' });
  const [sel, setSel] = useState(() => new Set()); const [otp, setOtp] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [drawn, setDrawn] = useState([]); const [limit, setLimit] = useState(ORPHAN_LIMIT);   // drawn = 지금 그린 줄(STable 이 정렬 · 자르기 뒤에 알려 준다)
  const gen = useRef(0); const lock = useRef(false); const live = useLive(); const shown = useRef(open); shown.current = open; const { say, reload, rev } = kv;
  const load = useCallback(async () => {
    const g = ++gen.current; setSt((p) => ({ ...p, loading: true, err: '' }));
    try { const r = await fetchJson(`${PATH}/orphans`); if (g === gen.current) setSt({ loading: false, resp: r, err: '' }); } catch (e) { if (g === gen.current) setSt({ loading: false, resp: null, err: errText(e) }); }
  }, []);
  useEffect(() => { if (open) load(); return () => { gen.current += 1; }; }, [open, load, rev]);
  const rows = orphanRows(st.resp?.items); const picked = rows.filter((r) => sel.has(r.id)); const all = drawnState(sel, drawn, rows); const cut = limitNote(rows.length, limit);
  const flip = (id) => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const del = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setErr(''); const ids = picked.map((x) => x.id);
    // 접었거나 화면을 떠난 뒤의 답은 위 알림으로 온다 — 되돌릴 수 없는 일이라 답이 사라지면 안 된다
    try { await settle(async () => must(await postJson(`${PATH}/orphans/delete`, { ids, otp: otp.trim() })), { live: () => live() && shown.current, what: { act: '지우기', who: `서버 목록에 없는 비밀번호 ${num(ids.length)}건` }, text: orphansGoneText, say, reload, ok: () => setSel(new Set()), away: () => setSel(new Set()), no: (x) => setErr(x.text) }); }
    finally { lock.current = false; setBusy(false); setOtp(''); }
  };
  return (
    <div className="kv-note">
      {text} <button className="btn btn-sm" type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? '접기' : `${num(total)}건 보기`}</button>
      {open && (
        <div style={{ display: 'grid', gap: 10, marginTop: 10, minWidth: 0 }}>
          {st.loading && !st.resp && <p className="ssa-note">읽는 중…</p>}
          {st.err && <Warn>목록을 읽지 못했습니다 — {st.err}</Warn>}
          {st.resp && !Array.isArray(st.resp.items) && <Warn>{st.resp.reason || '목록을 읽지 못했습니다(‘없음’ 이 아닙니다).'}</Warn>}
          {Array.isArray(st.resp?.items) && (
            <>
              <div style={{ minWidth: 0, overflowX: 'auto' }}>
                <STable minWidth={560} limit={limit} onOrder={setDrawn}>
                  <thead><tr><th data-nosort><input type="checkbox" aria-label="그린 줄 모두 고르기" checked={all.all} disabled={!drawn.length} ref={(el) => { if (el) el.indeterminate = all.some; }} onChange={() => setSel((p) => toggleDrawn(p, drawn))} /></th><th>접속처</th><th>계정</th><th>넣은 때</th><th>상태</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} data-rowid={r.id}>
                        <td><input type="checkbox" aria-label={`${r.host} ${r.user} 고르기`} checked={sel.has(r.id)} onChange={() => flip(r.id)} /></td>
                        <td data-sort={r.host}><b>{r.host}</b></td><td data-sort={r.user}><code>{r.user}</code></td>
                        <td data-sort={r.at ?? ''}>{r.at ? dateTime(r.at) : '모름'}</td>
                        <td data-sort={r.lost ? 1 : 0}>{r.lost ? <Chip tone="warn">지금 키로 풀지 못함</Chip> : <Chip>서버가 돌아오면 이어짐</Chip>}</td>
                      </tr>
                    ))}
                    {!rows.length && <tr><td colSpan={5} className="ssa-sub">남아 있는 것이 없습니다.</td></tr>}
                  </tbody>
                </STable>
              </div>
              {cut && <p className="ssa-note" style={{ margin: 0 }}>{cut} <button className="btn btn-sm" type="button" onClick={() => setLimit((n) => n + ORPHAN_LIMIT)}>{num(Math.min(ORPHAN_LIMIT, rows.length - limit))}줄 더 그리기</button></p>}
              {all.hidden > 0 && <Warn>고른 것 가운데 {num(all.hidden)}건은 지금 표에 그리지 않았습니다(정렬이 바뀌었습니다). <button className="btn btn-sm" type="button" onClick={() => setSel(new Set())}>고르기 비우기</button></Warn>}
              {rows.length > 0 && (
                <div className="ssa-acts">
                  <span className="ssa-sub">고른 것 {num(picked.length)}건</span><Otp value={otp} onChange={setOtp} />
                  <button className="btn" type="button" disabled={busy || !picked.length} onClick={del}>{busy ? '지우는 중…' : '고른 것 지우기'}</button>
                  <span className="ssa-sub">지우면 되돌릴 수 없습니다 — 그 서버가 목록에 돌아와도 이 값은 없습니다.</span>
                </div>
              )}
              {err && <p role="alert" style={{ color: toneVar('bad'), margin: 0 }}>{err}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
