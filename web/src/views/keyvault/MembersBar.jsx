/**
 * keyvault/MembersBar.jsx — ‘고른 대상 N대’ 줄(시안 2판 ② 대상 표 아래): 구분 바꾸기 · 접속 시험 · 기본 계정 승인. 무엇을 할 수 있나 · 시험의 차례는 targetView.js.
 *
 *  · 접속 시험은 한 대씩 차례로 · 계정마다 한 번. 함께 쓰는 계정이 한 대에서 거부되면 그 계정의 나머지는 보내지 않는다(계정 잠금 방지). 화면을 떠나면 남은 것은 보내지 않고, 이미 보낸 것의 결과는 위 알림으로 말한다.
 *  · 구분 바꾸기 · 승인은 POST /members 하나다(승인 = 지금 구분 그대로 approve). 서버가 먼저 확인할 한 대를 되물으면 고르게 하고 한 번 더 보낸다. TargetPanel 도 여기의 MembersForm · 시험 줄을 쓴다.
 *  · 보낸 뒤 다른 칸을 골라 이 폼이 사라졌으면 답은 위 알림으로만 말한다(accountForm.settle — 고르기를 비우거나 새 폼을 닫지 않는다). 그 사이 바뀐 대상(moved)은 폼 안에서 말하고, 사람이 ‘다시 읽기’ 를 누르게 한다 — 스스로 다시 읽으면 까닭이 함께 사라진다.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { postJson } from '../../api.js';
import Select from '../../components/Select.jsx';
import { STable } from '../../components/STable.jsx';
import { toneVar } from '../tools/toneVar.js';
import { Chip, Otp, must } from './kvParts.jsx';
import { num } from './kvText.js';
import { PATH, lateHead, settle } from './accountForm.js';
import { barState, kindChoices, membersBody, membersText, membersTone, resultText, runTests, testSummary } from './targetView.js';
import { Note, Pick, useLive, useShown } from './AccountForm.jsx';
import './kv-form.css';

/** 여러 대의 이름 — ‘kr-app-001 외 3대’. */
export const namesText = (targets) => { const xs = [...new Map((targets || []).map((x) => [x.ref, x.name || x.addr || x.ref])).values()]; return xs.length > 1 ? `${xs[0]} 외 ${num(xs.length - 1)}대` : xs[0] || ''; };
/** 화면을 떠난 뒤에 끝난 시험의 한 줄 — 보낸 것이 하나도 없으면 ''. */
export function leftTestText(done) {
  if (!done.some((x) => x.result.kind !== 'skipped' && x.result.kind !== 'held')) return '';
  const left = done.some((x) => x.result.kind === 'skipped' && !x.why);   // why 가 있는 것은 처음부터 시험할 수 없던 줄이다
  return `${lateHead({ act: '접속 시험', who: namesText(done) })} — ${testSummary(done).text}.${left ? ' 화면을 떠나 남은 것은 보내지 않았습니다.' : ''}`;
}

/** 접속 시험 돌리기 — 결과를 받는 대로 보인다. 응답의 ok:false 도 결과이므로 must() 로 던지지 않고 targetView.toResult 가 가른다. */
export function useTests(kv) {
  const [st, setSt] = useState({ running: false, done: [], total: 0 }); const halt = useRef(false); const busy = useRef(false); const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; halt.current = true; }; }, []);
  const { say, reload } = kv;
  const start = useCallback(async (plan) => {
    if (busy.current || !plan.length) return;
    busy.current = true; halt.current = false; setSt({ running: true, done: [], total: plan.length });
    const done = await runTests(plan, (body) => postJson(`${PATH}/test`, body, { timeoutMs: 120_000 }), { stopped: () => halt.current, onStep: (d) => { if (live.current) setSt({ running: true, done: d, total: plan.length }); } });
    busy.current = false;
    if (!live.current) { const text = leftTestText(done); if (text) { say(text, testSummary(done).tone); reload(); } return; }
    setSt({ running: false, done, total: plan.length }); const s = testSummary(done); say(`접속 시험 — ${s.text}`, s.tone); reload();   // 거부 · 성공이 대상의 상태에 남는다
  }, [say, reload]);
  return { ...st, start, stop: () => { halt.current = true; }, clear: () => setSt({ running: false, done: [], total: 0 }) };
}
export function TestResults({ tests }) {
  if (!tests.running && !tests.done.length) return null;
  const s = testSummary(tests.done, tests.total);
  return (
    <div className="kv-tests" role="status">
      <span className="ssa-acts"><Chip tone={tests.running ? 'muted' : s.tone}>{tests.running ? '시험 중' : '시험 끝'}</Chip><span>{s.text}</span>
        {tests.running ? <button className="btn btn-sm" type="button" onClick={tests.stop}>멈추기</button> : <button className="btn btn-sm" type="button" onClick={tests.clear}>결과 닫기</button>}</span>
      {tests.done.length > 0 && (
        <div className="kv-tests-t">
          <STable className="sah-t" minWidth={560}>
            <thead><tr><th>대상</th><th>계정</th><th>결과</th><th>까닭</th></tr></thead>
            <tbody>{/* 계정은 서버가 실제로 보낸 이름 — 화면의 줄은 그 사이 바뀌었을 수 있다 */ tests.done.map((x) => { const r = resultText(x.result); return <tr key={x.id}><td data-sort={x.name}><b>{x.name}</b> <span className="ssa-sub">{x.addr}</span></td><td data-sort={x.result.who || x.who}><code>{x.result.who || x.who || '—'}</code></td><td data-sort={r.chip}><Chip tone={r.tone}>{r.chip}</Chip></td><td data-sort={r.why}>{r.why || '—'}</td></tr>; })}</tbody>
          </STable>
        </div>
      )}
    </div>
  );
}

/** 구분 바꾸기 · 승인. mode 'kind' | 'approve' · targets = 보낼 대상(targetView.targetsOf) · outOnly = 사용자 구분에서 빼기만(barState). */
export function MembersForm({ kv, targets, mode, outOnly = false, onDone, onCancel }) {
  const approving = mode === 'approve'; const choices = useMemo(() => kindChoices(kv.view?.kinds, targets).filter((k) => !outOnly || !k.custom), [kv.view, targets, outOnly]);
  const [kind, setKind] = useState(approving ? targets[0]?.kind || '' : ''); const [approve, setApprove] = useState(true);
  const [otp, setOtp] = useState(''); const [pick, setPick] = useState({ step: null, id: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const lock = useRef(false); const live = useLive(); const errRef = useShown(err);
  const [moved, setMoved] = useState(false);       // 고른 대상이 그 사이 바뀌었다 — 다시 읽기 전에는 보내지 않는다(같은 것을 보내면 또 거절된다)
  const same = !approving && !!kind && targets.every((x) => x.kind === kind && !x.kindMissing); const name = kv.kindOf(kind)?.name || kind;
  const go = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setErr(''); setMoved(false);
    const body = membersBody(targets, { kind, approve: approving || approve, outOnly, verifyServerId: pick.id, otp });
    await settle(async () => must(await postJson(`${PATH}/members`, body, { timeoutMs: 180_000 })), {
      live, what: { act: approving ? '기본 계정 승인' : '구분 바꾸기', who: namesText(targets), where: `‘${name}’` }, say: kv.say, reload: kv.reload, tone: membersTone, text: (r) => membersText(r, { approve: approving, kindName: name }), ok: () => onDone?.(),
      no: (s, e) => {
        if (e?.body?.code === 'partial') { kv.say(s.text, 'warn'); onDone?.(); kv.reload(); }   // 일부는 이미 바뀌었다 — 같은 것을 다시 보내지 않는다
        else if (s.step === 'pick') setPick({ step: s, id: '' });
        else { setErr(s.step === 'reload' ? `${s.text} ‘다시 읽기’ 를 누르고 대상을 확인한 뒤 다시 보내세요.` : s.text); setOtp(''); setMoved(s.step === 'reload'); }
      },
    });
    lock.current = false; if (live()) setBusy(false);
  };
  return (
    <div className="kv-note w" role="group" aria-label={approving ? '기본 계정 승인' : '구분 바꾸기'}>
      {approving ? <><b>대상 {num(targets.length)}대가 ‘{name}’ 의 계정을 쓰도록 승인합니다.</b> 계정마다 한 대씩 먼저 붙어 보고, 하나라도 실패하면 아무것도 바꾸지 않습니다.</>
        : <><b>대상 {num(targets.length)}대의 구분을 바꿉니다.</b> 물려받는 계정이 달라지므로 앞선 승인은 풀립니다.</>}
      <div className="ssa-acts kv-pick">
        {!approving && <Select className="select" sort={false} aria-label="바꿀 구분" value={kind} disabled={busy} onChange={(e) => { setKind(e.target.value); setPick({ step: null, id: '' }); }}><option value="">구분을 고르세요</option>{choices.map((k) => <option key={k.key} value={k.key}>{k.name}{k.custom ? ' (사용자)' : ''}</option>)}</Select>}
        {!approving && !outOnly && <label className="kv-check"><input type="checkbox" checked={approve} disabled={busy} onChange={(e) => { setApprove(e.target.checked); setPick({ step: null, id: '' }); }} /> 새 구분의 계정도 같이 승인(계정마다 한 대 먼저 확인)</label>}
      </div>
      {outOnly && <Note>엣지가 수집하는 서버라 사용자 구분에서 빼는 것만 할 수 있습니다 — 승인은 그 엣지 포탈에서 합니다.</Note>}
      {!approving && !outOnly && !approve && <Note tone="warn">승인하지 않으면 ‘승인 대기’ 로 남아, 승인할 때까지 그 계정으로 접속하지 않습니다.</Note>}
      {same && <Note>고른 대상은 이미 이 구분입니다.</Note>}
      {pick.step && <div className="kv-pick"><p>{pick.step.text}</p><Pick candidates={pick.step.candidates} other={pick.step.splitOther} value={pick.id} off={busy} onChange={(id) => setPick((p) => ({ ...p, id }))} />{!err && <span className="ssa-sub">고른 뒤 한 번 더 누르세요 — 넣은 OTP 는 아직 쓰지 않았습니다.</span>}</div>}
      <div className="ssa-acts kv-pick">
        <Otp value={otp} onChange={setOtp} />
        <button className="btn primary" type="button" disabled={busy || moved || !kind || same || (!!pick.step && !pick.id)} onClick={go}>{busy ? '보내는 중…' : approving ? '승인' : '구분 바꾸기'}</button>
        <button className="btn" type="button" disabled={busy} onClick={onCancel}>취소</button>
      </div>
      {err && <p className="kv-show" role="alert" ref={errRef} style={{ color: toneVar('bad') }}>{err}{moved && <> <button className="btn btn-sm" type="button" onClick={() => { setErr(''); setMoved(false); setPick({ step: null, id: '' }); kv.reload(); }}>다시 읽기</button></>}</p>}
    </div>
  );
}

export default function MembersBar({ kv, rows, onDone }) {
  const kinds = kv.view?.kinds; const s = useMemo(() => barState(rows, kinds), [rows, kinds]); const tests = useTests(kv); const [open, setOpen] = useState('');   // '' | 'kind' | 'approve'
  const mode = (open === 'kind' && !s.kindWhy) || (open === 'approve' && !s.approveWhy) ? open : ''; const list = mode === 'approve' ? s.pending : s.targets;
  const whys = s.targets.length ? [...new Set([s.kindWhy, s.approveWhy && s.approveWhy !== '승인 대기인 대상이 없습니다.' ? s.approveWhy : '', s.testWhy].filter(Boolean))] : [];
  return (
    <div className="kv-bar">
      <div className="ssa-acts">
        <span className="ssa-sub">고른 대상 {num(s.targets.length)}대</span>
        <button className="btn" type="button" disabled={!!s.kindWhy || tests.running} title={s.kindWhy || undefined} onClick={() => setOpen(mode === 'kind' ? '' : 'kind')}>구분 바꾸기</button>
        <button className="btn" type="button" disabled={!!s.testWhy || tests.running} title={s.testWhy || undefined} onClick={() => { setOpen(''); tests.start(s.tests); }}>접속 시험</button>
        <button className="btn" type="button" disabled={!!s.approveWhy || tests.running} title={s.approveWhy || undefined} onClick={() => setOpen(mode === 'approve' ? '' : 'approve')}>기본 계정 승인</button>
      </div>
      {whys.map((x) => <Note key={x}>{x}</Note>)}
      {mode && <MembersForm key={`${mode} ${list.map((x) => x.ref).join(' ')}`} kv={kv} targets={list} mode={mode} outOnly={s.outOnly} onDone={() => { setOpen(''); onDone?.(); }} onCancel={() => setOpen('')} />}
      <TestResults tests={tests} />
      <p className="ssa-note">한 대상에 계정이 둘이면 두 줄로 보입니다(기능이 다릅니다). ‘승인 대기’ 는 기본 계정이 있어도 새 서버에는 사람이 승인하기 전까지 쓰지 않는다는 뜻입니다 — 지금 ‘서버 접속’ 의 서버별 승인 규칙 그대로입니다. 값은 어느 칸에도 나오지 않습니다.</p>
    </div>
  );
}
