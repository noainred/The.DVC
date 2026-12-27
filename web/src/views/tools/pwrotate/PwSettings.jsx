/** 설정 — 2인 승인 · 단계 비율 · 시도 상한(잠금 방지) · 허용 시간 창 · 차단기 · 복잡도 · 기본 계정(v3.92). 저장은 본인 OTP. */
import React, { useEffect, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import DataList from '../../../components/DataList.jsx';
import { STable } from '../../../components/STable.jsx';
import { fetchJson, postJson, putJson } from '../../../api.js';
import { clockInWindow, fmtTs, tzClock, tzKnown, tzNames, tzRows } from './pwText.js';
import { REPLACED_NOTE, SEEN, WARN_LINE, beforeMySave, changedCells, driftText, keepMine, keptText, lostPendText, lostText, mergedNote, numberList, readFailText, requestEnded, settingText, settingsToSend } from './pwTabsText.js';
import { ActMsg, Badge, Note, NoteBox, OTP_NEED, OtpField, ReadFail, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';

const numField = { width: 90, minWidth: 0 };   // 전역 input 의 최소 너비(220px)를 푼다(v3.141 F-36)
const copyOf = (v) => JSON.parse(JSON.stringify(v));

// 입력 칸 컴포넌트는 **모듈 최상위**에 둔다(v3.93 점검 ⑤-1 재현): 화면 함수 안에서 선언하면 렌더마다 새 컴포넌트가 되어 다시 마운트된다 —
//   숫자 칸에 한 글자를 치면 포커스를 잃어 두 자리 이상을 이어 칠 수 없었다.
const num = (v) => (v === '' ? '' : Number(v));
function N({ label, value, onChange, range, unit }) {
  return (
    <label className="muted" style={fieldStyle}>{label}{range ? ` (${range[0]}~${range[1]})` : ''}
      <span style={rowStyle}><input className="input" type="number" min={range?.[0]} max={range?.[1]} value={value ?? ''} onChange={(e) => onChange(num(e.target.value))} style={numField} />{unit ? <span style={{ fontSize: 12 }}>{unit}</span> : null}</span>
    </label>
  );
}
function C({ label, checked, onChange, hint }) {
  return (
    <label style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint ? <span className="muted" style={{ display: 'block', fontSize: 12 }}>{hint}</span> : null}</span></label>
  );
}

/**
 * 그 시간대에서 지금이 허용 창 안인가(시안 ⑩ 의 '지금 창' 칸) — 배지 + 한마디. 창을 쓰지 않으면 '—'(안이라고도 밖이라고도 하지 않는다).
 *   모르는 시간대 이름은 빨간 배지로 그렇게 말한다(시각을 지어내지 않는다). 화면에서 계산한 참고 값이다 — 실제 판정은 서버가 한다.
 */
function TzWindow({ tz, win, now, brief = false }) {
  if (!tz) return <span className="muted">—</span>;
  const hm = tzClock(tz, now);
  if (!hm) return <Badge tone="red">모르는 시간대 이름</Badge>;
  const inside = win?.enabled ? clockInWindow(win, hm) : null;
  if (inside == null) return <span className="muted" title={win?.enabled ? '창의 시작 · 끝 시각을 읽지 못했습니다' : '허용 시간 창을 쓰지 않습니다 — 언제든 변경을 보냅니다'}>—</span>;
  return <span style={rowStyle}><Badge tone={inside ? 'green' : 'gray'}>{inside ? '창 안' : '창 밖'}</Badge>{brief ? null : <span className="muted">{inside ? '변경을 보냄' : '보내지 않음'}</span>}</span>;
}
const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12 };

/**
 * 법인별 시간대 표(v3.118 · 시안 ⑩ `docs/design/admin-password-rotation/Window.dc.html`) — 허용 시간 창을 법인의 현지 시각으로 계산하게 한다.
 *   열: 법인 · 시간대(IANA 이름) · 지금 현지 시각 · 지금 창 · 삭제. 서버는 지도(법인 id → IANA 시간대)를 **통째로** 받는다(줄을 지우려면 그 줄 없이 저장).
 *   법인은 대상 · AD 연결 탭과 같은 법인(vCenter) 목록에서 고른다. 시간대 이름이 틀리면 서버가 저장을 거절한다(400 — OTP 를 쓰기 전에 본다).
 */
function TzByCorp({ win, vcs, vcErr, onRetry, max, now, onChange }) {
  const [corp, setCorp] = useState('');
  const [tz, setTz] = useState('');
  const map = win?.tzByCorp && typeof win.tzByCorp === 'object' ? win.tzByCorp : {};
  const rows = tzRows(map, vcs || []);
  const free = (vcs || []).filter((v) => !Object.hasOwn(map, v.id));
  const full = max != null && rows.length >= max;
  const put = (id, v) => onChange({ ...map, [id]: v });
  const del = (id) => { const next = { ...map }; delete next[id]; onChange(next); };
  const add = () => { if (!corp || !tz.trim()) return; put(corp, tz.trim()); setCorp(''); setTz(''); };
  return (
    <div data-pw-tzcorp="" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <b>법인별 시간대{rows.length ? ` (${rows.length}곳)` : ''}</b>
      <DataList id="pw-tz-names">{tzNames().map((n) => <option key={n} value={n} />)}</DataList>
      {rows.length ? (
        <STable minWidth={760}>
          <thead><tr><th style={{ width: '26%' }}>법인</th><th data-nosort="" style={{ width: '26%' }}>시간대(IANA 이름)</th><th data-nosort="" style={{ width: '14%' }}>지금 현지 시각</th><th data-nosort="" style={{ width: '24%' }}>지금 창</th><th data-nosort="" style={{ width: '10%' }}>삭제</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.corp}>
              <td data-sort={r.name} style={{ overflowWrap: 'anywhere' }}><b>{r.name}</b>{r.known || !vcs ? null : <span title="법인(vCenter) 목록에 없는 값입니다 — 어느 법인에도 적용되지 않습니다. 지우세요."> <Badge tone="amber">목록에 없음</Badge></span>}
                {r.name !== r.corp ? <div className="muted" style={mono}>{r.corp}</div> : null}</td>
              <td><input className="input" aria-label={`${r.name} 시간대`} list="pw-tz-names" value={r.tz} onChange={(e) => put(r.corp, e.target.value)} placeholder="Europe/Warsaw" style={{ ...mono, width: 190, maxWidth: '100%', minWidth: 0, borderColor: r.tz && !tzKnown(r.tz) ? 'var(--red)' : undefined }} /></td>
              <td style={mono}>{tzClock(r.tz, now) || '—'}</td>
              <td><TzWindow tz={r.tz} win={win} now={now} /></td>
              <td><button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => del(r.corp)}>삭제</button></td>
            </tr>
          ))}</tbody>
        </STable>
      ) : <Note>따로 정한 법인이 없습니다 — 모든 법인을 기본 시간대로 계산합니다.</Note>}
      {vcErr ? <ReadFail message={vcErr} onRetry={onRetry} /> : null}
      <div style={{ ...rowStyle, gap: 10, alignItems: 'flex-end' }}>
        <label className="muted" style={{ ...fieldStyle, flex: '1 1 200px' }}>법인
          <Select className="input" value={corp} onChange={(e) => setCorp(e.target.value)} disabled={!vcs || full} style={{ minWidth: 0 }}>
            <option value="">{!vcs ? (vcErr ? '(법인 목록을 읽지 못함)' : '(법인 목록을 읽는 중…)') : '법인 선택'}</option>
            {free.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select></label>
        <label className="muted" style={{ ...fieldStyle, flex: '1 1 180px' }}>시간대(IANA 이름)
          <input className="input" list="pw-tz-names" value={tz} onChange={(e) => setTz(e.target.value)} placeholder="Europe/Warsaw" disabled={full} style={{ ...mono, minWidth: 0 }} /></label>
        <button type="button" className="btn" disabled={!corp || !tz.trim() || full} title={full ? '더 둘 수 없습니다' : !corp ? '법인을 먼저 고르세요' : !tz.trim() ? '시간대 이름을 넣으세요' : undefined} onClick={add}>추가</button>
      </div>
      {full ? <Note tone="amber">법인별 시간대는 {max}곳까지 둘 수 있습니다.</Note> : null}
      {/* 시안 ⑩ 의 테두리 상자(`.n`) */}
      <NoteBox>추가 · 수정 · 삭제는 아래 ‘설정 저장’ 을 눌러야 적용됩니다. 서버가 모르는 시간대 이름이면 저장을 거절하고, 이 확인은 OTP 를 쓰기 전에 합니다.</NoteBox>
    </div>
  );
}

// 승인 상자의 칸 이름(서버 settingsDiff 의 key). 모르는 key 는 그대로 보인다(지어내지 않는다).
const SETTING_LABEL = {
  twoPerson: '전체 단계 2인 승인', waves: '단계별 누적 비율(%)', batchSize: '묶음 크기', concurrency: '동시 실행', perAccountTries: '계정당 시도 상한', perTargetTries: '서버당 시도 상한',
  tryWindowMin: '시도를 세는 시간 창(분)', winMode: 'Windows 변경 방식', revert: '검증 실패 때 되돌리기', credSync: '포탈 저장 계정 갱신', reverifyHours: '재검증까지 시간',
  'window.enabled': '허용 시간 창 사용', 'window.start': '허용 창 시작', 'window.end': '허용 창 끝', 'window.tz': '기본 시간대', 'window.tzByCorp': '법인별 시간대',
  'breaker.consecutive': '차단기 · 연속 실패', 'breaker.sameReason': '차단기 · 같은 사유', 'breaker.minSample': '차단기 · 최소 표본', 'breaker.failPct': '차단기 · 실패율(%)',
  'complexity.minLen': '새 값 최소 길이', 'complexity.upper': '새 값 · 대문자', 'complexity.lower': '새 값 · 소문자', 'complexity.digit': '새 값 · 숫자', 'complexity.special': '새 값 · 특수문자',
  linuxLogin: 'Linux 로그인 계정', winLogin: 'Windows 로그인 계정', revealSeconds: '열람 표시 시간(초)', policyMaxAgeDays: '난수 비밀번호를 오래됨으로 보는 날수', winrmPort: 'WinRM 포트',
};

export default function PwSettings({ status, reread }) {
  const L = status.limits;
  // 차단기 · 재검증 범위 — 서버가 limits 로 주면 그 값(아직 주지 않는 판에서는 서버 정규화와 같은 값으로 대신한다)
  const BR = { consecutive: [2, 20], sameReason: [2, 50], failPct: [5, 90], minSample: [5, 200], ...(L.breaker || {}) };
  const RH = L.reverifyHours || [0, 168];
  // 이 화면이 읽은 서버 값(v3.141 F-6) — 저장은 여기서 **달라진 칸만** 보낸다(전부 보내면, 화면을 연 사이 다른 사람이 저장한 값이 말없이 되돌아갔다)
  const [base, setBase] = useState(() => copyOf(status.settings));
  const [s, setS] = useState(() => copyOf(status.settings));
  const [waves, setWaves] = useState((status.settings.waves || []).join(', '));
  const [linuxLogin, setLinuxLogin] = useState((status.settings.linuxLogin || []).join(', '));
  const [winLogin, setWinLogin] = useState((status.settings.winLogin || []).join(', '));
  const [otp, setOtp] = useState('');
  const ready = otpReady(otp, status.authEnabled);
  const unreadable = status.settingsError?.kind === 'read-error';   // 읽기 오류(권한 등)만 잠근다 — 손상이면 저장해야 풀린다(원본은 옆에 보존돼 있다 · 서버와 같은 기준)
  const lost = status.settingsError?.kind === 'corrupt';   // 저장돼 있던 값이 없다 — 지금 `status.settings` 는 서버의 기본값이다(누가 저장한 값이 아니다)
  const act = useAct();
  const saved = useRef(null);   // 마지막 저장(beforeMySave 의 재료)
  const draftRef = useRef(null);   // 화면의 **지금** 값 — 응답을 기다리는 사이 더 고친 것까지(칸은 잠그지 않는다)
  /**
   * 서버가 돌려준 값으로 화면을 맞춘다 — 내가 고친 칸(`from` 과 달라진 칸)은 남긴다(v3.141 2차 E-19). 글자로 적는 칸은 적던 글자 그대로다.
   * @returns {string} 남긴 칸이 있다는 한 줄(없으면 '')
   */
  const adopt = (next, from) => {
    const r = keepMine(next, from, draftRef.current); const differs = changedCells(next, draftRef.current);
    saved.current = { seen: status.settings, at: Date.now(), cells: changedCells(base, next), value: next };
    setBase(copyOf(next)); setS(copyOf(r.settings));
    // 글자로 적는 칸은 서버 값과 **뜻이 다를 때만** 바꿔 쓴다 — 저장을 누르고 이어 적던 글(쉼표까지)을 밀어내지 않는다
    for (const [k, put] of [['waves', setWaves], ['linuxLogin', setLinuxLogin], ['winLogin', setWinLogin]]) if (differs.includes(k) && !r.kept.includes(k)) put(next[k].join(', '));
    return keptText(r.kept, SETTING_LABEL);
  };
  // 법인(vCenter) 목록 — 법인별 시간대의 법인 선택 · 이름 표시(대상 · AD 연결 탭과 같은 출처). 들어올 때 한 번만 읽는다.
  const [vcs, setVcs] = useState(null);
  const [vcErr, setVcErr] = useState('');
  const [vcTick, setVcTick] = useState(0);
  useEffect(() => {
    let live = true;
    fetchJson('/admin/pwrotate/targets', { kind: 'esxi' }).then((r) => { if (live) { setVcs(r.vcenters || []); setVcErr(''); } }).catch((e) => { if (live) setVcErr(`법인 목록을 읽지 못했습니다 — 새 법인은 추가할 수 없습니다(있는 줄의 수정 · 삭제는 됩니다). ${readFailText('', e)}`); });
    return () => { live = false; };
  }, [vcTick]);
  // 현지 시각 표시의 기준 — 그릴 때의 시각(분 단위 표시). 따로 시계를 돌리지 않는다: 이 탭은 상태 폴링 · 입력마다 다시 그려진다.
  const now = Date.now();
  // 칸 하나의 이름 — 승인 상자와 결과 줄이 함께 쓴다(법인 시간대는 법인마다 한 칸이다)
  const cellName = (k) => SETTING_LABEL[k] || (k.startsWith('window.tzByCorp.') ? `법인 시간대 · ${(vcs || []).find((v) => v.id === k.slice(16))?.name || k.slice(16)}` : k);
  // 약화하는 변경은 다른 설정 소유자가 승인해야 적용된다 — 대기 중인 요청(상태 응답 · 방금 한 저장의 응답 가운데 최신)
  const [pending, setPending] = useState(undefined);
  const pend = pending !== undefined ? pending : status.settingsPending || null;
  // 보고 있던 요청이 달라졌는가(3차 — 같은 사람이 이어서 낸 요청은 합쳐져 새 요청이 된다). 말하지 않으면 앞 요청만 읽은 승인자가 뒤에 붙은 칸까지 승인한다
  const shown = useRef({ digest: '', changed: false });
  if ((pend?.digest || '') !== shown.current.digest) shown.current = { digest: pend?.digest || '', changed: !!shown.current.digest };
  useEffect(() => { setPending(undefined); }, [status.settingsPending?.digest]);
  const readBack = useRef(null);   // 다음에 오는 상태의 설정을 화면에 받아들일 것(= 그때 보던 설정) — 아래 cancelPending
  const asked = useRef(null);   // 이 화면이 낸 승인 요청 { digest, from, next } — 상태에 보였다가(seen) 없어지면 끝난 것이다(승인 · 취소 · 만료 · 무효)
  const approve = async () => {
    const done = '승인했습니다 — 설정을 적용했습니다.'; readBack.current = null;
    const r = await act.run('approve', () => postJson('/admin/pwrotate/settings/approve', { otp, digest: pend.digest }), done);
    setOtp('');
    if (r?.ok) {
      setPending(null); const kept = r.settings ? adopt(r.settings, base) : '';
      if (kept) act.setMsg({ ok: true, text: `${done} ${kept}` });
    }
    reread?.();   // 거절됐어도 읽는다 — 그 사이 요청이 바뀌었거나 없어졌을 수 있다
  };
  // 취소할 요청이 이미 없었으면(서버의 `cancelled: false`) 취소했다고 하지 않는다(v3.141 2차 E-12 재현: 이미 승인돼 적용된 뒤에도 ‘취소했습니다’ 였다) — 상태를 다시 읽어 지금 설정을 보인다
  const cancelPending = async () => {
    const r = await act.run('cancel', () => postJson('/admin/pwrotate/settings/approval-cancel', { otp, digest: pend.digest }), '요청을 취소했습니다.');
    setOtp('');
    if (r?.ok) { setPending(null); asked.current = null; }
    if (r?.ok && r.cancelled === false) {
      readBack.current = status.settings;
      act.setMsg({ ok: true, warn: true, text: r.changed ? '화면에서 본 요청이 그 사이 달라졌습니다 — 지금 걸려 있는 요청은 취소하지 않았습니다. 지금 설정과 요청을 다시 읽습니다.' : '취소할 요청이 없었습니다 — 그 사이 승인돼 적용됐거나, 이미 취소 · 만료됐을 수 있습니다. 지금 설정을 다시 읽습니다.' });
    }
    reread?.();
  };
  useEffect(() => {
    if (!readBack.current || readBack.current === status.settings || lost) return;   // 손상된 동안 오는 기본값은 받아들이지 않는다 — 다시 읽히면 그때
    readBack.current = null; const kept = adopt(status.settings, base); saved.current = null;   // 내 저장이 아니라 읽어 온 값이다 — 그 뒤의 변화는 바로 알린다
    if (kept) act.setMsg((m) => (m?.warn ? { ...m, text: `${m.text} ${kept}` } : m));
  });
  useEffect(() => {
    const a = asked.current; if (!a || act.busy) return;
    const p = status.settingsPending; const has = (x) => !keepMine(x, a.from, a.next).kept.length;   // 내가 요청한 변화가 x 에 들어 있는가 — 다시 얹어도 달라지는 칸이 없다(법인별 시간대는 내가 바꾼 법인만 본다)
    // 같은 사람의 요청은 서버가 하나로 합친다(3차 YE-4) — 다른 창에서 낸 것과 합쳐지면 표지만 바뀐다. 내가 요청한 값이 거기 그대로 있으면 아직 기다리는 중이다
    if (p && (p.digest === a.digest || (p.requestedBy === status.me && has(p.settings)))) { a.seen = true; return; }
    if (!a.seen) return;   // 요청하기 전에 떠난 상태일 수 있다 — 한 번 보인 뒤에 없어져야 끝난 것이다
    asked.current = null; const applied = !lost && has(status.settings);
    const kept = lost ? '' : adopt(status.settings, base); saved.current = null;   // 화면은 지금 설정으로(적어 둔 칸은 남긴다) — 손상된 동안의 기본값은 받아들이지 않는다
    act.setMsg({ ok: true, warn: !applied, text: [requestEnded(applied, lost), kept].filter(Boolean).join(' ') });
  });
  const set = (patch) => setS((p) => ({ ...p, ...patch }));
  const sub = (k, patch) => setS((p) => ({ ...p, [k]: { ...p[k], ...patch } }));
  const names = (t, sep = /[\s,]+/) => String(t || '').split(sep).map((x) => x.trim()).filter(Boolean);   // Windows 이름은 쉼표로만 나눈다(띄어쓰기가 든 이름을 두 계정으로 쪼개지 않는다 — v3.141)
  const draft = { ...s, waves: numberList(waves), linuxLogin: names(linuxLogin), winLogin: names(winLogin, /[,\n]+/) };
  draftRef.current = draft;
  const live = beforeMySave(saved.current, status.settings, now) ? base : status.settings;   // 지금 서버 값(내 저장보다 앞선 상태 응답은 쓰지 않는다)
  const drift = lost ? '' : driftText(base, draft, live, SETTING_LABEL);
  const save = async () => {
    const settings = settingsToSend(base, draft, live, lost);
    if (!Object.keys(settings).length) { act.setMsg({ ok: true, warn: true, text: '바꾼 칸이 없습니다 — 저장하지 않았습니다.' }); return; }   // 보내지 않으니 OTP 도 쓰지 않는다
    readBack.current = null;
    const said = (x) => `${x.applied === false
      ? ['보호를 약하게 하는 변경이라 저장하지 않았습니다 — 다른 설정 소유자의 승인을 기다립니다(위 요청).', mergedNote(x.merged, cellName), x.droppedPending ? REPLACED_NOTE : ''].filter(Boolean).join(' ')
      : x.soleOwner ? '저장했습니다 — 승인할 다른 설정 소유자가 없어 승인 없이 적용했습니다(감사 로그에 남습니다).'
        : '저장했습니다 — 보호 설정은 더 엄격하게 바꾼 것만 이미 만든 회차에도 곧바로 적용되고, 나머지 회차 설정은 새로 만드는 회차부터 적용됩니다.'}${x.applied !== false && x.droppedPending ? ` 설정이 달라져, 대기 중이던 ${x.droppedPending.requestedBy || '다른 설정 소유자'} 의 승인 요청은 무효가 됐습니다.` : ''}`;
    const r = await act.run('save', () => putJson('/admin/pwrotate/settings', { otp, settings }), said);
    setOtp('');
    if (!r?.ok) return;
    // 대기 중인 요청은 설정이 **실제로 바뀌었을 때만** 무효가 된다(서버 proposeSettings) — 바뀐 것이 없으면 남의 요청을 화면에서 지우지 않는다
    if (r.applied === false) {
      setPending(r.pending || null);
      asked.current = r.pending?.settings ? { digest: r.pending.digest, from: r.settings, next: r.pending.settings } : null;
    } else if (r.droppedPending || (r.settings && changedCells(live, r.settings).length)) { setPending(null); asked.current = null; }
    // 견줄 값은 보낸 값 — 답을 기다리는 사이 더 고친 칸만 남는다. 손상된 채 승인을 기다리면 서버가 준 것은 기본값이다: 받아들이면 손상되기 전의 값이 화면에서 사라지고, 다시 누르면 기본값의 요청으로 덮어쓴다
    const kept = r.settings && !(lost && r.applied === false) ? adopt(r.settings, draft) : '';
    if (kept || r.applied === false) act.setMsg({ ok: true, warn: r.applied === false, text: `${said(r)}${kept ? ` ${kept}` : ''}` });
    reread?.();
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>승인 · 단계</b>
          <C label="전체 단계는 2인 승인" checked={s.twoPerson} onChange={(v) => set({ twoPerson: v })} hint="켜면 마지막(전체) 단계는 요청한 사람이 아닌 다른 설정 소유자가 승인해야 시작합니다. 한 사람의 실수 · 탈취된 세션 하나로 전체가 바뀌지 않게 합니다." />
          {!s.twoPerson ? <Note tone="amber">2인 승인을 끄면 한 사람이 전체 서버의 비밀번호를 바꿀 수 있습니다.</Note> : null}
          <label className="muted" style={fieldStyle}>단계 누적 비율(%, 쉼표로 구분 · 마지막은 100)
            <input className="input" value={waves} onChange={(e) => setWaves(e.target.value)} placeholder="5, 25, 100" style={{ width: 200, maxWidth: '100%', minWidth: 0 }} /></label>
          <Note>시험 변경(회차마다 지정한 대수)이 끝난 뒤 이 비율대로 넓혀 갑니다.</Note>
          <div style={rowStyle}>
            <N label="묶음 크기" value={s.batchSize} onChange={(v) => set({ batchSize: v })} range={L.batchSize} unit="대" />
            <N label="동시 실행" value={s.concurrency} onChange={(v) => set({ concurrency: v })} range={L.concurrency} unit="대" />
          </div>
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>시도 상한(계정 잠금 방지)</b>
          <div style={rowStyle}>
            <N label="계정당 시도" value={s.perAccountTries} onChange={(v) => set({ perAccountTries: v })} range={L.perAccountTries} unit="번" />
            <N label="서버당 시도" value={s.perTargetTries} onChange={(v) => set({ perTargetTries: v })} range={L.perTargetTries} unit="번" />
            <N label="세는 시간 창" value={s.tryWindowMin} onChange={(v) => set({ tryWindowMin: v })} range={L.tryWindowMin} unit="분" />
          </div>
          <Note>서버의 잠금 정책(예: 5번 틀리면 잠금)보다 낮게 두세요. 한 번 거부된 값은 그 서버 · 계정에 다시 넣지 않고, 실패한 서버를 자동으로 다시 시도하지 않습니다. admin 으로 들어가 su 로 root 값을 넣는 서버는 root 에 대한 시도가 계정당 상한의 두 배까지 될 수 있습니다(직접 로그인 시도와 su 시도를 따로 셉니다).</Note>
          <b>차단기</b>
          <div style={rowStyle}>
            <N label="연속 실패" value={s.breaker?.consecutive} onChange={(v) => sub('breaker', { consecutive: v })} range={BR.consecutive} unit="대" />
            <N label="같은 사유" value={s.breaker?.sameReason} onChange={(v) => sub('breaker', { sameReason: v })} range={BR.sameReason} unit="대" />
            <N label="실패율" value={s.breaker?.failPct} onChange={(v) => sub('breaker', { failPct: v })} range={BR.failPct} unit="%" />
            <N label="실패율 최소 표본" value={s.breaker?.minSample} onChange={(v) => sub('breaker', { minSample: v })} range={BR.minSample} unit="대" />
          </div>
          <Note>어느 하나에 닿으면 그 단계를 멈추고 사람이 볼 때까지 새 묶음을 보내지 않습니다.</Note>
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>동작</b>
          <C label="검증 실패 시 이전 값으로 되돌리기" checked={s.revert} onChange={(v) => set({ revert: v })} hint="바꾼 직후 새 값으로 로그인되지 않으면, 아직 열려 있는 세션에서 이전 값으로 되돌리고 ‘확인 필요’ 로 남깁니다." />
          <C label="포탈에 저장된 수집 계정 값도 함께 갱신" checked={s.credSync} onChange={(v) => set({ credSync: v })} hint={<>검증이 끝난 계정만, 같은 계정 이름으로 저장된 값을 새 값으로 바꿉니다 — GPU 게스트 설정(그 VM 전용 항목) · 서버 등록부(그 서버만의 비밀번호) · iDRAC 등록부 · 법인 엣지가 가진 같은 항목.<br />여러 서버가 함께 쓰는 공통 계정은, 단일 비밀번호 방식이고 그 계정을 쓰는 서버가 모두 같은 새 값으로 확인됐을 때만 회차를 닫을 때 바꿉니다.<br />바꾸지 않는 곳: 물리 GPU 서버 · 네트워크 연속 모니터링 · 에이전트 배포 대상 · 통합 계정 관리(원격 명령) · 중계 토폴로지 · 포탈 밖(백업 · 스크립트). 바꾼 계정을 거기에 저장해 두었으면 직접 고치세요.</>} />
          <label className="muted" style={fieldStyle}>Windows 변경 방식
            <Select sort={false} className="input" value={s.winMode} onChange={(e) => set({ winMode: e.target.value })} style={{ maxWidth: '100%' }}>
              <option value="change">변경(이전 값을 넣어 바꿈 — 암호화 파일 · 저장 자격증명 보존)</option>
              <option value="reset">재설정(관리자 권한으로 덮어씀 — 그 계정의 암호화 파일을 잃을 수 있음)</option>
            </Select></label>
          <N label="물리 Windows 서버 WinRM 포트" value={s.winrmPort} onChange={(v) => set({ winrmPort: v })} range={L.winrmPort} unit="HTTPS · NTLM" />
          <N label="자동 재검증(바꾼 뒤)" value={s.reverifyHours} onChange={(v) => set({ reverifyHours: v })} range={RH} unit="시간 뒤(0 = 안 함)" />
          <N label="열람한 값 가리기" value={s.revealSeconds} onChange={(v) => set({ revealSeconds: v })} range={L.revealSeconds} unit="초 뒤" />
          <N label="난수 비밀번호를 ‘오래됨’ 으로 보는 날수(정책 준수 탭)" value={s.policyMaxAgeDays} onChange={(v) => set({ policyMaxAgeDays: v })} range={L.policyMaxAgeDays} unit="일(0 = 보지 않음 · 표시만)" />
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>새 값 기준</b>
          <div style={rowStyle}>
            <N label="최소 길이" value={s.complexity?.minLen} onChange={(v) => sub('complexity', { minLen: v })} range={L.minLen} unit="자" />
            {[['upper', '대문자'], ['lower', '소문자'], ['digit', '숫자'], ['special', '특수문자']].map(([k, label]) => <C key={k} label={label} checked={s.complexity?.[k]} onChange={(v) => sub('complexity', { [k]: v })} />)}
          </div>
          <b>기본 로그인 계정</b>
          <label className="muted" style={fieldStyle}>Linux(순서대로 시도)<input className="input" value={linuxLogin} onChange={(e) => setLinuxLogin(e.target.value)} style={{ minWidth: 0 }} /></label>
          <label className="muted" style={fieldStyle}>Windows<input className="input" value={winLogin} onChange={(e) => setWinLogin(e.target.value)} style={{ minWidth: 0 }} /></label>
        </div>
        {/* 허용 시간 창(시안 ⑩) — 격자 **전체 폭**: 법인별 시간대 표의 다섯 열(법인 · 시간대 · 지금 현지 시각 · 지금 창 · 삭제)이 1440 에서 가로 스크롤 없이 보이게(좁은 칸에서는 삭제 열이 잘려 보이지 않았다) */}
        <div data-pw-window="" style={{ ...boxStyle, gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <b style={{ fontSize: 15 }}>허용 시간 창</b>
          <C label={<b>정한 시간에만 변경을 보낸다</b>} checked={s.window?.enabled} onChange={(v) => sub('window', { enabled: v })} hint="창 밖인 법인의 서버에는 변경을 보내지 않습니다. 도는 중에 창이 닫히면 남은 서버는 그 단계에서 빠집니다. 자동으로 이어지지 않습니다 — 창이 열린 뒤 사람이 다시 시작하세요(사전 점검 · 검증은 창과 무관)." />
          <div style={{ ...rowStyle, gap: 10, alignItems: 'flex-end' }}>
            <label className="muted" style={{ ...fieldStyle, flex: '0 1 110px' }}>시작<input className="input" value={s.window?.start || ''} onChange={(e) => sub('window', { start: e.target.value })} placeholder="22:00" style={{ ...mono, minWidth: 0 }} /></label>
            <label className="muted" style={{ ...fieldStyle, flex: '0 1 110px' }}>끝<input className="input" value={s.window?.end || ''} onChange={(e) => sub('window', { end: e.target.value })} placeholder="06:00" style={{ ...mono, minWidth: 0 }} /></label>
            <label className="muted" style={{ ...fieldStyle, flex: '1 1 180px' }}>기본 시간대<input className="input" value={s.window?.tz || ''} onChange={(e) => sub('window', { tz: e.target.value })} placeholder="Asia/Seoul" style={{ ...mono, minWidth: 0 }} /></label>
          </div>
          <div style={rowStyle}><span className="muted">기본 시간대의 지금 시각</span><span style={mono}>{tzClock(s.window?.tz || '', now) || '—'}</span><TzWindow tz={s.window?.tz || ''} win={s.window} now={now} brief /></div>
          <TzByCorp win={s.window} vcs={vcs} vcErr={vcErr} onRetry={() => { setVcErr(''); setVcTick((n) => n + 1); }} max={L.tzByCorp ?? null} now={now} onChange={(m) => sub('window', { tzByCorp: m })} />
          {status.settings.window?.enabled ? <Note tone="amber">허용 시간 창을 쓰는 중에 시간대(기본 · 법인별 — 추가 · 수정 · 삭제)를 바꾸면 보호를 약하게 하는 변경으로 봅니다{status.weakenText?.['window-moved'] ? `: ${status.weakenText['window-moved']}` : ''}. {status.settingsApprovers === 0 ? '지금은 승인할 다른 설정 소유자가 없어 바로 적용됩니다(감사 로그에 남습니다).' : '다른 설정 소유자가 승인해야 적용됩니다.'}</Note> : null}
        </div>
      </div>
      {pend ? (
        <div style={{ ...boxStyle, borderColor: 'var(--amber)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <b>승인을 기다리는 설정 변경</b>
          <div style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>요청: {pend.requestedBy || '—'} · {fmtTs(pend.expiresAt)} 까지 유효</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5 }}>{(pend.weak || []).map((w) => <li key={w.code}>{w.text}</li>)}</ul>
          {(pend.changes || []).length ? (
            <div style={{ fontSize: 12.5, minWidth: 0 }}>
              <div className="muted" style={{ marginBottom: 4 }}>바뀌는 값 전부(약화가 아닌 칸도 함께 적용됩니다)</div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {pend.changes.map((c) => <li key={c.key} style={{ overflowWrap: 'anywhere' }}><b>{cellName(c.key)}</b>: {settingText(c.key, c.before)} → {settingText(c.key, c.after)}</li>)}
              </ul>
            </div>
          ) : null}
          {lostPendText(pend) ? <Note tone="amber">{lostPendText(pend)}</Note> : null}
          {shown.current.changed && pend.requestedBy !== status.me ? <Note tone="amber">이 화면을 연 뒤 요청이 달라졌습니다 — 바뀌는 값을 처음부터 다시 확인하세요.</Note> : null}
          <Note>요청한 사람이 아닌 다른 설정 소유자가 자기 OTP 로 승인해야 적용됩니다. 승인 전에 설정이 달라지면 요청은 무효가 됩니다. OTP 는 아래 칸에 넣으세요.</Note>
          <div style={rowStyle}>
            <button type="button" className="login-btn" disabled={!!act.busy || pend.requestedBy === status.me || !ready} title={pend.requestedBy === status.me ? '요청한 사람은 승인할 수 없습니다' : ready ? '' : OTP_NEED} onClick={approve} style={{ minHeight: 34, width: 'auto', padding: '0 14px' }}>승인하고 적용</button>
            <button type="button" className="btn" disabled={!!act.busy || !ready} title={ready ? undefined : OTP_NEED} onClick={cancelPending}>요청 취소</button>
          </div>
        </div>
      ) : null}
      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || unreadable || !ready} title={unreadable ? '설정 파일을 읽지 못한 상태에서는 저장하지 않습니다' : ready ? '' : OTP_NEED} onClick={save} style={{ minHeight: 38, width: 'auto', padding: '0 18px' }}>설정 저장</button>
        </div>
        {/* 저장하지 않았거나 취소할 것이 없었던 결과는 성공(초록)이 아니라 주의(주황)다(v3.141 2차 — 메인 ⑨) */}
        {act.msg ? <div {...SEEN}>{act.msg.warn ? <div role="status" style={WARN_LINE}>{act.msg.text}</div> : <ActMsg msg={act.msg} />}</div> : null}
        {drift ? <Note tone="amber">{drift}</Note> : null}
        {lost ? <Note tone="amber">{lostText(changedCells(base, status.settings).length > 0)}</Note> : null}
        <Note>보호를 약하게 하는 변경(2인 승인 끄기 · 단계 줄이기 · 시도 상한 올리기 · 차단기 완화 · 허용 시간 창 끄기 · 넓히기 · 옮기기 · 되돌리기 끄기 · 재검증 끄기 · Windows 재설정 방식 · 새 값 기준 낮추기)은 다른 설정 소유자가 승인해야 적용됩니다{status.settingsApprovers === 0 ? ' — 지금은 승인할 다른 설정 소유자가 없어 바로 적용됩니다' : ''}.</Note>
        {/* v3.141(C3 · C4) — 서버는 보호 칸에서 '회차를 만들 때 값' 과 '지금 설정' 가운데 더 엄격한 쪽을 쓴다(`settings.js guardSettings` — 칸의 목록은 시험이 대조한다). 재검증은 단계를 시작할 때 예약한다 */}
        <Note>2인 승인 · 허용 시간 창 · 차단기 · 시도 상한 · 시도 창 · 되돌리기 · Windows 변경 방식은 <b>더 엄격하게 바꾼 것만</b> 이미 만든 회차에도 곧바로 적용되고, 느슨하게 바꾼 것은 새로 만드는 회차부터 적용됩니다. 자동 재검증은 켜거나 앞당긴 것만 이미 만든 회차에 적용되고, 이미 예약된 재검증 시각은 옮기지 않습니다. 단계 비율 · 묶음 크기 · 새 값 기준은 회차를 만들 때의 값입니다.</Note>
        <Note>{lost ? '' : '바꾼 칸만 저장합니다. '}범위를 벗어난 값이나 빈 칸이 있으면 저장하지 않고 어느 칸인지 알려 줍니다. 저장하면 바뀐 칸의 이름이 감사 로그에 남습니다.</Note>
      </div>
    </div>
  );
}
