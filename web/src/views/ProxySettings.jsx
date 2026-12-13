import React, { useEffect, useState } from 'react';
import { fetchJson, postJson, putJson, delJson } from '../api.js';
import { requireChanged, changeFailText } from './changeResult.js';   // 112회차: delJson 은 409 · 400 을 던지지 않고 본문을 준다 — 거절(등록부 읽기 오류 · 사용 중)을 삭제 성공으로 읽지 않는다
import { Loading, ErrorBox, Modal } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import { blankOr } from './blankOr.js';
import { guacdFlag, guacdPlaintextRemote, GUACD_TEXT } from './proxyGuacdText.js';
import { deployCmdNote, deployCmdPlaceholder, deployCmdHelp, deployResultText } from './proxyDeployCmdText.js';

/*
 * 보안 잔여 11-27 M1: SSH 자동배포의 검증 · 재적재 명령 칸 — 기본 프록시 · 추가 프록시 공용. 형식 판정은 서버 하나(registry.resolveDeployCmd)이고
 *   화면은 서버가 실어 준 deployCommands(실효 명령 · 출처 · 형식 밖 사유 · 형식 안내)를 보인다. 빈 칸 = 기본값(호스트 운영자 값 또는 내장).
 *   값은 표시에만 '' 로 채운다 — 손대지 않은 칸을 '' 로 보내면 범위 관리자의 공유 중계 저장이 '자동 구성 변경' 으로 읽혀 403 이 된다(반증 S-5).
 */
function DeployCmdField({ label, value, view, onChange, full }) {
  const note = deployCmdNote(view);
  const help = deployCmdHelp(view);
  const color = note?.tone === 'error' ? 'var(--red)' : note?.tone === 'info' ? 'var(--blue, #60a5fa)' : undefined;
  return (
    <div style={{ minWidth: 0, ...(full ? { gridColumn: '1 / -1' } : {}) }}>
      <label style={{ minWidth: 0 }}>{label}<input className="input" value={typeof value === 'string' ? value : ''} onChange={onChange} placeholder={deployCmdPlaceholder(view)} spellCheck={false} /></label>
      {note && <div className={note.tone === 'muted' ? 'muted' : undefined} style={{ marginTop: 4, fontSize: 12, overflowWrap: 'anywhere', minWidth: 0, ...(color ? { color } : {}) }}>{note.tone === 'error' ? '⚠ ' : ''}{note.text}</div>}
      {help && <div className="muted" style={{ marginTop: 2, fontSize: 11, overflowWrap: 'anywhere', minWidth: 0 }}>{help}</div>}
    </div>
  );
}

/** 48회차 F2(사용자 결정): guacd TLS · RDP 대상 인증서 검증 옵션 + 평문 원격 경고 — 기본 프록시 · 추가 프록시 공용. */
// v3.18.6 화면 검증: 이 칸은 .spec-grid 안이라 그 label 규칙(flex-direction: column)이 체크박스를 글자 위로 띄운다 — 행 방향을 직접 준다.
function GuacdOptions({ g, onFlag }) {
  return (
    <div style={{ gridColumn: '1 / -1', minWidth: 0 }}>
      <div className="flex gap" style={{ flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <label className="flex gap" style={{ flexDirection: 'row', alignItems: 'center' }} title={GUACD_TEXT.tlsHint}>
          <input type="checkbox" checked={guacdFlag(g?.tls)} onChange={(e) => onFlag('tls', e.target.checked)} /> {GUACD_TEXT.tls}
        </label>
        <label className="flex gap" style={{ flexDirection: 'row', alignItems: 'center' }} title={GUACD_TEXT.verifyHint}>
          <input type="checkbox" checked={guacdFlag(g?.verifyRdpCert)} onChange={(e) => onFlag('verifyRdpCert', e.target.checked)} /> {GUACD_TEXT.verify}
        </label>
      </div>
      {guacdPlaintextRemote(g) ? <div style={{ marginTop: 6, fontSize: 12, color: 'var(--amber)' }}>⚠ {GUACD_TEXT.plaintextWarn}</div> : null}
    </div>
  );
}

// v2.606(감사 WEB2606-04): 포트 칸은 원문 문자열 상태로 두고, 보낼 때 빈 칸은 빼서(undefined — JSON 에서 빠진다) 서버가
// 이전 값을 유지하게 한다. 예전 `Number('')` 는 0 을, 추가 프록시 칸은 '' 를 저장했고 화면은 `|| 22` 로 22 를 보였다.
const withPorts = (c) => ({
  ...c,
  ...(c.publicPortBase !== undefined ? { publicPortBase: blankOr(c.publicPortBase) } : {}),
  ...(c.deploy ? { deploy: { ...c.deploy, port: blankOr(c.deploy.port) } } : {}),
  ...(c.guacd ? { guacd: { ...c.guacd, port: blankOr(c.guacd.port) } } : {}),
});

/** 설정 → 중계 서버(프록시): HAProxy Data Plane / SSH 자동배포 + vCenter별 프록시 할당. */
/**
 * v2.622(감사 WEB-06): 프록시 표가 비었을 때의 문구(순수). 조회에 실패했으면 '추가 프록시가 없습니다' 라고
 * 단정하지 않는다 — 등록된 프록시를 읽지 못했을 뿐이고, 그 문구를 믿고 같은 프록시를 다시 등록할 수 있다.
 */
export function proxyListEmptyText(loadErr) {
  if (loadErr) return { tone: 'error', text: `프록시 목록을 불러오지 못했습니다: ${loadErr} — 등록된 프록시가 없다는 뜻이 아닙니다.` };
  return { tone: 'empty', text: '추가 프록시가 없습니다. (모두 기본 프록시 사용)' };
}

export default function ProxySettings() {
  const [cfg, setCfg] = useState(null);
  const [proxies, setProxies] = useState([]);
  const [proxiesErr, setProxiesErr] = useState(null); // v2.622(감사 WEB-06): 목록 조회 실패(빈 목록과 구분)
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [editProxy, setEditProxy] = useState(null);
  const [health, setHealth] = useState({}); // { [proxyId]: { state, reason, ms, method } }

  const testOne = async (id) => {
    setHealth((h) => ({ ...h, [id]: { state: 'testing' } }));
    const r = await postJson(`/remote/proxies/${id}/health`, {}).catch((e) => ({ ok: false, reason: e.message, method: 'error' }));
    setHealth((h) => ({ ...h, [id]: { state: r.method === 'manual' ? 'manual' : (r.ok ? 'ok' : 'fail'), reason: r.reason, ms: r.ms, method: r.method } }));
  };
  const testAll = (list) => (list || proxies).forEach((p) => testOne(p.id));

  const load = async () => {
    try {
      const r = await fetchJson('/remote/config'); setCfg(r.config); setError(null);
      fetchJson('/remote/proxies/full')
        .then((p) => { const list = Array.isArray(p?.proxies) ? p.proxies : []; setProxies(list); setProxiesErr(null); testAll(list); })
        .catch((e) => { setProxies([]); setProxiesErr(e?.message || String(e)); });
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  if (error) return <ErrorBox message={error} />;
  if (!cfg) return <Loading />;
  const flash = (ok, text) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 4500); };

  const saveCfg = async () => {
    // 보안 잔여 11-27 M1: putJson 은 400 을 던지지 않고 본문을 준다 — 서버 사유(명령 형식 · 경로 · 주소)를 보인다(예전에는 '저장 실패' 뿐)
    const r = await putJson('/remote/config', withPorts(cfg)).catch((e) => ({ ok: false, reason: e?.message || String(e) }));
    if (r.config) setCfg(r.config);
    flash(!!r.config, r.config ? '설정을 저장했습니다.' : `저장 실패: ${changeFailText(r) || '사유 미상'}`);
  };
  const testDp = async () => {
    const r = await postJson('/remote/test', { dataplane: cfg.dataplane }).catch((e) => ({ ok: false, reason: e.message }));
    flash(r.ok, r.ok ? `Data Plane 연결 성공 (${r.ms}ms)` : `실패: ${r.reason}`);
  };
  const testDeploy = async () => {
    const r = await postJson('/remote/deploy/test', { deploy: withPorts({ deploy: cfg.deploy }).deploy }).catch((e) => ({ ok: false, reason: e.message }));
    flash(r.ok, r.ok ? `SSH 접속 성공 · ${r.haproxy || ''} · cfg ${r.configReadable ? '읽기OK' : '없음'}` : `실패: ${r.reason}`);
  };
  const deployNow = async () => {
    if (!window.confirm('현재 모든 매핑을 프록시 HAProxy 설정으로 배포하고 reload할까요?')) return;
    const r = await postJson('/remote/deploy', {}).catch((e) => ({ ok: false, reason: e.message }));
    const t = deployResultText(r);   // 보안 잔여 11-27 M1: 응답은 results[] 라 r.reason 이 없다(예전 '배포 실패: undefined') — 중계 서버별 사유
    flash(t.ok, t.text);
  };
  const saveProxyForm = async (p) => {
    const r = await postJson('/remote/proxies', p).catch((e) => ({ ok: false, reason: e.message }));
    if (r.ok) { setEditProxy(null); await load(); flash(true, '프록시를 저장했습니다.'); }
    return r;   // 실패 사유는 편집 창이 창 안에 보인다(ProxyEditor saveErr)
  };
  const removeProxyForm = async (p) => {
    if (!window.confirm(`프록시 '${p.name}'을(를) 삭제할까요?`)) return;
    // v2.611 WEB2611-08: 삭제 실패를 삼키지 않는다.
    try { requireChanged(await delJson(`/remote/proxies/${p.id}`)); } catch (e) { flash(false, `프록시 삭제 실패: ${e?.message || e}`); }
    await load();
  };

  return (
    <>
      <div className="section-title" style={{ margin: '6px 0 10px' }}>중계 서버(프록시) 설정 — HAProxy</div>
      {msg && <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 8, fontSize: 13, background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)', color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.text}</div>}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 8 }}>
          <b style={{ fontSize: 14 }}>기본 프록시 · HAProxy Data Plane API</b>
          <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={!!cfg.dataplane.enabled} onChange={(e) => setCfg({ ...cfg, dataplane: { ...cfg.dataplane, enabled: e.target.checked } })} /> 사용
          </label>
        </div>
        <div className="spec-grid">
          <label>Data Plane URL<input className="input" value={cfg.dataplane.url} onChange={(e) => setCfg({ ...cfg, dataplane: { ...cfg.dataplane, url: e.target.value } })} placeholder="http://proxy:5555" /></label>
          <label>basePath<input className="input" value={cfg.dataplane.basePath} onChange={(e) => setCfg({ ...cfg, dataplane: { ...cfg.dataplane, basePath: e.target.value } })} placeholder="/v3" /></label>
          <label>사용자<input className="input" value={cfg.dataplane.username} onChange={(e) => setCfg({ ...cfg, dataplane: { ...cfg.dataplane, username: e.target.value } })} /></label>
          <label>비밀번호<input className="input" type="password" value={cfg.dataplane.password} onChange={(e) => setCfg({ ...cfg, dataplane: { ...cfg.dataplane, password: e.target.value } })} placeholder="********" /></label>
          <label>프록시 공개 주소(사용자 접속/SSH 게이트웨이)<input className="input" value={cfg.proxyHost} onChange={(e) => setCfg({ ...cfg, proxyHost: e.target.value })} placeholder="proxy.corp.com" /></label>
          <label>공개 포트 시작<input className="input" type="number" value={cfg.publicPortBase ?? ''} onChange={(e) => setCfg({ ...cfg, publicPortBase: e.target.value })} /></label>
          <label>guacd 호스트(RDP 웹콘솔, 선택)<input className="input" value={cfg.guacd.host} onChange={(e) => setCfg({ ...cfg, guacd: { ...cfg.guacd, host: e.target.value } })} placeholder="(없으면 .rdp 다운로드)" /></label>
          <label>guacd 포트<input className="input" type="number" value={cfg.guacd.port ?? ''} onChange={(e) => setCfg({ ...cfg, guacd: { ...cfg.guacd, port: e.target.value } })} /></label>
          <GuacdOptions g={cfg.guacd} onFlag={(k, v) => setCfg({ ...cfg, guacd: { ...cfg.guacd, [k]: v } })} />
        </div>
        <div className="flex gap" style={{ marginTop: 10 }}>
          <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} onClick={saveCfg}>저장</button>
          <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={testDp}>연결 테스트</button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 8 }}>
          <b style={{ fontSize: 14 }}>기본 프록시 · SSH 자동배포 (Data Plane 미사용 환경)</b>
          <label className="flex gap" style={{ alignItems: 'center', fontSize: 13 }}>
            <input type="checkbox" checked={!!cfg.deploy.enabled} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, enabled: e.target.checked } })} /> 사용
          </label>
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>프록시 서버에 SSH로 접속해 haproxy.cfg의 관리 블록을 갱신하고 검증(haproxy -c) 후 reload합니다. 원본은 자동 백업됩니다.</div>
        <div className="spec-grid">
          <label>SSH 호스트<input className="input" value={cfg.deploy.host} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, host: e.target.value } })} placeholder="proxy.corp.com" /></label>
          <label>포트<input className="input" type="number" value={cfg.deploy.port ?? ''} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, port: e.target.value } })} /></label>
          <label>사용자<input className="input" value={cfg.deploy.username} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, username: e.target.value } })} placeholder="root" /></label>
          <label>비밀번호<input className="input" type="password" value={cfg.deploy.password} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, password: e.target.value } })} placeholder="********" /></label>
          <label style={{ gridColumn: '1 / -1' }}>개인키(PEM, 선택 — 입력 시 비밀번호 대신 사용)<textarea className="input" rows={2} value={cfg.deploy.privateKey} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, privateKey: e.target.value } })} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" style={{ resize: 'vertical', fontFamily: 'monospace', fontSize: 11 }} /></label>
          <label>haproxy.cfg 경로<input className="input" value={cfg.deploy.haproxyConfigPath} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, haproxyConfigPath: e.target.value } })} /></label>
          <DeployCmdField full label="reload 명령(비우면 기본값)" value={cfg.deploy.reloadCmd} view={cfg.deployCommands?.reloadCmd} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, reloadCmd: e.target.value } })} />
          <DeployCmdField full label={<>검증 명령 ({'{file}'} = 임시 파일 · 비우면 기본값)</>} value={cfg.deploy.validateCmd} view={cfg.deployCommands?.validateCmd} onChange={(e) => setCfg({ ...cfg, deploy: { ...cfg.deploy, validateCmd: e.target.value } })} />
        </div>
        <div className="flex gap" style={{ marginTop: 10 }}>
          <button className="login-btn" style={{ flex: 'none', padding: '8px 16px' }} onClick={saveCfg}>저장</button>
          <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={testDeploy}>SSH 테스트</button>
          <button className="logout-btn" style={{ padding: '8px 14px' }} onClick={deployNow}>지금 배포 + reload</button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 8 }}>
          <b style={{ fontSize: 14 }}>vCenter별 프록시 할당</b>
          <div className="flex gap">
            <button className="logout-btn" style={{ padding: '7px 14px' }} onClick={() => testAll()}>전체 상태 테스트</button>
            <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }} onClick={() => setEditProxy({ name: '', proxyHost: '', publicPortBase: 20000, vcenterIds: [], dataplane: { enabled: false, url: '', basePath: '/v3', username: '', password: '' }, deploy: { enabled: false, host: '', port: 22, username: '', password: '', haproxyConfigPath: '/etc/haproxy/haproxy.cfg' }, guacd: { host: '', port: 4822 } })}>+ 프록시 추가</button>
          </div>
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>법인(vCenter)별로 다른 프록시 서버를 지정합니다. VM 접속 시 해당 vCenter에 할당된 프록시를 자동 사용하며, 미할당 vCenter는 위 <b>기본 프록시</b>를 씁니다. <b>상태</b> 점등: 🟢 동작 · 🔴 실패 · ⚪ 수동/대기.</div>
        {(() => {
          const ok = proxies.filter((p) => health[p.id]?.state === 'ok').length;
          const fail = proxies.filter((p) => health[p.id]?.state === 'fail').length;
          const other = proxies.length - ok - fail;
          return (
            <div className="flex gap wrap" style={{ fontSize: 13, marginBottom: 10 }}>
              <span className="badge gray">{proxiesErr ? '총 — (조회 실패)' : `총 ${proxies.length}개`}</span>
              <span className="badge green">🟢 정상 {ok}</span>
              <span className="badge red">🔴 불량 {fail}</span>
              <span className="badge gray">⚪ 대기/수동 {other}</span>
              {proxies.length > 0 && other > 0 && <span className="muted" style={{ alignSelf: 'center', fontSize: 12 }}>· '전체 상태 테스트'를 누르면 정상/불량이 갱신됩니다.</span>}
            </div>
          );
        })()}
        <div className="table-wrap">
          <STable>
            <thead><tr><th>상태</th><th>이름</th><th>프록시 주소</th><th>공개포트 시작</th><th>할당 vCenter</th><th>프로비저닝</th><th style={{ textAlign: 'right' }}>관리</th></tr></thead>
            <tbody>
              {proxies.length === 0 && (() => {
                const e = proxyListEmptyText(proxiesErr);
                return (
                  <tr><td colSpan={7} className={e.tone === 'error' ? 'center' : 'center muted'} style={{ padding: 20, ...(e.tone === 'error' ? { color: 'var(--amber)' } : {}) }}>
                    {e.text}
                    {e.tone === 'error' && <>{' '}<button className="logout-btn" style={{ padding: '4px 10px' }} onClick={load}>다시 시도</button></>}
                  </td></tr>
                );
              })()}
              {proxies.map((p) => (
                <tr key={p.id}>
                  <td><HealthDot h={health[p.id]} /></td>
                  <td><b>{p.name}</b></td>
                  <td>{p.proxyHost || '—'}</td>
                  <td>{p.publicPortBase}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{(p.vcenterIds || []).join(', ') || '—'}</td>
                  <td>{p.dataplane?.enabled ? <span className="badge green">Data Plane</span> : p.deploy?.enabled ? <span className="badge green">SSH</span> : <span className="badge gray">수동</span>}{p.guacd?.host ? <span className="badge blue" style={{ marginLeft: 4 }}>guacd</span> : null}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => testOne(p.id)}>테스트</button>{' '}
                    <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => setEditProxy(p)}>편집</button>{' '}
                    <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => removeProxyForm(p)}>삭제</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </STable>
        </div>
      </div>

      <div className="muted" style={{ fontSize: 12, lineHeight: 1.7 }}>
        접속 대상(매핑) 생성·SSH/RDP 접속은 특수기능 → <b>원격 접속</b>에서 합니다. 여기서는 중계 서버(HAProxy) 구성만 합니다.
      </div>

      {editProxy && <ProxyEditor initial={editProxy} onSave={saveProxyForm} onClose={() => setEditProxy(null)} />}
    </>
  );
}

/** Live proxy health indicator: 🟢 동작 · 🔴 실패 · 🟡 확인중 · ⚪ 수동/대기. */
export function HealthDot({ h }) {
  const map = {
    testing: ['#fbbf24', '확인중…'],
    ok: ['#22c55e', `동작 중${h?.ms ? ` · ${h.ms}ms` : ''}${h?.method ? ` (${h.method})` : ''}`],
    fail: ['#ef4444', `동작 안 함: ${h?.reason || '실패'}`],
    manual: ['#64748b', '수동 구성 (자동 프로비저닝 없음)'],
  };
  const [color, label] = map[h?.state] || ['#64748b', '대기 — 테스트를 눌러 확인'];
  return (
    <span title={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
      <span style={{ width: 11, height: 11, borderRadius: '50%', background: color, boxShadow: `0 0 7px ${color}`, display: 'inline-block' }} />
      <span className="muted">{(h?.state === 'ok') ? '동작' : h?.state === 'fail' ? '실패' : h?.state === 'testing' ? '확인중' : h?.state === 'manual' ? '수동' : '대기'}</span>
    </span>
  );
}

export function ProxyEditor({ initial, onSave, onClose }) {
  const [p, setP] = useState({ ...initial, vcenterIdsText: (initial.vcenterIds || []).join(', ') });
  const set = (k) => (e) => setP((s) => ({ ...s, [k]: e.target.value }));
  const setSub = (grp, k) => (e) => setP((s) => ({ ...s, [grp]: { ...s[grp], [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value } }));
  // 보안 잔여 11-27 M1 후속(Chromium 판독): 저장 거절 사유(400 — 명령 형식 · 경로 등)를 이 창 안에 보인다. 예전에는 부모 화면 맨 위 배너로만 나가
  //   모달에 가려 '저장을 눌러도 아무 일이 없는' 것처럼 보였다. onSave 는 { ok, reason } 을 돌려준다(성공이면 부모가 창을 닫는다).
  const [saveErr, setSaveErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true); setSaveErr(null);
    try {
      const r = await onSave({ ...withPorts(p), vcenterIds: p.vcenterIdsText.split(',').map((x) => x.trim()).filter(Boolean) });
      if (r && r.ok === false) setSaveErr(r.reason || '저장하지 못했습니다.');
    } catch (e) { setSaveErr(e?.message || String(e)); }
    finally { setSaving(false); }
  };

  return (
    <Modal title={initial.id ? `프록시 편집 — ${initial.name}` : '프록시 추가'} onClose={onClose} width={620}>
      <div className="spec-grid">
        <label>이름<input className="input" value={p.name} onChange={set('name')} placeholder="OC2-Proxy" /></label>
        <label>프록시 공개주소<input className="input" value={p.proxyHost} onChange={set('proxyHost')} placeholder="proxy-oc2.dvc" /></label>
        <label>공개포트 시작<input className="input" type="number" value={p.publicPortBase} onChange={set('publicPortBase')} /></label>
        <label style={{ gridColumn: '1 / -1' }}>할당 vCenter ID (쉼표 구분)<input className="input" value={p.vcenterIdsText} onChange={set('vcenterIdsText')} placeholder="OC2, OC3" /></label>
      </div>
      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.08)' }}>
        <label className="flex gap" style={{ alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
          <input type="checkbox" checked={!!p.dataplane?.enabled} onChange={setSub('dataplane', 'enabled')} /> <b>Data Plane API</b> 사용
        </label>
        <div className="spec-grid">
          <label>URL<input className="input" value={p.dataplane?.url || ''} onChange={setSub('dataplane', 'url')} placeholder="http://proxy-oc2:5555" /></label>
          <label>basePath<input className="input" value={p.dataplane?.basePath || '/v3'} onChange={setSub('dataplane', 'basePath')} /></label>
          <label>사용자<input className="input" value={p.dataplane?.username || ''} onChange={setSub('dataplane', 'username')} /></label>
          <label>비밀번호<input className="input" type="password" value={p.dataplane?.password || ''} onChange={setSub('dataplane', 'password')} placeholder="********" /></label>
        </div>
      </div>
      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.08)' }}>
        <label className="flex gap" style={{ alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
          <input type="checkbox" checked={!!p.deploy?.enabled} onChange={setSub('deploy', 'enabled')} /> <b>SSH 자동배포</b> 사용
        </label>
        <div className="spec-grid">
          <label>SSH 호스트<input className="input" value={p.deploy?.host || ''} onChange={setSub('deploy', 'host')} /></label>
          <label>포트<input className="input" type="number" value={p.deploy?.port ?? ''} onChange={setSub('deploy', 'port')} /></label>
          <label>사용자<input className="input" value={p.deploy?.username || ''} onChange={setSub('deploy', 'username')} /></label>
          <label>비밀번호<input className="input" type="password" value={p.deploy?.password || ''} onChange={setSub('deploy', 'password')} placeholder="********" /></label>
          <label style={{ gridColumn: '1 / -1' }}>haproxy.cfg 경로<input className="input" value={p.deploy?.haproxyConfigPath || ''} onChange={setSub('deploy', 'haproxyConfigPath')} /></label>
          {/* 보안 잔여 11-27 M1: 예전에는 이 두 칸이 없어 중계 서버의 형식 밖 옛 값을 화면에서 고칠 길이 없었다(받은 값을 보이지 않고 다시 보냈다) */}
          <DeployCmdField full label="reload 명령(비우면 기본값)" value={p.deploy?.reloadCmd} view={initial.deployCommands?.reloadCmd} onChange={setSub('deploy', 'reloadCmd')} />
          <DeployCmdField full label={<>검증 명령 ({'{file}'} = 임시 파일 · 비우면 기본값)</>} value={p.deploy?.validateCmd} view={initial.deployCommands?.validateCmd} onChange={setSub('deploy', 'validateCmd')} />
        </div>
      </div>
      <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,.08)' }}>
        <b style={{ fontSize: 13 }}>guacd (RDP 웹콘솔, 선택)</b>
        <div className="spec-grid" style={{ marginTop: 6 }}>
          <label>guacd 호스트<input className="input" value={p.guacd?.host || ''} onChange={setSub('guacd', 'host')} /></label>
          <label>포트<input className="input" type="number" value={p.guacd?.port ?? ''} onChange={setSub('guacd', 'port')} /></label>
          <GuacdOptions g={p.guacd} onFlag={(k, v) => setP((s) => ({ ...s, guacd: { ...s.guacd, [k]: v } }))} />
        </div>
      </div>
      {saveErr && <div role="alert" style={{ marginTop: 12, color: 'var(--red)', fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere', minWidth: 0 }}>저장 실패: {saveErr}</div>}
      <div className="flex gap" style={{ marginTop: 14, flexWrap: 'wrap' }}>
        <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} disabled={!p.name || saving} onClick={submit}>{saving ? '저장 중…' : '저장'}</button>
        <button className="logout-btn" style={{ padding: '9px 14px' }} onClick={onClose}>취소</button>
      </div>
    </Modal>
  );
}
