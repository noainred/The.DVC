/** 새 회차 — 종류 · 범위(법인 · 종류 · AD · 고른 서버 · 폴더) · 계정 · 기존 값 후보 · 새 값 방식 · 시험 대수(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { fetchJson, postJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { AD_LABEL, CHANNEL_LABEL, DEFAULT_RULE, METHOD_LABEL, OP_KINDS, SINGLE_SCOPE_LABEL, SPLIT_HELP, SPLIT_LABEL, TOKEN_LABEL, execLabel, rulePreview } from './pwText.js';
import { SEEN, candNotes, createdNote, gapsNote, inFolder, noFolderPath, readFailText, requestMark, ruleIssue } from './pwTabsText.js';
import { ActMsg, Badge, Note, OTP_NEED, OtpField, ReadFail, SecretInput, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 50;
// 말없이 자르지 않는다(v3.141) — 상한 · 형식은 서버가 거절하고 까닭을 알린다. Windows 이름은 쉼표로만 나눈다(띄어쓰기가 든 이름을 두 계정으로 쪼개 엉뚱한 계정으로 로그인을 시도하지 않게).
const splitNames = (t, sep = /[\s,]+/) => String(t || '').split(sep).map((x) => x.trim()).filter(Boolean);

export default function PwNew({ status, preset, onClearPreset, onCreated }) {
  const labels = status.labels;
  const [kind, setKind] = useState(preset?.kind || 'os');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current; setData(null); setErr('');
    fetchJson('/admin/pwrotate/targets', { kind }).then((r) => { if (my === seq.current) setData(r); }).catch((e) => { if (my === seq.current) setErr(readFailText('대상 목록을 읽지 못했습니다.', e)); });
  }, [kind, tick]);

  const [campaign, setCampaign] = useState('');
  const [title, setTitle] = useState('');
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [ad, setAd] = useState('any');
  const [pickMode, setPickMode] = useState(!!preset?.keys);
  const [picked, setPicked] = useState(() => new Set(preset?.keys || []));
  const [linuxLogin, setLinuxLogin] = useState((status.settings.linuxLogin || []).join(', '));
  const [winLogin, setWinLogin] = useState((status.settings.winLogin || []).join(', '));
  const [root, setRoot] = useState(true);
  const [loginSelf, setLoginSelf] = useState(true);
  const [extra, setExtra] = useState('');
  const [device, setDevice] = useState('');   // 비우면 iDRAC 은 장비마다 등록부에 저장된 계정 · ESXi 는 root(v3.141 F-19 — 기본값 'root' 가 '모든 장비의 root 를 바꾼다' 로 나갔다)
  const [cands, setCands] = useState(['']);
  const [method, setMethod] = useState(preset?.method || 'compose');
  const [split, setSplit] = useState(true);   // 공통 계정으로 붙는 서버에 그 서버만의 비밀번호를 둔다(공통 계정은 그대로) — 기본 켬(끄면 그런 서버가 있을 때 시작이 막히고, 진행 화면에서 켤 수 있다)
  const [singleScope, setSingleScope] = useState('corp');
  const [rule, setRule] = useState(DEFAULT_RULE);
  const [pilotCount, setPilotCount] = useState(5);
  const [otp, setOtp] = useState('');
  const act = useAct();
  const mark = useRef(null);   // 만들기 요청의 표지(v3.141 F-23) — 같은 내용으로 다시 누르면 같은 값
  const ready = otpReady(otp, status.authEnabled);

  const folder = preset?.folder || null;
  const base = useMemo(() => {
    let rows = data?.rows || [];
    if (folder) rows = rows.filter((r) => inFolder(r, folder));
    if (ad !== 'any' && kind === 'os') rows = rows.filter((r) => r.ad === ad);   // AD 가입 여부는 서버(OS)에만 뜻이 있다 — ESXi · iDRAC 에서는 선택 칸도 숨는다(v3.93 점검 ⑤-4 재현: 숨은 필터가 범위를 0대로 만들었다)
    return rows.map((r) => ({ ...r, datacenterId: r.corpName }));
  }, [data, folder, ad, kind]);
  const facets = useMemo(() => facetState({
    rows: base, dcSel, typeSel, query: q, dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, labels.kind[r.kind], r.vmFolder],
  }), [base, dcSel, typeSel, q, labels]);

  // 서버가 받는 범위와 같은 뜻이 되게 한다: 검색어는 범위가 아니므로(서버에 보낼 수 없다) 검색 중이거나 '직접 고르기' 면 키 목록으로 보낸다.
  //   종류 모름 · 법인 미지정처럼 서버의 범위 표현으로 옮길 수 없는 선택도 키 목록으로 보낸다(조용히 '전체' 로 넓어지지 않게).
  const OS4 = ['vm-linux', 'vm-windows', 'bm-linux', 'bm-windows'];
  const oddSel = [...typeSel].some((k) => !OS4.includes(k)) || [...dcSel].some((n) => base.some((r) => r.datacenterId === n && !r.corp) || !base.some((r) => r.datacenterId === n));
  const byKeys = pickMode || !!q.trim() || oddSel;
  const inScope = pickMode ? base.filter((r) => picked.has(r.key)) : facets.shown;
  const usable = inScope.filter((r) => r.channel !== 'none').length;
  const lost = pickMode && data ? picked.size - inScope.length : 0;   // 골랐지만 지금 목록 · AD 조건에 없어 들어가지 않는 서버
  const asPicked = pickMode && !!preset?.keys && preset.keys.length === picked.size && preset.keys.every((k) => picked.has(k));   // 가져온 서버 그대로인가
  const homeless = folder?.path ? noFolderPath(data?.rows, folder.vcenterId) : 0;   // 폴더 위치를 몰라 이 폴더의 회차에 들어가지 않는 VM
  const corpIdsOf = (names) => [...new Set(base.filter((r) => names.has(r.datacenterId)).map((r) => r.corp))];
  const scope = byKeys ? { keys: inScope.map((r) => r.key) }
    : { vcenterIds: dcSel.size ? corpIdsOf(dcSel) : [], kinds: kind === 'os' ? [...typeSel] : [], ad: kind === 'os' ? ad : 'any', ...(folder ? { folder } : {}) };
  const canSplit = kind === 'os' && method !== 'single';
  const filledCands = cands.filter((c) => c.length > 0);
  const problems = [];
  if (campaign.trim().length < 2) problems.push('작전 이름을 2자 이상 넣으세요');
  if (!data) problems.push(err ? '대상 목록을 읽지 못했습니다' : '대상 목록을 읽는 중입니다');   // 읽지 못한 범위를 0대라고 하지 않는다
  else if (!inScope.length) problems.push('범위에 서버가 없습니다');
  if (method === 'compose' && !rule.tokens.some((t) => t.type === 'secret')) problems.push('규칙에 회차 비밀 문구 조각이 꼭 하나 있어야 합니다');
  if (method === 'compose' && ruleIssue(rule)) problems.push(ruleIssue(rule));
  if (byKeys && inScope.length > 10000) problems.push('직접 고르기 · 검색으로는 10,000대까지 한 회차에 넣을 수 있습니다 — 법인 · 종류 선택으로 범위를 정하세요');
  if (kind === 'os' && !root && !loginSelf && !splitNames(extra).length) problems.push('바꿀 계정을 하나 이상 고르세요(root · 로그인에 쓴 계정 · 함께 바꿀 계정)');
  if (!(Number.isInteger(Number(pilotCount)) && Number(pilotCount) >= 1 && Number(pilotCount) <= status.limits.pilotMax)) problems.push(`시험 변경 대수는 1~${status.limits.pilotMax} 사이의 정수여야 합니다`);
  if (status.key && !status.key.ok) problems.push(status.key.reason || '암호화 키가 준비되지 않았습니다');
  if (status.settingsError) problems.push('설정 파일을 읽지 못했습니다(맨 위 안내)');   // 그동안 서버가 회차를 만들지 않는다 — OTP 를 쓴 뒤에 거절되지 않게

  const create = async () => {
    const body = {
      campaign: campaign.trim(), title: title.trim(), kind, scope, method, rule: method === 'compose' ? rule : undefined, singleScope: method === 'single' ? singleScope : undefined, splitShared: canSplit ? split : undefined,
      accounts: { linuxLogin: splitNames(linuxLogin), winLogin: splitNames(winLogin, /[,\n]+/), root, loginSelf, extra: splitNames(extra), device: device.trim() },
      candidates: cands, pilotCount: Number(pilotCount),   // 빈 칸도 그대로 보낸다 — 서버가 건너뛰고, 거절할 때 말하는 번호가 화면의 번호와 같다
    };
    mark.current = requestMark(mark.current, JSON.stringify(body));
    const r = await act.run('create', () => postJson('/admin/pwrotate/ops', { otp, ...body, requestId: mark.current.id }), (x) => createdNote(x, labels.reason).text);
    setOtp('');
    if (r?.code === 'request-used') mark.current = null;   // 그 표지로 만든 회차가 이미 닫혔거나 취소됐다 — 버리지 않으면 다시 눌러도 늘 같은 거절이다. 적은 글 · 후보는 그대로 둔다
    if (!r?.ok) return;
    mark.current = null; setCands(['']);
    const note = createdNote(r, labels.reason);
    if (!note.ok) act.setMsg(note);
    onCreated?.(r.id, note);
  };
  const fixed = (k) => !!preset && preset.kind !== k && (k !== 'os' || !!preset.kind);   // 다른 화면에서 가져온 범위는 종류를 바꿀 수 없다
  const gaps = gapsNote(data?.gaps, kind, folder?.vcenterId);
  const folderCorp = folder ? (data?.vcenters || []).find((v) => v.id === folder.vcenterId)?.name || folder.vcenterId : '';
  const count = (v) => (v === '' ? '' : Number(v));   // 비운 칸은 비운 채로 — 0 으로 바꿔 넣지 않는다
  // 미리보기의 물음표가 '만들지 못하는 조각' 인가(예의 이름이 그 글자 수보다 짧다) — 고정 문구에 넣은 물음표는 빼고 본다
  const hole = !ruleIssue(rule) && rulePreview({ tokens: rule.tokens.filter((t) => t.type !== 'fixed') }).includes('?');
  const setTok = (i, patch) => setRule((p) => ({ tokens: p.tokens.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const tokStop = (k) => (rule.tokens.length >= 8 ? '조각은 8개까지 둘 수 있습니다' : k === 'secret' && rule.tokens.some((t) => t.type === 'secret') ? '회차 비밀 문구 조각은 하나만 둡니다' : '');   // 잠긴 까닭(없으면 '')
  const addTok = (type) => setRule((p) => (p.tokens.length >= 8 ? p : { tokens: [...p.tokens, type === 'host' ? { type, from: 'tail', n: 4, case: 'keep' } : type === 'ip' ? { type, n: 3 } : type === 'fixed' ? { type, text: '-' } : { type }] }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {preset ? (
        <div className="card" ref={SEEN.ref} style={{ ...rowStyle, ...SEEN.style, justifyContent: 'space-between', fontSize: 12.5 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{folder ? (folder.path ? <>{folderCorp}의 폴더 <b>{folder.path}</b>(하위 포함)로 범위를 좁혔습니다.{homeless ? ` 이 법인에서 폴더 위치를 모르는 VM ${homeless.toLocaleString()}대는 이 폴더에 있는지 알 수 없어 넣지 않습니다.` : ''}</> : <>{folderCorp}의 <b>폴더 전체(최상위)</b>로 범위를 좁혔습니다 — 폴더를 모르는 VM 도 들어갑니다.</>) : <>다른 화면에서 고른 서버 <b>{(preset.keys || []).length}대</b>를 가져왔습니다.{!pickMode ? ' 지금은 ‘직접 고른 서버만’ 을 꺼 두어 범위가 그 서버로 좁혀져 있지 않습니다.' : asPicked ? '' : ` 그 뒤 고르기를 바꿔 지금은 ${picked.size.toLocaleString()}대입니다.`}</>} {preset.label || ''}</span>
          <button type="button" className="btn" onClick={() => { onClearPreset?.(); setPickMode(false); setPicked(new Set()); }}>범위 한정 풀기</button>
        </div>
      ) : null}

      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>① 무엇을 바꾸나</b>
        <div style={rowStyle}>
          {OP_KINDS.map(([k, label]) => <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} disabled={fixed(k)} title={fixed(k) ? '가져온 범위의 종류로만 만듭니다 — 바꾸려면 위의 ‘범위 한정 풀기’ 를 누르세요' : undefined} onClick={() => { if (k === kind) return; setKind(k); setTypeSel(new Set()); setPicked(new Set()); }}>{label}</button>)}
        </div>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <label className="muted" style={{ ...fieldStyle, flex: '1 1 220px' }}>작전 이름(같은 작전 안에서 이미 바꾼 서버는 다시 넣지 않습니다)
            <input className="input" value={campaign} maxLength={80} onChange={(e) => setCampaign(e.target.value)} placeholder="예: 2026-12 침해 대응" style={{ minWidth: 0 }} />
          </label>
          <label className="muted" style={{ ...fieldStyle, flex: '1 1 180px' }}>회차 메모(선택)
            <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="예: 유럽 법인 Linux VM" style={{ minWidth: 0 }} />
          </label>
        </div>
      </div>

      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
          <b>② 범위{data ? <> — {inScope.length.toLocaleString()}대 <span className="muted" style={{ fontWeight: 500 }}>(통로 있는 서버 {usable.toLocaleString()}대)</span></> : null}</b>
          <div style={rowStyle}>
            {kind === 'os' ? (
              <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>AD 가입
                <Select sort={false} className="input" value={ad} onChange={(e) => setAd(e.target.value)}><option value="any">구분 없이</option><option value="joined">가입한 서버만</option><option value="unjoined">가입하지 않은 서버만</option></Select>
              </label>
            ) : null}
            <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={pickMode} onChange={(e) => setPickMode(e.target.checked)} />직접 고른 서버만({picked.size}대)</label>
          </div>
        </div>
        {gaps ? <Note tone={gaps.warn ? 'amber' : undefined}>{gaps.text}</Note> : null}
        {err ? <ReadFail message={err} onRetry={() => setTick((n) => n + 1)} /> : !data ? <div className="muted">대상 목록을 읽는 중…</div> : (
          <>
            <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
              onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
              onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 폴더" />
            {ad !== 'any' ? <Note>AD 가입 여부를 모르는 서버는 어느 쪽에도 넣지 않습니다(AD 연결 탭에서 법인의 컴퓨터 목록을 읽어야 알 수 있습니다).</Note> : null}
            {byKeys && !pickMode ? <Note>지금 보이는 서버 목록 그대로를 대상으로 회차를 만듭니다(검색어 등으로 좁힌 상태).</Note> : null}
            {lost > 0 ? <Note tone="amber">고른 {picked.size.toLocaleString()}대 가운데 {lost.toLocaleString()}대는 지금 목록에 없거나 고른 조건(AD 가입)에 맞지 않아 회차에 들어가지 않습니다.</Note> : null}
            {pickMode ? (
              <div style={rowStyle}>
                <button type="button" className="btn" onClick={() => setPicked((p) => new Set([...p, ...facets.shown.map((r) => r.key)]))}>보이는 {facets.shown.length.toLocaleString()}대 모두 고르기</button>
                <button type="button" className="btn" onClick={() => setPicked(new Set())}>고르기 비우기</button>
              </div>
            ) : null}
            <STable minWidth={820} limit={SHOW_LIMIT}>
              <thead><tr>{pickMode ? <th data-nosort="">선택</th> : null}<th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>통로</th><th>AD</th><th>실행 위치</th><th>폴더</th></tr></thead>
              <tbody>
                {facets.shown.map((r) => (
                  <tr key={r.key}>
                    {pickMode ? <td><input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} onChange={() => setPicked((p) => toggleIn(p, r.key))} /></td> : null}
                    <td style={{ overflowWrap: 'anywhere' }}>{r.name}</td><td>{r.ip || '—'}</td><td>{r.corpName}</td><td>{labels.kind[r.kind] || r.kind}</td>
                    <td>{r.channel === 'none' ? <Badge tone="amber" title={r.noChannelText}>{r.noChannelText || '통로 없음'}</Badge> : <Badge tone="green">{CHANNEL_LABEL[r.channel] || r.channel}</Badge>}</td>
                    <td>{AD_LABEL[r.ad] || '모름'}{r.laps ? ' · LAPS' : ''}</td><td>{execLabel(r.exec)}</td><td style={{ overflowWrap: 'anywhere' }}>{r.vmFolder || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
            {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — {pickMode ? `범위에는 고른 ${inScope.length.toLocaleString()}대만 들어갑니다.` : '범위에는 전부 들어갑니다.'}</Note> : null}
            <Note>통로가 없는 서버(전원 꺼짐 · 템플릿 · Tools 없음 · 주소 없음 등)는 회차에 ‘제외’ 로 들어가 사유와 함께 남습니다 — 건드리지 않습니다.</Note>
          </>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>③ 어떤 계정을</b>
          {kind === 'os' ? (
            <>
              <label className="muted" style={fieldStyle}>Linux 로그인 계정(순서대로 시도 · 쉼표로 구분)
                <input className="input" value={linuxLogin} onChange={(e) => setLinuxLogin(e.target.value)} placeholder="root, admin" style={{ minWidth: 0 }} /></label>
              <label className="muted" style={fieldStyle}>Windows 로그인 계정
                <input className="input" value={winLogin} onChange={(e) => setWinLogin(e.target.value)} placeholder="Administrator" style={{ minWidth: 0 }} /></label>
              <label style={{ fontSize: 12.5, display: 'flex', gap: 6 }}><input type="checkbox" checked={root} onChange={(e) => setRoot(e.target.checked)} />Linux 는 root 비밀번호를 바꾼다</label>
              <label style={{ fontSize: 12.5, display: 'flex', gap: 6 }}><input type="checkbox" checked={loginSelf} onChange={(e) => setLoginSelf(e.target.checked)} />로그인에 쓴 계정(admin 등)의 비밀번호도 바꾼다</label>
              <label className="muted" style={fieldStyle}>함께 바꿀 다른 로컬 계정(선택)
                <input className="input" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="예: localadmin" style={{ minWidth: 0 }} /></label>
              <Note>서버마다 섞여 있어도 됩니다 — 사전 점검이 서버별로 ‘어느 계정으로 들어가지고 root 가 되는지’ 를 읽어 바꿀 계정을 정합니다. 디렉터리 계정(LDAP · AD)은 바꾸지 않습니다.</Note>
            </>
          ) : (
            <>
              <label className="muted" style={fieldStyle}>바꿀 계정
                <input className="input" value={device} onChange={(e) => setDevice(e.target.value)} placeholder={kind === 'idrac' ? '비움 = 등록부의 계정' : 'root'} style={{ width: 200, maxWidth: '100%', minWidth: 0 }} /></label>
              <Note>{kind === 'esxi' ? '비워 두면 root 를 바꿉니다. ESXi 는 vCenter 권한으로 호스트 로컬 계정의 비밀번호를 다시 설정하므로 기존 값이 필요 없습니다 — 바꾼 뒤 호스트에 새 값으로 직접 로그인해 확인합니다.' : '비워 두면 장비마다 등록부에 저장된 계정을 바꿉니다. 적으면 모든 장비에서 그 계정을 바꿉니다. 기존 값은 원장과 ④ 후보에서 찾습니다(등록부에 저장된 비밀번호는 쓰지 않습니다).'}</Note>
            </>
          )}
        </div>

        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b>④ 기존 비밀번호 후보(최대 {status.maxCandidates}개 · 넣은 순서대로)</b>
          {cands.map((c, i) => (
            <div key={i} style={rowStyle}>
              <span className="muted" style={{ fontSize: 12, width: 18 }}>{i + 1}</span>
              <SecretInput value={c} onChange={(v) => setCands((p) => p.map((x, j) => (j === i ? v : x)))} ariaLabel={`기존 비밀번호 후보 ${i + 1}`} width={220} />
              {cands.length > 1 ? <button type="button" className="btn" onClick={() => setCands((p) => p.filter((_, j) => j !== i))}>빼기</button> : null}
            </div>
          ))}
          {cands.length < status.maxCandidates ? <div><button type="button" className="btn" onClick={() => setCands((p) => [...p, ''])}>후보 더하기</button></div> : null}
          {kind === 'esxi' ? null : candNotes(cands).map((x) => <Note key={x} tone="amber">{x}</Note>)}
          {kind !== 'esxi' && !filledCands.length ? <Note tone="amber">후보 없이 만들면 원장에 현재 값이 있는 서버만 들어갈 수 있습니다 — 나머지는 사전 점검에서 ‘후보 불일치(넣을 후보가 없음)’ 로 남습니다.</Note> : null}
          {kind === 'esxi' ? <Note>ESXi 회차는 이 후보로 로그인하지 않습니다. 넣어 두면 새 값이 후보와 같을 때 새 값 만들기를 멈추는 데만 씁니다. 후보는 암호화해 저장하고 회차를 닫으면 지웁니다.</Note> : <Note>원장에 지난 회차의 값이 있는 서버는 그 값을 맨 먼저 넣습니다(이 포탈이 바꿔 넣지 않은 값은 위 후보에 없으면 후보 뒤에 넣습니다). 계정 잠금을 피하려고 계정당 {status.settings.perAccountTries}번 · 서버당 {status.settings.perTargetTries}번까지만 넣고, 한 번도 맞은 적 없는 후보는 거부되면 그 서버에 다시 넣지 않습니다(맞았던 값은 시도 창이 지난 뒤의 점검에 다시 넣습니다). 후보는 암호화해 저장하고 회차를 닫으면 지웁니다.</Note>}
        </div>
      </div>

      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>⑤ 새 비밀번호 방식</b>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {status.methods.map((m) => <label key={m} style={{ fontSize: 13, display: 'flex', gap: 6 }}><input type="radio" name="pw-method" checked={method === m} onChange={() => setMethod(m)} />{METHOD_LABEL[m] || m}</label>)}
        </div>
        {method === 'compose' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {rule.tokens.map((t, i) => (
              <div key={i} style={rowStyle}>
                <Badge tone={t.type === 'secret' ? 'blue' : 'gray'}>{TOKEN_LABEL[t.type]}</Badge>
                {t.type === 'host' ? (<>
                  <Select sort={false} className="input" aria-label="앞 · 뒤" value={t.from} onChange={(e) => setTok(i, { from: e.target.value })}><option value="tail">뒤에서</option><option value="head">앞에서</option></Select>
                  <input className="input" type="number" min={1} max={16} aria-label="글자 수" value={t.n} onChange={(e) => setTok(i, { n: count(e.target.value) })} style={{ width: 64, minWidth: 0 }} /><span className="muted" style={{ fontSize: 12 }}>글자</span>
                  <Select sort={false} className="input" aria-label="대소문자" value={t.case} onChange={(e) => setTok(i, { case: e.target.value })}><option value="keep">그대로</option><option value="upper">대문자로</option><option value="lower">소문자로</option></Select>
                </>) : null}
                {t.type === 'ip' ? (<><span className="muted" style={{ fontSize: 12 }}>끝</span><input className="input" type="number" min={1} max={6} aria-label="자릿수" value={t.n} onChange={(e) => setTok(i, { n: count(e.target.value) })} style={{ width: 64, minWidth: 0 }} /><span className="muted" style={{ fontSize: 12 }}>자리</span></>) : null}
                {t.type === 'fixed' ? <input className="input" aria-label="고정 문구" value={t.text} maxLength={24} onChange={(e) => setTok(i, { text: e.target.value })} style={{ width: 120, minWidth: 0 }} /> : null}
                {t.type === 'secret' ? <span className="muted" style={{ fontSize: 12 }}>새 값을 만들 때 넣습니다(저장하지 않음)</span> : null}
                <button type="button" className="btn" disabled={i === 0} title={i === 0 ? '이미 맨 앞입니다' : undefined} onClick={() => setRule((p) => { const a = [...p.tokens]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; return { tokens: a }; })}>앞으로</button>
                <button type="button" className="btn" onClick={() => setRule((p) => ({ tokens: p.tokens.filter((_, j) => j !== i) }))}>빼기</button>
              </div>
            ))}
            <div style={rowStyle}>
              {['host', 'ip', 'fixed', 'secret'].map((k) => <button key={k} type="button" className="btn" disabled={!!tokStop(k)} title={tokStop(k) || undefined} onClick={() => addTok(k)}>+ {TOKEN_LABEL[k]}</button>)}
            </div>
            <Note>고정 문구는 저장되고 화면에 보입니다 — 비밀은 거기에 적지 말고, 새 값을 만들 때 ‘회차 비밀 문구’ 칸에 넣으세요.</Note>
            <Note>미리보기(예: 서버 web-prod-0142 · 주소 10.20.30.142): <b style={{ fontFamily: 'monospace' }}>{rulePreview(rule)}</b> — ●●●● 자리에 회차 비밀 문구가 들어갑니다. {hole ? '‘?’ 는 이 예에서 값을 만들지 못하는 조각입니다(이름이 그 글자 수보다 짧음) — 그런 서버가 하나라도 있으면 새 값 만들기가 멈춥니다. ' : ''}서버 이름과 주소는 비밀이 아니므로 <b>한 대의 값이 새면 회차 비밀 문구를 알 수 있고, 그것으로 전 서버의 값을 만들 수 있습니다</b> — 침해 대응이면 씨앗 파생이나 무작위를 권합니다. 기준({status.settings.complexity.minLen}자 이상 등)에 못 미치는 서버가 있으면 새 값 만들기가 통째로 멈추고 어느 서버인지 알려 줍니다.</Note>
          </div>
        ) : null}
        {method === 'single' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {status.singleScopes.map((sc) => <label key={sc} style={{ fontSize: 13, display: 'flex', gap: 6 }}><input type="radio" name="pw-single" checked={singleScope === sc} onChange={() => setSingleScope(sc)} />{SINGLE_SCOPE_LABEL[sc] || sc}</label>)}
            <Note tone={singleScope === 'all' ? 'amber' : undefined}>{singleScope === 'all' ? '전부 같은 값이면 한 대가 뚫렸을 때 전체가 뚫립니다 — 가능하면 법인마다 다른 값을 쓰세요.' : '값은 새 값 만들기 단계에서 범위마다 넣습니다. 범위끼리 같은 값은 받지 않습니다.'}</Note>
          </div>
        ) : null}
        {method === 'derive' ? <Note>비밀 씨앗 하나에서 서버마다 다른 값을 계산합니다. 씨앗은 저장하지 않으며, 같은 씨앗 · 같은 회차면 같은 값이 나옵니다.</Note> : null}
        {method === 'random' ? <Note>서버마다 무작위 값을 만듭니다. 값을 아는 방법은 원장 열람(한 대씩 · OTP)뿐이므로 포탈 밖 사본을 꼭 만들어 두세요.</Note> : null}
        {canSplit ? (
          <div data-pw-split="" style={{ display: 'flex', flexDirection: 'column', gap: 4, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'flex-start' }}><input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} /><span>{SPLIT_LABEL}</span></label>
            <Note>{SPLIT_HELP}</Note>
            {status.settings.credSync === false ? <Note tone="amber">설정의 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 이 꺼져 있어 이 회차는 나누지 않습니다 — 바꾼 서버의 새 값도 포탈에 저장되지 않습니다.</Note> : null}
          </div>
        ) : null}
      </div>

      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>⑥ 시험 변경 대수 · 만들기</b>
        {status.settings.twoPerson !== false ? <Note>2인 승인이 켜져 있어 시험은 대상의 {status.limits.pilotSharePct}%(적어도 {status.limits.pilotFloor}대)까지만 들어갑니다 — 더 크게 넣어도 그만큼으로 줄입니다. 남은 서버를 전부 넣는 시작은 단계 이름과 무관하게 다른 설정 소유자의 승인이 필요합니다.</Note> : null}
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <label className="muted" style={fieldStyle}>시험 변경 대수(1~{status.limits.pilotMax})
            <input className="input" type="number" min={1} max={status.limits.pilotMax} value={pilotCount} onChange={(e) => setPilotCount(e.target.value)} style={{ width: 100, minWidth: 0 }} /></label>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || problems.length > 0 || !ready} title={problems[0] || (ready ? undefined : OTP_NEED)} onClick={create} style={{ minHeight: 38, width: 'auto', padding: '0 18px' }}>{act.busy ? '만드는 중…' : `회차 만들기${data ? `(${inScope.length.toLocaleString()}대)` : ''}`}</button>
        </div>
        {problems.length ? <Note tone="amber">{problems.join(' · ')}</Note> : null}
        {act.msg ? <div {...SEEN}><ActMsg msg={act.msg} /></div> : null}
        <Note>만들기만으로는 서버에 아무것도 보내지 않습니다. 단계는 시험 변경 → {(status.settings.waves || []).map((w) => `${w}%`).join(' → ')} {status.settings.twoPerson ? '순서이고, 마지막(전체) 단계는 다른 설정 소유자의 승인이 필요합니다.' : '순서입니다.'}</Note>
      </div>
    </div>
  );
}
