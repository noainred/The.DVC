import React, { useState } from 'react';
import { postJson } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { whenText, fpShort, leftText, resultOf, inboxKpis, decisionText } from './writeText.js';

const ITEM = { ok: 'ak-ok', info: '', warn: 'ak-warn', block: 'ak-bad' };

/** 연동 키 — ‘승인 대기’ · ‘쓰기 기록’ 탭(시안 ③). view: 'pending' = 카드 + 대기 표 + 최근 기록 · 'log' = 카드 + 기록 전부. */
function WriteInbox({ data, view, actions, reload }) {
  const [busy, setBusy] = useState([]);   // 처리 중인 요청 id 들 — 하나만 두면 둘째를 누를 때 첫째 단추가 먼저 풀린다
  const [msg, setMsg] = useState(null);
  const now = data.now;
  const label = (k) => actions.find((a) => a.key === k)?.label || k || '—';
  const decide = async (p, what) => {
    setBusy((b) => [...b, p.id]); setMsg(null);
    try {
      const r = await postJson(`/admin/api-keys/requests/${p.id}/${what}`, what === 'approve' ? { precheckAt: p.precheckAt } : {});
      setMsg(decisionText(r, what, `${p.vmName} ${label(p.action)}`));
    } catch (e) { setMsg({ tone: 'bad', text: String(e.message || e) }); }
    await reload();
    setBusy((b) => b.filter((x) => x !== p.id));
  };
  const LIMIT = view === 'pending' ? 20 : 0;
  return (
    <>
      <div className="ak-kpis">
        {inboxKpis(data, now).map((k) => (
          <div className="ak-kpi" key={k.label}><div className="ak-dim" style={{ fontWeight: 700 }}>{k.label}</div><b className={k.tone ? `ak-${k.tone}` : ''}>{k.value}</b><div className="ak-soft" style={{ fontSize: 13 }}>{k.sub}</div></div>
        ))}
      </div>
      {msg ? <div className={`ak-res ak-${msg.tone}`} role="status">{msg.text}</div> : null}
      {view === 'pending' ? (
        <section className="ak-sec">
          <div className="ak-head" style={{ gap: 10 }}><h2>승인 대기</h2><span className="ak-dim">승인하면 지금 포탈의 실행 경로로 넘어갑니다 · 답이 없으면 접수 24시간 뒤 만료(실행하지 않음)</span></div>
          <STable className="ak-t" minWidth={880}>
            <thead><tr>
              <th scope="col" style={{ width: '8.5%' }}>요청 시각</th><th scope="col" style={{ width: '16.5%' }}>키 · 지문</th><th scope="col" style={{ width: '11.5%' }}>동작</th><th scope="col" style={{ width: '19%' }}>대상</th>
              <th scope="col" style={{ width: '20%' }}>사전 점검</th><th scope="col" style={{ width: '8.5%' }}>남은 시간</th><th scope="col" style={{ width: '16%' }} data-nosort>처리</th>
            </tr></thead>
            <tbody>
              {!data.pending.length ? <tr><td colSpan={7} className="ak-dim">승인을 기다리는 요청이 없습니다.</td></tr> : data.pending.map((p) => {
                const left = leftText(p.expiresAt, now);
                const lock = !p.canDecide ? '이 vCenter 가 내 쓰기 범위에 없어 승인하거나 거절할 수 없습니다.' : '';
                return (
                  <tr key={p.id}>
                    <th scope="row" data-sort={p.at}><span className="mono">{whenText(p.at, now)}</span></th>
                    <td data-sort={p.keyName}>{p.keyName}<br /><span className="mono" style={{ color: 'var(--text-dim)' }}>{fpShort(p.fp)} · {p.ip || '—'}</span></td>
                    <td><b>{label(p.action)}</b></td>
                    <td data-sort={`${p.vcenterId} ${p.vmName}`}><span className="mono">{p.vcenterId}</span><br />{p.vmName} · 잡 {p.jobName}</td>
                    <td data-sort={p.blocked ? 1 : 0}>
                      {p.changed ? <div className="ak-warn">접수 때와 달라졌습니다</div> : null}
                      {p.precheck.map((i, n) => <div key={n} className={ITEM[i.state] || ''}>{i.text}</div>)}
                    </td>
                    <td data-sort={p.expiresAt}><span className={`mono${left.soon ? ' ak-warn' : ''}`}>{left.text}</span></td>
                    <td>
                      <div className="ak-btns" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <button type="button" className="ak-btn pri sm" disabled={!!lock || busy.includes(p.id)} title={lock || undefined} onClick={() => decide(p, 'approve')}>승인</button>
                        <button type="button" className="ak-btn sm" disabled={!!lock || busy.includes(p.id)} title={lock || undefined} onClick={() => decide(p, 'reject')}>거절</button>
                      </div>
                      {lock ? <div className="ak-dim">쓰기 범위 밖</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
          <p className="ak-dim" style={{ margin: 0 }}>승인 · 거절은 그 vCenter 가 쓰기 범위에 있는 admin 계정이 합니다(백업 · 복제 실행의 지금 게이트와 같음). 사전 점검은 승인 순간에 한 번 더 돕니다 — 접수 때와 달라졌으면 그 사실을 보이고 실행하지 않습니다.</p>
        </section>
      ) : null}
      <section className="ak-sec">
        <div className="ak-head" style={{ gap: 10 }}><h2>쓰기 기록 — 최근</h2><span className="ak-dim">감사 로그와 같은 줄 · 거절된 요청도 남습니다</span></div>
        <STable className="ak-t" minWidth={880} limit={LIMIT}>
          <thead><tr>
            <th scope="col" style={{ width: '10%' }}>시각</th><th scope="col" style={{ width: '17%' }}>키 · 지문</th><th scope="col" style={{ width: '10%' }}>출처 IP</th>
            <th scope="col" style={{ width: '14%' }}>동작</th><th scope="col" style={{ width: '27%' }}>대상</th><th scope="col" style={{ width: '22%' }}>결과</th>
          </tr></thead>
          <tbody>
            {!data.log.length ? <tr><td colSpan={6} className="ak-dim">쓰기 요청이 아직 없습니다.</td></tr> : data.log.map((l) => {
              const r = resultOf(l, now);
              return (
                <tr key={l.id}>
                  <th scope="row" data-sort={l.at}><span className="mono">{whenText(l.at, now, true)}</span></th>
                  <td data-sort={l.keyName}>{l.keyName} <span className="mono" style={{ color: 'var(--text-dim)' }}>{fpShort(l.fp)}</span></td>
                  <td><span className="mono">{l.ip || '—'}</span></td>
                  <td>{label(l.action)}</td>
                  <td data-sort={`${l.vcenterId} ${l.target}`}>{l.vcenterId || l.target ? <>{l.vcenterId ? <span className="mono">{l.vcenterId}</span> : null}{l.vcenterId && l.target ? ' · ' : ''}{l.target}</> : '—'}</td>
                  <td><span className={`ak-res ak-${r.tone}`}>{r.text}</span>{l.note ? <div className="ak-dim">{l.note}</div> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </STable>
        {LIMIT && data.log.length > LIMIT ? <p className="ak-dim" style={{ margin: 0 }}>{data.log.length}건 중 {LIMIT}건 — 나머지는 ‘쓰기 기록’ 탭에 있습니다.</p> : null}
      </section>
    </>
  );
}

/** 읽는 중 · 못 읽음까지 — 두 화면(설정 › 연동 키 · 운영 작업 › 연동 요청 승인)이 이것을 그린다. key={view}: 탭을 바꾸면 앞 탭의 처리 문구를 지운다. */
export function WriteInboxView({ inbox, error, view, reload }) {
  return (
    <>
      {error ? <ErrorBox error={error} /> : null}
      {inbox ? <WriteInbox key={view} data={inbox} view={view} actions={inbox.actions || []} reload={reload} /> : error ? null : <Loading />}
    </>
  );
}
