/**
 * 특수 기능 › 서비스 인벤토리(도구 키 svc-inventory, v2.887) — VM + 베어메탈을 서비스 단위로 통합 관리.
 *   설계: docs/design/service-map/README.md · 사용자 선택 '시안 2'(서비스별 전 법인 · 카탈로그 + 커버리지 매트릭스) + 1·2단계 전부.
 *   v3.101 메뉴 단순화: docs/design/svc-inventory-simplify(사용자 컨펌 'A안 + 드로어') — 탭 5 → 2(서비스 · 정리할 것) · KPI 5 → 3 ·
 *   띠 4장 → '확인할 것' 한 줄 · '⚙ 설정' 속성 카드 → 서비스 상세 드로어(SvcDrawer) · 한 번 정해 두는 것(규칙 · 전역 · 폴더 · 태그 · 유지 관리)은
 *   설정 화면('#/tools/svc-inventory/settings' — Settings.jsx) · 좁은 화면은 트리 대신 고르기 상자.
 *
 * 두 축: [서비스별(전 법인)] 전역 카탈로그 · 매트릭스 · 법인별 투입 자원  ↔  [법인별 인프라] 법인 › 폴더 › 서비스 트리 · 정리할 것.
 * ⚠ 소속 판정·합산은 서버(servicemap/*)가 한다. 이 파일은 조립과 쓰기 요청만 — 문구는 svcInventoryText.js.
 * ⚠ 폴링하지 않는다(마운트 1회 + 새로고침 + 쓰기 뒤 재조회). 늦게 온 이전 응답은 버린다.
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, canCsv, downloadFile } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import BoldText from '../../components/boldText.jsx';
import { useNarrowScreen } from '../../components/useNarrowScreen.js';
import { isUnderBase } from '../../hooks/hashTab.js';
import { Card } from './shared.jsx';
import { TierBadge, UsagePair, MemberCount, FaultCell, BackupCell, SrcCell, MembersPanel } from './svcInventory/parts.jsx';
import { TodoView } from './svcInventory/Queues.jsx';
import GlobalAxis from './svcInventory/GlobalAxis.jsx';
import PinModal from './svcInventory/PinModal.jsx';
import SvcDrawer from './svcInventory/SvcDrawer.jsx';
import SvcInvSettings from './svcInventory/Settings.jsx';
import { folderTreeOf, opErrorText, csvNameOf, FAULT_REASON, filterServices, writeResultNote, staleAfterWrite, heldText, reloadFailText, withEmptyStats, SVCINV_BASE, svcInvRouteOf, svcInvHashOf, todoSummary, noticeItems, narrowOptions, narrowIndexOf, liveSel, selAfterRename } from './svcInventoryText.js';
import { pressable } from '../../components/pressable.js';
import { numOrNull } from '../../numOrNull.js';
import { storeUnreadNote } from '../loadErrorText.js';   // 화면 반증 11c: 읽기 오류면 손상 · 초기화 안내를 하지 않는다

const AXIS_KEY = 'svcinv.axis';
const btn = { padding: '6px 12px', flex: 'none' };
const rowBtn = { padding: '3px 10px', fontSize: 12, flex: 'none' };
const readAxis = () => { try { return localStorage.getItem(AXIS_KEY) === 'corp' ? 'corp' : 'svc'; } catch { return 'svc'; } };
const readRoute = () => { try { return svcInvRouteOf(window.location.hash); } catch { return svcInvRouteOf(''); } };
// 트리 · 좁은 화면 고르기 상자와 같은 기준 폭(styles.css .svcinv-layout 의 1100px 과 같은 값 — 8차 보강 W11)
const NARROW_Q = '(max-width: 1099px)';

const INTRO = 'VM(vCenter)과 베어메탈(iDRAC)을 **서비스 단위**로 묶어 봅니다. ESXi 호스트는 구성원이 아니라 **그 서비스 VM 이 올라간 호스트로 파생**됩니다. '
  + '소속은 **고정 → vCenter 폴더 규칙(VM) · 물리서버 폴더 규칙(베어메탈) → 스캔 엔트리 라벨 → 태그(선택) → 이름 규칙(선택)** 순이고, 어디에도 안 걸리면 **(미지정)** 으로 따로 셉니다. 서비스는 사람이 만들고 자동 규칙은 기존 서비스에만 붙습니다.';

/** 머리글의 '더 보기 ▾' — 자주 쓰지 않는 동작(입력 다시 읽기 · CSV). 바깥을 누르거나 Esc 면 닫힌다(FocusMonTool 의 펼침과 같은 방식). */
function MoreMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);   // 펼침 칸의 왼쪽 위치 — 단추가 줄바꿈으로 왼쪽에 오면 오른쪽 맞춤이 화면 밖으로 나간다(400px)
  const ref = useRef(null);
  const btnRef = useRef(null);
  const toggle = () => {
    if (open) { setOpen(false); return; }
    let p = null;
    try {
      const r = ref.current.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth || 0;
      const w = Math.max(200, Math.min(320, vw - 24));
      p = { left: Math.round(Math.min(Math.max(r.right - w, 12), vw - 12 - w) - r.left), right: 'auto', width: w };
    } catch { p = null; }
    setPos(p); setOpen(true);
  };
  useEffect(() => {
    if (!open) return undefined;
    const off = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); try { btnRef.current?.focus(); } catch { /* 사라진 단추 */ } } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="svcinv-more" ref={ref}>
      <button ref={btnRef} type="button" className="logout-btn" style={btn} aria-expanded={open} onClick={toggle}>{label}</button>
      {open ? (
        <div className="svcinv-more-pop" role="group" aria-label="더 보기" style={pos || undefined}>
          {items.map((it) => (
            <button key={it.key} type="button" className="svcinv-more-item" disabled={!!it.disabled} title={it.title} onClick={() => { setOpen(false); it.onClick(); }}>
              <b>{it.label}</b>{it.sub ? <span>{it.sub}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function SvcInventory() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [axis, setAxisState] = useState(readAxis);
  // 트리 선택 — 고른 값(selRaw)은 그대로 두고 화면은 지금 있는 것으로 보정한 sel 을 쓴다(liveSel — 설정에서 폴더를 바꾸거나 지운 뒤 · 다른 사람이 지운 뒤 · 반증 1).
  const [selRaw, setSel] = useState({ type: 'all' });
  const [view, setView] = useState('svc');   // 'svc' 서비스 | 'todo' 정리할 것(예전 미지정 · 매핑 안 된 값 · 검토 탭을 합침)
  const [selRow, setSelRow] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const [adding, setAdding] = useState(false);
  const [fv, setFv] = useState({});
  const [pin, setPin] = useState(null);
  // 서비스 상세 드로어 — 연 서비스 id(예전 '⚙ 설정' 속성 카드와 같은 상태 · 2026-12-02 사용자 '평소에는 숨김') · 탭
  const [attrFor, setAttrFor] = useState('');
  const [drawerTab, setDrawerTab] = useState('overview');
  const [gsel, setGsel] = useState('');
  const [gcorp, setGcorp] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const mainKeyRef = useRef(0);
  const [flt, setFlt] = useState({ q: '', tier1: false, noOwner: false });   // 서비스별 현황 표 검색·필터(5차 M8)
  const [regions, setRegions] = useState(() => new Map());
  const [help, setHelp] = useState(false);          // '읽는 법'(소속 순서 · 권한 안내) — 평소에는 접는다
  const [noticeOpen, setNoticeOpen] = useState(false);
  const seq = useRef(0);
  // 좁은 화면(트리와 내용이 세로로 쌓이는 폭)에서는 트리 대신 고르기 상자 — 예전에는 트리로 고른 뒤 툴바로 스크롤했다(8차 보강 W11)
  const narrow = useNarrowScreen(NARROW_Q);
  // 주소 — 본 화면 · 설정. 다른 도구로 떠나는 해시 변화는 무시한다(isUnderBase — 남의 화면 주소로 이 화면 상태를 바꾸지 않는다).
  const [route, setRoute] = useState(readRoute);
  const routeRef = useRef(route);
  useEffect(() => {
    const on = () => {
      const h = window.location.hash;
      if (!isUnderBase(h, SVCINV_BASE)) return;
      const r = svcInvRouteOf(h);
      const prev = routeRef.current;
      routeRef.current = r;
      setRoute(r);
      if (r.view === 'settings') { setAttrFor(''); setPin(null); setAdding(false); }   // 설정으로 가면 드로어 · 고정 창은 닫는다(돌아왔을 때 저장 안 한 편집이 말없이 다시 뜨지 않게)
      // 보기 · 절이 바뀌면 맨 위로 — 아래쪽 링크(드로어 '소속 근거' · 툴바 '폴더 관리')로 오면 새 화면 중간이 보였다(400 실측). 같은 절에서 법인만 바꾸면 그대로 둔다.
      if (prev.view !== r.view || prev.section !== r.section) { try { window.scrollTo(0, 0); } catch { /* 스크롤 못 해도 화면은 그대로 */ } }
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // load → 'ok'(이 응답을 화면에 실음) · 'stale'(늦게 와서 버림 — 2차 반증 2) · 'fail'(읽지 못함 — 보던 값은 그대로 두고 띠로 알린다 · 8차 보강 W1).
  // fresh 는 재시도하지 않는다(429 를 일시 오류로 보고 두 번 더 물으면 늦게 와 문구를 덮는다). 실패는 던진다 — 부르는 쪽이 나눈다.
  const [loadedAt, setLoadedAt] = useState(0);
  const [errOpen, setErrOpen] = useState(false);
  const load = useCallback(async (fresh = false) => {
    const my = ++seq.current;
    // compact: 빈 집계는 null + emptyStat 한 벌(8차 보강 C10 — 옛 번들은 청하지 않아 꽉 찬 집계를 받는다)
    try { const r = await fetchJson('/tools/svc-inventory', fresh ? { fresh: '1', compact: '1' } : { compact: '1' }, undefined, fresh ? { retries: 0 } : {}); if (my !== seq.current) return 'stale'; setD(withEmptyStats(r)); setErr(null); setLoadedAt(Date.now()); return 'ok'; }
    catch (e) {
      if (my !== seq.current) return 'stale';
      if (fresh) throw e;
      setErr(e); return 'fail';
    }
  }, []);
  // '입력 다시 읽기' — 진행 중·상한 시간 동안 잠근다(서버 meta.limits.freshMinMs · 429 의 waitSec). 숫자를 박지 않는다.
  const [freshBusy, setFreshBusy] = useState(false);
  const [freshUntil, setFreshUntil] = useState(0);
  useEffect(() => {
    if (!freshUntil) return undefined;
    const tm = setTimeout(() => setFreshUntil(0), Math.max(0, freshUntil - Date.now()));
    return () => clearTimeout(tm);
  }, [freshUntil]);
  const readFresh = useCallback(async () => {
    setFreshBusy(true); setNote(null);
    try {
      if (await load(true) === 'ok') { setReloadKey((k) => k + 1); setNote({ ok: true, text: '입력을 다시 읽었습니다.' }); }
      setFreshUntil(Date.now() + (numOrNull(d?.meta?.limits?.freshMinMs) || 0));
    } catch (e) {
      if (e?.status === 429) {
        // 상한은 포탈 전체에 하나 — 다른 사용자가 방금 읽은 입력을 일반 새로고침으로 받는다(2차 반증 2·3)
        const wait = numOrNull(e?.body?.waitSec); const ago = numOrNull(e?.body?.agoSec);
        if (wait != null) setFreshUntil(Date.now() + wait * 1000);
        const applied = (await load()) === 'ok';
        setReloadKey((k) => k + 1);
        setNote(applied && ago != null && wait != null
          ? { ok: true, text: `입력은 ${ago}초 전에 이미 다시 읽었습니다(다른 사용자일 수 있습니다) — 화면을 그 입력으로 새로 고쳤습니다. ${wait}초 뒤에 다시 읽을 수 있습니다.` }
          : { ok: false, text: opErrorText(e) });
      } else setNote({ ok: false, text: opErrorText(e) });   // 권한 403 등 — 보던 데이터는 그대로 둔다
    } finally { setFreshBusy(false); }
  }, [load, d]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {   // 지역 이름(매트릭스 열 묶음) — vCenter 목록에서 한 번
    fetchJson('/vcenters').then((r) => {
      const list = Array.isArray(r) ? r : (r?.items || r?.vcenters || []);
      setRegions(new Map(list.map((v) => [v.id, v.location?.region || v.region || ''])));
    }).catch(() => {});
  }, []);
  // 축을 바꾸면 서비스 상세 드로어를 닫는다(8차 보강 W4 — 다시 돌아오면 카드가 새로 그려져 저장 안 한 편집이 말없이 사라졌다)
  const setAxis = (a) => { setAxisState(a); setAttrFor(''); try { localStorage.setItem(AXIS_KEY, a); } catch { /* 저장 안 돼도 화면은 동작 */ } };

  // 쓰기 → 결과 문구 + 다시 읽기. 다시 읽기가 실패하면(8차 보강 W1) 성공 문구에 경고를 붙이고 reloadFailed 를 돌려준다 — 부르는 쪽(속성 탭)이
  //   옛 값 화면으로 닫히지 않게. 500 applied(8차 보강 A7 — 반영했지만 디스크에 못 씀)는 반영된 것이라 다시 읽고 경고로 알린다(W13).
  const op = useCallback(async (body, okText) => {
    setBusy(true); setNote(null);
    const reload = async () => { const st = await load(); setReloadKey((k) => k + 1); return st; };
    // 폴더 이름 바꾸기 — 다시 읽기 **전에** 선택을 새 이름으로 옮긴다(예전 화면과 같다 · 어디서 바꿨든 · 반증 1). 다시 읽은 뒤 옮기면 선택 보정이 먼저 위 폴더로 적어 따라가지 못할 수 있다.
    const follow = (res) => { if (body?.op === 'folder.rename' && res?.to) setSel((cur) => selAfterRename(cur, body.corp, body.path, res.to)); };
    try {
      const r = await postJson('/tools/svc-inventory/op', body);
      if (!r || r.ok === false) throw new Error(r?.reason || '요청을 처리하지 못했습니다.');
      follow(r.result);
      const n = writeResultNote(okText, r.result);   // 바뀐 것이 0건이면 성공 문구를 띄우지 않는다(6차 7)
      const st = await reload();
      if (st === 'fail') { setNote(staleAfterWrite(n)); return { ...r, reloadFailed: true }; }
      setNote(n);
      return r;
    } catch (e) {
      if (e?.status === 500 && e?.body?.applied === true) {
        follow(e.body.result);
        const st = await reload();
        setNote({ ok: true, warn: true, text: `${opErrorText(e)}${st === 'fail' ? ' 화면도 다시 읽지 못했습니다 — 새로고침하십시오.' : ''}` });
        return { ...(e.body || {}), unsaved: true, ...(st === 'fail' ? { reloadFailed: true } : {}) };
      }
      setNote({ ok: false, text: opErrorText(e) }); return null;
    }
    finally { setBusy(false); }
  }, [load]);

  const corps = useMemo(() => d?.corps || [], [d]);
  const services = useMemo(() => d?.services || [], [d]);
  const corpName = useCallback((id) => corps.find((c) => c.vcenterId === id)?.name || id || '(법인 미지정)', [corps]);
  const writableOf = useCallback((id) => !!corps.find((c) => c.vcenterId === id)?.writable, [corps]);
  const servicesOf = useCallback((id) => services.filter((s) => s.corp === id).sort((a, b) => `${a.path}\\${a.name}`.localeCompare(`${b.path}\\${b.name}`, 'ko')), [services]);
  const svcName = useCallback((id) => services.find((s) => s.id === id)?.name || '?', [services]);
  const regionOf = useCallback((id) => regions.get(id) || '', [regions]);
  const narrowOpts = useMemo(() => (narrow ? narrowOptions(corps, servicesOf, d?.noCorp) : []), [narrow, corps, servicesOf, d]);
  const sel = useMemo(() => liveSel(selRaw, corps, services), [selRaw, corps, services]);
  const narrowIdx = narrow ? narrowIndexOf(narrowOpts, sel, services) : -1;
  // 보정한 선택을 원래 값(selRaw)에도 적는다 — 적지 않으면 지운 경로가 같은 이름으로 다시 생길 때 선택이 말없이 옛 대상으로 돌아간다(재반증 1C).
  // 쓰기 중(busy)에는 미룬다 — 다시 읽는 사이 잠깐 맞지 않는 선택을 원래 값에 적지 않게(이름 바꾸기 따라가기는 op 가 다시 읽기 전에 한다).
  // 마지막 읽기가 실패했으면(err) 적지 않는다(반증 3회차 1b — 이름 바꾸기 직후 다시 읽기가 실패하면 옛 트리로 보정한 부모 폴더를 원래 값에 적어,
  //   다음 읽기가 성공해도 새 이름으로 돌아오지 못했다). 화면은 보정값(sel)을 쓰고, 원래 값은 성공한 읽기에서만 바꾼다.
  useEffect(() => { if (d && !busy && !err && sel !== selRaw) setSel(sel); }, [d, busy, err, sel, selRaw]);
  // 설정 화면에 있는 동안 가려 둔 본 화면은 다시 읽지 않는다(재반증 3 — 설정에서 쓸 때마다 숨은 정리할 것 · 구성원 패널이 /queues 를 다시 물었다). 돌아오면 한 번 읽는다.
  if (route.view !== 'settings') mainKeyRef.current = reloadKey;
  const mainReloadKey = mainKeyRef.current;
  const selCorp = sel.type === 'all' ? '' : sel.corp;
  const selSvc = sel.type === 'svc' ? services.find((s) => s.id === sel.id) : null;
  const shown = useMemo(() => services.filter((s) => {
    if (sel.type === 'all') return true;
    if (s.corp !== sel.corp) return false;
    if (sel.type === 'folder') return s.path === sel.path || s.path.startsWith(`${sel.path}\\`);
    if (sel.type === 'svc') return s.id === sel.id;
    return sel.type === 'corp';
  }), [services, sel]);

  if (err && !d) {
    const corrupt = err?.status === 503 || /registryUnreadable|저장소를 읽지 못/.test(String(err?.message || ''));
    const un = storeUnreadNote(err?.body, { corrupt: '서비스 인벤토리 저장소 파일이 손상돼 빈 트리로 시작하지 않았습니다. 백업에서 복원하거나, 전체 범위 관리자가 초기화(손상본은 보존)할 수 있습니다.' });
    return (
      <div className="card" style={{ padding: 16 }}>
        <ErrorBox error={err} />
        {corrupt ? <div className="muted" style={{ marginTop: 8, fontSize: 13 }}>{un.text}
          {/* 초기화 버튼은 서버가 허락한 계정에만(canReset — 전체 범위 관리자 · 5차 R17: 예전에는 누구에게나 보이고 누르면 403) */}
          {un.reset ? <div style={{ marginTop: 8 }}><button type="button" className="logout-btn" onClick={async () => { const r = await postJson('/tools/svc-inventory/op', { op: 'store.reset' }).catch((e) => ({ ok: false, reason: opErrorText(e) })); if (r?.ok) load(); else setNote({ ok: false, text: r?.reason || '초기화하지 못했습니다.' }); }}>초기화(손상본 보존)</button></div>
            : un.adminOnly ? <div style={{ marginTop: 8 }}>초기화는 전체 범위 관리자만 할 수 있습니다.</div> : null}
          {note ? <div style={{ marginTop: 6, color: 'var(--red)' }}>{note.text}</div> : null}
        </div> : null}
      </div>
    );
  }
  if (!d) return <Loading />;

  // 작업 결과 · 재조회 실패 · 저장 대기 — 본 화면과 설정 화면에 같은 것을 보인다(설정에서 한 쓰기의 결과도 거기서 보이게).
  const banners = (
    <>
      {note ? <div className="card" style={{ padding: '8px 12px', borderLeft: `3px solid ${note.warn ? 'var(--amber)' : note.ok ? 'var(--green)' : 'var(--red)'}`, fontSize: 13 }}>{note.ok && !note.warn ? '✓ ' : '⚠ '}{note.text}</div> : null}
      {err ? (
        <div className="card" style={{ padding: '8px 12px', borderLeft: '3px solid var(--amber)', fontSize: 13, minWidth: 0 }}>
          {/* 8차 보강 W1: 데이터가 있는 동안의 재조회 실패 — 한 줄로 알리고 원인(권한 안내 포함 — ErrorBox)은 펼쳐 본다(큰 상자가 화면을 밀어내지 않게) */}
          <div className="flex wrap gap" style={{ alignItems: 'center' }}>
            <span style={{ flex: '1 1 260px', minWidth: 0 }}>⚠ 화면을 다시 읽지 못했습니다({reloadFailText(err)}) — 아래 값은 {loadedAt ? `${new Date(loadedAt).toLocaleTimeString()} 에` : '앞서'} 읽은 것입니다(바뀐 것이 보이지 않을 수 있습니다).</span>
            <button type="button" className="logout-btn" style={btn} aria-expanded={errOpen} onClick={() => setErrOpen((x) => !x)}>{errOpen ? '접기' : '자세히'}</button>
            <button type="button" className="logout-btn" style={btn} onClick={() => { load(); setReloadKey((k) => k + 1); }}>다시 읽기</button>
          </div>
          {errOpen ? <div style={{ marginTop: 8 }}><ErrorBox error={err} /></div> : null}
        </div>
      ) : null}
      {/* 저장 대기는 데이터 손실 위험이라 '확인할 것' 에 접지 않고 따로 붉게 둔다 */}
      {d.meta?.storeUnsaved ? <div className="card" style={{ padding: '8px 12px', borderLeft: '3px solid var(--red)', fontSize: 13 }}>⚠ 서비스 인벤토리 변경 가운데 아직 디스크에 저장하지 못한 것이 있습니다 — 자동으로 다시 저장을 시도하고 있습니다. 그 전에 포탈이 재시작되면 그 변경은 사라집니다(디스크 공간 · 권한을 확인하십시오).</div> : null}
    </>
  );

  const onSettings = route.view === 'settings';

  // 큐 숫자는 지금 고른 범위 기준 — 법인을 골랐으면 그 법인 것만(전 법인 합계를 법인 화면 탭에 붙이면 KPI 와 숫자가 어긋난다 · 1440 실측).
  // '(법인 미지정)' 노드 — 법인 귀속이 없는 구성원만(6차 6: 예전에는 selCorp 가 빈 값이라 '전체 법인' 숫자·큐가 나왔다). 서버 법인별 묶음의 '' 키가 그것이다.
  const noCorpSel = sel.type === 'un' && !sel.corp;
  const q = selCorp || noCorpSel ? (d.queuesByCorp?.[selCorp || ''] || { unassigned: 0, unmapped: 0, drift: 0, ghosts: 0, ghostsHeld: 0, mismatch: 0 }) : (d.queues || {});
  const todo = todoSummary(q);   // 미지정 · 매핑 안 된 값 · 검토를 한 수로(부제에 나눠 적는다 — 단위가 섞인다)
  // 서비스·폴더를 골랐을 때 앞 두 KPI 는 그 서비스 기준, '정리할 것' 은 법인 기준이다 — 섞인 것을 밝힌다(5차 R16)
  const corpBasis = sel.type === 'svc' || sel.type === 'folder' ? `${corpName(selCorp)} 법인 기준 · ` : '';
  const listed = filterServices(shown, { ...flt, corpName });
  const filtering = !!(flt.q.trim() || flt.tier1 || flt.noOwner);
  const totals = shown.reduce((a, s) => ({ vm: a.vm + s.stat.n.vm, bm: a.bm + s.stat.n.bm }), { vm: 0, bm: 0 });
  const crumb = [<b key="a">전체 법인</b>];
  if (sel.type !== 'all') crumb.push(<span key="c">{corpName(sel.corp)}</span>);
  if (sel.type === 'folder') sel.path.split('\\').forEach((p, i) => crumb.push(<span key={`f${i}`}>{p}</span>));
  if (sel.type === 'svc' && selSvc) { if (selSvc.path) selSvc.path.split('\\').forEach((p, i) => crumb.push(<span key={`p${i}`}>{p}</span>)); crumb.push(<b key="s">{selSvc.name}</b>); }
  if (sel.type === 'un') crumb.push(<b key="u" style={{ color: 'var(--amber)' }}>(미지정)</b>);
  const canWriteHere = selCorp && writableOf(selCorp);
  const selCorpRow = selCorp ? corps.find((c) => c.vcenterId === selCorp) : null;
  const orphanOf = (vc) => !!corps.find((c) => c.vcenterId === vc)?.orphan;
  const canEdit = (vc) => writableOf(vc) && !orphanOf(vc);   // 등록 해제된 법인은 쓰기가 전부 막힌다(서버 404 · 5차 반증 R2)
  const folderOptionsOf = (vc) => (vc ? [...new Set([...(corps.find((c) => c.vcenterId === vc)?.folders || []), ...servicesOf(vc).map((s) => s.path).filter(Boolean)])].sort() : []);
  const folderOptions = folderOptionsOf(selCorp);
  // '＋ 서비스' 폴더 칸 — 보낼 값이 선택지에 없으면(트리의 중간 폴더 · 입력을 연 뒤 지워진 폴더) 그 값을 그대로 보인다. 예전에는 '(루트)' 로 보이는데 옛 경로를 보내 지운 폴더가 되살아났다(반증 1 · 5축 1).
  const fvExtra = fv.path && !folderOptions.includes(fv.path) ? (folderOptions.some((p) => p.startsWith(`${fv.path}\\`)) ? fv.path : `${fv.path} (지금 없음 — 만들면 새로 생깁니다)`) : '';
  // '(법인 미지정)' 은 법인 귀속이 없는 구성원만 — corp:'' 로 보내면 빈 값이 빠져 전 법인 미지정이 나왔다(6차 6)
  const membersQuery = selRow ? (selRow.startsWith('un:') ? (selRow.slice(3) ? { corp: selRow.slice(3), unassigned: '1' } : { nocorp: '1' }) : { service: selRow }) : null;
  const notices = noticeItems(d.meta, corpName);
  const drawerSvc = attrFor ? services.find((s) => s.id === attrFor) || null : null;
  // 편집(쓰기 가능) · 상세(조회 전용) — 쓸 수 있으면 속성 탭부터, 아니면 개요부터 연다
  const openDrawer = (s) => { setAttrFor(s.id); setDrawerTab(canEdit(s.corp) ? 'attr' : 'overview'); };
  const editLabel = (vc) => (canEdit(vc) ? '편집' : '상세');
  const onTreeSel = (x) => {
    setSel(x);
    setAttrFor((cur) => (x.type === 'svc' && x.id === cur ? cur : ''));
    setSelRow(x.type === 'svc' ? x.id : x.type === 'un' ? `un:${x.corp}` : '');
    if (x.type === 'un') setView('todo'); else if (x.type === 'svc') setView('svc');
    setAdding(false);
  };
  const more = [
    ...(d.canWrite ? [{
      key: 'fresh', label: freshBusy ? '다시 읽는 중…' : '입력 다시 읽기', disabled: busy || freshBusy || freshUntil > 0, onClick: readFresh,
      sub: `등록부 법인 귀속 · 스캔 엔트리 라벨 · 부품 장애 · Bareos 원장을 지금 다시 읽습니다(포탈 전체에서 ${Math.round((numOrNull(d.meta?.limits?.freshMinMs) || 0) / 1000)}초에 한 번). 그냥 새로고침은 다음 수집 주기까지 같은 입력을 씁니다.`,
    }] : []),
    ...(canCsv() ? [{ key: 'csv', label: 'CSV 내려받기', sub: '서비스 · 구성원 표', onClick: () => downloadFile('/tools/svc-inventory.csv', csvNameOf()).catch((e) => setNote({ ok: false, text: opErrorText(e) })) }] : []),
  ];

  return (
    <>
    {onSettings ? <SvcInvSettings d={d} route={route} op={op} busy={busy} corpName={corpName} writableOf={writableOf} servicesOf={servicesOf}>{banners}</SvcInvSettings> : null}
    {/* 설정 화면에 있는 동안 본 화면은 내리지 않고 가린다(하위 상태 · 읽어 둔 큐를 잃지 않게 — 5축 9) */}
    <div style={{ display: onSettings ? 'none' : 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="card" style={{ padding: '10px 14px', borderLeft: '3px solid var(--accent-2)' }}>
        <div className="flex wrap gap" style={{ alignItems: 'center' }}>
          <div className="tabs" style={{ marginLeft: 0 }}>
            <button type="button" className={`tab${axis === 'svc' ? ' active' : ''}`} onClick={() => setAxis('svc')}>서비스별(전 법인)</button>
            <button type="button" className={`tab${axis === 'corp' ? ' active' : ''}`} onClick={() => setAxis('corp')}>법인별 인프라</button>
          </div>
          <span style={{ flex: 1 }} />
          <button type="button" className="logout-btn" style={btn} onClick={() => { load(); setReloadKey((k) => k + 1); }}>새로고침</button>
          <MoreMenu label={freshBusy ? '입력 다시 읽는 중…' : '더 보기 ▾'} items={more} />
          <a className="logout-btn svcinv-abtn" style={btn} href={svcInvHashOf('settings')} title="소속 규칙 · 전역 서비스 · 폴더 · 태그 카테고리 · 유지 관리">⚙ 설정</a>
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
          {d.meta?.inputsAt ? `입력 읽은 시각 ${new Date(d.meta.inputsAt).toLocaleTimeString()}${d.meta?.snapAt ? ` · 인벤토리 스냅샷 ${new Date(d.meta.snapAt).toLocaleTimeString()}` : ''}. ` : ''}{d.scoped ? '범위가 지정된 계정이라 자기 법인만 보입니다. ' : ''}
          {!d.meta?.faults?.available ? `${FAULT_REASON[d.meta?.faults?.reason] || ''}. ` : ''}
          <button type="button" className="svcinv-linkbtn" aria-expanded={help} onClick={() => setHelp((x) => !x)}>{help ? '읽는 법 접기' : '읽는 법'}</button>
        </div>
        {help ? (
          <div style={{ marginTop: 6 }}>
            <div style={{ fontSize: 13 }}><BoldText text={INTRO} /></div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>쓰기 범위가 있는 법인만 바꿀 수 있습니다. 전역 서비스 · 태그 카테고리는 전체 범위 관리자가 정합니다(‘⚙ 설정’). 못 읽은 값은 ‘—’ 이고 합계에서 빠집니다.</div>
          </div>
        ) : null}
      </div>
      {banners}
      {notices.length ? (
        <div className="card" style={{ padding: '8px 12px', borderLeft: '3px solid var(--amber)', fontSize: 13, minWidth: 0 }}>
          {/* 예전 띠 4장(물리서버 폴더 · 못 읽는 법인 · 첫 수집 전 · 확인 안 됨)을 한 줄로 — 문구는 펼치면 그대로(svcInventoryText noticeItems) */}
          <div className="flex wrap gap" style={{ alignItems: 'center' }}>
            <span style={{ flex: '1 1 260px', minWidth: 0 }}>⚠ <b>확인할 것 {notices.length}건</b> — {notices.map((x) => x.short).join(' · ')}</span>
            <button type="button" className="logout-btn" style={btn} aria-expanded={noticeOpen} onClick={() => setNoticeOpen((x) => !x)}>{noticeOpen ? '접기' : '자세히'}</button>
          </div>
          {noticeOpen ? <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>{notices.map((x) => <li key={x.key}>{x.text}</li>)}</ul> : null}
        </div>
      ) : null}

      {axis === 'svc' ? (
        <GlobalAxis d={d} regionOf={regionOf} corpName={corpName} gsel={gsel} setGsel={setGsel} gcorp={gcorp} setGcorp={setGcorp} reloadKey={mainReloadKey} />
      ) : (
        <>
          <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <Card label="서비스" value={shown.length} meta={`등급1 ${shown.filter((s) => s.tier === 1).length} · 법인 ${new Set(shown.map((s) => s.corp)).size}`} onClick={() => setView('svc')} active={view === 'svc'} />
            <Card label="구성원(소속)" value={totals.vm + totals.bm} meta={`VM ${totals.vm} · 베어메탈 ${totals.bm}`} onClick={() => setView('svc')} />
            <Card label="정리할 것" value={todo.n} accent={todo.review.n ? 'var(--red)' : todo.n ? 'var(--amber)' : 'var(--green)'} meta={`${corpBasis}${todo.meta}`} onClick={() => setView('todo')} active={view === 'todo'} />
          </div>
          <div className="svcinv-layout">
            {narrow ? null : (
              <CorpTree corps={corps} servicesOf={servicesOf} noCorp={d.noCorp} sel={sel} open={open} onSel={onTreeSel}
                onToggle={(k) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <div className="card" style={{ minWidth: 0 }}>
                <div className="flex wrap gap" style={{ padding: '10px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
                  {/* 좁은 화면 고르기 — 값은 항목 번호(vCenter id 에 ':' 가 있어도 다른 법인이 골라지지 않게 — 반증 7). 지금 선택이 목록에 없으면 '고르십시오' 를 보인다(첫 항목을 보이면 '전체 법인' 을 골라도 바뀌지 않는다) */}
                  {narrow ? (
                    <Select className="select" sort={false} value={String(narrowIdx)} onChange={(e) => { const o = narrowOpts[Number(e.target.value)]; if (o) onTreeSel(o.sel); }} aria-label="법인 · 폴더 고르기" style={{ minWidth: 0, flex: '1 1 200px', maxWidth: 360 }}>
                      {narrowIdx < 0 ? <option value="-1" disabled>— 법인 · 폴더를 고르십시오 —</option> : null}
                      {narrowOpts.map((o, i) => <option key={i} value={String(i)}>{o.label}</option>)}
                    </Select>
                  ) : (
                    <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 13, minWidth: 0, overflowWrap: 'anywhere' }}>{crumb.map((c, i) => <React.Fragment key={i}>{i ? <span className="muted">›</span> : null}{c}</React.Fragment>)}</span>
                  )}
                  <span style={{ flex: 1 }} />
                  <div className="tabs" style={{ marginLeft: 0 }}>
                    {[['svc', '서비스'], ['todo', `정리할 것 ${todo.n}`]].map(([k, l]) => (
                      <button key={k} type="button" className={`tab${view === k ? ' active' : ''}`} onClick={() => setView(k)}>{l}</button>
                    ))}
                  </div>
                </div>
                <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center' }}>
                  {!selCorp ? <span className="muted" style={{ fontSize: 12 }}>{narrow ? '위에서' : '왼쪽 트리에서'} 법인을 고르면 서비스를 만들고 한 대씩 고정할 수 있습니다.</span> : selCorpRow?.orphan ? (
                    <span className="muted" style={{ fontSize: 12, minWidth: 0 }}>이 vCenter 는 등록이 해제됐습니다 — 서비스 · 규칙 · 고정만 남아 있어 바꿀 수 없습니다. {d.canFleet ? <a className="svcinv-a" href={svcInvHashOf('settings', 'maint')}>설정 › 유지 관리에서 정리</a> : '정리는 전체 범위 관리자가 합니다.'}</span>
                  ) : !canWriteHere ? <span className="muted" style={{ fontSize: 12 }}>이 법인은 조회 전용입니다.</span> : (
                    <>
                      <button type="button" className="logout-btn" style={btn} disabled={busy} aria-expanded={adding} onClick={() => { setAdding(!adding); setFv({ path: sel.type === 'folder' ? sel.path : '', name: '', tier: '2', owner: '' }); }}>＋ 서비스</button>
                      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setPin({ corp: selCorp, service: sel.type === 'svc' ? sel.id : '' })}>⊕ 한 대씩 고정</button>
                      <a className="svcinv-a" href={svcInvHashOf('settings', 'folders', selCorp)} style={{ fontSize: 12 }}>폴더 관리</a>
                    </>
                  )}
                  {selSvc ? (
                    <button type="button" className="logout-btn" style={btn} aria-label={`서비스 ‘${selSvc.name}’ ${editLabel(selSvc.corp)}`}
                      title="서비스 상세(개요 · 구성원 · 속성 · 소속 근거)" onClick={() => openDrawer(selSvc)}>{editLabel(selSvc.corp)}</button>
                  ) : null}
                </div>
                {adding && canWriteHere && !selCorpRow?.orphan ? (
                  <div className="flex wrap gap" style={{ padding: '8px 14px', background: 'var(--panel-2)', alignItems: 'center' }}>
                    <span className="muted" style={{ fontSize: 12 }}>새 서비스</span>
                    <Select className="select" value={fv.path || ''} onChange={(e) => setFv({ ...fv, path: e.target.value })} style={{ maxWidth: 200 }} aria-label="폴더"><option value="">(루트)</option>{folderOptions.map((p) => <option key={p} value={p}>{p}</option>)}{fvExtra ? <option value={fv.path}>{fvExtra}</option> : null}</Select>
                    <input className="input" value={fv.name || ''} onChange={(e) => setFv({ ...fv, name: e.target.value })} placeholder="서비스명(1~64자)" aria-label="서비스명" style={{ maxWidth: 180 }} />
                    <Select className="select" sort={false} value={fv.tier || '2'} onChange={(e) => setFv({ ...fv, tier: e.target.value })} style={{ maxWidth: 100 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
                    <input className="input" value={fv.owner || ''} onChange={(e) => setFv({ ...fv, owner: e.target.value })} placeholder="담당자(메일·채널)" aria-label="담당자" style={{ maxWidth: 180 }} />
                    <button type="button" className="login-btn" style={btn} disabled={busy || !String(fv.name || '').trim()} onClick={async () => { const r = await op({ op: 'service.add', corp: selCorp, name: fv.name, path: fv.path, tier: Number(fv.tier), owner: fv.owner }, `서비스 ‘${fv.name}’ 을 만들었습니다 — ‘정리할 것’ 에서 폴더·엔트리를 연결하거나 한 대씩 고정합니다.`); if (r) setAdding(false); }}>만들기</button>
                    <button type="button" className="logout-btn" style={btn} onClick={() => setAdding(false)}>취소</button>
                  </div>
                ) : null}
              </div>

              {view === 'svc' ? (
                <>
                  <div className="card" style={{ minWidth: 0 }}>
                    <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
                      <b>서비스별 현황</b><span className="muted" style={{ fontSize: 12 }}>{filtering ? `${listed.length}개 / ${shown.length}개` : `${shown.length}개`} · 행을 누르면 아래 구성원 · 영향 호스트 · 끝 칸 단추로 오른쪽에 상세(쓸 수 있으면 편집)</span>
                    </div>
                    {shown.length > 1 || filtering ? (
                      <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
                        <input className="input" type="search" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="서비스 · 폴더 · 담당자 · 법인 찾기" aria-label="서비스 찾기" style={{ minWidth: 0, flex: '1 1 220px', maxWidth: 320 }} />
                        <label style={{ fontSize: 12, display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={flt.tier1} onChange={(e) => setFlt({ ...flt, tier1: e.target.checked })} /> 등급 1만</label>
                        <label style={{ fontSize: 12, display: 'inline-flex', gap: 4, alignItems: 'center' }}><input type="checkbox" checked={flt.noOwner} onChange={(e) => setFlt({ ...flt, noOwner: e.target.checked })} /> 담당자 미지정만</label>
                        {filtering ? <button type="button" className="logout-btn" style={btn} onClick={() => setFlt({ q: '', tier1: false, noOwner: false })}>지우기</button> : null}
                        {filtering ? <span className="muted" style={{ fontSize: 12 }}>찾는 동안 (미지정) 행은 숨깁니다</span> : null}
                      </div>
                    ) : null}
                    {!shown.length && sel.type !== 'all' && !corps.find((c) => c.vcenterId === selCorp)?.unassigned ? <div className="muted" style={{ padding: 16 }}>서비스가 없습니다{canWriteHere && !selCorpRow?.orphan ? ' — ＋ 서비스로 만듭니다' : ''}.</div> : (
                      <STable className="table svcinv-t" minWidth={sel.type === 'all' ? 820 : 740}>
                        <thead><tr><th>서비스</th><th>등급</th>{sel.type === 'all' ? <th>법인</th> : null}<th title="VM·베어메탈 · 호스트 = 구성원 VM 이 올라간 ESXi 호스트 수(파생)">구성원</th><th title="Σ(사용률×용량)÷Σ용량">사용률</th><th>부품 장애</th><th>백업 24h</th><th>소속 근거</th><th data-nosort aria-label="상세" /></tr></thead>
                        <tbody>
                          {listed.map((s) => <ServiceRow key={s.id} s={s} d={d} corpName={corpName} showCorp={sel.type === 'all'} orphanOf={orphanOf} on={selRow === s.id} onClick={() => setSelRow(selRow === s.id ? '' : s.id)} editText={editLabel(s.corp)} onEdit={openDrawer} />)}
                          {(sel.type === 'all' ? corps : corps.filter((c) => c.vcenterId === selCorp)).filter((c) => c.unassigned && sel.type !== 'svc' && sel.type !== 'folder' && !filtering).map((c) => (
                            <ServiceRow key={`un:${c.vcenterId}`} s={{ id: `un:${c.vcenterId}`, name: '(미지정)', path: '', corp: c.vcenterId, tier: null, stat: c.unassigned, unassigned: true }} d={d} corpName={corpName} showCorp={sel.type === 'all'} orphanOf={orphanOf} on={selRow === `un:${c.vcenterId}`} onClick={() => setSelRow(selRow === `un:${c.vcenterId}` ? '' : `un:${c.vcenterId}`)} />
                          ))}
                        </tbody>
                      </STable>
                    )}
                    <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>CPU·메모리 = Σ(사용률×용량)÷Σ용량 · 꺼진 VM·못 읽은 서버는 합산에서 빠집니다 · 부품 장애 = 구성원 장애(+영향 호스트 장애, 다른 서비스와 공유) · 백업 = 그 법인 Bareos 최근 24시간</div>
                  </div>
                  {membersQuery ? <MembersPanel title={selRow.startsWith('un:') ? `(미지정) · ${corpName(selRow.slice(3))}` : svcName(selRow)} sub={selRow.startsWith('un:') ? '미지정 구성원' : '구성원'} query={membersQuery} reloadKey={mainReloadKey} showReason={selRow.startsWith('un:')} /> : null}
                </>
              ) : null}
              {view === 'todo' ? <TodoView corp={selCorp} nocorp={noCorpSel} reloadKey={mainReloadKey} servicesOf={servicesOf} svcName={svcName} writableOf={writableOf} op={op} busy={busy} corpName={corpName} canFleet={!!d.canFleet} onPinGroup={(g) => setPin({ corp: g.corp, service: '' })} /> : null}
            </div>
          </div>
        </>
      )}
      {drawerSvc ? (
        <SvcDrawer s={drawerSvc} d={d} tab={drawerTab} setTab={setDrawerTab} writable={canEdit(drawerSvc.corp)} op={op} busy={busy} folderOptions={folderOptionsOf(drawerSvc.corp)} loadedAt={loadedAt} corpName={corpName} reloadKey={reloadKey} layered={!!pin}
          onPin={(s) => setPin({ corp: s.corp, service: s.id })}
          onClose={(id) => setAttrFor((cur) => (cur === id ? '' : cur))}
          onDeleted={(id, corp) => { setAttrFor((cur) => (cur === id ? '' : cur)); setSel((cur) => (cur.type === 'svc' && cur.id === id ? { type: 'corp', corp } : cur)); setSelRow((cur) => (cur === id ? '' : cur)); }} />
      ) : null}
      {pin ? <PinModal corp={pin.corp} defaultService={pin.service} corps={corps} servicesOf={servicesOf} writableOf={writableOf} op={op} busy={busy} corpName={corpName} scoped={!!d?.scoped} onClose={() => setPin(null)} /> : null}
    </div>
    </>
  );
}

function ServiceRow({ s, d, corpName, showCorp, on, onClick, orphanOf, editText, onEdit }) {
  const st = s.stat;
  const stale = (d.meta?.unreadCorps || []).includes(s.corp);
  const held = (d.corps || []).find((c) => c.vcenterId === s.corp)?.held || null;   // 8차 보강 D2: 첫 수집 전 · 꺼진 법인 — 구성원을 모른다
  const sub = s.unassigned ? '어느 규칙에도 안 걸린 구성원' : [s.path || '(루트)', s.owner || '담당자 미지정'].join(' · ');
  return (
    <tr onClick={onClick} style={{ cursor: 'pointer', background: on ? 'rgba(59,130,246,.10)' : s.unassigned ? 'rgba(245,158,11,.05)' : undefined }}>
      <td data-sort={s.unassigned ? '\uffff' : s.name} style={{ maxWidth: 300, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{/* 8차 보강 W5: 공백 없는 긴 이름이 열을 넓혀 뒤 열이 표 안 가로 스크롤 뒤로 숨지 않게 */}
        <b>{s.name}</b>{s.unassigned ? <span className="badge amber" style={{ marginLeft: 4 }}>규칙 없음</span> : null}
        <div className="svcinv-sub" style={!s.unassigned && !s.owner ? { color: 'var(--text-faint)' } : undefined}>{sub}</div>
      </td>
      <td data-sort={s.tier ?? 9}>{s.tier ? <TierBadge tier={s.tier} /> : <span className="muted">—</span>}</td>
      {showCorp ? <td data-sort={corpName(s.corp)}>{corpName(s.corp).replace(/^vcenter-/, '')}{orphanOf?.(s.corp) ? <div><span className="badge gray" title="등록 해제된 vCenter — 서비스·규칙·고정만 남아 있습니다">등록 해제</span></div> : null}</td> : null}
      <td data-sort={st.n.total}><MemberCount st={st} />{held ? <div><span className="badge gray" title={`이 법인은 ${heldText(held)}이라 구성원을 모릅니다(0 이 아닙니다)`}>{heldText(held)}</span></div> : null}</td>
      <td data-sort={st.usage.cpu ?? ''}><UsagePair cpu={st.usage.cpu} mem={st.usage.mem} missing={st.usage.unread + st.usage.stale} /></td>
      <td><FaultCell f={st.faults} meta={d.meta?.faults} stale={stale} /></td>
      <td><BackupCell b={st.backup} meta={d.meta?.backup} /></td>
      <td><SrcCell src={st.src} />{st.drift ? <div><span className="badge red" title="고정과 자동 판정이 다름 — ‘정리할 것’ 에서 고릅니다">드리프트 {st.drift}</span></div> : null}
        {st.unchecked ? <div><span className="badge amber" title="윗 순위 입력(태그 · 폴더 경로 · 물리서버 폴더 · 스캔 대역)을 못 읽어 자동 판정을 확인하지 못한 구성원 — 화면 위 ‘확인할 것’ 에 원인">확인 안 됨 {st.unchecked}</span></div> : null}</td>
      <td style={{ whiteSpace: 'nowrap' }}>{s.unassigned || !onEdit ? null : (
        <button type="button" className="logout-btn" style={rowBtn} aria-label={`서비스 ‘${s.name}’ ${editText}`} onClick={(e) => { e.stopPropagation(); onEdit(s); }}>{editText}</button>
      )}</td>
    </tr>
  );
}

/** 법인 › 폴더 › 서비스 트리. */
function CorpTree({ corps, servicesOf, noCorp, sel, open, onSel, onToggle }) {
  const [tq, setTq] = useState('');   // 트리 찾기(5차 M8) — 법인 이름 · 서비스 이름 · 폴더
  const needle = tq.trim().toLowerCase();
  const isOn = (x) => sel.type === x.type && (x.type === 'all' || (sel.corp === x.corp && (x.type === 'folder' ? sel.path === x.path : x.type === 'svc' ? sel.id === x.id : true)));
  const rows = [];
  const total = corps.reduce((a, c) => a + servicesOf(c.vcenterId).reduce((b, s) => b + s.stat.n.total, 0) + (c.unassigned?.n?.total || 0), 0) + (noCorp?.n?.total || 0);
  rows.push({ key: 'all', depth: 0, icon: '🌐', name: '전체 법인', n: total, x: { type: 'all' } });
  for (const c of corps) {
    if (needle) {   // 찾는 중 — 맞는 법인·서비스만 평평하게(폴더 열림 상태와 무관)
      const corpHit = String(c.name || '').toLowerCase().includes(needle);
      const hits = servicesOf(c.vcenterId).filter((s) => `${s.name}\u0000${s.path || ''}`.toLowerCase().includes(needle));
      if (!corpHit && !hits.length) continue;
      rows.push({ key: `c:${c.vcenterId}`, depth: 0, icon: '🏢', name: c.name.replace(/^vcenter-/, ''), n: servicesOf(c.vcenterId).reduce((a, s) => a + s.stat.n.total, 0) + (c.unassigned?.n?.total || 0), x: { type: 'corp', corp: c.vcenterId }, orphan: !!c.orphan });
      for (const s of hits) rows.push({ key: `s:${s.id}`, depth: 1, icon: '🧩', name: s.name, sub: s.path ? s.path.replace(/\\/g, ' › ') : '', n: s.stat.n.total, tier: s.tier, x: { type: 'svc', corp: c.vcenterId, id: s.id } });
      continue;
    }
    const k = `c:${c.vcenterId}`; const op = open.has(k);
    const tree = folderTreeOf(c, servicesOf(c.vcenterId));
    rows.push({ key: k, depth: 0, icon: '🏢', tw: op ? '▾' : '▸', name: c.name.replace(/^vcenter-/, ''), n: tree.n + (c.unassigned?.n?.total || 0), x: { type: 'corp', corp: c.vcenterId }, toggle: k, orphan: !!c.orphan });
    if (!op) continue;
    const walk = (node, depth) => {
      for (const ch of node.children) {
        const fk = `f:${c.vcenterId}:${ch.path}`; const fo = open.has(fk);
        rows.push({ key: fk, depth, icon: '📁', tw: fo ? '▾' : '▸', name: ch.name, n: ch.n, empty: !ch.n && !ch.services.length && !ch.children.length, x: { type: 'folder', corp: c.vcenterId, path: ch.path }, toggle: fk });
        if (fo) walk(ch, depth + 1);
      }
      for (const s of node.services) rows.push({ key: `s:${s.id}`, depth, icon: '🧩', name: s.name, n: s.stat.n.total, tier: s.tier, x: { type: 'svc', corp: c.vcenterId, id: s.id } });
    };
    walk(tree, 1);
    if (c.unassigned?.n?.total) rows.push({ key: `u:${c.vcenterId}`, depth: 1, icon: '⚠', name: '(미지정)', n: c.unassigned.n.total, un: true, x: { type: 'un', corp: c.vcenterId } });
  }
  if (noCorp?.n?.total && !needle) rows.push({ key: 'nocorp', depth: 0, icon: '❔', name: '(법인 미지정)', n: noCorp.n.total, un: true, x: { type: 'un', corp: '' } });
  return (
    <div className="card" style={{ alignSelf: 'start', minWidth: 0 }}>
      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)' }}><b>법인 › 폴더 › 서비스</b></div>
      <div style={{ padding: '8px 10px 4px' }}>
        <input className="input" type="search" value={tq} onChange={(e) => setTq(e.target.value)} placeholder="법인·서비스 찾기" title="법인 이름 · 서비스 이름 · 폴더에서 찾습니다" aria-label="트리 찾기" style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }} />
        {needle && rows.length <= 1 ? <div className="muted" style={{ fontSize: 12, padding: '6px 2px 0' }}>맞는 법인·서비스가 없습니다.</div> : null}
      </div>
      <div className="svcinv-tree-box">
        {rows.map((r) => (
          <div key={r.key} className={`svcinv-tn${isOn(r.x) ? ' on' : ''}`} style={{ paddingLeft: 6 + r.depth * 10 }} aria-current={isOn(r.x) ? 'true' : undefined}
            {...pressable(() => { if (r.toggle && (isOn(r.x) || !open.has(r.toggle))) onToggle(r.toggle); onSel(r.x); })}>
            <span style={{ width: 10, color: 'var(--text-faint)', fontSize: 10 }}>{r.tw || ''}</span>
            <span>{r.icon}</span>
            <span className="nm" title={r.sub ? `${r.sub} › ${r.name}` : r.name} style={r.un ? { color: 'var(--amber)' } : undefined}>{r.name}{r.sub ? <span className="muted" style={{ fontSize: 11 }}> · {r.sub}</span> : null}{r.empty ? <span className="muted"> (빈)</span> : null}</span>
            {r.orphan ? <span className="badge gray" style={{ flex: 'none' }} title="등록 해제된 vCenter — 서비스·규칙·고정만 남아 있습니다">해제</span> : null}
            {r.tier ? <TierBadge tier={r.tier} /> : null}
            <span className="cnt">{r.n}</span>
          </div>
        ))}
      </div>
      <div className="muted" style={{ padding: '8px 14px', fontSize: 11, borderTop: '1px solid var(--border)' }}>폴더 경로 구분자 \ · 최대 10단계 · 같은 노드를 다시 누르면 접습니다</div>
    </div>
  );
}
