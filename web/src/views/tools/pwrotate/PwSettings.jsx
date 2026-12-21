/** 설정 — 2인 승인 · 단계 비율 · 시도 상한(잠금 방지) · 허용 시간 창 · 차단기 · 복잡도 · 기본 계정(v3.92). 저장은 본인 OTP. */
import React, { useEffect, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { postJson, putJson } from '../../../api.js';
import { fmtTs } from './pwText.js';
import { ActMsg, Note, OtpField, boxStyle, fieldStyle, rowStyle, useAct } from './pwCommon.jsx';

const numField = { width: 90 };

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

// 승인 상자의 칸 이름(서버 settingsDiff 의 key). 모르는 key 는 그대로 보인다(지어내지 않는다).
const SETTING_LABEL = {
  twoPerson: '전체 단계 2인 승인', waves: '단계별 누적 비율(%)', batchSize: '묶음 크기', concurrency: '동시 실행', perAccountTries: '계정당 시도 상한', perTargetTries: '서버당 시도 상한',
  tryWindowMin: '시도를 세는 시간 창(분)', winMode: 'Windows 변경 방식', revert: '검증 실패 때 되돌리기', credSync: '포탈 저장 계정 갱신', reverifyHours: '재검증까지 시간',
  'window.enabled': '허용 시간 창 사용', 'window.start': '허용 창 시작', 'window.end': '허용 창 끝', 'window.tz': '기본 시간대', 'window.tzByCorp': '법인별 시간대',
  'breaker.consecutive': '차단기 · 연속 실패', 'breaker.sameReason': '차단기 · 같은 사유', 'breaker.minSample': '차단기 · 최소 표본', 'breaker.failPct': '차단기 · 실패율(%)',
  'complexity.minLen': '새 값 최소 길이', 'complexity.upper': '새 값 · 대문자', 'complexity.lower': '새 값 · 소문자', 'complexity.digit': '새 값 · 숫자', 'complexity.special': '새 값 · 특수문자',
  linuxLogin: 'Linux 로그인 계정', winLogin: 'Windows 로그인 계정', revealSeconds: '열람 표시 시간(초)', winrmPort: 'WinRM 포트',
};

export default function PwSettings({ status }) {
  const L = status.limits;
  // 차단기 · 재검증 범위 — 서버가 limits 로 주면 그 값(아직 주지 않는 판에서는 서버 정규화와 같은 값으로 대신한다)
  const BR = { consecutive: [2, 20], sameReason: [2, 50], failPct: [5, 90], minSample: [5, 200], ...(L.breaker || {}) };
  const RH = L.reverifyHours || [0, 168];
  const [s, setS] = useState(() => JSON.parse(JSON.stringify(status.settings)));
  const [waves, setWaves] = useState((status.settings.waves || []).join(', '));
  const [linuxLogin, setLinuxLogin] = useState((status.settings.linuxLogin || []).join(', '));
  const [winLogin, setWinLogin] = useState((status.settings.winLogin || []).join(', '));
  const [otp, setOtp] = useState('');
  const act = useAct();
  // 약화하는 변경은 다른 설정 소유자가 승인해야 적용된다 — 대기 중인 요청(상태 응답 · 방금 한 저장의 응답 가운데 최신)
  const [pending, setPending] = useState(undefined);
  const pend = pending !== undefined ? pending : status.settingsPending || null;
  useEffect(() => { setPending(undefined); }, [status.settingsPending?.digest]);
  const approve = async () => {
    const r = await act.run('approve', () => postJson('/admin/pwrotate/settings/approve', { otp, digest: pend.digest }), '승인했습니다 — 설정을 적용했습니다.');
    setOtp('');
    if (r?.ok) { setPending(null); if (r.settings) { setS(JSON.parse(JSON.stringify(r.settings))); setWaves(r.settings.waves.join(', ')); setLinuxLogin(r.settings.linuxLogin.join(', ')); setWinLogin(r.settings.winLogin.join(', ')); } }
  };
  const cancelPending = async () => { const r = await act.run('cancel', () => postJson('/admin/pwrotate/settings/approval-cancel', { otp }), '요청을 취소했습니다.'); setOtp(''); if (r?.ok) setPending(null); };
  const set = (patch) => setS((p) => ({ ...p, ...patch }));
  const sub = (k, patch) => setS((p) => ({ ...p, [k]: { ...p[k], ...patch } }));
  const names = (t) => String(t || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
  const save = async () => {
    const settings = { ...s, waves: String(waves).split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n)), linuxLogin: names(linuxLogin), winLogin: names(winLogin) };
    const r = await act.run('save', () => putJson('/admin/pwrotate/settings', { otp, settings }), (x) => (x.applied === false
      ? '보호를 약하게 하는 변경이라 저장하지 않았습니다 — 다른 설정 소유자의 승인을 기다립니다(아래 요청).'
      : x.soleOwner ? '저장했습니다 — 승인할 다른 설정 소유자가 없어 승인 없이 적용했습니다(감사 로그에 남습니다).'
        : '저장했습니다 — 이미 만든 회차는 만들 때의 설정으로 계속 돕니다.'));
    setOtp('');
    if (r?.ok) setPending(r.applied === false ? r.pending || null : null);
    if (r?.ok && r.settings) { setS(JSON.parse(JSON.stringify(r.settings))); setWaves(r.settings.waves.join(', ')); setLinuxLogin(r.settings.linuxLogin.join(', ')); setWinLogin(r.settings.winLogin.join(', ')); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>승인 · 단계</b>
          <C label="전체 단계는 2인 승인" checked={s.twoPerson} onChange={(v) => set({ twoPerson: v })} hint="켜면 마지막(전체) 단계는 요청한 사람이 아닌 다른 설정 소유자가 승인해야 시작합니다. 한 사람의 실수 · 탈취된 세션 하나로 전체가 바뀌지 않게 합니다." />
          {!s.twoPerson ? <Note tone="amber">2인 승인을 끄면 한 사람이 전체 서버의 비밀번호를 바꿀 수 있습니다.</Note> : null}
          <label className="muted" style={fieldStyle}>단계 누적 비율(%, 쉼표로 구분 · 마지막은 100)
            <input className="input" value={waves} onChange={(e) => setWaves(e.target.value)} placeholder="5, 25, 100" style={{ width: 200, maxWidth: '100%' }} /></label>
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
          <C label="포탈에 저장된 수집 계정 값도 함께 갱신" checked={s.credSync} onChange={(v) => set({ credSync: v })} hint="GPU 게스트 · 베어메탈 점검 · iDRAC 등록부에 같은 계정이 저장돼 있으면, 검증이 끝난 뒤 그 값도 새 값으로 바꿉니다(수집이 인증 실패로 멈추지 않게)." />
          <label className="muted" style={fieldStyle}>Windows 변경 방식
            <Select sort={false} className="input" value={s.winMode} onChange={(e) => set({ winMode: e.target.value })} style={{ maxWidth: '100%' }}>
              <option value="change">변경(이전 값을 넣어 바꿈 — 암호화 파일 · 저장 자격증명 보존)</option>
              <option value="reset">재설정(관리자 권한으로 덮어씀 — 그 계정의 암호화 파일을 잃을 수 있음)</option>
            </Select></label>
          <N label="물리 Windows 서버 WinRM 포트" value={s.winrmPort} onChange={(v) => set({ winrmPort: v })} range={L.winrmPort} unit="HTTPS · NTLM" />
          <N label="자동 재검증(바꾼 뒤)" value={s.reverifyHours} onChange={(v) => set({ reverifyHours: v })} range={RH} unit="시간 뒤(0 = 안 함)" />
          <N label="열람한 값 가리기" value={s.revealSeconds} onChange={(v) => set({ revealSeconds: v })} range={L.revealSeconds} unit="초 뒤" />
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>허용 시간 창</b>
          <C label="정한 시간에만 변경을 보낸다" checked={s.window?.enabled} onChange={(v) => sub('window', { enabled: v })} hint="창 밖에서는 새 묶음을 보내지 않고 기다립니다(사전 점검 · 검증은 창과 무관)." />
          <div style={rowStyle}>
            <label className="muted" style={fieldStyle}>시작<input className="input" value={s.window?.start || ''} onChange={(e) => sub('window', { start: e.target.value })} placeholder="22:00" style={numField} /></label>
            <label className="muted" style={fieldStyle}>끝<input className="input" value={s.window?.end || ''} onChange={(e) => sub('window', { end: e.target.value })} placeholder="06:00" style={numField} /></label>
            <label className="muted" style={{ ...fieldStyle, flex: '1 1 160px' }}>기본 시간대<input className="input" value={s.window?.tz || ''} onChange={(e) => sub('window', { tz: e.target.value })} placeholder="Asia/Seoul" style={{ minWidth: 0 }} /></label>
          </div>
          <Note>법인마다 현지 시각이 다릅니다 — 법인별 시간대를 따로 정하지 않은 법인은 기본 시간대로 계산합니다.</Note>
          <b>새 값 기준</b>
          <div style={rowStyle}>
            <N label="최소 길이" value={s.complexity?.minLen} onChange={(v) => sub('complexity', { minLen: v })} range={L.minLen} unit="자" />
            {[['upper', '대문자'], ['lower', '소문자'], ['digit', '숫자'], ['special', '특수문자']].map(([k, label]) => <C key={k} label={label} checked={s.complexity?.[k]} onChange={(v) => sub('complexity', { [k]: v })} />)}
          </div>
          <b>기본 로그인 계정</b>
          <label className="muted" style={fieldStyle}>Linux(순서대로 시도)<input className="input" value={linuxLogin} onChange={(e) => setLinuxLogin(e.target.value)} style={{ minWidth: 0 }} /></label>
          <label className="muted" style={fieldStyle}>Windows<input className="input" value={winLogin} onChange={(e) => setWinLogin(e.target.value)} style={{ minWidth: 0 }} /></label>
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
                {pend.changes.map((c) => <li key={c.key} style={{ overflowWrap: 'anywhere' }}><b>{SETTING_LABEL[c.key] || (c.key.startsWith('window.tzByCorp.') ? `법인 시간대 · ${c.key.slice(16)}` : c.key)}</b>: {c.before} → {c.after}</li>)}
              </ul>
            </div>
          ) : null}
          <Note>요청한 사람이 아닌 다른 설정 소유자가 자기 OTP 로 승인해야 적용됩니다. 승인 전에 설정이 달라지면 요청은 무효가 됩니다. OTP 는 아래 칸에 넣으세요.</Note>
          <div style={rowStyle}>
            <button type="button" className="login-btn" disabled={!!act.busy || pend.requestedBy === status.me} title={pend.requestedBy === status.me ? '요청한 사람은 승인할 수 없습니다' : ''} onClick={approve} style={{ minHeight: 34, width: 'auto', padding: '0 14px' }}>승인하고 적용</button>
            <button type="button" className="btn" disabled={!!act.busy} onClick={cancelPending}>요청 취소</button>
          </div>
        </div>
      ) : null}
      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || !!status.settingsError} title={status.settingsError ? '설정 파일을 읽지 못한 상태에서는 저장하지 않습니다' : ''} onClick={save} style={{ minHeight: 38, width: 'auto', padding: '0 18px' }}>설정 저장</button>
        </div>
        <ActMsg msg={act.msg} />
        <Note>보호를 약하게 하는 변경(2인 승인 끄기 · 단계 줄이기 · 시도 상한 올리기 · 차단기 완화 · 허용 시간 창 끄기 · 넓히기 · 옮기기 · 되돌리기 끄기 · 재검증 끄기 · Windows 재설정 방식 · 새 값 기준 낮추기)은 다른 설정 소유자가 승인해야 적용됩니다{status.settingsApprovers === 0 ? ' — 지금은 승인할 다른 설정 소유자가 없어 바로 적용됩니다' : ''}.</Note>
        <Note>범위를 벗어난 값은 서버가 허용 범위로 맞춰 저장합니다. 저장하면 무엇이 바뀌었는지(2인 승인 · 시도 상한 · 단계)가 감사 로그에 남습니다.</Note>
      </div>
    </div>
  );
}
