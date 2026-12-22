/** 서버 관리자 비밀번호 일괄 변경 — 탭들이 함께 쓰는 작은 조각(v3.92). */
import React, { useCallback, useRef, useState } from 'react';
import { Modal } from '../../../components/Modal.jsx';
import { stateTone } from './pwText.js';

export const boxStyle = { border: '1px solid var(--border)', borderRadius: 10, padding: 14, background: 'var(--panel)', minWidth: 0 };
export const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 };
export const fieldStyle = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, minWidth: 0 };

export function Badge({ tone = 'gray', children, title }) {
  return <span className={`badge ${tone}`} title={title} style={{ whiteSpace: 'nowrap' }}>{children}</span>;
}
export function StateBadge({ state, labels = {}, title }) {
  return <Badge tone={stateTone(state)} title={title}>{labels[state] || state || '—'}</Badge>;
}

/** OTP 입력 — 상태를 바꾸는 동작과 값 열람마다 본인 OTP 를 다시 받는다(1회용이라 동작마다 새 코드). */
export function OtpField({ value, onChange, authEnabled = true, label = 'OTP 코드' }) {
  if (!authEnabled) return <span className="muted" style={{ fontSize: 12 }}>인증이 꺼진 포탈(데모)이라 OTP 를 묻지 않습니다.</span>;
  return (
    <label className="muted" style={{ ...fieldStyle, flex: '0 0 auto' }}>{label}
      <input className="input" inputMode="numeric" autoComplete="one-time-code" value={value} placeholder="6자리"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 8))} style={{ width: 120 }} />
    </label>
  );
}

/** 동작 하나의 진행 · 결과 문구. run(fn) 은 겹쳐 누르기를 막고, 늦게 온 이전 응답은 버린다. */
export function useAct() {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const seq = useRef(0);
  const run = useCallback(async (name, fn, okText) => {
    if (seq.current && busy) return null;
    const my = ++seq.current;
    setBusy(name); setMsg(null);
    try {
      const r = await fn();
      if (my !== seq.current) return null;
      if (r && r.ok === false) { setMsg({ ok: false, text: r.reason || '처리하지 못했습니다' }); return r; }
      setMsg({ ok: true, text: typeof okText === 'function' ? okText(r) : (okText || '완료했습니다') });
      return r;
    } catch (e) {
      if (my === seq.current) setMsg({ ok: false, text: e?.message || '처리하지 못했습니다' });
      return e?.body && typeof e.body === 'object' ? { ...e.body, ok: false } : null;
    } finally { if (my === seq.current) setBusy(''); }
  }, [busy]);
  return { busy, msg, setMsg, run };
}
export function ActMsg({ msg }) {
  if (!msg) return null;
  return <div role="status" style={{ fontSize: 12.5, color: msg.ok ? 'var(--green)' : 'var(--red)', overflowWrap: 'anywhere' }}>{msg.text}</div>;
}

/**
 * 갱신 실패 줄 — 처음 읽기는 됐는데 새로고침 · 폴링이 실패했을 때, 남아 있는 옛 표 위에 보인다(v3.116 점검 D5 · D6 재현: 오류가 어디에도 안 보이고 옛 값이 지금 값처럼 남았다).
 *   데이터가 없을 때의 오류는 각 화면이 ErrorBox 로 따로 보인다 — 이것은 '데이터는 있는데 낡았다' 만 말한다.
 */
export function StaleNote({ error }) {
  if (!error) return null;
  return <div role="alert" data-pw-stale="" className="error-box" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>갱신 실패 — 마지막으로 읽은 값입니다(지금 상태와 다를 수 있습니다). {String(error)}</div>;
}

export function Kpi({ label, value, tone, meta, onClick, on }) {
  const color = tone === 'green' ? 'var(--green)' : tone === 'red' ? 'var(--red)' : tone === 'amber' ? 'var(--amber)' : tone === 'blue' ? 'var(--accent)' : 'var(--text)';
  return (
    <div className={`card kpi${onClick ? ' kpi-click' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter') onClick(); } : undefined}
      style={{ minWidth: 0, padding: '10px 12px', borderColor: on ? 'var(--accent)' : undefined }}>
      <div className="label">{label}</div>
      <div className="value" style={{ fontSize: 22, color }}>{value}</div>
      {meta ? <div className="meta">{meta}</div> : null}
    </div>
  );
}

/** 비밀 입력 칸 — 화면에 값을 남기지 않게 password 형식 · 자동완성 끔. */
export function SecretInput({ value, onChange, placeholder = '', width = 260, ariaLabel }) {
  return <input className="input" type="password" autoComplete="new-password" spellCheck={false} aria-label={ariaLabel} value={value} placeholder={placeholder}
    onChange={(e) => onChange(e.target.value)} style={{ width, maxWidth: '100%', minWidth: 0 }} />;
}

export function Note({ children, tone }) {
  return <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, color: tone === 'amber' ? 'var(--amber)' : tone === 'red' ? 'var(--red)' : undefined, overflowWrap: 'anywhere' }}>{children}</div>;
}

/**
 * 확인 창(v3.118 — 공용 `Modal` 위에 얹은 것. `window.confirm` 을 쓰지 않는다): 본문(무엇이 일어나는지 · 수)을 보인 뒤 **한 번 더 눌러야** 실행한다.
 *   `ready` 가 거짓이면 실행 버튼이 잠긴다(읽는 중 · 읽기 실패 · 확인 체크 전). 닫기 · 배경 · ESC 는 아무것도 하지 않고 닫는다.
 */
export function ConfirmModal({ title, onClose, onConfirm, confirmLabel = '실행', ready = true, busy = false, danger = false, msg = null, children }) {
  return (
    <Modal title={title} onClose={onClose} width={520}>
      <div data-pw-confirm="" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        {children}
        <ActMsg msg={msg} />
        <div style={{ ...rowStyle, justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>그만두기</button>
          <button type="button" className="btn" disabled={!ready || busy} onClick={onConfirm} style={danger ? { borderColor: 'var(--red)', color: 'var(--red)' } : undefined}>{confirmLabel}</button>
        </div>
      </div>
    </Modal>
  );
}

/** 같은 서버의 다른 통로 대상(v3.118 — 서버가 `twin: { key, name }` 을 줄 때만. 없으면 아무것도 그리지 않는다). */
export function TwinNote({ twin }) {
  if (!twin || typeof twin !== 'object' || !twin.key) return null;
  return <div className="muted" data-pw-twin="" title="같은 서버가 다른 통로(VM 게스트 작업 · 서버 등록부의 SSH/WinRM)로도 대상에 있습니다 — 둘 다 변경을 시도하고, 한쪽에서 이미 바뀐 계정은 다시 바꾸지 않고 메모를 남깁니다." style={{ fontSize: 11, overflowWrap: 'anywhere' }}>같은 서버: {twin.name || twin.key}</div>;
}
