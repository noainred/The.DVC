/**
 * OsSecurityTool.jsx — 특수 기능 'OS 보안 점검'(v3.78 · 설계 docs/design/os-security · 시안 ① ② ③ ④ ㉔).
 *
 * 1차 범위(결정 35 · 6): 높음 항목 18개 · 이 포탈이 직접 수집하는 vCenter 의 VM · 읽기 전용. 판정 · 저장은 **별도 보안 서비스**(결정 42)가 한다.
 * 화면 규칙(루트 CLAUDE.md):
 *  - 처음 한 번 읽고 버튼으로 다시 읽는다(상시 폴링 없음). 점검이 도는 동안만 진행을 본다(간격은 osSecurityWatch).
 *  - 보안 서비스가 응답하지 않으면 **값을 0 으로 바꾸지 않고** 그 사실과 마지막 응답 시각을 보인다 · 바꾸는 버튼을 잠근다.
 *  - 대상 이름 · 읽은 값 · 설정은 관리자 판본(서버가 정한 detail)만. 그 밖의 계정은 수 · 점수만 본다.
 *  - 늦게 온 이전 응답은 버린다 · 조회 실패 상태로 저장 버튼을 열지 않는다.
 *  - 회차 지켜보기 · 진행 조회의 규칙은 osSecurityWatch.js 의 reduce 하나에 있다 — 여기(useWatch)는 사건을 보내고 결과를 실행만 한다(반증 6회차 뒤 재설계).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJsonStatus } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { fmtAgo, fmtTime } from '../../util/fmt.js';
import { toneVar } from './toneVar.js';
import {
  RESULT_TEXT, RESULT_TONE, SEVERITY_TEXT, STATE_TEXT, WEEKDAYS, MODE_TEXT, SKIP_TEXT,
  scoreText, scoreSort, scoreTone, deltaText, avgDeltaText, skippedText, scheduleText, triggerText, untilState, untilFromDays,
  unreadReasonsText, bytesText, uptimeText, errorText, withUnit, runCountText, supervisorText, supervisorHint, isNotInstalled,
  notInstalledTitle, notInstalledAction, downText, isVersionMismatch, svcVersionMismatch, noScoreText, runStartedText, noTargetsText, requestedCount, RELOADING_TEXT,
  exceptionUntilText, ratioText, judgedText, deltaSort, lastRunTail, headRun, missingTexts, GONE_TEXT, goneText, goneShort, installWhyText,
  runStateText, busyText, retryStoppedText, lifeBasisText, itemBasisText, prunedText, expiredKeepText, svcDiagText, sharedParentText,
  prevScoreText, historyEntryText, resumeText, writeFailText, retryTail, schedSettledText, heldLine, pickAgedText,
} from './osSecurityText.js';
import {
  visibleTabs, fixTab, intField, rangeLabel, targetsCountText, serviceSource, detailWritable, rerunAllowed, rerunBlockedText, msgText,
  syncTabKeys, markVisited, msgPlace, withSavedRev, vcOptions, extStillValid, shownMsg, runBody, writeFailed, runLocked, settingsOutcome, runOutcome, pickRef,
  schedSettle, schedSameAsSent,
} from './osSecurityState.js';
import { initWatch, reduce, timerPlan, runView, pickPending, pickHeld, pickAt, runRetryOf } from './osSecurityWatch.js';
import { portalTimeLabel, mailSlotShort } from './isiduText.js';   // 포탈 시각 표기(브라우저 시간대가 아니라 서버 오프셋으로 — 다음 점검 예정)
import './osSecurity.css';

const TABS = [['overview', '전체 현황'], ['targets', '대상별'], ['checks', '항목별'], ['settings', '설정 · 예외'], ['service', '보안 서비스']];
const n = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x).toLocaleString('ko-KR') : '—');
const Dot = ({ tone }) => <span className="oss-dot" style={{ background: toneVar(tone) }} aria-hidden="true" />;
const Tag = ({ tone, children }) => <span className="oss-tag" style={{ color: toneVar(tone), borderColor: toneVar(tone) }}>{children}</span>;

/** 읽기 — 503(보안 서비스 응답 없음)도 본문을 돌려준다(그 본문에 마지막 응답 시각이 있다). signal: 대체 · 언마운트 때 끊는다. */
async function readJson(path, params, signal) {
  try { return { ok: true, j: await fetchJson(path, params || {}, signal, { retries: 0 }) }; }
  catch (e) { return { ok: false, s: e?.status, j: e?.body || null, e }; }
}

/** 지켜보기 상태 기계가 보내는 두 경로. */
const WATCH_PATH = Object.freeze({ base: '/tools/os-security', svc: '/tools/os-security/service' });
/**
 * 회차 지켜보기 · 진행 조회의 실행기 — 상태는 osSecurityWatch 의 한 객체, 바꾸는 것은 reduce 하나. 여기는 그 결과를 실행만 한다:
 *   out(보낼 요청)을 보내고 같은 경로에 가던 요청은 끊는다(I1) · 응답을 reply 사건으로 돌려준다 · ends 가 오르면 onEnded(끝 처리) · 시계는 timerPlan 으로 건다.
 *   send 는 새 상태를 돌려준다(화면을 떠났으면 null — 그 뒤에 닿은 지금 점검 응답이 요청을 보내지 않는다). 지금 점검 알림의 수명도 상태 기계의 notice 가 정한다.
 * 규칙을 여기에 두지 않는다 — box 는 상태 하나와 실행기 장부(가는 요청의 중단 손잡이 · 살아 있음)뿐이다.
 */
function useWatch(onEnded) {
  const box = useRef(null);
  if (box.current == null) box.current = { s: initWatch(), live: {}, alive: false };
  const [s, setS] = useState(box.current.s);
  const send = useCallback((ev) => {
    const b = box.current;
    if (!b.alive) return null;
    const prev = b.s;
    const next = reduce(prev, { ...ev, now: Date.now() });
    if (next === prev) return prev;
    b.s = next;
    for (const { path, no } of next.out) {
      if (b.live[path]) b.live[path].abort();
      const ctl = new AbortController(); b.live[path] = ctl;
      readJson(WATCH_PATH[path], undefined, ctl.signal).then((r) => {
        if (ctl.signal.aborted) return;
        if (b.live[path] === ctl) b.live[path] = null;
        send({ type: 'reply', path, no, r });
      });
    }
    if (next.ends > prev.ends) onEnded();
    setS(next);
    return next;
  }, [onEnded]);
  useEffect(() => {
    const b = box.current; b.alive = true;
    send({ type: 'open' });
    return () => { b.alive = false; for (const k of Object.keys(b.live)) { if (b.live[k]) b.live[k].abort(); } b.live = {}; };
  }, [send]);
  const plan = timerPlan(s);
  const planKey = plan ? plan.key : null; const planDelay = plan ? plan.delay : 0;
  useEffect(() => {
    if (planKey == null) return undefined;
    const id = setTimeout(() => send({ type: 'tick', key: planKey }), planDelay);
    return () => clearTimeout(id);
  }, [planKey, planDelay, send]);
  return [s, send];
}

export default function OsSecurityTool() {
  const [tab, setTab] = useState('overview');
  const [msg, setMsg] = useState(null);         // { tone, text, seq?, from? } — seq 가 있으면 지금 점검 알림(보이는 동안 · 이미 끝남 글은 상태 기계의 notice — shownMsg) · from 은 누른 상세의 대상 id
  const [reloadKey, setReloadKey] = useState(0); // 탭 내용 새로 읽기 번호 — '다시 읽기' · 회차 끝 · 쓰기 성공에서만 올린다(주기로 돌리지 않음 · 점검 f4)
  const [runBusy, setRunBusy] = useState(false); // '지금 점검' 보내는 중(점검 o7 · f7)
  // 10회차 C4 '정지 대상도 다시 시도'(다음 전체 '지금 점검' 한 번이 게스트 계정 거부로 멈춘 VM 도 시도 — 기본 아니오)는 지켜보기 상태 기계의 pick 이 갖는다:
  // 켜기 · 끄기는 사람의 pick 사건 · 푸는 것은 서버가 그 선택을 실은 회차를 보였을 때(반증 12회차 W12-1 · 계약 C8 — 11회차 판은 202 에서만 풀어 응답을 잃으면 남았다)
  const [targetSel, setTargetSel] = useState(null);   // 대상별의 고른 대상(결과 글을 그 상세에 보이려고 위에서 든다 — 반증 R3)
  const [visited, setVisited] = useState(() => new Set(['overview']));   // 한 번 연 탭은 숨겨 둔다(반증 R14)
  const [tabKeys, setTabKeys] = useState({});
  const refreshTabs = useCallback(() => setReloadKey((k) => k + 1), []);
  // 회차 끝 처리 — 보이는 탭을 다시 읽는다(전체 현황 다시 읽기는 reduce 가 보낸 요청)
  const onEnded = useCallback(() => { refreshTabs(); }, [refreshTabs]);
  const [w, send] = useWatch(onEnded);
  const base = w.base.body;     // GET /tools/os-security(마지막 성공)
  const down = w.base.down;     // 503 본문(보안 서비스 사유만 — 반증 R16)
  const err = w.base.err;       // 처음 읽기 실패 · 403 — 이미 보이는 화면이 있으면 stale 로(반증 R2)
  const stale = w.base.stale;   // { text } 다시 읽기 실패 — 가진 화면을 두고 한 줄로 알린다
  const infoAt = w.base.at;     // base · down 의 요청을 **보낸** 시각(기준 시각 표기)
  const svc = w.svc.body;       // GET /service — 마지막으로 성공한 응답
  const svcAt = w.svc.at;
  const svcFailed = w.svc.failed;
  const rv = runView(w);        // 진행 띠의 상태(지켜보는 동안만 — I6)
  const running = !!rv;
  const rt = runStateText(rv, fmtTime);   // 띠 · 머리 · 지금 점검 설명이 같은 말로(W6-3)
  // 오류 상자의 다시 읽기 — 사람의 동작이라 머리의 다시 읽기처럼 두 경로를 묻는다(반증 10회차 W10-1: 전체 현황만 물어 권한이 돌아와도 /service 403 이 남았다 · I9).
  // 탭 새로 읽기 번호는 올리지 않는다 — 오류 상자 동안 탭은 그려지지 않고, 회복하면 서 있는 탭이 새로 마운트되며 한 번 읽는다(W3-5)
  const reloadFromErr = useCallback(() => send({ type: 'reload' }), [send]);

  const info = base || down;                    // 503 본문에도 detail · canWrite · vcNames · catalog 가 실린다(점검 o4 · f5)
  const detail = !!info?.detail;
  const canWrite = !!info?.canWrite;
  const notInst = isNotInstalled(down);
  const vcName = useCallback((id) => (base?.vcNames || down?.vcNames || {})[id] || id, [base, down]);
  const startRun = useCallback(async (targetIds = null, from = null, fromName = null) => {
    setMsg(null); setRunBusy(true);
    const requested = requestedCount(targetIds);   // 같은 id 는 한 번(서버와 같게 — W4-5)
    try {
      // 보낸 차례(응답의 값이 언제 것인지 — W7-1)와 이 POST 가 '정지 대상도 다시 시도' 를 싣는지 · 그 표지(W12-1 — 서버가 그 회차에 돌려준다)를 상태 기계에 적고
      // 그 값으로 본문을 만든다(선택은 상태 기계의 것 · 표지는 모든 POST 에 POST 마다 새로 — 13회차 메인 결정 ① · 상태 기계는 무작위를 쓰지 않는다)
      const full = !(Array.isArray(targetIds) && targetIds.length > 0);
      const sent = send({ type: 'post', full, ref: pickRef() });
      const body = runBody(targetIds, sent?.post?.retry === true, sent?.post?.ref);
      const r = await sendJsonStatus('/tools/os-security/run', 'POST', body).catch(writeFailed);
      const o = runOutcome(r);                     // writeOutcome 한 벌(W12-2) — 시작 · 시작하지 않음 · 모름(앞단이 넘긴 응답 · 알아볼 수 없는 2xx · 답 없음 · 5xx)
      // 지켜보기 · 진행 조회 · 알림 · 선택의 수명은 reduce 가 정한다(202 · 409 busy → 지켜보지 않을 때만 그 회차를 지켜봄 · 지켜보는 중이면 알림만 묶거나 기다림(W11-2) ·
      // 409 no-targets · 모름 → 진행 조회 한 번 · 선택을 실은 POST 의 202 → 풂). 화면은 글만 그 알림 번호에 둔다
      const st = send({ type: 'run', status: r.status, data: r.data, redirected: !!r.redirected });
      const seq = st && st.notice ? st.notice.seq : null;   // 이 응답이 세운 알림(post 가 앞 알림을 치웠다)
      const useq = st && st.unk ? st.unk.seq : null;        // 결과 모름 알림 — 서버가 그 POST 의 표지를 가진 회차를 보이면 상태 기계가 '확인함' 으로 바꾼다(W13-3)
      // 결과를 모르는 선택 POST 가 있어 이 요청에 선택을 싣지 않았으면(P5 · 메인 결정 ②) 결과 글 끝에 그 사실을
      const tail = (t) => (sent?.post?.held ? heldLine(t) : t);
      if (o === 'ok') setMsg({ tone: 'ok', seq, from, fromName, text: tail(runStartedText(r.data, requested)) });
      else {
        // no-targets 는 그 요청의 사유로(다른 VM 수 '요청하지 않음 N' 을 싣지 않는다 — W3-8) · 세우는 중의 409 busy 는 띠와 같은 말로(W6-3) · 그 밖은 서버 글 ·
        // 결과를 모르면 성공 글을 쓰지 않는다(W12-2)
        const is409 = o === 'refused' && r.status === 409;
        const nt = is409 && r.data?.error === 'no-targets' ? noTargetsText(r.data, requested) : null;
        const text = nt || (is409 ? busyText(r.data) : null) || writeFailText(r, o, '점검을 시작했는지');
        const busy = is409 && r.data?.error === 'busy';
        setMsg({ tone: o === 'unknown' ? 'warn' : 'bad', seq: busy ? seq : o === 'unknown' ? useq : null, from, fromName, text: tail(text) });
      }
    } finally { setRunBusy(false); }
  }, [send]);
  const reloadAll = useCallback(() => { send({ type: 'reload' }); refreshTabs(); }, [send, refreshTabs]);
  const onChanged = useCallback(() => { send({ type: 'reloadBase' }); refreshTabs(); }, [send, refreshTabs]);
  const runLock = runLocked({ down, running, runBusy });   // 지금 점검 · 정지 대상 선택의 같은 잠금(W11-6)
  const tabs = useMemo(() => visibleTabs(TABS, info), [info]);
  // 서 있던 탭이 목록에서 없어졌으면(권한이 실제로 달라짐) 남은 탭으로 — 탭 아래가 빈 화면이 되지 않게
  useEffect(() => { if (info) { const t = fixTab(tab, tabs); if (t !== tab) setTab(t); } }, [info, tab, tabs]);
  // 오류 상자로 바꿀 때 연 탭 기억을 비운다 — 회복하면 보이는 탭만 다시 읽고 나머지는 다시 열 때(W3-5 — 숨긴 탭이 한꺼번에 다시 마운트되며 요청을 보냈다)
  useEffect(() => { if (err) setVisited(new Set()); }, [err]);
  // 연 탭을 기억하고, 새로 읽기 번호는 보이는 탭만 따라간다(숨긴 탭은 다시 열 때 한 번 — 반증 R14)
  // 오류 상자에서 회복할 때(err 가 바뀔 때)도 서 있는 탭을 기억에 넣는다 — 오류 상자로 바꿀 때 기억을 비우므로 회복한 탭이 첫 이동에 언마운트됐다(W4-1)
  useEffect(() => { setVisited((v) => markVisited(v, tab)); setTabKeys((p) => syncTabKeys(p, tab, reloadKey)); }, [tab, reloadKey, err]);
  const keyOf = (k) => (tab === k ? reloadKey : (tabKeys[k] ?? reloadKey));
  const shown = (k) => tab === k || visited.has(k);

  // 처음 읽기 실패만 오류 상자 — ErrorBox 는 다시 시도 prop 을 받지 않는다(일시 미가용 화면의 '다시 시도' 는 페이지 새로고침). 제자리에서 다시 읽는 버튼을 둔다.
  if (err) return <div className="oss"><ErrorBox error={err} /><div className="oss-actions left"><button type="button" className="btn" onClick={reloadFromErr}>다시 읽기</button></div></div>;
  if (!base && !down) return <Loading label="OS 보안 점검을 읽는 중" />;
  const ov = base?.overview;
  const last = headRun(ov?.lastRun, null);
  // 마지막 회차에 '정지 대상도 다시 시도' 가 실렸나 — 보안 서비스의 회차 기록에는 그 칸이 없어 실행기 칸(running · last · recentRefs)에서 같은 id 로(사용자 결정 3 · 없으면 표지 없음)
  const lastRetry = runRetryOf(w, ov?.lastRun);
  const live = shownMsg(msg, w.notice, w.unk);  // 지금 점검 알림은 상태 기계의 notice · unk 가 살아 있을 때만(끝 · 오류 상자 · 바뀜이면 사라짐 · 모름은 확인되면 바뀜)
  // '정지 대상도 다시 시도' 는 그리는 때의 시각으로 시간 상한을 건 값(P6 · 사용자 결정 16회차 — 하루가 지나면 선택을 내림). 누르면 보냄 사건이 누른 때의 시각으로 같은
  // 규칙을 건다 — 그린 글이 '싣지 않습니다' · 내림이었으면 싣지 않는다(반증 14회차 W14-1: 하루 넘게 둔 화면에서 누르면 실렸다)
  const pickNow = Date.now(); const pk = pickAt(w, pickNow);
  const place = msgPlace(live, { tab, targetSel });
  const downLine = downText(down);
  return (
    <div className="oss">
      <div className="oss-head">
        <div className="oss-title">
          <h2>OS 보안 점검</h2>
          <p className="oss-dim">Linux · Windows VM 의 계정 · 원격 접속 · 권한 · 서비스 · 패치 설정을 기준 항목에 맞춰 <b>읽기 전용</b>으로 점검합니다. 설정을 바꾸지 않습니다. 1차는 높음 항목 {withUnit(info?.catalog?.length, '개')} · 이 포탈이 직접 수집하는 vCenter 의 VM 입니다.</p>
        </div>
        <div className="oss-actions">
          {/* 도는 중이면 지금 회차(진행 띠와 같은 말 — runStateText) · 끝난 회차는 '마지막 회차' + 대상 수(한 대상 재점검이 '전 대상 점검' 으로 읽히지 않게) */}
          {rt ? <span className="oss-dim">{rt.head}</span> : last && <span className="oss-dim">{last.label} {fmtTime(last.run.started)} · {triggerText(last.run.trigger)}{retryTail(lastRetry)}{last.tail}</span>}
          <button type="button" className="btn" onClick={reloadAll}>다시 읽기</button>
          {canWrite && <label className="oss-check"><input type="checkbox" checked={pk.on} disabled={runLock} onChange={(e) => send({ type: 'pick', on: e.target.checked })} />정지 대상도 다시 시도</label>}
          {canWrite && <button type="button" className="btn primary" disabled={runLock} onClick={() => startRun()} title={down ? downLine : rt ? rt.title : runBusy ? '보내는 중입니다' : '전 법인의 직접 수집 VM 을 지금 점검합니다'}>{runBusy ? '보내는 중…' : '지금 점검'}</button>}
        </div>
      </div>
      {/* 모바일에는 title 이 없다 — 고른 동안 무엇이 달라지는지 보이는 글로 */}
      {canWrite && pk.on && <p className="oss-dim">{retryStoppedText(true, pickPending(w), pk.lapsed, pickHeld(w, pickNow))}</p>}
      {/* 내린 표지의 회차가 선택을 실었다고 보였으면 그 사실과 '다시 고르면 한 번 더 시도' 를(반증 16회차 W16-1 — 내림 자체는 사용자 결정 16회차 그대로) */}
      {canWrite && !pk.on && pk.aged && <p className="oss-dim">{pickAgedText(pk.agedCarried)}</p>}
      {/* 다시 읽기 실패 — 가진 화면(편집 · 열린 폼 · 서 있던 탭)을 두고, 보이는 값이 언제 것인지 밝힌다(반증 R2) */}
      {stale && <div className="oss-msg oss-stale" role="status" style={{ borderColor: toneVar('warn') }}><span>새로 읽지 못했습니다 — 보이는 값은 {fmtTime(infoAt)} 기준입니다({stale.text})</span><button type="button" className="btn" onClick={reloadAll}>다시 읽기</button></div>}
      {notInst && (
        <div className="oss-down warn" role="alert">
          <b>{notInstalledTitle(down.reason)}</b>
          <span>{notInstalledAction(down.reason)} 지금 점검 · 설정 저장은 잠겼습니다.</span>
          {/* 설치 방법은 '보안 서비스' 탭 한 곳에만(Chromium 판독: 알림과 탭에 같은 안내가 두 번) — 여기서는 그리로 보낸다 */}
          {down.supervisor?.install && tab !== 'service' && <span><button type="button" className="btn" onClick={() => setTab('service')}>설치 방법 보기</button></span>}
        </div>
      )}
      {down && !notInst && (
        <div className="oss-down" role="alert">
          {/* 판 다름은 서버가 준 사유 · 할 일을 그대로(반증 R8 — '응답하지 않습니다 · systemctl status' 로 바뀌어 보였다) */}
          <b>{downLine}</b>
          <span>{down.lastOkAt ? `마지막 응답 ${fmtTime(down.lastOkAt)}(${fmtAgo(down.lastOkAt)}). ` : ''}점검 결과는 보안 서비스에 있어 지금은 보이지 않습니다 — 값을 0 으로 채우지 않았습니다. 지금 점검 · 설정 저장은 잠겼습니다.{isVersionMismatch(down) ? '' : ` ${supervisorHint(down.supervisor || svc?.supervisor)}`}</span>
        </div>
      )}
      {/* 지켜보는 동안 늘 — 도는 중 · 세우는 중 · 진행 모름(진행 수 · 시작 시각을 지어내지 않는다 — W3-2) */}
      {rt && <div className="oss-run" role="status"><Dot tone="warn" /> {rt.band}</div>}
      {place === 'main' && <div className="oss-msg" style={{ borderColor: toneVar(live.tone) }}>{msgText(live, place)}</div>}
      <div className="oss-tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`oss-tab${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'overview' && (ov ? <Overview ov={ov} vcName={vcName} running={rv?.kind === 'run' ? rv.run : rv ? { id: rv.id } : null} lastRetry={lastRetry} /> : <p className="oss-dim">{notInst ? downLine : `${downLine} 그동안 전체 현황을 볼 수 없습니다.`}</p>)}
      {/* 한 번 연 탭은 숨겨 둔다 — 탭을 옮겨도 저장하지 않은 편집 · 열린 폼 · 거르기가 남는다(반증 R14). 숨긴 탭은 새로 읽기 번호를 따라가지 않는다(keyOf). */}
      {shown('targets') && detail && <div className="oss-pane" hidden={tab !== 'targets'}><Targets vcName={vcName} disabled={!!down} canWrite={canWrite} running={running} runTitle={rt?.title} runBusy={runBusy} onRun={startRun} onChanged={onChanged} limits={ov?.limits} reloadKey={keyOf('targets')} sel={targetSel} setSel={setTargetSel} runMsg={place === 'detail' ? live : null} /></div>}
      {shown('checks') && <div className="oss-pane" hidden={tab !== 'checks'}><Checks detail={detail} catalog={info?.catalog || []} vcName={vcName} disabled={!!down} downLine={downLine} reloadKey={keyOf('checks')} /></div>}
      {shown('settings') && canWrite && <div className="oss-pane" hidden={tab !== 'settings'}><Settings disabled={!!down} downLine={downLine} vcName={vcName} onChanged={onChanged} reloadKey={keyOf('settings')} limits={ov?.limits} /></div>}
      {tab === 'service' && <Service svc={svc} svcFailed={svcFailed} svcAt={svcAt} baseService={info?.service} supervisor={info?.supervisor} down={down} />}
    </div>
  );
}

function Overview({ ov, vcName, running, lastRetry }) {
  const t = ov.totals;
  return (
    <div className="oss-grid">
      <div className="oss-kpis">
        <div className="oss-kpi"><span className="l">점검한 대상</span><b>{n(t.ok)}<small>/ {n(t.targets)}대</small></b><span className="s">못 읽음 {n(t.unread)} · 겹침 {n(t.busy)}{t.excluded ? ` · 뺀 대상 ${n(t.excluded)}` : ''}{t.gone ? ` · 범위 밖 ${n(t.gone)}` : ''}</span></div>
        <div className="oss-kpi"><span className="l">평균 점수(통과 ÷ 판정)</span><b>{ov.avg.all == null ? '—' : ov.avg.all}{ov.avg.all == null ? null : <small>/ 100</small>}</b><span className="s">Linux {ov.avg.linux ?? '—'}({n(ov.avg.linuxN)}대) · Windows {ov.avg.windows ?? '—'}({n(ov.avg.windowsN)}대)</span></div>
        <div className="oss-kpi"><span className="l">높음 항목 실패</span><b style={{ color: t.highFail ? toneVar('bad') : undefined }}>{n(t.highFail)}<small>건</small></b><span className="s">대상 {n(t.highFailTargets)}대</span></div>
        <div className="oss-kpi"><span className="l">못 읽음</span><b>{n(t.unread)}<small>대</small></b><span className="s">{unreadReasonsText(ov.unreadReasons) || '없음'} — 통과로 치지 않습니다{t.unreadKnownHighFail ? ` · 그중 지난 판정에서 높음 실패 ${n(t.unreadKnownHighFail)}대` : ''}</span></div>
        <div className="oss-kpi"><span className="l">판정 부족</span><b>{withUnit((t.insufficient ?? 0) + (t.noAdmin ?? 0), '')}<small>대</small></b><span className="s">판정한 항목이 {ratioText(ov.limits?.scoreMinRatio)} 미만 {n(t.insufficient)} · 관리자 아닌 계정으로 읽음 {n(t.noAdmin)} — 점수를 내지 않음{noScoreText(t.noScore)}</span></div>
        <div className="oss-kpi"><span className="l">지난 점검 대비</span><b>{avgDeltaText(ov.delta)}</b><span className="s">두 번 판정된 대상의 평균 변화</span></div>
      </div>
      {(t.excluded > 0 || t.gone > 0) && <p className="oss-dim">위 수에는 {[t.excluded > 0 ? `점검에서 뺀 대상 ${n(t.excluded)}대` : null, t.gone > 0 ? `지금 점검 범위 밖(${GONE_TEXT}) ${n(t.gone)}대` : null].filter(Boolean).join('와 ')}를 넣지 않았습니다 — 대상별 화면의 상태 거르기로 볼 수 있습니다.</p>}
      {ov.lastRun && <p className="oss-dim">마지막 회차: {fmtTime(ov.lastRun.started)} · {triggerText(ov.lastRun.trigger)}{retryTail(lastRetry)}{lastRunTail(ov.lastRun, running)}{resumeText(ov.lastRun, running)}{ov.lastRun.finished ? ` · 끝 ${fmtTime(ov.lastRun.finished)}` : ''}{skippedText(ov.lastRun.skipped) ? ` · 건너뜀: ${skippedText(ov.lastRun.skipped)}` : ''}{typeof ov.lastRun.note === 'string' && ov.lastRun.note.trim() ? ` · ${ov.lastRun.note}` : ''}</p>}
      <section className="oss-card">
        <h3>vCenter 별 <span className="oss-dim">점수 낮은 순</span></h3>
        {ov.byVcenter.length ? (
          <STable minWidth={820} className="oss-t">
            <thead><tr><th>vCenter</th><th>대상</th><th>점검함</th><th>못 읽음</th><th>겹침</th><th>판정 부족</th><th>평균 점수</th><th>높음 실패</th><th>높음 실패 대상</th></tr></thead>
            <tbody>{ov.byVcenter.map((v) => (
              <tr key={v.vcenterId}><td>{vcName(v.vcenterId)}</td><td data-sort={v.targets}>{n(v.targets)}</td><td data-sort={v.ok}>{n(v.ok)}</td><td data-sort={v.unread}>{n(v.unread)}</td><td data-sort={v.busy ?? ''}>{n(v.busy)}</td><td data-sort={v.insufficient}>{n(v.insufficient)}</td>
                <td data-sort={v.avg ?? ''}>{v.avg ?? '—'}</td><td data-sort={v.highFail}>{n(v.highFail)}</td><td data-sort={v.highFailTargets}>{n(v.highFailTargets)}</td></tr>
            ))}</tbody>
          </STable>
        ) : <p className="oss-dim">아직 점검 결과가 없습니다. 관리자가 '지금 점검' 을 누르거나 설정에서 주기 점검을 켜면 채워집니다.</p>}
      </section>
      <p className="oss-dim">지원 종료 판정은 {ov.lifecycle?.label || '내장 표'}를 씁니다{lifeBasisText(ov.lifecycleBasisAt, fmtTime, ov.limits?.lifeRejudgeHours)}. 판정 · 저장은 별도 보안 서비스가 합니다 — 결과는 이 포탈의 다른 DB 와 섞이지 않습니다.</p>
    </div>
  );
}

function Targets({ vcName, disabled, canWrite, running, runTitle, runBusy, onRun, onChanged, limits, reloadKey, sel, setSel, runMsg }) {
  const [vc, setVc] = useState('');
  const [state, setState] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [names, setNames] = useState({});   // 마지막으로 성공한 목록의 vCenter — 목록이 실패해도 거르기가 '전체' 로 보이지 않게(반증 R10)
  const seq = useRef(0);
  const load = useCallback(async () => {
    const my = ++seq.current;
    const r = await readJson('/tools/os-security/targets', { vc, state, q, limit: 500 });
    if (my !== seq.current) return;
    // 실패하면 앞 거르기의 표를 남기지 않는다(거르기는 '못 읽음' 인데 점수 있는 행이 보였다 — 점검 f6)
    if (r.ok) { setData(r.j); setErr(null); setNames(r.j?.vcNames || {}); } else { setData(null); setErr(errorText(r)); }
  }, [vc, state, q]);
  useEffect(() => { const id = setTimeout(load, q ? 300 : 0); return () => clearTimeout(id); }, [load, q, reloadKey]);
  const vcs = useMemo(() => vcOptions(names, vc), [names, vc]);
  return (
    <div className="oss-grid">
      <div className="oss-filters">
        <label className="oss-field"><span>vCenter</span><Select className="select" value={vc} onChange={(e) => setVc(e.target.value)}><option value="">전체</option>{vcs.map((id) => <option key={id} value={id}>{vcName(id)}</option>)}</Select></label>
        <label className="oss-field"><span>상태</span><Select className="select" value={state} sort={false} onChange={(e) => setState(e.target.value)}><option value="">전체</option><option value="highfail">높음 실패 있음</option><option value="unread">못 읽음</option><option value="insufficient">판정 부족</option><option value="noadmin">관리자 아닌 계정</option><option value="noscore">판정할 항목 없음</option><option value="ok">점검함</option><option value="busy">겹침</option><option value="excluded">점검에서 뺀 대상</option><option value="gone">점검 범위 밖</option></Select></label>
        <label className="oss-field grow"><span>찾기(이름)</span><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="대상 이름" /></label>
      </div>
      {err && <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>{err}</div>}
      {/* key — 대상이 바뀌면 상세의 상태(입력 칸 · 알림)를 새로 시작한다(점검 o1 · f2: 앞 대상의 폼이 넘어가 다른 대상에 저장됐다) */}
      {sel && <TargetDetail key={sel} id={sel} vcName={vcName} disabled={disabled} canWrite={canWrite} running={running} runTitle={runTitle} runBusy={runBusy} onClose={() => setSel(null)} onRun={onRun} onChanged={onChanged} limits={limits} reloadKey={reloadKey} runMsg={runMsg?.from === sel ? runMsg : null} />}
      {err ? null : !data ? <Loading label="대상 목록" /> : (
        <>
          <p className="oss-dim">{targetsCountText(data.total, data.rows.length, state)}. 인증 실패한 계정은 계정 잠금을 피하려고 주기 점검에서 다시 시도하지 않습니다 — 계정을 고친 뒤 '이 대상만 다시 점검'.</p>
          <STable minWidth={960} className="oss-t" limit={500}>
            <thead><tr><th>대상</th><th>vCenter</th><th>OS</th><th>점수</th><th>높음 실패</th><th>실패</th><th>못 읽음</th><th>지난 대비</th><th>점검 시각</th><th>사유</th></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.targetId} className={`oss-row${sel === r.targetId ? ' on' : ''}`} onClick={() => setSel(r.targetId)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSel(r.targetId); }}>
                <td className="oss-name"><b>{r.name}</b>{!r.idStable && <span className="oss-dim"> · id 바뀔 수 있음</span>}{r.excluded && <span className="oss-dim"> · 뺀 대상</span>}{r.gone && <span className="oss-dim"> · {goneShort(r.goneReason)}</span>}</td><td>{vcName(r.vcenterId)}</td><td>{r.os === 'windows' ? 'Windows' : 'Linux'}{r.guestOS ? <div className="oss-dim">{r.guestOS}</div> : null}</td>
                <td data-sort={scoreSort(r)}><span style={{ color: toneVar(scoreTone(r)), fontWeight: 700 }}>{scoreText(r)}</span></td>
                <td data-sort={r.highFail ?? ''}>{n(r.highFail)}</td><td data-sort={r.fail ?? ''}>{n(r.fail)}</td><td data-sort={r.unread ?? ''}>{n(r.unread)}</td>
                <td data-sort={deltaSort(r.score, r.prevScore)}>{deltaText(r.score, r.prevScore)}</td><td data-sort={r.at}>{fmtTime(r.at)}</td><td className="oss-wrap">{r.state === 'ok' ? (r.reason || '') : `${STATE_TEXT[r.state] || r.state} — ${r.reason}`}</td>
              </tr>
            ))}</tbody>
          </STable>
        </>
      )}
    </div>
  );
}

/** 열리면 그 칸으로 스크롤 — 표가 길면(500줄) 상세 · 고르기 칸이 화면 밖에 열려 누른 사람이 보지 못했다(Chromium 판독). */
function useScrollIntoView(dep) {
  const ref = useRef(null);
  useEffect(() => { if (dep && ref.current?.scrollIntoView) ref.current.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [dep]);
  return ref;
}

function TargetDetail({ id, vcName, disabled, canWrite, running, runTitle, runBusy, onClose, onRun, onChanged, limits, reloadKey, runMsg }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState(null);   // { kind:'exception'|'exclude', checkId?, reason, days }
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);  // 저장 보내는 중(점검 o7 · f7)
  const [loading, setLoading] = useState(false);   // 새로 읽는 중 — 그동안 저장을 잠근다(옛 판으로 409 — 반증 2회차 N2)
  const seq = useRef(0);
  const box = useScrollIntoView(id);
  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    const r = await readJson('/tools/os-security/target', { id });
    if (my !== seq.current) return;
    setLoading(false);
    if (r.ok) { setD(r.j); setErr(null); } else setErr(errorText(r));
  }, [id]);
  // 처음 · 새로 읽기 번호가 오를 때(다시 읽기 · 회차 끝 · 쓰기 성공 — 점검 f4 ②). 대상이 바뀌면 key 로 새 인스턴스가 된다.
  useEffect(() => { load(); }, [load, reloadKey]);
  const submit = useCallback(async () => {
    if (!form || busy) return;
    setBusy(true);
    try {
      // 설정 판은 상세가 싣는다(5축 3-3 — 예전에는 rev 하나를 얻으려고 후보 2만 대가 든 설정 전체를 읽었다). 그사이 남이 저장했으면 409 → 새로 읽는다.
      let rev = d?.rev;
      if (!Number.isSafeInteger(rev)) { const s = await readJson('/tools/os-security/settings'); if (!s.ok) { setNote({ tone: 'bad', text: errorText(s) }); return; } rev = s.j.config.rev; }
      const until = untilFromDays(form.days, Date.now(), limits?.maxDays);
      if (!until) { setNote({ tone: 'bad', text: `기한은 1 ~ ${limits?.maxDays || 365}일입니다` }); return; }
      const req = form.kind === 'exception'
        ? { op: 'exception-add', rev, targetId: id, name: d?.name, vcenterId: d?.vcenterId, checkId: form.checkId, reason: form.reason, until }
        : { op: 'exclude-add', rev, targetId: id, name: d?.name, vcenterId: d?.vcenterId, reason: form.reason, until };
      const r = await sendJsonStatus('/tools/os-security/settings', 'PUT', { req }).catch(writeFailed);
      const o = settingsOutcome(r);   // writeOutcome 한 벌(반증 12회차 W12-2 — 200 이면 본문 · 넘김을 보지 않고 '등록했습니다' 로 읽었다)
      if (o === 'ok') {
        // 응답의 새 판을 바로 쓴다 — 다시 읽기가 오기 전에 누른 다음 저장이 옛 판으로 가 409 가 났다(반증 R5)
        setD((x) => withSavedRev(x, r.data));
        setNote({ tone: 'ok', text: `${form.kind === 'exception' ? '예외를 등록했습니다 — 바로 적용됩니다(다시 점검하지 않아도)' : '점검에서 뺐습니다 — 집계에서 빠지고, 기한이 지나도 저절로 다시 넣지 않습니다'}${prunedText(r.data?.prunedExceptions, limits?.exceptionKeepDays)}` }); setForm(null); onChanged?.();
      }
      // 결과를 모르면 폼을 두고 성공 글을 쓰지 않는다 — 다시 읽기로 확인(읽기가 같은 앞단에 막히면 폼까지 잃으므로 스스로 다시 읽지 않는다)
      else { setNote({ tone: o === 'unknown' ? 'warn' : 'bad', text: writeFailText(r, o, '저장됐는지') }); if (r.status === 409) await load(); }
    } finally { setBusy(false); }
  }, [form, busy, id, d, load, onChanged, limits]);
  const writable = detailWritable({ d, err, disabled, busy, loading });
  const rerunWhy = rerunBlockedText(d);   // 범위 밖 · 뺀 대상은 서버가 반드시 거절한다 — 잠그고 이유를 보이는 글로(반증 R17 · 모바일에는 title 이 없다)
  const items = useMemo(() => {
    const order = { fail: 0, unread: 1, exception: 2, pass: 3, na: 4 };
    return (d?.items || []).slice().sort((a, b) => (order[a.result] ?? 9) - (order[b.result] ?? 9));
  }, [d]);
  return (
    <section ref={box} className="oss-card oss-detail" aria-label="대상 상세">
      <div className="oss-detail-head">
        <div className="oss-title"><h3>{d?.name || '…'}</h3>{d && <span className="oss-dim">{vcName(d.vcenterId)} · {d.os === 'windows' ? 'Windows' : 'Linux'}{d.guestOS ? ` · ${d.guestOS}` : ''} · 점검 {fmtTime(d.at)}{d.ms != null ? ` (걸린 시간 ${Math.round(d.ms / 1000)}초)` : ''}{d.admin === false ? ' · 관리자 아닌 계정으로 읽음' : ''}</span>}</div>
        <div className="oss-actions">
          {/* 뺀 대상에는 열지 않는다 — 회차에서 건너뛰어 대상 0대 회차가 생겼다(점검 f18). 범위 밖은 잠그고 이유를 아래에(반증 R17) */}
          {canWrite && !d?.exclusion && <button type="button" className="btn" disabled={!rerunAllowed({ d, err, disabled, busy: busy || runBusy, running })} title={rerunWhy || (running ? runTitle : undefined)} onClick={() => onRun([id], id, d?.name)}>이 대상만 다시 점검</button>}
          {canWrite && !d?.exclusion && <button type="button" className="btn" disabled={!writable} onClick={() => setForm({ kind: 'exclude', reason: '', days: '30' })}>점검에서 빼기…</button>}
          <button type="button" className="btn" onClick={onClose}>닫기</button>
        </div>
      </div>
      {err && <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>{err}</div>}
      {note && <div className="oss-msg" style={{ borderColor: toneVar(note.tone) }}>{note.text}</div>}
      {/* 여기서 누른 '이 대상만 다시 점검' 의 결과(시작 · 거절) — 머리 알림은 화면 위로 밀려 보이지 않았다(반증 R3) */}
      {runMsg && <div className="oss-msg" role="status" style={{ borderColor: toneVar(runMsg.tone) }}>{runMsg.text}</div>}
      {canWrite && !d?.exclusion && rerunWhy && <p className="oss-dim">‘이 대상만 다시 점검’ 을 잠갔습니다 — {rerunWhy}</p>}
      {d?.exclusion && <div className="oss-msg" style={{ borderColor: toneVar('warn') }}>점검에서 뺀 대상입니다 — {d.exclusion.reason} · {untilState(d.exclusion.until, Date.now()).text} · 집계에 넣지 않습니다</div>}
      {d?.gone && <div className="oss-msg" style={{ borderColor: toneVar('warn') }}>{goneText(d.goneReason, d.goneAt ? fmtTime(d.goneAt) : '')} — 집계에 넣지 않고 마지막 결과만 남겨 둡니다.</div>}
      {form && (
        <div className="oss-form">
          <b>{form.kind === 'exception' ? `예외 등록 — ${form.checkId}` : '점검에서 빼기'}</b>
          <label className="oss-field grow"><span>사유(필수)</span><input className="input" value={form.reason} maxLength={200} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
          <label className="oss-field"><span>기한(일 · 1 ~ {limits?.maxDays || 365})</span><input className="input" inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
          <div className="oss-actions"><button type="button" className="btn primary" disabled={!writable || form.reason.trim().length < 2 || !untilFromDays(form.days, Date.now(), limits?.maxDays)} onClick={submit}>{busy ? '저장하는 중…' : '저장'}</button><button type="button" className="btn" onClick={() => setForm(null)}>취소</button></div>
          {loading && d && <span className="oss-dim">{RELOADING_TEXT}</span>}
          <span className="oss-dim">{form.kind === 'exclude' ? '빼면 어느 판정에도 넣지 않고 따로 셉니다. 기한이 지나면 알리고 날짜 지남으로 세지만 저절로 다시 넣지 않습니다.' : '예외는 점수의 분모에서 빠집니다. 기한이 지나면 원래 결과로 돌아갑니다.'}</span>
        </div>
      )}
      {!d ? (!err && <Loading label="대상 상세" />) : (
        <>
          <div className="oss-kpis small">
            <div className="oss-kpi"><span className="l">점수</span><b style={{ color: toneVar(scoreTone(d)) }}>{scoreText(d)}</b><span className="s">{judgedText(d)}{prevScoreText(d.prevScore, d.prevAt, fmtTime)}</span></div>
            <div className="oss-kpi"><span className="l">실패 · 못 읽음 · 해당 없음 · 예외</span><b>{n(d.fail)} · {n(d.unread)} · {n(d.na)} · {n(d.exception)}</b><span className="s">{d.state === 'ok' ? '' : `${STATE_TEXT[d.state] || d.state} — ${d.reason}`}</span></div>
          </div>
          {/* 못 읽은 · 겹친 회차여도 지난 판정의 실패를 숨기지 않는다(5축 1-8) */}
          {d.lastJudged?.items?.length > 0 && <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>지난 판정({fmtTime(d.lastJudged.at)})의 실패 {n(d.lastJudged.items.length)}건 — {d.lastJudged.items.map((i) => `${i.title}${i.severity === 'high' ? '(높음)' : ''}`).join(' · ')}. 이번에는 읽지 못해 고쳐졌는지 모릅니다.</div>}
          <div className="oss-items">
            {items.map((it) => (
              <details key={it.id} className="oss-item" open={it.result === 'fail'}>
                <summary><Tag tone={RESULT_TONE[it.result]}>{RESULT_TEXT[it.result] || it.result}</Tag><b>{it.title}</b><span className="oss-dim">{it.id} · {SEVERITY_TEXT[it.severity] || it.severity}{it.newFail ? ' · 새로 실패' : ''}</span></summary>
                <dl className="oss-kv">
                  <dt>읽은 값</dt><dd>{it.observed ?? (it.reason ? `— (${it.reason})` : '—')}</dd>
                  <dt>기대 값</dt><dd>{it.expected}</dd>
                  {itemBasisText(it.lifeBasisAt, d.at, fmtTime, limits?.lifeRejudgeHours) && <><dt>판정 기준</dt><dd>{itemBasisText(it.lifeBasisAt, d.at, fmtTime, limits?.lifeRejudgeHours)}</dd></>}
                  {it.result === 'exception' && <><dt>예외</dt><dd>원래 결과 {RESULT_TEXT[it.underlying] || it.underlying} · {exceptionUntilText(it.exceptionUntil, Date.now())}</dd></>}
                  <dt>왜</dt><dd>{it.why}</dd>
                  <dt>조치 방법</dt><dd>{it.fix}</dd>
                  <dt>읽는 방법</dt><dd>{it.readHow}</dd>
                  <dt>기준</dt><dd>{(it.basis || []).join(' · ')}</dd>
                </dl>
                {canWrite && (it.result === 'fail' || it.result === 'pass') && <button type="button" className="btn" disabled={!writable} onClick={() => setForm({ kind: 'exception', checkId: it.id, reason: '', days: '90' })}>예외 등록(만료일 필수)…</button>}
              </details>
            ))}
          </div>
          <p className="oss-dim">읽은 값에는 설정 줄 · 개수 · 이름만 싣습니다 — 암호 해시 · 키 · 파일 본문은 대상 밖으로 가져오지 않습니다.{d.ignored ? ` 해석하지 못한 출력 줄 ${n(d.ignored)}개는 버렸습니다.` : ''}</p>
          {/* 끊긴 회차 · 지금의 '지난 점검' 으로 견준 줄을 밝힌다(반증 11회차 S11-1 — 칸이 없는 응답은 표지 없이). 이름은 '점검 이력' — 이번 판정도 든 목록이라
              점수 칸의 '지난 점검(견준 판정)' 과 같은 낱말이면 어느 것을 견줬는지 헷갈렸다(Chromium 판독) */}
          {d.history?.length > 1 && <p className="oss-dim">점검 이력: {d.history.slice(0, 6).map((h) => historyEntryText(h, fmtTime, d.state === 'ok')).join(' · ')} — 각 회차의 판정(지금 예외는 얹지 않음)</p>}
        </>
      )}
    </section>
  );
}

function Checks({ detail, catalog, vcName, disabled, downLine, reloadKey }) {
  const [os, setOs] = useState('linux');
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState(null);
  const [one, setOne] = useState(null);
  // 처음 · 새로 읽기 번호가 오를 때(다시 읽기 · 회차 끝 · 쓰기 성공 — 점검 f4 ③: 한 번 503 을 받으면 서비스가 돌아와도 그 글이 남았다)
  useEffect(() => {
    let live = true;
    readJson('/tools/os-security/checks').then((r) => { if (!live) return; if (r.ok) { setData(r.j); setErr(null); } else { setData(null); setErr(errorText(r)); } });
    return () => { live = false; };
  }, [reloadKey]);
  const oneSeq = useRef(0);
  useEffect(() => {
    const my = ++oneSeq.current;
    // 고른 항목이 바뀌면 앞 항목의 본문을 비운다 — 응답 전까지 새 제목 아래 앞 항목의 본문이 보였다(점검 o12 · f11)
    setOne(null);
    if (!sel || !detail) return;
    readJson('/tools/os-security/check', { id: sel }).then((r) => { if (my === oneSeq.current) setOne(r.ok ? r.j : { error: errorText(r) }); });
  }, [sel, detail, reloadKey]);
  const rows = useMemo(() => (data?.checks || []).filter((c) => c.os === os), [data, os]);
  const checkBox = useScrollIntoView(sel);
  const cat = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  if (err) return <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>{err}</div>;
  if (!data) return disabled ? <p className="oss-dim">{downLine}</p> : <Loading label="항목별" />;
  return (
    <div className="oss-grid">
      <div className="oss-actions left">
        {[['linux', 'Linux'], ['windows', 'Windows']].map(([k, l]) => <button key={k} type="button" className={`btn${os === k ? ' primary' : ''}`} onClick={() => { setOs(k); setSel(null); }}>{l} {n(data.checks.filter((c) => c.os === k).length)}</button>)}
        <span className="oss-dim">점검한 대상 {n(data.targets)}대 기준 · 못 읽음이 많은 항목은 실패 수만 보고 판단하지 마세요</span>
      </div>
      <STable minWidth={860} className="oss-t">
        <thead><tr><th>번호</th><th>항목</th><th>영역</th><th>심각도</th><th>통과</th><th>실패</th><th>못 읽음</th><th>해당 없음</th><th>예외</th><th>새로 실패</th></tr></thead>
        <tbody>{rows.map((c) => (
          <tr key={c.id} className={`oss-row${sel === c.id ? ' on' : ''}`} onClick={() => setSel(c.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setSel(c.id); }}>
            <td className="mono">{c.id}</td><td><b>{c.title}</b></td><td>{c.areaLabel}</td><td>{SEVERITY_TEXT[c.severity]}</td>
            <td data-sort={c.pass}>{n(c.pass)}</td><td data-sort={c.fail}><span style={{ color: c.fail ? toneVar('bad') : undefined, fontWeight: c.fail ? 700 : 400 }}>{n(c.fail)}</span></td>
            <td data-sort={c.unread}>{n(c.unread)}</td><td data-sort={c.na}>{n(c.na)}</td><td data-sort={c.exception}>{n(c.exception)}</td><td data-sort={c.newFail}>{n(c.newFail)}</td>
          </tr>
        ))}</tbody>
      </STable>
      {sel && (
        <section ref={checkBox} className="oss-card">
          <div className="oss-detail-head"><div className="oss-title"><h3>{cat.get(sel)?.title || sel}</h3><span className="oss-dim">{sel}</span></div><div className="oss-actions"><button type="button" className="btn" onClick={() => setSel(null)}>닫기</button></div></div>
          {!detail && <p className="oss-dim">실패한 대상 목록은 관리자만 볼 수 있습니다.</p>}
          {detail && !one && <Loading label="항목 상세" />}
          {one?.error && <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>{one.error}</div>}
          {one?.check && (
            <>
              <dl className="oss-kv"><dt>기대 값</dt><dd>{one.check.expected}</dd><dt>왜</dt><dd>{one.check.why}</dd><dt>조치 방법</dt><dd>{one.check.fix}</dd><dt>읽는 방법</dt><dd>{one.check.readHow}</dd><dt>기준</dt><dd>{one.check.basis.join(' · ')}</dd></dl>
              {one.observedTop.length > 0 && <p className="oss-dim">실패한 대상의 읽은 값: {one.observedTop.map((o) => `${o.value || '—'} ${n(o.n)}`).join(' · ')}</p>}
              <STable minWidth={640} className="oss-t" limit={500}>
                <thead><tr><th>vCenter</th><th>실패</th></tr></thead>
                <tbody>{one.byVcenter.map((v) => <tr key={v.vcenterId}><td>{vcName(v.vcenterId)}</td><td data-sort={v.fail}>{n(v.fail)}</td></tr>)}</tbody>
              </STable>
              <STable minWidth={720} className="oss-t" limit={500}>
                <thead><tr><th>대상</th><th>vCenter</th><th>읽은 값</th><th>새로 실패</th><th>점검 시각</th></tr></thead>
                <tbody>{one.failing.map((f) => <tr key={f.targetId}><td><b>{f.name}</b></td><td>{vcName(f.vcenterId)}</td><td>{f.observed ?? '—'}</td><td>{f.newFail ? '예' : ''}</td><td data-sort={f.at}>{fmtTime(f.at)}</td></tr>)}</tbody>
              </STable>
              {one.failingTruncated && <p className="oss-dim">실패한 대상이 많아 {n(one.failing.length)}대까지 보였습니다.</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}

/** 설정의 주기 편집 칸 — 수 칸은 친 글자 그대로(글자로) 둔다(점검 o14 · f14). */
const schedOf = (c) => ({ enabled: c.enabled, weekday: c.schedule.weekday, hour: c.schedule.hour, concurrency: String(c.concurrency ?? ''), targetTimeoutSec: String(c.targetTimeoutSec ?? '') });

function Settings({ disabled, downLine, vcName, onChanged, reloadKey, limits }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  const [note, setNote] = useState(null);
  const [sched, setSched] = useState(null);
  const [edited, setEdited] = useState(false);   // 저장하지 않은 주기 편집 — 다시 읽기가 덮지 않는다(점검 f15)
  const editedRef = useRef(false);
  const [saving, setSaving] = useState(false);   // 보내는 중 — 같은 판(rev)으로 두 번 보내 409 가 뜨던 것(점검 o7 · f7)
  const [pickVc, setPickVc] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [pickQ, setPickQ] = useState('');
  const [ext, setExt] = useState(null);   // { id, reason, days }
  const [loading, setLoading] = useState(false);   // 새로 읽는 중 — 그동안 쓰기 버튼을 잠근다(숨긴 탭에서 돌아와 옛 판으로 409 — 반증 2회차 N2)
  const seq = useRef(0);
  // 결과를 모르는 주기 설정 저장 { req: 보낸 값, after: 그 모름 응답을 받은 때 마지막으로 보낸 읽기 번호 } — 그 **뒤에 보낸** 읽기와 견줘 '저장하지 않은 바꿈' · 모름 글을
  // 바로잡는다(반증 13회차 W13-4 — 한 번 견주고 비운다 · 14회차 W14-2: 저장이 가는 동안 보낸 읽기(옛 값)로 견줘 '지금 서버 값' 을 틀리게 말하고 기억을 비웠다 — W13-2 처럼 보낸 차례로 가른다)
  const unknownSched = useRef(null);
  const schedNow = useRef(null); schedNow.current = sched;   // 읽기가 끝난 때의 칸(그 뒤에 더 고쳤나 — load 는 칸이 바뀌어도 다시 만들지 않는다)
  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    const r = await readJson('/tools/os-security/settings');
    if (my !== seq.current) return;
    setLoading(false);
    if (r.ok) {
      setS(r.j); setErr(null);
      const u = unknownSched.current; const cmp = schedSettle(u, my, r.j?.config);
      if (cmp) {
        unknownSched.current = null;
        const later = cmp === 'same' && editedRef.current && !schedSameAsSent(schedNow.current, u.req);
        if (cmp === 'same' && !later) { editedRef.current = false; setEdited(false); }
        setNote({ tone: cmp === 'same' ? 'ok' : 'warn', text: schedSettledText(cmp, { later, cfg: r.j.config, offsetMin: r.j.offsetMin }) });
      }
      if (!editedRef.current) setSched(schedOf(r.j.config));
    } else { setS(null); setErr(errorText(r)); }
  }, []);
  useEffect(() => { load(); }, [load, reloadKey]);
  const editSched = useCallback((patch) => { editedRef.current = true; setEdited(true); setSched((x) => ({ ...x, ...patch })); }, []);
  const revertSched = useCallback(() => { editedRef.current = false; setEdited(false); unknownSched.current = null; if (s?.config) setSched(schedOf(s.config)); }, [s]);
  const busyRef = useRef(false);
  const put = useCallback(async (req, okText, { schedule = false } = {}) => {
    if (busyRef.current || !s?.config) return false;
    busyRef.current = true; setSaving(true); setNote(null); unknownSched.current = null;
    try {
      const r = await sendJsonStatus('/tools/os-security/settings', 'PUT', { req: { ...req, rev: s.config.rev } }).catch(writeFailed);
      const o = settingsOutcome(r);   // writeOutcome 한 벌(반증 12회차 W12-2 — 앞단이 303 으로 넘긴 PUT 이 같은 주소의 GET 200 을 받아 '저장했습니다' 가 떴다)
      if (o === 'ok') {
        if (schedule) { editedRef.current = false; setEdited(false); }
        // 응답의 새 판을 바로 쓴다 — 다시 읽기가 끝나기 전에 누른 다음 저장이 옛 판으로 가지 않게
        if (r.data?.config && typeof r.data.config === 'object') { setS((x) => (x ? { ...x, config: r.data.config } : x)); if (schedule) setSched(schedOf(r.data.config)); }
        setNote({ tone: 'ok', text: `${okText}${prunedText(r.data?.prunedExceptions, limits?.exceptionKeepDays)}` });
        onChanged?.();   // 전체 현황 · 이 탭을 다시 읽는다(새로 읽기 번호)
        return true;
      }
      // 결과를 모르면 편집 · 폼을 두고(저장하지 않은 바꿈 표시도) 성공 글을 쓰지 않는다 — 다시 읽기로 확인(주기 설정이면 다음 읽기가 보낸 값과 견준다 — W13-4)
      if (o === 'unknown' && schedule) unknownSched.current = { req, after: seq.current };
      setNote({ tone: o === 'unknown' ? 'warn' : 'bad', text: writeFailText(r, o, '저장됐는지') });
      if (r.status === 409) await load();
      return false;
    } finally { busyRef.current = false; setSaving(false); }
  }, [s, load, onChanged, limits]);
  const now = Date.now();
  const cands = useMemo(() => (s?.candidates || []).filter((c) => c.vcenterId === pickVc && (!pickQ || c.name.toLowerCase().includes(pickQ.toLowerCase()))), [s, pickVc, pickQ]);
  const pickBox = useScrollIntoView(pickVc);
  const extBox = useScrollIntoView(ext?.id);
  // 연장 폼의 빼기 항목이 목록에서 사라지면(풀기 · 남이 풂) 폼을 닫는다 — 남으면 없는 id 로 보냈다(반증 R13)
  const exclusions = s?.config?.exclusions;
  useEffect(() => { if (ext && exclusions && !extStillValid(ext, exclusions)) setExt(null); }, [ext, exclusions]);
  if (err) return <div className="oss-msg" style={{ borderColor: toneVar('bad') }}>{err}</div>;
  if (!s || !sched) return disabled ? <p className="oss-dim">{downLine} 설정을 읽지 못해 저장할 수 없습니다.</p> : <Loading label="설정" />;
  const cfg = s.config;
  const lock = disabled || saving || loading;   // 쓰기 버튼 공통 잠금 — 새로 읽는 중에도(옛 판으로 409 — 반증 2회차 N2)
  // 수 칸 범위는 API 값(GET /settings 의 limits) — 없으면 정수만 보고 범위는 서버가 거절 글로 알린다
  const conc = intField(sched.concurrency, s.limits?.concurrency);
  const tmo = intField(sched.targetTimeoutSec, s.limits?.targetTimeoutSec);
  return (
    <div className="oss-grid">
      {note && <div className="oss-msg" style={{ borderColor: toneVar(note.tone) }}>{note.text}</div>}
      {/* 새로 읽는 동안 쓰기 버튼을 잠근 이유(상세 폼과 같은 글 — 반증 3회차 W3-7) */}
      {loading && <p className="oss-dim oss-reloading">{RELOADING_TEXT}</p>}
      <section className="oss-card">
        <h3>주기 점검 <span className="oss-dim">{scheduleText(cfg, s.offsetMin)}{s.nextScheduledAt ? ` · 다음 ${mailSlotShort(s.nextScheduledAt, s.offsetMin)}` : ''}</span></h3>
        <div className="oss-filters">
          <label className="oss-field"><span>자동 점검</span><Select className="select" value={sched.enabled ? 'on' : 'off'} sort={false} disabled={saving} onChange={(e) => editSched({ enabled: e.target.value === 'on' })}><option value="off">꺼짐(기본)</option><option value="on">켜짐</option></Select></label>
          <label className="oss-field"><span>요일</span><Select className="select" value={String(sched.weekday)} sort={false} disabled={saving} onChange={(e) => editSched({ weekday: Number(e.target.value) })}>{WEEKDAYS.map((w, i) => <option key={w} value={String(i)}>{w}요일</option>)}</Select></label>
          <label className="oss-field"><span>시각({portalTimeLabel(s.offsetMin)})</span><Select className="select" value={String(sched.hour)} sort={false} disabled={saving} onChange={(e) => editSched({ hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={String(h)}>{String(h).padStart(2, '0')}시</option>)}</Select></label>
          <label className="oss-field"><span>vCenter 마다 동시에 점검<span className="oss-nowrap">{rangeLabel(s.limits?.concurrency)}</span></span><input className="input" inputMode="numeric" value={sched.concurrency} disabled={saving} aria-invalid={!conc.ok} onChange={(e) => editSched({ concurrency: e.target.value })} />{!conc.ok && <span className="oss-bad">{conc.error}</span>}</label>
          <label className="oss-field"><span>대상 하나 시한(초)<span className="oss-nowrap">{rangeLabel(s.limits?.targetTimeoutSec)}</span></span><input className="input" inputMode="numeric" value={sched.targetTimeoutSec} disabled={saving} aria-invalid={!tmo.ok} onChange={(e) => editSched({ targetTimeoutSec: e.target.value })} />{!tmo.ok && <span className="oss-bad">{tmo.error}</span>}</label>
        </div>
        {/* 보내는 중에는 주기 칸을 잠근다 — 그사이 고친 값이 응답에 말없이 덮였다(반증 R4) */}
        <p className="oss-dim">‘동시에 점검’: 같은 게스트 계정은 모든 vCenter 를 통틀어 이 수까지만 동시에 점검합니다 — 계정 잠금 문턱보다 작게 두세요. 전 법인이 계정 하나를 같이 쓰면 이 수가 전체 속도를 정합니다.</p>
        <div className="oss-actions left"><button type="button" className="btn primary" disabled={lock || !conc.ok || !tmo.ok} onClick={() => put({ op: 'schedule', enabled: sched.enabled, schedule: { weekday: sched.weekday, hour: sched.hour }, concurrency: conc.value, targetTimeoutSec: tmo.value }, '주기 점검 설정을 저장했습니다', { schedule: true })}>{saving ? '저장하는 중…' : '저장'}</button>
          {edited && <button type="button" className="btn" disabled={saving} onClick={revertSched}>되돌리기</button>}
          {edited && <span className="oss-dim">저장하지 않은 바꿈이 있습니다.</span>}
          <span className="oss-dim">점검은 대상 안에 읽기 전용 스크립트를 넣는 동작이라 켜는 것을 사람이 정합니다. 켜거나 요일 · 시각을 바꾸면 그 뒤의 첫 슬롯부터 돌고, 포탈이 그 시각에 꺼져 있었으면 {s.catchupMs ? `${Math.round(s.catchupMs / 3_600_000)}시간` : '정한 시간'} 안에서만 따라잡습니다(넘으면 다음 주 — 업무 시간에 돌지 않게). 법인 현지 시각 · 백업 시간대를 피하는 시각 설정은 다음 판입니다. 저장 내용은 감사 로그에 남습니다.</span></div>
      </section>
      <section className="oss-card">
        <h3>vCenter 별 대상 <span className="oss-dim">계정은 GPU 게스트 설정의 게스트 계정을 그대로 씁니다 — 여기서 암호를 받지 않습니다</span></h3>
        <STable minWidth={820} className="oss-t">
          <thead><tr><th>vCenter</th><th>수집</th><th>VM</th><th>켜진 VM</th><th>Windows</th><th>방식</th><th data-nosort>바꾸기</th></tr></thead>
          <tbody>{s.vcenters.map((v) => {
            const mode = cfg.vcenters[v.vcenterId]?.mode || 'all';
            const direct = v.skip == null;
            return (
              <tr key={v.vcenterId}><td>{v.name || vcName(v.vcenterId)}</td><td>{SKIP_TEXT[String(v.skip)] || v.skip}</td><td data-sort={v.vms}>{n(v.vms)}</td><td data-sort={v.poweredOn}>{n(v.poweredOn)}</td><td data-sort={v.windows}>{n(v.windows)}</td>
                <td>{MODE_TEXT[mode]}{mode === 'selected' ? ` ${n(cfg.vcenters[v.vcenterId]?.selected?.length || 0)}대` : ''}</td>
                <td><div className="oss-actions left">{direct && Object.entries(MODE_TEXT).filter(([k]) => k !== mode && k !== 'selected').map(([k, l]) => <button key={k} type="button" className="btn" disabled={lock} onClick={() => put({ op: 'vcenter-mode', vcenterId: v.vcenterId, mode: k }, `${v.name || v.vcenterId} — ${l}`)}>{l}</button>)}
                  {direct && <button type="button" className="btn" disabled={lock} onClick={() => { setPickVc(v.vcenterId); setPicked(new Set(cfg.vcenters[v.vcenterId]?.selected || [])); setPickQ(''); }}>고른 대상만…</button>}</div></td></tr>
            );
          })}</tbody>
        </STable>
        {/* 0 일 때 '0대분의 VM 은 점검하지 않습니다' 는 읽는 사람을 헷갈리게 한다(Chromium 판독) — 있을 때만. */}
        {s.delegated > 0 && <p className="oss-dim">엣지에 위임한 vCenter {n(s.delegated)}대분의 VM 은 1차에서 점검하지 않습니다(그 법인 엣지가 점검하는 길은 다음 판).</p>}
        {pickVc && (
          <div ref={pickBox} className="oss-form">
            <b>{vcName(pickVc)} — 고른 대상만 점검 ({n(picked.size)}대 고름)</b>
            <label className="oss-field grow"><span>찾기</span><input className="input" value={pickQ} onChange={(e) => setPickQ(e.target.value)} placeholder="VM 이름" /></label>
            <div className="oss-pick">{cands.slice(0, 400).map((c) => (
              <label key={c.id} className="oss-check"><input type="checkbox" checked={picked.has(c.id)} onChange={(e) => { const x = new Set(picked); if (e.target.checked) x.add(c.id); else x.delete(c.id); setPicked(x); }} />{c.name}<span className="oss-dim"> {c.os === 'windows' ? 'Windows' : 'Linux'}{c.on ? '' : ' · 꺼짐'}</span></label>
            ))}</div>
            {cands.length > 400 && <span className="oss-dim">{n(cands.length)}대 중 400대만 보입니다 — 찾기로 좁히세요.</span>}
            <div className="oss-actions left"><button type="button" className="btn primary" disabled={lock || picked.size === 0} onClick={async () => { if (await put({ op: 'vcenter-mode', vcenterId: pickVc, mode: 'selected', selected: [...picked] }, `${vcName(pickVc)} — 고른 ${picked.size}대만`)) setPickVc(''); }}>고른 대상만으로 저장</button><button type="button" className="btn" onClick={() => setPickVc('')}>취소</button></div>
          </div>
        )}
      </section>
      <section className="oss-card">
        <h3>점검에서 뺀 대상 <span className="oss-dim">{n(cfg.exclusions.length)}대 · 기한이 지나도 저절로 다시 넣지 않습니다</span></h3>
        {cfg.exclusions.length ? (
          <STable minWidth={860} className="oss-t">
            <thead><tr><th>대상</th><th>vCenter</th><th>사유</th><th>기한</th><th>상태</th><th>등록</th><th data-nosort>바꾸기</th></tr></thead>
            <tbody>{cfg.exclusions.map((x) => { const u = untilState(x.until, now); return (
              <tr key={x.id}><td className="oss-name"><b>{x.name || x.targetId}</b></td><td>{vcName(x.vcenterId)}</td><td className="oss-wrap">{x.reason}</td><td data-sort={x.until}>{fmtTime(x.until)}</td><td><span style={{ color: toneVar(u.tone) }}>{u.text}</span></td><td>{x.by} · {fmtTime(x.at)}</td>
                <td><div className="oss-actions left"><button type="button" className="btn" disabled={lock} onClick={() => setExt({ id: x.id, name: x.name || x.targetId, reason: x.reason, days: '30' })}>연장…</button><button type="button" className="btn" disabled={lock} onClick={() => put({ op: 'exclude-remove', id: x.id }, '빼기를 풀었습니다 — 다음 점검부터 다시 점검합니다')}>풀기</button></div></td></tr>
            ); })}</tbody>
          </STable>
        ) : <p className="oss-dim">뺀 대상이 없습니다. 대상별 화면의 상세에서 뺄 수 있습니다(사유 · 기한 필수).</p>}
        {ext && (
          <div ref={extBox} className="oss-form">
            <b>연장 — {ext.name || ext.id}</b>
            <label className="oss-field grow"><span>사유</span><input className="input" value={ext.reason} maxLength={200} onChange={(e) => setExt({ ...ext, reason: e.target.value })} /></label>
            <label className="oss-field"><span>오늘부터(일 · 1 ~ {limits?.maxDays || 365})</span><input className="input" inputMode="numeric" value={ext.days} onChange={(e) => setExt({ ...ext, days: e.target.value })} /></label>
            <div className="oss-actions left"><button type="button" className="btn primary" disabled={lock || ext.reason.trim().length < 2 || !untilFromDays(ext.days, now, limits?.maxDays)} onClick={async () => { if (await put({ op: 'exclude-extend', id: ext.id, reason: ext.reason, until: untilFromDays(ext.days, Date.now(), limits?.maxDays) }, '기한을 연장했습니다')) setExt(null); }}>저장</button><button type="button" className="btn" onClick={() => setExt(null)}>취소</button></div>
          </div>
        )}
      </section>
      <section className="oss-card">
        <h3>예외(항목 단위 보류) <span className="oss-dim">{n(cfg.exceptions.length)}건</span></h3>
        {cfg.exceptions.length ? (
          <STable minWidth={860} className="oss-t">
            <thead><tr><th>대상</th><th>vCenter</th><th>항목</th><th>사유</th><th>기한</th><th>등록</th><th data-nosort>바꾸기</th></tr></thead>
            <tbody>{cfg.exceptions.map((x) => { const u = untilState(x.until, now); return (
              <tr key={x.id}><td className="oss-name">{x.name ? <b>{x.name}</b> : <span className="mono">{x.targetId}</span>}</td><td>{x.vcenterId ? vcName(x.vcenterId) : '—'}</td><td className="mono" style={{ whiteSpace: 'nowrap' }}>{x.checkId}</td><td className="oss-wrap">{x.reason}</td><td data-sort={x.until}><span style={{ color: toneVar(u.tone) }}>{fmtTime(x.until)} · {u.expired ? '지남 — 원래 결과로' : u.text}</span></td><td>{x.by} · {fmtTime(x.at)}</td>
                <td><button type="button" className="btn" disabled={lock} onClick={() => put({ op: 'exception-remove', id: x.id }, '예외를 풀었습니다')}>풀기</button></td></tr>
            ); })}</tbody>
          </STable>
        ) : <p className="oss-dim">예외가 없습니다. 대상별 상세의 항목에서 등록합니다(만료일 필수).</p>}
        {cfg.exceptions.some((x) => untilState(x.until, now).expired) && <p className="oss-dim">{expiredKeepText(limits?.exceptionKeepDays)}</p>}
      </section>
      <p className="oss-dim">설정 판 {cfg.rev}{cfg.updatedAt ? ` · 마지막 저장 ${fmtTime(cfg.updatedAt)} · ${cfg.updatedBy}` : ''} — 다른 사람이 먼저 저장했으면 저장이 거절되고 새로 읽습니다.</p>
    </div>
  );
}

/**
 * 설치 안내(설정을 바꿀 수 있는 관리자 판본 — 서버가 install 을 그때만 싣는다). 명령은 서버가 이 서버의 배치(앱 · 설정 폴더 · 계정 · 포트)로 만든 것만 보인다 —
 * install.sh 가 받지 않을 배치면 명령을 지어내지 않고 이유와 문서를 가리킨다. Windows 는 설치 방법이 없다(이 판).
 */
function InstallGuide({ sup, reason }) {
  const ins = sup?.install;
  if (!ins || sup?.reason === 'windows') return null;
  if (!ins.command) {
    return <p className="oss-dim">{installWhyText(ins)}</p>;
  }
  return (
    <div className="oss-install">
      <b>설치 방법 — 이 서버의 root 로 한 번(포탈이 다시 시작됩니다 · 설정 · 점검 기록 · 다른 데이터는 그대로)</b>
      <ol>
        <li>이 포탈과 같은 판{ins.version ? `(v${ins.version})` : ''}의 오프라인 설치 패키지{ins.package ? `(${ins.package})` : ''}와 서명 파일{ins.manifest ? `(${ins.manifest})` : ''}을 서버의 같은 폴더에 올리고 그 폴더에서 패키지를 풉니다 — install.sh 가 그 폴더에서 서명 파일을 찾습니다.</li>
        <li>풀린 폴더로 들어가 아래 명령을 실행합니다. 설치 패키지의 서명을 먼저 확인하고, 보안 서비스 계정(vmportal-sec)과 격리 단위(vmware-portal-sec.service)를 만듭니다.
          <pre className="oss-cmd">{ins.command}</pre>
          <span className="oss-dim">{sharedParentText(ins.prefix)}</span>
        </li>
        <li>포탈이 다시 뜬 뒤 이 탭이 'systemd 단위(격리 …)' 로 보이면 끝입니다. 상태 칸이 그대로(‘{missingTexts(reason).kpi}’)면 install.sh 출력의 ⚠ 줄에 단위를 깔지 않은 사유(계정 · 설치 폴더 권한)가 있습니다.</li>
      </ol>
    </div>
  );
}

function Service({ svc, svcFailed, svcAt, baseService, supervisor, down }) {
  // /service 를 아직 못 읽었으면(읽는 중 · 실패) 전체 현황 응답의 service 를 쓰고, 그것도 없으면 '읽는 중' · '상태를 읽지 못함' — '응답 없음' 으로 단정하지 않는다(점검 f9)
  // 탭은 마지막 시도가 실패했으면 바로 알린다(반증 R6 ③ — 사람이 누른 다시 읽기의 실패) · 진행 띠는 연속 실패(svcStale)부터
  const { src, fromBase, pending, failed } = serviceSource(svc, svcFailed, baseService, svcFailed);
  // 판 다름 — 전체 현황의 503 본문 또는 /service 실패 본문의 code(반증 3회차 W3-9 — 탭이 503 본문만 봤다)
  const mismatchSrc = isVersionMismatch(down) ? down : svcVersionMismatch(svc) ? svc : null;
  const mismatch = !!mismatchSrc;
  const h = src?.health;
  const diag = svcDiagText(h, fmtTime);
  const sup = svc?.supervisor || supervisor || down?.supervisor || null;
  const missing = sup?.mode === 'not-installed' || sup?.mode === 'off' || isNotInstalled(down) || svc?.error === 'ossec-not-installed';
  const reason = sup?.reason || down?.reason || '';
  const mt = missingTexts(sup?.mode === 'off' ? 'off' : reason);
  // 설치되지 않았으면 '설치하면' 의 구성(격리 단위)을 설명한다 — 지금 돌지 않는 서비스가 '막고 있다' 로 읽히지 않게(Chromium 판독)
  const sandboxed = sup?.mode === 'systemd' || (missing && reason !== 'off');   // Windows 도 'Linux 격리 단위에서' 의 구성을 설명한다(카드 제목)
  const up = !!src?.up && !down;
  const unread = !src && !down && !missing;   // 상태를 아직 모름(읽는 중 · 읽지 못함)
  const unreadText = pending ? '읽는 중' : '상태를 읽지 못함';
  // 값을 모르는 이유 — 꺼짐 · Windows · 반쪽 단위를 '설치되지 않음' 으로 부르지 않는다(5축 N3 · 점검 f19 · Chromium 판독)
  const unknown = missing ? mt.unknown : unread ? (pending ? '읽는 중' : '상태를 읽지 못해 알 수 없음') : '응답이 없어 알 수 없음';
  const cardTitle = !missing ? '이 구성이 막는 것 · 못 막는 것' : mt.card;
  const okAt = src?.status?.okAt || down?.service?.status?.okAt || down?.lastOkAt;
  return (
    <div className="oss-grid">
      {(failed || fromBase) && !missing && <p className="oss-dim">{failed ? '보안 서비스 상태를 새로 읽지 못하고 있습니다' : '보안 서비스 상태를 읽는 중입니다'}{!src ? '.' : fromBase ? ' — 아래는 전체 현황을 읽을 때의 값입니다.' : ` — 아래는 ${svcAt ? `${fmtTime(svcAt)}에` : '앞서'} 읽은 값입니다.`}</p>}
      <div className="oss-kpis">
        <div className="oss-kpi"><span className="l">이 서버의 보안 서비스</span><b style={{ color: toneVar(up ? 'ok' : missing ? 'warn' : unread ? 'muted' : 'bad') }}>{up ? '도는 중' : missing ? mt.kpi : unread ? unreadText : mismatch ? '판이 다름' : '응답 없음'}</b><span className="s">{up ? `켜진 지 ${uptimeText(h?.uptimeMs)}${h?.pid ? ` · pid ${h.pid}` : ''}` : missing ? '점검을 돌리지 않습니다' : mismatch ? downText(mismatchSrc) : unread ? (pending ? '상태를 묻는 중입니다' : '다시 읽기로 다시 물어보세요') : (okAt ? `마지막 응답 ${fmtTime(okAt)}` : '이 포탈이 시작한 뒤 응답한 적 없음')}</span></div>
        <div className="oss-kpi"><span className="l">보안 서비스 판</span><b>{h?.app || '—'}</b><span className="s">{missing ? unknown : '포탈과 같은 꾸러미 — 통신 판이 다르면 호출을 받지 않습니다'}</span></div>
        {/* 응답이 없으면 값을 모른다 — '—' 에 단위를 붙이지 않고 '없음' 으로 단정하지 않는다(Chromium 판독: '—대' · '아직 없음'). 보관일은 서비스 값. */}
        <div className="oss-kpi"><span className="l">보안 DB</span><b>{bytesText(h?.dbBytes)}</b><span className="s">{h ? `점검한 대상 ${withUnit(h.latestCount, '대')}${h.historyDays ? ` · 이력 ${withUnit(h.historyDays, '일')} 보관` : ''}` : unknown}</span></div>
        <div className="oss-kpi"><span className="l">마지막으로 받은 결과</span><b>{h?.lastIngestAt ? fmtAgo(h.lastIngestAt) : '—'}</b><span className="s">{!h ? unknown : h.lastIngestAt ? fmtTime(h.lastIngestAt) : '아직 받은 결과 없음'}</span></div>
      </div>
      {/* 연결 · 뜻밖의 오류(관리자 판본에만 실린다 — 10회차 S10-1 · S10-3) */}
      {diag && <p className="oss-dim" style={{ color: diag.tone === 'warn' ? toneVar('warn') : undefined }}>{diag.text}</p>}
      {/* 설치가 필요하면 할 일을 먼저(Chromium 판독: 설치 카드가 맨 아래였다) */}
      {missing && (
        <section className="oss-card">
          <h3>{mt.head}</h3>
          <p>{notInstalledAction(reason)}</p>
          {reason === 'off' || reason === 'windows' ? null : sup?.install !== undefined ? <InstallGuide sup={sup} reason={reason} /> : <p className="oss-dim">설치 명령(이 서버의 경로 · 계정)은 설정을 바꿀 수 있는 관리자(전체 범위)에게만 보입니다.</p>}
        </section>
      )}
      <section className="oss-card">
        <h3>{cardTitle} <span className="oss-dim">띄우는 방식: {supervisorText(sup)}</span></h3>
        <ul className="oss-list">
          <li><Tag tone="ok">막는 것</Tag> 보안 분석이 포탈 화면을 느리게 하는 것 — 다른 프로세스 · 다른 DB 파일입니다.</li>
          <li><Tag tone="ok">막는 것</Tag> 보안 서비스 프로세스에 계정 · 비밀이 실리는 것 — vCenter · 게스트 계정과 portal.env 의 비밀은 포탈 프로세스에만 있습니다(보안 서비스는 계정 저장소를 불러오지 않고, 환경에 비밀을 받지 않습니다).</li>
          {/* 정정(구현 중 발견): 예전 글 '보안 서비스가 침해될 때 인프라 계정이 나가는 것' 은 같은 OS 계정으로 돌면 참이 아니다 — 격리된 단위일 때만 '막는 것' */}
          {sandboxed && <li><Tag tone="ok">막는 것</Tag> 보안 서비스가 침해돼 설정 폴더의 계정 파일 · 포탈 프로세스의 비밀(환경 · 메모리)에 닿거나 포탈 코드를 바꾸는 것 — systemd 단위가 포탈과 다른 OS 계정으로, 포탈 프로세스를 보지 못하게 · 설정 폴더를 가리고 · 파일 시스템을 읽기 전용으로 · 네트워크 없이 돌립니다.</li>}
          <li><Tag tone="ok">막는 것</Tag> 보안 서비스를 거쳐 대상에 임의 명령이 가는 것 — 스크립트는 포탈 쪽 코드에 고정돼 있고 끼우는 값은 회차 표지 하나입니다.</li>
          {sup?.mode === 'child' && <li><Tag tone="bad">못 막는 것</Tag> 데모 · 개발 실행의 자식 프로세스는 OS 격리가 없습니다 — 데이터 원천이 mock(데모 자료)일 때만 이 길을 씁니다. 운영(live)에서는 격리 단위만 쓰고, 없으면 점검을 돌리지 않습니다.</li>}
          {/* 정정(5축 D6): 격리 단위면 '같은 계정' 이 아니다 — 포탈 계정이 설치 폴더(보안 서비스 코드)를 바꿀 수 있고 소켓 그룹에 들어 있어서 닿는다 */}
          <li><Tag tone="bad">못 막는 것</Tag> 포탈 프로세스가 침해된 뒤 보안 기록 · 코드에 닿는 것 — {sup?.mode === 'child' ? '같은 서버 · 같은 계정입니다.' : reason === 'off' ? '같은 서버입니다(켠 뒤의 길에 따라 — 격리 단위면 포탈 계정이 설치 폴더를 바꿀 수 있고 보안 서비스 그룹에 들어 있습니다).' : '같은 서버에서 포탈 계정이 설치 폴더(보안 서비스 코드)를 바꿀 수 있고 보안 서비스 그룹에 들어 있습니다.'} 필요해지면 중앙 보안 서버로 옮깁니다.</li>
          <li><Tag tone="bad">못 막는 것</Tag> 점검 대상이 침해돼 출력을 지어내는 것 — 읽은 값은 대상에서 옵니다.</li>
        </ul>
      </section>
      {/* 그 회차에 '정지 대상도 다시 시도' 가 실렸으면 같은 표지(13회차 사용자 결정 3 — 머리 · 전체 현황 줄과 같은 말 · 메인 결정 16회차 W14-4). 이 칸은 실행기 칸 그 자체다 */}
      {svc?.runner?.last && <p className="oss-dim">이 포탈이 마지막으로 돌린 회차: {fmtTime(svc.runner.last.started)} · {triggerText(svc.runner.last.trigger)}{retryTail(svc.runner.last.retryStopped)}{runCountText(svc.runner.last)}</p>}
    </div>
  );
}
