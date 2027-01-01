/**
 * 서버 관리자 비밀번호 일괄 변경(v3.92 — 도구 키 pwrotate · 시안 docs/design/admin-password-rotation).
 *   침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾸고, 바꾼 값을 암호화한 원장에 남겨 다음 회차에 쓴다.
 *   권한은 서버가 집행한다(admin · 전체 범위 · 설정 소유자 등급 · 상태 변경과 값 열람은 본인 OTP) — 이 화면은 그 결과를 보여 줄 뿐이다.
 *   탭은 주소 해시에 싣는다(새로고침 · 뒤로가기 유지).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePolling } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { useHashTab } from '../../hooks/useHashTab.js';
import { PW_TABS, edgeNotices, hashOp, isRunHash, runHash } from './pwrotate/pwText.js';
import PwRun from './pwrotate/PwRun.jsx';
import PwNew from './pwrotate/PwNew.jsx';
import PwFolder from './pwrotate/PwFolder.jsx';
import PwTargets from './pwrotate/PwTargets.jsx';
import PwPolicy from './pwrotate/PwPolicy.jsx';
import PwLedger from './pwrotate/PwLedger.jsx';
import PwSurvey from './pwrotate/PwSurvey.jsx';
import PwAd from './pwrotate/PwAd.jsx';
import PwSettings from './pwrotate/PwSettings.jsx';
import { StaleNote } from './pwrotate/pwCommon.jsx';
import { pollFailText } from './pwrotate/pwTabsText.js';
import './pwrotate/pwRotate.css';

const STATUS_MS = 15_000;
// 상태 조회의 실패가 이만큼 이어지면 낡았다고 말한다 — 다음 조회(주기 ±10%)의 답까지 실패했을 때다. 한 번 삐끗한 것은 말하지 않는다(3차 YE-7)
const STALE_AFTER = STATUS_MS + 10_000;

export default function PwRotateTool() {
  const [tab, setTab] = useHashTab({ base: ['tools', 'pwrotate'], valid: PW_TABS.map((t) => t[0]), fallback: 'run' });
  // 상태는 15초마다 읽고, 동작이 성공하면 한 번 더 읽는다(`reread` — v3.141 2차 E-21 재현: 닫은 회차가 위 목록에는 최대 15초 ‘쉬는 중’ 이었다). 읽는 길은 이 주기 조회 하나다 —
  //   따로 읽어 덮으면 어느 쪽이 새것인지 갈린다. 물음을 바꿔 다시 읽는 동안은 앞의 값을 그대로 보인다(비우면 탭이 새로 만들어져 적던 것이 사라진다).
  const [again, setAgain] = useState(0);
  const reread = useCallback(() => setAgain((n) => n + 1), []);
  const { data, error, loading } = usePolling('/admin/pwrotate/status', again ? { again } : {}, STATUS_MS);
  const kept = useRef(null); if (data) kept.current = data;
  const status = data || kept.current;
  // 앞의 값이 남아 있어도 읽기가 이어서 실패하면 말한다(v3.141 3차 YE-7 재현: 여덟 번 실패해도 아무 말이 없어, 낡은 회차 목록 · 승인 요청이 지금 것처럼 보였다). 훅은 몇 번째 실패인지 주지 않고,
  //   같은 글로 또 실패하면 다시 그리지도 않는다 — 첫 실패부터의 시간으로 센다. 다시 읽는 동안(값도 오류도 없다)은 앞의 판정 그대로다: 동작을 누를 때마다 처음부터 세면 끝내 말하지 못한다
  const bad = useRef(''); if (data || error) bad.current = error || '';
  const failing = !!bad.current;
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!failing) { setStale(false); return undefined; }
    const t = setTimeout(() => setStale(true), STALE_AFTER);
    return () => clearTimeout(t);
  }, [failing]);
  const [preset, setPreset] = useState(null);   // VM 폴더 · 대상 탭에서 '이 범위로 회차 만들기'
  const [openOp, setOpenOp] = useState('');     // 새 회차를 만든 뒤 진행 탭에서 바로 열 회차
  // 진행 탭의 '고른 회차' 와 닫기 · 취소 · 다시 판정의 결과 문구는 **여기(도구)** 에 둔다(v3.118 3차 F2) — 진행 탭 안에 두면 원장 등 다른 탭을 다녀올 때 PwRun 이 새로 만들어져
  //   고른 회차가 기본 선택으로 돌아가고 결과 문구가 사라졌다. 도구를 떠나면(다른 도구로) 함께 사라진다.
  //   고른 회차는 주소에도 싣는다(v3.141 F-29 — `#/tools/pwrotate/run/<회차 id>`): 새로고침해도 보던 회차가 남고, 승인할 사람에게 그 주소로 알릴 수 있다.
  const [runSel, setRunSel] = useState(() => hashOp(window.location.hash));
  const [runNotes, setRunNotes] = useState({});   // { [회차 id]: { ok, text, top? } } — top 은 회차 상자 **위**의 한 줄(만든 직후의 결과 · 회차가 옮겨졌다는 말)
  const at = useRef({ tab, runSel }); at.current = { tab, runSel };   // 늦게 온 응답 · 주소 변화가 '지금' 보는 화면을 알게
  // 새 회차 폼의 표지 — 폼은 그 탭에 들어올 때마다 새로 만들어진다. 들고 날 때마다 늘려, 만들기의 응답이 왔을 때 **누른 그 폼**이 아직 화면에 있는지 견준다(v3.141 2차 E-6)
  const form = useRef({ on: false, no: 0 });
  if (form.current.on !== (tab === 'new')) form.current = { on: tab === 'new', no: form.current.no + 1 };
  const [late, setLate] = useState(null);       // 다른 화면을 보는 사이 끝난 만들기의 결과 { id, ok, text } — 탭 · 회차를 옮기면 거둔다(결과는 그 회차 상자 위에도 남는다)
  useEffect(() => { setLate(null); }, [tab, runSel]);
  useEffect(() => {
    // 받은 링크 · 뒤로 가기로 주소의 회차가 바뀌면 그 회차를 연다. ‘진행’ 탭이나 도구 메뉴를 또 눌러 주소에서 회차가 빠졌으면 다시 채운다(replaceState — 이력을 쌓지 않는다)
    const onHash = () => {
      const { hash } = window.location;
      if (!isRunHash(hash)) return;
      const id = hashOp(hash);
      if (!id) { if (at.current.runSel) window.history.replaceState(null, '', runHash(at.current.runSel)); return; }
      if (id !== at.current.runSel) { setRunSel(id); setOpenOp(id); }
    };
    window.addEventListener('hashchange', onHash);
    // 도구를 떠난 뒤에 온 만들기 응답도 '그 폼이 없는' 경우다 — 주소를 바꿔 이 도구로 끌고 오지 않는다
    return () => { window.removeEventListener('hashchange', onHash); form.current = { on: false, no: form.current.no + 1 }; };
  }, []);
  useEffect(() => {
    const { hash } = window.location;
    if (tab === 'run' && runSel && isRunHash(hash) && hashOp(hash) !== runSel) window.history.replaceState(null, '', runHash(runSel));
  }, [tab, runSel]);

  if (loading && !status) return <Loading />;
  if (error && !status) return <ErrorBox message={error} />;
  if (!status) return null;

  const go = (k) => setTab(k);
  const startNew = (p) => { setPreset(p); go('new'); };
  // 회차를 만든 뒤 — 결과 한 줄(note)은 그 회차 상자 위에 남긴다. 만들기는 오래 걸릴 수 있다: 그 사이 다른 탭으로 옮겼거나 **다른 폼을 새로 연** 사람의 화면은 바꾸지 않고 알림 한 줄만 보인다
  //   (v3.141 — F-2 와 같은 부류 · 2차 E-6 재현: 탭만 보면 새 폼도 '새 회차' 라, 두 번째 폼을 적는 중에 회차 화면으로 넘어가고 고른 서버가 사라졌다).
  //   이 함수는 그려질 때의 폼 번호와 범위를 들고 있다 — 만들기를 누른 폼은 자기 때의 것을 부른다.
  const mine = form.current.no;
  const onCreated = (id, note) => {
    if (note?.text) setRunNotes((p) => ({ ...p, [id]: { ok: note.ok, text: note.text, top: 'created' } }));
    reread();
    if (form.current.no !== mine) {
      if (!form.current.on) setPreset((p) => (p === preset ? null : p));   // 이미 쓴 범위만 거둔다 — 새로 고른 범위 · 지금 열린 폼의 범위는 건드리지 않는다
      if (at.current.tab !== 'run' || at.current.runSel !== id) setLate({ id, ok: note?.ok !== false, text: note?.text || '회차를 만들었습니다.' });   // 목록에서 먼저 그 회차를 연 사람에게는 상자 위의 한 줄이 이미 말한다
      return;
    }
    setPreset(null); setOpenOp(id); go('run');
  };
  const lateOp = late ? (status.ops || []).find((o) => o.id === late.id) : null;
  const common = { status, go, reread };
  // 한글은 낱말 단위로 줄을 바꾸고, 칸보다 긴 글자(영문 코드 · 이름)만 끊는다(v3.141 2차 E-14 재현: ‘있/는지만’). 물려받는 속성이라 모든 탭과 그 안의 확인 · 열람 창까지 이어진다.
  // 뿌리에는 anywhere 를 쓰지 않는다 — 칸의 최소 폭까지 줄여 긴 법인 이름 옆의 대수(16)가 두 줄로 꺾였다(400px 실측). 최소 폭을 줄여야 하는 표 칸은 그 칸이 스스로 적는다
  return (
    <div data-pwrotate="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, wordBreak: 'keep-all', overflowWrap: 'break-word' }}>
      {status.demo ? <div className="card muted" style={{ fontSize: 12.5 }}>데모(mock) 모드입니다 — 서버에 접속하지 않고 가짜 통로로 흐름만 보여 줍니다. 여기서 바꾼 값은 실제 서버와 관계없습니다. 여기서 만든 회차 · 원장 · 추가 대상 · AD 연결은 데모 저장소에만 남아 실제 데이터 소스에서는 보이지 않고, 포탈에 저장된 서버 비밀번호도 바꾸지 않습니다. 설정 탭의 값은 실제 모드와 함께 쓰므로 여기서 바꾸면 실제 모드에도 남습니다.</div> : null}
      {status.key && !status.key.ok ? <div className="error-box">{status.key.reason || '암호화 키가 준비되지 않았습니다 — 설정 › 보안 › 자격증명 저장 방식에서 상태를 확인하세요.'} 새 값을 안전하게 기록할 수 없어 회차를 만들 수 없습니다.</div> : null}
      {!status.authEnabled && !status.demo ? <div className="error-box">로그인 인증이 꺼진 포탈입니다 — 누가 요청했는지 알 수 없어 서버 비밀번호를 바꾸거나 원장 값을 열 수 없습니다. 인증을 켜고 OTP 를 등록한 계정으로 하세요.</div> : null}
      {status.settingsError ? <div className="error-box">{status.settingsError.reason || '설정 파일을 읽지 못했습니다 — 그때까지 회차 만들기 · 사전 점검 · 변경은 시작하지 않습니다.'}</div> : null}
      {edgeNotices(status.edges, { demo: status.demo }).map((x) => <div key={x.k} className={x.stop ? 'error-box' : 'card muted'} data-pw-edge={x.k} style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{x.text}</div>)}
      {failing && stale ? <StaleNote error={`회차 목록 · 설정 · 설정 변경 요청 · 엣지 안내를 계속 읽지 못하고 있습니다 — ${pollFailText(bad.current)}`} /> : null}
      <div role="tablist" aria-label="비밀번호 일괄 변경 보기"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 3, background: 'var(--panel-deep)', border: '1px solid var(--border)', borderRadius: 10, maxWidth: '100%', minWidth: 0, alignSelf: 'flex-start' }}>
        {PW_TABS.map(([k, label]) => {
          const on = k === tab;
          return (
            <button key={k} type="button" role="tab" aria-selected={on} onClick={() => go(k)}
              style={{ minHeight: 34, padding: '0 14px', borderRadius: 8, border: 'none', cursor: 'pointer', fontSize: 13, fontWeight: on ? 800 : 600, whiteSpace: 'nowrap', color: on ? '#fff' : 'var(--text-dim)', background: on ? 'var(--accent)' : 'transparent' }}>
              {label}
            </button>
          );
        })}
      </div>
      {late ? <div role="status" data-pw-late="" style={{ fontSize: 12.5, color: late.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>앞서 누른 만들기{lateOp ? `(${lateOp.campaign})` : ''}의 결과입니다 — {late.text} 지금 화면은 그대로 두었습니다. 그 회차는 ‘진행’ 탭의 목록에서 여세요.</div> : null}
      {tab === 'run' && <PwRun {...common} openOp={openOp} onOpened={() => setOpenOp('')} sel={runSel} setSel={setRunSel} notes={runNotes} setNotes={setRunNotes} />}
      {tab === 'new' && <PwNew {...common} preset={preset} onClearPreset={() => setPreset(null)} onCreated={onCreated} />}
      {tab === 'folder' && <PwFolder {...common} onNew={startNew} />}
      {tab === 'targets' && <PwTargets {...common} onNew={startNew} />}
      {tab === 'policy' && <PwPolicy {...common} onNew={startNew} />}
      {tab === 'ledger' && <PwLedger {...common} />}
      {tab === 'survey' && <PwSurvey {...common} />}
      {tab === 'ad' && <PwAd {...common} />}
      {tab === 'settings' && <PwSettings {...common} />}
    </div>
  );
}
