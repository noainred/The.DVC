import { blankOr } from './blankOr.js';
import { scopeSaveSuffix } from './scopeSaveText.js';
import { scopeSavedText } from './scopeSaveMsg.js'; // v2.733(C5-03): 범위 계정의 전역 값 미적용(ignoredGlobal)을 말한다
import { samplerWithheldNote } from './samplerWithheldText.js'; // v2.628(LEFT2628-01)
import { rollupBackfillNote } from './rollupBackfillText.js'; // v2.675 옛 원본 → 시간당 롤업 이전 상태
import { vmperfDropSuffix } from './vmperfDropText.js'; // v3.82(반증 S2) 지운 · 미룬 데이터 파일 안내
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, putJson } from '../api.js';
import { fmtAgo, fmtBytes } from '../util/fmt.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import BoldText from '../components/boldText.jsx';
import { requireChanged } from './changeResult.js';
import { staleIdsOf, staleNote, staleKeptSuffix } from './staleSettingIds.js'; // v2.732 B5-02
import { readFailText } from './readFailText.js'; // v2.741(WEB-04): 재조회 실패는 화면을 지우지 않고 한 줄로 말한다

/**
 * v2.741(WEB-04): VM 성능 트래킹 설정의 조회 실패 표시. 저장 뒤 다시 읽기(await load())가 실패하면 예전에는 `if (err)` 가
 * 카드 전체를 ErrorBox 로 바꿔 **방금 '저장되었습니다' 문구와 폼이 사라졌다**. 첫 조회 실패(직전 값 없음)만 카드 전체 오류이고,
 * 그 밖에는 직전 값을 두고 한 줄로 말한다(같은 파일의 MetricsSettings 는 이미 `error && !data` 다).
 * 반환: { full: 카드 전체 오류인가, banner: 배너 문구 | null }
 */
export function vmPerfReloadView(d, err) {
  if (err == null || err === '') return { full: false, banner: null };
  if (d == null) return { full: true, banner: null };
  return { full: false, banner: readFailText('VM 성능 트래킹 설정', err, { notMeaning: '아래는 직전에 읽은 값입니다', stale: true }) };
}

// Common presets for the temperature/metrics sampling interval.
const PRESETS = [
  { label: '30초', ms: 30_000 },
  { label: '1분', ms: 60_000 },
  { label: '5분', ms: 300_000 },
  { label: '10분', ms: 600_000 },
  { label: '30분', ms: 1_800_000 },
  { label: '1시간', ms: 3_600_000 },
];

// v2.613 WEB2613-03/DEPS2613-11: fmtAgo·fmtBytes 는 util/fmt 하나다(로컬 사본은 null 을 '0' 으로 만들었다).

/** 지표 수집(서버 온도/데이터스토어 용량/GPU) 주기·보존기간 설정. */
export default function MetricsSettings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [intervalSec, setIntervalSec] = useState(60);
  const [retentionDays, setRetentionDays] = useState(1830);
  // 원본(분 단위) 보존 — 롤업과 분리(v2.451). 용량의 대부분이 원본이라 이 값이 파일 크기를 좌우한다.
  const [rawRetentionDays, setRawRetentionDays] = useState(0);
  const [gpuEnabled, setGpuEnabled] = useState(true);
  const [gpuSec, setGpuSec] = useState(60);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const inited = useRef(false);
  const load = async () => {
    try {
      const d = await fetchJson('/admin/metrics/settings');
      setData(d); // '마지막 수집' 상태는 매 폴링 갱신
      // 입력 폼은 최초 1회만 서버값으로 채운다 — 20초 폴링이 편집 중인 값을 되돌리던 버그 방지.
      if (!inited.current) {
        inited.current = true;
        setIntervalSec(Math.round((d.settings.sampleIntervalMs || 60000) / 1000));
        setRetentionDays(d.settings.retentionDays ?? 1830);
        setRawRetentionDays(d.settings.rawRetentionDays ?? 0);
        setGpuEnabled(d.settings.gpuUtilEnabled !== false);
        setGpuSec(d.settings.gpuUtilIntervalSec ?? 60);
      }
      setError(null);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000); // refresh "마지막 수집" 상태
    return () => clearInterval(t);
  }, []);

  if (error && !data) return <ErrorBox message={error} />; // 데이터 보유 중 일시 폴링 오류로 화면 전체를 갈아치우지 않음(CLAUDE.md)
  if (!data) return <Loading />;

  const limits = data.limits || { minIntervalMs: 10000, maxIntervalMs: 86400000 };
  const minSec = Math.round(limits.minIntervalMs / 1000);
  const maxSec = Math.round(limits.maxIntervalMs / 1000);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      // v2.598 L2598-02: 빈 칸은 보내지 않는다(blankOr) — `Number('') || 0` 이 보존 기간을 0(=무제한)으로 만들었다.
      const sec = blankOr(intervalSec);
      const ms = sec == null ? undefined : Math.max(limits.minIntervalMs, Math.min(limits.maxIntervalMs, sec * 1000));
      const r = await putJson('/admin/metrics/settings', { sampleIntervalMs: ms, retentionDays: blankOr(retentionDays), rawRetentionDays: blankOr(rawRetentionDays), gpuUtilEnabled: gpuEnabled, gpuUtilIntervalSec: blankOr(gpuSec) });
      // 95회차: putJson 은 400 · 409 를 던지지 않는다 — 거절 본문(ok:false)을 사유로 보인다(예전에는 r.settings 를 읽다 TypeError 문구)
      if (!r || r.ok === false || !r.settings) { setMsg(`저장하지 못했습니다: ${r?.reason || r?.error || '사유 미상'}`); return; }
      setData(r);
      // 저장된 값으로 칸을 되돌린다 — 비운 칸이 빈 채로 남으면 '0 으로 저장됐나' 로 읽힌다.
      setIntervalSec(Math.round(r.settings.sampleIntervalMs / 1000));
      setRetentionDays(r.settings.retentionDays ?? '');
      setRawRetentionDays(r.settings.rawRetentionDays ?? '');
      setGpuSec(r.settings.gpuUtilIntervalSec ?? '');
      // v2.733(C5-03): 범위 계정이면 서버가 전역 주기·보존일을 적용하지 않는다(ignoredGlobal) — '즉시 적용' 이라 말하지 않는다.
      setMsg(scopeSavedText(r, '저장되었습니다.', ' 새 주기가 즉시 적용됩니다.').text);
    } catch (e) { setMsg(`오류: ${e.message}`); }
    finally { setBusy(false); }
  };

  const status = data.status || {};
  const last = status.lastRun;

  return (
    <div style={{ maxWidth: 640 }}>
      <div className="section-title" style={{ marginTop: 0 }}>🌡️ 지표 수집 주기</div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        서버 온도 · 데이터스토어 사용량 · GPU 사용률을 주기적으로 수집해 시계열로 저장합니다.
        기본값은 <b>1분</b>이며 아래에서 변경할 수 있습니다.
      </p>

      <div className="card" style={{ padding: 16 }}>
        <label className="muted" style={{ fontSize: 12 }}>수집 주기</label>
        <div className="flex gap wrap" style={{ margin: '6px 0 10px' }}>
          {PRESETS.map((p) => (
            <button key={p.ms} className={Number(intervalSec) * 1000 === p.ms ? 'login-btn' : 'tab'}
              style={{ flex: 'none', padding: '6px 12px' }} onClick={() => setIntervalSec(p.ms / 1000)}>{p.label}</button>
          ))}
        </div>
        <div className="flex gap" style={{ alignItems: 'center' }}>
          <input className="input" type="number" min={minSec} max={maxSec} value={intervalSec}
            onChange={(e) => setIntervalSec(e.target.value)} style={{ width: 120 }} />
          <span className="muted">초 ({minSec}~{maxSec}초 허용)</span>
        </div>

        <label className="muted" style={{ fontSize: 12, display: 'block', marginTop: 16 }}>보존 기간 (일, 0=무제한)</label>
        <div className="flex gap" style={{ alignItems: 'center', marginTop: 6 }}>
          <input className="input" type="number" min={0} value={retentionDays}
            onChange={(e) => setRetentionDays(e.target.value)} style={{ width: 120 }} />
          <span className="muted">일 (기본 1830일 ≈ 5년) — <b>시간당 롤업</b>(평균·최소·최대) 기준</span>
        </div>

        <label className="muted" style={{ fontSize: 12, display: 'block', marginTop: 12 }}>원본(분 단위) 보존 기간 (일, 0=위 보존기간과 동일)</label>
        <div className="flex gap" style={{ alignItems: 'center', marginTop: 6 }}>
          <input className="input" type="number" min={0} value={rawRetentionDays}
            onChange={(e) => setRawRetentionDays(e.target.value)} style={{ width: 120 }} />
          <span className="muted">일 (기본 0 = 끔)</span>
        </div>
        <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
          DB 용량의 대부분은 <b>원본</b>입니다(658 호스트 × 1분 = 약 95만 행/일). 이 값을 지나면 원본은 지우고
          <b> 시간당 평균·최소·최대</b>만 위 보존기간까지 남깁니다 — 60분 이상 구간 조회는 이미 롤업을 쓰므로
          장기 추이 그래프는 그대로 보입니다. 짧게 잡을수록 파일이 작아지고, <b>지난 원본은 복구되지 않습니다.</b>
          <br />
          또한 값이 거의 변하지 않는 구간은 원본을 생략합니다(온도 0.5℃ · 전력 3W 미만 변화, 최소 30분마다 1행은 보장).
          이 생략은 <b>기본으로 동작</b>하며 파일이 <b>더 커지지 않게</b> 합니다. 임계는
          <code> METRICS_DEADBAND_TEMP_C</code> · <code>METRICS_DEADBAND_POWER_W</code> 로 조정하고 0 이면 끕니다.
        </div>
        <div style={{ fontSize: 11.5, marginTop: 8, lineHeight: 1.6, padding: '8px 10px', borderRadius: 6, background: 'rgba(255,176,32,.10)', border: '1px solid rgba(255,176,32,.35)' }}>
          ⚠ <b>처음 켤 때 주의</b> — 이미 오래 쌓인 DB 라면 이 값을 넣는 순간 <b>그 이전 원본 전체</b>가 삭제 대상이
          됩니다(5년치라면 수억 행). 삭제는 이벤트 루프를 막지 않도록 청크로 나눠 <b>여러 주기에 걸쳐</b> 진행되며
          진행 상황이 서버 로그에 남습니다. 되돌리려면 <b>0</b> 으로 두세요.
          <br />
          ⚠ <b>파일 크기는 바로 줄지 않습니다</b> — SQLite 의 삭제는 빈 공간을 남길 뿐이라 <b>“더 커지지 않고 멈추는”</b>
          것입니다. 실제로 회수하려면 <code>VACUUM</code> 이 필요하고, 그때 <b>원본 크기만큼의 여유 공간</b>이 듭니다.
          여유가 부족하면 특수 기능 › <b>포탈 DB</b> 에서 큰 볼륨으로 경로를 먼저 옮긴 뒤 VACUUM 하세요.
        </div>

        <div style={{ borderTop: '1px solid rgba(255,255,255,.08)', marginTop: 16, paddingTop: 14 }}>
          <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={gpuEnabled} onChange={(e) => setGpuEnabled(e.target.checked)} /> GPU 호스트 사용률 수집(vCenter 성능 카운터 <code>gpu.utilization</code>)
          </label>
          <div className="flex gap" style={{ alignItems: 'center', marginTop: 8 }}>
            <span className="muted" style={{ fontSize: 12 }}>GPU 사용률 수집 주기</span>
            <input className="input" type="number" min={20} max={86400} value={gpuSec} disabled={!gpuEnabled}
              onChange={(e) => setGpuSec(e.target.value)} style={{ width: 110 }} />
            <span className="muted">초 (20초~24시간)</span>
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>GPU 호스트만 대상이며, vGPU/vSGA는 ESXi가 사용률을 보고합니다. 패스쓰루는 게스트 수집(설정 › GPU 게스트 수집)으로 보완됩니다. GPU 인벤토리 화면의 <b>‘지금 수집’</b>으로 즉시 1회 수집도 가능합니다.</div>
        </div>

        <div className="flex gap" style={{ alignItems: 'center', marginTop: 18 }}>
          <button className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy} onClick={save}>
            {busy ? '저장 중…' : '저장'}
          </button>
          {msg && <span className="muted" style={{ fontSize: 13 }}>{msg}</span>}
        </div>
      </div>

      <div className="card" style={{ padding: 16, marginTop: 14 }}>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>현재 상태</div>
        <div className="flex gap wrap" style={{ fontSize: 13 }}>
          <span className="muted">적용 주기 <b style={{ color: 'var(--text)' }}>{Math.round((status.intervalMs || 0) / 1000)}초</b></span>
          <span className="muted">보존 <b style={{ color: 'var(--text)' }}>{status.retentionDays}일</b></span>
          <span className="muted">마지막 수집 <b style={{ color: 'var(--text)' }}>{fmtAgo(last?.at, { dash: '없음' })}</b></span>
          {last && status.fleetCountsHidden && <span className="muted">범위 계정에는 함대 전체 개수를 표시하지 않습니다</span>}
          {last && !status.fleetCountsHidden && <span className="muted">온도 보고 호스트 <b style={{ color: 'var(--text)' }}>{last.hostsWithTemp}</b> · 행 <b style={{ color: 'var(--text)' }}>{last.rows}</b></span>}
        </div>
        {/* v2.628(감사 LEFT2628-01): 최근 샘플이 적재하지 않은 vCenter·전체 합계·VM 누적 — 예전엔 lastRun 에 있고 아무도 안 읽었다. */}
        {samplerWithheldNote(last) && <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.6, color: 'var(--amber)' }}>{samplerWithheldNote(last)}</div>}
        {/* v2.675: 롤업 도입 이전 원본을 시간당 롤업으로 옮기는 1회 작업 — 진행·완료·멈춤 사유(긴 기간 차트가 원본으로 떨어지지 않게). */}
        {(() => {
          const rb = rollupBackfillNote(status.rollupBackfill);
          if (!rb.text && !rb.warn) return null;
          return <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.6, ...(rb.warn ? { color: 'var(--amber)' } : {}) }}>{rb.warn || rb.text}</div>;
        })()}
      </div>

      {/* VM 성능 트래킹(Optimization 원본) — vCenter별 독립 DB · 보존기간·대상 선택(v2.376) */}
      <VmPerfTrackingSettings />
    </div>
  );
}

/**
 * VM 성능 트래킹 설정(v2.376) — Optimization 의 '할당 vs 사용' 시계열을 얼마나·어떤 vCenter 만
 * 저장할지 고른다. 이 계열은 vCenter 별 **독립 DB**(CONFIG_DIR/vmperf/<id>.db)에 저장되므로
 * 대상에서 빼면 파일이 삭제되어 **용량이 즉시 회수**된다(공용 DB 면 행만 지워지고 파일은 안 줄어듦).
 *
 * 용량 감각(실측 기준, 행당 ~308B): 6,000 VM · 1시간 간격 · 2계열 → 90일 ≈ 7.4GB / 1년 ≈ 30GB.
 * 그래서 기본 보존은 90일이고, 필요한 vCenter 만 선택하는 것을 권한다.
 */
export function VmPerfTrackingSettings() {
  // ⚠ 훅은 전부 조기 return 위에서 선언(CLAUDE.md — React #310 방지).
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState(90);
  const [ids, setIds] = useState([]);        // 빈 배열 = 전체
  const [trackTotal, setTrackTotal] = useState(true);

  const load = async () => {
    try {
      const r = await fetchJson('/tools/waste/settings');
      setD(r); setErr(null);
      setEnabled(r.settings.enabled);
      setDays(r.settings.retentionDays);
      setIds(r.settings.vcenterIds || []);
      setTrackTotal(r.settings.trackTotal !== false);
    } catch (e) { setErr(e); } // 객체 그대로 — 403 은 권한 안내로(ErrorBox·readFailText 가 같은 정규화를 쓴다)
  };
  useEffect(() => { load(); }, []);

  const toggle = (id) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // v2.732(B5-02): putJson 은 400 을 던지지 않고 본문을 돌려준다 — 예전에는 400(낡은 vCenter id 거부)을 '저장되었습니다.' 로 읽었다.
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = requireChanged(await putJson('/tools/waste/settings', {
        enabled, retentionDays: blankOr(days), vcenterIds: ids, trackTotal,   // v2.596: 빈 칸은 미지정(0=무제한으로 둔갑 금지)
      }));
      setMsg(`저장되었습니다.${vmperfDropSuffix(r)}${staleKeptSuffix(r)}${scopeSaveSuffix(r)}`);   // v3.82(반증 S2): 미룬 삭제(dropDeferred)도 밝힌다
      await load();
    } catch (e) { setMsg(`오류: ${e.message}`); }
    finally { setBusy(false); }
  };

  const reload = vmPerfReloadView(d, err);
  if (reload.full) return <ErrorBox message={err} />;
  if (!d) return <Loading />;
  const usage = d.usage || [];
  // 저장돼 있지만 지금 목록에 없는 vCenter — 칩으로 그려 사람이 해제하게 한다(예전에는 '2개 선택' 인데 칩은 1개라 지울 수 없었다).
  //   불러온 시점의 목록을 칩으로 두고(해제해도 칩이 남아 되돌릴 수 있다 — 저장하면 데이터 파일이 지워지므로), 개수는 지금 선택 기준.
  const loadedStale = staleIdsOf(d.settings?.vcenterIds, d.vcenters || []);
  const staleIds = staleIdsOf(ids, d.vcenters || []);

  return (
    <div className="card" style={{ padding: 16, marginTop: 14 }}>
      <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 6 }}>
        <b style={{ fontSize: 14 }}>VM 성능 트래킹 (Optimization · 할당 vs 사용)</b>
        <span className="muted" style={{ fontSize: 12 }}>총 사용량 <b style={{ color: 'var(--text)' }}>{fmtBytes(d.totalBytes)}</b></span>
      </div>
      {reload.banner && <div data-reload-fail="" style={{ fontSize: 12, marginBottom: 8, color: 'var(--amber)', whiteSpace: 'normal' }}>{reload.banner}</div>}
      <div className="muted" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.6 }}>
        Optimization › 사용 추이 차트의 원본 데이터입니다. vCenter 별로 <b>독립 DB</b>에 저장되어, 대상에서 빼면 파일을 삭제해 <b>용량이 즉시 회수</b>됩니다.
        <br />용량 감각(실측): 6,000 VM · 1시간 간격이면 <b>90일 ≈ 7.4GB</b> · <b>1년 ≈ 30GB</b>. 필요한 vCenter 만 선택하는 것을 권합니다.
      </div>

      <div className="flex gap wrap" style={{ alignItems: 'center', gap: 18, marginBottom: 12 }}>
        <label className="flex gap" style={{ alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> <b>수집 사용</b>
        </label>
        <span className="muted" style={{ fontSize: 13 }}>보존기간</span>
        <input className="input" type="number" min={0} max={d.limits?.maxRetentionDays || 1830} style={{ width: 100 }}
          value={days} onChange={(e) => setDays(e.target.value)} disabled={!enabled} />
        <span className="muted" style={{ fontSize: 12 }}>일 (0 = 무제한)</span>
        <label className="flex gap muted" style={{ alignItems: 'center', fontSize: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={trackTotal} onChange={(e) => setTrackTotal(e.target.checked)} disabled={!enabled} /> 전체 합계 계열도 저장
        </label>
      </div>

      <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
        수집 대상 vCenter — <b>아무것도 선택하지 않으면 전체</b>가 대상입니다. ({ids.length ? `${ids.length}개 선택${staleIds.length ? ` · 그중 목록에 없음 ${staleIds.length}` : ''}` : '전체'})
      </div>
      {staleIds.length > 0 && (
        <div className="muted" style={{ fontSize: 12, marginBottom: 6, color: 'var(--amber)', whiteSpace: 'normal', lineHeight: 1.55 }}>
          <BoldText text={staleNote(staleIds.length, { drop: true })} />
        </div>
      )}
      <div className="flex gap wrap" style={{ gap: 8, marginBottom: 12 }}>
        {(d.vcenters || []).map((v) => {
          const on = ids.includes(v.id);
          const u = usage.find((x) => x.vcenterId === v.id);
          return (
            <button key={v.id} className={on ? 'login-btn' : 'logout-btn'} disabled={!enabled}
              style={{ flex: 'none', padding: '6px 12px', fontSize: 12 }}
              title={u ? `저장된 데이터 ${fmtBytes(u.bytes)}` : '저장된 데이터 없음'}
              onClick={() => toggle(v.id)}>
              {v.name}{u ? <span className="muted" style={{ marginLeft: 6 }}>{fmtBytes(u.bytes)}</span> : null}
            </button>
          );
        })}
        {loadedStale.map((id) => {
          const u = usage.find((x) => x.vcenterId === id);
          const on = ids.includes(id);
          return (
            <button key={`stale:${id}`} className={on ? 'login-btn' : 'logout-btn'}
              style={{ flex: 'none', padding: '6px 12px', fontSize: 12, outline: '1px dashed var(--amber)', outlineOffset: 1 }}
              title={on
                ? `목록에 없는 vCenter(삭제됐거나 아직 수집 목록에 없음) — 누르면 대상에서 뺍니다. 빼고 저장하면 그 vCenter 의 저장된 데이터${u ? `(${fmtBytes(u.bytes)})` : ''} 파일도 삭제됩니다(복구 불가).`
                : ids.length
                  ? '대상에서 뺐습니다 — 저장하면 그 vCenter 의 저장된 데이터 파일이 삭제됩니다. 다시 누르면 되돌립니다.'
                  : '대상에서 뺐습니다 — 선택이 비어 전체 vCenter 가 대상이 됩니다(이때는 데이터 파일을 지우지 않습니다). 다시 누르면 되돌립니다.'}
              onClick={() => toggle(id)}>
              {id} <span style={{ marginLeft: 4 }}>{on ? '· 목록에 없음 ✕' : ids.length ? '· 해제됨(저장 시 데이터 삭제) ↺' : '· 해제됨 ↺'}</span>
            </button>
          );
        })}
        {(d.vcenters || []).length === 0 && !loadedStale.length && <span className="muted" style={{ fontSize: 12 }}>표시할 vCenter 가 없습니다.</span>}
      </div>

      {usage.length > 0 && (
        <div className="table-wrap" style={{ marginBottom: 12, maxHeight: 220 }}>
          <STable>
            <thead><tr><th>저장된 vCenter 데이터</th><th style={{ textAlign: 'right' }}>용량</th></tr></thead>
            <tbody>
              {usage.map((u) => (
                <tr key={u.file}>
                  <td>{u.vcenterId || <span className="muted">(전체 합계)</span>}</td>
                  <td style={{ textAlign: 'right' }}>{fmtBytes(u.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
      )}

      {/* v3.82: 저장 문구(미룬 삭제 · 까닭 안내)가 길면 버튼이 눌려 '저/장' 으로 세로로 꺾였다(Chromium 1440 · 400 재현) — 버튼은 줄지 않고 문구는 줄바꿈 */}
      <div className="flex gap" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="login-btn" style={{ flex: 'none', padding: '8px 18px' }} disabled={busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
        {msg && <span className="muted" style={{ fontSize: 13, flex: '1 1 260px', minWidth: 0 }}>{msg}</span>}
      </div>
    </div>
  );
}
