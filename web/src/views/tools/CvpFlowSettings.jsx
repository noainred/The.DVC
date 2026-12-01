import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { fetchJson, postJson, putJson } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { NOTE, MONO, ROW, Pill } from './CvpNetParts.jsx';
import { requireChanged } from '../changeResult.js';
import Select from '../../components/Select.jsx';
import { flowSettingsToForm, flowSettingsPayload, flowFormIssues, widensForm, savedText, TONE } from './cvpFlowText.js';

/**
 * CVP 설정 › 흐름 분석 구획(⑪ v3.62). 관리자만(서버 403). 수신 켜기 · 포트 · 상한 · 표본 비율(모를 때) · 보관 · 허용 송신원.
 * 송신원은 저장으로 **좁히기만**(빼기) — 더하기는 소유자 등급 + 본인 OTP(넓히는 쓰기). 조회 실패 · 로드 오류 상태로 저장 버튼을 열지 않는다.
 * 범위 · 기본값은 서버 값(limits)을 보인다(화면에 박지 않는다).
 */
export default function CvpFlowSettings() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [saveOtp, setSaveOtp] = useState('');
  const [srcNode, setSrcNode] = useState('*');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/flow/settings').then((x) => { if (my !== seq.current) return; setData(x); setForm(flowSettingsToForm(x.settings)); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [tick]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null);
    try { const r = await fn(); setMsg({ ok: true, text: typeof ok === 'function' ? ok(r) : ok }); setTick((x) => x + 1); }
    catch (e) { setMsg({ ok: false, err: e }); }
    finally { setBusy(false); }
  };
  if (err) return <ErrorBox error={err} />;
  if (!data || !form) return <Loading />;
  const s = data.settings || {};
  const L = data.limits || {};
  // 엣지 화면 저장은 다음 중앙 설정 pull 이 덮는다(CVP_SETTINGS_LOCAL 이 아니면) — 저장을 열지 않는다(점검 정직 M9)
  const edgeOverwritten = data.node === 'edge' && !data.edgeLocal;
  const locked = !!data.loadError || edgeOverwritten;
  const bad = flowFormIssues(form, L, data.portMin);
  const otpNeed = data.otpRequired !== false;   // 서버가 아니라고 할 때만 묻지 않는다(인증이 꺼진 포탈)
  const widens = widensForm(s, form);
  const save = () => run(async () => requireChanged(await putJson('/tools/cvp/flow/settings', { ...flowSettingsPayload(form), ...(widens ? { otp: saveOtp.trim() } : {}) })), (r) => savedText(r, data.node));
  const dropSource = (x) => run(async () => requireChanged(await putJson('/tools/cvp/flow/settings', { extraSources: (s.extraSources || []).filter((y) => !(y.src === x.src && y.node === x.node)).map((y) => ({ src: y.src, node: y.node })) })), `‘${x.src}’(${x.nodeLabel}) 를 뺐습니다.`);
  const addSource = () => run(() => postJson('/tools/cvp/flow/sources', { sources: [String(form.newSource || '').trim()], node: srcNode, otp }), (r) => `‘${(r?.added || []).join(', ')}’ 를 더했습니다.`);
  const lim = (k) => (L[k] ? `${L[k].min}~${L[k].max} · 기본 ${L[k].def}` : '');
  const num = (k, label, unit = '') => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, minWidth: 0 }}>
      <span>{label}{unit ? ` (${unit})` : ''}</span>
      <input className="input" inputMode="numeric" value={form[k]} onChange={(e) => set(k, e.target.value)} aria-label={label} style={{ maxWidth: 160 }} disabled={locked} />
      <span style={NOTE}>{lim(k)}</span>
    </label>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={ROW}>
        <b>흐름 분석(sFlow · IPFIX)</b>
        <Pill color={TONE.dim}>관리자 전용</Pill>
        <Pill color={s.enabled ? TONE.green : TONE.dim}>{s.enabled ? '수신 켜짐' : '꺼짐'}</Pill>
        <Pill color={TONE.amber}>송신원 더하기는 소유자 등급 + OTP</Pill>
      </div>
      <div style={NOTE}><BoldText text="켜기 · 포트 · 상한 · 보관은 **모든 노드 공용**입니다(받을 주소는 이 포탈에만 — 엣지는 자기 값을 씁니다) — 켜면 **중앙과, CVP 가 위임된 모든 법인 엣지가 함께 UDP 포트를 엽니다**(CVP 가 없는 노드는 열지 않습니다). 각 노드가 받는 송신원은 그 노드 몫 CVP 장비의 관리 IP 와, 아래에서 그 노드(또는 모든 노드)에 더한 송신원뿐이고, 다른 주소에서 온 것은 읽지 않고 셉니다. 스위치 설정(보낼 곳 · 표본 비율)은 네트워크 담당자가 CVP 에서 넣습니다 — 흐름 분석 탭의 ‘설정 문구’ 를 쓰세요." /></div>
      {data.loadError && <div className="banner" style={{ borderColor: 'var(--amber)' }}>설정 파일을 읽지 못해 수신을 꺼진 것으로 둡니다(저장하지 않습니다) — {data.loadError.reason}</div>}
      {edgeOverwritten && <div className="banner" style={{ borderColor: 'var(--amber)' }}>이 엣지의 흐름 설정은 중앙이 내려보낸 값입니다 — 여기서 저장해도 다음 설정 pull 에 중앙 값으로 바뀌므로 저장을 열지 않습니다. 중앙 포탈에서 바꾸세요.</div>}
      <label style={{ ...ROW, fontSize: 13 }}>
        <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} disabled={locked} /> 수신 켜기
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        {num('sflowPort', 'sFlow 포트', `0 = 끔 · ${data.portMin ?? ''} 이상`)}
        {num('ipfixPort', 'IPFIX · NetFlow v9 포트', `0 = 끔 · ${data.portMin ?? ''} 이상`)}
        {num('maxPps', '초당 데이터그램 상한')}
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, minWidth: 0 }}>
          <span>받을 주소(이 포탈만)</span>
          <input className="input" value={form.bind} onChange={(e) => set('bind', e.target.value)} aria-label="받을 주소" style={{ maxWidth: 180 }} disabled={locked} />
          <span style={NOTE}>0.0.0.0 = 모든 IPv4 · :: = IPv6 포함</span>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, minWidth: 0 }}>
          <span>표본 비율을 모를 때(IPFIX · NetFlow)</span>
          <input className="input" inputMode="numeric" value={form.ipfixDefaultRate} onChange={(e) => set('ipfixDefaultRate', e.target.value)} placeholder="비우면 보정 안 함" aria-label="표본 비율 기본값" style={{ maxWidth: 160 }} disabled={locked} />
          <span style={NOTE}>스위치에 넣은 sample 값(예 16384). 비우면 ‘표본 비율 모름’ 으로 따로 셉니다.</span>
        </label>
      </div>
      <b style={{ fontSize: 13 }}>보관</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        {num('fineHours', '5분 구간', '시간')}
        {num('edgeHourlyDays', '엣지 시간 구간', '일')}
        {num('centralHourlyDays', '중앙 시간 구간', '일')}
        {num('centralDailyDays', '중앙 하루 구간', '일')}
      </div>
      {bad.length > 0 && <div style={{ fontSize: 12.5, color: TONE.red }}>{bad.join(' · ')}</div>}
      <div style={ROW}>
        {widens && otpNeed && <input className="input" value={saveOtp} onChange={(e) => setSaveOtp(e.target.value)} placeholder="본인 OTP 6자리" aria-label="저장 OTP" inputMode="numeric" autoComplete="one-time-code" style={{ width: 150 }} disabled={locked} />}
        <button type="button" className="btn" onClick={save} disabled={busy || locked || bad.length > 0 || (widens && otpNeed && !saveOtp.trim())}>{busy ? '저장 중…' : '저장'}</button>
        {widens && <span style={NOTE}>{otpNeed ? '켜기 · 포트 열기 · 받을 주소 바꾸기는 UDP 포트를 여는 쓰기라 소유자 등급 + 본인 OTP 가 필요합니다.' : '켜기 · 포트 열기 · 받을 주소 바꾸기는 소유자 등급 쓰기입니다(이 포탈은 인증이 꺼져 있어 OTP 를 묻지 않습니다).'}</span>}
      </div>
      <b style={{ fontSize: 13 }}>더한 송신원({(s.extraSources || []).length}/{data.sourcesMax ?? '—'})</b>
      {(s.extraSources || []).length ? (
        <div style={ROW}>{s.extraSources.map((x) => (
          <span key={`${x.node}|${x.src}`} style={{ ...ROW, gap: 4, border: '1px solid var(--border)', borderRadius: 999, padding: '2px 4px 2px 10px' }}>
            <span style={MONO}>{x.src}</span><span style={NOTE}>{x.nodeLabel}</span>
            <button type="button" className="btn" style={{ height: 24, padding: '0 8px' }} onClick={() => dropSource(x)} disabled={busy || locked} aria-label={`${x.src} 빼기`}>빼기</button>
          </span>
        ))}</div>
      ) : <div style={NOTE}>없음 — CVP 장비 관리 IP 에서 온 것만 받습니다.</div>}
      <div style={ROW}>
        <Select className="input" value={srcNode} onChange={(e) => setSrcNode(e.target.value)} aria-label="송신원을 둘 노드" style={{ maxWidth: 240 }} disabled={locked}>
          <option value="*">모든 노드</option>
          {(data.nodes || []).map((n) => <option key={`sn|${n.node}`} value={n.node}>{n.label || n.node || '중앙 직접'}</option>)}
        </Select>
        <input className="input" value={form.newSource} onChange={(e) => set('newSource', e.target.value)} placeholder={`IPv4 · IPv4/${data.sourcePrefixMin ?? 8}~32 · IPv6 주소`} aria-label="더할 송신원" style={{ flex: '1 1 200px', minWidth: 0, maxWidth: 260 }} disabled={locked} />
        {otpNeed && <input className="input" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="본인 OTP 6자리" aria-label="OTP" inputMode="numeric" autoComplete="one-time-code" style={{ width: 150 }} disabled={locked} />}
        <button type="button" className="btn" onClick={addSource} disabled={busy || locked || !String(form.newSource || '').trim() || (otpNeed && !otp.trim())}>더하기</button>
      </div>
      {msg && (msg.ok ? <div style={{ fontSize: 13, color: TONE.green }}>{msg.text}</div> : <ErrorBox error={msg.err} />)}
    </div>
  );
}
