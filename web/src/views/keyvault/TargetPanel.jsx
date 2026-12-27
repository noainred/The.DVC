/**
 * keyvault/TargetPanel.jsx — 대상 하나(시안 2판 ② ‘대상 하나를 열었을 때’): 고르는 순서의 단계마다 어떤 계정이 있고 왜 쓰이거나 가려지는지 · 접속 시험 · 전용 계정 · 구분.
 * 번호는 고르는 순서다(1 대상 전용 · 2 사용자 구분 · 3 묶음 · 4 기본 구분 — 재컨펌 ①). 판정은 서버(adapters target 의 steps), 문구는 targetView.js.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Chip, Name, Num } from './kvParts.jsx';
import { PATH, edgeNote, familyOf, ownWhy as ownWhyOf } from './accountForm.js';
import { barState, headText, ownPrefill, stepRows } from './targetView.js';
import { DeleteBox, Note, targetOf, useLoad } from './AccountForm.jsx';
import { MembersForm, TestResults, useTests } from './MembersBar.jsx';
import './kv-form.css';

export default function TargetPanel({ kv }) {
  if (!kv.target) return null;
  return <Panel key={kv.target} kv={kv} id={kv.target} />;
}

function Panel({ kv, id }) {
  const load = useLoad(`${PATH}/target`, { ref: id }, kv.rev); const { t, why: broken } = targetOf(load.data);
  const tests = useTests(kv); const [open, setOpen] = useState('');   // '' | 'kind' | 'approve' | 'delete'
  const s = useMemo(() => barState((t?.lines || []).map((l) => ({ ...l, testWhy: t.testWhy || '' })), kv.view?.kinds), [t, kv.view]); const steps = useMemo(() => stepRows(t, { corpName: kv.corpName, catalog: kv.view?.features || [] }), [t, kv.corpName, kv.view]);
  const { settleTarget } = kv; const { loading } = load;
  useEffect(() => { if (!loading) settleTarget(id, t); }, [loading, id, t, settleTarget]);   // 주소로 연 대상이면 위의 표를 이 대상의 법인 · 구분으로 맞춘다
  const close = <button className="btn btn-sm" type="button" onClick={kv.closeTarget}>닫기</button>;
  if (!t) {
    return (
      <section className="kv-card" aria-label="대상">
        <div className="ssa-head"><h4>대상</h4>{close}</div>
        {load.loading ? <Note>대상을 읽는 중…</Note> : <Note tone="bad">{load.err || broken || '대상을 찾지 못했습니다(지워졌거나 등록부가 바뀌었을 수 있습니다).'}</Note>}
      </section>
    );
  }
  const own = (t.lines || []).find((l) => l.level === 'target') || null; const ownWhy = ownWhyOf(t); const bm = familyOf(t.ref) === 'bm'; const names = { corpName: kv.corpName, kindName: (k) => kv.kindOf(k)?.name || k };
  const whys = [...new Set([ownWhy, edgeNote(t), bm ? s.kindWhy || (s.outOnly ? s.approveWhy : '') : '', s.testWhy].filter(Boolean))]; const toggle = (k) => setOpen((p) => (p === k ? '' : k)); const wait = bm && s.pending.length > 0;
  const after = () => setOpen('');
  return (
    <section className="kv-card" aria-label={`대상 ${t.name}`}>
      <div className="ssa-head"><h4>대상 — <Name text={t.name} /></h4>{close}</div>
      <p className="ssa-note">{headText(t, names)}{t.edge ? ` · 엣지 ${t.edge} 가 수집` : ''}</p>
      {load.err && <Note tone="bad">다시 읽지 못했습니다 — {load.err}</Note>}
      {t.kindMissing && <Note tone="bad">이 대상에 정한 구분 ‘{t.kindMissing}’ 이 키볼트에 없습니다 — 구분을 다시 고르세요.</Note>}
      <div className="kv-note kv-steps">
        <b>이 대상에 쓰이는 계정</b>
        {steps.rows.map((r) => (
          <div key={r.key} className="kv-step"><Num off={r.off}>{r.n}</Num><b className={`kv-who${r.off ? ' off' : ''}`}>{r.who}</b><Chip tone={r.tone}>{r.chip}</Chip><span className="ssa-sub">{r.text}{r.why ? ` — ${r.why}` : ''}</span></div>
        ))}
        {!steps.rows.length && <span className="ssa-sub">이 대상에 걸린 계정이 없습니다.</span>}
        {steps.empty.length > 0 && <span className="ssa-sub">계정이 없는 단계: {steps.empty.join(' · ')}</span>}
        <div className="ssa-acts">
          <button className="btn" type="button" disabled={!!s.testWhy || tests.running} title={s.testWhy || undefined} onClick={() => { setOpen(''); tests.start(s.tests); }}>{tests.running ? '시험 중…' : '접속 시험'}</button>
          <button className="btn" type="button" disabled={!!ownWhy} title={ownWhy || undefined} onClick={() => { setOpen(''); kv.openForm(ownPrefill(t)); }}>전용 계정 넣기</button>
          {own && <button className="btn kv-danger" type="button" disabled={!!ownWhy} title={ownWhy || undefined} onClick={() => toggle('delete')}>전용 계정 지우기</button>}
          <button className="btn" type="button" disabled={!!s.kindWhy} title={s.kindWhy || undefined} onClick={() => toggle('kind')}>구분 바꾸기</button>
          {wait && <button className="btn" type="button" disabled={!!s.approveWhy} title={s.approveWhy || undefined} onClick={() => toggle('approve')}>기본 계정 승인</button>}
        </div>
      </div>
      {whys.map((x) => <Note key={x}>{x}</Note>)}
      {t.note && <Note>{t.note}</Note>}
      {open === 'delete' && own && !ownWhy && <DeleteBox f={{ scope: 'target', ref: t.ref }} target={t} who={own.who} reload={kv.reload} onCancel={after} onStale={kv.reload} onLate={(text) => kv.say(text, 'bad')} onDone={(text) => { after(); kv.say(text, 'ok'); }} />}
      {((open === 'kind' && !s.kindWhy) || (open === 'approve' && !s.approveWhy)) && <MembersForm key={`${open} ${s.targets[0]?.expectKey}`} kv={kv} targets={s.targets} mode={open} outOnly={s.outOnly} onDone={after} onCancel={after} />}
      <TestResults tests={tests} />
      <p className="ssa-note">번호는 ‘구분 관리’ 의 고르는 순서입니다. 어느 계정이 왜 쓰이고 왜 안 쓰이는지를 대상마다 보여 줍니다.</p>
    </section>
  );
}
