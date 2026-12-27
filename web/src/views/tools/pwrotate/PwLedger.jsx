/** 비밀번호 원장 — 서버 · 계정별 현재 값 · 이전 값이 있는지와 단계. 값은 한 대씩 · OTP 로만 열고 잠시 뒤 가린다(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import { Modal } from '../../../components/Modal.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { LEDGER_PHASE, fmtTs, histLabel, ledgerCountPhase, ledgerTone, staleTag } from './pwText.js';
import { SEEN, WARN_LINE, curNote, dropFacts, droppedText, ledgerTotal, offsiteStop, restoreStop, seedFrom } from './pwTabsText.js';
import { saveBlob } from '../../../util/saveBlob.js';
import { ActMsg, Badge, Kpi, Note, OTP_NEED, OtpField, ReadFail, SecretInput, StaleNote, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 100;
const WHICH = { cur: '현재 값', prev: '이전 값', plan: '변경 예정 값', dropped: '버린 · 밀려난 값' };

const saveText = (name, text) => saveBlob(new Blob([text], { type: 'application/json' }), name);

// 열람 창의 첫 칸 — 값이 있는 첫 칸(현재 → 이전 → 변경 예정). 예전에는 늘 '현재 값' 이라, 현재 값이 없는 줄은 열기 버튼이 잠긴 채 열렸다.
const firstWhich = (row) => (row.hasCurrent ? 'cur' : row.hasPrevious ? 'prev' : row.hasPlan ? 'plan' : 'cur');

function RevealModal({ row, status, opNames, onClose }) {
  const [otp, setOtp] = useState('');
  const [which, setWhich] = useState(() => firstWhich(row));
  const [pickId, setPickId] = useState(null);   // 버린 · 밀려난 값이 여럿일 때 고른 하나(이력 번호)
  const [value, setValue] = useState(null);
  const [left, setLeft] = useState(0);
  const [hist, setHist] = useState(null);       // { rows, dropped, droppedTotal } | { error } | null(읽는 중)
  const [again, setAgain] = useState(0);
  const act = useAct();
  const ready = otpReady(otp, status.authEnabled);
  const timer = useRef(null);
  useEffect(() => {
    let live = true;
    fetchJson('/admin/pwrotate/ledger/history', { key: row.key, account: row.account }).then((r) => { if (live) setHist({ rows: r.rows || [], dropped: r.dropped, droppedTotal: r.droppedTotal }); }).catch((e) => { if (live) setHist((p) => (p?.rows ? p : { error: e.message || '이력을 읽지 못했습니다' })); });   // 다시 읽기만 실패했으면 읽어 둔 목록을 지우지 않는다
    return () => { live = false; };
  }, [row.key, row.account, again]);
  // 열어 둔 값은 정해진 시간 뒤 화면에서 지운다(자리 비움 · 어깨 너머 보기 대비). 1초마다 남은 시간을 줄인다.
  useEffect(() => {
    if (value == null) return undefined;
    if (left <= 0) { setValue(null); return undefined; }
    timer.current = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(timer.current);
  }, [value, left]);
  // 버린 · 밀려난 값(사람이 '미변경' 으로 정리했거나 회차를 닫으며 버린 예정 값 · 다른 값에 밀려난 현재 값) — 실제로는 서버에 걸려 있던 경우의 복구 길이다. 서버가 이력과 따로 주는 목록으로 가린다
  //   (v3.141 2차 — E-15 재현: 최근 이력 100줄에서 찾아, 그 뒤 이력이 쌓이면 열 수 있는 값이 ‘값이 없습니다’ 로 잠겼다). 여럿이면 사람이 하나를 골라 그 번호로 연다(B-5: 화면이 번호를 보내지 않아 하나밖에 열지 못했다).
  const dropped = hist?.dropped || [];
  const dropAll = Math.max(Number(hist?.droppedTotal) || 0, dropped.length);   // 목록이 서버의 상한에서 잘렸으면 전체 수가 따로 온다
  const drop = dropped.find((d) => d.id === pickId) || (dropped.length === 1 ? dropped[0] : null);
  const has = { cur: row.hasCurrent, prev: row.hasPrevious, plan: row.hasPlan, dropped: dropped.length > 0 };
  const noValue = (k) => (k !== 'dropped' ? '그 칸에 값이 없습니다' : hist == null ? '이력을 읽는 중입니다' : hist.error ? '이력을 읽지 못해 있는지 알 수 없습니다 — 창을 닫고 다시 여세요' : '버리거나 밀려난 값이 없습니다');
  const openStop = !has[which] ? noValue(which) : which === 'dropped' && !drop ? '위 목록에서 열 값을 먼저 고르세요' : ready ? '' : OTP_NEED;
  // 요청한 칸(버린 값이면 그 번호)과 지금 보고 있는 것이 같을 때만 값을 그린다(v3.93 점검 ⑤-2 재현): 응답을 기다리는 사이 탭을 바꾸면 '이전 값' 탭 아래 현재 값이 떴다 — 잘못 옮겨 적을 수 있다.
  const seen = which === 'dropped' ? `dropped:${drop?.id}` : which;
  const seenRef = useRef(seen); seenRef.current = seen;
  const reveal = async () => {
    setValue(null);
    const asked = seen; const isDrop = which === 'dropped';
    if (isDrop) setPickId(drop.id);   // 기다리는 사이 목록이 늘어도 연 것이 고른 것으로 남는다
    const r = await act.run('reveal', () => postJson('/admin/pwrotate/ledger/reveal', { otp, key: row.key, account: row.account, which, ...(isDrop ? { histId: drop.id } : {}) }), '열었습니다 — 열람은 감사 로그에 남습니다.');
    setOtp('');
    if (isDrop && r && (!r.ok || (r.others || 0) >= dropAll)) setAgain((n) => n + 1);   // 창을 연 뒤 늘었거나 고른 번호가 없어졌다 — 목록을 다시 읽는다
    if (r?.ok && seenRef.current === asked) { setWhat(isDrop ? droppedText(r, fmtTs) : WHICH[which] || ''); setMade(which === 'cur' ? curNote(r) : null); setValue(String(r.value)); setLeft(Number(r.hideAfterSec) || 30); }
  };
  const [seed, setSeed] = useState('');
  const [what, setWhat] = useState('');   // 지금 보이는 값이 무엇인가(칸 이름 · 재계산 여부)
  const [made, setMade] = useState(null);   // 그 값의 사정 한 줄 — 재계산한 값이면 어느 회차의 어떤 값인가(seedFrom) · 현재 값이면 지금 서버의 값이 아닐 수 있는 까닭(curNote). 다른 값을 열면 바뀐다
  const rederive = async () => {
    setValue(null);
    const r = await act.run('rederive', () => postJson('/admin/pwrotate/ledger/rederive', { otp, key: row.key, account: row.account, seed, which }), '씨앗으로 다시 계산했습니다 — 감사 로그에 남습니다(씨앗은 남지 않습니다).');
    setOtp(''); setSeed('');
    if (r?.ok) { setWhat(r.seedChecked === false ? '씨앗으로 다시 계산한 값 — 씨앗이 맞는지는 대조하지 못했습니다(지문 열쇠를 열 수 없음). 씨앗이 다르면 이 값은 틀립니다' : '씨앗으로 다시 계산한 값'); setMade(seedFrom(r, fmtTs, row)); setValue(String(r.value)); setLeft(Number(r.hideAfterSec) || 30); }
  };
  return (
    <Modal title={`${row.name || row.key} · ${row.account}`} onClose={onClose} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={rowStyle}>{Object.entries(WHICH).map(([k, label]) => <button key={k} type="button" className={`tab${which === k ? ' active' : ''}`} disabled={!has[k]} title={has[k] ? '' : noValue(k)} onClick={() => { setWhich(k); setValue(null); }}>{label}</button>)}</div>
        {which === 'dropped' && dropped.length > 1 ? (
          <div role="radiogroup" aria-label="열 값" data-pw-dropped="" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, minWidth: 0, maxHeight: 240, overflowY: 'auto' }}>
            <span className="muted">{dropAll.toLocaleString()}개 있습니다 — 하나를 골라 엽니다.</span>
            {dropped.map((d) => (
              <label key={d.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', minWidth: 0 }}>
                <input type="radio" name="pw-dropped" checked={drop?.id === d.id} onChange={() => { setPickId(d.id); setValue(null); }} />
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{fmtTs(d.ts)} · {d.opId ? opNames?.get(d.opId) || d.opId : '회차 기록 없음'}<span className="muted" style={{ display: 'block' }}>{dropFacts(d)}</span></span>
              </label>
            ))}
          </div>
        ) : null}
        {which === 'dropped' && dropAll > dropped.length ? <Note>이보다 오래된 값 {(dropAll - dropped.length).toLocaleString()}개는 이 목록에 없습니다. 서버에 아직 걸려 있을 수 있는 값은 ‘포탈 밖 사본’ 에 들어갑니다.</Note> : null}
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || !!openStop} title={openStop || undefined} onClick={reveal} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>{WHICH[which]} 열기</button>
        </div>
        <details>
          <summary className="muted" style={{ fontSize: 12.5, cursor: 'pointer' }}>씨앗으로 다시 계산(씨앗 파생 방식 회차 · 원장을 열 수 없을 때)</summary>
          <div style={{ ...rowStyle, alignItems: 'flex-end', marginTop: 8 }}>
            <label className="muted" style={{ ...fieldStyle, flex: '1 1 220px' }}>그 회차에 넣었던 씨앗<SecretInput value={seed} onChange={setSeed} /></label>
            <button type="button" className="btn" disabled={!!act.busy || !seed || !ready} title={!seed ? '그 회차에 넣었던 씨앗을 먼저 넣으세요' : ready ? undefined : OTP_NEED} onClick={rederive}>다시 계산</button>
          </div>
          <Note>이 서버의 새 값을 만든 회차 가운데 그 씨앗을 넣었던 것을 찾아 계산합니다 — 맞는 회차가 없으면 값을 내지 않습니다. OTP 는 위 칸에 넣으세요. 씨앗은 저장하지 않습니다.</Note>
        </details>
        <ActMsg msg={act.msg} />
        {value != null ? (
          <div style={{ ...boxStyle, borderColor: 'var(--accent)' }}>
            {what ? <div className="muted" style={{ fontSize: 12, marginBottom: 4, overflowWrap: 'anywhere' }}>{row.name || row.key} · {row.account} — {what}</div> : null}
            {made ? <div className="muted" data-pw-seed-from="" style={{ fontSize: 12, marginBottom: 4, overflowWrap: 'anywhere', color: made.warn ? 'var(--amber)' : undefined }}>{made.text}</div> : null}
            <div style={{ fontFamily: 'monospace', fontSize: 16, overflowWrap: 'anywhere', userSelect: 'all' }}>{value}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{left}초 뒤 가립니다. <button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setValue(null)}>지금 가리기</button></div>
          </div>
        ) : null}
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>이력(값 없음)</div>
          {hist == null ? <div className="muted">읽는 중…</div> : hist.error ? <div className="error-box">{hist.error}</div> : !hist.rows.length ? <div className="muted">이력이 없습니다.</div> : (
            <STable minWidth={420} limit={100}>
              <thead><tr><th>시각</th><th>일</th><th>누가</th><th>회차</th></tr></thead>
              <tbody>{hist.rows.map((h) => <tr key={h.id}><td data-sort={h.ts}>{fmtTs(h.ts)}</td><td title={h.event} style={{ whiteSpace: 'normal', minWidth: 110 }}>{histLabel(h.event)}</td><td>{h.by || '—'}</td><td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 90 }} title={h.opId || ''}>{h.opId ? (opNames?.get(h.opId) || h.opId) : '—'}</td></tr>)}</tbody>
            </STable>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default function PwLedger({ status }) {
  const labels = status.labels;
  const [rows, setRows] = useState(null);
  const [total, setTotal] = useState(null);   // 원장에 있는 줄 수(서버) — 받은 줄보다 많으면 잘린 것이다
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    fetchJson('/admin/pwrotate/ledger').then((r) => { if (my === seq.current) { setRows(r.rows || []); setTotal(r.total ?? null); setErr(''); } }).catch((e) => { if (my === seq.current) setErr(e.message || '원장을 읽지 못했습니다'); });
  }, [tick]);
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState('');
  const [open, setOpen] = useState(null);
  const [otp, setOtp] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [testPass, setTestPass] = useState('');
  const [file, setFile] = useState(null);   // 복원 시험에 고른 사본 { name, text(null = 읽는 중), issue }
  const fileNo = useRef(0);
  const act = useAct();
  const names = useMemo(() => new Map((status.ops || []).map((o) => [o.id, o.campaign])), [status.ops]);

  const facets = useMemo(() => facetState({
    rows: (rows || []).filter((r) => !phase || ledgerCountPhase(r) === phase).map((r) => ({ ...r, datacenterId: r.corpName || r.corp })), dcSel, typeSel, query: q,
    dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, r.corp, r.account, r.campaign, labels.kind[r.kind], LEDGER_PHASE[r.phase]],
  }), [rows, phase, dcSel, typeSel, q, labels]);

  if (err && !rows) return <ReadFail message={err} onRetry={() => { setErr(''); setTick((x) => x + 1); }} />;
  if (!rows) return <div className="card muted">원장을 읽는 중…</div>;
  const ready = otpReady(otp, status.authEnabled);
  const sum = ledgerTotal(rows, total);
  const n = (p) => rows.filter((r) => ledgerCountPhase(r) === p).length;   // 거부된 현재 값은 '확인 필요' 로 센다(초록 '검증됨' 에 넣지 않는다)
  const exportOffsite = async () => {
    const made = (x) => `사본을 만들었습니다 — ${x.count}줄${x.unreadable ? ` · 열지 못한 값 ${x.unreadable}개는 사본에 들어 있지 않습니다` : ''}. 내려받은 파일과 암호 문구를 서로 다른 곳에 보관하세요.`;
    const r = await act.run('offsite', () => postJson('/admin/pwrotate/ledger/offsite', { otp, passphrase: pass }), made);
    setOtp('');
    if (r?.ok && r.unreadable) act.setMsg({ ok: true, warn: true, text: made(r) });
    if (r?.ok && r.text) { saveText(r.fileName || 'pwrotate-ledger.sealed.json', r.text); setPass(''); setPass2(''); }
  };
  // 이름과 내용은 함께 바꾸고, 늦게 읽힌 앞 파일은 버린다(v3.141 2차 재현: 큰 파일 뒤에 곧바로 작은 파일을 고르면 이름은 뒤 · 내용은 앞 파일이 됐다 — 열어 본 적 없는 사본을 ‘통과’ 로 알게 된다)
  const pickFile = async (e) => {
    const input = e.target; const f = input.files?.[0]; const my = ++fileNo.current;
    setFile(f ? { name: f.name, text: null } : null);
    if (!f) return;
    const got = await f.text().then((text) => ({ name: f.name, text }), () => ({ name: f.name, text: null, issue: '파일을 읽지 못했습니다 — 다시 고르세요' }));
    if (my !== fileNo.current) return;
    if (got.issue) input.value = '';   // 같은 파일을 다시 골라도 고른 것으로 알게
    setFile(got);
  };
  const makeStop = offsiteStop(pass, pass2) || (ready ? '' : OTP_NEED);
  const testStop = restoreStop(file, testPass);
  const testOffsite = async () => {
    const passed = (x) => `복원 시험 통과 — ${file.name} · ${x.count}줄(현재 값 ${x.withCurrent}개) · 만든 시각 ${fmtTs(x.exportedAt)}.${x.unreadable ? ` 사본을 만들 때 열지 못한 값 ${x.unreadable}개는 들어 있지 않습니다.` : ''} 값은 화면에 싣지 않습니다.`;
    const r = await act.run('test', () => postJson('/admin/pwrotate/ledger/offsite-test', { text: file.text, passphrase: testPass }), passed);
    if (r?.ok && r.unreadable) act.setMsg({ ok: true, warn: true, text: passed(r) });
    setTestPass('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={err} />
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <Kpi label="전체(서버 · 계정)" value={sum.all.toLocaleString()} meta={sum.meta} onClick={() => setPhase('')} on={!phase} />
        <Kpi label="검증됨" value={n('verified').toLocaleString()} tone="green" onClick={() => setPhase(phase === 'verified' ? '' : 'verified')} on={phase === 'verified'} />
        <Kpi label="변경 예정" value={n('planned').toLocaleString()} tone="blue" onClick={() => setPhase(phase === 'planned' ? '' : 'planned')} on={phase === 'planned'} />
        <Kpi label="보냄 · 결과 모름" value={n('sent').toLocaleString()} tone={n('sent') ? 'red' : undefined} onClick={() => setPhase(phase === 'sent' ? '' : 'sent')} on={phase === 'sent'} />
        <Kpi label="확인 필요" value={n('check').toLocaleString()} tone={n('check') ? 'red' : undefined} onClick={() => setPhase(phase === 'check' ? '' : 'check')} on={phase === 'check'} />
      </div>
      {sum.note ? <Note tone="amber">{sum.note}</Note> : null}
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <Note>값은 이 표에 없습니다 — ‘열기’ 로 한 대 · 한 칸씩, 본인 OTP 로만 봅니다. 모든 값은 항상 암호화해 저장합니다(자격증명 저장 방식이 ‘암호화’ 인 포탈에서만 이 기능이 동작합니다).</Note>
          <button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>새로고침</button>
        </div>
        <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
          onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
          onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 계정 · 작전" />
        <STable minWidth={960} limit={SHOW_LIMIT}>
          <thead><tr><th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>계정</th><th>단계</th><th>현재 값</th><th>이전 값</th><th>변경 예정</th><th>작전</th><th>바뀐 시각</th><th>검증 시각</th><th data-nosort="">열람</th></tr></thead>
          <tbody>
            {facets.shown.map((r) => (
              <tr key={`${r.key}|${r.account}`}>
                <td style={{ overflowWrap: 'anywhere' }}>{r.name || r.key}</td><td>{r.ip || '—'}</td><td>{r.corpName || r.corp || '—'}</td><td>{labels.kind[r.kind] || r.kind || '—'}</td><td>{r.account}</td>
                <td><Badge tone={ledgerTone(r.phase)}>{LEDGER_PHASE[r.phase] || r.phase}</Badge>{r.stale || r.maybe ? <span title={staleTag(r).help}> <Badge tone={staleTag(r).tone}>{staleTag(r).label}</Badge></span> : null}</td>
                <td>{r.hasCurrent ? '있음' : '—'}</td><td>{r.hasPrevious ? '있음' : '—'}</td><td>{r.hasPlan ? `있음${names.get(r.planOp) ? ` · ${names.get(r.planOp)}` : ''}` : '—'}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{r.campaign || '—'}</td>
                <td data-sort={r.changedAt ?? ''}>{fmtTs(r.changedAt)}</td><td data-sort={r.verifiedAt ?? ''}>{fmtTs(r.verifiedAt)}</td>
                <td><button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setOpen(r)}>열기 · 이력</button></td>
              </tr>
            ))}
          </tbody>
        </STable>
        {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}줄 가운데 앞 {SHOW_LIMIT}줄만 보입니다 — 법인 · 검색으로 좁히세요.</Note> : null}
        {!rows.length ? <Note>아직 기록이 없습니다 — 회차에서 새 값을 만들면 여기에 먼저 기록됩니다.</Note> : !facets.shown.length ? <Note>조건에 맞는 기록이 없습니다.</Note> : null}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>포탈 밖 사본 만들기</b>
          <Note>포탈 서버 자체가 망가지거나 암호화 키를 잃으면 원장도 열 수 없습니다. 사람이 정한 암호 문구로 봉인한 사본을 내려받아 포탈 밖(금고 · 오프라인 매체)에 두세요. 문구는 포탈에 저장하지 않습니다 — 잊으면 사본을 열 방법이 없습니다.</Note>
          <label className="muted" style={fieldStyle}>암호 문구(16자 이상 · 문자 종류 3가지 이상)<SecretInput value={pass} onChange={setPass} ariaLabel="사본 암호 문구" /></label>
          <label className="muted" style={fieldStyle}>암호 문구 다시<SecretInput value={pass2} onChange={setPass2} ariaLabel="사본 암호 문구 다시" /></label>
          <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
            <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
            <button type="button" className="btn" disabled={!!act.busy || !!makeStop} title={makeStop || undefined} onClick={exportOffsite}>사본 만들기 · 내려받기</button>
          </div>
          {pass && pass2 && pass !== pass2 ? <Note tone="amber">두 문구가 다릅니다.</Note> : null}
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>사본 복원 시험</b>
          <Note>내려받은 사본이 그 문구로 실제로 열리는지 확인합니다(값은 보여 주지 않고 줄 수만 알려 줍니다). 열리지 않는 사본은 사본이 아닙니다.</Note>
          <label className="muted" style={fieldStyle}>사본 파일<input type="file" accept=".json,application/json" onChange={pickFile} style={{ fontSize: 12, maxWidth: '100%' }} /></label>
          {file ? <Note>{file.name} · {file.issue || (file.text == null ? '읽는 중…' : `${file.text.length.toLocaleString()}자`)}</Note> : null}
          <label className="muted" style={fieldStyle}>암호 문구<SecretInput value={testPass} onChange={setTestPass} ariaLabel="복원 시험 암호 문구" /></label>
          <div><button type="button" className="btn" disabled={!!act.busy || !!testStop} title={testStop || undefined} onClick={testOffsite}>복원 시험</button></div>
        </div>
      </div>
      {act.msg ? <div {...SEEN}>{act.msg.warn ? <div role="status" style={WARN_LINE}>{act.msg.text}</div> : <ActMsg msg={act.msg} />}</div> : null}
      {/* 줄마다 새 창이다(v3.141 2차 재현: 공용 창은 초점을 가두지 않아 창을 연 채 키보드로 다음 줄을 열 수 있는데, 열어 둔 앞 서버의 값이 뒤 서버의 이름 아래 그대로 보였다) */}
      {open ? <RevealModal key={`${open.key}|${open.account}`} row={open} status={status} opNames={names} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
