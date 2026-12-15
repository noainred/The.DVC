/**
 * 특수 기능 '아이실론 OneFS'(v3.89.0) — OneFS 웹 관리 화면에 들어가지 않고 같은 메뉴를 포탈 안에서 쓴다.
 *
 * 사용자 요청(2026-12-13): "스토리지 정보의 아이실론 메뉴에 oneFS 메뉴와 동일한 메뉴 추가 — onefs 웹 페이지 들어가지 않고 내부에서 모든 동일한 기능".
 * 시안 docs/design/isilon-onefs(① 메뉴 · 화면 ② 변경 흐름 ③ 대조표) · 컨펌: 변경 작업 포함 · 위험 작업도 조회 + 변경 · 위치 그대로 · 계정 분리.
 *
 * 설계:
 *  · 메뉴 · 탭 · 동작은 서버 카탈로그(GET /tools/isilon-onefs/catalog — onefs/menu.js) 하나 — 화면은 그것을 그린다(사본 없음).
 *  · 값은 탭을 열 때만 읽는다(폴링 없음 — 마운트 1회 + 버튼). 엣지 장비는 그 법인 엣지가 로컬에서 읽어 회신한다(서버 대기 시간만큼 기다린다).
 *  · 늦게 온 이전 응답은 버린다(요청 키 대조). 실패해도 직전 표를 지우지 않는다.
 *  · 변경은 '변경 작업 열기'(슈퍼 관리자 · 15분 뒤 자동으로 닫힘) → 양식 → 확인(장비 이름 재입력 · 위험 작업은 OTP) → 결과 → 그 탭 다시 읽기.
 *  · 판정 · 문구는 onefsText.js(순수 — 테스트).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, sendJson } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { Modal } from '../../components/Modal.jsx';
import Select from '../../components/Select.jsx';
import { hashSegments } from '../../hooks/hashTab.js';
import {
  rowsOf, pickColumns, getPath, cellText, sortValue, objectOf, objectRows, editFields, diffChanges, initialForm,
  resultTitle, viaText, waitMs, WRITE_WINDOW_MS,
} from './onefsText.js';

const DEV_KEY = 'onefs.device';
const S = {
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px' },
  pill: (on) => ({ flex: 'none', padding: '6px 12px', minHeight: 32 }),
  grp: (on) => ({ flex: 'none', padding: '9px 14px', background: 'none', border: 'none', borderBottom: `3px solid ${on ? 'var(--accent)' : 'transparent'}`, borderRadius: 0, color: on ? 'var(--text)' : 'var(--text-dim)', fontWeight: on ? 800 : 600, cursor: 'pointer', fontSize: 14 }),
  mono: { fontFamily: 'var(--mono)' },
};
const tagStyle = (tone) => ({
  display: 'inline-flex', alignItems: 'center', height: 20, padding: '0 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
  background: tone === 'bad' ? 'rgba(239,68,68,.16)' : tone === 'warn' ? 'rgba(245,158,11,.16)' : tone === 'ok' ? 'rgba(34,197,94,.16)' : tone === 'info' ? 'rgba(59,130,246,.18)' : 'rgba(139,155,180,.14)',
  color: tone === 'bad' ? '#fca5a5' : tone === 'warn' ? '#fcd34d' : tone === 'ok' ? '#86efac' : tone === 'info' ? '#93c5fd' : '#aebbd0',
});
const Tag = ({ tone, children }) => <span style={tagStyle(tone)}>{children}</span>;

function deviceFromHash() {
  const segs = hashSegments(window.location.hash);
  return segs[0] === 'tools' && segs[1] === 'isilon-onefs' && segs[2] === 'd' && segs[3] ? decodeURIComponent(segs[3]) : '';
}

export default function IsilonOnefsTool() {
  const [cat, setCat] = useState(null);
  const [devices, setDevices] = useState(null);
  const [err, setErr] = useState(null);
  const [devId, setDevId] = useState(() => deviceFromHash() || (() => { try { return localStorage.getItem(DEV_KEY) || ''; } catch { return ''; } })());
  const [group, setGroup] = useState('dashboard');
  const [menuKey, setMenuKey] = useState('overview');
  const [tabKey, setTabKey] = useState('');
  const [zone, setZone] = useState('');
  const [path, setPath] = useState('/ifs');
  const [read, setRead] = useState({ key: '', loading: false, res: null });
  const [writeUntil, setWriteUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [action, setAction] = useState(null);   // { a, row }
  const [jsonRow, setJsonRow] = useState(null);
  const [nonce, setNonce] = useState(0);   // 경로 이동(탐색기)처럼 값을 바꾼 뒤 바로 다시 읽을 때
  const reqKey = useRef('');

  useEffect(() => {
    let dead = false;
    Promise.all([fetchJson('/tools/isilon-onefs/catalog'), fetchJson('/tools/isilon-onefs/devices')])
      .then(([c, d]) => { if (!dead) { setCat(c); setDevices(d.devices || []); } })
      .catch((e) => { if (!dead) setErr(e); });
    return () => { dead = true; };
  }, []);
  // 장비가 정해지지 않았거나 없는 id 면 첫 장비
  useEffect(() => {
    if (!devices || !devices.length) return;
    if (!devices.some((d) => d.id === devId)) setDevId(devices[0].id);
  }, [devices, devId]);
  useEffect(() => { try { if (devId) localStorage.setItem(DEV_KEY, devId); } catch { /* */ } }, [devId]);
  // 변경 작업 열림 — 남은 시간 표시 · 시한이 지나면 닫는다
  //   폴링이 아니라 시계 하나(다음 15초 또는 닫히는 시각까지 한 번 — 다시 그린 뒤 다음 것을 잡는다)
  useEffect(() => {
    if (!writeUntil) return undefined;
    const t = setTimeout(() => { const n = Date.now(); setNow(n); if (n >= writeUntil) setWriteUntil(0); }, Math.max(250, Math.min(15_000, writeUntil - Date.now())));
    return () => clearTimeout(t);
  }, [writeUntil, now]);

  const menus = cat?.menus || [];
  const menu = menus.find((m) => m.key === menuKey) || null;
  const tab = menu ? (menu.tabs.find((x) => x.key === tabKey) || menu.tabs[0]) : null;
  const dev = (devices || []).find((d) => d.id === devId) || null;
  const writeOn = !!writeUntil && now < writeUntil && !!cat?.canChange;

  // 반증 C1: 응답은 그것을 읽은 선택(장비 · 메뉴 · 탭)에 묶는다 — 다른 장비 · 탭의 표가 남아 그 행으로 변경을 보내지 않게.
  //   반증 C2: 존 탭은 '읽은 존' 을 함께 남기고, 변경 요청에는 칸의 지금 값이 아니라 읽은 존을 싣는다.
  const curSel = dev && menu && tab ? `${dev.id}|${menu.key}|${tab.key}` : '';
  const doRead = useCallback(async () => {
    if (!dev || !menu || !tab) return;
    const sel = `${dev.id}|${menu.key}|${tab.key}`;
    const usedZone = tab.zone ? zone.trim() : '';
    const key = `${sel}|${usedZone}|${tab.ask ? path : ''}|${Date.now()}`;
    reqKey.current = key;
    setRead((r) => (r.sel === sel ? { ...r, key, loading: true } : { key, sel, loading: true, res: null, prev: null, readZone: '' }));
    let res;
    try {
      res = await fetchJson(`/tools/isilon-onefs/${encodeURIComponent(dev.id)}/read`, { menu: menu.key, tab: tab.key, zone: tab.zone ? usedZone : undefined, path: tab.ask ? path : undefined },
        undefined, { timeoutMs: waitMs(cat?.limits, 'read'), retries: 0 });
    } catch (e) { res = { ok: false, code: 'error', reason: String(e?.message || e) }; }
    if (reqKey.current !== key) return;   // 늦게 온 이전 응답은 버린다
    setRead((r) => ({ key, sel, loading: false, res, prev: res.ok ? res : (r.res?.ok ? r.res : r.prev), readZone: res.ok ? usedZone : r.readZone }));
  }, [dev, menu, tab, zone, path, cat]);
  useEffect(() => { doRead(); }, [dev?.id, menu?.key, tab?.key, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickGroup = (g) => { setGroup(g); const m = menus.find((x) => x.group === g); if (m) { setMenuKey(m.key); setTabKey(''); } };
  const pickMenu = (k) => { setMenuKey(k); setTabKey(''); };

  if (err) return <ErrorBox error={err} />;
  if (!cat || !devices) return <Loading />;

  const groupMenus = menus.filter((m) => m.group === group);
  const mine = read.sel === curSel;   // 지금 선택을 읽은 응답인가
  const res = mine ? read.res : null;
  const shown = !mine ? null : res?.ok ? res : read.prev && read.prev.ok ? read.prev : null;
  const zoneMoved = !!tab?.zone && zone.trim() !== (read.readZone || '');
  // 동작은 지금 선택을 다 읽은 뒤에만(읽는 중 · 다른 선택의 표 · 존 칸만 바뀐 상태에서는 잠근다)
  const actOn = writeOn && mine && !read.loading && !!shown && !zoneMoved;
  const lockWhy = !writeOn ? '변경 작업을 열어야 누를 수 있습니다' : read.loading ? '읽는 중입니다 — 다 읽은 뒤 누를 수 있습니다'
    : zoneMoved ? '존 칸을 바꿨습니다 — Enter 나 이 화면 다시 읽기로 그 존을 읽은 뒤 누를 수 있습니다' : !shown ? '이 화면을 읽지 못했습니다 — 다시 읽은 뒤 누를 수 있습니다' : '';
  const tabActions = (menu?.actions || []).filter((a) => a.tab === tab?.key);
  const topActions = tabActions.filter((a) => !a.row);
  const rowActions = tabActions.filter((a) => a.row);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ ...S.bar, justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0, flex: '1 1 380px' }}>
          <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>OneFS 웹 관리 화면에 들어가지 않고 같은 메뉴를 포탈 안에서 봅니다. 엣지가 수집하는 장비는 그 법인 엣지가 로컬 클러스터에서 읽고 바꿉니다.</div>
        </div>
        {cat.canChange ? (
          <div role="group" aria-label="작업 방식" style={{ display: 'inline-flex', gap: 3, background: 'var(--panel-deep)', border: '1px solid var(--border)', borderRadius: 10, padding: 3 }}>
            <button type="button" className={writeOn ? 'tab' : 'login-btn'} style={S.pill()} onClick={() => setWriteUntil(0)}>조회 전용</button>
            <button type="button" className={writeOn ? 'login-btn' : 'tab'} style={S.pill()} onClick={() => { const n = Date.now(); setNow(n); setWriteUntil(n + WRITE_WINDOW_MS); }}>변경 작업 열기</button>
          </div>
        ) : <span className="muted" style={{ fontSize: 12 }}>변경 작업은 슈퍼 관리자(조회 · 쓰기 전체 범위)만 열 수 있습니다.</span>}
      </div>

      <div className="card" style={{ ...S.bar, padding: '10px 14px' }}>
        <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minWidth: 0 }}>클러스터
          <Select className="select" value={devId} onChange={(e) => setDevId(e.target.value)} style={{ maxWidth: '100%' }}>
            {devices.map((d) => <option key={d.id} value={d.id}>{d.datacenter ? `${d.datacenter} · ` : ''}{d.name}</option>)}
          </Select>
        </label>
        {dev ? (
          <>
            <span className="muted" style={{ fontSize: 12 }}>{dev.agent ? <>수집 <b style={{ color: 'var(--text)' }}>법인 엣지 {dev.agent}</b> → 로컬 클러스터</> : <>수집 <b style={{ color: 'var(--text)' }}>중앙 직접</b></>}</span>
            {dev.demo ? <Tag tone="info">데모 장비 — 장비에 접속하지 않음</Tag>
              : dev.hasOpAccount ? <Tag tone="ok">변경용 계정 {dev.opUsername}</Tag> : <Tag tone="warn">변경용 계정 없음 — 조회만</Tag>}
          </>
        ) : null}
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="tab" style={S.pill()} onClick={doRead} disabled={read.loading}>{read.loading ? '읽는 중…' : '이 화면 다시 읽기'}</button>
        </div>
      </div>

      {!devices.length ? (
        <div className="card" style={{ padding: 16 }}>등록된 아이실론이 없습니다 — 스토리지 › 스토리지 현황에서 아이실론(PowerScale) 장비를 등록하면 여기에 나옵니다.</div>
      ) : null}

      {writeOn ? (
        <div style={{ ...S.bar, padding: '10px 14px', border: '1px solid rgba(245,158,11,.45)', background: 'rgba(245,158,11,.08)', borderRadius: 10, fontSize: 12.5 }}>
          <b style={{ color: '#fcd34d' }}>변경 작업이 열려 있습니다</b>
          <span style={{ minWidth: 0 }}>만들기 · 수정 · 삭제는 장비 이름을 다시 입력해 확인한 뒤 실행하고(위험 작업은 OTP 도) 감사 로그에 남깁니다. {Math.max(1, Math.ceil((writeUntil - now) / 60000))}분 뒤 자동으로 조회 전용으로 돌아갑니다.</span>
        </div>
      ) : null}

      {dev ? (
        <nav aria-label="OneFS 메뉴" className="card" style={{ display: 'flex', flexDirection: 'column', padding: 0, minWidth: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 2, padding: '0 8px', borderBottom: '1px solid var(--border-soft)' }}>
            {cat.groups.map((g) => <button key={g.key} type="button" style={S.grp(g.key === group)} onClick={() => pickGroup(g.key)}>{g.label}</button>)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 8 }}>
            {groupMenus.map((m) => (
              <button key={m.key} type="button" className={m.key === menuKey ? 'login-btn' : 'tab'} style={S.pill()} onClick={() => pickMenu(m.key)}>
                {m.label}{!m.area ? <span style={{ marginLeft: 6 }}><Tag tone="info">새 영역</Tag></span> : null}
              </button>
            ))}
          </div>
        </nav>
      ) : null}

      {dev && menu && tab ? (
        <div className="card" style={{ padding: 0, minWidth: 0 }}>
          <div style={{ ...S.bar, padding: '12px 16px', borderBottom: '1px solid var(--border-soft)' }}>
            <b style={{ fontSize: 14 }}>{menu.label}</b>
            {menu.tabs.length > 1 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {menu.tabs.map((x) => <button key={x.key} type="button" className={x.key === tab.key ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '4px 10px', fontSize: 12.5 }} onClick={() => setTabKey(x.key)}>{x.label}</button>)}
              </div>
            ) : null}
            <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              {tab.zone ? (
                <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>액세스 존
                  <input className="input" style={{ width: 120 }} placeholder="System" value={zone} onChange={(e) => setZone(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doRead(); }} />
                </label>
              ) : null}
              {topActions.map((a) => (
                <button key={a.key} type="button" className={actOn ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '6px 12px', opacity: actOn ? 1 : 0.55 }} disabled={!actOn}
                  title={actOn ? (a.note || '') : lockWhy} onClick={() => setAction({ a, row: null, zone: read.readZone })}>
                  {a.label}{a.risk === 'danger' ? ' ⚠' : ''}{writeOn ? '' : ' · 잠김'}
                </button>
              ))}
            </div>
          </div>
          {tab.ask === 'path' ? (
            <div style={{ ...S.bar, padding: '10px 16px', borderBottom: '1px solid var(--border-soft)' }}>
              <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, flex: '1 1 320px', minWidth: 0 }}>경로
                <input className="input" style={{ ...S.mono, flex: 1, minWidth: 0 }} value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') doRead(); }} />
              </label>
              <button type="button" className="tab" style={S.pill()} onClick={() => { const p = path.replace(/\/[^/]+\/?$/, '') || '/ifs'; setPath(p.startsWith('/ifs') ? p : '/ifs'); setNonce((n) => n + 1); }}>위로</button>
              <button type="button" className="login-btn" style={S.pill()} onClick={doRead}>열기</button>
            </div>
          ) : null}
          <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <ReadState read={read} res={res} shown={shown} />
            {writeOn && zoneMoved ? <div style={{ fontSize: 12.5, color: '#fcd34d' }}>{lockWhy}</div> : null}
            {shown ? <TabBody tab={tab} res={shown} rowActions={rowActions} writeOn={actOn} lockWhy={lockWhy} onAction={(a, row) => setAction({ a, row, zone: read.readZone })} onJson={setJsonRow}
              onOpenDir={(name) => { setPath(`${(shown.value?.path || path).replace(/\/$/, '')}/${name}`); setNonce((n) => n + 1); }} pathNow={shown.value?.path || path} /> : null}
          </div>
        </div>
      ) : null}

      {action && dev ? (
        <ActionModal a={action.a} row={action.row} dev={dev} menu={menu} tab={tab} zone={action.zone || ''} cat={cat}
          onClose={() => setAction(null)} onDone={() => { setAction(null); doRead(); }} />
      ) : null}
      {jsonRow ? (
        <Modal title="원문(JSON)" onClose={() => setJsonRow(null)} width={760}>
          <pre style={{ ...S.mono, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: 0 }}>{JSON.stringify(jsonRow, null, 2)}</pre>
        </Modal>
      ) : null}
    </div>
  );
}

function ReadState({ read, res, shown }) {
  if (read.loading) return <div className="muted" style={{ fontSize: 12.5 }}>읽는 중… 엣지 장비는 그 법인 엣지가 가져가 회신할 때까지 기다립니다.</div>;
  if (!res) return null;
  if (!res.ok) {
    return (
      <div className="card" style={{ padding: '10px 13px', borderColor: 'var(--red)', fontSize: 12.5, lineHeight: 1.6, minWidth: 0 }}>
        <b>{resultTitle(res)}</b> — <span style={{ wordBreak: 'break-word' }}>{res.reason}</span>
        {Array.isArray(res.tried) && res.tried.length ? (
          <div className="muted" style={{ marginTop: 6 }}>시도한 경로: {res.tried.map((x) => `${x.endpoint} → ${x.error}`).join(' · ')}</div>
        ) : null}
        {shown ? <div className="muted" style={{ marginTop: 6 }}>아래는 직전에 읽은 값입니다.</div> : null}
      </div>
    );
  }
  const v = res.value || {};
  return (
    <div className="muted" style={{ fontSize: 12, display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
      <span>{viaText(res.via, res.agent)}</span>
      {v.endpoint ? <span style={{ ...S.mono, overflowWrap: 'anywhere', minWidth: 0 }}>{v.endpoint}</span> : null}
      {v.truncated ? <Tag tone="warn">응답이 커서 일부만 받음</Tag> : null}
      {Array.isArray(v.tried) && v.tried.length ? <span>앞 경로 {v.tried.length}개는 이 판에 없어 건너뜀</span> : null}
    </div>
  );
}

function TabBody({ tab, res, rowActions, writeOn, lockWhy, onAction, onJson, onOpenDir, pathNow }) {
  const data = res.value?.data;
  const rows = useMemo(() => (tab.list ? rowsOf(tab, data) : []), [tab, data]);
  const picked = useMemo(() => pickColumns(tab, rows), [tab, rows]);
  if (data === null || data === undefined) return <div className="muted">{res.value?.truncated ? '응답이 상한보다 커서 받지 않았습니다 — 조건을 좁혀 다시 읽으세요.' : '장비가 빈 응답을 돌려줬습니다.'}</div>;
  if (!tab.list) {
    const obj = objectOf(data);
    const items = objectRows(obj);
    return (
      <div className="table-wrap">
        <STable minWidth={520}>
          <thead><tr><th style={{ width: '34%' }}>항목</th><th>값</th></tr></thead>
          <tbody>
            {items.length ? items.map((it) => <tr key={it.k}><td style={S.mono}>{it.k}</td><td style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{cellText(it.v)}</td></tr>)
              : <tr><td colSpan={2} className="muted">항목이 없습니다.</td></tr>}
          </tbody>
        </STable>
      </div>
    );
  }
  const idKey = tab.id || 'id';
  return (
    <>
      <div className="muted" style={{ fontSize: 12 }}>
        {rows.length}행{picked.auto ? ' · 카탈로그의 열 이름이 이 장비 응답에 없어 응답의 칸으로 그렸습니다' : picked.dropped ? ` · 이 장비 응답에 없는 열 ${picked.dropped}개는 뺐습니다` : ''}
      </div>
      <div className="table-wrap">
        <STable minWidth={Math.max(640, picked.columns.length * 130 + 160)} limit={500}>
          <thead><tr>{picked.columns.map((c) => <th key={c.f}>{c.l}</th>)}<th data-nosort>동작</th></tr></thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={picked.columns.length + 1} className="muted">항목이 없습니다.</td></tr> : rows.map((r, i) => (
              <tr key={`${String(getPath(r, idKey) ?? '')}|${i}`}>
                {picked.columns.map((c) => {
                  const v = getPath(r, c.f);
                  const dir = tab.ask === 'path' && c.f === 'name' && r.type === 'container';
                  return (
                    <td key={c.f} data-sort={sortValue(v, c.fmt)} style={{ whiteSpace: 'normal', wordBreak: 'break-word', maxWidth: 360 }}>
                      {dir ? <button type="button" className="qn-btn" onClick={() => onOpenDir(String(v))}>{cellText(v, c.fmt)}/</button> : cellText(v, c.fmt)}
                    </td>
                  );
                })}
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className="qn-btn" onClick={() => onJson(r)}>보기</button>
                  {rowActions.map((a) => (
                    <button key={a.key} type="button" className="qn-btn" disabled={!writeOn} style={{ opacity: writeOn ? 1 : 0.5 }}
                      title={writeOn ? (a.note || '') : lockWhy} onClick={() => onAction(a, tab.ask === 'path' ? { ...r, '@path': pathNow } : r)}>
                      {a.label}{a.risk === 'danger' ? ' ⚠' : ''}
                    </button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>
    </>
  );
}

function ActionModal({ a, row, dev, menu, tab, zone, cat, onClose, onDone }) {
  const fields = a.fields || [];
  const generic = a.kind === 'edit' || a.kind === 'settings';
  const [genericBase, setGenericBase] = useState(null);   // settings: 현재 값을 다시 읽는다
  const [form, setForm] = useState(() => initialForm(fields));
  const [gform, setGform] = useState({});
  const [step, setStep] = useState('input');   // input → confirm → result
  const [confirm, setConfirm] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [formErr, setFormErr] = useState(null);
  const danger = a.risk === 'danger';

  useEffect(() => {
    if (!generic) return;
    if (a.kind === 'edit') { setGenericBase(row || {}); return; }
    let dead = false;
    fetchJson(`/tools/isilon-onefs/${encodeURIComponent(dev.id)}/read`, { menu: menu.key, tab: a.tab, zone: tab?.zone ? zone : undefined }, undefined, { timeoutMs: waitMs(cat?.limits, 'read'), retries: 0 })
      .then((r) => { if (!dead) setGenericBase(r.ok ? objectOf(r.value?.data) || {} : { __err: r.reason || '현재 값을 읽지 못했습니다' }); })
      .catch((e) => { if (!dead) setGenericBase({ __err: String(e?.message || e) }); });
    return () => { dead = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const gfields = useMemo(() => (genericBase && !genericBase.__err ? editFields(genericBase) : []), [genericBase]);
  useEffect(() => { if (gfields.length) setGform(Object.fromEntries(gfields.map((f) => [f.k, f.initial]))); }, [gfields]);

  const buildBody = () => {
    if (generic) {
      const d = diffChanges(gfields, gform);
      if (d.error) return { error: d.error.reason };
      if (!Object.keys(d.changes).length) return { error: '바꾼 칸이 없습니다.' };
      return { body: { changes: d.changes } };
    }
    return { body: { params: form } };
  };
  const go = async () => {
    const b = buildBody();
    if (b.error) { setFormErr(b.error); return; }
    setBusy(true);
    let r;
    try {
      r = await sendJson(`/tools/isilon-onefs/${encodeURIComponent(dev.id)}/change`, 'POST',
        { menu: menu.key, action: a.key, row: row || undefined, zone: zone || undefined, confirm, otp: danger ? otp : undefined, ...b.body }, { timeoutMs: waitMs(cat?.limits, 'change') });
    } catch (e) { r = { ok: false, code: typeof e?.body?.code === 'string' ? e.body.code : 'error', reason: String(e?.message || e) }; }   // 반증 L4: 403 을 모두 OTP 로 단정하지 않는다
    setBusy(false);
    if (!r.ok && (r.code === 'bad-input' || r.code === 'confirm')) { setFormErr(r.reason); if (r.code === 'bad-input') setStep('input'); return; }
    setResult(r); setStep('result');
  };

  const target = row ? `${row['@lnn'] != null ? `노드 ${row['@lnn']} · ` : ''}${String(getPath(row, tab?.id || 'id') ?? row.name ?? '')}` : '';
  return (
    <Modal title={`${menu.label} · ${a.label}${target ? ` — ${target}` : ''}`} onClose={onClose} width={640}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {danger ? <div style={{ padding: '8px 12px', border: '1px solid rgba(239,68,68,.5)', background: 'rgba(239,68,68,.08)', borderRadius: 8, fontSize: 12.5 }}><b style={{ color: '#fca5a5' }}>위험 작업</b> — {a.note || '접속이 끊기거나 되돌리기 어려운 작업입니다.'} 실행하려면 장비 이름과 본인 OTP 가 필요합니다.</div>
          : a.note ? <div className="muted" style={{ fontSize: 12.5 }}>{a.note}</div> : null}
        {step === 'input' ? (
          <>
            {generic ? (
              genericBase === null ? <Loading /> : genericBase.__err ? <div className="muted">현재 값을 읽지 못했습니다 — {genericBase.__err}</div> : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
                  {gfields.map((f) => (
                    <label key={f.k} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, minWidth: 0 }}>
                      <span className="muted" style={S.mono}>{f.k}</span>
                      {f.kind === 'bool' ? <input type="checkbox" checked={!!gform[f.k]} onChange={(e) => setGform({ ...gform, [f.k]: e.target.checked })} style={{ width: 18, height: 18 }} />
                        : f.kind === 'list' ? <textarea className="input" rows={3} value={gform[f.k] ?? ''} onChange={(e) => setGform({ ...gform, [f.k]: e.target.value })} />
                          : <input className="input" value={gform[f.k] ?? ''} onChange={(e) => setGform({ ...gform, [f.k]: e.target.value })} />}
                    </label>
                  ))}
                  {!gfields.length ? <div className="muted">일반 수정으로 바꿀 수 있는 칸(글자 · 수 · 예/아니오 · 글자 목록)이 없습니다.</div> : null}
                </div>
              )
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
                {fields.map((f) => (
                  <label key={f.k} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, minWidth: 0, gridColumn: f.t === 'json' || f.t === 'list' ? '1 / -1' : undefined }}>
                    <span className="muted">{f.l}{f.req ? ' *' : ''}</span>
                    {f.t === 'bool' ? <input type="checkbox" checked={!!form[f.k]} onChange={(e) => setForm({ ...form, [f.k]: e.target.checked })} style={{ width: 18, height: 18 }} />
                      : f.t === 'select' ? <Select sort={false} className="select" value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })}><option value="">—</option>{(f.opts || []).map((o) => <option key={o} value={o}>{o}</option>)}</Select>
                        : f.t === 'json' || f.t === 'list' ? <textarea className="input" rows={f.t === 'json' ? 4 : 3} style={S.mono} placeholder={f.ph || ''} value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />
                          : <input className="input" type={f.t === 'secret' ? 'password' : 'text'} autoComplete={f.t === 'secret' ? 'new-password' : 'off'} style={f.t === 'path' ? S.mono : undefined}
                            placeholder={f.ph || ''} value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />}
                  </label>
                ))}
                {!fields.length ? <div className="muted">입력할 값이 없습니다 — 다음 단계에서 확인만 합니다.</div> : null}
              </div>
            )}
            {formErr ? <div style={{ color: '#fca5a5', fontSize: 12.5 }}>{formErr}</div> : null}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="tab" onClick={onClose}>취소</button>
              <button type="button" className="login-btn" disabled={generic && (!genericBase || genericBase.__err)}
                onClick={() => { const b = buildBody(); if (b.error) setFormErr(b.error); else { setFormErr(null); setStep('confirm'); } }}>다음 — 확인</button>
            </div>
          </>
        ) : null}
        {step === 'confirm' ? (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, auto) 1fr', gap: '6px 12px', fontSize: 13 }}>
              <span className="muted">대상</span><b style={{ minWidth: 0, wordBreak: 'break-word' }}>{dev.datacenter ? `${dev.datacenter} · ` : ''}{dev.name}</b>
              <span className="muted">하는 일</span><span>{menu.label} › {a.label}{target ? ` — ${target}` : ''}</span>
              <span className="muted">실행 위치</span><span>{dev.demo ? '데모 — 장비에 보내지 않음' : dev.agent ? `법인 엣지 ${dev.agent} → 로컬 클러스터(중앙은 작업만 보냄)` : '중앙 → 클러스터'}</span>
              <span className="muted">쓰는 계정</span><span>변경용 계정{dev.opUsername ? ` ${dev.opUsername}` : ''}</span>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span className="muted">계속하려면 장비 이름을 그대로 입력하세요</span>
              <input className="input" style={S.mono} placeholder={dev.name} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </label>
            {danger && cat?.otpRequired ? (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span className="muted">본인 OTP(위험 작업)</span>
                <input className="input" inputMode="numeric" style={{ ...S.mono, width: 140 }} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))} autoComplete="one-time-code" />
              </label>
            ) : null}
            {formErr ? <div style={{ color: '#fca5a5', fontSize: 12.5 }}>{formErr}</div> : null}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="tab" onClick={() => setStep('input')} disabled={busy}>뒤로</button>
              <button type="button" className="login-btn" disabled={busy || confirm.trim() !== String(dev.name).trim() || (danger && cat?.otpRequired && otp.length < 6)} onClick={go}>
                {busy ? '실행 중…' : '실행'}
              </button>
            </div>
          </>
        ) : null}
        {step === 'result' && result ? (
          <>
            <div className="card" style={{ padding: '10px 13px', borderColor: result.ok ? 'var(--green)' : result.code === 'unknown' ? 'var(--amber)' : 'var(--red)', fontSize: 13, lineHeight: 1.6 }}>
              <b>{resultTitle(result)}</b>
              {result.ok ? <span> — 장비 응답 {result.value?.status ?? '—'}</span> : <span style={{ wordBreak: 'break-word' }}> — {result.reason}</span>}
              {result.code === 'unknown' ? <div className="muted">포탈은 다시 보내지 않습니다. 목록을 다시 읽어 반영됐는지 확인하세요.</div> : null}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="login-btn" onClick={onDone}>닫고 다시 읽기</button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
