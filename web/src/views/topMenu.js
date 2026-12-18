/**
 * views/topMenu.js — 개발 포탈 상단 메뉴(대메뉴 10개 + 하위 메뉴 줄)의 단일 소스(v2.725, 사용자 요청 메뉴 재구성 · 시안 A '2단 탭').
 *
 * 화면은 새로 만들지 않는다 — 하위 메뉴는 **지금 있는 탭(#/<tab>) 또는 특수 기능 도구(#/tools/<k>)** 를 가리킬 뿐이다.
 * 그래서 옛 주소(#/hosts · #/vms · #/vcenters …)는 그대로 열리고, 특수 기능 카드도 그대로 남는다.
 *
 * 규칙(회귀 방지):
 *  · 탭 id·도구 키를 바꾸지 말 것 — 탭 id 는 해시 라우팅(북마크)이, 도구 키는 permissions.json(toolsDenied)과
 *    auth/toolAccess.js 가 쓴다. 여기서는 **이름(label)과 묶음**만 정한다.
 *  · App 의 TABS 에 있는 탭은 전부 어느 메뉴엔가 들어 있어야 한다(빠지면 그 화면은 메뉴로 갈 길이 없다 — 테스트가 고정).
 *  · 지금 주소가 어느 메뉴인지는 locate() 하나가 판정한다. 특수 기능 카드로 같은 도구를 열어도 그 도구가 속한
 *    메뉴가 켜진다(같은 화면은 같은 자리 — 위치가 두 개가 되지 않게).
 *  · 권한 판정을 여기서 다시 쓰지 않는다 — 탭은 App 의 isAllowed, 도구는 toolVisibility.lockReasonOf 를 **인자로** 받는다
 *    (순수 모듈 — 웹 테스트는 node 환경이다).
 */

/** 물리 서버(v2.994 메뉴 이름 'Physical Server · Baremetal' · v3.19.0 'Physical Server') = 서버 분석(자원관리 › Physical Server(전체)) › 구분 Baremetal(미가상화 물리) · 전체 법인. 주소의 셋째 조각이 이 값이면 그 모드다. */
export const BAREMETAL_SEG = 'baremetal';

export const MENU_GROUPS = Object.freeze([
  { id: 'overview', label: 'Overview', tab: 'overview' },
  { id: 'summary', label: 'Summary', tab: 'summary' },
  { id: 'server', label: '서버', children: [
    // v3.100(사용자 요청 '세 메뉴를 하나로' · 설계 docs/design/virt-platform-menu 시안 A · 컨펌 2026-11-07 이름 '가상화 플랫폼'):
    //   가상화 서버(vms) · ESXi 호스트(hosts) · vCenter(vcenters) 세 항목이 **항목 하나**가 됐다. 탭 id · 해시 · 권한 id 는 그대로다 —
    //   `tab` 이 처음 여는 탭이고 `tabs` 가 같은 항목이 맡는 나머지 탭(locate · visibleMenu · 저장 메뉴 별칭이 읽는다).
    //   `also` 는 그 탭 줄의 특수 기능 — views/platform/platformText.js(VM 6 · vCenter 6 · 호스트 4). 도구 키는 그대로(권한 파일의 값).
    // v2.994(사용자 요청 2026-11-13 · 설계 docs/design/server-menu-rename · 컨펌 '추천대로 전부'): 항목을 둘로 나눴다 —
    //   'Virtual Machine(VM)'(virt · 처음 여는 탭 vms · 같은 항목이 vcenters 도 맡는다 · VM 6 + vCenter 6 도구) 과
    //   'Hypervisor'(hv · hosts 탭 · 호스트 4 도구). 탭 id · 해시 · 권한 id · 도구 키는 그대로다. 저장 메뉴 별칭은 이제 tab:vcenters → virt 하나이고
    //   옛 저장 메뉴의 tab:hosts 는 실제 항목 hv 로 풀린다(sidebar/sideMenu.js itemAliases).
    // v3.19.0(사용자 요청 2026-11-18): 이름 'Virtual Machine(VM)' → 'Virtual Machine' · 처음 여는 탭 vms → vcenters(vCenter 카드 화면 #/vcenters).
    //   tab · tabs 를 맞바꿨다 — 정체 키가 tab:vcenters 가 되고 tab:vms 가 별칭이다(v3.100~v2.993 의 방향으로 돌아감). 저장 메뉴의 tab:vms(v2.994~v3.18) ·
    //   tab:vcenters(v2.942~v2.993) 둘 다 이 항목 하나로 풀린다(sideMenu.itemAliases 가 `tabs` 에서 만든다 — 테스트가 고정). vCenter 탭(perm dashboard)을
    //   못 보는 계정은 visibleMenu 의 entryTab 이 vms 로 떨어진다. id · 탭 id · 도구 키 · also 는 그대로.
    { id: 'virt', label: 'Virtual Machine', tab: 'vcenters', tabs: ['vms'], also: [
      'vmfinder', 'guestos', 'vmtools', 'vm-track', 'curuser', 'real-os',
      'vcversion', 'solutions', 'licenses', 'license-expiry', 'cert-expiry', 'change-history',
    ] },
    { id: 'hv', label: 'Hypervisor', tab: 'hosts', also: ['host-hygiene', 'esxi', 'hba', 'cluster-check'] },
    // v2.994: 이름 '물리 서버' → 'Physical Server · Baremetal'(자원관리 › Physical Server 의 구분 Baremetal 바로가기 — id · 도구 · 조각은 그대로)
    // v3.19.0(사용자 요청 2026-11-18): 이름 → 'Physical Server'. 자원관리 sa 는 'Physical Server(전체)' 로 바꿔 같은 이름의 메뉴가 둘이 되지 않게 했다(테스트가 고정).
    { id: 'bm', label: 'Physical Server', tool: 'serveranalysis', seg: BAREMETAL_SEG },
    // v2.787(사용자 요청 + 시안): Veeam 백업 현황 — 메뉴는 하나, 화면 위 Summary | Detail 탭으로 두 도구를 오간다.
    //   also: 이 항목이 함께 맡는 도구(Detail 화면에서도 이 메뉴가 켜진다 — locate). 도구 키는 그대로(권한 파일·북마크).
    { id: 'veeam', label: 'Backup', tool: 'backup-summary', also: ['backup-detail', 'backup-em', 'backup-run', 'bareos-backup', 'bareos-summary', 'bareos-detail'] },   // v2.788 EM 탭도 같은 항목 · v2.813 이름 'Veeam' → 'Backup'(사용자 요청 — id·도구 키는 그대로) · v2.822 Bareos 탭
    { id: 'alarm', label: '알람', tab: 'alarms' },
  ] },
  { id: 'storage', label: '스토리지', children: [
    { id: 'mon', label: '스토리지 현황', tool: 'storage-mon' },
    { id: 'ps-inspect', label: 'PowerScale 장비 점검', tool: 'ps-inspect' }, // v2.965 법인별 주간 점검 · 보고서 · Top 10 노드 편중
    { id: 'onefs', label: '아이실론 OneFS', tool: 'isilon-onefs' },
    { id: 'ds', label: '데이터스토어', tab: 'datastores' },
    { id: 'growth', label: '스토리지 증가량 보고서', tool: 'storage-growth' },
    { id: 'usage', label: '스토리지 사용량 보고서', tool: 'storage-usage' },
    { id: 'track', label: '스토리지 사용량 추이', tool: 'storage-track' },
    { id: 'bmstor', label: '베어메탈 스토리지', tool: 'bm-storage' },
    // v2.948(사용자 결정 '독립 도구 · 독립 메뉴 · 기존 메뉴도 보존'): 'san' 항목은 id · 도구 키 그대로 두고 **이름만** 'SAN 스위치 모니터링' 으로 —
    //   새 항목 'SAN 스토리지 성능'(san-storage)이 그 이름을 쓴다. 옛 라벨 'SAN 스토리지 성능 측정' 은 두 항목을 헷갈리게 한다.
    { id: 'san', label: 'SAN 스위치 모니터링', tool: 'san-switch' },
    { id: 'san-storage', label: 'SAN 스토리지 성능', tool: 'san-storage' },
  ] },
  { id: 'network', label: '네트워크', children: [
    { id: 'cvp', label: '전체 네트워크 장비', tool: 'cvp' },
    { id: 'netpath', label: '통신 경로 점검', tool: 'net-path' },
    { id: 'pg', label: '가상화 네트워크', tab: 'networks' },
    { id: 'comm', label: '통신 지도', tool: 'comm-map' },
    { id: 'netcheck', label: '글로벌 네트워크 점검', tool: 'net-check' },
    { id: 'ipam', label: 'IP관리', tab: 'ipam' },
    { id: 'svcmon', label: 'Monitoring', tab: 'svcmon' },
  ] },
  // v2.779 '백업' → v2.785 'Veeam 현황'(Summary · Detail) 대메뉴는 v2.787 에 '서버 › Veeam' 하나로 옮겼다(사용자 요청 — 탭은 화면 위).
  //   예전에 저장한 내 메뉴의 그룹 id 'backup' 은 sideMenu.js LEGACY_GROUP_LABELS 가 이름을 잇는다.
  { id: 'resource', label: '자원관리', children: [
    { id: 'sa', label: 'Physical Server(전체)', tool: 'serveranalysis' },   // v2.994 이름 '서버 분석' → 'Physical Server' · v3.19.0 → 'Physical Server(전체)'(서버 › Physical Server(bm)와 겹치지 않게 — id · 도구 키는 그대로)
    { id: 'gpu', label: 'GPU 인벤토리', tool: 'gpu' },
    { id: 'power', label: '전력 분석', tool: 'powermap' },
  ] },
  { id: 'optimize', label: '자원 최적화', children: [
    { id: 'waste', label: 'Optimization', tool: 'waste' },
    { id: 'idrac', label: 'Infra Observability', tool: 'idrac-trend' },   // v2.878 이름 'iDRAC 통합 추이' → 'Infra Observability'(사용자 요청 — id·도구 키는 그대로)
  ] },
  { id: 'tools', label: '특수 기능', tab: 'tools' },
  { id: 'issues', label: '이슈', tab: 'issues' },
  { id: 'wiki', label: '위키', tab: 'wiki' },
  { id: 'board', label: '게시판', tab: 'board' },
  { id: 'settings', label: '설정', children: [
    { id: 'settings', label: '설정', tab: 'settings' },
    { id: 'upgrade', label: '업그레이드', tab: 'upgrade' },
    // v2.827(사용자 요청 "토큰 맞추는 독립적인 메뉴 · 공통 메뉴로"): 설정 › 수집 서버 하위 탭에 묻혀 있던 엣지 토큰 맞추기를 메뉴 항목으로(도구 edge-tokens — 관리자 전용 도구라 toolOk 가 거른다).
    { id: 'edge-tokens', label: '엣지 토큰 맞추기', tool: 'edge-tokens' },
  ] },
]);

const segsOf = (hash) => String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);

/** 항목이 맡는 탭 전부 — 처음 여는 탭 + 같은 항목의 나머지 탭(v3.100 `tabs`). 도구 항목은 빈 배열. */
export function tabsOf(item) {
  if (!item || !item.tab) return [];
  return [item.tab, ...(Array.isArray(item.tabs) ? item.tabs.filter((t) => t && t !== item.tab) : [])];
}

/** 하위 메뉴(또는 하위 메뉴 없는 대메뉴)가 여는 주소. v3.100: 여러 탭을 맡는 항목은 visibleMenu 가 고른 '처음 허용 탭'(entryTab)으로.
 *  v2.994: 메뉴 클릭(App goMenu)도 이 진입 탭으로 간다 — '마지막으로 본 탭' 기억은 없앴다(항목마다 자기 탭이 있다). */
export function hashOf(item) {
  if (!item) return '#/overview';
  if (item.tool) return `#/tools/${item.tool}${item.seg ? `/${item.seg}` : ''}`;
  return `#/${menuTabOf(item)}`;
}

/**
 * v2.994: 탭 항목을 눌렀을 때 열 탭 — visibleMenu 가 고른 처음 허용 탭(entryTab), 없으면 그 항목의 처음 탭. 도구 항목은 null.
 * 'Virtual Machine' 은 vCenter 탭(v3.19.0 — dashboard 권한이 없으면 VM 탭) · 'Hypervisor' 는 호스트 탭. 예전(v3.100~v2.993)의 '마지막으로 본 탭' 은 쓰지 않는다.
 */
export function menuTabOf(item) {
  if (!item || item.tool) return null;
  return item.entryTab || item.tab || null;
}

/**
 * 지금 화면(활성 탭 + 주소)이 어느 대메뉴·하위 메뉴인가. 모르면 { group: null, child: null }.
 * 도구는 주소 둘째 조각(#/tools/<k>)으로, 물리 서버는 셋째 조각(baremetal)으로 가른다.
 * 메뉴에 없는 도구(특수 기능 카드에만 있는 것)는 '특수 기능' 이다.
 */
export function locate(tab, hash, groups = MENU_GROUPS) {
  const segs = segsOf(hash);
  const toolKey = tab === 'tools' && segs[0] === 'tools' ? (segs[1] || '') : '';
  // v2.727(감사 A-06): 도구는 메뉴의 자기 자리(그룹·조각)가 먼저다 — 사용자 메뉴에서 '특수 기능' 이 하위 항목({tab:'tools'})으로
  //   들어가면 예전 순서(탭 검사 먼저)는 **모든** 도구 화면을 그 항목으로 가리켰다. 메뉴에 없는 도구만 '특수 기능' 항목(단독 그룹이든
  //   하위 항목이든 — id 를 박지 않는다)으로 떨어진다.
  if (toolKey) {
    const hit = groupOfTool(toolKey, segs[2], groups);
    if (hit) return hit;
  }
  for (const g of groups) {
    if (!g.children) {
      if (tabsOf(g).includes(tab)) return { group: g.id, child: null };
      continue;
    }
    for (const c of g.children) {
      if (c.tab && tabsOf(c).includes(tab)) return { group: g.id, child: c.id };   // v3.100: 같은 항목이 맡는 탭(tabs)도 그 항목
    }
  }
  return { group: null, child: null };
}

/** 도구 키(+셋째 조각) → { group, child } · 메뉴에 없으면 null. seg 가 맞는 항목을 먼저 본다(물리 서버 ↔ 서버 분석). */
function groupOfTool(k, seg3, groups) {
  let plain = null;
  for (const g of groups) {
    // v2.891: 단독 메뉴(최상위 도구)도 자기 자리다 — child 는 null(단독 탭과 같은 모양)
    const list = Array.isArray(g.children) ? g.children : [g];
    for (const c of list) {
      if (c.tool !== k && !(Array.isArray(c.also) && c.also.includes(k))) continue;
      const at = { group: g.id, child: Array.isArray(g.children) ? c.id : null };
      if (c.seg) { if (seg3 === c.seg) return at; }
      else if (!plain) plain = at;
    }
  }
  return plain;
}

/**
 * 이 사용자에게 보이는 메뉴. 하위 메뉴가 모두 가려진 대메뉴는 뺀다(빈 줄을 보이지 않는다).
 * @param {(tab:string)=>boolean} tabOk  App 의 isAllowed
 * @param {(k:string)=>boolean} toolOk  도구 잠금이 없는가(toolVisibility.lockReasonOf 가 null)
 */
export function visibleMenu({ tabOk = () => true, toolOk = () => true } = {}, groups = MENU_GROUPS) {
  // v3.100: 여러 탭을 맡는 항목은 **하나라도 허용이면** 보이고, 처음 여는 탭은 허용된 것 중 첫 번째(entryTab) — inv.vms 가 없는 계정이
  //   호스트 · vCenter 까지 잃지 않게(권한 판정은 바뀌지 않는다 — 탭은 App 의 isAllowed 가 그대로 집행한다).
  const entry = (it) => (it.tool ? null : tabsOf(it).find((t) => tabOk(t)) || null);
  const ok = (it) => (it.tool ? toolOk(it.tool) : entry(it) != null);
  const withEntry = (it) => { const e = entry(it); return e && e !== it.tab ? { ...it, entryTab: e } : it; };
  const out = [];
  for (const g of groups) {
    if (!g.children) { if (g.tab === 'tools' || ok(g)) out.push(withEntry(g)); continue; }
    const children = g.children.filter(ok).map(withEntry);
    if (children.length) out.push({ ...g, children });
  }
  return out;
}

/**
 * 대메뉴를 눌렀을 때 갈 곳 — 그 대메뉴에서 마지막으로 본 하위 메뉴(보이는 것 중), 없으면 첫 하위 메뉴.
 * @param {object} g  visibleMenu() 의 항목
 * @param {Record<string,string>} last  { [groupId]: childId }
 */
export function entryOf(g, last = {}) {
  if (!g) return null;
  if (!g.children) return g;
  return g.children.find((c) => c.id === last[g.id]) || g.children[0] || null;
}
