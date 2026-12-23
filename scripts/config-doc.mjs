#!/usr/bin/env node
/**
 * scripts/config-doc.mjs — CONFIG_DIR 에 만들어지는 설정·데이터 파일 목록을 코드에서 추출해
 * `docs/CONFIG-FILES.md` 를 만든다(v2.448).
 *
 * 왜: 운영자가 백업·이관·장애 대응을 하려면 "어떤 파일이 무엇을 담고, 지우면 무슨 일이 나는지"를
 * 알아야 하는데 그 목록이 어디에도 없었다. 파일은 코드가 만들므로 코드가 진실의 원천이다.
 *
 * 추출 항목: 파일명 · 정의 모듈 · 용도(모듈 상단 주석 첫 줄) · 비밀 포함 여부(0600/secret 힌트) ·
 * 원자적 쓰기 여부(atomicWriteFileSync) · 손상 보존(preserveCorrupt).
 * 파일 내용은 읽지 않는다(비밀 노출 없음).
 *
 * 사용: node scripts/config-doc.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'server', 'src');
const OUT = path.join(ROOT, 'docs', 'CONFIG-FILES.md');

/** 파일별 사람이 쓴 설명·주의사항. 코드에서 뽑을 수 없는 '지우면 어떻게 되는가'를 담는다. */
const NOTES = {
  'periodic.db': ['정기 점검 보고 보관 DB — 회차 · 전달 기록(v3.32) · 백업 적재 원장(pr_bk_* — v3.59 · v3.87 부터 실제 출처 관측만 — 그 전 판이 쌓은 옛 줄은 가르기 규칙만큼만 옮긴다). 파일: `<dbDir>/periodic.db`(설계 §4.4 · §9).', ''],
  'periodic-demo.db': ['정기 점검 보고 백업 적재의 데모 원장(v3.87 — 데모 자료 관측만 · 데모 모드의 3절만 읽는다). 파일: `<dbDir>/periodic-demo.db`.', '실제 원장(periodic.db)과 파일째 가른다. 데모 모드가 아닌 데이터 소스로 바꾸면 데모 시드 정리가 모든 줄을 지운다. 처음 쓸 때 생긴다(읽기 · 정리는 만들지 않는다).'],
  'portal.env': ['환경변수(설치본이 읽는 유일한 설정 파일)', '⚠ 지우면 인증 비밀·중앙 토큰이 사라져 로그인·수집이 전부 끊긴다. 포탈 백업에 들어가지만 키 · 토큰 값(SECRETS_KEY · AUTH_SECRET · *_TOKEN 등)은 가려서 싣고 복원 때 지금 호스트의 값을 이어 쓴다 — 그 값은 백업과 따로 보관. 자세한 키는 docs/ENV.md'],
  'auth-secret': ['세션 토큰 서명 키(자동 생성)', '⚠ 바뀌면 전 사용자 세션 무효(재로그인). 유출 시 임의 계정 토큰 위조 가능 — 0600 유지. 포탈 백업에 들어가지 않는다(확장자 없음) — 없으면 새로 만들고 모두 다시 로그인할 뿐이다'],
  'users.json': ['포탈 계정(역할·비밀번호 해시·OTP 시드 — 자격증명 저장 방식이 암호화면 OTP 시드는 봉인, 키는 secrets-key/SECRETS_KEY 로 번들 밖 · 보안 잔여 11-27 M3)', '⚠ 지우면 관리자 계정이 사라진다. 기동 시 초기 관리자만 재생성. 암호화 설치의 OTP 시드는 이 호스트의 키로만 열린다 — 키 없이 다른 호스트로 복원하면 OTP 재등록이 필요하다(복원 예약 경고가 알린다)'],
  'secrets-keycheck': ['포탈이 쓰는 키 확인 값(포탈 키로 봉인한 상수 — 보안 잔여 11-27 M3)', '비밀이 아니다. 콘솔 OTP 도구(vmware-portal-otp · vmware-portal-users)가 자기 키가 포탈과 같은지 이 값으로 확인한다(같을 때만 새 OTP 시드를 봉인). 확장자가 없어 백업에 들어가지 않는다. 지우면 포탈이 다음 기동 때 다시 쓴다 — 그 전까지 콘솔 도구의 새 OTP 등록은 거절된다'],
  'ssh-keys.json': ["SSH 키 저장소 + 법인 공통 계정(7b단계 · 설계 PROFILES §18 'SSH 키 저장소' · §19 자격증명).", '⚠ 개인키 · passphrase · 공통 계정 비밀번호는 봉인돼 있어도 포탈 백업에는 싣지 않는다(지문 · 공개키 · 이름만 — bmusage/onboard/keyBundle.js). 복원은 지금 파일의 같은 키 · 계정 값을 이어 붙이므로 다른 호스트로 복원하면 봉인 키를 함께 옮겨도 그 키는 빠지고 계정은 비밀번호 없이 남는다 — 설정 › 보안 › 서버 접속(SSH · Windows)에서 다시 등록(위 🔐)'],
  'secrets-key': ['자격증명 봉인 키(암호화 모드)', '⚠ 포탈 백업에 들어가지 않는다(확장자 없음 — portal.env 의 SECRETS_KEY 값도 가려진다). 백업과 따로 보관할 것. 지우거나 키 없이 다른 호스트로 복원하면 봉인된 장비 비밀번호(다시 입력)와 OTP 시드(sudo vmware-portal-otp 로 다시 등록)를 열 수 없다 — 복구는 SECRETS_KEY_LOST=true 를 넣고 한 번 재시작(위 🔑)'],
  'secrets-policy.trusted.json': ['자격증명 저장 방식 정책의 신뢰 사본(S-07)', '정책 파일이 손상·유실되면 이 사본으로 복구한다. 둘 다 없는데 암호화 흔적이 있으면 새 비밀 저장을 막는다(평문 저장 금지) — 지우지 말 것'],
  'security-session.trusted.json': ['세션 보안 설정의 신뢰 사본(98회차 — S-07 과 같은 모양)', '정상으로 읽거나 저장할 때 본 파일과 같게 맞춘다. 본 파일이 손상·읽기 오류·유실이면 직전 값 → 이 사본 순으로 쓰고, 둘 다 없는 손상·읽기 오류는 엄격 값(전 계정 OTP 전용 · 단일 세션 · 총 상한 8시간)으로 돈다. 백업 복원 대상이 아니다. 기본값으로 되돌리려면 두 파일을 함께 지운다'],
  'peer-trust.json': ['장비 SSH 호스트키·TLS 인증서 지문 신뢰 저장소(검토 S-01·S-02)', '종류(ssh/tls)·호스트·포트마다 승인·관찰·거부 지문과 정책(enforce/observe)을 담는다. 손상이면 보존 후 두 종류 모두 enforce 로 닫는다 — 지우면 승인 기록이 사라져 새 설치처럼 엄격 모드로 시작한다(장비마다 다시 승인)'],
  'tls-ca-bundle.pem': ['장비 TLS 사설 CA 번들(PEM — 관리자가 직접 둔다, 검토 S-02)', '비밀이 아니다. 백업 확장자 화이트리스트 밖이라 백업에 들어가지 않는다 — 복원 뒤 다시 둘 것. 개인키를 넣지 말 것(인증서가 아닌 블록은 세어 경고한다)'],
  'release-signing-keys.conf': ['업그레이드 서명 신뢰 공개키(호스트 관리자가 직접 둔다, 검토 S-10)', '비밀 없음(공개키). 웹 경로로 쓸 수 없는 확장자다. 회수(revoked)는 저장소 키 파일보다 이긴다. 0600/0640 권장'],
  'storage-usage-mail.json': ['스토리지 사용량 예약 메일 설정(v2.789 — 켜기·요일·시각·받는 사람·표 단위. 비밀 없음, 주소는 담는다)', '손상이면 보존하고 저장(409)·정기 발송을 멈춘다(손상본 위에 기본값을 덮어 받는 사람이 사라지지 않게). 지우면 예약 메일이 꺼진 기본값으로 돌아간다'],
  'storage-usage-mail-state.json': ['스토리지 사용량 예약 메일 회차·기록(상태, v2.789)', '상태 파일(백업 감시 제외). 처리한 회차·마지막 발송·최근 기록 20건(받는 사람 수만 — 주소는 적지 않는다). 중앙만 쓴다. 지우면 지금 이전의 가장 최근 회차가 30분 안이면 한 번 더 보낼 수 있다'],
  'isidu-mail-state.json': ['아이실론 디렉터리 사용량 결과 메일 기록(상태, v2.738)', "상태 파일(백업 감시 제외). 대상마다 마지막으로 다룬 조사·마지막 실패 알림 시각·마지막 발송 결과(받는 사람 수 — 주소는 적지 않는다)를 남긴다. 중앙만 쓴다(엣지는 메일을 보내지 않는다). 지우면 같은 결과가 다시 들어올 때(엣지 재전송) 한 번 더 보낼 수 있고 실패 알림 6시간 묶음이 처음부터 다시 센다"],
  'scan-journal.json': ['실행 중 스캔 기록 + 재시작 뒤 자동 재개(상태, v2.737)', "상태 파일(백업 감시 제외). 아이실론 du·iDRAC 대역·IP 스캔이 시작할 때 적고 끝나면 지운다 — 업그레이드·재시작으로 남은 항목은 다음 기동 2분 뒤(SCAN_RESUME_DELAY_MS) 자동으로 다시 시작한다(사슬마다 최대 2번). 비밀은 적지 않는다(대상 id·대역 id·원격 작업 id). 지우면 끊긴 스캔이 다음 주기까지 다시 돌지 않을 뿐 다른 영향은 없다"],
  'upgrade-status.json': ['업그레이드 확인·적용·자동 확인·엣지 동기화 기록(상태, v2.736.2 · v2.865 lastEdgeSync)', '상태 파일(백업 감시 제외). 서버 프로세스만 쓴다. 자동 업그레이드로 재시작한 뒤에도 업그레이드 화면이 \'언제 무엇을 했는지\' 를 보이기 위한 것 — 지우면 그 표시가 다음 확인까지 비고, 업그레이드 동작에는 영향이 없다'],
  'upgrade-kept-bundles.json': ['중앙이 패키지 폴더에 보관한 업그레이드 번들 기록(상태, v2.859)', '상태 파일(백업 감시 제외). 중앙이 자기 업그레이드를 적용한 번들(+서명 manifest)을 패키지 폴더(packages)에 복사해 두고 그 이름을 적는다 — 엣지 자동 업그레이드(뒤처진 엣지에 다시 push)와 /dl(엣지 자체 확인)이 그 번들을 쓴다. 여기 적힌 파일만 UPGRADE_KEEP_BUNDLES(기본 3)개를 넘으면 오래된 것부터 지운다(관리자가 내려받은 패키지는 건드리지 않는다). 지우면 정리 대상에서 빠질 뿐 동작에는 영향이 없다'],
  'bm-assets.json': ['물리서버 자산 원장(보증 · 계약 — v3.45. 서비스 태그별 보증 만료일 · 종류 · 구매일 · 계약 번호 · 지원 종료일. 비밀 없음)', '전체 범위 관리자가 CSV 로 올린다(특수 기능 › Bare Metal Server › 자산 원장). 지우면 모든 서버의 보증이 ‘모름’ 이 된다 — 같은 CSV 를 다시 올리면 복구된다. 손상이면 보존하고 쓰기(409)를 막는다'],
  'bm-fw-baseline.json': ['물리서버 펌웨어 기준(관리자 지정 — v3.45. 모델 · 구성요소별 기준 버전. 비밀 없음)', '지우면 지정 기준이 사라지고 같은 법인 · 같은 모델의 다수 버전으로만 대조한다. 손상이면 보존하고 쓰기(409)를 막으며 다수 버전으로만 대조했다고 화면에 밝힌다'],
  'bm-power.json': ['물리서버 원격 전원 조작 · 위치 LED 켜기 스위치(v3.52 — 켜기 · 강제 동작 허용 · 바꾼 사람 · 시각. 기본 꺼짐. 비밀 없음)', '지우면 꺼짐(전원 · LED 단추가 막힌다). 손상이면 꺼짐으로 읽고 쓰기를 막는다(서비스 점검). 바꾸기는 전체 범위 관리자 + 본인 OTP. 복원은 지금 것을 유지한다(백업이 OTP 없이 다시 켜지 않게).'],
  'bm-events.json': ['물리서버 장애 바로 받기(Redfish 이벤트 구독) 설정(v3.52 — 켜기 · 받는 주소 · 받는 주소 비밀 · Context 열쇠. 기본 꺼짐. **비밀이 들어 있다** — 비밀 금고 정책대로 봉인 · 0600)', '지우면 꺼짐(장비가 보내는 이벤트를 404 로 거절 — 장비의 구독은 남는다). 비밀이 새면 ‘다시 점검하라’ 신호만 보낼 수 있다(장애를 지어내지 못한다) — 설정에서 비밀을 새로 만들고 다시 구독한다. 복원은 지금 것을 유지한다.'],
  'partfault-escalation.json': ['부품 장애 알림 단계 올리기 · 당직 설정(v3.51 — 정책 · 단계 분 · 받는 메일 주소 · 요일별 당직 이름 · 메일. 기본 꺼짐. 비밀 없음)', '지우면 꺼짐(단계 알림이 멈춘다 — 지금 알림은 그대로). 손상이면 쓰기를 막는다(서비스 점검).'],
  'partfault-escalation-state.json': ['부품 장애 알림 단계 올리기 진행 기록(v3.51 — 장애마다 보낸 단계 · 확인한 사람 · 시각. 상태 파일)', '지우면 열린 장애의 단계를 처음부터 다시 센다(보낸 단계를 다시 보낼 수 있다). 복원 때는 지금 것을 유지한다.'],
  'bm-cases.json': ['물리서버 제조사 케이스 기록(v3.50 — 서비스 태그별 케이스 번호 · 진행 상태 · 이력. 비밀 없음)', '지우면 케이스 기록이 사라진다(제조사 쪽 케이스는 그대로). 손상이면 쓰기를 막는다(서비스 점검).'],
  'bm-advisories.json': ['물리서버 펌웨어 보안 권고 표(v3.50 — 사람이 확인해 올린 권고 번호 · 종류 · 고친 버전. 비밀 없음)', '지우면 권고 대조를 하지 않는다(‘대조하지 않았음’ 으로 보인다). 손상이면 쓰기를 막는다.'],
  'bareos-rehearsal.json': ['Bareos 복원 검증(리허설) 정책(v2.862 — 켜기 · 요일 · 시각 · 법인마다 대수 · 성공한 검증용 VM 지우기 · 법인별 데이터스토어. 비밀 없음)', '기본은 꺼짐(검증은 VM 을 만들고 데이터스토어를 쓴다 — 전체 범위 관리자 + 본인 OTP 로 켠다). 손상이면 보존하고 검증 · 저장을 멈춘다. 지우면 꺼진 기본값'],
  'bareos-rehearsal-state.json': ['Bareos 복원 검증 회차 · 마지막 검증 시각 · 최근 회차 20건(상태, v2.862)', '상태 파일(백업 감시 제외). 회차는 보내기 전에 적는다(같은 날 다시 돌지 않게). 지우면 오늘 차례가 지난 법인이 한 번 더 돌 수 있고 돌아가며 고르는 순서가 처음부터 다시 시작한다'],
  'bareos-digest.json': ['Bareos 일일 요약 메일 설정(v2.862 — 켜기 · 시각. 비밀 없음)', '기본은 켬 08:30(사용자 결정). 손상이면 보존하고 발송 · 저장을 멈춘다. 지우면 기본값'],
  'bareos-digest-state.json': ['Bareos 일일 요약 메일 마지막 발송(상태, v2.862)', '상태 파일(백업 감시 제외). 지우면 오늘 정한 시각이 지났을 때 한 번 더 보낼 수 있다'],
  'upgrade-signature-log.json': ['업그레이드 번들 서명 검증 기록(최근 10건, 상태, v2.736.1)', '상태 파일(백업 감시 제외). 서버 프로세스만 쓴다(오프라인 확인 도구는 쓰지 않는다). 업그레이드 재시작 뒤에도 \'마지막 검증\' 을 보이기 위한 것 — 지우면 그 표시가 다음 검증까지 비고, 설치 판정에는 영향이 없다'],
  'session-state.json': ['세션 폐기·유휴 상태(로그아웃·폐기 기록, 검토 S-05·S-06)', '상태 파일(백업 감시 제외). 지우면 로그아웃·폐기한 토큰이 만료 전까지 다시 유효해질 수 있다'],
  'credentials.json': ['통합 계정(장비 SSH/API 자격증명)', '봉인 저장. API 응답에 값이 실리지 않는다'],
  'isidu-settings.json': ['아이실론 디렉터리 사용량 조사 대상(v2.736 — 아이실론·경로·주기·실행 노드·보존일. 비밀 없음)', '손상이면 보존하고 엣지 설정 pull 에 503 으로 답한다(엣지 사본을 지우지 않는다). 서비스 점검에서 기본값으로 확정할 수 있다'],
  'isidu-edge-targets.json': ['엣지가 받은 아이실론 디렉터리 사용량 대상 사본(상태, v2.736)', '상태 파일(백업 감시 제외). 지우면 다음 설정 pull(5분)까지 그 엣지의 조사가 멈춘다'],
  'isidu-push.json': ['아이실론 디렉터리 사용량 엣지 push 커서(상태, v2.736)', '지우면 처음부터 다시 보낸다 — 중앙이 같은 대상·시각을 한 번만 넣으므로 중복되지 않는다'],
  'ssh': ['아이실론 디렉터리 사용량 SSH 키 디렉터리(ssh/isidu_key — 0700/0600, v2.736)', '⚠ 비밀(개인키). 백업에 들어가지 않는다(확장자 화이트리스트 밖). 지우면 다음 조사 때 새 키가 생기고 아이실론 authorized_keys 에 공개키를 다시 넣어야 한다'],
  'svc-status-settings.json': ['포탈 서비스 상태 모니터링 설정(v3.54 — 측정 켜짐 · 주기 · 시한 · 끊김/지연 기준 · 보관 · 종류 · 알림 · 측정 제외)', '중앙 전용(엣지는 중앙이 계산한 자기 몫만 받는다). 손상이면 보존하고, 이 프로세스가 한 번 읽은 값(제외 · 알림)으로 계속 돈다'],
  'xfer-speed-settings.json': ['법인 간 전송 속도 측정 설정(v2.735 — 자동 측정 켬·간격 실행·예약 실행·제외 엣지)', '중앙 전용(엣지로 배포하지 않는다). 손상이면 보존하고 기본값(꺼짐)으로 읽는다'],
  'xfer-speed-schedule-state.json': ['법인 간 전송 속도 예약 실행 처리 기록(상태, v2.735)', '상태 파일(백업 감시 제외). 지우면 지난 예약 시각을 다시 판정한다 — 유예(30분) 안의 시각은 한 번 더 실행될 수 있다'],
  'idrac.json': ['iDRAC 등록부 — 전력·온도·인벤토리를 수집하는 Dell·HPE 서버 목록(v2.628 에 bmusage/poller.js 가 손상 여부만 확인하도록 읽는다)', ''],
  'bmusage-distribute.json': ['베어메탈 사용률 설정의 엣지 배포(켬·제외 엣지 — 중앙, v2.627)', '배포 원본은 bmusage-settings.json 이다. 손상이면 배포 꺼짐으로 시작한다'],
  'ipscan-agent-state.json': ['엣지 IP 스캔 워커의 마지막 스캔 시각(상태, v2.741 — 재시작 뒤에도 주기를 이어 센다)', '상태 파일(백업 감시 제외). 지우면 다음 기동의 첫 확인이 주기와 무관하게 한 번 다시 스캔한다'],
  'bmusage-central.json': ['엣지가 받은 베어메탈 사용률 설정 중앙 배포 사본(상태, v2.627)', '중앙이 배포를 끄거나 이 엣지를 제외하면 지워지고 엣지 로컬 설정으로 돌아간다'],
  'vm-nature-manual.json': ['VM 성격 수동 지정(v3.80 — 관리자가 정한 어플라이언스 · 일반 VM. VM 마다 성격 · 제품 이름 · 사유 · 지정한 사람 · 지정한 날 · 다시 확인한 날 · 그때의 OS 와 자동 판정. 비밀 없음)', '**다시 모을 수 없는 사용자 데이터**(백업 대상)다. 지우면 모든 지정이 사라지고 자동 판정으로 돌아간다. 손상이면 옆에 `vm-nature-manual.json.corrupt.<ms>` 로 보존하고 지정 없이 시작하며 화면이 알린다 — 고쳐 원래 이름으로 되돌리면 지정이 돌아온다. 중앙에만 있다(엣지로 배포하지 않는다)'],
  'vm-snapshot-holds.json': ['스냅샷 보류(v3.28 — 관리자가 정한 기한 있는 예외. 사유 · 기한 · 지정한 사람. 비밀 없음)', '**다시 모을 수 없는 사용자 데이터**(백업 대상)다. 지우면 보류가 사라져 그 스냅샷이 다시 정책 위반으로 센다. 손상이면 보존하고 보류 없이 시작한다'],
  'issues.json': ['이슈 트래커 이슈·댓글·이력(v2.864 — 로그인 사용자가 쓰는 사용자 데이터. 비밀 없음)', '디바운스 비동기 원자 쓰기 + 손상 보존 + 합계 상한(ISSUES_MAX_BYTES, 기본 16MB). 변경 감시 지문에서는 빠지고(이슈마다 change 백업 금지) 백업 번들에는 들어간다. 지우면 모든 이슈가 사라지고 키 번호(ISS-n)가 1부터 다시 매겨진다'],
  'issue-sprints.json': ['이슈 스프린트(v2.882 — 이름 · 기간(포탈 날짜) · 목표 · 상태 예정/진행 중/끝남. 비밀 없음)', '손상이면 보존하고 빈 목록으로 읽는다(관리자 화면이 알린다). 이슈의 sprintId 는 이 파일의 id 를 가리킨다 — 지우면 이슈의 스프린트 표시가 id 로만 남는다. 끝난 스프린트는 회고로 남는다(200개 상한)'],
  'issue-filters.json': ['이슈 저장 필터(v2.882 — 사람마다 검색식 50개 · 공유 여부. 비밀 없음)', '손상이면 보존하고 빈 목록으로 읽는다. 지우면 저장 필터만 사라진다(이슈는 그대로)'],
  'wiki.json': ['위키 스페이스 설정(대문 글 · 공지 · 바로 가기 · 읽기 전용) · 문서 · 판 · 댓글 · 지켜보는 사람(v2.881 — 로그인 사용자가 쓰는 사용자 데이터. 비밀 없음)', '디바운스 비동기 원자 쓰기 + 손상 보존 + 합계 상한(WIKI_MAX_BYTES, 기본 8MB). 판은 문서마다 200개(본문은 최근 30판)까지. 변경 감시 지문에서는 빠지고(저장마다 change 백업 금지) 백업 번들에는 들어간다. 지우면 모든 문서가 사라지고 번호(W-n)가 1부터 다시 매겨진다'],
  'wiki-user.json': ['위키 사용자별 즐겨찾기(50) · 최근 본 문서(20) · 문서 조회 수(최근 31일 — 사람 · 날 · 문서마다 1회)(v2.888 — 사용자 데이터. 비밀 없음)', '디바운스 비동기 원자 쓰기 + 손상 보존(빈 상태로 시작). 변경 감시 지문에서는 빠진다(문서를 열 때마다 바뀐다). 지우면 즐겨찾기 · 최근 본 · 많이 본 순위만 사라진다(문서는 그대로)'],
  'attachments.json': ['위키 문서 · 이슈 첨부 목록(v2.889 — 원래 이름 · 주인(W-번호 · ISS-번호) · 크기 · sha256 · 올린 사람. 비밀 없음)', '파일 본체는 CONFIG_DIR/attachments/<id>(서버가 만든 이름 · 0600). **포탈 백업에는 목록만 들어가고 본체는 들어가지 않는다**(사용자 결정) — 관리자가 이슈 › 설정 › 첨부 파일 › 전체 내려받기(tar.gz)로 따로 보관. 목록을 되살렸는데 본체가 없으면 화면이 ‘파일 없음’ 으로 밝힌다. 변경 감시 지문에서는 빠진다'],
  'attach-settings.json': ['첨부 전체 상한(v2.889 — maxTotalMB, 기본 2048 · 1~102400. 비밀 없음)', '손상이면 보존하고 기본 상한으로 읽는다(관리 화면이 알린다). 넘기게 되는 올리기는 409 attach-full'],
  'wiki-templates.json': ['위키 관리자 템플릿(v2.889 — 이름 · 꼬리표 · 본문, 30개. 비밀 없음)', '내장 템플릿 뒤에 붙어 모든 스페이스의 새 문서 화면에 보인다. 손상이면 보존하고 빈 목록으로 읽는다'],
  'issue-alert-auto.json': ['다른 알람 · 백업 실패 → 이슈 자동 등록 설정(v2.908 — 종류 켬/끔 · 우선순위 · 지연 분 · 하루 상한 · 라벨 · 해소 처리. 비밀 없음)', '기본 꺼짐. 알람이 지연 분 넘게 이어지면 이슈를 만들고 해소되면 댓글(설정에 따라 검토). 손상이면 보존하고 기본값(꺼짐)으로 읽는다'],
  'issue-inbox.json': ['포탈 알림함(상태, v2.908)', '상태 파일(백업 감시 제외). 사람마다 최근 100줄 · 30일 — 언급 · 할당 · 상태 · 기한 · SLA · 멈춤 · 위키 줄. 지우면 알림함이 비고 그 밖의 영향은 없다'],
  'issue-templates.json': ['이슈 관리자 템플릿(v2.907 — 이름 · 유형 · 우선순위 · 라벨 · 컴포넌트 · 설명, 30개. 비밀 없음)', '내장 3개(장애 보고 · 작업 · 요청) 뒤에 붙어 새 이슈 화면의 템플릿 고르기에 보인다. 손상이면 보존하고 빈 목록으로 읽는다'],
  'issue-autocreate.json': ['파트 장애 → 이슈 자동 등록 설정(v2.880 — 켜기 · 부품 종류 × 장비군 칸(끔/fault/fault+warn) · 우선순위 · 라벨 · 제목 틀 · 폭주 묶음 · 하루 상한 · 해소 처리 · 법인 예외. 비밀 없음)', '손상이면 보존하고 기본값(꺼짐)으로 읽는다 — 이슈 › 설정 › 자동 등록 화면이 그 사실을 말한다. 지우면 자동 등록이 꺼진다(이미 만든 이슈는 그대로)'],
  'issue-settings.json': ['이슈 트래커 설정(v2.871 — 자동 할당 규칙 · 알림 켜기·이벤트 · 사람별 메일 주소. 비밀 없음)', '손상이면 보존하고 기본값(자동 할당·알림 꺼짐)으로 읽는다 — 이슈 › 설정 화면이 그 사실을 말한다. 지우면 자동 할당·알림이 꺼지고 메일 주소 표가 비어 이슈 메일이 나가지 않는다'],
  'issue-filter-mail-state.json': ['저장 필터 주간 메일 기록(상태, v2.883)', '상태 파일(백업 감시 제외). 필터 · 받는 사람마다 마지막으로 주간 메일을 보낸 포탈 날짜(3주 지난 것은 지운다). 지우면 그 주 메일이 한 번 더 나갈 수 있다'],
  'issue-notify-state.json': ['이슈 기한 알림 기록(상태, v2.871)', '상태 파일(백업 감시 제외). 이슈마다 마지막으로 기한 알림을 보낸 포탈 날짜. 지우면 그날 기한 알림이 한 번 더 나갈 수 있다'],
  'settings-owners.txt': ['설정 소유자 목록(백업·비밀 CSV 등 최상위 권한)', 'username 기준. 표시이름 승계 불가'],
  'vcenters.json': ['vCenter 등록(주소·계정·수집 옵션)', '⚠ 지우면 수집 대상이 사라진다. v2.444 부터 예제 폴백 없음'],
  'collectors.json': ['원격 수집 서버(엣지) 목록과 토큰', '중앙이 이 목록을 pull 한다'],
  'agent-deploy-targets.json': ['Edge 노드 설치 대상(SSH 접속 정보)', '비밀 4종(centralToken·collectorToken 등) 포함 — 소유자만 CSV 내보내기'],
  'central-inventory.json': ['위임 사이트가 push 한 인벤토리 캐시', '재시작 시 콜드스타트용. 지워도 다음 push 로 복구'],
  'central-agent-tokens.json': ['엣지 에이전트별 개별 토큰', '⚠ 지우면 개별 토큰을 쓰는 엣지의 push·pull 이 전부 403(공유 CENTRAL_TOKEN 만 쓰는 엣지는 영향 없음)'],
  'audit.ndjson': ['감사 로그(상태 변경 기록)', '보안 자산 — 보존 정책에 따라 관리. AUDIT_MAX 로 상한'],
  'alarm-mutes.json': ['알람 음소거 규칙', 'v2.448 부터 원자적 쓰기 + 손상 보존'],
  'permissions.json': ['역할별 권한 매트릭스 + 도구별 접근 거부', 'v2.448 부터 서버가 도구 거부를 집행'],
  'relay-topology.json': ['중계(HAProxy) 토폴로지 정의', '노드 SSH 자격증명 포함 — host 변경 시 비밀 미이월'],
  'db-location.json': ['시계열 DB 저장 경로(dbDir)', '이 값이 가리키는 곳에 *.db 가 만들어진다'],
  'vmperf': ['디렉터리 — vCenter별 VM 성능 DB(+ _index.json 역산 매핑)', 'v2.448 부터 파일명에 해시 접미사(id 충돌 방지)'],
  'packages': ['디렉터리 — 내려받은 설치/업그레이드 패키지 보관(PACKAGE_DIR)', '에이전트 배포 설치본도 여기서 찾는다. 지워도 다시 내려받는다(폐쇄망은 PACKAGE_BASE_URL 로 LAN 미러 지정)'],
  'initial-admin-password.txt': ['최초 기동 시 생성된 관리자 임시 비밀번호', '⚠ 로그인 후 즉시 변경하고 이 파일을 삭제할 것'],
  // ── 시계열 DB (용량 대부분을 차지한다 — 운영 실측 기준으로 크기를 적어 둔다) ──
  'host-temp.db': ['지표 시계열(온도·GPU·데이터스토어·포탈 메모리) — 이름과 달리 범용 DB',
    '⚠ 보통 가장 큰 파일(운영 실측 34.3GB). v2.451 부터 온도는 변화분만 저장한다(TEMP_RAW_RETENTION_DAYS·METRICS_DEADBAND_TEMP_C). 지우면 온도·GPU·용량예측 이력이 사라진다(현재값은 재수집)'],
  'idrac-power.db': ['서버 소비전력 시계열 + 시간당 롤업(power_hourly)',
    '⚠ 두 번째로 큰 파일(운영 실측 26.9GB). 지우면 전력 대시보드·FinOps(kWh·비용·CO2) 이력이 사라진다'],
  'ping-monitor.db': ['핑 모니터 응답시간·손실 시계열', '지워도 모니터는 계속 동작한다(이력만 사라짐)'],
  'capacity.db': ['리소스 적정성(용량) 샘플 시계열', '지워도 현재 진단은 재수집된다(추이만 사라짐)'],
  'vm-track.db': ['VM 수량·데이터스토어 사용량 추이(변경분만 저장)', '슬롯 기반(하루 2회)이라 증가가 완만하다'],
  'storage-history.db': ['스토리지 장비(8종) 용량 이력', ''],
  'sanswitch-perf.db': ['SAN 스위치 포트 처리량(누적 카운터 델타)', '첫 수집·카운터 리셋은 값이 없다(null) — 0 으로 채우지 않는다'],
  'pdu.db': ['PDU 전력 시계열', ''],
  'rma-history.db': ['원격 명령(RMA) 실행 이력', ''],
  'rma-tests.db': ['원격 점검(RMA) 결과 이력', '상태 변화 + 1시간 단위만 저장(diff-저장)'],
  'os-inventory.json': ['게스트 조회 실제 OS 저장소 — DB(os-inventory.db)를 열지 못할 때의 저장소이자 DB 의 내보내기본(VM 별 1행 — 게스트에서 읽은 실제 OS · ESXi 보고 guestOS 와의 불일치 · 쓰기 순서 표지)',
    '옆에 `os-inventory.json.floor`(v3.76.1 — 이 파일을 쓴 포탈이 아는 가장 늦은 쓰기 순서 표지 한 줄 · 비밀 없음 · 0600)를 함께 둔다. 지우면 바닥 근거가 JSON 첫 기록의 칸 · 파일 수정 시각만 남아, 시계가 앞서 있던 때 쓴 VM 을 지운 뒤 DB 없이 다시 조회한 결과가 다음 기동에서 걸러질 수 있다 — JSON 을 옛 사본으로 되돌릴 때도 옆 파일은 그대로 둔다(이 기계가 아는 바닥이 남아야 한다). 저장소를 처음부터 다시 만들 때(JSON · os-inventory.db 를 지울 때)는 옆 파일도 함께 지운다(남으면 그 바닥이 이어진다). 두 파일 다 일반 파일이 아니면(폴더 · 이름 있는 파이프) 읽지 않는다'],
  'ipam.db': ['IPAM IP 관리대장(외부 프로그램이 직접 읽는 공유 파일)',
    '⚠ WAL 로 전환하지 말 것(외부 리더의 -wal/-shm 호환 미확인). **DB 경로 이관 대상에서도 제외**된다 — 외부 연동이 경로를 고정으로 알고 있기 때문'],
  'vcenter-logs-cursor.json': ['vCenter 이벤트 수집 커서(상태, v2.765 — 읽은 마지막 시각·온전한 시각·연속 상한 수)', '상태 파일(백업 감시 제외). 지우면 다음 수집이 마지막 저장 시각부터 다시 읽는다(중복 저장은 없음 — 번호@시각 키)'],
  'vcenter-logs.db': ['vCenter 이벤트/태스크 로그 수집 캐시', '보존일수(설정 › vCenter 로그 보관)로 통제한다. 경로 이관 대상 아님'],
};

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** 모듈 상단 블록 주석의 첫 문장(용도). */
function moduleSummary(text) {
  const m = /^\/\*\*\s*\n\s*\*\s*([^\n]+)/.exec(text);
  if (!m) return '';
  return m[1].replace(/^[\w./-]+\.js\s*[—-]\s*/, '').trim().slice(0, 110);
}

/**
 * ③ 이름을 상수에 담는 꼴 — `const X = 'a.json'`(또는 `registerStateFile('a.json')`) 뒤에 `path.join(<...DIR...>, X)`. ① 은 따옴표 이름만 읽어 이 꼴의 파일 22종
 *   (VM 성격 지정 · 스냅샷 보류 같은 사람이 정한 결정 포함)이 문서에 없었고, 생성은 성공하므로 `--check` 도 통과했다(v3.124 — 디버깅 4회차).
 *   상수가 **그 모듈 안에서 폴더와 이어질 때만** 센다 — 번들 고지문 · 웹 배포물 이름도 같은 꼴의 상수다. 확장자는 포탈이 쓰는 json · db · ndjson 만(관리자가 직접 두는
 *   .conf · .pem 은 NOTES 가 싣는다 — 읽기만 하는 모듈의 '원자적 · 0600' 을 붙이면 거짓이다).
 */
const DIR_JOIN = String.raw`path\.join\((?:[^()']|\([^()]*\))*?(?:configDir|dbDir|_DIR)(?:[^()']|\([^()]*\))*?,\s*`;
const constNameHits = (text) => [...text.matchAll(/\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:registerStateFile\(\s*)?'([^'/\n]+\.(?:json|db|ndjson))'/g)]
  .filter(([, id]) => new RegExp(`${DIR_JOIN}${id}\\s*\\)`).test(text)).map(([m, , name]) => [m, name]);

const files = new Map(); // fileName -> { modules:Set, atomic:bool, preserve:bool, mode600:bool, summary }
// 공용 읽기 판정(util/jsonFileRead.js readJsonFile · makeJsonFileReader · jsonFileLoad.js makeJsonFileLoader — 반증 11g N-f)은 기본이 손상 보존(preserve = true) — `preserve: false` 를 주지 않은 호출이 하나라도 있으면
// 보존으로 센다(일부러 옮기지 않는 모듈(긴급중단 · 수집 서버 전력 등)은 그대로 빈칸). 11d 에 release-notes.js 가 이 판정으로 옮겨 표에서 빠졌다.
// 한계(다른 칸과 같다): 모듈 단위라 한 모듈이 여러 파일을 다루면 모두 같은 표시다(예: 세션 보안의 신뢰 사본은 옮기지 않지만 ✅).
const readerPreserves = (text) => [...text.matchAll(/\b(?:readJsonFile|makeJsonFileReader|makeJsonFileLoader)\(([^\n]*)/g)].some((m) => !/\bpreserve:\s*false\b/.test(m[1]));
// v3.80: 주기 상태 파일은 대기열 원자 쓰기(util/queuedWrite.js — 같은 tmp → fsync → rename · 기본 mode 0o600)로 옮겼다. 그 호출 꼴도 '원자적' · '0600' 으로 센다 —
//   예전 판정(atomicWriteFileSync 낱말만)은 옮긴 파일 20여 종을 '원자적 아님 · 0600 아님' 으로 거짓 표시했다.
const ATOMIC_RE = /atomicWriteFileSync|atomicWriteFileAsync\(|writeFileQueued\(|writeFileNowSync\(|writeFileDurable\(/;
const MODE600_RE = /0o600|writeFileQueued\(|writeFileNowSync\(|writeFileDurable\(/;
// v2.591: 인증 실패 정지 파일은 `createAuthGuard({ file: '<name>' })` 로 만든다 — 위 두 패턴이 못 읽어 v2.590 의 7종과
// v2.591 의 4종이 이 문서에 **하나도 없었다**(그런데 --check 는 통과했다). 쓰기 속성은 호출 모듈이 아니라 공용 코어
// (util/authGuard.js)의 것이므로 거기서 읽는다(주석 속 낱말이 아니라 **호출 꼴**로 — 그 머리말이 preserveCorrupt 를
// '하지 않는다' 고 적고 있다).
const GUARD_TEXT = fs.readFileSync(path.join(SRC, 'util/authGuard.js'), 'utf8');
const GUARD_FLAGS = { atomic: ATOMIC_RE.test(GUARD_TEXT), preserve: /preserveCorrupt\(/.test(GUARD_TEXT), mode600: MODE600_RE.test(GUARD_TEXT) };
// v2.595(감사 FS-6): 작업 로그 링버퍼는 `createActivityLog({ fileName: '<name>' })` 로 만든다 — 같은 이유로 6종이 빠져 있었다.
const ACT_TEXT = fs.readFileSync(path.join(SRC, 'util/activityLog.js'), 'utf8');
const ACT_FLAGS = { atomic: ATOMIC_RE.test(ACT_TEXT), preserve: /preserveCorrupt\(/.test(ACT_TEXT), mode600: MODE600_RE.test(ACT_TEXT) };
// 사람이 정한 결정을 담는 감시 JSON 파일(VM 성격 지정 · 스냅샷 보류)은 `makeWatchedJsonFile(FILE, …)` 이 읽고 쓴다 — 쓰기 성질은 부르는 모듈이 아니라 공용 코어의 것이다(위 둘과 같은 이유).
//   0600 은 atomicWriteFileSync 의 기본 mode 다(코어가 mode 를 따로 주지 않는다).
const WATCH_TEXT = fs.readFileSync(path.join(SRC, 'util/watchedJsonFile.js'), 'utf8');
const ATOMIC_DEFAULT_600 = /export function atomicWriteFileSync\([^)]*mode = 0o600/.test(fs.readFileSync(path.join(SRC, 'util/atomicWrite.js'), 'utf8'));
const WATCH_FLAGS = { atomic: ATOMIC_RE.test(WATCH_TEXT), preserve: readerPreserves(WATCH_TEXT), mode600: ATOMIC_DEFAULT_600 && /atomicWriteFileSync\([^,()]*(?:\(\))?,\s*\w+\)/.test(WATCH_TEXT) };
// 엣지가 주기로 올리는 등록 요약의 중앙 보관(vCenter 등록 · iDRAC 스캔 대역)은 `createEdgeSummaryStore({ fileName: '<name>' })` 로 만든다(v3.124) — 같은 이유로 두 파일이 이 문서에서 빠졌다
//   (edge-vc-registry.json 은 v3.107 부터 있던 줄이 공용 모듈로 옮기면서 사라졌다). 쓰기 성질은 공용 코어의 것이다.
const EDGESUM_TEXT = fs.readFileSync(path.join(SRC, 'central/edgeSummaryStore.js'), 'utf8');
const EDGESUM_FLAGS = { atomic: ATOMIC_RE.test(EDGESUM_TEXT), preserve: readerPreserves(EDGESUM_TEXT), mode600: MODE600_RE.test(EDGESUM_TEXT) };
for (const f of walk(SRC)) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/createActivityLog\(\s*\{\s*fileName:\s*'([^']+)'/g)) {
    const name = m[1];
    const cur = files.get(name) || { modules: new Set(), ...ACT_FLAGS, summary: '수집 작업 로그(최근 N건 링버퍼 · 재생성 가능한 캐시) — util/activityLog.js' };
    cur.modules.add(path.relative(SRC, f).replace(/\\/g, '/'));
    files.set(name, cur);
  }
  for (const m of text.matchAll(/createAuthGuard\(\s*\{\s*file:\s*'([^']+)'/g)) {
    const name = m[1];
    const cur = files.get(name) || { modules: new Set(), ...GUARD_FLAGS, summary: '인증 실패(자격증명 거부) 주기 수집 정지 기록 — util/authGuard.js' };
    cur.modules.add(path.relative(SRC, f).replace(/\\/g, '/'));
    files.set(name, cur);
  }
  for (const m of text.matchAll(/createEdgeSummaryStore\(\s*\{\s*fileName:\s*'([^']+)'/g)) {
    const name = m[1];
    const cur = files.get(name) || { modules: new Set(), ...EDGESUM_FLAGS, summary: moduleSummary(text) };
    cur.modules.add(path.relative(SRC, f).replace(/\\/g, '/'));
    files.set(name, cur);
  }
  const rel = path.relative(SRC, f).replace(/\\/g, '/');
  const summary = moduleSummary(text);
  // ① `path.join(<...DIR...>, 'name')` ② `dbFile('name.db')` 같은 헬퍼 호출.
  // ②가 없던 v2.448~2.450 은 **가장 큰 DB 4개**(host-temp 34.3GB · idrac-power 26.9GB ·
  // ping-monitor · capacity)를 통째로 빠뜨렸다 — config.js 가 `dbFile()` 헬퍼로 만들기 때문.
  // 백업·용량 판단에 쓰라고 만든 문서에서 제일 큰 파일이 빠져 있으면 문서의 의미가 없다.
  const hits = [
    // 괄호 한 겹 중첩까지 허용한다 — `path.join(process.env.CONFIG_DIR || path.resolve(ROOT,'config'), 'ipam.db')`
    // 처럼 안쪽에 괄호가 있으면 `[^)]*?` 로는 못 잡는다(그래서 ipam.db 가 빠져 있었다).
    // 디렉터리 변수명은 소문자 `dir` 도 받는다(`path.join(dir, 'vcenter-logs.db')`).
    ...text.matchAll(/path\.join\((?:[^()']|\([^()]*\))*?(?:configDir|dbDir|DIR|ROOT|\bdir\b)(?:[^()']|\([^()]*\))*?,\s*'([^']+)'\s*\)/g),
    ...text.matchAll(/\b\w*(?:dbFile|DbFile|cfgFile|configFile)\(\s*'([^']+)'\s*\)/g),
    ...constNameHits(text),
  ];
  for (const m of hits) {
    const name = m[1];
    if (!name || name.includes('/') || name.startsWith('.')) continue;
    const cur = files.get(name) || { modules: new Set(), atomic: false, preserve: false, mode600: false, summary: '' };
    cur.modules.add(rel);
    if (ATOMIC_RE.test(text)) cur.atomic = true;
    // 공용 읽기 판정(util/jsonFileRead.js readJsonFile · makeJsonFileReader)은 기본이 손상 보존(preserve = true) — 그 호출도 보존으로 센다(11d 에 release-notes.js 가 옮겨 표에서 빠졌다)
    if (/preserveCorrupt/.test(text) || readerPreserves(text)) cur.preserve = true;
    if (MODE600_RE.test(text)) cur.mode600 = true;
    if (/\bmakeWatchedJsonFile\(/.test(text)) for (const k of Object.keys(WATCH_FLAGS)) cur[k] ||= WATCH_FLAGS[k];
    if (!cur.summary && summary) cur.summary = summary;
    files.set(name, cur);
  }
}
for (const name of Object.keys(NOTES)) if (!files.has(name)) files.set(name, { modules: new Set(['(외부/설치 스크립트)']), atomic: false, preserve: false, mode600: false, summary: '' });

const kind = (n) => (n.endsWith('.db') ? 'DB' : n.endsWith('.ndjson') ? '로그(NDJSON)' : n.endsWith('.json') ? '설정' : n.endsWith('.txt') ? '텍스트' : n.includes('.') ? '기타' : '디렉터리');
const rows = [...files].sort((a, b) => a[0].localeCompare(b[0]));
const now = new Date().toISOString().slice(0, 10);

let md = `# 설정·데이터 파일 레퍼런스 (자동 생성)

포탈이 \`CONFIG_DIR\`(설치본 기본 \`/etc/vmware-portal\`) 아래에 만드는 파일 **${rows.length}개**의 목록이다.
시계열 DB 는 \`db-location.json\` 이 가리키는 \`dbDir\` 로 옮길 수 있다.

- 생성: \`node scripts/config-doc.mjs\` (마지막 갱신 ${now})
- **이 파일을 직접 고치지 말 것** — 코드가 진실의 원천이다. 설명 보완은 \`scripts/config-doc.mjs\` 의 \`NOTES\` 에 추가한다.
- 열 의미: **원자적** = 쓰기 도중 크래시에도 파일이 깨지지 않음(\`atomicWriteFileSync\`) · **손상보존** = 읽기 실패 시 원본을 \`.corrupt.<ts>\` 로 보존 · **0600** = 소유자만 읽기

> ⚠️ **백업**: 설정 › 포탈 백업은 이 디렉터리 맨 위의 \`.json\`·\`.env\` 파일만 담는다(큰 수집 파일 4개(\`central-inventory.json\` · \`central-agent-config.json\` — 엣지 설정 사본은 엣지별로 따로 담는다 · \`ipam-scan-history.json\` · \`ipam-scan-results.json\`) · DB 는 빼고, 엣지 수집본을 포함한 상태 파일은 담되 변경 감시 · 엣지 설정 push 에서는 뺀다 — 복원은 그 일부를 건너뛰거나 지금 값을 둔다 · \`portal.env\` 는 키 · 토큰 값을 가려서). **비밀 키는 백업에 없다** — \`secrets-key\`·\`auth-secret\` 은 확장자가 없어 들어가지 않고 \`portal.env\` 의 \`SECRETS_KEY\`·\`AUTH_SECRET\` 값은 가려진다(복원 때 지금 호스트의 값을 이어 쓴다). 자격증명 저장 방식이 암호화인 설치는 키(\`secrets-key\` 또는 \`SECRETS_KEY\`)를 **백업과 따로** 보관할 것(잃었을 때는 아래 🔑). \`auth-secret\` 은 없으면 새로 만들어지고 모두 다시 로그인할 뿐이다. 수동 백업이면 \`portal.env\`·\`users.json\` 과 함께 이 키 파일을 둔다.
>
> 🔑 **키 없이 다른 호스트로 복원**(보안 잔여 11-27 M3): 자격증명 저장 방식이 암호화면 \`users.json\` 의 OTP 시드도 봉인돼 있어, 키(\`secrets-key\` 또는 \`SECRETS_KEY\`)를 함께 옮기지 않으면
> OTP 로그인이 되지 않고 콘솔 OTP 도구도 새 등록을 거절한다(키 확인 값 불일치). 키를 정말 잃었으면 포탈 환경(리눅스 설치본은 \`portal.env\`)에 \`SECRETS_KEY_LOST=true\` 를 한 줄 넣고 한 번 재시작한 뒤
> (옛 키로 봉인된 비밀 값은 전부 다시 입력해야 한다) \`sudo vmware-portal-otp\` 로 다시 등록하고, 끝나면 그 줄을 지운다.
>
> 🔐 **키를 옮겨도 되살아나지 않는 것**(반증 3회차 정정): SSH 키 저장소(\`ssh-keys.json\`)의 개인키 · passphrase · 법인 공통 계정 비밀번호는 봉인돼 있어도 백업에 싣지 않는다(지문 · 공개키 · 이름만).
> 복원은 지금 파일의 같은 키(지문) · 같은 계정 값을 이어 붙이므로, 다른 호스트로 복원하면 **키를 함께 옮겨도** 그 키는 빠지고 계정은 비밀번호 없이 남는다(설정 › 보안 › 서버 접속(SSH · Windows)에서 다시 등록).
> \`portal.env\` 의 토큰 값(\`CENTRAL_TOKEN\` 등)도 새 호스트 값을 쓴다 — 엣지가 쓰던 값을 이어 쓰려면 복원 전에 새 호스트 \`portal.env\` 에 옮겨 둔다.
>
> 💾 **용량**: 디스크를 쓰는 것은 거의 전부 \`.db\`(SQLite 시계열)다. 특수 기능 › 포탈 DB 에서
> 파일별 크기를 보고, 필요하면 \`db-location.json\` 으로 큰 볼륨에 옮긴다.
> **SQLite 의 보존기간 정리(DELETE)는 파일 크기를 줄이지 않는다** — 빈 공간이 재사용될 뿐이라
> 파일은 '더 커지지 않고 멈추는' 것이지 작아지지 않는다. 실제로 줄이려면 \`VACUUM\` 이 필요하고,
> \`VACUUM\` 은 **원본 크기만큼의 여유 공간**을 임시로 쓴다(34GB DB → 34GB 이상 필요).
> 여유가 부족하면 **먼저 경로를 큰 볼륨으로 옮긴 뒤** VACUUM 하는 순서가 맞다.

| 파일 | 종류 | 용도 | 원자적 | 손상보존 | 0600 | 정의 모듈 |
|---|---|---|:--:|:--:|:--:|---|
`;
for (const [name, v] of rows) {
  const note = NOTES[name];
  const desc = note ? note[0] : (v.summary || '');
  const mods = [...v.modules].slice(0, 2).join(', ') + (v.modules.size > 2 ? ` 외 ${v.modules.size - 2}` : '');
  md += `| \`${name}\` | ${kind(name)} | ${desc} | ${v.atomic ? '✅' : ''} | ${v.preserve ? '✅' : ''} | ${v.mode600 ? '✅' : ''} | ${mods} |\n`;
}
md += `\n## 주의가 필요한 파일\n\n`;
for (const [name, note] of Object.entries(NOTES)) {
  if (note[1]) md += `- **\`${name}\`** — ${note[1]}\n`;
}
md += `\n---\n\n관련 문서: [환경변수 레퍼런스](ENV.md) · [설정 화면 안내](SETTINGS.md) · [설치](INSTALL.md)\n`;

if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  const norm = (t) => t.replace(/마지막 갱신 \d{4}-\d{2}-\d{2}/, '');
  if (norm(cur) !== norm(md)) { console.error('docs/CONFIG-FILES.md 가 코드와 다릅니다 — `node scripts/config-doc.mjs` 로 갱신하세요.'); process.exit(1); }
  console.log(`docs/CONFIG-FILES.md 최신 (${rows.length}개 파일)`); process.exit(0);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, md);
console.log(`docs/CONFIG-FILES.md 생성 — 파일 ${rows.length}개`);
