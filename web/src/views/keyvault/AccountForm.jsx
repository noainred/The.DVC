/**
 * keyvault/AccountForm.jsx — 계정 추가 · 고치기(컨펌한 시안 2판 ② ‘계정 추가’ 카드와 오른쪽 ‘인증 방식을 바꾸면 칸이 바뀝니다’). 칸 판정 · 보낼 본문은 accountForm.js, 저장 판정은 서버(keyvault/ops.js · adapters).
 *
 *  · 범위 셋이 서로 다른 길로 간다: 구분 전체 → POST /accounts · 묶음 → POST /groups/account · 대상 한 개 → PUT /target.
 *  · 순서: 서버가 먼저 판정하고(이때 OTP 는 쓰이지 않는다) → 고를 것이 있으면 되묻고(먼저 확인할 한 대 · 비밀번호 경고) → 같은 저장을 한 번 더 보낸다. 자동으로 다시 보내지 않는다.
 *  · 비밀 칸은 저장한 뒤에도 실패한 뒤에도 비운다. 되묻는 동안(need-verify · confirm-password · OTP)만 남긴다 — 다시 넣게 하면 다른 값을 넣기 쉽다.
 *  · 여는 쪽은 kv.openForm(처음 값). 열 때마다 바뀌는 수(k)와 자리로 만든 열쇠(accountForm.formKey)가 바뀌면 폼은 새로 시작한다. 폼 안에서 법인 · 구분을 바꿔도 넣던 값은 비운다.
 *  · 저장이 떠 있는 동안 칸은 잠긴다(보내는 곳 = 보이는 곳). 그 사이 화면을 옮겨 이 폼이 사라졌으면 늦게 온 답은 위 알림으로만 말한다 — 새 폼을 닫지 않는다(accountForm.settle).
 *  · 다른 사람이 먼저 고친 계정(moved)은 폼을 닫지 않고 여기서 말한다 — 지금 값으로 다시 열어야 저장할 수 있다.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { delJson, fetchJson, postJson, putJson } from '../../api.js';
import Select from '../../components/Select.jsx';
import { STable } from '../../components/STable.jsx';
import { toneVar } from '../tools/toneVar.js';
import { Chip, FeaturePicker, Otp, Seg, errText, must } from './kvParts.jsx';
import { num, unit } from './kvText.js';
import { candidateText, splitOtherText } from '../sshAccessText.js';
import {
  AUTH_GUIDE, KEY_READ_PATH, KEY_TEXT_MAX, PATH, accountNow, authItems, authsFor, buildSave, changeForm, clearSecrets, deletePath, deletedText, domainText, dropsText, edgeNote, edgeServer, effectText, elsewhereText, emptiedText, featureList, formIssue, formKey, goneText, leaving, nowForm, returned,
  heldWhy, initialForm, keepsSecret, keyChoices, keyIdByName, keyLooksWhole, keyReadText, keyTextIssue, noDot, ownWhy, placeOf, savedText, savedTone, scopeItems, seatOf, settle, spaceText, targetChoices, turnedText, verifyState, whereText,
} from './accountForm.js';
import { ownPrefill } from './targetView.js';
import './kv-form.css';

/** 조회 하나(이 화면과 TargetPanel 이 함께 쓴다) — path 가 '' 이면 묻지 않는다. 늦게 온 이전 응답은 버린다. */
export function useLoad(path, params, rev = 0) {
  const q = path ? JSON.stringify(params || {}) : ''; const key = path ? `${path} ${q}` : '';
  const [st, setSt] = useState({ key: '', data: null, err: '' });
  useEffect(() => {
    if (!path) return undefined;
    let on = true;
    (async () => {
      try { const data = must(await fetchJson(path, JSON.parse(q), undefined, { timeoutMs: 60_000 })); if (on) setSt({ key, data, err: '' }); }
      catch (e) { if (on) setSt({ key, data: null, err: errText(e) }); }
    })();
    return () => { on = false; };
  }, [path, q, key, rev]);
  const mine = !!key && st.key === key;
  return { loading: !!key && !mine, data: mine ? st.data : null, err: mine ? st.err : '' };
}

/** GET /target 의 답 — 그 등록부를 읽지 못했으면 대상 대신 까닭이 온다(없는 대상과 다르다). */
export const targetOf = (data) => (data?.target?.error ? { t: null, why: data.target.error.reason || '등록부를 읽지 못했습니다.' } : { t: data?.target || null, why: '' });
/** 이 조각이 아직 화면에 있는가 — 떠 있던 요청의 답이 왔을 때 묻는다. */
export function useLive() {
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  return useCallback(() => live.current, []);
}
/** 이 칸을 화면 안으로. 위 · 아래의 여유는 .kv-show(머리 · 상태바)이고, 위에 붙는 알림은 높이가 그때그때라 여기서 잰다. focus 면 그 안의 고르는 칸에 초점. */
export function bringIn(el, focus = false, say = document.querySelector('.kv-say')) {
  try {
    if (say?.offsetHeight) el.style.scrollMarginTop = `calc(var(--topbar-h, 56px) + ${say.offsetHeight + 16}px)`;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); if (focus) el.querySelector('select')?.focus({ preventScroll: true });
  } catch { /* 옛 브라우저 */ }
}
/** 글이 나온 바로 뒤에 위의 표가 다시 읽혀 길어지면(확인 로그인 거부 — settle) 글이 또 밀려난다. 잠깐 동안 다시 맞추고, 사람이 굴리거나 누르면 그만둔다. @returns {() => void} 그만두기 */
function keepIn(el) {
  if (typeof ResizeObserver === 'undefined') return undefined;
  const evs = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'focusin']; const ro = new ResizeObserver(() => bringIn(el)); let id = 0;
  const stop = () => { ro.disconnect(); clearTimeout(id); for (const e of evs) window.removeEventListener(e, stop); };
  id = setTimeout(stop, 3000); for (const e of evs) window.addEventListener(e, stop, { passive: true }); ro.observe(el.closest('.kv') || document.body); return stop;
}
/** 새로 생긴 글 · 되묻는 칸을 보인다 — 단추 아래에 생겨 고정된 상태바 밑이나 화면 밖에 있었다. on 이 새것이 될 때마다(글이면 비웠다가 다시 찰 때). */
export function useShown(on, focus = false) {
  const ref = useRef(null);
  useEffect(() => { const el = on ? ref.current : null; if (!el) return undefined; bringIn(el, focus); return keepIn(el); }, [on, focus]);
  return ref;
}
/** 저장이 떠 있는 동안 안의 칸을 잠근다(모양은 바꾸지 않는다). */
const Lock = ({ on, children }) => <fieldset disabled={on} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>{children}</fieldset>;
const Field = ({ label, hint = '', wide = false, children }) => <label className={`kv-fl${wide ? ' w' : ''}`}><span className="kv-lbl">{label}{hint && <span className="ssa-sub"> {hint}</span>}</span>{children}</label>;
const Block = ({ label, hint = '', wide = false, children }) => <div className={`kv-fl${wide ? ' w' : ''}`}><span className="kv-lbl">{label}{hint && <span className="ssa-sub"> {hint}</span>}</span>{children}</div>;
export const Note = ({ children, tone = 'muted' }) => <p className="ssa-note" style={tone === 'muted' ? undefined : { color: toneVar(tone) }}>{children}</p>;

export default function AccountForm({ kv }) {
  if (!kv.form || !kv.view) return null;
  return (
    <div className="kv-cols kv-formwrap">
      <FormCard key={formKey(kv.form)} kv={kv} prefill={kv.form} />
      <AuthGuide />
    </div>
  );
}

function FormCard({ kv, prefill }) {
  const { view, rev } = kv; const live = useLive();
  const key = formKey(prefill); const [back] = useState(() => returned(kv.left?.current, key, initialForm(prefill, view, kv.sel)));   // 다른 탭에 다녀왔으면 고른 자리는 그대로다
  const [f, setF] = useState(back.f); const [first, setFirst] = useState(f);   // first — 이 폼을 채운 값(다시 열면 사라질 것을 말한다)
  const [step, setStep] = useState(null);          // 서버가 되물은 것 { step:'pick'|'ack'|'exists', … }
  const [turned, setStale] = useState(null);       // 연 계정이 그 사이 바뀌었다 { head, text, gone } — 지금 값으로 다시 열기 전에는 저장하지 않는다
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [del, setDel] = useState(false);
  const busyRef = useRef(false); const [left, setLeft] = useState(back.text);
  const bye = useRef(null); bye.current = leaving(key, f, first, busy, left ? back.names : ''); useEffect(() => () => { if (kv.left) kv.left.current = bye.current; }, []);   // eslint-disable-line react-hooks/exhaustive-deps -- 이 폼은 열쇠가 바뀌면 새로 시작한다(key={formKey})
  const set = (patch) => { setErr(''); setLeft(''); if (['corp', 'kind', 'scope', 'groupId', 'ref', 'password', 'username', 'domain', 'auth'].some((k) => k in patch)) setStep(null); setF((p) => changeForm(p, patch, view)); };

  const target = useLoad(f.scope === 'target' && f.ref ? `${PATH}/target` : '', { ref: f.ref }, rev); const { t, why: targetErr } = targetOf(target.data);
  const drops = dropsText(f, first); const off = turnedText(f, t); const stale = turned || (off ? { head: '', text: off } : null);   // 서버의 거절을 기다리지 않는다 — 다시 읽은 대상이 이 폼을 채운 것과 다르면 바로 말한다
  // 대상을 고른 폼의 법인 · 구분은 서버가 준 그 대상의 것이다(vCenter 에서 다시 짐작하지 않는다 — 등록 창에서 법인을 고른 서버도 있다)
  const { corp: corpId, kind: kindKey } = seatOf(f, t, (k) => !!kv.kindOf(k));
  const kind = kv.kindOf(kindKey); const base = kind ? kv.kindOf(kind.base) || kind : null; const place = placeOf(view, corpId); const nameOf = (id) => (placeOf(view, id).missing ? '목록에 없는 법인' : kv.corpName(id)); const corp = nameOf(corpId); const held = heldWhy(f.scope, { kind, ...place });
  const effect = useLoad(f.scope === 'kind' && kind?.usable && f.corp && !held ? `${PATH}/effect` : '', { corp: f.corp, kind: f.kind }, rev);
  const groups = useLoad(f.scope === 'group' && kind && f.corp && !held ? `${PATH}/groups` : '', { corp: f.corp, kind: f.kind }, rev); const group = (groups.data?.groups || []).find((g) => g.groupId === f.groupId) || null;
  const list = useMemo(() => featureList({ kind, base, scope: f.scope, features: view.features || [] }), [kind, base, f.scope, view.features]);
  const auths = authsFor({ kind, base, scope: f.scope, target: t }); const g = nowForm(f, { auths, list, groups: groups.data?.groups }); const { auth } = g; const unset = f.edit && first.features === null;   // 기능을 정하지 않은 옛 계정 — 모두 꺼진 것으로 보였다(하나를 켜면 나머지를 말없이 뺐다)
  const verify = verifyState({ scope: f.scope, target: t, verify: f.verify });
  const existing = f.edit ? '' : f.scope === 'kind' ? effect.data?.existing || '' : f.scope === 'group' && group?.has ? group.acct || group.groupId : '';
  const issue = formIssue(g, { kind, target: t, targetErr: target.err || targetErr, groups: { read: Array.isArray(groups.data?.groups), err: !groups.loading && !!(groups.err || groups.data) }, existing, writeIssue: view.writeIssue?.reason || '', features: list, place, stale: !!stale });
  const band = held && !step ? { head: '지금은 여기에 저장할 수 없습니다.', text: '' } : effectText({ scope: f.scope, family: kind?.family || '', effect: step?.effect || effect.data?.effect || null, loading: effect.loading || groups.loading, error: effect.err || groups.err || (groups.data?.groups === null ? groups.data.reason || '묶음을 읽지 못했습니다.' : ''), group, target: t, verify });
  const pickKey = useCallback((keyRef) => { const put = (p) => (p.keyRef ? p : { ...p, keyRef }); setF(put); setFirst(put); }, []);
  const own = !f.edit && (t?.lines || []).find((l) => l.level === 'target');
  const where = whereText(f.scope, { corp, kind: kind?.name || '', group: group?.group || (f.edit && prefill.account?.group) || (g.groupId ? (groups.loading ? '(이름을 읽는 중)' : '(이름 모름)') : ''), target: t?.name || f.name || f.ref }); const who = auth === 'token' ? '' : f.username.trim();
  const closeMine = () => { if (live() || typeof prefill.k === 'number') kv.closeForm(prefill.k); };   // 떠난 뒤에는 이 폼의 수(k)를 알 때만 — 새로 연 폼을 닫지 않는다
  const moved = (text, head) => { setDel(false); setStep(null); setStale({ head, text }); };

  const save = async (extra = {}) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr('');
    const req = buildSave({ ...g, ...extra }, { target: t, features: list });
    await settle(async () => must(await (req.method === 'PUT' ? putJson : postJson)(req.path, req.body, { timeoutMs: 180_000 })), {
      live, what: { act: '저장', who, where }, say: kv.say, reload: kv.reload, tone: savedTone, text: (r, late) => savedText(r, { ...(late ? {} : { who, where }), edge: edgeServer(t), auth }),
      ok: () => { setF((p) => ({ ...clearSecrets(p), otp: '' })); closeMine(); }, away: closeMine,
      no: (s) => {
        const again = s.step === 'pick' || s.step === 'ack';
        setF((p) => { const x = { ...p, ...extra }; return { ...(s.keep ? x : clearSecrets(x)), otp: again ? p.otp : '' }; }); setStep(again || s.step === 'exists' ? s : null);
        if (s.step === 'reload' && f.edit) moved([s.text, emptiedText(g)].filter(Boolean).join(' '), '저장하지 않았습니다.'); else setErr(again ? '' : [s.text, s.step === 'reload' && f.scope === 'target' ? '대상을 다시 읽었습니다 — 주소와 지금 계정을 확인하세요.' : '', s.keep ? '' : emptiedText(g)].filter(Boolean).join(' '));
        if (s.step === 'exists' || s.step === 'reload') kv.reload();   // 다시 읽으면 ‘그 계정 열기’ · 대상의 지금 주소가 나온다
      },
    });
    busyRef.current = false; if (live()) setBusy(false);
  };
  const readScope = async () => must(await fetchJson(`${PATH}/scope`, { corp: f.corp, kind: f.kind }, undefined, { timeoutMs: 60_000 })).accounts;
  // 이미 있는 계정으로 — 그 줄을 다시 읽어 고치기로 연다(이 폼은 닫힌다)
  const openExisting = async () => {
    try { const a = accountNow(await readScope(), { ...f, id: existing, acct: existing }); if (!live()) return; if (a) kv.openForm({ corp: f.corp, kind: f.kind, scope: f.scope, ...(f.scope === 'group' ? { groupId: f.groupId } : {}), account: a }); else setErr('그 계정을 찾지 못했습니다 — 화면을 다시 읽으세요.'); }
    catch (e) { if (live()) setErr(errText(e)); }
  };
  // 그 사이 바뀐 계정 — 저장된 지금 값으로 이 폼을 다시 채운다(비밀 칸은 비어 있다)
  const reopen = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErr('');
    try {
      let next = null;
      if (f.scope === 'target') { const now = targetOf(must(await fetchJson(`${PATH}/target`, { ref: f.ref }, undefined, { timeoutMs: 60_000 }))); if (now.why) throw new Error(now.why); next = now.t && ownPrefill(now.t); } else { const a = accountNow(await readScope(), f); next = a && { corp: f.corp, kind: f.kind, scope: f.scope, groupId: f.groupId, account: a }; }
      if (live()) { if (next) { const x = initialForm(next, view); setF(x); setFirst(x); setStale(null); setStep(null); if (f.scope === 'target') kv.reload(); /* 이 폼과 옆의 대상 패널도 같은 값을 보게 */ } else setStale({ text: '이 계정은 그 사이 지워졌습니다 — 다시 걸려면 이 폼을 닫고 ‘계정 추가’ 로 넣으세요.', gone: true }); }
    } catch (e) { if (live()) setErr(errText(e)); } finally { busyRef.current = false; if (live()) setBusy(false); }
  };

  const kinds = (view.kinds || []).filter((k) => !k.hidden || k.key === kindKey); const corps = view.corps || []; const items = scopeItems({ kind, ...place, edit: f.edit, scope: f.scope }); const away = elsewhereText(kv.sel, f, { corpName: nameOf, kindName: (k) => kv.kindOf(k)?.name || k });
  const offs = f.edit ? [] : [...new Set(items.filter((x) => x[2]).map((x) => x[3]))]; const note = domainText(g, auths); const secretHint = keepsSecret(g) ? '비우면 저장된 값 유지' : '';
  const canDelete = f.edit && !stale && (f.scope !== 'target' || (!!t && !ownWhy(t))); const waitPick = step?.step === 'pick' && !f.verifyServerId;
  const asked = step?.step === 'pick' || step?.step === 'ack' ? step : null; const askRef = useShown(asked, asked?.step === 'pick'); const errRef = useShown(err); const staleRef = useShown(stale?.text || '');
  return (
    <section className="kv-card" aria-label={f.edit ? '계정 고치기' : '계정 추가'}>
      <h4>{f.edit ? '계정 고치기' : '계정 추가'}</h4>
      <Lock on={busy}><div className="kv-fgrid">
        <Field label="법인"><Select className="select" sort={false} value={corpId} disabled={f.edit || !!prefill.ref} onChange={(e) => set({ corp: e.target.value })}>{corps.some((c) => c.id === corpId) ? null : <option value={corpId}>{corp}</option>}{corps.map((c) => <option key={c.id} value={c.id} disabled={!!c.gone && c.id !== corpId}>{c.name}{c.gone ? ' — 새 계정을 걸 수 없음' : ''}</option>)}</Select></Field>
        <Field label="구분"><Select className="select" sort={false} value={kindKey} disabled={f.edit || !!prefill.ref} onChange={(e) => set({ kind: e.target.value })}>{kinds.some((k) => k.key === kindKey) ? null : <option value={kindKey}>{kindKey ? '목록에 없는 구분' : '구분을 고르세요'}</option>}{kinds.map((k) => <option key={k.key} value={k.key}>{k.name}{k.custom ? ' (사용자)' : ''}</option>)}</Select></Field>
        {f.wiped && <div className="kv-fl w"><Note tone="warn">법인이나 구분을 바꿔 넣던 값을 비웠습니다 — 새로 넣으세요.</Note></div>}
        <Block label="범위 — 어디까지 거나" wide>
          <Seg label="범위" items={items} value={f.scope} onChange={(scope) => set({ scope })} />
          {offs.map((x) => <Note key={x}>{x}</Note>)}
        </Block>
        {f.scope === 'group' && <GroupPick f={g} load={groups} group={group} onPick={(groupId) => set({ groupId })} />}
        {f.scope === 'target' && <TargetPick f={f} load={target} t={t} err={target.err || targetErr} fixed={f.edit || !!prefill.ref} rev={rev} onPick={(x) => set({ ref: x?.ref || '', name: x?.name || '' })} />}
        {own && <Note>이 대상에는 이미 전용 계정 ‘{own.who || '이름 모름'}’ 이 있습니다 — 저장하면 바꿉니다.</Note>}
        <Block label="인증 방식" hint="(이 구분이 받는 것만 켜집니다)" wide><Seg label="인증 방식" items={authItems(auths, t)} value={auth} onChange={(a) => set({ auth: a })} /></Block>
        {auth !== 'token' && <Field label="계정 이름"><input className="input" value={f.username} maxLength={256} autoComplete="off" spellCheck={false} onChange={(e) => set({ username: e.target.value })} /></Field>}
        {auth === 'domain' && <Field label="도메인"><input className="input" value={f.domain} maxLength={253} autoComplete="off" spellCheck={false} onChange={(e) => set({ domain: e.target.value })} /></Field>}
        {(auth === 'password' || auth === 'domain') && <Field label="비밀번호"><input className="input" type="password" value={f.password} maxLength={1024} autoComplete="new-password" placeholder={secretHint} onChange={(e) => set({ password: e.target.value })} /></Field>}
        {auth === 'token' && <Field label="토큰"><input className="input" type="password" value={f.token} autoComplete="new-password" placeholder={secretHint} onChange={(e) => set({ token: e.target.value })} /></Field>}
        {auth === 'ssh-key' && <KeyFields f={f} set={set} rev={rev} onKnown={pickKey} />}
        {(note || spaceText(f.password) || auth === 'domain') && <div className="kv-fl w">{note && <Note>{note}</Note>}{auth !== 'ssh-key' && auth !== 'token' && spaceText(f.password) && <Note tone="warn">{spaceText(f.password)}</Note>}{auth === 'domain' && <Note>도메인 계정은 여러 대에서 거부되면 계정이 잠길 수 있습니다.</Note>}</div>}
        {list && (
          <Block label="허용 기능" wide>
            <FeaturePicker catalog={list} sets={view.featureSets} allowAll={unset} value={unset ? g.features : g.features || []} onChange={(features) => set({ features })} />
            {f.scope === 'target' && <Note>일부만 켜면 나머지 기능은 물려받은 계정을 씁니다(한 대상에 계정 둘).</Note>}
          </Block>
        )}
        <Field label="만료일" hint="(없으면 비움)"><input className="input" type="date" value={f.expires} onChange={(e) => set({ expires: e.target.value })} /></Field><Field label="메모"><input className="input" value={f.note} maxLength={200} placeholder="용도 · 담당" onChange={(e) => set({ note: e.target.value })} /></Field>
        <div className="kv-fl w"><Note>저장할 곳 — <b>{where}</b></Note>{away && <Note tone="warn">{away}</Note>}</div>
        <Field label="본인 OTP"><input className="input" inputMode="numeric" placeholder="6자리" value={f.otp} maxLength={8} autoComplete="one-time-code" onChange={(e) => set({ otp: e.target.value })} /></Field>
        <div className="kv-fl kv-fsave">
          <span className="ssa-acts">
            <button className="btn primary" type="button" disabled={busy || !!issue || waitPick} title={issue || (waitPick ? PICK_FIRST : undefined)} onClick={() => save()}>{busy ? '저장하는 중…' : '저장'}</button>
            <label className="kv-check"><input type="checkbox" checked={verify.on} disabled={verify.locked} onChange={(e) => set({ verify: e.target.checked })} /> 한 대 먼저 확인</label>
            <button className="btn" type="button" disabled={busy} onClick={() => kv.closeForm(prefill.k)}>취소</button>
            {canDelete && !del && <button className="btn kv-danger" type="button" disabled={busy} onClick={() => setDel(true)}>지우기</button>}
          </span>
        </div>
      </div></Lock>
      {verify.why && <Note>{verify.why}</Note>}
      {left && <div className="kv-note w" role="status">{left}</div>}
      {stale && (
        <div className="kv-note w kv-show" role="alert" ref={staleRef}>
          {stale.head && <b>{stale.head} </b>}{stale.text}{!stale.gone && drops && ` ${drops}`}
          {!stale.gone && <span className="ssa-acts kv-pick"><button className="btn" type="button" disabled={busy} onClick={reopen}>지금 값으로 다시 열기</button></span>}
        </div>
      )}
      {issue && !stale && <Note>{issue}{existing && <> <button className="btn btn-sm" type="button" onClick={openExisting}>그 계정 열기</button></>}</Note>}
      {err && <p className="ssa-note kv-show" role="alert" ref={errRef} style={{ color: toneVar('bad') }}>{err}</p>}
      <div className="kv-note w">
        <b>{band.head}</b> {band.text}
        {step?.step === 'pick' && (
          <div className="kv-pick kv-show" role="group" aria-label="먼저 확인할 대상" ref={askRef}>
            <p>{step.text}</p>
            <Pick candidates={step.candidates} other={step.splitOther} value={f.verifyServerId} off={busy} onChange={(verifyServerId) => setF((p) => ({ ...p, verifyServerId }))} />
            <span className="ssa-sub">고른 뒤 ‘저장’ 을 한 번 더 누르세요 — 넣은 OTP 는 아직 쓰지 않았습니다.</span>
          </div>
        )}
        {step?.step === 'ack' && (
          <div className="kv-pick kv-show" role="alert" ref={askRef}>
            <p>{step.warnings.join(' · ')}</p>
            <span className="ssa-acts"><button className="btn" type="button" disabled={busy} onClick={() => save({ ack: true })}>그대로 저장</button><span className="ssa-sub">아니면 비밀번호를 고치세요.</span></span>
          </div>
        )}
      </div>
      {del && !stale && <DeleteBox f={g} target={t} who={f.username} where={where} reload={kv.reload} onCancel={() => setDel(false)} onDone={(text) => { kv.say(text, 'ok'); closeMine(); }} onLate={(text) => kv.say(text, 'bad')} onStale={(text) => { moved(text, '지우지 않았습니다.'); kv.reload(); }} />}
    </section>
  );
}

const PICK_FIRST = '먼저 확인할 대상을 고르세요';
/** 먼저 확인할 한 대 고르기 — 서버가 준 후보 그대로. other — 이 계정으로 옮기면 이 서버만의 비밀번호가 쓰이지 않게 되는 서버(서버 접속 화면과 같은 문구로 저장 전에 말한다 · 막지 않는다). */
export const Pick = ({ candidates, other = null, value, onChange, off = false }) => (<>
  {splitOtherText(other) && <p data-kv-split-other="" style={{ color: toneVar('warn') }}>{splitOtherText(other)}</p>}
  <Select className="select" sort={false} aria-label="먼저 확인할 대상" value={value} disabled={off} onChange={(e) => onChange(e.target.value)}>
    <option value="">{PICK_FIRST}</option>
    {candidates.map((c) => <option key={c.id} value={c.id}>{candidateText(c)}</option>)}
  </Select>
</>);

function GroupPick({ f, load, group, onPick }) {
  const list = load.data?.groups;
  return (
    <Block label="묶음" wide>
      {load.loading && <Note>묶음을 읽는 중…</Note>}
      {!load.loading && (load.err || load.data) && !Array.isArray(list) && <Note tone="bad">{noDot(load.err || load.data?.reason || '묶음을 읽지 못했습니다')} — 어떤 묶음이 있는지 모릅니다.</Note>}
      {Array.isArray(list) && !list.length && <Note>이 법인에 고를 수 있는 묶음이 없습니다.</Note>}
      {Array.isArray(list) && list.length > 0 && (
        <Select className="select" sort={false} aria-label="묶음" value={f.groupId} disabled={f.edit} onChange={(e) => onPick(e.target.value)}>
          <option value="">묶음을 고르세요</option>
          {list.map((g) => <option key={g.groupId} value={g.groupId}>{g.group}{g.has ? ` — 지금 ${g.who || '이름 모름'}` : ' — 계정 없음'} · 대상 {unit(g.targets)}</option>)}
        </Select>
      )}
      {group?.note && <Note>{group.note}</Note>}
    </Block>
  );
}

const PICK_MAX = 30;
function TargetPick({ f, load, t, err, fixed, rev, onPick }) {
  const [q, setQ] = useState('');
  const scope = useLoad(f.ref ? '' : `${PATH}/scope`, { corp: f.corp, kind: f.kind }, rev);
  const found = useMemo(() => targetChoices(scope.data?.rows, q, PICK_MAX), [scope.data, q]); const gap = Array.isArray(scope.data?.gap) ? scope.data.gap : [];
  if (f.ref) {
    const why = ownWhy(t); const edge = edgeNote(t);
    return (
      <Block label="대상" wide>
        <span className="ssa-acts"><b>{t?.name || f.name || f.ref}</b>{t?.addr && <code>{t.addr}</code>}{!fixed && <button className="btn btn-sm" type="button" onClick={() => onPick(null)}>다른 대상</button>}</span>
        {load.loading && <Note>대상을 읽는 중…</Note>}
        {!load.loading && !t && <Note tone="bad">{err || '대상을 찾지 못했습니다(그 사이 지워졌을 수 있습니다).'}</Note>}
        {why && <Note tone="warn">{why}</Note>}{edge && <Note>{edge}</Note>}
        {t?.note && <Note>{t.note}</Note>}
      </Block>
    );
  }
  return (
    <Block label="대상" wide>
      <input className="input" aria-label="대상 찾기" placeholder="이름 · 주소 · 계정으로 찾기" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
      {scope.loading && <Note>대상을 읽는 중…</Note>}
      {scope.err && <Note tone="bad">{scope.err}</Note>}
      {scope.data?.error && <Note tone="bad">{noDot(scope.data.error.reason || '대상 목록을 다 읽지 못했습니다')} — 아래 목록에 빠진 대상이 있을 수 있습니다.</Note>}
      {gap.length > 0 && <Note tone="warn">아직 세지 못한 곳이 있습니다({gap.join(' · ')}) — 아래 목록에 빠진 대상이 있을 수 있습니다.</Note>}
      {scope.data && (
        <ul className="kv-tlist" aria-label="대상 목록">
          {found.items.map((x) => <li key={x.ref}><button type="button" onClick={() => onPick(x)}><b>{x.name}</b> <code>{x.addr}</code> <span className="ssa-sub">{x.who.length ? x.who.join(' · ') : '계정 없음'}{x.edge ? ` · 엣지 ${x.edge}` : ''}</span></button></li>)}
          {!found.items.length && <li className="ssa-sub">{q ? '맞는 대상이 없습니다.' : gap.length || scope.data.error ? '읽은 것 가운데에는 대상이 없습니다.' : '이 법인 · 구분에 대상이 없습니다.'}</li>}
        </ul>
      )}
      {found.total > PICK_MAX && <Note>{num(found.total)}대 가운데 앞 {PICK_MAX}대만 보입니다 — 이름이나 주소로 좁히세요.</Note>}
    </Block>
  );
}

/** SSH 키 — 저장된 키 고르기 · 새 키 넣기(붙여 넣기 · 파일). 새 키는 서버가 형식만 읽어 준다(저장하지 않는다). */
function KeyFields({ f, set, rev, onKnown }) {
  const store = useLoad('/settings/ssh-access', {}, rev);
  const [read, setRead] = useState({ state: '', r: null, err: null }); const gen = useRef(0); const pass = useRef(''); pass.current = f.passphrase;
  const issue = keyTextIssue(f.privateKey); const whole = f.keyMode === 'new' && !issue && keyLooksWhole(f.privateKey);
  const ask = useCallback(async (privateKey, passphrase) => {
    const g = ++gen.current; setRead({ state: 'wait', r: null, err: null });
    let next;
    try { const r = await postJson(KEY_READ_PATH, { privateKey, passphrase }, { timeoutMs: 30_000 }); next = { state: 'done', r, err: null }; }
    catch (e) { next = e?.body?.code ? { state: 'done', r: { ok: false, code: e.body.code, reason: e.body.reason || '' }, err: null } : { state: 'done', r: null, err: e }; }
    if (g === gen.current) setRead(next);
  }, []);
  useEffect(() => {
    gen.current += 1; setRead({ state: '', r: null, err: null });
    if (!whole) return undefined;
    const id = setTimeout(() => ask(f.privateKey, pass.current), 700);   // 붙여 넣는 도중에는 묻지 않는다
    return () => { clearTimeout(id); };
  }, [whole, f.privateKey, ask]);
  useEffect(() => () => { gen.current += 1; }, []);
  const keys = store.data?.keys; const known = f.edit && !f.keyRef && f.keyName ? keyIdByName(keys, f.keyName) : '';
  useEffect(() => { if (known) onKnown(known); }, [known, onKnown]);
  const pickFile = async (e) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    if (file.size > KEY_TEXT_MAX) { setRead({ state: 'done', r: { ok: false, reason: `파일이 너무 큽니다(${KEY_TEXT_MAX / 1024}KB 초과) — 키 파일 하나만 고르세요.` }, err: null }); return; }
    try { set({ privateKey: await file.text() }); } catch { setRead({ state: 'done', r: { ok: false, reason: '파일을 읽지 못했습니다.' }, err: null }); }
  };
  const info = issue ? { tone: 'bad', chip: '읽지 못함', text: issue } : read.state === 'wait' ? { tone: 'muted', chip: '읽는 중', text: '' } : read.state === 'done' ? keyReadText(read.r, read.err) : null;
  const choices = keyChoices(keys, { scope: f.scope, keyRef: f.keyRef, keyName: f.keyName });
  return (
    <>
      <Block label="키"><Seg label="키 고르기" items={[['saved', '저장된 키 고르기'], ['new', '새 키 넣기']]} value={f.keyMode} onChange={(keyMode) => set({ keyMode })} /></Block>
      {f.keyMode === 'saved' ? (
        <Block label="저장된 키" wide>
          {store.loading && <Note>키 목록을 읽는 중…</Note>}
          {(store.err || store.data?.storeUnreadable) && <Note tone="bad">{noDot(store.err || '키 저장소를 읽지 못했습니다')} — 어떤 키가 있는지 모릅니다.</Note>}
          {store.data && !store.data.storeUnreadable && !choices.length && <Note>쓰는 중인 키가 없습니다 — ‘새 키 넣기’ 로 넣거나 키 폴더에 넣으세요.</Note>}
          {choices.length > 0 && <Select className="select" sort={false} aria-label="저장된 키" value={f.keyRef} onChange={(e) => set({ keyRef: e.target.value })}><option value="">키를 고르세요</option>{choices.map((k) => <option key={k.id} value={k.id} disabled={k.off}>{k.text}</option>)}</Select>}
          {choices.some((k) => k.off) && <Note>서버별 폴더의 키는 여러 대에 거는 계정에 쓸 수 없습니다.</Note>}
        </Block>
      ) : (
        <>
          <div className="kv-fl w">
            <span className="kv-lbl" id="kv-pk">개인 키 <span className="ssa-sub">(붙여 넣기 · <label className="kv-file">파일 고르기<input type="file" onChange={pickFile} /></label> — OpenSSH · PEM 형식)</span></span>
            <textarea className="input kv-key" rows={3} aria-labelledby="kv-pk" value={f.privateKey} autoComplete="off" spellCheck={false} placeholder={'(여기에 개인 키를 붙여 넣습니다)\n(붙여 넣은 내용은 저장 뒤 다시 보이지 않습니다)'} onChange={(e) => set({ privateKey: e.target.value })} />
            {info && <span className="ssa-acts" role="status"><Chip tone={info.tone}>{info.chip}</Chip>{info.text && <span className="kv-read">{info.text}</span>}</span>}
          </div>
          <Field label="키 이름"><input className="input" value={f.newKeyName} maxLength={64} autoComplete="off" onChange={(e) => set({ newKeyName: e.target.value })} /></Field>
          <Field label="키 암호"><input className="input" type="password" value={f.passphrase} maxLength={1024} autoComplete="new-password" onChange={(e) => set({ passphrase: e.target.value })} onBlur={() => { if (whole) ask(f.privateKey, f.passphrase); }} /></Field>
        </>
      )}
    </>
  );
}

/**
 * 지우기 — 본인 OTP. 다른 계정으로 옮겨 가는 대상이 있으면 한 대를 골라 먼저 확인하고, 쓸 계정이 없어지는 대상이 있으면 한 번 더 묻는다.
 * onDone(글) — 지워짐(이 칸이 이미 화면에 없어도 부른다 — 부른 쪽은 다른 폼을 닫지 말 것) · onLate(글) — 떠난 뒤에 온 거절 · onStale(글) — 그 사이 바뀐 계정(다시 읽기도 부른 쪽이) · reload — 지운 뒤 · 확인 로그인이 거부된 뒤 다시 읽기.
 */
export function DeleteBox({ f, target = null, who = '', where = '', onDone, onCancel, reload = () => {}, onStale = () => {}, onLate = () => {} }) {
  const [otp, setOtp] = useState(''); const [pick, setPick] = useState(''); const [ask, setAsk] = useState({}); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const lock = useRef(false); const live = useLive();
  const boxRef = useShown(err || ask); const pickRef = useShown(ask.pick, true); const gone = f.scope === 'target' ? goneText(target?.ownGone, true) : ''; const waitPick = !!ask.pick && !pick;
  const go = async () => {
    if (lock.current) return; lock.current = true; setBusy(true); setErr(''); const what = { act: '지우기', who, where: where || target?.name || '' };
    await settle(async () => must(await delJson(deletePath(f, { target, verifyServerId: pick, confirmLosing: !!ask.losing, otp: otp.trim() }), { timeoutMs: 180_000 })), {
      live, what, text: (r, late) => deletedText(r, { scope: f.scope, who: late ? '' : who }), ok: () => {}, say: (text, tone) => (tone === 'bad' ? onLate(text) : onDone(text)), reload,
      no: (s) => {
        if (s.step === 'pick') setAsk((p) => ({ ...p, pick: s })); else if (s.step === 'losing') setAsk((p) => ({ ...p, losing: s })); else { setErr(s.text); setOtp(''); if (s.step === 'reload') onStale(s.text); }
      },
    });
    lock.current = false; if (live()) setBusy(false);
  };
  return (
    <div className="kv-note w kv-show" role="group" aria-label="계정 지우기" ref={boxRef}>
      <b>{who ? `‘${who}’ 계정을 지웁니다.` : '이 계정을 지웁니다.'}</b> 저장된 값도 함께 사라집니다.{gone && ` ${gone}`}
      {ask.losing && <p role="alert">{ask.losing.text}</p>}
      {ask.pick && <div className="kv-pick kv-show" ref={pickRef}><p>{ask.pick.text}</p><Pick candidates={ask.pick.candidates} other={ask.pick.splitOther} value={pick} off={busy} onChange={setPick} /></div>}
      <div className="ssa-acts kv-pick">
        <Otp value={otp} onChange={setOtp} />
        <button className="btn kv-danger" type="button" disabled={busy || waitPick} title={waitPick ? PICK_FIRST : undefined} onClick={go}>{busy ? '지우는 중…' : ask.losing ? '그대로 지우기' : '지우기'}</button>
        <button className="btn" type="button" disabled={busy} onClick={onCancel}>취소</button>
      </div>
      {err && <p role="alert" style={{ color: toneVar('bad') }}>{err}</p>}
    </div>
  );
}

function AuthGuide() {
  return (
    <section className="kv-card" aria-label="인증 방식별 칸">
      <h4>인증 방식을 바꾸면 칸이 바뀝니다</h4>
      <STable className="kv-guide" minWidth={300}>
        <thead><tr><th scope="col">방식</th><th scope="col">입력하는 칸</th><th scope="col">저장 전에 화면이 알려 주는 것</th></tr></thead>
        <tbody>{AUTH_GUIDE.map((x) => <tr key={x.key}><th scope="row">{x.name}</th><td>{x.input}</td><td>{x.tell}</td></tr>)}</tbody>
      </STable>
      <p className="ssa-note">개인 키를 브라우저로 보내고 싶지 않으면 지금처럼 포탈 서버의 키 폴더에 파일을 넣고 이 화면에서 승인하는 길도 그대로 둡니다.</p>
    </section>
  );
}
