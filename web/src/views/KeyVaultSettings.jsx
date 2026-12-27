/**
 * KeyVaultSettings.jsx — 설정 › 보안 › 키볼트(컨펌한 시안 2판 ② · ③ — docs/design/key-vault). 여기는 틀(머리 · 숫자 · 탭)이고 탭의 내용은 keyvault/ 폴더에 있다.
 *
 *  · 조회는 설정 소유자 등급 · 쓰기는 거기에 본인 OTP(서버가 막는다 — routes/api/keyVault.js). 값(비밀번호 · 키)은 보내기만 하고 다시 받지 않는다.
 *  · 상시로 묻지 않는다(마운트 1회 + 버튼 + 저장 뒤 + 가져오기의 접속 시험이 끝난 뒤 — 도는 것을 아는 동안만 JobWatch 가 묻는다). 다시 읽기가 실패하면 앞서 읽은 화면을 두고 띠로 말한다. 늦게 온 이전 응답은 버린다(gen).
 *  · 주소: #/settings/key-vault/<탭>[/<대상>] — 다른 화면의 ‘키볼트에서 넣기 · 보기’ 가 대상을 바로 연다(keyvault/kvText.js kvHref). 연 대상과 주소는 언제나 같다 — 닫으면 주소에서도 빠진다.
 *    주소나 사용 기록에서 연 대상이 지금 고른 칸에 없으면, 그 대상을 읽은 뒤 표도 그 법인 · 구분으로 한 번 옮긴다(settleTarget).
 *  · 알림(say)은 붙박이 띠다 — 저장 단추가 표 아래에 있어 위쪽 한 줄로는 보이지 않는다. 실패 · 주의는 닫을 때까지 남고, 이 화면을 떠난 뒤 온 답은 다음에 열 때 보인다(keyvault/kvNotices.js).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { fetchJson } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import BoldText from '../components/boldText.jsx';
import { useHashTab } from '../hooks/useHashTab.js';
import { hashSegments, isUnderBase, tabFromHash } from '../hooks/hashTab.js';
import { toneVar } from './tools/toneVar.js';
import { dateTime } from './sshAccessText.js';
import { Chip, errText, errInline } from './keyvault/kvParts.jsx';
import { corpNameOf, kindOfKey, num, refFromHash } from './keyvault/kvText.js';
import { NO_JOB, accountsHash, cellForTarget, closesForm, jobNote } from './keyvault/kvShell.js';
import { closeNotice, noticeRole, noticeSayer, notices, openVault, reloadVault, watchNotices } from './keyvault/kvNotices.js';
import { gapNote, goneCorpText, kpiOf } from './keyvault/accountsView.js';
import { exportedText, kindTotal } from './keyvault/kindsView.js';
import { vaultHeadline, orphanText, firstMoveText, lostStoreText } from './keyVaultText.js';
import AccountsTab from './keyvault/AccountsTab.jsx';
import KeysTab from './keyvault/KeysTab.jsx';
import UsageTab from './keyvault/UsageTab.jsx';
import ImportsTab from './keyvault/ImportsTab.jsx';
import ImportPage from './keyvault/ImportPage.jsx';
import JobWatch from './keyvault/JobWatch.jsx';
import KindsTab from './keyvault/KindsTab.jsx';
import OrphansPanel from './keyvault/OrphansPanel.jsx';
import { downloadVaultCsv } from './keyvault/kvDownload.js';
import './sshAccess.css';
import './keyvault/kv.css';

const TABS = ['accounts', 'keys', 'usage', 'imports', 'kinds', 'import'];   // import = 가져오기(탭 줄에는 없다 — 자기 화면을 통째로 쓴다)
const BASE = ['settings', 'key-vault'];

export default function KeyVaultSettings() {
  const [tab, setTab] = useHashTab({ base: BASE, valid: TABS, fallback: 'accounts' });
  const [st, setSt] = useState({ loading: true, resp: null, err: null });
  const msgs = useSyncExternalStore(watchNotices, notices, notices); const [say] = useState(noticeSayer);
  const [sel, setCell] = useState(null);        // { corp, kind } — 탭을 오가도 남는다. null = 아직 고르지 않음(AccountsTab 이 첫 법인 · 첫 구분을 고른다)
  const [form, setForm] = useState(null);      // 계정 추가 · 고치기 폼에 넘길 처음 값(null = 닫힘). k 는 열 때마다 바뀐다 — 다시 열면 새 폼이다
  const [target, setTarget] = useState(() => refFromHash(hashSegments(window.location.hash)));   // 연 대상(ref)
  const [follow, setFollow] = useState(target);   // 표를 맞출 대상 — 읽고 나면 '' (사람이 그 뒤에 법인을 옮겨도 되돌리지 않게 한 번만)
  const now = useRef({}); now.current = { tab, sel, form, target, follow }; const formSeq = useRef(0); const leftForm = useRef(null);   // leftForm — 탭을 옮겨 내려간 폼에서 고른 것과 적던 칸의 이름(적은 값은 남기지 않는다)
  const [rev, setRev] = useState(0);           // 다시 읽을 때마다 올라간다 — 탭이 자기 조회를 다시 한다
  const gen = useRef(0); const readAt = useRef(undefined);   // readAt = 지금 보이는 키볼트를 서버가 만든 때
  const load = useCallback(async () => {
    const g = ++gen.current;
    setSt((p) => ({ ...p, loading: true, err: null }));
    try { const r = await fetchJson('/settings/key-vault', {}, undefined, { timeoutMs: 60_000 }); if (g === gen.current) { readAt.current = r?.at; setSt({ loading: false, resp: r, err: null }); setRev((n) => n + 1); } }
    catch (e) { if (g === gen.current) setSt((p) => ({ loading: false, resp: p.resp, err: e })); }
  }, []);
  useEffect(() => { load(); const close = openVault(load); return () => { gen.current += 1; close(); }; }, [load]);
  useEffect(() => {   // 주소가 바뀌었다(뒤로 가기 · 링크) — 계정 탭이면 주소의 대상을 따른다(없으면 닫는다). 다른 탭이면 연 대상을 기억해 둔다
    const on = () => {
      const s = hashSegments(window.location.hash); if (!isUnderBase(window.location.hash, BASE) || (s[2] && s[2] !== 'accounts')) return;
      const r = refFromHash(s); if (r === now.current.target) return;
      setTarget(r); setFollow(r);
    };
    window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on);
  }, []);
  const jobs = useRef(NO_JOB); const [testing, setTesting] = useState(false);
  /** 접속 시험의 상태를 읽은 화면이 알린다(가져오기 · 이력 · JobWatch). */
  const noteJob = useCallback((job) => { const x = jobNote(jobs.current, job, readAt.current); jobs.current = x.next; setTesting(x.next.running); if (x.reload) load(); }, [load]);
  const v = st.resp;
  /** 계정 탭의 주소를 연 대상에 맞춘다. 이력에 쌓지 않는다 — 대상을 여닫을 때마다 뒤로 가기가 한 칸씩 늘지 않게. */
  const syncHash = useCallback((ref) => { const h = accountsHash(ref); if (isUnderBase(window.location.hash, BASE) && window.location.hash !== h) window.history.replaceState(null, '', h); }, []);
  /** 탭 옮기기 — 이미 그 탭이면 주소를 다시 쓰지 않는다(탭 주소에는 대상이 없어, 쓰면 연 대상이 주소에서 빠진다). */
  const go = useCallback((t) => { if (tabFromHash(window.location.hash, BASE, TABS) !== t || now.current.tab !== t) setTab(t); if (t === 'accounts') syncHash(now.current.target); }, [setTab, syncHash]);
  const setSel = useCallback((next) => {
    if (closesForm(now.current.form, now.current.sel, next)) { setForm(null); say('법인 · 구분을 옮겨, 저장하지 않은 ‘계정 추가’ 폼을 닫았습니다.'); }
    now.current.sel = next; setCell(next);
  }, [say]);
  const showTarget = useCallback((ref, { follow: f = true } = {}) => { const to = f ? ref : ''; Object.assign(now.current, { target: ref, follow: to }); setTarget(ref); setFollow(to); if (now.current.tab === 'accounts') syncHash(ref); }, [syncHash]);
  /** 대상을 읽었다(못 읽었으면 t = null) — 고른 칸에 없는 대상이면 표를 그 칸으로 한 번 옮긴다. */
  const settleTarget = useCallback((ref, t) => { if (now.current.follow !== ref) return; now.current.follow = ''; setFollow(''); const to = cellForTarget(now.current.sel, t); if (to) setSel(to); }, [setSel]);
  const kv = useMemo(() => ({
    view: v, rev, reload: reloadVault, noteJob, say, sel, setSel, form, left: leftForm, openForm: (f = {}) => { setForm({ ...f, k: ++formSeq.current }); go('accounts'); },
    closeForm: (k) => setForm((p) => (typeof k === 'number' && p?.k !== k ? p : null)),   // k = 닫을 폼. 늦게 끝난 저장이 그 뒤에 새로 연 폼을 닫지 않게
    target, openTarget: showTarget, closeTarget: () => showTarget(''), following: !!follow, settleTarget, go,
    corpName: (id) => corpNameOf(v, id), kindOf: (key) => kindOfKey(v, key),
  }), [v, rev, noteJob, say, sel, setSel, form, target, showTarget, follow, settleTarget, go]);

  if (st.err && !v) return <div className="ssa"><ErrorBox error={st.err} /></div>;
  if (!v) return <div className="ssa"><p className="ssa-note">읽는 중…</p></div>;
  const head = vaultHeadline(v.status); const bm = v.status?.bm || {}; const k = kpiOf(v); const idleDays = v.kpi?.idleDays || 90;
  const cnt = (n) => (n === undefined ? null : num(n)); const gap = gapNote(v, kv.corpName); const lostStore = lostStoreText(v.state); const gone = sel ? goneCorpText(v, sel.corp) : ''; const moved = firstMoveText(bm, dateTime); const left = orphanText(bm);
  // 빠진 곳은 **내보낸 때**의 상태로 말한다 — 화면을 연 뒤에 vCenter 가 끊겼을 수 있다(다시 읽지 못하면 화면이 아는 것으로)
  const csv = async () => {
    try { await downloadVaultCsv(); } catch (e) { say(`내보내지 못했습니다 — ${errText(e)}`, 'bad'); return; }
    const now = await fetchJson('/settings/key-vault', {}, undefined, { timeoutMs: 15_000 }).catch(() => v); const r = exportedText(now, (id) => corpNameOf(now, id)); say(r.text, r.tone);
  };
  const says = msgs.length > 0 && (
    <div className="kv-say">
      {msgs.map((m) => <p key={m.id} className={m.tone} role={noticeRole(m.tone)}><span>{m.text}</span><button className="btn btn-sm" type="button" onClick={() => closeNotice(m.id)}>닫기</button></p>)}
    </div>
  );
  const stale = st.err && <p className="ssa-banner" style={{ color: toneVar('bad') }}>다시 읽지 못했습니다 — 아래는 이전에 읽은 화면입니다({errInline(st.err)}).</p>;
  if (tab === 'import') return <div className="ssa kv">{says}{stale}<ImportPage kv={kv} /></div>;
  return (
    <div className="ssa kv">
      {testing && <JobWatch onJob={noteJob} />}
      {says}
      <div className="ssa-head">
        <div className="ssa-title"><p className="ssa-note">접속 계정을 법인별 · 구분별로 한 곳에 둡니다. 각 기능은 여기서 계정을 받아 접속합니다.</p></div>
        <div className="ssa-acts">
          <button className="btn btn-sm" type="button" onClick={load} disabled={st.loading}>{st.loading ? '읽는 중…' : '다시 읽기'}</button>
          <button className="btn btn-sm" type="button" onClick={csv}>내보내기(값 제외)</button>
          <button className="btn btn-sm" type="button" onClick={() => go('import')}>가져오기(CSV · Excel)</button>
          <button className="btn btn-sm primary" type="button" disabled={!!gone} title={gone || undefined} onClick={() => kv.openForm({})}>계정 추가</button>
        </div>
      </div>
      {stale}
      <div className="ssa-kpis kv-kpis">
        <div className="ssa-kpi kv-kpi-w">
          <span className="ssa-sub">저장 방식</span>
          {head.strong ? <b><Chip tone={head.tone}>{head.title}</Chip>{head.strong}</b> : <span><Chip tone={head.tone}>{head.title}</Chip></span>}
          <span className="ssa-note"><BoldText text={head.text} />{head.link && <> <a href={head.link.href}>{head.link.label}</a></>}</span>
        </div>
        <div className="ssa-kpi" title={k.title || undefined}><span className="ssa-sub">계정이 걸린 대상</span><b>{num(k.covered)}<span className="ssa-sub"> / {num(k.total)}</span></b></div>
        <div className="ssa-kpi" title={k.title || undefined}><span className="ssa-sub">계정 없음</span><b>{num(k.none)}</b>{k.pending || k.unknown || k.edge ? <span className="ssa-sub">{[k.pending && `승인 대기 ${num(k.pending)}`, k.unknown && `모름 ${num(k.unknown)}`, k.edge && `엣지에서 정함 ${num(k.edge)}`].filter(Boolean).join(' · ')}</span> : null}</div>
        <div className="ssa-kpi" title={k.title || undefined}><span className="ssa-sub">미확인</span><b style={k.unverified ? { color: toneVar('warn') } : undefined}>{num(k.unverified)}</b></div>
        <div className="ssa-kpi" title={k.title || undefined}><span className="ssa-sub">정지</span><b style={k.stopped ? { color: toneVar('bad') } : undefined}>{num(k.stopped)}</b></div>
        <div className="ssa-kpi"><span className="ssa-sub">{idleDays}일 넘게 안 쓰인 계정</span><b>{num(k.idle)}</b>{k.idleUnknown ? <span className="ssa-sub">기록이 짧아 모름 {num(k.idleUnknown)}</span> : null}</div>
      </div>
      {v.writeIssue && head.tone === 'ok' && <p className="ssa-banner" style={{ color: toneVar('bad') }}>{v.writeIssue.reason}</p>}
      {Object.entries(v.errors || {}).map(([f, e]) => <p key={f} className="ssa-banner" style={{ color: toneVar('bad') }}>{e.reason} 이 종류의 칸은 ‘모름’ 입니다.</p>)}
      {gap && <p className="ssa-note">{gap}</p>}
      {v.corpsUnreadable && <p className="ssa-banner" style={{ color: toneVar('bad') }}>법인 등록부(datacenters.json)를 읽지 못했습니다 — 대상이 어느 법인인지 알 수 없습니다.</p>}
      {lostStore && <p className="ssa-banner" style={{ color: toneVar('bad') }}>{lostStore}</p>}
      {moved && <p className="ssa-note">{moved}</p>}
      {left && <OrphansPanel kv={kv} text={left} total={bm.orphans.n} />}
      <div className="ssa-tabs" role="tablist" aria-label="키볼트 보기">
        {[['accounts', '계정 — 법인 × 구분'], ['keys', 'SSH 키', cnt(v.keys?.count)], ['usage', '사용 기록'], ['imports', '가져오기 이력'], ['kinds', '구분 관리', cnt(kindTotal(v))]].map(([key, label, c]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`ssa-tab${tab === key ? ' on' : ''}`} onClick={() => go(key)}>{label}{c != null && <span className="kv-cnt"> {c}</span>}</button>
        ))}
      </div>
      {tab === 'accounts' && <AccountsTab kv={kv} />}
      {tab === 'keys' && <KeysTab kv={kv} />}
      {tab === 'usage' && <UsageTab kv={kv} />}
      {tab === 'imports' && <ImportsTab kv={kv} />}
      {tab === 'kinds' && <KindsTab kv={kv} />}
    </div>
  );
}
