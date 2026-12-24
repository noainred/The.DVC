/**
 * sshAccessParts.jsx — 설정 › 보안 › 서버 접속 화면 두 파일(SshAccessSettings · ServerAccessHier)이 함께 쓰는 작은 조각(v3.24 — 같은 것을 두 벌 두지 않게 옮겼다).
 *  · must: 쓰기 응답의 ok:false(400 · 409 를 던지지 않는 api.js 경로)를 오류로 바꾼다(5축 점검 E-H1).
 *  · FeaturePicker 는 렌더 밖 컴포넌트(안에서 정의하면 누를 때마다 다시 마운트돼 포커스를 잃는다 · E-L1).
 */
import React from 'react';
import { toneVar } from './tools/toneVar.js';
import { legacyPickText } from './sshAccessText.js';

export const errText = (e) => e?.body?.reason || e?.message || String(e);
/** 괄호 안에 넣는 오류 글 — 끝의 마침표를 뗀다(‘…(다시 하세요.).’ 가 되지 않게). */
export const errInline = (e) => String(errText(e)).replace(/\.$/, '');
/** 쓰기 응답 — ok:false(400 · 409 를 던지지 않는 api.js 경로)를 오류로 바꾼다. */
export function must(r) {
  if (r && r.ok === false) { const e = new Error(r.reason || r.code || '실패했습니다'); e.body = r; throw e; }
  return r;
}
export const Chip = ({ tone = 'muted', children, title }) => <span className="ssa-chip" style={{ color: toneVar(tone), borderColor: 'currentColor' }} title={title}>{children}</span>;
/** 누른 결과 한 줄 — 화면을 내려도 머리말 아래에 붙어 있고(sshAccess.css .ssa-say) 닫을 수 있다. 부모는 격자가 아니어야 한다(.ssa-page). */
export function SayBar({ msg, onClose }) {
  if (!msg?.text) return null;
  return <div className="ssa-say" role="status" style={{ color: toneVar(msg.tone) }}><span>{msg.text}</span><button className="btn btn-sm" type="button" onClick={onClose}>닫기</button></div>;
}
export const Otp = ({ value, onChange, placeholder }) => (
  <label className="ssa-otp">본인 OTP <input className="input" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} maxLength={8} autoComplete="one-time-code" placeholder={placeholder} /></label>
);
/**
 * 쓸 수 있는 기능 고르기. allowAll: ‘제한 없음(예전 방식)’ 칸을 보인다(값 null). 예전 키 · 계정을 편집 폼에서 저장만 해도 기능이 비는 사고를 막는다(E-H3).
 */
/** 묶음을 지금 고를 수 있는 기능으로 — 이 구분 · 계정이 받지 않는 기능은 뺀다. 고를 것이 없는 묶음은 보이지 않는다. label = ‘점검(서버 정보 · 서버 명령 실행)’ */
export function featureSetsFor(sets, catalog) {
  const by = new Map((catalog || []).map((f) => [f.id, f.label]));
  return (Array.isArray(sets) ? sets : []).map((x) => { const features = (x.features || []).filter((id) => by.has(id)); return { id: x.id, features, label: `${x.label}(${features.map((id) => by.get(id)).join(' · ')})` }; }).filter((x) => x.features.length);
}
export function FeaturePicker({ catalog, value, onChange, allowAll = false, sets = null }) {
  const all = value == null;
  const list = Array.isArray(value) ? value : [];
  const groups = featureSetsFor(sets, catalog); const is = (x) => !all && list.length === x.features.length && x.features.every((id) => list.includes(id));
  return (
    <div className="ssa-feats" role="group" aria-label="쓸 수 있는 기능">
      {groups.length > 0 && <div className="ssa-featsets">{groups.map((x) => <button key={x.id} type="button" className={`btn btn-sm${is(x) ? ' primary' : ''}`} aria-pressed={is(x)} title="누르면 이 묶음의 기능만 켭니다" onClick={() => onChange([...x.features])}>{x.label}</button>)}</div>}
      {allowAll && <label><input type="checkbox" checked={all} onChange={() => onChange(all ? [] : null)} /> {legacyPickText(catalog)}</label>}
      {(catalog || []).map((f) => (
        // v3.30: 예전 방식(제한 없음)이어도 ‘직접 켜야’ 하는 기능(explicit)은 쓰이지 않는다 — 체크를 비워 보인다(제한 없음을 풀고 켠다)
        <label key={f.id}><input type="checkbox" disabled={all} checked={all ? !f.explicit : list.includes(f.id)} onChange={() => onChange(list.includes(f.id) ? list.filter((x) => x !== f.id) : [...list, f.id])} /> {f.label}{f.ready === false ? ' (다음 단계)' : ''}{f.explicit ? ' (직접 켜야 씀)' : ''}</label>
      ))}
    </div>
  );
}
export const featuresChosen = (v) => v == null || (Array.isArray(v) && v.length > 0);
