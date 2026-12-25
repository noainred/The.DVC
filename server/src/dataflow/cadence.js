/**
 * dataflow/cadence.js — 포탈 사이 경로마다 **주기 선언**(순수 · 표).
 *
 * ── 왜 ───────────────────────────────────────────────────────────────────
 * 예전 '낡음' 은 관측 간격으로 판정했다. 한 번만 관측된 연결은 간격을 모르니 바닥값(10분)이 한도가 됐고, 사람이 누를 때만 가는 경로
 * (토큰 점검 · 엣지 로그 · 서버 상세의 당김)가 10분 뒤 전부 '낡음' 으로 쌓였다. 낡음은 '와야 할 것이 안 왔다' 는 뜻이라 **언제 와야 하는지를 아는 경로에만**
 * 물을 수 있다 — 그래서 경로마다 주기를 선언하고, 선언이 없는 경로는 '판정 안 함' 으로 따로 센다(사용자 결정 2026-12-25 · 데이터 흐름 지도와 관제판 둘 다).
 *
 *   한도 = max(선언 주기 × STALE_FACTOR, STALE_MIN_MS)   — `boundOf`(build.js)
 *   마지막 요청이 실패면 주기와 무관하게 '실패' 다(판정 안 함이 실패를 숨기지 않는다).
 *
 * ── 표를 읽는 법 ─────────────────────────────────────────────────────────
 *  · `everyMs`  코드의 **기본** 주기(워커 코드로 확인 — `src` 가 그 자리다). 보낼 것이 0건이거나 변경이 없어도 그 주기로 요청이 가는 경로다.
 *               예외 넷 — `/inventory` · `/guest-disk` · `/inv-live` · `/cvp-l3` 는 **수집 대상이 하나도 없으면** 보내지 않는다. 처음부터 대상이 없으면 ‘기록 없음’ 이지만,
 *               한 번이라도 보낸 뒤 대상이 0이 되면 기록이 남아 있는 동안 낡음으로 보인다(중앙은 엣지의 대상 수를 모른다).
 *  · `setting`  중앙 설정이 그 주기를 정하면 그 열쇠. 값은 라우트가 넘긴다(`routes/api/flowCadence.js` — 이 모듈은 설정을 읽지 않는다).
 *               넘겨받은 값이 수면 그 주기 · null 이면 '지금은 정기가 아님'(기능이 꺼짐 → 판정 안 함) · undefined 면 기본 주기.
 *  · `why`      주기를 선언하지 않은 까닭. 작업 · 명령이 있을 때만 가거나, 대상 · 위임이 있을 때만 정기라 경로만으로는 와야 할 때를 알 수 없다.
 *  새 경로를 만들면 여기에도 적어야 한다 — `test/flowCadence.test.js` 가 라우터 선언과 대조한다(빠지면 화면은 '판정 안 함' 으로 두고 `uncadenced` 로 밝힌다).
 *
 * ⚠ 엣지 쪽 환경 변수로만 바꾸는 주기(대부분)는 **중앙이 실제 값을 모른다**. 현장에서 기본의 3배보다 길게 늘린 엣지는 멀쩡해도 '낡음' 으로 보인다
 *   (기본이 짧은 경로는 한도가 10분이라 60초 → 10분 넘게 늘렸을 때부터다). 표의 `env` 가 그 변수 이름이다.
 * ⚠ 타이머의 실제 간격은 '주기 + 한 번 도는 시간' 이다(앞 실행이 끝난 뒤부터 센다) — 배수 3이 그 몫을 받는다.
 * ⚠ 엣지가 자료를 못 읽어 올림을 **일부러 미루는** 동안(보류)은 한도를 넘길 수 있다 — `/gpu-guest-data` 15분 · `/fleet` 20분 · `/inventory` · `/cvp-cfg` 최대 6시간.
 *   그 낡음은 거짓이 아니다: 자료가 실제로 안 오고 있다. 왜 안 오는지는 엣지 로그가 말한다.
 */
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;

const every = (everyMs, src, opt = {}) => Object.freeze({ everyMs, src, ...opt });
const never = (why) => Object.freeze({ everyMs: null, why });

/** 사람이 화면에서 누르거나 볼 때만 */
const USER = '화면에서 요청할 때만 간다';
/** 작업(명령)이 있을 때만 */
const JOB = '작업이 있을 때만 간다';

export const CADENCE = Object.freeze({
  // ── 엣지 → 중앙: 자료 올림 ────────────────────────────────────────────
  'central:POST /inventory': every(MIN, 'config.js agent.inventoryIntervalMs', { env: 'AGENT_INVENTORY_INTERVAL_MS' }),
  'central:POST /fleet': every(MIN, 'config.js agent.inventoryIntervalMs', { env: 'AGENT_INVENTORY_INTERVAL_MS' }),
  'central:POST /capacity-report': every(MIN, 'config.js capacity.pushIntervalMs', { env: 'CAPACITY_PUSH_INTERVAL_MS' }),
  'central:POST /guest-disk': every(12 * HOUR, 'config.js agent.guestDiskIntervalMs', { env: 'AGENT_GUESTDISK_INTERVAL_MS' }),
  'central:POST /inv-live': every(24 * HOUR, 'config.js agent.invLiveIntervalMs', { env: 'AGENT_INVLIVE_INTERVAL_MS' }),
  // 변경분만 올리되 바뀐 것이 없어도 1시간마다 전체를 보낸다(확인 틱 2분)
  'central:POST /os-scan': every(HOUR, 'agent/osScanPush.js FULL_MS', { env: 'AGENT_OSSCAN_PUSH_FULL_MS' }),
  'central:POST /vc-registry-report': every(5 * MIN, 'agent/vcRegistryPush.js INTERVAL_MS', { env: 'VC_REGISTRY_PUSH_INTERVAL_MS' }),
  'central:POST /vmseries': every(50 * MIN, 'vmseries/settings.js intervalMin', { setting: 'vmseries' }),
  'central:POST /focus-mon/sync': every(30 * SEC, 'agent/focusMonWorker.js IDLE_MS'),   // 맡은 서버가 없을 때의 간격 — 있으면 더 짧다
  'central:POST /gpu-guest-data': every(MIN, 'agent/gpuGuestPush.js gpuGuestPushIntervalMs', { env: 'AGENT_INVENTORY_INTERVAL_MS' }),
  'central:POST /idrac-range-report': every(5 * MIN, 'agent/idracRangePush.js INTERVAL_MS', { env: 'IDRAC_RANGE_PUSH_INTERVAL_MS' }),
  'central:POST /pdu-data': every(5 * MIN, 'pdu/intervals.js pushMs', { setting: 'pdu.push', env: 'PDU_PUSH_MS' }),
  // 수집 한 주기가 끝난 직후에 올린다(등록이 0건이어도) — 호스트를 차례로 읽으므로 느린 호스트가 많은 법인은 그 시간만큼 늦게 온다
  'central:POST /hyperv-data': every(5 * MIN, 'hyperv/poller.js POLL_MS', { env: 'HYPERV_POLL_MS' }),
  'central:POST /isidu-data': every(10 * MIN, 'isidu/push.js pushMs', { env: 'ISIDU_PUSH_MS' }),
  'central:POST /storage-data': every(5 * MIN, 'storage/intervals.js pushMs', { setting: 'storage.push', env: 'STORAGE_PUSH_MS' }),
  // 설정 백업이 꺼져 있거나 CVP 가 0대여도 1시간마다 상태를 보낸다(틱 2분)
  'central:POST /cvp-cfg': every(HOUR, 'cvp/cfgbak/worker.js 상태 보고 60분'),
  'central:POST /cvp-data': every(5 * MIN, 'cvp/push.js pushMs', { env: 'CVP_PUSH_MS' }),
  // 흐름 수집이 켜지면 5분 · 꺼지면 1시간마다 상태를 보낸다(cvp/flow/worker.js statusDue)
  'central:POST /cvp-flow': every(HOUR, 'cvp/flow/worker.js statusDue', { setting: 'cvp.flow' }),
  'central:POST /cvp-l3': every(6 * HOUR, 'cvp/l3/store.js BEAT_MS'),
  'central:POST /sanswitch-data': every(5 * MIN, 'sanswitch/push.js pushMs', { env: 'SANSW_PUSH_MS' }),
  'central:POST /sanswitch-perf': every(5 * MIN, 'sanswitch/perfPush.js perfPushMs', { setting: 'sanswitch.perf', env: 'SANSW_PERF_PUSH_MS' }),
  // 진행 기록(rollup)이 없어도 30초마다 상태를 올린다 — 이름과 달리 사건이 있을 때만 가는 경로가 아니다(agent/vmCloneWorker.js)
  'central:POST /vm-clone-report': every(30 * SEC, 'agent/vmCloneWorker.js INTERVAL_MS', { env: 'VMCLONE_SYNC_MS' }),
  'central:POST /veeam-data': every(10 * MIN, 'veeam/poller.js pollMs', { env: 'VEEAM_POLL_MS' }),
  'central:POST /link-check': every(5 * MIN, 'linkcheck/settings.js intervalMs', { setting: 'linkCheck' }),
  'central:POST /part-faults': every(10 * MIN, 'partfault/push.js intervalMs', { setting: 'partFault', env: 'PARTFAULT_PUSH_MS' }),
  'central:POST /svc-status': every(MIN, 'svcstatus/settings.js intervalMs', { setting: 'svcStatus' }),
  'central:POST /svcmon-report': every(MIN, 'agent/svcmonPush.js INTERVAL_MS', { env: 'SVCMON_PUSH_INTERVAL_MS' }),
  'central:POST /audit-report': every(MIN, 'agent/auditPush.js INTERVAL_MS', { env: 'AUDIT_PUSH_INTERVAL_MS' }),
  'central:POST /curuser': every(10 * MIN, 'curuser/settings.js intervalMs', { setting: 'curuser' }),
  'central:POST /agent-config': every(30 * MIN, 'agent/configPush.js PUSH_MS', { env: 'AGENT_CONFIG_PUSH_MS' }),
  'central:POST /register-collector': every(6 * HOUR, 'agent/selfRegister.js REANNOUNCE_MS'),
  'central:POST /disk-bad': never('점검 작업을 받았을 때만 간다(되풀이되는 것은 작업을 묻는 GET /disk-bad-job 이다)'),
  'central:POST /pwrotate-start': never('비밀번호 변경 작업 하나에 한 번만 간다'),

  // ── 엣지 → 중앙: 설정 · 자료 가져감 ───────────────────────────────────
  'central:GET /os-scan-config': every(10 * MIN, 'agent/osScanConfigPull.js PULL_MS', { env: 'AGENT_OSSCAN_CONFIG_PULL_MS' }),
  'central:GET /vmseries-config': every(10 * MIN, 'agent/vmSeriesConfigPull.js PULL_MS', { env: 'AGENT_VMSERIES_CONFIG_PULL_MS' }),
  'central:GET /bm-folders': every(10 * MIN, 'agent/bmFoldersPull.js PULL_MS', { env: 'AGENT_BM_FOLDERS_PULL_MS' }),
  'central:GET /bm-maint': every(10 * MIN, 'agent/bmMaintPull.js PULL_MS', { env: 'AGENT_BM_MAINT_PULL_MS' }),
  'central:GET /bm-onboard': every(10 * MIN, 'agent/bmOnboardPull.js PULL_MS', { env: 'AGENT_BM_ONBOARD_PULL_MS' }),
  'central:GET /bmusage-config': every(10 * MIN, 'agent/bmUsageConfigPull.js PULL_MS', { env: 'AGENT_BMUSAGE_CONFIG_PULL_MS' }),
  'central:GET /gpu-guest-config': every(MIN, 'agent/gpuGuestConfigPull.js intervalMs', { env: 'AGENT_INVENTORY_INTERVAL_MS' }),
  'central:GET /pdu-config': every(5 * MIN, 'pdu/intervals.js configPullMs', { setting: 'pdu.configPull', env: 'PDU_CONFIG_PULL_MS' }),
  'central:GET /isidu-config': every(5 * MIN, 'agent/isiduConfigPull.js configPullMs', { env: 'ISIDU_CONFIG_PULL_MS' }),
  'central:GET /hyperv-config': every(5 * MIN, 'agent/hypervConfigPull.js PULL_MS'),
  'central:GET /storage-config': every(5 * MIN, 'storage/intervals.js configPullMs', { setting: 'storage.configPull', env: 'STORAGE_CONFIG_PULL_MS' }),
  'central:GET /cvp-config': every(5 * MIN, 'agent/cvpConfigPull.js configPullMs', { env: 'CVP_CONFIG_PULL_MS' }),
  'central:GET /sanswitch-config': every(5 * MIN, 'agent/sanSwitchConfigPull.js configPullMs', { env: 'SANSW_CONFIG_PULL_MS' }),
  'central:GET /bareos-config': every(5 * MIN, 'agent/bareosConfigPull.js configPullMs', { env: 'BAREOS_CONFIG_PULL_MS' }),
  'central:GET /veeam-config': every(5 * MIN, 'agent/veeamConfigPull.js configPullMs', { env: 'VEEAM_CONFIG_PULL_MS' }),
  'central:GET /vm-clone-sync': every(30 * SEC, 'agent/vmCloneWorker.js INTERVAL_MS', { env: 'VMCLONE_SYNC_MS' }),
  'central:GET /link-check-config': every(5 * MIN, 'linkcheck/settings.js intervalMs', { setting: 'linkCheck' }),
  'central:GET /partfault-config': every(10 * MIN, 'agent/partFaultConfigPull.js PULL_MS', { env: 'AGENT_PARTFAULT_CONFIG_PULL_MS' }),
  'central:GET /svc-status-config': every(MIN, 'svcstatus/settings.js intervalMs', { setting: 'svcStatus' }),
  'central:GET /svcmon-config': every(5 * MIN, 'agent/svcmonConfigPull.js INTERVAL_MS', { env: 'SVCMON_CONFIG_PULL_MS' }),
  'central:GET /curuser-config': every(10 * MIN, 'agent/curUserConfigPull.js PULL_MS', { env: 'AGENT_CURUSER_CONFIG_PULL_MS' }),
  'central:GET /users-config': every(MIN, 'agent/usersConfigPull.js intervalMs', { env: 'AGENT_INVENTORY_INTERVAL_MS' }),
  'central:GET /health-probe': never('자기 타이머가 없다 — 다른 워커가 중앙 버전을 확인할 때 곁들여 부른다(agent/centralStatusOnly.js)'),

  // ── 엣지 → 중앙: 작업 인출(할 일이 없어도 되풀이해 묻는다) ─────────────
  'central:GET /assignment': every(HOUR, 'config.js agent.scanIntervalMs', { env: 'AGENT_SCAN_INTERVAL_MS' }),
  'central:GET /idrac-scan-jobs': every(5 * SEC, 'agent/idracScanWorker.js POLL_MS', { env: 'AGENT_IDRAC_SCAN_POLL_MS' }),
  'central:GET /ip-scan-assignment': every(15 * MIN, 'agent/ipScanWorker.js IPSCAN_ASSIGN_RECHECK_MS'),
  'central:GET /bmstor-jobs': every(10 * SEC, 'agent/bmstorWorker.js POLL_MS', { env: 'AGENT_BMSTOR_POLL_MS' }),
  'central:GET /capture-jobs': every(4 * SEC, 'agent/captureWorker.js POLL_MS', { env: 'AGENT_CAPTURE_POLL_MS' }),
  'central:GET /log-queries': every(4 * SEC, 'agent/logQueryWorker.js POLL_MS', { env: 'AGENT_LOGQ_POLL_MS' }),
  'central:GET /edge-log-jobs': every(MIN, 'agent/edgeLogWorker.js DEFAULT_POLL_MS', { env: 'AGENT_EDGELOG_POLL_MS' }),
  'central:GET /veeam-run-ops': every(5 * SEC, 'agent/veeamRunWorker.js POLL_MS', { env: 'AGENT_VEEAM_RUN_POLL_MS' }),
  'central:GET /bareos-ops': every(5 * SEC, 'agent/bareosOpWorker.js POLL_MS', { env: 'AGENT_BAREOS_OP_POLL_MS' }),
  'central:GET /onefs-ops': every(5 * SEC, 'agent/onefsOpWorker.js POLL_MS', { env: 'AGENT_ONEFS_OP_POLL_MS' }),
  'central:GET /pwrotate-ops': every(10 * SEC, 'agent/pwrotateWorker.js POLL_MS', { env: 'AGENT_PWROTATE_POLL_MS' }),
  'central:GET /ping-jobs': every(4 * SEC, 'agent/pingWorker.js POLL_MS', { env: 'AGENT_PING_POLL_MS' }),
  'central:POST /rma-poll': every(20 * SEC, 'rma/agent.js longpollMs', { env: 'RMA_LONGPOLL_MS' }),
  // 60초마다 묻지만 점검을 도는 동안에는 묻지 않는다(서버당 최대 10분 · 자동 점검 6시간마다) — 선언하면 점검할 때마다 '낡음' 이 된다
  'central:GET /disk-bad-job': never('점검을 도는 동안에는 묻지 않는다 — 점검이 한도보다 오래 걸리는 것이 정상이다(diskbad/edge.js)'),
  'central:POST /rma-credential': never('저장 계정을 쓰는 명령 · 점검이 있을 때만 가고 받은 계정은 10분 동안 다시 묻지 않는다'),

  // ── 엣지 → 중앙: 작업 결과 회신 ───────────────────────────────────────
  //   정기로 되풀이되는 것도 있지만(할당 스캔 · 위임 수집) 그것은 그 엣지에 할당 · 위임이 있을 때뿐이라 경로만으로는 와야 할 때를 모른다.
  //   끊김은 같은 일의 작업 인출(GET …-jobs · …-assignment)이 잡는다.
  'central:POST /result': never('iDRAC 스캔 할당이 있는 엣지만 보낸다'),
  'central:POST /ip-scan-result': never('IP 스캔 대역이 있는 엣지만 보내고 쉬는 시간에는 보내지 않는다'),
  'central:POST /bmstor-result': never('스토리지 수집을 맡긴 서버가 있는 엣지만 보낸다'),
  'central:POST /bareos-op-result': never('맡긴 Director 가 있는 엣지만 보낸다'),
  'central:POST /idrac-scan-progress': never('스캔을 도는 동안만 간다(수동 스캔과 같은 경로다)'),
  'central:POST /idrac-scan-result': never('스캔이 끝났을 때만 간다(수동 스캔과 같은 경로다)'),
  'central:POST /idrac-range-handover-result': never(JOB),
  'central:POST /idrac-range-scan-result': never(JOB),
  'central:POST /sanswitch-flow-result': never(JOB),
  'central:POST /sanswitch-test-result': never(JOB),
  'central:POST /capture-result': never(JOB),
  'central:POST /log-query-result': never(JOB),
  'central:POST /edge-log-result': never(JOB),
  'central:POST /rma-result': never(JOB),
  'central:POST /veeam-run-result': never(JOB),
  'central:POST /onefs-op-result': never(JOB),
  'central:POST /pwrotate-result': never(JOB),
  'central:POST /ping-result': never(JOB),
  'central:POST /svcmon-config-ack': never('새 점검 정의를 적용했을 때만 간다'),

  // ── 중앙 → 엣지 ───────────────────────────────────────────────────────
  'collector:GET /export': every(MIN, 'config.js collector.pullIntervalMs', { setting: 'collector.pull' }),
  'collector:GET /ping': never('통신 점검 · 중계 점검의 대상인 엣지에만 간다'),
  'collector:GET /xfer-test': never('전송 속도 측정이 켜져 있을 때 그 대상에만 간다'),
  'collector:POST /xfer-test': never('전송 속도 측정이 켜져 있을 때 그 대상에만 간다'),
  'collector:POST /bmstor-collect': never('스토리지 수집을 맡긴 서버가 있는 엣지에만 간다'),
  'collector:POST /idrac-scan': never('담당 대역을 스캔할 때만 간다'),
  'collector:POST /upgrade': never('뒤처진 엣지가 있을 때만 간다'),
  'collector:POST /focus-mon/wake': never('수집을 시작하거나 대상을 바꿀 때만 간다'),
  'collector:GET /bm-hwlog': never(USER),
  'collector:GET /bm-usage': never(USER),
  'collector:GET /bm-usage/baseline': never(USER),
  'collector:GET /bm-usage/capacity': never(USER),
  'collector:GET /bm-usage/changes': never(USER),
  'collector:GET /bm-usage/compare': never(USER),
  'collector:GET /bm-usage/compare-series': never(USER),
  'collector:GET /bm-usage/devices': never(USER),
  'collector:GET /bm-usage/focus': never(USER),
  'collector:GET /bm-usage/logs': never(USER),
  'collector:GET /bm-usage/nics': never(USER),
  'collector:GET /bm-usage/snapshot': never(USER),
  'collector:GET /bm-usage/snapshots': never(USER),
  'collector:GET /bm-usage/top': never(USER),
  'collector:GET /bm-usage/top/band': never(USER),
  'collector:GET /bm-usage/trend': never(USER),
  'collector:GET /edge-log': never(USER),
  'collector:GET /token-check': never(USER),
  'collector:POST /bm-power': never(USER),
  'collector:POST /bm-usage/focus': never(USER),
  'collector:POST /bm-usage/focus/stop': never(USER),
  'collector:POST /bm-usage/peer-avg': never(USER),
  'collector:POST /bm-usage/snapshot': never(USER),
  'collector:POST /central-token': never(USER),
  'collector:POST /isidu-run': never(USER),
  'collector:POST /isidu-test': never(USER),
  'collector:POST /set-password': never(USER),
  'collector:POST /storage-run': never(USER),
});

const posMs = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** 경로 id(`side:METHOD path`)의 선언. 없으면 null — 빠뜨린 선언이다(호출부가 `uncadenced` 로 밝힌다). */
export function cadenceOf(routeId) { return Object.hasOwn(CADENCE, routeId) ? CADENCE[routeId] : null; }

/** 경로의 성격 — 'periodic'(주기 선언 있음) · 'ondemand'(선언했고 정기가 아님) · null(선언이 없다). */
export function cadenceKind(routeId) {
  const c = cadenceOf(routeId);
  if (!c) return null;
  return posMs(c.everyMs) ? 'periodic' : 'ondemand';
}

/**
 * 이 엣지 · 이 경로의 주기(ms). null 이면 판정하지 않는다.
 * @param {string} routeId
 * @param {{id:string,name:string}|null} edge
 * @param {(setting:string, edge:object|null, agent:string) => (number|null|undefined)} [settingOf] 중앙 설정이 정한 주기 — 수(그 주기) · null(지금은 정기가 아님) · undefined(모름 → 기본)
 */
export function periodFor(routeId, edge = null, settingOf = null, agent = '') {
  const c = cadenceOf(routeId);
  const def = posMs(c?.everyMs);
  if (!def) return null;
  if (!c.setting || typeof settingOf !== 'function') return def;
  const v = settingOf(c.setting, edge, agent);
  if (v === null) return null;
  return posMs(v) ?? def; // 수가 아닌 것(undefined · 못 읽음)은 '꺼짐' 이 아니다 — 기본 주기로 판정한다
}
