/**
 * keyvault/KindsTab.jsx — 키볼트 › 구분 관리(컨펌한 시안 ③ docs/design/key-vault/Kinds.dc.html · 고르는 순서만 재컨펌 ①).
 *
 *  · 바탕이 받는 인증 · 기능은 서버가 준 기본 구분에서 읽는다(kindsView.js). 저장해도 되는가는 서버가 정한다 — 여기서는 보내기 전에 알 수 있는 것만 같은 말로 먼저 한다.
 *  · 키 · 바탕은 만든 뒤 못 바꾼다. 고치기는 바꾼 칸만 보낸다.
 *  · 폼 하나를 추가 · 고치기 · 기본 구분 이름이 함께 쓴다(시안의 카드 자리 그대로). 구분에는 비밀이 없다 — OTP 는 보낸 뒤 비운다(판정 거절은 코드를 쓰지 않으므로 그대로 둔다).
 *  · 쓰기는 한 번에 하나다 — 답이 올 때까지 표의 단추와 폼을 잠근다(늦은 답이 그 사이 연 다른 구분의 폼을 비우지 않게). 탭을 떠난 뒤의 답은 위 알림으로 온다(accountForm.js settle).
 */
import React, { useMemo, useRef, useState } from 'react';
import { postJson, putJson, delJson } from '../../api.js';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import BoldText from '../../components/boldText.jsx';
import { toneVar } from '../tools/toneVar.js';
import { Chip, Otp, Tag, Num, Warn, must } from './kvParts.jsx';
import { useLive, useShown } from './AccountForm.jsx';
import { settle } from './accountForm.js';
import { AUTH, AUTH_ORDER, NOT_IN_BACKUP, num, unit } from './kvText.js';
import {
  NAME_MAX, NOTE_MAX, STEPS, addBlock, authRows, baseKinds, baseOf, baseOptions, blankForm, cellOf, editForm, featureChoices, formIssue, kindRequest, kindRows, kindTargets, kindWriteBlock, kindsUnread, leftoverText, moveKey, withBase,
} from './kindsView.js';
import './kv-kinds.css';

const LEVELS = [
  ['법인', '계정은 법인마다 따로 둡니다. 한국의 계정은 폴란드 서버에 쓰이지 않습니다. 법인에 vCenter(서비스)가 여럿이면 그 아래에서 한 번 더 나눌 수 있습니다.'],
  ['구분', '무엇에 붙는 계정인가. 처음에는 여섯 개가 들어 있고(베어메탈 Linux · 베어메탈 Windows · VM Linux · VM Windows · iDRAC · 네트워크 장비), 여기에 더합니다.'],
  ['인증 방식', '어떻게 증명하나. 비밀번호 · SSH 키 · 도메인 계정 · API 토큰 가운데 그 구분의 접속 방식이 받는 것만 고를 수 있습니다.'],
];
const CAN = [
  '**하는 일** — 같은 법인 · 같은 종류 안에서 계정이 다른 무리를 따로 묶습니다. DB 서버만 다른 수집 계정을 쓰는 경우, 구분이 없으면 서버마다 하나씩 넣어야 합니다.',
  '**하는 일** — 그 무리에만 인증 방식 · 허용 기능을 좁힙니다(예: DMZ 서버는 SSH 키만 · 명령 실행 끔).',
  '**하지 못하는 일** — 새 접속 방식을 만들지는 못합니다. 접속 방식(SSH · WinRM · 게스트 작업 · Redfish · 장비 API)은 코드가 있어야 하므로 ‘바탕’ 목록에서 고릅니다. 바탕 목록은 릴리스로 늘어납니다.',
  '**하지 못하는 일** — 베어메탈이 아닌 바탕(VM · iDRAC · 네트워크 장비)의 구분은 만들어 둘 수는 있어도 아직 쓰이지 않습니다 — 대상과 계정도 그때부터 넣습니다. 화면이 ‘아직 없음’ 이라고 말합니다.',
];
const REMOVE = [
  '대상이나 계정이 남아 있는 구분은 지워지지 않습니다. 남은 건수와 함께 ‘먼저 옮기기’ 를 안내합니다.',
  '쓰지 않는 기본 구분은 ‘숨기기’ 로 화면에서만 뺍니다(계정 · 접속은 그대로).',
  '구분 목록 파일을 읽지 못하면 사용자 구분의 계정으로는 붙지 않습니다(빈 목록으로 넘어가 다른 계정이 쓰이는 일을 막습니다).',
  `${NOT_IN_BACKUP} — 키볼트 저장소 파일(keyvault.db)을 따로 보관하세요.`,
];
const LEFT_OUT = [
  '**SNMP 커뮤니티 · SNMPv3** — 포탈에 SNMP 로 수집하는 코드가 없습니다. 넣어도 쓰는 기능이 없습니다.',
  '**Kerberos** — WinRM 접속 코드가 NTLM 만 합니다. Kerberos 만 허용하는 서버에는 지금도 붙지 못합니다.',
  '**SSH 인증서 · Windows LAPS** — 값을 저장하지 않고 그때 받아 쓰는 방식입니다. 쓸모는 크지만 별도 작업입니다.',
  '**sudo 용 비밀번호** — 비밀번호 일괄 변경이 자기 흐름 안에서만 씁니다. 키볼트 인증 방식에는 넣지 않았습니다.',
];
const RULES = [
  '인증 방식 목록은 사용자가 만들 수 없습니다 — 방식마다 접속 코드와 ‘거부’ 판정이 따로 있어야 합니다. 구분에서 **끄고 켜는 것**만 설정입니다.',
  '한 계정에 인증 방식은 하나입니다. 키가 거부됐을 때 비밀번호로 이어서 시도하지 않습니다.',
  '방식이 달라도 규칙은 같습니다 — 값은 다시 보이지 않고, 저장 · 바꾸기는 설정 소유자 등급 + 본인 OTP 입니다.',
];
const Dots = ({ items }) => <ul className="kv-dot">{items.map((x) => <li key={x}><span><BoldText text={x} /></span></li>)}</ul>;
const Arrow = () => <svg className="kv-k-arrow" aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10h13M11 5l5 5-5 5" /></svg>;
/** show — 새로 생긴 글을 화면 안으로(폼이 길어 단추 아래의 거절이 상태바 밑에 가렸다). */
const Note = ({ note, go, show = false }) => { const ref = useShown(show && note?.text ? note : null); return note?.text ? <p ref={ref} className={`ssa-note${show ? ' kv-show' : ''}`} role="status" style={{ color: toneVar(note.tone) }}>{note.text}{note.go && <> <button type="button" className="btn btn-sm" onClick={go}>{note.go}</button></>}</p> : null; };
/** 체크 여럿 — 렌더 밖(안에서 정의하면 누를 때마다 다시 마운트된다). items [[값, 글, 끔?, 이유?]] */
const Checks = ({ items, value, onChange, label }) => (
  <div className="ssa-feats" role="group" aria-label={label}>
    {items.map(([k, text, off = false, why = '']) => <label key={k} className={off ? 'kv-k-off' : ''} title={why || undefined}><input type="checkbox" disabled={off} checked={!off && value.includes(k)} onChange={() => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])} /> {text}</label>)}
  </div>
);
/** 판정 거절(코드가 있고 OTP 문제가 아님)은 OTP 를 쓰지 않는다 — 그대로 두면 고쳐서 바로 다시 보낼 수 있다. */
const otpAfter = (e, otp) => (e?.body?.code && !e.body.needOtp ? otp : '');

/** 구분 추가 · 고치기 · 기본 구분의 이름(시안의 왼쪽 카드). */
function KindForm({ kv, form, setForm, nameRef, reset, note, setNote, busy, run }) {
  const v = kv.view; const [asking, setAsking] = useState(false); const sending = busy === 'form';
  const base = form.mode === 'base'; const add = form.mode === 'add'; const cur = add ? null : kv.kindOf(form.key);
  const put = (x) => { setForm((p) => ({ ...p, ...x })); setAsking(false); if (note?.tone === 'bad') setNote(null); };
  const block = add ? addBlock(v) : kindWriteBlock(v); const touched = !add || !!(form.key || form.name); const issue = formIssue(form, v); const req = issue ? null : kindRequest(form, v);
  const picks = base ? [] : featureChoices(form.base, v); const takes = base ? [] : baseOf(v, form.base)?.auths || []; const left = cur?.custom ? leftoverText(cur) : '';
  const go = () => { kv.setSel(cellOf(v, form.key)); kv.go('accounts'); };
  /** 보낸다 — text(late) 는 성공 글(late 면 앞에 ‘앞서 보낸 …(이름)’ 이 붙으므로 이름을 되풀이하지 않는다). */
  const send = (fn, what, text) => run('form', fn, { what, text: (_r, late) => text(late), ok: () => { reset(); setNote({ text: text(false), tone: 'ok' }); },
    no: (x, e) => { setNote({ text: x.text, tone: 'bad', go: ({ 'in-use': '계정 탭에서 옮기기', 'auth-in-use': '계정 탭 열기' })[e?.body?.code] || '' }); setForm((p) => ({ ...p, otp: otpAfter(e, p.otp) })); setAsking(false); } });
  const save = () => {
    const name = form.name.trim() || cur?.name || ''; const body = { ...req.body, otp: form.otp }; const did = add ? '추가했습니다 — 대상을 넣고 계정을 걸 때부터 쓰입니다.' : '바꿨습니다.';
    return send(() => (req.method === 'PUT' ? putJson : postJson)(req.path, body), { act: add ? '구분 추가' : '구분 고치기', who: name }, (late) => (late ? did : `‘${name}’ 구분을 ${did}`));
  };
  const remove = () => { const name = cur?.name || form.key; return send(() => delJson(`/settings/key-vault/kinds/${encodeURIComponent(form.key)}?otp=${encodeURIComponent(form.otp)}`), { act: '구분 지우기', who: name }, (late) => (late ? '지웠습니다.' : `‘${name}’ 구분을 지웠습니다.`)); };
  return (
    <div className="kv-card" id="kv-k-add">
      <h4>{add ? '구분 추가' : base ? `기본 구분 — ${cur?.name || form.key}` : `구분 고치기 — ${cur?.name || form.key}`}</h4>
      <fieldset className="kv-k-form" disabled={!!busy}>
        <label>이름 <input ref={nameRef} className="input" type="text" value={form.name} maxLength={NAME_MAX} placeholder={add ? '예: DB 서버' : undefined} onChange={(e) => put({ name: e.target.value })} /></label>
        <label><span>키 <span className="ssa-sub">{add ? '(영문 소문자 · 숫자 · 붙임표 — 만든 뒤 못 바꿈)' : '(만든 뒤 못 바꿈)'}</span></span> <input className="input kv-k-mono" type="text" value={form.key} maxLength={32} disabled={!add} placeholder={add ? '예: db-linux' : undefined} spellCheck={false} autoComplete="off" onChange={(e) => put({ key: e.target.value.toLowerCase() })} /></label>
        {base && <label className="kv-k-wide kv-k-check"><input type="checkbox" checked={form.hidden} onChange={() => put({ hidden: !form.hidden })} /> <span>숨기기 — 화면에서만 뺍니다(계정 · 접속은 그대로). 이름을 비우면 처음 이름으로 돌아갑니다.</span></label>}
        {!base && <>
          <label className="kv-k-wide"><span>바탕 — 어떤 접속 방식을 따르나{!add && <span className="ssa-sub"> (만든 뒤 못 바꿈 — 새 구분을 만드세요)</span>}</span> <Select sort={false} className="select" value={form.base} disabled={!add} onChange={(e) => { const b = e.target.value; setForm((p) => withBase(p, b, v)); setNote(null); }}>{baseOptions(v).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</Select></label>
          <div className="kv-k-wide"><span>이 구분에서 고를 수 있는 인증 방식 <span className="ssa-sub">(바탕이 받는 것 안에서 좁히기만 됩니다)</span></span>
            <Checks label="인증 방식" value={form.auths} onChange={(auths) => put({ auths })} items={AUTH_ORDER.map((a) => [a, AUTH[a], !takes.includes(a), '바탕이 받지 않는 방식입니다'])} /></div>
          <div className="kv-k-wide"><span>이 구분의 계정을 쓸 수 있는 기능 <span className="ssa-sub">(바탕의 기능 안에서 좁히기만 됩니다)</span></span>
            {picks.length ? <Checks label="쓸 수 있는 기능" value={form.features} onChange={(features) => put({ features })} items={picks.map((f) => [f.id, f.label])} /> : <span className="ssa-note">{form.base.startsWith('bm-') ? '기능 목록을 받지 못했습니다.' : '기능을 나누는 것은 베어메탈 구분만 됩니다.'}</span>}</div>
          {!form.base.startsWith('bm-') && <Warn>이 바탕의 구분은 만들 수는 있지만 <b>아직 쓰이지 않습니다</b> — {cur?.notYet || '대상과 계정은 그 접속 방식을 키볼트로 옮긴 뒤부터 넣습니다. 그때까지는 그 기능의 지금 계정을 씁니다.'}</Warn>}
          <label className="kv-k-wide">설명 <input className="input" type="text" value={form.note} maxLength={NOTE_MAX} placeholder={add ? '예: DB 팀이 관리하는 서버 — 수집 계정이 다릅니다' : undefined} onChange={(e) => put({ note: e.target.value })} /></label>
        </>}
        <Otp value={form.otp} onChange={(otp) => setForm((p) => ({ ...p, otp }))} />
        <div className="ssa-acts kv-k-end">
          <button className="btn primary" type="button" disabled={!!busy || !!block || !req} onClick={save}>{sending ? '보내는 중…' : add ? '추가' : '저장'}</button>
          <button className="btn" type="button" disabled={!!busy} onClick={reset}>취소</button>
        </div>
      </fieldset>
      {block ? <Note note={{ text: block, tone: 'warn' }} /> : issue && touched ? <Note note={{ text: issue, tone: 'warn' }} /> : !add && !req ? <p className="ssa-note">바꾼 것이 없습니다.</p> : null}
      <Note note={note} go={go} show />
      {form.mode === 'edit' && cur && (
        <div className="kv-note kv-k-del">
          <span><b>지우기</b> — {left || `이 구분의 대상 ${unit(kindTargets(v, cur))} · 계정 ${unit(cur.accounts, '개')}.`}</span>
          {left ? <button className="btn btn-sm" type="button" onClick={go}>계정 탭에서 옮기기</button>
            : asking ? <span className="ssa-acts"><button className="btn btn-sm danger" type="button" disabled={!!busy || !!kindWriteBlock(v)} onClick={remove}>‘{cur.name}’ 지우기 — 확인</button><button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => setAsking(false)}>그만두기</button></span>
            : <button className="btn btn-sm danger" type="button" disabled={!!busy || !!kindWriteBlock(v)} onClick={() => setAsking(true)}>지우기</button>}
          {asking && <span className="ssa-sub">위의 본인 OTP 를 넣고 한 번 더 누르세요. 지운 구분은 되돌리지 못합니다(같은 키로 다시 만들 수는 있습니다).</span>}
        </div>
      )}
      {!base && <p className="kv-note">구분을 추가해도 접속은 달라지지 않습니다. 그 구분에 <b>대상을 넣고 계정을 걸었을 때</b>부터 그 대상이 새 계정으로 붙습니다 — 그 순간에는 ‘한 대 먼저 확인’ 을 거칩니다(계정 탭).</p>}
    </div>
  );
}

export default function KindsTab({ kv }) {
  const v = kv.view; const seq = useRef(0); const [form, setForm] = useState(() => ({ ...blankForm(v), k: 0 })); const nameRef = useRef(null); const live = useLive();
  const [order, setOrder] = useState(null); const [otp, setOtp] = useState(''); const [note, setNote] = useState(null); const [formNote, setFormNote] = useState(null);
  const lock = useRef(false); const [busy, setBusy] = useState('');   // '' | 'form' | 'order' — 떠 있는 쓰기
  /** 쓰기 하나를 보낸다 — 앞의 답이 오기 전에는 보내지 않는다. */
  const run = async (which, fn, o) => {
    if (lock.current) return; lock.current = true; setBusy(which); (which === 'form' ? setFormNote : setNote)(null);
    try { await settle(async () => must(await fn()), { live, say: kv.say, reload: kv.reload, ...o }); } finally { lock.current = false; setBusy(''); }
  };
  const rows = useMemo(() => kindRows(v, order), [v, order]); const auth = useMemo(() => authRows(v), [v]);
  const block = kindWriteBlock(v); const addOff = addBlock(v); const now = (v.kinds || []).map((k) => k.key);
  // 폼은 표 아래에 있다 — 열면 그리로 옮기고 이름 칸에 둔다
  const fresh = (f) => { seq.current += 1; setForm({ ...f, k: seq.current }); setFormNote(null); };   // k 는 열 때마다 바뀐다 — 다시 열면 새 폼이다
  const show = (f) => { fresh(f); requestAnimationFrame(() => { nameRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); nameRef.current?.focus({ preventScroll: true }); }); };
  const stopOrder = () => { setOrder(null); setOtp(''); };
  const saveOrder = () => run('order', () => postJson('/settings/key-vault/kinds-order', { order, otp }), { what: { act: '구분 순서 저장' }, text: (_r, late) => (late ? '바꿨습니다.' : '구분 순서를 바꿨습니다.'),
    ok: () => { setNote({ text: '구분 순서를 바꿨습니다.', tone: 'ok' }); stopOrder(); }, no: (x, e) => { setNote({ text: x.text, tone: 'bad' }); setOtp((p) => otpAfter(e, p)); if (x.step === 'reload') { stopOrder(); kv.reload(); } } });
  return (
    <div className="kv-k">
      <div className="ssa-head">
        <div className="ssa-title">
          <h3>구분 · 인증 방식 — 설정에서 정합니다</h3>
          <p className="kv-k-soft">접속 계정은 <b>법인</b>으로 먼저 나누고, 그 안에서 <b>구분</b>으로 나눕니다. 구분 목록은 고정이 아니라 이 화면에서 더하고 고칩니다.</p>
        </div>
        <div className="ssa-acts">
          <button className="btn" type="button" disabled={!!block || !!busy || !!order} title={block || undefined} onClick={() => { setOrder(now); setNote(null); }}>순서 바꾸기</button>
          <button className="btn primary" type="button" disabled={!!addOff || !!busy} title={addOff || undefined} onClick={() => show(blankForm(v))}>구분 추가</button>
        </div>
      </div>
      {kindsUnread(v) && <Warn><b>사용자 구분을 읽지 못했습니다 — 아래는 기본 구분뿐입니다(‘사용자 구분 없음’ 이 아닙니다).</b> {v.state?.issue?.reason || ''} 그동안 사용자 구분에 든 대상에는 접속하지 않습니다.</Warn>}

      <div className="kv-k-three">{LEVELS.map(([t, text], i) => <div key={t} className="kv-card kv-k-hi"><div className="kv-k-ttl"><Num>{i + 1}</Num><h4>{t}</h4></div><p className="kv-k-soft">{text}</p></div>)}</div>
      <p className="kv-note"><b>VM · 베어메탈과 Linux · Windows 는 서로 다른 축입니다.</b> Linux · Windows 는 VM 과 베어메탈을 한 번 더 가르는 OS 이고, iDRAC 과 네트워크 장비에는 OS 가 없습니다. 그래서 기본 구분을 ‘종류 × OS’ 로 풀어 여섯 개로 두었습니다. 화면에서는 ‘VM 전체’ · ‘Linux 전체’ 처럼 한쪽 축으로 묶어 볼 수도 있습니다(계정 탭의 필터).</p>

      <section className="kv-k-sec">
        <h4>구분 목록</h4>
        {order && (
          <div className="kv-note kv-k-orderbar">
            <span className="kv-k-soft">위 · 아래로 옮긴 뒤 저장합니다. 순서는 화면에만 쓰입니다 — 접속에 쓰이는 계정은 달라지지 않습니다.</span>
            <Otp value={otp} onChange={setOtp} />
            <div className="ssa-acts"><button className="btn primary" type="button" disabled={!!busy || order.join() === now.join()} onClick={saveOrder}>{busy === 'order' ? '보내는 중…' : '순서 저장'}</button><button className="btn" type="button" disabled={!!busy} onClick={stopOrder}>취소</button></div>
          </div>
        )}
        <Note note={note} />
        <div className="kv-k-tw">
          <STable minWidth={860} className="kv-k-table" sortable={!order}>
            <thead><tr><th>순서</th><th>이름</th><th>키</th><th>바탕(접속 방식)</th><th>고를 수 있는 인증</th><th>대상을 어디서 아나</th><th>이 계정을 쓰는 기능</th><th>만든 곳</th><th className="kv-k-pin" data-nosort>동작</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className={r.hidden ? 'kv-k-hidden' : ''}>
                  <td data-sort={r.n}>{num(r.n)}</td>
                  <td data-sort={r.name} className="kv-k-name" title={r.note || undefined}><b>{r.name}</b>{r.tag && <> <Tag>{r.tag}</Tag></>}{r.hidden && <> <Chip>숨김</Chip></>}</td>
                  <td data-sort={r.key} className="kv-k-mono kv-k-key">{r.key}</td>
                  <td data-sort={r.baseText}>{r.baseText}</td>
                  <td data-sort={r.auth.text}>{r.auth.text}{r.auth.off && <span className="ssa-sub"> {r.auth.off}</span>}</td>
                  <td data-sort={r.source}>{r.source}</td>
                  <td data-sort={r.uses.none ? '' : r.uses.text}>{r.uses.none ? <><Chip tone="warn">아직 없음</Chip><span className="ssa-sub">{r.uses.text}</span></> : r.uses.text}{r.uses.dim && <span className="ssa-sub"> {r.uses.dim}</span>}</td>
                  <td data-sort={r.custom ? '사용자' : '기본'}>{r.custom ? <span className="ssa-chip kv-k-user">사용자</span> : <Chip>기본</Chip>}</td>
                  <td className="kv-k-pin" data-nosort>{order
                    ? <span className="kv-k-updown"><button className="btn btn-sm" type="button" aria-label={`${r.name} 위로`} disabled={!!busy || r.n === 1} onClick={() => setOrder((o) => moveKey(o, r.key, -1))}>↑</button><button className="btn btn-sm" type="button" aria-label={`${r.name} 아래로`} disabled={!!busy || r.n === rows.length} onClick={() => setOrder((o) => moveKey(o, r.key, 1))}>↓</button></span>
                    : <button className="btn btn-sm" type="button" disabled={!!busy} aria-label={`${r.name} ${r.custom ? '고치기' : '이름'}`} onClick={() => { const k = kv.kindOf(r.key); if (k) show(editForm(k, v)); }}>{r.custom ? '고치기' : '이름'}</button>}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
        <p className="ssa-note">기본 여섯 개는 지울 수 없고 이름 · 순서만 바꿉니다. 키는 가져오기 파일 · 사용 기록 · 감사 기록이 가리키므로 만든 뒤에는 바꾸지 않습니다. ‘이 계정을 쓰는 기능’ 은 지금 코드에서 그 계정을 실제로 받아 쓰는 기능을 읽어 적은 것입니다.</p>
      </section>

      <div className="kv-cols kv-k-two">
        <KindForm key={form.k} kv={kv} form={form} setForm={setForm} nameRef={nameRef} reset={() => fresh(blankForm(v))} note={formNote} setNote={setFormNote} busy={busy} run={run} />
        <div className="kv-card">
          <h4>사용자 구분이 하는 일 · 하지 못하는 일</h4><Dots items={CAN} />
          <h5 className="kv-k-gap">지우기 · 숨기기</h5><Dots items={REMOVE} />
        </div>
      </div>

      <section className="kv-k-sec">
        <h4>한 대상에 어느 계정이 쓰이나 — 좁은 것이 이깁니다</h4>
        <div className="kv-k-stepbox"><div className="kv-k-steps">
          {STEPS.map((s, i) => <React.Fragment key={s.t}>{i > 0 && <Arrow />}<div className={`kv-k-step${s.strong ? ' on' : ''}`}><div className="kv-k-ttl"><Num>{i + 1}</Num><h5>{s.t}</h5></div><p className="kv-k-soft">{s.text}</p><p className="ssa-note">{s.ex}</p></div></React.Fragment>)}
        </div></div>
        <p className="kv-note"><b>없을 때만 다음으로 갑니다. 거부됐을 때는 넘어가지 않습니다.</b> 1번 계정이 로그인에서 거부됐다고 4번 계정을 이어서 넣어 보지 않습니다 — 계정을 차례로 넣어 보는 것은 지금 코드가 금지하는 동작입니다(계정 잠금 방지). 법인을 넘는 계정은 두지 않는 것을 권합니다.</p>
      </section>

      <section className="kv-k-sec">
        <h4>인증 방식 — 구분마다 고를 수 있는 것</h4>
        <p className="ssa-note">‘지금 됨’ 은 지금 코드가 그 방식으로 실제 접속하는 것입니다(<span className="kv-k-mono">proxy/sshExec.js</span> · <span className="kv-k-mono">winrm/client.js</span> · <span className="kv-k-mono">gpu/settings.js</span> · <span className="kv-k-mono">cvp/registry.js</span> 를 읽어 확인). ‘후보’ 는 저장만이 아니라 접속 코드도 고쳐야 하는 것입니다.</p>
        <div className="kv-k-tw">
          <STable minWidth={860} className="kv-k-table">
            <thead><tr><th>인증 방식</th><th>입력하는 칸</th>{baseKinds(v).map((k) => <th key={k.key}>{k.name}</th>)}</tr></thead>
            <tbody>{auth.map((r) => (
              <tr key={r.key}><td data-sort={r.name}><b>{r.name}</b></td><td data-sort={r.fields}>{r.fields}</td>
                {r.cells.map((c, i) => <td key={baseKinds(v)[i].key} data-sort={c.t}><Chip tone={c.tone}>{c.t}</Chip>{c.note && <span className="ssa-sub kv-k-under">{c.note}</span>}</td>)}</tr>
            ))}</tbody>
          </STable>
        </div>
        <div className="kv-cols kv-k-two">
          <div className="kv-card"><h5>‘등(等)’ 에 넣지 않은 것과 이유</h5><Dots items={LEFT_OUT} /></div>
          <div className="kv-card"><h5>인증 방식을 더할 때의 원칙</h5><Dots items={RULES} /></div>
        </div>
      </section>
    </div>
  );
}
