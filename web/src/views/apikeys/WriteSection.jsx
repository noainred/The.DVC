import React from 'react';
import { WRITE_OFF_NOTE, modeText, expiryForWrite, maxExpiryDay, writeScopeRows, readScopeText, writeSummary } from './writeText.js';

/** 연동 키 폼의 ‘쓰기 동작’ 구획(시안 ②④). 값은 부모 폼이 갖는다 — 무엇이 허용되는지의 판정은 서버. */
export function WriteSection({ form, setForm, actions, limits, vcenters }) {
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const flip = (k, v) => setForm((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }));
  const full = form.vcenters.length === 0;
  const max = limits?.expiryMaxDays;
  const rows = writeScopeRows(form, vcenters);
  const toggle = () => setForm((f) => ({ ...f, writeOn: !f.writeOn, otp: '', ...(f.writeOn ? {} : { expiresDay: expiryForWrite(f.expiresDay, max), writeRpm: f.writeRpm || String(limits?.rpmDefault ?? '') }) }));
  return (
    <div className="ak-card write">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: '1 1 320px' }}>
          <div className="ak-head"><h2>쓰기 동작</h2><span className="ak-warn" style={{ fontSize: 13, fontWeight: 700 }}>기본 꺼짐</span></div>
          <div className="ak-soft">이 키가 <b style={{ color: 'var(--text)' }}>값을 바꾸는 요청</b>을 보낼 수 있게 합니다. 고른 동작만 열리고, 켜거나 늘리는 저장에는 본인 OTP 가 필요합니다.</div>
        </div>
        <button type="button" className={`ak-sw${form.writeOn ? ' on' : ''}`} aria-pressed={form.writeOn} onClick={toggle}>{form.writeOn ? '쓰기 켜짐' : '쓰기 꺼짐'}</button>
      </div>
      {!form.writeOn ? <div className="ak-box off">{WRITE_OFF_NOTE}</div> : (
        <>
          <fieldset>
            <legend className="ak-lab">허용 동작 (거부 기본값) — 고른 것만 열립니다</legend>
            {actions.map((a) => {
              const on = form.writeActions.includes(a.key);
              const off = a.fleet && !full && !on;   // 켜 둔 채 조회 범위를 줄였으면 끌 수는 있어야 한다
              return (
                <label key={a.key} className={`ak-row line${off ? ' off' : ''}`} title={off ? '조회 범위가 ‘전체’ 인 키에서만 고를 수 있습니다.' : undefined}>
                  <input type="checkbox" checked={on} disabled={off} onChange={() => flip('writeActions', a.key)} />
                  <span className="txt"><b>{a.label}</b> <span className="mono" style={{ color: 'var(--text-dim)' }}>{a.method} {a.path}</span><br /><span className="ak-soft" style={{ fontSize: 13 }}>{a.desc}</span>
                    {a.fleet && !full && on ? <><br /><span className="ak-bad" style={{ fontSize: 13 }}>조회 범위가 ‘전체’ 가 아니라 이대로는 저장되지 않습니다.</span></> : null}</span>
                  <span className={`ak-tag ${a.mode === 'approval' ? 'ak-warn' : 'ak-ok'}`}>{modeText(a.mode)}</span>
                </label>
              );
            })}
          </fieldset>
          <fieldset>
            <legend className="ak-lab">쓰기 범위 — 조회 범위 {readScopeText(form.vcenters, vcenters.length)} 안에서 고릅니다(고르지 않으면 쓰기 불가)</legend>
            <div className="ak-scroll">
              {rows.map((v) => (
                <label key={v.id} className="ak-row">
                  <input type="checkbox" checked={form.writeVcenters.includes(v.id)} onChange={() => flip('writeVcenters', v.id)} />
                  <span className="txt mono">{v.name}{v.stale ? <span className="ak-warn"> ({v.stale})</span> : null}</span>
                </label>
              ))}
              {!rows.length ? <div className="ak-dim">vCenter 목록을 읽지 못했습니다 — 쓰기 범위를 고를 수 없습니다.</div> : null}
            </div>
            <div className="ak-dim">범위 밖 vCenter 의 대상은 조회는 되어도 쓰기는 403 write-scope-denied 입니다. Ping 지금 점검처럼 전 법인에 걸리는 동작은 조회 범위가 ‘전체’ 인 키에서만 고를 수 있습니다.</div>
          </fieldset>
          <div className="ak-grid">
            <label className="ak-field"><span className="ak-lab">만료일 — 쓰기 키는 필수(최대 {max}일)</span>
              <input className="ak-in" type="date" value={form.expiresDay} min={maxExpiryDay(0)} max={maxExpiryDay(max)} onChange={(e) => set('expiresDay', e.target.value)} /></label>
            <label className="ak-field"><span className="ak-lab">쓰기 분당 상한 (기본 {limits?.rpmDefault} · 최대 {limits?.rpmMax})</span>
              <input className="ak-in" inputMode="numeric" value={form.writeRpm} placeholder={String(limits?.rpmDefault ?? '')} onChange={(e) => set('writeRpm', e.target.value)} /></label>
            <label className="ak-field"><span className="ak-lab">출처 IP — 쓰기 키는 필수</span>
              <input className="ak-in mono" value={form.sourceIps} placeholder="10.20.30.0/24" onChange={(e) => set('sourceIps', e.target.value)} /></label>
          </div>
          <div className="ak-box">
            <label className="ak-field" style={{ flex: '1 1 220px' }}><span className="ak-lab">본인 OTP 6자리 — 쓰기 동작을 켜거나 늘릴 때만 묻습니다</span>
              <input className="ak-in mono" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={8} style={{ maxWidth: 200, letterSpacing: 4 }} value={form.otp} onChange={(e) => set('otp', e.target.value)} /></label>
            <div className="ak-dim" style={{ flex: '1 1 260px', minWidth: 0 }}>설정 소유자 등급 계정만 저장할 수 있습니다. 동작을 줄이거나 쓰기를 끄는 저장 · 키 폐기에는 OTP 를 묻지 않습니다.</div>
          </div>
        </>
      )}
    </div>
  );
}

/** 오른쪽 요약 ‘이 키로 할 수 있는 것’. */
export function KeySummary({ form, actions, limits, vcenters, defaultRpm }) {
  const s = writeSummary(form, actions, limits);
  return (
    <aside className="ak-card ak-side">
      <h2>이 키로 할 수 있는 것</h2>
      <div className="ak-field" style={{ gap: 4 }}><div className="ak-dim" style={{ fontWeight: 700 }}>조회</div><div>분류 {form.groups.length}종 · vCenter {readScopeText(form.vcenters, vcenters.length)} · 분당 {form.rpm || defaultRpm || '—'}회</div></div>
      <div className="ak-field" style={{ gap: 4 }}><div className="ak-dim" style={{ fontWeight: 700 }}>쓰기</div><div className={`ak-${s.tone}`} style={{ fontWeight: 800 }}>{s.head}</div><div className="ak-soft">{s.line}</div></div>
      {s.hasApproval ? <div className="ak-note warn">‘승인 뒤’ 동작은 요청이 와도 바로 돌지 않습니다. 포탈 관리자가 승인함에서 승인해야 실행되고, 24시간 안에 답이 없으면 만료됩니다.</div> : null}
      {s.noScope ? <div className="ak-note bad">쓰기 범위를 고르지 않았습니다 — 이대로는 동작을 골라도 쓸 수 있는 대상이 없습니다.</div> : null}
      <div className="ak-dim" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>키 값은 발급 직후 한 번만 보입니다(지금과 같음). 쓰기 요청은 거절된 것까지 ‘쓰기 기록’ 에 남습니다.</div>
    </aside>
  );
}
