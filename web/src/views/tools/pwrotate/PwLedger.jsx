/** 비밀번호 원장 — 서버 · 계정별 현재 값 · 이전 값이 있는지와 단계. 값은 한 대씩 · OTP 로만 열고 잠시 뒤 가린다(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { Modal } from '../../../components/Modal.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { LEDGER_PHASE, fmtTs, ledgerTone } from './pwText.js';
import { saveBlob } from '../../../util/saveBlob.js';
import { ActMsg, Badge, Kpi, Note, OtpField, SecretInput, boxStyle, fieldStyle, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 100;
const WHICH = { cur: '현재 값', prev: '이전 값', plan: '변경 예정 값', dropped: '버린 예정 값' };
const HIST_EVENT = { planned: '변경 예정 기록', sent: '서버로 보냄', 'not-sent': '보내지 않음(보냄 표시 되돌림)', verified: '검증됨(현재 값이 됨)', check: '확인 필요', 'verify-pending': '검증 대기', unchanged: '예정 값 버림(미변경)', 'manual-unchanged': '사람이 미변경으로 정리', 'viewed-cur': '현재 값 열람', 'viewed-prev': '이전 값 열람', 'viewed-plan': '변경 예정 값 열람', 'viewed-cur-failed': '현재 값 열람 실패', 'viewed-prev-failed': '이전 값 열람 실패', 'viewed-plan-failed': '변경 예정 값 열람 실패', 'offsite-export': '포탈 밖 사본 만들기', 'prev-seal-failed': '이전 값을 봉인하지 못함', 'prev-other-key': '이전 값을 다른 키로 봉인함', 'viewed-dropped': '버린 예정 값 열람', 'reverify-reject': '재검증에서 현재 값이 거부됨' };
const DROPPED = ['manual-unchanged', 'reverted', 'unchanged', 'closed'];

const saveText = (name, text) => saveBlob(new Blob([text], { type: 'application/json' }), name);

function RevealModal({ row, status, onClose }) {
  const [otp, setOtp] = useState('');
  const [which, setWhich] = useState('cur');
  const whichRef = useRef('cur');
  const [value, setValue] = useState(null);
  const [left, setLeft] = useState(0);
  const [hist, setHist] = useState(null);
  const act = useAct();
  const timer = useRef(null);
  useEffect(() => {
    let live = true;
    fetchJson('/admin/pwrotate/ledger/history', { key: row.key, account: row.account }).then((r) => { if (live) setHist(r.rows || []); }).catch((e) => { if (live) setHist({ error: e.message || '이력을 읽지 못했습니다' }); });
    return () => { live = false; clearTimeout(timer.current); };
  }, [row.key, row.account]);
  // 열어 둔 값은 정해진 시간 뒤 화면에서 지운다(자리 비움 · 어깨 너머 보기 대비). 1초마다 남은 시간을 줄인다.
  useEffect(() => {
    if (value == null) return undefined;
    if (left <= 0) { setValue(null); return undefined; }
    timer.current = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(timer.current);
  }, [value, left]);
  // 요청한 칸과 지금 보고 있는 칸이 같을 때만 값을 그린다(v3.93 점검 ⑤-2 재현): 응답을 기다리는 사이 탭을 바꾸면 '이전 값' 탭 아래 현재 값이 떴다 — 잘못 옮겨 적을 수 있다.
  whichRef.current = which;
  const reveal = async () => {
    setValue(null);
    const asked = which;
    const r = await act.run('reveal', () => postJson('/admin/pwrotate/ledger/reveal', { otp, key: row.key, account: row.account, which: asked }), '열었습니다 — 열람은 감사 로그에 남습니다.');
    setOtp('');
    if (r?.ok && whichRef.current === asked) { setWhat(WHICH[asked] || ''); setValue(String(r.value)); setLeft(Number(r.hideAfterSec) || 30); }
  };
  // 버린 예정 값(사람이 '미변경' 으로 정리했거나 회차를 닫으며 버린 것)은 이력에 그런 일이 있을 때만 — 실제로는 서버에 들어가 있었던 경우의 복구 길
  const has = { cur: row.hasCurrent, prev: row.hasPrevious, plan: row.hasPlan, dropped: Array.isArray(hist) && hist.some((h) => DROPPED.includes(h.event)) };
  const [seed, setSeed] = useState('');
  const [what, setWhat] = useState('');   // 지금 보이는 값이 무엇인가(칸 이름 · 재계산 여부)
  const rederive = async () => {
    setValue(null);
    const r = await act.run('rederive', () => postJson('/admin/pwrotate/ledger/rederive', { otp, key: row.key, account: row.account, seed }), '씨앗으로 다시 계산했습니다 — 감사 로그에 남습니다(씨앗은 남지 않습니다).');
    setOtp(''); setSeed('');
    if (r?.ok) { setWhat(r.seedChecked === false ? '씨앗으로 다시 계산한 값 — 씨앗이 맞는지는 대조하지 못했습니다(지문 열쇠를 열 수 없음). 씨앗이 다르면 이 값은 틀립니다' : '씨앗으로 다시 계산한 값'); setValue(String(r.value)); setLeft(Number(r.hideAfterSec) || 30); }
  };
  return (
    <Modal title={`${row.name || row.key} · ${row.account}`} onClose={onClose} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={rowStyle}>{Object.entries(WHICH).map(([k, label]) => <button key={k} type="button" className={`tab${which === k ? ' active' : ''}`} disabled={!has[k]} title={has[k] ? '' : '그 칸에 값이 없습니다'} onClick={() => { setWhich(k); setValue(null); }}>{label}</button>)}</div>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || !has[which]} onClick={reveal} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>{WHICH[which]} 열기</button>
        </div>
        <details>
          <summary className="muted" style={{ fontSize: 12.5, cursor: 'pointer' }}>씨앗으로 다시 계산(씨앗 파생 방식 회차 · 원장을 열 수 없을 때)</summary>
          <div style={{ ...rowStyle, alignItems: 'flex-end', marginTop: 8 }}>
            <label className="muted" style={{ ...fieldStyle, flex: '1 1 220px' }}>그 회차에 넣었던 씨앗<SecretInput value={seed} onChange={setSeed} /></label>
            <button type="button" className="btn" disabled={!!act.busy || !seed} onClick={rederive}>다시 계산</button>
          </div>
          <Note>씨앗이 그 회차에 넣은 것과 다르면 값을 내지 않습니다. OTP 는 위 칸에 넣으세요. 씨앗은 저장하지 않습니다.</Note>
        </details>
        <ActMsg msg={act.msg} />
        {value != null ? (
          <div style={{ ...boxStyle, borderColor: 'var(--accent)' }}>
            {what ? <div className="muted" style={{ fontSize: 12, marginBottom: 4, overflowWrap: 'anywhere' }}>{row.name || row.key} · {row.account} — {what}</div> : null}
            <div style={{ fontFamily: 'monospace', fontSize: 16, overflowWrap: 'anywhere', userSelect: 'all' }}>{value}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{left}초 뒤 가립니다. <button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setValue(null)}>지금 가리기</button></div>
          </div>
        ) : null}
        <div>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>이력(값 없음)</div>
          {hist == null ? <div className="muted">읽는 중…</div> : hist.error ? <div className="error-box">{hist.error}</div> : !hist.length ? <div className="muted">이력이 없습니다.</div> : (
            <STable minWidth={420} limit={100}>
              <thead><tr><th>시각</th><th>일</th><th>누가</th><th>회차</th></tr></thead>
              <tbody>{hist.map((h) => <tr key={h.id}><td data-sort={h.ts}>{fmtTs(h.ts)}</td><td>{HIST_EVENT[h.event] || h.event}</td><td>{h.by || '—'}</td><td style={{ overflowWrap: 'anywhere' }}>{h.opId || '—'}</td></tr>)}</tbody>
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
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    fetchJson('/admin/pwrotate/ledger').then((r) => { if (my === seq.current) { setRows(r.rows || []); setErr(''); } }).catch((e) => { if (my === seq.current) setErr(e.message || '원장을 읽지 못했습니다'); });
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
  const [testText, setTestText] = useState('');
  const [testName, setTestName] = useState('');
  const act = useAct();
  const names = useMemo(() => new Map((status.ops || []).map((o) => [o.id, o.campaign])), [status.ops]);

  const facets = useMemo(() => facetState({
    rows: (rows || []).filter((r) => !phase || r.phase === phase).map((r) => ({ ...r, datacenterId: r.corpName || r.corp })), dcSel, typeSel, query: q,
    dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, r.corp, r.account, r.campaign, labels.kind[r.kind], LEDGER_PHASE[r.phase]],
  }), [rows, phase, dcSel, typeSel, q, labels]);

  if (err && !rows) return <ErrorBox message={err} />;
  if (!rows) return <div className="card muted">원장을 읽는 중…</div>;
  const n = (p) => rows.filter((r) => r.phase === p).length;
  const exportOffsite = async () => {
    const r = await act.run('offsite', () => postJson('/admin/pwrotate/ledger/offsite', { otp, passphrase: pass }), (x) => `사본을 만들었습니다 — ${x.count}줄${x.unreadable ? ` · 열지 못한 값 ${x.unreadable}개` : ''}. 내려받은 파일과 암호 문구를 서로 다른 곳에 보관하세요.`);
    setOtp('');
    if (r?.ok && r.text) { saveText(r.fileName || 'pwrotate-ledger.sealed.json', r.text); setPass(''); setPass2(''); }
  };
  const pickFile = (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    setTestName(f.name);
    const rd = new FileReader(); rd.onload = () => setTestText(String(rd.result || '')); rd.readAsText(f);
  };
  const testOffsite = () => act.run('test', () => postJson('/admin/pwrotate/ledger/offsite-test', { text: testText, passphrase: testPass }), (x) => `복원 시험 통과 — ${x.count}줄(현재 값 ${x.withCurrent}개) · 만든 시각 ${fmtTs(x.exportedAt)}. 값은 화면에 싣지 않습니다.`).then(() => setTestPass(''));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <Kpi label="전체(서버 · 계정)" value={rows.length.toLocaleString()} onClick={() => setPhase('')} on={!phase} />
        <Kpi label="검증됨" value={n('verified').toLocaleString()} tone="green" onClick={() => setPhase(phase === 'verified' ? '' : 'verified')} on={phase === 'verified'} />
        <Kpi label="변경 예정" value={n('planned').toLocaleString()} tone="blue" onClick={() => setPhase(phase === 'planned' ? '' : 'planned')} on={phase === 'planned'} />
        <Kpi label="보냄 · 결과 모름" value={n('sent').toLocaleString()} tone={n('sent') ? 'red' : undefined} onClick={() => setPhase(phase === 'sent' ? '' : 'sent')} on={phase === 'sent'} />
        <Kpi label="확인 필요" value={n('check').toLocaleString()} tone={n('check') ? 'red' : undefined} onClick={() => setPhase(phase === 'check' ? '' : 'check')} on={phase === 'check'} />
      </div>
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
                <td><Badge tone={ledgerTone(r.phase)}>{LEDGER_PHASE[r.phase] || r.phase}</Badge>{r.stale ? <span title="재검증에서 원장의 현재 값이 거부됐습니다 — 변경 뒤 값이 다시 바뀌었을 수 있습니다. 다음 회차는 이 서버를 건너뛰지 않습니다."> <Badge tone="red">재검증 거부</Badge></span> : null}</td>
                <td>{r.hasCurrent ? '있음' : '—'}</td><td>{r.hasPrevious ? '있음' : '—'}</td><td>{r.hasPlan ? `있음${names.get(r.planOp) ? ` · ${names.get(r.planOp)}` : ''}` : '—'}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{r.campaign || '—'}</td>
                <td data-sort={r.changedAt ?? ''}>{fmtTs(r.changedAt)}</td><td data-sort={r.verifiedAt ?? ''}>{fmtTs(r.verifiedAt)}</td>
                <td><button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setOpen(r)}>열기 · 이력</button></td>
              </tr>
            ))}
          </tbody>
        </STable>
        {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}줄 가운데 앞 {SHOW_LIMIT}줄만 보입니다 — 법인 · 검색으로 좁히세요.</Note> : null}
        {!rows.length ? <Note>아직 기록이 없습니다 — 회차에서 새 값을 만들면 여기에 먼저 기록됩니다.</Note> : null}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>포탈 밖 사본 만들기</b>
          <Note>포탈 서버 자체가 망가지거나 암호화 키를 잃으면 원장도 열 수 없습니다. 사람이 정한 암호 문구로 봉인한 사본을 내려받아 포탈 밖(금고 · 오프라인 매체)에 두세요. 문구는 포탈에 저장하지 않습니다 — 잊으면 사본을 열 방법이 없습니다.</Note>
          <label className="muted" style={fieldStyle}>암호 문구(16자 이상 · 문자 종류 3가지 이상)<SecretInput value={pass} onChange={setPass} ariaLabel="사본 암호 문구" /></label>
          <label className="muted" style={fieldStyle}>암호 문구 다시<SecretInput value={pass2} onChange={setPass2} ariaLabel="사본 암호 문구 다시" /></label>
          <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
            <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
            <button type="button" className="btn" disabled={!!act.busy || pass.length < 16 || pass !== pass2} onClick={exportOffsite}>사본 만들기 · 내려받기</button>
          </div>
          {pass && pass2 && pass !== pass2 ? <Note tone="amber">두 문구가 다릅니다.</Note> : null}
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>사본 복원 시험</b>
          <Note>내려받은 사본이 그 문구로 실제로 열리는지 확인합니다(값은 보여 주지 않고 줄 수만 알려 줍니다). 열리지 않는 사본은 사본이 아닙니다.</Note>
          <label className="muted" style={fieldStyle}>사본 파일<input type="file" accept=".json,application/json" onChange={pickFile} style={{ fontSize: 12, maxWidth: '100%' }} /></label>
          {testName ? <Note>{testName} · {testText.length.toLocaleString()}자</Note> : null}
          <label className="muted" style={fieldStyle}>암호 문구<SecretInput value={testPass} onChange={setTestPass} ariaLabel="복원 시험 암호 문구" /></label>
          <div><button type="button" className="btn" disabled={!!act.busy || !testText || !testPass} onClick={testOffsite}>복원 시험</button></div>
        </div>
      </div>
      <ActMsg msg={act.msg} />
      {open ? <RevealModal row={open} status={status} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
