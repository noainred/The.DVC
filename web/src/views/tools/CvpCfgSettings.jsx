import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { fetchJson, postJson, putJson } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { NOTE, MONO, ROW, Pill } from './CvpNetParts.jsx';
import { requireChanged } from '../changeResult.js';
import { cfgSettingsToForm, cfgSettingsPayload, keyText, cvpRowText, timeText, TONE, WORD_RE } from './cvpCfgText.js';

/**
 * CVP 설정 › 설정 백업 구획(v3.60 — 시안 ④). 관리자만(서버 403). 수집 · 보관 · 메일 · 가림 낱말(더하기 = 관리자 · 빼기 = 소유자 등급 + 본인 OTP) · 가림 미리보기.
 * 조회 실패 상태로 저장 버튼을 열지 않는다. 주기 · 보존 숫자는 서버 값을 보인다(화면에 박지 않는다).
 */
export default function CvpCfgSettings() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState('');
  const [drop, setDrop] = useState('');
  const [preview, setPreview] = useState('username admin privilege 15 role network-admin secret sha512 $6$EXAMPLE\nsnmp-server community EXAMPLE-RO ro\nrouter bgp 65101\n   neighbor 10.255.0.1 password 7 EXAMPLE00AA\ninterface Ethernet40\n   description esx-kr1-24 vmnic0');
  const [pv, setPv] = useState(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/cfgbak').then((x) => { if (my !== seq.current) return; setData(x); setForm(cfgSettingsToForm(x.settings)); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [tick]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null);
    try { const r = await fn(); setMsg({ ok: true, text: typeof ok === 'function' ? ok(r) : ok }); setTick((x) => x + 1); }
    catch (e) { setMsg({ ok: false, err: e }); }
    finally { setBusy(false); }
  };
  const save = () => run(async () => requireChanged(await putJson('/tools/cvp/cfgbak/settings', cfgSettingsPayload(form))), '저장했습니다. 엣지 위임 CVP 는 다음 설정 pull 에 반영됩니다.');
  const addWord = () => {
    const w = String(form?.newWord || '').trim().toLowerCase();
    if (!WORD_RE.test(w)) { setMsg({ ok: false, err: new Error('낱말은 영문 소문자로 시작하고 3~40자(영문 소문자 · 숫자 · -)입니다.') }); return; }
    run(async () => requireChanged(await putJson('/tools/cvp/cfgbak/settings', { extraWords: [...(data?.settings?.extraWords || []), w] })), `‘${w}’ 를 더했습니다 — 다음 받기부터 이 낱말이 든 줄을 가립니다.`);
  };
  const removeWord = () => run(() => postJson('/tools/cvp/cfgbak/words/remove', { words: [drop], otp }), (r) => (r?.removed?.length ? `‘${r.removed.join(', ')}’ 를 뺐습니다.` : '목록에 없던 낱말입니다.'));
  const collectAll = () => run(() => postJson('/tools/cvp/cfgbak/collect', {}), (r) => `받기를 시작했습니다${r?.requested ? ` · 엣지 위임 CVP ${r.requested}곳에 요청했습니다` : ''}${r?.busy ? ' · 중앙 직접분은 이미 진행 중이라 건너뛰었습니다' : ''}.`);
  const mailNow = () => run(() => postJson('/tools/cvp/cfgbak/mail-test', {}), (r) => (r?.sent ? '변경 요약 메일을 보냈습니다.' : `보내지 않았습니다 — ${r?.reason || '사유 없음'}`));
  const doPreview = () => { setPv(null); postJson('/tools/cvp/cfgbak/mask-preview', { text: preview }).then(setPv).catch((e) => setPv({ err: e })); };
  if (err) return <ErrorBox error={err} />;
  if (!data || !form) return <Loading />;
  const s = data.settings || {};
  const L = data.limits || {};
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={ROW}>
        <b>설정 백업</b>
        <Pill color={TONE.dim}>관리자 전용</Pill>
        <Pill color={TONE.amber}>가림을 줄이는 변경은 소유자 등급 + OTP</Pill>
      </div>
      <div style={NOTE}><BoldText text="스위치 실행 설정을 하루 한 번 받습니다. 받는 곳은 **법인 엣지**(엣지가 없는 법인은 중앙)이고, 비밀 줄의 값은 그곳에서 지운 뒤 지문(값이 바뀌었는지만 아는 표식)과 함께 중앙으로 올라옵니다. 원문은 어디에도 저장하지 않습니다." /></div>
      {data.settingsUnreadable && <div className="banner" style={{ borderColor: 'var(--amber)' }}>설정 파일을 읽지 못해 저장을 막았습니다.</div>}

      <div style={{ ...ROW, gap: '10px 18px' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 34 }}>
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> <b>설정 백업 켬</b>
        </label>
        <label style={{ ...ROW, fontSize: 12.5 }}>받는 때 — 하루 한 번, 받는 노드의 현지 시각
          <input className="input" aria-label="받는 시각" value={form.runAt} onChange={(e) => set('runAt', e.target.value)} style={{ width: 74, ...MONO }} />
        </label>
        <label style={{ ...ROW, fontSize: 12.5 }}>보존 기간(일)
          <input className="input" aria-label="보존 기간(일)" value={form.retentionDays} onChange={(e) => set('retentionDays', e.target.value)} placeholder={String(s.retentionDays ?? '')} style={{ width: 70, ...MONO }} />
        </label>
        <label style={{ ...ROW, fontSize: 12.5 }}>장비당 판 수 상한
          <input className="input" aria-label="장비당 판 수 상한" value={form.maxVersions} onChange={(e) => set('maxVersions', e.target.value)} placeholder={String(s.maxVersions ?? '')} style={{ width: 64, ...MONO }} />
        </label>
      </div>
      <div style={NOTE}>보존 {L.retentionDays ? `${L.retentionDays.min}~${L.retentionDays.max}일` : ''} · 판 수 {L.maxVersions ? `${L.maxVersions.min}~${L.maxVersions.max}` : ''} · 바뀐 판만 저장하고 기준 판은 보존 기간과 상관없이 남깁니다. 빈 칸은 지금 값을 유지합니다.</div>
      <div style={{ ...ROW, gap: '10px 18px' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 34 }}>
          <input type="checkbox" checked={form.mailDaily} onChange={(e) => set('mailDaily', e.target.checked)} /> 하루 한 번 변경 요약 메일
        </label>
        <label style={{ ...ROW, fontSize: 12.5 }}>보내는 시각(중앙)
          <input className="input" aria-label="메일 시각" value={form.mailAt} onChange={(e) => set('mailAt', e.target.value)} style={{ width: 74, ...MONO }} />
        </label>
        <button type="button" className="btn" disabled={busy} onClick={mailNow}>요약 메일 지금 보내기</button>
      </div>
      <div style={NOTE}>메일에는 설정 줄을 싣지 않습니다(바뀐 장비 · 줄 수 · 바뀐 구획 · 받지 못한 장비). 받는 사람은 설정 › 메일 발송의 ‘CVP 설정 백업 변경 요약’ 종류 · 기본 받는 사람입니다. 바뀐 것이 없으면 보내지 않습니다.{data.mail ? ` 마지막: ${timeText(data.mail.at)} ${data.mail.sent ? '보냄' : `보내지 않음(${data.mail.reason || '—'})`}` : ''}</div>
      <div style={ROW}>
        <button type="button" className="btn primary" disabled={busy || data.settingsUnreadable} onClick={save}>저장</button>
        <button type="button" className="btn" disabled={busy} onClick={collectAll}>지금 전부 받기</button>
      </div>
      {msg && (msg.ok ? <div className="banner" style={{ borderColor: 'var(--green)' }}>{msg.text}</div> : <ErrorBox error={msg.err} />)}

      <div style={{ minWidth: 0 }}>
        <b style={{ fontSize: 13 }}>CVP 별 받은 경로</b>
        {(data.cvps || []).length === 0 ? <div style={NOTE}>아직 받은 CVP 가 없습니다.</div> : (
          <STable className="v3-table" minWidth={620} limit={200}>
            <thead><tr><th>CVP</th><th>법인</th><th>읽은 경로 · 사유</th><th>마지막 시도</th><th>마지막 성공</th></tr></thead>
            <tbody>{data.cvps.map((c) => (
              <tr key={c.cvpId}><td style={MONO}>{c.cvpName}</td><td>{c.corpName || '—'}</td><td style={{ overflowWrap: 'anywhere', color: c.errKind ? 'var(--red)' : undefined }}>{cvpRowText(c)}{c.pending ? ' · 받기 요청됨' : ''}</td>
                <td data-sort={c.lastTryAt ?? ''} style={MONO}>{timeText(c.lastTryAt)}</td><td data-sort={c.lastOkAt ?? ''} style={MONO}>{timeText(c.lastOkAt)}</td></tr>
            ))}</tbody>
          </STable>
        )}
        <div style={{ ...NOTE, marginTop: 4 }}>읽은 경로는 후보 {(data.candidates || []).length}개 중 응답한 것입니다 — 후보는 실장비로 확인하지 못했고, 모두 실패하면 ‘조회 경로를 찾지 못했습니다’ 로 보입니다. {keyText(data.key)}</div>
      </div>

      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontSize: 13 }}>가림 낱말</b>
        <div style={NOTE}>기본 낱말은 끌 수 없습니다: <span style={MONO}>{(data.defaultWords || []).join(' · ')}</span>. 그 밖에 SNMP 알림 대상의 커뮤니티 · TerminAttr 의 -cvauth 값 · 인증서 개인 키 구획도 가립니다. 모르는 형식은 가리는 쪽으로 처리합니다.</div>
        <div style={ROW}>
          <span style={{ fontSize: 12.5 }}>더한 낱말:</span>
          {(s.extraWords || []).length ? s.extraWords.map((w) => <Pill key={w} color={TONE.blue}>{w}</Pill>) : <span style={NOTE}>없음</span>}
        </div>
        <div style={ROW}>
          <label htmlFor="cfgw" style={{ fontSize: 12.5 }}>낱말 더하기</label>
          <input id="cfgw" className="input" value={form.newWord} onChange={(e) => set('newWord', e.target.value)} style={{ width: 200, ...MONO }} />
          <button type="button" className="btn" disabled={busy} onClick={addWord}>더하기</button>
          <span style={NOTE}>정규식이 아니라 낱말입니다 — 줄에 이 낱말이 있으면 그 뒤를 가립니다.</span>
        </div>
        {(s.extraWords || []).length > 0 && (
          <div style={ROW}>
            <label htmlFor="cfgwd" style={{ fontSize: 12.5 }}>낱말 빼기</label>
            <Select id="cfgwd" className="input" value={drop} onChange={(e) => setDrop(e.target.value)} style={{ maxWidth: 200 }}>
              <option value="">고르세요</option>
              {s.extraWords.map((w) => <option key={w} value={w}>{w}</option>)}
            </Select>
            <label htmlFor="cfgotp" style={{ fontSize: 12.5 }}>본인 OTP</label>
            <input id="cfgotp" className="input" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} style={{ width: 100, ...MONO }} />
            <button type="button" className="btn" disabled={busy || !drop} onClick={removeWord}>빼기(소유자 등급)</button>
          </div>
        )}
      </div>

      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontSize: 13 }}>가림 미리보기</b>
        <div style={NOTE}>설정 조각을 붙여 넣으면 어떻게 가려지는지 봅니다. 붙여 넣은 글은 저장하지도 기록하지도 않습니다.</div>
        <textarea className="input" aria-label="가림 미리보기 입력" rows={6} value={preview} onChange={(e) => setPreview(e.target.value)} style={{ width: '100%', boxSizing: 'border-box', ...MONO, fontSize: 12.5 }} />
        <div style={ROW}><button type="button" className="btn" onClick={doPreview}>미리보기</button>{pv && !pv.err ? <span style={NOTE}>{pv.total}줄 중 {pv.masked}줄을 가림</span> : null}</div>
        {pv?.err && <ErrorBox error={pv.err} />}
        {pv && !pv.err && <pre style={{ margin: 0, overflow: 'auto', ...MONO, fontSize: 12.5, lineHeight: 1.6, padding: 10, border: '1px solid var(--border)', borderRadius: 8 }}>{pv.lines.join('\n')}</pre>}
      </div>
    </div>
  );
}
