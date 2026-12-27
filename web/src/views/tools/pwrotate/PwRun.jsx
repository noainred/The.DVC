/** 진행 — 회차 목록 · 단계 진행(사전 점검 → 새 값 → 시험 변경 → 단계 확대 → 검증 · 닫기) · 서버별 상태(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, usePolling } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { ALT_HELP, ALT_LABEL, METHOD_LABEL, PLAN_SAME_ROW, SINGLE_SCOPE_LABEL, altTone, execLabel, fmtTs, nextHint, opSteps, pickOp, reasonLabel, waveName, approvalNotice, sharedNotice } from './pwText.js';
import { ActMsg, Badge, ConfirmModal, Kpi, KvList, NAME_CELL, NOTE_STACK, Note, NoteBox, OtpField, SecretInput, StaleNote, StateBadge, TwinNote, boxStyle, fieldStyle, rowStyle, useAct } from './pwCommon.jsx';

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
 * 회차 닫기 · 취소 확인 창(v3.118 — 사용자 결정 '6번 ①' · 시안 ⑪ `docs/design/admin-password-rotation/Confirm.dc.html`): 무엇이 일어나는지를 서버에서 읽어 보인 뒤 한 번 더 눌러야 실행한다.
 *   닫기는 **다섯 줄**(변경 · 검증됨 / 거두는 예정 값 / 결과 모름으로 남는 서버 / 확인 필요로 남는 서버 / 지우는 기존 후보), 취소는 네 줄(서버에 보낸 변경 / 거두는 예정 값 / 지우는 기존 후보 / 사전 점검 결과).
 *   수를 읽지 못하면 실행 버튼을 열지 않는다(모르는 채로 닫지 않는다 — ‘다시 읽기’). 수는 창을 열 때의 값이다(값 · 계정 이름 없음).
 */
function CloseConfirm({ id, op, cancel, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  const [pv, setPv] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setPv(null); setErr('');
    fetchJson(`/admin/pwrotate/ops/${id}/close-preview`).then((r) => { if (live) setPv(r); }).catch((e) => { if (live) setErr(e.message || '닫을 때 일어나는 일을 읽지 못했습니다'); });
    return () => { live = false; };
  }, [id, tick]);
  const n = (v) => (Number.isFinite(Number(v)) && v != null && v !== '' ? Number(v).toLocaleString() : '—');
  const each = (v) => (n(v) === '—' ? '—' : `${n(v)}개`);
  // 머리줄의 '· 대상 N대' 는 수를 읽었을 때만(v3.118 2차 R3 — 읽는 중 · 읽기 실패에 '대상 —대' 로 단위만 남았다: 값이 없으면 단위를 붙이지 않는다)
  const total = pv && n(pv.total) !== '—' ? n(pv.total) : '';
  const rows = !pv ? [] : cancel ? [
    { k: 'sent', label: '서버에 보낸 변경', hint: '취소는 변경을 시작하기 전의 회차에만 열립니다', value: n(pv.sentChanges) },
    { k: 'drop', label: '거두는 예정 값', hint: '만들어 둔 새 값을 모두 지웁니다', value: n(pv.dropValues), tone: 'amber' },
    { k: 'cands', label: '지우는 기존 후보', hint: '이 회차에 넣은 후보 값', value: each(pv.candidates) },
    { k: 'survey', label: '사전 점검 결과', hint: '로그인 정보 종합에서 계속 볼 수 있습니다', value: '남김' },
  ] : [
    { k: 'changed', label: '변경 · 검증됨', hint: '원장에 현재 값으로 남습니다', value: n(pv.changed), tone: 'green' },
    { k: 'drop', label: '거두는 예정 값', hint: '아직 바꾸지 않은 서버의 새 값 — 원장 이력의 버린 예정 값으로만 남습니다', value: n(pv.dropValues), tone: 'amber' },
    { k: 'unknown', label: '결과 모름으로 남는 서버', hint: '닫은 뒤에도 사람이 확인해야 합니다', value: n(pv.unknownLeft), tone: 'red' },
    { k: 'check', label: '확인 필요로 남는 서버', hint: '변경했으나 검증 실패', value: n(pv.checkLeft), tone: 'red' },
    { k: 'cands', label: '지우는 기존 후보', hint: '이 회차에 넣은 후보 값', value: each(pv.candidates) },
  ];
  return (
    <ConfirmModal title={cancel ? '회차 취소 — 확인' : '회차 닫기 — 확인'} onClose={onClose} onConfirm={onConfirm} confirmLabel={cancel ? '회차 취소' : '회차 닫기'} ready={!!pv && !err} busy={busy} danger msg={msg}
      otp={otp} setOtp={setOtp} authEnabled={status.authEnabled}>
      <div className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>회차 <b style={{ color: 'var(--text)' }}>{op.campaign}{op.title ? ` · ${op.title}` : ''}</b>{total ? ` · 대상 ${total}대` : ''}{cancel ? ' · 아직 변경을 시작하지 않음' : ''}</div>
      {err ? (
        <>
          <div className="error-box" role="alert" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{err}</div>
          <div><button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>다시 읽기</button></div>
        </>
      ) : !pv ? <div className="muted">닫을 때 일어나는 일을 읽는 중…</div> : <KvList data-pw-close-preview="" rows={rows} />}
      {cancel ? null : <NoteBox>저장 계정 갱신은 <b style={{ color: 'var(--text)' }}>같은 작전의 회차 전체</b>에서 그 계정이 모두 검증됐을 때만 합니다.</NoteBox>}
      <NoteBox>{cancel ? '취소한 회차는 다시 열 수 없습니다.' : '닫은 회차는 다시 열 수 없습니다 — 남은 서버는 새 회차로 바꿉니다.'}</NoteBox>
    </ConfirmModal>
  );
}

/**
 * ‘미변경으로 정리’ 확인 창(v3.118 — 사용자 결정 '6번 ②' · 시안 ⑪): 서버 이름 · 상태를 보이고 ‘서버에서 직접 확인했습니다’ 를 체크한 뒤에만 실행한다.
 *   이 동작은 변경 예정 값을 버린다 — 실제로는 바뀌어 있던 서버라면 그 값을 원장의 ‘버린 예정 값’ 열람으로만 되찾을 수 있다.
 */
function ResolveConfirm({ row, labels, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  const [checked, setChecked] = useState(false);
  const facts = [row.ip, labels.kind?.[row.kind] || row.kind, row.loginAccount ? `계정 ${row.loginAccount}` : '', row.corpName].filter(Boolean);
  return (
    <ConfirmModal title="미변경으로 정리 — 확인" onClose={onClose} onConfirm={onConfirm} confirmLabel="미변경으로 정리" ready={checked} busy={busy} danger msg={msg}
      otp={otp} setOtp={setOtp} authEnabled={status.authEnabled} below="체크하기 전에는 실행 버튼이 열리지 않습니다.">
      <div data-pw-resolve="" style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 12px', background: 'var(--bg-soft)', fontSize: 13, lineHeight: 1.6, overflowWrap: 'anywhere', minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>{row.name || row.key} <StateBadge state={row.state} labels={labels.state} /></div>
        {facts.length ? <div className="muted" style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12 }}>{facts.join(' · ')}</div> : null}
        {row.reason || row.sentAt || row.doneAt ? <div className="muted" style={{ marginTop: 4 }}>{row.reason ? reasonLabel(labels.reason, row.reason) : ''}{row.sentAt || row.doneAt ? `${row.reason ? ' ' : ''}(${fmtTs(row.sentAt || row.doneAt)})` : ''}</div> : null}
        <TwinNote twin={row.twin} />
      </div>
      <div className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>정리하면: 원장의 현재 값을 그대로 두고, 이 서버의 예정 값을 버립니다. 서버가 실제로는 바뀌어 있었다면 원장과 서버가 어긋납니다.</div>
      {/* 체크 상자 — 시안 ⑪ 의 어두운 주황 상자(테두리 #78350f · 배경 #2a1e08 · 글 #fde68a) */}
      <label data-pw-resolve-check="" style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start', border: '1px solid #78350f', background: '#2a1e08', borderRadius: 10, padding: '10px 12px', minWidth: 0 }}>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} style={{ marginTop: 3 }} />
        <span style={{ color: '#fde68a', minWidth: 0, overflowWrap: 'anywhere' }}><b>서버에서 직접 확인했습니다</b><br />예전 비밀번호로 로그인되는 것을 봤습니다.</span>
      </label>
    </ConfirmModal>
  );
}

/**
 * ‘공통 계정 다시 판정’ 확인 창(v3.118 한계 12) — 닫힌 · 취소된 회차의 상자에서 연다. 작전 단위로 공통 계정 · 스캔 대역 계정을 다시 판정한다(그 작전의 회차가 전부 닫힌 뒤에만 — 서버가 거절한다).
 */
function RejudgeConfirm({ op, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  return (
    <ConfirmModal title="공통 계정 다시 판정 — 확인" onClose={onClose} onConfirm={onConfirm} confirmLabel="다시 판정" busy={busy} msg={msg} otp={otp} setOtp={setOtp} authEnabled={status.authEnabled}>
      <div className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>작전 <b style={{ color: 'var(--text)' }}>{op.campaign}</b></div>
      <div style={{ fontSize: 13, lineHeight: 1.7, overflowWrap: 'anywhere' }}>이 작전의 회차 전체를 놓고 포탈에 저장된 공통 계정을 다시 판정합니다. 그 계정을 쓰는 서버가 모두 같은 새 값으로 검증됐을 때만 저장 값을 갱신하고, 아니면 건드리지 않습니다.</div>
      <NoteBox>다시 판정은 로그인 확인이 되는 저장 계정(OS 공통 계정)만 갱신합니다. 이 작전에 아직 닫지 않은 회차가 있으면 판정하지 않습니다. 결과는 수만 보입니다(값 · 계정 이름 없음).</NoteBox>
    </ConfirmModal>
  );
}

/**
 * 고른 회차(`sel`)와 결과 문구(`notes`)는 부모(`PwRotateTool`)가 갖는다(v3.118 3차 F2 — 다른 탭을 다녀와도 남는다). 부모가 주지 않으면(단독 사용 · 시험) 이 안의 상태를 쓴다.
 */
/**
 * 새 값이 지금 값과 같아 거절된 결과(v3.118 3차 D1 — 시안 ⑫ `docs/design/admin-password-rotation/Twin.dc.html` '④ 새 값 만들기 — 지금 값과 같으면 거절' 그대로):
 *   주황 상자(테두리 #78350f · 배경 #2a1e08 · 글 #fde68a) + 표(서버 · 계정 · 이유) + 요약 줄. 판정은 서버가 준 `sameValue`(수 · 표지)로만 — 사유 문구를 파싱하지 않는다.
 *   수가 없으면(null) 단위를 붙이지 않는다. 값 · 지문은 응답에도 화면에도 없다.
 */
const PLAN_SAME_LIMIT = 50;
function PlanSameBox({ fail }) {
  const sv = fail.sameValue || {};
  const rows = fail.failures || [];
  const num = (v) => (Number.isInteger(v) && v >= 0 ? v.toLocaleString() : null);
  const servers = num(sv.servers); const values = num(sv.values); const noCur = num(sv.noCurrentServers);
  return (
    <div data-pw-plan-same="" style={{ ...boxStyle, display: 'flex', flexDirection: 'column' }}>
      <div style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>③ 새 값 만들기 — 지금 값과 같으면 거절</div>
      <div data-pw-plan-same-head="" role="alert" style={{ border: '1px solid #78350f', background: '#2a1e08', color: '#fde68a', borderRadius: 10, padding: '10px 12px', marginBottom: 10, fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere', minWidth: 0 }}>
        <b>새 값이 지금 값과 같은 서버가 있습니다 — 이 회차의 새 값을 기록하지 않았습니다.</b><br />패턴의 비밀 문구(또는 단일 값)를 바꾼 뒤 다시 만드세요.
      </div>
      {/* 표 테두리 · 둥근 모서리와 '서버' 열만 정렬은 시안의 표(.t) 그대로 */}
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden', minWidth: 0 }}>
      <STable minWidth={620} limit={PLAN_SAME_LIMIT}>
        <thead><tr><th style={{ width: '34%' }}>서버</th><th data-nosort="" style={{ width: '18%' }}>계정</th><th data-nosort="">이유</th></tr></thead>
        <tbody>
          {rows.map((f) => (
            <tr key={`${f.key}|${f.account}`}>
              <td data-sort={f.name || f.key || ''} style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{f.name || f.key || '—'}</td>
              <td style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12, overflowWrap: 'anywhere' }}>{f.account || '—'}</td>
              <td>{PLAN_SAME_ROW}</td>
            </tr>
          ))}
        </tbody>
      </STable>
      </div>
      <div className="muted" data-pw-plan-same-sum="" style={{ marginTop: 8, fontSize: 13, overflowWrap: 'anywhere' }}>
        {servers != null ? `같은 서버 ${servers}대` : values != null ? `같은 값 ${values}개(서버 수는 세지 못했습니다)` : '같은 서버 —'} · 비교하지 못한 서버 {noCur != null ? `${noCur}대` : '—'}(원장에 현재 값이 없음 — 처음 바꾸는 서버). 값 자체는 화면 · 로그 어디에도 싣지 않습니다.
      </div>
      {Number.isInteger(sv.values) && sv.values > Math.min(rows.length, PLAN_SAME_LIMIT) ? <Note>같은 값 {sv.values.toLocaleString()}개 가운데 정렬 기준 앞 {Math.min(rows.length, PLAN_SAME_LIMIT)}개만 보입니다.</Note> : null}
      {fail.uncompared > 0 ? <Note>원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 {fail.uncompared}개 있습니다.</Note> : null}
    </div>
  );
}

export default function PwRun({ status, go, openOp, onOpened, sel: selIn, setSel: setSelIn, notes: notesIn, setNotes: setNotesIn }) {
  const ops = status.ops || [];
  const own = useState('');
  const ownNotes = useState({});
  const [sel, setSel] = setSelIn ? [selIn || '', setSelIn] : own;
  // 닫기 · 취소 · 다시 판정의 결과 문구 — **회차 id 별로 여기(부모)에** 둔다(v3.118 2차 R1). 예전에는 OpPanel 안에 있어서, 줄을 누르지 않은 기본 선택 상태에서 닫으면
  //   기본 선택이 '닫히지 않은 다음 회차' 로 넘어가며 OpPanel 이 새로 만들어져 결과 문구와 닫힌 회차의 상자가 사라졌다.
  const [notes, setNotes] = setNotesIn ? [notesIn || {}, setNotesIn] : ownNotes;   // { [회차 id]: { ok, text } }
  const pin = (id) => setSel(id);           // 확인 창을 여는 순간 그 회차를 선택으로 고정한다(기본 선택이 목록 갱신으로 넘어가지 않게)
  // 응답이 왔을 때는 **선택을 바꾸지 않는다**(3차 F1 — 요청이 도는 사이 다른 회차를 고른 사람이 응답과 함께 끌려갔다). 문구는 회차 id 별 보관이라 그 회차로 돌아가면 보인다.
  const setNote = (id, note) => setNotes((p) => ({ ...p, [id]: note }));
  // 방금 만든 회차(openOp)는 목록(주기 조회)에 아직 없을 수 있다 — 그 id 만 '목록에 없어도 고른 것' 으로 둔다. 그 밖에 목록에 없는 선택(사라진 회차)은 기본 선택으로 떨어진다(4차 I1 — 없는 회차를 계속 조회하지 않게)
  const [fresh, setFresh] = useState('');
  useEffect(() => { if (openOp) { setFresh(openOp); setSel(openOp); onOpened?.(); } }, [openOp]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = pickOp(sel, ops, fresh || openOp);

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
      {cur ? <OpPanel key={cur} id={cur} status={status} closeNote={notes[cur] || null} onPin={pin} onNote={setNote} /> : null}
    </div>
  );
}

/**
 * 사유 칸 아래의 메모(시안 ⑫ — 사용자 결정 '사유 칸 아래 + 배지' · 4차 '짝 값 빼고 메모만'). 배지는 **서버가 준 칸**(`twinMemo.hint`)으로만 단다 — 메모 문구를 파싱하지 않는다:
 *   hint = 이 통로의 불일치에 서버가 '같은 서버로 보이는 다른 통로에서 이미 변경됨' 메모를 붙였다 → 파란 배지 ‘다른 통로에서 변경됨’. 상태 · 사유는 불일치 그대로다(서버가 바꾸지 않는다).
 */
function TargetMemo({ row }) {
  const hint = row.twinMemo?.hint === true;
  if (!row.detail && !hint) return null;
  // 서버 메모의 재검증 시각은 UTC 글자다 — 화면의 다른 시각(`fmtTs` · 브라우저 현지 시각)과 같은 꼴로 보인다(5차 화면 3번: 한국에서 '끝난 시각' 열과 9시간 어긋나 보였다)
  const detail = String(row.detail || '').replace(/재검증 통과 (\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z/, (m, iso) => { const ts = Date.parse(`${iso}:00Z`); return Number.isFinite(ts) ? `재검증 통과 ${fmtTs(ts)}` : m; });
  return (
    <div className="muted" data-pw-detail="" style={{ fontSize: 12, marginTop: 3 }}>
      {hint ? <><Badge tone="blue"><span data-pw-twin-hint="">다른 통로에서 변경됨</span></Badge>{' '}</> : null}{detail}
    </div>
  );
}

function OpPanel({ id, status, closeNote = null, onPin, onNote }) {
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
  const [previewTick, setPreviewTick] = useState(0);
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
  const [confirm, setConfirm] = useState(null);   // 확인 창 — { type:'close', cancel } | { type:'resolve', row } | { type:'rejudge' }
  // 닫기 · 취소 · 다시 판정의 결과 문구(`closeNote` — { ok, text })는 부모가 회차 id 별로 갖는다 — 회차가 '닫음' 이 된 뒤에도, 이 상자가 새로 만들어져도 남는다
  //   (v3.118 점검 결함 9: 동작 상자가 사라지면서 문구도 사라졌다 · 2차 R1: 기본 선택 상태에서 닫으면 다른 회차로 넘어가며 사라졌다)
  const setCloseNote = (note) => onNote?.(id, note);

  const canWave = !!op && !running && (op.status === 'idle' || op.status === 'paused') && (op.phase === 'planned' || op.phase === 'wave');
  // 승인을 기다리는 동안의 미리보기는 **요청한 범위**(approval.corps)로 묻는다 — 승인자의 화면에는 법인 한정 단추가 없고, 요청자가 고른 법인과 다른 범위의 수를 보이면 안 된다.
  const waiting = op?.approval && !op.approval.approvedAt ? op.approval : null;
  const askedAt = waiting ? waiting.requestedAt ?? 0 : null;   // 이 미리보기가 어느 승인 요청의 것인가(없으면 시작 상자의 것) — 요청이 막 생긴 순간 앞 답(‘나누지 않으면 막힘’)을 승인 상자에 보이지 않게
  const corpsKey = [...(waiting ? waiting.corps || [] : corpSel)].sort().join(',');
  useEffect(() => {
    if (!canWave) { setPreview(null); return undefined; }
    let live = true;
    fetchJson(`/admin/pwrotate/ops/${id}/wave-preview`, corpsKey ? { corps: corpsKey } : {}).then((r) => { if (live) setPreview({ ...r, askedAt }); }).catch((e) => { if (live) setPreview({ error: e.message || '다음 단계를 계산하지 못했습니다', askedAt }); });
    return () => { live = false; };
  }, [id, canWave, corpsKey, op?.updatedAt, askedAt, previewTick]);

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
  const post = (name, path, extra, okText) => { setPlanFail(null); return runPost(name, path, extra, okText); };   // 다른 동작을 시작하면 지난 '같은 값 거절' 상자를 거둔다(5차 화면 4번 — 도는 동안 숨었다 다시 나타났다)
  const runPost = (name, path, extra, okText) => act.run(name, () => postJson(`/admin/pwrotate/ops/${id}/${path}`, body(extra)), okText).then((r) => { after(); return r; });
  const pending = !!waiting;
  const singleKeys = op.cfg.method !== 'single' ? [] : op.cfg.singleScope === 'all' ? [['*', '전부']]
    : op.cfg.singleScope === 'corp' ? op.corps.map((c) => [c.corp, c.corpName])
      : [...new Set((rows || []).map((r) => r.kind))].map((k) => [k, labels.kind[k] || k]);
  const pickable = (r) => ['unreachable', 'failed', 'mismatch'].includes(r.rawState) || (r.rawState === 'pending' && ['unreachable', 'mismatch'].includes(r.state));
  const pickedKeys = [...picked];

  const doPlan = async () => {
    setPlanFail(null);
    const sec = op.cfg.method === 'compose' ? { secret } : op.cfg.method === 'derive' ? { seed: secret } : op.cfg.method === 'single' ? { single: { values: singles } } : {};
    const r = await act.run('plan', () => postJson(`/admin/pwrotate/ops/${id}/plan`, body(sec)), (x) => `서버 ${x.servers}대 · 값 ${x.values}개를 원장에 기록했습니다(길이 ${x.lengths.min}~${x.lengths.max}자).${x.skipped ? ` 같은 작전에서 이미 다 바뀐 ${x.skipped}대는 건너뜁니다.` : ''}${x.sameValue ? ` 규칙 조합의 재료(이름 끝 · 주소 끝)가 같아 다른 서버와 같은 값이 된 서버가 ${x.sameValue}대 있습니다.` : ''}${x.uncompared > 0 ? ` 원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 ${x.uncompared}개 있습니다(견주지 못한 값은 그대로 기록했습니다).` : ''}`);
    if (r && r.ok === false && r.failures) {
      setPlanFail(r);
      // 같은 값 거절은 아래 주황 상자의 첫 문장이 같은 글이다 — 맨 위 빨간 결과 문구로 한 번 더 보이지 않게 비운다
      if (r.sameValue) act.setMsg(null);
    }
    if (r?.ok) { setSecret(''); setSingles({}); }
    after();
  };
  // 확인 창에서 실행 — 성공하면 창을 닫고, 실패하면(OTP 틀림 · 409 등) 창을 연 채 사유를 보인다
  //   창을 여는 순간 이 회차를 선택으로 고정한다(R1 — 닫는 요청이 도는 사이 목록이 갱신돼도 다른 회차로 넘어가지 않는다)
  const openConfirm = (c) => { act.setMsg(null); onPin?.(id); setConfirm(c); };
  const doClose = async () => {
    const cancel = confirm?.cancel === true;
    const text = (x) => (cancel ? '회차를 취소했습니다.' : `회차를 닫았습니다${x.attentionLeft ? ` — 결과 모름 · 확인 필요 ${x.attentionLeft}대는 원장에 그대로 남습니다` : ''}.${x.unsavedLeft ? ` 비밀번호는 바뀌었지만 포탈에 저장하지 못한 서버가 ${x.unsavedLeft}대 있습니다 — 까닭을 고친 뒤 재검증을 누르면 다시 저장합니다.` : ''}${x.sharedSync?.note ? ` ${x.sharedSync.note}` : ''}`);
    const r = await post('close', 'close', cancel ? { cancel: true } : {}, text);
    // 결과는 닫힌 회차 상자의 고정 문구(closeNote)로 남는다 — 동작 문구(act.msg)는 비운다(닫힌 상자의 재검증 결과 줄에 같은 글이 두 번 보이지 않게)
    if (r?.ok) { setCloseNote({ ok: true, text: text(r) }); setConfirm(null); act.setMsg(null); }
  };
  const doRejudge = async () => {
    const count = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v).toLocaleString() : '—');
    const text = (x) => `공통 계정을 다시 판정했습니다 — 갱신 ${count(x.updated)} · 건너뜀 ${count(x.skipped)} · 실패 ${count(x.failed)}.${x.note ? ` ${x.note}` : ''}`;
    const r = await act.run('rejudge', () => postJson('/admin/pwrotate/campaigns/rejudge', body({ campaign: op.campaign })), text);
    setOtp('');
    if (r?.ok) { setCloseNote({ ok: Number(r.failed) > 0 ? false : true, text: text(r) }); setConfirm(null); act.setMsg(null); }
  };
  const doResolve = async () => {
    const r = await post('resolve', 'resolve', { key: confirm.row.key, confirmed: true }, '미변경으로 정리했습니다.');
    if (r?.ok) setConfirm(null);
  };
  const shared = sharedNotice(preview?.shared);
  const asked = pending && preview?.askedAt === askedAt ? preview : null; const askedShared = approvalNotice(asked?.shared);
  const recheck = <button type="button" className="btn" onClick={() => setPreviewTick((n) => n + 1)}>다시 확인</button>;   // 막은 까닭은 다른 화면(서버 접속 · 키볼트)에서 고친다 — 고친 뒤 여기서 다시 묻는다
  const doApprove = async () => {
    const r = await post('approve', 'approve', {}, (x) => `승인했습니다 — ${x.count}대를 시작합니다.`);
    if (r?.code === 'PW_SHARED') setPreviewTick((n) => n + 1);   // 요청 뒤 공통 계정 서버가 생겨 서버가 요청을 지웠다 — 시작 상자가 지금 상태로 열린다
  };
  const doWave = async ({ splitShared = false } = {}) => {
    const r = await act.run('wave', () => postJson(`/admin/pwrotate/ops/${id}/wave`, body({ corps: corpSel.size ? [...corpSel] : undefined, ackAttention: ack, ...(splitShared ? { splitShared: true } : {}) })),
      (x) => (x.needApproval ? `전체 단계 ${x.count}대의 승인을 요청했습니다 — 다른 설정 소유자가 승인하면 시작합니다.` : `${x.count}대를 시작했습니다.`));
    if (r && r.ok === false && r.needAck) setNeedAck(r.attention || 1); else { setNeedAck(0); setAck(false); }
    if (r?.code === 'PW_SHARED') setPreviewTick((n) => n + 1);   // 미리보기 뒤에 공통 계정이 바뀌었다 — 지금 상태로 다시 그린다
    after();
  };

  // 재검증 — 열린 회차의 ⑥ 상자와 닫힌 회차의 상자가 **같은 단추 · 같은 요청**을 쓴다(3차 F3: 닫은 뒤 문구가 '재검증으로 확인하세요' 인데 닫힌 회차에는 단추가 없었다.
  //   서버 `POST /ops/:id/verify {re:true}` 는 닫힌 회차도 받는다 — 회차 상태는 닫힌 채로 둔다). OTP 는 그 상자의 OTP 칸(본인 OTP · 동작마다 새 코드).
  const reverifyBtn = <button type="button" className="btn" data-pw-reverify="" disabled={!!act.busy || running} onClick={() => post('verify', 'verify', { re: true }, (x) => `${x.started}대를 재검증합니다.`)}>변경된 서버 재검증</button>;
  const stopBtn = running ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => act.run('stop', () => postJson(`/admin/pwrotate/ops/${id}/stop`, {}), '멈춤을 요청했습니다 — 새 묶음을 보내지 않습니다.').then(after)} style={{ borderColor: 'var(--red)', color: 'var(--red)', minHeight: 36 }}>멈춤(OTP 없이)</button> : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={error} />
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <b style={{ fontSize: 15 }}>{op.campaign}</b>{op.title ? ` · ${op.title}` : ''}
            <span className="muted" style={{ fontSize: 12 }}> · {METHOD_LABEL[op.cfg.method] || op.cfg.method}{op.cfg.method === 'single' ? ` — ${SINGLE_SCOPE_LABEL[op.cfg.singleScope] || ''}` : ''} · 후보 {op.candidates}개 · 시험 {op.cfg.pilotCount}대{op.splits ? ' · 공통 계정 서버는 비밀번호 나눔' : ''}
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
        {op.approval?.splitOnAt ? <Note><span data-pw-split-later="">승인({op.approval.approvedBy || '승인자'} · {fmtTs(op.approval.approvedAt)}) 뒤 {op.approval.splitOnBy || '요청자'} 님이 {fmtTs(op.approval.splitOnAt)} 에 공통 계정 나누기를 켰습니다 — 승인할 때는 꺼져 있었습니다.</span></Note> : null}
        {op.unsaved?.text ? <Note tone="amber"><div data-pw-unsaved="">{(op.unsaved.lines || [op.unsaved.text]).map((x) => <div key={x} style={{ marginTop: 4 }}>{x}</div>)}</div></Note> : null}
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
            {stopBtn}
          </div>
          {confirm ? null : <ActMsg msg={act.msg} />}

          {idle && !pending && planFail?.sameValue ? <PlanSameBox fail={planFail} /> : null}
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
                {/* 기준 미달(정책 실패)은 여기 · 지금 값과 같아 거절은 위의 넓은 상자(PlanSameBox — 시안 ⑫) */}
                {planFail && !planFail.sameValue ? (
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
                    {shared ? <div data-pw-shared={preview.shared.mode} style={NOTE_STACK}><Note tone={shared.tone}>{shared.text}</Note>{(shared.notes || []).map((t) => <Note key={t} tone="amber">{t}</Note>)}{shared.block && !shared.split ? recheck : null}</div> : null}
                    <div><button type="button" className="login-btn" disabled={!!act.busy || !preview.count || (needAck > 0 && !ack) || (!!shared?.block && !shared.split)} onClick={() => doWave({ splitShared: !!shared?.split })} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>
                      {shared?.split ? '나누고 ' : ''}{preview.needApproval ? '전체 단계 승인 요청' : `${waveName(preview.wave, preview.lastWave)} 시작`}</button></div>
                  </>
                )}
              </div>

              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>⑥ 검증 · 정리 · 닫기</b>
                <Note>검증은 서버에 값을 다시 보내지 않고, 새 값으로 로그인되는지만 봅니다.</Note>
                <div style={rowStyle}>
                  <button type="button" className="btn" disabled={!!act.busy} onClick={() => post('verify', 'verify', {}, (x) => `${x.started}대를 검증합니다(다시 보내지 않음).`)}>결과 모르는 서버 검증</button>
                  {reverifyBtn}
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
              <Note>{op.approval.requestedBy || '요청자'} 님이 {fmtTs(op.approval.requestedAt)} 에 요청했습니다{op.approval.count != null ? <> — 대상 <b>{op.approval.count.toLocaleString()}대</b></> : ''}. 요청한 사람은 승인할 수 없고, 대상이 바뀌면 요청이 무효가 됩니다.</Note>
              {!asked ? <Note>공통 계정으로 접속하는 서버가 있는지 확인하는 중…</Note>
                : asked.error ? <div style={NOTE_STACK}><Note tone="amber">공통 계정으로 접속하는 서버가 있는지 확인하지 못했습니다: {asked.error}</Note>{recheck}</div>
                  : askedShared ? <div data-pw-approval-shared={asked.shared.mode} style={NOTE_STACK}><Note tone={askedShared.tone}>{askedShared.text}</Note>{(askedShared.notes || []).map((t) => <Note key={t} tone="amber">{t}</Note>)}{askedShared.block ? recheck : null}</div> : null}
              <div style={rowStyle}>
                <button type="button" className="login-btn" disabled={!!act.busy || (status.authEnabled && status.me === op.approval.requestedBy) || !!askedShared?.block} onClick={doApprove} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>승인하고 시작</button>
                <button type="button" className="btn" disabled={!!act.busy} onClick={() => act.run('cancel', () => postJson(`/admin/pwrotate/ops/${id}/approval-cancel`, {}), '승인 요청을 취소했습니다.').then(after)}>요청 취소</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {closed ? (
        <div data-pw-closed="" style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>{op.status === 'cancelled' ? '취소한 회차' : '닫은 회차'}</b>
          {closeNote ? <div role="status" data-pw-close-note="" style={{ fontSize: 12.5, color: closeNote.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{closeNote.text}</div> : null}
          {/* 닫은 회차의 재검증(F3) — 취소한 회차에는 바뀐 서버가 없다. OTP 칸 · 단추 · 결과 문구는 열린 회차의 것과 한 벌 */}
          {op.status === 'done' ? (
            <>
              <Note>검증은 서버에 값을 다시 보내지 않고, 새 값으로 로그인되는지만 봅니다. 닫은 회차도 변경된 서버를 재검증할 수 있습니다 — 회차는 닫힌 채로 둡니다.</Note>
              <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
                <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(동작마다 새 코드)" />
                {reverifyBtn}
                {stopBtn}
              </div>
              {confirm ? null : <ActMsg msg={act.msg} />}
            </>
          ) : null}
          {/* 저장처가 있는 종류(서버가 준 `sharedStore`)의 회차에서만 다시 판정을 연다(2차 R4 — ESXi 회차는 저장하는 곳이 없어 눌러도 늘 거절이었다) · 안내는 실제 조건대로(R5).
              다시 판정으로 **실제 갱신될 수 있는** 종류(서버가 준 `sharedRejudge`)일 때만 단추(3차 F5 — iDRAC 회차는 다시 판정이 저장처를 늘 건너뛴다). 종류 이름을 여기 박지 않는다. */}
          {op.sharedStore && op.sharedRejudge ? (
            <>
              <Note>포탈에 저장된 공통 계정은 회차를 닫을 때 <b>같은 작전의 회차 전체</b>를 놓고 판정합니다 — 그 계정을 쓰는 서버가 모두 검증됐을 때만 갱신하고, 닫는 회차가 직접 검증한 서버가 하나는 있는 계정만 봅니다. 닫은 뒤에 같은 작전의 다른 서버가 검증됐다면, 그 작전의 회차를 모두 닫은 뒤 다시 판정할 수 있습니다(다시 판정은 ‘닫는 회차가 직접 검증’ 조건 없이 작전 전체를 봅니다). 다시 판정은 로그인 확인이 되는 저장 계정(OS 공통 계정)만 갱신합니다 — 그 밖의 저장처는 회차를 닫을 때만 갱신합니다.</Note>
              <div style={rowStyle}>
                <button type="button" className="btn" disabled={!!act.busy || running} onClick={() => openConfirm({ type: 'rejudge' })}>공통 계정 다시 판정…</button>
              </div>
            </>
          ) : op.sharedStore ? <Note><span data-pw-rejudge-none="">이 종류의 공통 계정은 회차를 닫을 때만 갱신합니다 — 닫은 뒤의 다시 판정으로는 갱신되지 않습니다.</span></Note>
            : <Note>이 종류의 회차는 포탈에 저장된 공통 계정이 없어 다시 판정할 것이 없습니다.</Note>}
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
                    <td data-sort={r.name || ''} style={NAME_CELL}>{r.name}{r.pilot ? <span className="muted"> · 시험</span> : null}<TwinNote twin={r.twin} /></td>
                    <td>{r.ip || '—'}</td>
                    <td>{r.corpName}</td>
                    <td>{labels.kind[r.kind] || r.kind}</td>
                    <td><StateBadge state={r.state} labels={labels.state} /></td>
                    <td style={{ minWidth: 200, maxWidth: 320, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.reason ? reasonLabel(labels.reason, r.reason) : <span className="muted">—</span>}<TargetMemo row={r} /></td>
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
      {confirm?.type === 'rejudge' ? <RejudgeConfirm op={op} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={() => setConfirm(null)} onConfirm={doRejudge} /> : null}
      {confirm?.type === 'close' ? <CloseConfirm id={id} op={op} cancel={confirm.cancel} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={() => setConfirm(null)} onConfirm={doClose} /> : null}
      {confirm?.type === 'resolve' ? <ResolveConfirm row={confirm.row} labels={labels} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={() => setConfirm(null)} onConfirm={doResolve} /> : null}
    </div>
  );
}
