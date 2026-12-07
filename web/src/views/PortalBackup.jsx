import React, { useEffect, useState } from 'react';
import { fetchJson, postJson, putJson, delJson, downloadFile } from '../api.js';
import { Loading, ErrorBox, Modal } from '../components/ui.jsx';
import { fmtBytes, fmtTime } from '../util/fmt.js';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { requireChanged } from './changeResult.js';   // 105회차 A8: 409(설정 파일 읽기 오류)는 던지지 않고 본문으로 온다

/**
 * 보안 잔여 11-27 후속(반증 2회차 [11]): 포탈 백업에는 비밀 키가 없다 — 수집은 .json · .env 만(server/src/backup/service.js ALLOW_EXT —
 * secrets-key · auth-secret 은 확장자가 없어 빠진다)이고 .env 의 키 · 토큰 값은 가린다(util/envRedact.js). 예전 문서가 '들어 있다' 고 적어
 * 운영자가 키를 따로 보관하지 않을 수 있었다. 사실은 늘 참이라 조건 없이 보인다(권고는 '암호화이면' 을 스스로 말한다 — 정책을 따로 조회하지 않는다).
 */
/*
 * 반증 3회차 should(4 — 재현): 위 문구만으로는 '키만 따로 두면 그대로 복원된다' 로 읽혔다. SSH 키 저장소(ssh-keys.json)의 개인키 · passphrase · 공통 계정
 *   비밀번호는 봉인 키와 무관하게 번들에서 빠지고(bmusage/onboard/keyBundle.js), 복원은 지금 파일의 같은 키 값만 이어 붙인다 — 다른 호스트면 빠진다.
 *   portal.env 의 토큰 값(CENTRAL_TOKEN 등)도 새 호스트 값을 쓴다(util/envRedact.js mergeRedactedEnv). 키를 옮기면 되는 것과 안 되는 것을 가른다.
 */
export const BACKUP_KEY_NOTE = '이 백업에는 비밀 키(secrets-key · auth-secret 파일, portal.env 의 SECRETS_KEY 값)가 들어 있지 않습니다 — '
  + '자격증명 저장 방식이 암호화이면 키를 백업과 따로 보관하세요. 키를 새 호스트에 먼저 두고 복원하면 봉인된 장비 비밀번호 · OTP 는 그대로 열리지만, '
  + '키 없이 다른 호스트로 복원하면 봉인된 장비 비밀번호를 다시 넣고 OTP 를 다시 등록해야 합니다(auth-secret 은 없으면 새로 만들어지고 모두 다시 로그인할 뿐입니다). '
  + '키와 무관하게 SSH 키 저장소의 개인키 · passphrase · 공통 계정 비밀번호도 백업에 없어 다른 호스트로 복원하면 설정 › 보안 › 서버 접속(SSH · Windows)에서 다시 등록해야 하고, '
  + 'portal.env 의 토큰 값(CENTRAL_TOKEN 등)은 새 호스트의 값을 씁니다(엣지가 쓰던 값을 이어 쓰려면 복원 전에 옮겨 두세요).';

/** v2.590 D5: 크기 상한으로 번들에서 뺀 설정 파일 — '백업 완료' 가 전부를 담았다고 말하지 않게 한다. */
export function skippedText(r) {
  const list = Array.isArray(r?.skipped) ? r.skipped : [];
  if (!list.length) return '';
  const names = list.slice(0, 5).map((f) => `${f.name}(${fmtBytes(f.size)})`).join(', ');
  return ` ⚠ 파일당 상한(${fmtBytes(r.sizeCapBytes)})을 넘어 ${list.length}개를 뺐습니다: ${names}${list.length > 5 ? ' 외' : ''} — 이 백업으로 복원하면 그 파일은 되살아나지 않습니다.`;
}

/**
 * 106회차(103 F18 · 105 A8 덜 고침): 서버가 백업 설정 파일을 읽지 못한 동안(읽기 오류) 상태 응답의 settings 는 저장된 정책이 아니라
 *   임시 기본값(정기 백업 꺼짐 · 보관 상한) + loadError 다. 예전에는 그 값으로 채운 편집 폼을 끝까지 들고 있어, 파일이 다시 읽힌 뒤 ‘정책 저장’ 한 번이
 *   저장된 정책(정기 백업 켜짐 · 보관 개수)을 그 기본값으로 덮었다. 못 읽은 값으로 채운 폼은 다음 조회의 값으로 바꾼다(읽은 값으로 채운 폼은 편집 중이니 그대로).
 */
export function adoptBackupSettings(cur, fresh) {
  return cur && !cur.loadError ? cur : fresh;
}
/** 106회차: 읽기 오류 동안 정책 칸 위에 보일 안내(없으면 ''). 그동안 ‘정책 저장’ 은 잠근다. */
export function backupSettingsUnreadText(s) {
  if (!s?.loadError) return '';
  const code = typeof s.loadError.code === 'string' && s.loadError.code ? `(${s.loadError.code})` : '';
  return `백업 설정 파일을 읽지 못했습니다${code} — 아래 값은 저장된 정책이 아니라 임시 기본값입니다(원본은 그대로 있습니다). 파일 권한 · 소유자 · 디스크를 확인하세요. 다시 읽히면 저장된 정책으로 바뀌고, 그때까지 정책 저장은 잠급니다.`;
}

// fmtBytes/fmtTime 은 util/fmt.js 로 통합(v2.319 — 동일 구현 복붙 제거)
/**
 * v2.622(감사 LEFT-05): 엣지 설정 수신 배지(순수). 413 로 일부 파일을 보내지 못해 중앙이 직전 사본을 유지한(retained)
 * 엣지를 초록 '방금 전부 받았다' 로 보이지 않는다 — 호박색 + '직전 사본 유지 N개(낡은 값)'. 수신 시각은 push 시각이지
 * 그 파일들의 시각이 아니다(v2.621 RECENT-09).
 */
export function edgeConfigBadge(e) {
  const files = Number.isFinite(Number(e?.files)) ? Number(e.files) : 0;
  const retained = Number.isFinite(Number(e?.retained)) && Number(e.retained) > 0 ? Number(e.retained) : 0;
  if (retained > 0) {
    return {
      cls: 'amber',
      suffix: ` · 직전 사본 유지 ${retained}개(낡은 값)`,
      title: `설정 ${files}개 중 ${retained}개는 본문 한도(413)로 이번에 받지 못해 직전 사본을 유지했습니다 — 그 파일은 표시된 시각의 값이 아닙니다. 엣지 로그를 확인하세요.`,
    };
  }
  return { cls: 'green', suffix: '', title: '' };
}

/**
 * v2.768(점검 R3-C5-01): 번들이 복원 상한을 넘어 엣지 설정 사본을 뺐다는 경고(순수). 없으면 ''.
 * 이름·바이트는 서버 응답 값만 쓴다(상한 숫자를 화면에 박지 않는다).
 */
export function edgesOmittedText(o) {
  const agents = Array.isArray(o?.agents) ? o.agents : [];
  if (!agents.length) return '';
  const cap = Number.isFinite(Number(o?.capBytes)) && Number(o.capBytes) > 0 ? fmtBytes(Number(o.capBytes)) : null;
  return ` ⚠ 번들이 복원 상한${cap ? `(${cap})` : ''}을 넘어 엣지 설정 사본 ${agents.length}곳을 뺐습니다 — 이 백업에는 중앙 설정만 있습니다.`;
}

/**
 * v2.768(점검 R3-C5-02): 복원 예약·적용 상태 문구(순수). 복원은 설정 파일을 예약하고 **재시작 때** 적용한다 —
 * 바로 덮으면 실행 중인 모듈의 다음 저장이 복원을 되돌렸다. 반환 { pending, last, interrupted } — 각 문구 또는 null · warn(호박색 테두리).
 */
/** v2.770(점검 R5-E1-2): 복원·백업 경고 한 건 → 문구. `{file, reason}` 객체와 문자열 둘 다(서버 routes/admin/backupNetSec.js backupWarnText 와 같은 규칙). */
export function restoreWarnText(w) {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const file = typeof w.file === 'string' ? w.file : '';
    const reason = typeof w.reason === 'string' ? w.reason : '';
    return file && reason ? `${file}: ${reason}` : (reason || file);
  }
  return '';
}

export function restoreStateText(r) {
  const out = { pending: null, last: null, interrupted: null, warn: false };
  if (!r || typeof r !== 'object') return out;
  const p = r.pending;
  if (p && typeof p === 'object') {
    const n = Array.isArray(p.files) ? `설정 파일 ${p.files.length}개` : '설정 파일';
    out.pending = `복원 예약됨${p.source ? ` — ${p.source}` : ''}${p.stagedAt ? ` (${fmtTime(p.stagedAt)})` : ''}: ${n}. 포탈을 재시작하면 적용됩니다 — 그 전까지는 현재 설정으로 동작하고, 그 사이에 바꾼 설정은 재시작 때 복원 내용으로 덮입니다.`;
  }
  const l = r.last;
  if (l && typeof l === 'object' && l.at) {
    const applied = Array.isArray(l.applied) ? l.applied.length : 0;
    const failed = Array.isArray(l.failed) ? l.failed : [];
    const rejected = Array.isArray(l.rejected) ? l.rejected.length : 0;
    if (l.reason === 'interrupted') out.last = `${fmtTime(l.at)} 기동 때: 이전 적용이 중단된 흔적이 있어 예약 복원을 적용하지 않았습니다.`;
    else if (l.reason) out.last = `${fmtTime(l.at)} 기동 때: 예약 복원을 적용하지 못했습니다 — ${l.reason}`;
    else out.last = `${fmtTime(l.at)} 기동 때 예약 복원 적용${l.source ? `(${l.source})` : ''}: ${applied}개${failed.length ? ` · 실패 ${failed.length}개(${failed.slice(0, 5).map((f) => f.file).join(', ')})` : ''}${rejected ? ` · 거부 ${rejected}개` : ''}`;
    // 114회차: 지금 파일을 그대로 둔 실행 기록(보낸 회차 · 실행 원장 — 서버 stagedRestore 의 kept) 수 — 적용 수가 예약 수보다 적은 까닭을 밝힌다.
    const kept = Array.isArray(l.kept) ? l.kept.length : 0;
    if (out.last && kept && !l.reason) out.last += ` · 실행 기록 ${kept}개는 지금 것 유지`;
    // v2.769(점검 R4-D1-2): 적용 때 남긴 경고(되살린 엣지 토큰·전원 재로그인)도 보여 준다 — 상태 응답에만 두면 사람이 모른다.
    // v2.770(점검 R5-E1-2): 서버 경고는 `{file, reason}` 객체다(stagedRestore — 예전 문자열 필터는 0개를 남기고 배너만 켰다). 문자열도 받는다.
    const warns = Array.isArray(l.warnings) ? l.warnings.map(restoreWarnText).filter(Boolean) : [];
    // 120회차(114 반증): 5건까지만 보여 주면서 잘랐다는 말이 없었다 — 114회차가 경고 종류를 넷 늘려(보관 개수 · 호스트 접근 · 셸 점검 · 통합 계정) 한 번의 복원이 5건을 넘길 수 있고,
    //   파일 이름 순이라 뒤쪽(장비 신뢰 · 셸 점검 · 세션 보안)이 조용히 빠졌다. 남은 수와 전부를 볼 곳(서버 로그 — stagedRestore 가 경고마다 한 줄 남긴다)을 밝힌다.
    if (out.last && warns.length) out.last += ` — 주의: ${warns.slice(0, 5).join(' · ')}${warns.length > 5 ? ` 외 ${warns.length - 5}건(전체는 서버 로그의 ‘예약 복원 경고’ 줄)` : ''}`;
  }
  out.warn = !!(out.pending || r.interrupted || (l && (l.ok === false || (Array.isArray(l.warnings) && l.warnings.length))));
  if (r.interrupted) out.interrupted = '예약 복원 적용이 도중에 끊긴 흔적이 있습니다 — 서버 로그를 확인하고 설정 디렉터리의 backups 폴더에 남은 예약 파일을 정리하세요.';
  return out;
}

const REASON = { manual: '수동', schedule: '정기', change: '변경감지', startup: '시작', 'pre-restore': '복원전' };

/** 설정 → 포탈 백업 — 중앙+엣지 통합 설정 백업, 정기/변경 자동 + 다운로드/복원. */
export default function PortalBackup() {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [s, setS] = useState(null);      // 편집 중 설정
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [view, setView] = useState(null); // 상세 모달

  const load = () => fetchJson('/admin/backup/status').then((r) => { setD(r); setS((cur) => adoptBackupSettings(cur, r.settings)); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => { load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, []);
  if (error && !d && !s) return <ErrorBox message={error} />; // 데이터 보유 중 일시 폴링 오류로 화면 전체를 갈아치우지 않음(CLAUDE.md)
  if (!d || !s) return <Loading />;

  const saveSettings = async () => {
    setBusy('save'); setMsg(null);
    try { const r = requireChanged(await putJson('/admin/backup/settings', s)); setS(r); setMsg('설정 저장됨'); await load(); }
    catch (e) { setMsg(`오류: ${e.message}`); } finally { setBusy(''); }
  };
  const backupNow = async () => {
    setBusy('now'); setMsg(null);
    try { const r = await postJson('/admin/backup/now', {}); setMsg(`백업 완료: ${r.name} (${fmtBytes(r.size)}, 중앙 ${r.centralFiles}개 · 엣지 ${r.edges}개${r.redacted ? ` · .env 의 키·토큰 ${r.redacted}개는 번들에서 제외` : ''})${skippedText(r)}${edgesOmittedText(r.edgesOmitted)}`); await load(); }
    catch (e) { setMsg(`오류: ${e.message}`); } finally { setBusy(''); }
  };
  const download = async (name) => {
    // v2.613 WEB2613-10: api.js 를 우회한 직접 fetch 금지 — 401 전역 처리·403 안내(HttpError)·X-Request-Id 가 빠진다.
    try { await downloadFile(`/admin/backup/download/${encodeURIComponent(name)}`, name); }
    catch (e) { setMsg(`다운로드 오류: ${e.message}`); }
  };
  const restore = async (name) => {
    // v2.768(점검 R3-C5-02): 복원은 예약 → 재시작 때 적용. 바로 재시작할지 따로 묻는다(재시작 중에는 화면·수집이 잠시 멈춘다).
    if (!window.confirm(`'${name}' 으로 중앙 설정을 복원합니다.\n현재 설정은 자동 백업(pre-restore)되고, 설정 파일은 예약돼 포탈을 재시작할 때 적용됩니다. 계속할까요?`)) return;
    const restart = window.confirm('복원을 예약한 뒤 포탈을 지금 재시작해 적용할까요?\n취소를 누르면 예약만 하고, 다음 재시작 때 적용됩니다.');
    setBusy(name); setMsg(null);
    try { const r = await postJson(`/admin/backup/restore/${encodeURIComponent(name)}`, { restart }); setMsg(r.note || `복원 예약(${r.restored}개) — 재시작하면 적용됩니다.`); await load(); }
    catch (e) { setMsg(`복원 오류: ${e.message}`); } finally { setBusy(''); }
  };
  const cancelStaged = async () => {
    if (!window.confirm('예약한 복원을 취소할까요? (.env 는 복원 때 이미 썼습니다 — 되돌리려면 복원전 백업으로 다시 복원하세요.)')) return;
    setBusy('cancel'); setMsg(null);
    try { const r = await postJson('/admin/backup/restore-staged/cancel', {}); setMsg(r.had ? '복원 예약을 취소했습니다.' : '취소할 예약이 없습니다.'); await load(); }
    catch (e) { setMsg(`취소 오류: ${e.message}`); } finally { setBusy(''); }
  };
  const remove = async (name) => {
    if (!window.confirm(`'${name}' 백업을 삭제할까요?`)) return;
    try { await delJson(`/admin/backup/${encodeURIComponent(name)}`); await load(); } catch (e) { setMsg(`삭제 오류: ${e.message}`); }
  };
  const openView = async (name) => { try { setView(await fetchJson(`/admin/backup/view/${encodeURIComponent(name)}`)); } catch (e) { setMsg(e.message); } };

  const rs = restoreStateText(d.restore);
  return (
    <div style={{ maxWidth: 980 }}>
      <div className="section-title" style={{ marginTop: 0 }}>💾 포탈 백업</div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        중앙 포탈 + 엣지 포탈(에이전트)의 설정 파일(<b>설정 폴더 맨 위의 <code>.json</code> · <code>.env</code> 파일</b> — 다른 확장자(DB 등) · 하위 폴더와 큰 수집 파일 4개(엣지 인벤토리 캐시 · IP 스캔 기록 · 결과 · 엣지 설정 사본 모음 — 사본은 엣지별로 따로 담음)는 제외. 이 포탈의 폴러가 다시 쓰는 상태 파일(중앙이면 엣지 push 로 받은 엣지 수집본 포함)은 담지만 '설정 변경 시 자동 백업' 을 깨우지 않습니다 · 중앙 백업의 엣지별 사본은 엣지가 push 한 설정만이라 엣지 쪽 상태 파일은 없습니다)을 묶어 백업합니다.
        정기 백업과 설정 변경 시 자동 백업을 지원합니다. <b>백업에는 자격증명이 포함</b>되므로 안전하게 보관하세요. 단 <code>.env</code> 의 서명 키·봉인 키·토큰(<code>AUTH_SECRET</code>·<code>SECRETS_KEY</code>·<code>*_TOKEN</code>)은 번들에 싣지 않고 복원 시 현재 값을 이어 씁니다(v2.538).
      </p>
      <p style={{ fontSize: 12.5, marginTop: 0, color: 'var(--amber)', minWidth: 0 }}>🔑 {BACKUP_KEY_NOTE}</p>

      {(rs.pending || rs.last || rs.interrupted) && (
        <div className="card" style={{ padding: 12, marginBottom: 14, borderLeft: `3px solid var(${rs.warn ? '--amber' : '--green'})` }}>
          {rs.pending && (
            <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
              <span style={{ minWidth: 0, flex: '1 1 320px' }}>{rs.pending}</span>
              <button className="tab" style={{ padding: '3px 9px', fontSize: 12 }} disabled={busy === 'cancel'} onClick={cancelStaged}>예약 취소</button>
            </div>
          )}
          {rs.interrupted && <div style={{ fontSize: 12, color: 'var(--amber)', marginTop: rs.pending ? 6 : 0 }}>{rs.interrupted}</div>}
          {rs.last && <div className="muted" style={{ fontSize: 12, marginTop: rs.pending || rs.interrupted ? 6 : 0 }}>{rs.last}</div>}
        </div>
      )}

      {/* 설정 */}
      <div className="card" style={{ padding: 16, marginBottom: 14 }}>
        <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>백업 정책</div>
        {s.loadError && <div className="banner warn" style={{ marginBottom: 10, fontSize: 12.5 }}>{backupSettingsUnreadText(s)}</div>}
        <div className="flex gap wrap" style={{ alignItems: 'center', gap: 18 }}>
          <label className="flex gap" style={{ alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={s.scheduleEnabled} onChange={(e) => setS({ ...s, scheduleEnabled: e.target.checked })} /> <b>정기 백업</b>
          </label>
          <span className="muted">매</span>
          <input className="input" type="number" min="1" style={{ width: 80 }} value={s.every} onChange={(e) => setS({ ...s, every: e.target.value })} disabled={!s.scheduleEnabled} />
          <Select sort={false} className="select" value={s.unit} onChange={(e) => setS({ ...s, unit: e.target.value })} disabled={!s.scheduleEnabled}>
            <option value="minute">분</option><option value="hour">시간</option><option value="day">일</option>
          </Select>
          <span style={{ width: 16 }} />
          <label className="flex gap" style={{ alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={s.autoOnChange} onChange={(e) => setS({ ...s, autoOnChange: e.target.checked })} /> <b>설정 변경 시 자동 백업</b>
          </label>
          <span style={{ width: 16 }} />
          <span className="muted">보관 개수</span>
          <input className="input" type="number" min="1" style={{ width: 80 }} value={s.retention} onChange={(e) => setS({ ...s, retention: e.target.value })} />
        </div>
        <div className="flex gap wrap" style={{ marginTop: 12 }}>
          <button className="login-btn" style={{ padding: '8px 16px' }} disabled={busy === 'save' || !!s.loadError} onClick={saveSettings}>{busy === 'save' ? '저장 중…' : '정책 저장'}</button>
          <button className="logout-btn" style={{ padding: '8px 16px' }} disabled={busy === 'now'} onClick={backupNow}>{busy === 'now' ? '백업 중…' : '⬇ 지금 백업'}</button>
          <span className="muted" style={{ alignSelf: 'center', fontSize: 12 }}>
            {d.scheduleActive ? '정기 백업 동작 중' : '정기 백업 꺼짐'} · {d.watching ? '변경 감시 켜짐' : '변경 감시 꺼짐'}
            {d.lastRun && ` · 최근: ${REASON[d.lastRun.reason] || d.lastRun.reason} ${fmtTime(d.lastRun.at)}`}
            {d.lastRun?.skipped > 0 && <span style={{ color: 'var(--amber)' }}>{` · 크기 상한으로 뺀 파일 ${d.lastRun.skipped}개(수동 백업 결과에 이름이 나옵니다)`}</span>}
            {d.lastRun?.edgesOmitted > 0 && <span style={{ color: 'var(--amber)' }}>{` · 복원 상한으로 엣지 설정 사본 ${d.lastRun.edgesOmitted}곳을 뺐습니다(중앙 설정만 백업)`}</span>}
          </span>
        </div>
        {msg && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{msg}</div>}
      </div>

      {/* 엣지 수신 현황 */}
      <div className="card" style={{ padding: 14, marginBottom: 14 }}>
        <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>엣지 포탈 설정 수신 ({d.edges.length})</div>
        {d.edges.length === 0
          ? <div className="muted" style={{ fontSize: 12 }}>아직 엣지 포탈(에이전트)이 설정을 push하지 않았습니다. 에이전트에 CENTRAL_URL/TOKEN이 설정되면 자동 수신됩니다.</div>
          : <div className="flex gap wrap">{d.edges.map((e) => {
            const b = edgeConfigBadge(e); // v2.622(감사 LEFT-05)
            return <span key={e.agent} className={`badge ${b.cls}`} title={`설정 ${e.files}개 · ${fmtTime(e.at)}${b.title ? ` — ${b.title}` : ''}`}>🛰 {e.agent} · {e.files}개 · {fmtTime(e.at)}{b.suffix}</span>;
          })}</div>}
      </div>

      {/* 백업 목록 */}
      <div className="card" style={{ padding: 14 }}>
        <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>백업 목록 ({d.backups.length})</div>
        {d.backups.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>백업이 없습니다. ‘지금 백업’으로 첫 백업을 생성하세요.</div> : (
          <div className="table-wrap" style={{ maxHeight: '46vh' }}>
            <STable><thead><tr><th>파일</th><th>시각</th><th style={{ textAlign: 'right' }}>크기</th><th>작업</th></tr></thead>
              <tbody>
                {d.backups.map((b) => (
                  <tr key={b.name}>
                    <td style={{ fontSize: 12 }}><button className="cell-link" onClick={() => openView(b.name)}>{b.name}</button></td>
                    <td className="muted" style={{ fontSize: 12 }}>{fmtTime(b.at)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtBytes(b.size)}</td>
                    <td>
                      <div className="flex gap">
                        <button className="tab" style={{ padding: '3px 9px', fontSize: 12 }} onClick={() => download(b.name)}>다운로드</button>
                        <button className="tab" style={{ padding: '3px 9px', fontSize: 12 }} disabled={busy === b.name} onClick={() => restore(b.name)}>복원</button>
                        <button className="tab" style={{ padding: '3px 9px', fontSize: 12, color: 'var(--red)' }} onClick={() => remove(b.name)}>삭제</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody></STable>
          </div>
        )}
      </div>

      {view && (
        <Modal title="백업 내용" onClose={() => setView(null)} width={640}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>{fmtTime(view.createdAt)} · {REASON[view.reason] || view.reason} · 중앙 v{view.centralVersion}</div>
          <div className="section-title" style={{ fontSize: 14 }}>중앙 설정 ({view.centralFiles.length})</div>
          <div className="flex gap wrap" style={{ marginBottom: 10 }}>{view.centralFiles.map((f) => <span key={f} className="badge gray" style={{ fontSize: 11 }}>{f}</span>)}</div>
          <div className="section-title" style={{ fontSize: 14 }}>엣지 설정 ({view.edges.length})</div>
          {view.edgesOmitted && <div style={{ fontSize: 12, color: 'var(--amber)', marginBottom: 6 }}>{edgesOmittedText(view.edgesOmitted).trim()}</div>}
          {view.edges.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>엣지 설정 없음</div>
            : view.edges.map((e) => <div key={e.agent} style={{ marginBottom: 6 }}><b style={{ fontSize: 13 }}>🛰 {e.agent}</b> <span className="muted" style={{ fontSize: 11 }}>{fmtTime(e.at)}</span><div className="flex gap wrap" style={{ marginTop: 3 }}>{e.files.map((f) => <span key={f} className="badge gray" style={{ fontSize: 11 }}>{f}</span>)}</div></div>)}
        </Modal>
      )}
    </div>
  );
}
