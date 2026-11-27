# 서버 집중 모니터링 — 실서버 확인 도구(RHEL 7)

> v3.58.0 묶음 C ①②③ — 사용자 "모두 넣어서 구현해줘"(2026-11-27) · 고른 것 **'확인 도구까지 만들기'**.
> 생성기 `scripts/focusmon-rhel-check.mjs` → 생성물 `packaging/tools/focusmon-rhel-check.sh`(손으로 고치지 않는다) · 변환기 `scripts/focusmon-fixture.mjs` ·
> 회귀 `server/test/focusMonRhelCheck3580.test.js`.

## 왜 필요한가

집중 모니터링의 세 기능은 **실제 RHEL 7 서버에서 돌려 본 적이 없다** — 이 개발 환경(커널 6.18 · sudo 1.9.15 · OpenSSH 9.6 · util-linux 2.39 · coreutils 9.4)의 원문만으로 만들고 시험했다.

| 번호 | 기능 | 실서버에서 확인해야 하는 것(추정으로 남아 있는 것) |
|---|---|---|
| ① | 접속 준비(v3.18.0) | `sshd -T -C user=…,laddr=…,lport=…` 꼴을 OpenSSH 7.4 가 받는가 · `sudo -n -l -U <계정> <명령>` 의 종료값(허용 0 · 허용 안 됨 1 + 다른 글 없음)이 sudo 1.8.23 에서도 같은가 · `script -qc` 로 가짜 터미널 표지를 받는가 · runuser · restorecon · SELinux · sshd 허용/거부 목록 |
| ② | 디스크 점검 자동 설치(v3.17.0) | 설치 계정의 `sudo -n`(비밀번호 · requiretty) · sudoers `includedir` · `Defaults requiretty` · SFTP · 홈 noexec · python3 3.6+ · `timeout -k` 의 종료값(124 · 137) · /usr/local 권한 · 파일시스템 |
| ③ | 수집 원문 | 포탈이 보내는 수집 스크립트(`script.js scriptFor(2, 5)`)의 실제 출력 — 시험 픽스처로 고정해 해석기(`parse.js`) · 계산(`rates.js`)이 RHEL 7.8 원문을 읽는지 |

## 무엇을 하고 · 하지 않는가

- **읽기만 한다.** 결과 파일 하나(기본 `./focusmon-rhel-check-<날짜>.txt` · 0600 · 이미 있으면 덮어쓰지 않는다)만 새로 만든다.
  계정 · 파일 · 설정 · 서비스를 바꾸는 명령이 없다(시험 ②가 생성물에서 쓰기 명령 · 리다이렉트 대상을 검사한다).
- **비밀번호를 묻지 않는다.** root 가 필요한 항목은 `sudo -n`(비밀번호 없이 되는 경우만)으로 정해 둔 **읽기 명령**(`sshd -T` · `grep` · `test -e` · `sudo -l`)만 돈다.
  안 되면 그 항목은 비어 있고, 변환기는 '확인 못 함(?)' 으로 적는다(장애로 단정하지 않는다).
- **결과 파일에 들어가는 것**: 판(버전) 글자 · 종료값 · 설정 값 몇 개(sshd 의 AllowUsers · DenyUsers · AllowGroups · DenyGroups 는 **개수만**) ·
  수집 원문(호스트 이름 · 프로세스 이름(comm) · 디스크 · 인터페이스 · 마운트 이름 포함). 비밀번호 · 키 · 파일 내용은 넣지 않는다.
  호스트 이름은 변환기가 픽스처로 바꿀 때 `host redacted` 로 가린다 — 그 밖의 이름이 민감하면 결과 파일을 주기 전에 알려 주세요(가릴 항목을 늘립니다).

## 실행(RHEL 7 서버에서)

1. 파일을 서버에 올린다 — 저장소 `packaging/tools/focusmon-rhel-check.sh` 또는 오프라인 패키지의 `tools/focusmon-rhel-check.sh`.
2. **수집 계정**(또는 아무 일반 계정)으로:

```bash
sh focusmon-rhel-check.sh -t 12
```

   - 설치 계정(비밀번호 없는 sudo)으로 돌리면 ①②의 root 읽기 항목까지 채워진다. 일반 계정이면 그 항목은 '확인 못 함' 이다.
   - `-t` 는 수집 원문을 받는 초(3~120 · 기본 12 — 2초 주기라 프레임 약 6개). `-o` 로 결과 파일 경로를 정할 수 있다.
3. 만들어진 결과 파일을 포탈 담당자에게 전한다.

## 결과 파일 → 시험 픽스처(포탈 저장소에서)

```bash
node scripts/focusmon-fixture.mjs focusmon-rhel-check-20261128-101500.txt --name site1
```

- 판정 요약을 찍고(①②③ 항목마다 ✔ · ⚠ · ?), 수집 원문을 포탈 해석기로 다시 읽어 **프레임 2개 이상 · 리눅스** 일 때만
  `server/test/fixtures/focusmon/rhel-<판>-<이름>.txt`(수집 원문 · 호스트 이름 가림)과 `….check.json`(값 · 판정)을 쓴다. 이미 있으면 덮어쓰지 않는다.
- 쓴 뒤 `npm --prefix server test` — 시험 ⑤가 받은 RHEL 픽스처를 모두 해석기로 읽는다. 판정에 ⚠ 가 있으면 그 항목의 코드(접속 준비 · 설치 파일)를 고치고 그 원문으로 시험을 더한다.

## 지금 상태(정직하게)

- 이 도구 자체는 이 개발 환경(Ubuntu 계열 컨테이너)의 sh · bash · dash 에서 돌려 결과 파일 · 변환까지 확인했다(시험 ③ ④). **RHEL 7 에서는 돌려 보지 않았다** — 받은 원문이 없다.
- RHEL 7 의 `/bin/sh` 는 bash 4.2 다. 도구는 POSIX sh 문법만 쓰고 수집 원문은 `bash -c` 로 돈다(포탈이 SSH 로 보낼 때와 같은 셸 — 추정: 수집 계정의 로그인 셸이 bash 일 때).
- 결과 파일을 받으면 위 표의 '추정' 항목을 하나씩 확인 · 정정하고 `docs/rules/focusmon.md` 의 '실서버 미확인' 줄을 고친다.
