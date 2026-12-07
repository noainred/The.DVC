import React, { useMemo, useState } from 'react';
import { fetchJson, postJson } from '../../api.js';
import { requireChanged } from '../changeResult.js';
import { corpPlan, pickedPlan } from './easyRegister.js';
import TrialModal from './TrialModal.jsx';

/**
 * Monitoring 개요 — **감시 범위** 카드 + 법인별 추천 등록(v2.960 쉬운 등록 B·C · 시안 ⑩ ⑪).
 *
 * 수치는 서버 `/overview` 의 `coverage`(설정 연동 마지막 감지 값 — 관리자(전체 범위)에게만 실린다). 화면도 같은 판정(svcmonAccess)으로만 그린다.
 * 법인 목록은 펼칠 때 한 번 설정 연동 카탈로그(`/settings-sync/catalog` — adminOnly + fullScopeOnly)를 읽는다(폴링 없음).
 * 등록은 기존 설정 연동 적용 라우트 하나(서버가 **지금** 다시 분류한 행으로 판정) → 고른 방식대로 시험 점검 · 바로 사용 · 중지로 둔다.
 */
const MODES = [
  { k: 'trial', label: '시험 점검 후 사용', tag: '권장' },
  { k: 'stop', label: '중지로 등록' },
  { k: 'enable', label: '바로 사용' },
];

const GO_LABEL = { trial: '시험 점검 후 등록', stop: '중지로 등록', enable: '등록하고 바로 사용' };
const applyNoted = (added) => added > 0;   // 새로 등록한 것이 있을 때만 '등록은 저장됐습니다' 를 붙인다(정의 갱신만 했으면 원래 오류 그대로)
const TRIAL_MAX = 2000;   // 서버 svcmon/trial.js TRIAL_MAX_IDS 와 같다(넘으면 서버가 400 — 여기서는 등록 전에 먼저 막는다)

export default function CoverageCard({ cov, onChanged, writable = true }) {
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);   // 1회차 W6: 카탈로그 읽기와 등록 진행을 가른다(읽는 동안 버튼이 '등록 중…' 이었다)
  const [picked, setPicked] = useState(() => new Set());
  const [excluded, setExcluded] = useState(() => new Set());
  const [expand, setExpand] = useState(() => new Set());
  const [mode, setMode] = useState('trial');
  const [corpEdge, setCorpEdge] = useState(true);
  const [job, setJob] = useState(null);
  const [msg, setMsg] = useState('');

  const groups = useMemo(() => (cat ? corpPlan(cat.rows || []) : []), [cat]);
  const plan = useMemo(() => pickedPlan(groups, picked, excluded), [groups, picked, excluded]);
  const maxApply = cat?.limits?.maxApply || 0;
  // '중지로 등록' 은 미등록만 등록한다(이미 등록됐지만 중지인 것은 그대로) — 버튼 수가 실제로 바뀌는 건수와 같아야 한다.
  const goCount = mode === 'stop' ? plan.newN : plan.newN + plan.offN;

  const loadCatalog = async ({ keepErr = false } = {}) => {
    setLoading(true); if (!keepErr) setErr('');
    try { setCat(await fetchJson('/svcmon/settings-sync/catalog')); }
    catch (e) { setErr((m) => (keepErr && m ? `${m} · 카탈로그 다시 읽기 실패: ${e.message || String(e)}` : (e.message || String(e)))); } finally { setLoading(false); }
  };
  const toggleOpen = () => { const n = !open; setOpen(n); if (n && !cat) loadCatalog(); };
  const flip = (setter, key) => setter((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const register = async () => {
    if (!goCount) return;
    if (maxApply && plan.newN > maxApply) { setErr(`한 번에 ${maxApply}건까지 등록할 수 있습니다(고른 미등록 ${plan.newN}건) — 법인을 나눠 고르세요.`); return; }
    // 반증 L5: 시험은 한 번에 TRIAL_MAX 건 — 등록이 커밋된 뒤 시험이 400 을 받지 않게 먼저 막는다.
    if (mode === 'trial' && goCount > TRIAL_MAX) { setErr(`시험 점검은 한 번에 ${TRIAL_MAX}건까지입니다(고른 ${goCount}건) — 법인을 나눠 고르세요.`); return; }
    setBusy(true); setErr(''); setMsg('');
    // 1회차 W2(재현): 등록(적용)이 커밋된 뒤 다음 단계(시험 · 켜기)가 실패하면 catch 로만 빠져 '등록됨' 을 알리지 않고 선택이 남았다 —
    //   다시 누르면 방금 등록한 키는 서버가 '이미 연동' 으로 건너뛰어 시험되지 않았다. 커밋 여부를 따로 들고 끝에서 선택 해제 · 다시 읽기를 한다.
    let committed = false; let finished = false; let added = 0;
    try {
      let ids = [...plan.offIds];
      // 1회차 W3: '변경 · 중지' 대상은 먼저 정의를 고친다(시험 · 켜기 때만 — '중지로 등록' 은 미등록만 다룬다).
      const fixKeys = mode === 'stop' ? [] : (plan.fixKeys || []);
      const applyKeys = mode === 'stop' ? plan.keys : [...plan.keys, ...fixKeys];
      if (applyKeys.length) {
        // 반증 N8: 다시 나타난 대상을 적용이 먼저 켜지 않게(restoreGoneOff:false) — 켜기 · 시험은 아래 단계가 한다.
        const r = await postJson('/svcmon/settings-sync/apply', { keys: applyKeys, enabled: mode === 'enable', withChecks: true, syncAssign: true, corpEdge, goneAction: 'disable', restoreGoneOff: false });
        const res = r?.result || {};
        if (!res.committed) {
          // 반증 N9: 새 항목 추가가 전부 취소돼도 정의 갱신(변경 적용)은 이미 반영됐을 수 있다 — 그때는 '전부 취소' 라고 하지 않고 다시 읽는다.
          const fixedN = (res.changed || []).length;
          if (fixedN) committed = true;
          const why = (res.addErrors || []).slice(0, 3).map((e) => `${e.name || e.row || ''} ${e.reason || ''}`.trim()).join(' · ');
          throw new Error(`새 항목을 등록하지 못했습니다(추가 전부 취소${fixedN ? ` · 정의 갱신 ${fixedN}건은 반영됨 · 켜거나 시험하지 않았습니다` : ''}) — ${why || r?.error || '사유 미상'}`);
        }
        committed = true;
        added = res.added || 0;
        ids.push(...(res.addedIds || []));
        // 정의를 고치지 못한 대상은 옛 정의 그대로라 켜지 않는다(사유를 알린다).
        const failedFix = new Set((res.errors || []).map((e) => e.key).filter((k) => fixKeys.includes(k)));
        if (failedFix.size) {
          const idOfKey = new Map((cat?.rows || []).map((x) => [x.key, x.targetId]));
          const drop = new Set([...failedFix].map((k) => idOfKey.get(k)).filter(Boolean));
          ids = ids.filter((id) => !drop.has(id));
          setMsg(`정의를 고치지 못해 켜지 않은 대상 ${failedFix.size}건 — 설정 연동 탭에서 확인하세요`);
        }
        const failedAssign = (r.assign || []).filter((a) => !a.ok);
        if (failedAssign.length) setMsg((m) => `${m ? `${m} · ` : ''}엣지 배정 동기화 건너뜀 · 실패 ${failedAssign.length} — ${failedAssign.map((a) => `${a.agent}: ${a.reason}`).join(' · ').slice(0, 300)}`);
      }
      const enableIds = ids.filter((id) => plan.offIds.includes(id));
      if (mode === 'trial' && ids.length) {
        const t = requireChanged(await postJson('/svcmon/trial', { ids }));
        setJob(t.job);
      } else if (mode === 'enable' && enableIds.length) {
        const en = requireChanged(await postJson('/svcmon/targets/enabled', { targets: enableIds, enabled: true }));
        const bad = (en.assign || []).filter((a) => !a.ok);
        if (bad.length) setMsg((m) => `${m ? `${m} · ` : ''}엣지 반영 안 됨: ${bad.map((a) => `${a.agent}(${a.reason})`).join(', ').slice(0, 300)}`);
      }
      if (mode !== 'trial') setMsg((m) => `${m ? `${m} · ` : ''}새로 등록 ${added}건${mode === 'enable' ? ` · 사용으로 켬 ${enableIds.length}건` : ' · 중지 상태로 두었습니다'}`);
      finished = true;
    } catch (e) {
      const why = e.message || String(e);
      setErr(committed && applyNoted(added) ? `등록은 저장됐습니다(새로 등록 ${added}건 · 중지 상태) — 다음 단계가 실패했습니다: ${why}` : why);
    } finally { setBusy(false); }
    if (committed || finished) {   // 아무것도 바뀌지 않은 실패(적용 전 오류)는 선택을 남겨 다시 누를 수 있게
      setPicked(new Set()); setExcluded(new Set());
      await loadCatalog({ keepErr: true });
      onChanged?.();
    }
  };

  const c = cov || {};
  const total = c.configured || 0;
  const pct = (n) => (total ? `${Math.max(n ? 0.6 : 0, (n / total) * 100)}%` : '0%');
  const unmon = (c.stopped || 0) + (c.unregistered || 0);   // '점검 없음' 은 법인별 추천 등록으로 고칠 수 없어 따로 보인다(위 수식)
  const at = c.at ? new Date(c.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';

  return (
    <div className="tv-w tv-cov">
      <div className="tv-wh">감시 범위 · 설정된 시스템 대비<em>{`설정 연동 감지${at ? ` ${at}` : ''} · 관리자(전체 범위)에게만 보입니다`}</em></div>
      {!cov ? (
        <div className="tv-empty">설정 연동 감지가 아직 돌지 않았습니다 — 기동 뒤 첫 감지가 끝나면 보입니다.</div>
      ) : (
        <div className="tv-cov-top">
          <div style={{ minWidth: 0 }}>
            <div className="tv-cov-nums">
              <div><span>설정된 시스템</span><b>{total.toLocaleString()}</b></div>
              <i aria-hidden="true">=</i>
              <div><span>감시 중</span><b className="ok">{(c.monitored || 0).toLocaleString()}</b></div>
              <i aria-hidden="true">+</i>
              <div><span>등록됐지만 중지</span><b className="off">{(c.stopped || 0).toLocaleString()}</b></div>
              <i aria-hidden="true">+</i>
              {c.noChecks ? (
                <>
                  <div title="대상은 켜져 있지만 켜진 점검이 하나도 없어 아무것도 재지 않습니다 — 점검을 켜거나 더하세요"><span>켜졌지만 점검 없음</span><b className="off">{c.noChecks.toLocaleString()}</b></div>
                  <i aria-hidden="true">+</i>
                </>
              ) : null}
              <div><span>미등록</span><b className="warn">{(c.unregistered || 0).toLocaleString()}</b></div>
              {(c.excluded || c.problem) ? <small>{[c.excluded ? `제외 ${c.excluded}(웹훅 · 외부 주소 등 등록하지 않는 종류)` : '', c.problem ? `설정 문제 ${c.problem}` : ''].filter(Boolean).join(' · ')}</small> : null}
            </div>
            <div className="tv-cov-bar" role="img" aria-label={`설정된 시스템 ${total} 가운데 감시 중 ${c.monitored || 0}, 중지 ${c.stopped || 0}${c.noChecks ? `, 점검 없음 ${c.noChecks}` : ''}, 미등록 ${c.unregistered || 0}`}>
              <i className="ok" style={{ width: pct(c.monitored || 0) }} /><i className="off" style={{ width: pct((c.stopped || 0) + (c.noChecks || 0)) }} /><i className="warn" style={{ flex: 1 }} />
            </div>
          </div>
          <div className="tv-cov-cta">
            <span>{unmon ? <>미감시 <b>{unmon.toLocaleString()}</b>건 — 법인 단위로 한 번에 등록할 수 있습니다.</> : '설정된 시스템을 모두 감시하고 있습니다.'}</span>
            <span className="tv-cov-btns">
              <button type="button" className="pc-btn accent" aria-expanded={open} onClick={toggleOpen}>{open ? '법인별 추천 등록 접기' : '법인별 추천 등록'}</button>
              <a className="pc-btn" style={{ textDecoration: 'none' }} href="#/tools/svcmon-config/sync">설정 연동에서 직접 고르기</a>
            </span>
          </div>
        </div>
      )}

      {open && (
        <div className="tv-corp">
          <div className="tv-corp-head">
            <span>법인을 고르면 그 법인의 설정된 시스템을 한 번에 등록합니다. 자격증명 없이 재는 종류별 기본 점검만 넣습니다.</span>
            <span className="tv-cov-btns">
              <button type="button" className="pc-chip" disabled={!groups.length} onClick={() => setPicked(new Set(groups.filter((g) => g.unmonitored).map((g) => g.key)))}>모두 선택</button>
              <button type="button" className="pc-chip" disabled={!groups.length} onClick={() => setPicked(new Set(groups.filter((g) => g.unmonitored && g.agent).map((g) => g.key)))}>엣지 있는 법인만</button>
              <button type="button" className="pc-chip" disabled={!picked.size} onClick={() => { setPicked(new Set()); setExcluded(new Set()); }}>선택 해제</button>
            </span>
          </div>
          {loading && !cat && <div className="tv-empty">설정 카탈로그를 읽는 중…</div>}
          {!writable && <div className="tv-note" style={{ padding: '8px 12px 0' }}>이 계정은 쓰기 범위가 일부 법인으로 제한되어 있어 등록 · 켜기를 할 수 없습니다(수치와 목록만 봅니다).</div>}
          {cat && !groups.length && <div className="tv-empty">등록할 설정 항목이 없습니다.</div>}
          {groups.length > 0 && (
            <div className="tv-corp-list" role="list">
              {groups.map((g) => {
                const on = picked.has(g.key);
                const ex = expand.has(g.key);
                return (
                  <div key={g.key || '_unknown'} role="listitem" className={`tv-corp-row${on ? ' on' : ''}`}>
                    <div className="tv-corp-main">
                      <input type="checkbox" checked={on} disabled={!g.unmonitored} aria-label={`${g.label} 선택`} onChange={() => flip(setPicked, g.key)} />
                      <button type="button" className="tv-corp-tog" aria-expanded={ex} aria-label={`${g.label} 종류 ${ex ? '접기' : '펼치기'}`} onClick={() => flip(setExpand, g.key)}>{ex ? '−' : '+'}</button>
                      <b className={`tv-corp-name${g.key ? '' : ' unknown'}`} title={g.label}>{g.label}</b>
                      <span className={`tv-corp-edge${g.agent ? '' : ' none'}`} title={g.agent ? '이 법인의 설정 항목을 그 엣지가 현지에서 잽니다(법인 엣지에 배정)' : '법인 담당 엣지를 정할 근거가 없습니다'}>
                        <i aria-hidden="true" />{g.agent || (g.key ? '엣지 없음 · 이 포탈이 직접' : '설정에 법인 정보가 없음')}
                      </span>
                      <span className="tv-corp-kinds">
                        {g.kinds.slice(0, 6).map((k) => <span key={k.kind} className={`tv-kd${k.newN + k.offN ? '' : ' done'}`} title={`${k.label} · 전체 ${k.n} · 미등록 ${k.newN} · 중지 ${k.offN}`}>{k.label} <b>{k.n}</b></span>)}
                        {g.kinds.length > 6 && <span className="tv-kd done">{`+${g.kinds.length - 6}`}</span>}
                      </span>
                      <span className="tv-corp-gap"><span className="mono">{g.unmonitored}<em>{` / ${g.total}`}</em></span>{g.problem ? <small>{`설정 문제 ${g.problem}`}</small> : null}</span>
                    </div>
                    {ex && (
                      <div className="tv-corp-sub">
                        {g.kinds.map((k) => {
                          const kk = `${g.key}|${k.kind}`;
                          return (
                            <label key={k.kind} className="tv-corp-kind">
                              <input type="checkbox" checked={on && !excluded.has(kk)} disabled={!on || !(k.newN + k.offN)} onChange={() => flip(setExcluded, kk)} />
                              <span className="l">{k.label}</span>
                              <span className="mono c">{k.n}</span>
                              <span className="mono ck" title={k.checks}>{k.checks || '—'}</span>
                              <span className="st">{[k.newN ? `미등록 ${k.newN}` : '', k.offN ? `등록됨 · 중지 ${k.offN} → 켜기` : '', !(k.newN + k.offN) ? '감시 중' : ''].filter(Boolean).join(' · ')}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {err && <div className="pc-err" style={{ margin: '8px 12px' }}>{err}</div>}
          {msg && <div className="tv-note" style={{ padding: '8px 12px 0' }}>{msg}</div>}
          <div className="tv-corp-foot">
            <span className="tv-corp-mode" role="radiogroup" aria-label="등록 방식">
              {MODES.map((m) => (
                <label key={m.k} className={`tv-rad${mode === m.k ? ' on' : ''}`}>
                  <input type="radio" name="tv-cov-mode" checked={mode === m.k} onChange={() => setMode(m.k)} />{m.label}{m.tag ? <em>{m.tag}</em> : null}
                </label>
              ))}
              <label className="tv-rad-chk"><input type="checkbox" checked={corpEdge} onChange={(e) => setCorpEdge(e.target.checked)} />법인 엣지에 배정</label>
            </span>
            <span className="tv-corp-go">
              <span className="mono">{`${plan.corps}개 법인 · 새로 등록 ${plan.newN} · 중지된 것 켜기 ${plan.offN}`}</span>
              <button type="button" className="pc-btn primary" disabled={!writable || busy || loading || !goCount} onClick={register}>
                {busy ? '등록 중…' : `${GO_LABEL[mode]} · ${goCount}건`}
              </button>
            </span>
          </div>
        </div>
      )}
      {job && <TrialModal job={job} onClose={() => { setJob(null); onChanged?.(); }} />}
    </div>
  );
}
