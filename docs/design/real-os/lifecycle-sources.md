# 실제 OS 지원 상태 기준 표 — 출처와 확인 등급 (기준일 2026-12-01)

코드: `server/src/inventory/osLifecycle.js`(`LIFECYCLE` · `LIFECYCLE_AS_OF`). 이 문서는 표의 **모든 날짜가 어디서 왔는지**를 밝힌다(시험 G 가 종류마다 절이 있는지 본다).
표를 고치면 이 문서도 함께 고친다. 릴리스마다 다시 확인하고 `LIFECYCLE_AS_OF` 를 바꾼다.

## 확인 방법과 등급

- 조사는 2026-12-01, 이 세션의 클라우드 환경에서 했다. 이 환경은 패키지 저장소 중심의 네트워크라 **다음 공식 사이트는 직접 열지 못했다**:
  `learn.microsoft.com` · `access.redhat.com` · `www.suse.com` · `wiki.debian.org` · `www.debian.org` · `wiki.rockylinux.org` · `docs.rockylinux.org` · `wiki.almalinux.org` · Broadcom.
- 그래서 ① 공식 사이트의 **게시 원본 저장소**(GitHub · GitLab — 공식 페이지가 그 파일로 만들어진다)를 받아 읽었고 ② 열리는 공식 페이지(`ubuntu.com` · Oracle PDF)는 직접 읽었다.
  ③ 그래도 원문을 못 연 항목은 제조사 소유 데이터 · 제조사 공식 패키지 · 집계 사이트 [endoflife.date](https://github.com/endoflife-date/endoflife.date)(행마다 제조사 원문 링크가 있다) 중 **두 곳 이상이 맞는 값**만 넣었다.
- 등급(`grade`): **official** = ①②로 확인 · **indirect** = ③. 점검 화면은 indirect 행에 '간접 확인' 을 밝힌다.
- 확인하지 못한 값은 **넣지 않았다**. 끝나는 날을 못 찾은 유료 연장은 `end: null`(연장이 있다는 것만 — 판정은 'standardEnded' 에 머물고 화면은 '끝나는 날은 기준 표에 없습니다').
- 제조사가 **월만** 밝힌 값(Ubuntu · Oracle)은 그달 마지막 날로 적었다 — 하루 단위 경계가 조금 늦을 수 있다.

## `rocky` — Rocky Linux (official)

출처: https://docs.rockylinux.org/releases/ (게시 원본 github.com/rocky-linux/documentation `docs/releases/index.md`, 커밋 ce535590 · 2026-11-16).
8 / 9 / 10 지원 끝 2029-05-31 / 2032-05-31 / 2035-05-31 · 최신 마이너 8.10 · 9.9(2026-11-16) · 10.3(2026-11-16).
최신 마이너 정책 원문: "In order to remain in a supported state, you need to update your operating system to the latest minor release. No minor release is supported past the release of the next minor release."
(옛 wiki.rockylinux.org 페이지는 9.8 · 10.2 를 최신으로 적은 낡은 판이다.)

## `alma` — AlmaLinux (official)

출처: https://wiki.almalinux.org/release-notes/ (게시 원본 github.com/AlmaLinux/wiki `docs/release-notes/README.md`, 커밋 de7fdff · 2026-11-30).
보안 지원 끝 8 / 9 / 10 = 2029-05-31 / 2032-05-31 / 2035-05-31(활성 지원 끝 2024-05-31 / 2027-05-31 / 2030-05-31) · 최신 마이너 8.10 · 9.9 · 10.3.
최신 마이너 정책 원문: "Each minor version reaches end of life when the new version is released."

## `rhel` — Red Hat Enterprise Linux (indirect)

정책 페이지(access.redhat.com/support/policy/updates/errata)를 열지 못했다. Red Hat 소유 코드 데이터(github.com/RedHatInsights/digital-roadmap-backend `src/roadmap/data/systems.py`)와 endoflife.date 가 맞는 값만 넣었다.
- Maintenance Support 끝 7 / 8 / 9 / 10 = 2024-06-30 / 2029-05-31 / 2032-05-31 / 2035-05-31(두 출처 일치 · Rocky · Alma 공식 일정과도 같다).
- 최신 마이너 8.10 · 9.9 · 10.3 — AlmaLinux 9.9 · 10.3 공식 문서의 'compatible with RHEL 9.9 / 10.3' 과 두 출처 일치.
- ELS: RHEL 7 은 2029-05-31(두 출처 일치). 8 · 9 · 10 의 ELS 끝은 두 출처가 다르다(Insights 2032 · 2035 · 2038 / endoflife 2033 · 2036 · 2039) → `end: null`.
- EUS: 8.4 · 8.6 · 8.8 · 9.0 · 9.2 · 9.4 는 Insights 데이터 값(2026-12-01 기준 모두 지났다 — note 에 나오지 않는다). 9.6 EUS 는 05-30 · 05-31 로 어긋나 넣지 않았다.
  그래서 최신 마이너가 아닌 RHEL 은 'EUS(유료) 가입 여부에 따라 지원될 수 있습니다 — 그 기한은 기준 표에 없습니다' 로 말한다.

## `oracle` — Oracle Linux (official · 월 단위)

출처: https://www.oracle.com/a/ocom/docs/elsp-lifetime-069338.pdf (Lifetime Support Policy: Coverage for Oracle Open Source Service Offerings, 2026-02-27).
Premier / Extended: OL7 2024-12 / 2029-07 · OL8 2029-07 / 2032-07 · OL9 2032-06 / 2035-06(그달 마지막 날로 적음). 최신 업데이트 정책은 확인하지 못해 주 버전만 본다(policy 'major').

## `centos` · `centos-stream` — CentOS (official)

출처: https://www.centos.org/cl-vs-cs/ · https://www.centos.org/download/ (게시 원본 gitlab.com/CentOS/promo/centos.org, 커밋 9a0cc23 · 2026-10-29).
CentOS Linux 7 / 8 = 2024-06-30 / 2021-12-31 · Stream 8 / 9 / 10 = 2024-05-31 / 2027-05-31(예정) / 2030-05-31(예정).

## `ubuntu` — Ubuntu (official · 월 단위)

출처: https://ubuntu.com/about/release-cycle (직접 열람). 표준 지원 / ESM(Ubuntu Pro) / Legacy 애드온:
16.04 2021-04 / 2026-05 / 2031-05 · 18.04 2023-05 / 2028-05 / 2033-05 · 20.04 2025-05 / 2030-05 / 2035-05 · 22.04 2027-05 / 2032-05 / 2037-05 ·
24.04 2029-05 / 2034-05 / 2039-05 · 26.04 2031-05 / 2036-05 / 2041-05 · 26.10(비 LTS) 2027-07. 그달 마지막 날로 적음.
(endoflife.date 는 22.04 를 2027-06-01 · 2032-04-21 로 일 단위로 적는다 — 공식 페이지의 월 표기를 따랐다.)

## `debian` — Debian (indirect)

wiki.debian.org 를 열지 못했다. Debian 공식 패키지 `distro-info-data`(debian.csv, 2026.10.12)와 endoflife.date 가 맞는 값.
정규 보안 지원 끝 / LTS 끝: 10 2022-09-10 / 2024-06-30 · 11 2024-08-14 / 2026-08-31 · 12 2026-07-11 / 2028-06-30 · 13 2028-08-09 / 2030-06-30(예정).
LTS 는 무료 공동체 지원이라 '지원 중' 으로 두고 정규 지원이 끝난 뒤에는 note 로 밝힌다. 유료 ELTS 는 공식 출처가 아니라 넣지 않았다.

## `sles` — SUSE Linux Enterprise Server (indirect)

suse.com/lifecycle 을 열지 못했다. 릴리스 노트 원본(github.com/SUSE/release-notes, 커밋 023065d · 2026-11-27)에서 12 SP5 일반 지원이 2024년 10월 말 끝난 것("As of November 2024 … out of general support")만 원문으로 확인했다.
일반 지원 / LTSS 는 endoflife.date 와 웹 검색 요약이 맞는 값: 12 SP5 2024-10-31 / 2027-10-31 · 15 SP3 2022-12-31 / 2025-12-31 · 15 SP4 2023-12-31 / 2026-12-31 ·
15 SP5 2024-12-31 / 2027-12-31 · 15 SP6 2025-12-31 / 2028-12-31 · 15 SP7 2031-07-31 / 2034-07-31(릴리스 노트의 'fully maintained and supported until 31 Jul 2034' 와는 용어가 어긋난다 — 다음 확인 대상).

## `photon` — VMware Photon OS (official · 상태만)

출처: https://github.com/vmware/photon/wiki/Security-Advisories (위키 원본 vmware/photon.wiki, 커밋 0af8e16 · 2026-11-02). 3.0 상태 'EOL' · 4.0 · 5.0 상태 'Active'.
**끝나는 날은 어디에서도 확인하지 못했다** — 표는 상태만 싣고(`state`) 날짜를 넣지 않았다. Broadcom 지식 문서(3.0 → 2024-03-01, 4.0 예상 2026-03)는 열지 못했다.

## `windows-server` — Windows Server

- 2012 · 2012 R2(official): 연장 지원 끝 2023-10-10 · ESU 끝 2026-10-13 — https://learn.microsoft.com/windows-server/get-started/extended-security-updates-overview (원본 MicrosoftDocs/windowsserverdocs, 커밋 b640f2c · 2026-11-20).
- 2016 · 2019 · 2022 · 2025(indirect): endoflife.date(원문 https://learn.microsoft.com/windows/release-health/windows-server-release-info)와 웹 검색 요약이 맞는 값 —
  연장 지원 끝 2027-01-12(ESU 2030-01-12) · 2029-01-09 · 2031-10-14 · 2034-11-14. 2025 는 검색 요약에 일자가 없어 endoflife.date 값을 썼다.

## `windows-10` · `windows-11` — Windows 클라이언트 (indirect)

learn.microsoft.com 을 열지 못했다. endoflife.date(원문 https://learn.microsoft.com/windows/release-health/release-information · windows11-release-information)와 웹 검색 요약이 맞는 값.
Enterprise · Education(IoT 는 endIot) 과 그 밖 에디션(endOther)의 끝이 다르다. Windows 10 22H2 는 2025-10-14 끝 · ESU 2028-10-10. LTSC 2019 2029-01-09 · LTSC 2021 2027-01-12(IoT 2032-01-13).
Windows 11 Enterprise / 그 밖: 21H2 2024-10-08 / 2023-10-10 · 22H2 2025-10-14 / 2024-10-08 · 23H2 2026-11-10 / 2025-11-11 · 24H2 2027-10-12 / 2026-10-13 ·
25H2 2028-10-10 / 2027-10-12 · 26H1 2029-03-13 / 2028-03-14 · 26H2 2029-10-09 / 2028-10-10 · LTSC 2024 2029-10-09(IoT 2034-10-10).

## Windows 빌드 → 릴리스(`osIdentity.js`)

Microsoft Learn 문제 해결 문서(원본 MicrosoftDocs/SupportArticles-docs)의 업데이트 표로 14393 · 17763 · 18363 · 19045 · 20348 · 22000 · 22621 · 22631 · 26100 을 확인했다(official).
9200(2012) · 9600(2012 R2) · 19044(21H2) · 26200(25H2) · 26300(26H2) · 28000(26H1)은 endoflife.date 의 판 번호로 확인했다(indirect).

## 다시 확인할 것(다음 릴리스)

공식 원문을 열 수 있는 환경(위 호스트 허용)에서: RHEL 정책 페이지(ELS · EUS) · SUSE lifecycle(15 SP7 용어) · Photon 종료일 · Windows Server 2016 ~ 2025 · Windows 클라이언트 · Debian 위키.
