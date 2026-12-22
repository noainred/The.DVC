# 설계: 키볼트 — 접속 계정을 법인별 · 구분별로 한 곳에 두고, 기능은 받아서 쓴다

작성 2026-12-22 (main 84c40ad6 · v3.118.0 기준) · **시안 2판**(같은 날 — 법인 × 구분 · 구분 추가 · 인증 방식 · 바깥 자료 조사 반영) · 상태 **시안 — 컨펌 전(구현하지 않았다)** · 시안 캔버스: https://claude.ai/artifact/35dPS7jNQrcAg6XwYjjcxU
(아트보드 6장 — 이 폴더의 `*.dc.html` · `kv.css` 가 같은 내용의 레퍼런스. 화면 시안(② · ③ · ④)의 법인 · 대상 · 주소(192.0.2.x · 198.51.100.x 문서용 대역) · 계정 이름 · 숫자 · 날짜는 그림용 가상값이다.
색 · 글자는 `web/src/styles.css` `:root` 토큰 그대로이고 조각은 서버 접속 · 서버 명령 실행 시안(`docs/design/server-access/sa.css` · `server-cmd/sc.css`)과 같다. 계정의 ‘Design System’ 아티팩트는 여전히 비어 있어 쓰지 않았다.)

모양 확인(2판): 여섯 장을 Chromium 1440px 로 파일째 열어 1000px 씩 잘라 전부 직접 읽었다(스크립트 오류 0건 · 가로 넘침 0건 · 표 넘침 0건). 캔버스 뷰어에서는 6장이 모두 그려지고 콘솔 오류가 0건인 것까지 봤다 — 뷰어의 ‘전체 창으로 열기’ 는 확인 도구가 시간 초과로 눌러 주지 못해 보지 못했다. 400px 모양은 보지 않았다(시안은 1440px 그림이다).
읽으며 고친 것: ② 대상 표의 버튼 글자가 세로로 쪼개짐(버튼 줄바꿈 금지로 고침) · ④ 예시의 VM Windows 도메인 계정 행(③ 표에서 ‘확인 필요’ 인 방식이라 비밀번호 방식으로 바꿈) · ‘게스트 계정을 받아 쓰는 곳 여덟 군데’(검색하니 파일 열한 개 — 정정).

§2 는 코드로 확인한 사실, §3~§7 은 시안 단계에서 채운 제안이다. 구현 기록은 컨펌 뒤 §10 에 채운다.

## 1. 요구 (사용자 2026-12-22)

> "공통 기능에 모든 서버의 접속 계정 정보를 저장하는 기능 추가해줘, 이름은 "키볼트"
> 각각의 기능에서 서버 접속할때 계정 정보가 필요하면 "키볼트" 에서 계정 정보를 받아서 접속하는 기능을 만들고 싶어"
> "시안 만들어서 보여줘"
> "csv import/excel import 기능도 만들어줘, 추가하면 좋은 기능도 제안해줘"

2판에서 더해진 요구(같은 날):

> "접속 정보 저장을 법인별로/vm/bremetal/network장비/idarc/linux/windows 를 구변해서 사용하거나 입력할 할 수 있게 해줘"
> "시안에 반영해서 보여줘"
> "구분자를 사용자가 추가할 수있게 설정에서 지정할 수있게 해줘"
> "접속 정보를 password ssh-key 등으로 다양하게 입력할 수있게 해줘"
> "데이터독, 레딧, 스텍 오버플로우 등을 참고해서 유용한 기능 추가해줘"

‘공통 기능’ 은 ‘모든 기능이 같이 쓰는 공용 모듈(서버) + 관리 화면’ 으로 읽었다 — 포탈 메뉴에 ‘공통 기능’ 이라는 묶음은 없다(`web/src` 검색 — 공통 기능 목록 화면은 코드 목록이다). 다른 뜻이면 D3 을 다시 정한다.
‘구분자’ 는 ‘구분(계정을 나누는 종류)’ 으로 읽었다 — CSV 의 칸 구분 문자를 뜻한 것이면 ④ 를 다시 그린다. 여섯 낱말(VM · 베어메탈 · 네트워크 장비 · iDRAC · Linux · Windows)은 서로 다른 축(종류 / OS)이라 ‘종류 × OS = 기본 구분 6개’ 로 풀었다(D14).

## 2. 지금 코드에서 확인한 것(설계의 근거)

| 항목 | 지금 | 위치 |
|---|---|---|
| 비밀을 봉인해 저장하는 모듈 수 | 40개(함수 이름 `sealSecretsDeep` · `sealSecret(` · `sealAlways(` · `sealValue(` 검색 기준 · 봉인 모듈 자신 포함) | `server/src/**` |
| 서버 등록부 | 서버마다 `username` · `password` 한 벌, 또는 참조 `credRef`(공통 계정) · `keyRef`(SSH 키) · `inherit`(계층 승인 — 주소 · 포트 · OS 에 묶임). 서버 한 대에 계정 하나 | `server/src/bmstor/registry.js` 머리말 · `inheritKeyOf` · `inheritActive` |
| 공통 계정 · SSH 키 | 공통 계정 최대 500 · 키 최대 200 · OS 는 linux / windows · 허용 기능 7종(`KEY_FEATURES`) · 평문 정책이면 저장 거부(`keyVaultIssue`) | `server/src/bmusage/onboard/keyStore.js:33~83` |
| 기능 목록 | `bm-usage` · `bm-storage` · `disk-audit` · `disk-audit-install` · `focus-mon-prep` · `server-info` · `server-cmd` | `server/src/sshaccess/service.js:39~51` `FEATURE_CATALOG` |
| 접속 코어를 타는 기능 | 베어메탈 사용률 · 베어메탈 스토리지 · 집중 모니터링 · 서버 정보 · 서버 명령 실행 | `bmusage/poller.js` · `bmstor/poller.js` · `bmusage/focus/run.js` · `serverinfo/service.js` · `servercmd/service.js` |
| 키 사용 기록 | (키 지문, 서버, 기능)마다 처음 · 마지막 · 횟수 · 결과 · 90일 보존 · 비밀 없음 · 판정에 쓰지 않음. 비밀번호 계정에는 지문 묶음이 없다 | `server/src/sshaccess/usage.js` 머리말 |
| 엣지가 수집하는 서버 | 계층 지정 · 승인은 409 `edge-delegated`(계정은 그 엣지 포탈에서). 서버 전용 계정은 수집 작업 spec 에 실려 엣지로 간다(엣지는 저장 · 로깅하지 않음) | `bmstor/registry.js:365 · 404 · 432` · `agent/bmstorWorker.js` 머리말(중앙 쪽 작업 생성 코드는 읽지 않았다) |
| 관리자 비밀번호 원장 | `pwrotate.db` — 값은 칸마다 항상 암호화 · 값을 싣는 응답은 `/ledger/reveal`(한 대 · 한 칸 · 본인 OTP) · `/ledger/offsite`(사람이 넣은 문구로 봉인한 사본) · `/ledger/rederive` 뿐 | `server/src/routes/admin/pwrotate.js:6 · 294 · 341` · `pwrotate/vault.js` |
| 일괄 변경 뒤 저장 계정 갱신 | 검증된 새 값을 등록부마다 따로 갱신 | `server/src/pwrotate/credsync.js` |
| 통합 계정 관리(RMA) | 계정 최대 500 · 허용 엣지 + 허용 대상 · 엣지가 실행 직전에 받아 감 · 읽기 API 는 비밀 미반환 | `server/src/security/credentialStore.js` 머리말 |
| CSV · Excel 가져오기(서버 온보딩) | 파일 바이트는 메모리에서만 · 상한 4MB · 5,000행 · 칸 1,024자 · 64열 · `.xls` 거부 · **비밀 칸은 값을 읽지 않는다** | `server/src/bmusage/onboard/importParse.js:17~20` |
| 설정 화면 주소 | `#/settings/<k>` — 보안 묶음에 `secrets`(자격증명 저장 방식) · `ssh-access`(서버 접속) 등 | `web/src/views/Settings.jsx:121~129` |

2판에서 더 확인한 것:

| 항목 | 지금 | 위치 |
|---|---|---|
| VM 게스트 계정 | vCenter 마다 `username` · `password`(공용) · `winUsername` · `winPassword`(Windows 공용) · `vms[vmId]`(VM 전용 · `passwordless`). 고르는 순서 = VM 전용 → Windows 공용 → 공용 | `server/src/gpu/settings.js` `resolveVmCreds` |
| 게스트 계정을 받아 쓰는 파일 | 11개(함수 이름 `resolveVmCreds` 검색 · 정의 파일과 릴리스 노트 제외) — `gpu/poller.js` · `gpu/sshCollect.js` · `guest/accountService.js` · `guest/acctManual.js` · `inventory/osScanner.js` · `ossec/acctGate.js` · `ossec/runner.js` · `pwrotate/credsync.js` · `routes/admin/gpuGuest.js` · `search/deepSearch.js` · `security/guestScanScheduler.js` | `server/src/**` |
| 게스트 계정이 엣지로 가는 길 | 중앙이 엣지별 설정 파일(`central-agent-gpu-guest.json` — 암호화 정책이면 봉인)을 두고 엣지가 받아 간다 | `central/agentGpuGuestConfig.js:182 · 208` · `agent/gpuGuestConfigPull.js` |
| iDRAC 계정 | 장비 항목마다 `username` · `password` · `datacenterId`(법인) · `scanRangeId`. 스캔 대역 묶음마다 `username` · `password` · `agent`(맡을 엣지 — 비면 중앙). 공통 계정(kind `idrac`)은 적용할 때 장비 항목에 복사된다 | `idrac/registry.js` · `idrac/scanRanges.js:12~15` · `bmusage/onboard/keyStore.js` |
| 네트워크 장비 계정 | CVP 서버 = `authMode` token 또는 password · SAN 스위치 = `username` · `password`(최대 300대). 둘 다 `datacenterId` · `agent` 를 갖고, 엣지가 자격증명이 든 자기 목록을 받아 간다. SNMP 로 수집하는 코드는 찾지 못했다(검색어 기준). 이더넷 스위치에 직접 붙는 코드도 찾지 못했다 | `cvp/registry.js` · `sanswitch/registry.js` · `agent/cvpConfigPull.js` · `agent/sanSwitchConfigPull.js` |
| SSH 인증 | 비밀번호 · 개인 키 · 키 암호 · 키보드 응답 방식. 인증 전에 호스트 키를 판정한다 | `proxy/sshExec.js` |
| WinRM 인증 | Negotiate · NTLM 만. Kerberos 미지원(오류 문구에 명시). WinRM 으로 붙는 기능은 `servercmd/service.js` 만 확인했다 | `winrm/client.js` |
| SSH 키를 넣는 길 | 화면 본문(`KS.addKey`) · 키 폴더 승인(`CONFIG_DIR/ssh-keys-inbox/<법인>/` — 소유자 + OTP). 포탈이 키를 만드는 코드는 없다. PuTTY 머리글을 알아보는 판정은 있다(읽어 들이는지는 미확인) | `sshaccess/service.js:323` · `sshaccess/inbox.js` · `bmusage/onboard/keyParse.js` |
| 공통 계정의 ‘법인’ 칸 | 값은 **vCenter id** 이고 빈 값은 전 법인이다(운영 규칙은 법인 1 : vCenter N — D17 · D18) | `bmusage/onboard/keyStore.js` |
| 법인 등록부 | `datacenters.json` — 법인 목록 + `assign`(vCenter → 법인) | `datacenter/store.js` 머리말 |
| 가져오기 인코딩 | BOM(UTF-8 · UTF-16) → 엄격 UTF-8 → EUC-KR, 어느 것도 아니면 파일 거부 | `bmusage/onboard/importParse.js` |
| 내보내기 수식 주입 방지 | 공용 함수가 이미 있다 | `server/src/util/csv.js:129` · `web/src/util/csv.js:27` `csvCell` |

## 3. 아트보드

| 파일 | 내용 |
|---|---|
| `Main.dc.html` | ① 개요 — 2판에서 바뀐 것(요청 넷) · 원칙 셋 · 지금 저장된 곳(구분별) · 기능이 계정을 받아 접속하는 흐름 · 항목 한 건 · 바꾸지 않는 규칙 · 단계(1~6) · 한계 |
| `Vault.dc.html` | ② 키볼트 화면(`#/settings/key-vault` 제안) — 상태 줄 · 탭 · **법인 × 구분 현황 표** · 법인 목록 + 구분 버튼 · 구분에 걸린 계정 · 대상 표 · 다른 구분 미리보기 · 계정 추가(인증 방식별 입력 칸) · 대상 한 개 열기 · 기능 화면의 안내 링크 |
| `Kinds.dc.html` | ③ 구분 · 인증 방식(`#/settings/key-vault/kinds` 제안) — 축 셋 · 구분 목록(기본 6 + 사용자 구분 예 3) · 구분 추가 · 사용자 구분이 하는 일 / 못하는 일 · 고르는 순서 5단계 · 인증 방식 × 구분 표 · 넣지 않은 방식 |
| `Import.dc.html` | ④ CSV · Excel 가져오기 — 양식 열 14개 · 예시 · 올리기 · 미리보기 판정 · Excel · CSV 가 값을 바꾸는 경우 · 적용 · 접속 시험 |
| `Extras.dc.html` | ⑤ 추가하면 좋은 기능 E1~E25 — 조사 범위(못 본 곳) · 새로 더한 E13~E25 · 조사에서 설계에 반영한 것 · 1판의 E1~E12 · 참고한 곳 |
| `Decide.dc.html` | ⑥ 정해 주실 것 D1~D21(권장 기본값 · 다른 선택 · 이유와 값) · 구현 단계 · 확인하지 못한 것 |

## 4. 구조(제안)

- **축 셋**: ① 법인 ② 구분(설정에서 더하고 고친다) ③ 인증 방식(코드가 정한 목록 — 구분에서 켜고 끈다).
- **기본 구분 6개 = 종류 × OS**: 베어메탈 Linux(`bm-linux`) · 베어메탈 Windows(`bm-windows`) · VM Linux(`vm-linux`) · VM Windows(`vm-windows`) · iDRAC(`idrac`) · 네트워크 장비(`network`). 지울 수 없고 이름 · 순서만 바꾼다. 키는 가져오기 파일 · 사용 기록 · 감사 기록이 가리키므로 만든 뒤에는 바꾸지 않는다.
- **사용자 구분** = 이름 + 키 + **바탕**(기본 구분 하나의 접속 방식을 따른다) + 인증 방식 · 허용 기능 좁히기. 새 접속 방식은 설정으로 만들 수 없다(코드가 있어야 돈다). 포탈에 붙는 기능이 없는 장비는 ‘아직 없음’ 으로 보인다. 대상은 사람이 지정한다(화면에서 고르기 · 가져오기의 구분 칸).
- **고르는 순서(좁은 것이 이긴다)**: 1 대상 전용 → 2 묶음(VM = vCenter(서비스) · iDRAC = 스캔 대역) → 3 법인 × 사용자 구분 → 4 법인 × 기본 구분 → 5 없음(붙지 않는다). **없을 때만 다음으로 가고 거부됐을 때는 넘어가지 않는다**(계정을 차례로 넣어 보지 않는다). 한 대상에서 한 기능은 계정 하나(저장할 때 강제).
- **인증 방식**: 비밀번호(전 구분) · SSH 키(베어메탈 Linux — VM Linux · SAN 스위치는 접속 코드를 고쳐야 하는 ‘후보’) · 도메인 계정(베어메탈 Windows — NTLM · VM Windows 는 ‘확인 필요’) · API 토큰(CVP 서버) · 빈 비밀번호 계정(VM 전용 계정에만). 넣지 않은 것: SNMP(쓰는 기능 없음) · Kerberos(WinRM 코드 미지원) · SSH 인증서 · LAPS(E22 · E23) · sudo 용 비밀번호(일괄 변경이 자기 흐름에서만 쓴다).
- **조회 창구 하나**: 기능은 ‘이 대상 · 이 기능’ 만 청한다. 키볼트가 대상의 법인 · 구분을 알아내 계정을 고르고, 판정(허용 기능 · 정지 · 법인 사용 중지 · 같은 계정 탐침)한 뒤 접속 직전에 메모리로만 건넨다. 결과(성공 · 로그인 거부)도 키볼트가 기록한다. 이 순서는 베어메탈(`sshaccess/readServer.js` · `bmusage/onboard/refs.js withResolvedAuth`)과 VM 게스트(`ossec/acctGate.js`)에서 지금도 구분마다 따로 돈다 — 새로 만드는 것은 구분 목록 · 창구 · 저장소 · 화면 · 가져오기다.
- **저장과 순서**: 화면 · 입력 · 가져오기는 처음부터 여섯 구분 전부(아직 옮기지 않은 구분은 그 기능의 지금 저장소를 그 저장 규칙대로 읽고 쓴다). 저장소 통합과 기능 연결은 구분 하나씩 릴리스한다(베어메탈 → VM → iDRAC → 네트워크 장비). 엣지로 계정이 가는 길은 구분마다 지금 방식 그대로(D7).
- **바꾸지 않는 규칙**: 값은 응답 · 화면 목록 · 감사 · 로그 · 내보내기에 싣지 않는다 · 저장된 비밀을 대상에 묶는 쓰기(추가 · 가져오기 · 구분 바꾸기)와 구분 추가 · 고치기는 설정 소유자 등급 + 본인 OTP · 자동 재시도 없음 · 주소 · 포트 · OS 가 바뀌면 승계하지 않는다 · 저장소 · 구분 목록 · 상태 파일을 못 읽으면 붙지 않는다 · 암호화 정책에서만 저장한다.
- **한계**: 한 곳에 모으면 그 한 곳이 뚫렸을 때 잃는 것도 커진다. 암호화 키 파일이 포탈 서버에 같이 있어 파일 사본 · 백업 유출은 막지만 포탈 서버가 통째로 장악되는 경우는 막지 못한다. 2판은 범위가 1판보다 크게 늘었다(단계 4~6 이 새로 생겼다).

## 5. 가져오기 규칙(제안)

- 양식 열(한 시트): `corp` · `kind` · `scope`(all · group · target) · `target` · `group` · `auth`(password · ssh-key · domain · token) · `username` · `domain` · `password` · `key`(저장된 키 이름 — 키 본문은 받지 않는다) · `token` · `expires` · `features` · `note`. ‘계정 없는 대상을 채운 양식’ 을 법인 · 구분을 골라 내려받을 수 있다. Excel 양식의 값 칸은 텍스트 서식으로 만든다.
- 파일이 구분을 새로 만들지 않는다(목록에 없는 구분은 건너뜀). 그 구분이 받지 않는 인증 방식도 건너뜀.
- 여러 대상에 걸리는 행(구분 전체 · 묶음)은 올릴 때 켠 경우에만 받고, 미리보기에서 ‘몇 대에 걸림’ 을 줄마다 확인받는다(D12 — 1판의 ‘대상 전용만’ 을 바꿨다). 적용 뒤 한 대 먼저 붙어 본다(E16).
- 파일 · 해석한 값은 메모리에서만. 미리보기 응답에는 값이 없다(‘있음 · 없음 · 앞뒤 공백 · 숫자 칸’ 만). 미리보기와 적용 사이에 서버는 값을 들고 있지 않는다 — 적용 때 브라우저가 같은 파일을 다시 보내고 서버가 같은 파일인지 확인한다.
- 판정: 새로 넣음 · 그대로(덮어쓰기 꺼짐) · 확인 필요(여러 대상에 걸림 · 앞뒤 공백 · 제조사 기본값과 같은 조합) · 건너뜀(등록되지 않은 대상 · 값 없음 · 목록에 없는 구분 · 받지 않는 인증 방식 · 이름이 겹치는 VM · Excel 숫자 칸과 날짜 칸).
- 적용은 한 번의 저장(전부 또는 전무) · 설정 소유자 등급 + 본인 OTP. 들어간 계정은 ‘미확인’ 으로 시작한다. 접속 시험은 원할 때만 · 대상당 한 번.
- 막지 못하는 것: 평문 비밀번호가 적힌 파일은 올린 사람 PC 에 남는다.

## 6. 추가 기능 제안(⑤)

| 번호 | 제안 | 권장 |
|---|---|---|
| E1 | 누락 · 고아 점검 | 1차에 같이 |
| E2 | 비밀번호 일괄 변경 결과 자동 반영 | 1차에 같이(빠지면 변경 직후 수집이 옛 값으로 거부된다) |
| E3 | 변경 이력(값 제외) | 1차에 같이 |
| E4 | 허용 기능 묶음 | 1차에 같이 |
| E5 | 값 나이 · 오래된 값 알림 | 열은 1차 · 메일은 2차(알리기만 하고 강제하지 않는다) |
| E6 | 같은 값을 쓰는 서버 묶음 | 2차 |
| E7 | 봉인 사본 내보내기 | 2차 |
| E8 | 붙여넣기로 가져오기 | 2차 |
| E9 | 긴급 열람 | D5 로 결정(켜면 E24 도 같이) |
| E10 | 법인 엣지 금고 | D7 로 결정 |
| E11 | 외부 금고 연동 | 지금은 하지 않기를 권함(저장 층만 갈아 끼울 수 있게) |
| E12 | 주기 자동 로그인 검증 | 하지 않기를 권함(계정 잠금 · 자동 재시도 금지 규칙과 반대) |
| E13 | 제조사 기본 계정 경고 | 1차에 같이 |
| E14 | 영향 범위 미리보기(바꾸거나 지우기 전에 ‘쓰는 대상 몇 대 · 어느 기능’) | 1차에 같이 |
| E15 | 마지막 사용 · 안 쓰는 계정 | 1차에 같이 |
| E16 | 한 대 먼저, 그다음 나머지 | 1차에 같이 |
| E17 | 담당자가 바뀔 때 바꿀 목록 | 2차 |
| E18 | 접속 시험 결과를 원인별로 | 1차에 같이(가려낼 수 있는 것만) |
| E19 | SSH 키 형식 안내 | 1차에 같이 |
| E20 | 내보내기의 수식 주입 방지 | 1차에 같이(빠지면 결함) |
| E21 | 만료일 | 칸 · 표시는 1차 · 메일 알림은 2차 |
| E22 | SSH 인증서(짧게 쓰는 서명) | 지금은 하지 않기를 권함 |
| E23 | Windows LAPS 연동 | 쓰고 있으면 후보 |
| E24 | 열람 뒤 교체 예약 | D5 에 따라 |
| E25 | 비상 계정 표시 | 2차 |

조사에서 설계 자체에 반영한 것: 구분을 사용자가 만든다(데이터독 연결 묶음의 식별 태그) · 대역 · vCenter 묶음에 계정을 건다(데이터독 네트워크 장비 자동 탐색) · 기능은 값이 아니라 손잡이만 갖는다(데이터독 Agent 비밀 관리) · 저장한 값은 다시 보이지 않는다(데이터독 애플리케이션 키) · 좁은 범위가 이긴다(Ansible — 2차 자료로만 확인) · 값 나이는 보이되 강제로 바꾸게 하지 않는다(NIST SP 800-63B — 2차 자료의 인용) · 오래된 값으로 계속 두드리지 않는다(AD 계정 잠금 자료).

## 7. 조사 범위와 참고한 곳

**못 본 곳**: 레딧 · 스택 오버플로우 · 서버 폴트는 검색 도구의 접근이 그 사이트에서 거부되어 읽지 못했다(돌아가는 길을 쓰지 않았다). 그 자리는 같은 주제의 공개 문서로 채웠다. 원문을 직접 읽은 것은 데이터독 세 쪽(그중 비밀 관리 쪽은 앞부분만)이고 나머지는 검색 요약으로 확인했다.

| 자료 | 주소 | 쓴 곳 | 읽은 방법 |
|---|---|---|---|
| 데이터독 — 연결 · 연결 묶음 | docs.datadoghq.com/actions/connections/ | 구분 · 묶음 | 원문 |
| 데이터독 — Agent 비밀 관리 | docs.datadoghq.com/agent/configuration/secrets-management/ | 원칙 2 | 원문 앞부분 + 요약 |
| 데이터독 — API · 애플리케이션 키 | docs.datadoghq.com/account_management/api-app-keys/ | E14 · E15 · D5 | 원문 |
| 데이터독 — 자격증명 관리 안내 | docs.datadoghq.com/getting_started/access_for_enterprises/credential_management/ | E15 · E17 · E21 | 검색 요약 |
| 데이터독 — 네트워크 장비 SNMP 설정 | docs.datadoghq.com/network_monitoring/devices/snmp_metrics/ | 묶음(대역) | 검색 요약 |
| Dell — iDRAC 기본 계정 안내 | dell.com/support/kbdoc/en-us/000133536 | E13 | 검색 요약 |
| Microsoft — 앞에 오는 0 과 큰 수 유지 · 자동 데이터 변환 | support.microsoft.com/en-us/excel/keeping-leading-zeros-and-large-numbers | ④ 가져오기 | 검색 요약 |
| OWASP — CSV Injection · CWE-1236 | owasp.org/www-community/attacks/CSV_Injection | E20 | 검색 요약 |
| Microsoft — UAC 원격 제한(KB 951016) | support.microsoft.com/help/951016 | E18 | 검색 요약 |
| Microsoft — 개인 키 형식 오류 안내 | learn.microsoft.com/en-us/troubleshoot/power-platform/power-automate/desktop-flows/invalid-private-key-file-error | E19 | 검색 요약 |
| HashiCorp Vault — 서명 SSH 인증서 | vaultproject.io/docs/secrets/ssh/signed-ssh-certificates | E22 | 검색 요약 |
| Microsoft — Windows LAPS 개요 | learn.microsoft.com/en-us/windows-server/identity/laps/laps-overview | E23 | 검색 요약 |
| Okta · Devolutions — 반출 · 반납 | help.okta.com/oie/en-us/content/topics/privileged-access/pam-checkout-checkin.htm | E24 | 검색 요약 |
| Microsoft — 비상 접근 계정 관리 | learn.microsoft.com/azure/active-directory/roles/security-emergency-access | E25 | 검색 요약 |
| Bitwarden — 비밀번호 교체 | bitwarden.com/help/password-rotation/ | E14 · E16 | 검색 요약 |
| Varonis — AD 계정 잠금 | varonis.com/blog/active-directory-account-lockout/ | 잠금 방지 규칙 | 검색 요약 |
| NIST SP 800-63B(4판) | pages.nist.gov/800-63-4/sp800-63b/authenticators | E5 | 2차 자료의 인용 |

## 8. 정해 주실 것(⑥) — 권장 기본값

(2판) 표시는 2판에서 새로 생겼거나 권장이 바뀐 항목이다.

| 번호 | 정할 것 | 권장 기본값 |
|---|---|---|
| D1 (2판) | 담는 범위와 순서 | 화면 · 입력 · 가져오기는 처음부터 여섯 구분 전부 · 저장소 통합과 기능 연결은 구분 하나씩 릴리스(베어메탈 → VM → iDRAC → 네트워크 장비) |
| D2 | 저장하는 곳 | 대상 전용 · 묶음 · 구분 계정은 새 저장소(SQLite · 칸마다 항상 암호화) · 공통 계정 · SSH 키 파일은 그대로 두고 화면만 합침 |
| D3 | 화면 위치 | 설정 › 보안 › ‘키볼트’ 새 항목(`#/settings/key-vault` · 구분 관리는 그 안의 탭) · `ssh-access` 주소는 유지 · 서버는 공용 모듈 하나 |
| D4 | 누가 다루나 | 쓰기(구분 추가 · 고치기 포함) = 설정 소유자 등급 + 본인 OTP · 목록 보기 = 전 법인 범위 관리자 |
| D5 | 저장한 값 다시 보기 | 두지 않음 |
| D6 | 가져오기 덮어쓰기 | 기본 꺼짐 |
| D7 (2판) | 엣지가 수집하는 대상의 계정 | 구분마다 지금 방식 그대로 — 편의를 고른 타협 · 엣지 금고(E10)는 2차 후보 |
| D8 (2판) | 어느 계정이 쓰이나 | 대상 전용 → 묶음 → 법인 × 사용자 구분 → 법인 × 기본 구분 → 없음 · 없을 때만 다음으로 · 거부되면 넘어가지 않음 |
| D9 | 지금 계정의 이전 | 구분을 옮기는 릴리스마다 자동 이전 + 결과 표시 · 옛 칸은 다음 릴리스에서 지움(두 단계) |
| D10 | 평문 저장 방식인 포탈 | 키볼트의 새 저장소는 ‘암호화’ 에서만 켜짐 · 전환 전까지 지금 방식 그대로 |
| D11 | 통합 계정 관리와 합치나 | 합치지 않고 링크만 |
| D12 (2판) | 가져오기가 받는 것 | 대상 전용은 항상 · 여러 대상에 걸리는 계정은 켠 경우에만 + ‘몇 대에 걸림’ 확인 · SSH 키 본문은 받지 않음 |
| D13 | 대상을 지울 때 | 그 대상 전용 계정도 같이 지움 |
| D14 (2판) | 기본 구분 | 여섯 개(종류 × OS) · 화면에서 ‘VM 전체’ · ‘Linux 전체’ 로 묶어 봄 |
| D15 (2판) | 사용자가 추가하는 구분 | 이름 · 키 · 바탕 하나 · 인증 방식과 허용 기능은 바탕 안에서 좁히기만 · 최대 50개 |
| D16 (2판) | 사용자 구분에 대상을 넣는 방법 | 사람이 지정(화면에서 고르기 · 가져오기의 구분 칸) — 이름 규칙 자동 분류는 하지 않음 |
| D17 (2판) | 법인을 넘는 계정 | 새로 만들지 않음 · 이미 있는 ‘전 법인’ 공통 계정은 두되 따로 보이고 나누기를 권함 |
| D18 (2판) | ‘법인’ 의 단위 | 법인을 맨 위에 · vCenter(서비스)는 ‘묶음’ · 지금 공통 계정의 법인 칸(vCenter id)은 그 vCenter 의 묶음 계정으로 옮김 |
| D19 (2판) | 이번에 넣는 인증 방식 | 지금 코드가 실제로 붙는 것 전부 · ‘후보’ 둘(VM Linux · SAN 스위치의 SSH 키)은 넣지 않음 |
| D20 (2판) | VM · iDRAC · 네트워크 장비 계정의 허용 기능 | 나누지 않음(지금과 같음) · 베어메탈만 기능별 |
| D21 (2판) | ‘네트워크 장비’ 에 드는 것 | CVP 서버 · SAN 스위치 · 이더넷 스위치 한 대씩의 계정은 받지 않음 · 스토리지 · PDU · 관리 서버는 여섯 구분 뒤의 단계 |

구현 단계(안): ① 창구 · 구분 · 베어메탈(이전 + 연결 + 일괄 변경 반영) → ② 화면(여섯 구분 입력 · 조회) → ③ 가져오기 → ④ VM → ⑤ iDRAC → ⑥ 네트워크 장비. 단계마다 릴리스를 권한다. 1판은 ①~③ 뿐이었고 ④~⑥ 이 2판에서 새로 생겼다.

## 9. 확인하지 못한 것

- 레딧 · 스택 오버플로우 · 서버 폴트 — 접근이 거부되어 읽지 못했다(§7).
- 베어메탈의 다섯 기능 가운데 Windows 로 붙는 것이 정확히 어느 것인지 — `servercmd/service.js` 만 코드로 확인했다. 1판 ② 표가 Windows 서버의 허용 기능에 ‘사용률’ 을 적은 것은 근거가 불확실했다(2판에서 그 행을 뺐다).
- VM Windows 게스트에 도메인 계정 이름을 적으면 도는지(③ 표의 ‘확인 필요’).
- Windows 접속 시험에서 ‘로그인은 됐지만 권한이 걸러짐’ 을 가려낼 수 있는지(E18).
- PuTTY 형식 키를 지금 읽어 들이는지(E19 — 머리글 판정이 있다는 것만 확인).
- iDRAC 공통 계정의 복사 방식을 참조 방식으로 바꿀 때 스캔 · 수집에 미치는 영향(단계 5 설계 때 다시 본다).
- 여섯 구분 밖 장비 등록부(스토리지 · PDU 등)의 계정 구조. ESXi 호스트 계정이 어디에 저장되는지는 찾지 못했다.
- 포탈 백업이 비밀 파일과 암호화 키를 어떻게 다루는지(`backup/service.js` 미독 — E7) · 암호화 키 교체 기능의 유무(`security/secretVault.js` 에서 검색어로는 찾지 못했다 — 없다고 단정하지 않는다).
- 평문 방식으로 운영 중인 법인 포탈 수(D10) · Windows LAPS 사용 여부(E23).
- 엣지 수집 작업에 서버 전용 계정이 실리는 중앙 쪽 경로(엣지 워커 머리말로만 확인 — D7).
- Excel ‘숫자 칸 · 날짜 칸’ 을 공용 읽기 함수(`svcmon/formats.js loadXlsxValues`)로 가려낼 수 있는지 — 구현 때 확인하고 안 되면 만들기 전에 다시 묻는다.
- 뷰어의 ‘전체 창으로 열기’ 모양 · 400px 모양(머리말의 ‘모양 확인’).

## 10. 구현 기록

컨펌 뒤 채운다.
