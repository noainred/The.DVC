/**
 * 특수 기능 › 서비스 인벤토리(도구 키 svc-inventory, v2.887) — VM + 베어메탈을 서비스 단위로 통합 관리.
 *   설계: docs/design/service-map/README.md · 사용자 선택 '시안 2'(서비스별 전 법인 · 카탈로그 + 커버리지 매트릭스) + 1·2단계 전부.
 *   v3.101 메뉴 단순화: docs/design/svc-inventory-simplify(사용자 컨펌 'A안 + 드로어').
 *   v3.117 시안 충실(사용자 '28건 모두 시안대로' — 2026-12-21): A_Corp · A_Narrow · A_Todo 판을 그대로 — 머리(경로 · 제목 · 새로고침 ▾ · CSV · ⚙ 설정) ·
 *   '확인할 것' 띠 · 보는 방식 줄(보는 방식 · 찾기 · 등급 1만 · 담당자 없음 · ＋ 서비스 · 한 대씩 고정) · KPI 3 · 트리(서비스 노드 없음) + 서비스 표(펼친 행) ·
 *   좁은 화면은 고르기 상자 + 카드. 서비스 판(B_Main 오른쪽 판)은 열면 트리를 접고 [표 | 판 420px] — 좁은 화면은 전체 화면 판(← · 뒤로 가기).
 *   시안이 말하지 않는 것(사용자 승인 '제안대로 모두')과 시안과 다른 점은 docs/design/svc-inventory-simplify/README.md §6.
 *
 * ⚠ 소속 판정·합산은 서버(servicemap/*)가 한다. 이 파일은 조립과 쓰기 요청만 — 문구는 svcInventoryText.js.
 * ⚠ 폴링하지 않는다(마운트 1회 + 새로고침 + 쓰기 뒤 재조회). 늦게 온 이전 응답은 버린다.
 * ⚠ 훅은 전부 조기 return 위(React #310 사고 규약).
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fetchJson, postJson, canCsv, downloadFile } from '../../api.js';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import BoldText from '../../components/boldText.jsx';
import { useNarrowScreen } from '../../components/useNarrowScreen.js';
import { isUnderBase } from '../../hooks/hashTab.js';
import { TodoView } from './svcInventory/Queues.jsx';
import GlobalAxis from './svcInventory/GlobalAxis.jsx';
import PinModal from './svcInventory/PinModal.jsx';
import SvcDrawer from './svcInventory/SvcDrawer.jsx';
import SvcInvSettings from './svcInventory/Settings.jsx';
import { MoreMenu } from './svcInventory/parts.jsx';
import {
  folderTreeOf, opErrorText, csvNameOf, FAULT_REASON, filterServices, writeResultNote, staleAfterWrite, heldText, reloadFailText, withEmptyStats, kpiHostsOf, partialText,
  SVCINV_BASE, svcInvRouteOf, svcInvHashOf, svcInvPanelHashOf, panelUrlStep, panelNavStep, stayReturnOk, scrollPlanKind, heldOfCorp, svcHostsOf, todoSummary, noticeItems, narrowOptions, narrowIndexOf, liveSel, selAfterRename,
  srcLine, memberSrcText, folderText, memberCountText, usagePairText, faultsView, backupFailOf, pctText,
} from './svcInventoryText.js';
import { pressable } from '../../components/pressable.js';
import { numOrNull } from '../../numOrNull.js';
import { storeUnreadNote } from '../loadErrorText.js';   // 화면 반증 11c: 읽기 오류면 손상 · 초기화 안내를 하지 않는다

const AXIS_KEY = 'svcinv.axis';
// 시안 A_Corp: 처음 보는 축은 '법인별'(시안 첫 판). 사용자가 고른 축은 그대로 기억한다.
const readAxis = () => { try { return localStorage.getItem(AXIS_KEY) === 'svc' ? 'svc' : 'corp'; } catch { return 'corp'; } };
const readRoute = () => { try { return svcInvRouteOf(window.location.hash); } catch { return svcInvRouteOf(''); } };
// 트리 · 좁은 화면 고르기 상자와 같은 기준 폭(8차 보강 W11 — 하나의 기준 폭으로 표 · 카드도 가른다)
const NARROW_Q = '(max-width: 1099px)';
// 펼친 행에 보이는 구성원 수(시안 A_Corp 펼침 — 나머지는 '전체 보기 →' 로 서비스 판의 구성원 탭)
const PEEK_N = 4;   // 시안 A_Corp 의 펼침은 4줄

const INTRO = 'VM(vCenter)과 베어메탈(iDRAC)을 **서비스 단위**로 묶어 봅니다. ESXi 호스트는 구성원이 아니라 **그 서비스 VM 이 올라간 호스트로 파생**됩니다. '
  + '소속은 **고정 → vCenter 폴더 규칙(VM) · 물리서버 폴더 규칙(베어메탈) → 스캔 엔트리 라벨 → 태그(선택) → 이름 규칙(선택)** 순이고, 어디에도 안 걸리면 **(미지정)** 으로 따로 셉니다. 서비스는 사람이 만들고 자동 규칙은 기존 서비스에만 붙습니다.';

function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
  );
}

/** 펼친 행 · 서비스 판의 구성원 앞 몇 대(늦게 온 이전 응답은 버린다). */
function useMembersPeek(query, reloadKey) {
  const [st, setSt] = useState({ d: null, err: null });
  const seq = useRef(0);
  const qs = JSON.stringify(query || null);
  useEffect(() => {
    if (!query) { setSt({ d: null, err: null }); return; }
    const my = ++seq.current;
    setSt({ d: null, err: null });
    fetchJson('/tools/svc-inventory/members', query).then((r) => { if (my === seq.current) setSt({ d: r, err: null }); }).catch((e) => { if (my === seq.current) setSt({ d: null, err: e }); });
  }, [qs, reloadKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

export default function SvcInventory({ onBack = null, title = '서비스 인벤토리' }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [axis, setAxisState] = useState(readAxis);
  // 트리 선택 — 고른 값(selRaw)은 그대로 두고 화면은 지금 있는 것으로 보정한 sel 을 쓴다(liveSel — 설정에서 폴더를 바꾸거나 지운 뒤 · 다른 사람이 지운 뒤 · 반증 1).
  const [selRaw, setSel] = useState({ type: 'all' });
  const [view, setView] = useState('svc');   // 'svc' 서비스 | 'todo' 정리할 것(예전 미지정 · 매핑 안 된 값 · 검토 탭을 합침)
  const [selRow, setSelRow] = useState('');  // 펼친 행(서비스 id · 'un:<법인>')
  const [open, setOpen] = useState(() => new Set());
  const [adding, setAdding] = useState(false);
  const [fv, setFv] = useState({});
  const [pin, setPin] = useState(null);
  // 서비스 판 — 연 서비스 id · 탭 · 편집으로 열었는가(제안 13 · 14: 행 '편집' 은 속성 탭 편집 상태로)
  const [attrFor, setAttrFor] = useState(() => readRoute().panel || '');   // v3.117 반증 2: 주소('…/svc/<id>')가 판의 정본 — 새로고침 · 뒤로 · 앞으로가 그대로 맞는다
  const [drawerTab, setDrawerTab] = useState('overview');
  const [drawerEdit, setDrawerEdit] = useState(0);
  const [gsel, setGsel] = useState('');
  const [gcorp, setGcorp] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const mainKeyRef = useRef(0);
  const [flt, setFlt] = useState({ q: '', tier1: false, noOwner: false });   // 서비스 표 찾기 · 칩(5차 M8)
  const [regions, setRegions] = useState(() => new Map());
  const [help, setHelp] = useState(false);          // '읽는 법'(소속 순서 · 권한 안내) — 평소에는 접는다
  const [noticeOpen, setNoticeOpen] = useState(false);
  const seq = useRef(0);
  // 좁은 화면(A_Narrow — 트리 대신 고르기 상자 · 표 대신 카드 · 서비스 판은 전체 화면)
  const narrow = useNarrowScreen(NARROW_Q);
  // 주소 — 본 화면 · 설정. 다른 도구로 떠나는 해시 변화는 무시한다(isUnderBase — 남의 화면 주소로 이 화면 상태를 바꾸지 않는다).
  const [route, setRoute] = useState(readRoute);
  const routeRef = useRef(route);
  const closeRef = useRef(null);      // 판이 건네는 '닫아도 되는가' 확인(저장 안 한 편집 — 뒤로 가기도 같은 확인을 탄다)
  const attrRef = useRef(attrFor);    // 해시 듣기(한 번 등록)가 읽는 지금 판
  attrRef.current = attrFor;
  const approvedHashRef = useRef(''); // 링크 가로채기에서 이미 물은 이동(같은 이동을 해시 듣기가 다시 묻지 않게)
  const travRef = useRef(null);       // 뒤로 · 앞으로의 떠나기 직전 자리 { hash, y } — popstate 가 적고 그 주소의 hashchange 가 한 번 쓴다
  const backPendingRef = useRef(false);   // 판을 닫으며 이 화면이 부른 history.back() 이 아직 도착하지 않음
  const navFromRef = useRef(null);    // 방금 이동이 떠나온 기록 칸 { from, at, hash, key } — 내비게이션 API(currententrychange)가 적는다. 없는 브라우저는 늘 null
  const stayGoRef = useRef(null);     // 머물기로 떠나온 판 칸에 되돌아가는 중 { want: 판 해시, y } — 그 도착(hashchange) 한 번이 쓴다. 그동안 주소 동기화는 미룬다
  // 서비스별 판 초안(편집 상태 · 입력값) — 판이 다시 그려져도(넓은 ↔ 좁은 화면 전환은 판의 부모가 바뀐다) 고치던 값이 남게(v3.117 반증 1).
  //   새로 열 때(openDrawer — 다른 서비스) · 판이 닫히면(attrFor 가 바뀜) 지운다.
  const draftsRef = useRef(new Map());
  const draftOf = (id) => { let x = draftsRef.current.get(id); if (!x) draftsRef.current.set(id, (x = {})); return x; };
  // 판 상태 → 주소(판정 코어 panelUrlStep — 아래 동기화 효과와 '머물기로 되돌아온 도착' 이 같이 쓴다). ref 와 순수 함수만 읽어 한 번 등록한 듣기에서 불러도 된다.
  //   pushState · replaceState 는 hashchange 를 내지 않는다 — routeRef 를 여기서 맞춘다. 판을 닫는 뒤로 가기는 표지(backPendingRef)를 세운다(반증 6 결함 C).
  const syncPanelUrl = (want) => {
    const r = routeRef.current;
    if (r.view !== 'main') return;
    let st = null; try { st = window.history.state; } catch { st = null; }
    const step = panelUrlStep(r.panel, want, !!(st && st.sviPanel));
    if (step.kind === 'none') return;
    routeRef.current = { ...r, panel: want };
    try {
      if (step.kind === 'push') window.history.pushState({ sviPanel: 1 }, '', step.hash);
      else if (step.kind === 'replace') window.history.replaceState(st, '', step.hash);
      else { backPendingRef.current = true; window.history.back(); }
    } catch { backPendingRef.current = false; /* 주소를 못 바꿔도 판은 열리고 닫힌다 */ }
  };
  // 지금 칸 위에 판 주소를 다시 넣는다(머물기의 옛 방식 · 되돌아가지 못했을 때의 정리). 판이 없으면(그 사이 닫힘) 본 화면 주소를 넣는다.
  const pushPanelUrl = (id) => {
    const a = id || '';
    try { window.history.pushState(a ? { sviPanel: 1 } : null, '', svcInvPanelHashOf(a)); } catch { /* 주소를 못 되돌려도 판은 그대로 */ }
    setScrollRestore('main');   // 새 칸은 도착했던 칸(설정이면 'auto')의 방식을 물려받는다
    routeRef.current = { view: 'main', section: '', corp: '', panel: a };
  };
  useEffect(() => {
    const on = () => {
      const h = window.location.hash;
      // 머물기로 떠나온 판 칸에 되돌아온 도착 — 칸의 방식을 맞추고, 판이 그대로면 보던 자리로 되돌리고 끝낸다(다른 주소에 닿았으면 평소대로 판정한다).
      //   되돌아오는 사이 판이 닫혔거나 바뀌었으면(동기화 효과가 미뤄 둔 일) 여기서 주소를 판 상태에 맞춘다 — 그냥 끝내면 주소는 판인데 화면에는 판이 없다.
      const sg = stayGoRef.current;
      stayGoRef.current = null;
      if (sg && h === sg.want) {
        travRef.current = null;
        setScrollRestore('main');
        if (attrRef.current === routeRef.current.panel) { if (sg.y != null) { try { window.scrollTo(0, sg.y); } catch { /* 스크롤 못 해도 판은 그대로 */ } } }
        else syncPanelUrl(attrRef.current);
        return;
      }
      if (!isUnderBase(h, SVCINV_BASE)) return;
      const r = svcInvRouteOf(h);
      const prev = routeRef.current;
      // 판이 바뀌는 이동(뒤로 · 앞으로 · 주소 입력 · 설정으로) — 저장 안 한 편집이면 묻고, 머물면 판 주소를 다시 넣는다(앞쪽 기록은 버려진다).
      //   링크 가로채기가 이미 물은 이동은 다시 묻지 않는다. 다른 도구로 가는 이동(포탈 사이드바 · Ctrl+K)은 위 isUnderBase 에서 걸러진다 — 막지 못한다(알려진 한계).
      const approved = approvedHashRef.current && approvedHashRef.current === h;
      approvedHashRef.current = '';
      const cur = attrRef.current;
      const next = r.view === 'main' ? (r.panel || '') : '';
      // 이 이동이 뒤로 · 앞으로였다면 떠나기 직전 자리(아래 popstate 가 적음 — 그 주소일 때만) · 판을 닫으며 이 화면이 부른 뒤로 가기인가
      const trav = travRef.current && travRef.current.hash === h ? travRef.current : null;
      travRef.current = null;
      const ownBack = backPendingRef.current;
      backPendingRef.current = false;
      // 판정은 코어(panelNavStep) 하나 — 머물기: 저장 안 한 편집을 묻고 거절 · 판을 닫으며 부른 뒤로 가기가 도착하기 전에 판을 다시 연 경우
      //   (느린 PC 에서 Esc 직후 Enter — 반증 6 결함 C: 늦게 온 주소로 새 판을 닫지 않는다 · 묻지 않는다). 머물면 판 주소를 다시 넣는다.
      if (panelNavStep({ cur, next, approved, ownBack, leaveOk: closeRef.current }) === 'stay') {
        const keep = { view: 'main', section: '', corp: '', panel: cur };
        const want = svcInvPanelHashOf(cur);
        // 거절한 이동은 떠나온 판 칸으로 되돌아간다(기록이 떠나기 전 그대로 — 닫으면 목록 · 거절한 칸은 '앞으로' 에 남는다). 예전처럼 도착한 칸 위에 판 주소를
        //   다시 넣으면 주소 입력 · '앞으로' 를 거절한 뒤 판을 닫을 때 거절했던 곳(설정 · 다른 판)으로 갔다(반증 7 결함 2). 떠나온 칸을 모르면(내비게이션 API 없음)
        //   옛 방식. 판을 닫으며 부른 뒤로 가기(ownBack)는 목록 칸에 닿은 것이라 그 위에 다시 넣는 것이 맞다.
        //   되돌아가기는 비동기다 — 도착할 때까지 표지(stayGoRef)를 세워 주소 동기화를 미루고(그 사이 주소는 거절한 칸이다), 도착한 쪽이 정리한다.
        //   가지 못했으면(약속 거절 — 칸이 사라짐 · 다른 이동이 끊음) 표지가 아직 이 건의 것일 때만 옛 방식으로 정리한다(표지가 남아 동기화가 멈추지 않게).
        const from = ownBack ? null : navFromRef.current;
        const going = from && stayReturnOk(from, navIndexNow(), want) ? navTraverseTo(from.key) : null;
        if (going) {
          let y = null; try { y = trav ? trav.y : window.scrollY; } catch { y = null; }
          const token = { want, y };
          stayGoRef.current = token;
          going.then(null, () => { if (stayGoRef.current === token) { stayGoRef.current = null; pushPanelUrl(attrRef.current); } });
        } else pushPanelUrl(cur);
        // 설정 칸('auto')으로 가는 뒤로 · 앞으로는 브라우저가 그 칸의 자리로 먼저 굴린다 — 머물면 보던 자리로 되돌린다
        if (trav) { try { window.scrollTo(0, trav.y); } catch { /* 스크롤 못 해도 판은 그대로 */ } }
        routeRef.current = keep;
        setRoute(keep);
        return;
      }
      routeRef.current = r;
      setRoute(r);
      setScrollRestore(r.view);
      // 보기가 바뀌는 이동(본 화면 ↔ 설정)은 판 스크롤 계획을 적지 않는다 — 아래 '맨 위로' 가 정한다. 적으면 설정의 자리를 목록 자리로 썼다(반증 5 결함 2:
      //   설정에서 굴린 자리로 판이 뜨고 · 판에서 설정으로 가면 목록 자리에서 설정이 열리고 · 설정에서 판으로 오면 설정 자리를 목록 자리로 적었다).
      const viewChange = prev.view !== r.view;
      if (next !== cur) { if (viewChange) scrollPlanRef.current = null; else planScroll(cur, next); setAttrFor(next); setPin(null); }   // 판이 바뀌면 판에서 연 '한 대씩 고정' 창도 닫는다(뒤로 가기로 판이 닫혀도 창이 남았다 — 반증 3 결함 3) · 스크롤 계획은 확인창 뒤에 적는다(반증 4 결함 2)
      if (next && next !== cur) { setDrawerTab('overview'); setDrawerEdit(0); }   // 주소로 여는 판은 개요부터(읽기 상태) — 초안이 남아 있으면 초안을 따른다
      if (r.view === 'settings') { setPin(null); setAdding(false); }   // 설정으로 가면 드로어 · 고정 창은 닫는다(돌아왔을 때 저장 안 한 편집이 말없이 다시 뜨지 않게)
      // 보기가 바뀌면 맨 위로 — 아래쪽 링크(서비스 판 '소속 근거')로 오면 새 화면 중간이 보였다(400 실측).
      // 설정 안에서 절만 바뀌면(v3.117 한 쪽 5절) 설정 화면이 그 절로 스크롤한다(Settings.jsx) — 여기서 맨 위로 올리지 않는다.
      //   설정에서 판 없는 본 화면으로 오면 목록이 맨 위에서 다시 시작하니 좁은 화면이 적어 둔 목록 자리도 버린다(판 주소로 돌아오면 그대로 — 닫으면 판을 열기 전 자리).
      if (viewChange) { if (r.view === 'main' && !next) listYRef.current = null; try { window.scrollTo(0, 0); } catch { /* 스크롤 못 해도 화면은 그대로 */ } }
    };
    // 뒤로 · 앞으로의 떠나기 직전 자리 — popstate 는 브라우저가 스크롤을 되돌리기 전에 온다(HTML 표준 순서: popstate → 복원 → hashchange).
    //   적기만 한다(여기서 스크롤을 고치지 않는다 — 반증 4 에서 걷은 '뒤쫓기' 가 아니다). 쓰는 곳은 위 머물기 한 곳, 그 주소의 hashchange 한 번뿐.
    const onPop = () => { try { travRef.current = { hash: window.location.hash, y: window.scrollY }; } catch { travRef.current = null; } };
    // 방금 이동이 떠나온 기록 칸 — 내비게이션 API 가 줄 때만 적는다(적기만 한다 · 쓰는 곳은 위 머물기 한 곳). hashchange 보다 먼저 온다.
    const nav = navApi();
    const onEntry = (e) => { navFromRef.current = navFromOf(e, nav); };
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', onPop);
    if (nav) nav.addEventListener('currententrychange', onEntry);
    // 떠날 때 되돌아가는 중 표지도 내린다 — 주소가 바뀌지 않고 화면이 내려가면(세션 만료 등) 뒤늦은 '되돌아가기 실패' 정리가 떠난 화면에서 주소를 넣는다.
    return () => { stayGoRef.current = null; window.removeEventListener('hashchange', on); window.removeEventListener('popstate', onPop); if (nav) nav.removeEventListener('currententrychange', onEntry); };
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
  // 축을 바꾸면 서비스 판을 닫는다(8차 보강 W4 — 다시 돌아오면 판이 새로 그려져 저장 안 한 편집이 말없이 사라졌다)
  //   판은 모달이 아니라(시안 B_Main — 표 옆에 붙는다) 판 밖에서 판을 바꾸는 동작은 판의 저장 안 한 편집 확인(closeRef)을 먼저 탄다.
  const panelLeaveOk = () => (closeRef.current ? closeRef.current() : true);
  // 판은 법인별 보기에만 붙는다(시안 B_Main) — '서비스별(전 법인)' 축을 저장한 사람이 판 주소(공유 링크 · 앞으로)로 오면 법인별로 보인다(저장한 축은 그대로 ·
  //   판을 닫으면 돌아간다). 예전에는 주소는 판인데 판 없이 매트릭스만 보였다(반증 4 결함 6). 좁은 화면 판은 보기와 상관없이 화면 전체에 뜬다.
  const axisShown = attrFor && !narrow && axis === 'svc' ? 'corp' : axis;
  const setAxis = (a) => {
    if (a === axisShown && a === axis) return;
    const save = () => { try { localStorage.setItem(AXIS_KEY, a); } catch { /* 저장 안 돼도 화면은 동작 */ } };
    if (a === axisShown) { setAxisState(a); save(); return; }   // 판 때문에 법인별로 보이던 중 '법인별' — 판은 두고 고른 축만 적는다
    if (!panelLeaveOk()) return; setAxisState(a); setAttrFor(''); save();
  };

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
  // 펼친 행의 구성원 앞 몇 대 — 서비스 · (미지정). '(법인 미지정)' 은 법인 귀속이 없는 구성원만(corp:'' 로 보내면 빈 값이 빠져 전 법인 미지정이 나왔다 — 6차 6)
  const peekQuery = selRow && !narrow ? (selRow.startsWith('un:') ? (selRow.slice(3) ? { corp: selRow.slice(3), unassigned: '1' } : { nocorp: '1' }) : { service: selRow }) : null;
  const peek = useMembersPeek(peekQuery, mainReloadKey);
  // 판 → 주소(v3.117 반증 2 재설계 — 예전 '좁은 화면에서만 같은 주소에 기록 한 칸' 장치를 대체). 판을 열면 '…/svc/<id>' 를 한 칸 넣고(다른 판으로 바꾸면 그 칸을 바꿔 쓴다),
  //   판을 닫으면 이 화면이 넣은 칸이면 뒤로(기록에 죽은 칸이 남지 않게), 아니면(딥링크 · 새로고침) 본 화면 주소로 바꿔 쓴다. 넓은 · 좁은 화면이 같은 규칙이다.
  //   history.back() 은 비동기라 느린 PC 에서는 닫자마자 다시 연 판보다 늦게 도착한다(반증 6 결함 C — 'Esc 직후 Enter' 로 닿았다). 이 화면이 부른 뒤로 가기임을
  //   적어 두고(backPendingRef), 해시 듣기가 그 도착을 알아본다. 실제 동작은 위 syncPanelUrl.
  //   머물기로 판 칸에 되돌아가는 중(stayGoRef)에는 **기록을 건드리지 않는다** — 그 순간의 주소는 거절한 칸이라, 여기서 바꿔 쓰면 그 칸이 변질되고
  //   곧 도착하는 판 칸과 화면이 어긋난다(주소는 판인데 판이 없음). 도착한 쪽(해시 듣기) · 가지 못한 쪽(약속 거절)이 판 상태에 맞춘다.
  useEffect(() => {
    if (stayGoRef.current) return;
    syncPanelUrl(attrFor);
  }, [attrFor]);
  // 스크롤은 이 화면이 정한다(v3.117 반증 3 · 4 — 구조 교체). 떠 있는 동안 history.scrollRestoration = 'manual':
  //   브라우저 복원은 판을 닫는 뒤로 가기마다 판을 열던 자리로 튀었고(반증 3 결함 1), 그것을 popstate · rAF 로 뒤쫓으면 확인창 시간 · 느린 CPU 순서에서
  //   다시 어긋났다(반증 4 결함 2 · 3). 좁은 화면은 판을 여는 순간 목록이 가려져 브라우저가 목록 자리를 0 으로 적었다(반증 4 결함 1).
  //   그래서 판이 바뀌기 **직전**(누른 곳 · 해시 듣기 — 확인창 뒤)에 계획(scrollPlanKind)을 적고, 판이 그려진 직후 · 그리기 전(레이아웃 효과)에 한 번 쓴다.
  //   새 기록 칸은 지금 칸의 방식을 물려받는다 — 떠나면(다른 도구 칸) 'auto' 로 되돌린다. 다른 도구 · 설정으로 가는 이동은 계획을 적지 않는다.
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const scrollPlanRef = useRef(null);   // { for: 그릴 판 id, at, id, top, y } — 다음 판 바뀜 한 번만(1초 지나면 버린다)
  const listYRef = useRef(null);        // 좁은 화면: 판을 열기 전 목록 자리
  const planScroll = (cur, next, exceptId = '') => {
    const k = scrollPlanKind(cur, next, narrowRef.current);
    let p = null;
    try {
      if (k.list === 'save') listYRef.current = window.scrollY;
      const listY = listYRef.current;
      if (k.list === 'take' || k.list === 'drop') listYRef.current = null;
      if (k.kind === 'anchor') p = scrollAnchorOf(k.prefer, exceptId);
      else if (k.kind === 'top') p = { id: '', top: 0, y: 0 };
      else if (k.kind === 'list') p = listY != null ? { id: '', top: 0, y: listY } : { id: k.prefer === exceptId ? '' : k.prefer, top: topBarH() + 8, y: 0 };
    } catch { p = null; }
    scrollPlanRef.current = p ? { ...p, for: next || '', at: Date.now() } : null;
  };
  useLayoutEffect(() => {
    const p = scrollPlanRef.current; scrollPlanRef.current = null;
    if (p && p.for === attrFor && Date.now() - p.at < 1000) applyScrollPlan(p);
  }, [attrFor]);
  // 떠날 때는 늘 'auto'(브라우저 기본)로 — 들어올 때 지금 칸의 값을 읽어 되돌리면, 뒤로 · 앞으로 · 새로고침으로 다시 들어온 칸은 이 화면이 남긴
  //   'manual' 이라 떠난 뒤 다른 도구 칸까지 manual 을 물려받아 그 도구들의 뒤로 가기 자리가 사라졌다(반증 5 결함 1). 포탈에서 이 값을 바꾸는 곳은 여기뿐이다(시험이 고정).
  // 맡는 범위는 **본 화면 칸(목록 · 판)** 뿐이다 — 설정 칸은 'auto'(브라우저 복원)로 둔다. 도구 전체를 manual 로 두면 설정에서 굴린 뒤 본 화면에 갔다가
  //   뒤로 왔을 때 설정의 자리를 잃었다(v3.113 은 그 자리로 돌아왔다 — 반증 6 결함 B). 칸의 방식은 그 칸에 있을 때만 바꿀 수 있어 도착할 때마다 맞춘다(해시 듣기).
  useEffect(() => {
    setScrollRestore(routeRef.current.view);
    return () => { try { window.history.scrollRestoration = 'auto'; } catch { /* 못 바꿔도 다음 화면은 동작 */ } };
  }, []);
  // 붙은 판의 높이 = 판의 지금 위치부터 상태 줄 위까지(반증 4 — 3차에 '남김' 으로 적었던 결함 9 철회: 스크롤 0 에서 판 아래 끝이 상태 줄 밑으로 가
  //   1366×657 · 1536×753 에서 '저장' 을 누를 수 없었다). CSS 는 위에 붙은 때(sticky) 값만 안다 — 판의 위치는 스크롤 · 창 크기 · 위쪽 내용(알림 띠)에 따라 바뀐다.
  const rootRef = useRef(null);
  useLayoutEffect(() => {
    if (!attrFor || narrow) return undefined;
    let raf = 0; let last = ''; let el = null;
    const fit = () => {
      raf = 0;
      const p = rootRef.current ? rootRef.current.querySelector('.svi-docked > .svi-panel') : null;
      if (!p) return;
      const sb = shellPx('--statusbar-h', 34);
      const v = `${Math.max(240, Math.floor(window.innerHeight - sb - 8 - Math.max(0, p.getBoundingClientRect().top)))}px`;
      if (p !== el || v !== last) { el = p; last = v; p.style.maxHeight = v; }
    };
    const on = () => { if (!raf) raf = window.requestAnimationFrame(fit); };
    fit();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    // 뿌리 크기 + 본문(main.content) 크기 — 도구 위에 끼는 포탈 알림 띠(런타임 불일치)는 뿌리 크기를 바꾸지 않고 위치만 밀어
    //   판 아래 끝이 상태 줄 밑으로 57px 들어갔다(반증 5 결함 4). 본문은 띠만큼 길어지고 줄어드니 그 변화로 다시 잰다.
    let ro = null;
    try {
      ro = new ResizeObserver(on);
      if (rootRef.current) { ro.observe(rootRef.current); const host = rootRef.current.closest('main') || rootRef.current.parentElement; if (host) ro.observe(host); }
    } catch { ro = null; }
    return () => {
      window.removeEventListener('scroll', on); window.removeEventListener('resize', on);
      if (ro) ro.disconnect();
      if (raf) window.cancelAnimationFrame(raf);
      if (el) el.style.maxHeight = '';
    };
  }, [attrFor, narrow]);
  // 보던 서비스가 다시 읽은 목록에서 사라지면(다른 사람이 지움 · 범위가 바뀜) 판 상태를 닫는다 — 판만 말없이 사라지고 attrFor 가 남아
  //   다음 뒤로 가기 한 번을 먹었다(v3.117 반증). 닫으면 판 주소도 위 동기화가 걷는다. 이 화면이 지운 경우(onDeleted)는 이미 성공 문구가 있다.
  const deletedRef = useRef('');   // 이 화면이 지운 서비스 id(onDeleted) — 사라짐 알림을 내지 않는다
  const vanished = !!(attrFor && d && !services.some((x) => x.id === attrFor));
  useEffect(() => {
    if (!vanished) return;
    setAttrFor('');
    // 이 화면이 지운 경우(onDeleted)만 그 성공 문구를 둔다. 다른 문구('입력을 다시 읽었습니다' 등)가 있으면 지우지 않고 판을 닫은 까닭을 뒤에 붙인다(반증 2 결함 6 —
    //   예전에는 문구가 있으면 까닭을 말하지 않았다). 성공 문구에 붙이면 주의(노랑)로, 오류 문구는 오류 그대로.
    if (deletedRef.current && deletedRef.current === attrRef.current) { deletedRef.current = ''; return; }
    const msg = '열어 둔 서비스가 목록에 없어(다른 곳에서 지웠거나 범위가 바뀜) 판을 닫았습니다.';
    // 이미 같은 까닭이 붙어 있으면 그대로(없는 판 주소를 잇달아 열면 같은 문장이 쌓였다 — 반증 3 결함 4)
    setNote((cur) => (cur && cur.text ? (cur.text.includes(msg) ? cur : { ...cur, ok: false, warn: cur.ok ? true : cur.warn, text: `${cur.text} ${msg}` }) : { ok: false, warn: true, text: msg }));
  }, [vanished]);
  // 판이 닫히면(어느 길이든 — attrFor 가 바뀜) 그 서비스의 초안을 지운다
  const prevAttrRef = useRef('');
  useEffect(() => { const p = prevAttrRef.current; if (p && p !== attrFor) draftsRef.current.delete(p); prevAttrRef.current = attrFor; }, [attrFor]);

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

  const reloadNow = () => { load(); setReloadKey((k) => k + 1); };
  // 작업 결과 · 재조회 실패 · 저장 대기 — 본 화면과 설정 화면에 같은 것을 보인다(설정에서 한 쓰기의 결과도 거기서 보이게).
  const banners = (
    <>
      {note ? <div className="card" style={{ padding: '8px 12px', borderLeft: `3px solid ${note.warn ? 'var(--amber)' : note.ok ? 'var(--green)' : 'var(--red)'}`, fontSize: 13 }}>{note.ok && !note.warn ? '✓ ' : '⚠ '}{note.text}</div> : null}
      {err ? (
        <div className="card" style={{ padding: '8px 12px', borderLeft: '3px solid var(--amber)', fontSize: 13, minWidth: 0 }}>
          {/* 8차 보강 W1: 데이터가 있는 동안의 재조회 실패 — 한 줄로 알리고 원인(권한 안내 포함 — ErrorBox)은 펼쳐 본다(큰 상자가 화면을 밀어내지 않게) */}
          <div className="flex wrap gap" style={{ alignItems: 'center' }}>
            <span style={{ flex: '1 1 260px', minWidth: 0 }}>⚠ 화면을 다시 읽지 못했습니다({reloadFailText(err)}) — 아래 값은 {loadedAt ? `${new Date(loadedAt).toLocaleTimeString()} 에` : '앞서'} 읽은 것입니다(바뀐 것이 보이지 않을 수 있습니다).</span>
            <button type="button" className="svi-sbtn" aria-expanded={errOpen} onClick={() => setErrOpen((x) => !x)}>{errOpen ? '접기' : '자세히'}</button>
            <button type="button" className="svi-sbtn" onClick={reloadNow}>다시 읽기</button>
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
  const todo = todoSummary(q);   // 정리할 것 탭에 카드로 보이는 묶음의 합(부제에 나눠 적는다 — 단위가 섞인다)
  // 서비스·폴더를 골랐을 때 앞 두 KPI 는 그 서비스 기준, '정리할 것' 은 법인 기준이다 — 섞인 것을 밝힌다(5차 R16)
  const corpBasis = sel.type === 'svc' || sel.type === 'folder' ? `${corpName(selCorp)} 법인 기준 · ` : '';
  const listed = filterServices(shown, { ...flt, corpName });
  const filtering = !!(flt.q.trim() || flt.tier1 || flt.noOwner);
  const selCorpRow = selCorp ? corps.find((c) => c.vcenterId === selCorp) : null;
  const orphanOf = (vc) => !!corps.find((c) => c.vcenterId === vc)?.orphan;
  const canEdit = (vc) => writableOf(vc) && !orphanOf(vc);   // 등록 해제된 법인은 쓰기가 전부 막힌다(서버 404 · 5차 반증 R2)
  const canWriteHere = !!selCorp && canEdit(selCorp);
  // 제안 6: 법인을 고르지 않았거나 쓸 수 없으면 ＋ 서비스 · 한 대씩 고정을 잠그고 이유를 단추 설명으로
  const addWhy = !selCorp ? (narrow ? '위 고르기 상자에서 법인을 먼저 고르십시오' : '왼쪽 트리에서 법인을 먼저 고르십시오')
    : selCorpRow?.orphan ? '이 vCenter 는 등록이 해제됐습니다 — 서비스 · 규칙 · 고정만 남아 있어 바꿀 수 없습니다(정리는 설정 › 유지 관리)'
      : !canWriteHere ? '이 법인은 조회 전용입니다(쓰기 범위 밖)' : '';
  const folderOptionsOf = (vc) => (vc ? [...new Set([...(corps.find((c) => c.vcenterId === vc)?.folders || []), ...servicesOf(vc).map((s) => s.path).filter(Boolean)])].sort() : []);
  const folderOptions = folderOptionsOf(selCorp);
  // '＋ 서비스' 폴더 칸 — 보낼 값이 선택지에 없으면(트리의 중간 폴더 · 입력을 연 뒤 지워진 폴더) 그 값을 그대로 보인다. 예전에는 '(루트)' 로 보이는데 옛 경로를 보내 지운 폴더가 되살아났다(반증 1 · 5축 1).
  const fvExtra = fv.path && !folderOptions.includes(fv.path) ? (folderOptions.some((p) => p.startsWith(`${fv.path}\\`)) ? fv.path : `${fv.path} (지금 없음 — 만들면 새로 생깁니다)`) : '';
  const notices = noticeItems(d.meta, corpName, { scoped: !!d.scoped, faultsOff: d.meta?.faults && !d.meta.faults.available ? (FAULT_REASON[d.meta.faults.reason] || '장애 입력을 읽지 못했습니다') : '' });
  const drawerSvc = attrFor ? services.find((s) => s.id === attrFor) || null : null;
  // 편집(쓰기 가능) · 상세(조회 전용 — 제안 5) — 편집은 속성 탭을 편집 상태로(제안 14), 상세는 개요부터
  const openDrawer = (s, tab = '') => {
    if (attrFor && attrFor !== s.id && !panelLeaveOk()) return;   // 다른 서비스를 열면 지금 판의 편집이 사라진다 — 묻는다
    if (attrFor !== s.id) draftsRef.current.delete(s.id);         // 새로 여는 판은 새 초안(같은 판의 '편집' 다시 누름은 고치던 값을 둔다)
    planScroll(attrFor, s.id);
    setAttrFor(s.id);
    if (tab) { setDrawerTab(tab); setDrawerEdit(0); return; }
    setDrawerTab(canEdit(s.corp) ? 'attr' : 'overview');
    setDrawerEdit((k) => (canEdit(s.corp) ? Math.abs(k) + 1 : 0));
  };
  const editLabel = (vc) => (canEdit(vc) ? '편집' : '상세');
  // 고르기 — 판의 저장 안 한 편집 확인에서 머물기를 고르면 false(부르는 쪽이 보기를 바꾸지 않게 — 반증 1 딸린 결함)
  const onTreeSel = (x) => {
    const keepPanel = x.type === 'svc' && x.id === attrFor;
    if (attrFor && !keepPanel && !panelLeaveOk()) return false;
    setSel(x);
    setAttrFor((cur) => (x.type === 'svc' && x.id === cur ? cur : ''));
    setSelRow(x.type === 'svc' ? x.id : '');
    if (x.type === 'un') setView('todo'); else if (x.type === 'svc') setView('svc');
    setAdding(false);
    return true;
  };
  const toTodo = () => { setView('todo'); setAdding(false); };
  const inputsLine = d.meta?.inputsAt ? `입력 읽은 시각 ${new Date(d.meta.inputsAt).toLocaleTimeString()}${d.meta?.snapAt ? ` · 인벤토리 스냅샷 ${new Date(d.meta.snapAt).toLocaleTimeString()}` : ''}` : '';
  const refreshItems = [
    { key: 'reload', label: '지금 새로고침', sub: '화면을 다시 읽습니다 — 입력(등록부 법인 귀속 · 스캔 라벨 · 부품 장애 · Bareos 원장)은 다음 수집 주기까지 같습니다.', onClick: reloadNow },
    ...(d.canWrite ? [{
      key: 'fresh', label: freshBusy ? '다시 읽는 중…' : '입력 다시 읽기', disabled: busy || freshBusy || freshUntil > 0, onClick: readFresh,
      sub: `등록부 법인 귀속 · 스캔 엔트리 라벨 · 부품 장애 · Bareos 원장을 지금 다시 읽습니다(포탈 전체에서 ${Math.round((numOrNull(d.meta?.limits?.freshMinMs) || 0) / 1000)}초에 한 번).`,
    }] : []),
    ...(inputsLine ? [{ key: 'at', info: inputsLine }] : []),
  ];
  const csv = () => downloadFile('/tools/svc-inventory.csv', csvNameOf()).catch((e) => setNote({ ok: false, text: opErrorText(e) }));
  const settingsHref = svcInvHashOf('settings');

  // ── 머리(시안 A_Corp · A_Narrow 첫 세 줄) ──
  const crumbLine = (
    <div className="svi-crumb">
      {onBack ? <button type="button" className="svi-crumb-a" onClick={() => { if (panelLeaveOk()) onBack(); }}>특수 기능</button> : <span>특수 기능</span>}
      <span aria-hidden="true">›</span><span>{title}</span>
    </div>
  );
  const refreshMenu = <MoreMenu label={freshBusy ? '입력 다시 읽는 중…' : '새로고침 ▾'} items={refreshItems} />;
  const head = narrow ? (
    <>
      {crumbLine}
      <div className="svi-h1row">
        <h1>{title}</h1>
        {refreshMenu}
        <a className="svi-btn blue-line" href={settingsHref} title="소속 규칙 · 전역 서비스 · 폴더 · 태그 카테고리 · 유지 관리">설정</a>
      </div>
      <div className="svi-nsub">VM 과 베어메탈을 서비스 단위로 · <button type="button" className="svi-exp-a" aria-expanded={help} onClick={() => setHelp((x) => !x)}>읽는 법</button>{canCsv() ? <> · <button type="button" className="svi-exp-a" onClick={csv}>CSV</button></> : null}</div>
    </>
  ) : (
    <>
      {crumbLine}
      <div className="svi-h1row">
        <h1>{title}</h1>
        <span className="svi-h1sub">VM 과 베어메탈을 서비스 단위로 묶어 봅니다 · <button type="button" className="svi-exp-a" aria-expanded={help} onClick={() => setHelp((x) => !x)}>읽는 법</button></span>
        <div className="svi-btns">
          {refreshMenu}
          {canCsv() ? <button type="button" className="svi-btn" onClick={csv}>CSV</button> : null}
          <a className="svi-btn blue-line" href={settingsHref} title="소속 규칙 · 전역 서비스 · 폴더 · 태그 카테고리 · 유지 관리"><GearIcon />설정</a>
        </div>
      </div>
    </>
  );
  const helpBox = help ? (
    <div className="svi-help">
      <BoldText text={INTRO} />
      <div className="svi-dim" style={{ fontSize: 12, marginTop: 4 }}>쓰기 범위가 있는 법인만 바꿀 수 있습니다. 전역 서비스 · 태그 카테고리는 전체 범위 관리자가 정합니다(설정). 못 읽은 값은 ‘—’ 이고 합계에서 빠집니다.</div>
    </div>
  ) : null;
  // ── 확인할 것 띠(예전 띠 4장 + 범위 안내 · 장애 칸 꺼짐 — 제안 4) ──
  const strip = notices.length ? (
    <div className="svi-strip">
      {narrow ? (
        <button type="button" className="svi-strip-n" aria-expanded={noticeOpen} onClick={() => setNoticeOpen((x) => !x)}>
          <span className="svi-strip-h">확인할 것 {notices.length}건</span><span className="svi-strip-t">{notices.map((x) => x.short).join(' · ')}</span><span className="svi-dim" aria-hidden="true">{noticeOpen ? '▴' : '▾'}</span>
        </button>
      ) : (
        <div className="svi-strip-row">
          <span className="svi-strip-h">확인할 것 {notices.length}건</span>
          <span className="svi-strip-t">{notices.map((x) => x.mid || x.short).join(' · ')}</span>
          <button type="button" className="svi-sbtn" aria-expanded={noticeOpen} onClick={() => setNoticeOpen((x) => !x)}>{noticeOpen ? '접기 ▴' : '자세히 ▾'}</button>
        </div>
      )}
      {noticeOpen ? <ul>{notices.map((x) => <li key={x.key}>{x.text}</li>)}</ul> : null}
    </div>
  ) : null;
  const seg = (
    <div className="svi-seg" role="group" aria-label="보는 방식">
      <button type="button" aria-pressed={axisShown === 'svc'} onClick={() => setAxis('svc')}>서비스별(전 법인)</button>
      <button type="button" aria-pressed={axisShown === 'corp'} onClick={() => setAxis('corp')}>법인별</button>
    </div>
  );

  // ── KPI(시안: 서비스 · 구성원 · 정리할 것) ──
  const tier1 = shown.filter((s) => s.tier === 1).length;
  const folderCount = (() => {
    if (sel.type === 'svc' || sel.type === 'un') return null;
    const cs = sel.type === 'all' ? corps : corps.filter((c) => c.vcenterId === selCorp);
    let n = 0;
    for (const c of cs) {
      const walk = (node) => { for (const ch of node.children) { if (sel.type !== 'folder' || ch.path.startsWith(`${sel.path}\\`)) n += 1; walk(ch); } };
      walk(folderTreeOf(c, servicesOf(c.vcenterId)));
    }
    return n;
  })();
  const unIn = sel.type === 'all' ? corps.reduce((a, c) => ({ vm: a.vm + (numOrNull(c.unassigned?.n?.vm) || 0), bm: a.bm + (numOrNull(c.unassigned?.n?.bm) || 0) }), { vm: (numOrNull(d.noCorp?.n?.vm) || 0), bm: (numOrNull(d.noCorp?.n?.bm) || 0) })
    : sel.type === 'corp' ? { vm: numOrNull(selCorpRow?.unassigned?.n?.vm) || 0, bm: numOrNull(selCorpRow?.unassigned?.n?.bm) || 0 } : { vm: 0, bm: 0 };
  const totals = shown.reduce((a, s) => ({ vm: a.vm + s.stat.n.vm, bm: a.bm + s.stat.n.bm }), unIn);
  // 영향 호스트 — 서버가 센 중복 없는 수만(kpiHostsOf). 보류 · 못 읽는 법인이 섞이면 '?' + 까닭(title) — 못 읽은 값은 0 이 아니다
  const hk = kpiHostsOf(sel, corps, selSvc);
  const kpiPartial = partialText(hk.partial);
  const kpiSvcSub = `등급 1 · ${tier1.toLocaleString()}${folderCount != null ? ` · 폴더 ${folderCount.toLocaleString()}` : ''}`;
  const kpiMemSub = `VM ${totals.vm.toLocaleString()} · 베어메탈 ${totals.bm.toLocaleString()}${hk.applies ? ` · 영향 호스트 ${hk.n == null ? '—' : hk.n.toLocaleString()}${kpiPartial && hk.n != null ? '?' : ''}` : ''}`;
  const kpis = (
    <div className="svi-kpis">
      <div className="svi-kpi"><div className="l">서비스</div><div className="v">{shown.length.toLocaleString()}</div>{narrow ? null : <div className="s">{kpiSvcSub}</div>}</div>
      <div className="svi-kpi" title={kpiPartial ? `${kpiPartial} — 이 수는 지금 값이 아니거나 빠진 법인이 있습니다` : undefined}><div className="l">구성원</div><div className="v">{(totals.vm + totals.bm).toLocaleString()}{kpiPartial ? <span className="svi-dim">?</span> : null}</div>{narrow ? null : <div className="s">{kpiMemSub}</div>}</div>
      <button type="button" className="svi-kpi" aria-pressed={view === 'todo'} title={todo.meta} onClick={toTodo}>
        <div className="l">정리할 것</div><div className={`v${todo.n ? ' amber' : ''}`}>{todo.n.toLocaleString()}</div>{narrow ? null : <div className="s">{corpBasis}{todo.sub || '정리할 것 없음'}</div>}
      </button>
    </div>
  );
  const tabsEl = (
    <div className={narrow ? 'svi-ntabs' : 'svi-tabs'} role="tablist" aria-label="보기">
      {['svc', 'todo'].map((k) => (
        <button key={k} type="button" role="tab" className="svi-tab" aria-selected={view === k} onClick={() => (k === 'todo' ? toTodo() : setView('svc'))}>
          {k === 'svc' ? `서비스 ${shown.length.toLocaleString()}` : <>정리할 것 <b>{todo.n.toLocaleString()}</b></>}
        </button>
      ))}
    </div>
  );
  // 고른 범위 경로(표 머리) — '전체 법인' 을 누르면 전체로
  const crumbParts = [];
  if (sel.type !== 'all') crumbParts.push({ k: 'c', t: corpName(sel.corp), go: sel.type !== 'corp' ? { type: 'corp', corp: sel.corp } : null });
  if (sel.type === 'folder') sel.path.split('\\').forEach((p, i, a) => crumbParts.push({ k: `f${i}`, t: p, go: i < a.length - 1 ? { type: 'folder', corp: sel.corp, path: a.slice(0, i + 1).join('\\') } : null }));
  if (sel.type === 'svc' && selSvc) { if (selSvc.path) selSvc.path.split('\\').forEach((p, i) => crumbParts.push({ k: `p${i}`, t: p, go: null })); crumbParts.push({ k: 's', t: selSvc.name, go: null }); }
  if (sel.type === 'un') crumbParts.push({ k: 'u', t: '(미지정)', go: null, amber: true });
  const secCrumb = (
    <span className="svi-sec-crumb">
      {sel.type === 'all' ? <b>전체 법인</b> : <button type="button" className="svi-crumb-a" style={{ fontSize: 13 }} onClick={() => { if (onTreeSel({ type: 'all' })) setView('svc'); }}>전체 법인</button>}
      {crumbParts.map((p, i) => (
        <React.Fragment key={p.k}> › {i === crumbParts.length - 1 ? <b className={p.amber ? 'svi-amber' : undefined}>{p.t}</b> : p.go ? <button type="button" className="svi-crumb-a" style={{ fontSize: 13 }} onClick={() => onTreeSel(p.go)}>{p.t}</button> : <span>{p.t}</span>}</React.Fragment>
      ))}
    </span>
  );

  const addBtns = (
    <>
      <button type="button" className="svi-btn primary" disabled={busy || !canWriteHere} title={addWhy || undefined} aria-expanded={adding}
        onClick={() => { setAdding(!adding); setFv({ path: sel.type === 'folder' ? sel.path : '', name: '', tier: '2', owner: '' }); }}>＋ 서비스</button>
      {narrow ? null : <button type="button" className="svi-btn" disabled={busy || !canWriteHere} title={addWhy || undefined} onClick={() => setPin({ corp: selCorp, service: sel.type === 'svc' ? sel.id : '' })}>한 대씩 고정</button>}
    </>
  );
  const addForm = adding && canWriteHere ? (
    <div className="svi-add">
      <span className="svi-dim" style={{ fontSize: 12 }}>새 서비스 · {corpName(selCorp)}</span>
      <Select className="select" value={fv.path || ''} onChange={(e) => setFv({ ...fv, path: e.target.value })} style={{ maxWidth: 200, minWidth: 0 }} aria-label="폴더"><option value="">(루트)</option>{folderOptions.map((p) => <option key={p} value={p}>{p}</option>)}{fvExtra ? <option value={fv.path}>{fvExtra}</option> : null}</Select>
      <input className="input" value={fv.name || ''} onChange={(e) => setFv({ ...fv, name: e.target.value })} placeholder="서비스명(1~64자)" aria-label="서비스명" style={{ maxWidth: 180, minWidth: 0 }} />
      <Select className="select" sort={false} value={fv.tier || '2'} onChange={(e) => setFv({ ...fv, tier: e.target.value })} style={{ maxWidth: 100 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
      <input className="input" value={fv.owner || ''} onChange={(e) => setFv({ ...fv, owner: e.target.value })} placeholder="담당자(메일·채널)" aria-label="담당자" style={{ maxWidth: 180, minWidth: 0 }} />
      <button type="button" className="svi-btn primary" disabled={busy || !String(fv.name || '').trim()} onClick={async () => { const r = await op({ op: 'service.add', corp: selCorp, name: fv.name, path: fv.path, tier: Number(fv.tier), owner: fv.owner }, `서비스 ‘${fv.name}’ 을 만들었습니다 — ‘정리할 것’ 에서 폴더·엔트리를 연결하거나 한 대씩 고정합니다.`); if (r) setAdding(false); }}>만들기</button>
      <button type="button" className="svi-btn" onClick={() => setAdding(false)}>취소</button>
    </div>
  ) : null;

  // ── 서비스 표 · 카드 ──
  const unRows = (sel.type === 'all' ? corps : corps.filter((c) => c.vcenterId === selCorp))
    .filter((c) => c.unassigned && sel.type !== 'svc' && sel.type !== 'folder' && !filtering)
    .map((c) => ({ id: `un:${c.vcenterId}`, name: '(미지정)', path: '', corp: c.vcenterId, tier: null, stat: c.unassigned, unassigned: true }));
  const rowProps = { d, corpName, showCorp: sel.type === 'all', orphanOf, editLabel, onEdit: openDrawer, peek, onTodo: toTodo };
  const emptyHere = !shown.length && sel.type !== 'all' && !selCorpRow?.unassigned;
  const table = emptyHere ? <div className="svi-empty">서비스가 없습니다{canWriteHere ? ' — ＋ 서비스로 만듭니다' : ''}.</div> : (
    <STable className="svi-t" minWidth={drawerSvc && !narrow ? 680 : 760}>{/* 판이 붙으면 표 칸이 좁다(1440 · 사이드바 펼침 722px) — 760 이면 행 끝 '편집' 이 가로 스크롤 뒤로 숨었다(v3.117 반증 7) */}
      <thead><tr><th>서비스</th><th>등급</th><th>구성원</th><th>CPU · 메모리</th><th>장애 · 백업 24h</th><th>소속 근거</th><th className="svi-act" data-nosort><span className="svi-sr">동작</span></th></tr></thead>
      <tbody>
        {[...listed, ...unRows].map((s) => <React.Fragment key={s.id}>{serviceRowOf({ s, ...rowProps, on: selRow === s.id, onClick: () => setSelRow(selRow === s.id ? '' : s.id) })}</React.Fragment>)}
        {!listed.length && !unRows.length ? <tr><td colSpan={7} className="svi-empty">조건에 맞는 서비스가 없습니다{filtering ? ' — 찾기 · 필터를 바꿔 보십시오' : ''}.</td></tr> : null}
      </tbody>
    </STable>
  );
  const cards = emptyHere ? <div className="svi-empty">서비스가 없습니다{canWriteHere ? ' — ＋ 서비스로 만듭니다' : ''}.</div> : (
    <div className="svi-cards">
      {listed.map((s) => <ServiceCard key={s.id} s={s} {...rowProps} on={selRow === s.id} onClick={() => setSelRow(selRow === s.id ? '' : s.id)} />)}
      {unRows.map((s) => <ServiceCard key={s.id} s={s} {...rowProps} on={false} onClick={toTodo} />)}
    </div>
  );
  const todoView = <TodoView corp={selCorp} nocorp={noCorpSel} reloadKey={mainReloadKey} servicesOf={servicesOf} svcName={svcName} writableOf={writableOf} op={op} busy={busy} corpName={corpName} canFleet={!!d.canFleet} docked={!!drawerSvc && !narrow} onPinGroup={(g) => setPin({ corp: g.corp, service: '' })} />;
  const drawer = drawerSvc ? (
    <SvcDrawer key={drawerSvc.id} s={drawerSvc} d={d} tab={drawerTab} setTab={setDrawerTab} writable={canEdit(drawerSvc.corp)} op={op} busy={busy} folderOptions={folderOptionsOf(drawerSvc.corp)} loadedAt={loadedAt} corpName={corpName} reloadKey={reloadKey} layered={!!pin}
      narrow={narrow} editKey={drawerEdit} closeRef={closeRef} onNote={setNote} draft={draftOf(drawerSvc.id)}
      onGlobal={(gid) => { if (!panelLeaveOk()) return; setAxisState('svc'); try { localStorage.setItem(AXIS_KEY, 'svc'); } catch { /* 저장 안 돼도 화면은 동작 */ } setAttrFor(''); setGsel(gid); }}
      onPin={(s) => setPin({ corp: s.corp, service: s.id })}
      onClose={(id) => { if (attrRef.current === id) planScroll(id, ''); setAttrFor((cur) => (cur === id ? '' : cur)); }}
      onDeleted={(id, corp) => { deletedRef.current = id; if (attrRef.current === id) planScroll(id, '', id); setAttrFor((cur) => (cur === id ? '' : cur)); setSel((cur) => (cur.type === 'svc' && cur.id === id ? { type: 'corp', corp } : cur)); setSelRow((cur) => (cur === id ? '' : cur)); }} />
  ) : null;
  const panelWide = !!drawer && !narrow;

  // 법인별 본문 — 시안 A_Corp(서비스) · A_Todo(정리할 것 — 보는 방식 줄에 경로 · 탭 · KPI 와 트리 없음) · A_Narrow
  let corpBody;
  if (narrow) {
    corpBody = (
      <>
        <label className="svi-nlabel">법인 · 폴더
          {/* 값은 항목 번호(vCenter id 에 ':' 가 있어도 다른 법인이 골라지지 않게 — 반증 7). 지금 선택이 목록에 없으면 '고르십시오' 를 보인다(첫 항목을 보이면 '전체 법인' 을 골라도 바뀌지 않는다) */}
          <Select sort={false} value={String(narrowIdx)} onChange={(e) => { const o = narrowOpts[Number(e.target.value)]; if (o) onTreeSel(o.sel); }}>
            {narrowIdx < 0 ? <option value="-1" disabled>— 법인 · 폴더를 고르십시오 —</option> : null}
            {narrowOpts.map((o, i) => <option key={i} value={String(i)}>{o.label}</option>)}
          </Select>
        </label>
        {kpis}
        {tabsEl}
        {view === 'svc' ? (
          <>
            <div className="svi-nrow">
              <input className="svi-input" type="search" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="서비스 · 담당자 찾기" aria-label="서비스 찾기" />
              {addBtns}
            </div>
            {addForm}
            {cards}
          </>
        ) : todoView}
      </>
    );
  } else {
    // 넓은 화면 — 서비스(A_Corp) · 정리할 것(A_Todo) 두 보기가 **같은 뼈대**를 쓴다: 판(drawer)이 늘 같은 부모의 같은 자리(붙는 줄의 셋째 칸)에 있어
    //   탭을 바꿔도 판이 다시 그려지지 않는다(v3.117 반증 1 — 예전에는 두 보기의 판 자리가 달라 탭만 바꿔도 판이 새로 그려져 고치던 값이 말없이 사라졌다).
    const svcView = view !== 'todo';
    corpBody = (
      <>
        <div className="svi-axis">
          {seg}
          {svcView ? (
            <>
              <label className="svi-search"><span className="svi-sr">서비스 찾기</span><input className="svi-input" type="search" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} placeholder="서비스 · 폴더 · 담당자 찾기" /></label>
              <button type="button" className="svi-chip" aria-pressed={flt.tier1} onClick={() => setFlt({ ...flt, tier1: !flt.tier1 })}>등급 1만</button>
              <button type="button" className="svi-chip" aria-pressed={flt.noOwner} onClick={() => setFlt({ ...flt, noOwner: !flt.noOwner })}>담당자 없음</button>
            </>
          ) : (
            <span className="svi-sec-crumb">
              {/* 제안 11: 정리할 것에서 '전체 법인' 을 누르면 서비스 탭(트리 있는 화면)으로 — 판의 확인에서 머물면 보기도 그대로 */}
              <button type="button" className="svi-crumb-a" style={{ fontSize: 13 }} onClick={() => { if (onTreeSel({ type: 'all' })) setView('svc'); }}>전체 법인</button>
              {sel.type !== 'all' ? <> › <b className={noCorpSel ? 'svi-amber' : undefined}>{noCorpSel ? '(법인 미지정)' : corpName(sel.corp)}</b></> : null}
            </span>
          )}
          <span style={{ flex: 1 }} />
          {svcView ? addBtns : tabsEl}
        </div>
        {svcView ? addForm : null}
        {svcView ? kpis : null}
        <div className={panelWide ? 'svi-docked' : svcView ? 'svi-main' : 'svi-col'}>
          {svcView && !panelWide ? (
            <CorpTree corps={corps} servicesOf={servicesOf} noCorp={d.noCorp} sel={sel} open={open} onSel={onTreeSel}
              onToggle={(k) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
          ) : null}
          {svcView ? (
            <section className="svi-sec" aria-label="서비스 목록">
              <div className="svi-sec-h">{secCrumb}<span style={{ flex: 1 }} />{tabsEl}</div>
              {table}
              <div className="svi-foot">CPU · 메모리 = 용량 가중 평균(꺼진 VM · 못 읽은 서버 빠짐) · 행을 누르면 구성원</div>
            </section>
          ) : <div className="svi-col">{todoView}</div>}
          {panelWide ? drawer : null}
        </div>
      </>
    );
  }

  // 이 도구 화면 안의 해시 링크(머리 '설정' · 정리할 것의 링크 · 판 안 '규칙은 설정' 등)는 판의 저장 안 한 편집을 먼저 묻는다 — 뿌리에서 한 번(v3.117 5축 4-3 · 반증 2).
  //   물은 이동은 해시 듣기가 다시 묻지 않게 그 주소를 적어 둔다(브라우저가 고친 표기와 맞추려고 URL 로 한 번 푼다). 판이 스스로 다루는 링크는 data-svi-nav="own".
  const onLinkCapture = (e) => {
    if (!attrFor || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target && typeof e.target.closest === 'function' ? e.target.closest('a[href]') : null;
    if (!a || a.getAttribute('data-svi-nav') === 'own') return;
    const href = a.getAttribute('href') || '';
    if (!href.startsWith('#') || href === window.location.hash) return;
    if (!panelLeaveOk()) { e.preventDefault(); e.stopPropagation(); return; }
    try { approvedHashRef.current = new URL(href, window.location.href).hash; } catch { approvedHashRef.current = href; }
  };

  return (
    <div ref={rootRef} className={`svi${narrow ? ' narrow' : ''}`} onClickCapture={onLinkCapture}>
    {onSettings ? <SvcInvSettings d={d} route={route} op={op} busy={busy} corpName={corpName} writableOf={writableOf} servicesOf={servicesOf} onBack={onBack} title={title}>{banners}</SvcInvSettings> : null}
    {/* 좁은 화면의 서비스 판은 화면 전체를 덮는다(시안 B_Narrow ②) — 본 화면은 내리지 않고 가린다(상태를 잃지 않게) */}
    {drawer && narrow && !onSettings ? drawer : null}
    {/* 설정 화면에 있는 동안 본 화면은 내리지 않고 가린다(하위 상태 · 읽어 둔 큐를 잃지 않게 — 5축 9) */}
    <div style={{ display: onSettings || (drawer && narrow) ? 'none' : 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="svi-col">
        {head}
        {helpBox}
        {banners}
        {/* 띠는 시안대로 법인별 · 서비스 탭(A_Corp · A_Narrow)에만 — A_Todo · A_Global 판에는 띠가 없다(전역 축은 칸의 ‘?’ 로 알린다) */}
        {axisShown === 'corp' && view === 'svc' ? strip : null}
        {axisShown === 'svc' ? (
          <GlobalAxis d={d} seg={seg} regionOf={regionOf} corpName={corpName} gsel={gsel} setGsel={setGsel} gcorp={gcorp} setGcorp={setGcorp} reloadKey={mainReloadKey} />
        ) : (
          <>
            {narrow ? seg : null}
            {corpBody}
          </>
        )}
      </div>
    </div>
    {pin ? <PinModal corp={pin.corp} defaultService={pin.service} corps={corps} servicesOf={servicesOf} writableOf={writableOf} op={op} busy={busy} corpName={corpName} scoped={!!d?.scoped} onClose={() => setPin(null)} /> : null}
    </div>
  );
}

/** '장애 · 백업 24h' 칸의 두 값(시안 '0 · 실패 0' · '1 · 실패 0' · '0 · —'). 수가 0 보다 크면 붉게. */
/* 판이 붙고 걷힐 때 보던 행을 같은 높이에 두는 기준(반증 3 결함 1 · 반증 4) — 본 표의 서비스 행(data-sid).
   prefer(연 · 닫는 서비스) 행이 화면에 있으면 그 행, 아니면 상단 바 아래로 처음 보이는 행. 지우는 서비스(exceptId)는 고르지 않는다(곧 사라진다).
   본 표가 아닌 보기(정리할 것)는 행이 없으니 자리(픽셀)로. */
const ANCHOR_ROWS = '.svi table.svi-t tbody tr.svi-row[data-sid]';
// 좁은 화면 목록 카드 — 적어 둔 목록 자리 없이 닫을 때(넓은 화면에서 열고 좁혀서 닫음 · 딥링크) 닫는 서비스 카드를 상단 바 아래에 둔다(반증 5 결함 3 덧붙임).
const ANCHOR_CARDS = '.svi .svi-cards .svi-card[data-sid]';
// 셸 치수(--topbar-h · --statusbar-h)는 :root 가 아니라 .app-body 에 있다(App.jsx 가 잰 값을 인라인으로) — 도구 뿌리에서 상속으로 읽는다.
//   :root 에서 읽으면 늘 빈 값이라 기본값만 썼다: 좁은 화면 상단 바는 95 ~ 101px 인데 56 으로 보고 닫는 카드를 바 밑에 뒀다(반증 6 결함 A).
function shellPx(name, fallback) {
  try {
    const el = document.querySelector('.svi') || document.querySelector('.app-body') || document.documentElement;
    const v = parseFloat(getComputedStyle(el).getPropertyValue(name));
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch { return fallback; }
}
const topBarH = () => shellPx('--topbar-h', 56);
// 이 화면이 스크롤을 맡는 칸(본 화면)은 'manual', 설정 칸은 브라우저 복원('auto').
function setScrollRestore(view) {
  try { window.history.scrollRestoration = view === 'main' ? 'manual' : 'auto'; } catch { /* 못 바꿔도 화면은 동작 */ }
}
// 내비게이션 API(기록 칸의 순번을 준다) — 없는 브라우저는 null · 지금 칸 순번은 -1.
function navApi() {
  try { const n = window.navigation; return n && typeof n.addEventListener === 'function' && n.currentEntry ? n : null; } catch { return null; }
}
function navIndexNow() {
  try { const i = navApi()?.currentEntry?.index; return Number.isInteger(i) ? i : -1; } catch { return -1; }
}
// currententrychange 한 건 → { from: 떠나온 칸 순번, at: 도착한 칸 순번, hash: 떠나온 칸의 해시, key: 떠나온 칸의 key }. 못 읽으면 null(머물기는 옛 방식으로 간다).
function navFromOf(e, nav) {
  try {
    const from = e && e.from ? e.from : null;
    if (!from || !nav || !nav.currentEntry) return null;
    return { from: from.index, at: nav.currentEntry.index, hash: new URL(from.url).hash, key: from.key };
  } catch { return null; }
}
// 기록 칸(key)으로 되돌아간다 — 갔는지 알려 주는 약속(committed)을 돌려준다. 갈 수 없으면 null. 약속 둘 다 거절을 받아 둔다(중단되면 '처리 안 한 거절' 이 콘솔에 남는다).
function navTraverseTo(key) {
  try {
    const nav = navApi();
    if (!nav || typeof nav.traverseTo !== 'function') return null;
    const res = nav.traverseTo(key);
    if (!res || !res.committed || typeof res.committed.then !== 'function') return null;
    if (res.finished && typeof res.finished.then === 'function') res.finished.then(null, () => {});
    return res.committed;
  } catch { return null; }
}
// 기준 행으로 치는 '보이는 몫' 의 아래 한계(px) — 글 한 줄 높이. 판을 여닫으면 표 폭이 바뀌어 행 높이가 17 ~ 18px 달라지므로(실측), 그보다 적게 보이는
//   행을 기준으로 삼으면 그 행은 바 밑으로 사라지고 사용자가 보던 다음 행의 윗줄이 가려진다. 반증 4 ~ 6 이 잰 값이 19 다(그때는 상단 바를 대체값 56 으로
//   읽어 실제 45 + 8 + 11 이 우연히 그 값이었다 — 셸 치수를 실제 값으로 읽게 고치며 8 로 줄어 거의 가려진 행이 뽑혔다 · 반증 7 결함 1).
const ANCHOR_MIN_SEEN = 19;
function scrollAnchorOf(prefer, exceptId) {
  const y = window.scrollY;
  const top0 = topBarH();
  const seen = (r) => r.bottom > top0 + ANCHOR_MIN_SEEN && r.top < window.innerHeight - 8;
  const rows = [...document.querySelectorAll(ANCHOR_ROWS)];
  if (prefer && prefer !== exceptId) {
    const tr = rows.find((x) => x.getAttribute('data-sid') === prefer);
    const r = tr ? tr.getBoundingClientRect() : null;
    if (r && seen(r)) return { id: prefer, top: r.top, y };
  }
  for (const tr of rows) {
    const id = tr.getAttribute('data-sid');
    if (!id || id === exceptId) continue;
    const r = tr.getBoundingClientRect();
    if (seen(r)) return { id, top: r.top, y };
  }
  return { id: '', top: 0, y };
}
function applyScrollPlan(p) {
  try {
    const tr = p.id ? [...document.querySelectorAll(`${ANCHOR_ROWS}, ${ANCHOR_CARDS}`)].find((x) => x.getAttribute('data-sid') === p.id) : null;
    if (tr) window.scrollBy(0, tr.getBoundingClientRect().top - p.top);
    else window.scrollTo(0, p.y);
  } catch { /* 스크롤을 못 맞춰도 화면은 그대로 */ }
}

function faultBackup(s, d) {
  const st = s.stat;
  const stale = (d.meta?.unreadCorps || []).includes(s.corp);
  const v = faultsView(st.faults, d.meta?.faults?.available);
  const f = stale ? { text: '—', title: '엣지 보고가 오래되어 장애 수를 모릅니다' }
    : !v ? { text: '—', title: FAULT_REASON[d.meta?.faults?.reason] || '장애 수를 모릅니다' }
      : { text: v.member.toLocaleString(), red: v.member > 0, title: `구성원 장애 ${v.member} · 영향 호스트 장애 ${v.host}(다른 서비스와 공유)${v.unknown ? ` · 모름 ${v.unknown}` : ''}` };
  const bf = backupFailOf(st.backup, d.meta?.backup);
  const b = bf.na ? { text: '—', title: '이 법인은 Bareos 백업을 쓰지 않습니다(해당 없음)' }
    : bf.fail == null ? { text: '—', title: 'Bareos 원장을 읽지 못해 모릅니다' }
      : { text: `${bf.fail.toLocaleString()}${bf.unknown ? '?' : ''}`, red: bf.fail > 0, title: `최근 24시간 백업 실패 ${bf.fail}${bf.unknown ? ` · 결과를 모르는 VM ${bf.unknown}` : ''}` };
  return { f, b };
}
const Num = ({ x }) => (x.text === '—' ? <span className="svi-dim" title={x.title}>—</span> : <span className={x.red ? 'svi-red' : undefined} title={x.title}>{x.text}</span>);

/** 서비스 칸 아래 줄 — '업무 · 경영지원 IT'(전체 법인이면 법인 이름을 앞에 — 제안 7). */
function subText(s, corpName, showCorp) {
  if (s.unassigned) return null;
  return [showCorp ? corpName(s.corp).replace(/^vcenter-/, '') : '', folderText(s.path), s.owner || '담당자 미지정'].filter(Boolean).join(' · ');
}

/**
 * 서비스 표의 한 행(+ 펼친 구성원 줄) — **컴포넌트가 아니라 함수로 부른다**: STable 은 tbody 자식에서 tr 을 찾아 정렬하는데,
 * 컴포넌트 엘리먼트(<ServiceRow>)는 안을 볼 수 없어 모든 열 정렬이 헛돌았다(v3.117 5축 4-1 — 머리에 ↕ 만 붙고 순서가 그대로). 훅을 쓰지 않는다.
 */
function serviceRowOf({ s, d, corpName, showCorp, on, onClick, orphanOf, editLabel, onEdit, peek, onTodo }) {
  const st = s.stat;
  const held = heldOfCorp(d.corps, s.corp);   // 8차 보강 D2: 첫 수집 전 · 꺼진 법인 — 구성원을 모른다
  const { f, b } = faultBackup(s, d);
  const u = usagePairText(st.usage);
  const src = srcLine(st.src);
  const hosts = svcHostsOf(st, held);   // 보류 법인은 VM 을 모아 오지 않았다 — 호스트 0 이 아니라 모름
  const editText = s.unassigned ? '' : editLabel(s.corp);
  const row = (
    <tr className={`svi-row${on ? ' on' : ''}${s.unassigned ? ' un' : ''}`} data-sid={s.id} {...pressable(onClick)} aria-expanded={on} {...(s.unassigned ? { 'data-pin': '' } : {})}>
      <td data-sort={s.unassigned ? '\uffff' : s.name}>
        <span className="svi-name">{s.name}</span>
        <div className="svi-sub">{s.unassigned ? <>어느 규칙에도 안 걸린 구성원 → 정리할 것{showCorp ? ` · ${corpName(s.corp).replace(/^vcenter-/, '')}` : ''}</> : subText(s, corpName, showCorp)}</div>
        {orphanOf?.(s.corp) ? <div className="svi-sub" title="등록 해제된 vCenter — 서비스·규칙·고정만 남아 있습니다">등록 해제된 vCenter</div> : null}
      </td>
      <td data-sort={s.tier ?? 9}>{s.tier ? <span className={`svi-tier t${s.tier}`} title={`등급 ${s.tier}`}>{s.tier}</span> : <span className="svi-dim">—</span>}</td>
      <td data-sort={st.n.total}>{memberCountText(st.n)}
        {!s.unassigned && hosts != null ? <div className="svi-sub">호스트 {hosts.toLocaleString()}</div> : null}
        {held ? <div className="svi-sub" title={`이 법인은 ${heldText(held)}이라 구성원을 모릅니다(0 이 아닙니다)`}>{heldText(held)}</div> : null}
      </td>
      <td data-sort={numOrNull(st.usage?.cpu) ?? ''}><span title={u.title || undefined}>{u.text}</span></td>
      <td data-sort={f.text === '—' ? '' : f.text}><Num x={f} /> · {b.text === '—' ? <Num x={b} /> : <>실패 <Num x={b} /></>}</td>
      <td className="svi-src" data-sort={src}>{s.unassigned || (!src && !st.drift && !st.unchecked) ? <span className="svi-dim">—</span> : <>
        {src}{st.drift ? <>{src ? ' · ' : ''}<span className="svi-red" title="고정과 자동 판정이 다름 — ‘정리할 것’ 에서 고릅니다">드리프트 {st.drift}</span></> : null}
        {st.unchecked ? <>{src || st.drift ? ' · ' : ''}<span className="svi-amber" title="윗 순위 입력(태그 · 폴더 경로 · 물리서버 폴더 · 스캔 대역)을 못 읽어 자동 판정을 확인하지 못한 구성원 — 화면 위 ‘확인할 것’ 에 원인">확인 안 됨 {st.unchecked}</span></> : null}
      </>}</td>
      <td className="svi-act">{editText ? <button type="button" className="svi-rbtn" aria-label={`서비스 ‘${s.name}’ ${editText}`} onClick={(e) => { e.stopPropagation(); onEdit(s); }}>{editText}</button> : null}</td>
    </tr>
  );
  if (!on) return row;
  const ms = peek?.d?.members || [];
  const total = numOrNull(st.n.total) || 0;
  return (
    <>
      {row}
      <tr className="svi-exp">
        <td colSpan={7}>
          <div className="svi-exp-h">
            <b>{s.unassigned ? `(미지정) 구성원 ${total.toLocaleString()}` : `${s.name} 구성원 ${total.toLocaleString()}`}</b>
            <span>VM {(numOrNull(st.n.vm) || 0).toLocaleString()} · 베어메탈 {(numOrNull(st.n.bm) || 0).toLocaleString()}{!s.unassigned && hosts != null ? ` · 영향 호스트 ${hosts.toLocaleString()}` : ''}</span>
            {/* 제안 14: 서비스는 서비스 판의 구성원 탭 · (미지정)은 정리할 것 탭 */}
            <button type="button" className="svi-exp-a" onClick={(e) => { e.stopPropagation(); if (s.unassigned) onTodo(); else onEdit(s, 'members'); }}>전체 보기 →</button>
          </div>
          {peek?.err ? <div className="svi-sub">구성원을 읽지 못했습니다({opErrorText(peek.err)}).</div>
            : !peek?.d ? <div className="svi-sub">구성원을 읽는 중…</div>
              : !ms.length ? <div className="svi-sub">구성원이 없습니다.</div> : (
                <div className="svi-exp-g">
                  {ms.slice(0, PEEK_N).map((m) => (
                    <span key={m.key}><b>{m.name}</b> <span className="svi-dim">{m.kind === 'vm' ? 'VM' : '베어메탈'} · {memberSrcText(m)}</span></span>
                  ))}
                </div>
              )}
        </td>
      </tr>
    </>
  );
}

/** 좁은 화면 카드(시안 A_Narrow) — 누르면 고른 카드에 [구성원 N][편집] 단추. (미지정) 카드는 정리할 것으로. */
function ServiceCard({ s, d, corpName, showCorp, on, onClick, editLabel, onEdit }) {
  const st = s.stat;
  if (s.unassigned) {
    return (
      <div className="svi-card un" data-sid={s.id} {...pressable(onClick)}>
        <div className="svi-card-h"><b>(미지정){showCorp ? ` · ${corpName(s.corp).replace(/^vcenter-/, '')}` : ''}</b><span className="svi-amber" style={{ fontSize: 12 }}>{(numOrNull(st.n.total) || 0).toLocaleString()}대</span></div>
        <div className="svi-sub">어느 규칙에도 안 걸린 구성원 → 정리할 것</div>
      </div>
    );
  }
  const { f, b } = faultBackup(s, d);
  const held = heldOfCorp(d.corps, s.corp);   // 표 행과 같은 판정 — 보류 법인은 호스트 수를 모른다(0 이 아니다 · 반증 2 결함 5)
  const hosts = svcHostsOf(st, held);
  const miss = (numOrNull(st.usage?.unread) || 0) + (numOrNull(st.usage?.stale) || 0);
  const src = srcLine(st.src);
  const editText = editLabel(s.corp);
  return (
    <div className={`svi-card${on ? ' on' : ''}`} data-sid={s.id} {...pressable(onClick)} aria-expanded={on}>
      <div className="svi-card-h"><b>{s.name}</b>{s.tier ? <span className={`svi-tier t${s.tier}`}>등급 {s.tier}</span> : null}</div>
      <div className="svi-sub">{subText(s, corpName, showCorp)}</div>
      <div className="svi-card-m">{[memberCountText(st.n), hosts != null ? `호스트 ${hosts.toLocaleString()}` : '', held ? heldText(held) : '', `CPU ${pctText(st.usage?.cpu)}`, `메모리 ${pctText(st.usage?.mem)}${miss ? '?' : ''}`].filter(Boolean).join(' · ')}</div>
      <div className="svi-sub">장애 <Num x={f} /> · 백업 {b.text === '—' ? <Num x={b} /> : <>실패 <Num x={b} /></>}{src ? ` · ${src}` : ''}{st.drift ? <> · <span className="svi-red">드리프트 {st.drift}</span></> : null}</div>
      {on ? (
        <div className="svi-card-btns">
          <button type="button" onClick={(e) => { e.stopPropagation(); onEdit(s, 'members'); }}>구성원 {(numOrNull(st.n.total) || 0).toLocaleString()}</button>
          <button type="button" aria-label={`서비스 ‘${s.name}’ ${editText}`} onClick={(e) => { e.stopPropagation(); onEdit(s); }}>{editText}</button>
        </div>
      ) : null}
    </div>
  );
}

/** 법인 › 폴더 트리(시안 A_Corp 왼쪽 — 서비스 노드는 없다 · 서비스는 오른쪽 표). 찾는 중에는 맞는 법인 · 서비스를 평평하게. */
function CorpTree({ corps, servicesOf, noCorp, sel, open, onSel, onToggle }) {
  const [tq, setTq] = useState('');   // 트리 찾기(5차 M8) — 법인 이름 · 서비스 이름 · 폴더
  const needle = tq.trim().toLowerCase();
  const isOn = (x) => sel.type === x.type && (x.type === 'all' || (sel.corp === x.corp && (x.type === 'folder' ? sel.path === x.path : x.type === 'svc' ? sel.id === x.id : true)));
  const rows = [];
  const corpN = (c) => servicesOf(c.vcenterId).reduce((a, s) => a + s.stat.n.total, 0) + (c.unassigned?.n?.total || 0);
  const total = corps.reduce((a, c) => a + corpN(c), 0) + (noCorp?.n?.total || 0);
  rows.push({ key: 'all', cls: '', name: '전체 법인', n: total, x: { type: 'all' } });
  for (const c of corps) {
    const short = String(c.name || c.vcenterId).replace(/^vcenter-/, '');
    if (needle) {   // 찾는 중 — 맞는 법인·서비스만 평평하게(폴더 열림 상태와 무관)
      const corpHit = String(c.name || '').toLowerCase().includes(needle);
      const hits = servicesOf(c.vcenterId).filter((s) => `${s.name}\u0000${s.path || ''}`.toLowerCase().includes(needle));
      if (!corpHit && !hits.length) continue;
      rows.push({ key: `c:${c.vcenterId}`, cls: '', name: short, n: corpN(c), x: { type: 'corp', corp: c.vcenterId }, orphan: !!c.orphan });
      for (const s of hits) rows.push({ key: `s:${s.id}`, cls: ' f', name: `${s.name}${s.path ? ` · ${folderText(s.path)}` : ''}`, n: s.stat.n.total, x: { type: 'svc', corp: c.vcenterId, id: s.id } });
      continue;
    }
    const k = `c:${c.vcenterId}`; const op = open.has(k);
    const tree = folderTreeOf(c, servicesOf(c.vcenterId));
    rows.push({ key: k, cls: '', tw: op ? '▾' : '▸', name: short, n: tree.n + (c.unassigned?.n?.total || 0), x: { type: 'corp', corp: c.vcenterId }, toggle: k, orphan: !!c.orphan });
    if (!op) continue;
    const walk = (node, depth) => {
      for (const ch of node.children) {
        const fk = `f:${c.vcenterId}:${ch.path}`; const fo = open.has(fk);
        rows.push({ key: fk, cls: ' f', depth, tw: fo ? '▾' : '▸', name: ch.name, n: ch.n, x: { type: 'folder', corp: c.vcenterId, path: ch.path }, toggle: ch.children.length ? fk : '' });
        if (fo) walk(ch, depth + 1);
      }
    };
    walk(tree, 0);
    if (c.unassigned?.n?.total) rows.push({ key: `u:${c.vcenterId}`, cls: ' f un', name: '(미지정)', n: c.unassigned.n.total, x: { type: 'un', corp: c.vcenterId } });
  }
  if (noCorp?.n?.total && !needle) rows.push({ key: 'nocorp', cls: ' un', name: '(법인 미지정)', n: noCorp.n.total, x: { type: 'un', corp: '' } });
  return (
    <nav className="svi-nav" aria-label="법인 · 폴더 · 서비스">
      <input className="svi-input" type="search" value={tq} onChange={(e) => setTq(e.target.value)} placeholder="법인 · 서비스 찾기" title="법인 이름 · 서비스 이름 · 폴더에서 찾습니다" aria-label="법인 · 서비스 찾기" />
      {needle && rows.length <= 1 ? <div className="svi-tn-empty">맞는 법인 · 서비스가 없습니다.</div> : null}
      {rows.map((r) => (
        <div key={r.key} className={`svi-tn${r.cls}${isOn(r.x) ? ' on' : ''}`} style={r.depth ? { paddingLeft: 24 + r.depth * 16 } : undefined} aria-current={isOn(r.x) ? 'true' : undefined}
          title={r.orphan ? '등록 해제된 vCenter — 서비스·규칙·고정만 남아 있습니다' : r.name}
          {...pressable(() => { if (r.toggle && (isOn(r.x) || !open.has(r.toggle))) onToggle(r.toggle); onSel(r.x); })}>
          <span>{r.tw ? `${r.tw} ` : ''}{r.name}{r.orphan ? <span className="svi-dim"> · 해제</span> : null}</span>
          <span className="n">{(numOrNull(r.n) || 0).toLocaleString()}</span>
        </div>
      ))}
    </nav>
  );
}
