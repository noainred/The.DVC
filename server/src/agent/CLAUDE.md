# 배포 대상 레지스트리(`agent/deployRegistry.js`) 불변조건

> `server/CLAUDE.md` 에서 옮긴 절(2026-10-20). 이 폴더 파일을 읽을 때 자동으로 로드된다. 원문 그대로다.

- **`SECRET_KEYS` 는 `password`·`privateKey`·`centralToken`·`collectorToken` 4종**(v2.435). 두 토큰이
  빠져 있던 v2.339~2.434 는 `GET /agent-deploy/targets` 응답과 저장 응답에 토큰을 평문으로 실었다.
  중앙 토큰 유출 = 엣지→중앙 API 임의 호출, 수집 토큰 유출 = 그 엣지 수집 데이터 열람이다.
  이 목록에서 값을 빼지 말 것 — `redact()`(응답 가림)과 `saveTarget()`('빈 값 = 기존 유지')이 같은
  배열을 쓰므로, 빼면 두 보호가 동시에 사라진다. 비밀 포함 CSV 내보내기는 `listTargetsRaw()` +
  `requireSettingsOwner` 경로만 유지.


# SSH 로 엣지 portal.env 를 바꾸는 경로(`deploy.js applyAgentCentralTokenOverExec`) — v2.777

- **쓰기 전에 접속한 장비가 그 엣지인지 확인한다**: 사용자 구성은 '메인 → 엣지1:포워딩 포트 → 엣지2' 이고 SSH 도 엣지1 의 포워딩으로 엣지2 에 닿는다.
  포워딩이 틀리면 엣지1 자신에 붙어 **엣지1 의 portal.env 에 엣지2 의 토큰을 쓰고 재시작**한다(엣지1 이 이름 불일치 403 으로 멈춘다).
  그래서 ① 대상 이름(agentName)이 없으면 멈추고 ② 접속한 장비의 이름(`effectiveAgentName` — config.js 순서·마지막 값)이 다르면 멈추고
  ③ 중앙이 pull 로 기록한 엣지 호스트 이름(`expectHostname`)이 있으면 `util/sameHostName.js` 로 hostname 과 대조해 다르면 멈춘다(모름=null 은 통과).
  이 확인을 cp·sed 뒤로 옮기거나 빼지 말 것 — 회귀 `test/edgeTokenApply2776.test.js` E-2 · 포워딩 종단 `test/edgeTokenTopo2777.test.js`.

# 에이전트 이름만 바꾸기(`deployRegistry.setTargetAgentName`) — v2.879

- Bareos 완전 설치 '등록부 대상 연결'(`bareos/install/linkTarget.js`)만 부른다. 바꾸는 것은 agentName 하나(주소가 그대로라 `accessMoved` 비밀 폐기 대상 아님) ·
  `expect` 가 지금 값과 다르면 conflict(그사이 사람이 바꾼 값을 덮지 않는다) · 개행 · NUL 은 `envPairsIssue` 로 거부(배포 때 portal.env 에 들어간다).
  ⚠ 저장 라우트의 수집 서버 자동 등록(`autoRegister.js collectorIdFor`)은 수집 데이터센터 칸이 비면 **이름으로 id 를 만든다** — 이름을 바꾼 뒤 '대상 수정' 으로 저장하면
  새 이름의 수집 서버가 하나 더 생긴다(옛 항목은 남음 · 미해결). 이 경로를 고칠 때 같은 토큰 · 주소의 기존 항목을 갱신하도록 할 것.

# 엣지 배포의 설치 패키지 선택 · 낮은 판 거절(`deploy.js resolveInstaller` · `installerVersionCheck`) — 보안 잔여 11-27 G4 후속

- **자동 선택 순서**(반증 3회차): 중앙과 같은 판 > 중앙보다 높은 판 중 가장 낮은 것 > 낮은 판 중 가장 높은 것 > 판을 못 읽는 이름(같은 등급이면 파일 시각).
  판 판독은 manifest 를 찾는 `upgrade/signature.js artifactVersionOf` 와 같은 규칙. mtime 최신으로 되돌리지 말 것 — 몇 달 전 옛 판(보안 하한 미만 Node)이 골라졌다.
  '가장 높은 판' 으로 되돌리지 말 것 — 엣지가 중앙을 앞지르고 edgeSync 는 'ahead' 를 내리지 않는다.
- **판 · 이름 · 시각은 실파일에서**(`realInstaller` — 지정 경로 · 자동 선택 공용): 실경로가 허용 폴더 안 · 실파일 이름도 규칙 · 일반 파일. 링크 이름으로 판을 읽으면
  '이름만 높은 판' 링크가 낮은 판 거절을 비켜 간다(재현). 돌려주는 경로도 실경로다.
- 찾는 폴더는 `download/` · **`getPackageDir()`(패키지 받기가 쓰는 웹 지정 경로)** · `config.packages.dir` — 웹 경로를 빼면 받은 설치 패키지를 배포가 못 찾는다.
- **중앙보다 낮은 판은 SSH 전에 거절**(`code: 'installer-older'`), 요청의 `allowOlderInstaller === true` 일 때만 통과(결과 `olderInstallerAllowed` · 감사 문구).
  단건 · 저장된 대상 · 전체 배포 · 대량 배포(행마다) 모두 이 함수를 지난다. 판단 불가(이름 · 중앙 판을 못 읽음)는 거절하지 않는다. 회귀 `test/secResidual1127InstallerPick.test.js`
  (라우트는 등록부에서 꺼낸 처리 함수를 실제로 부른다 — 글자 검사는 '늘 허용' 변이를 못 잡았다).
  지정 경로가 낮은 판이면 `installerExplicit: true` + '경로를 비우거나 바꾸라' 사유(받기 처방은 그 경로에 듣지 않는다 · 빈 문자열 · null 은 지정이 아니다). 단건 · 저장된 대상 거절은 **400** —
  웹은 `installerVersionText.js deployFailResult`(HttpError.body)로 본문을 살려야 허용 칸이 열린다. 허용으로 지나간 대량 배포 행은 행마다 감사 한 줄.
- 반증 4회차: `realInstaller` 의 일반 파일 확인(설치 패키지 이름의 디렉터리) · 허용 폴더 접두 비교의 `+ path.sep`(형제 폴더 `…-evil`)은 시험이 변이로 고정한다 — 빼지 말 것.
  전체 배포 감사 문구(`deployLlm.js deployAllAuditDetail`)는 감사 칸 상한 안에 맞춘다(실패 주소부터 줄이고 '외 N' — 뒤를 잘리게 두면 낮은 판으로 진행한 대상이 사라진다).
  설치 패키지 조건 문구 `INSTALLER_RULE_TEXT` 는 웹 `installerVersionText.js` 에 같은 글자가 한 벌 더 있다(시험이 대조) — 지정 경로를 못 쓰면 `INSTALLER_PATH_REFUSED_TEXT`('경로를 지정하세요' 가 아니다).
  문구는 판정보다 좁으면 안 된다(운영 반증 6회차 nit 2 — 시험이 `INSTALLER_RE` 의 OS 표지 · 기본 `PACKAGE_DIR` · 링크 이름 조건을 대조): 이름 규칙 el9 · cent9 · 링크는 **링크 이름과 실파일 모두** · 자동 선택은 폴더 맨 위만.
  `resolveInstaller` 는 글자가 아닌 참값 지정 경로를 거절(null)한다 — 예전에는 `path.basename` TypeError(같은 회차 범위 밖 관찰).

# 재배포가 엣지 설정 파일을 바꾸는 방식(`deploy.js writeGpuGuestConfig` · `replaceConfigFile`) — __VER__

- 도는 엣지의 `vcenters.json` · `gpu-guest.json` 을 **제자리에서 덮어쓰지 않는다** — 800ms 회선에서 SFTP 가 쓰는 동안 엣지 포탈이 반쯤 쓴 파일을 읽어 손상으로 옮겼고(12번 가운데 2번 재현) 배포는 성공으로 보고됐다.
  같은 폴더의 임시 파일(0600) → 소유자 → `mv -f`. 소유자를 못 바꾸면 바꾸지 않는다(서비스 계정이 못 읽는 파일이 된다).
- **못 읽은 파일 · 형식이 깨진 파일 위에는 쓰지 않는다**(SFTP '없음'(code 2)만 새로 만든다) — 두 파일을 모두 읽은 뒤에 쓴다. 까닭은 배포 결과의 `gpuGuest.reason` 으로 화면에 보인다. 파일 조각은 싣지 않는다.
- 남은 한계: 그 엣지의 등록부가 이미 `.corrupt.*` 로 옮겨진 뒤면 '없음' 이라 이 vCenter 하나로 새로 쓴다 · 읽고 바꾸는 사이에 엣지가 쓴 것은 덮는다. 회귀 `test/edgeDeployRegistryDbg4.test.js`.
