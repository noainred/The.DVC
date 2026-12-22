/** 진행 — 회차 목록 · 단계 진행(사전 점검 → 새 값 → 시험 변경 → 단계 확대 → 검증 · 닫기) · 서버별 상태(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, usePolling } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { ALT_HELP, ALT_LABEL, METHOD_LABEL, SINGLE_SCOPE_LABEL, altTone, execLabel, fmtTs, nextHint, opSteps, reasonLabel, waveName } from './pwText.js';
import { ActMsg, Badge, ConfirmModal, Kpi, Note, OtpField, SecretInput, StaleNote, StateBadge, TwinNote, boxStyle, fieldStyle, rowStyle, useAct } from './pwCommon.jsx';

const OP_STATUS = { idle: ['쉬는 중', 'gray'], running: ['도는 중', 'blue'], paused: ['멈춤', 'amber'], done: ['닫음', 'green'], cancelled: ['취소', 'gray'] };
const SHOW_LIMIT = 100;

/** 지금 단계 — 단계는 법인마다 따로 나아가므로 법인들의 '마지막으로 넣은 단계' 범위로 보인다(마지막에 시작한 단계 번호 하나로 보이면 법인을 골라 시작할 때 거꾸로 간다). */
function stageText(op) {
  const st = op.stages;
  if (!st || st.max == null) return waveName(op.wave, op.lastWave, op.settings.waves);
  const name = (w) => waveName(w, op.lastWave, op.settings.waves);
  return st.mixed && st.min !== st.max ? `${name(st.min)} ~ ${name(st.max)}(법인마다 다름)` : name(st.max);
}

/**
 * 회차 닫기 · 취소 확인 창(v3.118 — 사용자 결정 '6번 ①'): 무엇이 일어나는지(거둘 예정 값 · 결과 모름/확인 필요로 남는 서버 · 지울 후보)를 서버에서 읽어 보인 뒤 한 번 더 눌러야 실행한다.
 *   수를 읽지 못하면 실행 버튼을 열지 않는다(모르는 채로 닫지 않는다 — ‘다시 읽기’). 수는 창을 열 때의 값이다(값 · 계정 이름 없음).
 */
function CloseConfirm({ id, cancel, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  const [pv, setPv] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setPv(null); setErr('');
    fetchJson(`/admin/pwrotate/ops/${id}/close-preview`).then((r) => { if (live) setPv(r); }).catch((e) => { if (live) setErr(e.message || '닫을 때 일어나는 일을 읽지 못했습니다'); });
    return () => { live = false; };
  }, [id, tick]);
  const n = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v).toLocaleString() : '—');
  return (
    <ConfirmModal title={cancel ? '회차 취소 — 확인' : '회차 닫기 — 확인'} onClose={onClose} onConfirm={onConfirm} confirmLabel={cancel ? '회차 취소' : '회차 닫기'} ready={!!pv && !err} busy={busy} danger msg={msg}>
      {err ? (
        <>
          <div className="error-box" role="alert" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{err}</div>
          <div><button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>다시 읽기</button></div>
        </>
      ) : !pv ? <div className="muted">닫을 때 일어나는 일을 읽는 중…</div> : (
        <ul data-pw-close-preview="" style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
          <li>거둘 예정 값 <b>{n(pv.dropValues)}개</b>(서버 {n(pv.dropServers)}대) — 아직 서버로 보내지 않은 값입니다. 원장의 이력에는 남습니다.</li>
          <li style={{ color: pv.attentionLeft > 0 ? 'var(--red)' : undefined }}>결과 모름 · 확인 필요로 남는 서버 <b>{n(pv.attentionLeft)}대</b>{pv.attentionLeft > 0 ? ' — 닫아도 정리되지 않습니다. 그 서버의 값은 원장에 그대로 남고, 이 회차에서는 더 검증 · 정리할 수 없게 됩니다.' : ''}</li>
          <li>기존 값 후보 <b>{n(pv.candidates)}개</b>를 지웁니다.</li>
        </ul>
      )}
      <Note>{cancel ? '취소한 회차는 다시 열 수 없습니다.' : '닫은 회차는 다시 열 수 없습니다 — 남은 서버는 새 회차로 바꿉니다.'}</Note>
      <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(동작마다 새 코드)" />
    </ConfirmModal>
  );
}

/**
 * ‘미변경으로 정리’ 확인 창(v3.118 — 사용자 결정 '6번 ②'): 서버 이름을 보이고 ‘서버에서 직접 확인했습니다’ 를 체크한 뒤에만 실행한다.
 *   이 동작은 변경 예정 값을 버린다 — 실제로는 바뀌어 있던 서버라면 그 값을 원장의 ‘버린 예정 값’ 열람으로만 되찾을 수 있다.
 */
function ResolveConfirm({ row, labels, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  const [checked, setChecked] = useState(false);
  return (
    <ConfirmModal title="미변경으로 정리 — 확인" onClose={onClose} onConfirm={onConfirm} confirmLabel="미변경으로 정리" ready={checked} busy={busy} danger msg={msg}>
      <div data-pw-resolve="" style={{ fontSize: 13, lineHeight: 1.7, overflowWrap: 'anywhere' }}>
        <div>서버: <b>{row.name || row.key}</b>{row.ip ? ` · ${row.ip}` : ''}{row.corpName ? ` · ${row.corpName}` : ''}</div>
        <div>지금 상태: <StateBadge state={row.state} labels={labels.state} />{row.reason ? <span className="muted"> · {reasonLabel(labels.reason, row.reason)}</span> : null}</div>
        <TwinNote twin={row.twin} />
      </div>
      <Note tone="amber">이 서버의 변경 예정 값을 버리고 ‘변경 실패(사람이 정리)’ 로 닫습니다. 새 값이 실제로는 들어가 있었다면 원장은 옛 값을 현재 값으로 알게 됩니다 — 서버에서 새 값으로 로그인되지 않는 것을 직접 확인한 뒤에만 정리하세요.</Note>
      <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>서버에서 직접 확인했습니다 — 이 서버의 비밀번호는 바뀌지 않았습니다.</span>
      </label>
      <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(동작마다 새 코드)" />
    </ConfirmModal>
  );
}

export default function PwRun({ status, go, openOp, onOpened }) {
  const ops = status.ops || [];
  const [sel, setSel] = useState('');
  useEffect(() => { if (openOp) { setSel(openOp); onOpened?.(); } }, [openOp]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = sel || ops.find((o) => o.status !== 'done' && o.status !== 'cancelled')?.id || ops[0]?.id || '';

  if (!ops.length && !cur) {
    return (
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>아직 만든 회차가 없습니다</div>
        <Note>회차는 ‘무엇을(종류 · 범위) · 어떤 기존 값 후보로 · 어떤 방식의 새 값으로’ 바꿀지 정한 한 묶음입니다. 만든 뒤 사전 점검(읽기 전용) → 새 값 만들기 → 시험 변경 → 단계 확대 순서로 진행합니다.</Note>
        <div><button type="button" className="login-btn" onClick={() => go('new')} style={{ minHeight: 38 }}>새 회차 만들기</button></div>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>회차 {ops.length}개</div>
          <button type="button" className="btn" onClick={() => go('new')}>새 회차</button>
        </div>
        <STable minWidth={760} limit={50}>
          <thead><tr><th>작전 · 회차</th><th>종류</th><th>상태</th><th>단계</th><th>변경됨</th><th>확인 필요</th><th>대기</th><th>만든 사람</th><th>만든 시각</th></tr></thead>
          <tbody>
            {ops.map((o) => (
              <tr key={o.id} onClick={() => setSel(o.id)} style={{ cursor: 'pointer', background: o.id === cur ? 'var(--panel-2)' : undefined }}>
                <td style={{ overflowWrap: 'anywhere' }}><b>{o.campaign}</b>{o.title ? ` · ${o.title}` : ''}{o.scope === 'folder' ? <span className="muted"> · 폴더</span> : null}</td>
                <td>{status.labels.kind[o.kind] || (o.kind === 'os' ? '서버 OS' : o.kind)}</td>
                <td><Badge tone={OP_STATUS[o.running ? 'running' : o.status]?.[1]}>{OP_STATUS[o.running ? 'running' : o.status]?.[0] || o.status}</Badge></td>
                <td>{waveName(o.wave, o.lastWave ?? 99)}</td>
                <td data-sort={o.summary.by.changed}>{o.summary.by.changed} / {o.summary.total}</td>
                <td data-sort={o.summary.attention} style={{ color: o.summary.attention ? 'var(--red)' : undefined }}>{o.summary.attention}</td>
                <td data-sort={o.summary.by.pending}>{o.summary.by.pending}</td>
                <td>{o.createdBy || '—'}</td>
                <td data-sort={o.createdAt}>{fmtTs(o.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </STable>
        {ops.length > 50 ? <Note>최근 50개만 보입니다(전체 {ops.length}개).</Note> : null}
      </div>
      {cur ? <OpPanel key={cur} id={cur} status={status} /> : null}
    </div>
  );
}

function OpPanel({ id, status }) {
  const { data, error } = usePolling(`/admin/pwrotate/ops/${id}`, {}, 4000);
  const op = data?.op || null;
  const labels = status.labels;
  const [rows, setRows] = useState(null);
  const [rowsErr, setRowsErr] = useState('');
  const [tick, setTick] = useState(0);
  const reqSeq = useRef(0);
  const running = !!op?.running;
  // 쉬는 동안의 상태 요약 — 4초 폴링이 '도는 중' 을 한 번도 못 본 채 끝난 실행(몇 대짜리 시험) · 다시 대기로 · 정리 뒤에도 목록을 다시 읽게 한다(v3.93 점검 ⑤-3 재현: 표가 '진행 중' 으로 남았다).
  //   도는 동안은 빈 글자로 고정한다(2만 줄 목록을 4초마다 읽지 않는다).
  const doneSig = running ? '' : JSON.stringify(op?.summary?.by || {});
  // 서버별 목록은 무겁다(최대 2만 줄) — 회차를 열 때 · 실행이 끝났을 때 · 동작 뒤 · 버튼으로만 읽는다. 도는 동안은 요약(위 4초 폴링)만 움직인다.
  useEffect(() => {
    const my = ++reqSeq.current;
    fetchJson(`/admin/pwrotate/ops/${id}/targets`).then((r) => { if (my === reqSeq.current) { setRows(r.rows || []); setRowsErr(''); } })
      .catch((e) => { if (my === reqSeq.current) setRowsErr(e.message || '목록을 읽지 못했습니다'); });
  }, [id, running, tick, doneSig]);

  const [otp, setOtp] = useState('');
  const act = useAct();
  const [preview, setPreview] = useState(null);
  const [corpSel, setCorpSel] = useState(() => new Set());
  const [needAck, setNeedAck] = useState(0);
  const [ack, setAck] = useState(false);
  const [secret, setSecret] = useState('');
  const [singles, setSingles] = useState({});
  const [planFail, setPlanFail] = useState(null);
  const [stateSel, setStateSel] = useState('');
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null);   // 확인 창 — { type:'close', cancel } | { type:'resolve', row }

  const canWave = !!op && !running && (op.status === 'idle' || op.status === 'paused') && (op.phase === 'planned' || op.phase === 'wave');
  const corpsKey = [...corpSel].sort().join(',');
  useEffect(() => {
    if (!canWave) { setPreview(null); return undefined; }
    let live = true;
    fetchJson(`/admin/pwrotate/ops/${id}/wave-preview`, corpsKey ? { corps: corpsKey } : {}).then((r) => { if (live) setPreview(r); }).catch((e) => { if (live) setPreview({ error: e.message || '다음 단계를 계산하지 못했습니다' }); });
    return () => { live = false; };
  }, [id, canWave, corpsKey, op?.updatedAt]);

  const facets = useMemo(() => facetState({
    rows: (rows || []).filter((r) => !stateSel || r.state === stateSel).map((r) => ({ ...r, datacenterId: r.corpName })), dcSel, typeSel, query: q,
    dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, labels.kind[r.kind], labels.state[r.state], reasonLabel(labels.reason, r.reason), r.loginAccount, r.detail, r.twin?.name],
  }), [rows, stateSel, dcSel, typeSel, q, labels]);

  if (error && !op) return <ErrorBox message={error} />;
  if (!op) return <div className="card muted">회차를 읽는 중…</div>;

  const s = op.summary;
  const closed = op.status === 'done' || op.status === 'cancelled';
  const idle = !running && !closed;
  const body = (extra = {}) => ({ otp, ...extra });
  const after = () => { setOtp(''); setTick((n) => n + 1); };
  const post = (name, path, extra, okText) => act.run(name, () => postJson(`/admin/pwrotate/ops/${id}/${path}`, body(extra)), okText).then((r) => { after(); return r; });
  const pending = op.approval && !op.approval.approvedAt;
  const singleKeys = op.cfg.method !== 'single' ? [] : op.cfg.singleScope === 'all' ? [['*', '전부']]
    : op.cfg.singleScope === 'corp' ? op.corps.map((c) => [c.corp, c.corpName])
      : [...new Set((rows || []).map((r) => r.kind))].map((k) => [k, labels.kind[k] || k]);
  const pickable = (r) => ['unreachable', 'failed', 'mismatch'].includes(r.rawState) || (r.rawState === 'pending' && ['unreachable', 'mismatch'].includes(r.state));
  const pickedKeys = [...picked];

  const doPlan = async () => {
    setPlanFail(null);
    const sec = op.cfg.method === 'compose' ? { secret } : op.cfg.method === 'derive' ? { seed: secret } : op.cfg.method === 'single' ? { single: { values: singles } } : {};
    const r = await act.run('plan', () => postJson(`/admin/pwrotate/ops/${id}/plan`, body(sec)), (x) => `서버 ${x.servers}대 · 값 ${x.values}개를 원장에 기록했습니다(길이 ${x.lengths.min}~${x.lengths.max}자).${x.skipped ? ` 같은 작전에서 이미 다 바뀐 ${x.skipped}대는 건너뜁니다.` : ''}${x.sameValue ? ` 규칙 조합의 재료(이름 끝 · 주소 끝)가 같아 다른 서버와 같은 값이 된 서버가 ${x.sameValue}대 있습니다.` : ''}${x.uncompared > 0 ? ` 원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 ${x.uncompared}개 있습니다(견주지 못한 값은 그대로 기록했습니다).` : ''}`);
    if (r && r.ok === false && r.failures) setPlanFail(r);
    if (r?.ok) { setSecret(''); setSingles({}); }
    after();
  };
  // 확인 창에서 실행 — 성공하면 창을 닫고, 실패하면(OTP 틀림 · 409 등) 창을 연 채 사유를 보인다
  const openConfirm = (c) => { act.setMsg(null); setConfirm(c); };
  const doClose = async () => {
    const cancel = confirm?.cancel === true;
    const r = await post('close', 'close', cancel ? { cancel: true } : {}, cancel ? '회차를 취소했습니다.'
      : (x) => `회차를 닫았습니다${x.attentionLeft ? ` — 확인 필요 ${x.attentionLeft}대는 원장에 그대로 남습니다` : ''}.${x.sharedSync?.note ? ` ${x.sharedSync.note}` : ''}`);
    if (r?.ok) setConfirm(null);
  };
  const doResolve = async () => {
    const r = await post('resolve', 'resolve', { key: confirm.row.key, confirmed: true }, '미변경으로 정리했습니다.');
    if (r?.ok) setConfirm(null);
  };
  const doWave = async () => {
    const r = await act.run('wave', () => postJson(`/admin/pwrotate/ops/${id}/wave`, body({ corps: corpSel.size ? [...corpSel] : undefined, ackAttention: ack })),
      (x) => (x.needApproval ? `전체 단계 ${x.count}대의 승인을 요청했습니다 — 다른 설정 소유자가 승인하면 시작합니다.` : `${x.count}대를 시작했습니다.`));
    if (r && r.ok === false && r.needAck) setNeedAck(r.attention || 1); else { setNeedAck(0); setAck(false); }
    after();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={error} />
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <b style={{ fontSize: 15 }}>{op.campaign}</b>{op.title ? ` · ${op.title}` : ''}
            <span className="muted" style={{ fontSize: 12 }}> · {METHOD_LABEL[op.cfg.method] || op.cfg.method}{op.cfg.method === 'single' ? ` — ${SINGLE_SCOPE_LABEL[op.cfg.singleScope] || ''}` : ''} · 후보 {op.candidates}개 · 시험 {op.cfg.pilotCount}대
              {op.cfg.scope?.folder ? ` · 폴더 ${op.cfg.scope.folder.path}` : ''}</span>
          </div>
          <Badge tone={OP_STATUS[running ? 'running' : op.status]?.[1]}>{OP_STATUS[running ? 'running' : op.status]?.[0]}</Badge>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
          {opSteps(op).map((st) => (
            <span key={st.k} style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, border: `1px solid ${st.on ? 'var(--accent)' : 'var(--border)'}`, color: st.done ? 'var(--green)' : st.on ? 'var(--text)' : 'var(--text-faint)', fontWeight: st.on ? 700 : 500, whiteSpace: 'nowrap' }}>
              {st.done ? '✓ ' : ''}{st.label}
            </span>
          ))}
        </div>
        <Note>{nextHint(op)} 지금 단계: <b>{stageText(op)}</b></Note>
        {op.note ? <Note tone="amber">{op.note}</Note> : null}
      </div>

      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
        <Kpi label="전체" value={s.total} onClick={() => setStateSel('')} on={!stateSel} />
        {['changed', 'pending', 'running', 'sent', 'check', 'reverted', 'verify-pending', 'failed', 'mismatch', 'unreachable', 'excluded', 'skipped'].filter((k) => s.by[k] > 0 || ['changed', 'pending'].includes(k)).map((k) => (
          <Kpi key={k} label={labels.state[k] || k} value={s.by[k] || 0} tone={k === 'changed' ? 'green' : status.attention.includes(k) ? (s.by[k] ? 'red' : undefined) : k === 'running' ? 'blue' : undefined}
            onClick={() => setStateSel(stateSel === k ? '' : k)} on={stateSel === k} />
        ))}
      </div>

      {!closed ? (
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
            <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(동작마다 새 코드)" />
            {running ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => act.run('stop', () => postJson(`/admin/pwrotate/ops/${id}/stop`, {}), '멈춤을 요청했습니다 — 새 묶음을 보내지 않습니다.').then(after)} style={{ borderColor: 'var(--red)', color: 'var(--red)', minHeight: 36 }}>멈춤(OTP 없이)</button> : null}
          </div>
          <ActMsg msg={act.msg} />

          {idle && !pending ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>② 사전 점검</b>
                <Note>후보를 순서대로 넣어 로그인되는지, root(관리자)가 될 수 있는지만 읽습니다. 아무것도 바꾸지 않습니다. 점검한 서버 {op.prechecked} / {s.total}대.</Note>
                <div style={rowStyle}>
                  <button type="button" className="login-btn" disabled={!!act.busy} onClick={() => post('precheck', 'precheck', {}, (x) => `${x.started}대의 사전 점검을 시작했습니다.`)} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>점검 안 한 서버 점검</button>
                  {pickedKeys.length ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => post('precheck', 'precheck', { keys: pickedKeys }, (x) => `${x.started}대의 사전 점검을 시작했습니다.`)}>고른 {pickedKeys.length}대만</button> : null}
                </div>
              </div>

              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>③ 새 값 만들기</b>
                <Note>사전 점검을 통과한 서버의 새 값을 만들어 <b>원장에 먼저 기록</b>합니다(값 {op.plannedValues}개 기록됨). 기준에 못 미치는 서버가 하나라도 있으면 아무것도 기록하지 않습니다.</Note>
                {op.cfg.method === 'compose' ? <label className="muted" style={fieldStyle}>회차 비밀 문구<SecretInput value={secret} onChange={setSecret} ariaLabel="회차 비밀 문구" /></label> : null}
                {op.cfg.method === 'derive' ? <label className="muted" style={fieldStyle}>비밀 씨앗<SecretInput value={secret} onChange={setSecret} ariaLabel="비밀 씨앗" /></label> : null}
                {singleKeys.map(([k, name]) => (
                  <label key={k} className="muted" style={fieldStyle}>{name} 의 단일 비밀번호
                    <SecretInput value={singles[k] || ''} onChange={(v) => setSingles((p) => ({ ...p, [k]: v }))} ariaLabel={`${name} 단일 비밀번호`} />
                  </label>
                ))}
                {op.cfg.method === 'random' ? <Note>무작위 방식은 넣을 값이 없습니다.</Note> : null}
                <div><button type="button" className="login-btn" disabled={!!act.busy || op.phase === 'created'} title={op.phase === 'created' ? '사전 점검을 먼저 돌리세요' : ''} onClick={doPlan} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>새 값 만들기</button></div>
                {planFail ? (
                  <div style={{ fontSize: 12, color: 'var(--red)' }}>
                    {(planFail.errors || []).map((e) => <div key={e}>{e}</div>)}
                    {(planFail.failures || []).slice(0, 8).map((f) => <div key={`${f.key}|${f.account}`} style={{ overflowWrap: 'anywhere' }}>{f.name} · {f.account}: {(f.issues || []).map((i) => labels.issue[i] || labels.reason?.[i] || i).join(' · ')}</div>)}
                    {planFail.failureCount > 8 ? <div>그 밖 {planFail.failureCount - 8}건</div> : null}
                    {planFail.uncompared > 0 ? <div>원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 {planFail.uncompared}개 있습니다.</div> : null}
                  </div>
                ) : null}
              </div>

              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>{op.wave < 0 ? '④ 시험 변경' : '⑤ 다음 단계'}</b>
                {!canWave ? <Note>새 값을 만든 뒤에 시작할 수 있습니다.</Note> : !preview ? <Note>다음 단계를 계산하는 중…</Note> : preview.error ? <div className="error-box">{preview.error}</div> : (
                  <>
                    <Note>
                      다음: <b>{waveName(preview.wave, preview.lastWave, op.settings.waves)}</b> — <b>{preview.count}대</b>{preview.resume ? '(멈췄던 단계 이어서)' : ''}.
                      {preview.wave === 0 ? ' 지정한 대수만 바꾸고 새 값으로 로그인까지 확인한 뒤 멈춥니다.' : ' 묶음마다 검증하고, 실패가 몰리면 차단기가 멈춥니다.'}
                    </Note>
                    {op.corps.length > 1 ? (
                      <div style={rowStyle}>
                        <span className="muted" style={{ fontSize: 12 }}>법인 한정:</span>
                        {op.corps.map((c) => (
                          <button key={c.corp} type="button" className={`tab${corpSel.has(c.corp) ? ' active' : ''}`} onClick={() => setCorpSel((p) => toggleIn(p, c.corp))} style={{ fontSize: 12 }}>
                            {c.corpName} {preview.byCorp?.[c.corp] ? `(${preview.byCorp[c.corp]})` : ''}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {preview.behind > 0 ? <Note>단계는 법인마다 따로 나아갑니다 — 이번에는 가장 뒤처진 단계의 법인만 넣고, 더 앞선 법인 {preview.behind}곳은 다음 시작에서 이어 갑니다.</Note> : null}
                    {preview.needApproval ? <Note tone="amber">전체 단계는 2인 승인이 필요합니다 — 시작을 누르면 승인 요청이 만들어지고, 다른 설정 소유자가 승인해야 돕니다.</Note> : null}
                    {needAck ? (
                      <label style={{ fontSize: 12.5, color: 'var(--amber)', display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                        <span>앞 단계에 확인이 필요한 서버가 {needAck}대 있습니다. 살펴봤고, 그대로 다음 단계로 넘어갑니다.</span>
                      </label>
                    ) : null}
                    <div><button type="button" className="login-btn" disabled={!!act.busy || !preview.count || (needAck > 0 && !ack)} onClick={doWave} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>
                      {preview.needApproval ? '전체 단계 승인 요청' : `${waveName(preview.wave, preview.lastWave)} 시작`}</button></div>
                  </>
                )}
              </div>

              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>⑥ 검증 · 정리 · 닫기</b>
                <Note>검증은 서버에 값을 다시 보내지 않고, 새 값으로 로그인되는지만 봅니다.</Note>
                <div style={rowStyle}>
                  <button type="button" className="btn" disabled={!!act.busy} onClick={() => post('verify', 'verify', {}, (x) => `${x.started}대를 검증합니다(다시 보내지 않음).`)}>결과 모르는 서버 검증</button>
                  <button type="button" className="btn" disabled={!!act.busy} onClick={() => post('verify', 'verify', { re: true }, (x) => `${x.started}대를 재검증합니다.`)}>변경된 서버 재검증</button>
                  <button type="button" className="btn" disabled={!!act.busy || !pickedKeys.length} title="닿지 못함 · 변경 거절 · 후보 불일치 서버를 표에서 고른 뒤" onClick={() => post('retry', 'retry', { keys: pickedKeys }, (x) => `${x.reset}대를 다시 대기로 돌렸습니다.`).then(() => setPicked(new Set()))}>고른 {pickedKeys.length}대 다시 대기로</button>
                </div>
                <div style={rowStyle}>
                  <button type="button" className="btn" disabled={!!act.busy} onClick={() => openConfirm({ type: 'close', cancel: false })}>회차 닫기…</button>
                  {op.wave < 0 ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => openConfirm({ type: 'close', cancel: true })}>회차 취소…</button> : null}
                </div>
              </div>
            </div>
          ) : null}

          {pending ? (
            <div style={{ ...boxStyle, borderColor: 'var(--amber)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b>전체 단계 승인 대기</b>
              <Note>{op.approval.requestedBy || '요청자'} 님이 {fmtTs(op.approval.requestedAt)} 에 요청했습니다. 요청한 사람은 승인할 수 없고, 대상이 바뀌면 요청이 무효가 됩니다.</Note>
              <div style={rowStyle}>
                <button type="button" className="login-btn" disabled={!!act.busy || (status.authEnabled && status.me === op.approval.requestedBy)} onClick={() => post('approve', 'approve', {}, (x) => `승인했습니다 — ${x.count}대를 시작합니다.`)} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>승인하고 시작</button>
                <button type="button" className="btn" disabled={!!act.busy} onClick={() => act.run('cancel', () => postJson(`/admin/pwrotate/ops/${id}/approval-cancel`, {}), '승인 요청을 취소했습니다.').then(after)}>요청 취소</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {op.corps.length > 1 ? (
        <div style={boxStyle}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>법인별 진행</div>
          <STable minWidth={640}>
            <thead><tr><th>법인</th><th>전체</th><th>변경됨</th><th>대기</th><th>확인 필요</th><th>닿지 못함</th><th>후보 불일치</th><th>제외</th></tr></thead>
            <tbody>
              {op.corps.map((c) => (
                <tr key={c.corp}><td>{c.corpName}</td><td>{c.summary.total}</td><td style={{ color: 'var(--green)' }}>{c.summary.by.changed}</td><td>{c.summary.by.pending}</td>
                  <td style={{ color: c.summary.attention ? 'var(--red)' : undefined }}>{c.summary.attention}</td><td>{c.summary.by.unreachable}</td><td>{c.summary.by.mismatch}</td><td>{c.summary.by.excluded}</td></tr>
              ))}
            </tbody>
          </STable>
        </div>
      ) : null}

      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>서버별 상태{stateSel ? ` — ${labels.state[stateSel] || stateSel}` : ''}</div>
          <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>목록 새로고침</button>
        </div>
        {rowsErr && rows == null ? <ErrorBox message={rowsErr} /> : rows == null ? <div className="muted">읽는 중…</div> : (
          <>
            <StaleNote error={rowsErr} />
            <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
              onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
              onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} placeholder="서버 이름 · 주소 · 사유" />
            {running ? <Note>도는 동안 이 표는 자동으로 바뀌지 않습니다(위 숫자는 움직입니다) — ‘목록 새로고침’ 을 누르세요.</Note> : null}
            <STable minWidth={1180} limit={SHOW_LIMIT}>
              <thead><tr><th data-nosort="">선택</th><th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>상태</th><th>사유</th><th>로그인 · 승격</th><th>계정별 결과</th><th>단계</th><th title={`${ALT_HELP} 이 표의 값은 회차를 만든 때의 것입니다.`}>다른 경로</th><th>실행 위치</th><th>끝난 시각</th><th data-nosort="">정리</th></tr></thead>
              <tbody>
                {facets.shown.map((r) => (
                  <tr key={r.key}>
                    <td>{pickable(r) || (r.rawState === 'pending' && !r.prechecked) ? <input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={() => setPicked((p) => toggleIn(p, r.key))} /> : null}</td>
                    <td data-sort={r.name || ''} style={{ overflowWrap: 'anywhere' }}>{r.name}{r.pilot ? <span className="muted"> · 시험</span> : null}<TwinNote twin={r.twin} /></td>
                    <td>{r.ip || '—'}</td>
                    <td>{r.corpName}</td>
                    <td>{labels.kind[r.kind] || r.kind}</td>
                    <td><StateBadge state={r.state} labels={labels.state} /></td>
                    <td style={{ overflowWrap: 'anywhere', maxWidth: 260 }}>{r.reason ? reasonLabel(labels.reason, r.reason) : '—'}{r.detail ? <div className="muted" data-pw-detail="" style={{ fontSize: 11 }}>{r.detail}</div> : null}</td>
                    <td>{r.loginAccount ? `${r.loginAccount}${r.escalation ? ` → ${labels.escalation[r.escalation] || r.escalation}` : ''}` : '—'}</td>
                    <td style={{ overflowWrap: 'anywhere' }}>{(r.accounts || []).map((a) => (typeof a === 'string' ? a : `${a.account}: ${labels.state[a.state] || a.state || '대기'}${a.reason && labels.reason?.[a.reason] ? `(${labels.reason[a.reason]})` : ''}`)).join(' · ') || '—'}</td>
                    <td data-sort={r.wave}>{waveName(r.wave, op.lastWave)}</td>
                    <td data-sort={r.alt || ''}>{r.alt ? <Badge tone={altTone(r.alt)}>{ALT_LABEL[r.alt] || r.alt}</Badge> : '—'}</td>
                    <td>{execLabel(r.exec)}</td>
                    <td data-sort={r.doneAt ?? ''}>{fmtTs(r.doneAt)}</td>
                    <td>{idle && ['sent', 'check', 'verify-pending', 'reverted'].includes(r.rawState)
                      ? <button type="button" className="btn" style={{ fontSize: 11 }} disabled={!!act.busy} title="사람이 서버에서 직접 확인해 ‘바뀌지 않았다’ 고 판단했을 때만 — 변경 예정 값을 버립니다" onClick={() => openConfirm({ type: 'resolve', row: r })}>미변경으로…</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
            {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 정렬 기준 앞 {SHOW_LIMIT}대만 보입니다 — 상태 · 법인 · 검색으로 좁히세요.</Note> : null}
            {!facets.shown.length ? <Note>조건에 맞는 서버가 없습니다.</Note> : null}
          </>
        )}
      </div>
      {confirm?.type === 'close' ? <CloseConfirm id={id} cancel={confirm.cancel} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={() => setConfirm(null)} onConfirm={doClose} /> : null}
      {confirm?.type === 'resolve' ? <ResolveConfirm row={confirm.row} labels={labels} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={() => setConfirm(null)} onConfirm={doResolve} /> : null}
    </div>
  );
}
