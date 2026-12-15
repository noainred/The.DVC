import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keptNote } from '../loadErrorText.js';
import { fetchJson, postJson, putJson, delJson } from '../../api.js';
import { useHashTab } from '../../hooks/useHashTab.js';
import { BareosDigestSettings } from './BareosRehearsal.jsx';   // v2.862 일일 요약 메일
import { BareosHealthSettings } from './BareosHealth.jsx';   // v2.892 사전 점검
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import BoldText from '../../components/boldText.jsx';
import BareosInstallPanel from './BareosInstall.jsx';
import BareosCorpPanel from './BareosCorp.jsx';
import BareosAccountsPanel from './BareosAccounts.jsx';
import { requireChanged } from '../changeResult.js';
import { droppedSecretNote } from '../droppedSecretText.js';
import {
  diagView, configurePermNote, resourcesNote, directorPrepBlock, fdIniTemplate, PREP_CHECKLIST, autoSetupDirectorText, autoSetupFdText, thumbprintText,
  outcomeUnknown, missingText, preflightView, preflightSummary, autoSetupFdPluginText, fillEmptyMapping, directorFormPatch, withRelayWait, secText, relayKindLabel, SETTINGS_READ_ONLY,
  VMWARE_POOL_FULL, VMWARE_SCHEDULE, WEEKDAYS, WEEKDAY_LABEL, MAPPING_FIELDS, newMappingRow, vcSlug,
  fillResultText, directorPlanFiles, directorConflicts, freeConsoleName, consoleTaken, conflictText, ownFromPaths, catalogErrorText,
  directorAgentAdvice, directorAgentAdviceText, defaultsPatch, mergeDefaultsOnReload,
  bindAllowed, BIND_ONE_TEXT, BIND_PEER_TEXT, SHARED_DIRECTOR_TEXT,   // 52회차 D1 · 104회차 같은 Director 의 다른 등록
  directorsEmptyText, addDirectorLock, sendWithCorruptConfirm,   // 화면 반증 7회차 S7-1 — 손상 설정 위 저장은 확인 뒤 확정으로만
} from './bareosText.js';
import { copyText as copyToClipboard } from '../../util/copyText.js';   // v3.10.6: HTTP 포탈에서도 복사(Clipboard API → execCommand 폴백 · 실패는 false)

/**
 * Bareos VM 백업 › 설정(v2.823 법인별 Director — 전체 범위 관리자).
 * 법인마다 Bareos 서버(Director·SD·FD 한 대)를 등록하고 그 법인 vCenter 를 묶는다. 초기 설치만 된 서버는 편집 화면의 자동 설정 5단계
 * (사전 점검 → Director 리소스 · Pool · Schedule → FD 플러그인 → 매핑 채움·저장 → FD INI · 지문)로 포탈이 설정한다(서버 bareos/autoSetup.js).
 * v2.823 검토(W3): FD INI 는 저장된 매핑의 vcserver·INI 경로를 쓰므로 매핑 채움이 그 앞이다(예전 순서 4·5 는 번호대로 하면 실패했다).
 * SSH·vCenter 비밀번호는 서버에 저장하지 않는다 · 쓰기 단계는 본인 OTP · 포탈이 만들지 않은 파일은 덮어쓰지 않는다(예외: 3단계 myself.conf — 사본을 남기고 제자리 수정).
 * 문구·판정은 bareosText.js 하나(백틱 금지 · 값이 없으면 '—').
 */
const BASE = '/tools/bareos-backup';
const ROW = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };
// v2.845 설정 하위 탭(시안 — 완전 설치 · 법인별 Bareos · 계정 통합은 이 탭 안에서만 보인다: 일반 사용자 메뉴에 없음)
// v2.860(시안 docs/design/bareos-ui-v2 ⑤): 하위 탭 줄 → 왼쪽 목록 5항목 · 주소 넷째 조각(#/tools/bareos-backup/settings/<구획>)이라 새로 고쳐도 그 구획.
//   예전 '기본 설정' 은 Director(표 · 편집 · 자동 설정)와 공통 기본값 · 수집(펼침 구획)으로 나눴다. 구획 안의 내용 · 판정 · 저장 경로는 그대로다.
const SUB_TABS = [['director', 'Director'], ['install', '완전 설치'], ['corp', '법인별 설정'], ['accounts', '계정 통합(중앙)'], ['defaults', '공통 기본값 · 수집']];
const NOTE = { padding: '8px 12px', marginBottom: 10, fontSize: 12.5, lineHeight: 1.6 };
const BTN = { padding: '4px 9px', fontSize: 12 };
// 전역 .input 의 min-width 220px 이 격자 칸·표 칸 입력을 밀어낸다 — 칸 안 입력은 이것으로.
const INP = { minWidth: 0, width: '100%', boxSizing: 'border-box' };
const FIELD = { fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 };
// 칸 라벨이 줄바꿈되어도(예: '콘솔 비밀번호 저장됨') 입력칸 아래끝을 맞춘다(Chromium 1440 확인 — 한 칸만 한 줄 내려가 있었다)
const GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 8, alignItems: 'end' };
const enc = encodeURIComponent;
// W2(v2.822): Director 를 거치는 조회는 자동 재시도하지 않는다(규약 '자동 재시도 금지')
const DIRECTOR_GET = { retries: 0, timeoutMs: 60_000 };
// v2.823 검토(W15): 카드 안 격자 — 400px 에서 칸 최소폭이 카드 내폭보다 커 가로로 넘쳤다
const CARDS = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 12, alignItems: 'start' });
const hostOf = (v) => String(v?.host || '').replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
/** 클립보드 복사 + 결과 안내(W13 — 실패를 삼키지 않는다). */
const copyWith = (say) => (text) => {
  const fail = () => say({ ok: false, text: '복사하지 못했습니다 — 글을 직접 선택해 복사하세요.' });
  copyToClipboard(text).then((ok) => (ok ? say({ ok: true, text: '복사했습니다.' }) : fail()), fail);
};

function Msg({ m }) {
  if (!m) return null;
  return <div className={`banner ${m.ok === false ? 'bad' : m.ok === 'warn' ? 'warn' : 'ok'}`} role={m.ok === false ? 'alert' : 'status'} style={{ marginTop: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}><BoldText text={m.text} /></div>;
}

export function DiagStages({ stages }) {
  return (
    <ol aria-label="연결 진단 단계" style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {stages.map((x) => {
        const v = diagView(x);
        return (
          // v2.848(Chromium 400 — 라벨 칸 17em 고정이라 상세 칸이 84px 로 좁아 조치 문구가 한 줄에 몇 글자씩): 라벨 칸은 폭의 45% 까지 · 조치는 두 칸을 다 쓴다
          <li key={x.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, min(17em, 45%)) minmax(0, 1fr)', gap: '2px 8px', alignItems: 'baseline', fontSize: 12 }}>
            <span style={{ minWidth: 0, wordBreak: 'keep-all' }}><span className={`badge ${v.cls}`} style={{ fontSize: 10.5 }}>{v.mark}</span> {x.label}</span>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span className={x.ok === false ? '' : 'muted'}>{x.detail || '—'}</span>{v.ms && <span className="muted"> · {v.ms}</span>}
            </span>
            {x.hint && <div style={{ gridColumn: '1 / -1', minWidth: 0, overflowWrap: 'anywhere', color: 'var(--amber)' }}>조치: {x.hint}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/* ───────────────────────── 설정 탭 ───────────────────────── */
// v2.878: hashBase — 구획 주소의 앞부분. 기본은 새 자리(전체 설정 › vCenter 관리 › Bareos 백업 서버 = #/settings/bareos/<구획>) ·
//   설정 화면을 못 여는 관리자는 예전 자리(#/tools/bareos-backup/settings/<구획>)에서 같은 화면을 쓴다(BareosBackupTool).
export const SETTINGS_HASH_BASE = Object.freeze(['settings', 'bareos']);
/** 전체 점검 6회차(W-5): Director 자동 설정의 풀 값 — 보낼 값과 미리 보기가 같은 하나 · 범위는 서버 autoSetup.normVmwareExtras 와 같다. */
export function dirPoolsOf(d) { return { fullDays: Number(d?.fullDays), incrDays: Number(d?.incrDays), maxVolumeGB: Number(d?.maxVolumeGB) }; }
export function dirPoolsIssue(d) {
  const p = dirPoolsOf(d);
  const ok = (x, max) => Number.isInteger(x) && x >= 1 && x <= max;
  if (!ok(p.fullDays, 3650) || !ok(p.incrDays, 3650)) return '풀 보존 기간(1~3650일)';
  if (!ok(p.maxVolumeGB, 1024)) return '볼륨 최대 크기(1~1024 GB)';
  return '';
}

export default function SettingsTab({ onSaved, writable = true, hashBase = SETTINGS_HASH_BASE }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState('');
  const [msg, setMsg] = useState(null);
  const [adding, setAdding] = useState(false);
  const [defs, setDefs] = useState(null);
  // U-5(v2.846): 마지막으로 읽은 공통 기본값(원본) — 저장은 이것과 다른 칸만 보내고, 다시 읽으면 고치지 않은 칸은 새 값으로 바꾼다
  const defsBase = useRef(null);
  const [busy, setBusy] = useState(false);
  // v2.845 설정 하위 탭 — 기본 설정(Director · 매핑 · 자동 설정) · 완전 설치(v2.844) · 법인별 Bareos · 계정 통합(중앙). 훅은 조기 return 위.
  const [sub, setSub] = useHashTab({ base: hashBase, valid: SUB_TABS.map(([k]) => k), fallback: 'director' });
  const gen = useRef(0);
  // W14: 늦게 온 이전 응답은 버린다 · keepDefs: 저장하지 않은 공통 기본값 편집은 버리지 않는다
  const load = (keepDefs = true) => {
    const g = ++gen.current;
    return fetchJson(`${BASE}/settings`).then((r) => {
      if (g !== gen.current) return;
      setS(r); setErr(null);
      const prevBase = defsBase.current;
      defsBase.current = { ...r.defaults };
      // U-5: 저장하지 않은 편집은 버리지 않되(keepDefs), 고치지 않은 칸은 다시 읽은 값으로 — 옛 값이 새 rev 를 달고 다시 나가지 않게
      setDefs((f) => (keepDefs && f ? mergeDefaultsOnReload(prevBase, f, r.defaults) : { ...r.defaults }));
    }).catch((e) => { if (g === gen.current) setErr(e); });
  };
  useEffect(() => { load(false); }, []);
  const shell = (body) => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start', minWidth: 0 }}>
      <nav className="card" aria-label="Bareos 설정 구획" data-bareos-settings-nav="" style={{ flex: '0 0 220px', maxWidth: '100%', padding: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {SUB_TABS.map(([k, l]) => {
          const on = sub === k;
          const n = k === 'director' ? s?.directors?.length : null;
          return (
            <button key={k} type="button" aria-current={on ? 'page' : undefined} onClick={() => setSub(k)}
              style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, padding: '0 12px', borderRadius: 8, border: 0, font: 'inherit', fontSize: 13, fontWeight: on ? 800 : 600, cursor: 'pointer', textAlign: 'left', background: on ? 'var(--accent)' : 'transparent', color: on ? '#fff' : 'var(--text-dim)' }}>
              {l}{n != null ? <span style={{ marginLeft: 'auto', fontSize: 11.5, fontWeight: 700, opacity: 0.85 }}>{n}</span> : null}
            </button>
          );
        })}
        <span className="muted" style={{ fontSize: 11, padding: '6px 12px 4px' }}>전 법인 범위 관리자에게만 보입니다</span>
      </nav>
      <div style={{ flex: '999 1 560px', minWidth: 0 }}>{body}</div>
    </div>
  );
  if (sub === 'install') return shell(<BareosInstallPanel writable={writable} />);
  if (sub === 'corp') return shell(<BareosCorpPanel writable={writable} />);
  if (sub === 'accounts') return shell(<BareosAccountsPanel writable={writable} />);
  if (err && !s) return shell(<ErrorBox error={err} />);
  if (!s || !defs) return shell(<Loading />);
  const vcName = (id) => s.vcenters.find((v) => v.id === id)?.name || id;
  const unbound = s.vcenters.filter((v) => !s.sites.some((x) => x.vcenterId === v.id));
  const dir = s.directors.find((d) => d.id === sel) || null;

  const saveDefaults = async () => {
    setBusy(true); setMsg(null);
    try {
      // P4: 읽은 설정 세대를 함께 보낸다 — 그사이 다른 화면이 저장했으면 409(덮지 않는다)
      // U-5: 고친 칸만 보낸다(다른 화면이 그사이 바꾼 칸을 옛 값으로 되돌리지 않게)
      const patch = defaultsPatch(defsBase.current || {}, { ...defs, pollIntervalSec: Number(defs.pollIntervalSec) || undefined });
      if (!Object.keys(patch).length) { setMsg({ ok: true, text: '바뀐 공통 기본값이 없습니다.' }); return; }
      const r = await sendWithCorruptConfirm((resetCorrupt) => putJson(`${BASE}/settings`, { rev: s.rev, defaults: patch, ...(resetCorrupt ? { resetCorrupt: true } : {}) }), '공통 기본값을 저장', (t) => window.confirm(t));
      requireChanged(r);
      setMsg({ ok: true, text: '공통 기본값을 저장했습니다.' });
      await load(false); onSaved();
    } catch (e) {
      setMsg({ ok: false, text: `저장 실패: ${e.message}` });
      if (e?.body?.code === 'stale') await load(true);
    } finally { setBusy(false); }
  };
  const copy = copyWith(setMsg);

  const pol0 = { enabled: true, time: '06:10', off: [], ...(defs.policy || {}) };
  return shell(
    <div>
      {s.demo && <div className="card" style={{ ...NOTE, borderLeft: '3px solid var(--amber)' }}>데모 모드 — 아래 값은 메모리의 데모 설정입니다(지역마다 데모 Director · 편집·저장 안 됨). 실제 Director 를 추가하면 데모가 꺼지고 그쪽 설정으로 바뀝니다.</div>}
      {s.loadError && <div className="banner bad" style={{ marginBottom: 10 }}>설정 파일을 읽지 못했습니다({keptNote(s.loadError)}) — {s.loadError.reason}</div>}
      {/* v2.825.1 버그 점검(G12): 쓰기 범위가 지정된 계정은 서버(fullWriteOnly)가 403 으로 막는다 — 화면이 미리 잠그고 사유를 말한다 */}
      {!writable && <div className="banner warn" style={{ marginBottom: 10 }}>{SETTINGS_READ_ONLY}</div>}
      {err && <div className="banner bad" role="alert" style={{ marginBottom: 10 }}>설정을 다시 읽지 못했습니다({String(err.message || err).slice(0, 160)}) — 화면 값이 최신이 아닐 수 있어 저장을 잠갔습니다. <button type="button" className="logout-btn" style={BTN} onClick={() => load(true)}>다시 읽기</button></div>}
      <Msg m={msg} />


      {sub === 'director' && <>
      <div className="card" style={{ padding: 14, marginTop: 10, marginBottom: 12, minWidth: 0 }}>
        <div style={ROW}>
          <div style={{ minWidth: 0, flex: '1 1 420px' }}>
            <b>법인별 Director</b>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>법인마다 Bareos 서버(Director · SD · FD 한 대)를 등록하고 그 법인의 vCenter 를 묶습니다. 초기 설치만 된 서버는 편집 화면의 자동 설정 5단계로 포탈이 설정합니다.</div>
          </div>
          <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={!!err || !writable || !!addDirectorLock(s.loadError)} title={!writable ? SETTINGS_READ_ONLY : err ? '설정을 다시 읽지 못해 잠갔습니다' : addDirectorLock(s.loadError) || undefined} onClick={() => setAdding((x) => !x)}>{adding ? '닫기' : '+ Director 추가'}</button>
        </div>
        {adding && <AddDirectorForm agents={s.agents || []} withToken={s.agentsWithToken} onDone={async (r) => { setAdding(false); setMsg({ ok: true, text: `‘${r.director.name}’ Director 를 추가했습니다 — 편집에서 vCenter 를 묶고 자동 설정을 진행하세요.` }); await load(true); setSel(r.director.id); onSaved(); }} />}
        <div className="table-wrap" style={{ marginTop: 10, maxHeight: '46vh' }}>
          <STable minWidth={1060}>
            <thead><tr><th>법인</th><th>Director 주소 · 콘솔</th><th>담당</th><th>비밀번호</th><th>법인 vCenter</th><th className="right">백업 대상</th><th data-nosort>동작</th></tr></thead>
            <tbody>
              {s.directors.length === 0 && <tr><td colSpan={7} className="center muted" data-directors-empty={s.loadError ? (s.loadError.readError ? 'read' : 'corrupt') : 'none'} style={{ padding: 18, whiteSpace: 'normal' }}>{directorsEmptyText(s.loadError)}</td></tr>}
              {s.directors.map((d) => {
                const vcs = s.sites.filter((x) => x.directorId === d.id).map((x) => vcName(x.vcenterId));
                return (
                  <tr key={d.id} style={sel === d.id ? { background: 'var(--hover)' } : undefined}>
                    <td data-sort={d.name}><b>{d.name}</b></td>
                    <td data-sort={d.host || ''} style={{ fontSize: 12.5 }}><span style={{ fontFamily: 'var(--font-mono)' }}>{d.host ? `${d.host}:${d.port}` : '—'}</span><div className="muted" style={{ fontSize: 11.5 }}>콘솔 {d.consoleName || '—'} · {d.tlsMax || '—'}</div></td>
                    <td data-sort={d.agent || ''} style={{ fontSize: 12.5 }}>{d.agent ? <span className="badge blue">엣지 {d.agent}</span> : <span className="muted">중앙 직접</span>}</td>
                    <td>{d.hasPassword ? <span className="badge green">저장됨</span> : <span className="badge gray">없음</span>}</td>
                    <td data-sort={vcs.length} style={{ fontSize: 12.5 }}><div style={{ maxWidth: 320, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{vcs.length ? `${vcs.length} · ${vcs.join(' · ')}` : '—'}</div>{vcs.length > 1 && !s.demo && <span className="badge amber" title={SHARED_DIRECTOR_TEXT}>vCenter 둘 이상</span>}</td>
                    <td className="right" data-sort={d.jobs ?? 0}>{d.jobs ?? 0}</td>
                    <td><button type="button" className="logout-btn" style={BTN} onClick={() => setSel(sel === d.id ? '' : d.id)}>{sel === d.id ? '닫기' : '편집'}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
        </div>
        {unbound.length > 0 && s.directors.length > 0 && (
          <div className="banner warn" style={{ marginTop: 10 }}>Director 에 묶이지 않은 vCenter {unbound.length}개 — {unbound.slice(0, 8).map((v) => v.name).join(' · ')}{unbound.length > 8 ? ` 외 ${unbound.length - 8}` : ''}. 묶기 전에는 그 vCenter 의 VM 을 백업 대상으로 등록할 수 없습니다(Director 편집에서 묶습니다).</div>
        )}
      </div>

      {dir && <DirectorEditor key={dir.id} s={s} dir={dir} locked={!!err || !writable}
        onReload={() => load(true)} onSaved={onSaved} onClose={() => setSel('')}
        onDeleted={async (name) => { setSel(''); setMsg({ ok: true, text: `‘${name}’ Director 를 포탈 설정에서 지웠습니다(Bareos 서버는 그대로).` }); await load(true); onSaved(); }} />}
      </>}

      {sub === 'defaults' && <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
        <div className="muted" style={{ fontSize: 12 }}>모든 Director 에 같은 값입니다 — 줄을 눌러 펼쳐 고칩니다(아래 ‘공통 기본값 저장’ 이 앞의 두 구획을 함께 저장합니다).</div>
        <details className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <b>JobDefs · FileSet · 복원 잡 · 기본 레벨 · 조회 주기</b>
            <span className="muted" style={{ fontSize: 12, minWidth: 0, overflowWrap: 'anywhere' }}>{[defs.jobDefs, defs.fileSet, defs.restoreJob].filter(Boolean).join(' · ') || '—'} · {defs.level} · {defs.pollIntervalSec}초</span>
          </summary>
          <div style={GRID}>
            {[['jobDefs', 'JobDefs'], ['fileSet', 'FileSet(범용)'], ['restoreJob', '복원 잡']].map(([k, l]) => (
              <label key={k} className="muted" style={FIELD}>{l}<input className="input" id={`bareos-def-${k}`} style={INP} value={defs[k] || ''} onChange={(e) => setDefs({ ...defs, [k]: e.target.value.trim() })} /></label>
            ))}
            <label className="muted" style={FIELD}>기본 레벨
              <Select className="input" id="bareos-def-level" sort={false} style={INP} value={defs.level} onChange={(e) => setDefs({ ...defs, level: e.target.value })}>
                <option value="Incremental">Incremental</option><option value="Differential">Differential</option><option value="Full">Full</option>
              </Select>
            </label>
            <label className="muted" style={FIELD}>상태 조회 주기(초)<input className="input" id="bareos-def-poll" style={INP} inputMode="numeric" value={defs.pollIntervalSec} onChange={(e) => setDefs({ ...defs, pollIntervalSec: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.6 }}>
            이름은 자동 설정 2단계가 만드는 리소스 이름과 같아야 합니다. 상태 조회는 Director 마다 따로(병렬 · Director 별 시한) 하므로 느린 법인 하나가 나머지를 막지 않습니다.
            주기 범위는 {s.limits?.pollIntervalSec ? `${s.limits.pollIntervalSec.min}~${s.limits.pollIntervalSec.max}초` : '—'}.
          </div>
        </details>
        <details className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <b>Director 정책 수집</b>
            <span className="muted" style={{ fontSize: 12 }}>{pol0.enabled === false ? '꺼짐' : `매일 ${pol0.time || '06:10'}(포탈 시각)`} · 수집할 Director {(s.directors || []).filter((d) => !(pol0.off || []).includes(d.id)).length}/{(s.directors || []).length}</span>
          </summary>
          {/* v2.839 Director 정책 수집(하루 1회 · 읽기 전용 명령) — 공통 기본값과 함께 저장(policy 묶음째) */}
          <div data-bareos-policy-settings="" style={{ marginTop: 10, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(() => {
              const pol = { enabled: true, time: '06:10', optional: { schedules: true, jobdefs: true, filesets: true }, off: [], ...(defs.policy || {}) };
              const set = (patch) => setDefs({ ...defs, policy: { ...pol, ...patch } });
              const opt = { schedules: true, jobdefs: true, filesets: true, ...(pol.optional || {}) };
              const off = new Set(pol.off || []);
              return (<>
                <div style={ROW}>
                  <label className="flex" style={{ alignItems: 'center', gap: 5 }}><input type="checkbox" checked={pol.enabled !== false} onChange={(e) => set({ enabled: e.target.checked })} /> 켜기</label>
                  <label className="flex muted" style={{ alignItems: 'center', gap: 6 }}>매일<input className="input" type="time" aria-label="정책 수집 시각" value={pol.time || '06:10'} onChange={(e) => set({ time: e.target.value })} style={{ width: 132, minWidth: 0 }} />(포탈 시각)</label>
                </div>
                <div style={ROW}>
                  <span className="muted">선택 명령(show — 포탈 콘솔 Profile 에 show 가 있어야 합니다)</span>
                  {[['schedules', 'Run 줄'], ['jobdefs', 'JobDefs'], ['filesets', 'FileSet']].map(([k, l]) => (
                    <label key={k} className="flex" style={{ alignItems: 'center', gap: 5 }}><input type="checkbox" checked={opt[k] !== false} onChange={(e) => set({ optional: { ...opt, [k]: e.target.checked } })} /> {l}</label>
                  ))}
                </div>
                {(s.directors || []).length > 0 && (
                  <div style={ROW}>
                    <span className="muted">수집할 Director</span>
                    {(s.directors || []).map((d) => (
                      <label key={d.id} className="flex" style={{ alignItems: 'center', gap: 5 }}><input type="checkbox" checked={!off.has(d.id)} onChange={(e) => { const n = new Set(off); if (e.target.checked) n.delete(d.id); else n.add(d.id); set({ off: [...n] }); }} /> {d.name}</label>
                    ))}
                  </div>
                )}
                <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
                  읽기 전용 명령만 보냅니다(status scheduler · llist pools · list volumes · show schedules/jobdefs/filesets) · Director 마다 시한 · 실패하면 30분 뒤 다시(하루 3번까지) ·
                  결과는 Bareos › 정책 · 보존 과 Backup › Summary 의 풀 · 스케줄 칸에 쓰입니다. 이미 자동 설정한 Director 는 Profile 의 Command ACL 에 show 를 직접 더해야 show 명령이 됩니다.
                </div>
              </>);
            })()}
          </div>
        </details>
        <div style={{ ...ROW }}>
          <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy || !!err || s.demo || !writable} title={!writable ? SETTINGS_READ_ONLY : undefined} onClick={saveDefaults}>{busy ? '저장 중…' : '공통 기본값 저장'}</button>
          <span className="muted" style={{ fontSize: 11.5 }}>자동 설정 · 법인별 설정 쓰기의 본인 OTP 재확인은 설정 › 세션 보안에서 정합니다.</span>
        </div>
        {/* v2.862 일일 요약 메일(따로 저장 — 공통 기본값 저장과 섞지 않는다) */}
        <details className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <b>일일 요약 메일</b>
            <span className="muted" style={{ fontSize: 12 }}>법인별 최근 24시간 결과 · 실패한 VM · 복원 · 복원 검증</span>
          </summary>
          <div style={{ marginTop: 10 }}><BareosDigestSettings /></div>
        </details>
        {/* v2.892 사전 점검(따로 저장 — 공통 기본값 저장과 섞지 않는다) */}
        <details className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <b>사전 점검</b>
            <span className="muted" style={{ fontSize: 12 }}>FD → vCenter:443 · 인증서 지문 · Director 콘솔 · SD 디스크 여유 — 매일 정한 시각(기본 20:00)</span>
          </summary>
          <div style={{ marginTop: 10 }}><BareosHealthSettings writable={writable} /></div>
        </details>
        <details className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <b>법인 서버 사전 준비 — 패키지 설치만</b>
            <span className="muted" style={{ fontSize: 12 }}>Rocky · RHEL 9 · bareos-director · storage · filedaemon · vmware-plugin · FD INI 틀 복사</span>
          </summary>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.7 }}>
            <li>Rocky · RHEL 9 서버 한 대에 bareos-director · bareos-storage · bareos-filedaemon · bareos-vmware-plugin(+ python3 FD 플러그인)을 설치하고 서비스를 켭니다.</li>
            <li>포탈 서버에서 그 서버의 Director 9101 과 SSH 22(root 비밀번호 로그인)가 열려 있어야 합니다.</li>
            {PREP_CHECKLIST.map((t) => <li key={t}>{t}</li>)}
          </ul>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>나머지(콘솔 · Profile · FileSet · JobDefs · 복원 잡 · Pool · Schedule · FD 플러그인 · 매핑 · FD INI)는 Director 편집 화면의 자동 설정 5단계가 합니다. 손으로 넣으려면 그 화면 2단계의 ‘사전 준비 블록 복사’ 를 쓰세요.</div>
          <div style={{ ...ROW, marginTop: 8 }}><button type="button" className="logout-btn" style={BTN} onClick={() => copy(fdIniTemplate({}))}>FD INI 틀 복사</button></div>
        </details>
      </div>}
    </div>
  );
}

/**
 * v2.824 담당 — 중앙 직접('') 또는 그 법인 엣지(중앙이 아는 엣지 이름만 — 서버도 같은 목록으로 거른다).
 * 검토 W11: 저장된 값은 목록에 없어도 늘 선택지로 남기고 '목록에 없음' 을 붙인다(다른 값으로 바꿨다가 되돌릴 수 있게) ·
 * 대행 작업 인출은 엣지별 개별 토큰 전용이라 토큰이 없는 이름에 '개별 토큰 없음 — 대행 불가' 를 붙인다(withToken 을 못 받으면 붙이지 않는다).
 */
function agentIssue(a, agents, withToken) {
  if (!a) return '';
  if (!(agents || []).includes(a)) return 'gone';
  const tok = Array.isArray(withToken) ? new Set(withToken.map((x) => String(x).toLowerCase())) : null;
  return tok && !tok.has(a.toLowerCase()) ? 'token' : '';
}
function AgentSelect({ agents, value, onChange, saved = '', withToken = null }) {
  const list = [...new Set([...(saved ? [saved] : []), ...(value ? [value] : []), ...(agents || [])])];
  // Chromium 확인: 좁은 칸에서 닫힌 선택 상자는 뒤가 잘린다 — 표지는 짧게, 고른 값의 문제는 격자 밖 한 줄(AgentIssueLine)에 풀어 쓴다
  const label = (a) => { const i = agentIssue(a, agents, withToken); return `엣지 ${a}${i === 'gone' ? ' (목록에 없음)' : i === 'token' ? ' (토큰 없음)' : ''}`; };
  return (
    <label className="muted" style={FIELD}>담당(접속 주체)
      <Select className="input" style={INP} value={value || ''} onChange={(e) => onChange(e.target.value)} aria-label="담당 엣지">
        <option value="">중앙 직접</option>
        {list.map((a) => <option key={a} value={a}>{label(a)}</option>)}
      </Select>
    </label>
  );
}
/** 고른 담당의 문제(목록에 없음·개별 토큰 없음) — 격자 밖 전체 폭(칸 안에 두면 같은 줄 다른 칸이 밀렸다 · Chromium 1440). 없으면 아무것도 그리지 않는다. */
function AgentIssueLine({ value, agents, withToken }) {
  const why = agentIssue(value, agents, withToken);
  if (!why) return null;
  return (
    <div style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 6, color: 'var(--amber)' }}>{why === 'gone'
      ? `담당 ‘${value}’ 는 중앙이 아는 엣지 목록에 없습니다 — 엣지 이름이 바뀌었거나 등록에서 빠졌을 수 있습니다.`
      : `담당 ‘${value}’ 엣지에 개별 토큰이 없어 대행 작업을 가져가지 못합니다 — 중앙 설정 › 엣지·원격 › 수집 서버(원격)에서 개별 토큰을 발급하세요.`}</div>
  );
}

/** Director 추가 — 이름·주소·포트·콘솔 이름·비밀번호(자동 설정을 쓸 거면 비밀번호는 비워 둔다 — 2단계가 만든다). */
function AddDirectorForm({ agents, withToken, onDone }) {
  const [f, setF] = useState({ name: '', host: '', port: '9101', consoleName: '', password: '', agent: '' });
  const [busy, setBusy] = useState(false);
  const [m, setM] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    setBusy(true); setM(null);
    try {
      const r = await sendWithCorruptConfirm((resetCorrupt) => postJson(`${BASE}/settings/directors`, { ...f, port: Number(f.port) || 9101, ...(resetCorrupt ? { resetCorrupt: true } : {}) }), '이 Director 를 추가', (t) => window.confirm(t));
      requireChanged(r);
      await onDone(r);
    } catch (e) { setM({ ok: false, text: `추가 실패: ${e.message}` }); } finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ padding: 12, marginTop: 10, background: 'var(--panel-deep)', minWidth: 0 }}>
      <div style={GRID}>
        <label className="muted" style={FIELD}>법인 이름<input className="input" id="bareos-new-name" style={INP} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="폴란드 법인" /></label>
        <label className="muted" style={FIELD}>Director 주소<input className="input" id="bareos-new-host" style={INP} value={f.host} onChange={(e) => set('host', e.target.value.trim())} placeholder="bareos.pl.corp" /></label>
        <label className="muted" style={FIELD}>포트<input className="input" style={INP} inputMode="numeric" value={f.port} onChange={(e) => set('port', e.target.value.replace(/\D/g, '').slice(0, 5))} aria-label="Director 포트" /></label>
        <label className="muted" style={FIELD}>콘솔 이름(있으면)<input className="input" style={INP} value={f.consoleName} onChange={(e) => set('consoleName', e.target.value)} placeholder="자동 설정이 만듭니다" aria-label="콘솔 이름" /></label>
        <label className="muted" style={FIELD}>콘솔 비밀번호(있으면)<input className="input" style={INP} type="password" autoComplete="new-password" value={f.password} onChange={(e) => set('password', e.target.value)} placeholder="자동 설정이 만듭니다" aria-label="콘솔 비밀번호" /></label>
        <AgentSelect agents={agents} withToken={withToken} value={f.agent} onChange={(v) => set('agent', v)} />
      </div>
      <AgentIssueLine value={f.agent} agents={agents} withToken={withToken} />
      <div style={{ ...ROW, marginTop: 10 }}>
        <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={busy || !f.name.trim() || !f.host} onClick={submit}>{busy ? '추가 중…' : '추가'}</button>
        <span className="muted" style={{ fontSize: 11.5 }}>{missingText([[f.name.trim(), '법인 이름'], [f.host, 'Director 주소']]) || '초기 설치만 된 서버면 콘솔은 비워 두고 추가한 뒤 자동 설정을 쓰세요.'}</span>
      </div>
      <Msg m={m} />
    </div>
  );
}

/* ───────────────────────── Director 편집 ───────────────────────── */
function DirectorEditor({ s, dir, locked, onReload, onSaved, onClose, onDeleted }) {
  const toForm = (d) => ({ name: d.name, host: d.host, port: d.port, consoleName: d.consoleName, password: '', timeoutMs: d.timeoutMs, tlsMax: d.tlsMax, agent: d.agent || '' });
  const [form, setForm] = useState(() => toForm(dir));
  const mine = useMemo(() => s.sites.filter((x) => x.directorId === dir.id).map((x) => ({ ...x })), [s.sites, dir.id]);
  const [rows, setRows] = useState(mine);
  const [cat, setCat] = useState(null);
  const [catErr, setCatErr] = useState(null);
  const [diag, setDiag] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [mapMsg, setMapMsg] = useState(null);
  const catGen = useRef(0);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // 서버가 Director 를 바꿨으면(자동 설정 — 콘솔·비밀번호) 접속 폼을 새 값으로(입력 중인 비밀번호는 비운다)
  useEffect(() => { setForm(toForm(dir)); }, [dir.host, dir.port, dir.consoleName, dir.hasPassword, dir.name, dir.agent]);
  const vcName = (id) => s.vcenters.find((v) => v.id === id)?.name || id;
  const canConnect = !!(dir.host && dir.consoleName && dir.hasPassword) || s.demo;
  const loadCat = (refresh) => {
    const g = ++catGen.current;
    setCatErr(null);
    fetchJson(`${BASE}/settings/directors/${enc(dir.id)}/catalog`, refresh ? { refresh: 1 } : {}, undefined, withRelayWait(DIRECTOR_GET, dir, s.relayLimits, 'catalog'))
      .then((r) => { if (g === catGen.current) setCat(r); }).catch((e) => { if (g === catGen.current) setCatErr(e); });
  };
  useEffect(() => { if (canConnect) loadCat(false); }, [dir.id, canConnect]);
  const unsaved = JSON.stringify(rows) !== JSON.stringify(mine);
  const jobsOn = (vc) => Number(s.jobsByVcenter?.[vc] || 0);
  const lockedRow = (vc) => jobsOn(vc) > 0 && mine.some((x) => x.vcenterId === vc);
  const close = () => { if (!unsaved || window.confirm('저장하지 않은 매핑 변경이 있습니다 — 버리고 닫을까요?')) onClose(); };   // W17

  const saveConn = async () => {
    const patch = directorFormPatch(form, dir);
    if (!patch) { setMsg({ ok: true, text: '바뀐 칸이 없습니다.' }); return; }
    setBusy('conn'); setMsg(null);
    try {
      const r = await putJson(`${BASE}/settings/directors/${enc(dir.id)}`, patch);
      requireChanged(r);
      const dropped = droppedSecretNote(r);
      setMsg({ ok: true, text: `저장했습니다.${dropped ? ` ${dropped}` : ''}` });
      // W5: 저장한 비밀번호를 칸에 남기지 않는다(그대로 두면 다음 저장·시험이 그 값을 새 주소로 보낸다)
      setForm((x) => ({ ...x, password: '' }));
      await onReload(); onSaved();
      // W16: 콘솔 접속값이 갖춰졌을 때만 카탈로그를 다시 읽는다(없으면 '읽지 않습니다' 와 빨간 오류가 함께 떴다)
      const nd = r.director || {};
      if (nd.host && nd.consoleName && nd.hasPassword) loadCat(true);
    } catch (e) { setMsg({ ok: false, text: `저장 실패: ${e.message}` }); } finally { setBusy(''); }
  };
  const test = async () => {
    setBusy('test'); setMsg(null); setDiag(null);
    try {
      const r = await postJson(`${BASE}/settings/directors/${enc(dir.id)}/test`, form.password ? { ...form } : {}, withRelayWait({}, dir, s.relayLimits, 'probe'));
      requireChanged(r);
      setDiag(r.stages || null);
      // W2: 엣지 대행이면 그 엣지가 시험했다고 밝힌다(엣지는 작업의 접속값 표지로 중앙 저장값과 같은 사본인지 확인한 뒤 시험한다)
      // v2.848: 연결은 됐어도 잡 만들기 권한(configure)이 막혔으면 노랑으로 밝힌다(등록이 'is an invalid command' 로 실패한다)
      // v2.849: 포탈 리소스(JobDefs · FileSet · 복원 잡)가 없으면 같은 방식으로(등록이 'Could not find config resource' 로 실패한다)
      const perm = [configurePermNote(r.configure), resourcesNote(r.resources)].filter(Boolean).join('\n');
      setMsg({ ok: r.configure?.allowed === false || r.resources?.ok === false ? 'warn' : true, text: `연결 성공 — Director ‘${r.director || '?'}’ ${r.version || ''} · ${r.tls ? `${r.tls.protocol} ${r.tls.cipher}` : '암호화 없음'} · 클라이언트 ${r.clients ? `${r.clients.length}개` : '—'}${form.password ? '' : ` (저장된 주소·비밀번호로 시험${r.relay ? ` — 법인 엣지 ‘${r.relay}’ 가 접속` : ''})`}${perm ? `\n${perm}` : ''}` });
    } catch (e) {
      setDiag(Array.isArray(e?.body?.stages) ? e.body.stages : null);
      setMsg({ ok: false, text: `연결 실패: ${e.message}` });
    } finally { setBusy(''); }
  };
  const remove = async () => {
    if (!window.confirm(`‘${dir.name}’ Director 를 포탈 설정에서 지울까요?\nBareos 서버의 설정·백업 데이터는 그대로입니다. 묶인 vCenter 나 백업 대상이 있으면 지우지 않습니다.`)) return;
    setBusy('del'); setMsg(null);
    try { const r = await delJson(`${BASE}/settings/directors/${enc(dir.id)}`); requireChanged(r); await onDeleted(dir.name); } catch (e) { setMsg({ ok: false, text: `삭제 실패: ${e.message}` }); setBusy(''); }
  };

  // vCenter 묶기 — 표의 행이 곧 매핑이다(체크하면 빈 매핑 행을 만든다 · 저장은 아래 '매핑 저장')
  const bound = new Set(rows.map((x) => x.vcenterId));
  const savedHere = new Set(mine.map((x) => x.vcenterId));   // 52회차 D1: 저장된 짝은 그대로 둔다
  // W2·W17: 새로 묶으면 vcserver(등록부 주소)·INI 경로를 미리 채우고, 저장된 vCenter 를 껐다 켜면 저장본을 되살린다
  const toggleVc = (vc, on) => {
    if (on) {
      const saved = mine.find((x) => x.vcenterId === vc);
      setRows((r) => [...r, saved ? { ...saved } : newMappingRow(vc, dir.id, hostOf(s.vcenters.find((v) => v.id === vc)), [...s.sites, ...r].map((x) => x.configFile))]);
    } else setRows((r) => r.filter((x) => x.vcenterId !== vc));
  };
  const setRow = (vc, k, v) => setRows((r) => r.map((x) => (x.vcenterId === vc ? { ...x, [k]: v } : x)));
  const saveMap = async () => {
    setBusy('map'); setMapMsg(null);
    try {
      const sites = [...s.sites.filter((x) => x.directorId !== dir.id), ...rows];
      // P4·W17: 읽은 설정 세대(rev)를 함께 — 그사이 다른 화면(다른 Director 편집)이 저장했으면 409 로 다시 읽게 한다(조용히 덮지 않는다)
      const r = await putJson(`${BASE}/settings`, { rev: s.rev, sites });
      requireChanged(r);
      setMapMsg({ ok: true, text: `매핑을 저장했습니다(이 Director ${rows.length}개 vCenter). 이미 만든 Bareos 잡은 바뀌지 않습니다 — 새로 등록하는 대상부터 적용됩니다.` });
      await onReload(); onSaved();
    } catch (e) {
      setMapMsg({ ok: false, text: `저장 실패: ${e.message}${e?.body?.code === 'stale' ? ' — 최신 설정을 다시 읽었습니다. 표의 변경은 그대로 두었으니 확인한 뒤 다시 저장하세요.' : ''}` });
      if (e?.body?.code === 'stale') await onReload();
    } finally { setBusy(''); }
  };
  const fillMap = async () => {
    setBusy('suggest'); setMapMsg(null);
    try {
      const r = await fetchJson(`${BASE}/settings/directors/${enc(dir.id)}/suggest`, {}, undefined, withRelayWait(DIRECTOR_GET, dir, s.relayLimits, 'catalog'));
      const out = fillEmptyMapping(rowsRef.current, r.suggestions, vcName);   // W10: 기다리는 동안 고친 칸을 요청 때 사본으로 덮지 않는다
      setRows(out.sites);
      // v2.841: 채울 칸이 없을 때 '0개를 채웠습니다 — 매핑 저장' 대신 무엇이 남았는지(Schedule 을 못 읽은 이유 포함)를 말한다
      const res = fillResultText(out, { unsaved });
      setMapMsg({ ok: res.tone === 'warn' ? 'warn' : true, text: res.text });
      return res;
    } catch (e) { setMapMsg({ ok: false, text: `매핑 채움 실패: ${e.message}` }); return null; } finally { setBusy(''); }
  };
  const opts = (k, cur) => { const list = cat?.[k] || []; return [...new Set([...(cur ? [cur] : []), ...list])]; };
  const set = (k, v) => setForm((x) => ({ ...x, [k]: v }));

  return (
    <div className="card" style={{ padding: 14, marginBottom: 12, minWidth: 0, borderColor: 'var(--accent)' }}>
      <div style={ROW}>
        <b style={{ fontSize: 15 }}>{dir.name}</b>
        <span className="badge gray">{dir.hasPassword ? '콘솔 비밀번호 저장됨' : '콘솔 비밀번호 없음'}</span>
        <span className="badge gray">백업 대상 {dir.jobs ?? 0}</span>
        <div style={{ flexGrow: 1 }} />
        <button type="button" className="logout-btn" style={BTN} onClick={close}>닫기</button>
        <button type="button" className="logout-btn" style={{ ...BTN, color: 'var(--red)' }} disabled={!!busy || s.demo || locked} onClick={remove}>Director 삭제</button>
      </div>

      <div style={{ ...CARDS(340), marginTop: 10 }}>
        <div className="card" style={{ padding: 12, minWidth: 0, background: 'var(--panel-deep)' }}>
          <b>연결</b>
          <div style={GRID}>
            <label className="muted" style={FIELD}>법인 이름<input className="input" style={INP} value={form.name} onChange={(e) => set('name', e.target.value)} aria-label="법인 이름" /></label>
            <label className="muted" style={FIELD}>Director 주소<input className="input" id="bareos-dir-host" style={INP} value={form.host} onChange={(e) => set('host', e.target.value.trim())} aria-label="Director 주소" /></label>
            <label className="muted" style={FIELD}>포트<input className="input" style={INP} inputMode="numeric" value={form.port} onChange={(e) => set('port', e.target.value.replace(/\D/g, '').slice(0, 5))} aria-label="Director 포트" /></label>
            <label className="muted" style={FIELD}>콘솔 이름<input className="input" style={INP} value={form.consoleName} onChange={(e) => set('consoleName', e.target.value)} aria-label="콘솔 이름" /></label>
            <label className="muted" style={FIELD}>콘솔 비밀번호 {dir.hasPassword ? <span style={{ color: 'var(--green)' }}>저장됨</span> : <span style={{ color: 'var(--red)' }}>없음</span>}
              <input className="input" id="bareos-dir-pw" style={INP} type="password" autoComplete="new-password" value={form.password} onChange={(e) => set('password', e.target.value)} placeholder="바꿀 때만 입력" />
            </label>
            <label className="muted" style={FIELD}>명령 시한(초)<input className="input" style={INP} inputMode="numeric" value={Math.round((Number(form.timeoutMs) || 0) / 1000) || ''} onChange={(e) => set('timeoutMs', (Number(e.target.value.replace(/\D/g, '')) || 0) * 1000)} aria-label="명령 시한" /></label>
            <label className="muted" style={FIELD}>TLS 최고 버전
              <Select className="input" sort={false} style={INP} value={form.tlsMax} onChange={(e) => set('tlsMax', e.target.value)} aria-label="TLS 최고 버전">
                <option value="TLSv1.3">TLS 1.3(기본)</option><option value="TLSv1.2">TLS 1.2</option>
              </Select>
            </label>
            <AgentSelect agents={s.agents || []} withToken={s.agentsWithToken} saved={dir.agent || ''} value={form.agent} onChange={(v) => set('agent', v)} />
          </div>
          <AgentIssueLine value={form.agent} agents={s.agents || []} withToken={s.agentsWithToken} />
          {/* v2.843 사용자 원칙 '백업은 법인 로컬, 통합 로그는 중앙': 그 법인 vCenter 를 수집하는 엣지가 있는데 중앙이 직접 접속하면 권하고(저장은 사람이 누른다), 엣지가 어긋나면 알린다 */}
          {(() => {
            const adv = directorAgentAdvice({ agent: dir.agent || '', vcenterIds: rows.map((x) => x.vcenterId), vcenters: s.vcenters });
            if (!adv) return null;
            const canSet = adv.kind === 'suggest' && (s.agents || []).includes(adv.edge) && (form.agent || '') !== adv.edge && !locked && !s.demo;
            return (
              <div className={`banner${adv.kind === 'suggest' ? '' : ' warn'}`} role="status" data-agent-advice={adv.kind} style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>
                {directorAgentAdviceText(adv)}
                {canSet && <div style={{ marginTop: 6 }}><button type="button" className="logout-btn" style={BTN} onClick={() => set('agent', adv.edge)}>담당을 ‘{adv.edge}’ 로 고르기(저장 전)</button></div>}
              </div>
            );
          })()}
          {/* W8: 지금 동작은 저장된 담당 기준이다 — 고르기만 하고 저장하지 않았으면 그렇게 말한다 · W9: 주기 숫자를 박지 않는다 */}
          {(form.agent || '') !== (dir.agent || '') && <div className="banner warn" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>담당을 바꿨습니다(저장 전) — 지금 연결 시험·자동 설정은 저장된 담당({dir.agent ? `법인 엣지 ‘${dir.agent}’` : '중앙 직접'})으로 실행합니다. ‘연결 저장’ 을 누르면 {form.agent ? `법인 엣지 ‘${form.agent}’ 가` : '중앙이 직접'} 접속합니다.</div>}
          {dir.agent && <div className="banner" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>법인 엣지 ‘{dir.agent}’ 가 이 Director 에 대신 접속합니다(중앙은 접속하지 않습니다). 엣지는 저장된 접속값으로 접속합니다 — 엣지 사본이 다르면 작업 전에 배정을 다시 받습니다. 새 비밀번호는 저장한 뒤 시험하세요. 자동 설정도 그 엣지가 SSH 로 실행하고, 처음 접속하는 서버의 SSH 호스트키 승인은 <b>그 엣지 포탈</b>(설정 › 장비 신뢰)에서 합니다.</div>}
          {dir.agent && (s.relayPending || []).some((o) => o.directorId === dir.id) && (
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>엣지 대행 작업(이 화면을 연 때 기준): {(s.relayPending || []).filter((o) => o.directorId === dir.id).slice(0, 6).map((o) => `${relayKindLabel(o.kind)} ${o.status === 'queued' ? '인출 대기' : '엣지 실행 중'} ${secText(o.ageMs)}`).join(' · ')}</div>
          )}
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.6 }}>주소·포트·콘솔 이름을 바꾸면 이 Director 의 저장 비밀번호는 승계하지 않습니다. 저장된 비밀번호로 하는 연결 시험은 저장된 주소로만 접속합니다.</div>
          <div style={{ ...ROW, marginTop: 10 }}>
            <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={!!busy || locked || s.demo} onClick={saveConn}>{busy === 'conn' ? '저장 중…' : '연결 저장'}</button>
            <button type="button" className="logout-btn" style={{ padding: '7px 14px' }} disabled={!!busy} onClick={test}>{busy === 'test' ? '시험 중…' : '연결 시험'}</button>
          </div>
          {diag && <DiagStages stages={diag} />}
          <Msg m={msg} />
        </div>

        <div className="card" style={{ padding: 12, minWidth: 0, background: 'var(--panel-deep)' }}>
          <b>이 Director 에 묶는 vCenter</b>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8, maxHeight: 260, overflow: 'auto' }}>
            {(() => {
              // 104회차: 같은 Director(주소 · 포트 · 담당)를 가리키는 다른 등록에 저장된 vCenter — 서버가 준 sameEndpoint(판정은 서버 하나)
              const peerIds = new Set(dir.sameEndpoint || []);
              const peerSaved = new Set(s.sites.filter((x) => peerIds.has(x.directorId)).map((x) => x.vcenterId));
              return s.vcenters.map((v) => {
              const other = s.sites.find((x) => x.vcenterId === v.id && x.directorId !== dir.id);
              const otherName = other ? s.directors.find((d) => d.id === other.directorId)?.name || other.directorId : '';
              const on = bound.has(v.id);
              const lockedVc = on && lockedRow(v.id);
              const oneOnly = !other && !bindAllowed(v.id, bound, savedHere, peerSaved);   // 52회차 D1: Director 하나에 vCenter 하나 · 104회차 같은 Director 의 다른 등록도
              const byPeer = oneOnly && bindAllowed(v.id, bound, savedHere);   // 이 등록만 보면 되는데 다른 등록 때문에 막힘
              return (
                <label key={v.id} style={{ ...ROW, justifyContent: 'space-between', padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel)', opacity: other ? 0.6 : 1, cursor: other || lockedVc ? 'default' : 'pointer' }}>
                  <span style={{ ...ROW, gap: 8 }}><input type="checkbox" checked={on} disabled={!!other || lockedVc || oneOnly || busy === 'suggest'} title={oneOnly ? (byPeer ? BIND_PEER_TEXT : BIND_ONE_TEXT) : undefined} onChange={(e) => toggleVc(v.id, e.target.checked)} /><span>{v.name}</span></span>
                  <span className="muted" style={{ fontSize: 11.5 }}>{other ? `${otherName} 에 묶임` : oneOnly ? (byPeer ? '같은 Director 의 다른 등록에 vCenter 가 묶여 있음' : '다른 vCenter 가 묶여 있음') : lockedVc ? `백업 대상 ${jobsOn(v.id)} — 대상을 지워야 뺄 수 있습니다` : on ? (mine.some((x) => x.vcenterId === v.id) ? '묶임' : '저장 전') : '—'}</span>
                </label>
              );
            }); })()}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.6 }}>vCenter 하나는 Director 하나에만, Director 하나에는 vCenter 하나만 묶습니다(서비스 하나 = vCenter 하나 + Bareos 하나). 백업 대상이 있는 vCenter 는 다른 Director 로 옮길 수 없습니다(잡은 지금 Director 의 설정에 있습니다).</div>
          {savedHere.size > 1 && !s.demo && <div style={{ fontSize: 11.5, marginTop: 6, color: 'var(--amber)', lineHeight: 1.6 }}>⚠ {SHARED_DIRECTOR_TEXT}</div>}
          {(dir.sameEndpoint || []).length > 0 && !s.demo && <div style={{ fontSize: 11.5, marginTop: 6, color: 'var(--amber)', lineHeight: 1.6 }}>⚠ 같은 Director(같은 주소 · 포트 · 담당)를 가리키는 다른 등록이 있습니다: {(dir.sameEndpoint || []).map((id) => s.directors.find((d) => d.id === id)?.name || id).join(', ')} — vCenter 묶기는 이 등록들을 한 Director 로 셉니다(이미 묶인 짝은 그대로 둡니다).</div>}
        </div>
      </div>

      <AutoSetupPanel s={s} dir={dir} rows={mine} editCount={rows.length} cat={cat} unsaved={unsaved} locked={locked}
        onDirectorDone={async () => { await onReload(); onSaved(); loadCat(true); }} onMaybeChanged={onReload} onFill={fillMap} busyOuter={busy} />

      <div style={{ ...ROW, marginTop: 14, marginBottom: 6 }}>
        <b>이 Director 의 vCenter 매핑</b>
        <span className="muted" style={{ fontSize: 12 }}>vCenter 마다 백업 데이터가 머무는 FD · SD · 풀(같은 법인 서버)</span>
        <div style={{ flexGrow: 1 }} />
        <button type="button" className="logout-btn" style={BTN} disabled={!canConnect || !!busy} onClick={() => loadCat(true)}>카탈로그 새로 고침</button>
        <button type="button" className="logout-btn" style={BTN} disabled={!canConnect || !rows.length || !!busy} onClick={fillMap}>{busy === 'suggest' ? '채우는 중…' : '빈 칸 채우기(4단계)'}</button>
      </div>
      {catErr && <div className="muted" style={{ fontSize: 12, color: 'var(--red)', marginBottom: 6 }}>카탈로그를 읽지 못했습니다: {catErr.message} — 이름을 직접 적으세요.</div>}
      {cat?.errors && Object.keys(cat.errors).length > 0 && <div className="muted" style={{ fontSize: 12, color: 'var(--amber)', marginBottom: 6 }}>{catalogErrorText(cat.errors)}</div>}
      {!canConnect && <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>콘솔 접속값이 아직 없어 카탈로그를 읽지 않습니다 — 자동 설정 2단계를 끝내면 드롭다운이 채워집니다.</div>}
      <div className="table-wrap" style={{ maxHeight: '44vh' }}>
        {/* Chromium 1440 확인: '작업' 열이 표 오른쪽 밖(안쪽 가로 스크롤)이라 빼기 버튼이 보이지 않았다 — 버튼을 첫 열(vCenter) 아래로 옮겼다 */}
        {/* 칸 입력은 고정폭 대신 최소폭 + 100% — 1440 에서 마지막 'FD INI 경로' 칸이 45px 잘렸다(Chromium r2) */}
        <STable minWidth={1000} sortable={false}>
          <thead><tr><th>vCenter</th>{MAPPING_FIELDS.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="center muted" style={{ padding: 16 }}>묶은 vCenter 가 없습니다 — 위에서 이 법인의 vCenter 를 체크하세요.</td></tr>}
            {rows.map((x) => { const gone = !s.vcenters.some((v) => v.id === x.vcenterId); return (
              <tr key={x.vcenterId}>
                <td style={{ minWidth: 150 }}>
                  <b>{vcName(x.vcenterId)}</b><div className="muted" style={{ fontSize: 11 }}>{x.vcenterId}{gone ? ' · 인벤토리에 없음' : ''}</div>
                  <div style={{ ...ROW, gap: 6, marginTop: 4 }}>
                    <button type="button" className="logout-btn" style={{ ...BTN, padding: '2px 7px', fontSize: 11 }} onClick={() => copyWith(setMapMsg)(fdIniTemplate(x))}>INI 복사</button>
                    {/* W1: 인벤토리에서 빠진 vCenter 의 행도 여기서 뺄 수 있다(체크 목록에는 없다 — 남으면 모든 매핑 저장이 400) */}
                    <button type="button" className="logout-btn" style={{ ...BTN, padding: '2px 7px', fontSize: 11 }} disabled={lockedRow(x.vcenterId) || busy === 'suggest'} title={lockedRow(x.vcenterId) ? '백업 대상이 있어 뺄 수 없습니다 — 대상을 먼저 지우세요' : undefined} onClick={() => toggleVc(x.vcenterId, false)}>빼기</button>
                  </div>
                </td>
                <td><input className="input" aria-label="vcserver" value={x.vcserver} onChange={(e) => setRow(x.vcenterId, 'vcserver', e.target.value.trim())} style={{ ...INP, minWidth: 130 }} placeholder={s.vcenters.find((v) => v.id === x.vcenterId)?.host || 'vCenter 주소'} /></td>
                {[['client', 'clients'], ['storage', 'storages'], ['pool', 'pools'], ['schedule', 'schedules']].map(([k, ck]) => (
                  <td key={k}>{cat?.[ck] ? (
                    <Select className="input" aria-label={k} value={x[k]} onChange={(e) => setRow(x.vcenterId, k, e.target.value)} style={{ ...INP, minWidth: 110 }}>
                      <option value="">{k === 'schedule' ? '— (수동)' : '선택…'}</option>
                      {opts(ck, x[k]).map((n) => <option key={n} value={n}>{n}</option>)}
                    </Select>
                  ) : <input className="input" aria-label={k} value={x[k]} onChange={(e) => setRow(x.vcenterId, k, e.target.value.trim())} style={{ ...INP, minWidth: 100 }} />}</td>
                ))}
                <td><input className="input" aria-label="INI 경로" value={x.configFile} onChange={(e) => setRow(x.vcenterId, 'configFile', e.target.value.trim())} style={{ ...INP, minWidth: 170 }} placeholder={`/etc/bareos/vmware/${vcSlug(x.vcenterId)}.ini`} /></td>
              </tr>
            ); })}
          </tbody>
        </STable>
      </div>
      <div style={{ ...ROW, marginTop: 10 }}>
        <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={!!busy || locked || !unsaved || s.demo} onClick={saveMap}>{busy === 'map' ? '저장 중…' : '매핑 저장'}</button>
        <span className="muted" style={{ fontSize: 12 }}>{unsaved ? '저장하지 않은 변경이 있습니다.' : '저장된 상태입니다.'} 빈 칸이 있는 vCenter 의 VM 은 등록할 수 없습니다(사유가 등록 화면에 나옵니다).</span>
      </div>
      <Msg m={mapMsg} />
    </div>
  );
}

/* ───────────────────────── 자동 설정 5단계 ───────────────────────── */
const STEP_NAMES = ['사전 점검', 'Director 리소스', 'FD 플러그인 켜기', '매핑 채움 · 저장', 'FD INI · 지문'];

/**
 * 자동 설정 5단계(v2.823 — Director 하나). SSH 접속값·OTP 는 위 한 곳에서 넣는다(비밀번호는 저장하지 않는다 · OTP 는 쓰기 단계마다 새 코드 —
 * v2.842: 설정 › 세션 보안에서 끄면 OTP 칸을 숨긴다).
 * 단계 상태는 **이 화면에서 실행한 결과**다(다시 열면 비어 있다 — 서버에 단계 기록을 두지 않는다).
 */
function AutoSetupPanel({ s, dir, rows, editCount, cat, unsaved, locked, onDirectorDone, onMaybeChanged, onFill, busyOuter }) {
  const [ssh, setSsh] = useState({ host: dir.host || '', sshPort: '22', username: 'root', password: '', otp: '' });
  // W6: 손대지 않은 SSH 주소·Director 포트는 연결 저장을 따라간다(옛 값으로 2단계를 돌리면 Director 연결을 옛 주소로 되돌렸다)
  const touched = useRef({});
  const [st, setSt] = useState({});          // 단계 번호 → { ok, at, text }
  const [pf, setPf] = useState(null);        // 사전 점검 결과
  const [copyMsg, setCopyMsg] = useState(null);
  const [busy, setBusy] = useState('');
  // v2.841(사용자 화면 — 'admin' 으로 채워져 사람이 만든 console/admin.conf 에 막힘): 2단계는 **새 포탈 전용 콘솔**을 만든다 — 지금 연결 콘솔 이름이
  //   portal 로 시작할 때만(예전 자동 설정이 만든 이름으로 추정) 그대로 두고, 아니면 'portal'. 사전 점검이 겹침을 보면 빈 이름으로 다시 바꾼다.
  const [d, setD] = useState({ directorPort: String(dir.port || 9101), consoleName: /^portal/i.test(dir.consoleName || '') ? dir.consoleName : 'portal', restoreClient: '', restoreStorage: '', restorePool: '',
    usePools: true, fullDays: '90', incrDays: '30', maxVolumeGB: '50', useSchedule: true, fullDay: 'sun', time: '02:00' });
  const [f, setF] = useState({ vcenterId: rows[0]?.vcenterId || '', fdHost: '', vcuser: '', vcpass: '', vcthumbprint: '' });
  // v2.841: 2단계 409 가 알려 준 남의 파일(사전 점검보다 새 사실 — 다음 사전 점검이 비운다) · 콘솔 이름을 바꾼 이유
  const [extraOwn, setExtraOwn] = useState([]);
  const [consoleNote, setConsoleNote] = useState('');
  // v2.842: 쓰기 단계 본인 OTP 재확인은 서버 설정(설정 › 세션 보안)을 따른다 — 꺼져 있으면 OTP 칸을 숨긴다.
  //   화면을 연 뒤 다시 켜졌으면 서버가 otpRequired 로 거부한다 → 칸을 다시 보인다(otpBack)
  const [otpBack, setOtpBack] = useState(false);
  const otpNeeded = s.setupOtp !== false || otpBack;
  const mark = (n, ok, text) => setSt((x) => ({ ...x, [n]: { ok, at: Date.now(), text } }));
  const unmark = (n) => setSt((x) => { if (!x[n]) return x; const y = { ...x }; delete y[n]; return y; });
  useEffect(() => { if (!touched.current.host) setSsh((x) => ({ ...x, host: dir.host || '' })); }, [dir.host]);
  useEffect(() => { if (!touched.current.directorPort) setD((x) => ({ ...x, directorPort: String(dir.port || 9101) })); }, [dir.port]);
  // W12: FD 주소를 비워 SSH 주소를 쓰는 동안 SSH 주소가 바뀌면 읽어 둔 지문·5단계 결과는 그 서버의 것이 아니다
  const setS2 = (k, v) => {
    if (k === 'host') { touched.current.host = true; if (!f.fdHost && v !== ssh.host) { setF((x) => ({ ...x, vcthumbprint: '' })); unmark(5); } }
    setSsh((x) => ({ ...x, [k]: v }));
  };
  const setDk = (k, v) => {
    if (k === 'directorPort') touched.current.directorPort = true;
    if (k === 'consoleName') { touched.current.consoleName = true; setConsoleNote(''); }
    setD((x) => {
      const y = { ...x, [k]: v };
      // W8: 전용 Pool 을 끄면 그 Pool 을 가리키던 복원 풀은 비운다(정의 없는 풀을 참조하면 bareos-dir -t 가 거부한다)
      if (k === 'usePools' && !v && x.restorePool === VMWARE_POOL_FULL && !(cat?.pools || []).includes(VMWARE_POOL_FULL) && !(pf?.resources?.pool || []).includes(VMWARE_POOL_FULL)) y.restorePool = '';
      return y;
    });
  };
  // W2-3·W12: 대상 vCenter·FD 주소가 바뀌면 읽어 둔 지문과 그 결과 배너는 그 대상의 것이 아니다 — 비운다
  const setFk = (k, v) => {
    if ((k === 'vcenterId' || k === 'fdHost') && f[k] !== v) unmark(5);
    setF((x) => ({ ...x, [k]: v, ...((k === 'vcenterId' || k === 'fdHost') && x[k] !== v ? { vcthumbprint: '' } : {}) }));
  };
  const sshBody = { host: ssh.host, sshPort: Number(ssh.sshPort) || 22, username: ssh.username, password: ssh.password };
  const otpOk = !otpNeeded || /^\d{6}$/.test(ssh.otp);
  const sshOk = !!(ssh.host && ssh.password);
  const res = pf?.resources || {};
  const pick = (catKey, pfKey) => [...new Set([...(cat?.[catKey] || []), ...(res[pfKey] || []), ...(catKey === 'pools' && d.usePools ? [VMWARE_POOL_FULL] : [])])];
  const site = rows.find((x) => x.vcenterId === f.vcenterId);
  // 실패 공통 — SSH 인증 실패면 비밀번호를 비운다(같은 인증을 되풀이하지 않게 — 자동 재시도 금지) · OTP 는 쓰기 단계마다 비운다
  const onFail = (n, e, label, write) => {
    const unknown = outcomeUnknown(e);
    mark(n, false, unknown ? `${label} 결과를 확인하지 못했습니다(${e.message}) — 서버에서는 계속 진행됐을 수 있습니다(감사 로그 확인).` : `${label} 실패: ${e.message}`);
    setSsh((x) => ({ ...x, ...(write ? { otp: '' } : {}), ...(e?.body?.code === 'ssh-auth' ? { password: '' } : {}) }));
    if (e?.body?.otpRequired) setOtpBack(true);
    if (unknown && n === 2) onMaybeChanged?.();
  };
  const url = (p) => `${BASE}/settings/directors/${enc(dir.id)}/auto-setup/${p}`;

  const runPreflight = async () => {
    setBusy('1');
    try {
      const r = await postJson(url('preflight'), sshBody, withRelayWait({}, dir, s.relayLimits, 'setup.preflight', { setup: true }));
      requireChanged(r);
      setPf(r);
      setExtraOwn([]);
      // v2.841: 만들 콘솔 이름이 사람이 만든 콘솔과 겹치면(사람이 손대지 않은 칸만) 겹치지 않는 포탈 전용 이름으로 바꾼다 — OTP 를 쓰기 전에
      const cur = d.consoleName;
      if (Array.isArray(r.confFiles) && !touched.current.consoleName && r.confFiles.some((x) => x.type === 'console' && x.name === cur && x.state !== 'managed')) {
        const next = freeConsoleName(r.confFiles, cur);
        if (next) {
          setD((x) => (x.consoleName === cur ? { ...x, consoleName: next } : x));
          setConsoleNote(`콘솔 ‘${cur}’ 은(는) 이미 있고 포탈이 만든 것이 아니어서(사람이 쓰는 콘솔일 수 있습니다) 만들 콘솔 이름을 ‘${next}’ 로 바꿨습니다. 기존 ‘${cur}’ 콘솔은 그대로 두고, 2단계가 성공하면 이 Director 의 연결이 새 콘솔로 바뀝니다.`);
        }
      }
      const rr = r.resources || {};
      setD((x) => ({ ...x, restoreClient: x.restoreClient || (rr.client || [])[0] || '', restoreStorage: x.restoreStorage || (rr.storage || [])[0] || '', restorePool: x.restorePool || (x.usePools ? VMWARE_POOL_FULL : (rr.pool || [])[0] || '') }));
      // W11: 못 읽음(unknown)·주의(warn)가 있으면 '완료' 가 아니라 '확인 필요'
      mark(1, r.items.some((x) => x.status === 'missing') ? false : r.items.some((x) => x.status === 'warn' || x.status === 'unknown') ? 'warn' : true, preflightSummary(r));
    } catch (e) { onFail(1, e, '사전 점검', false); } finally { setBusy(''); }
  };
  const runDirector = async () => {
    setBusy('2');
    const body = { ...sshBody, otp: ssh.otp, directorPort: Number(d.directorPort) || 9101, consoleName: d.consoleName, restoreClient: d.restoreClient, restoreStorage: d.restoreStorage, restorePool: d.restorePool,
      ...(d.usePools ? { pools: dirPoolsOf(d) } : {}),
      ...(d.useSchedule ? { schedule: { fullDay: d.fullDay, time: d.time } } : {}) };
    try {
      const r = await postJson(url('director'), body, withRelayWait({}, dir, s.relayLimits, 'setup.director', { setup: true }));
      requireChanged(r);
      mark(2, true, autoSetupDirectorText(r));
      setSsh((x) => ({ ...x, otp: '' }));
      await onDirectorDone();
    } catch (e) {
      onFail(2, e, 'Director 자동 설정', true);
      // v2.841: 남의 파일에 막혔으면(409) 그 파일을 기억해 다음 실행을 OTP 전에 막고, 콘솔이 겹친 것이면 겹치지 않는 포탈 전용 이름을 미리 넣어 둔다
      if (e?.body?.code === 'conflict') {
        const own = ownFromPaths(e.body.paths);
        if (own.length) setExtraOwn((x) => [...x, ...own]);
        if (consoleTaken(e.body.paths, body.consoleName)) {
          const next = freeConsoleName([...(pf?.confFiles || []), ...extraOwn, ...own], body.consoleName);
          if (next) {
            touched.current.consoleName = false;
            setD((x) => (x.consoleName === body.consoleName ? { ...x, consoleName: next } : x));
            setConsoleNote(`만들 콘솔 이름을 ‘${next}’ 로 바꿔 두었습니다 — ${otpNeeded ? '새 OTP 로 ' : ''}다시 실행하세요(기존 ‘${body.consoleName}’ 콘솔은 그대로 둡니다).`);
          }
        }
      }
    } finally { setBusy(''); }
  };
  const runPlugin = async () => {
    setBusy('3');
    try {
      const r = await postJson(url('fd-plugin'), { ...sshBody, otp: ssh.otp }, withRelayWait({}, dir, s.relayLimits, 'setup.fdPlugin', { setup: true }));
      requireChanged(r);
      mark(3, true, autoSetupFdPluginText(r));
      setSsh((x) => ({ ...x, otp: '' }));
    } catch (e) { onFail(3, e, 'FD 플러그인 켜기', true); } finally { setBusy(''); }
  };
  const fdBody = () => ({ ...sshBody, host: f.fdHost || ssh.host, vcenterId: f.vcenterId });
  const readThumb = async () => {
    setBusy('4t');
    const want = { vcenterId: f.vcenterId, fdHost: f.fdHost };
    try {
      const r = await postJson(url('fd-thumbprint'), fdBody(), withRelayWait({}, dir, s.relayLimits, 'setup.thumbprint', { setup: true }));
      requireChanged(r);
      if (r.vcenterId && r.vcenterId !== want.vcenterId) throw new Error('응답이 고른 vCenter 의 것이 아닙니다 — 다시 읽으세요.');
      setF((x) => (x.vcenterId === want.vcenterId && x.fdHost === want.fdHost ? { ...x, vcthumbprint: r.thumbprint } : x));
      mark(5, null, thumbprintText(r));
    } catch (e) { onFail(5, e, '지문 읽기', false); } finally { setBusy(''); }
  };
  const runFd = async () => {
    setBusy('5');   // v2.825.1 버그 점검(G11): 4단계(빈 칸 채우기)와 같은 표지를 써서 서로의 버튼이 '채우는 중…'·'쓰는 중…' 으로 보였다
    try {
      const r = await postJson(url('fd'), { ...fdBody(), otp: ssh.otp, vcuser: f.vcuser, vcpass: f.vcpass, vcthumbprint: f.vcthumbprint }, withRelayWait({}, dir, s.relayLimits, 'setup.fdIni', { setup: true }));
      requireChanged(r);
      mark(5, true, autoSetupFdText(r));
      setF((x) => ({ ...x, vcpass: '' }));
      setSsh((x) => ({ ...x, otp: '' }));
    } catch (e) { onFail(5, e, 'FD INI 자동 설정', true); } finally { setBusy(''); }
  };
  const runFill = async () => {
    setBusy('4');
    const res = await onFill();   // v2.841: { text, tone } — 채울 칸이 없을 때·Schedule 을 못 읽었을 때를 그대로 말한다
    if (res) mark(4, res.tone, res.text);
    else mark(4, false, '매핑 채움 실패 — 아래 표의 안내를 보세요.');
    setBusy('');
  };

  const any = !!busy || !!busyOuter || locked || s.demo;
  // v2.841: 사전 점검(또는 앞선 409)이 알려 준 남의 파일과 2단계가 놓을 파일이 겹치면 OTP 를 쓰기 전에 막는다(서버도 쓰기 전에 다시 막는다)
  const ownKnown = (pf?.confFiles || extraOwn.length) ? [...(pf?.confFiles || []), ...extraOwn] : null;
  const conflicts = directorConflicts(directorPlanFiles({ defaults: s.defaults, consoleName: d.consoleName, pools: d.usePools, schedule: d.useSchedule }), ownKnown) || [];
  const poolsBad = d.usePools ? dirPoolsIssue(d) : '';   // 전체 점검 6회차(W-5): 서버(autoSetup.normVmwareExtras)와 같은 범위 — 범위 밖이면 OTP 를 쓰기 전에 잠근다
  const dReady = sshOk && otpOk && d.restoreClient && d.restoreStorage && d.restorePool && !conflicts.length && !poolsBad && !any;
  const dMissing = missingText([[!poolsBad, poolsBad], [sshOk, 'SSH 주소·비밀번호'], [d.restoreClient && d.restoreStorage && d.restorePool, '복원 잡 FD·스토리지·풀'], [!conflicts.length, '겹치는 파일 정리(위 안내)'], [otpOk, 'OTP 6자리']]);
  // W3: FD INI 는 저장된 매핑의 vcserver·INI 경로를 쓴다 — 비어 있으면 4단계(채움 → 저장)가 먼저다
  const siteReady = !!(site && site.vcserver && site.configFile);
  const fReady = sshOk && siteReady && f.vcuser && f.vcpass && f.vcthumbprint && otpOk && !unsaved && !any;
  const fMissing = missingText([[site, '저장된 매핑의 vCenter'], [!site || siteReady, '매핑의 vcserver·INI 경로(4단계 채움 → 저장)'], [!unsaved, '매핑 저장(표에 저장하지 않은 변경)'], [sshOk, 'SSH 주소·비밀번호'], [f.vcuser && f.vcpass, 'vCenter 계정·비밀번호'], [f.vcthumbprint, '지문'], [otpOk, 'OTP 6자리']]);
  const prep = directorPrepBlock({ defaults: s.defaults, consoleName: d.consoleName, anyClient: d.restoreClient || 'bareos-fd', anyStorage: d.restoreStorage || 'File', anyPool: d.restorePool || 'Full',
    pools: d.usePools ? dirPoolsOf(d) : null,   // 미리 보기 = 보낼 값(예전에는 빈 칸을 90/30/50 으로 채워 보이고 실제로는 0 을 보내 400)
    schedule: d.useSchedule ? { fullDay: d.fullDay, time: d.time } : null });

  return (
    <div className="card" style={{ padding: 12, marginTop: 12, minWidth: 0, background: 'var(--panel-deep)' }}>
      <div style={ROW}>
        <div style={{ minWidth: 0, flex: '1 1 420px' }}>
          <b>자동 설정 — 초기 설치만 된 서버를 포탈이 설정합니다</b>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 2, lineHeight: 1.6 }}>SSH root 비밀번호는 서버에 저장하지 않습니다(이 편집 화면을 닫으면 지워집니다){otpNeeded ? ' · 본인 OTP 는 쓰기 단계마다 새 코드' : ''}. 쓰기 단계는 포탈이 만든 파일만 덮어쓰고(예외: 3단계는 패키지의 myself.conf 를 사본을 남기고 제자리에서 고칩니다), 실패하면 되돌립니다. 처음 접속하는 서버는 SSH 호스트키 승인(설정 › 장비 신뢰)이 먼저 필요할 수 있습니다.</div>
        </div>
      </div>
      {s.demo && <div className="banner warn" style={{ marginTop: 8 }}>데모 모드에서는 자동 설정을 실행하지 않습니다(실제 서버에 접속하는 작업).</div>}
      {!otpNeeded && <div className="banner warn" role="status" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>{s.setupOtpOff === 'auth-off'
        ? '이 포탈은 로그인 인증이 꺼져 있어 쓰기 단계에 본인 OTP 를 묻지 않습니다.'
        : '쓰기 단계(2 · 3 · 5단계)의 본인 OTP 재확인이 꺼져 있습니다 — 설정 › 보안 › 세션 보안에서 설정 소유자가 바꿉니다. OTP 를 등록한 계정만 실행할 수 있고, 실행 기록에는 감사 로그 ‘[본인 OTP 재확인 꺼짐]’ 표시가 붙습니다.'}</div>}
      {dir.agent && !s.demo && <div className="banner" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>법인 엣지 ‘{dir.agent}’ 가 대행합니다 — 아래 SSH 접속·Director 확인은 그 엣지에서 실행합니다. 입력한 SSH·vCenter 비밀번호는 이 요청 한 번에만 엣지로 전달하고 어디에도 저장하지 않습니다(중앙 대기열의 사본은 엣지가 가져가는 즉시 지우고, 요청을 처리하는 동안에만 중앙 메모리에 있습니다). 엣지가 {s.relayLimits?.secretPickupMs ? secText(s.relayLimits.secretPickupMs) : '정해진 시간'} 안에 가져가지 않으면 보내지 않은 것으로 끝납니다.</div>}
      <div style={GRID}>
        <label className="muted" style={FIELD}>SSH 주소(Director 서버)<input className="input" id="bareos-auto-host" style={INP} value={ssh.host} onChange={(e) => setS2('host', e.target.value.trim())} placeholder={dir.host || 'bareos.corp'} /></label>
        <label className="muted" style={FIELD}>SSH 포트<input className="input" style={INP} inputMode="numeric" value={ssh.sshPort} onChange={(e) => setS2('sshPort', e.target.value.replace(/\D/g, '').slice(0, 5))} aria-label="SSH 포트" /></label>
        <label className="muted" style={FIELD}>SSH 계정(root)<input className="input" style={INP} value={ssh.username} onChange={(e) => setS2('username', e.target.value.trim())} aria-label="SSH 계정" /></label>
        <label className="muted" style={FIELD}>root 비밀번호<input className="input" id="bareos-auto-pw" style={INP} type="password" autoComplete="new-password" value={ssh.password} onChange={(e) => setS2('password', e.target.value)} placeholder="저장하지 않습니다" /></label>
        {otpNeeded && <label className="muted" style={FIELD}>OTP(본인 · 쓰기 단계)<input className="input" id="bareos-auto-otp" style={INP} inputMode="numeric" autoComplete="one-time-code" value={ssh.otp} onChange={(e) => setS2('otp', e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        {STEP_NAMES.map((name, i) => {
          const r = st[i + 1];
          const tone = !r ? 'gray' : r.ok === true ? 'green' : r.ok === false ? 'red' : r.ok === 'warn' ? 'amber' : 'blue';
          return (
            <div key={name} style={{ flex: '1 1 150px', minWidth: 0, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel)' }}>
              <div className="muted" style={{ fontSize: 11 }}>{i + 1}단계</div>
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>{name}</div>
              <span className={`badge ${tone}`} style={{ fontSize: 10.5, marginTop: 4 }}>{!r ? '실행 전' : r.ok === true ? '완료' : r.ok === false ? '실패' : r.ok === 'warn' ? '확인 필요' : '진행'}</span>
            </div>
          );
        })}
      </div>

      {/* 1 사전 점검 */}
      <div style={{ marginTop: 14 }}>
        <div style={ROW}><b>1 사전 점검</b><span className="muted" style={{ fontSize: 11.5 }}>쓰기 없음 · OTP 없음 — 패키지 · 서비스 · Python · pyVmomi · VDDK · FD 플러그인 줄 · 설정 구성 · 기본 리소스</span><div style={{ flexGrow: 1 }} />
          <button type="button" className="logout-btn" style={{ padding: '7px 14px' }} disabled={!sshOk || any} onClick={runPreflight}>{busy === '1' ? '점검 중…' : '사전 점검'}</button></div>
        {st[1] && <Msg m={st[1]} />}
        {pf && (
          <div className="table-wrap" style={{ marginTop: 8, maxHeight: 300 }}>
            <STable minWidth={640}>
              <thead><tr><th>항목</th><th>결과</th><th>상세</th><th>조치</th></tr></thead>
              <tbody>
                {pf.items.map((x) => { const v = preflightView(x.status); return (
                  <tr key={x.key}><td>{x.label}</td><td data-sort={x.status}><span className={`badge ${v.cls}`}>{v.mark}</span></td><td style={{ fontSize: 12, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>{x.detail || '—'}</td><td className="muted" style={{ fontSize: 12, whiteSpace: 'normal' }}>{x.hint || '—'}</td></tr>
                ); })}
              </tbody>
            </STable>
          </div>
        )}
      </div>

      {/* 2 Director 리소스 */}
      <div style={{ marginTop: 14 }}>
        <div style={ROW}><b>2 Director 리소스</b><span className="muted" style={{ fontSize: 11.5 }}>콘솔 · Profile · FileSet · JobDefs · 복원 잡 (+ Pool · Schedule) → bareos-dir -t → reload → 새 콘솔로 접속 확인 → 성공하면 이 Director 의 연결을 저장합니다(주소 = 위 SSH 주소 · 포트 = 아래 Director 포트 · 그 콘솔)</span></div>
        <div style={GRID}>
          <label className="muted" style={FIELD}>Director 포트<input className="input" style={INP} inputMode="numeric" value={d.directorPort} onChange={(e) => setDk('directorPort', e.target.value.replace(/\D/g, '').slice(0, 5))} aria-label="Director 포트" /></label>
          <label className="muted" style={FIELD} title="포탈 전용 콘솔을 새로 만듭니다 — 사람이 쓰는 콘솔(admin 등)의 이름을 쓰면 그 파일을 덮지 않고 거부합니다">만들 콘솔 이름(포탈 전용)<input className="input" style={INP} value={d.consoleName} onChange={(e) => setDk('consoleName', e.target.value.trim())} aria-label="만들 콘솔 이름" /></label>
          {[['restoreClient', 'clients', 'client', '복원 잡 FD'], ['restoreStorage', 'storages', 'storage', '복원 잡 스토리지'], ['restorePool', 'pools', 'pool', '복원 잡 풀']].map(([k, ck, pk, label]) => {
            const list = pick(ck, pk);
            return (
              <label key={k} className="muted" style={FIELD}>{label}
                {list.length ? (
                  <Select className="input" style={INP} value={d[k]} onChange={(e) => setDk(k, e.target.value)} aria-label={label}>
                    <option value="">선택…</option>
                    {[...new Set([...(d[k] ? [d[k]] : []), ...list])].map((n) => <option key={n} value={n}>{n}</option>)}
                  </Select>
                ) : <input className="input" style={INP} value={d[k]} onChange={(e) => setDk(k, e.target.value.trim())} aria-label={label} placeholder="사전 점검이 채웁니다" />}
              </label>
            );
          })}
        </div>
        <div style={{ ...CARDS(280), gap: 10, marginTop: 10 }}>
          <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', minWidth: 0 }}>
            <label style={{ ...ROW, fontSize: 12.5 }}><input type="checkbox" checked={d.usePools} onChange={(e) => setDk('usePools', e.target.checked)} /> VMware 전용 Pool 만들기({VMWARE_POOL_FULL} · Incr)</label>
            {d.usePools && <div style={GRID}>
              <label className="muted" style={FIELD}>Full 보존(일)<input className="input" style={INP} inputMode="numeric" value={d.fullDays} onChange={(e) => setDk('fullDays', e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="Full 보존 일수" /></label>
              <label className="muted" style={FIELD}>증분 보존(일)<input className="input" style={INP} inputMode="numeric" value={d.incrDays} onChange={(e) => setDk('incrDays', e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="증분 보존 일수" /></label>
              <label className="muted" style={FIELD}>볼륨 최대(GB)<input className="input" style={INP} inputMode="numeric" value={d.maxVolumeGB} onChange={(e) => setDk('maxVolumeGB', e.target.value.replace(/\D/g, '').slice(0, 4))} aria-label="볼륨 최대 크기" /></label>
            </div>}
          </div>
          <div style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', minWidth: 0 }}>
            <label style={{ ...ROW, fontSize: 12.5 }}><input type="checkbox" checked={d.useSchedule} onChange={(e) => setDk('useSchedule', e.target.checked)} /> 야간 Schedule 만들기({VMWARE_SCHEDULE})</label>
            {d.useSchedule && <div style={GRID}>
              <label className="muted" style={FIELD}>전체 백업 요일
                <Select className="input" sort={false} style={INP} value={d.fullDay} onChange={(e) => setDk('fullDay', e.target.value)} aria-label="전체 백업 요일">
                  {WEEKDAYS.map((w) => <option key={w} value={w}>{WEEKDAY_LABEL[w]}</option>)}
                </Select>
              </label>
              <label className="muted" style={FIELD}>시각(나머지 요일은 증분)<input className="input" style={INP} value={d.time} onChange={(e) => setDk('time', e.target.value.replace(/[^\d:]/g, '').slice(0, 5))} aria-label="백업 시각" placeholder="02:00" /></label>
            </div>}
          </div>
        </div>
        <details style={{ marginTop: 8 }}>
          <summary className="muted" style={{ fontSize: 12, cursor: 'pointer' }}>사전 준비 블록 보기(손으로 넣을 때 · 자동 설정이 넣는 글과 같습니다)</summary>
          <pre style={{ margin: '8px 0 0', padding: 10, maxHeight: 260, overflow: 'auto', fontSize: 11.5, lineHeight: 1.55, background: 'var(--panel)', borderRadius: 8 }}>{prep}</pre>
          <div style={{ ...ROW, marginTop: 6 }}><button type="button" className="logout-btn" style={BTN} onClick={() => copyWith(setCopyMsg)(prep)}>사전 준비 블록 복사</button></div>
          <Msg m={copyMsg} />
        </details>
        {consoleNote && <div className="banner" role="status" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>{consoleNote}</div>}
        {conflicts.length > 0 && <div className="banner warn" role="alert" style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>{conflictText(conflicts)}</div>}
        <div style={{ ...ROW, marginTop: 10 }}>
          <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={!dReady} onClick={runDirector}>{busy === '2' ? '설정 중…' : 'Director 자동 설정'}</button>
          <span className="muted" style={{ fontSize: 11.5 }}>{any ? '' : dMissing || 'root 로 접속합니다 · 비밀번호는 저장하지 않습니다'}</span>
        </div>
        {st[2] && <Msg m={st[2]} />}
      </div>

      {/* 3 FD 플러그인 */}
      <div style={{ marginTop: 14 }}>
        <div style={ROW}><b>3 FD 플러그인 켜기</b><span className="muted" style={{ fontSize: 11.5 }}>bareos-fd.d/client/myself.conf 에 Plugin Directory · Plugin Names = python3 (없는 줄만 · 다른 값이면 거부 · 쓰기 전 사본 · bareos-fd -t · 재시작)</span><div style={{ flexGrow: 1 }} />
          <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={!sshOk || !otpOk || any} onClick={runPlugin}>{busy === '3' ? '켜는 중…' : 'FD 플러그인 켜기'}</button></div>
        {!any && (!sshOk || !otpOk) && <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{missingText([[sshOk, 'SSH 주소·비밀번호'], [otpOk, 'OTP 6자리']])}</div>}
        {st[3] && <Msg m={st[3]} />}
      </div>

      {/* 4 매핑 채움 · 저장 */}
      <div style={{ marginTop: 14 }}>
        <div style={ROW}><b>4 매핑 채움 · 저장</b><span className="muted" style={{ fontSize: 11.5 }}>이 Director 의 카탈로그(FD · SD · 풀 · 스케줄)와 vCenter 등록부 주소로 아래 매핑 표의 빈 칸만 채웁니다(쓰기 없음 — 확인한 뒤 표 아래 ‘매핑 저장’ · 5단계가 저장된 값을 씁니다)</span><div style={{ flexGrow: 1 }} />
          <button type="button" className="logout-btn" style={{ padding: '7px 14px' }} disabled={!editCount || any || !(dir.hasPassword || s.demo)} title={!editCount ? '이 Director 에 묶은 vCenter 가 없습니다' : !(dir.hasPassword || s.demo) ? '콘솔 비밀번호가 없어 Director 카탈로그를 읽을 수 없습니다 — 2단계(또는 연결 저장)를 먼저 하세요' : undefined} onClick={runFill}>{busy === '4' ? '채우는 중…' : '빈 칸 채우기'}</button></div>
        {st[4] && <Msg m={st[4]} />}
      </div>
      {/* 5 FD INI · 지문 — 저장된 매핑의 vcserver·INI 경로를 쓴다(W3) */}
      <div style={{ marginTop: 14 }}>
        <div style={ROW}><b>5 FD INI · vCenter 지문</b><span className="muted" style={{ fontSize: 11.5 }}>저장된 매핑의 INI 경로에 vCenter 자격증명 INI(bareos 소유 0600) — vCenter 비밀번호는 이 요청에서만 FD 로 전달하고 저장하지 않습니다</span></div>
        {unsaved && <div className="muted" style={{ fontSize: 11.5, marginTop: 4, color: 'var(--amber)' }}>매핑 표에 저장하지 않은 변경이 있습니다 — 이 단계는 저장된 매핑을 씁니다(먼저 저장하세요).</div>}
        <div style={GRID}>
          <label className="muted" style={FIELD}>vCenter(이 Director 매핑)
            <Select className="input" style={INP} value={f.vcenterId} onChange={(e) => setFk('vcenterId', e.target.value)} aria-label="매핑된 vCenter">
              <option value="">선택…</option>
              {rows.map((x) => <option key={x.vcenterId} value={x.vcenterId}>{s.vcenters.find((v) => v.id === x.vcenterId)?.name || x.vcenterId}</option>)}
            </Select>
          </label>
          <label className="muted" style={FIELD}>FD 서버 주소<input className="input" style={INP} value={f.fdHost} onChange={(e) => setFk('fdHost', e.target.value.trim())} placeholder={`같은 서버(${ssh.host || '—'})`} aria-label="FD 서버 주소" /></label>
          <label className="muted" style={FIELD}>vCenter 계정<input className="input" style={INP} value={f.vcuser} onChange={(e) => setFk('vcuser', e.target.value)} placeholder="backup@vsphere.local" aria-label="vCenter 계정" /></label>
          <label className="muted" style={FIELD}>vCenter 비밀번호<input className="input" style={INP} type="password" autoComplete="new-password" value={f.vcpass} onChange={(e) => setFk('vcpass', e.target.value)} placeholder="저장하지 않습니다" aria-label="vCenter 비밀번호" /></label>
          <label className="muted" style={{ ...FIELD, gridColumn: '1 / -1' }}>vCenter 인증서 SHA1 지문<input className="input" style={INP} value={f.vcthumbprint} onChange={(e) => setFk('vcthumbprint', e.target.value.trim())} placeholder="16진 40자(콜론 있어도 됨)" aria-label="vCenter 인증서 지문" /></label>
        </div>
        {site && <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>쓸 경로 ‘{site.configFile || '—'}’ · FD 가 볼 vCenter ‘{site.vcserver || '—'}’</div>}
        <div style={{ ...ROW, marginTop: 10 }}>
          <button type="button" className="logout-btn" style={{ padding: '7px 14px' }} disabled={!sshOk || !site || any} onClick={readThumb}>{busy === '4t' ? '읽는 중…' : 'FD 에서 지문 읽기'}</button>
          <button type="button" className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} disabled={!fReady} onClick={runFd}>{busy === '5' ? '쓰는 중…' : 'FD INI 자동 설정'}</button>
          {!any && fMissing && <span className="muted" style={{ fontSize: 11.5 }}>{fMissing}</span>}
        </div>
        {st[5] && <Msg m={st[5]} />}
      </div>

    </div>
  );
}
