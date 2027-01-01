# 공통 기능 목록 (자동 생성)

솔루션 전체가 함께 쓰는 공용 모듈 **195개**를 코드에서 뽑은 목록이다. 새 헬퍼·컴포넌트를 만들기 전에 여기서 먼저 찾는다
(같은 판정을 복제하지 말 것 — 루트 `CLAUDE.md` '판정 코어는 하나').

- 생성: `node scripts/common-doc.mjs` · 최신 여부: `node scripts/common-doc.mjs --check`
- **이 파일을 직접 고치지 말 것** — 코드가 진실의 원천이며 다음 실행에서 덮어써진다. 설명을 고치려면 그 모듈의 **머리 주석 첫 단락**을 고친다.
- 훑은 소스 5953개 파일(`server/src` · `server/test` · `web/src` · `scripts`). `pyportal/`(Python)은 대상이 아니다.

## 읽는 법 · 한계

- **하는 일**: 그 파일 맨 앞 주석의 첫 단락(150자에서 자름). 머리 주석이 없는 모듈은 5개다.
- **사용처**: 그 모듈을 import 하는 파일 수(테스트 제외). **영역**: 사용처가 속한 폴더 수(서버 `server/src/<영역>` · 웹 `web/src/<영역>`, `views/tools` 는 따로).
- **테스트**: 그 모듈의 경로를 **import 하거나 문자열로 가리키는**(소스 스윕) 테스트 파일 수. 경로를 조각으로 조합하면(`path.join(SRC, 'util', 'x.js')`) 세지 못하므로 0 이 '검증 없음' 을 뜻하지는 않는다(0 인 모듈 17개).
- 사용처로 세는 것은 정적 import · 재수출 · 문자열 리터럴 동적 import 다. 경로를 런타임에 조합하는 동적 import 는 세지 못했다 — 14건 · 파일 13개(`server/src/assetmail/build.js` · `server/src/edgelog/collect.js` · `server/src/linkcheck/settingsLinks.js` · `server/src/portalcheck/archScan.js` · `server/src/routes/api/bmFolders.js` · `server/src/routes/api/bmstor.js` · `server/src/routes/api/partFaults.js` · `server/src/routes/central/storageRoutes.js` · `server/src/routes/central.js` · `scripts/focusmon-fixture.mjs` · `scripts/focusmon-rhel-check.mjs` · `scripts/obsidian/sources.mjs` · `scripts/tools-catalog.mjs`).
- 사용처 수는 '얼마나 널리 쓰이는가' 이지 품질 지표가 아니다.

## 요약

| 구분 | 위치 | 모듈 | 사용처 0 | 테스트 0 |
|---|---|---|---|---|
| 서버 공용 유틸 | `server/src/util/` | 118 | 0 | 10 |
| 웹 공용 컴포넌트 | `web/src/components/` | 49 | 0 | 6 |
| 웹 공용 훅 | `web/src/hooks/` | 8 | 0 | 1 |
| 웹 공용 유틸 | `web/src/util/` | 4 | 0 | 0 |
| 웹 최상위 공용 모듈 | `web/src/` | 16 | 0 | 0 |
| **합계** | | **195** | **0** | **17** |

## 서버 공용 유틸 — `server/src/util/` (118)

사용처가 많은 순.

| 모듈 | 하는 일 | 내보내는 이름 | 사용처 | 영역 | 테스트 |
|---|---|---|---|---|---|
| `numOrNull.js` | `numOrNull` — '읽지 못한 수치' 를 0 으로 둔갑시키지 않는 단일 판정 (v2.561). | `numOrNull` `default` | 382 | 81 | 4 |
| `atomicWrite.js` | 원자적 파일 쓰기 — 임시파일에 기록 후 rename으로 교체한다. writeFileSync는 기록 도중 크래시/정전 시 파일을 truncate/부분기록 상태로 남겨, 다음 로드에서 JSON 파싱 실패 → 빈 값 반환 → 다음 저장이 손상본을 덮어쓰며 데이터가 영구 유… | `atomicWriteFileSync` `fileWriteProblem` `atomicWriteFileAsync` `sweepStaleAsyncTmp` `classifyLoadReason` `loadReasonWhere` 외 6 | 294 | 87 | 16 |
| `timeSlice.js` | 시간 기준 양보(v2.672). | `yieldTurn` `_turnQueueLength` `_turnStats` `_setPumpStaleMsForTest` `createYielder` `nextLoopTurn` 외 3 | 202 | 56 | 21 |
| `dayKey.js` | 날짜 경계 코어 — 하나다(v2.582 ARCH-2). | `resolveDayOffsetMin` `toMs` `dayKey` `todayStamp` `dayIndex` `dayStartMs` 외 10 | 170 | 49 | 57 |
| `jsonFileRead.js` | 설정 · 저장소 JSON 파일 **읽기 판정**(순수 단계 — 상태 등록부 없음). `util/jsonFileLoad.js` 에서 떼어 냈다. | `_setJsonFileLoadClockForTest` `nowMs` `inRetryWindow` `readJsonFile` `makeJsonFileReader` `READ_RETRY_MS` | 165 | 65 | 44 |
| `capStr.js` | 외부 문자열을 **상주 구조**(Map 키·보관 레코드)에 넣을 때의 길이 상한(v2.606 감사 TIM2606-02). | `flatStr` `capStr` `capTrim` | 139 | 26 | 2 |
| `envNumber.js` | 환경변수의 '양수' 설정값(상한 · 개수 · 시한 · 지연)을 읽는다(v3.17.6 · 2차 공통 기능 점검 5회차). | `envPositive` `envNonNegative` `ENV_INT_MAX` `TCP_PORT_MAX` `ENV_DEFAULT_MAX` `envPort` 외 1 | 136 | 39 | 4 |
| `registryCore.js` | 장비 등록부(storage·sanswitch·pdu·cvp·bmstor)의 **공용 판정**(v2.613 PERSIST2613-04 · DEPS2613-04). | `withDirListingMemo` `corruptOnlyReason` `makeLoadError` `registerRegistryStatus` `listRegistryLoadErrors` `summarizeLocalLoadError` 외 14 | 95 | 34 | 17 |
| `resilientFetch.js` | 크로스-WAN(중앙↔수집서버/에이전트) 호출용 견고한 fetch. | `loadWanCa` `wanTlsConnectOptions` `wanTlsStatus` `dispatcherFor` `abortableSleep` `headersWithoutSecrets` 외 11 | 91 | 27 | 16 |
| `coercionTrap.js` | 요청 값을 글자·수로 바꿀 때 던지지 않게 하는 공용 규칙(v2.603 감사 CEN2603-05). | `stripCoercionTraps` `nonTextField` `rejectNonText` `textFields` `listOrText` `strOf` | 83 | 8 | 2 |
| `authGuard.js` | 인증 실패(401/403) 대상의 **주기 수집 정지** 공용 코어(v2.535). | `isPeerRejectText` `isAuthFailureText` `credHashOf` `unreadableAuthGuards` `authGuardFilesStatus` `authGuardHealthRow` 외 15 | 78 | 35 | 32 |
| `csv.js` | RFC 4180 CSV 토크나이저 — 따옴표("...")로 감싼 필드 안의 쉼표·줄바꿈·이스케이프된 따옴표("")를 온전히 처리한다. 순진한 line.split(',')은 비밀번호에 쉼표(p@ss,w0rd)나 줄바꿈이 있으면 필드를 잘라 잘못된 자격증명을 저장했다(특수… | `parseCsvRows` `parseCsvRowsAsync` `guardCell` `unguardCell` `delimiterHint` `csvCell` 외 2 | 78 | 24 | 24 |
| `pool.js` | 동시성 제한 실행 풀 — **단일 소스**(v2.575 IMP-08). | `poolSettled` `poolRun` `default` | 75 | 40 | 4 |
| `logThrottle.js` | '같은 내용이면 가끔만' 찍는 로그 조절기(v2.583, 순수). | `createChangeLogger` | 67 | 17 | 1 |
| `readCapped.js` | (머리 주석 없음) | `readJsonCapped` `readTextCapped` `EDGE_EXPORT_MAX_BYTES` `EDGE_RESPONSE_MAX_BYTES` | 62 | 17 | 3 |
| `stateFiles.js` | '이 파일은 설정이 아니라 **상태·캐시** 다' 를 파일이 스스로 선언하는 등록부(v2.613 PERSIST2613-01·08). | `registerStateFile` `isRegisteredStateFile` `registeredStateFiles` | 61 | 28 | 7 |
| `ipv4.js` | IPv4 점표기 ↔ uint32 의 **단일 소스**(v2.586). | `ipToNum` `numToIp` `strictIpv4Num` `octalHost` `cidrMatch` `canonIp` 외 4 | 55 | 23 | 11 |
| `sqliteOpen.js` | SQLite 첫 open 공용 규칙(v2.599 감사 DB2599-02 후속). | `isSqliteLockError` `applyStdPragmas` `createLockRetry` `chmodDbFiles` `openSqlite` `withOpenCleanup` 외 1 | 51 | 39 | 13 |
| `jsonFileLoad.js` | 설정 · 저장소 JSON 파일 읽기의 공용 판정(결정(56~75 남긴 것) G2 — 57 · 58 · 60 · 62 · 65 · 69 · 70 · 73 · 74 회차가 모듈마다 따로 고친 꼴). | `makeJsonFileLoader` `READ_RETRY_MS` `readJsonFile` `makeJsonFileReader` `_setJsonFileLoadClockForTest` | 46 | 25 | 13 |
| `fileMissing.js` | 그 파일이 **정말 없는가**(134회차 — `fs.existsSync` 를 대신하는 판정 하나). | `fileMissing` `openProblem` | 44 | 26 | 2 |
| `adaptiveTimer.js` | 주기를 스스로 다시 잡는 타이머(v2.409 에서 storage/intervals.js 로 도입, v2.410 에서 공용 유틸로 분리 — SAN 스위치 폴러도 같은 규칙을 쓴다). | `startAdaptiveTimer` | 42 | 20 | 7 |
| `chunkedPrune.js` | 대량 시계열 DELETE 를 청크로 끊어 이벤트 루프를 막지 않는다 (v2.453). | `shouldContinuePrune` `nextAdaptiveChunk` `chunkedDelete` `createPruneFlight` `PRUNE_CHUNK_ROWS` `PRUNE_MAX_ROWS` | 41 | 30 | 5 |
| `settingsLoadError.js` | **중앙 설정 파일**의 로드 오류 상태(v2.631 EDGE2631-01). | `makeSettingsLoadError` `recheckSettingsFiles` `listSettingsLoadErrors` `settingsFileOwnerOnly` `settingsFileSuperOnly` `confirmSettingsDefault` | 40 | 20 | 26 |
| `pushAll.js` | 큰 배열 붙이기(v2.603 감사 CEN2603-03 후속). | `pushAll` | 39 | 22 | 1 |
| `exitFlush.js` | 종료 시 flush 레지스트리(v2.582 ARCH-4) — 하나다. | `registerExitFlush` `runExitFlush` `exitFlushNames` `_resetExitFlushForTest` | 33 | 18 | 18 |
| `secretCarry.js` | "접속 대상이 바뀌면 저장 비밀을 승계하지 않는다" — 공용 판정(v2.500). | `accessMoved` `dropCarriedSecrets` `secretProvided` | 32 | 21 | 4 |
| `persistent503.js` | '다시 시도해도 같은 503'(못 읽음 · 사람이 손대야 풀림)을 **응답 머리**로 알린다. | `persistent503Body` `codeOf503` `persistent503Header` `PERSISTENT_503_HEADER` | 30 | 2 | 7 |
| `deadline.js` | 작업 시한 — **단일 관문**(v2.607 감사 TIM2607-02 · LEFT2607-08). | `deadlineMs` `withDeadline` `DEADLINE_MIN_MS` `DEADLINE_MAX_MS` `DEADLINE_LONG_MAX_MS` `DEADLINE_DEFAULT_MS` | 29 | 18 | 3 |
| `ssrfLookup.js` | **DNS 리바인딩(TOCTOU) 차단용 공용 lookup 훅**(v2.506). | `filterAddresses` `addressBlockReason` `ssrfLookupError` `makeSsrfLookup` `pinnedLookup` `nameNotResolved` 외 3 | 28 | 20 | 3 |
| `agentNameHeader.js` | 엣지 → 중앙 push 에 `X-Agent-Name` 헤더를 싣는다(v2.620 RECENT2620-02). | `agentNameHeader` | 25 | 10 | 1 |
| `jsonObject.js` | 설정 · 저장소 파일 읽기의 '객체 JSON' 판정(v3.17.2 — 2차 공통 기능 점검 1회차). | `parseJsonObject` `default` | 23 | 18 | 2 |
| `isMainModule.js` | 이 모듈이 **진입(entry)으로 실행됐는가** — ESM 의 `require.main === module` 판정 하나. 쓰는 법: `if (isMainModule(import.meta)) main();` | `isEntryPath` `isMainModule` | 22 | 5 | 1 |
| `exportBusy.js` | 무거운 내보내기의 **동시 실행 1건 가드** — 단일 소스(v2.575). | `exportLockMaxMs` `acquireExport` `_resetExportBusy` `exportBusyOf` | 20 | 1 | 15 |
| `walCheckpointer.js` | SQLite WAL 체크포인트를 **주 스레드 밖**(워커 스레드 하나)으로 옮긴다(v3.80). | `_walReleaseAllSyncForTest` `walReleased` `walReleaseState` `offloadWal` `walWriteTurn` `walTryTurn` 외 16 | 20 | 13 | 11 |
| `cmpVersion.js` | semver 형태 버전 비교 — **단일 소스**(v2.575 IMP-04). | `parseVersion` `cmpParsed` `cmpVersion` `default` | 19 | 8 | 4 |
| `scopeSig.js` | 범위 서명 — vCenter id 집합(조회 범위 · 쓰기 범위 · 고른 법인 등)을 캐시 열쇠 조각으로 바꾸는 **유일한** 함수. **단사여야 한다**(서로 다른 집합 = 다른 글자). 등록부(vcenter/registry.js normalize)는 id 에 쉼표도… | `scopeSig` `SCOPE_SIG_ALL` | 18 | 4 | 1 |
| `ssrfBlock.js` | SSRF 차단 판정 — IP 리터럴·URL·DNS 해석 결과의 차단 대역 검사(v2.579 에 `collector/registry.js` 에서 분리). | `ipBlockReason` `ssrfBlockReason` `ssrfBlockReasonResolved` | 18 | 11 | 7 |
| `queuedWrite.js` | 주기 상태 파일의 '대기열 원자 쓰기'(v3.80 3차 — 2026-12-04 주 스레드 fsync 전수 측정). | `writeFileQueued` `writeFileDurable` `writeFileNowSync` `flushQueuedSync` `queuedData` `queuedIdle` 외 4 | 17 | 14 | 18 |
| `clampSetting.js` | 숫자 설정 정규화(v2.595, 감사 DEPS2595-01 — 재현). | `clampSetting` | 16 | 14 | 1 |
| `envTimeout.js` | 엣지 워커의 요청 시한 env 정규화(v2.600 감사 추가 배정 · v2.613 DEPS2613-01 에 agent/ → util/ 로 이동, 옛 경로는 재수출). | `reqTimeoutMs` | 16 | 10 | 1 |
| `outboundStats.js` | 이 노드가 **다른 포탈로 나가는** 호출의 기록(v2.587, 데이터 흐름 지도). | `isTrackedPath` `withOutboundTag` `recordOutbound` `outboundStats` `resetOutboundStats` | 16 | 11 | 8 |
| `asyncRoute.js` | `asyncRoute` / `wrapAsyncRouter` — express 4 에서 **async 핸들러의 throw 를 전역 에러 핸들러로 보낸다**. (v2.574, 2026-09-21 감사 BUG-01·BUG-02·BUG-03) | `asyncRoute` `wrapAsyncRouter` | 15 | 1 | 6 |
| `errors.js` | Turn a thrown error (often a generic "fetch failed") into a human-readable reason plus a Korean hint about the likely cause, for vCenter connection di… | `describeError` | 15 | 10 | 5 |
| `trimSlashes.js` | 끝 '/' 제거 — 선형(v2.611 LEFT2611-06 로 단일 소스화). | `trimTrailingSlashes` `COLLECTOR_URL_MAX` | 15 | 12 | 1 |
| `clampEdgeTs.js` | 엣지가 보낸 시각을 **수신 시각으로 자른다**(루트 CLAUDE.md ‘엣지 시각은 수신 시각으로 자르고 원본은 따로’ · v2.682 R3S-01). 본체는 원래 `routes/api/corpUsage.js` 에 있었다 — v2.919 에 중앙 정제(central/… | `clampEdgeTs` | 14 | 4 | 1 |
| `pageArgs.js` | 페이징 인자 정규화(v2.594, 감사 SEC-2594-01~03). | `pageArgs` | 14 | 5 | 1 |
| `rateLimit.js` | 경량 인메모리 레이트 리밋 — 외부 의존성 없이 폭주/DoS·버그 클라이언트를 막는다. 키별(기본 클라이언트 IP) 고정 윈도우 카운터. 정상 폴링(사용자당 분당 수십 요청)은 넉넉히 통과하되, 한 IP가 비정상적으로 많은 요청을 보내면 429 + Retry-After… | `clientIp` `rateLimit` `API_RATE_MAX` `API_RATE_WINDOW_MS` | 14 | 3 | 4 |
| `snapCache.js` | 스냅샷 리비전 키 기반 메모이저 — 무거운 폴링 엔드포인트(전력 대시보드·인사이트·전력분해 등)가 같은 스냅샷에 대해 매 요청 재계산하는 것을 막는다. 동일 key의 '동시' 요청은 하나의 계산에 합류(single-flight)시켜, N명이 동시에 같은 화면을 폴링해도… | `_snapCacheStats` `snapMemo` `snapCacheSweep` `snapCacheClear` `weakEtag` `sendCached` 외 2 | 14 | 4 | 10 |
| `xlsxWorkerRun.js` | 엑셀 조립·직렬화를 워커 스레드에서 돌리는 실행기(v2.799, 공용). | `runXlsxWorker` `serveXlsxWorker` | 12 | 5 | 0 |
| `bulkImport.js` | 대량 가져오기 **드라이런 판정**의 공용 코어(순수, v2.513). | `analyzeBulkImport` `enrichAdvice` `selectRows` `fillBlankFromSaved` | 11 | 6 | 1 |
| `noRedirect.js` | v2.620(SEC2620-01) — 자격증명을 싣는 장비 요청은 리다이렉트를 따라가지 않는다. 전역 fetch 의 기본값 redirect:'follow' 는 307/308 에 로그인 본문·커스텀 세션 헤더(vmware-api-session-id· EMC-CSRF-TO… | `refuseRedirect` `NO_REDIRECT` | 11 | 7 | 1 |
| `postNo503Retry.js` | 엣지가 중앙으로 **큰 본문**을 올릴 때 503 은 호출 안에서 다시 보내지 않는 전송 헬퍼. | `postNo503Retry` `fetchNo503Retry` | 11 | 7 | 3 |
| `sendGuard.js` | 비밀을 보내기 **바로 앞에서** ‘아직 보내도 되는가’(maySend)를 묻는다. 판정과 전송 사이에는 연결 · 키 교환 · TLS 가 있다(왕복 1초인 곳이면 몇 초). 앞에서 한 번 묻는 것만으로는 그 사이에 바뀐 것을 놓친다 — 키볼트의 접속 시험이 새로 가져온… | `sendGate` `secretLog` `guardSend` `SecretWithheldError` `isWithheld` `heldMark` 외 2 | 11 | 8 | 1 |
| `centralReply.js` | 엣지 push 가 중앙 응답의 '일부만 받음' 요약을 읽는 공용 헬퍼(v2.606 EDGE2606-03). | `readCentralReply` `dropSummaryOf` `dropText` `mergeDrop` `warnDrop` | 10 | 5 | 3 |
| `notSent.js` | 전송 오류가 ‘요청이 장비에 나가지 않은 것이 분명한’ 오류인가. 연결을 만들다 실패한 것(이름을 못 찾음 · 길이 없음 · 거절 · 연결 시한 · TLS 가 서기 전에 끊김 · 인증서를 믿지 못함)만 그렇다. 그 밖(응답 시한 · 붙은 뒤의 끊김)은 보냈을 수 있다… | `fetchMarked` `neverSent` `NOT_SENT_NET_CODES` `markNotSent` `markSent` | 10 | 7 | 4 |
| `agentKey.js` | 엣지(agent) 이름으로 저장된 맵을 조회할 때 쓰는 공용 규칙(v2.597, 감사 L2597-03 — 재현). | `agentKeyOf` `agentValueOf` `canonicalAgent` | 8 | 4 | 1 |
| `smtp.js` | 의존성 없는 최소 SMTP 클라이언트 (v2.454). | `headerSafeText` `normalizeAddresses` `encodeHeaderWord` `formatDisplayName` `buildMime` `dotStuff` 외 9 | 8 | 6 | 9 |
| `tokenFingerprint.js` | 토큰 '지문'(v2.560, 순수 모듈). | `tokenFingerprint` `tokenFingerprintParts` `sameToken` `tokenGroupKey` | 8 | 6 | 4 |
| `workerMode.js` | '이 프로세스가 수집 작업자인가' 표지와 그에 따른 두 가지 규칙(순수 — fs · 도메인 모듈을 싣지 않는다). | `enterCollectWorker` `inCollectWorker` `_setCollectWorkerForTest` `refuseWorkerWrite` `workerNote` `onWorkerLeave` 외 6 | 8 | 4 | 4 |
| `bulkText.js` | 대량 등록용 **자유텍스트** 파싱/직렬화(순수, v2.513). | `splitCells` `splitCellsRaw` `splitLine` `parseKeyed` `parseFreeRows` `rowsToFreeText` 외 3 | 7 | 7 | 3 |
| `central404.js` | 엣지 설정 pull 의 404 판정(v2.600 감사 EDGE2600-06 · v2.613 DEPS2613-01 에 agent/ → util/ 로 이동, 옛 경로는 재수출). | `classifyCentral404` `classifyCentral404Body` | 7 | 2 | 1 |
| `decNumOrNull.js` | **엣지 수신 경계 전용** 수치 판정(2026-12-17 · 베어메탈 사용률 11-20 의심 정리). | `decNumOrNull` | 7 | 1 | 1 |
| `httpsServer.js` | 포탈이 **직접 TLS 로** 받을 수 있게 하는 리스너(2026-10-09 검토 S-09, 그룹 J). | `tlsListenConfig` `expiryWarning` `loadTlsMaterial` `tlsListenerStatus` `advertisedListen` `listeningPortalPorts` 외 2 | 7 | 5 | 4 |
| `ping.js` | ICMP ping 유틸 — OS의 ping CLI를 호출해 도달성/RTT를 반환한다(raw 소켓 불필요). Linux/Windows 모두 지원. 모든 실패는 격리되어 { alive:false }로 떨어진다. | `pingProbeMode` `pingProbeStats` `parsePingOutput` `pingOne` `tcpConnect` `tcpProbeMany` 외 1 | 7 | 5 | 3 |
| `readPrefix.js` | 응답 본문을 **앞부분만** 읽는다(v2.603 감사 SEC2603-03). | `readBodyPrefix` | 7 | 7 | 0 |
| `scanJournal.js` | 실행 중 스캔 기록 + 재시작 뒤 자동 재개(v2.737). | `resumeDelayMs` `scanStarted` `scanProgress` `scanFinished` `scanQueued` `scanQueuedMany` 외 21 | 7 | 7 | 11 |
| `activityLog.js` | 수집 '작업 로그' 링버퍼 **공용 팩토리**(v2.516). | `createActivityLog` `ACTIVITY_WRITE_GAP_MS` | 6 | 5 | 8 |
| `collectRequestQueue.js` | 엣지 위임 '지금 수집' 요청 큐의 공용 코어(v2.590 P16 · v2.591 재설계). | `createCollectRequestQueue` `SEEN_MAX` | 6 | 5 | 7 |
| `licenseExpiry.js` | 라이선스 만료일 확인 공용 헬퍼 — 특수기능 '라이선스 만료일 확인'(/tools/license-expiry). 제품군 분류와 만료 상태(만료/임박/정상/영구) 계산을 순수 함수로 분리(테스트 대상). | `licenseFamilyOf` `licenseExpiryStatus` | 6 | 5 | 1 |
| `waitDrain.js` | 쓰기 백프레셔 대기 공용(v2.783 점검 Q5 — O-B4 · 형제 스윕). | `waitDrain` | 6 | 3 | 1 |
| `bulkRun.js` | 대량 가져오기의 **실제 연결 테스트** 실행/진행률 보관(v2.513). | `startBulkTest` `publicRun` `passedLines` `isBusy` `_resetForTest` | 5 | 1 | 6 |
| `credFingerprint.js` | 자격증명 '지문'(v2.528, 순수 모듈). | `credFingerprint` `credFingerprintParts` | 5 | 5 | 4 |
| `fileUndo.js` | 설정 파일 하나를 **지금 바이트 그대로** 되돌리는 함수를 만든다. | `fileUndoPoint` | 5 | 5 | 1 |
| `hostPort.js` | 등록 주소(`https://host:port/…`)에서 접속용 host·port 를 뽑는 공용 파서(v2.603 LEFT2603-02). | `splitHostPort` `haproxyAddress` | 5 | 4 | 2 |
| `macShape.js` | MAC 모양 판정 하나(v3.65 — 예전 routes/api/cvp.js 안에 있던 것을 옮겼다 · 동작 같음). 글자 안 MAC 찾기(MAC_TOKEN) · 아닌 것 거르기(looksMac) · 글자 전체가 MAC 인가(isMacString) · 12자리 소문자로… | `looksMac` `isMacString` `macHex` `looksMacMask` `hasMac` `MAC_HIDDEN` 외 2 | 5 | 4 | 0 |
| `regions.js` | 지역(region) 목록 — **단일 소스**(v2.575 IMP-10). | `REGIONS` `default` | 5 | 4 | 1 |
| `ruleName.js` | 규칙(이름 · 자동 규칙)이 보는 베어메탈 이름 — **가린 뒤 이름**(판정 코어 하나). · 이름 속 서비스 태그(TAG_MASK_MIN 자 이상)는 NUL 로 걷어 낸다(규칙 값에는 제어 문자가 들어갈 수 없다 — 걷어 낸 자리를 건너 맞지 않는다) · 관리 주소… | `lowSameLen` `ruleNameOf` `TAG_MASK_MIN` | 5 | 4 | 1 |
| `zip.js` | 단일 파일 ZIP 생성기 — 의존성 없이(zlib만) 한 파일을 deflate 압축한 .zip 버퍼를 만든다. 대용량 내보내기를 zip으로 압축해 전송할 때 사용(에어갭 Rocky9에서 외부 패키지 불필요). | `zipSingle` `zipMany` `zipManyAsync` `sendMaybeZip` `ZIP_THRESHOLD` | 5 | 4 | 5 |
| `denyAuditGate.js` | 무인증 거부의 감사 로그 요약(v2.583 — 감사 확정 · 검증 에이전트 권고). | `createDenyAuditGate` `foldedNote` | 4 | 2 | 1 |
| `loadGovernor.js` | 과부하 보호(설계 `docs/design/cpu-stability` R2 — 사용자 신고 'node 한 프로세스 CPU 가 상시 높다', 2026-12-16). | `nextState` `feedLoadSample` `startLoadGovernor` `deferDecision` `loadGovernorStatus` `_resetLoadGovernorForTest` 외 2 | 4 | 4 | 2 |
| `sameHostName.js` | 두 호스트 이름이 같은 장비를 가리키는가(v2.777 — 사용자 요청 '엣지에서 보고하는 호스트네임을 기록해서 검증'). 대소문자 무시 · 끝 점 무시 · 한쪽만 FQDN 이면 첫 마디(짧은 이름)로 비교한다(os.hostname() 이 배포판마다 짧은 이름·FQDN… | `sameHostName` | 4 | 4 | 1 |
| `xlsxSheetPrOrder.js` | exceljs 가 쓰는 시트 속성(`<sheetPr>`)의 하위 요소 순서를 OOXML 스키마 순서로 바로잡는다(v2.799.1). | `ensureSheetPrOrder` `sheetPrOrderState` | 4 | 4 | 1 |
| `envRedact.js` | `.env` 텍스트에서 **키·토큰·비밀번호 값만** 가리는 순수 모듈(v2.538). | `redactEnvSecrets` `mergeRedactedEnv` `pinHostSecurityEnv` `REDACTED` `isSecretEnvKey` `HOST_PINNED_ENV` | 3 | 3 | 6 |
| `ledgerId.js` | 원장 id(정기 보고 3절 백업 원장의 법인 · VM id — 반증 16 · 17회차, 사용자 결정 '원장 id = 원래 id'). | `ledgerId` `LEDGER_ID_MAX` `LEDGER_KEY_PREFIX` `wellFormed` `ledgerStorableId` `legacyLedgerKey` | 3 | 3 | 1 |
| `linreg.js` | 최소제곱 기울기(순수). v2.672 에 routes/api/shared.js 에서 옮겼다 — 도메인 모듈(tools/dsGrowth.js)이 routes/ 를 import 하지 않게(의존 방향은 한쪽 — arch2579). shared.js 는 같은 이름으로 다시 내… | `linregSlope` | 3 | 3 | 0 |
| `readBytesCapped.js` | 응답 본문을 **바이트 상한까지만** Buffer 로 읽는다(v2.607 감사 SEC2607-06). | `readBytesCapped` | 3 | 1 | 1 |
| `runtimeCheck.js` | Node 런타임 계약과 기동 시 호환성 자가 점검(검토 I-06). | `enginesRange` `parseNodeVersion` `judgeVersion` `selfCheckFetchDispatcher` `overallState` `runtimeStatus` 외 7 | 3 | 3 | 2 |
| `secureCompare.js` | 공유 토큰/시크릿 비교를 상수시간(timing-safe)으로 수행한다. 일반 `===`는 첫 불일치 바이트에서 조기 반환해 응답시간 차이로 토큰을 한 바이트씩 복구당할 수 있다. 길이를 먼저 HMAC으로 정규화해 길이 자체도 누설하지 않는다. | `timingSafeEqualStr` `tokenMatches` | 3 | 1 | 1 |
| `sshKeyKdf.js` | OpenSSH 새 형식 개인키(openssh-key-v1)의 bcrypt KDF **반복 횟수(rounds)** 를 parseKey 전에 읽는다(순수 · 전체 점검 21회차 L-6). | `opensshKdfRounds` `sshKdfRoundsIssue` `SSH_KDF_ROUNDS_MAX` | 3 | 2 | 3 |
| `storeUnreadReason.js` | 두 파일 저장소(서비스 인벤토리 `servicemap/store.js` · 물리서버 폴더 `bmfolders/store.js`)의 못 읽음 사유 문구(순수 — 판정 하나). | `storeUnreadReason` `storeResetRefusal` | 3 | 1 | 1 |
| `vcNamespace.js` | vCenter id 네임스페이스 판정 코어 하나 — 인벤토리 원소 id 는 수집기가 늘 `${vc.id}:<moref>` 로 만든다(vcenter/restClient · soapClient · mock 은 `${site.id}:<이름>`). | `vmOwnerByPrefix` `namespaceShadows` `inVcNamespace` | 3 | 3 | 1 |
| `xlsxInternalLink.js` | 같은 파일 안 시트로 가는 링크(`#'시트'!A1`)를 OOXML 규격 모양으로 쓴다(v2.802 — 호스트·클러스터 엑셀). | `ensureInternalLinks` `internalLinkState` `sheetLink` | 3 | 3 | 2 |
| `bigJsonGate.js` | 대용량 JSON 파서를 **인증된 요청에만** 태우는 게이트(v2.538). | `bigJsonStats` `sessionBigBodyAllowed` `bigJsonGate` | 2 | 2 | 12 |
| `bulkAdvice.js` | 대량 가져오기 실패를 **'텍스트의 어디를 어떻게 고쳐라'** 로 바꾼다(순수, v2.513). | `fieldOfIssue` `specialAdvice` `expectationFor` `tokenPos` `adviseRow` `preflightHints` | 2 | 2 | 5 |
| `bundleSha.js` | 업그레이드 번들 바이트의 sha256(같은 Buffer 는 한 번만 계산). v2.901(점검 P2): 엣지 자동 업그레이드 동기화가 돌 때마다 번들(수십 MB)을 동기로 읽고, 서명 판정과 push 헤더에서 sha256 을 **두 번** 계산했다(WeakMap 캐시가… | `bundleSha` | 2 | 2 | 1 |
| `configDir.js` | 설정 폴더 하나(leaf — path · url 만). `config.js` 와 보안 서비스 프로세스(`ossec/service/main.js`)가 같은 값을 쓴다. | `resolveConfigDir` | 2 | 2 | 0 |
| `dirPathGuard.js` | 관리자가 입력하는 '저장 디렉터리 절대경로' 검사(v2.629 AUTHZ2629-02). | `dirPathIssue` `SYSTEM_DIR_RE` `WIN_ABS_RE` `WIN_SYSTEM_NAMES` `WIN_SYSTEM_DIR_RE` | 2 | 1 | 3 |
| `exportPrefs.js` | 내보내기 화면의 '내 저장값'(계정별 기본값 + 1~5칸) 저장소 공장(v2.799). | `createExportPrefs` `SLOT_COUNT` `MAX_USERS` `NAME_MAX` | 2 | 2 | 3 |
| `fsType.js` | 게스트 파티션의 파일 시스템 종류 이름(v2.798 — VM 목록 내보내기 '파일 시스템 종류'). GuestDiskInfo.filesystemType(vSphere 7.0 이상이 준다고 추정 — 실물 미확인)·엣지가 보낸 값 모두 이 형식만 받는다: 영숫자·. _ -… | `fsTypeOf` | 2 | 2 | 0 |
| `invTime.js` | 인벤토리 수집 시각 → epoch ms(못 읽으면 null). **판정 코어 하나** — 엣지 인벤토리 정제(`collector/remoteInventory.js`)와 GPU 수 집계(`idrac/gpuCount.js`)가 같은 함수를 쓴다(2026-12-01 랙 10… | `invTimeMs` | 2 | 2 | 0 |
| `josa.js` | 이름 뒤에 붙는 조사(이/가 · 을/를 · 으로/로). 화면(web/src/views/tools/svcTree/svcSetText.js 의 tailOf)과 같은 판정이다 — server/test/josa.test.js 가 같은 입력으로 맞춘다. | `tailOf` `josa` `q` | 2 | 1 | 1 |
| `longTimer.js` | 긴 간격 타이머(v2.591 L2). | `every` `MAX_TIMER_MS` | 2 | 2 | 1 |
| `majority.js` | '다수 값'(같은 묶음에서 가장 많은 서버가 쓰는 값) 판정 하나(v3.45 물리서버 점검 — 펌웨어 기준선 · BIOS 설정 편차). | `majorityOf` `default` | 2 | 1 | 1 |
| `sshKeyStore.js` | 노드(중앙 · 엣지)가 스스로 만든 SSH 키로 비밀번호 없이 접속하기 위한 **키 파일 공장**(v2.976 — 집중 모니터링). | `publicKeyViewOf` `createSshKeyStore` `sshKeyDir` | 2 | 2 | 3 |
| `userDocWriter.js` | 사용자 데이터 JSON 파일 하나의 '디바운스 · 비동기 원자 쓰기 · 저장 확인 · 실패 재시도'(v2.881). | `createUserDocWriter` `WRITE_ERROR_TEXT` `RETRY_DEFAULTS` | 2 | 1 | 1 |
| `watchedJsonFile.js` | 사람이 정하는 작은 JSON 설정 파일(목록 하나)을 읽고 · 쓰고 · **세대**(적용한 내용이 바뀌면 오르는 수)를 따라가는 공용 틀. v3.80(실제 OS VM 성격 수동 지정)에서 스냅샷 보류(vmhygiene/holds.js — v3.77 재반증 r3770o… | `makeWatchedJsonFile` `WATCHED_RACY_MS` `WATCHED_RECHECK_MS` | 2 | 2 | 0 |
| `clientGone.js` | 받을 사람이 떠나면 그 요청의 AbortController 를 끊는다(랙 실장도 31회차 R31S-1 · 32회차 R32S-1 — 둘 다 재현). | `abortWhenClientGone` `_pendingOnSocketForTest` | 1 | 1 | 0 |
| `compress.js` | 경량 gzip 응답 압축 + ETag/304 미들웨어 — 외부 의존성 없이 Node 내장 zlib/crypto만 사용 (에어갭 배포 호환). res.json()을 감싸 큰 JSON 응답만 비동기 gzip한다(동기 gzipSync로 이벤트 루프를 막지 않음). res.s… | `compression` | 1 | 1 | 5 |
| `csp.js` | 콘텐츠 보안 정책(CSP) 문자열 도우미(보안 잔여 11-27 L13 — 순수 함수 · 다른 모듈을 import 하지 않는다). | `sameHostWsSources` `withConnectSources` `cspEnvNotes` | 1 | 1 | 1 |
| `loopLag.js` | 이벤트 루프 지연(lag) 모니터 — 대용량 동기 작업(수집 SOAP 파싱·집계·bulk write)이 메인 루프를 얼마나 오래 막는지 계측한다. docs/ARCH-HEAVY-JOB-ISOLATION.md §10-0 '계측 먼저'의 구현 — 실제 병목(수집 재구성 vs… | `startLoopLagMonitor` | 1 | 1 | 3 |
| `memAvailable.js` | 이 서버에서 **지금 새로 쓸 수 있는 메모리**(바이트). 리눅스는 `/proc/meminfo` 의 MemAvailable(커널이 회수 가능한 캐시까지 셈한 값)을 쓴다 — `os.freemem()`(MemFree)은 페이지 캐시를 뺀 값이라 한참 작게 나온다(여유가… | `parseMemAvailable` `memAvailableBytes` | 1 | 1 | 1 |
| `parseWorker.js` | worker_threads 워커 — RetrieveProperties 응답 XML의 정규식 파싱(CPU 바운드)을 메인 이벤트 루프 밖에서 수행한다. 28개 vCenter를 매 주기 수집할 때 수 MB XML을 메인 스레드에서 파싱하면 그동안 HTTP 응답/다른 vCe… | (없음) | 1 | 1 | 0 |
| `queryNormalize.js` | 쿼리스트링 정규화 — **`req.query` 의 모든 값은 문자열이다**(v2.575 BUG-22). | `normalizeQuery` `queryNormalizer` `default` | 1 | 1 | 23 |
| `releaseFile.js` | RedHat 계열의 /etc/redhat-release 처럼, CONFIG_DIR에 현재 포탈 버전을 한 줄로 명시하는 릴리스 파일(CONFIG_DIR/vmware-portal-release)을 기록한다. | `writeReleaseFile` `RELEASE_FILE` | 1 | 1 | 1 |
| `soapParsePool.js` | SOAP 파싱 워커 풀 — RetrieveProperties 응답의 CPU 바운드 정규식 파싱을 worker_threads로 오프로딩해 메인 이벤트 루프 블로킹을 없앤다(28+ vCenter·고RTT 환경에서 매 주기 파싱이 메인 스레드를 점유하면 HTTP 응답/다른… | `_setWorkerUrlForTest` `parseObjectContentAsync` `shutdownParsePool` `_poolInfo` `SOAP_PARSE_WORKERS_MAX` `RESPAWN_MAX` | 1 | 1 | 4 |
| `staticGzip.js` | 빌드 자산(해시 이름·불변)의 gzip 전송(v2.596, 감사 PERFWEB-02 — 실측). | `acceptsGzip` `createStaticGzip` `STATIC_GZIP_MAX_BYTES` | 1 | 1 | 3 |
| `walCheckpointerWorker.js` | WAL 체크포인트 워커 스레드 본체(v3.80 · 주 스레드 쪽은 walCheckpointer.js — 그 머리말이 규약이다). | `DEFAULT_TICK_MS` `DEFAULT_GAP_MS` `ADD_RETRY_MS` `isBusyError` | 1 | 1 | 3 |
| `xlsxChart.js` | exceljs 가 만든 .xlsx 에 **꺾은선 차트**를 넣는다(v2.661 — iDRAC 통합 추이 엑셀 내보내기). | `colLetter` `chartXml` `addLineCharts` `sheetRef` `PRST_DASH` | 1 | 1 | 1 |

## 웹 공용 컴포넌트 — `web/src/components/` (49)

사용처가 많은 순.

| 모듈 | 하는 일 | 내보내는 이름 | 사용처 | 영역 | 테스트 |
|---|---|---|---|---|---|
| `STable.jsx` | STable — `<table>` 대체 컴포넌트(v2.422, 사용자 요구 '데이터 조회 화면의 모든 표는 제목 클릭 정렬, 기억해줘'). | `STable` `default` | 392 | 18 | 11 |
| `ui.jsx` | 공용 UI 재수출 셸(v2.295 대형 파일 분할 · 모듈화 감사 2차 확정 #2·#7). 구 633줄 구현은 3개 파일로 이동했고 이 파일은 **순수 재수출만** 한다 — views/ 의 86개 소비자 import 경로가 바뀌지 않도록(SpecialTools v2.2… | `GpuBadge` `usageColor` `Kpi` `UsageCell` `StateBadge` `SeverityBadge` 외 10 | 352 | 13 | 6 |
| `Select.jsx` | 공용 드롭다운(v2.708) — 날 `<select>` 대신 이것을 쓴다(테스트가 날 select 를 금지한다). 기본으로 선택지를 보이는 글자 순으로 정렬하고 '전체·선택…' 같은 고정 선택지는 맨 위에 둔다(selectSort.js). 기간·심각도·권장 먼저처럼 *… | `default` | 241 | 12 | 1 |
| `boldText.jsx` | 서버가 만든 안내 문구의 `**강조**` 를 안전하게 굵게 렌더한다(v2.440). | `boldParts` `default` | 143 | 6 | 5 |
| `EscClose.jsx` | 모달 · 팝업 안에 두면 ESC 로 닫힌다 — 중첩 모달에서는 **가장 위(마지막에 열린) 모달 하나만** 닫는다. | `default` | 32 | 9 | 0 |
| `Modal.jsx` | ui.jsx(구 633줄)에서 분리(v2.295). 본문은 원본 164~190행 그대로. 단독 분리 이유: VmRemote/VmReconfig(EntityDetail 이 import)가 Modal 하나 때문에 ui.jsx 를 역참조하는 순환이 있었다(함수 선언 호이스팅… | `Modal` | 27 | 3 | 2 |
| `backdropClose.js` | 모달 배경(오버레이)을 눌러 닫기 — **누름과 뗌이 모두 배경**일 때만 닫는다(전체 점검 95회차 — Chromium 재현). | `backdropClose` | 25 | 5 | 2 |
| `primitives.jsx` | ui.jsx(구 633줄)에서 분리(v2.295 모듈화 감사 2차 확정 #2·#7). 본문은 원본 10~162·608~633행 그대로 이동(기능 변화 없음). | `GpuBadge` `usageColor` `Kpi` `UsageCell` `StateBadge` `SeverityBadge` 외 5 | 25 | 8 | 10 |
| `EntityDetail.jsx` | ui.jsx(구 633줄)에서 분리(v2.295). 본문은 원본 192~606행 그대로 이동. | `DRow` `VmIpPing` `HostVmsModal` `VmPartitionsSection` `VmCfgSection` `PerfcSection` 외 10 | 17 | 6 | 10 |
| `vmperf/vmPerfText.js` | VM · ESXi 호스트 성능 화면(v2.911 · 시안 docs/design/vm-perf ②~④)의 **순수** 보조(vitest 고정). 기간 · 지표 상수 · 값 글자 · 구간 통계 · 과거 창 계산(◀ 이전 · 슬라이더 · 날짜로 이동) · 차트 좌표 · CS… | `chartKeys` `fmtRate` `fmtVal` `rollupLabel` `fmtClock` `fmtHm` 외 24 | 13 | 2 | 3 |
| `DataList.jsx` | 공용 자동완성 목록(v2.708) — 날 `<datalist>` 대신 이것을 쓴다. 제안 목록을 글자 순으로 정렬한다(selectSort.js 와 같은 규칙). | `default` | 12 | 4 | 0 |
| `accessDeniedText.js` | 권한 거부(403) 안내 문구 생성 — 순수 함수만 둔다(AccessDenied.jsx 가 렌더). | `describePermission` `deniedRoleLabel` `deniedSubText` `buildRequestText` `errorBoxInput` `holdHttpInfo` 외 6 | 10 | 5 | 7 |
| `useNarrowScreen.js` | 좁은 화면 여부 훅(v2.987 — VmDistPanels.jsx 에서 옮김 · 물리서버 폴더와 함께 쓴다). matchMedia 가 없거나 던지면 넓은 화면으로 본다(SSR · 구형 브라우저). | `useNarrowScreen` | 9 | 5 | 0 |
| `pressable.js` | 누르는 카드 · 행(div · td)에 **키보드 접근**을 주는 props(v3.10.19 · 가상화 플랫폼 점검 7회차). - 마우스로만 열리던 div(onClick) 는 Tab 으로 닿지 않고 Enter · Space 로 열리지 않았다(허브 vCenter 카드 ·… | `onPressKey` `pressable` `PRESS_KEYS` | 8 | 3 | 1 |
| `VmMetrics.jsx` | '📈 성능 그래프 보기' 단추(VM · ESXi 호스트). v2.911(시안 docs/design/vm-perf ② · 사용자 컨펌 '개선'): 예전에는 여기의 MetricModal(900px 모달 · recharts · 지표마다 vCenter 로그인)을 띄웠다. 이제… | `VmMetricButton` `HostMetricButton` | 5 | 4 | 1 |
| `VmRemote.jsx` | (머리 주석 없음) | `VmRemoteButton` | 5 | 4 | 2 |
| `IpmsMatches.jsx` | (머리 주석 없음) | `IPMS_DENIED_TEXT` `default` | 4 | 1 | 4 |
| `serviceDownText.js` | '서비스 일시 미가용' 판정·문구(순수, v2.459). | `persistent503Body` `busy503Body` `reasoned503Body` `serviceDownKind` `headlineFor` `probeOutcome` 외 7 | 4 | 2 | 13 |
| `CsvBulkModals.jsx` | CSV 일괄 관리 공용 모달(v2.339) — 내보내기(비밀 포함 선택)·가져오기(검증 드라이런 → 덮어쓰기 확인 → 실행). 수집 서버 CSV(v2.338, Collectors.jsx)에서 자리잡은 UX 를 화면마다 복제하지 않게 엔드포인트/컬럼만 주입받는 형태로 일… | `CsvExportModal` `CsvImportModal` | 3 | 3 | 3 |
| `ErrorBoundary.jsx` | Catches render/runtime errors in its subtree so a single broken component never blanks the whole portal. Shows a small fallback (or a custom one). | `default` | 3 | 2 | 2 |
| `VmConsole.jsx` | VM remote-console launcher (원격 콘솔), mirroring the vSphere Client: - LAUNCH REMOTE CONSOLE → VMRC desktop app (vmrc:// URL) - LAUNCH WEB CONSOLE → HTML… | `VmConsoleButton` | 3 | 3 | 1 |
| `VmReconfig.jsx` | VM 사양 변경 버튼/모달 — vCPU·RAM 증설, 디스크 증설/추가, NIC 추가/삭제. 접근 권한은 기능 권한 'vm.reconfig'로 통제(기본 admin 전용, 권한 매트릭스에서 부여 가능). 안전: 증설만(감소·축소 차단은 서버에서도 강제), 변경 전 확인… | `VmReconfigButton` | 3 | 3 | 1 |
| `cpuModelText.js` | CPU 모델명 표시 문구(순수, v2.556). | `cpuModelText` `cpuModelCell` `CPU_MODEL_MAX` | 3 | 3 | 1 |
| `mentionText.js` | 댓글 @멘션 자동완성의 순수 판정(v2.907 · 시안 docs/design/wiki-mention ①②). | `mentionQueryAt` `mentionText` `applyMention` `mentionsInText` `MENTION_TOKEN_MAX` | 3 | 3 | 1 |
| `sortableText.js` | 표 자동 정렬의 순수 로직(v2.422, 사용자 요구 '모든 표에 제목 클릭 정렬'). DOM 없이 React 엘리먼트 트리만 다루므로 node 환경 테스트로 고정한다. STable.jsx 가 이 함수들로 헤더 클릭 → tbody 행 재정렬을 수행한다. | `textOf` `sortKeyOf` `isEmptyCellValue` `compareCellValues` `compareKeys` `cellText` 외 6 | 3 | 2 | 12 |
| `taskLabel.js` | 요청 경로 → **사람이 읽는 작업 이름**(v2.501) — 순수 함수. | `taskLabel` `secText` `taskRows` `visibleProgress` | 3 | 2 | 3 |
| `ExportPreviewModal.jsx` | 내보내기 미리보기 '크게 보기'(전체 화면 팝업, v2.801 — 승인 시안 ⑤ https://claude.ai/artifact/5PT9nUWUwMPTxwURq3xm1h). 사용자 요청(2026-10-27): "지금 미리보기 화면이 작은데, 미리보기를 전체화면으로 팝업… | `default` | 2 | 2 | 1 |
| `HostGpuPanel.jsx` | v2.650: 호스트 상세의 GPU 칸 — 사용률·온도·GPU 메모리 할당/사용·VM 별 동작(사용자 요청 "GPU 있는 서버는 GPU 사용율, GPU 온도, GPU 메모리 할당/사용율 붙여줘"). 서버 GET /tools/gpu/host(스냅샷·오버레이만 — 왕복 0… | `default` | 2 | 2 | 1 |
| `HostPowerPanel.jsx` | (머리 주석 없음) | `default` | 2 | 2 | 0 |
| `IdracTrendLinkButton.jsx` | 호스트 상세 '통합 성능 모니터링'(v2.676, 사용자 요청 "성능 그래프 보기 옆에 통합 성능 모니터링 메뉴 · hostname, TAG 넘버, IP 등으로 복합 조회해서 확실하게 연결"). 누르면 서버에 그 ESXi 호스트의 iDRAC 서버를 묻고 (`GET /a`… | `default` | 2 | 2 | 1 |
| `MentionBox.jsx` | MentionBox — '@' 자동완성이 붙은 글상자(v2.907 · 시안 docs/design/wiki-mention ①⑥⑦). 위키 댓글 · 이슈 댓글이 같이 쓴다. · 후보는 서버가 거른다(path 의 mentionables — 범위 · A3-02). 1자부터 ·… | `default` | 2 | 2 | 1 |
| `TaskWho.jsx` | '불러오는 중' 의 한 작업 줄 아래에 **누가 지연시키는가** 를 보인다(v2.583) — 사용자 요청: "불러오는 중… 이라는 메시지 나올 때 누가 이 메시지의 지연을 발생시켰는지 ID 도 같이 보여줘." | `default` | 2 | 1 | 0 |
| `UpgradeNotice.jsx` | '프로그램이 업그레이드되었으니 새로고침 하세요' 상자(v2.999 · 설계 docs/design/upgrade-reload ①③). 오류 경계(ErrorBoundary)가 '이 창의 판 ≠ 서버의 판' 이거나 화면 조각을 못 받은 오류일 때 그린다. ⚠ 주 번들에 둔다… | `useUpgradeVersions` `useSinceNotes` `UpgradeChanges` `RefreshIcon` `default` | 2 | 2 | 2 |
| `selectSort.js` | 드롭다운(&lt;select>) 선택지 정렬(순수, v2.708 — 사용자 요청 "모든 드롭박스 메뉴를 정렬해서 보이게, 앞으로 만드는 드롭박스도 정렬"). 화면은 `components/Select.jsx` 를 쓰고, 날 `<select>` 는 테스트가 금지한다. | `optionText` `isPinnedOption` `sortSelectChildren` | 2 | 1 | 1 |
| `vmperf/VmPerfView.jsx` | VM · ESXi 호스트 **성능** 화면(v2.911 · 시안 docs/design/vm-perf ②③④ · 사용자 컨펌 '개선' = 기본값). 예전 성능 모달(VmMetrics.jsx MetricModal — 지표 4 + 기간 5 버튼 한 줄 · datetime-l… | `default` | 2 | 1 | 3 |
| `AccessDenied.jsx` | AccessDenied — 권한 부족(403) 안내 화면. | `default` | 1 | 1 | 2 |
| `GlobalProgress.jsx` | 전역 진행 표시(v2.501) — 사용자 요구: "대기가 3초 이상이면 구체적으로 어떤 작업을 하는지 진행상태를 보여줄 것." | `default` | 1 | 1 | 0 |
| `Palette.jsx` | 헤더 ⌘K 찾기(v2.508 기능 · 탭 → v2.909 장비 · 기능 · 탭). | `rememberLastSearch` `takeLast` `default` | 1 | 1 | 3 |
| `ServiceDown.jsx` | ServiceDown — 서비스 일시 미가용(업그레이드 중·5xx·연결 실패) 안내 화면(v2.459). | `default` | 1 | 1 | 2 |
| `SessionExpiryGuard.jsx` | 세션 만료 경고 + 연장(v2.428). | `tokenExpiresAt` `default` | 1 | 1 | 2 |
| `WorldMap.jsx` | (머리 주석 없음) | `default` | 1 | 1 | 1 |
| `invSearchQuery.js` | 헤더 ⌘K '통합 장비 검색' 의 화면 쪽 순수 모듈(v2.909). | `splitPrefix` `withKindPrefix` `focusPlan` `listPlan` `normPlan` `recentKeyFor` 외 26 | 1 | 1 | 3 |
| `loadState.js` | 화면이 '비어 있는 이유' 를 정직하게 말하게 하는 판정(v2.509, 순수 모듈). v2.747: V4 셸 삭제로 version_4/loadState.js 에서 옮겼다(관제 콘솔이 쓴다). | `isTimeoutError` `isNetworkError` `loadPhase` `collectProgress` `loadText` | 1 | 1 | 1 |
| `palette.js` | 헤더 ⌘K 기능 찾기의 후보 목록과 매칭(v2.508, 순수). | `catsOfFrom` `tabEntries` `search` `flatten` `TAB_GROUP` | 1 | 1 | 2 |
| `tableKeys.js` | 표 행 React key 를 **고유하게**(v3.13.4 · 2차 루프 5회차). - DataTable 은 행 key 로 `r.id \|\| r.key \|\| i` 를 썼다. 라이선스 표는 가림 처리된 키(XXXXX-…-AAAAA)가 여러 vCenter 에서 같아 key… | `uniqueKeys` `baseRowKey` | 1 | 1 | 1 |
| `vmMetricsText.js` | 성능 모달의 조회 실패 판정(순수 — vitest 고정, v2.591 감사 F6). | `metricErrorState` `metricSkipText` `metricAuthStopText` `edgePortalHref` `stopsAutoRefresh` | 1 | 1 | 4 |
| `vmReconfigText.js` | VM 사양 변경 창(VmReconfig.jsx)의 순수 판정 — 변경 계획 · 확인 문구 · 못 읽은 현재 값. | `reconfigPlan` `reconfigSummary` `lockedItems` `numOr` `cpuKnown` `memKnown` 외 4 | 1 | 1 | 1 |
| `vmRemoteProbeText.js` | VM 원격 접속 버튼의 사전 도달성 점검 문구(순수 — 판정과 문구를 한 곳에 둔다). | `probeFailState` `probeRow` `probeTip` `probeColor` `probeFooter` | 1 | 1 | 2 |
| `worldMapText.js` | 지도(WorldMap) 툴팁 · 상세 창의 VM · 알람 문구(순수 — vitest 고정). | `vmOnText` `alarmText` | 1 | 1 | 2 |

## 웹 공용 훅 — `web/src/hooks/` (8)

사용처가 많은 순.

| 모듈 | 하는 일 | 내보내는 이름 | 사용처 | 영역 | 테스트 |
|---|---|---|---|---|---|
| `useHashTab.js` | 하위 탭을 URL 해시에 실어 **새로고침·북마크·뒤로가기에서 유지**한다(v2.438). | `useHashTab` | 46 | 4 | 2 |
| `hashTab.js` | 해시 라우팅의 하위 탭 계산(순수, v2.438). | `hashSegments` `isUnderBase` `tabFromHash` `buildHash` `movedTabHash` `legacyShellHash` 외 3 | 22 | 7 | 4 |
| `useLatest.js` | 늦게 도착한 이전 응답이 최신 화면을 덮어쓰지 못하게 하는 세대 가드(v2.447, 감사 B16). | `useLatest` `default` | 17 | 2 | 1 |
| `searchHandoff.js` | 화면 사이의 검색어 인계(v2.616, V5 통합 검색). | `onSearchHandoff` `handoffSearch` `handoffMany` `takeSearch` `stashForNewTab` `consumeNewTabHandoff` 외 3 | 9 | 4 | 1 |
| `useSearchHandoff.js` | 검색어 인계(hooks/searchHandoff.js, v2.616)를 받는 화면용 훅(v2.909 통합 장비 검색). | `useFocusHandoff` `default` | 8 | 2 | 0 |
| `useActiveTabInView.js` | 가로로 넘치는 탭 줄에서 **열린 탭이 보이게 그 줄만** 옮긴다(v3.10.16 · 가상화 플랫폼 점검 4회차). - 허브 탭 줄(HubTabs · v2.915)에 있던 규칙을 vCenter 상세 · 개체 보기(VM · 호스트)의 `.vcd-views` 도 쓰게 뺀… | `keepActiveTabInView` `default` | 4 | 4 | 1 |
| `useStickyOffset.js` | 화면 안에서 sticky 로 붙이는 바의 top 을 '숫자를 박지 않고' 정하기 위한 높이 측정 훅(v2.810). | `useStickyHeadH` `useBoxHeight` `STICKY_HEADS` | 2 | 2 | 1 |
| `useTreeDnd.js` | 트리 드래그앤드롭 상태 기계(v2.319, 모듈화 감사 #10). | `dropZone` `useTreeDnd` | 1 | 1 | 1 |

## 웹 공용 유틸 — `web/src/util/` (4)

사용처가 많은 순.

| 모듈 | 하는 일 | 내보내는 이름 | 사용처 | 영역 | 테스트 |
|---|---|---|---|---|---|
| `saveBlob.js` | 만든 파일(Blob)을 사용자 PC 에 내려받게 한다 — **공용 하나**(v3.17.5 · 2차 공통 기능 점검 4회차). | `saveBlob` `saveText` `default` | 38 | 7 | 1 |
| `fmt.js` | 공용 표시 포맷터(v2.319, 모듈화 감사 #9). | `fmtAgo` `num` `fmtDate` `fmtTime` `dec1` `fmtW` 외 3 | 27 | 4 | 3 |
| `copyText.js` | 글자를 클립보드에 복사한다 — **HTTP 포탈에서도 동작하는** 공용 판정(v3.10.1). | `copyText` `default` | 26 | 7 | 2 |
| `csv.js` | 클라이언트 CSV 내보내기 공통 유틸 — **수식 인젝션 가드**를 한 곳에 모은다. 서버(server/src/util/csv.js guardCell)·pyportal(hub/csvio.py)과 동일 정책: Excel/Sheets 는 `= + - @` (및 앞선 탭/C… | `guardCell` `csvCell` `toCsv` | 23 | 3 | 3 |

## 웹 최상위 공용 모듈 — `web/src/` (16)

사용처가 많은 순.

| 모듈 | 하는 일 | 내보내는 이름 | 사용처 | 영역 | 테스트 |
|---|---|---|---|---|---|
| `api.js` | v2.498: 진행 중 요청 레지스트리 + 장기 로딩(hang) 보고. perfClient 는 api.js 를 import 하지 않으므로 순환이 없다(설정 조회는 fetchJson 을 인자로 받는다). | `noteHttpError` `permissionInfoFor` `httpInfoFor` `unreadableDetail` `fetchJson` `postJson` 외 40 | 496 | 22 | 128 |
| `numOrNull.js` | `numOrNull`(웹) — '읽지 못한 수치' 를 0 으로 둔갑시키지 않는 단일 판정. | `numOrNull` `default` | 206 | 13 | 2 |
| `dayStamp.js` | 브라우저 쪽 날짜 표기(v2.582 BUG-3) — 내려받기 파일명·만료일은 **사용자의 로컬 날짜**다. `new Date().toISOString().slice(0, 10)` 은 UTC 날짜라 한국 시각 00:00~09:00 에는 **어제**가 된다 (보고서 파일명… | `dayStamp` `dateOnly` | 31 | 7 | 1 |
| `regions.js` | 지역(region) 목록 — 웹 단일 소스(v2.575 IMP-10). ⚠ 값은 서버 `server/src/util/regions.js` 와 **글자 그대로 같아야 한다**(웹은 서버 소스를 import 할 수 없어 복사가 불가피하다). `web/src/regions.`… | `REGIONS` `default` | 5 | 2 | 2 |
| `nicMacText.js` | 호스트 · VM NIC 표의 MAC 칸 글자(v3.65 · 사용자 2026-12-02 "그 세 곳도 MAC 가려줘"). 서버가 비관리자 판본에서 MAC 을 지우고 그 NIC 에 macHidden:true 를 단다(server/src/inventory/nicMacMask… | `nicMacCell` `MAC_HIDDEN_TEXT` `MAC_HIDDEN_TITLE` | 4 | 2 | 1 |
| `perfClientLogic.js` | 브라우저 성능 보고의 **순수 로직**(v2.498): 경로 정규화·장기 로딩 문구· 쿨다운/상한 판정. 웹 테스트는 node 환경(DOM 없음)이라 판정·문구는 여기서 회귀로 고정한다. | `normPath` `loadingText` `loadingView` `allowReport` `stallPayload` `statusPollTargets` 외 4 | 4 | 2 | 3 |
| `perfClient.js` | 진행 중 요청 레지스트리 + 장기 로딩 보고(v2.498). | `startReq` `ridOf` `endReq` `inflightSnapshot` `oldestInflightMs` `subscribeInflight` 외 7 | 3 | 2 | 10 |
| `upgradeNotice.js` | 업그레이드 뒤 '새로고침 하세요' 안내의 판정 코어(v2.999 · 사용자 요청 2026-11-13 · 설계 docs/design/upgrade-reload · 컨펌 '추천대로 전부 진행'). | `normVersion` `cmpVersion` `isStale` `markNoticeShown` `noteServerVersion` `subscribeUpgrade` 외 15 | 3 | 2 | 2 |
| `writeOutcome.js` | **상태를 버리지 않는 쓰기**(api.sendJsonStatus)의 결과 판정 한 벌(v3.80). 스냅샷 보류(views/tools/snapshots/snapText.js — v3.77 재반증 r3770i ~ r3770k 가 다듬은 규칙)에서 떼어 냈다. VM 성격… | `writeOutcome` `writeFailMessage` `statusWrite` | 3 | 1 | 1 |
| `chunkReload.js` | 업그레이드 뒤 옛 화면 조각(청크) 404 에서 빠져나오기(v2.977 전체 점검 · 화면 축 1번 — 재현). | `isChunkLoadError` `claimAutoReload` `reloadOnChunkError` `installChunkReload` `RELOAD_KEY` `RELOAD_GAP_MS` | 2 | 2 | 1 |
| `cmpVersion.js` | semver 형태 버전 비교. 서버 `server/src/util/cmpVersion.js` 와 **같은 규칙**(v2.826 — 웹에도 하나만 둔다): - 선행 `v`/공백을 벗긴다 · 세그먼트가 전부 숫자가 아니면 null(모르는 것 — **낮은 버전으로 보지 않는… | `parseVersion` `cmpParsed` `cmpVersion` `default` | 2 | 2 | 3 |
| `pwa.js` | PWA 부트스트랩 — 서비스워커 등록(설치 가능) + 위험 인시던트 브라우저 알림(폴링). 브라우저 푸시(VAPID) 없이도 세션이 떠 있는 동안 새 위험 경보를 데스크톱/모바일 알림으로 띄운다. 알림 권한은 사용자 제스처(인사이트 › 인시던트의 "알림 켜기")로 요청… | `registerPwa` `enableNotifications` `swReadyWithin` `startAlertNotifications` | 2 | 2 | 2 |
| `accountReset.js` | 로그아웃 · 계정 전환 때 '이전 계정이 이 창에 남긴 것' 을 비운다(전체 점검 129회차 A2 · A4). | `accountKeyOf` `noteAccount` `tokenChangeAction` `_resetAccountForTest` | 1 | 1 | 4 |
| `hostCapacity.js` | `hostCapacityKnown`(웹) — 호스트 용량(물리 코어 · CPU 총 MHz · 메모리 총량)을 읽었는가. | `hostCapacityKnown` `default` | 1 | 1 | 2 |
| `sessionActivity.js` | 서버측 세션 정리(2026-10-09 검토 S-05) — 로그아웃을 서버에 알리고, 서버측 유휴 만료의 기준인 '사용자 활동' 을 보낸다. | `createActivityPinger` `sendActivity` `serverLogout` `ACTIVITY_MIN_INTERVAL_MS` `ACTIVITY_EVENTS` | 1 | 1 | 1 |
| `usageTracker.js` | 기능 사용 추적(화면 쪽, v2.913 · 설계 docs/design/feature-usage §4.2·§4.6). | `usageKeyFromHash` `createUsageTracker` `sendUsage` `POLL_MS` `STABLE_MS` `BEAT_MS` 외 2 | 1 | 1 | 3 |

## 공용 위치 밖에서 널리 쓰이는 모듈 (142)

공용 위치(위 5곳) 밖에 있지만 사실상 공통 기능인 모듈이다. 새로 만들기 전에 함께 본다.

### 서버 (126)

**자기 영역 말고 5개 이상 영역**이 import 하는 모듈. 다른 영역 수가 많은 순.

| 모듈 | 하는 일 | 사용처 | 다른 영역 | 테스트 |
|---|---|---|---|---|
| `server/src/config.js` | (머리 주석 없음) | 614 | 102 | 306 |
| `server/src/store.js` | (머리 주석 없음) | 256 | 55 | 537 |
| `server/src/collector/registry.js` | Collector registry — the list of remote collector agents (one per datacenter) the central portal pulls power from. Stored in CONFIG_DIR/collectors.jso… | 100 | 40 | 69 |
| `server/src/mock/demo/flags.js` | 데모(DATA_SOURCE=mock) 모드 공용 판정(v2.708). | 135 | 38 | 6 |
| `server/src/security/secretVault.js` | 설정 파일 자격증명(비밀번호·SSH 키·토큰)의 저장 방식(평문/암호화) 중앙 모듈(v2.296). | 58 | 36 | 108 |
| `server/src/datacenter/store.js` | DataCenter(법인) 레지스트리 — vCenter의 '상위 개념'. | 87 | 24 | 68 |
| `server/src/vcenter/registry.js` | vCenter registry — read/write the managed list of vCenters in config/vcenters.json (the same file the live collector polls), with validation, password… | 43 | 24 | 27 |
| `server/src/alerts.js` | Alerting — evaluates threshold/condition rules against the current snapshot on an interval and pushes notifications to Slack(incoming webhook) and/or… | 34 | 24 | 45 |
| `server/src/audit.js` | Audit log — records security/operational actions (who did what, when) so the portal's write operations (VM 생성, 원격접속, 설정 변경 등)이 추적된다. Appended to CONFI… | 178 | 19 | 79 |
| `server/src/proxy/sshExec.js` | Small SSH helper built on ssh2: connect, run commands, and upload files via SFTP. Shared by the proxy auto-deploy and the agent auto-deploy features.… | 57 | 19 | 46 |
| `server/src/mail/service.js` | 포탈 공용 메일 발송 진입점 (v2.454). | 24 | 19 | 21 |
| `server/src/idrac/registry.js` | iDRAC registry — the managed list of Dell servers whose power draw we collect over Redfish. Stored in CONFIG_DIR/idrac.json (gitignored, 0600, holds c… | 52 | 18 | 142 |
| `server/src/vcenter/restClient.js` | (머리 주석 없음) | 25 | 18 | 41 |
| `server/src/vcenter/soapParse.js` | 순수(사이드이펙트 없음) SOAP 응답 파서 — worker_threads 워커에서도 재사용하기 위해 soapClient.js에서 분리했다. 여기에는 config/DB/네트워크 등 부수효과 있는 import를 절대 추가하지 말 것(워커가 로드할 때 부수효과가 워커 스레… | 29 | 17 | 20 |
| `server/src/mail/settings.js` | 포탈 공용 메일(SMTP) 설정 (`mail.json`, v2.454). | 30 | 16 | 26 |
| `server/src/mock/demo/edge.js` | 데모(DATA_SOURCE=mock) 엣지(수집 서버) 그룹(v2.708). | 37 | 15 | 3 |
| `server/src/metrics/unreadVcenters.js` | '지금 값' 으로 쓰지 않는 vCenter 와 그 사유(순수 leaf — import 0). | 24 | 15 | 10 |
| `server/src/security/emergencyStop.js` | 긴급중단(Emergency Stop) — 2인 승인(관리자 2명 OTP)으로만 켜고/끄는 전역 수집 정지 스위치. | 16 | 14 | 15 |
| `server/src/agent/envTimeout.js` | 호환 재수출(v2.613 DEPS2613-01) — 본체는 `util/envTimeout.js` 로 옮겼다. config.js 가 agent/ 를 import 하는 방향(설정 leaf → 엣지 워커 디렉터리)이 잠재 순환의 씨앗이었고, agent/ 밖 18개 파일이 이… | 38 | 13 | 2 |
| `server/src/storage/registry.js` | 스토리지 장비 등록부(v2.302). | 37 | 13 | 57 |
| `server/src/security/tlsTrust.js` | 장비 TLS 상대 인증(2026-10-09 검토 S-02) — 자격증명을 보내는 HTTPS 연결이 **정말 그 장비인지** 확인한다. | 21 | 13 | 21 |
| `server/src/insights/analysisServers.js` | 서버 분석 공용 — iDRAC 등록부(중앙) + 위임 법인의 원격 인벤토리 병합·법인 귀속·필터(v2.579 에 `routes/admin/shared.js` 에서 분리, ARCH-04). | 23 | 12 | 7 |
| `server/src/gpu/settings.js` | GPU 게스트 수집 설정 — 어떤 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS 계정으로 모니터링할지, 폴링 주기/동시성/타임아웃, 그리고 vCenter별 게스트 OS 자격증명을 보관한다. config/gpu-guest.json (gitignore, 060… | 17 | 12 | 57 |
| `server/src/bmstor/registry.js` | 베어메탈 스토리지 서버 목록 + 설정(v2.340). CONFIG_DIR/bm-storage.json (0600, 원자적 쓰기, 손상 보존, v2.296 비밀 봉인) — 수집 서버/배포 대상 레지스트리와 동일 계약. | 33 | 11 | 125 |
| `server/src/central/inventory.js` | 사이트 위임 수집 — 중앙(OC2) 측 인벤토리 캐시. | 26 | 11 | 41 |
| `server/src/runtime-settings.js` | Runtime-adjustable settings that can be changed from the portal UI (and persisted), overriding the env defaults. Currently: the data source (mock \| li… | 23 | 11 | 45 |
| `server/src/vcenter/collectTarget.js` | '이 포탈이 직접 로그인해 수집하는 vCenter 인가' 판정(순수 · import 0) — v2.732(점검 2회차 B4-01). | 13 | 11 | 2 |
| `server/src/auth/auth.js` | (머리 주석 없음) | 171 | 10 | 87 |
| `server/src/auth/addressMask.js` | 비-admin 응답에서 장비 관리 주소·계정명을 가린다(v2.599 AUTHZ-2599-03). | 62 | 10 | 22 |
| `server/src/idrac/invCache.js` | Cache of the latest hardware/firmware inventory collected per iDRAC server. Inventory is mostly static, so it is refreshed on a slow cadence and persi… | 29 | 10 | 26 |
| `server/src/mock/generator.js` | Deterministic-ish mock data generator that simulates a large, globally distributed VMware estate. It produces the same normalized shape as the live vC… | 25 | 10 | 28 |
| `server/src/collector/remoteInventory.js` | Remote (edge-collected) iDRAC server inventory, pulled from collector agents' /api/collector/export (the `servers` field). Keyed by collectorId so eac… | 24 | 10 | 36 |
| `server/src/storage/store.js` | 이 노드가 수집한 최신 스냅샷 보관(v2.302). deviceId → NormalizedSnapshot. 재시작 후에도 마지막 뷰가 비지 않게 파일로 영속 (자격증명 없음 — 정규화 스냅샷만. 그래도 계정 목록이 있어 0600 + gitignore). 시계열(용량 추… | 22 | 10 | 21 |
| `server/src/logs/db.js` | vCenter 이벤트 로그 장기 보관 DB. vCenter는 이벤트를 단기간만 보관하므로, 포탈이 주기적으로 수집해 여기 누적한다. Node 내장 SQLite(--experimental-sqlite) 우선, 없으면 NDJSON 폴백. 중복은 (vcenterId, key… | 20 | 10 | 53 |
| `server/src/vcenter/soapClient.js` | vim25 SOAP collector — gathers REAL host/VM/datastore metrics that the vSphere REST list endpoints do not expose (CPU/memory capacity & live usage, da… | 20 | 10 | 58 |
| `server/src/collector/state.js` | In-memory state for distributed collection on the CENTRAL portal: the merged host→power map pulled from remote collector agents, plus per-collector st… | 25 | 9 | 36 |
| `server/src/sanswitch/registry.js` | SAN 스위치 등록부(v2.410). | 19 | 9 | 64 |
| `server/src/idrac/poller.js` | Portal-embedded iDRAC power poller. On an interval it reads current power from every enabled registered Dell server (Redfish) and appends a sample to… | 17 | 9 | 36 |
| `server/src/perf/monitor.js` | 서버 성능 측정기(v2.498). 요청 지연·이벤트 루프 정체·진행 중 요청을 **상시 O(1)** 로 계측하고, 임계를 넘은 것만 남긴다. 설정 › 서버 성능 측정 화면(/api/admin/perf)이 이 값을 읽는다. | 14 | 9 | 5 |
| `server/src/gpu/poller.js` | GPU 게스트 폴러 — 설정에서 선택한 법인(vCenter)의 패스쓰루 GPU VM을 게스트 OS 계정으로 폴링해 사용률을 수집한다. 결과는 gpu/store.js 오버레이에 저장되어 /tools/gpu 와 metrics 샘플러가 사용한다. | 11 | 9 | 21 |
| `server/src/bmusage/onboard/refs.js` | 키볼트에서 접속 계정 받기(resolveOsAuth · withResolvedAuth). 베어메탈 서버에 로그인하는 기능은 계정을 스스로 읽지 않고 여기서 받는다. | 22 | 8 | 46 |
| `server/src/central/storageEdge.js` | 엣지들이 push 한 스토리지 스냅샷의 중앙 보관(v2.302). agent → { at, devices:[NormalizedSnapshot] }. 파일 영속: central-agent-storage.json (central-agent-* 는 .gitignore 와일드… | 18 | 8 | 22 |
| `server/src/clustercfg/analyze.js` | 특수 기능 '클러스터 HA·DRS 점검'(도구 키 `cluster-check`, v2.701) 판정(순수). 입력은 스냅샷 vCenter 배열(vc.clusterCfg = clustercfg 캐시)과 호스트 배열. vCenter 왕복 0. | 14 | 8 | 7 |
| `server/src/gpu/guestops.js` | VMware Tools 게스트 작업으로 게스트 OS 안에서 nvidia-smi를 실행해 GPU 사용률을 수집한다(패스쓰루 GPU는 ESXi에서 안 보이므로 게스트에서만 알 수 있음). | 14 | 8 | 31 |
| `server/src/metrics/sampler.js` | Metrics sampler — on an interval, snapshots host temperature and GPU utilization (per host + per-cluster/per-vCenter averages) and datastore used GB i… | 14 | 8 | 33 |
| `server/src/sanswitch/store.js` | 이 노드가 수집한 최신 스냅샷 보관(v2.410, storage/store.js 와 동일 철학). deviceId → NormalizedSwitchSnapshot. 재시작 후에도 마지막 화면이 비지 않게 파일로 영속 (자격증명 없음 — 정규화 스냅샷만. 그래도 0600… | 14 | 8 | 24 |
| `server/src/mock/demo/users.js` | 데모(DATA_SOURCE=mock) 합성 데이터: '사용자·게스트' 묶음(v2.708). | 13 | 8 | 1 |
| `server/src/collector/datacenterMatch.js` | 수집기(에이전트)를 등록된 DataCenter(법인)에 매칭하는 순수 함수. collector.datacenter 라벨 / collector.id / collector.name 후보를 순서대로 보고, DataCenter의 id 또는 name과 대소문자 무시로 일치하면… | 12 | 8 | 3 |
| `server/src/ossec/acctGate.js` | **게스트 계정 판정 코어**(공용 — OS 보안 점검 실행기 · OS 판별 `inventory/osScanner.js` · 게스트 조사 `security/guestScanScheduler.js` · 13회차부터 심층 검색 게스트 탐침 `search/deepSearch`… | 12 | 8 | 25 |
| `server/src/vcenter/authStopGate.js` | 주문형 vCenter 성능 조회가 **인증 실패 정지**(vcAuthGuard)를 따르게 하는 공용 판정(v2.733 점검 3회차 C3-01). | 10 | 8 | 9 |
| `server/src/security/certMonitor.js` | TLS 인증서 만료 감시 — 등록된 vCenter·NSX Manager의 443 인증서를 주기적으로 프로브해 만료일(D-90 경고 / D-30 위험)을 추적한다. 28개 vCenter 규모에서 수동 추적이 불가능한 항목(커뮤니티 단골 장애: vCenter STS/머신… | 9 | 8 | 8 |
| `server/src/dscfg/collect.js` | 데이터스토어 운영 속성 갱신(v2.700 — A17). 인벤토리 수집 한 주기 안에서 오래된 DS 부터 상한만큼. 캐시는 vmcfg 처럼 인메모리이고 DS 전용이다(다른 캐시의 prune 이 지우지 않게). 실패는 격리한다. | 8 | 8 | 3 |
| `server/src/auth/demoGuest.js` | 데모(mock) 모드의 내장 데모 계정 접근 규칙(v2.716). | 101 | 7 | 27 |
| `server/src/cvp/registry.js` | Arista CloudVision(CVP) 서버 등록부(v2.608). | 31 | 7 | 67 |
| `server/src/svcmon/store.js` | 성능점검 대상/폴더 저장소 — `CONFIG_DIR/svcmon.json` 전용 파일(포탈 코어와 분리). | 22 | 7 | 32 |
| `server/src/central/agentTokens.js` | 엣지(에이전트)별 개별 central 토큰 — 공유 CENTRAL_TOKEN 1개의 광역 스코프를 좁힌다. | 18 | 7 | 88 |
| `server/src/idrac/scanRanges.js` | 법인(DataCenter)별 iDRAC 스캔 대역 저장소 — 각 법인에 귀속된 iDRAC IP 대역과 그 대역 스캔에 쓸 iDRAC 계정/비밀번호를 저장한다. 주기 스캐너(scanPoller)가 이 대역을 돌며 Dell iDRAC을 자동 발견·등록(해당 법인으로 귀속… | 17 | 7 | 35 |
| `server/src/vcenter/dsBrowse.js` | 데이터스토어 브라우즈 (v2.276) — 데이터스토어 상세에서 ① 어떤 VM 이 할당돼 있는지, ② 실제 어떤 파일들이 있는지 보여준다. | 17 | 7 | 4 |
| `server/src/logs/coverage.js` | '이 포탈이 지금 vCenter 이벤트를 직접 수집하지 않는 vCenter' 판정 한 벌(v2.733 — 점검 3회차 C1-01). | 14 | 7 | 3 |
| `server/src/upgrade/signature.js` | 업그레이드 번들 배포자 서명 검증의 **런타임 판정 하나**(검토 S-10, v2.730). | 14 | 7 | 13 |
| `server/src/idrac/service.js` | Glue between the iDRAC registry (which server maps to which ESXi host) and the power-sample DB. Provides host-name → power lookups for the API and the… | 12 | 7 | 11 |
| `server/src/bmstor/poller.js` | 베어메탈 스토리지 주기 수집(v2.340). | 11 | 7 | 35 |
| `server/src/central/sanSwitchEdge.js` | 엣지들이 push 한 SAN 스위치 스냅샷의 중앙 보관(v2.410). agent → { at, devices:[스냅샷] }. 파일: central-agent-sanswitch.json (central-agent-* 는 .gitignore 와일드카드로 이미 커밋 차단)… | 11 | 7 | 15 |
| `server/src/gpu/sshCollect.js` | SSH 기반 GPU 게스트 수집 — VMware Tools 게스트작업(VGAuthService) 대신 게스트 IP로 직접 SSH 접속해 nvidia-smi를 실행하고 stdout을 읽는다. | 11 | 7 | 32 |
| `server/src/vmtrack/db.js` | VM 수량 추이 전용 시계열 DB(v2.345, 사용자 요구: "별도의 DB 를 만들어서 트래킹"). CONFIG_DIR/vm-track.db (업그레이드에 보존). node:sqlite 사용 — 없으면 기능을 비활성으로 정직하게 보고한다(NDJSON 폴백을 두지 않는… | 11 | 7 | 21 |
| `server/src/collectWorker/sideRows.js` | 작업자가 수집한 vCenter 의 '구성 캐시 상태 줄' 보관(포탈 쪽 · 순수 — 다른 모듈을 불러오지 않는다). | 8 | 7 | 2 |
| `server/src/pdu/poller.js` | PDU 주기 수집. | 8 | 7 | 16 |
| `server/src/auth/scope.js` | 사용자 데이터 범위(scope) 해석 — "이 사용자가 볼 수 있는 vCenter"를 계산한다. scope = { vcenters:[id...], regions:[name...] }. 둘 다 비면 제한 없음(전체). 명시 vCenter + 지정 리전에 속한 모든 vCe… | 121 | 6 | 9 |
| `server/src/bareos/settings.js` | Bareos 연동 설정(v2.820 · v2.823 법인별 Director). 파일: CONFIG_DIR/bareos.json (0600 · 원자적 쓰기 · 비밀 봉인). | 33 | 6 | 51 |
| `server/src/cvp/db.js` | CloudVision(CVP) 수집 전용 DB(v2.608, 사용자 요청 "데이터 용량이 많으니까 별도의 DB 로"). | 22 | 6 | 52 |
| `server/src/mock/demo/storage.js` | 데모(DATA_SOURCE=mock) 스토리지 그룹(v2.708). | 17 | 6 | 9 |
| `server/src/central/edgeRecord.js` | 엣지가 push 한 **장비 스냅샷 원소**의 수신 정리와, 그 보관 파일의 쓰기(v2.599). | 16 | 6 | 10 |
| `server/src/partfault/types.js` | 물리 파트 장애의 **공용 계약**(순수, v2.547). | 16 | 6 | 11 |
| `server/src/sshaccess/loginMark.js` | ‘로그인은 됐다’ 표시(점검 1회차 R2 · T4 · 2회차 상태 Q1(b)). | 16 | 6 | 6 |
| `server/src/vmclone/store.js` | VM 복제(백업식) 잡 저장소(v2.299). | 16 | 6 | 26 |
| `server/src/ipam/ledger.js` | IPAM ledger builder — turns a snapshot into a per-center IP record list. Shared by the /tools/ipam API and the SQLite exporter so both stay in sync. | 15 | 6 | 28 |
| `server/src/isidu/digestRules.js` | 아이실론 디렉터리 사용량 **종합 메일**의 순수 규칙(v2.742). 파일·타이머·메일 발송 없음. | 15 | 6 | 11 |
| `server/src/bmusage/commonTag.js` | 서비스 태그를 **전역 열쇠**로 써도 되는가(2차 재확인 G1) — 판정 하나(순수). | 14 | 6 | 3 |
| `server/src/isidu/mailRules.js` | 아이실론 디렉터리 사용량 결과 메일의 순수 규칙(v2.738). settings.js·notify.js·테스트가 같이 쓴다. import 는 순수 잎 모듈 둘뿐이다(xferspeed/schedule.js · util/numOrNull.js) — digestRules.j… | 14 | 6 | 9 |
| `server/src/corelicense/analyze.js` | 특수 기능 '코어 라이선스 산정'(도구 키 `core-license`, v2.703 — A13) 판정(순수). 입력은 스냅샷(vcenters·hosts·datastores). vCenter 왕복 0. | 13 | 6 | 12 |
| `server/src/agent/deploy.js` | iDRAC-scan collector agent auto-deploy. The central portal pushes its offline install package to a fresh Rocky 9 host over SSH, runs install.sh, injec… | 12 | 6 | 12 |
| `server/src/issues/store.js` | 이슈 트래커 저장소(v2.864). 포탈 공용 이슈(장애·작업·요청·개선)를 등록하고 담당자에게 할당해 끝날 때까지 추적한다. | 12 | 6 | 22 |
| `server/src/vmchanges/eventDetail.js` | VM 이동 이력(A7)·구성 변경(A8) — 이벤트 본문에서 화면이 쓰는 몇 필드만 뽑는다(v2.702, 순수). vCenter 이벤트 수집(vcenter/soapClient.js parseEventsXml)이 이 함수를 불러 행에 `detail`(JSON) 을 싣는다… | 12 | 6 | 6 |
| `server/src/focusmon/service.js` | 이 노드의 집중 모니터링을 묶는다(v2.976): 키 · 중앙 직접 수집기 · 1초/10초 틱 · 수집 시작/끝 · 엣지 깨우기. | 9 | 6 | 25 |
| `server/src/insights/fleetInventory.js` | 통합 서버 인벤토리 — iDRAC/OME에서 수집한 물리 서버와 vCenter ESXi 호스트를 한 데 묶어 '가상화 호스트'와 '베어메탈 서버'로 분류한다. | 9 | 6 | 10 |
| `server/src/security/peerTrust.js` | 장비 상대 신뢰 저장소(2026-10-09 검토 S-01 SSH 호스트키 · S-02 TLS 인증서) — '이 주소의 장비가 정말 그 장비인가'. | 7 | 6 | 27 |
| `server/src/bmusage/onboard/keyStore.js` | SSH 키 저장소 + 법인 공통 계정(7b단계 · 설계 PROFILES §18 'SSH 키 저장소' · §19 자격증명). | 20 | 5 | 74 |
| `server/src/auth/permissions.js` | 기능별 권한(Permission) 프레임워크 — "모든 기능에 대해 역할별 권한을 켜고 끈다". | 19 | 5 | 26 |
| `server/src/isidu/settings.js` | 아이실론 디렉터리 사용량 수집 대상 설정(v2.736). | 17 | 5 | 26 |
| `server/src/cvp/parse.js` | Arista CloudVision(CVP) 응답 파서(순수 함수, v2.608). | 14 | 5 | 25 |
| `server/src/cvp/settings.js` | CloudVision(CVP) 수집 설정(v2.608). 파일: CONFIG_DIR/cvp-settings.json(비밀 없음). | 14 | 5 | 19 |
| `server/src/metrics/db.js` | Generic metrics time-series store (host temperature, datastore usage, GPU utilization …). Mirrors the iDRAC power DB: Node built-in SQLite when the --… | 14 | 5 | 41 |
| `server/src/idrac/db.js` | Time-series storage for iDRAC power samples. | 13 | 5 | 31 |
| `server/src/idrac/roomTemp.js` | 법인 전산실 운영 온도(v2.383) — 흡기·배기·CPU 온도를 **법인(DataCenter)별로 종합**한다. | 12 | 5 | 4 |
| `server/src/partfault/db.js` | 파트 장애 이력 DB(v2.547, 스키마 v2 는 v2.548). 파일 `part-faults.db`. | 12 | 5 | 17 |
| `server/src/sanswitch/poller.js` | SAN 스위치 수집 폴러(v2.410). 이 노드 몫 장비(registry.devicesForThisNode)를 주기 수집해 store 에 최신 스냅샷을 둔다. | 12 | 5 | 32 |
| `server/src/storage/intervals.js` | 스토리지 수집 주기(중앙에서 엣지 설정, v2.409). | 12 | 5 | 18 |
| `server/src/storage/latestSnapshots.js` | 로컬 수집분 + 엣지 push 분을 장비(deviceId)마다 **최신 collectedAt 하나**로 합친다 (v2.599 EDGE2599-02 — 순수 모듈). | 12 | 5 | 1 |
| `server/src/bmusage/onboard/bindRule.js` | '저장 비밀(공통 계정 · SSH 키)을 주소에 묶는가' 판정 코어 **하나**(순수 · 의존 없음 · 7b r3 — 재검증 R-N1). | 10 | 5 | 40 |
| `server/src/central/fleet.js` | 엣지 베어메탈 집계 — 중앙(OC2) 측 캐시. | 10 | 5 | 30 |
| `server/src/nsx/store.js` | In-memory NSX aggregator + poller. Mirrors the vCenter store design: each NSX Manager is polled in parallel with a per-manager timeout so one slow/ hi… | 10 | 5 | 13 |
| `server/src/upgrade/packageSettings.js` | Web-editable package source settings — lets an admin change the package repository URL (PACKAGE_BASE_URL), download directory, and optional token from… | 10 | 5 | 7 |
| `server/src/vmclone/dispatch.js` | VM 백업 센터의 **법인(엣지) 위임**(v2.793, 중앙 쪽). | 10 | 5 | 12 |
| `server/src/collector/puller.js` | Central-portal puller: periodically fetch each registered collector agent's /api/collector/export and merge its host→power into shared state. Per-host… | 9 | 5 | 26 |
| `server/src/collector/transportPolicy.js` | 중앙 ↔ 엣지 URL 의 **전송 보호 정책**(2026-10-09 검토 S-09, 그룹 J). | 9 | 5 | 1 |
| `server/src/mail/kinds.js` | 메일 발송 종류 카탈로그 (순수 모듈, v2.454). | 9 | 5 | 11 |
| `server/src/pdu/registry.js` | PDU(APC Rack PDU 2G) 장비 등록 — `CONFIG_DIR/pdu-devices.json`(0600). | 9 | 5 | 29 |
| `server/src/svcmon/poller.js` | 성능점검 폴러 — 만기 항목만 골라 워커 풀에 넘긴다. | 9 | 5 | 11 |
| `server/src/upgrade/manager.js` | Orchestrates the auto-upgrade feature for the running portal: tracks the last check, runs the optional background watcher (local folder + remote sourc… | 9 | 5 | 25 |
| `server/src/cvp/poller.js` | CloudVision(CVP) 주기 수집(v2.608). 이 노드 몫 CVP(registry.serversForThisNode — 중앙: agent 없음 · 엣지: 자기 이름)를 읽어 DB 에 적재한다. | 8 | 5 | 22 |
| `server/src/idrac/scanPoller.js` | iDRAC 자동 발견 폴러 — vCenter별로 저장된 IP 대역을 주기적으로 스캔해 Dell iDRAC을 발견하고 해당 vCenter로 자동 등록한다(IPMS의 주기 IP 스캔과 같은 사용 흐름). | 8 | 5 | 26 |
| `server/src/insights/fleetRev.js` | 플릿 분류/귀속 변경 리비전 카운터. | 8 | 5 | 3 |
| `server/src/vcinfo/collect.js` | vCenter 알람 · 최근 작업 · 권한 목록 갱신(v2.898). 인벤토리 수집 한 주기 안에서(soapClient runAux) vCenter 마다 종류별 주기로 한 번. 캐시는 인메모리다(재시작 뒤 첫 주기에 다시 읽는다). 실패는 격리한다(인벤토리 수집은 성공… | 8 | 5 | 9 |
| `server/src/vmhygiene/analyze.js` | 특수 기능 'VM 구성 점검'(도구 키 `vm-hygiene`, v2.698) 판정(순수). 입력은 스냅샷 VM 배열(vm.cfg·vm.dev = v2.697 B10 캐시 + 스냅샷·Tools 필드)과 설정(vmhygiene/settings.js). vCenter 왕복… | 8 | 5 | 7 |
| `server/src/edgelog/redact.js` | 엣지 상태·로그를 중앙으로 보내기 전에 **비밀을 지운다**(v2.549). | 7 | 5 | 12 |
| `server/src/edgelog/spec.js` | 엣지 포탈의 **진행상태**를 어디서 읽는지 적은 표(순수 데이터, v2.549). | 7 | 5 | 23 |
| `server/src/nsx/registry.js` | NSX Manager registry — read/write the managed list in CONFIG_DIR/nsx.json, with validation, password redaction, and a connectivity test. Edited throug… | 7 | 5 | 21 |
| `server/src/reports/compliance.js` | 버전/패치 준수 리포트 — VMware Tools 상태·VM 하드웨어 버전·ESXi 버전 분포를 스냅샷만으로 집계한다. toolsStatus(RUNNING/NOT_RUNNING)가 아니라 toolsVersionStatus(guestToolsNeedUpgrade 등)를… | 7 | 5 | 4 |
| `server/src/auth/ad.js` | Active Directory (LDAP) authentication — UPN simple bind + group→role mapping. | 6 | 5 | 12 |
| `server/src/contention/cache.js` | CPU 경합·디스크 지연 캐시(v2.706 C2·C3) — vCenter 별 · moref 별 최근 5분 창 요약. 인메모리다. 재시작하면 비고 몇 주기에 걸쳐 다시 찬다 — 그동안 vm.perfc 가 없으면 화면은 '아직 측정하지 않았습니다' 라고 말한다(0 으로 채… | 6 | 5 | 4 |
| `server/src/security/keepSealed.js` | **지금 키로 못 연 비밀번호의 암호문을 저장이 지우지 않게 한다**(파일을 통째로 다시 쓰는 등록부의 쓰기 직전). | 6 | 5 | 1 |
| `server/src/vmcfg/cache.js` | VM 구성 속성 캐시(B10, v2.697) — vCenter 별 · VM moref 별. 인메모리(재시작하면 비고 몇 주기에 걸쳐 다시 찬다 — 그동안 vm.cfg 가 없으면 화면은 '수집 중' 이라 말한다. 0·false 로 채우지 않는다). 종류(kind): cf… | 6 | 5 | 9 |
| `server/src/bulletin/store.js` | 접속 공지(팝업)와 게시판 글 저장소(v2.722). | 5 | 5 | 9 |
| `server/src/clustercfg/collect.js` | 클러스터 HA·DRS 구성 갱신(v2.701 — A6). 인벤토리 수집 한 주기 안에서 오래된 클러스터부터 상한만큼. 캐시는 인메모리이고 클러스터 전용이다(다른 캐시의 prune 이 지우지 않게). 실패는 격리한다(인벤토리 수집은 성공). configurationEx… | 5 | 5 | 3 |
| `server/src/relaycheck/poller.js` | HAProxy 경로 주기 점검(v2.429). CLAUDE.md 폴러 규약: 재진입 가드 + 동시 점검 제한 + 대상당 타임아웃 + startAdaptiveTimer(설정 변경이 재시작 없이 먹음). 상태 전이(정상↔실패, 연속 failStreak 회)에 알림 채널 발… | 5 | 5 | 10 |
| `server/src/vcenter/vmExport.js` | VM 전체 정보 내보내기 (특수 기능, v2.275 → v2.799 '필요한 항목만 고르기') — 선택한 vCenter 의 VM 을 고른 항목만 한 행으로 펼친다. RVTools 의 탭 체계(vInfo·vCPU·vMemory·vDisk·vPartition·vNetwor… | 5 | 5 | 12 |

### 웹 (16)

다른 영역 5개 이상 **또는 사용처 20개 파일 이상**인 모듈(도구 화면이 한 폴더 `views/tools` 에 모여 있어 영역 수만으로는 가를 수 없다). 사용처가 많은 순.

| 모듈 | 하는 일 | 사용처 | 다른 영역 | 테스트 |
|---|---|---|---|---|
| `web/src/views/changeResult.js` | v2.731(점검 1회차 A5-01): 변경 요청 응답 판정 — 순수 모듈(화면·테스트가 같이 쓴다). | 69 | 5 | 8 |
| `web/src/views/unitText.js` | 값 + 단위 표기 — **값이 없으면 단위를 붙이지 않는다**(v2.575 BUG-20). | 64 | 9 | 3 |
| `web/src/views/tools/relTime.js` | 상대시각 문구 — **공용 코어** (v2.574 IMP-03). | 58 | 4 | 2 |
| `web/src/views/tools/toneVar.js` | toneVar — 판정 톤(`ok`/`warn`/`bad`, 또는 진단 어휘 `green`/`amber`/`red`) → CSS 색 변수. **공용 코어** (v2.613 DEPS2613-11). 예전에는 `bmUsageText`·`edgeLogText`·`partFa`… | 41 | 2 | 1 |
| `web/src/views/settingsUnread.js` | 112회차(설정 화면 스윕 — 106회차 R3 · R4 와 같은 꼴): '서버가 설정 파일을 읽지 못한 동안의 조회' 를 화면이 다루는 공용 판정(순수 — 화면 · vitest 가 같이 쓴다). | 38 | 3 | 5 |
| `web/src/views/SettingsUnreadBanner.jsx` | 112회차: 설정 파일을 못 읽은 동안의 조회 안내(문구 · 판정은 settingsUnread.js — 순수). 표지가 없으면 아무것도 그리지 않는다. onRecheck 가 있으면 ‘다시 확인’ 버튼을 둔다(주기 조회가 없는 화면 — 다시 읽혔는지 사용자가 확인한다). | 30 | 2 | 2 |
| `web/src/views/tools/shared.jsx` | SpecialTools.jsx(구 5,070줄)에서 분리(v2.282 대형 파일 분할). 본문은 원본 그대로 이동. | 29 | 1 | 6 |
| `web/src/views/blankOr.js` | 숫자 입력칸 → 요청 값(v2.596, 감사 CLAMP2596-02·05). 빈 칸은 **보내지 않는다**(undefined — JSON 에서 빠진다) — `Number('')` 는 0 이라 '임계 끔'·'보존 무제한' 으로 둔갑했다. 서버도 빈 값을 미지정으로 받지만… | 27 | 3 | 1 |
| `web/src/views/loadErrorText.js` | 결정(56~75 남긴 것) G2: 설정 · 저장소 파일을 못 읽은 동안의 화면 표지 문구(순수 — vitest 가 고정한다). 서버 공용 로더(server/src/util/jsonFileLoad.js)의 표지 `{ reason, at, readError }` 를 받는다… | 26 | 2 | 5 |
| `web/src/views/droppedSecretText.js` | 저장 비밀 폐기 안내(v2.607, 감사 WEB2607-03 · LEFT2607-07). | 21 | 3 | 3 |
| `web/src/views/keyvault/kvText.js` | 키볼트 화면의 공용 문구(순수). 판정은 서버가 한다(server/src/keyvault/view.js · adapters) — 여기서는 받은 상태를 말로 옮긴다. 못 읽은 수는 0 이 아니라 ‘모름’ · ‘—’ 다. 설계 docs/design/key-vault(시안… | 21 | 2 | 3 |
| `web/src/views/vcd/vcdRoute.js` | vCenter 화면 주소(v2.895 — 개체 보기 · 승인 시안 ⑧~⑪ · 기본값 8: 같은 vCenter 화면의 탭 자리 + 해시 주소). | 15 | 5 | 4 |
| `web/src/views/platform/platformText.js` | '서버 › 가상화 플랫폼' 허브(v2.915 · 설계 docs/design/virt-platform-menu 시안 A · 컨펌 2026-11-07)의 순수 보조(vitest 고정). | 13 | 6 | 6 |
| `web/src/views/vms/vmHubText.js` | 가상화 서버 허브(v2.909 · 시안 docs/design/vm-screen 시안 1)의 글자·판정 보조(순수 — vitest 고정). | 11 | 5 | 3 |
| `web/src/views/hostcfg/hostCfgText.js` | v2.699 — ESXi 호스트 구성·보안 문구·판정. 서버 hostcfg/parse.js 와 같은 입력으로 대조한다(번들 경계라 두 벌). 문구에 백틱·별표 금지(BoldText 는 **강조** 만 해석). | 8 | 5 | 5 |
| `web/src/views/contention/contentionText.js` | v2.706(C2·C3) — CPU 경합·디스크 지연 문구·판정. 서버 contention/parse.js 와 같은 입력으로 대조한다(번들 경계라 두 벌). 문구에 백틱·별표 금지(BoldText 는 **강조** 만 해석). | 6 | 5 | 2 |

## 살펴볼 것

판정이 아니라 **사실 목록**이다 — 지우거나 옮기기 전에 그 파일을 열어 확인한다.

### import 사용처가 없는 공용 모듈 (0)

죽은 코드라는 뜻이 아니다 — 경로를 조합하는 동적 import · 워커 진입점 · 테스트 전용일 수 있다.

없음.

### 서버와 웹에 같은 이름으로 두 벌 있는 모듈 (4)

런타임이 달라 두 벌일 수 있다. 같은 판정이면 테스트가 같은 입력으로 두 벌을 대조해야 한다(루트 `CLAUDE.md`).

| 이름 | 서버 | 웹 |
|---|---|---|
| `cmpVersion` | `server/src/util/cmpVersion.js` | `web/src/cmpVersion.js` |
| `csv` | `server/src/util/csv.js` | `web/src/util/csv.js` |
| `numOrNull` | `server/src/util/numOrNull.js` | `web/src/numOrNull.js` |
| `regions` | `server/src/util/regions.js` | `web/src/regions.js` |
