/** 새 회차 — 종류 · 범위(법인 · 종류 · AD · 고른 서버 · 폴더) · 계정 · 기존 값 후보 · 새 값 방식 · 시험 대수(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { fetchJson, postJson } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { AD_LABEL, CHANNEL_LABEL, DEFAULT_RULE, METHOD_LABEL, OP_KINDS, SINGLE_SCOPE_LABEL, SPLIT_HELP, SPLIT_LABEL, TOKEN_LABEL, execLabel, rulePreview } from './pwText.js';
import { ActMsg, Badge, Note, OtpField, SecretInput, boxStyle, fieldStyle, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 50;
const splitNames = (t) => String(t || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean).slice(0, 6);

export default function PwNew({ status, preset, onClearPreset, onCreated }) {
  const labels = status.labels;
  const [kind, setKind] = useState(preset?.kind || 'os');
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current; setData(null); setErr('');
    fetchJson('/admin/pwrotate/targets', { kind }).then((r) => { if (my === seq.current) setData(r); }).catch((e) => { if (my === seq.current) setErr(e.message || '대상 목록을 읽지 못했습니다'); });
  }, [kind]);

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
  const [device, setDevice] = useState('root');
  const [cands, setCands] = useState(['']);
  const [method, setMethod] = useState(preset?.method || 'compose');
  const [split, setSplit] = useState(true);   // 공통 계정으로 붙는 서버에 그 서버만의 비밀번호를 둔다(공통 계정은 그대로) — 기본 켬(끄면 그런 서버가 있을 때 시작이 막히고, 진행 화면에서 켤 수 있다)
  const [singleScope, setSingleScope] = useState('corp');
  const [rule, setRule] = useState(DEFAULT_RULE);
  const [pilotCount, setPilotCount] = useState(5);
  const [otp, setOtp] = useState('');
  const act = useAct();

  const folder = preset?.folder || null;
  const base = useMemo(() => {
    let rows = data?.rows || [];
    if (folder) rows = rows.filter((r) => r.corp === folder.vcenterId && typeof r.folderPath === 'string' && (r.folderPath === folder.path || r.folderPath.startsWith(`${folder.path}/`)));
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
  const corpIdsOf = (names) => [...new Set(base.filter((r) => names.has(r.datacenterId)).map((r) => r.corp))];
  const scope = byKeys ? { keys: inScope.map((r) => r.key) }
    : { vcenterIds: dcSel.size ? corpIdsOf(dcSel) : [], kinds: kind === 'os' ? [...typeSel] : [], ad: kind === 'os' ? ad : 'any', ...(folder ? { folder } : {}) };
  const canSplit = kind === 'os' && method !== 'single';
  const filledCands = cands.filter((c) => c.length > 0);
  const problems = [];
  if (campaign.trim().length < 2) problems.push('작전 이름을 2자 이상 넣으세요');
  if (!inScope.length) problems.push('범위에 서버가 없습니다');
  if (!filledCands.length) problems.push('기존 비밀번호 후보를 하나 이상 넣으세요');
  if (method === 'compose' && !rule.tokens.some((t) => t.type === 'secret')) problems.push('규칙에 회차 비밀 문구 조각이 꼭 하나 있어야 합니다');
  if (byKeys && inScope.length > 10000) problems.push('직접 고르기 · 검색으로는 10,000대까지 한 회차에 넣을 수 있습니다 — 법인 · 종류 선택으로 범위를 정하세요');
  if (status.key && !status.key.ok) problems.push(status.key.reason || '암호화 키가 준비되지 않았습니다');

  const create = async () => {
    const r = await act.run('create', () => postJson('/admin/pwrotate/ops', {
      otp, campaign: campaign.trim(), title: title.trim(), kind, scope, method, rule: method === 'compose' ? rule : undefined, singleScope: method === 'single' ? singleScope : undefined, splitShared: canSplit ? split : undefined,
      accounts: { linuxLogin: splitNames(linuxLogin), winLogin: splitNames(winLogin), root, loginSelf, extra: splitNames(extra), device: device.trim() || 'root' },
      candidates: filledCands, pilotCount: Number(pilotCount) || 5,
    }), (x) => `회차를 만들었습니다 — 대상 ${x.targets}대 · 후보 ${x.candidates}개.`);
    setOtp('');
    if (r?.ok) { setCands(['']); onCreated?.(r.id); }
  };
  const setTok = (i, patch) => setRule((p) => ({ tokens: p.tokens.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));
  const addTok = (type) => setRule((p) => (p.tokens.length >= 8 ? p : { tokens: [...p.tokens, type === 'host' ? { type, from: 'tail', n: 4, case: 'keep' } : type === 'ip' ? { type, n: 3 } : type === 'fixed' ? { type, text: '-' } : { type }] }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {preset ? (
        <div className="card" style={{ ...rowStyle, justifyContent: 'space-between', fontSize: 12.5 }}>
          <span style={{ overflowWrap: 'anywhere' }}>{folder ? <>폴더 <b>{folder.path}</b>(하위 포함)로 범위를 좁혔습니다.</> : <>다른 화면에서 고른 서버 <b>{(preset.keys || []).length}대</b>를 가져왔습니다.</>} {preset.label || ''}</span>
          <button type="button" className="btn" onClick={() => { onClearPreset?.(); setPickMode(false); setPicked(new Set()); }}>범위 한정 풀기</button>
        </div>
      ) : null}

      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>① 무엇을 바꾸나</b>
        <div style={rowStyle}>
          {OP_KINDS.map(([k, label]) => <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} disabled={!!preset && preset.kind !== k && (k !== 'os' || !!preset.kind)} onClick={() => { setKind(k); setTypeSel(new Set()); setPicked(new Set()); }}>{label}</button>)}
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
          <b>② 범위 — {inScope.length.toLocaleString()}대 <span className="muted" style={{ fontWeight: 500 }}>(통로 있는 서버 {usable.toLocaleString()}대)</span></b>
          <div style={rowStyle}>
            {kind === 'os' ? (
              <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center' }}>AD 가입
                <Select sort={false} className="input" value={ad} onChange={(e) => setAd(e.target.value)}><option value="any">구분 없이</option><option value="joined">가입한 서버만</option><option value="unjoined">가입하지 않은 서버만</option></Select>
              </label>
            ) : null}
            <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={pickMode} onChange={(e) => setPickMode(e.target.checked)} />직접 고른 서버만({picked.size}대)</label>
          </div>
        </div>
        {err ? <ErrorBox message={err} /> : !data ? <div className="muted">대상 목록을 읽는 중…</div> : (
          <>
            <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
              onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
              onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(t) => labels.kind[t] || t} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 폴더" />
            {ad !== 'any' ? <Note>AD 가입 여부를 모르는 서버는 어느 쪽에도 넣지 않습니다(AD 연결 탭에서 법인의 컴퓨터 목록을 읽어야 알 수 있습니다).</Note> : null}
            {byKeys && !pickMode ? <Note>지금 보이는 서버 목록 그대로를 대상으로 회차를 만듭니다(검색어 등으로 좁힌 상태).</Note> : null}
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
            {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 범위에는 전부 들어갑니다.</Note> : null}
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
                <input className="input" value={device} onChange={(e) => setDevice(e.target.value)} placeholder="root" style={{ width: 200, maxWidth: '100%' }} /></label>
              <Note>{kind === 'esxi' ? 'ESXi 는 vCenter 를 거쳐 호스트 로컬 계정을 바꿉니다(호스트에 직접 로그인하지 않으므로 기존 값 후보는 검증에만 씁니다).' : 'iDRAC 은 등록부에 저장된 계정으로 들어가 그 계정의 값을 바꿉니다.'}</Note>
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
          <Note>원장에 지난 회차의 값이 있는 서버는 그 값을 맨 먼저 넣습니다. 계정 잠금을 피하려고 계정당 {status.settings.perAccountTries}번 · 서버당 {status.settings.perTargetTries}번까지만 넣고, 한 번 거부된 값은 그 서버에 다시 넣지 않습니다. 후보는 암호화해 저장하고 회차를 닫으면 지웁니다.</Note>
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
                  <input className="input" type="number" min={1} max={16} aria-label="글자 수" value={t.n} onChange={(e) => setTok(i, { n: Number(e.target.value) })} style={{ width: 64 }} /><span className="muted" style={{ fontSize: 12 }}>글자</span>
                  <Select sort={false} className="input" aria-label="대소문자" value={t.case} onChange={(e) => setTok(i, { case: e.target.value })}><option value="keep">그대로</option><option value="upper">대문자로</option><option value="lower">소문자로</option></Select>
                </>) : null}
                {t.type === 'ip' ? (<><span className="muted" style={{ fontSize: 12 }}>끝</span><input className="input" type="number" min={1} max={6} aria-label="자릿수" value={t.n} onChange={(e) => setTok(i, { n: Number(e.target.value) })} style={{ width: 64 }} /><span className="muted" style={{ fontSize: 12 }}>자리</span></>) : null}
                {t.type === 'fixed' ? <input className="input" aria-label="고정 문구" value={t.text} maxLength={24} onChange={(e) => setTok(i, { text: e.target.value })} style={{ width: 120 }} /> : null}
                {t.type === 'secret' ? <span className="muted" style={{ fontSize: 12 }}>새 값을 만들 때 넣습니다(저장하지 않음)</span> : null}
                <button type="button" className="btn" disabled={i === 0} onClick={() => setRule((p) => { const a = [...p.tokens]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; return { tokens: a }; })}>앞으로</button>
                <button type="button" className="btn" onClick={() => setRule((p) => ({ tokens: p.tokens.filter((_, j) => j !== i) }))}>빼기</button>
              </div>
            ))}
            <div style={rowStyle}>
              {['host', 'ip', 'fixed', 'secret'].map((k) => <button key={k} type="button" className="btn" disabled={rule.tokens.length >= 8 || (k === 'secret' && rule.tokens.some((t) => t.type === 'secret'))} onClick={() => addTok(k)}>+ {TOKEN_LABEL[k]}</button>)}
            </div>
            <Note>미리보기(예: 서버 web-prod-0142 · 주소 10.20.30.142): <b style={{ fontFamily: 'monospace' }}>{rulePreview(rule)}</b> — ●●●● 자리에 회차 비밀 문구가 들어갑니다. 서버 이름 · 주소는 비밀이 아니므로 비밀 문구가 충분히 길어야 합니다. 기준({status.settings.complexity.minLen}자 이상 등)에 못 미치는 서버가 있으면 새 값 만들기가 통째로 멈추고 어느 서버인지 알려 줍니다.</Note>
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
            <input className="input" type="number" min={1} max={status.limits.pilotMax} value={pilotCount} onChange={(e) => setPilotCount(e.target.value)} style={{ width: 100 }} /></label>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || problems.length > 0} onClick={create} style={{ minHeight: 38, width: 'auto', padding: '0 18px' }}>{act.busy ? '만드는 중…' : `회차 만들기(${inScope.length.toLocaleString()}대)`}</button>
        </div>
        {problems.length ? <Note tone="amber">{problems.join(' · ')}</Note> : null}
        <ActMsg msg={act.msg} />
        <Note>만들기만으로는 서버에 아무것도 보내지 않습니다. 단계는 시험 변경 → {(status.settings.waves || []).map((w) => `${w}%`).join(' → ')} 순서이고{status.settings.twoPerson ? ', 마지막(전체) 단계는 다른 설정 소유자의 승인이 필요합니다' : ''}.</Note>
      </div>
    </div>
  );
}
