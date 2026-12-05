# 실제 OS 지원 상태 기준 표 — 출처와 확인 등급 (기준일 2026-12-01)

코드: `server/src/inventory/osLifecycle.js`(`LIFECYCLE` · `LIFECYCLE_AS_OF`). 이 문서는 표의 **모든 날짜가 어디서 왔는지**를 밝힌다
(시험 G 가 표의 날짜 · 최신 마이너가 그 종류의 절 안에 글자로 있는지 대조한다).
표를 고치면 이 문서도 함께 고친다. 릴리스마다 다시 확인하고 `LIFECYCLE_AS_OF` 를 바꾼다.

## 확인 방법과 등급

- 조사는 2026-12-01, 이 세션의 클라우드 환경에서 했다. 이 환경은 패키지 저장소 중심의 네트워크라 **다음 공식 사이트는 직접 열지 못했다**:
  `learn.microsoft.com` · `access.redhat.com` · `www.suse.com` · `wiki.debian.org` · `www.debian.org` · `wiki.rockylinux.org` · `docs.rockylinux.org` · `wiki.almalinux.org` · Broadcom.
- 그래서 ① 공식 사이트의 **게시 원본 저장소**(GitHub · GitLab — 공식 페이지가 그 파일로 만들어진다)를 받아 읽었고 ② 열리는 공식 페이지(`ubuntu.com` · Oracle PDF)는 직접 읽었다.
  ③ 그래도 원문을 못 연 항목은 제조사 소유 데이터 · 제조사 공식 패키지 · 집계 사이트 [endoflife.date](https://github.com/endoflife-date/endoflife.date)(행마다 제조사 원문 링크가 있다)에서 가져왔다.
  값마다 출처를 아래에 적었다(①②는 1곳이어도 공식). ③은 '집계 + 검색 요약 일치'(endoflife.date 등 한 곳에 웹 검색 결과 요약이 같은 값)와 '집계 1곳' 으로 구별한다 —
  웹 검색 요약은 독립된 원문이 아니라 **대조용**일 뿐이라 '2곳' 으로 세지 않는다(5축 점검 B2-N7).
- 등급(`grade`): **official** = ①② · **indirect** = ③(1곳이든 2곳이든). 점검 화면은 indirect 행에 '간접 확인' 을 밝힌다.
- **출처끼리 어긋나는 값은 넣지 않았다**(Windows Server 2025 종료일 · RHEL 8~10 ELS 끝 · RHEL 9.6 EUS). 끝나는 날을 못 찾은 유료 연장은 `end: null`(연장이 있다는 것만).
  예외 하나: Windows 11 25H2 의 끝(집계 2028-10-10 · 검색 요약 2028-10-11)은 Microsoft 의 서비스 종료일이 늘 그달 둘째 화요일(패치 화요일)이라 화요일인 10-10 을 넣었다(B2-N6).
- **끝난 지 오래된 판**(옛 Windows · Server 2003/2008 · SAC · CentOS 6 · Debian 8/9)은 날짜 없이 `state: 'ended'` 로만 실었다 — 출처가 하나뿐이어도 '이미 끝났다' 는 결론은
  모든 출처가 같고, 정확한 날짜는 지금 판정을 바꾸지 않는다. Ubuntu 14.04 · RHEL 6 은 유료 연장이 아직 남았을 수 있어 넣지 않았다('기준 없음').
- 제조사가 **월만** 밝힌 값(Ubuntu · Oracle)은 그달 마지막 날로 적었다 — 하루 단위 경계가 조금 늦을 수 있다.

## `rocky` — Rocky Linux (official)

출처: https://docs.rockylinux.org/releases/ (게시 원본 github.com/rocky-linux/documentation `docs/releases/index.md`, 커밋 ce535590 · 2026-11-16).
8 / 9 / 10 지원 끝 2029-05-31 / 2032-05-31 / 2035-05-31 · 활성 지원(새 마이너 출시) 끝 2024-05-31 / 2027-05-31 / 2030-05-31 · 최신 마이너 8.10 · 9.9(2026-11-16) · 10.3(2026-11-16).
활성 지원이 끝난 주 버전(지금은 8)은 표의 최신 마이너가 마지막이라, 함대가 더 높은 마이너를 보고해도 받지 않는다(반증 2회차 N2 — '8.12' 한 대가 8.10 전체를 뒤집었다).
최신 마이너 정책 원문: "In order to remain in a supported state, you need to update your operating system to the latest minor release. No minor release is supported past the release of the next minor release."
(옛 wiki.rockylinux.org 페이지는 9.8 · 10.2 를 최신으로 적은 낡은 판이다.)

## `alma` — AlmaLinux (official)

출처: https://wiki.almalinux.org/release-notes/ (게시 원본 github.com/AlmaLinux/wiki `docs/release-notes/README.md`, 커밋 de7fdff · 2026-11-30).
보안 지원 끝 8 / 9 / 10 = 2029-05-31 / 2032-05-31 / 2035-05-31(활성 지원 끝 2024-05-31 / 2027-05-31 / 2030-05-31 — 표의 activeEnd) · 최신 마이너 8.10 · 9.9 · 10.3.
최신 마이너 정책 원문: "Each minor version reaches end of life when the new version is released."

## `rhel` — Red Hat Enterprise Linux (indirect)

정책 페이지(access.redhat.com/support/policy/updates/errata)를 열지 못했다. 주 버전 끝 · 최신 마이너 · RHEL 7 ELS 는 Red Hat 소유 코드 데이터(github.com/RedHatInsights/digital-roadmap-backend
`src/roadmap/data/systems.py`)와 endoflife.date 가 맞는 값이고, EUS 날짜는 Insights 데이터 1곳뿐이다(아래).
- Maintenance Support 끝 7 / 8 / 9 / 10 = 2024-06-30 / 2029-05-31 / 2032-05-31 / 2035-05-31(두 출처 일치 · Rocky · Alma 공식 일정과도 같다).
- Full Support 끝(표의 activeEnd — 새 마이너 출시가 끝나는 날) 8 / 9 / 10 = 2024-05-31 / 2027-05-31 / 2030-05-31(endoflife.date · Rocky · Alma 활성 지원 끝과 같다).
- 최신 마이너 8.10 · 9.9 · 10.3 — AlmaLinux 9.9 · 10.3 공식 문서의 'compatible with RHEL 9.9 / 10.3' 과 두 출처 일치.
- ELS: RHEL 7 은 2029-05-31(두 출처 일치). 8 · 9 · 10 의 ELS 끝은 두 출처가 다르다(Insights 2032 · 2035 · 2038 / endoflife 2033 · 2036 · 2039) → `end: null`.
- EUS(1곳 — Insights 데이터): 8.4 2023-05-31 · 8.6 2024-05-31 · 8.8 2025-05-31 · 9.0 2024-05-31 · 9.2 2025-05-31 · 9.4 2026-04-30. 9.6 EUS 는 05-30 · 05-31 로 어긋나 넣지 않았다.
  판정 설명: 그 마이너의 EUS 끝이 표에 있고 지났으면 'EUS 도 그날 끝났습니다', 남았으면 'EUS(유료) 가입 시 그날까지', 표에 없으면 'EUS 기한은 기준 표에 없습니다'(5축 점검 B-1).

## `oracle` — Oracle Linux (official · 월 단위)

출처: https://www.oracle.com/a/ocom/docs/elsp-lifetime-069338.pdf (Lifetime Support Policy: Coverage for Oracle Open Source Service Offerings, 2026-02-27).
Premier / Extended: OL7 2024-12 / 2029-07 · OL8 2029-07 / 2032-07 · OL9 2032-06 / 2035-06 → 표에는 그달 마지막 날로
OL7 2024-12-31 / 2029-07-31 · OL8 2029-07-31 / 2032-07-31 · OL9 2032-06-30 / 2035-06-30. 최신 업데이트 정책은 확인하지 못해 주 버전만 본다(policy 'major').

## `centos` · `centos-stream` — CentOS (official)

출처: https://www.centos.org/cl-vs-cs/ · https://www.centos.org/download/ (게시 원본 gitlab.com/CentOS/promo/centos.org, 커밋 9a0cc23 · 2026-10-29).
CentOS Linux 7 / 8 = 2024-06-30 / 2021-12-31 · Stream 8 / 9 / 10 = 2024-05-31 / 2027-05-31(예정) / 2030-05-31(예정).
CentOS 6 은 `state: 'ended'`(indirect · endoflife.date 2020-11-30 — 날짜는 싣지 않음).

## `ubuntu` — Ubuntu (official · 월 단위)

출처: https://ubuntu.com/about/release-cycle (직접 열람). 표준 지원 / ESM(Ubuntu Pro) / Legacy 애드온:
16.04 2021-04 / 2026-05 / 2031-05 · 18.04 2023-05 / 2028-05 / 2033-05 · 20.04 2025-05 / 2030-05 / 2035-05 · 22.04 2027-05 / 2032-05 / 2037-05 ·
24.04 2029-05 / 2034-05 / 2039-05 · 26.04 2031-05 / 2036-05 / 2041-05 · 26.10(비 LTS) 2027-07. 표에는 그달 마지막 날로:
16.04 2021-04-30 / 2026-05-31 / 2031-05-31 · 18.04 2023-05-31 / 2028-05-31 / 2033-05-31 · 20.04 2025-05-31 / 2030-05-31 / 2035-05-31 · 22.04 2027-05-31 / 2032-05-31 / 2037-05-31 ·
24.04 2029-05-31 / 2034-05-31 / 2039-05-31 · 26.04 2031-05-31 / 2036-05-31 / 2041-05-31 · 26.10 2027-07-31.
(endoflife.date 는 22.04 를 2027-06-01 · 2032-04-21 로 일 단위로 적는다 — 공식 페이지의 월 표기를 따랐다.)

## `debian` — Debian (indirect)

wiki.debian.org 를 열지 못했다. Debian 공식 패키지 `distro-info-data`(debian.csv, 2026.10.12)와 endoflife.date 가 맞는 값.
정규 보안 지원 끝 / LTS 끝: 10 2022-09-10 / 2024-06-30 · 11 2024-08-14 / 2026-08-31 · 12 2026-07-11 / 2028-06-30 · 13 2028-08-09 / 2030-06-30(예정).
LTS 는 무료 공동체 지원이라 '지원 중' 으로 두고 정규 지원이 끝난 뒤에는 note 로 밝힌다. 유료 ELTS 는 공식 출처가 아니라 넣지 않았다.
Debian 8 · 9 는 `state: 'ended'`(indirect · LTS 끝 2020-06-30 · 2022-07-01 — 날짜는 싣지 않음).

## `sles` — SUSE Linux Enterprise Server (indirect)

suse.com/lifecycle 을 열지 못했다. 릴리스 노트 원본(github.com/SUSE/release-notes, 커밋 023065d · 2026-11-27)에서 12 SP5 일반 지원이 2024년 10월 말 끝난 것("As of November 2024 … out of general support")만 원문으로 확인했다.
일반 지원 / LTSS 는 집계 + 검색 요약 일치(endoflife.date 와 웹 검색 요약이 같은 값): 12 SP5 2024-10-31 / 2027-10-31 · 15 SP3 2022-12-31 / 2025-12-31 · 15 SP4 2023-12-31 / 2026-12-31 ·
15 SP5 2024-12-31 / 2027-12-31 · 15 SP6 2025-12-31 / 2028-12-31 · 15 SP7 2031-07-31 / 2034-07-31(릴리스 노트의 'fully maintained and supported until 31 Jul 2034' 와는 용어가 어긋난다 — 다음 확인 대상).

## `photon` — VMware Photon OS (official · 상태만)

출처: https://github.com/vmware/photon/wiki/Security-Advisories (위키 원본 vmware/photon.wiki, 커밋 0af8e16 · 2026-11-02). 3.0 상태 'EOL' · 4.0 · 5.0 상태 'Active'.
**끝나는 날은 어디에서도 확인하지 못했다** — 표는 상태만 싣고(`state`) 날짜를 넣지 않았다. Broadcom 지식 문서(3.0 → 2024-03-01, 4.0 예상 2026-03)는 열지 못했다.

## `windows-server` — Windows Server

- 2012 · 2012 R2(official): 연장 지원 끝 2023-10-10 · ESU 끝 2026-10-13 — https://learn.microsoft.com/windows-server/get-started/extended-security-updates-overview (원본 MicrosoftDocs/windowsserverdocs, 커밋 b640f2c · 2026-11-20).
- 2016 · 2019 · 2022(indirect · 집계 + 검색 요약 일치 — endoflife.date(원문 https://learn.microsoft.com/windows/release-health/windows-server-release-info)와 웹 검색 요약): 연장 지원 끝 2027-01-12 · 2029-01-09 · 2031-10-14.
  2016 의 ESU 2030-01-12 는 집계 1곳(endoflife.date).
- 2025(indirect): 종료일이 어긋난다(검색 요약 2034-10 · endoflife.date 2034-11-14) → 날짜 없이 `state: 'active'`.
- 2003 · 2003 R2 · 2008 · 2008 R2 · SAC 1709 ~ 20H2: `state: 'ended'`(indirect · endoflife.date). 연간 채널 23H2(AC 23H2)는 2026-05-12(집계 1곳 — endoflife.date).
  SAC · 연간 채널 **전용** 빌드(16299 · 17134 · 18362 · 18363 · 19041 · 19042 · 25398)는 이름의 연도와 상관없이 그 채널로 본다(빌드가 이긴다).
  LTSC 2019 와 같이 쓰는 17763 은 이름에 'version 1809' 같은 표식이 있을 때만 SAC 1809, 연도도 표식도 없으면 판을 짐작하지 않는다(판정 보류 — 5축 점검 A2-N1).
  설정값 비교에서 SAC 는 같은 세대 LTSC 연도(1709 · 1803 → 2016 · 1809 ~ 20H2 → 2019 · 23H2 → 2022)로 본다(vSphere 에 SAC 전용 유형이 없다).

## `windows-10` · `windows-11` · `windows-legacy` — Windows 클라이언트 (indirect)

learn.microsoft.com 을 열지 못했다. 원천은 endoflife.date(원문 https://learn.microsoft.com/windows/release-health/release-information · windows11-release-information)이고,
웹 검색 요약과도 맞은 값은 '집계 + 검색 요약', 아니면 '집계 1곳'. Enterprise · Education(IoT 는 endIot)과 그 밖 에디션(endOther)의 끝이 다르다('Pro Education' 은 그 밖 — 5축 점검 B-5).
LTSC 는 보고된 이름에 'LTSC' · 'LTSB' 가 있을 때만 LTSC 행으로 본다 — open-vm-tools 의 이름 표(guest_os.h)에는 그 글자가 없어서, LTSC 와 같은 빌드의
Enterprise · IoT · 에디션 모름 보고는 일반 채널과 LTSC 판정이 갈리면 '에디션 모름'(판정 보류)이다(반증 3회차 R2 — Windows 판 Tools 의 실제 글자는 확인하지 못했다).
에디션을 못 읽은 VM 은 두 갈래의 판정이 다르면 '에디션 모름'(판정 보류)이다.

Windows 10 — Enterprise · Education / 그 밖:
- 집계 + 검색 요약: 1909 2022-05-10 / 2021-05-11 · 21H2 2024-06-11 / 2023-06-13 · 22H2 2025-10-14(ESU 2028-10-10) · LTSC 2019 2029-01-09 · LTSC 2021 2027-01-12.
- 집계 1곳: 1507 2017-05-09 · 1511 2017-10-10 · 1607 2019-04-09 / 2018-04-10 · 1703 2019-10-08 / 2018-10-09 · 1709 2020-10-13 / 2019-04-09 · 1803 2021-05-11 / 2019-11-12 ·
  1809 2021-05-11 / 2020-11-10 · 1903 2020-12-08 · 2004 2021-12-14 · 20H2 2023-05-09 / 2022-05-10 · 21H1 2022-12-13 · LTSB 2015 2025-10-14 · LTSB 2016 2026-10-13(ESU 2029-10-13) ·
  LTSC 2021 의 ESU 2030-01-12 · LTSC 2021 IoT 2032-01-13.

Windows 11 — Enterprise · Education / 그 밖:
- 집계 + 검색 요약: 21H2 2024-10-08 · 22H2 2025-10-14 · 23H2 2026-11-10 · 24H2 2027-10-12(Enterprise 쪽).
- 집계 1곳: 21H2 / 22H2 / 23H2 / 24H2 의 그 밖 에디션 2023-10-10 · 2024-10-08 · 2025-11-11 · 2026-10-13 · 25H2 2028-10-10 / 2027-10-12(검색 요약 2028-10-11 과 하루 어긋남 — 패치 화요일 10-10 을 따랐다) ·
  26H1 2029-03-13 / 2028-03-14 · 26H2 2029-10-09 / 2028-10-10 · LTSC 2024 2029-10-09(IoT 2034-10-10).

옛 클라이언트(`windows-legacy` — XP · Vista · 7 · 8 · 8.1): `state: 'ended'`(endoflife.date — 7 SP1 2020-01-14 · 8 2016-01-12 · 8.1 2023-01-10 · Vista 2017-04-11 · XP 2014-04-08 · 날짜는 싣지 않음).

## Windows 빌드 → 릴리스(`osIdentity.js`)

Microsoft Learn 문제 해결 문서(원본 MicrosoftDocs/SupportArticles-docs)의 업데이트 표로 14393 · 17763 · 18363 · 19045 · 20348 · 22000 · 22621 · 22631 · 26100 을 확인했다(official).
그 밖(indirect · endoflife.date 의 판 번호 'latest'): 2600(XP) · 3790(Server 2003 · XP x64) · 6000 ~ 6003(Vista · Server 2008) · 7600 · 7601(7 · Server 2008 R2) · 9200(8 · Server 2012) · 9600(8.1 · Server 2012 R2) ·
10240(1507 · LTSB 2015) · 10586(1511) · 15063(1703) · 16299(1709) · 17134(1803) · 18362(1903) · 19041(2004) · 19042(20H2) · 19043(21H1) · 19044(21H2 · LTSC 2021) · 25398(Server 연간 채널 23H2) ·
26200(25H2) · 26300(26H2) · 28000(26H1). 같은 빌드를 서버와 클라이언트가 함께 쓰므로 보고된 이름이 없으면 종류를 짐작하지 않는다.

## 넣지 않은 것(기준 없음으로 남는다)

Ubuntu 비 LTS(26.10 제외) · Ubuntu 14.04 · RHEL 6 · SLES 12 SP4 이하 · 15 GA ~ SP2 · SLES 16 · Oracle 10 · Fedora · Amazon Linux · openSUSE Leap — 다음 갱신 때 출처를 찾아 넣는다.

## 다시 확인할 것(다음 릴리스)

공식 원문을 열 수 있는 환경(위 호스트 허용)에서: RHEL 정책 페이지(ELS · EUS) · SUSE lifecycle(15 SP7 용어) · Photon 종료일 · Windows Server 2016 ~ 2025 · Windows 클라이언트 · Debian 위키.
