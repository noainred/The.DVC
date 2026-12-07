import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, putJson, postDownload, downloadFile, canCsv, CSV_DENIED_NOTE, usePolling } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import {
  STATE_TEXT, STATE_TONE, EDITION_TEXT, ROLE_TEXT, SCOPE_TEXT, DAY_LABELS, daysText, contactIssue, planCount, settingsDirty,
  newContact, historyText, runningText, blockedText, watchingStatus, slotText, corpLabel, parseDomains,
} from './assetMailText.js';

/**
 * 특수 기능 › 인프라 자산 주간 메일(도구 키 asset-mail · 관리자 + 전체 범위).
 *
 * 사용자 요청(2026-12-07): 법인별 VM · 가상화 호스트 · 베어메탈 · 물리 서버 · IP 스캔 · IP 대장 … 가장 상세한 목록을 매주 1회 지정한 사람에게.
 *   결정 8가지 — 담당자 추가 기능(전체 법인 담당자 · 법인 담당자) · 엣지 법인 기준 IP 스캔 대역별 시트 · IP 대장 대역별 시트 · 호스트별 시트 ·
 *   하드웨어는 관리자 판본만 · GPU · 추가 항목 전부 · 법인마다 엑셀 13개를 압축 파일 하나로. 승인 시안 ①(설정 화면).
 *   법인 = DataCenter(구현 중 사용자 결정) — 법인 하나에 vCenter 가 여럿이면 VM · 호스트 · IP 대장은 vCenter 마다 파일. 담당자는 법인(corpId)을 고른다.
 *
 * ⚠ 폴링하지 않는다 — 마운트 1회 + 버튼. 회차가 진행 중일 때만 상태(가벼운 /status)를 5초마다 본다.
 * ⚠ 훅은 전부 조기 return 위에 둔다(React #310). 문구에 백틱 금지.
 */
const NOTE = { fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'normal', lineHeight: 1.6 };
const POLL_MS = 5_000;

export default function AssetMailTool() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState('');
  const [dl, setDl] = useState({ corpId: '', edition: 'normal' });
  const [csvErrors, setCsvErrors] = useState([]);
  const [rev, setRev] = useState('');          // 화면이 연 설정 판의 표지 — 저장에 싣는다(그 사이 바뀌었으면 서버가 409)
  const [domText, setDomText] = useState('');  // 허용 도메인 칸의 글(사람이 친 그대로 — 저장할 때 나눈다)
  const [srvPlan, setSrvPlan] = useState(null); // 서버가 센 받는 사람 수 { key, corps, mails, summary, withoutOwn } — 화면 값(key)이 같을 때만 쓴다
  const fileRef = useRef(null);

  const load = useCallback(() => fetchJson('/tools/asset-mail').then((r) => {
    setData(r); setForm(JSON.parse(JSON.stringify(r.settings))); setErr(null); setRev(r.rev || ''); setDomText((r.settings.allowDomains || []).join(', '));
    setDl((d) => ({ ...d, corpId: d.corpId && (r.corps || []).some((c) => c.id === d.corpId) ? d.corpId : r.corps?.[0]?.id || '' }));
  }).catch((e) => setErr(e)), []);
  useEffect(() => { load(); }, [load]);

  const running = !!data?.status?.running;
  // 도는 동안 · 막힌 회차가 기다리는 동안만 상태를 다시 읽는다(공용 usePolling — 탭 숨김 정지 · 403 정지 · 늦은 응답 버림 · 스윕 WEB2613-09).
  const watching = watchingStatus(data?.status);
  const { data: live } = usePolling(watching ? '/tools/asset-mail/status' : null, {}, POLL_MS);
  useEffect(() => { if (live?.status) setData((x) => (x ? { ...x, status: live.status } : x)); }, [live]);

  // 받는 사람 수는 서버 판정 하나로(반증 3회차 D10) — 칸을 고칠 때마다 0.4초 뒤 한 번. 응답이 오기 전 · 실패하면 화면 추정(planCount)을 '약' 으로 보인다.
  const planKey = form ? JSON.stringify({ c: form.contacts, i: form.includeAdmin, d: parseDomains(domText), k: (data?.corps || []).map((x) => `${x.id}:${x.vcenters}`) }) : '';
  useEffect(() => {
    if (!form || !data) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      postJson('/tools/asset-mail/plan', { settings: { ...form, allowDomains: parseDomains(domText) } })
        .then((r) => { if (alive && r?.ok) setSrvPlan({ key: planKey, ...r }); }).catch(() => {});
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [planKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const corpIds = useMemo(() => new Set((data?.corps || []).map((c) => c.id)), [data]);
  const corpName = useMemo(() => new Map((data?.corps || []).map((c) => [c.id, c.name])), [data]);
  const corpOptions = useMemo(() => (data?.corps || []).map((c) => <option key={c.id} value={c.id}>{corpLabel(c)}</option>), [data]);
  const shown = useMemo(() => {
    const list = (form?.contacts || []).map((c, i) => ({ c, i }));
    const t = q.trim().toLowerCase();
    if (!t) return list;
    return list.filter(({ c }) => [c.name, c.email, corpName.get(c.corpId), SCOPE_TEXT[c.scope]].some((x) => String(x || '').toLowerCase().includes(t)));
  }, [form, q, corpName]);

  if (err && !data) return <ErrorBox error={err} />;
  if (!data || !form) return <Loading />;

  const st = data.status || {};
  const offsetMin = data.offsetMin ?? 540;
  const dirty = settingsDirty(form, data.settings);
  const est = planCount(form, data.corps, data.adminToDomains ?? data.adminTo);
  const pc = srvPlan && srvPlan.key === planKey ? srvPlan : est;
  const issues = form.contacts.map((c) => contactIssue(c, corpIds, form.allowDomains));
  const blocking = issues.filter((x) => x && !/지금 없는 법인/.test(x)).length;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const setContact = (i, patch) => setForm((f) => ({ ...f, contacts: f.contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const toggleDay = (i) => set('days', form.days.includes(i) ? form.days.filter((x) => x !== i) : [...form.days, i].sort((a, b) => a - b));

  const save = async () => {
    setBusy('save'); setMsg(null);
    try {
      // ⚠ putJson 은 400 · 409 를 던지지 않고 본문을 돌려준다 — ok 를 봐야 거절을 '저장했습니다' 로 읽지 않는다.
      const r = await putJson('/tools/asset-mail', { settings: { ...form, allowDomains: parseDomains(domText) }, rev });
      if (!r?.ok) { setMsg({ ok: false, text: r?.code === 'settings-changed' ? `${r.error} ‘새로 불러오기’ 를 누르면 지금 저장된 값으로 바뀝니다(이 화면에서 고친 것은 사라집니다).` : r?.error || r?.reason || '저장하지 못했습니다.', reload: r?.code === 'settings-changed' }); return; }
      setData((x) => ({ ...x, settings: r.settings, status: r.status })); setForm(JSON.parse(JSON.stringify(r.settings))); setRev(r.rev || ''); setDomText((r.settings.allowDomains || []).join(', '));
      setMsg({ ok: true, text: '저장했습니다.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const sendNow = async (corpId = null) => {
    const what = corpId ? `‘${corpName.get(corpId) || corpId}’ 법인 하나` : `전 법인(메일 약 ${pc.mails}통)`;
    if (!window.confirm(`${what}에 지금 보냅니다. 저장된 담당자에게 실제 메일이 나갑니다. 계속할까요?`)) return;
    setBusy('send'); setMsg(null);
    try {
      const r = await postJson('/tools/asset-mail/send', corpId ? { corpId } : {});
      if (!r?.ok) { setMsg({ ok: false, text: r?.error || '시작하지 못했습니다.' }); return; }
      setData((x) => ({ ...x, status: r.status }));
      setMsg({ ok: true, text: '보내기를 시작했습니다 — 아래 상태에서 진행을 볼 수 있습니다.' });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const stop = async () => {
    setBusy('stop');
    try { const r = await postJson('/tools/asset-mail/stop', {}); if (r?.status) setData((x) => ({ ...x, status: r.status })); setMsg({ ok: !!r?.ok, text: r?.ok ? '멈췄습니다(이미 보낸 메일은 되돌릴 수 없습니다).' : r?.error || '멈추지 못했습니다.' }); }
    catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const download = async () => {
    setBusy('dl'); setMsg(null);
    try { await postDownload('/tools/asset-mail/download', dl); setMsg({ ok: true, text: '압축 파일을 받았습니다.' }); }
    catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(''); }
  };
  const csvOut = async () => {
    try { await downloadFile('/tools/asset-mail/contacts.csv'); } catch (e) { setMsg({ ok: false, text: e.message }); }
  };
  const csvIn = async (file) => {
    if (!file) return;
    setCsvErrors([]); setMsg(null);
    try {
      const text = await file.text();
      const r = await postJson('/tools/asset-mail/contacts/parse', { text, allowDomains: parseDomains(domText) });
      if (!r?.ok) { setCsvErrors(r?.errors || [r?.error || 'CSV 를 읽지 못했습니다.']); return; }
      if (!window.confirm(`CSV 의 담당자 ${r.contacts.length}명으로 지금 목록(${form.contacts.length}명)을 바꿉니다. 저장을 눌러야 반영됩니다. 계속할까요?`)) return;
      set('contacts', r.contacts);
      setMsg({ ok: true, text: `CSV 에서 ${r.contacts.length}명을 읽었습니다 — 저장을 누르면 반영됩니다.` });
    } catch (e) { setMsg({ ok: false, text: e.message }); } finally { if (fileRef.current) fileRef.current.value = ''; }
  };

  const mail = st.mail || {};
  const mailWarn = !mail.enabled || !mail.configured ? '메일 발송이 꺼져 있거나 SMTP 가 설정되지 않았습니다 — 설정 › 메일 발송에서 먼저 켜십시오.'
    : mail.authStopped ? 'SMTP 인증 실패로 자동 발송이 멈춘 상태입니다 — 설정 › 메일 발송에서 계정을 고치십시오.'
      : mail.rateLimitPerHour > 0 && pc.mails > mail.rateLimitPerHour ? `한 회차 메일(약 ${pc.mails}통)이 시간당 한도(${mail.rateLimitPerHour}건)보다 많습니다 — 한도 안에서 기다렸다 보내므로 회차가 길어집니다.` : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <div className="card" style={{ minWidth: 0 }}>
        <div className="flex gap wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ minWidth: 0, flex: '1 1 420px' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>인프라 자산 주간 메일</div>
            <div style={NOTE}>법인(DataCenter)마다 VM · 가상화 호스트 · 물리 서버 · GPU · 스토리지 · 네트워크 장비 · IP 대장 · IP 스캔 · 백업 · 만료 점검 · 주간 변경 · 전력을 엑셀 13개로 만들어 압축 파일 하나로 묶고, 정한 요일 · 시각에 그 법인 담당자와 전체 법인 담당자에게 보냅니다. 법인에 vCenter 가 여럿이면 VM · 가상화 호스트 · IP 대장은 vCenter 마다 파일입니다. 하드웨어(iDRAC) 정보와 주소로 된 서버 이름은 판본이 ‘관리자’ 인 담당자에게만 들어갑니다.</div>
          </div>
          <div className="flex gap wrap" style={{ gap: 8 }}>
            <button className="tab active" type="button" onClick={save} disabled={!!busy || blocking > 0 || !dirty}>{busy === 'save' ? '저장 중…' : '저장'}</button>
            {running
              ? <button className="tab" type="button" onClick={stop} disabled={!!busy}>{busy === 'stop' ? '멈추는 중…' : '멈추기'}</button>
              : <button className="tab" type="button" onClick={() => sendNow(null)} disabled={!!busy || dirty || pc.mails === 0} title={dirty ? '바뀐 칸을 먼저 저장하세요(저장된 설정으로 보냅니다).' : '저장된 설정으로 지금 한 회차를 보냅니다(예약 회차 기록은 바꾸지 않습니다).'}>지금 보내기…</button>}
          </div>
        </div>
        {err && data && <div style={{ ...NOTE, marginTop: 8, color: 'var(--red)' }}>다시 불러오지 못했습니다 — {err.message || String(err)} (화면의 값은 그 전에 불러온 것입니다)</div>}
        {msg && <div style={{ ...NOTE, marginTop: 8, color: msg.ok ? 'var(--green)' : 'var(--red)' }}>{msg.text}{msg.reload && <> <button className="tab" type="button" onClick={() => { setMsg(null); load(); }}>새로 불러오기</button></>}</div>}
        {mailWarn && <div style={{ ...NOTE, marginTop: 6, color: 'var(--amber)' }}>{mailWarn}</div>}
        {st.loadError && <div style={{ ...NOTE, marginTop: 6, color: 'var(--red)' }}>설정 파일을 읽지 못해 저장 · 정기 발송을 멈췄습니다 — 서비스 점검에서 확인하십시오.</div>}
        {st.stateError && <div style={{ ...NOTE, marginTop: 6, color: 'var(--red)' }}>상태 파일(asset-mail-state.json · asset-mail-run-state.json — 처리한 회차 · 기록 · 진행 표지)을 읽지 못해 발송을 멈췄습니다 — 같은 회차를 두 번 보내지 않게. 읽히면 다시 엽니다.</div>}
        {st.edge && <div style={{ ...NOTE, marginTop: 6, color: 'var(--amber)' }}>이 포탈은 엣지입니다 — 메일은 메인 포탈만 보냅니다.</div>}
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 14, minWidth: 0 }}>
        <div className="card" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 10 }}>일정</div>
          <label className="flex" style={{ gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} /> 주간 메일 켜기
          </label>
          <div className="flex gap wrap" style={{ gap: 6, marginBottom: 10 }}>
            {DAY_LABELS.map((l, i) => (
              <button key={l} type="button" className={`tab${form.days.includes(i) ? ' active' : ''}`} onClick={() => toggleDay(i)} aria-pressed={form.days.includes(i)}>{l}</button>
            ))}
          </div>
          <div className="flex gap wrap" style={{ gap: 10, alignItems: 'center', marginBottom: 10 }}>
            <span className="muted" style={{ fontSize: 12 }}>시각(포탈 시각)</span>
            <input className="input" type="time" value={form.time} onChange={(e) => set('time', e.target.value)} style={{ width: 140, minWidth: 0 }} aria-label="보내는 시각" />
          </div>
          <label className="flex" style={{ gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <input type="checkbox" checked={form.includeAdmin} onChange={(e) => set('includeAdmin', e.target.checked)} />
            통합 관리자(설정 › 메일 발송의 기본 받는 사람 {data.adminTo}명)를 전체 법인 담당자(관리자 판본)로 포함
          </label>
          <label className="flex" style={{ gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <input type="checkbox" checked={form.vmLive} onChange={(e) => set('vmLive', e.target.checked)} />
            VM 파일에 실시간 보강(UUID · NIC · 생성일 — 법인마다 vCenter 에 한 번 조회)
          </label>
          <div style={{ ...NOTE, marginTop: 8 }}>
            보내는 때 {form.enabled ? `매주 ${daysText(form.days)} ${form.time}` : '꺼짐'} · 다음 발송 {(st.next || []).length ? st.next.map((x) => slotText(x, offsetMin)).join(' · ') : '없음'}<br />
            켜거나 요일 · 시각을 바꾸면 오늘 이미 지난 시각은 보내지 않습니다. 포탈이 꺼져 있어 놓친 회차는 몰아서 보내지 않습니다.
          </div>
        </div>

        <div className="card" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>받는 사람 요약</div>
          <div style={NOTE}>
            보낼 법인 <b>{pc.corps}</b>곳 / {data.corps.length}곳 · 한 회차 메일 약 <b>{pc.mails}</b>통(법인 × 판본 + 전 법인 요약 {pc.summary}통 · 첨부가 {data.limits?.partMb}MB 를 넘는 법인은 조각마다 한 통 더)<br />
            법인 담당자가 없는 법인 {pc.withoutOwn}곳 — 이 법인들은 전체 법인 담당자만 받습니다.
            {st.plan?.unknownCorpContacts ? <><br /><span style={{ color: 'var(--amber)' }}>지금 없는 법인(지워졌거나 DataCenter 지정이 바뀜)을 가리키는 담당자 {st.plan.unknownCorpContacts}명은 보내지 않습니다.</span></> : null}
            {data.corps.some((c) => !c.dc) ? <><br />DataCenter 에 지정되지 않은 vCenter 는 혼자 한 법인으로 보냅니다 — 스토리지 · 네트워크 · IP 스캔처럼 DataCenter 로 고르는 장비는 그 파일에 없습니다(설정 › DataCenter 에서 지정).</> : null}
          </div>
          <div style={{ fontWeight: 700, margin: '12px 0 6px' }}>압축 파일 내려받기(보내지 않음)</div>
          <div className="flex gap wrap" style={{ gap: 8, alignItems: 'center' }}>
            <Select className="select" value={dl.corpId} onChange={(e) => setDl((d) => ({ ...d, corpId: e.target.value }))} aria-label="법인" style={{ minWidth: 0, maxWidth: '100%' }}>
              {corpOptions}
            </Select>
            <Select className="select" value={dl.edition} sort={false} onChange={(e) => setDl((d) => ({ ...d, edition: e.target.value }))} aria-label="판본">
              <option value="normal">일반 판본</option><option value="admin">관리자 판본</option>
            </Select>
            <button className="tab" type="button" onClick={download} disabled={!!busy || running || !dl.corpId || !canCsv()} title={!canCsv() ? CSV_DENIED_NOTE : running ? '메일 회차가 진행 중입니다 — 끝난 뒤에 받으십시오.' : '그 법인의 엑셀을 지금 만들어 압축 파일로 받습니다(법인 하나에 수십 초).'}>{busy === 'dl' ? '만드는 중…' : '내려받기'}</button>
            <button className="tab" type="button" onClick={() => sendNow(dl.corpId)} disabled={!!busy || running || dirty || !dl.corpId} title="이 법인 하나만 지금 보냅니다(전 법인 요약은 보내지 않습니다).">이 법인만 보내기…</button>
          </div>
          <div style={{ ...NOTE, marginTop: 6 }}>메일과 같은 파일입니다. 내려받기는 첨부 상한 없이 파일 전부를 한 압축 파일에 담습니다. 메일 회차가 도는 동안에는 받을 수 없습니다.</div>
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div className="flex gap wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <div style={{ fontWeight: 700 }}>담당자 — 받는 사람 ({form.contacts.length}명)</div>
          <div className="flex gap wrap" style={{ gap: 8, alignItems: 'center' }}>
            <input className="input" placeholder="이름 · 메일 · 법인 검색" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 0, width: 200 }} aria-label="담당자 검색" />
            <button className="tab" type="button" onClick={() => set('contacts', [...form.contacts, newContact('corp', data.corps[0]?.id || '')])} disabled={form.contacts.length >= (data.limits?.contacts || 500)}>법인 담당자 추가</button>
            <button className="tab" type="button" onClick={() => set('contacts', [...form.contacts, newContact('all')])} disabled={form.contacts.length >= (data.limits?.contacts || 500)}>전체 법인 담당자 추가</button>
            <button className="tab" type="button" onClick={() => fileRef.current?.click()} disabled={!canCsv()} title={canCsv() ? '머리글: 묶음,법인,이름,메일,역할,판본,사용' : CSV_DENIED_NOTE}>CSV 올리기</button>
            <button className="tab" type="button" onClick={csvOut} disabled={!canCsv()} title={canCsv() ? '' : CSV_DENIED_NOTE}>CSV 내려받기</button>
            <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={(e) => csvIn(e.target.files?.[0])} />
          </div>
        </div>
        <div style={{ ...NOTE, marginBottom: 8 }}>
          <b>전체 법인</b> 담당자는 모든 법인의 압축 파일과 전 법인 요약을 받고, <b>법인</b> 담당자는 그 법인 압축 파일만 받습니다. 판본 ‘관리자’ 는 하드웨어(iDRAC) 정보가 든 파일을 받습니다.
          같은 사람이 같은 법인에서 관리자 · 일반 둘 다면 관리자 판본 한 통만 받습니다.
        </div>
        {csvErrors.length > 0 && <div style={{ ...NOTE, color: 'var(--red)', marginBottom: 8 }}>CSV 를 반영하지 않았습니다 — {csvErrors.slice(0, 10).join(' · ')}{csvErrors.length > 10 ? ` 외 ${csvErrors.length - 10}개` : ''}</div>}
        {form.contacts.length ? (
          <STable minWidth={880} style={{ fontSize: 12.5 }}>
            <thead><tr><th>묶음</th><th>법인</th><th>이름</th><th>메일</th><th>역할</th><th>판본</th><th>사용</th><th data-nosort>{''}</th></tr></thead>
            <tbody>
              {shown.map(({ c, i }) => (
                <tr key={c.id || `new-${i}`}>
                  <td data-sort={c.scope}>
                    <Select className="select" value={c.scope} sort={false} onChange={(e) => setContact(i, { scope: e.target.value, corpId: e.target.value === 'corp' ? (c.corpId || data.corps[0]?.id || '') : '' })} aria-label="묶음" style={{ width: 104, minWidth: 0 }}>
                      <option value="corp">법인</option><option value="all">전체 법인</option>
                    </Select>
                  </td>
                  <td data-sort={corpName.get(c.corpId) || ''} style={{ minWidth: 0 }}>
                    {c.scope === 'corp' ? (
                      <Select className="select" value={c.corpId} onChange={(e) => setContact(i, { corpId: e.target.value })} aria-label="법인" style={{ width: 180, minWidth: 0, maxWidth: '100%' }}>
                        {!corpIds.has(c.corpId) && <option value={c.corpId}>{c.corpId ? `(지금 없음) ${c.corpId}` : '법인을 고르세요'}</option>}
                        {corpOptions}
                      </Select>
                    ) : <span className="muted">모든 법인</span>}
                  </td>
                  <td data-sort={c.name}><input className="input" value={c.name} maxLength={data.limits?.name || 60} onChange={(e) => setContact(i, { name: e.target.value })} aria-label="이름" style={{ width: 110, minWidth: 0 }} /></td>
                  <td data-sort={c.email}>
                    <input className="input" value={c.email} onChange={(e) => setContact(i, { email: e.target.value })} aria-label="메일" style={{ width: 190, minWidth: 0 }} />
                    {issues[i] && <div style={{ fontSize: 11, color: /지금 없는/.test(issues[i]) ? 'var(--amber)' : 'var(--red)' }}>{issues[i]}</div>}
                  </td>
                  <td data-sort={c.role}>
                    <Select className="select" value={c.role} sort={false} onChange={(e) => setContact(i, { role: e.target.value })} aria-label="역할" style={{ width: 92, minWidth: 0 }}>
                      {Object.entries(ROLE_TEXT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </Select>
                  </td>
                  <td data-sort={c.edition}>
                    <Select className="select" value={c.edition} sort={false} onChange={(e) => setContact(i, { edition: e.target.value })} aria-label="판본" style={{ width: 92, minWidth: 0 }}>
                      {Object.entries(EDITION_TEXT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </Select>
                  </td>
                  <td data-sort={c.enabled === false ? 0 : 1}><input type="checkbox" checked={c.enabled !== false} onChange={(e) => setContact(i, { enabled: e.target.checked })} aria-label="사용" /></td>
                  <td><button className="tab" type="button" onClick={() => set('contacts', form.contacts.filter((_, j) => j !== i))} aria-label={`${c.email || '담당자'} 지우기`}>지우기</button></td>
                </tr>
              ))}
            </tbody>
          </STable>
        ) : <div style={NOTE}>담당자가 없습니다 — ‘법인 담당자 추가’ 또는 ‘CSV 올리기’ 로 시작하십시오.</div>}
        <div className="flex gap wrap" style={{ gap: 8, alignItems: 'center', marginTop: 10 }}>
          <span className="muted" style={{ fontSize: 12 }}>허용 도메인(비우면 모두 허용 · 쉼표 구분)</span>
          <input className="input" value={domText} onChange={(e) => { setDomText(e.target.value); set('allowDomains', parseDomains(e.target.value)); }}
            placeholder="example.com" style={{ minWidth: 0, width: 260 }} aria-label="허용 도메인" />
        </div>
        {blocking > 0 && <div style={{ ...NOTE, color: 'var(--red)', marginTop: 6 }}>고칠 칸이 {blocking}개 있어 저장할 수 없습니다.</div>}
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>압축 파일에 담을 엑셀</div>
        <STable minWidth={760} style={{ fontSize: 12.5 }}>
          <thead><tr><th data-nosort>담기</th><th>파일</th><th>내용</th><th>출처(포탈 메뉴)</th><th>관리자 판본에만</th></tr></thead>
          <tbody>
            {data.files.map((f) => (
              <tr key={f.key}>
                <td><input type="checkbox" checked={form.files[f.key] !== false} disabled={f.fixed} onChange={(e) => set('files', { ...form.files, [f.key]: e.target.checked })} aria-label={`${f.name} 담기`} /></td>
                <td style={{ whiteSpace: 'nowrap', fontFamily: 'var(--mono)' }}>{f.name}</td>
                <td style={{ whiteSpace: 'normal' }}>{f.label}</td>
                <td style={{ whiteSpace: 'normal' }} className="muted">{f.src || '—'}</td>
                <td style={{ whiteSpace: 'normal', color: f.adminParts ? 'var(--amber)' : undefined }}>{f.adminParts || '—'}</td>
              </tr>
            ))}
          </tbody>
        </STable>
        <div style={{ ...NOTE, marginTop: 8 }}>
          못 읽은 자료는 0 이나 지난주 값으로 채우지 않고 00 목차와 메일 본문에 ‘못 읽음’ 으로 적습니다. 압축 파일이 메일 첨부 상한({data.limits?.partMb}MB)을 넘으면 여러 조각으로 나눠 한 통씩 보내고(00 목차는 조각마다),
          파일 하나가 상한보다 크면 그 파일은 빼고 본문에 밝힙니다. 주간 변경은 최근 {data.limits?.changeDays}일, 백업 안 된 VM 기준은 {data.limits?.staleBackupDays}일입니다.
        </div>
      </div>

      <div className="card" style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>상태 · 최근 기록</div>
        {st.running && <div style={{ ...NOTE, color: 'var(--accent)', marginBottom: 8 }}>{runningText(st.running)}</div>}
        {st.blocked && <div style={{ ...NOTE, color: 'var(--amber)', marginBottom: 8 }}>{blockedText(st.blocked, offsetMin)}</div>}
        <div style={NOTE}>마지막 발송 {st.lastSentAt ? slotText(st.lastSentAt, offsetMin) : '없음'}{st.lastError ? ` · 마지막 오류 ${st.lastError.message}` : ''}</div>
        {(st.history || []).length ? (
          <STable minWidth={640} style={{ fontSize: 12, marginTop: 8 }}>
            <thead><tr><th>시각</th><th>종류</th><th>결과</th><th>내용</th></tr></thead>
            <tbody>
              {st.history.map((h, i) => (
                <tr key={`${h.at}-${i}`}>
                  <td style={{ whiteSpace: 'nowrap' }} data-sort={h.at}>{slotText(h.at, offsetMin)}</td>
                  <td>{h.kind === 'manual' ? `지금 보내기${h.by ? ` (${h.by})` : ''}` : '예약'}</td>
                  <td style={{ color: STATE_TONE[h.state] }}>{STATE_TEXT[h.state] || h.state}</td>
                  <td style={{ whiteSpace: 'normal' }}>
                    {historyText(h)}
                    {Array.isArray(h.perCorp) && h.perCorp.some((c) => c.bad || c.failed || c.skipped) && (
                      <div className="muted" style={{ fontSize: 11 }}>
                        {h.perCorp.filter((c) => c.bad || c.failed || c.skipped).slice(0, 8).map((c) => `${c.name}${c.skipped ? ` — ${c.skipped}` : ''}${c.failed ? ` — 못 보냄 ${c.failed}` : ''}${c.bad ? ` — 못 읽은 파일 ${c.bad}` : ''}`).join(' · ')}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </STable>
        ) : <div style={{ ...NOTE, marginTop: 6 }}>기록 없음</div>}
        <div style={{ ...NOTE, marginTop: 8 }}>기록에는 주소를 남기지 않습니다(통 수만). 메일별 결과는 설정 › 메일 발송의 발송 기록에서 봅니다.</div>
      </div>
    </div>
  );
}
