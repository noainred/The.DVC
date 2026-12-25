# 규칙 — 회차별 점검(감사) 기록 v2.583~v2.771

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: 같은 영역을 다시 점검할 때 — 확정분·남긴 것·작업 방식 교훈

## 목차

- 보안 잔여 11-27(2026-11-27 — 11-08 감사 잔여 M1 · M3 · L2 · L4 · L5 · L6 · L12 · L13 · OLD-1 · Node 런타임 — 8그룹 설계 → 설계 반증 → 격리 구현 → 반증 · 수정 루프 · 문서 끝 절)
- Bareos 재해 복구 1·2차 버그 점검 — 5축 + 반증 1인 확정분(2026-11-05)
- Bareos 재해 복구 2차 — 복구 순서(단계 자동 실행) 모듈 규칙(2026-11-04)
- Bareos 재해 복구 1차 — 모듈 규칙(2026-11-04)
- Bareos v2.862 복원 검증(리허설) · 일일 요약 메일 — 모듈 규칙(2026-11-03)
- Bareos v2.861 묶음 복원 · 복원 뒤 NIC 끊기 — 모듈 규칙 · 반증 1인 확정분(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-11-03)
- Bareos v2.852.1 WebUI 계정 만들기 실패 'Failed to connect to Director' — 시험 bconsole 의 TLS 끔(2026-11-02)
- Bareos v2.851.1 완전 설치 마무리 '사이트 매핑의 vcserver 주소가 올바르지 않습니다' — 매핑 주소를 vCenter 등록부에서(2026-11-02)
- Bareos v2.851 완전 설치 2단계 '번들 패키지 판 충돌' — 러너 · 원인 판정 · 사전 점검(2026-11-02)
- Bareos v2.850 완전 설치 번들 — 받는 주소 지정 · 서버 디렉터리에 받아 둔 번들 사용 · 원장 id 충돌(2026-11-02)
- Bareos v2.849 백업 등록 실패 'Could not find config resource' — 포탈 리소스 안내 · 연결 진단 · 완전 설치 엣지 응답(2026-11-02)
- Bareos v2.848 백업 등록 실패 'configure: is an invalid command' — 잡 만들기 권한 안내 · 연결 진단(2026-11-02)
- Bareos v2.847 버그 점검 2회차 — 5축 + 반증 1인(Bareos 전체 · 확정 22 · 2026-11-02)
- Bareos v2.846 버그 점검 — 5축 + 반증 1인(Bareos 전체 · 확정 35 · 2026-11-02)
- Bareos v2.845 법인별 설정 · 백업 스토리지 · WebUI 계정 · 중앙 계정 통합 · 재설치 뒤 다시 등록(2026-11-01)
- Bareos v2.844 완전 설치 — 엣지 노드에 오프라인 번들로(초기화 후 재설치 · 실패 원인 · 고쳐서 다시 · WebUI)(2026-11-01)
- Bareos v2.843 백업은 법인 로컬 — 보관 정리 미리 보기 · Director 담당 엣지 권함 · 하위 탭 줄바꿈(2026-11-01)
- Bareos v2.828 조회 화면 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-11-01, v2.843)
- Bareos v2.842 자동 설정 쓰기 단계 본인 OTP 재확인 켜고 끄기(세션 보안 `bareosSetupOtp` — 2026-11-01)
- Bareos v2.841 자동 설정 개선 — 스케줄 목록 명령 `.schedule` · 2단계 콘솔 이름 겹침 · 4단계 문구(2026-11-01)
- Bareos v2.840 보존 · 풀 탭 · 그룹 카드 · 백업 대상 적용 정책 · 실행 이력 거르기 · 오류 볼륨(백업 메뉴 개편 2차-b — 2026-11-01)
- Bareos v2.839 Director 정책 수집 · 정책 · 일정 탭 · Summary 2차 칸 채우기(백업 메뉴 개편 2차-a — 2026-11-01)
- Backup v2.838 Summary 를 시안 ① 에 맞춤 B — 용량과 일정 · 통합 에러 로그 · 백업 안 된 VM 일일 메일(2026-10-31)
- Backup v2.837 Summary 를 시안 ① 에 맞춤 — 숫자 6칸 · 두 카드 · 도구 줄 · 트리 체크 · 찾기 보강(2026-10-31)
- Backup v2.836 Summary 개편 — 법인 › 폴더 › VM 트리 표 · BackedUp 세 묶음 · 전체 법인 백업 안 된 VM 찾기(백업 메뉴 개편 1-b — 2026-10-31)
- Backup v2.835 메뉴 4탭 · 백업 정책 5범주 · Detail 개편 · 백업 안 된 VM 찾기(백업 메뉴 개편 1-a — 2026-10-31)
- Bareos v2.834 진행 현황 개선(Director 상태 · 멈춤 의심 · 진단 원문) · 백업 대상 OS 구분(2026-10-31)
- Bareos v2.833 진행 현황판(전체 법인 · 단일 법인 · 속도 상태) 규칙(2026-10-31)
- Bareos v2.831 백업 그룹 개편 · 보관 개수(카탈로그 삭제) 규칙·반증 확정분(2026-10-31)
- Bareos v2.830 백업 그룹 모듈 규칙·검토 확정분(반증 1인 — 2026-10-31)
- Bareos v2.825.1 버그 점검 확정분(5축 + 반증 1인 — 2026-10-30)
- Bareos v2.824 법인 엣지 대행 검토 확정분(5축 + 반증 2인 — 2026-10-30)
- Bareos v2.823 법인별 Director 검토 확정분(5축 + 반증 2인 — 2026-10-30)
- Bareos v2.823 법인별 Director 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.824)
- Bareos v2.822 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.824)
- Bareos v2.822 · v2.822.3 검토 확정분(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.823)
- (원래 974행) v2.727 — 버그 점검 6축(사이드바·게시판·정직성·엣지·화면·성능) + 상단 메뉴 C안 + 메뉴 아코디언 + iDRAC 통합 추이 A안
- (원래 1040행) 2026-10-09 검토 보고서 개선(기준 v2.729.0 · 20건) — 되돌리지 말 것
- (원래 1098행) v2.731 — 점검 1회차(6축 분석 → 반증 → 9그룹 수정) 확정분
- (원래 1125행) v2.732 — 점검 2회차(6축 분석 → 반증 → 11그룹 수정) 확정분
- (원래 1152행) v2.733 — 점검 3회차(6축 분석 → 반증 → 11그룹 수정) 확정분
- (원래 3373행) v2.583 — 전체 소스 감사 확정 42건 + 검증 후속 · 로그 분석 메뉴 · 요청 ID · 개요 물리 서버
- (원래 3467행) v2.586 — 문서의 미해결 기록 정리 + 서버 결함 스윕 확정 5건
- (원래 3756행) v2.589 — 5축 병렬 감사 확정분
- (원래 3789행) v2.590 — 6축 병렬 감사(2차 점검) 확정분
- (원래 3882행) v2.591 — 7축 병렬 감사(3차 점검) 확정분
- (원래 3990행) v2.593 — 7축 병렬 감사(4차 점검) 확정분
- (원래 4032행) v2.594 — 7축 병렬 감사(5차 점검) 확정분
- (원래 4064행) v2.595 — 7축 병렬 감사(6차 점검) 확정분
- (원래 4093행) v2.596 — 7축 병렬 감사(7차 점검) 확정분
- (원래 4117행) v2.597 — 7축 병렬 감사(8차 점검) 확정분
- (원래 4148행) v2.598 — 10축 감사 + 발견별 2인 반증(9차 점검) 확정분
- (원래 4183행) v2.599 — 10차 점검(v2.598 회귀 우선) 확정분
- (원래 4210행) v2.600 — 11차 점검 확정분
- (원래 4232행) v2.601 — 12차 점검 확정분
- (원래 4252행) v2.602 — 13차 점검 확정분
- (원래 4270행) v2.603 — 14차 점검 확정분
- (원래 4289행) v2.604 — 15차 점검 확정분
- (원래 4305행) v2.605 — 16차 점검 확정분
- (원래 4331행) v2.606 — 17차 점검 확정분
- (원래 4355행) v2.607 — 18차 점검 확정분
- (원래 4717행) v2.611 — 19차 점검(v2.608~2.610 회귀 우선) 확정분
- (원래 4766행) v2.612 — 20차 점검 확정분
- (원래 4796행) v2.613 — 특수 기능·신규 기능 아키텍처 점검(1단계) 확정분
- (원래 4908행) v2.618 — 전면 점검(6축 병렬) 확정분
- (원래 4937행) v2.620 — 6축 감사(버그·코드 개선) 확정분
- (원래 4965행) v2.621 — 6축 감사(버그·코드 개선 2회차) 확정분
- (원래 4999행) v2.622 — 6축 감사(버그·코드 개선 3회차) 확정분
- (원래 5066행) v2.628 — 6축 감사("프로그램 개선해줘") 확정분
- (원래 5085행) v2.629 — '다시 3번더' 1회차 확정분
- (원래 5095행) v2.630 — '다시 3번더' 2회차 확정분
- (원래 5104행) v2.631 — '다시 3번더' 3회차 확정분
- (원래 5112행) v2.632 — '한번더' 확정분
- (원래 5165행) v2.689 — 전체 소스 점검(6영역 분석 → 컨펌 → 7그룹 Opus 병렬 수정) 확정분
- (원래 5212행) v2.741 — 전체 소스 점검(10축 발견 → 발견마다 2인 반증 → 12그룹 병렬 수정) 확정분
- (원래 5260행) v2.742 — '세 번 반복' 1회차(10축 발견 → 발견마다 2인 반증 → 12그룹 수정) 확정분
- (원래 5299행) v2.743 — '세 번 반복' 2회차(10축 발견 → 발견마다 2인 반증 → 12그룹 수정) 확정분
- (원래 5335행) v2.744 — '세 번 반복' 3회차(10축 발견 → 발견마다 2인 반증 → 10그룹 수정 → 후속 3그룹 → 수정분 적대적 회귀 검토) 확정분
- (원래 5556행) v2.719 — 데모 모드·데모 계정이 실제 장비·운영 동작에 닿던 경로를 막았다(코드 리뷰·안정화 1회차)
- (원래 5571행) v2.720 — 2회차: 1회차 수정이 만든 회귀 4건이 먼저였다
- (원래 5586행) v2.721 — 3회차: 이번에도 직전 수정이 만든 회귀가 절반이었다
- (원래 5810행) v2.680 — 1회차 점검(버그·튜닝·개선·보안) 확정분
- (원래 5820행) v2.681 — 2회차 점검 확정분
- (원래 5830행) v2.682 — 3회차 점검 확정분

## 본문

- ⚠⚠ **v2.727 — 버그 점검 6축(사이드바·게시판·정직성·엣지·화면·성능) + 상단 메뉴 C안 + 메뉴 아코디언 + iDRAC 통합 추이 A안**
  (사용자 요청 "버그 찾아서 개선해줘" 외 3건. 상세 `docs/AUDIT-2026-10-08b.md`. 회귀 `server/test/audit2727{a,b,c,d,e}.test.js` + 웹 `audit2727e`·`audit2727g3a`·
  `headerText`·`sideMenu`·`menuEdit`·`topMenu`·`shellStyles`·`bulletinText`·`idracLayout2727` — 그룹별 변이 검증):
  · ⚠⚠ **메뉴를 읽지 못했으면 편집을 잠근다**(A-01 — v2.618 WEB-2 '조회 실패 → 저장' 의 재발): App 의 메뉴 조회 상태 `loading|ok|error` + 백오프 재시도(5→15→60초),
    `resolveMenu({failed})` 는 `source:'unknown'`, 편집 창은 저장·삭제·복원·배포를 잠근다. 서버는 내용이 바뀐 저장의 직전 메뉴를 `prev{mode:'save'}` 로 한 단계 보관한다.
  · **사용자 메뉴 키는 `usermenu/store.js menuUserKey`**(소문자 · `[a-z0-9._@-]{1,64}` 밖이면 `h:<sha1>`) — AD 이름의 역슬래시·공백이 500 이던 것, 대소문자가 다른 메뉴이던 것.
    로드 때 옛 키를 옮기며 같은 키는 더 최근 것만. 비-admin·데모 계정 응답에는 `distributed.by`·`prev.by` 를 싣지 않는다.
  · ⚠ **사이드바 CSS 는 전부 `.sb` 자손**(A-02) — 바닥 선택자 `.sb-label` 이 하단 상태바의 같은 이름 클래스를 바꿨다. `shellStyles.test.js` 가 `.sb-` 바닥 선택자 0 을 고정한다.
  · **좌측 메뉴는 한 번에 한 그룹만 펼친다**(`sideMenu.nextOpenGroup` — 열린 그룹을 다시 누르면 닫힘, 지금 위치의 그룹은 자동으로 열림, 레일은 영향 없음).
  · **상단 메뉴 C안**(`views/headerText.js`): 역할은 한글(`roleLabel` — 데모 계정 → 슈퍼 관리자 → 관리자·운영자·조회자 순), 가운데 '기능 · 화면 찾기' 버튼이
    V4 팔레트를 **페이지 없이**(`includePages={false}`) 연다, ⌘K/Ctrl+K 는 **기본 셸에서만**(V4·V5·V6·관제 콘솔은 각자 단축키). `.user-role` 에 text-transform 금지.
  · **게시판·공지 쓰기는 300ms 묶음 비동기**(`bulletin/store.js` — tmp → fsync → rename, 종료 flush 등록, 실패는 상태·콘솔에, 자동 재시도 루프 없음) + 합계 상한
    (`BOARD_MAX_BYTES` 기본 16MB — 넘는 글·댓글은 409 `board-full`, 공감·삭제는 막지 않는다). `central/edgeRecord.createDebouncedWriter` 를 쓰지 않은 이유: 그 헬퍼는 파일을
    **상태 파일**로 등록하는데 게시판은 사용자 데이터라 백업 번들에 들어가야 한다(대신 백업 '변경 감시' 지문에서는 뺐다 — 글마다 change 백업 금지).
  · ⚠⚠ **결측을 null 로 바꿨으면 소비처를 전수로 따라갈 것 — 이번엔 12곳**(C-01 — v2.719 B1-09 의 VM `storageGB`/`uncommittedGB`): 디스크 추이 시계열·인벤토리 합계·
    정지 VM 회수량·공개 API 가 `|| 0` 으로 더했다. 합계에서 빼고 `vmStorageUnknown`(공개 API 선언 필드 추가)으로 센다. GPU VRAM(`memGB`)·라이선스 used/total·
    vSAN 멤버 수(enabled 인데 0개 = null)·비용 배분 일부 모름(`partialCost`)·전력 '시각 없음'(`noTime`)도 같은 규칙. 날짜 경계 KST 리터럴은 `arch2582` 스윕이 금지한다.
  · **VM 이동·구성 변경 이력은 `trackedEventsAsync`**(F-01 — 1일 조각 + 양보, 한 문장 판과 결과 동일 대조, 최장 동기 구간은 비율) · 손상된 iDRAC 스캔 배정·GPU 게스트 배포
    파일은 503 `settingsUnreadable`(D-01) · 인벤토리 상한 넘침 `overCount` · `pushBundleToEdge` 도 `recordOutbound`(`/api/upgrade/` 추적 접두) · vCenter 삭제 때 vmcfg·contention
    재시도 기록도 비움(F-04 — 그 전엔 호출부 0) · CLI 계정 메뉴의 변경은 감사 로그(비밀 미기재).
  · ⚠ **감사 보고를 그대로 믿지 말 것**(D-03): '엣지가 추적을 자르지 않는다·재전송이 거짓 실패를 남긴다' 는 틀렸다 — `makeTracer` 가 이미 600줄·2,000자로 자르고
    `completeTestRun` 은 완료된 run 에 `already` 를 준다(멱등). BIG_JSON 등록만 했다.
  · **iDRAC 통합 추이 A안**: `.idrac-trend-row`(① 보기 탭 + 법인·서비스·서버 ② 종류 칩 + 도구 버튼) + KPI 카드 `.idrac-trend-kpi-val`(값 옆에 평균·최대). 720px 이하는
    오른쪽 덩어리를 왼쪽 정렬로. 도구 버튼의 기준선 숫자는 켜졌을 때만 글자에, 꺼졌을 때는 title 에 — 글자를 길게 두면 1440px 에서 둘째 줄이 다시 두 줄로
    갈린다(Chromium 판독에서 발견). 무응답 구간의 'iDRAC 무응답' 글자는 구간 폭이 보이는 범위의 12% 이상일 때만(`gapLabelShown`) — 좁은 띠에서는 'AC 무응답' 으로 잘렸다.
  · ⚠ 작업 방식: 수정 에이전트 셋이 세션 한도로 중간에 멈췄다 — 변이 백업·작업 트리 대조로 남은 변이가 없는지 확인하고, 변이 단계 전에 멈춘 그룹은 리드가 파일 단위로
    감사 시작 커밋판으로 되돌려 다시 검증했다. WIP 커밋 두 개가 변이 도중의 파일을 담았다(작업 트리가 정답 — 그 커밋판으로 되돌리지 말 것).

- ⚠⚠ **2026-10-09 검토 보고서 개선(기준 v2.729.0 · 20건) — 되돌리지 말 것**(사용자 제공 `DVC-CLAUDE-CODE-REVIEW-2026-10-09.md`. 항목마다 실패하는 회귀
  테스트 → 최소 수정 → 변이 검증. 테스트 파일 이름의 `rv<그룹>_` 접두가 그 항목이다. 보안 기본값 전환(S-01·S-02·S-09·S-10)은 사용자 승인):
  · **I-01 공용 정렬은 부호를 읽는다**(`components/sortableText.js NUM_RE`): `-3` 이 +3 으로 정렬되던 것. 유니코드 마이너스(−)·`±0` 도 숫자다.
    ⚠ 결측 정렬값은 음수 sentinel(`-1`·`-9999`)이 아니라 **`''`** 다 — 이제 진짜 음수로 읽혀 오름차순 맨 앞에 온다(`sortableTextSignI01.test.js` 스윕).
  · **I-02 `/api/vms` 는 `paged=1`·`cursor` 로 5,000 뒤를 페이지로**(`inventory/vmPaging.js`): 순서는 첫 페이지 시점에 고정(pin) — 키셋으로 바꾸지 말 것(값이 바뀌는 정렬에서
    중복·누락). 기억 없음 + 스냅샷 변경이면 409 `cursor-stale`. 400·409 는 memoJson **앞**에서. 필터를 늘리면 `VM_FILTER_KEYS` 에도. 파라미터 없으면 예전 응답 그대로.
  · **I-03 OneFS 영역 수집 요약은 영역마다 예정·시도·미시도 엔드포인트를 싣고 판정은 웹 `onefsAreaState.js` 하나**: 중간에서 멈춘 영역은 `failed===0` 이어도 초록이 아니다 ·
    시한이 끊은 요청은 failed 가 아니라 미시도 · 구버전 요약은 '완료 여부 미상'(지어내지 않는다). 중앙 정제 `storageEdge.narrowStorageAreas`(아는 필드만).
  · **I-04 `usePolling` 은 실패해도 직전 data 를 남긴다** — `error && !data` 만 그리면 첫 성공 뒤의 실패가 화면에서 사라진다(`views/tools/sanFreshText.js`):
    '직전 조회 결과 표시 중' + 마지막 성공·실패 시작 시각을 말하고 실패 중엔 실시간 배지를 쓰지 않는다. 선택을 바꾼 직후 한 렌더는 이전 조건 data 다 — 요청 키로 거른다.
  · **I-05 게시판·공지는 '수용됨' 과 '저장 완료' 를 나눈다**(`bulletin/store.js` seq/savedSeq): 쓰기 응답 `persist.state` saved·pending·failed · 디스크 실패는 200 + failed(되돌리지 않음) ·
    제한된 backoff 재시도(6회·상한 5분) · `GET /board/persist`·`POST /board/persist/retry`(전체 범위 관리자) · 오류 원문(tmp 절대 경로)은 상태·콘솔에 싣지 않는다 ·
    ⚠ 동기 flush 는 진행 중 비동기 쓰기의 tmp 를 먼저 지운다 — 지우면 늦은 rename 이 새 본문을 덮고 상태는 '저장됨' 이라 말한다(재현). 서비스 점검 `bulletin-store` 행.
  · **I-06 Node 런타임 계약은 `util/runtimeCheck.js RUNTIME_CONTRACT` 하나**(major 22 · engines `>=22.5.0 <23` · 검증 22.23.2 — .nvmrc·.node-version·CI·release.yml·build-package.sh):
    `rvE_runtimeCheck.test.js` 가 일치를 고정한다. 전역 fetch + 패키지 undici 6 Agent 라 다른 major 에서 통신이 실패할 수 있어(검토 Node 26 `invalid onError method`)
    기동 자가 점검(루프백 1회)이 `/api/health runtime`·서비스 점검·기동 로그·화면 배너(`views/runtimeBannerText.js` — 세 셸 공통)로 말한다. **기동은 막지 않는다.**
  · **I-07·S-01·S-04·S-02** — `server/CLAUDE.md` 의 같은 날짜 절(장비 신뢰·WS 폐기·백프레셔). **S-03·S-05·S-06·S-08** — 세션·AD(`server/CLAUDE.md`).
  · **I-08·S-10 업그레이드 설치 경로는 전부 `upgrade/signature.js decideSignature` 하나**(Ed25519 manifest — 원격·감시 폴더·push 엣지/수집기·패키지 받기·중앙 /dl·오프라인
    verifyCli·install.sh·배포 deploy.js). 신뢰 키 = 저장소 `release-signing-keys.json` + 호스트 `release-signing-keys.conf`(회수는 어느 출처든 이긴다) · 기본 require ·
    탈출구는 portal.env `UPGRADE_SIGNATURE_POLICY=warn` 뿐이고 '틀린 서명' 은 warn 이어도 거부 · **CI 사전 점검(`release-sign.mjs --check`)을 지우지 말 것**(개인키는
    CI 비밀에만). 백업 복원은 보안 스위치(`envRedact.HOST_PINNED_ENV`)를 현재 호스트 값으로 고정한다(번들이 정책을 약화하지 못하게). 절차 `docs/RELEASE-SIGNING.md`.
    ⚠⚠ **v2.735.1(사용자 결정 '이번만 서명 없이 게시')**: 신뢰 키가 **하나도 설정되지 않은** 설치본(저장소·호스트 어디에도 키 항목 없음 · 호스트 파일 없음 · 키 파일 오류 없음)은
    env 가 없으면 **warn**(`signatureCore.resolvePolicy`·`trustUnconfigured` 한 벌 — 런타임·CI·오프라인 `verifyCli --policy` 가 같이 쓴다). 키가 든 릴리스를 설치하면 저절로 require.
    CI 는 공개키 목록이 완전히 비어 있고 비밀도 없을 때만 서명 없이 통과(`signed=false` → 서명 생략 · `REQUIRE_MANIFEST=0`)하고 한쪽만 설정되면 실패다. 이 허용은 위 규칙이
    warn 을 돌려줄 때만 성립한다 — 규칙을 '항상 require' 로 되돌리면 CI 도 막는다(그 버전 설치 현장이 다음 버전을 영원히 못 받는 사고 방지). 화면·자가진단은 '키 미설정' 을
    관리자가 끈 warn 과 구분해 말한다(조치가 '키 등록' 이다). ✅ v2.735.2 에 공개키 `ed25519:d8a83ad56120662d` 를 등록했다(첫 서명 릴리스 — 그 전 버전은 경고 후 설치, 설치 뒤 서명 필수). 회귀 `rvK_releaseSigning.test.js`.
    ⚠ v2.736.1(사용자 캡처 '마지막 검증 — 아직 검증한 번들이 없습니다'): 검증 기록이 메모리에만 있어 업그레이드 재시작마다 지워졌다 — 이제 최근 10건을 상태 파일
    `upgrade-signature-log.json`(동기 원자 쓰기 0600 · 아는 필드만 · 손상 보존)에 남긴다. **파일에 쓰는 것은 index.js 가 `enableSignatureLog()` 를 부른 서버 프로세스뿐** —
    verifyCli(install.sh 가 root 로 부를 수 있다)는 쓰지 않는다. 누적 개수는 여전히 '프로세스 시작 뒤'. '지금 실행 중인 버전' 표지는 확인된 기록에만. 회귀 `upgradeSigLog2736_1`(변이 10/10).
    ⚠⚠ v2.736.2(사용자 신고 "아직도 자동 업그레이드가 안 되고 같은 메시지 · 서명 필수"): **'마지막 검증 없음' 은 서명이 막은 것이 아니라 시도하지 않은 것**이다
    (decideSignature 는 성공·실패 모두 기록한다 — 게시된 2.736.1 은 실제 코드로 서명 필수에서 통과·설치를 확인했다). 시도하지 않는 이유(확인 주기 0분 = 중앙 기본값 ·
    자동 적용 꺼짐 · 설치 경로 없음 · 확인 실패)를 화면이 말하지 않았다. 판정은 `upgrade/autoState.js autoUpgradeState` 하나(코드 `AUTO_CODES` ↔ 웹 `upgradeAutoText.js
    AUTO_TEXT` 1:1 — 웹 테스트가 서버 소스와 대조) · 다음 확인 = 무장 시각 + 주기의 배수(모르면 null) · 백그라운드 확인 결과 `lastTick`. 확인·적용·자동 확인 기록은
    `upgrade-status.json`(statusStore.js — 서버 `start()` 만 쓴다 · 동기 원자 0600 · 아는 필드만 · 주소 계정·쿼리 제거 · 손상 보존)에 남고, 되살린 '새 버전 있음' 은 **지금 버전
    기준으로 다시 계산**한다(설치는 언제나 새로 받은 정보로만). `lastResult` 는 setter 라 routes 의 대입도 파일에 남는다. '새 버전 확인' 결과가 늘 '실패' 로 보이던 것
    (확인 응답에 ok 없음)은 `actionMsg` 하나가 고친다. 회귀 `upgradeAuto2736_2` + 웹 `upgradeAutoText.test.js`(변이 12/12 + 리뷰분 11/11).
    ⚠ 같은 릴리스 리뷰 확정분: 'not newer'(같은 번들 push)는 `upToDate:true` · 대상 버전이 이미 설치됐거나 그 뒤 자동 확인이 '최신' 이면 지난 실패(`failureMoot` — status() 가
    currentVersion 을 넘긴다) · 소스가 없으면 tick outcome `no-source`('최신' 금지) · 'applying' 의 '프로세스가 끝났다' 는 **재시작 전 기록일 때만**(지금이면 적용 중) ·
    확인·적용 버튼은 **저장된** enabled 기준. **기록을 파일에 남기기 시작하면 그 기록이 '지금 사유' 인지 판정하는 조건을 함께 둘 것** — 영속화가 실패를 원인보다 오래 살게 한다.
    ⚠⚠ v2.736.3(사용자 신고 v2.735.3 · 사내 미러 '전체 시한(10초) 안에 다 받지 못해 중단'): **전체 시한을 시도 시한으로도 쓰면 재시도가 없다** — v2.730 I-08 이
    versions.json 받기를 전체 10초로 묶으며 `timeoutMs` 에도 같은 10초를 넣어, 첫 응답이 10초를 넘는 미러(원본을 받아 오는 Nexus 등)에서 요청 1번으로 실패했다(재현 —
    v2.729 는 시도 10초 × 3번이라 두 번째 시도로 받았다). 이제 `versionsDoc.js META_FETCH_TIMEOUT_MS`(기본 60초 · env `UPGRADE_CHECK_TIMEOUT_MS` · [5초, 120초]) 안에서
    시도마다 `attemptTimeoutMs`(1/3, 하한 5초) — versions.json·서명 manifest·패키지 받기·번들 출처·설치 경로 확인(예전 15초 상한)이 같은 값이다. 사유는 `metaTimeoutReason`
    하나(헤더 대기 / 본문 수신 · 시도 횟수 · 앞머리 문구 불변). 화면 원격 행 라벨은 `upgradeAutoText.remoteSourceLabel`(GitHub 주소만 '원격(GitHub)').
    **전체 시한 신호를 새로 걸 때 `timeoutMs` 를 같은 값으로 두지 말 것**(회귀 `upgradeCheckTimeout2736_3` ⑧ 이 소스로 고정 · 변이 4/4).
    ⚠ 이 수정이 없는 v2.735.3~v2.736.2 포탈은 원격 확인이 같은 이유로 막힐 수 있다 — 감시 폴더에 번들 + 같은 버전 manifest 를 함께 넣으면 원격 확인 없이 설치된다.
    ⚠⚠ v2.740.1(사용자 신고 "업데이트를 하면 랙이 걸려 · 이전에는 안 그랬어" — 캡처 `upgrade › check · 19초`): **시도마다 끊고 기다리면 첫 응답만 늦는 저장소에서 그 시도 시한을 통째로 기다린다**
    (재현 — 첫 응답 25초 가짜 저장소 20.5초 · 모든 응답 25초 저장소는 60초 뒤 실패). 메타데이터(versions.json·manifest) 받기는 `upgrade/hedgedFetch.js` 하나 — 앞 시도가
    `UPGRADE_CHECK_HEDGE_MS`(기본 3초 · 0 = 예전처럼 순서대로) 안에 응답하지 않으면 **끊지 않고** 다음 시도를 함께 보내고 먼저 온 응답을 쓴다(최대 3번 · 나머지는 끊는다 ·
    재시도 대상 상태·일시 오류는 400·800ms 뒤 다음 시도 · 일시 오류가 아닌 실패는 다시 보내지 않는다). 측정 3.1초 · 25초. **번들·설치 패키지 다운로드에는 쓰지 말 것**(큰 파일을 두세 번 받는다 —
    회귀 `upgradeHedge2740_1` ⑪ 이 소스로 고정). 시간을 다루는 재시도를 새로 만들 때 '다음 시도를 언제 보내는가' 와 '앞 시도를 끊는가' 를 따로 정할 것.
  · **I-09 '버튼으로 여러 번 조회하는' 화면은 최신 요청만 반영**(`createHistLoader` — abort·요청 키, Horizon 추이) · **I-10 `downloadFile` 류에는 `/api` 뒤 경로**(`/api/api/…` 금지 — 스윕).
  · **S-07 암호화 정책 손상·유실 시 평문 저장 금지** — `server/CLAUDE.md` secretVault 절.
  · **S-09 중앙↔엣지 URL 은 HTTPS 기본, 평문 HTTP 는 승인된 예외만**(`collector/transportPolicy.js evaluateCollectorUrl` 하나 — 화면·CSV·자기등록·배포 자동등록·배포 대상 동기화):
    원격 http 는 ⓐ 저장값과 같은 URL(업그레이드 전 항목 — 경고) ⓑ 관리자 예외(사유·감사) ⓒ `COLLECTOR_HTTP_ALLOW` 뿐 · 스킴 없는 주소 = https · 자기등록은 예외를 못 만들고
    https 를 http 로 내리지 못한다. 포탈 직접 TLS 는 `util/httpsServer.js`(TLS_CERT_FILE·TLS_KEY_FILE, 틀리면 fail-closed · 인증서 재로드 · TLS_HTTP_ALSO 전환기) —
    index.js 의 `server` 는 리스너 묶음이고 게이트웨이·upgrade catch-all·타임아웃은 리스너마다 건다. 사설 CA 는 `WAN_TLS_CA_FILE`(기본 신뢰 저장소에 덧붙인다).
    resilientFetch 는 https→http 리다이렉트를 따라가지 않는다. 자가진단 `wan-transport`.
- ⚠⚠ **v2.731 — 점검 1회차(6축 분석 → 반증 → 9그룹 수정) 확정분**(사용자 요청 "전체 소스 분석해서 버그 잡고 프로그램 개선하는 작업 5번" 의 1회차.
  상세 `docs/AUDIT-2026-10-10.md`, 회귀 `server/test/audit2731*` + 웹 `audit2731*` — 그룹별 변이 검증):
  · ⚠⚠ **장비 신뢰는 지문 '목록'이다(상한 8, 승인은 추가가 기본, 교체는 `replace:true`)** — 이중화 SP·VIP 뒤 장비는 인증서·호스트키가 둘 이상이라 하나만 기억하면
    관찰 모드에서도 번갈아 거부됐다(A1-01). 저장은 첫 지문 `trusted`(객체) + 나머지 `trustedMore` — **`trusted` 를 배열로 바꾸지 말 것**(되돌림 설치가 전 장비 거부).
    거부 문구는 승인할 노드를 말한다(엣지면 그 엣지 이름). 처음 보는 장비 기록은 2초 묶음 저장, 바뀐 지문·관리자 동작은 즉시.
  · ⚠⚠ **접속처가 바뀌면 저장 비밀을 승계하지 않는다 — 두 곳 더**(A3-01, v2.503 S-2 의 누락): 업그레이드 원격 토큰(remoteBase 변경)·위임 IP 스캔 할당 비밀번호
    (대역 집합·계정 변경). env 위에 덮는 설정은 폐기를 `delete` 가 아니라 저장값 `''` 로 한다(delete 면 env 비밀이 되살아난다). 엣지는 비밀번호가 빈 할당을
    스캔하지 않는다(`no-password` — 빈 비밀번호로 대역 전체에 로그인하면 계정 잠금 위험).
  · **중앙↔엣지 클라이언트가 자체 Agent 를 만들면 `resilientFetch.wanTlsConnectOptions()` 를 통째로**(A4-01 — 사설 CA 엣지 거짓 tls-fail) ·
    **'포탈 포트' 는 `httpsServer.listeningPortalPorts()`**(A4-02 — HTTPS 전용 구성에서 config.port 는 듣지 않는 포트) ·
    **엣지가 중앙 주기를 따르는 워커는 '재확인 간격 + 마지막 스캔 시도 기준 due'**(A4-03 — setInterval(env) 금지, 변경 알림이 없다).
  · **측정 끝을 '지금' 으로 두지 않는다**(A2-01 — VM 가용성: 그 vCenter 이벤트가 온전한 마지막 시각까지만 재고, 자른 VM 은 행이 말한다) ·
    **서버 온도 ESXi 대체 행도 `unreadVcenterReasons` 로 오래됨**(A2-03) · **하위 시스템 롤업 배지는 `idrac/invView.js partHealthRollup` 하나**(A2-02 — 못 읽음을 OK 로,
    Critical 을 Warning 으로 접지 않는다) · **누적 카운터 '비율' 도 간격 경계**(A2-04 — bmusage `rates.spanOk` · CVP `parse.counterGapOk`).
  · **putJson·patchJson·delJson 반환값은 `views/changeResult.js requireChanged` 로 판정한 뒤 성공 처리**(A5-01 — 400 본문을 '저장됨' 으로 읽던 5화면 23곳.
    api.js 의 400 본문 반환 규약은 그대로, `audit2727e` 스윕이 버린 반환값을 센다) · **원격 콘솔 닫힘 사유가 원인 코드**(A5-02 — `host-key-<사유>`·`mapping-denied`…,
    웹 `remote/sshSend.js remoteCloseReasonText` 와 1:1. 새 닫힘 사유는 그 표에도) · 표 자리는 `pollPart`(data·오류·조회 중) · 추이는 `createHistLoader`.
  · **목록 응답은 요약만, 응답 기억 키는 입력 내용 지문**(A6-05 — SAN 목록이 스위치마다 조닝 전체를 싣고 요청마다 재직렬화: 260대 11.55MB → 0.68MB.
    스냅샷 세대 키(memoJson)면 '지금 수집' 직후 옛 값을 준다) · **`power_hourly` 서버별 요약은 `statsSinceAsync`**(A6-03 — GROUP BY server_id 는 보존기간 전체,
    30일 최장 멈춤 1.2초 → 18ms) · 메모리 추세 `metaRange`(A6-04).
  · ⚠ **디바운스는 '버스트를 묶는 것' 이지 '블로킹 제거' 가 아니다**(A6-01 — IP 스캔 결과 저장): 큰 맵 저장은 조각 직렬화 + 비동기 tmp→fsync→rename, 종료 flush 는 동기,
    동기 flush 가 진행 중 비동기 쓰기를 대체할 때 tmp 지우기 + 세대 검사(각각 단독으로도 막는 이중 방어). 스캔 결과·이력 파일은 한 줄 JSON 이다.
  · ⚠⚠ **IP 원장 계산은 생성기 `ipam/ledger.js ipamRowsGen` 하나를 동기판(`buildIpamRows`)·양보판(`buildIpamRowsAsync`)이 같이 돈다**(A6-02) — 원장 행을 고칠 때 그것만 고칠 것.
    store 는 원장 항목 2,000 이상이면 양보판이고, 더 새 호출이 오면 옛 계산을 취소, 도중 입력이 바뀌면 버리고, 3번 연달아 버려지면 한 번 동기(진행 보장). 쓰기·기억은
    `_commitLedger` 하나(v2.619 입력 지문·v2.620 ABA 규칙 그대로). ✅ `ipam/db.js` 레코드 전송은 v2.732 B6-04 에 2,000행 조각 + 양보로 고쳤다(v2.741 LEFT-10 에 이 줄을 정정).
  · 테스트에서 수만 행 객체를 `assert.equal`/`deepStrictEqual` 의 actual 로 넘기지 말 것 — 실패 시 보고기가 직렬화하다 프로세스가 메모리로 죽는다(G5a 변이 검증에서 SIGKILL).
    `util.isDeepStrictEqual` + `assert.ok` 로.
- ⚠⚠ **v2.732 — 점검 2회차(6축 분석 → 반증 → 11그룹 수정) 확정분**(같은 요청의 2회차. 상세 `docs/AUDIT-2026-10-10b.md`,
  회귀 `server/test/audit2732*` + 웹 `audit2732*` — 그룹별 변이 검증):
  · ⚠⚠ **v2.731 이 만든 회귀(B1-01)**: 누적 카운터 간격 한계를 60분으로 고정하자 주기 60분 이상 베어메탈의 CPU 가 매 주기 비었다 —
    한계는 `bmusage/rates.js spanLimitMs`(max(60분, 주기 × 3 + 직전 실행 소요 + 지연))이고 모든 누적 지표가 같은 한계다. **간격 상한을 새로 넣으면 수집 주기 설정의 최댓값과 비교할 것.**
  · **낡은 위임 vCenter 판정은 `store.siteInventoryStale` 하나**(B2-01 — v2.570 이 '확정 결함 ①' 로 적고 화면만 만든 것): 롤업·`/health` 의 `vcentersStale`,
    vCenter 카드·법인 표·경영 보기·V6·Platform 의 '낡은 값' 표시, 공개 API 행 `collectedAt`(실제 받은 시각)+`stale`. 연결 수(N/M)는 바꾸지 않았다(구버전 화면 계약).
    경보 미조회는 `store.vcAlarmsUnknown`(healthReport·alerts 통일은 남은 일).
  · **CVP 장비 담당은 `cvp/overview.js rowOwnerOf(servers)` 하나**(B2-02) — 라우트·Overview 카드·장애 판정(faultScan)이 같은 판정. 전력·GBIC 탭은 `faults.partsFresh` 로
    낡은 장비를 합계에서 빼고 사유별로 센다(B2-03 — `docs/CVP.md` §18).
  · ⚠⚠ **'직접 수집 대상' 판정은 `vcenter/collectTarget.js directCollectSkipReason` 하나**(B4-01): 비활성·점검중·site(엣지 위임)는 중앙이 로그인하지 않는다 —
    vCenter 로그·게스트 디스크·OS 판별이 같은 판정을 쓰고 거부는 `vcAuthGuard` 정지로 기록한다. ⚠ **동작 변화**: 중앙은 site vCenter 이벤트를 모으지 않는다(엣지가 올리는 경로 없음).
    미보호 VM 리포트는 `not-collected` 로 따로 세고, vCenter 로그 검색은 site 를 연합 조회(remote)로 읽는다(`classifyLogSources`). 다른 이벤트 리포트의 표시는 3회차 회귀 축.
    로그 DB 적재·리포트 조회는 `insertManyAsync`(시각 경계 조각 + COMMIT 뒤 양보)·`queryAsync`(1시간 조각) — 결과는 예전 경로와 같다(테스트 대조).
  · **IP 원장**(B4-02·B6-04): 워커 시한 실패(`SCAN_DEADLINE`)는 메인에서 다시 돌리지 않는다 · 쓰기 전송은 2,000행 조각 · 워커는 commit 메시지에서만 트랜잭션 · 동기화는 직렬.
    범위 계정의 IP DB 정보는 `count:null` + `fleetCountsHidden` — 웹은 `ipamDbInfoText.dbCountText`(null 이면 '—'. `count.toLocaleString()` 크래시를 리드가 잡았다).
  · **장비 신뢰 파일을 못 읽으면 닫는 쪽**(B4-03, `security/peerTrust.js`): 원본 보존 + enforce(load-error), 보존 불가면 쓰기 차단 + 관리 동작 409. `.corrupt.*` 만 남은 재시작도 enforce.
    엣지 인벤토리의 미래 `collectedAt` 은 받은 시각으로 자르고 원본은 `edgeCollectedAt`(v2.630 규약의 remoteInventory 누락) · Isilon 전력 부분 합은 `isiPowerResult`.
  · **SAN 스냅샷은 주기 끝 한 번 기록**(B6-02, `sanswitch/store.js` + 30초 안전 타이머 + 종료 flush) · 데모 사용량도 `heavyQuery` 키(demo-*)로 · 포트 상세의 패브릭 스위치 IP·계정은 `addressMask` 로 가린다.
  · **권한·노출**(B3-01·03·05·06·07): 데모 계정의 Horizon 라이선스 조회는 `demoOnly`(접속 0 · `demoSkipped`) · 범위 계정에 웹훅 URL 원문·`updatedBy` 를 싣지 않는다 ·
    게시판 남의 글 관리 = `isBoardModerator`(admin + 전체 범위) · `/tools/gpu.json` 은 `csvPerm`.
  · ⚠⚠ **설정 PUT 의 '모르는 id 거부' 는 새로 들어온 id 만**(B5-02): 이미 저장돼 있던 낡은 id(삭제된 vCenter·VM·호스트)는 통과·보존하고 GET·PUT 응답 `staleIds`(vmseries 는 `staleTargets`)로 밝힌다.
    조용히 걸러 저장하면 vmperf 는 그 vCenter 의 DB 파일을 지운다. 화면은 `views/staleSettingIds.js` 로 '목록에 없음' 칩을 그려 사람이 뺀다. 실패 응답이면 편집값을 유지한다(`settingsSaveOutcome`).
  · **웹 SSH 콘솔**(B5-07): 새 시도 전 `remote/sshConsoleState.js releaseConsole`(옛 소켓 핸들러를 먼저 떼고 닫는다) · 모든 핸들러가 '이 시도의 소켓' 확인 · 빈 비밀번호는 접속하지 않는다(`canConnect`).
  · **화면 실패 정직성**(B5-01·03~06·08): `postJson` 반환도 `requireChanged`(409·ok:false 를 성공으로 읽던 것) · 설정 캐시는 **디스크 쓰기 성공 뒤에** 갱신(SAN 사용량·스토리지 주기) ·
    조회 실패를 '없음'·'미지정' 으로 보이지 않는다. `audit2727e` 허용 목록에서 고친 6파일을 뺐다(늘리지 말 것).
  · 남긴 것(3회차 후보): ✅ storage/store.js 전체 재기록·sanSwitchConfigPull 장비마다 쓰기·gpu/poller.js 필터·iDRAC 스캔 주기 쓰기 전 캐시·`DELETE /perf/hangs` 실패 감사는
    v2.733 C4-01~C4-05 에 고쳤다(v2.741 LEFT-10 정정). ✅ 전력 합계 네트워크 기준(v2.740 F-03 `power/total.js cvpPartsStaleReason`·`staleBy`)·게이트웨이 빈 비밀번호 서버측 거부(v2.740 F-10 `proxy/sshGateway.js`)도 고쳤다(v2.742 LEFT-03 정정). 남은 것: 데모 계정의 관리 IP 조회(정책).
- ⚠⚠ **v2.733 — 점검 3회차(6축 분석 → 반증 → 11그룹 수정) 확정분**(같은 요청의 3회차. 상세 `docs/AUDIT-2026-10-10c.md`,
  회귀 `server/test/audit2733*` + 웹 `audit2733*` — 그룹별 변이 검증):
  · ⚠⚠ **수집을 멈춘 대상은 그 데이터를 쓰는 리포트 전부가 '0건' 이 아니라 '수집하지 않음' 으로 말한다**(C1-01 — v2.732 B4-01 의 파급): 판정은 `logs/coverage.js
    eventNotCollectedMap` 하나(등록부 + `directCollectSkipReason`, mock 은 빈 맵 — 로그 폴러와 같은 기준). 단일 선택은 판정 불가·null, 전체 보기는 빼고 개수를 밝힌다.
    logs DB 를 읽는 새 리포트는 `notCollected:[{vcenterId, why}]`(범위 안만)를 싣고 웹 문구는 `views/eventCoverageText.js`. **어떤 수집을 끄는 변경은 그 데이터의 소비처를 같은 릴리스에서 따라갈 것.**
  · ⚠⚠ **시한 초과는 '결과 없음' 이 아니다**(C1-02 — v2.732 B4-02 회귀): IP 스캔이 시한에 걸리면 결과를 버려 해제 판정이 살아 있는 IP 를 down 으로 바꿨다.
    실패·시한은 `recordAgentIncomplete`(완료로 기록하지 않음) · 완료 스캔이 해제 기준 안에 없으면 해제 보류(시한 = 기준 + max(기준, 24시간), 지나면 `unverified`) ·
    시한 안에 받은 응답은 `mergeScanResults(…, {seenOnly:true})`. 엣지의 `incomplete` 보고는 중앙 2.733.0 확인 뒤에만(구버전 중앙은 완료로 받는다).
    ⚠ **동작 변화**: 스캔이 꺼졌거나 삭제·불통인 에이전트의 IP 는 해제까지 3시간이 아니라 기본 27시간 뒤 '미확인 해제' 다.
  · **데모 합성은 mock 모드에서만**(C2-01 — NSX 등록 0개가 live 에서 데모 매니저 3대를 `source:'live'` 로 만들었다).
  · **vCenter 추정 전력은 `idrac/service.js vcPowerSkipReason` 을 지난다**(C2-02): 읽지 못한 vCenter·끊긴 호스트는 적재·합산·폴백 합계·fleet 전력 칸에서 빼고
    `vcPowerSkipped` 로 센다. 판정 본체는 leaf `metrics/unreadVcenters.js`(store 는 sampler 를 import 할 수 없다 — 순환 SCC) — sampler 는 import + export 로 재수출만.
  · **호스트 용량을 모르면 null**(C2-06 — REST 폴백): `store.hostCapacityKnown` · 롤업 `hostsCapacityUnknown` · 비율·여유는 '—'. 웹 `clusterRows` 의 부하도 둘 다 모르면 null(용량 어드바이저가 '부하 0' 으로 추천하던 것).
  · **증가량 합계는 실제 구간이 요청 일수 × 1.1(내림)을 넘는 장비를 빼고 `inexact` 로 센다**(C2-03 — 장비 칸은 그대로, 1일·1주는 하루 공백도 뺀다). 서버 growth.js·웹 storageGrowthText.js
    두 벌이고 테스트가 같은 입력으로 대조한다. 공개 API 는 행 `growthSpanDays` + meta `maxSpanDays`·`inexactCount`·`spanNote`(키 집합 변경).
  · **N+1 잔여 용량은 VM 을 받을 수 있는 호스트만**(C2-04 — MAINTENANCE 제외, 부하는 사용량에 남김 · 클러스터 없는 호스트 묶음은 `n1Ok:null`) · **예측 ETA 는 마지막 표본 시각부터**(C2-07 — `lastTs`·`stale`).
  · **설정 화면의 '목록에 없음' 판정은 그 vCenter 의 인벤토리를 읽었을 때만**(C1-03 — vmseries `staleUnknown`, 골격·pending·disabled·이월 없는 unreachable/maintenance).
  · **GPU 게스트 폴러도 `directCollectSkipReason` 으로 site·비활성·점검중을 로그인 전에 거른다**(C4-01 — v2.732 B4-01 의 형제 누락). site 는 unreadVcenters(push 보류 사유)에
    넣지 않는다 — '못 읽음' 이 아니라 '이 노드의 몫 아님'. **새 vCenter 로그인 수집기는 이 판정을 먼저 볼 것.**
  · **엣지 설정 pull 은 '지금 수집' 을 기다리지 않는다**(C4-02 — SAN: 테스트 대행 먼저, 수집은 단일비행 작업 + 호스트 잠금). ✅ storage·PDU 도 v2.741 LEFT-02 에 같은 단일비행 작업(`collectJob`·`collectRun`)으로 고쳤다(v2.743 LEFT-05 정정).
  · **스토리지 스냅샷도 SAN 과 같이 주기 끝 1회 + 안전 타이머 + 종료 flush**(C4-03) — 쓰기 실패는 수집을 멈추지 않고 콘솔·`snapshotSave` 에 남는다. 여러 대를 차례로 수집하는
    호출부는 `collectDeviceNow(id, {flush:false})` + 끝에 `flushSnapshotsNow()` 한 번(SAN·스토리지 둘 다 인자가 있다). `util/adaptiveTimer.js` 는 fn 오류를 1시간에 한 번 로그한다.
  · ⚠ **설정·등록부 캐시는 디스크 쓰기 성공 뒤에만 바꾸고 리스너도 그 뒤에**(C4-04 — v2.732 B5-03 이 2곳, 이번 8곳: partfault·pdu·cvp(엣지 applyCentral 포함)·curuser·relaycheck·
    relaytopo·storage growth·iDRAC 스캔 주기). 캐시를 먼저 바꾸면 쓰기 실패 뒤 다음 pull 이 '이미 같다' 로 건너뛴다. 삭제·정리 라우트는 실패를 200 으로 주지 않는다(C4-05 perf/hangs).
  · ⚠⚠ **주문형 vCenter 성능 조회도 인증 정지를 본다 — `vcenter/authStopGate.js` 하나**(C3-01 — v2.590 가드의 누락 5경로: 스파크라인·VM 사용량·호스트/클러스터 추이·라이트사이징·VM 찾기):
    정지면 로그인 0(여러 대상 경로는 그 vCenter 만 null + `authStopped`, 단건은 409) · 거부는 주 폴러와 같은 기록 · 여러 대상은 `createVcAuthGate` 로 vCenter 당 **첫 시도 결과를 본 뒤** 나머지를 시작한다
    (동시에 시작하면 틀린 비밀번호가 대상 수만큼 로그인한다 — 재현 112회 → 0). 정지 VM 의 유휴 판정은 null(판정 불가). 웹 문구 `views/vcAuthStopText.js`. **새 주문형 성능 경로도 이 헬퍼로.**
  · **쓰기 범위 판정은 '조회 밖 404 → 쓰기 밖 403' 순서의 한 함수**(C3-02a — 게스트 조사 작업 `guestScanAccess`): 바깥 조건을 `scopedVcenterIds` 로 두면 조회 무제한 + writeVcenters 계정이
    통째로 빠진다. GET 은 조회 범위로 보여 주고 쓰기 밖 작업에 `writable:false` — 화면이 버튼을 잠그고 사유를 말한다.
  · ⚠ **폴링 라우트는 스냅샷 세대 키로 기억하지 말 것**(C6-01 — `/tools/ipam/subnets`): v2.619 '입력이 같으면 원장을 안 만든다' 와 세대 키 캐시가 만나면 새 세대 캐시는 늘 비어
    요청마다 원장·시트를 동기로 다시 만든다(합성 4만 VM 1,041ms → 7.6ms). 원장 입력 지문 `store.ledgerInputSignatureOf` + vCenter·범위·리비전·귀속으로 기억하고 used 는 원장 행에서 센다.
    스캔 lastSeen 최댓값(`_maxSeen`)은 `_agentCount` 와 같은 세 지점(로드·병합·정리)에서 유지한다 — results 를 고치는 새 경로는 둘 다 갱신할 것.
    `vmperfMeta` 는 단독 MIN·MAX 문장(v2.550.3), 행 수는 `vmperfCount`(C6-05).
  · **조회 실패는 `views/readFailText.js` 로 말한다**(C5-02 — 6곳): catch 에서 빈 목록·`{available:false}`·null 로 바꾸면 '0개·패키지 없음' 이라는 틀린 원인이 된다. 폴링 화면은 직전 값을 지우지 않는다.
    범위 계정 저장 응답의 `ignoredGlobal` 은 `views/scopeSaveMsg.js` 로 말한다(C5-03 — '즉시 적용' 이라 말하지 않는다).
  · **결과 문구를 쓰고 곧바로 목록을 다시 읽는 함수를 부르지 말 것**(C5-01 VmCredManager) — 다시 읽기의 초기화가 성공·비밀번호 폐기 안내를 지운다. 문구는 다시 읽기에 넘기고,
    거부(400)면 다시 읽지 않아 입력을 남긴다(판정 `vmCredSaveOutcome`).
  · 범위 관리자에게 GPU 게스트 수집 상태(lastRun·overlay)는 실행 시각과 허용 vCenter 목록만(`scopeGpuGuestStatus` — v2.629 A6-04 와 같은 기준).
  · 남긴 것(4회차 첫 후보): docs/AUDIT-2026-10-10c.md '다음 회차 후보' · 정책 판단 3건(C3-02b·c·d — 원격 터널·GPU 게스트 시험·수집 데이터 삭제의 쓰기 범위) ·
    ✅ 스파크라인의 VM 마다 로그인은 v2.741 LEFT-03 에 vCenter 당 1회 묶음 조회로 고쳤다(`soapClient.js fetchVmsPerfSeries` — v2.742 LEFT-03 정정).
- ⚠⚠ **v2.583 — 전체 소스 감사 확정 42건 + 검증 후속 · 로그 분석 메뉴 · 요청 ID · 개요 물리 서버**(사용자 요청
  "전체 소스 분석해서 버그수정, 취약점 분석, 전체 문서 업데이트 … 지금 분석하고 있는 로그를 분석해서 개선점 도출할 수
  있는 메뉴와 기능을 설정에 만들어줘" · "불러오는 중 … 누가 이 지연을 발생시켰는지 ID 도" · "서버 합계에 물리서버
  수량 안나오는거 수정". 감사는 워크플로 6개 발견 에이전트 + 검증 에이전트 · 회귀는 `test/audit2583.test.js` 외 9개 파일):
  - **로그 분석(`loganalysis/` + 웹 `views/LogAnalysis.jsx`·`logAnalysisText.js`)**: 원천 5가지(누적·링 버퍼·저널·
    붙여넣기·엣지 보관분)를 같은 엔진이 본다. ⚠⚠ **엔진은 태그별 '처음 맞는 규칙 하나' 만 센다 — 순서가 곧 분류다.**
    카탈로그 에이전트가 시뮬레이션으로 확인했다: 코어 `gpu-guest-fail-other`(모든 ✗ 줄)가 앞에 있으면 세부 분류 13개가
    **한 번도 맞지 않는다**. 그래서 `index.js activeRules` 순서는 ① 카탈로그 `early` ② 코어 ③ 카탈로그 ④ 코어 `late`.
    테스트가 **전 규칙의 표본이 자기 규칙에 떨어지는지**(가려짐 0)와 소스에 문장이 실재하는지(probe)를 고정한다 —
    규칙을 더하면 그 테스트가 곧 순서 검사다. 카탈로그(`catalog.js`)는 생성물이다: 에이전트 120개 → 변환 스크립트가
    컴파일·태그 일치·표본 매칭·대상 캡처·probe 실재 다섯을 통과한 118개. ⚠ 저널은 서비스 계정(vmportal)에 보통
    **읽기 권한이 없다** — 빈 출력을 '로그 없음' 이라 말하지 말 것(권한·저널 없음·journalctl 없음을 구분).
    ⚠ 로그 분석은 **로그에 찍힌 것만** 본다 — 이번에 스토리지·SAN·PDU push 실패가 `_last` 에만 있고 콘솔에 없어 규칙을
    만들 수 없었다(고쳤다). **새 push/워커는 실패를 상태 객체와 콘솔 둘 다에** 남길 것(v2.566 규약의 이유가 하나 더 늘었다).
  - **요청 ID(`perf/requestId.js` + 웹 `perfClient.js`·`TaskWho.jsx`)**: 브라우저가 `w<탭 6자>-<순번>` 을 만들어
    `X-Request-Id` 로 보내고 서버가 형식 검사 후 되돌린다(없으면 `s<부팅>-<순번>`). 로딩 표시는 문턱을 넘긴 요청만
    5초에 한 번 `/perf/req-status` 로 묻고 **지연의 주체를 나눠** 말한다 — 처리 중(서버) / 이미 응답(전송·브라우저) /
    기록 없음(미도달·재시작·밀려남 — **단정하지 않는다**). 상태 조회는 소유자 본인만(admin 은 전부).
  - **개요 물리 서버**: 귀속 순서 = 명시 vCenter → 호스트명 → 서비스태그 → 통합 서버 인벤토리 지정 → **vCenter 가 하나뿐인
    DataCenter**. 그래도 못 붙인 서버는 법인 열에 억지로 넣지 않고 데이터센터별 고정 행(`unplacedByDatacenter`)으로 센다.
  - ⚠⚠ **범위 계정 롤업은 '걸러서' 만들지 말고 '다시 계산' 한다**(`store.scopedRollups`): `byRegion` 한 행은 그 지역의
    **모든** vCenter 합이고 `global` 은 전 함대 합이다. v2.582 까지 `/overview` 는 존재하지 않는 `r.region` 으로 걸러 빈
    배열을 주고 `global` 을 그대로 내보냈다(범위 계정이 전 함대 수치를 봤다). `/health` 헤더도 같은 기준이다.
    전 함대 값(iDRAC 등록 수·미매핑 전력)은 범위 계정에 null.
  - ⚠⚠ **'바인딩' 과 '결과' 를 다른 시계로 만료시키지 말 것**(`central/logQueries.js`): 바인딩(소유자·vCenter)이 큐잉
    시각, 결과가 결과 시각 기준이라 바인딩이 **먼저** 지워졌고 라우트의 `if (owner && …)` 가 빈 값으로 검사를 건너뛰었다
    (v2.478 IDOR 가드 우회). 결과가 바인딩을 들고, 라우트는 바인딩이 없으면 **거부**(fail-closed). `if (x && …)` 형태의
    권한 검사는 x 가 비는 경로가 곧 우회로다.
  - **숫자 칸 빈 값**: `Number('') === 0` 이 설정 PUT 으로 가면 서버 clamp 가 하한으로 올려 **보존일이 줄고 이력이 지워진다**
    (bm-usage). 서버는 패치에서 빈 값·0(하한>0)을 미지정으로 버리고(`dropUnspecifiedNumbers`), 화면은 이전 값으로 되돌린다.
    **보존일 env 0 = 전부 보관** 계약도 `Number(x) || d` 가 깨고 있었다(`retentionEnv` — 빈 문자열은 미지정).
  - **키 하나 원칙**: 토큰 점검이 표시 이름·id 를 섞어 유령 행을 만들었다 — 엣지의 키는 **수집 서버 id(= 에이전트 이름)**.
    표시 이름은 id 로 접는다(`collectorAlias`).
  - **무인증 거부 감사 로그는 `util/denyAuditGate.js` 하나**: 출처당 1분 한 줄 + 합친 개수. 잠금 발동 줄은 게이트 없이.
  - **엣지 push 0대**: 위임이 정말 0대면 빈 목록으로 중앙을 비우고, 위임은 있는데 스냅샷이 없으면 보내지 않는다(v2.581
    BUG-D 와 같은 판단 — 빈 목록으로 덮으면 재기동 직후 중앙 화면이 빈다).
  - **시간대**: `toLocaleString('ko-KR')`·`getHours()` 류 로컬 getter 도 프로세스 TZ 를 따른다 — 사람이 읽는 시각은
    `util/dayKey.js localStamp`, 파일명은 `fileStamp`. ✅ `vmtrack/diff.js slotKey` 는 v2.586 에 포탈 오프셋으로 옮겼다 —
    KST 호스트에서는 출력이 **바이트 단위로 같고**(9,600시간 대조 0건), UTC 호스트에서만 전환일에 1회 불연속이 생긴다.
  - **응답 본문 캐시와 제자리 수정**: `util/compress.js` 는 응답 객체 **정체성**으로 본문·ETag 를 캐시한다. 모듈 캐시 원소를
    그대로 `res.json` 하고 나중에 제자리에서 고치면 옛 본문이 나간다(provision saved). **캐시 원소를 응답할 때는 사본**.
  - **화면**: JSX 텍스트 노드의 `**` 는 BoldText 를 안 거친다 — `uiText.test.js` 가 스윕한다(문구 모듈 반환값을 plain 으로
    그리는 경우는 호출부를 봐야 해서 스윕이 못 잡는다 — 정직 기록). V4 셸 CSS(`v4.css`·`console.css`)도 uppercase 금지.
    vCenter 카드 본문은 `views/vcCardText.js` 가 상태별로(대기·점검·비활성·연결 실패) 말한다.
  - ⚠ **정직 기록 — 확인하지 못한 것**: 로그 분석의 서비스 저널 경로는 이 컨테이너에 systemd 저널이 없어 **실패 분기만**
    실제로 확인했다(권한·저널 없음·journalctl 없음). 코드 스캔 규칙 118개는 표본이 합성이고 **실제 운영 로그로 맞춰 보지
    못했다** — 첫 실사용에서 '미분류' 탭에 남는 문장을 보고 규칙을 더할 것.

- ⚠⚠ **v2.586 — 문서의 미해결 기록 정리 + 서버 결함 스윕 확정 5건**(사용자 요청 "버그 아키텍처 개선 수정 등의
  업그레이드 작업" · 선택 "문서의 미해결 기록 우선 + 전체 검증". 회귀는 `test/audit2586.test.js`·`healthWord2586`·
  `ipv4_2586`·`vmtrack` · 웹 `consoleData.test.js`):
  - ⚠⚠ **상태 단어 판정은 `storage/healthWord.js` 하나다(웹 `storageNodeText.nodeHealthKind` 가 같은 정규식을 쓰고
    테스트가 두 구현을 대조)**. 수집기 3곳(Isilon·VPLEX·XtremIO SSH)이 `/ok|healthy|connected/` 처럼 **경계 없는 부분
    일치**라 `disconnected` 가 **connected** 로, `Broken`·`Not OK` 가 **ok** 로 읽혀 비정상 노드가 **정상으로 세였다**
    (오류 없이 틀린 값). 판정 순서: unknown 집합 → 부정(`not ok`·`non-healthy`) → 나쁨 단어 → 좋음 단어(단어 경계) →
    그 밖은 나쁨(모르는 단어를 정상으로 칠하지 않는다). 파트장애 `healthStringState` 도 `\b` 로 고정했다.
  - **IPv4 파서는 `util/ipv4.js` 하나다**(6벌 통합). 가장 느슨한 판본(`ipam/scan.js isIpv4` — IPAM 키 검증기)이
    `Number('') === 0` 으로 `'10..1.1'`·`'10.1.1.'`·16진·지수를 **유효 IP 로 받았다**. ⚠ **선행 0 은 예전 전 판본처럼
    10진수로 받는다** — 거부로 바꾸면 저장된 스캔 범위·override 키가 깨진다(초판이 그렇게 만들었다가 svcmon T35 가
    잡았다). 원문 토큰을 접속처로 쓰는 곳은 `numToIp` 로 정규화하거나 `genspec nonCanonicalIp` 처럼 거부한다.
    부수 효과로 ipam settings↔ledger 정적 순환이 사라져 SCC 5 → 4(`arch2579` 상한도 4).
  - **숫자 칸 빈 값 두 곳 더**(v2.583 `dropUnspecifiedNumbers` 와 같은 계열): vCenter 로그 보관(`logs/settings.js` —
    빈 칸이 `0` = **무제한**이 되어 prune·용량 상한이 '저장됨' 과 함께 멈췄다) · 일일 보고(`reports/dailyReport.js` —
    시각 칸을 비우면 발송이 00:00 으로). 판정은 `numOrNull(v) ?? cur` — **명시적 0 만** 값이다.
  - ⚠⚠ **로그 문자열을 맵 키로 쓰면 프로토타입 오염이다**(`loganalysis/engine.js safeKey`·`own`): `[__proto__] …`
    한 줄이 `st.tags['__proto__']` 로 `Object.prototype.n = NaN` 을 만들었다(실측). 실시간 분석은 콘솔 **전 줄**을
    받는다. 예약 이름은 `(이름)` 으로 바꾸고 조회는 자기 속성만(`toString` 같은 상속 함수에 더하지 않게). 엣지 보고
    병합(`mergeState`)도 같은 규칙 — 입력이 JSON 이어도 `__proto__` 는 자기 속성으로 들어온다.
  - **Unity 버전 후보의 성공 조건은 '버전' 이다(모델 아님)**: `accept` 가 모델만 읽어도 참이라 첫 후보(`svc_diag`)가
    모델만 주는 장비에서 뒤 uemcli 후보 둘이 **한 번도 실행되지 않았다**. 모델은 버리지 않고 원문 표본에서 건진다
    (`extra.modelSource`). ⚠ v2.585 '18대 전부 —' 의 원인인지는 **확인하지 못했다**(가설 — 실장비 출력 필요).
  - **사람이 읽는 시각 5곳 더**(v2.583 규약의 누락): 폴더 사용량 메일 제목·수집 줄(시각이 없으면 '지금' 을 지어내던 것도
    `—` 로) · VM 복제 클론/스냅샷 이름 · DB 이전 스크립트 파일명·README · 배포 성공 힌트 · 릴리스 노트 기본 날짜.
  - **`vmtrack slotKey` 는 포탈 오프셋이다** — 위 '시간대' 항목의 별건을 닫았다. **도메인 타일 메타**는 `waitMeta` 로
    `loadState` 판정을 받는다(V4·관제 콘솔 양쪽). 위 v2.509·v2.583·v2.578·v2.579 의 '남은 것' 줄도 함께 정정했다 —
    **문서의 '남아 있다' 는 다음 점검의 첫 후보이고, 고친 뒤에는 그 줄을 반드시 고칠 것**(이번에 4줄이 이미 고쳐진
    결함을 '남아 있다' 로 적고 있었다).
  - ✅ (당시 확인하지 못한 것) `curUser /settings` 가 범위 계정에 함대 전체 `overLimit`·`push.last.records` 를 줄
    수 있다는 스윕 후보는 **v2.589 SEC-2589-02 에 고쳤다**(범위 계정에 null — v2.590 에 이 줄을 정정).

- ⚠⚠ **v2.589 — 5축 병렬 감사 확정분**(사용자 요청 "아키텍처 점검 개선 버그패치 업그레이드 보안점검" · 선택: 병렬 에이전트
  5개 · 전체 검증 · 확정분 전부 수정. 회귀는 `test/audit2589.test.js` 11건 — 변이 검증: 수정 전 코드로 5건 실패 ·
  웹 `components/errorBoxProps.test.js`):
  - ⚠⚠ **인증에 실패한 요청의 이름을 계측 키로 쓰지 말 것**(`routes/central.js` GET 훅 + `central/pullStats.js
    PULL_UNAUTH_KEY`): v2.587 이 막힌 pull 도 세겠다며 `?agent=`/`X-Agent-Name` 을 믿었더니 **토큰 없는 요청 하나로
    실제 엣지의 기록에 실패가 합쳐졌다**(개별 토큰 엣지면 '검증됨' 행이라 지도에 거짓 장애) · 이름 500개로 LRU 가 실제
    기록을 밀어냈다. 버그·보안·아키텍처 **3축이 독립 재현**했다. 인증 실패는 `(인증 실패)` 한 칸 · 상한 초과 때 검증된
    행은 밀지 않는다. v2.570 `ingestReject` 는 이미 `unverified` 로 분리돼 있었는데 GET 계측만 그 규약을 놓쳤다
    (형제 비대칭 — 새 계측기를 만들 때 **인증 실패 경로의 키**를 먼저 정할 것).
  - ⚠⚠ **IPv4 허용 판정은 '정규형만' 이다**(`util/ipv4.js strictIpv4Num`·`cidrMatch`): v2.586 통합에서 빠진 사본 3벌
    (`rma/commands.js targetAllowed`·`security/credentialStore.js hostAllowed`·`rma/settings.js ipAllowed`)이
    `'010.0.0.5'` 를 10.0.0.5 로 허용했는데 실제 접속의 `dns.lookup`(glibc inet_aton)은 **8진수 8.0.0.5** 로 해석한다
    — RMA SSH 명령·볼트 비밀이 허용 대역 밖으로 나갈 수 있었다. 목록 항목(관리자 입력)은 느슨히 읽고, **접속 대상은
    비정규 표기면 거부**한다. ⚠ 손 grep 스윕(v2.586)은 `ipToInt`·`isIpv4` 이름만 봤다 — 이번 테스트는
    `split('.').map(Number)` 형태를 소스에서 금지한다.
  - ⚠ **`ErrorBox` 는 `message`·`error` 둘 다 받는다**(`components/primitives.jsx`): 26곳이 `error=` 로 넘겨 **빈
    '오류:'** 가 떴고 403 권한 안내·업그레이드 중 '잠시 후 다시' 안내까지 함께 사라졌다(v2.398·v2.459 의 단일 지점
    처리가 그 화면들에서 통째로 무력했다). **`.btn`·`.banner` 는 v2.588 까지 CSS 규칙이 없었다**(37·11곳) — 브라우저
    기본 버튼·맨 글자. 둘 다 새 화면에서 계속 쓰이던 클래스라 **수치로는 안 잡히고 스크린샷으로만** 보인다.
  - **svcmon 파일명·버킷 경계는 포탈 오프셋**(`util/dayKey.js portalParts`·`portalMs`) — 로컬 getter 금지(v2.582
    규약의 누락 지점). KST 호스트는 파일명이 한 글자도 바뀌지 않고 UTC 호스트만 전환 시 1회 불연속이 생긴다
    (v2.586 `slotKey` 와 같은 판단). 테스트의 기준 시각 헬퍼도 같은 기준으로 바꿨다(`svcmonAnalyze.test.js L`).
  - **로그 분석 합산에서 `Object.keys(x).length` 를 루프 안에서 세지 말 것** — 168버킷 × 키 700개에서 1,682ms 로
    이벤트 루프를 막았다(A/B 실측 → 65ms). 오래된 버킷의 `http` 도 상위 100개로 줄인다(무인증 404 경로가 들어온다).
  - 그 밖: 통신 지도 수신 행은 **마지막 수신이 가장 늦은 행**(바이트 순 첫 행 금지) · 삭제된 vCenter 명시 지정은 귀속
    아님(`matchedBy.explicitStale`) · `dayKey` 범위 밖 값은 `''` · 통신 점검의 중앙→엣지 호출도 `recordOutbound` ·
    curuser `overLimit`·`push` 는 범위 계정에 null · `VMSERIES_MIN_FREE_GB` 빈 값은 기본 5GB.
  - 의존성: express 4.22.3 · ws 8.21.3(patch, lockfile 만). `--omit=dev` 신규 critical/high 0. dev 전용 잔여에 **vite high**
    가 있다(dev 서버 전용 — 위 의존성 줄의 수용 목록에 없던 이름이라 적어 둔다).
  - ⚠ 정직 기록: 성능 에이전트는 운영 규모(`MOCK_SCALE=3`) 폴링 라우트 p50 ≤ 1ms · 3단 지도 조립기 선형(30×4,000 에서
    14~17ms)으로 **고칠 것이 없다**고 보고했다 — 없는 결함을 만들지 않았다. 확인 못 한 것: 실엣지 규모의 지도 라우트,
    express·ws patch 의 changelog(전량 테스트로만 확인).

- ⚠⚠ **v2.590 — 6축 병렬 감사(2차 점검) 확정분**(사용자 요청 "한번더" = v2.589 와 같은 "아키텍처 점검 개선 버그패치
  업그레이드 보안점검". 회귀는 `test/audit2590.test.js` 27건 — **변이 검증 6/6**: 수정을 하나씩 되돌리면 그 테스트가 실패한다):
  - ⚠⚠ **`requirePerm` 은 역할을 보지 않는다 — 상태 변경 라우트는 `requireRole` 을 먼저**(D1): IPAM 쓰기 7곳
    (`routes/api/ipamExport.js canWrite`)·`/vms/upgrade-tools` 가 `requirePerm('tools')` 뿐이라 **viewer + tools** 가
    주석·override·정책을 바꾸고 게스트 재부팅 유발 작업을 실행할 수 있었다. `docs/AUDIT-2026-06-27.md` 가 'C2 대부분 수정
    확인' 이라 적은 것이 **틀린 기록**이었다(정정). 테스트는 실제 `api` 라우터를 띄워 상태코드 + `requiredRole` 을 본다.
  - ⚠⚠ **`.gitignore` 는 `server/config/*` 기본 차단 + `!*.example.json`**(D4): 파일 단위 열거라 CONFIG-FILES.md 의
    **33개**가 공개 저장소에 올라갈 수 있었고 `vcenter-order.json` 은 이미 추적 중이었다(추적 해제). v2.575 SEC-12 는
    '고침' 으로 분류됐지만 실제로는 남아 있었다. 테스트가 **문서 전수를 `git check-ignore`** 로 고정한다 —
    새 설정 파일은 이제 자동으로 막힌다.
  - ⚠⚠ **위임 '지금 수집' 요청은 claim→ack 다**(P16, `util/collectRequestQueue.js` — 스토리지·SAN·PDU·SAN 사용량 4큐 공용):
    엣지가 인출하는 순간 지우면 고RTT 회선에서 응답이 유실돼도 '처리됨' 으로 보였다. 결과 push 가 도착하면 `ack`,
    시한 안에 없으면 1회 재인출, 그래도 없으면 폐기하고 `lastDropped` 로 **밝힌다**. 인출 전 수집분(1분 여유)으로는 완료
    처리하지 않는다. **새 위임 큐는 이 팩토리를 쓸 것**(CLAUDE.md 가 v2.290 부터 적은 규약의 네 번째 누락이었다).
  - ⚠⚠ **백업 변경 감시는 상태 파일을 설정으로 보지 않는다**(P1, `backup/service.js isRuntimeStateFile`·`settingsFingerprint`):
    엣지 push·폴러가 쓰는 파일에도 반응해 같은 내용의 change 백업이 보관 슬롯을 채우고 **정기·수동 백업을 지웠다**(엣지가
    많으면 반대로 디바운스가 계속 초기화돼 실제 설정 변경 백업이 한 번도 안 생겼다). 지문이 같으면 생략 · 자동 사유
    (change·startup)는 최대 10개 · 파일명에 사유. ⚠ 8MB 초과 설정 파일은 **조용히 빼지 않고** 결과·번들·화면에 밝힌다(D5).
    복원 전 자동 백업은 설정된 보관 개수를 따른다(P2 — 하드코딩 30 이었다).
  - ⚠⚠ **'못 읽은 값' 은 해소도 정상도 아니다 — 세 곳에서 또 밟았다**:
    · PDU(F5): 장비는 읽혔지만 센서·뱅크 값을 못 읽은 주기를 '정상으로 돌아왔습니다' 로 알렸다. 이제 `readAlertKeys` 로
      **값을 읽은 항목만** 해소 판정하고, 오래(`HOLD_MAX_MS` 6시간) 못 읽으면 알림 없이 끊는다(bmusage 규약과 같다).
    · SAN(F3): `porterrshow` 의 k/m/g 축약 카운터는 **반올림값**이라 `1.2m → 1.2m` 이 '신규 0 — 정상' 이 됐다. 파서가
      `_approx` 를 싣고 포트 행 `errApprox`·`framesApprox` → 기준선 `_approx` → 판정은 **증분 보류(unknown)**, 처리량은
      `fpsHeld:'approx'`. 누적값 표시는 그대로다(누적은 맞다).
    · SAN(F4): REST 스위치 스냅샷은 섹션 키가 달라(`stats`·`media`) 월간 점검이 **이미 받은 광량·에러를 보지 않고**
      '명령이 없거나 권한이 없다' 는 틀린 조치를 줬다(−15.2 dBm 포트가 있는데 종합 '정상(일부 미확인)'). 판정 쪽
      `restHealthSections` 가 SSH 키로 맞추고(구버전 엣지 스냅샷도 고쳐진다) REST 가 조회하지 않는 항목은 그렇게 말한다.
      ⚠ 점검 문구의 **백틱 6곳**도 함께 뺐다(서버 문자열이 BoldText 로 그려진다 — 웹 스윕이 못 보는 자리).
  - **추이 carry-in**(P3·P4·P5): 게스트 디스크는 조회 기간 안에 변화가 없으면 파티션·선이 사라졌다(diff 저장의 이면) →
    기간 시작 전 마지막 행을 `carried:true` 로 싣는다. vmtrack DS 는 1GB 미만씩 늘면 기준이 첫 관측에 고정돼 차트가
    실제에서 계속 벌어졌다 → 비교 기준을 **series 의 마지막 값**으로. prune 은 DS 별 마지막 행(`MAX(rowid)`)을 남긴다.
  - **만료 없는 대기**(P11): 인출하는 엣지가 없는 ping·로그 연합 조회 요청이 영원히 '대기 중' 이었다 → `expired`
    (ping 90초·로그 60초) + 화면이 **'엣지가 가져가지 않았다' 와 '결과가 오지 않았다'** 를 나눠 말한다. 중앙 직접 수집
    vCenter 의 ping 은 엣지 큐에 넣지 않는다(가져갈 엣지가 없다).
  - **svcmon push**(D2): 전 메타를 첫 청크에 몰아 항목 약 5,500개 이상이면 **매 주기 413 · 영원히 needMeta** 였고,
    413 재시도는 뒷부분 행을 오류 없이 버렸다 → `splitSvcmonChunks` 가 메타를 청크마다 나누고 413 이면 스냅샷 전체를
    다시 나눈다. `/api/central/svcmon-report` BIG_JSON 등록. ⚠ 로그 문구를 바꾸면 **로그 분석 카탈로그의 probe 도**
    바꿀 것(`logAnalysis2583` 이 잡았다 — 이번에 실제로 깨졌다).
  - 그 밖: LLM URL SSRF 검사(D6) · 로그 분석 붙여넣기 BIG_JSON 게이트 등록 · 전원꺼짐 점검이 수집 대기·연결 실패 vCenter 의
    'VM 0개' 를 전부 꺼짐으로 세던 것(P6) · VM 복제 일일 스케줄 포탈 오프셋(P8) · 스토리지 보존일 env 출처(P9) · 로그 DB
    크기에 -wal · VACUUM 뒤 체크포인트(P10) · 같은 수집 시각 용량 표본 이중 계수(P12) · 볼트 사용 기록 종료 flush(P13) ·
    업그레이드 체크포인트 하위 디렉터리(P14) · 원시/롤업 보존일 분리 prune(P15) · RMA outbox 가 보내는 중 추가분을 지우던
    것(P17) · DB 점검 quick_check 가 512MB 초과 파일에서 루프를 막던 것 → 생략하고 밝힌다 + 동시 점검 가드(P7) ·
    Horizon 이름 목록 절단 시 전체 사용자 **하한값**(F8) · Isilon 경보 절단·이벤트 절 부재(F10) · 베어메탈 NIC·HBA 사용률
    방향별 최대(F9 — rx+tx 합을 한 방향 속도로 나눠 최대 2배) · `/proc/stat` guest 이중 계수(F11) · HAProxy 백업 파일명(D9).
  - ⚠⚠ **인증 실패 정지 가드가 vCenter·iDRAC·NSX 에 없었다 — 가장 많이 로그인하는 수집기였다**(수집기 축 F1 high ·
    `vcenter/restClient.js vcAuthGuard`·`idrac/poller.js`·`nsx/client.js` + SSH 5종. 상세·남은 것은 `server/CLAUDE.md`):
    server/CLAUDE.md 가 v2.541 에 '아직 가드가 없다' 고 적은 목록에 **이 셋은 들어 있지도 않았다**. 28개 vCenter 계정이
    30초마다 로그인하므로 비밀번호가 바뀐 구간에 **서비스 계정이 잠긴다**. 회귀 테스트는 가짜 vCenter(SOAP
    InvalidLogin + REST 401)·Redfish·NSX·ssh2 서버로 **실제 로그인 시도 수**를 센다(다음 주기 0회 · 자격증명 변경 시
    재개 · 수동 실행은 시도 · 연결 거부는 멈추지 않음). 변이 14종 중 13종 검출(나머지 1종은 문구 기반 이중 방어).
    · 함께 드러난 결함: `redfish.get` 의 401 문구에 숫자가 없어 bmusage 가 **401 을 '연결 불가' 로 분류**했다.
  - **vCenter 수집 데드라인이 세션을 실제로 끊는다**(docs F7 — v2.417 규약의 vCenter 누락. PERF-AUDIT-2026-09-13 §4 미해결):
    `store.collectWithDeadline` 이 AbortController 로 abort 하고 SOAP·REST 요청 신호는 `AbortSignal.any([건별 시한,
    외부 신호])` 다. 예전 `Promise.race` 는 결과만 버리고 남은 SOAP 왕복을 계속해 다음 주기가 같은 vCenter 에 두 번째
    세션을 열었다. 로그아웃은 외부 신호를 무시하고 끝까지 정리한다. 테스트가 서버 쪽 소켓이 약 300ms 에 끊기는 것을 본다.
  - **iDRAC 센서 실패가 '표본 0' 으로 숨던 것**(F7): `fetchSensors` 가 모든 실패를 삼켜 v2.493 센서 진단·v2.548 팬 컬렉션
    실패 표시가 도달 불가였다 → Chassis 루트 실패는 던지고 Thermal 전부 실패면 `thermalOk:false` + `sensorError`.
  - **SAN '헬스 경보 없음' 은 상태를 읽었을 때만**(F6): 못 읽으면 `health.alerts` 가 0 이 아니라 null 이고 KPI 가
    '헬스 상태 미확인 N대' 를 말한다(REST 는 상태를 조회하지 않아 **언제나** 0 이었다).
  - **웹 전수(159경로 × 1440/400 · admin·operator·viewer, 약 400회 로드) 확정 8건**:
    · ⚠⚠ **W1 폴러 상태의 `lastRun`·`lastCheck` 는 `{ at, … }` 객체다**(metrics·ipscan·gpu·upgrade) — `health/services.js` 가
      숫자로 빼 `최근 NaN분 전` 이었고, **`NaN > 30분` 이 항상 거짓이라 지표 샘플러가 멈춰도 '정상'** 이었다(`atOf`).
      새 상태 헬퍼를 소비할 때 **모양을 먼저 확인할 것**.
    · ⚠⚠ **W2·W3 관리자 전용 조회 실패를 삼키면 거짓 초록·거짓 결함이 된다**: 긴급중단 화면은 operator 가 상태를 못 읽어
      **전 수집이 멈춘 상태에서 '🟢 정상 — 수집 동작 중'** 을 봤다(이제 '❔ 확인하지 못했습니다' + AccessDenied). DS 사용량
      'DataCenter별' 은 법인 목록 403 을 삼켜 **전부 '⚠ 법인 미지정'**(설정 결함처럼 읽힌다) → '법인 정보를 읽지 못함' + 사유 배너.
      `.catch(() => {})` 로 끝나는 관리자 전용 조회를 새로 만들지 말 것 — **'못 읽음' 을 기본값(비활성·미지정)으로 칠하는 것**이다.
    · W4·W5·W6·W7 400px: 메일 설정 표 772px(`STable minWidth`) · `.cols-2/.cols-3` 좁은 폭 트랙 `minmax(0,1fr)`(v2.576
      `.vc-grid` 와 같은 결함 — 2화면) · IPAM 도구줄 579px + 세로 글자 버튼 · 서버 분석·네트워크 체크·vCenter 포트 버튼 행 wrap ·
      3D 토폴로지 `flex:none` · 인사이트 카드 `minWidth:0` · 알람 핫스팟 2열 고정 · 디스크 트렌드 `minmax(min(380px,100%),1fr)` ·
      특수 기능 카테고리 오른쪽 패널이 **폭 2px 로 사라지던 것**(`.toolcat-grid` 좁은 폭 1열 — 넘침 0 이라 수치로는 안 잡혔다).
    · W8 NIC 속도·모델 '대상' 이 **수집된 행 수**라 `대상 0 · 수집됨 0 · 미수집 204` 로 스스로 모순 → `collected + missing`
      (필터 버튼의 행 수는 `rowCount`).
  - **런타임·의존성**(15분 장시간 실행 · 운영 규모 `MOCK_SCALE=3` · 힙 스냅샷 비교 — **누수 없음**(9분 +0.2MB), `.db` 핸들
    47 고정): ⚠ **30초마다 `store.refresh` 에서 200~360ms 정지** 원인은 `ledgerSignature` 의 문자 단위 djb2 JS 루프였다
    (내용이 그대로여도 매 틱 전량) → 네이티브 sha1(43ms → 13~26ms). 더 줄이려면 '수집 변동 없는 틱은 syncLedger 생략' 이
    있지만 외부 ipam.db 리더의 신선도 계약을 바꾸므로 **사용자 결정 사항**이다(측정하지 않았다). ⚠ **CI 는 root 를 audit 하지
    않는다** — root `concurrently` 9.2.1 이 `shell-quote` critical 2 를 핀하고 있었고 아무도 몰랐다(9.2.4 로 0). 새 dev
    도구를 root 에 넣으면 `npm audit`(root)도 볼 것. 범위 안 전이 업데이트는 사본에서 테스트·빌드·Chromium A/B 로 확인 후 적용했다
    (three 0.184→0.186 은 semver 를 따르지 않는다 — 3D 화면은 1회 렌더 확인까지만). `ldapjs`(AD 로그인)는 상류가 **decommissioned**
    로 표시했다(정보 — 보안 수정이 더 나오지 않는다).
  - ⚠ **API 문서 생성기는 '선언 줄 끝의 주석 + 다음 줄 핸들러' 를 게이트로 읽는다** — 이번에 `async` 가 '뜻 모르는 게이트' 로
    실렸다. 라우트 선언에 주석을 붙이려면 **선언 위 줄**에 둘 것.
  - 문서: 이미 고친 것을 '아직'·'후속' 으로 적은 줄 2개 정정 · AUDIT-2026-09-21 표 누락(BUG-17·18·21)·SEC-12 분류 정정 ·
    문서의 원시 NUL 바이트 2개 제거(grep 이 문서를 바이너리로 취급했다).
  - ⚠⚠ **테스트용 SSH 호스트 키에 `ssh2.utils.generateKeyPairSync('ed25519')` 를 쓰지 말 것**(v2.590 **릴리스 CI 가 이것으로
    실패했다** — PR CI·로컬은 통과): ssh2 1.17.0 의 그 생성기는 **자기 파서가 거부하는 키**(`Malformed OpenSSH private key`)를
    **5,000회 중 26회(0.52%)** 만든다(실측 재현). `authStop2590` 은 서버를 4개 띄워 실행당 약 **2.1%** 였다. Node
    `crypto.generateKeyPairSync('ec', {namedCurve:'prime256v1'})` 의 **SEC1 PEM** 은 5,000회 0회다(`credentials`·
    `sanSwitchTest2421` 은 RSA PKCS1 PEM — 역시 안전). 제품 코드는 이 생성기를 쓰지 않는다(grep 0건).

- ⚠⚠ **v2.591 — 7축 병렬 감사(3차 점검) 확정분**(사용자 요청 "한번더" = v2.589·v2.590 과 같은 "아키텍처 점검 개선 버그패치
  업그레이드 보안점검" · 같은 릴리스에 "데이터 흐름 지도 메인 연결 만들어줘". 회귀는 `test/audit2591.test.js` 33건 — **변이 검증 21/21**
  (수정을 하나씩 되돌리면 그 테스트가 실패한다) + `test/authStop2591.test.js` 24건(변이 24종 중 23종) ·
  웹 `consoleData.test.js`·`dataFlow.test.js`·`collectDropText.test.js`·`emptyInvText.test.js`):
  - ⚠⚠ **v2.590 P16 claim→ack 큐는 두 시계를 비교하고 있었다 — 기준선은 '엣지가 보낸 마지막 collectedAt' 이다**
    (`util/collectRequestQueue.js`, R-Q1·PR-3): 완료 판정이 `collectedAt(엣지 시계) >= takenAt(중앙 시계)` 라 엣지 시계가
    60초 넘게 늦으면 요청마다 장비를 두 번 수집하고 결국 조용히 폐기했다. 이제 인출 시점에 **그 장비의 마지막 collectedAt**
    을 기준선으로 잡고 **그보다 새 수집**만 완료로 본다(시계를 섞지 않는다). 중앙 재시작 직후에는 보관 중인 엣지 스냅샷의
    수집 시각(`baseOf` — 엣지 수신 모듈이 `set*BaseResolver` 로 등록. 순환 import 를 피하려고 주입한다)이 기준선이다.
    · **인출은 엣지 처리량만큼**(`TAKE_MAX` 20 — 엣지 설정 pull 이 20대만 처리한다). 넘겨 인출하면 나머지가 시도 없이 시한을 먹었다.
    · **시한은 개수에 비례**(`ackMs + n × perItemMs`, perItem = 그 도구의 장비 시한) — 순차 수집 5대 × 3분이 10분 시한을 넘겼다.
    · 폐기는 `drops`(최근 20)로 남고 목록 라우트 3종이 `collectDrops` 로 싣는다 — 화면이 '결과 없이 폐기됨(수집됐다는 뜻이
      아니다)' 를 말한다(`web/src/views/tools/collectDropText.js`). v2.590 은 `lastDropped` 를 만들고 **아무 데도 노출하지 않았다**.
  - ⚠⚠ **수신 집계의 이름은 인증된 agent 가 먼저다**(`routes/central.js` POST 훅 · `central/ingestStats.js`, PR-1·PR-2):
    본문 `agent` 를 그대로 Map 키로 써서 ① 인증된 엣지 하나가 긴 문자열로 중앙 메모리를 밀어 올렸고(데이터 흐름 지도가 10초 정지
    뒤 500) ② 개별 토큰 엣지도 '(unknown)'·남의 이름으로 그려졌다. 개별 토큰이면 `auth.agent`, 공유 토큰이면 주장된 이름을
    64자로 자르고 `verified:false`. 라우트별 요약은 `res.locals.ingestSummary` 로 넘긴다(라우트가 recordIngest 를 두 번 부르지 않게).
    v2.589 GET 계측(`PULL_UNAUTH_KEY`)과 같은 판단의 POST 쪽 누락이었다.
  - **본문 파서 413·400 도 거부 기록에 남긴다**(`index.js` 전역 오류 처리기 → `recordReject`, `too-large` 종류 — PR-6).
    '보냈는데 막혔다' 가 중앙 어디에도 안 보이던 경로다. 위임 워커 3종(ping·capture·bmstor)은 **HTTP 오류 응답**도
    `_last` + 콘솔에 남긴다(`httpFail`·`postResult` — v2.574 IMP-07 은 catch 경로만 고쳤다, PR-5). 설정 pull 6종·capacityPush 의
    403 도 콘솔에 남긴다(`util/logThrottle.js createChangeLogger` — 같은 사유는 10분에 1줄, PR-7).
  - **svcmon 메타 구멍**(PR-4): sig 가 같으면 메타를 다시 요청하지 않아, 청크 유실로 일부 행의 메타가 비면 영원히 비었다 —
    행 중 메타 없는 것이 하나라도 있으면 `needMeta`.
  - ⚠⚠ **'못 읽은 값' 을 정상·0 으로 칠하지 않는다 — 이번에도 네 곳**:
    · 개요 물리 서버(C4): `physical`(iDRAC 대수·코어·메모리)이 범위 계정에도 **함대 전체 값**이었다(같은 화면이 70대와 9대를
      동시에 말했다). `serversByCorp(…, { onAttributed })` 로 **같은 귀속 판정**을 받아 허용 vCenter 귀속 서버만 다시 집계한다
      (판정을 호출부에 복제하지 말 것). `matchedBy` 는 범위 계정에 null, `disabled` 는 범위 안에서 다시 센다.
    · V4·관제 콘솔 SAN(C9)·스토리지(P2): 수집 실패 스냅샷의 `ports`·`capacity` 는 emptySnapshot 초기값(0)이다 — 초록 '0/0'·
      '0.0 TB · 노드 0' 이 됐다. 실패는 `failed` 로 따로 세고(`sanTotals.failed`) 용량은 전체가 양수일 때만 싣는다.
    · 데이터 흐름 '내부 수집'(C1): 최상위 `{at, ok:false, reason}` 모양(selfRegister·pdu push)을 못 봐 실패가 초록이었다.
      ISO `generatedAt` 도 읽는다(⚠ 숫자 문자열은 Date.parse 에 넘기지 않는다 — v2.562).
    · 빈 인벤토리(C8): `storeStatus` 의 vCenter 별 호스트·VM 이 **항상 null** 이었고 웹이 0 으로 합산해 '빈 vCenter — 이상이
      아닙니다' 로 **확신 판정**했다. 스냅샷 원소로 세고, 하나라도 모르면 판정 보류(⑨).
  - **epoch ms 숫자를 Date.parse 에 넘기지 말 것**(C2, `consoleData.tsMs`): 스토리지 `collectedAt` 은 숫자인데 `ageText` 가
    `Date.parse` 만 받아 방금 수집한 장비가 '—'(미수집)였고 정렬도 무효였다.
  - **물리 메모리 'GB' 는 vCenter 카드와 같은 이진 단위**(C6): vCenter 의 'GB' 는 실제로 GiB 인데 물리는 10진으로 바꿔 같은
    카드의 두 값이 7.4% 어긋났다(주석은 '같은 단위' 라 적었다 — 반대였다).
  - **VM 상세 ping 은 만료를 볼 때까지 폴링한다**(C7): 웹이 33초에 폴링을 끊어 서버의 90초 `expired`(v2.590 P11)를 볼 수 없었다.
    전부 끝난 상태(up·down·error·expired)가 되면 멈추고 최대 2분. 요청 직후의 `unknown` 은 15초 동안 '확인 중' 이다.
  - ⚠⚠ **lifecycle 축(21분 장시간 실측 · 누수 없음) 확정분**:
    · 스토리지 단건 수집(L1)은 같은 장비가 수집 중이면 **새 세션을 열지 않는다**(SAN·PDU 는 이미 그랬다 — 형제 비대칭).
      라우트는 409 `busy`. 예전 주석 '1대 한정이라 안전' 은 틀렸다(같은 어레이에 세션 2개 · 옛 결과가 새 스냅샷을 덮음).
    · ⚠⚠ **setInterval/setTimeout 은 24.8일(2^31−1ms)을 넘으면 1ms 가 된다**(L2·L3): 백업 '매 30일' 이 3초 만에 보관 슬롯
      30개를 같은 내용으로 교체했고, 업그레이드 확인 주기 43,200분이 2초에 원격 확인 1,331회를 냈다. 긴 주기는
      `util/longTimer.js every()`(조각 타이머) · 업그레이드 주기는 1분~7일 클램프 + tick 재진입 가드. **사용자가 정하는 주기를
      setInterval 에 넣을 때는 상한을 먼저 볼 것.**
    · 자동 백업 성공이 '건너뜀' 으로 기록됐다(L5 — v2.590 회귀): `createBackup` 의 `skipped` 는 성공에서도 **배열**(D5)인데
      `if (m.skipped)` 로 판정했다 → lastRun 이 영원히 비고 서비스 점검이 '백업 없음'. 생략은 `m.skipped === true` 뿐.
    · 호스트 접근 자동 되돌림(L6): 확정이 진행 중이면 revert 가 busy `{ok:false}` 를 **반환**(throw 아님)해 조용히 버려졌다 —
      pending 이 남아 있으면 2초 뒤 다시 본다.
    · svcmon CSV 종료 flush(L7): 스트림이 없으면 대기 행을 버렸고(첫 flush 전 100행 → 파일 없음), 있으면 write 직후 exit 해
      백프레셔 조각이 잘렸다(60,000행 → 573행). 스트림이 없으면 동기로 붙이고, 정상 종료는 `closeCsvLogAsync` 로 finish 를 기다린다.
    · `central-fleet.json`(L8) 주기 저장이 대상 파일 직접 쓰기였다 — tmp + rename, 쓰는 중 종료도 동기 원자 flush.
    · 기동 스태거 전 reschedule(L9)이 만든 interval 이 start* 에서 고아가 됐다(metrics·gpu-guest·ipscan) — start* 가 먼저 지운다.
    · SAN 사용량·베어메탈 사용률·HAProxy 경로 점검 폴러(L10)에 설정 변경 리스너가 없어 주기를 줄여도 옛 주기(최대 6시간)가
      지나야 먹었다(v2.409 규약의 누락 — vmseries·curuser 는 있었다).
  - ⚠⚠ **보안 축**: ChatOps(S1)가 `inv.*` 권한 없이 원본 VM 객체·호스트·DS·경보 이름을 줬다 — v2.583 `/search/nl` 게이트의
    형제 누락. 결과 종류→권한 표는 `llm/nlSearch.js NL_ENTITY_PERM` **하나**가 소유하고 두 곳이 쓴다(표가 두 벌이면 한쪽에만
    종류가 는다). 권한 없는 종류는 `search.withheld` 로 밝히고, 컨텍스트의 이름은 '(권한 없음 — 이름 생략)' 이다(개수는 대시보드 수준).
    로그 분석 붙여넣기(S2)가 이벤트 루프를 24초 멈췄다 — 템플릿 정규식의 무제한 앞보기(`(?=[\w.-]*\d)`)가 단어 경계마다 끝까지
    훑어 O(n²) 였다(`{0,80}` 로 묶어 4,000자 23ms → 2.5ms, 결과 동일). 분석 루프도 줄 수만이 아니라 **시간(25ms)** 으로 양보한다.
    **정규식에 무제한 `[…]*` 앞보기를 쓰지 말 것** — 경계마다 재시작하는 패턴이면 곧 초선형이다.
  - 회귀 방지 기록: `R-B1` 실제 설정 파일 2개(`svcmon-log.json`·`agent-assignments.json`)가 v2.590 에 '상태 파일' 로 분류돼
    편집해도 변경 백업이 안 생겼다(`SETTINGS_NOT_STATE`) · `R-D1` 정합성 점검을 생략한 DB 를 '정상' KPI 로 셌다(`uncheckedCount`) ·
    `R-G1` 게스트 디스크 carry-in 이 **제거된 파티션**을 되살려 '축소 후보(safe)' 를 냈다(`currentPartPaths` → `removed`) ·
    `R-H1` 지표 샘플러 점검이 주기 30분 초과 설정에서 거짓 warn · `R-P1` 점검중(maintenance) 위임 vCenter 를 ping 이 '직접 수집' 으로 오판.
  - ⚠⚠ **packaging 축**(게시된 v2.590 자산으로 재현):
    · **Windows 패키지가 `DEFAULT_ADMIN_PASSWORD=admin123` 을 배포했다**(P1 high) — 리눅스는 2026-06-27 H4 에 고쳤는데 Windows
      예제만 남았다(형제 비대칭). 인바운드 4000 을 여는 수집기라 정당한 관리자보다 먼저 로그인한 사람이 자기 OTP 를 등록해
      계정을 가져갈 수 있었다. 예제는 주석 처리한 빈 값이고 `config.js` 기본값도 `''` 다(ENV.md 에 그대로 실린다).
    · **Windows 빌드가 빌드 머신의 `server/config` 를 통째로 담았다**(P2) — 게시된 zip 에 CI 의 `auth-secret`·`audit.ndjson`·
      내부 IP 가 있었다. CONFIG_DIR 없이 앱 폴더에서 실행하면 그 공개 키로 세션 토큰을 위조할 수 있다. offline 빌드의 L-9
      정리와 같은 `find` 를 넣었다. **새 패키지 빌드 스크립트를 만들면 이 정리부터 복사할 것.**
    · push 경로의 `X-Bundle-Sha256` 은 **자기신고 해시**다(P6) — 손상·잘림만 잡고 토큰 탈취·중간자는 못 막는다. 주석·
      server/CLAUDE.md 의 과장된 주장을 정정했다(진짜 무결성은 수신측 키 서명 — 별건).
    · in-app 업그레이드가 **하드링크를 버리고 모드를 0644 로** 썼다(P4 — `sshcrypto.node` 소실 → ssh2 가 JS 폴백). 하드링크는
      앞서 나온 대상의 사본, 실행 비트만 옮긴다. ⚠ **심링크는 계속 건너뛴다** — 심링크 뒤에 그 아래 경로의 파일이 오면
      `path.resolve` 검사를 통과한 채 스테이징 밖에 쓴다(zip slip 의 심링크 변형).
    · 스테이징 쓰기 실패가 `.new.<ts>` 를 남겨 자동 적용 재시도마다 디스크 부족이 악화됐다(P7) · install.sh(초)와 in-app(ms)
      백업 시각을 그대로 비교해 가장 최근 수동 재설치 백업이 먼저 지워졌다(P8 — 11자리 미만은 초로 본다) · 오프라인
      패키지에 `otp-enroll.sh` 가 없어 문서의 잠금 복구 도구가 설치되지 않았다(P5).
  - **데이터 흐름 지도 MAIN 연결**(`dataFlowLayout.js mainSummary·edgeDirections` + `DataFlow.jsx`, 사용자 요청 "데이터 흐름
    지도 메인 연결 만들어줘" — 선택: **데이터 방향** · 전체 검증 · v2.591 에 함께):
    · 방향은 **데이터가 가는 쪽**이다 — 엣지 → 메인 = push·결과 회신·**메인이 가져옴(cpull)**, 메인 → 엣지 = 설정·자료 pull·
      작업 인출·메인이 보냄(cpush). 시안은 cpull 을 '메인 → 엣지' 에 두었는데 사용자가 고른 기준으로 옮겼다. 엣지 카드의
      '↑ 올림 · ↓ 가져감 · ⇄ 중앙 호출' 은 **요청한 쪽** 기준이라 축이 다르다 — 범례가 그 차이를 말한다(합치지 말 것).
    · 선 색 = 그 방향 연결 중 가장 나쁜 상태, **기록이 없으면 회색 점선**(정상 아님). 판정은 `edgeDirections` 하나이고 카드·선·
      상세 표가 같은 값을 쓴다. `UP_KINDS ∪ DOWN_KINDS` 는 서버 KINDS 6종과 같아야 한다(테스트 고정 — 종류를 늘리면 여기도).
    · 엣지는 **2열**이다. 오른쪽 열은 곧은 선, 왼쪽 열은 열 사이 통로(NEAR·FAR)로 내려가 **그 카드 아래 행 간격**을 지난다 —
      테스트가 1·7·8·28곳에서 선이 어떤 카드도 가로지르지 않음과 통로 세로선이 겹치지 않음을 선분 단위로 고정한다.
      ⚠ MAIN 카드는 **마지막 행 아래 간격까지** 내려와야 한다 — 자체 테스트가 잡았다(빼면 마지막 행 왼쪽 선이 허공에 꽂혔다).
    · ⚠ flex 안의 점(`Dot`)에 `flexShrink:0` 이 없으면 좁은 칸에서 **세로 막대로 찌그러진다**(v2.591 스크린샷 판독에서 발견 —
      수치로는 안 잡혔다). MAIN 카드 칸은 '전' 을 뺀 짧은 표기(`12초`)이고 열 머리가 '경과' 다.
    · ⚠ 정직 기록: Chromium 검증은 **실제 경로 목록 + 합성 엣지 1·8·28곳**(route 가로채기)로 했다 — 실엣지 규모의 실제
      링크 분포는 보지 못했다.
  - ⚠⚠ **인증 실패 정지 가드 확장**(authguard-rest 축 F1~F7 + R-N1·R-BM1·R-BM2, 상세는 `server/CLAUDE.md` 'v2.541' 절 — 회귀
    `test/authStop2591.test.js` 24건이 가짜 vCenter·Redfish·SSH·SMTP 로 **실제 로그인 시도 수**를 센다): vCenter 보조 수집기 7종이
    주 폴러 정지를 **읽기만** 하고 · 게스트 계정 거부는 vCenter 거부가 **아니며** · 여러 대상을 같은 계정으로 도는 조사는
    **회로 차단기**(연속 3회) · iDRAC 대역 스캔·SMTP·네트워크 모니터도 멈춘다. ⚠ v2.590 이 '가드 없음' 목록에 넣은 `metrics` 는
    오탐이었다(스냅샷만 읽는다) — 목록을 쓸 때 **로그인 호출이 실제로 있는지 import 부터** 볼 것.
  - **iDRAC 인증 캐시**(L4, `idrac/redfish.js`): 512 **FIFO** 라 대상이 그보다 많으면 순차 폴링에서 전부 밀려났고, 세션 전용 iDRAC 에
    매 주기 새 세션을 만들고 지우지 않았다(재현: 600대 → 회차마다 600개). **LRU**(조회 성공도 뒤로) · 상한 `IDRAC_AUTH_CACHE_MAX`
    기본 4096 · 밀려나거나 바뀐 세션은 **DELETE**. ⚠ 크기 상한이 있는 캐시는 **등록 규모와 비교해** 정할 것(v2.503 snapCache ·
    v2.581 vmperf 와 같은 교훈의 네 번째).
  - **RMA 결과 회신**(PR-9): `resilientFetch` 는 비-2xx 를 throw 하지 않는다 — `.catch` 만 두면 413·403 이 무음이다(형제 워커 3종은
    v2.591 PR-5 가 고쳤다). `/api/central/rma-result` 도 BIG_JSON 에 등록했다. **`resilientFetch` 결과는 `r.ok` 를 볼 것.**

- ⚠⚠ **v2.593 — 7축 병렬 감사(4차 점검) 확정분**(사용자 요청 "아키텍처 점검, 개선, 버그 개선, 튜닝, 업그레이드 찾아서 진행, 문서화" ·
  선택: 병렬 에이전트 7축 · 전체 검증 · 범위 안 patch/minor 만. 발견 30 = 확정 22 · 가능성 5 · 반증 3, 고침 23. 회귀는
  `test/audit2593.test.js` 17건 — **변이 검증 18/18**(고친 파일을 하나씩 되돌리면 해당 테스트가 실패한다). 상세 `docs/AUDIT-2026-09-24.md`):
  - ⚠⚠ **세션을 만드는 캐시는 키마다 생성을 한 번으로 묶는다**(`idrac/redfish.js SESSION_INFLIGHT`, R2593-01 — v2.591 L4 의 회귀):
    같은 iDRAC 에 여러 수집(폴러·bmusage·파트장애)이 동시에 캐시를 놓치면 각자 세션을 만들고, 뒤 요청의 `touchAuthCache` 가
    앞 요청의 세션을 DELETE 해 앞 요청이 **거짓 401** 을 받았다 — 그 401 한 번이 v2.590 authGuard 로 **멀쩡한 서버의 주기 수집을
    멈춘다**. 진행 중인 생성을 공유하고, 캐시 토큰의 401 은 그 사이 바뀐 새 토큰으로 한 번 더 본다. **세션을 지우는 캐시를
    만들 때는 '그 세션을 지금 쓰는 요청이 있는가' 를 먼저 답할 것.**
  - ⚠⚠ **압축 해제 상한은 '해제된 스트림' 이 아니라 '만들어지는 사본' 까지 센다**(`upgrade/archive.js parseTar`, R2593-02 —
    v2.591 P4 의 회귀): 하드링크는 헤더 크기가 0 이라 gunzip `maxOutputLength` 가 원본을 한 번만 센다 — 20KB tgz 가 1.22GB 로
    풀렸다. 사본을 만드는 **동안** 누적 크기·개수를 센다(v2.488 L-1 · v2.577 의 연장). 복사로 늘어나는 모든 전개에 같은 규칙.
  - **폐기는 시한 초과만이 아니다**(`util/collectRequestQueue.js`, R2593-03): 한 번도 인출되지 않은 채 TTL 이 지난 요청이 drops 없이
    사라졌다 — 엣지가 꺼져 있을 때(가장 흔한 경우)가 화면에 안 보였다. 사유 `untaken`·`requeued-expired`·`no-result` 를 나눠 싣고
    `collectDropText` 가 조치(엣지 상태를 보라 / 장비 수집 오류를 보라)를 나눠 말한다.
  - **계측 상한의 '검증된 행 보호' 는 POST·GET 둘 다**(`central/ingestStats.js`, R2593-04 — v2.589 pullStats 의 형제 누락).
  - ⚠ **카드가 adminOnly 여도 API 는 아니다 — 주소는 역할로 가린다**(`routes/api/relaytopo.js maskTopology`, AUTHZ-01):
    `/tools/relaytopo` 가 tools 권한(operator 기본 보유)으로 전 사이트 IP·SSH 계정명을 줬다. 비-admin 은 주소·계정을 비우고
    `addressHidden`·`issueCount`(점검 문구에 주소가 들어가 개수만)로 밝힌다. **`export` 를 라우트 등록 함수 안에 두지 말 것** —
    이번에 그렇게 넣었다가 모듈 전체가 SyntaxError 가 됐다(`node --check` 는 잡지 못했고 테스트가 잡았다).
  - **대리 도달성 확인은 '그 화면이 보내는 값' 으로 좁힌다**(`/tools/ip-ping`, AUTHZ-02): 범위만 보고 IP 는 무엇이든 받았다 —
    그 vCenter VM 에서 수집된 IP 만 받고 뺀 개수(`rejected`)를 밝힌다.
  - **ack 는 성공해야 '적용 완료' 다**(`agent/svcmonConfigPull.js`, EDGE-1): ack 전에 appliedSig 를 세워 ack 한 번 유실이 중앙 배정을
    **영원히 pending** 으로 만들었다(다음 pull 이 unchanged 라 다시 ack 하지 않는다). ⚠ `resilientFetch` 는 비-2xx 를 throw 하지
    않는다 — 결과의 `r.ok` 를 볼 것(v2.591 PR-9 의 형제 두 곳 `agent/scanner.js`·`idracScanWorker.js` 도 이번에 상태에 실었다).
  - **'못 읽은 값' 을 0 으로 — 이번엔 REST 스토리지 5종과 GPU**(DATA-01·02·04): `Number(x) || 0` 이 사용량 결측을 0 으로 만들었다
    (v2.561 은 SSH 적재 지점만 고쳤다 — **수집기 쪽 원천**이 남아 있었다). MIG `utilNA` 는 사용률 null + 플래그로 싣고 호스트 대표값에서
    뺀다. ⚠ 보고된 0 은 값이다 — 테스트가 둘을 모두 고정한다.
  - **분모가 0 인 사용률은 0% 가 아니라 '—'**(Overview, DATA-05) · '준비 중' 도구 주소는 안내를 보인다(UI-01) · 기능 플래그로 꺼진
    탭 주소도 안내를 보인다(UI-02 — ⚠ `isAllowed` 에서 `health` 를 보지 말 것: 그 함수는 health 선언보다 먼저 실행돼 TDZ 가 된다) ·
    상태바는 720px 이하에서 2×2(UI-03).
  - **튜닝**: `listNotes` mtime 캐시(1.9MB 읽기·파싱 23~48ms → 0) — 저장 경로는 캐시를 직접 버린다(같은 ms·같은 크기 저장 대비).
  - **아키텍처**: `util/ping.js` 손 풀 → `poolRun`(concurrency 0 이면 0 워커 — v2.579 ③-b 와 같은 결함) · `upgrade.js cmpVersion` →
    `cmpVersionTuple` · `ipam/scanStore.js` IPv4 사본 → `util/ipv4` · `arch2579` 가 `export … from` edge 도 센다(순환 SCC 는 여전히 4) ·
    CI 가 루트 `npm audit` 도 본다 · dompurify 3.4.16.
  - **남긴 것(판단 필요 — 다음 점검의 첫 후보)**: ① ✅ **DISCONNECTED 호스트가 사용률 분모에만 남는다**(→ v2.594 `store.js usageReadable` 로 고침 — v2.613 에 이 줄을 정정) ② ✅ **30초마다 IPAM 원장 재구성·서명 50~85ms**(→ v2.619 입력 지문 생략으로 고침 · PERF-1 —
    외부 ipam.db 리더 신선도 계약, 사용자 결정) ③ PDU·SAN push 0건 조기 반환(EDGE-3 — v2.583 설계 · ✅ v2.613 EDGE2613-04 에 상태 전용 push 로 고침) ④ ✅ 손으로 쓴 풀 7곳 더(v2.594 에 '결함 아님' 판정 — 목록에서 뺀다)
    (`ping/monitor.js`·`bmstor/collect.js`·`idrac/redfish.js` 2·`idrac/scan.js`·`deployLlm.js` 2·`certMonitor.js` — 호출부가 전부
    고정값·클램프라 잠재) ⑤ 버전 비교 사본 3곳(`bundleSource.js cmp3`·`dlsource.js cmp`·`release-notes.js cmpVersionDesc` — 입력이
    정규식 검증된 값) ⑥ IPv4 류 사본 3곳(`ipam/insights.js`·`netmap.js`·`ledger.js` — /24 기준 문자열이라 IP 파서가 아니다).
  - ⚠ 정직 기록: 실장비(iDRAC 동시 세션 한도·Redfish 세션 DELETE 동작·실 Unity/Isilon 결측 응답·MIG nvidia-smi 출력)로는 확인하지
    못했다 — 전부 가짜 서버·합성 입력 재현이다. 웹 전수(90카드·43설정·206로드)는 UI 축이 목 스택에서 봤다.

- ⚠⚠ **v2.594 — 7축 병렬 감사(5차 점검) 확정분**(사용자 요청 "세번 더 수행" 의 1회차 — 선택은 v2.593 과 같다. 확정 19 · 가능성 5 ·
  반증 5, 고침 22. 회귀는 `test/audit2594.test.js` 16건 — **변이 검증 21/21**. 상세 `docs/AUDIT-2026-09-24b.md`):
  - ⚠⚠ **결측을 null 로 바꿨으면 그 값을 소비하는 곳을 전부 따라갈 것**(R2594-01·02·03·05 — v2.593 DATA-01 의 재발): 수집기가 null 을
    내도 ① 정규화(`powermax.js normalizePowermax` 의 `|| 0`) ② 파생 계산(Isilon `max(0, null − ssd) = 0`) ③ 화면 합산(`a + (x || 0)`)
    ④ SQL `SUM`(NULL 을 건너뛰어 분자만 줄어든다) 이 **각자** 0 으로 되돌렸다. 화면 합계는 `storageUnits.capacityTotals` 하나 —
    사용률은 **사용량을 읽은 장비끼리만**, 뺀 대수는 `unknownUsed`. `formatBytes(null)` 은 이제 `'—'` 다(예전 `0.0 TB`).
    통합 추이 SQL 은 결측 장비가 있는 버킷의 사용량을 NULL 로 두고 `used_unknown` 을 준다(부분 합 = 거짓 하락).
  - ⚠⚠ **역할별 가림은 '그 데이터가 응답에 실리는 경로 전부' 에 — 한 곳을 가리면 형제 경로가 우회로다**(R2594-04 — v2.593 AUTHZ-01 의
    우회. v2.550.3 `status.last` 와 같은 교훈): 토폴로지 본체를 가린 뒤에도 `lastResults` 로 IP·오류 문구·대조 백엔드·IRS 점검 문구가
    나갔다. 비-admin 결과는 `stripCfg` 가 주소 칸을 비우고 문구는 개수만(`irsIssueCount`·`maskedAddress`). 가린 뒤 화면이 판정에
    쓰던 값이 사라지는지도 볼 것 — 'IRS 있는 사이트' 가 항상 0 이 됐다(`present` 불리언, R2594-06).
  - ⚠⚠ **페이징 인자는 `util/pageArgs.js` 하나 + DB 헬퍼의 `clampPage`**(SEC-2594-01~03): `Math.min(1000, Number(limit) || 200)` 은
    **하한이 없다** — SQLite 는 `LIMIT -1` 을 '제한 없음' 으로 읽고, 배열은 `slice(o, o−1)` 로 거의 전량이다. 실수·1e20 은 바인드
    datatype mismatch(500). **새 페이징 라우트는 이 헬퍼를 쓸 것.** 응답 헤더 파일명에 요청값을 넣지 말 것(SEC-2594-04).
  - **연결 끊긴 호스트는 사용률 계산에서 빠진다**(`store.js usageReadable` — v2.593 이 판단을 남긴 DATA-03). 용량 합계(GHz·GB)에는
    남고 사용량·사용률만 뺀다(개요 KPI 가 뺀 대수를 적는다). ⚠ 정직 기록: 실 vCenter 가 끊긴 호스트의 `summary.hardware` 를 계속
    주는지 확인하지 못했다 — 주지 않으면 원래 영향이 없었다(재현은 목 생성기·합성 스냅샷).
  - **보고 부속 객체에도 크기 상한**(EDGE2-01 — svcmon 엣지 `poller`·`caps`·`log`, 16KB 초과면 `{dropped, bytes}`) · 상한 퇴출 Map 은
    **지우고 다시 넣어야** 최근 항목이 뒤로 간다(EDGE2-02) · 병합에서 버린 원소를 병합 수로 보고하지 말 것(EDGE2-03) · 진행 보고도
    무음 실패 금지(EDGE2-04 — 형제 회신은 v2.591 에 고쳤는데 진행 보고만 남았다).
  - **IPAM 저장 키는 정규형**(`ipam/overrides.js canonIp` · annotations 도 같다, LO-2 — 재현): 파서가 선행 0 을 받는 것(v2.586 호환)과
    원장이 **문자열로** 대조하는 것이 만나 유령 행·유령 /24 시트가 생겼다. 받는 표기는 넓게, 저장은 정규형 하나.
  - **VM 수량 추이는 첫 수집 중인 vCenter 가 있으면 슬롯 기록을 미룬다**(`vmtrack/poller.js PENDING_WAIT_MS` 30분, DATA2594-03). 그래도
    빠지면 결과가 `skippedVcenters` 로 밝힌다. ⚠ 수집 실패(unreachable) vCenter 가 빠진 슬롯은 여전히 부분 합이다(스키마에 표식 없음 — 별건).
  - 그 밖: PDU 데이지체인은 **E1xx 만** '유닛 없음' 이다(그 밖의 실패는 `unitsIncomplete` + 노트) · GPU 진단의 MIG 는 `N/A(MIG)` ·
    상세 모달 그리드는 `repeat(auto-fit, minmax(min(260px,100%),1fr))`(v2.576 `.vc-grid` 와 같은 결함 — Modal 이 overflow:hidden 이라
    잘렸다) · IPAM 쓰기 워커에는 레코드 배열만 보낸다 · 서버 문자열도 BoldText 로 그려지면 **백틱 금지**(PowerMax 용량 설명).
  - ⚠ 반증·재판정: 손 풀 7곳·버전 비교 사본 3곳은 입력이 고정·검증돼 **결함이 아니다**(v2.593 '남긴 것' 목록에서 뺀다) · VM 사용률
    결측(rightsizing 'idle' 오판)은 현 수집기로 **도달 불가**. 남은 판단: ✅ PERF-1(→ v2.619) · EDGE-3(v2.583 설계 — ✅ v2.613).
  - ⚠ 정직 기록: Chromium 은 목 스택으로 개요·스토리지(장비 0대)·중계 토폴로지(admin)·VM 상세 모달 1440/400 을 봤다 — 비-admin 가림
    화면과 사용량 결측 장비가 있는 스토리지 표는 **화면으로 보지 못했다**(단위·합계 로직은 테스트로 고정).

- ⚠⚠ **v2.595 — 7축 병렬 감사(6차 점검) 확정분**("세번 더 수행" 2회차. 확정 31 · 가능성 8 · 반증 1, 고침 32. 회귀는
  `test/audit2595.test.js` 17건 — **변이 검증 34/34**. 상세 `docs/AUDIT-2026-09-24c.md`):
  - ⚠⚠ **키를 정규화했으면 그 키로 하는 판정도 전부 같은 정규화를 거칠 것**(R2595-01 — **v2.594 가 만든 범위 우회**, 재현):
    v2.594 가 IPAM 저장 키를 정규형으로 바꾸고 범위 판정(`ipInWriteScope`)은 원문으로 소유자를 찾아, 범위 계정이 선행 0 표기로
    범위 밖 IP 에 썼다. 예전에는 원문 키로 저장돼 유령 행만 생겼다 — **고친 것이 더 위험한 결함을 만든 사례**다. 정규형은
    `util/ipv4.js canonIp` 하나다(v2.594 의 두 벌을 올렸다).
  - ⚠⚠ **REST 를 고쳤으면 SSH 형제도**(C2595-01): v2.593 DATA-01 은 REST 수집기 5종만 고쳤고 PowerStore·XtremIO·Isilon **SSH** 가
    'N/A' 사용량을 0 으로 적재했다. 전체 용량은 `toBytes`(0 이면 건너뜀) · **사용량은 `toBytesOrNull`/`parseSizeOrNull`** 이다.
  - **텔레메트리 퍼센트는 `redfish.js pctFromMetric`**(C2595-02) — 숫자만 뽑는 `replace(/[^\d.]/g,'')` 는 null·'N/A' → 0, '-1' → 1 이다.
  - **디렉터 sfpshow 는 `slot/port` 키**(C2595-03) — 슬롯마다 Port 0 부터 다시 세므로 포트 번호 키는 덮어쓰고, 전역 Index 로 찾으면
    **다른 포트의 광량**이 붙는다. ⚠ porterrshow 의 디렉터 행 형식은 여전히 실장비로 보지 못했다.
  - ⚠ **응답 필드 누출은 '상태 객체' 를 싣는 곳에서 난다**(AUTHZ-2595-01~04): svcmon 엣지 `sourceIp`·`portalPort`(→
    `auth/scopeStatus.redactEdgeSummary`, admin + 전체 범위만) · vmseries `push.last`(범위 밖 vCenter id·오류 원문·centralUrl) ·
    DB 절대 경로(vmtrack·Horizon 세션·SAN 점검 이력 — `scopeDbStatus`). v2.550.3 `status.last` · v2.574 SEC-07 과 같은 계열이다.
  - **사용률 기준은 `store.usageReadable` 하나**(R2595-04·05·WT-01): 읽을 호스트가 없으면 `null`('0%' 아님) · `hostsUsageExcluded`
    (NOT_RESPONDING 포함 — `hostsDisconnected` 는 그것을 세지 않는다) · vCenter 카드·관제 콘솔·Summary 가 같은 기준을 쓴다.
    ⚠ 공개 API `/inventory/summary` 의 합계(used/total)는 **대조 계약** 때문에 전 호스트 그대로다 — 사용률(%)만 바뀌었다.
  - **설정·실행 결과가 섞인 파일의 백업 지문은 `last*` 를 뺀다**(`backup/service.js MIXED_STATE_FILES`, FS-1) · 실행 결과는 **id 로 찾은
    현재 항목**에 쓴다(FS-2·3 — 편집이 캐시 항목을 새 객체로 바꾼다) · finops·일일 보고 로드도 `preserveCorrupt`(FS-4 — arch2582
    allowlist 에서 뺐다). ⚠ 정직 기록: 암호화 모드에서 봉인 값이 저장마다 달라지면 FS-1 지문이 여전히 바뀔 수 있다(확인 못 함).
  - **사용자 주기 → setInterval 은 상한부터**(T2595-01 — 알림 엔진, 상한 1일 + 재진입 가드. v2.591 L2·L3 의 형제 누락) ·
    '기다림' 의 기준 시각은 **그 상태를 처음 본 시각**이다(R2595-03 — vmtrack 이 슬롯 시작을 기준으로 재서 늦은 재시작에 대기가 0).
  - **숫자 설정의 빈 칸은 `util/clampSetting.js`**(DEPS2595-01 — OS 스캔: 빈 칸 저장이 주기 720→5분·재스캔 30일→0). 같은 모양의
    사본이 17벌 있다고 보고됐다 — 이번에는 재현된 OS 스캔만 옮겼고 나머지는 **다음 점검 후보**다.
  - 그 밖: 서버 문구(bulkAdvice·scanRemedy) 백틱 → ‘ ’ · GPU 게스트 연결 테스트 MIG · 센서 빈 상태 주기 · '-%' · DS 추이 사용률 null ·
    인시던트 limit(`pageArgs`) · CONFIG-FILES 생성기가 `createActivityLog({fileName})` 를 읽는다(6종 추가) · portalDb 유령 파일명 7개.
  - 남긴 것(정보·가능성): 죽은 export 56개(판정 사본 `isMonitored`·`isVcenterGpuMonitored` 는 오인 위험) · adaptiveTimer 재무장 중 두 번째
    실행(가능성) · SAN rates 빈 목록 주기(가능성) · uemcli 부분 번호(가능성) · sfpshow uW 단위(가능성) · clamp 사본 16벌.

- ⚠⚠ **v2.596 — 7축 병렬 감사(7차 점검) 확정분**("세번 더 수행" 3회차. 확정 24 · 가능성 9 · 반증 5, 고침 27. 회귀는
  `test/audit2596.test.js` 12건 — **변이 검증 15/15**. 상세 `docs/AUDIT-2026-09-24d.md`):
  - ⚠⚠ **가림은 그 값을 싣는 응답 전부에 — v2.595 도 형제 경로를 놓쳤다**(R2596-01 — 재현): svcmon 엣지 주소 가림을 `/edges`·
    `/state`·`/diag` 에 걸고 `/edges/:agent/probe`·`/assign` 은 놓쳤다. **가림을 추가할 때는 그 필드를 grep 해 모든 응답을 볼 것.**
  - ⚠⚠ **지문(fingerprint)을 낼 때 암호화 모드를 잊지 말 것**(R2596-02 — 재현): 봉인 값은 저장마다 salt·iv 가 새로 뽑혀 내용이 같아도
    암호문이 다르다. `backup/service.js fingerprintContent` 가 JSON 을 `openSecretsDeep` 으로 연 뒤 비교한다(해시에만 쓰고 남기지 않는다).
    실행 필드는 `last*`·`useCount`(`RUN_FIELD_RE`) · 대상 파일은 `MIXED_STATE_FILES`(엣지 토큰·연동 키·일일 보고를 더했다).
  - ⚠⚠ **숫자 설정의 빈 칸은 서버·웹 둘 다 '미지정'**(CLAMP2596-01~06 — v2.595 가 1곳만 고친 계열의 5곳): 세션 총 상한·스파이크
    임계/보존일·게스트 디스크 주기·VM 성능 보존일·업그레이드 확인 주기. 서버는 `numOrNull` 로 빈 값을 걸러 이전 값을 유지하고
    (명시적 0 만 값), 웹은 `views/blankOr.js` 로 빈 칸을 **보내지 않는다**. ⚠ '0 = 무제한/끔' 인 필드가 가장 위험하다 — 빈 칸이
    '끔' 이 되면 오류 없이 정책이 풀린다. 새 숫자 설정을 만들면 두 쪽 다 이 규칙을 따를 것.
  - **엣지 pull 은 '빠진 것' 도 정리한다**(EF-2·3): svcmon 배정 해제(명시적 200 + assigned:false)면 `central:` 배치를 지우고,
    스토리지 `applyPulledDevices` 가 빠진 id(`removed`)를 돌려줘 스냅샷을 지운다(SAN 스위치 `onRemoved` 와 같은 규칙).
    ✅ PDU 의 같은 경로는 v2.600 `agent/pduConfigPull.js:57` 에 고쳤다(v2.613 에 이 줄을 정정).
  - **큰 목록은 정렬 뒤 자른다**(PERFWEB-01 — IPAM 8,028행 전량 렌더 12.5초 정지 실측 → `DataTable limit` 1,000 + 뺀 개수) ·
    **정적 해시 자산은 `util/staticGzip.js`**(파일마다 한 번 비동기 gzip · 캐시 상한 · 작은 파일·gzip 미지원은 원본) —
    ⚠ `index.js` 첫 import 는 여전히 `logbuffer.js` 다(테스트가 고정) · 모달·상세 전용 차트는 `lazy()` 로(Datastores·VCenters).
  - **늦게 온 이전 응답은 버린다**(WS-1~4): vCenter·범위·기간을 바꾸는 화면의 fetch 는 `active` 플래그나 세대 ref 를 둔다.
    ⚠ VM 프로비저닝의 배치 초기화는 **칩을 누를 때** 한다 — 효과(useEffect)에서 하면 저장 작업 불러오기의 배치까지 지운다.
  - 그 밖: CSV 수식 가드는 웹 `util/csv.js csvCell` · 서버 `util/csv.js guardCell` 하나(bmUsage·svcmon 사본을 옮겼다) · 알림 폴링은
    401/403 이면 10분 쉰다 · 통신 점검 `ms_n` 열 추가 시 구 행 합을 비운다 · prune 은 인덱스 열로 거른다(`t0 < ? AND t1 < ?`).
  - 남긴 것: ✅ SQLite open 일시 잠금 래치(→ v2.597 L2597-02 `util/sqliteOpen.js` · v2.613 PERSIST2613-03 에 `metrics/db.js`·`storage/db.js` 도 적용) · ✅ 엣지별 설정 조회 대소문자(→ v2.597 `util/agentKey.js`) · PRAGMA 묶음 exec
    (가능성) · `/vcenters` 중복 요청(정보) · 스파이크·현재 사용자 설정 전량 배포는 **설계**(반증).

- ⚠⚠ **v2.597 — 7축 병렬 감사(8차 점검) 확정분**("한번 더". 확정 21 · 가능성 9 · 반증 4, 고침 28. 회귀는
  `test/audit2597.test.js` 22건 — **변이 검증 19/19** + 웹 `cssVars.test.js`. 상세 `docs/AUDIT-2026-09-24e.md`):
  - ⚠⚠ **지문·해시 경로에서 봉인을 '열지' 말 것 — 캐시에 있을 때만**(RECENT-01 — **v2.596 이 만든 회귀**, 재현): v2.596 이
    암호화 모드 지문을 맞추려고 `openSecretsDeep` 을 부르자 캐시에 없는 봉인 값마다 `scryptSync`(약 100ms)가 메인 스레드에서
    돌아 값 100개에 **10~22초** 이벤트 루프가 멈췄다. `secretVault.openSecretIfCached` 는 파생키가 이미 있을 때만 연다(없으면
    `null` → 고정 표식). **값마다 KDF 를 돌리는 함수를 폴링·백업 경로에서 부르지 말 것.**
  - ⚠⚠ **결측 → 0 은 REST 수집기에도 남아 있었다**(C2597-02~05): v2.593 DATA-01·v2.595 C2595-01 이 고친 뒤에도 Unity REST
    `sizeTotal`(없으면 '정상 · 0 바이트')·Isilon `byKey`/노드 통계(`Number(v)||0` 이 **'읽었다' 판정 has() 를 통과**)·
    PowerStore 어플라이언스 풀이 0 이었다. **`Number(x) || 0` 은 grep 으로 전수를 볼 것** — 이번에도 형제 수집기에서 나왔다.
  - **PDU 데이지체인 유닛 2 이상은 뱅크·상을 읽지 않는다**(C2597-01): `bkReading`/`phReading` 에는 유닛 축이 없어 유닛마다 같은
    명령이 나가고 **유닛 1 값이 복제돼** unit=i 로 적재됐다. 실장비 유닛 지정 문법을 확인하기 전까지 `banksNotCollected` 로 밝힌다.
  - ⚠⚠ **알림 발생 상태는 파일에 남긴다**(LC2597-01, `alerts-state.json`): 인메모리뿐이라 재시작마다 발생 중 알림 전부가 쿨다운과
    무관하게 재발송됐다. 복원 목록은 **쿨다운이 남은 동안만** 들고 있는다 — 첫 평가에서 비우면 기동 직후 스냅샷이 비어(첫 수집 중)
    전부 잃고 수집 뒤 다시 보낸다(구현 중 실제로 그렇게 만들었다가 고쳤다).
  - **재무장 함수를 만들었으면 부르는 곳이 있는지 볼 것**(LC2597-02): `reschedulePhysicalPoller` 는 호출부가 0 이었고 엣지 pull 은
    `rescheduleGpuGuestPoller` 도 부르지 않았다. 상태 화면은 새 주기를 보고했다(v2.409 규약의 누락).
  - **SQLite 첫 open 잠금은 래치하지 않는다**(L2597-02): 'database is locked' 를 영구 `unavailable`·NDJSON 폴백으로 굳히지 말 것 —
    `busy_timeout` 을 **journal_mode 보다 먼저** 걸고, 잠금이면 핸들을 닫고 다시 연다.
  - **엣지 이름 조회는 `util/agentKey.js`**(L2597-03): 토큰 바인딩·장비 배정은 소문자 비교인데 주기·GPU·사용자 설정은 글자 그대로라
    같은 응답이 장비는 주고 설정은 빠뜨렸다. 정확히 같은 키 → 대소문자만 다른 키 순서(저장 형식은 그대로).
  - **디렉터 포트 처리량 키는 slot/port**(C2597-07, `sanswitch/rates.js rateKey`) — REST 폴백 index('1/10'·'11/0' → 110)가 겹쳤다.
  - **fallback 없는 `var(--x)` 는 정의가 있어야 한다**(WEBUI-01 — `cssVars.test.js` 스윕): `--muted` 104곳이 정의 없이 쓰여 선언이
    무효가 되고 본문색을 물려받았다. **수치로는 안 잡히고 스크린샷으로만** 보인다(v2.589 `.btn` 과 같은 계열).
  - 그 밖: vmtrack 부분 합 `skipped` 열 + 배지 · PDU push 재진입 가드·pull 로 빠진 장비 스냅샷 즉시 정리 · GPU 메모리 사용률 부분 결측 ·
    vCenter REST 폴백 DS free_space 결측 → null · ping 범위는 대상 vcenterId 먼저 · service-check 범위 계정 문구 생략 ·
    svcmon probe 문구 가림 · staticGzip q=0 · 오프라인 패키지 config 정리를 Windows 와 같은 식(테스트가 두 find 식을 대조) ·
    루트 `config/` 무시·추적 해제 · 워크플로 `persist-credentials: false`·CI/릴리스 Node 통일·릴리스 `npm ci`.
  - 남긴 것: Windows 서비스 ACL(DEPS-04 — Windows 환경 없음) · 자산 prune 순서(DEPS-07 — 1000개 상한과 얽힘) ·
    vCenter REST 폴백 DS 결측이 있으면 스토리지 합계가 부분 합(합계 헬퍼가 null 을 0 으로 더한다 — 폴백 경로 한정).
  - ⚠ 정직 기록: 실장비(APC 데이지체인 CLI·Isilon/Unity 결측 응답·다중 프로세스 SQLite 잠금)로는 확인하지 못했다 — 합성 입력 재현이다.

- ⚠⚠ **v2.598 — 10축 감사 + 발견별 2인 반증(9차 점검) 확정분**("더 자세하게, 두번 더" 1회차. 발견 68 = 확정 49 · SPLIT 4 ·
  가능성 4 · 반증 11, 고침 55. 회귀는 `test/audit2598{a..f}.test.js` 95건 + 웹 vitest 6파일 — 그룹별 변이 검증. 상세 `docs/AUDIT-2026-09-24f.md`):
  - ⚠⚠ **암호화 모드는 저장마다 재봉인하지 않는다**(L2598-01 high — 40대 1대 수정 저장 4.1초 → 1ms): 세션 키 + 문맥(필드·식별 필드) HMAC
    기반 **암호문 재사용**. 보안 의미 변경은 `server/CLAUDE.md` 'v2.598' 절. 백업 지문은 봉인 원문을 그대로 비교한다(RECENT2598-01 —
    v2.597 openSecretIfCached 표식이 캐시 상태로 뒤집혀 무변경 change 백업이 생겼다).
  - ⚠⚠ **엣지가 올리는 진단·결과는 '아는 필드만' 담는다**(CENTRAL-01~03): gpuGuestDiag 는 상한 없이 상주했고 오염 원소가 로그 소스 화면을
    TypeError 로 죽였다. 스캔 결과의 수치가 객체면 화면이 React #31. 정제는 **저장 함수 안**에 둔다(라우트가 아니라 — 로드한 옛 파일도 거친다).
    ⚠ 정제 헬퍼는 모듈 로드 코드보다 **위에** 둘 것(아래면 TDZ 로 로드가 실패해 정상 파일이 손상 파일로 보존된다 — 구현 중 실제로 그랬다).
  - **가림은 역할·범위로 — 이번 형제 누락 5곳**(AUTHZ-2598-01~05): ping 추이 엣지 주소(`canSeeEdgeAddress` 하나로 판정) · 원격 프록시 범위 ·
    svcmon push/pull `centralUrl`·실패 원문(`scopeStatus.redactPushStatus`, 문구 상수 `ADMIN_ONLY_TEXT`) · 작업 로그 절대 경로
    (`scopeFilePaths` — 라우트의 `*LogInfo()`·`FILE` 은 전부 이것을 거치게 스윕 테스트가 고정) · 도구 사용 기록 키 화이트리스트.
  - ⚠⚠ **node:sqlite 는 JS number 를 REAL 로 바인딩한다 — `ts/?` 버킷은 `CAST(ts/? AS INTEGER)`**(DB2598-01): ping 24시간 추이가 1,440칸이었다.
    정수 나눗셈을 기대하는 새 SQL 은 같은 규칙.
  - **시한은 결과가 아니라 세션을 끊는다 — 네 곳 더**(T2598-01·02): Isilon 영역 수집(연속 무응답 3회면 멈추고 `notTried`) · vCenter 로그 ·
    이벤트(`collectVCenterEvents` signal, 정리 호출은 `callRaw({ignoreExternal})`) · 게스트 디스크. v2.417·v2.590 F7 규약의 누락이었다.
    `adaptiveTimer` 는 실행 중 재무장하지 않는다(T2598-04).
  - **저장된 요청 시한은 [1초, 10분]**(T2598-03 — `soapParse.js normRequestTimeoutMs`/`effectiveRequestTimeoutMs`): 3e9 가 setTimeout 1ms 가 되어
    모든 요청이 즉시 실패했다. 옛 저장값도 실행 시점에 자른다(vCenter·NSX·Horizon·REST·store 데드라인).
  - **vCenter 가공 정확성**(VC2598-01~10): 스냅샷 크기는 delta·sesparse·vmem·vmsd·uniqueSize 포함 · 성능 -1 은 null · GPU 호스트 키는
    `gpuHostKey(vcenterId, host)` · 네트워크 hostCount/vmCount 는 **모르면 null**(예전 값은 지어낸 것) · 파생 알람 시각은 처음 본 시각 ·
    vCenter id 는 `vcRefOf`/`morefOf` 로 푼다(**콜론 split 금지**) · freeSpace 없으면 null + 'inaccessible' 알람 · 전력 -1 저장 안 함 ·
    자기닫힘 `<val/>`. ⚠ 보류: 템플릿을 VM 수에 넣을지(VC2598-09 — 공개 API 대조 계약) — 롤업에 `templates` 개수만 추가했다.
  - **결측을 0 으로 — 이번에도 여덟 곳**(RECENT2598-03·04, WEBUI-01·02·06·07, IDRAC-02·03, DB-03): DS 사용량 결측은 합계에서 빼고
    '사용량 모름 N개 제외' · 알림은 보류(해소 아님) · Horizon·현재 사용자 확인 불가는 null(추이는 `vms_ok=0` 행을 null 로 읽는다) ·
    라이선스 0 포트 사용률 '—' · KPI 0 을 경고색으로 칠하지 않음 · 보드 퍼센트 범위 밖은 null · 리포트 미갱신은 0 B/s 가 아니라 null ·
    PDU 데이지체인 추이는 유닛 **합**(한 유닛이라도 못 읽은 시각은 빼고 `partialSamples`).
  - **정규식 ReDoS 두 곳**(INJ-01·06): PDU about 440KB 2.9초 → 27ms(사이 구간 400자 + 입력 64KB) · `stripUemcliBanner` 800KB 7.9초 → 26ms
    (줄 단위 O(n)). 장비 출력도 '외부 입력' 이다 — 긴 출력에 무제한 `[\s\S]*?` 를 쓰지 말 것.
  - **설정 파일에 들어가는 문자열은 제어 문자를 지운다**(INJ-02): 중계 토폴로지 dc 이름의 개행이 HAProxy 설정에 listen/bind 줄을 넣었다.
  - **SFP 광량 'N uW (M dBm)' 는 dBm 을 쓴다**(L2598-05): 선두 값을 dBm 으로 읽어 316.2 dBm 이 됐다. 괄호 dBm 우선, 없으면 환산, 0 uW 는 null.
  - 반증: L2598-04(라우트 검증이 저장 전에 거부) 외 검증 단계 11건. ⚠ 정직 기록: 목 데이터로 만들 수 없는 상태의 안내 문구는 브라우저로
    보지 못했다 · 실장비 응답(Unity health 열거·iDRAC 리포트 목록·실 vCenter 결측)은 합성 재현이다.
  - ⚠ **작업 방식**: 병렬 수정 중 stop hook 때문에 WIP 커밋을 넣으면 HEAD 에 이미 수정이 들어간다 — 변이 검증의 '수정 전' 판본은
    **감사 시작 커밋**(`git show <base>:경로`)으로 할 것(HEAD 로 하면 거짓 통과한다).

- ⚠⚠ **v2.599 — 10차 점검(v2.598 회귀 우선) 확정분**("더 자세하게, 두번 더" 2회차. 발견 49 = 확정 44 · SPLIT 3 · 가능성 1 · 반증 1,
  고침 47. 회귀 `test/audit2599{a..f}.test.js` + 웹 vitest 6파일. 상세 `docs/AUDIT-2026-09-24g.md`):
  - ⚠⚠ **고친 것이 만든 결함이 셋이었다 — 다음 회차도 '직전 diff 회귀' 축을 맨 먼저 둘 것**: ① 베어메탈 알림 지속 판정이 '관측 간격 ≤ 주기×1.5'
    였는데 **적응 타이머는 수집이 끝난 뒤 재무장**한다 — 간격 = 주기 + 수집 시간이라 서버가 많으면 알림이 영원히 안 울렸다(`runMs` 를 더한다)
    ② 암호문 재사용 문맥이 부모의 식별 필드만 봤다 — **맵 키로만 구분되는 항목**(gpu-guest vcenters/vms·byAgent)과 id 없는 배열이 충돌해
    같은 비밀번호가 같은 암호문이 됐다(문맥에 경로) ③ DS 사용량 null 을 한 곳에서 내기 시작하면 **형제 소비처 전부**(diskTrend·compareMatrix·
    forecast·rollup)가 그 null 을 받는다 — 결측을 새로 만들 때는 소비처를 grep 으로 전수.
  - ⚠⚠ **엣지가 보낸 배열 원소 하나가 함대 전체를 멈출 수 있다**(CEN-2599-01): `/inventory` 의 null 원소가 저장돼 매 주기 `store.refresh` 가
    던졌다. 수신 **그리고 병합부** 둘 다에서 객체만 받는다(디스크에 이미 남은 값이 있으므로). 원소 vcenterId 는 본문 vcenterId 에 묶는다
    (CEN-02 — 남의 법인 주입). 스토리지·PDU·SAN 수신 정제는 `central/edgeRecord.sanitizeEdgeDevices` 하나(v2.598 CENTRAL 규약의 확장).
  - ⚠⚠ **TOFU 소유권은 관리자가 푼다 — 자동 인계는 기본 꺼짐**(EDGE2599-03): `POST /api/admin/central/inventory/owner`(adminOnly·감사).
    `CENTRAL_INVENTORY_OWNER_HANDOVER_HOURS` 기본 0 — 켜면 소유 엣지가 오래 조용할 때 다른 개별 토큰 엣지가 넘겨받으므로 **기본값으로 켜지 말 것**.
  - **관리 주소 가림은 `auth/addressMask.js`**(AUTHZ-2599-03): 스토리지·SAN·PDU 목록뿐 아니라 **작업 로그·점검 이력·포트 상세·PDU 상세**가 같은
    주소를 싣는다(목록만 가렸을 때 Chromium 하단 표에 IP 가 남아 찾았다). `cliRaw` 원문 속 주소는 가리지 않는다(정직 기록).
  - **주기 env 는 `config.js clampIntervalMs`/`offOrIntervalMs`**(T2599-02): 2^31 초과·0 이하가 1ms 루프였다. 문서화된 '0 = 끔'
    (`COLLECTOR_PULL`·`IDRAC_SCAN`·`AGENT_EDGELOG_POLL_MS`)만 0 을 유지한다. 새 주기 env 는 이 헬퍼로.
  - **SQLite open 은 `util/sqliteOpen.js`**(DB2599-02): busy_timeout 먼저 · 잠금이면 그 시도의 핸들만 닫고 재시도(폴백 모듈 `retryOnLock`,
    unavailable 모듈 `createLockRetry` 30초). 폴링 경로 15종 적용, 미적용 7종(점검 시에만·ipam 외부 공유·v2.597 기적용)은 그룹 e 보고에 근거.
  - **장비 출력 정규식은 선형으로**(SEC2599-02): `replace(/\s+$/)` 는 긴 공백 줄에서 O(n²) — `trimEnd()`. 스윕 테스트가 server/src 전체에서 0 을
    고정하고, 파서 11개가 공백 3만 자에서 150ms 안인지 본다. 남은 후보 `cliSsh.parseJsonLoose`(구조적 O(n²)).
  - **비밀은 명령 인자로 보내지 않는다**(SEC2599-05): 배포(agent·rma)가 토큰을 `bash -c "printf …"` 로 보내 `ps` 에 보였다 → `appendSecretText`
    (SFTP 0600 임시 파일 + `cat >>`, finally 삭제). 엣지 로그 가림에 URL 비밀번호·Basic/Digest 추가(SEC-04).
  - 수집기: Isilon REST 처리량은 **B/s → bps(×8)** · PowerStore SSH 는 REST 와 같은 판정(`powerstoreCore.js` — 순환 회피로 분리) · NSX 는 cursor
    페이징(상한 20, `listsTruncated`) · 알람 상한은 개수를 밝힌다 · bmstor 사용률은 **df 정의** used/(used+avail).
  - ⚠ 작업 방식(v2.598 기록의 재확인): 병렬 수정 중 WIP 커밋은 변이 검증 기준을 흐린다 — 감사 기준 커밋을 모든 그룹에 명시했다. 이번에도
    한 그룹의 변이 도중 WIP 커밋이 '되돌린 판본' 을 담은 적이 있다(다음 커밋에서 바로잡힘) — **변이 검증 중에는 WIP 커밋을 피할 것**.

- ⚠⚠ **v2.600 — 11차 점검 확정분**("세번더" 1회차. 발견 67 = 확정 51 · SPLIT 5 · 가능성 9 · 반증 2, 고침 62 + 후속 17.
  회귀 `test/audit2600{a..f}.test.js` 72건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24h.md`):
  - ⚠⚠ **엣지 수신 정제는 '객체면 버린다' 가 아니라 '하위 필드를 좁힌다' 다**(RECENT2600-01 — **v2.599 가 만든 회귀**): `vcenter.location` 은
    원래 객체라 null 로 만들자 위임 vCenter 전부가 지역 'Unknown'·지도 좌표를 잃었다. 정제 대상 필드의 **정상 모양을 먼저 확인**할 것.
  - ⚠⚠ **크기 상한은 '통째로 버리기' 가 아니라 '잘라서 받고 밝히기'**(RECENT2600-02): 장비당 1MB 상한이 조닝이 큰 SAN 스위치를 전량 버렸고
    엣지는 응답을 읽지 않아 흔적이 0 이었다. 중앙 `trimZoningToFit`(`limited`·`trimmed`) · 엣지 slim 도 조닝 축약 · push 는 응답의
    `rejected`·`dropped`·`zoningTrimmed` 를 상태·콘솔에. **새 상한을 넣으면 그 상한에 걸리는 정상 입력의 최대치를 계산할 것.**
  - **가림 형제 경로 — 이번에도 여덟 곳**(RECENT2600-03·AUTHZ-2600-01~08): storage-growth · 시리얼 조회 JSON/CSV · SAN 사용량 요약·폴러 ·
    Horizon 세션 · `/idrac/host-power`(권한 게이트 자체가 없었다) · bm-usage 대상. 폴러 상태는 `addressMask.maskPollerStatus`. 이름이 주소라
    가린 행은 `maskedNameLabel`(빈 문자열 금지). 범위 계정의 중계 점검은 403.
  - **로그인 잠금 Map**(T2600-01·02): 키 128자 초과는 sha256 으로 접고(자르면 다른 계정이 카운터를 공유) · 하한캡 퇴출은 **잠금 없는 카운터부터**
    (활성 잠금을 먼저 지우면 분산 실패 요청으로 잠금이 풀린다) · `routes/auth.js` 는 256자 초과 사용자명을 인증 전에 400.
  - **엣지가 보낸 한 원소가 함대 적재를 롤백시킬 수 있다**(CEN2600-01 — GPU 사용률 객체). 결과 저장소 5곳(ping·캡처·iDRAC 스캔·로그 조회·bmstor)도
    아는 필드만 담는다(v2.598 CENTRAL 규약의 형제). 엣지는 **중앙 직접 수집 vCenter 에 쓰지 못한다**(`edgeVcWriteDenied`).
  - **재시작 직후 빈 슬라이스로 중앙을 지우지 않는다**(EDGE2600-04): 엣지는 불통·대기이면서 0개인 vCenter 를 보내지 않고, 중앙은 6시간 안의 직전
    목록을 유지(`held`, 데이터 시각은 그대로라 낡음으로 보인다). 재전송은 멱등으로(`cover_batch`). 엣지 요청 시한 env 는 `agent/envTimeout.js`.
  - **버킷 합계는 장비별 마지막 값을 이어 붙인다**(DB2600-01): 10분 버킷에 수집 시각이 다른 엣지 장비가 흩어져 함대 합계가 1/4 로 그려졌다.
    `storage/db.js sumCapacityBuckets`(한계 = 수집 주기 × 2, `missing`·`carried`). **시간 버킷 SUM 을 새로 만들 때 같은 함정을 볼 것.**
  - 롤업 폴백은 '원본이 더 많을 때만'(DB2600-02 — metrics·vmperf) · 원격 임시 경로는 `agent/deploy.js remoteTmpDir` · 설정 빈 칸 4곳 더 ·
    NSX 합계는 `nsx/scope.js scopedNsxRollup` 한 벌(실패 목록은 null) · 웹 빈 칸 유지는 `views/blankKeep.js`.
  - 남긴 것: COL-2600-07(Horizon 같은 pod 이중 계수 — 세션 id 저장 여부와 함께 판단) · 엣지 push 게스트 디스크의 `partsUnknown` 중앙 합산.

- ⚠⚠ **v2.601 — 12차 점검 확정분**("세번더" 2회차. 발견 52 = 확정 43 · SPLIT 3 · 가능성 4 · 반증 2, 고침 48 + 후속 13.
  회귀 `test/audit2601{a..f}.test.js` 65건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24i.md`):
  - ⚠⚠ **결측을 null 로 바꾸면 저장 스키마까지 따라갈 것**(RECENT2601-01 high — **v2.600 이 만든 회귀**): 게스트 파티션 `usedGB` 를 null 로
    바꾸자 중앙 직접 수집 경로가 `used_gb REAL NOT NULL` 에 넣어 **vCenter 전체 커밋이 매 주기 롤백**됐다. 두 경로(직접·엣지)는
    `sanitizeGuestDiskVms` 하나를 쓰고, `commitCollection` 은 숫자가 아닌 행을 적재하지 않고 센다.
  - **보류(withhold)에는 반드시 시한**(RECENT2601-02): 엣지가 불통 vCenter 의 빈 슬라이스를 무기한 보류하면 중앙 HOLD 규칙이 영원히
    집행되지 않는다. `WITHHOLD_MAX_MS`(= LASTGOOD_HOLD) 뒤에는 보낸다. 점검중(maintenance)도 '못 읽음' 상태다.
  - **식별자 자체가 주소인 행**(AUTHZ-2601-01~04): iDRAC 은 id·name 이 IP 인 경우가 많다. `addressMask.maskedIdToken`(프로세스별 키 HMAC,
    `masked-<12자>`)으로 바꾸고 조회 시 `resolveMaskedToken` 으로 되찾는다 — 같은 원문은 같은 토큰이라 표 매칭이 유지된다.
    ⚠ 캐시(memoJson)의 `extraKey` 에 **역할을 넣을 것** — 없으면 먼저 연 사람의 판본이 다른 역할에 나간다.
  - **엣지에 내려간 비밀은 중앙에서 지우면 엣지도 지운다**(EDGE2601-01): GPU 게스트 설정 pull 이 병합만 해서 지운 VM 비밀번호가 남았다.
    `applyPulledGpuGuestSettings`(중앙 사본에 없는 키 삭제 · 엣지 로컬 vCenter 는 보존).
  - **수신 원소 정제 — 또 두 곳**(CEN2601-01 high: IP 스캔 결과가 IPAM 원장 저장을 매 주기 실패시킴 · CEN2601-02: `/fleet` 귀속은 그 엣지가
    소유한 vCenter 에만). 공유 토큰 이름·원소 수 상한을 둔다(`omitted` 로 밝힘).
  - **같은 origin 엣지 구분**(WEB2601-01·02): `util/outboundStats.js withOutboundTag`(AsyncLocalStorage)로 수집 서버 id 를 싣고, 행에 `base`
    (origin + 경로 접두). 태그 없는 중복 주소 기록은 어느 엣지에도 붙이지 않는다(`sharedUrl`). 새 중앙 → 엣지 호출은 태그로 감쌀 것.
  - prune 은 키별 마지막(이월) 행 보존(guestdisk·vmtrack) · vCenter 로그 prune 은 `pruneAsync` · zip 은 같은 localOffset 거부 ·
    AD 타임아웃 빈 칸 = 이전 값 · 설정 파일 JSON null 은 손상 보존 · `getMs()` 예외에도 타이머 재무장.
  - 남긴 것: VACUUM 동기 · 공유 토큰 사칭 한계 · 태그 없는 중앙 → 엣지 호출 4종(linkcheck·relaycheck — ✅ v2.613 EDGE2613-10 에 태그 · 배포 후 검증·자기등록은 남음).

- ⚠⚠ **v2.602 — 13차 점검 확정분**("세번더" 3회차. 발견 47 = 확정 35 · 가능성 3 · 반증 9, 고침 37 + 후속 10.
  회귀 `test/audit2602{a..f}.test.js` 51건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24j.md`):
  - ⚠⚠ **응답마다 도는 가림·정제는 '행 수 × 대상 수' 를 운영 규모로 먼저 계산할 것**(RECENT2602-01 — **v2.601 이 만든 회귀**): 가림 헬퍼가
    행마다 호스트 1,200개의 변형을 다시 만들어 2,000행에 5.6초 정지. `addressMask.makeScrubber`·`scrubberFor`(목록당 1회 · 트라이) ·
    `extendMatcher`. 수정 전 구현을 테스트에 옮겨 **결과 동일성**을 대조한다 — 성능 수정은 출력이 같다는 증거와 함께.
  - **엣지 pull 도 수신이다**(CEN2602-01 high): push 만 정제하고 pull(export)은 원소를 그대로 보관해, 오염된 `serviceTag` 하나가 함대
    물리 서버 집계를 죽였다. `collector/remoteInventory.js` 정제 · 버린 개수 `serversDropped`. **새 pull 경로도 같은 규칙.**
  - **svcmon 변경은 전체 범위 계정만**(AUTHZ-2602-01): 변경 라우트 32개 `fullScopeOnly`. 조회 GET 은 그대로(N-2).
  - **`/\/+$/` 는 O(n²) 이다 — 선형 루프로**(SEC2602-01·04 + normPath): 입력 길이 상한과 함께. ✅ 저장소에 남은 `collector/registry.js` 2곳은 v2.611 `util/trimSlashes.js` 로 고쳤다.
  - ⚠ **정정**: v2.550.3 이 `sanswitch/perfDb.js perfDbStats` 를 '폴링하지 않는 진단 경로' 로 적은 것은 틀렸다 — 설정 화면이 **20초마다** 부른다.
    v2.602 에 MIN/MAX 단독 + COUNT 60초 캐시(`countsAt`)로 줄였고, **v2.728 에 COUNT 자체를 없앴다**(rowid 어림 — 아래 v2.728 SAN 항목). '폴링하지 않는다' 고 적기 전에 화면의 호출 주기를 grep 할 것.
  - **다운로드는 `res.ok` 를 먼저**(WEB2602-01): 409·403 오류 JSON 이 .xlsx 로 저장되던 8곳 → `api.js downloadFile`·`saveResponseAsFile`.
    웹 스윕 테스트가 `.blob()` 을 쓰는 화면 파일의 `res.ok` 확인을 고정한다.
  - **설정 push 감시는 백업과 같은 상태 파일 기준**(EDGE2602-01 — `isRuntimeStateFile` 한 벌 + 설정 지문 무변경 생략).
  - 부분 합은 **적재하지 않는다**(iDRAC 섀시 일부 Power 실패 → `powerNotStored`) · NSX cluster/status 실패는 unknown · 처리량 분모는 카운터를
    읽은 시각 · 상태 전용 push 는 중앙 버전 확인 뒤(2.581.0+) · 보존일 음수는 무제한이 아니다 · `VMPERF_RETENTION_DAYS=0` = 무제한.
  - 남긴 것: svcmon 미등록 agent 이름 거부(공유 토큰 미리 배정 흐름과 충돌 — 판단 필요) · 지표 보존 상한 3650일(제안 1830) · SSH 유휴 하한 1분.

- ⚠⚠ **v2.603 — 14차 점검 확정분**("자세하게 3번 더" 1회차. 발견 47 = 확정 34 · SPLIT 6 · 가능성 2 · 반증 5, 고침 40 + 후속 17.
  회귀 `test/audit2603{a..f}.test.js` 73건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24k.md`):
  - ⚠⚠ **반증 기록은 '그 근거로는 결함이 아니다' 이지 '결함이 없다' 가 아니다**: v2.601·v2.602 에서 반증한 두 건(현재 사용자 0건 ·
    파트 장애 꺼짐)을 v2.603 이 **새 근거**(latest 표 무기한 잔존 · 중앙이 꺼짐을 스스로 내려보내 원인을 안다)로 뒤집었다. 반증할 때
    근거를 함께 적어야 다음 감사가 다른 각도로 다시 볼 수 있다. 파트 장애는 kind `off`(+`offSource`).
  - **수신 저장소는 전부 개수 상한**(CEN2603-01 high — GPU byVm·byHost 180만 항목 +486MB · scanStore · agentIdentity): 검증된 엣지는
    밀지 않고 새 항목을 거절하며 `omitted` 로 밝힌다. 미등록 vCenter 로 온 원소는 버린다.
  - **`push(...큰배열)` 금지 — `util/pushAll.js`**(CEN2603-03 — 14만 행 RangeError). 스윕 테스트가 허용 목록 밖 0건을 고정한다.
  - **본문 객체의 toString/valueOf 는 입구에서 지운다**(`util/coercionTrap.js`, CEN2603-05 — 16개 경로 500).
  - **ALTER TABLE 은 table_info 로 없는 열만, 'duplicate column name' 만 삼킨다**(DB2603-01 — 잠금을 '열 있음' 으로 삼켜 ipam 원장이
    프로세스 끝까지 NDJSON 폴백). ipam.db 는 여전히 WAL 금지.
  - **시계열 보존 DELETE 는 `util/chunkedPrune.js createPruneFlight`**(진행 공유 한 벌) — 스윕 테스트가 한 방 DELETE 를 허용 목록(사유)과 대조한다.
    허용 목록의 '후속 후보'(capacity samples 등)는 규모를 재지 않았다.
  - **본문 상한은 스트림으로**(`util/readPrefix.js` — svcmon·RMA 가 전체를 읽은 뒤 잘랐다. 주석의 '256KB' 가 사실이 아니었다).
  - **호스트:포트는 `util/hostPort.js splitHostPort`**(IPv6 대괄호) · HAProxy 줄은 `haproxyAddress`(`ipv6@` — ⚠ `haproxy -c` 미확인).
  - **이벤트 핸들러에 기본 인자 함수를 그대로 넘기지 말 것**(WEB2603-01 high — 클릭 이벤트가 vCenter id 가 되어 IPAM 서브넷 대장이 빔). 웹 스윕이 0건을 고정한다.
  - ReDoS 5곳(SAN sensorshow 3차 · uemcli 배너 · FC 속도 · Unity 버전 · Isilon 풀) — 성능 수정은 옛 정규식과 **결정적 난수 대조**로 결과 동일성을 함께 고정한다.
  - ⚠ 성능 상한 테스트는 전량 병렬 부하에서 단독의 3~4배가 나온다(v2.602 가림 55~80ms → 260ms). 상한은 **회귀와 확실히 갈리는 값**으로(여기선 1초 vs 5.6초).

- ⚠⚠ **v2.604 — 15차 점검 확정분**("자세하게 3번 더" 2회차. 발견 39 = 확정 35 · SPLIT 2 · 반증 2, 고침 37 + 후속 9.
  회귀 `test/audit2604{a..f}.test.js` 51건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24l.md`):
  - ⚠⚠ **이름으로 찾는 설정은 저장·조회 둘 다 `util/agentKey.js`**(RECENT2604-01 — **v2.603 이 만든 회귀**): 배정은 쿼리 이름, 결과는 토큰
    이름으로 대소문자 구분 조회해 스캔 결과가 전량 409. 새 거부(409·403)를 넣으면 **정상 경로가 같은 키로 찾는지**부터 볼 것.
  - **외부 응답은 `.json()`·`.text()` 를 그대로 쓰지 않는다**(CEN2604-01 high·CEN2604-02) — `readJsonCapped`·`readBodyPrefix`. 두 소스
    스윕 테스트가 고정한다(허용 목록 사유 포함). 경로를 변수로 조립하는 호출은 스윕이 못 본다(✅ upgrade.js 엣지 push·`collector/upgradePush.js` 는 이미 `readJsonCapped` 를 쓴다 — v2.742 LEFT-03 정정).
  - **자기등록은 검증이 아니다**(CEN2604-04): 공유 토큰 자기등록 이름을 '아는 엣지' 로 세면 v2.601 미검증 상한이 우회된다.
  - **비밀 가림 정규식은 `_PASS`·`_PWD`·`_CREDS` 까지**(SEC2604-01 — `util/envRedact.js`, 밑줄 접두만). 파일별 추가 봉인 필드는
    `secretVault FILE_EXTRA_SECRET_FIELDS`(alerts.json 의 url — 전역 SECRET_FIELDS 에 url 을 넣으면 접속 주소까지 봉인된다).
  - **공개 API 는 내부 비-admin 과 같은 가림 함수를 쓴다**(AUTHZ-2604-01·02) — 따로 구현하면 한쪽만 가린다.
  - **반올림 용량은 적재하되 해상도를 밝힌다**(COL-2604-01 — Isilon SSH `5.0P`, `capacityApprox.resolutionBytes`, 공개 API `resolutionBytes`).
  - **긴 기간 조회는 롤업**(DB2604-01 — ping `samples_hourly`, 365일 10.6초 → 0.2초).
  - **존재하지 않는 설정 필드로 분기하지 말 것**(vmclone `config.mode` — 목 모드에서 실제 vCenter 를 탔다). `getDataSource()` 를 쓴다.
  - ⚠ **병렬 에이전트의 변이 백업 경로는 에이전트별로**(이번 회차 사고 — `mut.bak` 공유로 파일 3개가 잠시 서로 덮였다. 전 변경 파일
    머리말·삭제 비율·테스트·변이 유효성으로 복구를 확인했다).

- ⚠⚠ **v2.605 — 16차 점검 확정분**("자세하게 3번 더" 3회차. 발견 53 = 확정 50 · 가능성 3 · 반증 0(중복 3쌍), 고침 51.
  회귀 `test/audit2605{a..f}.test.js` 62건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24m.md`):
  - ⚠⚠ **범위 admin 의 PUT 은 '받은 목록 = 전체 목록' 이 아니다 — 범위 밖 키는 보존 병합한다**(AUTHZ2605-01 high, `auth/scopeMerge.js`):
    GET 이 범위로 거른 설정을 화면이 그대로 PUT 하면 다른 법인 설정이 지워지고 **vmperf DB 파일까지 삭제**됐다(실제 라우터로 재현 3 → 1).
    **GET 에 범위 필터를 넣은 설정 라우트는 PUT 에 병합도 넣을 것** — 한쪽만 있으면 왕복이 곧 삭제다. 전 법인에 접속하는 수동 실행은
    형제 bm-usage/collect 처럼 범위 계정에 403(AUTHZ2605-02).
  - ⚠⚠ **보류(withhold)에는 반드시 시한 — v2.601 규약을 v2.604 가 또 놓쳤다**(RECENT2605-01 high): fleet push 보류가 무기한이라 중앙 TTL(30분)이
    그 엣지 베어메탈 전체를 지웠다. **새 보류를 만들 때는 받는 쪽의 TTL 과 비교해** 시한을 그보다 짧게(`FLEET_WITHHOLD_MAX_MS` 20분).
  - ⚠⚠ **엣지 수신 정제는 글자 필드만이 아니라 수치 필드도**(CEN2605-01 high): 문자열 수치가 `+= x || 0` 에서 문자열 이어붙이기가 되어
    함대 합계가 `'1616'` 이 됐다. `INV_NUM_KEYS` 를 `numOrNull` 로. 새 수치 필드는 목록에 더할 것(목록 밖은 좁혀지지 않는다 — 정직 기록).
  - **사용자 입력이 닿는 정규식은 길이 상한과 함께**(SEC2605-01 high — 자연어 검색 `/(\d+)\s*%/` O(n²), viewer 요청 한 번으로 서버 정지):
    숫자열·반복 문자에 앵커 없는 `\d+` 는 시작 위치마다 끝까지 훑는다. `(?<!\d)` 로 시작을 고정하고 입력을 자른다(`NL_QUERY_MAX` 500).
  - **허용 목록의 사유는 사실이어야 한다**(LEFT2605-01): v2.604 가 relaycheck 를 '관리자 수동 실행' 으로 적어 상한 스윕에서 뺐는데 실제로는
    주기 폴러였다. 허용 목록에 사유를 적을 때는 호출부(타이머 등록)를 grep 할 것.
  - **엣지 재시작 직후 '일부만 수집된 목록' 도 빈 목록만큼 위험하다**(EDGE2605-01·02): 중앙이 목록을 통째로 교체하면 아직 안 읽은 장비가
    사라진다. 첫 수집 전에는 보류(시한 15분 + 사유). v2.583 '0건이면 보내지 않는다' 가드는 1건이라도 있으면 통과했다.
  - **REST 수집기는 `{signal}` 을 받아 getter 까지 넘긴다**(TIM2605-02 — XtremIO·Isilon 누락, 스윕 테스트가 storage/collectors 전수를 고정).
  - 그 밖: 가상 NIC 는 사용률(%)에서 제외(물리·bond 만) · Windows 디스크 I/O 는 `100 − PercentIdleTime` · vGPU 표본 없음은 0 이 아니라 미수집 ·
    원격 전력 키에 수집 서버 축(DB 키는 충돌할 때만 나눠 이력 연속) · 끊긴 호스트는 웹 클러스터 평균에서도 제외 · ping baseline 7일 하한 ·
    전력 정리·Capacity·게스트 디스크 prune 청크 · 데이터스토어 탐색 캐시 만료 청소·문자열 평탄화 · 설정 push `_again` · 숫자 칸 빈 값 4곳 더.
  - 남긴 것: LEFT2605-08(장비 REST 응답 상한 — 정상 최대치 미확인) · ✅ EDGE2605-05(중앙 등록부 손상 → 엣지 빈 목록 전파 — v2.612 LEFT2612-01 에 503 `registryUnreadable` 로 고침) · 범위 admin 의 전 법인 공통
    스칼라 설정 · 재등록 일시 검증 실패 강등(collector/registry.js) · ping seriesOf `meta()` · env 허용 목록 잔여 89개.
  - ⚠ 작업 방식: 이 컨테이너는 CPU 4개라 Workflow 동시 상한이 2였다 — Agent 도구로 10축을 직접 병렬 실행하고 '전량 테스트·빌드 금지' 를 명시했다
    (load 2 안팎). stop hook 이 WIP 커밋을 요구해 변이 검증 도중 WIP 커밋이 들어갔고, 한 번은 **되돌려 둔 판본(idrac/db.js)을 담았다** —
    다음 WIP 커밋에서 바로잡혔고 변이 기준은 감사 기준 커밋이라 결과에는 영향이 없다.

- ⚠⚠ **v2.606 — 17차 점검 확정분**("자세하게 두번 더" 1회차. 발견 63 = 확정 58 · SPLIT 2 · 가능성 2 · 반증 1, 고침 60.
  회귀 `test/audit2606{a..g}.test.js` 70건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24n.md`):
  - ⚠⚠ **범위 admin 은 '쓰기로 읽기 범위를 넓힐 수' 없어야 한다**(AUTHZ2606-01·02): Ping 대상 PUT 으로 `vcenterId` 를 바꾸거나 통합 인벤토리 귀속을
    바꾸면 조회 라우트의 범위 은닉이 무력화된다. **조회에 범위 필터가 있는 자원은 쓰기에서 기존 값과 새 값 둘 다** 범위 판정할 것.
    v2.605 '범위 병합' 과 짝이다(그쪽은 삭제, 이쪽은 탈취). 전 vCenter 를 건드리는 동작은 범위 계정 403(`denyScopedRun`·`fleetFullScopeOnly`).
  - ⚠⚠ **엣지 보고의 식별자는 인증된 agent 로 다시 계산해 대조한다**(CEN2606-01): 통신 점검은 `kind`·`from` 만 보고 `link.id` 를 믿어 엣지 하나가
    다른 엣지의 링크를 '정상' 으로 덮었다. 결정적으로 만들 수 있는 id(`linkIdOf`)는 **받은 값이 아니라 계산한 값**과 비교한다(대소문자 무시).
  - ⚠⚠ **`.slice(0, N)` 은 메모리 상한이 아니다**(TIM2606-02): V8 SlicedString 이 원문을 붙잡아 64자 키가 5MB 를 들고 있었다. 외부 문자열을
    상주 구조(Map 키·recent 링)에 넣을 때는 `util/capStr.js`(자르고 평탄화). v2.605 dsBrowse 평탄화의 형제 — **계측 상한을 만들 때 힙으로 잴 것**.
  - ⚠⚠ **접속 대상이 바뀌면 저장 비밀은 승계하지 않는다 — 대상이 '목록' 이어도**(LEFT2606-01·02): iDRAC 스캔 대역·GPU 게스트 고정 IP 가 v2.503 S-2
    `secretCarry` 에서 빠져 있었다. 비밀을 가진 설정에 새 '주소 칸' 을 만들면 그 칸도 판정에 넣을 것.
  - **스캔 대상은 등록 장비가 아니다 — 응답 본문 상한을 건다**(SEC2606-01): v2.605 LEFT2605-08(등록 장비 응답 상한 보류)과 전제가 다르다. 미등록 호스트의
    서비스 루트·401 본문은 수백 바이트가 정상이므로 64KB/16KB 로 자르고 넘으면 '응답 과대' 로 건너뛴다.
  - **정규식 ReDoS 형제 3곳**(SEC2606-03·04·05): Digest 챌린지 `(\w+)\s*=` · GPU 실패 본문 `<[^>]+>` · racadm `(\d+)\s*%`. 앵커 없는 반복 + 뒤따르는 리터럴은
    전부 같은 모양이다 — **새 파서를 쓸 때 입력 길이를 먼저 자르고 경계로 시작을 고정**할 것. 옛 정규식과 정상 입력 결과 동일성을 대조 테스트로 둔다.
  - **'부분' 은 하한으로 말한다**(COL2606-01·04, WEB2606-09): 현재 사용자 원문 절단·Horizon 페이지 절단·상태 미확인 세션은 '최소 N' 이고 추이에는 **적재하지 않는다**
    (부분 합은 거짓 하락). 끊긴 호스트는 N+1·용량·비교 매트릭스에서도 `store.usageReadable` 로 뺀다(WEB2606-02 — v2.594·v2.605 의 형제).
  - 엣지: GPU 게스트 push 는 **모든 대상 vCenter 를 읽은 폴**만 보낸다(인벤토리 미수집 빈 폴이 v2.605 보류를 통과했다) · svcmon 예열 중 완결은 GC 하지 않는다 ·
    push 는 중앙 거절 요약을 읽는다(`agent/centralReply.js`) · LLM 타임아웃은 숫자로 저장(문자열이 AI 검색 전부를 죽였다).
  - 남긴 것: ✅ curuser 청크 0 교체 · ✅ `sshExec withDeadline`/`execCapture` 시한 상한 · ✅ linkcheck poller 의 currentIds(셋 다 v2.607 에 고침 — v2.613 에 이 줄을 정정) · 새 응답 필드의 화면 표시 일부
    (SAN `failed`·RMA 거절·fleet partial·`hostsUsageExcluded`·`patternsOmitted`·`droppedSecrets`) · SEC2606-07 · COL2606-07.
  - ⚠ 작업 방식: 보안 축 재현 검증자가 결과를 쓰지 못하고 끝났다(안전 분류기) — 의도 검증 + 수정 그룹의 기준 커밋 재현으로 확정했다. 보안 재현 스크립트는
    **입력을 작게**(1.6만 자·수 MB) 두도록 지시할 것.

- ⚠⚠ **v2.607 — 18차 점검 확정분**("자세하게 두번 더" 2회차. 발견 65 = 확정 60 · SPLIT 2 · 가능성 2 · 반증 1, 고유 수정 54 + 통합 2.
  회귀 `test/audit2607{a..h}.test.js` 66건 + 웹 vitest. 상세 `docs/AUDIT-2026-09-24o.md`):
  - ⚠⚠ **범위 admin 은 사용자 관리로 자기 범위를 넓힐 수 없다**(AUTHZ2607-01): 새 scope 는 요청자 범위의 부분집합이고, 전체 범위 계정의 생성·수정·
    비밀번호/OTP 변경·삭제는 거부한다. v2.605 '범위 병합'·v2.606 '쓰기로 읽기 범위를 넓히지 않는다' 의 가장 큰 형제였다 — **권한을 주는 라우트 자체**를
    먼저 볼 것. 전 법인 데이터·동작 게이트는 `fleetOnly`(감사 로그·중앙 인벤토리·중앙 IPAM) · `fleetWideOnly`(vCenter 등록·데이터 소스·표시 순서).
    **새 게이트 이름은 `scripts/api-doc.mjs GUARD_NOTE` 에 등록할 것**(없으면 apiDoc2563 이 실패한다).
  - ⚠⚠ **시한 값은 `util/deadline.js deadlineMs` 하나를 지난다**(TIM2607-02): `withDeadline(3e9)`·NaN·음수가 1ms 시한이 되어 수집·대량 테스트·업그레이드
    push 가 즉시 실패했다. NaN/≤0 → 기본 60초, [1초, 2시간]. `AbortSignal.timeout`·`setTimeout` 에 설정값을 넣는 곳은 전부 이 관문으로.
  - ⚠⚠ **상주 레코드의 외부 문자열은 `capStr`/`capTrim`**(TIM2607-01): v2.606 은 계측 Map 키만 고쳤다 — 수신 저장소 레코드(fleet·rma 결과·엣지 로그·
    진단)도 SlicedString 으로 원문을 붙잡는다. 소스 스윕이 central/*·rma/jobs.js 의 `.slice` 를 허용 목록(사유)과 대조한다.
  - **REST 폴백 vCenter 는 알람을 모른다**(LEFT2607-04·WEB2607-06): `alarmsUnknown` 이면 알람 칸 '—' · 합계 제외 · 알림 엔진은 해소 판정 보류.
    `collectMode` 는 site/direct 만이고 REST 여부는 `collectSource` 다(섞으면 빈 인벤토리 판정이 흔들린다).
  - **중앙 직접 수집 장비는 엣지 push 로 덮이지 않는다**(CEN2607-03 `notOwned`) · SAN 스냅샷 정제는 health·extra 하위 목록까지(CEN2607-01·05) ·
    통신 점검 엣지 보고는 중앙이 그 agent 에 내려준 링크만(LEFT2607-01).
  - **비밀 승계는 `accessMoved(host·port·username)` — agent 변경은 승계 유지**(SEC2607-07, 위임 수집에 필요) · 폐기 사실은 `droppedSecrets` 로 응답하고
    화면은 `views/droppedSecretText.js` 하나로 말한다(수집 서버 PUT 이 그 필드를 버리고 있었다 — INT2607-01).
  - **재전송 경로는 '첫 시도가 이미 바꾼 것' 을 기억한다**(INT2607-02 · LEFT2607-09): 청크 0 이 교체한 뒤 재전송이 실패하면 중앙은 부분 목록이다 — '직전 그대로' 는 거짓.
  - 업그레이드·패키지 다운로드는 `util/readBytesCapped.js`(바이트 상한 스트림) · SSH 배너·stderr·WS hostname 채널 상한 · 정규식 수정은 옛 결과와 동일성 대조.
  - 남긴 것: 미등록 장비·vCenter id 수신(공유 토큰 흐름) · ✅ `sftpReadFile` 크기 상한(v2.612 LEFT2612-07 `SFTP_READ_MAX`) · 폴러 `*_DEVICE_TIMEOUT_MS` 상한(관문이 자른다) · IPAM import dryRun 의
    범위 밖 존재 노출 · COL2607-06·08(가능성).
  - ⚠ 작업 방식: 수정 도중 세션 사용량 한도로 전 그룹이 중단됐다 — 재개 시 **반쯤 적용된 파일을 기준판으로 되돌리고** 변이 백업을 지운 뒤 처음부터 다시 돌렸다.
    중단된 그룹의 부분 수정을 이어 쓰지 말 것(어디까지 됐는지 알 수 없다).

- ⚠⚠ **v2.611 — 19차 점검(v2.608~2.610 회귀 우선) 확정분**(사용자 요청 "디버깅 아키텍처 점검 개선 튜닝 진행" · 선택 10축 병렬 + 반증 ·
  전체 검증. 발견 약 75건 → 확정·일부 확정 약 60건, 반증·재보고 10여 건. 회귀 `test/audit2611{a,b,c,e}.test.js` 54건 + 웹 vitest(`virtRatioText`·
  `audit2611d`·`scanRunText`·`cvpText`). 그룹별 변이 검증 전부 통과. 상세 `docs/AUDIT-2026-09-25.md`):
  - ⚠⚠ **'계정이 없어 시도하지 않은 서버' 는 부분 결과다 — replace 를 병합으로 낮춘다**(RECENT2611-01 high, **v2.610 이 만든 회귀**):
    iLO 전용 대역을 replace-datacenter 로 스캔하면 Dell 은 noCreds 로 빠지고 발견된 HPE 만으로 법인 목록을 교체해 **기존 Dell 등록이
    자격증명째 지워졌다**. 판정은 `idrac/scan.js scanPartialReasons` 하나(중단·절단·인증 정지 건너뜀·noCreds·**authFailed**·iLO 없이 스캔했는데
    그 법인에 HPE 등록 있음)이고 scanPoller·localScan 이 같이 쓴다. authFailed 를 넣은 대가: 인증 실패가 계속되는 대역은 replace 정리가 안 된다.
    **스캔 결과에 새 '건너뜀' 종류를 만들면 이 함수에 더할 것**(v2.591 authSkipped 와 같은 계열의 두 번째 누락이다).
  - ⚠⚠ **자격증명은 벤더가 '확인된' 장비에만**(`makeScanCredsFor` — SEC/RECENT/LEFT 세 축 독립 보고): 폴백 `dellCred || iloCred` 가
    벤더 미상 장비(아무 HTTPS 서버)에 iLO 비밀번호를 보냈다. iLO 는 hpe 에만, unknown 은 Dell 계정만(없으면 noCreds).
  - ⚠⚠ **정제 화이트리스트에 새 필드를 넣지 않으면 기능이 위임 경로에서만 조용히 죽는다**(CEN2611-01): v2.610 이 엣지 결과에 HPE 필드를
    더했는데 중앙 `sanitizeIdracScanData` 가 몰라서 전부 버렸다 → 'HPE 0대(정확)'. 새 결과 필드를 만들면 **수신 정제·`hpeCountsOf` 같은
    소비처**까지 따라갈 것. 소비처의 `Number(v)` 도 null 을 0 으로 읽고 있었다(numOrNull).
  - **구버전 엣지에는 새 계약을 위임하지 않는다**(EDGE2611-01~03 — `central/idracScanPush.js iloEdgeGate`, `MIN_ILO_EDGE_VERSION` 2.610.0):
    v2.609 엣지는 `ilo` 를 몰라 빈 계정으로 대역 전체에 로그인했다. 버전은 `allCollectorStatus().version`(인메모리 — 재시작 직후 미상).
    iLO 전용 대역은 구버전·미상이면 보류(`held`·사유), Dell+iLO 대역은 위임하고 회신에 `iloEnabled` 필드 자체가 없으면 `iloIgnoredByEdge`.
    ⚠ 수집 서버로 등록되지 않은 폴 전용 엣지는 버전이 늘 미상이라 iLO 전용 대역이 계속 보류된다(정직 기록 — 사유 문구가 말한다).
  - **HPE 서비스태그는 SerialNumber**(COL2611-01, `redfish.js systemServiceTag`): `SKU||SerialNumber` 는 HPE 에서 모델 공통 부품번호라
    같은 모델 서버가 dedup·전력 합계에서 한 대로 합쳐졌다. 이미 SKU 로 등록된 항목은 인벤토리 갱신 때 `correctHpeServiceTag` 가 **1회 교정** —
    ⚠ 그 결과 파트 장애·bmusage 키가 바뀌어 열린 장애가 한 번 새로 열릴 수 있다(✅ v2.612 에 `key-migrated` 로 옮기고 화면이 '식별 키 변경' 배지로 보인다 — `partfault/incidents.js`·`partFaultText.js`, v2.742 LEFT-03 정정).
    HPE 팬 `ReadingUnits:'Percent'` 는 rpm 이 아니라 `pct`, Absent 온도 센서는 건너뛴다.
  - ⚠⚠ **범위 admin 의 쓰기 — 이번엔 '등록부 파일 11개' 전체였다**(AUTHZ2611-01·02·03·04, LEFT2611-02·03·07): v2.607 fleetWideOnly 를
    `/vcenters/import {mode:'replace'}` 가 그대로 우회했다(검증 중 신규 발견). 각 파일 상단 `const fleetOnly = fullScopeOnlyWith('<사유>')`.
    `/admin/status` 는 403 대신 범위 필터(`scoped`·`omittedOutOfScope` — 진단 화면이 10초마다 부른다). IPMS·GPU 게스트 설정은 범위 병합.
    **새 admin 라우트 파일을 만들면 '범위 참조 0건' 인지 먼저 볼 것** — 이번 누락은 전부 그 파일들이었다.
  - **엣지가 보낸 region 이 등록부 region 을 덮지 않는다**(AUTHZ2611-05, `store.js withRegistryRegion` — site·점검중 두 분기).
    지역 범위(`scope.regions`)가 스냅샷 region 으로 판정되므로 덮어쓰면 엣지가 범위 경계를 정한다(v2.548 F5 계열).
  - ⚠⚠ **DB 를 못 쓰면 200 이 아니라 503**(CEN2611-03 = EDGE-04 = DB-03 — CVP·SAN 포트 사용량): 200 + `unavailable` 을 엣지가 성공으로 읽고
    커서를 전진해 **표본이 영구 소실**됐다. 형제 guest-disk·vmseries 는 이미 500 이었다(계약 비대칭). 엣지는 구버전 중앙의 `unavailable` 도 실패로.
    DB 불가는 래치라 엣지가 매 주기 재전송한다 — 콘솔은 `createChangeLogger` 로 줄인다.
  - **CVP push**: 꽉 찬 페이지는 같은 호출에서 이어 보낸다(`CVP_PUSH_MAX_ROUNDS`) · `backlogRows`·`lostUnsent`(prune 이 미전송분을 지움) ·
    비-2xx 본문 사유 · `touched < touch.length` 면 `_sent` 삭제. 수신 이름은 `canonicalAgent`(대소문자 무시 저장 + 변형 키 정리 — v2.604 규약의 CVP 누락).
  - **CVP 수집**: 요청 시한 `min(30초, 남은 예산)` · counters·bgp 앞 예산 확인 · 시한에 걸린 장비는 `aborted`(pending 이 아니다) ·
    `_partsAt` 은 부품을 실제로 읽었을 때만 · presence 긍정값만 있으면 unknown(fault 아님) · 0대 보고면 prune 1시간 보류(`CVP_ZERO_PRUNE_HOLD_MS`) ·
    `speed2p5Gbps` · 포트 델타 간격에 실행 소요를 더한다 · 파트를 안 읽은 주기에 extra 를 보존 · '지금 수집' 큐 시한은 설정의 장비 시한.
  - ⚠⚠ **WAL/SHM 은 본체 권한을 복사한다 — chmod 는 PRAGMA 전에**(DB2611-01, `util/sqliteOpen.js chmodDbFiles`): chmod 가 첫 쓰기 뒤면
    12종 DB 의 `-wal`/`-shm` 이 0644 로 생기고 재시작해도 남았다. `db.location()` 으로 본체 + 기존 wal/shm 을 0600(ipam 은 wal:false 라 제외).
    `dbLocation` mkdir 은 0o700. **새 DB 모듈은 openSqlite 를 쓰거나 생성자 직후 이 헬퍼를 부를 것.**
  - **CVP DB**: `samplesAfter` 는 `+agent = ''` 로 인덱스를 우회(EXPLAIN 에 TEMP B-TREE 없음을 고정 — 25.7→5.7ms) · 적재는 2,000행 트랜잭션,
    **양보는 COMMIT 뒤**(트랜잭션을 연 채 양보하면 같은 연결의 다른 요청이 BEGIN 에서 실패한다 — 재현) · prune 은 enabled 와 분리 · 일 롤업 오류 합에 `_n`.
  - **웹**: 수집 전 vCenter 의 가상화율은 '—'·회색 '미수집'(`virtRatioText.js`) · 늦게 온 이전 응답 버림 5화면 · 조회 실패를 '없음' 으로,
    삭제 실패를 무음으로 보이던 7화면 · HPE 전용 대역 편집 시 root 주입 · CVP KPI 부분 합(못 읽은 장비 수) · `<0.1%`.
  - 그 밖: iDRAC 로컬 임시 스캔은 주기 스캔과 같은 잠금(`tryAcquireScan` — 409 busy)과 인증 회로 차단기 · 시한 env 상한 2곳 ·
    IPAM 원장 조립 행당 1회 파싱(약 28% 단축, **옛 판본과 5조합 deepStrictEqual**) · 스캔 대역 단건 IP 비정규 표기 거부 · FinOps 빈 칸 ·
    수집 서버 URL 끝 슬래시 정리 선형화(`util/trimSlashes.js`) · 중앙→엣지 호출 태그 5곳.
  - ⚠ **속도 절대값 테스트는 CPU 에 따라 깨진다**: `audit2606g` 의 '옛 정규식 > 150ms' 가 이 컨테이너에서 110ms 로 나와 전량 테스트가
    실패했다 — `tOld > 40 && tOld > tNew × 5`(상대 비율)로 바꿨다. **ReDoS 회귀 테스트는 비율로 쓸 것.**
  - 남긴 것: ✅ 파트 장애 키 변경 배지(COL-01 — v2.612 `key-migrated`) · CVP BGP 피어 IP 가림(AUTHZ-06, 정책 판단) · pdu 등 다른 표본 커서 push 의 같은 모양 ·
    `/idrac/:id/gpu-probe` GET 로그인 · 실장비(iLO·CVP·구버전 엣지) 미확인 — 전부 가짜 서버·합성 입력 재현이다.
- ⚠⚠ **v2.612 — 20차 점검 확정분**(사용자 요청 "코드 리뷰 보안 패치, 성능 개선 등" · 선택 10축 병렬 + 반증 · 전체 검증.
  확정·부분 확정 약 45건, 반증 7건. 회귀 `test/audit2612{a..e}.test.js` + 웹 `audit2612f.test.js` 외. 상세 `docs/AUDIT-2026-09-25b.md`):
  - ⚠⚠ **범위 관리자 차단은 '파일 단위' 로 훑어야 한다 — 이번엔 `routes/api/*` 였다**(AUTHZ2612-01~08): v2.607·v2.611 이 `routes/admin/*`
    등록부 파일만 훑어, 스토리지·PDU·SAN 장비 내보내기·삭제·일괄 수집, 중계 토폴로지(전 사이트 IP·SSH 계정 · PUT 으로 전체 삭제),
    RMA 원격 명령, 베어메탈 스토리지·계정 볼트, 성능 모니터 hang 로그, 전 법인 공통 설정(SAN 사용량 보존일 · 스토리지·PDU 주기·임계)이
    범위 관리자에게 열려 있었다. **같은 파일의 목록 GET 은 이미 403 이었다**(형제 누락). 이제 그 파일들의 adminOnly 라우트 전부가
    `fullScopeOnly`/`fleetOnly` 이고 `audit2612a` 가 **소스 스윕으로** 고정한다(새 adminOnly 라우트를 게이트 없이 더하면 실패).
    `relaytopo`·`relaycheck` 의 `!admin &&` 예외(admin 은 통과)도 없앴다 — v2.607 이후 범위 관리자는 '관리자' 가 아니라 '범위 계정' 이다.
    비상 정지는 요청자·승인자 모두 전체 범위여야 한다. ⚠ **새 admin/api 라우트 파일을 만들면 '범위 참조 0건' 인지 먼저 볼 것.**
  - ⚠⚠ **대량 이동·적재는 요청 경로에서 한 문장으로 하지 않는다**(PERF2612-01·02 — v2.611 이 만든 회귀): CVP 이름 변형 병합이
    `UPDATE OR IGNORE`+`DELETE` 한 문장으로 100만 행에 약 13초 정지했다. 5,000행 rowid 청크 · **COMMIT 뒤에만** 양보 · 백그라운드
    single-flight(`{wait:true}` 로만 기다림) · 같은 날 일 롤업은 **합친다**(버리면 표본·피크 소실 — RECENT2612-04). `saveDevices` 도 30대마다 커밋.
  - ⚠⚠ **자격증명을 싣는 요청은 리다이렉트를 따라가지 않는다 — `resilientFetch` 밖의 클라이언트도**(SEC2612-02·03): 전역 fetch 기본
    follow 가 307 대상(루프백 포함)으로 계정·비밀번호 본문을 다시 보냈고, IP 리터럴 대상은 SSRF lookup 을 타지 않는다. CVP 는
    `redirect:'manual'`(3xx = 실패), Redfish·OME 는 `redfish.bmcFetch`(같은 출처 + 같은 호스트 https 상향만, 최대 3회, 호출자 signal 유지).
    ⚠ `resilientFetch.fetchFollowing` 을 그대로 쓰지 말 것 — 호출자 signal 을 자체 타임아웃으로 덮어 v2.417 세션 절단이 깨진다.
  - **파서 누적은 제자리로**(SEC2612-01): `{...prev, ...fields}` 를 반복하면 O(n²) — CVP 8천 건 11.7초. 개체당 필드 상한 400 + `droppedFields`.
  - ⚠⚠ **등록부를 못 읽었으면 '빈 목록' 을 내려보내지 않는다**(LEFT2612-01 — v2.605 가 남긴 것): 손상 → `preserveCorrupt` → 빈 목록 →
    설정 pull 이 `ok:true` 로 엣지 장비·스냅샷·관리 계정을 지웠다. 등록부 5종 `registryLoadError()` · 설정 pull 5경로 503 `registryUnreadable` ·
    **원본이 없고 `.corrupt.*` 만 있으면(손상 뒤 재시작) 역시 못 읽은 것**이다. 재수집 큐를 꺼내기 전에 검사한다.
  - **중앙 → 엣지 '동작' 요청은 재전송하지 않는다**(EDGE2612-01): `resilientFetch` 는 메서드를 보지 않고 재시도한다 — 엣지 라우트가
    동기(끝까지 기다림)라 시한 뒤 재전송이 같은 스캔·수집을 동시에 두 번 돌렸다(로그인 두 배). `retries:0` + 엣지 409 `busy`(iDRAC 스캔은
    주기·지금 스캔·임시 스캔·폴 워커와 **같은 잠금** `tryAcquireScan`). **새 중앙 → 엣지 POST 는 멱등인지부터 볼 것.**
  - 그 밖: 위임 0건 엣지는 CVP 상태 칸을 차지하지 않는다(`noDelegation`) · CVP 파트 조회는 '시도함' 이면 주기를 넘긴다(전부 404 인 장비를
    매 주기 다시 묻고 '시간 예산' 탓을 하던 것) · `disconnected`→down · 모르는 hwStatus 는 unknown · BGP prefix 부분 합은 '최소' ·
    NIC 사용률 100% 초과는 null + 사유(v2.578 D3) · `toBytes('3 tiers')` · PDU VA ×1 · 빈 팬 슬롯 absent · HPE 서비스태그 교정 시 파트 장애는
    `key-migrated` 로 옮긴다(알림 재발송 없음) · 임시 스캔은 인증 실패를 기록하지 않는다 · GPU 게스트 엣지 배포도 `droppedSecrets` ·
    ping 추이는 MIN/MAX 단독 · `sftpReadFile` 크기 상한 · 웹 늦은 응답·조회 실패를 0 으로 보이던 7화면 · 표 minWidth 10곳.
  - 남긴 것: ✅ PERF2612-03(백업 gzip 비동기 — v2.620) · ✅ `corruptOnlyReason`(registryCore 하나 — v2.613) · ✅ CVP BGP 피어 IP 가림(v2.640) — v2.741 LEFT-10 정정.
    남은 것: DB2612-03(LRU 가 prune 핸들 닫음 — vCenter 48개 초과) · GPU 배포 이름 대소문자 · 엣지 `bmstorWorker` 잠금 공유. 실장비(CVP·iLO·OME 리다이렉트 동작)는 보지 못했다.
- ⚠⚠ **v2.613 — 특수 기능·신규 기능 아키텍처 점검(1단계) 확정분**(사용자 요청 "신규 기능, 특수기능 아키텍처 점검" ·
  선택 "둘 다(점검 먼저 → 그 결과를 화면으로)" · 전체 검증. 8축 발견 96 = 확정 57 · SPLIT 25 · 가능성 6 · 반증 8 → 파일이 겹치지
  않는 8그룹 병렬 수정 + 그룹별 워크트리 변이 검증. 회귀 `test/audit2613{a..h}.test.js` + 웹 `audit2613a/b.test.js` 외.
  상세 `docs/AUDIT-2026-09-25c.md`. 2단계(운영 포탈이 스스로 도는 '아키텍처 점검' 화면)는 v2.614):
  - ⚠⚠ **카탈로그의 `adminOnly` 는 이제 실제 API 게이트와 일치해야 한다 — 테스트가 docs/API.md 게이트 열과 대조한다**
    (CATALOG2613-01, `web/src/views/audit2613a.test.js`): v2.555 가 "adminOnly 는 표시 관례이고 접근제어가 아니다" 라고
    적은 뒤 15개가 양방향으로 어긋난 채 남아 있었다(관리자 전용 라우트인데 카드는 열려 있거나 그 반대). 새 도구를 넣을 때
    플래그를 라우트 게이트와 맞추고 `node scripts/api-doc.mjs` 를 돌릴 것(그 문서가 대조 원천이다).
    · 잠금 판정은 `views/toolVisibility.js lockReasonOf` 하나 — 카드 그리드·V4 내비·⌘K 팔레트·pages/Tools 가 같은 함수를 쓴다
      (예전엔 V4 내비가 잠금을 표시하지 않았다). 소유 화면 밖에서 `/api/tools/<seg>` 를 부르는 파일은 `toolAllowed(키)` 를
      먼저 본다(IPMS 대조·NSX 세그먼트 — 웹 스윕이 허용 목록과 대조).
    · **새 도구의 `/api/tools/<seg>` 는 세그먼트 == 카탈로그 키**다(`auth/toolAccess.js` 머리말 규약). 다른 것은 동결된
      `LEGACY_SEGMENT_KEYS`(18)뿐이고 늘리면 테스트가 실패한다. `TOOL_PATH_KEYS` 의 `current-users`·`horizon-sessions` 는
      `curuser` 로(예전 선언은 사실이 아니었다).
    · 도구 안 서브탭은 `useHashTab({base:['tools',<k>]})` 로 URL 에 싣는다(포탈 점검·통신 점검·파트 장애). ⚠ SanSwitchTool 의
      `tab` 은 장비 모달 안의 탭이라 대상이 아니다(검증 표가 틀렸다 — 장비 id 없는 딥링크는 뜻이 없다).
    · 옛 상단 주소 `#/explore`·`#/nsx` 도 `MOVED_TABS` 로 옮긴다(v2.592 규약의 누락 2건).
  - ⚠⚠ **중앙 pull 사다리는 `central/edgePull.js pullFromEdge` 하나**(CONTRACT2613-01·EDGE2613-02): 엣지 로그·bm-usage·토큰
    점검이 각자 등록부→fetch→상태코드→본문 판정을 갖고 있어 같은 404 본문을 셋이 다르게 읽었다. 새 '중앙이 엣지에서 당기는'
    경로는 이 함수를 쓰고 `EDGE_PULL_KINDS`(10종) 안의 kind 만 낸다(웹 `edgeLogText.FETCH_KIND_TEXT` 와 1:1 — 테스트 대조).
    · 엣지 최소 버전은 서버가 상수로 갖고 응답에 싣는다 — CVP `MIN_CVP_EDGE_VERSION='2.608.0'`(kind old-version/
      unknown-version/silent/waiting) · 통신 점검 `MIN_EDGE_VERSION='2.552.0'`. '첫 보고 대기' 는 **기다리면 되는 경우에만**.
  - ⚠⚠ **SAN 스위치·PDU 도 상태 전용 push 를 보낸다 — 단 중앙이 2.613 이상일 때만**(EDGE2613-04, `agent/centralStatusOnly.js`
    `DEVICE_STATUS_ONLY_MIN_CENTRAL`): 수신 분기(`statusOnly:true` 면 목록을 건드리지 않는다)가 이 릴리스에 생겼으므로 구버전
    중앙에 빈 목록을 보내면 **목록이 지워진다**. 지원 여부는 health-probe 버전으로 필요 버전별 캐시(1h/실패 5m). storage 의
    `STATUS_ONLY_MIN_CENTRAL='2.581.0'` 은 그대로. v2.583 이 설계로 남긴 EDGE-3 을 닫았다.
    · sanswitch push 단일비행은 형제 5개와 같은 `_busy(프라미스)+_again` — `sanSwitchConfigPull` 의 `BUSY_REASON` 대조·
      `sleep(2s)×90` 루프는 삭제했다(합류 결과를 기다리면 된다). 거절 요약은 `util/centralReply.js dropSummaryOf` 하나
      (`dropped` 객체·`coerced`·`zoningTrimmed`·`evicted` 까지 읽는다 — `readDropSummary` 사본 3벌 삭제).
    · `/api/central/*` 51개의 인라인 토큰 게이트 쌍은 `requireCentral()` 미들웨어 하나(404→403 순서·본문 3변형 보존).
      `scripts/api-doc.mjs GUARD_NOTE` 에 등록했다.
  - ⚠⚠ **상태 파일을 만드는 헬퍼가 자기 파일명을 등록한다**(`util/stateFiles.js registerStateFile`, PERSIST2613-01·08):
    v2.590 P1 이 이름 목록으로만 막아 CVP 의 `central-agent-cvp.json`·`cvp-push.json` 이 백업 '설정 변경' 감시에 다시 잡혔다.
    `createDebouncedWriter`·`createActivityLog`·`createAuthGuard` 가 등록하고 `backup/service.js isRuntimeStateFile` 이 등록부도
    본다. **새 상태 파일 헬퍼는 등록할 것** — 스윕 테스트가 호출부 파일명 전부를 상태로 판정하는지 본다.
    · 등록부 5종(storage·sanswitch·pdu·cvp·bmstor)의 손상 판정·원소 필터·`devicesForThisNode/ForAgent` 는 `util/registryCore.js`
      하나. ⚠ 동작 차이: `devicesForAgent('')` 는 이제 `[]`(빈 이름이 중앙 직접 장비와 짝지어지지 않는다).
    · SQLite open 사본 3벌(storage/db·horizon/sessionDb·metrics/db)을 `util/sqliteOpen.js openSqlite + createLockRetry` 로 —
      `audit2611c` 의 이름 예외를 지워 일반 스윕(`new DatabaseSync(` ∧ ¬`openSqlite(` = ∅)이 전부를 본다.
    · 파트 장애 보존일은 설정 `retentionDays`(30~3650, 기본 730) + env `PARTFAULT_RETENTION_DAYS`(0 = 전부 보관). 화면
      `retentionText` 가 0 일을 빈 조각으로 두지 않는다(예전 `db?.retentionDays ? … : ''` 는 '전부 보관' 이 사라졌다).
  - ⚠⚠ **서비스 점검 대상은 `edgelog/spec.js STATUS_SPEC collect.*` 에서 파생한다**(RUNTIME2613-01, `health/services.js MODS`):
    고정 13항목이라 폴러 26개(vCenter 로그·용량 샘플러·인증서 감시 …)를 점검하지 않았다. **spec 에 collect.* 를 더하면 MODS 에도
    한 줄** — `audit2613g` 의 spec ⊆ MODS 검사가 먼저 깨진다. 응답 `coverage` 가 대상 밖 push/pull 워커를 말한다(웹 표시는 남은 일).
    · 기동 스태거 `STAGGER_STEP_MS = min(1500, floor(60000/N))` — 폴러 74개면 마지막 기동 59초(전 110초).
    · bmusage OS·ENT 세션 예산은 기동 시 장비 시한 − 5초로 자른다(`coupleBudget`, 잘랐으면 console.warn 1줄) — v2.550.3·v2.554
      의 '예산 < 시한' 산수를 코드가 강제한다. storage cliSsh(150s) vs poller(180s)는 아직 상수 관계다(남은 일).
    · `gpu-guest-data`·`fleet` push 는 BIG_JSON 등록 + gzip + 413 로그(v2.503 체크리스트의 누락 2곳).
  - **의존 방향**: `agent/envTimeout.js`·`agent/central404.js` 본체는 `util/` 로(옛 경로는 재수출 — `config.js` 는 util/·security/·
    내장만 import, arch2579 ②-c). '순환 회피' 라 적힌 동적 import 3곳은 순환이 없어 정적으로 바꿨다 — **동적 import 에 '순환'
    주석을 달려면 실제 되돌이 경로가 있어야 한다**(테스트가 BFS 로 확인, 진짜 3곳은 동결 목록). 정적+동적 이중 import 잔여 7곳은
    `KNOWN_STATIC_DYNAMIC_DUP` 로 고정(늘면 실패). 설정 pull 4종(gpuGuest·pdu·storage·users)은 404 를 `classifyCentral404` 로 가른다.
  - **웹 공용 코어**: 화면은 `/auth/me` 를 다시 부르지 않는다 — `api.hasRole`·`getCurrentUser()`(인증 꺼짐이면 App 이 `/auth/config`
    의 `serviceHubUrl` 을 Anonymous 사용자에 싣는다) · `util/fmt.fmtBytes(null) === '—'` · 상대시각은 `relTime.agoText`·
    `util/fmt.fmtAgo`, 톤 색은 `views/tools/toneVar.js` · 직접 `fetch(` 대신 `delJson/downloadFile`(IpamNet 의 1곳은 403·409 를
    성공처럼 보이던 무음 실패였다) · 온도 임계는 `serverTemp/board.js` 상수. 웹 스윕 4종이 사본 0 을 고정한다.
    ⚠ 그룹 보고가 '사용 0' 이라 적은 `PortalCheck.jsx` 의 `ago` 는 사용 중이었다(:225) — **'죽은 코드' 판정은 grep 결과를 붙일 것.**
  - **테스트·문서**: 설정 pull 진입 함수 4종을 목 중앙으로 실제 호출(`edgeSweep2574` IMP-06 이 `(push|pull|run)\w*(Now|Once)` 30개를
    열거) · `*Status` 스윕이 `async` 도 잡는다(spec 에 `collect.vcLogs`·`collect.capacity`·`collect.certs` 추가) · 2줄 stripComments
    사본 24파일 → `test/_stripComments.js` · 절대 시간 단언은 1초 상한 + 입력 확대(회귀 시 수 초) · `docs/ARCHITECTURE.md` 모듈
    지도·`docs/INDEX.md` 목록은 `scripts/arch-doc.mjs` 생성(CI `--check`). **docs/*.md 를 추가하면 생성기를 다시 돌릴 것**
    (이 릴리스의 감사 문서를 추가한 뒤 `audit2613h` 가 실제로 그것으로 실패했다).
  - ⚠ 작업 방식: 첫 수정 워크플로 8개가 전부 세션 한도(`session limit`)로 즉시 실패했다 — 작업 트리는 깨끗했으므로 한도 해제 뒤
    **처음부터 재실행**했다(v2.607 규약). 그룹 보고의 '리드가 할 것' 은 `scratchpad/arch2613/LEAD-TODO.md` 에 모아 통합에서 전부 처리했다.
- ⚠⚠ **v2.618 — 전면 점검(6축 병렬) 확정분**(사용자 요청 "코드 수정·튜닝·오류 수정·튜닝 포인트·보안·메모리 누수·코드·아키텍처 점검".
  상세 `docs/AUDIT-2026-09-26.md`, 회귀 `server/test/audit2618.test.js` + 웹 `views/audit2617.test.js`(v2.747 에 version_5/ 에서 옮김)):
  - ⚠⚠ **새로 만든 상한·게이트는 '인증된 저권한 계정' 이 점유할 수 있는지 먼저 볼 것**(SEC-1 — v2.617 초판이 그랬다): 전역 풀 하나를
    세션(viewer 포함)과 엣지가 나눠 쓰면 느린 본문 몇 개로 엣지 수신 전체가 막힌다. 계열별 풀 · 요청자당 상한 · 본문 읽기 시한이 짝이다.
  - **503 에 Retry-After 를 실었으면 받는 쪽이 따르는지 확인할 것**(ARCH-2) — `resilientFetch.retryDelayMs`(429·503, 상한 30초 + 흔들림).
  - ⚠⚠ **조회 실패를 빈 목록으로 삼킨 화면에 '저장' 버튼이 있으면 데이터 소거 경로다**(WEB-2 — vCenter 순서). 실패는 따로 들고 저장을 막고,
    서버도 빈 목록 저장은 명시적 초기화일 때만 받는다. 설정 화면을 만들 때 '불러오기 실패 → 저장' 순서를 먼저 떠올릴 것.
  - **env 숫자의 빈 값(`KEY=`)은 미지정**(`config.js numEnv` — BUG-1). `Number('') === 0` 이 '0 = 끔' 계약과 만나면 빈 줄 하나가 기능을 끈다.
  - **vCenter 상태 개수는 `consoleData.vcStatusCounts` 하나**(ARCH-1) — 롤업의 `vcentersPending`·`vcentersUnreachable` 를 읽는다.
    '전체 − 연결 − 점검' 뺄셈을 새로 쓰지 말 것(첫 수집 중·비활성을 불가로 센다).
  - 웹 사본 스윕(`audit2617.test.js`): 상대시각은 `relTime.js`, 숫자 판정은 `numOrNull.js` 만.
  - **메모리 누수 측정 결과 — JS 힙 누수 없음**(20분·힙 스냅샷 2장·+0.8MB). RSS 증가는 네이티브(추정). '누수' 로 적기 전에 힙 스냅샷을 볼 것.
  - 남긴 것: ✅ **PERF-1**(→ v2.619 — 아래) · ARCH-7 · ARCH-9.
  - ⚠ 작업 방식: 게시 전 PR 에 다음 버전 작업을 섞지 말 것 — 이번에 **추적되지 않은 새 테스트 파일이 stash 에서 빠져** 이전 릴리스 커밋에
    함께 올라갔다(`git stash` 는 untracked 를 담지 않는다 — `git stash -u` 또는 패치로 백업).
- ⚠⚠ **v2.620 — 6축 감사(버그·코드 개선) 확정분**(사용자 요청 "버그 및 코드 개선" · 선택: 병렬 감사 + 반증 · 전체 검증.
  상세 `docs/AUDIT-2026-09-26b.md`, 회귀 `server/test/audit2620{a..e}.test.js`·`perf2619.test.js ⑦` — 변이 검증 리드 6/6 · A 7/7 · B 15/15 · C 10/10 · D 10/10):
  - ⚠⚠ **'기억(서명)으로 쓰기를 생략' 하는 경로는 쓰기를 내보내는 순간 기억을 비운다**(RECENT2620-01 — **v2.619 가 만든 회귀**): 진행 중인 쓰기 B 와
    되돌아온 내용 A 가 겹치면 A 는 '옛 기억과 같다' 로 생략되고 B 는 seq 불일치로 기억을 못 세워 ipam.db 가 B 로 굳었다. 쓰기는 워커 한 줄로
    순서대로 끝나므로 현재 seq 의 성공만 기억을 세운다. **새로 '같으면 건너뛰기' 를 만들면 진행 중 쓰기와의 ABA 를 먼저 볼 것.**
  - ⚠⚠ **등록부 손상 503 은 설정 pull 만이 아니라 엣지 수신에도**(EDGE2620-01): 수신 라우트가 빈 등록부로 소유 판정을 하면 200 + 삭제·버림이 되고
    엣지는 커서를 전진해 **영구 소실**이다(v2.612 LEFT2612-01 의 형제 누락). 상태 전용 보고는 등록부를 쓰지 않으므로 200.
  - ⚠⚠ **자격증명을 싣는 장비 요청은 `util/noRedirect.js`**(SEC2620-01 — v2.612 SEC2612-02 가 CVP·Redfish 에만 고친 것의 형제 7곳): 전역 fetch 의
    follow 는 307 에 로그인 본문·커스텀 세션 헤더를 다시 보내고 IP 리터럴이면 SSRF lookup 도 없다. ⚠ 동작 변경 — http 로 등록하고 장비의 https
    리다이렉트에 기대던 현장은 '리다이렉트로 응답했습니다' 오류를 받는다(조치: 등록 주소를 https 로). **새 장비 클라이언트도 이 헬퍼를 쓸 것.**
  - **엣지 push 의 이름은 `util/agentNameHeader.js` 로 헤더에도**(RECENT2620-02): 큰 본문 게이트는 본문을 읽기 전에 요청자를 가려야 한다. 한글 이름을
    헤더에 원문으로 넣으면 fetch 가 요청째 던지므로 ASCII 안전할 때만 싣는다(본문 agent 와 **같은 값**만 — 개별 토큰 바인딩 대조). 이름 없는 엣지를
    IP 한 칸으로 묶지 않는다. ✅ 원문 헤더를 싣던 나머지 워커는 v2.629 A6-01 에 `agent/agentNameCarry.js` 로 옮겼다(v2.741 LEFT-10 정정).
  - **세션 큰 본문 풀은 경로 권한을 먼저 본다**(`bigJsonGate sessionBigBodyAllowed` — viewer 가 풀을 점유해 admin 붙여넣기가 503) · 게이트 503 은
    `recordReject(kind:'busy')` · **Retry-After 대기는 abort 를 본다**(`resilientFetch abortableSleep` · `fetchFollowing` 이 호출자 signal 을 합친다 —
    호출자 abort 가 이제 진행 중 요청도 끊는다).
  - **dead-band 계열을 원본으로 읽는 조회는 이월**(SRV2620-02, `metrics/db.js recentAvgStep`·`historyStep`): 0.5℃ 미만 변화를 저장하지 않으므로 짧은 창의
    원본 평균·1시간 미만 버킷은 안정된 호스트를 빼거나 비운다. 이월은 `직전 저장 + maxGap + 5분`·마지막 실제 샘플(`lastSeen`)까지만.
    ✅ 실내 온도 1d(30분 버킷)도 v2.628 에 `historyStep` 으로 옮겼다(v2.741 LEFT-10 정정).
  - **낡은 vCenter 는 지표 적재에서 뺀다**(SRV2620-03, `metrics/sampler.js staleVcenterIds`): LASTGOOD_HOLD·위임 캐시가 서빙하는 마지막 값을 매 주기
    '지금 값' 으로 쌓으면 평탄선이다(v2.504 iDRAC 규약의 vCenter 판). 빠진 vCenter 가 있으면 전체('') 합계는 적재하지 않는다(부분 합 = 거짓 하락).
    `updateVmStats`(라이트사이징 인메모리)는 같은 유형이 남아 있다.
  - 그 밖: 폴더 사용량은 전체 이름 지문(`name_set`)으로 '삭제·신규' 와 '순위 밖·순위 진입' 을 가른다 · 엣지 설정 push 는 상태 파일 제외 + gzip + 413 1회
    재전송 · 백업 gzip 비동기(`createBackup`·`restoreCentral` 은 이제 async, 백업끼리 직렬) · 불통 엣지는 pull 큐 뒤·재시도 0 · 스토리지·SAN 엣지 보관
    키 정규화 · DataCenter 빈 순서는 `clear:true` 만(v2.618 vCenter 순서와 같은 모양 — **조회 실패 → 저장** 경로를 가진 화면을 만들면 먼저 볼 것) ·
    V5 상태 카드는 `healthError`·`upgrading` 을 먼저 말한다 · iDRAC 스캔 대역·결과·로그 **조회**도 fleetOnly · 파트 장애 `lastView`·CVP `maskErrText`.
  - 남긴 것: SRV2620-04(시계열 일 버킷 UTC 경계 — 차트 경계가 바뀌는 설계 판단) · WEB2620-06(V5 법인 선택의 vCenter 탭 적용) · PERF2620-02(LRU 가
    prune 핸들 닫음 — vCenter 48 미만이면 도달 불가) · 백업 `JSON.stringify` 동기 몫 · puller 첫 주기(실패 이력 전) 불통 엣지 약 61초.
- ⚠⚠ **v2.621 — 6축 감사(버그·코드 개선 2회차) 확정분**(사용자 요청 "한번 더" = v2.620 과 같은 방식. 발견 36 = 확정 32 · 가능성 3 · 반증 1,
  6그룹 + 리드 통합. 상세 `docs/AUDIT-2026-09-26c.md`, 회귀 `server/test/audit2621{a,b,c,d,f,lead}.test.js` + 웹 `views/audit2621e.test.js`·
  `views/tools/audit2621f.test.js`·`serverTemp/board.test.js` — 그룹별 변이 검증 전부 통과):
  - ⚠⚠ **`ErrorBox` 는 문자열·Error·HttpError 를 다 받는다 — 정규화는 `accessDeniedText.errorBoxInput` 하나**(WEB-01·RECENT-01 — **v2.620 이
    만든 회귀**): v2.620 이 `setLoadErr(e)` 로 객체를 넘기자 4xx 하나로 탭 전체가 React #31 로 죽었다(12곳). 403 은 권한 안내, 5xx 는 서비스 안내.
    ⚠ 오류 객체를 상태에 넣었으면 **그 상태를 글자로 그리는 다른 곳**(`폴링 오류: {err}`)도 문자열로 바꿀 것 — 같은 크래시가 된다.
    403 은 다시 물어도 결과가 같다 — 폴링하는 화면은 403 이면 **폴링을 멈춘다**(긴급중단·폴더 사용량 2화면·트래픽 분석·iDRAC 스캔 잡).
  - ⚠⚠ **step 채움을 넣었으면 점 상한도 다시 계산할 것**(RECENT-02 — v2.620 회귀): 빈 버킷도 점이 되자 5000점 상한이 '1주·분' 을 3.47일로
    조용히 잘랐다. 상한은 기간을 덮는 버킷 수(상한 1주×분)이고 넘치면 `truncated`·`coveredSince`·`limit` 을 싣는다 — 모달이 `histCutNote` 로 말한다.
  - **'못 읽은 것' 을 정상으로 보고하지 않는다 — 이번엔 일일 헬스체크**(DATA-02): 경보 미조회·첫 수집 중·낡은 위임·점검중 vCenter·사용량 미상 DS 는
    섹션 `unknown`('확인 불가') 이고 전체 순서 crit > warn > unknown > ok. 점검중 vCenter 샘플 제외(RECENT-03)는 `unreadVcenterReasons` 하나 —
    첫 수집 중(pending)은 **일부러 뺐다**(push 하지 않는 site 가 전체 합계를 영원히 막는다 — 판단 필요로 남김).
  - **시각 오프셋 변환은 `loganalysis/parse.js` 와 같은 식**(DATA-01): `+0900` 이 `++09:00` 이 되어 게스트 로그인 실패가 전부 '지금' 으로 적재됐다.
    저널이 있으면 저널만 읽는다(rsyslog 가 옮겨 적은 secure 와 이중 적재). `runGuestScript` 의 stdout 상한은 `outMax`(기본 2000 — 호출부 불변) ·
    잘리면 `stdoutTruncated` — 로그인 조사는 32,000자(tail 80줄의 **최신** 줄이 앞 2000자 밖이었다).
  - **위임 잡을 순차로 처리하는 엣지에는 한 번에 하나만 준다**(EDGE-01 — `idracScanJobs TAKE_MAX` 1): 전량 인출하면 뒤 잡이 거짓 재대기·gc 로
    결과가 200 과 함께 버려진다. 모르는 reqId 는 410 `unknown-job` · 결과 재수신은 정제본 서명으로 멱등(EDGE-07) · 레거시 할당 스캐너도 공용
    스캔 잠금(`tryAcquireScan('assign')`, LIFE-01). ✅ `captureJobs` 의 모르는 reqId 는 v2.622 LEFT-03 에 410 이 됐다(v2.741 LEFT-10 정정).
  - **엣지 push 3종(스토리지·SAN·PDU)은 `registryLoadError()` 를 먼저 본다**(EDGE-03): 예전 catch 는 죽은 코드라 손상 등록부가 '위임 0대' 로 중앙을
    비웠다(CVP 는 v2.620 에 고쳤다 — 형제 비대칭). 중앙 part-faults 수신도 등록부 손상이면 503(EDGE-04).
  - **설정 push 413 재전송은 뺀 파일을 `retainFiles` 로 밝힌다**(RECENT-09): 중앙이 그 이름의 직전 사본을 유지(`retained`). 구버전 중앙은 몰라서
    교체한다 — 엣지가 `centralRetainUnsupported` 로 상태·콘솔에 남긴다. `AGENT_CONFIG_PUSH_TARGET_BYTES`(기본 15728640).
  - **범위 관리자 차단 — 이번엔 중계 프록시 형제 라우트·GPU 게스트 SSH 테스트·폴더 사용량 조회**(SEC-01~03): 새 게이트 이름
    `fleetReadOnly`·`rawIpFleetOnly` 는 `scripts/api-doc.mjs GUARD_NOTE` 에 등록했다(없으면 apiDoc2563 이 실패한다 — 이번에 실제로 실패했다).
    v2.611 이 '폴더 사용량 조회는 연다' 고 정한 것을 되돌렸다(응답이 RMA 엣지 IP·fileRoots 를 싣는다 — `audit2611b` 단언 갱신).
    GPU 게스트 수집기의 `usableIp` 는 정규식 + 접두 비교라 `000.0.0.0` 이 루프백에 닿았다 → `strictIpv4Num` + `ipBlockReason` + 루프백 상시 제외.
  - **HPE 서버는 목록·CSV·상세에서 벤더로 구분한다**(WEB-04·05, `views/tools/serverVendorText.js` 하나): 엣지 export 가 `vendor`(hpe·dell)를
    싣고 중앙은 그 둘만 받는다(없으면 '벤더 미상' — Dell 로 채우지 않는다). 미지원 장비의 `noCreds` 는 '통과' 가 아니라 '시도 안 함'.
    ⚠ 위임 스캔 결과 정제(`sanitizeIdracScanData`)에도 새 필드를 더할 것 — 이번에도 한 번 빠졌다(v2.611 CEN2611-01 과 같은 유형).
  - 그 밖: 팹 스위치 합산 부분 합은 이월(주기×2) 또는 `partial`(DATA-03) · HPE PSU 센서는 흡기 아님(DATA-04, 가능성) · IPMS 스캔 대역 조회 실패면
    저장 잠금(`vcRangesGate`) · 개요 '사용량 미상 DS N개' 문구(`storageUsageUnknownNote`) · V4 물리 서버 KPI 대체 제거(`physicalServersKpi`) ·
    작업 로그는 같은 틱을 묶어 쓴다(N=60: 83ms → 4ms) · Enterprise 대체 경로 Redfish 는 signal 을 끝까지(공유 세션 POST 제외) · 수집 요청 큐 seen 상한.
  - 남긴 것: RECENT-10 · DATA-05(가능성) · 새 엣지 상태 필드의 전용 문구 · `updateVmStats` 낡은 누적. ✅ `rawGet` 세션 폴백의 거짓 인증 정지(v2.622 LEFT-01 `sessionTransient`)와
    섀시 Sensors 일시 오류의 6시간 absent 캐시(v2.622 LEFT-02 — 404 에만)는 고쳤다(v2.741 LEFT-10 정정).
- ⚠⚠ **v2.622 — 6축 감사(버그·코드 개선 3회차) 확정분**(사용자 요청 "한번 더" = v2.620·v2.621 과 같은 방식. 발견 34 = 확정 26 · 가능성 4 · 반증 4,
  6그룹 + 리드 통합. 상세 `docs/AUDIT-2026-09-27.md`, 회귀 `server/test/audit2622{a..e,lead}.test.js` + 웹 `views/audit2622f.test.js`·`views/tools/audit2622d.test.js`·
  `views/audit2622lead.test.js` — 그룹별 변이 검증 전부 통과):
  - ⚠⚠ **세션 폴백의 '인증 실패' 는 명시적 401/403 뿐이다**(LEFT-01 — `idrac/redfish.js` rawGet): 세션 POST 가 시한·5xx 로 실패하거나 토큰 GET 이
    실패하면 예전에는 Basic 401 로 떨어져 authGuard 가 **멀쩡한 iDRAC 의 주기 수집을 정지**시켰다. 이제 그 경로는 `sessionTransient`(authFailed 없음).
    **새 인증 폴백을 만들 때 '폴백 실패' 와 '자격증명 거부' 를 같은 결과로 합치지 말 것**(v2.535 authGuard 가 그 차이에 기댄다).
  - **'없음' 캐시는 404 에만**(LEFT-02 — Sensors 컬렉션): 503·시한을 6시간 absent 로 기억하면 일시 오류가 6시간 공백이 된다.
  - ⚠ **점검중(maintenance)은 기한 없는 상태다 — 전체 합계를 막는 집합에 넣지 말 것**(RECENT-01 — v2.621 이 만든 회귀): 그 vCenter 행만 빼고
    부분 합(`totalPartial`·`maintenanceExcluded`)을 싣는다. pending 을 뺀 이유(합계를 영원히 막는다)와 같다. unreachable·stale 은 예전대로 보류.
    ✅ 화면은 v2.628 에 `samplerWithheldText`(totalPartial)로 그 사실을 말한다(v2.741 LEFT-10 정정).
  - **같은 이름의 숫자는 판정도 한 벌**(RECENT-02): 일일 헬스체크 '사용량 미상 DS' 는 `store.dsUsageUnknownOf`(capacityGB>0 조건)를 쓴다.
  - **하한값을 추이에 적재하지 않는다**(DATA-02·03 — Horizon·현재 사용자 이름 목록 절단): v2.606 COL2606-01 규약의 누락. 합집합은 `unionLowerBound` 로 '최소 N명'.
  - **'판정 근거 없음' 을 미보호로 세지 않는다**(DATA-05): 이벤트를 수집하지 않은 vCenter 의 VM 은 '판정 불가' 로 따로 센다 — 라우트가 로그 설정과
    조회 창 커버리지를 넘겨야 동작한다(함수만 고치고 호출부를 잊으면 수정이 무효다 — 이번에 그룹 수정이 딱 그 상태였다).
  - ⚠⚠ **위임 잡의 '조용한 삭제' 를 없앤다**(RECENT-03·EDGE-02): 엣지가 잠금 중이면 폴하지 않아 대기 잡이 10분 뒤 기록 없이 지워졌다. gc 는 오류로
    종결하고 보존 뒤 지운다. 잠금 중 생존 폴(`?busy=1`)은 **중앙이 2.622.0 이상일 때만**(`IDRAC_BUSY_POLL_MIN_CENTRAL`) — 구버전 중앙은 busy 를 무시하고
    잡을 주고, 엣지는 받은 잡을 반납할 수 없다. **새 쿼리 플래그로 중앙 동작을 바꾸면 구버전 중앙이 그 플래그를 무시했을 때를 먼저 볼 것.**
  - **모르는 reqId 는 410, 재전송은 멱등**(LEFT-03 capture · EDGE-03 bmstor) · **순차 실행 엣지에는 한 번에 1건**(EDGE-01 RMA — v2.621 iDRAC 스캔 TAKE_MAX 의 형제) ·
    **stored:false·acked:false 는 실패**(EDGE-04 edgeLogWorker).
  - **범위 관리자**: 전역 알림·일일 보고 저장/발송(SEC-01) · GPU 게스트 배포/진단/엣지 사용자/물리 GPU 조회(SEC-03) · NSX 매니저 목록(SEC-04).
  - **웹**: 대상(엣지·vCenter)을 바꾸는 설정 화면은 새 대상 조회가 성공하기 전에 폼을 비우고 저장을 잠근다(WEB-01·03·04·08 — 이전 대상 값이 새 대상에
    저장·삭제되던 것) · 조회 실패를 '없음' 으로 보이지 않는다(WEB-06) · `null GB` 금지(WEB-02) · HPE 서버 상세 제목은 모든 진입점이 `detailServerOf` 를 쓴다(RECENT-04).
  - 남긴 것: curuser `partialRows` 표시 · 물리 GPU·NSX 403 의 권한 안내 컴포넌트화. ✅ 용량 추이 화면의 `vmperfStale`·`vmStatsSkipped` 표시는 v2.628 `samplerWithheldText` 가 한다(v2.741 LEFT-10 정정).
- ⚠⚠ **v2.628 — 6축 감사("프로그램 개선해줘") 확정분**(상세 `docs/AUDIT-2026-09-27b.md`, 회귀 `server/test/audit2628{a,b,d}.test.js` +
  웹 `views/tools/audit2628a.test.js`·`views/audit2628c.test.js`(v2.747 에 옮김)·`views/audit2628d.test.js` — 그룹별 변이 검증 전부 통과):
  - ⚠⚠ **범위 관리자 차단은 `routes/` 최상위 파일도 본다**(SEC2628-01 high — 재현): `routes/upgrade.js` 가 역할만 봐서 범위 관리자가 업그레이드
    설정·적용·재시작·번들 설치를 할 수 있었다. `audit2612a` 스윕은 `routes/api/*`·`routes/admin/*` 만 본다 — `routes/capacity.js`·`routes/auth.js`
    (AD 설정·연결 테스트)도 같은 이유로 빠져 있었다. **새 라우터 파일은 위치와 무관하게 '범위 참조 0건' 인지 먼저 볼 것.**
    ⚠ `routes/auth.js` 의 `const adminOnly = [authMiddleware, requireEnrolled, requireRole('admin')];` 는 **글자 그대로** 둔다
    (`securityAudit2026-08-17` 가 고정한다) — 게이트를 더할 때는 별도 이름(`adFleetOnly`)으로. 새 게이트 이름은 `api-doc.mjs GUARD_NOTE` 에.
  - ⚠⚠ **짧은 이름 색인에 IP 를 넣지 말 것**(C2628-01 high — 재현): `shortOf('10.20.1.11')` 가 `'10'` 이 되어 10.x 로 등록된 iDRAC 서버 전부가
    그 ESXi 호스트와 같은 장비·같은 법인이 됐다(개요 물리 전용 과소 · v2.626 부터 법인별 사용량·수집 대상까지). 짧은 이름이 두 vCenter 에 걸리면
    판정 근거가 아니다(`AMBIGUOUS`). 이름 매칭을 새로 만들 때 **IP·중복 짧은 이름** 두 경우를 테스트에 넣을 것.
  - **법인별 사용량**: 읽히지 않는 vCenter(`metrics/sampler.js unreadVcenterReasons`)의 호스트 값은 대체값으로 쓰지 않는다 · 엣지 행은 그 엣지 주기로
    신선도(`_freshMs`) · 다른 vCenter 의 같은 key 는 조용히 빼지 않고 `keyConflict` · 지표별 대체 + `cpuMissing`/`memMissing` · 출처 합집합은 `mixed`.
    ✅ (v2.629 에 `corpusage edgeRowOf` 로 고쳤다 — v2.741 LEFT-10 정정) **남긴 것 C2628-05**: 엣지 위임 베어메탈(서비스태그 없음)의 중앙 키(`edge:<agent>:<fleetId>`)와 엣지 행 키가 달라 늘 '못 읽음' 이다 —
    fleet push 계약 변경이 필요하다(다음 점검 첫 후보).
  - **배포 인출 기록**: 공유 토큰 인출은 `verified:false` 이고 검증 기록을 덮지 못한다 · 엣지는 받기 전 판을 알리므로 방금 받은 엣지는 `delivered`.
  - **베어메탈 사용률 폴러**: 보존 정리는 켜짐·대상 수와 무관하게 돈다(`pruneTick`, 첫 틱 제외) · 입력 실패는 `sourceErrors` + 분류 실패는 '대상 없음' 이
    아니라 실패 · 404·CENTRAL_URL 없음은 `keptCopy`/`staleCopy` 로 '마지막 배포 사본이 계속 적용된다' 고 말한다(사본 유지 설계는 그대로).
  - 남긴 것: 새 상태 필드(`sourceErrors`·`lastPrune`·`keptCopy`·`staleCopy`·전산실 `stepFilled`)의 화면 문구. ✅ `GET /admin/metrics/settings` 의 범위 관리자 lastRun 은
    v2.629 A6-04 `scopeSamplerStatus` 로 고쳤다(v2.741 LEFT-10 정정).
- ⚠⚠ **v2.629 — '다시 3번더' 1회차 확정분**(상세 `docs/AUDIT-2026-09-27c.md`, 회귀 `server/test/audit2629{a..e}.test.js` + 웹 `views/audit2629{a,f}.test.js` — 그룹별 워크트리 변이 검증 전부 통과):
  - ⚠⚠ **'서버 분석 조회에는 범위를 걸지 않는다'(v2.604) 규약은 폐기다**(AUTHZ2629-03): 범위 관리자는 허용 vCenter 에 귀속된 iDRAC 서버만 본다
    (`routes/admin/idracCore.js scopeIdracServers` — 귀속 = 명시 vcenterId → mappedVcenterId → 서비스태그 ESXi, 귀속 없음 미노출). iDRAC 에 **실시간 로그인**하는
    경로(gpu-probe·inventory?refresh=1·sensors?live=1)는 전체 범위 전용이다. 새 서버 분석 조회를 만들면 이 헬퍼를 쓸 것.
  - ⚠⚠ **엣지 → 중앙 요청의 이름은 `agent/agentNameCarry.js`**(A6-01): 원문 `'X-Agent-Name': name` 은 비-ASCII 이름이면 fetch 가 요청째 던진다. 헤더로 안전할 때만
    싣고 아니면 `?agent=`(중앙 requestedAgent 가 쿼리 → 헤더 → 본문 순서로 본다). v2.620 이 9곳만 옮기고 23곳이 남아 있었다 — `audit2629c` 가 원문 헤더 0 을 스윕한다.
  - **배포분을 교체하는 pull 은 '지우기 전에 검증'**(EDGE2629-01 — svcmon 배정): 새 정의가 거부되면 이전 배포분을 그대로 두고 ack 가 그 사실을 말한다.
  - **회수 가능량은 정지 VM 과 스냅샷이 겹친다**(DATA2629-01·02 — `diskTrend.snapshotReclaimGB`): 정지 VM 의 committed 에 스냅샷이 이미 들어 있다. ✅ 시계열은 v2.630 DATA2630-01 에 `vm_snap_on_gb`(켜진 VM 스냅샷만)를 더해 고쳤다(v2.741 LEFT-10 정정).
  - **같은 서비스태그 = 같은 물리 서버**(A1-2629-01): 키 충돌(keyConflict)은 이름·fleetId 키에만 쓰고, 서비스태그가 같으면 한 대만 센다(`dupSameBox`).
  - 사용자 입력 문자열을 반복문 안에서 가공하지 말 것(AUTHZ2629-01 — 검색어 900KB × VM 2,242 = 3.2초) · 압축 파일은 로드 전에 선언 크기 합을 본다(SEC2629-09).
- ⚠⚠ **v2.630 — '다시 3번더' 2회차 확정분**(상세 `docs/AUDIT-2026-09-27d.md`, 회귀 `server/test/audit2630{a..d,lead}.test.js` + 웹 `views/audit2630{e,f}.test.js`):
  - ⚠⚠ **압축 해제 상한은 '선언' 이 아니라 '실제로 푼 양' 이다**(SEC2630-01 — v2.629 가드의 우회. `svcmon/formats.js zipInflatedSize`): zip 중앙 디렉터리의 크기는
    파일이 스스로 적은 값이다. 로드 전에 각 항목을 `maxOutputLength` 로 실제로 풀어 센다(v2.593 R2593-02 '만들어지는 사본까지 센다' 와 같은 판단).
  - ⚠⚠ **엣지 시각은 원본(`edgeCollectedAt`)과 표시용 clamp(`collectedAt`)를 나눠 싣는다**(A4-02, `routes/central.js stampEdgeCollectedAt`): '지금 수집' 완료 판정·
    중복 제거·기준선은 **엣지 시계 원본**끼리 비교한다(v2.591 R-Q1 '두 시계를 섞지 않는다' 의 수신 쪽 누락). 새 엣지 수신 경로도 같은 규칙.
  - **범위 계정 iDRAC 귀속은 corpAttribution 색인까지 본다**(R2630-01 — v2.629 의 사본 판정이 DataCenter 규칙 서버를 뺐다). 귀속 판정을 새로 쓰지 말 것.
  - **판정 헬퍼를 단건·일괄이 공유한다**(AUTHZ2630-01 — IPAM bulk 가 기존 claim 을 보지 않았다): 형제 라우트에 판정을 인라인으로 두면 한쪽이 빠진다.
  - 게스트 디스크 부분 합은 추이에 적재하지 않는다(A2-01 — v2.606 '부분은 하한' 규약의 누락) · CVP 미연결 포트·모르는 BGP 상태는 down 이 아니다(A2-02·03).
  - 폼은 서버의 '끔(0)' 을 기본값으로 덮지 않고, 바꾼 칸만 보낸다(WEB2630-01·02 — `web/src/views/settingsFormDiff.js`).
- ⚠⚠ **v2.631 — '다시 3번더' 3회차 확정분**(상세 `docs/AUDIT-2026-09-27e.md`, 회귀 `server/test/audit2631{a,b,c}.test.js` + 웹 `views/audit2631d.test.js`·`views/tools/audit2631{c,e}.test.js`):
  - ⚠⚠ **엣지에 배포하는 '설정' 도 손상 판정이 필요하다 — 등록부만이 아니다**(EDGE2631-01 high, `util/settingsLoadError.js`): 설정 모듈이 손상 파일을 기본값(꺼짐)으로 읽으면
    pull 라우트가 그 기본값을 200 으로 전 엣지에 내려 **엣지 사본까지 덮는다**(유일한 정상 사본 소실). 설정 모듈은 `*LoadError()` 를 두고 pull 라우트는 503 `settingsUnreadable`.
    '원본 없이 `.corrupt` 만 있음'(손상 뒤 재시작)도 못 읽은 것이다(v2.612 `corruptOnlyReason` 재사용). **새 중앙→엣지 설정 배포를 만들면 이 판정부터.**
  - **부분 합을 보류할 때 '보류 기준' 이 부분 합이 아닌지 확인할 것**(R2631-01 — v2.630 게스트 디스크): 표시용으로 넣은 부분 합 행이 다음 주기의 '직전 온전한 값' 이 되면 값이 영원히 멈춘다. 행에 `partial` 표지를 두고 보류에는 시한을 둔다(v2.601 '보류에는 반드시 시한').
  - **서버가 null 을 보내기 시작하면 그 값을 그리는 화면을 같은 릴리스에서 맞출 것**(이번 회차 `/summary`·`/tools/waste`·`/top`): `${v}%` 는 'null%' 가 된다 — `unitText` 로.
  - 정렬값 `data-sort={v ?? -1}` 금지 — 값 없는 행이 오름차순 맨 앞에 온다. `?? ''`(STable 이 빈 값을 항상 뒤로 보낸다).
  - 웹소켓 서버는 `maxPayload` 를 준다(ws 기본 100MiB — 프레임 하나로 수백 MB 할당).
- ⚠⚠ **v2.632 — '한번더' 확정분**(상세 `docs/AUDIT-2026-09-27f.md`, 회귀 `server/test/audit2632{a..f,lead}.test.js` + 웹 `views/audit2632{b,f,lead}.test.js`·`views/tools/audit2632c.test.js`):
  - ⚠⚠ **설정 손상 판정은 '배포되는 설정 전부' 에 — v2.631 은 5종만 막았다**(EDGE2632-01 high): 성능점검 배정·SAN 포트 사용량·스토리지/PDU 주기·통신 점검·IP 스캔 배정이 빠져 있었다.
    **새 중앙→엣지 설정 배포를 만들면 `util/settingsLoadError.js` 등록부에 넣고 pull 이 503 또는 `…Unreadable` 표지로 답할 것.**
    ⚠ 엣지가 `body?.x || {}` 로 적용하는 경로는 중앙이 필드를 빼기만 해도 지운다 — 구버전 엣지에는 응답 전체 503 이다(`?intervalsHold=1` 을 보내는 새 엣지만 필드 생략).
  - ⚠⚠ **새 503 을 만들면 받는 엣지가 그것을 '무연결' 로 세지 않는지 볼 것**(AX1-01 — v2.631 회귀): RMA 오프라인 명령은 연락 부재 시간으로 발동한다.
  - **undici 기본 입출력 시한은 300초다 — 그보다 긴 시한은 `resilientFetch.dispatcherFor`**(AX1-03 — v2.631 회귀): 시한만 늘리면 headersTimeout 이 먼저 끊는다.
  - **같은 숫자를 내는 경로(내부·공개 API·화면)는 같은 기준**(AX1-04·AX2-01): 비율의 분모는 설치 용량, 사용률은 읽은 데이터스토어만. 공개 API 대조 테스트는 재구현이 아니라 **내부 라우트 응답**과 비교한다.
  - 그 밖: 범위 관리자 형제 라우트 4곳(중계 프록시 설정·VM 생성 작업·DataCenter 목록·인증서 재확인) · RDP 티켓 필드 상한 · GPU 내보내기 스트리밍 + 동시 1건 · 용량 요약 60초 캐시 · 로그 CSV `(ts, rowid)` 커서 · NSX·Horizon 부분 합 · 이상 탐지 척도 하한 · 인시던트 시각 미상.
- ⚠⚠ **v2.689 — 전체 소스 점검(6영역 분석 → 컨펌 → 7그룹 Opus 병렬 수정) 확정분**(사용자 요청 "전체 소스 분석해서 버그·개선 각 10개 찾아
  중요도 보여주고 컨펌 받고 진행" · 사용자 질문 "분석은 Fable, 실행은 Opus 가 효과적인가?" → 그렇게 했고 **비교 데이터는 없다**(첫 기록 —
  `docs/AUDIT-2026-10-04.md` 그룹별 소요·되돌림 0건). 회귀는 `server/test/{releaseVersions,capacitySummary,g2Backup,g2Compress,g3Audit,g3Gates,
  g3Insights,g4CacheGc}2689.test.js` + 웹 `g5Web2689` + `horizon-uag-monitor/tests/MonitorFixTests.cs` + `uagmon/test/{server,units}2689` — 전부 변이 검증 통과):
  - ⚠⚠ **릴리스 워크플로는 이전 `versions.json` 을 못 받으면 '빈 목록으로 시작' 하지 않는다**(`release.yml` 'Fetch previous versions.json'):
    예전 `download … \|\| true` 한 줄이 일시 오류를 삼켜 새 버전 1개짜리 목록을 만들고, 그 뒤 prune 이 **목록 밖 버전 자산을 전부 지웠다**
    (롤백 경로·이력 소실). 3회 재시도 → 그래도 못 받으면 `gh release view` 로 자산 유무를 확인해 **자산이 있으면 실패**, '정말 처음' 일 때만
    `first=true` 로 prune 생략. `update-versions.mjs` 도 손상 목록은 중단. **이 두 보호를 `\|\| true` 로 되돌리지 말 것.**
  - ⚠⚠ **`/capacity` 요약은 시간 기준 양보 + stale-while-revalidate**(`capacity/evaluate.js`): 호스트×임계 지표 동기 SQL 이 700호스트 합성에서
    3,316ms 정지(최장 30ms 로) — v2.672 '양보는 시간 기준' 규약의 누락 지점. TTL 뒤에는 옛 값을 바로 주고 뒤에서 1건만 재계산하므로 응답
    `summaryRefreshing`·`summaryAt` 이 그 사실을 말한다(✅ 화면은 `CapacityAdvisor.jsx summaryCalcNote` 가 그린다 — v2.742 LEFT-03 정정).
  - ⚠⚠ **세션 연장 상한은 `lt`(원래 로그인 시각) 기준**(`auth/auth.js signToken` · `routes/auth.js /extend`): `iat` 는 연장마다 새로 찍혀
    `sessionMaxHours` 가 밀렸다(연쇄 연장 = 무기한). `lt` 는 토큰에 서명돼 승계되고 구버전 토큰만 iat 폴백. `/extend` 에 `requireEnrolled`.
  - **로그인 감사·활성 세션·실패 분석의 IP 는 `clientIp(req)`** — XFF 원문은 판정에 쓰지 않고 `xff` 필드(64자)로만 남긴다(형제 `auditMiddleware` 는 이미
    그랬다 — 비대칭). `/api`·`/api/svcmon` 에도 `auditMiddleware`(읽기성 POST 제외 목록 `audit.js AUDIT_SKIP` — 새 읽기성 POST 를 `/api` 에
    만들면 여기에 넣을 것, 아니면 감사가 쏟아진다). 게이트: GET `/admin/host-access` 전체 범위+소유자 · `/memtrack` fleetOnly ·
    `/emergency-stop` 은 범위 계정에 `by` 가림(`byHidden` — `audit2612a` 가 '상태는 본다' 를 고정해 403 으로 하지 않았다).
  - **vGPU 사용률 캐시는 `max(주기×3, 15분)` 을 넘으면 적용하지 않는다**(`soapClient.js applyGpuUtilCache` — 값 없음, 0 금지) · 조회 실패 시에도
    적용 루프는 돈다(예전엔 catch 가 적용을 통째로 건너뛰었다) · 캐시는 vCenter 별 Map 이고 수집마다 live ref 로 정리. 삭제 장비 캐시 정리 4곳
    (`storage/poller pruneAreasAt` · `fosSsh pruneCaps` · `redfish pruneSensorPaths`)은 **등록부 손상이면 생략**(빈 목록 = 전부 삭제가 되지 않게).
  - **백업 gz 는 `atomicWriteFileSync` 뒤에만 prune** · `restoreCentral` 은 `failed[]`(라우트가 감사 detail·`note` 에 싣는다) · `collectConfigDirAsync`
    (동기판은 `agent/configPush.js` 가 쓰므로 남겼다) · `util/compress.js` 는 진행 중 gzip Promise 를 공유(`gzPromise`).
  - **`routes/insights.js` 캐시 키는 클램프한 인자**(`originalUrl` 이면 `&_=난수` 로 single-flight 우회) + anomalies/forecast 는 `runHeavyExclusive`
    전역 1건. ⚠ `shared.js memoJson` 의 키 방식은 42개 엔드포인트 공용(`extraKey: scopeKey` 규약)이라 **바꾸지 않았다**.
  - **uagmon(Node)**: 핸들러 전체 try/catch(URL 400 · 그 밖 500) + `unhandledRejection` 로그 · `uncaughtException` 은 **로그 후 종료**(동기 핸들러가
    던진 자리의 미완 프라미스가 `polling=true` 를 영원히 남긴다 — systemd `Restart=always`·데스크톱 1회 재시작이 재기동). 루프백 모드는
    `lib/httpGuard.js`(Host 허용 목록 · 교차 출처 403 · JSON 필수 415 — pyportal `_cross_site` 와 같은 규칙, 데스크톱은 `http://127.0.0.1:<포트>` 로 열어 통과).
    Electron `requestSingleInstanceLock`(**실행 미확인**). 삭제·수정된 대상의 늦은 결과 폐기 · 저장 실패 시 메모리 되돌림 · 로그인 실패 Map 15분 만료.
  - **웹 — 선택(서버·기간)과 다른 응답은 그리지 않는다**(`horizonUsageText.usageRepFor` · `bmStorHistoryText.historyForPeriod`): 응답에 요청 키를 두고
    키가 다르면 null → Loading/오류만. CSV 는 **그려진 응답의 키**로. `CvpTool` 호스트명은 role=button + Enter/Space(행 onClick 과 이중 호출 방지).
  - **패키징**: `install.sh --port`(`^[0-9]{1,5}$`·1~65535)·`--prefix`(`^/[A-Za-z0-9._/-]+$`·`..` 금지) 검증 — `PORT='1/;d;s/x/'` 가 sed 로 들어가
    **portal.env 를 0바이트로 비웠다**(AUTH_SECRET 까지) · `uninstall.sh` 도 prefix 검증(`rm -rf "$PREFIX"` 앞) + otp 링크는 `$PREFIX/app/otp-enroll.sh` 를
    가리킬 때만 삭제 · `release.sh` 날짜 `TZ=Asia/Seoul` · CI 에 `node --test uagmon/test/*.test.js`(디렉터리 인자는 실패한다).
  - ⚠ **NoNewPrivileges — 유닛은 바꾸지 않았다(사용자 판단 사항)**: 본체 유닛 `NoNewPrivileges=true` 아래 `sudo -n firewall-cmd` 는 거부된다
    (컨테이너 `setpriv --no-new-privs` 재현: `sudo: The "no new privileges" flag is set…`). 그 문구는 `isSudoDenied` 에 걸리지 않아 화면은 `unavailable`
    원문만 보였다(분석 보고의 'sudoers 안내' 는 틀렸다) → `hostaccess/service.js NNP_NOTE` 안내만 추가. 실서버에서 유닛 밖 `sudo -u vmportal sudo -n
    /usr/bin/firewall-cmd --state` 와 포탈 화면을 비교해 가를 것. 근본 해결(NNP 해제 또는 헬퍼 분리)은 하드닝 약화라 별건.
    → 정정(보안 잔여 11-27 M-5 · OLD-1 처분 — 사용자 결정 '래퍼로 제한'): firewall-cmd sudo 의 **인자 제한**은 root 소유 인자 검사 래퍼(`/usr/local/libexec/vmware-portal-firewall-cmd` — install.sh 가 설치 · sudoers 는 그 파일 하나)로 했다.
    NNP 아래 본체 sudo 거부 자체는 그대로다(유닛 불변 — 사용자 판단 사항 유지 · 확인 명령 경로는 실행 방식을 따른다 `nnpNoteFor`). 이 문서 끝 '보안 잔여 11-27' 절.
  - **UAG Monitor 1.2**(`horizon-uag-monitor/CLAUDE.md` v1.2 절) — Windows 화면 미확인.
  - 남은 후보(다음 점검 첫 후보): prune 틱 카운터 · `install.sh --user` · hostAccess 변경 라우트 5개 전체 범위 게이트(정책 — v2.741 LEFT-12) · Electron 버전 고정(정책).
    ✅ 고친 것(v2.741 LEFT-10 정정): `capacity hosts` 표 영구 잔존·`Diagnostics.jsx` memtrack 403·uagmon scrypt(v2.740) · REST 폴백 `d.capacity||0`(v2.733 C2-06) · NDJSON 폴백 직접 쓰기(v2.741 LEFT-13 — 7곳 원자 쓰기).
- ⚠⚠ **v2.741 — 전체 소스 점검(10축 발견 → 발견마다 2인 반증 → 12그룹 병렬 수정) 확정분**(사용자 요청 "전체 소스 분석해서 버그 튜닝 개선해줘" · 선택 '10축 + 발견마다 2인 반증' ·
  '전체 검증'. 발견 54 = 확정 47 · SPLIT 3 · 가능성 4 · 반증 0, 고친 것 47건(중복 1 · 일부만 3 · 문서 정정 LEFT-10 포함) · 남긴 것 7건. 상세 `docs/AUDIT-2026-10-15b.md`, 회귀 `server/test/audit2741{a..l,lead}.test.js` +
  웹 `audit2741{c,g,j,lead}.test.js` — 그룹별 변이 검증(고친 파일을 감사 기준 커밋 2726851 판본으로 되돌리면 실패)):
  · ⚠⚠ **직전 릴리스 회귀 둘**: 자동 업그레이드 스캔 대기(v2.737)가 원격 확인 **실패** 한 번에 지워져 2시간 상한이 다시 시작됐다 — 대기를 지우는 조건은 '확인에 성공했고 새 버전 없음' 또는 자동 적용 꺼짐뿐이다(RECENT-01).
    v2.740.1 `hedgedFetch` 가 429·503 의 Retry-After 를 무시했다 — 그 응답을 받으면 `resilientFetch.retryDelayMs` 로 기다리고 그 뒤로는 함께 보내기를 멈춘다(RECENT-04 · v2.617 ARCH-2 규약).
  · **자동 업그레이드 대기**: 실행 중인 VM 복제 잡도 기다린다(`runningVmClones` — `runningScans` 와 나눴다) · 장비에서 분리 실행 중인(재개 가능한) 아이실론 du 는 기다리지 않는다(`resumable`) ·
    번들 push 동시 개수 `UPGRADE_PUSH_CONCURRENCY`(기본 4, 1~32 — 예전 Promise.all 무제한). ⚠ 업그레이드 대기 중 주기 틱이 새 장시간 스캔을 시작하는 것은 남았다(TIMING-03 일부).
  · **실행 중 스캔 기록**(`util/scanJournal.js`): 같은 키(iDRAC 'cycle' 등)의 대기 항목을 key+since 로 구분해 최근 4개까지 두고, 넘친 것은 이력 `superseded` · 재개는 자기 항목만 지운다(TIMING-04 — 예전엔 대역이 조용히 사라졌다).
  · **VM 복제 재시작 중단**(TIMING-01): 실행 중 상태를 잡의 `running` 에 동기로 기록하고, 다음 기동 때 `restart-interrupted` 로 남긴 뒤 그 실행이 만든 portal-clone 스냅샷 하나만 지우고 다시 돈다
    (재실행 2회·48시간 · 정리 실패는 10분 뒤 · 6시간이면 포기하고 수동 삭제 안내 — 화면 ⚠). 꺼진 잡은 수동 실행 때 정리한다.
  · **`adaptiveTimer` 재무장 기준은 '실행 끝'**(TIMING-05) — 같은 값의 변경 알림은 타이머를 건드리지 않는다. IP 스캔은 기동 즉시 전량 스캔하지 않고 마지막 완료 + 주기 뒤(최소 30초), 엣지는 마지막 스캔 시각을
    상태 파일 `ipscan-agent-state.json` 에 남긴다(TIMING-06 — 28곳이 함께 업그레이드되면 전체 스캔이 한꺼번에 나갔다).
  · **아이실론 du**: '지금 수집' 도 동시 상한(`ISIDU_CONCURRENCY` 2)을 지키고 나머지는 대기열(`queued`) · 30분 넘게 돈 실패는 1시간이 아니라 주기 뒤 재시도(DEV-05 — `failLongMs`) ·
    엣지 시계가 앞선 결과는 `edge_ts` 로 중복을 거르고 `clamped` 로 따로 밝힌다(거절 아님 — EDGE-01) · 잘못된 % 주소는 법인 현황으로(RECENT-02) · 보고서 기억 TTL 은 마지막 사용 기준(RECENT-03).
  · ⚠⚠ **인증 실패 판정에서 숫자 401/403 은 HTTP 문맥일 때만**(`util/authGuard.js isAuthFailureText`, DEV-01): 호스트명·경로·포트 속 '401' 이 주기 수집을 인증 정지시켰다. 낱말 규칙(인증 실패·
    authentication fail·permission denied)은 그대로다. 실패 분류는 **시한·출력 상한·이름 해석을 인증 문구보다 먼저** 본다(isidu). ✅ REST 수집기들의 `/401/.test(e.message)` 재던짐은 v2.742 DEV-03 `restCommon.isCredReject` 로 고쳤다(v2.744 LEFT-06 정정).
  · **SSH 세션 예산 — 두 수집기 더**(DEV-02, v2.528 Unity 규약): SAN `fosSsh` 100초(`SANSW_CLI_SESSION_BUDGET_MS`) · Isilon SSH 150초 — 예산 < 장비 시한 산수를 테스트가 고정한다.
    연결 테스트(60초)는 `timeoutMs − 10초` 를 넘긴다. ⚠ `sshExec` 의 exec 시한 하한이 1초라 1초 축척 테스트로는 시한 자르기가 보이지 않는다(정직 기록).
  · **nvidia-smi 가 CSV 대신 드라이버 실패 문장을 내면 그 첫 줄이 사유**다(DEV-04 — 예전엔 '출력이 비어 있음') · 로그 분석 규칙 `gpu-guest-nvsmi-driver` 추가.
  · **권한**: 사용자별 도구 재정의(`matrix.users`)도 목록과 같은 범위 경계(AUTHZ-01, `omittedOutOfScope`·`byHidden`) · VMware 구성 백업 다운로드(`?download=1`)는 `data.csv`(`csvPermIfDownload`, AUTHZ-02 —
    화면 버튼도 `canCsv()`) · VM 프로비저닝 배치 조회는 인증 정지 vCenter 에 로그인 0(AUTHZ-03) · 심층 검색 게스트 탐침은 `directCollectSkipReason` 으로 site·비활성·점검중을 건너뛴다(VC-05).
  · ⚠⚠ **vCenter 로그 뷰어 — 동작 변화**(DB-01·DB-03): 기본 '최근 7일'(24시간·7·30·90일·전체 선택) · 검색어·심각도 조회는 `logs/db.js searchAsync`(조각 + 시간 기준 양보 — 결과는 예전과 같다) ·
    **용량 상한은 '파일 크기' 가 아니라 '사용 중 크기'** 이고 폴러가 VACUUM 을 부르지 않는다(수 초 정지 대신 빈 자리를 새 로그가 다시 쓴다 — 상한을 낮춰도 디스크는 돌아오지 않는다).
    화면 헤더가 '사용 중 · 파일 · 빈 공간' 을 말한다. NDJSON 폴백 재기록 7곳은 원자 쓰기(LEFT-13).
  · **CVP**: 측정 장비 전부에서 못 읽은 방향의 트래픽 합은 0 이 아니라 null('—') · 일부만 못 읽었으면 KPI·법인 행이 부분 합이라 말한다(LEFT-04 — `trafficTotalsText`) · 장비 전력 계산은
    `parse.devicePower` 한 벌(전체 소비 전력과 같은 값 — 반올림은 표시 단계에서만, LEFT-05) · 슬롯 전원 항목은 PSU 로 세지 않는다(`powerSupplies` — 전력 탭 '못 읽음' 분류도 같은 목록, DEV-03).
    센서 상세 캐시 저장은 조각 직렬화 + 비동기 원자 쓰기(LEFT-08 — 60초마다 약 0.2초 정지).
  · ⚠⚠ **VM 스냅샷 크기가 실 vCenter 에서 늘 0 이었다**(VC-01): `layoutEx.file` 을 `<file>` 로만 잘랐는데 vim25 는 `<VirtualMachineFileLayoutExFileInfo>` ArrayOf 모양이다 — `soapParse.layoutFileBlocks` 하나가
    두 모양을 받는다. **업그레이드 직후 `vm_snap_gb`·`vm_snap_on_gb`·회수 가능 추이가 위로 뜬다**(이전의 0 이 틀린 값). 고아 VMDK 소유 집합도 이제 채워진다.
    REST 폴백 VM 의 사용률 결측은 할당·사용 계열에서 빼고 `vmUsageUnknown{cpu,mem}` 로 센다(VC-02 — 화면 문구 samplerWithheldText) · hostcfg 선택 묶음을 건너뛴 주기는 직전 값을 이월하고 10분 뒤 다시 묻는다(VC-04) ·
    스파크라인은 vCenter 당 로그인 1회(LEFT-03 — 20개 묶음 QueryPerf).
  · ⚠⚠ **수집기 라우터는 전역 JSON 파서보다 먼저 마운트한다**(EDGE-02, index.js '되돌리지 말 것' 주석): 그래야 라우트별 본문 한도(set-password·isidu-run 4KB · isidu-test 16KB)가 실제로 먹고, `tokenFirst` 가
    토큰을 본문 해석보다 먼저 본다(토큰 없는 깨진 본문은 400 이 아니라 403). idrac-scan·bmstor-collect 는 1MB 그대로(예전 선언 256KB/512KB 는 적용된 적이 없었다). **새 JSON POST 는 tokenFirst + 라우트 파서를 함께.**
  · **엣지 스토리지·PDU 설정 pull 은 '지금 수집' 결과를 기다리지 않는다**(LEFT-02 — v2.733 SAN C4-02 의 형제): 단일비행 작업(`collectJob`·`collectRun`) · bmstor-collect 는 객체 아닌 원소를 `dropped` 로(EDGE-03) ·
    svcmon `/state`·`/diag` 는 읽기 전용 목록(LEFT-06) · Horizon 기간 집계는 3일 조각 + 양보(DB-02 — 결과·순서 동일).
  · ⚠⚠ **IP 대장 엑셀 내보내기는 워커 스레드다**(LEFT-01, `ipam/excel.js renderIpamWorkbook` + `ipam/excelWorker.js`): 시트 조립은 생성기 `subnetSheetsGen` 하나를 동기판·양보판이 같이 돌고, 워크북 조립·직렬화는 워커에서 —
    결과 파일은 압축을 푼 항목 단위로 예전과 같다(테스트 고정). 실측 400시트 최장 정지 6.5초 → 38ms. 워커를 못 띄우면 인라인(콘솔에 남김) · 시한 10분(`IPAM_XLSX_TIMEOUT_MS`) · 끊기면 멈추고 가드를 푼다 ·
    `IPAM_XLSX_WORKER=0` 으로 끈다. ⚠ 형제 `/tools/waste/export` 는 v2.742 LEFT-05 에 압축만 비동기(`zipManyAsync`)로 바꿨고 워크북 `writeBuffer` 직렬화는 여전히 메인 스레드다(다음 후보 — v2.743 LEFT-05 정정).
  · **웹**: Platform 전체 호스트·VM KPI 와 개요 VM 분포·리전 파이는 미수집 vCenter 를 더하지 않고 '최소 · 미수집 N곳 제외'(WEB-01 — `corpSiteStatus.countable`) · 업그레이드·VM 성능 트래킹은 다시 읽기 실패가
    화면을 오류로 바꾸지 않는다(WEB-04) · 용량 어드바이저 '계산 N분 전'(LEFT-09 일부) · GPU 게스트 진단 vCenter 목록 실패 사유(LEFT-11).
  · ⚠⚠ **CSV 수식 가드 — 음수·순수 숫자는 가드하지 않는다**(WEB-02): 엑셀이 `'-12.5` 를 텍스트로 읽어 정렬·합계에서 뺐다. 규칙은 웹 `util/csv.js`·서버 `util/csv.js`·pyportal `hub/csvio.py` **세 벌이 같고**
    `audit2741j` 가 같은 입력으로 대조한다. **'+' 로 시작하는 값은 계속 가드**(`+82…` 전화번호가 숫자로 바뀌지 않게 — 리드 통합에서 조였다). OS 스캔 CSV 의 사본 `esc` 는 `csvLine` 으로 옮겼다.
  · **패키징**(INJPKG-01·03·05): root 로 부르는 래퍼(vmware-portal-otp·-users·-verify)는 앱 트리 밖 root 소유 사본(`/usr/local/libexec/vmware-portal<prefix>/`)이고 앱 트리는 서비스 계정 권한으로만 실행 ·
    root 로 도는 서명 확인은 uid 0 소유 정책·키 파일만 받는다 · `vp_check_prefix`(install·uninstall 같은 함수)가 시스템 폴더 prefix 를 거부 · 빌드의 config 정리는 허용 목록(`*.example.json`).
  · 남긴 것(다음 점검 후보): LEFT-07(hangLog 실패 경로 보고 — v2.560 수정의 위험 대비 이득이 작다) · ✅ LEFT-12(hostAccess 변경 라우트 전체 범위 게이트·Electron 버전 — v2.743 LEFT-09 에 fleetOnly · electron 33.4.11 로 고쳤다, v2.744 LEFT-06 정정) · VC-03 · DEV-06 · WEB-03 ·
    INJPKG-02(du 출력 4MB 상한) · DB-04(CVP·통신 점검 COUNT) · TIMING-03 주기 틱 보류 · 새 상태 필드 화면 표시(snapshotSave·keptCopy·staleCopy 등) · `/tools/waste/export` 워크북 직렬화(압축은 ✅ v2.742 비동기) · ✅ REST 수집기 `/401/` 재던짐(v2.742 DEV-03 `restCommon.isCredReject` 로 고쳤다 — v2.743 LEFT-05 정정).
  · ⚠ 작업 방식: 분석은 Workflow 5개(축 10개 × 2인 반증), 수정은 12그룹이 같은 작업 트리에서 겹치지 않는 파일만 고쳤다. stop hook 이 WIP 커밋을 요구해 **66e3bed 는 그룹 변이 도중의 `ping/db.js` 되돌린 판본**을 담았다 —
    그 뒤 커밋이 바로잡았다(그 커밋판으로 되돌리지 말 것). GJ 는 같은 이유로 server/src 를 격리 사본에 복사해 변이 검증했다(다른 그룹의 진행 중 변경과 겹치지 않게).
- ⚠⚠ **v2.742 — '세 번 반복' 1회차(10축 발견 → 발견마다 2인 반증 → 12그룹 수정) 확정분**(사용자 요청 "세번 반복" · 선택 '직전과 동일' · '회차마다 릴리스'.
  발견 52 = 확정 43 · 확정(약) 4 · SPLIT 1 · 가능성 4, 고친 것 51(일부만 6) · 남긴 것 1(VC-08 — v2.741 설계). 상세 `docs/AUDIT-2026-10-16.md`,
  회귀 `server/test/audit2742{a..k,lead,m}.test.js` + `uagmon/test/uag2742` + 웹 `audit2742{l,n}`·`tools/audit2742j` — 그룹별 변이 검증(고친 파일을 `89adbd1` 판본으로 되돌리면 실패)):
  · ⚠⚠ **iDRAC 스캔 '교체' 범위는 `idrac/registry.js makeScanReplaceScope` 하나**(DEV-01 high): 예전 replace-datacenter 는 법인 전체를 교체해 같은 법인의 다른 엔트리 등록·
    손 등록·OME 를 지웠다. 등록 항목에 `scanRangeId` 표지 — 지우는 것은 그 표지가 있거나 id 가 주소인 옛 스캔 등록뿐이다. **새 교체 호출부는 scanRangeId·scanRanges 를 넘길 것.**
  · ⚠⚠ **root 서명 확인: 회수는 어느 키 파일에서든, 키 추가는 root 소유 파일에서만**(RECENT-01·INJPKG-01 — v2.741 root 래퍼의 잔여): install.sh 가 root 전용 사본
    `<tools>/trust/release-signing-keys.conf` 를 남기고 root 확인 셋이 env `VP_ROOT_TRUST_COPY` 로 그 사본의 **회수만** 합친다. 서비스 계정 소유 portal.env 의 RMA 유닛·재부팅 요청은
    sudoers 를 넓히지 않는다(이미 설치된 같은 줄만 유지 — INJPKG-03). 상세는 server/CLAUDE.md 서명 절.
  · ⚠⚠ **알림은 발송 대기열 하나(`alerts.js enqueueNotify`)로 보낸다**(TIMING-01): await 없는 동시 발송이 SMTP 인증 정지 가드를 우회했다(첫 실패가 기록되기 전에 같은 계정으로
    여러 번 로그인). 같은 미대기 notify 루프가 relaycheck·loginMonitor·guestScanScheduler·rma testResults 에도 있었다. **새 알림 발송 경로는 이 대기열로.** 해소된 키의 발송 시각은
    쿨다운 동안 기억한다(TIMING-02 — 경계 떨림이 억제 창마다 재발송).
  · ⚠⚠ **주문형 vCenter 로그인 문은 `vcenter/dsBrowse.js onDemand*` 하나**(VC-03 — v2.732 B4-01 · v2.733 C3-01 의 형제 누락 4경로): 비활성·점검중·site·인증 정지면 로그인하지 않고
    409 + `onDemandErrorFields`(skipReason·authStopped). 게스트 계정 추가만 인증 정지에도 1회(관리자 수동 작업). **새 주문형 vCenter 경로도 이 문을 지날 것.**
  · **클러스터 식별은 `clusterGroupKeyOf`(vCenter + clusterRef, 없으면 이름) 한 벌**(VC-05): 같은 이름 다른 데이터센터 클러스터가 합쳐졌다. 수집기가 호스트·VM 에 `clusterRef`·
    `vcDatacenter` 를 싣고(중앙 정제도 받는다), ref 모드는 그 vCenter 호스트가 **전부** ref 를 실었을 때만. 화면 key·이름은 웹 `clusterCfgText.clusterRowKey`·`clusterNameLabel`.
    ⚠ 나머지 이름 키 소비처(드리프트·DS 분석·시계열 키·공개 API 클러스터 개수)는 남겼다 — 이력 연속성·대조 계약 판단 필요. ✅ 공개 API·/summary 클러스터 개수는 v2.743 LEFT-07 `clusterCountOf` 로, 드리프트·DS 분석·용량·비용·이전 준비도 판정은 v2.744 VC-02 로 고쳤다(시계열 키 temp_cluster·gpu_cluster 는 이력 연속성 때문에 그대로 — v2.744 LEFT-06 정정).
  · **라이선스·확장 조회 실패는 `[]` 가 아니라 null + 사유**(VC-06 — `corelicense/analyze.js vcListUnread` 한 벌) · 엣지가 보낸 licenses·solutions 는 배열·평범한 객체·아는 필드만(VC-07).
  · **스토리지 REST 자격증명 거부 판정은 `restCommon.isCredReject`·`credRejectError` 하나**(DEV-03): `/401/.test(e.message)` 는 호스트명(isi-401)·SID·본문 속 401 로 수집 전체를 끊었다.
    표지(authFailed·status 401)가 먼저이고, 표지 없는 옛 오류는 '인증 실패(401)' 접두만. 403 은 대상 아님. 리드가 `storage/areasCollector.js` 의 형제 누락도 고쳤다(`audit2742lead`).
  · **SAN**: 빈 슬롯(Absent·Not Present)은 장애가 아니다(`isAbsentWord` 한 벌 — 센서·팬·PSU·파트 장애 추출, 장착 0이면 확인 불가) · peer zone 속성 멤버(00: 접두 WWN)는 끝점이 아니다
    (REST 는 principal↔peer 만 잇는다 · ⚠ SSH cfgshow 에는 principal 이 없어 SSH 경로는 그대로) · 처리량 간격 상한은 max(2시간, 주기×3 + 실행 소요)(`rates.setRateCadence`) ·
    storage-summary 응답 객체 기억(agg WeakMap + 역할 키, TTL ≤ 60초).
  · **PDU SSH 세션 예산**(DEV-05 — v2.528·v2.741 규약의 형제): `PDU_SESSION_BUDGET_MS` 75초 < 장비 시한 − 여유. 장비 시한 `PDU_DEVICE_TIMEOUT_MS` 는 수집기가 소유하고 폴러·재수집 큐가 import 한다.
    Isilon SSH 부가 명령 순서는 계약이다(정확 용량 통계가 버전·계정 조회보다 먼저 — RECENT-04).
  · **엣지 계약**: export 센서 상세는 바뀐 서버만(`?sdSince=`·`sdCursor` — 구버전 양쪽은 예전처럼 전량, 중앙은 직전 상세로 채우고 시각을 다시 자른다, EDGE-01) ·
    중앙 지속형 503(registry/settings 손상·DB 불가)은 `Retry-After: 60` + no-store(`PERSISTENT_503_HEADERS` — central.js 의 503 전부가 거치는지 스윕) · 엣지 큰 본문 push 두 곳은 503 을
    호출 안에서 다시 보내지 않는다(`postNo503Retry`) · iDRAC 스캔 결과 회신은 retries 0 + 다음 주기 백오프 큐(`unsentResults`·`unsentDropped`, EDGE-03).
  · **아이실론 '지금 수집' 대기열은 `scan-journal.json` 의 queued 에 동기로 남는다**(RECENT-02·EDGE-02): 기동 때 원래 넣은 시각으로 돌아오고(6시간 시한), 재개를 기다리는 조사의 자리는 비워 둔다.
    자동 업그레이드는 기록이 남은 대기 요청은 기다리지 않고(재시작 뒤 돌아온다), 기록을 못 남긴 요청과 진행 중 에이전트 대량 배포(`bulkDeploy.runningBulkDeploys`, TIMING-04)는 기다린다.
  · **OS 인벤토리 prune 은 '읽은 vCenter 에서 사라진 VM' 만**(VC-04): 첫 수집 중·불통·낡음·점검중 vCenter 의 기록은 `keptUnread`, 등록부를 못 읽으면 vCenter 단위 삭제 안 함,
    스캔 실패는 직전 OS 를 남기고 `error`·`errorAt`·`okAt`(웹 '최근 실패 · 이전 값').
  · **끊긴 ESXi 호스트의 센서 온도는 `store.usageReadable` 로 적재·집계에서 뺀다**(VC-02 — v2.594 사용률 규칙의 온도판) · 유령 스냅샷 후보는 `consolidationNeeded` 근거일 때만 warn(RECENT-03).
  · **로그 DB**: 엣지 연합 조회·네트워크 로그 분석의 정확 COUNT 를 상한 있는 조각 세기로(엣지 연합 조회(검색어·심각도)는 `searchAsync` 기본 상한 `COUNT_CAP` 10,000 · 네트워크 로그 분석은 `ISSUE_COUNT_CAP` 100,000 · 필터 없는 엣지 조회는 정확 COUNT — v2.743 LEFT-04 정정. 넘으면 `totalCapped`·'N건 이상', 중앙 `logQueries` 가 그 필드를 보존한다) ·
    logs prune 적응 청크(목표 40ms) · 필터 CSV 조각 읽기.
  · **GPU 게스트 오버레이 TTL = max(30분, 폴 주기×3 + 30초)**(VC-01) · 이름으로 찾는 엣지 설정(GPU 게스트 배포·배포 사용자)은 쓰기도 `agentKeyOf`, 로드 때 대소문자 중복 병합(LEFT-01 — v2.604 규약의 쓰기 누락).
  · **웹**: 서비스 중단 화면의 확인 요청은 토큰을 싣고 401·403 도 '서버 응답' 으로 본다(WEB-01) · `sendJson/putJson/…` 반환값은 `requireChanged` 로 판정(WEB-02 — `audit2727e` ALLOW2 스윕) ·
    용량 모름 호스트는 `hostCapacityText`(LEFT-06) · 서버 `hostsCapacityUnknown` 을 쓰지 않던 세 화면.
  · ⚠ 작업 방식: 첫 실행 12그룹 중 9그룹이 세션 사용량 한도로 멈췄다 — v2.607 규칙대로 반쯤 고친 파일 69개를 기준판으로 되돌리고 8그룹을 처음부터 다시 돌렸다(결과 파일·변이 기록이
    있고 작업 트리가 수정본 백업과 바이트 동일했던 GF 만 완료로 인정). 변이 검증 중인 그룹의 파일은 WIP 커밋에서 뺐다(끝난 그룹 파일만 먼저 커밋).
- ⚠⚠ **v2.743 — '세 번 반복' 2회차(10축 발견 → 발견마다 2인 반증 → 12그룹 수정) 확정분**(같은 요청의 2회차 · 선택은 1회차와 같다.
  발견 39 = 확정 29 · 확정(약) 8 · 가능성 1 · 반증(약) 1, 고친 것 37 · 남긴 것 2(INJPKG-02 Windows ACL 가능성 · DEV-05). 상세 `docs/AUDIT-2026-10-16b.md`,
  회귀 `server/test/audit2743{a..l,lead}.test.js` + 웹 `audit2743j`·`tools/audit2743{d,k}`·`tools/vmCloneMountText`·`vmcfg/vmHygieneText` — 그룹별 변이 검증(고친 파일을 `46f5e5e` 판본으로 되돌리면 실패)):
  · ⚠⚠ **'관리자 판본' 판정은 `auth/demoGuest.js isAdminDetailUser` 하나**(AUTHZ-01): mock 데모 계정은 요청 문맥이 admin 이라 `role === 'admin'` 으로 가림을 정하던
    곳마다 관리자 판본(관리 IP·계정명·CONFIG_DIR 절대 경로·등록부 CSV)이 나갔다. addressMask `isAdminReq`·scopeDbStatus·scopeFilePaths·redactPushStatus·archScan
    `scopeArchPaths` 가 이 함수를 쓰고, data.csv 는 데모 계정에 주지 않으며 READ_DENY 에 5접두를 더했다. ⚠ **라우트에서 `req.user?.role === 'admin'` 으로
    가림을 정하지 말 것** — 그룹 수정 뒤에도 그 꼴 8곳(partFaults·bmUsage·xferSpeed·isilonDirUsage·bmstor·vmtrack·portalCheck)이 남아 리드가 고쳤다(GET 239경로 재조사 0건).
    memoJson 의 extraKey 에 역할을 넣는 곳은 `demoGuest` 도 넣는다(portalCheck arch).
  · **범위 관리자의 NFS 마운트 정보는 가린다**(AUTHZ-02 — `/tools/vm-clone` `mountsView`, 형제 `/admin/nfs-mounts` 는 403) · hostAccess 변경 5라우트 fleetOnly · uagmon Electron 33.4.11 고정(LEFT-09).
  · ⚠⚠ **엣지 iDRAC 등록부도 `registryLoadError`**(EDGE-01 — v2.612 LEFT2612-01 의 형제): 손상이면 엣지 export 503 `registryUnreadable` + Retry-After 60, 중앙 puller 는 직전 스냅샷을 유지하고
    `edgeReason`·통신 지도 `pull-edge-registry` 로 말한다. **등록부를 읽어 '전량' 을 보내는 엣지 응답은 이 판정을 먼저 볼 것.**
  · iDRAC replace 강등 판정은 교체와 같은 술어 `hasHpeInScanReplaceScope`(LEFT-01 — v2.742 DEV-01 이 교체를 엔트리 단위로 바꾼 뒤 강등만 법인 단위로 남았다).
  · ⚠ **대소문자 중복 접기는 키를 실제 엣지 이름으로, 값은 시간 순서로 '기본값 아닌 것' 만 얹는다**(RECENT-01 — v2.742 LEFT-01 회귀: 부분 사본이 최근 것으로 남아 수집 끔·계정 삭제).
    GPU 게스트 정리는 로컬만 폴러가, 엣지 항목은 그 엣지 push 주기 TTL 로(LEFT-02).
  · ⚠⚠ **'못 읽은 vCenter 의 빈 목록' 은 삭제가 아니다 — 판정은 `vmtrack/diff.js inventoryUnreadReason`**(VC-01): connected 면 읽음, VM 이 있으면 직전 값 서빙, 그 밖의 빈 목록은
    사유(disabled·maintenance·pending·unreachable)로 diff 하지 않는다. VM 생성/삭제 이력의 '지금 있는가' 도 같은 함수. 게스트 디스크 최신 행은 삭제된 vCenter 를 지우고(`pruneOrphanVcenters`),
    등록부를 못 읽으면 지우지 않는다(VC-02 — 오래된 행은 합계에 남기되 `stale` 표지).
  · 끊긴 호스트 사용률 0% 의 형제 4경로(관계 그래프·/metrics·iDRAC vcenter-host·ChatOps — VC-04, `store.usageReadable`) · 클러스터 개수는 `clustercfg/analyze.js clusterCountOf` 하나(LEFT-07 — 내부·공개 API).
  · **주문형 vCenter 로그인 문의 형제 — 쓰기·조회 4경로 + 배치 칸**(VC-03): VMware Tools 업그레이드·VM 사양 변경·프로비저닝(배치 전체가 로그인 1회 공유, 409 는 기억)·GPU 게스트 테스트가
    `onDemandLogin`, 리드가 `provision/placement.js` 도 `onDemandVcBlock` 으로(v2.741 '배치 칸은 건너뛰지 않는다' 는 생성이 직접 로그인하던 때의 판단 — 테스트 계약을 바꿨다).
  · ⚠⚠ **알림 발송은 채널별 줄**(TIMING-02 — v2.742 TIMING-01 회귀: 한 줄이라 응답 없는 웹훅이 모든 알림을 늦췄다): 웹훅류 동시 4 · 메일 1, 결과는 채널 순서대로. 메일 제목은 `util/smtp.js headerSafeText`
    (INJPKG-03 — 제어 문자 하나가 메일 전체를 실패시켰다). VM 구성 점검 알림은 목업 vCenter VM 제외(VC-05 — 화면 문구 `vmHygieneText.notifyNowMsg`).
    일일 보고 수동 발송은 `lastManualTs` 로 따로(TIMING-04). ⚠ **발송 성공 판정은 `reports/dailyReport.js anySendOk`(`/:(2\d\d|ok)\b/`)** — 예전 `/:(2\d\d)/` 는 메일 결과 'email:ok' 를 몰라
    메일만 쓰는 현장에서 정기 보고를 하루 내내 다시 보냈다(리드가 찾은 기존 결함 — alerts.js 테스트 발송은 v2.479 에 이미 그 규칙이었다. **sendText 결과를 판정하는 새 코드도 이 함수로**).
  · ⚠ **적응 타이머의 첫 실행 전 재무장은 `min(첫 실행 예정, 생성 + 새 주기)`**(TIMING-01): 첫 지연을 버리면 엣지 재시작 직후 스토리지 첫 수집이 약 1시간 밀렸다. 주기 변경 알림은 **실효 값이 바뀔 때만**.
  · 아이실론 대기 기록은 한 번에(`scanQueuedMany`, TIMING-03) · 엣지가 버린 '지금 수집' 요청은 push 의 `runDropped` 로 알리고 중앙이 `applyIsiduEdgeDrops` → `dropTaken` 으로 사유와 함께 정리(LEFT-08 — 웹 `EDGE_DROP_TEXT`).
  · 웹(GJ): 중계 '지금 점검' 응답 ok 덮어쓰기(WEB-01 — `okCount` 별도) · 권한 매트릭스 편집 유지(WEB-02 — `userAdmin/permReload.js`) · vCenter 로그 '지금 수집' busy·꺼짐 문구(WEB-04) ·
    중계 응답 agent 비문자열 TypeError(INJPKG-04) · CSV 이스케이프는 `csvCell` 한 벌(INJPKG-05 — 손 사본 4곳이 단독 CR 을 빠뜨렸다). 라이선스 사용량 결측은 0% 가 아니라 '—'(WEB-05).
  · CVP·SAN(GK): CVP·SAN 포트 사용량 push 는 `postNo503Retry`(LEFT-03 — 혼잡 503 도 다음 주기) · CVP 예산 소진 + 인터페이스 못 읽음 = 'budget'(`budgetTelemetry`, DEV-04) ·
    sensorshow 이상어 `SENSOR_BAD_WORD`(DEV-02 — v2.742 회귀 되돌림, 'High'·'Low' 정상 펌웨어면 오탐 — 실장비 미확인) · CVP '지금 수집' busy 는 주의 톤 + `directBusy`(WEB-03).
  · GL: svcmon LDAP 은 BER 단형·장형 길이를 읽는다(DEV-01 — AD 의 실패가 성공으로 보였다) · FC HBA 사용률 분모는 `bmusage/parse/fcRate.js` FC 표준 데이터율(DEV-03 — 표에 없는 속도는 명목 + `pctBasis`,
    데이터율 초과는 null + `pctOver` — ⚠ v2.744 RECENT-02 가 바꿨다: 110% 까지는 100 + `pctClamped`, 그 위는 null + `hba_over`) · 스토리지 합계 추이 시간 조각 + 양보(DB-01 — 결과 동일 대조) · `/overview/trend` 전력은 `?include=power` 일 때만(DB-02 — 없으면 `not-requested`).
  · Windows(INJPKG-01): start-portal.bat 이 `PORTAL_ENV_FILE` 로 자기가 call 하는 파일을 넘기고 토큰 저장이 그 파일에 `set "KEY=VAL"` CRLF 로 쓴다(cmd 메타문자 거부). 새 env `PORTAL_ENV_FILE`.
  · ⚠ 테스트 하니스: 자식 프로세스가 큰 응답을 `console.log` 직후 `process.exit` 하면 stdout 이 잘린다 — 결과는 파일로 넘길 것(audit2743a 가 이번에 그렇게 깨졌다).
  · 남긴 것: INJPKG-02(Windows SYSTEM 예약 작업 ACL — 환경 없음 · v2.744 LEFT-05 는 README 안내만 더했다) · ✅ `postNo503Retry` 본체 util/ 이동(v2.744 LEFT-09) · ✅ 화면 표시 `folded`(GPU 게스트 — v2.744 LEFT-08①)·BmUsage HBA 각주(v2.744 LEFT-08②) · ✅ 중앙 isidu `runDropped` 는 v2.743 에 이미 `collectDropNote`(EDGE_DROP_TEXT)로 화면이 말한다(v2.744 LEFT-08③ 정정).
  · ⚠ 작업 방식: 첫 수정 실행의 12개 에이전트가 시작 직후 세션 한도에 걸렸다(작업 트리 깨끗 — 그대로 다시 돌렸다). CPU 4개라 워크플로당 동시 2 — 6개 워크플로로 나눴다.
- ⚠⚠ **v2.744 — '세 번 반복' 3회차(10축 발견 → 발견마다 2인 반증 → 10그룹 수정 → 후속 3그룹 → 수정분 적대적 회귀 검토) 확정분**(같은 요청의 3회차·마지막 ·
  선택은 1회차와 같다. 발견 40 = 확정 35 · 확정(약) 3 · 가능성 2(중복 2쌍 — 고유 38), 고친 것 38(EDGE-03 일부). 상세 `docs/AUDIT-2026-10-19.md`,
  회귀 `server/test/audit2744{a..m}.test.js` + 웹 `audit2744{f,k,l,m}`·`tools/audit2744{a,b,d,g,i}` — 그룹별 변이 검증(고친 파일을 `9a2ef1c`·후속은 `3b7816a` 판본으로 되돌리면 실패)):
  · ⚠⚠ **'관리자 판본' 판정은 라우트에서도 `isAdminDetailUser` 하나 — 소스 스윕(`audit2744e`)이 `role === 'admin'` 직접 비교를 허용 목록(사유)과 개수까지 대조한다**(AUTHZ-01 = LEFT-01 — v2.743 의 남은 16파일:
    중계 토폴로지 haproxy.cfg 원문·SSH 계정 · HAProxy 점검 주소 · svcmon 엣지 출처 · ping 엣지 주소 · 서비스 점검 스택 · /perf/req-status · 프로비저닝 남의 작업 · 구성 점검 5종 memo 키). **새 라우트의 가림은 이 함수로**.
  · ⚠⚠ **설정 소유자 등급 라우트는 전체 범위 계정만**(AUTHZ-02, `routes/admin/shared.js requireSettingsOwner` — 범위 계정이면 소유자 목록에 있어도 403 `SETTINGS_OWNER_FULL_SCOPE_REASON`):
    공유 CENTRAL_TOKEN 평문·백업 생성/내려받기/복원·비밀 정책·세션 보안. 저장 응답·GET 이 `ownerWarnings`(범위 계정 소유자)를 싣고 세션 보안 화면이 말한다. `/auth/me` 는 `settingsOwnerTier`(실제 게이트를 돌린 값)를 더 싣는다 —
    `isSettingsOwner` 의 뜻은 그대로다(App 이 그 값으로 설정 탭 전체를 숨기므로 범위 소유자의 범위 안 설정까지 사라진다 — 후속 FB-3 판단). 남긴 것: 소유자 등급 서브메뉴를 settingsOwnerTier 로 잠그는 화면(지금은 눌렀을 때 403 안내).
  · ⚠⚠ **엣지 등록부 손상 → 빈 목록을 보내지 않는다 — push 와 자동 쓰기도**(EDGE-01·03, v2.743 export 503 의 형제): fleet push 는 중앙이 **2.744.0 이상**일 때만 상태 전용 보고
    (`FLEET_STATUS_ONLY_MIN_CENTRAL` — 이 릴리스 버전이 그 값 이상이어야 한다)이고 중앙은 `holdEdgeFleet` 으로 직전 목록 만료만 미룬다(`CENTRAL_FLEET_UNREADABLE_HOLD_MS` 기본 24시간 · 미검증 이름은 무변경) ·
    파트 장애는 `registryUnreadable` → 보류 사유 `registry-unreadable`(HOLD_REASON) · 자동 등록은 `util/registryCore.js autoWriteRefusal` + `registerScanned(…, {auto:true})`. 설정 pull 4종은 막지 않고 `registryRecovered` 로 기록한다.
  · **중앙 pull 은 엣지 export 503 을 호출 안에서 다시 묻지 않는다**(EDGE-02 = RECENT-03 — 약 75초 워커 점유) — `util/postNo503Retry.js`(onRetry · GET 별칭 `fetchNo503Retry`, LEFT-09 에 agent/ 에서 옮겼다) 한 벌.
    즉시 당김도 `pullOptionsFor` · 주기 경고는 거절(edgeReason)을 '응답 없음' 과 따로 센다 · 503 본문에 version·agent·hostname(EDGE-04 — 실패 분기가 그 정체만 반영).
  · **vmtrack 부분 합 = '다시 읽힐' 사유(pending·unreachable)만**(RECENT-01 — v2.743 회귀: 비활성·캐시 없는 점검중이 매 슬롯 skipped 로 세여 경영 보기 VM 추이가 영구 null). 비활성은 분모 밖 ·
    점검중은 `maint_excluded` 열·`maintExcluded`(추이를 비우지 않는다). ⚠ v2.743 기간에 쌓인 합계 행은 구분할 수 없어 보존 기간까지 부분 합으로 남는다(정직 기록).
    변경 이력은 슬롯 조각 + 양보(DB-01) · 정리는 청크·(ts,rowid) 커서(DB-04 — audit2603c 허용 목록에서 뺐다) · 결과 기억 키 = 세대 + 창 경계(DB-05).
  · **bmusage FC**: 데이터율의 110% 까지는 100 + `pctClamped`(측정 정의 차이 — 16GFC 선로/데이터율 1.0625), 그 위는 null + 서버 대표값도 null + `hba_over`(알림은 초과로 본다 — 다른 포트의 낮은 값으로 대표하지 않는다, RECENT-02) ·
    -1 표지(0xffffffffffffffff)·2^53 초과·물리 상한 초과는 처리량 null(DEV-01 — 491 PB/s 가 5년 롤업에 남던 것) · iDRAC 텔레메트리에 장비 시한·signal(DEV-04 — kind `timeout`, 인증 정지 대상 아님) ·
    redfish 인증 판정은 오류 표지(`redfishFailKind`)만(LEFT-02 — 호스트명 속 401) · `describeError` 는 DNS·연결·시한을 인증보다 먼저 · HBA 기준 각주(`hbaBasis`, LEFT-08②).
  · **같은 이름 클러스터는 (vCenter, moref) — 판정 `clustercfg/analyze.js clusterIndex` 한 벌**(VC-02): vSAN 분할·호스트 드리프트·/tools/capacity·비용·이전 준비도·토폴로지(노드 id `<vc>|cluster|r:<ref>`) +
    화면 key·이름 `clusterRowKey`·`clusterNameLabel`(consoleData.clusterRows 포함, 후속 FA-①). 이름 모드는 대소문자 무시. 시계열 키 temp_cluster·gpu_cluster 는 그대로.
  · **읽지 못한 vCenter 를 0 으로 섞지 않는다 — `corelicense/analyze.js notReadVcentersOf` 한 벌**(VC-03): 코어 라이선스·비용·이전 준비도 + 후속 FC 호스트·VM 구성 점검. 응답 `notReadVcenters`·`partial` + CSV 마지막 줄 · 문구 `bizreport/notReadText.js`.
  · **주문형 성능 조회도 '직접 수집 대상인가' 를 먼저**(VC-04, `authStopGate.vcSkipOf` — manual=1 도 막는다 · ⚠ 동작 변화: site vCenter 성능 창이 중앙에서 열리지 않는다) · 화면은 `vcAuthStopText` skipNote·skipCell·skipSingleText ·
    성능 창은 409 skipReason 이면 자동 갱신을 멈춘다(후속 FA-②③) · dsBrowse 사유 표는 authStopGate 것을 재수출(FA-④).
  · **IP 원장: FQDN ESXi 의 관리 IP**(VC-01, `ledger.js hostLedgerIp` — 동기·양보판 같은 생성기, 입력 지문에 mgmtIp · ⚠ ipam.db 호스트 행이 늘어난다(외부 리더 계약)) · /24 제안도 같은 판정을 주입(후속 FB-2) ·
    관리상태 일괄 적용은 무효 토큰이 하나라도 있으면 400 + invalid 로 전체 거부(WEB-02).
  · **svcmon**: NTP 응답 LI·stratum·mode·원본 타임스탬프 판정(DEV-03 — 미동기를 '정상 · 0ms' 로, KoD 를 −4조 ms 로 보고하던 것) · LDAP resultCode 8·53 은 정책 거부 = 서버는 응답 중(ok), 51·52 는 bad(RECENT-04) ·
    결과 로그 CSV 다운로드는 데모 계정 403(AUTHZ-03) · vCenter 로그 meta 는 재귀 CTE + vCenter 별 COUNT + 양보(DB-03 `metaAsync`).
  · **SAN 팬·PSU 장애 라벨에 '정상' 을 붙이지 않는다**(DEV-02 — 엣지 추출이라 엣지 업그레이드 필요, 중앙 알림은 옛 라벨의 '정상' 을 뗀다) · Unity spinfo 제목 정규식 선형화(INJPKG-02) · Intl.Collator 재사용(DB-02).
  · **install.sh 의 CONFIG_DIR 파일은 `vp_cfg_*` 로만 쓴다**(INJPKG-01 high — lstat 판정(링크·일반 파일 아님·하드 링크면 건너뜀) → root 전용 임시 폴더 → rename, 읽기는 cp -a 사본). 링크로 바꿔 둔 파일을 root 가 chown·쓰기 하던 로컬 권한 상승.
    Windows README 에 설치·설정 폴더 ACL 단계(LEFT-05 — 스크립트는 그대로). 다음 후보(코드로만 추론): systemd `EnvironmentFile=` 이 portal.env 링크를 root 로 따라 읽는다.
  · 그 밖: iDRAC 위임 결과 재전송 창은 나이 기준 30분(TIMING-01) · 아이실론 '지금 수집' 합침의 central 표지가 재시작 뒤에도 남는다(TIMING-02) · GPU 게스트 배포 대상 합침 표지 `foldReport`(LEFT-08①) ·
    게스트 디스크 0대 '—'(LEFT-03) · 라이선스 표 폭(LEFT-04) · 통신 점검 로그 요청 키(WEB-03) · VM 추이 선택 변경 시 비움(WEB-01) · 데모 계정 큰 본문 풀(FB-4) · fleet 직전 목록 표시(FC-②) · V4 Compare RAM 여유 미상 정렬(FA-EXTRA).
  · ⚠⚠ **수정분 적대적 회귀 검토(리뷰 기준 `3b7816a`·후속 `96f55a2`) — 이번에도 수정이 만든 결함이 있었다**(회귀 `server/test/audit2744{ra..rh,rx,ry,rz,rlead}` + 웹 `audit2744rx`·`tools/audit2744{ra,rb,rf,rh,ry}` — 그룹별 변이 검증.
    ⚠ 반증 단계는 사용 한도로 62개 중 8개만 끝나 **수정 그룹이 고치기 전에 현재 판본에서 먼저 재현**하는 것으로 대신했다 — 상세 `docs/AUDIT-2026-10-19.md` '회귀 검토' 절):
    · ⚠⚠ **보존 정리에 상관 서브쿼리를 쓰지 말 것**(RA — vmtrack DB-04 가 '남길 행' 을 행마다 다시 찾아 묶음 크기의 제곱이었다): 남길 행 표를 정리마다 한 번(`keepPages`). 범위 계정 VM 추이는 `snaps.skip_detail`(빠진 vCenter id·사유)로
      **범위 안만** 센다(`skipCategoryOf` 한 벌 · 옛 행 NULL = 예전 판정). 조회 실패에도 선택 도구 + '이 조건으로 다시 조회'(`VmTrackLoadFailed`). ⚠ 정리의 큰 최장 정지(0.7~7초)는 WAL 체크포인트 fsync 다(범위 밖 · 운영 DB 미측정).
    · **FC HBA**(RB): 명목 기준(표준 데이터율 표에 없는 속도) 포트의 100% 초과는 그 포트만 비고 대표값·알림은 나머지 포트(`nominalOver`) · 1 Gbit 미만 속도는 물리 상한 근거가 아니다 ·
      2^53 초과 카운터는 값이다(2^64 이상만 표지 — v2.744 DEV-01 이 과하게 잘랐다) · iDRAC 초과 노트는 대표값에 쓰였을 때만 · Sensors 404 판정은 상태 코드만.
    · **503 무재시도는 `resilientFetch({noRetryStatus:[503]})` 한 번**(RC — 래퍼가 두 번 부르면 기록이 둘이다) · 관리 화면 export 호출도 `fetchNo503Retry` · 거절 우세 경고가 실패 엣지·앞선 재시도 시간을 함께 말한다.
      ⚠ 동작 변화: 관리 화면 '연결 테스트'·'토큰 강제 동기화' 는 엣지 앞 HAProxy 의 일시 503 도 다시 묻지 않는다.
    · ⚠⚠ **로드 오류 원문(파일 조각 — 비밀번호가 들어 있을 수 있다)은 어디에도 싣지 않는다 — 요약은 `util/atomicWrite.js classifyLoadReason`·`summarizeLoadReason`·`safeLoadText` 한 벌**(RD·RY·리드):
      V8 의 JSON.parse 오류 문구는 그 파일의 앞뒤 조각을 담는다. 등록부 요약 `summarizeRegistryError` 도 이 분류를 쓰고(비-admin 은 분류 문구만), 엣지 export 503(`registryError{code,line,column,position,sysCode}` 추가) ·
      파트 장애 스캔 · 중앙 registryUnreadable·설정 손상 503(central `loadWhy`) · `pullRecoveryNote` · `preserveCorrupt` 콘솔 줄(130곳 공용) · `settingsLoadError.corrupt` 가 요약만 싣는다. 중앙 puller 는 2.743 엣지가 보낸 원문 detail 도 요약한다.
      `safeLoadText` 는 따옴표·백슬래시·제어 문자가 든 원문만 요약하고 사람 문장은 그대로 둔다(조치 단서 '손상 보존본' 유지 — 옛 테스트가 그 문구를 고정한다). **새 로드 오류 경로도 원문을 싣지 말고 이 함수로.**
      fleet 상태 보고는 중앙 응답을 읽는다(`fleetHoldOutcome`) · 사람이 누른 위임 등록은 `manualRemoteWriteRefusal`.
    · **응답에 객체를 통째로 싣지 않는다 — IP 대장 호스트 행 `slimHostRow`, 시트 VM 칸 `slimOwnerRow`**(RF·RY — 키 변경: owner → hasOwner·ownerId·ownerName, 상세는 클릭 때 `/vms/lookup`) · 호스트 행 원격 접속은 `ipRemoteItem` ·
      낭비 내보내기의 근거 리포트도 `createVcAuthGate`(건너뛴 vCenter 의 리포트는 만들지 않는다 — 로그인 0) · 위협 화면 rogue 판정도 `hostLedgerIp`.
    · **NTP stratum 0 은 refid 로 가른다**(RG): RATE·DENY·RSTR = 거부(`kod.refused`) · INIT·STEP·(빈 refid + LI 3) = 미동기 · 그 밖 = '시각을 주지 않음'. 파서 꼬리 정규식 O(n²) 9곳 선형화(PDU `codeLine`·`readingLine` · uemcli `recStart` ·
      FOS `tailMatch` 류 — 옛 결과와 대조). ⚠ 같은 꼴 10여 곳이 남았다(linuxProc·zoning·cliSsh·isilonSsh·capacity/collectors·guestNetScan·vmclone/vsphere·bulkText) · 줄 끝 규칙 LINE_TERM 이 4파일에 따로 있다.
    · **install.sh `vp_cfg_snap`**(RZ): 패키지 node 로 O_NOFOLLOW|O_NONBLOCK 단일 열기 → fstat(일반 파일·nlink 1·`VP_CFG_MAX_BYTES` 16MiB) → fd 에서 복사, node 가 없으면 lstat + 시한 있는 비재귀 `cp -P` ·
      `vp_cfg_set_line` 은 awk 한 번(LC_ALL=C · ENVIRON · 3MB 3초 → 0.1초). ⚠ `$PREFIX` 의 node 는 서비스 계정 소유라 root 로 실행하지 않는다(`$SCRIPT_DIR/runtime/node`). 남은 위험: `$BAK/server/config` 중간 디렉터리 링크.
    · 그 밖: vCenter 로그 상태 집계는 정리로 0건이 된 vCenter 를 싣지 않는다 · CSV 마지막 줄의 비활성/읽지 못함 구분(`notReadCsvLines`) · /24 제안의 관리 IP 거부는 `totals.hostMgmtRejected` 로 따로 ·
      구성 점검 배너는 `notReadJudgeNote`(비활성만이면 배너 없음) · 라이선스 표 칸 `LIC_WRAP_MINW` · GPU 게스트 합침 표지는 저장 성공 뒤(`resolveFoldOf`) · 테스트 임시 폴더는 `os.tmpdir()`.
    · 남긴 것: FX-R3 일부(VCenterDetail · SessionSecurity · BmUsage 화면 실행 테스트) · register-scanned 로컬 분기의 손상 등록부 저장 — 판단 필요.
      (설정 손상 원문 3곳은 최종 검토에서 정정 — svcmon·아이실론은 이미 `settingsLoadError.corrupt()` 가 요약하고 있었고 전송 속도는 고쳤다.)
  · ⚠⚠ **최종 검토(회귀 검토 수정분을 다시 본 것 — 기준 `44952f3`, FA~FH 8그룹 + 리드)** — 발견 22 = 확정 16 · 재현 확정·의도 가능성 1 · 가능성 3 · 반증 1 · 문서 결함 1,
    고친 것 20(+ RD-R3 조사). 회귀 `server/test/audit2744f{a,b,c,d,f,g,h,lead}` + 웹 `tools/audit2744f{a,e}`·`vmRemoteProbeText`·`tools/vmTrack403_2744` — 그룹별 변이 검증:
    · ⚠⚠ **로드 오류 원문은 콘솔 줄에도 싣지 않는다 — 호출부 자신의 `console.warn/error` 까지**(FC·리드 30곳): `preserveCorrupt` 의 줄만 요약하고 같은 catch 의 호출부 줄이
      `err.message`(V8 JSON.parse 조각 — 비밀번호 앞부분)를 찍었다. `safeLoadText(err)` 로 쓰고, 소스 스윕 `audit2744fc findRawLoadLogs` 가 0 을 고정한다 — **새 로드 catch 의 콘솔 줄도 이 함수로.**
      상주 상태(전송 속도 설정 로드 오류·실행 중 스캔 기록 load.error·중앙 `sanitizeRegistryUnreadable`)도 요약이고, 중앙은 엣지가 보낸 분류 코드를 `REGISTRY_ERROR_CODES` 로 거른다(리드 `audit2744flead`).
    · **등록부 오류 요약은 역할로 나눈다**(FB·FC): 베어메탈 사용률 상태(`bmUsageStatus({detail})`·`sourceErrorsView`)·파트 장애 `registryUnreadable`(`maskRegistryUnreadable` — 깊이 8까지)은
      관리자에게 위치 숫자, 그 밖에는 분류 문구 + `reasonDetailHidden`. 엣지 push 4종(SAN·CVP·PDU·스토리지)의 `_last`·콘솔도 요약 · 수집 서버 연결 테스트는 `edgeExportErrorText`(puller 와 같은 문구 상수).
    · **원격 접속 범위는 원장 관리 IP 도 인정한다**(FD — server/CLAUDE.md v2.320 항목). IP 대장이 보여 주는 호스트 관리 IP 로 범위 계정이 403 을 받던 것(v2.744 GG-R2 가 행 IP 를 원격 접속 대상으로 쓰기 시작해 드러났다).
      VM 원격 접속 버튼의 사전 점검 403·404 는 '도달 불가 · 방화벽 확인' 이 아니라 '범위 밖 대상(계정 권한)'(`components/vmRemoteProbeText.js` — 회색, 서버 사유 그대로).
    · **FC 명목 초과 노트는 대표값을 실제로 정한 경로로 말한다**(FA — `detail.hbaRepSrc`, 노트는 iDRAC 채움 **뒤에**, 웹 `fcNominalRestKind` 로 문구 선택, 각주 `hbaBasis.rep`·`osFallback`).
    · **VM 추이 정리의 묶음 기준은 후보가 나온 묶음만**(FF — `makeGroupResolver`·`keepChangesOne`·`keepDsOne` · 청크마다 40ms 예산 · `keepPages` → `keepLookups`). 남길 행 표를 정리마다 한 번 만드는
      v2.744 RA 방식은 경계 이전 행이 0개여도 묶음 인덱스 전체를 한 동기 구간으로 읽었다(100만 행 145~254ms → 2ms). **'표를 한 번 만든다' 는 수정도 그 표를 만드는 훑기의 크기를 볼 것.**
    · 판정 목록 CSV 의 '읽지 못한 vCenter' 줄은 `notReadCsvLines(…, {mode:'judge', noun})`(FG — 합계가 없는 목록에 '합계는 하한' 금지, 명사는 화면과 대조) ·
      라이선스 표 칸 하한은 칸 폭 880px 미만일 때만(FE — 컨테이너 단위 `clamp`, 1280·1024px 에서 상태 열이 잘리던 것) · VM 추이 '다시 조회' 는 `createRetryGate`(진행 표시·실패 횟수) ·
      VM 추이 403 은 권한 안내만(`errorBoxInput(error).perm` — 오류 객체를 그대로 넘긴다).
    · ⚠⚠ **root 가 서비스 계정 파일을 읽을 때는 '확인 → 다시 열기' 가 아니라 한 번 열기다 — 셸 둘 다**(FH·리드): install.sh 는 `vp_cfg_snap`(node 비정상 종료면 cp 폴백 ·
      `/dev/fd/3` 로 ACL·xattr 보존 · RMA 요청 값도 사본에서), release-verify-lib.sh 는 `vp_root_read`(node O_NOFOLLOW·O_NONBLOCK·O_NOCTTY → fd 로 일반 파일·nlink 1·크기 상한 →
      그 fd 에서 읽기 — root 래퍼도 `declare -f` 로 싣는다). `[[ -f && ! -L ]]` 뒤 `exec {fd}<` 는 그 사이에 FIFO 로 바꾸면 root 가 무기한 매달린다(DEBUG 트랩 재현 —
      `audit2744fh`·`audit2744flead2`). **root 로 도는 새 셸 코드가 CONFIG_DIR 파일을 읽으면 이 둘 중 하나로.**
    · 남긴 것: RV-4(명목 기준 포트가 100% 를 조금 넘으면 대표값·알림에서 빠진다 — v2.743 과 같은 설계, 판단 필요) · RD-R3(제품에서 나오지 않는 입력 — 조사만 고침) ·
      엣지 export 오류 요약 두 벌(문구 상수는 하나) · 큰 vmtrack 정리의 COMMIT 정지(WAL 체크포인트로 추정 · 미확인) · 880px 기준은 목 데이터로만 정했다.
  · ⚠⚠ **최종 수정분 적대적 검토(기준 `56fa133`, VA~VE 5그룹 + 리드) — 생존 12건 전부 고쳤다**(회귀 `server/test/audit2744{va,vb,vc,ve,vlead}` + 웹 `audit2744vd`·`tools/audit2744ve` — 그룹별 변이 검증):
    · ⚠⚠ **root 는 서비스 계정이 바꿀 수 있는 실행 파일을 실행하지 않는다 — '비밀 하나 만들기' 같은 작은 일도**(VA PKG-01): install.sh 가 AUTH_SECRET 을 만들려고 `$PREFIX/runtime/node` 를 root 로 돌렸다
      (같은 파일 주석이 금지한 바로 그 일). `vp_gen_secret` = 패키지 node → openssl → urandom, 셋 다 안 되면 portal.env 를 만들지 않고 멈춘다(빈 AUTH_SECRET 금지).
    · ⚠⚠ **'누구 권한으로 실행하나' 는 파일 소유자 하나가 아니라 길 전체로 정한다**(VB VERIFY-01·02, `release-verify-lib.sh vp_path_controllers`): 옛 설치본 확인 도구의 node·js 경로의 폴더·링크·링크 대상을
      lstat 으로 훑어 바꿀 수 있는 비-root 계정이 0명이면 root, 1명이면 그 계정으로 낮추고, 둘 이상·그룹/기타 쓰기·순환이면 **실행하지 않고 멈춘다**. 정책 한 줄을 읽으려고 그 node 를 root 로 돌리지 않는다
      (`vp_policy_reader` — 길 전체가 root 전용인 node 만. ⚠ 새 패키지 node(trust=package)는 거르지 않는다 — 곧 root 로 확인 실행하는 node 라 거부하면 정책 읽기만 더 약한 bash 폴백으로 떨어진다, VB 검토 재현). 열기 오류는 반환 12 + 실제 원인(VERIFY-04) · `& 022` portal.env 정책 거부(VERIFY-05) · node 없는 폴백은 시한 있는 한 번 열기 + inode 대조(`vp_safe_read`, VERIFY-03·06).
    · **로드 오류 원문 — 손상본을 보존하지 않는 catch 도**(VC + 리드 10곳): 자체 보존 로더 6곳 + `vcenters.json`(비밀번호 평문 — 수집 주기마다 반복되던 줄)·db-location·central-fleet·센서 상세 캐시.
      스윕은 둘이다 — `audit2744fc findRawLoadLogs`(보존 경로) · `audit2744vlead`(`try { JSON.parse } catch` 의 콘솔 줄 전수, 보존 여부와 무관).
    · **'점검하지 못함' 은 '닿지 않음' 이 아니다**(VD — `vmRemoteProbeText.js`): 거부는 종류별(데모·권한·OTP·범위·사유 미상), 점검 못 한 200 `{ok:false, method}` 는 회색 + 서버 사유, 방화벽 안내·빨강은 실제로 점검했고 닫혔을 때만.
    · **화면 문구 함수가 쓰는 데이터를 응답이 실제로 싣는지 볼 것**(VE WEB-03): `detailNotes` 의 FC 판정은 어떤 응답도 수집 상세를 싣지 않아 화면에 닿지 않았다(단위 테스트는 통과했다). 폴러가 서버별 최근 상세를 들고 `/history` 가 싣는다.
    · 남긴 것: install.sh 2)·3) 의 `rm -rf "$PREFIX/runtime/node"`·`cp -a … "$APP_DST"` 링크 추종(쓰기·삭제 계열 — VA 검토자 재현, 다음 점검 후보) · VB node 없는 폴백의 열기 순간 경쟁(수십 ms 창 — inode 대조로 버린다) · 스윕은 휴리스틱(중간 변수를 거치면 놓친다).
  · ⚠ 작업 방식: 10/16 첫 수정 실행 10그룹이 **조직 월 사용 한도**로 전부 중단됐다 — 그 사실을 바로 보고하지 않은 것은 리드의 실수다. 한도 해제(10/19 13:00 KST) 뒤 반쯤 고친 파일 8개를 기준판으로 되돌리고 처음부터 다시 돌렸다(v2.607 규칙).
    커밋 33be198 은 그때 아직 하지 않은 수정을 '✅ v2.744' 로 적었다 — 이번 수정이 끝난 뒤 문구를 실제 범위로 맞췄다(EDGE-03 은 '자동 등록만').
- ⚠⚠ **v2.719 — 데모 모드·데모 계정이 실제 장비·운영 동작에 닿던 경로를 막았다(코드 리뷰·안정화 1회차)**(6축 감사 → 반증 → 8그룹 수정, 확정 31 · 가능성 2, 회귀
  `server/test/audit2719{a1,a2,a3,b,c,d,e}.test.js` + 웹 `views/tools/audit2719f.test.js` — 고친 파일마다 변이 검증. 상세 `docs/AUDIT-2026-10-07.md`):
  · ⚠⚠ **'mock 모드' 와 '데모 항목' 은 다른 축이다 — 판정은 언제나 둘의 논리곱**: 합성 수집은 `isMockMode() && mock- id`(SAN 기본·사용량 · bmstor · Isilon 영역 DB ·
    bm-usage 대상 `isDemoBmTarget`)이고, 사람이 등록한 장비는 mock 모드에서도 실제로 수집한다(v2.708 규칙을 v2.709 이후 여러 폴러가 어기고 있었다 — 합성 값이 실장비 이력에 쌓였다).
    반대로 **live 에서는 데모 표지 항목을 실제로 점검·실행·선택하지 않는다**(svcmon 배치 `mock-demo` · vmclone `demo:true`(옛 시드는 clone ref `mock-demo-`) · 볼트 `isDemoCredential`) —
    건너뛴 개수는 상태(`demoSkipped`)와 콘솔에 남긴다. `demoOn` 으로 켜진 주기(저장 설정은 꺼짐)는 데모 대상만 돈다(PDU·CVP·HAProxy 경로·SAN).
  · ⚠⚠ **데모 계정의 GET 도 실제 접속을 할 수 있다** — `auth/demoGuest.js LIVE_GET_DENY`(relay-test · iDRAC gpu-probe · inventory?refresh=1 · sensors?live=1 등)와 보안 조회
    (secret-scan · portal-check/tokens)를 막는다. **새 실접속 GET 을 만들면 LIVE_GET_DENY 에 더할 것** — `audit2719b` 가 라우트 소스에서 실접속 함수(`LIVE_CALLEES`)를 부르는
    GET 을 훑어 전부 거부되는지 고정한다. 데모 계정 수동 수집(PDU·CVP)은 `demoOnly` 로 데모 장비만. 403 의 `demoGuest` 표지는 화면이 '데모 계정' 안내로 말한다.
  · 데모 알림 가드 둘 더: PDU 임계(`splitDemoAlerts`) · HAProxy 경로 데모 호스트 전이 — 상태는 기록하고 보내지 않는다(`demoAlertsSuppressed`).
  · **vCenter 부가 갱신 예산은 남은 수집 시한에서 뺀다**(`auxBudgetMs` — 하한 미만이면 건너뛰고 `auxSkipped`). 중단·시한 실패는 '읽음' 으로 캐시하지 않는다(태그는 `retryAt` 10분,
    호스트 구성은 put 하지 않음). 태그 연결이 잘린 vCenter 는 `partialTags` → 누락이 아니라 '확인 안 됨(부분)'(엣지 정제도 싣는다). VM `storageGB` 결측은 null.
  · 가용성: 이벤트 상한 절단은 잘린 시점부터만 잰다(`readCut`) · 생성 → 첫 켬은 정지가 아니다 · 마지막이 켬인데 지금 꺼짐은 `missedOff` · 측정 0 은 `clockSkew`(웹 문구 함께).
  · SAN 조회 감시 재시작은 사용 중인 핸들을 닫지 않는다(진행 중 prune 이 0 을 거짓 보고하던 것).
  · 남긴 것: 새 상태 필드(`demoSkipped`·`auxSkipped`·`partialTags`·`hostcfg transient`)의 화면 표시 · `edge-log-local` 데모 계정 조회(정책 판단) · 웹 10화면 vCenter 선택 Chromium 미확인 시 보고.
- ⚠⚠ **v2.720 — 2회차: 1회차 수정이 만든 회귀 4건이 먼저였다**(6축 감사 → 반증 → 5그룹 수정, 23건. 회귀 `server/test/audit2720g{1,2,3,4}.test.js` +
  웹 `views/audit2720g5.test.js` — 고친 파일마다 변이 검증. 상세 `docs/AUDIT-2026-10-07b.md`):
  · ⚠⚠ **예산은 '다음 대상을 시작할지' 만 정한다 — 시작한 대상의 일을 버리지 말 것**(hostcfg R1-01): v2.719 가 호스트 안 조회마다 예산을 보고 잘린 호스트를
    버리자, 사전 조회에 예산을 다 쓰는 고지연 vCenter 는 **매 주기 0대만 저장되는 정체**가 됐다(축소 재현 0/0/0 → 수정 후 4/8/12). 진짜 abort 만 일을 버린다.
  · **'다음 주기 재시도' 에는 백오프와 상한이 있어야 한다**(R1-02): 계속 시한에 걸리는 호스트를 캐시하지 않으면 30초마다 다시 묻는다 — 10분부터 지수 백오프,
    3회 연속이면 예전처럼 null 로 캐시. 태그는 부분 결과가 완전한 직전 연결을 덮지 않는다(R1-04). **'캐시하지 않는다' 를 고치는 수정은 재조회 빈도를 함께 볼 것.**
  · ⚠⚠ **mock 합성 범위를 좁히면 데모 계정의 '안전한 실행' 이 실장비 로그인으로 바뀐다**(R1-03 — v2.719 의 부작용): 수집형 SAFE_ACTIONS 는 전부
    `demoOnly: isDemoGuest(req.user)` 를 넘긴다 — `audit2720g2` 가 SAFE_ACTIONS 의 수집 경로를 라우트 소스에서 훑어 고정한다(curuser 는 mock 이면 전 vCenter 합성이라 예외로 적었다).
    엣지 위임 장비의 재수집 요청도 데모 계정이면 등록하지 않는다. 데모 계정은 엣지 로그·통신 점검·RMA·중계 렌더 조회를 볼 수 없다(B2-03 — 정책 판단으로 막았다).
  · 스토리지 폴러 합성 조건도 `isMockMode() && isDemoId` 다(R1-05 — v2.719 가 영역 DB 만 막았다).
  · **알림 해소는 '봤는데 없다' 일 때만**(B1-01): 목록 상한으로 잘린 꼬리와 읽지 못한 vCenter 의 키는 해소 판정 보류(HELD_MAX_MS).
  · 결측 → 0 세 곳 더: CVP KPI 의 확인 불가 장비 합산(B1-02 — Overview 와 같은 판정 재사용) · CVP 트래픽 방향 결측(`inUnread`·`outUnread`) · SAN 스토리지 사용량 null 계열 · 전력 보고 없는 vCenter.
  · vCenter 삭제·접속처 변경 시 구성 캐시 6종 비움(`syncVcConfigCaches`) · 증분 수집 세션 연속 실패 백오프.
  · ⚠ 작업 방식: mock 모드 + 사람 등록 장비에 기대던 기존 테스트 3개(storageMon·audit2600b·audit2599c)를 `.invalid` 주소·`SSH_READY_TIMEOUT_MS` 로 빨리 실패하게 바꿨다 —
    **실장비 수집으로 바뀐 경로의 테스트는 닿지 않는 주소에서 시한을 기다리지 않게** 할 것(audit2599c 가 120초 시한에 걸렸다).
- ⚠⚠ **v2.721 — 3회차: 이번에도 직전 수정이 만든 회귀가 절반이었다**(6축 감사 → 반증 → 6그룹 수정, 확정 18 · 가능성 1. 회귀 `server/test/audit2721{a..f}.test.js` +
  웹 `views/audit2721d.test.js`·`views/tools/sanStorageSum2721.test.js` — 고친 파일마다 변이 검증. 상세 `docs/AUDIT-2026-10-08.md`):
  · ⚠⚠ **'시작한 대상은 끝까지' 에는 상한이 짝이다**(R1-01 — v2.720 R1-01 의 반대편): 예산을 무시하고 끝까지 읽게 하자 느린 호스트 하나가 store 데드라인까지 달려
    vCenter 수집 전체를 끊었고, 데드라인 abort 는 시한 실패로 세지 않아 다음 주기에 같은 호스트를 다시 골랐다. 이제 시작한 호스트도 `예산 끝 + 10초`(AUX_RESERVE 15초보다 짧게)를
    넘기면 시한 실패로 백오프하고, 예산을 넘긴 채 abort 로 끊긴 호스트도 실패로 센다. **'버리지 않는다' 규칙을 만들 때 '그 일이 끝나지 않으면 무엇이 멈추는가' 를 함께 답할 것.**
  · **부가 갱신 4종(dscfg·clustercfg·vmcfg·contention)도 대상별 재시도 백오프**(S1-03, `dscfg/collect.js createRetryTracker` — hostcfg 와 같은 규칙, abort 제외).
    ⚠ 호출별 SOAP 시한을 남은 예산으로 줄이는 것은 `soapClient.js` 에 인자가 없어 남겼다.
  · **구성 캐시 정리는 수집 전**(S1-01·R1-04 — `store.js` loadVcenterConfig 직후 한 번): 수집 뒤에 하면 접속처를 바꾼 첫 주기에 옛 vCenter 값이 새 스냅샷에 붙는다.
  · **mock 모드에서 이미 합성만 하는 경로에 demoOnly 필터를 겹치지 말 것**(R1-03·S1-02): Horizon 은 mock 에서 비-데모 서버에 로그인하지 않는데 필터가 정리 기준을 좁혀
    등록 서버의 최신 행을 지웠다. 필터는 mock 이 아닐 때만, 정리 기준은 등록 전체, 거른 실행은 전체 추이를 적재하지 않는다. bmstor demoOnly 실행은 lastRunAt 을 갱신하지 않는다.
  · **null 을 만들었으면 그 값의 모든 보기를 따라갈 것**(R1-02·R2-01·R2-02 — v2.720 B1-05 의 나머지 절반): SAN 법인 소계 초기값 0 · 피크 보기 `|| 0` 이 '측정 없음' 을 0 bps 로 되돌렸다
    (`sanStorageDcSubtotals` · 웹 `sanStorageSumText.js`). Summary 기여도 안내는 조건을 따로 쓰지 말고 `contribNote` 문장 자체가 있을 때(R2-04).
  · CVP '스트리밍 아님' = `unconfirmedBy['not-streaming']` 만(R2-03 — 서버 `cvpTotals`·웹 `totalsFromDevices` 같은 규칙).
  · 판정 정직성: 비용 태그 부분 읽기 · 이전 준비도 그룹 분모(판정 불가 제외 — 전체와 같은 규칙) · vSAN 추가분 bound(upper·lower·unknown → `addonText`) · 재부팅 분류는 이벤트 읽기
    상한(limit+1)으로 절단을 보고 잘린 구간 부팅을 `readCut` 으로 둔다 · 범위 계정에 VM DNS 점검 요약·질의 이름, VM 구성 점검 예외 내용·수정자를 가린다.
  · 남긴 것: 새 상태 필드(capped·rested·backoffTargets 등)의 화면 표시 · 재시도 기록의 vCenter 삭제 시 즉시 정리 · 실장비 미확인(가짜 클라이언트·합성 입력).
- ⚠⚠ **v2.680 — 1회차 점검(버그·튜닝·개선·보안) 확정분**(사용자 요청 "버그 수정, 튜닝, 개선, 보안 취약점 점검 3회" 의 1회차. 6축 감사 → 4그룹 + 리드 수정 →
  수정마다 변이 검증. 상세 `docs/AUDIT-2026-10-02.md`, 회귀 `server/test/audit2680{a,b,c,e,f}` + 웹 `audit2680{b,c,d}`):
  · ⚠⚠ **두 출처가 같은 값을 줄 때는 '더 자주 읽는 쪽' 이 이긴다**(A-01 high): 센서 상세가 30분 주기 Sensors 컬렉션을 먼저 넣고 Thermal 은 빈 칸만 채워, Critical 흡기가
    OK 로 보였다. 컬렉션은 임계값·추가 센서만 채우고, 75분(`SENSOR_COLLECTION_FRESH_MS` — 판정 한 벌)이 지난 컬렉션 전용 센서는 판정 불가로 요약에서 뺀다.
  · **조회 실패 상태로 편집기를 열지 않는다**(D-01 high — v2.618 WEB-2 '조회 실패 → 저장' 의 재발): 특수 기능 이름·단계 편집기는 설정을 읽은 뒤에만 열리고 그 전엔 저장을 거부한다.
  · **확인 불가 장비의 남은 값은 합산하지 않는다**(B-01) · 부품 목록은 `faults.partsFresh`(부품 주기×3 + 장비 경계)를 넘으면 관측이 아니다(B-02 — v2.548 C2 거짓 신선) ·
    Overview 와 장애 판정은 같은 `TELEMETRY_OK` 를 쓴다(B-03). CVP 대소문자 병합(`ADOPT_PK`)은 agent 축을 가진 **모든** 표를 옮긴다(F-01 — 새 표를 더하면 여기도).
  · **요청 경로에서 등록부를 행마다 읽지 말 것**(A-04 — `loadIdracRegistry` 는 statSync + structuredClone) · 지표 기간 통계는 키별 seek(E-02 — `GROUP BY k` 는 파티션 전체).
  · **사용자 입력 일수는 함수 안에서도 자른다**(C-01 — Infinity 가 끝나지 않는 조각 루프) · super_admin 판정은 로컬 토큰 표지 `authSrc:'local'`(C-03 — 이름 조회는 같은 이름 AD 세션을 통과시켰다).
  · 정직 기록: 실장비 미확인(합성 재현) · B-06(브레이크아웃 트랜시버)·F-03(CVP 이벤트 워터마크) 미처리 · 센서 상세 캐시 동기 저장은 빈도만 줄였다.
- ⚠⚠ **v2.681 — 2회차 점검 확정분**(1회차 회귀 축 포함 6축 → 4그룹 + 리드 수정, 회귀 `server/test/audit2681{a,b,c,e}` + 웹 `views/audit2681d`(v2.747 에 옮김). 상세 `docs/AUDIT-2026-10-02b.md`):
  · ⚠⚠ **로컬 계정과 이름이 같은 AD 로그인은 받지 않는다**(R2B-01 HIGH): 설정 소유자·자격증명 가드가 이름으로 판정하므로 같은 이름 AD 세션이 그 로컬 계정 권한을 얻었다.
    `authenticate()` 는 로컬 이름(대소문자 무시)이면 AD 를 시도하지 않고, `resolveTokenUser` 는 그런 비-로컬 토큰을 null 로 본다. **이름으로 판정하는 새 가드를 만들 때 이 전제가 그 안전의 근거다.**
  · ⚠⚠ **1회차 수정이 만든 회귀 셋**(R2A-01~03): 엣지 위임 행은 push 의 60분 전량 갱신(`faults.EDGE_FULL_REFRESH_MS` — push.js 와 한 벌)만큼 부품 신선도가 넓다 ·
    export 상한에서 사용률·온도 센서 먼저 · 모르는 개수는 숫자로 지어내지 않는다(faultEventsMore). **신선도 경계를 새로 넣을 때는 데이터가 그 경로로 얼마나 자주 갱신되는지부터 볼 것.**
  · **'기대 장비' 는 버킷마다**(R2D-01 — 퇴역 장비 하나가 이후 구간 전부를 부분 합으로 만들었다) · 사용률 분모는 사용량을 읽은 장비만(R2D-02 — 서버 growth.totalsOf 와 웹 aggregateGrowth 둘 다) ·
    오래 미수집·퇴역 장비는 '지금 합계' 에서 빼고 센다(R2D-03, `GROWTH_STALE_DAYS` 7).
  · 엣지 헤더는 값도 ASCII 로(R2F-01 — `X-Agent-Hostname` 이 한글 호스트명에서 push 를 통째로 던졌다. `agentNameCarry.agentHostnameHeader`, audit2629c 가 스윕) ·
    DB 를 못 쓴 수신은 503(R2F-03 — 통신 점검이 200 + stored 로 거짓 성공) · 배포 대상을 중앙이 모르면 필드를 빼고 엣지는 직전 값 유지(R2F-04).
  · 요청 경로의 소스 트리 전량 스캔은 한 번만(R2E-01 — 아키텍처 점검 0.4초 정지) · 실행 버튼은 진행 중 실행을 공유한다.
- ⚠⚠ **v2.682 — 3회차 점검 확정분**(2회차 diff 회귀 축 포함 6축 → 4그룹 + 리드 수정, 회귀 `server/test/audit2682{a,b,c,d,lead}` + 웹 `audit2682{a,b,c}`. 상세 `docs/AUDIT-2026-10-02c.md`):
  · ⚠⚠ **'퇴역' 은 시간만으로 판정하지 않는다 — 등록부가 '아직 등록돼 있다' 고 하면 결측이다**(R3A-01·02): v2.681 이 넣은 퇴역 판정을 knownIds 없이
    쓰는 호출부(경영 보기 추이)가 수집이 멈춘 등록 장비를 하루 뒤 빼서 거짓 하락을 그렸다. SAN 트래픽도 같다 — 장비가 어느 포트로도 보고하지 않으면 시리즈를
    퇴역시키지 않고 '—'(재배선은 그 장비가 다른 포트로 계속 보고할 때만). 빼는 것은 `retiredSeries` 로 밝힌다. **퇴역 판정을 새로 쓰는 호출부는 등록부를 넘길 것.**
  · **영구 실패 VM 하나가 추이를 영원히 비우지 않게**(R3A-03): 같은 사유로 3주기 연속 실패한 VM 은 부분 합 판정에서 빼고 `persistentFailures` 로 센다(메모리 —
    재시작 뒤 3주기 동안은 예전처럼 보류). 진짜 일시 실패의 부분 합은 여전히 적재하지 않는다(v2.606·v2.622 규약).
  · ⚠⚠ **엣지가 보낸 시각은 수신 시각으로 자르고, 엣지 행은 그 서버의 담당 엣지 것만 쓴다**(R3S-01·02): 미래 ts 는 신선도 판정(now − ts)을 영원히 통과한다.
    원본은 별도 필드(`edgeT`·`edgeTimes`)로 남긴다. 사용률 키(서비스태그)가 같아도 담당 엣지가 아니면 다른 법인 값을 덮지 않는다.
  · ⚠⚠ **서비스태그가 양쪽 다 있고 다르면 이름·IP·MAC 이 맞아도 같은 장비가 아니다**(R3D-04): `hostMatch`·`serverForHost` 가 연결하지 않고
    `tagMismatch`·`rules.serviceTag.state='mismatch'` 로 밝힌다(호스트명 재사용). BMC IP(등록 host·인벤토리 network)는 OS IP 후보가 아니다(R3D-09).
    엣지 export 는 NIC `mac`·`hostName`·`hostNames` 를 싣고 중앙 정제가 받는다(R3E-01 — **새 export 필드는 정제 화이트리스트에도**, v2.611 규약).
  · **측정 0대는 '—', 일부만 읽었으면 그렇게 말한다**(R3D-01·02·03·05): 개요 소비 전력·GPU 카드가 `0.0 kW`·`0 장` 이었다(경영 보기에는 v2.678·v2.680 이
    고쳐 둔 판정이 있었는데 엔지니어 보기 카드에 없었다 — 형제 비대칭). 스토리지 전력은 전원 키가 있는데 값을 못 읽은 PSU 를 세어 `partial` 로 둔다.
  · **DB 오류를 '0건' 으로 삼키지 않는다**(R3E-02 — 로그인 실패 분석): `incomplete` + 증분 기준 전진 안 함 + 모니터는 lastSummary 를 덮지 않는다.
  · 보안: client-stall 문자열 `capStr`(R3S-03 — 0.9MB × 50건이 힙 43MB) · LLM 연결 테스트 fleetOnly(R3S-04) · CVP 포트 MAC·설명 비-admin 가림(R3S-06) ·
    개요 카드 원천 오류 원문은 admin + 전체 범위만(R3S-07, memo 키에 역할). ⚠ **R3S-05(범위 관리자의 메일 이력 조회)는 정책 판단이라 남겼다.**
  · 성능: 아키텍처 점검 import 그래프 비동기 빌드(최장 정지 354.9 → 25.5ms — 대신 첫 응답 총시간은 231 → 424ms) · iDRAC 통합 추이 서버 표 30초 memo.
  · ⚠ `routes/publicApi.js` 라우트 본문이 길어지면 `scripts/api-doc.mjs` 가 '인자 목록을 읽지 못한 라우트' 로 멈춘다 — 행·meta 조립을 헬퍼로 뺐다(이번에도 밟았다).

- **v2.760 — 단독 점검(덜 감사된 영역 우선) 확정 9건**(회귀 `server/test/audit2760{a,b}` · `uagmon/test/uag2760` · pyportal `test_history`·`test_backup_dc`·`test_api` · C# `AlarmEngineTests` — 전부 수정 전 코드로 되돌려 실패 확인):
  · ⚠⚠ **순차로 소비하는 큐의 미완료 TTL 을 '등록 시각' 부터 재지 말 것**(B-01 `rma/jobs.js prune`): 엣지는 TAKE_MAX=1 로 하나씩 돌고 그동안 폴하지 않는다 —
    대기 잡은 '그 법인이 마지막으로 움직인 시각' 부터, 실행 중 잡은 기한(claimDeadline)까지 둔다. 타임아웃이 TTL 과 같거나 긴 잡(du-top 900초)은 결과가 버려졌다.
  · '못 읽은 값은 0 이 아니다' 재발 3곳: 라이트사이징 RAM(B-04 — 정수 GB 반올림까지) · 심층 검색 RAM 필터(B-09) · uagmon `parseStats` 의 `Number(v)`(B-06).
  · '기준선 없음' ≠ '기준선 0대'(B-03 vmtrack — 직전 슬롯 total 0 이면 기준선이 있다) · 평균의 평균 금지(B-02 pyportal 기간 평균 지연 — 표본 가중).
  · 확인 창이 약속한 정리를 서버가 하지 않았다(B-07 pyportal 데이터센터 삭제 → 바로가기 '전체' 로) · 한 칸의 `int()` 가 설정 전체를 막았다(B-08).
  · ⚠ **horizon-uag-monitor 의 C# 테스트는 PR CI 에서 돌지 않는다**(릴리스 워크플로에서만) — 소스를 고쳤으면 `apt install dotnet-sdk-8.0` 후 직접 돌릴 것(B-05 이번에 그렇게 확인).
  · 남긴 것(기능개선 후보, 미착수): dirusage 실패 회차의 짧은 재시도 · pyportal 응답시간의 DNS 분리 · 웹훅 실패 시 알림 보존 · uagmon 주기 런타임 변경·이력 시간 기준 보존 ·
    vmclone '매일' 새 잡 즉시 실행(테스트가 고정한 설계 — 확인 필요) · 백업 파일명 초 단위 충돌 · 스냅샷 경과 보고서 `snapshotSizeGB || 0` · 남은 `text-transform: uppercase` 9곳.

- **v2.762 — 최근 변경 영역(v2.757~v2.761) 점검 확정 18건 + 개선 9건**(찾기 4축 E·F·G·H + 반증 1인 — 반증 0건 · 회귀 `server/test/veeam2762{a,b}`·`audit2762c` · `uagmon/test/uag2762` · pyportal `test_settings_2762` — 수정 전 코드로 되돌려 실패 확인, 위험 항목 변이 검증):
  · ⚠⚠ **'옮겼으면 지운다' 는 지운 뒤 다시 들어오는 경로까지 막아야 끝난다**(G1·G2): v2.761 B4 는 접속처를 바꾸면 결과를 지웠지만 ① 엣지 정기 push ② 진행 중이던 옛 접속처 수집 ③ lastOk 승계가 옛 결과를 되살렸다.
    결과에 접속처 지문(`registry.accessFingerprint` — host:port:username 해시)을 싣고 수신·저장·승계가 등록부 지문과 대조한다(지문 없는 옛 엣지 결과는 수용 — 호환). 수집은 시작할 때 사본+지문을 잡는다(등록부 원본 객체를 쥐면 도중 변경이 섞인다).
  · ⚠ **재발급 가능한 서명에 '등록 시각' 을 박고 큐에서 오래 기다리게 하지 말 것**(H1 RMA): 대기 수명을 늘린 v2.760 이 서명 법인에서는 ±10분 창에 걸려 전부 거부됐다 — 인출 때 재서명(비밀은 그때 조회, 잡에 보관 금지) + 서명 잡 대기 상한 1시간.
    '움직임' 은 실제 인출·실제 회신만(H2 — 하트비트·503 조기 반환·정리 종결은 아니다).
  · 메모리 무효화는 재시작에 사라진다(C5·E1) — 디스크 표지(`<db>.invalid`)로 남기고 다음 open 이 소비한다. 표지는 DB 이전 스크립트 사이드카에도 넣는다(`migrateScript` SFX).
  · 두 저장소에 쓰는 적재는 '덮음' 을 기록하는 쪽을 먼저(E2) · busy_timeout 동기 대기 × 재시도 × 주기 = 반복 정지(E3 — open 은 시도당 1회).
  · 등록부를 못 읽으면 '연결 없음' 이 아니다(F4 — 사용자 라우트도 503) · 그 상태의 주기 정리(pruneExcept([]))는 전부 지운다(F4b).
  · 가림은 개수도(F5 — 비관리자에게 otherVcenter 수 대신 불리언 · 캐시 키에 역할) · 고정 '오래됨' 한도는 사용자 주기 설정과 맞지 않는다(F6).
  · 남긴 것: 엣지 스냅샷 요약의 주기 필드(F6 엣지 — 수신 계약) · 옛 엣지(지문 없음)의 G1 · 지문 16hex 는 짧은 사용자명 대입으로 되찾을 수 있음(비밀 아님) ·
    H-S2(C#)는 dotnet 이 없어 컴파일 미확인(PR CI 에서 돌지 않음) · G-I1 실서버 판 거절은 미확인.

- **v2.763 — Veeam 3회차 전수 점검(전체 검증: 찾기 5축 V1~V5 + 반증 1인 + 수정본 재검토 1인) 확정 17건 + 개선 7건 + 재검토 후속 3건**(회귀 `server/test/veeam2763{a,b,c,d}` · 웹 `veeamBadge.test.js` — 수정 전 코드로 되돌려 실패 확인, 위험 항목 변이 검증 A 13/13 · B 22/23(남은 1은 등가) · C 32/32):
  · ⚠⚠ **데모·테스트가 실서버에 없는 모양만 쓰면 결함이 가려진다**(V4-1): 미보호 VM 보고서는 `VmSnapshotCreatedEvent` 만 근거로 봤고, 데모·`reports.test.js` 도 그 종류만 썼다 — 실서버 vCenter 는 `TaskEvent`('Task: Create virtual machine snapshot')로 남겨(snapEvents.js v2.755 기록)
    켜진 VM 이 전부 '미보호' 였다. 판정은 snapEvents 의 `isSnapshotCreateEvent`/`isSnapshotRemoveEvent` 를 공유하고, 데모는 세 모양(옛 종류·TaskEvent 영어·한국어)을 섞는다.
  · ⚠ **대량 가져오기는 '열이 없음' 과 '칸을 비움' 을 구분한다**(V1-1 — cvp `keep` 패턴): 이름만 고친 CSV 가 엣지 담당·수집 꺼짐·API 판·메모를 지웠다.
  · 엣지 시계 보정(sentAt — 결과·스냅샷 요약)은 **2분 미만을 보정하지 않는다**(R2-1 — 전송·재시도 지연을 시계로 오인하면 시계가 맞는 엣지의 결과가 새것처럼 보인다) · 30일 초과도 보정 안 함 · 옛 엣지 무보정.
  · 엣지에서 중앙 배정(pulled) 서버를 고치면 pull 이 되돌리지 않고 지문 대조가 결과를 버린다(V2-1) — 엣지 노드는 409 + '중앙에서 고치세요'. 형제 pull(스토리지·SAN·CVP·PDU·isidu)도 같은 `_lastSig` 구조(남긴 것).
  · 비밀번호가 없으면 로그인하지 않는다(V1-I1 — 주기·수동·연결 시험 모두. 빈 비밀번호 로그인이 AD 실패 로그온을 쌓았다) · 대기 중 삭제·끈 서버는 차례가 와도 건너뛴다(V3-1).
  · 진행 중 잠금은 그 버튼만(V5-1 — web.md v2.529 규칙 재발) · 사람이 고른 값을 자동 제안이 덮지 않는다(V5-2 agentTouched).
  · 남긴 것: V1-5(복원 지점 직렬 페이지 — 고RTT 중앙 직접 수집에서 시한 초과 가능, 권장 배치는 엣지) · V4-3(이벤트를 moref 로 대조 — 이름을 물려받은 새 VM) ·
    V4-4 의 '쪽 수 한도로 끝났는데 4만 건 미만' 경우(soapClient 가 끝난 이유를 돌려줘야 함) · V2-3 GET 쪽 거부 사유(pullStats) · R2-3(등록부 손상 시 스냅샷 요약도 보내지 않음) ·
    R2-5(옛 VmSnapshot*Event 일부를 예전보다 좁게 판정 — 거짓 경보 쪽, 실서버 영향 없음으로 추정) · 미보호 보고서의 계정 판정·Veeam 결과 미반영.

- **v2.765 — vCenter 이벤트 수집 지연(실서버 OC2 13일 정체) 진단·수정**(찾기 2묶음 + 반증 1인 + 후속 2묶음 · 회귀 `server/test/logs2764`·`veeam2764` · 웹 `vcLogCollect.test.js` — 수정 전 코드로 실패 확인):
  · ⚠⚠ **'주기마다 상한만큼' 은 생성 속도를 넘는 vCenter 에서 영영 못 따라잡는다**(OC2 — 실서버 콘솔은 매 10분 '23,000건 장기 보관' 만 찍고 실패 줄이 없었다 = 정상처럼 보이는 정체).
    따라잡기는 **한 세션 안의 묶음**(`collectVCenterEvents onBatch` 2,000건 · vCenter 별 시간 예산 = 주기의 80%)으로 — 회차마다 재로그인하면 RTT 800ms 에서 예산의 1/3 이 오버헤드이고 힙이 1.2GB 까지 갔다(반증 실측).
  · ⚠ **시한에 걸리면 읽은 것을 버리지 말 것**(`vcLogWithDeadline` — race 거부 → 부분 결과 수용, abort 뒤 정리는 5초 시한) · **커서를 메모리에만 두지 말 것**(재시작 8회/2일 → 매번 db.lastTs 로 회귀 — `vcenter-logs-cursor.json`).
  · ⚠ **'다음 since = 마지막 + 1ms' 는 같은 ms 의 나머지를 잃는다**(상한·묶음 경계마다) — 포함(≥)으로 읽고 중복은 키(번호@시각·해시)로 거른다.
  · ⚠ **필터 수집기의 '0건 완결' 은 완결이 아니다**(Veeam 전용 수집기 — 계정 표기 `svc-veeam` vs `CORP\svc-veeam` 이면 0건을 읽고 '지금까지 온전' 으로 기록해 13일 뒤처진 판정이 '0대' 로 뒤집혔다) — 이벤트를 1건이라도 읽은 뒤(`seen:<vc>`)부터만 완결 시각을 기록.
  · 진단 공백: 정상 경로는 vCenter 별 콘솔 줄이 없었다 — 설정 › Log 의 vCenter 별 수집 상태 표 + 지연 1일 경고 + 시한 힌트. `maxPerPoll` 은 화면에 없었는데 안내에서 '올리라' 고 했다(틀린 안내 — 이제 스트림 방식이라 값 자체가 수집을 자르지 않음, 입력 칸 제거).
  · 남긴 것: 같은 ms 에 상한을 넘게 몰리면 전용 수집기는 그 vCenter 를 stalled 로 멈춤(로그 폴러가 보완) · 첫 쪽도 시한 안에 못 읽는 vCenter 는 여전히 0 진행(힌트로 timeoutMs 상향 안내) ·
    심각도 필터 vCenter 가 따라잡는 중에도 '정체' 로 보임 · 커서 DB 식별은 inode 재사용을 못 잡음 · vCenter userList 매칭 규칙(대소문자·표기)은 실서버 미확인 · 전용 수집기 주기는 로그 설정 저장 때만 재무장.
- **v2.766 — 버그 점검 1회차(다중 에이전트 5축 → 반증 1인 → 수정 3그룹) 확정 13건**(회귀 `server/test/audit2766{a,b}` · 웹 `views/audit2766g3` · `veeamBadge.test`):
  · ⚠⚠ **'완결 시각' 은 그것을 만든 입력 집합과 함께 둔다**(R1-A1-1·A5-1 `veeam/snapCollector.js`): Veeam 전용 수집기의 okAt 이 계정 목록과 무관하게 vCenter 단위였다 —
    공용 계정만 읽혀도 서고, 목록이 바뀌어도 커서가 안 돌아갔다. userList 지문(fp:<vc>)이 바뀌면 커서·okAt 을 지우고 끝까지 읽은 뒤에만 기록, 판정 양성 계정 ⊆ 덮음일 때만 결합.
  · **인메모리 커서는 DB 식별과 함께 대조한다**(R1-A2-01 `logs/poller.js syncCursorDbKey`): 기동 때 1회 대조는 실행 중 저장 경로 변경을 놓친다 — 매 주기 대조.
  · **INSERT OR IGNORE 의 '저장 수' 는 changes 로 센다**(R1-A2-02) — 커서 포함 재읽기(2-b) 이후 경계 1건이 매 주기 '저장' 으로 세였다.
  · 비관리자 가림은 형제 필드 전부(R1-A4-2 unmatched — otherVcenter 만 가렸다) · stale 결과의 '실행 중' 은 jobs 까지(R1-A4-1) · 엣지 pull 상한 < 중앙 송신 상한 금지(R1-A5-2).
  · 자동 제안 값은 '사람이 고른 값' 과 구분해 입력이 바뀔 때마다 다시 계산(R1-A3-01 — 남은 제안이 자격증명을 엉뚱한 엣지로 보냈다).
  · 남긴 것: A3-02(점검 호스트 CPU 카드 포함)는 테스트가 고정한 설계라 문구만 · 상대 경로 storagePath 기준(cwd)이 문서와 다를 수 있음(반증 부수 관찰, 미확인).
- **v2.767 — 버그 점검 2회차(다중 에이전트 5축 → 반증 1인 → 수정 4그룹) 확정 32건 중 31건 수정 — B4-6 데모 가림은 portal-check/inventory 만**(회귀 `server/test/audit2767{a,b,c}` · `pyportal/tests/test_audit2767` · `uagmon/test/uag2767` · C# `SaveAndLatestTests`):
  · ⚠⚠ **쓰기 범위는 '실제로 만들어질 곳' 으로 판정한다**(B3-1 `routes/admin/opsSettings.js /provision/jobs`): 범위를 `body.vcenterId` 로 보고 생성은 원본 VM 의 vCenter 로 해서
    범위 밖 vCenter 에 VM 이 만들어졌다. 원본 VM 기준 '조회 밖 404 → 쓰기 밖 403', body.vcenterId 가 다르면 400, 원본이 없으면 404(범위 검사를 건너뛰고 넘기지 않는다).
  · ⚠ **엣지 push 의 id 는 그 엣지의 네임스페이스에 묶는다**(B2-02 guest-disk): vmId 가 vcenterId 접두로 시작하지 않으면 `dropped.notOwned` — split(':') 금지(vc id 에 콜론), 최장 프리픽스.
  · **보존 정리는 '내가 만든 것' 만 지운다**(B3-2·3·4 vmclone NFS): 경로에 vCenter·VM MoRef 슬러그 + 데이터스토어별 하위 폴더, 보존은 manifest 의 vcenterId·vmId 일치 폴더만,
    실패 폴더는 즉시 정리. 옛 경로 백업은 지우지 않고 남긴다(안내만).
  · 외부 명령의 '일부 실패' 를 전체 실패로 버리지 않는다(B2-01 du exit 1 + 루트 합계 행 = 경고 성공, du-top 출력 상한은 엣지·중앙 RMA 결과 보관 상한까지 함께 올림).
  · 판정 시각은 그 판정에 쓰인 엔드포인트의 시각으로(B4-1 '/inventory' lastAt) · 입력 칸 의미 하나(B4-2 SSH 포트 ≠ Ollama 포트, 이미 잘못 저장된 설치본은 자동 복구 안 됨) ·
    낡은 엣지 보고는 FAULT 가 아니라 UNKNOWN(B4-4) · 비활성 대상은 NOT_RUN(B4-5·B5-3) · 앵커 없는 반복 정규식 29개 규칙 교체(B2-03).
  · 남긴 것(3회차 후보 — v2.768 에서 처리·판정, 아래 항목): 데모 계정의 comm-map·data-flow·device-flow 형제 라우트 가림 · pyportal 세마포어·guard IPv6·history.latest GROUP BY·check_url 유휴 시한 ·
    C# 가져오기 정렬 · LogAnalysis run 늦은 응답 가드 · onlyOnChange 실패 후 생략 · 상대 경로 storagePath 기준.
- **v2.768 — 버그 점검 3회차(다중 에이전트 5축 → 반증 1인 → 수정 4그룹) 확정 17·개연 2 = 19건 수정**(회귀 `server/test/audit2768{a,b,c}` · 웹 `views/{audit2768c,mailSettings2768,portalBackup2768}` · `pyportal/tests/test_audit2768` · C# `EndpointImportTests`):
  · ⚠⚠ **복원은 '예약 → 기동 시 첫 단계에서 적용'**(R3-C5-02 `backup/stagedRestore.js`·`stagedRestoreBoot.js`): 파일만 덮고 '재시작 필요' 라 하면 인메모리 캐시 모듈(엣지 토큰 touch 60초·게시판·사용자)의
    다음 저장이 복원을 되돌린다(엣지 28대면 약 2초 간격). JSON 은 `backups/.restore-staged.json` 에 예약, index.js **두 번째 import**(logbuffer 다음)가 config.js 보다 먼저 적용 —
    이 줄을 옮기지 말 것, 이 모듈은 node 내장·atomicWrite 만 import. `session-state.json`(세션 폐기 목록)은 복원하지 않는다(보안 후퇴). `.env` 는 즉시 쓴다(EnvironmentFile).
  · ⚠ **알림 엔진도 공용 '못 읽은 vCenter' 판정을 쓴다**(R3-C5-03 `alerts.js unreadVcenterIds` = `unreadVcenterReasons` + pending·disabled): stale 위임 vCenter 의 마지막 값으로
    알림을 새로 내거나 해소하지 않고, 보고 끊김은 별도 키 `vcstale:` warning. 상태 목록 사본을 다시 만들지 말 것(테스트 스윕).
  · 가림은 응답 경로 전부(R3-C2-1 메일 이력 — 형제 /admin/alerts 는 범위로 잘랐는데 /admin/mail 은 아님 · R3-C2-2 데모 계정 흐름 화면 4개 — memoJson extraKey 에 판본).
  · 검증과 저장은 같은 승계 규칙(R3-C5-04 SMTP 비밀번호 `nextSmtpPassword` 하나) · 응답 판정은 줄 끝까지 받은 뒤(R3-C5-05) · 만들 수 있는 백업은 열 수 있어야 한다(R3-C5-01).
  · '변경 시에만 발송' 의 기준은 마지막 **발송 성공** 회차(R3-C4-3) · pyportal 요청 전체 시한(점검·웹훅, R3-C3-1 — uagmon B5-5 와 같은 클래스) · 새 계정 tokenVersion 무작위 시작(R3-C3-5).
  · 2회차 '남긴 것' 정정: 데모 형제 라우트 가림(완료) · pyportal 세마포어(반증 — check_many 는 상한 32) · guard IPv6(반증) · history.latest(완료) · check_url 시한(완료) · C# 가져오기 정렬(완료) ·
    LogAnalysis 늦은 응답(도달 불가) · onlyOnChange(완료) · 상대 storagePath(버그 아님 — 라우트 400).
  · 남긴 것: ~~pyportal HubServer 연결 세마포어를 스레드 생성 뒤 획득(미인증 64연결로 슬롯 고갈)~~ → ✅ **보안 잔여 11-27 L12 처리**(1회차 + 반증 3회 — 자리는 스레드 생성 전 `process_request` 의 입장 표에서 ·
    가득 차면 accept 루프 FIFO 유한 대기 + 연결 단위 느린 누계로 되찾기 · 반환은 `shutdown_request` 하나 · 이 문서 끝 '보안 잔여 11-27' 절 · `pyportal/CLAUDE.md`) · C# EndpointEditForm IPv6 ':' 절단(판독) · pyportal check_url 첫 주소만 접속 ·
    pyportal stats 첫 호출 COUNT 는 O(N) · 복원 예약 뒤 재시작 전에 바꾼 설정은 재시작 때 덮인다(화면 배너·취소 버튼) · 웹 vcdOverview·DatastoreUsage 결측 0 합산(낮음 참고).
- **v2.769 — 버그 점검 4회차(다중 에이전트 5축 → 반증 1인 → 수정 4그룹) 확정 25·개연 1·일부 설계 1 = 27건 수정**(회귀 `server/test/audit2769{a,b,c,d}` · 웹 `linkCheckText`·`isiduText`·`gpuUsageText`·`portalBackup2768` · `pyportal/tests/test_audit2769`):
  · ⚠⚠ **비활동 타이머는 시한이 아니다**(R4-D3-1 `linkcheck/protocols.js stepSmtp`): `sock.setTimeout` 은 소켓이 파괴되면 같이 사라져, 응답 없이 FIN 으로 닫는 상대 하나가 Promise 를 영원히 남기고
    → 시한 없는 `poolSettled` → 폴러 `running` 영구 true(재기동 전까지 통신 점검 전체 정지). 'close' 에서 판정 + 실제 setTimeout + 폴러 항목별 시한. svcmon checker v2.279 와 같은 기전이 형제 모듈에 남아 있었다.
  · ⚠ **'마지막 값' 은 나이와 함께**(R4-D3-2): latest 행이 있으면 무조건 ok/fail — 엣지가 죽어도 최대 90일 초록. 꺼짐·엣지 stale·나이 > 주기×3 은 '측정 없음'.
  · 실행 역할 가드는 시작 함수만이 아니라 **실행 함수에**(R4-D3-3 svcmon runNow) · 건너뛰는 분기도 상태를 갱신(R4-D3-4) · 보류엔 시한(R4-D3-5) · 못 읽은 RTT 는 null(R4-D3-6).
  · root 로 도는 스크립트에 들어가는 경로는 **화이트리스트 + 인용 + 시스템 디렉터리 거부**(R4-D2-01·02 DB 이전 — README 한 줄이 q() 밖에 있었다, /tmp 를 chown -R 할 뻔했다).
  · 요청 경로의 시계열 집계는 조각 + 양보(R4-D4-01 PDU — 50대×30일 0.5~1초 정지) · 같은 지표의 정의는 하나(R4-D5-1 GPU 표=평균·추이=최댓값) · 구분자 split 금지(R4-D5-4 `|`).
  · v2.768 회귀 5건: pyportal 전체 시한 = 소켓 시한이라 고RTT TLS 오탐(전체 = 3×) · 복원이 실제로 적용되자 tokenVersion·엣지 토큰이 되살아남(계정별 max+1, 토큰 현재 우선 병합 + 경고) ·
    거른 이름 무음 · Veeam 과잉 가림 · 중앙 재기동 직후 vcstale 일괄 발송(기준 = max(receivedAt, 기동 시각)).
  · 남긴 것: 위임 PDU 경보는 엣지 알림 채널에 달림(채널 설정은 배포하지 않음 — 설계) · 엣지 재시작 뒤 첫 pull 전까지는 엣지 파일 임계치 · 물리 GPU 서버 화면의 gpuErrors 미표시 ·
    linkcheck stepSsh 'Connection lost before handshake' 가 tls-fail 로 분류(오분류 추정) · cve.js VMSA-2023-0023 8.0 항목 maxAffected==fixed(데이터) · ~~웹 GPU 용량예측 100%+ '안정'~~(✅ v2.781 G4 E-B1 — 포화 판정 한 벌) · healthReport 는 재기동 직후 위임 vCenter 를 '낡음' 으로 셈(실제로 낡은 값이라 유지).
- **v2.770 — 버그 점검 5회차(다중 에이전트 5축 → 반증 1인 → 수정 5그룹) 확정 23건 수정**(회귀 `server/test/audit2770{a,b,c,d,e}` · 웹 `sanHealthText`·`linkCheckText`·`portalBackup2768`):
  · ⚠⚠ **'계산할 수 없음' 을 건너뛰면 남은 0 이 '정상' 이 된다**(R5-E3-1 SAN 월간 점검): null 델타(리셋·기준선 없음)를 건너뛰고 나머지 0→0 키로 ok 를 냈다. 보류는 따로 세고 ok 로 내지 않는다.
  · ⚠ **범위 판정은 '어디로 나가는가' 까지**(R5-E5-1 원격 접속): IP 문자열만 허용 인벤토리에 있으면 통과, 중계는 요청 vcenterId(비면 기본 프록시)로 골라 범위 밖 망의 같은 IP 로 터널이 열렸다 — (vcenterId, targetHost) 쌍.
  · 강등 사유 목록은 새 '건너뜀' 종류가 생길 때마다 갱신(R5-E4-01 tlsUntrusted — 같은 계열 세 번째 누락) · 새 엣지 필드는 중앙 정제에도(R5-E2-01 전력 partial — 같은 규칙 재발).
  · v2.769 회귀 6건: PDU 임계치 전체 세트 배포로 엣지 현장값·enabled 덮음(→ 바꾼 키만) · **리드 후속 편집이 서버 경고 모양({file,reason})을 문자열로 가정**("[object Object]") · 통신 점검 낡음 경계 고정 3시간 vs 주기 6시간 ·
    재발 장애 생략 · isidu 호환 기준 미고정 · DB 위치 복귀 chown -R 이 root 소유 서명 키 파일을 넘김(+ rsync 없는 환경의 cp -a 'd/d' 이전 실패).
  · 남긴 것: PDU 연결 테스트도 host 만 비교(E3-4 와 같은 유형 — 저장 경로 규칙 미확인) · `_assigned` 지정 해제 화면 없음 · 원격 접속 호스트키 신뢰 키에 중계 구분 없음(신뢰 저장소 이전 필요) ·
    웹 VmRemote 가 매핑 status 를 보지 않음 · 등록 IP 의 N회 연속 무응답 삭제 규칙(별건) · RDP 동시 세션 상한·티켓 owner 대조 없음(판독) · fosParse 'not' 판정이 같은 줄 전체로 넓어짐(의미 변화).
- **v2.771 — 버그 점검 6회차(다중 에이전트 5축 → 반증 1인 → 수정 6그룹) 확정 20건 수정 · 설계 1건 보류(F1-4)**(회귀 `server/test/audit2771{a,b,c,d,e,f}` · 웹 `audit2771e`·`collectorDiag2771`):
  · ⚠⚠ **이름을 재사용하는 레코드의 세대값은 0 부터 시작하지 않는다**(R6-F5-1): 삭제 후 같은 이름 재생성에 tokenVersion 0 이 같아 옛 토큰이 새 계정 권한으로 통과(같은 프로세스에서도) — pyportal v2.768 C3-5 와 같은 결함의 메인 서버판.
  · ⚠ **'능력 부재' 와 '일시 오류' 를 가르는 기준은 상대가 살아 있다는 증거**(R6-F3-1): vim fault 응답은 SOAP 가 살아 있다는 뜻 — 폴백하면 정상 스냅샷을 저품질 ok 로 덮는다.
  · 같은 '판정 코어 하나·응답 경로 전부' 규칙의 재발: 시트가 형제 /annotation·/policies 가림을 빠뜨림(F2-1) · 빈 값과 '키 없음' 구분(F2-2 — 정책 PUT 의 ?? 규약과 같게) · 손상 등록부 자동 저장 거절이 collectors.json 만 빠짐(F4-2).
  · 주소 표기 정규화는 판정 지점에서(F5-2 IPv4-mapped — 전역 clientIp 는 레이트리밋·감사 키라 바꾸지 않는다) · 'Unknown' 은 실제 값이 아니다(F5-4).
  · v2.770 회귀 3건: SAN 축약이 포트 번호 순으로 잘라 뒤 번호 장애 포트 누락(→ 심각도 순 선택) · 키별 리셋(→ 포트 단위) · PDU _assigned 첫 저장(→ 표지 없는 파일은 DEFAULTS 와 다른 키 지정).
  · 남긴 것: iDRAC 미등록 IP 의 tlsUntrusted 도 replace 강등(설계·보류) · 재시작 직후 vmGpuUnknown 표지 소비처 미반영 · 이월 vm.gpu 나이 상한 없음 · 웹 IpamEditors 가 범위 계정에 '없음(네트워크)' 선택지 노출(서버는 거부) ·
    index.js BIG_JSON 게이트는 토큰 파일 손상 때 예전 거절 응답 · 데모 시드가 '비어 있음' 과 손상을 구분하지 않음 · 오래된 collectors.json.corrupt.* 만 남은 설치본은 자기등록이 막힘(관리자 저장으로 해제).

- **v2.772 — v2.765 이벤트 수집·Veeam 후속 점검(찾기 4축 Z1~Z4 + 반증 1인 · 수정 3그룹) 확정 13건 + 개선 수정**(회귀 `server/test/evlog2772{a,b,c}` · 웹 `vcLogCollect.test`·`veeamBadge.test` — 수정 전 코드로 실패 확인 · 용량 정리 변이 9/9):
  · ⚠ **주기 도중 상태를 읽는 화면은 두 시점의 값을 한 행에 섞는다**(Z1-1 — 묶음마다 덮이는 `_collectOk` 와 직전 주기의 `lastPoll` 이 섞여 '중단'·거짓 '정체' 가 보였다. 실서버 v2.765 표의 '중단'). 진행 중 기록(`_inflight`)을 따로 두고 판정은 끝난 주기 값으로.
  · ⚠ **'영구 유실' 은 반증됐다**(Z2-1 — 용량 정리는 전 vCenter 의 가장 오래된 행부터라 제때 수집했어도 같은 구간이 먼저 지워진다). 데이터 경로는 바꾸지 않고 '용량 상한이 정한 실제 보관 시작' 을 화면에 — 하한 아래를 버리는 안은 상한을 올린 직후 새 유실 경로를 만든다.
  · 용량 상한은 매 주기 확인(사용 중 크기는 헤더 필드라 스캔이 아니다)·넘쳤을 때만 시간 예산 삭제 — `%10` 이면 따라잡기 중 상한의 수 배까지 커지고 그 정리가 십수 분 가드를 잡았다(Z2-2).
  · **'수집 중이지만 뒤처진' vCenter 는 '수집 안 함' 과 다른 세 번째 상태다**(Z4) — 소비처(미보호·로그인 실패·로그 이슈·VM 이력)는 notCollected 만 알아 '0건' 으로 말했다. 판정은 가용성 측정 끝과 같은 코어(`logs/coverage.js eventLagForView`) 하나.
  · 브라우저 POST 시한(180초)보다 긴 수동 작업은 먼저 응답하고 표로 확인하게(Z1-3).
  · 남긴 것: 구성 변경 이력 보고서는 최신 2만 행만 읽어 이벤트가 많은 vCenter 에서 '7일' 이 약 1시간(안내만 정직하게 — SQL 개편 별건)(✅ v2.932 흘려보내며 세기 · 상한 30만 · `coveredSince`) · VM 가용성 측정 끝 잘린 vCenter 의 구간 무이벤트 VM 분류(Z4-4 보류) ·
    전용 수집기 이름 규칙 계정·한 세션 스트림(Z3 I2·I3 보류) · 수집 지연 알림 채널(Z4-S1 — 기동 직후 일괄 지연 묶음 필요) · 실서버 maxSizeMB 미확인(보관 2,058만 건 ≈ 6.6GB 는 기본 1GB 와 맞지 않음).
- **v2.776 — 엣지 개별 central 토큰 자동 적용(신규 기능) 반증 검토 확정 6건 + 가능성 2건 반영**(회귀 `server/test/edgeTokenApply2776` 23건 · 웹 `edgeTokenApplyText.test` · 변이 11/11):
  · **확인 전에 바꾸지 않는다**(F2·F3) — 엣지는 형식 → 새 토큰으로 health-probe → 그 뒤에만 portal.env(AGENT_CENTRAL_TOKEN)·메모리. 먼저 바꾸면 수집 토큰 보유자가 임의 값을 보내는 동안 엣지의 모든 중앙 요청이 그 값으로 나가고, 되돌리기 실패가 '되돌림' 으로 보고됐다.
  · **결과를 모르는 실패에서 토큰을 회수하지 않는다**(F1) — 시한·중계 5xx 는 엣지가 이미 썼을 수 있다. 회수 직전 '중앙이 그 토큰의 요청을 받아들였는가' 를 본다(회수하면 AGENT_CENTRAL_TOKEN 이 CENTRAL_TOKEN 보다 우선이라 엣지가 잠긴다). 엣지의 확정 답(applied:false)만 무조건 회수 근거.
  · **lastUsedAt 은 '사용' 이 아니라 '인증' 이다**(F4) — 이름 바인딩 403 전에 찍힌다. 확인은 pullStats 의 검증·성공 행으로, 사전 점검에서 엣지가 보고한 이름과 대조.
  · SSH 복구(cp)의 종료 코드를 본다 — 실패면 restoreFailed(되돌렸다고 말하지 않는다 · 회수 안 함)(F5). 옛 판 엣지는 **키 이름만**(값 미출력) 보고 CENTRAL_TOKEN 교체가 안전할 때만(EDGE_MODE=all 에 COLLECTOR_TOKEN 없으면 수집 토큰까지 바뀐다 · EDGE_TOKEN 구성이면 받는 문이 새로 열린다)(F6).
  · RMA 에이전트도 같은 토큰 우선순위(F7) · 정리는 이 작업이 발급한 토큰(createdAt)만 · 발급·회수·결과 감사(F8).
  · 남긴 것: 실제 SSH·systemd·haproxy 시한은 실측하지 않음(가짜 셸 테스트) · 이미 개별 토큰이 있는 엣지의 회전(재발급 즉시 기존 토큰 폐기 — 이 기능은 공유 토큰 엣지만) · 수집 서버 화면의 엣지별 토큰 패널에는 버튼을 두지 않음(Veeam 진행 상태에서만).

- **v2.781 — 버그 5·개선 5 점검(다중 에이전트 5축 A~E → 반증 1인 → 수정 4그룹)**(사용자 요청 "버그 잡아줘, 개선사항 찾아줘 각각 5개씩" · 선택 '전체 검증' · 기준 `625106f`(v2.780.1).
  발견 20건 = 확정 14 · 조건부·사양 6 · 반증 0. 회귀 `server/test/audit2781{a,b,c,d}` · 웹 `audit2781a`·`tools/audit2781c`·`forecastRowText.test` · 변이: G1 기준판 4/5 실패 + 부분 변이 8/8 · G2 기준판 7/8 + 부분 변이 4/4):
  · ⚠⚠ **수집 시작점·읽은 커서·온전한 시각은 포탈 지금으로 상한을 둔다**(G1 D-B1 — 재현): createdTime 이 미래인 이벤트 1건이면 `nextSinceTs = max(db.lastTs, 커서)` 가
    미래에 고정되어 vCenter 시계가 NTP 로 되돌아온 뒤의 이벤트를 **영영** 읽지 않았고 okAt 도 미래라 지연 0·'정상' 이었다(재시작해도 DB MAX(ts) 가 커서 파일 클램프를 이겼다).
    이제 지금 + 10분(`FUTURE_CLOCK_TOLERANCE_MS`)을 넘는 후보는 버리고 읽은 커서(기록 때 지금으로 잘림)부터 · 시간당 경고 1줄. 여유 안은 예전 그대로(조금 앞선 vCenter 가 매 주기 재읽기로 거짓 '정체' 가 되지 않게).
    행 ts 는 원본 그대로다. 커서는 주기 도중 60초에 1번 중간 저장(D-I2 — 이번 주기 dbKey · knownIds 정리는 주기 끝만).
  · ⚠⚠ **'받아들였다' 의 근거는 그 요청 자체의 검증이다 — 행 단위 표지와 다른 요청의 성공 시각을 합치지 않는다**(G2 A-B1 — 재현): `pullStats` 행의 verified 는 한 번 켜지면 영구,
    lastOkAt 은 같은 이름의 공유 토큰 pull 도 올려 토큰 자동 적용이 결과 모르는 실패를 '적용됨' 으로 끝내고 persist-failed 뒤 회수를 건너뛰었다. 이제 `lastVerifiedOkAt`(개별 토큰 검증 + status<400)만 본다 ·
    엣지 확정 `applied:false` + SSH 미기록은 회수 확정. env 파일을 다음 기동이 읽지 않는 엣지(Windows 옛 start-portal.bat)는 쓰기 전에 persist-failed(A-I1).
  · **모름은 0·정상이 아니다 — 백업 서머리 재발**(G3): 재시작 직후 골격 스냅샷(VM 없음)이 'Veeam 정상 · VM 0' 이었다(C-B1 — `/veeam/backup-counts` 에 있던 no-inventory 가드가 vcBackup 에 없었다.
    판정은 전원 필터 전 **전체 VM 목록**). KPI 비율 분모는 아는 vCenter 의 VM 합(B-B2≡C-B2 — 확인 불가 vCenter VM 이 분모에 들어 75% 가 0% 로) · 아는 곳 0 은 '—' · 부분 합 '*' ·
    읽기 실패·오래된 서버의 '지금 백업 중' 은 0 이 아니라 '—'/'≥N'(B-B1 runningStale). 주의 목록은 심각도 정렬 **뒤** 자르고 '외 N건'(C-I2) · CSV 2종 exportBusy(B-I2).
  · **이미 한계에 닿은 항목은 '증가 없음' 과 다른 상태다**(G4 E-B1 — 재현): daysToLimit null 이 같아 꽉 찬 DS 가 정렬 맨 뒤 → 상한 100 에서 잘리고 '30일 내 포화' KPI 에서 빠졌고 GPU 100% 가 '안정'.
    서버 `full:true`(포화 판정은 R² 필터 앞 — 흔들리는 포화 시계열도 남는다) · 웹 `forecastLimitKind` 한 벌을 DS·GPU·리포트 '고갈까지' 칸이 같이 쓴다.
  · 확정됐지만 이번에 고치지 않은 것(다음 점검 첫 후보): A-B2 토큰 적용 409 응답에서 화면 TypeError · A-B3 수집 서버가 이미 새 판인데 '업그레이드 실패(자동)' 유지 ·
    A-B4 배포 기록 collectorToken 이 빈 엣지 재배포 시 CENTRAL_TOKEN 교체(조건부 — 더 작은 수정 `sameToken(...) !== true`) · ~~B-B3 첫 수집 전·한 번도 성공 못 한 Veeam 서버 VM 이 '없음' 확정~~(✅ v2.782 K4) ·
    B-B4 VM 별 실패 수가 작업 결과로 부풀려짐(사양 판단 — 테스트 3곳이 현재 동작을 고정) · C-B3 실행 중 작업이 vCenter 마다 반복 · C-B4 세부내용 조회 실패 시 선택 상자 사라짐·403 문자열 ·
    D-B2 VM 상세 이력의 거짓 '수집 지연' 경고(lagging [] 와 null 을 같은 null 로) · ~~E-B2 물리 GPU 서버 화면 gpuErrors 미표시~~(✅ v2.782 K5) · E-B3 linkcheck SSH 'Connection lost before handshake' → tls-fail ·
    배너 뒤 끊김 → timeout · E-B4 VmRemote 가 error 매핑으로 세션을 엶(manual 은 막지 말 것 — 반증) · D-B4 이벤트 시각 NaN 하드닝 · ~~A-I2 발급 save 실패 시 메모리 롤백~~(✅ v2.782 K5) ·
    C-I1 세부 CSV 버튼 title · E-I1 cve.js 행(공식 VMSA 확인 필요) · E-I2 pyportal 헤더 수신 전체 시한. 보류: D-I1(따라잡기 건너뜀 — 데이터 손실 쪽 위험) · B-I1(실측 규모에서 비례하지 않음).
  · 정직 기록: 실장비 미확인(가짜 SOAP·가짜 deps·합성 입력) · vCenter 시계 역행이 실서버에서 일어났는지 미확인 · 이미 미래 고정에 빠졌던 설치본의 놓친 구간은 되살리지 않는다.

- **v2.782 — 버그 5·개선 5 점검 2회차(다중 에이전트 5축 F~J → 반증 1인 → 수정 5그룹 K1~K5)**(사용자 요청 "한번더" — 직전과 같은 선택(전체 검증 · 개선 구현) · 기준 `4c19407`(v2.781.0).
  축: F(v2.781 diff 회귀) · G(v2.781 남긴 것 재확인 — 9건 전부 HEAD 에 남아 있음) · H(게스트 파티션 v2.749~2.750) · I(SAN 포트 사용량 v2.748) · J(VM 상세 C안 v2.746).
  발견 = F 4 · H 4 · I 4 · J 4 + G 재확인 9 — 반증 0. 회귀 `server/test/audit2782{a,b,c,d,e}` · 웹 `tools/audit2782{c,d}`·`gpu-guest/audit2782e` · 변이: K1 기준판 7/9 + 부분 8/8 · K2 8/8 · K4 기준판 4/5 · K5 기준판 3/3):
  · ⚠⚠ **v2.781 이 만든 회귀 4건**(F — 직전 회차 수정분을 다음 회차 첫 축으로 보는 이유): 중간 저장이 dirty 를 비워 주기 끝의 연속 상한 수가 파일에 안 남음(F-B1 — **'바뀌면 dirty' 를
    상태를 바꾸는 모든 곳에**) · 읽은 커서를 여유 안에서도 지금으로 잘라 심각도 필터 + 조금 앞선 vCenter 가 매 주기 같은 구간을 재읽음(F-B2 — 리드가 검토에서 '비용만' 으로 넘겼다가
    포탈 시계가 늦으면 28곳 전부라는 것을 반증이 밝힘 · 읽은 커서는 여유 경계, okAt 은 지금) · 주의 목록 '외 N건' 이 연동 없음 요약을 숨기고 안내한 보기에 그 행이 없음(F-B3) ·
    리포트 표 initialSort + null 뒤로 비교기가 포화 DS 를 맨 뒤로(F-B4 — **서버 순서를 고쳐도 표의 초기 정렬이 다시 섞는다** · 열 sortValue).
  · **'새로 넘은 것만' 의 기억은 건너뛸 때도 회복분을 지운다**(H-B2 — 재현: 90% 발송 → 50% 건너뜀 → 92% 건너뜀). 이번에 값을 읽은 키만 지우고 보고 안 된 VM·값 모름은 남긴다.
  · 범위 계정 설정 응답의 vCenter 별 임계 맵은 범위 안 id 만(H-B3 — AUTHZ-2595 계열 재발) · 즉시 95% 알림은 모드와 무관하게 파티션 단위(H-I1).
  · **진행 중 기간의 '앞 기간 대비' 는 같은 경과 구간끼리**(I-B2 — 매일 같은 트래픽이 06:10 에 평균 −77%·피크 −90%). 겹쳐 그리기와 같은 칸 기준 · 선은 앞 기간 전체 그대로.
    기간 하한은 산술(I-I1 — −1000 상한 루프) · 대상 고르기 분리로 조립 1회(I-I2).
  · Veeam 서버 일부가 첫 수집 전·한 번도 성공 못 함이면 맞지 않은 VM 은 '없음' 이 아니라 '모름'(B-B3) · 물리 GPU 서버 화면의 응답 없는 GPU(E-B2 — 기존 gpuErrText 재사용) · 토큰 발급 저장 실패 시 메모리 되돌림(G-I1).
  · 시작점·지연 폴백은 상한 있는 lastTs(F-I1 — `db.lastTs(id, { maxTs })`, SQLite·NDJSON 둘 다 · 인자 없는 호출은 원본).
  · 확정됐지만 고치지 않은 것(다음 점검 첫 후보): ~~⚠ **J-B1 SOAP 수집기가 못 읽은 VM CPU·메모리 사용률을 0 으로 냄**~~(✅ v2.783 Q1)(끊긴 호스트·quickStats 없음·분모 0 — 분포 0~5% 칸·평균·**유휴 VM 후보**·축소 후보에 섞임.
    반증이 소비처 38+24 파일을 훑어 null 이 안전하다고 봤다 — 좁힌 수정: connectionState·usageReadable·원값 결측·분모 ≤0 만 null) · J-B2 VM 상세 창이 lookup 실패 seed 를 안내 없이 두고 스냅샷·GPU '없음'·`/vms/undefined/metrics` ·
    J-B3 SUSPENDED → POWERED_OFF(고치면 `=== 'POWERED_OFF'` 소비처 5곳 — 동시 다운 경보 포함 — 함께 · 의도 판단 필요) · J-B4 VmMetrics 20초 갱신 겹침 · H-B1 VM 상세 파티션 수집 시각(vm_latest 의 옛 ts — `max(parts.ts)`) ·
    H-B4 ISO 추정 규칙이 가득 찬 10GB 이하 Windows 드라이브를 경보에서 뺌(C: 제외 권장) · I-B1 축약 스냅샷의 'unknown' 포트를 off 로 셈 · I-B3 30일 유휴 하루 칸이 UTC 경계(3시간 칸 권장) ·
    I-B4 SANSW_PERF_ROLLUP_15M_DAYS<31 이면 1일 차트 72/96 빔 · v2.781 남긴 것 중 A-B2·A-B3·C-B3·C-B4·D-B2·E-B3·E-B4 그대로 · ~~물리 GPU 폴러가 못 읽은 gpuErrors 를 0 으로 적음(physicalPoller.js:60)~~(반증 v2.783 M — 그 0 은 parseNvidiaSmiCsv 가 읽은 0, 파싱 실패는 throw 경로) ·
    ~~logCollectDiag 의 lagMs 폴백은 미래 행이 있으면 0 일 수 있음~~(✅ v2.783 L-B1) · H-I2(partUsedAt 키별 LIMIT 1) · ~~J-I1(패널 빈 문구)~~(✅ v2.783 Q1)·J-I2(OS unknown 접기).
  · 정직 기록: 실장비 미확인(가짜 SOAP·mock 메일·합성 행) · 이번 J 축은 C안 코드 자체에서는 결함을 찾지 못했다(입력 값·상세 창 쪽).

- **v2.783 — 버그 5·개선 5 점검 3회차(다중 에이전트 5축 L~P → 반증 1인 → 수정 5그룹 Q1~Q5)**(사용자 요청 "한번 더" — 직전과 같은 선택 · 기준 `77278f7`(v2.782.0).
  축: L(v2.782 diff 회귀) · M(남긴 것 16건 재확인 — 15건 남음 · 1건 반증) · N(VM DNS — 감사 기록 0회) · O(전송 속도·포탈 점검 — 0회) · P(인사이트 — 7.7천 줄 · 2회).
  발견 = L 4 · N 4 · O 4(+범위 밖 1) · P 4 — 반증: O-B3(문서화된 의도) · L-B2 의 제안 수정 `min(sinceTs, now)`(기본 주기에서 효과 없음). 회귀 `server/test/audit2783{a,b,c,d,e}` ·
  웹 `audit2783a`·`audit2783d`·`tools/audit2783{b,c}` · 변이: Q1 5/5 · Q2 기준판 + 부분 15/15 · Q3 기준판 10/14 + 부분 10/10 · Q5 기준판 5/6 + 부분 2):
  · ⚠⚠ **'유령 키 정리' 는 살아 있는 키를 지웠다**(P-B3 — 데이터 손실, 재현): 화면 수(classifyFleet liveKeys)와 삭제 기준(fleetLiveKeys)이 **서로 다른 키 집합**이었고 원격 수집 베어메탈이 삭제 쪽에 없었다 ·
    등록부 손상·OME 미적재·엣지 만료를 '없음' 으로 읽었다. 판정 하나(`fleetKeySources`)·못 읽은 출처면 409/503 · dryRun 으로 실제 삭제 수를 묻고 **보낸 키 중 지금도 유령만** 지운다.
    **삭제 버튼의 확인창 숫자와 실제 삭제가 같은 함수에서 나오는지부터 볼 것.** 정직 기록: 비활성 OME·수집 서버·vCenter 가 하나라도 있으면 정리가 계속 막힌다(손실 방지 우선 — 완화는 사용자 결정).
  · ⚠⚠ **못 읽은 VM 사용률은 0 이 아니다 — 수집기 원천**(J-B1): SOAP `pct()` 가 quickStats 없음·끊긴 호스트·분모 0 을 0% 로 내 유휴 VM·축소 후보에 섞였다. VM 전용 `vmUsagePctOrNull`
    (connectionState·호스트 연결·원값 결측·분모 ≤0 → null · 보고된 0 은 값). 소비처 77곳은 이미 null 안전(REST 폴백 덕) · sampler 메모리 계열에서 끊긴 호스트 VM 이 빠진다.
  · ⚠⚠ **v2.782 의 F-B2 수정이 NTP 보정 뒤 최대 10분 유실을 넓혔다**(L-B2 — 반증이 제안 수정의 무효도 밝힘): 시작점을 '지난 읽기의 **포탈** 시각(readAt — 커서 파일에 저장)' 이하로.
    대가 = 앞선 vCenter 의 앞선 폭 재읽기(중복은 키로 걸러짐 · 포탈 시계가 늦으면 전 vCenter). **'재읽기 비용' 과 '유실' 이 맞서면 유실을 막는다** — v2.782 리드가 반대로 고른 것을 되돌렸다.
    미래 행 경계 lastTs 는 진단·커버리지·가용성 경로에도(L-B1). 앞서지 않던 vCenter 시계가 뒤로 가는 경우는 못 막는다(CurrentTime 시차 측정 — 별건).
  · 인시던트 '발생' 은 발송 기록이 아니다(P-B1 — 쿨다운 재발송 24건이 24 '발생') · 보안 자세는 모르는 버전·빌드·수명 밖 라인을 '정상' 이 아니라 '미확인'(P-B2 — 데모 호스트는 build 가 없어 90대 미확인: 지어내지 않았다) ·
    이상 탐지 '평가 못 함'(P-I1) · 용량 리포트 무거운 작업 단독·정규화 캐시 키(P-I2).
  · **drain 만 기다리는 내보내기는 클라이언트가 끊으면 영원히 멈춘다**(O 범위 밖 발견 — GPU 시계열 내보내기 잠금이 재기동 전까지 409) · drain/close 둘 다 once 로 걸면 리스너가 쌓인다(O-B4) →
    공용 `util/waitDrain.js`(먼저 온 쪽으로 끝내고 둘 다 뗀다 · false 면 호출자가 빠져나가 finally 의 잠금 해제가 돈다) · 소스 스윕이 `.once('drain'` 0 을 고정.
  · 토큰 점검 엣지 인출 예산은 실제 인출 시한(PULL_TIMEOUT_MS · 상한 60초)으로(O-I2) · VM DNS CSV 'DNS 없음'(N-I1) · 분포 패널 빈 상태(J-I1).
  · 확정됐지만 고치지 않은 것(다음 점검 첫 후보): ~~N-B1 2.695 미만 엣지가 섞이면 공인 DNS 가 'VM' 으로(검증된 최소안: PUBLIC_DNS 를 VM 소유보다 먼저 + 미수집 VM 은 대표 IP 만) ·
    N-B2 IPv6 DNS 서버가 정책 법인에서 늘 비승인(검증된 안: policyVerdict 'unsupported') · N-B3 매트릭스 '다른 법인' 색을 웹이 다시 판정(서버가 칸별 값을 내려 줄 것) · N-B4 IPv4 사상 루프백~~(✅ v2.785 GN — N-B1~B4) ·
    ~~O-B1 토큰 점검 프로브 결과가 낡음·지문 대조 없이 '정상' 유지~~(✅ v2.785 GE) · O-B2 버퍼링 프록시 보정이 1초 조건으로 빠른 엣지에서 꺼짐(프록시 존재 미확인) ·
    ~~P-B4 /insights/finops?vcenterId 전 함대 전력~~(✅ v2.785 GV) · P-B1 의 '채널 없음 → 발생 0'(alerts.js 발생 링 필요) · ~~PORTALCHECK_BUDGET_MS 상한 없음~~(✅ v2.785 — 150초) · O-I1 업로드 본문 3배 메모리 ·
    L-I1 publicSettings 의 rules(전 함대 공통 — 사용자 판단) · 그 밖에 v2.781/v2.782 남긴 것 중 J-B2·J-B4·H-B1·H-B4·I-B1·I-B3·I-B4·A-B2·A-B3·C-B3·C-B4·D-B2·E-B3·E-B4·J-B3(결정 필요) 그대로.
  · CI 에서 드러난 것(PR 첫 실행 적색): ① 캡처 모니터·게스트 스캔 새 id 가 `${접두}_${Date.now()}` 뿐이라 같은 밀리초 생성이 겹쳐 '수정' 으로 처리 — 빠른 러너에서 audit2600e 가 깨졌다(시각 + 임의 6자리 · audit2783f) ·
    ② ubuntu-latest 가 26.04 로 바뀌어 Python 3.9 설치 불가 → pyportal 작업 러너를 ubuntu-24.04 로 고정(3.9 는 빼지 않는다) · ③ audit2740g 시간 비율 단언은 로컬 2회 통과 — CI 부하 의존 추정.
  · 정직 기록: 실장비 미확인(가짜 SOAP·가짜 Date·루프백) · '거짓 정체' 임계 약 7,500건은 계산값.

- **v2.785 — 남은 확정 결함 우선 수정(사용자 요청 "버그, 개선점 업데이트" · 선택 '남은 확정 결함 우선 수정' + '전체 검증')** · 기준 `0dfa72a`(v2.784.0 — 다른 세션의 백업 표시 기능 포함).
  새 분석 축은 R(v2.784 회귀) 하나 — 나머지는 v2.781~v2.783 에서 반증까지 끝난 미수정 목록을 HEAD 에서 재확인한 뒤 고쳤다(수정 그룹 GH·GV·GI·GN·GE·GR + 리드 R-B1).
  회귀 `server/test/audit2785{a,b,c,d,e,f}` · `audit2727b` ④-2 · 웹 `tools/audit2785{a,c,e,f}`·`audit2785d` · 변이: 그룹마다 기준판 복원 + 부분 변이(GN 5 · GI 3 · GE 7 · GR 3 · GH 2 · R-B1 1 — 전부 검출).
  · ⚠⚠ **사용자 데이터 파일을 새로 만들면 '설정 변경 자동 백업' 지문 제외 목록(`CHANGE_WATCH_EXCLUDE`)과 archScan 분류에 같이 넣는다**(R-B1 — v2.784 `backup-marks.json` 이 빠져 표시를 누를 때마다
    change 백업이 생겨 자동 보관 슬롯 10 의 실제 설정 백업을 밀어냈다 · v2.727 B-07 board.json 과 같은 결함의 재발).
  · **못 읽은 표시 파일은 0 이 아니다**(R-B2 — 손상 시 '상 0·중 0·하 0·백업 필요 0' · 재시작 뒤엔 preserveCorrupt 가 원본을 옮겨 조용히 0). null → '—' · CSV '모름' · 재시작 뒤 `.corrupt.*` 가 있으면
    안내(snapEvents 패턴 · 쓰기는 열림 — 사용자 결정 대기). 저장 직후 재조회는 저장 시점 조건이 지금 조건과 같을 때만(R-B3).
  · VM DNS: 공인 표를 VM 소유보다 먼저 · 미수집 VM 은 대표 IP 만 소유(N-B1) · IPv6 서버 'unsupported'(N-B2) · 매트릭스 '다른 법인' 은 서버 판정 하나(N-B3) · 루프백 값 판정·no-ipv6 건너뜀(N-B4) · 로컬 스텁 따로(N-I2).
  · 게스트 파티션: VM 상세 수집 시각 = 파티션 값의 시각(H-B1) · ISO 추정에서 C: 제외(H-B4 — 가득 찬 C: 경보 누락) · partUsedAt 키별 인덱스 탐색(H-I2 — 약 100 → 13ms).
  · SAN: 상태 모름 포트 따로(I-B1) · 30일 유휴는 3시간 칸을 지역 하루로(I-B3 — 768포트 요청 +0.15~0.24초, 루프 블로킹 동일) · 차트 칸 폭은 응답 bucketMs(I-B4).
  · 엣지·통신: SSH 접속 직후 끊김·배너 뒤 끊김 → reset(E-B3) · 409 TypeError(A-B2) · 이미 새 판인 수집 서버의 실패 표시(A-B3 — ⚠ `null >= 0` 은 true: cmpVersion null 을 먼저 거른다) ·
    토큰 프로브 지문·URL 대조 + 30분 낡음(O-B1) · 점검 예산 상한 150초.
  · VM 이력 거짓 '수집 지연'(D-B2 — mock 은 null 유지) · 백업 세부 조회 실패 시 선택 상자 유지·403 권한 안내(C-B4) · FinOps vCenter 필터(P-B4) · OS 미상 한 줄(J-I2) · CSV 버튼 설명(C-I1).
  · 결정 필요(사용자): 토큰 점검의 **낡은 결함** 프로브는 빨간색 유지(엣지 보고는 낡으면 확인 불가로 내린다 — 두 축이 다르다) · 백업 표시 손상 뒤 **재시작 후 쓰기 허용**(지금) vs 503 유지 ·
    유령 키 정리의 비활성 출처 차단 완화(v2.783) · SUSPENDED 분류(J-B3).
  · 아직 남은 것: J-B2·J-B4(VM 상세 창 seed '없음'·성능 갱신 겹침) · C-B3(실행 중 작업 반복) · E-B4(원격 접속 error 매핑) · O-B2(버퍼링 프록시 보정 — 프록시 존재 미확인) · O-I1 · L-I1 ·
    R-B4(표시를 VM id 로만 붙임·지운 VM 표시 정리 없음) · D-B2 의 등록부 밖 vCenter 는 판정 안 했는데 '지연 없음' · 데모 토큰 프로브 시드는 기동 10분 뒤 낡음(엣지 보고와 같은 동작).
  · 정직 기록: 실장비 미확인 · R-B3 은 브라우저 재현 없이 소스 계약·키 함수로 고정.

## Bareos v2.822 · v2.822.3 검토 확정분(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.823)

> 디렉터리 CLAUDE.md 크기 상한(15KB)으로 옮겼다. 문구는 원문 그대로 — 되돌리지 말 것.

- **v2.822 검토 확정분(되돌리지 말 것)**: ① `list jobs job=X limit=N` 은 **오름차순 + LIMIT = 가장 오래된 N건**(sql_list.cc) — limit 를 넘기지 않고 받아 최신 순으로 자른다(W1).
  ② `disable job=` 은 Director **메모리 값**이라 reload·재시작이면 conf 값(활성)으로 돌아간다(ua_cmds.cc 경고문) — 원장 `retired`(지운 잡 이름)와 enabled:false 대상을
  대조 틱이 `.jobs` 의 enabled 로 보고 다시 끈다. 문구는 '비활성으로 남는다' 고 단정하지 않는다(I3). ③ 등록은 원장 손상·상한을 **Director 에 닿기 전에** 보고, VM 마다
  처리 중 표시(`busy` 409) · 원장 기록이 실패하면 만든 잡을 끄고 이름을 밝힌다 · 파일에 못 쓴 대상은 메모리에도 넣지 않는다(C3). ④ 핸드셰이크 중 소켓 끊김은
  'closed'(TLS 경보 `ERR_SSL_*` 만 'tls' = 인증 정지 대상, C7). ⑤ 덮어쓰기 복원은 지금 인벤토리의 이름·데이터센터·폴더가 등록 때와 같고 같은 폴더에 동명 VM 이
  없을 때만(S3 — 잡은 등록 때 값을 가리킨다). 목록은 `drift` 로 알린다. ⑥ 로드 오류는 원문(JSON.parse 조각)이 아니라 `summarizeRegistryError` 요약(S2) ·
  차단 문구에 호스트 이름 없음(S4). ⑦ 설정 백업 지문에서 pending·restores·missingInDirector 를 뺀다(I6). ⑧ 데모 대상과 실제 Director 를 섞지 않는다 — 실행·변경 409,
  데모 대상 삭제는 원장만(I8). ⑨ 취소는 Director 가 모르는 pending 을 추적만 내린다 · 복원이 진행 중이면 삭제 409(P4·P5). ⑩ Director 를 거치는 화면 GET 은 재시도 0(W2).
  남긴 것(낮음): 카탈로그 memo 세대(P9) · 옛 원장 복원 뒤 Director 고아 잡 탐지(I7). (응답 프레임 개수 상한 P8 은 v2.822.3 에 고쳤다.)
- **v2.822.3 2차 검토(5축 + 반증 2인) 확정분**: ① 공용 `proxy/sshExec.js` 의 SFTP 읽기·쓰기·올리기는 끝나면 `sftp.end()`(I2-1 — 채널이 쌓여 MaxSessions 를
  넘으면 exec 가 거부됐다 · `bareosSftpChannels28223`). ② 자동 설정의 원격 읽기·쓰기·삭제는 **부모 디렉터리 정규 경로 검사**(`canonDir` — readlink -f)를
  같은 셸 명령 안에서(S2-1 — bareos-dir.d 는 패키지가 bareos 소유로 둔다; 남는 창은 bareos 계정을 쥔 경우뿐). FD INI 는 `/etc/bareos/**.ini` 만(S2-2 — 매핑 저장은 그대로).
  ③ 가림은 생성 콘솔 비밀번호만 — 출력에 SSH 비밀번호가 있으면 출력 전체를 싣지 않는다(S2-5 부분 가림 오라클). 감사에는 원격 출력을 싣지 않는다(`setupAuditReason`, I2-10).
  ④ reload 를 보냈으면 되돌린 뒤 다시 reload(C2-4) · 새 콘솔 접속 뒤 저장 실패도 되돌린다(C2-5) · 되돌린 뒤 인증 정지 기록을 지운다(P2-12).
  ⑤ FD INI 값의 `%` 는 `%%`(플러그인이 ConfigParser 보간으로 읽는다 — C2-1). ⑥ reload 뒤 `requestReconcile()`(C2-3) · 시한에 잘린 대조는 다음 틱(P2-5) ·
  빈 `.jobs` 로 retired·missing 을 바꾸지 않는다(I2-5). ⑦ 실패 메일은 `finishedRuns` + 판정한 jobid(seen)로 — 포탈 실행이 진행 중이면 커서를 그 앞에서 멈춘다(C2-2).
  ⑧ 취소·활성 전환도 `oneAtATime`(C2-14) · 데모 Director 일 때 자동 설정 409(I2-6) · 명령별 응답 상한은 요청값(최대 64MB — C2-8, 단 **프레임 하나는 4MB** —
  Director 가 큰 JSON 을 나눠 보내는지는 미확인) · 쌓인 프레임 누적 카운터·개수 상한(P8) · 화면 설정 저장은 **달라진 Director 칸만**(`directorPatch` — W2-1).
  **구조상 남는 위험(S2-3)**: 포탈 콘솔은 잡을 만들려고 `configure` 가 필요한데 Bareos 는 그 하위 명령·리소스 단위 ACL 이 없다 — 포탈 콘솔 자격 = Director 관리자 +
  전 FD root 등급이다(ACL 을 좁혀도 우회). 비밀번호를 그 등급으로 지킨다(체크리스트에 적었다).
  남긴 것(낮음 — 반증 판정표 adv2_server.md·adv2_web.md): DNS 핀·IPv6 리터럴(S2-4) · 콘솔 이름 바꾼 재실행의 옛 콘솔(S2-6) · INI 소유자(S2-8) · 시한 끊김 tmp(S2-9) ·
  두 포탈의 같은 콘솔(I2-4) · 엣지 메일(I2-7) · 자동 설정 진행 상태 노출·탭 이동 뒤 표시(P2-1·W2-4 — 데이터 손실은 ⑧ 로 막았다) · BUDGET 강제(P2-7) · 일괄 등록 180초(P2-11) ·
  목록 memo(P7) · 카탈로그 memo 세대(P9) · 고아 잡(I7) · Migration 새 잡의 일시 lastRun(C2-7).
  ⚠ 정정(v2.823): 카탈로그 memo 세대(P9)는 v2.823 에 해소했다(memo 키에 Director id + `settingsRev` — 설정을 저장하면 새로 읽는다). 고아 잡(I7)은 v2.823 검토 C3 에서
  '가리키는 Director 가 설정에 없는 대상은 원장에서만 취소·삭제' 경로로 일부 해소(Director 쪽 고아 잡 탐지는 여전히 없다).

## Bareos v2.851 완전 설치 2단계 '번들 패키지 판 충돌' — 러너 · 원인 판정 · 사전 점검(2026-11-02)

사용자 화면(완전 설치 2단계 실패 '패키지 의존성·충돌' · 근거 `Problem: cannot install both openssl-libs-1:3.5.8-2.el9_8.x86_64 from portal-bareos-local and openssl-libs-1:3.0.7-28.el9_4.x86_64 from @System` ·
`package openssl-devel-1:3.0.7-28.el9_4.x86_64 from @System requires openssl-libs(x86-64) = 1:3.0.7-28.el9_4` · `cannot install the best candidate for the job`) · 요청 '버그부터 처리'.
회귀 `bareosInstallPkgPin2851`(4) · 러너 `bareosInstallRunner2844` ②-b(실제 bash · 가짜 rpmdb) · 변이 8/8(첫 7/8 — newerBasePkgs 의 `>` 를 `>=` 로 바꿔도 픽스처에 같은 판 패키지가 없어 살아남음 → el9_4 tar 추가).

- 원인(번들 RPM 메타데이터를 직접 풀어 확인 — Python 으로 RPM 헤더의 Requires 를 읽었다): 번들(25.20261101.13 · 209개)은 rockylinux:9 컨테이너의 최신 저장소(9.8)에서 `--alldeps` 로 받아
  시스템 패키지가 el9_8 판이다(openssl-libs 3.5.8 · glibc 2.34-283 · systemd 252-67 · python3 3.9.25 …). **Bareos · httpd · php · postgresql 패키지는 새 OpenSSL 심벌을 요구하지 않는다**(새 심벌 요구는
  번들 안 시스템 패키지끼리 — openssl · python3-libs · rpm-libs · systemd · libcurl). 서버(9.4 · openssl 3.0.7)에서 올리려 한 까닭은 설치 목록(`INSTALL_PKGS`)의 **이미 설치된 이름**
  (`openssl` · `tar` · `policycoreutils-python-utils` — 출력의 'is already installed' 세 줄이 그것): dnf(best=True 기본)는 'install <설치된 이름>' 을 그 이름의 최선 후보(번들 3.5.8)로 올리는 일로 본다.
  openssl 3.5.8 → openssl-libs 3.5.8 필요 → 서버의 openssl-devel 3.0.7(번들에 없음)이 `openssl-libs = 3.0.7` 을 요구 → 거래 전체 실패. 러너의 되돌리기는 정상이었다.
- 수정: ① 러너 step2 — 설치 목록 중 `rpm -q --quiet` 로 이미 설치된 이름은 넘기지 않는다(로그 '이미 설치돼 건너뜀(서버 판 유지)' · 전부 설치돼 있으면 dnf 없이 진행). 서버 시스템 패키지는 서버 판 그대로 ·
  의존성이 요구하면 그때는 dnf 가 올린다. ② `causes.js base-pkg-pinned`(dnf-conflict 보다 앞) — 충돌 패키지 · 고정 패키지(+요구) · 올리려 한 설치 목록 이름을 **출력에서 읽어** 적는다('already installed' 줄이 잘려 없으면
  단정하지 않는다) · 조치 = 2단계부터 그대로 다시(v2.851 러너) · (b) 고정 패키지 확인 · 필요 없으면 제거 · 서버 OS 업데이트. 규칙이 객체를 돌려주면 `classifyFailure` 가 그 why · fixes 를 쓴다.
  ③ 사전 점검 `osrel` — 번들 패키지 판 태그 최대(el9_N)와 서버 VERSION_ID 마이너 비교 · 새로우면 warn(주요 이름 · 설치된 -devel 고정 추정 `@@devel`) · 막지 않는다 · 비교 못 하면 unknown. 데모 번들에 판 태그를 넣었다.
  ④ `build-bundle.sh` 주석의 '대상에 이미 있는 판이 요구를 채우면 dnf 는 그것을 쓴다' 는 **의존성에만** 맞다 — 설치 목록 이름에는 틀렸다고 정정.
- 사용자 서버의 당장 조치(포탈 v2.851 로 올린 뒤): '2단계부터 그대로 다시'(러너를 새로 올린다). 그래도 같은 사유면 의존성이 새 판을 요구하는 것 — `dnf remove openssl-devel`(쓰는 것이 없을 때) 또는 서버 OS 업데이트.
- **반증 3인(진단 · 코드 · 회귀 — Opus) 결과**: 진단 유지(holds — libdnf `_get_best_selectors` 는 설치본을 보고한 뒤에도 가용본과 한 셀렉터로 묶고, `DNF_FORCE_BEST` → libsolv `solver_addbestrules` →
  'cannot install the best candidate for the job' = SOLVER_RULE_BEST 로 사용자 출력 마지막 줄과 같다 · 문구 정정: 올리려는 시도는 best 와 무관하고 best=True 는 실패로 만드는 역할) · 회귀 없음(holds) ·
  코드 partly → 고친 것: 고정 패키지에 다른 Problem 의 무관한 패키지가 들어가 `dnf remove` 명령에 실리던 것(요구가 충돌 이름을 가리키는 줄만) · 러너 로캘(LC_ALL=C) · 명령 이름 선행 '-' ·
  rpm 목록을 못 읽으면 '설치 안 됨' 으로 보던 것(rpm.before 비면 rpmdb 로 멈춤) · develPins 매핑(lib · -lib · 번들 포함 제외) · @@devel 잘림 표시 · why 의 '되돌렸습니다' 고정 문구 · 까닭 첫 이름만 ·
  osrel 수가 설치될 수로 읽히던 것 · 규칙 제목('시스템' 단정 → '번들 패키지 판') · 데모 주석. 추가 변이 9/9(누계 17/17). 픽스처 정정: 재설치 러너 테스트 3건의 가짜 rpmdb 가 bareos-director 하나뿐이라
  0단계 제거 뒤 목록이 비었다 — 실제 서버는 비지 않으므로 glibc 를 더했다(빈 목록 = rpmdb 못 읽음이 새 규칙).
- 남긴 것: 번들을 서버와 같은 판에서 만드는 옵션(BASE_RELEASE · vault 저장소)은 두지 않았다(요구하는 사용자가 없고 Bareos 자체는 9.4 의 OpenSSL 로 충분) · dnf4 의 'install <설치된 이름>' 동작은 로그 모양 + 문서로 판단했고
  best=False 환경은 보지 않았다 · 사전 점검의 -devel 고정은 이름 규칙(이름 · 이름-libs)에 의한 추정이다.

## Bareos v2.852.1 WebUI 계정 만들기 실패 'Failed to connect to Director' — 시험 bconsole 의 TLS 끔(2026-11-02)

사용자 화면(법인별 Bareos › OC2 › WebUI 계정 › 계정 추가 · '실패: 법인 엣지 대행 — 새 계정으로 Director 에 붙지 못했습니다: Connecting to Director localhost:9101 · Failed to connect to Director. Giving up.') ·
사용자가 보낸 Director 로그: `bareos-dir JobId 0: Fatal error: Tls handshake failed.` · `ERROR in dird/authenticate_console.cc:353 Unable to authenticate console "noainred" at client:127.0.0.1:9101.`

- 원인(로그로 확인): 계정 Console 리소스는 `TLS Enable = No`(WebUI 가 TLS-PSK 를 못 쓴다)인데, 만든 뒤 시험용 임시 bconsole.conf 는 TLS 끔을 **Console 칸에만** 적었다 —
  bconsole 이 Director 칸의 기본값(TLS 켬)으로 TLS-PSK 를 시도했고 Director 는 TLS 를 끈 계정과 핸드셰이크하지 못했다. 시험이 실패하면 계정을 되돌리므로 계정이 남지 않았다(계정 파일 자체는 맞았다).
  v2.845 부터의 결함 — 시험의 가짜 SSH 가 bconsole 을 흉내만 내 드러나지 않았다(실환경 미확인으로 적어 둔 영역).
- 수정: `manage/apply.js verifyConsoleLogin` 임시 conf 의 Director 칸에도 `TLS Enable = No` · 회귀 `bareosManage2845`(두 칸 대조 · 변이 1/1).
- ⚠ 법인 엣지 대행 Director 는 이 코드를 **엣지 포탈**이 돌린다 — 중앙과 그 법인 엣지가 둘 다 v2.852.1 이어야 한다(자동 업그레이드).
- 남긴 것: 평문 콘솔(WebUI 계정)로 bconsole 이 붙는 것은 이 수정으로 같은 조건이 됐지만 Director 가 평문을 받는지는 사용자 서버에서 다시 시험해 봐야 안다(추정 — 패키지 admin.conf.example 이 같은 설정).

## Bareos v2.851.1 완전 설치 마무리 '사이트 매핑의 vcserver 주소가 올바르지 않습니다' — 매핑 주소를 vCenter 등록부에서(2026-11-02)

사용자 화면(OC2 완전 설치 6 마무리 · 'FD 에서 지문 읽기' 직후) · 고른 것: **바로 고치고 릴리스**. 회귀 `bareosVcHost2851_1`(5) · `bareosInstallJob2844` ⑧ · 변이 7/7.

- 원인(재현 — 코드 경로): 완전 설치 대상(`install/targets.js`)이 vCenter 주소를 수집 스냅샷 `store.get().vcenters[].host` 에서 읽었다. 스냅샷의 vCenter 항목은 수집기가 만든 것이라 host 칸이 **없다**
  (soapClient · restClient · store.js 병합 어디에도 없음 — 시험 ⑤가 고정) → vcHost 는 늘 '' → 7단계가 vcserver '' 로 매핑을 저장(매핑 정규화는 빈 vcserver 를 허용 — 덜 된 매핑으로 본다) →
  마무리의 `siteOf` 가 HOST_RE 로 거부. 재설치였다면 쓰던 매핑의 vcserver 까지 지웠다. 같은 출처를 쓴 설정 화면 매핑 미리 채우기(v2.823 W2·W17)도 늘 비어 있었다(사람이 손으로 넣어 드러나지 않았다).
- 수정: `bareos/vcHost.js`(등록부 vcenters.json 의 host — 'https://…' 형식 필수 — 에서 스킴 · 포트 · 경로를 뺀 호스트 이름 또는 IP · 못 알아보면 넣지 않음) · 대상 표 · 설정 화면 미리 채우기가 등록부 주소 ·
  7단계 vcserver = 지금 매핑 값(사람이 넣은 값) > 작업 값 > 등록부 · 셋 다 없으면 **매핑을 저장하지 않고 멈춘다** · 마무리의 빈 vcserver 는 '매핑 표에서 넣고 저장' 으로 안내.
- 사용자 쪽 당장 조치(업그레이드 전에도 된다): 설정 › Bareos › 기본 설정 → OC2 Director 편집 → 매핑 표 OC2 행의 vcserver 에 vCenter 호스트 이름 또는 IP(https:// 없이) → 저장 → 마무리에서 다시.
  ⚠ INI 경로는 7단계가 vcserver 가 빈 채로 정해 `/etc/bareos/vmware/<vCenter id>.ini` 다(동작에는 문제없다 — FD INI 를 그 경로에 쓰고 잡도 그 경로를 쓴다).
- 남긴 것: 등록부에 없는 vCenter(스냅샷에만 있음)는 스냅샷 값(데모)만 쓴다 · IPv6 주소 vCenter 는 플러그인 값 규칙(':' 거부) 때문에 여전히 쓸 수 없다.

## Bareos v2.850 완전 설치 번들 — 받는 주소 지정 · 서버 디렉터리에 받아 둔 번들 사용 · 원장 id 충돌(2026-11-02)

사용자 요청 '번들을 받는 별도의 url 을 지정하는 기능, 서버의 특정 디렉터리에 받아두면 적용하는 기능 추가해줘'(앞서 사내 미러에서 번들 받기가 HTTP 503 · 번들 링크 안내 뒤).
방식 질문은 사용자가 닫고 요청을 다시 적었다 — 요청 두 가지를 그대로 구현. 회귀 `bareosBundleSource2850`(6 · 변이 10/10 — 처음 9/10: 개요 검증을 지워도 '다시 확인' 라우트의 같은 문구에 정규식이 맞았다 → 좁힘) · 웹 `bareosBundleSource2850`.

- 받는 주소: 화면 저장값(`bareos-bundle-source.json` — 비밀 없음 · 원자적 쓰기 · 손상이면 보존 + 기본값 + 화면 경고) > env > 업그레이드 패키지 주소에서 유도. 판정 `normBundleUrl` —
  http/https · 계정 정보(user:pass@) · ?# 금지(미러 인증은 저장하지 않는다) · `ssrfBlockReason`(링크로컬 · 루프백 거부 · 사내 RFC1918 허용) · 500자. 읽을 때도 같은 판정(손으로 고친 파일이 우회하지 않게).
- 서버 디렉터리: 절대 경로 · '..' · 루트 금지. **읽기만**(복사 · 삭제 없음) · 같은 서명 · 해시 검증 · 개요가 열 때 검증(받아 두면 적용) · 막 바뀐 본체는 15초 '확인 중' · 심링크 거부 ·
  권한 없음은 사유로(포탈 서비스 계정) · 받기는 서버 디렉터리에 같은 판이 검증돼 있으면 건너뜀 · 화면은 위치 열 · 서버 디렉터리 행에 지우기 없음 · 포탈이 받는 폴더 경로 안내.
- 남긴 것: 미러 인증(토큰 · 계정)은 지원하지 않는다 · 서버 디렉터리는 자동 감시(타이머)가 아니라 화면을 열거나 '다시 확인' 때 검증한다 · 받는 주소의 DNS 결과는 저장 때 보지 않는다(받을 때 연결 단계).
- ⚠ **백업 대상 원장 id 충돌**(같은 릴리스 — 릴리스 실행의 단위 테스트가 `bareosBugs2846a` E-1 에서 [200, 200, 49] 로 실패 · PR CI · 로컬 verify 는 통과한 간헐 실패):
  id 가 `bj_<밀리초><무작위 3바이트>` 라 같은 밀리초 일괄 등록에서 겹칠 수 있었다(450건이면 약 0.6%). 겹친 뒤 항목은 id 로 찾을 수 없다(`getJob` · `patchJob` · `deleteJob` ·
  결과 반영이 모두 앞 항목으로) — 다시 등록은 같은 id 의 둘째 잡 잠금에 실패해 한 건을 빼고 보냈다. 재현: 수정 전 코드에 무작위 값을 64가지로 줄이면 같은 단언이 실패.
  → `registry.js newJobId`(무작위 6바이트 + 원장에 없는 id 만 · 그래도 겹치면 뒤에 n) · `dedupeJobIds`(이미 겹친 원장은 **읽을 때** 뒤 항목에 결정적 id `<원래>d<n>` — 재시작해도 같다 ·
  이미 있는 id 를 피한다 · 읽기만으로 파일을 쓰지 않는다 — 다음 저장 때 기록 · 콘솔 경고 1줄). 회귀 `bareosJobId2850`(2 · 변이 5/5).
  새 id 를 받은 항목의 실패 메일 커서는 없던 것으로 시작한다(처음 보는 대상 규칙 — 포탈 시계 since 이후만 알림 · 지난 실패를 쏟지 않는다).
  남긴 것: 같은 '밀리초 + 짧은 무작위' id 모양을 쓰는 다른 원장이 있는지는 이번에 훑지 않았다.

## Bareos v2.849 백업 등록 실패 'Could not find config resource' — 포탈 리소스 안내 · 연결 진단 · 완전 설치 엣지 응답(2026-11-02)

사용자 화면(v2.848 안내대로 webui-admin Profile 에 configure 를 허용한 뒤 · 사유 ‘configure error: Could not find config resource "PortalVmwareDefaults" referenced on line 3: JobDefs = …’) ·
고른 것: **안내 + 리소스 점검**. 회귀 `bareosPortalRes2849`(4) · `bareosConfigurePerm2848` · `bareosRoutes` ③ 단계 수 갱신.

- 원인: 잡이 참조하는 포탈 리소스(공통 기본값 JobDefs ‘PortalVmwareDefaults’ · FileSet ‘PortalVmwareGeneric’ · 복원 잡 ‘PortalVmwareRestore’)는 자동 설정 2단계나
  사전 준비 블록이 만든다 — 직접 구성한 Director 에는 없다. 사용자 쪽 해결은 자동 설정 2단계(포탈 전용 콘솔도 함께 — webui-admin 에 넣은 configure 는 되돌려도 된다) 또는 블록을 넣고 reload.
- 같은 판정 모듈 `configurePerm.js` 에: `missingResourceOf`(앞 2,000자만 · 선형) → `addJobFailText` 가 포탈 리소스(JobDefs · FileSet)면 자동 설정 · 사전 준비 블록 · 공통 기본값 안내,
  매핑 값(Client · Storage · Pool · Schedule)이면 vCenter 매핑 안내 · `portalResources(session, expect)` = 목록 명령(.jobdefs · .filesets · .jobs — 읽기 전용)으로 있음 · 없음 · 모름(명령 실패 — 단정하지 않는다).
- 연결 진단 마지막 단계 '포탈 리소스(JobDefs · FileSet · 복원 잡)' — configure 와 같이 **점검 단계**(연결 성공 · 첫 실패 기록에 넣지 않는다 — `ADVISORY_STAGES`) ·
  부르는 쪽이 이름(expect — 공통 기본값)을 줄 때만(CLI 도구 · 옛 호출은 '시도 안 함') · 엣지 대행 연결 시험은 `probe` 작업 인자 expect(옛 엣지는 점검 없음 → null) · 회신 정제 `normPortalResources`.
- **완전 설치 대상의 엣지 응답**(같은 날 사용자 화면 '등록이 되어 있는데, 선택이 안되' — 모든 행 '불가 — 엣지 응답 없음(마지막 수신 55153분 전)'): 응답을 그 vCenter 인벤토리 수신 시각
  하나로 봤다 — 중앙이 직접 수집하는 vCenter 의 엣지는 인벤토리를 올리지 않아 오래전 시각이 남는다(추정 — 화면의 26/28 vCenter OK 와 38일 전 수신이 함께 보였다).
  → `central/agentContact.js`(중앙 인증 미들웨어가 모든 인증된 요청에서 기록 · 개별 토큰은 그 이름 · 공유 토큰은 아는 이름만 · 인메모리 2,000 상한) · `install/targets.js` 는 두 시각 중 최근 값.
  남긴 것: 재시작 직후에는 엣지가 다시 접속할 때까지 예전 값 · 인벤토리를 올린 적이 없는 vCenter(화면의 MI)는 엣지를 몰라 '엣지 노드 없음' 그대로(이름으로 추측하지 않는다) ·
  같은 '인벤토리 수신 시각' 판정을 쓰는 다른 화면이 있는지는 이번에 훑지 않았다.
  ⚠ 정정(내 회귀 — 전량 verify 로 드러남): 첫 구현은 미들웨어에서 판정용 '아는 엣지' 5초 캐시(`edgeNameKnown` 의 `_knownNames`)를 불러 **요청 처리 전에** 채웠다 —
  그 요청(인벤토리 push)으로 새로 아는 이름이 된 엣지가 5초 동안 /fleet 에서 미검증(`unverifiedAgent`)이었다(`audit2601c` CEN2601-02 실패). 미들웨어는 자기 캐시(`_contactKnownNames`)를 쓴다.
- 함께 알린 것(추정 — 실환경 미확인): 사용자의 webui-admin Profile 에는 Plugin Options ACL 줄이 없다 — 포탈 Profile 은 `*all*`. 복원의 pluginoptions 가 이 ACL 에 걸릴 수 있다.

## Bareos v2.848 백업 등록 실패 'configure: is an invalid command' — 잡 만들기 권한 안내 · 연결 진단(2026-11-02)

사용자 화면(백업 대상 추가 · 1대 등록 실패 · 사유 ‘configure: is an invalid command.’) · 고른 것: **안내 + 진단**. 회귀 `bareosConfigurePerm2848`(4) · 기존 `bareosRoutes` ③ 단계 수 갱신.

- 원인(추정 — 근거: Bareos 는 Command ACL 로 막힌 명령을 없는 명령과 같은 문구로 답한다 · v2.841 `.schedule` 에서 확인한 동작 · 데모 모델의 패키지 기본 Profile webui-admin · operator 는 `!configure`):
  포탈이 그 Director 에 접속하는 콘솔의 Profile 이 configure 를 막는다 — 조회 · 상태는 되고(Director '정상') 등록만 실패. 사용자 쪽 해결은 자동 설정 2단계(포탈 전용 콘솔 · Profile portal — configure 포함) 또는 그 Profile 에 configure 허용 + reload.
- 판정 하나 `bareos/configurePerm.js`: `CONFIGURE_DENIED_RE`(이어 붙은 오류 문구 안에서도) · `configurePermission(session)` = 인자 없는 `configure`(막힘 false · 사용법 응답 · 성공 true · 그 밖 null — 단정하지 않는다) ·
  `addJobFailText`(등록 실패 사유에 원인 · 조치 · 원문 끝에 — 중앙에서 바꾸므로 옛 엣지 회신에도) · `normConfigurePerm`(엣지 회신 정제 — 불리언만).
- 연결 진단 마지막 단계 '잡 만들기 권한(configure)' — **연결 성공(ok) 판정에 넣지 않는다**(연결 · 인증은 맞다 — 인증 정지 해제 그대로) · 막히면 그 줄만 실패 + 조치 · 모름은 '? 모름'.
  엣지 대행 연결 시험은 `probe` 가 같은 판정을 싣는다(`edgeResult` probe.configure — 옛 엣지는 null → 화면은 말하지 않음). 화면은 연결 성공 문구에 노랑 한 줄(`configurePermNote`).
- 실환경 미확인(추정): 인자 없는 `configure` 가 사용법 오류만 돌려주고 아무것도 만들지 않는다(ua_configure.cc — 인자 3개 미만이면 사용법) · 응답이 그 모양이 아니면 '모름'.

## Bareos v2.847 버그 점검 2회차 — 5축 + 반증 1인(Bareos 전체 · 확정 22 · 2026-11-02)

사용자 요청 '한번 더'(v2.846 점검을 한 번 더) · 고른 것: **지난번과 같게(Bareos 전체 · 5축 + 반증 1인) · 전체 검증**. 기준 6de4df12(v2.846.0)를 따로 펼친 작업 폴더에서 점검 · 재현.
특히 본 것: v2.846 수정이 만든 회귀(새 잠금 · rollback-failed · 목록 memoJson · runsEpoch · 묶음 전송 · 시간 예산 · 그룹 잠금). 보고 26건(S 2 · U 6 · D 7 · E 6 · C 5) →
반증(재현 스크립트 전부 재실행 · 실제 Chromium 포함) **확정 22 · 추정 1(D2-2) · 기각 1(E2-5 — 엣지가 실행하는 작업은 엣지 판의 코드를 따르는 것이 대행 설계의 성질) · 중복 2(E2-4 → S2-1 · U2-6 → C2-1)** ·
심각도 낮춤 7 · 올림 0 · 높음 0. 확정 22 + 추정 1 모두 고쳤다(메인 한 묶음). 회귀 `bareosBugs2847a`(6 — 다시 등록 · 등록) · `bareosBugs2847b`(4 — 완전 설치) · `bareosBugs2847c`(9 — 인증 정지 · 대행 · 원장 · 예산) ·
웹 `bareosBugs2847`(9) · **변이 22/22**(처음 20/22 — D2-1 라우트가 jobid 를 넘기는지 · E2-6 감사 집계를 시험이 보지 않았다 → 보강).

- **중간**: U2-1 **v2.846 회귀** — 완전 설치 실패 · 중단 카드의 '전부 되돌리기' 가 클릭 이벤트를 요청 본문에 펼쳐(`onClick={onRollback}` + `(extra) => ({ack, ...extra})`) 순환 JSON 으로 요청 0건(실제 Chromium 재현)
  → 아는 칸만(`sshFixed === true`) · E2-1 명령 도중 끊긴 등록(closed · timeout · aborted)을 '실패' 로 적어 다시 등록하면 `-r2` 가 생기고 첫 잡은 원장 밖에서 켜진 채 돌았다 ·
  재설치 뒤 다시 묶기에서는 그 행이 '빠진 대상' 에서 사라져 옛 jobid 기준이 영구히 남았다 → 판정 코어 하나(`ops.MID_COMMAND_CODES` — groupRunner 와 공유) · 결과 모름 뒤 `.jobs` 한 번:
  다시 등록은 원장 이름 그대로 만든 항목이 지금 있으면 묶고(실행 기록 새로 시작 경로 그대로) · 일반 등록은 원장에도 지운 이름에도 없는 후보를 **끄고 지운 이름에**(입양하지 않는다 — addOne 규칙) · 없으면 확정 실패 ·
  U2-3 정리 미리 보기의 409(진행 중)를 결과로 읽어 초록 '지울 기록 없음'(모름을 0 으로) → 던지고 · `prunePreviewText` 도 ok:false 면 bad.
- **낮음(모두 고침)**: S2-1 **v2.846 회귀** — E-2 가 TLSv1.2 신원에 `#tls1.2` 를 붙여 올리기 전 정지가 업그레이드만으로 풀려 한 번 다시 로그인(tlsMax 는 v2.845 에도 있었다 — 주석 전제가 틀림)
  → 기동 뒤 처음 정지를 볼 때 한 번 옛 모양 기록을 새 신원 해시로 옮긴다(`authGuard.rekeyAuthStop` — 같은 id · 같은 비밀번호만 · 신원 모양을 다시 바꾸지 않는다 — 반증 ⚠) ·
  S2-2 SSH 인증 실패로 멈춘 설치(failed · stopped)의 첫 전부 되돌리기가 같은 저장 계정으로 곧바로 root 로그인 → `sshFixed` 필요 · 화면 실패 카드에 '고쳤음' ·
  D2-1 **v2.846 회귀(D-8)** 카탈로그를 유지한 다시 묶기 뒤 옛 복원 지점의 덮어쓰기 위치 판정이 지금 값으로 열림 → 위치가 바뀌면 `placements`(그 jobid 까지의 옛 위치 · 최근 5) · `restore.placementAt` · 라우트가 jobid 를 넘긴다 ·
  D2-2(추정) 빈 `.jobs` 를 믿어 전부 '빠짐' → 409 '판정 불가'(포탈이 설정한 Director 에는 늘 잡이 있다 · '원장 대상이 하나도 안 보이면 판정 불가' 는 기능의 본래 경우라 넣지 않음 — 반증 ⚠) ·
  다시 등록은 원장 이름 그대로만(`exactSfx` — 있으면 '이미 있음' 으로 건너뜀 · 옛 엣지는 이 칸을 모른다) ·
  D2-3 **v2.846 회귀(D-1 — 메인 구현 잘못)** 다시 묶기가 실행 기록을 무조건 비움 → `catalogGeneration`: 원장에서 lastRun jobid 가 가장 큰 대상 하나의 `history`(이미 있는 작업 — 옛 엣지도 받는다)에 그 jobid 가 있으면 같은 세대(이어 감) ·
  없으면 새 세대 · 묻지 못하면 모름(새로 시작 — D-1 의 '새 실행 버림' 이 더 큰 손실) · 비워도 **진행 중 복원은 남긴다** · 화면 카드 · registry 머리말 · manage/CLAUDE.md 의 '이력 그대로' 문구 정정 ·
  D2-4 실패 메일 상태 키 상한 2,000 < 원장 상한 3,000(재시작마다 밀려난 대상 다시 알림) → `MAX_JOBS + 500` · D2-5 되돌리기 M4 가 directorId 없는 옛 대상을 셈하지 않음 → `jobDirectorId` 하나 ·
  D2-6 그룹 원장 손상이면 빈 목록 → 스토리지 삭제 · 편집 거부 · D2-7 deleteJob · patchJob 쓰기 실패 때 메모리 되돌림(삭제 라우트는 500 '원장에 남음') ·
  E2-2 엣지 워커가 대행 실행 중인 상태 변경 작업을 업그레이드 대기 목록에(`inflight.noteEdgeOpStart` — 비밀 없이) · E2-3 **v2.846 회귀(C-4)** abort 리스너가 secretArgs 를 신호 수명(최대 560초)까지 붙잡음 → 끝나면 뗀다 · 사본만 op 에 ·
  E2-6 다시 등록 요약 · 감사가 결과 모름까지 '실패' → 성공 · 실패 · 결과 모름 · 보내지 않음 ·
  C2-1(= U2-6) 설정 조회가 예산 밖(단건 최악 약 830초 > 화면 600초) → 예산은 라우트 진입부터 · `planFor({ waitMs })` 는 기다림만 끊는다(공유 조회 `_cfgInflight` 에 signal 을 넘기지 않음 — 반증 ⚠) ·
  남은 시간 < `MANAGE_MIN_RUN_MS`(90초)면 OTP 전에 503 '보내지 않음' · 일괄도 같은 규칙 · C2-2 재시작 뒤 약 39초 동안 진행 중 완전 설치가 잠금을 쥐지 않음 · 이어 읽기가 잠금을 못 잡으면 거짓 'failed(아무것도 바꾸지 않음)'
  → HTTP 를 열기 전에 선점(`reserveInstallResumeLocks` — kick 이 넘겨받는다 · 선점만 하면 kick 이 스스로 실패하는 것을 반증이 재현) · 못 잡으면 30초 뒤 다시 ·
  C2-3 목록 GET 주석의 '같은 세대는 계산하지 않고' 과장 정정(TTL 12초 · 10초 폴링 — 바꾸지 않음) · C2-4 실패 메일 틱 원장 복사 2번 → 1번 · 그룹 틱 jobDigests 를 틱마다 한 번 · 싼 조건 먼저 ·
  C2-5 스캔 화면 시한 200초 < 서버 최악 270초 → `relayLimits` 로(`scanWaitMs`) · 다시 등록 서버 예산 540초(새 묶음은 120초 이상 남을 때만) ·
  U2-2 쓰기 뒤 스캔에 세대 확인 없음(A 법인 값이 B 화면에) · U2-4 **v2.846 회귀(U-6)** 다시 시도 폼에서 계정 이름을 바꾸면 앞 결과의 생성 비밀번호가 새 이름으로 CSV 에 → 작업 · 이름 · Profile 잠금 + `sameBulkJob` ·
  U2-5 **v2.846 회귀(D-2 화면)** 사전 점검을 다시 해 정상이 돼도 '실행 중 작업 확인 불가' 동의가 시작 본문에 남음 → `planBody(plan, { pre, target })` 는 지금 점검이 확인 불가일 때만 싣는다.
- 정정(내가 틀린 것): ① **D2-3** — v2.846 1회차 반증이 '세대가 바뀐 경우에만 비우기' 를 권고했는데 내가 무조건 비우게 구현했다(v2.846 절에 정정 표시). ② **U2-1** — v2.846 묶음 B 의 diff 를 내가 검토하고 합쳤는데
  `onClick={onRollback}` 과 새 `(extra) => ...` 의 만남을 보지 못했다(웹 시험이 렌더하지 않았다 — 이번 시험은 소스 스윕 + 변이). ③ v2.846 1회차 토큰을 약 1M 으로 말했는데 실제 약 4.8M 이었다(대화에서 정정).
  ④ 이번 E2-1 첫 구현은 결과 모름 뒤 `.jobs` 다시 읽기에 상한이 없어, 엣지가 그 조회를 늦게 가져가면 등록 응답이 인출 시한(120초)만큼 더 늦었다 — 전량 verify 에서 기존 `bareosBugs2825_1` G3 이 120초 시한에 걸려 드러났다
  → 상한 `SETTLE_WAIT_MS`(60초 · 넘으면 결과 모름 그대로) · G3 은 새 동작(두 번째 조회)에 맞춤. 같은 verify 에서 `push(...)` 스윕 위반 1건(내가 쓴 줄)도 고쳤다.
- 반증 권고와 다르게 고친 것(근거): D2-3 은 새 엣지 작업(`list jobid=`) 대신 이미 있는 `history` 로 판정(엣지 계약 · 정제 화이트리스트를 바꾸지 않는다 · `list jobs job=` 은 실측된 명령) ·
  E2-1 은 새 회신 칸(attempted) 대신 중앙이 `.jobs` 를 한 번 읽는다(같은 이유) · C2-3 은 TTL 을 올리지 않고 문구만(열쇠 밖 값이 더 늦어진다).
- 남긴 것: 옛 엣지(v2.846 이하)는 `exactSfx` 를 모른다(다시 등록이 예전처럼 접미사로 넘어갈 수 있다 — 엣지 자동 업그레이드 뒤 사라짐) · TLSv1.2 Director 는 **v2.846 적용 때 이미 1회 재시도했을 수 있다**(추정 — 이관은 v2.846 을 건너뛴 법인용) ·
  사람이 tlsMax 를 바꾼 직후 다음 주기 전에 포탈이 재시작하면 이관이 그 정지를 남긴다(다시 시도하지 않는 쪽) · C2-1 ③ 중앙 직접 일괄의 되돌리기 새 세션은 예산 밖(SESSION_MS 420초 · 보통 수십 초) ·
  일반 등록의 명령 도중 끊김 뒤 `.jobs` 도 못 읽으면 결과 모름 그대로(다시 등록 전에 목록 확인 안내) · C2-4 실패 메일 수집 자체의 원장 복사 1번(3,000 대상 약 100ms — 분 1회).

## Bareos v2.846 버그 점검 — 5축 + 반증 1인(Bareos 전체 · 확정 35 · 2026-11-02)

사용자 요청 'Bardo’s 기능 버그 개선'(Bareos 로 이해 — 질문으로 확인) · 고른 것: **Bareos 전체 · 5축 + 반증 1인 · 전체 검증**. 기준 0672dd48(v2.845.0).
축: S 보안 · 범위 · 비밀 / D 데이터 손실 · 원장 · 복원 / C 동시성 · 폴러 · 잠금 / E 중앙 ↔ 엣지 계약 / U 화면 판정. 보고 38건 → 반증(기준 커밋을 따로 펼친 작업 폴더에서 재현 16개 재실행)
**확정 35 · 추정 1(D-10) · 기각 1(S-3 — 비밀 정책 잠김 상태에서만 · 고친 뒤 새 코드로 다시 하게 돼 손실 없음) · 중복 1(U-14 → C-5)** · 심각도 낮춤 8 · 올림 0.
수정은 파일이 겹치지 않게 세 묶음: A(메인 — manage · 원장 · 실패 메일 · 법인별/계정 화면) · B(완전 설치 — 하위 에이전트) · C(나머지 — 하위 에이전트) — 메인이 diff 검토 뒤 합침.
회귀 `bareosBugs2846a`(5 · 변이 12/12) · `bareosInstallBugs2846`(18 · 변이 21/21 · 러너는 실제 bash) · `bareosBugs2846c`(11 · 변이 13/13) · 웹 `bareosCorp2846` · `bareosInstall2846` · `bareosBugs2846c` · `fetchJsonArgs2846`.

- **높음 D-1**: 재설치(카탈로그 DB 삭제가 기본) 뒤 '다시 등록' 이 원장의 jobid 기준 칸을 그대로 둬 새 카탈로그의 작은 jobid 실행이 원장 · 실패 메일에서 버려졌다(재현 — 실패 메일 0건) ·
  옛 복원 jobid 와 같은 새 jobid 의 로그가 복원 로그로 열렸다 → 다시 묶기는 실행 기록을 새로 시작(`beforeRebind` 요약 · `runsEpoch`) · notify 는 세대가 바뀌면 커서를 지운다.
  ⚠ **v2.847 정정(D2-3 — 메인의 구현 잘못)**: 반증 권고는 '세대가 바뀐 경우에만 비우기' 였는데 메인이 **무조건** 비우게 구현했다(카탈로그가 남은 다시 묶기에서 이미 알린 실패를 다시 메일로 · 진행 중 복원 추적을 지움) — v2.847 에서 세대 판정으로 고쳤다.
- **중간**: C-1 '전부 되돌리기' 의 잠금 실패 · 예외가 설치 실패로 기록돼 '그대로 다시' 가 0단계(초기화)부터 돌 수 있었다 → `rollback-failed` · 다시 하기 거부 · 재시작 뒤 상태만 읽기 ·
  D-2 재설치 0단계가 bconsole 을 못 읽으면 실행 중 작업 0 으로 보고 Director 정지 · dropdb 까지 진행(재현) → 같은 판정(unknown 이면 멈춤) + 그 회차 화면 동의(`RUNNING_UNKNOWN_OK`) ·
  D-3 보관 정리 상한(200 · 오름차순)이 체인 중간을 잘라 기준 Full 만 지웠다 → 새 쪽 200건 · delete 내림차순 · E-1 다시 등록 3,000건을 한 번에 → 엣지 회신 정제 500건에서 잘려 거짓 실패 → 200건 묶음 · 결과 모름 ·
  U-1 법인별 Bareos · 계정 통합 화면 5곳이 `fetchJson` 옵션을 쿼리 자리에 넣어 시한 20초 · 재시도 2회(인증 실패면 한 번에 Director 로그인 3번) · refresh 무효 →
  고침 + 웹 전체 스윕 시험 · U-2 못 읽은 목록을 '0개' 로 · U-3 같은 파일시스템 2번 더하기(기본 설치는 늘 2배) · U-4 쓰기 도중 법인을 바꾸면 A 의 설정 · 비밀번호가 B 화면에 · U-7 409 를 성공으로 보임.
- **낮음(모두 고침)**: S-1 완전 설치 마무리(FD INI · 지문)가 M5 주소 대조 · 가장 새 작업 · 잠금 없이 실행 · S-2 그 감사에 원격 출력 · S-4 엣지 성공 회신 경로 모양 · S-5 autoSetup 검사 출력 `Password =` ·
  C-2 되돌리기 폴링이 SSH 인증 실패에도 8초마다 다시 로그인(최대 4시간) · C-3 완전 설치가 Director id 잠금을 쥐지 않음(문서와 다름) · C-4 일괄이 화면 시한을 넘으면 생성 비밀번호를 잃음 → 서버 예산 + 결과 모름 법인에 비밀번호 ·
  C-5 10초 폴링 목록 GET 에 memoJson 없음(3,000 대상 원장 깊은 복사 100ms+) → 열쇠(범위 · 쓰기 범위 · 역할 · 관리자 판본 · 세대 · 폴러 · 인증 정지) · finishedRuns 뺌 · 폴러는 jobDigests ·
  D-4 재설치에도 M4 · D-5 스토리지 삭제 전제(그룹 스토리지 · 경로 없음 · 설정 못 읽음) · D-6 지운 이름 상한을 Director 마다 · D-7 원장을 못 읽으면 매핑 저장 · Director 삭제 · 되돌리기 503 ·
  D-8 다시 묶을 때 위치 칸 · D-9 그룹 삭제 · 빼기가 '스케줄 없는 잡' 을 밝힘 · E-2 connSig 에 tlsMax · timeoutMs(신원은 TLSv1.2 만) · E-3 setup.manage 결과 모름 문구 · E-4 고아 잡 orphanCleanup ·
  U-5 공통 기본값은 고친 칸만 · U-6 다시 시도가 첫 결과 비밀번호를 지움 · U-8 권한 없음을 '0' 으로 · U-9 그룹 트리가 모르는 법인을 '성공' 으로 · U-10 미리 보기 전부 실패를 '0건' 으로 · U-11 '조회 전' 판정 두 벌 · U-12 볼륨 크기 null 을 0 으로 · U-13 모르는 법인의 '실패 N' 빨강.
- 정정(내가 틀린 것): U-1 · U-4 · E-1 · E-4 · D-1 · D-5 · D-8 은 v2.845 에서 **내가 쓴 코드**다 — v2.845 보고의 '시험 통과 · 화면 확인' 은 응답이 빠른 데모라 시한 · 재시도 · 늦은 응답을 보지 못했다.
  E-4 는 manage/CLAUDE.md 에 '일반 등록과 같은 규칙' 이라고 적고 끄기만 했다(문서-코드 불일치). 묶음 B 가 C-3 을 고치며 install/CLAUDE.md L3 문구도 사실대로 고쳤다.
- 남긴 것(근거와 함께): D-10(추정) 복원과 같은 VM 백업의 겹침을 라우트가 서로 보지 않음 — 플러그인이 막는지 미확인 · 복원 체인이 등록 시각(since) 앞 같은 이름 Full 을 기준으로 쓰는 경우 —
  ops.restore 안에서 계산 · 정상 체인일 수 있다(추정 — Bareos 는 Job Name+Client+FileSet 으로 앞 Full 을 찾는다) · 거부보다 확인을 권함 · S-4 실패 회신의 reason · paths 문구 주입(감사 200자) ·
  C-5 열쇠 밖 값(그룹 다음 회차 · drift · OS)은 스냅샷 한 주기 늦을 수 있음 · Director 꺼짐은 '실행 중 작업 없음'(묶음 B 판단 — 읽은 사실 · 꺼진 서버 재설치를 막지 않게) ·
  잘 끝난 설치의 되돌리기가 잠금에 걸리면 '되돌리기 실패(아무것도 바꾸지 않음)' 로 남는다 · `Password =` 가림 정규식이 세 곳(autoSetup · apply · causes — 같은 글자 · 시험 대조).

## Bareos v2.845 법인별 설정 · 백업 스토리지 · WebUI 계정 · 중앙 계정 통합 · 재설치 뒤 다시 등록(2026-11-01)

사용자 요청 '설정에 bareos 에서 web login 계정 설정/추가/비밀번호 변경 기능, 백업 스토리지 추가/관리 기능 추가해줘, 법인별로 baeros 설정관리하는 기능 추가해줘 / 중앙에서 bareos 백업 계정 통합관리하는 기능 추가해줘'.
결정: 완전 설치 먼저 → 새 기능 · web login = WebUI 계정(Console + Profile) · WebUI 는 완전 설치에 포함 · 시안 먼저(Fable — 8화면) · 전체 검증 · 한 번에(v2.845) · SSH 없는 Director 는 그때마다 입력(저장 안 함).
규칙 전문 `server/src/bareos/manage/CLAUDE.md`. 회귀 `bareosManage2845`(18 — 가짜 SSH · 가짜 Director 세션 · 라우트) · 웹 `bareosCorp2845`(11).

- **함께 고친 것**: v2.844 남긴 일 '재설치 뒤 백업 대상 다시 등록' → 법인별 Bareos 개요의 '빠진 대상 확인 · 다시 등록'(같은 원장 행 — `registry.rebindJobs`) ·
  번들 패키지에서 `bareos` 메타 패키지(→ bareos-client → 트레이 모니터 · Qt5 · mesa GUI)를 빼고 개별 이름으로 · SD 장치 `Count = 10` + Director Storage `Maximum Concurrent Jobs = 10`
  (v2.844 PortalFileStorage 는 Count 가 없어 동시 1이었다 — 번들 RPM 의 패키지 기본 FileStorage 실측 모양) · 잠금 표 공용화(`setupLocks.js` — v2.844 반증 L3).
- **Chromium 1440 · 400(데모)으로 고친 것**: 법인 · Profile · 요일 드롭다운이 빈 칸(공용 `Select` 는 `<select>` 얇은 포장 — options 소품이 없다) · 설정을 바꾼 뒤 오래된 스캔이
  새 스토리지를 '사람이 만든 파일' 로 표시(→ 모름 · 등록부 · 데모 출처는 바꾼 뒤 다시 읽음) · 데모인데 SSH 비밀번호를 요구(→ 출처 'demo') · 1440 에서 스토리지 표 동작 열 잘림(→ 장치 · Media Type 한 칸).
- **서버에서 고친 것(시험 중)**: 엣지가 거른 설정 조회 값을 중앙이 다시 거르면 `maxConcurrentJobs` · `pam` 이 null(정규화가 멱등이 아니었다 — 두 이름을 다 받는다 · 시험 ① 고정).
- **반증 검토(적대적 재검토 에이전트 1인 — 확정 9 · 추정 7) — 확정 모두 고침**:
  F1 담당 엣지가 다른 Director 에 다른 법인 엣지의 등록부 root 비밀번호를 실어 보냄(재현) → 담당 엣지의 계정만 ·
  F2 이미 있는(비어 있지 않은) 디렉터리 · /var/lib/pgsql 같은 데이터 경로에 SELinux 재라벨 후 되돌리지 않음 → 데이터 경로 거부 · 빈 디렉터리만 · 이번에 넣은 규칙만 기록해 실패하면 지움 ·
  F3 삭제 전제 '볼륨 파일 0' 이 Archive Device 에 주석이 붙거나 못 읽으면 조용히 건너뜀(재현 — 볼륨 37개 있는데 지움) → 못 읽으면 · 심링크면 멈춤 ·
  F4 '실행 중 작업 0' 확인과 SD 재시작 사이 창(검사 · SELinux 수 분) → 재시작 직전 같은 셸에서 다시 확인 · F5 쓰기 시험 실패 때 만든 디렉터리가 남음 ·
  F6 삭제 뒤 rmdir 이 원래 있던 · 나눠 쓰는 빈 디렉터리를 지움 · 같은 경로 공유 · 참조 grep 빈틈 → 디렉터리를 지우지 않음 · 공유 거부 · 대소문자 · 한 줄 리소스 · Device 참조 ·
  F7 일괄이 SSH 판정 전에 1회용 OTP 를 씀 · F8 재등록이 원장에 묶지 못한 잡을 끄지 않음 · F9 주소 빈 File 스토리지를 SD 주소로 고름.
  추정 중 고친 것: E1 임시 bconsole.conf 의 `Port =`(번들 bconsole 바이너리 키워드는 `DirPort` — 실측 · v2.844 완전 설치 4단계도 같은 줄 → 정정) · E5 엣지 회신 경로 모양 · E7 조회 기억 세대.
  변이 검증: 첫 회 18/18(쓰기 범위 문지기 1건은 처음에 살아남았다 — 시험의 403 이 OTP 단계에서 나왔다 → 거부 사유까지 확인) · 반증 고침 17 중 16(남은 1건은 F1 의 안쪽 층 — 바깥 층 제거는 죽음).
- 정정(내가 틀린 것): ① 시험이 '쓰기 범위 계정 403' 을 확인했지만 그 403 은 OTP 단계에서 나왔다(`fullWriteOnly` 를 지워도 통과) — 거부 사유를 확인하게 고쳤다.
  ② v2.844 보고에서 4단계 콘솔 확인을 '실환경 미확인' 으로만 적었는데, 설정 키워드(`Port`)부터 틀렸을 가능성이 컸다(위 E1) — 현장 설치 전에 고쳤다.
- 시안과 다르게 구현한 것: 스토리지 편집은 '볼륨 최대 크기' 대신 동시 작업 수 · 설명(SD 장치 Maximum Volume Size 는 풀 설정으로 대체된 항목이라는 기억 — 이번에 문서로 확인하지 않았다) ·
  풀 편집은 새 볼륨부터(기존 볼륨의 `update volume … AllFromPool` 은 포탈이 하지 않고 안내) · WebUI '마지막 로그인' 열 · WebUI 주소는 근거 값이 없어 넣지 않음 · 매트릭스의 '사람 파일' 표시는 SSH 없이 모름(실행 때 서버가 판정).
- 남긴 것: `show storages|consoles|profiles` 칸 모양 실측 · reload 성공을 종료 코드로만(E2) · apply 시한 합 시험 고정(E3) · 중앙 504 뒤 엣지 되돌리기와 중앙 직접 완전 설치 겹침(E6) · 재등록 늦은 회신은 잡 잠금이 풀린 뒤.

## Bareos v2.844 완전 설치 — 엣지 노드에 오프라인 번들로(초기화 후 재설치 · 실패 원인 · 고쳐서 다시 · WebUI)(2026-11-01)

사용자 요청 '엣지 노드의 ip/id/pw 를 알고 있으니 bareos 를 완전히 자동으로 설치' · 시안 먼저(Fable — v1~v13) · '실패하면 구체적으로 오류를 알려주고 고쳐서 다시 시도' ·
결정 '포탈에서 고치기' · 'OTP 넣지 않고 설치'(실행은 OTP 등록 관리자만) · 'pyVmomi 판 선택, 권고 8' · '설치 기능은 설정에' · 'Director 등록 법인은 완전 초기화 후 재설치(실행 때마다 범위)' ·
'완전 설치에 WebUI 추가'. 규칙 전문 `server/src/bareos/install/CLAUDE.md`. 회귀 `bareosInstall2844`(8) · `bareosInstallRunner2844`(13 — runner.sh 실제 bash) · `bareosInstallJob2844`(7 — 중앙 흐름 · 실제 bash 상태 출력) · 웹 `bareosInstall2844`(12).

- **번들은 CI 가 만든다**(`bareos-bundle` 워크플로 · rockylinux:9) — 이 개발 컨테이너는 download.bareos.org 가 프록시 403 이라 빌드할 수 없다. CI 실측(run 4, 2026-11-01):
  Bareos **25.1.2~pre73.3e32b07ea(사전 공개판 · 'Bareos experimental Signing Key')** · PostgreSQL 13.23 · RPM 257개(--alldeps) · 186 MB ·
  VDDK 는 플러그인 의존으로 함께(`bareos-vmware-vix-disklib-9.0.0.0_24742305` · `bareos-vadp-dumper`) — 업로드 불필요(시안 v1~v8 의 'VDDK 업로드' 를 없앴다).
  CI 실패로 고친 것: ① 저장소에 aarch64 판도 있어 이름만 주면 두 아키텍처가 걸림(conflicting requests) → `--arch x86_64 --arch noarch` ② PyPI 의 pyVmomi 8.x 는 sdist 뿐 → 빌드 컨테이너에 wheel 설치.
- **변이 검증(러너 6/6)**: etcnew 기록 제거 · safe_voldir 제거 · 남의 파일 검사 제거 · 설치 패키지 기록 제거 · sha 대조 제거 · 중단 파일 무시 — 모두 `bareosInstallRunner2844` 가 잡는다.
- **Chromium 1440·400(데모)으로 고친 것**: 대상 표 불가 사유 nowrap 으로 1440 에서 '최근 작업' 열 가림 → 칸 안 줄바꿈 · 번들 카드의 긴 주소로 400 가로 넘침 26px(요소를 하나씩 숨겨 측정) →
  overflowWrap · 실행 단계 3칸 격자에서 상세 칸이 400 에서 몇 글자 폭으로 눌려 세로로 쪼개짐 → 이름·상태 아래 전체 폭 · '다시 시작했습니다' 안내가 마무리 화면까지 남음 → 단계 이동 때 지움.
  데모 첫 시나리오가 실패하지 않았던 것은 결함이 아니었다(사전 점검이 플러그인 경로 사본을 찾으면 계획이 '옮기기' 를 자동으로 켠다) — 데모 첫 회차를 dnf 잠금 실패로 바꿨다.
- 시안과 다르게 구현한 것(사실 확인 결과 · 사용자에게 보고): 방화벽은 http(80)만(Director · SD · FD 는 한 서버 안) · 서버 쪽 Director · FD 이름은 패키지 기본(`bareos-dir` · `bareos-fd`) ·
  재설치 뒤 백업 대상은 Director 에 잡이 없다(초기화가 /etc/bareos 를 지운다 — 시안의 '그룹 자동 재연결' 은 틀린 문구였다) → 마무리 화면이 다시 등록을 안내 · 번들 위치 /var/lib/portal-bareos-install(재부팅에도 남게).
- **반증 검토(적대적 재검토 에이전트 1인 — 높음 2 · 중간 6 · 낮음 7) — 모두 고침(L3 만 남김)**. 확정·고친 것은 `server/src/bareos/install/CLAUDE.md` '반증 검토 확정분'.
  가장 큰 것: **H1 — 정상으로 도는 러너를 20~30초 뒤 '러너 중단' 으로 기록**(상태 읽기를 '\n@@unit\n' 로 잘라 err 파일이 없으면 유닛 상태가 빈 값) ·
  **H2 — 서버마다 하나인 실행 디렉터리라 옛 작업의 전부 되돌리기가 새 작업의 journal 을 되돌릴 수 있었다**(패키지 제거 · dropdb · rm -rf /etc/bareos).
  변이 검증: job.js 5/5(줄 구분 · begin · 업로드 중 중단 · 최신 작업 · 주소 대조) · runner.sh 3/3(realpath · 없는 파일 · 작업 id) — 처음 6/6 과 합해 14/14.
- 정정(내가 틀린 것): ① 중앙 흐름 테스트(`bareosInstallJob2844` 첫 판)가 통과했는데 H1 을 놓쳤다 — **가짜 SSH 가 상태 출력을 손으로 만들면서 실제 bash 와 달리 `@@unit` 앞에 줄바꿈을 넣었다.**
  지금은 `readCmd` 를 **실제 bash 로 돌린 출력**을 쓴다(원격 경로만 임시 폴더로 바꾼다). 원격 명령 출력을 파싱하는 코드의 시험은 손으로 만든 출력이 아니라 그 명령을 돌린 출력으로 할 것.
  ② 이 회차 앞부분 보고에서 '재설치 뒤 백업 대상 n개 다시 등록을 넣겠다' 고 했다가 안내로 바꿨다(같은 대화에서 정정 · 아래 남긴 것).
- 남긴 것: ~~재설치 뒤 백업 대상 **자동** 다시 등록(지금은 안내만 — 백업 대상 탭에서 지우고 일괄 등록)~~ → ✅ v2.845 '빠진 대상 확인 · 다시 등록'(같은 원장 행) · 키만 저장된 배포 대상(4·5단계 autoSetup 이 비밀번호 SSH 만) ·
  실제 엣지 노드에서의 첫 설치(CI 는 의존 해석까지만 — 설치 · 서비스 기동 · WebUI 응답은 현장 미확인).

## Bareos v2.843 백업은 법인 로컬 — 보관 정리 미리 보기 · Director 담당 엣지 권함 · 하위 탭 줄바꿈(2026-11-01)

사용자 요청 '프로그램 개선해줘'(범위 'Bareos 백업 이어서' · 검증 '표준') 진행 중 사용자 원칙 두 가지(루트 CLAUDE.md 에 '기억해줘' 로 적음):
**'통합 로그 관리는 중앙, A 법인에 vCenter·Veeam/Bareos 가 있으니 백업은 로컬'** · **'틀린 것은 보고하고 과감하게 고친다 — 숨기거나 왜곡하지 않는다'**.
회귀 `bareosLocal2843`(서버 4) · `bareosGroups2830` ⑦ 미리 보기(1 추가).

- **보관 정리 미리 보기**(`ops.prunePreview` · `groupRunner.previewPrune` · `POST /tools/bareos-backup/groups/:id/prune-preview`): v2.831 의 남긴 것 '지울 건수 미리 보기 없음' 을 고쳤다.
  처음에는 'VM 마다 Director 를 부르니 고RTT 법인에서 무겁다' 며 보류했는데, 그 판단은 **중앙이 Director 에 직접 붙는 경우만 본 것**이었다(사용자 지적 — 정정).
  엣지 대행 법인은 작업 하나가 그 엣지로 가서 로컬 Director 에서 VM 마다 조회하고 요약만 올린다(WAN 왕복은 1회). pruneJobs 와 **같은 입력(keep · since = 잡 등록 시각) ·
  같은 판정(`pruneSelection`) · 같은 대상(원장 잡 · 데모 모드 일치 · Director 에 있는 잡)** — 시험이 같은 이력에서 미리 보기 수 = 실제 정리 수(3)를 고정한다.
  **delete 를 보내지 않는다 · MUTATING 밖 · 잠금·정리 기록·감사 없음**(읽기 전용) · 조회 범위(`groupFor write:false` — 쓰기 범위 밖 관리자도 본다) · 데모 계정은 데모 Director 만(demoOnly) ·
  그룹마다 동시 1건(409) · 옛 엣지는 '알 수 없는 작업' 으로 보내지 않음 → 화면이 '엣지를 업그레이드' 라고 말한다 · 엣지 회신 정제는 개수가 없거나 음수면 실패(0 으로 보지 않는다).
  화면: 그룹 상세와 '정책 수정'(저장 전 keep 값 — 저장된 그룹의 VM 기준임을 밝힌다)의 '정리 미리 보기' · 결과는 지금 카탈로그 기준이고 실제 정리는 그룹 백업 뒤라는 것을 함께 말한다.
- **Director 담당 엣지 권함**(사용자 원칙): 설정 응답 `vcenters[].siteAgent`(그 vCenter 인벤토리를 올리는 엣지 — Veeam 서버 화면과 같은 출처 `listInventory`)로
  `directorAgentAdvice` 가 판정한다 — 중앙 직접(담당 '')인데 법인 엣지가 있으면 '그 엣지로' 권하고 버튼은 **고르기만**(저장은 '연결 저장') · 담당이 다른 엣지면 어긋남 · 엣지가 여럿이면 1:1:1 위반 안내.
  엣지가 수집하지 않는 법인은 권하지 않는다(중앙 직접이 유일한 길일 수 있다 — 단정하지 않는다). 기존 Director 의 담당을 자동으로 바꾸지 않았다(v2.824 사용자 선택 'Director 마다 선택' 유지).
- **Bareos 하위 탭 줄바꿈**(Chromium 400px 측정 — 통합 현황 · 법인별 현황 · 정책 · 보존 화면): 가로 넘김(스크롤바 없음)이라 9개 탭 중 '백업 대상' 뒤가 화면 밖이었다 — 관리 도구의 같은 줄처럼 줄바꿈.
- 측정했지만 고치지 않은 것(근거): 정책 탭의 잡·법인 이름 말줄임(`title` 로 전체가 보인다 — 의도) · 통합 현황 '열기' 머리글(접근성 숨김 라벨) ·
  백업 대상 표 '작업' 열 1440 잘림(62px — 열린 PR #851 이 고치는 중 · 겹치지 않게 손대지 않음) · 풀페이지 캡처에 하단 고정 상태바가 겹쳐 찍힘(캡처 방식 — 화면 결함 아님).
- 정정(이번 대화에서 내가 틀린 것): ① '포탈 파일 1,080개 · 약 24만 줄(서버 · 웹 합)' 은 **server/src 만**의 수였다(docs/ARCHITECTURE.md 생성 절) — 실제는 server/src JS 1,092개 · 약 24.2만 줄,
  web/src 1,021개 · 약 17.7만 줄(2026-11-01 find · wc). ② v2.842 커밋 메시지 'Chromium … 스크린샷 직접 재판독' 은 하위 에이전트가 찍은 약 20장 중 **5장만** 직접 봤다(나머지는 수치).
  ③ 위 미리 보기 보류 판단(중앙 직접만 본 것). ④ v2.841 작업 현황 표의 시각 일부를 지어 썼다(같은 대화에서 정정 · 실측으로 바꿈).
  ⑤ 첫 커밋(5621119c)에서 새 POST 라우트를 `portalcheck/archScan.js ROUTE_GATE_ALLOW` 에 올리지 않아 `archCheck2614` ② 가 실패했다(CI 와 Sonnet 전량 검증이 잡음 —
  나는 Bareos 테스트만 돌리고 '관련 테스트 통과' 라고 적었다). **핸들러 안에서 범위를 판정하는 새 admin 변경 메서드 라우트는 사유와 함께 그 목록에 넣는다**(그 파일 머리말 규칙).

## Bareos v2.828 조회 화면 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-11-01, v2.843)

server/src/bareos/CLAUDE.md 크기 상한(15,000B)으로 원문 그대로 옮겼다(그 파일에는 한 줄 포인터).

- **v2.828 조회 화면**(통합 `bareos-summary` · 법인별 `bareos-detail` — 조회 전용 키, adminOnly 아님 · `bareosViews2828`): 판정은 `vmView.js` 하나(웹 `bareosViewText.js` 와 대조) ·
  **Director 에 접속하지 않는다**(원장 `jobDigests`·백업 표시·폴러 메모리만 — 소스 스윕) · 주소·콘솔·오류 원문 없음 · 범위 밖 404 · 캐시 키 = scopeKey + 표시·원장·설정 리비전 + 손상 여부 ·
  미설정·인증 정지·조회 실패 법인은 결과 수 null(unknown = 잡 수) · 백업 방식 'bareos' 는 사람이 정한 값만(잡이 있다고 추정하지 않는다 — 미등록·방식 불일치를 따로 센다) ·
  원장 상한 3,000(5,000 은 쓰기 54ms·복사 47ms 실측 — 더 올리려면 Director 별 파일 분할이 먼저).

## Bareos v2.842 자동 설정 쓰기 단계 본인 OTP 재확인 켜고 끄기(세션 보안 `bareosSetupOtp` — 2026-11-01)

사용자 요청 '설정에서 otp 사용여부 변경 기능 추가' — 대상 질문에 **'Bareos 자동 설정만'**(로그인 OTP 는 이미 '설정 › 세션 보안 › 로그인 방식' 에 있다) ·
검증 **'전체 검증'**(변이 + 반증 1인). 회귀 `bareosSetupOtp2842`(서버 4) · `sessionSecurityBody.test.js`(웹 1 추가).

- **값은 `security-session.json` 의 `bareosSetupOtp`**(설정 › 세션 보안 — 다른 보안 설정과 같은 저장 경로: 소유자 등급 `requireSettingsOwner` + 본인 OTP + 감사 `켬 → 끔(OTP 없이 실행)`).
  **기본 켬 · 파일의 불리언 false 만 끔**(문자열 'false'·0·null·없음·손상 = 켬 — 약하게 읽지 않는다) · 저장은 **불리언일 때만** 바꾼다(무관한 저장·옛 화면이 끄지 않는다 —
  웹 `sessionSecurityBody` 도 불리언일 때만 키를 싣는다).
- **판정은 `setupGate` 하나**(`bareosSetupOtpRequired()` — 요청마다 지금 파일 값 · 캐시 없음 → 다시 켜면 바로 묻는다). 대상은 OTP 를 묻던 쓰기 단계(2 Director · 3 FD 플러그인 · 5 FD INI)뿐이고
  사전 점검·지문 읽기는 원래 OTP 가 없다. **끄더라도 OTP 를 등록한 로컬 계정만 실행한다**(반증 F2 — 재현: 등록 검사까지 끄면 users.json 레코드 없는 AD 매핑 관리자·
  비밀번호 전용 관리자도 root 쓰기 단계를 실행했다 — 끄는 것은 코드 입력만 건너뛰는 것이고 실행 계정을 넓히지 않는다). 나머지 게이트(admin · 전체 범위 · `fullWriteOnly` ·
  데모 403 · 동시 1건 · 입력 판정)는 그대로다. 복원 · 보관 정리 · 업그레이드 등 다른 OTP 는 이 값을 보지 않는다(테스트 ④ 소스 스윕 — `bareosSetupOtpRequired(` 는 이 라우트와 정의 파일에만).
- **끈 채 지난 실행은 감사 detail **앞**에 '[본인 OTP 재확인 꺼짐]'** — 모듈 `audit` 도우미가 `req.bareosOtpOff`(setupGate 가 OTP 를 묻는 단계에서만 단다)로 성공·실패 모두에 붙인다
  (반증 F5: 뒤에 붙이면 1000자 자름 `auditClip` 에 잘릴 수 있다 — 엣지 회신의 파일 목록은 길다).
- **백업 복원은 끔을 되살리지 않는다**(반증 F1 — 재현: 복원 라우트는 소유자 등급만 보고 OTP 를 묻지 않는다 · 설정 변경 시 자동 백업이 켜져 있어 끈 시기의 백업은 거의 늘 있다 —
  끔 → 백업 → 다시 켬 → OTP 없이 복원 → 끔 · OTP 미등록 소유자도 이 길로 끌 수 있었다). `stagedRestore.reconcileSecuritySessionText` 가 백업의 끔을 **지금 파일도 끔일 때만** 두고
  아니면 켬으로 적용 + 복원 경고. 파일째 제외(v2.809 서명 끄기 선례)는 같은 파일의 다른 설정까지 막아 쓰지 않았다. 규칙은 server/CLAUDE.md 에도 올렸다(새 'OTP 로 끄는' 설정 공통).
- 반증 1인 결과: F1·F2(중간) 확정 → 위처럼 고침 · F3(문구 — '세션만으로' 과장·계정 확대 누락·인증 꺼진 설치) 고침 · F4(오래 연 화면이 다시 켠 값을 끔으로 덮음) →
  `sessionSecurityBody(s, otp, orig)` 가 **바뀐 때만** 싣는다 · F5 고침 · F6(테스트 공백) → fd-plugin 켬/끔 · 실패 감사 · 값 직접 읽기 스윕 · 게이트 → runSetup 순서 · 복원 ⑤ 추가.
  문제 없음으로 확인된 것: 다른 변경 경로(CLI·env·엣지 동기화) 없음 · fail-open 없음(`!== false` · 손상 = 켬 · 캐시 없음) · 엣지 대행도 중앙 게이트가 먼저 · 다른 OTP 작업 무관.
  재현 스크립트 3개를 고친 코드에 다시 돌려 F1 두 개는 '켬 유지' 로 실패(= 막힘), F2 는 AD 관리자 403 · 원격 접속 0 을 확인했다. 남긴 것: 인증이 꺼진 설치의 세션 보안 화면은 이 값과 무관하다는 문구만(서버 응답에 인증 상태가 없다).
- **화면**: 조회 응답 `setupOtp`(묻는가) · `setupOtpOff`(묻지 않는 이유 'setting' · 'auth-off' — 단정하지 않게)로 OTP 칸을 숨기고 이유를 보인다. 화면을 연 뒤 다시 켜졌으면
  서버가 `otpRequired: true` 로 403 → 화면이 OTP 칸을 다시 보인다(`otpBack`). 인증이 꺼진 설치(AUTH_ENABLED=false)는 예전에도 서버가 OTP 를 보지 않았다 — 이제 화면도 칸을 숨긴다.
- 변이: 1차 14건 중 의미 있는 13건 잡음(M12 '바깥 catch 를 끔으로' 는 `loadConfiguredSecurity` 가 스스로 던지지 않아 도달 불가 — 같은 뜻의 M14 '없음 = 끔' 으로 바꿔 잡음) ·
  반증 반영 뒤 2차 11건(F1 3 · F2 2 · F4 · F5 · 게이트 4) 모두 잡음.

## Bareos v2.841 자동 설정 개선 — 스케줄 목록 명령 `.schedule` · 2단계 콘솔 이름 겹침 · 4단계 문구(2026-11-01)

사용자 요청 'bareos 자동설정 개선해줘'(화면 캡처 — 2단계 'console/admin.conf 가 포탈이 만든 것이 아닙니다' · '카탈로그 일부를 읽지 못했습니다(schedules)' ·
'매핑 빈 칸 0개를 채웠습니다'). 검증 '표준'(관련 테스트 + 전량 1회 + Chromium 1440/400). 회귀 `bareosAutoSetup2841`(서버) · `bareosAutoSetup2841.test.js`(웹).

- **스케줄 목록 명령은 `.schedule`(단수)** — Bareos 소스 `core/src/dird/ua_cmds.cc` 명령 표(21.1·22.1·23.0·master 같음, `DotScheduleCmd` 결과 키는 `schedules`).
  v2.823~v2.840 은 `.schedules` 를 보내 Director 가 '`.schedules: is an invalid command.`' 로 거부했고 Schedule 칸은 늘 비었다. 자동 설정 Profile Command ACL 도
  같은 오타였다 — Bareos ACL 은 **처음 맞는 항목**을 따르므로(`ua_acl.cc FindInAclList`) 고치지 않으면 `.schedule` 이 끝의 `!*all*` 에 걸린다. 서버·웹 블록 같은 줄(테스트 대조).
  ⚠ v2.840 까지의 자동 설정으로 만든 포탈 콘솔은 Profile 이 옛 줄이라 `.schedule` 이 거부된다 — 2단계를 다시 실행하면 포탈이 만든 Profile 을 고쳐 쓴다(화면 `catalogErrorText` 가 안내).
  Bareos 는 없는 명령과 ACL 로 막힌 명령을 **같은 문구**로 답한다(같은 함수의 `!found` 분기) — 어느 쪽인지 단정하지 않는다.
- **사전 점검 @@own**: 2단계가 쓰는 종류(console·profile·fileset·jobdefs·pool·schedule — `names.js OWN_TYPES`)의 파일마다 M(포탈 파일 — 첫 줄 = MARKER)·F(남의 파일)·X(심링크·일반 파일 아님)
  한 글자만 낸다(내용은 싣지 않는다 · 첫 줄은 200바이트만 · 심링크는 따라 읽지 않는다). **job 은 넣지 않는다** — 포탈이 등록한 VM 잡이 잡마다 `job/<이름>.conf` 라
  수천 줄이 되어 점검 출력 상한을 넘긴다(복원 잡 이름 겹침은 2단계가 쓰기 전에 막는다). 종류마다 40개 · 줄 상한 400 → 700. 구역이 없거나 출력이 잘리면 `confFiles: null`(겹침 모름 —
  없다고 단정하지 않는다) · 엣지 정제 `setup.preflight` 도 아는 종류·이름·상태만(`OWN_TYPES` 는 잎 모듈 `names.js` — edgeResult 가 autoSetup 을 부르면 순환).
- **2단계 겹침은 OTP 를 쓰기 전에 화면이 막는다**(`directorPlanFiles` = 서버 `directorResources` 종류·이름 — 테스트 대조 · `directorConflicts`). 서버의 '쓰기 전에 전부 살핀다'(②)는 그대로다 —
  화면 판정은 안내일 뿐이고 서버가 다시 막는다. 409 의 `paths` 도 기억해 다음 실행을 막는다(다음 사전 점검이 비운다).
- **만들 콘솔 이름**: 기본값은 지금 연결 콘솔 이름이 `portal` 로 시작할 때만 그 이름(예전 자동 설정이 만든 이름으로 **추정**), 아니면 `portal`. 사전 점검이 그 이름을 남의 파일로 보면
  (사람이 손대지 않은 칸만) 겹치지 않는 후보(`freeConsoleName` — portal · portal-vmware · portal2…)로 바꾸고 이유를 보인다. 409 가 콘솔 겹침이면 같은 방식으로 다음 이름을 넣어 둔다.
  남의 콘솔은 **덮지 않는다**(그 콘솔의 비밀번호를 바꾸면 webui·bconsole 연결이 끊긴다). 서버 안내 문구는 예시 이름을 싣지 않는다(이 세션은 계획한 파일만 봐서 다른 이름이 비었는지 모른다).
- **4단계 결과 문구**(`fillResultText`): 채울 칸이 없으면 '0개를 채웠습니다 — 매핑 저장' 대신 '필수 칸이 이미 차 있음 · 저장된 그대로 5단계' · Schedule 은 비워도 되는 칸이라 남은 칸에
  넣지 않고 '목록을 읽지 못해/후보가 정해지지 않아 비워 둠 — 비우면 Director 스케줄 없이 등록' 으로 따로 말한다. 매핑 제안은 **못 읽은 목록(null)과 빈 목록을 가른다**(`unread` — 못 읽음은 0 이 아니다).
- 남긴 것(낮음): 기본 콘솔 이름이 `portal` 로 바뀌면 예전에 사람이 정한 다른 이름의 **포탈 콘솔**(포탈 표지 있음)은 남는다(v2.822.3 S2-6 '콘솔 이름 바꾼 재실행의 옛 콘솔' 과 같은 종류 —
  지우는 경로를 두지 않는다) · @@own 은 종류마다 40개까지라 그 뒤의 겹침은 화면이 모른다(서버가 막는다) · 실제 Director 에서 `.schedule` 응답은 소스로만 확인했다(실환경 미확인).

## Bareos v2.840 보존 · 풀 탭 · 그룹 카드 · 백업 대상 적용 정책 · 실행 이력 거르기 · 오류 볼륨(백업 메뉴 개편 2차-b — 2026-11-01)

사용자 요청 '2차-b 구현해줘'(2.839 절의 사용자 결정 그대로 — 두 릴리스의 둘째 · 검증 '표준'). 구현은 Opus.
회귀 `server/test/bareosPolicy2840.test.js`(10건) · 웹 `views/tools/bareosPolicy2840.test.js`(11건) · 갱신 `bareosPolicy2839`(선택 명령 clients · 라우터에 pools) · `backupSummary2838`(오류 로그 수에 volume 칸) · `bareosViewText.test`(하위 탭에 pools) ·
`bareosLive2833`(기존 결함 — 아래). 변이 — 판정 코어 · 엣지 수신 계약 · 라우트 37/37(처음 35/37 → 잘림 표지만 있는 재정제 · 범위 밖 법인 잡이 범위 안 Director 에 묶인 경우 보강 2건) · 변이마다 복원 + sha256 대조.

- **'보존 · 풀' 탭**(`#/tools/bareos-summary/pools` · `GET /tools/bareos-summary/pools` — 조회 전용 키 · **Director 에 접속하지 않는다** · 소스 스윕이 라우트 본문을 대조): 2.839 수집본의 풀 행(llist) + 볼륨 요약 + 클라이언트 보존.
  풀 표 = 타입 · Volume Retention(풀 행에 없으면 볼륨 최빈값 '(볼륨)') · AutoPrune · Recycle · Max Vol Jobs · Bytes(0 = 제한 없음) · 볼륨 수/상한 + A·F·U·P·E · 사용량(% 는 용량을 알 때만) · 가장 오래된 · 쓰는 잡 · 표지(가득 참 · 오류 볼륨 · 꺼짐).
  **쓰는 잡 수는 추정**(`policy.poolUsage`): 잡의 풀 = 그룹 풀 → 잡 풀(등록 때 매핑 풀), 그룹 풀이 없으면 JobDefs 의 레벨별 풀(Full · Incremental · Differential Backup Pool)도 센다 · Director 자체 잡은 풀을 모른다(세지 않는다 — 화면 각주).
  범위 계정 = 범위 안 법인의 Director 만 · 쓰는 잡은 범위 안 잡만 · **클라이언트는 범위 안 잡이 쓰는 FD 만** · 명령 실패 원문은 관리자 판본만. 아무것도 수집하지 않았으면 숫자는 null('—').
- **볼륨 목록 즉시 조회**(`GET /tools/bareos-backup/policy/volumes?directorId=&pool=` — 관리 도구 · admin · 작업 표 `ops.volumes` = `list volumes pool=<풀>` 하나 · 읽기 전용 · MUTATING 아님 · 엣지 대행 시한 90초 · `edgeResult.VALUE.volumes` 멱등 정규화):
  범위 안 Director 만(밖 404) · 풀 이름은 리소스 이름 모양만(400 — **라우트가 먼저 거르고 세션도 열지 않는다** · 작업 표도 다시 거른다) · Director|풀마다 1분 — 그 안에는 기억한 결과(`cached`) · 진행 중 409 · 결과는 저장하지 않는다 ·
  라우트 본문은 `readDirector({ demoOnly: isDemoGuest(req.user) } …)` 만(audit2719b 데모 필터 스윕). `list volumes pool=` 의 응답 모양은 **실측 아님**(배열 · 풀 키 객체 둘 다 받는다 — 전체 목록 모양은 2.839 실측).
- **클라이언트 보존 = `llist clients`**(선택 명령 `clients` · 기본 켬): 카탈로그 Client 행의 FileRetention · JobRetention(초) · AutoPrune — **모양은 실측 아님**(Bareos ListClientRecords 열 추정 — 다음 probe 로 확인할 것).
  카탈로그 값은 그 FD 의 잡이 돌 때 Director 설정으로 갱신된다(설정을 바꾼 뒤 잡이 안 돌았으면 옛 값 — 화면이 밝힌다). 정규화는 이름 · 두 보존 · AutoPrune 만(주소 · uname 은 버린다).
- **그룹 카드**(관리 도구 '백업 그룹'): 마지막 회차(`fires[0]` — fireText/fireTone) · 적용 정책(`groups/tree` 의 `poolPolicy` = `policy.poolPolicyOf` — 그룹 풀 → 법인 매핑 풀 · 보존 · 가득 참 · 사용 % · 오류 볼륨 · 수집 전 null) ·
  겹침(`GET /tools/backup-summary/schedule` 행의 `groups` = `backupSchedule.groupOverlaps` — **2.838 `overlapOf` 를 그룹마다 그대로**: Veeam 잡 창 · 같은 법인의 다른 Bareos 회차(다른 그룹 · Director 스케줄) · 다음 24시간 · 60분 추정).
  겹침은 Summary 권한이 있을 때만 읽고(없으면 줄 없음) 그룹 저장 · 수정으로 일정이 바뀔 때만 다시 읽는다(실행 중 4초 재읽기에 따라가지 않는다). 그룹 상세에 '적용 풀 · 보존' 상자.
- **백업 대상 행 '적용 정책' 한 줄**(`GET /tools/bareos-backup` 의 `jobs[].policy`): 판정은 `policy.jobPolicyResolver` 하나 — 정책 · 일정 탭 VM 표도 같은 함수로 바꿨다(풀은 그룹 풀 → 잡 풀 · 보존은 그 풀). 그룹 파일을 못 읽으면 null('적용 정책 모름').
- **두 번 실행 경고(데모 확인 중 발견 — 실제 위험)**: Director 스케줄로 등록된 기존 잡을 예약이 켜진 그룹에 넣으면 그룹 예약과 Director 스케줄 **두 곳에서 돈다**(v2.830 은 그룹 저장 때 *새로* 등록하는 잡만 스케줄 없이 만든다).
  `jobPolicyResolver.dup`(= 그 Director 스케줄 이름 · 수집본 기준)으로 백업 대상 줄 · 정책 · 일정 VM 표 · 그룹 카드('두 번 실행' — `groups/tree` 의 `dupVms` · 수집본이 없으면 null)에 보인다. 자동으로 고치지는 않는다(잡 스케줄 변경은 Bareos 에 수정 명령이 없다 — 대상 삭제 후 재등록).
- **관리 도구 탭 줄**: BareosBackupTool 의 탭 줄에 '정책 · 일정' · '보존 · 풀' 링크가 2.839 부터 빠져 있었다(통합 현황 쪽 BareosTabs 에만 있음) — 백업 그룹 뒤에 더했다(bareosSubTabs 와 같은 순서).
- **실행 이력 거르기**: Director(대상 목록 · 복원 이력) · 레벨 · 결과(실행 중 · 대기는 하나로) — 받은 행만 거른다(Director 를 다시 부르지 않는다 · `bareosText.filterHistory`).
- **통합 에러 로그 '오류 볼륨'**(kind `volume` · 칩은 1건 이상일 때만 · 열기 → 보존 · 풀): `policy.errorVolumeItems`(범위 안 Director · 볼륨 목록 소문자 키 → 풀 이름) → `backupErrors.volumeRows`(시각 = 볼륨을 수집한 시각 · 이름 ≤20 + '그 밖 N개' 한 줄 ·
  법인이 여럿이면 이름만 잇는다) · 오류 로그 캐시 키에 `bp${bareosPolicyRev()}`.
- **기존 결함(이번에 고침 — 테스트만)**: `bareosLive2833` ⑤ 가 끝난 실행을 '지금 30·40분 전' 으로 만들어 **포탈 시각 00:00~00:40 에는 어제가 되어 깨졌다**(2026-11-01 00:19 UTC 실측 — 변경 전 코드에서도 같은 실패). 오늘 0시 아래로 내려가지 않게 자른다.
- 남긴 것: `llist clients` · `list volumes pool=` 응답 모양 실측(probe) · 3차(복원 탭 · Veeam 잡 반복 주기 · Director 전용 잡의 VM 매핑 · joblog 원문 요약).
  **백업 대상 표 1440px 넘침(기존 결함)**: 변경 전에도 표 1232px > 카드 1154px 로 '작업' 열이 잘렸다(같은 화면에서 이번 칸만 옛 모양으로 되돌린 A/B — 78px). 이번 칸은 원래 폭 안에서 줄바꿈하게 해 1202px(48px 넘침 — '삭제' 버튼)로 줄었다.
  남은 원인은 '작업' 칸 최소 236px(실행 레벨 선택 상자 168px 를 넣으려는 값) — 버튼 배치를 바꾸는 별건.

## Bareos v2.839 Director 정책 수집 · 정책 · 일정 탭 · Summary 2차 칸 채우기(백업 메뉴 개편 2차-a — 2026-11-01)

사용자 요청 '2차 계획(Bareos 정책·일정 수집)입니다. 진행' → 계획(Fable) → '구현해줘'(Opus). 사용자 결정: **실제 출력 먼저**(probe 로 7개 명령 실측 — 2026-11-01 Director 25.1.2 커뮤니티 빌드 ·
고정값 `server/test/fixtures/bareosPolicy2839/`) · 두 릴리스(2.839 = 이 절 · 2.840 = 보존 · 풀 탭 · 그룹 카드 · 대상 행 · 이력 거르기) · **show 추가 + 선택 명령** · 검증 '표준'.
회귀 `server/test/bareosPolicy2839.test.js`(10건) · 웹 `views/tools/bareosPolicy2839.test.js`(9건) · 갱신 `bareosViewText.test`(하위 탭에 policy) · `backupSummary2838`(2차 칸을 채웠다) · `backupPriority2787`(캐시 키 bp).
변이 — 판정 코어 32/32(처음 24/30 → 정렬 · 상한 아래 · 원문 가림 · 비포탈 잡 · 범위 계정 빈 스케줄 · 지운 Director 정리 보강 6건 + 폴백 · 꺼진 잡 2건). 변이마다 복원 + sha256 대조(4개 파일 원본 확인).

- **실측이 바꾼 계획**: ① `status scheduler days=7` 은 JSON(`schedules[].jobs` + `preview[].runtime` = **epoch 초 — 절대 시각**)이라 평문 파서를 만들지 않았고 미리보기는 시간대 보정이 필요 없다(datetime 문자열은 쓰지 않는다) ·
  ② `list pools` 는 6칸뿐(보존 · 상한 없음) → **`llist pools`**(ACL 에 있는 llist · 거부되면 `list pools` 폴백 — 그때 보존 · 상한은 null) · ③ `list volumes` 는 풀 이름(소문자) 아래 행 배열 · 값은 전부 문자열(numOrNull) ·
  ④ `show jobdefs` 는 **기본값인 칸은 키가 없다** → 화면 '기본'(지어내지 않는다) · ⑤ `show *` 는 포탈 콘솔 Profile 에 show 가 없어 거부된다 — 자동 설정 Command ACL 에 `show` 를 더했고(서버 · 웹 같은 줄 — 시험) **이미 설정한 Director 는 손으로 더해야 한다**(포탈이 원격 설정을 고치지 않는다 · v2.833 delete 와 같은 규칙) ·
  거부(`denied`)는 그 명령만 '권한 없음' 이고 나머지는 계속 수집한다.
- **수집(`bareos/policy.js` · 작업 표 `ops.policy`)**: 읽기 전용 명령만(MUTATING 아님 · 엣지 대행 결과 시한 240초 · `edgeResult.VALUE.policy` = 같은 정규화 — **멱등**이라 엣지가 거른 값을 중앙이 다시 거른다) ·
  Director 병렬 4 · Director 마다 시한 3분(signal) · 세션째 끊기면 남은 명령은 건너뜀 · 재진입 가드 + 전체 시한 15분(결과를 포기해 가드를 푼다) · 하루 1회 설정 시각(기본 06:10 포탈 시각 · 실패 30분 뒤 · 하루 3번) ·
  '지금 수집'(POST · admin · Director 마다 1분 · 감사 · 범위 밖 Director 404 · 뒤에서 돈다) · 엣지 노드에서는 돌지 않는다 · 데모는 데모 Director(실측 모양 합성 · 그 Director 의 법인만).
- **저장(`bareos-policy.json` — 상태 파일 · 원자적 쓰기 · 손상 보존 · 0600)**: 명령마다 마지막 성공 값과 시각 — **실패한 명령은 지난 값을 지우지 않는다**(코드 · 시각만 바꾼다) · 볼륨은 풀마다 요약만(목록 저장 안 함) · 설정에서 지운 Director 는 다음 수집 때 지운다.
  `backup/service.js RUNTIME_STATE_NAMES` · `insights/portalDb PURPOSES` · `dbGuideData` 에 등록(시험이 셋 다 대조한다 — 하나라도 빠지면 '변경 시 자동 백업' 이 하루마다 돌거나 포탈 DB 화면이 경고).
- **판정(서버 하나)**: 풀 가득 참 = MaxVols > 0 · NumVols ≥ MaxVols · 쓸 볼륨(Append · Recycle · Purged) 0 · Scratch 0(모르면 null) · 사용 % = 볼륨 바이트 ÷ (MaxVols × MaxVolBytes — 둘 다 > 0 일 때만) ·
  VM 적용 정책 = 불일치(잡 있는데 정책이 Bareos 아님) → 정책 있음(그룹 예약 또는 Director 스케줄의 jobs 에 든 잡) → 모름(수집본 없음) → 수동만 · 미등록 = 정책 Bareos 인데 잡 없음 · **꺼진 잡은 '쓰는 잡' 에 세지 않는다**(변이가 찾음).
- **범위 · 가림**: 조회 화면은 **Director 에 접속하지 않는다**(수집본만 — v2.828 규칙) · 범위 계정은 범위 안 법인에 묶인 Director 만 · **범위 밖 법인의 잡을 세지 않고**(스케줄 · 7일 · 띠) 자기 법인 잡이 없는 스케줄은 보이지 않는다(Director 자체 잡 포함) · Director 거부 원문은 관리자 판본만.
- **Summary · Detail 2차 칸**: Bareos 카드 '풀 사용'(가장 높은 % · 가득 참 · 오류 볼륨) · '다음 회차'(그룹 + Director 스케줄 중 이른 것 · 스케줄 수) · 용량 카드 '풀 가득 참' · 24시간 띠의 Director 회차(그 법인의 포탈 잡이 든 회차만 · 길이 60분 추정) ·
  7일 칸 'Bareos N'(그룹 + Director) · Detail 다음 예정 `nx.s`(Director 스케줄) — 캐시 키에 `bp${policyRev()}`.
- ~~남긴 것(2.840 — 2차-b)~~ → **v2.840 에서 했다**(아래 'Bareos v2.840' 절): '보존 · 풀' 탭 · 그룹 카드(다음 회차는 v2.831 부터 있었다 — 마지막 회차 · 적용 풀 · 겹침을 더함) · 백업 대상 '적용 정책' · 실행 이력 거르기 · 오류 볼륨 행.
  계획의 'show clients' 는 **`llist clients`**(카탈로그 Client 행)로 바꿨다 — show 권한이 필요 없고 출력에 비밀번호 칸이 없다(그 대신 '그 FD 의 잡이 돌 때 갱신된 값' 이다).
  3차: 복원 탭 · Veeam 잡 반복 주기 · Director 전용 잡의 VM 매핑 · joblog 원문 요약.

## Backup v2.838 Summary 를 시안 ① 에 맞춤 B — 용량과 일정 · 통합 에러 로그 · 백업 안 된 VM 일일 메일(2026-10-31)

사용자 요청 '2.838 구현해줘'(2.837 절의 사용자 결정 그대로 — 두 릴리스의 둘째 · **자료가 없는 수는 출처를 바꿔 채우고 표기** · 알림은 일일 메일 · 검증 '표준'). 계획은 Fable, 구현은 Opus.
회귀 `server/test/backupSummary2838.test.js`(12건) · 웹 `views/tools/backupSummary2838.test.js`(14건) · 갱신 `edgeSweep2574`(중앙 전용 예외에 일일 메일 — 사유와 함께) · `docs/CONFIG-FILES.md`(설정 2개).
변이 — 서버 코어 46/46(처음 33/37 → 입력 순서 · 폭 0 · 자정 정각 경계 보강 4건, 뒤에 더한 6건 중 1건 → 30일 창 밖 점 보강, 메시지 가림 3/3). 스크립트는 v2.837 사고 규칙대로 변이마다 try/finally 복원 + 끝난 뒤 sha256 대조(4개 파일 모두 원본 확인).

- **백업 스케줄 — 다음 24시간(`veeam/backupSchedule.js` · `GET /tools/backup-summary/schedule`)**: Veeam = B&R 결과의 잡 **다음 실행 하나**(반복 주기는 포탈이 읽지 않는다 — 7일 칸의 Veeam 은 오늘 · 내일만, 그 뒤 null '—').
  결과 잡 목록이 없으면 VM 행 `v.nr` 을 쓰되 **잡 하나에만 든 VM 의 nr 만**(둘 이상이면 어느 잡 것인지 모른다 — `jobsFromRows`). 띠 길이 = 그 잡 VM 들의 마지막 task 시작~끝(36시간 안 · 폭 0 이면 모름) · 모르면 60분 + `est`(화면 옅은 띠).
  Bareos = 포탈 그룹 예약을 `groupSchedule.nextSlot` 으로 되풀이 전개(스케줄 코어 하나 · 상한 14 · 앞으로 가지 않으면 멈춤) · Full 회차 표지 · 길이 60분 추정. **Director 스케줄은 2차**(화면 문구). 그룹 파일을 못 읽으면 `groupsUnreadable`(Bareos 줄 null — 0 이 아니다).
  겹침 = 같은 법인의 Veeam 창과 Bareos 창이 겹치는 구간(맞닿기만은 아님) · 7일 칸은 포탈 0시(`dayStartMs(dayIndex)`) 기준 — 자정 정각 회차는 뒤 날.
- **통합 에러 로그(`veeam/backupErrors.js` · `GET /tools/backup-summary/errors?days=1|7|30` — 그 밖 값은 1)**: Veeam VM = 그 VM 의 **마지막 task 결과만**(Failed · Warning · 끝난 시각 · 메시지 — 그 앞 실패는 B&R 결과에 없다) ·
  EM 세션 = EM recentBad(EM 이 7일만 읽는다 · **전체 범위 계정만** · 법인 칸은 em/view 의 `vcNames` — EM 세션에 법인 id 는 없다) · Bareos = 원장의 lastRun + 최근 5건(E·e·f·A 실패 · W 경고 · jobid 로 한 번 · 카탈로그 한 글자 레벨은 이름으로) ·
  **멈춤 의심 = 진행 현황(`bareosLive.corpView`)이 신선할 때만**(Summary 배지와 같은 규칙 — 조회를 새로 일으키지 않는다 · 지금의 상태라 기간과 무관) · 수집 오류 = Veeam 서버 읽기 실패 · 인증 정지 · EM · Bareos Director(폴러 메모리).
  **오류 원문은 관리자 판본만**(Veeam 은 serverView 가 이미 가림 · Director 는 비관리자에 코드만 · EM 은 빈 문자열).
  ⚠ **Veeam 작업 메시지는 byVm 항목의 Symbol 키(`parse.js TASK_MSG`)로만** — 처음엔 일반 속성(`lm`)으로 넣어 **`/veeam/vcenter` 응답(byVm 그대로)과 Detail 행에 원문이 가림 없이 실렸다**
  (v2.766 `publicTaskMessage` 규칙 위반 — 커밋 전 자체 검토에서 발견). JSON 은 Symbol 키를 싣지 않으므로 어떤 응답에도 원문이 없고, 에러 로그만 `taskMsgOf` 로 꺼내 비관리자에게 VM 상세와 같은 가림을 건다.
  일반 속성으로 되돌리지 말 것(회귀 — 2838 ② 'Symbol 키').
- **전량 verify 가 잡은 3건(커밋 전 수정)**: ① 관리자 상태 변경 라우트(알림 PUT · 지금 보내기)에 전체 범위 게이트 태그가 없었다 — 핸들러 안 판정만으로는 `archScan route-gate-missing` 이 warn(→ `fullScopeOnlyWith` 를 미들웨어로 · 핸들러 판정과 이중) ·
  ② 에러 행 모으기에 `rows.push(...)` — 인벤토리 규모 배열 스윕(→ `util/pushAll`) · ③ `?? '—'` 뒤 단위('—대')(→ 값이 있을 때만 수 · 단위).
  ④ **CI 가 잡은 1건**: ①에서 더한 게이트 이름 `alertFullScope` 가 `scripts/api-doc.mjs GUARD_NOTE` 에 없어 API.md 가 '뜻을 모르는 게이트' 를 밝혔다(`apiDoc2563`) — 게이트를 더한 뒤 전량 verify 를 다시 돌리지 않고 관련 테스트만 돌린 탓이다. 새 게이트 이름은 용어집에 함께 적을 것. 시각을 모르는 결과는 넣지 않는다. 같은 원인 = 출처 · 결과 · 잡 · 메시지 앞 40자. 새것 먼저 · 상한 1,000(수는 전부).
  joblog 원문은 2차(지금은 상태 · jobid · 레벨 + 열기 → Bareos 실행 이력).
- **두 라우트 공통**: 잡 · VM 이름이 있어 **Detail 이 거부된 계정은 403**(`detailToolOk` — 찾기와 같다) · 범위 = scope 교집합 · 응답 캐시 60초(키 = scopeKey · 역할 · 리비전 — 에러 키에는 표시 리비전 m 을 넣지 않는다: 정책을 쓰지 않는다,
  `backupMarks2784` 의 'm 셋' 고정과도 맞다) · 화면은 폴링하지 않는다(처음 · 기간 · 새로고침) · 도구 키는 `/tools/backup-summary/*` 접두로 그대로(toolAccess).
- **용량과 일정 — 왼쪽 카드**: 법인별 막대 = Summary 법인 줄 pa(`vbytes` · `bbytes` — 읽은 VM 이 없으면 그 쪽 null) · 한쪽을 못 읽은 법인 '*' · **30일 선은 'Veeam 저장소 사용(EM)'** 이라고 밝힌다(시안의 '백업된 용량 추이' 가 아니다 —
  그 이력은 없다) · 선은 창 안에 값이 있는 저장소가 **모두** 값을 가진 날만(`repoSeries30` — 부분 합은 추이에 넣지 않는다) · 저장소 여유 경고 = EM 90% 넘은 곳 + **남은 일수 추정**(`repoDaysLeft` — 30일 안 사용 증가 기울기 · 이틀 미만 · 증가 없음은 null '추정 불가').
  Bareos Full 풀 가득 참은 '—(2차 수집 뒤)'.
- **백업 안 된 VM 일일 메일(`veeam/staleAlert.js` · 메일 종류 `backup-stale`)**: 설정 `backup-stale-alert.json`(원자적 쓰기 · 손상 보존 · **못 읽으면 저장 거부 + 보내지 않음**) · 상태 `backup-stale-alert-state.json`(상태 파일 — 백업 감시 제외).
  틱 1분 · 메일 전역 · 이 종류 · 이 설정이 모두 켜졌을 때만 **계산도** 한다 · 포탈 시각으로 정한 시각 뒤 하루 한 번 · 실패면 30분 뒤 · 하루 3번까지 · '지금 보내 보기' 는 오늘 기록을 바꾸지 않는다 · 계산 시한 5분(넘으면 결과를 포기해 재진입 가드를 푼다 —
  계산기는 signal 을 받지 않는 읽기 전용 집계라 `util/deadline.withDeadline` 으로는 가드가 풀리지 않는다) · 데모 · 엣지는 돌지 않는다. 계산은 라우트가 등록한 provider(시스템 계정 · 전 법인 · 화면 찾기와 같은 `staleData`).
  본문은 값 전부 이스케이프 · 포탈 링크 없음(메뉴 경로를 글로) · 모름 행은 목록에 넣지 않고 수만 · 앞 200대. 라우트: GET 은 범위 계정에 `hidden`(설정을 싣지 않는다) · PUT · 지금 보내기는 **관리자 판본(`isAdminDetailUser` — 데모 제외) + 전체 범위**만 ·
  없는 법인 400 · 감사 `backup-stale-alert.save` · `.send` · 지금 보내기 1분에 한 번(429).
- **Chromium**(목 서버 · 1440/400): 오류 0 · 페이지 가로 넘침 0 · 1440 에서 카드 안 가로 스크롤 0(400 은 일정 띠 · 에러 표만 카드 안에서 스크롤 — 의도). 잡은 결함: 에러 표 '열기' 열이 1440 에서 잘림(→ 법인 칸 130px 말줄임 · 메시지 260px · 표 1000px) ·
  7일 칸이 6+1 두 줄(→ 칸 76px) · 법인 이름이 90px 에서 잘림(→ 150px) · Bareos 레벨이 'I' 한 글자(→ 이름) · 시각 입력칸 '08:30 A' 잘림(→ 132px). 거르기(결과 · 솔루션) · 기간 7일 · 법인 펼침 · 알림 패널 확인.
- 남긴 것(2차): Director 스케줄 · 풀 · 보존 수집(띠의 Director 줄 · 'Full 풀 가득 참' · 카드의 풀 사용) · joblog 원문 요약(에러 메시지 칸) · Veeam 잡 반복 주기(7일 칸의 사흘째부터).
  진행 중 질문 'Summary 에도 실제 백업 묶음을 둘지' 는 답이 없어 정책 기준을 유지했다.

## Backup v2.837 Summary 를 시안 ① 에 맞춤 — 숫자 6칸 · 두 카드 · 도구 줄 · 트리 체크 · 찾기 보강(2026-10-31)

사용자 지적 '시안하고 구현된 거하고 차이가 너무 많아, 왜그래???'(OC2 화면 3장 — 2.835.0 화면이었다: 2.836.0 게시는 20:26 KST, 그림은 21:39 이고 부제가 2.835 문구) → '시안대로 다 맞춰줘, 2차는 그 다음에'.
사용자 결정: 두 릴리스(2.837 = 이 절 · 2.838 = 용량과 일정 · 통합 에러 로그 · 일일 메일) · **자료가 없는 수는 출처를 바꿔 채우고 표기** · 알림은 일일 메일(2.838) · 검증 '표준'. 계획은 Fable, 구현은 Opus.
정직 기록: 1-b(2.836) 보고에 '시안 구성을 따랐다' 고 썼지만 도구 줄 · 체크박스 · 찾기의 법인 선택 · CSV · 조치 · 카드의 저장소 · 라이선스 · 다음 창 등은 **여쭙지 않고 뺐다** — 이번에 채웠다.
회귀 `server/test/backupSummary2837.test.js`(6건) · 웹 `views/tools/backupSummary2837.test.js`(13건) · 갱신 `backupSummary2836`(서버·웹) · `backupPriority2787`(캐시 키 w) · `audit2781c` · `audit2785f` · `backupViewText`.
변이 — 새 코드 22/22(처음 12/22 → 경계 테스트 보강) · 1-b 세트 22/22(2건은 줄이 바뀌어 건너뜀 — 그중 '모름을 n 에' 는 새 모양으로 따로 잡음, '다음 예정 최댓값' 은 새 세트 nextAt 2건이 맡는다).
- ⚠ **작업 사고(정직 기록 — 되풀이하지 말 것)**: 1-b 변이 스크립트(`mut2836.py`)를 바뀐 코드에 다시 돌리다 한 항목의 패턴이 없어 **중간에 멈췄고, 직전에 넣은 변이('마지막 백업 = 최솟값')가 파일에 남았다**.
  그 뒤 '건너뛰기' 로 고친 스크립트는 그 파일을 원본으로 읽어 변이를 그대로 되돌려 놓았고, 그 상태로 **커밋 · 푸시까지 됐다**(Chromium 의 법인 줄 '마지막 백업' 값도 그때는 가장 이른 성공이었다 — 배치 확인은 유효).
  **전량 verify 가 잡았다**(backupSummary2836 ① '마지막 백업 = 가장 늦은 성공'). 게시 전에 고쳤고 main 의 2.836.0 에는 없다. 규칙: 변이 스크립트는 **변이마다 try/finally 로 원본 복원** · 시작 전 체크섬을 남기고 끝난 뒤 대조 ·
  스크립트가 멈추면 `git diff origin/main` 의 지워진 줄을 먼저 본다 · 변이를 돌린 뒤에는 대상 테스트를 **원본으로 한 번 더** 돌린다(`docs/rules/common.md` 에도 적었다).

- **숫자 6칸(시안 그대로)**: 보호 대상 VM · RPO 충족(기준 라벨 24시간·3일·7일 — 값은 Detail 과 같은 1·3·7일) · **보호 안 됨 · 확인 안 됨**(보호 안 됨 = 정책 BackedUp 인데 성공 백업이 한 번도 없다고 **확인** + 확인 필요 ·
  확인 안 됨 = 백업 안함이 아닌데 결과를 모름(정책 모름 포함) — 둘은 겹치지 않는다) · 지금 실행 중(Veeam + Bareos 원장 · 결과가 오래된 Veeam 서버가 있으면 '≥' — v2.781 B-B1 규칙) ·
  최근 24시간 백업(VM 마지막 결과 — Veeam · Bareos 따로 · 취소는 실패 · 백업 기간 = 시작을 아는 것만 · 가장 오래 걸린 법인) · 백업된 용량(Veeam 복원 지점 크기 합 + Bareos VM 마지막 실행 크기 합 — **카탈로그 전체 합이 아니다**, 표기).
- **자료 경로**: `veeam/parse.js matchToVcenter` 가 VM 마다 `sz`(복원 지점 크기 합 — 서버가 여럿이면 더함) · `nr`(그 VM 이 든 잡의 다음 실행 중 가장 이른 것) · `lrs`(마지막 task 시작)를 모으고
  `vmBackupView` 가 v 에 싣는다(모르면 키 없음 — 0 이 아니다). Bareos 칸 `sa`(마지막으로 끝난 실행의 시작 — 시작 ≤ 끝일 때만). 데모 Veeam 도 같은 칸을 만든다.
- **다음 예정 = Bareos 그룹 회차 + Veeam 잡 다음 실행 중 지금 뒤 가장 이른 것**(1차 D6 은 그룹만이었다 — Veeam 일정을 이미 읽고 있어 넣었다). 서버 `backupSummaryAgg.nextAtOf` ↔ 웹 `backupViewText.nextOf` 한 쌍(테스트 대조) · 지난 시각은 버린다 · Detail 도 같이 바뀌었다.
- **찾기 기준 'policy'(정책에 맞는 백업만)**: 정책 Veeam 이면 Veeam 결과만, Bareos 면 Bareos 결과만, 그 밖(SSH·확인 필요·모름)은 전부. 서버 `backupPolicy.staleSrcOf` ↔ 웹 짝. 'SSH 만' 은 고를 수 없는 항목(결과를 아직 읽지 않는다).
- **두 카드**: Veeam = B&R 서버 수 · EM · 잡(EM — **전체 범위 계정만**, 범위 계정은 null · /tools/backup-em 과 같은 게이트) · 보호 VM · 7일 성공률(VM 마지막 결과 기준 — 잡 세션 수가 아니다) · 저장소 사용(EM 저장소 합 · 90% 넘은 곳) ·
  다음 창(가장 이른 Veeam 다음 실행 · 1시간 안 VM 수) · 인증 실패 · 라이선스. Bareos = Director(범위 안 법인이 쓰는 것) · 잡 · 그룹 · 보호 VM · 7일 성공률 · **풀 사용은 '— 2차 수집 뒤'** · 다음 회차(그룹 · 1시간 안 그룹 수 · Director 스케줄 '—(2차)') ·
  멈춤 의심 · 미등록 · 방식 불일치(잡이 있는데 정책이 Bareos 가 아님 — 정책 모름은 세지 않는다) · Director 조회 실패(폴러 메모리 · ok:false 만).
- **멈춤 의심은 진행 현황의 판정(`bareosLive.corpView`)을 그대로 쓰되 그 조회가 신선할 때만**(LIVE_IDLE_MS 안 · live.ok) — Summary 가 Director 상태 조회를 **새로 일으키지 않는다**(진행 현황 탭이 열려 있을 때만 값이 있다 · 아니면 '—' + 안내). 키 없음 = 모름(0 이 아니다).
- **도구 줄(`BackupSummaryBar`)**: 트리 표와 찾기 결과가 **한 선택**을 쓴다 · **선택은 한 법인 안에서만**(다른 법인 체크박스는 막고 pick 도 무시) · 저장은 Detail 과 같은 PUT(서버가 역할 · 조회 밖 404 · 쓰기 밖 403) ·
  화면의 쓰기 가능은 법인 줄 `w`(marksWritable 과 같은 판정) — 그래서 **Summary 캐시 키에 쓰기 가능 법인 집합(`writeKeyOf`)** 을 넣었다(같은 범위라도 operator · viewer · writeVcenters 가 다르다). 넘기기 3종은 Detail 과 같은 handoff.
- **찾기 보강**: 법인 하나(`vc` — 범위 밖 · 없는 법인 404) · '실패만 반복'(모름은 세지 않는다) · 결과 행에 실제 백업 칸 자료(v · b — 웹 veeamCell · bareosCell) · 조치 열(Veeam 없음 → 백업 실행 · Bareos 잡 없음 → 대상 등록 · 실행 중 → 진행 현황 · 정책 미정 → Detail ·
  권한이 없는 화면은 Detail) · **CSV `GET /tools/backup-summary/stale.csv`**(CSV 권한 · Detail 거부 403 · exportBusy 동시 1건 · 감사 · 행 상한 없이 전부 · 화면과 같은 판정).
- **트리 표**: 체크박스(법인 = 펼친 뒤 · 폴더 · VM) · 법인 줄 배지(멈춤 의심 · Director 엣지 대행 · Veeam 인증 실패 · Veeam 만/Bareos 만 — 매핑을 모르면 단정하지 않는다) · VM 행 = 상태 점(RPO) · 이름 · OS · 정책 칩('BackedUp Veeam' 하나로) ·
  백업 칸 = 실제 백업(마지막 결과) · 찾기 = 법인 이름 + **펼친 법인 안의 폴더 · VM**(읽지 않은 법인은 이름만).
- **Summary 에서 뺀 것(시안에 없음)**: 업무 중요도 카드(Detail 에 그대로). 범위 옵션 라벨 '오래된 백업 기준 N일 초과' → 'RPO 기준 24시간·3일·7일'(Detail 과 공용 · 같은 값).
- **Chromium**(목 서버 · 1440/400): 오류 0 · 페이지 가로 넘침 0 · 1440 에서 숫자 6칸 한 줄 · 트리 · 찾기 표 가로 스크롤 0. 잡은 결함: 24시간 값 두 줄(→ 21px nowrap) · VM 이름이 배지 셋에 밀려 'mq-us…'(→ 첫 열 330px · 칩 하나) ·
  찾기 표 1440 에서 161~298px 넘침(→ 폭 고정 상자 + 이 표만 8px 여백 — 표 자동 배치는 td maxWidth 를 무시한다). 정책 저장(2대 → 확인 필요) · 다른 법인 체크 막힘 · 법인 하나 찾기 · 조치 4종 · Detail 다음 예정(그룹 · Veeam) 확인.
- ~~남긴 것(2.838)~~ → **2.838.0 에서 했다**(위 v2.838 절): 용량과 일정 구획(법인별 용량 막대 · 30일 추이 · 저장소 여유 경고 · 다음 24시간 띠 · 7일 요약 · 겹침 경고) · 통합 에러 로그(24h/7d/30d) · '이 조건을 알림으로(메일)'.
  그 뒤 2차: Director 스케줄 · 풀 · 보존 수집(카드의 '풀 사용' · '스케줄' · 띠의 Director 줄을 채운다). Summary CSV 의 예전 스냅샷 열은 그대로.

## Backup v2.836 Summary 개편 — 법인 › 폴더 › VM 트리 표 · BackedUp 세 묶음 · 전체 법인 백업 안 된 VM 찾기(백업 메뉴 개편 1-b — 2026-10-31)

사용자 요청 '서머리에는 veeam/bareos/ssh 3개를 합쳐 BackedUp · 백업안함 · 확인필요 3개의 합계' · '서머리 화면에서 폴더를 클릭하면 VM list' · '1의 폴더 구조도 같은 모양으로' · '써머리/detail 화면에서 Clone/snapshot 관련 문구와 기능 제거' · '지정한 시간만큼 백업되지 않은 VM 찾는 기능' + 시안 ① Summary.
사용자 선택(1-a 와 같다): 검증 '표준' · 결정 D1~D8. 진행 중 질문 'Summary 에도 실제 백업 묶음을 둘지' 는 답이 없어 **정책 기준(사용자 정의 그대로)** 으로 만들었다(실제 · 불일치 · RPO 는 숫자 줄과 솔루션 카드에 따로).
회귀 `server/test/backupSummary2836.test.js` · 웹 `views/tools/backupSummary2836.test.js` · 갱신 `backupMarks2784`·`backupPriority2787`(캐시 키 · 라우트 수) · `audit2781c`·`audit2782d`·`backupViewText`(예전 Summary 화면 모양). 변이 검증 24/24(`veeam/backupSummaryAgg.js`).

- **법인 줄 수는 Detail 과 같은 VM 행을 센 값**: `routes/api/veeam.js backupVmRows` 하나가 Detail · Summary · 전체 법인 찾기의 VM 행을 만든다(vmBackupView → withBareos → policyFields + 다음 예정). Summary 는 `backupSummaryAgg.addSiteVm` 으로 세기만 한다 —
  웹 폴더 집계(`buildTree` · `addPolicyAgg`)와 같은 VM 행에 같은 수(웹 테스트 대조). 정책을 하나도 모르면 pol null(0 이 아니다) · 합계는 그 법인을 빼고 `polUnkSites` 로 센다(화면 '*').
- **RPO**: 백업 안함은 대상 아님 · 정책을 모르면 모름(결과가 있어도 충족으로 세지 않는다 — 백업 안함인지 모른다) · 한쪽 결과를 모르면 모름. 웹 rpoCell 과 같은 갈래(서버 테스트가 같은 입력으로 대조). 1·3·7일을 서버가 한 번에 센다.
- **트리 표**(`BackupSummaryTree.jsx`): 법인 줄은 서버 집계 · 법인을 펼치면 그 법인의 `GET /tools/backup-detail`(60초 캐시)을 `buildTree` 로 그린다(판정 코어 하나 · 펼칠 때 1회 · 늦은 응답 버림 · 범위 옵션·새로고침이 바뀌면 열린 법인만 다시).
  처음엔 폴더가 접힌 채(맨 위가 데이터센터 하나면 그것만 연다) — 폴더를 눌러야 VM 이 보인다. Detail 이 거부된 계정은 펼치면 권한 안내(403). 법인 줄 정렬은 머리 버튼(aria-sort · 모르는 값은 늘 뒤).
- **전체 법인 찾기**(`GET /tools/backup-summary/stale` · `BackupSummaryStale.jsx`): VM 단위 = Detail 도구 데이터라 `detailToolOk` 가 아니면 403 · scope 교집합 · 기간 1~999 정수(아니면 400) · 행 500 상한(수는 전부) · 캐시 60초(키 = 범위·역할·리비전 + 쿼리).
  판정은 backupPolicy.staleOf(웹 findStale 과 같은 수·같은 순서 — 테스트 대조). 화면은 구획을 처음 펼칠 때와 '찾기' 때만 부른다(폴링 없음) · 조건은 'backup-summary.stale' 에 따로 기억 · 조건이 바뀌면 '지난 조건의 결과' 를 알린다.
- **Summary 에서 뺀 것**(사용자 요청 '스냅샷 제거' + 시안): 스냅샷 KPI · 커버리지 막대(둘 다·Veeam 만·스냅샷만) · 법인별 표 · 바로가기 줄 · 우선순위 VM 표(스냅샷 잔존 탭 포함) · 주의가 필요한 곳 · '두 기준' 안내.
  판정 함수(attentionList · quickTone · coverageOf · priorityView)와 서버 priority 응답은 그대로 남아 있다(화면만 바뀜 — 다른 화면이 다시 쓸 때 · 지우면 별건으로).
- **정정(v2.835 기록)**: 2.835.0 릴리스 노트와 위 v2.835 단락의 'Summary · Detail 에서 Clone · 스냅샷 문구와 기능을 뺐다' 는 **Detail 만** 맞았다 — Summary 는 이번 2.836 에서 뺐다(2.835 웹 테스트도 Detail 만 검사했다).
- **Chromium**(목 서버 · 1440/400): 오류 0 · 페이지 가로 넘침 0. 1440 에서 트리 표 · 찾기 표 가로 스크롤 0(숫자 카드 4열 × 2줄 — 7+1 로 홀로 남던 배치를 `minmax(min(250px, calc(50% - 5px)), 1fr)` 로) · 400 은 표가 카드 안에서 스크롤.
  잡은 결함: 숫자 카드 7+1 · '복원 지점' 머리 두 줄 · 법인을 펼치면 첫 단계 폴더가 모두 열려 VM 이 쏟아짐 · 솔루션 카드 링크 대비 낮음 · 찾기 표 300줄 한 번에(→ 50줄 + 전부 보기) · 찾기 표 마지막 'Detail ›' 칸이 1440 에서 가려짐(→ 법인 이름이 Detail 링크).
- 남긴 것: Summary CSV(`backup-summary.csv`)에는 예전 스냅샷 열이 그대로 있다(화면만 바꿈) · 백업된 용량(Veeam 복원 지점 크기 미수집 — 3차 EM) · 24시간 스케줄 띠(Director 스케줄 2차 · Veeam 잡 일정 3차) ·
  통합 에러 로그(Bareos joblog 2차 · EM 세션 3차) · Bareos 진행 중 백업 수(진행 현황 탭에만) · SSH 백업 기능 · '이 조건을 알림으로'.

## Backup v2.835 메뉴 4탭 · 백업 정책 5범주 · Detail 개편 · 백업 안 된 VM 찾기(백업 메뉴 개편 1-a — 2026-10-31)

사용자 요청 '백업 관련 메뉴를 Summary · Detail · Veeam · Bareos 4개로 개편' + 시안(https://claude.ai/artifact/9TZ6rkhZGhKd2hSy696qfm — 정책 5범주 · 백업 정책 아이콘 줄 · 백업 등록 줄 · '지정한 시간만큼 백업되지 않은 VM 찾기' · Summary·Detail 에서 Clone/스냅샷 제거).
사용자 선택: 1-a → 1-b 두 릴리스 · 검증 '표준'(바뀐 모듈 테스트 + 전량 verify + Chromium 1440/400 + 판정 코어 변이 검증 · 반증 에이전트 없음) · 결정 D1~D8 기본값.
회귀 `server/test/backupPolicy2835.test.js`(판정 코어 · 웹·서버 staleOf 대조 · 쓰기 규칙 · 라우트) · 웹 `views/tools/backupPolicy2835.test.js` · 갱신 `backupMethod2803`·`backupMethodCheck2816`·`backupMarks2784`·`backupViewText`·`backupRunText`·`bulkSticky2810`.
변이 검증 18/18(판정 코어 `veeam/backupPolicy.js` · 쓰기 값 검증).

- **두 축을 섞지 않는다**: 정책(p) = 사람이 정한 값(backupMarks method) · 실제(a) = 포탈이 읽은 것(Veeam 대조 v · Bareos 잡 b). 판정 코어는 서버 `veeam/backupPolicy.js` 하나 —
  Detail 응답 VM 행에 `p a mm lok e nx` 를 싣고, 웹은 그리기와 '찾기' 의 창(N 시간·일·주) 비교만 한다(`staleOf` 는 서버·웹 한 쌍 — 테스트가 같은 입력으로 대조).
- **정책 5범주**(Veeam · Bareos · SSH · 백업 안함 · 확인 필요): 저장값 ''·clone·config 는 화면·집계에서 '확인 필요'(D1·D2 — 저장값은 그대로 둔다).
  쓰기는 `WRITE_METHOD_VALUES` 5개만(clone·config 저장은 400) · 읽기 `METHOD_VALUES` 는 예전 값을 계속 받는다(되돌릴 수 있게). 아이콘 줄·상세 칸·단축키(V·B·S·N·K) 모두 5개.
- **정책≠실제(D4)**: 정책 Veeam 인데 대조에 없음 · 정책 Bareos 인데 잡 없음 · 정책 백업 안함·확인 필요인데 Veeam 대조나 Bareos 잡이 있음.
  판단에 필요한 쪽을 모르면(행에 v 키 없음 · Bareos 원장 못 읽음 · 표시 파일 못 읽음) **모름**(null) — 불일치로 세지 않는다. SSH 는 실제를 읽는 기능이 없어 불일치로 세지 않는다(D3 — 실제 열 '모름').
- **마지막 성공(D5)** = Veeam 마지막 백업 완료(lb) · Bareos 마지막 성공(T·W) 중 늦은 것. '한 번도 없음' 은 두 쪽 모두 없다고 **확인**됐을 때만(한쪽이라도 모르면 never=null).
  Veeam 대상인데 완료 시각을 모르면 복원 지점 0 일 때만 '없음' · 지금 도는 실행은 성공으로 치지 않는다.
- **에러 24h(D7)**: Veeam 마지막 task 결과 fail·warn(끝난 시각 `lrt` — `veeam/parse.js` 가 새로 싣는다) · Bareos 마지막 실행 error·canceled·warning. 시각을 모르는 결과는 넣지 않는다.
- **다음 예정(D6)** = 그 VM 이 든 Bareos 그룹 예약의 다음 회차(`routes/api/veeam.js bareosGroupNext` — `groupSchedule.nextSlot`). 그룹 파일을 못 읽으면 빈 맵('—' — 없다고 단정하지 않는다).
  Detail memo 키에 그룹 rev(`g`)를 넣었다(그룹 저장 뒤 묵은 값 방지). Veeam 잡 일정은 3차.
- **백업 안 된 VM 찾기**(`BackupStaleFinder.jsx`): 최근 N 시간·일·주 · 기준(전부·Veeam·Bareos) · 백업 안함 정책 제외 · 켜진 VM 만 · 한 번도 없음 포함.
  창 안에 아는 성공이 하나라도 있으면 다른 쪽을 몰라도 대상이 아니다 · 판단에 필요한 쪽을 모르면 '모름' 으로 따로 센다(미달로 단정하지 않는다).
  '결과 모두 선택' 은 모름을 빼고 Detail 선택에 더한다 · 조건·펼침은 이 브라우저에 기억(localStorage — 못 써도 동작).
- **메뉴 4탭**: Summary · Detail · Veeam · Bareos. Veeam = 하위 탭(서버 · EM · 라이선스 / 백업 실행) — **도구 키는 그대로**(`backup-em`·`backup-run` — 라벨만 'Backup 현황 · Veeam', 옛 이름은 aka).
  Detail 에는 Clone·스냅샷 문구·기능을 두지 않는다(사용자 요청 — 웹 테스트가 주석을 뺀 코드에서 막는다). 저장값 clone·config 는 '확인 필요' 로 보인다.
  ⚠ 정정(v2.836): 처음 이 줄은 'Summary · Detail' 이라 적었지만 2.835 는 Detail 만 바꿨다 — Summary 는 v2.836 에서 뺐다.
- **Bareos 그룹 등록 넘김**: Detail 에서 고른 VM 을 sessionStorage 로 넘기고(`saveBareosGroupHandoff`) 백업 그룹 탭이 **같은 vCenter 일 때만** 새 그룹 편집으로 연다.
  다른 그룹 소속·고를 수 없는 VM 은 첫 화면부터 뺀다(`pickable` — 정리 효과와 같은 규칙). 'SSH 스크립트 등록' 은 버튼만(준비 중 · 비활성).
- **Chromium**(목 서버 · 1440/400): 오류 0 · 페이지 가로 넘침 0. 1440 에서 상세 칸을 닫으면 표 가로 스크롤 0, 열면 카드 안 240px 스크롤 —
  이름 열 230px · 불일치 칸은 짧은 문구 + 말줄임(긴 이유는 title) · '복원 지점' 머리 nowrap 으로 잘림·4줄 줄바꿈을 없앴다(`GRID_MIN` 1080). 400 은 표가 카드 안에서 스크롤.
- 남긴 것: Summary 법인›폴더›VM 트리 표(BackedUp = Veeam+Bareos+SSH · 백업 안함 · 확인 필요 합계 · 폴더 누르면 VM 목록)와 전체 법인 '백업 안 된 VM 찾기' API 는 **1-b(2.836)**.
  백업된 용량(Veeam 복원 지점 크기 미수집 — 3차 EM) · 24시간 스케줄 띠(Director 스케줄 2차 · Veeam 잡 일정 3차) · 통합 에러 로그(Bareos joblog 2차 · EM 세션 3차) ·
  SSH 백업 기능(스크립트·일정·자격증명 — 별도 설계) · '이 조건을 알림으로' 는 그 뒤.

## Bareos v2.834 진행 현황 개선(Director 상태 · 멈춤 의심 · 진단 원문) · 백업 대상 OS 구분(2026-10-31)

사용자 요청 ① 실제 OC2 화면(6시간 넘게 '실행 중' · 속도 모름 · 24시간 평균 '—' · 성공 37건) 을 보내며 '개선해줘 — 클로드 디자인도 사용해서' · 사용자 선택: 네 가지 모두(평균 바로 계산 · Director 상태 문구 · 멈춤 의심 · 진단 원문) · 시안 먼저 확인(시안 6판 확정 '진행해').
② 작업 중 추가 요청 '백업 대상 VM 볼때 windows/linux 구분해서 보는 기능 추가'. 회귀 `server/test/bareosLive2833.test.js`(⑦) · `server/test/osKind2834.test.js` · `bareosRoutes ④⑤` · 웹 `bareosLiveText.test.js` · `bareosText.test.js`.

- **Director 상태(`status director`)**: 같은 조회 틱에 Director 마다 한 번(FD 가 없어도 묻는다 — 'no-client' 여도 Director 표는 보인다). `liveParse.parseDirStatus` 는 'Running Jobs:' 절만 읽고 Terminated·Scheduled 절에서 멈춘다 ·
  줄마다 `indexOf(' is ')`·`' has '` 로 상태 문구를 자른다(정규식 `(.{0,240}?)\s(is|has)\s(.{1,200}?)` 는 긴 줄에서 역추적 위험 — 300줄 0.5초 미만 시험) · 사유 키(`dirReasonOf`)는 문구 낱말로만 정한다.
  원문 모양(dird ua_status.cc 표)은 **실환경 미확인(추정)**. JSON-RPC 오류는 'jsonrpc' 실패(잡 0개 성공 아님) · 세션이 끊기면 남은 FD 는 'skipped'.
- **판정(`routes/api/bareosLive.js runningRow`)**: FD 가 그 jobid 를 보고하거나 Director 가 'is running' 이면 실행 중 · Director 가 아직 시작 전 사유(maxjobs·created·priority·starttime)면 원장이 실행 중이어도 **대기** ·
  멈춤 의심 = 실행 중 3시간(`STUCK_AFTER_MS`) 이상 + **그 법인 FD 조회가 성공**했는데 그 잡을 보고하지 않음('no-report') 또는 지금 속도 0('zero'). FD 조회가 실패했으면 멈춤으로 단정하지 않는다(모름).
  대기는 사유별로 묶고(`waitGroups` — Director 표에 없으면 'unknown') 오래 기다린 순. 마운트 대기 등 '실행 중' 이 아닌 Director 문구도 그대로 보여 준다.
- **24시간 평균을 바로**: v2.833 의 `lastRate` 는 그 뒤에 끝난 실행부터 쌓여 처음엔 비었다(OC2 화면 '—') → `lastGoodRate` 가 `lastRate` 가 없으면 원장 `lastRun`(끝난 T·W · 바이트 > 0 · 시작<끝)으로 계산 · 24시간 안에 끝난 것만.
- **진단 원문**: 전체 범위 관리자 판본만(`!scopedVcenterIds && isAdminDetailUser` — 데모 계정·범위 계정 없음 · 캐시 키에 `x0/x1`). 마지막 조회 원문의 **앞 4KB**(`rawHead` — 제어 문자는 공백), 메모리만 · 엣지 회신도 4KB 로 자른다(`sanitizeEdgeResult`).
  주소·비밀번호는 원문에 없지만 VM 이름·경로는 보일 수 있다(화면이 밝힌다). 실환경 원문 모양이 다르면 사용자가 이 원문을 보내 파서를 맞춘다.
- **데모**: Director 는 4초 미만 실행을 'is waiting execution', FD 는 4초 미만 실행을 보고하지 않는다(둘이 어긋나 '실행 중인데 실행 대기' 로 보였다 — Chromium 확인).
- **백업 대상 OS 구분**: 분류는 서버 한 곳(`inventory/osKind.js osKind` — vCenter `guestFullName` 문자열 → windows · linux · other · null). 빈 값·'unknown'(soapClient 가 값이 없을 때 넣는 글자)·인벤토리에 없는 VM 은 **모름**(기타로 세지 않는다).
  목록(`viewJob`)·등록 후보(`vm-candidates`)에 `os`·`guestOS`(200자)를 싣는다 — **지금 인벤토리 기준**(원장에 굳히지 않는다). 웹은 키만 받아 거른다(`bareosText.js OS_FILTERS·osCounts`) — 백업 대상 표의 OS 칩(기타·모름은 있을 때만)·VM 옆 배지 · 추가 창의 OS 선택·열.
  vCenter 의 게스트 OS 는 **사람이 VM 에 설정한 값**이라 실제 설치 OS 와 다를 수 있다(게스트 안에서 확인한 값이 아니다).
- 남긴 것: 백업 그룹 탭의 VM 트리에는 OS 구분을 넣지 않았다(요청 범위 = 백업 대상 보기). 멈춤 의심 3시간은 고정값(큰 Full 은 더 걸릴 수 있다 — 'FD 보고 없음/속도 0' 이 함께여야 표시).

## Bareos v2.833 진행 현황판(전체 법인 · 단일 법인 · 속도 상태) 규칙(2026-10-31)

사용자 요청 'BareOS ui 개선 — 진행 중인 백업 현황판, 클로드 디자인 사용, 전체 법인 · 단일 법인 · 백업 속도 상태' · 사용자 선택: 실시간 값은 **Director 상태 조회** · 시안 뒤 바로 구현 · 검증 표준.
시안 https://claude.ai/artifact/Bgr8WLF8UdNA1KtWpY5aQX · 회귀 `server/test/bareosLive2833.test.js` · `web/src/views/tools/bareosLiveText.test.js`.

- **왜 상태 조회인가**: 카탈로그(`list jobs`·`llist`)는 백업이 **끝나야** JobBytes 를 채운다(실행 중 0 — normalizeJobRow 가 null). 실행 중 진행량·속도는 FD 가 들고 있어 Director 콘솔 `status client=<FD>` 로 묻는다(`ops.liveStatus` · 읽기 전용 · MUTATING 아님).
  원문 모양(Bareos filed/status.cc 평문 `JobId N Job X is running.` · `Files= Bytes= AveBytes/sec= LastBytes/sec=`)은 **실환경 미확인(추정)** — `liveParse` 가 평문·JSON 으로 감싼 원문·구조화 JSON 셋 다 받는다.
  Director 가 JSON-RPC 오류로 거부하면(ACL·FD 이름) 잡 0개 성공으로 보지 않는다(시험 ④). 외부 입력이라 길이를 먼저 자르고 앵커 + 상한 반복만(ReDoS 비율 시험).
- **부하**: 화면이 열려 있을 때만(라우트 `touchLive` · 닫고 `LIVE_IDLE_MS` 뒤 멈춤) · 실행 중 잡이 있는 Director 만 · Director 들 병렬(`LIVE_CONCURRENCY`) + Director 마다 시한(signal) · 틱 재진입 가드 ·
  엣지 대행 Director 는 앞 요청이 대기열에 있으면 새로 넣지 않는다 · 주기 조회라 인증 정지된 Director 에는 보내지 않는다 · 데모 계정 요청은 데모 Director 일 때만 깨운다. 결과는 메모리만(파일 쓰기 없음).
- **판정**: 못 읽은 값은 null(속도 '모름' — 0 아님) · 합계는 아는 값만 더하고 모르는 법인 수를 따로 · 흐름은 **법인(vCenter)마다**(Chromium 확인: Director 단위로 두면 Director 하나가 법인 둘을 맡을 때 합계가 겹쳐 세졌다) ·
  전체 흐름에서 모르는 법인이 낀 칸은 부분 합이라 선을 끊는다 · FD 가 그 jobid 를 실행 중으로 보고하면 원장 상태(주기 폴러 60초)가 '대기' 여도 실행 중으로 본다 ·
  느림 = 지금 속도 ≤ 같은 VM 의 지난 성공 평균(원장 `lastRate` — 끝난 T·W 의 바이트 ÷ 소요, 다 읽었을 때만 · 더 새 jobid 만) × 0.5 · 시작 5분 뒤부터 · 기준이 없으면 판정하지 않는다.
  진척(읽은 양 / VM 용량)은 추정 — Incremental 은 바뀐 블록만 읽는다(화면이 밝힌다).
- **라우트** `GET /tools/bareos-backup/live`(admin · 관리 도구 bareos-backup — 조회 전용 v2.828 화면은 Director 에 닿지 않는 규칙이라 그쪽에 두지 않았다) · 조회 범위 법인만 · `memoJson` 5초 + scopeKey · 주소·콘솔·오류 원문 없음(코드만).
- **함께 고친 것(v2.831 결함)**: 자동 설정이 만드는 포탈 콘솔 Profile 의 `Command ACL` 에 **`delete` 가 없어** 보관 개수 정리(`delete jobid=`)가 거부됐다(화면은 '정리 실패'). 서버 `autoSetup.js` · 웹 `directorPrepBlock` 같은 줄에 추가(시험 ⑥이 대조).
  **이미 자동 설정한 Director 는 자동 설정을 다시 돌리거나 Profile 에 delete 를 직접 넣어야** 정리가 된다(설정 파일은 Director 에 있다 — 포탈이 원격에서 고치지 않는다).
- 남긴 것: 데모 Director 의 실행은 30초라 조회 주기(30초)와 겹치지 않으면 화면에 잠깐만 보인다(데모 한계 — 실제 백업은 수 분~수 시간). 단일 법인 화면에 '최근 끝난 잡 목록' 은 없다(원장의 끝난 실행에는 바이트가 없다 — 오늘 수·저장량만).

### (옮김) v2.828 작업 결과 창 — server/src/bareos/CLAUDE.md 에서 크기 상한으로 옮김(2026-10-31)

- **v2.828 작업 결과 창(웹 `bareosText`·`BareosBackupTool LogModal`)**: 크기 표기는 `decBytesText` 하나 — 10진 · 앞 4자리 **버림**(Bareos `edit_uint64_with_suffix` 와 같은 규칙.
  반올림하면 같은 창의 보고서 값과 0.1 씩 어긋났다) · 데모 보고(`mock/demo/bareos.js demoReport`)도 같은 규칙, 속도는 1000 B · 탭 본문 높이 고정(`LOG_PANE_H`). 회귀 `bareosJobDetail2828.test.js`.

## Bareos v2.831 백업 그룹 개편 · 보관 개수(카탈로그 삭제) 규칙·반증 확정분(2026-10-31)

사용자 요청(Claude Design 시안 K6hPXR6kC34xPfxebKGQwz) '법인 vCenter 의 VM 폴더에서 VM 을 골라 정책 그룹으로 · 원하는 이름 · 즉시 백업 · 매일/매주 지정 시각 · 백업을 몇 개 저장할지'.
보관 개수 구현 방식은 '포탈이 Full 단위로 정리'(권장안 — 질문 없이 진행하라는 지시로 권장안 채택, 보고에 밝힘). 회귀 `server/test/bareosGroupRetention2831.test.js`(순수 판정·작업 표·엣지 회신 — 변이 14건 전부 잡힘) ·
`server/test/bareosGroups2830.test.js` ⑦(저장·정리 통합·pruneDue·지문) · `web/src/views/tools/bareosGroupText.test.js`(시안 문구·보관 표지).

- **Bareos 에는 '잡마다 N개 보관' 이 없다**(보존은 풀·클라이언트의 기간). 포탈이 그룹 실행이 **끝난 뒤** VM 잡마다 `list jobs job=` → `groupRetention.pruneSelection` → `delete jobid=a,b,c` → **다시 읽어 실제로 사라진 jobid 만 '지움'**.
  카탈로그를 지우면 그 회차는 복원할 수 없다. 디스크는 볼륨이 풀 설정대로 재활용될 때 비워진다(화면이 밝힌다).
- **지우는 범위(되돌리지 말 것)**: 최근 N개의 성공(T·W, F·I·D) 복원 지점 중 가장 오래된 것의 **기준 Full**(바이트 > 0)보다 앞의 **끝난** 실행만. Full 을 못 찾으면 아무것도 지우지 않는다.
  반증 F1·F2·F3(재현): 같은 이름의 **복사·이전(C·M) 행이 있거나 · 성공 행의 jobid 순서와 시작 시각 순서가 어긋나거나(Migration·VirtualFull — 복원 체인은 시작 시각 순) · 시작 시각을 모르면 지우지 않는다**.
  F6: 0 B·바이트 모름 Full 은 기준이 아니다. 한 잡 한 번에 `PRUNE_MAX_PER_JOB`(200).
- **언제**: `pruneDue` — 보관 개수가 있고 · 마지막 실행이 무언가를 시작했고 · 그 실행으로 아직 정리하지 않았고 · 그룹 VM 의 실행이 모두 끝났을 때(실행 뒤 12시간이면 그대로).
  F5: 보관 개수를 **바꾸기만 해서는 돌지 않는다**(예전엔 저장 30초 뒤 대량 삭제 — 화면 안내 '다음 백업이 끝난 뒤' 와 어긋났다). v2.830 그룹(keep 없음)은 정리하지 않는다. 저장에 keep 이 없으면 그대로 둔다.
- **흔적**: 정리 결과 `lastPrune`(보유 범위·기준 Full 시각 범위·지움·실패·지우지 못함·**보냈지만 결과 모름**) · 지운 jobid 는 감사(`Bareos 그룹 보관 정리`). F4: delete 를 보낸 뒤 다시 읽기가 끊기면 `sent` 로 돌려 감사에 남긴다.
  `pruneJobs` 는 MUTATING(엣지 미회신 = 결과 모름 · 다시 보내지 않음) · 엣지 회신 정제 VALUE.pruneJobs(성공인데 deleted 배열 없음 = 결과 모름). 정리는 실행과 같은 Director 줄 · 그동안 그룹 실행·삭제 409 · 대상 잠금(jobLocks).
- **실행 이력**: `fires`(최근 30회 요약 — 지문 제외 필드) · 화면의 보관 중·정리됨·일부 정리 표지는 기준 Full 시각(VM 마다 범위)과 다음 회차 시각으로 정한 **추정**(카탈로그 시각 = Director 현지 시각).
- **화면**(시안 ①~④): 목록 = 그룹 카드(스케줄·보관·다음 실행 · 지금 백업 · '그룹에 없는 VM' 카드) · 만들기 = 왼쪽 폴더 트리(폴더 체크 = 고를 수 있는 VM 전부 · 다른 그룹 VM 잠김) + 오른쪽 정책
  (이름 · 매일/매주 · 요일 · 시각 · 레벨 · Full 요일 · 보관 −/+ 3·7·14·30·제한 없음 · 저장 위치) · '저장하고 지금 백업' · 상세 = 요약 카드 4 · 멤버 VM 표 · 실행 이력.
  400px: 그리드 칸은 `minmax(0, 1fr)`(표·트리의 최소 폭 640·600 이 칸을 키워 266px 넘쳤다) · `.input` 의 min-width 220 은 좁은 칸에서 `minWidth: 0`.
- **v2.831.1 사용자 결정 'OTP 붙이고 기본값은 제한 없음'**: 지울 범위가 넓어지는 저장(보관 개수를 정한 새 그룹 · 처음 정함 · 줄임 · 보관 개수가 있는 그룹에 기존 잡 VM 추가)만
  본인 OTP(`groupRetention.keepOtpReasons` 하나 — 웹 `bareosGroupText.keepOtpReasons` 와 같은 입력·같은 글자 시험). 늘리기·제한 없음으로 풀기·keep 을 보내지 않은 저장·잡 없는 새 VM 은 OTP 없이.
  라우트 순서: 범위 → updatedAt 409 → 입력 검사(precheck) → **OTP** → Director 잡 등록 → 원장 쓰기(쓰는 순간의 그룹으로 `check` 재판정 — 그사이 보관 개수가 늘었으면 409).
  코드를 보내지 않으면 검증을 부르지 않는다(실패 횟수를 올리지 않음 · 403 needOtp + 까닭). 미등록 계정은 403 needEnroll. 감사 상세에 '본인 OTP 확인'. 새 그룹 처음 값은 제한 없음(`NEW_GROUP_KEEP`).
  인증 꺼짐(개발·목)이면 서버는 OTP 를 보지 않는다(복원과 같은 규칙 — 화면은 6자리를 받는다). 변이 13건 전부 잡힘.
  반증 1인(OTP 우회 탐색 — 게이트 직접 우회 0건) 확정분: **F1**(재현) 대상을 지운 VM 을 다시 등록하면 같은 잡 이름이라 예전 등록 시절 이력이 OTP 없이 정리됐다 →
  `pruneSelection(..., { since: 원장 잡 createdAt })` — 그보다 먼저 시작한 행·시각 모름은 지우지도 세지도 않는다(⑨). **F4** OTP 확인 뒤 실패(등록 0·409)에도 화면이 코드를 비운다(1회용 — 같은 코드 재시도가 잠금으로).
- 남긴 것(정직 기록): ① 지울 **건수** 미리 보기는 없다(OTP 와 경고 문구만). ⓐ 반증 F2: '지금 백업' 을 N번 누르면 보관 창이 밀려 예전 복원 지점이 지워진다 — **사용자 결정(2026-10-31) '지금처럼 두기'**
  (최근 N개 보관의 정상 동작 · 저장 게이트 우회가 아니다. 수동 실행 뒤에도 정리하고 수동 실행에 OTP 를 받지 않는다 — 바꾸려면 사용자에게 다시 물을 것). ⓑ F3 설정 백업 복원(설정 소유자 전용)은 keep·VM 을 OTP 없이 되살린다(낮음).
  ⓒ 엣지가 v2.831.0 이면 since 를 모른다(정리 대행 시 ⑨ 미적용 — 엣지 업그레이드 뒤 적용). ② 실환경 미확인(추정):
  `delete jobid=` 쉼표 목록 구문·확인 질문 없음, Migration·Copy·VirtualFull 행 모양(지우지 않는 쪽으로 막았다). ③ 복원 잡이 Director 에서 도는 동안 정리가 그 체인을 지울 수 있다(F7 — bsr 은 명령 때 이미 만들어져 영향 없다고 추정).

## Bareos v2.830 백업 그룹 모듈 규칙·검토 확정분(반증 1인 — 2026-10-31)

사용자 요청 '전체 VM 에서 고른 VM 을 그룹으로 — 이름·스케줄·스토리지 지정, 나중에 수정' · 사용자 결정: 스케줄은 **포탈이 실행** · 관리 도구 새 탭 · 법인 전체 VM · 전체 검증.
회귀 `server/test/bareosGroups2830.test.js`(22건 · 변이 24건 전부 잡힘) · `web/src/views/tools/bareosGroupText.test.js`.

- **왜 포탈이 실행하나**: Bareos 에는 만든 잡의 Schedule 을 바꾸는 콘솔 명령이 없다(`configure add` 만). 그룹 잡은 **Director 스케줄 없이** 등록하고(`createBackupTargets({ schedule: '' })`),
  시각이 되면 포탈이 `run job=… level=… [storage=… pool=…] yes` 를 보낸다. 이미 Director 스케줄이 있는 잡을 그룹에 넣으면 두 번 돈다 — 저장 응답(`doubleScheduled`)·편집 창이 경고만 한다(고칠 콘솔 명령이 없다).
- **회차 판정은 `groupSchedule.js` 하나**(웹 `bareosGroupText.scheduleText` 와 같은 글자 — 테스트 대조). 시각은 **포탈 서버 현지 시각**(v2.901 — 그룹마다 `schedule.clock` 으로
  '현지 서버'(server · 옛 그룹 기본) 또는 '중앙 포탈'(portal · `DAY_OFFSET_MIN` — 프로세스 TZ 와 무관) 중 고른다. 아래 v2.901 절). 회차 열쇠 'YYYY-MM-DD HH:MM' 은 글자 순서 = 시각 순서 —
  `lastKey` 보다 앞선 회차는 보지 않는다(L1: 시계 역행 시 어제 회차가 lastKey 를 덮어 오늘 회차가 다시 나갔다). 스케줄을 만들거나 바꾼 시각(`anchorAt`) 앞의 회차는 돌리지 않는다.
  따라잡기 6시간(`CATCHUP_MS`) — 넘긴 회차는 `missed{reason:'down'}`. 돌 차례인 회차를 틱 전에 스케줄을 고치면 `missed{reason:'edited'}` 로 남긴다(M4 — 조용히 사라졌다).
- **한 번 이하**: 회차는 실행을 **보내기 전에** 원장 파일에 기록한다(`claimSlots` — 보내는 중 표지 `sending` 도 같은 쓰기). 한 틱의 차지·놓침은 **쓰기 한 번**(M1 실측: 그룹마다 쓰면 300그룹 691KB 에 3초 정지).
  실행 결과(`recordFire`)는 메모리 먼저, 파일은 `FIRE_FLUSH_MS` 뒤 모아서. `sending` 이 남아 있으면 보내는 도중 재시작한 것(화면이 알린다 — L2).
- **같은 Director 는 차례로**(L10 — 같은 분에 그룹 수십 개가 한 Director 에 세션을 동시에 열면 콘솔 동시 접속 상한에 걸린다, 상한 값 실환경 미확인) · 한 그룹 안은 `runJobs` 세션 하나 · 50개씩.
- **결과 상태는 다섯**: started · skipped(이미 실행 중·비활성·Director 에 없음·데모/실제 섞임·잡 없음·잠김) · **notsent**(세션 전 — 인증 정지·접속 실패·옛 엣지: 잡의 lastError 를 덮지 않는다 — L3) ·
  failed(Director 가 거부 — `jsonrpc` 오류 객체 포함) · **unknown**(엣지 결과 모름 · 명령 도중 timeout·closed·aborted·protocol·too-large — Director 가 받았을 수 있다 · L4). 0 으로 섞지 않고 따로 센다.
- **시한**: 중앙 시한 `RUN_DEADLINE_MS` = 엣지 **인출 대기 + 회신 시한** + 여유(M3 — 회신 시한만 보면 인출이 늦을 때 jobid 를 잃었다). 화면의 저장 대기는 서버 `relayLimits`(숫자를 박지 않는다) · 브라우저 시한은 '결과 모름'.
- **원장 `bareos-groups.json`**: 원자적 쓰기 · 손상 보존 · 못 읽으면 저장 503·예약 틱 정지 · 쓰기 실패면 메모리도 되돌린다. VM 하나는 그룹 하나(저장하는 순간 다시 본다 — 동시 저장 경합).
  수정은 열 때의 `updatedAt` 과 대조해 다르면 409(M2 — 다른 화면이 넣은 VM 이 조용히 빠졌다). 시스템 VM(템플릿·vCLS)은 서버도 거부(L6).
- **범위·데모**: 6개 라우트 모두 조회 밖 404 → 쓰기 밖 403(`bareosAccess`). 스토리지·풀 목록 GET 은 `readDirector({ demoOnly: isDemoGuest(req.user) })` 모양(**H1 확인** — 처음엔 데모 필터 없이 카탈로그를 읽어 데모 계정이 사람이 등록한 Director 에 닿았다).
  `audit2719b` 스윕은 실접속 함수 이름을 **대소문자 무시**로 찾는다(감싼 이름 `bareosCatalogOf(` 를 놓쳤다).
- **잠금**: 대상별 잠금은 `jobLocks.js` 하나(라우트 oneAtATime 과 그룹 실행) — 그룹이 보내는 사이 같은 대상 삭제·실행은 409. 그룹 실행 중에는 업그레이드 자동 적용이 기다린다(`inflight.js`).
- 남긴 것(정직 기록): ① **풀 지정**은 Job·JobDefs 의 레벨별 풀(Full·Incremental Backup Pool)이 있으면 Bareos 가 그쪽을 먼저 쓸 수 있다(L5 — 실환경 미확인, 화면이 안내한다 · `tools/bareos-probe.js` 로 확인할 것).
  ② 엣지 '결과 모름' 뒤 늦게 등록된 VM 은 그룹에 들어가지 않는다(L8 — 다시 저장하면 들어간다). ③ 스토리지·풀 목록은 조회 범위 안 법인 Director 의 이름만 범위 계정에도 보인다(L9 — 1:1:1 이라 그 법인의 이름).
  ④ 포탈이 꺼져 있으면 예약 백업이 돌지 않는다(설계 대가 — 6시간 따라잡기).

## Bareos v2.825.1 버그 점검 확정분(5축 + 반증 1인 — 2026-10-30)

사용자 요청 '버그 찾아서 수정'(범위 = Bareos 전체 v2.820 ~ v2.824 · 검증 = 표준 5축 + 반증 1인) + 진행 중 추가 '스크롤바 생기는거 없애줘'. 기준 cc620cc(v2.824.0).
5축(보안·정확성·동시성·화면·통합) → 반증 1인: **기각 0건** · 확정 8(G4·G9·G10·G11·G13·G14·G16·G17) · 부분 10(G1·G2·G3·G5·G6·G7·G8·G12·G15·G18 — 대부분 심각도 하향).
회귀 `server/test/bareosBugs2825_1.test.js`(G1~G8·G12·G15·G17 — 실제 api 라우터 + 가짜 Director TLS-PSK·가짜 SSH · OTP 켬) · `bareosBugs2825_1b.test.js`(G9·G18 — 가짜 중앙 HTTP) ·
웹 `bareosText.test.js`(targetLocks) · `backupRunText.test.js`(탭 줄). **변이 14건 중 13건 잡힘** — 남은 1건은 G3 의 서비스 층 이름 검사(정제 층이 먼저 막아 관측되지 않는 이중 방어).

- **A. Backup 현황 탭 줄 세로 스크롤바(사용자 스크린샷)**: `VeeamHeader.jsx` 탭 줄이 `overflowX:'auto'`(→ overflow-y 도 auto)인데 탭이 음수 아래 여백(-1px)으로 밑줄을 겹쳐
  내용이 세로로 1px 넘쳤다 — 화살표형 스크롤바 환경(Windows)에서만 보이고 헤드리스 Chromium 은 그리지 않아 지난 확인에서 못 잡았다. 아래 선은 `boxShadow: inset 0 -1px 0`,
  `overflowY:'hidden'`, 좁은 폭의 가로 스크롤바는 `.tabstrip-noscroll`(scrollbar-width none) — 탭 줄은 여전히 끌기·Shift+휠로 넘어간다.
- **G1 연결 시험 성공이 '시험하는 사이 바뀐 접속값' 의 인증 정지를 지움(부분 — 낮음, 새 경로)**: 정지 해제는 id 로 지우는데(authGuard), 라우트가 엣지 대행은 `sameNow` 판정 뒤
  같은 id 를 다시 지우고, 중앙 직접은 시험 시작 때 사본 기준으로 지웠다 → 그사이 저장된 틀린 비밀번호로 1회 더 로그인. `service.clearAuthStopIfSame(dir)` — 엣지 사본이 아니면
  **지금 설정의 `directorConnSig` 가 그 접속값과 같을 때만** 해제(sessionOn·중앙 직접 시험 둘 다) · 대행 경로의 라우트 해제는 지웠다(relayToEdge 가 이미 함). '수동 성공 = 정지 해제' 는 유지.
- **G2 복원 OTP 가 로컬 전제 실패 전에 소모(부분 — 낮음)**: Director 가 설정에 없거나 접속값이 덜 됐으면(주소 변경으로 비밀번호 폐기 등) OTP 를 쓴 뒤 409 였다 → 같은 코드 재사용 403.
  설정만 보면 아는 전제(`directorById`·`directorConn().missing`)만 OTP **앞으로** · Director 에 묻는 확인(jobid)은 OTP 뒤 그대로(라우트 순서 불변조건 유지 · 데모는 건너뜀).
- **G3 엣지 addJobs 성공인데 잡 이름 없음 → 원장 'undefined'(부분 — 방어 심층)**: 정제(`edgeResult.js`)가 ok 항목의 이름이 `isResourceName` 이 아니면 그 항목을 '결과 모름'(code unknown)으로 ·
  단건 등록(`createBackupTarget`)도 이름 없는 성공을 unknown 으로 던진다(둘째 층). 현재 엣지 코드는 항상 이름을 돌려준다 — 결함·변조 엣지 대비.
- **G4 데모 합성 jobid 충돌(확정 — 데모 전용)**: `100000 + (hash % 4000)·20` 이 이름끼리 겹쳐 `llist jobid=` 가 남의 행을 돌려줬다. 이름 정렬 + 선형 탐사 칸(`slotOf` — 잡 수가 바뀔 때만 다시 계산).
- **G5 엣지 poll 회신 recent 상한이 앞 5000행(부분)**: jobid 내림차순으로 정렬한 뒤 자른다(최신을 남긴다 — 중앙 직접 경로는 행 상한이 없다).
- **G6 취소의 '이미 끝난 행' 이 Copy·Migration 이어도 lastRun 반영(부분 — API 직접 호출만)**: type B(또는 type 없음)만 `applyRunRow` · 400 `finished` 안내는 유지.
- **G7 대조 굶주림(부분 — 낮음~중간 · '영영' 은 과장)**: `ops.poll` 은 work(llist)를 다 읽어야만 대조해, 끝나지 않은 포탈 실행이 Director 예산보다 많은 동안 `.jobs`·다시 끄기·스케줄 실행 반영·실패 메일이
  매 틱 밀렸다. 이제 **대조를 먼저**(명령 2개 + 다시 끌 이름 수) 하고 work 를 이어 읽는다 · `cut` = 대조를 요청했으면 '대조를 못 끝냈다', 아니면 'work 가 잘렸다'(회전은 attempted 가 잇는다 — C1·P1) ·
  대조 단계 세션 오류면 work 를 건너뛰고 `fault`. 다시 끌 이름은 여전히 `.jobs` 를 읽은 뒤 그 순간의 원장(`hooks.disableNow` — P3). 기존 테스트 2건(`bareosCorp2823` ③ · `bareosReview2823` P3)은
  명령 순서를 가정해 기다리던 대상을 지금 마지막 명령으로 바꿨다(P3 는 `.jobs` 를 붙잡은 사이 다시 켜는 것으로 — 틱 시작 사본으로 고르는 변이는 여전히 잡힌다).
- **G8 엣지 자동 설정 되돌리기가 중앙 잠금보다 오래 감(부분 — 조건부)**: 시한 뒤 되돌리기(새 세션, 시한 없음)가 도는 동안 중앙이 '결과 모름' 으로 잠금을 풀면 같은 서버 재실행이 엣지에서 겹쳤다.
  `edgeSetup.runSetupOp` 가 **Director id·서버 주소마다 한 번에 하나**(되돌리기까지 포함 — try/finally) · 겹치면 code `conflict`.
- **G9 강제 배정 받기 겹침(확정)**: 진행 중인 받기를 기다린 강제 호출들이 각자 `_pull` 을 시작하고(동시 3) 먼저 끝난 쪽이 `_running` 을 지웠다. 기다린 강제 호출들은 **뒤따르는 받기 하나**를 같이 쓰고,
  `_running` 은 자기 Promise 일 때만 비운다(진행 중이던 받기는 저장 전 본문일 수 있어 그 결과를 강제 호출에 주지 않는다 — I1·I8).
- **G10 일괄 등록 409 사유 미표시(확정)**: `postJson` 은 409 를 던지지 않고 돌려준다 — 결과 표 없는 `ok:false` 는 `requireChanged` 로 사유를 띄운다. 후보 응답에 `director: { ready, missing }` ·
  접속값이 덜 된 Director 의 후보는 고를 수 없고 경고 줄을 보인다(서버는 여전히 409 not-configured).
- **G11 FD 쓰기·채우기 진행 표시 키 공유(확정 — 표시만)**: runFd 는 `'5'`. **G13 잠긴 버튼 사유(확정)**: 행 버튼·설정 버튼이 잠기면 title 로 사유(`targetLocks`) · Chromium 판독에서 찾은 기존 문구 — 고른 VM 이 없을 때 등록 버튼이 '대 등록' 이던 것을 '등록' 으로.
- **G12 쓰기 범위 계정에 열린 버튼(부분 — UX)**: 목록 응답에 대상별 `writable`(= `bareosAccess(user, vcenterId) === 0`)·`settingsWritable` — 화면은 서버 표지로 잠그고 범위를 다시 계산하지 않는다.
  설정 탭은 읽기 전용 안내 줄 + 저장·추가 잠금. 서버 게이트(404→403·fullWriteOnly)가 기준이다.
- **G14 이미 끝난 실행 취소 뒤 화면 미갱신(확정)**: `act` 는 오류여도 항상 다시 읽는다.
- **G15 중앙 재시작이 대행 큐·늦은 회신 받기를 잃음(부분 — 같은 설계 한계의 새 경로)**: 비밀을 디스크에 두지 않는 설계(최대 1회 전달)는 유지하고, ① `bareos/inflight.js runningBareosWork()` —
  엣지 대행 상태 변경(poll 제외)·'결과 모름' 등록의 늦은 회신 받기·중앙 직접/대행 자동 설정 — 를 `upgrade/manager.js` 자동 적용 대기 목록에 넣는다(재개 불가 종류 · 상한은 스캔과 같다) ·
  ② 엣지 워커는 상태 변경 성공 회신에 중앙이 `stale` 로 답하면 경고(엣지 로그) · ③ 등록 '결과 모름' 문구는 '(그사이 포탈이 재시작하지 않으면)' 을 붙인다.
- **G16 dbGuide·PURPOSES 부정확(확정 — 문서)**: finishedRuns 10·retired 1000 · 자동 백업 판정(실행 필드만 지문에서 뺀다) · `agent` 필드 · 배정 받기 첫 실행 시각 · `bareos-auth-stops.json`·`bareos-mail-state.json` 등재.
- **G17 폴러 상태 running = 타이머 유무(확정 — 표시만)**: `running` = 지금 조회 중(`_busy`), 타이머는 `started`.
- **G18 워커 마지막 실패가 5초 뒤 빈 틱에 덮임(부분)**: `lastError`(10분 보존) 별도 칸 · 인출 응답 형식 오류도 콘솔에(변화 기준 스로틀) · 상태에 사본 수(`copies` — `edgeStoreView`).

**남긴 것**: ① 수동·장애 재시작은 여전히 대행 작업 결과를 잃는다(업그레이드 자동 적용만 기다린다 — 비밀을 디스크에 두지 않는 설계) · Veeam 대행(`veeam/run/edgeOps.js`)·Veeam 워커의 같은 모양은 이번 범위 밖(별건 — 다음 점검 후보) → ✅ **전체 점검 2회차(V-3)에 해결** — `veeam/run/inflight.js runningVeeamWork`(관리 자리 · 보내는 중 실행 · 엣지 대행 상태 변경 · 엣지 워커 실행 중)를 업그레이드 대기에 넣었다(수동 · 장애 재시작은 여전히 잃는다 — 삭제는 보내기 전 요청 감사로 기록만 남는다)
② 옛 엣지(v2.824.0)는 업그레이드 전까지 work 먼저 순서로 poll 한다(회신 모양은 같다 — 중앙은 그대로 받는다) ③ `-stops` 파일의 PURPOSES 누락은 광역 기존 패턴(인증 정지 파일 19개 중 Veeam 2개만 등재) — Bareos 2개만 넣었다
④ ~~runJob·restore 늦은 회신 미반영~~ → ✅ **v2.938 해결**(`bareos/lateReplies.js` — runJob·runJobs·묶음 restores·단건 restore. 첫 구현은 단건 restore 를 빠뜨렸고 항목마다 원장을 썼다 — 반증 1인이 찾아 같은 판에서 고쳤다: 단건 `lateKey` · `inBatch` · 재설치 뒤 옛 번호 거부 · 리허설 `deleteOnOk` · trigger 보존). **실환경 미확인**: 실제 Bareos·엣지·Windows 스크롤바(헤드리스 Chromium 은 수치로만 확인).

## Bareos v2.824 법인 엣지 대행 검토 확정분(5축 + 반증 2인 — 2026-10-30)

대상 `git diff e01d6e0 29c60be`(v2.823.0 → 법인 엣지 대행 2차). 검토 5축(보안 S·정확성 C·동시성 P·화면 W·통합 I) → 반증 2인(서버 28그룹 · 화면 W1~W12) 판정 → 확정분 수정.
회귀 `server/test/bareosEdgeReview2824.test.js`(R1~R9) · `bareosEdge2824`(시한 관계식 갱신) · 웹 `bareosText.test.js`. 변이 13건 전부 잡힘 — 단 '회신 사이 접속값이 바뀌면 정지를 걸지 않는다' 가드는
변이가 살아남았다: authGuard 가 정지를 **자격 해시**로 대조해 원래 무해한 중복 방어였다. 위험한 쪽은 **정지 해제**(id 로 지운다)라 그 경로로 테스트를 바꿨다(R3 · 변이 잡힘).
반증에서 **완전히 기각된 그룹은 없다** — G13 의 '열린 복원으로 막힘' 하위 주장만 기각(복원 판정이 jobid 를 요구한다), W1 의 '서비스 점검에도 실패' 하위 주장만 기각(pollerCheck 는 ok 를 보지 않는다).

- **일괄 등록 결과 유실(S1·C1 — 재현, 높음)**: 엣지 회신 정제가 addJobs 의 숫자 key 를 글자('')로 바꿔, 엣지 대행 Director 의 **일괄 등록**이 Director 에 잡(켜짐·스케줄)만 만들고
  원장 0·전부 '사유 미상' 이었다(고아 정리도 없음 — 포탈이 모르는 백업이 계속 돈다). 단건은 `[r]` 구조분해라 무사했고 기존 테스트는 단건만 봤다. 정수 key 를 그대로 둔다(R1 종단).
- **저장 직후 옛 엣지 사본 → 맞는 비밀번호에 인증 정지(I1·C3·W2 — 재현)**: 엣지 사본은 배정 인출 주기(기본 5분)만큼 늦는데, 그사이 대행 작업이 옛 비밀번호로 실패하면 중앙이
  **지금(새) 자격**으로 정지를 기록해, 사본이 바뀐 뒤에도 주기 조회가 멈췄다. 이제 작업에 접속값 표지 `connSig`(`settings.directorConnSig` — 주소·포트·콘솔·비밀번호의
  프로세스 키 HMAC 16자, 비밀번호를 풀 수 없다)를 싣고, 엣지는 사본 표지가 다르거나 사본에 없으면 **배정을 즉시 다시 받고**(`pullBareosConfigForce` — 본문이 같아도 적용)
  그래도 다르면 보내지 않는다. 중앙은 회신 사이 접속값이 바뀌었으면 그 회신으로 정지를 걸거나 풀지 않는다(`sameNow`). Veeam v2.762 G1 `accessFingerprint` 와 같은 축.
- **늦은 회신 버림(P1 — 재현, 반증 '부분: 높음→중간')**: 엣지 회신 POST 재시도 예산(30초×3)이 여유(MARGIN 30초)보다 길었고, 시한을 넘긴 회신은 stale 로 버려 Director 에 원장 밖
  스케줄 잡이 남았다(다시 등록하면 -r2 — 같은 VM 잡 둘). 여유 60초·회신 20초×2 + **'결과 모름' 으로 닫은 작업의 늦은 회신을 15분 받아 준다**(`onLate` 를 준 작업만 — 등록:
  원장에 넣고, 이미 대상이면 그 잡을 끈다 · 그 작업의 엣지에서 온 것만 · 정제 필수). 등록의 '결과 모름' 사유는 '잡이 생겼을 수 있다' 고 말한다(예전 주석 '원장·Director 는
  바뀌지 않았다' 는 대행에서 거짓). runJob·restore 의 늦은 회신은 반영하지 않는다(남긴 것 → ✅ v2.938 `lateReplies.js` 가 반영한다).
- **자동 설정에 엣지 시한 미집행(S3b·P3·C6 — 재현)**: 워커가 넘긴 `{signal}` 을 `runSetupOp` 가 버려, 중앙이 '결과 모름' 으로 손을 뗀 뒤에도 엣지가 root 쓰기를 계속했다.
  이제 본 작업 SSH 세션에 시한을 건다(`runSsh` extra — 되돌리기 세션에는 걸지 않는다) · 2단계는 시한이 지난 뒤에는 사본을 바꾸지 않고 던져 autoSetup 이 되돌린다.
  회신 시한 관계식(테스트): 엣지 ttl ≥ SSH 세션 예산 · 인출 대기 + 회신 시한 ≤ 600초(포탈 요청 시한 기본값).
- **2단계 회신 뒤 중앙 저장 실패(S3·C7·I9·P4 — 재현)**: 회신 **뒤에** `planDirector`·`updateDirector` 가 던지면 원격·엣지 사본은 새 콘솔, 중앙은 옛 값인데 문구는 '바뀌지 않았다'
  였다. 이제 판정과 저장 가능 여부(같은 콘솔 충돌·비밀 정책 잠금 — `checkDirectorUpdate`)를 **보내기 전에** 보고, 그래도 실패하면(그사이 다른 저장) '법인 Director 와 엣지 사본은
  새 콘솔 비밀번호로 바뀌었고 중앙은 옛 값' 이라고 사실대로 말한다(엣지에는 되돌릴 SSH 비밀번호가 남아 있지 않다 — 다시 실행하면 MARKER 파일을 덮어 맞춘다). 엣지가 되돌린
  실패(console-login·save)면 중앙 정지도 지운다(직접 경로 P2-12 와 같다 · C10).
- **폴러 집계(W1·I2·P5·C2 — 재현)**: 대행 중(ok:null)을 실패로 세 머리 카드가 빨강·사유 빈칸이었다. 대행 Director 는 **마지막으로 도착한 결과**가 실패일 때만 센다 ·
  보낸 틱은 idle 이 아니다(W6 — '진행 중 실행 없음' 거짓) · 진행 중 poll 이 있으면 할 일 없는 틱도 '대행 중' 을 지우지 않는다(W7 깜빡임) · 그때 겹친 대조 요청은 남긴다(C4 —
  반증 주의: 대조 요청 번호를 올리면 매 틱 대조가 된다 — `_reconcileDue` 에 넣기만 한다) · 회신 반영 예외는 콘솔에 남긴다(C8 무음 실패).
- **워커 배치 머리 막힘(P2·C11 — 재현, 반증 '부분: 낮음')**: 배치 전체가 끝나야 다음 인출이라 긴 작업 하나가 다른 법인 작업을 인출 시한(120초)에 걸었다. 이제 빈 자리만큼만
  인출(`/bareos-ops?max=` · 동시 3) · 인출 가드만 재진입을 막고 실행은 다음 틱이 남은 자리를 채운다. 인출 시한 문구는 원인을 하나로 단정하지 않는다.
- **엣지 인증 정지 키 겹침(S6·I10·C14 — 반증 '부분: 조건부')**: 엣지 자기 Director 와 대행 사본이 둘 다 `dir_default` 면 같은 키라, 대행 성공이 엣지 자기 정지를 지웠다(자동 재시도
  금지 위반). 사본 원소에 `edgeCopy` 를 달아 키를 `edge-director:<id>` 로 나눈다.
- **정제(S2·C9)**: catalog errors 는 자기 키만(`Object.hasOwn` — `in` 은 constructor 등을 통과) · runJob 의 jobid·restore 의 rid 가 없는 '성공' 은 결과 모름(unknown).
- **문구(P8·G17·W10·I15)**: poll 미회신은 '다음 주기에 다시 조회' · '즉시 지움' 은 대기열 사본 한정(요청 본문은 응답까지 중앙 메모리) · 문서의 '백업 대상에서 뺀다' 는 거짓이었다
  (I5 — 변경 감시·엣지 push 에서만 빠지고 번들에는 들어간다 · 옛 백업으로 복원해도 connSig 가 다르면 엣지가 다시 받는다).
- **화면(W2~W12)**: 대행 Director 의 조회·변경·자동 설정은 서버 대기 시간(API `relayLimits` — 인출 대기 + 그 작업의 회신 시한)만큼 기다린다(W3·W4 — 예전엔 60·180초에 끊겨 서버의
  '보내지 않음'·'결과 모름' 사유가 안 보였다) · 시한·504 는 '결과 모름' 으로(실패로 단정하지 않는다 — 복원·등록은 확인 뒤 다시) · 요약 줄에 '엣지 대행 중'·'조회 전' 칸 · 칩 설명 ·
  담당을 고르기만 했으면 '저장 전' 배너(W8) · 화면에 주기 숫자를 박지 않는다(W9) · 담당 선택지는 저장값을 늘 남기고 '목록에 없음'·'개별 토큰 없음 — 대행 불가' 표시(W11 —
  `agentsWithToken`) · 대행 대기 작업 표시(W12 — 화면을 연 때 기준). 엣지는 사본에 없는 Director 작업이 오면 배정을 즉시 받는다(I8 — 토큰 적용 직후 5분 공백).
  Chromium 1440/400 확인(메인 판독)에서 더 고친 것: 좁은 칸의 닫힌 선택 상자가 '(개별 토큰 없음 — 대행 불가)' 를 잘라 경고가 안 보였다 → 표지는 짧게('토큰 없음')·고른 값의 문제는 아래 줄에 ·
  고른 칩(파란 바탕)의 파란·회색 배지가 흐렸다 → 고른 칩의 배지 바탕을 어둡게 · 대행 대기 줄에 영문 작업 키('catalog') → 화면 이름(`relayKindLabel`).
- **남긴 것(반증 판정 근거)**: G11 같은 사설 주소·콘솔을 다른 법인이 쓰면 거부(설계 — 콘솔 이름을 다르게) · G15 보상 순서 경합(낮음·직접 경로에도 같은 부류) ·
  G16 인출 응답 유실 = 결과 모름(최대 1회 전달 — Veeam 과 같다) · G21 구버전 중앙이면 401(모든 pull 이 같은 가정 — 기존) · G23 엣지 자기 Director 에 담당이 있으면 2분 뒤
  보내지 않음(희박) · G25 범위 계정 실패 사유의 엣지 이름(자기 법인 엣지) · G26 담당만 바꾸면 비밀번호 승계(Veeam 선례) · G27 CENTRAL_URL https 검사 없음(전역 — veeam-config 같음) ·
  G28 두 포탈이 같은 콘솔(I2-4 — 기존) · ~~runJob·restore 늦은 회신 미반영~~(✅ v2.938) · 2단계 회신 뒤 저장 실패의 원격 되돌리기(경합 창만 — 사실대로 알림) ·
  되돌리기 한계(G22): 중앙을 v2.823 으로 되돌리면 담당을 무시하고 직접 접속하며, 그 상태에서 저장하면 담당이 파일에서 사라진다(다시 올리면 '중앙 직접').

## Bareos v2.823 법인별 Director 검토 확정분(5축 + 반증 2인 — 2026-10-30)

대상 `git diff 816260b 5fad40b`(v2.822.5 → 법인별 Director 1차). 검토 5축(보안·정확성·동시성·화면·통합) 54건 → 반증 2인(서버·화면) 판정 → 확정분 수정.
회귀 `server/test/bareosReview2823.test.js`(16) · `bareosCorp2823`(C6·S5 보강) · `audit2719b`(S4) · 웹 `bareosText.test.js`. 변이 21건 전부 잡힘.

- **폴러(C1·P1 — 회귀, 재현)**: `ops.poll` 이 시한('aborted')·끊김을 다시 던져 읽은 행을 원장에 하나도 반영하지 않았고 회전도 성공 때만 나아가, 대기 실행이 많은 고RTT 법인이
  매 틱 같은 앞부분만 다시 읽었다(라이브락 — 가짜 Director 대기 100건에서 신판 2틱 뒤 100/100, 기준판 0/100). 시한 신호가 명령 **사이**에만 보이는 `cut` 은 실경로에서
  사실상 닿지 않았고, 테스트 주입 경로(`_factory`)는 시한을 세션에 잇지 않아 테스트가 못 잡았다. 이제 세션 오류는 `fault` 로 부분 결과와 함께 돌려주고, 회전은 **시작한**
  항목 수만큼(매번 걸리는 앞 항목이 뒤를 굶기지 않게), 테스트 주입 경로도 시한을 잇는다. 교훈: 이 파일의 '시한 초과는 결과 없음이 아니다'(v2.733 C1-02)를 작업 표로 옮길 때도 지킬 것.
- **다시 끄기(P3 — 회귀, 재현)**: 끌 목록을 틱 시작 원장 사본으로 만들어, 그사이 사용자가 다시 켠 잡을 Director 에서 껐다(원장 켜짐·Director 꺼짐 — 스케줄 백업이 조용히 멈춤).
  `.jobs` 를 읽은 뒤 `hooks.disableNow(states)` 로 그 순간의 원장에서 고른다(중앙 직접 — 2차 엣지 대행은 인자 목록).
- **범위·권한**: S1 범위 계정의 폴러 상태·`/poll` 은 자기 법인 Director 만(`scopedPoller`·`visibleDirectorIds`) · S2 Director 설정·매핑·자동 설정 쓰기는 쓰기 범위도 무제한인
  계정만(`fullWriteOnly` — 선례가 갈렸다: `vcenters.js denyVcOutOfScope` 는 같은 틈, v2.733 `guestScanAccess` 는 금지. 매핑이 법인 단위가 돼 후자를 따랐다) ·
  S3 매핑 없는 옛 잡(directorId 없음)이 있는 vCenter 를 다른 Director 에 새로 묶는 저장 409(잡이 가리키는 Director 와 비교) · S4 스윕 `LIVE_CALLEES` 에 `catalogOf(`.
- **고아 잡(C3·C4)**: 잡이 가리키는 Director 가 설정에 **없으면**(손상·옛 파일 복원·구버전에서 저장) 원장에서만 취소·삭제(Director 쪽 잡은 그대로라고 문구·감사).
  구버전 호환 사본의 한계(구버전에서 저장하면 나머지 Director 소실)는 문서에 적었다 — 고칠 수 없다.
- **자동 설정**: C6 임시 디렉터리를 사본 전에(mktemp 실패가 바뀐 것 없는 conf 를 덮고 재시작했다) · S5 사본·원복은 심링크가 아닐 때만 · S6 같은 원격 주소에 동시 1건 ·
  S7 U+FFFD·S8 `@` 포함 지시는 고치지 않음 · C8 사전 점검(Python 3.8 미만 pyVmomi '?' → 확인 필요, myself.conf 없음 → 없음) · P5 `BUDGET` reload 2회·왕복 60·세션 420초 ·
  C7 매핑 제안 INI 경로가 겹치면 해시 접미사.
- **설정 저장**: P4 매핑·기본값 저장은 GET 의 `rev`(프로세스 접두 + 세대)가 다르면 409 `stale` · W1 인벤토리에서 빠진 vCenter 의 **저장된** 매핑은 그대로 받는다(빼기 버튼 복원) ·
  I4 데모는 사람이 등록한 Director 가 0개일 때만.
- **화면(W1~W17)**: 단계 순서를 점검 → 리소스 → 플러그인 → 매핑 채움·저장 → FD INI 로(W3 — FD INI 는 저장된 매핑을 쓴다) · 새로 묶는 vCenter 는 주소·INI 를 미리(W2) ·
  idle 틱이 칩을 '정상' 으로 칠하지 않음(W4 — 서버) · 저장 뒤 비밀번호 칸 비움(W5) · 손대지 않은 SSH 주소·포트는 연결 저장을 따라감(W6) · 거부 확정은 '결과 모름' 아님(W7) ·
  전용 Pool 을 끄면 그 풀을 가리키던 복원 풀 비움(W8) · 데모 편집 잠금(W9) · 채우기 중 입력 보존(W10) · 사전 점검 '확인 필요'(W11) · 대상 바꾸면 지문 배너 비움(W12) ·
  복사 안내·카탈로그 부분 실패 표시·사전 준비 블록 복사(W13) · 문구 사실화(W14) · 카드 격자 `min(…, 100%)`(W15) · 접속값 없으면 카탈로그 다시 읽지 않음(W16) ·
  저장 안 한 변경이 있으면 닫기 확인·껐다 켜면 저장본 복원(W17).
- **기각·정정**: C5≈P6 공통 설정 저장 409(옛 이유 — 설정 전체 덮어쓰기 — 가 사라졌다. 문서만 정정) · P7 원장 쓰기(기준판보다 줄었다) · P8 화면 영향 없음(정리는 했다) ·
  C6 의 placeFile 실패 원복(보수적 설계로 정당) · P2 는 동시 4 → 8 로만 줄였다(틱 전체 상한 없음 — 설계 한계로 남김).
- **남긴 것**: I9 암호화 정책 잠금 상태에서 경로 변경(`director.password` → `directors.0.password`)이 재사용 기억을 놓칠 수 있다는 추론(재현 안 함) ·
  P2 틱 전체 상한 · Director 쪽 고아 잡 탐지 · 새로 추가한 Director 는 다음 대조 틱(기본 10분)까지 '조회 전'.

## Bareos v2.823 법인별 Director 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.824)

원문 그대로(디렉터리 CLAUDE.md 15,000바이트 상한 — 요약은 그 파일에 남겼다).

**v2.823 법인별 Director**(사용자 요청 — 법인마다 Bareos 를 깔고 그 법인 vCenter 는 그 법인 Bareos 로 · 초기 설치 뒤 세부 설정은 포탈에서 · `bareosCorp2823`):
  ① 설정 v2 = `directors[]` + `sites[].directorId`(vCenter 하나 → Director 하나). v1 파일은 **읽을 때만** `dir_default` 로 바꾼다(로드는 파일을 다시 쓰지 않는다) ·
  저장은 v2 + 구버전 호환 `director` 사본(첫 Director). Director id 는 난수 · 바꾸지 않는다. 같은 이름·같은 콘솔(주소:포트·이름) 두 항목 거부.
  ⚠ 구버전 호환의 한계(검토 C4): 되돌린 구버전은 첫 Director 만 읽고, **구버전에서 저장하면** 나머지 Director·법인 묶음이 사라진다 → 다시 올리면 2.823 에서 만든 잡이
  없는 Director 를 가리킨다. 그런 잡(덜 됨이 아니라 '없음')은 원장에서만 취소·삭제된다(C3 `orphanOf` — Director 쪽 잡은 그대로라고 문구·감사에 남긴다).
  ② **원장 잡은 등록 때의 `directorId` 를 고정**하고 잡 라우트는 그 Director 로만 보낸다(`settings.jobDirectorId` — 옛 잡은 매핑에서 푼다). 그래서 백업 대상이 있는
  vCenter 를 **그 잡들이 가리키는 Director 와 다른 곳**에 묶거나 매핑을 지우면 409(S3 — 매핑 없는 옛 잡도 비교한다), 매핑·대상이 있는 Director 삭제도 409. 지운 잡 기록(retired)은 (Director, 이름)이 열쇠(같은 이름이 다른 Director 에 생겨도 지우지 않는다).
  ③ Director 일은 작업 표 `ops.js`(직렬화 가능한 인자만 — 2차 엣지 대행이 같은 표를 쓴다) + `service.onDirector`. 조회 GET 은 `readDirector({ demoOnly … }, id, kind, args)` ·
  `onDirector(` 는 `audit2719b` 실접속 목록에 있다. 인증 정지·연결 시험 고정(v2.480)·`accessMoved` 비밀번호 폐기·자동 설정 동시 1건은 **Director 마다**(옛 Director 는 인증 정지 id 'director' 를 잇는다).
  ④ 폴러는 Director 마다 병렬(동시 8) + **Director 별 시한** — 느린 법인 하나가 나머지를 막지 않는다 · 상태는 `pollerStatus().directors`.
  **시한·끊김이어도 읽은 행은 반영하고 회전은 시작한 항목 수만큼 나아간다**(`ops.poll` 은 세션 오류를 던지지 않고 `fault` 로 돌려준다 — C1·P1 라이브락) ·
  다시 끌 이름은 `.jobs` 를 읽은 **뒤** 그 순간의 원장으로 고른다(`hooks.disableNow` — 틱 시작 사본이면 사용자가 그사이 켠 잡을 껐다, P3) ·
  idle 틱은 마지막 실제 결과를 덮지 않는다(한 번도 접속 안 했으면 '조회 전' — W4) · 범위 계정의 폴러 상태·`/poll` 은 자기 법인 Director 만(S1).
  ⑤ 자동 설정 확장: 사전 점검(쓰기·OTP 없음 — 못 읽은 항목은 '확인 불가', 없음으로 단정하지 않는다) · Pool·Schedule(MARKER 파일 · JobDefs 의 레벨별 풀 · 웹 블록과 글자까지 같다) ·
  **FD 플러그인 켜기는 패키지 파일 `myself.conf` 를 제자리 수정하는 유일한 예외** — Client 블록 하나·여러 줄일 때만, 없는 줄만 넣고 같은 값이면 그대로,
  **다른 값이면 거부**(깨진 글자 U+FFFD·Client 블록 안 `@` 포함 지시도 거부 — S7·S8), 임시 디렉터리 → 쓰기 전 사본(심링크 아님 확인) → `bareos-fd -t` → 재시작 →
  실패면 사본으로 원복(심링크 아님 확인 — S5)·재시작(세션이 끊기면 새 세션으로). 매핑 채움은 쓰기 없음(빈 칸만 · 하나뿐·포탈 이름·설치 기본 이름만 고르고 그 밖은 비운다 ·
  INI 경로가 다른 vCenter 와 겹치면 해시 접미사 — C7). 화면 단계 순서는 점검 → 리소스 → 플러그인 → **매핑 채움·저장 → FD INI**(FD INI 가 저장된 매핑을 쓴다 — W3).
  매핑·기본값 저장은 GET 의 `rev` 를 돌려받아 다르면 409 `stale`(다른 화면의 저장을 덮지 않는다 — P4) · 인벤토리에서 빠진 vCenter 의 **저장된** 매핑은 그대로 받는다(W1).
  데모(mock)는 사람이 등록한 Director 가 **0개**일 때만(I4). 검토 기록 전문은 `docs/rules/audits.md` 'Bareos v2.823 법인별 Director 검토 확정분'.
  실환경 미확인(추정): 플러그인 경로(`/usr/lib64` · `/usr/lib` 의 python3-fd.so) · 기본 리소스 이름을 conf **파일 이름**으로 읽는 것 · VDDK 경로 · 레벨별 풀 지시어가 잡의 pool= 을 덮는 순서.

## Bareos v2.822 모듈 규칙(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-10-30, v2.824)

원문 그대로(크기 상한으로 옮겼다 — 되돌리지 말 것 규칙은 그대로 유효하다).

- **v2.822 대상별 처리 중 표시**(`bareosBackup.js oneAtATime`): 실행·복원·삭제는 대상마다 한 번에 하나(나머지 409) — pending 검사와 markPending 사이의
  Director 호출 동안 두 번째 요청이 같은 검사를 통과해 실행이 두 번 나갔다(B2). 수동 조회(`/poll`) 응답도 목록 GET 과 같은 `addrVisible` 로 가린다(B3).
- **v2.822 일괄 등록**(`POST …/jobs/bulk`, `service.createBackupTargets`): vCenter 하나 · `MAX_BULK`(200 — 화면은 응답의 maxBulk·jobsLeft) ·
  원장 여유(MAX_JOBS)를 Director 에 닿기 전에 확인 · **Director 세션 1개**로 순차 · 한 대의 실패가 나머지를 막지 않는다 · 세션이 끊기면 남은 VM 은 '건너뜀'.
  Director 잡은 만들고 원장에 못 넣었으면 그 잡 이름을 사유에 밝힌다(숨기지 않는다).
- **v2.822 단계별 연결 진단**(`console.diagnoseConsole` — 던지지 않는다): 주소 → DNS(그 주소로 고정 — `pinnedLookup`) → TCP → TLS-PSK → 인증 → JSON 모드 → `.clients`.
  실패 뒤 단계는 skipped(실패로 세지 않는다). 비밀번호·콘솔 이름이 틀리면 **TLS 단계**에서 실패한다(PSK 가 비밀번호에서 나온다 — hint 가 그렇게 말한다).
  SSRF 차단 코드는 `'ESSRFBLOCKED'`(util/ssrfLookup) — `blockedCode` 하나로 본다(B1: 'ESSRF' 만 봐서 'connect' 로 분류됐다). TLS 핸드셰이크도 취소를 받는다(B6).
  연결 시험 감사 대상은 **실제 접속한 주소**(B4 — 저장 비밀번호 시험에서 요청 주소를 적던 것).
- **v2.822 실패 알림 메일**(`bareos/notify.js`, 메일 종류 `bareos-backup`): 중앙 전용 · 원장만 읽는다(Director 에 닿지 않는다) · 커서는 대상별 **jobid**
  (카탈로그 시각은 시간대가 없다) · 끝나지 않은 실행으로는 커서를 옮기지 않는다 · 메일 꺼짐이면 커서만 · 발송 실패면 커서 유지 · mock·데모 대상 제외.
  한계: 스케줄 실행은 대조 틱마다 대상별 최신 1건만 원장에 들어와 그 사이 실패가 2건이면 1건만 알린다.

## Bareos v2.861 묶음 복원 · 복원 뒤 NIC 끊기 — 모듈 규칙 · 반증 1인 확정분(server/src/bareos/CLAUDE.md 에서 옮김 — 2026-11-03)

**v2.861 묶음 복원 · 복원 뒤 NIC 끊기**(`bareosRestoreBulk2861`·`bareosRestoreBulkRoutes2861`·`vmCloneSafety2794` S6 · 변이 22건): 판정은 `restore.js bulkRestorePlan` 하나(미리 보기 `restore-check/bulk` 와 실행이 같은
  `bulkRestoreGate`) — 1~50대 · **2대 이상이면 덮어쓰기 금지** · **한 Director(법인)만** · 묶음 안 새 VM 이름 겹침 금지 · 하나라도 막히면 아무것도 보내지 않는다 · DS 여유는 같은 DS 로 가는 committed 합(못 읽으면 unknown — 막지 않는다).
  실행 순서는 단건과 같다(OTP 등록 → 조회 밖 404 → 쓰기 밖 403 → 판정 400 → 잠금 → Director 전제 → **OTP 한 번** → `ops.restores` 세션 하나 → 항목마다 원장 · 감사 · `inflight` 묶음).
  `ops.restores` 는 항목마다 단건과 같은 검사(성공 백업 · 이 잡의 이력 체인) · 보낸 뒤 끊기면 그 항목 unknown · 끊기면 남은 것 skipped · 엣지 회신의 rid 없는 성공은 unknown.
  NIC 끊기는 `restoreFinish.js` → vmclone `bareos-nic`(`opDispatch.dispatchVmOp` — 실행 위치 판정을 복제하지 않는다) · 그 vCenter 에 **이름이 정확히 1대 · 꺼짐**일 때만 손댄다 · 재시작으로 작업을 잃으면 다시(최대 3) · 옛 작업의 늦은 결과는 새 시도를 덮지 않는다.
  `restore_allow_disks_mismatch=yes` 는 덮어쓰기에서 `=== true` 일 때만(Bareos 23.1+ — 옛 Director 는 거부, 추정).
  반증 1인 반영(재현 4 · 판단 5): DS 여유 키는 **vCenter + 이름**(한 Director 에 vCenter 여럿) · 마무리 원장 쓰기는 `inBatch` 한 번 · 추적 놓친 복원은 failed(직접 확인) · 엣지 미인출 작업은 `reapOps` 로 시한 ·
  본문 상한을 항목 순회 전에 · 새 VM 이름은 최근 24시간 · 진행 중 복원 이름과도 겹치면 거부 · 원장 저장이 실패해도 응답(saveError) · 접근 · 진행 중 사유가 판정 사유보다 앞선다.
  **v2.866 폴더 표**(사용자 '기존 복원 방식 그대로 유지하고, 신규로 VM 백업할 때 쓰는 폴더 리스트 형태로 복원' · 시안 캔버스 ① · `bareosRestoreTree.test.js` · `bareosRestoreBulkRoutes2861` ⑥):
  고르는 방식 두 가지(간단 목록 = 지금 화면 그대로 · 폴더 표)이고 다음 단계는 같은 마법사다. 고를 수 있는지는 `pickBlock` 하나(복제 금지 — 트리 함수 `restoreFolderRows` 가 그것을 부른다).
  폴더 VM 수는 `GET restore-folders`(`restoreFolderCounts` — 대상이 있는 vCenter · 템플릿 제외 · **조회 범위 안만** · memoJson + scopeKey)를 표를 열 때 한 번 — 못 읽으면 전체는 null('—').
  목록 응답에 `powerState` · `storageGB`(인벤토리 — 없으면 null) · `lastOk`(`lastOkOf` — lastRun · finishedRuns 의 성공 · 경고 중 가장 늦은 끝 · 없으면 null = '포탈 기록에 없음' — 카탈로그의 더 오래된 성공은 모른다) · finishedRuns 원문은 여전히 싣지 않는다.
  VM 마다 복원 지점은 표에서 읽지 않는다(Director 를 VM 수만큼 부르지 않게 — 다음 단계에서 고른 VM 만 한 번에). 시안의 '행마다 복원 지점 칸' 과 다른 점이다(정직 기록).
  재해 복구(vCenter 를 다시 설치한 뒤 · 백업 당시 폴더 기준 · 위치 짝짓기 · 단계 실행)는 시안 ②로 승인됐고 v2.865 에서 만든다.
  ⚠ **v2.866 실환경 결함 — 복원이 FD 에서 'python3-fd-mod: Option vcuser not defined' 로 실패**(사용자 보고 · jobid 119 로그): 백업 잡의 플러그인 옵션은 잡 수준 FdPluginOptions 라
  복원 때 FD 로 다시 오지 않는다(CLAUDE.md 실환경 미확인 항목이 실측으로 확정). 복원 명령은 복원용 키만 실어 FD 가 vCenter 주소 · 자격증명 INI 를 몰랐다.
  이제 `restoreBaseKv` 가 백업과 같은 기본 키(vcserver · dc · folder · vmname · config_file — 위치는 그 복원 지점의 백업 때 값 `placementAt`)를 앞에 싣고 복원 키가 덮어쓴다.
  단건 · 묶음 · 검증 세 경로 모두(`restoreBaseOf` · `baseOf` — 소스 대조 테스트) · 매핑이 덜 됐으면 보내지 않는다 · 자격증명 값은 여전히 받지 않는다(`bareosRestore.test.js` v2.866).

## Bareos v2.862 복원 검증(리허설) · 일일 요약 메일 — 모듈 규칙(2026-11-03)

**v2.862 복원 검증(리허설) · 일일 요약 메일**(사용자 결정 ⓔ · ⓕ — `bareosRehearsalDigest2862` · `bareosRestoreBulkRoutes2861` ⑤ · `vmCloneSafety2794` S7):
  ① 검증 정책(`bareos/rehearsal.js` · `bareos-rehearsal.json`)은 **기본 꺼짐** — 켜기 · 지금 검증은 전체 범위 관리자(`fullScopeOnly`·`fullWriteOnly`) + 본인 OTP, 입력 확인은 OTP 앞에서(1회용 코드를 태우지 않게).
     사용자 결정의 주기 · 대수(토요일 · 법인마다 3대 · 성공 지움 · 실패 남김)는 기본값으로만 채운다 — 검증은 VM 을 만들고 데이터스토어를 쓰므로 업그레이드만으로 돌기 시작하지 않는다.
  ② 회차는 **보내기 전에** 기록(`st.weeks[dir] = day`) — 같은 날 다시 돌지 않는다. 고르기는 그 Director · 활성 · 마지막 백업 성공 · 진행 중 복원 없음 · 위치 바뀜 없음 · 가장 오래 검증 안 한 순서.
     판정 · 보내기는 묶음 복원과 같은 `bulkRestorePlan` · `ops.restores`(검증용 이름 '원래-verify-YYYYMMDD' · 새 VM · 꺼진 채 · 최근 이름 예약). 막힌 VM 만 빼고 보낸다(자동 작업).
  ③ 끝난 검증 복원은 vmclone `bareos-verify`(`vsOps.verifyRestoredVm`) — 이름 정확히 1대 · 꺼짐일 때만 · **NIC 끊기를 다시 읽어 확인한 뒤에만 켠다** · Tools 대기 · 늘 끈다 ·
     성공이고 설정이면 `destroyClone(expectedName)`(이름 대조 · 켜져 있으면 안 지움) · 실패는 남긴다(조사용). 결과는 원장 `restores[].finish{ verify, toolsMs(모르면 없음), deleted }`.
     엣지 회신에 `toolsMs`·`deleted` 를 받는다(dispatch `sanitizeReport` · `finishOp` 화이트리스트). 핑 · 앱 시험은 하지 않는다(네트워크를 끊었으니 — 정직 기록).
     ⚠ **정정(v2.874 점검 B3-01)**: 위 '받는다' 는 **받는 쪽만** 맞았다 — 엣지 워커(`agent/vmCloneWorker.js`) 회신에 두 칸이 없어 엣지 법인 검증은 늘 Tools '—' · '남김' 이었다. v2.874 에 워커가 싣고 남김(false)도 지킨다.
  ④ 일일 요약(`bareos/digest.js` — 메일 종류 `bareos-digest` · 기본 켬 08:30)은 `veeam/staleAlert.js` 와 같은 틱(그날 한 번 · 실패 30분 뒤 · 3번 · 데모 · 엣지 제외 · 메일 꺼짐이면 계산 안 함).
     **Director 조회가 실패 중인 법인은 '모름'**(성공 · 실패 수를 만들지 않고 합에도 넣지 않는다) · 원장과 폴러 상태만 읽는다(Director 에 닿지 않는다 · 폴러 상태는 기동 때 `setDigestPoller` — 순환 방지).
  ⑤ 반증 1인 반영(재현 4 · 판독 5 — 모두 이번 판에서 고침):
     F1 범위 계정의 GET /rehearsal 에 다른 vCenter 의 회차 항목 · 정책 DS · 저장 계정이 실렸다 → 자기 vCenter 만 · savedBy 비움 ·
     F2 '보내기 전에 기록' 이 메모리뿐이었다 → `st.weeks` 직후 `saveState()`(시험이 글자로 고정) · 상태 파일 손상이면 보존하고 그 프로세스에서 검증을 멈춘다 · 원장 저장 실패도 회차에 사유 ·
     F3 검증용 이름을 끝에서 잘라 80자 VM 이 원래 이름과 같아졌다 → 날짜 꼬리를 지키고 앞을 자른다 · 빈 인벤토리(initial)면 회차를 차지하지 않고 미룬다 ·
     F4 요약의 '안다' 는 조회 성공(ok === true)만 · 취소를 따로 센다 · 모두 모름이면 제목에 0 을 앞세우지 않는다 ·
     F5 DS 를 정하지 않으면 여유 판정이 없었다 → VM 의 홈 데이터스토어(첫 디스크) 여유를 합산해 보고, 모르면 그 VM 을 건너뛴다(자동 작업은 보내지 않는 쪽) · 화면 저장이 정책 DS 를 지우지 않게 ·
     F6 bareos-nic · bareos-verify 는 vmclone 전역 직렬 큐 대신 **vCenter 마다 한 줄**(execOp `perVcenter`) · F7 다시 보낸 검증의 사유(앞 시도가 지웠을 수 있음 · 켠 채 끊겼을 수 있음 · NIC 경고) ·
     F8 위치 바뀜은 원장 칸이 아니라 인벤토리 `placementDrift` · F9 지금 검증의 바쁨 · Director 접속값을 OTP 앞에서 · F10 틱 실패 로그 · '지금 보내 보기' 1분 1회 · finishOp toolsMs 는 수만.
     남긴 것(추정 — 확인 못 함): 게스트가 allowGuestControl 로 NIC 를 다시 연결할 수 있는지 · PCI 패스스루 NIC 는 끊기 대상 밖 · Director 별 회차 시한(명령마다 120초 시한은 있다).
     → v2.863: 앞의 둘은 여전히 실환경 미확인이지만 `bareos-probe --vcenter … --vm` 이 그 VM 의 '게스트 제어 허용' NIC 와 PCI 패스스루 수를 보여 준다(⑥).
  ⑥ **v2.863 후속**(사용자 '프로그램 개선' → 'Bareos 후속 마무리' · `bareosRehearsalDigest2862` ⑥ · `bareosRestoreBulkRoutes2861` ⑤ · `bareosProbe2863`):
     · 정책 화면에서 vCenter 마다 검증용 데이터스토어를 고른다(`BareosRehearsal.jsx` 펼침 · 선택지는 `rehearsalDsOptions` — 지금 값이 목록에 없으면 지우지 않고
       '인벤토리에 없음' · '접근 불가' · '목록을 읽지 못함' 사유를 붙여 남긴다). GET /rehearsal 의 `vcenters`(활성 대상이 있는 vCenter)는 **전체 범위에만** 싣는다.
     · **정한 데이터스토어의 여유 판정이 '모름'이면 정기 검증은 그 VM 을 보내지 않는다** — `bulkRestorePlan` 은 '모름' 을 막지 않는다(대화형은 경고만).
       화면이 생기며 열린 경로라 이번에 막았다(홈 데이터스토어 경로와 같은 규칙 — 반증 F5). 변이(이 거르기 제거)를 ⑥ 이 잡는다.
     · `bareos-probe --restore-plan <jobid>`: 포탈이 보낼 복원 명령을 **같은 함수**로 만든다(`director.restoreCommand` — `runRestore` 가 보내는 글자 그대로 ·
       `bareos/probePlan.js restorePreview`) · 보내지 않는다 · `.jobs type=R` 로 복원 잡 리소스 · `status client=` 로 FD 판. 플러그인이 옵션을 받아들이는지는 실제 복원으로만 확정(추정 금지).
       ⚠ **정정(v2.874 점검 B1-04)**: v2.866 부터 포탈은 기본 키(vcserver · dc · folder · config_file)를 더 싣는데 미리 보기는 싣지 않아 '같은 글자' 가 아니었다 — v2.874 에 `--vcserver · --config-file · --dc · --folder` 를 받는다(모르면 만들지 않는다).
     · `bareos-probe --vcenter … --vc-user … --vm …`(VCENTER_PASSWORD): 포탈 vCenter 계정으로 **읽기만** — 같은 이름 VM 수 · 전원 · `nicSummary`(못 읽은 칸 null) ·
       `passthroughCount` · `sessionPrivileges`(HasPrivilegeOnEntities — 현재 세션 키 · VM 과 상위 폴더 · `VERIFY_PRIV_IDS`). 로그인 재시도 없음 · SSRF 규칙.
       probe 는 복원 · 재구성 · 켜기 · 지우기 함수를 부르지 않는다(테스트가 소스로 고정). ReconfigVM 의 NIC 연결 변경에 장치 권한 둘 중 무엇이 요구되는지는 판마다 다를 수 있어 둘 다 본다(추정).

## Bareos v2.867 백업 중단 · 취소 — 모듈 규칙(2026-11-03 · 시안 docs/design/bareos-cancel/ · 사용자 컨펌 '좋아 구현해' · 기본값 5가지)

- **판정 하나 `bareos/cancelState.js`**: `runningRunOf`(지금 도는 실행 — pending 먼저, 없으면 끝나지 않은 lastRun · v2.833 liveStatus 에서 옮김) ·
  `cancelInfo`(원장 `cancelReq` 의 jobid 가 **지금 도는 실행일 때만** '멈추는 중' · `CANCEL_WAIT_MS` 10분 뒤 `stuck` '멈추지 않음') · `cancelGate`(보냈으면 멈추지 않음일 때만 다시) ·
  `cancelTracked`(pending 없는 실행의 취소는 폴러가 `CANCEL_TRACK_MS` 1시간 따로 묻는다 — `pendingWork` 의 `cancelOnly` 줄). 화면 셋(백업 대상 · 진행 현황판 · 그룹)이 이 값을 그대로 쓴다.
- **원장 `cancelReq{jobid, at, by, via}`**: 그 실행이 끝나면(`applyRunRow` — A 든 T 든) · 추적 해제(`clearPending`) · 추적 포기(`notePendingMiss`)에서 지운다. 목록 응답에는 원장 칸이 아니라 `cancel`(판정값)만 싣는다.
- **`ops.cancelJobs`** 는 항목마다 단건 `cancelOne` 과 같은 검사(행 확인 · 잡 이름 대조 · 끝난 행 `final` · 모르는 행 `cleared`) · 세션 하나 · `SESSION_DEAD` 면 남은 것 건너뜀 · `MUTATING` ·
  엣지 TTL 150초 · 회신 정제는 '성공인데 canceled · final · cleared 가 없음 = 결과 모름'. 옛 엣지(모르는 작업)는 '엣지 업그레이드' 안내 — **단건 취소 N번으로 돌려보내지 않는다**(사용자 결정 ⑤ · WAN 왕복).
- **그룹 회차 중단(`groupRunner.cancelGroupRun`) — 단계마다 다르다**:
  · 줄 대기: 실행 표(`_runs`)에 `halted` · 줄에서 뺀다 · **차례가 와도 runGroup 을 부르지 않는다**(회차를 두 번 기록하지 않는다) · 회차 기록은 바로(전부 `halted` '시작 전 멈춤').
  · 보내는 중: `AbortController` 신호만 — 러너가 **덩어리 사이에서만** 본다(보내던 덩어리를 끊으면 결과 모름 — v2.830 L4). 마지막 회신 뒤 검사부터 `_groupBusy` 를 지우기까지 다른 await 은 취소뿐이고
    그동안 `_cancelling` 이 두 번째 요청을 막는다. 러너가 이번 회차 jobid 를 자기 잠금으로 취소하고 기록한다.
  · Director 실행 중: lastFire 의 started·canceled 항목 중 **그 jobid 가 지금 도는 실행인 것만** 묶음 취소(`liveTargets` — 이미 보냈고 멈추지 않음이 아니면 뺀다) · 결과는 `recordFireCancel`(그사이 새 회차면 쓰지 않는다).
  · 범위 확대(`includeScheduled`) = 그룹 VM 의 그 밖 실행(Bareos 스케줄 · 수동)도 · 다음 회차 건너뛰기(`skipKey` — `decideFire` 가 'skipped' 로 넘기고 기록 때 지운다 · 스케줄을 고치면 지운다).
  · `groupRunning` 에 `_cancelling` 포함(중단 처리 중 지금 백업 · 지우기 409). 실행 표 · 줄 자리는 **객체로 맞춰** 지운다(중단 뒤 같은 그룹 새 실행의 표를 옛 줄 자리가 지우지 않게).
- **중단된 회차로는 보관 정리를 하지 않는다**(`pruneDue` — 사용자 결정 ④). 다음 정상 회차가 끝난 뒤 돈다.
- **라우트**: `POST groups/:id/cancel` — admin · 쓰기 범위(`groupFor`) · 이름 재입력(정확히 같아야 — 앞뒤 공백만 무시) · OTP 없음(멈춤은 데이터를 지우지 않는다 — 사용자 결정 ②) · 202 + 뒤에서 취소 ·
  멈출 것 없음 409(`idle`). 단건 `jobs/:id/cancel` 은 보낸 뒤 409(`sent`) — 멈추지 않음이면 다시. 감사: '그룹 회차 중단 요청'(라우트) + '그룹 회차 중단'(결과 수).
- **진행 현황판 캐시 열쇠에 쓰기 범위**(`w=`) — 법인별 `writable` 이 사람마다 다르다.
- 데모 Director `BAREOS_DEMO_CANCEL_MS`(1초~10분 · 기본 0) — 취소가 끝나기까지 'is waiting for client to cancel'(dird 문구 모양 · 추정).
- 시험 `bareosCancel2867`(12건) · 변이 11건 전부 잡힘(덩어리 사이 검사 · 보관 정리 제외 · 줄 대기 건너뜀 · 이름 재입력 · 단건 재전송 막기 · 러너 끝 취소 · cancelReq 지우기 · 지금 실행 대조 · 엣지 정제 · skipKey · 이미 보낸 실행 제외).
- 남긴 것(정직 기록): ① 취소 뒤 VMware 스냅샷 잔류 · Director 상태 원문 · A 로 끝나기까지 시간 · 취소 뒤 증분 기준은 **실환경 미확인**(화면은 추정으로 안내 — `tools/bareos-probe.js` 로 확인할 것).
  ② 복원 작업 취소는 범위 밖(다음 과제 후보). ③ '일시 정지 · 재개' 없음(Bareos 에 명령 없음). ④ 그 밖 실행(Bareos 스케줄)만 도는 그룹에는 '회차 중단…' 을 열지 않는다 — 행마다 '취소…'.
  ⑤ 포탈이 재시작하면 중단 처리 중 표(메모리)는 사라진다 — 보낸 취소는 원장 `cancelReq` 로 남고, 보내기 전이면 그 회차는 v2.830 '보내는 도중 재시작' 안내로 보인다.
- **반증 1인 확정분(2026-11-03 — high 0 · medium 2 · low 6 · 전부 반영)**:
  F1(재현) 실행 중이라 틱이 차지하지 못한 예약 회차가 중단 직후 다시 출발 → 중단할 때 그 회차를 `missed.reason 'stopped'` 로 남긴다(`dueKey` · 건너뛰기는 그다음 회차) ·
  F2 취소가 한 건도 가지 않아도 '중단됨' · 보관 정리 막힘 → `canceled.effective`(취소 보냄 · 시작 전 멈춤 · 결과 모름이 하나라도) · `reason`(첫 실패 사유 — 옛 엣지면 업그레이드 안내) ·
  `pruneDue` 는 effective 일 때만 막는다 · 화면 '중단하지 못함 — 사유'(다시 시도 가능) ·
  F3(재현) 보내는 중 계획이 이번 회차 실행을 '그 밖' 으로 셈 · 회신 대기 덩어리를 '시작 전 멈춤' 으로 셈 → 실행 표에 `sendJobIds` · `startedJobids` · `progress.inflight` ·
  F4 뒤에서 도는 중단이 업그레이드 대기 목록 밖 → `inflight` 에 `<그룹>#cancel` · F5 보내는 중 범위 확대가 묵은 원장 사본 → 그때 다시 읽음 ·
  F6 그룹 중단에 데모/실제 대조 없음 → `liveTargets` · `cancelPlan` 이 거른다 · F7 회차 뒤 그룹에서 뺀 VM 의 이번 회차 실행을 놓침 → 회차 기록의 VM 도 본다 ·
  F8 단건 취소가 엣지의 `{canceled:false}` 에도 '멈추는 중' → 502 결과 모름(묶음과 같게). 그 밖: 그 밖 실행만 멈춘 경우 단계 'extra'. 시험 ⑦ 3건 + ⑤ 보내는 중 단언(F3).
- **Chromium 확정분(2026-11-03 · 1440/400 · 메인 재판독)**: ① 진행 현황판 실행 중 표에 '동작' 열을 따로 두니 1440 에서 표 1177px > 칸 1124px — 단추가 가로 스크롤 뒤로 숨고 판정 칩이 잘렸다 →
  '판정 · 동작' 한 칸(배지 short + 아래 줄 sub + 작은 단추). ② 백업 대상 패널 머리 줄에 칩을 넣으니 줄이 넘쳐 '닫기' 가 내려갔다 → 칩은 머리 아래 따로 한 줄.
  ③ 같은 띠에 '멈추는 중' 배지와 '중단됨 …' 문구가 함께 보였다 → 기록 문구는 '중단 요청 …'. ④ 그룹 카드 · 머리 KPI 가 사람이 멈춘 실행을 '실패' 로 셌다(v2.828 판정 그대로) → `memberResults.cancel` 따로.
  남긴 것: 백업 대상 표 + 오른쪽 패널을 함께 열면 1440 에서 '정책' 칸이 좁아 글자가 잘게 끊긴다 — 취소 칩이 없는 화면에서도 같아 이번 변경 전부터의 배치로 판단(A/B 미실행 · 별건 후보).
  통합 · 법인별 현황(vmView.bareosClass)은 지금도 canceled 를 실패로 센다(판정 코어 — 바꾸면 웹 bareosViewText 와 함께 · 별건 후보).
  → ✅ **v2.870 에 해결**(`vmView.bareosClass` cancel 분리 · 웹 한 쌍 — `bareosCancelSplit2870`). v2.906 문서 정정.
  ✅ **v2.870 에 둘 다 고쳤다**(아래 v2.870 절). ⚠ 정정: '정책 칸이 좁은 것은 이번 변경 전부터' 는 일부 틀렸다 — v2.867 이 VM 칸에 넣은 '멈추는 중' 칩도 그 칸을 넓혀 정책 칸을 눌렀다(A/B 를 돌리지 않고 판단한 탓).

## v2.870 프로그램 개선 · 전체 점검(최근 2주 — v2.847 f70088c 기준 · 5축 + 반증 1인 — 2026-11-03)

릴리스 번호: 같은 날 다른 세션이 v2.869.0(GPU 할당율 엑셀 법인별 시트)을 먼저 게시해 이 작업은 **v2.870.0** 이다. 코드 주석 · 시험 이름은 2870 으로 맞췄고, 개발 중 커밋 메시지에는 'v2.869' 로 적혀 있다(이력은 고치지 않는다).

사용자 선택(AskUserQuestion): 현황 화면 '취소' 분리 · 복원 작업 취소(시안 먼저 — Fable) · 백업 대상 표 배치 · 전체 점검(다중 에이전트) · 검증 표준 · 범위 최근 2주.
5축(A1 화면 · 표시 / A2 데이터 · 상태 / A3 보안 · 범위 / A4 '모름' · 수치 / A5 성능 · 캐시 · 시한) 39건 → 반증 1인이 코드를 다시 읽고 node 로 재현.
high 0 · 반증 1(A3-01 — 경로 오독, 데모 계정은 READ_DENY 하위라 403 · 재현) · 등급 조정 다수(A1-01 · A4-02 · A5-01 내림, A2-02 올림 — 폴더 표 거짓 '검증 성공' 을 새로 찾음).

- **현황 화면 취소 분리**: `vmView.bareosClass`(서버) · `bareosViewText.bareosClass`(웹)가 `fail = error` · `cancel = canceled` 로 나눈다(한 쌍 — 같은 입력 대조) · `corpCounts` · `sumCounts` 에 cancel(모르면 null) ·
  `priorityKind` 는 멈춘 실행을 '실패 우선 확인' 에 넣지 않는다(백업이 비면 old · never 가 잡는다) · 막대 회색 칸 · 필터 '실패 · 경고 · 취소'. 시험 `bareosCancelSplit2870`.
- **A2-02(medium) 복원 검증 판정 하나 `verifyOutcome`**(서버 `digest.js` · 웹 `bareosRestoreText.js` — `bareosVerifyOutcome2870` 가 10가지 입력으로 대조): failed = verify 'failed' · nic 'failed'(추적 놓침 · 재시도 소진 ·
  보내지 못함 · 이름 모름) · nic 'skipped' · state error · canceled · abandoned. 폴더 표는 켜 보는 중을 '검증 중'(info)으로. ⚠ 실패 경로에 `verify:'failed'` 를 써 넣지 말 것 — 리허설 표 '남김' 칸이 그 유무로 판정한다.
- **A2-01(medium · 업그레이드 경로) 엣지 동기화 '효과 없는 성공'**: 성공이면 attempts 를 0 으로 돌려 settle(30분) 뒤 매번 다시 밀었다(재현 — 번들 전송 + 엣지 재시작 30~40분마다 영구).
  이제 같은 대상 버전의 성공이 거듭되면 `noEffect` 를 세고 상태 'no-effect'(웹 표와 1:1) · settle × 2^n(상한 6시간 — `noEffectWaitMs`) · 상한에서 알림 1회(key `…:noeffect`, 실패 알림과 나눔) ·
  엣지가 대상 버전을 보고하면 해소 1회(`#closeNoEffect`). 시험 `edgeSyncNoEffect2870`(48시간 모의 — push ≤ 14회) · 변이 5/5.
- **A4-01 · A4-05 · A1-01 GPU 모름**: offUnknown 비고(웹 · 엑셀 같은 말) · KPI 모름 수 · 배치 모르는 GPU 의 VM 칸 '—' · 엑셀 프로파일 `gpuProfText`(웹 gpuTexts.prof 와 대조) ·
  `hostDown` = DISCONNECTED · NOT_RESPONDING(store.usageReadable 과 같은 규칙 — 잠재: SOAP 는 접어 보내고 REST 호스트에는 GPU 가 없다). 시험 `gpuAllocUnknown2870`.
- **A5-02 · A5-03 응답 캐시 세대**: memoJson 의 ETag = 키(스냅샷 세대 + extraKey)라 키에 없는 변화는 304 로 옛 화면이 남는다(재현). bareos-live 에 `liveGen()`(원장 · 그룹 · 폴러 · `liveRev` · `cancellingKey`) ·
  restore-folders 에 원장 세대. `w=`(쓰기 범위)는 그대로. 시험 `bareosLive2833` 끝(같은 스냅샷에서 취소 표지 → 첫 ETag 재요청 200) · 변이 2/2.
- **A3-03 `POST digest/send` 에 fullWriteOnly**(형제 PUT 과 같이) — 시험이 **거부 사유가 fullWriteOnly 의 것인지** 본다 · 변이 확인.
- **A5-01 묶음 복원 · 복원 검증 전체 시한 `RESTORES_DEADLINE_MS`**(= 엣지 인출 + 회신 + 여유 — 엣지 경로를 먼저 끊지 않는다). ⚠ 행동 시험이 아니라 산수 + 소스 스윕이다
  (지연하는 가짜 Director 가 없다 — 시한이 끊은 뒤 분류는 ops.restores 기존 코드). 변이 확인.
- **A2-03 늦은 검증 회신**: `sameOp` 가 시한으로 닫힌(`reapOps`) **같은 작업**의 늦은 회신(`late`)을 받는다 · 재시도(다른 opId) 뒤 옛 회신 · 늦지 않은 두 번째 결과는 버린다. 시험 `bareosVerifyLate2870` · 변이 3/3.
- **A1-04 · A1-05 회차 중단 표시**: 줄 대기 · 보내는 중에는 lastFire(이전 회차)의 중단 기록을 보지 않는다 · `cancelSummary.startUnknown`(시작 결과 모름 — jobid 가 없어 취소를 못 보낸 수 · 문구 '취소 못 함 — Director 에서 확인').
  남긴 것: 직전 중단 없이 그룹 VM 하나를 단건 취소한 '실행 중' 회차는 `cancelPlan.sent` 가 회차 · 그 밖을 나누지 않아 구분하지 못한다(서버가 `sentFire` 를 따로 내야 정확 — 별건).
  → ✅ **v2.906 에 해결**(`cancelPlan` sentFire · stuckFire → 웹 `groupStopState` '멈추는 중(실행별 취소)' · '실행 중 · 실행별 취소 n' — `bareosCancel2867` · `bareosCancelText.test`).
- **저위험 묶음**: A4-02 엣지 동기화 한 줄(counts 없음 '엣지 판정 모름' · 마지막 오류 warn) · A1-02 픽바 CSS 이중 오프셋 제거(`--statusbar-h` 는 App 이 실측) · A4-03 폴더 표 vCenter 단위 모름 ·
  A4-04 바로가기 점은 REST 폴백(경보 미조회)이면 흐림 · A2-05 진행 중 이슈 담당자 해제 400(일괄은 그 키만) · A2-06 `finishRestores` 던지지 않음(시험 없음 — try/catch 한 줄) · A4-06 요약 '실행 없음' 한정어.
- **사용자 보고(2026-11-03 · 스크린샷 jobid 158 — Director 'is running' 인데 'FD 진행 보고 없음')**: 원인은 확정하지 못했다(그 순간의 FD 원문이 없다). 코드에서 이 표시를 거짓으로 만드는 경로 두 개를 고쳤다:
  ① 판정이 Director 단위였다 — `live.ok` = 그 Director 의 FD 중 **하나라도** 답함 → 그 잡의 FD 조회가 실패했거나 묻지 않았어도 '보고 없음' · 3시간 뒤 '멈춤 의심'. 이제 `liveParse.jobFdState`(그 잡의 client, 없으면 법인 FD).
  ② Director 가 FD 에 접속하지 못한 답('Failed to connect to Client' — Bacula 계열 dird 문구, 소스 기억 기반 · 실환경 원문 미확인)을 콘솔 오류가 아니라는 이유로 잡 0개 성공으로 받았다 → `fdAnswerIssue` 를 중앙 liveTick 한 곳에서(옛 엣지 회신 포함) 'fd-connect' 실패로.
  화면은 '보고 없음' 에 조회 시각 · FD 이름을 붙이고, FD 실패에도 '진단 원문' 을 연다. 시험 `bareosLive2833` 끝(가짜 Director 가 접속 실패 문구) · 웹 `fdLineOf` · 변이 2/2.
  남긴 것: 다른 원인(엣지 대행에서 이전 조회가 남은 경우 · FD 출력 모양 차이)은 확인하지 못했다 — 다시 나오면 '진단 원문' 의 FD 원문으로 판정한다.
- **고치지 않음(사유)**: A1-06(설계 — 반증 F1 주석) · A1-07(admin 전용 응답 · 비밀 아님) · A1-08 · A1-09(피벗용 비정규화 · 같은 원천 반올림) · A2-04(시나리오 2 '주 1회' 설계 · 1 은 재시도 상한 설계 필요) ·
  A2-07(문구가 모호함을 밝힘 — `verify:'unknown'` 은 다음 판정 정리 때) · A3-04 · A3-05(신뢰 모델 · 최고 권한) · A4-08~10 · A5-04~06(현재 규모 근거 없음) · A5-07(상한이 동시 push 방지와 충돌 — A2-01 뒤 재검토).
- **사용자 판단으로 남긴 것**: ~~A3-02 이슈 트래커에 범위 축이 없다~~ → ✅ **v2.871 에 법인 축으로 해결**(`routes/api/issues.js accessOf` — 조회 밖 404 · 쓰기 밖 403 · 담당자 후보는 그 법인을 볼 수 있는 사람만). v2.938 정정 — 고친 뒤 이 줄을 정정하지 않아 v2.938 개선 제안이 이 줄을 근거로 '결정 대기' 라고 잘못 제안했다.
  ✅ v2.871 에서 해결(사용자 선택 '계정 이름 목록을 전체 범위 계정에게만' · 이슈 법인 축 — 커밋 6399f924 · 4247a5d6): 담당자 후보는 조회 · 쓰기 모두 무제한 계정만 로컬 계정 전부, 범위 계정은 보이는 이슈의 이름 + 자기 자신, viewer 는 빈 목록(`routes/api/issues.js people` · 시험 `issues2871` ②).
  정정(2026-11-04): v2.876 · v2.877 보고에서 이 질문을 '답을 기다리는 질문' 으로 다시 물었다 — 이미 v2.871 에서 정하고 구현된 것이었다(이 줄을 고치지 않아 생긴 오해).
- **별건(다음 점검 첫 후보)**: A3-06 중앙 GPU 수신(`routes/central.js` `{ ...g }`)이 아는 키 화이트리스트 없이 나머지를 통과시킨다(엣지 계약 — 변이 검증 대상).
  → ✅ **v2.871 에 해결**(아는 키만 — `gpuRecvWhitelist2871`). v2.906 문서 정정.
- 작업 방식 교훈: ① v2.867 에서 웹 시험 2개만 돌려 CI 가 깨졌다 → 커밋 전 웹 vitest **전량**. ② 감사 보고서의 등급 · 주기는 반증이 자주 고친다(A2-01 '10분마다' → 30~40분 · 대신 재시작 동반) —
  보고를 그대로 옮기지 말고 반증 문서로 정정해 적는다. ③ 시험 고정값이 틀려(GPU cpuUsagePct 누락) 코드 결함처럼 보인 적이 있다 — 실패하면 고정값부터 의심한다.

## v2.872 통합 에러 로그 — 로그 서랍 · 따로 보기 · 묶어 보기 · 묶음 로그(2026-11-04 · 시안 docs/design/bareos-errlog · 사용자 컨펌 '구현해' · 검증 표준)

릴리스 번호: 같은 날 다른 세션이 v2.871.0(GPU 할당율 버그 점검)을 먼저 게시해 이 작업은 **v2.872.0** 이다. 주석 · 시험 이름은 2872 로 맞췄고 개발 중 커밋 메시지에는 'v2.871' 로 적혀 있다(이력은 고치지 않는다).

- 원인(사용자 스크린샷 — '실행 이력' 을 누르면 무관한 VM): 에러 행의 열기가 고정 주소 `#/tools/bareos-backup/history` 였고, 진행 · 이력은 대상 목록의 첫 VM 을 골랐다. 행에는 vmId · jobid 가 이미 있었다.
- **묶음 로그 규칙**(`bareos/logFirstError.js` · `ops.logs` · `POST /tools/bareos-backup/logs/bulk`): 회신은 첫 오류 줄만(원문은 낱건 `GET jobs/:id/log`) · 상한 `LOGS_MAX` 15(웹 `BULK_LOG_MAX` 와 시험이 대조) ·
  Director 마다 세션 하나 · 항목마다 '이 잡의 실행인가'(단건 log 와 같은 검사) · 조회 범위 밖은 없는 대상과 같은 답(Director 에 묻지 않는다) · 전체 시한 `LOGS_DEADLINE_MS` ·
  엣지 작업 'logs'(TTL 240초 · `edgeResult.logs` — 첫 오류 줄 칸이 없는 성공은 못 읽음) · 옛 엣지는 안내만(낱건 15번으로 돌리지 않는다 — v2.867 과 같은 규칙).
- **같은 모양 ≠ 같은 원인**: `backupErrors.withShapeGroups` — Bareos 실행은 법인 · 결과 · 메시지(레벨 · 오류 수)가 같고 1시간 창(묶음의 가장 옛 행 기준 사슬) · 그 밖은 예전 키.
  예전 '같은 원인' 키는 잡 이름이 VM 마다 달라 Bareos 를 한 번도 묶지 못했다. '같은 오류' 는 묶음 로그가 첫 오류 줄 서명(VM 이름 · 숫자 · 따옴표 안 지움)을 대조한 뒤에만 · 전부 제각각이면 same 없음.
- 첫 오류 줄 = 첫 'Fatal error:' · 없으면 보고 머리줄 · 보고 칸이 아닌 첫 'Error:' · 없으면 null('오류 줄 없음' — 0 이 아니다). 외부 입력이라 줄 600자 · 앵커 · 유한 반복(ReDoS 비율 시험).
- 웹: 작업 로그 본문 `BareosJobLog.jsx`(JobLogPanel — 늦은 응답 gen) 하나를 운영 LogModal 과 서랍이 같이 쓴다 · '이력 →' 은 `saveRunFocus`(tab 'runs' · jobid) → HistoryTab 이 그 VM 을 사람이 고른 것처럼(실행 중 표를 따라가지 않게) ·
  백업 대상 패널은 runs 넘기기를 먹지 않는다 · 묶어 보기 표는 묶음 단위 정렬(STable 은 행을 낱개로 섞는다).
- 시험 `bareosErrLog2872`(7 — 실제 라우터 + 가짜 Director 포함) · 웹 `backupErrLog2872`(9) · 변이 6/6(범위 · 라우트 상한 · 엣지 정제 · 잡 대조 · 1시간 창 · 근거 없는 same).
- 시안과 다른 점 5가지는 docs/design/bareos-errlog/README.md §7(서랍의 Full 실행 단추 없음 · 묶음 진행 막대 없음 · 400px 목록은 표 · ↑↓ 키 없음 · 복사는 본문 단추).

## v2.875 버그 수정 · 프로그램 개선 · 전체 점검(이슈 트래커 v2.864~ · Bareos/GPU v2.870 — 5축 + 반증 1인 — 2026-11-04)

- 사용자 선택: A3-06(중앙 GPU 수신 화이트리스트) · A3-02(담당자 후보 노출) · 전체 점검(다중 에이전트) · 이슈 법인 축 · 알림(메일·Slack) · 자동 할당 · viewer 요청 등록 · 진행 공유 4종 · 검증 표준.
- 점검 37건(A1~A5) → 반증 1인이 같은 원인 5쌍을 묶어 32항목 판정: **반증 0 · 확정 31 · 보류 1**(A3-02 의 '인증을 끈 설치의 대체 역할 viewer 도 요청 등록' 정책). 등급 하향 4건, A4-01 high 유지.
- 확정분은 전부 고쳤다(목록은 커밋 메시지). 보안·범위 수정(A3-01·A3-02·A3-04·A3-05·N1·A1-01·A1-02)과 알림 동작(A2-02·A2-03·A2-05·A5-01·A4-03)은 변이 14건으로 확인(전부 잡힘 —
  A4-03 은 처음에 살아남아 통계 단언을 더했다).
- **정정(반증 판단과 다른 것)**: A4-01 의 '백업 오류 목록에도 거짓 멈춤 의심이 실린다' 는 사실이 아니다 — `routes/api/veeam.js` 가 `cv.live.ok` 일 때만 `stuckRows` 를 부르고
  실패 틱은 `live.ok=false` 다. 실제로 틀렸던 곳은 진행 현황 행 배지·법인 stuck 수·totals.stuck. 시험(`bareosLive2833`)에 stuckRows 빈 배열 단언도 넣었다.
  A4-01 결함 경로는 '명령 단계 시한' 이 아니라 '세션을 열기 전 끊김'(접속·핸드셰이크·엣지 대행 시한)이었다 — hang 방식 시험은 옛 코드에서도 통과했다.
- 정책 결정(근거로 정함): A3-01 의 '로컬 계정이 아닌 이름' 은 AD 사용자로 보고 전체 범위로 판정한다 — AD 로그인 사용자 객체에는 범위 축이 없다(`auth/ad.js` authenticate 가 username·name·role 만).
  N1 은 파일 머리 주석·이 문서의 기존 서술대로 '조회·쓰기 모두 무제한' 일 때만 전 계정 목록을 준다(코드를 문서에 맞췄다).
- **남긴 것**: ~~A5-05(GPU 엑셀 생성의 메인 스레드 블록 +24% — 4배 규모 최대 525ms, low)~~ → ✅ **v2.938 해결**(공용 엑셀 워커 `gpu/allocTreeXlsxWorker.js` · 회귀 `gpuAllocXlsxWorker2938`) · A3-02 정책 부분(사용자 결정 대기) · 재기동 직전 1분 묶음의 일반 알림(할당·상태·댓글)은
  메모리에만 있어 되살릴 수 없다(종료 때 비동기 발송을 기다릴 수 없다 — 기한 알림만 기록이 '보낸 뒤' 라 다시 보낸다) · Slack·Teams 실제 렌더링 미확인(A3-03).


## v2.874 Bareos 복원 · 검증 버그 점검(5축 + 반증 1인 — 2026-11-04 · 기준 7afeb3da)

사용자 요청 '버그 찾아서 개선' · 선택 '최근 Bareos 복원 · 검증' · '② 표준'. 분석 5축(B1 명령 · B2 원장 · 동시성 · B3 마무리(vmclone) · B4 검증 · 요약 · B5 화면) + 반증 1인.
반증은 Bareos 원문(ua_restore.cc · ua_run.cc · lib/scan.cc · filed/dir_cmd.cc · bareos-fd-vmware.py 23~25)을 GitHub 에서 다시 받아 바이트 대조했다. 확정 39(high 2 · medium 9 · low 28) · 반증 1(B3-08).

- **B1-01(high · 재현) 복원 pluginoptions 의 공백**: restore 는 받은 pluginoptions 를 run 명령으로 **따옴표 없이** 다시 조립해(`" pluginoptions=%s"`) 한 번 더 쪼갠다 —
  'Seoul DC' · 'datastore1 (1)' 같은 값이 잘려 run 이 'Invalid keyword' 로 거부했다. `restoreCommand` 가 `consoleQuote(…, { literalQuotes: true })`(configure add 와 같은 방식).
  시험 `bareosRestoreBugs2874` 가 lib/scan.cc next_arg 이식으로 두 번 파싱을 재현한다. 실 Director 실측은 없다(원문 이식 에뮬레이션 — 5개 판 원문 동일).
- **B1-02** 로컬 VMDK 는 `where=/tmp/bareos-restores`(복원 잡 Where = / 를 FD 가 '' 로 바꿔 FD 루트에 풀렸다) · **B1-04** probe 미리 보기에 v2.866 기본 키(`--vcserver · --config-file · --dc · --folder`).
- **B5-01(high · 재현) 결과 모름이 두 번째 복원을 불렀다**: 묶음 전 항목이 '보낸 뒤 끊김' 이면 502 '한 대도 시작하지 못했습니다' → 웹이 확정 실패로 보여 다시 누르면 202(실측).
  이제 ① 원장에 결과 모름 기록(`addRestore({ unknown:true })` — jobid 없음 · 폴러가 추적하지 않음) ② `restoreHeld`(진행 중 ∨ 결과 모름 6시간 — `RESTORE_UNKNOWN_HOLD_MS`, 웹 같은 값 대조)를
  묶음 · 단건 · 삭제 · 검증 고르기가 본다 ③ 새 VM 이름 예약(at 기준 24시간) ④ 응답 504 + `code:'unknown'` + `unknown` 수 ⑤ 단건 `ops.restore` 도 MID_COMMAND_CODES 를 unknown 으로.
  웹은 항목별 사유를 그리고(B5-02) 결과 모름이면 마법사를 비운다. 시험 `bareosRestoreUnknown2874`(가짜 Director 가 restore 를 받고 끊음) · 변이 4/4.
- **검증 회차(G3)**: B2-01 대상 잠금(jobLocks — 못 잡으면 건너뜀) · addRestore null 은 '시작' 으로 세지 않음 · B3-03 끝맺음 불가 vCenter(실행 위치 conflict · none, 직접이면 onDemandVcBlock)는 보내지 않음 ·
  B4-01 판정 전에 자르지 않고 통과한 것으로 perCorp 대를 채움(후보 상한 perCorp+30 · 건너뛴 VM 은 triedAt 으로 다음 회차에 뒤로) · B4-03 기록은 Director 마다 4건 ·
  B4-08 원장 못 읽음 = 미룸(회차 차지 안 함) · GET 503 · B4-09 회차 차지 저장 실패면 보내지 않고 메모리 차지도 되돌림 · B4-02 0대 회차도 감사 + 화면 '법인별 마지막 회차'. 시험 `bareosRehearsalBugs2874` · 변이 4/4.
- **마무리(G4)**: B2-02 vCenter 줄(perVcenter)의 bareos-nic · bareos-verify 를 업그레이드 대기 목록에(`execOp.runningBareosFinishes` → manager) · B3-01 엣지 워커 회신에 toolsMs · deleted(남김 false 도 —
  중앙 정제 · finishOp · 원장이 불리언 그대로, 없으면 화면 '모름') · B3-04 장치 목록이 비거나 모르는 NIC 종류(macAddress 가 있는데 NIC_TYPE_RE 밖)면 켜지 않음(앞 · 뒤 두 검사) ·
  B3-05 끄기 전 전원 실측 · B3-07 로그인 실패를 사유로 · B2-03 끝난 복원을 옛 행이 되돌리지 않음 · B2-04 마무리 중 복원은 다시 묶기에 남고 삭제 409(24시간 상한) · B2-06 같은 jobid 두 항목.
  시험 `bareosFinishDigest2874` · `vmCloneCenter2793`(워커 왕복) · 변이 5/5(B3-04 는 첫 변이에서 시험이 못 잡아 — 뒤 검사가 같은 문구로 막았다 — 사유 문구 · 다시 읽기 실패 경우로 고쳤다).
- **요약 메일(G5)**: B4-04 창은 끝난 시각(finish.at → endedAt → at) · 진행 중 검증은 따로 · B4-06 모름 법인 실패 행 표지 · B4-10 기동 뒤 첫 폴러 조회 전 미룸(15분 상한) · B4-11 엣지 판정은 `service.isEdgeNode` 하나.
- **화면(웹)**: B5-05 여러 대면 덮어쓰기를 새 VM 으로 · B5-06 데이터스토어 못 읽음 = null + 다시 읽기 · B5-07 실행 중 고르기 · 단계 잠금 · B5-08 50대 상한 안내 · 일부 선택 폴더 클릭은 빼기 ·
  B5-03 첫 VM 법인으로 잠가 다시 거름 · B5-04 한 vCenter 일 때만 일괄 데이터스토어. 시험 웹 `bareosRestoreBugs2874`.
- **고치지 않음(사유)**: B1-03(폴더 안 데이터센터 — 플러그인 23/24 한계, 경고 칸 설계 필요) · B1-05(호스트 폴더 안 클러스터 — 화면 안내만 가능) · B1-06(INI 이중 지정 경고 — 실환경 잡 로그 먼저) ·
  B2-05(단건 라우트 nic 기본 · 예약 — 웹 미사용 · 시험 다수 의존) · B3-02(런타임 mock 전환 중 실 복원 — 안전 판정 설계 필요) · B3-06 · B4-12(동시성 설계 — v2.862 F6 재검토 사안) ·
  B4-05(요약의 백업 진행 중 칸 — 실패 메일이 따로 알림) · B4-07(다음 회차 시각 표시 — 동작 변경 아님).
- 작업 방식 교훈: ① 변이 검증에서 '두 겹 방어' 는 한 겹을 지워도 시험이 통과할 수 있다 — 겹마다 다른 사유 문구로 단언한다(B3-04). ② 소스 모양 시험(`saveState();` 바로 뒤)이 새 규칙과 부딪히면
  규칙을 지키는 새 모양으로 고친다(시험을 지우지 않는다). ③ 다른 세션이 같은 번호를 먼저 쓰면 주석 · 시험 이름까지 새 번호로 바꾼다(2871 → 2874).

## v2.876 포탈 미등록 Bareos 를 지우고 설치 · 서버 초기화 스크립트(2026-11-04 · 사용자 화면 '이미 설치된 Bareos ✗' · '프로그램으로 만들어줘' — 둘 다 · 검증 표준)

- 원인(사용자 화면 — UDSR26061901 10.84.77.114 · 사람이 직접 설치한 Bareos 25.1.2~pre73): 포탈에 Director 가 없는 법인은 대상 표가 '새 설치' 이고 사전 점검이 기존 설치를 ✗ 로 막는데,
  조치 문구가 가리킨 '대상 표에서 초기화 후 재설치' 는 Director 가 등록된 법인에만 있었다(`targets.js buildTargets` — mode 는 Director 유무로만). 막다른 길.
- 고친 것: ① 서버 스크립트 `packaging/bareos-bundle/bareos-reset.sh`(지금 바로 쓰는 길 — 기본은 아무것도 보관하지 않음 · 사용자 결정) ② 마법사 사전 점검의 '초기화 후 재설치로 진행…'
  (본문 `resetExisting === true` → `resetTarget` 이 재설치로 · 확인 규칙(ack · 볼륨 삭제 법인 이름 · 실행 중 작업)은 재설치 그대로 · 4단계가 Director 를 새로 등록 · 감사 문구 따로).
- **반증 1인 확정분(재현 → 고침 · 판정 하나 `job.js resetChecked` 를 사전 점검 SSH 전 · 뒤 · 0단계 다시 하기 · 러너 띄우기 직전에)**:
  D(높음) Director 등록부(bareos.json)를 못 읽으면 빈 목록이 돼 다른 법인 판정이 꺼졌다 → `settingsLoadError` 면 503 ·
  A(중간) SSH 주소 · 경로 src IPv4 만 대조 → 사전 점검 `@@addrs`(hostname -I) · 호스트 이름 · 짧은 이름 · 끝 점까지(틀리면 거부하는 쪽 · 루프백은 담당 엣지로) ·
  B(중간) 0단계 다시 하기가 판정 없이 초기화를 다시 띄웠다 · C(낮음~중간) 같은 서버의 다른 vCenter 작업 기록(전부 되돌림 아닌 것)을 보지 않았다 ·
  E(낮음) 업로드가 길어지는 동안 등록된 Director 를 0단계가 지웠다 → 러너 띄우기 직전 다시 판정 · F(낮음 · UX) 자기 법인의 미매핑 Director 도 거부 — 문구가 두 경우를 말한다.
  스크립트 G `--dry-run` 이 PostgreSQL 을 켰다 · H Archive Device 를 따옴표 없이 펼쳐 '/data/bareos vol' 이 형제 디렉터리를 지웠다(배열 · 따옴표) ·
  I /var/log · /var/lib/pgsql · 홈 바로 아래가 safe_voldir 를 지났다 → 러너 · 스크립트 같은 글자로 막음(시험이 두 함수 본문을 대조). 러너 쪽 공백 경로는 `planEnv` 의 `volumeDirIssue` 가 이미 뺐다.
- 시험 `bareosInstallResetUnreg2876`(9) · `bareosResetScript2876`(10 — 실제 bash · 가짜 루트) · 웹 `bareosInstallReset2876`(6) · 변이 10/10 + 16/16(첫 회 '끝 점' 생존 → 짧은 이름이 없는 IP 끝 점 단언 추가 ·
  '루프백 빼기' 는 `same()` 이 이미 거르는 등가 변이라 중복 코드를 지움). `startInner` 의 '표지 단 사전 점검 필수' 검사는 같은 본문으로 다시 점검하므로 시험으로 어긋남을 만들 수 없다(이중 방어 — 변이 미검증).
- 정정: 릴리스 노트 첫 판이 스크립트가 /etc/bareos 를 tar 로 보관한다고 적었다 — 틀림(그것은 러너 0단계 동작 · 스크립트는 보관하지 않는다). 커밋 전 고침.
- 남긴 것: Director 를 다른 DNS 이름(별칭 · CNAME)으로 등록했으면 알아보지 못한다(DNS 를 풀지 않는다 — 짧은 이름이 다르면 통과) · 작업 기록 파일이 손상되면 C 판정이 빈 목록으로 돈다(기존 load 규칙) ·
  초기화 확인 화면의 볼륨 목록은 safe_voldir 를 거치지 않은 전체 목록이다(거부된 경로는 러너가 건너뛰고 로그에 남김 — 실제로 지우는 것이 화면보다 적은 쪽).

## v2.879 Bareos 완전 설치 '등록부 대상 연결'(2026-11-04 · 사용자 요청 '다르게 들어간 Agent 명을 수정할 수 있는 기능' · '기존 설치된 목록에서 선택' · '오타나 다른 오류 방지' · 방식 'Bareos 화면에서 바로 연결')

- 원인(사용자 화면 — '불가 — 배포 등록부에 엣지 ‘agent-WA’ 의 SSH 대상이 없습니다 — 배포 › 엣지 노드에서 저장하세요'): 대상 표는 배포 등록부에서 agentName 이 그 엣지 이름(대소문자 무시)인 항목을 찾는데,
  저장된 대상의 이름이 다르게 들어가 있었다. 문구가 가리킨 '배포 › 엣지 노드' 는 **없는 메뉴**였다(실제: 설정 › 원격 법인(DC)에 Edge 노드 포탈 설치) — 문구 · SSH 인증 실패 조치 문구 고침.
- 고친 것(`bareos/install/linkTarget.js` · 라우트 `POST …/settings/install/link-target` · 화면 `BareosInstall.jsx LinkCard`):
  이름은 **입력받지 않는다** — 행의 엣지 이름(인벤토리를 올리는 인증된 이름)을 서버가 vcenterId 로 다시 구한다(본문의 이름 칸 무시) · 대상은 저장된 배포 대상에서만 ·
  다른 엣지가 쓰는 이름 · 다른 법인의 완전 설치 작업(전부 되돌림 아님 — 법인마다) · SSH 비밀번호와 키가 없는 대상은 잠금(화면도 같은 규칙으로 까닭 표시) ·
  바꾸기 **전에** SSH(시한 30초 · 세션 끊음)로 **지금 도는** 포탈 이름(`effectiveAgentName`)을 확인 — 다르거나 확인 불가면 바꾸지 않음 · SSH 뒤 판정 다시 ·
  바꾸는 것은 `deployRegistry.setTargetAgentName`(agentName 하나 · expect 대조 · 개행 거부) — SSH 주소 · 비밀 · 토큰 · 수집 서버 등록부 그대로 · 감사(성공 · 거부 모두 · 대상 id).
- **반증 1인 확정분(재현 → 고침)**: F1(중간) 첫 판은 포탈이 없는 서버(hostname 만 같음) · root 아닌 계정(portal.env 를 못 읽어 hostname 비교) · 멈춘 포탈의 남은 portal.env 를 통과시켰다
  → root 필수 · 포탈 포트에 리슨하는 프로세스(`ss -ltnp` pid) 필수 · 유닛 env 파일 존재 · 엣지가 중앙에 보고한 hostname(`agentIdentity` — 메모리 기록 · 모름 = 통과)과 `sameHostName` 대조(v2.777 토큰 적용과 같은 겹) ·
  F2(낮음) 확인한 엣지 이름과 기록하는 이름(SSH 뒤 다시 읽음)이 다를 수 있었다 → 다르면 거부 · F3(낮음) 다른 법인 작업 표지가 그 대상의 가장 새 작업 하나만 봤다 → 법인마다 ·
  F4(낮음) 저장 실패에도 메모리 값이 바뀐 채 남았다 → 되돌림(`saveTarget` 은 같은 패턴이 남아 있다 — 기존 동작). nit: 개요가 대상 표를 두 번 만들던 것 · 카드에 '목록 다시 읽기' ·
  SSH 로그인 실패한 대상은 화면이 다시 누르지 못하게 잠금(반복 로그인 = 계정 잠금) · 거부 감사에 대상 id.
- 시험 `bareosLinkTarget2879`(14 — 실제 배포 등록부 파일 · 가짜 SSH · express 라우트) · 웹 `bareosLinkTarget2879`(7) · 변이 12/12(동시 실행 가드 변이는 '취소' 로 검출).
  Chromium 1440 · 400(데모 — 일곱째 엣지 'edge-demo-7' 의 대상이 'edge-demo7' 로 저장됨): 가로 넘침 0 · pageerror 0 · 다른 서버 거부 문구 · 연결 뒤 '설치 가능'.
- 남긴 것: 기존 '편집 → 대상 수정' 으로 이름을 바꾸면 수집 서버 자동 등록이 새 id 를 하나 더 만든다(`autoRegister.js collectorIdFor` — 수집 데이터센터 칸이 빌 때 · 이 기능은 등록부를 건드리지 않아 해당 없음) ·
  systemd drop-in `Environment=` 로 이름을 정한 엣지는 판정이 어긋날 수 있다(v2.777 과 같은 한계 — 다르면 거부하는 쪽) · 실제 엣지에서 SSH 확인은 미실측(가짜 SSH · 데모로만 확인).

## Bareos 재해 복구 1차 — 모듈 규칙(2026-11-04 · 시안 ② 'vCenter 를 다시 설치한 뒤 법인째 되살리기' · 사용자 결정 '두 번에 나눠' · '② 표준')

- **범위**: 1차 = 새 vCenter 점검 · 백업 당시 데이터센터 › 폴더에서 고르기 · 위치 짝짓기 · 50대씩 사람이 보내기. 2차(복구 순서 — 단계 자동 실행 · 재시작 이어가기)는 아래 '재해 복구 2차' 절(2026-11-04 정정 — 이 줄은 '아직 없다' 였다). 2차부터 시험 1대가 성공한 법인은 화면이 50대씩 보내기 대신 복구 순서로 보낸다(서버 `restore/bulk dr` 는 그대로 있다).
- **판정 코어**: 서버 `bareos/drPlan.js`(`drItemIssue` · `drCheckView` — 순수) · 웹 `bareosDrText.js`(고르기 · 짝짓기 · 보낼 모양만 — 판정은 서버가 다시 한다).
- **dr 규칙은 서버가 지킨다**: `restore-check/bulk` · `restore/bulk` 의 `dr: true`(불리언만) → 항목마다 새 VM · `nic: 'disconnect'` · 클러스터(또는 호스트) 필수. 위반은 OTP · Director 앞에서 400.
  `dr` 를 빼고 보내면 일반 묶음 복원 규칙(이미 있는 기능 — 권한 · 범위 · OTP 같음)이다. 감사 동작 이름은 'Bareos 재해 복구'.
- **데이터센터 바꾸기**: `restorePlan` 새 VM 의 `newVm.dc` — 그 vCenter 호스트의 `vcDatacenter` 에 있는 이름만 · 클러스터는 그 데이터센터 안. 폴더는 **백업 때 경로 그대로**(placementAt) —
  플러그인이 없으면 만든다(bareos-fd-vmware `find_or_create_vm_folder` · 23~25 원문). 포탈은 vCenter 에 폴더를 만들지 않는다. 데이터센터는 플러그인이 만들지 않는다(이름으로 찾음 — 23/24 는 루트 바로 아래만 · B1-03).
- **클러스터 필수의 근거**: 클러스터 · 호스트를 주지 않으면 플러그인은 백업 때 호스트를 찾는다(create_vm) — 다시 설치한 vCenter 에는 없을 수 있다.
- **복원 지점의 백업 때 위치**: `restore-points/bulk` 가 지점마다 `at{dc, folder, vmName}`(placementAt — 복원 명령과 같은 함수)를 싣는다. 화면 트리는 이 값으로 그린다.
- **점검(`GET dr/check`)**: 조회 범위(밖은 404) · 원장 못 읽음 503 · 포탈이 아는 것만(Director 마지막 조회 · 인벤토리 수 · 원장 대상 중 인벤토리에 없는 VM · 사이트 매핑) —
  FD INI(인증서 지문) · 포탈 계정 권한은 **unknown**(확인 방법만). 범위 · 데모 계정에는 매핑 값(주소 · INI 경로)을 '채워져 있음' 으로 가린다. 못 읽은 여유는 null.
- **화면**: 기준 시각(브라우저 현지 시각) **이전에 시작한** 마지막 성공 지점(체인 있음)만 — 시작 시각을 못 읽은 지점은 고르지 않는다. 재해 복구 보기는 기억하지 않는다(평소 복원 화면이 먼저).
  늦게 온 응답 버리기는 점검 · 지점 읽기 · 미리 보기가 **따로** 센다(같은 카운터면 '다시 점검' 이 지점 읽기를 조용히 멈췄다 — 구현 중 발견).
- 시험 `bareosDr1`(라우트 포함 · 변이 5/5) · 웹 `bareosDrText`. 실환경 미확인(추정): 다른 이름 데이터센터로 복원했을 때 플러그인의 폴더 생성 · `restore_cluster` 경로 해석(호스트 폴더 안 클러스터는 경로가 필요 — B1-05).
- **반증 1인 결과(2026-11-04 · 확정 · 추정 구분)와 반영**:
  R1(플러그인 원문으로 확인 — 영향은 실환경 미확인 추정) 디스크를 쓰는 덤퍼는 **백업 때 저장한 vCenter 접속값**(주소 · 계정 · 비밀번호 · 인증서 지문 — vmw2 23 :2603-2614)을 쓰고
  복원 때는 VM MoRef 만 바꾼다(:658-671) → 다시 설치로 지문이 바뀌면 VM 껍데기만 생길 수 있다. 반영: 그 법인 재해 복구 1대가 성공(7일 안 · `drTrialIssue` · 웹 `drTrialOk` 같은 기간 대조)한 뒤에만 2대 이상(서버가 막는다).
  **이 한계 자체는 포탈이 고칠 수 없다** — 지문이 바뀐 vCenter 에서 1대가 실패하면 인증서를 옛것으로 되살리거나 Bareos 쪽 조치가 필요하다(실측 필요).
  R2(원문 확정) 실제 접속은 FD INI 의 vcserver 가 플러그인 옵션을 덮는다(:219-228) → 점검에 '실제 접속은 INI 우선' · 매핑 주소가 등록 주소와 다르면 warn.
  R3(재현) 끝난 묶음의 VM 이 다음 묶음으로 되돌아와 묶음 전체가 400 → 최근(24시간 · 실패 · 취소 제외) 보낸 이름은 '최근 보냄' · 보내는 것은 미리 본 항목 그대로 · 묶음이 바뀌면 미리 보기 무효.
  R4(코드 확정) 실패한 복원도 이름을 24시간 예약 → 실패 · 취소로 끝난 복원은 그 뒤 인벤토리 수집이 있으면 예약을 푼다(껍데기가 생겼으면 인벤토리 이름 대조가 막는다 — 일반 묶음 복원에도 같은 규칙).
  **정정(2026-11-05 버그 점검 B4-01 — 재현)**: 이 해제는 운영에서 한 번도 동작하지 않았다 — 비교 기준 `Number(snapshot.generatedAt)` 가 운영의 ISO 문자열에서 NaN → 0 이었다(시험 픽스처만 숫자). 아래 '버그 점검' 절에서 고쳤다.
  R5(기제 재현 · 영향은 배포 시간대에 달림) 카탈로그 시각은 포탈 서버 시간대로 읽고 입력은 브라우저 시간대 → 기본값을 비우고 시각 기준을 화면에 밝히고 기준 시각을 감사에 남긴다(Director 시간대 보정은 하지 않았다 — 남김).
  R6(확정) 점검 ✕ 는 화면만 막았다 → dr 묶음은 서버가 `drGateBlock`(점검 bad · 시험 1대)으로 막는다. R7(재현) 호스트도 바꾼 데이터센터 안. R9 늦은 결과는 법인이 바뀌었으면 띄우지 않는다.
  남김: R8(원문 확정) 호스트 폴더 안 클러스터 · 폴더 안 데이터센터는 플러그인이 경로로 찾는데 포탈은 이름만 보낸다 — 실패는 플러그인 오류로 보인다(경고 칸 설계 필요). 변이 10/10(1차 5 + 반영 5).

## Bareos 재해 복구 2차 — 복구 순서(단계 자동 실행) 모듈 규칙(2026-11-04 · 시안 ② Disaster2 '3. 복구 순서' · 사용자 '2차 진행해줘' · '② 표준')

- **실행기**: `bareos/drRunner.js` — 상태 파일 `bareos-dr-runs.json`(원자적 쓰기 · 손상이면 보존하고 실행기와 시작을 멈춘다 · 503). 30초 틱(`drTick` — 재진입 가드 · 엣지 노드에서는 돌지 않는다).
  회차 = 단계(이름 · 동시 복원 수 1~50 · 켜 보기) × VM(최대 10단계 · 1,000대). 한 vCenter 에 진행 중(running · paused) 회차는 하나.
- **단계 넘기기**: 그 단계 VM 이 **모두 끝나야**(복원 끝 + 끝맺음 — 네트워크 끊기 · 켜 보기 · `restoreFinishing`) 다음 단계. 실패 · 결과 모름이 하나라도 있으면 그 단계 끝에서 **멈춤**(paused) —
  사람이 확인하고 본인 OTP 로 계속(`resume` — 그 단계만 확인 처리 · 결과 모름 VM 은 다시 보내지 않는다). 멈추기(stop)는 OTP 없이(보내지 않는 쪽) · 다시 이어 갈 수 없다.
- **두 번 보내지 않기**: 보내기 **전에** 항목을 'sending' 으로 파일에 남긴다(저장 실패면 보내지 않는다). 재시작 뒤 'sending' 이 보이면 결과 모름으로 두고 멈춘다(다시 보내지 않음).
  보내는 동안 대상 잠금(`jobLocks`) · 업그레이드 대기(`inflight`). 직전 복원 결과 모름(`restoreUnknownHeld`)인 VM 은 실패로 두고 보내지 않는다 · 다른 복원이 도는 VM 은 다음 틱에.
  Director 회신이 결과 모름이면 그 VM 에 결과 모름 기록(`addRestore unknown`)을 남긴다 — 이름 예약 · 다른 경로의 복원이 6시간 막힌다(1차 · v2.874 규칙 그대로).
- **판정은 묶음 복원과 같다**: 시작(`POST dr/runs`)과 계획 확인(`dr/runs/check`)이 `drRunGate` 하나 — 단계 정규화(`normWaves`) → 쓰기 범위(조회 밖 404 · 쓰기 밖 403) →
  **시험 1대 규칙은 회차 전체 대수로**(50대 묶음마다 보면 단계마다 1대인 회차가 규칙을 비켜 간다 — 구현 중 발견) → 50대씩 `bulkRestoreGate(dr)` → 항목 사유. 보낼 때마다 실행기가 다시 판정한다
  (`drGateBlock` 점검 ✕ → 멈춤 · `bulkRestorePlan` + `drItemIssue` · 이름 예약은 `restore.js reservedRestoreNames` — 라우트와 같은 함수).
- **OTP**: 시작 · 계속만. 순서는 등록 확인 → 상태 파일 503 → 판정 → 진행 중 409 → **그다음에** OTP(전제 실패가 1회용 코드를 태우지 않게). 자동으로 보내는 것은 시작한 사람 이름으로(그룹 실행과 같은 모델).
- **켜 보기**: 그 단계 복원은 `verify: true, deleteOnOk: false`(네트워크 끊은 채 켜서 Tools 확인 뒤 끈다 — **지우지 않는다**). 재해 복구 켜 보기는 복원 검증(리허설) 결과 · 요약 메일 검증 수에 넣지 않는다(`!r.dr`).
- **설정 백업 복원 제외**: `bareos-dr-runs.json` 은 `RESTORE_EXCLUDE` — 진행 중에 만든 백업을 되살리면 끝났거나 멈춘 회차가 '진행 중' 으로 돌아와 OTP 없이 다시 보낸다(구현 중 발견).
- **화면**(`BareosDrRun.jsx` · `bareosDrText.js`): 시험 1대가 성공한 법인(`drTrialOk`)만 복구 순서 — 단계 카드 · 표의 단계 칸 · 찾은 것 옮기기 → 계획 확인(보낸 단계를 얼려 둔다 · 계획이 바뀌면 버린다) → 법인 이름 + OTP.
  진행 카드는 포탈 파일만 읽는 `GET dr/runs` 를 **진행 중(running)일 때만** 15초마다(멈춤 · 끝은 버튼). 진행 중 회차에 든 VM 은 고르기에서 막는다. 화면 상한(10단계 · 1,000대 · 동시 50)은 서버와 같다(`bareosDr2` 가 대조).
  전역 `.input { min-width: 220px }` 가 좁은 칸(OTP 160px)을 넘쳐 옆 버튼을 덮었다 — 좁은 칸의 입력에는 `minWidth: 0, width: '100%'`(Chromium 판독으로 발견).
- 시험 `bareosDr2`(라우트 · 실행기 · 재시작 · 변이 10/10 + 반증 반영 변이 10건 중 9건 잡음 — F2 첫머리 확인은 위 사유) · 웹 `bareosDrText`. 실환경 미확인(추정): 실제 Director 에서 단계가 길게 돌 때 `restoreFinishing` 상한(24시간) 안에 끝맺음이 끝나는지.
- **반증 1인 결과(2026-11-04 · 재현 스크립트로 확인 · 추정 구분)와 반영**:
  F1(High · 재현) '계속' 이 그 단계 전체를 확인 처리(`ackFailed`) → 점검 ✕ 로 멈췄다 계속한 뒤 생긴 실패가 자동 승인돼 다음 단계가 나갔다. 반영: 계속은 **그 순간 보인 실패 · 결과 모름 VM 만**(`acked` id 목록).
  F2(재현) 틱이 회차를 차례로 기다리는 동안 멈춘 회차를 보냈다 · F7(기제 재현) 느린 법인 하나가 다른 법인을 막았다 → 회차마다 따로 걷는다(회차별 재진입 가드) + 걸음 첫머리 상태 확인
  (첫머리 확인은 이제 도달 경로가 없는 방어 — 변이로 잡히지 않는다). F3(재현) 보내는 동안 멈추면 보내기 오류 · 실행기 오류 경로가 stopped 를 paused 로 덮어 다시 계속할 수 있었다 → running 일 때만 paused.
  F4(재현) 재시작 뒤 'sending' → 결과 모름이 원장에 붙잡기를 남기지 않아 같은 VM 을 묶음 복원 · 새 회차로 다시 보낼 수 있었다 → 원장에 그 묶음 기록이 있으면 그것으로 잇고(보냄), 없으면 결과 모름 기록.
  F5(재현) 보관 20개가 멈춤 회차를 밀어냈다 → 진행 중 · 멈춤은 세지 않고 남긴다(`trimRuns`). F6(측정) 1,000대 계획 확인이 묶음마다 원장 깊은 복사 2번 → 요청 경로 4.0초 → 사본 · 이름 예약을 한 번만(0.87초 — 남은 것은 VM 마다 배치 판정 · 드문 수동 작업이라 남김).
  F8(재현) 원장을 못 읽으면 보낸 항목이 '사라짐' 실패로 굳었다 → 걸음 첫머리에서 멈춤. F9(재현) 원장 행이 다시 묶기 · 보관 상한으로 사라진 보냄은 영원히 '복원 중' → `runsEpoch` 가 보낸 뒤면 · 48시간이면 결과 모름.
  F10(코드 확인) 엣지 노드는 실행기 타이머가 없는데 시작 · 계속 라우트가 첫 걸음만 띄웠다 → 엣지에서는 409. F11(재현) 회차의 대기 VM 을 묶음 · 단건 복원이 따로 보낼 수 있었다 → `drRunHeldIds` 로 막는다.
  남김: F12(측정) 20회차 × 1,000대 상태 파일 5.3MB · 저장 1회 약 59ms. F13 상태 파일 손상 뒤 재시작하면 빈 상태로 시작(보존본은 남는다 · 보내는 쪽이 아니라 멈추는 쪽 — 이미 보낸 VM 은 원장의 이름 예약 · 최근 보냄이 막는다).
  설계 한계(추정): 시험 1대는 재설치 전 옛 vCenter 에서 한 재해 복구로도 통과한다 — 7일 안 성공이면 된다.

## v2.885 Bareos 실패 메일 '원인' 칸 · 일일 요약 원인(2026-11-04 · 사용자 '백업 개선하면 좋은점 찾아줘' → '3, 1, 2 순서로' 의 ③ · 검증 표준)

- 배경: v2.877 사용자 로그(JobId 32)의 진짜 원인은 첫 Fatal 줄 하나(FD → vCenter:443 접속 실패)였는데 실패 메일 칸은 시각 · Director · vCenter · VM · 종류 · 결과 · jobid · 잡 · FD 뿐이라
  메일만 보고는 원인을 몰랐다(`notify.js renderBareosMail`).
- 규칙(`notify.js attachCauses` · `causeText` · `cachedCause` · 시험 `bareosMailCause2885`): 보내기 직전 실패 · 경고 **백업** 행의 첫 오류 줄을 v2.872 묶음 로그(`ops.logs` — Director 마다 한 번 ·
  이 잡의 실행인지 확인)로 읽는다 · `trigger: 'timer'`(인증 정지된 Director 에 닿지 않는다 · 자동 재시도 금지 규칙) · 시한 `LOGS_DEADLINE_MS` · Director 마다 `LOGS_MAX` · 한 통 `CAUSE_MAX`(30) ·
  못 읽어도 보낸다(원인 칸 '못 읽음 — 사유') · 회신 ok:false 는 못 읽음(‘오류 줄 없음’ 과 다르다) · 복원 행은 읽지 않는다(잡 이름이 달라 묶음 로그가 거부) ·
  읽은 원인은 상태 파일 `causes`('Director:jobid' · 400개 · 줄 400자)에 남겨 다시 보내기와 일일 요약(`digestData` 의 `causeOf`)이 Director 에 다시 묻지 않는다.
- 해석 문구는 웹 `bareosText.js ISSUE_HINTS`(이제 export)와 서버 사본 `bareos/issueHints.js` 두 벌이다 — 서버 배포본에 web/src 가 없어 실행 때 불러올 수 없다.
  시험 ①이 정규식 원문 · 플래그 · 문구를 글자까지 대조한다(한쪽만 고치면 깨진다).
- **반증 1인 확정분(재현 → 고침)**: M1(중간) 키가 'Director:jobid' 뿐이라 재설치(jobid 1 부터)로 같은 번호를 받은 다른 VM 에 옛 원인이 붙었다 → 키에 원장 세대(runsEpoch) ·
  값에 잡 이름 · 쓸 때 잡 이름 일치 + 7일 기한(`CAUSE_TTL_MS`) · M2 메일이 못 나가는 동안(수신자 없음 · SMTP 정지) 못 읽은 행을 매 분 다시 물었다 → 못 읽음 30분 기억(메모리 `_misses`) ·
  M3 읽기 시한이 화면 묶음 로그와 같은 7분(엣지 인출 + 회신)이라 느린 법인 하나가 전 법인 메일을 늦췄다 → 메일 전용 `CAUSE_DEADLINE_MS` 2분 ·
  L1 엣지 회신 줄의 LF · U+202E 가 글 본문에 가짜 행을 만들었다 → 제어 · 양방향 문자 공백 · L2 메일에 싣지 않는 행(50행 밖)에 읽기 예산을 썼다 → 실을 행만 ·
  L3 '첫 오류 줄' 이 실제로는 뒤 2,000줄의 첫 오류였다(v2.872 부터 — 긴 로그면 연쇄 줄) → `jobLog` 의 `firstErrorOf` 로 **자르기 전** 전체에서(묶음 로그 화면도 함께 고쳐짐 · 옛 엣지는 업그레이드 전까지 예전 방식) ·
  L6 설정 파일 손상이면 '설정을 읽지 못했습니다' 로 적고 묻지 않는다.
  남긴 것: L4 폴러와 메일 읽기가 같은 순간 같은 Director 에 붙으면 인증 정지가 기록되기 전에 틀린 비밀번호로 2회 로그인할 수 있다(Bareos 콘솔에 잠금 정책 없음 — 추정) ·
  L5 작업 로그는 화면에서 관리자만 보지만 첫 오류 줄(vCenter 주소 · FD 호스트 · 경로가 있을 수 있음)이 'Bareos 백업 실패' 메일 수신자 전원에게 간다(사용자 요청 기능 — 수신자 범위는 메일 설정에서).
- 변이 22/22(처음 10/12 — '회신 ok 확인' · '요약 호출부' 생존 → 단언 추가 · 반증 반영 뒤 '세대 키' · 'L2' · 'L3(ops)' · 'L6' 생존 → 세대만 다른 단언 + 배선 소스 단언).
- server/src/bareos/CLAUDE.md 크기 상한(15000B) 때문에 옮긴 문구: 실환경 미확인 목록의 '25.x `.jobs` 의 enabled 칸(master 소스 기준 — 없으면 다시 끄기를 하지 않는다)'.

## v2.892 Bareos 사전 점검 — FD → vCenter:443 매일 점검 · SD 디스크 여유 감시(2026-11-05 · 시안 docs/design/bareos-precheck · 사용자 컨펌 '구현해' · 검증 표준)

- 배경: v2.877 사용자 로그(JobId 32)의 실패 원인은 FD 가 vCenter:443 에 못 붙은 것이었는데, 백업이 실패한 **뒤에야** 알았다. SD 디스크가 차는 것도 실패 메일로만 알았다.
  사용자 결정(시안 README §8): 매일 20:00 · 기본 켬 · 디스크 경고 15%/14일 · 위험 5%/3일 · 메일은 나빠질 때 1통 + 회복 1통 + 일일 요약 절 · 현황 KPI '확인 필요' 칸은 그대로(띠 + 표 열만).
- 규칙(`bareos/health.js` · `healthProbe.js` · `ops.health` · 시험 `bareosHealth2892` 서버 12 · 웹 13):
  ① **판정은 `judgeCorp` 하나**(웹 `bareosHealthText.js` 는 글자만 고른다). 항목 dir · vc · thumb · disk, 법인 판정은 bad·warn 중 가장 나쁜 것 · 없으면 **vc 나 disk 가 ok 일 때만 정상**, 아니면 모름
  (중앙 직접 법인이 지문만 같다고 '정상' 이 되던 것을 시험 중에 고쳤다). 모름·참고(info)는 수에 넣지 않는다.
  ② **vCenter 접속은 엣지 시점만 판정**한다 — 포탈 완전 설치(v2.844)는 FD · SD 가 엣지 노드에 같이 있어서 엣지에서 잰 값이 FD 시점이다. 중앙 직접 Director 는 중앙에서 잰 값을 '참고' 로만 보인다(FD 시점이 아니다).
  접속은 `tls.connect(vcserver, 443)` 핸드셰이크까지만(아무것도 보내지 않는다 · 인증서 검증 없이 SHA1 지문만) · SSRF 는 IP 리터럴 `ipBlockReason` + 이름 `lookup: ssrfLookup`(해석한 주소로 접속) · RFC1918 허용.
  ③ **디스크는 엣지 + Director 주소가 그 서버일 때만**(`isThisHost` — 루프백 · 인터페이스 주소 · 호스트 이름) `statfs`. 다른 서버의 경로를 이 서버에서 재면 엉뚱한 디스크다. 경로는 원장 잡의 `plan.volumeDir`(`volumeDirIssue` 통과)
  아니면 기본 `/var/lib/bareos/storage` · 형식 `^\/[A-Za-z0-9._/-]{1,200}$` + `..` 거부 · 최대 8개. 며칠 남았나는 최근 7일 일별 표본 3개 이상의 선형 기울기(> 0 일 때만 — 아니면 null, '모름').
  ④ **`trigger: 'timer'`** — 인증 정지된 Director 에 닿지 않는다(자동 재시도 금지 규칙). 화면의 '지금 점검' 만 manual. 동시 6 Director(`poolSettled`) · Director 마다 진행 중 1개 · 시한 `HEALTH_DEADLINE_MS`(엣지 인출 + 회신 90초 + 여유).
  ⑤ **지문 기준은 첫 관측**이고 바뀌면 경고 · 기준은 `POST /health/:vcenterId/thumb-accept`(조회 밖 404 → 쓰기 밖 403 · 감사)로만 바꾼다 — 점검이 스스로 기준을 옮기지 않는다.
  ⑥ 메일(`bareos-precheck` 종류)은 **전이에만**: 법인마다 `notified` 커서 · 나빠짐(worse) 1통 · 회복(recover) 1통 · 나아짐(불가 → 경고)은 메일 없이 커서만 · **모름은 커서를 옮기지 않는다** · 첫 점검은 커서 null 을 정상으로 본다.
  보내기 실패는 10분 뒤 다시(`nextTry`) · 메일 종류가 꺼졌거나 보낼 행이 없으면 커서만 옮긴다. 일일 요약 메일(`digest.js`)은 상태 파일만 읽어 절을 붙인다(Director 에 다시 묻지 않는다 · 정상 법인은 뺀다).
  ⑦ 상태 파일 `bareos-health-state.json`: 원자적 쓰기 · 법인 키 300 · 이력 7 · 디스크 표본 Director+경로마다 하루 1개 30일. 비밀(콘솔 비밀번호 · vCenter 계정)은 싣지 않는다 — 오류는 코드 문자열만(원문 메시지 없음).
  ⑧ 엣지 회신은 `edgeResult.js VALUE.health` 로 정제(from 두 값 · vcs·disks 8개 · host 253 · path 200 · 코드 `[A-Za-z_]{1,24}` · 지문은 SHA1 콜론 모양만 · 바이트는 음수 아닌 수 · diskSkipped 세 값).
  ⑨ 라우트: GET `/tools/bareos-backup/health`(관리자 · 조회 범위로 법인을 거른다 · 설정 · 마지막 실행 · 메일 상태는 전체 범위만) · POST `/health/run`(vcenterId 없으면 전 법인 — 전체 범위만 · 있으면 `bareosAccess` 쓰기) ·
  GET·PUT `/health/settings`(fullScopeOnly · 쓰기는 fullWriteOnly · 감사). 데모 계정은 실행 403 · 데모 모드는 `demoHealth` 합성(사람이 등록한 Director 에 닿지 않는다). 엣지에서는 스케줄도 실행 라우트도 돌지 않는다(409).
- 변이: 처음 세트 26/27 + 반증 반영분 23/23. 처음 세트의 생존 1건 '모름은 커서를 옮기지 않음' 은 등가 변이(그 줄을 지워도 `RANK.unknown` 이 undefined 라 뒤의 크기 비교가 모두 거짓 — 같은 null)로 판단했다. 처음 생존한 '인증 정지 문구' · '전 법인 점검 범위 사유' 는 단언을 더해 잡았다.
- **반증 1인 확정분**(12건 — 1~8 재현 · 9~12 코드 경로 · 전부 고침):
  R1(보통~높음 · 조건부) 엣지에서 statfs 가 돌아오지 않으면(hard NFS 멈춤 — 커널 동작은 재현 못 함, 추정) 시한 신호가 듣지 않아 작업이 끝나지 않고 엣지 Bareos 작업 자리(3)를 하나씩 영구히 잡았다
  → 경로마다 5초(`DISK_TIMEOUT_MS`)와 신호로 경주 · 돌아오지 않은 경로는 다시 부르지 않고 멈춘 것이 2개(`DISK_PENDING_MAX`)면 더 부르지 않는다(libuv 스레드를 다 잡지 않게) ·
  R2(보통) 엣지 창이 30초(90 − 60)인데 vCenter 를 차례로 10초씩 재서 매핑 3개 이상이면 확인도 안 한 vCenter 가 ETIMEDOUT → '불가' + 메일 → 동시에 재고(`checkVcs`) 신호로 끊긴 것은 'aborted'(모름) ·
  R3 한 법인 '지금 점검' 이 Director 단위 계획이라 같은 Director 의 다른(쓰기 범위 밖) 법인 vcserver 에 접속하고 그 상태 · 메일을 바꿨다 → `planForCorp`(그 법인 사이트만) ·
  R4 매핑을 지운 법인이 상태에 남아 띠 · 요약 · 메일에 계속 나왔고, 회차 도중 재시작하면 못 돈 법인이 어제 판정을 그대로 보였다 → 전 법인 회차 끝에 매핑 밖 법인 · Director 를 지우고,
  보기 · 요약 · 메일은 지금 매핑된 법인만 · 회차 시작 시각(`roundAt`)보다 앞선 기록은 모름(`stale` · `staleVerdict` — 화면이 '지난 회차에서 점검하지 못함' 을 밝힌다) ·
  R5 중앙에서 본 지문 변화가 경고로 판정에 들어갔고 중앙 관측이 기준이 됐다 → 중앙 지문은 참고(info) · 기준 · 마지막 관측은 엣지 관측만 ·
  R6 `isThisHost` 가 첫 라벨만 견줘 bareos.pl.corp 와 bareos.kr.corp 를 같은 서버로 봤다(엉뚱한 디스크) → 한쪽이 점 없는 이름일 때만 짧은 이름 비교 ·
  R7 카드 추이선이 처음 기록된 옛 볼륨 경로를 그렸다 → 응답 · 화면 모두 지금 디스크 항목의 경로만 · Director 안 경로 키는 30일 넘게 표본이 없으면 지우고 16개 상한 ·
  R8 '지금 점검' 브라우저 시한(기본 180초)이 서버 대기(최대 210초)보다 짧았다 → 서버 시한 + 15초 · 시한 초과는 '서버에서는 끝났을 수 있습니다' ·
  R9 mock 모드에 사람이 등록한 Director 가 있으면 데모 계정이 GET 으로 실제 결과(vcserver · 경로 · 지문)와 저장한 계정명을 읽었다 → 데모 계정은 항상 합성값 · savedBy 는 관리자 판본(`isAdminDetailUser`)만 ·
  R10 데모 모드에서 실행 라우트가 범위 판정보다 먼저 답해 범위 밖 vcenterId 에 그 vCenter 이름이 든 합성값을 줬다 → 범위(404 → 403) 먼저 ·
  R11 회차가 도는 동안 메일 틱이 먼저 기록된 법인만 보내 여러 통으로 나뉘었고, 수동 전 법인 점검이 정한 시각을 걸치면 끝난 뒤 timer 회차가 한 번 더 돌았다 → 회차 중에는 메일을 미루고, 시각을 지나 끝난 수동 회차는 오늘 몫으로 친다 ·
  R12 포탈 정책상 접속하지 않는 주소(SSRF 가드 — IPv6 ULA 등)를 엣지 시점 '불가' 로 봤다 → 'blocked' · 'invalid' · 'aborted' 는 모름.
  Chromium(1440 · 400 · 데모) 결함 1건(메인 재판독 확정 → 고침): 1440 현황 표에서 '사전 점검' 칸 상세가 전역 `tbody td { white-space: nowrap }` 때문에 줄바꿈되지 않아 옆 'SD 디스크 여유' · '확인 필요' 칸 글자를 덮었고,
  열 9개(minWidth 1260)가 카드 폭(1156)을 넘어 '용량' · '마지막 백업' 이 가로 스크롤 밖으로 밀렸다(v2.780 과 같은 종류) → 칸 200px · 두 줄 자름(전문은 title · 법인 카드) · 디스크 칸 두 줄 · '마지막 결과' 170 · minWidth 1120
  (실측: 1440 표 가로 스크롤 0 · 칸 넘침 0). 법인 카드의 '조치' 칸도 같은 이유로 잘려 `whiteSpace: 'normal'`(400 은 다른 표처럼 표 안 가로 스크롤 · 페이지 넘침 0).
  확인했고 결함이 없던 것: SSRF 우회 표기(10 · 16 · 8진 · 축약 · IPv4 매핑 · 링크로컬 · hosts 루프백) 전부 차단 · timer 는 인증 정지 Director 에 닿지 않음 · 비밀 없음 · 엣지 회신 정제 · 라우트 범위 · 상태 상한 · 웹 훅 순서.
- 남긴 것(정직 기록): ① FD 가 엣지 노드에 없는 법인(수동 설치 Bareos)은 엣지 시점이 FD 시점이 아니다 — 같은 망이라고 **추정**하고 판정한다(화면 '엣지 노드에서').
  ② 지문 변경이 실제로 플러그인 오류('certificate verify failed' 류)로 이어지는지는 실환경 미확인(추정 — FD INI 의 `vcthumbprint` 를 쓰는 경우에만 해당).
  ③ 며칠 남았나는 직선 외삽이다(백업 주기 · 보관 정리로 톱니 모양이면 크게 어긋날 수 있다 — 화면은 '약 N일' 로만 적고 '추정' 이라는 말은 없다). ④ v2.845 관리 스캔이 읽은 Storage 경로는 쓰지 않는다(원장 잡 `volumeDir` · 기본 경로만).
  ⑤ Veeam B&R 은 범위 밖. ⑦ 멈춘 statfs 는 libuv 스레드를 계속 잡는다(경로마다 하나 · 최대 2개 — 마운트가 풀리면 돌아온다). ⑧ 상태 파일이 손상되면(보존 뒤 빈 상태) 지문 기준이 사라지고 다음 엣지 관측이 새 기준이 된다(첫 관측 기준의 한계와 같다).
  ⑨ 수동 '지금 점검' 은 인증 정지된 Director 에도 한 번 접속한다(기존 '지금 조회' 와 같은 규칙 — 자동 재시도는 없다). ⑥ '정상' 은 백업 성공을 보장하지 않는다 — vCenter 계정 · 권한 · 스냅샷 · 플러그인 오류는 보지 않는다(화면 문구 `HEALTH_LIMIT_TEXT`).
- server/src/bareos/CLAUDE.md 크기 상한(15000B) 때문에 줄인 줄의 원문(v2.830): 
  - **v2.830 백업 그룹**(`groups`·`groupSchedule`·`groupRunner`·`jobLocks` · `bareosGroups2830`): 스케줄은 포탈이 실행(그룹 잡은 Director 스케줄 없이 등록) · 회차는 **보내기 전에** 한 틱 한 번의 쓰기로 기록 · VM 은 그룹 하나 · 같은 Director 는 차례로 · 대상 잠금 공용. v2.831 보관 개수(`groupRetention` — 카탈로그 삭제)는 실행이 끝난 뒤 기준 Full 앞만·순서 어긋나면 안 지움 · 넓히는 저장은 본인 OTP(v2.831.1). 전문은 audits.md 'Bareos v2.830'·'v2.831' 절.

## Bareos 재해 복구 1·2차 버그 점검 — 5축 + 반증 1인 확정분(2026-11-05 · 사용자 '이전에 했던 작업에 버그 찾아서 개선해줘' · 범위 '재해 복구 1·2차' · '② 표준')

- 방식: 점검 5축(B1 실행기 상태 · B2 라우트 권한 · B3 동시성 · 영속성 · B4 1차 판정 · B5 화면) → 반증 1인이 HEAD 를 따로 풀어 재현 스크립트를 다시 돌려 판정(38건 · 중복 제외 약 32건 — 확정 · 부분 · 중복).
  기록 원문: 세션 scratchpad bug3/B1~B5.md · VERIFY.md(저장소 밖). 변이 28/28(고친 판정마다 하나).
- **B4-01(재현 — 정정 대상)**: 이름 예약 해제 기준이 0 이었다(위 1차 R4 정정). 이제 `restore.js inventoryAtOf(snapshot)` — vCenter 마다 '새로 읽은 인벤토리' 시각
  ('connected' · 낡지 않음 · 점검중 아님 · 골격 아님 · 사이트는 receivedAt). '끝을 본 시각' 은 **포탈 시계**(checkedAt · at — endedAt 은 Director 현지 시각 오독이라 늦추는 쪽으로만 max).
  반증 노트 ①: 중앙 수집의 시각은 병합 시각(30초마다 캐시로 다시 만든다)이라 실제 수집보다 늦다 → **여유 30분**(`RESTORE_NAME_RELEASE_MARGIN_MS`)이 지나야 푼다.
- **B4-02(재현)**: 시험 1대 '성공' 이 끝맺음을 보지 않았다(NIC 끊기 실패 · 끝맺음 중 · 켜 보기 실패도 통과). 판정은 `drPlan.drRestorePassed` 하나 — 웹 `drTrialOk` · 실행기 `sentItemState` 와
  같은 입력으로 대조(bareosDr2 ⑪). 권한 칸은 늘 '?' 라 끊기 권한이 처음 확인되는 곳이 시험 1대다.
- **실행기**: 시작 · 계속 저장 실패는 메모리를 되돌리고 503(경로 미노출 — B1-01 · B3-03). **멈춤은 되돌리지 않는다**(보내지 않는 쪽 — 반증 의견) — 메모리는 멈춘 채 틱마다 다시 저장하고 응답이 경고한다.
  멈춘 회차에 남은 'sending' 도 붙잡고(drRunHeldIds) 원장 결과 모름 기록(B1-03 · B3-02 — 걷고 있는 회차는 건드리지 않는다). 보내기 전 세션 끊김(ops.restores 는 보낸 뒤 끊긴 것만 unknown)은
  대기 + 멈춤(B1-02 ①), 보내기 전 판정 막힘은 그 VM 실패 + **바로 멈춤**(B1-02 ② — '대기로 남김' 은 계속할 때마다 다시 막혀 OTP 를 태운다 · 반증 의견). 첫 수집 전 골격 · 수집 대기는
  멈추지 않고 사유를 보이며 30분 넘으면 멈춤(B1-04 — 재시작 · 자동 업그레이드마다 멈췄다). Director 설정 미완 · 인증 정지면 보내지 않고 멈춤(B2-03 · B2-04 — 자동 재시도 금지).
  끝맺음 시한(24시간)이 지나도록 결과가 없으면 'ok' 가 아니라 결과 모름(B1-06 · B3-05). VM 마다 감사(시작 jobid · 결과 모름 · 실패 · 보내지 못함 — B1-05 · B2-02).
  회차는 vCenter 대상만 깊은 복사 + 회차마다 양보(B3-01 — 반증 재측정: 회차 1개 약 0.1초/틱 · 14초는 원장 28,000 × 28회차 가정). 상태 파일 모양 검증 = 손상과 같이 보존 + 멈춤(B3-06 — 회차를 골라내지 않는다).
- **라우트**: 계획 확인 · 시작 모두 상태 파일 · 원장 못 읽음 503(B5-06 · B2-05) · Director 미완 409 를 OTP 앞에서(시작 · **계속** 둘 다 — B2-03) · dr/check 사이트 매핑은 bad 가 아니면 범위 · 데모 계정에
  값을 가린다(warn 은 사실만 — B2-01 · B4-04) · GET dr/runs 에 writable(버튼 잠금 — 집행은 403).
- **1차 판정**: 'standalone' 은 클러스터가 아니다(목록 제외 · 서버 거부 — clustercfg/analyze.js 와 같은 규칙 · B4-03) · 호스트는 있는데 데이터센터를 못 읽으면 '—'(unknown) · 접근 불가 DS 는 서버도 거부 ·
  같은 이름 DS 가 여럿이면 여유 모름(B4-05 ③) · 점검중 vCenter 는 ✕(B4-06 — 옛 인벤토리로 짝짓기 · 끝맺음이 onDemandVcBlock 으로 막힌다).
- **동시 이름**: 보내는 중인 새 이름은 `jobLocks.tryHoldNames`(원장 기록 뒤 놓는다) · 진행 중 회차가 쓸 이름(`drRunHeldNames`)도 사람 경로 예약에 든다(B3-04). 재해 복구 회차가 있는 법인은 정기 검증에서 뺀다(B1-07).
- **화면**: 409 를 requireChanged 로 오류로(B5-01 — 성공처럼 지워졌다) · 진행 카드 key(B5-02) · 틀린 OTP 는 문구(B5-03 — ErrorBox 는 403 을 권한 화면으로) · 시험 VM 이름 · 짝지은 위치(B5-04) ·
  사람이 바꾼 고르기는 다시 읽어도 유지 · '보이는 것 모두' 해제는 막힌 행도 뺀다(B5-05 — '첫 고르기를 막힌 행 빼고' 는 기준 시각 기본값이 비어 있어 회귀) · 회차 목록 못 읽음이면 시작 잠금(B5-06) ·
  점검 전에도 원장의 Director 로 대기 시간(B5-07) · ✕ 면 시작 잠금(B5-08) · 폴링 오류 표시(B5-09) · 시작 결과 모름 문구(B5-10) · 법인 초기값(B5-11) · 멈춘 회차 '■' · '보내지 않음' · 점검 표지 한글 aria(B5-12).
- 남김: B4-05 ① DR 필요 용량은 옛 vmId 가 새 인벤토리에 없어 '모름'(정직한 모름 — 백업 바이트 하한 추정은 '추정' 표지를 붙여 별건) · ② moref 재사용(추정 · 미확인) ·
  B3-01 의 극단 규모(원장 28,000 × 동시 28회차)는 측정 가정 밖 · 단건 복원 라우트는 이름 예약(reservedRestoreNames)을 원래 보지 않는다(재해 복구 밖 — 별건 → ✅ **v2.906 에 해결**: 같은 예약 + 보내는 중 이름 잡기, OTP 앞 409 — `bareosRestoreUnknown2874` ④) · 실환경(실제 Director · 엣지 · 디스크 고장) 미확인.

## v2.901 버그 수정 · 개선 · 포탈 전체 점검(5축 + 반증 1인 — 2026-11-05 · 사용자 '버그 수정이나 개선을 위한 작업 진행' · 범위 '버그 2건 · VMXNET3 권장 · 수집 확장 3종 · 포탈 전체 버그 점검' · 검증 '표준')

- 방식: 점검 5축(보안 · 백업 · 엣지 · 웹 · 성능) → 반증 1인이 HEAD 를 따로 풀어 재현(31건 확정 · 재현 7건 · 코드 판정 15건). 기록 원문은 세션 scratchpad sweep1~5 · verify2899.md(저장소 밖).
- **내 코드의 결함(정정)**: E1 작업 참조 정규식이 속성 순서에 묶였다(v2.898 taskRefsOf) · E2 캐시 글자가 응답 원문을 붙잡았다(flatStr) · E3 엣지 push 에 키가 없으면 직전 값을 지웠다 ·
  E7 엣지 값의 낡음 · 만료가 없었다(30분 낡음 · 24시간 만료) · W3 워킹셋을 못 읽으면 '0 GB'(v2.895) · ⓓ-1 이 `clusterCfg2701` 기대값을 깨뜨렸다(그 파일을 돌리지 않아 놓쳤다 — teaming 칸 반영).
- **B1(사용자 결정)**: Bareos 그룹 예약은 '현지 서버' · '중앙 포탈' 두 시계를 함께 보이고 그룹마다 고른다(`groupSchedule.clockOf` · 옛 그룹 = server). 시계를 바꾸면 회차 열쇠를 비우고 `anchorAt` 으로만 막는다.
- **B2**: 복원 검증이 네트워크를 끊은 **뒤** 실패하면 nic 'ok'(`verifyRestoredVm` → `nicOff` → execOp · 엣지 ack · 중앙 정제 · finishOp · restoreFinish) — nicOff 를 모르는 옛 엣지 회신은 예전 판정.
- **B3**: 정책 수집 전체 시한 `runDeadlineMs(n)`(바닥 15분) · 틱 성공은 모든 대상이 끝났을 때만(`runOk`) · 시한 뒤 늦은 결과도 파일에 · 시한 뒤에는 새 Director 를 시작하지 않는다.
- **보안 · 범위**: S1 서비스 인벤토리 전 법인 공용 쓰기 = 조회 무제한 ∧ 쓰기 무제한 관리자 · S2 백업 서머리 알림 저장도 쓰기 범위 · S3 savedBy 는 관리자 판본만(사용자 결정) · S4 볼륨 즉시 조회 기억 열쇠에 데모 여부.
- **엣지 · 수신**: E4 엣지의 OME 장치(등록부 밖)의 빈 scanRangeId 는 '보고되지 않음'(중앙 fleet `edgeSource`) · E5 서비스 태그 폴백은 같은 DataCenter 엔트리만 · E6 PCI 주소 파싱 선형(indexOf · 64KB) ·
  E8 instanceUuid 모양 · 64자(예전 주석 '문자열 상한이 자른다' 는 사실이 아니었다 — 정정).
- **성능 · 정리**: P1 사용자 문서 파일(이슈 · 게시판 · 위키)은 저장소 상한까지 백업(사용자 결정) · P2 번들 sha256 1회(`util/bundleSha.js`) · 주기 경로 비동기 읽기 · P4 첨부 tar 목록 Set ·
  P5 주간 메일 재진입 가드 + 시한 · P6 첨부 업로드 임시 파일 정리. **P3 은 관찰만**(반증 '실익 낮음' — 고치지 않았다).
- **화면**: W1 백업 서머리 버튼은 관리자 + 도구 권한(`adminToolAllowed`) · W2 스프린트를 바꾸면 이전 보드를 보이지 않는다 · W4 위키 충돌 저장은 비교가 있을 때만 · W5 GPU 옛 주소 replace · W6 오류 뒤 재시도 deps.
- 회귀: `server/test/{fix2901,sweep2901,perf2901,bareosVerifyNic2901,bareosPolicyDeadline2901,vcinfo2898,svcInventoryReview5b,clusterCfg2701}.test.js` · 웹 `vcd/*.test.js` · `bareosGroupText.test.js`.
- 남김: 실 vCenter · 실 Director · 실 엣지로 확인하지 않았다(추정 — 리소스 풀 shares 모양 · NIC 팀 중첩 policy 는 공식 바인딩 기준) · P3 관찰.

## v2.906 별건 정리 · vDS 팀 구성 · 남은 화면 실검증(2026-11-05 · 사용자 '버그 수정이나 개선을 위한 작업 진행' · 범위 '남은 별건 정리 · vDS 팀 구성 수집 · 남은 화면 실검증' · 검증 '표준')

- **문서 정정**: '별건' 으로 남아 있던 A3-06(중앙 GPU 수신 — v2.871 해결) · bareosClass 취소 분리(v2.870 해결) 줄에 해결 표지를 달았다(규칙: 고친 뒤 그 줄을 정정).
- **Bareos 단건 새 VM 복원 이름 예약**: 묶음 · 복구 순서와 같은 `reservedRestoreNames` + 복구 순서 이름 → 409 `name-reserved`, 보내는 중 이름(`tryHoldNames`) → 409 `name-held` — 둘 다 OTP · Director 전.
  묶음 경로와 같이 성공한 새 VM 이름도 24시간 예약이다(그 VM 을 지우고 같은 이름으로 다시 복원하려면 다른 이름 — 묶음과 같은 동작).
- **회차 중단 없이 행마다 취소**: `cancelPlan` 의 `sentFire` · `stuckFire`(이번 회차 실행만) → 웹 `groupStopState`. 옛 서버(필드 없음)는 예전 판정.
- **데모**: 로컬 데이터스토어에는 그 호스트 VM 디스크만(마운트 카드 '공유 호스트 24대' 해소).
- **vDS 팀 구성 수집(dvpg)**: 규칙은 `docs/rules/vcenter.md` v2.906 · `web.md` v2.906.


## v2.932 프로그램 개선 — 최근 변경 점검(v2.907~v2.925 · 5축 + 반증 1인) · 문서 후보 · 코드 위생(2026-11-07 · 사용자 '프로그램 개선해줘' · 범위 '최근 변경 점검 · 문서에 남은 후보 정리 · 코드 위생 정리' · 검증 '표준' · 수정 범위 '전부(36건)')

- **점검**: 2f11010..3e15a6e9(126 커밋) 5축 — ① 베어메탈 성능 · SAN · CVP ② 이슈 · 위키 ③ ⌘K 검색 · 기능 사용 · 로그인 기록 ④ 설정 메뉴 · svcmon 설정 연동 · 알림 ⑤ 성능 · DB · 엣지 계약. 38건(중복 2쌍 → 36) · 반증 REJECTED 0 · 심각도 하향 8.
- **수정 묶음**(파일이 겹치지 않게 5개 — 메인 1 + 하위 에이전트 4, 에이전트는 커밋하지 않고 메인이 검토 뒤 묶음별 커밋):
  - 축 1·5(메인): A1-01 bm-ports 캐시 열쇠에 사용자별 CVP 도구 판정 · E1-08 엣지 보관분 세대 열쇠 + 대행 실패 no-store(`memoJson __noStore`) · A1-02 net-uplinks 비관리자 가림 ·
    A1-03 범위 + 법인 미지정은 CVP 0 · A1-07 MAC 단서는 구분자를 뺀 한 표기(`portsByDesc({macs})` · `termsTruncated`) · A1-04 못 읽은 후보가 있으면 SAN 분배 안 함 · A1-05 담당 행만 ·
    A1-06 엣지 최신값 행 칸 상한(65칸 중 dev_over 소실) · E1-06 L2 고아 정리는 l2_meta 로(전체 훑기 6시간 간격). 시험 `sweep2932Bm`.
  - 축 2: 댓글 응답 화이트리스트(prev 비노출) · 링크 풀기는 요청자가 볼 수 있는 문서만 · 제목 바꿀 때 링크 갱신은 같은 스페이스 · 공용만 · 깜빡이는 알람 댓글 시간 창 묶음 + 자동/사람 상한 분리 ·
    알림함 사람 수 상한 축출 · 범위 계정 공용 줄 · 멘션 응답은 수만 · 템플릿 작성자 가림 · 알림 이중 집계. 시험 `sweep2932Issues`.
  - 축 3: 기능 사용 보관 정리를 모듈 로드 unref 타이머로 · fu_user 정리 · 로그인 기록 첫 기동 이중 집계 · 범위 거부 `fullScopeOnlyWith` · ⌘K · 제외 계정 IME 가드 · 직전 검색 계정별. 시험 `sweep2932Usage` · `palette2932`.
  - 축 4 + E1-05: 등록부 손상 → 보류(파일 판정 표) · 데모 READ_DENY settings-sync · 메타 없는 엣지 보고 알림 보류 · 같은 이름 엣지 종류 라벨 · 알린 상태 정리 · 요약 통계 · 아이실론 링크 ·
    화면 상수 → API 값 · 전체 범위 관리자 웹 판정 한 곳 · 개요 집계 양보(1,158ms → 최대 34ms). 시험 `sweep2932Svcmon`. 불변조건은 `server/src/svcmon/CLAUDE.md`.
- **문서 후보**: 구성 변경 이력 흘려보내기(`vcenter.md` · 이 파일 1721줄) 해결 표시. '엣지 위임 vCenter 성능 창 안내' 는 이 작업이 담당 엣지 이름을 싣는 판으로 만들었으나,
  병합 중 다른 세션의 v2.927(관리자에게 엣지 포탈 링크 · `edgeHint`)이 먼저 main 에 들어와 **그쪽을 쓰고 이 작업 판은 뺐다**(같은 안내를 두 벌로 두지 않는다).
  ⚠ 정정: 후보로 셌던 'Bareos 백업 대상 정책 칸' 은 v2.870 에, '서비스 인벤토리 핀 얕은 갱신' 은 6차 8 에 이미 고쳐져 있었다(후보 목록을 만들 때 해결 표지를 확인하지 않은 탓).
- **코드 위생**: 웹 eslint '쓰지 않는 eslint-disable' 27건 정리(경고 83 → 37) — 줄 안 `/* eslint-disable-next-line */` 는 그 줄을 끄지 못한다(다음 줄을 끈다).
  - 축 5 성능(E1-02~04): 롤업 보정 — 묶음 · 버킷 사이 양보 · 틱당 시간 상한(`BMUSAGE_REPAIR_BUDGET_MS` 기본 1초 · 남은 것은 다음 틱) · 반복 실패 파일은 실행 안 1회 + 실행 사이 간격(10 · 20 · 40분, 상한 1시간 · `rollupRepair.backoff`) ·
    적재는 서버 경계 조각(256행) + 조각 사이 setImmediate(조각 안 양보 0 — 한 서버의 반쯤 적재는 보이지 않는다, 시험이 별도 연결로 대조) · 이관 청크 안 양보.
    실측(이 컨테이너): 보정 200대 1,359ms → 최대 24ms · 손상 파일 틱마다 ~490ms → ~10ms · 적재 1,000대×32 ~1.1초 → 최대 45ms(전체 소요는 5~15% 늘었다) · 이관 최대 129ms → 39ms. 시험 `sweep2932BmPerf`.
- **병합(main v2.928 — 다른 세션의 Monitoring 개선)**: D1-03(메타 없는 엣지 행 보류) · E1-05(개요 양보)를 그쪽도 고쳐, **main 구현을 기준**으로 하고 우리 것은 뺐다. 그 위에 보류를 요청 너머로 잇기(다음 push 의 같은 측정 행도 판정) ·
  시한 · 복구 우선 · 알린 상태 정리(GC 는 남은 행의 알림 키 기준) · API 값 문구를 다시 얹었다.
  ⚠ 남긴 것(main v2.928 결함 — 재현): 재배정 직후 한 세대 동안 옛 id · 새 id 행 메타가 함께 남아 `nameCount` 2 → 새 id 가 testId 키로 떨어져 **같은 실패를 한 번 더 알린다**('재배정 재알림 방지' 가 실제 수신 흐름에서 성립하지 않음).
  고치려면 이름 수를 '이번/직전 스냅샷에 보고된 행' 기준으로 세게 N1 과 함께 다시 설계 — 다음 후보.
  ✅ v2.934 해결: 이름 키별 id 를 기억하고(`nameIds`) 판정 때 창(`nameWindowOf` — 이번 스냅샷을 다 받았으면 이번 것만, 아니면 이번 + 직전 완결) 안에 보고된 행 +
  결과가 아직 없는 메타만 센다 · 판정은 청크의 행 · 메타를 다 반영한 뒤. 재현 흐름(같은 push 메타) · needMeta 다음 push · 여러 청크 모두 실패 알림 1건, N1(청크 순서 · 유실 · 예열 · 한 청크 안 순서)은
  거짓 복구 0. 회귀 `svcmonRealloc2934`(수정 전 main 코드로 재배정 시험 3건 실패 확인 · 변이 6종 전부 검출).
  ✅ **v2.954(개선 검토 2번) — 아래 ① ③ 해결**: 넓은 창(이번 스냅샷을 다 받기 전)에서 이름 중복을 확정할 수 없으면(① 형제가 직전 완결에만 · ③ 이번 스냅샷에 메타가 오는 중) `dupPending` 으로 알림 판정을 미루고(`alertKeyOf` → null · 같은 보류 · 시한 `metaAlertHoldMs`) 다 받으면 좁은 창으로 다시 판정한다 — 시한을 넘기면 예전 넓은 창 판정(중복이면 testId 키 · 거짓 복구 없음). 회귀 `svcmonDefer2954`(①③ 수정 전 실패 확인). ② 는 남는다(두 스냅샷 연속 유실 청크는 데이터가 없다).
  ⚠ 남긴 것(v2.934 — 모두 '한 번 더 알림' 쪽이고 거짓 복구는 아니다): ① 여러 청크 엣지에서 새 id 행 · 메타가 **같은 push 의 완결 전 청크**에 오면 직전 완결의 옛 id 를 아직 센다
  (새 id 는 연속 1부터라 실패 기준 1회일 때만 걸린다 · 메타가 needMeta 다음 push 에 오는 보통 흐름은 해당 없음) ② 같은 청크가 두 스냅샷 연속 유실되면 그 청크의 같은 이름 형제를 세지 않는다
  (v2.932 도 다음 GC 가 그 행 · 메타를 지운 뒤 같았다) ③ 첫 메타가 청크로 나뉘어 같은 이름 형제의 메타가 뒤 청크에 오면 앞 점검이 이름 키 → testId 키로 한 번 바뀐다(예전과 같다).
  ⚠ 남긴 것: 중앙 bm-usage 정제(`central/bmUsageEdgePull.js` status shallow)는 `rollupRepair.backoff`(객체 배열)를 싣지 않는다 — 중앙 화면이 그 값을 쓰게 되면 화이트리스트에 넣을 것.
  ~~⚠ 남긴 것: 보정 대기 읽기는 파일당 LIMIT 2,000 — 간격 중인 파일로 가는 대기가 앞에 많이 쌓이면 뒤의 정상 대기가 밀린다.~~ → ✅ **v2.954 해결**(개선 검토 1번 — `monthStore.repairPending` 이 (h, rowid) 키셋으로 다음 쪽을 잇는다 · 파일당 `PEND_PAGES_MAX` 쪽 · 쪽 상한에 닿으면 `pendMore` 로 '가리키지 않는 파일' 간격 정리를 하지 않는다 · 회귀 `bmRepairPage2954` — 수정 전 실패 확인).
- **교훈**: ① memoJson 열쇠는 본문을 가르는 **모든** 입력(사용자별 도구 판정 · 엣지 보관 세대)을 담는다 — '범위 · 역할 · 세대' 만으로 부족 ② 응답을 `{ ...저장 객체 }` 로 펼치지 말 것(저장 전용 칸이 나간다) —
  화이트리스트 함수 하나를 그 객체를 돌려주는 모든 경로에 ③ 이름 · 제목 해석은 요청자가 볼 수 있는 후보 안에서만 ④ 보관 정리를 '신호가 와야 시작하는 타이머' 에 붙이지 말 것(bmusage v2.628 재발 유형)
  ⑤ 손상본을 보존하고 `[]` 를 주는 로더는 '0건' 과 구분되지 않는다 — 파일 판정 표 + 실제 로더 대조 시험 ⑥ 측정 못 한 후보가 하나라도 있으면 비율 분배를 하지 않는다 ⑦ 열 목록이 정해진 행의 칸 상한은 PRAGMA 대조 시험으로.

## v2.954 개선 검토 1~5(2026-11-09 · 사용자 '1,2,3,4,5 해줘' · 검증 '표준 + 위험 수정만 반증' · 4번 '동작 그대로 영역별 파일 이동' · 5번 '5축 × 반증 1인')
- **1~3**: bm-usage 보정 대기 쪽 잇기(`bmRepairPage2954`) · svcmon 이름 중복 판정 보류 ① ③(`svcmonDefer2954` — ② 는 남김) · 법인별 실환경 확인 '아이실론 분리 실행'(`fieldCheckOnefs2954` — 엣지 isidu 상태 `poller.lastRuns` · v2.954 미만 엣지는 '대기') · Bareos 늦은 회신 미반영을 감사 로그에도.
- **4**: `routes/central.js` → `routes/central/*.js` 4파일(`edge.md` v2.954 항목 · `centralSplit2954`). 분할 직후 경로 문자열 동적 import(`onlyDelegated`)가 영역 파일 기준으로 풀려 500 — 기존 수신 테스트가 잡았다(핸들러 해시 대조로는 못 잡는다). 처음 판은 central.js ↔ 영역 파일 import 순환이라 archScan 이 막았다 → 공용 판정은 인자로.
- **5 점검(v2.939~v2.953 신규 표면 319파일 · 5축 — 보안 · 정확성 · 성능 · 엣지 계약 · 화면)**: 확정 21 · 의심 2. 수정 묶음 4개(파일 겹침 없음)로 고침 — 각 회귀가 수정 전 판본에서 실패하는 것을 확인.
  - 보안 A-1(귀속 없는 엣지 배포 행 빼기 · 연결 시험이 쓰기 범위를 안 봄) · A-2(운영 주석이 저활용 검토자 계정명 · 주소를 원문으로) · A-3(SAN 설정 조회가 받는 사람 메일 · updatedBy 를 비관리자에게) · A-4(범위 계정에 키 · 공용 계정 이름).
  - 정확성 B-1(용량 맞춤선 기울기 반올림 × 날짜 번호 → 최대 약 ±10%p) · B-2(SAN 알림 unknown 이 직전 수준을 지움 → 재알림 · 회복 누락) · B-3(읽기/쓰기 한쪽만 읽혀도 합) · B-4(24h 전력량 25칸) · B-5(회선 사용률 분모) · B-6(Top rss_max 과소).
  - 성능 C-1(로그 적재 한 트랜잭션 — 1,000대 1.4초 정지 → 약 40ms) · C-2(보관 정리 양보 없음). 엣지 D-1(중앙 재시작 뒤 태그 정비 창이 빈 keys 로 배포 → 억제 꺼짐 — 보류 12h) · D-2(파트 장애 보류 '대상 모름' 계수) · D-3(7b 제거 실패 판의 서명 보고).
  - 화면 E-1(vCenter 표가 셀 수 없는 법인을 0 으로) · E-2(허브가 범위 없이 요약 · 두 번 폴링) · E-3(편중 배지 화면 상수) · E-4(매핑 400px 두 칼럼) · E-5 · E-6(늦은 응답).
  - **반증(되돌림)**: A-5 '소유자 등급 = 조회 ∧ 쓰기 무제한' — `bmMaint8aRoute` 의 'wown'(쓰기만 제한된 소유자 · 변이 M11)이 의도된 정책으로 고정한다. 결함이 아니라 정책 변경이라 사용자 결정 없이 바꾸지 않는다.
  - **남긴 것**: C-3 PowerMax 어레이 표본이 장비 시한 60초를 넘기면 그 주기 표본을 통째로 잃는다(실장비 응답 시간 미확인 — 의심) · `GET /tools/san-storage/mapping` 의 `updatedBy` · `override.by`(관리자 계정명) 원문 — A-3 과 같은 부류(G1 이 범위 밖이라 보류) ·
    D-1 보류 중에는 그 엣지에 새 정비 창도 가지 않는다(배포본 통째 교체 계약 — 사람이 bm-usage 엣지 인출을 누르면 풀린다) · 12h 뒤에는 빈 keys 로 돌아간다(표시만 남음) · E-2 범위를 고르면 범위 밖 법인 칩은 숫자 없이.

## v2.977 프로그램 개선 — 포탈 전체 점검(5축 + 반증 1인 · 2026-11-12 · 사용자 '프로그램 개선' · 범위 '집중 모니터링 차트 툴팁 · 메뉴 이름 겹침 정리 · 포탈 전체 점검' · 검증 '전체 검증')
- **점검 방식**: 5축(보안 · 성능 · 엣지 계약 · 화면 · 데이터 정합) 에이전트가 최근 21일 변경 표면을 읽기 전용으로 보고, 메인이 '높음' 을 재현 스크립트로 다시 확인한 뒤 고쳤다.
  수정분 전체(45파일)를 반증 에이전트 1인이 다시 봤고, 위험한 수정은 변이 10/10(`centralAgentType2977` · `veeamRunWorkerErr2977` · `dataAudit2977` · `fleetInventory` · `focusMon2976` · `chunkReload` · `hostDrawerText` · `focusMonText`).
- **확정 · 고침**:
  - 엣지(심층 방어 — ⚠ 정정): 엣지 축이 '개별 토큰 엣지가 `?agent[]=<다른 엣지>` 로 다른 법인 iDRAC 비밀번호를 받는다(높음 · 재현)' 로 보고했고 메인도 같은 스크립트로 '재현' 했으나,
    그 구성은 queryNormalizer 가 없는 맨 express 였다. 운영(index.js)은 정규화가 /api/central 보다 먼저 돌아 배열을 마지막 글자로 바꾸고 미들웨어 대조가 403 을 낸다 — **운영 유출은 없었다**(반증 F1 · 메인 확인).
    정규화 순서가 바뀌어도 무너지지 않게 central 미들웨어가 글자가 아닌 agent 를 400(`agentClaimTypeIssue`) · 64자를 넘는 주장은 잘리지 않은 원문으로도 대조(반증 F5 — 잘림 비교 · 사전부터 있던 것).
  - 엣지(중간 · 재현 · 예전 '별건'): Veeam 실행 대행 워커의 회신 실패가 다음 빈 틱에 지워졌다 → lastError 10분 · 중앙이 받지 않은 실행 작업 경고(bareos G15 · G18 과 같은 결).
  - 데이터: 호스트 드로어 vCPU 부분 합 표지 없음(HostDetail · Hosts 표와 갈림) · bmstor `busyMax` 가 null 을 0 으로 · 베어메탈 월 누적 kWh 가 진행 중 칸을 1시간치로 더함 + 빈 시간 표지 없음 ·
    통합 서버 인벤토리 '베어메탈 총전력' 이 측정 0대에 0 W.
  - 보안: SAN 매핑 조회가 관리자 계정명(updatedBy · 재정의 by)을 비관리자에게(v2.954 '남긴 것') → 관리자 판본에만.
  - 성능(측정): bm-usage 함대 화면 판정기를 대상마다 다시 만들어 O(대상²)(17대 18회 · 300대 추정 5~6초) → 요청당 1회 · SAN 스토리지 목록이 요청마다 조닝 재해석(50~60ms · 60초 폴링) → 스냅샷 키 메모(최대 4).
  - 화면: 업그레이드 뒤 옛 화면 조각 404 에서 '다시 시도' 로 못 빠져나옴(React.lazy 가 실패를 기억) → 60초에 한 번 자동 새로고침 + 오류 화면 '새로고침' 단추(`chunkReload.js`) ·
    403 에도 15초 폴링이 계속되던 2곳(NfsMounts · AgentScans) · 1440px 에서 열이 가로 스크롤 뒤로 숨던 표 8개(VM 목록 · RMA · 스토리지 모니터링(상태 · 작업 열 오른쪽 고정) · 자격증명 · 중계 점검 · 실제 OS · SAN 스위치 · 중복 IP).
  - 집중 모니터링(시험 포탈에서 발견): 계속 수집이 10초 → 2초로 바뀐 구간의 선이 점으로 끊김(칸 폭을 간격 중앙값으로) → 60초 이하 간격의 90번째 백분위.
- **반증 1인(수정분 45파일)**: F1 위 정정 · F2 스토리지 표 고정 열이 400px 에서 표의 약 90% 를 덮음 → 900px 이상에서만 고정 · F3 30분 단위 시간대(+05:30)에서 월 누적의 기대 시간이 1 커
  모든 서버가 '빈 시간 있음' → 다음 정시부터 셈(`powerKwhOffset2977`)
  ⚠ (v2.978 정정 — CI 실패로 발견) F3 고침이 덜 됐다: 포탈 날이 바뀐 뒤 첫 30분(+05:30 의 로컬 00:00~00:30)에는 날 경계에 걸친 칸이 아직 진행 중인데 지난 날 읽기가 그 칸을
  어제 몫으로 세어 덮은 시간이 1 컸다(테스트가 실제 시각에 따라 깨졌다). 지난 날 읽기도 끝난 정시 칸만 · 마지막 칸이 안 끝난 날은 캐시하지 않음 · 고정 시각 회귀 3구간 + 캐시 이어 부르기 · F4 `vite:preloadError` 를 preventDefault 하면 Vite 가 undefined 를 돌려 일반 오류 상자 → 막지 않음 · F5 위.
  깨지 못한 것: Veeam 워커 · SAN 가림 · bmstor · 총전력 소비처 · bm-usage 판정기 1회 · SAN 별칭 메모 · 표본 간격 · 403 폴링 · 드로어 · 툴팁 훅 순서 · 표 변경들.
- **남긴 것(다음 점검의 첫 후보 — 사유)**:
  - GPU 인벤토리(#/tools/gpu 1,795px) · GPU 할당(2,008px) 표는 1440px 에서 4~7열이 가로 스크롤 뒤다 — 열 수가 많아 어느 열을 고정 · 숨길지 사용자 결정이 필요하다. PowerStore 표의 Data Reduction · 노드 열도 스크롤 뒤(상태 · 작업은 고정됨).
  - `/tools/report/changes` 가 요청마다 2만 행을 동기로 읽고 JS 로 거른다(40~53ms) — 엔티티 조건을 SQL 로 내리면 기간 전체를 훑는 최악 경우가 생겨 이번엔 두었다(인덱스 설계가 먼저).
  - 백업의 동기 JSON.stringify(98ms — v2.954 이전부터 '남긴 것') · 범위 관리자의 `PUT /ipam/vc-ranges` 가 중앙 주기 스캔을 켤 수 있음(정책 결정 — 범위 계정에 대역 설정을 둘지) ·
    Ping 설정 updatedBy 를 '범위 계정만 가림' 과 '관리자 판본에만' 중 어느 기준으로 맞출지(두 기준이 저장소 안에 갈려 있다 — 사용자 결정).

## 전체 점검(2026-11-15 · 사용자 '전체 소스 분석 · 잔여 작업 및 버그 · 최대 30회' — 영역 순회 · 표준 검증 · 영역별 릴리스)
- **Bareos(1 · 3 · 5회차 · `bareosFullAudit1`)**: ① 엣지가 시한 안에 결과 모름으로 **회신한** 작업은 늦은 회신 대기(`_late`)에 올리지 않는다(`completeEdgeOp` 가 onLate 를 비운다 —
  시한 · abort 로 닫은 것만 기다린다. 예전에는 15분 동안 자동 업그레이드를 붙잡았다) ② `finishedRuns` 의 같은 실행은 뒤에 온 자세한 행(llist)으로 **빈 칸만** 채운다(list jobs days= 행의 빈 바이트로 굳어
  다음 실행이 시작되면 '지난 같은 레벨' 기준이 사라졌다) ③ 단건 '지금 실행' 의 보낸 뒤 끊김(`MID_COMMAND_CODES`)은 결과 모름(504) + `lastError.unknown` → `registry.runUnknownHeld`
  (10분 · 그 뒤 시작한 실행이 원장에 보이면 먼저 풀림)가 재요청을 409 로 막는다 ④ 그룹 실행도 같은 표지를 보고(보낼 대상 고를 때) 덩어리 · 항목의 결과 모름도 표지를 남긴다(`markRunUnknown` — 실패는 L3 대로 덮지 않는다).
  예약 회차와 수동 실행의 겹침 자체는 그룹 스케줄 설계(의도)다.
- **Veeam · 권한(2 · 4 · 7회차)**: `veeam/run/CLAUDE.md` · `docs/rules/security-api.md` '남은 빈칸 — 전체 점검 2회차 V-1' · '7회차 전수' · `docs/rules/edge.md` V-9.
- **백업 화면(6회차)**: `docs/rules/web.md` '전체 점검 6회차'.
- **작업 방식 교훈**: 권한 수정은 반증이 같은 모양의 빈칸을 더 찾는다 — 2회차 V-1(공용 쓰기 판정)을 고친 뒤 반증이 사용자 관리 권한 상승 · vCenter 등록 · 20여 곳을 더 찾았다.
  처음 고칠 때 **같은 모양 전수 스윕**(쓰기 핸들러인데 `scopedVcenterIds` 만 보는 곳)을 먼저 돌릴 것. 동시성 수정(V-4)은 소스 모양 시험으로 고정하지 말고 실제 두 틱 동작으로 잴 것(첫 수정이 틀렸다 — R-4).
- **Bareos(8 · 10 · 11 · 13회차)**: 법인별 설정 되돌리기(끊긴 세션의 디렉터리 · SELinux 규칙은 새 세션으로 · 되돌리기 SD 재시작도 RUN=0 확인 — `bareosManage2845` ④-4c · d) ·
  완전 설치 중앙 단계는 설정 손상이면 저장하지 않음(`requireSettingsReadable`) · 실패 기록 rolledBack 기본값 없음 · runner.sh SELinux 규칙 첫 칸 정확 일치 ·
  **설치 번들 검증 기억 열쇠에 신뢰 상태(회수)** · 일일 요약 '진행 · 대기' 칸 · 콘솔 인증 프레임 선형 · 번들 받기 시한 실제 값(30분 — resilientFetch 상한) ·
  그룹 파일을 못 읽으면 정책 화면은 모름(`policyView groupsKnown`).
- **백업 복원(9회차 V-20 · `backupRestoreFullAudit9`)**: 복원은 OTP 를 묻지 않으므로 security-session.json 의 OTP 로만 바꾸는 값(loginPolicy · 설정 소유자 · 단일 세션 ·
  유휴 로그아웃 · 세션 상한)과 secrets-policy(평문 ↔ 암호화)를 **약하게 되돌리지 않는다**(`reconcileSecuritySessionText` · `reconcileSecretsPolicyText`). 새 'OTP 로 바꾸는' 보안 설정을
  security-session.json 에 더하면 이 함수의 강도 규칙에도 넣을 것.
- **Veeam(9 · 12회차)**: '백업 안 된 VM' 일일 메일은 골격 스냅샷이면 차례를 쓰지 않음(notReady) · EM 이력 기록 거부 .catch · Summary 라이선스 · 저장소 부분 합에 모름 수 ·
  EM VM 단위 읽기가 잘리면 기준 시각을 읽은 가장 오래된 시각까지(창이 날마다 커지던 것) · 오류로만 미완결이어도 8일 창 상한.
- **남긴 것(다음 점검 첫 후보)**: ① EM VM 기록의 이름 키(4회차 V-8 — `docs/rules/edge.md`) ② 대조 결과(byVm)가 rp 0 을 싣지 않아 '최근 N일 Veeam 백업 여부' 의 '아니오(한 번도 없음)'
  분기에 닿지 않는다(12회차 V-31 — 지금은 보수적으로 '모름' · 여러 B&R 의 rp 모름과 섞이는 판정이라 설계가 필요) ③ 원격 접속(probe · quick-connect · mappings)의 쓰기 범위 적용은 사용자 결정
  (`docs/rules/security-api.md` 7회차 전수) ④ 백업 영역은 13회차 동안 회차마다 결함이 나와 '연속 2회차 0건' 에 닿지 못했다 — 모든 파일을 한 번 이상 읽은 뒤 다른 영역으로 넘어갔다.

- **엣지 통신(14~17회차 · `edgeFullAudit14`~`17`)**: 중앙 직접 장비 거절(onlyDelegated)은 저장 키와 같은 정규화(`edgeId`) · 후보 id 전부 · 노드 부하 표본은 중앙 DB 쓰기 실패도
  `dbUnavailable`(엣지가 고리를 지우지 않게) · 인벤토리 generatedAt 은 수 또는 40자 평탄화 글자(`capTrim` — slice 는 원문을 붙잡는다, 17회차 반증 R-1) · 작업 로그의 엣지 시각은
  수신 시각으로 자르고 원본은 edgeAt · 결과를 반영 못 한 reqId 는 410 · 대량 배포 취소는 행마다(Set) · 집중 모니터링은 보낸 원소만 지움 ·
  **중계 점검은 토큰을 등록 URL 의 스킴으로만**(16회차 T-1 — 늘 http 로 붙어 https 엣지 토큰이 평문으로 나갔다) · 통신 점검은 수집 서버를 **id 로** 찾고 표시 이름이 겹치면 링크를 가른다(T-2) ·
  엣지 로그 가림 정규식 반복 상한 · 먼저 자르고 가림(T-3) · **배포 사용자 파일을 못 읽는 동안 쓰기 거절**(17회차 C-10 — 저장 1건이 표지를 풀어 다른 엣지의 managed 계정이 지워졌다 ·
  서비스 점검 '기본값으로 확정' 으로만 풀림) · 파트 장애 엣지 보고 scanned 는 아는 필드만(C-11).
  - 반증(17회차 — ee5feac9): onlyDelegated · 표본 보존 · 작업 로그 시각 · 배포 취소 Set · 보낸 원소만 지움은 깨지 못했다. 16 · 17회차 수정의 반증은 18회차 에이전트에 함께 맡겼다.
  - 18회차(16 · 17 반증 + 중앙 수신 잔여 · `edgeFullAudit18` · 16 ④~⑥): 반증이 수정 3곳의 빈칸을 찾았다 — 먼저 자르고 가리면 경계 비밀이 남음(A-1) · 통신 지도가 링크 id 를
    따로 만들어 이름 겹친 엣지 실패를 못 찾음(A-2 — 판정 하나로) · https 인증서 실패를 'HTTP 무응답' 으로 오진(A-3) · 확정이 되돌린 보존본을 덮음(B-1) · 확정 게이트가 쓰기보다 약함(B-2) ·
    같은 결함의 형제(iDRAC 스캔 배정 — B-3) · 무보고 감시 무음 정지(B-4). **남긴 것**: 표시 이름이 겹친 엣지의 edge->central 링크 id 중복(엣지 보고에 가를 근거가 없다) ·
    성능점검 엣지 배정 저장은 화면 경고 뒤 허용(설계).
  - 작업 방식 교훈: 판정을 한 곳에서 바꾸면(링크 id · 자르기 순서) 같은 값을 다시 만드는 다른 소비처를 먼저 찾을 것 — 16회차 수정 셋 중 둘이 반증에서 그 이유로 깨졌다.
- **보안 · 인증 ①(19회차 · `securityFullAudit19`)**: 인증 · 세션 · 로그인 — 확정 중간 4 · 낮음 5 · 추정 3. 고친 것: A-1 · A-2 · A-3(권한 파일) · A-4 · A-5 · A-11 · A-12 + 문서 정정 3(AUDIT-2026-08-13 'fail-safe' ·
  securitySettings 'fail-closed' 주석 · server/CLAUDE.md 등록 전 열린 라우트). **남긴 것**: security-session.json 손상 시 약해짐(사용자 결정 — 강하게 닫으면 전원 OTP 강제) ·
  A-6 · A-7 · A-8 · A-9 · A-10(`docs/rules/security-api.md` '전체 점검 19회차' 남긴 것) · mustChangePassword 미집행(정보).
- **20회차(19회차 보안 수정 반증 · `securityFullAudit20`)**: 확정 9 — 관리자 라우트 자기 대상으로 A-2 우회(F1 · 중간) · 미등록 세션의 OTP 추가(F2) · 읽기 오류 중 AD 방패 소실(F3 — A-4 가 만든 회귀) ·
  읽기 오류 확정 불가 · 사유(F4) · 부분 저장이 최소 권한을 굳힘(F5) · 묶음 키 표기 변형(F6) · 429 문구(F7) · 확정 게이트 4파일(F8) · 엣지 배포 적용(F9). 전부 고쳤다.
  - 작업 방식 교훈: 본인 경로만 막고 **같은 자격증명을 바꾸는 다른 라우트(관리자 대리 경로의 자기 대상)** 를 찾지 않았다 — 자격증명 변경 판정은 함수 하나로 두고 호출부를 grep 으로 전수.
    또 소스 모양 단언이 다른 회차 테스트에 남아 있었다(14회차 genAt · 19회차 A-2) — 수정 뒤 **바꾼 줄을 단언하는 테스트를 grep 으로 먼저 찾는다**.
- **보안 · 인증 ②(21회차 · `securityFullAudit21`)**: 확정 중간 2(M-1 env 누락 재시작 뒤 저장 한 번이 전 비밀 소거 · M-2 복호 오라클) · 낮음 7 — 고침. 남긴 것: 비밀 칸 이식(enc$2$) · L-9.
- **22회차(20 · 21회차 수정 반증)**: 확정 12 — D-1 공백 경로 인자로 F1 우회(중간) · D-2 키 분실 설치 탈출 없음(중간) · D-3~D-9 복호 실패 되돌리기의 문맥 오류 · D-10 확인 기억 범위 · D-11 · D-12. 전부 고침.
  - 작업 방식 교훈: '데이터를 지키려고 추측으로 되돌리는' 수정은 다른 데이터를 엉뚱한 곳에 붙인다 — **저장 거절(fail-closed) + 명시적 탈출(env)** 이 근사 복원보다 안전하다.
- **스토리지(23회차 · `storageFullAudit23`)**: 확정 9 · 추정 1 — 7 고침(비밀 승계 판정 · 수정 중복 · 보존 설정 손상 정리 보류 · 엣지 extra 정제 · 미수집 0 표시 · 일 요약 null · 적재 실패 재적재). 남긴 것 `docs/rules/storage.md` 23회차.
- **SAN 스위치(24회차 · `sanFullAudit24`)**: 확정 12 · 추정 1 — 9 고침(대량 테스트 비밀 승계 · 버린 비밀 보고 · 수정 중복 · 저장 순서 · 설정 손상 정리 보류 · 0% 막대 · 정규식 · 빈 글자 · NaN). 남긴 것 `docs/rules/sanswitch.md` 24회차.
  - 작업 방식 교훈: 23회차(스토리지)에서 고친 유형이 형제 등록부(SAN)에 그대로 있었다 — 한 영역을 고치면 **같은 모양의 형제 모듈을 같은 회차에 grep** 할 것.
- **CVP · IPAM(25회차 · `cvpIpamFullAudit25`)**: 확정 10 · 추정 4 — 고친 것 F-1(권한) · F-2 · F-3 · F-4(override · 메모) · F-5 · F-6 · F-7 · F-9 · F-10 · E-1. 남긴 것 `docs/rules/ipam.md` 25회차.
- **서비스 모니터링(26회차 · `svcmonFullAudit26` · web `svcmonTile26`)**: 확정 13 · 판단 1 · 추정 2 — 고친 것 F1(로그 보관 설정 손상 → 기본 90개로 CSV 이력 삭제 · 알림 설정 손상 무음 꺼짐) ·
  F2(관제 콘솔 타일이 중앙에서 늘 정상) · F3(배정 삭제 확인창 · 문서가 실제와 반대) · F4(단건 추가 · 수정 중복) · F5(엣지 caps · log 정제 · 가림) · F6(batch 사용자 입력) ·
  F10(비-HTTP 점검 실행 시점 lookup 검증 — **dgram 은 bind 주소(0.0.0.0)도 lookup 으로 풀어 ssrfLookup 을 그대로 주면 UDP · NTP 점검이 전부 EADDRNOTAVAIL**(실측) → 이름만 검증하는 `dgramLookup`) ·
  F11(AVG REPLY 0 ms) · F12(엣지 expectMs · iv 상한) · F13(문구) · P1(인증서 만료일 NaN).
  **남긴 것**: J1 배정 파일 손상 중 PUT /assign 허용(사용자 결정 — 확인 플래그 또는 배정 밖 엣지 503 유지) · F7 bulk · 배치 삭제의 즉시 저장 실패 시 메모리 되돌림 ·
  F8 svcmon.json 손상 표지 · F9 `/state` 요청마다 전수 요약 + ageMs 로 ETag 304 불성립 · F14 이름 · 경로 · 폴더 이동 수정의 시험 대기 취소 · ping 의 실행 시점 해석(CLI 가 푼다) · 로그 위치(dirPath)는 손상 중 기본 위치.
- **27회차(23~25회차 수정 반증)**: 확정 8 · 추정 2 — 가장 큰 것은 **설계 결함**: 설정 손상 중 '정리 전면 보류'(23~25회차)는 디스크가 끝없이 차고(D-4), '기본값으로 확정' 은 직후 정리가 이력을 지웠다(D-3).
  → 손상 중에는 **칸마다 설정 상한(max)으로만 정리**, 확정은 보존을 **최대값으로** 쓴다(스토리지 · SAN · CVP · 성능점검 로그 네 곳 같은 모양). 그 밖 D-1(확정 소유자 등급) · D-2(409 화면) · D-5(null/[] 손상) ·
  D-6(수정 중복 검사는 키가 바뀔 때만) · D-8(대역 이전 보류) · D-9(일 요약 total/used 짝) 고침, D-7 · D-10 은 남긴 것(`docs/rules/{ipam,storage}.md`).
  - 작업 방식 교훈: '못 읽으면 아무것도 지우지 않는다' 는 데이터 손실을 막지만 **자원 고갈이라는 다른 실패**를 만든다 — 보류에는 시한이 있어야 한다는 규약(루트 CLAUDE.md)처럼,
    파괴적 동작의 보류에는 **상한**(설정이 허용하는 가장 보수적인 값으로 계속 돈다)을 둘 것. 또 수정에 새 검사를 넣을 때는 **이미 그 검사를 어기는 기존 데이터**가 잠기지 않는지(D-6) 먼저 볼 것.
- **서버 집중 모니터링(29회차 · `focusMonFullAudit29`)**: 확정 8(중간 3 · 낮음 5) · 추정 1 — 8건 고침(접속처 변경 뒤 커널 메시지 기준 · hello 잔존 · 엣지 상태 시각 · CSV/옮기기 상태 잔존 · limit 상태 · 삭제 서버의 수집 한도 · 잘린 서비스 목록 '죽음' · 등록부 손상 404 · 내려받기 실패 삼킴). 상세 · 남긴 것 `docs/rules/focusmon.md` 29회차.
  - 작업 방식 교훈: '접속처가 바뀌면 지운다' 같은 규칙은 **바꾸는 모든 경로**(PUT · CSV · 옮기기)가 같은 함수를 불러야 한다 — 한 경로(PUT)만 고친 채 v2.980 ~ v3.16.0 동안 남았다. 상태 맵을 새로 더하면(v3.16.0 KMT) 지우는 함수에도 더할 것.
- **28회차(26 · 27회차 수정 반증)**: 확정 7 · 추정 5 — 고친 것 N-1(로그 설정 확정이 총량 50GB 로 저장돼 직후 정리가 이력을 지움 → 총량 무제한) · N-2(null/[]/0 손상) ·
  N-3(손상 중 기본 위치(시스템 디스크)에 총량 상한 없이 기록 — '파일 수 상한이 디스크를 묶는다' 는 성립하지 않았다 → **손상 중 CSV 기록 멈춤**) · N-5(점검 DNS 시한 3초가 느린 DNS 를 포트 장애로 오진 → 점검 시한) ·
  N-6(듀얼 스택 이름 경고 반복 → 이름마다 10분 한 줄) · N-7(재시작 유예 중 엣지를 '보고 없음' 으로 세어 콘솔 타일 주의 → `awaitingFirstReport` 따로) ·
  P-3(알림 설정 손상 화면 표시) · P-4(대역 이전 보류 사유 화면) · P-5(확정 확인창이 '기본값' 으로만 말하던 것).
  **남긴 것**: N-4 최대 보존으로 확정한 값은 그대로 굳는다(확정 확인창이 '원래 값으로 줄이세요' 를 말하지만 표지는 남지 않는다 — 스토리지 노드 부하 · 클라이언트 표는 기본의 15~57배 · CVP 원시 90일. 이력 보존 ↔ 디스크의 사용자 결정) ·
  P-1 점검을 직접 하지 않는 중앙에서 어느 엣지에도 배정되지 않은 대상이 콘솔 타일에 안 보인다(수정 전과 같음) · P-2 역할 both 인 중앙이 엣지 보고까지 받으면 같은 점검을 두 번 셀 수 있다 ·
  tcp 점검의 DNS 시한이 소켓 시한(4초)을 넘으면 사유 없이 '연결 실패'.
  - 작업 방식 교훈: 보류 대신 '상한' 을 고를 때는 **확정(해제) 경로가 쓰는 값까지** 같은 원칙으로 볼 것(N-1 — 손상 중 정리는 맞았는데 확정이 기본 총량을 썼다). '파일 수가 디스크를 묶는다' 같은 주장은 파일 크기 상한까지 곱해 확인할 것(N-3).
- **30회차(28 · 29회차 수정 반증 — 마지막 회차)**: 확정 10 · 추정 2 — 고친 것 A(파일 못 읽음 503 이 '업그레이드 중' 으로 보이던 것 — 전 화면 공통) · B · C · D · E · F(집중 모니터링, `docs/rules/focusmon.md` 30회차) ·
  G(점검 DNS 4초 초과는 '이름 해석 시간 초과' 사유 — **28회차 커밋 머리말 정정**: 'glibc 5초 사례도 고쳤다' · '수정 전에는 시한 없이 ok 였다' 는 tcp 에서 틀렸다) ·
  H(성능점검 '⚙ 로그' 모달도 손상 · 기록 멈춤을 밝히고 저장을 잠근다) · J(콘솔 타일 문구에 첫 보고 대기).
  **남긴 것**: I 확정값은 기본 위치 + 총량 무제한이라 대용량 볼륨(dirPath)을 쓰던 설치는 확정 뒤 다시 저장해야 한다(배너가 안내 · 디스크 여유 검사 없음) · 보존본을 손으로 되돌리면 재시작 전까지 기록이 멈춘다(배너가 재시작 안내) ·
  엣지의 pausedUnreadable 을 중앙 화면이 그리지 않는다 · K(위) · L `[ssrf]` 경고 스로틀은 워커 스레드마다 따로(주석 정정).
  - 작업 방식 교훈: 30회차 동안 **고친 직후의 반증이 매번 새 빈칸을 찾았다**(22 · 27 · 28 · 30회차) — 위험한 수정은 반증까지가 한 단위다. 또 '그 전에는 됐다' 는 주장은 실제로 옛 판을 돌려 확인할 것(G 정정).

## 전체 점검 이어서 — 남은 영역(2026-11-16 · 사용자 '남은영역 이여서 점검' · 6영역 + 반증 · 상한 15회(31~45회차) · 표준 검증 · 2~3영역 묶음 릴리스)

- **서비스 허브(31회차 · `pyportal/tests/test_audit_full31.py`)**: 확정 10(높음 1 · 중간 2 · 낮음 7) · 추정 3 — 10 고침. F1(높음) `.`·`@`·한글 사용자명은 만들고 로그인되는데 중지 · 삭제 · 비밀번호 변경이 404(사용자 라우트가 ID_PATTERN) →
  `USER_PATTERN` + 디코드 · F2 복원이 tokenVersion 을 되돌려 폐기한 토큰이 되살아남 → 계정별 max+1(메인 v2.769 와 같은 처방) · F3 권한 오류(OSError)를 손상으로 보고 users.json 을 옮김 →
  `read_json(strict_io)` · 저장/부트스트랩 fail-closed · root 콘솔 복구 거부(데이터 폴더 소유자가 root 가 아니면) · F4 viewer 에게 백업 경로 · F5 로그아웃 토큰이 재기동 뒤 부활 → `session-revoked.json` ·
  F6 실패 카운터 시간 창 · F7 센터 id `all` 예약 · F8 재지 않은 지연 '0ms' · F9 환경 프록시가 핀 연결을 깨뜨림 · F10 콘솔 복구 대소문자.
  **남긴 것**: E1 수동 점검 중 자동 점검 한 주기 건너뜀 · E2 복원과 동시 저장 경합(창 짧음 · 미재현) · E3 본인 비밀번호 변경에 현재 비밀번호를 묻지 않음(설계 결정 필요).
- **vCenter 점검(32회차 · `vcenterFullAudit32` · web `vmToolsConfirm32`)**: 확정 4 · 추정 2 — 전부 고침. F1 Tools '오래됨' 이 실 SOAP 에서 늘 0(목 전용 'OUTDATED' 비교) → VM 신호와 같은 집합(`inventory/vmToolsDist.js`) ·
  REST 폴백 VM 은 '미수집' · F2 VM 구성 점검 본 응답이 범위 계정에 예외 원문(가림이 /settings 에만) · F3 업그레이드 확인 창 N대 ↔ 실제 2,000건 · 꺼진 VM · 템플릿 포함 · F4/E2 잘린 CSV 표지 · E1 업그레이드 요청 상한.
  **남긴 것**: vCenter 등록 · 연결 테스트에는 SSRF 정적 가드(루프백 등)가 없다(등록부터 받음 — 중계 · 터널 운영과 겹칠 수 있어 차단 여부는 사용자 결정 · 전체 범위 관리자 전용) · `contention/parse.js` `<id>` 지연 정규식(측정 안 함).
- **iDRAC · 파트 장애 · 전력(33회차 · `idracFullAudit33`)**: 확정 6 · 추정 1 — 전부 고침. F1 iDRAC 연결 테스트 SSRF 정적 가드 누락(+ 형제 NSX 테스트) · F2 시리얼 키 PSU · 디스크 교체 뒤 옛 장애 영구 보류 →
  같은 자리(이름)에 시리얼이 다른 부품이 딱 하나 읽히면 '제거됨' 으로 닫음(키 체계는 그대로 — 이관 불필요) · F3 소켓 코어 부분 합 · F4 법인 사용량 코어 판정 둘 → `capacityOfInventory` 하나 · F5 엣지 omitted · F6 엣지 intervalMs 상한.
  **남긴 것**: F2 는 이름이 겹치거나 없는 부품(모호)은 여전히 보류 — 실장비(교체 뒤 Redfish 응답)로 확인하지 않았다.
- **베어메탈 사용률(34회차 · `bmusageFullAudit34`)**: 확정 4 — 전부 고침. F3 로그 exec 시한이 피크 창(10초 + 여유) 뒤 남은 예산으로 13초까지 줄어 안 timeout 합(최악 22초)보다 짧았다 →
  로그 · 스냅샷 exec 를 **피크 창보다 먼저**(피크 창은 planWindow 가 줄이고 사유를 남긴다 — 예산을 피크에 미리 떼어 주면 로그 30초 몫 때문에 피크가 늘 0 이 된다) ·
  F1 `cpuLatest` 엣지 행 시각을 수신 시각으로 자르지 않음(센서 상세 · iDRAC 통합 추이) · F2 전력 24h 피크 '다 모인 시간' 기준이 시간별 최댓값 → 24h 행 서버 수, 없으면 피크 null ·
  F4 `bmusage/settings.js` 읽기 오류(EACCES · EISDIR)를 손상으로 보고 원본을 옮김 → readError · 그동안 저장 409.
  **남긴 것**: 같은 `catch → preserveCorrupt` 꼴이 bmusage 의 다른 16개 파일(+ 서버 전반)에 있다 — 읽기 오류에도 원본을 옆으로 옮긴다(옮긴 사본은 남으므로 데이터 손실은 아니고, 기본값 동작 · 문구 문제).
  `preserveCorrupt` 자체에서 막으면 저장 거절이 없는 호출부가 다음 저장으로 원본을 덮으므로 **호출부마다 저장 거절과 함께** 고쳐야 한다. 깊이 보지 못한 곳: monthStore/monthMigrate · maint 저장 · bmFolders · logs 정규식(ReDoS 비율 시험 안 함).
- **35회차(31 · 32 · 33회차 수정 반증)**: 확정 7(중간 3 · 낮음 4) — 전부 고침. R1 **31회차 F5 가 만든 결함**: 미인증 로그아웃이 아무 문자열이나 폐기 파일에 넣어 무상한으로 자라고 요청마다 세션 잠금 안 fsync
  (30만 건에서 정상 판정 최대 24초 지연 — 재현) → 서명 · 만료가 유효한 토큰만 기록 + 상한 5,000 · R2 F3 덜 고침: 백업(자동 포함)이 못 읽는 users.json 을 손상으로 옮김 → strict 읽기 · 실패면 백업 안 만듦 ·
  R3 33회차 F2 교체 규칙이 이름이 부품마다 같은 장비에서 남은 다른 부품을 교체품으로 보고 닫음 → 그 장비 · 종류에서 2개 이상 읽혔고 이름이 모두 다를 때만 ·
  R4 viewer 에게 초기 비밀번호 파일 경로(meta 포함) · R5 사용자명 `.`·`..`·`/` 거부 · R6 못 읽음 상태 쓰기는 메모리를 바꾸기 전에 거절 · 로그 1회 · R7 엣지 bmusage truncated · counts 정제.
  - 작업 방식 교훈: '영속화' 를 더할 때는 **그 입력이 인증된 것인지**를 먼저 볼 것(R1 — 메모리에서는 무해했던 무상한 입력이 디스크 · 잠금 비용이 됐다). 같은 파일을 읽는 **모든 경로**(R2 — 백업)를 같은 규칙으로.
- **GPU · Horizon · 아이실론(36회차 · `gpuHorizonIsilonAudit36` · web isiduText)**: 확정 5(높음 1 · 중간 2 · 낮음 2) — 전부 고침. F1(높음) GPU 게스트 연결 테스트의 고정 IP 검사가
  '요청에 username/password 글자가 있나' 로 판정돼 `useShared:true` + 아무 계정을 덧붙이면 저장된 **법인 공용 게스트 비밀번호가 임의 IP 의 sshd 로** 갔다(가짜 sshd 수신 재현 · 피어 신뢰 observe 일 때) →
  '이번에 쓸 비밀번호가 본문에서 왔나'(`ownSecret`) · F2 · F3 물리 GPU 자동 등록이 SSRF 가드 없이 접속 · 호스트명 등록은 폴러가 한 번도 접속하지 않고 'VMware Tools' 사유 →
  접속처 판정 하나(`physicalHostIssue` = 수집 경로의 `usableIp` — **정책 ㉠ IPv4 만**, 예전 호스트명 항목은 '주소 확인' 오류로 밝힘) · F4 Horizon 등록부 · GPU 게스트 설정 손상 중 저장이 주 파일을 그 한 건만으로 →
  `makeSettingsLoadError` 등록(34개) · 쓰기 409 · 읽기 오류는 옮기지 않음(엣지의 중앙 배포 적용은 손상이면 허용 · 읽기 오류면 거절) · F5 아이실론 잘린 조사의 신규 · 사라짐 → null + `compareLimited` · CSV 표지.
  **남긴 것**: 같은 꼴(손상 시 빈 값 · 저장 거절 없음)이 `gpu/physicalRegistry.js` · `horizon/sessionSettings.js` 에 남았다(34회차 '남긴 것' 계열) · 물리 GPU 호스트명 지원(정책 ㉡)은 사용자 결정 ·
  깊이 보지 못한 곳: Horizon sessionCollect · appUsage 집계, curuser quser 파서, 아이실론 notify/digest 발송 조건 · detach 재개, GPU allocTree.
- **37회차(34 · 35회차 수정 반증)**: 확정 6 · 추정 2(전부 낮음) — 34 · 35회차가 고치려던 결함은 재현 입력으로 모두 고쳐져 있었다. 고친 것: R1 실행 순서 변경이 덜 고쳐졌다(주 명령 28초 서버는 로그 exec 가
  7초로 시작해 잘림 · 집계가 '실패' — 이전 판보다 나쁜 구간) → 덧붙인 exec 에 **시작 최소 시간**(로그 = 안 timeout 최악 합 22초) · 못 미치면 '예산' 사유 · R3 읽기 오류 표지가 보존본만 남은 상태에서 풀리지 않음 ·
  R4 엣지별 중앙 켜기 거절 400 → 409 · R5 폐기 목록 상한을 밀어내면 남의 로그아웃 토큰이 부활 → 넘치면 **계정 단위 폐기로 접는다**(계정당 50 · 전체 5,000) · R6 자동 백업 실패가 화면에 안 보임 · 매 분 traceback →
  상태 `lastError` · 10분 뒤 재시도 · R7(추정) 전력 피크가 1대 출입으로도 비던 것 → 가장 많이 모인 시간의 피크를 **부분 합 표지**(n/m대)와 함께.
  **남긴 것**: R2 예산 시험이 실제 경로(집중 모니터링 피크 10초 · 주 명령 지연)를 돌리지 않는다(소스 계약만) · R8(추정) 이름이 열거 순번인 장비(고장 'Disk 1' 이 빠지면 다음 디스크가 'Disk 1')에서
  교체 규칙이 거짓 닫힘 — 그런 이름을 쓰는 실장비 확인 못 함 · 단일 PSU · 단일 디스크 서버의 교체는 여전히 'missing' 보류(규칙이 2개 이상일 때만).
- **38회차(36회차 수정 반증)**: 확정 7(중간 2 · 낮음 5) · 추정 2 — 고친 것 R1 아이실론 **개요 · 종합 메일**(두 번째 신규 판정 코어 `overviewOf`)에도 잘림 판정 · R2 **36회차가 만든 화면 결함**: GPU 게스트 설정 저장이 새 409 를 TypeError 문구로 보임 →
  `changeFailText` 를 setData 앞에 · GET `loadError` 배너 · 저장 잠금(같은 꼴: 34회차 409 를 '저장했습니다' 로 보이던 베어메탈 수집 설정 저장도 고침 — 반환값 미검사 스윕 허용 목록에서 둘 다 뺐다) ·
  R3 Horizon 화면 · 설정 현황 배지가 손상 중 '등록 없음' · R4 물리 GPU 수정 거부 전 이름 선반영 · R5 요약 막대 '주소 확인' 칸 · R6 기준만 잘린 CSV 표지 · 사용자 표 필터 문구 · R7 엣지 손상 중 중앙 배포 적용은 `rebuiltFromCorrupt` · 콘솔로 밝힘.
  **남긴 것**: R8(추정) 배포 SSH 주입 `agent/deploy.js writeGpuGuestConfig` 가 원격 gpu-guest.json 을 못 읽으면 빈 값으로 보고 그 vCenter 하나로 덮는다(보존본 없음) · R9(추정) PDU 연결 테스트의 저장 비밀 판정이 host 만 본다(계정 · 포트는 안 봄 — 다른 호스트로는 가지 않음).
  - 작업 방식 교훈: 서버에 새 409(저장 거절)를 만들면 **그 PUT 을 부르는 화면이 실패 본문을 보는지**(sendJson 은 409 를 던지지 않는다)를 같은 회차에 확인할 것 — 36회차(GPU)와 34회차(베어메탈) 둘 다 놓쳤다.
- **39회차(37 · 38회차 수정 반증)**: 확정 7(중간 2 · 낮음 5) — 고친 것 R1 **37회차 R1 이 지나쳤다**: 로그 exec 시작 최소 22초 때문에 주 명령이 13초를 넘는 서버는 로그를 매 주기 버렸다 →
  남은 예산으로 시작하되 최소 시간 아래로 시작한 exec 가 시한에 걸리면 '예산' 사유(실패 아님) · R3 폐기 항목은 토큰 만료까지 · 계정당 상한 200 · 접기 로그 · R4 계정 파일 못 읽는 동안 접기 실패 → 항목 보존 ·
  R5 자동 백업 OSError 도 기록 · R6 백업 성공 · 자동 백업 끄기면 경고 지움 · R7 랙 표 피크 부분 합 표지.
  **남긴 것(결정 필요)**: R2 중앙 GPU 게스트 엣지별 배포 파일이 손상된 동안 관리자 저장이 주 파일을 그 엣지 하나로 다시 쓰고 손상 표지를 지운다 — 전체 점검 18회차 B-3 이
  '엣지는 로컬 값을 유지해 파괴적이지 않다 · 관리자 저장이 손상을 푼다' 로 정했고 테스트(audit2727d D-01)가 고정한다. 다른 엣지의 배포 비밀은 보존본에만 남는다 — 409 로 바꿀지는 사용자 결정.
- **베어메탈 심화(40회차)**: 확정 5(낮음) — F1 원시 트랜잭션 ROLLBACK 뒤에도 그 행이 롤업에 더해짐(서버 · 장치) → 커밋 뒤에만 · F3 원시 보존 밖 1시간 버킷을 0행으로 지움 → 다시 집계하지 않음 ·
  F4 시한 지난 정비 배포본에서 태그 keys 를 이어 억제를 되살림 → 시한 안 직전 items 만 · F5 못 연 파일 0행 → unread · rowsPartial · F2 장치 1시간 롤업 실패 영구 누락 → **상태에 센다**(`devRollupMissed`).
  로그 정규식 ReDoS 13종 측정 — 결함 아님. **남긴 것**: F2 보정 설계(장치 대기 표 — 서버 행 `_pend` 와 같은 꼴).
- **Horizon · 현재 사용자 · 아이실론 · GPU 심화(41회차)**: 확정 5 · 추정 3 — F1(중간) Horizon 계정 필드 못 읽은 서버가 DB 왕복 뒤 '읽은 서버' 로 세어 0명 · 추이 0 → `parsed` 복원 · cover · usage 판정 ·
  F2 HAS_MORE_RECORDS true 인데 짧은 페이지에서 멈춤 · F4(중간) 끊긴 GPU 호스트가 계층 · 일 이력에서 조용히 빠짐 → GPU VM 이 있는 끊긴 호스트는 `hostsDown` · 일 이력 안 씀 · F5 아이실론 du 재개 시한이 재개 시각부터 →
  du 시작 시각(`jobStartedAt`) · F7(추정) B 시리즈 프로파일 `-2b4`(웹 · 서버 같은 규칙).
  **남긴 것**: F3 현재 사용자 발행기가 쓰는 도중 읽으면 두 시점 이름이 섞여 ok(발행기 스키마 v2 · 재배포 필요 — 사용자 결정) · F6(추정) MIG 프로파일 슬롯 수(모델별 MIG 표 근거 필요) · F8(추정) 종합 메일 '새 조사' 표지가 늦게 온 엣지 결과를 못 셈.
- **42회차(38~41회차 수정 반증)**: 확정 4(중간 2 · 낮음 2) · 추정 3 — 40회차 F1(롤백 행 롤업)은 실제 SQLite 로 고쳐짐 확인. 고친 것 R1 **41회차 F5 회귀**: 재개 대상이 장비에 없어 새로 띄운 du 가 옛 시작 시각 시한을 받아
  곧바로 '시한 초과(180분)' · 긴 실패로 주기 전체 지연 → 새 작업은 지금부터 시한 · 실제 시작(startedAt)으로 소요 · R2 **41회차 F4 미완**: GPU 호스트가 모두 끊긴 법인이 계층에서 빠져 '실제 0대' →
  `hostsDownByVc` · `corpUnknownOf` 'hostsDown'(서버 · 웹 같은 판정) · 합계 비고 '끊긴 호스트 N대 — 합계는 부분' · R3 40회차 표지가 화면에 안 옴 → 원시 행 수 '최소' · 장치 롤업 누락 문구 ·
  R4 Horizon 손상 배너 '다시 읽기' · R5(추정) 카탈로그 페이징도 HAS_MORE · R6(추정) '더 있음' 인데 빈 마지막 쪽은 직전 쪽이 짧았으면 끝.
  **남긴 것**: R7(추정) 끊긴 GPU 호스트가 오래 남으면 그 법인 일 이력이 계속 빈다(이제 화면에 이유가 보인다 — 설계로 수용).
  - 작업 방식 교훈: '원래 시작 시각을 이어 받는다' 같은 수정은 **그 값이 쓰이는 분기 전부**(이어 붙기 · 새로 띄우기 · 폴백)를 따로 볼 것(R1). 표지를 새로 만들면 **화면까지 이어지는지** 같은 회차에 grep(R2 · R3).
- **43회차(42회차 수정 반증)**: 확정 6(중간 1 · 낮음 5) · 추정 1 — 고친 것 R2(중간) **42회차 R2 미완**: 끊긴 법인을 고르면 KPI '호스트 0대' · '설치된 호스트가 없습니다' → `sumTotals` 가 `hostsDownByVc` 를 더하고 예비 · 할당률 null ·
  빈 문구 `allocEmptyText`('끊겨 못 읽음') · 서버 합계도 끊긴 호스트가 있으면 예비 · 할당률 null · R1 새로 띄운 du 의 실패 · 세션 시한 경로 소요(`onRestart`) · R3 엑셀 비고 · 목차 사유 문구 · R4 못 읽은 파일 수(상한 8 아님) ·
  R5 장치 롤업 누락 문구 '이 포탈이 시작된 뒤' · R6 1쪽 빈 페이지는 0건 · R7(추정) '더 있음' 을 믿고 요청한 짧은 쪽 다음 쪽의 오류는 끝(카탈로그는 앞 쪽까지).
  **정정**: 42회차 R1 수정이 처음부터 새로 시작하는 du 의 시한까지 '지금부터' 로 바꿔 기존 테스트(scanResume2737 ②)를 깨뜨렸다 — 그 모듈 테스트를 돌리지 않았다. 재개 경로(attachJob)에만 적용하도록 좁혔다.
- **44회차(43회차 수정 반증)**: 확정 7(중간 1 · 낮음 6 — 43회차가 만든 것 3) — 고친 것 R1(중간) **43회차 R7 회귀**: 짧은 쪽 다음 오류를 전부 '끝' 으로 보아, 쪽 상한이 작은 서버에서 401 · 429 · 503 이
  앞 쪽까지를 truncated:false 인 '전체' 로 적재 → 범위 밖으로 읽을 수 있는 코드(`PAGE_END_STATUS` 400 · 404 · 416 — **추정**, Horizon 실측 근거 없음)만 끝, 그 밖은 꽉 찬 쪽 서버와 같이 실패 ·
  R2 du 재개가 작업 확인 **전에** 실패하면(연결 거부 · 첫 상태 확인 끊김) 옛 du 시작부터 세어 '긴 실패' · 24시간 대기 → 처음엔 지금 기준, 장비에서 확인한 뒤에만 du 시작 기준(`onAttach`) ·
  R3 GPU 호스트가 전부 끊긴 법인(노드 없음)의 할당률 알림이 '해소' 로 나감 → 보류 · R4 헬스체크가 끊긴 호스트 법인을 '할당 모르는 VM' 으로 셈 · 전부 끊긴 법인은 안 셈 → 사유 둘로 · 절 조건에 포함 ·
  R5 엑셀 계층 표 KPI '모름' 의 이유 → 'GPU · 호스트' 칸에 '끊긴 호스트 N대(합계는 부분)' · R6 칩이 '—'(수집 전 · 접속 불가 …)인 법인을 고르면 빈 문구 '없습니다' · 예비 0 → 칩 판정(`unknownChipsOf`)으로 사유 문구 · 예비 null ·
  R7 웹 칩 합계 반올림이 서버와 0.1 GB 다름 → **주석 정정**(이미 반올림한 법인 합을 더한다 — 실익이 작아 값은 그대로).
  **남긴 것(결정 필요)**: 선택 없는 전체 KPI 는 서버 합계(엑셀 KPI 와 같은 값)를 그대로 두고 'GPU 호스트 수를 모르는 법인 N곳(합계에 없음)' 만 밝힌다 — 끊긴 호스트(hostsDown)는 예비를 비우는데
  수집 전 · 접속 불가 법인은 비우지 않는다(수집 꺼짐 법인 하나가 전 법인 예비를 영구히 비우지 않게). 둘을 같은 규칙으로 할지는 사용자 결정.
  - 작업 방식 교훈: 추정으로 '오류 = 끝' 을 넓게 잡으면 진짜 실패를 숨긴다 — 근거 없는 완화는 **가장 좁게**(코드 목록) 두고 나머지는 원래 실패 경로로(R1).
- **45회차(44회차 수정 반증 · 마지막 회차)**: 확정 5 · 추정 1(모두 낮음 — 44회차가 만든 회귀 0건, 전부 수정 범위 옆 같은 갈래) — 고친 것 F1 수집 꺼짐 · 장기 장애(6시간 넘음) · 점검 중으로 인벤토리가 비면
  `gpualloc:` 알림이 '해소' 로 기록(ds · host 는 보류) → 보류 키 `UNREAD_VC_KEY_RE` 에 gpualloc · F2 계층이 상한으로 잘리면 주석대로 gpualloc 전부 보류(`heldPrefixes`) ·
  F3 모름 칩만 고르면 KPI 가 용량 0 GB · 호스트 0대 · 확인할 것 0건 → 모름 · '확인할 것' 에 모르는 법인 · F5 vSGA 만 있는 법인을 헬스체크가 '확인 불가' 로 세어 종합이 매일 ❔ → 해당 없음 ·
  F6(추정) Horizon 2쪽 이후 404 를 'no-endpoint'(경로 없음 · 6시간 쉼)로 분류 → 'http'.
  **남긴 것(결정 필요)**: F4 '모르는 법인' 규칙이 웹 칩 선택 경로에만 있다 — vc1 + 수집 전 법인 묶음의 예비가 화면 선택 시 '—', 같은 묶음의 엑셀 KPI 와 화면 '전체' 는 값이 있다(판정 두 벌).
  44회차 '남긴 것' 과 같은 결정(전체 합계에 모르는 법인을 어떻게 볼지)으로 묶어 사용자에게 올린다.
  - 회차 정리(31~45): 반증 회차마다 직전 수정의 회귀가 나왔다(37 R1 → 39 · 41 F5 → 42 · 42 R1 → 43 정정 · 43 R7 → 44) — 45회차에서 처음으로 직전 수정의 회귀가 0건이었다.
- **46회차(서비스 허브 · vCenter 점검 · iDRAC 심화 — 사용자 '두번 더 실행해줘' · '덜 본 3영역 심화' · 표준)**: 확정 7(중간 3 · 낮음 4) · 추정 0 — 전부 고침.
  H1(중간) settings.json 손상 · 읽기 오류면 기본값(보관 14개)으로 돌아 다음 백업이 관리자 보관 수량(예: 50) 밖 백업을 되돌릴 수 없게 지우고 웹훅이 조용히 꺼짐 →
  `read_json_state` 표지 · 그동안 정리 중지 · 읽기 오류면 저장 거절 · 화면 표지 · H2(중간) categories · datacenters 손상이면 seed 를 곧바로 파일에 굳혀 바로가기 연결이 'custom' · 'all' 로 영구히 바뀌고
  공개 대시보드에 샘플 센터 28곳 → 첫 기동과 구분(보존본이 남아 있으면 재기동 뒤에도 손상) · 쓰기 거절 · 바로가기 원값 유지 · 공개 조회 `loadError` · H3 CSV '교체' 가 같은 URL 도 새 id(이력 단절) → id 이어받기 ·
  V1(중간) 스냅샷 정책 일일 알림이 읽지 못한 vCenter 를 빼고 '위반 0' 으로 그날을 닫음 → 화면과 같은 `notReadVcentersOf` · 부분이면 닫지 않고 · 본문에 밝힘 · V2 태그 카테고리 '붙은 VM' 이 태그 수만큼(100% 초과) →
  VM 당 한 번 · V3 호스트를 모르는 법인이 'VM 0 · 물리 코어 0' → null · I1 Processors 컬렉션을 못 읽은 서버를 GPU 카드가 '읽음 · 0장' → `readInvArr` 판정 · `gpuUnread` · 카드 최소값 · GPU 찾기 배지.
- **47회차(46회차 수정 반증)**: 확정 7(중간 4 · 낮음 3 — 46회차 회귀 3) — 전부 고침. #1(회귀) 센터 · 분류 저장소가 **거절 전에 메모리를 바꿔** 손상 중 '기본값으로 되돌리기'(400)가 샘플 28곳을 공개 화면에 되살리고 ·
  가져오기가 거절을 슬러그 충돌로 오인해 분류를 60개까지 만들고 · 읽기 오류 상태가 재기동까지 굳음 → `_load_writable`(바꾸기 전 거절) · 가져오기는 못 읽음이면 바로 400 · 감사 로그는 성공 뒤 ·
  #2(회귀) 설정 손상 중 다른 칸만 저장해도 표지가 풀려 보관 14개가 굳고 정리 재개(H1 우회) → 손상 중에는 '백업' 칸을 먼저 저장 · #3(회귀) 새 사유 'partial' 웹 문장 누락(스윕 실패) ·
  #4 shortcuts.json 도 손상 · 읽기 오류 ≠ 첫 기동(빈 목록 + 쓰기 거절 · 샘플을 굳히지 않음 — `test_store` 의 '샘플로 복구' 기대를 바꿨다) · #5 데이터 파일 손상 동안 백업 정리 중지(정상 목록이 든 마지막 백업 보존) ·
  #6 분류 · 바로가기 못 읽음 표지(공개 `/api/meta loadErrors`) · 설정 손상 문구에 '웹훅 꺼짐' · #7 파트 탭 · 법인 하드웨어 요약도 Processors 'failed' 서버를 '수집 · 0개' 로 세지 않음 · GPU 찾기 배지에 서버 이름.
  **정정**: 46회차 V1 이 서버 사유를 늘리면서 웹 문장 표를 빠뜨렸다 — 그 서버 파일을 읽는 웹 스윕 테스트를 grep 하지 않았다(전량 verify 가 잡았다).
  **남긴 것**: 오래된 손상 보존본(`*.corrupt.*`)이 남아 있으면 그 파일이 없어도 '손상' 이 기한 없이 유지된다(복원 · 보존본 정리 전까지 쓰기 거절 — 의도) .
- **48회차(보안 · 인증 2차 — 사용자 '55차 까지 진행' · '위험 영역 2차 + 최근 변경' · 표준)**: 확정 3(높음 1 · 중간 1 · 낮음 1) — F1(높음) **RDP 게이트웨이 핸드셰이크 주입**: guacd 와의 핸드셰이크(ready) 전에도 브라우저 프레임을 guacd 로 써,
  범위 계정이 자기 rdp 매핑 · 티켓으로 연 WS 에 'select ssh' + 'connect <임의 호스트:포트>' 를 먼저 보내면 매핑 대상 · targetHostScope · 프로토콜 · 프록시 경로를 모두 건너뛰었다(가짜 guacd 로 재현 — 실 guacd 동작은 프로토콜 규약 근거 추정) →
  ready 전 프레임은 버림(`dvc-token` 만 처리) · 화면 크기 정수 · 범위(`rdpDim`) · F3 전역 레이트리밋 skip 이 '/API/...' 를 건너뜀(express 는 대소문자 무시) → 소문자로 판정.
  **남긴 것(결정 필요)**: F2 포탈 → guacd 구간이 평문 TCP 이고 RDP 대상 인증서 검증이 꺼져 있다(`ignore-cert` 고정) — guacd 가 WAN 너머에 있으면 RDP 티켓 비밀번호가 평문으로 지난다(배치에 따라 — 추정). guacd TLS · 인증서 검증 옵션화는 사용자 결정.
- **49회차(48회차 수정 반증)**: 확정 3(높음 1 · 낮음 2 — 48회차가 만든 보안 결함 0) — F49-1(높음 · 48 이전부터) **Guacamole 명령 파서가 음수 길이를 받아 무한 루프**: 브라우저 프레임
  '9.dvc-token,-4.' 하나로 이벤트 루프 약 10초 정지(힙이 작으면 OOM) — `dvc-token` 빠른 경로가 ready 게이트 앞이라 핸드셰이크 전에도 닿았다 → 길이는 숫자 1~10자리만(guacd 쪽 데이터도 같은 파서) ·
  회귀 테스트는 자식 프로세스 + 시한(동기 무한 루프는 test-timeout 이 끊지 못한다) · F49-2 SSH 게이트웨이 data 가 글자가 아니면 stream.write 가 처리기 밖으로 던져 거짓 '[fatal]' 로그 → 글자만 ·
  F49-3(48 회귀) `rdpDim` 범위 밖이 기본값으로 떨어져 넓은 창 비율이 깨짐 → 100~8192 로 자름. ready 뒤 select · connect 재전송은 guacd 가 버린다(guacamole-server 1.5.0 원문 근거 — 실 guacd 미실행).
- **50회차(중앙↔엣지 통신 2차)**: 확정 2 · 추정 1 — 전부 고침. R1(중간) 엣지 결과 대기열 4건 상한(v3.11 디스크 점검 동시 1 기준)이 v3.17 설치 · v3.18 접속 준비(동시 4 · 응답당 20건)의
  빨리 끝난 결과('key-stopped' 등)를 소리 없이 밀어내 중앙에 'lost' 로 남김(실제 centralRouter ↔ 워커 왕복 재현: 12건 중 8건) → 개수 64 · 바이트 32MB 상한 · 버리면 콘솔 · 동기화당 8건(중앙 RESULTS_PER_SYNC 와 같게) ·
  R2 credReport 가 대상 × 기능마다 등록부 전량을 structuredClone(500 대상 · 1,000 서버 2초+ 매 60초) → `credSnapshot` 한 번 · R3(추정) 자동 업그레이드가 실행 중인 집중 모니터링 root 작업을 기다리지 않음 →
  `focusmon/audit/inflight.js`(의존 없는 등록부) · `NON_SCAN_KINDS` 'focusmon'. 소스 고정 테스트 2건(focusMonInstall3170 ⑨ · veeamFullAudit2 ③)의 정규식을 새 꼴로 바꿨다.
- **51회차(50회차 수정 반증)**: 확정 9 — **정정: 50회차 R1 은 '전부 고침' 이 아니었다**(배압이 없어 일괄 200건 중 64건을 여전히 버림 — 실제 syncOnce 재현). 고친 것 #1 중앙이 엣지가 든 작업
  (대기 · 실행 · 보내는 중)만큼 새 배달을 줄인다(`EDGE_INFLIGHT_MAX` 40 < 엣지 대기열 64) · #4 중앙 준비 · 설치 화면도 `credSnapshot` 한 번(500 대상 · 1,000 서버 2.15초) · #5 413 이면 1MB 넘는 결과만 곧바로,
  작은 결과는 두 번째 413 에 원문을 뺀다(원인이 표본이어도 성공한 설치가 'unreachable' 로 남던 것) · #6 바이트 상한은 가장 큰 것부터 버림 · #7 `ACTIVE_MAX` 300(≥ 대기열 200 + 결과 64) ·
  #8 실행기 종류(kind)로 업그레이드 대기 문구(설치 · 준비가 '디스크 점검' 으로 보이던 것) · #9 상한 넘김 적용 문구에 집중 모니터링 작업. `focusMonAudit3110 ⑪` 의 '413 이면 곧바로 too-big' 기대를 두 번째 413 으로 바꿨다.
  **남긴 것**: #2 중앙이 설치 · 준비 결과 8건을 한 요청에서 persist 8번(동기 쓰기 26→68ms · 2,000 대상 40→110ms — 묶음 쓰기는 ingestResult 구조 변경) ·
  #3(기존 · 결정 필요) 중앙이 엣지에 번들을 밀면(`/api/collector/upgrade` · `/api/upgrade/bundle`) 엣지는 대기 판정 없이 곧바로 재시작한다 — R3 · Veeam · Bareos 엣지 대행의 '대기' 가 기본 업그레이드 경로에서 효과가 없다.
- **52회차(백업 Veeam · Bareos 2차)**: 확정 5(중간 4 · 낮음 1) — 전부 고침. F1 중앙 직접 Director 의 상태 변경(단건 · 일괄 등록 · 그룹 저장 · 단건 실행 · 단건 복원)이 업그레이드 대기 목록에 없어,
  일괄 등록 도중 재시작하면 Director 잡이 원장 밖에 남고(스케줄 켜진 채) 다시 등록하면 '-r2' 이중 잡 → `service.onDirector` 하나에서 `EDGE_MUTATING` 작업을 `inflight.noteDirectOpStart` ·
  F2 진행 현황판이 폴러의 Director 조회 실패를 보지 않고 '실행 없음 · 오늘 0' 을 합계에 더함 → 판정 코어(`directorInfo` · `resultsKnown`)로 '결과 모름' · 합계 제외 · F3 볼륨을 못 읽은 풀이 '가득 참 0 · 오류 볼륨 0' →
  `addPoolKpi`(세는 곳 셋 같은 판정 · 판정 모름 · 볼륨 모르는 풀) · F4 공유 Director '초기화 후 재설치' 사전 점검이 그 vCenter 대상만 셈(1 vs 41) → 그 Director 대상 전부 · 함께 쓰는 vCenter 를 확인 화면에 ·
  F5 Veeam 대행 워커의 running 가드가 실행 · 회신까지 덮어 다른 B&R 작업이 120초 뒤 '가져가지 않음' → 인출만 가드 · 빈 자리만큼(`?max=`) · 상태 변경은 받은 즉시 대기 목록에(소스 고정 veeamFullAudit2 ③ 정규식 갱신).
  **남긴 것**: F2 의 Backup Summary(`veeam.js backupVmRows` · Bareos 7일 성공률 · 24시간)도 같은 빈칸 — 다음 회차 · **결정 필요** D1 vCenter 를 아무 Director 에나 묶을 수 있고 Director 하나에 vCenter 여럿 허용(새 규칙 '서비스 1 = vCenter 1 + Bareos 1' 과 어긋남 — 저장 거부 · 경고) ·
  D2 조회 전용 범위 계정의 POST `/tools/bareos-backup/poll` 이 수동 대조로 Director 잡을 다시 disable(쓰기 범위로 좁힐지).
- **53회차(52회차 수정 반증)**: 확정 7 · 추정 1 — 고친 것 N1(중간 · 52 회귀) 시한에 잘린 조회(aborted · 읽은 행 있음)도 '결과 모름' 으로 빼 고RTT 법인 현황판이 백업 창마다 빨갛게 →
  판정 코어(`vmView.directorState`)에서 읽은 행이 있으면 결과는 안다(상태 'error' 는 그대로) · N2 Veeam 빈 자리를 작업마다 돌려줌 · 꽉 찬 틱도 상태에 · N3 주기 조회(poll)는 업그레이드 대기 목록 밖 ·
  N5 '결과 모름' 배지가 실행 중 법인의 멈춤 · 느림을 덮지 않게 · 사유(설정 안 됨 · 인증 정지 · 조회 실패) · '오늘 저장한 양' 제외 표시 · N6 운영 화면(풀 탭 bare 줄)의 볼륨 모르는 풀 · `poolsView` 도 `addPoolKpi` 하나 ·
  볼륨을 전부 모르면 오류 볼륨 '—' · policySummary JSDoc 자리 · N7 Veeam 엣지 동시 세션은 예전 2(`SLOT_MAX = OP_CONCURRENCY`).
  **남긴 것**: N4(결정 필요 — D1 과 함께) 공유 Director 재설치의 볼륨 삭제 · 확인 게이트가 다른 서비스를 모른다 · N8(추정) 명령 도중 끊긴 등록 뒤 `.jobs` 확인 창(최대 60초)이 대기 목록 밖 ·
  S1(52 남긴 것 재현) Backup Summary 가 Director 조회 상태를 보지 않아 3일째 실패 법인의 7일 성공률이 옛 값 · RPO · '백업 안 된 VM' · 일일 메일이 '모름' 대신 '오래됨(확정)'.
- **54회차(다른 세션 v3.17.2~v3.18.1 변경 검토)**: 확정 3 · 추정 2 — 고친 것 F1(중간) 로그인 · OTP 잠금 시간 · 창 env 가 여전히 `Number(env) || 식`(음수면 30회 실패 뒤에도 잠기지 않음 — 그 세션은 횟수 env 만 고쳤다) →
  `envPositive`(IP 잠금 · fleet TTL · store LASTGOOD_HOLD 포함) · F2(중간) 용량 미상 호스트의 부분 합이 vCenter 상세 트리 배지 · 현황 표 · CSV 와 호스트 화면 KPI 에 남음(1.25 가 2.5) → `virtSum` capUnknown · /hosts 요약 비율 null ·
  F3 지도 상세 창 경보 미조회 vCenter '위험 0 · 경고 0' → '—(경보 미조회)'(카드 · 표와 같은 `alarmsUnknown`).
  **남긴 것**: F4(추정) VM 사양 변경 — 서버 `parseHardware` 가 못 읽은 vCPU · 메모리를 0 으로 보내 '증설만' 검사가 0 기준 · F5(추정) SOAP 경로가 못 읽은 호스트 용량을 0 으로 실어 `hostCapacityKnown` 을 통과 —
  수집기 변경이라 실 vCenter 응답 확인 뒤 · 문서 정정 2건(`docs/rules/focusmon.md` ③ SSH_CONNECTION · common.md 2차 요약)은 그 세션 문서 — 이 기록으로 남긴다.
- **55회차(53 · 54회차 수정 반증 · 마지막 회차)**: 확정 7 · 추정 3 — 고친 것 #1(중간 · 53 N1 회귀) 웹 `corpBucket` 이 '결과 모름' 을 state 로 판정해 잘렸지만 결과를 아는 법인이 '모름' 칸에 → `resultsKnown` ·
  #2(중간 · 53 N7 회귀) `SLOT_MAX=2` 가 인출 응답 자르기에도 쓰여 옛 중앙(?max 모름)이 준 5건 중 3건을 실행 · 회신 없이 버림(재현) → 받은 작업은 버리지 않는다(동시 실행은 OP_CONCURRENCY) ·
  #3 env 기본값을 숫자로(docs/ENV.md 생성기가 식을 못 읽음 · 다시 생성) · #4 같은 env `LASTGOOD_HOLD_MS` 세 곳 같은 판정 · #5 호스트 KPI vCore 막대 · 물리 코어 최소값 표지 · 개요 표 호스트 행 모르는 코어 '—' ·
  #6 지도 마커가 경보 미조회 vCenter 를 초록으로 → 회색 · #7 Summary · 정책 탭도 '볼륨을 전부 모르면 오류 볼륨 null'(`poolErrorVols`) · #10 `REMOTE_MAPPING_TTL_MS` · `SERVER_*_TIMEOUT_MS` 도 envPositive(음수면 시한 검사 꺼짐 — Node 실험).
  **남긴 것**: #8(추정) 결과 모름 법인이라도 원장 실행 · 대기 행이 있으면 '조회 전' · '멈춤 의심' 으로 보여 '조회 실패' 필터와 KPI 수가 어긋날 수 있다 · #9(추정) 잘린 조회가 회전 커서로 한 바퀴 도는 동안
  못 읽은 VM 이 '결과 앎' 으로 집계(RPO 1일 경계 — 처리량 실측 전) · 서버(코어 · MHz · 메모리)와 웹(코어 · 메모리) 용량 판정 차이는 54회차 F5 를 고칠 때 맞춘다.
  - 회차 정리(46~55): 분석 4쌍(덜 본 3영역 · 보안 2차 · 엣지 통신 2차 · 백업 2차) + 다른 세션 변경 검토 — 반증 회차마다 직전 수정의 회귀가 1~3건 나왔다(47: 3 · 49: 0 · 51: R1 미완 · 53: N1 등 · 55: 2).

## 남긴 결정 5건 · 남은 작업 7건(2026-11-17 · 사용자 '결정이 필요한 5건을 권장 사항으로 진행해줘' · '그리고 남은 작업 수행해줘' · 표준 검증 + 위험 수정 변이 · 반증 1인)

- **결정(권장안대로)**: 48 F2 guacd TLS(인증서 검증) · RDP 대상 인증서 검증 옵션(기본 꺼짐 — 예전 동작) · 평문 원격 경고(`proxy/guacdFlags.js` · 웹 `proxyGuacdText.js` 같은 판정 · `security-api.md`) ·
  51 #3 중앙이 민 번들도 자동 적용과 같은 진행 중 작업을 같은 상한까지 기다린다 — **설치 자체를 미룬다**(`upgrade/pushHold.js` · 미리 확인 `preverifyBundleBytes` · 중앙 `edgeSync holdUntil` · `edge.md`) ·
  52 D1 Director 하나에 vCenter 하나(새로 묶는 저장 · 완전 설치 거부 — 옛 짝은 경고 · `settings.directorBindIssue` · 웹 `bindAllowed`) · 52 D2 수동 조회 대조는 그 Director 의 vCenter 가 모두 쓰기 범위 안인 계정만(`pollOnce reconcileOnly`) ·
  53 N4 공유 Director 재설치 — 함께 쓰는 vCenter 목록을 따로 확인(`sharedAck`) · 시작 · 0단계 다시 하기가 지금 목록과 대조(`sharedAckIssue`).
- **남은 작업**: 51 #2 엣지 동기화 한 번의 결과 저장을 한 번으로(`focusmon/audit/service.js inPersistBatch` — 대상 2,000 · 8건 28~42ms → 3.4~8.4ms 실측) · 53 N8 `.jobs` 확인 창을 업그레이드 대기 목록에(`addJobs-settle`) ·
  53 S1 Backup Summary · Detail · 메일이 Director 조회 실패 · 인증 정지 법인의 Bareos 결과를 모름으로(`veeam.js bareosDirResultsUnknown` — directorInfo 하나 · 묶지 않은 법인은 예전대로) ·
  54 F4 VM 사양 변경 — 못 읽은 vCPU · RAM · 디스크는 null, 기준을 모르면 그 항목 변경 거부(400 · ReconfigVM_Task 0번) · 화면 '—' · 잠금(`provision/reconfig.js` · 웹 `vmReconfigText.js`) ·
  54 F5 SOAP 호스트 용량 못 읽음 · 0 이하는 null(`soapClient.hostCapacityOf`) · 웹 판정 세 칸(`web/src/hostCapacity.js` — 서버와 대조) · 55 #8 현황판 결과 모름 법인 = '조회 실패' 거르기(KPI 와 같은 수) ·
  55 #9 잘린 조회(`directorState.partial`)에서 진행 중 실행이 있는 VM 의 결과는 모름(`corpCounts` · `priorityKind` · 웹 `rowMatches`).
- 회귀: `leftoverA56`(guacd 판정 대조 · push 보류 · 실제 수집기 라우트 + 중앙 push) · `leftoverB56`(Bareos 7건) · `leftoverC56`(F4 · F5 · #2) · `rvH_remoteSession` '48회차 F2' · 웹 `vmReconfigText.test.js`.
  변이: guacd 4/4 · push 보류 5/5 · Bareos 10/10(처음 D2 every→some 생존 — Director 하나에 vCenter 둘인 옛 설정 입력을 더해 잡음) · F4 10/10 · F5 5/5 · #2 3/3.
- **작업 방식 교훈**: ① D1(새 저장 거부)이 기존 Bareos 시험 12개 파일 92건을 깨뜨렸다 — 준비 단계가 Director 하나에 vCenter 둘을 **새로** 묶고 있었다. 기대값은 바꾸지 않고
  준비만 옛 파일 모양(`_seedLegacySitesForTest`)으로 · 판정 순서는 대상 이동 409 를 먼저(구체적인 사유가 앞). 규칙을 바꾸는 수정은 그 규칙을 준비 단계로 쓰는 시험부터 grep 할 것.
  ② push 보류 시험에서 설치 뒤 250ms 재시작 타이머가 **시험이 주입을 되돌린 뒤** 진짜 `restartProcess` 를 불러 시험 프로세스가 스스로를 다시 띄웠다(출력 91배) — 타이머에는 그 시점의 함수를 잡아 둔다.
- 남긴 것: 실 vCenter 응답에서 못 읽은 값이 어떤 모양(속성 생략 · 0 · 옛 값)으로 오는지는 미확인(F4 · F5 는 '0 이하 = 못 읽음' 판단) · 예전 판 엣지는 못 읽은 용량을 여전히 0 으로 올린다(엣지 업그레이드 뒤 반영) ·
  store 전역 · vCenter 별 사용률은 '사용량은 읽고 총량은 못 읽은' 호스트가 있으면 부분 합(예전 0 과 결과가 같아 그대로).
- **반증 1인(두 커밋)**: 높음 0 · 중간 5 · 낮음 다수 — 고친 것 A1 보류 뒤 설치 직전 SQLite 체크포인트(받을 때만 하면 몇 시간 뒤 복사에서 .db · -wal 이 어긋남) ·
  A2 보류 응답이 엣지 기록(`autoState.sanitizeResult` 가 deferred 를 버림) · 엣지 화면 · 중앙 수집 서버 표에서 '성공 · 적용' 으로 보임 → '설치 대기'(주황) · A3(재현) 판이 바뀔 때마다 상한이 새로 시작(90분마다 새 판 → 7.5시간 설치 0회) → 처음 보류 시각부터 ·
  F1 오류 목록이 Director 조회 실패 법인의 지난 Bareos 실패를 숨김 → 원장(ledger)으로 · K1 `hostCapacityKnown` 이 0 을 읽음으로(예전 판 엣지의 0) → 0 이하 못 읽음(서버 · 웹) ·
  낮음 A4 낮은 판으로 바꾸지 않음 · A5 보류가 '효과 없음' 판정보다 먼저 · A7 수동 · 자동 적용 성공이면 보류 지움(`manager.onApplied`) · C1 웹 묶기 판정을 서버와 똑같이(끄고 켜기 우회) ·
  C2 데모 화면 경고 숨김 · C3 W1 시험 사유 단언 · C3b 준비 함수가 잘못된 항목을 버리지 않고 던짐 · D1 밀린 대조(`_reconcileDue`)도 조회 전용 계정 수동 조회에서 막음 · D1b `jobDigests` ·
  E1 함께 쓰는 vCenter 확인을 본 목록에 묶음 · G1 잘린 조회 판정을 CSV · 그룹 카드 · Backup Summary 에도 · K2 클러스터 N+1 이 용량 모르는 호스트의 사용량만 더하던 것 · K3 개요 표 스레드 0 → null. 변이 13/13.
  남긴 것: A6 엣지가 재시작해 보류를 잃으면 중앙은 holdUntil + settle 까지 모른다(최대 상한 + 30분 — 그 엣지만 늦어진다) · C1b 완전 설치 `bindIssue` 는 대상 Director 가 그 vCenter 매핑에서 오므로 대개 빈 값(방어로 둔다) ·
  inventory `logicalCores` 는 용량 미상 호스트가 있으면 부분 합(화면 표지 `hostsCapacityUnknown` 이 함께 간다) · TLS 오류 원문이 RDP 종료 사유로 사용자에게 간다(정보).
- 규칙 위치: `server/src/bareos/CLAUDE.md` · `bareos/install/CLAUDE.md` 가 크기 상한(15,000B) 직전이라 D1 · D2 · N4 · #9 규칙은 이 절과 시험(`leftoverB56`)에 둔다 — 그 폴더를 고치기 전에 이 절을 읽을 것.

## 전체 점검 이어서 — 56~75회차(2026-11-17 · 사용자 'pyportal 포함 남은 영역 이어서 점검 진행해줘, 그리고 개선할 수 있는 부분이 있으면 개선해줘, 버그 안나올때까지 진행' · 상한 20회 · 표준 검증 · 마지막에 릴리스 1회)

- 진행 방식: 영역 점검(2차 6 · 1차 9)과 반증(5)을 **파일이 겹치지 않게 동시에** 돌렸다(최대 5개). 각 회차가 끝나면 메인이 새 테스트를 다시 돌리고 회차별로 커밋했다.
  반증 회차는 앞 회차 커밋을 받아 이어서 보고, 반증에서 나온 '결정 필요' 중 삭제를 줄이거나 의미를 바로잡는 것만 메인 판단으로 고쳤다(59 후속).
  중간 전량 verify(06793afd — 깨끗한 worktree): 서버 10,412/실패 0 · 웹 6,744 · 빌드 · pyportal 325 OK.
- **20회 모두 결함이 나왔다**(0건 회차 없음 — 조기 종료 조건 미충족). 높음 5건(57 F1 이력 삭제 · 63 F1 · F2 비밀 이월 · 64 F1 curl '@파일' · 66 R1 IRS 경로 변경 비밀 이월).
- **작업 방식 교훈**:
  ① 반증 회차마다 직전 수정의 덜 고침 · 회귀가 나왔다(59 R1 해시를 잠금 밖으로 옮긴 TOCTOU · 62 형제 5건 · 66 R1 높음 · 71 R1) — 높음 · 보안 수정은 반증 없이 내보내지 말 것.
  ② 가장 많이 반복된 꼴: **읽기 오류(EACCES · EIO · EISDIR)를 손상으로 보고 원본을 `.corrupt` 로 옮김**(57 · 58 · 60 · 62 · 65 · 69 · 70 · 73 · 74) — 모듈마다 고치는 대신 '읽기 오류 / 파싱 실패' 를 가르는 공용 로더로 한 번에 정리할 후보(아래 남긴 것).
  ③ 그 밖의 반복 꼴: 사용자 · 외부 입력을 키로 쓰는 `{}` 표(67) · 엣지 사본 첫 일치 `.find`(58 · 59) · id 와 표시 이름 접기에서 이름이 id 를 덮음(63 · 66) · 조회 범위만 보는 쓰기 판정(73 — v2.904 와 같은 함정) · 못 읽은 값을 0/정상으로(57 · 61 · 62 · 68 · 70).
- **남긴 것 · 결정 필요(모음)** — 근거는 각 회차 단락:
  56 `session-revoked.json` 손상 시 폐기 토큰 부활 · 같은 초 백업 이름 겹침 · 31회차 E1~E3 · 57 PowerScale 점검 설정 손상 시 기본값(켜짐) · REST 포트/시한 env Infinity ·
  60 공유 토큰 `/ip-scan-result` reports 무상한 · 손상 중 400/409 혼재 · `vm-dns-policy.json` 손상 시 기본값 · 62 중복 IP 묶음 알림 정책 · 63 IRS 직접 구성 배포 자격증명 · 비관리자 판본 사이트 note · 통신 지도 머리말 문구 ·
  64 F7 점검 스케줄 무서명(script · ssh 점검) · `/tools/rma/run` 등급(admin + 전체 범위 ↔ 소유자 + OTP) · 66 `collector/registry.js findCollectorByName` 순서(bmusage `agentNameClash` 와 함께 바꿔야 함) · 64 F2 되돌림 재시도 시한 없음 ·
  67 공개 API 500 사유 원문 · LLM 동시 실행 상한 · 68 guestpart 'vm' 판정의 부분 합 · `sanitizeGuestDiskVms` 0 강제 · 69 vcInfo 오류 원문 · 하루 막대 첫날 · 71 읽기 오류 동안 요청마다 재읽기(EIO 지연) ·
  70 fleet-tags/assign 읽기 오류 · 72 NSX 인증서 절 범위 · 73 메일 설정 범위 관리자 노출 · 74 폴더 · 리소스 풀 · 프로파일 실제 적용 · LIVE 작업 결과 추적 · 연속 IP 서브넷 검사.
- **서비스 허브 2차(56회차 · `pyportal/tests/test_audit_full56.py`)**: 확정 8(중간 2 · 낮음 6) · 추정 0 — 전부 고침. F1(중간 · Chromium 재현 · A/B) **viewer 의 설정 화면이 admin 전용 백업 목록(v2.500 L2 403)에서 멈춰**
  분류 · 센터 '전체' 목록을 못 받았다 — 표시 개수(예: 5곳) 밖 센터에 연결된 바로가기를 viewer 가 수정 · 저장하면 선택지에 그 센터가 없어 값이 '' → 서버가 '전체 공통' 으로 굳혔고(데이터 변경),
  설정을 열 때마다 'admin 계정만 …' 오류 토스트 · 사용자 · 백업 · 알림 칸이 다시 그려지지 않음 → viewer 는 백업 목록을 건너뛰고(admin 도 실패하면 빈 목록으로 이어 감) · 수정 폼은 목록 밖 저장값을 선택지로 덧붙여 보낸다(`selectKeeping`) ·
  비-admin 백업 칸 '(—) · admin 만' · 웹훅 칸 '저장됨 — admin 만' 표지 · F2(중간 · 실측) 로그인 PBKDF2 가 계정 저장소 잠금 안에서 돌아 겹친 로그인 동안 로그인한 모든 요청(세션 판정 token_version · role_of)이 줄을 섰다
  (실패 로그인 8건 동시 → 세션 판정 0.23초 → 0.000초) → 잠금 안에서는 계정 사본만 고르고 해시는 밖에서(없는 · 중지 계정 더미 해시 비용은 그대로) · F3 권한 오류로 못 읽은 백업을 손상으로 보고 `.corrupt.*` 로 옮겨 목록에서 사라짐 →
  strict 읽기 · 사유 400(31회차 F3 · 35회차 R2 와 같은 꼴) · F4 초기 계정 admin 을 지워도 초기 비밀번호 파일(지운 계정의 평문 비밀번호)이 남고 화면은 '변경하면 자동 삭제' 라고 계속 안내 → 삭제 때 지움 ·
  F5 README 가 약속한 '설정 변경' 감사에 데이터센터 생성 · 수정 · 삭제 · 이동, 분류 수정 · 이동, 바로가기 삭제 · 초기화(viewer 도 가능 — 같은 꼴의 '교체' 가져오기는 이미 남김)가 빠짐 ·
  F6 '점검 진행 중(skipped)' 응답만 삭제된 바로가기의 옛 이력을 실어 '(삭제됨)' 줄 → `/api/health/latest` 와 같은 `_latest_alive` · F7 사용자 `enabled` 를 문자열로 보내면 bool("false") 가 True 라 중지 계정이 켜짐 → 불리언만 ·
  F8 NUL · 너무 긴 이름의 정적 경로가 `_dispatch` 의 try 밖 예외로 무응답 끊김 + 요청 줄 전체 traceback(미인증 한 줄 — v2.768 R3-C3-3 과 같은 꼴) → 404.
  개선: 사용자명 제어문자 거부(로그 줄 위조) · 서버 import 파일 읽기 오류 500 → 400 사유 · 상태 칩 '차단됨' · 복원 뒤 '모든 계정이 다시 로그인' 안내 + 공개 분류 · 센터 갱신 · 대시보드로 ·
  400px 설정 화면 가로 넘침(616px — `.settings-layout` 1fr 의 최소 폭) → `minmax(0, 1fr)` + 자식 `min-width:0` · CSV 열 안내에 `enabled` · 긴 코드 줄바꿈.
  **반증(내 가설)**: 복원 뒤 loadSettings 401 이 성공 토스트를 덮고 공개 목록 갱신을 건너뛴다 — 옛 화면으로 A/B 해 보니 loadSettings 가 로그인 오류를 삼켜 갱신은 됐다(결함 아님, 안내 문구만 개선으로 반영).
  31회차 남긴 것: E1(수동 점검 중 자동 점검 한 주기 건너뜀) · E2(복원과 동시 저장 경합) · E3(본인 비밀번호 변경에 현재 비밀번호 미확인 — 사용자 결정) 모두 그대로.
  **남긴 것**(전부 코드 판독 — 실행 재현 안 함): 같은 초에 만든 백업은 이름이 같아 덮인다(복원 직전 자동 백업이 방금 만든 수동 백업을 덮을 수 있음 — 초 단위 이름 규칙 · 미수정) · `session-revoked.json` 은 non-strict 읽기라 손상 · 읽기 오류면 옮기고
  로그아웃한 토큰이 만료까지 되살아난다(계정 단위 폐기로 접을지 결정 필요) · 바로가기 JSON 가져오기의 `enabled` · `isFavorite` 문자열 "false" 는 True(F7 과 같은 꼴 — 가져오기 호환 때문에 미수정) ·
  categories.json 을 손으로 고쳐 슬러그가 비는 id(한글만)가 들어오면 그 분류는 라우트 패턴 밖이라 관리 불가(v2.767 R2-B5-4 의 분류판 — 손 편집 경로만).
  깊이 보지 못한 곳: history 롤업 · 버킷 경계, notify 플래핑 억제의 전송 실패 처리(v2.760 남긴 것), ssrf IPv6 특수 대역(NAT64 · 6to4 — v2.768 반증 판단 유지), csvio 왕복, systemd · run.sh.

- **스토리지 모니터링 ②(57회차 · `storageFullAudit57` · web `storageUsageText57`)**: 확정 4(높음 1 · 중간 1 · 낮음 2) · 추정 1 — 고친 것
  F1(높음 · 데이터 손실): VMAX/PowerMax 용량 기준 1회 재시작(v2.534 `capacityBasisMigration`)이 **대상 장비가 0대인 기동에는 마커를 남기지 않아**, v2.534 이후 새로 설치한 포탈 ·
  등록부를 아직 pull 하지 않은 새 엣지에 나중에 PowerMax/VMAX 를 등록하면 **다음 재시작(자동 업그레이드)이 새 기준으로 쌓인 용량 · 일 요약 · 하위 항목 이력을 통째로 지웠다**
  (재현: 5일치 → 0행 · 증가량 화면에 'v2.534 기준 변경' 이라는 거짓 재시작 배지). 데모 시드만 이 마커를 따로 세워 피하고 있었다(v2.708) →
  등록부를 읽었는데 대상 0대면 마커만 남기고, 등록부를 못 읽었으면 판정을 미룬다(마커 없음 — `deferred:'registry-unreadable'`) ·
  F2(중간 · 보고 수치): 사용량 보고(예약 메일 KPI · 법인별/종류별 표 · 엑셀 요약 · 화면 '직전 대비' · 범위 · 평균)의 **합계 변화가 그 사이 새로 등록한 장비의 사용량 전체를 증가로 셌다**
  (재현: A +1 TB · 새 장비 B 300 TB → '직전 주 대비 +301 TB'). 두 합계가 '완전'(partial 아님)이어도 새 장비는 직전 주에 기대되지 않아 부분 합 표지가 서지 않았다 →
  `usageReport.setChangeOf`(한쪽 기간에만 사용량 값이 있는 장비 수)가 0 일 때만 빼고, 아니면 null + 사유('장비 구성 바뀜 n대'). 4주 평균도 구성이 같은 걸음만.
  웹 `storageUsageText.groupSummary` 사본도 같게(vitest 대조) ·
  C1(낮음): XtremIO REST 의 컨트롤러 · 계정 · 경보 목록이 응답에 키가 없으면 `|| []` 로 **0개 · 정상**, Unity 경보도 entries · entryCount 가 다 없는 응답을 0건 · 정상으로 보였다
  (형제 PowerMax 는 v2.601 에 '개수를 못 찾으면 null') → 섹션 오류 '응답 형식 미인식(받은 키 …)'. ⚠ 실장비가 빈 목록을 키째 빼는지는 미확인(빼면 경보 0 대신 섹션 오류로 보인다 — 문구가 받은 키를 밝힌다).
  개선: I1 `collectors/isilon.getAny` 가 401 뒤에도 다음 후보 경로로 같은 자격증명을 보냈다(형제 `restCommon.tryAny` 는 즉시 던진다 — 수집 · 노드 부하 표본 · 점검 공용) ·
  I2 PowerScale 점검 이력(`inspect/store.js`) · 미전송 점검 고리(`inspect/runner.js`) · 노드 부하 미전송 고리(`nodeLoadPoller.js`)의 쓰기가 실패하면 '저장할 것 있음' 표지를 내린 채 두어
  종료 flush 가 건너뛰었다(스냅샷 저장소 store.js 는 대기분을 유지) → 실패 시 표지를 되살린다 · I3 `db.js keepDays` 의 env 폴백이 `Number(env) || 기본` 이라 `-5` 를 통과시켰다(보존 −5일 = 전량 정리 —
  `applyGrowthSettings` 실패 때만 닿는 경로) → `envPositive`(v3.17.6 스윕이 `const X =` 꼴만 잡아 빠졌다).
  변이 검증 8/8(F1 2 · F2 2 · C1 2 · I1 1 · I2 1 — 수정을 되돌리면 실패, I3 은 소스 단언).
  **남긴 것**: 23회차 S-8(5년 이력 313ms)은 이미 `dailyRange` 조각 + 시간 양보로 바뀌어 있다(문서 정정 후보) · S-9 · S-10 · PowerMax `*_tb` 단위 · 27회차 D-10(insCap → upDaily 비트랜잭션)은 그대로 ·
  REST 포트 env 6곳(unity · xtremio · powermax · powerstore · vplex · arrayPerf `Number(env) || 443`)과 시한 env 3곳(poller · cliSsh · collectRequests `Math.max(하한, Number(env) || 기본)` —
  Infinity · 2^31 넘는 값이면 즉시 시간 초과)은 파괴적이지 않아 제안으로만(`envPositive` · `reqTimeoutMs`) · PowerScale 점검 설정 파일 손상 중 기본값(enabled:true)으로 돈다
  (사용자가 꺼 둔 주간 점검이 켜진다 — 조회 전용 명령이라 결정 필요로 남김) · 엣지의 점검 이력 정리는 비활성 장비 이력까지 지운다(중앙은 등록부 전체 기준 — 비대칭, 영향 작음).
  깊이 보지 못한 곳: collectors 의 SSH 파서(unitySsh · powerstoreSsh · vplexSsh · xtremioSsh · isilonSsh)의 정규식 · 모양 대조 · `central/storageEdge.js` 수신 정제 · 웹 `StorageMonTool.jsx`(1,975줄) ·
  bmstor 서버 모듈 · inspect/facts.js 파서.
  - 작업 방식 교훈: '1회만 도는' 정리(once 마커)는 **할 일이 없을 때도 마커를 남겨야** 한다 — 대상이 생긴 뒤 첫 재시작이 그 정리를 새 데이터에 적용한다(데모 시드만 이를 알고 피해 갔다).
    또 '부분 합이면 빼지 않는다' 는 규칙은 **같은 장비 집합** 조건이 빠지면 새 장비 추가로 같은 거짓 변화를 만든다.

- **SAN 스위치 2차(58회차 · `sanFullAudit58` · web `sanSwitchPorts58`)**: 확정 6(중간 3 · 낮음 3) · 추정 1 — 고친 것
  F1(중간 · 재현) 단건 경로(포트 상세 · 조닝 · 장비 점검 · 전체 점검 · **기준선 저장** · 플로우 인증 정지)가 `edgeSanSwitchSnapshots().find` — **먼저 보관된 엣지**의 사본을 골랐다.
  위임을 옛 엣지(철거 · 오프라인)에서 새 엣지로 옮기면 목록은 새 엣지 값인데 상세 · 월간 점검은 30일 전 값을 판정하고 기준선도 그 값으로 저장됐다 →
  `central/sanSwitchEdge.js edgeSanSwitchSnapshotFor`(가장 늦은 collectedAt — 목록 · storagePerfCore · hostSan 과 같은 규칙) ·
  F2(중간 · 재현) Flow Vision 명령에 VF 컨텍스트가 빠져 vfId 스위치에서 `setcontext N;` 없이 실행(수집기 fosSsh · perfPoller 는 붙인다 — 포탈이 그 논리 스위치의 switchshow 로 고른 포트로 기본 컨텍스트에서 만들기 · 보기 · 지우기) →
  `flowCmd.vfPrefixOf` · `runFlowCommands` 가 접두를 붙여 실행하고 기록 · 결과 대조는 접두 없는 원문 · 미리보기도 실제로 보낼 글자(실장비 영향은 FOS VF 의미로 추정 — 미확인) ·
  F3(낮음 · 재현) 장비 시한 식이 폴러 · fosSsh 두 벌이라 `SANSW_DEVICE_TIMEOUT_MS=Infinity`(폴러 60초 · 예산 100초) · `-Infinity`(30초 · 100초) · `1e400` 에서 세션 예산이 실제 시한보다 길었다(예산 가드 전에 세션이 끊겨 받은 출력 전부 소실) →
  폴러 · 재수집 큐가 `fosSsh.DEVICE_TIMEOUT_MS` 하나를 쓴다(큐의 하한 10초도 폴러 30초와 갈렸다) ·
  F4(낮음 · 재현) 웹 '문제만' 필터가 에러 카운터 일부(CRC · LinkFail · LossSync · enc out 은 info)만 봐 enc in · loss sig · disc c3 · enc out 단독 포트가 빠졌다(v2.770 이 엣지 축약만 ERROR_KEYS 7종으로 고친 형제) →
  `sanSwitchPorts.PORT_ERROR_KEYS`(서버 ERROR_KEYS 와 시험이 대조) · 에러 칸 툴팁에 안 보이는 카운터 ·
  F5(중간 · 재현) SAN 스토리지 성능 **알림 · 월간 보고서 메일** 설정 손상 → 재시작하면 표지가 사라져(원본은 이미 .corrupt) 알림 · 정기 발송이 **조용히 꺼진 채** 저장까지 열렸고, 읽기 오류(디렉터리 · 권한)도 원본을 옮겼다 ·
  F5b(낮음 · 같은 모양) 점검 임계값(`storage-perf-check.json`) · 분류 재정의 · 디렉터 매핑(`san-storage-map.json`) 손상은 표지 없이 기본값 판정 · 빈 매핑 계산이었고 전체 교체 저장이 그 위에 덮였다 →
  네 모듈 모두 공용 `makeSettingsLoadError`(보존본만 남으면 재시작 뒤에도 못 읽음 · 저장 거절 · 서비스 점검 '기본값으로 확정' · 읽기 오류는 원본 유지) · GET 에 `loadError` · 화면 배너 4곳.
  기존 시험 갱신(의도된 변경): `sanStorage2948` ⑥ · `sanStorage2953` ③ 정리 단계가 보존본도 치운다 · `audit2633` ① 등록 수 34 → 38.
  변이 9/9(F1 라우트 2파일 · F2 · F3 폴러 · 큐 · F4 · F5 네 모듈 — F5 임계값 · 매핑 둘은 새 export 가 없어 실패하는 몫이라 약한 변이).
  **남긴 것**: 24회차 #6(kindResolver ↔ endpointKind) · #10(엣지 사용량 상태 시각 절단 · 동기 쓰기) · #12(host · vfId 변경 시 rates._prev) · #13(포화 분모) 그대로 ·
  옛 엣지 사본은 중앙에 남는다(엣지 수 상한 퇴출까지 — 시리얼 조회는 두 사본을 다 싣는 것으로 보임, 추정) · 구버전 엣지는 VF 접두 없이 플로우를 실행한다(엣지 업그레이드 뒤 반영) ·
  fosRest 는 SSH 같은 세션 예산이 없다(시한에 걸리면 남은 GET 이 'This operation was aborted' 사유로 비고 포트 표는 남는다 — 확인) · perfPoller 시한(90초 + 2×캡처)은 첫 명령 조사(최대 40초) + 접속 60초가 겹치면 캡처 8초 기본에서 넘칠 수 있다(그 회차 표본 1건 — 기존 데이터 손실 없음) ·
  `SANHEALTH_MAX_RUNS` · `SANSTORAGE_CHECK_MAX_RUNS` · `*_ACTIVITY_MAX` 의 'Infinity' 는 무제한(공용 envPositive 스윕 후보).
  **결정 필요**: F5 로 보존본만 남은 동안 알림 · 보고서 · 임계값 · 매핑 저장을 거절한다(포트 사용량 설정과 같은 규약 — 서비스 점검 확정 또는 보존본 복구) — 예전에는 재시작 뒤 저장이 열려 있었다.
  깊이 보지 못한 곳: storagePerfCore · arraySide(Load) 부분 합 · attribution · ipf · islClue · healthCheck 세부 판정 · perfDb 집계 경로 · bulk(24회차 범위).
  - 작업 방식 교훈: 같은 저장소(central/sanSwitchEdge)를 읽는 경로가 목록은 '최신', 단건은 '첫 일치' 로 갈렸다 — 다중 출처 보관소에서 하나를 고르는 판정은 **함수 하나**로 두고 `.find(` 을 스윕할 것.
    설정 손상 처리를 공용 헬퍼로 옮길 때는 그 파일을 '지우고 다시 시작' 하는 기존 시험(보존본이 남는다)을 함께 찾을 것.

- **56~58회차 수정 반증(59회차 · `rebut59` · pyportal `test_rebut59`)**: 확정 2(낮음 2) · 추정 1 — 고친 것
  R1(낮음 · 재현 — 56회차 F2 가 만든 회귀): 로그인 PBKDF2 를 계정 저장소 잠금 밖으로 옮기면서 '계정 사본을 고른 뒤 검증이 끝나기까지'(약 128ms) 사이에 비밀번호 변경 · 중지 · 삭제가 끼면
  **옛 비밀번호가 로그인 성공**(감사 login 성공 · 출발지 · 전역 실패 카운터 초기화)을 받았다(발급 토큰은 tokenVersion 대조로 즉시 무효 — 세션 탈취는 아님) · 역할 변경이 끼면 정상 로그인이
  곧바로 죽은 세션(옛 tokenVersion)이 됐다 → 검증 뒤 잠금 안에서 지금 기록을 다시 보고 같은 비밀번호 기록 · 사용 중일 때만 **지금 값**(역할 · tokenVersion)으로 돌려준다
  (실패 경로 비용은 그대로 — 없는 계정 · 중지 · 오답 모두 해시 1회, 계정 열거 타이밍 불변) ·
  R2(낮음 · 재현 — 58회차 F1 덜 고침): 단건 경로는 '가장 늦은 수집 사본' 으로 고쳤지만 같은 보관소를 읽는 '지금 수집' 기준선(`setCollectBaseResolver`)은 첫 일치 그대로라,
  위임을 옮긴 뒤 중앙 재시작 직후 옛 엣지의 한 달 전 시각을 기준선으로 잡아 새 엣지가 **이미 보관 중인 스냅샷을 다시 보내기만 해도** 요청이 완료로 지워졌다(재인출 안전망까지 사라짐) →
  `edgeSanSwitchSnapshotFor` 로 · 스토리지 보관소(`central/storageEdge.js`)도 같은 꼴이라 함께(가장 늦은 collectedAt 사본의 엣지 시계 원본).
  변이 검증: R1 3/3 · R2 2/2 · 57 F1 재확인 2/2(수정 되돌림 · '못 읽은 등록부 미룸' 제거) · 58 F5 재확인 — 모듈 되돌림 4/4 + 행동 변이 6/6(보존본만 남음 → 해제 · 저장 거절 해제 · 읽기 오류 원본 이동, 매핑 · 임계값 · 알림).
  **반증했으나 결함 아님**: 57 F2 null 사유는 메일 KPI · 법인 표 · 엑셀 요약 · 그룹 표 · 웹 KPI 모두 '—' + 사유(0 · NaN 없음 — 텍스트 메일은 '—' 만) · 웹 단건(장비 · 풀) groupSummary 는 구성 변화 0 이라 예전과 같다 ·
  57 F1 은 등록부 파일 없음 → 읽음(마커) · 빈 파일 · 손상 · 읽기 오류 → 미룸(보존본만 남아도 미룸) · 데모 시드 마커와 충돌 없음 · 58 F1 은 수신 시각으로 자른 collectedAt 비교(엣지 시각 아님) · 시각 없는 사본은 짐 ·
  58 F2 접두는 실행 · 미리보기 · 엣지 위임(엣지 등록부 사본에 vfId 포함)이 같고 기록 · 대조 · inFlight 는 접두 없는 원문, 데모 장비는 vfId null ·
  58 F5 저장 거절은 400(409 아님) · 확정 라우트 게이트(admin + 전체 범위)는 쓰기 게이트와 같다 · 정상 상태 GET 은 loadError null/없음이라 배너 없음 ·
  56 F1 selectKeeping 은 새로 만들기(resetForm 'all') · 센터 삭제 뒤 저장(서버 `_clean_datacenter_id` 가 모르는 센터를 'all' 로)에서 엉뚱한 값을 굳히지 않는다 · 56 F4 는 정확 일치 'admin' 삭제만 ·
  56 F7 화면 · 복구는 불리언만 보낸다(사용자 CSV 가져오기 경로 없음) · 56 F8 정상 경로의 SPA 폴백은 그대로.
  **남긴 것 · 결정 필요**: 57 F1 은 **업그레이드 경계 1회**를 막지 못한다(추정 — 코드 판독): 지금까지 매 기동 PowerMax 0대였고 마지막 재시작 뒤 PowerMax 를 등록한 설치는 이 수정판으로 올라가는
  기동에서 그대로 지워진다(마커가 없고 장비가 있으므로) — 제안: 장비 `createdAt` 이 `migration:zero-capacity-rows-2541`(v2.541 부터 매 설치 기동에 무조건 남는 마커)의 `at` 보다 늦으면
  옛 기준 행이 있을 수 없으니 건너뛴다(삭제 경로라 사용자 판단) · `central/pduEdge.js` · `cvpEdge.js` 의 '지금 수집' 기준선 resolver 도 첫 일치(R2 와 같은 꼴 — 범위 밖 · cvp 는 60회차 진행 중이라 미수정.
  PDU 단건 라우트는 `allSnapshots()` 가 이미 최신 사본이라 해당 없음) ·
  56 F2 뒤 동시 로그인 PBKDF2 가 병렬로 돈다(잠금 직렬화가 사라짐 — 출발지 잠금은 요청 시작에서만 보므로 한 번에 몰아 보낸 시도 수는 예전과 같다, 속도만 빨라짐 — 기존 check-then-act) ·
  바로가기 PUT 의 `enabled` · `isFavorite` 도 `bool("false")`(56회차가 가져오기만 남김으로 적은 것과 같은 꼴 — viewer 도 쓸 수 있는 값이라 영향 작음).
  깊이 보지 못한 곳: 58 F2 의 실장비 `setcontext` 출력이 flowOutputIssue 를 건드리는지(수집기와 같은 접두라 추정 무해) · 56 화면(Chromium 미실행 — 코드 판독만) · 57 C1 의 실장비 빈 목록 응답 모양.
  - 작업 방식 교훈: 잠금 밖으로 옮긴 검증은 **검증 뒤 다시 잠금 안에서 그 사본이 아직 진실인지** 확인해야 한다(TOCTOU) · '하나를 고르는 함수' 를 만들면 `.find(` 뿐 아니라 for 루프 첫 return(기준선 resolver)도 스윕할 것.
  - **후속(메인 결정 반영 — 같은 회차)**: ① 57 F1 업그레이드 경계 — 장비 `createdAt` 이 `migration:zero-capacity-rows-2541` 의 `at`(once 마커라 **처음 기동 시각** — 두 번째 기동이 덮지 않음을 시험으로 고정)보다
    늦으면 지우지 않는다(`capacityBasisMigration.newBasisOnly` · `db.migrationMarker`). 등록 시각 없음 · 해석 불가 · 마커 없음 · 마커가 '지금'(덮이는 판본 가정)이면 예전처럼 지운다(삭제를 줄이는 방향만) ·
    대상이 모두 새 기준이면 1회 마커만. 남은 한계(추정): 엣지는 중앙 `createdAt`(중앙 시계)과 엣지 마커(엣지 시계)를 비교한다 — 엣지 시계가 크게 늦고 그 사이 v2.533 이하로 수집한 경우만 덜 지운다.
    ② `central/pduEdge.js` · `cvpEdge.js` '지금 수집' 기준선도 가장 늦은 수집 사본(R2 시험을 PDU · CVP 로 확장). ③ pyportal 바로가기 `enabled` · `isFavorite` — 불리언 · 0/1 · 'true'/'false'(대소문자 · 공백 무시)는
    그 뜻대로, 그 밖은 추가 · 수정 400 · null 은 '보내지 않음', 가져오기 · 저장 파일은 모르는 값을 예전 규칙 bool(값) 그대로(행을 버리면 다른 도구가 만든 파일의 링크를 조용히 잃는다 — 'false' 만 바로잡힘).
    변이 ① 3/3 · ② 2/2 · ③ 2/2(되돌림 · 가져오기 엄격화).

- **CVP · IPAM 2차(60회차 · `cvpIpamFullAudit60`)**: 확정 3(중간 2 · 낮음 1) · 추정 0 — 고친 것 F1(vCenter 별 스캔 대역 `ipam-vcenter-ranges.json` 손상이 표지 없이 빈 맵 → 옮기지 못한 대역의 중앙 주기 스캔이 조용히 멈추고
  다음 저장 한 번이 그 vCenter 하나만 든 파일을 만들었다 · v2.691 이전도 빈 목록으로 'done' 을 굳혔다 · `{"vcenters":null}` 은 그대로 캐시돼 저장이 TypeError — 25회차 F-4 의 형제:
  로드 오류 표지 · 서비스 점검 등재(확정 = 빈 맵) · 오류 중 저장 · 삭제 · CSV 적용 · 수동 옮기기/지우기 409 · 이전 보류 · 보존본을 되돌리면 mtime 으로 다시 읽어 풀림) ·
  F2(대역 용도 `ipam-subnet-notes.json` 손상 — 같은 판단, PUT /tools/ipam/subnet-note 409) ·
  F3(중복 IP 바로 알림이 상한 200 을 넘어 묶음 한 건이 되는 회차에 발생 중이던 IP 별 알림 키가 목록에서 빠져 **전부 '해소'** 로 기록됐다(중복은 그대로 — 해소 구독자에게도) → 그 회차엔 IP 별 키를 보류로 넘긴다).
  변이 6/6(rangeStore · subnetNotes · instantAlerts · vcRangeMigrate · centralIpam 409 · ipamExport 409). `audit2633` ① 등록 수 38 → 40.
  **남긴 것**: 25회차 남긴 것(IPMS 설정 · 대역 정책 손상 표지 · F-8 · E-2 · E-3 · E-4)과 27회차 D-7 은 코드가 그대로다(재확인만) ·
  공유(중앙) 토큰의 `/ip-scan-result` 는 본문 agent 이름마다 `reports` 항목이 생기고 상한이 없다(개별 토큰은 배정 범위로 막힌다 — cvpEdge 의 `admitAgent` 같은 상한이 없음, 고신뢰 자격증명 전제라 낮음) ·
  단건 PUT /tools/ipam/ip/:ip · bulk · annotation 의 손상 거절은 400(삭제 · CSV 는 409 — 화면은 둘 다 사유를 보인다, 상태 코드 불일치) ·
  VM DNS 정책(`vm-dns-policy.json`) 손상도 표지 없이 기본값(전체 교체 저장이라 부분 손실은 아니나 화면이 '설정 없음' 으로 보인다) ·
  vm-dns 서버 요약의 `owners`(그 DNS 주소를 쓰는 VM · 호스트 수)는 범위 밖 소유까지 센다(이름은 가림 — 개수만).
  깊이 보지 못한 곳: 웹 `CvpTool.jsx`(1,329줄) · `VmDnsTool.jsx` · `IpamCore.jsx` 화면 흐름(Chromium 미실행 — 화면 변경 없음) · `cvp/parse.js` · `client.js` 파서 · `ipam/ledger.js` · `scanStore.js` 본체 · 엣지 `cvp/push.js`.

- **서비스 모니터링 · 서버 집중 모니터링 2차(61회차 · `svcFocusFullAudit61`)**: 확정 3(중간 1 · 낮음 2) · 추정 2 — 고친 것
  F1(중간 · v3.11.0 부터 — 51 #2 묶음 전에도 같은 persist 로 썼다) 디스크 점검 결과 반영(DB await) 도중 포탈이 다시 시작되면 상태 파일에 남은 'ingesting' 이
  `jobExpired`(시한 없음) · 결과 받기(건너뜀) · 접수('busy')에서 그 서버의 점검을 **영원히** 막았다(재현: 48시간 뒤에도 busy — '보류에는 시한' 위반) →
  `load()` 가 'ingesting' 을 '실행 중' 으로 되돌리고 **다시 배달하지 않는다**(배달 횟수를 채움 — 엣지는 이미 실행을 끝냈다 · 다시 보내면 root 점검이 10분 간격 없이 한 번 더 돈다) ·
  ack 를 못 받은 엣지가 다시 보낸 결과는 반영 · 안 오면 보통 시한(seen)으로 'lost' · lost 기억의 'ingesting' 표지도 푼다 · 같은 프로세스의 반영 중에도 전체 시한(`JOB_MAX_MS`) ·
  F2(낮음) 성능점검 로그 현황(`csvlog.logStatus`) — 파일 하나의 stat 실패(끊긴 링크 · 권한)가 목록 전체를 비워 설정 화면 두 곳이 '파일 0개 · 0.0 MB' →
  그 파일만 뺌(정리 · 보유 범위와 같다) · 폴더 자체를 못 읽으면(ENOENT 밖) `filesUnreadable` · null — 화면은 '파일 목록을 읽지 못했습니다' ·
  F3(낮음) Monitoring 개요의 '만료 임박' 표(`dash.js certs`)가 낡음(stale) · 무보고 엣지(unknown) 행의 옛 'D-n' 을 지금 남은 일수처럼 실었다 → 지금 결과(ok · warn · bad)만(느린 TOP · 연속 실패와 같은 규칙).
  변이 7/7(F1 4 · F2 2 · F3 1).
  **남긴 것**: (추정 · 미재현) 로그 라이터가 재시작 뒤 같은 구간의 가득 찬 분할 파일(p01 · p02 …)마다 묶음 한 번씩을 덧붙인 뒤에야 열린 파트에 닿는다(파일이 maxFileMB 를 조금 넘고 파일 사이 행 순서가 섞임 — 분석은 행 시각으로 묶어 영향 없음) ·
  (추정) `logDir()` 의 mkdir 이 던지면(경로 부모가 파일 · 권한) GET `/svcmon/log` 가 500 이라 그 설정을 고칠 화면이 열리지 않는다(저장은 쓰기 시험을 거쳐 평소에는 닿지 않음) ·
  반영 중(짧은 창) 작업이 화면에 '차례를 기다림 · 엣지에 보냄' 으로 보인다(문구 없음 — 개선 제안).
  26 · 28 · 30회차 svcmon 남긴 것(J1 · F7 · F8 · F9 · F14 · N-4 · P-1 · P-2 · I · L)과 29 · 30회차 focusmon 남긴 것(E1 · 고아 수집 정의 · queueJson · K · 보류 문구 · 데모 종료 제한)은 그 코드가 30회차 뒤 바뀌지 않아 그대로다.
  51 #2 `inPersistBatch` 는 맞다(동기 구간만 묶음 · 예외에도 finally 에서 한 번 쓰기 · 손상 파일 처리는 예전과 같음 — 위 F1 은 그 한 번의 쓰기가 남기는 'ingesting' 이 원인이고 묶음 전부터 있었다).
  깊이 보지 못한 곳: svcmon `templates.js` · `settingsSync.js` 적용 · `genspec.js` · `trial.js` 엣지 판정(앞 회차 반증 다수) · focusmon `query.js` · `rollup.js` · `rates.js` · `parse.js` · 엣지 워커 `focusMonWorker.js` 전체 · 웹 FocusMonTool 화면 대부분 · 실서버(RHEL 7.8 · 실 엣지) 미확인.

- **60 · 61회차 수정 반증(62회차 · `rebut62`)**: 확정 5(낮음 5) · 추정 1 · 시험 보강 1 — 수정 자체는 유지(60 F1 · F2 · F3 · 61 F1 · F2 · F3 모두 반증 실패)이고 덜 고친 형제 5건을 고쳤다.
  고친 것 F1(60 F3 의 형제 — 재현: 305개 중 5개) '대역 가득 참' 바로 알림이 상한 300 꼬리를 `slice` 로 버려 순서가 밀린 발생 중 키가 해소로 기록 · 발송됐다 → `alerts.js holdTail`(다른 상한 목록과 같은 보류) ·
  F2(61 F3 의 형제 — 재현) 베어메탈 상태 칸 '인증서'(`bmusage/health.js certForServer`)가 꺼진 점검 · 낡은 결과의 옛 'D-n' 을 지금 값으로 썼다(40일 전 'D-35' — 지금은 만료 — 가 '정상') →
  `certSource` 가 svcmon 판정 코어 `testState` 를 함께 주고 꺼진 점검은 세지 않음 · 낡음 · 대기는 남은 일수로 쓰지 않음(전부면 '못 읽음') ·
  F3(61 F2 의 형제 — 재현 ENOTDIR) 로그 디렉터리를 만들 수 없으면(부모 권한 · 떨어진 마운트 · 경로 중간이 파일) `logStatus` 가 던져 GET /svcmon/log 500 — 설정 화면 두 곳이 오류 상자만 그려 그 경로를 고칠 수 없었다 →
  `logsettings.logDirPath`(만들지 않음)로 경로를 보이고 `filesUnreadable` ·
  F4(60 F1 · F2 가 새로 단 로드 오류 — 재현 EISDIR) 읽기 오류(EACCES · EISDIR)를 손상과 같이 다뤄 원본을 보존본으로 치우고 '확정(빈 맵으로 덮기)' 을 열었다 → 20회차 반증 F4 규약(`readError` — 옮기지 않음 · 확정 불가) ·
  F5(60 F1 덜 고침) vCenter 별 대역 CSV 가져오기 미리보기(dryRun)가 못 읽은 파일을 빈 맵으로 보고 전부 '추가' 라 했다 → 미리보기도 409.
  시험 보강: 60 F1 · F2 의 '재시작 뒤(보존본만 있음)' 경로 — `read()` · `load()` 의 `missing()` 을 지워도 60회차 시험이 모두 통과했다(같은 프로세스의 corrupt() 만 봤다) → R1 로 고정.
  개선: 두 파일의 서비스 점검 이름에 확정 결과(남은 vCenter 별 대역 · 대역 용도가 모두 비워짐)를 밝혔다.
  반증 결과(수정 유지): 60 F1 — 두 파일은 엣지 배포 · 중앙→엣지 동기화 경로가 없다(가져오는 곳 vcRangeMigrate · netmap · scanPoller · 라우트뿐) · 보존본을 되돌리면 손상 뒤 cacheMtime 이 0(파일 없음)이라 같은 mtime 해상도 문제 없음 · 확정 뒤 저장 열림 · 409 는 화면 두 곳이 사유를 보인다(putJson 이 409 본문을 돌려준다) ·
  60 F3 — 보류는 지금 중복인 키만이라 상한 아래로 내려오면 그 회차에 정상 해소 · 엔진 `HELD_MAX_MS`(6시간)가 시한 · 61 F1 — 엣지는 ack 받은 결과만 지우고 보관 1시간 < lost 기억 2시간 · 긴 중단(10분) 뒤 다시 온 결과는 lost 기억으로 반영되고 한 번 더 와도 두 번 반영하지 않는다(재현 스크립트) ·
  JOB_MAX_MS 는 요청 시각 기준이라 반영 중 작업을 lost 로 옮기는 것은 12시간 경계의 몇 초 창뿐이며 그때도 반영은 lost 기억으로 끝나고 DB 는 INSERT OR REPLACE(같은 결과 두 번 반영 무해) · 61 F2 — 소비처는 설정 화면 두 곳뿐(둘 다 표지 먼저) · 61 F3 — 개요 밖 소비처는 bmusage 하나(F2 로 고침).
  변이: 원 수정 재확인 61 F1 4/4 · 60 5건 중 4 잡힘 · 1 생존(missing — R1 로 보강) · 새 시험 9/9.
  **남긴 것**: 손상 중 GET /tools/ipam/vc-ranges · CSV 내보내기 · 이전 화면의 '남은 대역' 이 빈 목록(표지 없음 — 25회차 메모 · 예약 GET 도 같다. 저장하면 409 사유로 알게 된다) ·
  25회차 `annotations.js` · `overrides.js` 도 읽기 오류를 손상으로 다룬다(같은 꼴 — 이번 범위 밖) · 읽기 오류 뒤 권한을 고쳐도 mtime 이 그대로라 재시작 전까지 오류가 남는다(사유 문구가 재시작을 안내 — 의도와 같음) ·
  중복 IP 가 6시간 넘게 200개를 넘으면 IP 별 알림은 알림 없이 끝나고(엔진 보류 시한) 200 아래로 내려오면 새 발생으로 다시 나간다 · '__many__' 해소 알림이 199개가 남은 채 나간다(묶음 설계 — 문구 · 정책은 결정 필요) ·
  (추정 · 미재현 — root 컨테이너) 로그 폴더가 읽기만 되고 들어가기(x)가 막히면 파일마다 stat 이 실패해 여전히 '0개' 로 보인다(부분 합 표지 없음) · `/log/prune` · `/log/windows` 는 logDir() 실패 때 여전히 500(동작 요청이라 오류로 남김).
  깊이 보지 못한 곳: 웹 화면(Chromium 미실행 — 화면 변경 없음) · 알림 엔진 `refreshState` 종단(evaluate 의 목록 · 보류까지만 시험) · 실제 EACCES(컨테이너가 root 라 EISDIR 로 대신) · focusmon 엣지 워커 전체.

- **토폴로지 · 지도 계열 1차(63회차 · `server/test/topoMapAudit63.test.js`)**: 확정 5(높음 2 · 중간 2 · 낮음 1) · 추정 0 — 고친 것
  F1(높음) `relaytopo/store.js` IRS 는 중계 엣지(Edge host:중계 포트)로 접속하는데(`ops.js resolveNodeAccess`) 저장 비밀 이월은 IRS 자기 IP 만 비교했다 — Edge publicIp 만 다른 호스트로 바꿔 저장하면
  IRS SSH 비밀번호가 그 호스트로 나갔다(재현: host=새 Edge 주소 · creds.password=IRS 비밀번호). `normNode` 에 `viaMoved`(같은 사이트 Edge host 변경) · `mergeImport` 의 IRS 도 같은 규칙 · 폐기 목록에 `<DC> IRS(Edge 주소 변경 — IRS 는 Edge 경유)` ·
  F2(높음) `relaytopo/store.js mergeImport` 표/CSV 가져오기로 Main host 가 바뀌어도 현재 Main ssh(비밀 포함)를 입력에 펼쳐 실어, `normalizeTopology` 가 host 변경을 알아도 '입력의 비밀' 로 받아 새 host 로 보냈다
  (재현 — 사이트 노드 S1(v2.435)의 형제. 'Main 도 같은 규칙' 시험은 저장 경로만 봤다) — host 가 바뀌면 비밀을 빼고 싣는다 · Main 폐기도 `secretsDropped:['Main']` 로 알린다(저장 · 가져오기) ·
  F3(중간) `relaytopo/ops.js` 사이트 요약 `summary.bad` 가 IRS 접속 실패를 세지 않아(irsIssues 는 IRS 에 들어갔을 때만 생긴다) IRS SSH 가 실패해도 사이트 배지 '모두 정상' · KPI '문제 없음' — 순수 `siteSummary` 로 떼어 IRS 실패 1건을 센다 ·
  F4(낮음) `routes/api/relaytopo.js RE_DC` 저장은 공백 · '/' 가 든 사이트 이름을 받는데 사이트별 가져오기 · 적용(검증 포함) · SSH 테스트는 400 '잘못된 사이트 이름'(재현 — 전체 가져오기 · 미리보기만 됐다) —
  저장과 같은 기준(제어 문자만 거부 · 40자)으로. 이름은 사이트 조회에만 쓰이고 셸 · 경로에 들어가지 않는다(확인) ·
  F5(중간) `commmap/build.js aliasMap` · `dataflow/build.js` 등록부 이름 접기가 한 루프에서 표시 이름을 덮어써, 다른 엣지의 표시 이름이 이 엣지 id 와 같으면 이 엣지의 push · pull 기록 · 위임 자원이 그 엣지로 접혔다
  (재현: 'seoul' 의 push 로 'seoul-2' 가 정상, 'seoul' 은 기록 없음 — 세 지도 공통) — id 를 먼저 다 넣고 표시 이름은 빈 칸에만.
  개선: `ops.js exitCodeOf` — `haproxy -c … ; echo rc=$?` 의 종료 코드를 **끝의** rc= 로만 읽는다(예전 첫 일치는 오류 문구가 되읊은 'rc=0' 을 통과로 읽을 수 있었다 — 실제 haproxy 로는 재현 못 함, 방어) ·
  웹 `RelayTopoTool.jsx` 가린 판본 노드 접속 칸 ':0' → '(주소 가림)', 비어 있는 haproxy.cfg 전문 접기 숨김. 변이 9/9(F1 3 · F2 2 · F3 1 · F4 1 · F5 2).
  **남긴 것**: `routes/api/portalCheck.js:117 · 209` 에 같은 꼴의 이름 접기(범위 밖 — 포탈 점검) · 결정 필요 ① 중계 없이 IRS 에 직접 닿는 구성에서 IRS 자신을 가리키는 배포 대상 자격증명도 거부된다
  (`resolveNodeAccess` 가 IRS 는 '중계 엣지 = 배포 대상' 만 허용 — 넓히면 보안 경계 변경) ② 비관리자 토폴로지 판본의 사이트 `note`(자유 문구 200자)는 가리지 않는다(주소를 적어 두면 보인다)
  ③ 통신 지도 머리말 '모두 pull·push 가 정상' 은 한 방향 기록 없음(info — pull-none · push-none)도 정상에 넣는다(설계상 정상 판정 — 문구만 조정할지).
  깊이 보지 못한 곳: `servicemap/**` · `routes/api/svcInventory.js`(5 · 6 · 7차 전용 검토가 있어 저장소 load/flush · 범위 응답 필드만 훑었다 — 새 결함 없음) · `relayTopoLayout.js` 3D 그래픽 · 웹 지도 3화면 레이아웃(Chromium 미실행 — 화면 변경은 문구 2곳뿐) · 실제 SSH/haproxy 적용 경로.

- **운영 작업 계열 1차 — 원격 명령(rma) · 호스트 접근 제어(hostaccess) · SSH 공용 접속(sshaccess)(64회차 · `opsAccessAudit64`)**: 확정 7(높음 1 · 중간 4 · 낮음 2) · 추정 0 — 고친 것
  **F1(높음)** RMA `http-request` 프리셋의 본문이 curl `--data` 로 가 **'@경로' 면 그 파일을 읽어 보냈다** — 본문 '@/etc/vmware-portal/portal.env' 하나로 엣지 토큰 · 비밀이 아무 URL 로 나갔다(자유 명령 opt-in 없이 · '파일 내용을 읽는 프리셋 금지' 우회 — 로컬 HTTP 수신기로 재현). 파라미터 표지 `noLeadingAt` 로 선행 '@' 거부(중앙 · 엣지 같은 `buildCommand` — 옛 엣지도 중앙 검증에서 막힌다 · `--data-raw` 는 curl 7.43 미만에 없어 쓰지 않음) ·
  **F2(중간)** 호스트 접근 되돌림의 `--reload` 가 실패하면 pending 을 먼저 지워 **다시 시도하지 않았다**(자동 · 기동 · 수동 모두 — 확정 안 한 SSH 차단 등 런타임 규칙이 다음 reload · 재부팅까지 남는다 — 가짜 실행기로 재현). reload 성공 때만 pending 을 지우고, 실패면 `revertError` 를 남겨 15초→최대 5분 간격으로 다시 되돌린다(수동 실패도 자동 되돌림 타이머를 잃지 않게) · 화면 배너가 실패 사실을 말한다 ·
  **F3(중간)** RMA '접속 허용 IP' 가 `rma-poll` 에만 걸려 **`rma-credential`(평문 계정 브로커)** · `rma-result` 는 목록 밖 출처에서도 통했다 — 세 엔드포인트가 같은 판정 하나(`rmaSourceDenied`) · 엣지 로그가 403 사유를 그대로 적는다 ·
  **F5(중간)** `TRUST_PROXY` 뒤에서 웹 허용목록 자기 잠금 검사가 X-Forwarded-For 의 사람 주소만 봐 **방화벽이 실제로 보는 프록시 주소**가 목록 밖인 채 통과했다(적용 즉시 프록시를 거친 접속 전부 차단 — 확정 기한까지 · 계획 단계 재현). TCP 상대 주소(루프백 제외)도 대조해 오류 · 목록 안이면 '사람 주소로 못 거른다' 경고 ·
  **F4(낮음)** 점검 `process` 의 이름이 argv(`pgrep -c -f <name>`)로 가는데 선행 '-' 를 막지 않았다(명령 프리셋 규약과 불일치 — 실제 피해 경로는 찾지 못함: '=' 가 막혀 `--pidfile=` 불가) — `noLeadingDash` · **F6(낮음)** `signing.js` 머리말이 '관리자 세션이 탈취돼도 비밀번호를 아는 사람만 명령을 보낸다' 고 했지만 중앙이 비밀번호를 저장해 **자동 서명**한다 — 문구 정정(무엇을 막고 무엇을 못 막는지).
  개선: 엣지가 서명 잡의 **같은 reqId 재전송**을 거부(±10분 창 안 재실행 차단 · 프로세스 메모리 · 2×SKEW 뒤 정리 · 상한 5000). 변이 11/11.
  **남긴 것(결정 필요)**: **F7(중간 · 재현)** 중앙이 내려주는 점검 스케줄은 서명이 없다 — `RMA_PASSWORD` + `RMA_ALLOW_CUSTOM` 엣지에서 서명 없는 잡은 거부되는데 스케줄의 `script` 점검(셸)은 실행됐다(`ssh` 점검도 같은 길). 제안: 중앙이 script · ssh 항목에 HMAC(법인 비밀번호 · 시각 없음)을 달고 비밀번호가 있는 엣지는 서명 없는 그 두 점검을 'unknown' 으로 — 호환(중앙 먼저 업그레이드) · 기존 엣지 동작 변화가 있어 사용자 결정 ·
  원격 명령 실행(`/tools/rma/run` — 자유 명령 · 서비스 제어 · 저장 계정 ssh-exec)이 admin + 전체 범위만 요구한다(호스트 접근 · SSH 공용 접속은 소유자 등급 + OTP) — 등급 정책 결정 · 재전송 거부는 프로세스 메모리라 재시작 · 다른 인스턴스는 막지 않는다 ·
  `rma-agents.json` · `rma-settings.json` 은 읽기 오류(EMFILE 등)도 손상으로 보고 옮긴다(공용 preserveCorrupt 규약 — 비밀번호가 사라지면 엣지가 무서명 잡을 거부하는 쪽으로 닫힌다) · rma-poll 출처는 `socket.remoteAddress`(프록시 뒤면 프록시 주소 — 설계).
  깊이 보지 못한 곳: sshaccess(state · check · usage · installed — 3.9.0 5축 점검 · 반증 D1~D11 기록에 기대 · inbox · authorizedKeys · chooseServerKey · readInstalledKeys 만 읽음) · rma `deploy.js` 원격 경로 재검증 · `schedules.js` 배정 · 웹 `RemoteCommand.jsx` 전체(실행 폴링만) · hostaccess 의 IPv6 추가 규칙(소스 없는 extra 규칙은 ipv4 만 만든다 — 사실 확인만) · 화면 변경(배너 한 줄)은 Chromium 미확인.

- **엣지 위임 계열 1차 — VM 복제 · 전송 속도 · 통신 점검 · 포탈 점검(65회차 · `edgeDelegAudit65`)**: 확정 3(중간 1 · 낮음 2) · 추정 0 — 고친 것
  F1(중간) 통신 점검 메인 `GET /tools/link-check` 가 엣지 보고를 링크 from(등록부 이름) **표기 그대로** 찾았다 — 보고는 인증된 토큰의 agent 표기로 저장되고
  수신 · 링크 배정 · 버전 대조는 전부 대소문자 무시라, 등록부 'Edge-KR' · 토큰 'edge-kr' 이면 보고가 와도 행의 `edgeReport` 가 null 이었다(잴 링크 0개 note ·
  '중앙에서 꺼짐' 을 화면이 '보고 없음(대기 초과)' 로 말함 · 측정 행은 '엣지 보고 없음 · 마지막 값' 경로). 소문자 맵으로 조회(`routes/api/linkCheck.js`) ·
  F2(낮음) `putEdgeLinkReport` 가 한 보고 안의 **같은 링크 id 를 여러 번** 받았다 — ts 만 다르면 INSERT OR IGNORE 를 지나 표본 · 일 롤업 n · 실패 수가 그만큼 부풀었다
  (재현: 같은 id 3건 → stored 3 · 롤업 n 3). 첫 건만 받고 나머지는 rejected 로 센다(`central/linkCheckEdge.js` — 엣지 워커는 링크마다 한 번만 싣는다) ·
  F3(낮음) VM 백업 잡 저장 `POST /tools/vm-clone/jobs` 가 본문의 `demo:true` 를 새 잡에 받았다 — 데모 표지는 데모 시드(store.saveJob 직접)만 세우는 내부 표지인데,
  붙으면 실행기 'demo-job' 건너뜀 · 위임 동기화 제외 · RPO 판정 제외라 화면에는 켜진 잡인데 백업도 RPO 경보도 없는 잡이 API 한 번으로 생겼다. 라우트가 표지를 버린다
  (`routes/api/vmClone.js` — 데모 시드 경로는 그대로). 변이 3/3. 관련 기존 테스트 17파일 전부 통과.
  **남긴 것**: ① `assignedEdgeLinkIds` 는 수집 서버 등록부가 손상이면 `loadCollectors()` 의 빈 목록으로 '배정 0' 을 만든다(주석은 '못 읽으면 null') — 같은 상태에서
  `/link-check-config` 가 503 이라 엣지가 보고하지 않아 지금 영향은 없다(추정 — 판정은 `registryLoadError()` 로 null 을 돌려주는 쪽이 맞다) ② `vmclone/nfsDs.js load` 는
  읽기 오류(EACCES · EIO)도 손상으로 보고 `preserveCorrupt` 로 옮긴 뒤 빈 목록에서 시작한다 — 다음 정의 추가가 빈 목록으로 덮는다(보존본은 남음 · 표시용 정의라 낮음 —
  xferspeed 설정처럼 '못 읽음 ≠ 손상' 분리 제안) ③ `edgeTsToCentral` 은 아주 오래된 엣지 ts(나이 수년)도 받는다 — 그 엣지 자기 링크만이라 자해에 그친다.
  깊이 보지 못한 곳: 웹 화면(VmClone* · XferSpeedTool · LinkCheck · PortalCheck · SettingsCheckPanel)과 텍스트 헬퍼 · `vmclone/{vsphere,notify}.js` ·
  `linkcheck/{protocols,settingsLinks,settingsRun}.js` · `xferspeed/{db,schedule}.js` · `portalcheck/{archScan,invScan,commonCatalog}.js`(생성물 대조) — 모두 이전 릴리스 회귀
  테스트가 촘촘한 영역이라 위험 큰 경로(쓰기 라우트 · 엣지 수신 · 위임 작업 등록부 · 실행기 보존정책)를 먼저 봤다.

- **63 · 64 · 65회차 수정 반증(66회차 · `rebut66`)**: 확정 3(높음 1 · 중간 2) · 추정 1 — 고친 것
  **R1(높음 · 63 F1 덜 고침)** `relaytopo/store.js` IRS 의 **접속 경로**(중계 엣지 경유 ↔ IRS 주소 직접)도 접속처인데 63 F1 은 Edge 주소 변경만 봤다 — 주소는 그대로 두고 IRS SSH 포트만 2222 로(또는 중계 ssh 서비스를 끄고) 저장하면
  경로가 'Edge:4067' 에서 'IRS 사설 주소:2222'(중앙 망에서는 다른 장비일 수 있다)로 바뀌는데 IRS 비밀번호를 그대로 이었다(재현: resolveNodeAccess host=192.168.31.11 · creds.password=IRS-PW). 저장(normalizeTopology) · 가져오기(mergeImport — 병합 입력에 비밀을 싣지 않음) 양쪽이
  접속 판정과 같은 함수(`irsRelayService` · `irsAccessHost` — ops.js resolveNodeAccess 도 이것을 쓴다)로 '실제로 닿는 host' 를 비교해 바뀌면 버리고 `secretsDropped` 에 'IRS(접속 경로 변경 …)' 로 알린다(같은 host 의 포트만 바뀐 것은 다른 노드처럼 잇는다) ·
  가져오기 병합은 host 가 바뀌어도 비밀만 빼고 포트 · 계정은 잇는다(Main 과 같은 규칙 — 예전에는 ssh 를 통째로 버려 포트가 22 로 돌아갔다) ·
  **R2(중간 · 63 '남긴 것' 확인)** `routes/api/portalCheck.js` 꺼진 수집 서버의 id 가 다른 켜진 항목의 표시 이름과 같으면 ① 그 행이 '활성' 으로 판정되고 ② 프로브 토큰 조회가 꺼진 항목을 건너뛰어 그 이름 칸에 **남의 수집 토큰**을 넣어,
  꺼진 엣지의 주소로 남의 토큰이 X-Collector-Token 에 실려 나갔다(재현 — 로컬 수신기에 'B…' 도착) ③ 이름 접기(collectorAlias)도 한 루프 덮어쓰기(63 F5 와 같은 꼴 — 등록부 출처가 남의 행으로 접힘). id 먼저 · 꺼진 id 도 자리를 잡는다(토큰 빈 값) ·
  **R3(중간 · 65 F1 형제)** `commmap/build.js` 통신 지도가 엣지 링크 보고를 표기 그대로(`edgeReports[linkFrom] || [id]`) 찾아 토큰 agent 와 등록부 이름이 대소문자만 달라도 reportAt · reportVersion 이 null — 다른 통계처럼 id 로 접는다(늦은 보고가 이긴다).
  개선: 중계 토폴로지 가져오기 **미리보기**도 `secretsDropped` 를 싣고 화면이 '저장하면 … 폐기되는 곳' 을 말한다(예전에는 적용 뒤에야 알았다) · 폐기 문구 '주소가 바뀌어' → '접속처(주소 · 경로)가 바뀌어'.
  변이: 63 F1(저장 · 가져오기)은 R1 과 겹쳐 단독 되돌림은 살아남고 R1 과 함께 되돌리면 잡힌다(2/2) · 63 F2 2/2 · 64 F1 · F2 · F3(2) · F5 · 재전송 6/6 · R1 2/2 · R2 3/3(토큰 조회 단독은 꺼짐 판정과 겹쳐 함께 되돌릴 때 잡힘) · R3 1/1.
  확인만(결함 없음): 63 F4 사이트 이름은 조회 · 감사 대상 · 메시지 · haproxy 관리 블록 **주석**에만 들어간다(셸 · 경로 · 파일 이름 없음) · 63 `exitCodeOf` 끝 rc= 는 `rc=0rc=1` 같은 붙은 출력도 1 · 63 F3 `siteSummary` 소비처(화면 배지 · KPI · 메시지) 문구와 맞음 ·
  65 F3 demo 표지는 수정 경로(saveJob 이 기존 값 유지) · 위임 동기화(normalizeJobDef 가 demo 를 싣지 않음)로 들어오지 않는다 · 64 F1 은 trim 뒤 검사라 앞 공백이 우회하지 못하고 U+200B 앞붙임은 curl 이 글자 그대로 보낸다 · URL 은 http(s) 만(file:// · 글롭 · userinfo 불가) ·
  다른 인수는 공용 선행 '-' 차단 · 64 F3 는 예전 rma-poll 과 같은 판정(목록 비면 허용) · 64 재전송 거부는 reqId 가 서명 대상이고 중앙 MAX_CLAIMS=1 이라 정상 재전달 경로가 없다 · 64 F5 루프백 · ::ffff: · 직접 접속에 오탐 없음(재현 확인).
  **남긴 것(결정 필요)**: ① `collector/registry.js findCollectorByName` 은 id · 이름을 한 번에 찾아 **목록 순서**로 답한다 — 다른 항목의 표시 이름이 이 id 와 같고 그 항목이 앞에 있으면 토큰 점검 엣지 인출 · 엣지 로그 등이 남의 엣지에서 당긴다(재현).
  id 먼저로 바꾸면 `bmusage/targets.js agentNameClash` 가 이 순서 규칙에 맞춰 설계돼 있어(`bmRemoteDelegate2961` 재확인 R1 이 고정) 함께 바꿔야 한다 — 시도했다 되돌림 ·
  ② (추정 · 낮음) 64 F5 는 같은 호스트의 루프백이 아닌 프록시(예: 도커 브리지 172.17.0.1)를 '허용목록 밖 프록시' 오류로 막는다 — 그 인터페이스가 다른 존이면 방화벽이 거르지 않으므로 오탐(허용목록에 넣으면 진행됨 · 호스트 자기 주소 제외 제안) ·
  ③ 64 F2 재시도는 시한 없이 최대 5분 간격으로 계속된다(firewalld 가 멈춰 있으면 pending 이 남아 새 적용도 막힌다 — firewalld 가 살아나면 reload 로 풀림) · 확정으로 끝나면 실패 연속 수가 0 으로 돌아가지 않아 다음 첫 재시도 간격이 길어진다(사소).
  깊이 보지 못한 곳: sshaccess(64 커밋이 바꾸지 않음) · 웹 화면 Chromium 미실행(문구 두 줄) · 64 F7(스케줄 무서명)은 64 의 결정 필요 그대로.

- **외부 API · 사용자 콘텐츠 1차(67회차 · `contentApiAudit67`)**: 확정 4(높음 0 · 중간 0 · 낮음 4) · 추정 0 · 개선 3 — 범위: 공개 API(publicapi · routes/publicApi.js · admin/apiKeys) · LLM(llm/* · /search/nl · /insights/chatops · admin LLM 설정 · Ollama 설치) · 첨부(attach · routes/api/attach.js · AttachBox) · 이슈(routes/api/issues.js · issues/* 일부) · 위키(routes/api/wiki.js · wiki/* · 웹 markdown.js · MdView · wikiExport).
  고친 것 **F1**(재현) 위키 사용자 상태 표(`wiki/userState.js`)가 `{}` 라 로컬 계정 ID 규칙(`[A-Za-z0-9._@-]{2,64}`)이 받는 `constructor` · `toString` · `valueOf` · `__proto__` 계정은
  `users[name]` 이 Object 함수 · Object.prototype 을 돌려줘 문서 열기(GET /wiki/pages/:id) · 대문 · 즐겨찾기가 TypeError 500 — 프로토타입 없는 표 + `Object.hasOwn` 조회(파일 왕복 포함) ·
  **F2**(재현) GET /issues/versions 의 버전 → 개수 표가 `{}` 라 VERSION_RE 가 받는 `constructor` · `toString` 버전이 응답에서 빠지고 전역 `Object.total` · `Object.prototype.toString.total` 이 NaN 으로 붙었다 — 같은 처방 ·
  **F3**(재현) OpenAPI 가 `/san-storage/arrays` · `/san-storage/check` 의 `data` 를 객체 하나로 선언(실제 응답과 docs/API-PUBLIC.md 는 배열) — 목록 여부를 필드 이름(id · deviceId · partKey)으로 추측했다.
  모든 공개 경로에 `list` 를 명시하고 시험이 핸들러의 `project`/`projectAll` 과 대조 · **F4**(재현) Ollama 오프라인 설치가 검증(`checkOllamaArchive`)은 zstd(.tar.zst)를 받고 압축 해제는 `tar -xzf`(gzip 강제)라
  zstd 파일은 언제나 'not in gzip format' — `ollamaExtractCmd` 가 `tar -xf`(GNU tar 서명 자동 판별 · 경로 형식 검사)이고 시험이 실제 tar 로 gzip · zstd 를 푼다.
  개선: LLM 설정 저장 형식 검사(`enabled` 불리언 — 문자열 "false" 가 저장되면 자연어 검색 · ChatOps 는 켜짐, 설정 현황은 `=== true` 로 꺼짐으로 갈렸다 · 모델 이름 공백 없는 200자) ·
  Ollama 받을 모델 이름 정리 `ollamaModelName`(문자열만 · 앞 '-' 제거 — `ollama pull --insecure` 차단 · 받은 이름 = 저장 이름) · 자연어 검색 결과 상한 `nlResultLimit`(LLM 이 준 음수 limit 가 `slice(0,-n)` 으로 뒤에서 잘랐다 — 가짜 Ollama 왕복 시험).
  변이 6/6. 확인만 하고 고치지 않은 것(결함 아님): 공개 API 키 인증(sha256 + timingSafeEqual · 평문 미저장 · 지문만 감사 · 1분 요약 · 합성 viewer · `Cache-Control: no-store` · 미선언 경로 404 · 상태변경 0) ·
  범위(`scopedVcenterIds` 재사용 · requiresFullScope 게이트 · scope-empty 403 · 비-admin 가림 함수 공유) · 첨부(무작위 hex 본체 이름 · 확장자 화이트리스트 — svg · html 없음 · 그림은 첫 바이트 확인 뒤에만 inline ·
  attachment + nosniff + CSP sandbox · 본문 받기 전 주인 · 쓰기 범위 확인 · 내려받기는 `<a download>` blob) · 위키 마크다운(HTML 미해석 · 링크 http(s)/#//mailto · 그림 같은 출처/data:image · 바로 가기 href 화이트리스트) ·
  메일 제목 headerSafeText · 본문 esc · 채팅 chatSafe · CSV 수식 가드.
  **남긴 것**: ① 공개 API 500 응답의 `reason` 에 내부 예외 문구(최대 200자 — SQLite · TypeError 원문)가 외부 포탈로 나간다 — 일반 문구 + 서버 로그로 바꿀지 결정 필요(오류 계약 변경) ·
  ② 자연어 검색 · ChatOps 의 LLM 호출에 동시 상한이 없다(로그인 사용자 · insights 권한이면 요청마다 Ollama 생성 1건, 시한까지 잡힌다 — 제안) · ③ GET /admin/llm-config 는 범위 관리자에게도 200(audit2611b 가 의도로 고정 — 비밀 없음) ·
  ④ 첨부 `filename*` 이 `encodeURIComponent` 라 `'` `(` `)` 가 RFC 5987 attr-char 밖이다(포탈 화면의 dispositionName 은 읽는다 — 브라우저 직접 열기 경로 없음) ·
  ⑤ sla.js `byVcenter` · autoCreate `vcCtx` 등 남은 `{}` 표는 키가 관리자 입력 · 형식 검사된 vCenter id 라 이번에는 고치지 않았다(같은 처방이 필요하면 별건) ·
  ⑥ docs/API.md(줄 번호 — routes/api/issues.js +2줄 포함) · docs/ARCHITECTURE.md(줄 수) 생성물이 다른 그룹 변경과 함께 낡았다 — 메인 재생성(`apiDoc2563` 2건 · `audit2613h` 1건 실패 원인).
  깊이 보지 못한 곳: issues/store.js(1.5천 줄) 중 sla · sprint 보드 · 활동 피드 · 일괄 편집 세부 · notify.js 주간 필터 메일 · alertIssues · autoCreate 판정 세부(v2.875 · v2.904 · v2.932 점검분 — 이번에는 표 키 · 범위 · 정규식만 훑었다) ·
  웹 Issues*.jsx · Wiki.jsx 화면 동작(Chromium 미실행 — 화면 변경 없음) · 실제 Ollama · 실 zstd 바이너리 대상 설치(가짜 zstd · 로컬 tar 로만 확인).

- **게스트 디스크 계열 1차 — diskbad · guestdisk · guestpart · dirusage · storpath(68회차 · `guestDiskAudit68`)**: 확정 4(중간 2 · 낮음 2) · 추정 1 — 3건 고침, 1건 결정 필요.
  F2(중간) 게스트 디스크 VM 상세(`guestdisk/service.js vmDetail`)가 **최근 수집에서 여유 공간을 보고하지 않은 파티션**(part_latest unknown=1)의 마지막 값을 최근 수집 시각까지
  평탄선으로 이어 '축소 후보(사용량 평탄)'(safe)로 권했다(재현: 20일 전 D: 10/100 GB → 어제 수집 D: 값 모름 → 19일 평탄 · 여유 90 GB · 축소 후보) — v2.591 R-G1(제거된 파티션)과 같은 꼴.
  이제 그 파티션은 끝점을 잇지 않고 `unknownNow` · 여유 null · '값 모름 — 회수 판단 안 함' 이고, 이름 없이 개수만 온 부분 합(구버전 엣지)이면 어느 파티션도 잇지 않으며,
  VM 합계도 최근 행이 부분 합(partial)이면 잇지 않는다(값을 읽은 C: 는 예전 그대로 평탄 · 축소 후보) ·
  F1(낮음) ESXi 경로 표본 이력(`storpath/history.js recordHosts`)이 `Number(sp.at)` 로 엣지 정제의 at:null 을 0(1970년) 표본으로 넣어 기간 모를 때 가중치에 섞였다 → `numOrNull` + 양수만 ·
  F3(낮음) du 파서(`dirusage/scan.js parseDuOutput`)가 빈 바이트 칸을 `Number('')===0` 으로 '0 바이트 폴더' 로 읽고, 빈 루트 행이면 합계 0 이 exit 1 의 '루트 합계 있음'(judgeDuResult)으로 통과했다
  (1e3 · 0x10 · 12.5 도 바이트로 받음) → 십진 정수(16자리 이하)만 값, 나머지는 skipped 로 센다.
  변이 검증 4/4(F1 1 · F2 2 · F3 1).
  **결정 필요**: D1(중간) 게스트 파티션 판정 단위 'vm'(`guestpart/rules.js evaluate`)은 값 모름 파티션이 있는 VM 을 **아는 파티션만의 부분 합**으로 초과 · 정상 판정한다
  (재현: C: 9/10 + D: 값 모름 → 90% 초과 · C: 10/100 + D: 값 모름 → 10% 정상) — 머리말 · storage.md 의 의도('값을 아는 파티션 합계')라 고치지 않았다.
  루트 규칙('부분 합은 정상에도 장애에도 넣지 않는다')과 어긋나고 행 · 메일 · CSV 에 제외 수도 없다('파티션 N개 합계' 의 N 은 아는 수).
  **남긴 것**: P1(낮음) `guestdisk/analyze.js sanitizeGuestDiskVms` 의 `nn` 이 VM 합계 · 파티션 사용량의 글자 · NaN 을 0 으로 만든다(정상 엣지 JSON 은 NaN→null 이라 도달 안 함 ·
  `guestDiskPush2466` 이 0 강제를 고정 — 바꾸려면 결정) · P2(낮음) 경로 표본 이력이 partial(표본 빠진 경로) 타깃의 KB 합을 그대로 가중치로 써 비율이 치우칠 수 있다(평균 속도 × 창으로 바꿀지 설계 판단 —
  소비처 `sanswitch/attribution.js`) · P3(낮음) `dirusage/scheduler.js` prune 이 벽시계 모듈로(`now % 6h < TICK_MS`)라 재진입 가드로 그 틱을 건너뛰면 6시간 정리가 빠지고 기동 첫 틱에 돌 수 있다(규약 `(++tick % N) === 0` 과 다름 · 정리는 청크라 영향 작음) ·
  추정 1(낮음): diskbad 엣지 하트비트(2분)가 청크 보고보다 늦게 도착하면 중앙 조각의 `done` 이 잠시 뒤로 간다(표시만 — 재현 안 함).
  반증 기록: diskbad 의 중앙 수신(`/disk-bad-job` · `/disk-bad` — 인증 이름 → 등록부 id · 가져간 조각에만 저장 · 정제 화이트리스트 · BIG_JSON · edgelog 등재) · 조각 권한(조회 밖 404 → 쓰기 밖 403) ·
  장비 경로 검사(관리자 · 시스템 · Metrics 링크 꼴 · `..` · `//` · `%`) · 서버당 시한(withDeadline signal) · 장비 출력 정규식 길이 상한 · DB 서버 단위 트랜잭션 + 양보, guestdisk 의 범위(네임스페이스 최장 프리픽스) · 부분 합 보류 시한,
  guestpart 범위 우선 · 메일 HTML 이스케이프, dirusage 의 argv 실행 · 경로 검증 · 메일 이스케이프는 다시 봤고 결함을 찾지 못했다.
  깊이 보지 못한 곳: diskbad `probe.js` 전체 · `verdict.js` 후반(buildDiskVals · traceOf) · `mock.js` · 분류표 근거, guestpart 메일 상태 전이 전수, dirusage `db.js`, 웹 화면(Chromium 미실행 — 웹 파일은 바꾸지 않았다. F2 로 VM 상세 창의 그 파티션 행 문구 · 여유 칸이 바뀐다).

- **vCenter 부가 점검 모듈 1차(69회차 · `vcMiscAudit69` · web `vmTagsText.test.js`)**: 확정 4(중간 2 · 낮음 2) · 개선 1 — 전부 고침(변이 8/8).
  F1 이벤트 상세 파서 `vmchanges/eventDetail.js inner` 가 반복마다 닫는 태그를 처음부터 다시 찾아, 같은 태그가 k 겹 중첩된 장비 출력에서 O(n²)(203KB 본문 1.6초 동기 정지 — 로그 폴러 경로 · 실측) →
  다음 여는 · 닫는 태그 위치를 기억하는 선형 판(같은 본문 2.5ms · 중첩 이름 판정 그대로 — 기존 시험 39건 통과) ·
  F2 이력 화면(vm-changes · vm-lifecycle 수집 범위 행 · VM 상세 `/tools/vm-changes/of`)의 마지막 이벤트 시각이 인자 없는 `db.lastTs` 라 DB 에 남은 미래 행 1건(2099)에 끌려가
  '이틀 넘게 지난 vCenter' 경고 · VM 상세 지연 대체 판단이 영영 뜨지 않았다(v2.783 L-B1 의 형제 경로 — 실 SQLite 재현) → `vmchanges/analyze.js eventLastTsOf · eventCoverageRows`(지금 + FUTURE_CLOCK_TOLERANCE_MS 이하 MAX, 두 라우트 한 벌) ·
  F3 VM 상세 태그(`/tools/vm-tags/of`)가 태그 연결을 일부만 읽은 vCenter 의 VM 에 '<카테고리> 없음' 배지를 단정(목록 analyzeTags 는 v2.719 B1-04 로 '확인 안 됨(부분)')하고 템플릿에도 냈다 →
  `vmTagsOfBody`(missing null + partial · missingUnsure) · 웹 `vmTagLine` 이 '일부만 읽었습니다 — 필수 X 는 확인 안 됨' ·
  F4 설정 3종(비용 단가 `cost-rates.json` · VM 구성 점검 `vm-hygiene.json` · 태그 정책 `tag-policy.json`)이 **읽기 오류(EIO · EACCES · EISDIR)를 파싱 실패와 같은 catch 로** 받아 온전한 원본을
  `.corrupt` 로 옮겼다 — 오류가 지나간 뒤에도 단가 · 예외 · 알림 · 필수 카테고리가 영구히 기본값(수동 복구 전까지 · 재현) → 읽기와 파싱을 나눠 읽기 오류는 원본 유지 · 기본값을 캐시하지 않음(다음 호출에서 다시 읽음) ·
  `unreadable` 표시 · 저장 거절(비용 · 구성 점검 500 사유 · 태그 503 `unreadable`) · 스냅샷 알림은 'off' 가 아니라 `settings-unreadable`(웹 문구 추가). 파싱 실패는 예전처럼 보존.
  개선 I1 잘린 CSV(vm-hygiene · storage-paths 상한 · vm-changes · vm-lifecycle 읽기 상한)의 표지가 헤더(`X-Omitted-Rows` · `X-Truncated`)에만 있었다 → 파일 마지막 줄에도(32회차 F4 형제와 같은 모양).
  **남긴 것**: ① `vmlife` · `vmchanges` 하루 막대(series)는 기간 첫날(since 가 걸친 날)의 이벤트를 막대에 싣지 않는다 — KPI 합(생성 · 이동 수)과 막대 합이 다를 수 있다(낮음 · 막대 수가 바뀌는 화면 결정) ·
  ② 같은 '경계 없는 lastTs' 꼴이 `routes/api/{hostChecks,hostHygiene,hostExport}.js`(호스트 재부팅 분류의 coverage)에 남았다(범위 밖 — hostcfg 점검 때 첫 후보) ·
  ③ `vcInfoBody` 는 수집 오류 원문(`error` · 'not-collected' 문장)을 조회 범위 안의 일반 계정에도 싣는다(tags 는 v2.720 B2-02 로 전체 범위 관리자에게만) — 가릴지는 정책 결정 ·
  ④ `availability` 꼬리를 자른(tailCut) vCenter 의 '전원 이벤트 없는 VM' 은 지금 전원 상태를 측정 끝까지의 상태로 본다(꼬리에서 바뀌었으면 틀린다 — 추정 · 낮음) ·
  ⑤ 웹 `EntityDetail.jsx VmTagsSection` 은 `partial` 을 따로 그리지 않고 `vmTagLine` 문장에만 싣는다(공용 컴포넌트 — 메인 판단) · 설정 `unreadable` 을 화면 배너로 말하지 않는다(응답에만 있음).
  깊이 보지 못한 곳: `vcinfo/{collect,parse}.js`(v2.898 · v2.901 반증을 거친 곳 — 정규식 · 작업 병합만 훑음) · `dscfg/collect.js` · `tags/collect.js`(수집 · 엣지 정제 경로) · `fieldcheck/judge.js` 의 엣지 상태 입력 모양.

- **인사이트(70회차 · `server/test/insightsAudit70.test.js`)**: 확정 3(높음 0 · 중간 1 · 낮음 2) · 추정 1 — 사실상 1차(모듈 1.1만 줄 중 dbGuideData 5.7천 줄은 데이터). 위험 순: 범위 · 전력 합계 → 토폴로지 · 구성도 → 나머지 훑기.
  고친 것 F1(중간 · 범위 누수 · 재현): `/insights/finops` · `/insights/power-breakdown` 이 수동 소속(fleet-assign)을 **조각(범위 · 고른 vCenter)의 vCenter 집합**으로 검사해,
    관리자가 통합 서버 인벤토리에서 vc-b 로 옮긴 원격 베어메탈이 원격 수집기 귀속(vc-a)으로 남아 vc-a 범위 계정 · `?vcenterId=vc-a` 의 합계 · topHosts · servers 에 이름 · 전력이 실렸다
    (전체 보기와 classifyFleet 은 수동 소속이 이겨 vc-b) — 같은 꼴로 명시 귀속이 조각 밖 **실제** vCenter 인 서버도 `resolveServerVcenter` 의 이름 맞춤 폴백으로 조각 vCenter 에 셌다.
    두 라우트를 `measuredForSlice` 하나로(수동 소속은 전 vCenter 로 검사 · 범위/고른 보기에서 조각 밖 실제 vCenter 귀속은 끌어오지 않는다 · 중앙 목록에 없는 vCenter 는 예전처럼 이름 맞춤).
    · F2(낮음 · 재현): 측정한 서버가 0대여도 FinOps · 전력 분석 합계가 `0 W · ₩0 · 0 kg` — 키는 그대로 값만 null(fleetInventory v2.977 bareMetalWatts 와 같은 규약) · 웹 통화 포맷터가 '—'(PowerMap `won` · CO₂ 는 `fmtKg`).
    · F3(낮음 · 재현): 토폴로지 · 3D 구성도에서 vCenter 를 고르면 응답의 고르기 목록(vcenters)이 조각(그 하나)으로 줄어 다른 vCenter 로 바로 옮길 수 없었다 — `vcPickList`(범위 안 전부 · 범위 밖은 여전히 없음).
  · 변이: F1 기준판 3/3 · 부분(① 수동 소속 · ② 조각 밖 귀속) 각 1/1 · F3 범위 단언 1/1.
  · 추정(미수정): `/tools/insights` GPU 유휴의 '미보고 = 패스쓰루로 사용률 미관측' 문구 — 끊긴 호스트도 캐시(15분) 만료 뒤 미보고에 드는 것으로 보이나 실호스트 미확인.
  · **남긴 것**: ① fleet-tags · fleet-assign 은 읽기 오류(EACCES · EMFILE)도 손상으로 보고 원본을 .corrupt 로 옮긴 뒤 빈 값으로 돈다 — 수동 분류 · 'exclude' · 소속이 복구 전까지 전부 사라지고 화면 표지가 없다(코드베이스 공통 `preserveCorrupt` 꼴 — 등록부처럼 load-error 표지 · 쓰기 거절로 갈지 결정 필요)
    ② `/tools/insights` VM 행 키 `vcenterId:name`(같은 이름 VM) · GPU 행 키 호스트 이름(다른 vCenter 같은 이름) — React 키 충돌(표시 누락 가능 · 미재현) ③ `/insights/security` hosts 2000개 상한인데 제목 수는 자른 뒤 길이(현재 658대 — 해당 없음)
    ④ `idrac/attribution.js resolveServerVcenter` 의 이름 폴백 자체는 그대로(이 회차는 인사이트 두 라우트에서만 막았다 — 개요 전력 store.js 는 전 vCenter 기준이라 해당 없음).
  · 깊이 보지 못한 곳: migrateScript · dbLocation preflight(v2.769 감사분) · portalDb 표본기 · hwExport xlsx 렌더 세부 · serialLookup SAN · 엣지 구획 · fleetKeySources(v2.783 감사분) · graph NSX 범위(managerInScope) ·
    ChatOps(`llm/chatops.js` — 67회차 llm 담당이라 범위 밖) · 화면 변경(FinOps · 전력 분석 측정 0대 · 토폴로지 고르기 목록)은 Chromium 미확인.

- **67 · 68 · 69 · 70회차 수정 반증(71회차 · `rebut71` · web `vmTagsText.test.js` · `biz2707.test.js` · `vmHygieneText.test.js`)**: 확정 3(높음 0 · 중간 1 · 낮음 2) · 추정 1 · 개선 1 — 전부 고침(변이 6/6).
  고친 것 **R1**(중간 · 67 개선의 덜 고침 · 재현) LLM 설정 `enabled` 를 **저장** 에서만 불리언으로 좁혀, 이미 저장된 글자 값(손으로 고친 `"false"` 등)은 로드에서 그대로였다 —
  자연어 검색 · ChatOps · 상태 점검(참/거짓)은 켜짐, 설정 현황 · 링크 점검(`=== true`)은 꺼짐으로 계속 갈렸고(67 이 고쳤다고 한 판정 갈림 그대로), 화면(LlmSettings)이 불러온 값을
  그대로 다시 보내 **주소 · 모델을 바꾸는 어떤 저장도 400**('사용 여부는 true 또는 false') 이 됐다 → `loadLlmConfig` 가 `normLlmEnabled`(글자 'true' 만 켜짐 · 그 밖은 꺼짐)로 불리언을 만든다 ·
  **R2**(낮음 · 69 F4 반증 · 재현) 설정 파일을 읽지 못한 동안(unreadable) 소비처가 기본값으로 판정한 사실을 말하지 않았다 — 태그 VM 상세(`/tools/vm-tags/of`)는 필수 카테고리 [] 로 `missing:[]`
  ('빠진 필수 태그 없음')을 단정했고, 목록 · CSV 는 '정책 미설정 — 정하세요' 와 구분이 없었다(저장은 503). 비용 본 응답은 '단가 미설정 · 입력하세요', VM 구성 점검 본 응답은 기본 기준(스냅샷 7일 · 예외 없음)의
  '정상' 을 설정한 기준(예 3일)의 정상처럼 보였다(r.settings 는 기준 다섯 칸만 실어 unreadable 이 빠진다) → VM 상세 missing null + `policyUnreadable` · 목록 `policyUnreadable` · CSV 마지막 줄 ·
  비용 · 구성 점검 본 응답 `settingsUnreadable` · 웹 문구(policyNote · vmTagLine · ratesNote · 구성 점검 배너) ·
  **R3**(낮음 · 69 남긴 것 ② · 재현) 호스트 재부팅 분류(`routes/api/{hostChecks,hostHygiene,hostExport}.js`)의 이벤트 수집 범위 lastTs 가 경계 없는 MAX 라 미래 행 1건(2099)에 끌려,
  수집이 멈춘 뒤의 재부팅을 '이벤트 없음(수집 범위 밖)' 이 아니라 '원인 모름(이벤트를 받았는데 정비 기록 없음)' 으로 분류했다 → `vmchanges/analyze.js eventLastTsOf` 한 벌.
  개선 **I1**(68 P3) `dirusage/scheduler.js` 이력 정리 스로틀을 벽시계 모듈로(`now % 6h < TICK_MS`)에서 `(++tick % N) === 0`(N = 6시간 분량 틱 · 기동 첫 틱 금지 · 재진입 가드로 건너뛴 틱은 세지 않아 늦어질 뿐 빠지지 않음).
  반증했지만 결함 아님: 67 F1 · F2 형제(위키 스페이스 표는 계산된 키 리터럴 `{ ...c.spaces, [id]: v }` 라 `__proto__` 도 자기 칸 · 알림함은 Map · 기한/주간 메일 표 키는 'ISS-'/'sla:'/'|' 포함 ·
  이슈 검색식 별칭은 hasOwn 검사 뒤에만 · 버전 표 웹 소비처는 릴리스 노트 버전 키) · 67 F4 `tar -xf`(GNU tar 1.35 실측: `..` 구성원 거부 · 절대 경로 앞 '/' 제거 · 심볼릭 링크 경유 쓰기 'Not a directory' 거부 ·
  손상 gzip 종료 2 — `-xzf` 와 같은 처리, 형식 검사(gzip · zstd 서명)는 업로드 전 그대로) · 67 F3 `list`(카탈로그 GET / 는 명시 투사라 새 키가 나가지 않음 · 웹 · 생성 스크립트 소비처 없음) ·
  68 F2(목록 · 회수 합계 · CSV 는 vm_latest 부분 합 = 아는 파티션만 — 상세 VM 여유와 같은 값, `unnamedPartial` 은 이름 붙은 미보고 행이 하나도 없을 때만이라 정상 엣지는 같은 경로가 parts · unknownPaths 에 동시에 들어온 경우만 — 보수 쪽) ·
  68 F3(dirusage 는 `du -b` 정수만 · skipped 는 성공 판정에 안 쓰임 · 루트 합계 null 은 예전에도 가능한 저장 모양) · 69 F2 여유 10분(폴러 · coverage · 가용성과 같은 값 — vCenter 시계가 10분 넘게 앞서면 폴러가 시간당 경고) ·
  69 F3 웹(EntityDetail VmTagsSection 은 missing null 이면 배지 · 개수를 그리지 않고 vmTagLine 이 '확인 안 됨') · 70 F1(`measuredForSlice` — 수동 소속 전 vCenter 검사 · 조각 밖 명시 귀속 제외, 전체 보기 동작 동일) ·
  70 F2(웹 fmtW · fmtWh · fmtKg · num 모두 null → '—', PowerMap CSV 는 서버 행만) · 70 F3(`vcenters` 는 웹 두 화면의 고르기 목록으로만 쓰임 · memo 키에 scopeKey).
  추정(미수정) 1: 69 F4 의 '다음 호출에서 다시 읽기' 는 unreadable 동안 요청마다 동기 existsSync + readFileSync 를 한다(인벤토리 VM 목록 신호 문맥 · 비용 · 구성 점검 · 태그 — 요청당 1~3회).
  EACCES · EISDIR 는 즉시 실패라 영향이 작지만, 죽어 가는 디스크의 EIO 는 읽기마다 수 초 걸릴 수 있어 이벤트 루프를 반복해 막을 수 있다 — 짧은 재시도 간격(예 30초)을 두면 69 시험('다음 호출에서 다시 읽는다')의 의도가 바뀐다(결정 필요).
  **남긴 것**: ① 인벤토리 VM 목록의 신호 필터(`routes/api/inventory.js vmSignalCtx`)는 구성 점검 설정을 읽지 못하면 기본 기준으로 거르고 표지가 없다(공용 인벤토리 라우트 — 메인 판단) ·
  ② LLM 모델 이름이 이미 저장된 빈 글자 · 공백 포함이면 화면 저장이 400(사유 문구가 원인을 말한다 — 로드에서 지우지 않았다) · ③ 67 F4 `tar -xf` 는 BusyBox tar(자동 판별 기능 없이 빌드된 것)에서 gzip 을 못 풀 수 있다(대상은 RHEL 계열 GNU tar 가정 — 미확인) ·
  ④ 이번 회차 웹 문구 변경(태그 · 비용 · 구성 점검 배너)은 unreadable 일 때만 보인다 — Chromium 미실행.
  깊이 보지 못한 곳: 70 의 computePowerBreakdown 안쪽 `assign` · 법인(DataCenter) 귀속 경로와 measuredForSlice 의 상호작용, 68 F2 의 실제 엣지(구버전) 부분 합 데이터, issues/store.js 의 표 키 전수(정규식 grep 만).

- **포탈 공통 · 기타 모듈 1차(72회차 · `portalMiscAudit72`)**: 확정 4(중간 1 · 낮음 3) · 범위 밖 확정 1(미수정) · 추정 0 — 고친 것
  F1(낮음) 라이트사이징 리포트(`/tools/report/rightsizing`)가 범위 계정에 **함대 전체** 누적 메타(`stats.tracked` 추적 VM 수 · `sinceTs`)를 실었다 —
  범위 밖 VM 수 유출 · 화면 '관측 시작' 도 범위 밖 VM 기준 → `reports/vmStats.js vmStatsMeta(ids)` + 라우트가 범위 계정 · vCenter 를 고른 조회에서 그 VM id 만 넘긴다(실제 api 라우터로 재현) ·
  F2(낮음) 설정 메뉴 상태 배지(`settingsStatus/sources.js`)가 손상 보존본만 남은 설정을 정상 · 꺼짐 · 미설정으로 보였다 — 중계 서버(`remote-access.json` → '중계 서버 없음') ·
  호스트 접근 제어(`host-access.json` → 표시 없음) · 업그레이드(`upgrade.json` → '업그레이드 소스 없음' 또는 표시 없음)에 `damaged()` 를 더하고, **`damaged()` 를 로더 호출 뒤에** 보게 순서를 바꿨다
  (캐시 없는 로더 nsx 는 손상 파일을 그 호출에서 보존본으로 옮겨, 손상 직후 첫 계산이 '꺼짐(등록 없음)' 이었다 — 재현) ·
  F3(중간) 엣지 로그 진행상태의 **글자 값 속 비밀**을 가리지 않았다 — `redactDeep` 은 키 이름으로만 가려서 `inventoryPushStatus` · `fleetPushStatus` 등 열 곳 넘는 `*Status()` 가 싣는
  `centralUrl` 의 `https://user:pw@…` 비밀번호가 중앙 화면으로 갔다(v2.599 가 로그 줄에서 가린 같은 비밀의 형제 경로 · `collectStatus` 실제 경로로 재현) → 글자 값도 `redactLogLine` 으로 훑고
  (바뀐 값만 셈 · 이미 가린 값은 다시 세지 않음 — 멱등 · 16,384자 넘는 글자는 앞부분만 훑고 자름) ·
  F4(낮음) 특수 기능 카테고리 저장(`PUT /admin/tool-categories`)이 `{toString:1}` 같은 값에서 `String()` 이 던져 400 이 아니라 500 → `toolcats/catalog.js str()`(글자 · 수만) ·
  개선: 중앙 보관(`central/edgeLogStore.js`)도 줄 · 진행상태 값 · 항목 오류를 같은 함수로 한 번 더 가린다(업그레이드가 밀린 엣지 — 최소 2.549 — 는 옛 규칙으로 가린다 · 줄은 가린 뒤 자른다 · 더 가린 개수는 `maskedFields` 에 더한다).
  변이 5/5(라우트 · 상태 사실 · redact · 중앙 보관 · 카탈로그 — 각각 되돌리면 새 테스트 실패).
  **범위 밖 확정(미수정 · 제안)**: `routes/admin/nsxImport.js` `/vcenters/import-file` 의 400 응답이 `파일 읽기 실패: ${err.message}` — Node 22 JSON.parse 오류는 파일 앞부분을 따옴표로 싣는다
  (`Unexpected token 'a', "abcdef hunter2…" is not valid JSON` — 재현) · `safeLoadText` 규약 위반(전체 범위 admin + data.csv · 허용 폴더의 .json 만이라 낮음 · NSX 핸들러가 아니라 범위 밖).
  **남긴 것**: 일일 보고 · 헬스 리포트의 인증서 절은 범위 계정에 NSX 인증서를 전부 숨긴다(v2.929 부터 항목에 vcenterId 가 있어 `visibleNsxManagers` 기준으로 보여 줄 수 있다 — 정책 결정) ·
  `/admin/nsx/managers` 범위 판정은 vcenterId 만(`/nsx` 는 region 귀속도 본다 — 관리 화면이 더 좁다 · 보수적이라 그대로) · 스냅샷 나이 · 좀비 리포트의 `snapshotSizeGB || 0`(SOAP 은 늘 수를 내 실해 없음) ·
  엣지 로그 중앙 보관의 줄 가림 개수는 `maskedFields` 에 넣지 않는다(엣지 collect.js 도 줄은 세지 않는다 — 같은 뜻 유지).
  깊이 보지 못한 곳: `bmfolders/**` · `routes/api/bmFolders.js`(v2.984~v3.3.0 반증 여러 회차 — 표본만) · `intro/`(생성된 정적 소개 페이지 · CSP 는 index.js) · `nsx/client.js` 페이지 넘김 · `usermenu` 웹 편집 화면 ·
  보고서 웹 화면(ToolsReports.jsx 는 `DataTable` — STable 전환 대상인지 미확인).

- **로그 분석 · 검색 · 게시 · 메일 · 개요 계열 1차(73회차 · `logSearchMailAudit73`)**: 확정 4(높음 0 · 중간 2 · 낮음 2) · 추정 2 — 고친 것
  **F1**(중간 · 보안) 게시판 · 공지의 '전체 범위 관리자'(`routes/api/bulletin.js` `isBoardModerator` · `canRetryPersist`)가 `!scopedVcenterIds` 만 봤다 —
  조회는 전체 · 쓰기 범위(writeVcenters)만 줄인 관리자가 남의 글 수정 · 삭제 · 상단 고정 · 남의 댓글 삭제를 했고(재현 200), 공지 편집(canEdit) ·
  다시 저장(canRetry) 버튼이 열렸는데 누르면 공용 게이트(fullScopeOnlyWith — 6회차 A1)가 403 이었다. v2.904 위키 · 이슈 isMod 와 같은 함정 →
  `isFullReadWriteScope` 하나로. 같은 파일의 `role === 'admin' && !isDemoGuest` 사본을 `isAdminDetailUser` 로 바꿔 `audit2744e` 허용 목록에서 뺐다(의도된 기대값 변경) ·
  **F2**(중간 · 성능) 로그 분석 `engine.addItem` 이 상한(CAPS)에 닿은 뒤 **새 키마다** `Object.keys(st.tmpl)`(3,000개) · prob · http · ent 를 다시 만들었다 —
  줄마다 다른 문장 20만 줄(8.6MB 붙여넣기) 58.1초 CPU → 0.76초(결과 같음 · 최대 정지 86ms). 실시간 분석(콘솔 전 줄)도 상한에 닿은 시간 버킷에서 같은 비용.
  v2.589 ARCH-A3 가 mergeState 에서 고친 꼴이 addItem 에 남아 있었다 → WeakMap 크기 기억(상태 모양 · 파일 그대로), mergeState 가 키를 더한 객체는 잊는다 ·
  **F3**(낮음) `/overview/trend` 지표별 `error`(원천 오류 원문)가 admin 이 아닌 계정 · 범위 계정에도 실렸다(형제 `/overview/cards` 는 v2.682 R3S-07 로 가림) →
  `trendErrorsFor`(캐시는 역할과 무관하게 공유 — 내보낼 때 가린다) · 500 사유도 admin 만 원문 ·
  **F4**(낮음) 메일 설정 저장이 형식이 틀린 받는 사람 주소('ops@corp' · 공백으로 붙인 두 주소)를 `normalizeAddresses().ok` 로 **조용히 버리고 200 '저장되었습니다'** —
  화면 입력칸은 그대로라 저장된 줄 알았다 → 400 + field · bad(`mail/settings.js recipientIssue`), PUT 검증도 저장될 값(정규화한 기본 · 종류별 수신자)으로
  (구분자만 있는 기본 수신자가 '수신자 있음' 으로 통과하던 것). 변이 8/8.
  확인했고 결함 없음: 로그 분석 정규식(파싱 · 템플릿 · 규칙 전수 × 병적 입력 37종 · 2,000자 — 최대 0.7ms, 8MB 한 줄 13ms) · 로그 분석 라우트 admin + 전체 범위 ·
  통합 장비 검색(accessPlan · 가림 · 응답 캐시 없음) · 심층 검색 범위 교집합 · 메일 헤더 주입(sendMail 이 주소 · From 재검증 · 제목 headerSafeText) · 비밀 가림 · 이력 범위 가림 ·
  게시판 XSS(React 텍스트 — innerHTML 없음) · Overview 카드 memo 키(scopeKey + 역할) · 추이 캐시 키(scopeKey).
  **남긴 것**: ① (추정 · 낮음) bulletin/store · mail/settings · datacenter/store 의 로드 catch 가 **읽기 오류(EACCES · EIO · EMFILE)도 손상으로** 보고 preserveCorrupt 로 원본을 옮긴 뒤
  빈 값으로 시작한다(원본은 .corrupt 로 남아 유실은 아니지만, 게시판이 비어 보이고 새 글이 새 파일에 쌓여 수작업 병합이 된다 — root 컨테이너라 EACCES 재현 못 함).
  `util/settingsLoadError.js readError` 같은 '읽기 오류는 원본을 두고 쓰기를 막는다' 공용 판정이 필요 — 세 모듈 공통이라 제안(메인).
  ② (추정 · 낮음) `/admin/deep-search/probe`(routes/admin/backupNetSec.js)는 쓰기 범위 밖 vCenter 를 조회 범위 안이어도 404 로 답한다('조회 밖 404 → 쓰기 밖 403' 순서와 다름 — 범위 밖 파일).
  ③ `GET /admin/mail` 의 설정(SMTP 호스트 · 계정 · 전 종류 수신자)은 범위 관리자에게도 그대로 — 법인 축이 없는 포탈 공용 설정이라 결정 필요.
  깊이 보지 못한 곳: search/inventoryIndex.js 행 생성 세부 · loganalysis/catalog.js 규칙 문구(1,000줄)와 journal.js · 웹 텍스트 헬퍼(bulletinText · logAnalysisText · overviewCardsText) · nlSearch(llm — 다른 회차).

- **VM 프로비저닝 · 구성 점검(74회차 · `provCfgAudit74` · web `views/provisionText.test.js`)**: 확정 9(높음 0 · 중간 4 · 낮음 5) · 추정 1(F6) — 10 고침.
  F1(중간) 프로비저닝 펼치기에 입력 상한이 없었다 — pad 1,000,000 × 500대 = 이름 10억 글자 · 15.7초 블로킹, 이름 패턴 900KB × 500대 = 힙 4GB 초과로 프로세스 종료,
  추가 NIC 20,000개 = 1.3초 + 미리보기 응답 수백 MB(모두 실측 · `/api/provision/preview` 는 화면이 입력할 때마다 부른다) → pad ≤ 32 · 패턴/항목 이름 ≤ 255자 · 추가 NIC ≤ 9(가상 NIC 최대 10) ·
  null 원소는 사유(예전 TypeError 500), 넘으면 펼치지 않는다(`provision/spec.js inputLimitErrors`) · F2(낮음) 연속 IP 가 255.255.255.255 를 넘으면 0.0.0.0 으로 돌았다(오류 없음) → 사유 ·
  F3(낮음) 시작 번호 0 이 1 로 바뀌고 음수는 'v0-3' 이름 → 0 그대로 · 음수 사유 · F4(중간 — 32회차가 남긴 것, 측정) `contention/parse.js` 의 `<returnval…>([\s\S]*?)` · `<id>([\s\S]*?)` 가
  닫히지 않은 여는 태그 반복에 O(n²)(160KB 0.96초 · 2.0초 / 정상 9ms) → indexOf 선형(무작위 입력 2만 건 옛 판정과 결과 동일) ·
  F5(중간) 고른 호스트 · 데이터스토어를 스냅샷에서 못 찾으면 조용히 원본 위치에 만들었다 → 작업 시작 전 400(createJob) + 그 뒤 스냅샷이 바뀌면 그 VM 실패(cloneOne) ·
  F5b(중간) 화면은 폴더 · 리소스 풀 · 프로파일을 '정확한 이름을 입력하세요' 라 했지만 생성은 호스트 · 데이터스토어만 적용(폴더 · 풀은 원본, 클러스터는 호스트 필터) →
  작업에 `placementNotApplied`(placement.js 하나) · 화면 안내 · 진행 카드 '적용 안 됨' · F6(추정 — pyVmomi 9.1.1.0 스키마 대조, 실 vCenter 미확인) 스토리지 프로파일 본문이
  스키마에 없는 모양(profile 안 profile · profileName 필드 없음 · 필수는 SPBM UUID profileId)이라 지정하면 매 VM 거부 예상 → 보내지 않고 '적용 안 됨' 으로 밝힘 ·
  F7(낮음) `cloneOne` 의 대체값이 정의되지 않은 `vcenterId`(ReferenceError) → `vc.id` · F8(낮음) LIVE 의 VM 'done' 은 복제 작업 **제출**인데 '완료' 로 표시 → '제출됨 · 제출 완료' + 안내(`provisionText.js`) ·
  F9(중간 — 데이터) `provision/saved.js` 가 읽기 오류(EISDIR · EACCES)를 손상으로 보고 원본을 `.corrupt` 로 옮긴 뒤 다음 생성이 1건짜리 새 파일을 썼다 → 원본 유지 · 캐시하지 않음 · 쓰기 거부 ·
  목록 `readError` 표지 · PUT/DELETE 503 · 화면 배너. 그 밖 `cleanPlacement(null)` TypeError → 빈 배치.
  변이 9/9(F9 읽기 오류 · 쓰기 막기 · 입력 상한 · IP 넘침 · 시작 번호 · 호스트 검사 · 적용 안 됨 · null 배치 · 옛 정규식).
  **남긴 것(결정 필요)**: 폴더 · 리소스 풀 · 스토리지 프로파일을 실제로 적용할지(이름 → MoRef · SPBM UUID 해석 구현) 또는 칸을 지울지/지정 시 거부할지 · LIVE 작업의 vCenter 작업 결과(복제 · 게스트 설정 성공)를
  추적할지(지금은 제출까지만) · 연속 IP 가 서브넷(마스크 · 게이트웨이)을 벗어나는지 검사할지. **남긴 것(제안)**: `/provision/jobs` 목록이 작업마다 VM 배열 전부를 5초마다 보낸다(최대 50 × 500 — 크기 미측정) ·
  VM 사양 변경은 서버 쪽 VM 단위 진행 중 잠금이 없다(화면 잠금만 — 두 탭이면 디스크 두 번 추가 가능, 추정) · `waitTask` 시간 초과를 실패로 말하지만 작업은 계속될 수 있다 ·
  `vcenter/{perfBatch,nicPerf,soapClient}.js` 에 같은 `<id>` 지연 정규식(범위 밖) · vmcfg · hostcfg · clustercfg 엣지 정제가 `at` 을 수신 시각으로 자르지 않는다(표시 전용).
  깊이 보지 못한 곳: hostcfg/parse.js 멀티패스 · 네트워크 파서 · vmseries 수집 · 엣지 push 계약 · reconfig 실 vCenter 응답 모양.

- **72 · 73 · 74회차 수정 반증(75회차 · `rebut75`)**: 확정 6(높음 0 · 중간 1 · 낮음 5) · 추정 0 — 고친 것
  **R1**(낮음 · 보안 — 72 F3 덜 고침) `edgelog/redact.js redactDeep` 가 16,384자를 넘는 글자 값을 **먼저 자르고 가렸다** — 경계에 걸친 비밀은 끝 표지('@' · 닫는 따옴표)가
  잘려 앞부분이 원문으로 남았다(재현: `https://svc:SuperSecretPassw0…` · `password: "[가림]" def …` — 18회차 A-1 이 줄에서 막은 함정이 진행상태 값에 다시) →
  상한 + 꼬리(4,700자)까지 훑고 **가린 뒤**, 다시 가려도 그대로인 자리(고정점)에서 자른다(자른 표지 앞 공백 · 이미 자른 값은 다시 자르지 않음 — 중앙 재가림이 글자 · maskedFields 를 바꾸지 않는다,
  경계 ±48자 × 4모양 212건 누설 0 · 멱등 위반 0) ·
  **R2**(낮음 — 73 F3 이 만든 회귀) 경영 보기 `trendNote` 가 가린 지표(`errorHidden`)를 몰라 읽기 실패를 **'이 기간에 쌓인 추이가 없습니다'** 로 단정했다(재현) → '추이를 읽지 못했습니다(사유는 전체 범위 관리자에게만)' ·
  `/overview/trend` 500 사유도 200 경로와 같은 판정(admin ∧ 전체 범위 — 범위 관리자에게 원문이 실렸다) ·
  **R3**(낮음 — 73 F4 덜 고침) 메일 받는 사람에 `{toString:1}` 같은 객체 값이면 `recipientIssue` 의 `String()` 이 던져 400 대신 500(72 F4 toolcats 와 같은 함정) → 글자 · 수 · 그 배열만, 그 밖은 400 + field ·
  **R4**(낮음 — 74 F3 덜 고침) 서버는 시작 번호 0 을 받게 고쳤지만 **화면이 `Number(x) || 1` 로 0 을 1 로 바꿔 보냈다**(미리보기 · 생성 · 저장된 작업 열기 `sp.startIndex || 1` 모두) →
  `provisionText.js startIndexOut`(0 그대로 · 빈 칸만 null → 서버 기본 1) ·
  **R5**(낮음 — 74 F9 형제 소비처) 저장된 작업 파일 읽기 오류 중 단건 조회 `/provision/saved/:id` 가 모든 id 를 **404 '찾을 수 없음'**(load 가 빈 목록) — 목록의 readError 와 다른 말 → 503 + 사유(경로 없음) ·
  **R6**(중간 · 성능 — 74 가 범위 밖이라 남긴 형제) `vcenter/perfBatch.js` · `nicPerf.js` · `soapClient.js parsePerfMultiXml` 의 게으른 `<returnval[^>]*>([\s\S]*?)` · `<id>([\s\S]*?)<\/id>` 가
  닫히지 않은 태그 반복에 O(n²)(실측: `<id>` 100KB 0.30~0.36초 · `<returnval>` 220KB 0.49~0.53초 / 정상 350KB 2~6ms) → `vcenter/soapParse.js returnvalBodies · perfIdMarks`(선형 · 같은 판정 한 벌 — contention/parse.js 의 74회차 사본도 이것으로)
  · 0.1~0.6ms · 옛 정규식과 무작위 3만 건(속성 · 개행 · `<returnvalue>` · 잘린 태그 · 중첩) × 5파서 결과 동일. 변이 9/9.
  확인했고 결함 없음: 73 F1 형제(위키 · 이슈 · 첨부 · 필터는 이미 isFullReadWriteScope · bmAnnotations 는 법인 쓰기 범위 판정 뒤라 다른 설계 · 다른 `!scopedVcenterIds` 는 조회 상세 가림) ·
  73 F2 WeakMap(옛 엔진과 무작위 300 × 200단계 — 합치기 · 줄이기 · JSON 왕복 · 펼침 섞어 결과 동일, 상한 넘김 · 이른 막힘 없음 · 엣지→중앙 직렬화 경로는 없음) ·
  73 F3 같은 데이터의 다른 경로 없음(computeTrend 는 이 라우트 전용 · CSV · 메일 없음) · 73 F4 저장 파일은 load 가 정규화해 화면 재저장이 400 에 막히지 않고 사유는 requireChanged 로 보인다 ·
  72 F3 정상 값 과잉 가림 없음(URL · 경로 · 버전 · 'tokenFp:' · 'pass=' · 'PWD=' 등 17종 그대로) · 72 F2 damaged() 순서(정상 파일은 존재하면 거짓 — 손상 보존본만 있는 13로더 첫 · 둘째 계산 모두 주의, 파일 재생성 없음) ·
  72 F1 전체 범위 결과 그대로(ids 없으면 옛 경로 · memo 키에 URL) · 파일 조각 원문 응답(nsxImport 꼴)은 서버 파일을 읽는 다른 라우트에 없음(relaytopo · svcmon 은 요청자 본인 입력) ·
  74 F1 상한이 정상 입력(pad 3~4 · NIC 2~4 · 이름)을 막지 않음 · 상한 밖 저장 작업은 열면 미리보기 사유 · 실행 400(자동 실행 경로 없음) · 74 F5 호스트 · 데이터스토어 목록과 판정이 같은 스냅샷 · 같은 이름 비교.
  **남긴 것**: ① (관찰) 72 개선의 중앙 재가림은 1,000줄 × 2,000자 묶음에 동기 약 85ms(엣지 로그 화면을 열 때만 — 주기 아님), 16KB 줄 1,000개(비정상 엣지)는 약 420ms —
  중앙 줄 훑기 창을 LINE_MAX + 꼬리로 줄이면 줄어든다(결과가 아주 조금 달라져 제안만) · ② `docs/ARCHITECTURE.md` 생성 절이 낡아 `audit2613h` TESTDOC2613-11 이 실패(이 회차 전부터 — bmusage · central · commmap 등 여러 회차 몫, 릴리스 재생성 대상) ·
  ③ `routes/api/userMenu.js:33` 에 `role === 'admin' && !isDemoGuest` 사본(72회차 usermenu 범위 — 손대지 않음, isAdminDetailUser 로 바꿀 후보).
  깊이 보지 못한 곳: soapClient.js 의 나머지 게으른 정규식(401 · 434 · 879 · 1913 · 2572 줄 — `<returnval>` · `<ipRoute>` 전역 반복, 측정 안 함) · 74 F5 엣지 위임 vCenter 의 실 스냅샷 · 백업 복원 뒤 provision-saved 캐시 · Chromium 화면 확인(문구 · 요청 값만 바뀜).


## 결정 필요 권장안 구현 — 56~75회차가 남긴 것(2026-11-17 · 사용자 '결정 필요한 것은 권장 사항으로 진행해줘' · 표준 검증 + 위험 수정 변이 · 반증 2인 · 릴리스 1회)

- 진행: 4그룹 동시(G1a 서버 보안 · G1b pyportal · G2 읽기 오류 ≠ 손상 공용 로더 · G3 판정 정확성 · 입력 상한 · 프로비저닝) → 반증 2인(G1a · G1b / G2 · G3) → 반증이 새로 낸 '결정 필요' 도 권장안대로(12건).
- 권장안 중 메인이 정한 것(보고에서 권장을 따로 적지 않았던 항목): `/tools/rma/run` 위험 동작은 소유자 등급 + 본인 OTP(스케줄의 script · ssh 저장 포함 — 실행 게이트 우회 방지) · 되돌림 재시도 6시간 시한 ·
  범위 가림(사이트 비고 · NSX 인증서 귀속분 · vcInfo 오류 원문 · 공개 API 500 · 메일 설정/발송 이력/통신 점검 SMTP 계정/사용량 메일 수신자) · 폐기 목록 fail-closed · 본인 · admin 관리 재인증 · 68 D1 은 루트 규칙(부분 합은 판정 밖) 우선 · 74 폴더 · 풀 · 프로파일 칸 잠금(실 적용은 실 vCenter 확인 뒤).
- 현행 유지로 정한 것: 63 IRS 직접 구성의 배포 대상 자격증명 거부(보안 경계) · 64 F5 같은 호스트 비루프백 프록시(허용목록으로 해결 — 문구만).
- **작업 방식 교훈**: ① 권장안을 구현한 G3 가 '결과 추적' 을 제출 풀 안에서 기다리게 만들어 대량 배치 동시성을 4로 묶었다(메인 검토에서 회귀로 잡아 추적기 분리) — 동작을 '더하는' 수정은 처리량 · 동시성 계약을 먼저 볼 것.
  ② 반증이 매번 같은 값을 내는 **다른 응답 경로**를 찾았다(메일 설정은 가렸는데 발송 이력의 수신자 · 통신 점검 SMTP 계정) — 가림은 값 기준으로 grep 할 것. ③ 두 그룹이 같은 라우트 파일(collectorsDc · insights)을 고쳐 그룹별 커밋을 나눌 수 없었다 — 그룹 경계는 파일 단위로 미리 정할 것.
- **결정 구현 G1a(서버 보안 · 권한 · `server/test/decideG1a.test.js` 13건 · 웹 `remoteCommand.test.js` · `commMapText.test.js` · `views/hostAccessRevert.test.js`)** — 변이 19/19
  · 64 F7 스케줄 서명 → `rma/signing.js`(signScheduleItem · signScheduleTests · verifyScheduleItem · scheduleSignKey — 'rma-schedule' 접두, 대상 = 항목 id · 법인 · 점검 · 인수 · 주기 · sigAt) ·
    중앙 `routes/central/pduSanRoutes.js` rma-poll 이 script · ssh 사본에 서명 + assignKey 에 비밀번호 지문(`:k…` — 등록 · 변경 · 해제 때 다시 내려감) · 엣지 `rma/agent.js applySchedule` 가 받을 때 ±10분 창까지 판정해
    `sigIssue` 를 붙이고 `runOne` 이 실행 대신 unknown(사유 그대로) · 파일 보관본은 창 없이 HMAC + 받을 때 판정 승계 + 첫 폴에서 다시 받기 · 하트비트 `scheduleSigRejected` ·
    중앙 상태 한 줄 `rma/schedules.js scheduleSignNote`(중앙 비밀번호 없음 + 엣지 RMA_PASSWORD → 멈춤) → 원격 명령 표 '보안' 칸. 비밀번호 없는 엣지 · 프리셋 점검 · 옛 엣지/옛 중앙 섞임은 예전 그대로.
  · 64 등급 → `routes/api/rma.js` dangerRunGate(카탈로그 danger — 자유 명령 · 서비스 제어 · 종료 · 재부팅 · RMA 재시작 · ssh-exec 저장 계정 · 1회 입력) = requireSettingsOwner → 본인 OTP ·
    **셸 점검(script · ssh) 스케줄 저장에도 같은 게이트**(shellScheduleGate — 스케줄로 우회하면 실행 게이트가 뜻이 없다: 권장안보다 넓힘, 보고) · 본인 OTP 판정은 `routes/api/reauth.js ownOtpGate` 하나로 옮김(호스트 접근 적용 · 확정도 이것) ·
    `/tools/rma` 카탈로그 · 점검에 `ownerOtp` 표지 · 웹 RunModal · 점검 모달에 OTP 칸 + 소유자 등급 아니면 잠금(`remoteCommand.js ownerOtpGate`).
  · 64 F2 시한 → `hostaccess/service.js` 처음 실패(revertFirstFailedAt)부터 6시간(REVERT_RETRY_WINDOW_MS · 간격 상한 5분 그대로) 지나면 재무장 없이 revertGaveUp(pending 유지) · 기동 때도 자동 시도 안 함 ·
    수동 되돌림은 가능(실패해도 재무장 없음) · 확정 때 실패 연속 수 0 · 상태 응답 revertRetryWindowMs · 웹 `HostAccessSettings.jsx revertBannerText`('되돌림 실패 — 수동 조치 필요').
  · 66 ① → `collector/registry.js resolveCollectorByName`(id 정확 일치 먼저 · 이름 유일할 때만 · 둘 이상 null + 'ambiguous' 사유) · findCollectorByName 은 그 collector · `bmusage/targets.js agentNameClash` 같은 순서 ·
    호출부 사유: `central/edgePull.js pullFromEdge` kind 'ambiguous' · `idracScanPush.pushIdracScan` · `tokenApplyJob`(deps.collectorReason) · 나머지(hardwareGpu · bmstor · edgeVersionOf)는 null 처리 그대로.
    기존 테스트 `bmRemoteDelegate2961` 의 clashA · diff('edge-pl','a') · dupDiff 기대값을 새 순서로 고침(의도 변경).
  · 63 ② → `routes/api/relaytopo.js maskTopology`(모듈 수준 export) 가 note 를 비우고 noteHidden · 웹 비고 칸 '(관리자만)' · 가림 배너 문구 · 63 ③ → 웹 `commMapText.js headerNote` 정상 중 한 방향 기록 없음(pull-none · push-none)을 '정상 n · 한 방향 기록 없음 m' 으로(판정 · 색 그대로).
  · 72 → `routes/api/reports.js scopedCertItems` — NSX 는 `nsx/scope.js visibleNsxManagers`(인증서 항목에 지역이 없어 vcenterId 귀속만) · 무귀속 숨김 · vCenter 필터는 그 귀속분. 일일 보고(dailyReport.js)는 사용자 범위 없는 전 함대 발송이라 그대로.
  · 69 ③ → `routes/api/vcInfo.js vcInfoBody` rawErrors(라우트: isAdminDetailUser ∧ isFullReadWriteScope)일 때만 원문, 그 밖은 `vmTags.js ERROR_HIDDEN_TEXT`(error · notCollected · lagError · dvsError · replError · pendingError · vLCM 행 error — 작업 행 error 는 작업 결과라 그대로) · 기본 = 가림.
    기존 테스트 `vcinfo2898`(2곳) · `dvpg2906`(1곳)에 rawErrors:true 추가(의도 변경 — 원문 문장을 보는 시험).
  · 67 ① → `routes/publicApi.js guarded` 500 = '내부 오류 — 요청 id …' + requestId(원문은 console.error 에 요청 id 와 함께) · `docs/API-PUBLIC.md` 오류 표 500 줄 정정.
  · 현행 유지(확인): 63 IRS 직접 구성의 배포 대상 자격증명 거부(`relaytopo/ops.js resolveNodeAccess` 그대로) · 66 ② 같은 호스트 비루프백 프록시 — 판정 그대로, `hostaccess/render.js` 오류 문구에 '허용목록에 그 주소를 넣으면 진행됩니다' 한 줄.
  · 규칙 문서: `docs/rules/idrac-server.md` findCollectorByName · agentNameClash 순서 문장 정정(한 줄).
  **남은 것**: 엣지 받을 때 시각 창(±10분) 밖으로 거부된 항목은 스케줄 · 비밀번호가 바뀌거나 RMA 를 재시작해야 다시 받는다(주기적 재요청 없음) · `insights/fleetInventory.js remoteCollectorIndex` 의 firstAlias 는 이제 agentNameClash 가 쓰지 않는다(다른 그룹 파일 — 주석의 '목록 앞 항목' 문장 정정은 메인 제안) ·
  `routes/api/credentials.js` 연결 테스트(ssh-exec 고정 명령)는 게이트 밖(임의 실행 아님) · http-request(POST) · tcp/udp-send · syslog · log-event 는 danger 가 아니어서 admin + 전체 범위 그대로 · Chromium 미실행(화면 변경 6곳).

- **결정 G1b(pyportal) — 기록 초안**

- **session-revoked.json 손상 · 읽기 오류 → fail-closed** → `hub/auth.py`(`_load_revoked` strict(`read_json_state`) · `_fail_closed` · `revoked_load_error` · `UserStore.bump_all_token_versions` · resolve 의 `_global_cutoff` · `_save_revoked` → bool · 저장 못 한 로그아웃은 계정 단위 폐기로 접음) · `hub/app.py`(감사 `session.failclosed`) · `hub/server.py`(`/api/settings` 의 `sessionRevokedError`) · 화면(설정 › 사용자 카드 아래 경고 한 줄) · 테스트 `RevokedFailClosedTest` 7건.
  동작 변화: 손상(파싱 · 형식 · 해석 못 하는 항목 · 파일 없음 + `.corrupt.*` 보존본)은 `.corrupt.*` 로 보존, 읽기 오류는 원본 그대로(옮기지도 덮어쓰지도 않음) → 그 시점 이전 발급 토큰 전부 거부(메모리 컷오프 + 전 계정 tokenVersion 인상 + 새 파일 `_cutoff` 표지) · 빈 목록으로 시작 · 콘솔 · 감사 · 화면에 사유. 읽기 오류 동안 · 폐기 목록 저장 실패 시의 로그아웃은 그 계정 tokenVersion 인상(그 계정의 다른 세션도 끊김). 재현(옛 코드): 손상 파일 → 로그아웃 토큰 부활 · 저장 실패 로그아웃 재기동 뒤 부활.
  남은 것: 읽기 오류 + users.json 쓰기도 실패하는 이중 장애면 메모리 컷오프만(재기동 뒤 파일이 읽히면 그 이전 토큰이 다시 통할 수 있음 — 추정 · 미재현). 업그레이드 때 `session-revoked.json` 은 없고 옛 `.corrupt.*` 만 남은 설치는 1회 전원 재로그인.
- **같은 초 백업 이름 겹침** → `hub/backup.py`(이름 `backup-<날짜>-<시각>-<밀리초>-<사유>[-<순번>].json` · `_write_json_new` = 임시 파일 + 하드 링크로 '없을 때만'(링크 불가 FS 는 잠금 안 확인 + replace) · `NAME_RE` 확장 · 목록 정렬 `_name_key`(시각 · 밀리초(옛 이름 -1) · 순번) · 사유 판정 정규식 그룹) · 테스트 `BackupNameTest` 3건.
  동작 변화: 같은 밀리초여도 `-2`, `-3` … 으로 새 파일(덮어쓰기 0) · 복원 직전 자동 백업이 방금 만든 수동 백업을 덮지 않음(옛 코드 재현) · 옛 이름 · `-auto-3` 도 목록 · 받기 · 복원 · 정리에서 읽고 정리는 진짜 오래된 순서로. 남은 것: 없음(9,999개 순번 소진 시 400).
- **31회차 E3 본인 비밀번호 변경** → `hub/server.py`(`_verify_current_password` — `authenticate` · 출발지별 `lock_remaining` · `note_failure` · `note_success`, 없음 400 `current_password_required` · 틀림 403 `current_password_invalid` + 감사 `user.password` fail · 잠금 429) · 화면 `static/index.html`(비밀번호 변경 창 `#pw-modal` — 본인이면 현재 비밀번호 칸) · `static/app.js`(window.prompt → 창) · `static/styles.css`(`.pw-target` 줄바꿈) · README · 테스트 `SelfPasswordChangeTest` 4건.
  동작 변화: admin 본인 변경도 현재 비밀번호 필요 · admin 의 다른 계정 재설정은 그대로(옛 코드에서도 통과하는 시험으로 고정). 남은 것: 콘솔 복구(`--reset-password`)는 그대로.
- **31회차 E1 수동 점검 중 자동 점검 건너뜀** → `hub/scheduler.py`(`GuardedJob.run_auto` — 수동 실행이 쥔 동안이면 예약, 끝나는 순간 가드를 쥔 채 별도 스레드로 넘김 · 예약 1회 · 자동이 쥔 동안은 예전처럼 건너뜀) · `hub/app.py`(`_auto_health_tick` → `run_auto`) · 테스트 `DeferredAutoRunTest` 4건.
  남은 것: '넘김 사이 틈' 은 변이로 결정적으로 재현하지 못함(구조로 막음 — 해제 없이 넘김).
- **31회차 E2 복원과 동시 저장 경합** → `hub/backup.py`(`restore` 가 `store_locks` 를 모두 쥔 채 직전 백업 · 파일 쓰기 · `on_restored`(캐시 비우기)) · `hub/app.py`(`store_locks()` 순서 바로가기 → 센터 → 분류 → 계정 → 설정 · `reload_stores` 도 같은 잠금 안에서) · 테스트 `RestoreLockTest` 2건.
  재현 성공(옛 코드): 복원이 shortcuts.json 을 쓴 직후 다른 스레드의 바로가기 추가가 옛 메모리 목록으로 저장 → 복원 내용 사라짐(응답은 성공). 수정 뒤 그 저장은 복원이 끝날 때까지 기다렸다가 복원된 목록 위에 들어간다.
- 검증: pyportal 전량 345/345(새 20) · 새 시험을 옛 코드에 돌리면 19/20 실패(통과 1건은 '변하지 않은 경로' 고정 시험) · 변이 17/17.

- **결정(56~75 남긴 것) G2 — 읽기 오류 ≠ 손상 · 공용 로더 정리 — 기록 초안**

- 공용 로더 → `server/src/util/jsonFileLoad.js` 새 파일(`readJsonFile` 넷 판정 — 단계로 가름(e.code 유무 아님) · `makeJsonFileReader` 30초 재읽기 간격 · `makeJsonFileLoader` = reader + `makeSettingsLoadError` 등록 · `refusal(what)` 409 본문 · `marker()` 응답 표지) · `util/settingsLoadError.js readError(e, { retryMs })`(다시 읽는 로더는 '재시작 없이 풀림' 문구 · 이어지는 읽기 오류는 처음 시각 유지). COMMON.md 의 `jsonObject.js parseJsonObject` 를 기본 parse 로 넓혀 썼다(새 헬퍼는 '읽기 단계' 만 더함). 회귀 `server/test/decideG2.test.js` U 2건.
- 70 ① fleet-tags · fleet-assign → `insights/fleetTags.js` · `fleetAssign.js` 로더 전환(읽기 오류 원본 유지 · 캐시 안 함 · 구간 경계에서 `bumpFleetRev` · 손상 보존 + 서비스 점검 등재 · 쓰기 거절 settings-unreadable) · `routes/insights.js`(PUT /fleet/tag · /fleet/assign 409 · assign-bulk 는 레지스트리 바꾸기 전 409 · GET /fleet `fleetStoreErrors` 표지) · `routes/api/bmUsage.js` 용도 태그 저장 409(한 줄) · 웹 `FleetInventory.jsx` 배너. 남은 것: fleetGhostReport 의 unreadable 목록에 이 두 파일은 넣지 않았다(읽지 못하면 그 파일의 유령 키가 0이라 지울 것이 없음).
- 73 ① 게시판 · 공지 → `bulletin/store.js`(파일별 로더 2 · 오류 중 캐시를 믿지 않고 매번 재판정 — 보존본 복구 · 권한 수정이 재시작 없이 풀림 · 모든 쓰기 `loadForWrite` 409 · 확정 = 빈 목록 파일) · `routes/api/bulletin.js` GET /notices · /board/posts `loadError` · 웹 `Board.jsx` 배너. 동작 변화: 손상 뒤 새 글이 새 파일에 쌓이던 것 → 확정 · 보존본 복구 전까지 쓰기 409.
- 73 ① 메일 → `mail/settings.js`(로더 · parse 안 openSecretsDeep 그대로 손상 · ownerOnly 확정 · `save` 도 409 던짐 · `mailSaveRefusal` · `mailSettingsLoadError`) · `routes/admin/mail.js` PUT 검증 전 409 · GET `loadError`.
- 73 ③ GET /admin/mail 가림 → `routes/admin/mail.js scopeMailSettings`(전체 범위 = `isFullReadWriteScope` 만 원문 · 범위 관리자는 smtp.user '' + hasUser · defaultTo [] + defaultToCount · kinds.to/cc [] + 개수 · scopedMasked) · 웹 `mailSettingsText.js`(새) · `MailSettings.jsx` · `MailDiag.jsx` 안내 + 저장 버튼 잠금(서버는 원래 requireSettingsOwner 403).
- 73 ① DataCenter → `datacenter/store.js` 로더 · 모든 쓰기(추가 · ensure 백필 · 수정 · 삭제 · 할당 · 순서) 거절 · `routes/admin/collectorsDc.js` 409 + GET `loadError` · 웹 `DatacenterAdmin.jsx` 배너.
- 60/62 IPAM → `ipam/annotations.js` · `overrides.js` 로더 전환(읽기 오류 확정 불가 · 구간 경계에서 rev++ — 원장 캐시 키가 바뀜 · 거절 사유가 읽기 오류/손상을 가름) · `routes/api/ipamExport.js`(쓰기 409 통일 `writeStatus` — 단건 PUT · bulk · annotation 이 400 이던 것 · GET /tools/ipam `manageLoadError` · /vc-ranges · /annotation · /ip/:ip · /manage-meta 표지 · vc-ranges.csv · manage.csv 409 · manage/import 미리보기도 409) · `routes/admin/centralIpam.js` 이전 화면 `remainingLoadError` · 웹 `IpamCore.jsx` · `IpamEditors.jsx` · `VcScanRangeEditor.jsx vcRangesGate`(잠금) · `ScanRangeMigration.jsx` + `scanRangeImportText.migrationVisible`. 화면 사유: api.js sendJson · postJson 이 409 본문을 돌려주고 IpamEditors 가 r.reason 을 그대로 보인다(확인). 남은 것: rangeStore · subnetNotes(60/62 에 이미 읽기 오류 분리)는 로더로 옮기지 않았다 — mtime 캐시라 읽기 오류가 재시작 전까지 남는다(사유 문구가 재시작 안내 — 기존 그대로).
- 60 VM DNS 정책 → `vmdns/policy.js` 로더(읽기 오류 rev 'unreadable' 캐시 안 함 · 손상 rev 'err-…' + loadError · 저장 409 · 확정 = 기본값) · `routes/api/vmDns.js` GET /policy · 본 응답 policy.loadError · PUT 409 · 웹 `VmDnsTool.jsx` 배너.
- 65 ② NFS 정의 → `vmclone/nfsDs.js` 로더 · 추가 거절(code) · 연결 결과 반영은 대상 없음으로 쓰지 않음 · `routes/api/vmClone.js` 409 + `nfsDsLoadError` · 웹 `VmCloneTool.jsx` 배너.
- 65 ① 통신 점검 배정 → `central/linkCheckEdge.js assignedEdgeLinkIds` 등록부 로드 오류면 null · `putEdgeLinkReport` 는 `{registryUnreadable, reason:'registryUnreadable'}` · `routes/central/opsRoutes.js` 지속형 503(보류). 동작 변화: 예전 null 은 '검사 없이 받음' 이었다(주석 의도) → 이제 등록부를 못 읽으면 받지 않음(엣지 다음 주기 재전송).
- 57 PowerScale 점검 설정 → `storage/inspect/schedule.js` 로더(보존본만 남은 재시작 뒤에도 settingsLoadError → 틱 'unreadable' 보류 · nextRunAt null · 저장 409 · 확정 = 기본값 켜짐을 확인받음) · `routes/api/psInspect.js` 409 · 웹 `PsInspectTool.jsx` 배너 문구('기본값으로 돌고 있습니다' → '멈췄습니다').
- 71 재읽기 간격 → `cost/settings.js` · `vmhygiene/settings.js` · `tags/policy.js` `makeJsonFileReader`(서비스 점검 미등재 — 손상 동작은 예전 그대로) · `vcMiscAudit69.test.js` F4 3건 의도 갱신(간격 안 재호출은 디스크를 보지 않음 → 시계를 간격만큼 밀어 다시 읽음).
- 스윕 → `decideG2` 마지막 시험(13 모듈: 로더 import · 같은 try 의 readFileSync + preserveCorrupt catch 금지 · `JSON.parse(fs.readFileSync(` 금지 — PowerScale 상태 파일 1줄 예외) · `audit2633` ① 등록 수 40 → 49(makeJsonFileLoader 같이 셈).
- 문서 → `docs/rules/perf-db.md` 손상 보존 항목에 '읽기 오류는 손상이 아니다 · 공용 로더' 한 줄 정정.
- 변이 15/16(M7 'ensureDatacenter 거절 제거' 는 addDatacenter 거절이 덮어 생존 — 중복 방어 · M7b 'addDatacenter 거절 제거' 는 잡힘).

- **결정 필요 권장안 구현 — 그룹 G3(판정 정확성 · 입력 상한 · 프로비저닝) · 회귀 `server/test/decideG3.test.js`(12) · web `guestPartText.test.js` · `provisionText.test.js`**

- 68 D1 guestpart 'vm' 판정 단위 → `guestpart/rules.js evaluate`(값 모름 파티션(무시 규칙 밖)이 있는 VM 은 pct null · over false · `partial` · unknown 수) · `report.js`(개요 kpi/vCenter `unknownVms` — 파티션 단위는 null · 상세 VM 행 `unknownParts` · `unknownVmsNote` · CSV 마지막 줄) · `notify.js`(메일 안내 · '새로 넘음' 기억은 값 모름 VM 을 회복으로 빼지 않음 — `_prunedKeysForTest`) · `mailHtml.js unknownNote` · 웹 `guestPartText vmSumText · unknownVmsText`(머리 줄 '값 모름 n개 — 판정 안 함' · KPI 보조 줄) · `docs/rules/storage.md` 한 줄 정정(그 문서에는 '값을 아는 파티션 합계' 문장이 없었다 — 그 표현은 rules.js 머리말이었고 함께 정정) · 동작 변화: C: 9/10 + D: 값 모름 → 예전 90% 초과 → 이제 '값 모름'(목록 · 메일 행에서 빠지고 수로만 보임) · 남은 것: 파티션 단위 VM 행 pct 도 null(표시 안 되는 필드).
- 68 P1 `guestdisk/analyze.js sanitizeGuestDiskVms` → `nn` 이 numOrNull(글자 · NaN · 빈 값 · 음수 · 무한대 → null) · 용량/사용을 못 읽은 파티션은 값 모름(partsUnknown · unknownPaths) · VM 합계 null 은 commitCollection 이 적재하지 않고 skippedVms(중앙 응답 dropped) · 기존 `guestDiskPush2466` 기대값 갱신(0 강제 → null · 값 모름 1 · partCount 0) · 소비처: commitCollection(유한 검사 — 0 · NaN 적재 없음) · DB 이후 경로(vm_latest 는 유한값만) · 남은 것: VM 합계만 못 읽고 파티션은 읽은 VM 도 통째로 빠진다(파티션으로 합계를 다시 만들지 않음 — 보수 쪽).
- 68 P2 경로 표본 가중치 → `storpath/history.js` partial 타깃이 있는 어댑터는 그 표본에서 통째로 뺀다(그 타깃만 빼면 분배가 0 몫으로 더 틀린다 — 다르게 구현) · `weightsFor` excluded · excludedOf · `sanswitch/attribution.js` 근거 문구 '표본이 빠진 경로 n개 제외' · splitInfo.excludedPartial · 실측을 못 쓰면 '실측 비율을 쓰지 않음(제외 n개)' · 평균 속도 × 창 재설계 없음.
- 69 ① 하루 막대 첫날 → `vmchanges/analyze.js daySeries`(since 가 걸친 날부터 · 첫 칸 partialFrom) 를 vm-lifecycle 도 씀 · 라우트가 since 를 넘김(`vmLifecycle.js` · `vmChanges.js mv.result({ since })`) · 웹 막대 툴팁 '그 시각부터(기간 첫날)' · 기존 시험 3건 기대값 갱신(7칸 → 8칸: `vmChanges2702` · `ops2706` · `audit2727e`).
- 62 중복 IP 묶음 → `ipam/instantAlerts.js`(DUP_MANY_KEY · `bundled` 목록 · 문구 함수) · `alerts.js`(evaluate 숨은 속성 `bundled` · 묶음 키 해제 문구 '상한(200개) 아래로 내려감 · 중복 n개 남음(개별 알림으로 계속)' · 묶음 보류 키의 시한 만료는 severity 'info' '묶음으로 대체: … — 개별 상태 모름' 기록 · resolved 구독자에게 보내지 않음) · 남은 것: 묶음 키 끝 기록은 severity 'resolved'(묶음 알림 자체는 끝났다 — 구독자에게는 사실대로 바꾼 제목으로 간다).
- 60 공유 토큰 보고 기록 상한 → `ipam/scanStore.js admitReport`(central/edgeRecord `admitAgent` 재사용 · 상한 EDGE_MAX_AGENTS · 설정에 등록된 에이전트 · LOCAL 은 언제나 · 넘침은 콘솔 + `agentReportsCapStatus()`) · recordAgentReport/Incomplete 둘 다 · 남은 것: 넘친 사실을 실행 로그(opsRoutes recordScanLog)에는 싣지 않음(다른 파일 — 제안).
- 57 · 58 env 상한 → `util/envNumber.js envPositive({ max })` · `envPort` · `ENV_INT_MAX` · 포트 env 9곳(xtremio · unity · arrayPerf 3 · powerstore · vplex · powermax · isilon) · 시한 4곳(poller 2 · cliSsh · collectRequests) · SAN MAX_RUNS 2 · ACTIVITY_MAX 2 · 넘으면 기본값(잘라 쓰지 않음).
- 67 LLM 동시 실행 상한 → 새 `llm/limit.js`(LLM_MAX_CONCURRENT 기본 2 · 1~16) · nlSearch(LLM 켜짐일 때만 자리 · 없으면 429 오류 — 폴백으로 바꾸지 않음) · chatOps(요청 한 자리 · 안의 검색은 slotHeld) · 라우트 2곳 429 + Retry-After 5.
- 74 ① 프로비저닝 잠근 칸 → 웹 `VmProvision.jsx` 폴더 · 리소스 풀 · 프로파일 disabled readOnly + '아직 적용되지 않음(원본 VM 위치 · 데이터스토어 기본 정책)' · 불러온 값 안내(`provisionText.lockedPlacementText`) · 서버는 그대로(placementNotApplied) · 남은 것: `/provision/placement` 는 여전히 폴더 · 풀 목록을 라이브로 읽는다(화면이 더는 쓰지 않음 — 제안).
- 74 ② LIVE 결과 추적 → `provision/reconfig.js waitTask` export(옵션 · timeout 표지 · 시한 뒤 한 번 확인) · `vsphere.js trackTask`(취소 없음 · 조회 실패 = unknown) · `jobs.js cloneAndTrack · jobStatusOf`(running → submitted → done/error/unknown · completed_with_unknown · 대기는 같은 풀 안 — 동시 복제 실행이 CONCURRENCY 로 묶임 · PROVISION_TASK_TIMEOUT_MS 기본 60분) · 사양 변경 시간 초과 문구도 'vCenter 에서 계속될 수 있음' · 웹 provisionText 라벨 · 기존 `provisionText.test.js` F8 기대값 갱신.
- 74 ③ 서브넷 → `provision/spec.js subnetRangeError`(마스크 · 게이트웨이 서브넷 밖 · 네트워크/브로드캐스트 포함 · /31 · /32 · 비연속 마스크는 판정 안 함) · 주 NIC · 추가 NIC 연속 IP.
- 74 ④ 사양 변경 잠금 → `reconfig.js tryLockVmReconfig`(VM id · 토큰 · 시한 15분) · `routes/admin/collectorsDc.js` 409 busy + finally 해제.
- 바꾼 기존 시험(의도 변경): `guestDiskPush2466`(0 강제 → null · 값 모름) · `vmChanges2702` · `ops2706` · `audit2727e`(막대 7 → 8칸 · 첫날 포함) · `unitySshBudget2528`(env 읽는 꼴이 envPositive 로 바뀌어 기본값 정규식 갱신 — 산수 고정은 그대로) · web `provisionText.test.js`(F8 '제출됨' → 결과 추적 라벨).
- 시험: decideG3 12/12 · 관련 기존 서버 시험 239파일 2,365건 중 2,361 통과 · 4 실패 → unitySshBudget2528(갱신 뒤 통과) + 3건(audit2731g5a 루프 정지 396ms · audit2733j_ipamSubnets fetch failed · audit2769b preflight)은 다른 에이전트 동시 실행 부하 중 실패, 단독 재실행 통과 · web vitest 관련 8파일 127 통과 · eslint 바꾼 웹 8파일 통과.
- 변이(격리 사본): 18건 — 첫 판 17/18, 생존 1건(waitTask '시한 뒤 한 번')은 변이가 수정 전 코드를 재현하지 못한 약한 변이 → 수정 전 while 꼴로 다시 → 잡힘. 18/18.
- 남은 것(제안 · 메인): scanStore 상한 거절을 실행 로그(routes/central/opsRoutes.js recordScanLog)에도 · `/provision/placement` 라이브 폴더 · 풀 조회는 화면이 더 쓰지 않음 · docs/COMMON.md 재생성(envPort · ENV_INT_MAX · TCP_PORT_MAX · llm/limit.js) · Chromium 미실행.
- (조정 — 메인 지시) 74 ② 제출 · 추적 분리 → 새 `provision/taskTracker.js`(submitOne · fetchStatesBatched · trackTasks · runLiveVms): 제출은 CONCURRENCY 풀 그대로(결과 대기 없음) · 추적 고리는 '제출됨' 작업 id 를 TRACK_CHUNK(100)씩 묶어 PROVISION_TRACK_POLL_MS(15초)마다 조회 · 묶음 동시성 2 · VM 마다 제출 시각 + PROVISION_TASK_TIMEOUT_MS(60분) · 시한 뒤에도 한 번 확인 · 작업 취소 없음 · vCenter fault(ManagedObjectNotFound) 묶음만 하나씩 재조회(연결 오류는 재조회 안 함) · 제출이 끝나면 대기 고리가 바로 깸 · `vsphere.js fetchTaskStates`(retrieveManyObjectProps · MoRef 꼴 검사) · `jobs.js` 작업 목록 보존 `provision-runs.json`(디바운스 · 상태 파일 규약 이름) · 재기동 = submitted/running → unknown '재기동으로 추적 중단', queued → error · 멈춘 submitted 는 시한 + 여유 뒤 정리(sweepStale) · 시험 decideG3 15/15 · 변이 9/9 · 관련 482건 통과.

- **결정 권장안 반증(적대적 재검토) — 기록 초안**

- **결정 G1b 반증(서비스 허브 · `pyportal/tests/test_rebut_decide.py` 5건)**: 확정 0 · 추정 0 — 고친 것 없음(깨뜨리지 못함 — 깨뜨리려던 경로를 시험으로 고정).
  · fail-closed 고리 없음(재현 시도): 업그레이드 직후(옛 `.corrupt.*` 만 남음) · 빈 파일 · 읽기 오류 뒤 회복 → 첫 기동에 한 번만 끊고 재기동 3회 동안 다시 끊지 않음 · 그 사이 로그아웃 토큰 부활 없음.
  · 복원 잠금 교착 없음: 복원 2 + 바로가기 추가 · 센터 삭제+재배정 · 분류 삭제+재배정 · 설정 · 계정 · 백업 생성 · 상태 조회 9스레드 8초(스크래치) / 1.5초(시험) — 전부 끝남. 잠금 순서를 거꾸로 바꾼 변이는 시험이 교착으로 잡는다.
  · E1 가드: 수동 4 · 자동 3 스레드 4초(예외 5% 섞음) — 겹침 0 · 끝나면 가드 해제 · 예약 잔류 0.
  · 본인 비밀번호: 대소문자 · 퍼센트 인코딩 · 끝 공백 경로는 set_password 정확 일치라 우회 없음(관리자 자기 자신을 '다른 계정' 경로로 못 돌린다) · 실패 카운터 공유는 로그인과 같은 상한(출발지당 max_fails)이라 증폭 없음.
  · 백업 이름: 하드 링크 실패 대체 경로 · 옛/새 이름 섞인 정리 순서 · `_resolve`(basename + 정규식 + resolve 부모 일치) 그대로 — 느슨해지지 않음.
  **남긴 것**(결정 · 관찰): ① 읽기 오류가 **계속되는** 동안은 재기동마다 전 계정 tokenVersion 을 올려 전원이 끊긴다(첫 끊음 뒤에는 로그아웃이 계정 단위로 접혀 다시 끊을 필요가 없지만, 못 읽는 파일에 표지를 쓸 수 없다 — 표지를 users.json 등 다른 곳에 둘지 결정) ·
  ② 관리자 토큰을 가로채면 다른 admin 재설정 · 새 admin 생성은 현재 비밀번호 없이 된다 — E3 은 사실상 viewer 보호(관리 동작 재인증 여부 결정) ·
  ③(기존 동작 · G1b 무관 — 재현) 보관 수량이 꽉 찬 상태에서 **가장 오래된 백업을 복원**하면 복원 직전 백업의 정리가 그 백업을 지운다(두 번째 복원 404) — 정리에서 복원 대상 제외 제안 ·
  ④ 콘솔 `--list-users`(읽기 의도)도 폐기 목록이 손상이면 fail-closed(전 계정 tokenVersion 인상 · 파일 이동)를 콘솔 프로세스에서 수행한다(다음 기동과 같은 결과 — 관찰).
  깊이 보지 못한 곳: Chromium(비밀번호 창 · 경고 줄) 미확인 · 다중 프로세스(콘솔 + 서비스 동시 쓰기) 경합은 코드 읽기만.

- **결정 G1a 반증(서버 보안 · `server/test/rebutDecide.test.js` 3건)**: 확정 3(낮음 3) · 추정 1 — 변이 5/5.
  고친 것 R1(64 F7 — 재현): 서명 시각 창(±10분) 밖으로만 거부된 script · ssh 항목은 엣지 assignKey 가 중앙과 같아 다시 내려오지 않아 시계를 맞춰도 **재시작 전까지 영원히** unknown(보류에 시한 없음 — 기록의 '남은 것' 첫 항목) →
  `rma/agent.js` 받을 때 HMAC 은 맞고 창만 벗어난 항목이 있으면 `refetchAt = now + SKEW_MS` · 폴 본문 assignKey 는 `scheduleAssignKeyForPoll`(시각이 지나면 '' — 중앙이 새 서명으로 다시 내려보냄, 10분에 한 번) · 서명 없음 · 불일치는 시간으로 풀리지 않아 주기 재요청 없음(중앙 비밀번호를 고치면 `:k` 지문이 바뀐다) ·
  사유 문구 '재시작하면 → 10분 안에 다시 받아 다시 판정(재시작해도 됨)'(`rma/signing.js`).
  R2(64 F2): 자동 되돌림을 포기한(revertGaveUp) 뒤 확정 거절이 '자동으로 되돌렸거나 **곧 되돌립니다**', 새 적용 거절이 '먼저 **확정하거나** 되돌리세요' — 둘 다 사실이 아님 → `hostaccess/service.js GAVE_UP_TEXT`(수동 조치 필요 · 되돌림이 성공해야 새로 적용).
  R3(66 ① — 재현): 표시 이름이 겹친 담당 엣지의 iLO 전용 대역은 `edgeVersionOf` 가 '' 라 '엣지 버전 미상(중앙 재시작 직후이거나 미등록)' 으로 보류 — 진짜 사유(이름 겹침)가 안 보였다(G1a 전에는 첫 항목 버전으로 위임) →
  `central/idracScanPush.js collectorAmbiguityReason` · `iloEdgeGate({ unknownWhy })` · `idrac/scanPoller.js` 가 넘김(보류 판정은 그대로 — 안전 쪽).
  확인(깨지지 않음): 서명 대상 밖 필드로 바꿔치기 — args 값은 서명 · buildTest 가 같은 `String()` 강제라 배열/문자열 · null/'' 바꿔도 동작이 같다 · enabled=false 항목은 내려가지 않는다 · 키 추가는 서명 불일치 ·
  법인 · id 옮겨 붙이기는 서명 대상 · OTP 1회용은 `ctr <= minCounter` 엄격 + 동기 읽기·쓰기라 run ↔ 스케줄 저장 사이 재사용 불가 · 스케줄 쓰기 경로는 PUT 하나(test 필드가 게이트와 저장에 같은 값) · 기존 script 항목의 사용/중지 · instance 변경도 test 를 보내야 해 게이트를 탄다 ·
  범위 관리자 · operator · 데모는 adminOnly · fullScopeOnly 에서 먼저 막힘 · 되돌림 포기 후 기동은 자동 시도 0 · 시한은 pending 파일로 재시작을 넘는다 · findCollectorByName ↔ agentNameClash 순서 일치(대소문자만 다른 id 는 등록 때 거절) ·
  가림: 토폴로지 내보내기(CSV · JSON)는 adminOnly · 현장 점검(필드 체크)의 LACP 오류 원문은 관리자 + 전체 범위 라우트 · NSX 인증서 범위 판정 4경우 실측.
  추정(낮음): `instance` 는 서명 대상이 아니다 — 응답을 바꿀 수 있는 쪽이 ±10분 안에 같은 법인의 다른 인스턴스로 옮겨 실행시킬 수 있다(같은 법인 · 같은 비밀번호 · 미재현).
  **남긴 것**(결정 필요): http-request(POST) · tcp-send · udp-send 는 danger 아님(엣지 망 안 SSRF · 사내 텍스트 프로토콜(예: Redis)에 임의 바이트 — 사실상 사내 서비스 명령 주입이 가능) · `/tools/rma/deploy`(대상 서버에 root 설치 · RMA_ALLOW_CUSTOM · 재부팅 · 비밀번호 해제를 심을 수 있음)와 `/agents/:agent/password` 는 admin + 전체 범위 그대로 ·
  기록 정정: '옛 엣지/옛 중앙 섞임은 예전 그대로' 는 **새 엣지(RMA_PASSWORD 있음) + 옛 중앙**에서 사실이 아니다 — 중앙이 올라올 때까지 script · ssh 점검이 '서명 없음' unknown(코드 · 기존 시험의 s-unsigned 와 같은 경로).
  깊이 보지 못한 곳: Chromium(원격 명령 OTP 칸 · 되돌림 배너) · hardwareGpu · bmstor 의 이름 겹침 null 처리 화면 · CSV · 메일 경로의 vcInfo 오류 원문(해당 경로를 찾지 못함 — 전수 아님).

- G2(읽기 오류 공용 로더 · 9개 모듈): 이 회차 종료 시점까지 커밋을 받지 못해 보지 않았다.

- **G1a 기록 정정**(사실과 다른 두 줄): ① '옛 엣지/옛 중앙 섞임은 예전 그대로' 는 사실이 아니다 — **RMA_PASSWORD 가 있는 새 엣지 + 옛 중앙**이면 중앙이 올라올 때까지 외부 스크립트 · SSH 점검이 '서명 없음' unknown 이다(비밀번호 없는 엣지 · 프리셋 점검 · 옛 엣지는 예전 그대로) ·
  ② '남은 것: 시각 창(±10분) 밖으로 거부된 항목은 스케줄 · 비밀번호가 바뀌거나 RMA 를 재시작해야 다시 받는다' 는 반증 R1 로 해결했다(SKEW_MS 뒤 첫 폴에서 다시 받음).

- **결정 구현(반증 '결정 필요' → 사용자 '권장안대로' · `pyportal/tests/test_rebut_decide.py` D1~D3 · `server/test/rebutDecide.test.js` R4~R6)** — 변이 16/16(허브 8 · 서버 8).
  · D1 허브 복원 정리(재현된 데이터 손실): 복원 직전 백업의 정리가 **지금 복원하는 백업**을 지우지 않는다(`backup.restore` → `create(protect=…)` · `_prune_locked(protect)` — 보관 수량을 한 개 넘길 수 있고 다음 정리에서 맞춤 · 정리 결과 kept 는 실제 남은 수).
  · D2 허브 읽기 오류 지속: 첫 fail-closed(계정 tokenVersion 인상이 성공했을 때만)가 `session-revoked.failclosed.json`(0600 — 컷오프 · 못 읽은 파일의 크기 · mtime_ns · inode · 인상 수)을 남기고, 재기동 때 **같은 파일 상태로** 여전히 못 읽으면 tokenVersion 을 다시 올리지 않고 그 컷오프만 메모리에 되살린다(화면 · 감사 `resumed`).
    파일이 바뀌었거나 · 표지가 없거나 · 표지가 깨졌거나 · 그 사이 로그아웃을 계정 단위로도 남기지 못했으면(표지를 지운다) 예전처럼 다시 끊는다 · 다시 읽히면(정상 · 없음) 표지를 지운다.
    남은 것: 읽기 오류 + users.json 쓰기 실패 + 표지 삭제 실패가 겹치면(같은 폴더 권한 장애) 그 사이 로그아웃 토큰이 재기동 뒤 통할 수 있다(추정 · 미재현 — 예전 '이중 장애' 와 같은 부류).
  · D3 허브 관리 재인증: admin 계정 만들기 · 다른 admin 비밀번호 재설정 · 다른 계정을 admin 으로 올리기는 **요청자 본인의 현재 비밀번호**(`_verify_current_password` 하나 — 같은 출발지 카운터 · 잠금 · 감사 user.create/user.update/user.password fail) · viewer 대상 · 낮추기 · 중지 · 삭제는 그대로 ·
    화면: 사용자 추가 폼은 역할이 admin 일 때만 '내 현재 비밀번호' 칸 · 비밀번호 창은 본인 또는 admin 대상일 때 · README. 기존 시험 2곳(`test_audit_full31` admin 생성 · 재설정, `test_decide_g1b` `_add`)에 currentPassword 를 넣었다(의도된 변경).
    남은 것: 중지된 admin 을 다시 켜는 것(enabled true)은 게이트 밖 — 결정 범위 밖이라 두었다.
  · R4 RMA 스케줄 서명 v2: 서명 대상에 인스턴스(`scheduleSignInstance` — 중앙 rma-poll 과 같은 형식 규칙 · 밖이면 default · 소문자) · 접두 'rma-schedule-v2' · 배정 지문 `scheduleSignKey` 도 v2 —
    옛(v1) 서명은 엣지에서 불일치로 실행하지 않고, 중앙 assignKey 가 바뀌어 다음 폴에서 새 서명 사본을 곧바로 다시 내려보낸다(10분 재요청은 시각 창 전용 — 불일치는 지문 변경으로 다시 받는다). 기존 시험 `decideG1a` 는 엣지 RMA_INSTANCE 고정 + 검증에 instance 를 넘기게 고쳤다(의도된 변경).
  · R5 RMA 위험 등급: tcp-send · udp-send danger · http-request 는 POST 또는 본문이 있으면(`commands.js presetDanger` · 카탈로그 `dangerIf`) 소유자 등급 + 본인 OTP · GET 은 그대로 · 웹 `remoteCommand.js presetArgsDanger`(서버 시험이 같은 입력 10개로 대조) · 확인 창 · OTP 칸이 같은 판정.
  · R6 `/tools/rma/agents/:agent/password`(설정 · 해제) · `/tools/rma/deploy` 도 `ownerOtpThen`(소유자 등급 먼저 — 권한 없는 요청이 OTP 를 소모하지 않게) · 웹 설정 창 · 배포 창에 OTP 칸 + 등급이 아니면 잠금 · 기존 시험 `audit2731g4a_changeContract` 의 계정을 소유자 + OTP 로(의도된 변경).
    남은 것: `/tools/rma/deploy/remove`(인스턴스 제거) · `/deploy/list` 는 admin + 전체 범위 그대로(결정 범위 밖).
  깊이 보지 못한 곳: Chromium(허브 사용자 폼 · 비밀번호 창, 원격 명령 설정 · 배포 창 OTP 칸) 미실행.

- **결정 권장안 G2 · G3 반증(적대적 재검토 · 커밋 7b76f6c4 · `server/test/rebutDecideG23.test.js`)**: 확정 4(중간 1 · 낮음 3) · 추정 3 — 고친 것 R1(중간 · 73 ③ 덜 고침 — 재현) GET /admin/mail 이 settings 의 수신자 목록은 가렸지만 **같은 응답의 status.history[].to**(실제 보낸 수신자 주소)를 쓰기 범위만 제한된 관리자(조회 전체)에게 그대로 실었다 — scopeMailStatus 가 조회 범위 축만 봄 → `routes/admin/mail.js maskMailHistoryRecipients`(가림 기준 = settings 와 같은 isFullReadWriteScope · 주소 대신 toCount · historyMasked — 화면은 to 를 그리지 않아 웹 변경 없음) · R2(낮음 · 68 D1 형제 — 재현) `guestpart/notify.js prunedKeys` 가 값 모름을 p.unknown 하나로 봐서, evaluate 가 판정하지 않은 VM(용량 0 파티션 — 작은 파티션 무시 끈 설정)을 회복으로 빼 다음 초과가 다시 '새로 넘음' 메일이 됐다 → evaluate 와 같은 기준(`p.unknown || pctOf(...) == null`) · R3(낮음 · 74 ② 성능 — 실측) provision-runs.json 3초 디바운스 직렬화가 50작업 × 500대에서 매번 약 40ms(이름 · 사유가 긴 최악 75~136ms) 이벤트 루프를 막음 → 끝난 작업의 직렬화 결과를 기억(키 = 작업 상태 + VM 상태별 수 · 같은 바이트 확인 · 실사용 규모 약 40 → 4ms) · R3' `runJob` 의 vCenter 설정 없음 경로만 저장(persist)이 빠져 다른 저장이 없으면 재기동 뒤 '재기동으로 중단 — 제출하지 않음' 으로 바뀌어 보이던 것(코드 읽기 · 한 줄). 변이 3/4(R1 · R2 · R3 잡힘 — R3b '끝난 작업이 바뀌면 기억을 버림' 은 지금 끝난 작업을 바꾸는 경로가 없어 시험으로 만들 수 없는 방어 분기). **반증 실패(정상 확인)**: 읽기 오류 뒤 30초 재읽기 회복(공용 로더 · fleet · 게시판 · 메일 — 기존 시험) · 회복 전 409 / 회복 뒤 쓰기는 동기 경로라 경합 없음 · 읽기 오류 ↔ 손상 번갈아: 읽기 오류는 옮기지 않고 손상만 옮김 · 서비스 점검 확정은 읽기 오류에 not-confirmable · 400 → 409 바뀐 웹 호출부(DatacenterAdmin · Collectors · FleetInventory · BmProfileTab · Board · 공지)는 postJson · sendJson 이 409 본문을 돌려주고 모두 r.ok 를 본다 · 통신 점검 503 은 정상 등록부(파일 없음 포함)에서 null(오탐 없음) · LLM 자리는 finally 해제 + Ollama 호출이 AbortSignal.timeout(본문 포함)이라 누수 없음 · 사양 변경 잠금 try/finally · env 상한은 0 → 기본값이 예전과 같음(0 이 의미 있는 env 없음) · 69 막대 8칸 — CSV 는 이벤트 행이라 칸 수와 무관 · 추적 고리는 제출 끝 + 대기 없음이면 끝나고 VM 마다 제출 시각 + 시한. **남긴 것**: ① 손상 409 사유 '손상 보존본을 되돌리세요' 에 '재시작' 이 빠졌다(재현 — G2 전 문구는 '되돌리고 재시작하세요') — annotations · overrides · 메일 · NFS 정의 · VM DNS 정책 · PowerScale 점검은 손상 상태를 캐시해 되돌려도 재시작 전까지 409 이고 확정은 file-present('재시작') — 문구는 util/jsonFileLoad.js refusal(범위 밖 — 제안(메인): 옵션으로 '되돌린 뒤 재시작' 을 붙이거나 오류 중에는 캐시를 믿지 않게) · 같은 파일 confirmSettingsDefault 의 읽기 오류 detail '재시작하세요' 도 30초 재읽기와 어긋남 ② 73 ③ 가림 기준과 다른 경로(추정 — 코드 읽기): `/tools/link-check/targets` 의 set:smtp facts.user(SMTP 계정) · `/tools/storage-usage/mail` adminTo(기본 수신자 주소)는 fullScopeOnly(GET 은 조회 범위만)라 쓰기 범위만 제한된 관리자에게 보인다 — 같은 기준을 걸지 결정 필요 ③ 사양 변경 잠금은 3분 시간 초과에서도 풀린다 — vCenter 작업이 계속 돌 수 있어 두 번째 요청이 디스크 · NIC 추가를 겹쳐 보낼 수 있다(설계 — 결정 필요) ④ IPAM 예약 · 메모 읽기 오류 회복의 ipam.db 반영은 누군가 load() 를 부를 때까지 — 화면을 안 열면 원장 전량 확인(LEDGER_FULL_CHECK_MS 10분)이 부를 때(추정 — 코드 읽기) ⑤ 통신 점검 보고 1건에 등록부를 세 번 읽고 복호(assignedEdgeLinkIds · registryLoadError ×2 — 개선 제안) ⑥ provision-runs.json 읽기 오류면 프로세스 수명 동안 저장을 멈춘다(재시도 없음). 깊이 보지 못한 곳: vmdns/policy.js · storage/inspect/schedule.js 의 rev · 틱 회복 경로를 실행으로 확인하지 않음(코드 읽기만) · fetchTaskStates 의 SOAP 시한(soapClient) 값 · bulletin 쓰기 예약(writer)과 로드 오류의 경합 · 웹 화면 Chromium 미실행(화면 변경 없음).
- **결정 G2 · G3 반증 후속(권장안 구현 · `server/test/rebutDecideG23.test.js` 후속 ①~⑥ · web `storageUsageText.test.js`)**: ① 가림 기준 통일 — `/tools/link-check/targets` 의 set:smtp facts.user · `/tools/storage-usage/mail` · `/tools/isilon-dirusage/digest` 의 adminTo 를 GET /admin/mail 과 같은 isFullReadWriteScope 로(쓰기 범위만 제한된 관리자에게 user '' + hasUser · adminTo [] + adminToCount · adminToMasked — `mail/settings.js maskedMailList · maskedSmtpUser`) · 웹 받는 사람 수는 `storageUsageText.adminToForCount`(가린 주소는 개수만 — 겹침은 최대치) · grep 결과 그 밖의 메일 계정 · 수신자 원문 GET 없음(guestpart · IPAM 보고 · Bareos 는 개수만) ② VM 사양 변경 — 결과 대기 3분 시간 초과면 잠금을 풀지 않고 **같은 세션**으로 그 작업을 잠금 시한(15분)까지 확인(`reconfig.js tryLockVmReconfig().holdUntil · remainingMs · continueWaitOnTimeout` — 새 로그인 없음 · 확인 뒤 로그아웃) · 두 번째 요청 409 `reconfigBusyBody`(pendingTask — '앞 사양 변경 작업이 vCenter 에서 아직 진행 중일 수 있습니다') ③ 공용 로더 오류 상태 캐시 — `jsonFileLoad.js recheckDue()`(오류 동안 30초 간격 재판정 — 정상 경로는 그대로 캐시) 를 9 모듈(annotations · overrides · 메일 · NFS 정의 · VM DNS 정책 · PowerScale 점검 · 게시판 · DataCenter · fleet 2)에 적용 → 보존본을 되돌리면 재시작 없이 풀림(DataCenter · fleet 은 mtime 으로 곧바로) · 손상 409 사유 '되돌린 파일은 30초 안에 다시 읽어 재시작 없이 풀립니다' · 확정의 읽기 오류 · file-present 안내도 다시 판정하는 로더면 '재시작 불필요'(`settingsLoadError.js recheckMs`) · 게시판은 오류 중 요청마다 readdir 하던 것이 30초 간격으로 ④ IPAM 예약 · 메모 — 오류 동안 30초 뒤 스스로 재판정하는 타이머(unref · 오류 없으면 없음) · 회복(읽기 오류 · 손상 → 정상)이면 rev++ → 다음 갱신 주기의 원장 입력 지문이 바뀌어 ipam.db 재생성(store.js 는 바꾸지 않음) ⑤ 통신 점검 보고 1건의 등록부 읽기 · 복호 3번 → 1번(`registryLoadError({ skipLoad })` · assignedEdgeLinkIds ctx) ⑥ provision-runs.json 기동 읽기 오류 — 공용 reader(손상과 구분 · 30초 간격) · 원본을 덮지 않고(저장 보류) 스스로 재시도 · 회복하면 그동안의 새 작업과 합쳐 저장 재개 · GET /provision/jobs `storeError` · 화면 최근 작업 위 사유. 변이 12/12(M6b '보류 해제' 는 첫 판에서 생존 → 보류 중 변경을 일으키는 시험으로 보강 뒤 잡힘). **남긴 것**: 서비스 점검 목록은 보존본을 되돌린 뒤 그 모듈이 한 번 불려야(30초 간격) 오류가 지워진다 · ⑥ 의 '새 작업과 합치기' 는 코드 읽기로만 확인(새 작업을 만드는 createJob 은 스냅샷 원본이 필요해 시험하지 않음) · ② 의 실제 vCenter 경로(reconfigVm 이 시간 초과 뒤 세션을 넘김)는 소스 대조 + continueWaitOnTimeout 단위 시험까지(가짜 vCenter 없음).


## 전체 점검 이어서 — 76~87회차(2026-11-17 · 사용자 '버그 및 개선 가능한 기능 계속 진행해줘, 버그나 개선 가능한 기능이 나오지 않을때 까지 계속 진행, 최대 30번 진행' · 표준 검증 · 반증마다 남긴 결정은 권장안대로 · v3.18.9)

- 진행: 영역 3 + 반증 1 을 겹쳐 돌렸다(proxy · bmusage 4분할 · PDU/중계 점검 · central 코어 · 엣지 워커 · 업그레이드). 반증 회차가 그 회차들이 남긴 '결정 필요' 를 권장안대로 함께 구현했다(사용자 '결정 필요한 것은 권장 사항으로 진행해줘').
  함께 실은 것: 남은 결정 3건(허브 중지 admin 다시 켜기 재인증 · RMA 원격 제거 소유자+OTP · 서비스 점검 목록 즉시 회복 — 단순안은 게시판 덮어쓰기 데이터 손실이라 구조 변경) · 등록부 9개 읽기 오류 ≠ 손상 · CSV 빈 칸 = 유지 · 시험 561개 임시 폴더 정리.
- **12회 모두 결함이 나왔다**(조기 종료 조건 미충족). 데이터 손실 계열이 가장 많았다: SSH 키 봉인본(77 F1 · 79 R1 복원) · portal.env(84 F3 · 87 R1 복원) · 보존 정리(82 F2 → 83 R1 덜 고침) · 배포 대상 등록부(85 F1) · 프록시 등록부(76 F5) · 월 마이그레이션(81 F1).
- **작업 방식 교훈**: ① 같은 파일을 쓰는 **다른 경로**(백업 복원 · 엣지 pull · 자동 경로)가 반증마다 나왔다 — '읽기 오류를 없음/손상으로' 는 그 파일을 읽는 모든 경로를 grep 할 것(79 R1 · 87 R1 은 백업 복원).
  ② '멈춤' 으로 고치면 그 멈춤에도 시한 · 상한이 필요하다(82 F2 정리 멈춤 → 83 R1 DB 무상한 · 상한 보존으로 정리). ③ 동시 에이전트가 같은 파일을 변이 검증으로 되돌리는 사고(79 → routes/api/pdu.js) — 변이는 격리 사본에서.
  ④ 생성 문서(ARCHITECTURE.md)는 src 를 바꾼 모든 커밋 뒤 다시 만들 것(v3.18.8 verify 실패 원인 — 메인 실수).
- **원격 접속 게이트웨이(76회차 · `proxyAudit76`)**: 확정 5(중간 4 · 낮음 1) · 추정 0 · 개선 1 — 고친 것 F1(중간) **RDP 중계가 guacd TCP 조각을 그대로 WS 메시지로 보냈다** — 브라우저 guacamole-common-js 1.5.0 WebSocketTunnel 은
  메시지마다 따로 파싱해 명령 중간에서 잘린 메시지의 그 명령(img · blob · sync)이 버려지고 다음 메시지 앞머리도 버려졌다(실제 라이브러리로 재현 — 실 guacd 의 조각 경계는 미측정 · TCP 의미 근거) →
  `guacdTunnel.js guacCompleteEnd · makeGuacRelay` 완전한 명령 단위로만 보냄 · 길이는 유니코드 글자 수 · StringDecoder 로 UTF-8 조각 경계 · 형식 오류 · 4MiB 넘는 명령은 사유를 말하고 닫음 ·
  F2(중간 — 포탈 쪽 재현 · HAProxy 거부는 2.8.0 cfgparse.c 원문 근거) 매핑 이름이 \r\n\t 만 지워 quick-connect(remote.access)의 NUL 이 SSH 배포 블록 주석에 들어갔다 — 'Stray NUL character' 치명 오류로
  그 프록시의 **전 매핑 배포**가 실패(R5-E5-4 와 같은 모양 · relaytopo INJ-02 의 형제) → `registry.mappingNameText`(제어 문자 전부 · 저장과 블록 생성 둘 다) ·
  F3(중간) **지워진 중계 프록시의 매핑이 기본 프록시 + 같은 공개 포트로 접속**(getProxyById 폴백 — 공개 포트는 프록시마다 따로 매겨 다른 매핑의 대상) — 전체 범위 계정의 SSH 비밀번호 · RDP 티켓이 다른 장비로 갔다
  (호스트키 관찰 모드면 못 막음 · 범위 계정은 중계 대조가 이미 막음) → `registry.mappingProxyOf`(없으면 null) · SSH 4404 / RDP 1011 'mapping-proxy-gone'(티켓 소비 전) · `.rdp` 409 · 매핑 목록은 주소를 숨김(`proxyGone`) · 웹 사유 문구 ·
  F5(중간 · 데이터 손실) `remote-access.json` 읽기 오류(EIO · EACCES)를 손상으로 보고 원본을 보존본으로 옮긴 뒤 다음 매핑 저장이 중계 · 배포 자격증명 · 남의 매핑이 빠진 파일을 썼다(재현) →
  공용 `makeJsonFileReader`(읽기 오류는 원본 유지 · 캐시 안 함 · 저장 409 `settings-unreadable` · 30초 뒤 다시 읽음 — 손상은 예전처럼 보존본) ·
  F4(낮음) guacd 호스트 '[fd00::5]' 대괄호째 접속해 ENOTFOUND(경고 판정은 대괄호를 벗겨 '[::1]' 을 같은 호스트로 봄) → 벗겨서 접속. 개선: `touchMapping` 쓰기 실패(디스크 가득 등)는 던지지 않음(WS 처리기 안 — 처리기 밖 '[fatal]' 방지).
  기존 시험 기대값 변경 1: `securityAudit2026-08-17` 의 자격증명 스토어 스윕에서 proxy/registry 는 공용 읽기(손상 보존은 reader 가 함)를 보게 — 동작은 proxyAudit76 이 실제 파일로 고정. 변이 12/12.
  **남긴 것**: RDP 동시 세션 상한 없음(guacd 는 연결마다 RDP 프로세스 — SSH 의 80 · 계정당 20 같은 상한을 RDP 에도 둘지 결정 필요 · v2.770 이후 계속 남음) · 중계 프록시 삭제가 그 프록시의 매핑을 남긴다(삭제 거부 또는 함께 정리 — 결정) ·
  임시 매핑 만료가 열린 세션(24시간 넘게 쓰는 중)도 지운다(touchMapping 은 접속 시점만 — 판독, 미재현) · Data Plane `applyMapping` 이 이미 있는 backend 를 다시 만들려 해 재적용이 동작 중인 매핑을 error 로 표시할 수 있다(추정 — Data Plane 미실행) · registry 를 서비스 점검(makeJsonFileLoader)에 등재할지.
  깊이 보지 못한 곳: `sshExec.js`(794줄 — 호스트키 · connect · exec 만, execAnswered · SFTP 는 훑음) · 실 guacd · 실 HAProxy 실행(둘 다 미설치 — 원문 근거) · 화면 변경(매핑 목록 두 칸 · 중계 삭제 매핑만) Chromium 미실행.

- **베어메탈 사용률 2차 ① — 온보딩 · SSH 키 · 정비 창 · 로그(77회차 · `bmusageAudit77`)**: 확정 6(중간 1 · 낮음 5) · 추정 0 — 전부 고침(34회차 '남긴 것' 중 이 범위분).
  F1(중간) `ssh-keys.json` **읽기 오류(EACCES · EIO · EISDIR)를 손상으로 보고** 봉인본(백업에 개인키가 없어 유일한 사본)을 `.corrupt.*` 로 옮김 — 권한을 바로잡아도 저장소가 빈 채
  (보존본만 남아 재시작 뒤에도 오류) 키 인증 수집이 전부 끊김(재현: readFileSync EACCES) → 공용 `util/jsonFileLoad.js`(makeJsonFileReader) — 원본 그대로 · 쓰기 거절(`readError` 문구 따로) ·
  30초 간격 재읽기로 스스로 풀림 · 점검용 읽기(diskDrift · plainStoredKeyIds)는 `preserve:false` · F2 `bm-onboard-edge.json`(중앙 엣지 배포 목록) 같은 꼴 → 같은 수정(객체 아닌 JSON 은 손상) ·
  F3 `bm-onboard-applied.json`(엣지 적용 상태) 읽기 오류에 원본을 옮기고 그 자리에 lost 파일을 써 ‘만든 항목’ 목록을 잃고 7일 lost 보류 → 옮기지도 쓰지도 않고 `readError` · 그 판은 적용하지 않음
  (적용하면 끝에 빈 created 로 원본을 덮는다 — 등록부를 건드리기 전에 멈춤) · F4 `maintenance-windows-deployed.json` 읽기 오류에 원본을 옮김 → readJsonFile(못 읽음은 어느 쪽이든 억제하지 않는 쪽) ·
  F5 `maintenance-stats.json` 읽기 오류에 원본을 옮기고 0 부터 세어 다음 저장이 0 으로 덮음 → 읽기 오류 중 저장 건너뜀 · 재읽기 · F6 키 저장소 손상 사유가 V8 JSON.parse 원문(파일 조각 약 20자 — 따옴표)
  그대로 ‘키 저장소 다시 읽기’ 응답에 실림(재현) → `safeLoadText` 요약. 개선: 정비 창 파일 읽기 오류도 로드 오류 상태(서비스 점검 · 중앙 배포 503 표지 — 확정 불가)에 올림 ·
  키 점검(sshaccess/check.js) · 라우트 503 문구가 읽기 오류와 손상을 가름. 로그 정규식 ReDoS 측정(규칙 58 + 파서 · 분류 34 · 길이 2배 비율 · 적대 입력 25종 × 꼬리 3종) — 최악 0.04ms/2,000자 · 비율 ≈2(선형) — 결함 아님.
  변이 9/9. **남긴 것**: 정비 창 파일(`maintenance-windows.json`) 읽기 오류는 재읽기 간격이 없다(요청 · 주기마다 다시 읽는다 — 죽어 가는 디스크의 EIO 면 매번 블로킹 가능 · 추정 · 71회차와 같은 꼴) ·
  `sanitizeLogView` 의 `to`(엣지 시각)는 수신 시각으로 자르지 않는다(화면이 쓰지 않아 영향 없음 — 낮음) · 같은 읽기 오류 꼴이 범위 밖 bmusage 파일(monthStore 등 — 다음 회차 몫)에 남았는지는 보지 않았다.
  깊이 보지 못한 곳: 정비 창 합 규칙(coverNeedsOwner)과 라우트 승인 등급 · 온보딩 분석(importAnalyze 556줄)의 묶음 판정 · 로그 view/command 의 범위 · 웹 화면(Chromium 안 봄 — 화면 변경 없음).

- **PDU · 전력 · 중계 점검(78회차 · `pduPowerAudit78`)**: 확정 8(높음 0 · 중간 6 · 낮음 2) · 추정 2 — 고친 것
  F1(중간) PDU 연결 테스트가 저장 비밀번호를 물려받는 판정이 host 만이라 계정 · SSH 포트만 바꾼 테스트에 저장 비밀번호가 나갔다(스토리지 23회차 S-1 · SAN v2.770 의 형제 누락) → `pdu/registry.js pduAccessMoved`(저장 · 테스트 같은 판정) ·
  F2(중간) HAProxy 경로 점검(`relaycheck/checks.js runCheck`)이 IP 리터럴에 `ipBlockReason` 없이 접속 — `ssrfLookup` 은 이름일 때만 불려 수동 호스트 127.0.0.1 · 169.254.169.254 로 TCP · SSH 배너(첫 40바이트를 화면에) · /api/health 가 나갔다(vCenter 종류 · relaytopo/ops 는 이미 막음) ·
  F3(중간) HQ 포탈 점검이 인스턴스 값 없는 200 응답(포탈 아닌 웹 서버 · 다른 포탈)을 '구버전 — 대조 불가' 정상으로 셌다 — 이 중앙은 v2.429 부터 늘 instance 를 싣는다 → 'hq' 실패 ·
  F4(낮음) PDU 요약 순시 전력 합이 유닛 일부(모르는 단위 · 엣지 숫자 아님)를 못 읽은 부분 합인데 표지 없음(누적 전력량 COL2607-07 의 형제) → `powerPartial` · `powerUnitsRead` + 웹 `pduTotals` · `pduPowerMark` ·
  F5(중간) PDU CSV 가져오기가 수정 행의 빈 계정 · 포트 칸을 'apc' · 22 로 덮어 접속처 변경으로 판정 → 저장 비밀번호를 **조용히** 폐기('비워 두면 기존 값 유지' 안내와 반대) → 수정 행은 저장값 유지 · 폐기는 응답 `droppedSecrets` + 화면(horizonAssign · veeam CSV 규약) ·
  F6(중간) PDU 임계치 · 수집 주기 파일의 읽기 오류(EISDIR 재현 — EACCES · EIO 같은 갈래)를 손상으로 보고 원본을 옮기고 저장이 기본값 위에 썼다(결정 G2 꼴) → 공용 로더(`makeJsonFileLoader`) · 읽기 오류 중 저장 409 · 손상 저장이 푸는 예전 규약 유지 · null 은 예전처럼 손상(`parseStrictObject`) ·
  F7(낮음) 엣지 PDU 스냅샷 최상위 `ok` · `authStopped` · 버전 칸 미정제(`ok:'false'` 가 참) → `sanitizePduSnapshot` 에서 좁힘 ·
  F8(중간) HAProxy 경로 점검 설정 손상 · 읽기 오류가 **아무 표지 없이** 기본값(점검 · 알림 켜짐 · 수동 호스트 없음)으로 돌고 읽기 오류도 원본을 사유 없이 옮김 → 공용 로더 등재(서비스 점검 · GET `loadError` · 화면 배너 · 읽기 오류 저장 409 — 등록 수 49 → 50).
  개선: `/tools/pdu` 에 등록부 · 임계치 · 주기 로드 오류 표지(`loadErrors` — 요약만) + 화면 배너(예전에는 빈 목록 · 기본값이 정상처럼 보였다). 변이 13/13.
  **남긴 것**: ① PDU 등록부(pdu-devices.json — 자격증명)의 읽기 오류도 손상처럼 원본을 옮긴다 — `util/registryCore.js` 공용(storage · san · cvp · bmstor 같은 꼴)이라 범위 밖(추정 · 코드 판독) ·
  ② `central/pduEdge.js` 보관 파일 읽기 오류 → 옮김(캐시 성격 — 다음 push 가 재구축 · 낮음) · ③ CSV 의 빈 agent · enabled · note 칸이 기존 값을 덮는다(빈 agent = 위임 장비가 중앙 직접으로 · 스토리지 CSV 와 같은 계약 — 결정 필요) ·
  ④ 엣지 PDU 스냅샷의 모르는 최상위 키는 여전히 담긴다(장비 1MB · 엣지 16MB 상한 안 — '아는 필드만' 전환은 소비처 확인 뒤) · ⑤ 임계치 저장에 범위 검사 없음(API 로 ' ' → 0 · 위험 < 경고 허용 — 화면 경로는 숫자만, 추정).
  깊이 보지 못한 곳: power/total.js · PowerTotal · BmPowerFleet · PowerMap 화면(판독만) · pdu/db.js 시계열 SQL · apcSsh 예산 산수 · relaycheck remedy 문구 · 데모(mock) 경로 · 화면 Chromium 확인(메인).

- **76 · 77 · 78회차 수정 반증(79회차 · `rebut79`)**: 확정 6(중간 1 · 낮음 5) · 추정 0 · 결정 구현 2(76 남긴 것 — 권장안) — 고친 것
  R1(중간 · 데이터 손실 — 77 F1 의 형제 경로) 백업 복원이 지금 `ssh-keys.json` 의 **읽기 오류**(EACCES · EIO)를 '없음' 으로 보고 번들(개인키 가림)과 합쳐, 되살릴 수 없는 키를 전부 뺀 저장소를
  봉인본(유일한 사본) 자리에 예약 · 적용했다(재현: reconcileForApply 결과 keys 0) → `backup/service.js restoreCentral` 은 그 파일을 예약하지 않고 failed(사유) · `stagedRestore.js reconcileForApply` 는 던져서
  그 파일만 적용하지 않음(failed — 지금 파일 그대로) · ENOENT 는 예전과 같다 ·
  R2(낮음 — 77 F5 덜 고침) 정비 창 계수가 읽기 오류에서 회복할 때 그동안 메모리에 센 계수와 ‘창 끝 뒤 억제’ 점검 결과를 파일 값으로 **덮었다**(leak 1 → 옛 값 0 · 재현) → `maint/runtime.js mergeStats`
  (계수는 더하고 · 점검 결과 leak · leakBy 는 at 이 늦은 쪽) — 기존 `bmusageAudit77` F5 기대값 7 → 8(의도 변경: 버리던 1 을 합침) ·
  R3(낮음) 키 저장소를 못 읽은 동안 회전 · 키 삭제 · 계정 삭제가 '키를 찾을 수 없습니다'(404 — 본인 OTP 소모 뒤 틀린 안내) → `onboard/refs.js` 가 못 읽음(503 · 읽기 오류/손상 문구)을 먼저 ·
  P3(낮음 — 76 F5 의 표시) `remote-access.json` 읽기 오류 동안 매핑 목록이 '등록된 대상이 없습니다', 설정 상태가 '중계 서버 없음(꺼짐)' 이었다 → `registry.registryReadError` · GET /remote/mappings `registryReadError` + 화면 배너 ·
  `settingsStatus/sources.js` proxy loadError(로드를 damaged 보다 먼저 — 72회차 F2 '첫 계산' 순서 유지) ·
  Q1(낮음 — 78 F1 덜 고침 · 재현) PDU 연결 테스트가 판정(pduAccessMoved)과 **접속값**이 달랐다 — 요청에 없는 SSH 포트를 판정은 '저장값 유지', 접속은 22 로 해 저장 비밀번호가 저장 포트가 아닌 22 번으로 나갔다
  → 수정 장비는 저장 경로(normalize)와 같은 `??` 규칙으로 접속값을 먼저 정하고 그 값으로 판정 · 접속 · Q2(낮음 — 78 F4 의 형제) PDU 부분 합 표지가 관제 콘솔 설비 KPI(`console/consoleData.js pduSummary`)에는 없었다 → 부분 합 장비 수 · 행 '(부분 합)'.
  결정 구현(76 남긴 것 — 권장안): ⓐ RDP 동시 세션 상한 — SSH 와 **같은 상수**(`sshGateway.MAX_SESSIONS` · `MAX_SESSIONS_PER_USER` — 같은 env · 따로 셈) · 넘치면 **티켓 소비 전** 4429 + 사유('too-many-sessions' · '-user' — 웹 `sshSend.js` 표 · SSH 사유 별칭) ·
  티켓 확인 뒤에만 셈 · ws close · error · guacd close 셋 중 한 번만 푼다 · ⓑ 중계 프록시 삭제 — 그 중계를 쓰는 매핑이 있으면 409 `proxy-in-use`(이름은 요청자에게 보이는 매핑만 · 개수는 전체 · NSX 매핑은 '매니저 설정을 먼저' 안내 — 수집이 다시 만든다) ·
  화면은 기존 삭제 실패 문구가 사유를 그대로 보인다. `proxyAudit76` F3 준비는 '예전 판본에서 지워진 중계' 를 메모리에서 직접 빼는 것으로 바꿈(의도 변경 — 게이트웨이 판정은 그대로 고정). 변이 13/13(77 5 · 76 6 · 78 2 · 결정 포함).
  반증으로 확인한 것(결함 아님): 77 — 키 저장소 읽기 오류 중 keyRef · credRef 서버 모두 `store-unreadable`(비밀번호로 넘어가지 않음 · 인증 실패 문구가 아니라 authGuard 정지 없음) · diskDrift/다시 읽기 503 · 30초 회복 뒤 오류 해제 ·
  읽기 오류→손상 교대는 손상 오류 + 보존본 · 캐시 뒤 디스크 읽기 오류는 쓰기 409(store-changed-outside) · 온보딩 · bmstor 고르기 · installCred 는 로드 오류를 먼저 본다 · 엣지 배포 목록 읽기 오류 중 중앙 인출은 503(빈 배포 아님).
  76 — F1 중계는 완전한 명령이 오면 같은 data 이벤트에서 바로 보낸다(지연 없음) · 브라우저→guacd 는 WS 메시지 = 완전한 명령 · TCP 스트림이라 같은 문제 없음 · 기존 RDP 세션 시험 통과 · F3 프록시에는 '일시 비활성' 상태가 없다(dataplane · deploy 의 enabled 만 —
  mappingProxyOf 와 무관) · 읽기 오류 중에는 매핑이 안 보여 mapping-not-found(proxyGone 아님) · F5 읽기 오류 중 배포 · Data Plane 은 DEFAULTS(꺼짐)라 빈 설정을 밀지 않고 만료 타이머는 빈 목록을 돈다.
  78 — F2 RFC1918 · 100.64/10 은 통과, 루프백 · 링크로컬 · 메타데이터 · 우회 표기는 막힘 · 이름은 tcp · 배너 · fetch 모두 ssrfLookup(리바인딩 차단) · F3 /api/health 는 늘 instance(모듈 로드 때 UUID · 인증 없는 경로)라 정상 중앙 오탐 없음 ·
  F5 droppedSecrets 는 saveDevice 의 실제 폐기(normalize host 변경 + pduAccessMoved)와 같은 근원 · F6/F8 409 는 화면이 reason 을 그대로 보인다(postJson · putJson 예외 문구).
  **남긴 것**: 77 F3 엣지 적용 상태 읽기 오류 중에는 중앙 화면이 '대기' 로만 보인다(사유 모름 — 인출 쿼리에 표지 한 칸을 싣는 것은 엣지 계약 변경이라 제안) · 시한은 둘 수 없다(적용해야 서명을 보고하는데 적용은 created 를 읽어야 한다 — 설계 판단) ·
  `bm-onboard-edge.json` 손상 사유는 V8 원문으로 loadErr 에 남는다(응답은 loadWhy 요약 · edge-rows 는 사유를 싣지 않음 — 노출 경로 없음, 77 F6 와 모양만 다름) · 76 NSX `ensureNsxDial` 은 등록부 읽기 오류 · 손상 중 기본 프록시로 떨어져 직접 접속하거나 저장 409 로 수집 실패(예전부터 · 낮음) ·
  설정 상태 공통 문구 '설정 파일을 읽지 못함(손상 보존본 확인)' 이 읽기 오류에도 '손상 보존본' 을 말한다(grade.js 공용 — 메인) · 78 F2 가 IPv6 ULA(fc00::/7)도 막는다 — 수집 서버 등록부와 같은 정책이지만 ULA 수동 중계 호스트는 이제 점검 불가(결정 필요 · 낮음) ·
  PDU normalize 는 '********' 를 새 비밀번호로 저장한다(화면은 쓰지 않음 · API 전용 · 예전부터 · 낮음).
  깊이 보지 못한 곳: 실 guacd · 브라우저 RDP(4429 문구) · 화면 두 곳(원격 접속 배너 · 관제 콘솔 설비 KPI) Chromium 미실행 · 78 '남긴 것' 결정 작업(pdu csv · registry · registryCore — 다른 작업이 동시에 고치는 중이라 보지 않음 — 그 작업 중 `audit2613f` PERSIST2613-04 실패 1건은 그쪽 변경).

- **베어메탈 사용률 2차 ② — 파서 · 수집기 · 튜닝 · 집중 · 프로파일 · 스냅샷(80회차 · `bmusageAudit80`)**: 확정 3(높음 0 · 중간 1 · 낮음 2) · 추정 2 — 고친 것
  F1(중간 · 재현) 튜닝 탭 'HDD(SCSI) scheduler' · gpdb 요구값 'HDD scheduler' 가 HDD 위 LVM(dm-*) · 소프트웨어 RAID(md*)를 **권고**로 판정했다 — 그 장치는 rotational=1 이고
  `queue/scheduler` 가 'none' 하나뿐(bio 기반 큐 — 바꿀 수 없다)이라 흔한 구성(HDD RAID 가상 디스크 + LVM)이면 항목 · gpdb 프로파일이 늘 권고(warn)였다 →
  스케줄러 항목(`sched` 표지 — 카탈로그 둘 · gpdb 셋)에서 선택지가 'none' 하나뿐인 장치의 권고는 참고(`noSched` · 웹 문구 1:1) · 선택지 목록이 없는 옛 행은 예전 판정 그대로 ·
  F2(낮음 · 가짜 PATH 재현 — 8b 반증 S1 의 형제) 진단 스냅샷 · 집중 경량 스냅샷의 /proc/<pid>/io 읽기에 시한이 없어 한 프로세스가 붙잡으면 진단 스냅샷은 명령 전체가
  exec 시한(30초)에 걸려 **전 구획**(ps 상위 · ss · 커널 로그)을 잃었다(집중은 그 분 12초) → 표본마다 `timeout 2`(진단 6초 · 집중 6초 + 여유 ≤ 시한 — 산수 시험) ·
  F3(낮음 · 실제 GNU grep 재현) timeout 이 끊은 grep 은 블록 버퍼(4KB) 경계에서 마지막 줄을 숫자 중간에서 자른다 — Top-N(8b) 첫 io 읽기 · 스냅샷 첫 표본이 작게 읽혀
  (둘째 − 첫째) ÷ 경과가 부풀어 가짜 I/O 상위가 됐다(스냅샷 awk 에 잘린 줄을 먹이면 2초에 4MB 1위 — 1단계 D1 과 같은 유형) → 세 io 읽기에 `--line-buffered`(온전한 줄만).
  개선: ##NETINFO 속도 4294967295(옛 커널의 부호 없는 SPEED_UNKNOWN) · 65535(u16 -1)는 모르는 속도(null — 사용률 0% 근처 '부하 없음' 방지 · 근거는 커널 소스 기억 — 실장비 미확인).
  변이 4/4(F1 판정 · F2 timeout · F3 Top-N · 스냅샷 줄 단위).
  **남긴 것**: E1(추정) 스냅샷 IO awk 가 `getline < /proc/<pid>/comm` 으로 이름을 읽는다(8b '/proc 을 awk getline 으로 읽지 않는다' 의 형제) — 열린 뒤 프로세스가 끝나면 읽기가 ESRCH 라
  mawk(Debian/Ubuntu 기본)면 IO 구획이 중단될 수 있다. Rocky 는 gawk(읽기 오류 = -1)이고 경합 창이 짧아 재현하지 못했다 ·
  E2(추정 · 낮음) Top-N 후보 io 둘째 읽기(시한 1초)가 끊기거나 막히면 후보가 'p'(권한)로 보인다 — 원인이 시한인데 문구는 권한 ·
  결정 필요: `mem.minFree` 판정은 '물리 메모리 2% 이하' 만 본다 — 권장 문구의 '수백 MB 이하' 는 판정하지 않아 512GB 서버의 10GB 도 적합(문서 수치가 모호해 상한을 정하지 않았다) ·
  정직 기록: `--line-buffered` 는 GNU grep 옵션이다(busybox grep 서버면 io 칸이 비어 '권한' 으로 보인다 — 대상 Rocky · RHEL · Ubuntu 는 GNU grep).
  깊이 보지 못한 곳: 라우트(bmPerfOps · bmUsage 1,589줄 · collector.js 대행) · 엣지 워커 경로 · 웹 화면(BmTuningTab · BmProfileTab 렌더) · 집중 대기열 동시성 · overrides 저장 경로 ·
  winPerf · racadm · idracTelemetry 실장비 형식(원래 미확인).

- **베어메탈 사용률 2차 ③ — 최상위 모듈 a~m(81회차 · `bmusageAudit81`)**: 확정 4(중간 1 · 낮음 3) · 추정 1 — 고친 것 F1(중간 · 재현) 시간 단위 파일 마이그레이션이 **삭제 단계에서** 실패하면
  (phase failed · failedPhase delete) `db.readRule` 이 반쯤 지운 예전 표를 그 구간의 원본으로 보고 대조를 통과한 시간 단위 파일을 건너뛰었다 — 재현 원시 72행 중 52행만 보임(usage_daily 삭제 중
  실패면 원시 구간 전체가 빈다) · 재시도까지 1시간(3회 뒤 6시간) → 삭제 단계 실패는 '삭제 중' 과 같은 규칙(파일이 원본) · `pruneUsage` 보존 멈춤도 같은 판정(`rule.legacyRaw`) · 콘솔 문구
  '아무것도 지우지 않았습니다' 가 삭제 단계 실패에서 사실과 달라 고침. F2(낮음 · 재현 — 34회차 F4 '남긴 것' 의 형제) `idle.js loadIdle` 이 읽기와 JSON.parse 를 catch 하나로 받아 **읽기 오류**
  (EISDIR · EACCES · EIO)에도 원본을 `.corrupt.<시각>` 으로 옮기고 다음 계산이 이력(62일) · 후보 시작일 · 첫 계산일을 새로 썼다 → 공용 `util/jsonFileLoad makeJsonFileReader`(읽기 오류는 옮기지 않고
  캐시하지 않으며 30초 간격) · `readError` 표지 · 그동안 다시 계산(수동 포함)은 덮지 않는다(`skipped:'read-error'`) · 라우트 sources · 화면 문구(손상 문구와 구분). F3(낮음 · 재현) `capacity.js loadCapacity` 같은 꼴 — 같은 수정.
  확정 미수정 P1(낮음 · 범위 밖) `hwFacts.shapeHwFacts selCritical` — iDRAC 인벤토리가 SEL · LC 로그를 둘 다 못 읽으면(또는 매니저 id 없음) `inv.events=[]` 라 'SEL Critical 0건 · ok' 로 보인다
  (idrac/redfish.js 가 `collections.events` 표지를 남기지 않는다 — 고치려면 redfish 가 'ok'|'failed' 를 남기고 hwFacts 가 failed 면 null). 추정 P2(낮음) 저활용 · 용량 예측 하루 계산이
  `monthStore.readDailyRange` 를 직접 읽어 마이그레이션 중(예전 표가 원본인 동안) 업그레이드 전 일 롤업을 못 본다 — 업그레이드 직후 계산이 '데이터 부족' 으로 하루 남는다(일시적).
  반증 기록(결함 아님): 대조 실패 재시작 때 `copied` 수가 이어져 `rawDup` 이 두 배가 되고 1시간 대조 허용치가 느슨해지지만, 보존 안 1시간 버킷은 원시에서 다시 집계하고 원시 대조가 따로 있어 효과가 없다 ·
  a~m 의 다른 파일 스토어(annotations · compareSets · keyDecisions)는 이미 읽기 오류와 손상을 가른다(확인) · `usage_latest` 시드의 GROUP BY + MAX(ts) 는 빈 최신 표에 한 번만 도는 기동 이관(기존 기록).
  변이 검증 4/4(F1 읽기 규칙 · F2 로드 · F2 다시 계산 가드 · F3 다시 계산 가드).
  **남긴 것**: P1(idrac 담당) · P2 · 엣지 봉투의 저활용 · 용량 예측에는 `readError` 를 싣지 않아 중앙 화면은 엣지의 읽기 오류도 '손상본 보존' 문구다(중앙 정제 화이트리스트 `central/bmUsageEdgePull.js` 와 함께 바꿔야 한다) ·
  저활용 계산이 `readDailyRange` 의 `missingPeriods`(못 연 1d 연 파일)를 버려 부분 창으로 점수를 낸다(표지 없음) · **결정 필요** 주 조회 `db` 상태(rawRows · dailyRows · 파일별 행 수 · 마이그레이션 수)가 전 법인 합으로 범위 계정에도 나간다(행 수로 함대 규모를 추정할 수 있다 — 진단 값을 범위 계정에 둘지 정책).
  깊이 보지 못한 곳: `routes/api/bmUsage.js`(1,589줄) 대부분 · bmPerfOps · bmKeyOverlaps 라우트 · baseline `slotBands` 캐시(부분 읽기를 한 시간 붙든다 — 추정) · multiCompare 계열 산수.

- **베어메탈 사용률 2차 ④ — 최상위 모듈 n~z(82회차 · `bmusageAudit82` · web `views/bmUsageAudit82.test.js`)**: 확정 3(중간 2 · 낮음 1) · 추정 0 — 전부 고침(변이 5/5).
  F1(낮음) 임계 초과 알림(`bmusage/notify.js`)이 주기 상한(`MAX_SEND`)을 넘긴 발화도 `evaluateRows` 가 찍은 notifiedAt 그대로 저장해, **한 번도 보내지 않은 초과가 ‘알림’ 으로 기록**돼
  재알림 간격(기본 6시간) 동안 억제됐고 잘린 해제는 상태가 지워져 영영 나가지 않았다(재현: 상한 1 · 두 서버 초과 → 다음 주기 0건) — 형제 perfAlerts(8b 반증 F6 deferred)와 같은 규칙으로
  잘린 초과는 notifiedAt · retries 를 직전 값으로(지속 구간은 그대로 · 정비 창 뒤 표지도 들고 간다) · 잘린 해제는 직전 상태를 들고 간다 ·
  F2(중간 — 데이터 손실) 보존 정리(`poller.pruneTick`)가 보존 기간을 정하는 설정 파일(`bmusage-settings.json` · `bm-perf-rules.json`)을 못 읽은 동안(손상 · 보존본만 남음 · 읽기 오류)
  **기본값으로 지웠다** — 관리자가 더 길게 둔 보존(일 롤업 10년 · 시간 730일 · 변경 이벤트 400일 · 집중 90일 · 로그 90일 · Top-N 시간 365일)을 되돌릴 수 없게 삭제(재현: 규칙 파일 손상 → 100일 전 변경 이벤트 삭제)
  → 그 파일이 정하는 정리만 멈춘다(`settings.bmUsageLocalLoadError` 새 export · `lastPrune.held` · 콘솔 10분 1줄 · 고정 보관 스냅샷 7일 · 수집 주기 30일은 그대로) · 웹 `lastPruneNote` 가 ‘보존 정리 멈춤’ 을 밝힌다(허브 46회차 H1 과 같은 꼴) ·
  F3(중간) `bm-perf-rules.json` · `bm-perf-slo.json` · `bmusage-portmap.json` 이 **읽기 오류(EACCES · EIO · EISDIR)를 손상으로 보고 원본을 `.corrupt.*` 로 옮겼다**(34회차 ‘남긴 것’ 꼴 — 재현 3/3:
  포트 매핑은 재시작하면 ‘매핑 없음 · 오류 없음’ 으로 굳고, 규칙은 기본값(전부 꺼짐 · 랙 배치 없음)) → 공용 `util/jsonFileLoad.js makeJsonFileReader` 로 가른다(원본 유지 · 캐시하지 않음 · 30초 간격 재읽기로 풀림 ·
  저장 409 `settings-unreadable` — 라우트 `bmPerfOps rulesWrite` · `bmPlaybookSlo sloWrite` 가 409 를 낸다 · 화면은 `ok:false` 본문을 이미 보인다) · 객체가 아닌 JSON(null)은 예전처럼 손상 · 손상은 예전처럼 보존 ·
  SLO 로드 오류 문구가 읽기 오류일 때 ‘저장하면 새 파일’ 이라 하지 않는다. 기존 시험 audit2613c(정적 + 동적 이중 import)에 맞춰 poller 의 settings 는 정적 import.
  **남긴 것**: ① 알림 상태 파일 둘(`bmusage-alert-state.json` — 읽기 실패면 빈 상태로 시작해 다음 저장이 덮는다 · `bm-perf-alert-state.json` — 읽기 오류도 보존본으로 옮기고 한 주기 기준만 잡는다)은
  재생성 가능한 상태라 두었다(낮음 — 진행 중 초과가 지속 뒤 다시 나갈 수 있다) · ② F1 의 잘린 ‘정비 창 뒤 첫 발화’ 는 억제 계수 after 를 이번 · 다음 주기 두 번 센다(통계만) · ③ 포트 매핑 손상 상태는 재시작까지 풀리지 않는다(예전 그대로).
  **결정 필요**: 사용률 설정 파일이 손상된 동안 **범위 관리자의 법인 칸 저장**(PUT `/tools/bm-usage/settings` — 전역 필드는 버린다)이 기본값 전역 필드(보존 · 주기 · Enterprise 동의 꺼짐)로 파일을 쓰고 손상 표지를 지운다 —
  F2 의 정리 멈춤도 그 저장으로 풀린다(코드 판독 — `saveBmUsageSettings` 가 손상이면 기본값 위에 패치). 손상 중 저장을 전체 범위(또는 서비스 점검 확정)로 좁힐지는 사용자 결정 ·
  폴러 주기 전체 상한(perf-db ‘끝나지 않는 주기’ — `pullCycleMaxMs` 꼴)은 없다(장비 단위 시한은 있음 · 추정 위험 — 재현 없음).
  깊이 보지 못한 곳: `perfAlerts.js`(708줄 — 보류 시한 · 거짓 해소는 20회 넘게 고쳐진 곳이라 표본만) · `powerAgg.gatherPower` · `targets.resolveTargets` 세부(훑기만) · `usage.js` 집계 · `trendQuery` · `topStore` SQL ·
  `routes/api/bmUsage.js`(1.6천 줄 — 설정 · 지금 수집 · 포트 매핑 핸들러만) · 화면 Chromium(문구 헬퍼 한 줄만 바뀜 — 실행 안 함).

- **베어메탈 사용률 2차 반증 — 80 · 81 · 82회차 수정 적대적 재검토 + 남긴 결정(83회차 · `rebut83`)**: 확정 4(중간 2 · 낮음 2) · 추정 2 — 고친 것
  R1(중간 · 재현 — 82회차 F2 의 덜 고침) 보존 정리 '멈춤' 에 끝이 없었다 — 설정 파일을 고칠 때까지 원시 5분 · 장치 · Top-N 날 파일 · 변경 이벤트 · 로그 · 집중 정리가 통째로 서서
  DB 가 무상한으로 자랐다(루트 규약 '보류에는 시한') → 못 읽은 동안은 **설정이 허용하는 가장 긴 보존**(`settings.RETENTION_MAX` — 원시 365 · 시간 730 · 일 3650 · 장치 60/365일 ·
  perfRules `LIMITS` 상한 — Top-N 14/365 · 집중 90 · 변경 이벤트 400 · 로그 90일)으로만 지운다(관리자가 둘 수 있는 어떤 값보다 길어 되돌릴 수 없는 삭제 없음 · 크기는 상한에서 멈춤 ·
  `lastPrune.heldMax` · 화면 문구) · 사람이 아는 경로는 서비스 점검(두 파일 모두 `makeSettingsLoadError` 등재) · 콘솔 10분 1줄 · 화면 `lastPruneNote`(확인).
  R2(중간 · 재현 — 80회차 F2 의 형제 · 8b 반증 S1 'ps 는 전부 timeout') 진단 · 집중 스냅샷의 `ps -e` 에 시한이 없어 ps 가 멈추면(가짜 PATH 재현) 진단 스냅샷은 exec 시한(30초)에
  전 구획을 잃었다 → `timeout 2`(SNAPSHOT_PS_TIMEOUT_S) · 집중 경량 스냅샷 exec 시한 12 → 15초(안 시한 합 9초 + 여유 5초 — 산수 시험).
  R3(낮음 · 재현 — 80회차 F1 의 덜 고침) `noSchedChoice` 가 물리 디스크(sd* · vd*)의 '[none]' 하나(스케줄러 모듈이 안 올라온 커널)도 '고를 수 없는 논리 장치' 로 보고 HDD 권고를
  참고로 숨겼고 화면 문구('LVM · 소프트웨어 RAID 같은 논리 장치')가 사실과 달랐다 → 늘 blk-mq 인 이름(sd · vd · xvd · hd)은 빼낸다(NVMe 다중 경로 머리는 bio 기반이라 그대로 참고 ·
  파서가 대괄호를 버려 '[none]' 과 'none' 을 가를 수 없어 이름으로 가른다 — 정직 기록) · 옛 행(선택지 목록 없음)은 예전 그대로.
  R4(낮음 · 재현 — 82회차 '남긴 것' ②) 주기 상한에 잘린 '정비 창 뒤 첫 발화' 가 억제 계수 after 를 이번 · 다음 주기 두 번 셌다(두 서버 → 3) → 보낸 것(take)만 센다.
  80회차가 남긴 것: E1 스냅샷 IO awk 의 `getline < /proc/<pid>/comm`(8b 규칙 위반 — mawk 중단 위험) → awk 는 자리표 '?' 만 내고 셸이 고른 pid 의 comm 을 `timeout 1 grep -s -H --line-buffered`
  한 번으로 읽어 붙이기 awk 가 바꾼다(개행 든 comm 은 첫 줄 · 출력 가능한 ASCII 밖 '?' · 못 읽으면 '?' · 이 컨테이너 awk = mawk 로 시험 · gawk 미설치) · E2 Top-N 후보 io 둘째 읽기가 시한(124)에 끊기면
  '권한(p)' 이 아니라 '모름(-)'(끝 상태 `JX` 를 함께 넘김 · 기존 `ioUnknown` 으로 세고 화면 안내 줄 — 저장 열 추가 없음).
  결정 구현(권장안): 81-ⓐ 주 조회 `db` 진단(행 수 · 파일별 행 · 바이트 · 마이그레이션 센 수)은 조회 ∧ 쓰기 전체 범위(`isFullReadWriteScope`)만 — 범위 계정은 `dbStateOnly`(쓸 수 있는가 ·
  오류 · 일부 못 읽음 표지 · 마이그레이션 단계 · `redacted:['path','counts']`) · 81-ⓑ 엣지 봉투 저활용 · 용량 예측에 상태 파일 `readError` → 중앙 정제(`bmIdleSanitize` · `bmMaintCapSanitize` — 불리언만) →
  라우트 출처 줄 → 화면 '읽기 오류'(손상본 보존 아님) · 81-ⓒ 저활용 계산이 못 연 1일 연 파일(missingPeriods 중 'none' 아닌 것) · 조회 실패를 `unreadPeriods` 로 세고(엣지 필드 · 중앙 정제 양의 정수 ≤ 100)
  화면 상태 칸 '기간 일부 못 읽음(n)' · 82-ⓐ 사용률 설정 손상 · 보존본만인 동안 저장은 명시 확정(서비스 점검 '기본값으로 확정' 또는 전체 범위 관리자의 `confirmDefaults:true`)일 때만 —
  그 밖(범위 관리자의 법인 칸 저장 포함) 409 `settings-unreadable`(corrupt) · 82-ⓑ 폴러 주기 상한 `bmCycleMaxMs`(기본 max(주기 × 3, 15분) · env `BMUSAGE_CYCLE_MAX_MS` 하한 60초) —
  넘긴 주기는 경고 · 횟수(`stuckReleases`)를 남기고 가드를 풀어 새 주기 · 가드는 주기 번호라 늦게 끝난 옛 주기가 새 가드를 풀지 않는다 · 상태에 `runningForMs` · `cycleMaxMs`.
  반증 기록(결함 아님 — 근거): 81 F1 — 일 롤업(usage_daily) 삭제 중 실패 · 시도 소진(3회) · 재시도 모두 읽기는 파일(원시 72 · 일 30 그대로 — 이중 계산 · 누락 없음) · 보존 정리 안 멈춤 ·
  재시도가 끝까지 지움(시험) · `hourlyPending` 은 rawCopied 라 거짓 · 대조 기록 없는 삭제 진입은 failedPhase 'verify'(아무것도 지우기 전) · 81 F2/F3 — 읽기 오류 동안 화면 행 0 + 출처 '읽기 오류' ·
  용량 예측 소비처(poller capByKey)는 unreadable 이면 건너뜀 · 메모 캐시 열쇠가 at=0 으로 바뀜 · 회복 뒤 다음 계산이 원본의 이력(history · firstDay · candSince)을 이어 씀(코드 판독) ·
  80 F3 — `--line-buffered` 는 GNU grep 옵션이라 busybox grep 서버면 io 읽기가 '알 수 없는 옵션' 으로 빈다 → 진단 IO 칸 'perm'(readable=0) · Top-N 전 후보 '권한' — 대상(Rocky · RHEL · Ubuntu)은 GNU grep(80회차 정직 기록 그대로).
  변이 검증 11/11(82-ⓐ 손상 저장 · R1 상한 정리 · 82-ⓑ 상한 · 주기 번호 · R4 · R3 · E2 · 81-ⓐ · 81-ⓑ · 81-ⓒ + 시험 안 변이 2 — 시한 없는 ps · JX 없는 Top-N).
  기존 시험 기대값 변경(의도된 동작 변경): bmusageAudit82 F2(설정 손상이면 pruneUsage 를 부르지 않는다 → 상한 보존으로 부른다 · heldMax) · bmusageAudit80 F2(스냅샷 grep -s -H 2 → 3 — comm 읽기) ·
  bmPerf2923Snapshot ②(이름 읽기가 awk getline → 셸 printf '/proc/%s/comm').
  **남긴 것**: 추정(낮음) `readMeta` 가 어떤 오류든 null → `readRule` 'none' 이라 메타 읽기가 순간 실패하면 그 호출의 읽기는 파일만 · 보존 정리는 멈추지 않는다(단일 연결이라 SQLITE_BUSY 가
  드물다 — 재현 없음) · 추정(낮음) `dbStatus.rawRows` 는 마이그레이션 중 예전 표 + 파일 사본을 더해 두 번 센다(진단 값만) · 집중 경량 스냅샷 시한을 15초로 늘려 피크 창 계획이 쓸 남은 예산이 최악 3초 줄 수 있다(planWindow 가 줄이고 사유를 남긴다) ·
  82-ⓐ 화면에 '기본값으로 확정 후 저장' 버튼은 없다(409 사유가 서비스 점검으로 안내 — confirmDefaults 를 보내는 화면은 만들지 않았다) · 82-ⓑ 버린 옛 주기를 끊는 신호는 없다(장비 단계는 장비 시한이 끊는다).
  깊이 보지 못한 곳: `perfAlerts.js` 보류 시한 · 폴러 주기 안 장비 밖 단계(어디서 끝나지 않을 수 있는지 — 재현 없음) · 화면 Chromium(문구 헬퍼만 바뀜 — 실행 안 함) · busybox 실장비 · gawk(Rocky 기본)는 이 컨테이너에 없어 mawk 로만 시험.

- **중앙 ↔ 엣지 수신 코어(84회차 · `centralCoreAudit84`)**: 확정 3(높음 0 · 중간 1 · 낮음 2) · 추정 1 · 개선 1 — 범위: `central/` 공통 코어(agentConfig · agentContact · agentIdentity · agentTokens · agentUsers · assignments · captureJobs · edgeLogJobs · edgeLogPull · edgePull · edgeRecord · fleet · gpuGuestDiag · idracScanJobs(진행 · 결과) · ingestReject · inventory · knownAgents · logQueries · pingJobs · pullStats · scanRemedy 일부 · token · tokenApplyDeps · tokenCheckPull · unsupportedServers · vcenterTop · featureMinEdgeVersion) · `routes/central.js`(바인딩 미들웨어 · /inventory · /fleet · /gpu-guest-* · /register-collector · /result · /vmseries · /curuser) · `routes/central/opsRoutes.js` 일부. 고친 것
  **F1(낮음)** `central/fleet.js setEdgeFleet` 의 `generatedAt` 을 글자 길이 제한 없이 받아 수 MB 글자가 캐시 · `central-fleet.json` · 관리 화면 응답에 그대로 남았다(재현: 3MB 글자가 `listEdgeFleet` 에 그대로 — /inventory 14회차 C-3 · 17회차 R-1 의 형제 경로 누락) → 유한수 또는 `capTrim` 40자(빈 글자 · 객체는 null) · 옛 파일도 올릴 때 줄임 ·
  **F2(낮음)** `routes/central.js narrowGpuRow`(gpu-guest-data 행 — gpu/store.js byHost · byVm 의 키 · host · vcenterId 로 상주) · `sanitizeVcLocation`(위임 인벤토리 캐시) · register-collector `datacenter` · `version` 이 `.slice` 로 잘라 원문을 붙잡았다(TIM2607-01 규약의 누락 — 2MB 글자 행 8개로 잔존 힙 50.3MB → 수정 후 6.3MB 실측) → `capStr` ·
  **F3(중간 · 데이터 손실)** `central/token.js persistEnv` 가 portal.env 가 **있는데 읽지 못하면**(EACCES · EIO) 빈 파일로 보고 `CENTRAL_TOKEN` 한 줄만 남긴 파일을 원자적으로 써 AUTH_SECRET · DATA_SOURCE 등 나머지가 다음 재시작에 사라졌다(재현: fs.readFileSync 가 EACCES 를 던지게 하고 setCentralToken → 파일이 한 줄 · install.sh 735행이 portal.env 를 root 소유로 바꾸라고 안내하는 경로에서 현실적) → 있으면서 못 읽으면 던진다(upsertEnvKeyStrict 와 같은 규칙) · `setCentralToken` 은 파일을 먼저 쓰고 성공한 뒤에만 실행 중 토큰을 바꾼다(실패 시 메모리 · 파일 갈라짐 방지).
  개선: `central/tokenApplyDeps.js pushTokenToEdge` 의 끝 슬래시 정규식(금지 꼴)을 `trimTrailingSlashes` 로. 변이 8/8(F1 2 · F3 2 · F2 3 · 개선 1).
  **남긴 것**: ① `central/edgePull.js` 가 kind `ambiguous`(결정 66 ①)를 내는데 열거 `EDGE_PULL_KINDS` · 웹 `edgeLogText.FETCH_KIND_TEXT` 에 없다(화면은 reason 폴백으로 문장은 보인다 — 열거 1:1 계약 위반 · `audit2613d` 기대값과 웹 문구를 함께 바꿔야 해 제안만) ·
  ② central 의 등록부 로더(agentTokens · agentUsers · assignments · inventory · fleet 등)는 **읽기 오류도 손상으로 보존**(preserveCorrupt)한다 — G2 공용 로더(`util/jsonFileLoad.js`)를 central 에 넓힐지는 G2 범위 결정(추정 — root 컨테이너에서 EACCES 재현 불가) ·
  ③ `ingestReject` 의 이름 상한 퇴출은 검증된 행을 보호하지 않는다(pullStats · gpuGuestDiag 규약과 다름 — 진단 전용 · 공유 토큰 필요) · ④ 공유 토큰은 `/edge-log-jobs` · `/capture-jobs` 에서 남의 이름의 작업을 인출할 수 있다(레거시 공유 신뢰 — 캡처 작업은 SSH 자격증명 포함, 완전 봉인은 CENTRAL_REQUIRE_AGENT_TOKEN) ·
  ⑤ `POST /api/admin/central-token/generate` 는 try/catch 가 없어 F3 의 거절이 500(전역 오류 처리)으로 나간다(PUT 은 400 사유 — routes/admin 범위 밖).
  관찰: 관련 테스트 125파일 중 `archCheck2614` ② · ⑤-b 실패는 다른 에이전트의 `util/registryCore.js` 작업이 만든 새 import 순환(util/jsonFileLoad ↔ registryCore ↔ settingsLoadError — 상한 4 초과) · `audit2613h` TESTDOC2613-11 은 이전부터의 생성 절 낡음.
  깊이 보지 못한 곳: idracScanJobs(769줄) 의 gc · 로그 조립 · tokenApplyJob 단계 · scanRemedy 조립 · storageRoutes/pduSanRoutes/cvpIsiduRoutes(도메인 회차 몫) · /vmseries · /curuser 정제 세부.

- **엣지 워커 공통 골격(85회차 · `edgeWorkerAudit85`)**: 확정 6(높음 0 · 중간 1 · 낮음 5) · 추정 3 — 고친 것 F1 배포 대상 등록부(`agent/deployRegistry.js`)가 **읽기 오류**(EACCES · EIO · EISDIR)를 손상으로 보고
  온전한 원본(SSH root 비밀번호 · CENTRAL_TOKEN · COLLECTOR_TOKEN)을 `.corrupt.*` 로 옮긴 뒤 빈 목록으로 돌았다 — 화면은 대상 0개, 다음 저장(대상 추가 · 대량 배포 저장 · 토큰 자동 적용의 배포 기록 맞춤)이
  한 건만 든 파일을 썼다(재현: 2건 → 1건, 나머지는 보존본에만). 이제 공용 `util/jsonFileLoad.js makeJsonFileReader`(쓰기만) — 읽기 오류는 원본 유지 · 캐시 안 함(30초 간격 재읽기) ·
  저장 · 삭제 · 이름 변경을 `registry-unreadable` 로 거절 · persist 마지막 방어선 · `deployTargetsLoadError()` 노출. 손상(파싱 실패)은 v2.322 그대로 보존본 + 빈 목록 ·
  F2 같은 파일 saveTarget · removeTarget 이 캐시 객체를 고친 뒤 저장해 쓰기 실패(ENOSPC · 봉인 정책 잠금) 뒤에도 메모리만 새 값(v2.879 F4 가 '기존 동작' 으로 남긴 것) — 사본 위에서 고치고 실패면 되돌림 ·
  F3 ping · capture · bmstor · 로그 연합 조회 워커의 catch 경로(연결 실패)와 로그 조회의 HTTP 거부가 4~10초마다 같은 경고를 찍었다(하루 2만 줄대) — 같은 사유 10분에 한 줄(v2.591 PR-5 형제 누락 · 상태는 매번 갱신) ·
  F4 `svcmonConfigPull` 배정 대상 상한 초과 갈래가 ack 만 하고 `last` · 콘솔을 남기지 않았다(직전 '정의 적용' 이 그대로 보임) — `rejectKeep` 으로 ·
  F5 `ipScanWorker` 마지막 스캔 시각 파일의 읽기 오류도 preserveCorrupt 로 옮겼다 — `readJsonFile` 로 가름 ·
  F6 `cvpConfigPull runEndpointRequests` — 대기열을 비운 뒤 결과 push(고RTT 수 초)를 기다리는 동안 온 'EndpointLocation 지금 조회' 요청이 '실행 중' 에 붙기만 하고 처리되지 않았다
  (중앙은 내려보낼 때 지우므로 다시 오지 않는다 — 모듈 목 재현). push 뒤 대기열 재확인 · 확인과 비우기 사이 await 없음(storage '지금 수집' 과 같은 규칙) ·
  개선 I1 `linkCheckWorker` 가 중앙이 내린 주기 · 동시성을 엣지에서도 자른다(중앙 저장 범위 1분~6시간 · 1~32). 변이 13/13.
  **남긴 것**: ① `fleetPush` — vcenters.json 이 손상 · 읽기 오류면 `loadVcenterConfig` 가 빈 목록이라 '호스트 못 읽은 vCenter' 보류가 빈 목록으로 통과 → ESXi 를 받치는 iDRAC 이
  베어메탈로 둔갑해 중앙에 올라갈 수 있다(추정 — config.js 가 읽기 오류를 구분하지 않음 · 범위 밖 공용) ② `veeam/registry.js applyPulledServers` 가 `db.servers` 를 persist 전에 바꾼다 — 저장 실패 뒤
  다음 pull 의 removed · moved 가 비어 빠진 서버의 결과 · 인증 정지가 남을 수 있다(추정 · veeam 도메인) ③ 옛 워커 · pull 약 15곳이 중앙 응답을 상한 없는 `res.json()` 으로 읽는다(형제는 `readJsonCapped`) ·
  결정 필요: 배포 대상 등록부 **손상**(파싱 실패) 때도 쓰기를 거절할지(registryCore 결정 78 ① 과 맞출지) · `GET /agent-deploy/targets` 가 `deployTargetsLoadError()` 를 실어 화면이 '읽기 오류' 를 말하게(routes/admin/deployLlm.js — 제안).
  깊이 보지 못한 곳: focusMonWorker · bareosOpWorker · veeamRunWorker(도메인 회차가 본 곳 — 가볍게) · deploy.js SSH 명령 조립(검증 존재만 확인) · deployCsv · deployText 파서 · svcmon · curUser · vmSeries · gpuGuest push 세부 · pduConfigPull 세부.

- **업그레이드 · 자동 업그레이드 · 서명 · 엣지 push(86회차 · `upgradeAudit86`)**: 확정 4(높음 0 · 중간 2 · 낮음 2) · 추정 3 — 고친 것
  F1(중간 · 재현 — 실제 원격 소스 + 실제 매니저 적용) 기본 downloadDir(`<앱>/server/.upgrade-cache`)은 설치 디렉터리 **안**이라 스왑이 받은 번들을 백업(`<설치>.bak.<ts>`)으로 옮기는데
  `upgradeFromArchive` 가 옮기기 전 경로를 `appliedArchive` 로 돌려줘 적용 직후 보관(`keepBundle`) · 옛 방식 엣지 push · 수집 서버 push 가 전부 ENOENT(수집 서버 화면 빨간
  '번들을 다시 확인하지 못해 수집 서버에 보내지 않았습니다' 가 다음 자동 적용까지 남고, 엣지는 재시작 뒤 동기화가 원격에서 번들을 **다시 받아** 밀 때까지 늦었다) →
  스왑 전에 설치 디렉터리 기준 상대 경로를 재고(실경로 · 심볼릭 링크 설치 포함 `archiveRelInInstall`) 스왑 뒤 옮겨진 경로를 돌려준다(`movedArchivePath` — 옆 manifest 도 함께 옮겨졌다) ·
  F2(중간 · 재현) 적용 기록 정제 `autoState.sanitizeCollectorPush` 가 항목의 `upToDate` · `deferred` 를 버려(51회차 반증 A2 의 형제 칸) 자동 적용 직후 재시작한 중앙(파일에서 되살린 기록)의
  수집 서버 표가 설치를 미룬 엣지를 '적용'(초록), pull 전 '이미 최신' 엣지를 '업그레이드 실패'(빨강)로 보였다 → true 일 때만 싣는다 ·
  F3(낮음 · 재현) 옛 방식 엣지 push 수신 `/api/upgrade/bundle` 만 설치 전 WAL 체크포인트가 없었다(형제 수집기 라우트 · 자동 적용 · 보류 해제는 한다 — 설정 디렉터리가 앱 안인 비표준 배치에서만 뜻이 있다) ·
  F4(낮음 · 재현 — ENOSPC 주입) 원격 번들(`downloadArchive`) · 패키지 받기(`downloadPackage` — 최대 1.5GB, /dl 이 내준다)가 `writeFileSync` 라 디스크가 차면 반쯤 쓴 파일을 정식 이름으로 남겼다 → `atomicWriteFileSync`(실패하면 임시 파일 삭제).
  개선: 엣지 보류 시한 `holdUntil` 을 `edgeSyncState` 로 재시작을 넘긴다(51회차 반증 A6 의 일부 — 중앙이 재시작하면 settle 30분 뒤 보류 중인 엣지에 번들을 다시 올렸다 · 되살릴 때 보류 성공 기록 · 기록 뒤 12시간 안만).
  변이 7/7(F1 · F2 · F3 · 보류 저장 · 보류 상한 · F4 두 곳). **남긴 것**: (추정 · 결정 필요) 설치 경로(installDir)가 실행 중인 앱 경로와 다르면 설치는 성공해도 재시작한 프로세스가 옛 버전이라
  기동 직후 확인(`#restartTimer` → `tick`)이 다시 받아 설치 · 재시작한다 — 고리를 끊는 판정('이 버전을 설치하고 재시작했는데 여전히 옛 버전이면 자동 적용을 멈춘다' 또는 installDir 실경로 ≠ appRoot 경고)은 자동 적용 동작을 바꾸므로 고치지 않았다(코드 경로 확인 · 실행 재현 안 함) ·
  (추정) 같은 프로세스 안에서 설치 뒤 재시작 전에 다른 경로(엣지 자체 원격 적용의 늦은 다운로드 · 중앙 push)가 더 낮은 판을 설치하면 디스크가 되돌아간다(`currentVersion()` 은 실행 중인 판 — 수동 되돌림 용도와 겹쳐 막지 않았다) ·
  (추정) `preserveUserConfig` 는 설정 복사 실패를 삼키고 스왑을 진행한다 — 설정 디렉터리가 앱 안인 배치에서 ENOSPC 면 일부 설정만 가진 새 설치로 재시작하고 온전한 설정은 백업에만 남는다(백업 2개 보관 — 두 번 더 업그레이드하면 지워진다) · 표준 설치(CONFIG_DIR=/etc/vmware-portal)는 해당 없음 ·
  (낮음) 수집 서버 화면 '마지막 자동 업그레이드: n/m 성공 — 실패한 서버는…' 이 '이미 최신' 응답을 실패로 센다(`routes/admin/collectorsDc.js autoPush` 에 이미 최신 수가 없다 — 범위 밖 파일) ·
  (정보) 패키지 저장소 토큰(`packageSettings.getPackageToken`)은 저장만 되고 어디서도 쓰지 않는다(화면에도 칸 없음).
  깊이 보지 못한 곳: packaging/ · scripts/ 설치 스크립트(install.sh · release-verify-lib.sh) · PAX 형식 긴 경로(`archive.js` 는 'x' 헤더를 건너뛴다 — GNU 형식 'L' 만 처리) · 웹 업그레이드 화면 Chromium 확인(화면 코드 변경 없음).

- **84 · 85 · 86회차 수정 반증 + 남긴 결정의 권장안(87회차 · `rebut87`)**: 확정 4(높음 0 · 중간 1 · 낮음 3) · 추정 0 · 결정 구현 8 — 반증
  **R1(중간 · 데이터 손실 · 재현 — 84 F3 의 형제 경로)** 백업 복원(`backup/service.js restoreCentral`)이 지금 `portal.env` 의 **읽기 오류**(EACCES — install.sh 735행이 안내하는 root 소유)를 '없음' 으로 보고 번들과 합쳐,
  번들에서 가려진 AUTH_SECRET · CENTRAL_TOKEN 과 호스트에만 있던 보안 스위치 줄(WAN_TLS_INSECURE 등)을 잃은 파일로 덮었다(failed 0 — 조용히 · 재현: `PORT=4000\nDATA_SOURCE=live` 두 줄만 남음) →
  읽기 오류면 그 .env 는 복원하지 않고 failed 에 사유(79회차 R1 SSH 키 저장소와 같은 규칙) ·
  **R2(낮음)** 84 F2 의 형제 — `/capture-result` hostA(캡처 이력 300건 상주 · `.replace().trim().slice` 는 일치가 없으면 원문 그대로라 SlicedString)와 `/capacity` meta · metric(메모리 폴백 저장소 상주)의 `.slice` → capStr ·
  **R3(낮음 · 재현 — 86 F2 반증)** 86 F2 가 '설치 대기'(deferred) 표지를 파일에서도 되살리게 되어, 엣지가 대기 작업을 끝내고 대상 판을 설치해 보고한 뒤에도 수집 서버 표의 노란 '설치 대기' 가 다음 자동 적용까지 남았다
  (`collector/upgradePush.js mergeAutoPushStatus` — 실패 갈래만 pull 버전을 대조했다) → pull 버전 ≥ 대상 판이면 내린다(못 읽은 버전은 그대로 — 못 읽음 ≠ 설치됨) ·
  **R4(낮음 · 재현 — 85 F1 반증)** `POST /agent-deploy` 가 대상 저장 결과를 버리고 늘 `targetSaved:true` 라, 85 F1 의 등록부 거절(읽기 오류) · env 주입 거절에도 '저장됨' 이었다 → 결과를 보고 `targetSaveReason` · 화면 노란 줄.
  결정(권장안) 구현: **84 ⓐ** central 등록부 로더 6곳(agentTokens · agentUsers · assignments + agent-results · inventory · fleet)에 공용 읽기 판정(`util/jsonFileLoad.js` 쓰기만) — 읽기 오류는 원본을 옮기지 않고(예전 agentTokens · agentUsers · assignments · inventory 는 `.corrupt.*` 로 옮겼다) ·
  캐시를 믿지 않고 30초 간격 재읽기(읽히면 재시작 없이 풀림) · 쓰기 거절(발급 · 회수 409 · 배정 저장은 '바꾸기' 가져오기까지 · 상태 캐시 inventory · fleet · results 는 저장을 미루고 읽히면 합친다 — inventory 는 소유 엣지가 다르면 파일 쪽(TOFU 가로채기 되돌림)) ·
  503 · 화면 문구가 읽기 오류와 손상의 조치를 가른다(`routes/central.js registryUnreadable` · 개별 토큰 503 · 웹 `fileUnreadableText`) · 손상은 예전과 같다 ·
  **84 ⓑ** edgePull kind `ambiguous` 를 `EDGE_PULL_KINDS` · 웹 문구 맵 넷(edgeLog · isidu · focusMon · EmptyInvModal)에(`audit2613d` 기대값 갱신 — 의도된 열거 변경) · **84 ⓒ** `POST /admin/central-token/generate` 의 portal.env 저장 거절 400 + 사유(예전 500 'internal error') ·
  **85 ⓐ** `GET /agent-deploy/targets` 에 `loadError`(읽기 오류 · 손상 · 보존본만 남음) · 화면 배너와 '저장된 대상 (—)' · 배포 대상 등록부 손상도 결정 78 ① 규칙(표지 유지 · 관리자 저장이 풀고 · 자동 경로 = 토큰 자동 적용의 배포 기록 맞춤 · 이름 연결은 거절) ·
  **86 ⓑ** '이 판을 설치하고 재시작했는데 여전히 옛 판' 이면 자동 적용을 멈춘다(`upgrade/manager.js stuckApply` · 기록 code `apply-stuck` 이 재시작을 넘고 사유가 상태 · 화면 '마지막 적용이 실패했습니다' 에 · 더 새 판 · 설치 경로 변경 · 수동 적용이 푼다) ·
  설치 경로 실경로 ≠ 실행 중 appRoot 이면 사유 `install-dir-mismatch`(AUTO_CODES · 웹 AUTO_TEXT 1:1) · **86 ⓒ** 수집 서버 화면 '마지막 자동 업그레이드' 가 '이미 최신' 을 실패로 세던 것 → 성공 쪽으로 세고 '이미 최신 n · 설치 대기 m' 을 밝힌다 ·
  **85 ⓓ(E3)** 옛 워커 · pull 15파일 26곳의 중앙 응답 `res.json()` → `readJsonCapped`(본문 16MB · 오류 본문 64KB). 개선: token.js upsertEnvKeyStrict 머리말의 낡은 '위 persistEnv 는 빈 파일로…' 정정. 변이 21/21(84 쪽 11 · 85 · 86 쪽 10).
  기존 테스트 기대값 변경 2: `audit2613d`(열거에 ambiguous — 결정) · `audit2782e` G-I1(손상 보존을 `renameSync` 소스 대신 공용 reader `preserve: true` 로 확인 — 메커니즘 이동).
  반증 결과 문제없음: 86 F1 옮겨진 번들 경로 — 심볼릭 링크 설치 · 심볼릭 링크 캐시 · 일반 세 배치에서 실제 `applyPackage` 로 확인(`movedArchivePath` 가 백업 쪽 번들을 찾는다). '다른 파일 시스템(rename 실패 → 복사)' 갈래는 코드에 없다 — 스왑은 같은 부모 폴더의 rename 이고 실패하면 던진다(번들 보관은 rename 이 아니라 바이트 복사).
  **남긴 것**: ① inventory · fleet 의 읽기 오류 창 동안은 위임 인벤토리 소유가 비어 TOFU 가 열린다(합칠 때 파일 소유로 되돌리지만 그 창의 쓰기는 받는다 — 손상 때와 같은 기존 동작 · 막으면 위임 push 가 전부 멈춘다 — 결정 필요) ·
  ② `net/captureHistory.js str` 가 `.slice` 로 자른다(캡처 이력 300건 상주 — 범위 밖 · 제안) · ③ `routes/central/storageRoutes.js` 의 쿼리 · 헤더 `.slice(0, 64)` 상주(헤더 크기 16KB 상한이라 영향 작음 — 제안) ·
  ④ 심볼릭 링크 설치에서 `applyPackage` 는 링크 자체를 백업 이름으로 옮기고 그 자리에 실제 폴더를 만들며, `pruneOldBackups` 는 링크만 지워 옛 실제 폴더가 쌓인다(관찰 — 86 범위 밖 · 재현은 위 F1 확인 중 부수 관찰) ·
  ⑤ 공유 토큰의 `/capture-jobs`(SSH 자격증명 포함) · `/edge-log-jobs` 인출(현행 유지 확인): 수집 서버 화면 문구는 '공유 토큰이면 ?agent= 로 다른 사이트의 iDRAC 비밀번호 · 게스트 계정 · 사용자 해시를 인출' 을 말하지만 캡처 작업(SSH 자격증명)은 이름이 없고, 봉인 방법(`CENTRAL_REQUIRE_AGENT_TOKEN=true`)은 켜졌을 때의 상태 줄 · ENV.md · SETTINGS.md 표에만 있다 ·
  ⑥ 85 E3 중 남은 상한 없는 읽기 — linkCheckWorker · edgeLogWorker · selfRegister · centralStatusOnly · capacityPush · svcmonPush · focusMonWorker · veeamRunWorker · bareosOpWorker(오류 본문).
  깊이 보지 못한 곳: 86 F2 의 `failureMoot` 과 새 `apply-stuck` 기록의 화면 문구 세부(Chromium 미확인 — 화면 문구는 웹 단위 테스트만) · 85 F3 로그 스로틀 · F6 CVP 대기열 재확인 반증 · agent-results 합치기의 상한(RESULT_AGENTS_MAX) 초과 가능성(최대 2배 — 다음 setResult 가 줄인다).
  관찰(내 변경 아님): 관련 테스트 재실행에서 `audit2633` ①(등록 수 50 → 51 — 다른 에이전트의 미커밋 `horizon/sessionSettings.js` 공용 로더 등재) · `isiduDigest2742` ⑥(미커밋 `isidu/digest.js` 변경) · `audit2727d` F-01(동시 실행 중 시간 비율 흔들림) · `audit2613h` TESTDOC2613-11(ARCHITECTURE.md 생성 절 낡음 — 이전부터) 실패.

- **결정 권장안 — 반증이 남긴 3건(사용자 '결정 필요한 것은 권장 사항으로 진행해줘' · `pyportal/tests/test_rebut_decide.py` D3' · `server/test/rebutDecide.test.js` R7 · `server/test/rebutDecideG23.test.js` 후속 ③')** — 변이 10/10(허브 3 · RMA 2 · 공용 로더 5).
  · 허브 D3 확장 → 중지된 **admin** 을 다시 켜는 것(enabled false → true · 역할 admin 그대로)도 요청자 본인의 현재 비밀번호(`_verify_current_password` — 같은 출발지 카운터 · 잠금 · 감사 user.update fail) · viewer 다시 켜기 · 중지 · 'viewer 로 낮추며 켜기'(결과가 admin 이 아님) · 이미 켜진 admin 에 enabled true 는 그대로(`hub/server.py api_users_update`) ·
    화면: 사용자 표의 [사용] 이 중지된 admin 이면 비밀번호 창을 '다시 켜기' 모드로(새 비밀번호 칸 없이 내 현재 비밀번호만 — `app.js enableAdminUser · submitEnableAdmin` · `index.html pw-title`) · viewer 는 예전처럼 바로 보낸다.
    남은 것: README(`pyportal/README.md` 98~100행 · API 표 284행)에 '중지된 admin 다시 켜기' 가 빠져 있다(범위 밖 — 제안(메인)).
  · RMA `/tools/rma/deploy/remove` → 배포와 같은 `ownerOtpThen`(소유자 등급 먼저 — 권한 없는 요청이 OTP 를 쓰지 않게) · `/deploy/list`(조회) 그대로 · 웹 배포 창: 인스턴스 목록 아래 '제거용 본인 OTP' 칸(배포 칸과 따로 — 1회용) · 등급이 아니면 제거 버튼 잠금 + 사유 한 줄 ·
    게이트 용어집(`scripts/api-doc.mjs GUARD_NOTE.ownerOtpThen`)에 '원격 인스턴스 제거' 를 더하고 docs/API.md · ARCHITECTURE.md · INDEX.md 재생성(새 게이트 이름 없음).
  · 서비스 점검 목록 회복 지연 → 서비스 점검 조회(`health/services.js` 'settings-files')가 `settingsLoadError.recheckSettingsFiles()` 로 **오류가 선** 공용 로더만 다시 판정(30초 간격 — `recheckDue` 와 같은 recheckAt · 판정은 load() 와 같은 `judge` 하나 · `jsonFileLoad.js probe`) → 되돌린 보존본의 줄이 그 모듈을 부르지 않아도 지워진다(간격 안이면 다음 조회) ·
    **모듈 쪽은 그 모듈이 다시 load() 할 때까지 이전 오류를 유지**(`held` — loadError · refusal · marker) · 그동안 recheckDue() 는 늘 참(다음 접근에 곧바로 다시 읽음) — 등록부 오류만 지우면 '오류가 없으면 캐시를 믿는' 게시판이 오류 중 캐시한 빈 목록 위에 새 글을 써 **되돌린 board.json 을 덮었다**(스크래치 재현: 되돌린 글 1 + 새 글 → 파일에 새 글 1건만) · IPAM · fleet 의 회복 전이(rev++)도 놓쳤다.
    남은 것: 없음(9 모듈 쓰기 경로가 모두 getter → refusal 순서임을 코드로 확인 — getter 가 recheckDue 로 다시 읽은 뒤 거절을 본다).

- **결정(78 남긴 것) 권장안 — 공용 등록부 읽기 오류 · CSV 빈 칸 · 엣지 PDU 스냅샷 정제 (기록 초안)**

- ① 등록부 읽기 오류(EACCES · EIO · EISDIR) → `util/registryCore.js makeLoadError` 에 `read(file, parse)` · `readPending()` · `writeRefusal(what)`(409 · code registry-unreadable · readError) · `assertWritable(what)` 추가. 판정은 공용 읽기 하나(`util/jsonFileRead.js` — jsonFileLoad 에서 순환을 피해 떼어 냄, jsonFileLoad 는 다시 내보냄). 등록부 9개(pdu · storage · sanswitch · cvp · bmstor · veeam · veeam/em · focusmon · idrac)의 load 를 `loadErr.read` 로 · persist/save 에 `assertWritable`(마지막 방어선 — 엣지 pull · 시드 포함) · 사람 쓰기(저장 · 삭제 · CSV)는 먼저 409. 동작 변화: 읽기 오류면 원본을 옮기지 않고 · 빈 목록을 캐시하지 않고(30초마다 다시 읽어 저절로 풀림) · 쓰기 거절. 손상은 예전 그대로(보존본 · 관리자 저장이 푼다 — focusmon 은 예전처럼 손상도 거절 · 503). 테스트 `decideRegistry3189` ①. 남은 것: collector/registry · central/agentTokens · bareos/registry · sshaccess/state 와 설정형 makeLoadError 사용처(issues/* · usage/settings · bareos/* · veeam/run/settings · veeam/staleAlert · focusmon/alerts · focusmon/audit/settings · bmusage/onboard/edgeDeploy)는 예전 판정 그대로.
- ③ CSV 빈 칸 계약 → PDU(`pdu/csv.js` `_blank` + `-` 인식) · 스토리지(`storage/csv.js KEEP_ON_BLANK`) · SAN(`sanswitch/bulk.js KEEP_ON_BLANK`) 파서가 빈 칸 필드를 표시하고, 라우트가 검증 · 드라이런 · 연결 테스트 · 저장 전에 `util/bulkImport.js fillBlankFromSaved` 로 수정 행을 저장값으로 채운다. `-` = 명시적 비움(새 장비는 빈 칸 · `-` 모두 기본값 — 예전 그대로). 샘플 · 자유텍스트 머리말 · 화면 안내(PduTool · BulkDeviceIo blankKeeps — 스토리지 · SAN) 갱신. 테스트 ③. 남은 것: CVP · Veeam 가져오기(열은 있는데 빈 칸 = 비움 — 다른 계약으로 문서화) · bmstor CSV(덮어쓰기 모델) 는 그대로.
- 발견(③ 작업 중 재현): 스토리지 CSV · 자유텍스트 가져오기의 **수정 행이 전부 실패**하던 결함 — v2.545 가 map 값을 장비 객체로 바꾼 뒤 저장 루프만 `.id` 를 빠뜨려 객체를 id 로 넘겼다('같은 host 의 같은 타입 장비가 이미 등록돼 있습니다'). `routes/api/storageMon.js` 수정.
- ④ 엣지 PDU 스냅샷 최상위 키 → `central/pduEdge.js PDU_SNAPSHOT_KEYS`(emptySnapshot · apcSsh · poller · 데모 · 중앙 수신 스탬프) 밖의 키는 버리고 `unknownKeys` 로 센다(saveEdgePdu 응답 · edgePduStatus · 콘솔 한 줄). `demo` 불리언 · `edgeClockAheadMs` 수치로 좁힘. 테스트 ④(수집기 소스의 `snap.X =` 대입과 대조).
- 바꾼 기존 테스트: audit2613f(preserveCorrupt 소스 판정 → loadErr.read 사용 판정) · sanSwitchBulk2513(빈 칸 vs `-` 는 이제 뜻이 다름 — `_blank` 만 다르고 필드는 같다) · decideG2(읽기 판정 파일 jsonFileLoad → jsonFileRead) · securityAudit2026-08-17(idrac 은 공용 등록부 읽기 — 76회차 proxy 와 같은 처리).
- 변이 11/11(격리 사본에서).

- **tmpCleanup3188 — 시험 임시 폴더 누수 정리 기록 초안**

기록 한 줄 초안:
- v3.18.8 시험 임시 폴더 누수: 서버 시험 561개가 mkdtempSync(os.tmpdir()) 폴더를 지우지 않아 /tmp 에 12.4GB·25,171개(그중 이 561개 출처 9.9GB·17,632개)가 쌓였다 → 공용 꼴(TMP_DIRS·tmpDir·rmTmpDirs + after 에서 지우고 exit 에서 한 번 더)로 정리 · node 22 는 시험 사이 최상위 await 동안 루트 after 를 먼저 돌린다(audit2590 실측 — 11개 파일은 훅을 파일 끝에) · 모듈 종료 flush(util/exitFlush.js)가 지운 폴더를 다시 만든다(dvc-2600a 8.8MB 실측 — exit 재삭제) · server/test/tmpCleanup3188.test.js 가 목록 562개를 고정.

세부:
- 꼴: 파일 머리 `const TMP_DIRS = []; const tmpDir = (prefix) => {...}; const rmTmpDirs = () => {...}; after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch {} }); });`
- 훅을 파일 끝에 둔 파일(늦은 최상위 await): audit2590 audit2620b cvpFaults2640 audit2630d isidu2736 audit2769c audit2604a veeam2751 audit2601d audit2621a audit2742c
- 못 고친 것(작음): bm* 9개(process.env.TMPDIR || os.tmpdir() 꼴 — 이미 after 에서 지움, 잔여는 늦은 쓰기 재생성 수 KB) · mockBlock2443(정적 fs/os/path import 없음 — 50개·300KB) · audit2583 · bmPerfStage6Health · '/tmp' 직접 꼴(rma · audit2760a · bmPerf2921Plan) · 지시로 제외한 decide*/rebutDecide*(decideG3 49+47+24개)
- 기존 위험(손대지 않음): audit2742f 는 자체 TMP_DIRS after 가 파일 머리에 있고 최상위 await 가 시험 사이에 5곳 — 같은 '루트 after 조기 실행' 위험(현재 시험은 통과)
- audit2613h TESTDOC2613-11 실패는 HEAD 원본도 같다 — 다른 에이전트의 server/src 변경으로 docs/ARCHITECTURE.md 생성 절이 낡음(내 변경 무관)


## 전체 점검 이어서 — 88~105회차(2026-11-17 · 사용자 '버그 및 개선 가능한 기능 계속 진행해줘, 버그나 개선 가능한 기능이 나오지 않을때 까지 계속 진행, 최대 30번 진행' · 표준 검증 · 반증마다 남긴 결정은 권장안대로 · v3.18.10)

- 진행: 영역 3 + 반증 1 을 겹쳐 돌렸다(88~96: 인증 · 권한 · vCenter 수집 코어 · Horizon/현재 사용자/아이실론 · 지표/로그/네트워크 · iDRAC/파트 장애 · Veeam · GPU/웹 공통 + 반증 91 · 96) →
  공통 스윕 3종(97 읽기 오류 ≠ 손상 · 98 보안 잔여 · 99 env 수치) → 100 반증 · 101 Bareos 3차 · 102/103 스윕 잔여 · 104 반증 → 105 최종 반증(파일 경계로 A · B 두 에이전트 — 한 회차).
- **18회 모두 결함이 나왔다**(조기 종료 조건 미충족 — 상한 30회(76~105)에 닿아 멈춤). 확정 127(높음 15 · 중간 59 · 낮음 53). 높음은 전부 '읽기 오류를 손상으로 보고 원본을 옮긴 뒤 빈 값 · 기본값을 캐시 →
  다음 저장이 덮음' 꼴이다: 97(연동 키 해시 · RMA 법인 비밀번호 · 수집 서버 등록부 · bareos 8종 · 이슈 · 위키) · 103(서비스 감시 대상 · 엣지 배정 · 중계 토폴로지 비밀 · 게스트 스캔 자격증명 · VM 복제 ·
  업그레이드 토큰 · GPU 게스트 배포 · 백업 보관 개수 · VM 시계열 설정).
- **작업 방식 교훈**: ① 반증이 직전 수정의 회귀를 매번 찾았다 — 98 세션 보안 신뢰 사본 → 100 F1 · F2(사본 손상 시 기본값 · 백업 복원이 약한 값으로), 101 F2 대조 보정 → 104 F4(v2.823 S1 위반),
  103 쓰기 409 → 105a A8(웹 `putJson`/`postJson` 은 409 를 던지지 않고 본문을 돌려줘 PortalBackup 이 409 본문을 설정으로 넣고 '저장됨' 표시). **서버에 409 를 새로 넣으면 그 화면의 응답 처리까지 볼 것.**
  ② 스윕형 회차(97 · 99 · 102 · 103)가 회차당 확정 수가 가장 많았다 — 같은 꼴은 모듈별 점검보다 분류표를 고정하는 스윕 테스트(`readErrorSweep97` · `envNumberSweep99`)가 효율적이다.
  ③ 메인 검토에서 잡은 것: 97 F14 '정리 건너뜀' 의 무한 증식(83 R1 교훈 재발 → 저장 상한으로 정리) · loginStore `push(...)`(audit2603a) · env-doc 곱 기본값 21곳 · 주석 속 예시 키 · 게이트 용어집 · rebut96 주석 제거기.
  ④ 동시 에이전트가 같은 파일(dirusage/scheduler · guestdisk/poller · routes/admin/gpuGuest · envNumberSweep99)을 고쳐 회차별 커밋이 섞였다(커밋 메시지에 밝힘) — 파일 경계를 착수 전에 정할 것.
- **남긴 것(다음 점검 후보)**: `readErrorSweep97` 분류표 'left' 31개(central/agentConfig · bareos/drRunner · bareos/install/bundleSource 등) · `idrac/powerSettings.js` · `idrac/scanPoller.js loadScanSettingsFile`(93) ·
  *(정정 — 107회차 확인: 이 줄의 `idrac/powerSettings.js` · `idrac/scanPoller.js loadScanSettingsFile` 은 96회차 ⓑ(8e589250 · `rebut96`)에서 이미 고쳐져 있었다. 분류표 'left' 31개는 107회차가 30개 · 105회차 A2 가 1개(`ipam/vcRangeMigrate`)를 갈랐다.)*
  `ipam/scanStore` 결과 · 이력(보류 장치가 필요한 구조 변경) · `storage/intervals` 기동 뒤 재적용 · guestdisk/dirusage corruptKept 캐시(재시작까지) · `requestReconcile` 주기 차례 · IP ↔ DNS 처럼 다른 이름으로 등록한 같은 Director ·
  백업 복원으로 들어오는 bareos.json 의 D1 미판정 · `numOrNull(process.env…)` 약 30곳 · alerts · alarm-mutes · upgrade · ping · cvp · vmseries 화면의 새 409 응답 처리 미대조 · 엣지 시험 대행(isidu 외) · focusmon 키 인증 경로.

- **인증 · 권한 · 관리 라우트(88회차 · `authAdminAudit88`)**: 확정 7(중간 3 · 낮음 4) · 추정 0 — 1차에서 고친 유형(결정 78 ① 등록부 · 19회차 A-4 users.json — **읽기 오류 ≠ 손상**)이
  형제 설정 파일 넷에 그대로 남아 있었고(F1~F4), 복원이 폐기를 되살리는 형제 둘(F6 · F7)을 더 찾았다. 고친 것:
  **F1(중간)** `security/securitySettings.js` — security-session.json 읽기 오류(EIO 한 번)를 손상과 같은 catch 로 받아 원본을 `.corrupt` 로 옮기고 기본값(소유자 noainred 만 ·
  레거시 정책 · 단일 세션 끔 · 총 상한 무제한)으로 돌았고 디스크가 돌아와도 · 재시작해도 **영구히** 돌아오지 않았다(재현) → 원본 유지 · 마지막 값 유지(없으면 기본값 — 손상 약해짐은 결정 대기 그대로) ·
  30초 재읽기 · 저장 거절(503 settings-unreadable — 라우트는 400 + 사유) · `sessionSecurityReadError()` ·
  **F2(중간)** `security/emergencyStop.js` — 같은 경로로 2인 승인 긴급중단이 기동 때 읽기 오류 한 번에 풀리고 원본이 치워져 재시작해도 다시 켜지지 않았다 → 원본 유지 · 캐시 안 함 · 30초 재읽기 ·
  상태에 `readError`(2인 승인 토글은 막지 않는다 — 안전 스위치) ·
  **F3(낮음)** `auth/ad.js loadAdConfig` — AD 설정 · 정책 카운터(policyEpoch)가 영구 유실되고 카운터가 0 으로 돌아 A→B→A 옛 토큰 부활 방패가 약해졌다 → 원본 유지 · 마지막 값 · 저장 거절(`/auth/ad-config` PUT 503 + 사유) ·
  **F4(낮음)** `security/credentialStore.js` — 통합 계정(봉인 비밀) 파일이 옮겨지고 빈 목록이 캐시돼 다음 등록 한 건이 그 한 건만의 파일을 썼다 → 원본 유지 · 캐시 안 함 · 쓰기 거절(CREDENTIALS_UNREADABLE) · 브로커는 '없음'(닫힘) ·
  **F5(낮음)** 관리자 대리 OTP 등록 완료 문구가 늘 'OTP로만 로그인합니다' — 레거시 viewer · 혼용 · 비밀번호 전용 정책은 비밀번호를 남긴다(재현: viewer 비밀번호 로그인 계속 성공) →
  `confirmTotpEnroll` 이 `passwordKept` 를 싣고 화면 문구는 `userAdmin/roleText.js otpEnrollDoneText` 하나 ·
  **F6(중간)** `backup/stagedRestore.js` — 복원이 auth.json 의 policyEpoch 를 되돌려 백업 이후 매핑 변경으로 끝난 AD 세션(관리자 그룹에서 빠진 계정의 admin 토큰)이 되살아났다(재현) →
  `reconcileAdConfigText` 카운터 = max(지금, 백업)+1(AD 전원 재로그인 · 경고) · 지금 파일 읽기 오류면 이 파일만 적용하지 않음 ·
  **F7(낮음)** 같은 파일 — 복원이 api-keys.json 을 그대로 써서 백업 이후 폐기(+삭제)한 연동 키가 다시 'ok'(재현) → `reconcileApiKeysText` 폐기 유지 · 폐기 후 지운 키 미복원 · 이후 발급 키 유지 · 경고.
  변이 14/14. **남긴 것**: ① *(→ ✅ 91회차가 구현(`reconcilePeerTrustText`) · 110회차가 그 구현의 결함 2건을 고침)* peer-trust.json 복원이 회수(거부)한 장비 지문 · enforce→observe 를 되돌린다(F7 과 같은 종류 — 형식이 복잡해 다음 회차) ② `publicapi/keys.js` · `security/loginStore.js` ·
  `loginHistory.js` 읽기 오류도 보존(옮김) 후 새로 시작(키는 닫히는 쪽 · 기록은 의도된 설계 주석 — 영구 이탈은 같다) ③ 긴급중단 읽기 오류 동안 수집을 멈출지(fail-closed)는 결정 필요 ④ 장비 신뢰 정책 observe 전환은
  소유자만 · 본인 OTP 없음(로그인 정책 약화는 OTP — 등급 정렬 결정 필요) ⑤ 사용자 삭제가 `matrix.users` 재정의를 남겨 같은 이름 재생성 · 같은 이름 AD 세션에 제한이 걸림(제한 방향) ⑥ 로그인 화면 초기 구축 안내의
  '등록하면 비밀번호 자동 삭제' 는 OTP_ROLE_ENFORCE=false · 사용자별 재정의에서 틀림(드묾). 깊이 보지 못한 곳: `routes/admin/gpuGuest.js` · `horizonAssign.js` · `dirUsage.js` · `bmOsSuggest.js` 본문(게이트만 확인) ·
  `security/peerTrust.js` · `tlsTrust.js` · `secretVault.js` 본문 · `auth/addressMask.js` · `scopeStatus.js`.

- **vCenter 수집 코어 · 인벤토리 · 스토어(89회차 · `vcenterCoreAudit89`)**: 확정 3(높음 0 · 중간 2 · 낮음 1) · 추정 3 — 고친 것
  **F1**(중간 · 범위) `store.js` 병합의 직접 수집 **정상 · lastGood 분기**가 캐시(수집 시각)의 `location.region` 을 그대로 실었다 — 지역 범위 판정(auth/scope.js)의 입력이라
  관리자가 region 을 바꿔도 다음 수집까지(실패 중 lastGood 이면 보존 창 6시간까지) 옛 지역 범위 계정이 그 vCenter 인벤토리를 봤다(v2.611 AUTHZ2611-05 는 점검중 · 위임 분기만 고쳤다)
  → `withRegistryVcenter`(등록부 region 이 이긴다 · 도시 등 표시값은 받은 값 · 같으면 캐시 객체 그대로) · 재현: 캐시 EU · 등록부 APAC 에서 EU 계정이 두 vCenter 를 봤다.
  **F2**(중간 · 성능 — 75회차 R6 이 남긴 형제, 측정) `soapClient.js` 의 게으른 `[\s\S]*?` 13곳(QueryPerf 401 · 434 · 562 · 이벤트 1913 + 태그 pick · GPU 성능 2572 · `<ipRoute>` 879 · `<gateway>` 886 ·
  SOAP 오류 `<detail>` 234 · `<about>` 247 · 카운터 `<nameInfo>`/`<groupInfo>` 505 · `<healthState>` 1099)과 인벤토리 주 파서 `soapParse.parseObjectContent` 의 객체 경계가
  닫히지 않은 태그 반복에 O(n²)(실측 200KB: QueryPerf 1.2초 · 이벤트 한 블록 안 `<key` 2.2초 · parseObjectContent 1.0초 · `<ipRoute>` 1.4초 · `<detail>` 1.1초 · `<about>` 1.4초 — 100KB 의 약 4배)
  → `soapParse.js` 선형 훑기 넷(`returnvalBlocks`(returnvalBodies 와 경계 한 벌 + 속성) · `exactTagBodies` · `execAfter` · `firstTagInner`) · 옛 정규식과 무작위 1만 건 × 12 판정 대조 동일 · 선형 확인 · soapClient 소스 스윕(게으른 정규식 0).
  **F3**(낮음 · 성능 — 기본 꺼짐 VC_WAIT_UPDATES) `updateSession.sweep` 이 **다른** vCenter 의 쓰지 않은 증분 세션 정리(Destroy · Logout — 건별 시한 × 2)를 이 vCenter 수집 안에서 기다렸다
  (재현: 정리 1.5초 × 2 인 vc-a 를 vc-b 조회가 3초 기다림) → 맵에서 먼저 지우고 기다리지 않는다. 변이 9/9(+ 같은 뜻 변이 1 — 닫는 태그 찾기 시작점).
  · **남긴 것**: ① 한 객체 · 장치 블록 안의 게으른 정규식 — `parseObjectContent` propSet(`<val>…</val>` 200KB 0.32초) · `parseVmDevices` `<backing>…<deviceName>`(0.28초) · `<connectable>…<connected>`(1.1초) ·
  `connectInfo.js` 23 · 41(0.9초) · `updateSession.parseUpdateSet` changeSet(0.18초) — 블록 크기(한 VM 의 속성 · 장치 하나)에 묶여 남겼다, 같은 헬퍼로 바꿀 수 있다 ·
  Y 쪽 `<ipAddress[^>]*>` 처럼 `[^>]*` 는 '>' 없는 반복에 여전히 2차(전 코드 공통 모양). ② (추정) `updateSession.openSession` 은 수집 데드라인 신호 없이 로그인 · 필터 생성을 하고 열리는 동안 맵에 없어,
  데드라인을 넘긴 열기와 다음 주기의 열기가 겹치면 세션 하나가 vCenter 유휴 만료까지 남을 수 있다(재현 안 함). ③ (추정) SOAP 데이터스토어 `capacityGB` 는 `num()` 이라 summary.capacity 가 없으면 0(REST 폴백은 null —
  vim25 에서 필수 필드라 실제로 비는지 미확인 · 접근 불가 DS 의 용량 · 여유 유효성은 실물 미확인). ④ (결정 필요 · 낮음) `registry.testConnection` 은 body.username 이 저장값과 달라도 저장 비밀번호를 물려받아
  (저장 경로는 host · username 이 바뀌면 비밀을 버린다 — secretCarry) 다른 계정명으로 저장 비밀번호를 보내고, 성공하면 인증 정지를 푼다. ⑤ 개선 제안: 등록부 host 길이 상한 없음 + `/\/+$/`(관리자 입력) ·
  `/vcenters` 는 memoJson 없이 매 요청 사이트 전체(태그 · 클러스터 구성 포함)를 직렬화(측정 안 함).
  · 확인했고 결함 없음: 데드라인은 신호로 요청을 끊고 로그아웃은 외부 신호를 무시(세션 정리) · 인증 실패는 REST 폴백 없이 주기 수집 정지(보조 수집기 logs · vmseries · veeam 스냅샷도 같은 정지 기록) ·
  인벤토리 목록 · /summary · /top · /platform 의 memoJson 열쇠에 scopeKey(+ 권한) · 단건 /datastores/:id/browse inUserScope 404 · 라이선스 키는 앞 5 · 뒤 5 만.
  · 깊이 보지 못한 곳: vmExport · hostExport(xlsx) · dsBrowse · orphanScan · hostCorp · relayProbe · inventory/osScanner · vmPaging 세부 · 웹 화면 문구.

- **Horizon · 현재 사용자 · 아이실론 2차(90회차 · `horizonIsiduAudit90`)**: 확정 6(중간 3 · 낮음 3) · 추정 1 — 고친 것 F1(중간) Horizon 앱 사용 누적의 날짜별 '일부 수집' 이
  서버 하나가 그날 한 번도 못 읽혀도 '전체' 였다(2대 중 1대 종일 실패 = 성공 횟수가 기대의 정확히 절반 — 판정이 `ok < expected/2`, 계산해 둔 서버 집합은 쓰지 않았다) →
  시도했는데 한 번도 못 읽은 서버가 있으면 오늘 · 지난 날 모두 일부(`serversNoRead`) · F2(낮음) 카탈로그 첫 조회가 전부 실패하면 `at: now` 인 성공처럼 남아 6시간(TTL) 동안
  다시 읽지 않았다(그동안 앱 이름이 ID — 그날 누적이 서비스 둘로 갈라짐) → 예외 경로와 같이 `failedAt` · 30분 뒤 재시도 · F3(중간) **읽기 오류(EACCES · EIO · EISDIR)를 손상으로 보고
  온전한 원본을 `.corrupt` 로 옮김** — `horizon/sessionSettings.js`(36회차 '남긴 것' · 기본값(꺼짐)을 프로세스 수명 동안 캐시 · 저장 거절 없음) → 공용 로더 `makeJsonFileLoader`
  (서비스 점검 등재 · 30초 재판정 · 읽기 오류 중 저장 409 · GET `loadError` · 화면 안내 한 줄) · 같은 꼴 `curuser/settings.js`(읽기 오류는 캐시 없이 기본값 · 저장 409 · 라우트 409) ·
  `isidu/settings.js`(읽기 오류는 `loadErr.readError` — 저장 409 · 설정 pull 503 은 그대로) · F4(중간) 현재 사용자 '전체(합집합)' 가 Windows 쪽 서버 일부를 못 읽어도(값 오래됨 · 게스트 오류 등 —
  발행기 없음 · VM 없음은 대상 아님) 하한 표지 없이 'Windows ∪ VDI' 로 말했다(VDI 쪽은 serversFailed>0 이면 하한 — 비대칭) → `vmsTransient>0` 이면 `lowerBound` + 비고 '읽지 못한 서버 N대' ·
  웹 하한 문구를 '계정 목록 상한' 하나로 단정하지 않게(`combinedNote` · 카드 메타) · F5(낮음) 아이실론 **종합 메일** since 가 미래(서버 시계가 뒤로 감)면 그 시각까지 기록도 없이 멈춤 —
  대상별 정기 발송(v2.745 SCHED-03)에만 보정이 있었다(형제 경로의 같은 꼴) → 상태 파일에 `sinceFrom` · `sinceCap`(설정 파일은 고치지 않음) · 지금 회차는 소급 안 함 · 화면 '다음 발송' 도 같은 실효 since ·
  F6(낮음) 엣지 아이실론 결과의 음수 전체 합계 · 합 · 소요 · 오류 줄 수를 그대로 적재 → 폴더 행과 같이 음수는 null(해상도는 1 이상).
  기존 테스트 기대값 변경 1건: `audit2633` 설정 로드 오류 등록 수 50 → 51(F3 이 Horizon 실시간 사용자 설정을 공용 로더로 등재 — 의도된 변경 · 엣지 배포 설정이 아니라 ⑤ FILES 에는 넣지 않음).
  변이 9/9(F2 첫 변이는 원래 코드와 동등하지 않아 다시 만듦 — 원래 꼴로 되돌린 변이에서 실패 확인).
  **추정(재현 안 함)**: live 모드에서 데모 계정의 '지금 수집'(demoOnly — 데모 서버만)이 같은 ts 로 적재되면 조회 라우트 `currentReport` 가 그 주기 행만 합쳐 데모 서버만의 부분 합을
  serversFailed 0 인 '지금 전체' 로 보인다(추이 '' 는 이미 적재하지 않음).
  **남긴 것**: 인증 정지(auth-stopped) · 경로 없음 쉼 서버가 있으면 Horizon 전체 추이('')가 그동안 계속 NULL(정직하나 영구 — 현재 사용자 `PERSISTENT_FAIL_CYCLES` 같은 제외 규칙을 둘지 사용자 결정) ·
  대상별 결과 메일은 SMTP 실패여도 그 조사를 다시 보내지 않는다(lastScanId 를 보내기 전에 남김 — 중복 방지와 맞바꾼 설계) · 41회차 F3(발행기 스키마 v2)는 그대로 ·
  `quser` 3자리 이상 세션 ID 는 고정폭 경계에서 ID · 세션명이 어긋난다(이 값은 레코드에 싣지 않아 영향 없음 — 표시 경로가 생기면 고칠 것).
  깊이 보지 못한 곳: isidu poller · scanJournal 재개 경로(38~45회차가 집중), isidu mailHtml · bulk · rows, Horizon bulk · featureProbe, curuser agentScript(PowerShell 본문), 웹 Isidu* 화면.
  - 작업 방식 교훈: 줄 앞부분만 바꾸고 줄 끝에 `//` 주석을 붙이면 **그 줄의 나머지 필드가 주석이 된다**(F5 첫 수정이 `isiduDigestStatus` 의 lastSlot · lastSentAt 을 지움 — 기존 isiduDigest2742 ⑥ 이 잡았다).
    바꾼 모듈을 import 하는 기존 테스트를 같은 회차에 돌린 덕이다.

- **88 · 89 · 90회차 반증 + 남긴 결정 권장안(91회차 · `rebut91`)**: 확정 2(중간 1 · 낮음 1) · 결정 구현 11 · 추정 1(재현 안 됨) — 반증 결과:
  89 F1(등록부 region 우선)은 위임 · 점검중 · 직접 · lastGood · NSX 귀속(nsx/scope 가 스냅샷 region 을 본다)과 모순 없음 · 등록부 region 은 저장 정규화가 빈 값을 'Unknown' 으로 둬 비지 않음 ·
  캐시 객체는 같을 때만 공유(예전과 같다 — 병합 뒤 단계는 vcenters 항목을 바꾸지 않음) — 다만 **auto 모드 목 채움 분기**가 빠져 있었다(R1). 89 F2 는 옛 정규식과 무작위 3만 건 × 13 판정
  (CDATA · 네임스페이스 접두 · 자기 닫힘 · `<returnval_x>` · 비 BMP 글자 포함) + 테스트 57개 파일의 XML 원문 대조 동일. 89 F3 은 같은 vCenter 의 옛 세션 정리와 새 열기가 서로 다른 클라이언트(쿠키)라 경합 없음.
  88 F1 의 마지막 값 유지는 새 약화를 만들지 않는다(예전은 영구 기본값) — 단 **한 번도 못 읽은 기동**은 여전히 기본값(단일 세션 끔 · 총 상한 무제한 · otp_only → 레거시 · 유휴 분)으로 약해진다(결정 필요 — 아래).
  90 F1 은 서버를 추가한 날 · 삭제한 날 · 꺼 둔 서버에서 오탐 없음(꺼 둔 서버는 대상 아님 · 인증 정지 · 쉬는 주기는 cover 에 세지 않는다) · F4 하한의 소비처는 웹 카드 하나(엑셀 · 메일 없음) · F5 는 시계가 앞으로 가도 영향 없고
  미래 lastSlot 은 planDigestTick 이 이미 다시 잡는다.
  고친 것 **R1**(낮음 · 89 F1 덜 고침) `store.js` auto 폴백의 목 채움 항목이 목 데이터의 region(예: 북미)으로 지역 범위 판정을 갈랐다(재현) → `withRegistryVcenter` ·
  **R2**(중간 · 88 F6/F7 형제) `backup/stagedRestore.js` 복원 적용이 security-session.json · secrets-policy(.trusted).json 의 **지금 파일 읽기 오류를 '없음'** 으로 보아, 지금 otp_only · 암호화인데 읽지 못하면
  백업의 약한 판본(레거시 · 평문)으로 덮었다(재현 EISDIR — 원자 쓰기는 읽지 못한 원본도 대체한다) → `readCurrentOrThrow`(없음만 기본/백업, 읽기 오류는 이 파일만 적용 안 함) ·
  개선 90 F4 의 '읽지 못한 서버 N대 — …' 사유 목록에 대상 아님(발행기 없음 · VM 없음 — N 에 들지 않음)이 섞여 수가 맞지 않던 문구.
  결정 구현(권장안): **89ⓐ** vCenter · NSX · iDRAC(저장과 같은 정규화 주소) · Horizon(도메인 포함) 연결 테스트가 계정명 · 주소가 저장값과 다르면 저장 비밀번호를 물려주지 않고(저장 경로 secretCarry 와 같은 판정)
  인증 정지도 풀지 않는다(예전: 다른 계정명으로 저장 비밀번호 전송 · 성공 시 정지 해제) · **89ⓑ**(추정 → 재현) 증분 수집 세션을 여는 동안 데드라인 신호가 없고 맵에 없어, 겹친 다음 주기의 세션을
  늦게 실패한 옛 호출이 맵에서 지워 로그아웃 없이 남았다 → 신호를 로그인부터 · '여는 중' 표지(다음 주기는 전체 조회) · 맵 자리가 자기 것일 때만 바꿈 · 로그인 뒤 수집기 생성 실패도 로그아웃 ·
  **89ⓒ** SOAP 데이터스토어 용량을 못 읽으면 null(`soapDatastoreSpace` — REST 와 같은 규칙, 용량 미상 DS 가 사용량 미상에 잡힌다) · **88③** 긴급중단 파일을 한 번도 못 읽은 읽기 오류 동안은 멈춤(fail-closed ·
  readError.failClosed · 화면 안내) · **88④** 장비 신뢰 enforce → observe 는 소유자 + 본인 OTP(실제로 약해질 때만 — env 강제 · 이미 observe 면 묻지 않음 · 화면 OTP 입력) · **88①** 복원이
  peer-trust.json 의 enforce · 회수(거부)한 지문을 되돌리지 않고 이후 항목은 남김(`reconcilePeerTrustText`) · **88ⓓ** PUT /security/session 저장 예외 상태(503 settings-unreadable)를 400 으로 바꾸지 않음 ·
  **88⑤** 사용자 삭제가 permissions.json 사용자별 도구 재정의도 지움 · **90ⓐ** Horizon 전체 추이 — 같은 사유로 연속 3주기 실패한 서버(인증 정지 등)는 부분 합 판정에서 빼고(`hzTrendTotal` ·
  현재 사용자 `advanceFailState`/`persistentFailKeys` 한 벌에 keyOf · isFail 옵션) lastResult `serversPersistent` · 화면 한 줄로 밝힘.
  기존 테스트 기대값 변경 2건(의도): `authAdminAudit88` F2 읽기 오류 중 isStopped false → true(88③) · `rvH_peerTrust` ⑤-c observe 는 OTP 없이 403 → OTP 로 200(88④). 변이 17/17(+ 같은 뜻 1 — catch 의 맵 자리 확인은
  '여는 중' 표지 · busy 때문에 다른 세션이 자리를 바꿀 경로가 없다 — 심층 방어).
  · **남긴 것**: ① (결정 필요) security-session.json 을 **기동 때부터** 못 읽으면 기본값으로 약해진다 — S-07(자격증명 정책)처럼 신뢰 사본(저장 · 정상 읽기 때 맞춤)으로 복구할지 · 손상도 같이 볼지 ·
  ② 90ⓑ(데모 계정 '지금 수집' 부분 합) 재현 안 됨 — 순수 live 에서는 targetServers 가 데모 등록을 빼 대상 0 → 적재 전 반환. 데이터 원천을 mock 으로 바꾼 직후 다음 스냅샷까지(한 주기)만
  이론상 가능(추정) · ③ 긴급중단 파일 **손상**은 예전 그대로 비활성(읽기 오류만 fail-closed — 결정 범위) · ④ 연결 테스트 승계 판정 grep 범위는 `password: saved.password` 꼴 4곳 + SAN · PDU(이미 accessMoved) —
  SMTP · 수집 서버 · GPU 게스트 · Veeam 은 보지 않았다 · ⑤ 웹 화면 3곳(장비 신뢰 OTP 입력 · 긴급중단 읽기 오류 안내 · Horizon 영구 실패 한 줄)은 Chromium 미확인.
  · 대상별 결과 메일 SMTP 실패 재발송 안 함은 확인만(notify.js — lastScanId 를 보내기 전에 남기고 실패는 last 에 기록) · 90 F3 의 공용 로더 전환은 깊이 보지 않음.
  · 정정: 89ⓐ iDRAC 수정(`idrac/registry.js`)은 동시에 커밋된 93회차 커밋(228415465)에 함께 들어갔다(그 회차의 변경이 아니다).

- **지표 · perf · 로그 · 네트워크 · 시스템 · 베어메탈 스토리지 연결(92회차 · `server/test/miscAudit92.test.js`)**: 확정 5(중간 4 · 낮음 1) · 추정 0 — 결정 G2(읽기 오류 ≠ 손상)의 형제 꼴이 이 범위 다섯 곳에 남아 있었다(읽기와 JSON.parse 를 catch 하나로 받아 EACCES · EIO · EMFILE · EISDIR 도 손상으로 보고 원본을 `.corrupt` 로 옮김 — 재현은 EISDIR). 고친 것 F1(중간) `net/monitor.js` 연속 네트워크 모니터 정의(SSH 비밀번호 · 개인키) — 옮긴 뒤 다음 저장이 한 건만 든 파일을 썼다 → 공용 판정(`util/jsonFileRead.js makeJsonFileReader` · 손상만 예전 backupCorrupt 문구 그대로) · 읽기 오류 동안 빈 목록은 자리 표시(캐시 안 함 · 30초 재읽기) · 저장 · 삭제 거절(`monitorsWriteRefusal` — PUT 은 200 ok:false 본문을 화면 requireChanged 가 사유로 보임) · persist 마지막 방어선. F2(중간) `metrics/settings.js` · `metrics/vmperfSettings.js` — 보존일이 env 기본(롤업 1,830일 · 원본 0 / VM 성능 90일)으로 바뀌어 다음 prune 이 관리자가 길게 잡은 이력을 지웠다(복구 불가 · 옮긴 파일 때문에 재시작해도 기본값) → 읽기 오류면 마지막으로 읽은 값으로 돌고, 한 번도 못 읽었으면 보존일 '모름'(`metricsRetentionUnknown` · `vmperfRetentionUnknown`)이라 sampler 두 prune 을 건너뛴다 · 저장 409(`PUT /tools/waste/settings` 는 라우트가 먼저 409 + 사유). F3(중간) `logs/settings.js` — 기본값(보관 365일 · 1,024MB · 저장 위치 CONFIG_DIR)을 프로세스 수명 동안 캐시해 다음 정리가 긴 로그를 지웠다 → 읽기 오류는 캐시하지 않고 `logSettingsUnknown()` 동안 `pollLogsOnce` 가 수집 · 정리를 건너뜀(`settingsUnreadable` — 기본 위치에 새 DB 를 만들어 쓰지 않게) · 저장은 거절 본문(라우트가 async 라 던지지 않는다). F4(낮음) `system/nfsMounts.js` — 같은 꼴 + `{"mounts":"x"}` 가 목록 조회마다 TypeError → 손상(객체 아님 · 배열 아님)만 보존 · 읽기 오류 중 등록 400 · 삭제 409(사유 포함). 변이 7/7(F1 · F2 · F2' · F3 · F3 폴러 · F4 · sampler 조건). **남긴 것**: ① `GET /admin/net/monitors` · `GET /admin/nfs-mounts` 는 읽기 오류 중 빈 목록을 '없음' 처럼 보인다 — 표지 함수(`monitorsWriteRefusal` · `nfsMountsReadError`)는 내보냈고 응답에 싣는 것은 routes/admin(이번 회차 다른 담당 — 제안(메인)) ② `PUT /admin/metrics/settings`(routes/admin/gpuGuest.js)는 모듈이 던지는 409 를 전역 핸들러가 'bad request' 로 바꿔 사유가 빠진다(제안(메인) — 라우트에서 `metricsSettingsRefusal()` 409) ③ `perf/settings.js`(hang 로그 보존일) · `logs/poller.js` 수집 커서 파일도 같은 catch 꼴(낮음 — 상태 · 짧은 보존) ④ 로그 설정 읽기 오류 중에도 화면 조회(`GET /tools/vclogs`)는 getLogsDb 가 기본 위치 DB 를 열 수 있다(저장 위치를 따로 지정한 경우 — 조회만 · 쓰기는 폴러가 건너뜀) ⑤ docs/ARCHITECTURE.md 생성 절이 낡았다(audit2613h — 여러 담당의 줄 수 변화 · 문서 재생성은 메인). 깊이 보지 못한 곳: bmstor 엣지 수신 정제 · ioDb/historyDb 집계 · metrics/db.js 조각 양보 · logs/db.js searchAsync 실측 · net/tcpdump 출력 파서(정규식은 앵커 · 선형으로 판독만) · 웹 화면(Chromium 미실행 — 화면 변경 없음).

- **iDRAC · 파트 장애 2차(93회차 · `idracPartAudit93`)**: 확정 5(높음 0 · 중간 3 · 낮음 2) · 추정 2 — 고친 것 F1(낮음 · 재현 — 81회차 남긴 것 P1) iDRAC 인벤토리가 매니저 로그(SEL · LC)를
  둘 다 못 읽거나 매니저 id 가 없어도 `events` 가 빈 배열이라 하드웨어 U 가 'SEL Critical 0건 · ok', 스냅샷이 '최근 이벤트 없음' 이었다 → `idrac/redfish.js` 가
  `collections.events` 'ok'(로그 GET 하나라도 성공 — 0건도 ok) | 'failed' 를 남기고 `bmusage/hwFacts.shapeHwFacts` · `bmusage/snapshot/run.js idracSnapshotFacts` 는
  'failed' 면 null(못 읽음) · 스냅샷 화면(BmSnapshotTab)은 null 을 '못 읽음' 으로 따로 말한다 · 이 표지는 장비 도달(reachable) 판정에 넣지 않는다(파트 장애 보류 사유 불변) ·
  표지 없는 예전 캐시는 예전 판정. F2(낮음 · 재현 — 결정 78 ① 의 형제 경로) iDRAC 등록부 **읽기 오류** 중 가져오기(CSV) · 일괄 등록 · 스캔 등록(수동) · 일괄 삭제가
  saveRegistry 의 마지막 방어선(assertWritable)에서 던져 전역 오류 처리기의 사유 없는 409 'bad request' 를 받았고, 소속 vCenter 일괄 지정은 빈 목록을 읽고 '0대 변경 · 성공'(200) →
  `importServers` · `deleteServers` · `assignVcenter` 가 먼저 409 결과(addServer 와 같은 순서) · 라우트 다섯이 `result.status`. F3(중간 · 재현 — 34회차 F4 · 결정 78 ① 의 형제)
  `idrac/scanRanges.js`(스캔 계정 · iLO 계정)가 읽기와 파싱을 catch 하나로 받아 **읽기 오류**(EACCES · EIO · EISDIR)에도 원본을 `.corrupt.*` 로 옮겼다 — 대역 0개 · 주기 스캔 정지 ·
  다음 저장이 새 파일 → 공용 판정(`registryCore makeLoadError.read`) · 읽기 오류 중 저장 · 삭제 · 라벨 · CSV 가져오기(드라이런 포함) 409 · write() 마지막 방어선 · 30초마다 다시 읽어 재시작 없이 풀림 ·
  GET 에 고정 문구 loadError · 손상은 예전처럼 보존본 + 관리자 저장 허용. F4(중간 · 재현 — 같은 꼴) `partfault/settings.js` 도 읽기 오류에 원본을 옮기고 기본값(꺼짐)을 **재시작까지**
  캐시했다 — 중앙의 파트 장애 판정 · 알림이 조용히 꺼지고, 다시 켜는 저장이 엣지별 스위치 · 보존일을 잃은 새 파일을 만들었다 → 공용 로더(`makeJsonFileLoader` — 78회차 F8 relaycheck 와 같은 꼴) ·
  `partFaultSettingsWriteRefusal`(설정 라우트 409 + 사유) · persist 마지막 방어선(엣지 applyCentral 포함 — pull 이 잡는다) · 읽히면 30초 안에 원래 값(켜짐)으로.
  확정 미수정 F5(중간 · 재현 — **결정 필요**) 33회차 F2 교체 규칙(시리얼 키 PSU · 디스크 교체 뒤 옛 장애 '제거됨' 닫기)이 **엣지 위임 서버에는 한 번도 적용되지 않는다** —
  push 프로토콜 2 는 ok · unknown · absent 파트를 키 꼬리(`kind:partId`)만 싣고 중앙 `central/partFaultEdge.js` 가 그것을 keyKind 'name' · label = partId 로 되살려,
  `replacementOf` 의 '같은 이름 · 시리얼 키' 조건이 늘 거짓이다(재현: 같은 입력이 중앙 로컬은 closed removed · 엣지는 held missing). 위임 법인 서버의 교체된 PSU · 디스크 장애는
  사람이 하나씩 수동 닫기 전까지 '누락' 보류로 남는다. 고치려면 엣지 push(시리얼 키 파트의 label 을 싣는 칸) + 중앙 정제 화이트리스트 + 엣지 업그레이드(구버전 엣지는 예전 그대로 보류).
  추정 P1(낮음) `partfault/extract/idrac.js CAPS` 의 disks 32 · storageControllers 4 는 redfish 의 **컨트롤러당** 상한(8 × 32 · 8 × 4)과 달라 디스크 32개 이상 서버에 '상한에 닿았을 수 있음' 을
  과다 표시한다(표시 힌트만 — 판정 무관). 추정 P2(낮음) 관리자 수동 닫기와 폴러 전이가 겹치면 같은 키의 close 이벤트가 두 번 남을 수 있다(행은 하나 — 사건 집계 영향 미확인).
  변이 14/15(살아남은 1건: scanRanges write() 마지막 방어선 — 앞 거절들에 가려 도달 경로가 없다 · 심층 방어).
  바꾼 기존 테스트(의도된 변경): redfishCollections2548(컬렉션 키에 events) · audit2583 N3(CONFIG_DIR 가 일반 파일 아래면 이제 읽기 ENOTDIR 로 쓰기 전에 409 — 'ok:false + 사유' 는 그대로) ·
  securityAudit2026-08-17(scanRanges 를 공용 등록부 읽기 단언으로).
  **남긴 것**: F5(결정 필요) · 같은 '읽기 오류 = 손상' 꼴이 `idrac/powerSettings.js`(전력 표시 설정) · `idrac/scanPoller.js loadScanSettingsFile`(스캔 주기)에 남았다(설정 값이 단순 — 낮음) · P1 · P2.
  깊이 보지 못한 곳: partfault incidents · notify · db 마이그레이션 · idrac ome/omeCache · sensorDetail(Cache) · roomTempSeries · serverTrendSeries · idracTrend 내보내기 · hwSummary/invView 세부 ·
  scan.js 프로브 본문 상한 · localScan · 웹 IdracDetailModal · 파트 장애 화면(PartFaults.jsx). 화면 변경(BmSnapshotTab 문구 한 줄)은 Chromium 으로 보지 않았다.

- **Veeam B&R · EM · 실행 run · 관리 2차(94회차 · `veeamAudit94`)**: 확정 4(높음 0 · 중간 2 · 낮음 2) · 추정 1 — 고친 것
  **F1(중간 · 재현 — 87회차 85 E2 확정)** `veeam/registry.js applyPulledServers` 가 `db.servers` 를 쓰기 **전에** 바꿔, 저장 실패(ENOSPC · 봉인 정책 잠금 · EISDIR) 뒤
  다음 pull(서명 미갱신 → 같은 목록 재적용)의 removed · moved 가 비었다(재현: 1차 removed [] · moved [] → 고친 뒤 ['B'] · ['A']) — 빠진 서버의 결과 · 인증 정지가 남고,
  접속처를 고친 서버가 옛 접속처의 인증 정지(credHash 는 계정 · 비밀번호만 본다)로 계속 멈췄다. 새 목록을 먼저 쓰고 성공해야 메모리에 반영(`commit`) ·
  같은 꼴 saveServer · deleteServer(사본 위에서 고침) · `em/registry.js` saveEm · deleteEm(실패 400 인데 폴러는 새 접속처 · 비밀번호로 돎) ·
  `snapEvents` saveManualAccounts · applyPulledAccountsEx(실패한 적용을 메모리에 남겨 다음 pull 이 'same' 으로 끝내 쓰지 않음) · `run/settings` saveRunSettings ·
  **F2(중간 · 재현 — 결정 G2 형제 · 88 · 92회차와 같은 꼴)** Veeam 저장 파일 아홉 곳이 읽기 · 파싱을 catch 하나로 받아 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고
  원본을 `.corrupt.*` 로 옮겼다 — backup-marks(VM 정책 · 중요도 · 메모 최대 5만 — 재시작 뒤 저장이 열려 한 건만 든 새 파일) · veeam-backup-run(서버별 저장소) ·
  veeam-backup-runs(진행 중 실행이 사라져 서버별 409 가드가 풀림 — 같은 서버로 백업 · 빼기 · 삭제가 다시 열림) · veeam-vc-accounts(재시작 뒤 빈 목록이 엣지로 내려가 사본까지 지움) ·
  veeam-em-map · vm-list-prefs · veeam-portal-vms · veeam-em-vms · backup-stale-alert. 이제 공용 판정(`makeJsonFileReader` · registryCore `loadErr.read`) — 원본 유지 · 캐시 안 함(30초 간격 재읽기 —
  읽히면 재시작 없이 풀림) · 쓰기 거절/건너뜀(표시 503 readError · 실행 설정 409 · 실행 기록은 **모든 서버를 바쁨**(`serverBusy` kind runs-unreadable — planFor · busyIssue · claimServer 가 같이 막힘) ·
  계정 학습은 건너뛰고 pull 적용은 오류 · EM VM 합치기는 던져 storeError) · 손상은 예전과 같다(보존본 + 빈 값). 화면: 실행 설정의 '저장하면 새 설정으로 씁니다' 가 읽기 오류일 때 사실과
  달라 `settingsReadError` 로 갈랐고 · 실행 이력 빈 목록이 읽기 오류면 '실행 없음' 대신 막힌 사유(`runsUnreadable`) · 메일 상태 파일도 공용 판정(손상 보존) ·
  **F3(낮음 · 재현)** `licenseWatch.evaluateLicenses` 가 이번 목록에 없는(첫 수집 전 · 실패 중 마지막 성공분 없음) 서버의 단계를 지워, 다시 읽히는 순간 같은 D-30 · 만료 알림을 다시 보냈다 →
  등록된 서버(keep)의 단계는 유지 · 지운 서버만 정리 · **I1(낮음)** `agent/veeamRunWorker.js` 회신 · 인출 오류 본문 3곳 `res.json()` → `readJsonCapped`(64KB — 85 E3 형제). 변이 13/13.
  기존 테스트 기대값 변경 없음. `poller.js` 머리말의 '제자리에서 바꾸고' 를 사실대로.
  **남긴 것**: ① (추정) 모니터링 수집의 목록 상한(백업 개체 3만 · 복원 지점 5만 · 작업 3만)에 걸린 결과도 ok 라 `veeamMatchFor` known 이 참 — 잘린 쪽에 있던 보호 VM 이 '미보호' 로
  판정돼 기본 설정(미보호 → 포탈 전용 잡)으로 두 번째 잡에 들어갈 수 있다(현 규모 5,850 VM 에서는 닿기 어려움 · 고치려면 결과에 잘림 표지 + 엣지 정제 화이트리스트 — 결정 필요)
  ② forgetLearned 는 쓰기 실패 뒤 메모리를 되돌리지 않는다(라우트 500 · 재시작하면 디스크 값) ③ 실행 기록 읽기 오류 동안 `inflight.runningVeeamWork` 는 실행을 모른다(업그레이드가 기다리지 않음 —
  그때 새 실행은 막혀 있다) ④ licenseWatch 는 알림 발송 전에 단계를 저장한다(발송 실패면 그 단계 알림은 다시 가지 않는다 — 기존 설계).
  깊이 보지 못한 곳: snapCollector · snapDb · snapEvents 요약(이벤트 경로) · vmListXlsx · backupErrors · backupSchedule · em/parse · em/view · 웹 Backup 화면 전반(Chromium 미실행).

- **GPU 2차 · 웹 공통 컴포넌트(95회차 · `server/test/gpuAudit95.test.js` · web `components/webCommon95.test.js`)**: 확정 7(중간 2 · 낮음 5) · 추정 1 — 고친 것 F1(중간 · 데이터 손실 — 36회차 '남긴 것') `gpu/physicalRegistry.js` 물리 GPU 서버 등록부(SSH 계정)가 읽기 · 파싱 · 복호를 catch 하나로 받아 **읽기 오류**(EISDIR 재현 · EACCES · EIO)도 손상으로 보고 원본을 `.corrupt.*` 로 옮긴 뒤 빈 목록으로 돌았고, 다음 등록 한 번이 그 한 건만 든 파일을 썼다(다른 서버 계정은 보존본에만) · 손상 표지가 화면 · API 어디에도 없어 빈 목록이 '등록 없음' 처럼 보였다(재시작 뒤 보존본만 있어도) · 원소 null 하나에 목록 · 등록 · 폴러가 매번 TypeError → 공용 등록부 읽기(`util/registryCore.js makeLoadError` — bmstor · idrac 와 같다): 읽기 오류는 원본 유지 · 캐시 안 함 · 쓰기 409(`physicalWriteRefusal` — 등록 · 수정 · 삭제 · 자동 등록은 SSH 접속 **전에**) · 손상은 보존 + 표지(관리자 저장이 새 등록부 — v2.612) · 객체 원소만 · 메모리는 쓰기 성공 뒤에만(수정은 사본) · `GET /admin/gpu-physical` 에 `loadError`(요약 — 원문 조각 없음) · 화면 배너(`physicalGpuText.physicalLoadErrorText`) · 자동 등록 · 일괄 등록이 저장 거절을 '등록됨' 으로 세던 것 · 화면 삭제가 거절 본문(ok:false)을 무시하던 것 · 설정 연동(linkcheck noteLoadError)이 찾는 `registryLoadError` 이름(없으면 읽기 오류 중 연동 대상이 '설정에서 사라짐'). F2(중간) `gpu/gpuModelMem.js inferGpuMemGB` 가 모델을 낱말 경계 없이 맞춰 PCI 장치 이름 꼴에서 틀린 명목값 — 'GA102GL [A10]' → 48(실제 24) · 'GA107GL [A16]' → 24 · 'RTX A4000' → 48 · 'GA102GL [RTX A5000]' → 48 — vGPU 할당률 분모(max(보고, 명목))와 패스스루 용량이라 A10 이 '48 GB 중 24 GB(50%)' → 낱말 표 · 여러 모델이 쓰는 칩 이름(GA102)은 지어내지 않음(0 = 모름) · 입력 256자(⚠ 이 현장 vCenter 의 GPU 이름 꼴은 확인 못 함 — 두 꼴 모두 맞게 읽는다). F3(낮음 · 92회차 '남긴 것' ②) `PUT /admin/metrics/settings` 읽기 오류 409 를 전역 핸들러가 'bad request' 로 바꾸고 GPU 설정 · 지표 설정 화면은 r.settings 를 읽다 TypeError 문구 → 라우트가 먼저 409 + 사유 · 두 화면이 거절 본문을 사유로. W1(낮음 · Chromium 재현) 모달 배경 닫기가 `e.target === e.currentTarget` 만 보아 **창 안에서 끌다(글 선택 · resizable 모서리) 배경에서 떼면** 닫혔다(브라우저가 click 을 공통 조상에 보낸다 — 입력 중 값 소실) → `components/backdropClose.js`(누름 · 뗌 모두 배경일 때만 · 훅 없음) — Modal · CsvBulkModals(3) · VmConsole · ExportPreviewModal · Modal 에 role=dialog · aria-modal · aria-label. W2(낮음) 표 정렬 `sortKeyOf` 가 '3분 전' · '2시간 전' 상대 시각을 앞 숫자로 정렬('1일 전' < '2시간 전' < '3분 전' < '10초 전' < '45분 전') → 지금에서 뺀 시각(날짜 셀과 같은 축) · '방금' = 지금. W3(낮음) `sortKeyOf` NUM_RE 앞뒤 `\s*` 가 '1 + 공백 n + 글자' 에서 O(n²)(8,000자 한 칸 63ms — 1,000행이면 63초) → 수 판정은 64자 이하만 · 글 속 날짜는 앞 256자. W4(낮음) 스냅샷 나이 화면 `<ResultCount count=…>` 가 없는 인자라 늘 '총 0개' → `total`. 개선: 물리 GPU 수집이 MIG(utilNA)의 파서 0 을 utilPct 로 싣던 것 → null(게스트 폴러 v2.593 DATA-02 와 같은 규칙) · `ResultCount` 가 null · 글자 total 에 toLocaleString 으로 던지던 것 → '—'. 소스 스윕: 날 `<table>` 0곳(남은 2곳은 주석) · JSX 미정의 컴포넌트 0곳(ESLint no-undef 는 JSX 이름을 보지 않는다 — 실측) · 훅 규칙은 lint 가 error 로 막는다. 기존 시험 기대 변경: `securityAudit2026-08-17`(physicalRegistry 를 공용 등록부 읽기 판정으로 — idrac · scanRanges 와 같은 꼴) · web `audit2727e` 두 허용 목록에서 PhysicalGpuManager · GpuSettings · MetricsSettings 를 뺐다(고쳤으므로). 변이 9/9(서버 5 · 웹 4).
  **남긴 것**: ① 같은 배경 닫기 꼴이 화면 20곳에 남았다(Collectors 5 · AgentScans 2 · VmTrackTool 2 · Login 2 · VmProvision · CompareMatrix · FeatureUsage · SshAccessSettings · EmptyInvModal · IdracDetailModal · VCenterAdmin · NsxAdmin · RightsizeReport · BmStorageTool · BmTrendPopup · DsTrendModal · StorageTrackTool · HardwareTools · FocusMonTool · GuestDiskDetailModal — `{...backdropClose(onClose)}` 로 바꾸면 된다 · 다른 담당 화면이 섞여 이번에 손대지 않았다) ② `text-transform: uppercase` 잔존 8곳(About 3 · StorageGrowthTool · ServerTempBoard · styles `.collector-diag-section-title` · `.ov-console-label/status` · loginThemes `.lt-lab`) — 지금 글자는 이미 대문자 · 한글 · 장식 영문뿐이라 보이는 손상은 없다(규칙 위반 — 정리할지 결정) ③ 추정(낮음): `/api/central/gpu-guest-data` 의 direct-mode 봉인이 vcenters.json 을 못 읽으면(`loadVcenterConfig` 가 손상 · 읽기 오류를 빈 목록으로) 비어 미등록 vCenter 와 같은 TOFU 통과 — 등록부 손상 동안만 · 재현 안 함 ④ linkcheck `LOAD_ERROR_REASON` 이 읽기 오류에도 '손상본을 보존했습니다' 라 말한다(문구) · 검색 색인(inventoryIndex) · idracCore 는 읽기 오류 중 빈 목록을 그대로 쓴다 ⑤ `STable limit` 이 고정(합계 · data-pin) 행도 상한 안에서 자른다(지금 그런 호출부 0 — 잠재) · `tableKeys.uniqueKeys` 는 실제 id 가 '~1' 로 끝나면 겹칠 수 있다(이론) ⑥ 결정 필요(이어짐): MIG 프로파일 슬롯 수(모델별 MIG 표 근거) · 물리 GPU 호스트명 등록(정책 ㉡) ⑦ docs/COMMON.md 에 새 헬퍼(backdropClose) — 릴리스 재생성.
  깊이 보지 못한 곳: GPU 게스트 폴러 pollLive · guestops 파일 전송 · 엣지 gpuGuestPush 보류 · allocTreeXlsx 시트 · gpu-guest 설정 화면(GpuGuestSettings) · 웹 공통 EntityDetail · VmReconfig · WorldMap · loadState · Palette. Chromium 은 일반 페이지로 끌어 떼기 동작만 재현했다(포탈 화면 1440 · 400 판독은 하지 않았다 — 화면 변경: 물리 GPU 배너 · 모달 속성).

- **92 · 93 · 94 · 95회차 반증 + 남긴 결정(96회차 · `server/test/rebut96.test.js` · web `views/rebut96.test.js`)**: 확정 4(중간 2 · 낮음 2) · 추정 반증 1 — 고친 것
  R1(중간 · 재현 — 92회차 F3 의 덜 고침) 로그 보관 설정을 못 읽는 동안(`logSettingsUnknown`) 폴러는 건너뛰지만 다른 소비처(상태 · 조회 · 재부팅 · VM 변경 · Veeam 요약)가 부른
  `getLogsDb` 가 **기본 위치**(CONFIG_DIR) DB 를 열어 캐시했고, 설정이 다시 읽히면(저장 위치를 따로 지정한 현장) 폴러가 그 캐시된 기본 위치 DB 에 이어 썼다(관리자가 고른 디스크가 아님 ·
  이력이 둘로 갈림 · 재시작 · 경로 저장 전까지) → '모름' 동안 연 핸들을 표시하고 회복 뒤 경로가 다르면 닫고 지정 위치로 다시 연다 · `logStatus` 는 '모름' 동안 DB 를 열지 않고 `settingsUnreadable` ·
  사유 · `GET /tools/vclogs` · `export.csv` 는 503 `settingsUnreadable`(92회차 남긴 것 ④) · 화면은 '수집 꺼짐' · '켜고 정책을 저장하세요'(저장은 거절된다 — 사실과 다름) 대신 '설정 파일을 읽지 못해
  수집 · 정리를 건너뜀' + 배너(아래 값은 기본값) · 정책 저장 버튼 잠금 · 보관 종류 '—'. R2(낮음 · 재현 — 93회차 F3 의 덜 고침) `GET /admin/idrac/scan-ranges` 가 읽기 오류를 200 + `loadError` 로
  싣는데 화면(IdracAdmin loadScanRanges)이 버려 '저장된 스캔 대역이 없습니다' 라고 말했다 → `scanRangesLoadErrorText` 를 오류 배너로(빈 줄 숨김). R3(중간 · 재현 — 95회차 W1 의 덜 고침)
  `backdropClose` 가 누름만 확인해 **배경에서 누르고 창 안에서 뗀** click(공통 조상 = 배경)도 닫았다(머리말 '누름과 뗌 모두 배경' 과 다름) → mouseup 대상도 기록(터치 탭은 호환 사건이 같은 대상 ·
  Esc 는 EscClose 별개) · webCommon95 시험 순서에 mouseup 추가(의도된 변경). R4(낮음 · 재현 — 95회차 F2 반증) 서버 `inferGpuMemGB` 의 `\b` 가 밑줄을 낱말 글자로 봐 'NVIDIA_A10' · 'grid_a40-24q' 꼴이 0 —
  웹 `modelHasFamily`(영숫자 아닌 것으로 나눔)와 판정이 갈렸다 → 경계를 '영숫자가 아닌 것' 으로(지금 호출부 = 호스트 GPU 장치 이름이라 실해는 없었다 — 정직 기록).
  반증 결과(결함 아님 — 근거): 92 F2 '보존일 모름' 의 prune 건너뜀 — 83회차 R1 규칙(허용 최장 보존으로만 정리)과 결과가 같다(지표 · VM 성능은 0 = 무제한을 허용하므로 허용 최장이 곧 무제한 ·
  유한 상한 3,650/1,830일로 지우면 무제한을 고른 이력을 지울 수 있다) · 크기 상한은 어느 쪽도 없다 → 조용히 서지 않게 콘솔 10분 1줄 · `metricsSamplerStatus.retentionUnknown`/`vmperfRetentionUnknown`.
  93 F1 events 'failed' — 파트 장애는 COLLECTION_KINDS 만 보고(events 무관) · 도달 판정 제외 · SEL 칸은 예전에도 실패 한 번에 'ok(0건)' 로 흔들렸다(지금은 '못 읽음' — 새 흔들림 없음) · 표지 없는 캐시는 예전 판정.
  93 F3/F4 저장 409 — putJson · delJson 이 409 본문을 돌려주고 두 화면이 `r.reason` 을 보인다(확인) · 파트 장애 화면은 설정 못 읽음을 몰랐다 → `GET /tools/part-faults` 에 `settingsUnreadable`(관리자) ·
  배너 · 스위치 잠금(개선). 94 F2 runs-unreadable — 30초 재읽기로 풀림(94 시험) · 읽기 오류는 `_runs` 가 비어 있을 때(기동)만 나므로 이 프로세스의 실행 중 작업은 없다 · 회복 뒤 recoverRuns + 추적기가
  남은 세션을 이어 합친다(시한 안) · 화면: 모든 서버에 '진행 중' 을 달던 것 → `busyFlags` 로 '진행 여부 모름'(개선). 94 F1 — applyPulledServers · commit 은 await 없는 동기 구간이라 pull 동시 실행과 끼어들 틈이 없다 ·
  sealSecretsDeep 은 사본. 95 W2 — 바뀐 것은 `^\d{1,7}\s*(초|분|시간|일)\s*전$` · '방금' 셀뿐(다른 표 순서 무변) · W3 64자 · 256자 상한은 수 · 날짜 셀 길이보다 크다. 95 추정 ③ — **TOFU 통과 아님**:
  `loadVcenterConfig` 가 못 읽으면 빈 목록이라 `vcCollectModes` 가 null 이 아닌 빈 Map → 전 항목 '등록되지 않은 vCenter' 로 버리고 200(재현 — 사유가 틀림) → `vcRegistryUnreadable` · 지속형 503 registryUnreadable.
  결정 구현(권장안): 93-F5 엣지 partfault push 에 `serialLabels`(시리얼 키 파트 꼬리 → 이름) + `partIdents: 1` — **프로토콜 판(v)은 2 그대로**(올리면 옛 중앙이 프로토콜 1 '닫지 않는 쪽' 으로 접는다) ·
  중앙 정제는 표지가 정수 1 이상일 때만 · 자기 키 · 글자 · 200자 · 그 밖은 예전처럼 이름 키 → 새 판 엣지는 33회차 교체 규칙이 맞아 '제거됨', 옛 판은 '누락' 보류 그대로 · 분류 `replaceRule` · 화면 '교체 판정 미지원 n곳(엣지 업그레이드 필요)'.
  92 ⓑ `GET /admin/net/monitors` · `/admin/nfs-mounts` 읽기 오류 표지 + 배너 · `perf/settings.js`(읽기 오류 중 hang 로그 보존은 **허용 최장 90일** — 83 R1 · 저장 409) · `idrac/powerSettings.js` · `idrac/scanPoller.js`
  (원본 유지 · 캐시 안 함 · 409) · `logs/poller.js` 커서 파일(읽기 오류는 보존본 없이 다음 주기 재시도) — `PUT /admin/metrics/settings` 409 는 95회차가 이미 넣었다. 93-P2 수동 닫기 + 폴러 전이 겹침 —
  `applyTransition` 이 행을 실제로 지운 쪽만 close 이벤트 · 결과 closed 수. 94-① Veeam 수집 목록 잘림 표지 `truncated`(작업 · 백업 객체 · 복원 지점 · VM 상한) — client 결과 · 중앙 정제 화이트리스트(아는 키 ·
  정제의 VM · 작업 상한도) · lastOk 에도 · 대조(veeamMatchFor)가 신선한 결과 중 잘린 것이 있으면 표지 → `runStatusOf` 가 '대조 없음' · '복원 지점 없음(in-job)' 을 '모름'(포탈 전용 잡 배치에서 빠짐) · 근거가 있는 VM 은 그대로.
  95-① 배경 닫기 꼴 26곳(19 파일)을 `{...backdropClose(…)}` 로(진행 중 잠금은 disabled) · 소스 스윕 0곳 · 95-② `text-transform: uppercase` 10곳 제거(About 3 · StorageGrowthTool · ServerTempBoard · parts MonoLabel ·
  styles 3 · loginThemes) — 영문 고정 문구는 대문자로 적어 보이는 글자 그대로 · audit2613b 허용 목록 0(의도된 변경) · 스윕 시험.
  변이 18/18(격리 사본 — 서버 시험이 잡은 것 17 · 웹 vitest 1). **남긴 것**: ① `edgeVcWriteDenied`(vmseries 등 형제 수신)도 vcenters.json 못 읽음 중 빈 Map 으로 '등록 밖' 거부 — 안전측이지만 사유가 틀리고 머리말('판정하지 않는다')과 다르다
  ② 지표 설정 화면(MetricsSettings '보존 N일')은 `retentionUnknown` 을 아직 말하지 않는다 ③ 수동 닫기와 폴러 닫기가 겹치면 폴러 쪽 해소 알림은 그대로 갈 수 있다(이벤트만 한 번) ④ 잘림 표지는 백업 실행 계획에만 —
  모니터링 화면의 '미보호' 수(veeamCount)는 잘린 결과에서 여전히 단정한다(notes 로만 안내) ⑤ 상대 시각 정렬 키는 셀마다 Date.now() 라 같은 문구끼리 ms 차이(내림차순에서 같은 문구의 순서가 뒤집힐 수 있음 — 표시 무해)
  ⑥ 동시 진행 다른 담당의 작업 트리 변경으로 authAdminAudit88 · bmusageAudit77 · audit2603a(loginStore push 스윕) · audit2613h(ARCHITECTURE 생성 절)가 실패 — 이 회차 파일 무관.
  깊이 보지 못한 곳: 화면 변경(로그 배너 · 스캔 대역 · 파트 장애 · NFS · 모니터 · 백업 · 대문자 · 모달 26곳)을 Chromium 1440 · 400 으로 보지 않았다 · Palette(누름 즉시 닫기)는 그대로 · 엣지 partfault 실제 엣지 판 혼재 실측 없음.

## 전체 점검 이어서 — 106~118회차(2026-11-17~18 · 사용자 '전체 소스 분석해서 버그, 보안 취약점패치, 잔여작업 등 수행 · 버그가 없을때까지 · 최대 30회' · 표준 검증 · 3영역 + 반증 1 병행 · 10회 묶음마다 릴리스 · 결정은 권장안대로 · v3.18.11)

- 진행: 다른 계정 세션(1~105회차)에 이어 106회차부터. 격리 worktree 에이전트를 넷씩 겹쳐 돌리고(영역 3 + 반증 1) 메인이 회차마다 diff 를 읽은 뒤 cherry-pick 했다 —
  106 반증(105) · 107 읽기 오류 스윕 잔여 · 108 공용 유틸 1차 · 109 설치 · 패키징 · uagmon 1차 · 110 보안 심화 · 111 도구 · 용량 · 인벤토리 1차 · 112 설정 화면 스윕 · 113 반증(108 · 109) ·
  114 복원 대상 전수 · 115 반증(107) · 116 LLM · 검색 · NSX 1차 · 117 서비스 허브 3차 · 118 vCenter 등록부. 첫 릴리스는 10회가 아니라 13회에서 잘랐다(118 을 넣으려고).
- **13회 모두 결함이 나왔다**(조기 종료 조건 미충족). 확정 125(높음 7 · 중간 55 · 낮음 63) + 메인 직접 수정 5. 높음 7: `util/envRedact`(CRLF `.env` 가 한 줄도 가려지지 않음 — 108) ·
  `rma/settings` · `hostaccess/settings`(읽기 오류에 원본 이동 — 107) · 복원이 Bareos 보관 개수를 OTP 없이 줄임(114) · `hostaccess/service` 자동 되돌림 타이머 미재무장(115) ·
  `nsx/registry`(116) · **`vcenter/registry`(vcenters.json — 118)**. 뒤의 둘은 97회차 분류표가 '다른 점검 범위' 로 미룬 뒤 아무도 확인하지 않은 줄이었다.
- **메인 직접 수정**: ① `scripts/release.sh` 가 jq 실패를 삼키고 '준비 완료'(109 보고 전용 C-1 — 전부 .tmp 로 만든 뒤 교체) ② RMA 접속 허용 설정을 못 읽는 동안 중앙 출처 판정이 '전부 허용'(107 D2 →
  `rmaSourceDenied` 503 · `mainFix107`) ③ 읽기 오류인데 '손상 사본은 설정 폴더에 남았습니다' 라고 말하던 화면 3곳 · vmListPrefs 거절 문구(113 → `unreadableNote` · `mainFix113`)
  ④ `runtime.json` 을 못 읽는 동안 env 기본값 mock 으로 돌아 **운영 포탈이 데모 모드**(115 D1 → env 가 mock 이면 live 로 판정 · `mainFix115`) ⑤ 서버 운영 의존성 패치(undici 6.29.1 · body-parser 1.20.9 · qs 6.17.1 —
  `npm audit --omit=dev` high 2 · moderate 1. undici 의 TLS 건은 `Agent` 의 함수형 `tls` 옵션에만 해당 — 이 저장소 17곳은 전부 `connect:` · body-parser 건은 설치본 6변형으로 재현 안 됨).
- **작업 방식 교훈**: ① 에이전트 격리 worktree 는 작업 브랜치가 아니라 **옛 main 에서** 만들어진다 — 지침 첫 줄에 `git merge --ff-only <작업 브랜치>` 를 넣을 것(112 · 113 이 스스로 맞췄고 115 부터 지침에 넣었다).
  ② 반증이 이번에도 직전 수정의 회귀를 찾았다 — 113(108 A6 `sshKeyKdf` 를 글자 수로 잘라 채움 글자로 우회 · 109 A-2 `vp_stage_tree` 가 찌꺼기를 못 지우면 그 안으로 복사) · 115(107 의 '읽히면 캐시를 버린다' 가 `load()` 직행 경로에서만 참).
  ③ **분류표의 'scope'(다른 점검 범위) · 'out'(대조 안 함)은 약속일 뿐이다** — vcenters.json · nsx.json 이 그렇게 남아 있었다. 미룬 줄에는 '어느 회차가 확인했다' 를 적고, 다음 스윕의 첫 후보로 삼을 것.
  ④ 통째 실행이 구간 테스트가 못 잡는 것을 잡았다 — 113 이 install.sh 를 chroot 에서 끝까지 돌려 `vp_link` 의 `$4`(set -u 로 설치가 1 로 끝남)를 찾았다(109 의 구간 실행 9건은 이 함수를 부르지 않았다).
  ⑤ 스윕 표끼리 겹쳐 돌면 등재가 빠진다(116 의 `registryWriteRefusal` → `settingsUnreadSweep112` 실패 · 118 도) — 표가 의도대로 잡았고 메인이 등재했다.
  ⑥ 메인이 틀린 것(정정 기록): `audits.md` 에 98 · 101 · 104회차 기록이 없다고 보고 중복 단락을 넣었다가 지움(검색 범위를 잘못 잡음) · 진행 메시지 시각을 `date` 없이 어림으로 적음 ·
  'vCenter 등록부 loadRegistry 를 67곳이 부른다'(다른 등록부까지 센 수 — 직접 쓰는 곳은 16파일이고 수집 경로는 `config.js loadVcenterConfig` 라는 두 번째 로더) · '봉인 해제 실패도 원본을 옮긴다'(118 이 반증 — 키가 없으면 '' 로 열린다).
- **화면 실검증**(Chromium 1440 · 400 — Sonnet · 메인이 스크린샷 6장 재판독): 정상 25화면 콘솔 오류 · 실패 요청 · 가로 넘침 0 · 읽기 오류 배너 0. 읽기 오류 상태(파일 23개를 폴더로) 17화면에서 배너 · 저장 잠금 · 회복 3화면 확인.
  에이전트가 패널까지 들어가지 못한 곳은 2차에서 다시 본다(로그인 실패 감시 · 게스트 파티션 · Bareos 번들 · VM 내보내기 저장값 · EM 매핑 · 삭제 거절 · vCenter 관리).
- **남긴 것(다음 점검 후보)**: 분류표 `settingsUnreadSweep112` out 21개(97 · 103 · 116회차 등록부 · 설정 — 화면 미대조 · 표본 2 중 1 이 결함이었다) · left 6 · `postJson` 409 호출부 전수 · upgrade 화면 ·
  `restoreSweep114` 의 '그대로' 194개 중 이름으로만 분류한 약 170개 · OPEN 5(본인 OTP 저장인데 복원이 옛 승인값으로 — bm-storage · bm-onboard-edge 키 묶음 · bareos-rehearsal · veeam-backup-run · focusmon-audit-settings) ·
  `loadVcenterConfig` 77호출 중 '기동 때부터 못 읽음' 을 보는 곳은 store · fleetPush 둘뿐(`linkcheck/settingsLinks` · `settingsStatus` 는 0건 · 정상으로 읽는다 — 추정) · runtime.json **손상**(보존본으로 옮긴 뒤 env 기본값 — 읽기 오류와 같은 위험 · 결정 필요) ·
  bareos 재해 복구 상태를 못 읽는 동안 중복 복원 가드(115 D3 — 추정) · `metrics/sampler` 적재 실패를 삼키고 lastRun 을 세움(111) · NSX 폴러 매니저당 전체 시한 없음 · Ollama 설치 시한(116) · 공용 유틸 약 40개는 훑기만(108 —
  `registryCore` · `jsonFileLoad` · `userDocWriter` · `scanJournal` 동시 쓰기 · 실패 주입 안 함) · pyportal slowloris(117 D1 — 재현 · 출발지별 동시 연결 상한 필요) · pyportal `note_success` 의 전역 실패 카운터 초기화 · `static/app.js` 미독 ·
  설치: `--prefix /home/…` ↔ 유닛 `ProtectHome=true`(109 E-1 — systemd 없어 미재현) · `install-service.ps1` 의 `2>$null`(Windows 미확인) · 릴리스 경로(`update-versions.mjs` latest 하향 방지 · release.yml prune 순서 — 고치지 않고 보고만) ·
  문서 생성기 8개 미독 · `scripts/config-doc.mjs` 가 설정 파일 약 15개를 빠뜨림(114). 실환경(실제 vCenter · Director · 엣지 · systemd · SELinux · EACCES) 미확인.

- **105회차 반증(106회차 · `rebut106`)**: 확정 5(중간 3 · 낮음 2) · 추정 3 · 결정 3(현행 유지). 105a · 105b 의 새 테스트 15개는 수정 전 소스에서 15/15 실패(확인) · 105b(M1 우회 6경로 · M2 · G1 · T1)와 105a A1~A4 · A6~A8 은 이상 없음.
  고친 것 **R5**(중간 · 재현 — v2.597 회귀) `storage/intervals intervalsForAgent('')`: 빈 이름 키('' = 중앙 자신)를 공용 조회(agentValueOf — 빈 이름은 null)로 찾아, 화면 '중앙(직접 수집)' 칸의 주기가 저장만 되고 중앙에 한 번도 적용되지 않았다 → '' 키는 글자 그대로(올린 뒤 저장돼 있던 값이 처음 적용된다) ·
  **R1**(낮음 · 105 남긴 것) 기동 때 읽기 오류면 빈 지정을 적용하고 다시 읽혀도 재적용이 없었다 → 적용 보류(held) + 재읽기 간격마다 다시 판정 ·
  **R3 · R4**(중간 · 105 A5 · A8 덜 고침) '설정을 못 읽은 동안의 기본값' 으로 채운 폼이 다시 읽힌 뒤의 저장으로 저장된 설정을 **보존본 없이** 덮었다(409 는 읽기 오류가 이어지는 동안만 · 사유 문구가 '읽히면 다시 열린다' 라 다시 누르게 한다): 통신 점검은 조회에 표지가 없었고(GET `settingsLoadError` 추가 · 배너 · 읽기 오류면 저장 잠금 · 못 읽은 폼 다시 채움), 포탈 백업은 `loadError` 를 화면이 안 보고 처음 폼을 끝까지 들고 있었다(`adoptBackupSettings` · 배너 · 잠금) ·
  **R2**(낮음 · 105 A5 회귀) `bmusage/tuning/overrides`: 읽기 오류 → 그 자리를 치움 → 30초 안 저장 직후 미뤄 둔 옛 읽기 오류가 방금 쓴 파일에 다시 섰다 → 없음 갈래에서 reader 비움.
  변이 10/10(격리 사본). **남긴 것**: 같은 꼴(R3/R4)이 `StorageIntervals.jsx`(전체 교체 저장 — 엣지별 주기 전부 소실 가능 · GET 표지 없음) · `SanSwitchPerf.jsx`(GET loadError 를 화면이 안 봄 — 보관일 90일로 줄어 이력 정리)에 남음(범위 밖) ·
  `linkcheck/poller` 는 env 강제 켜짐 + 설정 못 읽은 주기에 기본 보존일로 정리(추정) · 105 A3 꼴(키 불일치 뒤 암호문 소거)의 다른 비밀 파일 미확인 · 결정 2건(복원 bareos.json 의 D1 · IP ↔ DNS 같은 Director)은 현행 유지 · Chromium 미실시(포탈 백업 · 통신 점검 읽기 오류 배너).
- **공통 스윕 잔여 — 읽기 오류 ≠ 손상(107회차 · `readErrorSweep107`)**: 확정 30(높음 2 · 중간 16 · 낮음 12) · 추정 3 · 결정 2 — 97 분류표 'left' 31개 중 `ipam/vcRangeMigrate`(다른 담당)를 뺀 30개를 공용 읽기(`makeJsonFileReader`)로 옮겼다(전부 EISDIR 재현 — 원본이 `.corrupt.*` 로 옮겨지고 빈 값 · 기본값이 캐시돼 다음 저장이 덮음). 이제 원본 유지 · 캐시 안 함(30초 재읽기) · 쓰기 거절 · 손상은 예전과 같음.
  높음 F1 `rma/settings`(접속 허용 IP 가 빈 목록 = 전부 허용으로 캐시 · 다음 저장이 한 법인만 든 파일) · F2 `hostaccess/settings`(방화벽 적용 · 확정 대기 상태 소실 — 초안 · 적용 · 확정 503, 되돌림은 막지 않음) ·
  중간 `ipam/rangePolicies` · `ipam/settings`(읽히면 리비전 올림) · `usermenu/store` · `attach/store`(올리기는 본체 쓰기 전에 거절) · `svcmon/batches`(롤백 거절) · `runtime-settings`(데이터 소스가 env 기본값으로 굳음) · `llm/config`(마지막 값) · `focusmon/store`(계속 수집 정의 — 읽히면 합침) · `focusmon/audit/service` · `bareos/drRunner`(읽히면 이어 감) · `central/agentConfig`(기동 1회 → 30초 재읽기 · 합침) · `storage/usageMail`(처리 기록 — 같은 회차 재발송) · `issues/inbox` · `wiki/userState` · `ipam/changeLog` · `storage/inspect/store` ·
  낮음 설정 12(guestpart · diskbad · osScanner · loginMonitor · dailyReport · finops · powerOff · toolcats · bundleSource · ping · ui-settings · sshaccess/installed).
  쓰기 거절은 **503 `settingsUnreadable`**(code) + 한국어 사유 — 웹 putJson/postJson 이 409 를 던지지 않아서다(105 A8) · 화면 수정 0건(기존 catch 가 사유를 보임) · 라우트 사전 검사 21곳 + 거절 상태 전달 4곳. 97 · 103 의 409 와 모양이 둘이다(통일은 결정 필요).
  변이 37/38(생존 1 = attach 목록 쓰기 가드 — 등가 · 다층 방어) · EISDIR 로 가리지 못하는 '덮지 않음' 은 EIO 주입(F16)으로 고정. 93회차가 남겼다던 `idrac/powerSettings` · `idrac/scanPoller` 는 96회차 ⓑ 에서 이미 고쳐져 있었다(문서의 '남긴 것' 정정).
  **남긴 것**: 'left' 1(`ipam/vcRangeMigrate`) · RMA 접속 허용 IP 의 읽기 오류 동안 중앙 게이트(`pduSanRoutes rmaSourceDenied`)는 여전히 전부 허용(503 권장 — 엣지 수신 계약이라 손대지 않음) · 조회 응답의 읽기 오류 표지(13개 모듈) · 서비스 점검 등재 · 통합 백업의 `agentConfigUnread()` 연결 · `hostaccess resumeHostAccessPending` 재무장(추정) · `focusmon/audit` 는 못 읽은 동안 상태가 바뀌면 재시작까지 파일을 쓰지 않음 · docs/API.md 재생성.
  *(뒤 회차의 정정 · 해결 표지: 'left' 1(`ipam/vcRangeMigrate`)은 105회차 A2 가 이미 갈랐다(115 R9 — 분류표 사유 정정) · RMA 중앙 게이트 → ✅ 메인이 503 으로(`mainFix107`) · 조회 표지 → ✅ 112회차 ·
  `resumeHostAccessPending` 재무장 → ✅ 115 R1(높음으로 확정) · 이 회차 보고서의 '읽기 오류 중 남은 첨부는 관리자 점검에 보인다' 는 사실이 아니었다(115 R6 — `attachUsage` 는 missing · orphan 만 센다 → 고침).)*
- **전체 점검 108회차 — 서버 공용 유틸(`server/src/util/`) 1차**(`utilAudit108` 13건 · 변이 18/18): 확정 7(높음 1 · 중간 3 · 낮음 3).
  A1 `ssrfBlockReason` 은 '://' 없는 글자를 host:port 로 읽는데 fetch 는 `http:/IP` · `https:\\IP` 도 authority 로 읽는다 → fetch 가 갈 호스트도 본다(더 막기만) ·
  A2 끝 점 붙은 `localhost.` · A3 `envRedact` 는 CRLF · CR 줄 끝에서 한 줄도 가리지 않았다(백업 번들 · 엣지 설정 사본에 서명 키 평문 · 복원 표식 · 호스트 고정도 빗나감) → 줄 끝을 떼어 판정하고 그대로 잇는다 ·
  A4 `bigJsonGate` 가 7b 서버 등록 업로드를 분류하지 못해 1MB 넘으면 413(app.use 로 달린 full 은 '/' 로 끝난다) · A5 메일 주소 정규식 O(n²) → 길이 320 먼저 ·
  A6 `sshKeyKdf` 사전 검사는 **ssh2 와 같은 구간을 같은 함수로** 푼다(base64url 글자를 지우면 다른 바이트 — rounds 256 이 0 으로 보였다) · 읽지 못한 bcrypt 옵션은 통과시키지 않는다 ·
  A7 `splitHostPort` 사용자 정보. 규칙: 사전 검사 파서는 본 파서와 **같은 입력 · 같은 해석**이어야 한다(다르게 읽는 순간 우회로) · 줄 단위 처리는 '\r' 을 줄 끝으로 본다.
  남긴 것: IPv6 변환 표기(SIIT · 6to4) 언랩 · 유틸 안 '읽기 오류 = 손상' 4곳(scanJournal · exportPrefs · authGuard · activityLog — 107회차 영역) · 데이터 안전 묶음은 코드만 훑음(2차 후보) · bulkAdvice · runtimeCheck 뒷부분 미독.
- **109회차 — 설치 · 패키징 · 릴리스 스크립트 · CI · uagmon 1차 점검: 확정 7(중간 3 · 낮음 4) + 보고 전용 1 · 추정 12.** ① uninstall.sh 가 설치 폴더 **옆**의 `<prefix>.bak.*` 를 확인 없이 지웠다(포탈 백업은 설치 폴더 안
  `app.bak.<시각>` 뿐 — 걸리는 것은 관리자가 손으로 뜬 사본) → 알리기만. ② install.sh 가 런타임을 먼저 지우고 복사 · 앱은 백업으로 옮긴 뒤 복사해, 복사가 중간에 실패하면(디스크 부족) 반쪽 설치로 끝났다(되돌림 없음 — 구간 실행으로 재현)
  → 옆(`node.new` · `app.new.install`)에 다 복사한 뒤 교체. ③ OFFLINE-INSTALL.md 가 설정 파일을 앱 폴더에 쓰라고 안내(설치본은 CONFIG_DIR=/etc/vmware-portal 만 읽는다). ④ uagmon guard 가 IPv6 를 입력 문자열로 비교해
  `0:0:0:0:0:0:0:1` · `…ffff:a9fe:a9fe` 가 옵트인(ALLOW_PUBLIC)에서 루프백 · 메타데이터 차단을 비켜 갔다 → 정규형(WHATWG URL) 뒤 판정. ⑤ host 를 바꾸고 비밀번호를 비운 수정이 200 — 저장 비밀번호가 조용히 비워지고 폴러가 빈 비밀번호로
  로그인(M3 ① 의 뒷면) → 400. ⑥ 폴링 주기 NaN · 24.8일 초과 = setInterval 1ms. ⑦ `el()` 의 인라인 style 속성이 자기 CSP(`style-src 'self'`)에 막혀 숨긴 배너가 보였다(Chromium 재현) → CSSOM.
  **보고만**(게시 경로): `scripts/release.sh` 의 `jq … > f.tmp && mv` 가 jq 실패를 삼키고 '✅' 로 끝난다(재현 — `&&` 목록의 앞 명령은 set -e 대상이 아니다) · `update-versions.mjs` 의 무조건 `latest = version`(옛 실행 재실행 시 하향 — 추정).
  **남긴 것**: 생성기 8개(`scripts/*-doc.mjs` 등)는 읽지 않았다 · release-verify-lib.sh 는 개요만 · `--prefix /home/…` ↔ `ProtectHome=true`(systemd 없어 미재현) · install-service.ps1 의 `2>$null` + EAP Stop(Windows 미확인) · uagmon IP 리터럴 연결 시 재검증 · 인증 실패 시 폴링 정지.
  M3 핸드오프는 ① ③ 적용 · ② 는 호스트네임만. 회귀 `packagingAudit109`(9) · `uagmon/test/audit109`(9) · 변이 12/12. 작업 방식 교훈: **`set -e` 는 `a && b` 의 a 실패를 보지 않는다** — '임시 파일로 쓰고 mv' 는 두 줄로 쓴다.
- **보안 심화 — 88회차가 남긴 모듈(110회차 · `securityDeep110`)**: 확정 6(중간 2 · 낮음 4) · 추정 5 · 결정 3(구현 1) — 88회차 남긴 것 ①(peer-trust 복원)은 91회차가 이미 구현해 두었고, 그 구현을 실제 로더로 다시 돌려 찾았다.
  **F1(중간)** `backup/stagedRestore.js` — secrets-policy.json 복원이 본 파일이 없거나 정책으로 읽히지 않을 때 '없음' 으로 보고 평문 백업을 써, 신뢰 사본으로 돌던 암호화가 OTP 없이 평문이 됐다(재현 · 100회차 세션 보안의 형제) → 짝 파일과 견줌 ·
  **F2(중간)** 같은 파일 `reconcilePeerTrustText` — 지금 승인된 지문을 버려 백업 신뢰 지문이 전부 회수된 장비가 신뢰 지문 없는 항목이 되고 observe 에서 처음 보는 지문이 통과했다(재현: changed → observed-new) →
  신뢰 = (백업 − 지금 거부 − 교체로 뺀 것) ∪ 지금 신뢰 · 거부 = (백업 거부 − 지금 신뢰) ∪ 지금 거부 · **F3(낮음)** 두 종류 정책을 함께 지킬 때 ssh origin 을 백업 값으로 되덮음 ·
  **F4(낮음)** users.json · 엣지 토큰 · Bareos 그룹의 지금 파일 읽기 오류를 '없음' 으로 봄(91 R2 형제) → `readCurrentOrThrow` · **F5(낮음)** `security/tlsTrust.js` 사설 CA 번들 읽기 오류를 stat 열쇠로 기억해 권한을 고쳐도 재시작 전까지 안 씀 ·
  **F6(낮음)** `auth/addressMask.js` 등록 이름과 대소문자가 다른 오류 문구(fetch 는 URL 이 소문자로 — TLS 거부 문구)가 비관리자 응답에 남음 → 소문자 변형 · snap.error/errors 도 변형 치환기.
  결정 구현: 교체 승인으로 뺀 지문은 복원으로 되살리지 않음(이력 8건 한계). 변이 19/19. **남긴 것**: ① (결정 필요) rma-schedules.json 복원이 OTP 로 넣고 지운 서명 필요 스케줄을 되살린다 · credentials.json 복원이 지운 계정 · 좁힌 범위를 되살린다
  ② 복원 대상 전수 미완(host-access · san-flows · auth-stops · mail-state 류) ③ 봉인 모양 입력의 로드 시 scrypt(logN 17 까지 — 376ms · 128MB) ④ 공개 API 자기점검 · OpenAPI 가 범위 키에 전체 범위 전용 경로를 allowed 로 실음.
- **도구 · 용량 · 인벤토리 · 상태(111회차 · `toolsInvAudit111` · 변이 7/7)**: 확정 5(중간 2 · 낮음 3) · 추정 8 · 결정 3(구현 0). 권한 · 범위 · 캐시 열쇠 · 내보내기 · CLI 도구에서는 확정 0건.
  **A1**(중간 · 재현) 고아 VMDK 가 폴더의 구성 파일을 `.vmx` 만 봐 템플릿(`.vmtx`) 폴더의 디스크를 '소유 VM 없음' 으로 냈다 → `isVmConfigFile` 로 '미등록 VM 폴더'.
  **A2**(낮음 · 실측 8만 자 4.5초) `normDsPath` 의 구분자 주변 공백 정규식 O(n²) → 조각별 trim(예전과 같은 결과 — 무작위 2,000건 대조).
  **B**(중간 · 실제 라우트) vm-finder 가 평균을 못 읽은 VM(조회 실패 · 설정 없는 vCenter · 표본 0)을 `idle:false`('사용')로 냈다 → `vmFinderIdle` null + `idleUnknown`.
  **C**(낮음) 서비스 점검 '지표 샘플러' 고정 행에 '한 번도 안 돌았다' 규칙이 빠져 있었다(`FIXED_SPEC_KEY` 가 pollerCheck 행을 대신한다) → `metricsSamplerRow`.
  **D**(낮음) `/tools/orphan-vmdk` 의 `Number(recentHours) || 0` 이 못 읽은 값을 '보류 끔' 으로 → `orphanRecentHours`(기본 24h · 0 은 명시적 0 만).
  남긴 것: ① 'ipscan' · 'gpu-guest' 고정 행도 멈춤을 판정하지 않는다(폴러별 '기록 없는 정상 상태' 확인 뒤) ② 'edges' 행은 가장 최근 push 하나만 본다(결정) ③ 샘플러 적재 실패는 lastRun 을 세워 점검에 안 보인다(`metrics/sampler.js` — 범위 밖) ④ stale iDRAC 행이 신선한 ESXi 온도를 가린다(결정).
  작업 방식 교훈: 시간 비율 테스트의 작은 쪽이 캐시 경계 아래면 선형 구현도 18~20배가 나온다 — 크기를 실측해 정할 것(4만 → 32만 자는 실패 · 20만 → 160만 자는 7.3~8.5배).
- **설정 화면 스윕 — 못 읽은 기본값 폼(112회차 · `settingsUnreadSweep112`)**: 확정 24(중간 9 · 낮음 15) · 추정 4 · 결정 2 — 106회차 R3 · R4 와 같은 꼴을 설정 화면 전체에서 찾았다: 설정 파일 **읽기 오류** 동안 조회(GET)가 기본값 · 빈 목록을 표지 없이 주고(107회차는 쓰기 거절만), 화면이 그 값으로 채운 폼의 저장이 다시 읽힌 뒤 저장된 설정을 **보존본 없이** 덮었다(스토리지 수집 주기는 서버가 그 전체 교체 저장을 200 으로 받는 것까지 재현).
  고친 것: 조회 표지 `routes/settingsUnreadMark.js unreadMark(…WriteRefusal())`(오류 코드 요약만 — 파일 이름 · 경로 없음) + 웹 공용 판정 `views/settingsUnread.js`(배너 · 읽기 오류면 저장 잠금 · 못 읽은 값으로 채운 폼은 상태가 바뀐 조회에서 다시 채움 · 손상은 저장이 해제 길).
  중간 — 스토리지 수집 주기(엣지별 주기 전부) · SAN 포트 사용량(보관일 → 이력 정리) · RMA 접속 허용 IP(빈 저장 = 제한 없음 — 못 읽은 동안 연 창은 다시 읽힌 뒤에도 잠금) · 호스트 접근 제어 초안(적용하면 기본값이 방화벽에) · IPMS 설정(편집 칸을 열지 않음) · 게스트 파티션(읽기 오류에 ‘.corrupt 로 보존’ 이라던 문구도) · 디스크 점검(체크 하나에 담당자 목록이 함께 덮임) · 사용량 메일 · **알림 설정**(웹훅 주소 — 103회차 모듈) ·
  낮음 — 대역 정책 목록 · 특수 기능 분류(+ 이름 · 단계 편집기 둘) · 로그인 실패 감시 · 일일 리포트 · OS 스캔 · FinOps · LLM · 전원 꺼짐 · 번들 받는 곳.
  쓰기 거절 응답(105회차 남긴 것): `delJson` 이 409 · 400 을 던지지 않아 삭제 12곳이 거절을 삼키거나 성공으로 읽었다(SAN 스위치 ‘삭제되었습니다’ · 수집 서버 일괄 삭제 수 · 중계 서버 사용 중 사유 등) → `requireChanged` · `audit2727e` 허용 목록에서 뺌(남은 10곳은 서버와 대조한 사유를 주석에). 디스크 점검 저장의 409(엣지 노드)도 같다.
  분류표: `…WriteRefusal` 을 내보내는 모듈 43개(form 16 · own 1 · left 6 · out 20) — 새 모듈이 표에 없으면 실패. 변이 25/25.
  **남긴 것**: left 6(usermenu · runtime-settings · ui-settings · attach · wiki/userState · sshaccess/installed) · out 20(97 · 103회차 등록부 · 설정 — 화면 미대조 · 표본 둘 중 하나가 결함이었다) · `postJson` 409 호출부 전수(upgrade 화면 미독) · RMA 설정 창은 잠그기만 · Chromium 미실시(화면 20여 곳) · docs/API.md · ARCHITECTURE.md 재생성.
- **전체 점검 113회차 — 108(공용 유틸) · 109(설치 · 패키징 · uagmon · release.sh) 반증**(`rebut113` 10건 · 변이 14/14): 확정 5(중간 1 · 낮음 4) · 그중 **직전 수정이 만든 회귀 2**.
  ① `sshKeyKdf`(108 A6 회귀): 머리를 '앞 64KB **글자**' 로 잘라 풀어, 디코더가 건너뛰는 글자(공백 7만 자)를 본문 앞에 채운 키가 '검사 대상 아님' 으로 통과했다(실제 ssh2 — rounds 256 이 3.4초 · 108 전 판본은 거절) → base64 글자 수로 자른다.
  ② `install.sh vp_link` 가 설명을 `$4` 로 읽는데 호출은 인자 셋 — `set -u` 라 첫 링크 직후 **설치가 1 로 끝났다**(verify · users 링크 · firewalld 포트 · 완료 안내 누락). root 로 **통째 실행**(unshare + overlay chroot + 가짜 systemctl)해서 찾았다 — 구간 실행 테스트는 이 함수를 부르지 않았다.
  ③ `vp_stage_tree`(109 A-2 회귀): 찌꺼기를 못 지우면 cp -a 가 그 안으로 들어가 bin/node 없는 런타임이 놓이고 0 으로 끝났다(`||` · `if !` 안의 함수는 set -e 가 꺼진다). ④ `exportPrefs` 읽기 오류에 원본을 `.corrupt.*` 로 옮김(108 남긴 것) → 원본 유지 · 503 · 재읽기.
  ⑤ 첫 설치의 설정 이전 후보가 `/server/config/…`(빈 `$BAK`). **결함 없음 확인**: envRedact LF 차등 퍼징 4만 건 0 · ssrfBlock 660 입력 새로 통과 0 · bigJsonGate 실제 express · release.sh 11 시나리오 · 108 · 109 새 테스트는 수정 전 판본 17종에서 전부 실패.
  규칙: **사전 검사를 '앞부분만' 으로 줄일 때는 본 파서가 건너뛰는 것을 같은 방식으로 세어 자른다** · **셸 함수는 `||` · `if !` 안에서 불리면 안쪽 실패를 스스로 확인한다** · **설치 스크립트는 구간 실행만으로 끝내지 않는다 — 한 번은 통째로**(위치 인자 수 스윕을 남겼다).
  남긴 것: scanJournal · authGuard · activityLog 의 읽기 오류(결정 — 정책) · envRedact 줄 이음/여러 줄 값(systemd 미확인) · 서명 확인 경로의 통째 실행 · 진짜 systemd/SELinux/firewalld · `VmExport.jsx` 의 '손상 사본' 고정 문구 · ssh2 `generateKeyPairSync` 약 1/256 불량 키(포탈 사용처 미확인).
- **백업 복원 대상 전수 스윕 + 공개 API(114회차 · `restoreSweep114`)**: 확정 7(높음 1 · 중간 4 · 낮음 2) · 추정 6 · 결정 6(구현 2) — 백업에 드는 `*.json` 301개 이름을 합침 · 제외 · 지금 것 유지 · 그대로 · 남긴 것으로 분류하고 표를 시험으로 고정했다(새 파일이 표에 없으면 실패).
  **F1(높음)** `backup/stagedRestore.js` bareos-groups — 보관 개수를 줄이는 저장은 본인 OTP 인데 복원이 백업 값(30 → 3)으로 되돌려 정리가 오래된 백업을 지웠다(재현) → 저장 라우트와 같은 `keepOtpReasons` 로 지워질 범위를 넓히지 않는다 ·
  **F2(중간)** scan-journal 을 되살려 끝난 스캔을 다시 돌림 → 복원 제외 · **F3(중간)** `*-auth-stops`(21개)의 지금 정지가 풀려 같은 틀린 계정으로 재로그인 → 지금 정지를 남기는 합침 ·
  **F4(중간)** 보낸 회차 · 실행 원장 · 커서 41개를 옛 판본으로 덮어 같은 날 복원 검증 · 메일이 다시 돎 → 지금 파일이 있으면 그대로(`RESTORE_KEEP_CURRENT` · 결과 kept) · 마지막 실행 시각으로 다음 실행을 정하는 스토어 5개는 실행 필드만 지금 것 ·
  **F5(중간)** vm-clone — 오늘 백업 재실행 · 클론 원장이 백업 시점으로(고아 사본) · 실행 표지 부활 → 실행 원장은 지금 것 · **F6(낮음)** host-access 확정 대기 부활(기동 `--reload`) · 적용 기록이 실제와 어긋남 → 초안만 되돌림 ·
  **F7(낮음)** `routes/publicApi.js` 자기점검이 범위 키에 전체 범위 전용 경로를 allowed:true 로(실제 403) → `endpointAllowed` + deniedBy.
  결정 구현: rma-schedules 의 셸 점검은 지금 같은 내용으로 켜져 있을 때만 켠 채(110 결정 ① — `rma/signing.js` 는 leaf 라 import 가능 · 110 기록 정정) · credentials 는 지운 계정을 되살리지 않고 범위는 좁은 쪽(110 결정 ②). 변이 36/36.
  **남긴 것**: ① (결정 필요 · 표의 OPEN) bm-storage · bm-onboard-edge 의 키 묶음 · bareos-rehearsal 켜기 · veeam-backup-run · focusmon-audit-settings — 본인 OTP 저장인데 복원이 옛 승인값으로 되돌린다
  ② '그대로' 194개 중 약 170개는 이름 · 문서 설명으로만 분류 ③ 통합 계정 '빈 범위로 되살리기' 대안 ④ `scripts/config-doc.mjs` 가 설정 파일 약 15개를 빠뜨린다 ⑤ service.js:547 미리 알림 문구.
- **107회차 수정 반증(115회차 · `rebut115`)**: 확정 10(높음 1 · 중간 3 · 낮음 6) · 추정 5 · 결정 3 — 107 은 쓰기를 닫았고(503) 되돌릴 회귀는 없었다. 남은 것은 '읽는 쪽 · 다시 읽힌 뒤' 였다(전부 EIO 주입으로 재현 · 107 추정 E1 · E2 · E3 셋 다 확정).
  높음 R1 `hostaccess/service resumeHostAccessPending`(기동 때 읽기 오류면 확정 대기가 없어 보여 끝났고 다시 읽혀도 자동 되돌림 타이머가 걸리지 않았다 — 읽힐 때까지 다시 본다) ·
  중간 R2 `ipam/scanStore managedChecker`(대역 정책을 못 읽는 동안 정책 관리 IP 의 스캔 결과 · 1년 이력을 정리 — 못 읽으면 모두 관리로 · 25회차 F-4 ③ 의 형제) · R3 `ipam/rangePolicies` · `ipam/settings`('읽히면 리비전을 올려 캐시를 버린다' 는 load() 직행 길에서만 — 리비전 조회 · 매칭 인덱스 · 무시 매처 · 분류기는 캐시를 먼저 돌려줘 다시 읽힌 뒤에도 빈 정책 · 빈 설정으로 판정) · R4 `focusmon/store`(못 읽은 동안 건 잠깐 보기가 저장된 계속 수집의 서버를 빼앗고 그 정의를 파일에 씀 — 계속 수집이 넘겨받게) ·
  낮음 `security/loginMonitor`(기본 주기 타이머가 다시 읽힌 뒤에도 그대로) · `attach/store`(못 읽은 동안 지워진 문서 · 이슈의 첨부 잔류) · `central/agentConfig`(retain push 가 합칠 때 파일의 직전 사본을 지움) · `ping/settings`(읽기 오류 → 파일 치움 → 새 저장: 간격 안에서 옛 읽기 오류가 다시 섬 — 106 R2 꼴) · 문구 2곳(배치 원장 '읽히면 다시 기록' · 디스크 점검 '30초마다 다시 읽음') · 분류표 `ipam/vcRangeMigrate` 사유(105회차 A2 에서 이미 갈랐다).
  결정 → 구현: 첨부 전체 상한 설정을 못 읽는 동안 올리기 503(기본 2GB 로 판정하지 않는다). 변이 22/22 · 107 테스트는 107 직전 판본에서 18/18 실패(진짜) · `mainFix107` ② 는 경계 시험.
  **남긴 것**: ★ `runtime.json` 읽기 오류 동안 데이터 소스가 env 기본값(`portal.env.example` = mock)으로 떨어져 운영 포탈이 데모 모드로 돈다(재현 — 합성 스냅샷 · ipam.db 동기화 · 데모 계정 admin 문맥 · VM 백업 흉내 · `store.js` 쪽 결정 필요) · bareos 재해 복구 상태를 못 읽는 동안의 단건 · 묶음 복원 · 정기 검증 가드(`bareosBackup.js` · `rehearsal.js` — 추정) · `focusmon/audit` 은 못 읽은 동안 상태가 바뀌면 재시작까지 파일을 쓰지 않음 · `llm/ollamaDeploy` 가 설치 뒤 저장 503 을 설치 실패로 답함 · 통합 백업의 `agentConfigUnread()` 연결 · docs/API.md · ARCHITECTURE.md 재생성.
- **LLM · 검색 · 보고서 · NSX 1차(116회차 · `llmSearchNsxAudit116`)**: 확정 8(높음 1 · 중간 3 · 낮음 4) · 추정 9 · 결정 3 — F1(높음) `nsx/registry.js` 가 읽기 오류(EMFILE · EIO)에 온전한 nsx.json 을 `.corrupt` 로 옮기고
  빈 목록으로 돌았다(캐시 없는 등록부 — 97회차 스윕이 남긴 것) → 공용 판정 `registryCore read` · 마지막으로 읽은 목록 · 쓰기 거절(라우트 상태 코드는 그대로 — 409 로 바꾸면 `delJson` 이 조용해진다) ·
  F2 `/metrics` 가 못 읽은 데이터스토어 용량 · 여유를 0 byte 로(→ 그 시계열을 내지 않는다) · F3 자연어 검색이 LLM 질의를 검증 없이 실행(filters 객체 → 전량 · 'hosts' → 가상머신 · '>' → eq · 조건 수 상한 없음)
  → `nlSearch.js normalizeLlmQuery` 하나(스키마에 맞지 않으면 규칙 기반 폴백 + 사유) · F4 가상 필드(region · ip · tag)가 연산자를 보지 않음('북미가 아닌' 이 북미만) ·
  F5 Ollama 온라인 설치 `curl | sh` 는 받기 실패에도 종료값 0(→ `OLLAMA_ONLINE_INSTALL_CMD`) · F6 Ollama 원격 설치 감사에 대상 없음 · 실패 무기록 · F7 라이브 멤버 조회가 비활성 매니저에 로그인(→ 409 · 결정: 인증 정지도 409) ·
  F8 게스트 탐침 maxVms 음수가 slice(0,-n) 으로 상한 500 초과(→ `deepSearch.js probeMaxVms`). 변이 25/25.
  확인만(결함 아님): LLM 출력은 사용자 범위로 자른 스냅샷 위에서만 돌고 도구 실행 경로가 없다 · 통합 장비 검색 범위 · 가림 · 보고서 7종.
  남긴 것: Ollama 설치 exec 60초 · 웹 180초 시한(작업화 필요 — 미재현) · NSX 폴러에 매니저당 전체 시한 없음(느린 매니저가 주기를 붙잡음 — 측정) · ChatOps 간접 주입(답변 글자 한정) ·
  `vcenter/registry.js` 같은 꼴(범위 밖) · NSX host `http://` 허용 · 생성 문서(API · ARCHITECTURE) 재생성.
- **서비스 허브 3차(117회차 · `pyportal/tests/test_audit_full117.py`)**: 확정 8(중간 5 · 낮음 3) · 추정 3 · 결정 2 — 8 고침. F1(중간 · 재현) 로그인 비밀번호에 짝 없는 서로게이트를 넣으면 있는 · 사용 중인 계정만 400(인코딩 오류 원문 · 실패 미집계), 없는 · 중지 계정은 401 — 요청 한 번으로 계정 열거 → KDF 입력을 `_pw_bytes`(surrogatepass) 하나로 ·
  F2(중간 · 재현) 어느 계정이든 로그인에 성공하면 그 출발지의 실패 카운터를 통째로 지워 viewer 계정 하나로 admin 비밀번호를 잠금 없이 대입(오답 21회 · 잠금 0회) → 성공은 그 계정의 실패만(출발지 안 계정별 집계) ·
  F3(중간 · 재현) viewer 가 서로게이트 이름의 바로가기를 만들면 저장은 400 인데 메모리에 남아 공개 목록 · 내보내기 · 이후 저장이 전부 400(재기동 전까지) → 요청 본문 · 서버 파일 JSON 을 경계에서 거절 · F4 깊게 중첩된 JSON 이 미인증 요청마다 500 + traceback → 400 ·
  F5(중간 · 재현) 마지막 admin 보호가 메모리를 먼저 바꾼 뒤 거절 — 하나뿐인 admin 의 자기 강등 · [중지] 가 400 을 받고도 효력(재기동 전까지 admin 0명 · 그 사이 저장이 끼면 파일에 굳음) → 사본에 적용해 검사한 뒤 원본에 ·
  F6(중간 · 재현) 손상된 `health-history.db` 로 허브 전체 기동 실패 → 손상은 보존본으로 옮기고 새 DB(열기 실패는 옮기지 않음) · F7 이력 적재 · 통계 실패가 전환 알림 · [지금 점검] 응답 · 설정 화면을 막음 → 계속 · `history: null` · F8 큰 수 한 칸의 OverflowError(센터 racks 500 · tokenVersion 1e999).
  변이 13종 전부 실패 확인. **결정(미구현)**: D1 헤더를 흘리는 연결 64개가 `timeout = 20` 을 지나서도 연결 상한을 전부 쥔다(재현 — 40초 동안 정상 요청 4회 모두 실패 · 출발지별 연결 상한 + 수신 전체 시한 권장) · D2 웹훅 전송 실패 시 전환 알림을 다시 보내지 않는다(v2.760 남긴 것의 답 — 최소 간격 뒤 1회 재시도 권장).
  **남긴 것**: 알림 직렬 전송이 점검 가드를 N × 6초 쥔다 · `restore` 중간 실패 시 캐시 미갱신 · users.json 손상 시 새 admin 부트스트랩 + 백업 정리 계속 · 전역 실패 카운터는 아무 성공으로 비워짐 · 프록시 뒤에서는 출발지별 잠금이 사실상 전역 · 쓰기 실패 때 메모리 ↔ 파일 불일치 일반형.
  깊이 보지 못한 곳: `static/app.js` 대부분(약 1,900줄) · `index.html` · `styles.css`(Chromium 미실행) · Python 3.9 실기 · systemd 실기.
- **vCenter 등록부 · 순서 파일 읽기 오류 ≠ 손상(118회차 · `vcRegistryAudit118`)**: 확정 3(높음 1 · 중간 1 · 낮음 1) · 추정 3 · 결정 구현 1 — 고친 것
  F1 `vcenter/registry.js` — 읽기 오류(EMFILE · EIO · EACCES)를 손상과 같은 catch 로 받아 온전한 vcenters.json 을 `.corrupt.*` 로 옮기고 빈 목록(일시 오류 한 번에 전 vCenter 소실 · 다음 등록이 한 건짜리 파일 — 평문 · 봉인 재현) →
  공용 판정(registryCore read): 원본 유지 · 마지막으로 읽은 목록 · 쓰기 4종 거절 · 30초 재읽기 · 라우트 503 + 조회 표지 · 화면 잠금. F2 `config.js loadVcenterConfig`(같은 파일의 두 번째 로더 — 수집 77호출) — 읽기 오류에 빈 목록 →
  store 가 수집 캐시(lastGood) · 위임 인벤토리를 지우고 스냅샷 0개(재현) → 마지막으로 읽은 원문(한 곳 — 두 로더가 맞춘다) + `readError` · 마지막 원문이 없으면 store 는 주기를 건너뛴다. F4 `vcenter/order.js` 같은 꼴(빈 순서 영구 캐시).
  결정(84회차 남긴 것 ①): fleetPush 는 vCenter 등록부를 못 읽고 마지막 목록도 없으면 보내지 않는다. 반증: `openSecretsDeep` 은 던지지 않는다(키 없음 = '' · 파일 유지 · 저장 거절은 secretVault 가 한다).
  **정정**: '67곳이 loadRegistry()' 는 다른 등록부까지 센 수 — vCenter 는 16파일이고 수집 경로는 `loadVcenterConfig`. 변이 26/26.
  **남긴 것**: ① linkcheck/settingsLinks · settingsStatus 는 기동 때부터 못 읽은 등록부를 '0건 · 정상' 으로 읽는다(추정) ② loadVcenterConfig 77호출 중 기동 때부터 못 읽음(빈 목록 + readError)을 보는 곳은 store · fleetPush 둘뿐
  ③ 주 후보를 못 읽으면 레거시 후보(앱 폴더의 옛 vcenters.json)로 넘어가는 예전 동작 ④ settingsUnreadSweep112 분류표에 nsx · vcenter 3줄 ⑤ 캐시(mtime)는 넣지 않았다(호출부가 목록을 고쳐 쓴다).

## 전체 점검 이어서 — 119~131회차(2026-11-18 · 같은 요청 '전체 소스 분석해서 버그, 보안 취약점패치, 잔여작업 등 수행 · 버그가 없을때까지 · 최대 30회' 의 두 번째 묶음 · 표준 검증 · 3영역 + 반증 1 병행 · 결정은 권장안대로 · v3.18.12)

- 진행: 119 읽기 오류 스윕 scope 잔여 · 120 반증(110 · 114) · 121 반증(118 · 116 F1 · 메인 115) · 122 반증(111 · 116) · 123 반증(112 · 115 · 메인 수정) · 124 반증(117 · 119) · 125 공용 데이터 안전 유틸 2차 ·
  126 공통 스윕(멈춘 수집의 옛 값 소비처) · 127 인증 정지 기록 못 읽음(지문당 한 대상 탐침 — 124 결정 구현) · 128 잔여 스윕(벽시계 간격 · 등록부 화면 대조 · postJson 409) · 129 웹 공통 골격 1차 · 130 반증(126 · 127) · 131 반증(121 · 123 · 124 · 125).
  13회 가운데 7회가 반증이다 — 첫 묶음(106~118)의 수정을 전부 한 번씩 깨뜨려 봤다.
- **13회 모두 결함이 나왔다**(조기 종료 조건 미충족). 확정 77(높음 1 · 중간 33 · 낮음 43) + 메인 직접 수정 3. 반증 7회의 확정은 38건(120:5 · 121:5 · 122:4 · 123:8 · 124:7 · 130:6 · 131:3)이다. 직전 수정이 **새로 만든** 회귀로 볼 만한 것은 셋이고(메인 분류 — 119 → 124 A1 못 읽음 정지를 '인증 실패 0회' 로 말함 · 123 P1 → 131 W1 권한 초기화 뒤 잠금 유지 ·
  127 → 130 R1 보기용 목록이 탐침을 받아 감) 나머지는 형제 누락 · 덜 닫은 것이다(예: 122 R1 — 116 이 넣은 상한 안에서 21초 블로킹).
  높음 1: 129 A2 — 원격 콘솔 세션 저장소(모듈 변수 · 대상 서버 비밀번호)가 로그아웃 뒤에도 남아 같은 창의 다음 계정에게 이전 사람의 콘솔 탭이 뜨고 Dup 이 그 비밀번호로 접속(Chromium A/B 재현 → `accountReset.js noteAccount`).
- **방향을 바꾼 것(정정)**: 119 D1 이 `util/authGuard` 에 넣은 '정지 기록 파일을 못 읽는 동안 모르는 대상 = 전부 정지'(시한 없음)를 메인은 처음에 유지하겠다고 보고했다. 124 실측(기동 때 못 읽으면 스스로 낫지 않고 전 vCenter 수집 · 자동 메일 전체 ·
  사람이 누른 Veeam 백업까지 멈춤)을 보고 **자격 지문당 한 대상 탐침**(127)으로 바꿨다 — 틀린 자격의 거부 28회(119 이전) / 0회 + 수집 0(119 · 124) / 1회(127 — 공용 계정 28곳 모의). 130 이 상태기계 무작위 18,000회로 안전 쪽을 확인했다(위반 0 · 하니스는 변이 2종 검출).
  119 의 authGuard 는 127 · 130 과 **한 릴리스로** 나간다(v3.18.11 에는 119 가 없다).
- **메인 직접 수정**: ① 124 A4 가 `isidu/notify.js` 에 code `state-unreadable` 만 넣고 `mailRules.TARGET_MAIL_CODES` · 웹 문구 표에 넣지 않아 웹 대조 테스트(`isiduSchedMail2745` ④)가 실패한 채 합쳐졌다(129 가 vitest 전량에서 발견) → 등재 + 주의 톤 + 웹 테스트.
  ② 전량 verify 의 간헐 실패 `audit2731g4a`(첫 OTP 코드를 이전 30초 단계로 만들어 경계를 넘으면 검증 창 밖 — 제품 결함 아님) → 지금 단계에서 시작. ③ 130 결정 D-c: 서비스 점검의 범위 계정 응답이 `files`(설정 · 정지 기록 파일의 기본 이름 · 오류 코드 · 지문 수)를 그대로 실음 → 뺀다(`mainFix130`).
- **작업 방식 교훈**: ① **서버만 고치는 회차도 웹 대조 테스트를 돌린다** — 웹 vitest 가운데 서버 소스를 읽어 대조하는 것이 있다(124 는 서버 테스트만 돌렸고, 메인도 합칠 때 웹을 돌리지 않았다). 에이전트 공통 지침에 넣었다.
  ② **'호출부 변경 0' 은 호출부를 열어 확인한다** — 124 가 그렇게 적은 `clearAuthStop` 은 성공 때만 불리지 않았다(삭제 · 접속처 변경 · 시도 없는 해제 16줄 12파일 — 127 이 `{ verified:false }` + 호출부 분류표 40파일로 고정 · 130 이 55줄 대조).
  ③ **'상한을 넣었다' 는 수정은 상한 안의 최악 입력을 실제로 돌린다**(122 R1 — 조건 20 · in 50 안에서 VM 6,000 질의 1건 21초). 비용 회귀는 시간이 아니라 호출 횟수로 고정한다.
  ④ **`fs.existsSync` 로 '없음' 을 가르면 읽기 분류표를 비켜 간다** — stat 실패(폴더 탐색 EACCES · EIO · ESTALE)는 false 다. 121 이 `config.js` 에서, 131 이 `auth/permissions.js loadMatrix`(저장된 도구 거부가 풀린 기본 매트릭스 — 재현)에서 찾았다. 전수는 134회차.
  ⑤ **벽시계 간격 비교는 역행에 굳는다** — 125 F2(공용 재읽기) → 128 F1 · F2(12곳) → 130 R2(탐침 시한) → 131 C2(pyportal 잠금 끝). `now < until` 을 보면 `inRetryWindow` 로.
  ⑥ **보기용 조회와 주인(수집)의 문을 가른다** — `authStopFor`(탐침을 준다) ↔ `peekAuthStop`(보기만). 목록 화면이 등록부 전체에 `authStopFor` 를 부르면 수집하지 않는 대상이 탐침을 받아 간다(130 R1).
  ⑦ 메인이 틀린 것(정정 기록): 진행 메시지 시각을 `date` 없이 어림으로 적음(이 묶음에서 다섯 차례 — 이후 명령 끝에 `date` 를 고정) · 설정 상태 배지를 vCenter · NSX 둘만 고침(형제 10개는 123 이) · authGuard '전부 정지' 유지 보고(위) · 124 를 합칠 때 웹 테스트 미실행(①).
- **전량 verify**(Sonnet · 새 `npm ci` · 기준 `c2ddf294`): 서버 11,093건 중 실패 1(위 ② — 단독 2회 통과 · 테스트를 고침) · 웹 eslint 오류 0 · vitest 6,901건 중 실패 1(`wiki/markdown` 선형 시간 25.6배 > 24배 — 서버 테스트와 동시에 돌린 부하 · 단독 2회 통과 · 제품 결함 아님으로 판정 · 고치지 않음) ·
  빌드 성공 · uagmon 55 · pyportal 412 · 생성 문서 최신 · `npm audit --omit=dev` critical 0(수용 항목만: server moderate 2 exceljs → uuid · web high 1 d3-color) · NUL 0.
- **화면 실검증**(Chromium 1440 · 400 — Sonnet): 이 절을 커밋하는 시점에 진행 중이다(세션 · 계정 전환 · 등록부 배너 · 인증 정지 표시 · 409 처리 · 바뀐 화면 30여 개). 결과와 메인의 스크린샷 재판독은 **다음 묶음(132회차~) 절 머리**에 적는다 — 결함이 나오면 머지 전에 고친다. → 적었다(아래 132~135회차 절 'v3.18.12 화면 실검증 결과' — 결함 8건을 머지 전에 고쳤다).
  129회차의 시한 초과 화면(1440 · 400)과 두 탭 계정 전환 화면은 메인이 스크린샷 3장을 직접 봤다(넘침 없음 · 문구 정상).
- **남긴 것(다음 점검 후보)**: `existsSync` 로더 전수(134) · 원격 콘솔 WS 가 세션 토큰을 주소 쿼리에 싣는 것(129 D2 → 132 가 1회용 티켓으로 — 135 반증 뒤 다음 릴리스) · 128 의 postJson 409 는 전수가 아니다(284곳 중 서버 핸들러와 함께 읽은 것 약 60 → 133 이 일부) ·
  등록부 화면 버튼 잠금(128 D2 — 배너만) · '손상본 보존' 문구 11곳(위키 · 이슈 · Horizon · svcmon · SAN 일부 — 모듈이 `readError` 를 주지 않는다) · 127 D3~D6(130 이 전부 '유지' 권장: 같은 지문 · 장비별 계정에서 한 대의 거부가 지문 전체를 창 끝까지 ·
  peek 로만 문을 보는 주인은 탐침을 못 받음 · 한 대상에 수집기 여럿 · 사람이 누른 실행 3곳) · 127 E1(창 안 자격 변경 경합 — 재현 안 함) · Veeam 계열 '인증 실패로 …' 문구(서버 + 웹 4곳) · 보기용 `authStopFor` 3곳(bmusage 550 · 558 · bareosBackup 372 · flowJobs 425) ·
  126 unverified 3 · left 2 · CSV 내보내기에 멈춘 vCenter 표지 없음 · `ipam/changeNotify` new-ip 추정 · `healthReport` ②~⑦ 절 표지 · 129 추정(sw.js 캐시 누적 · usePolling 첫 프레임 · perfClient 플래그) · 129 못 본 곳(`sidebar/**` · `console/**` · `Login.jsx` · `ForceOtpEnroll.jsx` · RDP 재연결부) ·
  pyportal 잠금 시간을 90초 이하로 두면 한 출발지가 순차 오답만으로 전역 잠금에 닿음(131 — 기본 300초는 안 닿음) · `rebutDecide.test.js otpOf` 의 같은 OTP 타이밍 꼴 · 재해 복구 시 새 설치의 enforce 정책(120 — 경고 문구만) · runtime.json **손상** 시 env 기본값(121 재현 — 데모 설치 회귀 위험) ·
  `/metrics vmware_vcenter_up` 의 뜻(stale 위임 = 1) · 복원 분류 '그대로' 중 이름으로만 분류한 약 170개 · 실환경(실제 vCenter · Director · 엣지 · systemd · EACCES) 미확인.

- **읽기 오류 ≠ 손상 — 분류표 scope 잔여 전수(119회차 · `readErrorSweep119`)**: 확정 3(중간 2 · 낮음 1) · 추정 2 · 결정 4(구현 2 · 현행 유지 2) — 97회차 표가 '다른 점검 범위' 로 미뤄 두고 아무도 확인하지 않은 12줄 + left 1줄을 EIO 주입으로 재현해 확정했다(vcenter 2줄은 118회차).
  중간 F1 `isidu/digest` · F2 `isidu/notify`(처리 기록을 읽기 오류에도 `.corrupt` 로 옮기고 새로 시작 — 같은 회차 · 같은 결과 재발송 · 실패 알림 간격 소실 → 공용 읽기 · 못 읽는 동안 자동 발송 멈춤 · 쓰지 않음) · 낮음 F3 `metrics/vmperfDb` · `vmseries/db` 색인(빈 색인 위에 한 줄을 써 다른 vCenter 의 역매핑 소실 → 못 읽었으면 쓰지 않음).
  결정 D1 `util/authGuard`(113 D2 → 구현): 읽기 오류 = 빈 기록이라 정지돼 있던 대상에 자동 재로그인 + 다음 기록이 원본을 덮음 → 원본 유지 · **모르는 대상은 정지로 답함** · 그동안의 기록 · 해제 · 이관은 메모리 → 읽히면 합쳐 씀(반환 꼴 그대로). 계속 못 읽으면 그 도구의 주기 수집이 전부 멈춘다(시한 없음 — 결정 필요).
  결정 D2 `security/peerTrust`(v2.732 B4-03 을 고침): 읽기 실패에 원본을 옮기고 빈 승인 목록 + enforce 를 그 자리에 써서 일시 오류 한 번에 승인 목록이 재시작해도 안 돌아왔다 → 원본 유지 · 쓰기 차단(`readError`) · 메모리 enforce · 30초 재읽기 · 재읽기 때 ENOENT 는 닫힌 채. `audit2732e_peerTrust` ① ② 기대값 변경 · 배너 문구.
  결함 아님: `auth/auth`(users.json — 19 A-4) · `auth/sessionState`(notBefore) · `auth/ad`(88 F3) · `veeam/snapDb`(읽기 오류 = all) · `ipam/vcRangeMigrate`(105 A2 — left 0) · `nsx/registry`(116). 현행 유지: `auth-secret`(읽기 오류 = 재생성 — 원본을 남기면 다음 재시작에 한 번 더 전원 재로그인) · `activityLog` · `scanJournal`.
  변이 26/26. **남긴 것**: `backup/stagedRestore readLast`(표시용 적용 기록 — 읽기 오류에도 옮김) · `config.js readDbDir`(읽기 오류 = 기본 경로 폴백) · push 커서 3곳(읽기 오류 = 0) · 표 밖 기록 4곳(`netIssueStore` · `tool-usage` · `captureHistory` · `rma/agent` outbox) · isidu 대상별 메일의 화면 표지 · authGuard 시한 · 이 문서 223줄(B4-03) 덧붙임.
- **110 · 114회차 수정 반증(120회차 · `rebut120`)**: 확정 5(중간 2 · 낮음 3) · 추정 11 · 결정 5(구현 1) — 합침 규칙에서 '지금보다 약해지는' 반례는 찾지 못했고, 덜 닫은 것과 '막는 쪽' 이 만든 재해 복구 · 안내의 구멍을 찾았다.
  **R1(낮음)** `routes/publicApi.js` 자기점검 — 114 F7 뒤에도 범위 vCenter 가 전부 없는 키는 allowed:true 인데 실제 호출은 403 scope-empty(게이트의 둘째 403) → 같은 판정(`scopeUnknownOf`) ·
  **R2(중간)** `backup/stagedRestore.js` bareos-rehearsal(114 OPEN) — OTP 로 꺼 둔 복원 검증을 복원이 다시 켰다(실제 로더: 켬 · 법인마다 10대) → 켜지 않고 대수를 늘리지 않는다 ·
  **R3(중간)** peer-trust — 새 설치는 기동 1초 안에 enforce 파일을 스스로 만들어, 관찰 현장 백업을 새 서버에 복원하면 관찰 지문 장비가 전부 not-approved 인데 경고는 '유지했습니다' 뿐 → 거부되는 장비 수와 조치(문구만 · 정책은 결정) ·
  **R4(낮음)** credentials 경고가 빠져나갈 길을 '새 서버' 에만 적음 · **R5(낮음)** `PortalBackup.jsx` 적용 경고 5건 초과분이 말없이 빠짐(114 가 종류를 넷 늘림) → 외 N건.
  실측: 빈 설정 디렉터리 live 기동 19분 — 새 설치가 `RESTORE_KEEP_CURRENT` 41개 중 5개(메일 원장 2 · 알림 상태 2 · 점검 회차 1)와 peer-trust.json 을 스스로 만든다('새 서버 = 지금 파일 없음' 이 아니다). 변이 12/12.
  **남긴 것**: ① (결정) 새 설치 기본 enforce 를 백업 정책에 양보할지 ② (결정) 통합 계정 '빈 범위로 되살리기' · bm-storage 키 묶음(미재현) ③ 분류표 30개 표본 미완 — OTP 라우트 18개 파일 전수 대조로 대신했고 로더를 읽은 '그대로/OPEN' 은 3개
  ④ `rma-agents.json`(RMA 비밀번호 — OTP 저장인데 '그대로') ⑤ tlsTrust 번들 열쇠에 ctime 없음(같은 크기 · mtime 교체) ⑥ addressMask 는 장비가 주는 글자 속 다른 대소문자 표기를 가리지 않는다.
- **118 · 116 F1 · 메인 115 D1 수정 반증(121회차 · `rebut121`)**: 확정 5(중간 2 · 낮음 3) · 추정 5 · 결정 4(구현 1) — R1 `config.js loadVcenterConfig` 가 후보 유무를 `fs.existsSync` 로 갈라 폴더 수준 읽기 오류(탐색 권한 EACCES · EIO · ESTALE —
  stat 실패는 false)를 '파일 없음' 으로 읽었다: 마지막 원문을 버리고 readError 없는 빈 목록(118 F2 증상 그대로 · 등록부 로더의 마지막 목록도 소실 — 권한을 내린 실제 프로세스로 재현) → 없음은 ENOENT 뿐(`vcFileMissing`).
  R3 `ping/monitor.js` 기동 동기화 · `routes/ping.js` 가 못 읽은 빈 목록으로 vCenter×포트 Ping 대상을 전부 지웠다(기준값 · 켬/끔 포함 · 재시작까지 미복구) → 건너뜀 · 503.
  R4 `nsx/registry.js` 마지막 목록을 저장 때 맞추지 않아 저장 직후 읽기 오류에 지운 매니저 · 옛 비밀번호. R5 `VCenterAdmin` 이 503 `registry-unreadable` 을 ErrorBox 로 보내 '일시 미가용' 안내(화면 판정은 `Unreadable` 접미만) → 사유 배너.
  R6 store 가 건너뛴 사유를 상태에 안 남김(→ `lastError`). 결정(구현): 못 읽은 주 후보 아래의 레거시 · 예제 후보로 넘어가 옛 목록으로 수집하던 길을 닫음(재현 — 지운 vCenter 에 옛 비밀번호).
  반증: 쓰기 거절 8종 원본 불변 · 31초 뒤 풀림 · 파일 열쇠 15조합 · 저장 방식 전환 · 정상 경로 31단계 글자 그대로 · 새 테스트의 수정 전 실패(메인 115 는 판정 줄만 되돌리면 1/4). 변이 13/13.
  **남긴 것**: ① 주 후보 손상 · 형식 오류도 레거시 후보로 간다(재현 · 미구현) ② runtime.json 손상은 여전히 env 기본값 mock(재현 — 데모 설치 회귀 길이 있어 메인 판단) ③ `dataSourceUnread()` 를 부르는 곳이 없다
  ④ `bmusage withholdUnreadBareMetal` · `vmclone siteVcenterIds` · `ipam/vcRangeMigrate` 는 못 읽은 빈 목록을 그대로 쓴다(추정) ⑤ 손 편집 직후의 읽기 오류는 편집 전 목록(마지막 원문의 한계) ⑥ `serviceDownText` 의 503 판정에 `registryUnreadable` 표지가 없다.
- **111 · 116회차 반증(122회차 · `rebut122` · 변이 16/16)**: 확정 4(중간 2 · 낮음 2) · 추정 7 · 결정 3(구현 1). 111회차 5건(고아 VMDK · vm-finder · 지표 샘플러 · recentHours)은 회귀 0건
  (`normDsPath` 예전 정규식 대조 30만 건 차이 0 · 새 테스트는 수정 전 판본에서 7/9 · 12/15 실패).
  **R1**(중간 · 실측) 116 F3 의 상한(조건 20 · in 50)이 비용을 묶지 못했다 — 지역 → vCenter 집합을 항목 × 값마다 새로 만들고 F4 의 '값 중 하나' 가 그것을 50배로(VM 6,000 · 질의 1건 21초 정지) → `prepareFilter` 로 질의당 한 번(34ms).
  **R2**(낮음) F3 의 '조용히 다른 뜻' 이 옆 열쇠로 남음(match 'ANY'/'or' = AND · `operator` = eq · `not:true` 버림 = 반대 · `filter`/`where` = 전량) → 별칭은 받고 옮길 수 없는 뜻은 던진다.
  **R3**(중간 · 재현) `/metrics` 가 수집이 멈춘 vCenter(점검중 · 이월 · 위임 push 끊김)의 호스트 사용률 · DS 용량을 지금 값으로 냈다(위임은 vcenter_up 도 1) → 샘플러와 같은 `unreadVcenterReasons` 로 내지 않고 결측 규칙을 HELP 에.
  **R4**(낮음) 엣지 노드 배포 실패가 감사에 없음(116 F6 의 형제) → `agentDeployAuditDetail`. 결정 구현: vm-finder '유휴 VM' 카드가 `idleUnknown` 을 말한다(전부 못 읽으면 초록 0 이 아니라 '—' — `vmFinderText.js`).
  확인만: 범위 계정 실제 요청(vm-finder · 고아 VMDK · 씬 VM · 낭비 · 용량 · 용량 예측 · VM 내보내기)에 남의 법인 행 없음 · F5 dash 통과 · F7 409 는 화면이 사유로 보인다.
  남긴 것: `vmware_vcenter_up` 의 뜻(stale 위임 = 1) · 못 읽은 DS 신호(`vmware_datastore_accessible`) · 'ipscan' · 'gpu-guest' 행(111 의 '시각 없음' 근거는 코드와 다르다 — 남은 위험은 긴 주기의 거짓 경고) · 새로 거절되는 LLM 응답 꼴(정렬 필드 · between) · README 의 /metrics 결측 설명.
  작업 방식 교훈: '상한을 넣었다' 는 수정은 상한 **안의 최악 입력을 실제로 돌려** 본다(검증 함수만 보면 실행 경로의 곱셈을 놓친다) · 비용 회귀는 시간이 아니라 호출 횟수로 고정하면 흔들리지 않는다.
- **112 · 115회차 · 메인 수정 반증(123회차 · `rebut123`)**: 확정 8(중간 4 · 낮음 4) · 추정 8 · 결정 2 — 115회차 수정 · 삭제 12곳의 `requireChanged` · 조회 표지(`unreadMark`)에는 되돌릴 회귀가 없었다. 남은 것은 형제 누락과 '잠금이 풀리는 길' 이었다.
  중간 — 설정 상태 배지(메인이 vCenter · NSX 만 고쳤다: 법인 · 정기 백업 · 디렉터리 사용량 · 게스트 파티션 · AD · 호스트 접근 제어 · 알림 · 메일 · AI 검색 · 업그레이드가 읽기 오류를 '없음 · 꺼짐 · 미설정 · 표시 없음' 으로 — 각 모듈 표지 연결 + 공통 규칙 '읽기 오류 — 원본은 그대로') ·
  **업그레이드 설정**(분류표 out: 매니저가 생성 때 한 번만 읽어 기동 때 읽기 오류면 다시 읽힌 뒤에도 env 기본값으로 돌았고, 표지 없는 조회로 채운 폼의 저장이 원격 소스 주소를 되돌리며 저장된 토큰을 폐기 — 매니저 재읽기 + 조회 표지 + 화면 잠금) ·
  **권한 매트릭스**(분류표 out: 다시 읽기가 최소 권한 행 위의 편집을 지켜 재시작 뒤 저장이 역할 행 · 도구 거부 목록을 덮음 — 잠금 + 편집 버림) · 사용량 메일(112 B6: '지금 한 번 보내기' 응답이 표지만 지워 잠금이 풀림).
  낮음 — 첨부 상한(읽기 오류에 '손상본은 옆에 보존' · 기본 상한 칸) · 디스크 점검 배너에 다시 확인 없음 · 중계 서버 배지 문구 · 안내 문구의 조사(‘… 지금 정리’ 을 — 112 테스트가 틀린 조사를 고정).
  분류표: upgrade/settings · auth/permissions · attach/store → form · svcmon/store · storage/registry · idrac/registry → left(항목 단위 쓰기). 변이 31/31 · 메인 수정 테스트는 수정 전 판본에서 실패(진짜).
  **남긴 것**: out 15 + nsx/registry(화면 미대조 — 이번 다섯 중 둘이 결함) · upgrade/packageSettings · '손상본 보존' 이라고만 말하는 화면 30여 줄(모듈별 미대조) · IpamNet 배너가 잠근다고 말하지만 버튼은 열려 있음 · Chromium 미실시 · docs/API.md · ARCHITECTURE.md 재생성.
- **117 · 119회차 수정 반증(124회차 · `rebut124` · `pyportal/tests/test_rebut124.py`)**: 확정 7(중간 3 · 낮음 4) · 추정 3 · 결정 3(구현 1).
  중간 A1 `util/authGuard` 의 ‘못 읽는 동안 정지’ 는 인증 실패가 아닌데 꼴이 같아(시도 0회) 소비처가 ‘SMTP 인증 실패 … (0회 거부) … 비밀번호를 고치면 자동 재개’ 라고 말했다(정지 기록 0건인 파일의 읽기 오류 하나로 자동 메일 전체가 그 사유로 건너뜀 — 재현) → 표지 `unread` · `isUnreadStop` · 메일 이력 문구 · 웹 공용 `authStopInfo` 의 읽기 오류 갈래.
  중간 R1 pyportal 걸려 있는 출발지 잠금이 늦게 끝난 성공 한 번으로 풀림(잠금 검사가 PBKDF2 앞 — F2 의 동시 요청판 · HTTP 재현) → 실패 수만 뺀다 · 중간 R2 전역 실패 창이 어느 성공으로든 비워짐(실패 400회 · 임계 80 · 잠금 0회 — 117 이전부터) → (시각, 계정)으로 세고 그 계정 것만.
  낮음 A2 `clearAuthStop` 이 푼 대상에 false · A3 못 읽는 동안의 `purgeWhere` 가 읽힌 뒤에도 파일에 미적용(주석과 다름) · A4 `isidu/notify` 자동 발송 정지가 화면에 ‘기록 없음’(무음) → 대상의 메일 상태로 사유 · A5 `peerTrust` 읽기 오류 중 파일이 없어진 갈래의 문구(`gone`) + 배너가 ‘승인돼 있던 장비도 전부 거부’ 를 말함(실측 판정표).
  결정: pyportal 출발지당 동시 연결 상한 구현(`HUB_MAX_CONN_PER_CLIENT` 기본 48 · 0 = 끔 — 다른 출발지는 계속 붙음 확인 · NAT/프록시 뒤는 여유 64 → 48). **미구현(사용자 판단)**: authGuard 시한 없는 전부 정지 — `vcenter-auth-stops.json` 이면 전 vCenter 수집 + 보조 9곳(VM 복제 스케줄 포함), `mail-…` 이면 자동 메일 전체, `veeam-…` 이면 사람이 누른 백업 실행까지 보내지 않음. 자격 지문당 한 대상 탐침 대안은 모듈 안에서 가능(호출부 변경 0 · 신호 `clearAuthStop` · `markAuthStopped` 가 이미 온다).
  119 · 117 새 테스트는 수정 전 판본에서 실패 확인. 변이: 서버 6/6 · 파일별 3/3 · pyportal 7/10(대조군 3).
  **남긴 것**: 자기 문장을 만드는 정지 소비처 8곳 + view 사본 5곳 + 범위 밖 `vcenter/authStopGate`(409 본문 ‘실패 0회’) · `osScanner` · 배지 글자 ‘인증 실패 정지’ · `unreadable()` 을 서비스 점검에 잇기 · peerTrust 파일 없어진 뒤 재시작 = observe 새 판정 · pyportal 동시 요청 초과 시도 · 복원이 admin 0명을 받는지.
- **공용 '데이터 안전' 유틸 2차(125회차 · `utilSafety125`)**: 확정 5(중간 1 · 낮음 4) · 추정 6 · 결정 8(구현 0) — 108회차가 '실패 주입을 해 보지 않았다' 로 남긴 묶음을 실제로 돌렸다(오류 주입 · uid 를 내린 진짜 권한 · tmpfs ENOSPC · 희소 3GB).
  F1 `atomicWriteFileSync` 가 v3.10.3 부터 문자열 · Buffer 가 아닌 본문(`JSON.stringify(undefined)` · null)을 **0바이트로 써 원본을 대신**했다(그 전에는 던졌다) → 임시 파일 전에 TypeError ·
  F2 재읽기 간격(reader · 설정 로더 · sqlite 잠금)이 `now < retryAt` 뿐이라 시계가 뒤로 가면 그 차만큼(−9h = 541분) 쓰기 거절이 남았다 → `inRetryWindow` ·
  F3 `bulkAdvice` 의 `/\/.*$/` 가 줄바꿈 든 host 칸에서 O(n²)(8,192자 한 칸 45ms) · F4 `scanJournal` 재개 대기 중 다른 경로로 시작된 스캔의 이력 두 줄 + 이미 이력으로 간 항목의 재개 함수 호출 · F5 `preserveCorrupt` 옮기기 실패 무음.
  읽기 분류표는 맞았다 — 없음은 ENOENT 뿐이고 폴더 탐색 EACCES(`existsSync` false)도 read-error(121회차 꼴은 유틸에 없다). 유일하게 'missing 으로 떨어져 쓰기가 열리는' 것은 끊어진 심볼릭 링크(결정 D1 — 현행 유지).
  남긴 것: 벽시계 간격 비교 8곳(exportPrefs · ipam 2 · maint · emergencyStop · loginStore · loginHistory · peerTrust) · `createDebouncedWriter` 의 고정 임시 이름 · 보존 실패와 쓰기 거절 연동(D3) · 보존본 상한 · 임시 파일 기동 정리 · `chunkedPrune` · `retryOnLock` 은 읽기만.
- **126회차(공통 스윕 — 수집이 멈춘 vCenter 의 마지막 값을 지금 값처럼 쓰는 소비처 · 확정 5 · `staleSnapshotSweep126`)**: store 는 점검중 · 위임 push 끊김을 **기한 없이**, 수집 실패를 6시간 이어 서빙한다 —
  판정은 `metrics/unreadVcenters.js` 하나. ① 알림의 신규 억제는 세 사유 전부(v2.768 은 stale 만 — 점검중은 쿨다운마다 끝없이 재발송) · 오버커밋(`ramoc:` · `vcpuoc:`)은 키에 vCenter 축이 있고
  `vcenterId` 필드가 없어 접두 보류(`heldPrefixes`) — 인벤토리가 비면 '해소' 로 나갔다. ② 사람이 보지 않는 자동 동작(Bareos 복원 검증)은 멈춘 vCenter 의 옛 여유로 보내지 않는다.
  ③ 공개 API: 점검중 행 `stale:true` · 모르는 수집 시각은 null · 용량/경보/합계 meta `notCurrentVcenters`. ④ 서비스 점검은 엣지 보고 끊김을 연결로 세지 않는다(`siteInventoryStale`).
  ⚠ 스냅샷의 사용률 · 용량 · 상태를 읽는 새 모듈은 분류표(`TABLE` — shared · own · display · left · unverified)에 넣어야 한다. 남긴 것: unverified 7(내보내기 · 분석 화면) ·
  `/metrics` 의 `vmware_vcenter_up` 은 낡은 위임에 여전히 1 · store 점검중 분기는 캐시 시각을 싣지 않는다 · healthReport 절별 항목 표지 · IPAM new-ip 의 빈 인벤토리.
- **인증 정지 기록을 못 읽는 동안 — 지문당 한 대상 탐침(127회차 · `authGuardProbe127` · web `authStopUnread127`)**: 확정 4(중간 2 · 낮음 2) · 결정 6(구현 2).
  124회차 결정 D-A 를 권장안대로 — `util/authGuard` 가 못 읽는 창에서 '모르는 대상 = 전부 정지(시한 없음)' 대신 **자격 지문마다 한 대상**을 먼저 시도한다: 거부면 같은 지문 정지 · 통과면 전부 재개 · 다른 대상이 탐침 중이면 대기 · 결과 없이 10분이면 **다른** 대상으로(`UNREAD_PROBE_TTL_MS` — 장비 시한 60~180초 · 주기 · 잠금 관찰 창 근거) · `peekAuthStop` 은 보기만.
  실측(판본 3종 모의 실험 — 공용 계정 28곳): 틀리면 거부 28회(119 이전) / 0회 + 수집 0(119) / **1회**, 맞으면 첫 주기 28곳 / 30주기 내내 0곳 / 첫 주기 1곳 → 둘째부터 28곳. 지문이 대상마다 다르면 119 이전과 같은 대상당 1회.
  **124 의 '호출부 변경 0' 정정**: `clearAuthStop` 은 성공 때만 불리지 않는다(삭제 · 접속처 변경 · 시도 없는 해제 16줄) — 성공으로 읽으면 탐침 대상이 지워지는 순간 같은 지문 전 대상이 한꺼번에 로그인한다 → `{ verified: false }` + 호출부 분류표(40개 파일).
  중간 C1 124 A1 의 남은 소비처 11곳 + view 사본 6곳 → 공용 `authStopText` · `authStopView` · 중간 C2 못 읽음 정지가 사람이 누른 Veeam 실행 · 집중 모니터링 시험을 막음(peek 문 — 탐침으로는 안 풀린다) → `isUnreadStop` 이면 통과(실제 거부는 그대로 막음) · 낮음 C3 `unreadable()` 무음 → 서비스 점검 한 행 `auth-stops` + 엣지 로그 `service.authStops` · 낮음 C4 웹 배지 6곳 · vCenter 주문형 문구.
  119 · 124 테스트 기대값 5건 변경(고정하던 것이 '전부 정지' 정책 자체). 변이 25/25 · 수정 전 판본 15/16 실패.
  **남긴 것(판단 필요)**: 같은 지문 · 장비별 계정이면 한 대의 거부가 그 지문 전체를 창 끝까지 멈춤 · peek 로만 문을 보는 주인(대역 스캔 · OS 스캐너와 게스트 조사의 VM 별 기록)은 탐침을 못 받아 119 와 같음 · 탐침 대상 하나에 수집기 여럿이면 평소의 첫 거부처럼 수집기 수만큼 · 창 안 자격 변경 경합(성공 신호가 지문을 싣지 않는다) · ‘인증 실패로 …(사유)’ 머리말 10곳 · 웹 `authStopSummary`.
- **앞 회차가 남긴 같은 꼴의 잔여 스윕(128회차 · `leftover128`)**: 확정 17(중간 9 · 낮음 8) · 추정 7 · 결정 3(구현 1). 세 묶음.
  A 재읽기 간격의 벽시계 비교(125회차 F2 의 형제) — 유틸을 거치지 않는 8곳(exportPrefs · ipam 2 · maint · emergencyStop · loginStore · loginHistory · peerTrust) + grep 으로 더 찾은 4곳(central 인벤토리 · 함대 · 스캔 결과 · sshaccess 상태)이 `now < retryAt` 뿐이라 시계가 뒤로 가면 그 차만큼 못 읽음(긴급중단 멈춤 · 장비 신뢰 enforce + 빈 목록)이 굳었다 → 공용 `inRetryWindow`(닫는 쪽은 다시 읽어도 못 읽으면 닫힌 채 — 테스트가 읽기 횟수까지 고정 · 변이 14/14).
  B 분류표 'out' 16개 대조(이제 'out' 0 · 새 분류 `list`): SAN 스위치 · CVP · 베어메탈 스토리지 · NSX 등록부 조회에 표지가 없어 못 읽는 동안(손상 포함) '등록된 … 없습니다 · 추가하세요' 라고 말했다 → `registryMark` + 배너 ·
  `perf/settings`(폼을 한 번만 채움) · `upgrade/packageSettings`(빈 칸 = 지정 해제)는 못 읽은 동안의 폼이 다시 읽힌 뒤 저장을 덮었다 → 조회 표지 + 저장 잠금 · IpamNet 은 배너가 잠근다는데 버튼이 열려 있었다(123 추정 확인) · '손상본 보존' 문구는 서버가 readError 를 주는 6곳만 가름(`unreadFixText`).
  C postJson 409 — SAN · CVP 등록(CVP 수정은 400 도) · PDU 임계치가 거절에 '저장했습니다' · Bareos 실행 취소 · 그룹 중단이 '보냈습니다' · 서비스 점검 추가가 창을 닫음 · 디스크 점검 작업 다시 보내기는 목록에 undefined(화면 깨짐). 업그레이드 화면 4호출은 읽고 기각.
  남긴 것: C 는 전수가 아니다(284곳 중 약 60곳 — 짝짓지 못한 46곳 · '판정 있음' 으로 분류된 약 150곳 미열람) · 등록부 화면 버튼 잠금(배너만) · '보존' 문구 중 응답에 readError 가 없는 11곳(위키 · 이슈 5 · Horizon · svcmon 2 · SAN 2 · 집중 모니터링) · usage 설정 폼 · PDU 임계치 모달의 낡은 시드 · 엣지 `unsupportedUntil` · 수집 `backoffUntil` 의 벽시계 · 화면은 브라우저로 보지 않았다.
- **웹 공통 골격 1차(129회차 · web `webCore129.test.js`)**: 확정 5(높음 1 · 중간 2 · 낮음 2) · 추정 6 — 고친 것 A2(높음 · Chromium 재현) 원격 콘솔 세션 저장소(`remote/sessions.js` 모듈 변수 — 접속에 쓴 대상 서버 계정 · 비밀번호를 Dup · 자동 접속용으로 든다)가 로그아웃 뒤에도 남아 같은 창에서 다른 계정으로 로그인하면 이전 사람의 콘솔 탭이 뜨고 Dup 이 그 비밀번호로 접속했다(WS auth 프레임에 이전 비밀번호 — 유휴 자동 로그아웃 뒤의 공용 단말) → `accountReset.js noteAccount`(계정 열쇠가 바뀌면 — 로그아웃 포함 — 비운다 · 계정의 비밀을 드는 모듈 변수는 여기에 모은다).
  A1(중간) 어느 401 이든 토큰을 지우고 로그아웃시켜, 로그아웃 전 · 토큰 없이 나간 요청의 401 이 다시 로그인한 뒤에 오면 새 세션을 끝냈다(localStorage 면 다른 탭까지 · 연장 직후 옛 토큰 요청도) → `api.js expireSession`(그 요청이 보낸 토큰이 지금 토큰일 때만 · 8곳 · 던지는 계약 그대로).
  A4(중간 · Chromium 재현) 다른 탭이 로그아웃 방송 없이 다른 계정으로 로그인하면 이 탭은 이전 계정 화면(이름 · 역할 · 메뉴 · 게이팅)으로 새 계정 토큰의 요청을 보냈다 → storage 처리기가 토큰 열쇠 변경에 `/auth/me` 로 주인을 확인해 다르면 화면을 바꾼다(Portal key 재마운트 · 같은 계정 · 못 읽음은 그대로).
  A3(낮음) 위험 알림 폴링(`pwa.js`)의 '401 이면 10분 쉼' 이 한 번도 걸리지 않았다(fetchJson 401 오류에 status 없음) — 로그인 화면이 60초마다 401 → 사용자가 없으면 묻지 않는다. A5(낮음) `serviceDownKind` 가 이름(TimeoutError)만 보아 실제 문구('signal timed out' — Chromium 확인)를 못 알아보고 빨간 '오류: signal timed out' → 문장 전체가 같을 때만 timeout(장비 사유의 'timed out' 은 그대로).
  남긴 것: 원격 콘솔 WS 가 세션 토큰을 URL 쿼리에 싣는다(서버 계약 — 결정 필요) · GET 점검 호출(relay-test · gpu-probe · inventory?refresh)이 20초 × 3회 재시도 · `sw.js` 캐시가 옛 해시 조각을 지우지 않는다 · 403 사이드 채널 5분 TTL 뒤 ErrorBox 가 날 오류로 바뀔 수 있다 · usePolling 의 열쇠 변경 첫 프레임. api.js 에 응답을 합치는 inflight 캐시는 없다(perfClient 등록부는 표시용). 못 본 곳: 사이드바 해석(sideMenu · menuEdit) · 관제 콘솔 셸 · 카탈로그 ↔ 서버 게이트 직접 대조. 변이 6/6.
- **126 · 127회차 반증(130회차 · `rebut130` · web `rebut130`)**: 확정 6(낮음 6) · 가설 13 중 기각 8. authGuard 탐침 상태기계를 무작위 순서 18,000회(읽기 오류는 EACCES 주입 · 파일 자리에 폴더)로 돌려 안전 쪽 불변조건 — 확인 안 된 지문의 동시 통과 1개 이하 · 거부된 지문 차단 · 읽힌 뒤 합치기 · 상한 — 이 깨지지 않음을 확인했다(변이 2종으로 하니스 민감도 확인). `clearAuthStop` 호출부 29개 파일 55줄을 열어 분류 뒤집힘 0.
  구멍 둘: ① **보기용 목록(설정 › vCenter · NSX · iDRAC 폴러 상태)이 `authStopFor` 로 등록부 전체를 물어 수집하지 않는 대상(엣지 위임 · 비활성)이 탐침을 받아 갔다** — 모의에서 28곳 중 직접 3곳이 250분 뒤에야 열림 → 보기용은 `peekAuthStop`(+ 표지를 떨구던 view 사본 2곳을 `authStopView` 로) ② 탐침 시한이 벽시계 역행만큼 늘어남(125 F2 의 형제 — 9시간 뒤로 가면 550분) → 기준 시각을 지금으로 당김.
  **127 주석 정정**: ‘결과 없는 탐침의 최악 = 30분에 3회’ 는 틀렸다 — 대상이 3곳이고 시도는 탐침 대상의 주기마다(30초 주기 60회). 분류하는 수집기는 지문당 1회 · 같은 대상에 수집기 3이면 3회.
  126: 오버커밋 접두 보류가 콜론이 든 다른 vCenter id(`a` 와 `a:b`)를 덮음 → 가장 긴 접두(`heldPrefixExempt`) · VM 내보내기가 멈춘 vCenter 의 인벤토리를 ‘마지막 N초 전’ · 엑셀 ‘기준 <지금>’ 으로 말함 → `invAt` 은 읽은 시각(모르면 null) + 사유(`vcCollectedAtOf` 를 `publicapi/time.js` 로 옮겨 공개 API 와 한 함수). 알림 보류의 시한 · 삭제 정리 · 재발송, rehearsal 의 0대 기록, 공개 API 범위는 실행으로 확인(결함 없음). 웹 배지 4곳 추가.
  ⚠ 보기용 조회는 `peekAuthStop` 으로 쓴다(authStopFor 는 수집의 문에만). 남긴 것: 127 E1(창 안 자격 변경 경합) · Veeam 계열 ‘인증 실패로 …’ 문구(서버 + 웹 4곳) · `alertVcenterOf` 의 접두 귀속 · CSV 내보내기에는 표지 없음 · 생성 문서 재생성(API · ARCHITECTURE).
- **131회차(121 · 123 · 124 · 125회차 수정 반증 — 확정 3 · 중간 1 · 낮음 2)**: 네 커밋을 실행으로 다시 깨뜨려 봤다. 가설 10개 중 8개 기각(호출부 313곳의 본문 형 분류 · 연결 상한 종료 경로 7종 · 등록부 9경우 · 배지 13항목 × 4상태 · 표본 변이 36/36 검출).
  중간 C1 pyportal: 잠금 검사는 PBKDF2 앞 · 실패 기록은 뒤라 그 사이의 동시 요청이 임계를 넘겨 평가됐다(임계 8 · 동시 오답 40건 → 33~38건 — 124 R1 은 같은 틈의 '늦은 성공' 쪽만 막았다) → 잠금 검사와 함께 진행 중인 시도를 예약(`begin_attempt` · `end_attempt` — 로그인 · 현재 비밀번호 확인).
  낮음 C2 pyportal: 잠금 끝 · 실패 창이 벽시계라 9시간 뒤로 가면 잠금 300초가 32,700초(전역이면 모든 출발지) → '지금 + 잠금 시간' 으로 다시 잡는다(풀지 않는다).
  낮음 W1 UserAdmin: 123회차가 넣은 저장 잠금이 손상 상태의 초기화 성공 뒤에도 옛 표지로 잠긴 채였다 → 초기화 뒤 다시 읽는다.
  새 테스트 `pyportal/tests/test_rebut131.py`(10) · `web/src/views/rebut131.test.js`(3) · 124 HTTP 판 기대값 1곳. 변이 14/15(1건 동치).
  남긴 것: `auth/permissions.js loadMatrix` 의 `existsSync` — 폴더 수준 읽기 오류에 최소 권한이 아니라 기본 매트릭스로 돈다(재현 · 121 R1 의 형제 11곳 · 범위 밖) · 잠금 ≤ 90초 설정이면 한 출발지가 순차 오답만으로 전역 잠금(결정 필요).

## 전체 점검 이어서 — 132~135회차(2026-11-18 · 같은 요청 '전체 소스 분석해서 버그, 보안 취약점패치, 잔여작업 등 수행 · 버그가 없을때까지 · 최대 30회' 의 세 번째 묶음 · 30회 상한 도달로 종료 · 표준 검증 · 결정은 권장안대로 · v3.18.13)

- 진행: 132 원격 콘솔 WS 세션 토큰(129 결정 D2) · 실접속 GET 재시도 · 403 안내 · 133 반증(128) + 128이 남긴 후보 · 134 공통 스윕(`fs.existsSync` 로 '파일 없음' 을 가르는 로더 — 131이 범위 밖에서 재현한 권한 매트릭스에서 출발) ·
  135 최종 반증(134 · 132 · 133 · 129 · 131 — 아직 반증을 거치지 않은 수정 전부). 132 · 133 · 134 는 v3.18.12 에 싣지 않고 로컬 임시 브랜치(`r3-staging`)에 모아 135 가 그 위에서 반증한 뒤 냈다.
- 확정 41(높음 6 · 중간 22 · 낮음 13) + 메인 직접 수정. **135회차는 수정 코드의 결함 0건**(가설 17개 중 기각 16 · 분류표 한 줄 정정 1 — 서버 · 웹 · pyportal 소스 변경 없음).
  높음 6: 132 A1(원격 콘솔 WebSocket 주소에 세션 토큰 — 상위 프록시 액세스 로그 · 조건부) · 134 P1 권한 매트릭스 · P2 users.json '없음' = 기본 관리자 시드 · P4 세션 폐기 목록 · P5 암호화 키 덮어쓰기 · P6 SSH 키 접속 중지 기록(다섯 다 수정 전 판본에서 재현).
- **이번 점검의 끝(106~135회차 · 30회 상한)**: '확정 0건 회차' 는 끝까지 나오지 않았다 — 종료 사유는 상한이다. 세 묶음 합계 확정 **243**(높음 14 · 중간 110 · 낮음 119): 106~118 = 125(v3.18.11) · 119~131 = 77(v3.18.12) · 132~135 = 41(v3.18.13).
  30회 가운데 반증이 12회(106 · 113 · 115 · 120~124 · 130 · 131 · 133 · 135)였고, 마지막 회차를 반증으로 둬 '반증 없이 나가는 수정' 을 없앴다(135 자신의 수정은 테스트 분류표 한 줄뿐).
- **v3.18.12 화면 실검증 결과**(앞 절이 이 절로 미룬 것 — Chromium 1440 · 400 · Sonnet 2회(전체 · 재확인) + 메인 직접 1회 · 메인이 스크린샷 14장 재판독):
  통과 — 로그인 → 로그아웃 → 재로그인 5회 튕김 없음 · 원격 콘솔을 연 채 로그아웃 → 다른 계정 로그인 뒤 콘솔 창 0 · 이전 비밀번호 프레임 0 · 두 탭 계정 전환 · 로그인 화면 70초 401 0건 · 정상 28화면 × 2폭 콘솔 오류 0 · 가로 넘침 0 · 등록부 4종 배너 + 회복 · 설정 잠금 · 권한 초기화 뒤 잠금 해제.
  **메인이 스크린샷으로 확정해 머지 전에 고친 것 8건**: ① `authStopSummary`(SAN 스위치 · PDU · 베어메탈 스토리지 · vCenter 관리 · iDRAC)가 정지 기록 파일을 못 읽는 동안의 건너뜀(unread)까지 빨간 배너 'N대는 인증 실패로 주기 수집을 멈췄습니다 · 계정만 잠급니다' 로 말함(127이 남긴 소비처 — SAN 스위치 85대로 확인)
  ② SAN 스위치 등록 창의 저장 거절(409) 사유가 창 밖에만(128 F9 의 남은 자리) ③ SAN 머리 줄 · KPI 의 '등록된 … 없습니다'(128 F3 의 남은 자리) ④ 아이실론 '결과 메일' 칸에 긴 사유가 12줄 · 오른쪽 잘림(**메인이 넣은 `state-unreadable` 등재의 결함**) ⑤ CVP 등록부 배너가 설정 탭에만
  ⑥ SAN 등록 창 '수집 방식' 선택 칸이 옆 칸을 덮음 ⑦ CVP 설정 '수집 설정' 입력칸이 카드 밖으로(⑥ ⑦ 은 기존 배치 — 전역 `.input { min-width: 220px }` 이 열 폭보다 넓다) ⑧ 아이실론 칸 문구를 두 조각으로.
  결함 아님으로 판정: 한 번 읽은 등록부는 파일을 폴더로 바꿔도 배너가 없다(등록부는 첫 로드 뒤 메모리가 진실 — 다시 읽지 않는다) · 파일 복구 뒤 SAN 배너가 다음 수집 주기까지 남는다(스냅샷 표시) · 로그아웃 전후의 `/api/usage/track` 401(129 `expireSession` 이 새 세션을 끊지 않는다).
  보지 못한 것: 성능 측정 설정의 회복 뒤 저장 활성 · PDU 임계치 409 · 첨부 관리 · 게스트 조사 작업 · PDU/베어메탈 스토리지의 정지 배너(목에 정지 대상 없음).
- **메인 직접 수정(이 묶음)**: ① `docs/NETWORK-COMMS-FIREWALL.md` · `README.md` · `util/httpsServer.js` 주석의 낡은 '세션 토큰을 쿼리로' 문구(132가 범위 밖으로 남긴 것 — RDP 행의 '자격증명 쿼리 폴백' 도 이미 없는 동작이었다)
  ② 135 결정 D-d: `secretVault.secretsKeyMissing()` 을 읽는 곳이 0곳 — 키를 못 쓰는 동안(134부터는 기동 순간의 읽기 오류 한 번으로도 재시작까지) 비밀 저장 거절 · 복호 빈 값인데 콘솔 한 줄뿐 → 서비스 점검 한 행 '자격증명 암호화 키'(`secretsKeyRow` · `mainFix135`)
  ③ 아이실론 수집 상태 표가 1440px 에서 카드보다 넓어(1,237 > 1,122px) '지금'(수집 버튼) 열이 가로 스크롤 뒤에(기존 배치 — v3.18.12 검증에서 측정) → 칸 여백 · 첫 칸 줄바꿈으로 표 = 카드 폭(스크롤 0 · 메인 Chromium 측정).
- **v3.18.13 PR 첫 CI 실패(메인 수정)**: `audit2681a` 의 정리 훅(`rmTmpDirs` — 시험 575개 파일이 같은 한 줄)이 늦게 flush 되는 기록기(`idrac-sensor-cache.json` 지연 쓰기)와 겹쳐 ENOTEMPTY 를 던졌고,
  던진 after 훅이 **뒤의 after 훅(LDAP 흉내 서버 닫기)을 건너뛰게** 해 파일 전체가 120초 시한까지 멈췄다(node 22 — 훅 하나가 던지면 다음 훅이 돌지 않음을 따로 확인). 로컬 16병렬에서 1회 재현.
  → 공용 정리를 던지지 않고(try) ENOTEMPTY 를 재시도하게(`maxRetries: 5`) 579개 파일을 한 줄씩 바꾸고 `tmpCleanup3188` ④ 로 고정. 수정 뒤 24병렬 24/24 통과. 제품 코드 변경 없음 — '간헐' 이 아니라 정리 경합 + 훅 연쇄가 원인이었다.
  (정정 2026-12-22: 막은 것은 `try` 와 종료 때 한 번 더 지우기다 — node 22.23 의 `maxRetries` 는 지우는 동안 새로 생긴 파일로 난 ENOTEMPTY 를 풀지 못한다. 실측은 `docs/rules/common.md` '정리 훅은 던지지 않는다'.)
  (2026-12-22 이어서 — 시험 본문 · `finally` · 도우미의 맨 폴더 지우기 504곳 · 231개 파일을 **지우는 대상**으로 갈랐다: 임시 폴더 231곳 · 115개 파일은 감싸고(전수 227 + main 새 파일 1 + 반증 3), 되돌리기 · 초기화 · '없을 때' 시험 274곳은 맨 채 둠.
   늦은 최상위 await 가 있던 파일의 루트 `after` 훅: 14개 파일은 await 를 첫 시험 앞으로 올리고(훅은 원래 자리), 훅 22개(21개 파일)는 마지막 늦은 await 뒤로 옮김. `tmpCleanup3188` ⑥ · ③(전 파일 · 열린 서버)이 고정한다 — 판정기 변이 61/61(최종 판본 — 처음에 못 잡은 것은 사례를 더해 잡음 · '동치' 라며 뺐던 1건은 되살려 보니 판정의 사각이라 조건을 없앰) · 고친 파일 되돌리기 5/5(손으로 감싼 사각 2건은 예상대로 못 잡음).
   **반증 1인이 찾은 것**: ① 감싸면 안 되는 자리를 감싼 것 0(228곳이 순수 감싸기임을 차이로 확인하고, 뒤에 코드가 남은 70곳 중 파일 시스템 확인이 이어지는 8곳을 읽음) ② **내 수정이 만든 회귀 1건** — 처음에는 훅 36개를 전부 await 뒤로 옮겼는데, 그 await 가 던지면 닫는 훅이 등록 전이라 13개 파일이 시한까지 멈추고 원인 오류가 묻혔다
   ('최상위 await 가 던지면 프로세스가 바로 끝난다' 는 내 추정이 틀렸다 — 시험이 등록된 뒤면 node:test 가 거부를 잡는다). 13개 파일 모두 늦은 준비를 첫 시험 앞으로 올려 훅을 되돌렸다(2개는 처음에 '올릴 수 없다' 며 `unref()` 로 고쳤는데 재반증이 올려 보니 통과했다). 늦은 await 가 남은 파일의 늦은 await 전부에 같은 변이를 넣어 전부 '오류 문구와 함께 실패' 확인
   (그중 `rackR32fix1208` 은 수정 전부터 멈추던 꼴이라 여는 문장을 하나로 합침 · `bmUsageLoop6y` · `focusMonBench3121` 은 멈춤이 아니라 23초쯤 걸리는 느린 시험). ③ 판정기 사각 — 한 줄짜리 훅 · 형제 블록 · 나중에 불리는 화살표의 바깥 try 를 좁힘 ④ 맨 채 남은 임시 폴더 3곳 감쌈 ⑤ 수치 1건 정정(아래).
   **재반증(둘째 커밋)**: 높음 · 보통 0 · 낮음 5 — 좁힌 판정기가 만든 오탐(바로 불리는 콜백 · `assert.doesNotThrow(() => fs.rmSync(…))`) · '열린 서버' 의 다른 사각 · 고정 사례 없는 가지 4 · 근거 없는 '올릴 수 없다' · 서술 4건. 모두 고치거나 사각 목록에 적음.
   **3차 반증(셋째 수정분)**: 높음 · 보통 0 · 낮음 4 — 바로 위 완화가 만든 구멍 2(기다리지 않는 `then` 을 바깥 try 가 감싼 것으로 봄 · 단언 괄호 안 전부를 넘김) · 열린 서버의 즉시 부르는 함수식 1 · 서술 1. 고치고 사례 · 변이로 고정(판정기를 느슨하게 할 때마다 구멍이 생겼다 — 완화는 '넘기는 꼴을 좁게 적는다').
   최신 main 위로 올리자 그날 들어온 `focusMonBench3121` 에서 같은 꼴 2곳이 더 잡혀 함께 고침(맨 지우기 1 · 앞선 훅 1).
   **작업 방식 교훈**: 처음에 '`finally` · 시험 끝 = 전부 정리' 로 위치 기준 기계 수정을 계획했는데 전수로 읽으니 맨 `finally` 199곳 중 60곳이 설정 파일 되돌리기 · 초기화였다(정정: '198곳 중 75곳' 이라 적었던 수치는 틀렸다) — 감쌌으면 못 지운 폴더가 다음 시험을 엉뚱한 이유로 깨뜨렸다. 대량 기계 수정은 **적용 전에 남기는 쪽 목록을 사람이 읽는다**.
   **한 실패 꼴을 없애려고 코드를 옮길 때는 '옮긴 뒤 그 줄이 실패하면' 을 실제로 돌려 본다** — 훅 옮기기는 정상 실행 1,776건이 모두 통과했고 서버 전체 시험도 통과했다. 회귀는 '늦은 await 가 던질 때' 에만 드러났고, 추정으로 넘긴 그 가지를 반증이 실행해서 찾았다.)
- **작업 방식 교훈**: ① **문구 함수의 소비처 누락은 단위 테스트가 못 잡는다 — 그 상태를 만들어 브라우저로 본다.** 127 · 130 이 배지 10곳을 고치고도 목록 위 요약(`authStopSummary`)이 남아 있었고, Chromium 이 정지 기록 파일을 폴더로 바꿔 띄운 화면에서 '85대 인증 실패' 를 찾았다.
  ② **메인이 직접 넣은 수정도 화면을 본다** — `state-unreadable` 등재(④)는 웹 테스트가 통과했지만 좁은 표 칸에서 12줄로 쌓였다. 긴 서버 사유를 표 칸에 그대로 넣지 말 것(칸에는 짧게 · 전체는 표 위 한 번).
  ③ **기존 배치 결함도 스크린샷 판독에서 나온다**(⑥ ⑦ · 아이실론 표) — 그리드 칸 안의 `.input` 은 전역 min-width 220px 을 지워야 한다(`width:100% · minWidth:0 · boxSizing:border-box`).
  ④ **릴리스 대기 중에도 다음 묶음을 진행하려면 로컬 임시 브랜치** — 위험한 수정(132 · 134)을 앞 릴리스에 섞지 않고, 반증(135)이 그 위에서 돌고, 머지 뒤 main 에서 작업 브랜치를 다시 시작해 얹는다.
  ⑤ **스윕의 그물은 이름이다** — `settingsUnreadSweep112` 는 `…WriteRefusal` 을 내보내는 모듈만 봤다(`assertWritable` 로만 던지는 `usage/settings` · `pdu/thresholds` 가 빠져 있었다 — 133) · `readErrorSweep` 은 `readFileSync` 의 오류 코드만 봤다(`existsSync` 가드가 그 앞에 있었다 — 134).
  ⑥ 메인이 틀린 것(정정 기록): 릴리스 노트 초안의 '13곳'(세지 않고 적음 → '공용 읽기 + 모듈 12곳' 으로 고침) · 진행 메시지 시각 `[02:31]`(명령 출력 02:30 에 1분을 더해 적음 — 이후 출력값만).
- **전량 verify**(Sonnet · v3.18.12 때와 같은 에이전트 · 기준 `35e6f368` = 132~135 + 메인 수정 ① ② ③): 서버 11,145건(pass 11,144 · skip 1 · 실패 0 — 다른 테스트와 겹치지 않게 단독 14.8분) · 웹 eslint 오류 0 · vitest 6,942/6,942 ·
  빌드 성공 · uagmon 55 · pyportal 418 · 생성 문서 · third-party-notices 최신 · `npm audit --omit=dev` critical 0(수용 항목만) · NUL 0. v3.18.12 검증에서 간헐 실패했던 둘(`audit2731g4a` — 고침 · `wiki/markdown` — 부하)도 통과.
  그 뒤의 화면 수정 2건(아래)은 관련 테스트만 다시 돌렸다(웹 vitest 전량 6,947 · 웹 소스를 읽는 서버 스윕 2,023 · 전량 서버 테스트는 CI).
- **화면 실검증**(Chromium 1440 · 400 — 같은 Sonnet 에이전트 + 메인 직접 2회 · 메인이 스크린샷 5장 재판독): 기대대로 — SSH WS 주소 `…/ssh?wst=<hex>`(`token=` 없음) · 재시도마다 새 티켓 · RDP 발급 응답에 `ticket` · `wst` · 주소에 `token=` 없음 ·
  발급을 403 으로 막으면 WebSocket 0개 + '접속 티켓을 발급받지 못했습니다(forbidden)' · 사용 기록 수집 설정 배너 + 저장 잠금 · PDU 임계치 창 잠금 + 회복 · SAN 플로우의 등록부 문구 · 서비스 점검 '자격증명 암호화 키' 행 ·
  권한 파일 읽기 오류(viewer 는 대시보드만 · 안내 · 유효한 파일이 생기면 35초 안에 복귀 — 재시작 없음) · 아이실론 수집 상태 표 1440 가로 스크롤 0 · 정상 13화면 콘솔 오류 0 · 넘침 0 · CVP 설정 입력 넘침 0.
  **메인이 확정해 고친 것 2건**: ④ 400px 에서 원격 콘솔 창이 화면 밖(기본 x=140 · 폭 860 — '재시도' · 닫기를 누를 수 없었다 · 기존 배치 · `position:fixed` 라 가로 넘침 수치로는 안 잡힌다) → `remote/windowGeo.js`(640px 미만은 화면 전체 · 그 밖은 화면 안으로 당김 — 400 · 800 · 1440 측정)
  ⑤ 사용 기록 설정을 못 읽는 동안 집계 503 이 '서비스에 일시적으로 연결할 수 없습니다 · 5분 후 재시도' 로 보이고 읽기 오류에도 '손상본 보존' 이라고 말함 → 본문에 code + 읽기 오류 문구 · 웹 `serviceDownText` 가 `error` 칸의 `…Unreadable` 도 본다(같은 모양 13곳 · `mainFix135b`).
  결함 아님으로 판정: 권한 파일 자리의 폴더만 지워 **파일이 없는** 상태에서는 최소 권한이 유지된다(134 결정 — 읽기 오류 뒤의 '없음' 은 닫힌 채 · 재시작하면 첫 설치 판정).
  보지 못한 것: NSX 조회의 등록부 문구(목 모드는 등록부를 쓰지 않는다) · 관제 콘솔 스토리지 · iDRAC 상세 창 · viewer 가 실제 서버 403 을 받는 흐름 · 403 안내 5분 유지 · IpamCsv 409 · 400px 에서의 재시도 클릭(고친 뒤에는 버튼이 화면 안에 있음만 측정).
- **남긴 것(다음 점검 후보)**: 135 결정 3건(읽지 못한 비밀 파일이 있으면 새 키를 만들지 않기 · `loadUsers` 30초 재읽기 — 지금은 읽기 오류면 재시작까지 로그인 불가(134 이전부터) · ENOTDIR) · auth-secret / pyportal 세션 키가 영구히 못 읽히는 설치는 재시작마다 전원 재로그인(134 D3 의 대가) ·
  옛 화면 호환 `?token=` 제거(132 — `remoteSessionStatus().upgradeVia['legacy-query']` 가 0 으로 머무는지 본 뒤) · 다중 노드에서 인메모리 WS 티켓(추정) · `sw.js` 캐시 정리 · 비-내비게이션 HTML 폴백(132 — 브라우저 미검증) · ErrorBox 가 다시 마운트되면 403 안내가 5분 뒤 오류로(132 A3 의 남은 경우) ·
  실행성 GET 후보 161줄 중 서버를 따라간 것은 14선언(132) · postJson 409 미열람 약 166곳(128 · 133) · 비밀 스토어 4곳(alerts · bareos/edgeStore · credentialStore · guestScanScheduler)의 접속처 변경 승계 판정(133) · `existsSyncSweep134` left 3(`ipam/scanStore` 결과 · 이력 로더 · `pdu/thresholds thresholdsForEdge` · `secretVault` 봉인 흔적) ·
  `statSync … catch` 72줄 미열람 · 한 줄만 보고 분류한 42곳(134) · 못 읽는 동안 `peekAuthStop` 이 수집하지 않는 대상(엣지 위임)을 전부 '잠시 건너뜀' 으로 보임(표시만 — v3.18.12 검증에서 관찰) · 등록부 화면 버튼 잠금(128 D2) · '손상본 보존' 문구 11곳(128 D3) ·
  실제 권한 강하(EACCES)로는 134 를 돌리지 않았다(135 — ELOOP · 주입으로 대신) · 앞 절들의 '남긴 것'(runtime.json 손상 · 재해 복구 enforce 정책 · `/metrics vmware_vcenter_up` · 복원 분류 약 170개 · 127 D3~D6) · 실환경(실제 vCenter · Director · 엣지 · systemd · SELinux · 리버스 프록시) 미확인.

- **전체 점검 132회차(129회차가 남긴 것 — 원격 콘솔 WS · 실접속 GET · 403 안내) — 확정 3(높음 1 · 중간 1 · 낮음 1) · 추정 2 · 결정 1.**
  A1(높음 · 조건부) 원격 콘솔 WebSocket 이 세션 토큰을 주소 쿼리에 실었다(`/api/remote/ssh?token=` · RDP `token=` — 상위 프록시 로그 · 브라우저 기록). 1회용 단명 WS 티켓(`proxy/wsTicket.js` — 30초 · 1회 · 192비트 · 전체 500 · 계정당 20)으로 바꿨다:
  `POST /api/remote/ws-ticket`(RDP 는 rdp-ticket 응답의 `wst`)가 그 요청의 토큰을 묶고 주소에는 `wst=` 만, 게이트웨이는 `remoteUpgradeAuth` 하나로 티켓을 소비해 예전과 같은 판정을 탄다. 옛 `?token=` 은 한 판만 더 받는다(다음 판에서 제거). 포탈 자체는 upgrade URL 을 기록하지 않음을 확인.
  A2(중간) 실접속 GET 4종(relay-test · gpu-probe · inventory?refresh=1 · network-check — 5곳)이 20초 × 3회 재시도를 탔다 → 호출부 `{ timeoutMs, retries: 0 }` + 서버 `LIVE_GET_DENY` 와 웹 호출을 대조하는 스윕. 서버 소요는 코드 산수(실측 없음).
  A3(낮음) 403 화면을 5분 넘게 두면 접근 제어 안내가 '오류' 로 바뀜 → ErrorBox 가 찾은 정보를 붙든다(`holdHttpInfo`). 다시 마운트되는 경우는 남았다.
  남긴 것: `sw.js` 캐시 정리 · 비-내비게이션 HTML 폴백(코드로 확인 · 브라우저 미검증이라 보고만) · 실행성 GET 후보 161줄 중 서버를 따라간 것은 14선언 · docs/API.md 재생성 · NETWORK-COMMS-FIREWALL · README · httpsServer 주석의 낡은 `?token=` 문구.
  교훈: 변이에서 살아남은 검사는 '테스트가 약하다' 와 '검사가 동치다' 를 갈라 본다(이번 2건이 하나씩이었다) · 소스 모양을 고정한 옛 테스트가 있으면 그 모양 안에서 고친다(기대값 변경 0).
- **128회차 반증 + 남긴 후보(133회차 · `rebut133`)**: 확정 6(중간 3 · 낮음 3) · 추정 3 · 결정 1(구현). 반증은 실행으로 —
  A `inRetryWindow` 12곳 중 8곳을 수정 전 · 뒤 판본으로 같은 시계 순서에 돌려 정상 시계의 읽기 횟수가 같고(1,1,1,2,2,2,3,3,4) 뒤로 간 걸음마다 1회 · 닫는 쪽 3곳은 닫힌 채(기각) ·
  SAN 목록 응답 기억 · ETag 는 표지와 함께 바뀐다(기각 — 단 128 행동 테스트는 못 잡아 R2 로 고정) · `requireChanged` 호출부 17곳의 서버 정상 응답에 `ok:false` · `error` 없음(기각).
  반증에서 나온 것 R1: 패키지 저장소 설정 폼 잠금이 지금 조회의 표지만 봐서 ‘다시 확인’ 이 한 번 실패하면(조회 = null) 못 읽은 동안의 빈 폼 저장이 열렸다 → 폼을 채운 조회의 표지로(`pkgFormUnread`).
  128이 남긴 후보: E1 사용 기록 수집 설정(전 칸 저장 — 보관 730 → 180일 · 제외 계정 · 고지 문구 덮임) · E2 PDU 임계치 창(늘 전 키 — 덮인 키가 전부 엣지 배포 `_assigned`)이 못 읽은 동안의 기본값을 다시 읽힌 뒤 저장했다
  → 화면 잠금(`saveLockedByUnread` · `staleSeedLock`) + `…WriteRefusal` 내보내기로 분류표 등재(그물이 그 이름뿐이라 `assertWritable` 로만 던지는 모듈이 빠져 있었다). 주기 창은 바꾼 칸만 보내 기각.
  E4 SAN 플로우 · NSX 조회 · 관제 콘솔 스토리지가 못 읽은 동안 ‘등록된 … 없습니다’ → `registryMark` + `registryEmptyText` · C IpamCsv 검증(dryRun) · 스캔 대역 CSV 가 409 본문을 결과로 읽음(‘적용 — 에이전트 0곳’).
  E7 패키지 저장소 토큰은 **재현되지 않았다**(보내는 코드 없음 — 죽은 칸) → 결정으로 예방 구현(`packageTokenDropped` · 변이 5/5). 변이: 내 수정 19/19 · 128 테스트 표본 6/6.
  남긴 것: 화면은 브라우저로 보지 않았다 · A 4곳은 코드로만 · C 미매칭 16곳 + ‘판정 있음’ 약 150곳 미열람 · 비밀 스토어 4곳(alerts · bareos/edgeStore · credentialStore · guestScanScheduler) 승계 판정 미확인 · usage 503 문구의 ‘손상본 보존’.
- **134회차(공통 스윕 — `fs.existsSync` 로 '파일 없음' 을 가르는 로더 · 확정 31 · 높음 5 · 중간 18 · 낮음 8)**: existsSync 는 stat 이 어떤 이유로든 실패하면 false 라(폴더 탐색 권한 · EIO · ESTALE · ELOOP), 97 · 107 · 119회차의 '읽기 오류 ≠ 없음' 앞에서 이 가드로 거른 로더가 기본값 · 빈 목록 · 새 키로 떨어졌다. 150곳(88파일)을 전부 분류했다(남은 115곳은 `existsSyncSweep134` 표 — 새 existsSync 는 실패).
  높음: 권한 매트릭스가 최소 권한이 아니라 기본 매트릭스(operator 권한 13개 · 도구 거부 풀림 · 저장이 원본을 덮음) · users.json '없음' = 기본 관리자 시드(DEFAULT_ADMIN_PASSWORD 로 로그인 · 실계정 소실) · 세션 폐기 목록이 빈 채 열림 · 암호화 키를 새로 만들어 덮음 + 정책 plain · SSH 키 접속 중지 기록 소실.
  중간: auth-secret 덮음 · 수집 서버 등록부 `registryLoadError` 가 읽기 오류 표지를 지움 · 엣지 개별 토큰 빈 목록 캐시 · env 파일 한 줄로 덮음 · 서명 회수 목록 없이 검증 · 설정 로더 12곳(표지 없는 기본값) · vcenters.json '있는데 못 읽음' 판정 4곳.
  공용 판정 `util/fileMissing.js`(ENOENT 만 없음 — 121회차 `vcFileMissing` 을 올림) · 로더는 가드를 없애고 곧바로 읽어 오류 코드로 가른다. 결정(권장안): 권한 매트릭스는 읽기 오류 뒤 30초 간격 재읽기(읽혔을 때만 풀림).
  pyportal: `Path.exists()` 는 EACCES 를 올려 계정 파일은 닫혀 있었다(결함 아님) — 세션 서명 키를 읽기 오류에 새 키로 덮던 것 · `read_json_state` 가 예외를 내던 것 2건.
  남긴 것: `ipam/scanStore` 결과 · 이력 로더 · `pdu/thresholds thresholdsForEdge`(다른 회차 범위) · `statSync catch` 72줄 미열람 · 한 줄만 보고 분류한 42곳.
- **135회차(최종 반증 — 134 · 132 · 133 · 129 · 131 수정 · 확정 1 · 낮음 1 · 추정 3 · 결정 4)**: 가설 17개를 실행으로 판정했다 — 수정 코드의 결함 0건.
  실제 서버를 없는 설정 폴더로 띄운 41개 항목(초기 관리자 시드 · OTP 강제 등록 · 재기동 뒤 세션 유지 · 권한 저장 · 평문 → 암호화 전환 · 로그아웃 폐기)와 인증 끈 설치가 수정 전(`06c197f7`)과 같고, '없음' 의 정상 꼴(폴더 없음 · 끊긴 링크) · 파일 수준 오류 · 빈 파일도 같다 — 달라진 것은 stat 이 실패하는 경우(ELOOP · ENOTDIR)뿐이고 전부 닫는 쪽이다.
  닫힌 뒤의 고리는 없다: 권한 매트릭스 재읽기는 6만 호출에 디스크 1회 · 30초에 1회 · admin 은 전체 권한 유지, `sessionState` notBefore 는 한 번만 서서 로그인 뒤 연속 요청이 통과한다. 엣지 개별 토큰 파일을 못 읽으면 중앙 게이트는 503 `registryUnreadable`(전부 허용도 401 도 아님), 호스트 신뢰 키 파일은 `trust-unreadable` 거부, 수집 서버 등록부 표지는 위임 상태 정리 건너뜀 · 링크 보고 503 으로 이어진다(134 가 코드 읽기로 남긴 것을 실행).
  WS 티켓은 실제 WebSocket 으로 무효 9가지(빈 값 · 첫 값이 무효인 중복 · 긴 값 · `token=` 동시 · 재사용 · 없음)가 401 이고 로그아웃이 티켓 연결을 4401 로 닫는다. `expireSession` 은 다른 탭이 먼저 지운 뒤의 401 을 무시하지만 다음 요청 한 번에 로그아웃한다. pyportal 예약은 느린 본문에 잡히지 않고 정상 동시 로그인 8건까지 받는다.
  확정 F1(낮음): 134 분류표가 `secretVault` 봉인 흔적 찾기를 loader-safe 로 적었으나, 키가 정말 없고 봉인된 비밀 파일만 읽지 못하면 새 키를 만든다(수정 전후 같음 — 재현) → left 로 정정(11 · 3), 코드는 결정 대기.
  결정(적기만): 읽지 못한 비밀 파일을 새 키 생성의 금지 사유로(`_keyMissing` 은 세우지 않고) · `loadUsers` 30초 재읽기 · ENOTDIR 은 지금대로 읽기 오류 · `secretsKeyMissing()` 을 설정 상태에(읽는 곳 0).
  남긴 것: 실제 권한 강하(EACCES) · Chromium · 전량 테스트 미실행 · 다중 노드에서 인메모리 WS 티켓 · 133/131/129 의 과제 밖 부분 미열람.

## 새 코드 점검 — 136~145회차(2026-11-19 · 사용자 '지금 버전 최신 소스 분석해서 버그 찾아줘' · 범위 '새 코드 우선'(v3.18.13 `db4421e6` 이후 ~ main v3.28.0 `3f9cdd82` — 커밋 109개 · 소스 약 14,000줄) · 처리 '고치되 릴리스는 보류' · 검증 '① 전체 검증'(모든 수정 변이 + 영역마다 반증 1))

- 진행: 영역 5개를 병렬로(136 WinRM NTLMv2 · WS-Man · 서버 정보 / 137 SSH 공용 접속 · 온보딩 키 · bmstor 등록부 · 서버 접속 화면 / 138 스냅샷 이력 snaphist / 139 VM · 호스트 인사이트 서버 + 작은 서버 변경 / 140 웹 인사이트 화면),
  영역마다 반증 1회(141 ← 137 · 142 ← 136 · 143 ← 138 · 144 ← 139 · 145 ← 140). 에이전트마다 worktree · 커밋 1개 → 메인이 diff 를 읽고 cherry-pick → 관련 테스트 → 생성 문서 → push. 릴리스 없음(다른 세션의 v3.28.0 게시 대기).
- **확정 31(높음 0 · 중간 12 · 낮음 19) + 메인 직접 수정 3**: 영역 16(중간 8 · 낮음 8) · 반증 15(중간 4 · 낮음 11). 반증 5회 모두 앞 회차 수정 자체는 섰다(되돌린 수정 0) —
  반증에서 나온 것은 앞 회차가 덜 고친 자리 · 같은 꼴의 다른 소비처 · 앞 회차 '추정' 의 확정이다.
- **136(3 · 중간 1 · 낮음 2)**: R136-1 `winrm/wsman.js parseReceive` 의 `Stream\s+[^>]{0,300}` 겹침 — 공백 640KB 응답 하나에 0.33~0.38초 블로킹(비밀번호 없이 상대 서버가 유발 · Receive 마다) → `\s` · 1.1ms ·
  R136-2 채널 바인딩을 만들 수 없는 인증서(Ed25519 등)를 '장비 신뢰 승인' 으로 안내 → `WINRM_CBT_REASON` · R136-3 웹 결과 코드 문구 표에 `tls` 없음. NTLM 은 MS-NLMP 4.2.4 시험 벡터 일치 · Type 2 퍼징 20만 건 이상 없음.
- **142 반증(1 · 낮음)**: R142-1 태그 안 `[^>]` 가 '<' 도 받아 시작점이 조밀한 응답 640KB 28~134ms(정상의 3.3~12.8배) → `[^<>]` · WSManFault 를 태그 시작에 묶음 · 정상 응답 12,000건 차분 0.
  결정: E1 PowerShell 5.1 `ConvertTo-Json` 배열 `{value,Count}` 감싸기 방어 구현(`serverinfo/profiles.js psWrapped` — 공개 소스 근거 · **실 Windows 미확인**) · E2 NTOWFv2 대문자화(ß — MS 문서 근거 없음) · E3 SPN · E4 HOST_RE 는 고치지 않음.
- **137(3 · 중간 2 · 낮음 1)**: A1 `bmusage/onboard/refs.withResolvedAuth` 가 해석 '자격 없음'(승인만 · 지정 없음 / 비밀번호 고정인데 계정 비밀번호 없음)을 authError 없이 넘겨 폴러가 매 주기 root + 빈 비밀번호로 로그인(가짜 sshd 재현) → `no-cred` ·
  A2 `sshaccess/accountGate` 가 성공했던 판은 결과를 보지 않아 AD 비밀번호가 바뀌면 한 주기에 서버 수만큼 틀린 비밀번호(6대 → 6회) → 거부를 보면 그 자리에서 정지 · A3 `verifyAccount` 가 키 로그인으로도 비밀번호 거부 정지를 풂 → 비밀번호 확인일 때만.
- **141 반증(3 · 중간 1 · 낮음 2)**: B1 승인 뒤 OS · 법인 · 주소가 바뀌어 효력을 잃은 승인 서버가 '예전 항목' 갈래로 root + 빈 비밀번호 → `inherit-stale` · B3 새 비밀번호 저장 전 확인이 서버 법인만 봐 다른 법인 계정 비밀번호가 그 법인 긴급 중지 중에도 나감 → 계정 법인도 ·
  B4 승인만 있는 서버에 '승인 모두 없음' 문구. **D3 구현(동작 변경 — 사용자 확인 대상)**: 잠든 승인이 OS 등이 되돌아오면 OTP 없이 살아나 그사이 바뀐 지정 계정 비밀번호가 나감(4단계 재현) → `bmstor/registry.settleInherit`(효력을 잃는 쓰기에서 승인 키를 비움 — 다시 소유자 + OTP).
  v3.24 `serverAccess324` ② '같은 주소 · OS 로 돌아오면 승인 그대로' 의 의도를 뒤집는다(단언 2개 변경 · 되돌리기 쉬운 hunk).
- **138(4 · 중간 3 · 낮음 1)**: N138-1 7일 변화가 지금 못 읽은 vCenter 의 7일 전 VM 을 '스냅샷 다 지운 VM' 으로 셈 → `readableVcenterIds` · N138-2 그 vCenter 만 가진 법인 카드가 '0대 · 스냅샷 없음' · 요약에서 말없이 빠짐 → `vcReadIssue` 하나 + 화면 '못 읽음 · —' ·
  N138-4 health '스냅샷 이력 기록' 행이 하루 1회 기록 시각만 봐 기록 30분 뒤부터 거짓 '주의' → `lastRun` · `intervalMs` · `warn` · N138-3 문서. 실측(28 vCenter · 5,852 VM · 400일 · 41만 행): 하루치 기록 55~67ms(트랜잭션) · 추이 90일 14ms · prune 3.5초(청크 양보).
- **143 반증(7 · 중간 3 · 낮음 4)**: N143-2 138 의 warn 이 이 틱만 봐 기록 실패 뒤 다시 시도 간격(10분) 중 9분은 '정상' → 마지막 기록 시도(lastResult)의 실패도 ·
  N143-3 `vmtrack` 상태도 슬롯 기록(하루 2번)만 봐 12시간 중 약 11.5시간 거짓 '주의' · 재시작 뒤 '한 번도 돌지 않았습니다' → `vmtrackTick()` · `lastTick` · `lastRun` · `intervalMs` ·
  N143-6 법인을 고르면 그림은 법인 줄인데 수치 · '빠진 날' 은 전체 줄 · 점검중으로 뺀 vCenter(`excluded`)를 말하지 않은 부분 합 → `snapText.trendOf` 하나 · N143-1 점검중 캐시 vCenter 를 '빠졌습니다' 로 셈 → `unreadSumText`(빠짐 · 직전 값으로 셈 구분) ·
  N143-7 카드 한 줄 말줄임이 '못 읽음' 을 숨김(Chromium 에서 찾음) · N143-4 400일 추이 100~118ms 동기(O(vCenter × 행)) → 한 번 훑기 · N143-5 DST 시간대(Europe/Warsaw)에서 날짜 키가 빠지거나 두 번 → `dayKeyAgo` 달력 계산(엣지에서도 도는 폴러).
- **139(3 · 중간 2 · 낮음 1)**: R1 `rebootsOf` 가 `analyzeReboots` 의 화면 상한(500행)으로 잘린 행으로 판정 — 500대를 넘으면 잘린 호스트가 '재부팅 없음'(620대 재현) → 250대 조각 ·
  R2 `/hosts/insight` 가 로그 DB 를 못 읽으면 '0 · 모름 0' → `reboots30d: null` · `rebootsUnreadable` · R3(결정 → 구현) 점검중 vCenter 줄이 `stale:false` 라 옛 값이 지금 합에 들어감 → `notCurrentOf(unreadVcenterReasons)`.
  성능 실측(28 vCenter · 658 호스트 · 5,850 VM): vmInsightOf 5.7~25.4ms · hostInsightOf 6.6~15.1ms · O(n²) 없음 · 캐시 범위 누수 없음.
- **144 반증(2 · 낮음)**: F1 `/hosts/checks` 가 로그 DB 를 못 읽으면 5일 전 부팅 호스트를 '30일 내 없음' → `rebootsUnreadOf` · F2 139 R2 가 기간 밖 부팅까지 '모름'(5대 중 5 → 맞는 값 3).
  **메인 수정**: 호스트 엑셀(`routes/api/hostExport.js`)도 같은 두 결함(못 읽으면 모순 문장 · 500대 상한) → `hostcfg/reboots.rebootVerdictsByHost` 하나로 엑셀 · checks · insight 를 모음(`mainNew144` — 엑셀 수정 전 실패 확인).
  `hostcfg/reboots.js` 는 import 없는 파일로 둔다(`rebut144` 가 data: URL 로 수정본을 import 한다).
- **140(3 · 낮음 3)**: N140-1 VM 분석이 `/hosts/corp` 를 `inv.hosts` 권한 없이 불러 403 → `can('inv.hosts')` · N140-2 데이터스토어 패널 오류 출처 뒤바뀜 · N140-3 추이 · 꺼진 VM 패널이 다시 받기 실패를 숨김. 순수 계산(insightCore · treemap · tilePack)은 결측 32종 · 무작위 3,000회 위반 0.
- **145 반증(2 · 낮음)**: N145-1 두 도구를 합친 패널(꺼진 VM · VM 수 추이 · 데이터스토어)의 '다시 받기에 실패 — 아래는 받은 시각 X 값' 의 X 가 성공한 도구의 새 시각(옛 값을 방금 받은 값이라고 말함) → `toolSumText.staleOf` 하나 ·
  N145-2 분석 지도 안내의 셈이 오래된(stale) 법인 칸까지 셈(139 R3 뒤 점검중도 stale) → 세지 않고 따로 밝힘 · VM 문장 '90% 를 넘는' → 셈(≥)과 같은 '90% 이상인'.
- **메인 직접 수정**: ① 호스트 엑셀 재부팅 판정 두 결함(위 144) ② `bmOnboard7bKeys` 선형 시험이 6병렬에서 한 번 잰 비율로 1회 실패(단독 3/3) → 5회 교대 측정의 최솟값 비교(제품 변경 없음) ③ 개선 후보 목록 `docs/design/vm-insight/IMPROVEMENTS-dbg3221.md` #6 · #14 정정.
- **결정 — 사용자 판단 대상(141 D3 만 구현)**: 141 D3(위 — 되돌릴지) · 141 D1 성공했던 판은 탐침을 기다리지 않아 AD 변경 직후 이미 떠난 동시 접속 수만큼 틀린 비밀번호(동시 8 → 8회 재현 · 첫 주기 최대 약 36회는 추정) ·
  141 D2 비밀번호 · 키 없는 예전 항목(엣지 위임 포함)의 root + 빈 비밀번호 시도를 남길지('무비번 SSH' 를 쓰는 현장 확인 뒤) · 143 D1(138 결정) REST 폴백이 계속되는 vCenter 하나가 범위 전체 추이를 매일 비게 함(문구만 고침 — 추이에서 뺄지는 정책) ·
  144 D1 분석 화면(점검중 법인을 합에서 뺌)과 Overview 의 수가 다름 · 145 K1 Hypervisor 지도 '90 이상 빨강' ↔ 서버 과부하 · N+1 판정 '90 초과'(권장: 지도를 '초과' 로 — 정확히 90 인 클러스터로 재현).
- **전량 verify**(Sonnet · 기준 `91358b00` = 136~145 + 메인 수정): 서버 11,319건(pass 11,318 · skip 1 · 실패 0 — 단독 17.6분) · 웹 eslint 오류 0 · vitest 644파일 7,362/7,362 · 빌드 성공 ·
  uagmon 55/55 · pyportal 418/418(둘 다 이번 변경 없음 · 메인이 직접 실행) · 생성 문서 5종 · third-party-notices 최신 · `npm audit --omit=dev` critical 0(수용 항목만) · NUL 0. 회차마다 관련 테스트 + 변이(수정 전 판본에서 새 시험 실패)를 먼저 거쳤다.
- **화면 실검증**(Chromium 1440 · 400 — Sonnet 통합 1회(HEAD `91358b00`) + 회차 에이전트 140 · 143 · 145 의 A/B · 메인이 스크린샷 6장 재판독): 목 서버 A(정상) · B(vCenter 하나 unreachable · 하나 점검중 — 저장소 코드 무변경 주입) ×
  스냅샷 · VM 분석 · Hypervisor 분석 · 서버 정보 · 서버 접속(공통 계정) — pageerror 0 · console error 0 · 가로 넘침 0. B 의 요약 '지금 값을 못 읽은 vCenter 2곳(1곳은 빠졌고 1곳은 직전 값으로 셌습니다)' · 못 읽은 법인 카드 '못 읽음 · —' ·
  일부만 못 읽은 카드 아래 줄이 '지금 값을 못 읽은 vCenter 1곳 · …' 로 시작 · 점검중 법인 추이 '점검중 · 비활성 vCenter 뿐이라 합을 그리지 않았습니다' · 분석 화면 '오래됨 1곳 … 값 모름 1곳 …' · 재부팅 타일 '최근 30일 · 모름 2대' · 다시 받기 실패 안내의 받은 시각 = 실패한 도구의 시각.
  관찰(고치지 않음): 400px 에서 스냅샷 법인 카드가 정상 상태에서도 이름 · 크기 줄이 말줄임(카드 2열 · 폭 140px) — 시안(`docs/design/snapshots/` '좁은 화면 카드 2열')대로라 결함으로 보지 않았다.
  보지 못한 것: 137 의 키 로그인 확인 결과 문구 · 136 의 `tls` 칩(목 데이터에 그 상태가 없음 — 시험으로만) · 140 N140-1(인증 끈 목 서버는 `can()` 이 늘 참).
- **남긴 것**: 실 Windows(PowerShell 5.1 · 채널 바인딩) · 실 SSH 서버 · AD · 실 vCenter 미확인(가짜 sshd · 목 서버 · 주입으로 대신) · 143 이 남긴 것(점검중 캐시를 요약에 넣는 정책 · '○○ 법인 법인' 문구) · 위 결정 6건 ·
  점검 범위는 v3.18.13 이후 새 코드뿐(그 전 코드는 106~135회차) · 140 N140-1 은 인증 끈 목 서버에서 `can()` 이 늘 참이라 화면으로 재현하지 못했다(시험으로만).
- **작업 방식 교훈**: ① 반증은 '같은 꼴의 다른 소비처' 를 찾는 데 가장 쓸모가 있었다 — 144 가 `/hosts/checks` 를, 메인이 같은 꼴의 엑셀을 찾았다(판정을 함수 하나로 모으면 다음 소비처가 그물에 걸린다).
  ② 폴러 상태 함수는 '마지막 성공 시각' 이 아니라 '마지막 틱 · 주기 · 마지막 시도 결과' 를 내야 health 가 거짓 '주의' 도 거짓 '정상' 도 내지 않는다(138 이 고치고 143 이 다시 고침 — 처음 고친 판은 틱만 봐 실패를 덮었다).
  ③ 두 도구를 합치는 화면은 값 · 실패 · 받은 시각을 도구마다 따로 들고 가야 한다(145). ④ 외부 XML 정규식의 `[^>]` 는 '<' 를 받아 태그 경계를 넘는다 — `[^<>]`(142).
  ⑤ 진행 메시지 시각을 명령 출력 없이 어림해 적은 일이 한 번 있었다(`[20:21]` — 실제 20:15 · 대화에서 정정).

## 결정 반영 — 146~151회차(2026-11-20 · 사용자 'CI 지켜보고 결정은 권장안대로 반영해줘' · 136~145회차가 남긴 결정 · 검증은 앞 요청의 '① 전체 검증' 을 이어 적용)

- 진행: 결정 구현 3회(146 SSH 자격증명 · 147 스냅샷 추이 · 148 분석 화면) + 반증 3회(149 ← 147 · 150 ← 148 · 151 ← 146). 141 D3 은 136~145 에서 이미 구현(유지) · 142 E2~E4 는 권장안이 '고치지 않음'.
- **146(141 D1 · D2 — 확정 2 · 중간 2)**: D1 `sshaccess/accountGate.js` — 성공했던 비밀번호 판은 끝까지 탐침을 건너뛰어 AD 비밀번호가 바뀐 직후 동시 접속 수만큼 틀린 비밀번호(재현 8 → 8회)
  → 성공했던 판에 유효 시간 2분(`OK_TTL_MS` — 탐침의 로그인 성공 시각부터 · 탐침 성공으로만 새로 연다 · 시계가 뒤로 가면 지난 것) · 지나면 다음 접속 하나가 탐침, 나머지는 그 **로그인** 결과를 기다린다
  (run 이 받는 `authed()` — collectServer · collectOsUsage · readServer 가 로그인 직후 부름 — 없으면 명령 시간까지 기다렸다: 동시 8 · 로그인 300ms + 명령 500ms 에서 다시 탐침 1,103ms(authed 없으면 1,602ms) · 유효 시간 안 802ms 그대로 · 수정 뒤 틀린 비밀번호 1회).
  다시 탐침이 연달아 3번(`OTHER_MAX`) 판정을 못 내면 한 유효 시간 동안 예전처럼 함께 보낸다(망 장애 때 서버 수만큼 차례로 기다리지 않게 · 거부는 여전히 듣는다).
  D2 — 키 · 비밀번호 · 승인이 없는 예전 항목(엣지 위임 포함)의 root + 빈 비밀번호 시도를 없앰: `refs.withResolvedAuth` no-cred(`NO_CRED_LEGACY_ERROR`) · bm-storage 폴러가 자격 없는 엣지 위임 서버를 잡 · PUSH 에서 뺌(`NO_CRED_EDGE_ERROR`) ·
  엣지에서 실제로 거는 `collectServer` · `collectOsUsage` 도 방어 · 웹 `bmCollectText` 조치 문구. 기존 시험 기대값 변경: `rebut141` ① · `serverAccess324` ②(의도 변경) · ⑩ · `audit2613g` · `bmPerf2921`(소스 정규식). 변이 18/18.
- **147(143 D1 — 확정 4 · 중간 1 · 낮음 3)**: REST 수집 vCenter(`no-snap`) 하나가 범위에 있으면 전체 추이가 기록 시작부터 매일 null → `history.excludeKindOf`(점검중 · 비활성 = maint · no-snap = rest) 하나를 추이 · 빠진 날(gaps)이 같이 쓰고 `excludedRest` 를 싣는다.
  판정은 읽을 때라 이미 기록된 no-snap 날에도 적용(업그레이드 뒤 그 기간이 null → 'REST 를 뺀 합(띠)' — 138 전에 엣지 위임 REST 가 'partial' 로 적힌 날은 진짜 partial 과 못 갈라 빠진 날로 남는다).
  화면: 뺀 날을 그림 아래 주황 띠 · 사유 문구(`excludedWhyText` — 그 날들에 있던 사유만) · '뺀 vCenter 뿐이라 합이 없는 날 N일' · '빼고 더한 날' 을 지표 값이 있는 날로 셈. 루트 규칙 '부분 합은 추이에 적재하지 않는다' 와의 관계: DB 는 vCenter 별 하루치만 쌓고 합은 읽을 때 만들며, 막는 것은 무엇이 빠졌는지 모르는 합(일시 실패 · partial — 여전히 null)이다.
- **149 반증(147 — 확정 3 · 낮음 3)**: 서버 판정은 깨지지 않음(no-snap 출처 288 조합 전수 = REST 수집뿐 · 소비처는 SnapshotTool 하나 · 400일 × 30 vCenter 44~49ms 그대로).
  화면: D149-1 REST 전용 법인에 빠진 날이 하루라도 있으면(오늘 기록 전 — 매일 새벽) '기록한 날마다 못 읽은 vCenter 가 있어' 로 단정 → 사유별 날 수 · D149-2 '처음 → 마지막' 이 뺀 합이어도 표시 없음 → '(일부 vCenter 를 뺀 합)' ·
  D149-3 크기를 못 읽은 날(빗금) 설명 없음 · 모든 날이면 '아직 기록이 없습니다'(v3.27.0 부터) → `snapText.trendCaption` 하나. Chromium A/B/C 1440 · 400 오류 0 · 넘침 0. 변이 13/13.
- **148(145 K1 · 144 D1 — 확정 2 · 낮음 2)**: K1 공용 `treemap.fillStep` 에 경계 종류 `critOp`('gte' 처음값 · 'gt') · `critWord` — Hypervisor `fillDefs` 넷만 'gt'(범례 '90% 초과(경고)' · 안내 '초과인 칸만') · VM 지도는 '이상' 그대로(서버 OVERLOAD_BIN ≥).
  D1 `insightCore.staleScopeText` — `notCurrent:'maintenance'` 만 '점검중 N곳', 그 밖(값 늦음 · 사유 없음 · 모르는 값)은 '값 늦음'(단정 금지) · 숫자 정책 · 서버 판정 그대로. 기존 기대값: `hostInsight3220` · `rebut145insight`. 변이 12/12 · Chromium A/B.
- **150 반증(148 — 확정 0)**: 서버 `hostInsightOf` 로 만든 클러스터 7개(90 · 91 · 89 · 999 · 전부 끊김 · 반올림)에서 빨강 칸 = 서버 판정 7/7 · 다른 화면 영향 없음(fillStep 호출부 셋) · 칸 · 묶음 · 셈 · 범례가 같은 fill.
  남긴 시험 공백(묶음 칸만 '이상' 으로 바꾸는 변이가 219건에서 생존 — 묶음은 잰 폭으로만 생겨 서버 렌더로 못 만든다) → 메인이 소스 대조로 고정(`decide148host` — fillStep 둘째 인자 = fill · 변이 실패 확인).
- **151 반증(146 — 확정 2 · 중간 1 · 낮음 1)**: 146 의 D1 핵심 · D2 는 실행으로 깨지지 않음(withSsh 는 'ready' 뒤에만 콜백 → authed 는 인증 뒤 · 두 번 · 예외 뒤 · 로그인 뒤 거부 · 판 교체 · 매달림 · 시계 점프 · 키 · 공통 계정 · 엣지 경로 그대로 · no-cred 문구는 인증 정지 정규식에 안 걸림).
  R1(중간): 146 이 권장안 밖에서 더한 완화가 횟수(3)만 봐, 빨리 끝나는 실패(접속 거부 · 호스트키 — 폐기 · 재설치 서버) 셋만 등록부 앞에 있어도 매 다시 탐침마다 완화 → 비밀번호 회전 뒤 동시 수만큼 틀린 비밀번호(동시 8 시험 5회 · 실제 bm-storage 주기 4회 · bm-usage 최대 31회는 코드 근거)
  → 판정을 못 낸 탐침들의 대기 합이 `OTHER_MIN_MS`(60초) 이상일 때만 완화(망 장애의 느린 실패만) · 두 경우 1회. R2(낮음): `bmusage/snapshot/run.js` 진단 스냅샷이 `singlePasswordAttempt` 없이 접속해 거부되면 keyboard-interactive 로 같은 비밀번호를 한 번 더(2회 재현) → 1회.
  새 결정(구현 안 함 · 범위 밖): 시한으로 끝나는 느린 죽은 서버가 줄 앞에 넷 이상이면 여전히 완화 → 근본 해법은 접속 · 키 교환은 동시로 두고 비밀번호를 보내기 직전(`proxy/sshExec.js` authHandler)에만 줄 세우기. 변이 5/5.
- **전량 verify**(Sonnet · 기준 `6426d1e2` = 146 · 147 · 148 · 149 · 150 보강 — 151 전): 서버 11,350건(pass 11,349 · skip 1 · 실패 0 — 단독 16.3분) · 웹 eslint 오류 0 · vitest 652파일 7,416/7,416 · 빌드 성공 · uagmon 55 · pyportal 418 ·
  `npm audit --omit=dev` critical 0(수용 항목만) · NUL 0 · 생성 문서는 common-doc 하나가 어긋나 있었고(149 의 새 내보내기) 151 뒤 재생성 커밋에서 맞췄다. 151 수정은 관련 서버 시험 26파일 234/234 + PR CI 로 확인.
- **화면 실검증**: 회차 에이전트가 1440 · 400 A/B(148 · 150 · 149 — 스냅샷 A/B/C) · 메인이 스크린샷 4장 재판독(Hypervisor 지도 범례 '90% 초과(경고)' · 안내 '1칸' · 범위 안내 '점검중 1곳 · 값 늦음 1곳' · REST 전용 법인 사유별 날 수 · 400px '(일부 vCenter 를 뺀 합)' + 띠).
  보지 못한 것: 146 의 웹 문구(베어메탈 사용률 › 수집 건강 '실패 사유 · 조치' 의 '접속 자격 없음' — 목 데이터에 그 상태가 없다 · vitest 로만).
- **남긴 것**: 146 — 유효 시간 2분 안에 비밀번호가 바뀌면 그때 진행 중인 동시 접속 수만큼은 여전히 틀린 비밀번호(설계 한계) · 처음 판의 순차 대기(기동 직후 망 장애면 서버 수 × 15초) · WinRM 경로는 authed 를 부르지 않음 · 집중 모니터링은 탐침 밖(141 E2) · bm-usage 실제 주기 · 엣지 워커 종단 시험 없음.
  147 · 149 — 법인 카드 범례 '빗금 = 빠진 날' 이 REST 만 있는 날 · 기록 시작 전 날도 그림(범례 낱말은 정책) · E147-1 설명의 '빠진 날' 은 기록 전 오늘도 세고 빠진 날 목록은 세지 않음. 148 — 히스토그램 90–100 칸(서버 칸 나누기) · 칸 툴팁은 사유를 말하지 않음.
- **작업 방식 교훈**: ① 권장안을 그대로 옮겨도 '대기 = 로그인 1회' 같은 전제가 코드에서 성립하는지 실측해야 한다(146 — 기다리는 쪽이 명령 시간까지 기다렸다 → authed()).
  ② 서버 판정을 바꾸면 화면 문구가 단정하는 자리가 새로 생긴다 — 147 의 서버 판정은 맞았지만 같은 화면의 설명 세 줄이 틀렸다(149). ③ 진행 메시지 시각을 어림해 적는 실수가 이 묶음에서도 한 번 더 있었다(`[05:55]` — 대화에서 정정).
## 전체 소스 점검(Fable) — 152~162회차(2026-11-20 · 사용자 '다시 한번 더 버그 점검 fable 모델 사용' · 범위 '2.0 부터 모든 소스 분석'(= 저장소 전체 약 56만 줄) · 5축 × 반증 1 + 최종 반증 1 · 검증 '① 전체 검증' · 머지 · 릴리스 보류(앞 선택 유지) · main v3.30.3 기준)

- 진행: main v3.30.3 을 브랜치에 합친 뒤(충돌 5곳 — 코드는 `sshaccess/service.js` 1곳) 전체 소스를 5축으로 나눠 Fable 에이전트가 병렬 점검(152 인증 · 권한 · 라우트 틀 · 원격 실행 · pyportal · uagmon / 153 수집 · 인벤토리 · 지표 · 이력 DB · util /
  154 중앙 ↔ 엣지 · 업그레이드 · 백업/복원 · 감시 도구 / 155 장비 · 스토리지 · 백업 도구 · IP 관리 / 156 웹 화면 전체), 축마다 반증 1회(157 ~ 161 — 앞 회차 수정 반증 + 그 축에서 못 읽은 곳 이어 읽기), 반증 회차가 넣은 위험한 수정의 최종 반증 1회(162).
  각 축의 우선순위: ① v3.29.0 ~ v3.30.3 새 코드(이 점검 계열이 처음 봄) ② audits.md 가 남긴 후보 ③ 위험 경로 ④ 새 눈의 공통 스윕(상속 키 · 청크 디코딩 · zip/xlsx 해석 차이 · 쓰기 응답 연쇄 꼴 등).
- **확정 64(높음 9 · 중간 15 · 낮음 40) + 메인 직접 수정 4**: 1차 5축 25(높음 3 · 중간 6 · 낮음 16) · 반증 5회 30(높음 6 · 중간 6 · 낮음 18) · 최종 반증 9(중간 3 · 낮음 6).
  높음은 모두 인증된 계정 전제다 — 엑셀 가져오기 사전 점검 우회 8건(154 Z1 ~ Z3 · 159 X1 ~ X5 — operator 이상 · 6KB 파일로 프로세스 중단) · 중계 서버 배포 시험의 셸 주입 1건(157 B5 — 범위 관리자).
- **읽은 범위는 좁다(정직 기록)**: 축마다 줄 단위로 읽은 것은 새 코드 diff 와 파일 10 ~ 30개다(회차 보고서의 '읽은 곳 · 못 읽은 곳' 표). 끝까지 못 읽은 큰 덩어리 —
  1축 `security/` 대부분 · `store.js` · `alerts.js` 엔진 · pyportal · uagmon 대부분 / 2축 `insights/`(11k) · `loganalysis/` · `logs/poller` · `vmseries/` · `soapClient` 대부분 · `collector/` 대부분 / 3축 upgrade 서명 · manager · edgeSync · 다운그레이드 · `stagedRestore` reconcile · install.sh · 워크플로 본문 · agent/central 대부분 · svcmon · focusmon 수집 산수 /
  4축 bareos 대부분(service · registry · groups · manage · install) · veeam/run 대부분 · 수집기 파서 대부분(fosParse · unitySsh · powermax · cvp · redfish) · ipam ledger · vmdns · dirusage / 5축 `views/tools/` 12만 줄의 대부분 · 이슈 · 게시판 · 위키 본문 · 관제 콘솔 페이지 · sidebar.
  '전체 소스' 를 한 번에 통독한 것이 아니다 — 다음 묶음의 범위는 이 목록으로 정한다.
- **152회차 1축(인증 · 권한 · 라우트 틀 · 원격 실행 · 자격증명 · `full152`)**: 확정 5(중간 2 · 낮음 3) · 추정 2 · 결정 3(적기만). v3.30 서버 명령 실행을 실행으로 깨 봄 + 라우트 등록 1,618건 스윕 + 새 눈 스윕 ‘청크마다 toString’.
  A1 `servercmd/presets` /net 거절이 앞머리 비교라 `//net/…` · `/./net/…` · `/proc/self/root/net/…` 통과 → 빈 조각 · `.` 조각을 걷은 첫 조각 + /proc 의 root · cwd 거절.
  A2 `proxy/sshExec exec` · A5 `rma/exec runCommand` 가 출력을 청크마다 toString — 한글이 청크 경계(SSH 32KB · 파이프 64KB)에서 U+FFFD(실측: 폴더 2만 줄에서 SSH 18줄 · RMA 9줄 — 아이실론 · 폴더 사용량이 없는 이름을 기록 · 서버 명령 출력) → StringDecoder(WinRM 은 원래 다 모은 뒤 풀었다).
  A3 코어가 stderr 앞 2,000자만 남겨 끝의 끝 코드 표지가 잘림(시한 124 가 ‘실행됨 · 끝 코드 모름’) → 계획 `stderrMax`. A4 `ids: [{"toString":1}]` 500 → `batch.batchIdOf`(글자 아닌 것은 빼지 않고 404).
  게이트 스윕 결함 0(상태 변경 779 · 본문 스윕 1,490). 변이 19/19 · 관련 시험 통과 수는 보고서. 남긴 것: /api 전역 강제 변환 함정(D1 — 이 축 13곳+) · execCapture/execAnswered 디코딩(D3) · 계정명 `__proto__`(E1) · WinRM 시한 뒤 셸 정리 없음(E2 — Windows 미확인) · 500 본문 원문 170곳 · sshExec authHandler 줄 세우기(151 결정 — 미구현).
  교훈: 장비 출력이 ASCII 라는 전제는 폴더 · 파일 이름이 실리는 순간 깨진다 — 바이트를 글자로 바꾸는 자리는 ‘다 모은 뒤 한 번’ 또는 StringDecoder.
- **153(2축 vCenter 수집 · 인벤토리 · 지표 — 확정 5 · 중간 2 · 낮음 3)**: N153-4 만든 계정(`snaphist/creators.js`)이 이벤트 DB 가 31일을 덮었는지 보지 않고 'ok' → 화면이 못 찾은 VM 을 ‘31일 안 기록 없음’ 으로 단정
  (백필 전 · 기동 뒤 등록한 vCenter · 적재 실패 · 로그 수집 끔 · 등급 제한 · 비활성/점검중 · truncated) → `snapCovered` · 'partial' · 'log-off' · 'severity-filter' · 'not-collected' + `coveredFrom` · 라우트가 백필 시작 · 찾은 계정은 그대로.
  N153-5 비교 매트릭스(`tools/compareMatrix.js`)가 못 읽은 cpuCount · memMB 를 지역 `num()` 으로 0 으로 더함(재현 0.5 · 25% / 전부 못 읽으면 0 · 0%) — v3.28.1 스윕이 `|| 0` 만 봐 놓친 자리 → vmSums 코어 · 부분이면 null + 개수.
  N153-1 보류 파일을 못 읽은 채 만든 설정 캐시가 빈 보류를 굳힘(회복 뒤에도 보류한 VM 이 위반 · 알림) → 읽기 오류 동안만 다시 붙임 + 세대. N153-2 VM 구성 점검 요약 · 알림 문구가 보류로 뺀 VM 을 세지 않음 → `coverage.held`.
  N153-3 요청 값으로 여는 고정 표 7곳이 상속 키(`constructor`)를 받아 자동/기본으로 떨어지지 않음(vCenter 에 깨진 intervalId) → `Object.hasOwn`.
  교훈: ① ‘못 읽은 값 = 0’ 스윕은 `|| 0` 뿐 아니라 **지역 헬퍼(`num` · `fin`)** 도 봐야 한다 ② 판정 코어에 제외 사유를 더하면 그 수를 세는 요약 · 알림 문구도 같이 ③ 새 소비처는 그 DB 의 형제 소비처가 쓰는 ‘덮음 · 미수집’ 판정을 먼저 찾는다
  ④ 고정 표를 요청 값으로 열 때는 `Object.hasOwn`(같은 꼴이 idracScan · idracTrend 에 남았다 — 다른 축). 변이 서버 31/32(1 동치) · 웹 11/11.
- **154회차(3축 — 중앙 ↔ 엣지 · 업그레이드 · 감시 도구 · 확정 6: 높음 3 · 낮음 3 · `full154`)**: 새 코드(v3.29 ~ v3.30.3 — bmUsageEdgePull · inventory · fleet · edgePull · bmOnboardPull)는 0건.
  새 눈 스윕 '사전 점검 ↔ 실제 파서의 갈림' 이 `svcmon/formats.js` XLSX 방어 셋을 뚫었다: Z1 선언 항목 수만큼만 읽음(JSZip 은 서명이 이어지는 동안 전부 — 두 바이트로 크기 · 병합 상한 통과) → `zipCentral` 하나 · 끝 = EOCD · 읽은 수 = 선언 수 ·
  Z2 병합 정규식이 표기 하나만 앎(작은따옴표 · 공백 · `$` · 문자 참조 — 6,464B 파일로 실제 가져오기 함수 중단) → XML 문법대로 읽고 못 읽으면 거부 · Z3 exceljs 가 dataValidation sqref 도 칸마다 전개(6,494B · 점검 없음) → svcmon `ignoreNodes` · 공용 점검 넓이 합 1,100,000.
  전제는 operator 이상 계정(`/svcmon/targets/hostmap/parse`). U1 `upgrade/archive.js` 긴 이름 칸 `/\0+$/`(O(n²) · 상한 없음) · U2 음수 크기 머리말 무한 루프(512B) — 서명 판정 뒤 경로라 낮음. R1 `relaycheck/poller` 가 등록부를 못 읽은 주기에 알림 상태를 지움 → 정리 건너뜀 + `last.sourcesUnread`.
  변이 archive · poller 11/11 · formats 19/20(생존 1 동치). **남긴 것**: 7b `importParse.js` 에 `ignoreNodes` 두 줄(지금은 전체 열 드롭다운 둘 이상이면 거부) · 실제 엑셀 · LibreOffice 파일로 엄격한 zip 판정 미확인 · R1 화면 표지 · svcmon 45초 시한이 소켓을 끊지 않음(추정) ·
  **보지 못한 곳**: backup 전부 · packaging · workflows · upgrade 의 서명 · 롤백 · issues · wiki · 감시 도구 주기 산수.
  **작업 방식 교훈**: 방어를 '우리 파서로 읽어 판정' 하고 '남의 파서로 로드' 하면 두 파서가 같은 파일을 같게 읽는지부터 시험으로 고정해야 한다(선언 개수 · offset 기준 · 속성 표기 · 항목 이름).
- **155(4축 장비 · 스토리지 · 백업 도구 · IP 관리 — 확정 2 · 낮음 2)**: v3.29.0 ~ v3.30.3 새 코드(베어메탈 결정 반영 · 다음 작업 · MIG 슬롯 · Veeam 목록 잘림 · 등록부 표지)는 diff 전부를 읽고 0건.
  새 눈 스윕 13종에서 둘: F1 장비 · 외부가 준 **이름을 일반 객체 키로** 쓰는 자리가 Object.prototype 의 상속 값을 '있는 값' 으로 읽음 — `sanswitch/zoning.js parseCfgShow · resolveZones` · `zoningCollect.zoningFromRest` 가
  zone · alias · cfg 이름 ‘constructor’ · ‘toString’ · ‘valueOf’ 에 던져 buildSnapshot(그 스위치 수집 전체)이 매 주기 실패(합성 cfgshow 6종 재현) · `veeam/snapEvents.rememberLearned` 가 계정 ‘constructor’ 에 TypeError
  → 자기 속성만(`ownOf` · `ownPut` — ‘__proto__’ 는 defineProperty). F2 `idrac/registry.js normalize · testServer` · `nsx/registry.js` · `nsx/client.js norm` 에 host 길이 상한이 없고 끝 '/' 를 `/\/+$/` 로 지움
  (4만 자 0.69초 · 8만 자 2.4초 — v2.611 이 `collector/registry.js` 에서 고친 꼴의 남은 두 곳 · NSX 는 저장 뒤 주기마다) → 2,048자 상한을 정규식보다 먼저 + `trimTrailingSlashes`. 변이 18/18 · 관련 기존 시험 고유 123파일(두 묶음 764 + 593건 — 8파일은 두 번 돎) 실패 0.
  남긴 것: 축 14만 줄 중 줄 단위로 읽은 것은 새 코드 diff 와 파일 10여 개(bareos · veeam/run · ipam/scanStore · isidu · 수집기 파서 대부분은 grep 만) · `idrac/redfish.js` 등 등록부를 지난 host 의 같은 정규식(2,048자 이하라 둠) ·
  추정 3(MIG `…cme` 접미 · bareos autoSetup `resources[t]` · 배지의 목록 잘림 판정 입력) · 범위 밖: `toolsCapacity` 등의 `BUCKET[req.query.bucket]` 상속 키 통과.
  교훈: 장비가 정하는 이름(zone · alias · 계정)을 키로 쓰면 `Object.hasOwn` 으로 — `obj[name]` 의 진리값 검사는 ‘constructor’ 에서 참이다. `bmusage/tuning/overrides.js` 가 같은 꼴을 이미 한 번 고쳤다(재발).
- **전체 점검 156회차 5축(웹 화면 전체 — v3.29.0 ~ v3.30.3 새 화면 · api.js · sw.js) — 확정 7(높음 0 · 중간 2 · 낮음 5) · 추정 5 · 결정 1.**
  A1(중간) 스냅샷 보류 저장이 400 거절(상한 · 사유 · 일수)을 '보류했습니다' 로 읽음 · A2(중간) 집중 모니터링 알림 규칙 고치기(PUT)의 400 을 '고쳤습니다' 로 읽음(실제 서버 400 으로 재현) ·
  A3(낮음) 잠깐 보기 연장 409 를 조용히 삼킴 · A4(낮음) Bareos 번들 지우기 200 `{ok:false}` 를 '지웠습니다' 로 — 넷 다 `sendJson`/`postJson` 이 던지지 않는 본문을 약속 연쇄(`.then(() =>`)가 버린 것이고, 기존 스윕(`audit2727e`)은 `await` 꼴만 봤다 → `requireChanged`/`okOrThrow` + 연쇄 꼴 전수 스윕(허용 4곳 = 서버가 404 · 503 만 주는 것).
  A5(낮음) 서버 명령 실행 — 늦게 온 지난 실행의 출력이 새 실행 표 아래에 붙음(Chromium 재현 23대) → 실행 열쇠 3자 대조(`outputStale`) · A6(낮음) `sw.js` 캐시를 지우는 곳이 없음(129 · 132 · 133이 남긴 것) → 내비게이션 성공 때 Date 14일 넘은 항목만 정리 · A7(낮음) 보류 창이 400px 에서 표 스크롤 밖.
  회귀 `web/src/views/tools/full156web.test.jsx`(20 — sw.js 는 가짜 환경에서 실제 실행) · 변이 13/20 실패(살아남은 7 = 계약 대조 · 검출기 검증 · 바뀌지 않은 동작) · 웹 vitest 전량 7454 통과 · Chromium A/B 1440 · 400(pageerror 0 · 넘침 0).
  남긴 것: `—vCPU · —GB`(VCenterDetail — 단위 규칙 해석) · `api.js login` 등 시한 없음 · sw.js 비-내비게이션 HTML 폴백 · `/dl` 번들 캐시 복제 · 서버 `deleteBundle` 이 unlink 오류를 '없음' 으로 삼킴(범위 밖) · 약속을 변수에 담는 꼴은 검출기가 못 봄(눈으로 47줄).
  교훈: 스윕 테스트의 주석에 적힌 '한계' 는 다음 점검의 첫 후보다 — 이번 4건이 전부 그 한계 안에 있었다 · 거절 사유를 화면에 새로 내보냈으면 400px 에서 그 줄이 실제로 보이는지까지 본다(A7).
- **157회차 1축 반증 + 이어 읽기(`full157`)**: 확정 5(높음 1 · 중간 1 · 낮음 3) · 추정 4 · 결정 3(구현 1). 152 수정 5건은 실행으로 깨지지 않았다(잘못된 UTF-8 · 바이너리 · 시한/상한 · `/net` 변형 47 · 게이트 표본 68).
  B5(높음) `POST /remote/deploy/test` 가 요청의 `haproxyConfigPath` 를 **저장된 SSH 비밀**로 도는 `test -r <경로>` 에 그대로 보간 — 기본 · 공유 중계 서버를 바꿀 수 없는 범위 관리자가 `/etc/hosts; <명령> #` 으로 그 서버에서 임의 명령을 돌리고 출력을 받았다 → `registry.haproxyCfgPathIssue` 를 시험 · 배포 · 저장이 같이 쓴다.
  B1(중간) 단일 세션 강제가 AD 표기 변형(`kim` · `KIM` · `CORP\kim`)으로 우회 — AD 로그인은 입력한 이름이 세션 이름이고 등록부 키였다 → 접은 키 `adAccountKey`(로컬은 이름 그대로 · 업그레이드 전 기록은 접은 키가 없을 때만).
  B2 계정명 `__proto__`(재정의가 ‘저장됨’ 이라 답하고 저장 안 됨) · B3 SSH 게이트웨이 auth 프레임의 글자 아닌 username 이 ssh2 connect 에서 처리기 밖으로 던짐 · B4 `execAnswered` · `tcpSend` 조각마다 toString(152 D3).
  변이 32/32. 남긴 것: 로그인 잠금 키의 AD 표기 변형(P1 — 성공 초기화와 얽혀 결정 필요) · AD 세션 이름 정규화(P2) · deploy/test 의 파일 읽기 오라클(P3) · /api 전역 강제 변환 함정(D1 — 전역 400 은 안전측이 아님).
  교훈: ‘연결 시험’ 은 주소 · 계정만 저장값으로 고정해서는 모자란다 — **저장 비밀로 도는 명령에 들어가는 다른 요청 값**(경로 · 인자)도 같은 화이트리스트를 지나야 한다 · 이름을 키로 쓰는 판정은 그 이름이 어디서 오는지(AD 는 입력 그대로)부터 본다.
- **158(2축 반증 + 이어 읽기 — 확정 3 · 중간 1 · 낮음 2)**: 153 의 5건은 실행으로 깨지지 않았다(백필 단일 비행 · 덮인 뒤 no-op · null/보류 소비처 정상). 새로 확정 — **N158-2** 긴급중단 동안 얼어 있는 스냅샷을 지표 샘플러가
  매 분 지금 값으로 적재(목 20곳 재현 1,707행 · 표지 없음) → 전 vCenter 사유 'stopped' 로 뺌(`samplingUnreadReasons`). **N158-1**(153 추정 P1 확정) 만든 계정의 덮음 기록은 ‘있던 행을 옮겼다’ 일 뿐 —
  로그 폴러 첫 수집이 7일이라 등록한 지 31일이 안 된 vCenter 가 'ok'(‘31일 안 기록 없음’) → 로그 DB 로 증명될 때만 partial · 31일 뒤 스스로 풀림 · 백필은 `needBackfill` 일 때만. **N158-3** N153-3 과 같은 꼴 전수 스윕 —
  iDRAC 온도/통합 추이 · 스토리지 사용량 · 핑 범위 · 서비스 인벤토리 연산 표(모르는 연산이 200 · rev 올림 · 감사 기록) · VM 구성 점검 필터 12곳 → `Object.hasOwn`.
  남긴 것: 로그 DB 가 31일보다 짧으면(신규 설치 · 용량 상한 1GB) 만든 계정은 여전히 'ok'(폴러가 수집 시작 시각을 영속해야 — 결정) · 긴급중단을 보지 않는 vCenter 폴러들(결정) · snaphist 기록(추정) ·
  같은 꼴 3파일(storage/nodeLoad · bmusage/multiCompare · idrac/roomTempSeries — 다른 축). 실측: 백필 28곳 59초(주 스레드 최대 140ms) · 만든 계정 28곳 2.0초 · 폴링 병합 이후 구간 ≤ 50ms.
  교훈: ① '멈춘 vCenter' 스윕은 vCenter 표지뿐 아니라 **스냅샷 전체가 어는 경우**(긴급중단 · 병합 실패)도 ② '덮음' 기록을 쓰는 새 소비처는 그 기록이 ‘옮긴 범위’ 인지 ‘모은 범위’ 인지 먼저
  ③ 고정 표 스윕은 직접 꼴(`T[req.query.x]`)만이 아니라 **변수 · 도우미 경유**와 쓰기 연산 표(`OPS[op]`)까지. 변이 서버 26/26 · 웹 1/1.
- **159회차(3축 반증 + 이어 읽기 · 확정 11: 높음 5 · 중간 3 · 낮음 3 · `full159`)**: 154 의 엄격한 zip 판정은 **정상 파일을 거부하지 않는다**(openpyxl · LibreOffice 가 쓴 파일 + zip · XML 변형 44개를 154 이전 판본과 대조 — 결과 같음. 실제 엑셀 · Google 시트 · Numbers 파일은 미확인).
  그러나 Z2 는 이름에서 다시 뚫렸다: X4 시트 거르기가 중앙 디렉터리 이름만 봄(JSZip 은 **로컬 머리말 이름**) · X5 Unicode Path extra(0x7075) — 둘 다 6KB 파일로 병합 점검을 건너뛰고 중단 → 두 이름 + 표지를 본다.
  exceljs 전개 경로 셋이 더 있었다: X1 정의된 이름(workbook.xml — CellMatrix 칸 전개 · 1초 안에 힙 고갈) · X2 `col max`(Column 객체 20억) · X3 `row r=4294967295`(eachRow 가 성긴 배열 42억 칸 — 40초+ 정지) → 값 전용 로더 `loadXlsxValues` 하나(이름 정의 · cols 안 읽음 · rowCount 확인 · 두 가져오기 공용 · 소스 스윕).
  새 눈 스윕 '못 읽은 설정의 기본값으로 지운다' 가 3건: L1 `linkcheck/poller`(env 강제 켜짐 — 이 문서가 추정으로 남긴 것) · L2 `xferspeed/poller`(꺼져 있어도 도는 정리 · 기본 180일) · L3 `focusmon/recorder`(보관 30일 · 상한 20GB) — 저장된 보존일 안의 기록을 지웠다(재현) → 건너뜀 + 표지(`usage/store` · `backup/settings` 는 이미 같은 규칙).
  E1 `edgeRecord.trimZoningToFit` · E2 `agentConfig.setAgentConfig` 가 외부 이름 ‘__proto__’ 를 대입해 맵 원형을 바꿈(155회차가 넘긴 것) → 자기 속성 · B1 `stagedRestore readLast` 가 읽기 오류에도 기록을 손상본으로 옮김(이 문서가 남긴 것).
  변이 18/18 + E2 수정 전 판본. **남긴 것**: zip64 구조가 든 작은 xlsx(POI SXSSF — 추정) · openpyxl 주석/표 파일을 exceljs 가 못 읽음(154 이전부터) · 정리 건너뜀의 화면 표지 · `vmclone siteVcenterIds` · `linkcheck/settingsLinks`(그대로 추정) · focusmon 규칙을 `docs/rules/focusmon.md` 에.
  **보지 못한 곳**: upgrade 의 서명 · manager · edgeSync · 상태 파일 · `stagedRestore` reconcile 본문 · install.sh · release-verify-lib.sh · 워크플로 본문 · agent/central 대부분 · svcmon · focusmon 수집 산수.
  **작업 방식 교훈**: ① '남의 파서로 로드' 하는 방어는 **이름을 어디서 읽는지**까지 그 파서의 소스로 확인한다(중앙 디렉터리 ≠ 로컬 머리말 ≠ extra) ② 한 경로(병합)를 막았으면 그 라이브러리의 **같은 꼴 반복문을 전부 grep** 한다 ③ '못 읽으면 기본값' 은 조회에는 안전해도 **삭제에는 위험하다** — 정리 호출부마다 로드 오류 표지를 본다.
- **160(4축 장비 · 스토리지 · 백업 도구 · IP 관리 — 155 반증 + 이어 읽기 · 확정 7 · 중간 1 · 낮음 6 · 결정 1)**: 155 F1 은 수정한 모듈 안에서는 버텼고(‘__proto__’ 자기 속성이 저장/복원 · 전개 · 조닝 그림까지 유지) 이웃 둘이 비었다 —
  R1 `veeam/snapEvents` 지운 표시(forgotten)는 여전히 대입이라 ‘__proto__’ 계정을 지워도 곧 다시 배움 · (범위 밖) `central/edgeRecord.trimZoningToFit` 가 그 별칭을 잃고 뺀 개수를 0 으로. 155 F2 는 R2: 스킴 없는 2,041~2,048자 host 가 등록되고 저장값(스킴 포함)이 상한을 넘어 그 뒤 수정 불가 → 저장되는 꼴에도 상한.
  이어 읽기: **S1(중간)** 활성 조닝(Effective · REST enabled-zone)은 멤버가 WWN 이라 zone 행 `aliasOf` 가 늘 비고 `zoning.aliases`(이름 → WWN)를 되찾는 곳이 없어 조닝 그림 · 불량 포트 상대편 · 스토리지 매핑 '조닝 별칭' 폴백이 늘 빈칸(`zoneDetailFor` 는 그 맵을 뒤집지 않고 넘김) → `aliasByWwn` 을 `zonesFromCompact` 가 쓴다(읽는 쪽 한 곳).
  V1 Veeam 백업 삭제가 이름 바뀐 VM(개체 = 옛 이름 · 같은 moref)에 ‘지울 것이 없습니다’(성공) → notSent + 사유 · I1 IP 스캔 기준선이 에이전트 ‘__PROTO__’(소문자 키)에서 Object.prototype 에 대역 줄을 열거 속성으로 씀(25회차 가드는 원문 ‘__proto__’ 만) → 자기 속성.
  155 추정 셋: E1 MIG 미디어 확장 `…-1-5cme`(NVIDIA 문서 A100-1-5CME 확인)가 '해석 불가' → 시리즈 1~3자(서버 · 웹 미러) · E2 Bareos 사전 점검 종류 칸 ‘constructor’ 한 줄이 해석 전체를 던짐 → hasOwn · E3(배지 잘림 판정)은 결함 아님(known 이면 두 입력의 B&R 부분이 같고 EM 결과엔 표지가 없다).
  결정 C1(160 은 구현했으나 **메인이 뺐다 — 실리지 않았다**): Bareos 덮어쓰기 복원은 그 vCenter 인벤토리가 stale · 점검 모드 · 수집 실패면 400(전제가 전부 인벤토리 값 — 새 VM 복원은 그대로 · 회선이 끊긴 동안 덮어쓰기가 막히는 것은 사용자 판단 필요 — 아래 메인 직접 수정 ②).
  보관 정리 `pruneSelection` 은 무작위 6만 건 성질 시험에서 체인 · 최근 N개 위반 0 · 정리는 원장 + 카탈로그로만 고른다(인벤토리 빈 목록이 삭제로 이어지는 경로 없음). 변이 23/24(생존 1 = 동치).
  남긴 것: bareos 대부분(service · registry · groups · manage · install) · veeam/run 대부분 · 수집기 파서 대부분(fosParse · unitySsh · powermax · cvp · redfish) · ipam ledger · vmdns — 여전히 줄 단위로 읽지 못함 · scanStore 결과 · 이력 readJson(97 · 103 · 134 남긴 것 그대로) · 152 전 U+FFFD 이름의 신규/사라짐 오집계(최대 30일 · 자연 소멸).
  교훈: 이름을 키로 쓰는 가드는 **키로 바꾼 뒤의 값**(소문자 · 정규형)에 걸 것 · '이름 → 목록' 맵을 받는 쪽이 '값 → 이름' 으로 읽는지 호출부마다 확인(시험 꾸밈은 실장비의 흔한 모양 — 활성 섹션 — 으로).
- **전체 점검 161회차(5축 반증 + 이어 읽기 — 156 · 153 의 웹 변경을 Chromium 으로 깨 보기 · 위키/이슈/원격 콘솔/관제 콘솔 셸/App.jsx 뒤쪽) — 확정 4(높음 0 · 중간 0 · 낮음 4) · 추정 7 · 결정 2.**
  B1 `sw.js` 캐시 정리(156 A6)가 나이를 응답 Date 로 재서 — `immutable` 자산은 HTTP 캐시가 처음 받은 때의 Date 를 돌려주고(실측: 다시 열어도 그대로), 서버 시계가 늦으면 방금 받은 `/` 도 지웠다(Chromium: 캐시 34 → 4 · 서버 끊김 재방문 `ERR_FAILED`)
  → 담을 때 브라우저 시각을 머리말에 적어 그것으로만 재고 · 표시 없는 옛 항목은 시각만 적고 · 살아 있는 동안 다시 받은 주소는 지우지 않는다. B2 보류 창 400px(156 A7)는 자동 스크롤로 밀린 뒤의 수치였다 — 밀지 않으면 42px 잘림 → 폭 상한에서 시작 자리 44px 을 뺌.
  B3 153 의 ‘ · 일부만 읽음’ · 긴 사유가 한 줄 말줄임에 잘림(153 은 화면을 보지 않았다) → 그 줄만 접음. B4 로그인 요청에 시한이 없어 응답 없는 서버에서 단추가 215초 뒤에도 잠김(156 추정 E2 실측) → 180초 백스톱 + 문구.
  A1~A5 는 반증 실패(고친 4곳 + 허용 4곳의 라우트를 실제로 호출해 성공 응답 모양 대조 · 실행 열쇠는 실행마다 새 값). 회귀 `web/src/full161web.test.js`(8) · `views/tools/snapshots/full161snap.test.jsx`(4) · 줄 단위 변이 10/10 잡음 · 웹 vitest 전량 7472 통과 · Chromium A/B 1440 · 400(pageerror 0 · 넘침 0).
  남긴 것: 스냅샷 표가 1440(사이드바 펼침)에서 상자보다 58px 넓어 오른쪽이 가려진다(열 배치 결정) · 첨부 올리기 · 내려받기 시한(머리말까지 시한이 맞는 꼴) · SSH 콘솔의 제어/출력 한 통로(서버 프로토콜) · `views/tools/` 대부분 · 이슈/게시판/위키 본문 · 관제 콘솔 페이지 · sidebar 는 여전히 안 읽음.
  교훈: 화면 수치는 **사람이 보는 상태**에서 잰다 — Playwright 의 click · fill · scrollIntoView 는 가로 스크롤 상자를 밀어 '보인다' 를 만든다(A7 이 그렇게 통과했다 · 메인이 본 ‘eoul 법인’ 도 그것) · 캐시의 '받은 때' 를 응답 머리말에서 읽지 말 것(HTTP 캐시 · 프록시 · 서버 시계가 끼어든다 — 재려면 받는 쪽 시계로 적는다).
- **162회차(최종 반증 — 157 ~ 160 이 넣은 위험한 수정 · 확정 9: 중간 3 · 낮음 6 · `full162`)**: ⚠ 에이전트가 관련 시험을 돌리던 중 중단돼(14:31 KST 무렵 — 사용자 중단 · 컨테이너 재시작) 커밋 · 보고서 없이 작업 사본에 변경만 남았다 —
  메인이 diff 전부를 읽고 옮겨 검증했다(새 시험 10/10 · 관련 서버 시험 268파일 2,451/2,451 · 에이전트가 남긴 변이 스크립트를 격리 사본에서 실행해 37/37). **등급은 메인 분류**다(보고서가 없다).
  R1(중간 · 157 B1) 업그레이드 전 이름 키(`kim`)의 AD 세션이 다른 표기(`CORP\kim` · `kim@도메인`)의 새 로그인에 끊긴 뒤, 그 새 세션이 로그아웃하면 **되살아났다**(접은 키 기록이 사라져 이름 기록으로 폴백) → `setActiveSession` 이 접은 키가 같은 예전 이름 기록을 전부 걷고(`legacyKeyOf`) 걷은 세션마다 폐기를 알림.
  D1(중간 · 157 B1) `adAccountKey` 가 `DOMAIN\` 를 어느 도메인이든 떼어 `CORP\kim` 과 `OTHER\kim` 이 서로를 끊음 → 설정한 도메인(전체 이름 · 첫 마디)일 때만(`@` 꼴과 같은 규칙 · NetBIOS 이름이 첫 마디와 다르면 접지 않는다 — 한계).
  N2(중간 · 158 N158-2) 긴급중단을 **푼 직후**(다음 병합 전) 샘플이 중단 전 값을 지금 값으로 적재(158 시험이 그 동작을 고정하고 있었다) · Prometheus `/metrics` 는 긴급중단 동안에도 얼어 있는 값을 냄 → 스냅샷 `generatedAt` 이 마지막 긴급중단 · 해제 시각 뒤가 아니면 `stopped` · `metricsExport` 도 `samplingUnreadReasons`.
  P3(낮음 · 157 B5 의 남은 것) 설정을 바꿀 수 없는 범위 계정이 저장 비밀로 임의 경로를 `test -r` 해 파일 존재 · 읽기 여부를 알아냄 → 저장된 경로로만 시험(`carry-refused`) · L1 · L2(낮음 · 159) 정리 건너뜀이 그 틱의 `last` / 콘솔에만 → 폴러 상태에 계속 싣고 설정이 읽히면 내림 ·
  S1(낮음 · 160) 조닝 별칭 되찾기가 순서에 기댐(묶음 별칭이 끝점 별칭을 덮음) → WWN 수가 가장 적은 별칭 · N3(낮음) 요청 값 표 조회 상속 키 3파일(`storage/nodeLoad` · `bmusage/multiCompare` · `idrac/roomTempSeries`) · A1(낮음) 에이전트 이름 규칙이 `__proto__` · `constructor` 를 받음(160 I1 의 뿌리 → `reservedAgentName`) · X 값 전용 엑셀 로더: `parseWorkbook` 가드 · 동시 로드 결함 0(시험으로 고정).
  **확인 못 한 것**(흔적이 없어 했는지 모른다): `agent/deploy.js` 셸 보간 약 20곳 스윕 · focusmon 용량 상한(20GB) 쪽 정리가 설정 읽기 오류에 같이 멈추는가 · 157 B5 화이트리스트가 이미 저장된 다른 글자 경로를 막을 때의 안내(재현 스크립트 `r162w/p2.mjs` 는 있으나 결론 없음) — 다음 점검의 첫 후보.
- **메인 직접 수정**: ① 154 의 공용 사전 점검이 베어메탈 서버 등록 가져오기(`bmusage/onboard/importParse.js`)에서 전체 열 드롭다운 둘 든 정상 양식 파일을 거부(동작 회귀) → 그 가져오기도 유효성 검사를 읽지 않게(`mainFull154` — 변이 2종 실패 확인 · 159 가 값 전용 로더로 다시 모음)
  ② **160 결정 C1 을 뺌**: Bareos 덮어쓰기 복원을 오래된 인벤토리(stale · 점검 모드 · connected 아님)에서 400 으로 막는 권장안 — 회선 장애 · 점검 모드 중의 복원을 막는 동작 변화(법인 Director 는 로컬 vCenter 에 닿는 경우 포함)라 싣지 않고 결정으로 남김
  ③ 161 추정 E1 확정: 스냅샷 표 최소 폭 1,180px 이 1440 화면의 표 상자 1,122px 보다 넓어 오른쪽 58px(신호 칩 셋째 · 'VM 상세 열기')가 가로 스크롤 뒤 → 1,120(Chromium 실측: 표 = 상자 · 상자 밖 요소 0 · `mainFull161`)
  ④ 부하에 약한 시간 시험 2건(`bmUsageLoop1` · `sanStorage2948` — 6병렬 관련 시험에서 1회씩 실패 · 단독 3/3)을 번갈아 잰 최솟값 비교로(제품 변경 없음). 새 규칙은 `docs/rules/security-api.md`(셸 보간 화이트리스트 · AD 세션 접은 키 · 출력 디코딩) · `docs/rules/focusmon.md`(못 읽은 설정의 기본값으로 지우지 않는다)에 — `server/CLAUDE.md` 는 상한까지 78B.
- **결정 — 사용자 판단 대상(구현 안 함)**: 160 C1(위 ②) · 157 D1(/api 전역 `String(본문 값)` 500 — 전역 TypeError → 400 은 안전측이 아니라고 판정) · 157 P1(로그인 잠금 키가 `kim` · `kim@corp.local` · `CORP\kim` 으로 갈림) · P2(AD 세션 이름 정규화) ·
  158(긴급중단을 보지 않는 다른 폴러 — 로그 수집 · vmseries · snaphist 하루 기록 · 로그 DB 가 31일보다 짧으면 만든 계정이 여전히 'ok') · 153(지워진 VM 의 보류를 화면에서 풀 길이 없음) · 151 이 남긴 sshExec 비밀번호 직전 줄 세우기 · 141 D3 유지 여부.
- **검증**: PR CI — `750c2df0`(152 ~ 161 + 메인 수정: 서버 전량 + 웹 빌드 + 서비스 허브) 2/2 성공 · 162 복구분(`777814fd`)은 관련 서버 시험 268파일 2,451/2,451 + PR CI. 메인 직접 — 웹 vitest 663파일 7,475/7,475 · eslint 오류 0 · uagmon 55/55 · pyportal 통과(둘 다 이번 변경 없음) ·
  생성 문서 5종 + third-party-notices 최신 · `npm audit --omit=dev` critical 0(수용 항목만) · NUL 0. 회차마다 관련 시험 + 변이(수정 전 판본에서 새 시험 실패 — 회차 보고서 · 162 는 37/37). **Sonnet 전량 verify 는 서버 시험 도중 끊겨 끝내지 못했다**(로컬 서버 전량은 CI 로 갈음).
- **화면 실검증**(Chromium 1440 · 400): 회차 에이전트 A/B(156 · 161 — 보류 창 · 서버 명령 늦은 출력 · sw.js 오프라인 재방문 3 시나리오 · 로그인 시한) · 통합 확인(Sonnet)은 스크린샷 51장을 남기고 보고서 전에 끊김 → 메인이 그중 2장(SAN 조닝 그림의 별칭 라벨 · 서버 명령 값 입력)과 회차 스크린샷 5장을 판독하고,
  최종 커밋으로 목 서버를 띄워 직접 측정: 스냅샷 표 1440/1280/400(표 = 상자 · 상자 밖 요소 0) · 11화면 × 2폭 pageerror 0 · console error 0 · 문서 가로 넘침 0(SAN 2화면은 폴링 때문에 '네트워크 조용해짐' 대기가 45초를 넘어 대기 조건을 바꿔 재측정 — 오류 0). 목 서버 종료 확인(`pgrep` 0).
  보지 못한 것: 162 의 새 응답(`carry-refused` 문구 · 폴러 상태 `pruneSkipped`)이 화면에 어떻게 보이는지 · 긴급중단 문구 · 집중 모니터링 알림 400 처리(156 은 1440 만) · 실제 로그인 화면의 180초 시한(161 이 182초 표본으로만).
- **남긴 것(다음 묶음 후보)**: 위 '읽은 범위' 의 못 읽은 덩어리 전부 · 162 가 확인 못 한 3건 · 결정 8건 · 159 가 남긴 같은 꼴 스윕('못 읽은 설정의 기본값으로 지움' — storage · idrac · vcenter · veeam) · 158(긴급중단을 안 보는 폴러) ·
  156 · 161 추정(`postBinary` · `fetchBlob` · `downloadFile` 시한 없음 · sw.js 비-내비게이션 HTML 폴백 · `/dl` 캐시) · 157 E2(WinRM 시한 뒤 셸 정리 — 실 Windows 없음) · 152 가 센 500 본문 원문 170곳 · 실환경(실 vCenter · AD · 엣지 · 엑셀/Google 시트 파일) 미확인.
- **작업 방식 교훈**: ① **반증이 앞 회차의 '막았다' 를 다시 뚫었다** — 154 가 xlsx 사전 점검 3종을 고쳤지만 159 가 같은 전제로 5종을 더 뚫었다(로컬 머리말 이름 · Unicode Path · 정의된 이름 · col max · row r). 해석기 둘(사전 점검 ↔ exceljs/JSZip)이 같은 파일을 다르게 읽는 한 덧대는 방식은 끝나지 않는다 — '필요한 것만 읽는 로더 하나' 로 바꿔야 닫힌다.
  ② **'결함 0' 으로 닫은 축도 반증이 높음을 찾았다**(152 의 게이트 대조 결함 0 → 157 B5: 게이트는 있었지만 요청 값이 저장된 비밀과 함께 셸에 닿았다). 게이트 유무 대조는 '게이트 뒤에서 값이 어디로 가는가' 를 보지 않는다.
  ③ **고친 것이 틀릴 수 있다 — 156 의 sw.js 캐시 정리는 평소에는 드러나지 않는 조건(immutable 자산 + 서버 끊김)에서 자산을 지웠다**(161). 캐시 · 정리 · 삭제를 넣는 수정은 '지우면 안 되는 것을 지우는 입력' 을 먼저 만든다.
  ④ 에이전트의 '권장안 구현' 도 메인이 걸러야 한다(160 C1 — 안전측처럼 보이는 차단이 복원이 가장 필요한 순간을 막는다). ⑤ 다섯 축 모두 '읽은 범위가 좁다' 고 스스로 적었다 — 축을 넓게 잡으면 새 코드와 스윕만 돌고 본문 통독은 일어나지 않는다. 통독이 목적이면 축을 폴더 1 ~ 2개로 좁힌다.
  ⑥ 6병렬 관련 시험에서 시간 비율 시험이 세 번(이전 `bmOnboard7bKeys` 포함) 한 번씩 튀었다 — 크기별로 몰아 재지 말고 번갈아 잰 최솟값으로.

- **main(v3.34.0) 병합 정리(2026-11-20 밤 — 이 PR 을 머지하기 전)**: 이 점검이 끝난 뒤 main 이 111커밋 앞서 나갔고, 다른 세션이 '서버 접속 점검 1~4회차'(v3.31~v3.33)로 계정 탐침 · 자격 해석을 새 설계로 다시 써서 27파일이 충돌했다.
  **겹치는 SSH 자격증명 영역은 main 설계를 받았다**(이미 배포 · 네 차례 점검) — `sshaccess/accountGate.js` 전체(이 PR 의 146 D1 유효 시간 2분 · `authed()` · 151 대기 합 하한은 main 의 `OK_FRESH_MS` 60초 · `loginMark`(로그인 · 비밀번호 송신 표시) · `PROBE_MISS` 보류 · `SENT_STOP_TOTAL` 로 대체) ·
  `bmusage/onboard/refs.js`(이 PR 의 `no-cred` · `inherit-stale` → main 의 `not-configured` · `no-account` · `account-no-secret`) · 두 폴러 · 수집 함수 · `serverinfo/profiles.js`(isPsWrapped) · `proxy/sshExec.js` exec 디코더 · `servercmd/presets.js`(/net · /proc) · 웹 2파일.
  **그 위에 살린 이 PR 의 수정**: `bmstor/collect.js` 엣지 쪽 방어(자격 없으면 붙지 않음 — 146 D2 · code 는 main 의 `not-configured` · `mergeKeep163`) · `bmstor/registry.js settleInherit`(141 D3 — OS 일괄 변경 · 미지정 포함) · `sshaccess/service.js` CBT 사유(136) · 새 비밀번호 확인의 계정 법인(141 B3) ·
  `readServer.js` cbt 표지 · stderrMax 상한(152) · `winrm/wsman.js` `[^<>]`(142) · `snaphist/creators.js` + `vcTools.js`(153 · 158 범위 판정에 main 의 백업 계정 제외 목록을 합침) · 그 밖의 축(엑셀 로더 · 중계 서버 경로 · AD 세션 키 · 긴급중단 · 웹)은 충돌 없이 그대로.
  **걷은 시험**(main 설계로 대체 — main 의 시험이 고정): `decide146` 전체 · `rebut151` ①②③ · `newcode137` ①③ · `rebut141` ①④. 고친 시험: `full152` A1(사유 문구) · `rebut142` ③(Count 불일치 꼴) · `rebut141`(코드 값).
  146 D2 의 중앙 쪽 '엣지 위임 서버를 잡에 싣지 않고 사유를 남김'(`NO_CRED_EDGE_ERROR`)은 main 의 폴러 재설계에 없어 **빠졌다**(엣지 쪽 방어는 남아 빈 비밀번호 로그인은 일어나지 않는다 — 중앙 화면의 사유 문구만 없다).
  검증: 겹치는 영역 서버 시험 327파일 2,901/2,901 · 웹 vitest 666파일 7,504/7,504 · eslint 오류 0 · 빌드 성공 · 서버 전량은 PR CI.
- **사용자 결정(2026-11-20 밤 'PR 진행해줘' + 4 ~ 9번)**: PR 머지 · 릴리스 진행 ·
  **4번 AD 세션 이름 정규화(157 P2) = 구현하지 않고 보류** — 사유: 발급 때 이름을 정규화하면(`CORP\kim` → `kim` 등) **기존 현장의 소유자 목록 · 권한 재정의 · 감사 기록 · 작성자 판정이 저장해 둔 표기와 어긋난다**(이름이 열쇠인 자리 전부를 함께 옮기는 이관이 먼저 필요). 단일 세션 강제는 접은 키(`adAccountKey`)로 이미 묶였다 — 이름 자체는 로그인한 표기 그대로 둔다. 다시 꺼낼 때는 이관 계획과 함께.
  5번(/api 본문 강제 변환 500) = 권장안(자리별 수정) 구현 · 6번(긴급중단을 보지 않는 수집기) = 같은 판정으로 맞춤 · 7번(지워진 VM 의 스냅샷 보류) · 9번(스냅샷 화면 400px 카드) = 시안 먼저 ·
  8번(SSH 비밀번호 직전 줄 세우기) = '진행' 이었으나 **main 의 새 탐침 설계가 같은 목적을 이미 달성**해 구현하지 않는다 — 151 이 남긴 위험은 '느린 죽은 서버가 앞에 몰리면 완화가 켜져 동시 수만큼 틀린 비밀번호' 였는데,
  main 은 탐침이 연달아 판정을 못 내면 **보내지 않고 보류**(`PROBE_MISS_MAX` · `account-probe-unreached`)하고 판정 없이 보낸 횟수를 계정 합으로 제한(`SENT_STOP_TOTAL` 3)한다 — 그 위에 `sshExec` 줄 세우기를 덧대면 네 차례 점검한 설계에 새 위험만 더한다(사용자가 원하면 재검토).
  1 ~ 3번(Bareos 덮어쓰기 복원 차단 · 141 D3 유지 여부 · 로그인 잠금 키 묶기)은 답이 없어 그대로 둔다(1 = 싣지 않음 · 2 = 실려 있음 · 3 = 미구현).

## 결정 5 · 6 구현 — 163~165회차(2026-11-20 밤 ~ 11-21 · 사용자 'PR 진행해줘 … 5. 권장사항으로 구현 · 6. 같은 판정으로 맞춰' · 구현 2 + 반증 1 · 검증은 앞 요청의 '① 전체 검증' 을 이어 적용 · main v3.34.1 기준 · 실제 릴리스 v3.34.2)

- **무엇을 했나**: 152~162회차가 남긴 결정 가운데 사용자가 고른 둘을 구현했다 — 5번(152 D1 · 157 판정: `/api` 본문 값 강제 변환 500 → **자리별** 400) · 6번(158: 긴급중단을 보지 않는 수집기 · 기록기를 **같은 판정**으로).
  구현 에이전트 2(Opus · worktree) → 메인이 diff 를 읽고 cherry-pick → 반증 에이전트 1(165 · Fable) → 메인이 다시 읽고 합침. 확정 **163 = 134곳(중간 2 · 낮음 132) · 164 = 7(중간 7) · 165 = 5(낮음 5)** + 메인 직접 1.
- **163(결정 5)**: 목 서버(mock · 인증 끔 · 요청 수 제한기 끔)에 `docs/API.md` 1,608 경로 전부로 모양이 틀린 본문 · 쿼리(`{"toString":1}` · `{"toString":null,"valueOf":null}` · 배열 · 중첩 · 수 · `?a[b]=1`)를 회당 약 4만 건 보내 500 을 모았다 — 수정 전 128 경로.
  공용 `util/coercionTrap.js` 에 `nonTextField` · `rejectNonText` · `textFields(...)`(미들웨어) · `listOrText(...)`(줄 목록 칸 — 배열은 받는다)를 더하고 라우트에 건다. 빠진 값 · 글자 · 수 · 불리언은 예전 그대로 통과(400 본문 `{ok:false, reason, error, field, code:'not-text'}` — 값은 싣지 않는다).
  `strOf`(객체 → '')로 바꾸지 않은 이유: '' 가 '기본값 · 전체' 로 읽히는 칸이 있다(remote mappings 의 vcenterId '' = 기본 중계) — 틀린 요청이 다른 동작을 한다. 전역 오류 처리기에서 400 으로 바꾸지 않는 157 판정은 그대로다.
  **중간 2 — 저장된 뒤에 던지던 실례**(157 이 걱정한 '상태가 바뀐 뒤의 500'): `PUT /api/admin/net/monitors`(객체 id 가 저장된 뒤 응답의 `netmonSideDev` 템플릿에서 던짐 → 그 뒤 `GET /net/monitors` 가 늘 500 · 지울 수도 없음) ·
  `POST /api/remote/proxies`(객체 · 수 `vcenterIds` 가 저장되면 `resolveProxy` 의 includes 가 던져 **모든 사용자**의 probe · quick-connect · mappings 가 500). 둘 다 저장 전에 거절.
  **정정(163 자신의)**: 첫 퍼징은 무효였다 — 전역 요청 수 제한기가 도중에 429 를 내 뒤쪽 경로를 못 봤다(500 29경로만 보임) → `API_RATE_DISABLED=true` 로 다시. Node 내장 fetch 는 4190 포트를 거부해 `node:http` 로.
  회귀 `decide163`(7 — 실제 라우터 4개를 index.js 순서로) · 변이 136/136.
- **164(결정 6)**: 기준은 긴급중단의 약속(`security/emergencyStop.js` 머리말 · 화면 '모든 수집 정지'). 기준 커밋에서 `isStopped` 를 보던 곳은 9곳(주 폴러 · iDRAC 2 · GPU 2 · Horizon · 현재 사용자 · 샘플러 · /metrics)뿐이었다.
  ① vCenter 로 나가던 수집 4개를 진입에서 멈춘다(수동 포함 — 주 폴러 '지금 수집' 과 같다): `logs/poller.js pollLogsOnce` · `vmseries/poller.js runVmSeriesNow` · `guestdisk/poller.js runGuestDiskNow` · `veeam/snapCollector.js pollVeeamSnapOnce`.
  ② 얼어 있는 스냅샷을 그날 · 그 슬롯 값으로 남기던 기록기 2개는 보류: `snaphist/poller.js`(그날 'ok' 로 남기고 다시 시도하지 않았다) · `vmtrack/poller.js`(00시/12시 슬롯) — 판정은 새로 만들지 않고 `metrics/sampler.js snapshotFrozenByStop(snap)`(= 158 · 162 의 `samplingUnreadReasons` 'stopped' — 긴급중단 중 + 푼 뒤 다음 병합 전).
  ③ `health/services.js pollerCheck`: 멈춘 폴러가 '활성'(정상으로 덮음) 또는 '주기의 2배'(거짓 주의)로 보이던 것 → `off` + '긴급중단으로 멈춤 — 의도한 정지'(상태 · lastRun · lastResult 의 `emergencyStop`). 웹 `VcenterLogs.jsx` 는 '수집 꺼짐 · 켜고 저장하세요'(틀린 조치) 대신 긴급중단을 말한다.
  회귀 `decide164`(서버 5 — 등록 vCenter 를 127.0.0.1 임시 TCP 로 두고 연결 수로 판정 · 웹 3) · 변이 서버 12/12 · 웹 1/1.
- **165(163 · 164 반증 — 확정 5 · 낮음 5 · 반증 실패 9)**:
  ① **163 의 모양 검사가 권한 판정보다 앞에 놓인 5곳** — RMA 배포 · 제거 · 위험 실행(복합 게이트 `ownerOtpThen` · `dangerRunGate` 안의 소유자 등급) · 대역 용도(핸들러 안 범위) · 복원 검증(OTP 등록 판정): 등급이 아닌 계정이 403 대신 400 + 칸 이름을 받았다(163 이전 판은 403 — 실행 대조). 순서를 **판정(403) → 모양(400) → OTP** 로.
  163 시험은 `AUTH_ENABLED=false` 구성이라 이것을 볼 수 없었다. ② 163 '수정 전 500 표' 176쌍을 그대로 다시 보내니 두 자리(`ipam/bulk ips` · `guest-partition/mail/test to`)가 그대로 500 → `listOrText`(화면은 목록을 보낸다).
  ③ **옆 칸 12 라우트 39칸**: 163 이 문지기를 단 라우트도 문지기 칸이 정상이면 옆 칸의 객체가 여전히 500 — 163 퍼징은 칸 하나만 넣고 나머지를 비워 앞 검사에서 400 으로 끝났다('128 → 1' 은 그 조건의 수치다). '정상 기준 본문 + 옆 칸 덫' 3,822요청으로 500 41건을 확인하고 고침(남은 4건은 배열 원소).
  ④ 163 이전 판이 저장해 둔 틀린 모양의 **읽는 쪽**: 네트워크 모니터 목록이 500 이고 DELETE 로 지울 수도 없었다 → 읽을 때 고친다(`net/monitor.js healStoredShapes` — 새 글자 id · 접속 칸 비움 · 파일은 다음 저장 때) · `resolveProxy` 는 배열 · 글자가 아닌 `vcenterIds` 에서 던지지 않는다.
  ⑤ 164 게스트 디스크 폴러의 '긴급중단으로 멈춤' 표지가 해제 뒤에도 남았다(다음 실제 수집이 지우는데 주기 12~168시간 · 꺼진 폴러는 끝없이) → 풀리면 표지도 끝(`stoppedMark`).
  **반증 실패(163 · 164 가 맞았던 것)**: 163 과잉 차단 없음 — 고친 132곳 전부를 호출자와 대조(본문 조립 줄을 읽음 98 · 폼 초깃값까지 20 · 웹 호출자 없음 14 · server 내부 · pyportal · uagmon · scripts · packaging 에 호출자 없음): 막는 칸에 객체 · 배열을 보내는 정상 호출자 0 ·
  164 '해제 뒤 영영 보류' 없음(목 · 엣지 위임 전용 · 직접 수집을 실제 `store.refresh` 로 — 셋 다 해제 뒤 다음 병합에서 `generatedAt` 이 새로 찍힌다) · 스냅샷 '만든 계정' 백필(`kickSnapBackfill`)은 로컬 로그 DB 만 읽는다(긴급중단 중 vCenter 새 연결 0 — 대조: 로그 수집 1) ·
  미들웨어 수준 게이트는 rma 말고 전부 권한 뒤(124줄 기계 확인) · 400 응답은 값을 싣지 않는다 · `_stoppedSeenAt` 부작용 없음 · 로그 DB 는 긴급중단 중 자라지 않는다.
  회귀 `rebut165`(7 — 로그인 켠 채 계정 4종) · 변이 57/57.
- **메인 직접 — v3.34.1 릴리스 실행 실패의 원인**: 릴리스 워크플로의 서버 시험 `audit2621d` LIFE-03 이 '쓰기 2회' 로 떨어졌다(PR CI 는 통과 · 한 번 재실행해 게시).
  `util/activityLog.js writeNow` 가 마지막 쓰기 시각을 쓰기 **시작** 때 찍어, 쓰기(직렬화 + fsync 2회 + rename)가 간격보다 오래 걸리면 같은 묶음의 다음 기록이 '간격이 지났다' 로 보고 곧바로 또 썼다 — 느린 디스크를 주입(rename 50ms · 간격 30ms)하면 수정 전 판본은 기록 5건에 쓰기 5회(묶음 쓰기가 꺼진다).
  쓰기 뒤에 찍는다(운영 기본 간격 1초에서는 쓰기가 1초를 넘는 디스크에서만 차이). 시험 `activityLogSlowWrite3342`(주입 — 시계에 기대지 않음) · LIFE-03 의 '조용한 상태' 는 고정 대기 대신 flush + 간격 대기.
  ⚠ 러너에서 실제로 이 경로였는지는 실패 한 번의 오류 문구('쓰기 2회' · 동기 루프 안)와 코드로 맞춘 진단이다 — 러너의 쓰기 시간을 잰 것은 아니다.
- **구현하지 않고 남긴 결정(164)**: ① 알림(`alerts.js`) — 긴급중단 동안 얼어 있는 값으로 재발송 · 시간 의존 규칙의 새 알림 가능. 165 가 목 실행으로 `evaluate` 가 긴급중단 중에도 평소와 같은 39건을 내는 것까지 확인(보류 0) · 발송 큐는 실행하지 않았다.
  권장: 'stopped' 를 점검중과 같이(신규 억제 · 해소 보류) — 다만 긴급중단이 `HELD_MAX_MS` 보다 길면 발생 중 알림이 조용히 끊긴다(정책 판단). ② **vCenter 밖 장비 수집**(스토리지 · SAN · CVP · PDU · NSX · 아이실론 · 베어메탈 · 집중 모니터링 · 서비스 점검 · 핑 · 엣지 워커)은 `isStopped` 를 보지 않는다 —
  화면 문구 '모든 수집 정지' 와 실제 범위가 다르다(문구를 고칠지 수집을 멈출지). ③ 게스트 안에서 명령을 도는 수집(`inventory/osScanner` · `security/guestScanScheduler`) — 원격 실행 코드라 손대지 않았다. ④ 예약 작업(vmclone · bareos 실행 · veeam run) — 멈추면 백업이 빠진다.
- **남긴 것 — 다음 점검의 첫 후보**: `POST /api/admin/agent-deploy`(전 칸을 수 · 불리언으로 보낼 때만 500 — 원인 칸을 좁히려면 실제 SSH 배포가 시도된다) · **배열 원소가 객체인 꼴 8곳**(`targets.map(String)` · `ids.map(String)` · `ranges:[{…}]` — 새 공용 헬퍼가 필요 · 목록은 165 보고서) ·
  옆 칸 퍼징을 못 돌린 72 라우트(밖으로 나가는 것 · 기준 본문을 만들지 않은 것)와 163 이 손대지 않은 형제 라우트의 옆 칸 · 경로 변수로 먼저 404 가 나는 라우트의 뒤 로직 · 핸들러 안 권한 판정과의 순서(반자동 후보 11곳만 읽음) ·
  164 의 '훑음' 행(보고 · 알림 스케줄러 본문 · 엣지에서 긴급중단을 켰을 때 얼어 있는 인벤토리 push 가 중앙의 '낡음' 판정을 피하는지) · snaphist 는 긴급중단이 기록 시각부터 그날 끝까지 이어지면 그날이 '빠진 날' 로 남는다.
  `POST /tools/rma/run` 의 `args` 안쪽(중첩 칸 — `presetDanger` 의 String() 이 게이트 안에서 던질 수 있다 · 코드 읽기) · 게스트 조사 예약의 `guestUser` · `guestPass` 는 모양 검사 없이 저장된다(163 C1 · C2 와 같은 '저장 오염' 후보 — 저장 뒤 어디서 던지는지 미확인).
  범위 밖에서 본 것(165 · 164 이전부터): 서비스 점검 '게스트 디스크 수집' 행은 상태에 `intervalMs` · `enabled` 가 없어 공용 `pollerCheck` 가 30분을 정체 경계로 쓴다 — 주기 12시간 폴러가 수집 30분 뒤부터 '주의 — 주기의 2배를 넘겼습니다',
  꺼 둔 폴러는 '한 번도 돌지 않았습니다' 로 나온다(판정 함수에 그 모양을 넣어 실행 확인 · 화면에서 직접 보지는 않음 — 고치지 않음).
- **작업 방식 교훈**: ① 게이트 순서를 보는 시험은 **로그인을 켜고 등급이 다른 계정**으로(인증 끈 목 서버는 순서 뒤집힘을 못 본다) ② 퍼징은 '칸 하나만' 이 아니라 **'정상 기준 본문 + 칸 하나'** 로(앞 검사가 뒤 변환을 가린다) ③ '표의 경로 전부 고침' 은 표를 그대로 다시 보내 확인한다
  ④ 받는 쪽을 막았으면 **이미 저장된 값을 읽는 쪽**도 본다(막기 전 판이 저장한 것은 남는다) ⑤ '멈춤' 표지는 지우는 시점을 먼저 정한다(다음 실행이 지운다 = 실행이 없으면 영영) ⑥ 시간에 기대는 시험은 느린 러너에서 갈린다 — 주입으로 판정한다(이번 릴리스 실패).
- **검증**: 회차마다 관련 시험 + 변이(163 136/136 · 164 13/13 · 165 57/57 · 메인 1/1). 메인: 164 가 바꾼 모듈을 읽는 서버 시험 93파일 950/950 · 기록 모듈 시험 10파일 81/81 · 새 시험 + 문서 대조 60/60 · 생성 문서 재생성. 서버 전량은 PR CI(`84b96016` 성공 → 165 를 얹은 최종 커밋에서 다시).
  화면(Chromium 1440 · 400 — 목 서버 · 임시 설정 폴더에 긴급중단 상태 파일을 직접 두고 켠 상태 B 와 평소 A · 2026-11-23): 로그 보관 · 서비스 점검 두 화면 8조합 모두 pageerror 0 · console error 0 · 가로 넘침 0.
  B 의 로그 화면은 '최근 확인 … · 긴급중단 중이라 수집하지 않음', '지금 수집' 결과는 '긴급중단 중이라 수집하지 않았습니다 — 2인 승인으로 해제하면 …', 서비스 점검은 게스트 디스크 수집 · vCenter 로그·이벤트 수집 행이 '긴급중단으로 멈춤 — 의도한 정지입니다(…)'.
  **메인 판독에서 결함 1(고침)**: 로그 보관 화면의 '정책 저장' · '⟳ 지금 수집' 행이 줄바꿈 없는 flex 라 긴 결과 문구가 단추를 눌러 글자가 세로로 꺾였다 — 평소 400px 에서도 두 줄이던 것(예전부터)이 긴급중단 문구에서는 1440px 에서도 두 줄 · 400px 에서 한 자씩.
  단추 `flex:none` + `nowrap` · 행 `wrap` · 문구는 남는 폭에서 줄바꿈 → 재측정: 네 조합 모두 단추 한 줄(91.9 · 100.7px) · 400px 에서는 문구가 단추 아래 줄로(Sonnet 은 '사실 관찰' 로만 적었다 — 메인이 스크린샷을 다시 보고 결함으로 확정).
  **알아 둘 것(고치지 않음)**: '긴급중단으로 멈춤' 표지는 그 폴러가 **한 번 실행을 시도한 뒤에** 생긴다 — 긴급중단 중에 재시작하면 주기가 긴 폴러(스파이크 50분 · 게스트 디스크 12시간)는 첫 시도 전까지 '활성 · 실행 기록 없음' 으로 보인다(B 화면에서 확인).
  스냅샷 이력 · VM 수량 기록 행은 기록 시각 전 · 인벤토리가 없을 때는 보류에 닿지 않아 '활성' 이다(틱은 돈다). 주 vCenter 수집 행은 예전 그대로 '비활성 · 0/0 연결'(사유 문구 없음). 장비 수집 행들은 '정상'(멈추지 않는다 — 남긴 결정 ②).
  ⚠ 2026-11-21 새벽 Sonnet 검증 에이전트가 주간 사용 한도로 중단됐고 컨테이너가 새로 만들어져(11-23) 임시 보고서 · 스크린샷은 사라졌다 — 웹 lint · vitest · 빌드 · uagmon · pyportal 은 PR CI(`0bcdc387` 성공)로 확인했다.

## 남은 결정 권장안 구현 — 76~105회차가 남긴 것(2026-11-20 · 사용자 '결정 필요한 것은 권장 사항으로 진행해줘' · 표준 검증(위험 수정 변이 + 반증 1인) · A10 은 사용자 선택 '다음으로 미룸')

- 진행: 76~105회차 기록의 '결정 필요' 를 전부 모아 현재 main(v3.30.0)과 대조(조사 에이전트 — 표 A 10건 · 이미 처리 · 현행 유지 62줄) → 파일 경계로 3그룹 병렬(G1 A1 · A6 / G2 A3 / G3 A5 · A7 · A9) + 메인 A2 · A4 · A8 → 반증 1인(A1 · A3 · A6 · A9).
- 권장안 중 메인이 정한 것: A2 CVP · Veeam 대량 등록 '빈 칸 = 비움' 계약 유지 + 모달 안내 한 줄(CVP 는 agent 가 식별 열쇠) · A4 중계 점검 수동 호스트 ULA 차단 유지(함대 SSRF 판정 하나) ·
  A6 위임 인벤토리 읽기 오류 창은 동작 유지 + 감사 로그(503 이면 위임 법인 화면이 통째로 빈다) · A7 MIG 슬롯 수는 지어내지 않음(근거 표 없음) · A8 물리 GPU IPv4 만 유지 · A10 pyportal 비유한 env 는 다음 pyportal 변경 때.
- 그룹이 권장안에 더한 것: A3 읽기 오류 동안 엣지가 결과 수(못 읽은 값)를 싣지 않음 · A9 잘린 목록으로 대조에 없는 VM 을 '모름'(미백업 · needGap 밖 — 96 runStatusOf 와 같은 판단).

### 남은 결정 메인 몫(A2 · A4 · A8 · A10) — 기록(2026-11-20)

- A2(78 ③ · 결정 등록부 남김) CVP · Veeam · bmstor CSV 빈 칸 계약 통일 → **현행 유지 + 안내**: CVP · Veeam 은 '머리말에 없는 열 = 유지 · 칸이 있는데 비면 비움' 그대로(CVP 는 agent 가 식별 열쇠 — 주소+담당 엣지)
  · 공용 모달 `BulkDeviceIo` 에 `blankNote` 한 줄(`web/src/views/tools/bulkBlankText.js` CVP_BLANK_NOTE · VEEAM_BLANK_NOTE — 선택지 칸 · vCenter 칸 예외 명시) · `cvpBulkText IMPORT_NOTE` 에 '칸이 비면 비움 — agent 를 비우면 중앙 직접' ·
  bmstor 덮어쓰기 모델 그대로 · 회귀 web `bulkBlankText.test.js`(2) · `docs/rules/storage.md` 한 줄.
- A4(79 남긴 것 · 78 F2) 중계 점검 수동 호스트 IPv6 ULA → **현행 유지**(함대 SSRF 판정 하나 · ULA 현장이 확인되면 전역 옵트인 재검토) — `docs/rules/edge.md` ⑦.
- A8(95 ⑥ · 36 정책 ㉡) 물리 GPU 호스트명 등록 → **현행 유지**(IPv4 만 — 등록 · 수집 같은 판정) — `docs/rules/gpu.md`.
- A10(102 남김) pyportal `_env_float` 비유한 → **다음으로 미룸**(사용자 선택 — 닫힌 범위라 위험 낮음 · pyportal 변경이 생길 때 함께).
- 남긴 것: ~~설정형 makeLoadError 사용처 약 20곳(…)은 서비스 점검 어느 행에도 없다~~ → **2026-12-17 결정 D1 로 처리**(아래 '결정 D1' — 20곳 · 행 '등록부 · 설정 파일') ·
  서비스 점검이 요청마다 등록부 · 설정 파일 없음 판정에 설정 폴더를 동기 readdir(파일 1,000개 6.4ms · 5,000개 33ms 실측 — 한 호출에 한 번 읽기 제안) · VM 화면 배지(/veeam/badges)는 잘림 '모름' 개념 없음(예전부터) · MIG 이름 규칙은 공식 문서 미확인(추정).

### 결정 D1 — 설정형 파일 20곳을 서비스 점검에(2026-12-17 · 사용자 선택 '표시만 추가 (label 한 줄씩)' — 현행 유지 · makeSettingsLoadError 이관 안 대신 고름)

- 결정: 2026-11-20 '남은 결정' 이 남긴 설정형 `makeLoadError()` 20곳(issues 3 · usage/settings · vcenter/order · bareos 설정 7(digest · edgeStore · settings · policy · rehearsal · health · groups) ·
  idrac/scanRanges · focusmon 2(alerts · audit/settings) · sshaccess/state · veeam/run/settings · veeam/staleAlert · bmusage/onboard 2(keyStore · edgeDeploy))에 `{ label, file }` 한 줄씩 —
  A1 과 같은 **표시 전용** 행('registry-files' — 이름만 '장비 등록부 파일' → **'등록부 · 설정 파일'**). 'settings-files'([기본값으로 확정])로 옮기지 않은 이유: 비밀이 든 파일(keyStore · bareos/settings ·
  edgeStore · scanRanges)을 '지금 기본값으로 확정' 하면 보존본에만 남은 키 · 자격증명이 사라진다 — 모듈마다 확정 의미를 따로 검토해야 한다(사용자가 고르지 않음).
  ⚠ 정정: 결정 요청 때 '21곳' 이라고 보고했으나 다시 세어 **20곳**이다(11-20 '약 20곳' 목록의 bmusage/onboard 2 에 keyStore 가 이미 들어 있었다).
- 함께: 76~105 반증 A1 성능 관찰(요청마다 파일 없는 항목마다 설정 폴더 동기 readdir) → `util/registryCore.js withDirListingMemo(fn)` — 그 동기 호출 안에서 `corruptOnlyReason` 의 폴더 목록을
  폴더당 한 번(실패도 메모 · 끝나면 버림 · 중첩은 바깥 메모) · `health/services.js` 가 'settings-files' · 'registry-files' 두 행을 한 메모 안에서 계산.
- 반증 1인 F1(확정 · 낮음~보통 — 재현): `summarizeRegistryError` 는 JSON 문법 오류가 아닌 사유를 전부 'read-error' 로 보고 사유의 대문자 토큰을 sysCode 로 뽑는다 — 새로 실린 모듈의
  형식 · 값 오류(sshaccess ShapeError `stops.<키>` · bareos '형식 오류' · focusmon 감사 설정 invalid)가 '읽기 오류 — 원본 그대로 · 권한 확인' 으로 안내되고 파일 안 키 이름(`ESECRETTOKEN`)이
  비관리자 응답의 `files[].sysCode` 로 실렸다. → 이 행(로컬 상태)에만 `summarizeLocalLoadError`: 읽기 오류는 readError 표지 또는 **알려진 시스템 오류 코드**(`LOCAL_SYS_CODES`)일 때만 ·
  sysCode 는 그 목록만 · 나머지는 'invalid'('형식 · 값 오류' — 고정 문구). 엣지가 보낸 글자를 요약하는 33곳의 `summarizeRegistryError` 분류는 바꾸지 않았다(받은 글자 계약).
- 반증 관찰(고치지 않음): vcenter/order · idrac/scanRanges 는 `checkCorruptOnly` 를 부르지 않아 손상 뒤 재시작하면 기본값으로 돌고 저장도 받는데, 이 행은 '보존본만 남음' 을 저장할 때까지 띄운다
  (문구를 '멈추거나 저장이 거절될 수 있습니다' 로 낮췄다 — 데이터가 보존본에만 있다는 사실은 알릴 가치가 있다고 판단) · 정상 문구 'N개 확인' 은 그 프로세스가 import 한 모듈 수(노드마다 다를 수 있음).
- 별건(남김): sshaccess/state · bmusage/onboard/{keyStore,edgeDeploy} · focusmon/{alerts,audit/settings} 5곳은 `loadErr.read` 를 쓰지 않는다(읽기 오류와 손상을 가르는 공용 판정 밖 — 결정 78 ① 범위 밖으로 남은 것).
- 시험 `server/test/decideD1SettingsFiles.test.js` ①~⑤(소스 스윕 · 실제 모듈 이슈 설정 보존본만 · iDRAC 스캔 대역 손상 비밀 조각 없음 · 메모 readdir 횟수 · F1) · decide3G1 행 이름 갱신 · 변이 6/6.

### 남은 결정 G1(A1 · A6) — 기록 초안(2026-11-20)

- **A1 장비 등록부의 읽기 오류 · 손상이 서비스 점검에 없음 → 권장안 ② 구현**: `util/registryCore.js makeLoadError({ label, file })` 선택 인자(label 이 있을 때만 등록 — 없으면 예전과 같다) ·
  `registerRegistryStatus`(reader 기반 등록부용 getter) · `listRegistryLoadErrors({ admin })`(표시 전용 — 상태를 세우지 않음 · 파일이 정말 없고(ENOENT — `fileMissing`) 보존본만 있으면 표시만 ·
  사유는 `summarizeRegistryError` 요약 — 관리자 text / 그 밖 label · 파일은 기본 이름만) · 등록부 15곳 label 한 줄(pdu · storage · sanswitch · cvp · bmstor · focusmon · idrac · veeam ·
  veeam/em · gpu/physicalRegistry · collector · vcenter · nsx · bareos/registry · central/agentTokens) + `proxy/registry.js` getter(읽기 오류가 선 동안만 load() 재판정 — reader 30초 간격 · 처음 시각 `_readErrorAt`) ·
  `health/services.js` 새 행 'registry-files' '장비 등록부 파일'(`registryFilesRow` — warn · 이름 · 파일 · 요약 사유 · '표시 전용' · 확정 안내 없음). 'settings-files' 와 섞지 않았다(확정 함수 없음 · `confirmSettingsDefault` 는 unknown-file 404).
  범위 계정 응답은 기존 라우트 가림(130회차 D-c — `files` 제거 · 문구 교체)이 그대로 덮는다. 설정형 makeLoadError(issues · usage · bareos 설정 등)는 settings-files 에 **없었다**(makeSettingsLoadError 미사용 — 확인) — 이번 행에도 넣지 않았다(장비 등록부 범위).
  웹은 바꾸지 않았다(기존 카드 렌더러가 label · 상태 · detail 을 그린다 — 파일 목록 UI(SettingsFiles)는 'settings-files' 만). 테스트 `server/test/decide3G1.test.js` A1 ①~④ · 변이 8/8(격리 사본).
  남은 것(→ 2026-12-17 결정 D1 로 처리 · 정확한 수는 20곳): 설정형 makeLoadError 사용처 약 20곳(issues/settings · issues/autoCreate · issues/alertIssues · usage/settings · vcenter/order · bareos 설정 7 · idrac/scanRanges · focusmon/audit/settings · focusmon/alerts ·
  sshaccess/state · veeam/run/settings · veeam/staleAlert · bmusage/onboard 2)는 여전히 서비스 점검 어느 행에도 없다(같은 방식으로 label 한 줄이면 실린다 — 범위 결정 필요).
- **A6 위임 인벤토리 · 함대 읽기 오류 창의 TOFU → 권장안 ① 구현(동작 현행 유지 + 기록)**: `central/inventory.js setInventory(…, { verified, ip })` — 창(readBlocked) 동안 소유가 빈 vCenter 를 push 가 잡으면
  감사 로그 `central-inventory.owner-claim-unread`(주체 = 개별 토큰으로 인증된 이름 `edge:<이름>` · 공유 토큰은 `edge:(공유 토큰)` + 이름 주장은 detail · 창마다 건별 상한 64) · 콘솔 창마다 첫 건 한 줄 ·
  다시 읽혀 합칠 때 `central-inventory.unread-window-merge`(system — 잡힌 소유 · 파일과 같음 · 파일에 없어 그대로 · 되돌린 소유 n(vc: from → to, 창 동안 관리자 지정 표시) · 되살린 vCenter) + 콘솔 한 줄 ·
  `central/fleet.js` 합칠 때 `central-fleet.unread-window-merge`(창 동안 push 한 엣지 · 그중 미검증 · 파일 값을 대신한 엣지 · 되살린 엣지) + 콘솔 한 줄 · `routes/central.js /inventory` 가 `verified: centralAuth.mode === 'agent'` · ip 를 넘긴다.
  테스트 decide3G1 A6 ①(실제 central 라우터 · 개별 토큰 · 공유 토큰 · 자식 프로세스 EACCES) · ② 창 밖 무기록 · 보존(held) 갈래 · 상한 · 변이 10/10(격리 사본).
  관찰(범위 밖 · 코드 읽기 — 재현 안 함): 기동 때 읽기 오류였다가 다시 읽을 때 **손상**이면(`preserve:false`) 보존 없이 readBlocked 를 풀어 다음 저장이 그 파일을 덮는다(inventory · fleet — 캐시라 영향은 작음 · 이번에는 기록 문구만 '대조하지 못했습니다').

### 결정(76~105 남긴 것 · 2026-11-20) G2 — A3

- A3(77 F3 · 79 남긴 것 — 엣지 적용 상태 파일 읽기 오류 동안 중앙 화면이 '대기' 로만 보임) → **권장안 ② 구현**:
  엣지 `agent/bmOnboardPull.js pullBmOnboardNow` 가 `readAppliedState().readError === true` 일 때만 쿼리에 `unread=1` 을 싣고 결과 수(ok · rej · rm — 못 읽은 값)는 뺀다(손상 · 파일 없음 · 정상은 칸 없음 — 예전 쿼리 그대로) ·
  중앙 `routes/central/storageRoutes.js GET /bm-onboard` 은 개별 토큰 검증 이름에만 `stateUnread: req.query.unread === '1'`(정확히 '1' — 배열 · 다른 글자 · 없음 = 거짓) →
  `bmusage/onboard/edgeDeploy.js recordOnboardPull` 이 엄격한 true 만 기록(인출마다 통째로 바꿔 다음 인출이 표지를 지움 · 시각은 중앙 수신 시각) ·
  `routes/api/bmOnboard.js GET /tools/bm-usage/onboard/edge-rows` 가 엣지마다 `stateUnread`(불리언) · 웹 `bmOnboardText.js edgeSyncText` 가 '대기' 대신
  '엣지가 적용 상태 파일을 읽지 못함(권한 · 디스크 확인) — 읽힐 때까지 배포를 적용하지 않습니다 · 마지막 인출 N분 전'(tone bad · 인출 기록 없으면 예전처럼 '모름').
  동작 변화: 읽기 오류 엣지의 결과 수가 0 → '—'(못 읽은 값) · 화면 문구. 판정(서명 · 제거 대기 정리 · 시한)은 그대로(79 '시한은 둘 수 없다' 유지).
  하위 호환: 옛 엣지(칸 없음) = 예전 '대기' · 중앙 라우터 스택은 모르는 쿼리 칸을 거절하지 않음(시험으로 확인 — 옛 중앙도 같은 스택이라 엣지 요청이 거부되지 않음).
  회귀 `server/test/decide3G2.test.js`(4 — 엣지 자식 프로세스 실제 `pullBmOnboardNow` ↔ 실제 centralRouter 왕복 · 실제 진입 함수 쿼리 · 정제 · 기록) ·
  `web/src/views/tools/bmOnboardDecide3.test.js`(3). 변이 12/12(격리 사본). 문서 `docs/rules/edge.md` 7b 인출 문장 한 줄 정정.
  남은 것: 엣지가 인출을 멈추면 마지막 기록이 그대로 남는다(반영됨 · 대기와 같은 성질 — 화면은 표지 문구에 마지막 인출 시각을 붙여 옛 기록임을 알 수 있게 함) ·
  손상(lost) 판의 결과 수 0 은 예전 그대로(이번 범위 밖 — 읽기 오류만 고침).

### decide3 G3 (A5 · A7 · A9) 기록 초안 — 2026-11-20

- A5(80 결정 필요) `mem.minFree` 권고 문구 → `server/src/bmusage/tuning/catalog.js` rec.text '물리 메모리 1~2% 안 · 수백 MB 이하' → '물리 메모리 2% 이하'(판정 maxPctMem 2% 그대로) · evidence 에 '‘수백 MB’ 는 수치가 모호해 판정하지 않는 참고' 한 줄 · 설계 근거표 `docs/design/linux-bm-perf/TUNING-SOURCES.md` 같은 칸 정정 · 시험 `decide3G3` A5 2건(문구 · maxPctMem 스윕 — 판정 비율을 말하고 MB/GB 절대 상한 금지). 동작 변화: 튜닝 탭 권고 칸 글자만(판정 동일). 남은 것: 없음.
- A7(95 ⑥ · 35 F6) MIG 기반 vGPU 프로파일 슬롯 → 판정 `gpu/vgpuProfile.js vgpuProfileIsMig`(…-<슬라이스>-<GB><시리즈>, 128자 · vgpuProfileGB 와 같은 끝 규칙) + 웹 미러 `gpuAllocText.profileIsMig`(profileFamily.mig 도 이것 — 서버 시험이 같은 입력 대조) · `gpu/allocTree.js buildHostAlloc` MIG 꼴이면 slots `{ total:null, free:null, used, profile, mig:true }`(사용 장치 수 · 할당 · 예비 GB 는 그대로) · 문구 `MIG_SLOTS_TEXT '슬롯 계산 안 함(MIG)'` · `MIG_NOTE_TEXT`(서버 slotsText(CSV) · gpuProfText · gpuNoteText(엑셀) = 웹 gpuTexts) · 웹 배치 추천 `placementCandidates` 같은 프로파일 MIG GPU 를 `skipped.migSlots` 로 세고 `same` = null(화면 '—' + '슬롯 계산 안 함(MIG)') · `GpuAllocPlace.jsx` 건너뜀 문구 · `docs/rules/gpu.md` 슬롯 줄 정정. 모델별 MIG 슬라이스 수는 넣지 않았다(근거 표 없음). 동작 변화: MIG 프로파일 GPU 의 슬롯 칸 · 비고 · CSV 슬롯 열 · 배치 추천 '같은 프로파일 남은 슬롯'. 남은 것: 빈 GPU 배치 추천의 MIG 프로파일 장 수(용량 ÷ GB)는 기존 '추정(MIG 구성에 따라 다름)' 표기 그대로 · 'grid_a100-1-5cme' 같은 ME 꼴은 GB 해석 자체가 안 돼(기존) '프로파일 해석 불가'.
- A9(94 ① → 96 남긴 것 ④) Veeam 목록 잘림 → 보호 VM 수 → 판정 `veeam/backupCounts.js resultsTruncated`(판정 코어 하나 — veeamMatchFor 도 이것으로) · `veeamCount({ truncated })` → `partial:true` + `truncated:true`(n 은 하한 그대로) · 호출부 `routes/api/veeam.js` /veeam/backup-counts · vcBackup(서머리 · 세부) · `veeam/backupStatus.js backupRow` 잘림이면 `veeamAbsentUnknown`(대조에 없는 VM = 모름 — 미백업 · needGap · 나눔에 넣지 않음) + `veeamTruncated`(+ 서버 미수집과 겹치면 `veeamAbsentServers`) · 웹 `veeamBadge.js backupCell` 툴팁 `VEEAM_TRUNCATED_LINE`('* 부분(목록 잘림) — …') · `backupViewText.veeamStateOf(s, truncated)` → '부분(목록 잘림)' · `absentUnknownText(r)`(세부 화면 안내 — 잘림 · 서버 사유 구분) · BackupDetailTool · BackupSummaryTool · attentionList 호출부. 추이: 이 수를 적재하는 이력 없음(grep — backupTotals · veeamCount 호출부는 라우트뿐). 동작 변화: 잘린 결과가 있을 때만(정상 규모 화면 변화 없음). 남은 것: VM 화면 배지(`/veeam/badges`)는 잘림 표지를 싣지 않는다(대조에 없는 VM 이 그 화면에서는 여전히 '없음') · EM 결과는 잘림 표지가 배열이 아니라 대상 밖 · 서머리 CSV 의 veeamState 열은 'partial' 그대로(잘림 구분 없음).
- 바꾼 기존 시험: server `rebut96`(소스 계약 정규식 — veeamMatchFor 의 인라인 판정을 resultsTruncated 로 옮겨 위치 대조를 바꿈 · 의도 동일) · web `gpuAllocText.test.js`(placementCandidates skipped 객체에 migSlots:0 키 추가).
- 시험: 새 `server/test/decide3G3.test.js` 9건 · 관련 서버 63파일 493건(1 실패 = rebut96 소스 계약 → 고친 뒤 통과) · 웹 vitest 19파일 264건 통과 · eslint 바꾼 웹 7파일 오류 0(BackupSummaryTool:72 경고 1 — 기존). 변이 10/10(격리 사본).

### 결정(76~105 남긴 것 · 2026-11-20) 반증 1인 — G1(A1 · A6) · G2(A3) · G3(A9) 기록 초안

- **확정 결함 R1(중 · 데이터 손실 — G1 관찰 확인)**: `central/inventory.js inventoryWritable` 이 기동 때 읽기 오류였다가 다시 읽을 때 **손상**이면 `preserve:false` 로 창을 풀어
  다음 저장이 손상본(관리자 소유 지정 포함)을 **보존본 없이** 덮었다(재현 스크립트: `.corrupt.*` 0개 · 원본 소실 · 합친 기록은 '지금 메모리 소유를 그대로 둡니다' 뿐).
  기동 때 손상(보존 후 빈 캐시)과 비대칭. → 다시 읽기를 `preserve:true` 로 · 보존 실패(`backup` 없음)는 읽기 오류처럼 계속 막음(저장 거절 · 간격마다 다시) ·
  합친 결과 문구에 보존본 기본 이름. 함대(`central/fleet.js`)는 고치지 않음 — 기동 때 손상도 보존하지 않는 설계(순수 캐시 · TTL 30분)라 두 경로가 이미 같다(소스 시험이 둘을 고정).
- A1(registry-files): 가림 — 응답 경로는 `/tools/service-check` 하나(범위 계정 files 제거 · 문구 교체 — 130 D-c) · 사유는 요약 · 파일은 기본 이름 — 결함 없음.
  성능(관찰 · 낮음): `listRegistryLoadErrors` 는 요청마다 등록부 16개에 stat 1회 + 파일 없는 등록부마다 설정 폴더 readdir 1회(동기). 실측 호출당 0.5ms(폴더 100개) · 6.4ms(1,000개) · 33ms(5,000개).
  기존 'settings-files' 행도 같은 꼴(existsSync + 보존본 readdir — 등록 수가 더 많다). 화면 15초 폴링 · 뷰어 수만큼. 제안: 두 행이 한 호출 안에서 폴더 목록을 한 번만 읽게(후속 — 메인 판단). → 2026-12-17 결정 D1 로 처리(`withDirListingMemo`).
- A6: 감사 로그 상한(창마다 64) · 창은 프로세스당 한 번(기동 때만 막힘) · 공유 토큰 주체 'edge:(공유 토큰)' · logAudit 는 안에서 삼킴 + try — push 를 깨지 않음 — 결함 없음.
- A3: 옛 중앙 ↔ 새 엣지(결과 수 빠짐 → null '—') · 새 중앙 ↔ 옛 엣지(칸 없음 = 거짓) · 공유 토큰은 기록 자체 없음 · 인출마다 통째로 바꿔 표지가 남지 않음(인출이 멈춘 엣지는 마지막 기록 + 시각) · 읽기 오류 때 서명 '' 는 sigOf(32자) 와 맞지 않아 제거 대기를 풀지 않음 — 결함 없음.
- A9: 모름을 받는 함수(vmBackupView · markCounts · priorityCandidates)의 라우트 호출부 6곳 전부 행 표지에서 absentKnown — 표시 집계 · 우선순위 · VM 칸 · CSV/엑셀 문구 · 합계 · 서머리 집계(addSiteVm 은 vmBackupView 행) 모두 모름 — 결함 없음.
  남은 것(G3 보고와 같음): VM 화면 배지(`/veeam/badges`)는 잘림 · 첫 수집 전 서버 모두 '없음' 개념이 없다(기존부터 — A9 범위 밖).
- 새 시험 `server/test/decide3Rebut.test.js`(3 — R1 자식 프로세스 2단계(EBUSY 보존 실패 → 막음 · 회복 → 보존 후 저장) · R1 소스 · R2 A9 소비처 사슬 + 호출부 대조).
  변이 10/10(격리 사본 — 내 수정 3 + G1 · G2 · G3 가드 표본 7). 관련 기존 시험(인벤토리 참조 40파일 446건 · decide3G1/G2/G3) 통과.

## 서버 접속 · 서버 정보 · WinRM · 서버 명령 실행 — ‘버그 안 나올 때까지’ 점검 1~4회차(2026-11-20 · 사용자 ‘버그 안나올 때까지 디버깅’ · 범위 ‘이번 세션 기능 전체’ · 멈춤 ‘높음 · 보통 0건’ · 회차마다 5축 + 반증 1인 · 상한 4)

범위: v3.24 계층 계정 · v3.25 서버 정보 · 코어 `readServer` · WinRM HTTPS + NTLMv2 · v3.30 서버 명령 실행. 회귀 `server/test/serverAccessHunt{1,2,3,3b}.test.js` + 각 기능 시험(`serverAccess324` · `serverInfo325` · `winrm326` · `serverCmd330`) + 웹 `serverAccessText` · `serverCmdText` · `serverInfoText` · `serviceDownText`.
모듈 불변조건은 `server/src/{sshaccess,serverinfo,winrm,servercmd}/CLAUDE.md` 의 ‘점검’ 절.

### 1회차 확정(높음 2 · 보통 13 · 낮음 다수 — 커밋 25f04a5ee)
- **높음** S1/T1 계정 탐침 빠른 길이 ‘한 번이라도 성공한 판’ 이면 결과를 보지 않아 AD 비밀번호가 바뀐 뒤 N대에 N번(재현 6/6) → 신선도 60초 · 빠른 길도 결과 판정.
  T2 ‘한 대로 다시 확인’ 이 키 로그인 성공만으로 비밀번호 판 정지를 풀었다 → keptStop.
- **보통** T3 효력 계정 없는 승인 서버에 root + 빈 비밀번호 · W3/U1 끝 코드 표지가 stderr 2,000자 자르기에 잘림 · W2 출력 목록에 실행 못 한 서버 · U2 `//net` · `/./net` 우회 ·
  R3 Stream 정규식 겹침 · S3 진단 스냅샷 비밀번호 두 번 · T5 저장 전 확인 후보 OS · S2 지정 지우기 확인 없음 · W1 기능 0개 저장 · W4 서버 정보 폴링 · W5 kebab 손상 503 · U3 멀티패스 · U4 PS {value,Count} ·
  R2/T4 로그인 뒤 실패가 ‘모름’ 이라 직렬 · R1 WinRM 권한 401(판정은 그대로 · 안내만 — 실서버 미확인).

### 2회차 확정(높음 3 · 보통 12 · 낮음 다수 — 커밋 d477c1abd) — 절반이 1회차 수정이 만든 것
- **높음** H1 1회차 S1 수정이 만든 회귀: 만료된 메모리 정지 항목이 남아 1시간 뒤 N대 모두에(재현 20/20) · A1 집중 모니터링이 탐침 문을 지나지 않음(5세션 5회) ·
  B1 비밀번호를 보낸 뒤 로그인 시한이면 ‘모름’ → 대기자마다 하나씩 · 정지 없음 · 주기마다(재현 4 → 8).
- **보통** M1/Q1 1회차 수정(신선도 60초)이 만든 회귀: 법인 망이 끊기면 매 주기 직렬(40대 × 15초 ≈ 10분 · 대기자가 풀 자리를 쥠) → 탐침 순위 + ‘모름’ 3연속 건너뛰기 ·
  폴러 로그인 뒤 실패 표시 · C1 서버 단독 비밀번호 정지 미검사(설계 §4.2 ④) · D1 `/proc/self/root` 우회 · X-1 addrOnly root + 빈 비밀번호(bm-storage) · Q2 승인 서버마다 persist(666대 3.6초) ·
  W2-1 확인 대상 목록 · W2-2 ‘직접 켜야’ 판정 두 벌 표시 · F1 CPU 누적 평균 · F2 du 메모 · F3 NVMe 이름공간 묶기(1회차 U3 수정의 회귀).
- **판단**: C1 은 authGuard 규칙 3(‘수동 실행은 막지 않는다’)과 어긋나지만 이 기능 설계 §4.2 ④(서버 정지 검사)를 따랐다 — 서버 쪽 비밀번호를 고쳤으면 스토리지 ‘지금 수집’ 성공이 정지를 푼다.

### 3회차 확정(높음 2 · 보통 11 고유 · 낮음 다수 — 커밋 2a4cecd2e · cc1a77164) — 대부분 2회차 수정의 회귀
- **높음** F1 · R3-1 · N1 2회차 B1(‘sent’ 한 번에 계정 보류)이 아픈 서버 한 대로 같은 계정 정상 서버 전부를 매 주기 빼고 3주기면 정지 · 빠른 길 동시 sent 3대로 곧바로 정지(재현 100대 중 44 · 37/40 성공인데 정지) →
  한 대 sent 는 그 서버만 · 서로 다른 서버 2연속일 때만 계정 보류 · 같은 서버 되풀이는 그 서버 30분 · 빠른 길 sent 는 계정 판정 밖 · 풀기 세대.
  W3-1/R3-3 WinRM connection-split(0바이트)에도 passwordSent → 맞는 비밀번호 계정이 3번 만에 정지(재현) → split 은 송신 아님.
- **보통** W3-2 앞단 장비의 맨 5xx 를 로그인 성공으로(빠른 길 → 틀린 비밀번호 4회) → SOAP Fault 일 때만 · W3-3 SSH 폴러의 ‘모름’ 연속이 WinRM 읽기를 막음 → 통로별 ·
  R3-5 집중 모니터링 성공이 빠른 길을 늘 열어 둠(20회) → freshMs 10초 · F2 cause timeout 이 모든 화면에서 ‘로그인 거부’ · F3 탐침 문 결측 사유가 ‘키 설정’ ·
  F4 Windows 서버 단독 비밀번호 정지가 안 풀림 · F5 못 읽음 정지를 ‘거부’ 로 · R3-W2 ‘취소’ 뒤 ‘지우기’ 가 숨은 확인 서버로 · R3S-1 계정을 풀어도 탐침 서버만 서버별 정지로 빠짐.
- **범위 밖으로 남김** R3S-2 서버마다 같은 계정명 · 비밀번호를 단독으로 넣은 N대에 폴러가 주기마다 N번(v3.24 이전부터 — 폴러 일괄 문은 별건).
  → ✅ **정정 · 해결(2026-12-02)**: 일괄 문을 무의존 leaf `sshaccess/credGate.js` 로 옮기고 bm-storage(`collectMany` 안 — 중앙 · 엣지 위임 잡 · 중앙 PUSH) · bm-usage(주기마다)가 씌운다 — 6대 실측 6번 → 주기당 1번 ·
    연결 실패 3연속이면 이번엔 보류(`same-cred-unreached` · 사유 `gate-held`). 반증 1인이 첫 구현에서 8건 확정(높음 F1 답하지 않는 서버가 탐침 0순위로 고착 · 보통 F2 로컬 계정 수동 막힘 · F3 주기 중 변경 · F5 대기 직렬 · F8 엣지 경로 · 낮음 F6 · F7) →
    탐침 순서 거부 · 보낸 뒤 모름 맨 뒤 · 로그인 순간 해제 · 재확인 · 호스트키 건너뜀 · SSH 소요 대기 제외 · 엣지 경로 포함으로 고침(반증 스크립트 재실행: 매 주기 0대 → 첫 주기만 · 8번 → 2번 · 4.7초 → 3.2초 · p50 1,617 → 208ms).
    재반증(같은 1인): 위 F 는 닫힘 확인 · 새로 R1 bm-usage 오류 문구 300자 자르기가 호스트키 표지를 지워 건너뜀이 듣지 않음(결측 사유도 ssh-error — 예전부터) → `clipSshError` · R4 밀린 위임 잡이 잡마다 1번 → 한 번 받은 잡은 문 하나 ·
    정정: 서버 한 대 소요 `ms` 에서 대기를 뺀 것(F7 일부)은 과했다 — 대기자도 풀 자리를 쥐므로 주기 예측에는 넣는 쪽이 맞아 되돌림.
    회귀 `serverAccessR3S2.test.js`(가짜 sshd 실제 주기 · 변이 29/29). 남은 한계(사용자 결정 — F4): 서버별 정지가 N대에 다 걸리기까지 폴러마다 주기당 1번(누적 N번 — 같은 AD 계정은 공통 계정으로) ·
    R2 로컬 계정에서 한 대만 어긋난 주기에 recheck 가 그 뒤 서버를 한 번 보류(F3 막기와 맞바꿈) · R3 재시작 뒤 첫 주기 순서 기억 없음 · F6 블랙홀 첫 주기 연결 시한 × 3.

### 4회차 확정(높음 3 · 보통 8 고유 · 낮음 다수 — 이 PR) — 다시 3회차 ‘sent’ 재설계의 회귀가 중심
- **높음** H-1/R4S-2 느리지만 맞는 서버 두 대에 집중 → ‘서로 다른 서버 2연속’ 보류 → 330초에 계정 정지(80조합 중 70) ·
  H-2/보안 H2 빠른 길 sent 가 빠른 길을 닫지 않아 창 끝까지 틀린 비밀번호(98 · 120회 — 2회차 32) · H-3/보안 H1/R4W-1(b) 서버 한 대 계정은 30분 쉼 되풀이로 정지가 없다(3시간 18회).
  → **최종 설계**: 성공 없이 보낸 ‘sent’ 를 계정 단위로 합쳐 **3번이면 정지**(cause timeout · 서버 · 주기 무관 · 성공 하나면 0 · 사람이 풀면 새 세대) · 그 서버는 30분 쉼(빠른 길에서도 — L-1/R4S-1) ·
  빠른 길의 sent 는 빠른 길을 닫고 창마다 한 번만 센다 · 집중 모니터링 성공은 집중 전용 빠른 길(`okFocus`)만 연다(M2 — 일반 수집이 10초 창을 이어 쓰지 않게).
  남는 상한: 빠른 길로 이미 출발한 동시 시도는 막을 수 없다(창이 닫히기 전 출발분) — 시험이 상한을 고정(`serverAccessHunt3`).
- **보통** M1/R4W-1(a) 여러 대 6회 뒤 정지(→ 위 3회) · F4-1/F4-2/R4-W1 탐침 문이 보내지 않은 결측이 ‘iDRAC 미도달’ · ‘SSH 시한 초과 · 집중 후보’ 로 → 전용 결측 사유 `gate-held`(서버 · 중앙 · 웹 표 넷) ·
  R4-W2 변경 기록이 timeout 정지를 ‘로그인 거부’ 로 → detail 로 · R4S-3 bm-storage 중앙 수집에 장비 시한 없음(탐침이 멈추면 같은 계정 전부 무한 대기 — 재현) → `collectDeadlineMs` + signal ·
  R4W-3 인증서 · 채널 바인딩 · NTLM 꺼짐이 ‘모름’ 으로 세어져 승인 서버를 건너뜀 → `preAuthConfig` skip · R4W-4 SOAP 1.1 Fault 를 로그인 성공으로 → SOAP 1.2 · WSManFault 만 ·
  R4W-5 인증 뒤 200 SOAP 인데 ShellId 를 못 읽으면 sent → 로그인 성공.
- **낮음 고침** C auth-stopped 조치 문구(계정 정지 갈래) · L3 · L4 readServer · refs 문구 · L5/R4-W4 정지 칩 title · R4-W3 지우기 대기 중 승인 막대 · R4-W5 ServerInfoTool `|| 50`(numOrNull) ·
  L-2/R4W-2 서버 쉼이 판 · 풀기를 안 봄 → 판 열쇠 + 풀기 세대 · L-3 시계 역행(age ≥ 0).
- **낮음 남김(다음 점검 첫 후보)** L6 보드의 인증 정지 칩이 한 주기만 · L7/R4S-L2 집중 모니터링 ‘시작’ 이 계정 정지를 미리 보지 않음(실행 때는 탐침 문이 막는다) ·
  L-5 집중 시작이 서버별 정지를 봄(R3S-1 대칭 — 실행 결과는 같다) · 보안 L3 메모리 정지 쓰기 실패 재시도 없음(메모리 정지 1시간은 유지) · R4S-L3 `setBmServersInherit` 중복 id 되돌리기(호출부가 Set — 방어 겹) ·
  R4-W6 시한 행 두 번 셈(표시만).
- **멈춤 기준 판정(정직)**: 회차 상한 4에 닿아 멈췄다 — 4회차의 높음 · 보통은 모두 고치고 시험(변이 6/6 + WinRM ⑧ · R3S-1 변이)으로 고정했지만, **이 수정을 5회차가 다시 깨 보지는 않았다**.
  1~3회차 모두 직전 수정이 다음 결함의 절반 이상을 만들었으므로 ‘높음 · 보통 0건’ 을 확인했다고 말할 수 없다. 다음 점검은 4회차 최종 설계(성공 없는 sent 3회 · okFocus · 서버 쉼)부터 반증한다.

### 작업 방식 교훈
- 직전 회차 수정이 다음 회차 결함의 절반 이상을 만들었다(2회차 H1 · M1 · F3 · 3회차 F1 · R3-1 · N1 · N2 · W3-1) — 반증 1인이 ‘고친 방식’ 을 따로 깨 보는 것이 가장 많이 잡았다. 탐침 · 정지처럼 시간 축이 있는 상태는 만료 · 시계 역행 · 쓰기 실패 갈래를 시험에 같이 넣는다.
- 소스 대조 시험(정규식으로 호출 모양을 고정)은 옵션 하나를 더해도 깨진다 — 바꾸면 관련 시험 전량(4회차 179개 파일)을 돌린다.

## 88~105회차 — 회차 기록 원문(97~105회차 — 회차 초안을 통째로 붙인 것 · 2026-11-17 정리: 제목 단계만 내리고 내용은 그대로)

- 아래는 이전 세션이 회차 초안 파일을 그대로 붙인 것이다(바꾼 파일 · 돌린 테스트 · 분류표 포함). 문서 한가운데 `#` · `## audits.md 단락 초안` 제목이 목차를 깨뜨려 제목 단계만 내렸다.
  분류표의 현재 값은 테스트가 원본이다(`server/test/readErrorSweep97.test.js` · `envNumberSweep99.test.js`) — 아래 표는 그 회차 시점의 기록이다.

### 97회차 — 공통 스윕: 읽기 오류 ≠ 손상(남은 모듈)

#### audits.md 단락 초안

**공통 스윕 — 읽기 오류 ≠ 손상(97회차 · `readErrorSweep97`)**: 확정 14(높음 6 · 중간 6 · 낮음 2) · 추정 1 — `preserveCorrupt` 직접 호출 149개 파일을 전수 분류(공용 판정 41 · 자체 분리 14 · 관리자 초기화 2 · 캐시 22 · 다른 점검 범위 12 · 남긴 것 56).
고친 것 F1 `publicapi/keys`(읽기 오류에 연동 키 해시 원본을 보존본으로 옮기고 빈 목록을 **캐시** — 표지 없이 전 키 401 · 다음 발급이 한 건만 든 파일; 높음) ·
F2 `rma/agentSecrets`(법인 비밀번호 원본 이동 + 빈 목록 캐시 → 잡 서명이 표지 없이 빠짐; 높음) · F3 `collector/registry`(registryCore read 로 — 원본 이동 · 관리자 저장이 빈 목록에 한 건; 높음) ·
F4 bareos 8종(registry · settings · groups · policy · digest · health · rehearsal · edgeStore — 읽기 단계만 registryCore read, 쓰기 길목 `assertWritable`; health · rehearsal 상태 파일도 readJsonFile; 높음) ·
F5 issues 설정 3종 · `usage/settings`(`loadErr.clear()` 를 읽기 오류 재시도 중에는 건너뜀 — 30초 간격 유지 · 저장 409; 중간) ·
F6 `issues/store`(전 이슈 원본 이동 + 빈 목록 캐시 → 다음 등록이 ISS-1 부터 한 건만 든 파일; commit 이 409; 높음) · F7 `wiki/store`(같은 꼴; 높음) ·
F8 issues filters · sprints · templates · wiki templates(중간) · F9 `security/loginStore` · F10 `loginHistory`(읽기 오류에 **일부러** 보존본으로 옮기던 것 — 원본 유지 · 통째 쓰기 안 함 · 30초 재읽기 · 다시 읽히면 메모리 기록을 이어 붙임; 중간) ·
F11 `ipam/rangeStore`(읽기 오류가 mtime 캐시에 굳어 chmod 로 고쳐도 재시작 전까지 409; 낮음) · F12 `ipam/subnetNotes`(빈 맵 캐시로 재시작 전까지 409 · 안내 문구 '재시작하세요'; 낮음→중간) ·
F13 `bmusage/maint/store`(읽기 오류 뒤 판정 입력마다 디스크 재읽기 — 30초 간격; 중간) ·
F14 `guestdisk/settings` · `dirusage/settings`(읽기 오류 · 손상 → 기본 보관 일수 180 · 365일로 **이력 prune 이 늘려 둔 기간의 이력을 지움** · 다음 저장이 기본값 위에; prune 은 로드 오류 표지가 있으면 건너뜀 · 저장 409; 중간).
재발 방지 스윕: `preserveCorrupt` 직접 호출 파일 허용 목록(분류 · 사유) — 새 파일은 실패 · 'split' 분류는 공용 판정 표지가 실제로 있어야 함 · 고친 파일의 '읽기 + 보존 한 try' 재발 검사 · 이력 prune 의 표지 확인 검사.
변이 23/23(격리 사본에서 파일별 HEAD 되돌림). 기존 테스트 기대값 변경 1건: `bmusageAudit77` 정비 창 '읽기 오류 뒤 곧바로 다시 읽혀 풀린다' → 30초 간격 뒤 풀림(F13 의도된 변경 — 이 파일의 시계로 간격을 넘긴다). `rebut71` 의 `if (pruneDue())` 스윕은 코드 모양을 맞춰 그대로 통과.
**남긴 것**(다음 점검 후보 — 같은 꼴, 설정 · 원장): `svcmon/store`(감시 대상) · `relaytopo/store`(비밀) · `upgrade/settings`(토큰) · `upgrade/packageSettings`(비밀) · `security/guestScanScheduler`(비밀) ·
`storage/growthSettings`(보존 기간 — 읽기 오류도 손상) · `vmclone/store` · `central/svcmonAssign` · `svcmon/templates`(읽기 오류 뒤 내장본으로 덮음) · `upgrade/fleetBundle`(보관 목록) · `ipam/report` · `alerts.js` · `alarm-mutes` 외 표 참조(56개) ·
`sshaccess/state` 의 '읽기 오류 뒤 파일 없음' 이 오류를 지우지 않는 경계(추정 — 재시작 · 재읽기 라우트로 풀림) · 손상 뒤 재시작(보존본만 남음)한 guestdisk · dirusage 는 여전히 기본 보관 일수로 prune(결정 필요).
깊이 보지 못한 곳: 다른 점검 범위(veeam · gpu · auth · horizon · curuser · isidu · vcenter · net · metrics · logs · system · idrac · partfault · perf/settings · nsx · backup/stagedRestore) · web 화면의 loadError 표시(서버 응답만 늘렸다 — api-keys GET loadError).

#### 1번 표 — preserveCorrupt / backupCorrupt 직접 호출 파일(util/ 제외, 2026-11-17 작업 트리 · 149개)

##### 고친 것(97회차)

| 파일 | 담는 것 | 읽기 오류 때 예전 동작 | 위험 | 지금 |
|---|---|---|---|---|
| publicapi/keys.js | 연동 키 해시(api-keys.json) | 원본 → .corrupt · 빈 목록 **캐시**(표지 없음) | 비밀 · 전 키 401 · 다음 발급이 원본 자리 | F1 원본 유지 · 30초 재읽기 · 쓰기 409 · GET loadError |
| rma/agentSecrets.js | 법인 RMA 비밀번호(봉인) | 원본 → .corrupt · 빈 목록 캐시 | 비밀 · 서명 빠짐 · 다음 설정이 덮음 | F2 |
| collector/registry.js | 수집 서버 · 토큰 | 원본 → .corrupt · 표지(손상) | 비밀 · 관리자 저장이 빈 목록에 한 건 | F3 registryCore read · save assertWritable · 관리자 쓰기 409 |
| bareos/registry.js | 백업 대상 원장 | 원본 → .corrupt · 표지 | 원장 · 대조 틱 persist 가 빈 원장으로 쓸 수 있음(writeNow 가 load() 를 다시 부름) | F4 |
| bareos/settings.js | Director 접속(비밀) · 매핑 | 원본 → .corrupt | 비밀 | F4 |
| bareos/{groups,policy,digest,health,rehearsal,edgeStore}.js | 그룹 · 정책 수집본 · 메일 · 점검 · 복원 검증 · 대행 사본(비밀) | 원본 → .corrupt | 원장 · 설정 | F4(health · rehearsal 상태 파일 포함) |
| issues/{settings,autoCreate,alertIssues}.js | 이슈 설정 · 자동 등록 | 원본 → .corrupt · 저장 허용 | 설정 덮어씀 | F5 |
| usage/settings.js | 사용 기록 설정(보관 일수 · 제외) | 원본 → .corrupt(정리는 표지로 멈춤) | 설정 덮어씀 | F5 |
| issues/store.js | 전 이슈 | 원본 → .corrupt · 빈 목록 캐시 · 표지 없음 | 원장 · 다음 등록이 원본 자리(번호 1부터) | F6 commit 409 · issuesPersist.readError |
| wiki/store.js | 전 문서 · 판 · 휴지통 | 같음 | 원장 | F7 |
| issues/{filters,sprints,templates}.js · wiki/templates.js | 공유 필터 · 스프린트 · 템플릿 | 원본 → .corrupt · 빈 목록 캐시 | 다음 저장이 덮음 | F8 |
| security/loginStore.js | 로그인 실패 90일 | **일부러** 원본 → .corrupt | 감사 이력 | F9 |
| security/loginHistory.js | 로그인 성공 기록 | **일부러** 원본 → .corrupt | 감사 이력 | F10 |
| ipam/rangeStore.js | vCenter 별 스캔 대역 | 원본 유지 · 오류가 mtime 캐시에 굳음 | 재시작 전까지 409 | F11 30초 재읽기 |
| ipam/subnetNotes.js | 대역 용도 | 원본 유지 · 빈 맵 캐시 | 재시작 전까지 409 | F12 |
| bmusage/maint/store.js | 정비 창 | 원본 유지 · 간격 없이 매번 재읽기 | EIO 블로킹 | F13 |
| guestdisk/settings.js · dirusage/settings.js | 보관 일수 · 대상 | 원본 → .corrupt · 기본값 캐시 | **prune 이 기본 보관 일수로 이력 삭제** · 다음 저장이 덮음 | F14 |

##### 이미 공용 판정 · 자체 분리(손댈 것 없음)

- 공용 판정(split — 스윕이 표지 확인): agent/deployRegistry · auth/permissions · bmusage/{onboard/edgeApply,perfRules,portMap,settings,slo} · curuser/settings · gpu/settings · horizon/horizon · isidu/settings · logs/poller · net/monitor ·
  sanswitch/{directorMap,storageCheckSettings,storagePerfNotifyStore,storagePerfReportMail} · security/credentialStore · storage/inspect/schedule · svcmon/{alertSettings,logsettings} · cvp · pdu · sanswitch registry(직접 호출 없음).
- 자체 분리(own): bmusage/{annotations,compareSets,keyDecisions} · provision/saved · sshaccess/state · security/secretVault · upgrade/{signature,statusStore,signatureOverride} · xferspeed/{settings,poller} · vmhygiene/notifier · focusmon/{alerts,audit/settings}.
- 관리자 명시 초기화(admin): bmfolders/store · servicemap/store.

##### 캐시 성격(잃어도 다시 만들어짐 — 허용)

bareos/notify · bareos/install/job · bmfolders/edgeCopy · bmusage/perfAlerts · central/{pduEdge,tokenApplyJob,unsupportedServers} · diskbad/cursors · guestpart/notify · insights/portalDb · ipam/scanLog · issues/notify ·
release-notes · sanswitch/{errBaseline,flowJobs} · sshaccess/usage · storage/inspect/runner · storage/nodeLoadPoller · svcmon/{settingsSync,trial} · vmclone/notify · vmseries/db.
(위험: 발송 상태는 읽기 오류 뒤 같은 메일 1회 중복 가능 — 낮음)

##### 다른 점검 범위(97회차 제외)

auth/{auth,sessionState,ad} · backup/stagedRestore · security/peerTrust · isidu/{digest,notify} · metrics/vmperfDb · nsx/registry · vcenter/{order,registry} · veeam/snapDb (+ 직접 호출 없는 veeam · gpu · idrac 등록부).

##### 남긴 것(다음 점검 후보 — 읽기 오류에 원본을 옮기고 기본값 · 빈 값으로 돈다)

| 파일 | 담는 것 | 위험 |
|---|---|---|
| svcmon/store.js | 서비스 감시 대상 · 폴더 | 원장 — 다음 저장이 덮음(높음 후보) |
| relaytopo/store.js | 중계 토폴로지(비밀) | 비밀 · 표지 없음(높음 후보) |
| upgrade/settings.js · upgrade/packageSettings.js | 업그레이드 토큰 · 패키지 비밀 | 비밀 · 매번 읽음(표지 없음) |
| security/guestScanScheduler.js | 게스트 조사 예약(비밀) | 비밀 |
| storage/growthSettings.js | 증가량 보존 기간 | 읽기 오류도 손상(원본 이동) — 확정 시 최대값이라 prune 은 안전 |
| vmclone/store.js · vmclone/corpMounts.js | VM 복제 원장 · 마운트 | 원장 |
| central/svcmonAssign.js · central/agentConfig.js · central/agentGpuGuestConfig.js | 배정 · 엣지 설정 사본 · GPU 게스트(비밀) | 설정 |
| svcmon/templates.js | 템플릿 | 읽기 오류 뒤 내장본으로 **덮어씀** |
| upgrade/fleetBundle.js | 보관 번들 목록 | 목록에서 빠진 번들이 정리되지 않음(디스크) |
| ipam/{report,rangePolicies,settings,scanStore,changeLog,vcRangeMigrate}.js | 보고 · 정책 · 분류 · 스캔 · 변경 기록 · 이전 상태 | 설정 · 기록(vcRangeMigrate 는 읽기 오류 = 이전 안 함) |
| alerts.js · alarm-mutes.js | 알림 설정 · 뮤트 | 뮤트가 풀림 |
| 그 밖 | attach/store · backup/settings · bareos/{drRunner,install/bundleSource} · bmusage/tuning/overrides · cvp/settings · diskbad/settings · focusmon/{audit/service,store} · guestpart/settings · hostaccess/settings · insights/finops · inventory/osScanner · issues/inbox · linkcheck/settings · llm/config · ping/{settings,store} · reports/dailyReport · rma/{schedules,settings} · runtime-settings · sanswitch/perfSettings · security/loginMonitor · sshaccess/installed · storage/{inspect/store,intervals,usageMail} · svcmon/batches · toolcats/settings · tools/powerOffSettings · ui-settings · usermenu/store · vmseries/settings · wiki/userState | 설정 · 기록 |

- **보안 잔여 스윕 — 연결 시험 비밀 승계 전수 · 세션 보안 신뢰 사본 · 긴급중단 손상(98회차 · `securityResidual98`)**: 확정 6(중간 3 · 낮음 3) · 결정 구현 2(91회차 남긴 것 ① ③ 권장안) · 추정 0 —
  전수 표(저장 비밀을 쓰는 시험 · 진단 라우트 30여 곳): vCenter · NSX · iDRAC · Horizon(91) · PDU(78) · SAN · 스토리지(23 — 대량 시험 포함) · 수집 서버(`/collectors/test` — 토큰 없으면 URL 저장값 고정) ·
  Veeam · Veeam EM · CVP(단건 · 대량) · Bareos Director · 중계 토폴로지 · 베어메탈 온보딩 · 집중 모니터링 · 물리 GPU(저장 대상은 주소 · 계정 · 포트 모두 저장값) · 통합 계정(허용 호스트 목록) ·
  아이실론(device 인증은 등록부 주소 고정 · 계정은 대상 설정 — 설계) · 토큰 점검 probe(66회차) · LLM · AD(저장 비밀 없음)는 이상 없음.
  고친 것 **F1**(중간 · 재현 — 실제 HTTP) `routes/admin/deployLlm.js` 에이전트 ↔ 수집 서버 진단(collector-sync/probe)이 URL 이 다른 수집 서버를 id(collectorDatacenter · agentName · host)로 짝지어
  그 **수집 서버 토큰을 배포 대상 주소로** 보냈다 — 토큰 열람은 소유자 전용인데 관리자가 대상 이름만 맞추고 주소를 자기 서버로 두면 받아 낼 수 있었다(v2.480 S2 와 같은 꼴) → 수집 서버 토큰은 그 수집 서버의 저장 URL 로만(다르면 응답 centralUrl) ·
  **F2**(중간 · 재현 — 실제 SSH 서버) `routes/remote.js` 중계 SSH 자동배포 시험이 host · port 만 고정하고 username 은 요청값이라 **다른 계정명으로 저장 root 비밀번호를 보냈다**(가짜 sshd 가 attacker/저장 비밀번호를 받음) →
  저장 경로와 같은 `DEPLOY_ID_KEYS` accessMoved(포트 빈 칸 = 저장값) · 다르면 carry-refused · **F3**(낮음 · 재현 — 실제 HTTP) Data Plane 신원 키에 계정이 빠져(머리말의 '계정 등' 기준 위반) 계정명만 바꾼 저장 · 시험이
  저장 비밀번호를 다른 계정명으로 Basic 전송 → `DP_ID_KEYS` 에 username · 시험도 같은 판정 · **F4**(낮음 · 재현) `mail/settings.js nextSmtpPassword` 가 호스트만 신원이라 **포트**(같은 호스트의 1024 이상 리스너)·**계정**만 바꾸면 저장 비밀번호를 승계 →
  accessMoved(포트 · 계정 — save 와 같은 정규화) · 사유 accessChanged · **F5**(낮음 · 코드 경로 — 라우트 재현은 vCenter 로그인이 필요해 원문 대조) `gpu-guest/test` 가 입력 계정명이 저장 VM 계정과 달라도 그 VM 의 저장 비밀번호를 보냄
  (저장 경로 carriedPw v2.611 의 형제 누락) → 같은 판정으로 그 행 건너뜀 · **F6**(중간 · 재현) 긴급중단 상태(`emergency-stop.json`)가 백업 복원 대상이라 소유자 한 사람(OTP 없음)의 복원이 **2인 승인 긴급중단을 재시작 뒤 풀었다** → RESTORE_EXCLUDE.
  결정 구현(권장안): **91 ①** `security/securitySettings.js` 신뢰 사본 `security-session.trusted.json`(정상 읽기 · 저장 때 맞춤) — 못 읽으면(읽기 오류 · 손상 · 손상 뒤 없음) 직전 값 → 신뢰 사본 → ('파일 없음' 만) 기본값 →
  그 밖은 엄격 값(otp_only · 단일 세션 · 총 상한 8시간 · 나머지 기본) · `sessionSecurityRecovery()` · GET /security/session 에 recovery · 사본은 복원 제외(복원한 본 파일을 읽을 때 다시 맞춰진다) · archScan · config-doc 등재 ·
  **91 ③** `security/emergencyStop.js` 손상(JSON 아님 · 객체 아님)도 멈춤으로 캐시 · 원본을 옮기지 않음(재시작해도 멈춤) · 상태 corrupt · 화면 한 줄(ShutdownTool) · 2인 승인 해제로만 풀림.
  포탈 DB 안내 문구(dbGuideData) 3곳 정정(긴급중단 손상 · 복원 · 세션 보안 삭제/손상). 기존 테스트 기대값 변경 5건(의도): `authAdminAudit88` F1(손상 → 직전 값 · 처음 읽기 오류 → 엄격) · F2(손상 → 멈춤) ·
  `bareosSetupOtp2842` ①(손상 = 직전 값 · 파일 삭제가 기본값 복귀가 아님 — resetSec) · `audit2480` S8 · `securityAudit2026-09-13` H2(계정 변경도 비밀 폐기). 변이 15/15.
  · **남긴 것**: ① 세션 보안 화면(SessionSecurity.jsx)은 recovery 를 아직 말하지 않는다(서버 응답만) · 자가 점검(selfCheck)도 · ② 엄격 값의 운영 영향(전원 OTP 강제 등록 — 19회차 기록)은 본 파일 · 사본을 모두 못 읽을 때만 ·
  ③ `/collectors/test` · 물리 GPU 시험은 본문 주소 · 계정이 저장값과 달라도 조용히 저장값으로 시험한다(비밀 유출은 아님 — 91 ⓐ 처럼 거절할지) · ④ SMTP 의 secure · startTls 끄기(평문 AUTH)는 관리자 명시 선택이라 신원에 넣지 않음 ·
  ⑤ docs/CONFIG-FILES.md 재생성은 하지 않음(생성기 --check 가 이 회차 전부터 다른 파일 표지로 어긋나 있다 — 릴리스 때) · ⑥ 화면 변경 1곳(ShutdownTool 손상 문구) Chromium 미확인.
  · 깊이 보지 못한 곳: svcmon 대상(저장 비밀 없음 확인만) · focusmon 키 인증 경로 · 엣지 쪽 시험 대행(isidu-test 외).

### 99회차 기록 초안 — 공통 스윕: 환경 변수 수치 해석

#### audits.md 단락(초안)

**공통 스윕 — env 수치 해석(99회차 · `envNumberSweep99`)**: 확정 9(중간 5 · 낮음 4) · 추정 0 — `Number(process.env.X) || 기본값` 꼴(하한 `Math.max` 만 있는 것 포함)이 Infinity · '1e400' · 음수 · 2^31 초과를 통과시키던 **67개 파일 110곳**을 공용 해석기 `util/envNumber.js envPositive`(시한은 `{ max: ENV_INT_MAX }`, 합으로 setTimeout 에 들어가는 SAN 테스트 둘은 `ENV_INT_MAX / 2`)로 바꿨다(정상 값 · 기본값 · 0/빈 값 → 기본값 의미는 그대로, 범위 밖은 잘라 쓰지 않고 기본값 — 57회차 규칙). 고친 것 F1 `ROOMTEMP_STALE_MS` 음수 → 신선도 검사가 꺼져 죽은 서버의 마지막 온도를 '현재' 로 집계(roomTemp `maxAgeMs > 0` 분기 — 재현) · F2 `CENTRAL_PDU_TTL_MS` 음수 → 경계가 미래라 엣지 PDU 보고 전량 즉시 만료, Infinity → 영구 · F3 `AGENT_FLEET_WITHHOLD_MAX_MS` · `AGENT_GPU_GUEST_WITHHOLD_MAX_MS` · `PDU_PUSH_WITHHOLD_MAX_MS` Infinity → 보류 시한 소멸(루트 규칙 '보류에는 반드시 시한') · F4 `VC_KEEPALIVE_MS` −1 · Infinity → undici 'invalid keepAliveTimeout' 로 vCenter REST 요청 전부 실패(Client 생성 재현) · F5 `SANSW_TEST_PICKUP_MS`/`RESULT_MS` 3e9 · Infinity → `setTimeout(합)` 이 1ms 가 되어 SAN 연결 테스트가 즉시 '엣지 응답 없음'(Node 동작 재현) · F6 `SVCMON_XLSX_MAX_UNCOMPRESSED_BYTES` Infinity → xlsx 압축 폭탄 상한 꺼짐 · F7 `NSX_LIST_MAX_PAGES` Infinity → 페이지 반복 상한 꺼짐 · F8 `RMA_TEST_ALERT_STREAK` Infinity → 연속 실패 알림이 영영 안 뜸 · `RMA_MAX_OUTPUT` 음수 → 출력 상한 음수 · F9 그 밖 상한(바이트 · 행 · 에이전트 수 · 캐시) · 보존일(RMA · PDU)이 Infinity 로 무한 · 무보존이 되던 것. 실제 모듈 21개 상수를 자식 프로세스로 불러 '위험한 값 = 기본값 · 정상 값(기본×2) = 그대로' 를 대조(수정 전 사본에서 실패 — 변이 3/3). 재발 방지: 서버 소스의 `Number/parseInt/parseFloat(process.env…)` · `+process.env` 중 `clampIntervalMs(` 안이거나 같은 줄 `Math.max`+`Math.min` 이 아닌 것은 허용 목록(사유 — 검사됨 · 의미 0 · 담당 밖 · 정책) 밖이면 실패. 개선: `scripts/env-doc.mjs` 가 헬퍼 둘째 인자의 숫자 곱(`10 * 60_000`)을 계산해 적는다(예전 `|| 10 * 60_000` 은 첫 숫자 '10' 만 적혀 `POWER_CURRENT_STALE_MS` 기본이 '2' 로 보였다 — docs/ENV.md 재생성). 기존 테스트 3개(`bmUsageConcurrency2918` · `bmUsagePerf2550` · `bmUsageEnterprise2554`)는 소스 정규식이 옛 꼴을 읽어 새 꼴로 바꿨다(의도된 소스 형태 변경 — 기대 기본값 32 · 60000 그대로). **남긴 것**: 공용 · 담당 밖 파일 — `util/resilientFetch.js WAN_CONNECT_TIMEOUT_MS`(−1 · Infinity → undici 'invalid connectTimeout' 로 중앙↔엣지 요청 전부 실패 — 재현, 제안 높음) · `util/rateLimit.js API_RATE_LIMIT`(Infinity → 속도 제한 꺼짐) · `util/readCapped.js EDGE_*_MAX_BYTES` · `util/activityLog.js` 내부 `Math.max(50, …)`(Infinity 면 무한 — 호출부 4곳은 고쳤다) · `util/soapParsePool.js SOAP_PARSE_MIN_CHARS`(`Number(env || d)` — 숫자 아님 → NaN) · `store.js COLLECT_CONCURRENCY` · `proxy/registry.js` 포트 셋(envPort) · partfault · collector/registry · gpu · checksLogs · hardwareGpu · partFaults(다른 회차 진행 중) · `rma/agent.js` 의 `env.` 별칭 4곳(`RMA_CRED_CACHE_MS` · `RMA_OFFLINE_MINUTES` 하한만 — 스윕 정규식 밖) · `svcmon/pool.js` 워커 · 동시성 상한 없음(1e6 이면 그만큼 — 0 = 인프로세스 의미 때문에 손대지 않음) · `ipam/db.js IPAM_WRITE_MIN_ROWS`('0' = 항상 오프로드 의미 · 숫자 아님 → NaN). 결정 필요: `config.js PORT`(범위 밖이면 지금은 listen 이 던져 기동이 멈춘다 — envPort 로 바꾸면 조용히 4000). 깊이 보지 못한 곳: 값마다 소비처 전부를 따라가 실제 증상을 재현한 것은 F1~F8 뿐이고, 나머지 상한 · TTL 은 'Infinity 면 상한이 꺼진다' 는 식 수준의 판정이다 · `clampIntervalMs` 로 감싼 47곳은 범위 밖을 기본값이 아니라 상 · 하한으로 **잘라** 쓴다(57회차 규칙과 다름 — 의미 변경이라 유지).

#### 1. 전수 목록(수정 전 기준 · 주석 줄 제외 261곳)

분류: 공용(clampIntervalMs · offOrIntervalMs · reqTimeoutMs · envPositive) 47 · 닫힌 범위(Math.max+Math.min) 48 · Number.isFinite 검사 10 · 하한만 112 · 무검사 44. 고친 곳 110(67개 파일).

| 파일:줄 | 변수 | 쓰임 | 수정 전 해석 | 위험한 입력 시 | 조치 |
|---|---|---|---|---|---|
| linkcheck/db.js:43 | LINKCHECK_COUNT_CACHE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| linkcheck/db.js:45 | LINKCHECK_DETAIL_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| store.js:50 | COLLECT_CONCURRENCY | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| veeam/poller.js:21 | VEEAM_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| veeam/poller.js:23 | VEEAM_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| veeam/em/client.js:46 | VEEAM_EM_VM_BUDGET_MS | 시한(타이머) | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| veeam/em/poller.js:24 | VEEAM_EM_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| veeam/snapCollector.js:60 | VEEAM_SNAP_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| veeam/run/edgeOps.js:21 | VEEAM_RUN_PICKUP_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| veeam/run/runs.js:34 | VEEAM_RUN_TRACK_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| veeam/run/runs.js:35 | VEEAM_RUN_DEADLINE_MS | 시한(타이머) | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| mock/demo/bareos.js:63 | BAREOS_DEMO_RUN_MS | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| mock/demo/bareos.js:71 | BAREOS_DEMO_CANCEL_MS | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| mock/generator.js:78 | MOCK_SCALE | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| util/soapParsePool.js:21 | SOAP_PARSE_MIN_CHARS | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| util/snapCache.js:31 | SNAP_CACHE_PER_NAME | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| util/readCapped.js:47 | EDGE_EXPORT_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| util/readCapped.js:48 | EDGE_RESPONSE_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| util/loopLag.js:25 | LOOP_LAG_WARN_MS | 기타 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| util/loopLag.js:26 | LOOP_LAG_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| util/resilientFetch.js:136 | WAN_CONNECT_TIMEOUT_MS | 시한(타이머) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| util/resilientFetch.js:139 | WAN_MAX_CONNECTIONS | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| util/resilientFetch.js:153 | WAN_CONNECT_TIMEOUT_MS | 시한(타이머) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| util/resilientFetch.js:156 | WAN_MAX_CONNECTIONS | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| util/rateLimit.js:12 | API_RATE_LIMIT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| util/rateLimit.js:13 | API_RATE_WINDOW_MS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| bmstor/collect.js:148 | BMSTOR_CONCURRENCY | 동시성·주기당 개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| collector/remoteInventory.js:32 | COLLECTOR_REMOTE_SERVERS_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| collector/remoteInventory.js:305 | COLLECTOR_REMOTE_BYHOST_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| collector/state.js:44 | POWER_CURRENT_STALE_MS | TTL·신선도·보류 시한(비교) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| collector/registry.js:441 | CENTRAL_SELF_REGISTER_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| collector/registry.js:442 | CENTRAL_SELF_REGISTER_UNVERIFIED_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| diskbad/scan.js:28 | DISKBAD_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| diskbad/scan.js:29 | DISKBAD_MAX_ENTRIES | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| rma/testResults.js:20 | RMA_TEST_HISTORY_DAYS | 보존일 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| rma/testResults.js:22 | RMA_TEST_ALERT_STREAK | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| rma/jobs.js:62 | RMA_MAX_INSTANCES_PER_AGENT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| rma/jobs.js:63 | RMA_HEARTBEAT_PURGE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| rma/jobs.js:349 | RMA_MAX_OUTPUT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| rma/exec.js:17 | RMA_MAX_OUTPUT | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| rma/historyDb.js:15 | RMA_HISTORY_DAYS | 보존일 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| metrics/vmperfDb.js:37 | VMPERF_MAX_OPEN_DB | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| central/ingestStats.js:88 | INGEST_PLAIN_WARN_BYTES | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| central/ingestStats.js:89 | INGEST_PLAIN_WARN_STREAK | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/svcmonEdge.js:37 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| central/tokenCheckPull.js:31 | PORTALCHECK_PULL_TIMEOUT_MS | 시한(타이머) | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| central/tokenCheckPull.js:34 | PORTALCHECK_PULL_STALE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/agentConfig.js:30 | CENTRAL_AGENT_CONFIG_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/linkCheckEdge.js:25 | LINKCHECK_REPORT_LINK_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/linkCheckEdge.js:30 | LINKCHECK_REPORT_STALE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:18 | EDGELOG_KEEP_PER_AGENT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:19 | EDGELOG_LINE_CAP | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:20 | EDGELOG_MAX_AGENTS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:24 | EDGELOG_STATUS_ITEM_CAP | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:25 | EDGELOG_STATUS_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogStore.js:26 | EDGELOG_SNAP_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/svcmonSilence.js:28 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| central/bmPerfOpsPull.js:22 | BMUSAGE_PULL_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| central/ingestReject.js:43 | INGEST_REJECT_KEEP | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/pduEdge.js:97 | CENTRAL_PDU_TTL_MS | TTL·신선도·보류 시한(비교) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| central/edgeLogPull.js:24 | EDGELOG_PULL_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| central/bmUsageEdgePull.js:47 | BMUSAGE_PULL_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| central/bmUsageEdgePull.js:49 | BMUSAGE_PULL_STALE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeRecord.js:32 | CENTRAL_EDGE_DEVICE_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeRecord.js:33 | CENTRAL_EDGE_AGENT_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeRecord.js:34 | CENTRAL_EDGE_MAX_AGENTS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeRecord.js:35 | CENTRAL_EDGE_AGENT_EVICT_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/partFaultEdge.js:35 | PARTFAULT_EDGE_MAX_DEVICES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| central/partFaultEdge.js:43 | PARTFAULT_EDGE_DEVICE_PART_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| central/partFaultEdge.js:44 | PARTFAULT_EDGE_REPORT_PART_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| central/sanSwitchEdge.js:274 | CENTRAL_SANSW_ORPHAN_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogJobs.js:21 | EDGELOG_ACK_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| central/edgeLogJobs.js:23 | EDGELOG_REQ_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| agent/idracScanWorker.js:33 | AGENT_IDRAC_SCAN_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/curUserPush.js:30 | AGENT_CURUSER_CHUNK_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| agent/vmSeriesConfigPull.js:22 | AGENT_VMSERIES_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/edgeLogWorker.js:34 | AGENT_EDGELOG_POLL_MS | 주기·대기 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| agent/vmCloneWorker.js:31 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| agent/bmOnboardPull.js:20 | AGENT_BM_ONBOARD_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/veeamConfigPull.js:24 | VEEAM_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/partFaultConfigPull.js:20 | AGENT_PARTFAULT_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/logQueryWorker.js:17 | AGENT_LOGQ_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/veeamRunWorker.js:27 | AGENT_VEEAM_RUN_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/pingWorker.js:19 | AGENT_PING_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/captureWorker.js:17 | AGENT_CAPTURE_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/sanSwitchConfigPull.js:25 | SANSW_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/bareosConfigPull.js:24 | BAREOS_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/svcmonConfigPull.js:37 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| agent/bmMaintPull.js:21 | AGENT_BM_MAINT_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/curUserConfigPull.js:24 | AGENT_CURUSER_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/bmUsageConfigPull.js:28 | AGENT_BMUSAGE_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/cvpConfigPull.js:28 | CVP_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/bmstorWorker.js:21 | AGENT_BMSTOR_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/svcmonPush.js:44 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| agent/fleetPush.js:64 | AGENT_FLEET_WITHHOLD_MAX_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| agent/bulkDeploy.js:24 | AGENT_DEPLOY_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| agent/bmFoldersPull.js:18 | AGENT_BM_FOLDERS_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/vmSeriesPush.js:25 | AGENT_VMSERIES_CHUNK_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| agent/isiduConfigPull.js:23 | ISIDU_CONFIG_PULL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/configPush.js:23 | AGENT_CONFIG_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/configPush.js:58 | AGENT_CONFIG_PUSH_TARGET_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| agent/bareosOpWorker.js:34 | AGENT_BAREOS_OP_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| agent/gpuGuestPush.js:34 | AGENT_GPU_GUEST_WITHHOLD_MAX_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| ipam/db.js:27 | IPAM_WRITE_MIN_ROWS | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| ipam/db.js:65 | IPAM_DB_LOCK_RETRY_MS | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| ipam/scan.js:100 | IPAM_PING_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| bmusage/db.js:62 | BMUSAGE_COUNT_CACHE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/db.js:390 | BMUSAGE_INSERT_CHUNK_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/monthStore.js:56 | BMUSAGE_MONTH_MAX_OPEN | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/monthStore.js:948 | BMUSAGE_MONTH_COUNT_CACHE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/poller.js:63 | BMUSAGE_CONCURRENCY | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/poller.js:65 | BMUSAGE_DEVICE_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| bmusage/poller.js:92 | BMUSAGE_LIST_BUDGET | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/poller.js:102 | BMUSAGE_ENT_PER_RUN | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/poller.js:103 | BMUSAGE_ENT_PROBE_PER_RUN | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/edgePull.js:61 | BMUSAGE_ENVELOPE_MAX_BYTES | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| bmusage/monthMigrate.js:29 | BMUSAGE_MIGRATE_CHUNK_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| bmusage/collectors/idracEnterprise.js:39 | BMUSAGE_ENT_BUDGET_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| bmusage/collectors/idracEnterprise.js:41 | BMUSAGE_ENT_API_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| bmusage/collectors/idracEnterprise.js:43 | BMUSAGE_ENT_SSH_READY_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| bmusage/collectors/idracEnterprise.js:45 | BMUSAGE_ENT_CMD_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| bmusage/activityLog.js:14 | BMUSAGE_ACTIVITY_MAX | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| bmusage/notify.js:24 | BMUSAGE_ALERT_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| vcenter/restClient.js:85 | VC_KEEPALIVE_MS | 시한(타이머) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive(시한 max) |
| vcenter/soapClient.js:180 | PERF_COUNTER_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| relaycheck/poller.js:17 | RELAYCHECK_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| vmseries/db.js:35 | VMSERIES_MAX_OPEN_DB | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| vmseries/poller.js:44 | VMSERIES_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| vmtrack/db.js:699 | VMTRACK_RETENTION_DAYS | 보존일 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| portalcheck/tokenProbe.js:45 | PORTALCHECK_CONCURRENCY | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| portalcheck/tokenProbe.js:47 | PORTALCHECK_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| portalcheck/tokenProbe.js:57 | PORTALCHECK_BUDGET_MS | 시한(타이머) | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| guestdisk/poller.js:21 | GUESTDISK_CONCURRENCY | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| logs/db.js:46 | LOGS_META_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| logs/poller.js:28 | VCLOGS_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| logs/poller.js:242 | VCLOGS_BATCH_ROWS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| nsx/client.js:53 | NSX_LIST_MAX_PAGES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/zoning.js:448 | SANSW_ZONE_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/zoning.js:449 | SANSW_ALIAS_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/push.js:47 | SANSW_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| sanswitch/push.js:49 | SANSW_PUSH_PORT_LIMIT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/push.js:53 | SANSW_PUSH_CHUNK_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/push.js:61 | SANSW_PUSH_DEVICE_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/perfPush.js:31 | SANSW_PERF_PUSH_CHUNK_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/perfPush.js:32 | SANSW_PERF_PUSH_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/perfPush.js:36 | SANSW_PERF_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| sanswitch/poller.js:30 | SANSW_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| sanswitch/poller.js:37 | SANSW_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| sanswitch/testRuns.js:23 | SANSW_TEST_PICKUP_MS | 주기·대기 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| sanswitch/testRuns.js:24 | SANSW_TEST_RESULT_MS | 기타 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| sanswitch/flowJobs.js:45 | SAN_FLOW_SHOW_MS | 기타 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| sanswitch/collectors/fosSsh.js:108 | SANSW_CAPS_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| sanswitch/perfPoller.js:30 | SANSW_PERF_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| sanswitch/perfPoller.js:37 | SANSW_PERF_DEVICE_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| storage/collectors/powerstore.js:365 | STORAGE_POWERSTORE_LIST_LIMIT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| storage/activityLog.js:18 | STORAGE_ACTIVITY_MAX | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| storage/intervals.js:85 | (dyn) | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| bareos/edgeOps.js:21 | BAREOS_EDGE_PICKUP_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| idrac/roomTemp.js:42 | ROOMTEMP_STALE_MS | TTL·신선도·보류 시한(비교) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| idrac/roomTemp.js:52 | ROOMTEMP_STALE_CAP_MS | TTL·신선도·보류 시한(비교) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| idrac/redfish.js:129 | IDRAC_AUTH_CACHE_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| idrac/redfish.js:1266 | IDRAC_SENSOR_MEMBER_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| idrac/redfish.js:1344 | BMUSAGE_REPORT_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| idrac/redfish.js:1345 | BMUSAGE_MAX_REPORTS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| idrac/redfish.js:1574 | BMUSAGE_SENSOR_TTL_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| idrac/ome.js:192 | OME_POWER_CONCURRENCY | 동시성·주기당 개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| idrac/service.js:188 | POWER_CURRENT_STALE_MS | TTL·신선도·보류 시한(비교) | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| cvp/push.js:38 | CVP_PUSH_CHUNK_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| cvp/push.js:39 | CVP_PUSH_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| cvp/push.js:41 | CVP_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| cvp/push.js:134 | CVP_PUSH_MAX_ROUNDS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| cvp/client.js:42 | CVP_BODY_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| cvp/client.js:43 | CVP_DEVICE_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| cvp/client.js:51 | CVP_FOLLOW_MAX | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| cvp/client.js:52 | CVP_FOLLOW_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| cvp/client.js:201 | CVP_EVENTS_BODY_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| cvp/poller.js:79 | CVP_ZERO_PRUNE_HOLD_MS | 기타 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| index.js:473 | TRUST_PROXY | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| index.js:808 | SHUTDOWN_GRACE_MS | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| index.js:843 | SHUTDOWN_HARD_MS | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| horizon/sessionPoller.js:74 | HZSESS_NO_ENDPOINT_BACKOFF_MS | 기타 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| horizon/sessionActivityLog.js:15 | HZSESS_ACTIVITY_MAX | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| upgrade/fetchPackage.js:29 | UPGRADE_PACKAGE_MAX_BYTES | 상한·크기·개수 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| vmclone/vsOps.js:42 | (dyn) | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| isidu/push.js:34 | ISIDU_PUSH_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| isidu/push.js:36 | ISIDU_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| isidu/poller.js:51 | ISIDU_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| partfault/push.js:38 | PARTFAULT_PUSH_MAX_DEVICES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| partfault/push.js:39 | PARTFAULT_PUSH_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| partfault/poller.js:23 | PARTFAULT_POLL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| partfault/scan.js:184 | PARTFAULT_INV_MAX_AGE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| gpu/guestops.js:146 | GPU_GUEST_FILE_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| perf/stallWatch.js:117 | STALL_WATCH_MS | 기타 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| perf/stallWatch.js:121 | STALL_WATCH_HEAP_WARN_PCT | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| perf/hangLog.js:25 | PERF_HANG_LOG_MAX_LINES | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| perf/hangLog.js:26 | PERF_HANG_LOG_MAX_PER_MIN | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| perf/hangLog.js:34 | PERF_HANG_LOG_MAX_BYTES | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| perf/monitor.js:30 | PERF_INFLIGHT_MAX_AGE_MS | TTL·신선도·보류 시한(비교) | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| focusmon/runner.js:16 | FOCUSMON_MAX_STREAMS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| pdu/db.js:28 | PDU_RETAIN_DAYS | 보존일 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| pdu/push.js:39 | PDU_PUSH_WITHHOLD_MAX_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| pdu/poller.js:27 | PDU_CONCURRENCY | 동시성·주기당 개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| pdu/intervals.js:121 | (dyn) | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| svcmon/pool.js:26 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| svcmon/poller.js:24 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| svcmon/formats.js:92 | SVCMON_XLSX_MAX_UNCOMPRESSED_BYTES | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| svcmon/trial.js:39 | (dyn) | 기타 | Number.isFinite 검사 | Infinity 거름 · 큰 유한값 통과 | 허용 목록(사유) / 제안 |
| curuser/db.js:148 | CURUSER_COUNT_CACHE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| curuser/activityLog.js:15 | CURUSER_ACTIVITY_MAX | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| proxy/sshExec.js:227 | SSH_EXEC_MAX_OUTPUT | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| proxy/sshExec.js:383 | SSH_PTY_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| proxy/sshExec.js:384 | SSH_PTY_COLS | 기타 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| proxy/sshExec.js:562 | SSH_PAGER_MAX_PAGES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| proxy/registry.js:51 | PROXY_SSH_PORT | 포트 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| proxy/registry.js:60 | PROXY_PUBLIC_PORT_BASE | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| proxy/registry.js:61 | GUACD_HOST,GUACD_PORT | 포트 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| relaytopo/ops.js:18 | RELAYTOPO_SSH_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| relaytopo/ops.js:19 | RELAYTOPO_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| dirusage/scheduler.js:29 | DIRUSAGE_TICK_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| dirusage/scheduler.js:31 | DIRUSAGE_JOB_TIMEOUT_MS | 시한(타이머) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive(시한 max) |
| xferspeed/serve.js:21 | XFER_TEST_MAX_BYTES | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| insights/hwExport/render.js:18 | HW_EXPORT_SPEC_MAX | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| insights/serialLookup.js:42 | SERIAL_INDEX_CACHE_MS | TTL·신선도·보류 시한(비교) | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| insights/dbHealth.js:25 | DB_HEALTH_COUNT_MAX_BYTES | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| insights/dbHealth.js:29 | DB_HEALTH_FULL_MAX_BYTES | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| insights/dbHealth.js:32 | DB_HEALTH_QUICK_MAX_BYTES | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | **고침** envPositive |
| insights/portalDb.js:401 | PORTAL_DB_SAMPLE_MS | 기타 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| routes/central/pduSanRoutes.js:30 | RMA_CRED_RATE_PER_MIN | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| routes/api/checksLogs.js:432 | VCLOGS_EXPORT_MAX_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:336 | VM_USAGE_MAX_VMS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/toolsCapacity.js:475 | WASTE_EXPORT_MAX_REPORTS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/toolsCapacity.js:476 | WASTE_EXPORT_CHUNK | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/toolsCapacity.js:827 | TREND_CLUSTER_MAX_HOSTS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/toolsCapacity.js:1078 | WASTE_SPARK_MAX_VMS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/toolsCapacity.js:1183 | RIGHTSIZE_HEADROOM_PCT | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:1184 | RIGHTSIZE_MIN_DAYS | 보존일 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:1185 | RIGHTSIZE_MIN_COVERAGE_PCT | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:1186 | RIGHTSIZE_CAP_REDUCTION_PCT | 상한·크기·개수 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:1187 | RIGHTSIZE_READY_WARN_PCT | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| routes/api/toolsCapacity.js:1593 | ESXI_TEMP_SPARK_MAX | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/bmUsage.js:237 | BMUSAGE_PULL_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/perfClient.js:28 | PERF_CLIENT_COOLDOWN_MS | 기타 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/perfClient.js:32 | PERF_CLIENT_MAX_PER_HOUR | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/sanSwitch.js:534 | SANSW_PROBLEM_PORT_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | **고침** envPositive |
| routes/api/partFaults.js:266 | PARTFAULT_INCIDENT_EVENT_MAX | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| routes/api/hardwareGpu.js:266 | GPU_EXPORT_MAX_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| routes/api/hardwareGpu.js:343 | GPU_EXPORT_MAX_ROWS | 상한·크기·개수 | Math.max(하한, N||d) — 하한만 | Infinity·1e400 → 무한(상한·시한 무력화), 시한이면 2^31 초과 → 1ms | 허용 목록(사유) / 제안 |
| routes/api/compareMatrix.js:18 | COMPARE_MATRIX_MAX_CLUSTERS | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| routes/api/compareMatrix.js:19 | COMPARE_MATRIX_MAX_DATASTORES | 상한·크기·개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| config.js:92 | PORT | 포트 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| config.js:103 | POLL_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:192 | IDRAC_RAW_RETENTION_DAYS | 보존일 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| config.js:194 | IDRAC_TIMEOUT_MS | 시한(타이머) | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:203 | OME_POWER_DURATION | 기타 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| config.js:209 | TEMP_SAMPLE_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:219 | TEMP_RAW_RETENTION_DAYS | 보존일 | N||d — 무검사 | 음수·Infinity 그대로(검사 끔·전량 만료·상한 무력화 등) | 허용 목록(사유) / 제안 |
| config.js:295 | COLLECTOR_TIMEOUT_MS | 시한(타이머) | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:299 | COLLECTOR_PULL_CONCURRENCY | 동시성·주기당 개수 | Math.max+Math.min(닫힌 범위) | 없음(범위 닫힘) | 유지 |
| config.js:338 | AGENT_SCAN_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:346 | AGENT_INVENTORY_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |
| config.js:356 | AGENT_GUESTDISK_INTERVAL_MS | 주기·대기 | clampIntervalMs 등 공용(비유한→기본, 상·하한) | 없음(범위 닫힘) | 유지 |

### 100회차 — 97 · 98 · 99회차 반증 + 남긴 결정 구현

#### audits.md 단락 초안

**97 · 98 · 99회차 반증 + 결정 구현(100회차 · `rebut100`)**: 확정 4(중간 2 · 낮음 2) · 결정 구현 5 · 추정 0 —
고친 것 **F1**(중간 · 재현) `security/securitySettings.js`: 98회차 신뢰 사본의 '신규 설치 = 기본값' 판정이 본 파일만 보아, 본 파일이 없고(손상 보존 뒤 재시작 · 지움) 신뢰 사본이 **있는데 깨졌거나 읽기 오류**(EACCES · EISDIR)면
조용히 기본값(레거시 정책 · 단일 세션 끔 · 총 상한 무제한)으로 내려가고 recovery 도 없었다(머리말 ④ '그 밖은 엄격 값' 위반 — S-07 ③ 과 같은 규칙) → 두 파일 모두 없을 때만 기본값 ·
**F2**(중간 · 재현) `backup/stagedRestore.js reconcileForApply`: 본 파일이 없거나 깨졌을 때 돌고 있는 값은 신뢰 사본인데 복원은 기본값과 견줘, 사본의 otp_only · 단일 세션 · 8시간 · 소유자 목록을
백업의 약한 값(레거시 · 끔 · 무제한 · 소유자 추가)으로 **OTP 없이** 내렸다(98회차가 만든 같은 파일의 다른 경로) → 신뢰 사본과 견줌 · 사본을 못 읽으면 이 파일만 적용하지 않음(91회차 규칙) · 둘 다 없으면 예전과 같다(재해 복구) ·
**F3**(낮음 · 재현 — 97회차 추정 확정) `sshaccess/state.js`: 읽기 실패 뒤 파일이 없어지면 checkCorruptOnly 가 '이미 오류' 로 돌아가 읽기 실패 표지가 남아 키 접속 정지 · 쓰기 거절이 OTP 재읽기 · 재시작 전까지 풀리지 않았다 →
읽기가 되면 읽기 실패에서 온 오류만 거두고 지금 파일 상태로 다시 정한다(보존본만이면 다시 잠금) · **F4**(낮음) guestdisk · dirusage 설정의 읽기 오류 · 손상 사유 문구가 '이력 정리를 멈춥니다' 였다(97 메인 검토 뒤 실제로는 저장 상한 3650일로 정리) → 사실대로.
결정 구현(권장안): **97 ③** guestdisk · dirusage — 본 파일이 없고 그 설정의 손상 보존본이 남아 있으면(재시작 뒤) 같은 표지(`corruptKept` — 정리는 RETENTION_MAX_DAYS · 저장은 허용 · 저장하면 풀림 · `util/registryCore corruptOnlyReason` 재사용) ·
**98 ③-1** 세션 보안 recovery 를 자가 점검(`session-security` → warn + 한 줄)과 설정 › 세션 보안 화면(한 줄 — 읽기 오류면 권한 먼저)이 말한다(이름표 서버 · 웹 두 벌 → 테스트가 대조) · 개선: 자가 점검의 데모 세션 모드가 없는 필드(demoSessionMode)를 읽어 늘 '기본' 이던 것 ·
**98 ③-2** `/collectors/test` · `/gpu-physical/test` 가 저장 비밀을 쓸 때 본문 주소(· 포트 · 계정)가 저장값과 다르면 조용히 저장값으로 시험하던 것 → `carry-refused`(91ⓐ · 98 F2 와 같은 규칙 — 같은 주소의 표기 차이 · 빈 칸은 저장값) ·
**99 남김** `proxy/registry.js` 포트 셋 envPort · `collector/registry.js` 자기등록 상한 envPositive(99 허용 목록 두 줄 삭제).
반증에서 이상 없음: 97 publicapi/keys · rma/agentSecrets · collector/registry(자동 경로 · 강제 토큰 · CSV · 데이터센터 매칭 모두 거절 경로를 탄다) · issues/wiki store(라우트 fail 이 409 사유를 싣는다 · 자동 등록은 try 안) · loginHistory · usage/issues 설정 ·
98 F1(collector-sync 적용의 central-to-target 은 URL 일치로만 짝짓는다) · SMTP 포트 빈 칸 · 99 의 '0 = 끔' 의미 변경(옛 꼴도 `||` 라 0 은 기본값이었다 — 바뀐 것은 음수 · Infinity 뿐) · 시한 `{ max }` 누락(비교 전용 상수뿐 — 타이머로 가는 것 없음).
변이 11/11(격리 사본). 기존 테스트 기대값 변경 없음.
**남긴 것**: ① 긴급중단 손상 = 멈춤은 로그인 기능이 꺼진 설치(AUTH_ENABLED=false — 2인 승인 불가)에서 해제 길이 '파일 지움 + 재시작' 뿐인데 화면은 2인 승인 해제만 안내한다(낮음 — 화면 문구 · 메인 판단) ·
② envPositive 의 기본 max 가 Infinity 라 개수 · 상한 env 에 '1e300' 같은 유한한 큰 값은 그대로 통과한다(Infinity 와 같은 효과 — 공용 util 제안: 기본 max = ENV_INT_MAX) ·
③ 본 파일 손상 + 신뢰 사본 없음(엄격 값으로 도는 중)에서의 복원은 여전히 기본값과 견준다(엄격 값은 비상 값이라 재해 복구를 막지 않는 쪽으로 둠) ·
④ guestdisk · dirusage 의 settingsLoadError 사유는 화면에 실리지 않는다(설정 상태는 damaged() 로 손상 보존본만 표시).
깊이 보지 못한 곳: bareos 8종(101회차 진행 중 — 읽기만) · 97 의 ipam rangeStore · bmusage/maint 는 diff 대조만 · 화면 변경 1곳(SessionSecurity 한 줄) Chromium 미확인.

#### 바꾼 파일
- server/src/guestdisk/settings.js · server/src/dirusage/settings.js — 결정 97 ③ · F4 문구
- server/src/sshaccess/state.js — F3
- server/src/security/securitySettings.js — F1
- server/src/backup/stagedRestore.js — F2
- server/src/security/selfCheck.js — 결정 98 ③-1 · 데모 세션 모드 문구
- web/src/views/sessionSecurityBody.js · web/src/views/SessionSecurity.jsx — 결정 98 ③-1(화면)
- server/src/routes/admin/collectorsDc.js · server/src/routes/admin/gpuGuest.js — 결정 98 ③-2
- server/src/proxy/registry.js · server/src/collector/registry.js — 99 남김
- server/test/envNumberSweep99.test.js — 허용 목록 두 줄 삭제(collector/registry · proxy/registry)
- server/test/rebut100.test.js — 새 회귀 11

#### 돌린 테스트
- rebut100 11/11 · 관련 서버 테스트 138개 파일 1213/1213 · securitySettings · stagedRestore · security-session 참조 46개 파일 413/413 · envNumberSweep99 6/6 · 웹 vitest(sessionSecurityBody · audit2744l) 6/6 · eslint 2파일 통과
- 변이 11/11: guestdisk · dirusage corruptKept · sshaccess readFailed · selfCheck warn · collectors carry-refused · gpu-physical carry-refused · proxy envPort · collector envPositive · 문구 스윕 · securitySettings 사본 있음 → 엄격 · stagedRestore 사본 비교

- **Bareos 3차(101회차 · `bareosAudit101`)**: 확정 3(중간 1 · 낮음 2) · 추정 0 · 개선 2 — 고친 것
  F1(중간 · 데이터 손실 · 재현) 재설치의 0단계(초기화)와 전부 되돌리기는 **그 서버의 Bareos 전체**를 지우는데, 함께 쓰는 vCenter 확인(53회차 N4) · 대상 수(`ledgerTargets`) · M4 · 0단계 다시 하기가
  **그 Director id 하나**만 셌다 — 같은 서버를 가리키는 Director 등록이 둘이면(같은 주소 · 다른 콘솔 이름: 52회차 D1 이 같은 Director 에 둘째 vCenter 를 거부한 뒤 둘째 서비스를 같은 서버의 새 등록으로 묶는 경우)
  다른 등록의 vCenter 잡 설정 · 실행 기록이 확인 없이 지워졌다(재현: sharedVcenters [] · ledgerTargets 1 · 시작 성공 / 되돌리기 M4 통과) →
  `install/targets.js sameServerDirector`(정확한 주소 · 한쪽 짧은 이름 · 루프백은 담당 엣지 — resetTarget 의 거부 쪽 대조보다 좁다) 하나로 `sharedOfDirector` · 시작 · 0단계 다시 하기 · M4 가 같은 서버의 Director 를 모두 센다 ·
  재설치 작업에 서버 주소 · 이름(`serverIds`)을 남긴다 · M4 의 '설정 못 읽음 503' 분기는 loadSettings 가 던지지 않아 닿지 않았다 → `settingsLoadError()` 로 · 화면 문구 '이 Director 를 함께 쓰는' → '이 서버의 Bareos 를 함께 쓰는' ·
  F2(낮음 · 재현) 수동 조회도 `_tick` 을 세서, 범위 계정 · 조회 전용 계정(52회차 D2)의 '지금 조회' 가 주기 대조 차례(`_tick % 10 === 1`)를 차지하면 그 조회에서 빠진 Director 는 대조(reload 로 다시 켜진 잡 끄기 · 스케줄 실행 반영)가
  다음 차례(10틱 — 기본 10분)까지 밀렸다 → 그 Director 를 `_reconcileDue` 에 두어 다음 틱에 대조 ·
  F3(낮음 · 재현) 55회차 #9 잘린 조회(partial)의 진행 중 VM 을 KPI · 필터 · CSV · 그룹은 '모름' 으로 세는데 법인 상세의 행 결과 칩 · 'N일+' 표시 · 폴더 줄 집계(`buildBareosTree` — '실패 n' · 막대)는 옛 결과를 그대로 셌다 →
  `bareosViewText.rowResultKnown` 하나 · 폴더 집계도 corpCounts 와 같은 수(서버 · 웹 대조).
  개선: I1 53회차 S1 이 Director 조회 실패 법인에 `bareos` 를 null 로 넘겨 Backup Detail · Summary '다음 예정' 에서 Director 스케줄 회차(정책 수집본 — 조회 결과가 아니다)가 빠졌다 → 원장(ledger)으로(백업 일정 화면과 같게) ·
  I2 N4 확인 문구가 같은 서버 범위를 말하게.
  변이 검증 14/14(F1 7 · F2 3 · F3 3 · I1 1 — 격리 사본). 기존 시험 기대값 변경: `fullAudit52` 52회차 F4 소스 단언 2줄(그 Director 하나 → 같은 서버 Director 집합 — 의도된 변경).
  **결정 필요**: D1 은 Director **id** 로만 묶음을 본다 — 같은 주소:포트에 콘솔 이름만 다른 등록을 더하면 'Director 하나에 vCenter 하나' 를 그대로 우회한다(F1 은 그 상태의 삭제 위험만 막았다 · 같은 주소:포트를 한 Director 로 볼지 사용자 결정) ·
  일일 요약 메일(`digest.js`)은 잘린 조회(aborted · 읽은 행 있음)를 법인 전체 '모름' 으로 센다 — 현황판 · Summary(53회차 N1 · 55회차 #9 — 진행 중 VM 만 모름)보다 보수적이라 고RTT 법인의 실패 수가 메일에서 빠질 수 있다(일관화 여부).
  **남긴 것**: 0단계 다시 하기의 같은 서버 판정은 작업 기록의 주소(SSH · 서버 주소 · 이 판부터 serverIds)만 본다 — 이 판 전에 시작한 재설치 작업은 서버 이름(호스트 이름)으로 등록된 다른 Director 를 못 볼 수 있다 ·
  Director 를 서로 다른 이름(IP 와 별칭 DNS)으로 등록하면 같은 서버로 보지 못한다(이름 해석 없음).
  깊이 보지 못한 곳: `manage/apply.js` 원격 셸 본문 · `autoSetup.js` 되돌리기 · `groupRunner` · `drRunner` · 엣지 대행 회신 정제(`edgeResult.js`)의 새 종류 · 웹 BareosSettings 매핑 표 화면(Chromium 미실시).

### 102회차 기록 초안 — env 수치 스윕 잔여(99회차가 공용 · 담당 밖으로 남긴 것) + 100회차 반증 제안(envPositive 기본 max)

#### audits.md 단락(초안)

**공통 스윕 2 — env 수치 잔여(102회차 · `envSweep102` · `envNumberSweep99`)**: 확정 11(중간 6 · 낮음 5) · 추정 0 — 99회차가 공용 · 담당 밖으로 남긴 꼴을 고쳤다. 고친 것 F1 `util/resilientFetch.js` `WAN_CONNECT_TIMEOUT_MS`=−1 → undici Agent 가 검사 없이 연결 시한 fast timer(약 0.5초 눈금)에 넣어 연결 수립이 1초를 넘는 법인(RTT 800ms — TCP + TLS)의 중앙↔엣지 요청이 전부 'Connect Timeout Error'(lookup 1.5초 지연으로 재현 · 20000 은 성공), Infinity → 연결 시한 소멸, `WAN_MAX_CONNECTIONS`=−1 → 첫 요청 'invalid connections'(재현) — **정정**: 99회차 기록의 "'invalid connectTimeout'" 은 Client 를 직접 만들 때의 문구이고 Agent 경로에서는 위처럼 짧은 시한으로 실패한다(결과 — 중앙↔엣지 실패 — 는 같다) · F2 `util/rateLimit.js` `API_RATE_WINDOW_MS`=Infinity → 창이 영영 안 바뀌어 한도에 한 번 닿은 IP 가 재시작 전까지 429(`Retry-After: Infinity` — 하루 뒤도 429 재현), `API_RATE_LIMIT`=Infinity → 제한 꺼짐 · F3 `util/readCapped.js` `EDGE_EXPORT/RESPONSE_MAX_BYTES`=Infinity → 이 모듈이 막던 gzip 폭탄 상한이 꺼짐 · F4 `util/soapParsePool.js` `SOAP_PARSE_MIN_CHARS` 숫자 아님 → NaN(작은 XML 까지 전부 워커) · Infinity → 큰 XML 도 인라인('0' = 항상 오프로드 의미는 유지) · F5 같은 파일 `SOAP_PARSE_WORKERS`=Infinity → `for (i < Infinity) new Worker()` 로 **첫 큰 SOAP 응답에서 메인 스레드가 멈춤**(4초 뒤 강제 종료 재현 — 정상 6 은 7ms) · 1e4 → 스레드 1만 · 숫자 아님 · 음수 · 공백 → 0(오프로딩 꺼짐)으로 읽던 것(99 스윕이 `const env = process.env.X; Number(env)` 꼴을 못 봐 남았다 — 상한 64, 그 밖 기본값) · F6 `store.js` `COLLECT_CONCURRENCY`=Infinity → `util/pool.js` 가 유한하지 않은 limit 을 1 로 읽어 vCenter 28곳 수집이 **하나씩 차례로**(동시성 최고 1 재현) · F7 svcmon 워커 · 틱을 pool · poller · capacity 가 따로 읽었다 — `SVCMON_WORKERS=0.5` → `Array.from({ length: 0.5 })` 가 빈 배열이라 **runBatch 가 점검을 하나도 돌리지 않고 []**(재현), 빈 값 → pool 인라인 · capacity 기본 3, 1e6 → 청크 수만큼 스레드(3,000건 12개 · RSS 175→360MB 재현), `SVCMON_CONCURRENCY=`/`SVCMON_PROC_CONCURRENCY=` → 동시성 1, `SVCMON_MAX_PER_TICK=` → 폴러 100 · 용량 천장 4000 기준(재현) → 판정을 `svcmon/capacity.js`(`workersFromEnv` · `tickMsFromEnv` · `maxPerTickFromEnv`) 하나로, '0' = 인라인 의미는 유지, 상한 워커 64 · 소켓 1만 · 프로세스 1천 · 배치 10만 · F8 `ipam/db.js` `IPAM_DB_LOCK_RETRY_MS`=Infinity → `> 0` 검사를 통과해 잠금 오류 한 번에 **재시작 전까지 IP 관리 DB 를 다시 열지 않음**(30일 뒤 blocked 재현), `IPAM_WRITE_MIN_ROWS` 숫자 아님 → NaN('0' = 항상 오프로드 의미 유지) · F9 `rma/agent.js` 별칭 `env.RMA_CRED_CACHE_MS`=Infinity → 받은 계정 비밀을 메모리에 영원히(중앙에서 바꾼 · 회수한 계정을 계속 씀) · `RMA_OFFLINE_MINUTES` 같은 정리 · F10 상한 env Infinity → 상한 꺼짐: `PARTFAULT_EDGE_MAX_DEVICES/DEVICE_PART_MAX/REPORT_PART_MAX`(엣지 수신 계약) · `PARTFAULT_PUSH_MAX_DEVICES` · `GPU_GUEST_FILE_MAX_BYTES` · `VCLOGS_EXPORT_MAX_ROWS` · `GPU_EXPORT_MAX_ROWS` · `PARTFAULT_INCIDENT_EVENT_MAX` · `LOOP_LAG_WARN_MS` · `util/activityLog.js` 내부 `Math.max(50, …)`(마지막 방어) · F11 `partfault/scan.js` 가 `PARTFAULT_INV_MAX_AGE_MS` 를 `idrac/serverParts.js INV_STALE_MS` 와 다른 식으로 읽어 Infinity 면 스캔은 영원히 '신선' · 상세 화면은 상한으로 잘린 값 → 같은 `clampIntervalMs(…, 90분, 1분)`. 공용 해석기 추가: `util/envNumber.js envNonNegative`(0 이 의미인 키 — 빈 값은 미지정). **100회차 반증 제안 반영**: `envPositive` · `envNonNegative` 기본 max 를 Infinity → `Number.MAX_SAFE_INTEGER`(`ENV_DEFAULT_MAX`) — '1e300' 같은 유한 거대값이 통과해 개수 · 상한 · 동시성이 사실상 꺼지던 것(ENV_INT_MAX 를 기본으로 하지 않은 이유: 2GB 넘는 정당한 바이트 상한이 기본값으로 떨어진다 — 시한은 호출부 `{ max: ENV_INT_MAX }` 그대로). 스윕 넓힘(`envNumberSweep99`): 별칭(`const env = process.env` · `fn(env = process.env)`) · 지역 변수(`const raw = process.env.X` 뒤 8줄 안의 `Number(raw)`) · 구조 분해 · `Number.parseInt/parseFloat` 도 잡는다(넓힌 정규식 자체 시험 포함) — 새로 드러난 5곳(exportBusy · idracTrend · bmstor/history 둘 · routes/central · rma RMA_PRIORITY)은 전부 바로 뒤 검사가 있어 사유와 함께 허용, 고친 줄 22개는 허용 목록에서 지웠다. 반증(결함 아님): `veeam/em/client.js VEEAM_EM_VM_BUDGET_MS` 는 `Math.min(n, 600_000)` 으로 닫혀 큰 유한값도 10분 · `mock/demo/bareos.js` 두 키는 유한 + 닫힌 범위(데모) — 손대지 않음. 변이 12/12(격리 사본 — 고친 줄을 하나씩 되돌리면 새 테스트 또는 넓힌 스윕이 실패). docs/ENV.md 재생성(부수 효과로 기본값 오기 4곳 정정: `EDGE_EXPORT_MAX_BYTES` '64' → 67108864 · `EDGE_RESPONSE_MAX_BYTES` '16' → 16777216 · `GPU_GUEST_FILE_MAX_BYTES` '8' → 8388608 · `RMA_CRED_CACHE_MS` '10' → 600000 · `IPAM_DB_LOCK_RETRY_MS` 빈칸 → 30000). **남긴 것**: `scripts/env-doc.mjs` 가 `|| 10 * 60_000` 꼴(헬퍼 아닌 `||` 뒤의 곱)을 아직 첫 숫자만 읽어 ENV.md 기본값 22곳이 틀리다(`VEEAM_RUN_DEADLINE_MS` '24' 등 — 99 · 100회차 파일이라 제안) · env-doc 가 주석 속 `process.env.X` 를 키 `X` 로 싣는다(보안 분류의 가짜 행 — 같은 파일) · pyportal `hub/config.py _env_float` 는 'nan' · 'inf' 를 상한(30초 등)으로 잘라 쓴다(닫힌 범위라 위험 없음 — 57회차 '기본값' 규칙과만 다름, pyportal 릴리스 비용으로 보고만) · 웹 `import.meta.env` 수치 해석 0건. 깊이 보지 못한 곳: `numOrNull(process.env…)` 꼴 약 30곳은 스윕 밖(Infinity 는 거르지만 음수 · 거대값은 각 줄의 검사에 기댄다 — 표본 10곳은 검사가 있었다) · 상한 F10 은 'Infinity 면 상한이 꺼진다' 수준의 판정(소비처 증상 재현은 F1 · F2 · F5 · F6 · F7 · F8).

#### 재현 메모

- F1: `scratchpad/r102_undici2.mjs` — undici 6.28.1 Agent, lookup 1.5초 지연: connectTimeout −1 · −1000 → UND_ERR_CONNECT_TIMEOUT, Infinity · 20000 → 200. connections −1 → UND_ERR_INVALID_ARG 'invalid connections'.
- F2: `scratchpad/r102_rate.mjs` — API_RATE_LIMIT=2, WINDOW=Infinity: [통과, 통과, 429, 하루 뒤 429(Retry-After Infinity)] / WINDOW=60000: 하루 뒤 통과.
- F5: `scratchpad/r102_soap.mjs` — SOAP_PARSE_WORKERS=6 → 74ms 종료, Infinity → 4초 SIGKILL.
- F6: poolSettled(28, Infinity) 동시성 최고 1 / 8 → 8.
- F7: `scratchpad/r102_svcpool.mjs` — 0.5 → results 0 · '' → pool 0 · capacity 3 · 1e6 → 스레드 12 · RSS 360MB(4 → 175MB). 수정 전 사본: `SVCMON_CONCURRENCY=` → sockLimit 1 · procLimit 1 · maxPerTick 100 · capCeiling 800 · WARM 60000.
- F8: createLockRetry(Infinity).onFail(lock) → 30일 뒤 blocked true.

#### 변이(격리 사본 `scratchpad/r102_iso2`)

M1 WAN_CONNECT_TIMEOUT_MS · M2 API_RATE_WINDOW_MS · M3 SOAP_PARSE_WORKERS · M4 SVCMON_WORKERS(pool) · M5 EDGE_EXPORT_MAX_BYTES · M6 SOAP_PARSE_MIN_CHARS · M7 COLLECT_CONCURRENCY · M8 IPAM_DB_LOCK_RETRY_MS · M9 RMA_CRED_CACHE_MS(별칭 — 넓힌 스윕) · M10 PARTFAULT_EDGE_MAX_DEVICES · M11 SVCMON_MAX_PER_TICK(poller 별도 판정) · M12 ENV_DEFAULT_MAX=Infinity → 전부 실패(잡힘) 12/12. 수정 전 HEAD 사본(`r102_iso`)에서 envSweep102 7/9 실패.

### 103회차 — 읽기 오류 ≠ 손상 스윕 잔여(97회차가 남긴 56개 중 21개)

#### audits.md 단락 초안

**공통 스윕 잔여 — 읽기 오류 ≠ 손상(103회차 · `readErrorSweep103`)**: 확정 21(높음 9 · 중간 9 · 낮음 3) · 추정 4 — 97회차 '남긴 것' 56개 중 위험 순 21개를 공용 판정(util/jsonFileRead.js `makeJsonFileReader` · `readJsonFile` · settingsLoadError `readError`)으로 옮겼다. 꼴은 같다: 읽기 오류(EISDIR 재현)에 원본을 `.corrupt.*` 로 옮기고 빈 값 · 기본값을 캐시 → 다음 저장이 원본 자리를 한 건짜리 · 기본값 파일로 채움. 이제 원본 유지 · 캐시 안 함(30초 간격 재읽기 — 재시작 · 확정 없이 풀림) · 쓰기 길목 409(사유를 화면까지 — 전역 오류 처리기는 사유를 싣지 않아 라우트 사전 검사 · `e.status === 409` 분기) · 손상은 예전과 같음.
고친 것 F1 `svcmon/store`(감시 대상 원장 — 빈 목록을 엣지 배정 PUT · 설정 연동 동기화가 0건 스냅샷으로 굳혀 엣지가 중앙 배포 점검을 전부 지움 · save 409 · `svcmonStoreWriteRefusal` 을 배정 · 가져오기 · 자동 생성 라우트가 먼저 봄; 높음) · F2 `central/svcmonAssign`(관리자 저장이 한 엣지 파일로 덮음 · 표지 readError — pull 503 그대로; 높음) ·
F3 `svcmon/templates`(읽기 오류 뒤 **내장본으로 시드 + 저장**해 사용자 템플릿이 보존본에만; 중간) · F4 `relaytopo/store`(SSH 비밀 — 다음 저장이 비밀 승계 못 함; 높음) · F5 `upgrade/settings`(호출마다 읽어 env 기본값 · 토큰 없음으로 뒤집힘 → 마지막 값으로 돈다; 높음) · F6 `upgrade/packageSettings`(토큰; 중간) ·
F7 `security/guestScanScheduler`(게스트 자격증명 작업 — 저장 · 삭제 409; 높음) · F8 `storage/growthSettings`(정리는 이미 상한이었으나 원본을 옮겨 재시작 뒤 확정 · 수동 복구로만 풀림 → 읽기 오류 표지(확정 불가) · 다시 읽히면 DB 보존 일수 복원; 낮음) · F9 `vmclone/store`(관리자 저장이 한 건 원장으로; 높음) ·
F10 `upgrade/fleetBundle`(보관 기록 덮어 이전 번들이 정리 대상에서 영영 빠짐 → 그 회차 기록 · 정리 건너뜀; 낮음) · F11 `ipam/report`(원본 이동 뒤 다음 호출이 ENOENT → 기본값(꺼짐) · 표지 사라짐; 중간) · F12 `alerts.js`(알림 채널 · 웹훅 — 기본값 캐시 · 상태 파일도 옮기지 않음; 중간) · F13 `alarm-mutes`(뮤트가 풀려 알람이 다시 쏟아짐 → 마지막 규칙 유지 · 추가 · 삭제 409; 중간) ·
F14 `central/agentGpuGuestConfig`(엣지별 게스트 비밀 — 기동 시 한 번만 읽던 것을 30초 재읽기로; 높음) · F15 `ping/store`(기동 자동 시드가 빈 목록 위에 써 수동 대상 · tombstone 소실; 중간) · F16 `rma/schedules`(중간) · F17 `vmclone/corpMounts`(지정이 사라지면 '전부 허용' 으로 넓어짐; 중간) ·
F18 `backup/settings`(기본 보관 30개로 수동 백업 · 복원 전 백업이 늘려 둔 백업을 정리 → 읽기 오류 중엔 상한 500; 높음) · F19 `ipam/scanStore` 설정(엣지 스캔 배정 · mtime 캐시에 빈 설정이 굳지 않게; 중간) · F20 `cvp/settings`(낮음) ·
F21 `vmseries/settings`(env 기본값(꺼짐 · 보존 60일)으로 뒤집힘 · 관리자 저장 거절 없음 → 마지막 값 · 409 · 정리는 로드 오류(손상 포함) 동안 상한 1830일 — 97 F14 메인 수정과 같은 모양; 높음).
라우트 409: svcmon tree · edge · templates · transfer · generate · relaytopo · upgrade · packages · gpu-guest deploy · backup settings · guest-scans · alerts · alarm-mutes · ipam report · ipam scan(쓰기 5곳 `scanCfgWritable`) · vmClone · rma · cvp · vmseries. GET relaytopo `loadError`.
스윕: 97 분류표 21줄 'left' → 'split'(ipam/scanStore 는 설정만) · 103 고친 파일의 '읽기 + 보존 한 try' 재발 검사 · 라우트 409 사전 검사 모양.
변이 48/49(격리 사본 — 읽기 오류 분기 끄기 · 쓰기 거절 제거 · 마지막 값 제거 · 캐시 조건 · 정리 상한 제거): 생존 1 = `ipam/scanStore` saveAll 거절(등가 — 두 호출부 모두 25회차 `scanCfgWriteRefusal` 이 먼저 거절; 다층 방어로 둠).
**남긴 것**(다음 점검 후보): 'left' 35개(97 표 — 이 중 central/agentConfig 는 100회차, bareos/drRunner · install/bundleSource 는 101회차 범위) · `ipam/scanStore` 결과 · 이력 · 기준값 · 보고(`readJson` — 기동 1회 읽기 + 디바운스 저장이라 원본을 두면 다음 저장이 보존본도 없이 덮는다: 보류 장치 필요) ·
추정: 정기 백업은 기동 때 읽기 오류면 다시 읽혀도 일정이 재무장되지 않음(저장 · 재시작 때) · `ipam/vcRangeMigrate` 읽기 오류 = '이전 안 함'(재실행은 남은 대역만 — 낮음) · `guestScanScheduler` 복호 실패(키 없음)도 손상으로 옮김 · `ipam/report` 손상 경로는 보존 뒤 다음 호출이 기본값(꺼짐) · 표지 사라짐(이번은 읽기 오류만 고침) · docs/API.md 줄 번호(라우트 줄 삽입 — 생성기 재실행 필요).
깊이 보지 못한 곳: 남은 'left' 35개 중 엣지 배포 설정(bmusage/tuning/overrides · linkcheck/settings · sanswitch/perfSettings · storage/intervals — makeSettingsLoadError 를 쓰는 꼴이라 F20 과 같은 최소 수정이 맞을 것) · 웹 화면의 readError 표시(서버 응답만 409 · 사유 · loadError 를 늘렸다).

- **Bareos 101회차 반증 + 결정 구현(104회차 · `bareosRebut104`)**: 확정 4(중간 1 · 낮음 3) · 추정 0 · 결정 구현 2 · 개선 2 — 고친 것
  F1(중간 · 데이터 손실 · 재현) 0단계에서 멈춘 재설치의 '다시 하기' 는 그사이 함께 쓰게 된 vCenter 를 53회차 N4 로 대조하는데, `sharedOfDirector` 의 'st = null' 분기는 loadSettings 가 던지지 않아(읽기 오류 · 손상 = 빈 설정) 닿지 않았다 —
  설정을 못 읽으면 함께 쓰는 vCenter 를 '없음' 으로 세어 확인 없이 0단계(그 서버 Bareos 초기화)를 다시 띄웠다(재현: 손상 설정 → retryInstall 이 러너를 띄움) → `settingsLoadError()` · 원장 `registryLoadError()` 면 503(97회차 '읽기 오류 ≠ 빈 목록' · v2.846 D-7 과 같은 규칙) ·
  F2(낮음 · 재현) 101 F1 의 서버 이름(`serverIds`)을 재설치 작업에만 남겨, 새 설치의 전부 되돌리기(새 설치도 /etc/bareos · 패키지 · 카탈로그를 지운다)가 호스트 이름으로 등록된 같은 서버의 Director 대상을 세지 못했다 → 모든 작업에 남긴다 ·
  F3(낮음 · 회귀 · 재현) 101 `sameServerDirector` 는 러너가 읽은 서버의 **모든 주소**(사설 LAN 포함)로 대조해, 담당 엣지가 다른 법인의 같은 사설 주소 Director 를 같은 서버로 봤다 — 되돌리기가 남의 법인 대상 때문에 막히고 재설치 확인이 남의 법인 vCenter 를 '함께 지워짐' 으로 물었다 →
  서버 쪽 담당과 Director 담당이 둘 다 있고 다르면 같은 서버가 아니다(중앙 직접 '' 은 그대로 센다) ·
  F4(낮음 · 재현) 101 F2 의 `_reconcileDue` 보정이 범위 계정의 '지금 조회' 로 다른 법인 Director 의 주기 대조를 앞당겼다(주기 틱 3번에 대조 3번 — 기대 1 · v2.823 S1 위반 · WAN 800ms+ Director 에 .jobs · list jobs) → 주기 대조 차례는 **주기 틱만** 센다(수동 조회는 _tick 을 건드리지 않는다 — 101 F2 의 '밀림' 도 함께 사라져 보정 블록 삭제).
  결정 구현: D1 우회(101 결정 필요 — 사용자 '권장 사항으로 진행') `settings.js directorBindIssue` 가 같은 Director(`sameDirectorEndpoint` — 주소 판정은 sameServerDirector 와 같은 글자 + **같은 포트 · 같은 담당** · 대칭 · 루프백끼리는 같은 담당)를 가리키는 등록을 한 묶음(별 모양 — 짧은 이름 대조를 사슬로 넓히지 않는다)으로 세어 새 묶음을 거부 · 옛 짝 grandfather ·
  설치 7단계 매핑도 같은 함수 + 새 설치는 4단계가 등록할 Director(서버 주소 · 9101 · 담당)를 사전 점검에서 미리 대조(7단계까지 돌고 거부되지 않게) · 화면은 서버가 준 `sameEndpoint`(`directorEndpointPeers` — 판정 하나)로 `bindAllowed(…, peerSaved)` · 문구 `BIND_PEER_TEXT` · 같은 Director 경고 줄 ·
  주소 대조 글자(lcHost · loopback 등)와 sameServerDirector 를 settings.js 하나로(targets.js 는 가져다 쓰고 다시 내보낸다 — 순환 import 없이) ·
  D2 일일 요약 메일(`digest.js`)이 잘린 조회(읽은 행 있음)를 법인 전체 '모름' 으로 세던 것 → `vmView.partialPoll` · `bareosVmView(…).run` 재사용(현황판 corpCounts 와 같은 입력 대조 시험)으로 읽은 행의 확정 결과는 세고 진행 중 VM 만 '모름' · 법인 줄 '일부만 읽음' 표지 · 제목 '일부만 읽은 법인 n(진행 중 m대 모름)' · 폴러 상태의 checked 를 넘긴다.
  개선: I1 법인별 설정의 스토리지 삭제 · 편집 '매핑에 쓰는 스토리지'(`manage/service.js knownFor`)가 같은 Director 의 다른 등록(옛 짝)의 매핑 · 백업 그룹 스토리지를 세지 않았다(그룹 스토리지는 run 지정이라 원격 'Storage =' 대조에도 안 걸린다) → 묶음으로.
  변이 검증 13/13(격리 사본 · D1 4 · 새 설치 D1 1 · F1 1 · F2 1 · F3 1 · F4 1 · D2 3 · I1 1) + HEAD 판본 재현(poller 3≠1 · job.js F1 · F2 · digest D2).
  기존 시험 기대값 변경: `bareosAudit101` F1 준비(같은 주소:포트 둘째 등록의 묶음을 saveSettings → `_seedLegacySitesForTest` — 이제 D1 이 거부하는 상태라 옛 짝으로만 만든다) · `leftoverB56` 소스 단언 1줄(directorBindIssueFor 인자 추가 — 의도된 변경).
  **남긴 것**: F3 의 담당 규칙은 '다른 엣지가 대행하는데 실제로는 같은 서버' 인 오설정을 같은 서버로 보지 못한다(되돌리기 · 초기화 확인에서 빠짐 — 사설 주소 충돌 오탐과의 맞바꿈 · 담당 불일치는 설정 화면이 경고한다) ·
  D1 묶음은 담당이 다른 등록(중앙 직접 ↔ 엣지 대행)으로 같은 Director 를 가리키면 막지 않는다(주소를 읽는 망이 달라 단정하지 않는다 — 정책 경계의 오탐 회피) · 이름이 다른 등록(IP ↔ DNS 별칭)은 여전히 같은 서버로 보지 못한다(101 남긴 것) ·
  재설치 사전 점검은 원장을 못 읽으면 이제 503(예전엔 대상 0 으로 표시).
  깊이 보지 못한 곳: `manage/apply.js` 원격 셸 본문 · `autoSetup.js` 되돌리기 · `groupRunner` · `drRunner`(엣지 회신 정제 `edgeResult.js` 는 VALUE 표가 ops 작업 종류를 모두 덮는지만 대조) · 웹 BareosSettings 묶기 화면(Chromium 미실시) · `bareosPolicy2839` ReDoS 비율 시험이 동시 4 실행에서 1회 흔들림(단독 3/3 통과 — 이 회차 무관).

### 105회차(최종 반증 A) — 102 · 103회차 반증 + 103 남긴 추정 · 제안

#### audits.md 단락 초안

**최종 반증 A — 102 · 103회차(105회차 · `rebut105a`)**: 확정 9(중간 4 · 낮음 5) · 추정 0 · 정정 1 — 102(env 수치)는 결함 없음(기본 max = MAX_SAFE_INTEGER 는 바이트 · 보존 호출부를 기본값으로 떨어뜨리지 않는다 — 큰 정당값 64GB · 10년 ms 도 9e15 아래 · envNonNegative 빈 값 = 미지정 · '0' 의미 유지 확인). 103(읽기 오류 ≠ 손상)의 읽기 소비처는 빈 목록으로 지우거나 굳히지 않았다(svcmon 폴러는 저장소 세대가 바뀔 때만 색인 · 엣지 pull 은 save 409 를 catch 해 ack 하지 않음 · ping 시드 · rma 실행 · 배정 동기화 · vmclone NFS 판정 모두 거절 쪽).
고친 것 A1 `backup/settings`(103 추정 재현 — 기동 때 읽기 오류면 정기 백업이 기본값(꺼짐)으로 판정되고 다시 읽혀도 reschedule 을 부르는 길이 없어 저장 · 재시작 전까지 멈춤 → 읽기 오류 동안 재읽기 간격 + 1초마다 재판정; 중간) · A2 `ipam/vcRangeMigrate`(재현 — 이전 기록 읽기 오류를 '아직 안 함' 으로 봐 기동 1분 뒤 이전을 다시 돌려 옮긴 기록(netmap items)을 남은 대역만의 기록으로 덮고 수동 옮김 · 지움도 한 건짜리로 덮음 → 이번 이전 · 수동 409 건너뜀; 낮음) ·
A3 `security/guestScanScheduler`(**103 추정 반증 · 정정**: 복호 실패는 손상으로 옮기지 않는다 — openSecret 이 던지지 않고 '' 로 연다. 키 없음은 금고가 저장을 거절해 안전. 실제 결함은 **키가 바뀐(SECRETS_KEY 다른 값)** 뒤: 이름만 고친 저장 한 번 · 정기 실행 기록(persist) 한 번이 전 작업의 게스트 비밀번호 암호문을 '' 로 덮음(재현 — 키를 되돌려도 복구 불가) → 복호 실패 수(decryptFailureCount 차이)를 세어 실행 기록은 쓰지 않고 저장 · 삭제 409 `secrets-undecryptable`(keyStore 와 같은 판정) · SECRETS_KEY_LOST=true 면 예전처럼; 중간) ·
A4 `ipam/report`(재현 — 손상 보존 뒤 다음 호출 · 재시작이 기본값(꺼짐)이고 표지가 사라짐 → 보존본만 남으면 corruptKept 표지(registryCore.corruptOnlyReason — 100회차 guestdisk 모양) · 저장 허용 · 화면 배너가 읽기 오류에도 '손상본은 옆에 보존했습니다' 라 말하던 문구 · 보존본만 남은 동안 저장 버튼 잠금 정정; 낮음) ·
A5 엣지 배포 설정 4개 `bmusage/tuning/overrides` · `linkcheck/settings` · `sanswitch/perfSettings` · `storage/intervals`(103 F20 과 같은 최소 수정 — 읽기 오류(EISDIR 재현)에 원본을 `.corrupt.*` 로 옮겨 재시작 뒤 확정 · 수동 복구로만 풀림 · 통신 점검 · 스토리지 주기는 저장 거절이 없어 관리자 저장이 기본값 위에 썼다 → 원본 유지 · 캐시 안 함 · readError(확정 불가 · 배포 보류 · 정리 상한은 그대로) · 쓰기 409(통신 점검 · 주기 · 튜닝 라우트 · SAN 사유 문구) · 엣지의 중앙 값 적용(applyCentralPerfSettings)은 막지 않음; 중간) ·
A6 `svcmon/settingsSync`(103 F1 덜 고침 — 감시 대상 읽기 오류 동안 설정 연동 감지가 연동 대상 전부를 '새 항목' 으로 거짓 이벤트 · 일별 요약(연동 0)을 남김 → 감지 건너뜀 · 적용 · 정리 · 해제 라우트는 save 409 를 잡지 않아 사유 없는 500 → 사전 검사 409; 낮음) ·
A7 `vmclone/corpMounts` 거부 사유(읽기 오류 동안 저장도 409 인데 '다시 저장하세요' 안내) · `routes/api/rma` 스케줄 삭제(읽기 오류 동안 ok:false 200 사유 없음 → 409; 낮음) ·
A8 웹(103 회귀 — api.js 의 putJson · postJson 은 409 를 던지지 않고 본문을 돌려준다): PortalBackup 백업 설정 저장이 103 F18 의 409 본문을 설정으로 넣고 '설정 저장됨' · SvcMonitor 대상 · 점검 추가(103 F1 409)가 성공으로 창을 닫음 · LinkCheck · 설정 연동 해제 · 적용 → requireChanged / 결과 없는 ok:false 를 사유로(중간). audit2727e ALLOW2 에서 PortalBackup · LinkCheck 를 뺐다(고친 것).
스윕: readErrorSweep97 분류표 4줄 'left' → 'split'. 변이 27/27(격리 사본 — 재판정 타이머 · 이전 가드 2 · 복호 실패 3 · corruptKept · 4 설정 읽기 분기 · 저장 거절 2 · 감지 가드 · 라우트 6 · 웹 8). 별도 1건(ipam/report 새 손상 보존 조건 변경)은 변이가 살아남아 확인해 보니 try 가 표지를 먼저 비워 원래 코드로도 보존된다 — 무의미한 변경이라 되돌렸다(회귀 고정만 남김).
**남긴 것**: `storage/intervals` 읽기 오류 · 손상 동안 기동 applyOwnIntervals 가 빈 지정({})을 적용하고 다시 읽혀도 재적용하지 않는다(중앙 자신의 주기 — 저장 · 재시작 때 회복, 손상 경로와 같은 기존 동작) · 103 의 다른 409 라우트 웹 호출부 전수 대조(GuestScanJobs · VmClone · RelayTopo · TemplateTab 은 ok · error 를 본다 — 확인함, 나머지 alerts · alarm-mutes · upgrade · ping · cvp · vmseries 화면은 보지 못함) · svcmon `setEnabledMany` 등 읽기 오류 동안 '없음 N' 으로 답하는 쓰기(파괴 없음) · `ipam/scanStore` 결과 · 이력(103 결정대로 다음으로) · 생성 문서(arch-doc · api-doc — 줄 수 · 줄 번호) 재생성 필요.
깊이 보지 못한 곳: 102 의 svcmon 상한 외 호출부 표본(capacity · pool · poller · resilientFetch · rateLimit · readCapped · store · ipam/db 만 대조) · 103 의 upgrade/settings · fleetBundle · alerts · alarm-mutes · agentGpuGuestConfig 의 읽기 소비처(자동 적용 · 알림 경로는 diff 만 읽음).

#### 재현 메모
- A3: `scratchpad/r105a/gscan_repro.mjs mismatch` — 키 A 봉인 → 키 B 로 열면 목록 2 · 보존본 0 · 이름만 고친 저장 성공 · 파일의 guestPass 둘 다 '' (수정 뒤: 409 secrets-undecryptable · 암호문 그대로). `missing` — 금고가 SECRETS_KEY_MISSING 으로 저장 거절(암호문 그대로 — 103 이전부터 안전).
- A1: rebut105a A1 — 수정 전에는 retryPending 없음(M1 변이로 확인).
- 변이 스크립트: `scratchpad/r105a/mutate.py` · `mutate2.py`(격리 사본 `scratchpad/r105a/iso`).

### 105회차(마지막 회차) — 최종 반증 B: 100 · 104회차

#### audits.md 단락 초안

**100 · 104회차 반증(105회차 B · `rebut105b`)**: 확정 3(낮음 3) · 추정 0 · 남긴 것 처리 1(100 ①) —
고친 것 **M1**(낮음 · 재현 — 104 D1 덜 고침) `bareos/settings.js`: 104 D1 은 매핑 저장(saveSettings)에서만 같은 Director 묶음을 봐, vCenter 가 묶인 등록 B 의 주소(· 포트 · 담당)를
vCenter 가 묶인 등록 A 의 주소:포트로 바꾸면(PUT Director · 자동 설정 2단계) 그대로 통과했고, 그 뒤 매핑 저장은 묶음을 **바뀐** 등록으로 세어 두 짝을 grandfather 로 보아
'Director 하나에 vCenter 하나' 를 우회했다(재현: updateDirector 통과 · 이후 저장 통과) → `directorMoveBindIssue`(바꾸기 전에는 같은 Director 가 아니던 등록 중 다른 vCenter 가 묶인 것이 있으면 거부 ·
이 등록에 vCenter 가 없으면 허용 · 이미 같은 Director 이던 옛 짝은 그대로)를 `updateDirector` · `checkDirectorUpdate`(엣지 대행이 원격을 바꾸기 전 미리 판정) · `autoSetup planDirector`(중앙 직접 — 원격을 바꾸기 전 · OTP 전)에 ·
완전 설치 4단계 재등록만 `{ bindCheck: false }`(러너가 읽은 서버 주소로 고쳐 적기 — 같은 서버의 다른 등록은 사전 점검 N4 가 이미 확인 · 0단계 초기화 뒤 4단계에서 멈추지 않게) ·
**M2**(낮음 · 재현 — 104 I1 형제) `manage/service.js knownFor` · `manage/apply.js planManage`: 같은 Director 를 가리키는 다른 등록(옛 짝)의 매핑 스토리지는 104 가 셌지만 **그 등록의 전용 콘솔**은
portalConsole(이 등록 것)만 막아, 이 법인 화면 · 계정 통합의 계정 삭제 · 비밀번호 변경이 다른 등록의 콘솔(MARKER 파일)을 지우거나 바꿔 그 등록의 조회를 인증 실패(정지)로 만들 수 있었다 →
`peerConsoles`(directorEndpointPeers — 판정 하나) · 통합 계정 목록의 포탈 콘솔 표지도 같은 판정 · 옛 엣지(모르는 known)는 예전 그대로 ·
**G1**(낮음 · 재현 — 100 결정 98③-2 형제) `routes/admin/gpuGuest.js /gpu-physical/test`: id + **새 비밀번호** + 다른 주소 · 포트 · 계정이면 저장값으로 바꿔 옛 서버에 새 비밀번호로 시험하고 '입력한 서버' 결과처럼 보였다
(화면 폼은 id 를 보내지 않아 API 경로만) → 비밀번호를 준 시험은 본문 값 · 빈 칸만 저장값(/collectors/test 의 'url || saved.url' 과 같다).
남긴 것 처리: **100 ①**(확인 — statusTools POST 는 인증이 꺼지면 400 · 손상 상태는 다시 읽지 않음 · 파일 없음 = 비활성) 긴급중단 손상 안내에 '로그인 기능을 끈 설치(‘AUTH_ENABLED=false’)는 상태 파일(‘emergency-stop.json’)을 지우고 재시작' 한 줄
(GET 응답에 인증 여부가 없어 문구만 — 조건부 표시는 statusTools 가 범위 밖이라 하지 않음).
반증에서 이상 없음: 100 F1(두 파일 모두 없을 때만 기본값 — CLI user-admin 은 별도 프로세스라 사본 순서가 같다) · F2(staged 복원은 기동 전 적용이라 last-good 없이 사본과 견주는 것이 맞다) · F3(손상 → 읽기 실패 → 파일 없음 순서도 보존본으로 다시 잠금) ·
collectors carry-refused(같은 주소 표기 · 토큰 입력 시 본문 주소) · 104 F3(서버 담당 있음 + Director 중앙 직접 '' 은 주소로 그대로 센다) · F4(수동 조회는 doReconcile = 자기 몫 · _reconcileDue 유지) ·
D2(digest 의 진행 중 VM 판정 = corpCounts 와 같은 bareosVmView(…).run · 'partial && run' 은 stale 에도 넣지 않음 — corpCounts continue 와 같다) · D1 정상 경로(법인 1 : 서비스 N 의 서로 다른 Director · 옛 짝 편집 저장 · 같은 묶음 안 옮김 — 웹 bindAllowed 와 서버 같은 답) ·
manage/apply.js 되돌리기(지운 파일은 옛 내용 복원 · 새 파일만 rm · 새 세션 되돌리기) · autoSetup rollback · 보관 정리(pruneJobs 는 잡 이름 단위 — 같은 Director 의 다른 등록 잡을 건드리지 않음).
변이 10/10(격리 사본 — M1 5 · M2 3 · G1 1 · T1 1) + HEAD 재현(updateDirector 우회 · peer 콘솔 삭제 통과). 기존 테스트 기대값 변경 없음.
**남긴 것**: 백업 복원으로 들어오는 bareos.json 은 D1 판정을 지나지 않는다(복원 = 그 시점 저장 상태 — 소유자 등급 · grandfather 와 같은 성격) ·
같은 서버를 다른 이름(IP ↔ DNS) · 다른 포트로 등록한 경우의 콘솔 보호는 여전히 없다(101 · 104 남긴 것과 같은 한계) · `requestReconcile` 의 즉시 조회가 trigger 'timer' 라 주기 대조 차례(_tick)를 한 칸 민다(104 이전부터 — 영향 낮음) ·
guestdisk · dirusage corruptKept 는 load 캐시 뒤 보존본을 치워도 재시작 · invalidate 전까지 남는다(저장하면 풀림 — 낮음).
깊이 보지 못한 곳: drRunner · groupRunner 의 엣지 대행 회신 경로 전체 · 웹 BareosSettings 의 Director 편집 저장 순서(주소 변경 + vCenter 묶기를 한 번에 할 때 화면 문구) Chromium 미실시 · ShutdownTool 문구 Chromium 미실시.

#### 바꾼 파일
- server/src/bareos/settings.js — M1 directorMoveBindIssue · updateDirector/prepareDirectorUpdate bindCheck
- server/src/bareos/autoSetup.js — M1 planDirector(중앙 직접) 미리 판정
- server/src/bareos/install/job.js — M1 4단계 재등록 bindCheck:false
- server/src/bareos/manage/service.js — M2 knownFor peerConsoles · accountsMatrix 포탈 콘솔 표지
- server/src/bareos/manage/apply.js — M2 planManage peerConsoles
- server/src/routes/admin/gpuGuest.js — G1
- web/src/views/tools/ShutdownTool.jsx — 100 ① 문구
- server/test/rebut105b.test.js — 새 회귀 6

#### 돌린 테스트
- rebut105b 6/6 · 관련 39개 파일(bareos 35 · leftoverB56 · readErrorSweep97 · emergencyStop · securityResidual98 · rebut100 · rebut105b) 385/385 · rebut100 11/11
- 웹 vitest audit2613b 20/20 · eslint ShutdownTool.jsx 통과
- 변이 10/10(격리 사본)

### v3.50 물리서버 운영 반증(2026-11-26 — ⑩ 건강 점수 · ⑥ LED · ⑤ 이벤트 로그 · ⑫ 케이스 · ④ 보안 권고)

반증 2인(A 서버 · 보안 · B 화면 · 문구 · Chromium 1440/400). 처음 판(미게시 v3.48 작업분) 기준 확정:
A 15건(보통 4 — split 견준 줄 0 을 견줌으로 · 케이스가 태그로만 묶여 다른 법인 케이스 읽기 · 고치기 · 접수 묶음에 계정 · IPv6 · 시험 구멍(변이 17 중 15 생존) /
낮음 11 — 수집 서버 LED 화이트리스트 누락 · 섞인 줄 조용히 제외 · 걸린 수 50 으로 자름 · CSV 원형 열쇠 · 가림 빈틈 · SEL 오래된 것부터 1,000건 초과 시 최신 누락 · 케이스 지울 길 없음 ·
행 번호 문구 · 인증 정지 서버에도 로그인 · 묶음 중복 조회 · edge-none 에 LED 빠짐).
B 17건(높음 1 — 못 읽은 항목이 많아도 ‘100 · 양호’ / 중간 6 — 권고 clear 단정 · 권고 칩 없음 · 케이스 단추 세로 접힘 · 고치기 무반응 · 묶음 disks 키 · 못 읽음이 빈 목록 /
낮음 9 · 시험 구멍(변이 15 중 13 생존)).
반영: 전부 고쳤다(규칙은 `docs/rules/idrac-server.md` ‘v3.50 물리서버 운영’ · 각 줄에 반증 번호). 정한 것: 건강 점수 최소 조건(2개 · 절반) · 권고는 점수 밖 · 묶음은 늘 가림.
남긴 것: 긴 호스트 이름이면 목록 표가 1,356px 로 넓어짐(이름 칸 nowrap — 이번 변경 원인인지 A/B 안 함 · 추정 기존 동작) · 실제 iDRAC SEL 정렬 · 용량 · LC 로그 문구는 확인하지 못함 ·
가림은 알려진 꼴만(모든 꼴을 보장하지 않는다).

### v3.51 부품 수명 · 알림 단계 반증(2026-11-26 — ⑧ 부품 수명 지표 · ⑪ 알림 단계 올리기 · 당직)

반증 2인(A 서버 · 보안 · 동시성 · B 화면 · 문구 · Chromium 1440/400). 처음 판(미게시 v3.50 작업분) 기준 확정:
A 20건(높음 2 — 회차 도중 누른 확인이 회차 끝 저장에 덮임 · 켜진 채 정책을 고치면 오래된 장애에 높은 단계가 한꺼번에 /
보통 7 — 상태 왕복 · 장비 키 이전 · 껐다 켬에 보낸 단계를 다시 보냄 · 진행 기록 손상 · 읽기 오류면 빈 기록으로 전부 다시 보냄(보존 없음) · 기록 상한 넘은 장애에 매 회차 · 안 간 발송을 ‘보냄’ 으로 ·
메모리 경고 ‘덮음’ 오판 / 낮음 11 — 데모 계정이 설정 읽음 · 확인 라우트 toolsPerm 없음 · 점검 꺼짐에도 보냄 · 검증이 조용히 버림 · SSD 판정 두 벌 · 요약 min 이 앞 64개 부분값 · 엣지 정제 n ≤ disk.n 없음 ·
채널 억제 열쇠에 수집 주체 없음 · 수집 주체 이름 규칙이 엣지 이름보다 좁음 · 설정 문구를 교정 오류로 셈 · 시험 tmp 잔여).
B 15건(높음 1 — 받는 곳이 없어 아무에게도 안 갔는데 ‘3단계 보냄’ · ‘보냄 20’ / 보통 3 — 같은 주체 당직표 둘이면 앞 표가 소리 없이 사라짐 · 저장 뒤 머리글 · 표지가 그대로 · 아래 행 확인 실패가 화면 밖에 /
낮음 11 — 긴 이름이 상태 열을 넓힘 · ‘1단계(바로)’ 단정 · 값 없음 원인 단정 · 덮지 못한 건수를 30일 건수로 · 영문 요일 사유 · 주기 숫자 박음 · 디스크 못 읽음을 판 탓으로 · 당직 대체 설명 · 단추 늘어남 · 거절 사유 남음 · 닫으면 편집 사라짐)
+ 서버 4건(S1 데모 합성 장애를 실제 채널로 · S2 건너뜀 원인 글자 · S3 재시작 뒤 404 사유 · S4 슬롯 상한 넘은 경고 누락).
반영: 전부 고쳤다(규칙은 `docs/rules/idrac-server.md` ‘v3.51 부품 수명 지표 · 알림 단계 올리기’ · 각 줄에 반증 번호). 정한 것: 시간은 정책 대상으로 처음 본 때부터 · 안 간 발송은 3번까지 다시 ·
1단계 표지 없음(‘2단계 대기’) · 엣지 축약은 읽은 null 은 싣고 키 없음은 싣지 않음.
변이: 처음 서버 53 중 15 · 웹 24 중 17 생존 → 고친 뒤 서버 29(생존 · 새 경로) 중 1 생존(N13 — 픽스처 장애 시각 0 이 거짓 값) · 웹 42 중 2 생존(M25 · M41 — 소스 꼴 정규식이 느슨) → 시험 보강 뒤 모두 잡힘.
남긴 것: 실제 iDRAC · iLO 의 PredictedMediaLifeLeftPercent 값 · DIMM 교정 오류 문구는 실장비로 확인하지 못함(합성 표본) · 클릭 동작은 jsdom 이 없어 소스 꼴 시험 + Chromium 으로만 ·
엣지 · 요약만 받는 서버의 수명 구역은 단위 시험으로만(목 데이터에 엣지 서버 없음) · 밝은 테마 미확인.

### v3.52 원격 전원 · 이벤트 구독 반증(2026-11-26 — ⑦ 원격 전원 조작 · ⑥ 위치 LED 켜기/끄기 · ⑬ 장애 바로 받기)

반증 2인(A 서버 · 보안 · 엣지 계약 · 동시성 / B 화면 · 문구 · Chromium 1440/400 — 인증 꺼짐 · 엣지 모드 · 인증 켬+OTP 세 목 서버). 처음 판(미게시 작업분) 기준 확정:
A 17건 + 설계 불일치 1(전원이 운영자에게 열려 있었다 — 설계는 전체 범위 관리자 · 반증 중에 메인이 좁힘).
높음 2 — 엣지 입구가 토큰만 보고 장비를 끔(중앙 스위치 · 강제 허용 · OTP 를 엣지가 보지 않음 · 공유 토큰이면 다른 법인까지) · ⑬ ‘바로 점검’ 이 장비를 다시 읽지 않고 캐시만 다시 판정(빨라지지 않음 · 문구가 사실과 다름) /
보통 3 — 받은 뒤 연결이 끊기면 ‘보내지 못함’ 으로 단정(다시 누르면 두 번) · iLO 끝 슬래시 경로 거절(구독이 쌓임) · 서비스 태그 대조 없음(주소 재배정 시 다른 서버) /
낮음 12 — 객체 값에 받는 라우트가 응답 없이 멈춤 · 절대 꼴 요청 대상의 비밀이 기록에 남음 · 장비 오류 글자의 비밀 · Context 열쇠가 받는 주소 비밀과 같음(장비 하나가 다른 서버 위조) · 같은 틱 두 호출 · OTP 를 헛씀 ·
감사가 결과 뒤에만 · 미분류 서버 404 · 묶음 간격을 시작부터 잼 · 401 안내 단정 · 비밀 평문 파일 · 시험 tmp 잔여.
B 18건(높음 1 — 엣지 포탈에서 이벤트 구독 창에 닿을 수 없음 / 보통 4 — 400px 창 칸 잘림 · 오류가 지워지지 않고 폴링이 멈춤 · 결과 표 200행 조용히 자름 · 브라우저 쪽 실패가 영문 원문 · ‘모름’ 안내 없음 /
낮음 13 — 데모를 ‘받음’ 으로 · 같은 문장 두 번 · ↑↓ 로 오가면 진행 중 잠금 풀림 · 비밀을 바꾼 뒤 옛 결과 · 설정 못 읽음을 ‘꺼짐’ 단정 · 틀린 OTP 남음 · 등급 정렬 · 버린 수 · 조회 전용 법인 LED · 문구 3 · 상태 못 읽으면 구역 사라짐 · 걸기 확인 없음 · 진행 중 Esc 로 닫힘).
반영: 전부 고쳤다(규칙은 `docs/rules/idrac-server.md` ‘v3.52 원격 전원 조작 · 위치 LED 켜기/끄기 · 장애 바로 받기’ · 각 줄에 반증 번호). 정한 것: 전원은 전체 범위 관리자(설계대로) · **엣지는 env 로 스스로 켜야 보낸다**(BM_POWER_EDGE_ENABLE · FORCE · MAX) ·
보낸 뒤 오류는 ‘모름’ + 화면 60초 잠금 · 서비스 태그가 다르면 보내지 않음 · 이벤트 뒤 그 서버 인벤토리를 다시 읽음 · Context 열쇠 따로 · 비밀 봉인.
변이: 처음 A 71(두 판) 중 생존 의미 있는 것 15 · B 44 중 29 → 고친 뒤 새 경로 포함 30 중 5 생존 → 시험 보강 뒤 4 잡힘 · 1 남음(S20 비밀 봉인 — 이 시험 환경의 금고 정책이 평문이라 동등 변이).
남긴 것: 실장비 응답 꼴(iDRAC 9 · iLO 의 Reset 허용 값 · etag · 구독 본문 · 끝 슬래시 · 오류 메시지가 값을 되돌리는지 · Digest)은 확인하지 못함 · 현장 엣지가 공유 토큰을 쓰는지 모름 ·
장비가 받는 주소 인증서를 검증하는지 모름 · 실제 원격 엣지 왕복은 같은 프로세스의 실제 collector · pull 로만 · 엣지 포탈 화면에는 원격 전원 스위치가 없다(엣지 env 로만).

### v3.52 물리서버 기능 디버깅 1회차(2026-11-26 — 사용자 ‘적용 끝나면 버그 안나올때까지 디버깅 진행’ · 5축 × 1인 · 스냅샷 7bc2ee741 = v3.52.0 PR 머리)

축: 보안 · 판정(로직) · 엣지 계약 · 화면(Chromium 1440/400 · 인증 꺼짐 · 엣지 · 인증 켬+OTP 세 목 서버 · 계정 4종) · 성능(합성 1,000대 · 가짜 iDRAC 50대 실측). 확정 46 + 추정 1(전부 고쳤다).
- 보안 7(낮음) — 데모 계정이 원격 전원 · 이벤트 구독 설정 GET 을 읽음(READ_DENY) · OTP 칸에 객체를 보내면 OTP 를 한 번 헛씀(textFields) · 지금 파일이 없을 때 백업의 켜짐 스위치가 복원됨(RESTORE_NEVER_FROM_BACKUP) ·
  태그 다름 문구에 다른 서버 태그 원문 · 이중 빗금 경로의 비밀이 기록에 남음 · 다른 포탈(다른 base)의 구독까지 지움 · 정비 창 보류가 다른 법인 엣지의 같은 태그 대상을 따름.
- 판정 13(보통 3) — 당직 요일이 프로세스 TZ(포탈 지역 시계로) · 채널 다시 시도가 억제 창에 막혀 0번(시도 번호를 열쇠에) · 정책이 바뀌어도 옛 정책 단계를 ‘보냄’ 으로 셈(정책이 바뀌면 지금부터) /
  낮음 10 — 같은 묶음 대비 표시 자릿수 · 펌웨어 ‘기준 없음’ 사유 문구 · 권고 모델 부분 일치(R740xd ↔ R740xd2 — 낱말 단위로) · 시각 못 읽은 교정 오류 경고를 버리고 ‘덮음’ · 보내지 않은 결과도 60초 간격 ·
  LED 뒤 인벤토리 묵음 · 당직 메일 없음 문구 · ‘*’ 와 이름을 함께 쓴 정책 · 당직표 대소문자 겹침 · URL 안 호스트 가림 · 상한 판정 O(N²).
- 엣지 9(보통 1) — k 로 서버를 찾을 때 등록부 첫 일치(꺼진 옛 등록 · 공통 태그 — 꺼진 것 제외 · 인벤토리 태그 먼저 · 겹치면 409) / 낮음 8 — 등록부 못 읽음을 없음으로(503) · 상한이 보내지 않은 요청도 셈 ·
  보내지 않은 대행 실패를 ‘모름’ 으로(edge-refused) · 엣지 ⑬ 보고 뒤 중앙이 최대 15분 늦게 판정(urgent → 30초 안) · 엣지에서도 단계 설정이 저장됨(409) · 엣지 응답 정제 빈틈(객체 글자 · reset · prop) · 당김 시한 env 범위 · 시험 tmp 잔여.
- 성능 10(보통 2) — 목록 계산 안 보안 권고 대조가 1,000대 × 2,000줄에 5~6초 한 덩어리(표 색인 · 버전 한 번 파싱 · (모델, 펌웨어 줄) 서명 기억 · 얼린 결과 공유) · ⑬ 이벤트 1건이 함대 전체 폴링(50대 · 368요청 → 그 서버만) /
  낮음 8 — 확인 합치기 O(N²) · 진행 기록 읽기 오류가 재시작 전까지 멈춤(30초 재읽기 · 손상 안내는 하루) · 판정 두 번(이벤트 읽기는 훅을 부르지 않음) · 구독 걸기 4대씩 묶음(풀) ·
  바로 읽기 상한 넘친 서버를 조용히 버림(deferred 로 세고 정규 주기로) · 케이스 파일 8MB 초과로 백업에서 빠짐(들여쓰기 없이 · 16MB 상한 · 백업 상한 등재) · 합치기 기억이 기한 뒤에도 결과를 붙잡음 · 목록 계산 양보 없음.
- 화면 7 + 추정 1(낮음) — ↑↓ 로 오간 뒤 전원 구역이 끝난 요청을 모름(구독형 다시 그리기) · 이벤트 로그 등급 · 케이스 상태 글자 순 정렬 · 400px 건강 점수 배지 접힘 · 권고 오류 200행으로 줄여 말함 ·
  SSD 64개 넘는 서버의 수명 머리가 앞 64개로(가장 닳은 것부터 · 전체 요약으로 셈) · 상한 숫자를 문구에 박음 · 보내지 않는 상태(데모 · 꺼짐 · 읽기 오류 · 정비 창 보류)에도 행 표지가 ‘보냅니다’ · (추정) 적용 중 원장 · 권고 창이 닫힘.
- 정정(메인 보고): v3.52.0 PR 을 ‘전량 검증 통과’ 로 넘긴 근거였던 서버 전량 실행은 ⑬ 코드를 쓰기 **전(17:22)에 시작한 것**이었다 — 그 뒤 PR 검증에서 스윕 3건(asyncHang2574 · audit2603a · audit2613f)이 실패했다.
  그 PR 은 머지하지 않았고, 스윕 수정은 이 회차 수정과 함께 싣는다. 작업 방식 교훈: 전량 검증은 **마지막 코드 변경 뒤에 시작한 실행**만 근거로 쓴다(시작 시각을 기록해 마지막 수정 시각과 견줄 것).
- 회귀: `server/test/bmDebug1.test.js`(8) · 웹 `bmFolders/bmDebug1.test.jsx`(6) · 기존 `bmPower352` · `bmEvents352` · `partFaultEscalation351` · `restoreSweep114` 갱신.
- 남긴 것: 목록 계산의 펌웨어 · BIOS 판정 본체(judgeFirmware · judgeBios)는 여전히 한 덩어리(입력 모으기 · 행 만들기 사이에만 양보 — 1,000대에서 측정값 0.1~0.2초 추정) ·
  이벤트 읽기의 실장비 요청 수 · Chromium 으로 본 U1 재현은 고친 뒤 다시 보지 않았다(2회차 화면 축이 본다) · 드로어 · 모달 포커스 가둠 없음(저장소 전체 — 이번 변경 아님) · ‘기준으로 지정’ 확인 없음(사용자 결정 사항).

### v3.52 물리서버 기능 디버깅 2회차(2026-11-26 — 5축 × 1인 · 스냅샷 196145835 = 1회차 수정 반영본)

확정 48 + 추정 1(전부 고쳤다 — 커밋 cf5ffc61e · 그 뒤 성능 Q1 · Q6~Q10). **1회차 수정이 만든 회귀가 섞였다** — 그래서 3회차가 필요하다.
- 보안 5(보통 3) — 데모 차단 목록이 겹친 빗금(/api/admin//bm-power)으로 우회(normApiPath 가 합친다) · **엣지 전원 상한을 장비 응답 뒤에 세 동시 요청이 모두 통과**(1회차 회귀 — 검사 때 자리를 잡고 장비에 닿기 전에 끝나면 돌려준다) ·
  **기록 지우기 정규식 O(n²)**(1회차 회귀 — 앞 \/+ 를 빼고 api 바로 앞 빗금에서 시작 · 4KB 자르기) · 받는 주소를 바꾼 뒤 옛 구독을 지울 길이 없음(1회차 회귀 — Context 열쇠로 ‘내 것’) · 정비 창 보류가 다른 법인의 중앙 로컬 대상으로 넘어감(엣지 법인만).
- 판정 11(보통 2) — **정책이 바뀌면 진행을 지워 오가는 장애는 단계가 0건**(1회차 회귀 — 보낸 단계를 정책별로 적는다 · 진행은 지우지 않는다) · 상한 동시 요청(보안과 같음) · 채널 열쇠에 정책 · 세대 ·
  보류 문구(풀리면 가장 높은 단계를 바로) · 요일 문구(지역 시계) · 시각 모름 경고 슬롯 · 값 없는 SSD 머리 · 권고 모델 부분 집합(DL380 Gen10 ↔ Gen10 Plus — 제조사 낱말을 뺀 집합이 같을 때만) · 이어받은 기록의 상한 셈 · 케이스 파일 막다른 길 · 정책 칸 표기.
- 엣지 11 + 추정 1(높음 1 · 보통 3) — 기록 정규식(보안과 같음 · 높음) · 상한(같음) · 등록 id 가 태그인 낡은 등록이 먼저 잡힘(장비가 지금 말하는 태그 먼저 · 등록부 태그가 k 인데 장비 태그가 다른 등록 제외) · 시험 3개 적색(1회차 커밋 — 고침) /
  낮음 — urgent 가 합류 · 정규 주기에서 빠짐 · 등록부 못 읽음을 없음으로(이벤트 수신 503 · 구독 걸기 실패 · 중앙 ‘등록부 밖’ 과 가름) · 로그 당김의 409 · 503 · 어긋난 수명 요약(1회차 #7④ 누락) · 자리표시 태그로 대조했다고 말함 ·
  보내기 전 시한을 ‘모름’ 으로 · 미룬 수가 이벤트마다 · (추정) 보류의 엣지 이름 출처가 달라 멈춤(수집 서버 등록 키로 맞춤).
- 화면 11(낮음) — **U5 수정이 실제 응답(detail.summary)에서 돌지 않음**(시험이 실제로 나오지 않는 꼴로 통과했다) · 첫 회차 전 행 표지 · 첫 회차 시각 문구 · 띠 글자 자리수(판정 #4 의 띠 쪽) · 다 읽었는데 ‘다 읽지 못함’ · edge-refused 문구 ·
  미룬 수 · 정책 칸 표기 · 400px 표 · 결과 열 정렬 · 케이스 막다른 길.
- 성능 10(보통 2) — **이벤트 읽기가 정규 주기와 같은 가드라 이벤트를 계속 보내는 장비 하나가 함대 수집을 밀어냄**(1회차 회귀 — 정규 주기는 이벤트 읽기를 기다렸다 돈다) · 상한 동시(같음) · urgent · 이어받은 기록 · 케이스 막다른 길 ·
  밀려난 기억을 타이머가 60초 쥠 · 같은 모델 대비 O(n² log n)(한 번 정렬 · 자리 계산) · 권고 서명 기억 메모리(해시 열쇠 · 2,048) · 원장 · 기준 파일 백업 상한 · 이벤트 로그 노드 동시 상한(BM_HWLOG_CONCURRENCY 기본 4).
- 1회차 결함 재측정: 다섯 축 모두 1회차 재현이 막혔다(P1 2,000줄 목록 5.4~6.3초 → 0.11~0.17초 · P2 이벤트 1건 다른 서버 요청 0 · P3 7,000건 회차 14~28ms · U1 잠금 0.1초 안에 풀림).
- 작업 방식 교훈: ① 수정마다 ‘이 수정이 무엇을 새로 막거나 늦추는가’(동시성 · 가드 공유 · 실제 응답 꼴)를 묻는다 — 2회차 확정의 상당수가 1회차 수정의 부작용이었다.
  ② 화면 회귀 시험의 입력은 **실제 응답 꼴**(서버 시험의 출력이나 목 응답)에서 가져온다(D1 — 손으로 만든 꼴로 통과했다). ③ 시험 파일을 고친 뒤에는 그 파일을 반드시 한 번 돌린다(1회차 커밋의 시험 문법 오류).
- 회귀: `server/test/bmDebug2.test.js`(6) · 웹 `bmFolders/bmDebug1.test.jsx`(2회차 3건) · 기존 시험 기대값 갱신(partFaultEscalation351 · bmLife351 · bmOps350 · partFault2548 · bmPower352 · bmHwLogRoundTrip350 · partFaultEsc351).

### v3.52 물리서버 기능 디버깅 3회차(2026-11-26 — 5축 × 1인 · 스냅샷 e370b7786 = 1 · 2회차 수정 반영본)

확정 32(전부 고쳤다 — 보안 3 · 판정 8 · 엣지 4 · 화면 9 · 성능 8, 축 사이 겹침 포함). 1 · 2회차 재현은 다섯 축 모두 막혔다. **2회차 수정의 회귀가 다시 섞였다** — 4회차가 필요하다.
- 보안 3 — 절대 꼴 요청 대상(GET http://h/api/admin/users)으로 데모 차단 우회(v3.52.0 에도 있던 빈틈 — normApiPath 가 scheme · authority 를 뗀다) · 돌려준 상한 자리로 엣지 감사 로그를 상한 없이 채움(장비에 닿기 전에 끝날 요청은 감사 줄 전에 거른다) · 받는 주소와 비밀을 한 번에 바꾸면 옛 구독을 못 지움(비밀을 새로 만들어도 Context 열쇠는 둔다).
- 판정 8 — **정책이 바뀌면 since 를 그대로 둬 1선 단계를 건너뜀**(2회차 회귀 — 정책별 시작 시각 ps) · 옛 기록의 정책 없는 줄을 모든 정책의 ‘보냄’ 으로 셈(처음 보는 정책이 넘겨받는다) · 권고 모델(제품군 낱말뿐인 줄 · 기계 유형 꼬리 — 판 낱말만 막는다) ·
  일부만 읽음 + 시각 모름 머리 · SSD 머리의 고르기 문구 · 띠 값 범위 자리수 · 상한을 넘은 케이스 파일의 ‘끝남’ 413 · 정책 밖 이어받은 기록의 상한 셈.
- 엣지 4 — **보류 엣지 이름 맞춤이 장비마다 수집 서버 목록을 읽고 복호**(2회차 회귀 · 보통 — 목록 한 번 · 이름별 기억) · LED 조작도 urgent(이벤트 표지를 따로) · 수동 ‘지금 수집’ 이 이벤트 읽기를 기다림(수동은 바로 busy) · 구독 설정 못 읽음이 404 · 거절(503).
- 화면 9 — 400px 드로어 구역 제목이 낱말 가운데서 꺾임 · SSD 머리 문구(표는 인벤토리 순서) · 일부만 읽음 머리 · 이벤트 로그 사유 두 번 · 등록부 못 읽음 503 을 ‘모름’ 으로 잠금 · 진행 기록 못 읽음 동안 ‘확인함’ 이 사라지고 확인 단추 · 띠 범위 · 미룬 서버가 묶음마다 · 케이스 끝남 413.
- 성능 8 — 보류 이름 맞춤(엣지 #1 과 같음) · **느린 장비의 이벤트 읽기가 계속되면 기다리는 정규 주기가 굶음**(기다리는 정규 주기가 있으면 새 이벤트 읽기는 양보) · busy 결과 15초 기억 · 진행 중에 밀려난 기억 항목의 해제 타이머 · 케이스(판정과 같음) ·
  권고 기억을 통째로 비움(오래된 것부터 · 8,192) · 보낸 줄 상한 60 → 40 · 이벤트 받기의 등록부 사본 두 번.
- 전량 검증(e370b7786): 서버 12,028 중 3 실패 — 게이트 용어집(powerBodyOk · syncBodyOk) · 200ms 이하 절대 시간 단언(제 시험) · 시험 대조식(2회차 Q6 뒤 그 시험을 다시 돌리지 않았다) — 고쳤다.
- 작업 방식 교훈: ① 정책 전환처럼 **두 요구(오가도 진행을 잃지 않음 · 새 정책은 지금부터)** 가 부딪히는 곳은 한쪽만 고치면 다른 쪽이 깨진다 — 요구를 둘 다 시험으로 먼저 적고(10분 왕복 · 3시간 뒤 전환) 고친다.
  ② ‘기다림’ 을 넣으면 굶김을 같이 본다(Q1 → R2). ③ 이름 정규화처럼 파일을 읽는 함수를 반복문 안에서 부르지 않는다.
- 회귀: `server/test/bmDebug2.test.js`(3회차 4건) · 웹 `bmFolders/bmDebug1.test.jsx`(3회차 1건) · 기존 기대값 갱신(bmDebug1 · bmEvents352).

### v3.52 물리서버 기능 디버깅 4회차(2026-11-26 — 5축 × 1인 · 스냅샷 16c4948bd = 1~3회차 수정 반영본 · 3회차 차이 집중)

확정 13(축 사이 겹침 2 — 고유 11 · 전부 고쳤다): 보안 2 · 판정 2 · 엣지 3 · 화면 4 · 성능 2(엣지와 같음). 1~3회차 재현은 다섯 축 모두 막혔다. 회차별 새 확정: 46 → 48 → 32 → 13.
- 보안 2 — 데모 차단이 긴 scheme · 4KB 넘는 authority · 백슬래시(옛 url.parse 가 / 로 바꾼다)로 또 우회(v3.52.0 에도 있던 것 포함 — 경로 해석을 흉내 내지 않고 **평범한 꼴 주소만** 데모에 허용) · 백슬래시 꼴 받는 주소의 비밀이 기록에 남음(기록 지우기 전에 \ → /).
  설계 보완(결함 수 밖): 비밀을 새로 만들면 Context 열쇠도 새로 · 직전 열쇠는 ‘이 포탈 것’ 판정에만(3회차의 ‘열쇠 유지’ 는 옛 Context 를 영구히 받았다).
- 판정 2 — 옛 기록(v3.51)을 정책 밖에서 처음 보면 나중 정책이 옛 since · 보낸 줄을 물려받아 높은 단계로 바로 감(정책 밖에서 처음 보면 ‘넘겨받지 않음’ 으로 굳힌다) · 제조사 이름이 든 권고 줄이 어느 서버에도 안 맞음(Redfish Model 에 제조사가 없다 — 제품군 낱말로만 · 제조사 이름뿐인 줄은 올릴 때 오류).
- 엣지 3 · 성능 2 — **3회차 ‘이벤트 읽기 양보’ 분기는 한 번도 걸리지 않았다**(정규 주기가 계속 밀렸다 — 그 수정과 ‘굶김 없음’ · ‘밀리지 않습니다’ 기록은 틀렸다 · 정정했다). 이제 이벤트 읽기와 정규 · 수동 주기는 **서로 기다리지 않고 서버 단위로만 겹침을 피한다**(`_eventIds` · `_cycleInflight`).
  동작 확인(1/12 축척 모의 60초): 느린 장비 500ms 가 이벤트를 계속 보낼 때 정규 주기 2/12 → 12/12 · 다른 서버 최장 간격 26.2초 → 5.1초. 엣지 busy(edge-busy)도 기억하지 않음 · 구독 설정을 못 읽으면 걸기 · 지우기를 시작하지 않음.
- 화면 4 — 옛 기록의 보낸 단계가 첫 회차 전 행 표지에 안 보임 · 전원 not-found 문구 두 번 · 등록부 503 문구 두 번 · 503 으로 돌려보낸 수가 창에 없음.
- 그 밖(결함 수 밖 · 고침): 이미 끝난 케이스의 메모 고치기까지 상한 밖이던 것(‘끝남’ 으로 **바뀌는** 쓰기만 예외로).
- 전량 검증(16c4948bd): 서버 12,032 중 1 실패(이벤트 로그 구버전 사유 — 3회차 N4 가 old-version 사유까지 뺐다 · 고침).
- 작업 방식 교훈: ① **동작을 바꾸는 수정의 회귀 시험은 동작으로** 둔다(소스 정규식 시험은 3회차 양보 분기가 한 번도 걸리지 않는 것을 잡지 못했다). ② 경로 · 주소 문자열로 판정하는 곳은 해석을 흉내 내지 말고 평범한 꼴만 받는다.
- 고지: 보안 축 재현 중 gpu-probe 가 목 시드 사설 주소(10.x)로 TLS 연결을 한 번 시도했고 장비 신뢰 판정이 끊었다(요청 · 자격증명 전송 없음). 재현 스크립트가 목 모드에서도 실접속 조회 라우트를 부르지 않게 하는 것이 다음 회차 지시에 들어간다.
- 회귀: `server/test/bmDebug2.test.js`(4회차 5건 — 폴러 동작 시험 포함) · 웹 `bmFolders/bmDebug1.test.jsx`(4회차 1건).

### v3.52 물리서버 기능 디버깅 5회차(2026-11-26 — 5축 × 1인 · 스냅샷 2c2e8ae79 = 1~4회차 수정 반영본 · 4회차 차이 집중)

확정 10(전부 고쳤다): 보안 1 · 판정 2 · 엣지 3 · 화면 2 · 성능 2(축 사이 겹침 — 판정 #1 ≈ 화면 F1 · 엣지 #3 ≈ 성능 D1). 1~4회차 재현은 다섯 축 모두 막혔다. 회차별 새 확정: 46 → 48 → 32 → 13 → 10.
- 보안 1 — bm-events.json 이 비밀 금고 목록(SECRET_FILES · 파일 한정 추가 필드)에 없어 저장 방식 전환 · 평문 점검에서 빠짐(v3.52.0 부터 — 등록 · 평문 점검이 추가 필드도 본다 · .gitignore).
- 판정 2 — 옛 기록 굳히기가 멈춘 회차에도 걸리고 · 업그레이드 때 있던 같은 정책으로 돌아와도 다시 셈(4회차 회귀 — 멈춘 회차에는 굳히지 않고 굳힐 때 그때 있던 정책 lp 를 기억해 그 정책은 이어받는다) ·
  권고 모델 낱말 목록이 Cisco(UCSC-…) · 제조사 전체 이름 · 복수형을 못 덮음(낱말 넓히기 · 제품군 앞머리 · **CSV 검증 때 지금 목록의 어떤 모델에도 맞지 않는 줄을 알린다** — 글자 꼴을 다 알 수 없어서).
- 엣지 3 · 성능 2 — **4회차 폴러 구조의 남은 경로**: 정규 주기가 X 를 읽는 도중 X 의 이벤트가 오면 이벤트 읽기가 X 를 빼고 0대로 끝나고(그 주기의 setInventory 가 이벤트 전 값으로 표지를 지움 — 표지 순번), 그 장비의 인벤토리를 정규 주기가 떠안아 주기가 간격을 넘김 ·
  _eventIds 를 묶음 끝까지 잡음 · 정규 · 이벤트가 각자 풀을 써 동시 세션이 상한의 두 배. → 이벤트 읽기는 **그 서버만** 끝나기를 기다렸다 읽고 · 정규 주기는 이벤트 묶음이 맡은 서버의 인벤토리를 넘기고 · 둘이 **동시 상한 하나**를 쓴다 · 표지에 순번 · 뺀 서버만 다시 시도 · 표지는 포기할 때만.
  동작 확인(1/12 축척 모의 60초 · 부하 없음): 느린 장비 250 · 350 · 500ms 모두 정규 주기 12/12 · 다른 서버 최장 간격 5.1~5.4초(이벤트 없는 기준 12/12 · 5.1초). 4회차 판은 350ms 7/12 · 10.0초였다.
- 화면 2 — 멈춘 회차 굳히기의 화면 쪽(판정과 같음) · 권고 CSV 모델 칸 ‘-’ · ‘전체’ 에 ‘제조사 이름뿐’ 이라는 틀린 사유(사유를 가른다).
- 정정: 4회차 기록의 ‘12/12’ 는 500ms 한 점의 값이었다(성능 축 · 엣지 축이 250 · 350 · 400ms 에서 반증). 중간에 메인이 350ms 0/12 결과를 ‘CPU 경합 추정’ 이라 했으나 부하 없는 재측정에서도 7/12 — **결함이었다**.
- 작업 방식 교훈: 동작 측정은 **여러 점**(지연 200~500ms)으로 한다 — 한 점의 좋은 값으로 ‘고쳤다’ 고 적지 않는다. 결과가 흔들리면 부하 탓으로 넘기기 전에 부하 없이 다시 잰다.
- 회귀: `server/test/bmDebug2.test.js`(5회차 4건) · 웹 `bmFolders/bmDebug1.test.jsx`(5회차 1건).

### v3.52 물리서버 기능 디버깅 6회차(2026-11-26 — 5축 × 1인 · 스냅샷 ae3d045c4 = 1~5회차 수정 반영본 · 5회차 차이 집중)

확정(고유) 10 — 보안 2 · 판정 4 · 엣지 1 · 화면 2 · 성능 1(축 사이 겹침: 보안 #2 = 엣지 #1 = 성능 P2 · 판정 #3 = 화면 G2). 5회차 수정이 만든 회귀가 5건(판정 #1 · #2 · 보안 #2 · 엣지 #2 · 성능 P1)이다. 1~5회차 재현은 다섯 축 모두 막혔다.
회차별 새 확정: 46 → 48 → 32 → 13 → 10 → 10(고유).
- 보안 1 — `security/secretScan.js` 에 `safeLoadText` import 가 없어 설정 폴더에 손상된 *.json 이 하나라도 있으면 평문 점검 전체가 ReferenceError → 500(21회차부터 · 그 회차 시험은 소스 글자만 봤다 — 이번에는 손상 파일로 실제 점검을 돌리는 동작 시험).
- 보안 2 = 엣지 1(5회차 회귀) — ‘재읽기 표지는 다시 시도를 다 쓴 뒤에만’ 으로 바꾸면서 **긴급중단 · 인증 정지 · 장비 오류로 못 읽은 서버**는 표지 없이 버려져 해제 · 비밀번호 수정 뒤에도 30분 나이 기준까지 밀렸다.
  → 이벤트 읽기가 못 읽은 서버(`unread`)를 돌려주고 eventSub 가 바로 표지(urgent)를 세운다.
- 판정 3(옛 기록 lp — 두 건은 5회차 회귀) — ① 멈춘 회차에는 lp 도 적지 않아 멈춘 동안 새로 만든 정책이 v3.51 since · 보낸 줄을 넘겨받음 → lp 는 처음 본 회차에 멈춤과 관계없이 적는다(굳히기만 켜진 회차) ·
  ② 다시 켜기가 lp 를 남겨 lp 정책이 ‘켠 때’ 부터 세어 앞 단계를 건너뜀 → 다시 켜면 lp 를 놓는다 · ③ lp 밖 정책이 한 번 덮으면 원래 정책이 이어받지 못하고 같은 단계를 다시 보냄(표지는 ‘3단계’ — 화면 G2) →
  넘겨받기를 pol 과 떼어 ‘lp 에 있고 · 그 정책 시작 시각이 없고 · 아직 아무도 가져가지 않은 ‘-’ 줄이 있으면’ 으로 · 표지도 같은 조건. 판정 축 재현 X1~X5 · 화면 축 legacy6c 가 처음부터 새 판과 같아졌다.
- 판정 4 — ‘제품군 + 세대 낱말’ 권고 줄(‘PRIMERGY M5’ · ‘ProLiant Gen10’ · ‘UCS M5’)이 세대 낱말만 남아 다른 제조사 같은 세대(Lenovo x3650 M5 · Cisco B200 M5 · Synergy Gen10)에 거짓 ‘걸림’ · 검증 알림도 못 잡음.
  → 남은 낱말이 모두 세대 · 판 낱말이면 그 제품군 낱말도 서버 모델에 있어야 한다. 잃는 것: Model 글자에 제품군이 없는 장비(Huawei ‘2288H V5’ 의 ‘FusionServer V5’ 줄) — 검증 ‘맞지 않는 줄’ 이 알린다.
- 엣지 2(5회차 회귀 — 1회차 P5 ‘묶음당 판정 한 번’ 과 겹침) — 이벤트 묶음의 판정 · urgent push 가 묶음 끝에 한 번이라, 느린 서버 X 와 빠른 서버 Y 가 같은 묶음이면 Y 는 0.2초에 다시 읽혀도 판정은 X 가 끝날 때까지(지연 200 · 500ms 장비 6.6 · 16.4초).
  → 판정을 서버를 다시 읽을 때마다 깨우고(겹치면 한 번 · 시작 사이 `EVT_JUDGE_GAP_MS` 2초) 묶음 끝에 남은 판정까지 기다린다. 같은 측정: Y 판정 0.17~0.20초(200 · 500ms · 장비 무응답 · 인벤토리 읽는 중 네 조건), 마지막 판정은 X 까지.
- 성능 1(5회차 D2 ‘동시 상한 하나’ 의 회귀 · 상한이 작을 때) — 정규 · 이벤트가 한 FIFO 줄을 써, 이벤트 읽기(한 대에 인벤토리까지 요청 수 배)가 주기 도중 자리를 번갈아 쥐었다. 상한 1 · 느린 장비 이벤트 계속: 정규 4/12 · 최장 17.6초(5회차 전 판 10/12 — 상한을 넘겨 2세션이었다).
  → 자리가 나면 **정규 · 수동 대기자 먼저**, 이벤트 대기자에게는 한 틱(setImmediate) 늦게 넘긴다(정규 작업자는 다음 서버 자리를 다음 마이크로태스크에 잡는다 — 바로 넘기면 단순 우선순위로는 4/12 그대로였다: 측정으로 확인).
  같은 측정(1/12 축척 60초 · 부하 0.1): 상한 1 → **6/12 · 최장 10.6초**(부분 개선) · 상한 4 · 빠른 이벤트 서버 10대 12/12 · 주기 2.9~3.1초 · 기본 16 · 느린 이벤트 서버 16대 7/12(전 판과 같음 — 16대 모두 이벤트를 쉬지 않고 보내는 극단 조건).
  남은 것: 상한 1 에서는 주기 사이에 든 이벤트 읽기 한 번(축척 6~8초 > 간격 5초)이 다음 주기를 민다 — 상한을 지키면서 없앨 수 없다(**7회차 정정: 정규 주기가 읽던 그 서버를 기다린 이벤트가 주기 도중 자리를 가로챈 경로는 별개 결함이었다 — 7회차 성능 2 에서 고침**)(상한 + 1 전용 자리를 두면 없어진다 — 사용자 결정 대기). 실시간에서는 한 장비의 이벤트 읽기가 묶음 간격 30초(EVT_DEBOUNCE_MS)마다 한 번이라 축척 측정보다 작다(추정 — 실장비로 재지 않음).
- 화면 2 — G1 오류 행이 있어 적용이 잠겼는데 ‘맞지 않는 줄’ 안내가 ‘적용은 됩니다’ · G3 수동 수집이 이벤트 읽기로 건너뛴 서버(eventBusy)를 말하지 않음(5회차 엣지 #2 보고에 있었으나 고치지 않았던 것 — lastRun.eventBusy · 문구 ‘이벤트 읽기 중이라 건너뜀 N’).
- 남긴 것(다음 점검의 첫 후보): ① 이벤트 묶음은 하나씩 돈다 — 느린 · 응답 없는 장비가 든 묶음 동안 새로 온 다른 서버 이벤트는 그 묶음이 끝나야 읽힌다(같은 측정 Z: 200ms 6.9초 · 500ms 16.7초 · 무응답(시한 1초) 14.5초 — 기본 시한 15초면 분 단위로 추정).
  v3.52 이벤트 구독이 처음부터 가진 구조다(4회차는 정규 주기가 읽던 X 만 빼서 그 경우가 가려졌을 뿐). 묶음을 서버 단위로 나눠 돌리려면 이벤트 읽기 동시 실행 설계가 필요하다 — 사용자 결정 대기.
  ② 장비에 닿지 못한 인벤토리 읽기가 빈 인벤토리로 덮어쓰는지(엣지 축 관찰 · v3.52 전부터) — 파트 장애는 컬렉션 메타(failed)로 판정을 보류하지만 화면 값이 비는지 확인 필요.
- 작업 방식 교훈: ‘묶음당 한 번’ 처럼 비용을 줄이는 선택은 **지연을 어디로 옮기는지** 같이 잰다(1회차 P5 는 횟수만 셌다). 고친 경로가 가리던 다른 경로(4회차 skip 이 가린 묶음 지연)를 회귀로 본다.
- 회귀: `server/test/bmDebug3.test.js`(8건 — 엣지 #2 · 성능 P1 은 옛 방식 변이를 잡음) · 웹 `bmFolders/bmDebug1.test.jsx`(6회차 1건).

### v3.52 물리서버 기능 디버깅 7회차(2026-11-26 — 5축 × 1인 · 스냅샷 251bd269c = 1~6회차 수정 반영본 · 6회차 차이 집중)

확정(고유) 10 — 보안 0 · 판정 3 · 엣지 4(1건은 설계 판단과 겹침) · 화면 1 · 성능 2. 6회차 수정이 만든 회귀: 판정 #1 · 엣지 #1 · #2 · #4 · 성능 P1 · P2(6건).
회차별 새 확정: 46 → 48 → 32 → 13 → 10 → 10 → 10(고유). 1~6회차 재현은 다섯 축 모두 막혔다(판정 축 무작위 탐색 5,000회 lp 규칙 위반 0 — 같은 탐색이 5회차 판에서 1,500회에 13,499건을 잡음).
- 판정 1(6회차 회귀) — 업그레이드 뒤 첫 회차에 단계 · 당직 설정을 못 읽으면(읽기 오류 · 손상 → 빈 설정) 그 회차가 ‘멈춘 회차’ 로 돌아 옛 기록의 lp 가 **빈 목록으로 굳고**, 설정이 돌아오면 같은 단계를 다시 보냄
  → 설정을 못 읽은 회차는 계획 · 저장을 하지 않는다(`why: 'settings-unreadable'`).
- 판정 2(6회차 #4 의 남은 경로) — ‘Fujitsu M5’ · ‘Cisco M6’ 처럼 **제조사 + 세대** 줄은 세대 낱말만 남아 다른 제조사 같은 세대에 거짓 hit → 세대 · 판 낱말뿐이고 제품군 낱말이 없는 줄은 올릴 때 거절(‘HPE Gen10’ · ‘Huawei V5’ 도 — 제품군 · 모델을 적으라고 안내).
  이미 저장된 표(v3.50 ~)에 그런 줄이 있으면 대조는 예전처럼 맞을 수 있다 — 표를 다시 올리면 거절된다(남긴 것).
- 판정 3(v3.51 부터) — 부품 장애 DB 를 못 열면 `openFaults()` 가 [] 를 돌려 단계 회차가 **진행 · 확인 기록을 전부 지우고**, DB 가 돌아오면 확인한 장애에도 2~4단계가 다시 감 → `openFaultsOrNull`(못 열면 null) · 그 회차를 건너뛴다.
- 엣지 1(6회차 회귀) — 6회차 판정 고리로 엣지가 한 묶음에 urgent push 를 여러 번 보내는데, 중앙의 ‘곧 판정’ 창(30초 · 노드 하나)이 둘째 보고부터 30초 끝에 판정했다(엣지 쪽 판정 호출 시각만 재서 6회차가 놓침) → 중앙 창 5초 · 묶음의 첫 판정은 묶음이 끝나거나 1초(`EVT_JUDGE_FIRST_HOLD_MS`)까지 모은다(다음 판정 간격은 성능 1 에서 15초로).
  같은 측정(실제 중앙 라우터 · 실제 판정): 빠른 2 · 3대 묶음 0.23 · 0.25초(6회차 판 둘째 30.2초 · 5회차 판 0.26 · 0.37초) · 빠른 2대 + 느린 X 200 · 500ms: 빠른 쪽 1.2초 · X 6.2 · 13.1초(5회차 판 모두 5.3 · 13.2초).
- 엣지 2(6회차 성능 P1 회귀) — ‘정규 대기자 먼저’ 로 이벤트 읽기가 주기 꼬리에서야 자리를 얻고, 그때 정규 주기가 그 서버를 읽고 있으면 빼고 30초 뒤 다시 시도(꼬리 서버 42~58초 · 다시 시도 5번이 다 빠지기도)
  → 자리를 잡은 뒤 겹치면 자리를 놓고 그 방문이 끝나기를 기다렸다 다시 잡는다(4번까지). 같은 측정(꼬리 서버 · 함대 96 · 160): 5.6 · 8.7초 · 다시 시도 0회(5회차 판 5.5 · 8.7초).
- 엣지 3(v3.52 1회차부터) — 이벤트 뒤 urgent push 가 실패하면 표지가 사라져 다음 주기 push 는 urgent 없이(알림이 중앙 주기까지 늦음) → 보내지 못한 urgent 는 성공할 때까지 다음 push 에 싣는다(같은 재현: 문 연 뒤 주기 push urgent=true · 중앙 1.44초 판정).
- 엣지 4(6회차 P1 회귀 · 설계 판단과 겹침) — 함대가 상한보다 크면 이벤트 읽기가 어느 상한에서나 남은 정규 주기를 다 기다림(기본 16 · 함대 160 · 300ms: 이벤트 → 첫 요청 18.9초 / 5회차 판 2.0초)
  → 상한 2 이상이면 이벤트 읽기에 **몫**(상한의 1/4 · 최소 1)을 둔다 — 정규 대기자가 있어도 그 몫까지는 이벤트 먼저. 상한 1 은 몫 0(6회차 P1 그대로).
  같은 측정(이벤트 → 첫 요청): 96 · 200ms · 16 → 1.26초 · 160 · 300ms · 16 → 1.96초 · 48 · 200ms · 4 → 1.27초(6회차 판 6.94 · 18.93 · 15.42초 · 5회차 판 1.31 · 1.96 · 1.29초).
- 성능 1(6회차 엣지 #2 회귀) — 판정 고리 간격이 시작↔시작 2초 · 상한 없음이라 큰 묶음에서 판정 · push 가 묶음 크기에 비례해 쉬지 않고 이어짐(등록 1,200 · 이벤트 200대: 판정 20번 · 100ms 넘는 정지 21번 합 4초 · 엣지 push 43번 897KB — 1회차 P5 가 줄인 것을 되돌림)
  → 첫 판정(1초 모음) · 그다음은 **앞 판정이 끝난 뒤 15초**(`EVT_JUDGE_GAP_MS`)마다 한 번까지 · 묶음 끝(settle)에 남은 것을 바로 한 번. 판정 수 ≤ 2 + 묶음 길이 / 15초.
- 성능 2(6회차 P1 의 빈틈 · 상한 1) — 정규 주기가 읽던 **그 서버**를 기다린 이벤트는 그 방문이 끝나는 순간 깨어나, 정규 작업자가 다음 서버 자리를 잡기 전에 빈 자리를 바로 잡았다(상한 1: 정규 2~4/12 · 최장 23~31초).
  6회차 기록의 ‘상한을 지키면서 없앨 수 없다’ 는 이 경로에는 틀린 설명이었다(정정) → 이벤트는 몫이 남았을 때만 바로 잡고, 몫 밖(상한 1 등)은 늘 줄에 서서 한 틱 늦게 받는다. 같은 측정(상한 1 · 부하 0.4~1.0): 250ms 6/12 · 최장 10.6초 · 400ms 4/12 · 15.3초(가로채기 0 — 남은 것은 6회차 ‘주기 사이 이벤트 읽기’ 한계).
- 화면 1(2회차 문구부터) — 점검이 꺼져 멈춘 동안 행 표지 설명이 늘 ‘풀리면 지난 단계 가운데 가장 높은 단계를 바로 보냅니다’ 라 했으나, 멈춘 동안 단계 알림을 켰거나(다시 켬) 새 정책이 걸렸으면 실제로는 풀린 때부터 1단계부터 센다
  → 설명을 두 경우로 나눴다 · 릴리스 노트 6회차 줄의 ‘다시 켜기 … 두 번 보내지 않습니다’ 도 정정(다시 켜면 1단계부터 — 설계 A5).
- 결함 수에 넣지 않은 것: 재읽기 표지가 선 서버(이벤트 · unread)는 부품 장애 스캔이 그 서버를 ‘stale’(판정 보류)로 본다 — 1~4회차의 ‘받을 때 표지’ 와 같은 뜻이라 새 의미가 아니다(읽기 전 인벤토리로 판정하지 않음) · 이벤트 읽기 지연은 ‘정규 먼저’ 의 비용(상한 4 · 주기가 간격에 가까울 때 중앙값 1.1 → 2.4초 — 몫 1 반영 전 측정).
- 작업 방식 교훈: 판정 시점을 고치면 **알림이 실제로 나가는 쪽(중앙 판정 시각)** 까지 잰다 — 6회차는 엣지 쪽 판정 호출만 재서 중앙 창에 막힌 것을 놓쳤다. 공용 자원의 우선순위를 바꾸면 **양쪽 지연**(정규 주기 · 이벤트)을 함께 잰다.
- 회귀: `server/test/bmDebug4.test.js`(판정 3) · `bmDebug5.test.js`(엣지 · 성능 5 — 엣지 #3 · #4 · 성능 P1 · P2 는 옛 방식 변이를 잡음) · 웹 `bmFolders/bmDebug1.test.jsx`(U7 문구).

### v3.52 물리서버 기능 디버깅 8회차(2026-11-26~27 — 5축 × 1인 · 스냅샷 4582d6caf = 1~7회차 수정 반영본 · 7회차 차이 집중)

확정(고유) 7 — 보안 0 · 판정 3 · 화면 1(판정 #2 와 겹치는 U1 제외) · 성능 1 · 엣지 2. 7회차 수정이 만든 회귀: 판정 #1 · 성능 P1.
회차별 새 확정: 46 → 48 → 32 → 13 → 10 → 10 → 10 → 7(고유). 1~7회차 재현은 모두 막혔다(판정 축 무작위 탐색 두 씨앗 × 2,500회 위반 0 · 권고 정상 줄 38개 잘못 거절 0).
- 판정 1(7회차 회귀) — 설정을 못 읽은 회차를 통째로 건너뛰며 **닫힌 장애 기록 정리**도 멈춰, 그동안 같은 파트에서 다시 열린 장애가 옛 확인 · 보낸 단계를 물려받음(옛 장애를 확인했으면 새 장애는 단계가 영영 안 감)
  → 못 읽은 회차에도 닫힌 기록은 지운다(같은 sig 의 키 이전 후보는 남김).
- 판정 2 = 화면 U1(v3.51 부터) — 설정을 못 읽는 동안 목록은 ‘꺼짐’ · 행은 ‘꺼짐 · 정책 밖’ · 확인 단추 없음인데, 설정이 돌아오면 바로 보냄 → 행 표지 `paused: 'settings-unreadable'`(‘설정 못 읽음’ · 확인 됨) · 목록 머리 ‘설정 못 읽음(꺼짐 아님)’.
- 판정 3(v3.51 부터) — 부품 장애 점검을 켠 적 없는 노드에서도 단계 회차가 `part-faults.db` 를 만들어 ‘수집 안 함’ 이 ‘읽었고 0건’ 으로 바뀜 → DB 파일이 없으면 열지 않는다(열린 장애 없음).
- 화면 U2(2회차부터) — 멈춤 · 정비 창 보류 설명이 ‘건너뛴 단계는 결과에 밝힙니다’ 라 했으나 어디에도 밝히지 않음 → 알림 본문(‘2 · 3단계는 … 건너뜀’) · 회차 결과 줄(‘4단계(2 · 3단계 건너뜀)’).
- 성능 1(7회차 회귀) — 중앙 ‘곧 판정’ 창 5초가 판정 비용과 무관(시작↔시작)이라 엣지 30곳이 urgent 를 이어 보내면 중앙이 5초마다 통째로 동기인 전 함대 판정을 돔(엣지 30 × 장비 200: 루프 정지 11.8% · 최대 600ms)
  → 다음 ‘곧 판정’ 은 앞 판정이 끝난 뒤 max(5초, 20 × 앞 판정 길이)(`soonWaitMs` · `PART_FAULT_SOON_COST_X`) · 조용한 뒤 첫 보고는 바로 · 판정 중에 온 보고는 끝난 뒤 한 번 더(잃지 않음).
  같은 측정(엣지 30 · urgent 500ms 마다 60초): 장비 100 → 4.9% · 장비 200 → 5.0%(7회차 판 6.4 · 11.8% · 6회차 판 1.5 · 2.7%).
- 엣지 1(7회차 #3 의 남은 출구) — 재전송 고리가 5회 상한으로 끝나면 마지막 회차 도중 합류한 이벤트 보고의 urgent 를 잃음(중앙 끊김이 길면 고리가 늘 5회까지 감) → 상한 출구에서도 urgent 를 다음 push 에 싣는다.
- 엣지 2(v3.52 1회차부터 · 6회차 ‘남긴 것 ①’ 과 증상은 같고 원인이 다름) — 엣지 이벤트 묶음이 마지막 판정 push(WAN)가 끝나야 끝나, 중앙이 끊긴 동안 다른 서버의 이벤트 읽기(엣지 로컬)가 분 단위로 밀림(무응답 중앙 121~181초 · 긴 끊김에 묶음 256초)
  → 엣지는 마지막 push 를 기다리지 않고 묶음을 끝낸다(push 는 push.js 재진입 합치기가 묶는다) · 중앙(로컬 판정)은 그대로 기다린다.
- 결함 수에 넣지 않은 것: 이벤트 몫은 상한이 아니라 **최소 보장**이다(주기 사이 · 정규 대기자가 없을 때는 이벤트가 자리를 다 쓸 수 있다 — 기본 16 · 느린 이벤트 서버 16대 7/12 는 6회차 ‘극단 조건’ 과 같음 · 몫을 상한으로 묶으면 12/12 지만 이벤트 지연 3.6 → 16.4초) ·
  몫의 정규 주기 비용(이벤트 → 첫 요청 6.9~43.8 → 1.3~2.0초 대신 그 주기 1.4~2.8초 늘어남) · 작은 묶음 첫 판정 0.6~1.1초 늦음(첫 모음 1초) · 판정 중 보고를 끝난 뒤 한 번 더 돌리는 비용.
- 회귀: `server/test/bmDebug4.test.js`(8회차 2건 — 판정 #1 · #3 은 옛 방식 변이를 잡음) · `bmDebug5.test.js`(soonWaitMs · 엣지 2건 — 둘 다 옛 방식 변이를 잡음) · 웹 `bmFolders/bmDebug1.test.jsx`(8회차 화면).

### v3.52 물리서버 기능 디버깅 9회차(2026-11-27 — 5축 × 1인 · 스냅샷 0606cfe2a = 1~8회차 수정 반영본 · 8회차 차이 집중)

확정(고유) 11 — 보안 2 · 판정 4(엣지 #1 · 성능 P1 과 겹침 1) · 화면 4 · 엣지 1 · 성능 0(P1 은 판정 #2 와 같음). 8회차 수정이 만든 회귀가 대부분이다(보안 #1 · 판정 #1 · #2 · #3 · #4 · 화면 넷).
회차별 새 확정: 46 → 48 → 32 → 13 → 10 → 10 → 10 → 7 → 11(고유).
- 보안 1 = 판정 1(8회차 #3 회귀) — `partFaultDbExists()`(existsSync)가 권한 · 링크 고리 · 디스크 오류도 false 라 ‘열린 장애 0건’ 으로 확인 · 보낸 단계 기록을 지움 · 볼륨이 아직 안 붙은 ENOENT 도 같음
  → `partFaultDbMissing()`(ENOENT 만 — util/fileMissing.js) · 그래도 **진행 기록이 있는데 파일이 없으면 못 읽음**으로 회차를 건너뛴다(기능을 켠 적 없는 노드만 0건).
- 보안 2(v3.51 부터 · 8회차가 넓힘) — 확인 단추 `canAck` 가 쓰기 범위를 안 봐 일부 쓰기 범위 계정에 단추 → 403 → 확인 라우트와 같은 판정(쓰기 역할 ∧ 조회 · 쓰기 전체 범위 ∧ 데모 아님).
- 판정 2 = 엣지 1(8회차 성능 P1 회귀) — 곧 판정 간격의 ‘판정 길이’ 가 벽시계라 판정 안의 알림 발송(웹훅 대기)이 20배로(웹훅 2초 → 다음 판정 37초 · 무응답 → 10분) → 그동안 이벤트 루프가 **일한 시간**(`eventLoopUtilization().active`) · 간격 상한 60초 · 시계 역행은 0 으로.
  같은 측정(성능 축 cennotify9 — 엣지 30 × 장비 40 · 새 장애 5건 알림 뒤 둘째 보고 → 판정): 웹훅 500ms 2.3초 · 1,000ms 5.3초 · 정규 판정 합류 경로 0.9초(9회차 판 56.5 · 109.0 · 57.1초 · 8회차 판 4.2 · 4.4 · 0.7초).
- 판정 3(8회차 #2) — ‘설정 못 읽음’ 표지가 키 이전 후보(같은 sig)를 안 봐 확인한 장애가 ‘확인 안 함’ 으로 보임 → sig 로도 찾는다 · 단계 수는 말하지 않는다(화면 U2).
- 판정 4(8회차 U2) — 보냈으나 안 간 단계(fail · give)도 본문이 ‘건너뜀’ 이라 함 → ‘N단계는 보냈으나 받는 곳에 가지 않았습니다’ 로 가른다(`undeliveredNote` · 결과 줄 ‘N단계 안 감’).
- 화면 4(8회차 화면 수정에서) — U1 상단 줄 ‘꺼짐 아님’ 단정 → ‘켜짐 · 꺼짐을 모릅니다’ · U2 ‘설정 못 읽음’ 행이 지난 정책으로 센 단계 수 · 풀린 뒤 한 경우만 설명 → 단계 수 없음 · 두 경우 ·
  U3 첫 시도가 안 가 다시 보내는 회차의 본문에 건너뜀이 빠짐 → `skippedNote`(이미 적힌 skip 줄까지) · U4 ‘결과에 밝힙니다’ → ‘그 알림 본문에 밝힙니다’(결과 줄은 관리자 패널의 마지막 회차뿐).
- 엣지 2(v3.52 1회차부터 · 8회차 엣지 #2 의 중앙 쪽) — 중앙 노드의 이벤트 묶음이 로컬 판정 안의 알림 발송을 기다려 다른 서버의 이벤트 읽기가 밀림(웹훅 무응답 60.8초) → 묶음은 마지막 판정을 기다리지 않는다(중앙 · 엣지 모두).
- 보안 관찰(반영) — 곧 판정 간격은 시계가 뒤로 가면 한 시간 · 판정이 길면 10분까지 → 상한 60초 · 역행은 경과 0.
- 남긴 것: 부품 장애 **목록 화면을 여는 것만으로** `part-faults.db` 가 생긴다(`partFaultStatus` → `partFaultDbStatus` → open — v2.548 부터 · 단계 회차 쪽은 8회차에 막음). 화면 조회가 DB 를 만들지 않게 하려면 상태 조회 전반을 바꿔야 한다 — 다음 점검 후보.
- 회귀: `server/test/bmDebug4.test.js`(9회차 2건 — ELOOP · 다시 시도 건너뜀 · 둘 다 옛 방식 변이를 잡음) · `bmDebug5.test.js`(soonWaitMs 상한 · 역행) · `bmDebug6.test.js`(엣지 축 재현 2건 — 웹훅 지연 · 중앙 묶음) · 웹 `bmFolders/bmDebug1.test.jsx`(9회차 화면).

### v3.52 물리서버 기능 디버깅 10회차(2026-11-27 — 5축 × 1인 · 스냅샷 a426300cb = 1~9회차 수정 반영본 · 9회차 차이 집중)

확정(고유) 9 — 보안 3 · 화면 4(+보안 #2 와 같은 D4) · 판정 0(둘 다 화면 D3 · D4 와 같음) · 성능 2(#1 은 보안 #2 와 같음) · 엣지 0(#1 = 성능 #2 · #2 = 성능 #3 · #3 은 설계 — 아래). 9회차 수정이 만든 회귀가 대부분이다.
회차별 새 확정: 46 → 48 → 32 → 13 → 10 → 10 → 10 → 7 → 11 → 9(고유).
- 보안 1(9회차 판정 #1 의 남은 경로) — DB 파일이 없는 동안 판정 폴러 · 목록 조회가 빈 DB 를 새로 만들면 다음 회차가 ‘열린 장애 0건’ 으로 기록을 지움 → DB 를 만든 때(`meta.created_at` — 새 파일 · 스키마 재생성만, 옛 파일은 모름)를 적고,
  **그 DB 보다 오래된 기록은 2시간(`ESC_DB_GRACE_MS`) 동안 지우지 않는다**(같은 장애가 다시 잡히면 이어 간다 · DB 뒤에 시작된 기록이 빠지면 진짜 닫힘 — 반증 A5 유지).
- 보안 2 = 화면 D4 = 판정 #2 = 성능 #1(9회차 판정 #3ⓑ 회귀) — ‘설정 못 읽음’ 표지가 행마다 기록 전체를 훑어 목록이 O(행 × 기록) 동기(5,000 × 5,000 3~6초 · 20,000 × 5,000 20초) → 요청마다 sig 색인 한 번(WeakMap).
- 보안 3(9회차 전부터) — 비관리자 판본의 DB 오류 · 저장 사유에 서버 절대 경로 원문 → `hidePaths`(선형 정규식 · 길이 먼저 자름).
- 화면 D1 — ‘설정 못 읽음’ 설명이 돌아온 설정이 꺼짐인 경우를 빠뜨림 → ‘돌아온 설정대로(꺼짐이면 보내지 않음)’.
- 화면 D2(9회차 판정 #4) — ‘보냈으나 받는 곳에 가지 않았습니다’ 가 보내지 않은 단계(당직만 · 당직 없음)에도 붙음 → ‘N단계(사유)는 받는 곳에 가지 않았습니다’(`undeliveredWhy` — 기록의 마지막 fail · give 글자).
- 화면 D3 = 판정 #1(9회차 판정 #3ⓑ 회귀) — 표지의 sig 찾기가 열린 장애의 기록까지 · 첫 것을 골라 다른 열린 장애가 ‘확인함’ 으로 보임 → 엔진과 같게(열린 키 밖 · 같은 sig 면 마지막 것 · 후보 하나는 장애 하나에만 — 라우트가 `openKeys` 를 넘긴다).
- 화면 D5(v3.51 부터) — 회차 도중 확인돼 보내지 않은 줄이 빨강 · ‘안 감’ 으로 셈 → 결과 줄 `notSent` · 회색 · 따로 셈.
- 성능 2(9회차 판정 #2 의 남은 경로) — 곧 판정 비용의 ELU 가 프로세스 전체라 그동안의 다른 일까지 셈(배경 25%: 간격 16.4초) → **판정 몫(runOnce 의 스캔 · 전이 · 적용 — 알림 발송 제외)**만. 같은 측정: 배경 0 · 25% 모두 5.0초.
- 성능 3(9회차 엣지 #2 가 연 경로) — 묶음이 판정을 기다리지 않으니 판정(알림 포함)이 길면 ‘한 번 더’ 가 5회 상한에서 버려져 그 장애 알림이 정규 주기까지 늦음 → 상한을 넘은 요청은 곧 판정으로 한 번 더 잡는다.
- 정정: 9회차 기록의 ‘웹훅 500ms 2.3초’ 는 부하 없는 한 점이다 — 앞 판정이 끝난 때와 둘째 보고 시각에 따라 최소 간격 5초가 더해져 7.3초도 나온다(성능 축 10회차 재측정). 설계(최소 간격 5초) 안의 값이다.
- 사용자 결정 대기(엣지 #3 — v2.548 설계): 알림 발송이 판정 재진입 가드 **안**에서 한 건씩 순차로 돈다 — 채널 하나가 무응답이면 그동안의 모든 판정(urgent · 이벤트 · 훅)이 ‘알림 건수 × 약 30초’ 밀린다(엣지 축 측정: 무응답 웹훅 · 앞 판정 알림 1건 → 다음 보고 27.5초 · 3건 → 88.3초).
  알림을 대기열로 떼어 내야 없어진다(판정 · 알림 분리 설계). 릴리스 노트의 ‘웹훅이 느려도 늦어지지 않습니다’ 는 이 경우에 맞지 않아 문구를 고쳤다.
- 결함 수에 넣지 않은 것: DB 를 일부러 지우면 진행 기록이 있는 동안 회차가 ‘읽지 못했습니다’ 를 되풀이한다(화면을 열거나 폴러가 DB 를 만들면 풀린다) · 앞 단계 안내가 뒤 단계 본문마다 다시 실린다(글은 기록과 맞음).
- 회귀: `server/test/bmDebug4.test.js`(10회차 4건 — 유예는 옛 방식 변이를 잡음) · `bmDebug7.test.js`(엣지 축 재현 2건 — 배경 부하 · 5회 상한).

### v3.52 물리서버 기능 디버깅 11회차(2026-11-27 — 5축 × 1인 · 스냅샷 79a8ee507 = 1~10회차 수정 반영본 · 10회차 차이 집중)

확정(고유) 9 — 다섯 축이 같은 원인을 여러 번 짚었다. **10회차 보안 #1 의 ‘새 DB 보다 오래된 기록 2시간 유예’(keepOlderThanDb · meta.created_at)가 결함 4건을 만들어 되돌렸다**:
ⓐ 후보가 없어도 DB 를 열어 점검을 켠 적 없는 노드에 `part-faults.db` 를 만듦(8회차 판정 #3 재발 — 보안 · 판정 · 화면 · 엣지 · 성능 다섯 축 모두) · ⓑ 새 DB 가 다시 잡았다 진짜 닫힌 장애의 옛 확인도 남겨 다시 열린 장애가 물려받음(반증 A5) ·
ⓒ 시계가 앞선 created_at 이면 유예가 늘어남 · ⓓ 유예로 남긴 기록에 다시 켜기 초기화가 안 됨.
→ **대신**: 열었는데 0건이고 **이 DB 에 기록이 한 번도 없으면**(새로 만들어진 빈 DB — `partFaultDbHasHistory()` · part_state · part_event 행 없음) 진행 기록이 있는 동안 회차를 건너뛴다. 장애가 다시 잡혀 이력이 생기면 보통 회차(빠진 장애는 진짜 닫힘 — A5).
- 보안 #4(v3.44 전부터) — 같은 응답의 `hook.last.result` 가 가리지 않은 판정 결과(IP 파트 키 · 경로 · 등록부 상세) → `hookView`(last 와 같은 가림 · 바뀐 것만 복사).
- 판정 #5(10회차 D3 의 남은 경로) — 설정 못 읽음 표지가 sig 후보를 화면 순서로 나눠 엔진(DB 순서)과 다른 행이 ‘확인함’ → 라우트가 DB 순서로 계산하고 화면 순서로 붙인다.
- 화면 E2(10회차 D2) — 본문의 안 간 사유를 결과 글자 그대로 잘라 낱말 · 괄호가 끊김 → 짧은 분류(`shortWhy` — 첫 괄호 · 줄표 · 빗금 앞 · 24자).
- 화면 E3(10회차 D5 의 남은 절반) — 요약 ‘보낸 결과 N건’ 이 그 사이 확인된 줄까지 셈 → 뺀다 · 판정 관찰: notSent 줄은 건너뜀 · 안 감을 말하지 않는다.
- 엣지 #1(10회차 성능 #2) — 곧 판정 시작 때 판정 몫을 지워, 진행 중 판정에 합류만 하면 벽시계(알림 대기) × 20 으로 떨어짐(무응답 웹훅 46~87초) → 지우지 않고 마지막 runOnce 의 값 · 모르면 0(5초 바닥) · ‘+cap’ 사유가 쌓이지 않게.
- 작업 방식 교훈: **수정이 ‘시간 유예’ · ‘예외 창’ 을 더하면 그 창 안의 정상 사건(진짜 닫힘 · 다시 켜기 · 시계)이 모두 예외가 된다** — 상태로 가를 수 있으면(이 DB 에 이력이 있는가) 시간 창을 쓰지 않는다.
  DB 모듈은 한 번 열기에 실패하면 재시작 전까지 다시 열지 않는다 — DB 동작 시험은 **새 프로세스(별도 파일)** 에서(8회차 시험이 같은 파일 앞 시험의 상태로 헛통과했다).
- 직접 처리 필요(사용자 안내): 11회차 화면 축 에이전트가 실수로 `/nonexistent-cfg-dbg11/auth-secret`(시험용 무작위 시크릿)을 만들었다 — 에이전트 안전 검사가 삭제를 막아 사용자에게 알림.
- 회귀: `server/test/bmDebug8.test.js`(빈 새 DB · 기록 0건 노드 — 새 프로세스) · `bmDebug9.test.js`(엣지 축 재현 — 합류 곧 판정) · `bmDebug4.test.js`(훅 가림 · 짧은 사유).

<!-- 번호: 이 절들의 ‘v3.52(물리서버)’ · ‘v3.54(반증)’ 는 실제로 v3.56.0 으로 게시(main 의 v3.52.0 · v3.53.0 은 CVP · v3.54.0 은 실제 설치 OS · v3.55.0 은 집중 모니터링 자동 설치 — `docs/rules/idrac-server.md` ‘번호 안내’) -->
### v3.52 물리서버 기능 설계 과제(2026-11-27 — 디버깅 11회차 뒤 사용자 결정 ‘여기서 릴리스’ + 설계 과제 넷)

디버깅 1~11회차 확정 고유 46 → 48 → 32 → 13 → 10 → 10 → 10 → 7 → 11 → 9 → 9 — 0 으로 수렴하지 않았다. 남은 지적의 다수가 **구조(판정 안의 알림 발송 · 이벤트 묶음 단일 실행 · 공용 자리)** 에서 나와
사용자가 회차를 멈추고 설계 과제 넷을 이번 릴리스에 넣기로 했다.
- ① 서버 린트 CI 게이트(6회차 보안 축 제안 — `security/secretScan.js` 가 `safeLoadText` 를 import 하지 않은 것이 시험 실행 전까지 안 보였다): `server/eslint.config.js`(no-undef 만) ·
  `npm --prefix server run lint` 를 `npm run verify` · CI 에. 웹의 eslint · globals 를 쓴다(서버 devDependencies 를 늘리지 않음 — CI 는 웹 설치 뒤에 돈다). 변이(import 제거)를 잡는 것 확인.
- ② 이벤트 전용 자리(6회차 성능 P1 · 7회차 성능 P2 의 남은 것 — 상한 1 에서 이벤트 읽기가 정규 주기의 하나뿐인 자리를 쥐거나 주기 꼬리까지 기다림): 상한 밖 1 · 전체 ≤ 상한 + 1.
  예전 순서 시험(이벤트는 주기의 r2 · r3 뒤)을 새 불변조건(주기를 기다리지 않음 · 동시 ≤ 2 · 같은 장비 1 · 누수 0)으로 바꿨다.
- ③ 알림 발송 분리(9회차 엣지 #2 · 10회차 성능 #2 · 11회차 엣지 #1 의 뿌리 — 웹훅이 느리면 판정이 밀렸고 10회차 릴리스 노트의 ‘늦어지지 않는다’ 는 거짓이었다): 판정 가드 밖 FIFO 일꾼.
  9회차 재현 시험의 전제(5회 연속 합류)는 이제 생기지 않는다 — 시험을 ‘합류 0 · 그 장애 알림 12초 안’ 으로 바꿨다.
- ④ 이벤트 묶음 동시(8회차 엣지 · 9회차 엣지 #2 계열 — 느린 서버가 낀 묶음이 끝날 때까지 다른 서버의 이벤트가 기다림 + 끝난 뒤 간격 30초): 묶음 3개까지 · 간격은 마지막 시작부터.
- 변이 확인: 전용 자리 0 → `bmDebug3` 6회차 P1 실패 · 묶음 상한 1 → `bmDesign352` eventSub 실패 · 같은 서버 배제 제거 → `bmDesign352` 폴러 실패.

### 반증 12 — 설계 과제 · 11회차 수정분(2026-11-27 — 반증 3인 · 스냅샷 48ec3b6ad · main 의 새 규칙 ‘반증을 거친 수정만 릴리스’ 에 따라 11회차 수정분도 포함)

- 12a(② 전용 자리 · ④ 묶음 동시): 확정 2(보통 1 — 상한 1 에서 묶음 둘이면 둘째 읽기가 공용 자리를 빌려 다음 주기를 1.8초 밂 · 낮음 1 — 같은 묶음의 느린 서버가 끝날 때까지 다 읽은 서버의 새 이벤트가 기다림 1.36초)
  · 시험 위생 1(묶음 도중 초기화 → inflight −1) · 추정 1(바로 읽기 상한을 따로 세어 3 × 500). 무작위 혼합 10회 · 표적 6건에서 불변조건(동시 ≤ 상한 + 1 · 같은 장비 1 · 누수 0 · 잃음 0)은 깨지지 않음.
- 12b(③ 알림 큐 · 린트): 확정 7(보통 2 — 넘침이 주 화면에 안 보임 · 큐가 전이 전체를 붙잡아 판정당 약 447KB / 낮음 5 — 무게 0 · 뒤 판정 행에 발송 표시 · 끈 뒤에도 발송 · 대기 문구가 상한 밖까지 · 린트가 ESM 의 require · __dirname 를 놓침)
  · 관찰 3(채널 실패를 ‘발송’ 으로 셈 — 기존 결함 · 대기 시간 상한 없음 · 넘침이 해소부터 뺌). 모두 고쳤다(관찰 포함 — 대기 시간은 본문의 판정 시각으로 밝힘).
- 12c(11회차 수정분): 확정 4(보통 2 — **D1** 재시작 뒤 엣지 보고 전 첫 판정이 중앙분만 열면 엣지 확인 기록이 지워져 2단계가 다시 감 · **D2** 계속 빈 새 DB 는 기록이 기한 없이 남아 30일 뒤 새 장애가 옛 확인 · 단계를 물려받음
  / 낮음 2 — D3 이력 판정이 못 읽음(null)이면 0건을 닫힘으로 믿음 · D4 상태 조회가 켠 적 없는 노드에 DB 파일을 만듦) · 추정 1(D5 판정 몫이 성공 회차에서만 갱신).
- **구조 재설계**(새 규칙 ‘회차마다 수정이 새 결함을 만들면 구조를 다시 설계’): 알림 단계 기록의 ‘닫힘’ 판단은 7회차부터 DB 못 엶 → 파일 없음 → 빈 새 DB → 이력 없음 → 시간 유예로 다섯 번 고쳐졌고 매번 새 경로가 남았다.
  ‘열린 장애에 없음’ 이 닫힘인지는 **그 수집 주체를 그 DB 의 판정이 실제로 봤는가**로만 정해진다 — 판정이 같은 트랜잭션에 적는 `judged_agents` 로 바꿨다(D1 · D2 · D3 함께 해소 · 시간 창 없음).
- 작업 방식 교훈: ① 반증 에이전트에 ‘수정분’ 을 따로 주면(12c) 회차 점검이 보지 못한 회귀를 찾는다 — 다음 회차가 이전 수정을 본다는 가정은 마지막 회차에 성립하지 않는다.
  ② 픽스처가 설정 캐시를 비우지 않아 ‘단계 알림 0건’ 단언이 꺼진 회차로 헛통과했다(12c 회귀 시험 작성 중 — 켜진 회차인지(why)를 함께 단언). ③ 실패 경로의 finally 가 남은 대기열을 실제 채널로 흘려보내 변이 시험이 10분 넘게 멈췄다 — 정리는 대기열부터 비운다.
- 회귀: `server/test/bmDesign352b.test.js` · `bmDebug8.test.js` · 변이 11개(전부 잡힘 — 5번째는 실패 경로 finally 가 남은 대기열을 실제 채널로 흘려 멈춘 것을 고친 뒤 정상 종료로 다시 확인).

### 반증 13 — 반증 12 수정분 재반증(2026-11-27 — 같은 3인 · 스냅샷 e27c44a40)

- 13a(전용 자리 · 묶음): 확정 낮음 2(G1 못 읽은 서버 표지를 묶음 끝에 몰아 세워 다른 묶음의 성공 읽기 뒤에 남음 · G2 대기+도는 묶음 합계가 겹친 서버를 두 번 셈) · 관찰 1(G3 다시 시도 수를 다른 묶음 몫까지 지움).
  무작위 혼합 10회 — 동시 ≤ 상한 + 1 · 같은 장비 1 · 묶음 ≤ 3 · 잃음 0 · 누수 0 유지. 상한 1 에서 이벤트 처리량은 동시 1대(전용 자리)로 줄었다(설계상).
- 13b(알림 큐): 확정 6(보통 1 — N3 오래된 판정의 채널 실패가 화면에 안 남음 / 낮음 5 — N2 알림 0건 판정이 가득 찬 대기열에서 진짜 알림 200건을 밀어냄(12b #3 수정이 만든 것) ·
  N1b 상한 밖 열림까지 붙잡음 · N5 발송 표시를 partKey 만으로 · N7 건너뜀이 이유 없이 ‘0건 발송’ · D1 판정 시각 표기가 한 판정 안의 뒤쪽 알림에 안 붙음) · 관찰 N4(② 판정 통째 빼기가 마지막 상태를 뺌).
- 13c(알림 단계 정리 — 12c 재설계): 확정 3(보통 1 — **N1 judged 는 ‘보고함’ 이지 ‘판정함’ 이 아니어서 새 DB 에서 장비 실패 · 인벤토리 없음이면 확인 기록이 지워지고 2단계가 다시 감** /
  낮음~보통 1 — N2 판정된 적 없는 주체의 기록은 수동 닫기 뒤에도 영영 남아 같은 이름이 돌아오면 옛 확인을 물려받음 / 낮음 1 — N3 만들지 않은 DB 의 장애별 보기가 ‘열 수 없음’) · 추정 1(N4 표지 후보 어긋남).
- **구조 재설계 둘**(같은 자리에서 수정이 또 새 결함을 만들었다):
  ① 알림 단계 ‘닫힘’ — 판단을 전이 밖에서 새로 만들지 않고 **전이 자체**로: DB 의 닫힘 이벤트 + 판정 폴러가 진행 기록을 가상의 열린 장애로 같은 전이에 넣어 닫힌 것. N1 · N2 · N4 가 함께 풀린다.
  ② 알림 큐 — ‘넘칠 때만 특별 처리’ 를 버리고 **부품마다 마지막 대기 알림 하나**: N2 · N1b · N4 · N5 가 한 규칙으로 정리되고 메모리는 부품 수로 묶인다.
- 작업 방식 교훈: 반증이 ‘고친 판’ 을 다시 보면 수정이 만든 결함이 또 나온다(12 → 13: 확정 11 → 11). 같은 자리가 두 번 연속이면 그 자리의 판단이 **이미 있는 판정 코드와 따로 놀고 있는지** 먼저 본다 —
  닫힘은 transition 이, 넘침은 ‘부품당 하나’ 가 이미 답을 갖고 있었다.

### 반증 14 — 반증 13 수정분 재반증(2026-11-27 — 같은 3인 · 스냅샷 d556d24f9)

- 14a: 이번 수정이 만든 결함 0 · 기존 결함 확정 1(보통 — **H1** 이벤트 뒤 다시 읽기에서 503 · 404 도 ‘읽음’ 으로 쳐 재읽기 표지가 지워지고 30분 동안 다시 읽지 않음 · 6회차의 unread 정의) · 관찰 1.
- 14b: 13b 결함 전부 해소 확인(메모리 판정당 447KB → 2.0KB) · 확정 낮음 5(M3 키 왕복 시 받는 순서 — 이번 구조가 만든 것 · M2 보내는 중이던 열림의 표시 · M4 대기 중 문구 · M6 로그 누락 · 0건 판정 문구).
- 14c: 13c 결함 해소 확인(가상 전이가 실제와 다르게 닫는 경우 0) · 확정 3(낮음~보통 2 — M1 판정 재료 없는 기록은 가상 전이에 못 들어 영영 남음 · M3 가상 장애 하나에도 전체 관측 전이를 한 번 더(965대 × 66 부품에서 +238ms)
  / 낮음 1 — M2 다시 보이지 않는 장비의 기록은 지울 방법이 없음) · 추정 1(M4 정비 창 계수 섞임).
- 화면(Chromium · 메인 재판독): 항목 안 가운뎃점이 구분자와 헷갈림 · 같은 수의 넘침을 두 번 굵게 — 고쳤다.
- 정정(작업 중 내 실수): d556d24f9 에서 정비 창 시험 한 줄을 고치다 단언 하나(`maintHold: maint.hold`)를 주석 안으로 밀어 넣어 실행되지 않았다 — 다음 커밋에서 되살렸다.
  bmDebug7 ② 는 전량 검증과 함께 돌릴 때 실패하고 단독으로는 통과했다(부하 — 시간 의존 시험).

### 반증 15 — 반증 14 수정분 재반증(2026-11-27 — 같은 3인 · 20분 상한 · 스냅샷 535b95521)

- 15a: 확정 1(보통 — **J1** 이벤트 뒤 ‘읽음’ 기준이 바로 앞 저장값이라 바쁜 읽기가 이어지면 둘째부터 읽음으로 치고 표지를 지움) · 관찰(urgent 1회 추가는 정규 주기당 상한).
- 15b: 14b 결함 해소 확인 · 확정 2(낮음~보통 — **S1** ‘맨 뒤로’ 가 자주 바뀌는 부품을 굶김(14b M3 수정과 맞바꾼 결과) / 낮음 — S4 대기 중 문구에 건너뜀 등 빠짐) · `_unmarked` 가 틀린 행에 찍는 경우 0(first_seen).
- 15c: M1 · M4 깨지지 않음 · 확정 2(낮음 — **P1** 관측 거르기가 IP 바뀐 장비를 놓쳐 근거가 안 생기고 orphan 으로 셈 / 낮음~보통 — **P2** 정리 단추가 일시적 보류도 세고 ‘다시 보이지 않는다’ 고 단정 —
  재시작 직후 누르면 확인한 장애에 단계가 다시 감) · 추정 1(정리와 확인 단추 경합) · 관찰 1(상한 2,000 표시).
- Chromium(메인 재판독): 정리 결과 문구가 패널 맨 아래(저장 옆)에 떠 스크롤하지 않으면 안 보임 — 그 줄 자리로 옮겼다.
- 수렴: 회차별 확정(이번 수정이 만든 것) 12 → 13 → 14 → 15 = 11 → 11 → 7(보통 1 기존) → 5(보통 1 · 낮음~보통 2).

### 반증 16 — 반증 15 수정분 마지막 반증(2026-11-27 — 2인 · 15분 상한 · 스냅샷 9bcd817a8)

- 16a(읽음 기준): J1 해소 확인 · 보통 이상 0 · 확정 낮음 1(**K1** 컬렉션이 영구히 실패하게 되면 기준이 ok 로 남아 이벤트가 올 때마다 정규 주기당 헛 재읽기 1회 · urgent 1회 — 상한 있음 · J1 과 맞바꾼 성질이라 **고치지 않고 남김**).
- 16b(큐 · 정리): 정리 단추 쪽 새 결함 0 · 확정 보통 1(**Q** ‘같은 물리 부품(slot)’ 을 장비 id(IP)로 만들어 주소가 바뀌거나 재사용되면 다른 서버의 알림을 대신 처리 — 판정은 구분하는데 큐만 묶음) →
  판정이 단 키 이전 표지(migratedFrom)로만 잇도록 고쳤다(변이 잡힘 · 다른 서버 둘 다 나가는 시험). 관찰 2(edge-stale 3시간도 정리 대상 — 화면이 사유를 보여 준다 · 사유는 마지막 판정 시점).
- 반증 16 수정분(키 이전 표지 연결)은 **변이 · 회귀 시험만** 거쳤다 — 반증 17 은 돌리지 않았다(사용자 결정 ‘여기서 릴리스’ 범위 · 보고의 ‘타협한 것’).
- Chromium(메인 재판독 포함): 단계 패널 정리 문구 · 결과/실패 문구 위치 · 대기 중 알림 문구 — 1440 · 400 오류 0 · 넘침 0.

### 보안 잔여 11-27(2026-11-27 — 11-08 감사 잔여 · 8그룹 설계 → 설계 반증 → 격리 구현 → 반증 · 수정 루프)

- 대상: 2026-11-08 보안 감사(v2.914 정적 감사 · 5축 + CVE 점검)의 미조치분 — MEDIUM M1(C-1) · M3(D-1), LOW L2(B-1) · L4(B-3) · L5(C-2) · L6(C-3) · L7(D-2) · L8(D-3) · L12(E-3) · L13(E-4), 기존 OLD-1(2026-09-12 M-5),
  CVE 보너스(Node 런타임) · 웹 source-map-js. 기준 커밋 a821fd9e(main v3.58.0 직전). 그룹마다 설계 → 설계 반증 1인 → 격리 worktree 구현(새 시험 · 수정 전 판본에서 실패 확인 · 변이) →
  반증 1인 → must 가 있으면 고쳐 다시 반증. 공유 · 생성 문서는 그룹이 고치지 않고 메인이 합쳤다(그동안 그룹 브랜치의 생성물 대조 시험이 빨간 것은 예상된 것). 규칙 원문은 `security-api.md` · `edge.md` · `common.md` 의 '보안 잔여 11-27' 항목.
- **G1 M1 · L6**(중계 HAProxy 배포 명령 · SSH 창 크기 — 커밋 970c5b4e · 0bb8b6e6): 화면/API 명령은 좁은 문법의 정규형만 실행 · portal.env 값은 그대로 · 거절된 철거는 '철거 보류'(한 방향 · 시한 없음) · `termDim`.
  설계 반증 must 1(거절된 배포가 철거를 무효로 만들어 만료된 공개 포트가 화면 밖에서 열린 채 — fail-open → 보류 도입) → 구현 반증 1회차 must 1(R-1 관리자 재적용이 보류를 'error' 로 덮어 지운 매핑을 되살림 — 재현) →
  수정(판정 `setMappingStatus` 하나 · 경로 거절도 보류 · 유닛 `@` 앞) → 반증 2회차 must 0(should 3 · nit 4). 시험 `secResidual1127Proxy` 16 + 웹 15(수정 전 12/12 · 새 4/4 실패) · 변이 54/54 · 20/20(그 밖에 동등 변이 1 — ms 가 이미 보류 매핑을 뺀다).
- **G2 M3**(users.json OTP 시드 레코드 단위 봉인 — 1cfa126a · 107b3e8a): 원 감사 권고(전역 SECRET_FIELDS)는 택하지 않았다(이유 3 — `security-api.md`). 설계 반증 must 1(콘솔 도구가 포탈과 다른 키로 봉인 → 키 확인 값) →
  반증 1회차 must 3(M-1 봉인 모양 표시 이름 한 줄로 평문 설치가 정책 잠금 · M-2 root:root portal.env 설치에서 콘솔 OTP 등록 불가 · M-3 키 분실 복구 안내 부재 — 모두 재현) → 수정 → 반증 2회차 must 0(should 5 · nit 3).
  시험 `secResidual1127TotpSeal` 35(1차 수정 전 27/29 실패 · 2차 수정 전 9/35 실패) · 변이 36/37(남은 1 등가 V9a) · 23/23.
- **G3 OLD-1 / M-5**(firewall-cmd sudo 를 root 소유 인자 검사 래퍼로 — 사용자 결정 '래퍼로 제한' · 71368485): 설계 반증 must 1(패키지에 래퍼가 빠짐 — build-package cp · 구성 목록을 한 커밋에) →
  반증 1회차 must 0(should 3 — 문서 · 생성 문서 · 웹 문구, nit 3). 형제 결함 `isManagedRich` 앵커(forward-port · source-port 규칙을 지우던 것)도 고쳤다. 시험 `secResidual1127FwWrapper` 16(수정 전 16/16 실패) · 변이 44/45(남은 1 등가 — 인자 길이 1024 검사).
- **G4 CVE 보너스**(Node 22.23.5 · 압축본 저장소 해시 · 보안 하한 · 웹 source-map-js 1.2.2 — 9cd1f14a · 35eaccfb): 설계 반증 must 1(검증 버전 판정 줄 변이를 시험이 못 잡음 → `VERIFIED_NODE_VERSION`) →
  반증 1회차 must 0(should 3 — 공유 문서 · 22.23.5 실행 시험 0건 · Chromium). 시험 `secResidual1127Runtime` 11(수정 전 11/11 실패) · 변이 40/40. 핀 두 줄은 SHASUMS256.txt.sig GPG 서명(5BE8A3F6…D356) 확인 뒤 복사.
- **G5 L12**(pyportal 허브 수신 단계 시한 · 연결 자리 선획득 — 311a9d92 · 42ddbdb2 · 4cfd640e · 0ba0f92c): 설계 반증 must 3(keep-alive 로 무기한 · 즉시 거절의 빈자리 복권 · 선언 길이로 늘어나는 본문 시한) →
  반증 1회차 must 1(M1 공격 중 기존 정상 keep-alive 가 자리를 잃음 — 느린 읽기에서 수정 전보다 악화) → 느린 단계 우선 되찾기 · 응답 쓰기 시한 · 미인증 큰 본문 선거절 → 반증 2회차 must 1(R2-1 단계 갈아타기로 되찾기 회피 — 새 사용자 0%) →
  연결 단위 누계(반감기) · 계정당 보호 상한 → 반증 3회차 must 1(R3-1 `Expect: 100-continue` 한 줄로 헤더 드립분이 누계에서 빠짐) → 덮어쓴 단계 진행분도 누계에(`ConnPhase.enter`). 반증 4회차 **must 0**(R3-1 막힘 — 단위 0.593 · keep-alive 8/8 · 새 사용자 28/28 ·
  RTT 0 · 0.8초 정상 클라이언트 점수 수정 전과 같음 · 변이 6/7 — 생존 `phase=None 선행 제거` 는 결정적 시험 `test_overwrite_clears_phase_before_adding` 으로 메움) ·
  should 1(재현 — 1회차 8708d24f 부터의 회귀: **파이썬 3.13** 은 HTTP/0.9 요청 줄 `GET /` 에 headers 를 dict 로 둬 `_drain_body` 의 `get_all` 이 AttributeError →
  미인증 한 줄마다 traceback 32줄 · 응답 없음. a821fd9e 는 200) → `getattr(..., 'get_all')` 없으면 Content-Length 없음과 같게 + `test_http09_request_line_leaves_no_traceback`
  (수정 전 실패 · 3.11 · 3.12 · 3.13 통과 — CI 는 3.9 · 3.12 라 이 경로를 실제로 타지 않는다). 시험 `pyportal/tests/test_sec_residual_1127.py`(1회차 26 → 56) ·
  변이 29/30(stock.close 등가) · 23/23 · 13/13 · 6/7+1 · pyportal 전량 475(3.13 — 그중 느린 읽기 공격 keep-alive 시험이 전체 실행 1회에서 2건으로 실패 · 단독 13/13 통과 — 시간 민감 간헐로 판정, 실패 메시지에 결과 · drops 를 싣게 함).
- **G6 L13 · L4**(CSP connect-src · 본문 전 판정의 디스크 쓰기 — 7aab3bc1): 설계 반증 must 0(should 6 · nit 5) · 반증 1회차 must 0(should 1 — 생성 문서 · nit 3 · Chromium 153 실측으로 옛 정책은 외부 wss 통과 · 새 정책은 위반).
  시험 `secResidual1127Csp` 15(수정 전 11 실패 · 4는 회귀 고정) · 변이 25/26(남은 1 등가 — IPv6 '[' 거부 줄).
- **G7 L7 · L8**(데모 계정의 관리자 등록부 가림 · 관리자 로그 뷰어 비밀값 가림 — 규칙 원문 `demo.md` '보안 잔여 11-27 G7'): 원 감사의 '3개 경로' 는 실측으로 15개 넘게 나왔다(1회차 — 서버 정보 · 서버 명령 · IP 스캔 · 설정 · 온보딩 키 ·
  계정 · 메일 설정 READ_DENY + 로그 출구 넷 `redactLogEntries`). 하네스(데모가 닿는 모든 GET 에서 '데모 ⊆ operator')가 시드한 등록부에만 닿아 회차마다 시드를 넓혔고, 그때마다 기준 커밋부터 있던 경로가 새로 나왔다 —
  반증 1회차 must 1(시드하지 않은 Veeam B&R 등록부의 형제 경로) · 2회차 must 1(provision/saved — 사람 관리자의 IP 계획 · 작성자 · 형제 bareos-backup 목록) · 3회차 must 2(vc-ranges/suggest kind=idrac · 게스트 파티션 메일 from) ·
  4회차 must 1(같은 메일 실패 기록의 SMTP 서버 주소 → 메일 원문 전수 `demoMailTextView`) · 5회차 must 3(병합이 넣은 판정 사본 · 스토리지 /areas 데모 가드 누락 · main 새 cvp flow settings) ·
  화면 관찰 3건(Chromium — Bareos 데모 Director 만 · EM 고정 문구 · 리소스 적정성 뺀 엣지) → 그 반증 must 1(**메인 통합 커밋 16b29974 의 회귀** — 순수 데모 모드에서 데모 EM 세션 상세까지 403 + 거짓 사유) ·
  6회차 must 2(SAN 플로우 작업 추적의 SSH 계정 · 법인 note — operator 도 도구 다섯 곳에서 note 를 받았다) · 화면 반증 후속(fix2 — must 1 회귀를 핸들러 안 가드로 · Bareos 설정 안내 중립 문구 · operator 에게 가던 포탈 계정 이름 · 변이 34/34).
  각 must 는 고친 뒤 다시 반증했다.
  **구조 한계**: 6회차 측정에서 하네스가 아무것도 검사하지 않는 GET 96개 묶음(시드 · id 없음 — 데모 · 관리자 둘 다 404/409/503). 회차마다 기존 유출이 둘씩 나온 것은 '빠진 경로를 하나씩 막는' 방식의 한계로 본다 —
  adminOnly GET 데모 기본 거절 + 검토 허용 목록 전환을 사용자에게 권고(결정 대기 · 이번 판은 찾은 유출만 막음).
  **다음 점검 첫 후보**(재반증 7회차 '확인 못 함'): SAN 플로우 미리보기 말고도 감사 생략 POST 18개(provision/preview · vm-export/preview 등 — audit.js 감사 생략 목록)는
  데모 계정으로 본문을 채워 불러 보지 않았다 — demo.md 의 '감사 생략 POST 도 같은 판정' 규칙이 실제로 지켜지는지 미확인.
- **G8 L2 · L5**(옛 방식 엣지 목록 평문 HTTP · 중계 haproxy.cfg 임시 경로 — a9a44cf2): 설계 반증 must 1(평문 엣지만 있는 현장에서 화면이 '할 일 없음' 을 초록으로 — 결과에 reason · 웹 경고) → 반증 1회차 must 0(should 2 · nit 5).
  감사가 놓친 형제 경로(적용 직후 `manager.pushToEdges` — 판정 0개)도 같은 판정. 시험 `secResidual1127EdgeRelay` 27(수정 전 25 실패) + 웹 3 · 변이 35/36(남은 1 등가 — 싱크가 edge.url 을 판정해도 fail-closed 라 같음 · 형식 증명 아님).
- **후속 반증(2026-12-06)**: G2 반증 2회차 must 0(should 2 · nit 5 — 본문 별칭 `iloPassword` · 배열 본문 · 프레임 순회(I1b 메모리) · 생성 런처의 환경 정리 · `bash -p` 재실행 — 상세 `security-api.md`) ·
  화면 반증 2회차 must 0(should 2 · nit 4 — S-A 스윕의 가드 인정이 넓음(최상위 문장 · 목록 라우트만) · S-B Bareos 중립 문구 범위 · N-a EM 사유 구두점 · N-b 순수 데모 모드의 실환경 확인 Bareos 칸 ·
  N-c 주석 · N-d 데모 EM 분기 변이 생존 → 모두 반영 · 상세 `demo.md`) · 운영 반증 6회차 must 0 · should 0 · nit 3(포탈 백업 소개의 엣지 상태 파일 · 설치 패키지 조건 문구가 판정보다 좁음 ·
  `unreadableDetail` 공백 보존 시험 없음 → 반영) + 범위 밖 관찰 `resolveInstaller` 의 글자 아닌 지정 경로 TypeError → 고침. 각 수정은 시험 · 변이(N-b 3/3 · N-a 3/3 · 운영 6/6 · 1/1)를 거쳤다.
- **후속 반증 3회차(2026-12-06)**: G2 반증 3회차 must 0 · should 1 · nit 7 · 정정 1(T-1 65겹 배열이 배열 머리 판정을 비켜 감 → 깊이 상한 제거 · 순환 멈춤 · T-3 bash 가 모르는 환경 글자(함수 글자 ·
  식별자가 아닌 이름)가 서비스 계정 프로세스로 감 → `vp_as_user` 가 이름만 `env -u` 로 뗌 · T-8 형제 권한 내림 두 곳 `env -i` · T-4 · T-5 · T-6 · T-9 문서 정정 · MI17 과대 정정 — 상세 `security-api.md`) ·
  화면 반증 3회차 must 0 · should 2 · nit 5(S3-1 운영 관리자 경로의 '매핑됐고 기록 없음' 단정 — 기존 결함 · S3-2 데모 매핑 가림 변이 생존 · N3-1 가드 목록 파일 쌍 · N3-3 · N3-4 · N3-5 — 상세 `demo.md` ·
  N3-2 /health 의 위치 의존 합성은 기존 동작으로 남김) · 운영 반증 7회차 must 0 · should 0 · nit 0(종결). 변이: G2 19/19 · 화면 11/11.
- **후속 반증 4회차(2026-12-06)**: G2 반증 4회차 must 0 · should 2 · nit 6(U-1 3회차 순환 대비가 미인증 깊은 본문 순회를 약 2배로 — 내 수정이 만든 회귀 → 파서 출력 호출자는 acyclic · 배열 머리는 Brent ·
  U-2 `vp_env_scrub` 이 /dev/fd 없으면 실패 열림(2회차 수정분) → 명령 치환 + 사후 확인 · U-3 줄바꿈 이름 · U-4 · U-5 bash 가 버리는 글자 · U-6 '방문 상한 없음 고정' 과대 정정 · U-7 · U-8 — 상세 `security-api.md`) ·
  화면 반증 4회차 must 0 · should 1 · nit 5(S4-1 목 모드 설정 못 읽음 → 데모 켜짐 → 원장에 데모 잡 — 3회차에 '범위 밖' 으로 줄여 적은 것 정정 · N4-1 못 읽음을 '매핑 없음' 으로 단정한 형제 경로 13곳 ·
  N4-2 요약의 판정 불가 · N4-3 시험 기본 인자 · N4-4 주석 · N4-5 띄어 쓴 말줄임 — 상세 `demo.md`). 변이: G2 8/9(남은 1건은 ~~이중 잠금 — 사유 기록~~ → 5회차 V-1 정정: 독립된 잠금이었다 · 5회차 시험이 잡음) · 화면 20/20 + 가드 A2 잡힘.
- **후속 반증 5회차(2026-12-06)**: G2 반증 5회차 must 0 · should 0 · nit 6 · 정정 1(V-1 끝 표지 '이중 잠금' 판단 반증 — DEBUG 덫으로 재현 · V-2 umask 명령 치환 실패 열림(2회차부터) ·
  V-3 4회차 줄 나누기 루프가 큰 환경에서 제곱(3만 2천 개 90.9초 — 내 수정이 만든 비용 → 선형 분할 9.7초) · V-4 · V-6 4회차 문서 서술 정정 · V-5 acyclic 무시 변이 생존 → 실행 시험) ·
  화면 반증 5회차 must 0 · should 2 · nit 5(**S5-1 잡 삭제 · 실행 취소가 못 읽음을 '설정에 없음' 으로 보고 원장에서만 지움 — 파괴적 · 운영 기존 결함** · S5-2 그룹 실행 '보내지 못함' → '실패' — 4회차 수정이 만든 회귀 ·
  N5-1 · N5-2 형제 '없음' 단정 · N5-3 데모 계정 503 · N5-4 · N5-5). 4회차가 13곳을 고친 뒤 형제 경로가 또 나와 **부분 수정을 멈추고 구조를 바꿨다** — Bareos 라우트를 등록하는 감싸개가
  허용 목록 밖 라우트에 못 읽음 관문을 붙인다(기본 거절 · 88개 중 79개 · `routes/api/bareosGate.js` — 상세 `security-api.md` '반증 5회차' · `demo.md`). 변이: Bareos 12/12 · G2 5/5.
  N5-4 에 적힌 P4 · J0(4회차부터 생존)를 남긴 사유: P4(합성 경로 실패 대체값을 빈 집합 → null)는 demoDirectorSettings · effectiveSettings 가 던져야 닿는데 loadSettings 는 던지지 않는 분기 · J0(buildFieldChecks 기본 `bareosMappedOf` false → true)는 라우트가 늘 값을 넘겨 기본 인자가 쓰이지 않는 자리(판독) ·
  5회차 S2 · S3(`settingsUnreadable*` 의 catch 를 실패 열림으로)도 settingsLoadError 가 던질 길이 없는 동치 변이 —
  4회차 기록에 사유를 적지 않았다(누락 — 여기서 보충). A2b(스윕 호출부가 상수 파일 이름을 넘기는 꼴)도 생존으로 남김.
- **후속 반증 6회차 화면(2026-12-06)**: must 0 · should 4 · nit 6. 관문은 관문 안을 덮었고 **관문 밖 소비처 · 관문 자체**가 나왔다 — S6-1 백업 현황(veeam.js)이 빈 설정으로 전 법인 'Bareos 미설정'(재현) ·
  S6-2 그룹 예약 틱이 못 읽는 동안 회차를 '놓침' 으로 넘김 · S6-3 시험 모양 · S6-4 설치 화면 조회 허용 · N6-1 데모 통과가 도구 권한 라우트에도 있어 '미설정' 이 공용 캐시로 샘(재현 — 5회차 수정이 만든 결함) ·
  N6-2 감싸개의 use · param 우회(변이) · N6-3 허용한 멈춤 버튼이 화면에서 닿지 않음(남김) · N6-4 서비스 점검 '비활성' · N6-5 문서 409 → 400 · N6-6 멈춤 저장 변이. 고친 방식: 관문 밖 소비처는
  `readableSettings`(못 읽으면 null) · 데모 통과는 관리자 전용 라우트만 + 캐시 열쇠 비트 · 감싸개가 use 류를 던짐 · 소비처 26개 전수 분류 시험(새 소비처는 분류해야 녹색) · 일일 요약 메일은 만들지 않고 실패로.
  상세 `security-api.md` '반증 6회차 화면' · `demo.md` 정정. 변이 21건 중 20건 잡힘(M10 은 시험 ⑧ 추가 뒤) · M21 동치 생존(첫 실행의 '잡힘' 은 변이 글자의 문법 오류 — 정정).
- **후속 반증 7회차 화면(2026-12-06 — Chromium 판독 · 메인)**: 백업 현황의 숫자 줄 · 7일 칸이 서버의 Bareos 모름 표지를 쓰지 않아 '지금 실행 중 Bareos 0' · '백업된 용량 Bareos 0 GB' · 7일 'Bareos 0 · Full 0'(재현 —
  설정 못 읽음 · Director 조회 실패 · 원장 못 읽음 모두). 고친 방식: 하한 '≥' · 부분 합 '*' · 모두 모르면 '—' · 부분 합 판정 하나(`siteBytesPartial` — 용량 막대와 공유) · 7일 칸 `weekBareosText` · 펼친 줄 `schedEmptyText`.
  시험 `backupSummaryUnknown382` · 변이 18/18(JSX 세 건은 소스 대조로만 — 그리기는 Chromium). Chromium 8회차 판독으로 7일 칸 '≥0' → '—' · RPO 부분 값 '*'(변이 4/4) 추가. 상세 `security-api.md` '반증 7회차 화면'.
- **후속 화면 반증 7회차(2026-12-06 — 에이전트)**: must 0 · should 1 · nit 6. S7-1(재현) 손상 설정 위의 Director 추가 · 공통 저장이 표지를 지워 관문 · 고아 잠금을 풀었다 → 손상 중 저장은
  명시 확정(`resetCorrupt`)만 · 409 에 고아 수 · 화면 확인 대화. N7-1 백업 현황 캐시 열쇠에 설정 조각 · N7-3 보류 중 놓친 회차 사유 'held' · N7-4 분류 시험 로더 자동 인식(파일 단위 토큰은 남김 — 타협) ·
  N7-2 · N7-5 문서 정정 · N7-6 세부 표지 · Director 회차 시험. 변이: S7-1 19/20(1 동치) · N7-1/6 8/8 · N7-3/4 은 `security-api.md` '화면 반증 7회차(에이전트)'.
  Chromium 9회차 판독: 백업 세부 정책≠실제 · RPO 미달 칩이 모르는 VM 을 뺀 수를 하한 표지 없이 보였다(main 부터) → '≥N' · '—' + 제목(`filterUnknownCounts` · 변이 17/17).
- **후속 화면 반증 8회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 4. N8-1 재시작 직후 보류의 놓침 사유(따라잡기 범위 기준) · N8-2 원장 못 읽음 갈래(일정 표지 · 캐시 비트 · 보류 문구 — 조사 중 표지 없는 Director 회차 · 캐시 꼴 추가 발견) ·
  N8-3 409 고아 수 두 갈래 시험 · N8-4 문서 변이 수. 변이 14/14. 남긴 것: 보류 중 재시작의 앞 구간 'down'. 상세 `security-api.md` '화면 반증 8회차'.
- **후속 화면 반증 9회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 4(8회차 수정의 회귀 없음). N9-1 원장 못 읽음 + 인증 정지 조합이 'Director 조회 실패' 로 말함 · N9-2 Summary '다음 회차' 가 보류 중 그룹 회차 ·
  범위 계정 스케줄 수 0(v2.837 부터) · N9-3 보류 중 스케줄 수정의 놓침 'down' → 보류 판정 공용 모듈 `groupHold.js` · N9-4 건너뛰기 우선 시험. Chromium 10회차 판독: '백업 안 된 VM 찾기' 의 초록 '0대'(모름 있음 · main 부터) → 하한.
  변이 22/24 → 생존 R01(원장 못 읽음 틱 보류를 부르는 시험이 원래 없었다) · R03(판정이 던짐 — 시험할 수 없는 모양) 보강(`holdReasonOf` · ⑤ R01) 뒤 5/5.
  상세 `security-api.md` '화면 반증 9회차' · 'Chromium 10회차'.
- **후속 화면 반증 10회차(2026-12-06 — 에이전트)**: must 0 · should 2 · nit 2(9회차 수정의 회귀 없음 · 변이 41 중 40 · 생존 1 동치). S10-1 Summary 전체 법인 찾기 머리의 초록 '0대'(Detail 만 고쳤었다) ·
  S10-2 일일 메일 제목 'VM 0대'(모름 있음) → 하한 글 한 쌍(`staleCountPhrase` 서버 · 웹) · N10-1 그룹 파일 읽기 오류 회복 뒤 캐시 열쇠가 그대로(세대) → 원인에서(회복 적재가 세대를 올림) ·
  N10-2 예약 그룹 0개의 '그룹 보류 중' 덧글. 변이(메인) 16/16. Chromium 14회차: 숫자 줄 keep-all · 넘침 0 확인. 상세 `security-api.md` '화면 반증 10회차'.
- **후속 화면 반증 11회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 4(10회차 수정의 회귀 없음 · 변이 17 중 12 · 생존 5 = 동치 4 · 시험 공백 1). N11-1 백업 표시 · Bareos 정책 수집본도
  회복 뒤 세대 그대로(N10-1 과 같은 부류 — EM 매핑 · EM VM 기록도 같은 구조라 함께) → 세대 함수가 적재를 먼저 · 회복 적재가 세대를 올림 · N11-2 보류 덧글을 지우며 '스케줄 —' 표지도 사라짐 ·
  N11-3 지금 보내기 감사 기록 'N대' · N11-4 그룹 읽기 오류 → 없음 · 손상 갈래 시험 공백(10회차 '참고' 를 정정). 변이(메인) 15 중 14(생존 1 시험용 초기화). 상세 `security-api.md` '화면 반증 11회차'.
- **후속 화면 반증 11b회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 2(11회차 수정 재확인 — 네 저장소 회복 · 디스크 읽기 30초 간격 유지). N11b-1 VM 복제 잡 기록도 회복 뒤 세대 그대로(Detail
  Clone 칸 '모름' 60초) · N11b-2 11회차가 기대는 열쇠 조각 5개(변이 생존)를 지키는 시험 없음 → (저장소 × 라우트) 표 시험. 같은 부류가 세 회차 연속이라 전수(15 저장소 분류)로 바꿔
  Bareos 원장 · 설정 세대도 같은 규칙으로 고치고 전수 표 시험을 뒀다(새 저장소는 분류 없이 못 들어온다). 상세 `security-api.md` '화면 반증 11b회차'.
- **main 3.83.0 병합 반증 1(2026-12-06 — 에이전트 · f1f6ca7b0)**: 확정 1(보통) — M1 WAL 이 상한을 넘은 채 잠금이 풀리지 않으면 되밀기 갈래가 차례 시한 시계를 계속 되돌려
  60초 되돌림이 정지 감시(5분)까지 늦었다(두 부모보다 나쁨 · 재현) → 되밀기 중에도 같은 쪽이 이어서 쥔 시간. 시험 공백 4(M2 FIFO · M3 passOn · M4 pty 이름 떼기 · M5 keys 런처 환경)는 행동 시험으로 ·
  참고 M6(root 셸 SECRETS_KEY 가 keys 도구로) · 범위 밖(stat %F 로캘)도 고침. 변이(메인) 11 + 보강 재확인 3 — 모두 잡힘. 상세 `perf-db.md` '병합 반증 1' · `security-api.md` '병합 반증 1'.
- **main 3.83.0 병합 반증 2(2026-12-06 — 에이전트 · 2b6f0e72b)**: 낮음 2 · 참고 2. N1 WAL 되밀기 갈래가 따로 쥔 워커 쥠들(1ms 안쪽 틈)을 이어 세어 한 번도 시한을 넘지 않은 워커를
  되돌렸다(재현) → 잠금 공유 메모리 두 낱말 · [1] 워커 쥠 표(잡은 직후 올림). N2 런처 고침(M5 · M6 · 로캘)의 행동 시험이 root 전용이라 비 root 에서 변이 3 생존 → 로캘 시험 root 조건 해제 ·
  키 전달 구간 실행 시험(앞 기록 '변이 잡힘' 정정). 참고 N3(main 부모도 N1 꼴 — 함께 닫힘) · N4(`walCheckpointer3800` ⑦ CPU 경합에서 실패 — 범위 밖 · 단독 통과). 상세 `perf-db.md` · `security-api.md` '병합 반증 2'.
- **후속 화면 반증 11c회차(2026-12-06 — 에이전트)**: must 0 · should 2 · nit 3 · 참고 11(11b 수정 재확인 — 변이 21 중 17). S11c-1 IPAM 스캔 데이터센터 판정의 stat 토큰이 stat 그대로인
  회복(권한 복구 · 일시 EIO)을 못 봐 못 읽음 판정이 재시작까지 남음 · S11c-2 서비스 맵 · 물리서버 폴더의 읽기 오류가 손상처럼 굳고 화면이 읽히는 원본의 초기화를 권함 · N11c-1 서비스 감시 세대 함수가
  적재하지 않음 · N11c-2 전수 표 정규식 · 근거 확인이 이름만 · N11c-3 설정 세대 열쇠 조각 시험 없음. 메인이 표를 넓혀 OS 저장소(엣지 push 세대)도 같은 부류로 찾아 고쳤다. 앞 회차 시험이 EISDIR 로
  흉내 내 stat 이 바뀌던 것이 가린 결함이라 이번 시험은 fs 흉내(EACCES)로 바꿨다. 변이(메인) 21/21. 상세 `security-api.md` '화면 반증 11c회차'.
- **후속 화면 반증 11d회차(2026-12-06 — 에이전트)**: must 0 · should 4 · nit 3 · 참고 3. 11c 수정이 새 결함 둘(S11d-1 재읽기 간격 한쪽 비교 · S11d-4 섞인 상태 문구)을 만들어
  규칙대로 부분 수정을 멈추고 구조로 고쳤다 — 간격 판정은 공용 하나 + 소스 전체 훑기(기존 한쪽 비교 6곳 추가 발견) · 스캔 판정은 '입력 오류가 있는 판은 연장하지 않음' · 두 파일 저장소 표지는 파일별 종류.
  함께: OS 저장소 DB 모드 세대(S11d-3 · R3) · push 세대 try(S11d-5) · 쓰기 거절 문구(S11d-6) · 릴리스 노트 읽기 오류 데이터 유실(R2) · 공통 기능 목록 캐시(R1). 변이(메인) 서버 33/33 · 웹 2/2.
  상세 `security-api.md` '화면 반증 11d회차'.
- **후속 화면 반증 11e회차(2026-12-06 — 에이전트)**: must 0 · should 3 · nit 4 · 참고 5. 11d 의 '전수 훑기' · '넷 모두' · 'try 안' 세 주장이 반증됐다(정정 기록 — 훑기가 숫자 리터럴 간격 ·
  괄호 식 · 예외 파일 안의 새 식을 놓침 · vcenters.json 손상 빠짐 · 틱이 try 밖에서 세대를 먼저 읽음). 고침: 랙 가림 재료 간격 · 스캔 memo 시한 · push 틱(실제 진입 함수 시험) ·
  훑기를 식 단위 + 식 단위 예외로 재설계 · 간격 길이 변이를 잡는 시험 · 노트 목록 못 읽음 표지. 전량 시험에서 11d 의 폴더 503 표지 누락(P14-1)도 찾아 고쳤다. 변이(메인) 19/19.
  상세 `security-api.md` '화면 반증 11e회차'.
- **후속 화면 반증 11f회차(2026-12-06 — 에이전트)**: must 0 · should 2 · nit 4 · 참고 5. 11e 의 '예외는 파일 + 식 글자' 가 반증됐다(일부 글자 대조 · 개수 없음 — 변이로 재현).
  고침: A0 예외를 식 전체 글자 + 개수로 · 피연산자 경계(대입 · 같음 · return) · 기억 시각 이름(`_…At`)도 훑기 · 파일 값 핫패스 캐시 11곳(보안 설정 5 · 비밀 보관 2 · AD · 서버 성능 · CA 번들 ·
  Bareos 번들 신뢰)과 랙 인벤토리 흡수 · 요약 메일 간격을 공용 판정으로 · push 적재 실패 문구 · 노트 캐시 열쇠 ctime · 비관리자 안내. 변이(메인) 23/23. 상세 `security-api.md` '화면 반증 11f회차'.
- **후속 화면 반증 11g회차(2026-12-06 — 에이전트)**: must 0 · should 1 · nit 6 · 참고 9. 11f 의 '파일 값 기억 캐시는 공용 판정만 · 11곳' 이 **이름 꼴 `_xAt` 안에서만** 사실이었다(정정 —
  속성 꼴 `.at` 캐시 3건 재현: 엣지 사이트 위임 쓰기 403 · SSH '키 없음' · 설정 배지 거짓 경고). 고침: 공용 `snapMemo` · `sshKeyStore` 와 중앙 수집 방식 표 · RMA 자격 캐시 · 비밀 스캔 캐시를 공용 판정으로 ·
  재진입 가드 · 실시간 조회 유휴 정지는 역행 당김 · push 콘솔 원인 요약 · 설정 문서 생성기 makeJsonFileLoader. 변이(사본) 14/14. 남긴 것: 속성 꼴 411줄 전수(단조 시계 도우미 — 다음 과제) ·
  svcmonSilence 유예. 상세 `security-api.md` '화면 반증 11g회차'.
- **후속 화면 반증 11h회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 3(모두 재현) · 참고 10. 11g 의 벽시계 당김이 '역행 뒤 바로잡힘' 에 도는 회차의 가드를 놓았다(정정 — 재현).
  고침: svcstatus 재진입 가드 · Bareos 실시간 조회 유휴 정지를 단조 시계로 · push 콘솔 원인(`safeRawLoadText` + 코드 · 이름) · vcInfo 등록부 기억 · 엣지 이름 기억 · 시리얼 색인(+ 새로 고침 스로틀) ·
  월 저장소 집계 · 서비스 상태 계획 캐시를 공용 판정으로 · snapMemo 경계 시험. 변이(사본) 16/16. 남긴 것: 수집 pull · 서버 성능 폴러 주기 상한(벽시계) · 속성 꼴 407줄 — 단조 시계 도우미(다음 과제).
  상세 `security-api.md` '화면 반증 11h회차'.
- **후속 화면 반증 11i회차(2026-12-06 — 에이전트)**: must 0 · should 0 · nit 2 · 참고 4 — 11h 의 제품 수정은 반증하지 못했다. 시험만 고침: 최상위 await 를 첫 시험 위로(K1 — 거른 실행 거짓 실패 재현) ·
  콘솔 꼬리 단언(K2) · 다시 본 시각 갱신(R2). 변이(사본) 3/3. 남긴 것: 같은 구조의 시험 28파일 · 절전 뒤 Bareos 조회 120초(판독). 상세 `security-api.md` '화면 반증 11i회차'.
- **CI 실패 → 반증 11j · 11k · 11l회차(2026-12-06 — 에이전트)**: G2c rc=127 — `vp_as_user` 가 셸 PATH 로 확인하고 env 가 내보낸 PATH 로 다시 찾았다(로컬은 `/etc/bash.bashrc` 의 nix 프로필이 PATH 를
  export 해 가려졌다 — **정정**: 앞선 '전량 통과' 보고는 이 가림 위에 있었다). 11j 절대 경로 → 11k 빈 PATH · vp_safe_read → 반증 Q1(POSIX 모드의 type -P — 같은 주장이 세 번째 꼴로 깨짐) →
  11l 구조 변경: 권한 도구 찾기 판정 하나 `vp_abs_tool`(PATH 절대 항목만 · type -P 미사용) — vp_as_user 세 사본 · vp_safe_read · _vp_verify_run · 실행 래퍼. 반증 11l must 0 · should 1(첫 일치 시험 없음) ·
  nit 2(sh 이름 모드가 POSIX 가 아니었음 · 현재 폴더 사례가 가르지 못함) — 시험만 보강. 변이(사본) 11j 10 · 11k 5/5 · 11l 9/9 · 11m 3/3
  (첫 실행의 '수정 전 = HEAD' 실수 — 기준 커밋 고정으로 다시 돌림 · **정정**). 상세 `security-api.md` 'CI 실패 → 반증 11j · 11k · 11l회차'.
- **CI 실패 2 → 데모 Veeam 시각(2026-12-07 — 에이전트)**: 48a3a6741 의 CI(UTC 16:19)에서 `secResidual1127DemoLogs` ③ M-3 이 `/api/tools/backup-run/vms` 관리자 · 데모 응답 `lastBackup` 13ms 차이로 실패 —
  데모 Veeam 목이 마지막 완료를 `Math.min(now - 60_000, …)` 로 잘라 백업 창(UTC 16:00~18:35)에서 요청마다 바뀌었다(이 PR 이 넣은 시험 · 같은 시간대에 기준 커밋으로 재현). 수정 bbc620afd(예정 시각 기준) ·
  하네스 관리자-데모-관리자 감싸기. 반증 1: 수정 자체는 반증 실패(약 819만 항목 · 창 밖 값 동일 · 경계 3,630건 독립 계산 일치) · 시험 공백 중간 1(정렬된 표본 — 생존 8/12) · 낮음 1(예정 시각 상수) ·
  정보(lastRun 의미가 '마지막으로 끝난 실행의 시작' · 진행 중 VM 의 lb 나이가 1일 − ε 까지 — 늦은 now 로 판정하면 RPO 1일 넘음으로 셀 수 있음(추정 · 실제 경로는 ms 지연) · veeamEm.js 의 ms 단위 now 의존 — 남은 것).
  시험 재설계(정렬하지 않은 표본 · 10분 칸 · 경계 ms · 상세 전 칸) 후 변이 18/18 → 반증 2: 새 변이 12/12 생존(크기 · 복원 지점 수 · 결과 · 잡 이름 · 상세 크기 칸을 안 봄 · '≤ 2' 허용 폭 ·
  Symbol 칸(TASK_MSG) 누락) · 실행 날짜 129개 스윕은 반증 실패 · 시험 시간 대부분이 단언 메시지 생성 → 부분 보강을 멈추고 '바뀌어도 되는 곳은 셋뿐' 불변식으로 구조 변경(시제품은 반증 에이전트) → 변이 30/30.
  반증 3: 30/30 재확인 · 새 생존 9종(F1 중간 — 값의 내용 · 상세 작업 상태 · 주체 · 메시지를 안 봄 / F2 낮음 — boundaryIn 순환 / F3 낮음 — 내용 검사 하루뿐 / F4 정보 — 고정 표본 빈틈) ·
  D 133개 · 표본 하한은 반증 실패 → 시제품(content · consistent · refIn · ⑤ 끝의 nr) 적용 → 1~3회차 46건 중 40 잡힘 · 남은 6건(R7 표본 빈틈)은 수용(시험 머리말 · demo.md).
  상세 `demo.md` 'G7' 하위 항목.
- **WAL 반증 1 · 2(2026-12-06 — 에이전트)**: 3.81.0 회귀(WAL 수 GB) 수정의 반증. 2회차 must 0 · should 1(R1 조각 백필의 기본 조각 시간을 고정하는 시험 없음) ·
  nit 4(R2 · R3 시험 빈틈 · R4 목 백필 · R5 문서 수치) · 별건 should 1(X1 워커 등록이 잠김으로 한 번 실패하면 끝까지 주 스레드 체크포인트 · 로그 없음 — v3.80 부터).
  X1 다시 시도 · 거절 로그 · R1~R3 시험 · R5 수치 · 변이 17/18. 상세 `perf-db.md` 'WAL 반증 2'.
- **정정**(감사 · 앞 기록):
  - L5: '`sudo sh -c` 리다이렉트로 root 가 /tmp 에 쓴다' 는 틀렸다 — SSH 계정이 쓰고 root 가 `haproxy -c` 로 검증한 뒤 `install` 로 설치한다. 위협은 심링크 선점과 검증 · 설치 사이 내용 교체 두 갈래였다.
    같은 함수의 기존 결함: `withSsh` 의 ok:true 가 `applySite` 응답의 ok 를 덮어 검증 · 백업에 실패한 적용도 ok=true(화면 '성공' · 감사 로그 ok=true) — 기준 판본 실측(L5-4 · L5-5 expected false / actual true). 고쳤다.
  - L6: '동기 예외(`stream.write(null)`)' 는 ssh2 1.17.0 에서는 일어나지 않는다(판독) — 남은 결함은 수 범위였다.
  - L4: `bigJsonGate` 의 '부작용 없는 조회' 와 `server-security-history.md` 의 같은 기록은 틀렸다(유효 토큰이면 본문 전 동기 쓰기 — 세 곳이 각자).
  - M3: 'openSecretsDeep 는 키 이름과 무관하게 복호' 는 틀렸다(21회차 M-2 이후 비밀 칸만). L13: `/intro` 의 '세션 토큰이 없다 — 훔칠 것이 없다' 는 틀렸다(같은 출처라 localStorage 토큰이 읽힌다).
  - CVE 보너스의 '22.23.4+ 로' 는 그 뒤 22.23.5(2026-11-11 보안 릴리스)가 나와 22.23.5 로 올렸다 · `NETWORK-COMMS-FIREWALL.md` 의 '기본 22.20.0' 은 이미 낡은 값이었다.
  - 그룹 보고 정정: G1 1회차 '거절된 철거는 매핑을 지우지 않는다' 는 명령 거절에만 · '보류 매핑은 재사용을 막는다' 는 재적용 라우트로 깨짐 · G2 'portal.env 를 못 읽어도 키 확인 값이 맞으면 진행' 은 키 파일 설치에서만 참 ·
    G2 1차 거절 문구 '기존 OTP 로그인은 그대로' 는 키 분실 계정에 거짓 · G5 1회차 '가득 차면 가장 오래 유휴한 keep-alive 를 내보내고 요청을 마친 연결이 자리를 넘긴다' 는 반증 1회차 M1 로 폐기, 1차 수정의 '느린 단계에 가장 오래 머문 연결 먼저' 는 연결 단위 누계로 바뀜(R2-1).
- **남긴 것**(다음 점검 첫 후보 — 상세는 각 규칙 항목): G1 NSX 다이얼의 보류 매핑 재사용(S2-1 · 재현) · 배포된 적 없는 매핑의 보류 누적 + 주기마다 동기 전체 쓰기(S2-2 · 재현) · Data Plane 철거 실패를 성공으로 봄(S2-3) ·
  G2 다른 SECRET_FILES 흔적 판정의 원문 정규식(22회차 D-9 계열) · 반증 2회차 should 5 · Windows 키 전달 미확인 · G3 래퍼로도 남는 기능 권한(전 포트 drop 영구화 DoS) · `rma/deploy.js` 방화벽 유닛 · 실서버 firewalld 정규형 · SELinux 미검증 ·
  G4 중앙 함대 화면의 엣지별 보안 하한 판정 없음 · 22.23.5 로 돌린 시험은 CI 가 처음 · G5 빠른 실제 요청을 자주 보내는 연결 · 여러 출발지 · stdlib 헤더 상한(N-4) · 운영 비율 · 고지연 오인율 실측 없음 ·
  G6 구형 WebKit 근거 원문 미확인 · 서비스 워커 폴백 옛 헤더 · `tokenApplyJob.js:128` 주석 · G8 평문 엣지 중단에 알림 없음 · `POST /edge-sync` 응답 ok 어긋남 · `remoteBase` + `UPGRADE_TOKEN` 평문 경로 · `UPGRADE_TLS_INSECURE` ·
  자가 점검 wan-transport 가 옛 엣지를 세지 않음 · 옛 판의 `/tmp/haproxy.cfg.portal-*` 잔존 · 감사 detail 의 advisory 단계 표기(N-6) · `proxy/deploy.js` 의 `${cfgPath}.portal.tmp`(cfgPath 를 /tmp 아래로 두면 예측 가능 — 판독).
- **타협한 것**: G1 보류에 시한 없음(시한 = fail-open) · 거절 경고 억제는 프로세스 메모리 · G2 평문(기본) 정책 · 엣지 사본의 평문 시드(메인 판단) · G3 옛 설치본은 root 가 install.sh 를 다시 돌리기 전까지 무제한 ·
  G4 재설치 전 설치본은 하한 미만 런타임으로 계속(경고만) · CI GPG 확인 없음 · G5 공격 중 유휴 정리 유예(새 사용자 최소 reclaim_after 대기) · 느린 회선 정상 사용자 오인 가능 · 첫 헤더 시한을 입장부터 ·
  G6 Host 소스를 모든 응답에 덧붙임(HTML 만이 아님) · G8 기존 원격 http 옛 방식 엣지를 승계 없이 즉시 중단(S-09 의 '저장값 동일 → 경고' 와 다르게 — 관리자 토큰이 실리므로 · 사용자 확인 대상).
- 작업 방식 교훈: `common.md` '시험 · 반증 작업 교훈 — 보안 잔여 11-27'. 구현 반증에서 must 가 나온 것은 셋이고 모두 **수정이 새로 만든 상태 · 등록**에서 나왔다 —
  G1(1회 — 새 '철거 보류' 를 기존 재적용 라우트가 덮음) · G2(1회 3건 — users.json 을 SECRET_FILES 에 넣은 것 · root 소유 portal.env · 키 분실 갈래) · G5(3회 연속 — 매번 되찾기 '판정 기준 시각' 의 다른 구멍).
  형제 경로 · 기존 소비처(재적용 라우트 · 흔적 판정 · 100-continue)를 수정의 새 상태 기준으로 다시 훑는 것이 반증보다 먼저다.

### v3.78.1 OS 보안 점검 디버깅 1 · 2회차(2026-12-04~05 — 점검 8인(Opus 4 · Fable 4) → 수정(Opus) → 반증(Fable 4) → 2회차 수정(Opus) · 메인 Fable — 실제 릴리스는 3 ~ 8회차와 함께 v3.87.1 · 번호 3.78.1 은 다른 기능이 먼저 게시)

방식: 사용자 지시 ‘점검 · 반증은 Fable, 수정 구현은 Opus’. 1회차는 같은 네 묶음(S 보안 서비스 · 판정 · 설정 / I 설치 스크립트 / R 실행기 · 라우트 · 게스트 작업 · 스크립트 / W 화면)을 Opus 4 · Fable 4 가 따로 점검했고,
수정 4묶음(Opus) 뒤 Fable 4 가 반증했다. 2회차는 반증 결과를 같은 네 묶음으로 고쳤다(Opus). 재현 · 이유의 묶음별 기록은 `docs/design/os-security/README.md` §5-14 ‘디버깅 회차(2026-12-04~05)’, 규칙은 `server/src/ossec/CLAUDE.md`.
- 1회차 반증(높음/중간/낮음): S 0/0/8 · I 1/1/2(+ 낮음~중간 1) · R 1/4/4 · W 0/3/14.
- 확정 결함 요약(1회차 점검 → 1회차 수정 → 반증으로 뚫린 것 → 2회차):
  - S: 진입 판정(링크 · 확장자 없는 진입) · 소켓 지우기(죽은 코드였음 — Node close 가 지운다) · 지난 점수(1회차 `prev_admin` 칸이 내려 깔았다 올리면 증상 재발 → 칸 삭제) · 예외가 점수를 없앰 · 판정 0건 · `noScore` ·
    범위 밖 행 조회 · 정리(`pruneGone` · 하루 1회 정리) · 설정의 끔 · 고르지 않음도 조회 때 범위 밖(`configScopeOf`) · L-AC-03 거짓 통과 · 캐시 키 겹침 · 사유 · id 규칙 · `CONFIG_RANGES`.
  - I: root 의 링크 추종(runtime · 백업 이름) — 1회차 ‘한 번 더 확인’ 이 inotify 경합으로 18~20/20 뚫림 · cp -a 하위 링크 8/8 → 2회차 교체 구간 구조 재설계(작업 폴더 · cwd · 바로 아래 rename) — 같은 공격 0/120 · 0/32 ·
    설정 이전 중간 경로(밖의 users.json 복사 재현 → 고침) · 보안 계정 판정(숫자 겹침 · 자기 자신 구성원 · `--user vmportal-sec`) · chown -R 경합 · 안내 문구 글로브.
  - R: 게스트 출력 선점 — 1회차 `set -C` 가 FIFO 로 거짓 통과 17/20 → 2회차 전용 폴더(위조 0) · 계정 잠금 — 1회차 문이 첫 성공 뒤 무제한(동시 4 → 16번 · 16 → 56번) · 표기 셋 9번 · 도중 암호 교체 미반영 → 세는 문 · 키 정규화 · 설정 다시 읽기 ·
    0대 회차가 범위 알림을 건너뜀(1회차 R19 의 회귀) · 도중 등록부 변경 · 설정 못 읽음을 ‘계정 없음’ 으로 · 식힘 메모리 · vCLS · 라우트 id 자름 · 크기 문지기 · PowerShell `RV` 별칭 · shadow 빈 줄 · faillock 꼴 · 514/rsyslog.
  - W: 폼이 다른 대상으로(높음) · ‘점검 중’ 고착 · 폴링 멈춤 · 503 때 탭 사라짐 · ‘[object Object]’ · 탭 새로 읽기 · 잠금 → 반증이 빨리 끝나는 회차 · 다시 읽기 한 번 실패로 오류 상자 · 결과 글이 화면 밖을 더 재현 → 회차 id 판정 · stale 한 줄 · 결과 글 자리.
- 남긴 것(다음 점검의 첫 후보 — 근거는 §5-14 ‘남긴 것 · 실기 미검증’): Windows 실행(도우미 이름 · cmd 따옴표 · 선점 방지 없음) · `MakeDirectoryInGuest`/`DeleteDirectoryInGuest` 는 가짜 SOAP 만 · install.sh 통째 실행 못 함 · `$PREFIX` 부모 소유 전제 ·
  수명표 최신 판 · 지원 종료 판정이 넣을 때 굳음 · 이력 점수와 지금 점수(예외) · 이미 도는 vCenter 의 도중 위임 · 남은 소켓 치우기 경합 · 화면 소스 스윕의 한계 · 출력 폴더 선점에 의한 매번 113(가용성).
  사용자 결정 대기(메인 기본값): 같은 계정 동시 수 = ‘동시에 점검’(기본 4 · 공용 계정 하나면 회차 약 3.4배) · 범위 밖 400일 뒤 마지막 결과 삭제.
  2회차 후속(메인 판독 뒤): 출력 폴더를 이름이 보이기 전에 `MakeDirectoryInGuest` 로 먼저 만들고 실행 줄은 확인만(안 되면 mkdir 로 내려감 · 실기 미검증) · 설정 조회 `limits` · 서비스가 답한 오류(`answered`)는 500 `ossec-request-error`(응답 없음 아님).
- 작업 방식 교훈:
  - ‘경쟁 창이 좁다’ 를 근거로 심각도를 낮추지 말 것 — 메인이 두 번 낮게 분류했고(설치의 재확인 · 출력 파일 FIFO) 둘 다 반증이 능동 공격(inotify · /proc cmdline)으로 사실상 매번 성공시켰다(18~20/20 · 17/20).
  - 확인을 더하는 수정은 확인과 동작 사이가 남는다 → 경로가 지나는 자리를 없애는 구조로(작업 폴더 · cwd · rename · mkdir 0700).
  - 화면 파일의 수정은 순수 함수 + 소스 스윕 시험이 없으면 변이가 전부 살아남는다(화면 파일 변이 13/13 생존 — 웹 시험 환경이 node 라 컴포넌트 시험이 없다).
  - 수정 에이전트의 ‘변이 n/n 잡힘’ 은 자기가 만든 변이 기준이다 — 반증이 만든 변이는 S 125 중 25(동치 아님) · I 27 중 17 · W 41 중 32 가 살아남았다. 반증이 변이를 따로 만든다.
  - 서비스 워커가 정적 파일을 잡아 ‘수정 전 판’ 화면 검증이 실제로는 수정 후 코드였다(fix-W2 정정) — A/B 화면 검증은 서비스 워커를 막고(`serviceWorkers: 'block'`) 한다.
- 모델 비교(1회차 점검 — 같은 범위를 Opus 4 · Fable 4 가 따로 봄 · 메인의 1회차 판정 기록을 점검 보고 8개와 대조해 고친 것):
  - Fable 만: PowerShell `RV` 별칭(높음 · 문서 근거 추정 — 실행 못 함) · L-AC-03 거짓 통과 · /etc/shadow 빈 줄 · faillock 꼬리 주석 · vCLS 로 차단기 끊김(추정) · chown -R 경합 · 끈 vCenter 의 집계 잔존 · ‘[object Object]’ 오류 글 ·
    요청 검사 오류가 503 으로 보임 · 판정 0건이 어느 칸에도 없음 · 머리 줄 없는 출력 · 끝 기록 빠짐(길 바뀜 직후).
  - Opus 만: 설치 폴더 링크에서 서비스가 조용히 끝남 · 미리 심은 출력 파일 · 회차 도중 등록부 변경 · root 의 링크 추종 2건(runtime · 백업 이름) · 캐시 키 겹침 · 소켓을 경로만 보고 지움 · 게스트 설정 읽기 오류를 ‘계정 없음’ 으로 · 식힘이 메모리에만.
  - 둘 다: 예외가 점수를 없앰 · 지난 점수 다시 셈 · 라우트 id 자름 · 크기 문지기 · 계정 숫자 겹침 · 폼이 다른 대상으로 넘어감 · ‘점검 중’ 고착 · 폴링 멈춤 · 503 때 탭 사라짐 · 이력 정리 스로틀 · 실패 500개 ‘잘림’ · 짝 없는 대리 문자 · `__proto__` vCenter id · `--user vmportal-sec` 안내.
  - 탭 새로 읽기는 반반: Fable 은 일반 경우(다시 읽기 · 회차 끝 · 다른 탭 저장 — Fable D-web 4), Opus 는 ‘이 대상만 다시 점검’ 뒤 상세 · 목록만(Opus D-web 10) — 메인 기록의 ‘Fable 만’ 을 고쳤다.
- 회귀: `server/test/ossecDbg{1S,1I,1R,2S,2I,2R}.test.js` · 웹 `web/src/views/tools/osSecurity{State,ToolSweep}.test.js` · `osSecurityText.test.js`.


### v3.87.1 OS 보안 점검 디버깅 3 ~ 8회차(2026-12-07~08 — 반증 Fable 4 묶음 · 수정 Opus · 메인 Fable → 12-08 10시부터 Opus · 멈출 조건 ‘한 회차 높음 · 중간 0’)

방식: 1 · 2회차와 같다(묶음 S · I · R · W · 같은 반증 에이전트에 이어 보내기 · 같은 수정 에이전트에 이어 보내기). 멈출 조건은 사용자 선택 ‘한 회차가 높음 · 중간 0건’ — 묶음마다 따로 셌다.
중간에 main 이 v3.79.0 → v3.86.0 → v3.86.2 → v3.87.0 으로 앞서 세 번 병합했다(그래서 실제 릴리스 번호는 v3.87.1). 컨테이너가 12-08 에 두 번 재시작돼(플랫폼 재배포로 추정) 반증 · 수정 · 변이 실행이 끊겼고 같은 에이전트로 이어 붙였다.

- 회차별 반증(높음/중간/낮음):
  | 묶음 | 3회차 | 4회차 | 5회차 | 6회차 | 7회차 | 통과 |
  |---|---|---|---|---|---|---|
  | S 서비스 · 판정 · 설정 | 0/0/7 | — | — | — | — | 3회차(낮음 V1 · V5 · V6 반영) |
  | I 설치 스크립트 | 0/1/5 | 0/2/4 | 0/1/5 | 0/0/0 | — | 6회차(구조 재설계) |
  | R 실행기 · 게스트 작업 · 스크립트 | 0/2/5 | 0/1/10 | 0/2/5 | 0/0/3 | 0/0/3(시험 쪽) · 8회차 0/0/1(시험 쪽) | 6회차(낮음 · CI 시험은 7 ~ 10회차 수정) |
  | W 화면 | 0/0/12 | 0/0/7 | 0/0/4 | 0/0/4 | — | 3 ~ 6회차(낮음은 4 ~ 6회차 수정 · 6회차 낮음 4건은 다음 판 재설계 — 사용자 결정 12-08 → v3.87.3 에서 순수 상태 기계로 다시 짜 고침 · 7 ~ 9회차는 아래 절) |
- 확정 결함(중간 이상) — 무엇이 · 어느 회차 수정이 만들었나:
  - R3-A(3회차 수정의 회귀): 게스트 정리(지우기)를 차례로 보내게 바꾼 뒤 아무도 기다리지 않아 로그아웃 뒤에 도착 — Linux 63대 중 22대 · Windows 80개 · GPU `.err` 30개가
    게스트에 남았다 → 세션이 맡은 뒷일을 로그아웃 전에 끝낸다(`VimSoapClient.holdLogout` · 상한 15초 · 호출처 8곳은 그대로). 4회차 반증이 진짜 클라이언트 + 흉내 SOAP 로 다른 호출처 다섯 곳까지 실행 확인.
  - R3-B: 일부 VM 만 계정을 거부하는 환경에서 연속 거부 3번이 그 vCenter 를 시한 없이 정지 → 정상 473대 중 123대만 점검 → 계정 거부 처리를 상태 기계 하나로(`ossec/acctGate.js`):
    통했던 VM 에 `ValidateCredentialsInGuest` 로 확인한 뒤 끊는다 · vCenter 단위 '근거 없음' 정지 · 결정은 안에 든 대상이 없을 때만(미루기 — 메인 판독 F1: 문이 열린 계정으로 새 vCenter 의
    첫 4대 중 3대가 거부면 넷째의 성공 전에 정지 · 재현 9대 중 1대).
  - R4-A → R5-A · R5-B(메인 설계의 회귀 — 정정): '첫 세 시도 모두 거부' 로 vCenter 가 멈추는 것(거부 20% 에서 0.83%)을 줄이려고 넣은 문턱 5 · 의심 vCenter 문 1 · 수동 식힘 면제가
    ① 거부 VM 3~4대뿐인 작은 vCenter 에서 계정 문을 회차 끝까지 1로 굳혀 28곳 환산 5,400대 중 2,264대(6시간 상한) ② 다른 도메인의 같은 이름 계정이면 거부가 회차마다 3 → 5 · 수동마다 0 → 5
    → 6회차에 4회차 동작으로 되돌림(남는 0.83% 는 반증이 낮음(수용 가능)으로 판정 — 타협).
  - I 3회차 M-1: 설치 폴더는 서비스 계정 소유라 위 폴더가 sticky 여도 이름을 바깥 링크로 바꿀 수 있어 root 가 바깥을 지우고 덮었다(3/3) — 2회차 '전제 밖의 창은 좁다' 는 틀렸다(cp -a 두 번).
    → 4회차: 설치 폴더를 작업 폴더에서 본 '..' 로만 부름. → 4회차 M-1(최상위 경로 `//이름` 회귀) · M-2(setgid → 2700) → 5회차 고침 → 5회차 M-1(기본 ACL 이면 늘 멈춤) · L-3(`/lnk → /` 회귀)
    → 6회차 구조 재설계: 경로 글자 대조를 장치:inode + lstat + `..` 판정 하나로(`vp_enter_child`) · 작업 폴더 권한은 만든 뒤 소유 · 자리를 확인하고 직접 닫은 다음 비었는지 확인.
  - W 2회차 N1: 늦게 닿은 옛 전체 현황이 '점검 중' 을 지웠다 → 받은 시각이 아니라 보낸 시각(4회차에 요청 번호로)으로 견줌.
  - 낮음이지만 제품을 바꾼 것: R 7회차 관찰 → 회차 노트가 300자에서 잘림(실제 회차 418자 · 서비스 slice 와 값 정제 상한 둘) → 상한 1000 · 최악 길이(869자)를 시험이 잼 ·
    W 5회차 W5-1 → 서버가 회차를 세우는 중이면 409 busy 의 runId 가 null 이라 화면이 첫 '안 돎' 에 지켜보기를 끝냄 → `runnerStatus().starting`(불리언 · 범위 판본에도) — 목 서버에서 실제로 재현(59/60).
- 작업 방식 교훈:
  - **회차마다 수정이 같은 계열의 새 결함을 만들면 땜질을 멈추고 가정을 없앤다** — 설치 3 → 6회차(`//` → `/lnk` · setgid → 기본 ACL)는 '경로 글자 대조' · '만들면 그 권한' 두 가정을 없애고서야
    0/0/0. 실행 4 → 6회차는 보완(문턱 5 · 의심 상태)을 쌓을수록 잠금 상한과 처리량을 깨 되돌렸다.
  - 반증 에이전트의 논거도 반증 대상이다 — 4회차 반증의 '같은 회차 안에서 더 보는 것은 자동 재시도가 아니다' 를 메인이 받아들여 넣은 조정이 5회차에 잠금 상한을 늘렸다(다른 도메인 동명 계정).
  - push 뒤 CI 기록이 없으면 PR `mergeable_state` 부터 — main 이 앞서 충돌이면 pull_request CI 가 아예 돌지 않는다(push 4번 · 약 1시간). `.claude/skills/release/SKILL.md` 에 적음.
  - 재현 틀은 진짜 클라이언트를 쓴다 — 반증 재현의 가짜 클라이언트가 `holdLogout` 을 몰라 고친 판에서도 R3-A 가 남는 것처럼 보였다(가짜 ≠ 운영 길).
  - 간헐 실패 시험은 변이 검증을 속인다 — 7회차 반증: 계정 문 순서에 따라 드물게 실패하는 시험(`ossecDbg5R` 'R4-B 같은 계정')이 변이 P7 을 '잡힘' 으로 찍었다(같은 변이 7번 중 6번 통과). 변이 결과는 그 시험이 원본에서 반복 0 실패인지 함께 본다.
  - 재시작에 끊긴 변이 실행이 작업 사본의 install.sh 를 변이된 채 남겼다 — 변이 전 원본 사본 · 묶음마다 sha256 · 시작 때 먼저 원복.
  - **push 뒤 그 커밋의 CI 결과를 보기 전에 ‘끝’ 이라 보고하지 않는다** — 메인이 R 영역 ‘끝’ 을 보고한 두 커밋(a87deca0 · 9833db72)의 CI 가 Q12 하나로 빨갰다(약 45분 뒤 발견 · 정정).
    원인은 시험 전제 — ‘SIGCHLD 를 무시하면 awk system() 이 −1’ 은 mawk 에서만이고 러너는 gawk 5.3.2(SIG_IGN 에도 0 — CI 출력으로 확인). 시험이 awk 감싸개로 system() 값을 정하게 고침.
  - 메인이 진행 메모에 시각을 미리 적거나 뽑은 값과 다르게 적는 실수 6회(뽑은 뒤 고침) · 지시문 실수 3회(R4 3항 '2번' 모호 · R4-A 3항 '수동 아예 안 식힘' 이 R14 를 깸 — 수정자가 시험으로 찾음 ·
    W5 지시에 없는 커밋 해시 — 곧바로 정정).
- 그 밖에 고친 것: CI 를 막던 main 의 시각 의존 시험 `invArchive ⑨`(경합 — main v3.86.1 이 같은 결함을 따로 고쳐 병합 때 main 판을 받음) · CI 서버 작업 시한 30 → 45분(main 자체가 28분대).
- 남긴 것 · 사용자 결정(근거는 §5-14):
  - 설치: 자리를 고정하기 전(서명 확인 · 계정 단계 동안 포함)의 맞바꿈은 바깥 작용 — 알림 · 문서만(거부로 바꿀지 결정) · restorecon/systemd 는 경로를 따름 · `uninstall.sh` 의 경로 삭제 · keys 링크 미삭제(범위 밖).
  - 실행: '첫 셋 모두 거부' 정지 0.83%(회복 30분 뒤 수동) · 확인이 통하면 한 회차 거부 수 = 거부 VM 수(로컬/AD 동명 계정 혼재 — 추정) · 판정 못 함은 계정 단위 식힘(일시 오류여도 30분) ·
    SIGCHLD 를 무시한 채 띄워지면 mawk 에서 faillock 사슬이 ‘못 읽음’(안전한 쪽 · gawk 는 영향 없음 — VMware Tools 가 그렇게 띄우는지 미확인).
  - 화면(W 6회차 낮음 4 — 사용자 결정 ‘지금 릴리스 + 지켜보기 로직 재설계는 다음 판’): W6-1 ‘세우는 중’ 을 한 번 본 뒤 /service 를 못 읽으면 더 새 전체 현황(도는 중)이 와도 띠가 ‘세우는 중’(드묾 · 회차가 끝나면 풀림) ·
    W6-2 들어올 때 /service 403 이 전체 현황보다 먼저면 요청이 1건씩 더 · 3초 권한 안내 빠짐 · W6-3 세우는 중일 때 띠 · 머리 글 · 버튼 설명이 다르게 말함 · W6-4 변이 생존(N8 · N9 · 서버 SV6 · SV7 — 409 busy runId 계약을 서버 시험이 고정하지 않음).
    회차마다 고친 줄이 새 낮음을 만들었다(W4-1 · W5-2/3 · W6-1/2) — 루트 규칙대로 부분 수정을 멈추고 지켜보기를 순수 상태 기계 하나로 다시 짠다.
    → **v3.87.3 에서 고침**(W6-1 ~ W6-4 · 아래 ‘v3.87.3 … 재설계’ 절).
  - 실기 미검증: ValidateCredentialsInGuest · MakeDirectoryInGuest · 로그아웃 뒤 응답 · 호출 한 번 = 로그온 한 번 · Windows 실행 줄 · libpam include/`\` 해석 · GitHub 러너의 unshare/chroot · setfacl 실물 ·
    coreutils 8.32 · bash 5.1 · SELinux · systemd.
- 회귀: `server/test/ossecDbg{3I,3R,4S,4I,4R,5I,5R,6I}.test.js` · `ossecStartingW6.test.js` · `ossecMerge379.test.js` · `_pamTmp.js`(시험 임시 폴더) · 화면 동작 시험 `scripts/ui-fit/osSecurityBehavior.cjs`(CI ui-fit 작업 · 40개 — v3.87.3 에서 54개) · CI root 단계(설치 시험 6파일 · 건너뜀 0 요구).

### v3.87.3 OS 보안 화면 회차 지켜보기 재설계(2026-12-08~09 — W 7 ~ 9회차 · 구현 Opus · 반증 Fable · 메인 Opus · 사용자 결정 12-08 ‘지금 릴리스 + 재설계는 다음 판’)

왜: 3 ~ 6회차에 고친 줄이 새 낮음을 만들었다(W4-1 · W5-2/3 · W6-1/2). 규칙이 화면의 ref 12개 · effect 셋 · 판정 함수 15개에 나뉘어, 한 곳을 고치면 다른 곳의 전제가 깨졌다.
루트 규칙(‘부분 수정을 멈추고 구조를 다시 설계’)대로 지켜보기를 다시 짰다.

- 설계: `web/src/views/tools/osSecurityWatch.js` — 상태는 한 객체, 바꾸는 것은 `reduce(state, event)` 하나(사건: open · reload · reloadBase · post · run · reply · tick).
  보낼 요청 · 끝 처리 · 시계(`timerPlan`) · 띠(`runView`) · 지금 점검 알림(`notice`)은 상태에서 파생한다. 화면 `useWatch` 는 사건을 보내고 결과를 실행만 한다(대체된 요청은 abort).
  띠 · 머리 · 지금 점검 설명은 `osSecurityText.runStateText` 하나가 만든다. 불변식 I1 ~ I12 · N1 ~ N4 는 모듈 머리말 표.
- 회차별 반증(높음/중간/낮음): 7회차 0/0/6(모두 고침) · 8회차 0/0/4(모두 고침 — 알림 수명을 상태 기계로) · 9회차 0/0/4(W9-1 은 문구로 해를 없앰 · 나머지 남김 — 아래).
- 고친 것(낮음):
  - W6-1 · W6-2 · W6-3(6회차 남김) · W6-4(409 busy runId 계약 — 서버 시험 `ossecBusyRunIdW7`).
  - W7-1(I3 반례): 늦게 닿은 지금 점검 응답(202 · 409)이 이미 끝 처리한 회차를 다시 지켜봐 끝 처리가 두 번. 속성 시험의 가짜 세상이 /run 응답을 누른 순간 닿게 만들어
    못 잡았다(반증이 지연을 더하자 3,000열 중 72열 위반) → 끝낸 회차를 `{ id, fence }` 로 기억(서버 id 는 `runner.js` 시각 36진 + 난수 — 다시 쓰지 않음) + `post` 사건이 POST 차례를 적음.
  - W7-2 · W7-3(알림이 끝난 회차 뒤에 남음) → 7회차 판은 화면이 알림을 지켜보기에 묶었다 → 그 묶음이 W8-1 · W8-2(드문 경합에서 내가 시작한 회차의 알림이 사라짐)를 만들어
    8회차에 알림 수명을 `reduce` 안의 `notice` 로 옮겼다(속성 시험이 N1 ~ N4 를 매 단계 검사).
  - W7-4(id 없는 회차의 peak) · W7-5 · W8-3(끝낸 회차 되살림 — 끝 뒤에 보낸 응답이 돈다고 하면) · W7-6 · W8-4(시험 빈틈 — 실행기 alive 변이 M15 · V14 · G5 · G7 · G8 · J2).
  - W9-1(낮음): 기다리던 ‘세우는 중’ 409 알림이 이미 도는 회차의 지켜보기에 묶여 띠(도는 중)와 모순되게 남음 → 묶음 규칙은 건드리지 않고, 알림을 ‘누른 때’ 의 일로 쓴다
    (‘지금 점검을 보내지 않았습니다 — 누른 때 서버가 회차를 세우는 중이었습니다’ · 이미 끝남은 ‘그 회차는 그 사이 끝났습니다’) — 남아도 띠와 어긋난 말이 아니다.
- 바뀐 동작(반증이 일곱 모두 의도로 판정): 대체된 요청을 끊음 · 전체 현황이 먼저 심은 지켜보기는 그 전에 보낸 /service 가 끝내지 못함(띠가 폴링 한 번 더) ·
  401/403 동안 전체 현황 36초마다(전에는 끝나도 띠가 남을 수 있었다) · 오류 상자 동안 지켜보기 · 폴링 멈춤 · 503 본문의 실행 상태 사용 · 진행 수가 뒤로 가지 않음 ·
  ‘보내는 중…’ 이 /run 응답에서 끝남.
- 작업 방식 교훈:
  - **속성 시험의 가짜 세상은 실제 실행기의 비동기 순서를 모두 넣는다** — /run 응답 지연 하나를 빠뜨려 불변식이 ‘통과’ 해도 화면에서 끝 처리가 두 번 났다(W7-1).
  - **알림 · 표시의 수명도 상태 기계 안에** — 화면이 따로 묶은 규칙(7회차)은 속성 시험이 볼 수 없어 다음 회차에 새 낮음을 만들었다(W8-1 · W8-2).
  - 같은 규칙에서 낮음이 회차마다 새로 나면(W7 → W8-1/2 → W9-1) 규칙을 더 쌓기 전에 **보이는 해를 없애는 더 단순한 길**(문구를 ‘누른 때’ 의 일로)을 먼저 본다.
  - 반증이 ‘도달 불가’ 판정을 뒤집었다(V14 — 같은 다시 읽기의 전체 현황도 /service 403 이 먼저 닿으면 fence 전 값). 변이 생존의 ‘동등 · 도달 불가’ 판정에는 차분 퍼즈 근거를 붙인다.
  - 메인 실수: 동작 시험 스크립트가 `cd … && node … &` 꼴이라 kill 이 하위 셸만 끊어 목 서버(4861)가 남았다 — `(cd … && exec node …) &` 로 띄우고 종료 뒤 ECONNREFUSED 를 본다.
    구현 에이전트도 같은 실수 1회(4851) · 진행 메시지 시각을 뽑지 않고 적은 것 2회(02:31 · 02:58 — 자진 정정).
- 남긴 것(타협 — 9회차 낮음):
  - W9-1 의 묶음 자체(알림이 다음 지금 점검 · 그 지켜보기 끝까지 남음 — 문구로 해는 없앰).
  - W9-2: 지켜보기 없이 기다리는 알림에는 시계가 없어, 그 뒤 새로 읽기가 실패하면 사람의 동작까지 남는다(그동안 서버가 돌아도 띠 · 폴링 없음 — 8회차 판도 띠는 같음).
  - W9-3: 오류 상자 동안 반영한 /service 가 회복한 전체 현황을 가려 띠 · 시계가 없는 채 멈출 수 있다(401/403 이 풀리는 사이 POST 가 가는 중이어야 함 — 이번 판에서 생긴 것 아님).
  - W9-4: 변이 L16(`since > after` → 참)이 시험을 통과 · 지켜보는 동안의 `isEnded` 두 곳은 죽은 줄(차분 퍼즈 140만 사건 갈림 0).
  - 확인 못 함: React StrictMode 이중 effect(코드 읽기만) · 실제 계정의 권한 축(AUTH 꺼짐 — 403 주입으로만) · 대체된 요청도 서버는 끝까지 계산.
- 릴리스 실행 실패(PR #1238 머지 225c89c6 · release 48173545659 — PR CI · 로컬 verify 는 통과): `stall2675` ⑦ `database is locked`(0.6ms — 기다리지 않음).
  지표 · iDRAC DB 는 v3.80 부터 WAL 체크포인트 워커 스레드가 WAL 을 다시 시작하는 동안 쓰기 잠금을 쥐는데(`util/walCheckpointer.js`), 시험이 따로 연 연결이
  busy_timeout 0 · 늦춘 BEGIN 이라 그 순간과 겹치면 곧바로 던졌다(다른 스레드가 쓰기 잠금 200ms — 고치기 전 0ms 실패 · 고친 뒤 232ms 기다려 성공 재현).
  → 그 파일의 따로 여는 연결 7곳을 `openRaw`(busy_timeout 5초) · 쓰기 트랜잭션 5곳을 `BEGIN IMMEDIATE` 로. 이번 판 변경(웹 · ossec 시험)과는 무관.
  - ~~남긴 것: 같은 꼴(따로 연 연결 + 늦춘 BEGIN · 대기 없음)이 시험 11파일에 더 있다(…) — 모듈이 그 파일을 워커와 함께 연 뒤에 쓰는 곳인지 가리고 스윕으로 고정하는 것은 별건.~~
    → **정정 · 처리(2026-12-11 후속)**: 11파일 중 모듈이 같은 파일을 WAL 워커와 함께 **연 뒤에** 대기 없이 쓰던 곳은 `audit2602c`(bm-usage) · `audit2680b`(지표 · iDRAC) ·
    `capForecast2672`(지표) 셋이었다. `sweep2932BmPerf` 는 원시 연결 쓰기가 없고 모듈 연결(busy_timeout 3초 · 첫 문장이 쓰기)의 늦춘 BEGIN 이라 실패 위험은 낮았다(IMMEDIATE 로 맞춤).
    `bmPerf2921Migrate` · `bmusageAudit81` 은 모듈이 열기 전의 시드(초기화가 워커 해제를 동기로 기다린 뒤 파일을 지운 다음), `capacitySummary2689` · `rackGapsDb1126` ·
    `rackR15fix1202` · `rackR16fix1202` 는 워커 대상이 아닌 파일(capacity · rack)이라 경합이 없었고, `rackR9fix1201` 은 원시 연결이 `:memory:` 뿐이라 바꾸지 않았다.
    grep(늦춘 BEGIN 만 봄)이 놓친 같은 꼴 — 자동 커밋 쓰기 · 자식 프로세스 글 안의 연결 — 에서 경합이 있던 곳이 9파일 더 있었다: `audit2612e`(ping · 자식) · `audit2680e` · `audit2681e` ·
    `cvpBugRound342` · `cvpBugRound5347` · `cvpDecisions347`(CVP) · `audit2769c`(PDU — `_resetForTest` 가 옛 연결을 닫지 않아 워커가 그 파일을 쥔 채) · `bmPerf2919Review`(bm-usage) ·
    `linkCheckSliceRebut3800`(링크 점검). `audit2606f` · `audit2743l`(storage)은 busy_timeout 은 있었고 늦춘 BEGIN 만이었다(IMMEDIATE 로 맞춤).
    나머지는 시드 · 워커 대상이 아닌 파일 · 시험 전용 파일이라 경합이 없었지만 같은 헬퍼로 통일했다(시험 의미는 그대로 — 대기 설정만 더함).
    → 공용 헬퍼 `server/test/_rawDb.js`(`openRawDb` — busy_timeout 5초를 먼저 · `withWriteTxn` — BEGIN IMMEDIATE · node:sqlite 는 부를 때 가져온다) · 바꾼 시험 62파일
    (`stall2675` 의 로컬 `openRaw` 도 헬퍼로) · 재발 방지 `server/test/rawDbBusySweep.test.js`(① 실제 스레드 재현 · ② 헬퍼 단위 · ③ 판정기 자체 시험 · ④ 시험 소스 스윕 ·
    ⑤ 허용 목록 20항목 — 잠금 자체를 시험하는 연결만 · 더는 걸리지 않는 항목은 실패). 규약은 `common.md` '시험이 따로 여는 SQLite 연결'.
    변이: 헬퍼 busy_timeout 줄 제거 → ① 이 `database is locked` 로 실패(PRAGMA 값 단언을 빼도) · `audit2680b` 를 고치기 전으로 → ④ 실패 · withWriteTxn 을 늦춘 BEGIN 으로 → ① c·d 실패 ·
    고친 파일의 IMMEDIATE 하나를 늦춘 BEGIN 으로 → ④ 실패 · 판정기의 늦춘 BEGIN 규칙 제거 → ③ 실패 · 죽은 허용 항목 → ⑤ 실패.
    - 남긴 것: 판정기는 이름으로 연결을 따라가는 정적 분석이라 연결을 모듈 함수에 넘겨 그 함수가 쓰는 것(예 `ensureColumns(db)`) · 모듈이 돌려준 연결로 직접 쓰는 것은 보지 못한다.
      ~~포탈 소스 `pdu/db.js` `_resetForTest` 가 옛 연결을 닫지 않는다(시험 전용 함수 — 옛 연결이 워커에 등록된 채 남는다 · 고치지 않음).~~
      → **처리(2026-12-12)**: `_resetForTest` 가 옛 연결을 닫고 `_walReleaseAllSyncForTest()` 로 워커가 놓을 때까지 기다린다(커밋 9f271c7f6 · 시험 `audit2769c` 의
      '옛 연결을 닫고 워커가 놓을 때까지' — 닫는 줄을 빼면 실패하는 것 확인).
- 회귀: `web/src/views/tools/osSecurityWatch.test.js`(상태 × 사건 표 + 시드 고정 속성 시험 3,000열 × 160단계 · /run 지연 포함) · `osSecurityState.test.js` · `osSecurityText.test.js` ·
  `osSecurityToolSweep.test.js`(실행기 꼴 고정) · `web/src/test/_osSecWatchKit.js` · 동작 시험 54개 · `server/test/ossecBusyRunIdW7.test.js`.

### v3.87.4 OS 보안 점검 디버깅 10회차(2026-12-11~12 — 점검 Fable 4(S · R · I · W) → 수정 Opus 4 그룹 → 메인 Opus 합침 · 사용자 '남은 버그 안나올때까지 디버깅' · 멈출 조건 '모든 등급 0건')

왜: v3.87.3 뒤 남은 것(시험 11파일 스윕 · 남긴 것 목록)과 OS 보안 전체를 다시 반증했다. 점검 결과 높음 2 · 중간 4 · 낮음 35(S 중간 2 · 낮음 10 · R 높음 1 · 중간 2 · 낮음 7 · I 낮음 13 · W 낮음 5 ·
W 가 찾은 X-1 높음). 사용자 결정 12건(설치 상위 폴더 거부 + 우회 인자 · vCenter 정지 다음 주기 한 번 다시 · 세 도구 한 판정 코어 · 수동 전체 정지 VM 건너뜀 · purge 만든 계정만 ·
shadow 그룹 root · shadow 만 · 수명 항목 매일 다시 판정 · 지난 예외 저장할 때 정리 · 수명표 내장 표에 추가(권장 아님 — 제조사 문서 대조) · 400일 삭제 그대로 · 높음은 즉시 릴리스).
상세 불변조건은 `docs/rules/ossec.md` '반증 10회차 반영 상세'(이번에 `server/src/ossec/CLAUDE.md` 가 디렉터리 상한에 닿아 새로 만듦).

- 높음:
  - **X-1**(W 가 찾음): `GET /tools/os-security` · `/checks` · `/runs` · `/service` 에 `requirePerm('tools')` 가 없어 도구 권한 없는 viewer 가 200(다른 /tools 372 경로는 403 · 설계 결정 3 '도구 권한 + 법인 범위').
    `ossecRoutes378` 이 viewer 200 을 기대값으로 고정하고 있었다 — 구현 쪽 가정이 설계와 어긋난 것으로 판정해 403 으로 바꿨다. → 등록 경로 10개 모두 첫 게이트 `toolsPerm`(설치 필요 503 보다 먼저).
  - **R-D1**: 출력이 끊기면(대상 시한 · kill) L-AC-03 이 'module 줄은 있고 deny 줄은 없음 = 기본 3회' 로 **거짓 통과** · W-RD-01 도 같은 꼴. 스크립트(항목 줄 한 번에 — Linux `o`/`fl` ·
    Windows `OssecOut`/`OssecFlush` 원시 출력 Write 한 번) + 판정(`NEED_FIELDS` · END 없으면 기본값 추론 항목 판정 안 함 · 잘린 마지막 항목 줄 버림) 두 쪽에서 막았다.
    글자 경계 전수(5,000곳+) 거짓 0 · 반증 재현 `d1_partial` 40/40 → 0/40 · `d1_sweep` 거짓 11 → 0.
- 중간:
  - S10-1: 서비스 연결 상한 32 < 실행기 최대 동시 64(VC_PARALLEL 4 × 동시 16) — 일꾼 64 에서 942건 실패 · 회차가 '응답 없음' 으로 멈춤 → `RUN_VC_PARALLEL` 한 값에서 계산한 96 + 넘으면 기다림(줄 · 시한).
  - S10-2 = R-D3: 포탈 재시작 · 업그레이드가 주기 회차를 끊으면 그 슬롯이 '돈 것' 으로 남아 다음 주까지 점검이 없음 → `runs.cut` · `last-schedule runningId` · `halted` · 같은 슬롯 한 번 더(최대 두 번) · 업그레이드 대기 목록에 OS 보안 회차.
  - R-D2: OS 판별 · 게스트 조사가 확인 없는 '연속 3회' 차단기로 같은 계정 정지 기록을 써 OS 보안 주기 회차까지 무기한 멈춤 → 세 도구 한 판정 코어 `acctGate.createAcctRun`(사용자 결정).
- 낮음(고친 것): S10-3 진단 · S10-4 감독기 묻는 중 · S10-5 멈춤 감시 · S10-6 지난 예외 정리 · S10-7 W-PT-02 빌드 파싱 · S10-8 L-FS-02 그룹 · S10-9 byVcenter busy · S10-10 범위 알림 조각 · S10-11 죽은 코드 ·
  S10-12 살아남은 변이 13 · 남긴 것 4(시작 표지 경합 · awk system() 의 SIGCHLD) · R-D4 세션 끊김 · R-D5 계정 전체 끊김 기록 · R-L1 ~ L5 · W10-1 ~ 3 · W9-2 · W9-3 · I(아래 '설치 그룹').
- 설치 그룹(I — 낮음 13 · 결정 3):
  - D1(사용자 결정 '거부 + 우회 인자'): 위 길 판정 `vp_prefix_parent_ok` 를 `release-verify-lib.sh` 하나로(install · uninstall 공용 — 두 번째 정의 없음 시험) · 아무것도 바꾸기 전에 한 번 ·
    root 말고 바꿀 수 있으면 끝 코드 1 · `--allow-shared-parent` 만 계속 · 없는 위 폴더는 가장 가까운 조상 + ACL. 반증 '남긴 것' 1(자리 고정 전 맞바꿈) · 2(restorecon · systemd 경로) · 5(부모 소유 전제)가 기본 경로에서 닫힘.
  - D2(메인 결정): 통째 실행 시험 `ossecDbg10I`(사설 이름공간 + tmpfs 루트 + chroot · 30회 · 대역 10개 · 매 실행 뒤 호스트 그대로 단언) — CI root 단계.
  - L1 잠금(flock) · 작업 폴더 소유 넘김 · L2 uninstall 자리 고정 삭제 · L3 keys 링크 · 빈 폴더 · L4 맨 앞 설치본 확인 · `--force` · L5 링크 prefix · L6(사용자 결정) purge 는 표지 있는 계정만 ·
    L7 · L8 `vp_unit_render`(임시 파일 + `mv -T` · mask 링크 · 지난 단위는 일반 파일만) · L9 is-active · L10 처음 막힌 마디 · L11 변이 m3 · m4 · m5 · m14 · L12 문서 정정 · L13 교체 중 신호 ·
    실기 3 → 단위가 가리는 `--prefix` 거부(`vp_prefix_unit_visible`) · 실기 6 → 남은 빈 그룹 정리.
  - 변이 48 모두 잡힘(실기6-d 는 첫 돌림 생존 → '그 경우 출력이 비어야 함' 단언으로 잡음) · 반증 원래 변이 23: 18 잡힘 · m11 동치 · 원문이 바뀐 4는 새 원문으로 다시 만들어 잡음.
  - 타협(메인 수용): lib 를 지시보다 넓게 바꿈(판정 하나 · 복제 금지 규칙) → install · uninstall 모두 lib 없으면 멈춤 · flock 없음 · 잠금 자리 확인 못 함은 멈춤 · L13 은 안내만 ·
    보안 단위 렌더 실패면 지난 보안 단위도 끄고 지움 · `uninstall.sh` 뒤 `--purge` 를 따로 돌리려면 `--force`.
  - 사고(I 자진 보고): 변이 사본이 `server/src` 를 심볼릭 링크로 두었는데 `audit2741l` 의 `fs.cpSync` 가 링크를 복사해 작업 사본의 `release-signing-keys.json` 을 시험 키로 덮었다 —
    `git status` 로 발견 · 되돌림 · 그 실행 결과 버림(원 저장소 영향 없음). 교훈: **변이 사본을 링크로 만들면 시험의 cpSync · 쓰기가 원본을 고친다** — 사본은 복사로.
- 메인이 합치며 고친 것: 범위 알림 조각 `part`(S 가 넘김 — 없으면 앞 조각 유실 뒤 남은 대상을 범위 밖으로 잘못 표시) · 멈춘 회차 끝 기록 `halted`(cut — 같은 슬롯 한 번 더) ·
  Ubuntu 26.04 를 이른 쪽(2031-04-30)으로(release-cycle 'May' · 릴리스 노트 'April' — 메인이 처음 5월을 고르고 주석에 '사용자 결정은 5월' 이라 적은 것은 사실과 달라 정정) ·
  노트 예산 ≤ 서비스 상한 시험 · 화면(정지 대상도 다시 시도 · 겹침 열 · 판정 기준 시각 · 지난 예외 정리 · 서비스 진단 · 멈춘 회차 · 공유 위 폴더 안내) · `pdu/db.js _resetForTest`(시험 스윕이 찾은 것) ·
  설치 안내 `mode.js installPrefixUnitVisible`(I 가 넘김 — install.sh 의 새 거부와 같은 규칙 · 셸 함수 대조 · 변이 2 잡힘). 메인 실수: 그 대조 시험의 링크 칸을 처음에 `/var/lib` 아래
  임시 폴더로 만들어 한 번 돌렸다(만들고 지움 · 남은 것 없음 확인 — 지시 '시스템 폴더에 쓰지 않음' 위반) → `/dev/shm` 으로 바꿈.
  `server/src/ossec/CLAUDE.md` 가 디렉터리 상한(15,000B)에 닿아 설치 · 게스트 출력 · 스크립트 절을 원문 그대로 `docs/rules/ossec.md` 로 옮김(새 영역 문서 — 루트 CLAUDE.md 는 상한 29,998B 라 색인 행을 더하지 않음 · rules README 에만).
  변이 2(halted 빼기 · part 빼기) 잡힘.
- 정정(메인 · 이전 보고): 기억 기반 수명표의 Ubuntu 22.04 · 24.04 가 6월 30일이었다 — 제조사 문서는 5월(늦은 쪽이라 6월 한 달 '지원 종료' 가 '통과'). `common.md` 항목 수 14 는 이미 낡은 값이었다(실제 16 → 이번 17).
- 변이: S 136(잡힘 131 · 동치 3 M09 · M44 · G2 · 시험을 고친 뒤 잡힘 6) · R 63(잡힘 62 · 동치 1 R9) · I 48(모두 잡힘) · 메인 4/4 · W(동치 증명 M16 · M18 · M11 · M22 · M33).
- 작업 방식 교훈:
  - **모듈 값으로 짠 시험은 그 값을 바꾼 변이를 못 잡는다** — 칸 명세(NEED)를 시험에 따로 적는다(D1f 생존).
  - **실패한 시험이 연 자원을 닫지 않으면 변이가 시한으로만 드러난다** — finally 로 닫는다(M03b · C1b · L4a).
  - 차례에 기대는 상한은 시험이 그 차례를 강제해야 잡힌다(R8 · R21 첫 돌림 생존 — 넓은 문으로 첫 묶음이 함께 들어가는 차례를 만들어 잡음).
  - 하위 에이전트는 보고 파일 쓰기가 막힐 수 있다(S) — 최종 메시지로 받는다. 그룹 시험이 겹치면 이 기계(4코어)의 load 가 10을 넘어 비율 · 시한 시험이 깜빡인다.
  - 규칙 알림(R 자진 보고): 셸 `rm -rf` 1회(스크래치 안 사본 — 지시 위반) · 권한 검사가 막은 `rm -f /dev/null` 섞인 명령 1회(실행 안 됨).
- 남긴 것(타협 — 11회차 반증이 다시 판정):
  - S: 응답 없음 한 번으로 회차를 멈추는 `STOP_RUN` 그대로(health 재확인 없음 — 멈추면 cut 으로 슬롯 한 번 더) · `CUT_MIN_AGE_MS` 1분은 경험값 · 시작 표지의 '오래된 표지 치우기' 는 잡은 쪽이 죽고 둘이 동시에 뜰 때만 이론상 경합.
  - R: probation 은 거부 아닌 오류에 열리지 않음(그 vCenter 는 끝까지 하나씩) · 수동 회차에는 probation 없음 · L1 감지 지연 ≤ 60초 · faillock 사슬의 목록 밖 경로는 못 읽음 ·
    OS 판별 · 게스트 조사 수동도 30분 식힘 · 다른 도구의 Windows 게스트 작업에는 작업 폴더를 주지 않음.
  - I: `--allow-shared-parent` 를 준 경우의 잔여(자리 고정 전 맞바꿈 · uninstall 의 고정 전 설치본 꼴 폴더 바꿔치기 — 알림만).
- 실기가 있어야 확인되는 것(0건 셈 밖): Windows(절대 경로 실행 · workingDirectory · 원시 출력 Write 한 번 = WriteFile 한 번 · PS 2.0) · 실제 vCenter fault 꼴(NotAuthenticated · NoPermission) ·
  미리 얻은 authManager 의 ValidateCredentialsInGuest · systemd(SIGKILL 뒤 다시 뜸 · 렌더한 단위 수용 · mask · `/home` 등 설치의 203/EXEC) · SELinux Enforcing · 실제 userdel 그룹 처리 ·
  setfacl · coreutils 8.32 · bash 5.1 · 배포판별 /etc/shadow 그룹 이름 · Ubuntu 26.04 종료일.
- **11회차 반증(2026-12-12 — 같은 Fable 4 · 스냅샷 2f6ee59e6)**: 10회차 높음 2(X-1 · D1)는 닫힘 · 중간 3 · 낮음 32. 중간 I-M1(10회차 L1 잠금 파일이 0644 — 권한 없는 계정이 쥐면 설치 · 제거가 멈춤)은
  메인이 게시 전에 고침(d2e76a9ae — root 0600 · 옛 0644 는 지우고 새로 · 변이 2 잡힘) → I 반증 재확인 닫힘 · 새 낮음 N1(옛 0644 파일이 남은 첫 실행의 겹침 — 운영에는 그 파일이 없다). 나머지 중간 2(S11-1 · R11-M1)와
  낮음은 3.87.4 게시(사용자 규칙 '높음은 즉시') 뒤 11회차 수정에서 — 사용자 결정 4건(끊긴 회차는 지난 판정 기준에서 뺌 · 수동에도 probation · 게스트 조사 계정 단위로 셈 · 확인 시계 36초 이어 읽기).
- 회귀: `server/test/ossecDbg10S.test.js`(33 + 메인 1) · `ossecDbg10R.test.js`(25) · `ossecDbg10I.test.js`(19 — 통째 실행 · I-M1 1 더함) · `authStop2591` 2건 · 기대값을 바꾼 기존 시험(ossecRoutes378 viewer 200 → 403 ·
  ossecService378 ③-2 · ossec378 ⑤-4 · ossecDbg4S K24 · secfeedOssec379 ③ · ossecDbg4R · ossecDbg5R · ossecRunner378 · ossecDbg2R · authGuardProbe127 · leftover128 예외 한 줄 — 이유는 각 시험) ·
  웹 `osSecurityText.test.js`(W2 6건) · `osSecurityState.test.js`(runBody).

### OS 보안 점검 반증 11회차 수정(2026-12-12 — 3.87.4 게시 뒤 · 수정 Opus 4 그룹 · 메인 Opus 합침 · 다음 판)

반증 11회차(위 10회차 절 끝)의 중간 2(S11-1 · R11-M1) · 낮음 32 · I-M1 재반증 N1 을 고쳤다. 사용자 결정 4건(끊긴 회차는 지난 판정 기준에서 뺌 · 수동에도 probation · 게스트 조사 계정 단위 장부 · 확인 시계 36초 이어 읽기).
상세 불변조건은 `docs/rules/ossec.md` '반증 11회차 반영 상세'.

- S(서비스 · 판정): S11-1(결정 a — `runs.resume_of` · `prevBasisOf` 하나 · 이력 `cut` · `basis` · `prevAt` · `resumeOf`) · S11-2(다시 판정 기준 = max(차례 · 수집)) · S11-3(시작 표지 `startLock.js` — 쥔 pid · 시한은 끝 코드 1) ·
  S11-4(`isCutRun(runningId)`) · S11-5(아는 값만 · `textOf`) · S11-6(변이 10 잡음) · S11-7 · C6 글. 변이 55(잡힘 52 · 동치 3). 새 시험 `ossecDbg11S` 20(+ 메인 1).
  교훈: 단위가 뜻을 정한 끝 코드(3 = 다시 띄우지 않음)는 확인된 사실에만 쓴다 · 표지 · 잠금은 쥔 쪽을 기록해야 죽은 쪽을 바로 가른다.
- R(실행 · 계정): R11-M1(대상 준비 공용 `isSystemVm` · `guestCredsOf` · `shuffleTargets` · `vmStopOf` — 재현 정상 Linux 건너뜀 20 → 0) · L1(`peek` · 같은 암호만 지움 — 3,3,3… → 3,3,0) · L2(`vcLanes` · 표지는 다시 시도 뒤) ·
  L4(상한 문서 max(3, 동시 + 2)) · L5 · L6 · L7 · L8 · K1(logonAccepted) · K5(두 도구 식힘 글) · K6(.bat 절대 경로) · L-AC-01(읽은 줄 0 → 못 읽음) · 결정 ① ②. 변이 31(살아남음 1 — 시험 쪽 동치에 가까움 M-L4).
  잠금 상한 표는 `docs/rules/ossec.md`. 교훈: 시험 파일 중간의 최상위 await 동안 앞서 선언한 시험이 돈다 — 가짜 서버 · after 는 선언 전에.
- I(설치 · 제거): L1(`ls -ldL`) · L2(`vp_portal_account_ok` · `--user-group`) · L3(uid 0 먼저) · L4(`VP_PKG_FILES`) · L5(생존 변이 10 + m24) · L6(문서 4곳) · L7(`vp_unit_tmp_sweep` · `vp_sel_spec`) ·
  N1(제안 방향 '잡은 뒤 대조' 만으로는 두 갈래가 닫히지 않음을 변이로 확인 → 연 fd 판정 · 옛 파일은 쥔 쪽만 지움 · 남이 쥐면 root 보유자 확인). 변이 생존 0(1차 35 · 2차 13 · 3차 3).
  동작 변화(메인 수용): 계정 없이 같은 이름 그룹만 남은 서버는 설치가 멈춘다.
- W(화면): W11-1(정지 대상 선택은 202 로 시작하면 풂) · W11-2(/run 응답은 지켜보는 회차를 바꾸지 않음 — 그 뒤 /service 가 정함 · 8회차 비교 지움) · W11-3(`limits.lifeRejudgeHours`) · W11-4(쓰기 401 한 판정) ·
  W11-5(속성 시험 시드 1 ~ 13,000 · 세 세상 6만 열 위반 0) · W11-6(배선 변이 21 잡음) · W11-7 · L-1 · L-2(결정 — 36초 이어 읽기 · I13 (다) `rcv`) · L-5(주석 정정) · S11-1 화면 몫.
  수정 중 발견: I7 최고치를 회차마다(10회차 판에도 있던 것) · 진단 '—회' · 쓰기 연결 끊김 영문 글. 변이 새 65 잡힘.
- 메인:
  - **호스트 `/dev/null` 이 보통 파일로 바뀜(05:10 — 생성 시각)**: 설치 통째 실행 하네스(10회차 D2)가 `mount --rbind /dev` 로 호스트 /dev 를 묶어, 변이 실행 중 안쪽 스크립트가 호스트 `/dev/null` 을 바꿨다(어느 변이인지는 미확인 — 추정).
    그 뒤 nobody 로 도는 시험(audit2744vb VERIFY-03 ⑥ · focusMonUninstall3590 uninstall3-5)이 실패했고, 메인 · I · W 가 처음에 '이 작업과 무관한 실패(main 에서도 실패)' 로 보고했다 — **정정**: 판의 결함이 아니라 망가진 환경이었다.
    → 장치를 되살림(mknod 1,3 · 0666 — 두 시험 통과) · 하네스는 장치 다섯만 하나씩 bind(EBUSY) · 매 실행 뒤 호스트 장치 단언. 11회차 I 반증이 '하네스 격리 — 탈출 길 없음' 으로 판정했던 것도 정정(/dev rbind 를 놓침).
    교훈: **격리 하네스는 /dev 를 통째로 묶지 않는다** · '호스트 그대로' 단언에 /dev 장치를 넣는다 · 깨진 시험이 여러 판에서 똑같이 실패하면 '예전부터' 가 아니라 환경부터 본다.
  - `lifeRejudgeHours` 를 `LIFE_REJUDGE_MS` 에서 계산(W 가 넘김) · `server/src/ossec/CLAUDE.md` 가 상한에 닿아 설치 안내 · supervisor · id 등 원문을 `docs/rules/ossec.md` 로 옮김.
  - 메인 진행 메시지의 시각을 `date` 없이 적은 것이 세 번(03:31~04:07 · 03:59~04:16 · 05:43) — 사용자에게 정정.
- 남긴 것(12회차 반증이 다시 판정): 세 도구가 서로 다른 vCenter 에서 함께 시작하고 계정이 어디서도 안 통하면 장부마다 4(최악 12 — 계산값) · 공용 · 작업 계정 장부가 따로 · 작업 계정의 VM 단위 기록이 작업마다 따로 ·
  같은 이름 · 다른 암호가 둘 다 거부되면 기록 자리 하나를 덮어씀 · L7(R) 받기 요청 실패는 error · 장부 수명 30분(R 이 정한 값) · L7(I) 임시 파일은 다음 실행이 치움 · 속성 시험 기본 시드 1 ~ 13,000.

### OS 보안 점검 반증 12회차 · 수정(2026-12-12~13 — 반증 Fable 4 · 수정 Opus 4 그룹 · 메인 Opus 합침 · 세션 작업 프로세스 재시작으로 약 29시간 비었다가 이어감)

- **반증 12회차**(스냅샷 f850a69e3 = 11회차 수정 반영본): 높음 0 · 중간 4 · 낮음 25(S 1/4 · R 3/7 · I 0/8 · W 0/6). 중간 넷 — S12-1(못 읽은 한 번 더가 끊긴 회차의 높음 실패를 '알려진 실패' 에서 지움) ·
  R12-M1(같은 VM 의 거부를 실행마다 다시 셈 — 수동 다시 점검 세 번으로 정상 29대 '판정 못 함') · R12-M2(공유 장부에 확인용 다시 로그인 없음 — 계정 전체 끊김) · R12-M3(같은 계정 작업이 동시 4 를 나눔) — **모두 11회차 수정이 만든 것**.
  계정 판정 · 설치 잠금은 회차마다 고친 줄이 새 결함을 만들어(3회차부터 · 10회차 L1 → I-M1 → N1 → 12회차 L-1 · L-2 · L-3) 루트 규칙('부분 수정을 멈추고 구조를 다시 설계')대로 다시 설계했다.
- **사용자 결정 5건(2026-12-13)**: 포탈 전체 하나의 계정 장부 · 설치 잠금 root 전용 폴더 · 3만 대상 조회 조각 + 양보 · 정지 대상 선택은 서버가 돌려줌(추천 아님 — 추천은 '모르면 풀고 알림') · 거부 상한 4 유지.
- 메인 결정: 정지 대상 선택은 W 가 처음 만든 '보낸 시각 ± 10분' 시계 비교 대신 **표지 대조**(화면이 POST 마다 무작위 `clientRef` · 서버가 회차에 실어 돌려줌 — 남의 회차를 내 것으로 보지 않음) ·
  결과를 모르는 기다림에 시한(W 가 처음엔 시한 없이 기다렸다 — 루트 규칙 '보류에는 시한') · 실행 상태에 표지를 실은 최근 회차 목록 `recentRefs`(상한 8 — running · last 둘만이면 짧은 회차 둘이 끝난 뒤 자기 회차를 못 찾았다 · W 가 넘긴 한계).
- 수정(상세 불변조건은 `docs/rules/ossec.md` '반증 12회차 반영 상세'):
  - R: 포탈 전체 하나의 장부(LEDGER · 실행은 손잡이 · 마당 · 서로 다른 VM 수 · 거부 로그온마다 · 실행별 문 · 세션 공급자) · 상한 무작위 겹침 300회 최악 4(11회차 8 ~ 12) · K1 · K2 · L1 ~ L5 · C7 · C8 · C9.
    변이 66(잡힘 64 · 동치 1 A31 · 죽은 줄 1). 작업 중 만든 결함 셋을 시험이 잡음(디스크 식힘 기억 섞임 · 서로 다른 VM 으로 센 계정 판정이 겹친 수동에서 5 · 같은 VM 세 번 수동이 계정 30분 식힘).
  - I: 잠금 root 0700 폴더 · 잡은 셸이 자식을 다시 실행(자식은 fd 없음) · 걷어 낸 것(옛 0644 처리 · root 보유자 판정 · 재시도) · 하네스 `/dev` 공용 헬퍼 `_nsDev.js`(bind + ro · uid:gid 단언 — 6I 도) · 단위 임시 파일 꼴 ·
    문서 4곳(INSTALL.md semanage · 설계 README 472 ~ 473 정정). 변이 42 + 스캐너 1 생존 0. 이 컨테이너의 셸은 SIGQUIT 를 무시 상태로 물려준다 — 신호 시험은 `env --default-signal`.
  - S: 지난 판정 모델(`prev_base` · `prev_run` · 판정된 결과만 고리 전체 건너뜀 — 반증의 한 줄 제안은 두 장면에서 같은 증상을 남겨 세 판 대조 뒤 모델을 다시 짰다) · 잇는 고리 전체 · 시작 표지 놓기 ·
    큰 조회 생성기 코어 + 양보(스냅샷 · 같은 세대만 합류 · journal_size_limit — 1,890건 대조 같음 · health 시한 초과 49 → 0 · 루프 정지 951ms → 38ms) · C8 허용 목록 · clientRef. 변이 45(잡힘 44 · 동치 1).
  - W: 정지 대상 선택 수명을 상태 기계 `pick` 으로(P1 ~ P4 · 표지 대조 · 시한 · recentRefs · 시한 내림 근거는 시한 뒤 보낸 읽기만 — 속성 시험이 찾은 새 길) · 쓰기 결과 공용 `writeOutcome.js` ·
    S12-1 화면 몫('알려진 지난 판정') · 배선 시험 · I12 예외 길. 넓은 시드 6만 열 위반 0 · '보이지 않음' 오판 2 → 0 · 동작 시험 77.
  - 메인: `recentRefs`(실행기 · 라우트) · 기록 · 생성 문서.
- 교훈:
  - **반증이 낸 '한 줄 수정' 도 같은 입력 대조로 검증한다** — S12-1 의 제안은 고리 안 · 사이 수동의 못 읽음에서 같은 증상을 남겼다(S 가 세 판 대조로 찾음).
  - **칸 하나가 두 뜻을 지면**(알려진 판정 · 견줄 기준) 한 갈래를 고칠 때 다른 갈래가 무너진다 — 뜻마다 칸을 나눈다.
  - **양보하는 집계는 스냅샷 + 세대 규칙을 함께** · **잠금 fd 는 구조로 넘기지 않는다**(호출마다 닫기는 새 호출에서 빠뜨린다).
  - **시계 비교로 '내 것' 을 가리지 않는다** — 서버 · 브라우저 시계가 다르다(표지 대조).
  - 메인 진행 메시지 시각을 `date` 없이 적은 것이 네 번째(14:21) — 같은 차례에서 date 를 먼저 실행하고 그 값만 쓴다.
- 남긴 것(13회차 반증이 다시 판정):
  - R: 재시작 직후 한 번도 통하지 않은 계정의 첫 거부 멈춤 12.9%(사용자 결정 '4 유지') · 같은 이름 VM 별 계정 두 암호가 VM 3대 이상에서 통째로 거부되면 `|vm` 자리 하나를 함께 씀 · 긴 마당의 오래된 확인 후보(6시간 안 먼저) · 재시작이면 장부 기억이 사라짐(디스크 기록이 이어 막음).
  - I: v3.87.4 와 이 판을 같은 순간 함께 돌리면 서로 막지 않음(옛 자리를 쓰지 않은 대가 — 문서) · 부모 SIGKILL 이면 자식은 잠금 없이 끝까지 · 하네스 격리는 사고 방지 장치(경계 아님).
  - S: 조회 고리 8 최악에서 health 중앙 1.25초(실패 0) · 조회 하나가 도는 1 ~ 2초 WAL 다시 쓰기 못 함 · `prev_run` 없는 옛 행은 건너뛰지 않음.
  - W: 표지 목록 상한 8 · 시한 내림은 판단(확인 아님).
  - 범위 밖 관찰: 보안 잔여 시험 `secResidual1127G2Sudo` 가 이름공간 안에서 호스트 `/dev` 를 쓰기 가능하게 묶는다(장치는 하나씩 — 지금 위험은 낮음 · 사용자 판단 대기).

### OS 보안 점검 반증 13회차 · 수정(2026-12-13 — 반증 Fable 4 · 수정 Opus 4 그룹 · 메인 Opus 합침)

- **반증 13회차**(스냅샷 31ffe512a = 12회차 수정 반영본): 높음 0 · 중간 3 · 낮음 25(S 0/2 · R 3/7 · I 0/8 · W 0/8). 중간 셋은 모두 R(장부 가장자리) — R13-M1(확인 후보가 '통한 적 있는 VM' 이라
  거부한 vCenter 의 후보 거부로 계정 전체를 끊음 · 6시간 안 통한 vCenter 를 확인하지 않음) · R13-M2(판정 못 한 확인이 31분마다 한 번씩 끝없이 — 합 15) · R13-M3(굳은 끊김 뒤 마당이 이어지면 수동이 장부 문을 넓힘 — 8).
  범위 밖 관찰: 심층 검색 탐침 · GPU 게스트 수집이 같은 게스트 계정으로 로그온하면서 장부 밖(최대 500 · VM 마다 1).
- **사용자 결정 4건**: 두 도구(심층 검색 · GPU 게스트 수집)도 장부에 · 판정 못 한 확인은 한 번 다시 뒤 수동 회복 · '정지 대상도 시도' 회차 표지를 보임 · secResidual1127G2Sudo `/dev` 는 같은 헬퍼로.
- 메인 결정: 모든 지금 점검 POST 에 표지(선택을 푸는 증거는 그대로 선택 표지 ∧ retryStopped) · 결과를 모르는 선택 POST 가 있는 동안 다시 누른 점검은 선택을 싣지 않음(P5) · 회차 표지를 서비스 회차 기록에도(C11) ·
  secResidual1127G2Sudo 를 CI root 단계에(root 로 38/38 · 건너뜀 0 확인).
- 수정(상세 불변조건은 `docs/rules/ossec.md` '반증 13회차 반영 상세'):
  - R: 확인 후보는 사실 · 계정 확인은 거부 없던 vCenter 후보부터 · 통한 지 6시간 안 vCenter 확인 · M2 굳은 끊김 + 표지 · M3 끊김 동안 장부 문 1 · L1 ~ L7 · C10 · 결정 1 · 작업 계정 VM 기록 무리(11R '결정 ② · L2' 흔들림 —
    제품 결함 · 원본에도) · 수정 중 발견 cap · 닫힌 줄 · 안전망(원본에도). 새 시험 ossecDbg13R 36 · 변이 60(잡힘 58 · 동치 1 · 줄 지움 1).
  - I: 끝내는 신호 표 하나(53신호 · 부모 견딤 · 자식은 돌던 명령 뒤 멈춤 · 부모는 같은 신호로 끝남) · 잠금 자리 가장자리 · CDPATH · `/dev` 통째 묶기 스윕을 뜻으로(저장소 시험 전체) · G4 공용 헬퍼. 13I 21 · 변이 49 생존 0.
  - S: 뺀 대상 목록 조각 · 양보(85 ~ 93ms → 19 ~ 25ms · 예전 판 대조 63건 같음) · 시험 공백 다섯 · 설정 문맥 기억 · C11 `runs.retry_stopped`. 변이 21 + 7 생존 0.
  - W: 표지 기억 `pick.refs`(시한 내림 · 다시 누른 409 뒤의 증거) · 시한 뒤에 보낸 읽기로만 내림 · 모름 알림 상태 기계 · 주기 설정 모름 뒤 견줌 · 결정 ① ② ③. 동작 시험 84 · 변이 결정분 20 잡힘(A6 은 P5 로 동치).
  - 메인: GPU 진단 새 엣지 필드를 중앙 정제 화이트리스트에(`acctSkippedVms` · `acctUnread` · `vcAcctStopped` · `acctCut` · 결과 `acctSkipped` — 빠지면 중앙 화면에서 건너뜀이 사라짐 · 시험 13M 소스 대조 · 변이 8 잡힘) ·
    GPU 진단 화면이 건너뜀을 실패로 셌음 → 따로 셈 · 심층 검색 화면이 오류 앞 3건만 보여 서버가 맨 뒤에 붙인 '그 계정을 멈췄습니다 — VM N대는 탐침하지 않았습니다' 를 가렸음 → 사유 줄 먼저 · CI root · 기록 · 생성 문서.
- 교훈:
  - **'그 순간 안' 상한은 자리를 얻은 대상으로 센다** — setTimeout 하네스가 놓친 차례를 빠른 양보(setImmediate) 하네스가 찾았다(물결을 넘어 붙은 실행이 상한을 +11 넘김 — 원본에도).
  - **흔들리는 시험은 먼저 제품 경합을 의심한다** — 11R '결정 ② · L2' 의 3 대 4 는 부하 탓이 아니라 작업마다 따로인 VM 기록(차례를 고정하면 매번 재현).
  - **새 진단 칸은 화면 · 중앙 정제까지 따라간다** — 서버가 사유를 '목록 맨 뒤' 에 붙이면 '앞 N건' 화면이 그것을 가린다.
  - 메인 진행 메시지 시각을 `date` 없이 적은 것이 다섯 번째(18:16 — 실제 18:14).
- 남긴 것(14회차 반증이 다시 판정):
  - R: 6시간 안 통한 vCenter 에서 확인이 늘 판정 못 함이면 일부 VM 만 다른 vCenter 도 그 vCenter 만 멈춤(보수 · soft) · 계정 후보가 한 vCenter 에만 있으면 그 후보 하나가 바뀐 경우 계정 전체 ·
    확인 호출이 거부한 VM 에는 VM 단위 기록 없음 · 재시작 뒤 첫 거부 12.9%(12회차 그대로).
  - I: 부모 SIGKILL · 예약 실시간 32 · 33 은 못 막음 · 자식에게만 보낸 신호는 돌던 명령 뒤 · 동기 결함 신호도 표에 넣은 대가.
  - S: 뺀 대상 5,000 이면 health 한 번 26 ~ 34ms.
  - W: 기억 24시간은 판단값 · 다시 누른 점검은 사람이 선택을 다시 고르기 전에는 선택을 싣지 않음(계정 잠금 쪽 보수).
  - 기존(이번 범위 밖): GPU 진단 `unread` · `pinRejected` 칸은 중앙 정제에 없다(화면도 쓰지 않음).

### OS 보안 점검 반증 14회차 · 수정(2026-12-13 ~ 15 — 반증 Fable 4 · 수정 Opus 1 그룹 + 메인 · Fable 사용 한도로 반증이 약 18시간 멈췄다가 이어감 · 작업 프로세스 재시작 두 번)

- **반증 14회차**(스냅샷 d3a65b9c4 = 13회차 수정 반영본): 높음 0 · 중간 3 · 낮음 25(S 0/2 · R 3/10 · I 0/6 · W 0/7). 13회차 수정분은 네 영역 모두 회귀 없음.
  중간 셋은 모두 R — 13회차에 처음 장부에 든 GPU 게스트 수집의 SSH 길과 장부 밖 로그온 길: R14-M1(SSH 인증 실패 = 게스트 계정 거부 — 비밀번호 로그인을 받지 않는 sshd 면 맞는 계정이 포탈 전체에서 끊김) ·
  R14-M2(SSH 로그인 한 번에 틀린 비밀번호 2번 — 상한 4 가 8) · R14-M3(게스트 테스트 일괄 · 게스트 계정 추가가 장부 밖 — 끊긴 계정으로 한 번 누름에 실패 로그온 36 + 12).
  I L14-1(G3b 의 러너 의존 — '맞으면 중간')은 CI 에서 실제로 막혀 중간으로 셈 · 메인이 고침.
  W 보고서 파일은 작업 프로세스 재시작으로 남지 않아 에이전트 기록에서 꺼냄(`dbg14/W-handback.md`).
- **사용자 결정(2026-12-15)**: 중간 3건 고친 뒤 3.87.5 게시(낮음 25 는 다음 판) · 두 길도 장부에 · CI 서버 시험을 나눠 병렬.
- 수정(상세 `docs/rules/ossec.md` '반증 14회차 반영 상세'):
  - R: SSH 거부는 비밀번호가 서버에 닿았을 때만(sshExec 한 번만 모드 = none 으로 방식을 묻고 한 번 — 반증 제안 `onPasswordSent` 만으로는 못 가름: 예전 처리기는 publickey 만 받는 서버에도 '보냄') ·
    공용 VM 기록은 어느 방식도 받아들이지 않았을 때만 + SSH 폴백 전용 `ssh|` · GPU SSH · 물리 탐지 한 번만(실패 로그온 8 → 4) · withSsh 호출부 스윕 · 게스트 테스트 · 게스트 계정 추가도 장부(`guest/acctManual.js` — 일곱 도구 · 식힘 안 0 · 그 뒤 1 · 재현 36 + 12 → 0) ·
    auto 테스트의 거부 뒤 SSH 폴백 끊음 · L2 · L7 · L8 글. 새 시험 ossecDbg14R 14 · 변이 45(1차 생존 4 → 시험 4 더해 모두 잡힘). 메인 결정 밖 판단 셋(ssh| · 물리 탐지 한 번만 · sshExec none 먼저 — 다른 6곳에도 · 왕복 +1)은 메인이 검토해 유지.
  - 메인: CI 서버 단위테스트 샤드 셋(`ciShard3875` · 변이 4 잡힘) · root 단계 러너 의존 셋(G3b 복사 — A/B: 못 지나는 경로 사본에서 고치기 전 CI 와 같은 실패 · 고친 판 통과 / G4 대조 관찰 기반 / L13-3 mkdir 글 두 꼴) · F-2 를 샤드 구조로.
    CI 6/6 녹색(샤드 5,094 + 4,824 + 4,860 = 14,778건 · root 185/185 건너뜀 0).
- 교훈:
  - **'보냄' 알림은 서버가 그 방식을 받는다는 것을 안 뒤에** — 그래야 '방식 불허' 와 '틀린 비밀번호' 를 가른다.
  - **CI root 단계에 넣은 새 시험은 러너에서 한 번 돈 것을 확인한 뒤 머지** — 12-13 의 두 실행은 시한으로 취소돼 그 단계를 건너뛰었고, 러너 차이(홈 0750 · sudo 기록 꼴 · mkdir 글)가 다음 실행에서야 드러났다.
  - 반증이 '맞으면 중간' 이라고 적은 추정은 다음 실측의 첫 확인 대상이다(L14-1 이 그대로 맞았다).
  - 메인 진행 메시지 시각을 `date` 없이 적은 것이 여섯 번째(12-15 '10:01' — 실제 09:59).
    일곱 · 여덟 번째(12-15 '[12:22]' · '[12:27]' — 실제 12:21 이전): '조금 뒤 다시 알려 달라' 는 요청에 도구를 부르기 전 글부터 쓰면서 시각을 어림했다.
    그 차례 첫 도구 호출로 `date` 를 먼저 돌리고, 그 출력이 없으면 시각을 붙이지 않는다.
  - **릴리스 워크플로도 CI 와 같은 시한 문제를 갖고 있었다**(12-15 · PR #1243): CI 만 3분할로 나누고 release.yml 의 build-and-publish 는
    여전히 `npm test` 를 통째로 돌려, 3.87.5 게시(run 49444696256)의 시험 단계가 65분을 넘겼다(잡 시한 90분). 러너 속도 문제를 고칠 때는
    **같은 시험을 도는 워크플로 전부**(ci.yml · release.yml)를 함께 본다 — 이제 `ciShard3875` ⑤ 가 릴리스 모양도 대조한다.
- 남긴 것(다음 판 — 15회차 반증이 다시 판정):
  - 14회차 낮음 25 중 고치지 않은 것: S14-1 · S14-2 · I L14-2 ~ L14-6 · R14-L1 · L3(설계 결정 필요 — SSH 먼저 차례의 게스트 작업 거부 기록) · L4 · L5 · L6 · L8 문서 · L9 · L10 · W14-1 ~ W14-7(W14-1 은 P5 '24시간 뒤 다시 실음' 결정 필요).
  - R: `ssh|` 는 장부 밖(게스트 작업은 받고 SSH 만 거부하는 VM N 대면 첫 폴 N) · 테스트 성공은 그 vCenter 의 기록만 풂 · 실기: OpenSSH 가 none 에 내미는 목록 · none 에 엉뚱한 목록을 내미는 장비 sshd.


### v3.131.2 데이터 흐름 지도 점검(코드 · 시험의 표지는 v3.131.1 · 시험 파일 이름 31311 — main 이 v3.131.1 까지 먼저 나가 번호만 올렸다 · 2026-12-23~24 — 독립 검토 3 + 반증 9차(6 ~ 9차는 직전 수정분만 좁게) · 통신 지도 · 3단 지도 포함 · 구현 Fable)

- 왜: 사용자 요청 ‘개선이나 버그 점검’(대상 ‘둘 다’ — 수집 흐름 관제 시안 + 기존 데이터 흐름 지도 운영 코드 · 깊이 ‘전체’). 시안이 읽는 값이 `/api/tools/data-flow` 라 시안 점검이 곧 그 집계의 점검이 됐고,
  같은 계측(중앙 수신 · 거부 · 가져가기 기록)을 읽는 통신 지도 · 3단 지도까지 넓어졌다. 화면 · 규칙의 상세는 `docs/rules/edge.md` ‘데이터 흐름 지도’ 절과 `docs/rules/web.md` ‘지도(그래프)류 화면’ 에 있다 — 여기에는 차수별 경과와 교훈만 적는다.
- 방식: 운영 코드 검토 3인(집계 · 캐시와 가림 · 화면)의 지적 가운데 **내가 다시 재현한 것만** 고치고, 같은 반증 에이전트에 이어 보내(SendMessage) 수정분을 4차까지 다시 뚫게 했다.
  반증은 매번 실제 서버(목 데이터 · 별도 포트 · 별도 CONFIG_DIR)에 요청을 보내 확인했다. 차수마다 앞 차수의 수정에서 결함이 나왔다 — 아래 교훈.
- 확정분(서버 — 계측 기록):
  - **이름 · 경로 칸을 한 곳에서 정한다**(`routes/central.js centralRecordAgent` · `centralRecordPath`): 기록 지점이 여섯(라우터 훅 GET · POST · 본문 파서 거부 · 큰 본문 게이트 거부 · 봉인 모양 거부 · 요청 제한)인데
    지점마다 식이 달라, 인증 실패 요청이 주장한 이름이 실제 엣지의 칸에 섞이고 없는 경로(`central:GET *` · `central:POST /<GET 경로>`)가 지도에 생겼다. 인증 실패는 한 칸 · 경로는 선언 집합에서만.
  - **요청 수 `seen`** — 성공과 실패를 따로 세어 더하면 한 요청이 두 번 세어지는 경로가 있었다 · 거부(POST)의 건수 · 시각은 에이전트별 누적에서 읽는다 · 나가는 요청 통계 키에 메서드.
  - **검증된 증거 먼저**: 개별 토큰으로 확인된 요청이 있는 엣지는 그것만으로 판정한다(공유 토큰이 같은 이름을 주장한 요청은 ‘주장만 한 연결’ — 수와 이유를 화면에 밝힌다). 낡음의 간격도 검증된 요청끼리 잰다.
  - **세 지도의 캐시에 시간 버킷**(`flowShared.js` — 스냅샷 세대가 그대로면 ETag 가 굳어 계측이 바뀌어도 304 였다) · **등록부를 못 읽으면 ‘엣지 0곳’ 으로 그리지 않는다**(`registryUnreadable` + 고정 문구 — 예외 원문은 파일 조각을 싣는다).
  - 리다이렉트 초과 오류 문구에는 host 만 · 인증 실패 요청의 본문 값은 기록에 싣지 않는다.
- 확정분(화면): 데이터 흐름 지도 — 본문 폭에 맞춰 그래프 폭을 잰다(1440 에서 종점 카드가 0px 로 밀렸다) · 선이 카드 속을 지나지 않는다 · 고른 것의 상세를 아래 선택 바로 알린다 · 긴 이름은 가운데를 줄인다 ·
  정렬에서 ‘—’ 는 뒤로. 통신 지도 — 엣지가 많을 때 최소 호 각을 지킨다 · 뺀 기록 문구. 3단 지도 — 폭을 재서 메인 카드가 잘리지 않게(좁으면 안내와 함께 가로 스크롤).
- 반증 1 ~ 8차가 **수정분에서** 찾은 것(전부 재현 뒤 수정 — 7차의 G1 은 수정분이 아니라 같은 문장의 기존 결함 · 8차의 G2 는 4차 수정이 남긴 것):
  - 1차(D): 간격을 합친 값으로 재던 것 · 라우터 밖 기록의 메서드 · `req.route` 가 뒤쪽 앱 라우트를 가리키는 것 · 마운트를 글자로 가르던 것 · 한 요청 두 번 기록.
  - 2차(E): 통신 지도가 별칭 행 가운데 **가장 늦은 행 하나**로 판정(미검증 행이 판정을 가져갔다 → `commmap/pushEvidence.js`) · 토큰 회수 뒤 옛 검증 기록이 판정을 붙잡음(→ `verifiedEvidence.js`) ·
    429 가 어디에도 안 남음 · 공유 토큰이 집계 칸 이름을 주장 · ‘#’ 뒤를 경로로 읽음.
  - 3차(F): 통신 지도의 ‘확인된 엣지’ 범위가 데이터 흐름 지도보다 좁았다(F1 — 확인된 pull 만 있는 엣지) · 표지 내리기를 **라우트에** 달아 자동 적용 작업의 회수가 빠졌다(F2) ·
    회수 순간 처리 중이던 요청이 표지를 되살림 · HEAD 의 Content-Length 가 실제 크기를 덮음(F5) · 요청줄 경로 자르기(F4 — 아래 교훈).
  - 4차(H): F1 의 뒷면(H1 — 개별 토큰 발급 직후 · 미적용 엣지의 공유 토큰 push 가 전부 빠져 ‘기록 없음’ 으로 보이고 문구가 틀렸다 → 사유 `push-claimed-only(-expected)` · 글자 ‘확인된 수신 없음’ · 문구 정정.
    상태는 바꾸지 않는다) · 이름으로 묻던 토큰 생존 판정(H4 회전 경합 · H5 주석과 다른 동작 · H7 64자 넘는 이름 → **토큰 지문**으로) · 회수 중 저장 실패(H3 → 메모리 되돌림) · 긴 authority(H6) ·
    3단 지도 라우트의 입력 배선이 시험에 없었다(변이 M37 생존 → 실제 라우트 시험 A1b).
  - 5차(R — H1 · H3 · H4 · H5 · H7 · H6 · M37 은 버텼다 · 판정 차등 퍼즈 5,500 시나리오 차이 0): 절대형 요청줄의 authority 를 **손으로 훑은** 4차 수정이 express 와 어긋남(R1 — `http://x;y/…` · `x%41` · `x'y` ·
    숫자 아닌 포트: express 는 404 인데 깨진 본문을 선언 경로의 거부로 적었다 → express 가 쓰는 parseurl 로 읽은 경로가 마운트 아래일 때만) · H1 의 화면 수정이 **통신 지도 상세에만** 갔다
    (R2 — 3단 지도 채널 칸 ‘기록 없음 — 이 방향 통신이 없었습니다 … 1개는 뺌’ → ‘확인된 통신 없음’ · R3 — 통신 지도 ‘확인 불가’ 카드의 고정 글자 → 사유를 보고 고름) ·
    손으로 고친 토큰 파일(R4 — 같은 해시 두 이름: 회수된 이름이 계속 확인됨 → 지문 + 이름 · 앞 64자가 같은 두 이름: 회수가 살아 있는 이름의 표지까지 내림 → 같은 칸에 토큰이 남으면 내리지 않음) ·
    살아남은 변이 2(N28 — 지운 코드 · N30 — 재발급이 표지를 내려도 안 잡힘 → 시험 추가) · 문서 2(D1 · D2 — `edge.md` 정정).
  - 5차 수정 중 **내가 재현한 것**(보고에 없던 것): ㉠ 이름의 **대소문자를 달리해 재발급**(`Ev-Edge-1` → `ev-edge-1`)한 뒤 회수하면 옛 글자 칸의 확인 표지가 남는다(F2 와 같은 증상 · 관리자 화면에서 닿는다 —
    R4 시험을 쓰다 단언이 깨져 드러났다 → `forgetVerified*` 세 곳이 대소문자만 다른 칸을 전부 내린다) ㉡ 화면 확인에서: pull 주기가 꺼진(0) 중앙의 안내가 ‘pull 기록은 한 주기(0초) 안에 채워지고’ 라고 적었고,
    사유 목록이 ‘주기가 0(꺼짐)’ 과 ‘방금 재시작했으면 한 주기 안에 채워집니다’ 를 나란히 적었다(→ `commMapText.js unknownFillText` · `displayReasons` — 두 지도 공용) · 카드의 긴 한 줄이 낱말 가운데서 끊김(→ keep-all).
  - 6차(좁게 — 5차 수정분만 · R1 ~ R4 와 대소문자 회수는 고쳐진 것을 확인 · 요청줄 대조 4,864줄에서 5차보다 나빠진 것 0 · 고쳐진 것 436):
    문구 2(F1 — 내가 쓴 카드 글자 ‘판정에서 뺀 요청**만** 있음’ 이 틀렸다: push 가 없는데 확인된 엣지가 되는 길은 확인된 가져가기(GET)뿐이라 그 엣지에는 확인된 요청이 있다 → ‘확인된 수신 없음(판정에서 뺀 요청 있음)’ ·
    F3 — 내가 쓴 ‘pull 기록은 채워지지 않습니다’ 는 수동 수집 · 등록 직후의 한 번(`pullNow`)으로 깨진다 → ‘주기 수집으로는’) · 살아남은 변이 5(둘째 ‘://’ · 위임 자원 사유 `-expected` ·
    기록기의 64자 자르기 둘 · 인증 실패 칸 가드 → 전부 시험을 더해 잡음) · 기존 결함 1(F2 — 아래 남긴 것) · 음수 주기의 꺼짐 판정이 화면 안에서 둘로 갈림(도달 불가 — 서버 경계와 맞춤).
  - 7차(좁게 — 6차 수정분만 · 새 카드 글자 · 꺼짐 문장이 거짓이 되는 상태는 못 만듦 · 살아남았던 변이 5건은 새 시험으로 전부 잡힘 · 이 기록의 문장 4곳 정정):
    **기존 결함 1 — G1(재현)**: 통신 지도 머리말의 ‘엣지 N곳 전부 · 모두’ 가 **비활성 엣지까지** 셌다 — 비활성 1 + 확인 불가 1 이 ‘엣지 2곳 전부 확인 불가’, 비활성 1 + 정상 2 가 ‘엣지 3곳 모두 정상’,
    **전부 비활성** 이 초록 ‘모두 pull·push 가 정상’ 이었다(뒤 둘은 G1 을 고치며 같은 함수의 다른 갈래를 돌려 보고 찾았다). → `commMapText.js headerNote` 가 활성 엣지만 세고 비활성은 ‘제외’ 로 적는다 ·
    전부 비활성이면 정상이라고 말하지 않는다(회색). 1초 미만 주기의 ‘한 주기(0초)’ 방어(도달 불가)도 함께. 변이 10건 전부 잡힘 ·
    목 서버에 비활성 엣지 · 비활성 + 확인 불가를 만들어 Chromium 1440 · 400 에서 머리말을 직접 판독(오류 0 · 가로 넘침 0).
    ⚠ 전량 검증(서버 17,377건 · 웹 vitest 10,347건 · 빌드)은 이 수정과 그 뒤 main 병합(v3.131.1) **앞의** 커밋에서 돌렸다 — 그 뒤 변경분은 관련 시험 + PR 의 CI 에 맡겼다.
  - 8차(좁게 — G1 수정분만 · 새 머리말이 거짓이 되는 `counts`/`byState` 조합은 조립기가 낸 열 상태에서 못 만듦 · 문서 대조 일치):
    **G2(재현 — 4차 수정(H1)이 남긴 것 · 검토자는 ‘기존 문구’ 로 적었으나 main 의 `oneWayNoRecordCount` 에는 이 사유가 없다)**: ‘확인된 GET + 공유 토큰 push’ 인 정상 엣지를 머리말이
    ‘한 방향 기록 없음 · 이상이 아닙니다’ 로 적었다 — 그 방향에 요청은 **왔고** 판정에서 뺐을 뿐이며 상세 · 카드는 같은 상태를 ‘확인된 수신 없음’ 이라 한다(5차 R2 · R3 과 같은 종류 — 그때 머리말 집계 한 곳이 빠졌다).
    이제 `claimedOnlyOkCount` 로 **따로** 세어 ‘확인된 수신 없음 N곳’ 으로 적고 ‘이상이 아닙니다’ 를 붙이지 않는다(‘정상 N곳’ 의 수는 그대로 — 확인되지 않은 요청이 그 수를 바꾸지 못한다는 4차의 불변식 유지).
    살아남은 변이 5건(전부 비활성의 미배정 꼬리 · ‘판정 대상이 아닙니다’ 뒤집기 · 1 미만 주기 경계 · 비활성 + 정상의 색 · 주기 꺼짐의 범위 글자)은 시험으로 고정. 변이 13건 전부 잡힘 ·
    스윕 시험 하나(웹 소스에서 이 사유를 읽는 자리는 `commMapText.js` 의 정해진 곳뿐) · 엣지 목 2 + 중앙 목 1 로 **실제 상태**(pull 정상 + 확인된 GET + 공유 토큰 push · 다른 엣지는 push 기록 없음)를 만들어
    Chromium 1440 · 400 에서 머리말을 직접 판독(오류 0 · 가로 넘침 0 · 잘림 없음).
  - 9차(좁게 — G2 수정분만 · 마지막): **확정 0건.** 조립기가 낸 아홉 상태에서 새 문장이 거짓이 되거나 수가 어긋나는 것을 만들지 못했다 — 한 엣지에 `pull-none` + `push-claimed-only` 가 함께면 조립기는 정상이 아니라
    ‘확인 불가’ 로 내므로 두 집계가 겹치지 않고(정상 + 한 방향 + 확인된 수신 없음 = 정상 엣지 수), 사유가 붙는 상태는 전부 확인된 push 가 없고 뺀 요청이 있었다. 8차의 살아남은 변이 다섯은 전부 잡힘 ·
    새 변이 여섯 중 넷 잡힘, 둘은 조립기가 내지 않는 입력에서만 달라져(정상 수의 0 하한 · 정상 엣지의 `-expected`) 시험 두 줄로 고정했다. 검토자도 8차의 ‘기존 문구’ 를 정정했다(main 의 그 파일에 이 사유는 0건).
- 버틴 것(반증이 못 뚫음): 회수 경합에서 표지 되살아남 없음 · 요청줄 대조(진짜 express 와 약 100개 — 5차 뒤 authority 변형을 더했다) · 세 지도 판정의 차등 퍼즈(5차 — 5,500 시나리오 차이 0) · Node HTTP 파서가 막는 요청줄 · 데모 계정 가림(pulls 포함) · 판정 비용(짧은 요청줄에서 요청당 수십 µs — 반증 1차 측정 · 5차에 parseurl 을 넣은 뒤 15.8KB 절대형 요청줄 한 번이 0.2 ~ 1.2ms, 길이에 비례 — 6차 측정).
- 검증: 서버 `dataFlowRecord31311`(31건) · `commMapEvidence31311`(12건) · `dataFlowSeen31311`(18건) · 웹 vitest(통신 · 데이터 흐름 · 3단 지도 — 118건) · 관련 서버 스위트 346개 파일 4,119건(통과 4,114 · 건너뜀 1 · 실패 4 — 생성 문서 3건은 재생성으로, 소스 스윕 1건은 `secResidual1127Csp` T6 가 새 함수 `resolveAgentToken` 을 몰라서 · 스윕에 더한 뒤 네 건 다시 통과) ·
  변이(사본에서 — 저장소 트리는 건드리지 않았다): 4차 목록 30건 중 잡힘 29 · 동등 1(R04) / 앞 차수 목록 120건을 4차 코드에 다시: 잡힘 115 · 동등 1(T02) · 적용 불가 4(문구 · 함수가 4차에서 바뀐 것 — 4차 목록이 대신한다) ·
  실제 서버(목 데이터)에 H1 · H4 · H6 을 실제 요청으로 다시 · Chromium 1440 · 400 세 지도(통신 지도 상세의 ‘확인된 수신 없음’ 포함 · 직접 판독).
  5 · 6차 수정분: 변이 56건(R1 9 · R4 와 대소문자 15 · 3단 지도 문구 6 · 카드 5 · 안내 6 · 사유 목록 6 · 6차 지적 9) 전부 잡힘 — 처음에는 1건(빈 이름이면 모든 칸을 내림)이 살아남아 시험을 더했다 ·
  반증 쪽 변이 14건 중 살아남은 5건도 시험을 더한 뒤 내 목록(Z01 ~ Z06)으로 다시 넣어 잡았다 · 관련 서버 스위트 372개 파일 4,245건(통과 4,243 · 실패 2 — `docs/API.md` 가 낡아서 · 재생성 뒤 통과) ·
  실제 서버(목 데이터)에 ‘확인된 pull 만 + 공유 토큰 수신’ 엣지를 만들어 Chromium 1440 · 400 에서 3단 지도 채널 표 · 통신 지도 카드 · 안내 · 사유 목록을 직접 판독(오류 0 · 가로 넘침 0).
  ⚠ 그 화면 상태 만들기: 수집 서버를 **등록하면 중앙이 곧바로 한 번 당긴다**(닿지 않는 주소면 pull 실패 → 엣지가 ‘장애’ 가 되어 ‘확인 불가’ 카드에 안 들어간다) — 등록한 뒤 **중앙을 다시 띄워야** ‘확인 불가 + 판정에서 뺀 요청 있음’ 이 된다.
- 남긴 것(타협 — 다음 점검의 첫 후보):
  - **한 번만 관측한 연결이 10분 뒤 ‘낡음’**(B12): **v3.137.0 에 해결** — 사용자 결정 2026-12-25(경로별 선언 주기로 판정 · 주기 없는 경로는 ‘판정 안 함’ · `docs/rules/edge.md` ‘주기 선언’).
  - **회수 → 재발급 뒤 회수 전의 확인된 실패가 ‘주장만 한 기록’ 으로 남는다**(F3) · **개별 토큰 적용 전환 구간의 깜빡임**(H1 — 다음 push 까지): 고치려면 토큰 발급 시각을 기록에 싣고 판정을
    ‘그 토큰이 선 뒤의 기록’ 으로 다시 세워야 한다(검토했고 하지 않았다 — 시각 조건이 판정에 들어가면 시계 · 순서 결함의 면이 넓어진다).
  - 경로를 붙여 건 미들웨어(큰 본문 경로)를 지난 **역슬래시 + ‘#’ 요청줄**은 ‘(없는 경로)’ 칸에 적힌다(F4 잔여 — 정상 클라이언트는 그런 요청줄을 보내지 않는다 · 정확히 맞추려면 앱의 마운트 스택을 읽어야 한다).
  - 등록부에서 한 항목의 이름이 다른 항목의 id 와 같으면 별칭 접기가 가르지 못한다(H2) · 요청 제한 기록은 본문의 이름을 못 읽는다 · GET · POST · HEAD 밖 메서드의 거부는 적지 않는다 ·
    공유 토큰 보유자는 등록부에 없는 이름의 엣지 칸을 만들 수 있다(상한 안에서) · 통신 지도 400px 의 이름표 겹침 · 3단 지도 1128px 아래 가로 스크롤.
  - **원점형 `//u@h/api/central/fleet#`**(6차 F2 — 기존 · 재현): 요청줄에 **‘#’ 이 있을 때만**(그때 parseurl 이 Node 의 옛 `url.parse` 로 넘긴다) `//이름@호스트` 꼴이 host 로 읽혀 express 가 이 요청을 중앙 라우터로 보내는데(원문에서 글자 수만큼 잘라 안쪽 경로는
    `/ntral/fleet` → 404 · 라우터 안 기록은 ‘(없는 경로)’), `centralRelPath` 는 원문의 머리가 마운트가 아니라 null 이다 — 그 요청줄의 **깨진 본문 400 만** 어디에도 안 남는다. 선언 경로에 닿는 입력은 반증도 만들지 못했다.
    고치려면 원점형도 express 의 파서로 마운트를 정하고 express 의 글자 수 자르기를 그대로 옮겨야 한다(경로 자르기를 다시 짜는 일 — 차수마다 이 함수에서 결함이 나와 이번에는 더 얹지 않았다).
  - 통신 지도 머리말은 활성 엣지가 전부 ‘한 방향 기록 없음’ 이나 ‘확인된 수신 없음’ 이어도(‘정상 0곳’) 색이 초록이다(9차 관찰 — 색은 서버 상태를 따르고 그 사유들은 info 다 · 한 방향 쪽은 이 점검 이전부터).
  - ‘같은 이름의 공유 토큰 요청’ 이라는 말은 뺀 요청의 출처를 공유 토큰으로 단정한다(9차 관찰 — 돌려 보지 않은 추정): 재발급 순간 처리 중이던 옛 개별 토큰 요청도 같은 칸에 든다(위 폐기 → 재발급 항목과 같은 틈).
    사유 글자(`REASON_TEXT`) · 머리말 풀이가 같은 말을 쓴다 — 그 틈을 닫을 때 글자도 함께 볼 것.
  - 통신 지도 머리말의 ‘정상 N곳’ 은 **두 방향이 다 확인된** 엣지 수라 카드의 ‘정상’ 수와 다르다(결정 63 ③ 이래 — 8차 화면 확인 때 관찰: 카드 ‘정상 2’ · 머리말 ‘정상 0곳 · 한 방향 기록 없음 1곳 · 확인된 수신 없음 1곳’).
    판정은 카드 쪽이고 머리말은 풀이다 — 글자를 ‘양방향 확인’ 처럼 가를지는 사용자 결정으로 남긴다.
  - **`commmap/build.js` 의 지역 `num`** 은 `Number(null) === 0` 을 그대로 읽는 꼴이다(7차 관찰 — 기존): 주기 · 신선도 기준 · 수신 시각 등에 null · 빈 글자가 오면 0 이 된다(`pullIntervalMs: null` → ‘주기 꺼짐’).
    라우트는 설정의 유한한 수만 넘겨 지금은 닿지 않는다. `numOrNull` 로 바꾸려면 그 값의 **소비처를 전수로** 따라가야 해서(결측을 null 로 바꾸는 일) 이번 판에 얹지 않았다 — 다음 점검의 첫 후보.
  - 머리말의 ‘push 기록은 각 엣지의 다음 push 에 채워집니다’(조건문 · 예전부터 있던 절)는 ‘확인된 가져가기 + 공유 토큰 수신’ 상태에서는 맞지 않는다(공유 토큰 push 는 계속 빠진다) —
    카드가 ‘판정에서 뺀 요청 있음’ 을 말하고 문장 끝이 ‘토큰을 보세요’ 라 조치는 맞아 그대로 두었다(7차 관찰).
  - 통신 지도에서 이웃한 엣지를 고르면 포커스 테두리가 옆 엣지의 이름표 일부를 가린다(1440 에서 관찰 — 엣지가 서너 곳뿐이고 직접 수집 자원이 고리를 거의 채운 데모 배치).
  - 동등 변이(안 잡히는 것이 정상): 경로 자르기 길이 상한의 일부 · `agentTokenLive` 의 형식 검사(해시 없는 항목은 읽을 때 걸러져 이중 방어다).
- 작업 방식 교훈:
  - **규칙을 형제 모듈에 세울 때는 문장이 아니라 범위를 맞춘다**(F1): ‘검증된 증거 먼저’ 를 두 지도에 세웠는데 ‘무엇을 확인됨으로 치는가’ 가 달랐다. 그리고 **규칙에는 뒷면이 있다**(H1) —
    ‘검증 안 된 것은 판정에서 뺀다’ 를 세우면 ‘정상인데 검증 안 된 것’ 이 화면에서 사라진다. 뺀 것은 반드시 화면이 말하게 하고(수 · 이유 · 볼 곳), **말하는 문구가 그 상태에서 참인지** 상태별로 읽는다.
  - **배선은 호출부가 아니라 코어에**(F2): 회수 뒤처리를 라우트에 달았더니 같은 함수를 부르는 둘째 경로가 빠졌다. ‘부르는 곳이 몇이든’ 이 되려면 그 함수 안이다 — 소스 스윕으로 ‘부르는 파일은 하나’ 를 고정.
  - **이름으로 묻지 말고 그것 자체로 묻는다**(H4): ‘그 이름에 토큰이 있는가’ 는 회전 사이에 다른 토큰을 가리킨다. 인증한 토큰의 지문을 인증 결과에 붙여 두고 기록 때 그것을 다시 본다.
  - **주석이 동작을 말하면 시험이 그 문장을 고정해야 한다**(H5): ‘못 읽으면 true’ 라고 적은 갈래가 죽은 코드였다(변이 생존으로 드러남). 방어 갈래를 적었으면 그 갈래를 타는 입력을 만든다.
  - **요청줄 규칙은 추론하지 말고 재서 옮긴다 — 맨 express 와 실제 서버를 둘 다**(F4): 반증의 한 줄 보고를 재지 않고 옮긴 첫 수정, 맨 express 만 재고 ‘보고가 틀렸다’ 고 적은 둘째 수정이 차례로 틀렸다
    (실제 서버는 경로를 붙여 건 미들웨어 때문에 다르게 동작했다). 손으로 적은 기대값 대신 **진짜 express 에 같은 요청줄을 보내 대조**하는 시험으로 바꿨다.
  - **길이 상한은 무엇의 길이인지 정한 뒤에 건다**(H6): ‘요청줄 512자’ 로 잘라 authority 가 경로의 몫을 먹었다.
  - **순수 조립 시험은 라우트 배선을 보지 않는다**(M37): 조립 함수에 입력을 직접 넘기는 시험이 통과해도, 라우트가 그 입력을 싣는지는 따로 실제 라우트로 본다.
  - **같은 파서를 쓴다 — 옮겨 적지 않는다**(R1): ‘재서 옮긴다’ 로도 모자랐다. express 가 요청줄을 읽는 규칙(parseurl → Node 옛 `url.parse` 의 host 끊기)을 손으로 다시 적은 스캔은 차수마다 한 꼴씩 어긋났다.
    판정이 ‘저쪽이 어떻게 읽는가’ 에 달려 있으면 **저쪽이 쓰는 그 함수를 부른다**(의존성의 의존성은 `createRequire` 로 그 자리에서 찾는다 — `util/xlsxChart.js` 의 선례).
  - **한 상태의 문구를 고쳤으면 그 상태가 보이는 자리를 전부 센다**(R2 · R3): H1 을 통신 지도 상세에서만 고쳤고, 같은 상태가 3단 지도 채널 칸 · 통신 지도 카드에 옛 글자로 남았다. 상태 이름으로 화면 소스를 훑어 자리 목록부터 만든다.
  - **같은 것을 두 군데가 다른 규칙으로 접으면 그 틈이 결함이다**(대소문자 회전): 토큰 이름은 대소문자를 가리지 않는데 기록 칸은 글자 그대로였다 — ‘저장된 글자가 칸의 키’ 라는 가정은 재발급이 글자를 바꾸는 순간 깨졌다.
  - **시험을 고치다 깨진 단언은 기대값을 고치기 전에 실제 동작부터 재현한다**: 대소문자 결함은 R4 시험의 기대값이 어긋나면서 보였다 — 기대값을 맞추고 지나갔으면 남았다.
  - **화면 확인은 고친 문구만 보지 않는다**: 카드를 보러 간 스크린샷의 맨 위 안내가 ‘한 주기(0초) 안에’ 였다. 고친 자리 주변을 같은 눈으로 읽는다(그 상태를 만드는 설정 — 주기 꺼짐 — 이 평소 확인과 달랐다).
  - 포트가 비었는지는 TCP 연결로 본다 — 이 컨테이너에는 `ss` 가 없어 그 명령의 빈 출력을 ‘비었다’ 로 읽은 확인이 무효였다(반증 에이전트가 정정).
  - **한 상태의 글자를 바꾸면 그 사유를 읽는 자리를 `grep` 으로 전수로 센다**(8차 G2): 5차에 ‘확인된 수신 없음’ 을 상세 · 카드 · 3단 지도에 맞추면서 머리말 집계(`oneWayNoRecordCount`)를 빠뜨렸다 —
    루트 CLAUDE.md 의 ‘소비처를 전수로’ 가 글자에도 그대로다. 이제 스윕 시험이 자리 수를 고정한다(새로 읽는 자리가 생기면 걸린다).
  - **고친 함수의 다른 갈래도 같은 입력으로 돌려 본다**(7차 G1): 지적은 ‘전부 확인 불가’ 갈래 하나였는데 같은 수를 쓰는 ‘모두 정상’ · ‘한 방향 기록 없음’ 갈래가 같은 결함이었고, 전부 비활성은 초록 ‘모두 정상’ 이었다.
  - **문구를 새로 쓰면 그 문장이 참이 되는 조건을 적어 본다**(6차 F1 · F3): ‘뺀 요청만 있음’ · ‘채워지지 않습니다’ 는 둘 다 내가 5차 수정에서 쓴 단정이고 둘 다 반례가 있었다(확인된 GET · 수동 수집). ‘만’ · ‘않는다’ 같은 전칭은 반례를 한 번 찾아본 뒤에 쓴다.
  - 수정이 차수마다 새 결함을 만들었다(1 → 6차 모두 — 5차는 4차의 손 스캔 · 한 화면만 고친 문구, 6차는 5차에 쓴 문구 둘). 6차가 수정분에서 찾은 것은 문구 · 시험 구멍뿐이었고(기존 결함 F2 는 따로) 판정 · 기록 쪽은 버텼다. 7차는 수정분에서 찾은 것이 없었다(같은 문장의 기존 결함 G1 하나). 8차는 G1 수정분에서 살아남은 변이 다섯(시험 보강)과, 4차 수정이 머리말 집계에 남긴 글자 어긋남 하나(G2)를 찾았다. 9차는 확정이 없었다. 3차 뒤 ‘표지를 세우는 곳 하나 · 내리는 곳 하나’ 로 구조를 모았고 4차에서 그 한 곳의 판정을 이름에서 토큰으로 바꿨다 — 부분 수정을 더 얹지 않고 **한 곳을 고치는 모양**이 된 뒤에야 지적이 줄었다.

### v3.137.0 수집 흐름 관제 · 주기 선언 판정 — 구현 점검(2026-12-25 · 5축 + 변이 + 시안 대조 + 반증)

- 범위: `dataflow/{cadence,build}` · `routes/api/{dataFlow,flowCadence}` · `views/tools/collectFlow/` · `components/{focusTrap,EscClose,Palette}`. 규칙은 `edge.md` ‘주기 선언’ · `web.md` ‘전체 화면 덮개’, 시안과 다른 점은 `docs/design/collect-flow-live/README.md` 13절.
- 확정 · 고침:
  - **판정**: 엣지별 설정을 수집 서버 id 로 찾아 이름이 다른 엣지가 거짓 낡음 → 기록에 온 이름으로 · 대상 vCenter 가 없는 엣지의 `vmseries` · `curuser` · 꺼 둔 엣지로 가는 당김 → 판정 안 함 · 설정을 못 읽은 것을 ‘꺼짐’ 으로 읽던 것.
  - **성능**: 엣지마다 설정 파일을 다시 읽었다(56곳 · 158KB 설정에서 한 번 263ms) → 조립 한 번에 파일당 한 번(5.5ms · 읽기 횟수를 시험이 센다).
  - **데모**: 데모 계정의 응답이 저장된 설정 주기로 판정됐다 → 기본 주기(`demoMask.js`).
  - **키보드**: 덮개 뒤의 ‘로그아웃’ 이 Tab · Enter 로 눌렸다 · 접속 공지와 ⌘K 팔레트가 덮개 뒤에 숨었다(보지 못한 공지가 Esc 로 닫힘) · 조회 실패 띠를 화면 낭독기가 매초 다시 읽을 수 있었다.
  - **화면**: 멈춘 동안 조회마다 비추는 연결이 바뀌었다 · PC 시계가 빠르면 전부 묵어 보였다 · 닫은 뒤 ‘뒤로’ 에 다시 열렸다 · 좁은 판의 높이가 걸음마다 흔들렸다.
- **제 고침이 만든 결함 셋**(대조 · 브라우저가 잡음): 이름 줄이기를 글자 수로 어림해 들어가는 이름까지 줄였다(시안 대조) · Esc 한 번에 공지와 관제판이 함께 닫혔다(위층이 먼저 열린 경우 — 브라우저에서만) · 높이를 반올림해 1px 밀렸다(시안 대조).
- **반증 1인(재현 11건 — 모두 고침)**: ① [높음] 원격 콘솔이 관제판 위에 뜨는데 글자를 칠 수 없음 ② [높음] 로그인 만료 경고의 ‘연장’ 을 키보드로 못 누름 ③ 영문 + 한글 이름 28곳이 두세 가지 글자로 보임(400px 은 한 가지)
  ④ 팔레트의 빈 곳을 누른 뒤 Esc 가 뒤의 관제판을 닫음 ⑤ 팔레트 · ⑥ 접속 공지에서 Tab 이 가려진 단추로 감 ⑦ 메뉴 서랍 + 관제판 뒤 쪽 스크롤이 잠긴 채 남음 ⑧ 중앙 설정 파일을 못 읽으면 주기를 늘린 경로가 거짓 낡음
  ⑨ 닫기를 이어 누르면 지도를 지나침 ⑩ 5분 묵은 응답을 ‘방금’ 이라 함 ⑪ 자료가 줄어도 좁은 판의 높이가 남음. ①②⑤⑥ 은 원인이 하나였다 — **위에 뜨는 창을 이름 셋으로 나열**했다. 목록을 늘리지 않고 실제 층으로 가르게 바꿨다(`focusTrap.js`).
  ⑧ 을 고치며 vCenter 등록부를 못 읽은 때 `vmseries` · `curuser` 가 ‘판정 안 함’ 으로 빠지던 것도 함께 고쳤다. 가운데 번호만 다른 이름은 ③ 의 재현 자료를 다시 돌리다 찾았다.
  시험이 놓친 까닭: 글자 폭이 모두 같은 가짜 자 · 구현의 목록을 그대로 흉내 낸 가짜 문서 — 이번에 폭이 다른 자와 층이 있는 가짜 문서(`web/src/test/_layerDom.js`)로 바꿨다.
- **재반증(같은 에이전트 — 9건 해결 확인 · 2건 일부 남음 · 새 결함 2건)**: ③ 이름 8종 × 폭 22종 176조합 가운데 10조합에서 줄인 이름이 0.17 ~ 0.94px 넘쳐 다시 같은 글자(칸의 폭을 정수로 읽고 1px 을 봐준 탓 → 소수까지의 폭 · 여유 0)
  · ① 원격 데스크톱(RDP) 화면은 눌러도 초점을 받지 않아 그 Esc 가 관제판도 닫음(초점 → **손**으로) · [새 결함] ‘…가운데…’ 이름표가 창을 한 칸씩 밀어 뜻 없는 구분을 만듦(→ 남긴 글자가 다른 이름에 없을 때만)
  · [새 결함] 주기 설정을 못 읽었다는 안내가 기존 지도에만 있고 관제판에는 없음(시안에 없는 표시라 컨펌 뒤에 넣는다) · 만료 경고 · 최대화한 콘솔 뒤의 보이지 않는 관제판이 Esc 로 닫힘 · 첫 응답이 묵었으면 여전히 ‘2초 전’(→ 어림 규칙을 지우고 응답 머리줄로).
  고친 뒤 같은 재현 스크립트로 242조합 겹침 0 · 넘침 0. 시계 규칙은 두 번 고치고도 틀려 **재는 근거를 바꿨다** — 여유와 횟수를 조정하는 것은 답이 아니었다.
  시험이 놓친 까닭: `boardFit.test.js` 의 기대값이 구현의 여유(`w + 1`)를 그대로 따라 했다 · 위층 창이 늘 초점을 갖는 경우만 있었다. 또 관제판 시험의 가짜 시계는 가는데 `Date` 는 실제 시계라 두 ‘1초’ 가 같은 밀리초에 끝나면 다시 그리지 않아 가끔 깨졌다 — `Date` 도 함께 가짜로 둔다.
- **3회차(같은 에이전트)**: 누른 **단추**만 적어 두어 콘솔의 ‘접속’ · 세션 탭의 ✕ 처럼 누르면 사라지는 단추 뒤의 Esc 가 관제판을 닫음(→ 단추가 있던 **창**을 적는다) · 이름표의 ‘앞…뒤’ 단계(v3.131.1 부터)에도 뜻 없는 구분이 있었음(`PL01-Wr…r` · `PL01-W…er` → ‘그 이름 하나만 가리키는가’ 를 두 단계의 조건으로)
  · 표준 `Date` 는 앞단이 자기 시계로 바꿈(→ 중앙이 직접 찍는 `X-Server-Time`). 가짜 문서의 `querySelector` 가 선택자를 보지 않아 두 변이가 통과했다(→ 모르는 선택자면 던진다). 이름표 시험은 ‘서로 다른가’ 가 아니라 ‘가리키는 이름이 하나인가’ 를 본다.
- **4회차(같은 에이전트)**: 3회차 고침 셋은 재현되지 않음. 낮음 1건 — 묶음에 못 가르는 이름이 하나 있으면 묶음 전체가 원래 이름으로 돌아가, 전에는 갈리던 이름까지 같은 글자가 됐다(지어낸 이름 목록 4,000개에서 198건 잃음)
  → 묶음째 안 되면 이름마다 따로 가른다. 같은 목록으로 다시 재니 v3.132.0 판에 견줘 **잃음 0 · 얻음 2,814**(이름표 64,679개). 이 마지막 고침은 반증 에이전트가 아니라 그 에이전트의 대조 스크립트 · 변이 8종으로 확인했다.
- 함께 고친 남의 시험: `bmDrawer344.test.jsx` 의 눈금 수가 실제 시각에 따라 5 · 6 으로 갈려 UTC 2 · 8 · 14 · 20시에만 CI 가 깨졌다(화면은 맞다) — 끝 시각을 6의 배수 시로 맞췄다. 전량을 **그 시각에** 돌리다 드러났다.
- 남긴 것: 꼬리표가 둘 붙은 줄(‘이름 미검증’ + ‘주소 공유’)은 이름 칸이 11~14px 만 남아 ‘…’ 만 보인다(시안의 배치 — 사용자 결정) · 앞 번호와 가운데 번호가 함께 바뀌는 이름은 아홉 글자(지도 MAIN 카드)로 가를 수 없어 같은 글자로 보인다(예전의 구분은 `PL01-Wr…r` 처럼 어느 곳인지 알 수 없는 것이었다)(누르거나 올려 두면 전체 이름) · 엣지 환경 변수로만 늘린 주기는 중앙이 모른다(거짓 낡음) · 작업 중 인출을 쉬는 경로(`edge.md`) · `strAgent` 가 제어 문자 · 폭 0 문자 · 방향 바꾸는 문자를 지우지 않는다(기존 — 지도 화면 전부에 해당) ·
  수신 통계 초기화가 거부 기록은 지우지 않는다(기존) · `svcTree/SetDialogs.jsx` 의 `Dlg` 는 같은 Tab 가두기를 자기 안에 따로 갖고 있다(`focusTrap.js` 로 합치지 않았다 — 다른 기능의 확정된 창이라 별건).
- 작업 방식 교훈: **다시 고칠 때마다 시안 대조와 브라우저 확인을 처음부터 다시 돌린다** — 이번 셋 모두 단위 시험은 통과했다. ‘막으려는 결함’ 을 고친 코드가 이웃(다른 창 · 다른 폭)을 바꾸는지는 그 자리의 시험이 말해 주지 않는다.
  변이 실행에 **이미 깨져 있는 시험**(생성 문서 최신 여부)을 넣으면 모든 변이가 ‘잡힘’ 으로 보인다 — 기준 실행이 0 인 파일만 넣는다(이번에 두 건을 잘못 ‘잡힘’ 으로 셌다가 바로잡았다).
