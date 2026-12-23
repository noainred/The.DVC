# 설정·데이터 파일 레퍼런스 (자동 생성)

포탈이 `CONFIG_DIR`(설치본 기본 `/etc/vmware-portal`) 아래에 만드는 파일 **408개**의 목록이다.
시계열 DB 는 `db-location.json` 이 가리키는 `dbDir` 로 옮길 수 있다.

- 생성: `node scripts/config-doc.mjs` (마지막 갱신 2026-12-23)
- **이 파일을 직접 고치지 말 것** — 코드가 진실의 원천이다. 설명 보완은 `scripts/config-doc.mjs` 의 `NOTES` 에 추가한다.
- 열 의미: **원자적** = 쓰기 도중 크래시에도 파일이 깨지지 않음(`atomicWriteFileSync`) · **손상보존** = 읽기 실패 시 원본을 `.corrupt.<ts>` 로 보존 · **0600** = 소유자만 읽기

> ⚠️ **백업**: 설정 › 포탈 백업은 이 디렉터리 맨 위의 `.json`·`.env` 파일만 담는다(큰 수집 파일 4개(`central-inventory.json` · `central-agent-config.json` — 엣지 설정 사본은 엣지별로 따로 담는다 · `ipam-scan-history.json` · `ipam-scan-results.json`) · DB 는 빼고, 엣지 수집본을 포함한 상태 파일은 담되 변경 감시 · 엣지 설정 push 에서는 뺀다 — 복원은 그 일부를 건너뛰거나 지금 값을 둔다 · `portal.env` 는 키 · 토큰 값을 가려서). **비밀 키는 백업에 없다** — `secrets-key`·`auth-secret` 은 확장자가 없어 들어가지 않고 `portal.env` 의 `SECRETS_KEY`·`AUTH_SECRET` 값은 가려진다(복원 때 지금 호스트의 값을 이어 쓴다). 자격증명 저장 방식이 암호화인 설치는 키(`secrets-key` 또는 `SECRETS_KEY`)를 **백업과 따로** 보관할 것(잃었을 때는 아래 🔑). `auth-secret` 은 없으면 새로 만들어지고 모두 다시 로그인할 뿐이다. 수동 백업이면 `portal.env`·`users.json` 과 함께 이 키 파일을 둔다.
>
> 🔑 **키 없이 다른 호스트로 복원**(보안 잔여 11-27 M3): 자격증명 저장 방식이 암호화면 `users.json` 의 OTP 시드도 봉인돼 있어, 키(`secrets-key` 또는 `SECRETS_KEY`)를 함께 옮기지 않으면
> OTP 로그인이 되지 않고 콘솔 OTP 도구도 새 등록을 거절한다(키 확인 값 불일치). 키를 정말 잃었으면 포탈 환경(리눅스 설치본은 `portal.env`)에 `SECRETS_KEY_LOST=true` 를 한 줄 넣고 한 번 재시작한 뒤
> (옛 키로 봉인된 비밀 값은 전부 다시 입력해야 한다) `sudo vmware-portal-otp` 로 다시 등록하고, 끝나면 그 줄을 지운다.
>
> 🔐 **키를 옮겨도 되살아나지 않는 것**(반증 3회차 정정): SSH 키 저장소(`ssh-keys.json`)의 개인키 · passphrase · 법인 공통 계정 비밀번호는 봉인돼 있어도 백업에 싣지 않는다(지문 · 공개키 · 이름만).
> 복원은 지금 파일의 같은 키(지문) · 같은 계정 값을 이어 붙이므로, 다른 호스트로 복원하면 **키를 함께 옮겨도** 그 키는 빠지고 계정은 비밀번호 없이 남는다(설정 › 보안 › 서버 접속(SSH · Windows)에서 다시 등록).
> `portal.env` 의 토큰 값(`CENTRAL_TOKEN` 등)도 새 호스트 값을 쓴다 — 엣지가 쓰던 값을 이어 쓰려면 복원 전에 새 호스트 `portal.env` 에 옮겨 둔다.
>
> 💾 **용량**: 디스크를 쓰는 것은 거의 전부 `.db`(SQLite 시계열)다. 특수 기능 › 포탈 DB 에서
> 파일별 크기를 보고, 필요하면 `db-location.json` 으로 큰 볼륨에 옮긴다.
> **SQLite 의 보존기간 정리(DELETE)는 파일 크기를 줄이지 않는다** — 빈 공간이 재사용될 뿐이라
> 파일은 '더 커지지 않고 멈추는' 것이지 작아지지 않는다. 실제로 줄이려면 `VACUUM` 이 필요하고,
> `VACUUM` 은 **원본 크기만큼의 여유 공간**을 임시로 쓴다(34GB DB → 34GB 이상 필요).
> 여유가 부족하면 **먼저 경로를 큰 볼륨으로 옮긴 뒤** VACUUM 하는 순서가 맞다.

| 파일 | 종류 | 용도 | 원자적 | 손상보존 | 0600 | 정의 모듈 |
|---|---|---|:--:|:--:|:--:|---|
| `_index.json` | 설정 | VM 성능 시계열 — **vCenter 별 독립 DB**(v2.376). | ✅ | ✅ | ✅ | metrics/vmperfDb.js, vmseries/db.js |
| `<이름>` | 디렉터리 | 서버측 세션 상태 — 폐기 목록 + 마지막 사용자 활동(2026-10-09 검토 S-05). | ✅ | ✅ | ✅ | auth/sessionState.js, idrac/sensorDetailCache.js |
| `active-sessions.json` | 설정 | 활성 세션 레지스트리 (v2.280) — '단일 세션 강제'(ID 공유 금지)의 상태 저장소. | ✅ |  | ✅ | auth/sessions.js |
| `agent-assignments.json` | 설정 | Central store for per-agent scan assignments and the results agents report | ✅ | ✅ | ✅ | central/assignments.js |
| `agent-deploy-targets.json` | 설정 | Edge 노드 설치 대상(SSH 접속 정보) | ✅ | ✅ | ✅ | agent/deployRegistry.js |
| `agent-results.json` | 설정 | Central store for per-agent scan assignments and the results agents report | ✅ | ✅ | ✅ | central/assignments.js |
| `agents.json` | 설정 | 엣지 작업 기록 중앙 수집 — 중앙 쪽 저장소(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음'). | ✅ | ✅ | ✅ | central/edgeAudit.js |
| `alarm-mutes.json` | 설정 | 알람 음소거 규칙 | ✅ | ✅ | ✅ | alarm-mutes.js |
| `alerts-state.json` | 설정 | Alerting — evaluates threshold/condition rules against the current snapshot on | ✅ | ✅ | ✅ | alerts.js |
| `alerts.json` | 설정 | Alerting — evaluates threshold/condition rules against the current snapshot on | ✅ | ✅ | ✅ | alerts.js |
| `api-keys.json` | 설정 | 외부 연동 API 키 저장소 (v2.562) — 다른 포탈이 이 포탈의 조회 API 를 읽을 수 있게 하는 인증. | ✅ | ✅ | ✅ | publicapi/keys.js |
| `asset-mail-run-state.json` | 설정 | 인프라 자산 주간 메일의 설정 · 상태 · 예약 틱 · 발송(파일 · 타이머 · SMTP 가 있는 쪽). 규칙은 rules.js(순수), | ✅ | ✅ | ✅ | assetmail/service.js |
| `asset-mail-state.json` | 설정 | 인프라 자산 주간 메일의 설정 · 상태 · 예약 틱 · 발송(파일 · 타이머 · SMTP 가 있는 쪽). 규칙은 rules.js(순수), | ✅ | ✅ | ✅ | assetmail/service.js |
| `asset-mail.json` | 설정 | 인프라 자산 주간 메일의 설정 · 상태 · 예약 틱 · 발송(파일 · 타이머 · SMTP 가 있는 쪽). 규칙은 rules.js(순수), | ✅ | ✅ | ✅ | assetmail/service.js |
| `attach-settings.json` | 설정 | 첨부 전체 상한(v2.889 — maxTotalMB, 기본 2048 · 1~102400. 비밀 없음) | ✅ | ✅ | ✅ | attach/store.js |
| `attachments` | 디렉터리 | 위키 문서 · 이슈 첨부 파일(v2.889 · 시안 ⑨⑩ '첨부' · C-4). | ✅ | ✅ | ✅ | attach/store.js |
| `attachments.json` | 설정 | 위키 문서 · 이슈 첨부 목록(v2.889 — 원래 이름 · 주인(W-번호 · ISS-번호) · 크기 · sha256 · 올린 사람. 비밀 없음) | ✅ | ✅ | ✅ | attach/store.js |
| `audit-archive` | 디렉터리 | 엣지 작업 기록 → 중앙 보내기(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음'). | ✅ | ✅ | ✅ | agent/auditPush.js, audit.js |
| `audit-push-cursor.json` | 설정 | 엣지 작업 기록 → 중앙 보내기(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음'). | ✅ | ✅ | ✅ | agent/auditPush.js |
| `audit.ndjson` | 로그(NDJSON) | 감사 로그(상태 변경 기록) | ✅ | ✅ | ✅ | agent/auditPush.js, audit.js |
| `auth-secret` | 디렉터리 | 세션 토큰 서명 키(자동 생성) | ✅ | ✅ | ✅ | auth/auth.js |
| `auth.json` | 설정 | Active Directory (LDAP) authentication — UPN simple bind + group→role mapping. | ✅ | ✅ | ✅ | auth/ad.js |
| `backup-marks.json` | 설정 | 백업 세부내용의 사람이 정하는 표시(v2.784 — 사용자 요청 "업무 중요도 아이콘 · 백업 필요 아이콘 · 백업 관련 메모"). | ✅ | ✅ |  | veeam/backupMarks.js |
| `backup-stale-alert-state.json` | 설정 | '백업 안 된 VM' 일일 메일(v2.838 · 시안 ① '이 조건을 알림으로(메일)' · 사용자 결정 '일일 메일로 구현'). | ✅ | ✅ | ✅ | veeam/staleAlert.js |
| `backup-stale-alert.json` | 설정 | '백업 안 된 VM' 일일 메일(v2.838 · 시안 ① '이 조건을 알림으로(메일)' · 사용자 결정 '일일 메일로 구현'). | ✅ | ✅ | ✅ | veeam/staleAlert.js |
| `backup.json` | 설정 | 백업 설정 + 스케줄러 + 변경 감시. | ✅ | ✅ | ✅ | backup/settings.js |
| `backups` | 디렉터리 | 포탈 백업 코어 — 중앙 포탈의 모든 설정(CONFIG_DIR의 *.json / *.env)과, 엣지 포탈(에이전트)이 | ✅ | ✅ | ✅ | backup/service.js, backup/stagedRestore.js |
| `bareos-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | bareos/service.js |
| `bareos-bundle-source.json` | 설정 | Bareos 완전 설치 번들의 **받는 주소 · 서버 디렉터리** 설정(v2.850 · 사용자 요청 | ✅ | ✅ | ✅ | bareos/install/bundleSource.js |
| `bareos-digest-state.json` | 설정 | Bareos 일일 요약 메일 마지막 발송(상태, v2.862) | ✅ | ✅ | ✅ | bareos/digest.js |
| `bareos-digest.json` | 설정 | Bareos 일일 요약 메일 설정(v2.862 — 켜기 · 시각. 비밀 없음) | ✅ | ✅ | ✅ | bareos/digest.js |
| `bareos-dr-runs.json` | 설정 | 재해 복구 2차: 복구 순서(단계 자동 실행) — 시안 ② Disaster2 '3. 복구 순서' · 사용자 결정 '두 번에 나눠' · '② 표준'(2026-11-04). | ✅ | ✅ | ✅ | bareos/drRunner.js |
| `bareos-edge-directors.json` | 설정 | **엣지 쪽** 법인 Director 사본(v2.824 엣지 대행). 파일: CONFIG_DIR/bareos-edge-directors.json (0600 · 원자적 쓰기 · 비밀 봉인). | ✅ | ✅ | ✅ | bareos/edgeStore.js |
| `bareos-groups.json` | 설정 | Bareos 백업 그룹 원장(v2.830 · 사용자 요청 'VM 을 골라 그룹으로 — 이름·스케줄·스토리지 지정, 나중에 수정'). | ✅ | ✅ | ✅ | bareos/groups.js |
| `bareos-health-state.json` | 설정 | v2.892 Bareos 사전 점검(시안 docs/design/bareos-precheck · 사용자 컨펌 2026-11-05: 20:00 기본 켬 · 디스크 15%/14일 · 5%/3일 · | ✅ | ✅ | ✅ | bareos/health.js |
| `bareos-health.json` | 설정 | v2.892 Bareos 사전 점검(시안 docs/design/bareos-precheck · 사용자 컨펌 2026-11-05: 20:00 기본 켬 · 디스크 15%/14일 · 5%/3일 · | ✅ | ✅ | ✅ | bareos/health.js |
| `bareos-install-jobs.json` | 설정 | Bareos 완전 설치 작업(v2.844): 시작 · 진행 읽기 · 4~7단계 · 다시 시도 · 중단 · 전부 되돌리기. | ✅ | ✅ | ✅ | bareos/install/job.js |
| `bareos-jobs.json` | 설정 | 포탈의 Bareos 백업 대상 원장(v2.820). 파일: CONFIG_DIR/bareos-jobs.json (자격증명 없음 · 원자적 쓰기 · 손상 보존). | ✅ | ✅ | ✅ | bareos/registry.js |
| `bareos-mail-state.json` | 설정 | Bareos 백업 실패 알림 메일(v2.822, 메일 종류 'bareos-backup'). | ✅ | ✅ | ✅ | bareos/notify.js |
| `bareos-policy.json` | 설정 | Director 정책 수집(v2.839 백업 메뉴 개편 2차-a · 사용자 결정 '실제 출력 먼저 · show 추가 + 선택 명령 · 표준 검증'). | ✅ | ✅ | ✅ | bareos/policy.js |
| `bareos-rehearsal-state.json` | 설정 | Bareos 복원 검증 회차 · 마지막 검증 시각 · 최근 회차 20건(상태, v2.862) | ✅ | ✅ | ✅ | bareos/rehearsal.js |
| `bareos-rehearsal.json` | 설정 | Bareos 복원 검증(리허설) 정책(v2.862 — 켜기 · 요일 · 시각 · 법인마다 대수 · 성공한 검증용 VM 지우기 · 법인별 데이터스토어. 비밀 없음) | ✅ | ✅ | ✅ | bareos/rehearsal.js |
| `bareos.json` | 설정 | Bareos 연동 설정(v2.820 · v2.823 법인별 Director). 파일: CONFIG_DIR/bareos.json (0600 · 원자적 쓰기 · 비밀 봉인). | ✅ | ✅ | ✅ | bareos/settings.js |
| `bm-advisories.json` | 설정 | 물리서버 펌웨어 보안 권고 표(v3.50 — 사람이 확인해 올린 권고 번호 · 종류 · 고친 버전. 비밀 없음) | ✅ | ✅ |  | bmcheck/store.js |
| `bm-assets.json` | 설정 | 물리서버 자산 원장(보증 · 계약 — v3.45. 서비스 태그별 보증 만료일 · 종류 · 구매일 · 계약 번호 · 지원 종료일. 비밀 없음) | ✅ | ✅ |  | bmcheck/store.js |
| `bm-capacity.json` | 설정 | 리눅스 성능 8a단계 **용량 소진 예측**(설계 PROFILES §20 ⑱ · 아트보드 Capacity). 판정이 아니라 ‘참고’ 다(ML 없음 · 선형만). | ✅ | ✅ | ✅ | bmusage/capacity.js |
| `bm-cases.json` | 설정 | 물리서버 제조사 케이스 기록(v3.50 — 서비스 태그별 케이스 번호 · 진행 상태 · 이력. 비밀 없음) | ✅ | ✅ |  | bmcheck/store.js |
| `bm-events.json` | 설정 | 물리서버 장애 바로 받기(Redfish 이벤트 구독) 설정(v3.52 — 켜기 · 받는 주소 · 받는 주소 비밀 · Context 열쇠. 기본 꺼짐. **비밀이 들어 있다** — 비밀 금고 정책대로 봉인 · 0600) | ✅ | ✅ | ✅ | idrac/eventSub.js |
| `bm-folders-assign.json` | 설정 | 물리서버 폴더 저장소(v2.984, 설계 docs/design/bm-folders/README.md · 사용자 '기본값대로 구현'). | ✅ | ✅ |  | bmfolders/store.js |
| `bm-folders-central.json` | 설정 | 엣지의 **중앙 폴더 사본**(v2.996 · 설계 docs/design/bm-folders §11 — 묶음 D). 파일 `bm-folders-central.json`(설정 변경 감시 밖 — bac | ✅ | ✅ |  | bmfolders/edgeCopy.js |
| `bm-folders.json` | 설정 | 물리서버 폴더 저장소(v2.984, 설계 docs/design/bm-folders/README.md · 사용자 '기본값대로 구현'). | ✅ | ✅ |  | bmfolders/store.js |
| `bm-fw-baseline.json` | 설정 | 물리서버 펌웨어 기준(관리자 지정 — v3.45. 모델 · 구성요소별 기준 버전. 비밀 없음) | ✅ | ✅ |  | bmcheck/store.js |
| `bm-idle.json` | 설정 | 리눅스 성능 8b단계 **저활용 서버 찾기**(설계 PROFILES §20 ㉑ · 아트보드 Idle). 판정이 아니라 **후보 표시**다(‘저활용 ≠ 불필요’ — 사람이 확인하고 남긴다). | ✅ | ✅ | ✅ | bmusage/idle.js |
| `bm-key-decisions.json` | 설정 | 다음 점검 ①(2차 · 사용자 결정 2026-11-08) **식별 키가 겹치는 서버의 수집 여부 결정** 저장소(`bm-key-decisions.json`). | ✅ | ✅ | ✅ | bmusage/keyDecisions.js |
| `bm-onboard-applied.json` | 설정 | 엣지가 중앙의 **배포 목록**을 자기 등록부에 적용한다(7b단계 · 엣지 쪽). | ✅ | ✅ | ✅ | bmusage/onboard/edgeApply.js |
| `bm-onboard-edge.json` | 설정 | 수집 경로 ‘edge’ 로 등록한 서버의 **엣지 배포 목록**(중앙 · 7b단계 · 설계 PROFILES §18 '엣지 배포(법인 단위)'). | ✅ | ✅ | ✅ | bmusage/onboard/edgeDeploy.js |
| `bm-perf-alert-state.json` | 설정 | 리눅스 성능 **알림 규칙**(v2.929 예정 · 5단계 · 설계 PROFILES §14 ① · 아트보드 Alerts). | ✅ | ✅ | ✅ | bmusage/perfAlerts.js |
| `bm-perf-annotations.json` | 설정 | 리눅스 성능 6단계 **운영 주석**(설계 PROFILES §16 A · 아트보드 Annot) 저장소. | ✅ | ✅ | ✅ | bmusage/annotations.js |
| `bm-perf-compare-sets.json` | 설정 | 리눅스 성능 6단계 **저장된 비교 세트**(사용자별 · 중앙 저장 · 설계 PROFILES §15 ‘저장된 세트(사용자별 · 서버 키 목록 · 범위 설정 포함)’). | ✅ | ✅ | ✅ | bmusage/compareSets.js |
| `bm-perf-rules.json` | 설정 | 리눅스 성능 5단계(v2.929 예정) **알림 규칙 · 집중 모니터링 · 베이스라인 · 점검 소모품 · 변경 이벤트 · 구간 비교** 설정(설계 PROFILES §13·§14 · 아트보드 Aler | ✅ | ✅ | ✅ | bmusage/perfRules.js |
| `bm-perf-slo.json` | 설정 | 리눅스 성능 6단계 **목표선(SLO)**(설계 PROFILES §16 D · 아트보드 Runbook ‘목표선’). | ✅ | ✅ | ✅ | bmusage/slo.js |
| `bm-power.json` | 설정 | 물리서버 원격 전원 조작 · 위치 LED 켜기 스위치(v3.52 — 켜기 · 강제 동작 허용 · 바꾼 사람 · 시각. 기본 꺼짐. 비밀 없음) | ✅ | ✅ |  | idrac/remotePowerSettings.js |
| `bm-storage.json` | 설정 | 베어메탈 스토리지 서버 목록 + 설정(v2.340). | ✅ |  | ✅ | bmstor/registry.js |
| `bm-usage.db` | DB | 베어메탈 사용률 DB(v2.550). 파일: `<dbDir>/bm-usage.db` |  | ✅ | ✅ | bmusage/db.js, bmusage/poller.js |
| `bmstor-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | bmstor/poller.js |
| `bmstor-history.db` | DB | 베어메탈 스토리지 디스크 사용량 이력 **전용 DB**(v2.635, 사용자 요청 "별도의 DB"). |  |  | ✅ | bmstor/historyDb.js |
| `bmstor-io.db` | DB | 베어메탈 디스크 I/O **시계열 전용 DB**(v2.915 — 설계 docs/design/bm-san-compare §4.5). |  |  | ✅ | bmstor/ioDb.js |
| `bmusage-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | bmusage/activityLog.js |
| `bmusage-alert-state.json` | 설정 | 임계 초과 알림 발송 + **상태 영속**(v2.551). | ✅ |  | ✅ | bmusage/notify.js |
| `bmusage-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | bmusage/poller.js |
| `bmusage-central.json` | 설정 | 엣지가 받은 베어메탈 사용률 설정 중앙 배포 사본(상태, v2.627) | ✅ | ✅ | ✅ | bmusage/settings.js |
| `bmusage-distribute.json` | 설정 | 베어메탈 사용률 설정의 엣지 배포(켬·제외 엣지 — 중앙, v2.627) | ✅ | ✅ | ✅ | bmusage/settings.js |
| `bmusage-portmap.json` | 설정 | 서버 NIC ↔ 스위치·포트 **수동 매핑 파일**(v2.922 · 3a · 설계 PROFILES §10 ①). 파일: `<configDir>/bmusage-portmap.json`. | ✅ | ✅ | ✅ | bmusage/portMap.js |
| `bmusage-settings.json` | 설정 | 베어메탈 사용률 수집 설정(v2.550). | ✅ | ✅ | ✅ | bmusage/settings.js |
| `bmusage-tuning.json` | 설정 | 역할별 권장값의 **관리자 덮어쓰기**(v2.923 예정 · 리눅스 성능 4단계 · 설계 §4.3 ‘권장 프로파일을 관리자가 설정에서 정한다’). | ✅ | ✅ | ✅ | bmusage/tuning/overrides.js |
| `board.json` | 설정 | 접속 공지(팝업)와 게시판 글 저장소(v2.722). | ✅ | ✅ | ✅ | bulletin/store.js |
| `capacity.db` | DB | 리소스 적정성(용량) 샘플 시계열 |  |  |  | config.js |
| `capture-history.json` | 설정 | 네트워크 캡처 이력 저장소 — 캡처 결과의 메타·요약·진단을 CONFIG_DIR/capture-history.json에 | ✅ |  | ✅ | net/captureHistory.js |
| `capture-monitors.json` | 설정 | 연속 네트워크 모니터링 — 두 서버 간 캡처를 주기적으로 자동 실행해 이력에 기록하고, 경로 | ✅ |  | ✅ | net/monitor.js |
| `central-agent-config.json` | 설정 | 엣지 포탈(에이전트) 설정 저장소 — 에이전트가 push한 자기 CONFIG_DIR 설정을 보관한다. |  | ✅ |  | central/agentConfig.js |
| `central-agent-cvp.json` | 설정 | 엣지가 push 한 CloudVision(CVP) 수집 **상태** 보관 + 수신 정제(v2.608). |  |  |  | central/cvpEdge.js |
| `central-agent-gpu-guest.json` | 설정 | 중앙에서 지정하는 'agent(엣지)별 GPU 게스트 수집 설정' 저장소. | ✅ | ✅ | ✅ | central/agentGpuGuestConfig.js |
| `central-agent-sanswitch-perf.json` | 설정 | 엣지가 보고한 **포트 사용량 수집 상태**의 중앙 보관(v2.517, | ✅ | ✅ | ✅ | central/sanSwitchPerfEdge.js |
| `central-agent-sanswitch.json` | 설정 | 엣지들이 push 한 SAN 스위치 스냅샷의 중앙 보관(v2.410). |  |  |  | central/sanSwitchEdge.js |
| `central-agent-storage.json` | 설정 | 엣지들이 push 한 스토리지 스냅샷의 중앙 보관(v2.302). |  |  |  | central/storageEdge.js |
| `central-agent-tokens.json` | 설정 | 엣지 에이전트별 개별 토큰 | ✅ | ✅ | ✅ | backup/service.js, central/agentTokens.js |
| `central-agent-users.json` | 설정 | 중앙에서 지정하는 'agent(엣지)별 배포 사용자' 저장소. | ✅ | ✅ | ✅ | central/agentUsers.js |
| `central-fleet.json` | 설정 | 엣지 베어메탈 집계 — 중앙(OC2) 측 캐시. | ✅ |  | ✅ | central/fleet.js |
| `central-inventory.json` | 설정 | 위임 사이트가 push 한 인벤토리 캐시 | ✅ | ✅ | ✅ | central/inventory.js |
| `central-pdu.json` | 설정 | 엣지가 push 한 PDU 스냅샷의 중앙 보관소(v2.424). |  | ✅ |  | central/pduEdge.js |
| `central-svcmon-assign.json` | 설정 | 성능점검 배정 — 중앙이 관리하는 '어느 엣지가 어느 대상을 점검하는가'. | ✅ | ✅ |  | central/svcmonAssign.js |
| `central-unsupported-servers.json` | 설정 | iDRAC 스캔이 발견한 **비-Dell(미지원) 서버**의 중앙 보관소(v2.495). | ✅ | ✅ | ✅ | central/unsupportedServers.js |
| `collect-workers.json` | 설정 | 수집 작업자 설정(`collect-workers.json` — 설계 docs/design/multi-process · 2026-12-16 결정 '꺼진 채 배포 · 화면에서 켬'). | ✅ | ✅ | ✅ | collectWorker/settings.js |
| `collector-power-state.json` | 설정 | 수집 서버별 '전력 호스트를 보내는가' 기록(v3.74.1 반증 4회차 F · 상태 파일 collector-power-state.json). |  |  |  | collector/powerSenders.js |
| `collectors.json` | 설정 | 원격 수집 서버(엣지) 목록과 토큰 | ✅ | ✅ | ✅ | collector/registry.js |
| `cost-rates.json` | 설정 | 비용 배분(쇼백) 단가 설정(`cost-rates.json`, v2.707 — C11). 사람이 정하는 **설정** 파일이다 | ✅ | ✅ |  | cost/settings.js |
| `credentials-usage.json` | 설정 | 통합 계정 관리 저장소(v2.419) — RMA 가 엣지 망 안의 서버에 SSH 로 점검·명령을 실행할 때 쓰는 | ✅ | ✅ | ✅ | security/credentialStore.js |
| `credentials.json` | 설정 | 통합 계정(장비 SSH/API 자격증명) | ✅ | ✅ | ✅ | security/credentialStore.js |
| `curuser-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | curuser/activityLog.js |
| `curuser-settings.json` | 설정 | '현재 사용자' 수집 설정(v2.520). | ✅ | ✅ | ✅ | curuser/settings.js |
| `curuser.db` | DB | '현재 사용자' 전용 시계열 DB(v2.520). |  |  | ✅ | curuser/db.js |
| `cvp-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | cvp/poller.js |
| `cvp-cfgbak-key.json` | 설정 | 설정 백업 비밀 줄 지문(HMAC) 키(v3.60 — 사용자 결정 2026-11-29 '중앙이 내려 줌'). | ✅ |  | ✅ | cvp/cfgbak/key.js |
| `cvp-cfgbak-state.json` | 설정 | CVP 설정 백업 수집 · 엣지 전송(v3.60 — docs/design/cvp-config-backup). | ✅ |  | ✅ | cvp/cfgbak/worker.js |
| `cvp-cfgbak.db` | DB | CVP 설정 백업 저장소(v3.60). 파일: <dbDir|configDir>/cvp-cfgbak.db — 0600 · WAL(util/sqliteOpen) · dbLocation MIGRATABL |  |  | ✅ | cvp/cfgbak/store.js |
| `cvp-cfgbak.json` | 설정 | CVP 설정 백업 설정(v3.60). 파일: CONFIG_DIR/cvp-cfgbak.json(비밀 없음). | ✅ | ✅ | ✅ | cvp/cfgbak/settings.js |
| `cvp-flow.db` | DB | ⑪ 트래픽 흐름 요약 저장소(v3.62). 파일: <dbDir|configDir>/cvp-flow.db — 0600 · WAL(util/sqliteOpen) · dbLocation MIGRATABL |  |  | ✅ | cvp/flow/store.js |
| `cvp-flow.json` | 설정 | ⑪ 트래픽 흐름(sFlow · IPFIX · NetFlow v9) 설정(v3.62). 파일: CONFIG_DIR/cvp-flow.json(비밀 없음). | ✅ | ✅ | ✅ | cvp/flow/settings.js |
| `cvp-l3.db` | DB | ⑭ 경로 추적용 L3 자료 저장소(v3.62 · 점검 반영 재설계). 파일: <dbDir|configDir>/cvp-l3.db — 0600 · WAL · dbLocation MIGRATABLE 등재 |  |  | ✅ | cvp/l3/store.js |
| `cvp-push.json` | 설정 | 엣지 → 중앙 CloudVision(CVP) 수집 결과 push(v2.608). | ✅ |  | ✅ | cvp/push.js |
| `cvp-servers.json` | 설정 | Arista CloudVision(CVP) 서버 등록부(v2.608). | ✅ | ✅ | ✅ | cvp/registry.js |
| `cvp-settings.json` | 설정 | CloudVision(CVP) 수집 설정(v2.608). 파일: CONFIG_DIR/cvp-settings.json(비밀 없음). | ✅ | ✅ | ✅ | cvp/settings.js |
| `cvp.db` | DB | CloudVision(CVP) 수집 전용 DB(v2.608, 사용자 요청 "데이터 용량이 많으니까 별도의 DB 로"). |  |  | ✅ | cvp/db.js |
| `daily-report.json` | 설정 | 일일 헬스체크 리포트 발송 스케줄러 — 매일 지정 시각(HH:MM)에 computeHealthReport 결과를 | ✅ | ✅ | ✅ | reports/dailyReport.js |
| `datacenters.json` | 설정 | DataCenter(법인) 레지스트리 — vCenter의 '상위 개념'. | ✅ | ✅ |  | datacenter/store.js |
| `db-location.json` | 설정 | 시계열 DB 저장 경로(dbDir) |  |  |  | insights/dbLocation.js |
| `demo-docs-seed.json` | 설정 | 데모 위키 · 게시판 · 이슈 샘플의 **넣은 것 기록**(v3.76.0 — 반증 F2 · F3). | ✅ |  | ✅ | mock/demo/docsSeed.js |
| `demo-ping-seed.json` | 설정 | 목업(DATA_SOURCE=mock) 데모용 보조 데이터 시더. | ✅ |  | ✅ | mock/seed.js |
| `dirusage.db` | DB | 폴더 사용량 스캔 이력 DB (`dirusage.db`, v2.454). |  |  | ✅ | dirusage/db.js |
| `dirusage.json` | 설정 | 폴더 사용량 리포트 설정 (`dirusage.json`, v2.454). | ✅ | ✅ | ✅ | dirusage/settings.js |
| `disk-bad-settings.json` | 설정 | 디스크 배드 섹터 이력 설정(v3.8.0). **중앙에만** 있다(엣지는 중앙이 보낸 작업만 돈다). | ✅ | ✅ |  | diskbad/settings.js |
| `disk-bad.db` | DB | 중앙의 디스크 배드 섹터 이력 저장소(SQLite, v3.8.0). |  |  | ✅ | diskbad/db.js |
| `diskbad-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | diskbad/scan.js |
| `diskbad-cursors.json` | 설정 | 이 노드가 서버마다 '지난번 읽은 가장 새 로그 항목' 을 기억한다(v3.8.0). | ✅ | ✅ | ✅ | diskbad/cursors.js |
| `download` | 디렉터리 | iDRAC-scan collector agent auto-deploy. The central portal pushes its offline |  |  | ✅ | agent/deploy.js |
| `edge-audit` | 디렉터리 | 엣지 작업 기록 중앙 수집 — 중앙 쪽 저장소(결정 D11 · D12 · 제안서 4판 '법인 포탈 작업 기록(전수) … 중앙으로 모음'). | ✅ | ✅ | ✅ | central/edgeAudit.js |
| `edge-idrac-ranges.json` | 설정 | 엣지(법인 포탈)가 올린 **iDRAC 스캔 대역 요약**의 중앙 보관 + 중앙 스캔 대역과의 대조(v3.124.0 — | ✅ | ✅ | ✅ | central/edgeIdracRanges.js |
| `edge-token-apply-log.json` | 설정 | 엣지 **개별 central 토큰 자동 적용** 작업(v2.776 — 사용자 요청 "이걸 자동으로 수정하는 기능 만들어줘, | ✅ | ✅ | ✅ | central/tokenApplyJob.js |
| `edge-vc-defaults.json` | 설정 | 엣지별 'vCenter 자동 등록 기본값'(v3.109 — vCenter 법인 전환 3단계 · 시안 docs/design/corp-federation-vcenter 결정 V1 추천 | ✅ | ✅ | ✅ | central/edgeVcDefaults.js |
| `edge-vc-registry.json` | 설정 | 엣지(법인 포탈)가 올린 **vCenter 등록 요약**의 중앙 보관 + 중앙 등록부와의 대조(v3.107.0 — | ✅ | ✅ | ✅ | central/edgeVcRegistry.js |
| `emergency-stop.json` | 설정 | 긴급중단(Emergency Stop) — 2인 승인(관리자 2명 OTP)으로만 켜고/끄는 전역 수집 정지 스위치. | ✅ |  | ✅ | security/emergencyStop.js |
| `finops.json` | 설정 | FinOps — 전력 수집(iDRAC/OME/원격) 데이터를 kWh·전기요금·CO2로 환산해 vCenter/지역별로 | ✅ | ✅ |  | insights/finops.js |
| `fleet-assign.json` | 설정 | 통합 서버 인벤토리 — 베어메탈/물리 서버의 '소속 법인(vCenter)' 수동 등록 저장. | ✅ | ✅ |  | insights/fleetAssign.js |
| `fleet-tags.json` | 설정 | 통합 서버 인벤토리 — 수동 분류 예외(override) 저장. | ✅ | ✅ |  | insights/fleetTags.js |
| `focusmon-alert-rules.json` | 설정 | 서버 집중 모니터링 ‘지속 시간 조건 알림’(v3.16.0 ⑯ C1 — 시안 Alerts · 사용자 "기본값대로 모두 구현해줘"). | ✅ | ✅ | ✅ | focusmon/alerts.js |
| `focusmon-alert-state.json` | 설정 | 서버 집중 모니터링 ‘지속 시간 조건 알림’(v3.16.0 ⑯ C1 — 시안 Alerts · 사용자 "기본값대로 모두 구현해줘"). | ✅ | ✅ | ✅ | focusmon/alerts.js |
| `focusmon-audit-settings.json` | 설정 | 디스크 점검 **설치 디렉터리 설정**(v3.17.0 — 사용자 "설치 디렉터리를 사전에 사용자가 지정하는 기능 추가" · 시안 ⑱ §21 · 컨펌 ⑤ 포탈 전체에 하나). | ✅ | ✅ |  | focusmon/audit/settings.js |
| `focusmon-audit.json` | 설정 | 디스크 점검의 **중앙 쪽**(v3.11.0): 작업 접수 · 중앙 실행기 · 엣지 배달 · 결과 해석 · 준비 상태 · 최근 결과. | ✅ | ✅ |  | focusmon/audit/service.js |
| `focusmon-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | focusmon/collector.js |
| `focusmon-bench.json` | 설정 | 디스크 속도 측정의 **중앙 쪽**: 접수 · 중앙 실행기 · 엣지 배달 · 원문 해석 · 준비 상태 · 최근 결과 · 알림 보류 창구. | ✅ | ✅ | ✅ | focusmon/bench/service.js |
| `focusmon-keys.json` | 설정 | 중앙의 집중 모니터링 상태(v2.976): **최근 31분 메모리 묶음 · 수집(세션) · 대상 상태 · 엣지 상태 · DB 쓰기 대기열**. | ✅ | ✅ | ✅ | focusmon/store.js |
| `focusmon-sessions.json` | 설정 | 중앙의 집중 모니터링 상태(v2.976): **최근 31분 메모리 묶음 · 수집(세션) · 대상 상태 · 엣지 상태 · DB 쓰기 대기열**. | ✅ | ✅ | ✅ | focusmon/store.js |
| `focusmon-targets.json` | 설정 | 집중 모니터링 **대상 서버 등록부 + 설정**(v2.976). 파일 `CONFIG_DIR/focusmon-targets.json`. | ✅ | ✅ | ✅ | focusmon/registry.js |
| `focusmon.db` | DB | 집중 모니터링 기록 DB(`focusmon.db` — 30일 보관 · v2.976 · 사용자 결정 2026-11-11 ‘뒤로 30일 · DB 에 저장 · 프로세스 목록도’). |  |  | ✅ | focusmon/db.js |
| `gpu-alloc.db` | DB | GPU 할당율 **일 단위 이력**(v2.939 개선 7 · gpu-alloc.db). |  |  | ✅ | config.js, gpu/allocHistory.js |
| `gpu-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | gpu/sshCollect.js |
| `gpu-guest.json` | 설정 | GPU 게스트 수집 설정 — 어떤 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS 계정으로 | ✅ | ✅ | ✅ | gpu/settings.js, pwrotate/credsync.js |
| `gpu-physical.json` | 설정 | 물리(베어메탈) GPU 서버 등록부 — 가상화하지 않은 서버를 IP+계정으로 등록해 SSH(nvidia-smi)로 | ✅ | ✅ | ✅ | gpu/physicalRegistry.js |
| `guest-disk.db` | DB | 게스트 디스크 회수 리포트 시계열 DB(v2.459). |  |  | ✅ | guestdisk/db.js |
| `guest-disk.json` | 설정 | 게스트 디스크 회수 리포트 설정 (`guest-disk.json`, v2.459). | ✅ | ✅ | ✅ | guestdisk/settings.js |
| `guest-partition.json` | 설정 | 게스트 파티션 사용률 경보 설정(`guest-partition.json`, v2.749). | ✅ | ✅ |  | guestpart/settings.js |
| `guest-scans.json` | 설정 | 게스트 조사 스케줄러 — 사용자가 지정한 주기로 게스트 OS를 조사해 기록·저장한다. | ✅ |  | ✅ | security/guestScanScheduler.js |
| `guestpart-mail-state.json` | 설정 | 게스트 파티션 사용률 메일 발송·일정·기록(v2.749). 규칙은 아이실론 디렉터리 사용량과 같은 코어를 쓴다 | ✅ | ✅ | ✅ | guestpart/notify.js |
| `guestscan-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | security/guestScanScheduler.js |
| `horizon-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | horizon/sessionPoller.js |
| `horizon-session-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | horizon/sessionActivityLog.js |
| `horizon-sessions.db` | DB | Horizon 실시간 사용자 전용 DB(v2.525). |  |  | ✅ | horizon/sessionDb.js |
| `horizon-sessions.json` | 설정 | Horizon 실시간 사용자 수집 설정(v2.525). | ✅ | ✅ | ✅ | horizon/sessionSettings.js |
| `horizon.json` | 설정 | Horizon Connection Server 연동 — 등록부 · 공용 로그인 세션 · 연결 테스트 · 라이선스 만료일 조회. | ✅ | ✅ | ✅ | horizon/horizon.js |
| `host-access.json` | 설정 | 호스트 접근 제어 설정(`host-access.json`, v2.485). | ✅ | ✅ | ✅ | hostaccess/settings.js |
| `host-temp.db` | DB | 지표 시계열(온도·GPU·데이터스토어·포탈 메모리) — 이름과 달리 범용 DB |  |  |  | config.js |
| `idrac-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | idrac/poller.js |
| `idrac-history-links.json` | 설정 | 중앙이 직접 수집하던 서버의 이력을 법인 관리로 바꾼 뒤에도 **서비스 태그로 이어** 본다(v3.128.0 — iDRAC 법인 전환 5-4 · 전환 절차 나 3단계). | ✅ |  | ✅ | idrac/historyLinks.js |
| `idrac-inventory.json` | 설정 | Cache of the latest hardware/firmware inventory collected per iDRAC server. | ✅ |  | ✅ | idrac/invCache.js |
| `idrac-power.db` | DB | 서버 소비전력 시계열 + 시간당 롤업(power_hourly) |  |  |  | config.js |
| `idrac-scan-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | idrac/scanAuth.js |
| `idrac-scan-log.json` | 설정 | iDRAC 스캔 실행 로그 — 주기/수동 스캔의 법인(DataCenter)별 실행 결과를 영속 저장한다. | ✅ |  | ✅ | idrac/scanLog.js |
| `idrac-scan-ranges.json` | 설정 | 법인(DataCenter)별 iDRAC 스캔 대역 저장소 — 각 법인에 귀속된 iDRAC IP 대역과 그 대역 스캔에 | ✅ | ✅ | ✅ | idrac/scanRanges.js |
| `idrac-scan-settings.json` | 설정 | iDRAC 자동 발견 폴러 — vCenter별로 저장된 IP 대역을 주기적으로 스캔해 Dell iDRAC을 | ✅ | ✅ | ✅ | idrac/scanPoller.js |
| `idrac-sensor-cache.json` | 설정 | iDRAC 센서 상세 캐시(v2.659) — 서버별 ① Thermal 상세(매 폴 주기, 인메모리) ② Sensors 컬렉션(인벤토리 주기, 파일 보관). | ✅ |  | ✅ | idrac/sensorDetailCache.js |
| `idrac.json` | 설정 | iDRAC 등록부 — 전력·온도·인벤토리를 수집하는 Dell·HPE 서버 목록(v2.628 에 bmusage/poller.js 가 손상 여부만 확인하도록 읽는다) | ✅ | ✅ | ✅ | bmusage/poller.js, idrac/registry.js |
| `inbox` | 디렉터리 | 보관 파일 · 색인(디스크). CONFIG_DIR/inv-archive/ 아래: | ✅ | ✅ | ✅ | invarchive/store.js |
| `index.json` | 설정 | 보관 파일 · 색인(디스크). CONFIG_DIR/inv-archive/ 아래: | ✅ | ✅ | ✅ | invarchive/store.js |
| `initial-admin-password.txt` | 텍스트 | 최초 기동 시 생성된 관리자 임시 비밀번호 | ✅ | ✅ | ✅ | auth/auth.js, security/selfCheck.js |
| `inv-archive` | 디렉터리 | 보관 파일 · 색인(디스크). CONFIG_DIR/inv-archive/ 아래: | ✅ | ✅ | ✅ | invarchive/store.js |
| `inv-archive.json` | 설정 | 인벤토리 보관(설정 · 60초 틱 · 일 세대 · 보존 · 엣지가 올린 실시간 칸 받기 · 상태). 규칙은 rules.js(순수), 파일은 store.js. | ✅ | ✅ | ✅ | invarchive/service.js |
| `ipam-annotations.json` | 설정 | Per-IP user annotations (custom memo + tags) for the IP ledger. These are | ✅ | ✅ |  | ipam/annotations.js |
| `ipam-change-baseline.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-changes.json` | 설정 | IP 변화 기록(v3.1.0 — 설계 docs/design/ipam-alerts-mac-dns ① ② · IP관리 › IP 변화 페이지). | ✅ | ✅ | ✅ | ipam/changeLog.js |
| `ipam-overrides.json` | 설정 | Per-IP 수동 관리(override) 저장소 — vCenter/스캔으로 자동 발견되는 정보와 별개로, | ✅ | ✅ | ✅ | ipam/overrides.js |
| `ipam-range-policies.json` | 설정 | 대역(subnet/range) 단위 IP 정책 저장소 — IP 단위 override(overrides.js)와 '평행'한 | ✅ | ✅ | ✅ | ipam/rangePolicies.js |
| `ipam-report-state.json` | 설정 | IP 관리 정기 보고(IPMS 알람) 설정 · 상태 · 틱 · 발송 · 미리 보기(v3.7.0 재설계 묶음 라 — 설계 docs/design/ipam-redesign ⑫ ⑬). | ✅ | ✅ | ✅ | ipam/report.js |
| `ipam-report.json` | 설정 | IP 관리 정기 보고(IPMS 알람) 설정 · 상태 · 틱 · 발송 · 미리 보기(v3.7.0 재설계 묶음 라 — 설계 docs/design/ipam-redesign ⑫ ⑬). | ✅ | ✅ | ✅ | ipam/report.js |
| `ipam-scan-agents.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-scan-history.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-scan-log.json` | 설정 | IP 스캔 실행 로그(시작·종료·실패·건너뜀·엣지 보고·설정 변경 — 링버퍼, 손상이면 새로 시작). | ✅ | ✅ | ✅ | ipam/scanLog.js |
| `ipam-scan-results.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-scan-runs.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-scan.json` | 설정 | IP 스캔 설정(에이전트별) + 결과 저장소. | ✅ | ✅ | ✅ | ipam/scanStore.js |
| `ipam-settings.json` | 설정 | IPMS settings — IP ranges to hide from the IP ledger. Supports a global | ✅ | ✅ |  | ipam/settings.js |
| `ipam-subnet-notes.json` | 설정 | /24 대역 단위 용도 · 설명(v3.5.0 재설계 묶음 나 · 설계 docs/design/ipam-redesign §4 '대역 용도'). | ✅ | ✅ | ✅ | ipam/subnetNotes.js |
| `ipam-vcenter-ranges.json` | 설정 | vCenter별 IP 스캔 대역 저장소 — 각 vCenter(법인/사이트)에 귀속된 스캔 대역을 저장하고, | ✅ | ✅ | ✅ | ipam/rangeStore.js, ipam/vcRangeMigrate.js |
| `ipam-vcrange-migration.json` | 설정 | v2.691: 'vCenter 별 스캔 대역'(rangeStore, ipam-vcenter-ranges.json)을 **그 vCenter 를 수집하는 에이전트의 | ✅ | ✅ | ✅ | ipam/vcRangeMigrate.js |
| `ipam.db` | DB | IPAM IP 관리대장(외부 프로그램이 직접 읽는 공유 파일) |  |  |  | (외부/설치 스크립트) |
| `ipscan-agent-state.json` | 설정 | 엣지 IP 스캔 워커의 마지막 스캔 시각(상태, v2.741 — 재시작 뒤에도 주기를 이어 센다) | ✅ | ✅ | ✅ | agent/ipScanWorker.js |
| `isidu-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | isidu/collect.js |
| `isidu-digest-state.json` | 설정 | 아이실론 디렉터리 사용량 **종합 메일** 발송·일정·기록(v2.742). 규칙은 `digestRules.js`(순수), 본문은 `mailHtml.js`. | ✅ | ✅ | ✅ | isidu/digest.js |
| `isidu-edge-targets.json` | 설정 | 엣지가 받은 아이실론 디렉터리 사용량 대상 사본(상태, v2.736) | ✅ | ✅ | ✅ | isidu/settings.js |
| `isidu-mail-state.json` | 설정 | 아이실론 디렉터리 사용량 결과 메일 기록(상태, v2.738) | ✅ | ✅ | ✅ | isidu/notify.js |
| `isidu-push.json` | 설정 | 아이실론 디렉터리 사용량 엣지 push 커서(상태, v2.736) | ✅ |  | ✅ | isidu/push.js |
| `isidu-settings.json` | 설정 | 아이실론 디렉터리 사용량 조사 대상(v2.736 — 아이실론·경로·주기·실행 노드·보존일. 비밀 없음) | ✅ | ✅ | ✅ | isidu/settings.js |
| `isidu.db` | DB | 아이실론 디렉터리 사용량 이력 DB(v2.736). 파일: `<dbDir>/isidu.db` |  |  | ✅ | isidu/db.js |
| `issue-alert-auto.json` | 설정 | 다른 알람 · 백업 실패 → 이슈 자동 등록 설정(v2.908 — 종류 켬/끔 · 우선순위 · 지연 분 · 하루 상한 · 라벨 · 해소 처리. 비밀 없음) | ✅ | ✅ | ✅ | issues/alertIssues.js |
| `issue-autocreate.json` | 설정 | 파트 장애 → 이슈 자동 등록 설정(v2.880 — 켜기 · 부품 종류 × 장비군 칸(끔/fault/fault+warn) · 우선순위 · 라벨 · 제목 틀 · 폭주 묶음 · 하루 상한 · 해소 처리 · 법인 예외. 비밀 없음) | ✅ | ✅ | ✅ | issues/autoCreate.js |
| `issue-filter-mail-state.json` | 설정 | 저장 필터 주간 메일 기록(상태, v2.883) | ✅ | ✅ | ✅ | issues/notify.js |
| `issue-filters.json` | 설정 | 이슈 저장 필터(v2.882 — 사람마다 검색식 50개 · 공유 여부. 비밀 없음) | ✅ | ✅ | ✅ | issues/filters.js |
| `issue-inbox.json` | 설정 | 포탈 알림함(상태, v2.908) | ✅ | ✅ | ✅ | issues/inbox.js |
| `issue-notify-state.json` | 설정 | 이슈 기한 알림 기록(상태, v2.871) | ✅ | ✅ | ✅ | issues/notify.js |
| `issue-settings.json` | 설정 | 이슈 트래커 설정(v2.871 — 자동 할당 규칙 · 알림 켜기·이벤트 · 사람별 메일 주소. 비밀 없음) | ✅ | ✅ | ✅ | issues/settings.js |
| `issue-sprints.json` | 설정 | 이슈 스프린트(v2.882 — 이름 · 기간(포탈 날짜) · 목표 · 상태 예정/진행 중/끝남. 비밀 없음) | ✅ | ✅ | ✅ | issues/sprints.js |
| `issue-templates.json` | 설정 | 이슈 관리자 템플릿(v2.907 — 이름 · 유형 · 우선순위 · 라벨 · 컴포넌트 · 설명, 30개. 비밀 없음) | ✅ | ✅ | ✅ | issues/templates.js |
| `issues.json` | 설정 | 이슈 트래커 이슈·댓글·이력(v2.864 — 로그인 사용자가 쓰는 사용자 데이터. 비밀 없음) | ✅ | ✅ | ✅ | issues/store.js |
| `keyvault.db` | DB | 키볼트의 저장소(`<dbDir|configDir>/keyvault.db`, node:sqlite). 설계 docs/design/key-vault/README.md §4 · D2. |  |  | ✅ | keyvault/db.js |
| `link-check.db` | DB | 통신 점검 로그 **3단 DB**(v2.552). 파일: `<dbDir>/link-check.db` |  |  | ✅ | linkcheck/db.js |
| `linkcheck-settings.json` | 설정 | 통신 점검 설정(v2.552). 파일: `CONFIG_DIR/linkcheck-settings.json` | ✅ | ✅ | ✅ | linkcheck/settings.js |
| `llm.json` | 설정 | Local LLM (Ollama) settings for natural-language search. Stored in | ✅ | ✅ | ✅ | llm/config.js |
| `log-analysis-stats.json` | 설정 | 이 포탈 로그의 **누적** 집계(v2.583). 설정 › 로그 › 로그 분석의 기본 원천. | ✅ |  |  | loganalysis/live.js |
| `login-fails.ndjson` | 로그(NDJSON) | 로그인 실패 저장소(분석용) — 포탈 자체 실패 + 게스트 OS 조사 결과를 적재한다. | ✅ |  | ✅ | security/loginStore.js |
| `login-history.ndjson` | 로그(NDJSON) | 로그인 성공 기록(v2.912) — 설정 › 로그 › 최근 로그인 · 로그인 횟수. | ✅ |  | ✅ | security/loginHistory.js |
| `login-monitor.json` | 설정 | 로그인 실패 주기 모니터 — 일정 주기로 로그인 실패를 분석하고, 브루트포스(임계 이상 반복) 의심이 | ✅ |  | ✅ | security/loginMonitor.js |
| `login-policy-users.txt` | 텍스트 | 세션 보안 설정 — 유휴 자동 로그아웃(분) 등. CONFIG_DIR/security-session.json. | ✅ | ✅ | ✅ | security/securitySettings.js |
| `mail-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | mail/service.js |
| `mail.json` | 설정 | 포탈 공용 메일(SMTP) 설정 (`mail.json`, v2.454). | ✅ | ✅ | ✅ | mail/settings.js |
| `maintenance-stats.json` | 설정 | 정비 창 판정의 **노드 실행 면**(8a단계): 판정기 만들기 · 억제 계수 · ‘창 끝 뒤 억제’ 점검. | ✅ | ✅ | ✅ | bmusage/maint/runtime.js |
| `maintenance-windows-deployed.json` | 설정 | 리눅스 성능 8a단계 **정비 창 저장소**(`maintenance-windows.json` · 엣지 배포본 `maintenance-windows-deployed.json`). | ✅ | ✅ | ✅ | bmusage/maint/store.js |
| `maintenance-windows.json` | 설정 | 리눅스 성능 8a단계 **정비 창 저장소**(`maintenance-windows.json` · 엣지 배포본 `maintenance-windows-deployed.json`). | ✅ | ✅ | ✅ | bmusage/maint/store.js |
| `metrics.json` | 설정 | Runtime-editable metrics sampler settings (온도/용량/GPU 수집 주기·보존기간). | ✅ | ✅ | ✅ | metrics/settings.js |
| `net-issues-state.json` | 설정 | 게스트 네트워크 이슈 저장소 — 스캔마다 직전 카운터와 비교해 '증가분(델타)'을 산출하고, | ✅ |  | ✅ | security/netIssueStore.js |
| `net-issues.ndjson` | 로그(NDJSON) | 게스트 네트워크 이슈 저장소 — 스캔마다 직전 카운터와 비교해 '증가분(델타)'을 산출하고, | ✅ |  | ✅ | security/netIssueStore.js |
| `netmon-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | net/monitor.js |
| `nfs-mounts.json` | 설정 | Edge 노드 NFS 마운트 관리(v2.299). | ✅ | ✅ | ✅ | system/nfsMounts.js |
| `notices.json` | 설정 | 접속 공지(팝업)와 게시판 글 저장소(v2.722). | ✅ | ✅ | ✅ | bulletin/store.js |
| `nsx-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | nsx/client.js |
| `nsx.json` | 설정 | NSX Manager registry — read/write the managed list in CONFIG_DIR/nsx.json, | ✅ |  | ✅ | nsx/registry.js |
| `onboard-prev` | 디렉터리 | 서버 등록(온보딩) 분석 → 적용(7b단계 · 설계 PROFILES §18 '연결 시험 → 적용 → 엣지 배포'). | ✅ |  | ✅ | bmusage/onboard/onboardRun.js |
| `os-inventory.db` | DB | 실제 설치 OS 저장소(실제 OS 3단계 · docs/design/real-os/README.md §4 '저장'). 파일: `os-inventory.db`(dbDir 또는 configDir). |  |  |  | inventory/osDb.js |
| `os-inventory.json` | 설정 | 게스트 조회 실제 OS 저장소 — DB(os-inventory.db)를 열지 못할 때의 저장소이자 DB 의 내보내기본(VM 별 1행 — 게스트에서 읽은 실제 OS · ESXi 보고 guestOS 와의 불일치 · 쓰기 순서 표지) | ✅ | ✅ | ✅ | inventory/osStore.js |
| `os-scan.json` | 설정 | 실제 OS 인벤토리 스캐너 — 주기적으로 'DB에 없는(또는 오래된) VM'을 찾아 게스트에서 실제 OS를 읽어 저장. | ✅ |  | ✅ | inventory/osScanner.js |
| `ossec` | 디렉터리 | 보안 서비스를 **어떤 길로 쓰나**(v3.78 · 2026-12-04 사용자 결정 '격리 단위 하나'). |  |  | ✅ | ossec/mode.js, ossec/rpc.js |
| `ossec-token` | 디렉터리 | 포탈 프로세스 ↔ 보안 서비스 프로세스의 **정해 둔 호출**(v3.78 안 · 결정 42). |  |  | ✅ | ossec/rpc.js |
| `ossec.db` | DB |  | ✅ |  | ✅ | ossec/service/main.js |
| `ossec.sock` | 기타 | 포탈 프로세스 ↔ 보안 서비스 프로세스의 **정해 둔 호출**(v3.78 안 · 결정 42). |  |  | ✅ | ossec/rpc.js |
| `packages` | 디렉터리 | 디렉터리 — 내려받은 설치/업그레이드 패키지 보관(PACKAGE_DIR) |  |  |  | (외부/설치 스크립트) |
| `packages.json` | 설정 | Web-editable package source settings — lets an admin change the package | ✅ | ✅ | ✅ | upgrade/packageSettings.js |
| `part-faults.db` | DB | 파트 장애 이력 DB(v2.547, 스키마 v2 는 v2.548). 파일 `part-faults.db`. |  |  | ✅ | partfault/db.js |
| `partfault-escalation-state.json` | 설정 | 부품 장애 알림 단계 올리기 진행 기록(v3.51 — 장애마다 보낸 단계 · 확인한 사람 · 시각. 상태 파일) | ✅ | ✅ |  | partfault/escalation.js |
| `partfault-escalation.json` | 설정 | 부품 장애 알림 단계 올리기 · 당직 설정(v3.51 — 정책 · 단계 분 · 받는 메일 주소 · 요일별 당직 이름 · 메일. 기본 꺼짐. 비밀 없음) | ✅ | ✅ |  | partfault/escalation.js |
| `partfault-settings.json` | 설정 | 파트 장애 기능 스위치(v2.548 F3). | ✅ | ✅ | ✅ | partfault/settings.js |
| `pdu-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | pdu/poller.js |
| `pdu-devices.json` | 설정 | PDU(APC Rack PDU 2G) 장비 등록 — `CONFIG_DIR/pdu-devices.json`(0600). | ✅ | ✅ | ✅ | pdu/registry.js |
| `pdu-intervals.json` | 설정 | PDU 수집 주기(사용자 요구: '수집 시간은 설정에서 지정'). | ✅ | ✅ | ✅ | pdu/intervals.js |
| `pdu-thresholds.json` | 설정 | PDU 임계치 판정 + 알림 연동(v2.425). | ✅ | ✅ | ✅ | pdu/thresholds.js |
| `pdu.db` | DB | PDU 전력 시계열 |  |  | ✅ | pdu/db.js |
| `peer-trust.json` | 설정 | 장비 SSH 호스트키·TLS 인증서 지문 신뢰 저장소(검토 S-01·S-02) | ✅ | ✅ | ✅ | security/peerTrust.js |
| `perf-cpu-profiles.json` | 설정 | 메인 스레드 CPU 프로파일: 직접 실행 · 자동 채취 · 요약 보관(설계 `docs/design/cpu-stability` R1). | ✅ | ✅ | ✅ | perf/cpuProfile.js |
| `perf-hangs.ndjson` | 로그(NDJSON) | hang(이벤트 루프 정체·화면 장기 로딩) 이벤트를 `perf-hangs.ndjson` 에 남긴다(v2.498). | ✅ |  | ✅ | perf/hangLog.js |
| `perf-monitor.json` | 설정 | 서버 성능 측정 설정(`perf-monitor.json`, v2.498, 사용자 요청 "설정에 서버 성능 | ✅ | ✅ | ✅ | perf/settings.js |
| `periodic-demo.db` | DB | 정기 점검 보고 백업 적재의 데모 원장(v3.87 — 데모 자료 관측만 · 데모 모드의 3절만 읽는다). 파일: `<dbDir>/periodic-demo.db`. |  |  | ✅ | periodic/db.js |
| `periodic-report-state.json` | 설정 | 정기 점검 보고의 설정 · 상태 · 틱 · 회차 생성 · 전달 · 재시도 · 미리보기(설계 docs/design/periodic-report §4.4 · §4.5). | ✅ | ✅ | ✅ | periodic/service.js |
| `periodic-report.json` | 설정 | 정기 점검 보고의 설정 · 상태 · 틱 · 회차 생성 · 전달 · 재시도 · 미리보기(설계 docs/design/periodic-report §4.4 · §4.5). | ✅ | ✅ | ✅ | periodic/service.js |
| `periodic.db` | DB | 정기 점검 보고 보관 DB — 회차 · 전달 기록(v3.32) · 백업 적재 원장(pr_bk_* — v3.59 · v3.87 부터 실제 출처 관측만 — 그 전 판이 쌓은 옛 줄은 가르기 규칙만큼만 옮긴다). 파일: `<dbDir>/periodic.db`(설계 §4.4 · §9). |  |  | ✅ | periodic/db.js |
| `permissions.json` | 설정 | 역할별 권한 매트릭스 + 도구별 접근 거부 | ✅ | ✅ | ✅ | auth/permissions.js |
| `ping-monitor.db` | DB | 핑 모니터 응답시간·손실 시계열 |  |  |  | config.js |
| `ping-settings.json` | 설정 | Ping 모니터 측정 설정(v2.964 · 사용자 요청 "화면에서 주기 설정할 수 있게 · ping 은 중단없이 계속 ping"). | ✅ | ✅ | ✅ | ping/settings.js |
| `ping-targets.json` | 설정 | Ping 모니터링 대상 레지스트리 — CONFIG_DIR/ping-targets.json. | ✅ | ✅ |  | ping/store.js |
| `portal-db-size-history.json` | 설정 | 포탈 DB 인벤토리 — 포탈이 실제로 사용하는 모든 데이터 파일(SQLite DB · JSON 레지스트리 · | ✅ | ✅ | ✅ | insights/portalDb.js |
| `portal.env` | 기타 | 환경변수(설치본이 읽는 유일한 설정 파일) |  |  |  | security/secretScan.js, security/selfCheck.js |
| `power-off-check.json` | 설정 | 전원 꺼짐 점검 설정(`power-off-check.json`, v2.484, 사용자 요청 "몇 시간마다 점검하는지 설정"). | ✅ | ✅ | ✅ | tools/powerOffSettings.js |
| `power-settings.json` | 설정 | 전력 집계 표시 설정 — CONFIG_DIR/power-settings.json. | ✅ | ✅ | ✅ | idrac/powerSettings.js |
| `provision-runs.json` | 설정 | VM provisioning job engine. Holds deployment jobs in memory and runs them |  | ✅ |  | provision/jobs.js |
| `provision-saved.json` | 설정 | Saved VM-provisioning jobs — every created job's spec is persisted so it can | ✅ | ✅ | ✅ | provision/saved.js |
| `pwrotate-settings.json` | 설정 | 이 기능의 설정(비밀 없음). `pwrotate-settings.json`(설정 폴더 · 원자적 쓰기 · 손상 보존). | ✅ | ✅ | ✅ | pwrotate/settings.js |
| `pwrotate.db` | DB | 관리자 비밀번호 일괄 변경의 저장소(`<dbDir|configDir>/pwrotate.db`, node:sqlite). |  |  | ✅ | pwrotate/db.js |
| `rack.db` | DB | 랙 실장도 **원장**(중앙 한 곳 · 2026-11-20 사용자 결정 '원장 위치는 중앙에 한곳'). |  |  | ✅ | rack/db.js |
| `relay-topology.json` | 설정 | 중계(HAProxy) 토폴로지 정의 | ✅ | ✅ | ✅ | relaytopo/store.js |
| `relaycheck-settings.json` | 설정 | HAProxy 경로 점검 설정(v2.429, 사용자 요구 '특수기능에 haproxy 설정을 주기적으로 점검해서 알람으로 알려주고 | ✅ | ✅ | ✅ | relaycheck/settings.js |
| `release-notes.json` | 설정 | Release notes: a built-in changelog (server/src/release-notes.json, shipped | ✅ | ✅ | ✅ | release-notes.js |
| `release-signing-keys.conf` | 기타 | 업그레이드 서명 신뢰 공개키(호스트 관리자가 직접 둔다, 검토 S-10) |  |  |  | (외부/설치 스크립트) |
| `remote-access.json` | 설정 | Remote-access configuration + mapping store (CONFIG_DIR/remote-access.json). | ✅ | ✅ | ✅ | proxy/registry.js |
| `rma-agents.json` | 설정 | 중앙 측 RMA 에이전트 비밀번호 저장소 — `rma-agents.json` { version, agents: { name: { password, updatedAt } } }. | ✅ | ✅ | ✅ | rma/agentSecrets.js |
| `rma-history.db` | DB | 원격 명령(RMA) 실행 이력 |  |  | ✅ | rma/historyDb.js |
| `rma-schedules.json` | 설정 | RMA 점검 스케줄(중앙, v2.418) — `rma-schedules.json` { version, agents: { name: { version, tests: [...] } } }. | ✅ | ✅ | ✅ | rma/schedules.js |
| `rma-settings.json` | 설정 | RMA 분배 설정(중앙) — `rma-settings.json` { version, defaultMode, agents: { name: { mode, primary } } }. | ✅ | ✅ | ✅ | rma/settings.js |
| `rma-tests.db` | DB | 원격 점검(RMA) 결과 이력 |  |  | ✅ | rma/testResults.js |
| `runtime.json` | 설정 | Runtime-adjustable settings that can be changed from the portal UI (and | ✅ | ✅ | ✅ | runtime-settings.js |
| `san-flows.json` | 설정 | Flow Vision 플로우 작업(v2.935 SAN·CVP 설계 C-②) — 실행 등록부 · 포탈 플로우 기록 · 카운터 주기. | ✅ | ✅ |  | sanswitch/flowJobs.js |
| `san-health.db` | DB | SAN 점검 결과 이력 + **최근 N회 비교**(v2.522). |  |  | ✅ | sanswitch/healthHistory.js |
| `san-storage-check.db` | DB | SAN 스토리지 성능 점검 **결과 이력 + 최근 N회 비교**(v2.955 · 설계 §8.1 '점검 이력'). |  |  | ✅ | sanswitch/storageCheckHistory.js |
| `san-storage-map.json` | 설정 | SAN 스토리지 성능의 관리자 재정의 저장소(v2.948). | ✅ | ✅ |  | sanswitch/directorMap.js |
| `san-storage-notify-state.json` | 설정 | SAN 스토리지 성능 **알림** 설정 · 상태 · 전이 판정(순수 부분 포함 · v2.950 · 설계 §12.2-6). | ✅ | ✅ | ✅ | sanswitch/storagePerfNotifyStore.js |
| `san-storage-notify.json` | 설정 | SAN 스토리지 성능 **알림** 설정 · 상태 · 전이 판정(순수 부분 포함 · v2.950 · 설계 §12.2-6). | ✅ | ✅ | ✅ | sanswitch/storagePerfNotifyStore.js |
| `san-storage-report-state.json` | 설정 | 월간 SAN 스토리지 성능 점검 보고서 **발송 러너**(v2.950 · 설계 §12.2-8). 보고서 자체는 storagePerfReport.js(순수). | ✅ | ✅ | ✅ | sanswitch/storagePerfReportMail.js |
| `san-storage-report.json` | 설정 | 월간 SAN 스토리지 성능 점검 보고서 **발송 러너**(v2.950 · 설계 §12.2-8). 보고서 자체는 storagePerfReport.js(순수). | ✅ | ✅ | ✅ | sanswitch/storagePerfReportMail.js |
| `sanswitch-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | sanswitch/activityLog.js |
| `sanswitch-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | sanswitch/poller.js |
| `sanswitch-devices.json` | 설정 | SAN 스위치 등록부(v2.410). | ✅ | ✅ | ✅ | sanswitch/registry.js |
| `sanswitch-err-baseline.json` | 설정 | 포트 에러 카운터 **월 기준선**(v2.519). | ✅ | ✅ | ✅ | sanswitch/errBaseline.js |
| `sanswitch-latest.json` | 설정 | 이 노드가 수집한 최신 스냅샷 보관(v2.410, storage/store.js 와 동일 철학). | ✅ |  | ✅ | sanswitch/store.js |
| `sanswitch-perf-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | sanswitch/perfActivityLog.js |
| `sanswitch-perf-push.json` | 설정 | 엣지 → 중앙 포트 사용량(portperfshow) 시계열 중계(v2.423, 사용자 요구 '연결은 됐는데 데이터 | ✅ |  | ✅ | sanswitch/perfPush.js |
| `sanswitch-perf-settings.json` | 설정 | 포트 사용량(portperfshow) 수집 설정(v2.411, 사용자 요구 | ✅ | ✅ | ✅ | sanswitch/perfSettings.js |
| `sanswitch-perf.db` | DB | SAN 스위치 포트 처리량(누적 카운터 델타) |  |  | ✅ | sanswitch/perfDb.js |
| `scan-journal.json` | 설정 | 실행 중 스캔 기록 + 재시작 뒤 자동 재개(상태, v2.737) | ✅ | ✅ | ✅ | util/scanJournal.js |
| `secfeed-settings.json` | 설정 | 보안 자료 꾸러미 받기 설정(v3.79). | ✅ | ✅ | ✅ | secfeed/settings.js |
| `secfeed-state.json` | 설정 | 보안 자료 꾸러미의 **보관(디스크)과 상태 파일**(v3.79 — 점검 A3 구조 제안 반영). | ✅ | ✅ | ✅ | secfeed/store.js |
| `secrets-key` | 디렉터리 | 자격증명 봉인 키(암호화 모드) | ✅ | ✅ | ✅ | security/secretVault.js |
| `secrets-keycheck` | 디렉터리 | 포탈이 쓰는 키 확인 값(포탈 키로 봉인한 상수 — 보안 잔여 11-27 M3) | ✅ | ✅ | ✅ | security/secretVault.js |
| `secrets-policy.json` | 설정 | 설정 파일 자격증명(비밀번호·SSH 키·토큰)의 저장 방식(평문/암호화) 중앙 모듈(v2.296). | ✅ | ✅ | ✅ | security/secretVault.js |
| `secrets-policy.trusted.json` | 설정 | 자격증명 저장 방식 정책의 신뢰 사본(S-07) | ✅ | ✅ | ✅ | security/secretVault.js |
| `security-session.json` | 설정 | 세션 보안 설정 — 유휴 자동 로그아웃(분) 등. CONFIG_DIR/security-session.json. | ✅ | ✅ | ✅ | security/securitySettings.js |
| `security-session.trusted.json` | 설정 | 세션 보안 설정의 신뢰 사본(98회차 — S-07 과 같은 모양) | ✅ | ✅ | ✅ | security/securitySettings.js |
| `server-info.json` | 설정 | 서버 정보 **마지막 읽은 값** 보관(서버당 한 줄 · CONFIG_DIR/server-info.json · 비밀 없음). | ✅ | ✅ | ✅ | serverinfo/store.js |
| `service-map-pins.json` | 설정 | 서비스 인벤토리 저장소(v2.887, docs/design/service-map/README.md 시안 A 3차 + 4차 검토). | ✅ | ✅ |  | servicemap/store.js |
| `service-map.json` | 설정 | 서비스 인벤토리 저장소(v2.887, docs/design/service-map/README.md 시안 A 3차 + 4차 검토). | ✅ | ✅ |  | servicemap/store.js |
| `session-state.json` | 설정 | 세션 폐기·유휴 상태(로그아웃·폐기 기록, 검토 S-05·S-06) | ✅ | ✅ | ✅ | auth/sessionState.js |
| `settings-owners.txt` | 텍스트 | 설정 소유자 목록(백업·비밀 CSV 등 최상위 권한) | ✅ | ✅ | ✅ | security/securitySettings.js |
| `snap-history.db` | DB | VM 별 스냅샷 이력 DB(v3.26.0 — 사용자 ‘VM 별 스냅샷 이력 DB 추가’ · 설계 docs/design/snapshots §5). |  |  | ✅ | snaphist/db.js |
| `ssh` | 디렉터리 | 아이실론 디렉터리 사용량 SSH 키 디렉터리(ssh/isidu_key — 0700/0600, v2.736) |  |  | ✅ | util/sshKeyStore.js |
| `ssh-access-installed.json` | 설정 | 서버에서 읽은 `~/.ssh/authorized_keys` 의 **공개키 지문**(v3.9.0 · 설계 docs/design/ssh-access §9). | ✅ | ✅ | ✅ | sshaccess/installed.js |
| `ssh-access-state.json` | 설정 | SSH 공용 접속의 **상태 파일**(v3.9.0 · 설계 docs/design/ssh-access §8 · §9) — 접속 판정에 쓰는 것만 둔다. | ✅ | ✅ | ✅ | sshaccess/state.js |
| `ssh-key-usage.json` | 설정 | **키 사용 기록**(v3.9.0 · 설계 docs/design/ssh-access §8 ‘사용 기록’). | ✅ | ✅ | ✅ | sshaccess/usage.js |
| `ssh-keys-inbox` | 디렉터리 | **키 폴더(받는 곳)**: 사람이 서버에서 직접 넣은 개인키 파일을 찾아 ‘승인 대기’ 로 보여 주고, 승인하면 봉인 저장소로 옮긴다 |  |  |  | sshaccess/inbox.js |
| `ssh-keys.json` | 설정 | SSH 키 저장소 + 법인 공통 계정(7b단계 · 설계 PROFILES §18 'SSH 키 저장소' · §19 자격증명). | ✅ | ✅ | ✅ | bmusage/onboard/keyStore.js |
| `storage-activity.json` | 설정 | 수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js | ✅ |  | ✅ | storage/activityLog.js |
| `storage-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | storage/authGuard.js |
| `storage-collect-mail-state.json` | 설정 | 스토리지 **수집 실패가 이어질 때** 메일(v3.90.0 — 사용자 결정 2026-12-15 '수집 실패가 이어질 때 메일도 추가'). | ✅ | ✅ | ✅ | storage/collectMail.js |
| `storage-collect-mail.json` | 설정 | 스토리지 **수집 실패가 이어질 때** 메일(v3.90.0 — 사용자 결정 2026-12-15 '수집 실패가 이어질 때 메일도 추가'). | ✅ | ✅ | ✅ | storage/collectMail.js |
| `storage-devices.json` | 설정 | 스토리지 장비 등록부(v2.302). | ✅ | ✅ | ✅ | storage/registry.js |
| `storage-growth-settings.json` | 설정 | 스토리지 사용량 보존 설정(v2.531). | ✅ | ✅ | ✅ | storage/growthSettings.js |
| `storage-history.db` | DB | 스토리지 장비(8종) 용량 이력 |  |  | ✅ | storage/db.js |
| `storage-inspect-ring.json` | 설정 | PowerScale 주간 점검 **실행기**(v2.965 · 설계 README §4). | ✅ | ✅ | ✅ | storage/inspect/runner.js |
| `storage-inspect-runs.json` | 설정 | 점검 실행 **이력**(v2.965) — `storage-inspect-runs.json`(상태 파일 · 백업 변경 감시 대상 아님). | ✅ | ✅ | ✅ | storage/inspect/store.js |
| `storage-inspect-state.json` | 설정 | PowerScale 점검 **설정 · 주간 회차 · 보고서 메일**(v2.965 · 중앙만 — 엣지는 회차를 돌리지 않는다). | ✅ | ✅ | ✅ | storage/inspect/schedule.js |
| `storage-inspect.json` | 설정 | PowerScale 점검 **설정 · 주간 회차 · 보고서 메일**(v2.965 · 중앙만 — 엣지는 회차를 돌리지 않는다). | ✅ | ✅ | ✅ | storage/inspect/schedule.js |
| `storage-intervals.json` | 설정 | 스토리지 수집 주기(중앙에서 엣지 설정, v2.409). | ✅ | ✅ | ✅ | storage/intervals.js |
| `storage-latest.json` | 설정 | 이 노드가 수집한 최신 스냅샷 보관(v2.302). | ✅ | ✅ | ✅ | storage/store.js |
| `storage-nodeload-ring.json` | 설정 | 아이실론 노드 부하 **표본** 폴러(v2.932, 2차 ⑨ · 설계 `docs/design/isilon-node-clients/README.md` §4). | ✅ | ✅ | ✅ | storage/nodeLoadPoller.js |
| `storage-perf-check.json` | 설정 | SAN 스토리지 성능 점검의 임계값 설정(v2.948). | ✅ | ✅ |  | sanswitch/storageCheckSettings.js |
| `storage-usage-mail-state.json` | 설정 | 스토리지 사용량 예약 메일 회차·기록(상태, v2.789) | ✅ | ✅ | ✅ | storage/usageMail.js |
| `storage-usage-mail.json` | 설정 | 스토리지 사용량 예약 메일 설정(v2.789 — 켜기·요일·시각·받는 사람·표 단위. 비밀 없음, 주소는 담는다) | ✅ | ✅ | ✅ | storage/usageMail.js |
| `svc-status-settings.json` | 설정 | 포탈 서비스 상태 모니터링 설정(v3.54 — 측정 켜짐 · 주기 · 시한 · 끊김/지연 기준 · 보관 · 종류 · 알림 · 측정 제외) | ✅ | ✅ | ✅ | svcstatus/settings.js |
| `svc-status.db` | DB | 포탈 서비스 상태 모니터링 측정 저장소(v3.54). 파일: `svc-status.db`(dbDir 또는 configDir). |  |  | ✅ | svcstatus/db.js |
| `svc-tree.json` | 설정 | 서비스 트리에서 사람이 고친 것의 저장소(CONFIG_DIR/svc-tree.json 하나 · 비밀 없음). 설계: docs/design/svc-inventory-vcenter-tree/README | ✅ | ✅ |  | svctree/store.js |
| `svcmon-alert.json` | 설정 | Monitoring **점검 실패 알림 설정**(v2.915) — `CONFIG_DIR/svcmon-alert.json`. | ✅ | ✅ |  | svcmon/alertSettings.js |
| `svcmon-batches.json` | 설정 | 성능점검 대량 등록/가져오기 **이력 원장**(+ 롤백) — `CONFIG_DIR/svcmon-batches.json`. | ✅ | ✅ |  | svcmon/batches.js |
| `svcmon-log.json` | 설정 | 성능점검 로그 설정 — CSV 적재/분할/보관 정책. `CONFIG_DIR/svcmon-log.json`. | ✅ | ✅ |  | svcmon/logsettings.js |
| `svcmon-settings-sync.json` | 설정 | **설정 연동**(v2.915): 포탈 설정에 등록된 시스템을 골라 Monitoring(성능점검) 대상으로 등록하고, | ✅ | ✅ | ✅ | svcmon/settingsSync.js |
| `svcmon-templates.json` | 설정 | 성능점검 '점검 템플릿' — 서비스 유형별 점검 묶음을 저장하고 대상에 적용한다. | ✅ | ✅ |  | svcmon/templates.js |
| `svcmon-trial.json` | 설정 | **시험 점검 후 사용**(v2.960 쉬운 등록 A · 설계 docs/design/monitoring-autoreg/README.md §11.2). | ✅ | ✅ |  | svcmon/trial.js |
| `svcmon.json` | 설정 | 성능점검 대상/폴더 저장소 — `CONFIG_DIR/svcmon.json` 전용 파일(포탈 코어와 분리). | ✅ | ✅ |  | svcmon/store.js |
| `tag-policy.json` | 설정 | 태그 점검 정책(`tag-policy.json`, v2.703 — A15). 사람이 정하는 **설정** 파일이다(비밀 없음). | ✅ | ✅ | ✅ | tags/policy.js |
| `tls-ca-bundle.pem` | 기타 | 장비 TLS 사설 CA 번들(PEM — 관리자가 직접 둔다, 검토 S-02) |  |  |  | (외부/설치 스크립트) |
| `tool-categories.json` | 설정 | 특수 기능 카테고리 설정 (`tool-categories.json`, v2.455). | ✅ | ✅ | ✅ | toolcats/settings.js |
| `tool-usage.json` | 설정 | 특수 기능 사용 빈도 집계 — "사람들이 자주 쓰는 메뉴"를 자동 추천하기 위한 카운터. | ✅ |  |  | tool-usage.js |
| `ui.json` | 설정 | Shared UI settings persisted server-side (CONFIG_DIR/ui.json) so layout | ✅ | ✅ | ✅ | ui-settings.js |
| `upgrade-kept-bundles.json` | 설정 | 중앙이 패키지 폴더에 보관한 업그레이드 번들 기록(상태, v2.859) | ✅ | ✅ | ✅ | upgrade/fleetBundle.js |
| `upgrade-signature-log.json` | 설정 | 업그레이드 번들 서명 검증 기록(최근 10건, 상태, v2.736.1) | ✅ | ✅ | ✅ | upgrade/signature.js |
| `upgrade-signature-override.json` | 설정 | 업그레이드 서명 확인을 **시한부로** 끄는 화면 설정(v2.810, 사용자 요청 '서명 검증 활성화/비활성화'). | ✅ | ✅ |  | upgrade/signatureOverride.js |
| `upgrade-status.json` | 설정 | 업그레이드 확인·적용·자동 확인·엣지 동기화 기록(상태, v2.736.2 · v2.865 lastEdgeSync) | ✅ | ✅ | ✅ | upgrade/statusStore.js |
| `upgrade.json` | 설정 | Runtime-editable auto-upgrade settings. Env vars provide the defaults; values | ✅ | ✅ | ✅ | upgrade/settings.js |
| `usage-settings.json` | 설정 | 기능 사용 추적 설정(v2.913). 파일 `usage-settings.json`(CONFIG_DIR, 비밀 없음). | ✅ | ✅ |  | usage/settings.js |
| `usage.db` | DB | 기능 사용 일 집계 DB(v2.913). 파일: `<dbDir>/usage.db`. |  |  | ✅ | usage/db.js |
| `user-menus.json` | 설정 | 계정별 좌측 메뉴(내 메뉴)와 슈퍼 관리자 배포 메뉴 저장소(v2.726, `user-menus.json`). | ✅ | ✅ | ✅ | usermenu/store.js |
| `users.json` | 설정 | 포탈 계정(역할·비밀번호 해시·OTP 시드 — 자격증명 저장 방식이 암호화면 OTP 시드는 봉인, 키는 secrets-key/SECRETS_KEY 로 번들 밖 · 보안 잔여 11-27 M3) | ✅ | ✅ | ✅ | auth/auth.js |
| `vcenter-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | vcenter/restClient.js |
| `vcenter-logs-cursor.json` | 설정 | vCenter 이벤트 수집 커서(상태, v2.765 — 읽은 마지막 시각·온전한 시각·연속 상한 수) | ✅ | ✅ | ✅ | logs/poller.js |
| `vcenter-logs.db` | DB | vCenter 이벤트/태스크 로그 수집 캐시 | ✅ |  | ✅ | logs/db.js |
| `vcenter-logs.json` | 설정 | vCenter 로그 보관 설정 — CONFIG_DIR/vcenter-logs.json. 보관 기간(retentionDays)을 여기서 지정. | ✅ | ✅ | ✅ | logs/settings.js |
| `vcenter-order.json` | 설정 | vCenter display order — a user-defined ordering applied to every "vCenter | ✅ |  | ✅ | vcenter/order.js |
| `vcenters.json` | 설정 | vCenter 등록(주소·계정·수집 옵션) | ✅ |  | ✅ | ipam/scanDatacenterSource.js, localCollector/assign.js 외 2 |
| `veeam-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | veeam/poller.js |
| `veeam-backup-run.json` | 설정 | 백업 실행 설정(v2.818, `veeam-backup-run.json` — 비밀 없음). | ✅ | ✅ | ✅ | veeam/run/settings.js |
| `veeam-backup-runs.json` | 설정 | 백업 요청(실행) 기록과 Veeam 세션 추적(v2.818). | ✅ | ✅ | ✅ | veeam/run/runs.js |
| `veeam-em-auth-stops.json` | 설정 | 인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js | ✅ |  | ✅ | veeam/em/poller.js |
| `veeam-em-latest.json` | 설정 | Enterprise Manager 별 마지막 결과(v2.788). veeam/store.js 와 같은 모양: |  |  |  | veeam/em/store.js |
| `veeam-em-map.json` | 설정 | EM 백업 서버 매핑(v2.788.1 — 사용자 요청 'EM 에 연결된 백업 서버 매핑하는 기능'). | ✅ | ✅ | ✅ | veeam/em/mapping.js |
| `veeam-em-vms.json` | 설정 | Enterprise Manager 가 알려 준 VM 별 최신 백업 기록(v2.795 — 'EM 에서 등록되면 vCenter 화면에도 VM 단위로'). | ✅ | ✅ | ✅ | veeam/em/vmStore.js |
| `veeam-em.json` | 설정 | Veeam Backup Enterprise Manager(EM) 등록부(v2.788, 사용자 요청 '설정 › Veeam 백업 서버 › Enterprise Manager'). | ✅ | ✅ | ✅ | veeam/em/registry.js |
| `veeam-history.db` | DB | Veeam 일 단위 이력 DB(v2.788 · veeam-history.db). |  |  | ✅ | config.js, veeam/historyDb.js |
| `veeam-latest.json` | 설정 | Veeam 서버별 마지막 결과(v2.751). 중앙 직접 수집과 엣지 push 가 같은 표에 들어간다. |  |  |  | veeam/store.js |
| `veeam-license-alert-state.json` | 설정 | Veeam 라이선스 감시(v2.788, 사용자 채택 '라이선스 만료 알림·추이'). **중앙 전용** · 1시간마다. | ✅ |  | ✅ | veeam/licenseWatch.js |
| `veeam-portal-vms.json` | 설정 | **포탈로 백업한 VM 목록**(v2.819). vCenter 폴더 트리 배지와 '포탈 백업 VM' 표가 읽는다. | ✅ | ✅ | ✅ | veeam/run/portalVms.js |
| `veeam-servers.json` | 설정 | Veeam Backup & Replication 서버 등록부(v2.751). | ✅ | ✅ | ✅ | veeam/registry.js |
| `veeam-snap.db` | DB |  |  |  |  | config.js |
| `veeam-vc-accounts.json` | 설정 | vCenter 이벤트로 본 Veeam 백업 흔적(v2.754). Veeam 연동·VM 메모 없이 쓴다(사용자 지시). | ✅ | ✅ |  | veeam/snapEvents.js |
| `vm-backup-mail-state.json` | 설정 | VM 백업 실패 메일(v2.794, 메일 종류 'vm-backup'). | ✅ | ✅ | ✅ | vmclone/notify.js |
| `vm-clone-corp.json` | 설정 | 법인(실행 노드)별 '백업에 쓸 NFS 마운트' 지정(v2.794). | ✅ | ✅ | ✅ | vmclone/corpMounts.js |
| `vm-clone-nfsds.json` | 설정 | 법인 백업 저장소: ESXi NFS 데이터스토어 정의(v2.793, 중앙 전용). | ✅ | ✅ | ✅ | vmclone/nfsDs.js |
| `vm-clone.json` | 설정 | VM 복제(백업식) 잡 저장소(v2.299). | ✅ | ✅ | ✅ | vmclone/store.js |
| `vm-dns-policy.json` | 설정 | VM DNS 승인 정책(`vm-dns-policy.json`, v2.696). 사람이 손으로 정하는 **설정** 파일이다(상태 파일 아님 — | ✅ | ✅ | ✅ | vmdns/policy.js |
| `vm-dns.db` | DB | VM DNS 서버 설정 **변경 이력** 전용 DB(`vm-dns.db`, v2.696). |  |  | ✅ | vmdns/db.js |
| `vm-hygiene-state.json` | 설정 | 스냅샷 정책 위반 하루 한 번 알림(A20, v2.698). 기본 꺼짐(설정 notify.enabled). | ✅ | ✅ |  | vmhygiene/notifier.js |
| `vm-hygiene.json` | 설정 | VM 구성 점검·스냅샷 정책 설정(`vm-hygiene.json`, v2.698). 사람이 정하는 **설정** 파일이다 | ✅ | ✅ |  | vmhygiene/settings.js |
| `vm-list-prefs.json` | 설정 | VM 목록 내보내기 '내 저장값'(계정별, v2.798 — 사용자 결정 '계정에 저장'). | ✅ | ✅ | ✅ | veeam/vmListPrefs.js |
| `vm-nature-manual.json` | 설정 | VM 성격 수동 지정(v3.80 — 관리자가 정한 어플라이언스 · 일반 VM. VM 마다 성격 · 제품 이름 · 사유 · 지정한 사람 · 지정한 날 · 다시 확인한 날 · 그때의 OS 와 자동 판정. 비밀 없음) | ✅ | ✅ | ✅ | inventory/natureManual.js |
| `vm-snapshot-holds.json` | 설정 | 스냅샷 보류(v3.28 — 관리자가 정한 기한 있는 예외. 사유 · 기한 · 지정한 사람. 비밀 없음) | ✅ | ✅ | ✅ | vmhygiene/holds.js |
| `vm-track.db` | DB | VM 수량·데이터스토어 사용량 추이(변경분만 저장) |  |  | ✅ | vmtrack/db.js |
| `vmperf` | 디렉터리 | 디렉터리 — vCenter별 VM 성능 DB(+ _index.json 역산 매핑) | ✅ | ✅ | ✅ | metrics/vmperfDb.js |
| `vmperf.json` | 설정 | 낭비 리소스(VM 성능) 트래킹 설정 — 보존기간 + 대상 vCenter 선택(v2.376). | ✅ | ✅ | ✅ | metrics/vmperfSettings.js |
| `vmseries` | 디렉터리 | 실시간 스파이크 저장소. **vCenter 마다 독립 파일**(v2.510, 사용자 요구 | ✅ | ✅ | ✅ | vmseries/db.js |
| `vmseries.json` | 설정 | 실시간 스파이크 수집 설정(v2.510). env 기본값 + CONFIG_DIR/vmseries.json 오버레이. | ✅ | ✅ | ✅ | vmseries/settings.js |
| `vmware-portal-release` | 디렉터리 | RedHat 계열의 /etc/redhat-release 처럼, CONFIG_DIR에 현재 포탈 버전을 한 줄로 명시하는 |  |  |  | util/releaseFile.js |
| `wiki-templates.json` | 설정 | 위키 관리자 템플릿(v2.889 — 이름 · 꼬리표 · 본문, 30개. 비밀 없음) | ✅ | ✅ | ✅ | wiki/templates.js |
| `wiki-user.json` | 설정 | 위키 사용자별 즐겨찾기(50) · 최근 본 문서(20) · 문서 조회 수(최근 31일 — 사람 · 날 · 문서마다 1회)(v2.888 — 사용자 데이터. 비밀 없음) |  | ✅ |  | wiki/userState.js |
| `wiki.json` | 설정 | 위키 스페이스 설정(대문 글 · 공지 · 바로 가기 · 읽기 전용) · 문서 · 판 · 댓글 · 지켜보는 사람(v2.881 — 로그인 사용자가 쓰는 사용자 데이터. 비밀 없음) |  | ✅ |  | wiki/store.js |
| `xfer-speed-schedule-state.json` | 설정 | 법인 간 전송 속도 예약 실행 처리 기록(상태, v2.735) | ✅ | ✅ | ✅ | xferspeed/poller.js |
| `xfer-speed-settings.json` | 설정 | 법인 간 전송 속도 측정 설정(v2.735 — 자동 측정 켬·간격 실행·예약 실행·제외 엣지) | ✅ | ✅ | ✅ | xferspeed/settings.js |
| `xfer-speed.db` | DB | 법인 간 전송 속도 기록 DB(v2.735). 파일: `<dbDir>/xfer-speed.db` |  |  | ✅ | xferspeed/db.js |

## 주의가 필요한 파일

- **`periodic-demo.db`** — 실제 원장(periodic.db)과 파일째 가른다. 데모 모드가 아닌 데이터 소스로 바꾸면 데모 시드 정리가 모든 줄을 지운다. 처음 쓸 때 생긴다(읽기 · 정리는 만들지 않는다).
- **`portal.env`** — ⚠ 지우면 인증 비밀·중앙 토큰이 사라져 로그인·수집이 전부 끊긴다. 포탈 백업에 들어가지만 키 · 토큰 값(SECRETS_KEY · AUTH_SECRET · *_TOKEN 등)은 가려서 싣고 복원 때 지금 호스트의 값을 이어 쓴다 — 그 값은 백업과 따로 보관. 자세한 키는 docs/ENV.md
- **`auth-secret`** — ⚠ 바뀌면 전 사용자 세션 무효(재로그인). 유출 시 임의 계정 토큰 위조 가능 — 0600 유지. 포탈 백업에 들어가지 않는다(확장자 없음) — 없으면 새로 만들고 모두 다시 로그인할 뿐이다
- **`users.json`** — ⚠ 지우면 관리자 계정이 사라진다. 기동 시 초기 관리자만 재생성. 암호화 설치의 OTP 시드는 이 호스트의 키로만 열린다 — 키 없이 다른 호스트로 복원하면 OTP 재등록이 필요하다(복원 예약 경고가 알린다)
- **`secrets-keycheck`** — 비밀이 아니다. 콘솔 OTP 도구(vmware-portal-otp · vmware-portal-users)가 자기 키가 포탈과 같은지 이 값으로 확인한다(같을 때만 새 OTP 시드를 봉인). 확장자가 없어 백업에 들어가지 않는다. 지우면 포탈이 다음 기동 때 다시 쓴다 — 그 전까지 콘솔 도구의 새 OTP 등록은 거절된다
- **`ssh-keys.json`** — ⚠ 개인키 · passphrase · 공통 계정 비밀번호는 봉인돼 있어도 포탈 백업에는 싣지 않는다(지문 · 공개키 · 이름만 — bmusage/onboard/keyBundle.js). 복원은 지금 파일의 같은 키 · 계정 값을 이어 붙이므로 다른 호스트로 복원하면 봉인 키를 함께 옮겨도 그 키는 빠지고 계정은 비밀번호 없이 남는다 — 설정 › 보안 › 서버 접속(SSH · Windows)에서 다시 등록(위 🔐)
- **`secrets-key`** — ⚠ 포탈 백업에 들어가지 않는다(확장자 없음 — portal.env 의 SECRETS_KEY 값도 가려진다). 백업과 따로 보관할 것. 지우거나 키 없이 다른 호스트로 복원하면 봉인된 장비 비밀번호(다시 입력)와 OTP 시드(sudo vmware-portal-otp 로 다시 등록)를 열 수 없다 — 복구는 SECRETS_KEY_LOST=true 를 넣고 한 번 재시작(위 🔑)
- **`secrets-policy.trusted.json`** — 정책 파일이 손상·유실되면 이 사본으로 복구한다. 둘 다 없는데 암호화 흔적이 있으면 새 비밀 저장을 막는다(평문 저장 금지) — 지우지 말 것
- **`security-session.trusted.json`** — 정상으로 읽거나 저장할 때 본 파일과 같게 맞춘다. 본 파일이 손상·읽기 오류·유실이면 직전 값 → 이 사본 순으로 쓰고, 둘 다 없는 손상·읽기 오류는 엄격 값(전 계정 OTP 전용 · 단일 세션 · 총 상한 8시간)으로 돈다. 백업 복원 대상이 아니다. 기본값으로 되돌리려면 두 파일을 함께 지운다
- **`peer-trust.json`** — 종류(ssh/tls)·호스트·포트마다 승인·관찰·거부 지문과 정책(enforce/observe)을 담는다. 손상이면 보존 후 두 종류 모두 enforce 로 닫는다 — 지우면 승인 기록이 사라져 새 설치처럼 엄격 모드로 시작한다(장비마다 다시 승인)
- **`tls-ca-bundle.pem`** — 비밀이 아니다. 백업 확장자 화이트리스트 밖이라 백업에 들어가지 않는다 — 복원 뒤 다시 둘 것. 개인키를 넣지 말 것(인증서가 아닌 블록은 세어 경고한다)
- **`release-signing-keys.conf`** — 비밀 없음(공개키). 웹 경로로 쓸 수 없는 확장자다. 회수(revoked)는 저장소 키 파일보다 이긴다. 0600/0640 권장
- **`storage-usage-mail.json`** — 손상이면 보존하고 저장(409)·정기 발송을 멈춘다(손상본 위에 기본값을 덮어 받는 사람이 사라지지 않게). 지우면 예약 메일이 꺼진 기본값으로 돌아간다
- **`storage-usage-mail-state.json`** — 상태 파일(백업 감시 제외). 처리한 회차·마지막 발송·최근 기록 20건(받는 사람 수만 — 주소는 적지 않는다). 중앙만 쓴다. 지우면 지금 이전의 가장 최근 회차가 30분 안이면 한 번 더 보낼 수 있다
- **`isidu-mail-state.json`** — 상태 파일(백업 감시 제외). 대상마다 마지막으로 다룬 조사·마지막 실패 알림 시각·마지막 발송 결과(받는 사람 수 — 주소는 적지 않는다)를 남긴다. 중앙만 쓴다(엣지는 메일을 보내지 않는다). 지우면 같은 결과가 다시 들어올 때(엣지 재전송) 한 번 더 보낼 수 있고 실패 알림 6시간 묶음이 처음부터 다시 센다
- **`scan-journal.json`** — 상태 파일(백업 감시 제외). 아이실론 du·iDRAC 대역·IP 스캔이 시작할 때 적고 끝나면 지운다 — 업그레이드·재시작으로 남은 항목은 다음 기동 2분 뒤(SCAN_RESUME_DELAY_MS) 자동으로 다시 시작한다(사슬마다 최대 2번). 비밀은 적지 않는다(대상 id·대역 id·원격 작업 id). 지우면 끊긴 스캔이 다음 주기까지 다시 돌지 않을 뿐 다른 영향은 없다
- **`upgrade-status.json`** — 상태 파일(백업 감시 제외). 서버 프로세스만 쓴다. 자동 업그레이드로 재시작한 뒤에도 업그레이드 화면이 '언제 무엇을 했는지' 를 보이기 위한 것 — 지우면 그 표시가 다음 확인까지 비고, 업그레이드 동작에는 영향이 없다
- **`upgrade-kept-bundles.json`** — 상태 파일(백업 감시 제외). 중앙이 자기 업그레이드를 적용한 번들(+서명 manifest)을 패키지 폴더(packages)에 복사해 두고 그 이름을 적는다 — 엣지 자동 업그레이드(뒤처진 엣지에 다시 push)와 /dl(엣지 자체 확인)이 그 번들을 쓴다. 여기 적힌 파일만 UPGRADE_KEEP_BUNDLES(기본 3)개를 넘으면 오래된 것부터 지운다(관리자가 내려받은 패키지는 건드리지 않는다). 지우면 정리 대상에서 빠질 뿐 동작에는 영향이 없다
- **`bm-assets.json`** — 전체 범위 관리자가 CSV 로 올린다(특수 기능 › Bare Metal Server › 자산 원장). 지우면 모든 서버의 보증이 ‘모름’ 이 된다 — 같은 CSV 를 다시 올리면 복구된다. 손상이면 보존하고 쓰기(409)를 막는다
- **`bm-fw-baseline.json`** — 지우면 지정 기준이 사라지고 같은 법인 · 같은 모델의 다수 버전으로만 대조한다. 손상이면 보존하고 쓰기(409)를 막으며 다수 버전으로만 대조했다고 화면에 밝힌다
- **`bm-power.json`** — 지우면 꺼짐(전원 · LED 단추가 막힌다). 손상이면 꺼짐으로 읽고 쓰기를 막는다(서비스 점검). 바꾸기는 전체 범위 관리자 + 본인 OTP. 복원은 지금 것을 유지한다(백업이 OTP 없이 다시 켜지 않게).
- **`bm-events.json`** — 지우면 꺼짐(장비가 보내는 이벤트를 404 로 거절 — 장비의 구독은 남는다). 비밀이 새면 ‘다시 점검하라’ 신호만 보낼 수 있다(장애를 지어내지 못한다) — 설정에서 비밀을 새로 만들고 다시 구독한다. 복원은 지금 것을 유지한다.
- **`partfault-escalation.json`** — 지우면 꺼짐(단계 알림이 멈춘다 — 지금 알림은 그대로). 손상이면 쓰기를 막는다(서비스 점검).
- **`partfault-escalation-state.json`** — 지우면 열린 장애의 단계를 처음부터 다시 센다(보낸 단계를 다시 보낼 수 있다). 복원 때는 지금 것을 유지한다.
- **`bm-cases.json`** — 지우면 케이스 기록이 사라진다(제조사 쪽 케이스는 그대로). 손상이면 쓰기를 막는다(서비스 점검).
- **`bm-advisories.json`** — 지우면 권고 대조를 하지 않는다(‘대조하지 않았음’ 으로 보인다). 손상이면 쓰기를 막는다.
- **`bareos-rehearsal.json`** — 기본은 꺼짐(검증은 VM 을 만들고 데이터스토어를 쓴다 — 전체 범위 관리자 + 본인 OTP 로 켠다). 손상이면 보존하고 검증 · 저장을 멈춘다. 지우면 꺼진 기본값
- **`bareos-rehearsal-state.json`** — 상태 파일(백업 감시 제외). 회차는 보내기 전에 적는다(같은 날 다시 돌지 않게). 지우면 오늘 차례가 지난 법인이 한 번 더 돌 수 있고 돌아가며 고르는 순서가 처음부터 다시 시작한다
- **`bareos-digest.json`** — 기본은 켬 08:30(사용자 결정). 손상이면 보존하고 발송 · 저장을 멈춘다. 지우면 기본값
- **`bareos-digest-state.json`** — 상태 파일(백업 감시 제외). 지우면 오늘 정한 시각이 지났을 때 한 번 더 보낼 수 있다
- **`upgrade-signature-log.json`** — 상태 파일(백업 감시 제외). 서버 프로세스만 쓴다(오프라인 확인 도구는 쓰지 않는다). 업그레이드 재시작 뒤에도 '마지막 검증' 을 보이기 위한 것 — 지우면 그 표시가 다음 검증까지 비고, 설치 판정에는 영향이 없다
- **`session-state.json`** — 상태 파일(백업 감시 제외). 지우면 로그아웃·폐기한 토큰이 만료 전까지 다시 유효해질 수 있다
- **`credentials.json`** — 봉인 저장. API 응답에 값이 실리지 않는다
- **`isidu-settings.json`** — 손상이면 보존하고 엣지 설정 pull 에 503 으로 답한다(엣지 사본을 지우지 않는다). 서비스 점검에서 기본값으로 확정할 수 있다
- **`isidu-edge-targets.json`** — 상태 파일(백업 감시 제외). 지우면 다음 설정 pull(5분)까지 그 엣지의 조사가 멈춘다
- **`isidu-push.json`** — 지우면 처음부터 다시 보낸다 — 중앙이 같은 대상·시각을 한 번만 넣으므로 중복되지 않는다
- **`ssh`** — ⚠ 비밀(개인키). 백업에 들어가지 않는다(확장자 화이트리스트 밖). 지우면 다음 조사 때 새 키가 생기고 아이실론 authorized_keys 에 공개키를 다시 넣어야 한다
- **`svc-status-settings.json`** — 중앙 전용(엣지는 중앙이 계산한 자기 몫만 받는다). 손상이면 보존하고, 이 프로세스가 한 번 읽은 값(제외 · 알림)으로 계속 돈다
- **`xfer-speed-settings.json`** — 중앙 전용(엣지로 배포하지 않는다). 손상이면 보존하고 기본값(꺼짐)으로 읽는다
- **`xfer-speed-schedule-state.json`** — 상태 파일(백업 감시 제외). 지우면 지난 예약 시각을 다시 판정한다 — 유예(30분) 안의 시각은 한 번 더 실행될 수 있다
- **`bmusage-distribute.json`** — 배포 원본은 bmusage-settings.json 이다. 손상이면 배포 꺼짐으로 시작한다
- **`ipscan-agent-state.json`** — 상태 파일(백업 감시 제외). 지우면 다음 기동의 첫 확인이 주기와 무관하게 한 번 다시 스캔한다
- **`bmusage-central.json`** — 중앙이 배포를 끄거나 이 엣지를 제외하면 지워지고 엣지 로컬 설정으로 돌아간다
- **`vm-nature-manual.json`** — **다시 모을 수 없는 사용자 데이터**(백업 대상)다. 지우면 모든 지정이 사라지고 자동 판정으로 돌아간다. 손상이면 옆에 `vm-nature-manual.json.corrupt.<ms>` 로 보존하고 지정 없이 시작하며 화면이 알린다 — 고쳐 원래 이름으로 되돌리면 지정이 돌아온다. 중앙에만 있다(엣지로 배포하지 않는다)
- **`vm-snapshot-holds.json`** — **다시 모을 수 없는 사용자 데이터**(백업 대상)다. 지우면 보류가 사라져 그 스냅샷이 다시 정책 위반으로 센다. 손상이면 보존하고 보류 없이 시작한다
- **`issues.json`** — 디바운스 비동기 원자 쓰기 + 손상 보존 + 합계 상한(ISSUES_MAX_BYTES, 기본 16MB). 변경 감시 지문에서는 빠지고(이슈마다 change 백업 금지) 백업 번들에는 들어간다. 지우면 모든 이슈가 사라지고 키 번호(ISS-n)가 1부터 다시 매겨진다
- **`issue-sprints.json`** — 손상이면 보존하고 빈 목록으로 읽는다(관리자 화면이 알린다). 이슈의 sprintId 는 이 파일의 id 를 가리킨다 — 지우면 이슈의 스프린트 표시가 id 로만 남는다. 끝난 스프린트는 회고로 남는다(200개 상한)
- **`issue-filters.json`** — 손상이면 보존하고 빈 목록으로 읽는다. 지우면 저장 필터만 사라진다(이슈는 그대로)
- **`wiki.json`** — 디바운스 비동기 원자 쓰기 + 손상 보존 + 합계 상한(WIKI_MAX_BYTES, 기본 8MB). 판은 문서마다 200개(본문은 최근 30판)까지. 변경 감시 지문에서는 빠지고(저장마다 change 백업 금지) 백업 번들에는 들어간다. 지우면 모든 문서가 사라지고 번호(W-n)가 1부터 다시 매겨진다
- **`wiki-user.json`** — 디바운스 비동기 원자 쓰기 + 손상 보존(빈 상태로 시작). 변경 감시 지문에서는 빠진다(문서를 열 때마다 바뀐다). 지우면 즐겨찾기 · 최근 본 · 많이 본 순위만 사라진다(문서는 그대로)
- **`attachments.json`** — 파일 본체는 CONFIG_DIR/attachments/<id>(서버가 만든 이름 · 0600). **포탈 백업에는 목록만 들어가고 본체는 들어가지 않는다**(사용자 결정) — 관리자가 이슈 › 설정 › 첨부 파일 › 전체 내려받기(tar.gz)로 따로 보관. 목록을 되살렸는데 본체가 없으면 화면이 ‘파일 없음’ 으로 밝힌다. 변경 감시 지문에서는 빠진다
- **`attach-settings.json`** — 손상이면 보존하고 기본 상한으로 읽는다(관리 화면이 알린다). 넘기게 되는 올리기는 409 attach-full
- **`wiki-templates.json`** — 내장 템플릿 뒤에 붙어 모든 스페이스의 새 문서 화면에 보인다. 손상이면 보존하고 빈 목록으로 읽는다
- **`issue-alert-auto.json`** — 기본 꺼짐. 알람이 지연 분 넘게 이어지면 이슈를 만들고 해소되면 댓글(설정에 따라 검토). 손상이면 보존하고 기본값(꺼짐)으로 읽는다
- **`issue-inbox.json`** — 상태 파일(백업 감시 제외). 사람마다 최근 100줄 · 30일 — 언급 · 할당 · 상태 · 기한 · SLA · 멈춤 · 위키 줄. 지우면 알림함이 비고 그 밖의 영향은 없다
- **`issue-templates.json`** — 내장 3개(장애 보고 · 작업 · 요청) 뒤에 붙어 새 이슈 화면의 템플릿 고르기에 보인다. 손상이면 보존하고 빈 목록으로 읽는다
- **`issue-autocreate.json`** — 손상이면 보존하고 기본값(꺼짐)으로 읽는다 — 이슈 › 설정 › 자동 등록 화면이 그 사실을 말한다. 지우면 자동 등록이 꺼진다(이미 만든 이슈는 그대로)
- **`issue-settings.json`** — 손상이면 보존하고 기본값(자동 할당·알림 꺼짐)으로 읽는다 — 이슈 › 설정 화면이 그 사실을 말한다. 지우면 자동 할당·알림이 꺼지고 메일 주소 표가 비어 이슈 메일이 나가지 않는다
- **`issue-filter-mail-state.json`** — 상태 파일(백업 감시 제외). 필터 · 받는 사람마다 마지막으로 주간 메일을 보낸 포탈 날짜(3주 지난 것은 지운다). 지우면 그 주 메일이 한 번 더 나갈 수 있다
- **`issue-notify-state.json`** — 상태 파일(백업 감시 제외). 이슈마다 마지막으로 기한 알림을 보낸 포탈 날짜. 지우면 그날 기한 알림이 한 번 더 나갈 수 있다
- **`settings-owners.txt`** — username 기준. 표시이름 승계 불가
- **`vcenters.json`** — ⚠ 지우면 수집 대상이 사라진다. v2.444 부터 예제 폴백 없음
- **`collectors.json`** — 중앙이 이 목록을 pull 한다
- **`agent-deploy-targets.json`** — 비밀 4종(centralToken·collectorToken 등) 포함 — 소유자만 CSV 내보내기
- **`central-inventory.json`** — 재시작 시 콜드스타트용. 지워도 다음 push 로 복구
- **`central-agent-tokens.json`** — ⚠ 지우면 개별 토큰을 쓰는 엣지의 push·pull 이 전부 403(공유 CENTRAL_TOKEN 만 쓰는 엣지는 영향 없음)
- **`audit.ndjson`** — 보안 자산 — 보존 정책에 따라 관리. AUDIT_MAX 로 상한
- **`alarm-mutes.json`** — v2.448 부터 원자적 쓰기 + 손상 보존
- **`permissions.json`** — v2.448 부터 서버가 도구 거부를 집행
- **`relay-topology.json`** — 노드 SSH 자격증명 포함 — host 변경 시 비밀 미이월
- **`db-location.json`** — 이 값이 가리키는 곳에 *.db 가 만들어진다
- **`vmperf`** — v2.448 부터 파일명에 해시 접미사(id 충돌 방지)
- **`packages`** — 에이전트 배포 설치본도 여기서 찾는다. 지워도 다시 내려받는다(폐쇄망은 PACKAGE_BASE_URL 로 LAN 미러 지정)
- **`initial-admin-password.txt`** — ⚠ 로그인 후 즉시 변경하고 이 파일을 삭제할 것
- **`host-temp.db`** — ⚠ 보통 가장 큰 파일(운영 실측 34.3GB). v2.451 부터 온도는 변화분만 저장한다(TEMP_RAW_RETENTION_DAYS·METRICS_DEADBAND_TEMP_C). 지우면 온도·GPU·용량예측 이력이 사라진다(현재값은 재수집)
- **`idrac-power.db`** — ⚠ 두 번째로 큰 파일(운영 실측 26.9GB). 지우면 전력 대시보드·FinOps(kWh·비용·CO2) 이력이 사라진다
- **`ping-monitor.db`** — 지워도 모니터는 계속 동작한다(이력만 사라짐)
- **`capacity.db`** — 지워도 현재 진단은 재수집된다(추이만 사라짐)
- **`vm-track.db`** — 슬롯 기반(하루 2회)이라 증가가 완만하다
- **`sanswitch-perf.db`** — 첫 수집·카운터 리셋은 값이 없다(null) — 0 으로 채우지 않는다
- **`rma-tests.db`** — 상태 변화 + 1시간 단위만 저장(diff-저장)
- **`os-inventory.json`** — 옆에 `os-inventory.json.floor`(v3.76.1 — 이 파일을 쓴 포탈이 아는 가장 늦은 쓰기 순서 표지 한 줄 · 비밀 없음 · 0600)를 함께 둔다. 지우면 바닥 근거가 JSON 첫 기록의 칸 · 파일 수정 시각만 남아, 시계가 앞서 있던 때 쓴 VM 을 지운 뒤 DB 없이 다시 조회한 결과가 다음 기동에서 걸러질 수 있다 — JSON 을 옛 사본으로 되돌릴 때도 옆 파일은 그대로 둔다(이 기계가 아는 바닥이 남아야 한다). 저장소를 처음부터 다시 만들 때(JSON · os-inventory.db 를 지울 때)는 옆 파일도 함께 지운다(남으면 그 바닥이 이어진다). 두 파일 다 일반 파일이 아니면(폴더 · 이름 있는 파이프) 읽지 않는다
- **`ipam.db`** — ⚠ WAL 로 전환하지 말 것(외부 리더의 -wal/-shm 호환 미확인). **DB 경로 이관 대상에서도 제외**된다 — 외부 연동이 경로를 고정으로 알고 있기 때문
- **`vcenter-logs-cursor.json`** — 상태 파일(백업 감시 제외). 지우면 다음 수집이 마지막 저장 시각부터 다시 읽는다(중복 저장은 없음 — 번호@시각 키)
- **`vcenter-logs.db`** — 보존일수(설정 › vCenter 로그 보관)로 통제한다. 경로 이관 대상 아님

---

관련 문서: [환경변수 레퍼런스](ENV.md) · [설정 화면 안내](SETTINGS.md) · [설치](INSTALL.md)
