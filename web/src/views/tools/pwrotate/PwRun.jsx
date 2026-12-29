/** 진행 — 회차 목록 · 단계 진행(사전 점검 → 새 값 → 시험 변경 → 단계 확대 → 검증 · 닫기) · 서버별 상태(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, usePolling } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { ALT_HELP, ALT_LABEL, CLOSE_STORE, METHOD_LABEL, MOVED_TEXT, PLAN_SAME_ROW, REJUDGE_NONE, SINGLE_SCOPE_LABEL, ackNeed, ackSeen, ackText, altTone, approvalNotice, approvalView, attentionHelp, attentionOf, closedNow, closedText, execLabel, fmtTs, heldView, holdOp, leftOf, localizeStamps, nextHint, noApproverText, opList, opSteps, outsideDone, passedText, pickOp, planDone, preMisfit, precheckLeft, reasonLabel, rowWhy, recheckLeft, sentText, sharedNotice, toPrecheck, verifyLeft, verifyLock, verifyRest, verifyWhen, waveName, windowWait } from './pwText.js';
import { ActMsg, Badge, ConfirmModal, Kpi, KvList, NAME_CELL, NOTE_STACK, Note, NoteBox, OTP_NEED, OtpField, ReadFail, SecretInput, StaleNote, StateBadge, TwinNote, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';
import { SEEN, readFailText } from './pwTabsText.js';

const OP_STATUS = { idle: ['쉬는 중', 'gray'], running: ['도는 중', 'blue'], paused: ['멈춤', 'amber'], done: ['닫음', 'green'], cancelled: ['취소', 'gray'], approval: ['승인 대기', 'amber'] };
/** 회차의 상태 배지 — 도는 중이 먼저, 그다음 승인 대기(목록은 서버의 `approvalPending` · 회차 상자는 승인 요청 그 자체). */
const opBadge = (status, running, waiting) => OP_STATUS[running ? 'running' : waiting ? 'approval' : status] || [status, 'gray'];
const OTP_LABEL = 'OTP 코드(동작마다 새 코드) — 6자리를 넣으면 단추가 열립니다';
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
    { k: 'drop', label: '거두는 예정 값', hint: '아직 바꾸지 않은 서버의 새 값 — 원장 이력의 ‘버린 · 밀려난 값’ 으로만 남습니다', value: n(pv.dropValues), tone: 'amber' },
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
      {/* 첫 문장은 컨펌한 시안(Confirm.dc.html) 그대로다 — 바꾸지 말 것. 이 회차에서 실제로 하는 일은 뒤에 보탠다(5차 반증 H-5). */}
      {cancel ? null : <NoteBox>저장 계정 갱신은 <b style={{ color: 'var(--text)' }}>같은 작전의 회차 전체</b>에서 그 계정이 모두 검증됐을 때만 합니다.{CLOSE_STORE[pv?.store] ? ` ${CLOSE_STORE[pv.store]}` : ''}</NoteBox>}
      <NoteBox>{cancel ? '취소한 회차는 다시 열 수 없습니다.' : '닫은 회차는 다시 열 수 없습니다 — 남은 서버는 새 회차로 바꿉니다.'}</NoteBox>
    </ConfirmModal>
  );
}

/** 사람이 ‘미변경’ 으로 정리할 수 있는 상태(서버 `resolveUnchanged` 와 같다). */
const RESOLVABLE = ['sent', 'check', 'verify-pending', 'reverted'];
/**
 * ‘미변경으로 정리’ 확인 창(v3.118 — 사용자 결정 '6번 ②' · 시안 ⑪): 서버 이름 · 상태를 보이고 ‘서버에서 직접 확인했습니다’ 를 체크한 뒤에만 실행한다.
 *   이 동작은 변경 예정 값을 버린다 — 실제로는 바뀌어 있던 서버라면 그 값을 원장의 ‘버린 · 밀려난 값’ 열람으로만 되찾을 수 있다.
 */
function ResolveConfirm({ row, labels, status, otp, setOtp, busy, msg, onClose, onConfirm }) {
  const [seen, setSeen] = useState(false);
  const gone = !RESOLVABLE.includes(row.rawState);   // 창을 연 사이 결과가 나왔다(검증이 통과함 · 다른 사람이 정리함) — 눌러도 거절될 뿐이라 체크를 거둔다
  const checked = seen && !gone;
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
      {gone ? <div className="error-box" data-pw-resolve-gone="">창을 연 사이 이 서버의 상태가 달라졌습니다 — 위의 지금 상태에서는 정리할 것이 없습니다. 창을 닫으세요.</div> : null}
      <div className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>정리하면: 원장의 현재 값을 그대로 두고, 이 서버의 예정 값을 버립니다. 서버가 실제로는 바뀌어 있었다면 원장과 서버가 어긋납니다.</div>
      {/* 체크 상자 — 시안 ⑪ 의 어두운 주황 상자(테두리 #78350f · 배경 #2a1e08 · 글 #fde68a) */}
      <label data-pw-resolve-check="" style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start', border: '1px solid #78350f', background: '#2a1e08', borderRadius: 10, padding: '10px 12px', minWidth: 0 }}>
        <input type="checkbox" checked={checked} disabled={gone} onChange={(e) => setSeen(e.target.checked)} style={{ marginTop: 3 }} />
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
      {sv.locked === true ? <Note tone="amber"><span data-pw-plan-same-locked="">이 회차에는 같은 비밀 문구(또는 단일 값)로 먼저 만든 새 값이 있어 여기서는 바꿀 수 없습니다. 먼저 만든 서버를 끝내고 회차를 닫은 뒤, 이 서버들을 새 회차에 넣어 다른 문구로 만드세요.</span></Note> : null}
      {fail.uncompared > 0 ? <Note>원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 {fail.uncompared}개 있습니다.</Note> : null}
    </div>
  );
}

export default function PwRun({ status, go, reread, openOp, onOpened, sel: selIn, setSel: setSelIn, notes: notesIn, setNotes: setNotesIn }) {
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
  // 사람이 줄을 고르면 '다른 회차를 보이고 있습니다'(moved) 는 지난 일이다 — 남겨 두면 나중에 스스로 고른 그 회차에 다시 붙는다
  const choose = (id) => { setNotes((p) => (Object.values(p).some((n) => n?.top === 'moved') ? Object.fromEntries(Object.entries(p).filter(([, n]) => n?.top !== 'moved')) : p)); setSel(id); };
  // 방금 만든 회차(openOp)는 목록(주기 조회)에 아직 없을 수 있다 — 그 id 만 '목록에 없어도 고른 것' 으로 둔다. 그 밖에 목록에 없는 선택(사라진 회차)은 기본 선택으로 떨어진다(4차 I1 — 없는 회차를 계속 조회하지 않게)
  //   진행 탭을 다시 열 때 이미 골라 둔 회차(다른 탭을 다녀옴 · 주소로 열음)도 같다(v3.141 — 만든 직후 다른 탭을 다녀오면 목록이 갱신되기 전이라 다른 회차가 대신 보였다). 정말 없는 회차면 상자가 그렇게 말하고 조회를 멈춘다.
  const [fresh, setFresh] = useState(selIn || '');
  const [order, setOrder] = useState(null);   // 회차 목록의 지금 차례(제목을 눌러 정렬한 뒤) — 표가 알려 준다
  useEffect(() => { if (openOp) { setFresh(openOp); setSel(openOp); onOpened?.(); } }, [openOp]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = pickOp(sel, ops, fresh || openOp);
  // 처음 보인 회차를 **곧바로 고른 것으로 굳힌다**(v3.141 F-2 — 재현: 줄을 누르지 않고 보던 회차가 다른 사람이 회차를 만들자 말없이 그 회차로 바뀌었고, 같은 자리의 단추가 남의 회차 서버를 바꿨다).
  //   이 뒤로 상자가 다른 회차로 바뀌는 길은 사람이 고르는 것(줄 · 주소 · 새 회차 만들기)과, 고른 회차가 목록에서 사라진 때뿐이다 — 뒤의 경우는 그 사실을 상자 위에 적는다.
  useEffect(() => {
    const h = openOp ? null : holdOp(sel, cur);   // 여는 중인 회차가 있으면 위 효과가 고른다
    if (!h) return;
    setSel((p) => ((p || '') === sel ? h.sel : p));   // 그 사이 사람이 다른 줄을 눌렀으면 그 선택이 먼저다
    if (h.moved) setNote(h.sel, { ok: false, text: MOVED_TEXT, top: 'moved' });
  }, [sel, cur, openOp]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!ops.length && !cur) {
    return (
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 700 }}>아직 만든 회차가 없습니다</div>
        <Note>회차는 ‘무엇을(종류 · 범위) · 어떤 기존 값 후보로 · 어떤 방식의 새 값으로’ 바꿀지 정한 한 묶음입니다. 만든 뒤 사전 점검(읽기 전용) → 새 값 만들기 → 시험 변경 → 단계 확대 순서로 진행합니다.</Note>
        <div><button type="button" className="login-btn" onClick={() => go('new')} style={{ minHeight: 38 }}>새 회차 만들기</button></div>
      </div>
    );
  }
  const list = opList(ops, order);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>회차 {ops.length}개</div>
          <button type="button" className="btn" onClick={() => go('new')}>새 회차</button>
        </div>
        <STable minWidth={760} onOrder={setOrder}>
          <thead><tr><th>작전 · 회차</th><th>종류</th><th>상태</th><th>단계</th><th>변경됨</th><th title={attentionHelp(status)}>확인 필요</th><th>대기</th><th>만든 사람</th><th>만든 시각</th></tr></thead>
          <tbody>
            {list.rows.map((o) => { const [name, tone] = opBadge(o.status, o.running, o.approvalPending === true); return (
              <tr key={o.id} data-rowid={o.id} onClick={() => choose(o.id)} style={{ cursor: 'pointer', display: list.hide.has(o.id) ? 'none' : undefined, background: o.id === cur ? 'var(--panel-2)' : undefined }}>
                <td style={{ overflowWrap: 'anywhere' }}><b>{o.campaign}</b>{o.title ? ` · ${o.title}` : ''}{o.scope === 'folder' ? <span className="muted"> · 폴더</span> : null}</td>
                <td>{status.labels.kind[o.kind] || (o.kind === 'os' ? '서버 OS' : o.kind)}</td>
                <td><Badge tone={tone}>{name}</Badge></td>
                <td>{waveName(o.wave, o.lastWave ?? 99)}</td>
                <td data-sort={o.summary.by.changed}>{o.summary.by.changed} / {o.summary.total}</td>
                <td data-sort={attentionOf(o.summary)} style={{ color: attentionOf(o.summary) ? 'var(--red)' : undefined }}>{attentionOf(o.summary)}{o.summary.by.mismatch ? <span className="muted"> · 불일치 {o.summary.by.mismatch}</span> : null}</td>
                <td data-sort={o.summary.by.pending}>{o.summary.by.pending}</td>
                <td>{o.createdBy || '—'}</td>
                <td data-sort={o.createdAt}>{fmtTs(o.createdAt)}</td>
              </tr>
            ); })}
          </tbody>
        </STable>
        {list.note ? <Note>{list.note}</Note> : null}
      </div>
      {cur ? <OpPanel key={cur} id={cur} status={status} closeNote={notes[cur] || null} onPin={pin} onNote={setNote} reread={reread} /> : null}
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
  // 서버 메모의 재검증 시각(통과 · 확인하지 못함)은 UTC 글자다 — 화면의 다른 시각(`fmtTs` · 브라우저 현지 시각)과 같은 꼴로 보인다(5차 화면 3번: 한국에서 '끝난 시각' 열과 9시간 어긋나 보였다)
  const detail = localizeStamps(row.detail);
  return (
    <div className="muted" data-pw-detail="" style={{ fontSize: 12, marginTop: 3 }}>
      {hint ? <><Badge tone="blue"><span data-pw-twin-hint="">다른 통로에서 변경됨</span></Badge>{' '}</> : null}{detail}
    </div>
  );
}

function OpPanel({ id, status, closeNote: note = null, onPin, onNote, reread }) {
  const topNote = note?.top ? note : null;            // 회차 상자 위의 한 줄(만든 직후의 결과 · 회차가 옮겨졌다는 말) — 다음 동작을 시작하면 거둔다
  //   처음 나타날 때 한 번 보이는 자리로(v3.141 2차 실측: 새 회차 폼의 맨 아래 단추에서 만들면 이 줄이 화면보다 1,338px · 400px 화면은 3,399px 위에 있었다). 다른 회차를 보고 돌아왔을 때는 옮기지 않는다
  useEffect(() => { if (topNote && !topNote.shown) onNote?.(id, { ...topNote, shown: true }); }, [topNote]);   // eslint-disable-line react-hooks/exhaustive-deps
  const closeNote = note && !note.top ? note : null;   // 닫힌 회차 상자의 결과 문구
  const [gone, setGone] = useState(false);             // 없는 회차(404) — 주소로 열면 목록에 없는 회차도 조회하므로, 없다고 확인되면 주기 조회를 멈춘다(4차 I1)
  const [tick, setTick] = useState(0);                 // 동작 뒤 · ‘목록 새로고침’ — 회차 · 서버별 목록 · 다음 단계를 곧바로 다시 읽는다
  const { data, error } = usePolling(gone ? null : `/admin/pwrotate/ops/${id}`, tick ? { again: tick } : {}, 4000);
  // 물음이 바뀌어 다시 읽는 동안에는 앞의 값을 그대로 보인다 — 비우면 열어 둔 확인 창 · 고른 법인 · 적던 글자가 사라진다
  const kept = useRef(null); if (data?.op) kept.current = data.op;
  const op = data?.op || kept.current;
  const loaded = useRef(false); if (op) loaded.current = true;
  const labels = status.labels;
  const [rows, setRows] = useState(null);
  const [rowsMark, setRowsMark] = useState(null);   // 그 목록을 청할 때 이미 받아 둔 표지(아래 lookAt) — 목록은 늘 이 표지보다 나중에 읽은 것이다
  const [rowsBad, setRowsBad] = useState(null);   // 목록 읽기의 마지막 오류 — 객체 그대로 둔다(상태 번호로 무슨 오류인지 가린다)
  const rowsErr = rowsBad ? rowsBad.message || '목록을 읽지 못했습니다' : '';
  const reqSeq = useRef(0);
  const running = !!op?.running;
  // 쉬는 동안의 상태 요약 — 4초 폴링이 '도는 중' 을 한 번도 못 본 채 끝난 실행(몇 대짜리 시험) · 다시 대기로 · 정리 뒤에도 목록을 다시 읽게 한다(v3.93 점검 ⑤-3 재현: 표가 '진행 중' 으로 남았다).
  //   점검한 수 · 회차의 갱신 시각도 본다(v3.141 F-17 재현: 3대 점검이 폴링 사이에 끝나면 상태별 수가 그대로라 표가 '점검 안 함' 으로 남았다).
  //   도는 동안은 빈 글자로 고정한다(2만 줄 목록을 4초마다 읽지 않는다).
  const doneSig = running ? '' : JSON.stringify([op?.summary?.by || {}, op?.prechecked, op?.updatedAt]);

  const [otp, setOtp] = useState('');
  const act = useAct();
  const halt = useAct();                         // 멈춤만의 진행 상태 · 결과(2차 E-16 재현: 시작의 답이 늦는 동안 회차는 이미 도는데 멈춤이 까닭 없이 잠겨 있었다) — 두 결과는 서로를 지우지 않는다
  const [answer, setAnswer] = useState(null);     // 다음 단계 미리보기의 마지막 답 { …, reqAt } — reqAt 은 어느 승인 요청에 대한 답인가(없으면 시작 상자의 것). 화면은 아래 preview 만 본다
  const [previewTick, setPreviewTick] = useState(0);   // ‘다시 확인’ · 동작 뒤 — 다음 단계만 다시 계산한다
  const [corpSel, setCorpSel] = useState(() => new Set());
  const [asked, setAsked] = useState(null);      // 서버가 시작을 거절하며 준 확인 필요 수 { n, unknown, trip, at } — at 은 그때의 표지(없는 서버면 요약의 수). 달라지면 버린다
  const [ackFor, setAckFor] = useState(null);    // '살펴봤다' 고 표시한 것 { key: 그때의 askKey, blind: 목록을 읽지 못한 채 표시했는가 } — 그것에만 유효하다(달라지면 다시 묻는다)
  const [secret, setSecret] = useState('');
  const [singles, setSingles] = useState({});
  const [planFail, setPlanFail] = useState(null);
  const [stateSel, setStateSel] = useState('');
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [confirm, setConfirm] = useState(null);   // 확인 창 — { type:'close', cancel } | { type:'resolve', row } | { type:'rejudge' }
  // 닫기 · 취소 · 다시 판정의 결과 문구(`closeNote` — { ok, text } · 닫기는 그 답(`closed`)도)는 부모가 회차 id 별로 갖는다 — 회차가 '닫음' 이 된 뒤에도, 이 상자가 새로 만들어져도 남는다
  //   (v3.118 점검 결함 9: 동작 상자가 사라지면서 문구도 사라졌다 · 2차 R1: 기본 선택 상태에서 닫으면 다른 회차로 넘어가며 사라졌다)
  const setCloseNote = (note) => onNote?.(id, note);
  // 다음 동작을 시작하면 위 한 줄을 거둔다 · 닫은 뒤의 검증 · 정리도 지난 닫기 문구('N대는 그대로 남습니다')를 거둔다 — 그 수가 이제 달라진다
  useEffect(() => { if (act.busy) halt.setMsg(null); if (act.busy && note && (topNote || ['verify', 'resolve'].includes(act.busy))) setCloseNote(null); }, [act.busy]);   // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = approvalView(op);            // 승인을 기다리는 요청 — 있으면 단계 상자 대신 승인 상자를 보인다
  const pending = !!waiting && !waiting.expired;   // 시한이 지난 요청은 막지 않는다(요청한 사람이 다시 시작을 누를 수 있어야 한다)
  // 이 미리보기가 어느 승인 요청의 것인가(없으면 시작 상자의 것) — 요청이 생기거나 바뀌거나 끝난 순간 앞 답(‘나누지 않으면 막힘’ · 앞 요청의 ‘승인할 수 없는 까닭’)을 지금 상자에 보이지 않게, 다른 요청의 답은 없는 것으로 본다
  const reqAt = pending ? waiting.at ?? 0 : null;
  const preview = answer?.reqAt === reqAt ? answer : null;
  const ap = approvalView(op, preview?.approvalGap);
  // 위 목록이 이 상자와 **다른 상태를 말하면** 목록을 한 번 다시 읽는다 — 목록은 15초, 이 상자는 4초마다라 그 사이 ‘닫음’ 과 ‘쉬는 중’ 이 함께 보였다(2차 E-21). 도는 동안 움직이는 숫자로는 읽지 않는다
  const [badge, badgeTone] = op ? opBadge(op.status, running, pending) : ['', ''];
  const inList = (status.ops || []).find((o) => o.id === id);   // 방금 만든 회차는 아직 없을 수 있다(견줄 것이 없다)
  const listed = inList ? opBadge(inList.status, inList.running, inList.approvalPending === true)[0] : '';
  useEffect(() => { if (badge && listed && badge !== listed) reread?.(); }, [badge, listed]);   // eslint-disable-line react-hooks/exhaustive-deps

  // 내가 낸 승인 요청의 결과 줄(‘… 승인을 요청했습니다 — 승인하면 시작합니다’)은 그 요청이 끝나면 거둔다(v3.141 2차 재현: 승인돼 다 바뀐 뒤에도, 취소돼 아무도 승인할 수 없는데도 남아 있었다).
  //   요청할 때 보던 회차가 아닌데(갱신 시각이 달라졌다) 기다리는 요청이 없으면 끝난 것이다 — 승인 · 실행이 조회 사이에 다 지나가도 안다. 다른 동작을 시작하면 그 줄은 이미 없다
  //   승인할 수 없게 된 요청(gap)도 거둔다 — ‘이 요청으로는 시작할 수 없습니다’ 아래에 ‘승인하면 시작합니다’ 가 함께 남았다(4차 반증)
  const askedAt = useRef(null);
  useEffect(() => {
    if (act.busy) { askedAt.current = null; return; }
    if (askedAt.current == null || !op || !(ap?.gap || (!pending && op.updatedAt !== askedAt.current))) return;
    askedAt.current = null; act.setMsg(null);
  }, [act.busy, pending, op?.updatedAt, ap?.gap]);   // eslint-disable-line react-hooks/exhaustive-deps

  const canWave = !!op && !running && (op.status === 'idle' || op.status === 'paused') && (op.phase === 'planned' || op.phase === 'wave');
  // 법인은 JSON 배열 글자로 싣는다(2차 E-5 재현: 쉼표로 이으면 쉼표 든 법인 번호가 둘로 갈려 0대, 법인 미지정('')은 사라져 전 법인이 됐다). 승인을 기다리는 동안에는 **요청한 범위**로 계산한다 — 승인하는 사람의 화면에는 법인 한정 단추가 없고, 요청한 사람이 고른 법인과 다른 범위의 수를 보이면 안 된다
  const corps = pending ? waiting.corpIds : [...corpSel].sort();
  const corpsKey = corps.length ? JSON.stringify(corps) : '';
  // 허용 시간을 쓰는 회차는 창이 열리고 닫힐 수 있는 때(windowWait)마다 다시 계산한다 — 창이 열리면 스스로 풀리고 닫히면 스스로 잠긴다. 주기 조회에 기대지 않는다: 달라진 것이 없으면(304)
  //   화면이 다시 그려지지 않아, 창이 열린 뒤에도 잠긴 채 남았다(2차 재현 — 400px 화면). 숨은 탭은 쉬고, 다시 보이면 곧바로 계산한다
  const hours = canWave && op.settings?.windows?.length > 0 ? JSON.stringify(op.settings.windows) : '';
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (!hours) return undefined;
    const next = () => { if (!document.hidden) setBeat((n) => n + 1); };
    const t = setTimeout(next, windowWait(JSON.parse(hours)) + 500);
    document.addEventListener('visibilitychange', next);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', next); };
  }, [hours, beat]);
  useEffect(() => {
    if (!canWave) { setAnswer(null); return undefined; }
    let live = true;
    fetchJson(`/admin/pwrotate/ops/${id}/wave-preview`, corpsKey ? { corps: corpsKey } : {}).then((r) => { if (live) setAnswer({ ...r, reqAt }); }).catch((e) => { if (live) setAnswer({ error: e.message || '다음 단계를 계산하지 못했습니다', reqAt }); });
    return () => { live = false; };
  }, [id, canWave, corpsKey, reqAt, previewTick, beat, hours, doneSig, op?.waiting?.ready]);   // 서버별 목록과 같은 신호(doneSig)로 — 다시 대기로 돌린 뒤에도 '다음 단계 0대' 가 남았고(v3.141 F-10), 다른 사람이 서버를 정리하면 확인할 것(ackDigest)도 달라진다 · 동작 뒤에도(previewTick — 아래 after)
  const lookAt = (canWave && answer?.count > 0 && answer.ackDigest) || '';   // 시작하기 전에 확인할 것의 표지(없거나 시작할 서버가 없으면 빈 글자) — 이 줄과 아래 줄은 받은 답(answer)을 본다: 승인 요청이 생기거나 끝날 때마다 무거운 목록을 한 번 더 읽지 않게
  const wait = canWave && !answer;              // 다음 단계의 첫 답을 기다리는 중(회차를 열 때 · 실행이 끝났을 때) — 목록은 그 답을 받고 나서 읽는다(먼저 읽으면 표지를 알고 나서 또 읽어야 한다)
  // 서버별 목록은 무겁다(최대 2만 줄) — 회차를 열 때 · 실행이 끝났을 때 · 동작 뒤 · 버튼 · 확인할 것이 달라졌을 때만 읽는다. 도는 동안은 요약(위 4초 폴링)만 움직인다.
  //   표지가 달라지면 그 답을 받은 **뒤에** 다시 읽는다: '살펴봤다' 는 표시는 그 표지보다 나중에 읽은 목록을 본 것이어야 한다. 나란히 읽기만 하면 목록은 바뀌기 전 · 표지는 바뀐 뒤의 것이 되어, 화면에 없는 서버까지 살펴본 것으로 넘어간다(재현).
  useEffect(() => {
    if (wait) return;
    const my = ++reqSeq.current;
    fetchJson(`/admin/pwrotate/ops/${id}/targets`).then((r) => { if (my === reqSeq.current) { setRows(r.rows || []); setRowsMark(lookAt); setRowsBad(null); } })
      .catch((e) => { if (my !== reqSeq.current) return; setRowsBad(e); if (e?.status === 404 && !loaded.current) setGone(true); });
  }, [id, running, tick, doneSig, lookAt, wait]);

  const facets = useMemo(() => facetState({
    rows: (rows || []).filter((r) => !stateSel || r.state === stateSel).map((r) => ({ ...r, datacenterId: r.corpName })), dcSel, typeSel, query: q,
    dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, labels.kind[r.kind], labels.state[r.state], reasonLabel(labels.reason, r.reason), r.loginAccount, r.detail, r.twin?.name],
  }), [rows, stateSel, dcSel, typeSel, q, labels]);

  if ((error || gone) && !op) return <ErrorBox message={error || rowsErr} />;
  if (!op) return <div className="card muted">회차를 읽는 중…</div>;

  const s = op.summary;
  const closed = op.status === 'done' || op.status === 'cancelled';
  const idle = !running && !closed;
  const body = (extra = {}) => ({ otp, ...extra });
  // 동작 뒤 — 회차 · 서버별 목록 · 다음 단계를 다시 읽는다(시작이 '화면에서 본 단계와 다르다' 로, 승인이 공통 계정 때문에 막히면 다시 계산한 것을 보인다). `same` = 다음 단계는 그대로다: 승인이 **까닭만으로** 거절됐을 때(OTP 틀림 …) — 요청도 답도 달라지지 않았다(요청을 지운 거절에는 `code` 가 있고, 회차가 달라졌으면 위의 doneSig 가 다시 묻는다)
  const after = (r, same = false) => { setOtp(''); setTick((n) => n + 1); if (!same) setPreviewTick((n) => n + 1); if (r && r.ok !== false) reread?.(); };
  const refresh = () => { setTick((n) => n + 1); setPreviewTick((n) => n + 1); };
  const post = (name, path, extra, okText) => { setPlanFail(null); return runPost(name, path, extra, okText); };   // 다른 동작을 시작하면 지난 '같은 값 거절' 상자를 거둔다(5차 화면 4번 — 도는 동안 숨었다 다시 나타났다)
  const runPost = (name, path, extra, okText) => act.run(name, () => postJson(`/admin/pwrotate/ops/${id}/${path}`, body(extra)), okText).then((r) => { after(r, name === 'approve' && r?.ok === false && !!r.reason && !r.code); if (r?.ok && r.started === 0) act.setMsg((m) => m && { ...m, ok: false }); return r; });   // 한 대도 보내지 못했으면 성공(초록)으로 보이지 않게(YC-9)
  const mine = !!ap && !!status.me && String(status.me).toLowerCase() === ap.by.toLowerCase();   // 서버와 같은 비교(대소문자 무시) — 인증이 꺼진 포탈은 모두 같은 이름이라 늘 요청한 사람이다
  const singleKeys = op.cfg.method !== 'single' ? [] : op.cfg.singleScope === 'all' ? [['*', '전부']]
    : op.cfg.singleScope === 'corp' ? op.corps.map((c) => [c.corp, c.corpName])
      : [...new Set((rows || []).map((r) => r.kind))].map((k) => [k, labels.kind[k] || k]);
  // 고른 서버 — 동작마다 받는 상태가 다르다: 변경 단계에서 걸린 서버는 '다시 대기로', 점검 단계에서 걸렸거나 점검하지 않은 서버(아직 대기)는 '다시 점검'.
  //   단추의 대수는 **그 동작이 받는 서버**만 센다(v3.141 F-15 재현: 고른 7대 가운데 1대만 되돌려졌는데 말이 없었다). 지금 목록에서 다시 고르므로, 그 사이 상태가 바뀐 서버가 보이지 않는 채로 남지 않는다.
  const canRetry = (r) => ['unreachable', 'failed', 'mismatch'].includes(r.rawState) || (r.rawState === 'excluded' && r.preState === 'pending');   // 뒤의 것 = 점검은 통과했는데 변경할 때의 점검에서 제외된 서버(서버의 다시 대기와 같은 조건)
  const pickable = (r) => canRetry(r) || (r.rawState === 'pending' && ['unreachable', 'mismatch', 'excluded'].includes(r.state));   // 점검에서 제외된 서버도(까닭을 고친 뒤 · 다른 회차가 정리된 뒤 그 서버만 다시 점검한다)
  const pickedRows = (rows || []).filter((r) => picked.has(r.key));
  const retryKeys = pickedRows.filter(canRetry).map((r) => r.key);
  const checkKeys = pickedRows.filter(toPrecheck).map((r) => r.key);

  // 남은 서버 — 닫은 뒤에도 사람이 봐야 하는 상태(서버 `CLOSE_LEFT_STATES` 와 같은 넷). 그 가운데 검증으로 다시 볼 수 있는 수는 서버가 준다(verifyLeft)
  const cnt = (...ks) => ks.reduce((n, k) => n + (Number(s.by[k]) || 0), 0);
  const left = leftOf(s);
  const closing = closeNote?.closed ? closedNow(closeNote.closed, { left, unsaved: op.unsaved }) : closeNote && { tone: closeNote.ok ? 'green' : 'red', text: closeNote.text };   // 닫은 뒤의 결과 줄 — 다른 관리자가 그 사이 재검증 · 정리했으면 그 뒤의 수다
  const vl = verifyLeft(op);
  const canVerify = vl.ready > 0 || vl.waiting > 0 || vl.moving > 0;
  // 단계를 넘기기 전에 살펴봤는지 물을 서버 — 1대라도 있으면 처음부터 묻는다(v3.141 F-18: 예전에는 거절된 뒤에야 물어 OTP 를 하나 버렸다). 수는 서버가 세는 것과 같다(ackNeed) · 서버가 다른 수로 되물으면 그 수로.
  //   물을지 · 무엇을 확인하는지는 서버의 표지(`ackDigest` — 확인할 서버들과 상태 · 차단기 사유 · 없으면 빈 글자)가 정하고, 화면의 수는 문구에만 쓴다. 표지가 없는 칸(옛 서버)이면 화면의 수로 묻는다.
  const mark = preview?.ackDigest;
  const late = rowsMark !== lookAt;             // 보이는 목록이 지금 표지보다 먼저 읽은 것이다(그 뒤의 목록이 아직 오지 않았거나 읽지 못했다)
  const unread = late && !rowsErr;              // 읽는 중 — 살펴볼 것이 없으니 표시할 수도 없다(재현: 표지가 먼저 온 사이에 옛 목록을 보고 한 표시가 새 표지로 나갔다)
  const nowRows = late ? null : rows;           // 옛 목록으로 세지 않는다 — 그동안에는 회차 전체의 넓은 수로 묻는다(끝내 읽지 못한 것이면 막지 않는다)
  const need = asked && asked.at === (mark ?? s.attention) ? asked : ackNeed(mark === '' ? null : op, nowRows, status.attention);
  const staged = need === asked || Array.isArray(nowRows);   // 어느 단계의 수인지 아는가(서버별 목록을 못 읽었으면 회차 전체의 넓은 수다)
  const ask = !!preview?.count && (need.n > 0 || !!need.trip || !!mark);
  const out = heldView(preview, { approval: pending || preview?.needApproval === true, act: pending ? '승인' : '시작' });   // 지금 보내지 않을 서버 — 허용 시간 밖(2차 E-10 재현: 시작 전에는 말이 없고, 2대만 바꾸고도 ‘4대를 시작했습니다’ 였다) · 보낼 곳이 없음(6차)
  // 무엇을 보고 표시했는가 — 서버의 표지다. 달라지면 새로 묻고, 그대로면(목록을 다시 읽는 동안에도) 표시가 남는다. 표지가 없는 칸(옛 서버)이면 화면에 보인 수 · 차단기 · 서버들로 대신한다
  const askKey = mark ?? JSON.stringify([need.n, need.trip, op.cfg?.trip?.at, ackSeen(op, nowRows, status.attention)]);
  const acked = ask && ackFor?.key === askKey && (late || !ackFor.blind);   // 목록을 읽지 못한 채 한 표시는 목록이 오면 다시 묻는다
  // 단추를 잠그는 까닭 — 첫 번째 것을 title 로 보인다. OTP 는 마지막에 본다(다른 까닭이 있으면 OTP 를 넣어도 열리지 않는다). 보낼 수 없는 요청을 보내면 그 자리에서 OTP 실패로 센다(다섯 번이면 잠김).
  const otpLock = otpReady(otp, status.authEnabled) ? '' : OTP_NEED;
  const runLock = running ? '이 회차가 도는 중입니다' : '';
  const keyLock = status.key?.ok === false ? '암호화 키가 준비되지 않아 새 값을 만들거나 단계를 시작할 수 없습니다(맨 위 안내)' : '';
  const setLock = status.settingsError ? '설정 파일을 읽지 못해 사전 점검 · 변경을 시작할 수 없습니다(맨 위 안내)' : '';   // 그동안 서버가 시작하지 않는 셋(사전 점검 · 단계 · 승인) — 새 값 만들기 · 검증은 받는다
  const haltLock = halt.busy ? '멈춤을 요청하는 중입니다' : '';   // 답을 받기 전에 새로 시작하면, 늦게 닿은 멈춤이 그 실행을 세운다
  const lock = (...why) => { const r = why.find(Boolean) || haltLock || otpLock; return { disabled: !!act.busy || !!r, title: r || undefined }; };
  // 0대라고 이미 아는 동작 — 수를 받지 못했으면(옛 서버) 잠그지 않는다(모름은 0 이 아니다). 점검할 서버는 서버와 같은 조건으로 센다(precheckLeft)
  const noCheck = precheckLeft(op, rows) === 0 ? '점검할 서버가 없습니다' : '';
  const noPlan = op.waiting?.plan === 0 ? '새 값을 만들 서버가 없습니다(사전 점검을 통과했고 아직 새 값이 없는 서버만 만듭니다)' : '';
  const noApprover = closed ? '' : noApproverText(op, status);
  const rare = [['running', '진행 중'], ['skipped', '건너뜀'], ['other', '상태 모름']].filter(([k]) => op.corps.some((c) => c.summary.by[k] > 0));   // 법인별 표에서 있을 때만 생기는 열

  const doPlan = async () => {
    setPlanFail(null);
    const sec = op.cfg.method === 'compose' ? { secret } : op.cfg.method === 'derive' ? { seed: secret } : op.cfg.method === 'single' ? { single: { values: singles } } : {};
    const r = await act.run('plan', () => postJson(`/admin/pwrotate/ops/${id}/plan`, body(sec)), (x) => planDone(x).text);
    if (r && r.ok === false && r.failures) {
      setPlanFail(r);
      // 같은 값 거절은 아래 주황 상자의 첫 문장이 같은 글이다 — 맨 위 빨간 결과 문구로 한 번 더 보이지 않게 비운다
      if (r.sameValue) act.setMsg(null);
    }
    if (r?.ok) { setSecret(''); setSingles({}); const done = planDone(r); if (!done.ok) act.setMsg(done); }   // 하나도 만들지 못했으면 성공(초록)으로 보이지 않게
    after(r);
  };
  // 확인 창에서 실행 — 성공하면 창을 닫고, 실패하면(OTP 틀림 · 409 등) 창을 연 채 사유를 보인다
  //   창을 여는 순간 이 회차를 선택으로 고정한다(R1 — 닫는 요청이 도는 사이 목록이 갱신돼도 다른 회차로 넘어가지 않는다)
  const openConfirm = (c) => { act.setMsg(null); onPin?.(id); setConfirm(c); };
  //   창을 닫으면 그 창에서 난 결과(OTP 틀림 등)도 거둔다(v3.141 — 닫은 뒤 아래 상자에 남아, 무엇에 대한 실패인지 알 수 없었다). 도는 요청의 결과는 나중에 오면 그대로 보인다.
  const closeConfirm = () => { act.setMsg(null); setConfirm(null); };
  const doClose = async () => {
    const cancel = confirm?.cancel === true;
    const text = (x) => closedText(x, { cancel, canVerify });
    const r = await post('close', 'close', cancel ? { cancel: true } : {}, text);
    // 결과는 닫힌 회차 상자의 고정 문구(closeNote)로 남는다 — 동작 문구(act.msg)는 비운다(닫힌 상자의 재검증 결과 줄에 같은 글이 두 번 보이지 않게)
    //   공용 값을 갱신하지 못했으면(쓰기 실패 · 못 읽어 보지 못함) 할 일이 남았다 — 초록으로 보이지 않는다(다시 판정의 결과와 같은 규칙)
    if (r?.ok) { const closed = { r, cancel, canVerify }; const { tone } = closedNow(closed); setCloseNote({ ok: tone !== 'red', text: text(r), closed }); setConfirm(null); act.setMsg(null); }   // 화면에는 보일 때의 수로 말한다(`closing`)
  };
  const doRejudge = async () => {
    const count = (v) => (Number.isFinite(Number(v)) && v != null ? Number(v).toLocaleString() : '—');
    const text = (x) => `공통 계정을 다시 판정했습니다${x.note ? `. ${x.note}` : ` — 갱신 ${count(x.updated)} · 건너뜀 ${count(x.skipped)} · 실패 ${count(x.failed)}.`}`;   // 문장(note)이 저장처마다의 수를 이미 말한다 — 같은 수를 두 번 적지 않는다
    const r = await act.run('rejudge', () => postJson('/admin/pwrotate/campaigns/rejudge', body({ campaign: op.campaign })), text);
    setOtp('');
    // 회차에 남은 ‘갱신하지 못했습니다’ 메모가 방금 걷혔을 수 있다 — 곧바로 다시 읽는다
    if (r?.ok) { setTick((n) => n + 1); setCloseNote({ ok: !(Number(r.failed) > 0 || r.reasons?.['registry-unreadable'] > 0), text: text(r) }); setConfirm(null); act.setMsg(null); }
  };
  const doResolve = async () => {
    const r = await post('resolve', 'resolve', { key: confirm.row.key, confirmed: true }, '미변경으로 정리했습니다.');
    if (r?.ok) setConfirm(null);
  };
  // 공통 계정으로 붙는 서버의 안내(v3.130 — 서버 `runner.waveShared` 의 답): 시작하는 사람의 말 · 승인하는 사람의 말
  const shared = sharedNotice(preview?.shared);
  const askedShared = pending ? approvalNotice(preview?.shared) : null;
  const recheck = <button type="button" className="btn" onClick={() => setPreviewTick((n) => n + 1)}>다시 확인</button>;   // 막은 까닭은 다른 화면(서버 접속 · 키볼트)에서 고친다 — 고친 뒤 여기서 다시 묻는다
  // 보낼 수 없는 서버의 줄 — 까닭(담당 엣지 · 엣지의 판)은 다른 화면에서 고치거나 1~2분 뒤 저절로 풀린다. 미리보기는 주기로 묻지 않으므로 다시 묻는 단추를 함께 둔다
  const heldNote = out.held ? <div data-pw-held="" style={NOTE_STACK}><Note tone="amber">{out.held}</Note>{recheck}</div> : null;
  const doWave = async ({ splitShared = false } = {}) => {
    const r = await act.run('wave', () => postJson(`/admin/pwrotate/ops/${id}/wave`, body({ corps: corpSel.size ? [...corpSel] : undefined, ackAttention: acked, ackDigest: acked ? mark : undefined, seen: { wave: preview.wave, count: preview.count }, ...(splitShared ? { splitShared: true } : {}) })),
      (x) => (x.needApproval ? `${waveName(x.wave, op.lastWave, op.settings.waves)} ${x.count}대의 승인을 요청했습니다 — 다른 설정 소유자가 승인하면 시작합니다.` : `${x.count}대를 시작했습니다.${outsideDone(x)}`));
    if (r?.ok) { setAsked(null); setAckFor(null); if (r.needApproval) askedAt.current = op.updatedAt; }
    else if (r?.needAck) {   // 새 표지로 갈아 끼우면 앞의 표시는 저절로 풀린다. 그 밖의 실패(OTP 틀림 등)는 표시를 그대로 둔다
      setAsked({ n: r.attention ?? 1, unknown: r.unknown ?? need.unknown, trip: r.trip || '', at: r.ackDigest ?? s.attention }); setAnswer((p) => p && { ...p, ackDigest: r.ackDigest });
    }
    after(r);
  };
  // 다시 대기로 — 성공했을 때만 고른 것을 비운다(F-15: OTP 가 틀려도 지워져 처음부터 다시 골라야 했다). 넣지 않은 서버가 있으면 그 수를 말한다(수를 주지 않는 서버면 보낸 수와 견준다)
  const doRetry = async () => {
    const sent = retryKeys.length;
    const r = await post('retry', 'retry', { keys: retryKeys }, (x) => {
      const held = Number.isInteger(x.held) && x.held > 0 ? x.held : 0;   // 다른 열린 회차가 잡고 있어 못 되돌린 서버 — 서버의 skipped 에 함께 들어 있어도 두 번 말하지 않는다
      const rest = sent - x.reset - held; const over = Number.isInteger(x.skipped) ? Math.min(x.skipped, rest) : rest;
      return `${x.reset}대를 다시 대기로 돌렸습니다.${x.recheck > 0 ? ` ${x.recheck < x.reset ? `그 가운데 ${x.recheck.toLocaleString()}대는 ` : ''}② 사전 점검부터 다시 합니다.` : ''}${x.renew > 0 ? ` 서버의 비밀번호 정책이 거절한 새 값 ${x.renew}개는 거뒀습니다 — ③ 에서 새로 만드세요.` : ''}${held ? ` 고른 서버 가운데 ${held.toLocaleString()}대는 다른 열린 회차가 잡고 있어 되돌리지 못했습니다(서버별 사유에 적어 두었습니다).` : ''}${over > 0 ? ` 고른 서버 가운데 ${over}대는 지금 상태로는 되돌릴 수 없어 돌리지 않았습니다.` : ''}`;
    });
    if (r?.ok) setPicked(new Set());
  };

  // 재검증 — 열린 회차의 ⑥ 상자와 닫힌 회차의 상자가 **같은 단추 · 같은 요청**을 쓴다(3차 F3: 닫은 뒤 문구가 '재검증으로 확인하세요' 인데 닫힌 회차에는 단추가 없었다.
  //   서버 `POST /ops/:id/verify {re:true}` 는 닫힌 회차도 받는다 — 회차 상태는 닫힌 채로 둔다). OTP 는 그 상자의 OTP 칸(본인 OTP · 동작마다 새 코드).
  const reverifyBtn = <button type="button" className="btn" data-pw-reverify="" {...lock(runLock, !recheckLeft(op) && '재검증할 서버가 없습니다')} onClick={() => post('verify', 'verify', { re: true }, (x) => `${sentText(x, '를 재검증합니다')}${verifyRest(x, '나머지 ')}`)}>변경된 서버 재검증</button>;
  // 결과 모르는 서버 검증 — 이것도 한 벌(v3.141 F-4: 닫은 회차에 결과 모름 · 확인 필요 서버가 남으면 화면에 길이 없었다. 서버는 닫힌 회차의 검증 · 미변경 정리를 이미 받는다)
  const verifyBtn = <button type="button" className="btn" data-pw-verify="" {...lock(runLock, !vl.ready && verifyLock(vl))} onClick={() => post('verify', 'verify', {}, (x) => `${sentText(x, '를 검증합니다(다시 보내지 않음)')}${verifyRest(x, '나머지 ')}`)}>결과 모르는 서버 검증</button>;
  // 멈춤 — 다른 동작의 답을 기다리는 동안에도 누를 수 있다. OTP 를 쓰지 않으므로 적어 둔 코드를 지우지 않는다
  const doStop = async () => {
    act.setMsg(null);   // 끝난 지난 동작의 문구를 거둔다(기다리는 중인 동작의 결과는 답이 온 뒤에 적힌다 — 지우지 않는다)
    const r = await halt.run('stop', () => postJson(`/admin/pwrotate/ops/${id}/stop`, {}), (x) => (x.stopped === false ? '돌고 있지 않아 멈출 것이 없었습니다.' : '멈춤을 요청했습니다 — 새 묶음을 보내지 않습니다.'));
    refresh();
    if (r && r.ok !== false) reread?.();
  };
  const stopBtn = running ? <button type="button" className="btn" disabled={!!halt.busy} title={haltLock || undefined} onClick={doStop} style={{ borderColor: 'var(--red)', color: 'var(--red)', minHeight: 36 }}>멈춤(OTP 없이)</button> : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={error} />
      {topNote ? <div role={topNote.top === 'moved' ? 'alert' : 'status'} data-pw-top-note="" ref={topNote.shown ? undefined : SEEN.ref} style={{ ...SEEN.style, fontSize: 12.5, color: topNote.ok ? 'var(--green)' : topNote.top === 'moved' ? 'var(--amber)' : 'var(--red)', overflowWrap: 'anywhere' }}>{topNote.text}</div> : null}
      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <b style={{ fontSize: 15 }}>{op.campaign}</b>{op.title ? ` · ${op.title}` : ''}
            <span className="muted" style={{ fontSize: 12 }}> · {METHOD_LABEL[op.cfg.method] || op.cfg.method}{op.cfg.method === 'single' ? ` — ${SINGLE_SCOPE_LABEL[op.cfg.singleScope] || ''}` : ''} · 후보 {op.candidates}개 · 시험 {op.cfg.pilotCount}대{op.splits ? ' · 공통 계정 서버는 비밀번호 나눔' : ''}
              {op.cfg.scope?.folder ? ` · 폴더 ${op.cfg.scope.folder.path}` : ''}</span>
          </div>
          <Badge tone={badgeTone}>{badge}</Badge>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0' }}>
          {opSteps(op).map((st) => (
            <span key={st.k} style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, border: `1px solid ${st.on ? 'var(--accent)' : 'var(--border)'}`, color: st.done ? 'var(--green)' : st.on ? 'var(--text)' : 'var(--text-faint)', fontWeight: st.on ? 700 : 500, whiteSpace: 'nowrap' }}>
              {st.done ? '✓ ' : ''}{st.label}
            </span>
          ))}
        </div>
        <Note>{nextHint(op, { need, misfit: preMisfit(rows), staged, held: preview, gap: preview?.approvalGap, noKey: !!keyLock, noSet: !!setLock, lost: !!preview?.error, shared: preview?.shared, alone: preview?.needApproval === true && !!noApprover })} 지금 단계: <b>{stageText(op)}</b></Note>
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
            <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label={OTP_LABEL} />
            {stopBtn}
          </div>
          {confirm ? null : <><ActMsg msg={act.msg} /><ActMsg msg={halt.msg} /></>}

          {idle && !pending && planFail?.sameValue ? <PlanSameBox fail={planFail} /> : null}
          {idle && !pending ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>② 사전 점검</b>
                <Note>후보를 순서대로 넣어 로그인되는지, root(관리자)가 될 수 있는지만 읽습니다. 아무것도 바꾸지 않습니다. 점검한 서버 {op.prechecked} / {s.total}대.</Note>
                <div style={rowStyle}>
                  <button type="button" className="login-btn" {...lock(setLock, noCheck)} onClick={() => post('precheck', 'precheck', {}, (x) => sentText(x, '의 사전 점검을 시작했습니다'))} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>점검 안 한 서버 점검</button>
                  {checkKeys.length ? <button type="button" className="btn" {...lock(setLock)} onClick={() => post('precheck', 'precheck', { keys: checkKeys }, (x) => sentText(x, '의 사전 점검을 시작했습니다'))}>고른 {checkKeys.length}대만</button> : null}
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
                <div><button type="button" className="login-btn" {...lock(keyLock, op.phase === 'created' && '사전 점검을 먼저 돌리세요', noPlan)} onClick={doPlan} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>새 값 만들기</button></div>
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
                {!canWave ? <Note>새 값을 만든 뒤에 시작할 수 있습니다.</Note> : !preview ? <Note>다음 단계를 계산하는 중…</Note> : preview.error ? <div className="error-box"><div>{preview.error}</div><div>‘목록 새로고침’ 을 누르면 다시 계산합니다.</div></div> : (
                  <>
                    {/* 넣을 서버가 없으면 ‘다음: … — 0대’ 가 아니라 무엇이 들어가는지를 말한다(다른 법인에 멈춘 서버가 있으면 아래 줄이 말한다) */}
                    {preview.count ? (
                      <Note>
                        다음: <b>{waveName(preview.wave, preview.lastWave, op.settings.waves)}</b> — <b>{preview.count}대</b>{preview.resume ? '(멈췄던 단계 이어서)' : ''}.
                        {preview.wave === 0 ? ' 지정한 대수만 바꾸고 새 값으로 로그인까지 확인한 뒤 멈춥니다.' : ' 묶음마다 검증하고, 실패가 몰리면 차단기가 멈춥니다.'}
                      </Note>
                    ) : preview.elsewhere > 0 ? null : <Note>{corpSel.size ? '고른 법인에는 지금' : '지금'} 넣을 서버가 없습니다 — 사전 점검을 통과했고 새 값이 있는 대기 서버만 들어갑니다.</Note>}
                    {op.corps.length > 1 ? (
                      <div style={rowStyle}>
                        <span className="muted" style={{ fontSize: 12 }}>법인 한정:</span>
                        {op.corps.map((c) => (
                          <button key={c.corp} type="button" className={`tab${corpSel.has(c.corp) ? ' active' : ''}`} onClick={() => setCorpSel((p) => toggleIn(p, c.corp))} style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                            {c.corpName} {preview.byCorp?.[c.corp] ? `(${preview.byCorp[c.corp]})` : ''}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {out.text ? <Note tone="amber"><span data-pw-outside="">{out.text}</span></Note> : null}
                    {heldNote}
                    {preview.passed?.length ? <Note tone="amber"><span data-pw-passed="">{passedText(preview.passed, preview.none === true)}</span></Note> : null}
                    {/* 고르지 않은 법인에 멈춰 있는 서버 — 이어 하기면 그대로 두고, 고른 법인의 다음 단계로 가면 시작할 때 대기로 돌아간다(v3.141 — 한 법인의 엣지가 죽어도 나머지 법인은 넘어간다) */}
                    {preview.elsewhere > 0 ? (
                      <Note tone={preview.resume ? undefined : 'amber'}><span data-pw-elsewhere="">{preview.resume ? `고르지 않은 법인에 멈춘 서버 ${preview.elsewhere.toLocaleString()}대는 이번에 건드리지 않습니다.`
                        : preview.count ? `다른 법인에 멈춰 있던 서버 ${preview.elsewhere.toLocaleString()}대는 시작할 때 대기로 돌립니다 — 그 법인을 고르면 다시 들어갑니다.`
                          : `고른 법인에는 넣을 서버가 없습니다 — 다른 법인에 멈춘 서버가 ${preview.elsewhere.toLocaleString()}대 있습니다. 그 법인을 고르거나 법인 고르기를 풀면 이어 갑니다.`}</span></Note>
                    ) : null}
                    {preview.behind > 0 && !out.lock ? <Note>단계는 법인마다 따로 나아갑니다 — 이번에는 {preview.passed?.length ? '지금 보낼 수 있는 법인 가운데 ' : ''}가장 뒤처진 단계의 법인만 넣고, 더 앞선 법인 {preview.behind}곳은 다음 시작에서 이어 갑니다.</Note> : null}
                    {preview.needApproval ? <Note tone="amber">이 단계는 2인 승인이 필요합니다 — 시작을 누르면 승인 요청이 만들어지고, 다른 설정 소유자가 승인해야 돕니다.{preview.approvalWhy ? ` ${preview.approvalWhy}` : ''}</Note> : null}
                    {ask && ackFor && !acked ? <Note tone="amber"><span data-pw-ack-moved="">확인할 내용이 바뀌었습니다. 다시 살펴보세요.</span></Note> : null}
                    {ask ? (
                      <label data-pw-ack="" title={unread ? '서버별 목록을 읽는 중입니다 — 목록이 오면 표시할 수 있습니다' : undefined} style={{ fontSize: 12.5, color: 'var(--amber)', display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                        <input type="checkbox" checked={acked} disabled={unread} onChange={(e) => setAckFor(e.target.checked ? { key: askKey, blind: late } : null)} />
                        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{ackText(need, preview.resume, staged)}</span>
                      </label>
                    ) : null}
                    {shared ? <div data-pw-shared={preview.shared.mode} style={NOTE_STACK}><Note tone={shared.tone}>{shared.text}</Note>{(shared.notes || []).map((t) => <Note key={t} tone="amber">{t}</Note>)}{shared.block && !shared.split ? recheck : null}</div> : null}
                    <div><button type="button" className="login-btn" {...lock(keyLock, setLock, !preview.count && '이 단계에 넣을 서버가 없습니다', shared?.block && !shared.split && shared.text, out.lock, ask && !acked && '살펴봤다는 칸에 먼저 표시하세요')} onClick={() => doWave({ splitShared: !!shared?.split })} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>
                      {`${shared?.split ? '나누고 ' : ''}${waveName(preview.wave, preview.lastWave)} ${preview.needApproval ? '승인 요청' : '시작'}`}</button></div>
                  </>
                )}
                {noApprover ? <Note tone="amber"><span data-pw-no-approver="">{noApprover}</span></Note> : null}
              </div>

              <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>⑥ 검증 · 정리 · 닫기</b>
                <Note>검증은 서버에 값을 다시 보내지 않고, 새 값으로 로그인되는지만 봅니다.{verifyRest(vl, '결과 모름 · 확인 필요 서버 가운데 ')}</Note>
                <div style={rowStyle}>
                  {verifyBtn}
                  {reverifyBtn}
                  <button type="button" className="btn" {...lock(!retryKeys.length && '변경 단계에서 닿지 못함 · 변경 거절 · 후보 불일치 · 제외로 끝난 서버를 표에서 고르세요(점검에서 걸린 서버는 ② 에서 다시 점검합니다)')} onClick={doRetry}>고른 {retryKeys.length}대 다시 대기로</button>
                </div>
                <div style={rowStyle}>
                  <button type="button" className="btn" disabled={!!act.busy} onClick={() => openConfirm({ type: 'close', cancel: false })}>회차 닫기…</button>
                  {op.wave < 0 ? <button type="button" className="btn" disabled={!!act.busy} onClick={() => openConfirm({ type: 'close', cancel: true })}>회차 취소…</button> : null}
                </div>
              </div>
            </div>
          ) : null}

          {ap ? (
            <div data-pw-approval="" style={{ ...boxStyle, borderColor: 'var(--amber)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <b>{ap.stage ? `${ap.stage} ` : ''}{ap.expired ? '승인 요청(시한 지남)' : '승인 대기'}</b>
              {/* 승인할 사람이 무엇을 승인하는지(v3.141 C2 · F-9 — 예전에는 단계와 요청한 사람만 보였다). 서버가 주지 않은 칸은 적지 않는다 */}
              {ap.count != null && !ap.expired ? <div style={{ fontSize: 13, lineHeight: 1.6, overflowWrap: 'anywhere' }}>이 승인으로 서버 <b>{ap.count.toLocaleString()}대</b>의 비밀번호를 바꿉니다.{ap.corps ? <span className="muted"> 법인별 — {ap.corps}</span> : null}</div> : null}
              {ap.why && !ap.expired ? <Note>{ap.why}</Note> : null}
              {ap.gap ? <Note tone="red"><span data-pw-approval-gap="">{ap.gap}</span></Note> : ap.attention && !ap.expired ? <Note tone={ap.warn ? 'amber' : undefined}>{ap.attention}</Note> : null}
              {pending && out.text ? <Note tone="amber"><span data-pw-outside="">{out.text}</span></Note> : null}
              {pending ? heldNote : null}
              {ap.expired ? <Note tone="red">시한이 지났습니다 — 요청한 사람이 다시 시작을 눌러야 합니다.</Note> : null}
              <Note>{ap.by || '요청자'} 님이 {fmtTs(ap.at)} 에 요청했습니다{ap.count != null ? <> — 대상 <b>{ap.count.toLocaleString()}대</b></> : ''}{ap.until && !ap.expired ? `${ap.count != null ? ' · ' : ' — '}${fmtTs(ap.until)} 까지 승인할 수 있습니다` : ''}. 요청한 사람은 승인할 수 없고, 대상이 바뀌면 요청이 무효가 됩니다.{mine && !ap.expired && !noApprover ? ' 승인할 사람에게 이 화면의 주소를 보내면 이 회차가 바로 열립니다.' : ''}</Note>
              {/* 공통 계정(v3.130) — 지금의 답이 이 요청의 것일 때만 말한다. 확인하지 못했으면 그렇게 말하고 막지 않는다(서버가 다시 판정한다) · 시한이 지난 요청이면 위의 단계 상자가 말한다 */}
              {!pending || !canWave ? null : !preview ? <Note>공통 계정으로 접속하는 서버가 있는지 확인하는 중…</Note>
                : preview.error ? <div style={NOTE_STACK}><Note tone="amber">공통 계정으로 접속하는 서버가 있는지 확인하지 못했습니다: {preview.error}</Note>{recheck}</div>
                  : askedShared ? <div data-pw-approval-shared={preview.shared.mode} style={NOTE_STACK}><Note tone={askedShared.tone}>{askedShared.text}</Note>{(askedShared.notes || []).map((t) => <Note key={t} tone="amber">{t}</Note>)}{askedShared.block ? recheck : null}</div> : null}
              {noApprover && !ap.expired && mine ? <Note tone="amber"><span data-pw-no-approver="">{noApprover}</span></Note> : null}
              <div style={rowStyle}>
                <button type="button" className="login-btn" {...lock(runLock, ap.expired && '시한이 지났습니다', mine && '요청한 사람은 승인할 수 없습니다', ap.gap, askedShared?.block && askedShared.text, keyLock, setLock, pending && out.lock)} onClick={() => post('approve', 'approve', { digest: ap.digest }, (x) => `승인했습니다 — ${x.count}대를 시작합니다.${outsideDone(x)}`)} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}>승인하고 시작</button>
                <button type="button" className="btn" disabled={!!act.busy} onClick={() => act.run('cancel', () => postJson(`/admin/pwrotate/ops/${id}/approval-cancel`, { digest: ap.digest }), '승인 요청을 취소했습니다.').then(after)}>요청 취소</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {closed ? (
        <div data-pw-closed="" style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>{op.status === 'cancelled' ? '취소한 회차' : '닫은 회차'}</b>
          {closing ? <div role="status" data-pw-close-note={closing.tone} style={{ fontSize: 12.5, color: `var(--${closing.tone})`, overflowWrap: 'anywhere' }}>{closing.text}</div> : null}
          {/* 닫은 회차의 재검증(F3) — 취소한 회차에는 바뀐 서버가 없다. OTP 칸 · 단추 · 결과 문구는 열린 회차의 것과 한 벌 */}
          {op.status === 'done' ? (
            <>
              <Note>검증은 서버에 값을 다시 보내지 않고, 새 값으로 로그인되는지만 봅니다. 닫은 회차도 변경된 서버를 재검증할 수 있습니다 — 회차는 닫힌 채로 둡니다.{status.authEnabled ? ' OTP 6자리를 넣으면 단추가 열립니다.' : ''}</Note>
              {/* 닫은 뒤에 남은 서버의 길(v3.141 F-4) — 이미 있는 단추 둘을 남은 서버가 있을 때만 이 상자에서도 쓴다 */}
              {left ? <Note tone="amber"><span data-pw-closed-left="">결과 모름 · 확인 필요 서버 {left.toLocaleString()}대가 남아 있습니다 — {vl.ready ? `‘결과 모르는 서버 검증’ 으로 새 값이 들어갔는지 다시 보${vl.moving ? `세요.${verifyRest(vl)} 그래도 남으면 ` : '거나, '}` : canVerify ? `${verifyWhen(vl)} ‘결과 모르는 서버 검증’ 으로 다시 볼 수 있습니다. ${vl.moving ? '그래도 남으면 ' : '그 전이라도 '}` : ''}서버에서 직접 확인한 뒤 표의 ‘미변경으로…’ 로 정리하세요.</span></Note> : null}
              <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
                <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(동작마다 새 코드)" />
                {canVerify ? verifyBtn : null}
                {reverifyBtn}
                {stopBtn}
              </div>
              {confirm ? null : <><ActMsg msg={act.msg} /><ActMsg msg={halt.msg} /></>}
            </>
          ) : null}
          {/* 저장처가 있는 종류(서버가 준 `sharedStore`)의 회차에서만 다시 판정을 연다(2차 R4 — ESXi 회차는 저장하는 곳이 없어 눌러도 늘 거절이었다) · 안내는 실제 조건대로(R5).
              다시 판정으로 **실제 갱신될 수 있는** 종류 · 방식(서버가 준 `sharedRejudge`)일 때만 단추(3차 F5 — iDRAC 회차는 다시 판정이 저장처를 늘 건너뛴다 · 5차 H-10 — 서버마다 다른 값을 쓴 작전은 누르면 늘 0 이었다). 종류 · 방식 이름을 여기 박지 않는다(까닭은 `rejudgeNo`). */}
          {op.sharedStore && op.sharedRejudge ? (
            <>
              <Note>포탈에 저장된 공통 계정은 회차를 닫을 때 <b>같은 작전의 회차 전체</b>를 놓고 판정합니다 — 그 계정을 쓰는 서버가 모두 검증됐을 때만 갱신하고, 닫는 회차가 직접 검증한 서버가 하나는 있는 계정만 봅니다. 닫은 뒤에 같은 작전의 다른 서버가 검증됐다면, 그 작전의 회차를 모두 닫은 뒤 다시 판정할 수 있습니다(다시 판정은 ‘닫는 회차가 직접 검증’ 조건 없이 작전 전체를 봅니다). 다시 판정은 로그인 확인이 되는 저장 계정(OS 공통 계정)만 갱신합니다 — 그 밖의 저장처는 회차를 닫을 때만 갱신합니다.</Note>
              <div style={rowStyle}>
                <button type="button" className="btn" disabled={!!act.busy || running} title={runLock || undefined} onClick={() => openConfirm({ type: 'rejudge' })}>공통 계정 다시 판정…</button>
              </div>
            </>
          ) : op.sharedStore ? <Note><span data-pw-rejudge-none="">{REJUDGE_NONE[op.rejudgeNo] || '이 종류의 공통 계정은 회차를 닫을 때만 갱신합니다 — 닫은 뒤의 다시 판정으로는 갱신되지 않습니다.'}</span></Note>
            : <Note>이 종류의 회차는 포탈에 저장된 공통 계정이 없어 다시 판정할 것이 없습니다.</Note>}
        </div>
      ) : null}

      {/* 열을 더하면 전체가 된다 — 한 서버가 두 열에 들지 않는다(2차 E-8). 도는 중 · 건너뜀 · 모르는 상태는 있을 때만 열이 생기고, 늘 있는 열의 자리(정렬 기준)를 밀지 않게 맨 뒤에 둔다 */}
      {op.corps.length > 1 ? (
        <div style={boxStyle}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>법인별 진행</div>
          <STable minWidth={640}>
            <thead><tr><th>법인</th><th>전체</th><th>변경됨</th><th>대기</th><th title={attentionHelp(status)}>확인 필요</th><th>닿지 못함</th><th>후보 불일치</th><th>제외</th>{rare.map(([k, name]) => <th key={k}>{name}</th>)}</tr></thead>
            <tbody>
              {op.corps.map((c) => (
                <tr key={c.corp}><td>{c.corpName}</td><td>{c.summary.total}</td><td style={{ color: 'var(--green)' }}>{c.summary.by.changed}</td><td>{c.summary.by.pending}</td>
                  <td style={{ color: attentionOf(c.summary) ? 'var(--red)' : undefined }}>{attentionOf(c.summary)}</td><td>{c.summary.by.unreachable}</td><td>{c.summary.by.mismatch}</td><td>{c.summary.by.excluded}</td>{rare.map(([k]) => <td key={k}>{c.summary.by[k]}</td>)}</tr>
              ))}
            </tbody>
          </STable>
        </div>
      ) : null}

      <div style={boxStyle}>
        <div style={{ ...rowStyle, justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>서버별 상태{stateSel ? ` — ${labels.state[stateSel] || stateSel}` : ''}</div>
          <button type="button" className="btn" onClick={refresh}>목록 새로고침</button>
        </div>
        {/* 위에 적어 둔 값(회차 비밀 문구 · OTP · 고른 법인)이 있을 수 있다 — 페이지를 스스로 새로 고치는 안내 카드가 되지 않는 글로 보인다(2차 재현: 포탈이 살아나자 적던 글자가 사라졌다) */}
        {rowsErr && rows == null ? <ReadFail message={readFailText('서버별 목록을 읽지 못했습니다.', rowsBad)} onRetry={() => { setRowsBad(null); setTick((n) => n + 1); }} /> : rows == null ? <div className="muted">읽는 중…</div> : (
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
                    <td>{!closed && (pickable(r) || (r.rawState === 'pending' && !r.prechecked)) ? <input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={() => setPicked((p) => toggleIn(p, r.key))} /> : null}</td>
                    <td data-sort={r.name || ''} style={NAME_CELL}>{r.name}{r.pilot ? <span className="muted"> · 시험</span> : null}<TwinNote twin={r.twin} /></td>
                    <td>{r.ip || '—'}</td>
                    <td>{r.corpName}</td>
                    <td>{labels.kind[r.kind] || r.kind}</td>
                    <td><StateBadge state={r.state} labels={labels.state} /></td>
                    <td style={{ minWidth: 200, maxWidth: 320, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.reason ? rowWhy(labels.reason, r.reason, r.state === 'pending') : <span className="muted">—</span>}<TargetMemo row={r} /></td>
                    <td>{r.loginAccount ? `${r.loginAccount}${r.escalation ? ` → ${labels.escalation[r.escalation] || r.escalation}` : ''}` : '—'}</td>
                    <td style={{ overflowWrap: 'anywhere' }}>{(r.accounts || []).map((a) => (typeof a === 'string' ? a : `${a.account}: ${labels.state[a.state] || a.state || '대기'}${a.reason && labels.reason?.[a.reason] ? `(${labels.reason[a.reason]})` : ''}`)).join(' · ') || '—'}</td>
                    <td data-sort={r.wave}>{waveName(r.wave, op.lastWave)}</td>
                    <td data-sort={r.alt || ''}>{r.alt ? <Badge tone={altTone(r.alt)}>{ALT_LABEL[r.alt] || r.alt}</Badge> : '—'}</td>
                    <td>{execLabel(r.exec)}</td>
                    <td data-sort={r.doneAt ?? ''}>{fmtTs(r.doneAt)}</td>
                    <td>{!running && op.status !== 'cancelled' && RESOLVABLE.includes(r.rawState)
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
      {/* 창마다 key — 공용 창은 초점을 가두지 않아 창을 연 채 키보드로 뒤의 다른 줄을 열 수 있다. 같은 창을 다시 쓰면 앞 서버에 한 확인(체크)이 뒤 서버의 창에 남았다(2차 재현) */}
      {confirm?.type === 'rejudge' ? <RejudgeConfirm op={op} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={closeConfirm} onConfirm={doRejudge} /> : null}
      {confirm?.type === 'close' ? <CloseConfirm key={confirm.cancel ? 'cancel' : 'close'} id={id} op={op} cancel={confirm.cancel} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={closeConfirm} onConfirm={doClose} /> : null}
      {confirm?.type === 'resolve' ? <ResolveConfirm key={confirm.row.key} row={(rows || []).find((r) => r.key === confirm.row.key) || confirm.row} labels={labels} status={status} otp={otp} setOtp={setOtp} busy={!!act.busy} msg={act.msg} onClose={closeConfirm} onConfirm={doResolve} /> : null}
    </div>
  );
}
