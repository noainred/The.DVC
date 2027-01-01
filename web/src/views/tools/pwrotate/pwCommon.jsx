/** 서버 관리자 비밀번호 일괄 변경 — 탭들이 함께 쓰는 작은 조각(v3.92). */
import React, { useCallback, useRef, useState } from 'react';
import { Modal } from '../../../components/Modal.jsx';
import { ErrorBox } from '../../../components/ui.jsx';
import { stateTone } from './pwText.js';
import { pollFailText } from './pwTabsText.js';

export const boxStyle = { border: '1px solid var(--border)', borderRadius: 10, padding: 14, background: 'var(--panel)', minWidth: 0 };
export const rowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', minWidth: 0 };
export const fieldStyle = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, minWidth: 0 };

export function Badge({ tone = 'gray', children, title }) {
  return <span className={`badge ${tone}`} title={title} style={{ whiteSpace: 'nowrap' }}>{children}</span>;
}
export function StateBadge({ state, labels = {}, title }) {
  return <Badge tone={stateTone(state)} title={title}>{labels[state] || state || '—'}</Badge>;
}

/**
 * OTP 입력 — 상태를 바꾸는 동작과 값 열람마다 본인 OTP 를 다시 받는다(1회용이라 동작마다 새 코드).
 *   칸 너비에는 `minWidth: 0` 을 함께 준다(v3.118 3차 D2 — 전역 `.input{min-width:220px}` 가 width 를 이겨 확인 창의 `OTP · 돌아가기 · 실행` 이 두 줄로 내려갔다).
 */
export function OtpField({ value, onChange, authEnabled = true, label = 'OTP 코드' }) {
  if (!authEnabled) return <span className="muted" style={{ fontSize: 12 }}>인증이 꺼진 포탈이라 OTP 를 묻지 않습니다.</span>;
  return (
    <label className="muted" style={{ ...fieldStyle, flex: '0 0 auto', maxWidth: '100%' }}>{label}
      <input className="input" inputMode="numeric" autoComplete="one-time-code" value={value} placeholder="6자리"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 8))} style={{ width: 120, minWidth: 0 }} />
    </label>
  );
}

/**
 * OTP 칸이 보낼 수 있는 꼴인가 — 서버(`auth/totp.js verifyToken` — 6자리)와 같은 규칙 하나. 인증이 꺼진 포탈(데모)은 OTP 를 묻지 않으므로 늘 참이다.
 *   이 판정이 거짓이면 **OTP 가 필요한 단추를 잠근다**(v3.141 F-18 재현: 칸을 비운 채 누르면 요청이 그대로 가서 OTP 실패로 셌다 — 다섯 번이면 계정의 OTP 가 잠겨 급한 변경을 못 한다).
 *   멈춤 · 승인 요청 취소처럼 OTP 없이 받는 단추는 잠그지 않는다. 잠근 까닭은 `title` 에 `OTP_NEED` 로 적는다.
 */
export const OTP_NEED = '본인 OTP 6자리를 먼저 넣으세요';
export function otpReady(otp, authEnabled = true) {
  return !authEnabled || /^\d{6}$/.test(String(otp ?? ''));
}

/**
 * 답을 받지 못한 요청 — 연결 끊김 · 시한 초과(HTTP 상태가 없는 오류)는 '실패' 가 아니라 '모름' 이다(v3.141 F-23 재현: 'Failed to fetch' 가 그대로 보여, 이미 시작된 변경을 다시 누르게 했다).
 *   서버가 사유를 담아 거절한 것(HttpError) · 세션 만료의 한글 문구는 그대로 보인다. 본문이 오다 끊긴 답은 `postJson` 이 빈 객체로 돌려준다 — 그것도 모름이다(성공이라고 하지 않는다).
 */
export const NO_ANSWER = '포탈에 연결하지 못했습니다 — 요청이 처리됐는지 알 수 없습니다. 화면을 새로 읽어 확인한 뒤 다시 누르세요.';
const lostAnswer = (e) => !e?.status && (e instanceof TypeError || e?.name === 'TimeoutError' || e?.name === 'AbortError');
const emptyAnswer = (r) => !!r && Object.prototype.toString.call(r) === '[object Object]' && !Object.keys(r).length;

/** 동작 하나의 진행 · 결과 문구. run(fn) 은 겹쳐 누르기를 막고, 늦게 온 이전 응답은 버린다. */
export function useAct() {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const seq = useRef(0);
  const run = useCallback(async (name, fn, okText) => {
    if (seq.current && busy) return null;
    const my = ++seq.current;
    setBusy(name); setMsg(null);
    let answered = false;
    try {
      const r = await fn();
      answered = true;
      if (my !== seq.current) return null;
      if (emptyAnswer(r)) { setMsg({ ok: false, text: NO_ANSWER }); return { ok: false }; }
      if (r && r.ok === false) { setMsg({ ok: false, text: r.reason || '처리하지 못했습니다' }); return r; }
      setMsg({ ok: true, text: typeof okText === 'function' ? okText(r) : (okText || '완료했습니다') });
      return r;
    } catch (e) {
      if (my === seq.current) setMsg({ ok: false, text: !answered && lostAnswer(e) ? NO_ANSWER : (e?.message || '처리하지 못했습니다') });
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
 *   데이터가 없을 때의 오류는 각 화면이 ErrorBox 로 따로 보인다 — 이것은 '데이터는 있는데 낡았다' 만 말한다. 연결 끊김 · 시한 초과의 영문 글은 여기서 한글로 옮긴다(탭들은 받은 오류를 그대로 넘긴다).
 */
export function StaleNote({ error }) {
  if (!error) return null;
  return <div role="alert" data-pw-stale="" className="error-box" style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>갱신 실패 — 마지막으로 읽은 값입니다(지금 상태와 다를 수 있습니다). {pollFailText(String(error))}</div>;
}

/**
 * 첫 읽기가 실패했을 때 — 오류 상자와 ‘다시 읽기’(v3.141 2차 E-4 재현: 503 한 번에 여섯 탭이 오류 상자만 남아, 서버가 나은 뒤에도 다른 탭을 다녀와야 풀렸다. 새 회차 탭은 그러면서 적은 값을 잃었다).
 *   이 조각은 스스로 다시 읽지 않는다 — 사람이 누를 때 한 번. 이미 읽은 값이 있으면 이것이 아니라 위의 `StaleNote` 다. `onRetry` 가 오류를 비우고 다시 읽으면 ‘읽는 중’ 이 보여 눌린 것이 보인다.
 *   ⚠ 안의 공용 `ErrorBox` 는 연결이 끊긴 오류면 포탈이 살아날 때 **페이지를 스스로 새로 고친다** — 적어 둔 값이 있는 화면은 글을 `pwTabsText.js readFailText` 로 바꿔 넘긴다.
 */
export function ReadFail({ message, onRetry }) {
  return (
    <div data-pw-read-fail="" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <ErrorBox message={message} />
      {onRetry ? <div><button type="button" className="btn" onClick={() => onRetry()}>다시 읽기</button></div> : null}
    </div>
  );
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

/** 표의 서버 이름 칸 — 긴 이름은 칸 안에서 줄을 바꾼다(표의 칸은 기본이 한 줄이라, 긴 이름 하나가 상태 · 사유 열을 1440px 화면 밖으로 밀어냈다 — 2026-12-23 화면 확인). */
export const NAME_CELL = Object.freeze({ overflowWrap: 'anywhere', whiteSpace: 'normal', minWidth: 160 });
/** 이어지는 안내 문단 묶음 — 문단 사이를 띄운다(붙어 있으면 다섯 문단이 한 덩어리로 읽힌다). */
export const NOTE_STACK = Object.freeze({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', justifyItems: 'start', gap: 8 });

export function Note({ children, tone }) {
  return <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, color: tone === 'amber' ? 'var(--amber)' : tone === 'red' ? 'var(--red)' : undefined, overflowWrap: 'anywhere' }}>{children}</div>;
}

/**
 * 테두리 있는 안내 상자(시안 ⑩ · ⑪ 의 `.n` — 본문과 구별되게). 색은 시안 그대로: 테두리 #243049(--border) · 배경 #111726(--bg-soft) · 글 #aab8cf. tone 'amber' 는 주의.
 */
export function NoteBox({ children, tone }) {
  const amber = tone === 'amber';
  return <div data-pw-notebox="" style={{ border: `1px solid ${amber ? 'var(--amber)' : 'var(--border)'}`, background: 'var(--bg-soft)', borderRadius: 10, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.6, color: amber ? 'var(--amber)' : '#aab8cf', overflowWrap: 'anywhere', minWidth: 0 }}>{children}</div>;
}

/**
 * 확인 창의 숫자 줄(시안 ⑪) — 왼쪽에 이름 + 한 줄 풀이, 오른쪽에 수. rows: [{ k, label, hint, value, tone }]. 값이 없으면 '—'(0 으로 읽지 않는다).
 */
const KV_TONE = { green: 'var(--green)', amber: 'var(--amber)', red: 'var(--red)' };
export function KvList({ rows = [], ...rest }) {
  return (
    <div {...rest} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '6px 14px', alignItems: 'baseline', fontSize: 13 }}>
      {rows.map((r) => (
        <React.Fragment key={r.k}>
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{r.label}{r.hint ? <div className="muted" style={{ fontSize: 12 }}>{r.hint}</div> : null}</div>
          <div data-pw-kv={r.k} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 15, fontWeight: 700, color: KV_TONE[r.tone] || 'var(--text-dim)', whiteSpace: 'nowrap' }}>{r.value}</div>
        </React.Fragment>
      ))}
    </div>
  );
}

/**
 * 확인 창(v3.118 · 시안 ⑪ `docs/design/admin-password-rotation/Confirm.dc.html` — 공용 `Modal` 위에 얹은 것. `window.confirm` 을 쓰지 않는다):
 *   본문(무엇이 일어나는지 · 수)을 보인 뒤 **한 번 더 눌러야** 실행한다. 아래 줄은 시안대로 `본인 OTP [칸] [돌아가기] [실행]`.
 *   `ready` 가 거짓이면 실행 버튼이 잠긴다(읽는 중 · 읽기 실패 · 확인 체크 전). 돌아가기 · 닫기 · 배경 · ESC 는 아무것도 하지 않고 닫는다.
 *   `setOtp` 를 주면 OTP 칸을 아래 줄에 둔다(인증이 꺼진 데모 포탈은 묻지 않는다는 한 줄) — 그 칸이 6자리일 때만 실행 버튼이 열린다(v3.141 F-18). `below` 는 단추 줄 아래의 작은 한 줄(시안의 미변경 정리 창).
 */
export function ConfirmModal({ title, onClose, onConfirm, confirmLabel = '실행', ready: readyIn = true, busy = false, danger = false, msg = null, otp = '', setOtp = null, authEnabled = true, below = null, children }) {
  const noOtp = !!setOtp && !otpReady(otp, authEnabled);
  const ready = readyIn && !noOtp;
  const off = !ready || busy;
  return (
    <Modal title={title} onClose={onClose} width={520}>
      <div data-pw-confirm="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {children}
        <ActMsg msg={msg} />
        <div style={{ ...rowStyle, justifyContent: 'flex-end' }}>
          {!setOtp ? null : !authEnabled ? <span className="muted" style={{ fontSize: 12 }}>인증이 꺼진 포탈이라 OTP 를 묻지 않습니다.</span> : (
            <>
              <span className="muted">본인 OTP</span>
              <input className="input" aria-label="OTP" inputMode="numeric" autoComplete="one-time-code" value={otp} placeholder="6자리" onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))} style={{ width: 110, minWidth: 0, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' }} />
            </>
          )}
          <button type="button" className="btn" onClick={onClose}>돌아가기</button>
          <button type="button" className="btn" disabled={!ready || busy} title={readyIn && noOtp ? OTP_NEED : undefined} onClick={onConfirm} style={danger ? { background: '#7f1d1d', borderColor: '#b91c1c', color: '#fff', fontWeight: 600, opacity: off ? 0.45 : 1 } : undefined}>{confirmLabel}</button>
        </div>
        {/* 단추 줄 **아래**의 한 줄(시안 ⑪ 미변경 정리 창 — '체크하기 전에는 실행 버튼이 열리지 않습니다') */}
        {below ? <div className="muted" data-pw-confirm-below="" style={{ fontSize: 12, textAlign: 'right', overflowWrap: 'anywhere' }}>{below}</div> : null}
      </div>
    </Modal>
  );
}

/** 같은 서버의 다른 통로 대상(v3.118 — 서버가 `twin: { key, name }` 을 줄 때만. 없으면 아무것도 그리지 않는다). 진행 탭의 서버 이름 아래 한 줄. */
export const TWIN_HELP = '같은 서버가 다른 통로(VM 게스트 작업 · 서버 등록부의 SSH/WinRM)로도 대상에 있습니다 — 두 통로를 동시에 바꾸지 않습니다. 한쪽에서 먼저 바뀌어 다른 쪽의 기존 값 후보가 맞지 않으면, 그 통로의 불일치에 ‘다른 통로에서 이미 변경됨’ 메모를 남깁니다(값은 넘겨 쓰지 않습니다).';
export function TwinNote({ twin }) {
  if (!twin || typeof twin !== 'object' || !twin.key) return null;
  return <div className="muted" data-pw-twin="" title={TWIN_HELP} style={{ fontSize: 11, overflowWrap: 'anywhere' }}>같은 서버: {twin.name || twin.key}</div>;
}

/** 접속처가 바뀌어 새 기록으로 시작한 서버(v3.141 3차 — 서버가 `moved: true` 를 줄 때만). 앞 기록의 비밀번호는 쓰지 않는다 — 같은 서버인지는 사람만 안다. 대상 · 폴더 탭의 상태 칸 아래 한 줄.
 *   너비를 적는다 — 칸의 최소 폭(130px)에 맞추면 이 글이 일곱 줄이 된다(1440 · 400 실측). */
export function MovedNote({ moved }) {
  return moved === true ? <div className="muted" data-pw-moved="" style={{ fontSize: 11, minWidth: 210 }}>접속처(주소 · vCenter · iDRAC 서비스 태그)가 바뀌어 앞 비밀번호를 쓰지 않습니다 — 같은 서버이면 원장에서 확인해 기존 비밀번호 후보로 넣으세요</div> : null;
}
