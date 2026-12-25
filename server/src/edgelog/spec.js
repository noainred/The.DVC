/**
 * edgelog/spec.js — 엣지 포탈의 **진행상태**를 어디서 읽는지 적은 표(순수 데이터, v2.549).
 *
 * 사용자 요청: "진행상태를 edge 의 로그를 읽어와서 확인할 수 있는 기능".
 * 로그(콘솔 링버퍼)만으로는 부족하다 — 링버퍼는 1,000줄(`logbuffer.js:7`)이고 **재시작하면 사라진다**.
 * 그래서 로그와 함께 각 모듈이 이미 갖고 있는 `*Status()` 를 함께 읽는다.
 *
 * ⚠⚠ **이 export 들은 v2.548 까지 어떤 라우트도 부르지 않았다**(v2.549 조사에서 전 저장소 grep 으로
 *   확인 — 정의 줄 1건뿐인 것이 19개). 즉 엣지는 자기 push/pull 이 되는지를 **자기 화면에서도**
 *   볼 수 없었다. 이 표가 그 값들을 처음으로 사람이 볼 수 있는 곳으로 끌어낸다.
 *
 * ── 표에 넣는 규칙 ────────────────────────────────────────────────────────────
 *  · `mod` 는 **이미 `index.js` 가 부팅에 import 하는 모듈**만 적는다. 동적 import 가 캐시 적중이라
 *    부작용이 없다(새 모듈을 로드해 타이머를 시작시키는 일이 없어야 한다).
 *  · `relaycheck/poller.js relayCheckStatus` 는 **일부러 뺐다** — 그 응답은 역할별 축약
 *    (`relaycheck/view.js relayCheckView`)을 반드시 거쳐야 하는데(v2.500 D/M1: operator 가 `tools` 를
 *    기본 보유하므로 원격 `haproxy.cfg`·내부 IP 가 샌다) 이 경로에서 그 규칙을 다시 지키게 하면
 *    두 갈래가 된다. relaycheck 는 자기 화면이 이미 있다.
 *  · 중앙 전용 상태(`collector/state.js`·`partfault/poller.js`)는 뺀다 — 엣지에서 읽으면 '꺼짐' 만 돌려주어
 *    화면을 잡음으로 채운다. ⚠ v2.727(감사 D-02) 정정: 여기 함께 적혀 있던 `mail/service.js` 는 **중앙 전용이 아니다** —
 *    알림 엔진(`alerts.js startAlertEngine`)은 `index.js` 공통 스태거에 있고 엣지 분기가 없어 엣지도 자기 vCenter 알람을
 *    평가해 메일을 보낸다. `mailStatus()` 에는 비밀이 없고(발송 이력 `history` 는 종류·제목·수신자·사유만, 비밀번호는
 *    `util/smtp.js` 가 오류 문구에서 가린다) SMTP 인증 실패 정지(v2.591)가 그 엣지의 진단이라 `service.mail` 로 등재했다.
 *    `mail/service.js` 는 index.js 가 직접 import 하지 않지만 `alerts.js` 가 부팅에 import 하므로 캐시 적중이다(새 타이머 없음).
 *
 * ⚠ 값에 비밀이 섞일 수 있다(설정 pull 상태가 토큰을 담는 등) — `collect.js` 가 `redactDeep` 으로
 *   훑는다. **이 표에 새 항목을 더할 때 그 가림을 우회하는 경로를 만들지 말 것.**
 */

/** 묶음 라벨 — 화면이 이 순서로 그린다. */
export const GROUP_LABEL = Object.freeze({
  push: '중앙으로 보내기(push)',
  pull: '중앙 설정 받기(pull)',
  collect: '로컬 수집(폴러)',
  service: '포탈 자체 서비스', // v2.727(감사 D-02): 수집·push/pull 이 아닌 상태(메일 발송) — health/services.js MODS(collect.* 만) 대상이 아니다
});

/**
 * @type {ReadonlyArray<{key:string,label:string,group:'push'|'pull'|'collect',mod:string,fn:string}>}
 */
export const STATUS_SPEC = Object.freeze([
  // ── 엣지 → 중앙 ────────────────────────────────────────────────────────────
  { key: 'push.inventory', label: '인벤토리', group: 'push', mod: '../agent/inventoryPush.js', fn: 'inventoryPushStatus' },
  { key: 'push.selfRegister', label: '자기등록', group: 'push', mod: '../agent/selfRegister.js', fn: 'selfRegisterStatus' },
  { key: 'push.capacity', label: '리소스 적정성', group: 'push', mod: '../agent/capacityPush.js', fn: 'capacityPushStatus' },
  { key: 'push.audit', label: '작업 기록(중앙 보내기)', group: 'push', mod: '../agent/auditPush.js', fn: 'auditPushStatus' },
  { key: 'push.vcregistry', label: 'vCenter 등록 요약(중앙 보내기)', group: 'push', mod: '../agent/vcRegistryPush.js', fn: 'vcRegistryPushStatus' },
  { key: 'push.idracranges', label: 'iDRAC 스캔 대역 요약(중앙 보내기)', group: 'push', mod: '../agent/idracRangePush.js', fn: 'idracRangePushStatus' },
  { key: 'push.fleet', label: '베어메탈 함대', group: 'push', mod: '../agent/fleetPush.js', fn: 'fleetPushStatus' },
  { key: 'push.guestDisk', label: '게스트 디스크', group: 'push', mod: '../agent/guestDiskPush.js', fn: 'guestDiskPushStatus' },
  { key: 'push.invLive', label: '인벤토리 보관 실시간 칸(v3.86)', group: 'push', mod: '../agent/invLivePush.js', fn: 'invLivePushStatus' },
  { key: 'push.vmseries', label: '실시간 스파이크', group: 'push', mod: '../agent/vmSeriesPush.js', fn: 'vmSeriesPushStatus' },
  { key: 'push.curUser', label: '현재 사용자', group: 'push', mod: '../agent/curUserPush.js', fn: 'curUserPushStatus' },
  { key: 'push.osScan', label: '실제 OS 게스트 조회', group: 'push', mod: '../agent/osScanPush.js', fn: 'osScanPushStatus' }, // v3.73 — 0건이어도 상태를 올린다(바뀐 것이 있거나 한 시간마다)
  { key: 'push.config', label: '설정 사본', group: 'push', mod: '../agent/configPush.js', fn: 'configPushStatus' }, // v2.583 #34
  { key: 'push.gpuGuest', label: 'GPU 게스트', group: 'push', mod: '../agent/gpuGuestPush.js', fn: 'gpuGuestPushStatus' },
  { key: 'push.svcmon', label: '성능 점검(svcmon)', group: 'push', mod: '../agent/svcmonPush.js', fn: 'svcmonPushStatus' },
  { key: 'push.storage', label: '스토리지', group: 'push', mod: '../storage/push.js', fn: 'storagePushStatus' },
  { key: 'push.sanswitch', label: 'SAN 스위치', group: 'push', mod: '../sanswitch/push.js', fn: 'sanSwitchPushStatus' },
  { key: 'push.sanswitchPerf', label: 'SAN 포트 사용량', group: 'push', mod: '../sanswitch/perfPush.js', fn: 'sanSwitchPerfPushStatus' },
  { key: 'push.cvp', label: 'CVP 네트워크 스위치', group: 'push', mod: '../cvp/push.js', fn: 'cvpPushStatus' },
  { key: 'push.cvpCfg', label: 'CVP 설정 백업', group: 'push', mod: '../cvp/cfgbak/worker.js', fn: 'cfgPushStatus' }, // v3.60 — 바뀐 판 · 장비 상태(0건이어도 한 시간에 한 번)
  { key: 'push.cvpFlow', label: 'CVP 흐름 요약', group: 'push', mod: '../cvp/flow/worker.js', fn: 'flowPushStatus' }, // v3.62 — 구간 상위 N · 장비 · 수신기 상태(켜져 있으면 5분 · 꺼져 있으면 한 시간에 한 번)
  { key: 'push.cvpL3', label: 'CVP 경로 표', group: 'push', mod: '../cvp/l3/push.js', fn: 'l3PushStatus' }, // v3.62 — 바뀐 장비만(0건이어도 한 시간에 한 번)
  { key: 'push.pdu', label: 'PDU', group: 'push', mod: '../pdu/push.js', fn: 'pduPushStatus' },
  { key: 'push.hyperv', label: 'Hyper-V', group: 'push', mod: '../hyperv/push.js', fn: 'hypervPushStatus' }, // v3.133
  { key: 'push.isidu', label: '아이실론 디렉터리 사용량', group: 'push', mod: '../isidu/push.js', fn: 'isiduPushStatus' }, // v2.736
  { key: 'push.veeam', label: 'Veeam 백업 상태', group: 'push', mod: '../veeam/push.js', fn: 'veeamPushStatus' }, // v2.751
  { key: 'push.partFault', label: '파트 장애', group: 'push', mod: '../partfault/push.js', fn: 'partFaultPushStatus' },
  { key: 'push.diskBad', label: '디스크 배드 섹터 이력', group: 'push', mod: '../diskbad/edge.js', fn: 'diskBadEdgeStatus' }, // v3.8.0 — 중앙 작업을 가져가 iDRAC Lifecycle 로그를 읽고 결과 push
  /*
   * ⚠ v2.554 에 추가 — v2.552 가 이 워커를 만들면서 **이 표에 넣지 않았다**. 그래서 엣지가
   *   보고하지 못하는 상황(개별 토큰 아님 403 · 잴 링크 0개 · 워커 미동작)을 중앙 화면에서도
   *   엣지 로그 화면에서도 볼 수 없었고, 통신 점검 화면은 '첫 보고 대기' 라고만 말했다.
   *   **새 엣지 워커를 만들면 이 표에 함께 넣을 것.**
   */
  { key: 'push.linkCheck', label: '통신 점검', group: 'push', mod: '../agent/linkCheckWorker.js', fn: 'linkCheckWorkerStatus' },
  { key: 'push.svcStatus', label: '포탈 서비스 상태 측정', group: 'push', mod: '../agent/svcStatusWorker.js', fn: 'svcStatusWorkerStatus' }, // v3.54 — 담당 대상 TCP 측정 → 중앙
  /*
   * ⚠ v2.561 에 추가 — 이 워커도 표에 없었다. 중앙의 `getLogQueryResult` 는 결과가 없으면
   *   **영원히 `{state:'pending'}`** 이라(`central/logQueries.js:57`) 사용자는 '엣지 로그 조회' 가
   *   왜 안 되는지 알 길이 없었다. 이제 인출 403 · 결과 보고 413 · DB 오류가 여기 드러난다.
   */
  { key: 'push.logQuery', label: '엣지 로그 연합 조회', group: 'push', mod: '../agent/logQueryWorker.js', fn: 'logQueryWorkerStatus' },

  // ── 중앙 → 엣지(설정 수신) ──────────────────────────────────────────────────
  // v2.741(LEFT-02): 스토리지·PDU·SAN 설정 pull 상태에는 '지금 수집' 작업(collectJob 진행 · collectRun 마지막 결과)이 함께 실린다 —
  //   pull 이 수집을 기다리지 않게 된 뒤로 수집 결과는 이 두 필드만 말한다(별도 행을 두지 않는다 — 같은 모듈의 같은 상태).
  { key: 'pull.storage', label: '스토리지 설정', group: 'pull', mod: '../agent/storageConfigPull.js', fn: 'storageConfigPullStatus' },
  { key: 'pull.storageRemote', label: '스토리지 바로 수집 요청(메인 → 이 엣지)', group: 'pull', mod: '../storage/edgeOps.js', fn: 'storageEdgeOpsStatus' }, // v3.114 — 메인이 바로 수집을 시킨 마지막 기록
  { key: 'pull.sanswitch', label: 'SAN 스위치 설정', group: 'pull', mod: '../agent/sanSwitchConfigPull.js', fn: 'sanSwitchConfigPullStatus' },
  { key: 'pull.cvp', label: 'CVP 설정', group: 'pull', mod: '../agent/cvpConfigPull.js', fn: 'cvpConfigPullStatus' },
  { key: 'pull.isidu', label: '아이실론 디렉터리 사용량 대상', group: 'pull', mod: '../agent/isiduConfigPull.js', fn: 'isiduConfigPullStatus' }, // v2.736
  { key: 'pull.isiduRemote', label: '아이실론 du 원격 요청(메인 → 이 엣지)', group: 'pull', mod: '../isidu/edgeOps.js', fn: 'isiduEdgeOpsStatus' }, // v2.736 — 메인이 바로 실행·연결 시험을 시킨 마지막 기록
  { key: 'pull.veeam', label: 'Veeam 서버 배정', group: 'pull', mod: '../agent/veeamConfigPull.js', fn: 'veeamConfigPullStatus' }, // v2.751
  { key: 'pull.bareos', label: 'Bareos 법인 Director 배정', group: 'pull', mod: '../agent/bareosConfigPull.js', fn: 'bareosConfigPullStatus' }, // v2.824
  { key: 'pull.pdu', label: 'PDU 설정', group: 'pull', mod: '../agent/pduConfigPull.js', fn: 'pduConfigPullStatus' }, // v2.741(LEFT-02)
  { key: 'pull.hyperv', label: 'Hyper-V 등록', group: 'pull', mod: '../agent/hypervConfigPull.js', fn: 'hypervConfigPullStatus' }, // v3.133
  { key: 'pull.gpuGuest', label: 'GPU 게스트 설정', group: 'pull', mod: '../agent/gpuGuestConfigPull.js', fn: 'gpuGuestConfigPullStatus' },
  { key: 'pull.svcmon', label: 'svcmon 설정', group: 'pull', mod: '../agent/svcmonConfigPull.js', fn: 'svcmonConfigPullStatus' },
  { key: 'pull.vmClone', label: 'VM 백업 위임', group: 'pull', mod: '../agent/vmCloneWorker.js', fn: 'vmCloneWorkerStatus' }, // v2.793 — 잡 정의·작업 pull + 상태 push
  { key: 'pull.curUser', label: '현재 사용자 설정', group: 'pull', mod: '../agent/curUserConfigPull.js', fn: 'curUserConfigPullStatus' },
  { key: 'pull.osScan', label: '실제 OS 게스트 조회 설정', group: 'pull', mod: '../agent/osScanConfigPull.js', fn: 'osScanConfigPullStatus' }, // v3.73
  { key: 'pull.vmseries', label: '스파이크 설정', group: 'pull', mod: '../agent/vmSeriesConfigPull.js', fn: 'vmSeriesConfigPullStatus' },
  { key: 'pull.users', label: '계정 배포', group: 'pull', mod: '../agent/usersConfigPull.js', fn: 'usersConfigPullStatus' },
  { key: 'pull.partFault', label: '파트 장애 설정', group: 'pull', mod: '../agent/partFaultConfigPull.js', fn: 'partFaultConfigPullStatus' },
  { key: 'pull.bmUsage', label: '베어메탈 사용률 설정(중앙 배포)', group: 'pull', mod: '../agent/bmUsageConfigPull.js', fn: 'bmUsageConfigPullStatus' },
  { key: 'pull.bmOnboard', label: '베어메탈 서버 등록 배포(중앙 → 엣지 · 7b)', group: 'pull', mod: '../agent/bmOnboardPull.js', fn: 'bmOnboardPullStatus' },
  { key: 'pull.bmMaint', label: '베어메탈 정비 창 배포(중앙 → 엣지 · 8a)', group: 'pull', mod: '../agent/bmMaintPull.js', fn: 'bmMaintPullStatus' },
  { key: 'pull.bmFolders', label: '물리서버 폴더 사본(중앙 → 엣지 · v2.996)', group: 'pull', mod: '../agent/bmFoldersPull.js', fn: 'bmFoldersPullStatus' },

  // ── 로컬 수집 ──────────────────────────────────────────────────────────────
  /*
   * ⚠ v2.560 에 추가 — 이 표에 **가장 중요한 폴러가 빠져 있었다**. 중앙이 '빈 인벤토리'(호스트 0 ·
   *   VM 0) push 를 받았을 때 그 원인이 ① 그 엣지에 vCenter 등록 0 ② 첫 수집 중 ③ 접속 실패
   *   ④ mock 이라 push 에서 빠짐 ⑤ 그 vCenter 가 실제로 비었음 중 무엇인지 볼 길이 없었다.
   *   **새 폴러를 만들면 이 표에 함께 넣을 것**(v2.554 가 같은 규약을 적어 두었다).
   */
  { key: 'collect.inventory', label: 'vCenter 인벤토리 수집', group: 'collect', mod: '../store.js', fn: 'storeStatus' },
  { key: 'collect.storage', label: '스토리지 수집', group: 'collect', mod: '../storage/poller.js', fn: 'storagePollerStatus' },
  { key: 'collect.storageNodeLoad', label: '아이실론 노드 부하 표본', group: 'collect', mod: '../storage/nodeLoadPoller.js', fn: 'nodeLoadPollerStatus' }, // v2.932(2차 ⑨) — 수집 주기와 따로 도는 가벼운 폴러(중앙·엣지 공용 · 자기 몫 아이실론만)
  { key: 'collect.storageInspect', label: 'PowerScale 장비 점검', group: 'collect', mod: '../storage/inspect/runner.js', fn: 'inspectRunnerStatus' }, // v2.965 — 중앙 요청 · 주간 회차로만 돈다(엣지는 스스로 회차를 돌리지 않음) · 0건이어도 상태
  { key: 'collect.sanswitch', label: 'SAN 스위치 수집', group: 'collect', mod: '../sanswitch/poller.js', fn: 'sanSwitchPollerStatus' },
  { key: 'collect.sanswitchPerf', label: 'SAN 포트 사용량 수집', group: 'collect', mod: '../sanswitch/perfPoller.js', fn: 'sanSwitchPerfStatus' },
  { key: 'collect.cvp', label: 'CVP 수집', group: 'collect', mod: '../cvp/poller.js', fn: 'cvpPollerStatus' },
  { key: 'collect.cvpCfg', label: 'CVP 설정 백업 수집', group: 'collect', mod: '../cvp/cfgbak/worker.js', fn: 'cfgWorkerStatus' }, // v3.60 — 하루 한 번(현지 시각) · 중앙 · 엣지 공용(자기 몫 CVP 만)
  { key: 'collect.cvpFlow', label: 'CVP 흐름 수신', group: 'collect', mod: '../cvp/flow/worker.js', fn: 'flowWorkerStatus' }, // v3.62 — 60초 틱(구간 저장 · 정리 · 하루 묶음) · 수신은 켜져 있을 때만
  { key: 'collect.focusMon', label: '서버 집중 모니터링 SSH 수집(서버별 상태)', group: 'collect', mod: '../focusmon/service.js', fn: 'serviceStatus' }, // v2.976 — 중앙 · 엣지 공용(자기 몫 서버만)
  { key: 'collect.isidu', label: '아이실론 디렉터리 사용량 조사', group: 'collect', mod: '../isidu/poller.js', fn: 'isiduPollerStatus' }, // v2.736 — 중앙·엣지 공용(자기 몫 대상만)
  { key: 'collect.ping', label: 'Ping 연속 측정', group: 'collect', mod: '../ping/monitor.js', fn: 'pingMonitorStatus' }, // v2.964 — 대상마다 쉬지 않는 루프 · 요약 주기 · 마지막 저장(중앙·엣지 공용)
  { key: 'collect.veeam', label: 'Veeam 백업 상태 수집', group: 'collect', mod: '../veeam/poller.js', fn: 'veeamPollerStatus' }, // v2.751 — 중앙·엣지 공용(자기 몫 서버만)
  { key: 'collect.veeamSnap', label: 'Veeam 계정 이벤트 전용 수집', group: 'collect', mod: '../veeam/snapCollector.js', fn: 'veeamSnapCollectorStatus' }, // v2.765 — 직접 수집 vCenter 의 Veeam 계정 이벤트만(로그 폴러가 밀려도 백업 시도는 최신)
  { key: 'collect.pdu', label: 'PDU 수집', group: 'collect', mod: '../pdu/poller.js', fn: 'pduPollerStatus' },
  { key: 'collect.hyperv', label: 'Hyper-V 수집', group: 'collect', mod: '../hyperv/poller.js', fn: 'hypervPollerStatus' }, // v3.133
  { key: 'collect.curUser', label: '현재 사용자 수집', group: 'collect', mod: '../curuser/poller.js', fn: 'curUserPollerStatus' },
  { key: 'collect.horizon', label: 'Horizon 세션 수집', group: 'collect', mod: '../horizon/sessionPoller.js', fn: 'hzSessionPollerStatus' },
  { key: 'collect.vmseries', label: '스파이크 수집', group: 'collect', mod: '../vmseries/poller.js', fn: 'vmSeriesPollerStatus' },
  { key: 'collect.vmtrack', label: '추이 트래킹', group: 'collect', mod: '../vmtrack/poller.js', fn: 'vmtrackPollerStatus' },
  { key: 'collect.snapHist', label: '스냅샷 이력 기록', group: 'collect', mod: '../snaphist/poller.js', fn: 'snapHistPollerStatus' }, // v3.26.0: 스냅샷만 읽는다(왕복 0) · 하루 1번
  { key: 'collect.vmHygiene', label: 'VM 스냅샷 정책 알림', group: 'collect', mod: '../vmhygiene/notifier.js', fn: 'vmHygieneNotifierStatus' }, // v2.698: 스냅샷만 읽는다
  { key: 'collect.vmDns', label: 'VM DNS 변경 이력', group: 'collect', mod: '../vmdns/poller.js', fn: 'vmDnsHistoryStatus' }, // v2.696: 스냅샷만 읽는다(왕복 0)
  { key: 'collect.guestDisk', label: '게스트 디스크 수집', group: 'collect', mod: '../guestdisk/poller.js', fn: 'guestDiskPollerStatus' },
  { key: 'collect.bmstor', label: '베어메탈 스토리지', group: 'collect', mod: '../bmstor/poller.js', fn: 'bmPollerStatus' },
  { key: 'collect.bmstorHistory', label: '베어메탈 스토리지 12시간 이력', group: 'collect', mod: '../bmstor/historySampler.js', fn: 'bmHistoryStatus' },
  // v3.98.0: 수집 작업자(vCenter 수집을 맡는 프로세스 — 설정 › 수집 작업자). 꺼져 있으면 '비활성'. 멈춘 작업자 · 포탈에 둔 vCenter 가 있으면 주의(warnText) — 중앙의 엣지 상태에도 실린다.
  { key: 'collect.workers', label: '수집 작업자(vCenter)', group: 'collect', mod: '../collectWorker/vcenterDispatch.js', fn: 'collectWorkersHealthStatus' },
  { key: 'collect.metrics', label: '성능 샘플러', group: 'collect', mod: '../metrics/sampler.js', fn: 'metricsSamplerStatus' },
  { key: 'collect.ipamScan', label: 'IPAM 스캔', group: 'collect', mod: '../ipam/scanPoller.js', fn: 'scanStatus' },
  { key: 'collect.osScan', label: '게스트 OS 스캔', group: 'collect', mod: '../inventory/osScanner.js', fn: 'osScanStatus' },
  { key: 'collect.idracScan', label: 'iDRAC 스캔 위임', group: 'collect', mod: '../agent/idracScanWorker.js', fn: 'getIdracScanWorkerStatus' },
  { key: 'collect.ipScanAgent', label: 'IP 스캔 위임', group: 'collect', mod: '../agent/ipScanWorker.js', fn: 'ipScanAgentStatus' }, // v2.583 #34: 무음 실패하던 워커
  { key: 'collect.agentScan', label: '에이전트 스캔', group: 'collect', mod: '../agent/scanner.js', fn: 'getAgentScanStatus' },
  /*
   * ⚠⚠ v2.574 IMP-07 — 아래 7개는 v2.573 까지 **이 표에 없었다**. CLAUDE.md 가 v2.554·v2.560·
   *   v2.561 에 "새 엣지 워커·폴러는 이 표에 함께 넣을 것" 을 **세 번** 적었는데도 빠졌다
   *   (테스트가 `length >= 20` 만 봐서 잡히지 않았다 — 이제 소스 스윕이 고정한다).
   *   앞의 셋은 상태 export 자체가 없어 `catch { return null; }` 로 **무음 실패**하고 있었다.
   */
  { key: 'push.ping', label: 'Ping 위임', group: 'push', mod: '../agent/pingWorker.js', fn: 'pingWorkerStatus' },
  { key: 'push.focusMon', label: '서버 집중 모니터링 수집 · 동기화', group: 'push', mod: '../agent/focusMonWorker.js', fn: 'focusMonWorkerStatus' }, // v2.976
  { key: 'push.veeamRun', label: 'Veeam 백업 실행 대행', group: 'push', mod: '../agent/veeamRunWorker.js', fn: 'veeamRunWorkerStatus' }, // v2.818
  { key: 'push.bareosOp', label: 'Bareos 법인 Director 대행', group: 'push', mod: '../agent/bareosOpWorker.js', fn: 'bareosOpWorkerStatus' }, // v2.824
  { key: 'push.onefsOp', label: '아이실론 OneFS 메뉴 대행', group: 'push', mod: '../agent/onefsOpWorker.js', fn: 'onefsOpWorkerStatus' }, // v3.89.0
  { key: 'push.pwrotate', label: '관리자 비밀번호 변경(법인 실행)', group: 'push', mod: '../agent/pwrotateWorker.js', fn: 'pwrotateWorkerStatus' }, // v3.92
  { key: 'collect.bareos', label: 'Bareos 백업 상태 조회', group: 'collect', mod: '../bareos/poller.js', fn: 'pollerStatus' }, // v2.820 — Director 미설정이면 접속하지 않고 configured:false
  { key: 'push.capture', label: '트래픽 캡처 위임', group: 'push', mod: '../agent/captureWorker.js', fn: 'captureWorkerStatus' },
  { key: 'push.bmstor', label: '베어메탈 스토리지 위임', group: 'push', mod: '../agent/bmstorWorker.js', fn: 'bmstorWorkerStatus' },
  { key: 'collect.bmUsage', label: '베어메탈 사용률 수집', group: 'collect', mod: '../bmusage/poller.js', fn: 'bmUsageStatus' },
  { key: 'collect.linkCheck', label: '통신 점검 수집', group: 'collect', mod: '../linkcheck/poller.js', fn: 'linkCheckPollerStatus' },
  { key: 'collect.gpuPhysical', label: 'GPU 물리 수집', group: 'collect', mod: '../gpu/physicalPoller.js', fn: 'physicalPollerStatus' },
  { key: 'collect.dirUsage', label: '디렉터리 사용량', group: 'collect', mod: '../dirusage/scheduler.js', fn: 'schedulerStatus' },
  /*
   * ⚠ 아래 6개는 v2.574 의 **소스 스윕이 추가로 찾아낸 것**이다(손으로 세던 목록은 이미 7개를
   *   놓친 뒤였다). 전부 `index.js` 가 **조건 없이** 시작하므로 엣지에서도 돈다 —
   *   엣지에서 '꺼짐/유휴' 로 보이는 것은 잡음이 아니라 **사실**이다.
   */
  { key: 'push.edgeLog', label: '엣지 로그 폴백', group: 'push', mod: '../agent/edgeLogWorker.js', fn: 'edgeLogWorkerStatus' },
  { key: 'collect.gpuGuest', label: 'GPU 게스트 수집', group: 'collect', mod: '../gpu/poller.js', fn: 'gpuGuestStatus' },
  { key: 'collect.idrac', label: 'iDRAC 수집', group: 'collect', mod: '../idrac/poller.js', fn: 'getPollerStatus' },
  { key: 'collect.idracScanLocal', label: 'iDRAC 스캔(로컬)', group: 'collect', mod: '../idrac/scanPoller.js', fn: 'idracScanStatus' },
  { key: 'collect.powerOff', label: '전원 꺼짐 점검', group: 'collect', mod: '../tools/powerOffPoller.js', fn: 'powerOffPollerStatus' },
  { key: 'collect.powerWatch', label: 'VM 전원 구간 관측', group: 'collect', mod: '../vmpower/watcher.js', fn: 'powerWatchStatus' },
  { key: 'collect.vmClone', label: 'VM 복제 스케줄러', group: 'collect', mod: '../vmclone/scheduler.js', fn: 'schedulerStatus' },
  /*
   * ⚠ v2.613(CONTRACT2613-06 · RUNTIME2613-02) — 아래 셋은 `index.js` 가 **조건 없이 시작**하는데 표에 없었다.
   *   `edgeSweep2574` 의 정규식이 `export function` 만 봐서 `export async function logStatus()` 를 못 봤고,
   *   대상 선정이 파일명(`Worker|poller|scheduler`)이라 `capacity/sampler.js`·`security/certMonitor.js` 는
   *   훑지도 않았다. 이제 스윕은 **index.js 의 `start*` import 원천 모듈**을 대상으로 한다(시작되는 모듈이
   *   곧 대상). `collect.js:62` 가 `await fn()` 이라 async 상태 함수도 그대로 받는다.
   *   `logStatus()` 의 `dbPath` 는 다른 항목(스토리지·vmtrack 폴러)의 경로와 같은 취급이다 — 이 화면은
   *   adminOnly + fullScopeOnly 이고 `redactDeep` 은 비밀 키만 가린다(경로는 진단 정보).
   */
  { key: 'collect.vcLogs', label: 'vCenter 로그·이벤트 수집', group: 'collect', mod: '../logs/poller.js', fn: 'logStatus' },
  { key: 'collect.capacity', label: '리소스 적정성 샘플러', group: 'collect', mod: '../capacity/sampler.js', fn: 'capacitySamplerStatus' },
  { key: 'collect.certs', label: 'TLS 인증서 만료 감시', group: 'collect', mod: '../security/certMonitor.js', fn: 'certStatus' },
  // ── 포탈 자체 서비스 ──────────────────────────────────────────────────────
  /*
   * v2.727(감사 D-02): 메일 발송 상태 — 엣지도 알림 메일을 보낸다(머리말 정정 참조). SMTP 인증 실패 정지(authStopped)·마지막
   *   실패 사유·시간당 시도/성공 수가 그 엣지의 진단이다. 값에 비밀 없음(수신자 주소·제목은 있다 — 화면은 adminOnly + 전체 범위,
   *   collect.js 의 redactDeep 도 거친다).
   */
  { key: 'service.mail', label: '메일 발송(알림)', group: 'service', mod: '../mail/service.js', fn: 'mailStatus' },
  { key: 'service.runtime', label: 'Node 런타임 호환성', group: 'service', mod: '../util/runtimeCheck.js', fn: 'runtimeStatus' }, // 2026-10-09 검토 I-06
  // 127회차: 인증 정지 기록 파일을 못 읽는 도구 — 수집은 법인 엣지가 하므로 중앙이 엣지의 이 상태를 볼 수 있어야 한다(값: 파일 기본 이름 · 오류 코드 · 지문 수 — 비밀 · 대상 id 없음).
  //   util/authGuard.js 는 store.js 등이 부팅에 import 한다(캐시 적중 — 새 타이머 없음).
  { key: 'service.authStops', label: '인증 정지 기록 파일', group: 'service', mod: '../util/authGuard.js', fn: 'authGuardFilesStatus' },
  // v2.871: 이슈 알림 — 묶음 발송 수·실패·주소 없는 사람 수·대기 인원(계정명·주소 없음). 엣지 포탈도 자기 이슈 알림을 보낸다.
  { key: 'service.issueNotify', label: '이슈 알림(메일·팀 채팅)', group: 'service', mod: '../issues/notify.js', fn: 'issueNotifyStatus' },
  // v2.908: 이슈 자동화 규칙(위키 체크 · 상위 검토 · P0 채팅 실행 수 · 실패) · 다른 알람/백업 실패 → 이슈 자동 등록(만든 수 · 상한 · 실패). 계정명 · 주소 없음.
  { key: 'service.issueAutomation', label: '이슈 자동화 규칙', group: 'service', mod: '../issues/automation.js', fn: 'automationStatus' },
  { key: 'service.issueAlertAuto', label: '다른 알람 → 이슈 자동 등록', group: 'service', mod: '../issues/alertIssues.js', fn: 'alertIssuesStatus' },
  { key: 'service.sanStorageNotify', label: 'SAN 스토리지 성능 알림', group: 'service', mod: '../sanswitch/storagePerfNotify.js', fn: 'storagePerfNotifyStatus' }, // v2.953 — 중앙만(엣지는 보내지 않음 · 상태는 꺼짐으로 보고)
  { key: 'service.storageInspectSchedule', label: 'PowerScale 주간 점검 회차 · 보고서', group: 'service', mod: '../storage/inspect/schedule.js', fn: 'inspectScheduleStatus' }, // v2.965 — 중앙만(엣지는 edge:true)
  { key: 'service.sanStorageReport', label: 'SAN 스토리지 성능 월간 보고서', group: 'service', mod: '../sanswitch/storagePerfReportMail.js', fn: 'storagePerfReportStatus' }, // v2.955 — 알림과 같은 짝(인자 없이 부르면 지금 시각)
  { key: 'service.ossecRunner', label: 'OS 보안 점검 회차', group: 'service', mod: '../ossec/runner.js', fn: 'runnerStatus' }, // v3.78 — 회차 진행 · 마지막 회차(수 · 시각 · 시작한 계정)
  { key: 'service.ossecService', label: 'OS 보안 점검 보안 서비스(띄우는 방식)', group: 'service', mod: '../ossec/supervisor.js', fn: 'supervisorStatus' }, // v3.78 — 길(단위 · 데모 자식 · 설치 필요 + 사유) · 다시 띄운 횟수 · 걸림으로 끝낸 수(설치 안내 경로는 싣지 않는다)
]);

/** 표의 키 집합 — 중앙 수신이 모르는 키를 조용히 받아들이지 않게 한다. */
export const STATUS_KEYS = Object.freeze(new Set(STATUS_SPEC.map((s) => s.key)));

/** 키 → 라벨(중앙 화면이 구버전 엣지의 키도 사람 말로 그릴 수 있게). */
export const STATUS_LABEL = Object.freeze(Object.fromEntries(STATUS_SPEC.map((s) => [s.key, s.label])));
