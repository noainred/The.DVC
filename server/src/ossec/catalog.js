/**
 * ossec/catalog.js — OS 보안 점검 항목 목록(1차 — '높음' 항목만 · v3.78 안).
 *
 * 설계 `docs/design/os-security/README.md` §5(판정 규칙) · §8 결정 6(1차는 높음 항목 먼저) · 시안 ② ③ 의 번호 체계.
 * 이 파일은 **글과 기준만** 갖는다 — 무엇을 읽는지는 `script.js`, 읽은 값으로 어떻게 판정하는지는 `judge.js` 다.
 * 세 파일의 항목 번호가 서로 같아야 한다(시험 `ossec378.test.js` 가 대조한다 — 하나만 늘리면 실패).
 *
 * 규칙(설계 §4 · §5):
 *  - **읽기 전용**. 조치(fix)는 사람이 읽는 안내문이다 — 포탈은 대상의 설정을 바꾸지 않는다.
 *  - 읽은 값에는 설정 줄 · 개수 · 이름만 싣는다. 파일 본문 · 암호 해시 · 키 본문은 가져오지 않는다.
 *  - 기준(basis)은 **영역 이름까지만** 적는다 — KISA 항목 번호는 원문을 확인하지 못해 붙이지 않았다(설계 §2 · 결정 2).
 *  - 글은 화면에 그대로 나간다 — 백틱 · 대문자 변환 · 영어 단독 용어를 쓰지 않는다(web.md 규약).
 */

/** 영역 — 화면 ③ 항목별의 묶음 이름. */
export const AREAS = Object.freeze({
  ac: '계정 · 인증',
  ssh: 'SSH · 원격 접속',
  rdp: '원격 데스크톱',
  fs: '파일 · 권한',
  sv: '서비스 · 네트워크',
  pt: '패치 · 수명',
  av: '백신',
});

/** 심각도 — 1차는 높음만 싣는다(결정 6 · 35). 보통 · 낮음은 2차에서 늘린다. 패턴 문서 검사(patterns.js)도 이 목록 하나를 쓴다. */
export const SEVERITIES = Object.freeze(['high', 'medium', 'low']);

const C = (o) => Object.freeze({ basis: Object.freeze([]), ...o });

export const CHECKS = Object.freeze([
  // ── Linux ───────────────────────────────────────────────────────────────────────────
  C({ id: 'L-AC-01', os: 'linux', area: 'ac', severity: 'high', title: '빈 암호 계정 없음',
    expected: '암호 칸이 빈 계정 0개',
    why: '암호 없이 로그인할 수 있는 계정이 있으면 누구나 그 계정으로 들어올 수 있습니다.',
    fix: '그 계정에 암호를 정하거나 잠급니다(예: passwd -l 계정이름). 쓰지 않는 계정이면 지웁니다.',
    readHow: '/etc/shadow 에서 암호 칸이 빈 계정의 이름과 개수만 읽습니다(암호 해시는 읽어 오지 않음). root 권한이 필요합니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 계정 · 암호'] }),
  C({ id: 'L-AC-03', os: 'linux', area: 'ac', severity: 'high', title: '로그인 실패 시 계정 잠금',
    expected: '잠금 모듈(pam_faillock 등)이 있고 잠금 횟수가 1 ~ 5회',
    why: '실패 횟수에 제한이 없으면 암호를 끝없이 대입해 볼 수 있습니다.',
    fix: 'pam_faillock 을 켜고 deny 를 5 이하로 정합니다(/etc/security/faillock.conf). 바꾸기 전에 관리자 계정이 잠기지 않게 콘솔 접속을 확보하세요.',
    readHow: 'PAM 설정에서 잠금 모듈 이름과 deny 값, faillock.conf 의 deny 값만 읽습니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · PAM'] }),
  C({ id: 'L-AC-04', os: 'linux', area: 'ac', severity: 'high', title: 'UID 0 계정은 root 하나',
    expected: 'UID 0 인 계정이 root 하나뿐',
    why: 'root 와 같은 권한의 계정이 더 있으면 누가 관리자 권한을 썼는지 구분되지 않고, 침입자가 숨겨 둔 계정일 수 있습니다.',
    fix: 'root 가 아닌 UID 0 계정은 UID 를 바꾸거나 지웁니다. 침입으로 생긴 것인지 먼저 확인하세요.',
    readHow: '/etc/passwd 에서 UID 가 0 인 계정의 이름만 읽습니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 계정 · 암호'] }),
  C({ id: 'L-SSH-01', os: 'linux', area: 'ssh', severity: 'high', title: 'root 원격 SSH 로그인 제한',
    expected: 'PermitRootLogin 이 no 또는 prohibit-password(옛 이름 without-password)',
    why: 'root 로 바로 들어올 수 있으면 누가 들어왔는지 구분되지 않고, 암호 대입 공격의 표적이 하나로 고정됩니다.',
    fix: '일반 계정으로 접속한 뒤 권한을 올리도록 바꿉니다(/etc/ssh/sshd_config → PermitRootLogin no, 그 뒤 sshd -t 로 검사하고 다시 읽기). 바꾸기 전에 일반 계정 접속과 sudo 가 되는지 먼저 확인하세요.',
    readHow: 'sshd -T 출력에서 해당 줄 하나만 읽습니다(설정 파일 본문은 가져오지 않음). sshd 가 없는 대상은 해당 없음입니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · SSH 서버 설정'] }),
  C({ id: 'L-SSH-02', os: 'linux', area: 'ssh', severity: 'high', title: '빈 암호로 SSH 로그인 금지',
    expected: 'PermitEmptyPasswords 가 no',
    why: '빈 암호 계정이 하나라도 생기면 원격에서 암호 없이 들어올 수 있습니다.',
    fix: '/etc/ssh/sshd_config → PermitEmptyPasswords no, 그 뒤 sshd -t 로 검사하고 다시 읽기.',
    readHow: 'sshd -T 출력에서 해당 줄 하나만 읽습니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · SSH 서버 설정'] }),
  C({ id: 'L-FS-02', os: 'linux', area: 'fs', severity: 'high', title: '/etc/shadow 소유자 · 권한',
    expected: '소유자 root, 그룹 쓰기와 다른 사용자 권한 없음, 그룹 읽기는 그룹이 root 또는 shadow 일 때만(예: 000 · 400 · 600 · root:shadow 640)',
    why: '암호 해시 파일을 다른 사용자가 읽을 수 있으면 해시를 가져가 암호를 풀 수 있습니다. 그룹이 root · shadow 가 아닌데 그룹 읽기가 있으면 그 그룹의 구성원이 해시를 읽습니다.',
    fix: 'chown root:shadow /etc/shadow(shadow 그룹이 없는 배포판은 root:root) 와 chmod 640(또는 배포판 기본값)으로 되돌립니다.',
    readHow: '파일의 소유자 · 그룹 이름 · 권한 숫자만 읽습니다(내용은 읽지 않음). 그룹 읽기 권한이 있으면 그룹 이름이 root 또는 shadow 인지 봅니다.',
    basis: ['KISA 기반시설 · 파일 및 디렉터리 관리', 'CIS · 파일 권한'] }),
  C({ id: 'L-SV-01', os: 'linux', area: 'sv', severity: 'high', title: '평문 원격 서비스(telnet · rsh · FTP) 꺼짐',
    expected: '23 · 21 · 512 · 513 · 514 번 포트를 듣지 않음',
    why: '이 서비스들은 계정과 암호를 암호화하지 않고 보냅니다.',
    fix: '서비스를 끄고 SSH · SFTP 로 바꿉니다. 21 번이 암호화된 FTP(FTPS)라면 예외로 등록하세요 — 이 점검은 포트만 봅니다.',
    readHow: 'ss(없으면 netstat)로 듣고 있는 TCP 포트 번호만 읽습니다.',
    basis: ['KISA 기반시설 · 서비스 관리', 'CIS · 서비스'] }),
  C({ id: 'L-PT-01', os: 'linux', area: 'pt', severity: 'high', title: '최근 90일 안에 패키지 갱신',
    expected: '마지막 패키지 설치 · 갱신이 90일 안',
    why: '오래 갱신하지 않은 서버는 공개된 취약점이 그대로 남아 있을 가능성이 큽니다. 이 항목은 보안 업데이트 적용 여부를 직접 보지 않고 마지막 갱신 시각으로 가늠합니다.',
    fix: '배포판의 보안 업데이트를 적용합니다(dnf update --security · apt upgrade 등). 서비스 영향을 먼저 확인하세요.',
    readHow: 'rpm 의 마지막 설치 시각 또는 dpkg 상태 파일의 시각과 대상의 현재 시각만 읽습니다(대상의 시계로 셉니다).',
    basis: ['KISA 기반시설 · 패치 관리', 'CIS · 소프트웨어 갱신'] }),
  C({ id: 'L-PT-02', os: 'linux', area: 'pt', severity: 'high', title: '지원이 끝나지 않은 OS',
    expected: '제조사 지원 종료일이 지나지 않은 판',
    why: '지원이 끝난 OS 는 새 취약점의 수정본이 나오지 않습니다.',
    fix: '지원 중인 판으로 올리거나 옮길 계획을 세웁니다.',
    readHow: '/etc/os-release 의 ID 와 VERSION_ID 만 읽고 수명 표와 견줍니다 — 보안 자료 꾸러미의 수명 표(endoflife.date)가 있으면 그 표를 먼저, 꾸러미 표에 없는 판은 포탈의 내장 표(제조사 문서와 대조 · 일부 줄은 대조 못 함)를 씁니다(어느 표에도 없는 판은 못 읽음). 지원 종료일과 견주는 시각은 점검 뒤에도 매일 지금 시각으로 다시 봅니다(대상에 접속하지 않음).',
    basis: ['KISA 기반시설 · 패치 관리'] }),

  // ── Windows ─────────────────────────────────────────────────────────────────────────
  C({ id: 'W-AC-01', os: 'windows', area: 'ac', severity: 'high', title: 'Guest 계정 사용 안 함',
    expected: '기본 제공 Guest 계정(SID 끝 501)이 비활성',
    why: 'Guest 계정이 켜져 있으면 암호 없이 일부 자원에 접근할 수 있습니다.',
    fix: '로컬 사용자 관리에서 Guest 계정을 사용 안 함으로 바꿉니다.',
    readHow: '로컬 계정 중 SID 가 501 로 끝나는 계정의 사용 여부만 읽습니다(이름이 바뀌었어도 찾습니다).',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 계정'] }),
  C({ id: 'W-AC-03', os: 'windows', area: 'ac', severity: 'high', title: '로그인 실패 시 계정 잠금',
    expected: '계정 잠금 임계값이 1 ~ 5회',
    why: '실패 횟수에 제한이 없으면 암호를 끝없이 대입해 볼 수 있습니다.',
    fix: '보안 정책 › 계정 잠금 정책 › 계정 잠금 임계값을 5 이하로 정합니다(도메인이면 도메인 정책에서).',
    readHow: '로컬 보안 정책을 임시 파일로 내보내 잠금 임계값 줄만 읽고 그 파일을 지웁니다. 관리자 권한이 필요합니다. 도메인 계정에는 도메인 정책이 따로 걸립니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 계정 정책'] }),
  C({ id: 'W-AC-04', os: 'windows', area: 'ac', severity: 'high', title: '빈 암호 계정의 원격 사용 제한',
    expected: 'LimitBlankPasswordUse 가 1(콘솔에서만)',
    why: '빈 암호 계정이 네트워크로 로그인할 수 있으면 암호 없이 원격 접속이 됩니다.',
    fix: '보안 옵션 › 빈 암호를 사용하는 로컬 계정은 콘솔 로그온만 허용을 사용으로 둡니다.',
    readHow: 'Lsa 레지스트리 값 하나만 읽습니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 보안 옵션'] }),
  C({ id: 'W-AC-05', os: 'windows', area: 'ac', severity: 'high', title: '암호 복잡도 사용',
    expected: '암호는 복잡성을 만족해야 함 이 사용',
    why: '단순한 암호는 사전 대입으로 쉽게 풀립니다.',
    fix: '보안 정책 › 암호 정책 › 암호는 복잡성을 만족해야 함을 사용으로 둡니다.',
    readHow: '로컬 보안 정책을 임시 파일로 내보내 복잡도 줄만 읽고 그 파일을 지웁니다. 관리자 권한이 필요합니다.',
    basis: ['KISA 기반시설 · 계정 관리', 'CIS · 계정 정책'] }),
  C({ id: 'W-RD-01', os: 'windows', area: 'rdp', severity: 'high', title: '원격 데스크톱에 네트워크 수준 인증 사용',
    expected: '원격 데스크톱이 켜져 있으면 NLA(UserAuthentication) 가 1',
    why: 'NLA 가 꺼져 있으면 로그인 전에 원격 데스크톱 세션이 열려 공격 면이 넓어집니다.',
    fix: '시스템 속성 › 원격 › 네트워크 수준 인증을 사용하는 원격 데스크톱 연결만 허용을 켭니다(그룹 정책이 있으면 그쪽에서).',
    readHow: '원격 데스크톱 허용 여부와 NLA 값을 로컬 설정 · 그룹 정책 레지스트리에서 읽습니다. 원격 데스크톱이 꺼져 있으면 해당 없음입니다.',
    basis: ['KISA 기반시설 · 서비스 관리', 'CIS · 원격 데스크톱'] }),
  C({ id: 'W-SV-01', os: 'windows', area: 'sv', severity: 'high', title: 'SMBv1 꺼짐',
    expected: 'SMB 서버의 SMBv1 사용 안 함',
    why: 'SMBv1 은 오래된 프로토콜로 원격 코드 실행 취약점이 여러 번 악용됐습니다.',
    fix: 'Set-SmbServerConfiguration -EnableSMB1Protocol $false 로 끕니다. 아직 SMBv1 만 쓰는 장비가 있는지 먼저 확인하세요.',
    readHow: 'SMB 서버 설정 값 하나를 읽습니다(명령이 없으면 레지스트리 값).',
    basis: ['KISA 기반시설 · 서비스 관리', 'CIS · 네트워크'] }),
  C({ id: 'W-PT-01', os: 'windows', area: 'pt', severity: 'high', title: '최근 90일 안에 업데이트 설치',
    expected: '가장 최근 업데이트 설치일이 90일 안',
    why: '오래 업데이트하지 않은 서버는 공개된 취약점이 그대로 남아 있을 가능성이 큽니다. 이 항목은 빠진 업데이트를 직접 세지 않고 마지막 설치일로 가늠합니다.',
    fix: '누적 업데이트를 적용합니다. 서비스 영향을 먼저 확인하세요.',
    readHow: '설치된 업데이트 목록에서 가장 최근 설치일과 대상의 현재 시각만 읽습니다(대상의 시계로 셉니다).',
    basis: ['KISA 기반시설 · 패치 관리'] }),
  C({ id: 'W-PT-02', os: 'windows', area: 'pt', severity: 'high', title: '지원이 끝나지 않은 OS',
    expected: '제조사 지원 종료일이 지나지 않은 판',
    why: '지원이 끝난 OS 는 새 취약점의 수정본이 나오지 않습니다.',
    fix: '지원 중인 판으로 올리거나 옮길 계획을 세웁니다.',
    readHow: 'OS 빌드 번호와 제품 종류만 읽고 수명 표와 견줍니다 — 보안 자료 꾸러미의 수명 표(endoflife.date)가 있으면 그 표를 먼저, 꾸러미 표에 없는 판은 포탈의 내장 표(제조사 문서와 대조 · 일부 줄은 대조 못 함)를 씁니다(서버 판만 — 어느 표에도 없으면 못 읽음 · 같은 빌드의 판이 여럿이면 후보가 모두 같은 쪽일 때만 판정). 지원 종료일과 견주는 시각은 점검 뒤에도 매일 지금 시각으로 다시 봅니다(대상에 접속하지 않음).',
    basis: ['KISA 기반시설 · 패치 관리'] }),
  C({ id: 'W-AV-01', os: 'windows', area: 'av', severity: 'high', title: '백신 실시간 보호 켜짐',
    expected: 'Microsoft Defender 실시간 보호가 켜짐(다른 백신이 주 백신이면 해당 없음)',
    why: '실시간 보호가 꺼져 있으면 악성 파일이 실행될 때 막지 못합니다. 침입자가 먼저 끄는 설정이기도 합니다.',
    fix: 'Defender 실시간 보호를 켭니다. 다른 백신을 쓰면 그 제품의 상태를 확인하세요.',
    readHow: 'Defender 의 동작 방식과 실시간 보호 상태만 읽습니다. 다른 회사 백신의 상태는 읽지 못합니다.',
    basis: ['KISA 기반시설 · 보안 관리'] }),
]);

export const checkById = new Map(CHECKS.map((c) => [c.id, c]));
/** 그 OS 의 항목들(목록 순서 그대로). */
export const checksFor = (os) => CHECKS.filter((c) => c.os === os);
