/**
 * 서버 관리자 비밀번호 일괄 변경(v3.92 — 도구 키 pwrotate · 시안 docs/design/admin-password-rotation).
 *   침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾸고, 바꾼 값을 암호화한 원장에 남겨 다음 회차에 쓴다.
 *   권한은 서버가 집행한다(admin · 전체 범위 · 설정 소유자 등급 · 상태 변경과 값 열람은 본인 OTP) — 이 화면은 그 결과를 보여 줄 뿐이다.
 *   탭은 주소 해시에 싣는다(새로고침 · 뒤로가기 유지).
 */
import React, { useState } from 'react';
import { usePolling } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { useHashTab } from '../../hooks/useHashTab.js';
import { PW_TABS } from './pwrotate/pwText.js';
import PwRun from './pwrotate/PwRun.jsx';
import PwNew from './pwrotate/PwNew.jsx';
import PwFolder from './pwrotate/PwFolder.jsx';
import PwTargets from './pwrotate/PwTargets.jsx';
import PwPolicy from './pwrotate/PwPolicy.jsx';
import PwLedger from './pwrotate/PwLedger.jsx';
import PwSurvey from './pwrotate/PwSurvey.jsx';
import PwAd from './pwrotate/PwAd.jsx';
import PwSettings from './pwrotate/PwSettings.jsx';

export default function PwRotateTool() {
  const [tab, setTab] = useHashTab({ base: ['tools', 'pwrotate'], valid: PW_TABS.map((t) => t[0]), fallback: 'run' });
  const { data: status, error, loading } = usePolling('/admin/pwrotate/status', {}, 15_000);
  const [preset, setPreset] = useState(null);   // VM 폴더 · 대상 탭에서 '이 범위로 회차 만들기'
  const [openOp, setOpenOp] = useState('');     // 새 회차를 만든 뒤 진행 탭에서 바로 열 회차
  // 진행 탭의 '고른 회차' 와 닫기 · 취소 · 다시 판정의 결과 문구는 **여기(도구)** 에 둔다(v3.118 3차 F2) — 진행 탭 안에 두면 원장 등 다른 탭을 다녀올 때 PwRun 이 새로 만들어져
  //   고른 회차가 기본 선택으로 돌아가고 결과 문구가 사라졌다. 도구를 떠나면(다른 도구로) 함께 사라진다.
  const [runSel, setRunSel] = useState('');
  const [runNotes, setRunNotes] = useState({});   // { [회차 id]: { ok, text } }

  if (loading && !status) return <Loading />;
  if (error && !status) return <ErrorBox message={error} />;
  if (!status) return null;

  const go = (k) => setTab(k);
  const startNew = (p) => { setPreset(p); go('new'); };
  const common = { status, go };
  return (
    <div data-pwrotate="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {status.demo ? <div className="card muted" style={{ fontSize: 12.5 }}>데모(mock) 모드입니다 — 서버에 접속하지 않고 가짜 통로로 흐름만 보여 줍니다. 여기서 바꾼 값은 실제 서버와 관계없습니다.</div> : null}
      {status.key && !status.key.ok ? <div className="error-box">{status.key.reason || '암호화 키가 준비되지 않았습니다 — 설정 › 비밀 저장 상태를 확인하세요.'} 새 값을 안전하게 기록할 수 없어 회차를 만들 수 없습니다.</div> : null}
      {!status.authEnabled && !status.demo ? <div className="error-box">로그인 인증이 꺼진 포탈입니다 — 누가 요청했는지 알 수 없어 서버 비밀번호를 바꾸거나 원장 값을 열 수 없습니다. 인증을 켜고 OTP 를 등록한 계정으로 하세요.</div> : null}
      {status.settingsError ? <div className="error-box">설정 파일을 읽지 못했습니다 — 기본값으로 동작합니다. 읽기 오류(권한 등)가 풀릴 때까지 서버가 저장을 거절합니다(원본을 덮어쓰지 않게) — 파일을 확인한 뒤 다시 여세요.</div> : null}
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
      {tab === 'run' && <PwRun {...common} openOp={openOp} onOpened={() => setOpenOp('')} sel={runSel} setSel={setRunSel} notes={runNotes} setNotes={setRunNotes} />}
      {tab === 'new' && <PwNew {...common} preset={preset} onClearPreset={() => setPreset(null)} onCreated={(id) => { setPreset(null); setOpenOp(id); go('run'); }} />}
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
