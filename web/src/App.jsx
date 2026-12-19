import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react';
import { usePolling, fetchJson, postJson, getToken, setToken, setUnauthorizedHandler, fetchAuthConfig, fetchMe, broadcastLogout, LOGOUT_BROADCAST_KEY, TOKEN_KEY, setCurrentUser, toolAllowed, can, getCurrentUser } from './api.js';
import { accountKeyOf, noteAccount, tokenChangeAction } from './accountReset.js'; // 전체 점검 129회차 A2 · A4 — 로그아웃 · 계정 전환 때 이전 계정의 창 상태를 비운다
import { SearchBox, Modal, StateBadge, Loading, ErrorBox } from './components/ui.jsx';
import { RemoteConsoleWindow } from './remote/RemoteConsoleWindow.jsx';
import Login from './views/Login.jsx';
import ForceOtpEnroll from './views/ForceOtpEnroll.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
// v2.999 업그레이드 뒤 새로고침 안내(설계 docs/design/upgrade-reload) — 판정 코어 upgradeNotice.js · 알림 · 배지 · 오류 상자가 같은 값을 본다.
import { noteServerVersion, UPGRADE_TITLE } from './upgradeNotice.js';
import { useUpgradeVersions, useSinceNotes, RefreshIcon } from './components/UpgradeNotice.jsx';
import SessionExpiryGuard from './components/SessionExpiryGuard.jsx';
import { createActivityPinger, sendActivity, serverLogout, ACTIVITY_EVENTS } from './sessionActivity.js'; // 2026-10-09 검토 S-05 — 서버 로그아웃·활동 신호
import { createUsageTracker, sendUsage, POLL_MS as USAGE_POLL_MS } from './usageTracker.js'; // v2.913 기능 사용 추적(설정 › 사용자 › 기능 사용 현황)
import GlobalProgress from './components/GlobalProgress.jsx'; // 3초 넘는 대기의 진행상태(v2.501)
import { STable } from './components/STable.jsx';
import TlsApprovePrompt, { tlsOfferKey } from './views/TlsApprovePrompt.jsx'; // v3.112: '연결 안 되는 vCenter' 접속확인이 인증서 거부면 '지문을 등록하시겠습니까?'

// 탭 화면은 지연 로드(코드 스플릿)해 초기 번들/첫 로딩을 줄인다(recharts 등 무거운 의존성 분리).
const Overview = lazy(() => import('./views/Overview.jsx'));
const ExecOverview = lazy(() => import('./views/ExecOverview.jsx')); // v2.670 Overview '경영 보기'
const Hosts = lazy(() => import('./views/Hosts.jsx'));
const Vms = lazy(() => import('./views/Vms.jsx'));
const Datastores = lazy(() => import('./views/Datastores.jsx'));
const Networks = lazy(() => import('./views/Networks.jsx'));
const Alarms = lazy(() => import('./views/Alarms.jsx'));
const Board = lazy(() => import('./views/board/Board.jsx')); // 게시판(v2.722)
const Issues = lazy(() => import('./views/issues/Issues.jsx')); // 이슈 트래커(v2.864)
const Wiki = lazy(() => import('./views/wiki/Wiki.jsx')); // 위키(v2.881)
const NoticePopup = lazy(() => import('./views/board/NoticePopup.jsx')); // 접속 공지 팝업(v2.722)
// IP관리(구 '센터별 IP 관리대장', v2.274 특수 기능에서 승격) — 단독 래퍼(IpamStandalone)는 IpamCore.jsx 가 소유한다.
// v2.613 WEB2613-08: 예전에는 SpecialTools.jsx(허브 모듈 전체, gz 40KB)를 경유해 lazy 했다 — 허브를 열면 IPAM 3화면이,
//   IPAM 을 열면 허브가 함께 내려왔다(v2.282 분리 이후 "헬퍼들과 얽힘" 근거는 낡은 것). 도구 파일을 직접 lazy 한다.
const Ipam = lazy(() => import('./views/tools/IpamCore.jsx').then((m) => ({ default: m.IpamStandalone })));
const VCenters = lazy(() => import('./views/VCenters.jsx'));
const Summary = lazy(() => import('./views/Summary.jsx'));
const Upgrade = lazy(() => import('./views/Upgrade.jsx'));
const Settings = lazy(() => import('./views/Settings.jsx'));
const SpecialTools = lazy(() => import('./views/SpecialTools.jsx'));
const SvcMonitor = lazy(() => import('./views/SvcMonitor.jsx'));
import { movedTabHash, legacyShellHash, LEGACY_SHELL_KEY, hashSegments } from './hooks/hashTab.js';
// v2.915 '서버 › 가상화 플랫폼' 허브(설계 docs/design/virt-platform-menu 시안 A · 컨펌 2026-11-07): vcenters · hosts · vms 세 탭 위에 한 셸 — 탭 id · 해시는 그대로.
import PlatformHub from './views/platform/PlatformHub.jsx';
import { isPlatformTab, PLATFORM_TAB_KEYS, SCOPE_SEARCH_PLACEHOLDER, SCOPE_NOTE, scopeVcOptions, scopeVcPatch, scopeRegionOptions, regionText, normScopeIds, singleScopeId, toggleScopeId, idsInRegion, hubScopeQuery, hubScopePatch, multiPickText, MULTI_PICK_VALUE } from './views/platform/platformText.js';
// v2.725 상단 메뉴 재구성(시안 A '2단 탭') — 대메뉴·하위 메뉴·현재 위치 판정은 views/topMenu.js 하나가 소유한다.
import { visibleMenu, locate, entryOf, hashOf, menuTabOf } from './views/topMenu.js';
import { lockReasonOf } from './views/toolVisibility.js';
// v2.726 좌측 사이드바 — 계정별 메뉴(내 메뉴 > 배포 메뉴 > 기본)의 해석은 views/sidebar/sideMenu.js, 편집 창은 MenuEditor(lazy).
import Sidebar from './views/sidebar/Sidebar.jsx';
import { Icon } from './views/sidebar/sidebarIcons.jsx';
import { resolveMenu, retryDelayMs } from './views/sidebar/sideMenu.js';
import { roleLabel, generatedAtText, SEARCH_PLACEHOLDER, SEARCH_TITLE, cmdkLabel } from './views/headerText.js'; // v2.727 헤더 C안
const Palette = lazy(() => import('./components/Palette.jsx')); // v2.727: 헤더 ⌘K(v2.747 에 version_4 에서 옮김)
const MenuEditor = lazy(() => import('./views/sidebar/MenuEditor.jsx'));
const ReleaseNotes = lazy(() => import('./views/ReleaseNotes.jsx'));
// 통합 관제 콘솔(v2.487) — 헤더의 데이터 소스 배지(LIVE/MOCK)를 누르면 전환되는 별도 화면(#/console/…).
// 기존 탭 화면은 그대로 두고(개발용), 콘솔은 자체 좌측 내비·6화면을 가진다. 실 API 만 사용.
const DvcConsole = lazy(() => import('./console/DvcConsole.jsx'));
const isConsoleHash = () => window.location.hash.replace(/^#\/?/, '').split('/')[0] === 'console';
// v2.747: V4·V5·V6 셸(version_4·5·6)은 지웠다 — 옛 주소(#/v3·#/v4·#/v5·#/v6·#/m)는 hooks/hashTab.js legacyShellHash 가 기본 화면으로 옮긴다.

const TABS = [
  { id: 'overview', label: 'Overview' }, // 랜딩(항상 노출)
  { id: 'summary', label: 'Summary', perm: 'dashboard' },
  { id: 'vcenters', label: 'Platform', perm: 'dashboard' },
  // v2.506: 서버가 `requirePerm('svcmon')` 로 강제하므로 프론트 게이트도 같은 키를 쓴다 —
  // 'dashboard'(전 역할 기본 보유)로 두면 메뉴는 보이는데 API 가 403 이 되는 사고가 난다.
  { id: 'svcmon', label: 'Monitoring', perm: 'svcmon' },
  // 탐색·랭킹은 '특수 기능' 하위로 이동(v2.274, specialToolsList 'explore' 카드).
  { id: 'hosts', label: 'VM호스트', perm: 'inv.hosts' },
  { id: 'vms', label: '가상머신', perm: 'inv.vms' },
  { id: 'datastores', label: '스토리지', perm: 'inv.datastores' },
  { id: 'networks', label: '네트워크', perm: 'inv.networks' },
  // NSX는 '특수 기능' 하위로 이동(specialToolsList의 'nsx' 카드 → 전체 NSX 관리 화면).
  // IP관리는 반대로 특수 기능 카드에서 승격(v2.274) — toolKey 로 도구별 접근(toolsDenied 'ipam') 경계를 그대로 유지.
  { id: 'ipam', label: 'IP관리', perm: 'tools', toolKey: 'ipam' },
  { id: 'alarms', label: '알람', perm: 'inv.alarms' },
  // '특수 기능'은 항목이 많아 탭 자체는 항상 노출한다(권한 없는 도구는 화면 안에서 회색·클릭불가).
  { id: 'tools', label: '특수 기능' },
  // 게시판(v2.722) — 로그인 사용자 전부가 읽는다(글쓰기는 서버가 admin·operator 로 집행). 공지(접속 팝업) 관리도 여기 서브탭이다.
  { id: 'board', label: '게시판' },
  // 이슈 트래커(v2.864) — 로그인 사용자 전부가 읽는다(등록·할당·상태 변경은 서버가 admin·operator 로 집행).
  { id: 'issues', label: '이슈' },
  // 위키(v2.881) — 로그인 사용자 전부가 읽는다(문서 쓰기는 서버가 admin·operator 로 집행 · 범위 계정은 자기 법인 스페이스만).
  { id: 'wiki', label: '위키' },
  // 인사이트는 v2.592 에 '특수 기능' 하위로 이동(specialToolsList 'insights-hub' 카드 · #/tools/insights-hub.
  // ⚠ 'insights' 카드는 다른 화면(운영 인사이트)이다).
  // 옛 주소 #/insights[/<패널>] 는 hooks/hashTab.js movedTabHash 가 새 주소로 바꾼다.
  { id: 'settings', label: '설정', adminOnly: true, ownerOnly: true, perm: 'settings' },
  { id: 'upgrade', label: '업그레이드', adminOnly: true, feature: 'upgradeTab', perm: 'upgrade', noDemoGuest: true },
];

// 기능 권한 보유 여부 — admin 은 항상 전체. permissions 배열이 없으면(구버전/인증 비활성) 통과.
export const hasPerm = (u, key) => !key || !u || u.role === 'admin'
  || !Array.isArray(u.permissions) || u.permissions.includes(key);

// '설정'은 지정한 소유 계정으로 로그인했을 때만 노출/접근(목록은 설정 › 세션 보안에서 변경).
// 판단은 서버가 /auth/me 로 내려주는 isSettingsOwner 불리언을 그대로 쓴다 — 예전에는 미인증
// /auth/config 가 '소유 계정명 목록'을 내려줘 계정 열거 단서가 됐다(v2.207 에서 제거).
// 서버도 requireSettingsOwner 로 강제하므로 이 값은 UX 게이팅 용도다.
const isSettingsOwner = (u) => {
  if (!u) return false;
  if (u.name === 'Anonymous') return true;
  return u.isSettingsOwner === true;
};

import { REGIONS } from './regions.js'; // v2.575 IMP-10 — 단일 소스
import { alarmTotals } from './views/restFallbackText.js'; // v2.629 WEB2629-04 — 상태바 경보 미조회 vCenter
import OverviewModeToggle from './views/OverviewModeToggle.jsx'; // v2.670
import { modeFromHash } from './views/execOverviewText.js';
import { MODE_KEY, normMode, resolveMode } from './views/overviewMode.js';
import { statusCounts } from './views/statusBarText.js'; // v2.675 — 첫 수집 중 상태바는 0 이 아니라 '—'
import { runtimeBanner } from './views/runtimeBannerText.js'; // 2026-10-09 검토 I-06
import { takeSearch, onSearchHandoff } from './hooks/searchHandoff.js'; // v2.909 ⌘K 통합 장비 검색 — 검색어 인계(메모리)
const INV_FILTER_TABS = ['vms', 'hosts', 'datastores', 'vcenters'];   // v2.915: vCenter 탭도 공용 범위 바의 검색 칸을 쓴다(허브 세 탭 공용)
// v2.915 가상화 플랫폼 허브 — 세 탭이 범위(리전 · vCenter · 검색어)를 한 칸으로 공유한다. 탭 고유 조건은 그 탭 칸에 남는다.
//   v3.20.0(바로가기 복수 선택): 허브 칸의 법인은 **목록 vcenterIds**(배열 · 메모리만)로 든다 — 허브 칸에는 vcenterId 를 저장하지 않는다(patchFilter 가 hubScopePatch 로 바꾼다).
//   허브 밖 탭은 지금처럼 탭마다 vcenterId 하나 — 이 목록은 PLATFORM_SCOPE_KEY 칸에만 산다(허브 범위가 다른 탭 · 도구로 새지 않는다).
const PLATFORM_SCOPE_KEY = 'platform';
const SHARED_FILTER_KEYS = ['region', 'vcenterId', 'vcenterIds', 'q'];
const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const readOvMode = () => { try { return normMode(window.localStorage.getItem(MODE_KEY)); } catch { return null; } };
const writeOvMode = (m) => { try { window.localStorage.setItem(MODE_KEY, m); } catch { /* 저장 실패는 기능을 막지 않는다 */ } };

// Per-menu filter (added to the shared filter bar on the matching tab).
const MENU_FILTERS = {
  hosts: { key: 'state', options: [['', '전체 상태'], ['CONNECTED', '정상'], ['MAINTENANCE', '점검'], ['DISCONNECTED', '연결끊김']] },
  vms: { key: 'powerState', options: [['', '전체 전원'], ['POWERED_ON', 'On'], ['POWERED_OFF', 'Off']] },
  datastores: { key: 'type', options: [['', '전체 유형'], ['VMFS', 'VMFS'], ['NFS', 'NFS'], ['vSAN', 'vSAN']] },
  networks: { key: 'type', options: [['', '전체 유형'], ['STANDARD_PORTGROUP', 'Standard'], ['DISTRIBUTED_PORTGROUP', 'Distributed']] },
  alarms: { key: 'severity', options: [['', '전체 심각도'], ['critical', 'Critical'], ['warning', 'Warning'], ['info', 'Info']] },
};
const fmtUptime = (s) => {
  if (s == null) return '—';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}일 ${h}시간`;
  if (h > 0) return `${h}시간 ${m}분`;
  return `${m}분`;
};
// v2.726 사이드바 접힘 상태(브라우저 저장 — 사람마다 다른 선호). 720px 미만은 서랍, 1200px 미만은 저장값이 없으면 레일.
const SB_PREF_KEY = 'ui.sidebar';
const SB_DRAWER_MAX = 720;
const SB_RAIL_MAX = 1200;
const readRailPref = () => { try { const v = localStorage.getItem(SB_PREF_KEY); return v === 'rail' || v === 'open' ? v : null; } catch { return null; } };
const writeRailPref = (v) => { try { localStorage.setItem(SB_PREF_KEY, v); } catch { /* 저장 불가 — 이번 세션에만 적용 */ } };
const LANDING_KEY = 'vmportal.landingTab';
const getLandingTab = () => {
  // v2.681(감사 R2C-05): 저장소 접근이 throw 하는 환경(프라이빗 창·차단)에서도 첫 렌더가 죽지 않게.
  try {
    const saved = localStorage.getItem(LANDING_KEY);
    return TABS.some((t) => t.id === saved) ? saved : 'overview';
  } catch { return 'overview'; }
};

export default function App() {
  // auth bootstrap: 'loading' | 'anon' | user object
  const [user, setUser] = useState('loading');
  const [loginNotice, setLoginNotice] = useState('');
  const [authCfg, setAuthCfg] = useState(null);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    (async () => {
      const cfg = await fetchAuthConfig();
      setAuthCfg(cfg);
      // v2.909: 인증을 끈 단일 사용자 모드에는 계정명이 없다 — ⌘K 최근 항목 키는 'anonymous'(로그인 계정은 /auth/me 의 username).
      if (!cfg.authEnabled) return setUser({ name: 'Anonymous', role: 'admin', serviceHubUrl: cfg.serviceHubUrl || '' }); // v2.613 WEB2613-01: 화면이 /auth/me 를 다시 부르지 않으므로 허브 주소도 여기서
      if (!getToken()) return setUser(null);
      const me = await fetchMe();
      setUser(me || null);
    })().catch(() => setUser(null)); // 부팅 fetch 실패 시 무한 '로딩' 고착 대신 로그인 화면으로
  }, []);

  // 유휴 자동 로그아웃 — 로그인(실세션) 상태에서 설정된 시간(기본 30분) 동안 입력이 없으면 강제 로그아웃.
  useEffect(() => {
    if (!user || user === 'loading' || !getToken()) return undefined;
    if (authCfg && authCfg.idleLogoutEnabled === false) return undefined;
    const mins = Math.max(1, Number(authCfg?.idleLogoutMin) || 30);
    const IDLE_MS = mins * 60 * 1000;
    let t;
    const doLogout = () => { serverLogout(getToken()); setToken(null); broadcastLogout(); setLoginNotice(`${mins}분 동안 활동이 없어 자동 로그아웃되었습니다. 다시 로그인하세요.`); setUser(null); };
    const reset = () => { clearTimeout(t); t = setTimeout(doLogout, IDLE_MS); };
    const events = ACTIVITY_EVENTS; // 서버 활동 신호(아래)와 같은 사건
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => { clearTimeout(t); events.forEach((e) => window.removeEventListener(e, reset)); };
  }, [user, authCfg]);

  // 서버측 유휴 만료의 기준(S-05) — 자동 폴링은 활동이 아니므로 키보드·마우스 활동을 최대 1분에 한 번 서버에 알린다.
  //   유휴 로그아웃 설정과 무관하게 보낸다(서버 설정이 화면을 연 뒤 켜질 수 있다). 화면을 연 것(로그인·새로고침)도 활동이다.
  useEffect(() => {
    if (!user || user === 'loading' || !getToken()) return undefined;
    if (authCfg && authCfg.authEnabled === false) return undefined;
    const pinger = createActivityPinger({ send: () => sendActivity(getToken()) });
    pinger.ping(true);
    const on = () => { pinger.ping(); };
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, on, { passive: true }));
    return () => { ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, on)); };
  }, [user, authCfg]);

  // v2.913 기능 사용 추적 — 설정 소유자가 켰을 때만(/auth/me usageTrack · 데모 계정은 서버가 false 로 준다). 주소를 1초마다 읽어 화면 키를 정하고
  //   보고 있는 동안(창 보임 + 마지막 입력 뒤 idleMin 분 이내) 30초마다 머문 시간을 보낸다. 판정 · 전송은 usageTracker.js 하나.
  //   켜고 끈 것은 다시 로그인(또는 새로고침)해야 이 화면에 반영된다 — 그 사이 신호는 서버가 버린다(설정이 진실의 원천).
  useEffect(() => {
    if (!user || user === 'loading' || !user.usageTrack?.enabled) return undefined;
    const idleMs = Math.max(1, Number(user.usageTrack.idleMin) || 5) * 60_000;
    const tracker = createUsageTracker({ send: (body, opts) => sendUsage(getToken(), body, opts), idleMs, isVisible: () => document.visibilityState === 'visible' });
    const timer = setInterval(() => tracker.tick(), USAGE_POLL_MS);
    const onInput = () => tracker.input();
    const onVis = () => { if (document.visibilityState !== 'visible') tracker.hidden(); else tracker.input(); };
    const onLeave = () => tracker.hidden();
    ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onLeave);
    return () => {
      clearInterval(timer); tracker.stop();
      ACTIVITY_EVENTS.forEach((e) => window.removeEventListener(e, onInput));
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onLeave);
    };
  }, [user]);

  // 로그아웃(S-05): 서버에 이 세션의 폐기를 먼저 알린다(복사해 둔 토큰도 무효가 된다). 실패해도 화면 로그아웃은 그대로 진행한다.
  const logout = () => { serverLogout(getToken()); setToken(null); broadcastLogout(); setUser(null); };

  // 전체 점검 129회차 A2: 로그아웃 · 계정 전환이면 이전 계정이 이 창에 남긴 것(원격 콘솔 세션 — 대상 서버 비밀번호를 든다)을 비운다.
  //   모듈 변수는 Portal 이 언마운트돼도 남는다 — 같은 창에서 다음 사람이 로그인하면 이전 사람의 콘솔 탭 · 비밀번호(Dup)가 그대로였다.
  useEffect(() => { if (user !== 'loading') noteAccount(accountKeyOf(user)); }, [user]);

  // 크로스탭 로그아웃 — 한 탭에서 로그아웃하면 다른 탭도 즉시 세션 종료(sessionStorage 토큰
  // 탭 포함). 이전에는 리스너가 없어 복제 탭이 무기한 인증 상태로 남았다.
  const userRef = useRef(user);
  userRef.current = user;
  useEffect(() => {
    let seq = 0;
    const onStorage = (e) => {
      // 다른 탭의 로그아웃 — 이 탭이 따로 들고 있던 토큰(sessionStorage)도 서버에서 폐기한다(같은 토큰이면 이미 폐기돼 401 — 무해).
      if (e.key === LOGOUT_BROADCAST_KEY) { serverLogout(getToken()); setToken(null); setUser(null); seq += 1; return; }
      // 전체 점검 129회차 A4: 다른 탭이 토큰을 바꿨다(로그인 · 연장). 이 탭은 저장소 토큰을 그때그때 읽으므로 요청은 이미 새 토큰으로 나간다 —
      //   새 토큰의 주인이 지금 화면의 계정과 다르면 화면(이름 · 역할 · 메뉴 · 버튼 게이팅)을 그 계정으로 바꾼다(Portal 은 key 로 새로 마운트).
      //   예전에는 로그아웃 방송 없이 계정이 바뀌면(세션 만료 401 뒤 다른 계정 로그인 · ‘이 탭만’ 로그인 탭 옆에서 유지 로그인) 이전 계정 화면이
      //   새 계정의 토큰으로 계속 돌았다. 못 읽었거나 같은 계정이면 그대로 둔다(무효 토큰이면 다음 요청의 401 이 로그아웃시킨다).
      if (e.key === TOKEN_KEY && e.newValue && e.newValue !== e.oldValue) {
        const cur = userRef.current;
        if (!cur || cur === 'loading' || !getToken()) return;
        const my = ++seq;
        fetchMe().then((me) => {
          if (my !== seq || tokenChangeAction(userRef.current, me) !== 'switch') return;   // 그사이 또 바뀌었으면 마지막 것만
          noteAccount(accountKeyOf(me));
          setLoginNotice(''); setUser(me);
        }).catch(() => { /* 못 읽음 — 판정하지 않는다 */ });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => { seq += 1; window.removeEventListener('storage', onStorage); };
  }, []);

  // 전역 권한 접근자(api.can/toolAllowed)에 현재 사용자를 반영 — 버튼/도구 게이팅이 참조한다.
  setCurrentUser(user === 'loading' ? null : user);

  if (user === 'loading') {
    // v2.498: 공용 Loading 을 쓴다 — 부팅 조회(auth/config·auth/me)가 반열림 연결에서 고착되는
    // 것이 사용자 신고('불러오는 중 3분 이상')의 재현 가능한 경로였다. 이제 타임아웃으로 최대
    // ~60초 뒤 로그인 화면으로 내려가고, 그 사이 경과 초·대기 중인 요청이 표시되며 토큰이 있는
    // 세션이면 hang 기록에도 남는다(토큰이 없으면 보고하지 않는다).
    return <div className="login-screen"><Loading label="포탈 시작" /></div>;
  }
  // 로그인은 setUser **전에** 계정을 알린다(다른 탭 전환 경로와 같다). 아래 [user] 효과에 맡기면 Portal 과 그 안의 화면(VM 분석 등)이 같은 커밋에
  //   마운트돼 자식 효과가 먼저 구독 · 요청한 뒤에 비우기가 돌아, 새 계정의 첫 구독이 지워진 칸에 묶인 채 남았다(dbg3221). 효과는 같은 열쇠라 비우지 않는다.
  if (!user) return <Login onSuccess={(u) => { noteAccount(accountKeyOf(u)); setLoginNotice(''); setUser(u); }} notice={loginNotice} setup={authCfg} />;
  // 고권한 계정이 OTP 미등록 상태로 로그인 → 등록을 마칠 때까지 이 화면에 고정(서버도 API 차단).
  if (user.mustEnrollOtp) {
    return <ForceOtpEnroll user={user} onExit={(completed) => {
      logout();
      setLoginNotice(completed ? 'OTP 등록이 완료되었습니다. 인증 앱의 6자리 코드로 로그인하세요.' : '');
    }} />;
  }
  return (
    <ErrorBoundary upgradeClassName="login-screen" fallback={
      <div className="login-screen"><div className="error-box">
        <div style={{ fontWeight: 700, marginBottom: 8 }}>화면을 표시하는 중 오류가 발생했습니다.</div>
        <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} onClick={() => window.location.reload()}>새로고침</button>
      </div></div>
    }>
      <Portal key={accountKeyOf(user) || 'anon'} user={user} onLogout={logout} />
      {/* 접속 공지 팝업(v2.722) — 로그인 뒤에만(무인증 면을 늘리지 않는다). 기본 화면·콘솔 모두 위에 뜬다. */}
      <Suspense fallback={null}><NoticePopup username={user.username || ''} /></Suspense>
      {/* 세션 수명 만료 경고·연장(v2.428) — 유휴 로그아웃과는 별개 축이다.
          만료되면 서버가 이미 401 을 주지만, 화면을 그대로 두면 '멈춘 화면'을 보게 되므로
          여기서도 로그아웃시켜 사유를 안내한다. */}
      <SessionExpiryGuard cfg={authCfg} onExpire={() => {
        setToken(null); broadcastLogout();
        setLoginNotice('접속 시간이 만료되어 자동 로그아웃되었습니다. 다시 로그인하세요.');
        setUser(null);
      }} />
      {/* v2.501(사용자 요구): 3초 넘게 기다리는 요청이 있으면 **무슨 작업인지**를 한 곳에서 보인다.
          화면 첫 로딩(<Loading/>)뿐 아니라 저장·연결 테스트·엑셀 생성 같은 버튼 동작도 덮는다. */}
      <GlobalProgress />
    </ErrorBoundary>
  );
}

function Portal({ user, onLogout }) {
  const isOwner = isSettingsOwner(user);
  const isAllowed = (id) => {
    const t = TABS.find((x) => x.id === id);
    return Boolean(t && (!t.adminOnly || user.role === 'admin') && (!t.ownerOnly || isOwner) && !(t.noDemoGuest && user.demoGuest) && hasPerm(user, t.perm)
      && (!t.toolKey || toolAllowed(t.toolKey))); // 특수 기능에서 승격한 탭은 도구별 접근(toolsDenied)도 유지
  };
  // 특수 기능으로 옮긴 옛 탭 주소(#/insights …)를 새 주소로 바꾼다 — 기록을 남기지 않고 교체(뒤로가기 루프 방지).
  const migrateMovedHash = () => {
    const to = legacyShellHash(window.location.hash) || movedTabHash(window.location.hash);
    if (to) window.history.replaceState(null, '', to);
    return Boolean(to);
  };
  const tabFromHash = () => {
    // 첫 세그먼트만 탭으로 사용(예: #/tools/esxitemp → tools). 나머지는 각 뷰가 처리.
    const h = window.location.hash.replace(/^#\/?/, '').split('/')[0];
    return isAllowed(h) ? h : null;
  };

  // Initial view: the tab in the URL hash (so a refresh stays put), else the
  // user's saved landing-page preference.
  // v2.670 Overview 보기 모드(경영 ↔ 엔지니어): ① #/overview/exec|eng(그 탭에만, 저장 안 함) → ② 저장값 → ③ 역할 기본값(views/overviewMode.js).
  const [ovModeStored, setOvModeStored] = useState(readOvMode);
  const [ovModeHash, setOvModeHash] = useState(() => modeFromHash(window.location.hash));
  useEffect(() => {
    const on = () => setOvModeHash(modeFromHash(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const [tab, setTabState] = useState(() => { migrateMovedHash(); return tabFromHash() || getLandingTab(); });
  const [landingTab, setLandingTab] = useState(getLandingTab);
  // Filters are kept PER TAB so a filter set on one menu never carries over to
  // (or shows on) another menu. Each tab has its own { region, vcenterId, q }.
  const [tabFilters, setTabFilters] = useState({}); // { [tabId]: { region, vcenterId, q } }
  const [menuFilter, setMenuFilter] = useState({}); // { [tabId]: value }
  // v2.915 허브 교차 링크 — 호스트 표의 VM 수 → VM 탭을 그 호스트로(서버 /vms?host) · VM 표의 호스트 → 호스트 탭을 그 이름으로(화면 거르기).
  // v3.19.0: 허브 바로가기 찾기 글자 — 메모리만(저장하지 않는다) · 범위 바의 공용 검색 q 와 별개. 칩(PlatformHub)과 vCenter 카드(VCenters)를 좁힌다.
  const [chipQuery, setChipQuery] = useState('');
  const [vmHost, setVmHost] = useState('');
  const [hostFocusName, setHostFocusName] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [showVcDown, setShowVcDown] = useState(false); // 헤더 상태 칩의 '(N 불가)' 클릭 → 연결 안 되는 vCenter 목록 모달(v2.300)
  // 통합 관제 콘솔 표시 여부(v2.487) — 해시 첫 세그먼트 'console' 로 판단해 새로고침해도 콘솔에 머문다.
  const [consoleOn, setConsoleOn] = useState(isConsoleHash);
  const [paletteOn, setPaletteOn] = useState(false); // v2.727 헤더 ⌘K(사용자 선택 C안)
  // v2.727: ⌘K / Ctrl+K 는 기본 셸에서만 — 관제 콘솔에서는 걸지 않는다. 의존성에 콘솔 플래그를 둬 전환 때 떼고 붙인다.
  useEffect(() => {
    if (consoleOn) return undefined;
    const onKey = (e) => { if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); setPaletteOn((v) => !v); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [consoleOn]);

  // v2.915: vCenter · 호스트 · VM 탭은 범위(리전 · vCenter · 검색어)를 한 칸(PLATFORM_SCOPE_KEY)으로 공유한다(사용자 요청 '공용 바').
  //   탭 고유 조건(메모 포함 · IPMS · 상태 · 전원 · 호스트)은 그 탭 칸에 남고, 그 밖의 탭은 예전처럼 탭마다 따로다.
  const scopeKeyOf = (t) => (isPlatformTab(t) ? PLATFORM_SCOPE_KEY : t);
  const cur = { ...(tabFilters[tab] || {}), ...pickKeys(tabFilters[scopeKeyOf(tab)] || {}, SHARED_FILTER_KEYS) };
  const region = cur.region || '';
  // v3.20.0: 고른 법인 목록 — 허브 탭은 칸의 vcenterIds, 그 밖 탭은 자기 vcenterId 하나(0 · 1곳 목록). vcenterId 는 정확히 1곳일 때만 그 id(범위 바 선택 칸 · 옛 값을 읽는 곳).
  const vcenterIds = isPlatformTab(tab) ? normScopeIds(cur.vcenterIds) : normScopeIds(cur.vcenterId ? [cur.vcenterId] : []);
  const vcenterId = isPlatformTab(tab) ? singleScopeId(vcenterIds) : (cur.vcenterId || '');
  const vcenterIdsKey = JSON.stringify(vcenterIds);   // 메모 의존성 — 배열 그대로 싣는다(쉼표로 잇고 다시 나누면 쉼표가 든 id 가 둘로 갈린다)
  const q = cur.q || '';
  const qNotes = !!cur.qNotes; // 메모 포함 검색 (기본 꺼짐)
  const qIpms = !!cur.qIpms;   // IPMS(IP 스캔) 자료 포함 — IP 검색 시 해당 대역 스캔 IP도 표시
  const patchFilter = (patch, t = tab) => setTabFilters((m) => {
    const sk = scopeKeyOf(t);
    // v3.20.0: 허브 칸에는 목록만 — 옛 단일 patch({ vcenterId })는 한 곳 목록으로(카드 · VM 표 · 선택 칸 · ⌘K 인계 · 필터 초기화가 그대로 산다).
    const shared = sk === PLATFORM_SCOPE_KEY ? hubScopePatch(pickKeys(patch, SHARED_FILTER_KEYS)) : pickKeys(patch, SHARED_FILTER_KEYS);
    const own = Object.fromEntries(Object.entries(patch).filter(([k]) => !SHARED_FILTER_KEYS.includes(k)));
    const n = { ...m };
    if (Object.keys(shared).length) n[sk] = { ...(n[sk] || {}), ...shared };
    if (Object.keys(own).length) n[t] = { ...(n[t] || {}), ...own };
    return n;
  });
  // v3.20.0: 허브 탭은 리전을 바꾸면 그 리전 밖 선택만 푼다(scopeVcPatch 와 같은 규칙 — idsInRegion). 그 밖 탭은 지금처럼 vCenter 를 비운다.
  const setRegion = (v) => patchFilter(isPlatformTab(tab) ? { region: v, vcenterIds: idsInRegion(vcenterIds, vcenters, v) } : { region: v, vcenterId: '' });
  const setQ = (v) => patchFilter({ q: v });
  const setQNotes = (v) => patchFilter({ qNotes: v });
  const setQIpms = (v) => patchFilter({ qIpms: v });
  // v2.909 헤더 ⌘K 통합 장비 검색 — 가상머신 · VM호스트 · 스토리지(데이터스토어) 탭은 상단 필터바의 검색이 그 화면의 검색 칸이다.
  //   팔레트가 남긴 검색어(장비 이름 · ‘모두 보기’ 검색어)를 그 탭의 필터로 넣는다 — 팔레트가 범위 안 전 vCenter 에서 센 결과이므로
  //   리전 · vCenter 선택은 비운다(남겨 두면 '모두 보기' 가 일부만 보인다). 인계는 메모리다(hooks/searchHandoff.js — URL 에 싣지 않는다).
  useEffect(() => {
    // v2.928(A5): 새 탭으로 열렸으면 main.jsx 가 이미 남겨 둔 것이 있다 — 마운트 때 한 번 꺼낸다(구독은 이후 것만 받는다).
    for (const t of INV_FILTER_TABS) { const s = takeSearch(t); if (s) patchFilter({ q: s, region: '', vcenterId: '' }, t); }
    return onSearchHandoff((t) => {
      if (!INV_FILTER_TABS.includes(t)) return;
      const s = takeSearch(t);
      if (s) patchFilter({ q: s, region: '', vcenterId: '' }, t);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the URL hash in sync with the active tab, and follow back/forward.
  const setTab = (id) => { setTabState(id); window.location.hash = `#/${id}`; setHashNow(`#/${id}`); };   // v2.994: 허브 '마지막 본 탭' 기억은 없앴다(메뉴 항목마다 자기 탭)
  // Platform 탭 재클릭 신호 — vCenter 상세로 드릴다운한 상태에서 상단메뉴 Platform을 다시
  // 누르면 전체 vCenter 목록으로 복귀한다(드릴다운은 VCenters 내부 상태라 탭 클릭만으론 못 되돌림).
  const [platformResetSeq, setPlatformResetSeq] = useState(0);
  // v2.725 상단 메뉴 — 지금 주소(도구 키까지 봐야 어느 메뉴인지 안다) · 대메뉴마다 마지막으로 본 하위 메뉴(이번 세션만).
  const [hashNow, setHashNow] = useState(() => window.location.hash);
  const [menuLast, setMenuLast] = useState({});
  // 도구 잠금 판정에 카탈로그(adminOnly·perm)가 필요하다 — 첫 화면 번들을 키우지 않게 나중에 불러온다.
  //   불러오기 전에는 도구별 접근(toolsDenied)만 본다(관리자 전용 표시 관례는 불러온 뒤 반영).
  const [toolCatalog, setToolCatalog] = useState(null);
  useEffect(() => {
    let alive = true;
    import('./views/specialToolsList.js').then((m) => { if (alive) setToolCatalog(m.TOOLS || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  // v2.726 좌측 사이드바 — 계정별 메뉴(서버 저장) · 접힘/서랍 · 편집 창. 못 읽으면 포탈 기본 메뉴로 그린다(메뉴가 비는 일은 없다).
  // v2.727(감사 A-01): 조회 상태를 'loading'|'ok'|'error' 로 들고, 실패하면 5초→15초→60초(상한) 지수 백오프로 다시 시도한다(성공하면
  //   멈춘다). 실패 상태는 '포탈 기본 메뉴' 가 아니라 `source:'unknown'` 이고 편집 창이 저장을 잠근다 — 재시작 직후 1~2초 창에서 기본
  //   메뉴 + 편집을 저장해 저장돼 있던 내 메뉴를 덮어쓰던 경로(v2.618 WEB-2 계열). 직전에 읽은 값이 있으면 그것을 유지한다.
  const [menuData, setMenuData] = useState(null);
  const [menuState, setMenuState] = useState('loading');
  const [menuRev, setMenuRev] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer = null;
    let fails = 0;
    const load = async () => {
      try {
        const r = await fetchJson('/user-menu', {}, undefined, { retries: 0 });
        if (!alive) return;
        if (!(r && r.ok)) throw new Error(r?.reason || 'bad-response');
        setMenuData(r);
        setMenuState('ok');
      } catch {
        if (!alive) return;
        setMenuState('error');
        timer = setTimeout(load, retryDelayMs(fails));
        fails += 1;
      }
    };
    setMenuState((s) => (s === 'ok' ? s : 'loading'));
    load();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [menuRev]);
  const retryMenu = () => setMenuRev((n) => n + 1);
  const [railPref, setRailPref] = useState(readRailPref);
  const [vw, setVw] = useState(() => window.innerWidth);
  useEffect(() => { const on = () => setVw(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [showMenuEdit, setShowMenuEdit] = useState(false);
  const sbMode = vw < SB_DRAWER_MAX ? 'drawer' : ((railPref ? railPref === 'rail' : vw < SB_RAIL_MAX) ? 'rail' : 'full');
  useEffect(() => { if (sbMode !== 'drawer') setDrawerOpen(false); }, [sbMode]);
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    // v2.727(E-06): 서랍이 열린 동안 본문 스크롤을 잠근다(닫히거나 언마운트되면 복원). 첫 항목 포커스는 Sidebar 가 한다.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; };
  }, [drawerOpen]);
  const toggleRail = () => { const next = sbMode === 'rail' ? 'open' : 'rail'; setRailPref(next); writeRailPref(next); };
  // 헤더·상태바의 실제 높이 → 사이드바 sticky 위치·높이(CSS 변수). 좁은 폭에서 헤더가 두 줄이 되면 값이 바뀐다(숫자를 박지 않는다).
  const topbarRef = useRef(null);
  const statusRef = useRef(null);
  const [shellH, setShellH] = useState({ top: 56, bottom: 34 });
  useEffect(() => {
    const calc = () => setShellH({
      top: Math.round(topbarRef.current?.getBoundingClientRect().height || 56),
      bottom: Math.round(statusRef.current?.getBoundingClientRect().height || 34),
    });
    calc();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(calc) : null;
    if (ro) { if (topbarRef.current) ro.observe(topbarRef.current); if (statusRef.current) ro.observe(statusRef.current); }
    window.addEventListener('resize', calc);
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', calc); };
  }, [consoleOn]);
  useEffect(() => {
    // ⚠ 이 가드에 콘솔 판정이 빠지면 진입 직후 해시가 `#/<tab>` 으로 덮여 콘솔이 즉시 튕긴다.
    if (!tabFromHash() && !isConsoleHash()) window.history.replaceState(null, '', `#/${tab}`);
    // v2.747: 지운 V5·V6 셸의 플래그가 브라우저에 남아 있으면 지운다(읽는 코드는 없다 — 남길 이유가 없다).
    try { window.localStorage.removeItem(LEGACY_SHELL_KEY); } catch { /* 저장소 차단 — 무시 */ }
    const onHash = () => {
      if (isConsoleHash()) { setConsoleOn(true); return; }  // 콘솔 내부 페이지 전환은 콘솔이 처리
      setConsoleOn(false);
      migrateMovedHash();                                    // 옛 셸 주소(#/v4 …)·옮긴 탭 주소를 새 주소로
      setHashNow(window.location.hash);
      const t = tabFromHash(); if (t) setTabState(t);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 콘솔 진입/복귀 — 복귀 시 목적지 해시(콘솔 내비의 '개발 포탈 ↗' 항목)가 있으면 그 탭으로, 없으면 직전 탭으로.
  const openConsole = () => { setConsoleOn(true); window.location.hash = '#/console'; };
  const exitConsole = (hash) => { setConsoleOn(false); window.location.hash = hash || `#/${tab}`; };

  const saveLanding = (id) => { setLandingTab(id); try { localStorage.setItem(LANDING_KEY, id); } catch { /* 저장 불가 — 이번 세션에만 적용 */ } };

  const { data: health, error: healthError } = usePolling('/health', {}, 20_000);
  // 업그레이드 중 판정(v2.458): 새 버전이 가용(updateAvailable)인 상태에서 서버가 응답을 멈추면
  // (업그레이드 적용 → 재시작으로 포탈이 잠시 멈춘다) 헤더 배지를 빨간 점멸 'Upgrading…'로 바꾼다.
  // health 폴링은 실패해도 직전 값을 유지하므로(usePolling) health.updateAvailable 은 마지막 정상
  // 응답값이 남아 있고, healthError 는 현재 불응답을 뜻한다. 서버가 새 버전으로 돌아오면 에러가
  // 풀려 자동 해제되고, 버전 변경이 감지되면 아래 '업그레이드 완료' 토스트가 뜬다.
  const upgrading = Boolean(health?.updateAvailable) && Boolean(healthError);
  const { data: vcenters } = usePolling('/vcenters', {}, 60_000);

  // Notify when the running version changes (an upgrade was applied + restarted).
  // v2.999(사용자 요청 2026-11-13 · 설계 docs/design/upgrade-reload ②): 판정은 upgradeNotice.js 하나 — 이 창의 판(빌드 값 · 없으면 처음 본 판) ≠ 서버 판.
  //   알림은 8초 뒤 저절로 사라지지 않고 닫을 때까지 남는다(자리를 비운 사이 업그레이드되면 오류가 날 때까지 몰랐다). 닫으면 그 서버 판에 대해서만 닫히고,
  //   버전 배지 옆 '새로고침 필요' 는 판이 다른 동안 계속 남는다.
  useEffect(() => { noteServerVersion(health?.version); }, [health?.version]);
  const upv = useUpgradeVersions();
  const [upDismissedFor, setUpDismissedFor] = useState(null);
  const upNotes = useSinceNotes(upv.stale ? upv.loaded : null, upv.stale ? upv.server : null);
  const upLines = upNotes ? upNotes.notes.reduce((n, g) => n + g.lines.length, 0) : 0;
  // 안내 상자(오류 경계)가 떠 있으면 알림은 숨긴다 — 같은 말이고 1440 에서 상자 모서리를 덮었다(Chromium 판독). 배지는 남는다.
  const showUpToast = upv.stale && !upv.noticeOpen && upDismissedFor !== upv.server;

  // Easter egg: click the logo 30 times.
  const [eggClicks, setEggClicks] = useState(0);
  const [egg, setEgg] = useState(false);
  const bumpEgg = () => setEggClicks((n) => { const m = n + 1; if (m >= 30) { setEgg(true); return 0; } return m; });

  // Hide admin-only tabs from other roles, and feature-gated tabs (e.g. 업그레이드)
  // unless the server enables them.
  const visibleTabs = TABS.filter((t) => {
    if (t.adminOnly && user.role !== 'admin') return false;
    if (t.ownerOnly && !isOwner) return false; // '설정'은 소유 계정만(설정 › 세션 보안에서 지정)
    if (t.noDemoGuest && user.demoGuest) return false; // v2.716: 데모 계정(mock)은 업그레이드 화면을 쓰지 않는다(서버도 막는다)
    if (t.feature && !health?.features?.[t.feature]) return false;
    if (!hasPerm(user, t.perm)) return false;   // 기능 권한 매트릭스로 탭 노출 제어
    if (t.toolKey && !toolAllowed(t.toolKey)) return false; // 승격 탭의 도구별 접근(toolsDenied) 보존
    return true;
  });

  // v2.725 상단 메뉴(대메뉴 + 하위 메뉴 줄). 탭 노출은 위 visibleTabs, 도구 노출은 특수 기능 카드와 같은
  //   잠금 판정(toolVisibility.lockReasonOf)을 쓴다 — 여기서 권한 규칙을 다시 쓰지 않는다.
  const visibleTabIds = new Set(visibleTabs.map((t) => t.id));
  const menuToolOk = (k) => {
    if (!toolCatalog) return toolAllowed(k);
    const meta = toolCatalog.find((x) => x.k === k);
    return !!meta && !lockReasonOf(meta, { isAdmin: user.role === 'admin', toolsAllowed: getCurrentUser()?.toolsAllowed ?? null, can, toolAllowed });
  };
  // v2.726: 메뉴 원천은 계정별 저장 메뉴(내 메뉴 > 배포 메뉴 > 포탈 기본) — 해석은 sideMenu.resolveMenu 하나.
  const resolvedMenu = useMemo(() => resolveMenu({
    mine: menuData?.mine || null, distributed: menuData?.distributed?.menu || null, catalog: toolCatalog, overrides: menuData?.overrides || null,
    failed: menuState === 'error',
  }), [menuData, toolCatalog, menuState]);
  const menu = visibleMenu({ tabOk: (id) => visibleTabIds.has(id), toolOk: menuToolOk }, resolvedMenu.groups);
  const here = locate(tab, hashNow, resolvedMenu.groups);
  // 특수 기능 카드·옛 주소로 들어와도 '그 대메뉴에서 마지막으로 본 하위 메뉴' 를 기억한다(대메뉴를 다시 누르면 그리로 간다).
  useEffect(() => {
    if (!here.group || !here.child) return;
    setMenuLast((m) => (m[here.group] === here.child ? m : { ...m, [here.group]: here.child }));
  }, [here.group, here.child]);
  // 메뉴 항목으로 이동 — 탭은 기존 setTab, 도구는 특수 기능 카드와 같은 주소(#/tools/<k>)와 사용 횟수 기록.
  const goMenu = (g, c) => {
    const item = c || g;
    if (!item) return;
    if (c) setMenuLast((m) => ({ ...m, [g.id]: c.id }));
    if (item.tool) {
      postJson('/tool-usage', { k: item.tool }).catch(() => {});
      const h = hashOf(item);
      setTabState('tools'); setHashNow(h);
      if (window.location.hash !== h) window.location.hash = h;
      return;
    }
    // v2.994(설계 docs/design/server-menu-rename): 탭 여러 개를 맡는 항목도 '마지막으로 본 탭' 이 아니라 그 항목의 처음 허용 탭(visibleMenu 의 entryTab)으로 —
    //   Virtual Machine → vCenter 카드 탭(v3.19.0 — dashboard 권한이 없으면 VM 탭) · Hypervisor → 호스트 탭. vCenter 탭으로 가면 드릴다운을 닫는 재클릭 신호는 그대로다.
    const dest = menuTabOf(item);
    if (!dest) return;
    if (dest === 'vcenters') setPlatformResetSeq((n) => n + 1);
    setTab(dest);
  };

  // 현재 탭이 권한/필터로 더 이상 접근 불가하면 안전한 탭(overview)으로 되돌린다.
  useEffect(() => {
    if (tab !== 'overview' && !isAllowed(tab)) setTab('overview');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, user]);

  // v3.20.0: 범위 쿼리 조각은 platformText.hubScopeQuery 하나(1곳 vcenterId · 2곳 이상 vcenterIds · 0곳이면 region) — Hosts · HostsCorp · Vms(목록 · 법인별 · 조치 필요) · /platform/summary 가 이 값을 그대로 싣는다.
  //   의존성에 목록 키(vcenterIdsKey — JSON)를 둬 목록이 바뀌면 새 객체 → usePolling · fetchJson 쪽 키(JSON)가 바뀌어 새로 부르고 옛 응답은 버린다.
  const filters = useMemo(() => {
    const f = { ...hubScopeQuery({ vcenterIds: JSON.parse(vcenterIdsKey), region }) };
    if (q) { f.q = q; if (qNotes) f.notes = '1'; if (qIpms) f.qIpms = '1'; }
    const mf = MENU_FILTERS[tab];
    if (mf && menuFilter[tab]) f[mf.key] = menuFilter[tab];
    if (tab === 'vms' && vmHost) f.host = vmHost;   // v2.915 호스트 표에서 넘어온 '그 호스트의 VM'
    return f;
  }, [vcenterIdsKey, region, q, qNotes, qIpms, tab, menuFilter, vmHost]);

  // Scope (region/vCenter) without the free-text query, used by Summary.
  const scope = useMemo(() => hubScopeQuery({ vcenterIds: JSON.parse(vcenterIdsKey), region }), [vcenterIdsKey, region]);


  // 상단 필터바(리전·vCenter·이름 검색)를 쓰지 않는 탭 — 화면이 자체 필터를 갖거나 필터 대상이
  // 아닌 경우. 성능점검(svcmon)은 트리 검색·상태 칩·Test name 검색을 자체로 갖고 상단 필터값을
  // 받지도 않아(<SvcMonitor /> 는 filters 미전달) 상단 검색이 눌러도 아무 일이 없는 죽은 UI 였다.
  // IP관리(ipam)는 화면 안에 자체 vCenter 범위 선택자가 있어 상단 필터바를 쓰지 않는다.
  // v2.915: vCenter 탭도 공용 범위 바를 쓴다(허브 세 탭 공용 — 카드를 범위로 거른다). 다만 vCenter 상세 · 개체 보기(#/vcenters/<id>…)로 내려가면
  //   허브(엔티티 탭 · 바로가기)와 범위 바는 그리지 않는다 — 그 자리는 브레드크럼이다(시안 ⑤).
  const noFilterTabs = ['overview', 'summary', 'upgrade', 'tools', 'settings', 'svcmon', 'ipam', 'board', 'issues', 'wiki'];
  const vcDrill = tab === 'vcenters' && hashSegments(hashNow).length >= 2;
  const showFilters = !noFilterTabs.includes(tab) && !vcDrill;
  const platformOn = isPlatformTab(tab) && !vcDrill;
  // 허브 탭 배지 · 바로가기 칩 숫자 — 한 응답(30초). 허브 밖 탭에서는 묻지 않는다.
  const { data: platformSummary } = usePolling(isPlatformTab(tab) ? '/platform/summary' : null, scope, 30_000);

  // Drill into a site → set the HOSTS tab's own vCenter filter, then go there.
  //   v2.915: 세 탭이 범위를 공유하므로 '호스트 탭의 vCenter 필터' = 허브 범위다. VM 탭으로도 같은 식(goVms).
  const selectSite = (id) => {
    patchFilter({ vcenterId: id, region: '' }, 'hosts');
    setHostFocusName('');
    setTab('hosts');
  };
  const goVms = (id, host = '') => {
    if (id) patchFilter({ vcenterId: id, region: '' }, 'vms');
    setVmHost(host || '');
    setTab('vms');
  };
  const goHostsByName = (name) => { setHostFocusName(name || ''); setTab('hosts'); };

  // 필터바·본문·오버레이.
  // 2026-10-09 검토 I-06: 서버 Node 런타임 불일치 — 장비 수집 실패를 장비 장애로 오판하기 전에 원인을 먼저 말한다(세 셸 공통).
  const rtBanner = runtimeBanner(health);
  const rtBannerEl = rtBanner && (
    <div className="banner" role="alert" style={{ borderColor: rtBanner.tone === 'bad' ? 'var(--red)' : 'var(--amber)', whiteSpace: 'normal', marginBottom: 10 }}>
      <b>{rtBanner.title}</b> — {rtBanner.text}
    </div>
  );
  const filterBar = (showFilters && (
          <div className="filters">
            <Select className="select" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">전체 리전</option>
              {/* scope.regions 가 지정된 사용자는 허용 리전만 선택 가능(데이터도 서버에서 동일 제한). */}
              {/* v3.13.6: 정해진 4리전 + 등록 데이터에만 있는 리전('Unknown' 등) — 그런 vCenter 도 리전으로 거른다(도구의 리전 선택과 같은 범위) */}
              {scopeRegionOptions(REGIONS, vcenters, user.scope?.regions).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
            {/* v3.13.0: 리전을 골랐으면 그 리전 vCenter 만 · 리전 밖 vCenter 를 고르면(다른 경로의 값) 리전을 비운다 — 허브 카드와 본문이 엇갈리지 않게 */}
            {/* v3.20.0: 허브에서 법인을 2곳 이상 골랐으면 ‘법인 N곳 선택’(고를 수 없는 option) — 칸에서 한 곳을 고르면 목록이 그 한 곳으로, ‘전체’ 는 전부 해제 */}
            <Select className="select" value={multiPickText(vcenterIds) ? MULTI_PICK_VALUE : vcenterId} onChange={(e) => { if (e.target.value !== MULTI_PICK_VALUE) patchFilter(scopeVcPatch(vcenters, region, e.target.value)); }}>
              <option value="">{region ? `${regionText(region)} 전체` : '전체 vCenter'}</option>
              {multiPickText(vcenterIds) && <option value={MULTI_PICK_VALUE} disabled>{multiPickText(vcenterIds)}</option>}
              {scopeVcOptions(vcenters, region, vcenterId).map((v) => <option key={v.id} value={v.id}>{v.outside ? `${v.name} (리전 밖)` : v.name}</option>)}
            </Select>
            {/* v2.915: 허브 세 탭은 공용 바가 똑같다(범위 · 검색 · 안내) — 탭 고유 조건(상태 · 전원 · 메모 · IPMS)은 그 탭의 탭 줄 오른쪽으로 내렸다 */}
            {MENU_FILTERS[tab] && !platformOn && (
              <Select sort={false} className="select" value={menuFilter[tab] || ''}
                onChange={(e) => setMenuFilter((m) => ({ ...m, [tab]: e.target.value }))}>
                {MENU_FILTERS[tab].options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            )}
            <SearchBox placeholder={platformOn ? SCOPE_SEARCH_PLACEHOLDER : '이름 / IP / OS 검색…'} value={q} onChange={setQ} />
            {!platformOn && (
              <label className="flex gap" style={{ alignItems: 'center', fontSize: 12, whiteSpace: 'nowrap', cursor: 'pointer' }}
                title="체크하면 검색에 메모(Notes) 내용도 포함합니다. (기본: 미포함)">
                <input type="checkbox" checked={qNotes} onChange={(e) => setQNotes(e.target.checked)} /> 메모 포함
              </label>
            )}
            {['networks', 'datastores'].includes(tab) && (
              <label className="flex gap" style={{ alignItems: 'center', fontSize: 12, whiteSpace: 'nowrap', cursor: 'pointer' }}
                title="체크하면 IP로 검색할 때 IPMS(IP 스캔) 자료의 해당 대역 IP도 함께 보여줍니다. (vCenter가 모르는 스캔 IP 포함)">
                <input type="checkbox" checked={qIpms} onChange={(e) => setQIpms(e.target.checked)} /> IPMS 포함
              </label>
            )}
            {platformOn && <span className="muted ph-scope-note" style={{ fontSize: 11.5 }}>{SCOPE_NOTE}</span>}
            {(region || vcenterIds.length > 0 || q || menuFilter[tab] || (tab === 'vms' && vmHost) || (tab === 'hosts' && hostFocusName)) && (
              <button className="tab" onClick={() => { patchFilter({ region: '', vcenterId: '', q: '', qNotes: false, qIpms: false }); setMenuFilter((m) => ({ ...m, [tab]: '' })); setVmHost(''); setHostFocusName(''); }}>필터 초기화</button>
            )}
          </div>
        ));
  // v2.915: 탭 고유 조건을 그 탭의 탭 줄 오른쪽에 그리기 위해 넘긴다(호스트: 상태 · 메모 · IPMS / VM: 전원 · 메모 · IPMS · 호스트 칩)
  const platformCond = platformOn ? {
    menuFilter: MENU_FILTERS[tab] ? { options: MENU_FILTERS[tab].options, value: menuFilter[tab] || '', onChange: (v) => setMenuFilter((m) => ({ ...m, [tab]: v })) } : null,
    qNotes, setQNotes, qIpms, setQIpms,
  } : null;
  const ovMode = resolveMode({ query: ovModeHash, stored: ovModeStored, role: user?.role });
  const ovToggle = (
    <OverviewModeToggle mode={ovMode} onChange={(m) => {
      writeOvMode(m); setOvModeStored(m); setOvModeHash(null);
      if (modeFromHash(window.location.hash)) window.history.replaceState(null, '', '#/overview');
    }} />
  );
  const tabBody = (
    <ErrorBoundary key={tab}>
         <Suspense fallback={<div className="muted" style={{ padding: 24 }}>로딩 중…</div>}>
          {tab === 'overview' && (ovMode === 'exec'
            ? <ExecOverview onSelectSite={selectSite} onGotoTab={setTab} modeToggle={ovToggle} />
            : <Overview onSelectSite={selectSite} onGotoTab={setTab} modeToggle={ovToggle} />)}
          {tab === 'summary' && <Summary scope={scope} onGotoTab={setTab} />}
          {/* v2.915: vCenter 탭은 허브 범위(리전 · vCenter · 검색)로 카드를 거르고, 카드의 호스트 · VM 수는 그 법인 범위로 탭을 바꾼다(죽은 prop 이던 onSelectSite 를 실제로 쓴다) */}
          {tab === 'vcenters' && <VCenters onSelectSite={selectSite} onGoVms={(id) => goVms(id)} resetSignal={platformResetSeq} scope={{ region, vcenterIds, q }} chipQuery={chipQuery} onChipQuery={setChipQuery} />}
          {tab === 'svcmon' && <SvcMonitor />}
          {tab === 'ipam' && <Ipam />}
          {tab === 'hosts' && <Hosts filters={filters} cond={platformCond} nameFocus={hostFocusName} onNameFocus={setHostFocusName} onGoVms={(host) => goVms('', host)}
            scopeIds={vcenterIds} scopeRegion={region} onScopeIds={(ids) => patchFilter({ vcenterIds: ids })} />}{/* v3.22.0: Hypervisor 분석의 지도 칸 · 지역 줄도 바로가기 선택을 켜고 끈다(VM 쪽과 같은 연결) */}
          {/* v2.909: 법인별 탭에서 법인을 고르면 이 탭(vms)의 vCenter 필터를 바꾼다(현황 탭으로 돌아간다) · v2.915: 호스트 칩 · 호스트 이름 → 호스트 탭 */}
          {tab === 'vms' && <Vms filters={filters} onPickVcenter={(id) => patchFilter({ vcenterId: id, region: '' }, 'vms')} cond={platformCond} host={vmHost} onHost={setVmHost} onGoHost={goHostsByName}
            scopeIds={vcenterIds} scopeRegion={region} onScopeIds={(ids) => patchFilter({ vcenterIds: ids })} />}{/* v3.21.0: 분석 보기의 지도 칸 · 지역 줄이 바로가기 선택(허브 칸 vcenterIds)을 켜고 끈다 */}
          {tab === 'datastores' && <Datastores filters={filters} />}
          {tab === 'networks' && <Networks filters={filters} />}
          {tab === 'alarms' && <Alarms filters={filters} />}
          {tab === 'tools' && <SpecialTools />}
          {tab === 'board' && <Board />}
          {tab === 'issues' && <Issues />}
          {tab === 'wiki' && <Wiki />}
          {tab === 'settings' && user.role === 'admin' && isOwner && <Settings />}
          {tab === 'upgrade' && user.role === 'admin' && health?.features?.upgradeTab && <Upgrade />}
          {/* v2.593(감사 UI-2593-02): 기능이 꺼져 있으면 #/upgrade 가 아무 안내 없는 빈 화면이었다. ⚠ isAllowed 에서 거르지 않는 이유 —
              그 함수는 health 폴링(아래 선언)보다 먼저 실행돼 TDZ 가 되고, health 가 오기 전에 걸러 버리면 주소로 들어온 사용자를 내쫓는다. */}
          {tab === 'upgrade' && user.role === 'admin' && health && !health.features?.upgradeTab && (
            <div className="card" style={{ padding: 20 }}>업그레이드 화면이 이 포탈에서 꺼져 있습니다 — 서버 portal.env 의 ‘SHOW_UPGRADE_TAB=true’ 로 켭니다(재시작 필요).</div>
          )}
         </Suspense>
        </ErrorBoundary>
  );
  const overlays = (
    <>
      {showUpToast && (
        <div className="up-toast" role="status" style={{ '--statusbar-h': `${shellH.bottom}px` }}>
          <span className="up-toast-icon" aria-hidden="true"><RefreshIcon size={17} /></span>
          <div className="up-toast-body">
            <div className="up-toast-title">{UPGRADE_TITLE}</div>
            <div className="up-toast-sub">v{upv.loaded} → v{upv.server}{upLines ? ` · 바뀐 것 ${upLines}줄` : ''}</div>
          </div>
          <button className="up-toast-reload" onClick={() => window.location.reload()}>새로고침</button>
          <button className="up-toast-x" onClick={() => setUpDismissedFor(upv.server)} aria-label="닫기">×</button>
        </div>
      )}

      {egg && (
        <div className="egg-overlay" onClick={() => setEgg(false)}>
          <div className="egg-sparkles">{'✨🎉💫⭐🎊✨🌟💥'.split('').map((s, i) => (
            <span key={i} style={{ ['--i']: i }}>{s}</span>
          ))}</div>
          <div className="egg-card" onClick={(e) => e.stopPropagation()}>
            <div className="egg-emoji">🚀</div>
            <div className="egg-line">이 프로그램은</div>
            <div className="egg-name">박준호</div>
            <div className="egg-line">가 만들었습니다.</div>
            <button className="egg-btn" onClick={() => setEgg(false)}>닫기</button>
          </div>
        </div>
      )}

      {showNotes && <Suspense fallback={null}><ReleaseNotes isAdmin={user.role === 'admin'} onClose={() => setShowNotes(false)} /></Suspense>}
      {paletteOn && (
        <Suspense fallback={null}>
          <div className="hdr-palette">{/* v2.727: 팔레트를 다크 토큰으로 — styles.css .hdr-palette */}
            <Palette tabs={visibleTabs} isAdmin={user.role === 'admin'} username={user.username || 'anonymous'} toolsAllowed={getCurrentUser()?.toolsAllowed ?? null}
              onClose={() => setPaletteOn(false)}
              onPick={(h) => { setPaletteOn(false); if (h && window.location.hash !== h) window.location.hash = h; }} />
          </div>
        </Suspense>
      )}
      {showMenuEdit && (
        <Suspense fallback={null}>
          <MenuEditor user={user} data={menuData} resolved={resolvedMenu} catalog={toolCatalog || []} menuState={menuState} onRetry={retryMenu}
            onClose={() => setShowMenuEdit(false)} onChanged={() => setMenuRev((n) => n + 1)} />
        </Suspense>
      )}
      {showVcDown && <VcDownList user={user} onClose={() => setShowVcDown(false)} />}
      <RemoteConsoleWindow />
    </>
  );

  // 통합 관제 콘솔 — 포탈 셸(헤더·탭·필터·상태바) 대신 전체 화면으로 그린다. 위 훅들은 모두 선언된 뒤라
  // 조기 반환해도 훅 개수가 렌더마다 같다(CLAUDE.md 프론트엔드 규칙). /health 폴링은 그대로 유지돼 콘솔에 넘긴다.
  if (consoleOn) {
    return (
      <Suspense fallback={<div className="login-screen"><div className="loading">관제 콘솔 불러오는 중…</div></div>}>
        <DvcConsole user={user} health={health} onExit={exitConsole} />
      </Suspense>
    );
  }
  // v2.675: 하단 상태바 숫자 — 첫 수집 중(health.initial)이면 0 대신 '—'(일반 함수라 조기 반환 뒤에 둬도 훅 규칙과 무관하다).
  const sbCounts = statusCounts(health);

  return (
    <div className="app">
      {/*
        v2.726: 상단은 한 줄(햄버거 · 브랜드 · 상태 · 사용자)이고 메뉴는 전부 좌측 사이드바(views/sidebar/Sidebar.jsx)다 —
        v2.725 의 대메뉴 탭·하위 메뉴 줄은 지웠다(사용자 선택 '좌측 사이드바 구성'). ⚠ `className="tab"` 은 앱 전역에서
        일반 버튼으로도 쓰이므로 전역 `.tab` 규칙은 그대로다. ⚠ `.tb-brandrow` 의 `flex-wrap: wrap`(v2.556 이 400px 가로
        넘침을 잡은 값)은 그대로 안전망이다.
      */}
      <header className="topbar" ref={topbarRef}>
        <div className="tb-brandrow">
        <button type="button" className="sb-toggle" aria-label={sbMode === 'drawer' ? '메뉴 열기' : (sbMode === 'rail' ? '메뉴 펼치기' : '메뉴 접기')}
          aria-expanded={sbMode === 'drawer' ? drawerOpen : undefined} title={sbMode === 'drawer' ? '메뉴' : (sbMode === 'rail' ? '메뉴 펼치기' : '메뉴 접기(아이콘만)')}
          onClick={() => (sbMode === 'drawer' ? setDrawerOpen((v) => !v) : toggleRail())}><Icon name="menu" size={18} /></button>
        <div className="brand">
          <div className="logo" onClick={bumpEgg} style={{ cursor: 'pointer' }}>V</div>
          <div className="brand-line">{/* v2.727 C안: 이름 옆 한 줄에 버전·LIVE */}
            <h1 className="brand-title"><span className="bt-strong">The Davinci</span></h1>
            {upgrading ? (
              <span className="ver-badge brand-ver upgrading-badge"
                title={`업그레이드 진행 중 — 서버가 재시작되어 잠시 응답하지 않습니다${health?.latestVersion ? ` (→ v${health.latestVersion})` : ''}`}>
                ● Upgrading…
              </span>
            ) : (
              <>
                {health?.version && <span className="ver-badge brand-ver" style={{ cursor: 'pointer' }} title="릴리즈 노트 보기" onClick={() => setShowNotes(true)}>v{health.version}</span>}
                {/* v2.999: 이 창의 판이 서버 판과 다르면 '새로고침 필요'(누르면 새로고침) — 알림을 닫아도 남는다 */}
                {upv.stale && (
                  <button type="button" className="ver-badge brand-ver upg-need" title={`이 창 v${upv.loaded} · 서버 v${upv.server} — 누르면 새로고침합니다`} onClick={() => window.location.reload()}>
                    <RefreshIcon size={11} />새로고침 필요
                  </button>
                )}
                {health?.source && (
                  <span className="ver-badge brand-ver" role="button" tabIndex={0} style={{
                    marginLeft: 6, cursor: 'pointer',
                    color: health.source === 'live' ? '#4ade80' : health.source === 'mock' ? '#fbbf24' : '#22d3ee',
                    background: health.source === 'live' ? 'rgba(34,197,94,.12)' : health.source === 'mock' ? 'rgba(245,158,11,.14)' : 'rgba(34,211,238,.12)',
                    borderColor: 'transparent',
                  }} title={`데이터 소스: ${health.source} — 클릭하면 통합 관제 콘솔로 전환`}
                    onClick={openConsole} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openConsole(); } }}>{health.source.toUpperCase()}</span>
                )}
                {health?.updateAvailable && (
                  <span className="ver-badge brand-ver" style={{ cursor: 'pointer', marginLeft: 6, color: '#4ade80', background: 'rgba(34,197,94,.12)', borderColor: 'transparent' }}
                    title={`새 버전 v${health.latestVersion || '?'} 가 있습니다 — 업그레이드 탭에서 적용`} onClick={() => setShowNotes(true)}>
                    ▲ 새 버전{health.latestVersion ? ` v${health.latestVersion}` : ''}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        {/* v2.727(사용자 선택 C안): 가운데 ⌘K 검색 — 팔레트(기능·탭)를 연다. 400px 미만은 아이콘만(CSS). */}
        <div className="tb-search">
          <button type="button" className="tb-cmdk" onClick={() => setPaletteOn(true)} title={SEARCH_TITLE} aria-label={SEARCH_TITLE}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
            <span className="tb-cmdk-text">{SEARCH_PLACEHOLDER}</span>
            <kbd className="tb-cmdk-kbd">{cmdkLabel(typeof navigator !== 'undefined' ? navigator : null)}</kbd>
          </button>
        </div>
        <div className="status-pill">
          {(() => {
            const total = health?.vcenters ?? 0;
            const conn = health?.vcentersConnected ?? 0;
            const pending = health?.vcentersPending ?? 0;      // 첫 수집 전/수집 중 — '불가' 아님
            const unreach = health?.vcentersUnreachable ?? 0;  // 실제 연결 실패
            const maint = health?.vcentersMaintenance ?? 0;    // 점검중 — '불가' 아님
            const off = health?.vcentersDisabled ?? 0;         // v2.617: 비활성(설정에서 끔) — '불가'·'확인중' 아님
            const allOk = total === 0 || conn + maint + off === total; // 점검중·비활성도 정상 취급(연결 실패 아님)
            const color = allOk ? 'var(--green)' : unreach > 0 ? 'var(--red)' : 'var(--amber)';
            // 상태 문구: 실제 불가만 빨간 '불가', 수집 전/중은 노란 '수집 중'.
            let tail = null;
            if (health && !allOk) {
              // v2.300: 꼬리 문구를 클릭하면 어떤 vCenter 가 비정상인지 목록 모달을 연다(사용자 요구
              // — "불가 글자 클릭"). 수집중/확인중 꼬리도 동일하게 열어 준다(같은 궁금증).
              const openList = { cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 3 };
              const click = (e) => { e.stopPropagation(); setShowVcDown(true); };
              if (unreach > 0) tail = <span role="button" title="클릭하면 연결 안 되는 vCenter 목록" onClick={click} style={{ color: '#f87171', fontWeight: 700, ...openList }}> ({unreach} 불가{pending ? ` · ${pending} 수집중` : ''})</span>;
              else if (pending > 0) tail = <span role="button" title="클릭하면 수집 중인 vCenter 목록" onClick={click} style={{ color: '#fbbf24', fontWeight: 700, ...openList }}> ({pending} 수집중)</span>;
              else tail = <span role="button" title="클릭하면 해당 vCenter 목록" onClick={click} style={{ color: '#fbbf24', fontWeight: 700, ...openList }}> ({total - conn - maint - off} 확인중)</span>;
            }
            const genText = generatedAtText(health?.generatedAt); // v2.727 C안: 시각을 아래 줄이 아니라 같은 줄 꼬리에
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, lineHeight: 1.3, whiteSpace: 'nowrap' }}>
                <span>
                  <span className="dot live" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
                  {/* v2.675: 분모는 비활성을 뺀 수다(consoleData 와 같은 기준) — v2.617 이 '분모에서 뺐다' 고 적었지만 이 헤더는 전체를 쓰고 있었다. */}
                  {health ? <span title={off > 0 ? `비활성 ${off}곳은 분모에서 뺐습니다(수집하지 않음)` : undefined}>{`${conn}/${Math.max(0, total - off)} vCenter`}</span> : '연결 중…'}
                  {health && (allOk ? <span style={{ color: '#4ade80', fontWeight: 700 }}> OK</span> : tail)}
                </span>
                {genText && <span className="muted" style={{ fontSize: 11 }} title="마지막 수집 시각">· {genText}</span>}
              </div>
            );
          })()}
        </div>
        <div className="user-box">
          <div className="user-avatar" title={user.name}>{(user.name || 'U').slice(0, 1).toUpperCase()}</div>
          <div className="user-meta">
            <div className="user-name">{user.name}</div>
            <div className="user-role muted">{roleLabel(user)}</div>{/* v2.727: 역할 원문(super_admin) 대신 한글 — views/headerText.js 하나가 소유 */}
          </div>
          <button className="logout-btn" onClick={onLogout} title="로그아웃">Out</button>
        </div>
        </div>
      </header>

      <div className="app-body" style={{ '--topbar-h': `${shellH.top}px`, '--statusbar-h': `${shellH.bottom}px` }}>
        <Sidebar mode={sbMode} open={drawerOpen} onCloseDrawer={() => setDrawerOpen(false)}
          menu={menu} here={here} menuLast={menuLast}
          onGo={goMenu} onToggleRail={toggleRail} onEdit={() => { setShowMenuEdit(true); setDrawerOpen(false); }} onRetry={retryMenu}
          isAdmin={user.role === 'admin'} source={resolvedMenu.source} unknown={resolvedMenu.unknown} menuLoaded={menuState === 'ok'} menuState={menuState} />
        <main className="content">
          {rtBannerEl}
          {filterBar}
          {/* v2.915 가상화 플랫폼 허브 — 엔티티 탭 3장 + 바로가기(vCenter · 호스트 · VM 세 탭 공용). 상세로 내려가면 그리지 않는다(브레드크럼이 대신). */}
          {platformOn && (
            <PlatformHub tab={tab} tabs={PLATFORM_TAB_KEYS.filter((t) => isAllowed(t))} summary={platformSummary}
              onTab={(t) => { if (t === 'vcenters') setPlatformResetSeq((n) => n + 1); setTab(t); }}
              vcenters={vcenters} vcenterIds={vcenterIds} region={region} onToggleVcenter={(id) => patchFilter({ vcenterIds: toggleScopeId(vcenterIds, id) })} onClearVcenters={() => patchFilter({ vcenterIds: [] })} chipQuery={chipQuery} onChipQuery={setChipQuery} />
          )}

          {tabBody}
        </main>
      </div>

      <footer className="statusbar" ref={statusRef}>
        <div className="sb-cell"><span className="sb-label">서버 Uptime</span><span className="sb-val">{fmtUptime(health?.uptimeSec)}</span></div>
        {/* v2.675: 첫 수집 중(health.initial)·미수신이면 0 이 아니라 '—' — 판정은 statusBarText.statusCounts 하나. */}
        <div className="sb-cell"><span className="sb-label">전체 호스트</span><span className="sb-val" title={sbCounts.title}>{sbCounts.hosts}</span></div>
        <div className="sb-cell"><span className="sb-label">전체 VM</span><span className="sb-val" title={sbCounts.title}>{sbCounts.vms} <small className="muted">({sbCounts.vmsOn} On)</small></span></div>
        {/* v2.629 WEB2629-04: REST 폴백 vCenter 는 경보를 조회하지 않아 합계에 0 으로 들어간다 — 그 개수를 밝힌다(판정은 alarmTotals 하나). */}
        <div className="sb-cell"><span className="sb-label">활성 알람</span><span className="sb-val" title={sbCounts.title} style={{ color: health?.alarmsCritical ? 'var(--red)' : undefined }}>{sbCounts.alarms}{Array.isArray(vcenters) && alarmTotals(vcenters).unknown > 0 && <small className="muted" title="REST 폴백으로 수집된 vCenter 는 경보를 조회하지 않았습니다 — 합계에 들어 있지 않습니다"> (미조회 {alarmTotals(vcenters).unknown}곳 제외)</small>}</span></div>
      </footer>

      {overlays}
    </div>
  );
}

/**
 * 연결 안 되는 vCenter 목록 모달(v2.300) — 헤더 상태 칩의 '(N 불가)' 클릭으로 열린다.
 * 데이터는 /vcenters(사용자 scope 적용)를 열 때 1회 조회 — 헤더 /health 는 카운트만 주므로
 * 이름·위치는 여기서 읽는다. scope 제한 계정은 자기 범위의 비정상 vCenter 만 보인다
 * (헤더 카운트는 전체 기준이라 수가 다를 수 있음 — 모달 하단에 그 사실을 명시해 혼동 방지).
 * connected 외 전부(불가·수집중·점검중)를 보여줘 '왜 N/M 인가'를 한 화면에서 설명한다.
 */
function VcDownList({ user, onClose }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState(null);
  // id → { testing, ok, ms, reason, hint } — '접속확인' 버튼 결과(v2.476). 접속되면 그 행을 정상으로 표시.
  const [checks, setChecks] = useState({});
  const isAdmin = user?.role === 'admin';
  useEffect(() => {
    fetchJson('/vcenters').then((r) => setList((r || []).filter((v) => v.status !== 'connected')))
      .catch((e) => setErr(e.message));
  }, []);
  // 저장된 자격증명으로 즉시 로그인 테스트(관리자 전용 라우트). 성공하면 이 행을 '접속 확인됨'(정상)으로
  // 표시한다 — 수집이 도는 status 는 다음 주기에 반영되므로, 지금 접속 가능 여부만 정직하게 보여준다.
  // v3.112: note — 지문 등록 직후의 재시험이면 등록 사실을 결과 옆에 남긴다(등록 패널은 재시험이 시작되며 내려간다 — 반증 2).
  const runCheck = async (v, note = '') => {
    const tlsNote = typeof note === 'string' ? note : '';
    setChecks((m) => ({ ...m, [v.id]: { ...m[v.id], testing: true } }));
    try {
      const r = await postJson('/admin/vcenters/test', { id: v.id });
      setChecks((m) => ({ ...m, [v.id]: { ...r, testing: false, tlsNote } }));
    } catch (e) {
      setChecks((m) => ({ ...m, [v.id]: { ok: false, reason: e.message, testing: false, tlsNote } }));
    }
  };
  return (
    <Modal title="연결 안 되는 vCenter" onClose={onClose} width={isAdmin ? 760 : 640}>
      {err ? <ErrorBox message={err} /> : !list ? <Loading /> : list.length === 0 ? (
        <div className="muted" style={{ padding: 8, fontSize: 13 }}>지금은 전부 연결되어 있습니다(마지막 수집 이후 복구됐을 수 있음 — 헤더 카운트는 최대 30초 지연).</div>
      ) : (
        <>
          <STable minWidth={720} className="data-table" style={{ width: '100%', fontSize: 13 }}>
            <thead><tr><th style={{ textAlign: 'left' }}>상태</th><th style={{ textAlign: 'left' }}>vCenter</th><th style={{ textAlign: 'left' }}>위치</th><th style={{ textAlign: 'left' }}>버전</th><th style={{ textAlign: 'right' }}>호스트/VM</th>{isAdmin && <th data-nosort style={{ textAlign: 'right' }}>접속확인</th>}</tr></thead>
            <tbody>
              {list.map((v) => {
                const c = checks[v.id];
                return (
                  <tr key={v.id}>
                    <td>{c && !c.testing && c.ok
                      ? <span className="badge green" title={c.ms != null ? `응답 ${c.ms}ms` : ''}>✓ 접속 확인됨</span>
                      : <StateBadge state={v.status} />}</td>
                    <td><b>{v.name}</b><div className="muted" style={{ fontSize: 11 }}>{v.id}</div></td>
                    <td className="muted">{[v.location?.city, v.location?.country].filter(Boolean).join(', ') || '—'}</td>
                    <td className="muted">{v.version ? `v${v.version}` : '—'}</td>
                    <td style={{ textAlign: 'right' }} className="muted">{v.metrics?.hosts ?? '—'} / {v.metrics?.vms ?? '—'}</td>
                    {isAdmin && (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="tab" disabled={c?.testing} onClick={() => runCheck(v)}>{c?.testing ? '확인 중…' : '접속확인'}</button>
                        {c && !c.testing && c.tlsNote && <div style={{ color: '#4ade80', fontSize: 11.5, marginTop: 3, textAlign: 'right', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>🔐 {c.tlsNote}</div>}
                        {c && !c.testing && !c.ok && (
                          <div style={{ color: '#f87171', fontSize: 11.5, marginTop: 3, textAlign: 'right', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{c.reason}{c.hint ? <div className="muted" style={{ fontSize: 11 }}>💡 {c.hint}</div> : null}
                            {c.tlsPeer && <TlsApprovePrompt key={tlsOfferKey(c.tlsPeer)} offer={c.tlsPeer} device="vCenter" compact onApproved={(okText) => runCheck(v, okText)} />}</div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </STable>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 10, lineHeight: 1.6 }}>
            · <b>불가(unreachable)</b>: 마지막 수집에서 로그인/응답 실패 — 네트워크·자격증명·vCenter 서비스 상태를 확인하세요(설정 › vCenter 연결 테스트).<br />
            {isAdmin && <>· <b>접속확인</b>: 저장된 자격증명으로 지금 로그인 테스트합니다. 성공하면 '접속 확인됨'으로 표시되며, 목록의 수집 상태(호스트/VM 수)는 다음 수집 주기에 정상으로 반영됩니다.<br /></>}
            · 계정에 vCenter 범위 제한이 있으면 이 목록은 내 범위만 보여줘 헤더 숫자와 다를 수 있습니다.
          </div>
        </>
      )}
    </Modal>
  );
}

import Select from './components/Select.jsx';