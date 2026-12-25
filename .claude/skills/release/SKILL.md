---
name: release
description: 이 저장소의 릴리스 절차를 정확히 수행한다 — package.json 3종 버전업 + release-notes.json + (pyportal 변경 시) ver.txt 를 scripts/release.sh 로 준비하고, 검증·커밋·PR·태그/워크플로 게시까지 안내·수행. "릴리스", "release", "버전 올려", "배포" 요청에 사용.
---

# 릴리스 절차

이 프로젝트는 기능 작업이 끝나면 **GitHub 릴리스까지 게시**해야 원격/오프라인 자동 업그레이드가
동작한다(CLAUDE.md 사용자 강조 규칙). 아래 순서를 따른다.

## 0) 버전 번호 정하기 (2026-11-13 사용자 결정 '3.1.0 으로 이어가고 릴리스 문서에 적어줘')

- **2.999.0 다음은 3.0.0** 이었다(사용자 선택 — 2.1000.0 대신). **3.0.0 이후 기능 릴리스는 둘째 자리를 하나씩 올린다**:
  3.1.0 → 3.2.0 → 3.3.0 …(셋째 자리는 0). 이미 나간 판의 **결함 수정만** 담은 릴리스는 셋째 자리를 올린다(3.1.1 — 2.993.1 · 2.998.1 과 같은 관례).
- 번호는 **릴리스 직전 main 의 `package.json` 버전**에서 정한다(기능 = +0.1.0). 여러 세션이 동시에 릴리스하므로 번호가 겹칠 수 있다 —
  PR 머지가 `server/src/release-notes.json` 충돌로 막히면 main 을 병합하고(그 파일은 main 쪽을 받는다) 다음 빈 번호로 `release.sh` 를 다시 돌린다.
  코드 · 테스트 주석의 표지(예: `v2.994`)는 그대로 두고, 문서에 '실제 릴리스 vX(코드 · 테스트 표지는 vY — main 이 vZ 까지 먼저 나가 번호만 올렸다)' 로 대응을 적는다.
  릴리스 노트 본문에 자기 판 번호를 적었으면('이 판(vX)으로 연 창부터' 등) 그 글자도 새 번호로 고친다.
- **앞자리(major)를 올릴지는 사용자가 정한다**(4.0.0 등) — 스스로 올리지 않는다. 업그레이드 코드는 앞자리를 따로 다루지 않는다
  (2026-11-13 검색 확인 — 버전 비교는 세 자리 숫자 비교 · `release.sh` 는 `sort -V` 로 '지금보다 높은가' 만 본다).

## 1) 버전 파일 준비 (기계적 — 스크립트 사용)

```
scripts/release.sh <version> "<한줄 제목>" ["세부 노트"...]
# pyportal 을 변경한 릴리스면:
scripts/release.sh <version> "<제목>" --pyportal "<pyportal 한줄 요약>"
```
스크립트가 루트/서버/웹 `package.json` 3개의 version 을 semver 인상하고,
`server/src/release-notes.json` 의 `notes` 배열 맨 앞에 항목을 추가하며(최신 먼저),
`--pyportal` 지정 시 `pyportal/ver.txt` 맨 위에 `버전 (날짜) 요약` 을 추가한다.
버전이 현재보다 낮으면 거부한다(자동 업그레이드 정지 사고 방지).

## 2) 검증
`npm run verify`(서버 테스트 + 웹 lint + vitest + 빌드). 테스트가 `127.0.0.1` 을 바인딩하므로
샌드박스 환경이면 `/sandbox` 로 localhost 를 허용하거나 검증 명령만 샌드박스를 해제한다
(과거 `listen EPERM` 으로 verify 가 멈춘 사례).

## 3) 커밋·PR
- **자기 세션이 바꾼 파일만 선별 스테이징**한다(다중 창 동시작업 — 낯선 변경은 제외·보고).
- **최신 main 에서 새로 만든 작업 브랜치**(`claude/<주제>-<번호>`)에 커밋·push → PR 생성/갱신 → main 머지.
  옛 개발 브랜치 `claude/vmware-global-monitoring-portal-nrnpnt` 는 v2.914(2026-11-06)에서 멈췄다 — 그 위에서 작업하지 않는다.
  클라우드 세션이 그 브랜치로 시작했으면(GitHub 기본 브랜치가 아직 그것이면) `git fetch origin +refs/heads/main:refs/remotes/origin/main` 뒤 main 에서 브랜치를 만든다
  (그 클론은 fetch 설정이 기본 브랜치 하나만 따라갈 수 있어 `git fetch origin main` 으로는 origin/main 이 갱신되지 않았다 — 2026-12-20 · 12-25 실측, `git config --get-all remote.origin.fetch`). 근거 · 예약 실행 영향은 `docs/rules/common.md` '기본 브랜치는 main'.
- ⚠ **push 뒤 그 커밋의 CI 기록이 보이지 않으면 PR 의 `mergeable` 부터 본다**(`gh api repos/<o>/<r>/pulls/<n> --jq '.mergeable_state'` — `dirty` 면 충돌):
  main 이 앞서 충돌이 나면 `pull_request` CI 가 **아예 돌지 않는다**(실패가 아니라 기록이 없음). 2026-12-08 PR #1222 — 다른 세션이 v3.86.1 · v3.86.2 를
  내는 동안 push 4번(약 1시간)이 CI 없이 지나갔다(같은 세션 12-04 에도 20분). main 을 병합한 뒤에야 CI 가 다시 돈다.

## 4) 릴리스 게시 (필수 — 외부 게시, 직접 확인 후)
- 권장: main 에 `v<버전>` 태그 push → CI 가 main 기준으로 빌드·게시.
- 태그 push 가 막히면: release.yml 을 **main 기준 workflow_dispatch** 로 실행
  (버전은 태그명이 아니라 package.json 에서 읽으므로 동일 동작).
- 실행 모양(v3.87.5~): `release-preflight`(서명 사전 점검) → `unit-tests` 3분할(ci.yml server-tests 와 같은 명령) → `build-and-publish`.
  12-15 실측: 시험을 한 잡에서 통째로 돌리던 예전 모양은 러너가 느려진 뒤 시험만 65분을 넘겨 잡 시한 90분 안에 빌드 · 게시가 들어가기 어려웠다(run 49444696256).
  진행을 볼 때는 잡별로(`gh api repos/<o>/<r>/actions/runs/<id>/jobs`) — 시험 샤드가 하나라도 실패하면 게시 잡은 건너뛴다(게시 안 됨).

## 5) 확인
`versions.json` 의 `latest` 가 새 버전으로 바뀌는지 확인:
`https://github.com/noainred/The.DVC/releases/download/downloads/versions.json`
⚠ 롤링 `downloads` 릴리스는 자산 1000개 상한 — CI 가 최근 15버전만 유지(prune-assets.mjs).
실패 시 CI 로그에서 `file_count limited to 1000` 여부를 먼저 확인.

## 완료 보고
게시·CI 성공까지 확인하고, GitHub 다운로드 링크(브랜치 ZIP·main ZIP)와 PR 링크를 함께 안내한다.
