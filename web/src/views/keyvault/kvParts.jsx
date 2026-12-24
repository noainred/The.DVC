/**
 * keyvault/kvParts.jsx — 키볼트 화면이 함께 쓰는 작은 부품(시안 2판 kv.css 의 조각). 쓰기 응답 · OTP · 기능 고르기는 서버 접속 화면의 부품(sshAccessParts)을 그대로 쓴다.
 * 여러 파일이 함께 쓰는 것만 여기 둔다 — 한 화면만 쓰는 것은 그 파일에.
 */
import React from 'react';
import { breakParts, stateOf } from './kvText.js';

export { Otp, must, errText, errInline, FeaturePicker, featuresChosen } from '../sshAccessParts.jsx';

const TONES = new Set(['ok', 'warn', 'bad']);
/** 칩 — 시안 kv.css 의 c-ok · c-part · c-no · c-mut 처럼 바탕색까지 칠한다(서버 접속 화면의 칩은 글자색 · 테두리뿐이다). */
export const Chip = ({ tone = 'muted', children, title }) => <span className={`ssa-chip kv-chip ${TONES.has(tone) ? tone : 'muted'}`} title={title}>{children}</span>;
/** 이름 — 점 · 붙임표 뒤에서만 줄이 바뀐다(낱말 가운데서 끊기지 않는다). */
export const Name = ({ text }) => <>{breakParts(text).map((x, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{x}</React.Fragment>)}</>;

/** 상태 칩 + 짧은 까닭(시안 ② — 칩 아래 흐린 글씨). */
export function StateChip({ state, why = '' }) {
  const s = stateOf(state);
  return <span className="kv-state"><Chip tone={s.tone}>{s.t}</Chip>{why && <span className="ssa-sub">{why}</span>}</span>;
}
export const Tag = ({ children }) => <span className="kv-tag">{children}</span>;
/** 번호 동그라미 — 고르는 순서. */
export const Num = ({ children, off = false }) => <span className={`kv-num${off ? ' off' : ''}`}>{children}</span>;
/** 이어 붙은 고르기 단추(시안 .seg). items [[값, 글, 끔?, 이유?]] */
export function Seg({ items, value, onChange, label }) {
  return (
    <span className="kv-seg" role="group" aria-label={label}>
      {items.map(([k, text, off = false, why = '']) => <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} disabled={off} title={why || undefined} onClick={() => onChange(k)}>{text}</button>)}
    </span>
  );
}
/** 거절된 쓰기 뒤의 OTP 칸 — 판정 거절(코드가 있고 OTP 문제가 아님)은 OTP 를 쓰지 않는다. 그대로 두면 고쳐서 바로 다시 보낼 수 있다. */
export const otpAfter = (e, otp) => (e?.body?.code && !e.body.needOtp ? otp : '');
/** 값이 저장돼 있다는 표시 — 값은 어디에도 나오지 않는다(D5). */
export const Mask = () => <span className="kv-mask" aria-label="저장됨(값은 보이지 않습니다)">••••••</span>;
/** 못 읽음 · 막힘 안내 띠. */
export const Warn = ({ children }) => <p className="kv-note w">{children}</p>;
