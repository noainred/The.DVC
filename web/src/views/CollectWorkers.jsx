import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, putJson, postJson, getCurrentUser } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { unreadMarkOf, saveLockedByUnread } from './settingsUnread.js';
import { SettingsUnreadBanner } from './SettingsUnreadBanner.jsx';
import { requireChanged } from './changeResult.js';   // 실패 본문({ok:false})을 성공으로 읽지 않는다
import {
  intText, pctText, memText, durText, agoText, workerState, phaseText, targetStatus, headBadge, headDesc, summaryCards, notices, countChoices, restartText,
  writeLock, enableConfirm, pinMoveText, pinValue, planDesc, MOVE_NOTE, DISABLE_CONFIRM, limitNote, staleReadText, targetsDesc, OK_MSG_MS, pollMs, RECHECK_MS,
} from './collectWorkerText.js';

/**
 * 설정 › 수집 주기·임계 › 수집 작업자(설계 docs/design/multi-process 1단계 · 시안 ① 켜짐 ② 꺼짐 ③ 상태 ④ 400px).
 * vCenter · VM 수집을 포탈이 띄우는 작업자 프로세스로 넘긴다. 조회는 가볍다(메모리 상태 + 스냅샷 세기) — 켜져 있을 때만 15초마다 다시 읽는다.
 * 쓰기(켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도)는 설정 소유자 등급만 — 서버가 판정하고, 여기서는 버튼을 미리 잠근다.
 *
 * 화면 점검(2026-12-16)에서 고친 것 — 되돌리지 말 것:
 *  · 상대 시각(‘12초 전’ · ‘14초째’)은 **조회와 따로 흐른다**(1초 틱) — 예전에는 조회가 성공할 때만 지금 시각을 갱신해, 조회가 실패하면 시각이 멈춘 채
 *    ‘12초 전’ 이 계속 보였다. 서버 시각과의 차이(skew)를 조회 때마다 재어 서버가 준 시각과 같은 시계로 뺀다.
 *  · 다시 읽기에 실패한 동안에는 **켜기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도를 잠근다**(낡은 값을 보고 바꾸지 않게). ‘끄기’ 는 열어 둔다 —
 *    이 포탈의 직접 수집으로 돌아가는 안전한 쪽이고, 조회가 안 될 때 끌 수 없으면 되돌릴 길이 없다(서버가 다시 판정한다).
 *  · 표는 열을 합쳐 좁혔다(설정 본문 폭은 1280px 화면에서 691px — 아홉 열 표는 마지막 열이 가려졌다). 표의 칸은 전역 규칙이 줄바꿈을 막으므로
 *    두 줄로 쓰는 칸은 줄바꿈을 스스로 푼다.
 *  · vCenter 표는 정렬한 뒤 TARGET_LIMIT 곳만 그린다 — 잘렸으면 그 사실을 말한다.
 */
const TONE = { red: 'var(--red)', amber: 'var(--amber)', gray: 'var(--text-dim, #8a94a6)' };
/** vCenter 표에 한 번에 그리는 줄 수(정렬한 뒤 자른다 — STable limit). 넘으면 안내 줄이 뜬다. */
export const TARGET_LIMIT = 200;
const TWO_LINE = { whiteSpace: 'normal', lineHeight: 1.45 };
const SUB = { fontSize: 11, whiteSpace: 'nowrap' };
/** 긴 사유(오류 원문)는 세 줄에서 자른다 — 좁은 칸에서 한 줄을 화면 높이만큼 키우지 않게. 전체는 title 로 본다. */
/** 수와 단위 사이에서 줄이 끊기지 않게(‘1.4’ / ‘GB’) 묶는다 — 좁은 카드의 아래 줄. */
const tie = (s) => String(s ?? '').replace(/(\d) (GB|MB|ms)/g, '$1\u00a0$2');
const CLAMP = { fontSize: 11, marginTop: 2, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' };

export default function CollectWorkers({ initialData = null, initialError = null }) {
  const [data, setData] = useState(initialData);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(Date.now());
  const [readAt, setReadAt] = useState(initialData ? Date.now() : null);
  const seq = useRef(0);
  const skew = useRef(0);   // 서버 시각 − 이 브라우저 시각(조회 때마다 잰다) — 서버가 준 시각(lastOkAt 등)과 같은 시계로 빼기 위해

  const took = (vc) => { const at = Number(vc?.at); skew.current = Number.isFinite(at) && at > 0 ? at - Date.now() : 0; setReadAt(Date.now()); setTick(Date.now()); };
  const load = async () => {
    const my = ++seq.current;
    try {
      const d = await fetchJson('/admin/collect-workers');
      if (my !== seq.current) return;            // 늦게 온 이전 응답은 버린다
      setData(d); setError(null); took(d?.vcenter);
    } catch (e) { if (my === seq.current) setError(e instanceof Error ? e : new Error(String(e))); }   // 상태 코드(403)를 본다 — 글자로 바꾸지 않는다
  };
  useEffect(() => { if (!initialData) load(); }, []);
  // 주기 조회: 켜져 있거나 켜 두었을 때만 · 권한이 없다는 답(403)을 받았으면 멈춘다(collectWorkerText pollMs).
  const every = pollMs(data?.vcenter, error);
  useEffect(() => {
    if (!every) return undefined;
    const t = setInterval(() => { if (!document.hidden) load(); }, every);
    return () => clearInterval(t);
  }, [every]);
  // 쓰기 뒤 한 번 더 읽는다 — 저장 응답은 다음 수집 주기가 맞추기 전의 모습이라(켜는 중 · 띄우는 중) 주기 조회를 기다리면 그 모습이 15초 남는다.
  const [recheck, setRecheck] = useState(0);
  useEffect(() => {
    if (!recheck) return undefined;
    const t = setTimeout(() => { if (!document.hidden) load(); }, RECHECK_MS);
    return () => clearTimeout(t);
  }, [recheck]);
  // 긴 사유 · 오류 글을 펼친 줄(세 줄에서 자르면 조치 안내가 잘린다 — 누르면 다 보인다 · 키보드로도)
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) => setOpen((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // 시각은 조회와 따로 흐른다(조회가 실패해도 ‘몇 초 전’ 이 멈추지 않는다).
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) setTick(Date.now()); }, 1_000);
    return () => clearInterval(t);
  }, []);
  // 성공 안내는 잠시 뒤 지운다(실패 안내는 남긴다).
  useEffect(() => {
    if (!msg?.ok) return undefined;
    const t = setTimeout(() => setMsg((m) => (m === msg ? null : m)), OK_MSG_MS);
    return () => clearTimeout(t);
  }, [msg]);

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  const v = data.vcenter || {};
  const now = tick + skew.current;
  const unread = unreadMarkOf(data);
  const lock = writeLock(getCurrentUser(), { unreadLocked: saveLockedByUnread(unread) });
  const lockedOff = lock !== '' || busy !== '';          // ‘끄기’ — 다시 읽기에 실패한 동안에도 열어 둔다(머리말)
  const locked = lockedOff || !!error || !!v.applying;   // 그 밖의 쓰기 — 낡은 값을 보고 바꾸지 않는다 · 켜는 중 · 끄는 중(다음 주기가 맞추기 전)에도 잠근다
  const total = (v.targets || []).length;
  const cut = limitNote(total, TARGET_LIMIT);
  const badge = headBadge(v);
  const cards = summaryCards(v, now);
  const notes = notices(v, now);
  const choices = countChoices(v);
  const workerNames = (v.workers || []).map((w) => w.name);

  const act = async (key, fn, okText) => {
    setBusy(key); setMsg(null);
    try {
      const r = requireChanged(await fn());
      if (r?.vcenter) { seq.current += 1; setData((d) => ({ ...d, vcenter: r.vcenter })); setError(null); took(r.vcenter); }   // seq 를 올려, 먼저 떠난 조회의 늦은 응답이 방금 바꾼 값을 덮지 않게 한다
      // 서버가 경고를 달았으면(끄기는 됐지만 파일에 저장하지 못함) 성공 안내 대신 그 경고를 남긴다(지우지 않는다)
      //   같은 말을 화면의 안내 줄(unsaved)이 이미 하고 있으면 머리에 한 번 더 적지 않는다(재확인 화면 5: 빨간 글 두 덩어리)
      setMsg(typeof r?.warning === 'string' && r.warning ? (r.vcenter?.unsaved ? null : { ok: false, text: r.warning }) : { ok: true, text: okText }); setRecheck((n) => n + 1);
    } catch (e) { setMsg({ ok: false, text: e.message || String(e) }); await load(); } finally { setBusy(''); }
  };
  const turnOn = () => { if (window.confirm(enableConfirm(v))) act('toggle', () => putJson('/admin/collect-workers/vcenter', { enabled: true }), '켰습니다 — 다음 수집 주기부터 vCenter 를 하나씩 넘깁니다.'); };
  const turnOff = () => { if (window.confirm(DISABLE_CONFIRM)) act('toggle', () => putJson('/admin/collect-workers/vcenter', { enabled: false }), '껐습니다 — 작업자가 끝난 뒤 이 포탈이 직접 수집합니다.'); };
  // 끈 상태를 다시 저장한다(끄기는 됐지만 파일에 쓰지 못했을 때 — 확인 창 없이: 이미 꺼져 있다)
  const saveOff = () => act('toggle', () => putJson('/admin/collect-workers/vcenter', { enabled: false }), '끈 상태를 저장했습니다.');
  const setCount = (n) => act('count', () => putJson('/admin/collect-workers/vcenter', { count: n }), n === 0 ? '작업자 수를 자동으로 두었습니다 — 다음 주기에 맞춥니다. 이미 맡은 vCenter 는 옮기지 않습니다(고르게 나누려면 ‘다시 배정’).' : `작업자 수를 ${n}개로 정했습니다 — 다음 주기에 맞춥니다. 이미 맡은 vCenter 는 옮기지 않습니다(고르게 나누려면 ‘다시 배정’).`);
  const rebalance = () => act('rebalance', () => postJson('/admin/collect-workers/vcenter/rebalance', {}), `다음 주기에 배정을 처음부터 다시 계산합니다(고정은 지킵니다 · ${MOVE_NOTE}).`);
  const resume = (name) => act(`resume:${name}`, () => postJson('/admin/collect-workers/vcenter/resume', { worker: name }), `작업자 ${name} 다시 띄우기를 요청했습니다.`);
  const pin = (id, worker) => act(`pin:${id}`, () => postJson('/admin/collect-workers/vcenter/pin', { id, worker }), worker ? `${worker} 에 고정했습니다 — 다음 주기에 옮깁니다.` : '고정을 풀었습니다.');

  return (
    <div style={{ minWidth: 0 }}>
      <SettingsUnreadBanner le={unread} what="수집 작업자 설정" save="켜고 끄기 · 작업자 수 · 고정" onRecheck={load} busy={busy !== ''} />
      <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
        <div className="flex gap wrap" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>수집 작업자</div>
          <span className={`badge ${badge.color}`} data-cw-badge={badge.color}>{badge.label}</span>
          <div className="flex gap wrap" style={{ marginLeft: 'auto', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            {v.enabled && (
              <label className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>작업자 수
                <Select sort={false} className="select" value={v.configured?.count ?? 0} disabled={locked} onChange={(e) => setCount(Number(e.target.value))} aria-label="작업자 수">
                  {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
              </label>
            )}
            {v.enabled && <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={locked} onClick={rebalance}>{busy === 'rebalance' ? '요청 중…' : '다시 배정'}</button>}
            {(v.enabled || v.configured?.enabled)
              ? <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={lockedOff} onClick={turnOff}>{busy === 'toggle' ? '끄는 중…' : '끄기'}</button>
              : <button type="button" className="login-btn" disabled={locked || !!v.cannot} onClick={turnOn}>{busy === 'toggle' ? '켜는 중…' : '수집 분리 켜기'}</button>}
            <button type="button" className="tab" style={{ padding: '5px 12px' }} disabled={busy !== ''} onClick={load}>새로 고침</button>
          </div>
        </div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.6 }}>{headDesc(v)}</div>
        {lock && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{lock}</div>}
        {msg && <div style={{ fontSize: 12.5, marginTop: 6, color: msg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{msg.text}</div>}
        {error && <div data-cw-stale="1" style={{ fontSize: 12.5, marginTop: 6, color: 'var(--red)', overflowWrap: 'anywhere' }}>{staleReadText(error, readAt, tick)}{lock === '' ? ' 다시 읽힐 때까지 ‘끄기’ 말고는 바꿀 수 없습니다.' : ''}{every === 0 && error?.status === 403 ? ' 권한이 없다는 답이라 다시 읽기를 멈췄습니다(‘새로 고침’ 으로 다시 읽습니다).' : ''}</div>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 12 }}>
        {cards.map((c) => (
          <div key={c.k} className="card" data-cw-card={c.k} style={{ padding: 12, minWidth: 0 }}>
            <div className="muted" style={{ fontSize: 11.5 }}>{c.label}</div>
            <div style={{ fontSize: c.value.length > 12 ? 15.5 : 19, fontWeight: 700, margin: '4px 0', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
              {Array.isArray(c.parts)
                ? c.parts.map((x, i) => <span key={i} style={{ whiteSpace: 'nowrap', display: 'inline-block', marginRight: i < c.parts.length - 1 ? 8 : 0 }}>{x}{i < c.parts.length - 1 ? ' ·' : ''}</span>)
                : c.value}
            </div>
            <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{tie(c.sub)}</div>
          </div>
        ))}
      </div>

      {notes.length > 0 && (
        <div className="card" style={{ padding: 12, marginBottom: 12, minWidth: 0 }}>
          {notes.map((n, i) => (
            <div key={i} className="flex gap wrap" data-cw-note={n.tone} style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 12.5, lineHeight: 1.6, padding: '3px 0', color: TONE[n.tone] || 'inherit', overflowWrap: 'anywhere' }}>
              <span style={{ minWidth: 0, flex: '1 1 260px' }}>{n.text}</span>
              {Array.isArray(n.tail) && n.tail.length > 0 && <button type="button" className="tab" style={{ flex: 'none', padding: '3px 10px' }} aria-expanded={open.has(`tail:${n.worker}`)} onClick={() => toggle(`tail:${n.worker}`)}>{open.has(`tail:${n.worker}`) ? '출력 접기' : '마지막 경고 · 오류 출력 보기'}</button>}
              {n.action === 'save-off' && <button type="button" className="tab" style={{ flex: 'none', padding: '3px 10px' }} disabled={lockedOff} onClick={saveOff}>{busy === 'toggle' ? '저장 중…' : '끈 상태 저장'}</button>}
              {n.tone === 'red' && n.worker && n.resume !== false && <button type="button" className="tab" style={{ flex: 'none', padding: '3px 10px' }} disabled={locked} onClick={() => resume(n.worker)}>{busy === `resume:${n.worker}` ? '요청 중…' : `${n.worker} 다시 시도`}</button>}
              {Array.isArray(n.tail) && n.tail.length > 0 && open.has(`tail:${n.worker}`) && (
                <pre data-cw-tail={n.worker} tabIndex={0} style={{ flex: '1 1 100%', minWidth: 0, margin: '4px 0 2px', padding: 8, fontSize: 11, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 220, overflow: 'auto', background: 'rgba(127,127,127,.12)', borderRadius: 6, color: 'inherit' }}>{n.tail.join('\n')}</pre>
              )}
            </div>
          ))}
        </div>
      )}

      {v.enabled && (v.workers || []).length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>작업자</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>포탈이 띄우고 감시합니다. 죽으면 다시 띄우고, 그동안 그 작업자의 vCenter 는 ‘오래됨’ 으로 보입니다. CPU 는 한 코어 = 100% 기준 · ‘가장 긴 소요’ 는 담당 vCenter 가운데 한 번 수집에 가장 오래 걸린 시간입니다.</div>
          <STable className="table" minWidth={540} data-cw-table="workers">
            <thead><tr><th>작업자</th><th>상태</th><th>CPU · 메모리</th><th>담당</th><th>마지막 수집</th><th>다시 띄움</th></tr></thead>
            <tbody>{v.workers.map((w) => {
              const st = workerState(w);
              return (
                <tr key={w.name}>
                  <td style={{ fontWeight: 600 }}>{w.name}{w.pid != null ? <div className="muted" style={{ fontWeight: 400, fontSize: 11 }}>pid {w.pid}</div> : null}</td>
                  <td data-sort={st.label}><span className={`badge ${st.color}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span></td>
                  <td data-sort={w.cpuPct ?? ''} style={TWO_LINE}>{pctText(w.cpuPct)}<div className="muted" style={SUB}>{memText(w.rss)}</div></td>
                  <td data-sort={w.vms ?? ''} style={TWO_LINE}>
                    <span style={{ whiteSpace: 'nowrap' }}>vCenter {intText(w.vcenters)}</span>
                    <div className="muted" style={SUB}>VM {intText(w.vms)}{w.vmsPartial ? ' 이상' : ''}</div>
                    {w.kept > 0 ? <div className="muted" style={SUB}>포탈에 둠 {intText(w.kept)}</div> : null}
                  </td>
                  <td data-sort={w.lastOkAt ?? ''} style={TWO_LINE}>{agoText(w.lastOkAt, now)}{w.maxMs != null ? <div className="muted" style={SUB}>가장 긴 소요 {durText(w.maxMs)}</div> : null}</td>
                  <td data-sort={w.restarts ?? ''}>{restartText(w, now)}</td>
                </tr>
              );
            })}</tbody>
          </STable>
        </div>
      )}

      {!v.enabled && Array.isArray(v.plan) && v.plan.length > 0 && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>{v.applying === 'on' ? '이렇게 나눕니다' : '켜면 이렇게 나눕니다'}</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>{planDesc(v)}</div>
          <STable className="table" minWidth={520}>
            <thead><tr><th>작업자</th><th>vCenter</th><th>VM</th><th>가장 큰 vCenter</th></tr></thead>
            <tbody>{v.plan.map((p) => (
              <tr key={p.worker}>
                <td style={{ fontWeight: 600 }}>{p.worker}</td>
                <td data-sort={p.vcenters ?? ''}>{intText(p.vcenters)}</td>
                <td data-sort={p.vms ?? ''}>{intText(p.vms)}{p.vmsPartial ? <span className="muted"> 이상</span> : null}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{p.biggest || '—'}</td>
              </tr>
            ))}</tbody>
          </STable>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.7 }}>
            작업자 한 개의 힙 상한은 {intText(v.heapMb)} MB 입니다(넘으면 그 작업자만 다시 뜹니다). 실제 사용량은 켠 뒤 위 표에 나옵니다.
          </div>
        </div>
      )}

      {!v.enabled && (
        <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0, fontSize: 12.5, lineHeight: 1.8 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>켜는 순서와 되돌리기</div>
          <div>1. 작업자 프로세스를 띄웁니다(이 서버 안 · 포트를 열지 않고 디스크에 쓰지 않습니다).</div>
          <div>2. vCenter 마다 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘깁니다 — 그 전에 vCenter 수집이 실패한 주기는 이 포탈이 수집합니다(인증 실패 · 장비 인증서 거부 · 시한 초과는 되받지 않습니다 · 작업자 프로세스가 뜨지 못하면 그 작업자가 멈출 때까지 값이 늦을 수 있습니다).</div>
          <div>3. 같은 vCenter 를 포탈과 작업자가 한 주기에 함께 수집하지 않습니다(인증 실패는 한 번만 시도합니다 — 계정 잠금 방지).</div>
          <div className="muted" style={{ marginTop: 6 }}>되돌리기 — ‘끄기’ 를 누르면 작업자가 끝난 뒤 이 포탈이 다시 직접 수집합니다. 작업자가 계속 죽으면 포탈이 스스로 되가져옵니다.</div>
          <div className="muted">바뀌지 않는 것 — 수집 주기 · 알람 판정 · 화면 · 권한 · 법인 엣지 위임 · 장비 인증서 승인(판정은 계속 이 포탈이 합니다).</div>
        </div>
      )}

      {(v.targets || []).length > 0 && (
        <div className="card" style={{ padding: 14, minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>vCenter 배정</div>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 8, lineHeight: 1.6 }}>{targetsDesc(v)}</div>
          {cut && <div className="muted" data-cw-cut="1" style={{ fontSize: 11.5, marginBottom: 6, lineHeight: 1.6, color: 'var(--amber)' }}>{cut}</div>}
          <STable className="table" minWidth={560} limit={TARGET_LIMIT} data-cw-table="targets">
            <thead><tr><th>vCenter</th><th>상태</th><th>담당</th><th>VM · 호스트</th><th>마지막 수집</th></tr></thead>
            <tbody>{v.targets.map((t) => {
              const st = targetStatus(t, { now });
              const movable = v.enabled && ['worker', 'probation', 'kept', 'fallback'].includes(t.phase);
              return (
                <tr key={t.id}>
                  <td data-sort={t.name} style={{ whiteSpace: 'normal', minWidth: 140 }}>
                    <div title={t.name} style={{ ...CLAMP, fontSize: 'inherit', marginTop: 0 }}>{t.name}</div>
                    {t.place ? <div className="muted" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>{t.place}</div> : null}
                  </td>
                  <td data-sort={st.label} style={{ whiteSpace: 'normal', minWidth: 110 }}>
                    <span className={`badge ${st.color}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span>
                    {st.note ? (
                      <div className="muted" role="button" tabIndex={0} aria-expanded={open.has(t.id)} data-cw-note-row={open.has(t.id) ? 'open' : 'clamp'} title={open.has(t.id) ? undefined : '눌러서 전체 보기'}
                        onClick={() => toggle(t.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(t.id); } }}
                        style={open.has(t.id) ? { fontSize: 11, marginTop: 2, overflowWrap: 'anywhere', maxWidth: 260, cursor: 'pointer' } : { ...CLAMP, maxWidth: 260, cursor: 'pointer' }}>{st.note}</div>
                    ) : null}
                  </td>
                  <td data-sort={phaseText(t)} style={{ whiteSpace: 'normal' }}>
                    {movable ? (
                      <>
                        <Select sort={false} className="select" style={{ minWidth: 96 }} value={pinValue(t)} disabled={locked} aria-label={`${t.name} 담당 작업자`}
                          onChange={(e) => pin(t.id, e.target.value || null)}>
                          <option value="">{`자동(${t.worker || '—'})`}</option>
                          {workerNames.map((n) => <option key={n} value={n}>{`${n} 고정`}</option>)}
                        </Select>
                        {t.phase !== 'worker' && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{phaseText(t)}</div>}
                        {pinMoveText(t) && <div className="muted" data-cw-pinmove="1" style={{ fontSize: 11, marginTop: 2, overflowWrap: 'anywhere' }}>{pinMoveText(t)}</div>}
                      </>
                    ) : <span style={{ whiteSpace: 'nowrap' }}>{phaseText(t)}</span>}
                  </td>
                  <td data-sort={t.vms ?? ''} style={TWO_LINE}>
                    {t.vms == null && t.hosts == null ? '—' : <><span style={{ whiteSpace: 'nowrap' }}>VM {intText(t.vms)}</span><div className="muted" style={SUB}>호스트 {intText(t.hosts)}</div></>}
                  </td>
                  <td data-sort={t.lastOkAt ?? ''} style={TWO_LINE}>{agoText(t.lastOkAt, now)}{t.lastMs != null ? <div className="muted" style={SUB}>한 번에 {durText(t.lastMs)}</div> : null}</td>
                </tr>
              );
            })}</tbody>
          </STable>
        </div>
      )}
    </div>
  );
}
