/**
 * keyvault/ImportPage.jsx — 설정 › 보안 › 키볼트 › 가져오기(CSV · Excel). 컨펌한 시안 docs/design/key-vault/Import.dc.html — 글과 판정은 importView.js, 행의 판정 · 사유는 서버(keyvault/importPlan.js).
 *
 *  · 파일은 이 탭의 메모리에만 있다(base64). 미리보기 · 적용 때 같은 것을 보내고, 적용이 끝나거나 화면을 떠나면 버린다. 서버는 값을 되돌려주지 않는다.
 *  · 체크 둘 · 기본 기능 · 칸 수 물음의 답(shapeOk — 파일마다 새로)은 판정의 일부다 — 바꾸면 미리보기를 다시 읽고 사람이 넣은 체크(확인 필요)를 지운다.
 *    그때 앞의 미리보기는 끊는다(AbortController) — 답이 오지 않는 요청이 다음 파일을 붙잡지 않게. 끊긴 것은 오류로 말하지 않고, 그래도 늦게 온 답은 버린다(gen). 적용은 끊지 않는다.
 *  · 양식 · 파일 올리기는 CSV 가져오기 권한(data.csv)이 있을 때만 연다. 접속 시험과 대기 지우기는 파일을 다루지 않아 그대로다.
 *  · 접속 시험은 서버에서 돈다. 도는 동안만 2초마다 묻는다 — 화면을 떠나도 계속되고, 돌아오면 이어서 보인다. 시험은 계정을 저장까지 하므로 읽은 상태를 껍데기에 알린다(kv.noteJob — 끝났으면 키볼트의 숫자를 다시 읽는다. 다른 탭에 있는 동안은 JobWatch.jsx 가 묻는다).
 *  · 상태는 키볼트를 다시 읽을 때마다 함께 읽는다(kv.rev) — 적용하는 동안 다른 탭에 다녀온 화면이 적용 전의 상태로 굳지 않게.
 *  · 적용의 답을 받지 못하면 저장됐는지 모른다. 미리보기 → 이력 순서로 다시 읽을 때까지 적용 단추를 열지 않는다(recheck). 서버는 적용을 두 번에 나눠 줄 세운다(판정 → OTP → 저장) — 판정하는 사이 끊기면
 *    첫 미리보기가 저장보다 먼저 답할 수 있어, ‘이력에 없음’ 일 때만 한 번 더 읽는다(첫 미리보기가 도는 동안 저장이 줄에 섰으므로 둘째는 그 뒤에 답한다).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CSV_DENIED_NOTE, canCsv, delJson, downloadFile, fetchJson, postJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import BoldText from '../../components/boldText.jsx';
import Select from '../../components/Select.jsx';
import { saveBlob } from '../../util/saveBlob.js';
import { bufToBase64 } from '../tools/bmOnboardText.js';
import { dateTime } from '../sshAccessText.js';
import { Chip, FeaturePicker, Name, Num, Otp, Warn, errText, must, otpAfter } from './kvParts.jsx';
import { num } from './kvText.js';
import { dropSaid } from './kvNotices.js';
import {
  AUTH_TEXT, BUSY, CHANGES, COLUMN_HELP, LOST, PATHS, SAMPLE, SHAPE, STEPS, TEST_RULES, VERDICTS, applyCount, applyFail, applyText, badCount, busyWait, cutText, doneNote, doneText, fileIssue, holdName, holdText, isPastJob, jobWhen, leftOut, limitText, lostText, modeBlocked,
  okNotes, opensPicker, progressText, readText, resultOf, rowsCount, scopeText, shapeOpen, shapeText, skippedCsv, sumText, templateCorps, templateState, testState, unreadTexts, valueText, verdictOf, waitText,
} from './importView.js';
import './kv-kinds.css';
import './kv-import.css';

const P = '/settings/key-vault/import'; const PAGE = 200; const POLL_MS = 2000; const BUSY_TRIES = 4; const NOTES = 20;
/** 앞의 미리보기를 끊은 뒤 새것을 보내기까지 — 끊는 신호가 서버에 닿아 큰 본문의 자리가 빌 틈(바로 보내면 503 이 한 번 난다). 그 사이의 변경은 마지막 것만 나간다. */
const SETTLE_MS = 300; const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ACCOUNTS = '#/settings/key-vault/accounts';
const Dots = ({ items }) => <ul className="kv-dot">{items.map((x) => <li key={x}><span>{x}</span></li>)}</ul>;

export default function ImportPage({ kv }) {
  const [st, setSt] = useState({ resp: null, err: null }); const gen = useRef(0);
  /** @returns {Promise<object|null>} 읽은 상태(못 읽었으면 null) — 늦게 온 이전 응답은 화면에 싣지 않는다 */
  const load = useCallback(async () => { const g = ++gen.current; try { const r = await fetchJson(P, {}, undefined, { timeoutMs: 60_000 }); if (g === gen.current) setSt({ resp: r, err: null }); return r; } catch (e) { if (g === gen.current) setSt((p) => ({ resp: p.resp, err: e })); return null; } }, []);
  useEffect(() => { load(); return () => { gen.current += 1; }; }, [load, kv.rev]);
  const s = st.resp; const running = !!s?.job?.running; const csvOk = canCsv();
  useEffect(() => { if (!running) return undefined; const t = setTimeout(load, POLL_MS); return () => clearTimeout(t); }, [running, st, load]);
  const { noteJob } = kv; useEffect(() => { if (s) noteJob(s.job || null); }, [s, noteJob]);
  return (
    <div className="kv-k kv-i">
      <div className="kv-k-sec">
        <p className="ssa-note">설정 › 보안{' › '}<a href={ACCOUNTS}>키볼트</a> › 가져오기</p>
        <h3>계정 가져오기 — CSV · Excel</h3>
        <p className="kv-k-soft">법인 · 구분 · 인증 방식을 칸으로 적어 접속 계정을 한꺼번에 넣습니다. 올린 파일은 포탈 서버의 메모리에서만 읽고 디스크에 남기지 않습니다.</p>
      </div>
      {st.err && <ErrorBox error={st.err} />}
      {!csvOk && <Warn>{CSV_DENIED_NOTE}</Warn>}
      {unreadTexts(kv.view).map((x) => <Warn key={x}>{x}</Warn>)}
      <div className="kv-i-steps">{STEPS.map(([t, d], i) => <div key={t} className="kv-i-step"><div className="kv-k-ttl"><Num>{i + 1}</Num><h4>{t}</h4></div><p className="ssa-note">{d}</p></div>)}</div>
      <Template kv={kv} csvOk={csvOk} />
      <Upload kv={kv} s={s} csvOk={csvOk} onDone={load}><TestBox kv={kv} s={s} err={st.err} load={load} /></Upload>
    </div>
  );
}

/* ── ① 양식 ─────────────────────────────────────────────────── */

function Template({ kv, csvOk }) {
  const v = kv.view; const corps = templateCorps(v); const kinds = v.kinds || []; const [pick, setPick] = useState(() => ({ corp: kv.sel?.corp || '', kind: kv.sel?.kind || '' })); const [busy, setBusy] = useState('');
  const corp = (corps.find((c) => c.id === pick.corp) || corps[0])?.id || ''; const kind = (kinds.find((k) => k.key === pick.kind) || kinds[0])?.key || ''; const t = templateState(v, { corp, kind });
  const get = async (id, q, name) => { setBusy(id); try { await downloadFile(`${P}/template?${new URLSearchParams(q)}`, name); } catch (e) { kv.say(`양식을 받지 못했습니다 — ${errText(e)}`, 'bad'); } finally { setBusy(''); } };
  return (
    <section className="kv-k-sec">
      <h4>① 양식</h4>
      <div className="kv-k-filter">
        <label>법인 <Select sort={false} className="select select-sm" value={corp} disabled={!corps.length} onChange={(e) => setPick((p) => ({ ...p, corp: e.target.value }))}>{corps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>
        <label>구분 <Select sort={false} className="select select-sm" value={kind} onChange={(e) => setPick((p) => ({ ...p, kind: e.target.value }))}>{kinds.map((k) => <option key={k.key} value={k.key}>{k.name}</option>)}</Select></label>
        {csvOk && <div className="ssa-acts">
          <button className="btn btn-sm primary" type="button" disabled={!!busy || !t.n} onClick={() => get('fill', { fill: '1', corp, kind }, 'key-vault-targets.xlsx')}>{busy === 'fill' ? '만드는 중…' : t.text}</button>
          <button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => get('xlsx', {}, 'key-vault-template.xlsx')}>빈 양식(Excel)</button>
          <button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => get('csv', { format: 'csv' }, 'key-vault-template.csv')}>빈 양식(CSV)</button>
        </div>}
      </div>
      {t.why && <p className="ssa-note">{t.why}{t.noCorp && <> <a href="#/settings/datacenter-admin">설정 › DataCenter(법인)</a></>}</p>}
      <p className="ssa-note"><BoldText text="채운 양식은 법인 · 구분 · 대상이 이미 들어 있어 계정과 값만 적으면 됩니다. Excel 양식은 값 칸(비밀번호 · 토큰)을 **텍스트 서식**으로 만들어 내려 줍니다 — Excel 이 앞자리 0 을 지우거나 긴 숫자를 지수 표기로, 날짜처럼 생긴 글자를 날짜로 바꾸는 것을 막기 위해서입니다." /></p>
      <div className="kv-k-tw">
        <STable minWidth={860} className="kv-k-table kv-i-help">
          <thead><tr><th>열 이름</th><th>한글 머리글</th><th>필수</th><th>뜻</th><th>예</th></tr></thead>
          <tbody>{COLUMN_HELP.map(([key, ko, must0, text, ex]) => <tr key={key}><th scope="row" className="kv-k-mono">{key}</th><td className="kv-k-nowrap">{ko}</td><td>{must0}</td><td><BoldText text={text} /></td><td className={/[가-힣(]/.test(ex) ? '' : 'kv-k-mono'}>{ex}</td></tr>)}</tbody>
        </STable>
      </div>
      <pre className="kv-i-code" tabIndex={0} aria-label="CSV 예시">{SAMPLE}</pre>
    </section>
  );
}

/* ── ② 파일 · ③ 미리보기 · ④ 적용 ───────────────────────────── */

const NO_OPTS = { overwrite: false, shared: false, features: null, shapeOk: false };
function Upload({ kv, s, csvOk, onDone, children }) {
  const [file, setFile] = useState(null); const [opts, setOpts0] = useState(NO_OPTS); const [plan, setPlan] = useState(null); const [ack, setAck] = useState(() => new Set()); const [note, setNote] = useState(null); const [busy, setBusy] = useState(''); const [otp, setOtp] = useState(''); const [over, setOver] = useState(false);
  const [asked, setAsked] = useState(null);   // 이 파일의 칸 수 물음 — 답한 뒤의 판정에는 물음이 없을 수 있어, 답을 거둘 자리가 남게 들고 있는다
  const [lost, setLost] = useState(null);   // 답을 잃은 적용 { name, before, phase: 'reading' | 'failed' } — 있는 동안에는 적용 단추를 열지 않는다
  const input = useRef(null); const gen = useRef(0); const alive = useRef(true); const flight = useRef(null); const cutAt = useRef(0);   // flight = 답을 기다리는 미리보기의 끊개
  /** 앞의 미리보기를 끊는다 — 세대(gen)를 먼저 올리고 부를 것(그래야 끊긴 요청이 조용히 끝난다). */
  const cut = useCallback(() => { const c = flight.current; if (!c) return; flight.current = null; cutAt.current = Date.now(); c.abort(); }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; gen.current += 1; cut(); }; }, [cut]);
  const now = useRef(NO_OPTS); const setOpts = (o) => { now.current = o; setOpts0(o); };   // 파일을 읽는 동안 바꾼 체크도 미리보기에 실린다
  const limits = s?.limits || { mb: 4, rows: 5000, cell: 1024, cols: 64 }; const block = (s || kv.view)?.writeIssue || null; const n = applyCount(plan, ack); const locked = !csvOk || busy === 'apply' || lost?.phase === 'reading'; const read = readText(plan); const open = shapeOpen(plan, opts); const limit = limitText(plan?.limit);
  const bodyOf = (f, o) => ({ data: f.data, fileName: f.name, overwrite: o.overwrite, shared: o.shared, ...(o.features ? { features: o.features } : {}), ...(o.shapeOk ? { shapeOk: true } : {}) });
  const ask = async (f, o, live, signal) => {
    for (let i = 1; ; i += 1) {
      try { const r = must(await postJson(`${P}/preview`, bodyOf(f, o), { timeoutMs: 120_000, signal })); if (!Array.isArray(r?.rows) || !r.counts) throw new Error('미리보기를 읽지 못했습니다 — 알아볼 수 없는 답이 왔습니다. 다시 고르거나 잠시 뒤 다시 하세요.'); return r; }
      catch (e) { const ms = busyWait(e); if (!ms || i >= BUSY_TRIES || !live()) throw e; setNote({ tone: 'warn', text: BUSY.wait }); await pause(ms); if (!live()) throw e; setNote(null); }
    }
  };
  /** @returns {Promise<boolean>} 읽었는가 */
  const preview = async (f, o) => {
    const g = ++gen.current; const live = () => g === gen.current; cut(); setBusy('preview'); setAck(new Set()); setOtp('');
    const wait = Math.min(SETTLE_MS, cutAt.current + SETTLE_MS - Date.now()); if (wait > 0) { await pause(wait); if (!live()) return false; }
    const c = new AbortController(); flight.current = c;
    try { const r = await ask(f, o, live, c.signal); if (!live()) return false; setPlan(r); if (r.shape) setAsked(r.shape); return true; }
    catch (e) { if (live()) { setPlan(null); setNote(busyWait(e) ? { tone: 'bad', text: BUSY.gaveUp, again: true } : { tone: 'bad', text: errText(e) }); } return false; }
    finally { if (flight.current === c) flight.current = null; if (live()) setBusy(''); }
  };
  const take = async (f) => {
    if (!f || locked) return; const bad = fileIssue(f, limits.mb); const g = ++gen.current; cut(); setPlan(null); setFile(null); setNote(null); setAsked(null); setOpts({ ...now.current, shapeOk: false }); if (input.current) input.current.value = ''; if (bad) { setBusy(''); setNote({ tone: 'bad', text: bad }); return; }
    setBusy('preview'); let data = ''; try { data = bufToBase64(await f.arrayBuffer()); } catch { /* 아래에서 말한다 */ } if (g !== gen.current) return;
    if (!data) { setBusy(''); setNote({ tone: 'bad', text: '파일을 읽지 못했습니다 — 다른 프로그램이 열어 두었으면 닫고 다시 고르세요.' }); return; }
    const x = { name: f.name, data }; setFile(x); await preview(x, now.current);
  };
  const change = (x) => { const o = { ...now.current, ...x }; setOpts(o); setNote(null); if (file) preview(file, o); };
  const clear = () => { gen.current += 1; cut(); setAsked(null); setOpts({ ...now.current, shapeOk: false }); setFile(null); setPlan(null); setAck(new Set()); setOtp(''); setBusy(''); };
  /** 답을 잃은 적용 — 미리보기 → 상태 · 이력 순서로 다시 읽고(없다고 하면 한 번 더 — 머리 주석), 둘 다 읽은 뒤에만 적용 단추를 연다. 파일은 남긴다. */
  const recheck = async (l) => {
    setLost({ ...l, phase: 'reading' }); setNote(null); kv.reload(); let said = '';
    for (let i = 1; i <= 2 && (i === 1 || said === LOST.none); i += 1) {
      const p = !file || await preview(file, now.current); const after = await onDone(); if (!alive.current) { kv.say(`앞서 보낸 적용(${l.name}) — ${LOST.away}`, 'bad'); return; }
      if (!p || !after) { setLost({ ...l, phase: 'failed' }); return; } said = lostText(l.before, after, l.name);
    }
    setLost(null); setNote({ tone: 'warn', text: !file && said === LOST.none ? LOST.noFile : said });
  };
  const apply = async () => {
    setBusy('apply'); setNote(null); const before = s;
    try {
      const r = must(await postJson(`${P}/apply`, { ...bodyOf(file, opts), planSig: plan.planSig, ack: [...ack], otp }, { timeoutMs: 180_000 })); if (r?.ok !== true) throw new Error('알아볼 수 없는 답');
      kv.say(doneNote(r), 'warn'); kv.say(doneText(r), 'ok', 'import-done');   /* 주의가 먼저 — 새 알림은 앞의 성공을 치운다 */ kv.reload(); if (alive.current) { clear(); setOpts(NO_OPTS); onDone(); }
    } catch (e) {
      const x = applyFail(e);
      if (!alive.current) { kv.say(x.unsure ? `앞서 보낸 적용(${file.name}) — ${LOST.away}` : `가져온 계정을 넣지 못했습니다 — ${x.text}`, 'bad'); if (x.unsure) kv.reload(); return; }
      if (x.unsure) { setOtp(''); setBusy(''); recheck({ name: file.name, before }); return; }
      setNote({ tone: 'bad', text: x.text }); setOtp((p) => otpAfter(e, p)); setBusy(''); if (e?.body?.code === 'moved') preview(file, opts); else if (e?.status >= 500) { kv.reload(); onDone(); }
    }
  };
  return (
    <>
      <div className="kv-cols kv-k-two">
        <section className="kv-card">
          <h4>② 파일 올리기</h4>
          <div className={`kv-i-drop${over ? ' on' : ''}`} onDragOver={(e) => { e.preventDefault(); if (!locked) setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer?.files?.[0]); }} onClick={(e) => { if (!locked && opensPicker(e.target)) input.current?.click(); }}>
            <b>{file ? file.name : '고른 파일 없음'}</b>
            <span className="ssa-note">{plan ? `${plan.format === 'xlsx' ? '첫 시트 · ' : ''}${num(plan.rows.length)}행 · ${num(plan.columns)}열 — ` : ''}파일을 끌어 놓거나 눌러서 고릅니다</span>
            <input ref={input} type="file" accept=".csv,.tsv,.txt,.xlsx" hidden onChange={(e) => take(e.target.files?.[0])} />
            <button className="btn btn-sm" type="button" disabled={locked} onClick={() => input.current?.click()}>{busy === 'preview' ? '읽는 중…' : file ? '다른 파일 고르기' : '파일 고르기'}</button>
          </div>
          <fieldset className="kv-i-opts" disabled={locked}>
            <legend className="kv-i-sr">가져오는 방법</legend>
            <label><input type="checkbox" checked={opts.overwrite} onChange={() => change({ overwrite: !opts.overwrite })} /> <span>이미 키볼트에 있는 계정의 값도 파일 값으로 바꿉니다 <span className="ssa-sub">(기본 꺼짐 — 꺼 두면 그 행은 ‘그대로’)</span></span></label>
            <label><input type="checkbox" checked={opts.shared} onChange={() => change({ shared: !opts.shared })} /> <span>구분 전체 · 묶음 행(여러 대상에 걸리는 계정)도 받습니다 <span className="ssa-sub">(기본 꺼짐 — 꺼 두면 대상 한 개짜리 행만)</span></span></label>
            <label><input type="checkbox" checked={!!opts.features} onChange={() => change({ features: opts.features ? null : (s?.featureSets?.[0]?.features || []) })} /> <span>허용 기능 칸이 빈 베어메탈 행의 기본값을 정합니다 <span className="ssa-sub">(꺼 두면 지금 있는 계정은 나눠 둔 기능 그대로 · 새 계정은 대상 한 개짜리 행이면 기능을 나누지 않고, 구분 전체 행이면 화면에서 새로 넣을 때의 기본 기능)</span></span></label>
            {opts.features && <FeaturePicker catalog={s?.features || []} sets={s?.featureSets} value={opts.features} onChange={(features) => change({ features: features.length ? features : opts.features })} />}
          </fieldset>
          <p className="ssa-note">상한: 파일 {limits.mb}MB · {num(limits.rows)}행 · 한 칸 {num(limits.cell)}자 · {num(limits.cols)}열(지금 서버 온보딩 가져오기와 같은 값). 옛 형식 .xls 는 받지 않습니다. CSV 글자 인코딩은 UTF-8 · UTF-16 · EUC-KR 을 알아봅니다.</p>
        </section>
        <section className="kv-card">
          <h4>파일이 지나는 길</h4>
          <Dots items={PATHS} />
          <Warn><b>막지 못하는 것</b> — 비밀번호가 평문으로 적힌 파일은 올린 사람의 PC 에 그대로 남습니다. 포탈은 그 파일을 지울 수 없습니다. 적용이 끝나면 파일을 지우고, 메일 · 메신저로 주고받지 않는 것은 운영 규칙으로 지켜야 합니다.</Warn>
        </section>
      </div>
      {note && <p className={`kv-note kv-i-${note.tone}`} role={note.tone === 'ok' ? 'status' : 'alert'}>{note.text}{note.again && file && <> <button className="btn btn-sm" type="button" disabled={locked || !!busy} onClick={() => { setNote(null); preview(file, now.current); }}>미리보기 다시 읽기</button></>}</p>}
      {lost && <p className="kv-note kv-i-bad" role="alert">{LOST[lost.phase]} {lost.phase === 'failed' && <button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => recheck(lost)}>다시 읽기</button>}</p>}
      {plan && read.text && <p className={read.warn ? 'kv-note w' : 'ssa-note'}>{read.text}</p>}
      {plan && <Preview plan={plan} ack={ack} setAck={setAck} locked={locked || busy === 'preview'} shape={plan.shape || asked} shapeOk={opts.shapeOk} open={open} onShape={() => change({ shapeOk: !opts.shapeOk })} />}
      <section className="kv-k-sec">
        <h4>Excel · CSV 가 값을 바꾸는 경우 — 미리보기가 잡는 것</h4>
        <div className="kv-k-tw">
          <STable minWidth={860} className="kv-k-table kv-i-help">
            <thead><tr><th>일어나는 일</th><th>예</th><th>키볼트가 하는 일</th><th>근거</th></tr></thead>
            <tbody>{CHANGES.map((r) => <tr key={r[0]}><th scope="row">{r[0]}</th>{r.slice(1).map((x, i) => <td key={i} className={i === 2 ? 'ssa-sub' : ''}>{x}</td>)}</tr>)}</tbody>
          </STable>
        </div>
      </section>
      <div className="kv-cols kv-k-two">
        <section className={`kv-card${plan ? ' kv-k-hi' : ''}`}>
          <h4>④ 적용</h4>
          <p className="kv-k-soft">{plan ? <BoldText text={open ? SHAPE.locked : applyText(plan, ack)} /> : '파일을 올려 미리보기를 읽으면 여기서 적용합니다.'}</p>
          {block && <Warn>{block.reason}{modeBlocked(block) && <> <a href="#/settings/secrets">설정 › 보안 › 자격증명 저장 방식</a></>}</Warn>}
          {limit && <Warn>{limit} <button className="btn btn-sm" type="button" disabled={locked || !!busy} onClick={() => preview(file, now.current)}>미리보기 다시 읽기</button></Warn>}
          {(plan || file) && (
            <div className="kv-i-go">
              {!block && plan && <Otp value={otp} onChange={setOtp} placeholder="6자리" />}
              {!block && plan && <button className="btn primary" type="button" disabled={!!busy || !!lost || open || !n || !otp.trim()} onClick={apply}>{busy === 'apply' ? '넣는 중…' : `${num(n)}건 적용`}</button>}
              <button className="btn" type="button" disabled={locked} onClick={() => { clear(); setNote(null); }}>취소</button>
            </div>)}
          <p className="ssa-note">자격증명 저장 방식이 ‘암호화’ 가 아니면 이 버튼은 열리지 않고, 설정 › 보안 › 자격증명 저장 방식으로 가는 안내가 나옵니다.</p>
        </section>
        {children}
      </div>
    </>
  );
}

function Preview({ plan, ack, setAck, locked, shape, shapeOk, open, onShape }) {
  const [shown, setShown] = useState(PAGE); const [only, setOnly] = useState(''); useEffect(() => { setShown(PAGE); setOnly(''); }, [plan]);
  const rows = only ? plan.rows.filter((r) => r.verdict === only) : plan.rows; const skips = plan.counts.skip;
  const flip = (line) => setAck((p) => { const x = new Set(p); if (!x.delete(line)) x.add(line); return x; });
  return (
    <section className="kv-k-sec" aria-busy={locked}>
      <h4>③ 미리보기 — 아직 저장하지 않았습니다</h4>
      <div className="kv-i-sum">
        {VERDICTS.map(([k, t, tone]) => <button key={k} type="button" className="kv-i-pick" aria-pressed={only === k} title={only === k ? '모두 보기' : `${t} 행만 보기`} onClick={() => setOnly(only === k ? '' : k)}><Chip tone={tone}>{t} {num(plan.counts[k])}</Chip></button>)}
        <span className="ssa-note">{sumText(plan)}</span>
        {skips > 0 && <button className="btn btn-sm" type="button" onClick={() => saveBlob(new Blob([skippedCsv(plan)], { type: 'text/csv;charset=utf-8' }), 'key-vault-skipped.csv')}>건너뛴 행만 CSV 로 내려받기(값 제외)</button>}
      </div>
      {(plan.unknownColumns || []).length > 0 && <Warn>알 수 없는 열 {num(plan.unknownColumns.length)}개는 읽지 않았습니다 — {plan.unknownColumns.join(' · ')}</Warn>}
      {shape && <div className="kv-note w kv-i-shape"><b>{shapeText(shape)}</b><span>{SHAPE.why}</span><label><input type="checkbox" checked={shapeOk} disabled={locked} onChange={onShape} /> <span>{SHAPE.ok}</span></label></div>}
      <div className={`kv-k-tw${locked ? ' kv-k-old' : ''}`}>
        <STable minWidth={860} className="kv-k-table kv-i-rows" limit={shown}>
          <thead><tr><th>행</th><th>법인</th><th>구분</th><th>범위 · 대상</th><th>인증 방식</th><th>계정</th><th>값</th><th>판정</th><th>사유</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const [, t, tone] = verdictOf(r.verdict); const [name, n] = scopeText(r); const on = ack.has(r.line);
              return (
                <tr key={r.line}>
                  <td data-sort={r.line}>{r.line}</td><td>{r.corpName || '—'}</td><td>{r.kindName || '—'}</td><th scope="row" data-sort={name}><Name text={name} />{n && <> <Chip tone="warn">{n}</Chip></>}{r.scope === 'target' && r.group && r.name && <span className="ssa-sub kv-k-under">{r.group}</span>}{r.addr && r.addr !== name && <span className="ssa-sub kv-k-under kv-k-mono">{r.addr}</span>}</th>
                  <td>{AUTH_TEXT[r.auth] || '—'}</td><td className="kv-k-mono" data-sort={r.who || '—'}>{r.who ? <Name text={r.who} /> : '—'}</td><td>{valueText(r.value)}</td>
                  <td data-sort={t}>{r.verdict === 'confirm' ? <label className="kv-i-ack"><input type="checkbox" checked={on} disabled={locked || open} onChange={() => flip(r.line)} aria-label={`${r.line}행 넣기`} /> <Chip tone={tone}>{t}</Chip></label> : <Chip tone={tone}>{t}</Chip>}</td>
                  <td>{r.reason || '—'}</td>
                </tr>);
            })}
            {!rows.length && <tr><td colSpan={9}>이 판정의 행이 없습니다.</td></tr>}
          </tbody>
        </STable>
      </div>
      {rows.length > shown && <div className="ssa-acts"><span className="ssa-note">{num(rows.length)}행 가운데 {num(shown)}행을 보입니다(정렬은 전체에서 합니다).</span><button className="btn btn-sm" type="button" onClick={() => setShown((x) => x + 1000)}>더 보기</button></div>}
    </section>
  );
}

/* ── ⑤ 접속 시험 · 대기 ──────────────────────────────────────── */

function TestBox({ kv, s, err, load }) {
  const [busy, setBusy] = useState(''); const [otp, setOtp] = useState(''); const [ask, setAsk] = useState(''); const [shown, setShown] = useState(PAGE);
  const job = s?.job || null; const running = !!job?.running; const t = testState(s, err); const holds = s?.holds || []; const rows = (job?.results || []).filter((r) => r.result !== 'ok'); const bad = Math.max(badCount(job), rows.length); const past = isPastJob(job, s?.history); const cut = cutText(job, rowsCount(rows)); const notes = okNotes(job);
  const send = async (id, fn, fail) => { setBusy(id); try { const r = must(await fn()); if (r?.job) kv.noteJob(r.job); await load(); return true; } catch (e) { kv.say(`${fail} — ${errText(e)}`, 'bad'); setOtp((p) => otpAfter(e, p)); await load(); return false; } finally { setBusy(''); } };   // 실패해도 다시 읽는다 — 다른 창이 이미 시험을 돌리고 있으면 그 진행이 보인다
  const drop = async (h) => { const x = holdText(h); if (await send(h.id, () => delJson(`${P}/holds/${encodeURIComponent(h.id)}?otp=${encodeURIComponent(otp)}`), x.fail)) { setAsk(''); setOtp(''); kv.say(x.done, 'ok'); } };
  const holdRow = (h) => {
    const x = holdText(h);
    return (
      <div key={h.id} className="kv-i-hold">
        <div><b>{holdName(h)}</b> <span className="kv-k-mono">{h.who || AUTH_TEXT[h.auth] || ''}</span> {h.rejected && <Chip tone="bad">거부됨</Chip>}{h.saved && <Chip tone="ok">계정은 저장됨</Chip>}
          {x.head && <span className="kv-k-under">{x.head}</span>}<span className="ssa-sub kv-k-under">{x.note}{h.saved && <> · <a href={ACCOUNTS}>키볼트 계정 열기</a></>}</span>{ask === h.id && x.what && <span className="kv-k-under" role="status">{x.what}</span>}</div>
        {ask === h.id ? <span className="ssa-acts"><Otp value={otp} onChange={setOtp} /><button className="btn btn-sm danger" type="button" disabled={!!busy || running || !otp.trim()} onClick={() => drop(h)}>{x.sure}</button><button className="btn btn-sm" type="button" onClick={() => { setAsk(''); setOtp(''); }}>취소</button></span>
          : <button className="btn btn-sm" type="button" disabled={!!busy || running} onClick={() => { setAsk(h.id); setOtp(''); }}>{x.act}</button>}
      </div>);
  };
  const wait = holds.filter((h) => !h.saved); const hope = wait.some((h) => !h.rejected); const kept = holds.filter((h) => h.saved);
  return (
    <>
    <section className="kv-card">
      <h4>⑤ 적용 뒤 — 접속 시험(원할 때만)</h4>
      <p className="kv-k-soft">들어간 계정은 ‘미확인’ 으로 시작합니다. 다음 주기 수집이 성공하면 저절로 ‘확인됨’ 이 됩니다. 바로 확인하려면 시험을 돌립니다.</p>
      {hope && <Warn>{waitText(s?.limits?.holdDays)}</Warn>}
      <div className="ssa-acts">
        <button className="btn" type="button" disabled={!!busy || running || !t.n} onClick={() => send('test', async () => { const r = await postJson(`${P}/test`, {}); if (r?.ok === true) dropSaid('import-done'); return r; }, '접속 시험을 시작하지 못했습니다')}>{running ? '시험하는 중…' : t.text}</button>
        {running && <button className="btn" type="button" disabled={!!busy || job.stopping} onClick={() => send('stop', () => postJson(`${P}/test/stop`, {}), '멈추지 못했습니다')}>{job.stopping ? '멈추는 중…' : '멈추기'}</button>}
        {!running && t.again && <button className="btn btn-sm" type="button" disabled={!!busy} onClick={async () => { setBusy('read'); await load(); setBusy(''); }}>{busy === 'read' ? '읽는 중…' : '다시 읽기'}</button>}
        {job && <span className="ssa-note"><span role="status">{past && '앞 시험 — '}{progressText(job)}</span> <span className="ssa-sub">({jobWhen(job)})</span></span>}
      </div>
      {t.why && <Warn>{t.why}</Warn>}
      {!running && leftOut(s?.testable).map(([x, tone]) => (tone === 'warn' ? <Warn key={x}>{x}</Warn> : <p key={x} className="ssa-note">{x}</p>))}
      <Dots items={TEST_RULES} />
    </section>
    {(s?.holdsUnreadable || holds.length > 0 || bad > 0 || notes.length > 0) && <section className="kv-k-sec kv-i-wide">
      {s?.holdsUnreadable && <Warn>키볼트 저장소를 읽지 못해 대기 중인 계정이 있는지 모릅니다.</Warn>}
      {wait.length > 0 && <div className="kv-i-holds"><h4>접속 시험을 기다리는 계정 {num(wait.length)}개 — 아직 접속에 쓰이지 않습니다</h4>{wait.map(holdRow)}</div>}
      {kept.length > 0 && <div className="kv-i-holds"><h4>서버 승인만 남은 계정 {num(kept.length)}개 — 계정은 이미 저장돼 있습니다</h4>{kept.map(holdRow)}</div>}
      {notes.length > 0 && <div className="kv-i-holds"><h4>확인됐지만 살펴볼 것 {num(notes.length)}건 <span className="ssa-sub">— {jobWhen(job)}</span></h4>{notes.slice(0, NOTES).map((x, i) => <Warn key={i}>{x}</Warn>)}{notes.length > NOTES && <p className="ssa-note">앞의 {num(NOTES)}건만 보입니다.</p>}</div>}
      {bad > 0 && (
        <><h4>{past ? '앞 접속 시험' : '접속 시험'}에서 확인되지 않은 계정 {num(bad)}개 <span className="ssa-sub">— {jobWhen(job)}</span></h4>{cut && <p className="ssa-note">{cut}</p>}{rows.length > 0 && <div className="kv-k-tw">
          <STable minWidth={760} className="kv-k-table kv-i-res" limit={shown}>
            <thead><tr><th>대상</th><th>법인 · 구분</th><th>계정</th><th>결과</th><th>사유</th></tr></thead>
            <tbody>{rows.map((r, i) => { const [x, tone] = resultOf(r.result, r.kind); return <tr key={i}><th scope="row" data-sort={r.name}><Name text={r.name || '—'} />{r.server && r.server !== r.name && <span className="ssa-sub kv-k-under">{r.server} 에 붙어 봄</span>}</th><td>{r.place}</td><td className="kv-k-mono" data-sort={r.who || '—'}>{r.who ? <Name text={r.who} /> : '—'}</td><td data-sort={x}><Chip tone={tone}>{x}</Chip></td><td>{r.reason || '—'}</td></tr>; })}</tbody>
          </STable>
        </div>}</>)}
      {rows.length > shown && <button className="btn btn-sm" type="button" onClick={() => setShown((x) => x + 1000)}>{num(rows.length - shown)}건 더 보기</button>}
    </section>}
    </>
  );
}
