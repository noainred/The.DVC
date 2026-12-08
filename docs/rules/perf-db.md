# 규칙 — 성능·DB·폴러 규약

> 루트 `CLAUDE.md` 에서 옮긴 기록(2026-10-20, v2.746 시점). 문구는 원문 그대로이고 목록 들여쓰기만 한 단계 줄였다. "되돌리지 말 것" 규칙은 그대로 유효하다 — 이 영역 코드를 고치기 전에 이 파일을 읽을 것. 새 교훈은 테스트 → 이 파일 순으로 남기고 루트 CLAUDE.md 에는 쌓지 않는다.

**언제 읽나**: 폴러·DB 모듈·캐시·대량 쓰기·응답 캐시를 새로 만들거나 고칠 때

## 목차

- (원래 79행) 수집 동시성 제한
- (원래 80행) 폴러 재진입 가드
- (원래 461행) SQLite aggregate 는 '하나' 일 때만 빠르다 — 둘을 한 쿼리에 쓰면 인덱스를 통째로 훑는다
- (원래 1819행) 수집 '작업 로그' 는 공용 팩토리 하나다
- (원래 2814행) 롤업 O(N)
- (원래 2815행) 시계열 prune 스로틀 + ts 인덱스
- (원래 2816행) ETag/304
- (원래 2817행) SQLite PRAGMA
- (원래 2819행) 대량 export 청크 패턴
- (원래 2821행) 대량 SQLite 쓰기 오프로딩
- (원래 2832행) 계측 히스토그램은 측정 대상의 실제 분포를 덮어야 한다
- (원래 2838행) 표 정렬 비교기는 `Intl.Collator` 를 한 번 만들어 재사용
- (원래 2842행) 중앙 push 는 gzip + 한도 확인
- (원래 2847행) 응답 캐시 LRU 는 vCenter 수보다 커야 한다
- (원래 2850행) prune 스로틀은 기동 첫 틱을 피한다
- (원래 2853행) N+1 을 '전 키 1쿼리' 로 합치기 전에 반드시 재 볼 것
- (원래 3034행) 동시성 풀은 `util/pool.js` 하나다
- (원래 3154행) 상시 폴링 라우트에는 예외 없이 `memoJson` + `extraKey: scopeKey(...)`
- (원래 3163행) 운영 규모를 재려면 `MOCK_SCALE`
- (원래 3269행) SQLite 모듈의 open 은 예외 없이 '진행 중인 시도' 를 공유한다 — 단일 파일이든 파일별 Map 이든
- (원래 3311행) 런타임 계측 훅으로 잰다 — 'SQL 실행 계획 전수'·'동기 fs 호출 지점별 빈도' 는 grep 으로 안 보인다
- (원래 3336행) 파일 스토어 규약은 넷이 같이 있어야 한다 — 원자 쓰기 · 손상 보존 · 종료 flush · 날짜 코어 하나
- (원래 4888행) v2.617 — 운영 중앙이 기동 약 5분 뒤 멈춘 사건(2026-09-26). 원인은 확정하지 못했고, 다음 재발 때 원인이 남게 했다
- (원래 5602행) v2.693 — 운영 멈춤(2026-10-04 · 이벤트 루프 701초 정지 → 엣지 pull 정지) 대응. 요청 경로의 큰 집계 SQL 은 '장비 × 시간 조각 + 양보 + 한 
- (8a단계 추가) 용량 소진 예측은 요청 경로에서 함대 90일을 읽지 않는다 — 수집 노드 하루 1회 · 서버마다 점 조회 + 시간 양보 · 진행 중 공유 · 결과 행만 저장
- (8b단계 추가) 프로세스 Top-N 은 날 파일(보존 = 파일 삭제) · 변화 있을 때만 행 · 저활용은 하루 1회 미리 계산 · 전력 함대 원천 모으기는 60초 공유 + 양보 + 끝난 날 캐시
- (v2.976) 집중 모니터링 기록 — 1분 묶음 코덱 · 트랜잭션 대기열 · rowid 조각 정리 · 용량 상한 · 차트 칸 ≥ 표본 간격 1.5배
- (점검 반복 5회차 추가) 베어메탈 사용률 — 알림 발송은 주기 밖 대기열(받은 결과로 세고 실패는 재시도) · 판정기는 같은 시각 · 같은 창의 발생을 한 번 · 요청 경로 서버 루프 양보 · 작업 로그는 간격 묶음 쓰기
- (164 · 165회차 추가) 긴급중단 — vCenter 로 나가는 폴러는 `isStopped` · 스냅샷을 기록하는 폴러는 `snapshotFrozenByStop` · 표지는 풀리면 지운다
- (v3.34.2 추가) 작업 로그 묶음 쓰기의 간격은 쓰기가 끝난 시각부터 — 시험은 느린 디스크를 주입해 판정
- (v3.80 추가 · 실제 릴리스 v3.81.0) 이벤트 루프 멈춤 프로파일(기동 뒤 200ms 기준) — WAL 체크포인트 워커(다시 시작 fsync 까지 · 쓰기 차례) · 큰 판정은 생성기 코어 + 시간 양보 · 단계 사이 루프 한 바퀴 · 비동기 원자 쓰기의 세대 · 읽는 쪽 진입에서 미리 읽기 · 양보 공용 차례 줄(한 바퀴에 하나) · 주기 경로 동기 fsync → 대기열 원자 쓰기(`util/queuedWrite.js` · 의도 기록은 내구 대기) · WAL 등록은 보내는 순간

## 본문

- **수집 동시성 제한**(`store.collectPool`, `COLLECT_CONCURRENCY` 기본 8): 28개를 한꺼번에 수집하면 매 주기 SOAP 파싱이 몰려 CPU 순간 100%. 동시 개수를 제한해 평탄화.
- **폴러 재진입 가드**: `setInterval(()=>asyncFn())` 폴러는 이전 주기가 간격을 넘기면 중첩 실행돼 CPU 누적 악화. store.refresh/idrac.pollOnce/metrics.sampleOnce/nsx.refresh/gpu.pollOnce/collector.pullNow는 진행 중이면 이번 틱을 건너뛴다(새 폴러 추가 시 동일 가드 필수). 같은 작업의 수동 실행 API도 가드를 공유할 것(net/monitor.runMonitorNow 패턴).
- ⚠⚠ **SQLite aggregate 는 '하나' 일 때만 빠르다 — 둘을 한 쿼리에 쓰면 인덱스를 통째로 훑는다**
  (v2.550.3, **518만 행 실 DB 로 측정**. `bmusage/db.js` + `test/bmUsagePerf2550.test.js`):
  - 실측(200대 · 5분 주기 · 90일 = `usage_history` **518만 행 · 633MB**):
    · `SELECT MIN(ts)` 단독 **0.01ms** · `SELECT MAX(ts)` 단독 **0.01ms**
    · `SELECT MIN(ts), MAX(ts)` (둘) → **377ms** (`SCAN … USING COVERING INDEX`)
    · `SELECT COUNT(*), MIN(ts), MAX(ts)` (셋 — 흔한 `meta()` 패턴) → **407ms**
    · `SELECT COUNT(*)` 단독 → **28.9ms**
    · ⚠ **`WHERE <인덱스 선행열>=?` 로 좁히면 2.7ms** — 파티션 조회는 문제가 아니다.
  - 그래서 **결함 판정 기준은 네 조건의 논리곱**이다: ① WHERE 없이 전체 테이블 ② aggregate 2개 이상
    ③ 큰 테이블 ④ **조회 응답 경로**(화면 로드마다). 하나라도 빠지면 고치지 않는다 — v2.550.3 전수
    스윕에서 후보 30여 곳을 셋으로 걸러 **기존 코드에는 새 확정 결함이 0건**이었다(`logs/db.js` 는
    v2.503 이 memo 캐시를, `metrics/db.js` 는 v2.504 가 `metaKey` 로 COUNT 제거를 이미 했고,
    `sanswitch/perfDb.js perfDbStats`·`pdu/db.js dbStats` 는 폴링하지 않는 진단 경로다).
    **없는 결함을 만들어 고치지 말 것.**
  - ⚠⚠ **'최신 1건씩' 을 `GROUP BY` + `MAX(ts)` JOIN 으로 만들지 말 것** — 같은 518만 행에서
    **702ms** 이고 그것이 화면 로드마다 돌았다. 해법은 **최신값 전용 테이블**(`usage_latest`,
    PK `(agent,key)`)을 적재 트랜잭션 안에서 upsert 하고 그것을 읽는 것이다 — **0.53ms(1,130배)**.
    CLAUDE.md 의 `idrac/db.js withLatestCache`(v2.292) 항목이 이미 같은 함정을 기록해 두었는데
    ("latestAll(GROUP BY MAX)은 테이블 풀스캔이라 … 초 단위 블로킹이었음") 새 모듈이 그 교훈을
    놓쳤다 — **새 '최신값' 조회를 만들 때 이 두 줄을 먼저 읽을 것.**
  - ⚠ **키 하나를 찾는 조회는 실행 계획을 본다 — 같음 조건이 더 많은 색인을 고르면 키 조회가 범위 훑기가 된다**(v3.87 반증 19회차 P1 · `periodic/backupStore.js oldOnDay`):
    `WHERE product = ? AND vm = ? AND vc = ? AND day = ?` 는 기본 키(product, vm, ended_at) 대신 (product, vc, day) 색인을 골라(통계 없음 — 같음 3개 > 2개)
    관측마다 그날 줄 전체를 훑었다(VM 3,000 · 711ms — 관측 수의 제곱). 고르지 않을 칸에 단항 `+`(`+vc = ? AND +day = ?`)를 붙여 기본 키 앞부분을 쓰게 하고,
    시험은 같은 입력의 보통 경로 대비 시간 비율로 고정한다(`periodicBackupDemo3850` R19).
    · ⚠ **`WHERE ts>=?` 로 최근 구간만 좁히는 대안은 효과가 없다**(실측 **303ms**) — 옵티마이저가
      `GROUP BY agent,key` 때문에 여전히 PK 커버링 인덱스를 스캔한다. 그 방향으로 되돌리지 말 것.
    · 최신값 upsert 는 **`ts` 가 더 클 때만** 갱신한다(`WHERE excluded.ts > usage_latest.ts`) —
      엣지 push 는 순서대로 오지 않는다(v2.531 규약).
    · 구버전 DB 는 open 시 **비어 있을 때만 1회 시드**(실측 783ms — 기동 1회). 매번 시드하면
      그게 곧 풀스캔이다.
  - **일 롤업 적재는 `ON CONFLICT DO UPDATE`** 다(행당 `SELECT` + `INSERT OR REPLACE` 는 200행에
    14.5ms, upsert 는 **7.4ms**). ⚠ SQL `MAX()` 는 인자 하나가 NULL 이면 **NULL** 을 주므로
    `NULLIF(MAX(IFNULL(x,-1e308), IFNULL(excluded.x,-1e308)), -1e308)` 로 감싸고 되돌린다 —
    감싸지 않으면 첫 관측이 null 인 지표의 최대가 통째로 사라지고, 하한을 되돌리지 않으면
    **-1e308 이 값으로 저장된다**.
  - ⚠ **`INSERT OR REPLACE` 로 원시 행을 넣으면 일 롤업이 이중 계수된다**: history 는 덮어써도
    롤업 upsert 는 또 누적한다(평균·표본수가 틀어진다). `INSERT OR IGNORE` + `changes === 0` 이면
    롤업을 **건드리지 않는 것**이 정답이다(쿼리 수는 같다). 중복 건수는 `duplicates` 로 밝힌다.
  - **행 수 `COUNT(*)` 는 짧게 캐시하되 캐시임을 숨기지 않는다**(`countsAt`). 진단·참고값이라 초
    단위로 정확할 이유가 없다. 적재·prune 이 행 수를 바꾸면 캐시를 버린다(방금 넣은 값이 안 보이면
    '저장이 안 됐나' 로 읽힌다).
- **수집 '작업 로그' 는 공용 팩토리 하나다**(`util/activityLog.js` + 웹 `views/tools/CollectActivity.jsx`,
  v2.516 — 사용자 요구 "스토리지 모니터링 처럼 화면 하단에 진행상태와 로그" · "실패일때 클릭하면
  구체적인 로그"):
  - 스냅샷 저장소(`store.js`)는 장비별 **최신 1건만** 보관한다 — '언제 수집했고 성공/실패였나' 는
    남지 않는다. 이 로그가 화면 '완료' 구획의 원천이고 '진행중' 은 폴러 in-flight 가 담당한다.
  - **상한(MAX, 하한 50·기본 500)을 지우지 말 것** — 28대 × 10분 주기 = 하루 4,032건이라 상한이
    없으면 파일이 무한히 커지고 매 기록마다 전량을 다시 직렬화한다. 오류 문구는 300자로 자른다
    (SSH 추적·스택이 통째로 들어온다). 상한으로 버린 것은 개수를 밝힌다.
  - **손상 파일은 `preserveCorrupt` 대상이 아니다** — 재생성 가능한 캐시이므로 새로 시작한다
    (자격증명 스토어와 의도적으로 다른 취급. 여기서 원본을 보존하면 쓸모없는 파일만 쌓인다).
  - **실패 스냅샷의 수치는 null 이다.** `emptySnapshot` 이 ports/nodes 를 0 으로 초기화하므로
    그대로 실으면 화면에 `0/0 · 0%` 가 찍혀 **'포트 0개' 라는 거짓**이 된다(v2.516 실측으로 발견 —
    `snap.ok ? snap.ports : {}` 로 걸러낸다). 폴러와 엣지 수신 **양쪽 모두** 지킬 것.
  - **엣지 push 는 `collectedAt` 으로 중복을 걸러야 한다**(`central/sanSwitchEdge.js _lastRec`,
    `storageEdge.js` 와 같은 규약) — 엣지는 주기마다 전 장비를 다시 보내므로 한 번의 수집이
    여러 건으로 기록돼 로그가 부풀고 상한을 빨리 소진한다.
  - **실패 사유를 툴팁(`title`)에만 두지 말 것** — 복사·공유가 안 되고 모바일에서는 볼 수 없다.
    v2.515 까지 SAN 스위치 장비 표의 실패 배지가 클릭 안 되는 `<span title=…>` 이었다(스토리지는
    이미 버튼이었다 — 게이팅 비대칭). 배지는 **버튼**으로, 원문은 `<pre>` 로 선택·복사 가능하게.
  - 서버 응답 형태(`{poller, events}`)를 두 도구가 **똑같이** 유지할 것 — 웹이 공용 패널 하나로
    두 화면을 그린다. 키 이름을 바꾸면 한쪽이 조용히 빈다. 주기·상한 **숫자를 문구에 박지 말 것**
    (`poller.intervalMs` 가 주는 값만 쓴다).
- **롤업 O(N)**(`withRollups`): 호스트/VM/DS/알람을 vCenter별 1회 그룹핑 후 조회(`pick`). 그룹마다 전체 재순회(O(N×vCenter)) 금지.
  - (v3.74 추가) **롤업 `sites` 는 상시 폴링 응답 그 자체다**(`/vcenters` App 60초 · vCenter 화면 15초 · `/overview` 15초 — `rollupsOf` 가 vCenter 객체를 펼친다).
    판정용 대형 자료를 vCenter 객체에 실으면 sites 에서 뺄 것 — 태그 인벤토리(`tagInv`)는 목 20 vCenter 실측 `/vcenters` 476,434B 중 396,888B(83%)였고,
    빼서 79,350B(gzip 64,608B → 6,253B). 판정 소비처는 원본 `snap.vcenters[]` 에서 읽는다(원본은 건드리지 않는다). 회귀 `test/rollupSitesTagInv3740.test.js`.
    남은 큰 칸(같은 실측 — clusterCfg 35KB · licenses 19KB · solutions 12KB)은 화면 소비처를 확인하지 않았다 — 빼려면 먼저 전수로 볼 것.
- **시계열 prune 스로틀 + ts 인덱스**: 매 샘플 DELETE 스캔 금지 — N틱마다 1회(store 10틱·metrics 20틱·idrac.poller 10틱). `DELETE WHERE ts<?`는 `ts` 단독 인덱스가 있어야 풀스캔을 피한다(복합 `(server_id,ts)`로는 못 탐).
- **ETag/304**(`util/compress.js`): res.json 래퍼가 본문 SHA-1로 약한 ETag를 발급하고 If-None-Match 일치 시 304(본문 0바이트). 이 래퍼는 res.end로 직접 종료해 Express 기본 ETag가 동작하지 않으므로, 응답 경로 수정 시 ETag 발급을 없애면 프론트 `pollFetch`의 304 지원이 통째로 죽는다(과거 실제 그 상태였음 — 15초 폴 × 30초 스냅샷이면 절반이 무변동 재전송).
- **SQLite PRAGMA**: idrac/metrics/logs DB는 `WAL + synchronous=NORMAL + busy_timeout=3000`(단건 insert 5ms→0.01ms 실측). **ipam.db만 예외** — 외부 프로그램이 직접 읽는 공유 파일이라 저널 기본(DELETE) 유지 + busy_timeout만. WAL 전환 금지(외부 리더의 -wal/-shm 호환 미확인).
  ⚠ v3.81: **롤백 저널 파일을 WAL 로 바꾸는 `journal_mode=WAL` 은 busy_timeout 을 거치지 않는다** — 다른 연결 · 프로세스가 쓰기 잠금을 쥐고 있으면 0ms 에 SQLITE_BUSY(SQLite 가 읽기 → 쓰기로 올리는 자리라 busy 처리기를 부르지 않는다 — 실측). 두 프로세스가 같은 순간 처음 열면 한쪽이 `createLockRetry` 30초 동안 그 DB 를 못 썼다(CI periodicBackup3590 ⑭ 간헐 실패). `applyStdPragmas` 가 잠금 오류면 busy_timeout 안에서 20ms 씩 쉬며 다시 시도한다 — 이 재시도를 빼지 말 것(`sqliteOpenWalRace3810` · 변이 5/5).
    ⚠ v3.86.1 정정: 이 '20ms 씩 쉬며 다시 시도 · busy_timeout 그대로' 는 다시 하는 전환이 busy_timeout 을 통째로 기다려 시한의 최대 2배를 막는다(아래 K1 — 쓰기 예약 2.99초 뒤 공유 잠금이면 5,974ms 실측 · 조각 판 3,000ms) — 아래 조각 판으로 바꿨다. `sqliteOpenWalRace3810` 은 조각 판에서도 그대로 통과해야 한다.
  ⚠ v3.86.1(`util/sqliteOpen.js applyStdPragmas`): **WAL 전환 경합은 busy_timeout 이 지켜 주지 않는다** — 롤백 저널 파일(옛 판 · 외부 도구가 만든 파일)을 두 프로세스가 같은 순간 처음 열면
  진 쪽이 교착 회피로 busy 처리기 없이 곧바로 SQLITE_BUSY 를 받았다(장벽으로 맞춘 재현 120회 중 22회 · 0~1ms · 그 모듈은 30초 뒤 다시 열 뿐이라 그동안 저장이 꺼졌다 —
  `periodicBackup3590` ⑭ 가 v3.76.1 · v3.78.0 릴리스 실행을 막았다). 원인: 전환은 읽기 트랜잭션을 연 채 쓰기 잠금으로 올리고, 다른 연결이 쓰기 예약 잠금(RESERVED)을 쥐고 있으면
  SQLite 는 그 단계에서 busy 처리기를 부르지 않는다. **고친 방법 — '전환할 수 있는가' 는 전환 자체로만 확인하고, 그 사이는 잠금을 아는 짧은 조각으로 기다린다**:
  곧바로 BUSY 면 `BEGIN IMMEDIATE`(잠금 없이 시작하므로 busy 처리기가 기다린다)로 최대 한 조각(100ms) 기다리고 — 얻으면 곧바로 ROLLBACK — 얻었든 못 얻었든 전환을 다시 한다.
  모든 문장의 busy_timeout 은 **min(조각, 남은 시간)** · 전체 시한은 **busy_timeout 한 번**(첫 전환이 기다린 시간 포함 · finally 에서 되돌린다) · 시도 상한 8 + 2×(시한/조각) ·
  못 바꾸면 잠금 오류를 그대로 던져 호출부의 잠금 재시도로 · 시한 0 이면 다시 하지 않음 · 잠금이 아닌 오류는 예전처럼 폴백 · BEGIN 의 잠금이 아닌 오류(읽기 전용 등)는 원래 잠금 오류로.
  ⚠ 고친 판 셋이 차례로 새 결함을 만들어 구조를 두 번 다시 짰다(2026-11-27 규칙 — 부분 수정 중단). 셋 다 '무엇을 · 언제까지 기다릴지' 를 우리가 짐작한 탓이다:
   ① 49c464567(우리가 쉬며 다시 하기 · 예산 busy_timeout 전체): '그 동기 대기는 busy_timeout 이 원래 허용한 것과 같은 상한' 이라 적었으나 **틀렸다**(반증 16회차 K1) —
      다시 하는 문장도 busy_timeout 을 통째로 기다려 RESERVED 보유 시 예전 0ms 가 3초, 예약 뒤 공유 잠금이면 6초였다.
   ② 1315100b1(예산 1초): 이긴 쪽의 전환이 느린 디스크(fsync 약 250ms 이상 — 실측 보유 1.1초)에서 1초를 넘으면 원래 증상(반증 17회차 L1).
   ③ b31c8b069(쓰기 예약 잠금이 풀릴 때까지 BEGIN IMMEDIATE 한 번 · 시한 전체): '쓰기 예약 잠금 대기 = 전환이 가능해질 때까지 대기' 라는 가정이 틀렸다 — 이긴 쪽이 전환을 끝내
      파일이 WAL 이 되면 그 BEGIN 은 이긴 쪽의 **WAL 쓰기**를 기다린다(전환은 쓰기 잠금 없이 끝나는데도). 이긴 쪽이 곧바로 5초 쓰면 3,007ms 에 잠금 오류 · 그 연결은 이미 'wal'
      (반증 18회차 D1 — 세 프로세스 자연 경합 + 연 쪽 4초 쓰기 36건 중 7건 실패 · 1315100b1 은 277ms 에 열었으니 직전 판 대비 회귀). 또 첫 전환이 busy 대기로 쓴 시간을 빼지 않는
      변이를 시험이 못 잡았다(D2 — 배타 1.5초 뒤 쓰기 예약이면 4,548ms).
  지금 판 실측(유휴 기계 · 실제 잠금 보유 프로세스): RESERVED 1.5초 보유 → 1,476ms 에 열림(main 0ms 실패) · 놓고 곧바로 WAL 로 5초 쓰기 → 305ms 에 열림 · fsync +250 · +600ms → 1,115 · 2,511ms 에
  열림 · RESERVED 6초 · 예약 뒤 공유 · 배타 뒤 예약(D2) → 약 3,000ms 에 실패(busy_timeout 한 번) · 배타 · 공유 잠금 보유는 main 과 같다(약 3,007ms) · 세 프로세스 + 4초 쓰기 36/36 ·
  롤백 K=4 160/160 · 빈 파일 K=8 320/320 · 실제 periodic 모듈 동시 첫 열기 0/100 실패(수정 전 15/60).
  **달라진 대기**: 다른 연결이 롤백 저널 파일의 RESERVED 를 오래 쥔 경우 예전 0ms(즉시 실패) → 최대 busy_timeout 동기 대기(retryOnLock 5회면 시도마다). 그 크기는 main 에서
  배타 · 공유 잠금을 만난 경우와 같은 최악이고, 쓰는 연결을 busy_timeout 만큼 기다리는 것은 다른 모든 쓰기의 약속과 같다.
  회귀 `sqliteWalRace3861`(흉내 연결 — 교착 회피 즉시 BUSY · busy 처리기 대기 · K1 · L1 · D1 · D2 · 시한 끝 무렵 풀림 · 반 조각씩 기다리는 회차 · 헛돌기 상한 ·
  **모든 잠금 대기 문장의 busy_timeout ≤ 그 순간 남은 시간** / 실제 SQLite 잠금 보유 프로세스(1.5초 보유 · 시한 초과 · 놓고 곧바로 WAL 로 길게 쓰기) / 실제 두 프로세스 16판) —
  변이 23종 중 22종 잡힘(수정 전 main · v3.81 main 판(병합 뒤 추가) · 1315100b1 · b31c8b069 판 통째 · ROLLBACK 없음 · 조각 없음 · 조각이 남은 시간을 넘음 · 첫 대기 시간 빼지 않음 · 상한 없음 · 상한 상수 20 ·
  상한 계수 1 · BEGIN 의 잠금 아닌 오류 삼킴 · 시한 확인 없음 · 조각 끝에 던짐 · 시한 2배 · 조각 1초 등). 남은 하나는 'ROLLBACK 실패를 삼킴' — 새 연결엔 진행 중인 문장이 없어 닿지 않는
  경로(반증 18 · 19회차 (c)). 유휴 10/10 · 코어 4개 점유 부하 10/10(보강 뒤) · 실제 periodic 모듈 0/100.
  반증 19회차(조각 판): 제품 결함 없음 — 조각 반복 · busyMs 양 끝(0 · 1 · 2 · 50 · 99 · 30000) · 18회차 시나리오 · 1,200 open 경합 행렬 · 실제 periodic 150/150 · retryOnLock 30초 보유
  (루프 정지 합계 15초 · 한 번에 최대 3초 — main 의 배타 잠금 경우와 같음). 시험 결함 T1 은 고쳤다 — ⑤ 의 보유 쪽 연결이 busy_timeout 0(node:sqlite 기본)이라 여는 쪽 탐침이
  공유 잠금을 잠깐 쥔 순간의 COMMIT 이 SQLITE_BUSY 로 죽었다(약 2,900 커밋에 1번 · 보유 쪽에 busy_timeout 3000 을 건 뒤 2,500/2,500). T2(D1 실제 판의 전제 — 보유 쪽 전환 실패 뒤
  롤백 모드로 쓰기)는 재현되지 않았지만 보유 쪽이 'wal' 이 될 때까지 다시 하고 아니면 종료 코드 7 로 고정했다.
  알아 둘 것: 조각마다 busy 처리기 백오프가 처음부터 시작해, 기다리는 동안 공유 잠금 탐침이 한 번 BEGIN 판의 약 4.7배다(strace — 1.5초 보유 중 262회 대 56회).
  busy_timeout 0 인 외부 쓰기 연결은 그만큼 SQLITE_BUSY 를 더 받는다(어떤 리더와도 같은 SQLite 계약 · 포탈 내부 연결은 모두 busy_timeout 을 건다).
  ⚠ 설명하지 못한 것: 첫 변이 실행에서 'S6(첫 대기 시간 빼지 않음)' 판의 ⑤(실제 잠금)가 한 번 실패했다 — S6 은 ⑤ 의 경로를 바꾸지 않고, 같은 변이 5회 · 정상 판 60회 넘게
  재현되지 않았다. 하네스가 그 출력을 버려 원인을 모른다(T1 은 후보지만 확률(⑤ 1회당 약 0.07% 추정)이 맞지 않아 확정하지 않는다). 변이 하네스는 이제 실패 출력을 남긴다.
  ⚠ 정정(측정 조건): 1315100b1 때 적은 '평시' 반복 측정(평시 10회 · 20회 안정성 · 경합 100회)은 변이 실행이 남긴 고아 시험 프로세스 3개(무한 루프 변이)가 코어 1~3개를 쓰던 중이었다 —
  변이 스크립트의 시간 초과가 `node --test` 부모만 죽인 탓. 변이 하네스는 **프로세스 그룹으로 띄우고 그룹을 죽일 것**(`start_new_session` + `killpg`).
  남은 것(별건 · 이 판에서 고치지 않음): 지연(DEFERRED) `BEGIN` 뒤 첫 문장이 읽기이고 나중에 쓰는 트랜잭션은 읽기 → 쓰기로 올리는 순간 같은 교착 회피 즉시 BUSY 를 받을 수 있다
  (다른 프로세스가 같은 파일에 쓰는 동안만). 반증 지적 O2 는 snaphist · vmtrack 을 들었고, `exec('BEGIN')` 은 42개 파일 89곳에 있다 — 어느 곳이 읽기 먼저인지 전수로 보지 않았고 재현하지 않았다.
- **대량 export 청크 패턴**(`routes/api/hardwareGpu.js gpuSeriesExport`): 대량 시계열 조회는 5만 행 ts 윈도우 청크 + 청크 사이 `setImmediate` 양보 + 행 상한(`GPU_EXPORT_MAX_ROWS` 기본 30만). 1M행 동기 dump는 이벤트 루프 ~10초 정지 실측 — 새 export 추가 시 동일 패턴 필수.
- **대량 SQLite 쓰기 오프로딩**(`ipam/writeWorker.js`, v2.215): 레저 동기화는 DELETE+수천 행
  INSERT 다. 트랜잭션으로 fsync 는 1회지만 **바인딩·INSERT 자체가 동기 CPU** 라 5,850 VM 규모에서
  그 시간 동안 메인 루프가 멈춘다(node:sqlite 는 동기 API 뿐 — 스레드를 옮기는 것 말고 방법이 없다).
  쓰기는 워커만 하고 메인은 폴백일 때만 쓴다(두 연결이 동시에 쓰면 SQLITE_BUSY). 컬럼 정의는
  `ipam/record.js` 하나를 공유할 것 — 복사해 두면 컬럼 추가한 날 워커 INSERT 만 밀린다.
  워커 생성/실행 실패는 항상 인라인 폴백(`IPAM_WRITE_WORKER=0` 으로 완전 비활성).
- **계측 히스토그램은 측정 대상의 실제 분포를 덮어야 한다**(`perf/stats.js BUCKETS_MS`, v2.503):
  v2.498 의 첫 버킷 경계가 50ms 였는데 이 서버 API 는 거의 전부 스냅샷 집계라 50ms 미만이다 —
  전 표본이 0번 버킷에 몰려 p50·p95·p99 가 **모두 maxMs 로 붕괴**했다(실측: `/datastores` p50=p95=max=2,
  `/vms` 25, `/hosts` 13). 표가 '측정하고 있다' 는 착시만 주고 튜닝 정보를 주지 않았다.
  1·2·5·10·25ms 경계를 추가했고 이 경계들을 빼면 붕괴가 재발한다. 카운터는 메모리에만 있어
  (설정만 `perf-monitor.json`) 경계를 바꿔도 마이그레이션 대상이 없다.
- **표 정렬 비교기는 `Intl.Collator` 를 한 번 만들어 재사용**(`components/sortableText.js`, v2.503):
  `localeCompare(x, undefined, {...})` 는 호출마다 옵션을 다시 해석한다. 정렬은 비교가 O(N log N)
  이라 그 비용이 그대로 곱해진다 — 1,100행 실측 **50.1ms → 2.2ms(22배)**. `STable` 은 정렬 결과를
  `useMemo` 로 들고 있다(폴링 틱마다 전량 재정렬하던 것) — 단, **훅은 조기 return 위**에 둔다.
- **중앙 push 는 gzip + 한도 확인**(v2.503): 스토리지·PDU push 가 gzip·청크 없이 **기본 1MB** 한도로
  올라가고 있었다. 413 은 `resilientFetch` 재시도 대상이 아니라 그 법인 데이터가 **조용히 전량
  소실**된다(guest-disk 가 v2.466 에 겪은 사고). 새 push 경로를 만들면 ① gzip ② 중앙 `BIG_JSON`
  등록 여부 ③ 413 로그를 함께 확인할 것. `express.json` 의 limit 은 **압축 해제 후 길이**라
  gzip 만으로는 413 이 해결되지 않는다.
- **응답 캐시 LRU 는 vCenter 수보다 커야 한다**(`util/snapCache.js MAX_PER_NAME`, v2.503): 화면 대부분이
  `?vcenterId=` 로 스코프를 나누므로, 상한이 vCenter 수(28, 30+ 확장 예정)보다 작으면 법인별 화면을
  동시에 보는 사용자 몇 명으로 LRU 가 스래싱해 v2.447 이 고친 '히트율 0%' 가 재발한다. 기본 32.
  · 같은 스냅샷 세대 안에서 **쓰기마다 바뀌는 값**(저장소 rev 등)이 응답을 바꾸는 화면은 그 값을 `memoJson` 의 **`genKey`**(세대 조각)로 준다 —
    `extraKey` 에만 넣으면 옛 rev 응답이 세대가 바뀔 때까지 32개까지 남는다(서비스 인벤토리 8차 보강 C7 — 전형 규모 쓰기 10회 뒤 힙 +92~129MB → +1MB).
    판정 개정(`vmHygieneJudgeRev` — 설정 rev + 보류 세대)도 같다(재반증 r3770s G1 — 스냅샷 · VM 구성 점검 · VM 신호 4경로 · 공개 API) · 설정 rev 만 쓰는 응답(스냅샷 작성자 목록 —
    `vmHygieneSettingsRev`)도 같다(r3770t R1). 한 캐시 이름에 세대 조각이 다른 두 꼴의 요청(예: 신호를 쓰는 · 안 쓰는 `/vms`)이 있으면 새 열쇠를 넣을 때마다 서로의 칸을 지운다 —
    같은 이름의 요청은 늘 같은 조각을 줄 것. 한 꼴만 그 값에 기대면 **캐시 이름을 나눈다**(`inv:vms` · `inv:vms-sig` — 같은 조각을 억지로 주면 기대지 않는 꼴이 쓰기마다 다시 계산한다 · r3770t E1).
    이름을 나누면 한 세대의 칸 상한도 이름마다 32라 두 배가 된다(r3770u K1 잰 값: VM 5,850대 limit=5000 응답 · 비관리자 판본(MAC 가림 사본) 최악 약 117 → 219MB · 세대가 바뀌면 청소) — 나눌 때 그 상한을 셈에 넣을 것.
    열쇠 자리 소스 스윕은 정규식(`extraKey:\s*` + 백틱)으로 하지 말 것 — 안쪽 템플릿 백틱에서 멈춘다(r3770u K2). 식을 짝 맞춰 끝까지 읽는다(`snapHoldsGen3770r.test.js exprsAfter`).
    ⚠ 열쇠에 넣는 저장소 세대는 **읽기 오류에서 회복할 때도 바뀌어야** 한다(보안 잔여 11-27 화면 반증 10 · 11 · 11b — 세 회차 연속 다른 저장소에서 재현): 공용 읽기는 읽기 오류 동안
    빈 값을 캐시하지 않고 돌려주므로 그 값으로 만든 '못 읽음' 판이 회복 뒤 TTL 동안 같은 주소로 남는다. 규칙은 groups.js 모양 — 읽기 오류를 본 뒤 적재가 끝나면 세대를 한 번 올리고
    세대 함수가 적재를 먼저 한다(화면마다 못 읽음 비트를 덧붙이는 것은 비트가 없는 열쇠를 남긴다). 전수 표 `test/revRecoverySweep11b.test.js`(세대 함수 + 읽기 오류 갈래 15개 분류 —
    새 저장소는 분류 없이 못 들어온다) · 라우트 표 `test/backupRefute11b.test.js`.
    ⚠ **파일 stat(mtime:size)을 토큰으로 쓰는 캐시는 못 읽은 채 만든 판을 연장 · 캐시하지 않는다**(화면 반증 11c S11c-1 · 11d S11d-2 — 재현): 권한 · 소유자 복구, 일시 EIO · EMFILE 처럼 파일이 그대로인 회복에서는
    stat 이 같아 못 읽은 동안 만든 판이 재시작까지 남는다. 11c 의 '토큰에 읽기 오류 비트' 는 입력 하나만 덮어 같은 판정의 다른 입력(DataCenter · 수집 서버 · vCenter)이 남았다 —
    입력 오류(못 읽음)가 하나라도 있는 판은 토큰이 같아도 TTL 마다 다시 만들고(`ipam/scanDatacenterSource.js`), 단순 캐시는 정상 판만 둔다(`release-notes.js` · `portalcheck/commonCatalog.js`).
    재읽기 간격 · 못 읽은 판의 memo 시한은 공용 `inRetryWindow` 하나(`now - at >= …` · `now - at < TTL` 한쪽 비교 금지 — 시계 역행 · 식 단위 훑기 `leftover128` A0, 실패 시각 이름은 …FailAt · …RetryAt · …ErrAt — 반증 11e). **파일 값을 담는 핫패스 기억 캐시**(`_xAt` — 보안 설정 3초 등)도 같다 — 한쪽 비교면 읽기 오류 동안의 값이 역행한 만큼 굳는다(반증 11f S2 · 예외는 식 전체 글자 + 개수). ⚠ A0 는 이름 꼴(`_xAt` 등) 안만 본다 — 시각을 객체 속성(`cur.at` · `cache.ts`)에 두는 캐시도 같은 규칙이고 훑기가 못 본다(11g SH1 정정: `snapMemo` · `sshKeyStore` 를 고쳐 사용처 전부를 덮었다 · 남은 속성 꼴 전수는 단조 시계 도우미가 다음 과제). 손상 상태에서 '파일이 바뀌면 다시 읽음' 만 두는 저장소도 같은 함정 — 읽기 오류는 `READ_RETRY_MS` 간격으로 다시 읽는다(서비스 맵 · 물리서버 폴더).
    시험은 파일 자리에 폴더(EISDIR)로 흉내 내지 말고 `fs.readFileSync` 를 그 파일에 던지게 바꾼다(폴더 방식은 회복 때 stat 이 바뀌어 이 결함을 가린다 · `readErrRecover11c`).
    키를 요청 시작에 **동기로** 만드는 호출부만 `dropSuperseded: true`(계산 중 새 세대가 시작되면 끝난 옛 값을 남기지 않는다) — 앞서 잡은 스냅샷으로
    `await` 뒤에 부르는 호출부(insights fleet-corp 등)는 세대가 뒤집혀 시작해 새 값을 버린다(C단계 재확인 1 — 그래서 기본은 끔).
  · 무거운 판정 · 집계는 **판본(범위 · 관리자)과 무관한 부분을 판본 밖 키로** memo 하고(서비스 인벤토리 `_coreMemo`), 판본 memo 는 세대 축출 + 진행 중 약속 공유,
    계산은 생성기 하나로 동기 판 · 양보 판(`createYielder`)을 같이 쓴다(`servicemap/build.js` — 최장 블록 313~365 → 64~70ms · 총 시간은 같은 수준).
- **prune 스로틀은 기동 첫 틱을 피한다**(v2.453 규칙 — v2.503 에서 `capacity/sampler.js`·`logs/poller.js`
  두 곳의 재발을 수정): `% N === 1` 과 `tick++ % N === 0`(tick 초기값 0)은 **첫 샘플/첫 폴에서 즉시 참**
  이다. 보존기간을 줄이고 재시작하면 첫 틱이 그 차액을 한 번에 지운다. `(++tick % N) === 0` 으로 쓸 것.
- **N+1 을 '전 키 1쿼리' 로 합치기 전에 반드시 재 볼 것**(v2.503 실측): `/tools/capacity-forecast` 의
  DS별 조회를 `historyAll` 형태로 합쳤더니 **2.3배 느렸다**(1,563ms → 3,586ms). `samples_hourly` PK 가
  `(metric,k,h)` 라 키별 조회는 인덱스 선탐색이지만 `WHERE metric=? AND h>=? GROUP BY k,b` 는 파티션
  전체를 훑고 temp b-tree 로 정렬한다. 그래서 memo + `setImmediate` 양보를 택했다. 스키마를 보지 않고
  '합치면 빠르다' 고 단정하지 말 것.
- ⚠ **동시성 풀은 `util/pool.js` 하나다**(v2.575 IMP-08) — `poolSettled`(항목별 성패를 담는다) /
  `poolRun`(첫 rejection 을 그대로 올린다). 예전에는 같은 스캐폴드가 **손으로 23벌**이었고
  항목별 `catch` 유무가 갈려(8 vs 15) **오류 의미가 두 가지**였다. 새 수집기는 둘 중 하나를
  **이름으로 골라** 쓴다. `store.collectPool` 은 `poolSettled` 의 별칭으로 남긴다(불변조건 이름 보존).
- ⚠ **상시 폴링 라우트에는 예외 없이 `memoJson` + `extraKey: scopeKey(...)`**(v2.577 `/top`):
  `/top` 은 `Explore.jsx:59` 가 **15초마다** 부르는데 형제 인벤토리 5종과 달리 캐시가 없어
  **매 요청 VM 배열 5회·호스트 3회를 복사해 정렬**했다. 운영 규모 실측(33 vCenter·6,004 VM)에서
  **콜드/웜 배수 1.0x**(다른 라우트 2.8~5.5x)로 드러났다 — **이 배수가 1.0 이면 캐시가 없는 것이다**.
  수정 후 p50 **14.1ms → 3.0ms**, 동시 20요청 벽시계 28ms.
  · ⚠ **이득의 성격을 과장하지 말 것**: TTL 12초 · 폴링 15초라 **단독 사용자에게는 이득이 없다**.
    이득은 **동시 사용자·탭**과 **버스트**(single-flight 합류)다. 형제 5종과 같은 성질이다.
  · ⚠ `memoJson` 은 값을 **return** 해야 한다 — `res.json()` 을 직접 부르면 캐시가 채워지지 않는다.
  · ⚠ **v3.20.0 `?vcenterIds=a,b,…`(허브 바로가기 복수 선택)** — 해석은 `routes/api/shared.js parseVcenterIds`(고른 법인 Set 은 `vcenterPickOf`) 하나:
    **범위(scope) 교집합이 먼저**(`applyFilters` 순서 — 범위 밖 id 는 섞이지 않는다) · 공백 · 빈 값 · 중복 제거 · id 200자 · 개수 min(등록 수, 200)(앞에서 자른다) ·
    **목록을 보냈는데 남은 것이 없거나 글자가 아니면 0건**(필터 없음이 아니다 — 범위 밖 id 만 보내 전체를 받으면 안 된다) · `vcenterId` 와 함께 오면 `vcenterId` 우선.
    캐시 키는 URL 외에 `extraKey` 에 **정규화한 목록**(`vcenterPickKey` — 정렬 · 중복 제거, 고르지 않음 '-' 와 빈 목록 'v' 를 가른다)과 `scopeKey` 를 함께 넣는다 —
    세대(`generatedAt`)가 바뀌면 전부 새로 계산된다. `/platform/summary` 는 `byVc` = (범위 ∩ 리전) 전체 줄(칩 숫자) · `totals` = 고른 법인의 합(단일 `vcenterId` 도 같은 규칙).
    VM 페이지 커서 지문(`vmPaging VM_FILTER_KEYS`)에도 `vcenterIds` 가 있다. 회귀 `test/hubMultiScope3200.test.js`.

- ⚠ **운영 규모를 재려면 `MOCK_SCALE`**(`mock/generator.js`, v2.577): 이 저장소의 성능 규약은 전부
  **28 vCenter · ~658 호스트 · ~5,850 VM** 을 전제로 쓰였는데 목 데이터는 **11 / 186 / 2,242** 라
  그 규모를 재는 수단이 없었다(v2.576 감사가 "측정은 목 데이터 기준" 을 한계로 적어야 했던 이유).
  `MOCK_SCALE=3` → **33 / 558 / 6,004**. **기본값 1 을 바꾸지 말 것** — 테스트가 vCenter 11개를
  고정하고 데모 화면 수치가 바뀐다. 사본도 `isMockVcenter()` 가 mock 으로 인식해야 한다(엣지 push
  봉인 v2.257 · 빈 인벤토리 판정 v2.560 이 사본에서도 같게 동작하도록).

- ⚠⚠ **SQLite 모듈의 open 은 예외 없이 '진행 중인 시도' 를 공유한다 — 단일 파일이든 파일별 Map 이든**
  (`test/arch2580.test.js` 가 소스 스윕 + fd 실측으로 고정, v2.580 — 사용자 요청 "아키텍처 점검, 버그 수정,
  튜닝" 2차):
  - **결함(BUG-A)**: `_db` 만 보고 `if (_db) return _db; … _db = new DatabaseSync(FILE)` 로 여는 모듈은
    **첫 호출 2건이 겹치면 같은 파일에 핸들이 2개** 열리고, 뒤 핸들이 `_db` 를 덮어 **앞 핸들은 닫히지
    않은 채 버려진다**(fd 누수 + WAL 연결 2개). `storage/db.js` 에 `capacityResets()`·`dailySpans()` 를
    `Promise.all` 로 부르면 `/proc/self/fd` 에 `storage-history.db` **2개**로 재현했다. v2.550 이
    `bmusage/db.js` 에 같은 결함을 기록해 두었는데 형제 모듈 **7곳**(`storage/db.js`·`sanswitch/perfDb.js`·
    `rma/historyDb.js`·`pdu/db.js`·`rma/testResults.js`·`metrics/vmperfDb.js`·`vmseries/db.js`)에
    적용되지 않았다 — 손 grep 은 6곳을 셌고 **7번째는 테스트 스윕이 잡았다**(v2.579 풀 사본과 같은 교훈).
  - **규칙**: 단일 파일 모듈은 `_opening` 프라미스를 공유하고(`if (_opening) return _opening;`),
    파일별 Map 모듈(`getVmperfDb(vcenterId)` 류)은 **파일 키의 `opening` Map** 을 둔다. `_tried`/
    `'unavailable'` 은 성패가 확정된 뒤에만 세운다(v2.550 규약). 새 DB 모듈은 이 둘 중 하나다 — 스윕이
    `await import('node:sqlite')` 를 쓰면서 핸들을 보관하는 모듈 전부를 검사한다.
  - **BUG-B**: `ping/store.js loadRaw()` 가 파싱 실패를 **조용히 빈 목록**으로 넘겼다 — 다음 저장이 온전했던
    `ping-targets.json` 을 빈 목록으로 덮어써 핑 대상 전량 유실. server/CLAUDE.md '로드 catch 의 조용한
    빈값 반환 금지' 의 누락 지점이고 `preserveCorrupt` + `console.warn` 으로 고쳤다. **비밀이 없는 설정
    파일도 이 규칙의 대상이다** — 유실되는 것이 자격증명이 아니라도 사용자가 손으로 등록한 것이면 같다.
  - ⚠⚠ **TUNE-B/C — '세대 키 + 개수 상한' 캐시는 세대가 바뀌면 옛 세대를 버려야 한다.** 키가
    `${snap.generatedAt}|…` 인 캐시를 '최근 N개' 로만 지키면, 스냅샷이 30초마다 바뀌는 이 서버에서 **다시
    히트할 수 없는 옛 세대 항목이 N개가 찰 때까지 상주**한다. `ipam/ledger.js`(`_ipamCache`·`_sheetCache` —
    `store.js` 가 매 폴링마다 부른다)와 `util/snapCache.js`(`memoJson` 응답 캐시 42 엔드포인트)가 그랬다.
    **힙 스냅샷 2장(4.7분)의 retainer 집계로 확정**했다 — 살아 있는 힙 156→219MB 의 대부분이
    `_ipamCache > Map.table > Object.rows` 아래였고, 힙 상한 160MB 서버는 9분 만에 OOM 이었다.
    v2.503 이 snapCache 에 적어 둔 *"값은 스냅샷이 넘어가면 교체되므로 메모리는 1세대분"* 은 **틀린
    전제**였다 — 주석이 근거를 대신하면 안 된다. 지금은 새 키를 넣을 때 세대(첫 조각)가 다른 항목을
    버린다(같은 세대의 다중 scope 는 유지 · 진행 중 promise 는 보호 · N 은 백스톱). **새 캐시를 만들 때
    '세대가 바뀌면 무엇이 지워지는가' 를 먼저 답할 것** — 답이 '상한에 밀릴 때' 면 이 결함이다.
    · ⚠ RSS 만 보고 '누수' 라 적지 말 것 — 판정은 **힙 상한 대조(OOM 여부) → 힙 스냅샷 retainer** 순서다.
      v2.579 의 'RSS 183/227MB' 2점 측정은 이 성장을 볼 수 없었다(시계열이어야 보인다).
    · `--heapsnapshot-signal` 은 **실제 node PID** 에 보내야 한다 — `cd … && node … &` 의 `$!` 는
      서브셸이라 신호가 셸을 죽인다(v2.580 에 실제로 겪었다).
  - **튜닝**: `Settings.jsx` 가 큰 패널 12개를 `lazy()` 로 떼어 `Settings-*.js` 청크 **605KB/159KB gz →
    250KB/74.7KB gz**. `SUB` 표·키·URL(`#/settings/<k>`)은 그대로다. 새 설정 패널을 추가할 때 정적
    import 로 되돌리지 말 것(청크가 다시 자란다). Suspense 폴백은 공용 `Loading` 하나다.
  - **BUG-C(기존 결함, A/B 확정)**: 설정 › GPU 게스트 수집 필터 행(**166px**)·업그레이드 버튼 행(**83px**)이
    400px 에서 넘쳤다 — 한 줄 고정 flex 에 `flexWrap:'wrap'`. **버튼·필터를 한 줄에 여러 개 두는 flex 행은
    `flexWrap` 을 기본으로** 둘 것(v2.576 그리드 `min-width:0` 규약과 같은 계열 — 수치로는 400px 에서만 보인다).
  - ⚠ **웹 그래프 스크립트는 `export … from` 재수출 edge 를 보지 못한다** — '고아 후보' 2건
    (`components/EntityDetail.jsx`·`views/tools/IpamCore.jsx`)은 재수출로 쓰이는 **정상 모듈**이다.
    팬인 0 을 죽은 코드로 단정하지 말고 grep 으로 재수출을 먼저 볼 것.

- ⚠⚠ **런타임 계측 훅으로 잰다 — 'SQL 실행 계획 전수'·'동기 fs 호출 지점별 빈도' 는 grep 으로 안 보인다**
  (v2.581 — 사용자 요청 "아키텍처 점검, 버그 수정, 튜닝" 3차. 회귀는 `test/arch2581.test.js`):
  - **방법**: `node --import <훅> src/index.js` 로 `DatabaseSync.prototype.prepare` 와 `fs.*Sync` 를 가로챈다
    (SQL 마다 `EXPLAIN QUERY PLAN` 1회 · 호출 지점은 스택의 `src/` 첫 프레임). ⚠ 세 함정을 실제로 밟았다:
    ① `import { readFileSync } from 'node:fs'` 이름 바인딩은 `module.syncBuiltinESMExports()` 없이는 패치되지
    않는다 ② IPAM 쓰기 워커가 `--import` 를 물려받아 **같은 덤프 파일을 덮었다**(스레드·PID 별 파일명)
    ③ **누적 카운트로 판정하지 말 것** — '839회/분 readFileSync' 는 기동 CJS 로딩이었다. 60초 창 두 덤프의
    **차분**으로 본다.
  - **TUNE-D — `VMPERF_MAX_OPEN_DB` 기본 8 → 48**: `metrics/vmperfDb.js` 는 vCenter 마다 파일 하나인데 상한 8
    이라 33 vCenter 에서 매 샘플 주기 LRU 스래싱(`openFile` **68회/분** → 수정 후 0). v2.503 snapCache 의
    '상한은 vCenter 수보다 커야 한다' 와 같은 판단이고 테스트가 하한 ≥36 을 고정한다. **파일별 핸들 캐시를
    새로 만들면 상한을 vCenter 수(28 · 30+ 예정)로 계산해 정할 것** — `vmseries/db.js` 는 같은 상한(8)이지만
    opt-in 수집이라 이번엔 두었다(켜는 현장이 생기면 같은 결함이다).
  - **TUNE-E — `config.currentVersion()` 메모**: 부를 때마다 `package.json` 을 읽고 있었다(19회/분). 버전은
    프로세스 수명 동안 불변이다(업그레이드 = 재시작).
  - **BUG-D — storage push 0대 무음 조기 반환**(v2.548 이 "아직 남아 있다" 고 적어 둔 것): `statusOnly` 본문을
    보내고 중앙 `saveEdgeStorageStatus` 는 **장비 목록을 건드리지 않는다** — 빈 목록으로 덮으면 엣지 재시작
    직후 한 주기 동안 중앙 화면이 빈다. 화면(`storageListText.edgeReportNotes`)은 사유별로 조치를 나눈다
    (위임 0대 = 정상 / 위임 N대인데 스냅샷 없음 = 엣지 로그 / 등록부 못 읽음). **CLAUDE.md 에 '남아 있다' 고
    적은 결함은 다음 점검 회차의 첫 후보다** — 이 건은 33개 릴리스 동안 문서 안에만 있었다.
  - **BUG-E — `chunkedPrune2453.test.js:48` 플래키 원인 확정**: 프로브가 `setInterval(fn, 0)`(하한 **1ms**)인데
    30청크 setImmediate 루프는 워밍업 시 **0.06ms** 에 끝난다 → 단독 300회 중 269회 실패, 하니스(콜드 ~2ms)
    에서는 20회 0실패. **양보 여부를 벽시계 타이머로 재지 말 것** — 양보 수단(setImmediate)과 같은 큐에 자기를
    다시 거는 프로브가 결정적이다(300회 0실패 · 청크마다 1회).

- ⚠⚠ **파일 스토어 규약은 넷이 같이 있어야 한다 — 원자 쓰기 · 손상 보존 · 종료 flush · 날짜 코어 하나**
  (v2.582 — 사용자 요청 "아키텍처 점검, 버그 수정, 튜닝 진행해서 각각 5개씩". 회귀는 `test/arch2582.test.js` 14건,
  상세는 `docs/AUDIT-2026-09-23d.md`):
  - **손상 보존(`preserveCorrupt`)은 자격증명 스토어만의 규칙이 아니다.** v2.580 이 `ping/store.js` 한 곳을 고쳤는데
    같은 클래스가 **13곳** 더 있었다(IPAM 주석·override·범위·정책·설정 · 데이터센터 · fleet 태그/귀속 · vCenter 순서 ·
    프로비저닝 저장 · SAN 오류 **기준선** · 알림·전력·로그·업그레이드·파트장애·bmusage 설정). 사용자가 손으로 등록한
    값이면 비밀이 아니어도 대상이다. 스윕 테스트가 `JSON.parse(fs.readFileSync` + `atomicWriteFileSync` 를 둘 다
    쓰는 모듈 전부를 검사한다 — **캐시 성격이면 allowlist 에 사유와 함께** 적는다(조용한 예외 금지).
    정정(결정 56~75 G2): **읽기 오류(EACCES · EIO · EISDIR · EMFILE)는 손상이 아니다** — 원본을 옮기지 않는다. 새 저장소는 공용 로더 `util/jsonFileLoad.js`(넷 판정 · 30초 재읽기 · 오류 중 쓰기 409)로 읽는다(회귀 `decideG2`).
  - **디바운스 저장은 `util/exitFlush.js` 에 동기 flush 를 등록한다**(`registerExitFlush(name, fn)`). v2.447 이
    fleet·scanStore 두 곳에 각자 exit 훅을 넣은 뒤 디바운스 저장이 9곳으로 늘었는데 훅은 그 둘뿐이었다 — 업그레이드
    재시작마다 마지막 3~10초 창(로그인 실패 이력 포함)을 잃었다. **자체 `process.on('exit'|'SIGTERM')` 을 만들지
    말 것**(스윕이 금지) — 종료 결정은 index.js gracefulExit 하나이고 `exit` 훅 하나로 flush 는 보장된다.
  - **날짜 경계 코어는 `util/dayKey.js` 하나다**(`PORTAL_TZ_OFFSET_MIN`, 옛 이름 3종 호환, **0=UTC 허용**).
    세 벌이던 `DAY_OFFSET_MIN` 중 둘은 `|| 540` 이라 0 을 조용히 540 으로 되돌렸다. 파일명·만료일은
    `todayStamp()/dayKey()`(서버) · `dayStamp()`(웹 — 브라우저 로컬)이고 `new Date().toISOString().slice(0,10)`
    (UTC 날짜)은 양쪽 스윕이 금지한다 — KST 00~09시에 어제 날짜가 된다(이 회차의 작업 시각 09:04 KST = 00:04 UTC 가
    곧 재현). 스케줄 판정(일일 보고)도 `localClock()` 이지 `getHours()` 가 아니다 — 패키지 unit 은 TZ 를 지정하지
    않으므로 서버 프로세스 TZ 는 신뢰할 수 없다.
  - ⚠ **`toMs(null)` 은 NaN 이다** — `Number(null) === 0` 함정(v2.525 규약)을 이 코어의 첫 판에서 또 밟았고 자체
    테스트가 잡았다(`dayKey(null)` 이 `1970-01-01` 을 돌려주고 있었다).
  - **위임 워커의 '표 등재' 와 '실패 기록' 은 다른 일이다**: `agent/idracScanWorker.js` 는 `edgelog/spec.js` 에
    있었지만 중앙 403·시한을 `return null` 로 삼켜 상태에 아무것도 남지 않았다(v2.574 가 형제 3개를 고칠 때 표에
    있다는 이유로 빠졌다). 새 워커는 `lastPollError{kind,detail,streak}` 처럼 **실패를 상태에 싣는지**로 판정할 것.
  - **형제 도구의 규약 비대칭은 결함이다**: 스토리지 '전체 새로고침' 이 SAN 스위치(v2.516)와 달리 엣지 재수집 요청을
    등록하지 않았다 — CLAUDE.md 에 '별건' 이라 적힌 채 66개 릴리스를 갔다. **문서에 '별건'·'남아 있다' 고 적은 것은
    다음 점검의 첫 후보다**(v2.581 BUG-D 와 같은 교훈).
  - **`perfCounterMap()` 은 `<level>` 도 읽는다**(`perfCounterLevels()`, 별도 맵 — 기존 `.get()` 호출부 6곳
    호환). 축소 근거 리포트의 '표본 없음' 사유는 **그 vCenter 가 답한 레벨**을 말한다. 같은 파일 안에서 주석이
    "전부 레벨 1" 과 "mem.active 는 레벨 2" 로 **자기모순**이던 것을 정정했다 — 주석에 레벨 숫자를 박지 말 것.
  - **튜닝 실측**: `/tools/ipam` 은 운영 규모 **5.3MB** 응답을 요청마다 재직렬화·SHA-1·gzip(in-process p50 **71ms**,
    다른 폴링 라우트 ≤1ms) 했다 → `memoJson`(**범위 + 원장 리비전 `ipamRevKey()`** 키 — 후자가 없으면 주석 저장
    직후 TTL 동안 옛 응답). IPMS 검색은 검색어마다 그 전량을 받았다 → 서버 `?q=&limit=`. `vmseries/db.js` 핸들
    상한 8·하드캡 32 는 v2.581 TUNE-D 와 같은 구조라 48·256 으로. **엣지→중앙 단주기 폴링 5종 합산 약 29 req/s
    (28곳)** 는 수치만 기록했다 — 기본값을 늘리면 위임 작업 반응이 늦어지므로 사용자 결정 사항.
  - ⚠ **작업 현황 표의 시각은 `TZ=Asia/Seoul date` 출력만 쓴다.** 이 회차에서 시계를 읽지 않은 추정 시각(09:38)을
    적었다가 사용자 지적(실제 09:04)으로 정정했다 — 추정으로 메우지 말 것.

- ⚠⚠ **v2.617 — 운영 중앙이 기동 약 5분 뒤 멈춘 사건(2026-09-26). 원인은 확정하지 못했고, 다음 재발 때 원인이 남게 했다**
  (사용자 캡처: active · 07:37:58 이후 로그 0줄 · 한 코어 100% · RSS 5.1→5.3GB/수 초 · 브라우저 ERR_CONNECTION_TIMED_OUT.
  회귀 `server/test/stallWatch2617.test.js` + 웹 `views/audit2617.test.js`(v2.747 에 version_5/ 에서 옮김)):
  - **코드 조사 결과(에이전트 2회)**: 영길이 매치 `while(re.exec)` 13곳 전부 안전 · 로그 분석 탭 최악 25ms · 5분 무렵 발화하는
    기본 타이머 없음 → **무한 루프 후보 0**. 가장 유력한 것은 **V8 힙 한계 근처의 GC 헛돎**(추정). 마지막 로그가 gpu-guest 였던 것은
    그 폴러가 자주 찍어서일 뿐 증거가 아니다. **'마지막 로그 줄 = 원인' 으로 단정하지 말 것.**
  - **멈춤 감시(`perf/stallWatch.js`)**: 워커 스레드가 공유 버퍼의 박동을 보고 멈추면 **`fs.writeSync(2)`** 로 직접 쓴다(console 은
    메인 경유라 멈춘 동안 못 나간다) + `inspector.Session.connectToMainThread()` 로 **메인 스택 자동 채취**(포트를 열지 않는다).
    ⚠ 박동 간격은 경계보다 짧아야 한다(같거나 길면 거짓 멈춤 — 자체 테스트가 잡았다) · 워커 eval 코드는 `process.getBuiltinModule`
    (부모가 ESM 입력 모드면 `require` 가 없다 — 자체 테스트가 잡았다). 엣지 로그 표에는 넣지 않았다(폴러 판정과 뜻이 다름 —
    edgeSweep `EXCLUDED` 에 사유) · 서비스 점검에 전용 행.
  - **힙 순간치 줄이기**: 엣지 pull `poolRun`(기본 4, 예전 `Promise.all` 무제한) · 큰 본문 동시 해석 상한(`bigJsonGate` 6건·96MB →
    503 + Retry-After, 진행 0건이면 한도보다 큰 단일 본문도 받는다) · 스냅샷 교체 때 **모든 이름**의 옛 세대 응답 캐시 제거
    (`snapCacheSweep` — v2.580 은 같은 이름에 새 키가 올 때만 지웠다) · 시작 백업 10분 뒤 · 위임 인벤토리 저장 30초 디바운스 ·
    링 버퍼 줄 8KB(평탄화 — slice 만 하면 SlicedString 이 원문을 붙잡는다).
  - **재발하면**: `journalctl -u vmware-portal | grep stallwatch` 가 멈춘 함수를 말한다. 스택이 없으면 GC 쪽이다 — 그때 다음 후보는
    에이전트 보고의 나머지(엣지별 상주 저장소 상한 16MB/엣지 · svcmon 행 상한 · 엣지 설정 사본 32MB/엣지)다.
  - **비활성(disabled) vCenter 는 '연결 불가'·'첫 수집 중' 이 아니다** — `/health`·전역 롤업에 `vcentersDisabled`. 헤더·개요·V4·관제
    콘솔·V5 가 모두 분모에서 뺐다(V5 결함이 기존 화면 4곳에도 있었다 — 형제 비대칭).
  - ⚠ 정직 기록: 코드 리뷰가 찾은 'V5 사이트 클릭' 결함은 **현재 V5 화면에 selectSite 를 부르는 곳이 없어** 드러나지 않았다(방어적 수정).
- ⚠⚠ **v2.693 — 운영 멈춤(2026-10-04 · 이벤트 루프 701초 정지 → 엣지 pull 정지) 대응. 요청 경로의 큰 집계 SQL 은 '장비 × 시간 조각 + 양보 + 한 번에 하나'**
  (`sanswitch/perfDb.js bucketAgg`·`sliceBounds`·`heavyQuery` + `collector/puller.js` 주기 상한 + `health/services.js` + `idracTrend.js pullStaleOf` + 웹 `idracStateBanner`.
  회귀 `server/test/stall2693.test.js` 7건 — 변이 5/5 · 웹 `idracTrendText.test.js` v2.693 절):
  · 원인은 확정하지 못했다(스택 없음 = 네이티브 동기 호출 추정, 직전 멈춤 19초·15초가 SAN 사용량 조회). SAN 조회는 법인 전 스위치 × 전 포트 × 최대 366일을 한 문장으로
    GROUP BY 했다. 지금은 장비마다·버킷 정배수 6시간 조각마다 묻고 `createYielder` 로 양보한다 — 조각을 버킷 경계에 맞추므로 결과는 예전 한 문장과 **같다**(테스트 대조).
    합성 2,200만 행 실측: 30일 조회 최장 멈춤 **21.0초 → 50ms**, 총 21.0초 → 8.9초. ⚠ 조각 경계를 버킷 정배수에서 떼면 한 그룹이 두 조각에 나뉘어 AVG 가 틀린다(변이 M4).
  · 같은 조회는 합류, 다른 조회는 직렬(`_chain`), 결과 20초 기억(`SANSW_PERF_QUERY_TTL_MS`) · **쓰기(import·save·prune)는 기억을 버린다**(`invalidatePerfQueries` — 세대 번호로 진행 중 결과도 다시 기억하지 않는다).
    ⚠ v2.728 정정: 기억은 수집 주기만큼이고 **쓰기는 기억을 버리지 않는다**(5분마다 오는 엣지 push 가 매번 버렸다) · 줄은 둘(multi/single) · 진행 중 조회는 비우지 않는다 — 위 v2.728 SAN 항목.
  · ⚠⚠ **재진입 가드는 '끝나지 않는 주기' 를 영원히 붙잡을 수 있다** — pull 주기에 상한(`pullCycleMaxMs`, 기본 max(주기×3, 5분), env `COLLECTOR_PULL_CYCLE_MAX_MS`). 넘긴 주기는 abort 하고
    가드를 풀어 새 주기를 시작한다(가드는 주기 번호 — 늦게 끝난 옛 주기가 새 가드를 풀지 않는다). 버린 주기가 붙잡은 수집 서버(`cycleBusy`)는 새 주기가 건너뛰고, 그것도 상한×2 를 넘기면 놓아준다.
    **새 폴러의 재진입 가드도 같은 질문을 할 것: '이 주기가 영원히 끝나지 않으면 무엇이 멈추는가'.** 상태는 `pullerStatus()`.
    ⚠ 상한의 경과는 **단조 시계(`performance.now()`)** 로 잰다 — 벽시계면 앞으로 튐에 도는 주기를 겹쳐 띄우고 뒤로 가면 걸린 주기를 역행 폭만큼 더 붙잡는다. '역행이면 기준을 지금으로 당김' 도
    역행 뒤 바로잡힘에 도는 주기의 가드를 놓는다(반증 11h N1 — svcstatus 재현 · 고침). 수집 pull · 서버 성능 폴러는 아직 벽시계다(시험이 `_ageCycleForTest` 로 고정 — 단조 시계 도우미 과제).
  · 서비스 점검 '원격 수집기' 는 개수가 아니라 `pullerHealth` 로 판정 · iDRAC 배너는 상태 'ok' 라도 정상 pull 이 max(주기×3, 5분)를 넘기면 `pullStale` → '중앙이 pull 하지 못한다'.

- **(8a단계) 용량 소진 예측 — 요청 경로에서 함대 90일을 읽지 않는다**(`bmusage/capacity.js`): 함대 표 · 보드 KPI · 알림 규칙은 **수집 노드가 하루 1회**(포탈 날 01:10 뒤 첫 틱 — 기다리지 않는다 · 진행 중이면 그 프라미스 공유)
  미리 계산한 `bm-capacity.json`(원자 쓰기 · 손상 보존 · 결과 행만 · 상한 20,000) 을 읽는다. 계산은 서버마다 `usage_mount_daily` · `usage_daily` **키 점 조회**(PK 인덱스) + `createYielder(15)` —
  1,000대 × 90일을 한 문장으로 읽지 않는다. 서버 1대 상세만 요청 때 계산(31일 · 두 문장). 정비 창 판정 · 계수 상태(`maintenance-stats.json`)는 주기 끝 한 번 쓴다.
  xfs 판별은 `db.latestTuningRows`(key · tuning_json 두 열 · 키 순 200행 조각 + 양보 — `SELECT *` 를 JSON 열까지 한 번에 동기로 읽지 않는다: 8a 반증 의심 항목).
- ⚠⚠ **(8a 반증 F6) 정비 창 요청 경로 — 발생을 400일 전부 세지 않는다**(`maint/judge.js windowStatus` · `routes/api/bmMaint.js` · `maint/deploy.js` · `maint/store.js pruneOld`):
  다음 · 지난 발생은 **지금에서 바깥으로 조각 탐색**(3일부터 두 배 · 64일 상한 · 만료에서 멈춤) · 목록은 행 사이 `createYielder(15)`(시험이 횟수를 센다) · 배포 현황은 창 상태를 한 번 세고 엣지마다 다시 쓴다 ·
  쓰기 때 정리(`pruneOld`)는 가벼운 판정만(묘비 = 지운 시각 · 일회 = 유효 끝(창 판 id:rev 로 기억) · 반복 = 만료 시각). 같은 기계 실측(엣지 28 · `rv8a/r7` 재현 스크립트):
  창 56 목록 10,853ms 한 덩어리 → 67ms(최장 정지 29ms) · 창 200 목록 38,192ms → 182ms(26ms) · 엣지 인출 응답 1,316ms → 71ms(16ms) · 만들기 1,337ms → 2ms. 매일 반복 창 windowStatus 7.5~8.3ms → 1.0~1.2ms.
- **(8b단계) 프로세스 Top-N · 저활용 · 전력/온도 — 요청 경로에서 함대를 다시 읽지 않는다**(`bmusage/{topStore,idle,powerAgg}.js`):
  - Top-N 5분 표본은 monthStore 의 **날 파일 가족 `top`**(보존 7일 = **파일 삭제만** — 경계 청크 없음: 청크가 ‘같음’ 머리의 기준 행을 먼저 지웠다(반증 F3) · `periodRange` 의 day 기간) · comm 시간 집계는 월 파일 `toph`(90일 · `hour` 단독 인덱스 · 경계 청크) — 보존은 기존 pruneTick 스로틀 안 ·
    적재는 파일마다 트랜잭션 1회(안에 await 없음) · 쓰기 직렬(`_chain`) · 머리는 INSERT OR IGNORE(같은 ts 두 번 = 하나) · 시간 집계는 upsert 누적(스칼라 MAX — 집계 함수 아님) · 서버 · 시간당 comm 24행(넘치면 ‘(기타)’).
    ‘변화 있을 때만’(기준 bmusage/topStore.js 머리말) — 데모 합성 값 실측: 1,000대 연속 주기 전체 저장 5~6%(첫 주기 100%) · 2대 24시간(하루 주기 변화 포함) 45% · 1,000대 한 주기 적재 52~88ms(최장 정지 27~65ms) · 실장비 비율은 미측정(저장 크기는 실측 뒤 보존 조정).
    ⚠ 반증 F2: 데모는 시작 시각이 고정이라 가렸다 — 실장비 셸에서 메모리 상위 시작 시각(uptime − etimes)이 ±1초 흔들려 정확 일치 비교면 거의 매 주기 전체 저장(1,000대 × 1시간 14.7MB vs 2.9MB 실측) →
    시작 시각은 **±2초 하나**(`sameProcStart` — 같음 · 지속 · PID 재사용 공용). 기준(`_base`)은 **적재 COMMIT 성공 뒤에만**(실패 주기를 기준으로 삼아 빈 기준을 가리키지 않게 · 묶음 안 기준이 못 들어가면 뒤 ‘같음’ 은 전체로).
    시간당 comm 24행 상한은 인메모리 집합이 없으면 파일의 기존 comm 으로 채운다(서버 · 시간당 SELECT 1회 — 재시작 · 자동 업그레이드 뒤에도 — F4).
  - 저활용은 **수집 노드 하루 1회**(01:20 뒤 첫 틱 · 진행 중 공유 · 서버 사이 시간 기준 양보) · 결과 파일 `bm-idle.json`(원자 쓰기 · 손상 보존) — 요청 경로는 그 결과 + 봉투만.
  - 전력 · 온도는 요청 시 계산이지만 **함대 원천 모으기 하나를 60초 공유**(진행 중이면 같은 프라미스 — 동시 요청이 서버 × 시간 롤업 조회를 두 번 하지 않게) · 서버 사이 `createYielder` ·
    월 누적은 **끝난 날 Wh 를 캐시**(값이 있는 날만 · 6시간 뒤 다시 읽는다 — 늦게 채워지는 롤업 · 의심 S2 · 40일 넘은 날은 버린다 · 빈 날은 이어진 묶음마다 한 번만 조회) — 요청마다 한 달을 다시 읽지 않는다. 범위 거르기 · 합하기는 그 뒤(순수 · 가볍다).
- ⚠⚠ **(8b 반증 F1 — 8b 이전부터) SSH exec 하나 안 timeout 합 + 여유 ≤ 그 exec 시한**: 주 명령(`osSsh.linuxCommand`)은 exec 시한 30초 하나라 안 구획 timeout 합이 그보다 크면 시한에 걸려 sshExec 가 출력을 버리고 **그 주기 전 구획**을 잃는다
  (예전 34초 — needs-restarting 8 + dnf 8). 이제 needs-restarting ↔ dnf 한 주기 하나 · 각 6초 → 24초 + 여유 `CMD_INNER_MARGIN_MS` 6초 ≤ 30초 · Top-N 은 같은 세션 별도 exec(`topCommand` · `TOP_EXEC_TIMEOUT_MS` 20초 ≥ 안 합 15 + 5 · 남은 예산과 작은 쪽 · 실패 격리).
  새 구획 · 새 exec 를 더할 때 **`server/test/bmTop8bBudget.test.js` 의 기계 산수**(명령 문자열에서 `timeout N` · `sleep N` 을 뽑아 합)가 깨지지 않게 할 것. 셸 함수(7a 로그의 `rdf`) 안 timeout 은 **호출 수만큼** 센다(`worstOf`). 7a 로그 exec 도 같은 결함이었다(46초 · rdf 호출 4번까지 61초 > 30초 — 시한이면 그 주기 로그 구획 전체와 커서 전진을 잃었다) → journalctl 6 ×2 · dmesg 3 · systemctl 한 번 3 · find 1 × rdf 4 = 22초 + 여유 `LOG_INNER_MARGIN_MS` 8초 ≤ 30초(로그는 증분 — 덜 읽어도 커서가 본 데까지 넘어가 다음 주기가 이어 읽는다).

- ⚠⚠ **(점검 반복 5회차) 베어메탈 사용률 — 주기 · 요청 경로가 붙잡거나 한 덩어리로 도는 것 넷**(회귀 `server/test/bmUsageLoop5.test.js` · 상세 · 실측 표는 `idrac-server.md` 5회차 절):
  · **알림 발송을 주기 안에서 기다리지 않는다**(`bmusage/notify.js` — D2): 순차 await 였던 다섯 지표 알림을 형제 성능 알림 규칙과 같은 대기열(`alerts.enqueueNotify` — 채널별 레인 · 상한)로.
    응답 없는 웹훅 하나가 주기 재진입 가드(`_running`)를 붙잡았다(3건 91.5초). 결과는 끝난 뒤 `deliveryOutcome` 으로 세고 실패는 `retryDelayMs` 로 다시 보낸다(D3 — 같은 함수 · 복제 금지) ·
    상태 고치기는 직렬 큐(`withState`). **주기 상한(abort)은 넣지 않았다**(검토): D2 뒤 주기 안 await 는 로컬 작업(분류 · DB · 판정 · 대기열 넣기)과 장비 시한(`withDeadline`)에 묶인 수집뿐이고,
    abort 로 가드를 풀면 남은 옛 주기가 공유 상태(`_prev` 누적 카운터 · `_detail`)를 새 주기와 같이 고친다 — 새 await 를 넣을 때 ‘이 주기가 영원히 끝나지 않으면’ 을 다시 물을 것.
  · **판정기는 같은 시각 · 같은 창의 발생을 한 번만 센다**(`maint/runtime.maintJudge` 메모 → `judge.maintStateFor` occOf — D4): 창의 발생은 대상과 무관한데 대상 1,000대 × 창 90개가 같은 발생을 다시 셌다.
    폴러 전수 판정은 한 시각(tM) + 대상 사이 `createYielder(15)`. 메모는 최근 한 시각만(시각이 바뀌면 비운다).
  · **요청 경로 서버 루프 양보**(D5): `edgePull.perfForRows`(주 조회 · /onboard/missing · 봉투) · /profiles 함대 항목 · `opsView.fleetProfileViewAsync`(같은 누적기 — 결과 같음).
  · **작업 로그 간격 묶음 쓰기**(`util/activityLog.js` — I1 · 공용: storage · sanswitch(둘) · horizon · curuser · bmusage): 직전 쓰기에서 1초(`ACTIVITY_WRITE_GAP_MS`)가 지났으면 곧바로(앞 경계 —
    따로 떨어진 기록은 예전처럼), 그 안이면 메모리에 두었다가 간격 끝에 한 번(뒤 경계 타이머 · unref). 조회 · 초기화 · 종료 flush 는 대기분을 먼저 쓴다(즉시 읽기 · 순서 그대로).
    강제 종료 때 잃을 수 있는 것은 마지막 간격 안의 기록뿐(재생성 가능한 캐시). LIFE-03 의 ‘같은 틱 묶기’ 는 ‘같은 간격 묶기’ 로 넓어졌다(audit2621d 정정).
- **(v2.976) 집중 모니터링 기록 · 조회**(`server/src/focusmon/{codec,db,recorder,query}.js`):
  - 서버 하나의 1분을 한 행으로(열 단위 varint + deflateRaw · 실측 약 8KB/분/서버 · 20대 1분 쓰기 중앙값 0.37ms — `docs/design/focus-mon/bench`). 2초 표본을 행으로 쓰지 않는다.
  - 정리는 `minute` 단독 인덱스 rowid 조각(`PRUNE_CHUNK` — 실행 계획 테스트) · 용량 상한이면 가장 오래된 분부터 · 디스크 여유가 모자라면 기록만 멈춘다.
  - 최근 31분은 메모리 묶음, 그 앞은 DB + LRU · 요청 경로의 큰 조회는 `createYielder` 로 양보 · 큰 배열은 `pushAll`.
  - 차트 칸 폭은 표본 간격의 1.5배 이상(`bucketize`) — 칸 폭이 주기 이하이면 빈 칸이 생겨 선이 끊긴다(1분 150칸은 2초 주기에서 대부분 비었다).
- **긴급중단 — 새 폴러는 둘 중 하나를 본다**(164 · 165회차 — 연결 수 · 실제 `store.refresh` 로 확인): 긴급중단(`security/emergencyStop.js` · 2인 승인)은 '수집 정지' 를 약속한다.
  - **vCenter 로 나가는 폴러**는 실행 진입에서 `isStopped()` 면 멈춘다(수동 실행 포함 — 주 폴러 '지금 수집' 과 같다): 로그 · 실시간 성능(vmseries) · 게스트 디스크 · Veeam 계정 이벤트(164). 주 폴러 · iDRAC · GPU · Horizon · 현재 사용자는 예전부터.
  - **스냅샷(`store.get()`)을 기록 · 적재하는 폴러**는 `metrics/sampler.js snapshotFrozenByStop(snap)` 이면 보류한다 — 긴급중단 중 **+ 푼 뒤 다음 병합 전**(스냅샷은 그때까지 중단 전 값이다 · vCenter 상태는 'connected' 그대로라 `unreadVcenterReasons` 가 거르지 않는다).
    판정은 `samplingUnreadReasons` 하나(사본 금지): 지표 샘플러 · `/metrics` · 스냅샷 이력(snaphist) · VM 수량(vmtrack). 보류는 실패(warn)가 아니고, 병합 뒤 늦게 채운다.
  - **상태 표지**: 멈춘 실행은 상태 · `lastRun` · `lastResult` 에 `emergencyStop: true` 를 남기고 `health/services.js pollerCheck` 가 '활성' · '주의' 대신 '긴급중단으로 멈춤 — 의도한 정지' 로 보인다.
    표지를 '다음 실제 실행이 지운다' 로만 두지 말 것 — 주기가 길거나 꺼진 폴러는 해제 뒤에도 남는다(165: 게스트 디스크 → 상태를 읽을 때 `isStopped()` 가 풀렸으면 지운다).
  - 화면은 긴급중단으로 건너뛴 것을 '수집 꺼짐' · '0건 수집' 으로 말하지 않는다(`VcenterLogs.jsx`).
  - 남은 결정(구현 안 함): 알림 재발송 · vCenter 밖 장비 수집(문구 '모든 수집 정지' 와 실제 범위 불일치) · 게스트 명령 수집 · 예약 작업 — `docs/rules/audits.md` '163~165회차'. 회귀 `decide164` · `rebut165`.
- **작업 로그 묶음 쓰기의 간격은 쓰기가 끝난 시각부터**(v3.34.2 — v3.34.1 릴리스 실행 실패의 원인): `util/activityLog.js` 가 마지막 쓰기 시각을 쓰기 시작 때 찍으면 쓰기가 간격보다 오래 걸리는 디스크에서 기록마다 전량을 다시 쓴다(묶음이 꺼진다).
  간격 · 디바운스를 재는 새 코드도 '끝난 시각' 기준으로. 시험은 느린 디스크를 주입해 판정한다(`activityLogSlowWrite3342` — 고정 대기 · 짧은 간격에 기대는 시험은 느린 러너에서 갈린다).
- **v3.80 — 이벤트 루프 멈춤 프로파일 확정분**(2026-12-04 · 기준 '기동(listen) 뒤 200ms 넘는 멈춤 0' · 데모와 운영 경로 모두 · **실제 릴리스 v3.81.0** — 코드 · 시험 표지는 v3.80(`…3800`) 그대로: main 이 v3.80.0(실제 OS · VM 성격 수동 지정)을 먼저 내 번호만 올렸다): 기동 직후 1.55초 멈춤을 프로파일로 확정하고, 이어 나온 멈춤을 같은 방법으로 하나씩 귀속해 고쳤다.
  - **재는 법**: `--require` 훅으로 이벤트 루프 간격(멈춤 시각 · 길이 · listen 시각)을 남기고, CPU 프로파일러를 의심 시각 직전에 켜서 스택으로 귀속한다. 프로파일러를 켜는 순간 자체가 멈춤을 만든다(그 시각은 빼고 읽는다) ·
    strace 는 시간을 부풀린다(fsync 위치 확인용으로만) · **측정 중 다른 시험을 돌리지 말 것**(같은 CPU 를 나눠 354초 가짜 멈춤이 섞인 실례). 판정은 7분 실행 1회 단위로 한다.
  - **WAL 자동 체크포인트는 주 스레드 COMMIT 안에서 fsync 한다**(기동 15.6초 784ms · bmstor 이력 쓰기 120ms): `util/walCheckpointer.js` 워커 스레드가 `PASSIVE` 체크포인트를 하고, 주 연결은 **등록을 워커에 보내는 순간** `wal_autocheckpoint=0`(3차 정정 — 처음 판은 답(ack)을 기다렸다 · 아래 '등록은 보내는 순간').
    워커가 죽음 · 박동 끊김 · 실패만 이어짐(stallMs 넘게) 중 하나면 모든 주 연결을 1,000 으로 되돌린다(WAL 이 끝없이 자라지 않게). 켜는 곳은 **수명 중 지우지 않는 파일만** `openSqlite(db, { walWorker: true })` —
    허용 목록을 시험이 고정한다(기간 파일 monthStore 는 아니다). ⚠ `worker.unref()` 는 'message' 리스너를 붙인 **뒤**에 — 리스너가 포트를 다시 ref 해 프로세스가 끝나지 않는다(시험 파일이 시한까지 멈춘 실례).
    워커 파일은 import 만 하면 아무것도 하지 않는다(공용 유틸 전수 import 시험). 끄기는 `SQLITE_WAL_WORKER=0`. 회귀 `walCheckpointer3800`.
  - **다 옮긴 WAL 의 '다시 시작' 도 fsync 다 — 워커가 한다 · 주 스레드 쓰기는 쓰기 차례를 기다린다**(2차 재측정 기동 31초 197~252ms — `synchronous=NORMAL` 이어도 어느 연결이든 WAL 을 다 옮기면
    그다음 쓰는 연결이 WAL 을 처음부터 다시 쓰며 **헤더를 fsync** 한다. 체크포인트만 워커로 옮기면 이 fsync 가 주 스레드의 다음 COMMIT 으로 간다). 워커는 다 옮긴 직후 같은 차례 안에서
    같은 값 `PRAGMA user_version` 쓰기로 다시 시작까지 한다. 차례는 파일마다 SharedArrayBuffer 낱말 하나(0 비었음 · 1 주 스레드 · 2 워커) — 워커는 못 얻으면 그 틱을 건너뛰고(기다리지 않는다),
    주 스레드는 `walWriteTurn(db)` 로 **비동기로** 기다린다(`Atomics.waitAsync` — ⚠ 이것은 루프를 살려 두지 않는다: 기다리는 동안 ref 된 setTimeout 을 쥘 것. 짧게 사는 프로세스가 '대기 중 Promise' 로 끝난 실례).
    받은 해제 함수는 COMMIT/ROLLBACK 뒤 **같은 동기 구간**에서 부른다(`runSlicedTxn`·`chunkedDelete` 의 `turn` 옵션 · 던져도 놓는다 — 쥔 채 멈추면 워커가 그 파일을 영영 못 옮긴다). GATE_WAIT_MS(60초) 넘게 못 얻으면 되돌린다.
    워커 DB(metrics · idrac · bmstor 이력)의 주 스레드 쓰기 경로는 전부 차례를 거친다 — 새 쓰기 경로를 더하면 같은 차례를 붙일 것(시험이 DB 목록과 경로를 고정). 워커를 강제 종료해도 그 연결의 잠금은 풀리고 쓰던 것은 되돌려진다(실측).
  - **v3.82 — WAL 워커 대상 확대 · 차례 규칙 확정**(디스크 경합 실험 io2: 주 스레드 fsync 197회 · 합 7.3초 — 큰 것이 워커 밖 DB): 워커 대상에 bm-usage 본 DB · 기간 파일(monthStore — Top-N 은 그 연결을 빌려 쓴다) ·
    vmperf · ping-monitor · pdu · 게스트 디스크 · OS 인벤토리 · 통신 점검을 더했다(허용 목록은 `walCheckpointer3800` 이 고정).
    - **워커 대상 DB 의 쓰기 트랜잭션은 모두 `BEGIN IMMEDIATE`**(실험 확정 · 반증 F2 로 '전부' 로 넓힘): 늦춘 `BEGIN` 이 먼저 읽고, 그 사이에 워커의 다시 시작 COMMIT 이 끼면 그다음 쓰기가 busy_timeout 을 거치지 않고 **바로 `SQLITE_BUSY`** 로 던진다
      (스냅숏이 낡아 기다려도 소용없는 경우 — 엔진이 대기 처리기를 건너뛴다). OS 인벤토리 시험 `realOsStamp3761` 을 16개씩 동시에 반복 실행해 재현 → IMMEDIATE 뒤 실패 0/192회(64 + 128).
      처음에는 '확실한 차례(`await walWriteTurn` · `withWalTurn` · `inWriteTurn` · `turn:` 옵션) 안이면 늦춘 BEGIN 도 된다' 로 남겼는데, **되돌린 직후(fail)** 차례가 빈 해제가 되는 사이
      워커 스레드가 아직 쓰기 잠금을 쥐고 있으면 같은 BUSY 가 났다(반증 F2 재현 — 고치기 전 302ms 에 실패 · 고친 뒤 1,535ms 기다렸다가 성공). 차례 안에서는 IMMEDIATE 의 비용이 0 이라 예외를 두지 않는다.
      회귀 `walRelease3820` ⑨(13개 DB · 빌려 쓰는 모듈 · `runSlicedTxn` 에 늦춘 BEGIN 이 한 줄도 없다) · ⑬(되돌린 직후 실행 재현). 새 워커 대상 DB 를 넣으면 ⑨ 목록에도 넣을 것.
    - **`await` 로 차례를 기다린 뒤에는 공유 상태를 다시 읽는다**(반증 F1 — ping 롤업 시드): 경계(`seedUpto`)를 차례 **전에** 읽어 두면, 기다리는 사이 대상 지우기 롤업이 경계를 내리고
      새 행이 들어와 같은 행을 두 번 셌다. 차례를 얻은 뒤 경계를 다시 보고(넘었으면 차례를 놓고 끝) 트랜잭션 안에서 쓴다. 끝 표지(`rollup_v1 done`)도 `withWalTurn` 안에서.
      차례 대기는 **양보 지점**이다 — 그 앞에서 계산한 값을 그 뒤 트랜잭션에 쓰지 말 것. 회귀 ⑦(소스) · ⑫(실행 재현).
      같은 꼴: 게스트 디스크 고아 정리는 알려진 vCenter 목록을 **함수로** 넘겨 차례 안에서 다시 계산한다(반증 N5 — 기다리는 사이 등록 · 수집된 vCenter 의 최신 행을 지울 수 있었다).
    - **쓰기 차례는 부른 순서대로(FIFO)**(반증 N4): 예전에는 기다리는 쪽마다 따로 잠금 낱말을 보며 깨어나, 워커가 놓은 순간 막 온 쓰기가 먼저 기다린 쓰기를 앞질렀다 —
      집중 세션 행 INSERT 가 차례를 기다리는 사이 '실행 중' UPDATE 가 먼저 들어가 0행을 고치고 행이 queued · start 없음으로 남았다(e11 4회 중 2회). 처음에는 'ping 창 쓰기는 더하기라
      순서와 무관' 으로 받아들였는데(타협), 다른 호출부가 순서에 기대고 있었다. 이제 줄 하나에 펌프 하나 · **주 스레드끼리는 놓는 순간 줄 머리에게 바로 넘긴다**
      (풀었다가 펌프가 다시 잡게 하면 넘김마다 이벤트 루프 한 바퀴(waitAsync)가 들어 집중 세션 시험이 세션을 끝내지 못했다 — 재현). 단 바로 넘김은 한 마이크로태스크 사슬이라, 워커가 놓은 순간 줄에 쌓인 쓰기들이 **한꺼번에** 돌아 이벤트 루프를 그 합만큼 막았다(반증 R1 — 10ms 쓰기 30개 → 1ms 타이머 최대 간격 301ms · 이전 판 13ms). 그래서 사슬에 **시간 예산 15ms**(`HANDOFF_BUDGET_MS` — 조각 트랜잭션과 같은 크기)를 두고, 넘으면 **잠금을 풀고**(FREE + notify) 펌프가 다음 바퀴에 줄 머리에게 준다(줄이 차 있어 주 스레드 빠른 길은 끼지 못한다 — 순서 유지 · 통계 `handoffYields`). 사슬 시간은 **줄 밖에서 준 모든 차례**(빠른 길 · 펌프)에서 잰다.
      ⚠ 잠금을 쥔 채 `setImmediate` 로 양보하지 말 것(반증 재확인 3차 — 첫 양보가 같은 바퀴 check 단계에서 돌아 사슬 둘이 타이머 없이 이어졌고(Y1 · 51ms), 포화 부하에서 사슬이 끝나지 않아 잠금이 실행 내내 MAIN — 워커가 체크포인트 차례를 못 얻어 stuck → 되돌림(Y2 · 4초 중 체크포인트 1회)). 세 번 고쳐 세 번 새 결함이 나와 구조를 다시 잡았다.
      양보 뒤 펌프는 **타이머 한 번(`setTimeout 0`)을 기다린 뒤** 줄 머리에게 준다(반증 4차 Z1 — 사슬이 I/O 콜백(fs · MessagePort)에서 시작하면 waitAsync 깨어남이 같은 비동기 핸들 회차에서 돌아 사슬 둘이 타이머 없이 이어졌다: 쓰기 4개 · 41~44ms. 회귀 ⑱(다) — 변이로 확인).
      워커는 틱마다 CAS 한 번이 아니라 잠금이 풀리기를 **최대 200ms 기다려** 잡는다(`walCheckpointerWorker.js acquire` — 주 스레드가 양보할 때 알린다). 그 상한도 시험이 고정한다(⑲(나) — 주 스레드가 놓지 않아도 2초 동안 박동 7번 이상: 실측 200ms → 10번 · 500ms → 4번. 상한 5초 변이가 처음에 살아남았고(반증 4차 E5) 문턱 4 는 500ms 변이를 놓쳤다(5차 C2)).
      재설계 뒤 넘김이 예산을 넘으면 잠금을 풀고 펌프가 다시 주며 시계를 새로 건다 — ⑰ 은 시한이 넘김 횟수를 보는지를 더 가르지 못해(변이 N18 생존) ⑰-2(예산 안의 바로 넘김 직후 오래 쥠)를 더했다.
      ⚠ 시험 함정(반증 6차): ① 잠금 낱말을 `Atomics.store` 로 직접 덮어쓰지 말 것 — 그 순간 체크포인트 중이던 워커의 finally 가 FREE 로 되돌려 시험 전제가 사라진다(⑲(나) 가 과부하에서 상한을 시험하지 않고 통과).
      차례는 `walWriteTurn` 으로 정식으로 쥐고, 전제(워커 건너뜀 수 · 넘김 양보 수)도 단언한다. ② 예산(15ms) 안을 전제로 하는 시험은 그 구간에 타이머 대기를 두지 말 것 — 과부하에서 타이머가 늦어 전제가 깨진다(⑰-2 · 20회 중 9회). ③ 펌프는 줄에 선 쪽이 있을 때만 시한을 잰다 — 시한 시험은 줄을 비우지 말 것(⑰-2 첫 판이 N18 을 못 잡음). 실측(e17 포화 4초 · 틱 20ms): 체크포인트 80회 · 건너뜀 0(재설계 전 1~2회 · 78~80회) · e15 타이머 최대 간격 20ms(예산 없음 301 · 쥔 채 양보 51). 회귀 ⑱(타이머가 사슬 사이에 낀다 · 짧은 쓰기는 양보 없이) · ⑲(포화에서도 워커 차례). 시한은 워커가 **이어서** 쥔 시간
      (주 스레드 차례가 넘김 없이 그만큼 안 풀리면 해제 누락으로 같은 처리). 동기 `walTryTurn` 은 줄을 보지 않는다(비어 있으면 잡는다). 회귀 ⑮ · ⑰(넘김이 이어지는 동안은 해제 누락이 아니다 — 시한이 넘김 횟수를 보지 않으면 줄이 60초 넘게 차 있을 때 멀쩡한 워커를 되돌린다 · 변이로 확인) · `bmPerf2929Focus` ②.
    - **빌려 쓰는 모듈도 차례를 거친다**: 워커 DB 연결을 받아 쓰는 모듈(bmusage `opsDb` · `logs/store` · `monthMigrate` · `topStore` · inventory `osStore` · `osRecorder`)의 쓰기에도 같은 차례.
      ⑩ 이 핵심 DB 모듈의 import 를 풀어 목록에 없는 쓰는 쪽이 나타나면 실패한다 — 새로 빌려 쓰면 목록에 넣고 차례를 붙일 것. ⑪ 은 워커가 차례를 쥔 동안 기다렸다가 놓은 뒤 쓰는지 실제로 돌려 본다.
    - **파일을 지우기 전에 `walReleased(file)`**: 워커가 그 파일 연결을 닫았는지 확인한 뒤 unlink 한다(기간 파일 · vmperf). 기다리는 사이 다시 열려 등록됐으면 false — 지우지 않고 다음 정리로 미룬다.
      미룬 것은 감추지 않는다(반증 S2): `dropVmperfDb` 는 미루면 `null`(지울 파일 없음 0 과 구별) — 설정 저장 응답 `dropDeferred` · 감사 기록 · 데이터 삭제 API 409 · 화면 문구(`vmperfDropText.js`).
      '다음 저장 때 다시' 라고 말했으면 실제로 다시 지워야 한다 — 전체 합계는 **미룬 표지**(`vmperf/.total-drop-pending`)가 있을 때만 다음 저장이 다시 지우고, 다시 켜면 표지를 지운다.
      ⚠ '꺼져 있고 파일이 있으면 지운다' 로 판정하지 말 것(반증 N1 · N2 — 첫 수정이 그렇게 해서 env `VMPERF_TRACK_TOTAL=false` 설치에 남은 옛 이력을 관계없는 저장이 지웠고,
      끈 뒤 추이 조회가 만든 빈 파일 때문에 저장마다 삭제 문구가 떴다). 요청 경로의 삭제는 **병렬 · 시한 10초**(N3 — 파일마다 30초를 차례로 기다렸다).
      미룸 안내 · 표지는 **await 뒤의 지금 설정**으로 판정한다(반증 R2 — 기다리는 10초 사이 다른 저장이 전체 합계를 다시 켜면, 기다리기 전 값으로 표지를 세우고 '다음 저장 때 다시' 라고 거짓 안내했다. F1 과 같은 꼴). 다음 저장이 실제로 다시 지울 것만 미룸으로 싣는다.
      미룬 **까닭**을 나눈다(반증 R3): `walReleaseState` 가 'released' · 'reopened' · 'timeout' — 응답 `dropDeferredTimeout` · 409 `cause` · 감사 기록 · 화면 문구(시한인데 '다시 열려' 라고 말했다). 표지 확인은 ENOENT 만 없음(확인하지 못하면 지우지 않는다 — `existsSync` 금지).
      표지를 **못 남기면**(디스크 쓰기 실패) '다음 저장 때 다시' 는 거짓이다 — 그런 미룸은 `dropRetryLost` 로 따로 싣는다(반증 4차 E1 · 화면은 '켜서 저장한 뒤 다시 끄고 저장' 을 안내).
      ⚠ 판정은 쓰기 함수의 성공 여부가 아니라 **다음 저장이 보는 같은 함수**(`totalDropPending`)로(반증 5차 K1 — 실제 디스크 가득에서는 `writeFileSync` 가 빈 파일을 만든 뒤(open O_CREAT) write 에서 실패한다.
      쓰기 실패로 '못 남김' 이라 판정한 첫 수정은 다음 저장이 그 빈 표지를 보고 실제로 지우는데 '표시를 남기지 못했다' 고 반대로 말했다 — 4MB tmpfs 재현). 시험 (사)는 두 꼴 모두(열기 전 실패 · 빈 파일 뒤 실패).
      일반화: **'다음에 무엇이 일어난다' 고 말하려면 그 다음 동작이 읽는 상태를 직접 읽어 판정한다** — 내 동작의 반환값으로 추측하지 않는다.
      회귀 `vmperfDrop3820`(실제 라우트 · 실제 워커 · 답 붙잡기) · ⑭(배선).
    - **워커를 끊어도(terminate) 쓰기 잠금은 남지 않는다**(반증 S1 의심 — 실험으로 반증): 트랜잭션을 연 채 JS 를 도는 워커를 끊은 직후 주 연결의 쓰기가 1~2ms(5/5). 스레드가 끝날 때 연결이 닫힌다.
    - **정정(v3.80 머리말)**: '차례를 거치지 않은 쓰기도 올바르다' 는 늦춘 BEGIN 에는 틀렸다(위 BUSY). 쓰기로 시작하는 트랜잭션 · autocommit 한 문장은 여전히 올바르지만, 워커의 다시 시작 fsync 를
      주 스레드가 busy_timeout 바쁜 대기로 기다릴 수 있다(반증 F3 — 모의 재현: 워커가 3.5초 쥐면 3초 뒤 BUSY · 실제 워커와 fsync 300ms 주입에서는 겹침 0). 남긴 것(드물게 도는 한 문장): osStore 동기 API · monthMigrate `writeMeta` ·
      ping 시드 경계 첫 기록(옛 DB 를 열 때 한 번). ping 시드 끝 표지는 v3.82 반증 반영 때 차례 안으로 옮겼다.
  - **간격 · 시한은 단조 시계**(`performance.now` — 반증 F1 재현: 워커 벽시계가 뒤로 가면 `now - lastAt < GAP` 가 계속 참이라 체크포인트가 멈췄고 박동은 와서 되돌림도 없었다) ·
    **멈춤 판정은 파일별**(WAL 이 바뀐 뒤 stallMs 넘게 다 옮기지 못한 파일이 하나라도 있으면 되돌린다 — 다른 파일의 성공이 가리지 않게, F3) · 등록 답에는 순번(닫았다 다시 연 파일에 늦게 온 옛 답 무시 — F4) ·
    거절 답이면 그 파일 연결의 자동 체크포인트를 되돌린다. 회귀 `walGate3800`.
  - 번호 표기(2026-12-06 병합): 아래 'v3.84' 절은 처음에 v3.82 로 적었다 — main 이 그사이 3.82.0(쓰기 차례 FIFO · walReleased) · 3.83.0 을 먼저 내 실제 릴리스는 3.84.0 이다.
    시험 이름의 3820 · 382(`walBound3820` · `walAddRetry3820` · `metricsSliceDefault3820` · `backupSummaryUnknown382`)는 처음 번호 그대로 두었다. 소스의 'v3.82' 는 main 의 3.82.0 것이다.
    병합: 되밀기 대기는 main 의 차례 대기열 머리(pumpTurns)에서 — 빠른 길 · passOn 직접 넘김은 `!overSoft(e)` 일 때만(FIFO 를 깨지 않게 · 시험 `walBound3820` ⑥).
  - ⚠⚠ **v3.84 정정 — WAL 크기 상한이 없었다(3.81.0 회귀 · 재현)**: 위 설계는 체크포인트를 '파일마다 GAP(10초) 간격' 으로만 하고 주 연결 `wal_autocheckpoint=0` 이었다 —
    대량 쓰기(데모 iDRAC 전력 백필) 동안 WAL 이 **10초에 1.49GB**, 목 서버 60초 WAL 합 **4.05GB**(같은 판을 `SQLITE_WAL_WORKER=0` 으로 끄면 58MB · 병합 전 판 57MB — A/B 로 원인 확정).
    `journal_size_limit` 도 없어 다시 시작한 뒤에도 파일이 줄지 않았다(오래 띄운 목 서버 둘이 13GB · 5.7GB 로 디스크를 채운 실례). 위 '멈춤 판정' 은 이것을 못 잡는다 — 다시 시작은 정상으로 돌고 있었다.
    이제 (`util/walCheckpointer.js` 머리말 'WAL 크기 상한'): ① WAL 이 `SOFT_BYTES`(32MiB)를 넘으면 워커가 간격 없이 옮긴다 · 주 스레드가 'kick' 으로 부른다
    ② `walWriteTurn` 이 넘었으면 워커가 다시 시작할 때까지 **비동기로** 기다린다(되밀기 — 차례를 쥐지 않고 · `PRESSURE_WAIT_MS` 넘으면 그냥 쓰고 그 파일은 `PRESSURE_COOL_MS` 동안 기다리지 않는다 ·
    읽는 쪽이 막는 것은 고장이 아니라 되돌리지 않는다) ③ 두 연결 `journal_size_limit=LIMIT_BYTES`(4MiB · **≤ SOFT 로 묶는다** — 크면 다시 시작해도 상한 넘음이 안 풀려 되밀기가 시한까지 간다)
    ④ 주 연결 자동 체크포인트는 0 이 아니라 `HARD_PAGES`(16,384쪽 — 차례 없는 쓰기 · 워커 지연의 최후 방어선) ⑤ 다 옮겼는데 다시 시작을 못 한 큰 WAL 은 mtime 이 그대로여도 워커가 다시 본다.
    실측(목 서버 100초 · 단독 실행 — **반증 1 수정 전** 판 값 · 수정 뒤 값은 아래 '반증 2' R5): WAL 합 143MB(병합 전 판 150MB) · 워커 DB 5개 평소 4MB · 파일 최대 ~~62.9MB(차례 없는 기동 시드 쓰기 — 방어선 근처)~~ — 정정(반증 S2): 5초 표본이라 최대를 놓쳤고 원인도 틀렸다 — **차례를 거친** 목 추이 백필 한 트랜잭션이 69.9MiB 까지 키워 방어선을 넘었다(아래) · 200ms 넘는 멈춤 13회(병합 전 판 109회 · 3.81.0 은 51초에 3.67GB 로 중단).
    **새 '주기 · 간격' 기반 비동기 정리(체크포인트 · 정리 · 전송)를 만들 때는 '쓰는 속도가 간격보다 빠르면 무엇이 자라는가' 를 먼저 답하고 크기 상한을 같이 둘 것.** 회귀 `walBound3820`(변이 13/13 — 둘은 소스 고정으로만 · 아래 반증 1 의 정정 참고).
    - **반증 1(2026-12-06 — must 0 · should 3 · nit 4) 반영**:
      - S1(재현 — CPU 를 나눠 쓰는 러너에서 12회 중 2회 · 18회 중 6회 실패): 시험이 `restarts` 를 파일이 잘린 직후 같은 동기 구간에서 봤다 — 그 계수는 틱이 끝난 뒤 박동(beat)으로 늦게 더해진다 → `until(...)` 으로 기다린다(① ③ ⑦).
      - S2(재현 — strace 주 스레드 fsync 8회 · 계측): '평소에는 HARD 에 닿지 않는다' 는 틀렸다 — 되밀기는 시작할 때의 크기만 보므로 상한은 'SOFT + 한 트랜잭션' 이고, 목 iDRAC 추이 백필
        (`mock/demo/idrac.js backfillTrendMetrics`)의 한 시점 한 트랜잭션이 WAL 을 4 → 58~70MiB 로 키워 16,384쪽을 넘는 순간 주 스레드가 COMMIT 안에서 체크포인트했다(400~1,025ms).
        → 그 백필을 샘플러와 같은 조각 판(`insertManyAsync` — 조각마다 차례 · 되밀기)으로 바꿨다(소스 고정 `walGate3800` ③). 끄기(1,000쪽) 판도 같은 트랜잭션에서 주 스레드 체크포인트를 치러 끄기 대비 회귀는 아니었다.
        운영 수집 경로가 16,384쪽에 닿는다는 근거는 찾지 못했다(코드 판독 추정 — 운영 부하 실측 없음).
      - S3(변이 생존): 동작 시험이 모두 주입값을 써서 운영 상수 `LIMIT_BYTES=SOFT` · `PRESSURE_WAIT_MS=10분` · `PRESSURE_COOL_MS=0` · `HARD_PAGES=1e9` 가 살았다 → ⑤ 에 범위 단언
        (LIMIT ≤ SOFT/4 · ≤ 8MB · HARD×4096 ≤ 4×SOFT · 시한 1~30초 · 식힘 ≥ 시한). 되밀기 고리의 죽음 · 닫힘 확인 제거(N23)도 살았다 → ⑧(기다리는 중 닫기 · 되돌리기 → 1.5초 안에 풀림 — 시한 8초가 아니라).
        ⚠ 정정: 위 '변이 13/13' 의 'limit=soft' 는 **워커가 SOFT 로 자르는** 변이였다(`walmut/mut.py MW_limitIsSoft`) — 운영 상수 `LIMIT_BYTES` 를 SOFT 로 바꾼 변이는 그때 시험이 없어 살았다(반증 재현).
        보강 뒤 변이 6건(W13 · W19 · W20 · W21 · W23 · 백필 한 트랜잭션) 모두 잡힘 — 상수 넷은 ⑤ 범위 단언 · 백필은 소스 고정으로만.
      - 남긴 것(nit): N1 함께 기다리던 쓰기들이 다시 시작 뒤 한꺼번에 통과(SOFT + k × 묶음 — 큰 묶음 20개 × 2MB 로 상한의 11배 · 방어선이 받친다) ·
        N2 같은 연결이 커서를 연 채 양보하는 읽기(cvp `lastLinkAll` · `readSnap`) 동안 풀릴 수 없는 되밀기를 시한(10초)까지 기다린다(비동기 — 쓰기 지연뿐 · 40초에 한 번) ·
        N3 `restarts` 가 다시 시작하지 못한 커밋도 센다(읽는 쪽이 READ_LOCK 을 쥐면) · N4 측정 도구 5초 표본 · 최상위 폴더만. 반증 보고서는 세션 작업 파일(저장소 밖 — 재현 명령 · 변이 표 28건은 그 보고서에)이다.
    - **반증 2(2026-12-06 — must 0 · should 1 · nit 4 · 별건 should 1) 반영**(반증 1 수정의 새 결함 없음 — 결과 동등성: 원본 · 시간 롤업 · 생략 수 · 최신값 · 무결성 같음):
      - X1(별건 should — v3.80 부터 · 재현): 워커 연결은 `busy_timeout=0` 이라 등록(`add`)의 스키마 읽기가 주 스레드 쓰기와 겹치면 'database is locked' 로 한 번에 실패했고
        (정정 — 반증 3 T5: '켬 회차 10번 중 3번' 은 사유를 잡은 1회 + strace 추정 2회다 · 반증 3 모형(부하 섞임 — 부하 평균 4.6~7.0): **새 DB 파일**에 첫 스키마 · 쓰기가 들어가는 순간 첫 시도 잠김 3/40 · 1/80 —
        모두 다음 시도(0.1초 뒤)에 풀림 · 지난 프로세스가 남긴 WAL · 기존 파일의 큰 쓰기 반복은 0),
        그 파일은 프로세스가 끝날 때까지 'off'(주 스레드 1,000쪽 자동 체크포인트) — 다시 시도 · 로그가 없었다(host-temp.db 가 빠진 것으로 추정한 회차는 주 스레드 체크포인트 fsync 432회 · 51초).
        → 잠김이면 연결을 닫고 `ADD_RETRY_MS`(0.1 · 0.3 · 1 · 3 · 10초) 간격으로 다시 연다(그동안 'pending' — 방어선 HARD_PAGES) · 그 사이 remove · 새 add 가 오면 옛 시도는 그만둔다(`_addSeq`) ·
        잠김이 아닌 실패는 바로 거절 · 거절은 파일 이름(경로 없이) · 사유 · 시도 수를 `console.warn` · `walOffloadStatus().addRetries`. 실패한 연결은 닫는다(예전에는 열린 채 버려졌다).
        회귀 `walAddRetry3820`(잠김은 다른 연결의 `locking_mode=EXCLUSIVE` 로 만든다 — WAL 에서 그 연결이 닫힐 때까지 다른 연결의 PRAGMA exec 가 'database is locked').
      - R1(should — 변이 B3 생존): 조각 판의 핵심인 `insertManyAsync` 기본 `sliceMs=15` 를 1e9(한 트랜잭션)로 바꿔도 지표 DB 시험 40개가 녹색이었다 → 기본값 호출로 5만 행이 여러 조각인지(`metricsSliceDefault3820`).
      - R2: 워커 기본 주기(`TICK_MS` 10분) · `LIMIT_BYTES` 하한(−1) · `PRESSURE_COOL_MS` 상한(24시간)이 살았다 → 상수로 내보내 범위 단언 · R3: 닫을 때 쓰기 차례 대기자를 깨우는 `Atomics.notify` 를 지워도 녹색 → 닫으면 500ms 안에 풀린다.
      - R5(문서 수치 — 수정 뒤 · strace · 0.1초 WAL 표본 · 새/옛 판 번갈아): **100초**(백필 앞부분) — 주 스레드 host-temp.db 체크포인트 fsync 0(옛 판 5) · host-temp WAL 최대 39.6~40.1MB(옛 65.4~66.4MB) ·
        200ms 넘는 멈춤 4~10(옛 18~33). **백필 전체 구간**(약 5~6분 · 모두 부하 섞임) — fsync 0(옛 245~432회 · 46~51초) · WAL 최대 39.9~42.2MB(옛 81~83MB — 방어선 64MiB 를 한 시점 트랜잭션만큼 넘었다) ·
        200ms 넘는 멈춤 12~43(옛 250~251 · 멈춤 합 4~13초 대 107~146초). 백필 소요는 새 301 · 382초 / 옛 278 · 328초 — 부하 섞임이고 옛 1 은 X1 로 host-temp 가 워커에서 빠진 회차로 **추정**(반증 3 T5 — strace 로 본 fsync 수에서 짐작 · 거절 사유를 잡지 못했다)이라 '같은 자릿수' 까지만 말한다.
        끔(`SQLITE_WAL_WORKER=0`) 판의 전체 구간은 재지 않았다(끔 대비 비교는 100초뿐 — 타협).
      - R4(nit): 조각 백필의 부분 적재 · 다른 쓰기와 섞임 · 도중 재시작의 'exists' 건너뜀은 예전(시점 단위)에도 있던 꼴이고 목 전용 — 바꾸지 않았다. N1~N4 는 반증 2 도 nit 유지에 동의(조각 백필로 가장 큰 묶음이 줄었다).
      - 변이 17/18(X12 — 이미 맡은 파일의 add 가 `_addSeq` 를 지우지 않음 — 는 같은 동작: conns 에 있으면 그 파일의 등록 시도는 이미 끝나 `_addSeq` 가 비었다 · remove 가 둘을 함께 지운다).
        **정정**: 처음 쓴 시험 ④(다시 시도 중 닫기)는 워커가 뜨기(약 70ms) 전에 닫아 'add' 가 아예 가지 않았고, 다시 시도 경로를 한 번도 지나지 않은 채 통과했다(변이 X02 · X03 생존으로 발견) —
        'pending' 과 답 없음을 확인한 뒤 닫게 고쳤고, 실패 연결 미닫힘(X04)은 `/proc/self/fd` 핸들 수로 잡는다(⑤).
    - **반증 3(2026-12-06 — must 0 · should 1 · nit 5) 반영**(X1 수정의 새 결함 없음 — 판독 + 변이 18 중 13 · 생존 Y3 · Y8 · Y17 동치 · Y13 · Y14 는 T2):
      - T1(should — 재현): 시험 ① · ④ 가 고정 sleep(120 · 250ms) 안에 워커가 첫 시도를 해야 통과했다 — CPU 하나에 묶고 바쁜 루프를 돌리면 ④ 12/12 · ① 8/8 거짓 실패(`npm test` 는 파일을 동시에 돌린다 — 기본 동시성은 코어 수 − 1 ·
        전량 · CI 에서 흔들릴 수 있었다). → 워커가 다시 시도마다 `add-retry` 를 알리고(주 스레드 `addRetries` 가 그때그때 는다 — T4 도 풀림 · 이 진단은 지금 시험에서만 읽는다 — 운영에 보이는 것은 거절 때의 `console.warn`) 시험은 그 알림을 기다린다 ·
        ④ 는 remove 수신(`removed`)을 확인한 뒤 잠김을 풀고 '남은 시도 간격이 지났다' 를 벽시계가 아니라 **워커 박동 12번**으로 잰다(워커 타이머는 시각 순 — 부하에도 헛통과 없음).
        같은 부하(CPU 0 · 바쁜 루프 4개)에서 새 시험 6/6 통과 · 옛 시험 3/3 실패(①) 대조.
      - T2(nit · 변이 Y13 · Y14 생존): 모듈 첫 `_opts` · 워커 쪽 기본값 리터럴이 시험 밖 → 워커 `DEFAULT_TICK_MS` · `DEFAULT_GAP_MS` 를 내보내 주 스레드 상수와 대조 ·
        `walOffloadStatus()` 에 `tickMs` · `gapMs` · 새 모듈 인스턴스(`?t2=`)로 첫 값을 본다.
      - T5(nit): 위 X1 · R5 의 추정 표시를 고쳤다. T6(nit): X12 동치가 기대는 불변조건(같은 파일 둘째 연결은 add 를 다시 보내지 않고 마지막 연결이 닫힐 때만 remove ·
        다시 열면 새 순번) · 옛 순번의 다시 시도 알림은 세지 않음을 시험으로 고정(`walAddRetry3820` T6).
      - T3(nit — **타협**): 등록이 다시 시도 중인 'pending' 창(최대 약 14.4초)에는 되밀기가 없고 방어선은 HARD_PAGES(약 64MiB)뿐이다(예전에는 거절 즉시 1,000쪽).
        모형에서는 모두 0.1초 안에 풀렸다. pending 동안 1,000쪽으로 두면 등록 직후 첫 COMMIT 이 주 스레드 체크포인트를 치르는 v3.80 3차 문제로 돌아가 그대로 둔다.
      - 변이(메인 — 반증 3 수정 10건): 9 잡힘 → 생존 Z10(옛 순번 알림도 셈) 시험 보강 뒤 10/10.
    - **반증 4(2026-12-06 — must 0 · should 0 · nit 2 · 참고 6)**: 반증 3 지적이 닫혔고 새 결함 없음(같은 부하 — CPU 0 · 0,1 · 0~3 에서 20회 실패 0 · 워커 기동 지연 600 · 1,500ms 통과 ·
      ④ 가 CPU 0 부하에서도 변이 V6 · V7 을 5/5 잡음 · 에이전트 변이 14 중 10 — 생존 V2 · V11 진단 수치 · V9 시험 전용 · V14 같은 동작). U1(재설정 기본값 시험) · U2(모형 부하 섞임 표시) ·
      R-c(임시 폴더를 실제 경로로 — 심볼릭 링크면 등록 키 · 핸들 비교가 어긋난다) · R-f(동시성 문구)를 반영했다. T3 타협에 반증 쪽도 동의(대안 '첫 다시 시도 뒤 1,000쪽' 도 잠김이 나는 첫 큰 쓰기를 주 스레드로 돌린다).
    - **main 3.83.0 병합 반증 1(2026-12-06 — 에이전트 · 병합 커밋 f1f6ca7b0 · 확정 1(보통) · 시험 공백 4 · 참고 2) 반영**:
      - M1(재현 — 시한 600ms 탐침): 병합판 `pumpTurns` 의 되밀기 갈래가 25ms 마다 차례 시한 시계(t0)를 0 으로 되돌렸다 — 되밀기(10초) · 식힘(30초)이 시한(60초)보다 짧아 시계가 차기 전에
        되밀기가 다시 와, **WAL 이 상한을 넘은 채 잠금이 풀리지 않으면**(워커가 fsync 에 묶임 · 주 스레드 해제 누락) 60초 되돌림이 오지 않고 정지 감시(5분)까지 갔다
        (탐침: 병합판 5초에도 미해결 · 브랜치 702ms · main 602ms — 두 부모보다 나빴다). → 되밀기 중에도 잠금을 보고 **같은 쪽이 이어서 쥔 시간**을 잰다(비면 0 · 쥔 쪽 · 넘김 수가 바뀌면 다시 —
        보통 갈래와 같은 `heldFor` 하나). 수정 뒤 601 · 603ms. 시험 `walMergeRefute384` M1(잠금 고정 × 워커 · 주 스레드 × 설정 둘 — '되밀기 3초 · 식힘 50ms' 는 되밀기 갈래 안의 시한 검사를
        가른다(변이 W5)) · 대조(보통 되밀기는 시한보다 길어도 되돌리지 않는다 · 잠금을 150ms 쥐고 100ms 놓기를 되풀이해도 — 변이 W2).
      - M2 · M3(시험 공백 — 소스 정규식만 지켰다): 되밀기 중 FIFO(브랜치식 '줄 앞 되밀기' 변이가 7/8 뒤집혔는데 시험 72개 통과) · 바로 넘김(passOn)의 `!overSoft` → 행동 시험(같은 파일 M2 · M3).
      - 참고: `overSoft` 의 쓰기마다 statSync 0.77µs(WAL 없으면 5.9µs) — 바꾸지 않았다. 변이(메인) W1~W5: 보강 뒤 5/5 잡힘(W2 · W5 는 처음 생존 → 위 대조 · 설정 둘로 보강).
    - **main 3.83.0 병합 반증 2(2026-12-06 — 에이전트 · 2b6f0e72b · 낮음 2 · 참고 2) 반영**:
      - N1(재현 — 탐침: 짧은 쥠 40ms + 0.2ms 틈을 되풀이한 뒤 시한보다 짧은 긴 쥠 한 번): 쥔 쪽을 잠금 값(워커 2)만으로 가려, 워커가 놓고 1ms 안쪽에 다시 잡으면(되밀기 25ms 표본 · 대기 조각이
        빈 틈을 못 본다) **따로 쥔 여러 번을 이어서 쥔 한 번으로 더해 한 번도 시한을 넘지 않은 워커를 되돌렸다**. → 잠금 공유 메모리를 두 낱말로: [1] = 워커 쥠 표 — 워커가 **잡은 직후** 1 올린다
        (잡으러 가서 못 잡은 시도는 표를 바꾸지 않는다: 잡기 전에 올린 판본은 WAL 워커 값이 쥔 채 멈춘 동안에도 시계를 되돌려 M1 시험이 잡았다). `heldFor` 는 쥔 쪽과 그 표(워커 lock[1] · 주 스레드 넘김 수)가
        그대로일 때만 이어 센다. main 부모도 같은 꼴이었다(참고 N3 — 알림에 깬 펌프가 틈 안에 CAS 하지 못하면 · 탐침 2/10) — 같이 닫힌다. 시험 `walMergeRefute384` N1-①(흉내 워커 **스레드** — 같은 규약 ·
        짧은 쥠 600ms + 긴 쥠 700ms · 시한 1초 → 되돌리지 않음) · ②(대조 — 같은 규약으로 한 번 3초 → 되돌림) · ③(진짜 워커가 표를 올림 · 두 낱말).
        변이 7(표 무시 · 워커 올림 삭제 · 잡기 전 올림 두 꼴 · 한 낱말 SAB · 표 비교 삭제 · 주 스레드도 lock[1]): 7/7 잡힘(표 무시 · 표 비교 삭제 → N1-① · 워커 올림 삭제 → N1-③ · 잡기 전 올림 → M1 · N1-② · 한 낱말 → M1 · ⑩ · 주 스레드도 lock[1] · 표 비교 삭제 → `walGate3800` ⑰-2).
      - 참고 N4(범위 밖 · 병합 전부터): `walCheckpointer3800` ⑦ 은 CPU 경합(4 CPU 에 바쁜 루프 8개)에서 실패한다(자식 프로세스가 300ms 안에 워커가 파일을 맡기를 기대) — 단독 통과. 고치지 않았다(타협).
  - **큰 판정은 생성기 코어 하나 + 시간 양보**(파트 장애 부품 추출 · 전이 216~271ms · 데모 합성 215ms): 판정을 `function*`(항목 사이 `yield`)로 두고 동기 판은 `drainGenerator`, 운영 경로는 `drainGeneratorSliced(g, 15)`(`util/timeSlice.js`).
    코어가 하나라 두 판이 갈라지지 않는다 — 시험이 같은 입력으로 결과가 같음과 최대 블록 비율을 고정한다(`partFaultSlice3800` · `demoSlice3800`). 동기 판을 따로 고쳐 쓰지 말 것.
  - **이미 끝난 Promise 를 await 하는 사슬은 양보가 아니다**(bmusage 주기 끝 94.4초 233ms · 데모 부수 시드 7.2초 241ms): 주기 끝 단계(적재 · 변경 · Top-N · 로그 · 알림 · 건강) 사이에 `nextLoopTurn()`(setImmediate 두 번 — 루프 한 바퀴).
    여러 작업을 동시에 띄워 각자 setImmediate 로 양보하면 **같은 check 단계에서 함께 깨어나 한 덩어리**가 된다 — 한 줄로 세운다(데모 iDRAC 틱 `_sideDemoRun` — 앞 줄이 돌면 건너뛴다).
  - **대량 쓰기는 `runSlicedTxn`**(Top-N 날 파일 1.55초 · metrics `insertManyAsync` · cvp · diskbad): 조각마다 COMMIT 한 **뒤에만** 양보하고, 메모리 반영은 `onCommit` 에서(실패 조각 뒤는 쓰지 않는다). 회귀 `slicedTxn3800`.
    **'N 개씩' 만으로 자르지 말 것** — CVP 저장은 장비 30대씩이었는데 포트가 많은 장비가 모이면 한 조각이 160~208ms 였다(데모 74초). 시간 상한(`sliceMs`)에 대수 상한(`maxItems`)을 **함께** 건다.
  - **비동기 원자 쓰기에는 세대가 있어야 한다**(SAN 스냅샷 파일 52.9초 257ms → `flushSnapshotsAsync` + `util/atomicWrite.js atomicWriteFileAsync`): 동기 쓰기(종료 · 시험)는 세대를 올리고 진행 중 임시 파일을 지운다 —
    비동기 쪽은 await 마다 `stillWanted()` 를 보고 rename 직전에 다시 본다(늦게 끝난 비동기 쓰기가 새 동기 쓰기를 덮지 않게). 실패하면 변경 표지를 되살린다. 세부 `server/src/sanswitch/CLAUDE.md`. 회귀 `sanSnapAsync3800`.
    큰 본문은 **조각 배열**로 넘긴다(하나로 join 하면 join · UTF-8 변환이 파일 크기에 비례해 한 덩어리 — 반증 F2 20MB 43ms). 비동기판 임시 파일 표지는 `.atmp-`(동기판 `.tmp-` 와 다르다) —
    쓰는 도중 끝난 프로세스가 남긴 것은 그 파일을 처음 읽을 때 `sweepStaleAsyncTmp(file)`(다른 pid 것만)로 치운다(F5).
  - **시차 기동의 함정 — 미리 읽기는 읽는 쪽 진입에서**: SAN 폴러는 약 30초에 시작하는데 파트 장애 첫 점검(22초)이 SAN 스냅샷 파일을 먼저 동기로 읽었다. 미리 읽기를 그 모듈 폴러 시작에만 두지 말고
    다른 모듈이 읽는 진입(`partfault/scan.js runScan` 의 `preloadSnapshots`)에서도 비동기로 부른다(진행 중인 읽기는 공유).
  - **시험 함정 두 가지**(이번 변이 검증에서 확인 — 시험이 의도한 경로를 지나지 않고 통과했다): ① `createYielder(0)` 은 **기본 15ms** 로 읽는다(0 = '매번' 이 아니다) —
    '장비마다 양보' 를 보려면 `1e-6` 처럼 아주 작은 양수를 줄 것(`runSlicedTxn` 은 0 을 그대로 쓴다). ② 워커는 부모의 `execArgv` 를 물려받는다 — 자식을 `--input-type=module -e` 로 띄우면
    워커가 만들어지지 못하고 곧바로 되돌림으로 가서 '워커가 있을 때' 시험이 워커 없이 통과한다. 자식은 파일로 띄우고 워커가 실제로 떴는지(on · dead)를 함께 본다. 운영 `NODE_OPTIONS`(서비스 단위)로는 워커가 뜬다(실측).
  - **양보한 작업은 공용 차례 줄에 선다 — 한 바퀴에 하나만 깨어난다**(3차 재측정 기동 178초 183ms · 50.7초 225ms · 95초 187ms): `createYielder` 의 양보는 이제 `util/timeSlice.js` 공용 줄이다.
    예전에는 저마다 setImmediate 로 깨어나 **같은 check 단계에서 잇달아** 저마다 15ms 씩 돌았다(실험: 동시 8개 → 타이머 간격 121ms · 줄로 바꾸면 23ms · 총 소요 같음 · 짧은 작업 지연 같음 — 선 순서라 긴 작업이
    짧은 작업을 굶기지 않는다). 회귀 `yieldFair3800` ①(한 바퀴에 깨어난 수 = 1 · 앞 8번에 네 작업이 두 번씩).
    · **양보는 전부 이 줄로 — 직접 `new Promise((r) => setImmediate(r))` 금지**(반증 R3-1 재현 확정): 처음에는 createYielder 만 줄에 서고 직접 setImmediate 양보(92곳)와
      `nextLoopTurn` 은 줄 밖이었다 — 줄 밖 작업은 바퀴마다 한 조각, 줄에 선 작업(요청 포함)은 K 바퀴에 한 조각이라 줄 밖 2 · 4개가 섞이면 요청 소요가 2.11 · 2.89배였다.
      이제 `yieldTurn()`(개수 기준 양보 자리) · `createYielder`(시간 기준) · `nextLoopTurn`(첫 setImmediate 뒤 줄 — 타이머 차례가 반드시 낀다) · `drainGeneratorSliced` 가 모두 같은 줄 —
      같은 재현에서 1.00~1.01배 · 타이머 최대 간격 145 → 31ms. 남긴 직접 setImmediate 는 구독자 미루기 · 루프 응답성 측정(`perf/monitor.js`)뿐이고 소스 스윕이 막는다(`yieldQueueAll3800`).
      펌프는 세대를 달고, 줄에 선 것이 있는 동안만 도는 감시(500ms)가 끝내 돌지 않은 펌프를 다시 건다(가짜 setImmediate 를 버린 시험이 프로세스의 모든 양보를 멈췄다 — R3-3).
      시험이 양보 횟수를 셀 때는 `_turnStats().wakes`(setImmediate 를 가로채 세면 줄의 펌프만 보인다).
    · **양보기를 항목마다 새로 만들지 말 것**: bmusage 로그 주기 끝은 서버마다 분류기가 양보기를 새로 만들어 서버 하나가 15ms 를 넘지 않으면 한 번도 양보하지 않았다(550대가 await 사슬 하나) —
      주기 전체가 양보기 하나를 나눠 쓰고(`finishLogCycle` 루프 맨 앞 · `classifyItems({ yielder })`), 적재 커밋 뒤는 `nextLoopTurn`. · **await 해도 양보가 아닌 함수**(SAN `portSeries` — 기억 · 줄을
      마이크로태스크로만 건너 데모 합성을 돈다)를 루프에서 부르면 그 루프에 시간 양보를 둔다(`islCluesFor`). · 캐시를 채우는 큰 동기 계산(SAN 데모 배치 약 45ms + 그 할당이 부른 GC)은
      생성기 코어 + 양보판(`sanDemoLayoutsAsync` — 같은 캐시 · 진행 중 합류 · 먼저 채운 Map 을 쓴다 · **세대** — 늦게 끝난 옛 스냅샷 배치는 캐시를 덮지 않는다(R3-2))을 두고 동기 판을 부르는 폴러 · 시드가 **먼저 양보판을 기다린다**.
      양보 사이에 반쯤 채운 전역 상태를 두지 말 것 — 로그 주기 알림 입력은 지역 Map 에 모아 **마지막에 시작한 주기만** 싣는다(겹친 주기가 서로 지웠다 — R3 L-1) · 양보 뒤에는 중단 · 취소를 다시 본다(L-2 · L-3).
    · **항목마다 부르는 '캐시된' 조회도 공짜가 아니다**: CVP 엔드포인트 MAC 고르기가 VM · 호스트마다 `datacenterOfVcenter` 를 불러 부를 때마다 `datacenters.json` 을 statSync 했다
      (주기마다 약 6,500번 · 21ms) — 호출 안에서 vCenter 별로 한 번만 묻는다. · **복사해 돌려주는 캐시**(iDRAC `loadRegistry` — structuredClone)를 읽기만 하는 주기 경로가
      여러 번 부르면 그때마다 통째로 복사한다(데모 한 번 20~35ms · 전력 합계 한 번에 세 번): 캐시를 깊게 얼리고 **읽기만 하는** 호출부는 `loadRegistryShared()`(복사 없음 —
      고치면 TypeError 로 드러난다), 고칠 수 있는 호출부 · 바깥으로 돌려주는 목록(`allPhysicalServers`)은 예전처럼 복사본. 회귀 `yieldFair3800` ⑤ ⑥.
  - **3차 — 주기 경로의 주 스레드 동기 fsync 는 대기열 원자 쓰기로**(2026-12-04 전수 계측 — 동기 원자 쓰기 · fsync 호출을 훅으로 세어 주기마다 도는 곳을 찾았다. 예: iDRAC 인벤토리 파일
    9.87MB 를 통째로 직렬화(75~201ms) · 동기 원자 쓰기(205ms 멈춤) · 스토리지 스냅샷 · 작업 로그 · 알림 상태 · 로그 커서): `util/queuedWrite.js` — 파일마다 줄 하나 · 쓰기는 스레드 풀
    (`atomicWriteFileAsync` — tmp → fsync → rename → 디렉터리 fsync) · 마지막 본문이 이긴다(진행 중 쓰기는 끝까지 간다) · 동기 쓰기(`writeFileNowSync` · `flushQueuedSync`)는 세대를 올리고 진행 중 임시 파일을 지운다
    (늦게 끝난 비동기가 새 본문을 덮지 않게 — rename 경합은 시험 ⑥) · 종료 flush 는 **모듈 로드 때** 등록(쓰는 모듈보다 먼저 돈다 — 순서 = 등록 순서) · 종료 flush 뒤의 저장은 동기 ·
    `onResult` 로 실패를 쓰는 쪽에 돌려준다(변경 표지를 되살린다 — 조용한 유실 금지) · 다른 pid 가 남긴 `.atmp-`(와 이 프로세스 시작 전의 같은 pid 것 — 컨테이너) 는 그 파일을 처음 쓸 때 치운다.
    · ⚠ **v3.80 반증 정정**(2026-12-06 — 반증 1인 F1~F7):
      ① F1(재현 · 중간): 동기 쓰기가 무를 때 **진행 중 본문(`s.cur`)을 남겼다** — 스레드 풀 쓰기가 끝나기 전에 종료 flush 가 돌면 그 옛 본문이 새 본문을 덮었다(storage 에서 지운 장비가
         재시작 뒤 되살아남 · 단위 재현 20/20). 이제 `cancel` 이 `s.cur` 도 비운다(시험 ⑨) · 종료 flush 가 진행 중 본문을 쓰는 것도 시험으로 고정(⑩ — 변이 '진행 중을 안 봄' 이 살아 있었다).
      ② F3: 본문은 문자열 · Buffer **또는 그 조각 배열** — 큰 본문은 Buffer 조각으로 넘긴다(`fh.writeFile(문자열)` 의 UTF-8 변환이 주 스레드에서 돈다 · 13MB 약 19ms). 동기 경로는 `Buffer.concat`(⑪).
      ③ F5: `keepOnFail: false` — 실패를 '지난 결과 유지' 로 다루는 호출부(저활용 · 용량 다시 계산 — 전이 이벤트와 결과 파일이 함께 가야 한다)는 실패 본문을 들지 않는다(⑫ · `queuedWriteUsers3800` ⑥).
      ④ F6(무른 대기분 유실): `writeFileNowSync` 가 실패하면 **무르기 전 대기 본문**을 되살린다(⑫). ⚠ 정정(2차 반증 G1 — 재현 2건): 첫 수정은 실패한 **동기 본문 자체**를 들었다 —
         svcmon 옵션 저장(실패면 화면 saved:false · 메모리 되돌림)이 종료 flush 뒤 디스크에 반영됐고, vmclone 손상 상태(로드 오류 중 쓰지 않음 — v2.793 F2)의 실패한 관리자 저장이
         '정상 파일' 이 되며 운영자가 되돌린 복구본까지 덮었다. 실패한 동기 본문은 이제 옵트인(`keepOnFail: true`)만 든다 · 회귀 `queuedWriteUsers3800` ⑦(실제 모듈).
      ⑤ 관찰(스레드 풀 경합): 스레드 풀(기본 4)을 `dns.lookup` · 비동기 fs · zlib 이 함께 쓴다 — 대기열 원자 쓰기는 **프로세스 전체에서 한 번에 하나**(`IO_SLOTS = 1` · ⑬)라 fsync 가 풀을 다 잡지 않는다.
         이 대기열 밖의 비동기 쓰기(SAN 스냅샷 `sanswitch/store.js` · `ipam/scanStore.js` · `idrac/sensorDetailCache.js`)는 자리를 쓰지 않는다(2차 G6).
         자리를 기다리는 동안 더 새 본문이 오면(무르지 않았으면) 그것을 쓴다 — 큰 파일 뒤에 줄 선 vm-clone 의 내구 대기가 옛 본문을 쓰고 다시 줄 서지 않게(2차 G3 · 흉내 fsync 300ms 4.3초 → 1.2초 · ⑦ ⑮).
         무른 뒤 온 본문은 무른 펌프 회차가 집지 않는다(집으면 세대가 달라 쓰지 못하고 잃는다 — 이 변이는 처음 시험에서 살아남았다 · ⑮).
      ⑤-b 2차 G2: 실패 본문 뒤에 새 본문이 (대기열 · 동기로) 닿으면 실패 본문을 비운다 — 비우는 두 줄(펌프 시작 · cancel)을 지키는 시험이 없었다(변이 생존 → ⑭).
         keepOnFail 은 본문 단위인데 줄은 파일 단위다 — 한 파일에 keep:true · keep:false 를 섞지 말 것(G5). 진행 중인 keep:false 본문은 종료 flush 가 쓴다(G4 — 옛 동기 코드에도 같은 창).
      ⑥ F7(수용): VM 복제 실행 끝의 결과 기록도 대기열이라 디스크에 닿기까지 fsync(+ 차례) 시간이 걸린다 — 그 사이 강제 종료면 다음 기동이 '재시작으로 중단' 으로 적고 정리 · 재실행한다.
         동기 쓰기도 fsync 도중 종료면 같았고, 실행 끝에서 기다려도 창은 줄지 않는다(처음 고친 판은 변이 검증에서 효과 없음이 드러나 되돌렸다 — runner.js 주석).
    · 고르는 법: **주기 경로 → `writeFileQueued`** · 순서나 내구가 필요한 주기 경로 → `writeFileDurable`(디스크에 닿으면 풀리는 Promise — 더 새 본문이 기다리면 실패로 풀지 않고 그 본문을 기다린다) ·
      **종료 flush · 사용자 동작 → `writeFileNowSync`**(동기 · 던진다 — 저장 실패를 응답으로 돌려줘야 한다).
    · **자격증명 · 비밀 저장소는 바꾸지 않는다** — `central/agentTokens.js` · `security/guestScanScheduler.js` · `alerts.js` 설정(봉인 비밀) · `backup/service.js` 는 `atomicWriteFileSync` + `preserveCorrupt` 그대로
      (서버 보안 불변조건). 사용자 동작으로만 쓰는 파일(`vmclone/nfsDs.js`)도 동기 그대로다.
    · **외부 작업 전에 디스크에 있어야 하는 의도 기록**(VM 복제 · 검증 TIMING-01 — 스냅샷 만들기 · 복제 · 스냅샷 지우기 · NIC · 전원 전의 `running.snapName` · `snapRef` · 단계)은 `writeFileDurable` + `await jobsDurable()` —
      주 스레드는 fsync 를 기다리지 않고 **그 작업만** 디스크를 기다린다. 그냥 대기열로 바꾸면 쓰기 전에 죽은 프로세스가 재시작 뒤 고아 스냅샷을 못 찾는다.
      회귀 `queuedWriteUsers3800` ③ · ③b · ④(rename 을 40ms 늦춘 자식 프로세스). ⚠ 정정(v3.80 반증 F4): 처음 판은 'runner 의 await 셋 중 하나만 빼도 잡힌다' 고 적었다 —
      runner 의 `await jobsDurable()` 은 **6곳**(스냅샷 · 정지점 재시도 스냅샷 · snapRef · 클론 · NFS 내려받기 · 스냅샷 삭제)이고 정지점 재시도 · NFS 두 곳은 시험이 지나가지 않았다(변이 살아남음).
      ③b 가 두 곳을 덮는다(재시도 이름이 달라지게 시계를 1분 넘긴다 — 스냅샷 이름이 분 단위라 같은 분이면 가리지 못한다). snapRef 뒤 대기는 빼도 결함이 아니다(클론 전 대기가 같은 본문을 기다린다).
    · 큰 본문은 조각 직렬화(`idrac/invCache.js serializeSliced` — 서버 한 대씩 + 시간 양보 · 키는 글자 · undefined 값은 뺀다 — 통째판과 같은 본문을 시험이 대조) · 종료 flush 가 쓴 뒤 늦게 끝난 직렬화는 세대로 버린다.
      대기열에는 **Buffer 조각 배열**(256K 글자마다 변환)을 넘긴다 — 처음 판은 조각을 다시 join 해 문자열로 넘겨 13MB 가 24~36ms 멈췄다(주석의 '조각 최대 약 6ms' 는 틀렸다 — 반증 F3).
      재측정(합성 1,200대 · 13.1MB · 8회): 직렬화 중 최대 멈춤 15.1~19.3ms(조각 예산 15ms) · 대기열 쓰기 중 1.3~2.8ms.
    · **시험 규약**(이번 전환에서 시험 파일 17개가 이 이유들로 깨졌다): 파일을 읽기 전에 `await queuedIdle()` · 재시작을 흉내 내는 리셋은 먼저 `flushQueuedSync(FILE)` ·
      파일을 지우거나 손으로 쓰는 시험은 **그 전에** idle(리셋의 flush 가 대기 본문으로 지운 파일을 되살린다) · 가짜 서버 안에서 '중간 저장' 을 볼 때도 idle 뒤 디스크를 읽는다(대기열 본문이 아니라 디스크에 닿은 것) ·
      쓰기 횟수를 `fs.renameSync` 가로채기로 세지 말 것(모듈의 쓰기 수 · 비동기 rename 은 `fs.promises.rename`). 회귀 `queuedWrite3800`(①~⑬) · `queuedWriteUsers3800`(①~⑥) · `walGate3800` ⑥.
      변이 — ⚠ 정정 두 번: 처음 판의 '변이 11/11' 은 반증이 찾은 살아남은 변이 3건(flush 가 진행 중 본문을 안 봄 · runner 정지점 재시도 · NFS 대기 제거)을 넣지 않은 수였고,
      1차 반영 커밋(9e77610df)의 '변이 12/12' 도 내가 고른 12종만 센 수였다 — 2차 반증이 32종을 돌려 의미 있는 생존 2건(G2)과 운영에서 동등한 생존 6건(snapRef 뒤 대기 · 운영 호출처 없는
      옵션 · 종료 · 시험 전용 경로)을 찾았다. 2차 반영 뒤 내가 돌린 것: G1 3종 · G2 2종 · G3 2종(+ 처음 살아남은 '무른 뒤에도 교체' 를 시험 추가로 잡음) — 8종 모두 잡힘.
      남은 생존은 운영에서 동등한 6건뿐이다(반증 2차 보고 — 결함 아님).
  - **WAL 워커 등록은 보내는 순간 자동 체크포인트를 끈다**(3차 — strace 로 확정: CVP DB 는 첫 수집(기동 약 75초)에 처음 열리는데 첫 COMMIT 이 등록 답보다 먼저 와서 주 스레드가 남은 WAL 을
    체크포인트(본체 쓰기 1,000여 회 + fsync)하고 다시 시작 fsync 까지 했다 — 110~230ms). 거절 · 되돌림이면 1,000쪽으로 돌린다. 정상 종료는 DB 를 닫지 않아 WAL 이 재시작을 넘어 남는다 — 다음 점검 후보.
  - **4차 — 7분 측정(2026-12-05 g1 · 프로파일 p1)의 200ms 넘는 멈춤 4건**: 공통 원인은 '데모 · 캐시된 DB 라 await 가 마이크로태스크뿐 → 여러 대상의 동기 일이 한 덩어리' 와
    '행 수 기준 조각이 큰 DB 에서 느려짐' 이다. 회귀 `stallG1Fix3800`(①~⑧ · 변이 13종 모두 잡힘 — 내가 고른 13종이다).
    · 게스트 디스크 `collectAndStore`(기동 100초 249ms): 합성(수집)과 커밋 사이 `yieldTurn()` — 폴러 pool(동시 4)의 vCenter 들이 따로 돈다.
    · 통신 점검 `insertResults`(95초 170ms): 트랜잭션 하나 → `runSlicedTxn`(결과 하나는 한 조각 · 개수는 onCommit 에서만 · 조각 실패면 앞 조각은 들어가고 ok:false).
      같은 결과(같은 link_id · **같은 ts**)를 다시 넣을 때만 표본 PK 의 OR IGNORE 가 중복으로 센다 — 엣지 보고는 ts 를 수신 시각으로 다시 계산하므로 같은 본문을 다시 받으면
      두 번 들어간다(엣지는 재전송하지 않는다 · retries 0). 데모 엣지 보고는 엣지마다 양보.
      ⚠ 반증 3차(재현 2건 — 회귀 `linkCheckSliceRebut3800` · 변이 14종 중 13 잡힘 · 생존 1 은 동등: `numOrNull` → `Number` 를 `> 0` 판정이 같게 거른다 — 불리언만 다르고 서버는 정수를 보낸다):
      ① 조각 하나가 실패하면 앞 조각은 들어가 있는데 중앙 응답은 stored 0 · 엣지 로그 '저장되지 않았습니다' · 화면 '이력이 남지 않습니다' 였다 → 실패 결과에 `committed`(COMMIT 된 결과 수)
      · `partial` 을 싣고 엣지 응답 `stored`/`partial`(503 은 그대로) · 보고 상태 `dbSaved` · 폴러 `_last.dbSaved/dbTotal` · 엣지 워커(보낸 수 초과 · 글자는 0) · 화면 '일부만 남았습니다' 로 잇는다.
      ② 조각 사이 양보 때 같은 링크를 실은 다른 적재(같은 agent 의 보고 둘이 겹칠 때 — 중앙 주기와 엣지 보고는 링크 이름공간이 달라 겹치지 않는다)가 끼면 같은 링크의
      옛 시각 실패가 새 시각 성공 뒤에 fail-start 만 남기고 recovered 가 빠졌다 → **같은 링크를 실은
      적재끼리만** 호출 순서대로 돈다(`_inflight` — 등록은 동기라 호출 순서가 곧 차례 · 실패 · 거부에도 차례를 푼다). 조각 쓰기로 바꾸는 모듈은 **같은 DB 에 쓰는 다른 호출이
      조각 사이에 끼는가** 를 먼저 볼 것.
      ⚠ 반증 4차(회귀 같은 파일 ③ · 변이 13종 모두 잡힘): 첫 수정은 모듈 전체를 한 줄로 세웠다 — 링크가 겹치지 않는 엣지 보고까지 진행 중인 큰 중앙 적재 전체를 기다려
      응답이 중앙 주기 적재 크기에 비례했다(인위 부하 최대 약 2.9초 · 엣지 시한 30초). **차례는 실제로 겹치는 키에만 건다** · 엣지 콘솔의 '일부(N/M건)' 분모는 중앙이 준 total
      (적재 대상 수 — 건너뜀 · 거절분 제외 · 맞지 않으면 분모를 뺀다) · committed 는 '조각 수' 도 '들어간 표본 수' 도 아닌 COMMIT 된 결과 수(시험은 조각당 결과 여럿 — `maxItems` 시험 훅).
      남은 한계(변경 전과 같음): 도착 순서 자체가 뒤집히면(새 시각 보고가 먼저 호출됨) recovered 가 빠진다 — 차례가 고치는 대상이 아니다.
      ⚠ 반증 5차(코드 결함 없음 · 시험 공백 5축): 겹친 링크가 마지막 자리일 때만 · 거부가 앞 적재가 끝난 뒤일 때만 시험해 '마지막 겹침만 기다림'(T1) · '마지막 결과 id 만 등록'(T9) ·
      '대기 중 거부의 전파'(T12) · 진행 목록 누수(T2) · 운영 조각당 개수 상한(T4a)이 살아남았다 → 시험 ④(앞 · 중간 · 끝 자리 · 대기 중 거부 · `_inflightSizeForTest` ·
      새 모듈 사본의 기본값)로 5종 모두 잡힘. **차례 대기에는 시한이 없다**(시한은 순서 보장을 깬다) — 앞 적재가 끝나지 않는 경로를 만들지 말 것.
    · OS 스캔(74초 271ms): 데모 합성 · 운영 경로 모두 vCenter 마다 `yieldTurn()`(운영도 대상이 없는 vCenter 는 await 가 없어 VM 수천 대의 Tools 판정이 이어졌다) · 데모 합성은 시간 양보.
    · 로그 DB `insertManyAsync`(41초 200ms): 1,000행 조각이 데모 91일 DB 에서 약 80ms(빈 DB 20ms 실측) — 안전 지점을 100행(`SAFE_PART_ROWS`)마다 잡고 **시간 기준**으로 모은다
      (트랜잭션은 yieldMs 또는 chunkRows 행에서 끝 · chunks = 트랜잭션 수). Veeam 전용 DB `INGEST_CHUNK_ROWS` 2,000 → 250(양보는 그대로 15ms 시간 기준).
  - **재는 법 보강**: `Debugger.pause` 표본의 위치는 믿지 말 것 — '다음 함수 호출에서 멈춤' 이라 네이티브 호출(fsync) 안의 멈춤이 그 뒤 JS 에 찍힌다. 커널 상태 표본 · strace(위치 확인만) · 문장별 시간으로 귀속한다.
    seccomp-bpf 없이 붙인 `strace -p` 는 시스템 호출마다 크게 늦춰 그 실행의 멈춤 길이는 쓸 수 없다(이번에 오염된 측정을 한 번 결론에 쓸 뻔했다).
    ⚠ 4차(2026-12-05): **판정용 측정에는 검사기(inspector)를 붙이지 않는다** — 멈춤이 90ms 를 넘으면 `Debugger.pause` 로 스택을 찍는 훅은 그 정지 · 재개 왕복만큼(수십 ms)
    멈춤을 부풀린다(g2 302.7초: 스택이 찍힌 시점 +233ms · 잰 멈춤 276ms). 판정은 심장 박동(10ms 간격 타이머)만 재는 실행으로, 귀속은 따로 돌린 CPU 프로파일 · 스택 표본으로 한다.
    이 VM 은 하이퍼바이저 스틸이 있다 — 초마다 `/proc/stat` 의 steal · iowait 를 함께 남겨 환경 지연과 코드 멈춤을 가른다(프로파일 표본이 '(idle)' 뿐인 멈춤은 코드가 아니다).
  - **남은 것**: listen 전 약 1.5초 정지(모듈 로드 · 설정 읽기)는 이번 기준 밖이다 — 다음 점검 후보. 150~200ms 사이 멈춤(스토리지 쓰기 등)도 기준 아래라 손대지 않았다.
    4차 뒤 측정(g4 · 검사기 없음)에 기동 약 95초 161ms 한 건(베어메탈 사용률 대상 계산이 한 바퀴에 몰림 — 프로파일 p2 귀속)이 있었고, 최종 판본 측정(g6 · 조용한 환경 · 7분)은
    listen 뒤 150ms 넘는 멈춤 0건이다(그 161ms 는 재현되지 않음 — 고친 것은 아니다).
    ⚠ **디스크 경합에서는 기준을 지키지 못한다**(실험 io2 · 2026-12-06 — 같은 판본 · 부하 `dd conv=fsync` 반복 + strace 주 스레드 fsync): listen 뒤 200ms 넘는 멈춤 22건(최대 535ms).
    주 스레드 fsync 197회 · 합 7.3초 — 큰 것은 **WAL 워커에 없는 DB 의 체크포인트 · WAL 재시작**(bm-usage 최대 401ms · Top-N 일 파일 376ms · Top-N 시간 파일 346ms · vmperf 284ms ·
    ping-monitor 244ms · os-inventory 168ms)과 **동기 원자 쓰기 JSON**(.os-inventory floor 360ms · .bareos-jobs 265ms · .scan-journal 263ms · .bareos-policy 113ms · 백업 변경 스냅숏 121ms ·
    디렉터리 fsync). 22건 중 약 절반은 겹치는 fsync 가 없다 — 동기 SQLite 읽기 · 쓰기의 디스크 대기로 추정한다(미확정 · node:sqlite 동기 API 의 한계). 다음 판(3.81) 후보:
    이 DB 들을 WAL 워커 + 쓰기 차례로 옮기기(기간 파일을 지웠다 다시 만드는 monthStore 류는 WAL 경로 위험 — 먼저 확인) · 자격증명이 아닌 JSON 의 비동기 원자 쓰기
    (자격증명 저장소는 `atomicWriteFileSync` + `preserveCorrupt` 유지). 통신 점검 · 로그 · Veeam 전용 · 게스트 디스크 DB 의 체크포인트도 아직 주 스레드다.
