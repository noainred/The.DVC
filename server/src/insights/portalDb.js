/**
 * 포탈 DB 인벤토리 — 포탈이 실제로 사용하는 모든 데이터 파일(SQLite DB · JSON 레지스트리 ·
 * ndjson 로그)의 경로·파일명·용도·현재 크기·증가 추이를 한 곳에서 보여준다.
 *
 * 설계 메모(운영 환경 고려):
 *  - 파일 stat은 동기지만 개수가 수십 개 수준(O(N))이라 폴링 루프를 블로킹하지 않는다.
 *  - 증가 추이는 프로세스 메모리의 경량 링버퍼에 주기 샘플을 적재한다(파일 미기록 → DB write 없음).
 *  - 하드코딩 목록에 없는 파일도 configDir 스캔으로 자동 포함해 "사용 중 모든 DB"를 빠짐없이 노출.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, clampIntervalMs } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { writeFileQueued, flushQueuedSync } from '../util/queuedWrite.js';   // v3.80 3차: 10분 표본 저장은 대기열 원자 쓰기(스레드 풀)
import { registerStateFile } from '../util/stateFiles.js';
import { dayIndex } from '../util/dayKey.js';
import { linregSlope } from '../util/linreg.js';
import { envPositive } from '../util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
import { ATTEMPT_KEEP_DAYS, HIST_KEEP_DAYS, HIST_VALUE_KEEP_DAYS } from '../pwrotate/prune.js'; // 보존 기간 문구 — 숫자를 여기 다시 적지 않는다

const CONFIG_DIR = config.configDir;
// 옮긴 DB 저장 경로(null = configDir 사용). db-location.json → config.dbDir (v2.379).
const DB_DIR = config.dbDir || null;

// 파일명 → 용도 설명. configDir 스캔 결과에 매칭해 사람이 읽을 설명을 붙인다.
const PURPOSES = {
  // ── SQLite 시계열/대장 ──────────────────────────────────────────────
  'host-temp.db': 'ESXi 호스트 온도 시계열(센서별, 최근 약 5년 보관)',
  'idrac-power.db': 'Dell iDRAC 서버 소비전력 시계열(샘플)',
  'ipam.db': 'IPAM IP 관리대장 — 센터별 IP 인벤토리(외부 공유용)',
  'vcenter-logs.db': 'vCenter 로그 수집 캐시',
  // ── JSON 레지스트리/설정 ────────────────────────────────────────────
  'issue-notify-state.json': '이슈 기한 알림 기록(상태 — 이슈마다 마지막으로 알린 포탈 날짜, v2.871)',
  'issue-filter-mail-state.json': '저장 필터 주간 메일 기록(상태 — 필터 · 받는 사람마다 마지막으로 보낸 포탈 날짜, v2.883)',
  'issue-autocreate.json': '파트 장애 → 이슈 자동 등록 설정(부품 종류 × 장비군 · 우선순위 · 중복·폭주 · 하루 상한, v2.880)',
  'issue-settings.json': '이슈 트래커 설정(자동 할당 규칙 · 알림 · 사람별 메일 주소, v2.871)',
  'issues.json': '이슈 트래커 이슈 · 댓글 · 이력(사용자 데이터, v2.864)',
  'issue-sprints.json': '이슈 스프린트(이름 · 기간 · 목표 · 상태 — 사용자 데이터, v2.882)',
  'issue-filters.json': '이슈 저장 필터(검색식 · 공유 — 사용자 데이터, v2.882)',
  'wiki.json': '위키 스페이스 · 문서 · 판 · 댓글(사용자 데이터, v2.881)',
  'wiki-user.json': '위키 즐겨찾기 · 최근 본 문서 · 조회 수(사용자 데이터, v2.888)',
  'attachments.json': '위키 · 이슈 첨부 목록(사용자 데이터 · 본체는 attachments/ 폴더 — 백업 제외, v2.889)',
  'attach-settings.json': '첨부 전체 상한(MB)(설정, v2.889)',
  'wiki-templates.json': '위키 관리자 템플릿(설정, v2.889)',
  'issue-templates.json': '이슈 관리자 템플릿(설정, v2.907)',
  'issue-alert-auto.json': '다른 알람 · 백업 실패 → 이슈 자동 등록 설정(설정, v2.908)',
  'issue-inbox.json': '포탈 알림함(상태 — 사람마다 최근 100줄 · 30일, v2.908)',
  'usage-settings.json': '기능 사용 기록 설정(켜기 · 머문 시간 기준 · 보관 기간 · 제외 계정 · 고지 문구 · 켜고 끈 기록 — 비밀 없음, v2.913)',
  'vcenters.json': 'vCenter 등록 정보(호스트·계정·위치)',
  'vcenter-order.json': 'vCenter 화면 표시 순서',
  'edge-vc-defaults.json': '엣지별 vCenter 자동 등록 기본값(법인 · 지역 · 자동 켬 — 비밀 없음, 법인 전환 3단계 v3.109)',
  'edge-vc-registry.json': '엣지(법인 포탈)가 올린 vCenter 등록 요약(중앙 — 비밀 · 계정 · 지역 없음, 법인 등록분 대조용 수집 사본, v3.107)',
  'edge-idrac-ranges.json': '엣지(법인 포탈)가 올린 iDRAC 스캔 대역 요약(중앙 — 계정 · 비밀번호 없음, 법인 대역 대조용 수집 사본, v3.124)',
  'users.json': '포탈 사용자/권한/TOTP(2FA) 자격',
  'auth.json': 'Active Directory(LDAP) 로그인 연동 설정(서버·도메인·그룹→역할 매핑) — 로컬 계정은 users.json',
  'idrac.json': 'iDRAC/OME 등록(서버·자격증명)',
  'gpu-guest.json': 'GPU 게스트(패스쓰루) 수집 설정/자격',
  'gpu-physical.json': '물리(베어메탈) 서버 GPU SSH 수집 등록',
  'agent-deploy-targets.json': '에이전트 배포 대상 목록',
  'remote-access.json': '원격 접속(HAProxy 중계) 매핑',
  'collectors.json': '분산 수집 에이전트(컬렉터) 등록',
  'central-inventory.json': '중앙이 수집한 사이트 인벤토리 캐시',
  'nsx.json': 'NSX Manager 등록부(주소·접속 계정 — 비밀 봉인, 0600)',
  'alerts.json': '알림(이메일/웹훅) 설정',
  'metrics.json': '지표 샘플링 설정',
  'emergency-stop.json': '긴급중단(수집 전체 정지) 상태 플래그',
  'security-session.json': '세션 보안 정책(만료·잠금)',
  'llm.json': '로컬 LLM(Ollama) 연결 설정',
  'packages.json': '업그레이드/설치 패키지 소스 설정',
  'os-scan.json': '실제 OS(게스트) 스캔 설정',
  'ipam-scan.json': 'IPAM 능동 스캔 설정',
  'ipam-scan-agents.json': 'IP 스캔 에이전트별 마지막 보고(시각·스캔 수·응답 수)',
  'ipam-changes.json': 'IP 스캔이 본 변화 기록(새 미등록 IP · MAC 변경 · 충돌 의심 · 호스트명 변경 — 최근 5,000건 · 180일)',
  'ipam-change-baseline.json': 'IP 스캔 대역 줄마다 첫 완료 스캔 시각(새 미등록 IP 판정의 기준선)',
  'ipam-vcrange-migration.json': 'vCenter 별 스캔 대역 → 에이전트 1회 이전 기록(v2.691 — 옮긴 곳·남긴 사유·백업 파일명)',
  'ipam-scan-history.json': 'IPAM 스캔 이력',
  'ipam-scan-results.json': 'IPAM 스캔 결과(최근)',
  'ipam-scan-runs.json': 'IPAM 스캔 실행 기록',
  'backup.json': '구성 백업 스케줄 설정',
  'vcenter-logs.json': 'vCenter 로그 수집 설정',
  'vcenter-logs-cursor.json': 'vCenter 이벤트 수집 커서(읽은 마지막 시각·온전한 시각 — 상태, v2.765)',
  'capture-monitors.json': '네트워크 상시 모니터(캡처) 정의',
  'capture-history.json': '네트워크 트래픽 캡처 이력',
  'central-agent-tokens.json': '중앙↔에이전트 인증 토큰',
  'agent-assignments.json': 'iDRAC 위임 스캔 IP 배정',
  'agent-config.json': '현재 코드에서 쓰지 않는 파일(예전 버전이 남긴 것으로 추정 — 중앙의 엣지 설정 사본은 central-agent-config.json)',
  // ── ndjson 추가형 로그 ──────────────────────────────────────────────
  'audit.ndjson': '감사 로그 — 관리 작업 이력(추가형)',
  'login-fails.ndjson': '로그인 실패 기록(추가형)',
  'login-history.ndjson': '로그인 성공 기록 — 설정 › 로그 › 최근 로그인 · 로그인 횟수(추가형, 366일)',
  'net-issues.ndjson': '네트워크 장애 탐지 로그(추가형)',
  'vcenter-logs.ndjson': 'vCenter 로그(파일 폴백, ndjson)',
  // ── v2.376~377 신규 ────────────────────────────────────────────────
  'vmperf.json': 'VM 성능 트래킹 설정(보존기간·대상 vCenter)',
  'vm-track.db': 'VM 수량·데이터스토어 사용량 추이(하루 2회 슬롯 스냅샷 + 변경분)',
  'snap-history.db': 'VM 별 스냅샷 이력(하루 1번 — 스냅샷이 있는 VM · 스냅샷 하나의 생김/없어짐) 400일 — 특수 기능 › 스냅샷 있는 VM(v3.26.0)',
  'os-inventory.db': '실제 설치 OS — VMware Tools 보고 VM 별 최신값 · OS 변경 이력(3년) · 게스트 조회 결과(예전 os-inventory.json) — 특수 기능 › 실제 OS 확인(v3.69)',
  'capacity.db': '포탈 서버 자신의 리소스(CPU·메모리·디스크·네트워크) 샘플 — 리소스 적정성 진단용',
  'veeam-snap.db': 'Veeam 스냅샷 이벤트(생성·제거만 · 최근 31일) — vCenter 카드 백업 수량·VM 화면 Veeam 백업 시도를 바로 계산',
  'veeam-history.db': 'Veeam 일 단위 이력(라이선스 사용·만료 · 저장소 용량) 400일 — EM 탭 추이·소진 예측(v2.788)',
  'gpu-alloc.db': 'GPU 할당율 일 단위 이력(법인별 용량 · 할당) 800일 — GPU 할당율 › 추이 · 소진 예상(v2.939)',
  'ping-monitor.db': '핑 모니터 응답/손실 시계열',
  'storage-history.db': '스토리지 장비(8종) 용량 이력',
  // ── v2.613 PERSIST2613-02: DB 위치 이전 대상(insights/dbLocation.js MIGRATABLE) 19개 중 13개가 여기 없어 '포탈 DB' 화면이
  //    용도 없이('SQLite 데이터베이스' 폴백) 나열했다. 테스트가 MIGRATABLE ⊆ PURPOSES 를 고정한다 — 새 DB 를 MIGRATABLE 에
  //    넣으면 여기에도 적어야 한다(한 줄 설명은 dbLocation 의 label 과 같은 뜻으로).
  'sanswitch-perf.db': 'SAN 스위치 포트 처리량 표본(포트별 초당 바이트 — 화면은 bps)·포트 연결 정보(v2.410)',
  'rma-history.db': '원격 명령(RMA) 실행 이력(v2.416)',
  'keyvault.db': '키볼트 — 대상 전용 계정의 비밀 값(암호문) · 변경 이력(값 없음)',
  'pwrotate.db': '서버 관리자 비밀번호 일괄 변경 — 회차 · 원장(값은 암호문) · 시도 기록(v3.92)',
  'pwrotate-demo.db': '서버 관리자 비밀번호 일괄 변경의 데모 원장 — 데모 모드에서 돌린 회차 · 가짜 결과(실제 원장 pwrotate.db 와 따로, v3.141)',
  'rma-tests.db': '원격 명령(RMA) 점검 결과(v2.418)',
  'dirusage.db': '폴더 사용량 리포트 이력(엣지 공유 폴더 Top-N)',
  'pdu.db': 'PDU 전력·온습도 이력(v2.424)',
  'rack.db': '랙 실장도 원장(데이터센터 · 전산실 · 랙 · 장비 배치 · 변경 이력)',
  'guest-disk.db': '게스트 디스크 회수 리포트 추이(변경분 저장, v2.459)',
  'curuser.db': "'현재 사용자' 로그인 사용자 수 추이(v2.520)",
  'san-health.db': 'SAN 스위치 월간 점검 이력(최근 N회 비교, v2.522)',
  'san-storage-check.db': 'SAN 스토리지 성능 점검 결과 이력(바뀌었거나 1시간마다 한 건 · 최근 N회 비교, v2.955)',
  'horizon-sessions.db': 'Horizon 실시간 사용자(세션) 추이(v2.525)',
  'part-faults.db': '물리 파트(부품) 장애 이력 — 열림/변화/해소 전이만 적재(v2.547)',
  'disk-bad.db': '디스크 배드 섹터 이력 — iDRAC Lifecycle 로그의 물리·가상 디스크 기록(PDR/VDR) · 서버별 읽은 구간 · 자리별 시리얼 이력(v3.8.0)',
  'bm-usage.db': '베어메탈 사용률(CPU·메모리·디스크·네트워크·HBA) 원시 90일 + 일 롤업(v2.550)',
  'link-check.db': '통신 점검 이력(중앙↔엣지·vCenter 링크 표본·이벤트·일 롤업, v2.552)',
  'cvp.db': 'Arista CloudVision(CVP) 네트워크 스위치 — 장비·포트 최신값·포트 사용량 이력(v2.608)',
  'cvp-cfgbak.db': 'CVP 설정 백업 — 비밀 줄을 가린 장비 설정 판(바뀐 판만) · 장비 상태 · 기준 판(v3.60)',
  'cvp-flow.db': 'CVP 흐름(sFlow · IPFIX) — 5분 · 시간 · 하루 구간 상위 대화 요약(원 패킷 없음) · 보낸 장비 · 엣지 수신기 상태(v3.62)',
  'cvp-l3.db': 'CVP 경로 표 — 장비별 인터페이스 IP · 경로 표 · ARP 최신 한 벌(경로 추적 · v3.62)',
  'log-analysis-stats.json': '로그 분석 누적 통계(로그 줄 종류별 개수 — 최근 7일, 시간 단위)',
  'portal-db-size-history.json': '포탈 DB 크기 표본(이 화면의 증가량·용량 예측용 — 10분 표본 + 일 표본 400일, v2.674)',
  'bmstor-history.db': '베어메탈 스토리지 디스크 사용량 12시간 이력 — 서버·그룹·합계(v2.635)',
  'bmstor-io.db': '베어메탈 스토리지 디스크 I/O 시계열 — 원시(수집마다) · 15분 · 1시간 집계(v2.915)',
  'vm-dns.db': 'VM DNS 서버 설정 변경 이력 — VM 별 최신값 + 바뀐 것만(v2.696)',
  'svc-status.db': '포탈 서비스 상태 모니터링 측정 이력 — 대상(id·주소·포트)별 원시 표본 · 30분 칸 · 최신값과 평소 · 상태 변화(v3.54)',
  'xfer-speed.db': '법인 간 전송 속도 측정 이력 — 엣지·방향별 원시 + 일 요약 + 최신값(v2.735)',
  'publicapi-actions.db': '연동 키 쓰기 — 승인 요청 · 중복 방지 기록 · 쓰기 기록(거절 포함, 90일)(v3.140)',
  'usage.db': '기능 사용 현황 — 사용자 × 화면 × 날 열람 수 · 머문 시간 일 집계 + 계정별 마지막 이름 · 역할(v2.913)',
  'periodic.db': '정기 점검 보고 보관함 — 일일 · 주간 · 월간 · 분기 회차(항목 판정 · 법인 행 · 근거) · 전달 기록(v3.32) · 백업 적재 원장(VM 단위 백업 결과 관측 · 날 판정, v3.59)',
  'periodic-demo.db': '정기 점검 보고 백업 적재의 데모 원장 — 데모 모드에서 데모(목) 자료로 쌓은 관측 · 날 판정(실제 원장 periodic.db 와 따로 · 데모 정리가 비운다, v3.87)',
  'focusmon.db': '서버 집중 모니터링 기록 — 서버별 1분 묶음(CPU · 메모리 · 네트워크 · 디스크 iostat) · CPU 상위 30 프로세스 · 수집 기록(30일 보관, v2.976)',
  'focusmon-targets.json': '서버 집중 모니터링 대상 서버 등록부(이름 · IP · 포트 · 계정 · 담당 노드 · 보관 설정 — 비밀번호 · 개인키 없음, v2.976)',
  'focusmon-sessions.json': '서버 집중 모니터링 계속 수집 정의(상태 — 재시작 뒤 이어서 수집할 서버 · 주기, v2.976)',
  'focusmon-keys.json': '서버 집중 모니터링 엣지 공개키 기록(상태 — 엣지가 올린 공개키 · 지문 · 마지막 동기화 시각, v2.976)',
  'focusmon-auth-stops.json': '서버 집중 모니터링 키 로그인 거부 정지 기록(상태 — 거부된 서버는 사람이 다시 연결을 누를 때까지 접속하지 않는다, v2.976)',
  'audit-push-cursor.json': '엣지 작업 기록 중앙 보내기 커서 — 중앙이 받은 마지막 줄과 앞 두 줄의 해시 · 시각(상태 — 원본은 audit.ndjson, v3.106)',
  'focusmon-bench.json': '서버 집중 모니터링 디스크 속도 측정 작업 · 서버별 준비 상태 · 마지막 시도(상태 — 결과 본문은 focusmon DB, v3.121.0)',
  'focusmon-audit.json': '서버 집중 모니터링 디스크 점검 작업 · 서버별 준비 상태 · 마지막 연결 오류(상태 — 결과 본문은 focusmon DB, v3.11.0)',
  'focusmon-alert-rules.json': '서버 집중 모니터링 알림 규칙(지표 · 문턱 · 지속 · 대상 · 심각도 — 비밀 없음, v3.16.0)',
  'focusmon-alert-state.json': '서버 집중 모니터링 알림 판정 상태(규칙 × 서버의 발생 · 보류 · 정상 — 재시작 뒤 알림 폭주를 막는 캐시, v3.16.0)',
  'isidu.db': '아이실론 디렉터리 사용량 이력 — 조사(du)마다 사용자 폴더 전체 크기 + 대상별 최신(v2.736)',
  'isidu-settings.json': '아이실론 디렉터리 사용량 조사 대상(아이실론·경로·주기·실행 노드·보존일 — 비밀 없음, v2.736)',
  'isidu-edge-targets.json': '엣지가 받은 아이실론 디렉터리 사용량 대상 사본(상태 — 원본은 중앙, v2.736)',
  'isidu-push.json': '아이실론 디렉터리 사용량 엣지 push 커서(상태 — 어디까지 중앙에 보냈는지, v2.736)',
  'upgrade-status.json': '업그레이드 확인·적용·자동 확인 기록(상태 — 재시작 뒤에도 업그레이드 화면이 언제 무엇을 했는지 보이게, v2.736.2)',
  'veeam-portal-vms.json': '포탈로 백업한 VM 목록(마지막 요청·결과·포탈 잡에서 뺌·삭제·최근 복원 — vCenter 폴더 트리 Portal 배지, v2.819)',
  'veeam-backup-runs.json': 'Veeam 백업 실행·복원 요청 기록(최근 100건 · VM 별 세션 결과, v2.818)',
  'veeam-backup-run.json': 'Veeam 백업 실행 설정(포탈 전용 잡 접두·서버별 저장소·보존·vCenter 이름, v2.818)',
  'upgrade-signature-override.json': '업그레이드 서명 확인 시한부 끄기(설정 소유자 + OTP · 시한이 지나면 무효 — 엣지로 퍼지지 않게 상태 파일, v2.809)',
  'scan-journal.json': '실행 중 스캔 기록(상태 — 업그레이드·재시작으로 끊긴 아이실론 du·iDRAC·IP 스캔을 다음 기동이 자동으로 다시 시작, v2.737)',
  'upgrade-kept-bundles.json': '중앙이 패키지 폴더에 보관한 업그레이드 번들 기록(상태 — 엣지 자동 업그레이드가 뒤처진 엣지에 다시 밀고 /dl 이 내주는 번들의 정리 대상, v2.859)',
  'isidu-mail-state.json': '아이실론 디렉터리 사용량 결과 메일 기록(상태 — 대상별 마지막으로 다룬 조사·실패 알림 시각·마지막 발송 결과, v2.738)',
  // ── v2.613 PERSIST2613-02: 신규 기능의 설정·등록부 JSON(화면에서 편집 — 백업 대상).
  'storage-devices.json': '스토리지 장비 등록부(호스트·계정·수집 방식·담당 엣지 — 비밀번호 봉인)',
  'sanswitch-devices.json': 'SAN 스위치 등록부(호스트·계정·담당 엣지 — 비밀번호 봉인)',
  'hyperv.json': 'Windows Hyper-V 등록부(클러스터·독립 호스트 — 호스트 주소·SSH 계정·소속 법인·담당 엣지 — 비밀번호 봉인, v3.133)',
  'pdu-devices.json': 'PDU 등록부(호스트·SSH CLI 계정·담당 엣지 — 비밀 봉인)',
  'cvp-servers.json': 'Arista CloudVision(CVP) 서버 등록부(주소·토큰/계정·담당 엣지 — 비밀 봉인, v2.608)',
  'veeam-servers.json': 'Veeam Backup & Replication 서버 등록부(주소·계정·연결 vCenter·담당 엣지 — 비밀번호 봉인, v2.751)',
  'veeam-latest.json': 'Veeam 서버별 마지막 백업 상태(상태 — 작업·VM·실행 중 백업, 중앙 직접 수집 + 엣지 push, v2.751)',
  'diskbad-cursors.json': '디스크 배드 섹터 — 서버마다 지난번 읽은 가장 새 Lifecycle 로그 항목(상태 — 6시간 점검이 새 로그만 읽게. 지우면 다음 점검이 처음부터 읽는다, v3.8.0)',
  'diskbad-auth-stops.json': '디스크 배드 섹터 iDRAC 로그인 실패 정지 기록(상태 — 자격증명이 바뀌면 자동 재개, v3.8.0)',
  'veeam-auth-stops.json': 'Veeam 서버 인증 실패 정지 기록(상태 — 자격증명이 바뀌면 자동 재개, v2.751)',
  'veeam-em.json': 'Veeam Enterprise Manager 등록부(주소·계정 — 비밀번호 봉인 · 중앙 전용, v2.788)',
  'veeam-em-latest.json': 'Veeam Enterprise Manager 별 마지막 수집 결과(상태 — 요약·작업·세션·저장소, v2.788)',
  'veeam-em-map.json': 'Veeam Enterprise Manager 백업 서버 매핑(사람이 정함 — 법인 vCenter · 포탈 B&R 등록 짝, v2.788.1)',
  'vm-list-prefs.json': 'VM 목록 내보내기 내 저장값(계정별 — 기본값 · 1~5칸의 고른 항목·형식, v2.798)',
  'veeam-em-vms.json': 'Veeam Enterprise Manager 가 알려 준 VM 별 최신 백업 기록(작업 결과·복원 지점 — vCenter 화면 반영, v2.795)',
  'veeam-em-auth-stops.json': 'Veeam Enterprise Manager 인증 실패 정지 기록(상태 — 자격증명이 바뀌면 자동 재개, v2.788)',
  'veeam-license-alert-state.json': 'Veeam 라이선스·지원 만료 알림 단계(상태 — 재시작 뒤 같은 알림을 다시 보내지 않게, v2.788)',
  'cvp-settings.json': 'CVP 수집 설정(켜짐·주기·보존일·동시성·장비 시한, v2.608)',
  'cvp-cfgbak.json': 'CVP 설정 백업 설정(켜짐 · 받는 시각 · 보존 · 더한 가림 낱말 · 메일 요약, v3.60)',
  'cvp-flow.json': 'CVP 흐름 수신 설정(켜짐 · 포트 · 상한 · 표본 비율 · 보관 · 더한 허용 송신원, v3.62)',
  'cvp-cfgbak-key.json': 'CVP 설정 백업 비밀 줄 지문(HMAC) 키 — 봉인 · 엣지에 내려보냄(v3.60)',
  'bareos-edge-directors.json': '엣지가 받은 Bareos 법인 Director 대행 사본(상태 — 원본은 중앙 bareos.json · 콘솔 비밀번호 봉인, v2.824)',
  'bareos.json': 'Bareos 연동 설정(Director 주소·콘솔 계정 — 비밀번호 봉인 · 기본 JobDefs·FileSet · vCenter 별 사이트 FD·SD 매핑, v2.820)',
  'bareos-jobs.json': 'Bareos VM 백업 대상 원장(vCenter·VM·Director 잡 이름·최근 실행·복원 이력 — 자격증명 없음, v2.820)',
  'bareos-auth-stops.json': 'Bareos Director 인증 실패 정지 기록(상태 — 자격증명이 바뀌면 자동 재개 · 엣지 대행 사본은 edge-director: 키, v2.820)',
  'bareos-mail-state.json': 'Bareos 실패 알림 메일 커서(상태 — 대상별 마지막으로 판정한 jobid · 재시작 뒤 같은 메일을 다시 보내지 않게, v2.822)',
  'bareos-policy.json': 'Bareos Director 정책 수집본(상태 — 하루 1회: 스케줄 · 7일 예정 · 풀 · 볼륨 요약 · JobDefs · FileSet · 명령마다 마지막 성공 값과 시각 — 자격증명 없음, v2.839)',
  'vm-dns-policy.json': 'VM DNS 승인 정책(법인별 승인 DNS 주소·CIDR · 공인 DNS 판정, v2.696)',
  'bm-storage.json': '베어메탈 스토리지 서버 등록부 + 수집 주기(마운트 경로·SSH 계정 — 비밀 봉인, v2.340)',
  'horizon.json': 'Horizon 커넥션 서버 등록(주소·계정 — 비밀 봉인)',
  'horizon-sessions.json': 'Horizon 실시간 사용자(세션) 수집 설정(켜짐·주기·보존일·페이지 상한, v2.525)',
  'curuser-settings.json': "'현재 사용자' 수집 설정(대상 폴더·주기·보존일·신선도 배수, v2.520)",
  'bmusage-settings.json': '베어메탈 사용률 수집 설정(법인별 켜짐·주기·보존일·임계 알림·Enterprise 동의, v2.550)',
  'bmusage-distribute.json': '베어메탈 사용률 설정의 엣지 배포(켬·제외 엣지, 중앙 — v2.627)',
  'bmusage-central.json': '엣지가 받은 베어메탈 사용률 설정 중앙 배포 사본(상태 — 원본은 중앙, v2.627)',
  'linkcheck-settings.json': '통신 점검 설정(켜짐·주기·단계별 시한·엣지 짝·보존일, v2.552)',
  'svc-status-settings.json': '포탈 서비스 상태 모니터링 설정(측정 켜짐 · 주기 · 시한 · 동시성 · 끊김/지연 기준 · 보관 · 종류 · 알림 · 측정 제외, v3.54)',
  'xfer-speed-settings.json': '법인 간 전송 속도 측정 설정(켜짐·간격 실행·예약 실행·크기·동시성·시한·느려짐 기준·제외 엣지·보존일, v2.735)',
  'partfault-settings.json': '물리 파트 장애 기능 스위치(중앙·엣지별) + 이력 보존일(v2.548 · v2.613)',
  'disk-bad-settings.json': '디스크 배드 섹터 이력 설정 — 6시간 자동 점검(기본 꺼짐) · 새 기록 메일 · 법인별 담당자 메일(v3.8.0)',
  'storage-intervals.json': '스토리지 수집 주기 중앙 배포값(엣지별 지정 키만, v2.409)',
  'storage-collect-mail.json': '스토리지 수집 실패 메일 설정(켜짐 · 연속 실패 횟수 · 회복 메일 · 관리자 포함 · 추가 받는 사람, v3.90.0)',
  'storage-collect-mail-state.json': '스토리지 수집 실패 메일 상태(장비별 마지막 결과 · 연속 실패 · 알린 커서 — 1분 틱이 바뀐 때만 쓴다, v3.90.0)',
  'storage-inspect.json': 'PowerScale 장비 점검 설정(주간 요일 · 시각 · 보고서 메일 · 받는 사람 · 판정 기준, v2.965)',
  'storage-inspect-runs.json': 'PowerScale 장비 점검 결과 이력(상태 — 장비마다 최근 12회의 읽은 값 · 오류, v2.965)',
  'storage-inspect-ring.json': 'PowerScale 장비 점검 결과 중앙 미전송분(상태 — 엣지 · 다음 storage push 에 싣는다, v2.965)',
  'storage-inspect-state.json': 'PowerScale 주간 점검 일정 기록(상태 — 마지막 회차 · 보고서 메일 발송, v2.965)',
  // ── v2.613 PERSIST2613-02: 백업이 '상태·캐시' 로 분류하는 파일(backup/service.js RUNTIME_STATE_NAMES) 전부에 용도를 적는다 —
  //    테스트가 그 목록 ⊆ PURPOSES 를 고정한다. 폴러·엣지 push 가 스스로 다시 쓰는 파일이라 편집 대상이 아니다.
  'central-agent-config.json': '엣지가 push 한 자기 설정 사본(중앙 백업 번들에 포함 — 비밀은 엣지가 REDACTED 로 보낸다)',
  'central-fleet.json': '엣지가 push 한 베어메탈(fleet) 집계 캐시(TTL 30분)',
  'central-pdu.json': '엣지가 push 한 PDU 스냅샷 캐시',
  'central-hyperv.json': '엣지가 push 한 Hyper-V 스냅샷(호스트·VM 목록) 보관 — 보고가 끊겨도 지우지 않고 낡은 값으로 표시(v3.133)',
  'central-agent-storage.json': '엣지가 push 한 스토리지 장비 스냅샷 캐시',
  'central-agent-sanswitch.json': '엣지가 push 한 SAN 스위치 스냅샷 캐시',
  'central-agent-sanswitch-perf.json': '엣지가 push 한 SAN 스위치 포트 사용량 상태(엣지별 마지막 push·표본 수)',
  'central-agent-gpu-guest.json': '중앙이 엣지별로 배포하는 GPU 게스트 수집 설정 사본(엣지가 pull — 비밀번호 포함 0600)',
  'central-agent-cvp.json': '엣지가 push 한 CVP 수집 상태 캐시(엣지별 마지막 push·장비 수·오류, v2.608)',
  'central-unsupported-servers.json': 'iDRAC 스캔이 찾은 비-Dell(미지원) 서버 보관소(위임 스캔 결과 포함, v2.495)',
  'agent-results.json': '에이전트(엣지) 위임 iDRAC 스캔 결과 보관소',
  'active-sessions.json': "'단일 세션 강제(ID 공유 금지)' 용 계정별 마지막 로그인 세션 ID(손상이면 재로그인)",
  'sanswitch-perf-push.json': '엣지 SAN 포트 사용량 push 커서(마지막으로 보낸 rowid)',
  'cvp-push.json': '엣지 CVP 포트 사용량 push 커서(마지막으로 보낸 rowid, v2.608)',
  'cvp-cfgbak-state.json': 'CVP 설정 백업 실행 기록(오늘 받았는가 · 메일 보낸 날, v3.60)',
  'secfeed-state.json': '보안 자료 꾸러미 상태(지금 · 앞 판 · 보류한 판 · 마지막 확인 · 자동 적용 멈춤, v3.79)',
  'secfeed-settings.json': '보안 자료 꾸러미 받기 설정(주기 확인 켬/끔 · 주기 · 받는 주소, v3.79)',
};
/** v2.613 PERSIST2613-02: 카탈로그 대조 테스트용 — MIGRATABLE·RUNTIME_STATE_NAMES 가 전부 설명을 갖는지 본다. */
export { PURPOSES };

/**
 * DB 상세 설명(v2.378) — "이 DB 가 정확히 무엇을 보관하는가"를 운영자가 판단할 수 있게 쓴다.
 * keeps: 보관 내용 · writer: 누가 쓰는지 · retention: 보존 정책 · note: 주의/삭제 가능성.
 * 여기 없는 파일은 PURPOSES 한 줄 설명으로 폴백한다(하드코딩 목록에 없어도 화면에 나온다).
 */
const DETAILS = {
  'host-temp.db': {
    keeps: 'ESXi 호스트 온도(temp_host)·클러스터/vCenter 평균(temp_cluster·temp_vc), GPU 사용률(gpu_util·gpu_cluster·gpu_vc), 데이터스토어 사용량(ds_usedgb), 포탈 자체 프로세스 메모리(mem_*) 시계열. 원본 samples 와 시간당 롤업 samples_hourly 두 테이블을 함께 유지한다.',
    writer: 'metrics 샘플러(기본 1분 주기) — 설정 › 지표 수집에서 주기·보존 변경 가능',
    retention: '설정값(기본 약 5년/1830일). 매 20틱마다 1회 prune(ts < 기준) + 롤업 동시 정리',
    note: '이름은 host-temp 지만 실제로는 포탈의 범용 시계열 DB 다(온도·GPU·DS·메모리 공용). 삭제하면 온도/GPU/용량예측 히스토리가 사라진다(현재값은 재수집됨).',
  },
  'idrac-power.db': {
    keeps: 'Dell iDRAC/OME 서버의 소비전력 샘플(서버별 W)과 시간당 롤업(power_hourly). 전력 대시보드·FinOps(kWh·비용·CO2) 계산의 원천.',
    writer: 'iDRAC 폴러(등록 서버 대상, 기본 30초~분 단위)',
    retention: '기본 90일(IDRAC_RETENTION_DAYS). 10틱마다 prune',
    note: '최신값은 인메모리 캐시(withLatestCache)로 O(1) 조회한다 — getDb() 래퍼를 우회한 직접 쓰기는 캐시를 낡게 만든다.',
  },
  'keyvault.db': {
    keeps: '키볼트 — 대상 전용 계정 · 구분 전체 계정의 비밀 값(칸마다 암호문) · 사용자가 만든 구분 · 언제 누가 바꿨는지(값 없음). 지금은 베어메탈 서버의 계정이 들어 있다.',
    writer: '설정 › 보안 › 키볼트에서 계정 · 구분을 바꿀 때, 서버를 저장 · 가져오기 · 삭제할 때, 일괄 비밀번호 변경이 저장 계정을 갱신할 때(주기 쓰기 없음)',
    retention: '원장 성격 — 시간 기반 prune 없음. 변경 이력만 최근 20,000건',
    note: '자격증명 저장 방식이 ‘암호화’ 인 포탈에서만 생긴다. 값은 설치본 키로 암호화돼 있어 키 파일 없이는 읽을 수 없다. 읽지 못하면 그 계정으로는 접속하지 않는다.',
  },
  'pwrotate.db': {
    keeps: '서버 관리자 비밀번호 일괄 변경(v3.92) — 회차 · 대상별 진행 상태 · 원장(현재/이전/예정 값은 칸마다 암호문) · 변경 이력 · 로그인 시도 기록 · 로그인 정보 조사 결과 · 기록 번호(원장의 줄이 어느 접속처의 서버인가) · AD 컴퓨터 목록.',
    writer: '운영 작업 › 서버 관리자 비밀번호 일괄 변경(사람이 시작한 회차 · 검증 · 재검증)',
    retention: `원장 · 회차 기록은 시간으로 지우지 않는다. 로그인 시도 기록 ${ATTEMPT_KEEP_DAYS}일 · 변경 이력 ${HIST_KEEP_DAYS}일(값이 실린 이력은 ${HIST_VALUE_KEEP_DAYS.toLocaleString('en-US')}일이 지나고 그 뒤에 검증된 새 값이 있을 때만) — 약 6시간마다 조각으로 정리. 회차를 닫으면 그 회차의 기존 비밀번호 후보를 지운다.`,
    note: '⚠ 지우면 바꾼 비밀번호의 기록이 사라진다(서버에 들어갈 값을 잃는다). 값은 설치본 키로 암호화돼 있어 키 파일 없이는 읽을 수 없다 — 포탈 밖 사본(원장 탭)을 따로 둘 것.',
  },
  'pwrotate-demo.db': {
    keeps: '서버 관리자 비밀번호 일괄 변경의 데모 원장(v3.141) — 데모 모드에서 돌린 회차 · 가짜 결과 · 데모에서 넣은 추가 대상과 AD 연결. 실제 서버의 비밀번호는 없다.',
    writer: '데모 모드(데이터 소스 mock)에서 운영 작업 › 서버 관리자 비밀번호 일괄 변경을 쓸 때만',
    retention: 'pwrotate.db 와 같은 규칙(데모 모드인 동안에만 정리). 실제 데이터 소스로 바꿔도 지우지 않는다 — 읽지도 않는다.',
    note: '지워도 실제 원장(pwrotate.db)에는 영향이 없다. 데모에서 돌려 본 회차의 기록만 사라진다.',
  },
  'ipam.db': {
    keeps: 'IPAM IP 관리대장 — 센터/vCenter별 IP 인벤토리(IP·호스트명·소유·상태·관측 시각). 포탈 스냅샷에서 파생한 원장을 그대로 반영(syncLedger).',
    writer: 'store.refresh 후 IPAM 동기화(쓰기는 워커 스레드 ipam/writeWorker.js)',
    retention: '원장 성격 — 시간 기반 prune 없음(현재 인벤토리를 반영해 전량 갱신)',
    note: '⚠ 외부 프로그램이 직접 읽는 공유 파일이라 WAL 로 바꾸지 않는다(저널 기본 유지). 삭제하면 외부 연동이 끊긴다.',
  },
  'vcenter-logs.db': {
    keeps: 'vCenter 이벤트/태스크 로그 수집 캐시(시각·vCenter·심각도·유형·사용자·대상·메시지).',
    writer: '로그 폴러(설정 › 로그 수집 주기)',
    retention: '설정값(로그 화면에서 보존일수 지정, 0=무제한)',
    note: '검색·CSV 내보내기의 원천. 용량이 가장 빠르게 늘 수 있는 DB — 보존일수로 통제한다.',
  },
  'vm-track.db': {
    keeps: 'VM 수량 추이 스냅샷(snaps: 슬롯·vCenter별 총 VM 수·증감 요약), 증감 상세(changes: 생성/삭제/전원변경 VM), 데이터스토어 변경(ds_changes)·시계열(ds_series, 변경분만)·로스터(roster·ds_roster).',
    writer: 'vmtrack 폴러(하루 2회 슬롯 00시·12시 + 수동 스냅샷)',
    retention: 'prune 용 ts 인덱스 유지 — 슬롯 기반이라 증가가 완만',
    note: '전량 로스터를 매 슬롯 적재하지 않고 변경분만 저장한다(5,850 VM·1,100 DS 규모에서 연 수백만 행을 피하기 위함).',
  },
  'os-inventory.db': {
    keeps: 'VMware Tools 가 보고한 실제 설치 OS 의 VM 별 최신 1행(vm_os_latest — 원문 칸 · 처음 본 시각 · 마지막 관측 시각) · OS 가 바뀐 때만 1행(vm_os_change) · 게스트 조회 결과(vm_os_guest — 예전 os-inventory.json).',
    writer: 'OS 기록기(60초 틱 — 수집 결과만 읽고 보고 시각이 앞으로 간 VM 만 · vCenter 왕복 없음 · 중앙 전용) · 게스트 조회(osScanner — 바뀐 행만 2초 묶음)',
    retention: '최신값은 VM 이 지워질 때까지(온전히 읽은 vCenter 에서 사라진 VM · 등록에서 지운 vCenter) · 변경 이력 3년(청크 정리)',
    note: '종류 · 버전 판정은 저장하지 않는다(읽을 때 판정 코어가 한다 — 코어를 고쳐도 옛 판정이 남지 않게). 게스트 조회 결과는 os-inventory.json 으로도 내보낸다(백업 · 이전 판) — 다른 판이 고친 것은 그 뒤 바뀐 레코드만 합친다.',
  },
  'snap-history.db': {
    keeps: 'vCenter 별 그날 합계(snap_vcday — 못 읽은 날은 사유만) · 그날 스냅샷이 있던 VM(snap_day) · 스냅샷 하나의 생애(snap_item — 처음 본 날 · 마지막으로 본 날 · 없어진 날).',
    writer: '스냅샷 이력 폴러(하루 1번 — 기본 3시 뒤, 못 읽은 vCenter 는 같은 날 다시 시도) · vCenter 왕복 없음',
    retention: '400일(SNAPHIST_RETENTION_DAYS, 30~3650) · 청크 정리',
    note: '스냅샷이 있는 VM 만 넣는다(전체 VM 을 매일 넣지 않는다). 못 읽은 vCenter 의 날은 0 이 아니라 빠진 날로 남는다. 이 파일이 없으면 추이 · 7일 변화 · 정리된 것만 비고 스냅샷 화면은 그대로다.',
  },
  'veeam-history.db': {
    keeps: 'B&R 서버별 라이선스 사용·만료 하루 한 점(license_daily) · Enterprise Manager 저장소별 용량·여유 하루 한 점(repo_daily).',
    writer: '라이선스 감시(1시간마다 — B&R 결과의 라이선스) · Enterprise Manager 폴러(수집 직후 저장소 용량)',
    retention: '400일 · 청크 정리',
    note: '같은 날 다시 쓰면 그날 값을 갱신한다(이중 계수 없음). 이 파일이 없으면 추이만 비고 나머지 화면은 같다.',
  },
  'gpu-alloc.db': {
    keeps: '법인(vCenter)별 GPU 용량 · 할당(켜진 VM) · GPU 장수 · 호스트 수 하루 한 점(alloc_daily).',
    writer: 'GPU 할당 이력 수집기(1시간마다 — 스냅샷만 읽는다, vCenter 왕복 0)',
    retention: '800일 · 청크 정리',
    note: '용량·할당을 모두 아는 법인만 쌓는다(부분 합 금지). 같은 날 다시 쓰면 그날 값을 갱신한다. 이 파일이 없으면 추이만 비고 나머지 화면은 같다.',
  },
  'veeam-snap.db': {
    keeps: 'vCenter 이벤트 중 스냅샷 생성·제거 행만(snap_ev) · 백필 진행 기록(snap_meta) · 엣지가 보낸 Veeam 스냅샷 요약(snap_edge — 중앙).',
    writer: 'vCenter 로그 폴러(이벤트 적재 때 함께) · 업그레이드 뒤 한 번 로그 DB 에서 백필(8일 먼저, 그다음 31일) · 엣지 Veeam push 수신',
    retention: '31일(사용자 지시 — 최근 1달) · 청크 정리',
    note: '화면이 로그 DB(전 이벤트)를 요청마다 검색하던 것을 대신한다 — 이 파일이 없거나 열리지 않으면 예전 방식(느림)으로 계산한다.',
  },
  'capacity.db': {
    keeps: '포탈이 설치된 서버 자신(중앙·엣지)의 CPU·메모리·디스크·네트워크 사용량 샘플 — 리소스 적정성 진단용(vCenter 클러스터 용량과는 무관).',
    writer: 'capacity 샘플러(기본 30초)',
    retention: '설정값',
    note: '',
  },
  'ping-monitor.db': {
    keeps: '핑 모니터 대상별 응답시간(RTT)·손실률 시계열.',
    writer: 'ping 모니터 폴러',
    retention: '기본 365일(PING_MON_RETENTION_DAYS)',
    note: '',
  },
  'storage-history.db': {
    keeps: '외부 스토리지 장비(PowerScale/PowerStore/Unity/XtremIO/PowerMax/VPLEX 등) 용량·사용량 이력.',
    writer: '스토리지 모니터링 폴러(엣지 위임 수집 결과 포함)',
    retention: '설정값',
    note: '',
  },
  'users.json': {
    keeps: '포탈 로컬 계정(사용자명·역할·권한·데이터 범위·TOTP 시크릿·비밀번호 해시).',
    writer: '사용자 관리 화면(원자적 쓰기 + 손상 보존)',
    retention: '영구(계정 데이터)',
    note: '⚠ 크라운주얼 — TOTP 시크릿(암호화 정책이면 계정마다 봉인 — 보안 잔여 11-27 M3)과 해시가 들어 있다. 백업 아카이브에도 포함되므로 소유자 경계로 보호된다.',
  },
  'vcenters.json': {
    keeps: 'vCenter 등록 정보(id·이름·호스트 URL·계정/암호·위치·수집 모드).',
    writer: '설정 › 인프라 등록 › vCenter 등록·관리(원자적 쓰기 + 손상 보존)',
    retention: '영구(구성 데이터)',
    note: '⚠ 자격증명 포함. 손상 시 .corrupt.<ts> 로 보존 후 빈 값 반환(다음 저장이 원본을 소거하지 않게).',
  },
  'edge-vc-registry.json': {
    keeps: '엣지(법인 포탈)마다 마지막으로 받은 vCenter 등록 요약 — id · 이름 · 주소(스킴+호스트) · 켜짐 · 점검중 · 위치(도시 · 나라 · 좌표), 판 번호(gen) · 받은 시각 · 못 읽음 상태. 비밀번호 · 계정 · 지역은 없다.',
    writer: '중앙 수신 라우트 POST /api/central/vc-registry-report(엣지 5분 주기 · 원자적 쓰기 0600) · 기록 지우기는 설정 › vCenter 등록·관리 › 법인 등록분 대조',
    retention: '엣지당 마지막 한 판(덮어쓰기) — 엣지 1,000 · 엣지당 vCenter 500 상한',
    note: '수집 사본이라 백업 · 복원 대상이 아니다(엣지가 다음 주기에 다시 보낸다). 못 읽으면 덮어쓰지 않고 대조 조회가 503(edgeVcRegistryUnreadable). v3.108 부터 법인 관리 항목 반영 · v3.109 부터 자동 등록 · 법인에서 삭제됨 판정의 근거.',
  },
  'edge-idrac-ranges.json': {
    keeps: '엣지(법인 포탈)마다 마지막으로 받은 iDRAC 스캔 대역 요약 — 대역 id · 서비스 · 스캔 대역 · 켜짐 · 등록 방식 · 마지막 스캔 시각과 결과 수, 스캔 주기, 판 번호(gen) · 받은 시각 · 못 읽음 상태. 계정 · 비밀번호는 없다.',
    writer: '중앙 수신 라우트 POST /api/central/idrac-range-report(엣지 5분 주기 · 원자적 쓰기 0600) · 기록 지우기는 iDRAC 스캔 대역 화면의 법인 대역 대조',
    retention: '엣지당 마지막 한 판(덮어쓰기) — 엣지 1,000 · 엣지당 대역 항목 500 · 대역 조각 10,000 상한',
    note: '수집 사본이라 백업 · 복원 대상이 아니다(엣지가 다음 주기에 다시 보낸다). 못 읽으면 덮어쓰지 않고 대조 조회가 503(edgeIdracRangesUnreadable). 스캔 동작에는 쓰이지 않는다.',
  },
  'edge-vc-defaults.json': {
    keeps: '엣지(법인 포탈)마다 중앙 관리자가 정한 vCenter 자동 등록 기본값 — 법인(DataCenter id) · 지역 · 자동 켬 · 정한 사람 · 시각. 비밀 없음.',
    writer: '설정 › vCenter 등록·관리 › 법인 등록분 대조 › 엣지 표의 기본값(원자적 쓰기 0600)',
    retention: '영구(설정) — 엣지 1,000 상한',
    note: '자동이 켜진 엣지가 새 vCenter 를 등록하면 중앙이 법인 관리 항목으로 바로 만든다. 못 읽으면 덮어쓰지 않는다. 백업 · 복원 대상(설정).',
  },
  'audit.ndjson': {
    keeps: '감사 로그 — 누가·언제·무엇을 변경했는지(추가형 append-only).',
    writer: 'logAudit() — 관리 작업 라우트 전반',
    retention: '추가형 — 최신 AUDIT_MAX(기본 2만) 줄만 남기고 앞쪽은 지운다',
    note: '보안 사고 조사의 근거라 임의 삭제/편집 금지.',
  },
};

/** 파일별 상세 설명(없으면 null). */
export function detailFor(name) {
  return DETAILS[name] || null;
}

function typeOf(name) {
  if (/\.db$/i.test(name)) return 'sqlite';
  if (/\.ndjson$/i.test(name)) return 'ndjson';
  if (/\.json$/i.test(name)) return 'json';
  return 'file';
}

function purposeOf(name) {
  if (PURPOSES[name]) return PURPOSES[name];
  const t = typeOf(name);
  if (t === 'sqlite') return 'SQLite 데이터베이스';
  if (t === 'ndjson') return '추가형 로그(ndjson)';
  if (t === 'json') return 'JSON 설정/데이터';
  return '데이터 파일';
}

// SQLite는 -wal/-shm 사이드카가 생길 수 있다. 본 .db 크기에 합산해 한 줄로 보여준다.
function sqliteTotalSize(dbAbsPath) {
  let total = 0;
  let found = false;
  for (const suffix of ['', '-wal', '-shm']) {
    try { total += fs.statSync(dbAbsPath + suffix).size; found = true; } catch { /* 없음 */ }
  }
  return found ? total : null;
}

/** configDir(및 설정상 외부 경로 DB)의 사용 중 데이터 파일을 enumerate. 템플릿(*.example.json) 제외. */
export function enumerateDbFiles() {
  const seen = new Map(); // absPath -> entry

  const add = (absPath) => {
    const abs = path.resolve(absPath);
    if (seen.has(abs)) return;
    const name = path.basename(abs);
    if (/\.example\.json$/i.test(name)) return;             // 번들 템플릿은 사용 중 데이터 아님
    if (/-(wal|shm)$/i.test(name)) return;                  // SQLite 사이드카는 본 .db에 합산
    const type = typeOf(name);
    let sizeBytes = null; let exists = false; let mtime = null;
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) return;
      exists = true; mtime = st.mtimeMs;
      sizeBytes = type === 'sqlite' ? (sqliteTotalSize(abs) ?? st.size) : st.size;
    } catch { /* 미존재(아직 생성 전) */ }
    seen.set(abs, { file: name, dir: path.dirname(abs), path: abs, type, purpose: purposeOf(name), exists, sizeBytes, mtime });
  };

  // 1) configDir 안의 모든 데이터 파일 스캔
  try {
    for (const name of fs.readdirSync(CONFIG_DIR)) {
      if (/\.(db|json|ndjson)$/i.test(name)) add(path.join(CONFIG_DIR, name));
    }
  } catch { /* configDir 없음 */ }

  // 1-b) DB 저장 경로를 옮겼으면(v2.379 db-location.json) 그 디렉터리도 스캔한다(v2.451 수정).
  // 예전에는 configDir 만 봐서, 마이그레이션 후 ping-monitor·capacity·vm-track·storage-history·
  // sanswitch-perf·rma-*·pdu·vmperf 가 이 화면에서 통째로 사라졌다. 마이그레이션 README 가
  // "완료 후 이 화면에서 경로·용량을 확인하세요" 라고 안내하는데 정작 확인이 불가능했다.
  if (DB_DIR && path.resolve(DB_DIR) !== path.resolve(CONFIG_DIR)) {
    try {
      for (const name of fs.readdirSync(DB_DIR)) {
        const abs = path.join(DB_DIR, name);
        if (/\.(db|json|ndjson)$/i.test(name)) { add(abs); continue; }
        // vmperf/ 처럼 vCenter별 DB 가 들어가는 하위 디렉터리도 한 단계 훑는다.
        try {
          if (fs.statSync(abs).isDirectory()) {
            for (const sub of fs.readdirSync(abs)) if (/\.db$/i.test(sub)) add(path.join(abs, sub));
          }
        } catch { /* 접근 불가 — 무시 */ }
      }
    } catch { /* dbDir 없음/권한 없음 */ }
  }

  // 2) 설정상 명시된 DB 경로(외부로 override 가능) — 누락 방지 위해 명시 추가.
  // v2.451: 개별 *_DB_PATH env 로 완전히 다른 위치를 가리킬 수 있는 것들을 전부 넣는다
  // (예전에는 temp·idrac·ipam 3개뿐이라 나머지가 목록에서 빠졌다).
  for (const p of [config.temp?.dbPath, config.idrac?.dbPath, config.ipam?.dbPath,
    config.ping?.dbPath, config.capacity?.dbPath]) {
    if (p) add(p);
  }

  // 정렬: 존재 + 큰 것 우선, 그다음 type, 파일명
  return [...seen.values()].sort((a, b) =>
    (b.exists - a.exists) || ((b.sizeBytes || 0) - (a.sizeBytes || 0)) || a.file.localeCompare(b.file));
}

// ── 증가 추이 샘플러 ─────────────────────────────────────────────────────
// v2.674(사용자 신고 "1개월·6개월·1년 후가 안 나온다"): 예전에는 표본이 **프로세스 메모리에만** 있어 재시작(업그레이드)
//   마다 사라졌고, 관측이 1시간을 넘기 전에는 예측이 비었다. 업그레이드가 잦은 운영에서는 거의 늘 비어 있었다.
//   그리고 30분 표본(4점)의 기울기를 365배 늘려 '+4.1 GB/일' 같은 값을 냈다(WAL 이 커졌다 줄었다 하는 것까지 증가로 읽는다).
//   이제 ① 표본을 파일(portal-db-size-history.json — 상태 파일)에 남겨 재시작해도 이어 가고 ② 한국 시각 하루마다 마지막
//   표본 하나를 일 표본으로 400일 보관해 ③ 일 표본이 2일 이상 쌓이면 **최근 30일 일 표본의 최소제곱 기울기**로 예측한다.
const HISTORY = new Map();          // absPath -> [{ at, bytes }]  최근 표본(10분 간격)
const DAILY = new Map();            // absPath -> [{ at, bytes, day }]  하루 마지막 표본(한국 시각 기준)
const MAX_SAMPLES = 300;            // 파일당 보관 샘플 수(예: 10분 간격 ≈ 50시간)
const MAX_DAILY = 400;              // 일 표본 보관 일수
const DAILY_FIT_DAYS = 30;          // 예측 기울기에 쓰는 최근 일수
const DAY_MS = 86_400_000;
const MIN_DAILY_SPAN_MS = 2 * DAY_MS; // 일 표본 기울기는 2일 이상일 때만
const SHRINK_RESET_RATIO = 0.8;     // 이보다 크게 줄면 그 앞 표본은 기울기에서 뺀다
// v2.605(감사 TIM2605-04): 음수·2^31 초과 값은 setInterval 이 1ms 루프가 된다(재현: -5 → 1초에 statSync 4,405회) — 주기 헬퍼로 가둔다.
const SAMPLE_INTERVAL_MS = clampIntervalMs(Number(process.env.PORTAL_DB_SAMPLE_MS) || 10 * 60_000, 10 * 60_000, 10_000);
const HISTORY_FILE_NAME = registerStateFile('portal-db-size-history.json');
const historyFile = () => path.join(CONFIG_DIR, HISTORY_FILE_NAME);

let _loaded = false;
/** 저장된 표본을 읽는다(1회). 손상이면 .corrupt 로 보존하고 빈 상태로 시작한다 — 지난 표본은 다시 만들 수 없다. */
function loadHistory(now = Date.now()) {
  if (_loaded) return;
  _loaded = true;
  let raw;
  try { raw = JSON.parse(fs.readFileSync(historyFile(), 'utf8')); } catch (e) {
    if (e?.code !== 'ENOENT') { console.warn(`[portal-db] 크기 표본 파일을 읽지 못했습니다(${safeLoadText(e) || '사유 미상'}) — 새로 시작합니다`); preserveCorrupt(historyFile(), e.message); }
    return;
  }
  const take = (obj, map, maxAge, max) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [p, arr] of Object.entries(obj)) {
      if (!Array.isArray(arr)) continue;
      const pts = arr.filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] >= 0 && x[0] <= now + 60_000 && now - x[0] <= maxAge)
        .map(([at, bytes]) => ({ at, bytes, day: dayIndex(at) }))
        .sort((a, b) => a.at - b.at).slice(-max);
      if (pts.length) map.set(p, pts);
    }
  };
  take(raw?.recent, HISTORY, MAX_SAMPLES * SAMPLE_INTERVAL_MS * 2, MAX_SAMPLES);
  take(raw?.daily, DAILY, MAX_DAILY * DAY_MS, MAX_DAILY);
}

function saveHistory() {
  const pack = (map) => Object.fromEntries([...map].map(([p, arr]) => [p, arr.map((x) => [x.at, x.bytes])]));
  // v3.80 3차: 대기열 원자 쓰기(스레드 풀 — 주 스레드가 fsync 를 기다리지 않는다) · 읽기는 메모리(HISTORY · DAILY)가 진실 · 실패는 대기열이 10분에 한 번 경고하고 다음 표본 · 종료 flush 가 다시 쓴다
  writeFileQueued(historyFile(), JSON.stringify({ v: 1, recent: pack(HISTORY), daily: pack(DAILY) }), { tag: 'portal-db-size' });
}

/** 현재 크기를 1회 샘플링해 적재(최근 표본 + 그날의 일 표본 갱신) 후 파일에 남긴다. */
export function recordDbSizeSample(now = Date.now(), { persist = true } = {}) {
  loadHistory(now);
  const day = dayIndex(now);
  for (const f of enumerateDbFiles()) {
    if (!f.exists) continue;
    const pt = { at: now, bytes: f.sizeBytes || 0, day };
    let arr = HISTORY.get(f.path);
    if (!arr) { arr = []; HISTORY.set(f.path, arr); }
    arr.push(pt);
    if (arr.length > MAX_SAMPLES) arr.splice(0, arr.length - MAX_SAMPLES);
    let d = DAILY.get(f.path);
    if (!d) { d = []; DAILY.set(f.path, d); }
    if (d.length && d[d.length - 1].day === day) d[d.length - 1] = pt; else d.push(pt);
    if (d.length > MAX_DAILY) d.splice(0, d.length - MAX_DAILY);
  }
  if (persist) saveHistory();
}

/**
 * 증가 추이 + **용량 예측**(v2.378 · v2.674).
 *
 * 예측은 일 증가율을 그대로 연장한 **단순 선형 추정**이다. 기울기 출처는 둘이다:
 *  - 일 표본이 2일 이상이면 최근 30일 일 표본의 최소제곱 기울기(basis 'daily') — 재시작·WAL 출렁임에 덜 흔들린다.
 *  - 아니면 최근 표본의 처음·끝 차이(basis 'recent'). 관측이 1시간 미만이면 예측을 만들지 않는다
 *    (짧은 구간의 노이즈를 365배 증폭해 허수를 보여주지 않기 위함) — 대신 '약 N분 뒤 표시' 를 말한다.
 *  - 감소 추세(prune 직후 등)면 예측은 현재 크기로 둔다(shrinking:true). 크게 줄어든 지점(80% 미만) 앞의 일 표본은 쓰지 않는다.
 *  - confidence: 관측 구간 길이로 low/medium/high.
 */
const MIN_FORECAST_SPAN_MS = envPositive(process.env.PORTAL_DB_MIN_FORECAST_MS, 3_600_000); // 1시간

function forecastFrom(nowBytes, perDayBytes, spanMs) {
  if (!(spanMs >= MIN_FORECAST_SPAN_MS) || !Number.isFinite(perDayBytes)) {
    const leftMin = spanMs > 0 ? Math.max(1, Math.ceil((MIN_FORECAST_SPAN_MS - spanMs) / 60_000)) : null;
    return {
      available: false,
      reason: spanMs > 0 ? `관측 ${Math.max(1, Math.round(spanMs / 60_000))}분 — 1시간 이상 필요(약 ${leftMin}분 뒤 표시)` : '표본 부족(첫 표본 대기)',
      readyInMs: spanMs > 0 ? MIN_FORECAST_SPAN_MS - spanMs : null,
      confidence: null, in1d: null, in1w: null, in1m: null, in6m: null, in1y: null,
    };
  }
  // 감소 추세면 현재 크기로 둔다 — 줄어드는 기울기를 1년 늘리면 '0 B' 가 되는데, 정리가 끝나면 다시 늘기 때문이다.
  const at = (days) => Math.round(nowBytes + Math.max(0, perDayBytes) * days);
  // 관측 구간이 길수록 신뢰도 상향: 7일+ high · 1일+ medium · 그 외 low.
  const confidence = spanMs >= 7 * 86_400_000 ? 'high' : spanMs >= 86_400_000 ? 'medium' : 'low';
  return {
    available: true, reason: null, readyInMs: 0, confidence,
    in1d: at(1), in1w: at(7), in1m: at(30), in6m: at(182), in1y: at(365),
    // 감소 추세면 '언제 0 이 되는가' 는 무의미하므로 표기하지 않는다.
    shrinking: perDayBytes < 0,
  };
}

/** 일 표본(최근 30일 + 지금 값)의 최소제곱 기울기(바이트/일). 2일 미만이면 null. */
function dailySlope(daily, nowPt) {
  if (!Array.isArray(daily) || !daily.length) return null;
  const cut = (nowPt?.at ?? daily[daily.length - 1].at) - DAILY_FIT_DAYS * DAY_MS;
  let pts = daily.filter((x) => x.at >= cut);
  if (nowPt && (!pts.length || pts[pts.length - 1].at < nowPt.at)) pts.push(nowPt);
  // 크게 줄어든 지점(정리·VACUUM·이전 — 직전의 80% 미만) 앞은 다른 기준이다. 섞으면 기울기가 큰 음수가 되어
  // '1년 후 0 B' 가 나온다(v2.674 Chromium 검증에서 발견). 마지막 급감 지점부터만 쓴다.
  for (let i = pts.length - 1; i > 0; i--) {
    if (pts[i].bytes < pts[i - 1].bytes * SHRINK_RESET_RATIO) { pts = pts.slice(i); break; }
  }
  if (pts.length < 2) return null;
  const span = pts[pts.length - 1].at - pts[0].at;
  if (!(span >= MIN_DAILY_SPAN_MS)) return null;
  const slope = linregSlope(pts.map((x) => x.at / DAY_MS), pts.map((x) => x.bytes));
  return Number.isFinite(slope) ? { perDay: Math.round(slope), spanMs: span, points: pts.length } : null;
}

function trendFor(absPath, sizeBytes = 0) {
  const arr = HISTORY.get(absPath) || [];
  const last = arr[arr.length - 1] || null;
  const d = dailySlope(DAILY.get(absPath), last);
  if (d) {
    const growthBytes = arr.length >= 2 ? last.bytes - arr[0].bytes : 0;
    // 재시작 직후처럼 최근 표본이 모자라면 추이 그림은 일 표본으로 그린다(빈 칸 대신).
    const samples = arr.length >= 2 ? arr.slice(-60) : (DAILY.get(absPath) || []).slice(-60).map(({ at, bytes }) => ({ at, bytes }));
    return { samples, growthBytes, spanMs: d.spanMs, perDayBytes: d.perDay, basis: 'daily', basisPoints: d.points,
      // 출발점은 지금 실제 파일 크기다(마지막 표본은 최대 10분 전 값).
      forecast: forecastFrom(Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : (last ? last.bytes : 0), d.perDay, d.spanMs) };
  }
  if (arr.length < 2) {
    return { samples: arr.slice(-60), growthBytes: 0, spanMs: 0, perDayBytes: null, basis: null, forecast: forecastFrom(sizeBytes, 0, 0) };
  }
  const first = arr[0];
  const spanMs = Math.max(0, last.at - first.at);
  const growthBytes = last.bytes - first.bytes;
  // 1시간 미만이면 일 증가량을 내지 않는다(30분 차이를 48배로 늘린 값은 숫자처럼 보이지만 뜻이 없다).
  const perDayBytes = spanMs >= MIN_FORECAST_SPAN_MS ? Math.round((growthBytes / spanMs) * 86_400_000) : null;
  return { samples: arr.slice(-60), growthBytes, spanMs, perDayBytes, basis: 'recent', forecast: forecastFrom(last.bytes, perDayBytes ?? NaN, spanMs) };
}

/** 테스트 전용 — 메모리 표본을 비우고 다시 읽게 한다. */
export function _resetDbSizeHistoryForTest() { flushQueuedSync(historyFile()); HISTORY.clear(); DAILY.clear(); _loaded = false; }   // 재시작 흉내 — 대기열 본문은 종료 flush 가 쓴다

/**
 * DB 가 실제로 쌓이는 파일시스템의 여유 공간 — 예측이 디스크를 넘는지 판단하는 기준.
 * v2.451: 경로를 옮겼으면 **새 볼륨**을 봐야 한다. 예전에는 CONFIG_DIR 고정이라
 * 마이그레이션 후 '디스크 소진 예상일' 이 엉뚱한(옛) 볼륨 기준으로 나왔다.
 */
function diskFree() {
  try {
    const st = fs.statfsSync(DB_DIR || CONFIG_DIR);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    return { totalBytes: total, freeBytes: free, usedBytes: total - free };
  } catch { return null; }
}

/** 화면용 리포트 — 파일 목록 + 현재 크기 + 증가 추이. */
export function portalDbReport(now = Date.now()) {
  loadHistory(now);   // 기동 직후 첫 표본보다 먼저 화면을 열어도 저장분을 쓴다
  const files = enumerateDbFiles().map((f) => ({
    ...f,
    trend: trendFor(f.path, f.sizeBytes || 0),
    detail: detailFor(f.file),
  }));
  const totalBytes = files.reduce((s, f) => s + (f.sizeBytes || 0), 0);
  // 전체 합계 예측 = 파일별 예측의 합(v2.674). 감소 중인 파일은 그 파일의 예측과 같이 '지금 크기'(증가 0)로 센다.
  //   예전처럼 음수 기울기를 그대로 더하면 정리 중인 파일 하나가 다른 파일의 증가를 지워 합계가 '감소 추세' 가 되고,
  //   파일별 '1년 후' 를 더한 값과 합계 '1년 후' 가 서로 다른 말을 했다.
  const known = files.filter((f) => f.trend?.perDayBytes != null);
  const perDayTotal = known.reduce((s, f) => s + Math.max(0, f.trend.perDayBytes), 0);
  const shrinkingFiles = known.filter((f) => f.trend.perDayBytes < 0).length;
  const spanMax = files.reduce((m, f) => Math.max(m, f.trend?.spanMs || 0), 0);
  // v2.674: 일 증가량을 낼 수 없는 파일(관측 1시간 미만)은 합계에서 빠진다 — 몇 개인지 밝힌다.
  const perDayUnknown = files.filter((f) => f.exists && f.trend?.perDayBytes == null).length;
  const totalForecast = forecastFrom(totalBytes, perDayTotal, spanMax);
  // 합계의 신뢰도는 '가장 오래 본 파일' 이 아니라 **증가량이 어디서 나왔는가** 로 정한다(v2.674 Chromium 검증에서 발견):
  //   한 파일이 10일치 일 표본을 갖고 있으면 spanMax 는 10일이라 합계가 '높음' 이 되는데, 실제 증가량의 98% 가 막 생긴
  //   파일 셋의 1시간 관측을 하루로 늘린 값이었다. 1일 미만 관측에서 나온 증가가 10% 이상이면 낮음, 7일 미만이 10% 이상이면 보통.
  if (totalForecast.available) {
    const growing = known.filter((f) => f.trend.perDayBytes > 0);
    const shareBelow = (ms) => (perDayTotal > 0
      ? growing.filter((f) => !(f.trend.spanMs >= ms)).reduce((s, f) => s + f.trend.perDayBytes, 0) / perDayTotal
      : 0);
    const lowShare = shareBelow(DAY_MS);
    const midShare = shareBelow(7 * DAY_MS);
    if (growing.length) totalForecast.confidence = lowShare >= 0.1 ? 'low' : midShare >= 0.1 ? 'medium' : 'high';
    totalForecast.shortShare = { under1d: Math.round(lowShare * 1000) / 1000, under7d: Math.round(midShare * 1000) / 1000 };
    totalForecast.shrinkingFiles = shrinkingFiles;
  }
  const persistedAt = (() => { try { return fs.statSync(historyFile()).mtimeMs; } catch { return null; } })();
  const disk = diskFree();
  // 디스크 소진 예상 — 여유 공간 ÷ 일 증가량. 증가가 0 이하면 '해당 없음'.
  let daysUntilFull = null;
  if (disk && perDayTotal > 0 && totalForecast.available) daysUntilFull = Math.floor(disk.freeBytes / perDayTotal);
  return {
    generatedAt: now,
    configDir: CONFIG_DIR,
    dbDir: DB_DIR,                     // 화면이 '어느 볼륨 기준인지' 표시할 수 있게(v2.451)
    diskPath: DB_DIR || CONFIG_DIR,
    sampleIntervalMs: SAMPLE_INTERVAL_MS,
    totalBytes,
    count: files.length,
    perDayTotalBytes: totalForecast.available ? perDayTotal : null,
    perDayUnknown,
    historyPersistedAt: persistedAt,
    totalForecast,
    disk,
    daysUntilFull,
    minForecastSpanMs: MIN_FORECAST_SPAN_MS,
    files,
  };
}

let _timer = null;
/** 주기적으로 파일 크기를 샘플링해 증가 추이를 누적(기동 시 1회 즉시 기록). */
export function startDbSizeSampler() {
  if (_timer) return;
  try { recordDbSizeSample(); } catch (e) { console.warn(`[portal-db] 크기 표본 실패: ${e.message}`); }
  _timer = setInterval(() => { try { recordDbSizeSample(); } catch { /* */ } }, SAMPLE_INTERVAL_MS);
  _timer.unref?.();
}
