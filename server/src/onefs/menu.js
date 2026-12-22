/**
 * onefs/menu.js — 아이실론 OneFS 내장 관리 메뉴의 카탈로그(v3.89.0 · 시안 docs/design/isilon-onefs · 컨펌 2026-12-13).
 *
 * 사용자 요청: "아이실론 메뉴에 oneFS 메뉴와 동일한 메뉴 추가 — onefs 웹 페이지 들어가지 않고 내부에서 모든 동일한 기능".
 * 컨펌: ① 변경 작업을 넣고 한 번에 모두 구현 ② 위험 작업(네트워크 · 드라이브 · 업그레이드 · 도메인 · WORM · 장애 조치)도 조회와 변경 둘 다
 *       ③ 메뉴 위치(스토리지 › 아이실론 OneFS + 스토리지 현황 장비 상세의 진입 버튼) ④ 조회용 · 변경용 계정 분리.
 *
 * 이 파일은 **순수 데이터**다(네트워크 없음). 판정 · 요청 조립은 onefs/plan.js, 실행은 onefs/exec.js.
 *
 * 모양:
 *   그룹(GROUPS) 6개 → 메뉴(MENUS, OneFS 웹 화면의 항목) → 탭(tabs: 읽는 단위) → 동작(actions: 장비를 바꾸는 단위).
 *   탭: { key, label, get: [후보 경로…](버전 차이 — 앞에서부터 시도), list?: '응답에서 목록이 든 키', obj?: '객체가 든 키'(없으면 응답 전체),
 *         columns?: [{ f:'점 경로', l:'머리글', fmt? }](없거나 값이 하나도 없으면 화면이 스칼라 칸을 골라 그린다), id?: '행 식별 칸'(기본 'id'),
 *         zone?: true(액세스 존 쿼리를 붙인다), ask?: true(경로 인자가 필요 — 탐색기) }
 *   동작: { key, label, tab, kind, method, path, risk?, fields?, body?, note? }
 *     kind  create   — fields 로 본문을 만든다(POST)
 *           edit     — 행 하나의 스칼라 칸을 고친다(바꾼 칸만 PUT) · row:true
 *           delete   — 행 하나를 지운다(DELETE) · row:true
 *           settings — 객체 탭의 스칼라 칸을 고친다(바꾼 칸만 PUT)
 *           command  — 고정 본문(body) + fields(있으면)로 한 번 부른다(row:true 면 행 값으로 경로를 채운다)
 *     path  '{칸}' 은 행 값(row:true)이나 fields 값으로 채운다 — 값은 plan.js 가 검증하고 인코딩한다.
 *     risk  'danger' — 접속이 끊기거나 되돌릴 수 없거나 데이터에 닿는 작업. 확인 절차에 본인 OTP 를 더 묻는다(routes/api/isilonOnefs.js).
 *
 * ⚠ 정직 기록: 경로 · 필드 이름은 OneFS 9.x Platform API 에 대한 기억으로 적었다(storage/onefsCatalog.js 와 같은 처지) — 실장비로 확인하지 못했다.
 *   틀린 경로는 화면에 'HTTP 404' 등 장비 응답 그대로 나오고(지어내지 않는다), 목록 칸 이름이 다르면 화면이 응답의 스칼라 칸으로 대신 그린다.
 */

export const GROUPS = Object.freeze([
  { key: 'dashboard', label: '대시보드' },
  { key: 'cluster', label: '클러스터 관리' },
  { key: 'fs', label: '파일 시스템' },
  { key: 'protect', label: '데이터 보호' },
  { key: 'access', label: '액세스' },
  { key: 'protocols', label: '프로토콜' },
]);

const T = (key, label, get, more = {}) => ({ key, label, get: Array.isArray(get) ? get : [get], ...more });
const C = (f, l, fmt) => (fmt ? { f, l, fmt } : { f, l });
// 자주 쓰는 동작 모양
const editRow = (tab, path, label = '수정', more = {}) => ({ key: `${tab}.edit`, label, tab, kind: 'edit', row: true, method: 'PUT', path, ...more });
const delRow = (tab, path, label = '삭제', more = {}) => ({ key: `${tab}.delete`, label, tab, kind: 'delete', row: true, method: 'DELETE', path, ...more });
const settings = (tab, path, label = '설정 수정', more = {}) => ({ key: `${tab}.settings`, label, tab, kind: 'settings', method: 'PUT', path, ...more });
// v3.114.0(사용자 결정 2026-12-21 '권한 칸 모두 8진수'): 일반 수정 양식(행 수정 · 설정 수정)에서 8진수로 보이고 받는 권한 칸 — 이름 규칙으로 짐작하지 않고 동작마다 적는다.
//   웹은 '0644' 를 정수 420 으로 바꿔 보내고, plan 은 이 칸이 0 ~ 0o7777 정수인지 본다(글자 · 범위 밖 거부).
const SMB_PERM_OCTAL = Object.freeze(['directory_create_mask', 'directory_create_mode', 'file_create_mask', 'file_create_mode']);

/**
 * 필드: { k:'본문 키(점 경로 가능)', l:'라벨', t:'text'|'path'|'int'|'bool'|'select'|'list'|'secret'|'json', req?, opts?, ph?, def? }
 *   path   /ifs 로 시작하는 경로(.. 금지)   list  줄마다 하나 → 문자열 배열   json  객체 · 배열(고급 — 그대로 보낸다)
 *   secret 비밀(감사 · 로그 · 응답에 싣지 않는다 — 엣지로는 작업 1건에만 실어 보낸다)
 */
const ZONE_FIELD = { k: '@zone', l: '액세스 존', t: 'text', ph: 'System', q: 'zone' };

export const MENUS = Object.freeze([
  // ── 대시보드 ───────────────────────────────────────────────
  {
    key: 'overview', group: 'dashboard', label: '클러스터 개요', area: 'cluster',
    tabs: [
      // v3.108.0(시안 대조): 첫 탭 '노드 상태' 는 화면이 스토리지 수집 스냅샷(/summary)으로 그린다(시안 표 — 사용량 · HDD · SSD · In/Out · CPU).
      T('nodes', '노드 상태', ['/platform/3/cluster/nodes'], { list: 'nodes', id: 'lnn',
        columns: [C('lnn', '노드'), C('id', 'ID'), C('status.batterystatus.status', '배터리'), C('hardware.model', '모델'), C('hardware.serial_number', '시리얼'), C('state.readonly.status', '읽기 전용')] }),
      T('statfs', '용량', ['/platform/1/cluster/statfs']),
      T('config', '클러스터 정보', ['/platform/1/cluster/config']),
      // 숨은 탭(버튼 없음) — 클러스터 개요 카드 '연결 SMB · NFS'. 키 이름은 OneFS 9.x 통계 키에 대한 기억(실장비 미확인).
      T('clients', '연결 수', ['/platform/1/statistics/current?keys=node.clientstats.connected.smb,node.clientstats.connected.nfs&devid=all'], { list: 'stats', hidden: true,
        columns: [C('devid', '노드'), C('key', '키'), C('value', '값')] }),
    ],
    actions: [],
  },
  {
    key: 'events', group: 'dashboard', label: '이벤트 · 알림', area: 'events',
    tabs: [
      T('open', '미해결 이벤트', ['/platform/3/event/eventgroup-occurrences?resolved=false&limit=500', '/platform/1/event/eventgroup-occurrences?resolved=false&limit=500'],
        { list: 'eventgroups', columns: [C('id', 'ID'), C('severity', '심각도'), C('message', '내용'), C('time_noticed', '처음 본 때', 'epoch'), C('events', '건수'), C('ignore', '무시')] }),
      T('history', '이력', ['/platform/3/event/eventgroup-occurrences?resolved=true&limit=500', '/platform/1/event/eventgroup-occurrences?resolved=true&limit=500'],
        { list: 'eventgroups', columns: [C('id', 'ID'), C('severity', '심각도'), C('message', '내용'), C('time_noticed', '처음 본 때', 'epoch'), C('resolve_time', '해결한 때', 'epoch'), C('events', '건수')] }),
      T('channels', '알림 채널', ['/platform/3/event/channels'], { list: 'channels', columns: [C('name', '이름'), C('type', '종류'), C('enabled', '켜짐'), C('allowed_nodes', '노드')], id: 'name' }),
      T('alerts', '알림 규칙', ['/platform/3/event/alert-conditions'], { list: 'alert_conditions', columns: [C('name', '이름'), C('condition', '조건'), C('categories', '분류'), C('channels', '채널')], id: 'name' }),
      T('settings', '이벤트 설정', ['/platform/3/event/settings']),
    ],
    actions: [
      { key: 'open.resolve', label: '해결 처리', tab: 'open', kind: 'command', row: true, method: 'PUT', path: '/platform/3/event/eventgroup-occurrences/{id}', body: { resolved: true } },
      { key: 'open.ignore', label: '무시', tab: 'open', kind: 'command', row: true, method: 'PUT', path: '/platform/3/event/eventgroup-occurrences/{id}', body: { ignore: true } },
      { key: 'channels.create', label: '채널 만들기', tab: 'channels', kind: 'create', method: 'POST', path: '/platform/3/event/channels',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'type', l: '종류', t: 'select', opts: ['smtp', 'snmp', 'connectemc'], req: true }, { k: 'enabled', l: '켜기', t: 'bool', def: true },
          { k: 'parameters', l: '매개변수(JSON)', t: 'json', ph: '{"address":["ops@example.com"]}' }] },
      editRow('channels', '/platform/3/event/channels/{name}'), delRow('channels', '/platform/3/event/channels/{name}'),
      { key: 'alerts.create', label: '알림 규칙 만들기', tab: 'alerts', kind: 'create', method: 'POST', path: '/platform/3/event/alert-conditions',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'condition', l: '조건', t: 'select', opts: ['NEW', 'NEW EVENTS', 'ONGOING', 'SEVERITY INCREASE', 'SEVERITY DECREASE', 'RESOLVED'], req: true },
          { k: 'categories', l: '분류(줄마다)', t: 'list', ph: 'all' }, { k: 'channels', l: '채널(줄마다)', t: 'list', req: true }] },
      editRow('alerts', '/platform/3/event/alert-conditions/{name}'), delRow('alerts', '/platform/3/event/alert-conditions/{name}'),
      settings('settings', '/platform/3/event/settings'),
    ],
  },
  // ── 클러스터 관리 ─────────────────────────────────────────
  {
    key: 'hardware', group: 'cluster', label: '하드웨어 구성', area: 'hardware',
    tabs: [
      T('nodes', '노드 하드웨어', ['/platform/3/cluster/nodes'], { list: 'nodes', id: 'lnn', columns: [C('lnn', '노드'), C('hardware.model', '모델'), C('hardware.serial_number', '시리얼'), C('hardware.ram', '메모리', 'bytes')] }),
      T('drives', '드라이브', ['/platform/3/cluster/nodes/all/drives', '/platform/1/cluster/nodes/all/drives'], { list: 'nodes', flatten: 'drives', id: 'baynum',
        columns: [C('@lnn', '노드'), C('baynum', '베이'), C('lnum', 'LNUM'), C('ui_state', '상태'), C('media_type', '매체'), C('model', '모델'), C('serial', '시리얼'), C('firmware.current_firmware', '펌웨어')] }),
    ],
    actions: [
      { key: 'drives.smartfail', label: '스마트페일', tab: 'drives', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{@lnn}/drives/{baynum}/smartfail', body: {},
        note: '드라이브의 데이터를 다른 드라이브로 옮긴 뒤 빼냅니다 — 진행 중에 보호 수준이 낮아질 수 있습니다.' },
      { key: 'drives.stopfail', label: '스마트페일 중지', tab: 'drives', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{@lnn}/drives/{baynum}/stopfail', body: {} },
      { key: 'drives.add', label: '드라이브 추가', tab: 'drives', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{@lnn}/drives/{baynum}/add', body: {} },
      { key: 'drives.suspend', label: '일시 중지', tab: 'drives', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{@lnn}/drives/{baynum}/suspend', body: {} },
      { key: 'nodes.reboot', label: '노드 재시작', tab: 'nodes', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{lnn}/shutdown', body: { req: 'reboot' },
        note: '그 노드의 연결이 끊깁니다. 보호 수준이 노드 하나를 견디는지 먼저 확인하세요.' },
      { key: 'nodes.shutdown', label: '노드 종료', tab: 'nodes', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/3/cluster/nodes/{lnn}/shutdown', body: { req: 'shutdown' } },
    ],
  },
  {
    key: 'network', group: 'cluster', label: '네트워크 구성', area: 'network',
    tabs: [
      T('groupnets', '그룹넷', ['/platform/4/network/groupnets', '/platform/3/network/groupnets'], { list: 'groupnets', id: 'name', columns: [C('name', '이름'), C('dns_servers', 'DNS 서버'), C('dns_search', 'DNS 검색')] }),
      T('subnets', '서브넷', ['/platform/4/network/subnets', '/platform/3/network/subnets'], { list: 'subnets', columns: [C('id', 'ID'), C('groupnet', '그룹넷'), C('name', '이름'), C('prefixlen', '프리픽스'), C('gateway', '게이트웨이'), C('mtu', 'MTU')] }),
      T('pools', 'IP 풀 (SmartConnect)', ['/platform/4/network/pools', '/platform/3/network/pools'], { list: 'pools',
        columns: [C('id', 'ID'), C('groupnet', '그룹넷'), C('subnet', '서브넷'), C('name', '이름'), C('ranges', '범위', 'ranges'), C('sc_dns_zone', 'DNS 존'), C('access_zone', '액세스 존'), C('ifaces', '인터페이스', 'ifaces')] }),
      T('interfaces', '인터페이스', ['/platform/4/network/interfaces', '/platform/3/network/interfaces'], { list: 'interfaces', columns: [C('lnn', '노드'), C('name', '이름'), C('status', '상태'), C('type', '종류'), C('ip_addrs', 'IP')] }),
      T('dns', 'DNS 캐시 설정', ['/platform/3/network/dnscache']),
      T('external', '외부 네트워크 설정', ['/platform/3/network/external']),
    ],
    actions: [
      { key: 'pools.create', label: 'IP 풀 만들기', tab: 'pools', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/4/network/groupnets/{groupnet}/subnets/{subnet}/pools',
        fields: [{ k: 'groupnet', l: '그룹넷', t: 'text', req: true, def: 'groupnet0', pathOnly: true }, { k: 'subnet', l: '서브넷', t: 'text', req: true, def: 'subnet0', pathOnly: true },
          { k: 'name', l: '풀 이름', t: 'text', req: true }, { k: 'access_zone', l: '액세스 존', t: 'text', def: 'System' },
          { k: 'ranges', l: 'IP 범위(JSON)', t: 'json', ph: '[{"low":"10.0.0.10","high":"10.0.0.20"}]', req: true },
          { k: 'ifaces', l: '인터페이스(JSON)', t: 'json', ph: '[{"iface":"ext-1","lnn":1}]' }, { k: 'sc_dns_zone', l: 'SmartConnect DNS 존', t: 'text' }] },
      editRow('pools', '/platform/4/network/groupnets/{groupnet}/subnets/{subnet}/pools/{name}', '수정', { risk: 'danger', note: '이 풀로 붙은 클라이언트 연결이 끊길 수 있습니다.' }),
      delRow('pools', '/platform/4/network/groupnets/{groupnet}/subnets/{subnet}/pools/{name}', '삭제', { risk: 'danger' }),
      editRow('subnets', '/platform/4/network/groupnets/{groupnet}/subnets/{name}', '수정', { risk: 'danger' }),
      editRow('groupnets', '/platform/4/network/groupnets/{name}', '수정', { risk: 'danger' }),
      settings('dns', '/platform/3/network/dnscache', 'DNS 캐시 설정 수정', { risk: 'danger' }),
      settings('external', '/platform/3/network/external', '외부 네트워크 설정 수정', { risk: 'danger' }),
    ],
  },
  {
    key: 'jobs', group: 'cluster', label: '작업 운영 (Job Engine)', area: 'job',
    tabs: [
      T('jobs', '실행 · 대기 작업', ['/platform/1/job/jobs?limit=500'], { list: 'jobs', columns: [C('id', 'ID'), C('type', '종류'), C('state', '상태'), C('priority', '우선순위'), C('policy', '영향 정책'), C('start_time', '시작', 'epoch'), C('progress', '진행')] }),
      T('types', '작업 종류', ['/platform/1/job/types?limit=200'], { list: 'types', columns: [C('id', '종류'), C('enabled', '켜짐'), C('priority', '우선순위'), C('policy', '영향 정책'), C('schedule', '일정')] }),
      T('policies', '영향 정책', ['/platform/1/job/policies'], { list: 'policies', columns: [C('id', 'ID'), C('name', '이름'), C('description', '설명'), C('system', '기본')] }),
      T('reports', '최근 보고서', ['/platform/1/job/reports?limit=50'], { list: 'reports', columns: [C('job_id', '작업'), C('job_type', '종류'), C('phase', '단계'), C('time', '때', 'epoch')] }),
    ],
    actions: [
      { key: 'jobs.start', label: '작업 시작', tab: 'jobs', kind: 'create', method: 'POST', path: '/platform/1/job/jobs',
        fields: [{ k: 'type', l: '작업 종류', t: 'text', req: true, ph: 'SmartPools' }, { k: 'priority', l: '우선순위(1~10)', t: 'int' }, { k: 'policy', l: '영향 정책', t: 'select', opts: ['LOW', 'MEDIUM', 'HIGH', 'OFF_HOURS'] },
          { k: 'paths', l: '경로(줄마다 · 일부 작업만)', t: 'list' }] },
      { key: 'jobs.pause', label: '일시 정지', tab: 'jobs', kind: 'command', row: true, method: 'PUT', path: '/platform/1/job/jobs/{id}', body: { state: 'pause' } },
      { key: 'jobs.resume', label: '다시 시작', tab: 'jobs', kind: 'command', row: true, method: 'PUT', path: '/platform/1/job/jobs/{id}', body: { state: 'run' } },
      { key: 'jobs.cancel', label: '취소', tab: 'jobs', kind: 'command', row: true, method: 'PUT', path: '/platform/1/job/jobs/{id}', body: { state: 'cancel' } },
      editRow('types', '/platform/1/job/types/{id}', '종류 설정 수정'),
      editRow('policies', '/platform/1/job/policies/{id}'), delRow('policies', '/platform/1/job/policies/{id}'),
    ],
  },
  {
    key: 'license', group: 'cluster', label: '라이선스', area: 'license',
    tabs: [T('licenses', '라이선스', ['/platform/5/license/licenses', '/platform/1/license/licenses'], { list: 'licenses', id: 'name',
      columns: [C('name', '기능'), C('status', '상태'), C('expiration', '만료'), C('duration', '기간'), C('tiers', '등급')] })],
    actions: [
      { key: 'licenses.add', label: '라이선스 키 넣기', tab: 'licenses', kind: 'create', method: 'POST', path: '/platform/5/license/licenses',
        fields: [{ k: 'key', l: '라이선스 키', t: 'secret', req: true }] },
    ],
  },
  {
    key: 'upgrade', group: 'cluster', label: '업그레이드', area: 'upgrade',
    tabs: [
      T('cluster', '진행 상태', ['/platform/3/upgrade/cluster']),
      T('nodes', '노드별 버전', ['/platform/3/upgrade/cluster/nodes'], { list: 'nodes', id: 'lnn', columns: [C('lnn', '노드'), C('node_state', '상태'), C('onefs_version', 'OneFS'), C('upgrade_status', '업그레이드')] }),
      T('patches', '패치', ['/platform/3/upgrade/cluster/patch/patches'], { list: 'patches', columns: [C('id', 'ID'), C('name', '이름'), C('status', '상태'), C('description', '설명')] }),
    ],
    actions: [
      { key: 'cluster.upgrade', label: '업그레이드 시작', tab: 'cluster', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/3/upgrade/cluster/upgrade',
        fields: [{ k: 'install_image_path', l: '설치 이미지 경로', t: 'path', req: true, ph: '/ifs/data/OneFS_v9.x.tar.gz' }, { k: 'skip_optional', l: '선택 점검 건너뛰기', t: 'bool', def: false },
          { k: 'parallel', l: '병렬(노드 여러 대 동시)', t: 'bool', def: false }],
        note: '노드가 차례로 재시작합니다. 클라이언트 연결이 노드마다 끊깁니다.' },
      { key: 'cluster.commit', label: '업그레이드 확정', tab: 'cluster', kind: 'command', risk: 'danger', method: 'POST', path: '/platform/3/upgrade/cluster/commit', body: {}, note: '확정하면 되돌리기(롤백)를 할 수 없습니다.' },
      { key: 'cluster.rollback', label: '되돌리기(롤백)', tab: 'cluster', kind: 'command', risk: 'danger', method: 'POST', path: '/platform/3/upgrade/cluster/rollback', body: {} },
      { key: 'patches.install', label: '패치 설치', tab: 'patches', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/3/upgrade/cluster/patch/patches',
        fields: [{ k: 'patch', l: '패치 파일 경로', t: 'path', req: true }] },
      delRow('patches', '/platform/3/upgrade/cluster/patch/patches/{id}', '패치 제거', { risk: 'danger' }),
    ],
  },
  {
    key: 'healthcheck', group: 'cluster', label: '헬스체크', area: 'healthcheck',
    tabs: [
      T('checklists', '체크리스트', ['/platform/7/healthcheck/checklists', '/platform/3/healthcheck/checklists'], { list: 'checklists', columns: [C('id', 'ID'), C('description', '설명')] }),
      T('evaluations', '최근 평가', ['/platform/7/healthcheck/evaluations?limit=50', '/platform/3/healthcheck/evaluations?limit=50'], { list: 'evaluations',
        columns: [C('id', 'ID'), C('checklist_id', '체크리스트'), C('run_status', '실행'), C('overall_status', '결과'), C('start_time', '시작', 'epoch')] }),
      T('schedules', '일정', ['/platform/7/healthcheck/schedules'], { list: 'schedules', columns: [C('id', 'ID'), C('name', '이름'), C('checklist', '체크리스트'), C('schedule', '일정'), C('enabled', '켜짐')] }),
    ],
    actions: [
      { key: 'evaluations.run', label: '평가 실행', tab: 'evaluations', kind: 'create', method: 'POST', path: '/platform/7/healthcheck/evaluations',
        fields: [{ k: 'checklist_id', l: '체크리스트', t: 'text', req: true, ph: 'basic' }] },
      editRow('schedules', '/platform/7/healthcheck/schedules/{id}'), delRow('schedules', '/platform/7/healthcheck/schedules/{id}'),
    ],
  },
  {
    key: 'general', group: 'cluster', label: '일반 설정', area: null,
    tabs: [
      T('identity', '클러스터 이름 · 로그인 문구', ['/platform/3/cluster/identity']),
      T('time', '시각', ['/platform/3/cluster/time']),
      T('timezone', '시간대', ['/platform/3/cluster/timezone']),
      T('ntp', 'NTP 서버', ['/platform/3/protocols/ntp/servers'], { list: 'servers', columns: [C('id', 'ID'), C('name', '서버'), C('key', '키')] }),
      T('ntpset', 'NTP 설정', ['/platform/3/protocols/ntp/settings']),
      T('email', '메일(SMTP)', ['/platform/1/cluster/email']),
      T('snmp', 'SNMP', ['/platform/5/protocols/snmp/settings', '/platform/3/protocols/snmp/settings']),
    ],
    actions: [
      settings('identity', '/platform/3/cluster/identity', '이름 · 로그인 문구 수정'),
      { key: 'ntp.create', label: 'NTP 서버 추가', tab: 'ntp', kind: 'create', method: 'POST', path: '/platform/3/protocols/ntp/servers', fields: [{ k: 'name', l: '서버 주소', t: 'text', req: true }] },
      delRow('ntp', '/platform/3/protocols/ntp/servers/{id}'),
      settings('ntpset', '/platform/3/protocols/ntp/settings', 'NTP 설정 수정'),
      settings('timezone', '/platform/3/cluster/timezone', '시간대 수정'),
      settings('email', '/platform/1/cluster/email', '메일 설정 수정'),
      settings('snmp', '/platform/5/protocols/snmp/settings', 'SNMP 설정 수정'),
    ],
  },
  {
    key: 'audit', group: 'cluster', label: '감사', area: 'audit',
    tabs: [
      T('global', '전역 감사 설정', ['/platform/3/audit/settings/global', '/platform/1/audit/settings']),
      T('topics', '감사 주제', ['/platform/1/audit/topics'], { list: 'topics', columns: [C('id', 'ID'), C('name', '이름'), C('max_cached_messages', '캐시')] }),
    ],
    actions: [settings('global', '/platform/3/audit/settings/global', '감사 설정 수정')],
  },
  {
    key: 'certs', group: 'cluster', label: '인증서 · 키 관리', area: 'certificate',
    tabs: [
      T('server', '서버 인증서', ['/platform/4/certificate/server'], { list: 'certificates', columns: [C('id', 'ID'), C('name', '이름'), C('status', '상태'), C('not_after', '만료', 'epoch'), C('subject', '주체'), C('issuer', '발급자')] }),
      T('authority', '인증 기관', ['/platform/7/certificate/authority', '/platform/4/certificate/authority'], { list: 'certificates', columns: [C('id', 'ID'), C('name', '이름'), C('not_after', '만료', 'epoch'), C('subject', '주체')] }),
      T('kmip', 'KMIP 서버', ['/platform/7/keymanager/kmip/servers'], { list: 'servers', columns: [C('id', 'ID'), C('name', '이름'), C('host', '주소'), C('port', '포트')] }),
      T('kmset', '키 관리 설정', ['/platform/7/keymanager/settings']),
    ],
    actions: [
      { key: 'server.import', label: '인증서 가져오기', tab: 'server', kind: 'create', method: 'POST', path: '/platform/4/certificate/server',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'certificate_path', l: '인증서 파일 경로', t: 'path', req: true }, { k: 'certificate_key_path', l: '키 파일 경로', t: 'path', req: true },
          { k: 'certificate_key_password', l: '키 비밀번호', t: 'secret' }] },
      editRow('server', '/platform/4/certificate/server/{id}'), delRow('server', '/platform/4/certificate/server/{id}', '삭제', { risk: 'danger', note: '웹 관리 화면 · API 가 쓰는 인증서면 접속이 끊길 수 있습니다.' }),
      delRow('authority', '/platform/7/certificate/authority/{id}'),
      settings('kmset', '/platform/7/keymanager/settings', '키 관리 설정 수정', { risk: 'danger' }),
    ],
  },
  {
    key: 'hardening', group: 'cluster', label: '보안 강화 · IPMI', area: 'hardening',
    tabs: [
      T('state', '보안 강화 상태', ['/platform/6/hardening/state']),
      T('reports', '보안 강화 보고서', ['/platform/6/hardening/reports'], { list: 'reports', columns: [C('id', 'ID'), C('profile', '프로필'), C('state', '상태')] }),
      T('ipmi', 'IPMI 설정', ['/platform/10/ipmi/settings']),
      T('ipmicfg', 'IPMI 네트워크', ['/platform/10/ipmi/config/network']),
    ],
    actions: [
      { key: 'state.apply', label: '보안 강화 적용', tab: 'state', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/6/hardening/apply',
        fields: [{ k: 'profile', l: '프로필', t: 'select', opts: ['STIG'], req: true }], note: '서비스 설정이 대량으로 바뀝니다 — 되돌리기는 별도 작업입니다.' },
      { key: 'state.revert', label: '보안 강화 되돌리기', tab: 'state', kind: 'command', risk: 'danger', method: 'POST', path: '/platform/6/hardening/revert', body: {} },
      settings('ipmi', '/platform/10/ipmi/settings', 'IPMI 설정 수정', { risk: 'danger' }),
    ],
  },
  // ── 파일 시스템 ───────────────────────────────────────────
  {
    key: 'pools', group: 'fs', label: '스토리지 풀', area: 'capacity',
    tabs: [
      T('nodepools', '노드 풀', ['/platform/1/storagepool/nodepools'], { list: 'nodepools', columns: [C('id', 'ID'), C('name', '이름'), C('lnns', '노드'), C('protection_policy', '보호'), C('usage.used', '사용', 'bytes'), C('usage.total', '전체', 'bytes')] }),
      T('tiers', '티어', ['/platform/1/storagepool/tiers'], { list: 'tiers', columns: [C('id', 'ID'), C('name', '이름'), C('children', '노드 풀'), C('usage.used', '사용', 'bytes'), C('usage.total', '전체', 'bytes')] }),
      T('filepool', '파일 풀 정책', ['/platform/1/filepool/policies'], { list: 'policies', id: 'name', columns: [C('name', '이름'), C('description', '설명'), C('apply_order', '순서'), C('state', '상태')] }),
      T('default', '기본 파일 풀 정책', ['/platform/1/filepool/default-policy']),
      T('spsettings', 'SmartPools 설정', ['/platform/1/storagepool/settings']),
      T('cloud', 'CloudPools', ['/platform/3/cloud/pools'], { list: 'pools', id: 'name', columns: [C('name', '이름'), C('type', '종류'), C('accounts', '계정'), C('state', '상태')] }),
      T('cloudacc', 'CloudPools 계정', ['/platform/3/cloud/accounts'], { list: 'accounts', id: 'name', columns: [C('name', '이름'), C('type', '종류'), C('uri', '주소'), C('enabled', '켜짐')] }),
    ],
    actions: [
      { key: 'filepool.create', label: '파일 풀 정책 만들기', tab: 'filepool', kind: 'create', method: 'POST', path: '/platform/1/filepool/policies',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'description', l: '설명', t: 'text' }, { k: 'file_matching_pattern', l: '파일 조건(JSON)', t: 'json', req: true, ph: '{"or_criteria":[{"and_criteria":[{"type":"path","operator":"==","value":"/ifs/data/archive"}]}]}' },
          { k: 'actions', l: '동작(JSON)', t: 'json', req: true, ph: '[{"action_type":"set_data_access_pattern","action_param":"streaming"}]' }] },
      editRow('filepool', '/platform/1/filepool/policies/{name}'), delRow('filepool', '/platform/1/filepool/policies/{name}'),
      settings('default', '/platform/1/filepool/default-policy', '기본 정책 수정'),
      settings('spsettings', '/platform/1/storagepool/settings', 'SmartPools 설정 수정'),
      editRow('nodepools', '/platform/1/storagepool/nodepools/{id}'),
      { key: 'tiers.create', label: '티어 만들기', tab: 'tiers', kind: 'create', method: 'POST', path: '/platform/1/storagepool/tiers',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'children', l: '노드 풀(줄마다)', t: 'list' }] },
      delRow('tiers', '/platform/1/storagepool/tiers/{id}'),
      delRow('cloud', '/platform/3/cloud/pools/{name}', '삭제', { risk: 'danger' }),
    ],
  },
  {
    key: 'quotas', group: 'fs', label: 'SmartQuotas', area: 'quota',
    tabs: [
      T('quotas', '쿼터와 사용량', ['/platform/1/quota/quotas?limit=1000'], { list: 'quotas', zone: true,
        columns: [C('type', '유형'), C('path', '경로'), C('persona.name', '대상'), C('usage.fslogical', '사용', 'bytes'), C('usage.logical', '사용(논리)', 'bytes'), C('thresholds.hard', '하드 한도', 'bytes'),
          C('thresholds.soft', '소프트 한도', 'bytes'), C('thresholds.advisory', '권고 한도', 'bytes'), C('thresholds.hard_exceeded', '하드 초과'), C('enforced', '집행')] }),
      T('reports', '보고서', ['/platform/1/quota/reports?limit=50'], { list: 'reports', columns: [C('id', 'ID'), C('type', '종류'), C('time', '때', 'epoch'), C('generated', '만든 쪽')] }),
      T('notify', '기본 알림 규칙', ['/platform/1/quota/settings/notifications'], { list: 'notifications', columns: [C('id', 'ID'), C('condition', '조건'), C('threshold', '한도'), C('action_email_owner', '소유자 메일')] }),
      T('settings', '보고서 설정', ['/platform/1/quota/settings/reports']),
    ],
    actions: [
      { key: 'quotas.create', label: '쿼터 만들기', tab: 'quotas', kind: 'create', method: 'POST', path: '/platform/1/quota/quotas',
        fields: [ZONE_FIELD, { k: 'path', l: '경로', t: 'path', req: true }, { k: 'type', l: '유형', t: 'select', opts: ['directory', 'user', 'group', 'default-user', 'default-group'], req: true, def: 'directory' },
          { k: 'persona', l: '대상(사용자 · 그룹 쿼터 — JSON)', t: 'json', ph: '{"name":"DOM\\\\kim.j","type":"user"}' },
          { k: 'thresholds.hard', l: '하드 한도(바이트)', t: 'int' }, { k: 'thresholds.soft', l: '소프트 한도(바이트)', t: 'int' }, { k: 'thresholds.soft_grace', l: '소프트 유예(초)', t: 'int' },
          { k: 'thresholds.advisory', l: '권고 한도(바이트)', t: 'int' }, { k: 'include_snapshots', l: '스냅샷 포함', t: 'bool', def: false }, { k: 'thresholds_include_overhead', l: '보호 오버헤드 포함', t: 'bool', def: false },
          { k: 'enforced', l: '집행(끄면 집계만)', t: 'bool', def: true }] },
      editRow('quotas', '/platform/1/quota/quotas/{id}'),
      delRow('quotas', '/platform/1/quota/quotas/{id}'),
      { key: 'reports.create', label: '보고서 만들기', tab: 'reports', kind: 'command', method: 'POST', path: '/platform/1/quota/reports', body: {} },
      delRow('reports', '/platform/1/quota/reports/{id}'),
      settings('settings', '/platform/1/quota/settings/reports', '보고서 설정 수정'),
    ],
  },
  {
    key: 'explorer', group: 'fs', label: '파일 시스템 탐색기', area: 'file',
    tabs: [
      T('dir', '폴더', ['/namespace{path}?detail=size,owner,group,mode,last_modified,type&limit=1000'], { list: 'children', ask: 'path', id: 'name',
        columns: [C('name', '이름'), C('type', '종류'), C('size', '크기', 'bytes'), C('owner', '소유자'), C('group', '그룹'), C('mode', '권한'), C('last_modified', '수정', 'http-date')] }),
      T('acl', '권한(ACL)', ['/namespace{path}?acl'], { ask: 'path' }),
    ],
    actions: [
      { key: 'dir.mkdir', label: '폴더 만들기', tab: 'dir', kind: 'command', method: 'PUT', path: '/namespace{path}/{name}', headers: { 'x-isi-ifs-target-type': 'container' }, body: null,
        fields: [{ k: 'path', l: '안에 만들 폴더', t: 'path', req: true, pathOnly: true }, { k: 'name', l: '새 폴더 이름', t: 'text', req: true, pathOnly: true }] },
      { key: 'acl.set', label: '권한 설정', tab: 'acl', kind: 'create', method: 'PUT', path: '/namespace{path}?acl',
        fields: [{ k: 'path', l: '경로', t: 'path', req: true, pathOnly: true }, { k: 'owner', l: '소유자(JSON)', t: 'json', ph: '{"name":"root","type":"user"}' }, { k: 'group', l: '그룹(JSON)', t: 'json' },
          { k: 'mode', l: 'POSIX 권한(예: 0755)', t: 'text' }, { k: 'acl', l: 'ACL(JSON 배열)', t: 'json' }, { k: 'authoritative', l: '기준', t: 'select', opts: ['mode', 'acl'], def: 'acl' }] },
      { key: 'dir.delete', label: '삭제', tab: 'dir', kind: 'delete', row: true, risk: 'danger', method: 'DELETE', path: '/namespace{@path}/{name}',
        note: '파일 · 폴더를 지웁니다. 폴더는 비어 있어야 지워집니다(OneFS 가 거부하면 그 응답을 그대로 보여 줍니다). 스냅샷이 없으면 되돌릴 수 없습니다.' },
    ],
  },
  {
    key: 'dedupe', group: 'fs', label: '중복 제거', area: 'dedupe',
    tabs: [
      T('settings', '설정', ['/platform/1/dedupe/settings']),
      T('summary', '절감량', ['/platform/1/dedupe/dedupe-summary']),
      T('reports', '보고서', ['/platform/1/dedupe/reports?limit=20'], { list: 'reports', columns: [C('id', 'ID'), C('job_id', '작업'), C('start', '시작', 'epoch'), C('end', '끝', 'epoch'), C('summary', '요약')] }),
    ],
    actions: [settings('settings', '/platform/1/dedupe/settings', '대상 경로 · 설정 수정')],
  },
  {
    key: 'fssettings', group: 'fs', label: '파일 시스템 설정', area: 'filesystem',
    tabs: [
      T('settings', '접근 시각 · 문자 인코딩', ['/platform/1/filesystem/settings/access-time', '/platform/1/filesystem/settings']),
      T('encoding', '문자 인코딩', ['/platform/1/filesystem/settings/character-encodings']),
      T('fsa', '파일 시스템 분석(FSA)', ['/platform/1/fsa/settings', '/platform/3/fsa/settings']),
    ],
    actions: [
      settings('settings', '/platform/1/filesystem/settings/access-time', '접근 시각 설정 수정'),
      settings('encoding', '/platform/1/filesystem/settings/character-encodings', '문자 인코딩 수정', { risk: 'danger', note: '바꾸면 기존 파일 이름이 다르게 보일 수 있습니다.' }),
      settings('fsa', '/platform/1/fsa/settings', 'FSA 설정 수정'),
    ],
  },
  // ── 데이터 보호 ───────────────────────────────────────────
  {
    key: 'snapshots', group: 'protect', label: 'SnapshotIQ', area: 'snapshot',
    tabs: [
      T('snapshots', '스냅샷', ['/platform/1/snapshot/snapshots?limit=1000'], { list: 'snapshots',
        columns: [C('name', '이름'), C('path', '경로'), C('created', '만든 때', 'epoch'), C('expires', '만료', 'epoch'), C('size', '크기', 'bytes'), C('state', '상태'), C('schedule', '예약')] }),
      T('schedules', '예약', ['/platform/1/snapshot/schedules'], { list: 'schedules', columns: [C('name', '이름'), C('path', '경로'), C('schedule', '일정'), C('pattern', '이름 패턴'), C('duration', '보존(초)')] }),
      T('aliases', '별칭', ['/platform/1/snapshot/aliases'], { list: 'aliases', columns: [C('name', '이름'), C('target_name', '대상')] }),
      T('summary', '요약', ['/platform/1/snapshot/snapshots-summary']),
      T('settings', '설정', ['/platform/1/snapshot/settings']),
    ],
    actions: [
      { key: 'snapshots.create', label: '스냅샷 만들기', tab: 'snapshots', kind: 'create', method: 'POST', path: '/platform/1/snapshot/snapshots',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'path', l: '경로', t: 'path', req: true }, { k: 'expires', l: '만료(유닉스 초 — 비우면 만료 없음)', t: 'int' }, { k: 'alias', l: '별칭', t: 'text' }] },
      editRow('snapshots', '/platform/1/snapshot/snapshots/{id}'), delRow('snapshots', '/platform/1/snapshot/snapshots/{id}'),
      { key: 'schedules.create', label: '예약 만들기', tab: 'schedules', kind: 'create', method: 'POST', path: '/platform/1/snapshot/schedules',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'path', l: '경로', t: 'path', req: true }, { k: 'schedule', l: '일정(OneFS 문장)', t: 'text', req: true, ph: 'every day at 01:00' },
          { k: 'pattern', l: '이름 패턴', t: 'text', req: true, ph: 'daily_%Y-%m-%d' }, { k: 'duration', l: '보존(초)', t: 'int' }] },
      editRow('schedules', '/platform/1/snapshot/schedules/{id}'), delRow('schedules', '/platform/1/snapshot/schedules/{id}'),
      settings('settings', '/platform/1/snapshot/settings'),
    ],
  },
  {
    key: 'synciq', group: 'protect', label: 'SyncIQ', area: 'synciq',
    tabs: [
      T('policies', '복제 정책', ['/platform/1/sync/policies'], { list: 'policies', id: 'name',
        columns: [C('name', '이름'), C('enabled', '켜짐'), C('source_root_path', '원본'), C('target_host', '대상 주소'), C('target_path', '대상 경로'), C('schedule', '일정'), C('last_job_state', '마지막 상태'), C('last_success', '마지막 성공', 'epoch')] }),
      T('jobs', '실행 중', ['/platform/1/sync/jobs'], { list: 'jobs', columns: [C('id', 'ID'), C('policy.name', '정책'), C('state', '상태'), C('action', '동작'), C('start_time', '시작', 'epoch')] }),
      T('reports', '보고서', ['/platform/1/sync/reports?limit=50'], { list: 'reports', columns: [C('policy_name', '정책'), C('state', '상태'), C('start_time', '시작', 'epoch'), C('end_time', '끝', 'epoch'), C('total_files', '파일'), C('total_network_bytes', '전송', 'bytes')] }),
      T('targets', '로컬 대상', ['/platform/1/sync/target/policies'], { list: 'policies', columns: [C('id', 'ID'), C('name', '이름'), C('source_host', '원본 주소'), C('target_path', '경로'), C('failover_failback_state', '장애 조치 상태')] }),
      T('settings', '설정', ['/platform/3/sync/settings', '/platform/1/sync/settings']),
    ],
    actions: [
      { key: 'policies.create', label: '정책 만들기', tab: 'policies', kind: 'create', method: 'POST', path: '/platform/1/sync/policies',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'action', l: '동작', t: 'select', opts: ['sync', 'copy'], req: true, def: 'sync' }, { k: 'source_root_path', l: '원본 경로', t: 'path', req: true },
          { k: 'target_host', l: '대상 클러스터 주소', t: 'text', req: true }, { k: 'target_path', l: '대상 경로', t: 'path', req: true }, { k: 'schedule', l: '일정(비우면 수동)', t: 'text', ph: 'every day at 02:00' },
          { k: 'enabled', l: '켜기', t: 'bool', def: true }] },
      editRow('policies', '/platform/1/sync/policies/{name}'), delRow('policies', '/platform/1/sync/policies/{name}'),
      { key: 'policies.run', label: '지금 실행', tab: 'policies', kind: 'command', row: true, method: 'POST', path: '/platform/1/sync/jobs', body: { action: 'run' }, bodyFromRow: { id: 'name' } },
      { key: 'policies.resync', label: '재동기화 준비(failback)', tab: 'policies', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/1/sync/jobs', body: { action: 'resync_prep' }, bodyFromRow: { id: 'name' },
        note: '원본 쪽을 읽기 전용 복제 대상으로 바꾸는 준비 작업입니다.' },
      { key: 'targets.allow_write', label: '장애 조치(쓰기 허용)', tab: 'targets', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/1/sync/jobs', body: { action: 'allow_write' }, bodyFromRow: { id: 'name' },
        note: '대상 쪽 데이터를 쓰기 가능하게 엽니다 — 원본과 갈라지기 시작합니다.' },
      { key: 'targets.allow_write_revert', label: '장애 조치 되돌리기', tab: 'targets', kind: 'command', row: true, risk: 'danger', method: 'POST', path: '/platform/1/sync/jobs', body: { action: 'allow_write_revert' }, bodyFromRow: { id: 'name' } },
      { key: 'jobs.cancel', label: '취소', tab: 'jobs', kind: 'command', row: true, method: 'PUT', path: '/platform/1/sync/jobs/{id}', body: { state: 'canceled' } },
      settings('settings', '/platform/3/sync/settings'),
    ],
  },
  {
    key: 'ndmp', group: 'protect', label: 'NDMP 백업', area: null,
    tabs: [
      T('sessions', '세션', ['/platform/4/protocols/ndmp/sessions', '/platform/3/protocols/ndmp/sessions'], { list: 'sessions', columns: [C('id', 'ID'), C('data_state', '데이터'), C('mover_state', '이동'), C('client_ip', '클라이언트'), C('data_bytes_moved', '옮긴 양', 'bytes')] }),
      T('devices', '백업 장치', ['/platform/3/protocols/ndmp/diagnostics', '/platform/3/protocols/ndmp/contexts/backup'], { list: 'contexts', columns: [C('id', 'ID'), C('filesystem', '파일 시스템'), C('level', '레벨')] }),
      T('settings', 'NDMP 설정', ['/platform/3/protocols/ndmp/settings/global']),
      T('users', 'NDMP 사용자', ['/platform/3/protocols/ndmp/users'], { list: 'users', id: 'name', columns: [C('name', '이름'), C('id', 'ID')] }),
    ],
    actions: [
      settings('settings', '/platform/3/protocols/ndmp/settings/global', 'NDMP 설정 수정'),
      { key: 'users.create', label: 'NDMP 사용자 만들기', tab: 'users', kind: 'create', method: 'POST', path: '/platform/3/protocols/ndmp/users',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'password', l: '비밀번호', t: 'secret', req: true }] },
      delRow('users', '/platform/3/protocols/ndmp/users/{name}'),
      delRow('sessions', '/platform/4/protocols/ndmp/sessions/{id}', '세션 끊기', { risk: 'danger' }),
    ],
  },
  {
    key: 'antivirus', group: 'protect', label: '안티바이러스', area: 'antivirus',
    tabs: [
      T('settings', '설정', ['/platform/3/antivirus/settings']),
      T('servers', '검사 서버', ['/platform/3/antivirus/servers'], { list: 'servers', columns: [C('id', 'ID'), C('url', '주소'), C('enabled', '켜짐'), C('description', '설명')] }),
      T('policies', '검사 정책', ['/platform/3/antivirus/policies'], { list: 'policies', id: 'name', columns: [C('name', '이름'), C('enabled', '켜짐'), C('paths', '경로'), C('schedule', '일정')] }),
      T('quarantine', '격리', ['/platform/3/antivirus/reports/threats?limit=200'], { list: 'reports', columns: [C('file', '파일'), C('threat', '위협'), C('remediation', '조치'), C('time', '때')] }),
    ],
    actions: [
      settings('settings', '/platform/3/antivirus/settings'),
      { key: 'servers.create', label: '검사 서버 추가', tab: 'servers', kind: 'create', method: 'POST', path: '/platform/3/antivirus/servers',
        fields: [{ k: 'url', l: '주소(icap://…)', t: 'text', req: true }, { k: 'description', l: '설명', t: 'text' }, { k: 'enabled', l: '켜기', t: 'bool', def: true }] },
      editRow('servers', '/platform/3/antivirus/servers/{id}'), delRow('servers', '/platform/3/antivirus/servers/{id}'),
      { key: 'policies.create', label: '검사 정책 만들기', tab: 'policies', kind: 'create', method: 'POST', path: '/platform/3/antivirus/policies',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'paths', l: '경로(줄마다)', t: 'list', req: true }, { k: 'schedule', l: '일정', t: 'text' }, { k: 'enabled', l: '켜기', t: 'bool', def: true }] },
      editRow('policies', '/platform/3/antivirus/policies/{name}'), delRow('policies', '/platform/3/antivirus/policies/{name}'),
    ],
  },
  {
    key: 'smartlock', group: 'protect', label: 'SmartLock', area: 'worm',
    tabs: [
      T('domains', 'WORM 도메인', ['/platform/1/worm/domains'], { list: 'domains',
        columns: [C('id', 'ID'), C('path', '경로'), C('type', '종류'), C('default_retention', '기본 보존'), C('min_retention', '최소'), C('max_retention', '최대'), C('autocommit_offset', '자동 확정(초)')] }),
      T('settings', '설정 · 컴플라이언스 시계', ['/platform/1/worm/settings']),
    ],
    actions: [
      { key: 'domains.create', label: 'WORM 도메인 만들기', tab: 'domains', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/1/worm/domains',
        fields: [{ k: 'path', l: '경로(비어 있는 폴더)', t: 'path', req: true }, { k: 'type', l: '종류', t: 'select', opts: ['enterprise', 'compliance'], req: true, def: 'enterprise' },
          { k: 'default_retention', l: '기본 보존(JSON)', t: 'json', ph: '{"years":1}' }, { k: 'autocommit_offset', l: '자동 확정(초)', t: 'int' }],
        note: '도메인 안 파일은 보존 기간 동안 지우거나 고칠 수 없습니다. compliance 종류는 관리자도 지울 수 없습니다 — 되돌릴 수 없습니다.' },
      editRow('domains', '/platform/1/worm/domains/{id}', '수정', { risk: 'danger' }),
      settings('settings', '/platform/1/worm/settings', '설정 수정', { risk: 'danger' }),
    ],
  },
  // ── 액세스 ─────────────────────────────────────────────────
  {
    key: 'zones', group: 'access', label: '액세스 존', area: 'zones',
    tabs: [T('zones', '액세스 존', ['/platform/1/zones'], { list: 'zones', id: 'name',
      columns: [C('name', '이름'), C('zone_id', 'ID'), C('path', '기본 경로'), C('auth_providers', '인증 공급자'), C('groupnet', '그룹넷'), C('system', '기본')] })],
    actions: [
      { key: 'zones.create', label: '존 만들기', tab: 'zones', kind: 'create', method: 'POST', path: '/platform/1/zones',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'path', l: '기본 경로', t: 'path', req: true }, { k: 'auth_providers', l: '인증 공급자(줄마다)', t: 'list' },
          { k: 'groupnet', l: '그룹넷', t: 'text', def: 'groupnet0' }, { k: 'create_path', l: '경로가 없으면 만든다', t: 'bool', def: false }] },
      editRow('zones', '/platform/1/zones/{name}'), delRow('zones', '/platform/1/zones/{name}', '삭제', { risk: 'danger' }),
    ],
  },
  {
    key: 'authp', group: 'access', label: '인증 공급자', area: 'auth',
    tabs: [
      T('summary', '공급자 요약', ['/platform/1/auth/providers/summary'], { list: 'provider_instances', id: 'name', columns: [C('name', '이름'), C('type', '종류'), C('status', '상태'), C('active_server', '연결 서버'), C('zone_name', '존')] }),
      T('ads', 'Active Directory', ['/platform/3/auth/providers/ads', '/platform/1/auth/providers/ads'], { list: 'ads', columns: [C('id', 'ID'), C('name', '도메인'), C('status', '상태'), C('machine_account', '컴퓨터 계정'), C('site', '사이트')] }),
      T('ldap', 'LDAP', ['/platform/3/auth/providers/ldap', '/platform/1/auth/providers/ldap'], { list: 'ldap', columns: [C('id', 'ID'), C('name', '이름'), C('server_uris', '서버'), C('base_dn', 'Base DN'), C('status', '상태')] }),
      T('local', '로컬', ['/platform/1/auth/providers/local'], { list: 'local', columns: [C('id', 'ID'), C('name', '이름'), C('zone_name', '존')] }),
      T('file', '파일', ['/platform/1/auth/providers/file'], { list: 'file', columns: [C('id', 'ID'), C('name', '이름'), C('status', '상태'), C('password_file', '암호 파일'), C('group_file', '그룹 파일')] }),
      T('global', '인증 전역 설정', ['/platform/1/auth/settings/global']),
    ],
    actions: [
      { key: 'ads.join', label: 'AD 도메인 가입', tab: 'ads', kind: 'create', risk: 'danger', method: 'POST', path: '/platform/3/auth/providers/ads',
        fields: [{ k: 'name', l: '도메인', t: 'text', req: true, ph: 'corp.example.com' }, { k: 'user', l: '가입 계정', t: 'text', req: true }, { k: 'password', l: '가입 계정 비밀번호', t: 'secret', req: true },
          { k: 'groupnet', l: '그룹넷', t: 'text', def: 'groupnet0' }, { k: 'organizational_unit', l: 'OU', t: 'text' }] },
      delRow('ads', '/platform/3/auth/providers/ads/{id}', '도메인 탈퇴', { risk: 'danger', note: '이 도메인 계정으로 붙은 SMB 사용자가 접속하지 못하게 됩니다.' }),
      editRow('ads', '/platform/3/auth/providers/ads/{id}', '수정', { risk: 'danger' }),
      { key: 'ldap.create', label: 'LDAP 공급자 만들기', tab: 'ldap', kind: 'create', method: 'POST', path: '/platform/3/auth/providers/ldap',
        fields: [{ k: 'name', l: '이름', t: 'text', req: true }, { k: 'server_uris', l: '서버(줄마다 ldap://…)', t: 'list', req: true }, { k: 'base_dn', l: 'Base DN', t: 'text', req: true },
          { k: 'bind_dn', l: 'Bind DN', t: 'text' }, { k: 'bind_password', l: 'Bind 비밀번호', t: 'secret' }] },
      editRow('ldap', '/platform/3/auth/providers/ldap/{id}', '수정', { risk: 'danger' }), delRow('ldap', '/platform/3/auth/providers/ldap/{id}', '삭제', { risk: 'danger' }),
      settings('global', '/platform/1/auth/settings/global', '인증 전역 설정 수정', { risk: 'danger' }),
    ],
  },
  {
    key: 'users', group: 'access', label: '사용자 · 그룹 · 역할', area: 'users',
    tabs: [
      T('users', '로컬 사용자', ['/platform/1/auth/users?limit=1000&provider=local'], { list: 'users', id: 'name', zone: true,
        columns: [C('name', '이름'), C('uid.id', 'UID'), C('enabled', '켜짐'), C('email', '메일'), C('home_directory', '홈'), C('primary_group_sid.name', '기본 그룹')] }),
      T('groups', '로컬 그룹', ['/platform/1/auth/groups?limit=1000&provider=local'], { list: 'groups', id: 'name', zone: true, columns: [C('name', '이름'), C('gid.id', 'GID'), C('sid.id', 'SID')] }),
      T('roles', '관리 역할(RBAC)', ['/platform/1/auth/roles?limit=200'], { list: 'roles', id: 'id', columns: [C('id', 'ID'), C('name', '이름'), C('description', '설명'), C('members', '구성원', 'personas')] }),
    ],
    actions: [
      { key: 'users.create', label: '로컬 사용자 만들기', tab: 'users', kind: 'create', method: 'POST', path: '/platform/1/auth/users',
        fields: [ZONE_FIELD, { k: 'name', l: '이름', t: 'text', req: true }, { k: 'password', l: '비밀번호', t: 'secret', req: true }, { k: 'email', l: '메일', t: 'text' },
          { k: 'home_directory', l: '홈 폴더', t: 'path' }, { k: 'enabled', l: '켜기', t: 'bool', def: true }] },
      editRow('users', '/platform/1/auth/users/{name}'), delRow('users', '/platform/1/auth/users/{name}'),
      { key: 'users.password', label: '비밀번호 바꾸기', tab: 'users', kind: 'command', row: true, risk: 'danger', method: 'PUT', path: '/platform/1/auth/users/{name}', body: {},
        fields: [{ k: 'password', l: '새 비밀번호', t: 'secret', req: true }] },
      { key: 'groups.create', label: '로컬 그룹 만들기', tab: 'groups', kind: 'create', method: 'POST', path: '/platform/1/auth/groups',
        fields: [ZONE_FIELD, { k: 'name', l: '이름', t: 'text', req: true }] },
      delRow('groups', '/platform/1/auth/groups/{name}'),
      { key: 'groups.add', label: '구성원 추가', tab: 'groups', kind: 'command', row: true, method: 'POST', path: '/platform/1/auth/groups/{name}/members', body: {},
        fields: [{ k: 'name', l: '사용자 이름', t: 'text', req: true }, { k: 'type', l: '종류', t: 'select', opts: ['user', 'group'], def: 'user' }] },
      { key: 'roles.add', label: '역할 구성원 추가', tab: 'roles', kind: 'command', row: true, risk: 'danger', note: '관리 권한을 주는 작업입니다.', method: 'POST', path: '/platform/1/auth/roles/{id}/members', body: {},
        fields: [{ k: 'name', l: '사용자 · 그룹 이름', t: 'text', req: true }, { k: 'type', l: '종류', t: 'select', opts: ['user', 'group'], def: 'user' }] },
      { key: 'roles.remove', label: '역할 구성원 빼기', tab: 'roles', kind: 'command', row: true, risk: 'danger', method: 'DELETE', path: '/platform/1/auth/roles/{id}/members/{member}', body: null,
        fields: [{ k: 'member', l: '뺄 구성원(UID:… 또는 이름)', t: 'text', req: true, pathOnly: true }] },
    ],
  },
  // ── 프로토콜 ───────────────────────────────────────────────
  {
    key: 'smb', group: 'protocols', label: 'Windows 공유 (SMB)', area: 'smb',
    tabs: [
      T('shares', '공유', ['/platform/1/protocols/smb/shares?limit=1000'], { list: 'shares', zone: true,
        columns: [C('name', '공유 이름'), C('path', '경로'), C('description', '설명'), C('permissions', '권한', 'smbperms'), C('access_based_enumeration', 'ABE'), C('browsable', '목록 표시')] }),
      T('global', '전역 설정', ['/platform/1/protocols/smb/settings/global']),
      T('sessions', '연결', ['/platform/1/protocols/smb/sessions?limit=1000'], { list: 'sessions', columns: [C('computer', '컴퓨터'), C('user', '사용자'), C('client_type', '클라이언트'), C('active_time', '연결 시간(초)'), C('openfiles', '연 파일')] }),
      T('openfiles', '열린 파일', ['/platform/1/protocols/smb/openfiles?limit=1000'], { list: 'openfiles', columns: [C('id', 'ID'), C('file', '파일'), C('user', '사용자'), C('permissions', '권한'), C('locks', '잠금')] }),
      T('defaults', '공유 기본값', ['/platform/1/protocols/smb/settings/share']),
    ],
    actions: [
      { key: 'shares.create', label: '공유 만들기', tab: 'shares', kind: 'create', method: 'POST', path: '/platform/1/protocols/smb/shares',
        // v3.108.0 시안 ②(Change.dc.html) 순서: 이름 · 경로 · 폴더 만들기(켬) · 설명 · 존 · 권한(사용자 · 그룹 목록 편집기) — 고급은 접어 둔다(건드리지 않으면 보내지 않음).
        fields: [{ k: 'name', l: '공유 이름', t: 'text', req: true }, { k: 'path', l: '경로', t: 'path', req: true }, { k: 'create_path', l: '경로에 폴더가 없으면 만든다', t: 'bool', def: true },
          { k: 'description', l: '설명', t: 'text' }, ZONE_FIELD,
          { k: 'permissions', l: '권한', t: 'json', ui: 'smbperms', ph: '[{"permission":"full","permission_type":"allow","trustee":{"name":"Everyone","type":"wellknown"}}]' },
          // 시안 ② '고급 설정(디렉터리 생성 마스크 · 호스트 제한 · 오플록 등)' — 그 순서로 앞에 둔다(마스크는 8진수 글자 '0700' 으로 받아 OneFS API 가 받는 정수 448 로 보낸다 — plan 'octal' · 웹 수정 양식도 8진수)
          { k: 'directory_create_mask', l: '디렉터리 생성 마스크', t: 'octal', ph: '0700 (8진수)', adv: true },
          { k: 'host_acl', l: '호스트 제한', t: 'list', ph: 'allow:10.0.0.0/8\ndeny:ALL', adv: true },
          { k: 'oplocks', l: '오플록', t: 'bool', def: true, adv: true },
          { k: 'browsable', l: '목록 표시', t: 'bool', def: true, adv: true }, { k: 'access_based_enumeration', l: '권한 기준 목록(ABE)', t: 'bool', def: false, adv: true }] },
      editRow('shares', '/platform/1/protocols/smb/shares/{id}', '수정', { octal: SMB_PERM_OCTAL }), delRow('shares', '/platform/1/protocols/smb/shares/{id}'),
      delRow('sessions', '/platform/1/protocols/smb/sessions/{computer}/{user}', '연결 끊기'),
      delRow('openfiles', '/platform/1/protocols/smb/openfiles/{id}', '파일 닫기'),
      settings('global', '/platform/1/protocols/smb/settings/global', '전역 설정 수정'),
      settings('defaults', '/platform/1/protocols/smb/settings/share', '공유 기본값 수정', { octal: SMB_PERM_OCTAL }),
    ],
  },
  {
    key: 'nfs', group: 'protocols', label: 'UNIX 공유 (NFS)', area: 'nfs',
    tabs: [
      T('exports', '내보내기', ['/platform/2/protocols/nfs/exports?limit=1000', '/platform/1/protocols/nfs/exports?limit=1000'], { list: 'exports', zone: true,
        columns: [C('id', 'ID'), C('paths', '경로'), C('description', '설명'), C('clients', '클라이언트'), C('read_only_clients', '읽기 전용'), C('root_clients', 'root 클라이언트'), C('read_only', '읽기 전용 전체')] }),
      T('aliases', '별칭', ['/platform/2/protocols/nfs/aliases'], { list: 'aliases', zone: true, columns: [C('name', '이름'), C('path', '경로'), C('health', '상태')] }),
      T('global', '전역 설정', ['/platform/2/protocols/nfs/settings/global']),
      T('defaults', '내보내기 기본값', ['/platform/2/protocols/nfs/settings/export']),
    ],
    actions: [
      { key: 'exports.create', label: '내보내기 만들기', tab: 'exports', kind: 'create', method: 'POST', path: '/platform/2/protocols/nfs/exports',
        fields: [ZONE_FIELD, { k: 'paths', l: '경로(줄마다)', t: 'list', req: true }, { k: 'description', l: '설명', t: 'text' }, { k: 'clients', l: '클라이언트(줄마다)', t: 'list' },
          { k: 'read_only_clients', l: '읽기 전용 클라이언트(줄마다)', t: 'list' }, { k: 'root_clients', l: 'root 클라이언트(줄마다)', t: 'list' }, { k: 'read_only', l: '전체 읽기 전용', t: 'bool', def: false }] },
      editRow('exports', '/platform/2/protocols/nfs/exports/{id}'), delRow('exports', '/platform/2/protocols/nfs/exports/{id}'),
      { key: 'aliases.create', label: '별칭 만들기', tab: 'aliases', kind: 'create', method: 'POST', path: '/platform/2/protocols/nfs/aliases',
        fields: [ZONE_FIELD, { k: 'name', l: '이름(/로 시작)', t: 'text', req: true }, { k: 'path', l: '경로', t: 'path', req: true }] },
      delRow('aliases', '/platform/2/protocols/nfs/aliases/{name}'),
      settings('global', '/platform/2/protocols/nfs/settings/global', '전역 설정 수정'),
      settings('defaults', '/platform/2/protocols/nfs/settings/export', '내보내기 기본값 수정'),
    ],
  },
  {
    key: 's3', group: 'protocols', label: '객체 스토리지 (S3)', area: 's3',
    tabs: [
      T('buckets', '버킷', ['/platform/10/protocols/s3/buckets'], { list: 'buckets', zone: true, columns: [C('id', 'ID'), C('name', '이름'), C('path', '경로'), C('owner', '소유자'), C('object_acl_policy', 'ACL 정책')] }),
      T('global', '전역 설정', ['/platform/10/protocols/s3/settings/global']),
      T('zone', '존 설정', ['/platform/10/protocols/s3/settings/zone']),
    ],
    actions: [
      { key: 'buckets.create', label: '버킷 만들기', tab: 'buckets', kind: 'create', method: 'POST', path: '/platform/10/protocols/s3/buckets',
        fields: [ZONE_FIELD, { k: 'name', l: '이름', t: 'text', req: true }, { k: 'path', l: '경로', t: 'path', req: true }, { k: 'owner', l: '소유자', t: 'text', req: true }, { k: 'create_path', l: '경로가 없으면 만든다', t: 'bool', def: false }] },
      editRow('buckets', '/platform/10/protocols/s3/buckets/{id}'), delRow('buckets', '/platform/10/protocols/s3/buckets/{id}'),
      settings('global', '/platform/10/protocols/s3/settings/global', '전역 설정 수정'),
      settings('zone', '/platform/10/protocols/s3/settings/zone', '존 설정 수정', { octal: ['bucket_directory_create_mode'] }),
    ],
  },
  {
    key: 'hdfs', group: 'protocols', label: 'Hadoop (HDFS)', area: 'hdfs',
    tabs: [
      T('settings', 'HDFS 설정', ['/platform/1/protocols/hdfs/settings'], { zone: true }),
      T('racks', '랙', ['/platform/1/protocols/hdfs/racks'], { list: 'racks', id: 'name', zone: true, columns: [C('name', '이름'), C('client_ip_ranges', '클라이언트 IP'), C('ip_pools', 'IP 풀')] }),
      T('proxyusers', '프록시 사용자', ['/platform/1/protocols/hdfs/proxyusers'], { list: 'proxyusers', id: 'name', zone: true, columns: [C('name', '이름'), C('members', '구성원', 'personas')] }),
    ],
    actions: [
      settings('settings', '/platform/1/protocols/hdfs/settings', 'HDFS 설정 수정'),
      { key: 'racks.create', label: '랙 만들기', tab: 'racks', kind: 'create', method: 'POST', path: '/platform/1/protocols/hdfs/racks',
        fields: [ZONE_FIELD, { k: 'name', l: '이름(/로 시작)', t: 'text', req: true }, { k: 'client_ip_ranges', l: '클라이언트 IP 범위(JSON)', t: 'json' }, { k: 'ip_pools', l: 'IP 풀(줄마다)', t: 'list' }] },
      delRow('racks', '/platform/1/protocols/hdfs/racks/{name}'),
      { key: 'proxyusers.create', label: '프록시 사용자 만들기', tab: 'proxyusers', kind: 'create', method: 'POST', path: '/platform/1/protocols/hdfs/proxyusers',
        fields: [ZONE_FIELD, { k: 'name', l: '이름', t: 'text', req: true }] },
      delRow('proxyusers', '/platform/1/protocols/hdfs/proxyusers/{name}'),
    ],
  },
  {
    key: 'ftphttp', group: 'protocols', label: 'FTP · HTTP', area: null,
    tabs: [
      T('ftp', 'FTP 설정', ['/platform/3/protocols/ftp/settings', '/platform/1/protocols/ftp/settings']),
      T('http', 'HTTP 설정', ['/platform/3/protocols/http/settings', '/platform/1/protocols/http/settings']),
    ],
    actions: [
      // 사용자 결정(2026-12-21 반증 4차 D3 'FTP umask 도 8진수'): umask 두 칸도 8진수로 보이고 받는다.
      //   정직 기록 — 칸 이름은 OneFS 9.x 에 대한 기억이고 실장비 · 문서로 확인하지 못했다(이름이 다르면 효과가 없을 뿐 — 그 칸은 예전처럼 수 칸).
      settings('ftp', '/platform/3/protocols/ftp/settings', 'FTP 설정 수정', { octal: ['local_umask', 'anon_umask'] }),
      settings('http', '/platform/3/protocols/http/settings', 'HTTP 설정 수정', { risk: 'danger', note: 'HTTP 서비스 설정이 웹 관리 화면 접속에 닿을 수 있습니다.' }),
    ],
  },
]);

/** 메뉴 하나(없으면 null). */
export function menuByKey(key) { return MENUS.find((m) => m.key === key) || null; }
export function tabOf(menu, tabKey) { return menu?.tabs.find((t) => t.key === tabKey) || null; }
export function actionOf(menu, actionKey) { return menu?.actions.find((a) => a.key === actionKey) || null; }

/** 화면에 내려 줄 카탈로그(경로 · 고정 본문은 싣지 않는다 — 화면이 쓸 모양만). */
export function catalogView() {
  return {
    groups: GROUPS.map((g) => ({ ...g })),
    menus: MENUS.map((m) => ({
      key: m.key, group: m.group, label: m.label, area: m.area || null,
      tabs: m.tabs.map((t) => ({ key: t.key, label: t.label, list: t.list || null, columns: t.columns || null, id: t.id || 'id', zone: !!t.zone, ask: t.ask || null, flatten: t.flatten || null, hidden: !!t.hidden })),
      actions: m.actions.map((a) => ({
        key: a.key, label: a.label, tab: a.tab, kind: a.kind, row: !!a.row, risk: a.risk === 'danger' ? 'danger' : 'normal', note: a.note || null,
        octal: Array.isArray(a.octal) ? [...a.octal] : null,
        fields: (a.fields || []).map((f) => ({ k: f.k, l: f.l, t: f.t, req: !!f.req, opts: f.opts || null, ph: f.ph || null, def: f.def ?? null, pathOnly: !!f.pathOnly, ui: f.ui || null, adv: !!f.adv, q: f.q || null })),
      })),
    })),
  };
}
