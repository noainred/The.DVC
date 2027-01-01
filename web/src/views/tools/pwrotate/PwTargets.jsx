/** 대상 — 무엇을 어느 통로로 바꿀 수 있는지(법인 · 종류 · AD · 통로 · 실행 위치) + 종류 지정 + 추가 물리 서버(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { fetchJson, httpInfoFor, postJson, sendJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { AD_LABEL, ALT_HELP, ALT_LABEL, CHANNEL_LABEL, altTone, OP_KINDS, execLabel, fmtTs, parseExtraLines, rowStatus, rowWhy } from './pwText.js';
import { SEEN, extraStop, gapsNote, readFailText, realLines, removedNote, statusTitle } from './pwTabsText.js';
import { ActMsg, Badge, Kpi, MovedNote, NAME_CELL, Note, OTP_NEED, OtpField, ReadFail, StaleNote, TWIN_HELP, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 100;

export default function PwTargets({ status, onNew }) {
  const labels = status.labels;
  const [kind, setKind] = useState('os');
  // 답과 오류에 **그 종류**를 함께 적는다 — 종류를 바꾸면 앞 종류의 표도 오류도 지금 종류의 것처럼 보이지 않는다. 종류 단추 · 새로고침 줄은 오류 · 읽는 중에도 그대로 둔다(예전에는 한 번 실패하면 줄째 사라져 다른 종류로 갈 수도 다시 읽을 수도 없었다 — 반증 secweb-7).
  const [got, setGot] = useState(null);         // { kind, r }
  const [failed, setFailed] = useState(null);   // { kind, text }
  const data = got?.kind === kind ? got.r : null;
  const err = failed?.kind === kind ? failed.text : '';
  const [extra, setExtra] = useState([]);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    Promise.all([fetchJson('/admin/pwrotate/targets', { kind }), fetchJson('/admin/pwrotate/extra-targets')])
      .then(([t, x]) => { if (my === seq.current) { setGot({ kind, r: t }); setExtra(x.rows || []); setFailed(null); } }).catch((e) => { if (my === seq.current) setFailed({ kind, text: e.message || '대상 목록을 읽지 못했습니다' }); });
  }, [kind, tick]);
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [lines, setLines] = useState('');
  const [corp, setCorp] = useState('');
  const [otp, setOtp] = useState('');
  const act = useAct();
  const [at, setAt] = useState('top');   // 결과 문구를 보일 자리 = 누른 자리: 표 위(종류 지정) · 아래 상자(추가 물리 서버)
  const ready = otpReady(otp, status.authEnabled);
  const lock = (title) => ({ disabled: !!act.busy || !ready, title: ready ? title : OTP_NEED });

  const facets = useMemo(() => facetState({
    rows: (data?.rows || []).filter((r) => (only === 'nochannel' ? r.channel === 'none' : only === 'ok' ? r.channel !== 'none' : only === 'joined' ? r.ad === 'joined' : only === 'unjoined' ? r.ad === 'unjoined' : only === 'noalt' ? (r.channel !== 'none' && r.alt === 'none') : true)).map((r) => ({ ...r, datacenterId: r.corpName })),
    dcSel, typeSel, query: q, dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, labels.kind[r.kind], r.noChannelText, r.vmFolder, r.adDc, r.twin?.name],
  }), [data, only, dcSel, typeSel, q, labels]);

  const all = data?.rows || [];
  const n = (f) => all.filter(f).length;
  const reload = () => { if (!data) setFailed(null); setTick((x) => x + 1); };
  const canMark = (r) => !!r.marked || /unknown$/.test(r.kind);
  const gaps = gapsNote(data?.gaps, kind);
  const mark = (key, k) => { setAt('top'); return act.run('mark', () => postJson('/admin/pwrotate/marks', { otp, key, kind: k }), k ? '종류를 지정했습니다.' : '종류 지정을 풀었습니다.').then(() => { setOtp(''); reload(); }); };
  const addExtra = async () => {
    setAt('extra');
    const p = parseExtraLines(lines, corp); const stop = extraStop(p);
    if (stop) { act.setMsg({ ok: false, text: stop }); return; }   // 보내지 않는다 — OTP 도 그대로 남는다
    const r = await act.run('extra', () => postJson('/admin/pwrotate/extra-targets', { otp, servers: p.servers }), (x) => `${x.added}대를 넣었습니다.`);
    setOtp(''); if (r?.ok) { setLines((now) => (now === lines ? '' : now)); reload(); }   // 답을 기다리는 사이 이어 적은 글은 지우지 않는다
    else if (r?.reason) act.setMsg({ ok: false, text: realLines(r.reason, p.lines) });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {/* 켜진 종류를 다시 누르면 아무 일도 없다(v3.141 2차 E-3 재현: 다시 읽지 않는데 표만 비워 ‘읽는 중’ 에서 멈췄다) */}
      <div data-pw-kinds="" style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <div style={rowStyle}>{OP_KINDS.map(([k, label]) => <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} onClick={() => { if (k === kind) return; setKind(k); setTypeSel(new Set()); setPicked(new Set()); setOnly(''); }}>{label}</button>)}</div>
        <div style={rowStyle}>
          <button type="button" className="btn" onClick={reload}>새로고침</button>
          <button type="button" className="login-btn" disabled={!picked.size} title={picked.size ? undefined : '표에서 서버를 먼저 고르세요'} onClick={() => onNew({ kind, keys: [...picked], label: '' })} style={{ minHeight: 34, width: 'auto', padding: '0 14px' }}>고른 {picked.size}대로 회차 만들기</button>
        </div>
      </div>
      {/* 넣으려고 적어 둔 서버 목록이 있으면 페이지를 새로 고치는 안내 카드를 쓰지 않는다 */}
      {data ? <StaleNote error={err} /> : err ? <ReadFail message={lines.trim() ? readFailText('대상 목록을 읽지 못했습니다.', httpInfoFor(err) || { message: err }) : err} onRetry={reload} /> : <div className="card muted">대상 목록을 읽는 중…</div>}
      {data ? <>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
        <Kpi label="전체" value={all.length.toLocaleString()} onClick={() => setOnly('')} on={!only} />
        <Kpi label="통로 있음" value={n((r) => r.channel !== 'none').toLocaleString()} tone="green" onClick={() => setOnly(only === 'ok' ? '' : 'ok')} on={only === 'ok'} />
        <Kpi label="통로 없음" value={n((r) => r.channel === 'none').toLocaleString()} tone="amber" onClick={() => setOnly(only === 'nochannel' ? '' : 'nochannel')} on={only === 'nochannel'} />
        {kind === 'os' ? <Kpi label="AD 가입" value={n((r) => r.ad === 'joined').toLocaleString()} onClick={() => setOnly(only === 'joined' ? '' : 'joined')} on={only === 'joined'} /> : null}
        {kind === 'os' ? <Kpi label="AD 미가입" value={n((r) => r.ad === 'unjoined').toLocaleString()} onClick={() => setOnly(only === 'unjoined' ? '' : 'unjoined')} on={only === 'unjoined'} /> : null}
        {kind !== 'idrac' ? <Kpi label="다른 경로 못 찾음" value={n((r) => r.channel !== 'none' && r.alt === 'none').toLocaleString()} tone="amber" meta="잠기면 현장 접근이 필요할 수 있습니다" onClick={() => setOnly(only === 'noalt' ? '' : 'noalt')} on={only === 'noalt'} /> : null}
        {kind === 'os' ? <Kpi label="AD 모름" value={n((r) => r.ad === 'unknown').toLocaleString()} meta="AD 연결에서 목록을 읽으면 채워집니다" /> : null}
      </div>
      {gaps ? <Note tone={gaps.warn ? 'amber' : undefined}>{gaps.text}</Note> : null}
      <div style={boxStyle}>
        <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
          onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
          onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 사유 · 폴더" />
        <div style={{ ...rowStyle, margin: '8px 0', alignItems: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => setPicked((p) => new Set([...p, ...facets.shown.filter((r) => r.channel !== 'none').map((r) => r.key)]))}>보이는 서버 중 통로 있는 것 모두 고르기</button>
          <button type="button" className="btn" disabled={!picked.size} title={picked.size ? undefined : '고른 서버가 없습니다'} onClick={() => setPicked(new Set())}>고르기 비우기</button>
          {/* '종류 지정' 단추는 표 안에 있고 OTP 칸은 표 아래 상자에만 있었다(v3.141 F-16 — 재현: 단추 y=726 · 칸 y=8125). 같은 값을 여기서도 넣는다 */}
          {kind === 'os' && status.authEnabled && all.some(canMark) ? <OtpField value={otp} onChange={setOtp} label="OTP 코드(종류 지정 · 동작마다 새 코드)" /> : null}
          {/* 종류 지정은 거절만 보이는 자리로 옮긴다 — 되면 누른 줄의 종류가 바뀌어 보인다(표를 따라 여러 줄을 지정하는 사람을 위로 끌고 가지 않는다) */}
          {at === 'top' && act.msg && !act.msg.ok ? <div {...SEEN}><ActMsg msg={act.msg} /></div> : <ActMsg msg={at === 'top' ? act.msg : null} />}
        </div>
        <STable minWidth={1280} limit={SHOW_LIMIT}>
          <thead><tr><th data-nosort="">선택</th><th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>통로</th>{kind === 'os' ? <th title={TWIN_HELP}>같은 서버</th> : null}<th>AD</th><th>실행 위치</th><th>비밀번호 상태</th><th title={ALT_HELP}>다른 경로</th><th>마지막 변경</th><th data-nosort="">종류 지정</th></tr></thead>
          <tbody>
            {facets.shown.map((r) => {
              const st = rowStatus(r, labels.state);
              return (
                <tr key={r.key}>
                  <td><input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={() => setPicked((p) => toggleIn(p, r.key))} /></td>
                  <td data-sort={r.name || ''} style={NAME_CELL}>{r.name}</td><td style={{ overflowWrap: 'anywhere' }}>{r.ip || '—'}</td><td>{r.corpName}</td><td>{labels.kind[r.kind] || r.kind}{r.marked ? <span title="게스트 OS 를 읽은 값이 아니라 사람이 지정한 종류입니다"> <Badge tone="amber">사람 지정</Badge></span> : null}</td>
                  <td data-pw-channel="" style={{ minWidth: 160, maxWidth: 190, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.channel === 'none' ? <span style={{ color: 'var(--amber)' }}>{r.noChannelText || '통로 없음'}</span> : <Badge tone="green">{CHANNEL_LABEL[r.channel] || r.channel}</Badge>}</td>
                  {/* 같은 서버(시안 ⑫ — 사용자 결정 '별도 열'): 짝이 있으면 배지 + 짝 이름, 없으면 '—'(정렬에서 항상 뒤) */}
                  {kind === 'os' ? <td data-pw-twin="" data-sort={r.twin?.key ? (r.twin.name || r.twin.key) : ''} style={{ minWidth: 200, maxWidth: 260, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.twin?.key ? <><Badge tone="blue" title={TWIN_HELP}>같은 서버</Badge> {r.twin.name || r.twin.key}</> : <span className="muted">—</span>}</td> : null}
                  <td>{AD_LABEL[r.ad] || '모름'}{r.adDc ? ' · DC' : ''}{r.laps ? ' · LAPS' : ''}</td>
                  <td>{execLabel(r.exec)}</td>
                  {/* 까닭은 상태 옆에 적는다(시안 '대상' 표의 상태 칸) — 통로 없음의 까닭은 '통로' 칸에 이미 있다 */}
                  <td data-sort={st.k} style={{ minWidth: 130, maxWidth: 240, whiteSpace: 'normal', overflowWrap: 'anywhere' }}><Badge tone={st.tone} title={statusTitle(st, labels.reason)}>{st.label}</Badge>{st.reason && st.k !== 'nochannel' ? <div className="muted" style={{ fontSize: 11 }}>{rowWhy(labels.reason, st.reason, st.k === 'queued')}</div> : null}<MovedNote moved={r.moved} /></td>
                  <td data-sort={r.alt || ''}>{r.alt ? <Badge tone={altTone(r.alt)}>{ALT_LABEL[r.alt] || r.alt}</Badge> : '—'}</td>
                  <td data-sort={r.ledger?.changedAt ?? ''}>{fmtTs(r.ledger?.changedAt)}</td>
                  <td>{r.marked ? (
                    <button type="button" className="btn" style={{ fontSize: 11 }} {...lock('사람이 지정한 종류를 지웁니다 — 읽은 값(또는 ‘종류 모름’)으로 돌아갑니다')} onClick={() => mark(r.key, '')}>지정 풀기</button>
                  ) : canMark(r) ? (
                    <span style={rowStyle}>
                      <button type="button" className="btn" style={{ fontSize: 11 }} {...lock()} onClick={() => mark(r.key, 'linux')}>Linux</button>
                      <button type="button" className="btn" style={{ fontSize: 11 }} {...lock()} onClick={() => mark(r.key, 'windows')}>Windows</button>
                    </span>
                  ) : null}</td>
                </tr>
              );
            })}
          </tbody>
        </STable>
        {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 법인 · 종류 · 검색으로 좁히세요.</Note> : null}
        {!facets.shown.length ? <Note>조건에 맞는 서버가 없습니다.</Note> : null}
        {kind === 'os' ? <Note>‘같은 서버’ 는 두 줄 모두 대상으로 둡니다. 두 통로를 동시에 바꾸지 않습니다 — 먼저 닿은 통로가 바꾸고, 나중 통로는 자기 기존 값 후보로만 들어가 봅니다(다른 통로의 값은 넘겨 쓰지 않습니다).</Note> : null}
        <Note>VM 은 vCenter 의 게스트 작업(VMware Tools)으로, 물리 Linux 는 SSH 로, ESXi 는 vCenter 를 거쳐, iDRAC 은 Redfish 로 바꿉니다. 물리 Windows 는 WinRM(HTTPS · NTLM — 포트는 설정 탭)으로 바꿉니다. 서버의 WinRM 인증서를 먼저 승인해야 하고, HTTPS 리스너가 없거나 NTLM 을 막은 서버는 접속되지 않습니다.</Note>
      </div>

      {kind === 'os' ? (
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>추가 물리 서버({extra.length}대)</b>
          <Note>베어메탈 스토리지 점검 등록부에 없는 물리 서버(Linux · Windows)를 넣습니다. 한 줄에 ‘주소, 이름, 종류(linux · windows), 포트’ — 이름부터는 생략할 수 있고, 셋째 칸이 숫자면 포트로 읽습니다. 포트는 Linux(SSH)에만 쓰고, Windows 는 WinRM 으로 접속합니다(포트는 설정 탭). 계정 · 비밀번호는 여기 넣지 않습니다(회차의 후보로 로그인합니다). SSH 는 호스트 키를, WinRM 은 인증서를 처음 한 번 승인해야 합니다.</Note>
          <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
            <label className="muted" style={{ ...fieldStyle, flex: '2 1 280px' }}>서버 목록
              <textarea className="input" rows={3} value={lines} onChange={(e) => setLines(e.target.value)} placeholder={'10.10.1.21, db-phys-01, linux\n10.10.1.22'} style={{ minWidth: 0, fontFamily: 'monospace' }} /></label>
            <label className="muted" style={{ ...fieldStyle, flex: '1 1 160px' }}>법인(vCenter)
              <Select className="input" value={corp} onChange={(e) => setCorp(e.target.value)} style={{ minWidth: 0 }}><option value="">(미지정 — 중앙에서 실행)</option>{(data.vcenters || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></label>
            <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
            <button type="button" className="btn" disabled={!!act.busy || !lines.trim() || !ready} title={!lines.trim() ? '서버 목록에 주소를 먼저 적으세요' : ready ? undefined : OTP_NEED} onClick={addExtra}>넣기</button>
          </div>
          {at === 'extra' && act.msg ? <div {...SEEN}><ActMsg msg={act.msg} /></div> : <ActMsg msg={null} />}
          {extra.length ? (
            <STable minWidth={560} limit={100}>
              <thead><tr><th>이름</th><th>주소</th><th>종류</th><th>법인</th><th data-nosort="">삭제</th></tr></thead>
              <tbody>{extra.map((x) => (
                <tr key={x.id}><td>{x.name}</td><td>{x.kind === 'bm-windows' ? `${x.host} · WinRM` : `${x.host}${x.port ? `:${x.port}` : ''}`}</td><td>{labels.kind[x.kind] || x.kind}</td><td>{(data.vcenters || []).find((v) => v.id === x.corp)?.name || x.corp || '—'}</td>
                  <td><button type="button" className="btn" style={{ fontSize: 11 }} {...lock()} onClick={() => { setAt('extra'); act.run('del', () => sendJson(`/admin/pwrotate/extra-targets/${x.id}`, 'DELETE', { otp }), removedNote).then(() => { setOtp(''); reload(); }); }}>삭제</button></td></tr>
              ))}</tbody>
            </STable>
          ) : null}
        </div>
      ) : null}
      </> : null}
    </div>
  );
}
