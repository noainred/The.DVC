/**
 * focusmon/audit/bundle.js — 서버 집중 모니터링 ‘디스크 점검’(배드 섹터 점검 프로그램) 의 **고정된 것들**(v3.11.0).
 *
 * 사용자 요청(2026-11-14): "집중 모니터링 기능에 배드섹터 점검 프로그램 추가해줘" + 점검 프로그램 원문(RHEL 저장장치 이력 점검 · Python 3.6+ 표준 라이브러리).
 * 착수 전 선택: root 는 **고정 설치 + sudoers 한 줄** · 실행은 **맡은 노드(중앙 · 엣지)** · 시안 ⑰(docs/design/focus-mon/README.md §20) · '기본값대로 모두 구현해줘'.
 *
 *  · 받은 프로그램은 **한 글자도 고치지 않는다**(`rhel_disk_audit.py` — sha256 이 판본이다). 감싸는 실행 파일(`WRAPPER_TEXT`)이 임시 폴더 · 낮은 우선순위 ·
 *    시한 20분 · 끝나면 보고서 파일 지우기 · 디스크 목록(모델 — 프로그램 보고서에 없다) 덧붙이기를 맡는다.
 *  · 대상 서버에는 관리자가 root 로 **한 번** 설치한다(`installScript` — 포탈에서 내려받는 설치 파일). 포탈은 대상 서버에 파일을 쓰지 않고,
 *    root 로 돌 코드를 보내지 않는다. 원격 명령은 상수 둘뿐이다 — 준비 확인(`READY_COMMAND` — 일반 계정) · 실행(`RUN_COMMAND` — sudo 인자 없이).
 *  · sudoers 는 그 실행 파일 **하나 · 인자 없이**(`""`)만 허용한다. 실행 전마다 일반 계정으로 두 파일의 sha256 · 소유자 · 쓰기 권한을 읽어
 *    포탈 판본과 다르거나 root 소유가 아니면 실행하지 않는다(server/src/focusmon/CLAUDE.md '디스크 점검' — 불변조건의 사용자 승인 예외 1건).
 *
 * v3.17.0(사용자 2026-11-16 "디스크 점검하는 프로그램을 자동으로 설치하는 기능 추가" · "설치 디렉터리를 사전에 사용자가 지정하는 기능 추가" · 시안 ⑱ §21 · '진행해' = 컨펌 기본값):
 *  · **설치 디렉터리**(`dirIssue` 하나 — 웹 `focusMonAuditInstallText.js` 와 시험이 대조): '' = 기본 경로 두 곳(위 상수 — 바이트 그대로) · 지정하면 두 파일을 그 디렉터리에.
 *    경로 · 실행 파일 본문 · 준비 확인 · 실행 명령은 **검사를 지난 디렉터리의 함수**(`pathsFor` · `wrapperTextFor` · `readyCommandFor` · `runCommandFor`) — 기본 경로의 결과는
 *    예전 상수와 바이트까지 같다(이미 설치한 서버의 판본이 바뀌지 않게 — 시험이 고정). 실행 파일 본문에 프로그램 경로가 들어가므로 실행 파일 sha256 은 디렉터리마다 다르다.
 *  · **자동 설치**(install.js)는 이 파일의 `installScript({ dir, oldDirs })` 를 설치 계정 홈에 올려 root 로 **한 번** 돌린다 — 디렉터리는 파일 안에 고정되고
 *    원격 명령에 들어가는 값은 등록부의 수집 계정 이름 하나다(`INSTALL_COMMAND`). 손으로 받는 설치 파일도 같은 함수다.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PROGRAM_PATH = '/usr/local/libexec/dvc/rhel_disk_audit.py';
export const WRAPPER_PATH = '/usr/local/sbin/dvc-disk-audit';
export const SUDOERS_PATH = '/etc/sudoers.d/dvc-disk-audit';
/** 감싸는 실행 파일의 시한(초) — 이 값은 실행 파일 안의 상수다(인자로 받지 않는다). 노드의 세션 시한은 이보다 길다(`AUDIT_DEADLINE_MS`). */
export const WRAPPER_TIMEOUT_S = 1200;
export const PROGRAM_TIMEOUT_S = 120;
export const RAID_TIMEOUT_S = 120;

/* ── 설치 디렉터리(v3.17.0) ─────────────────────────────────────────────── */
export const DIR_MAX = 120;
export const DIR_DEPTH_MIN = 2;
export const DIR_DEPTH_MAX = 8;
/** 둘 수 없는 곳(그 아래 전부) — 다른 계정이 쓸 수 있거나(임시 · 홈) 재부팅 · 마운트에 따라 바뀌는 곳. 웹이 같은 목록을 쓴다(시험 대조). */
//   v3.17.0 반증 D2: 시스템 설정 · 패키지 트리도(/etc — sudoers.d · cron.* 처럼 그 안의 파일이 자동으로 읽히거나 실행되는 곳 · 패키지가 관리하는 /usr/{bin,sbin,lib…} 등).
//   /usr/local 과 /opt · /app 같은 전용 트리는 된다.
export const DIR_DENY = Object.freeze(['/tmp', '/var/tmp', '/dev', '/proc', '/sys', '/run', '/home', '/root', '/boot', '/mnt', '/media',
  '/etc', '/var/spool', '/var/log', '/var/cache', '/var/lib', '/var/run', '/bin', '/sbin', '/lib', '/lib64', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib64', '/usr/libexec', '/usr/share', '/usr/include', '/usr/src', '/lost+found']);
/** 판정 글(화면 · 응답) — code 는 웹 `focusMonAuditInstallText.js DIR_ISSUE_TEXT` 와 같다. */
export const DIR_ISSUE_TEXT = Object.freeze({
  'not-string': '디렉터리는 글자여야 합니다.',
  'too-long': `${DIR_MAX}자를 넘습니다.`,
  'not-absolute': '절대 경로(/ 로 시작)만 됩니다.',
  'bad-char': '쓸 수 있는 글자는 영문 · 숫자 · . _ - / 입니다(공백 · 따옴표 · $ · ; · 한글은 안 됩니다).',
  'trailing-slash': '끝의 / 는 빼 주세요.',
  'empty-segment': '/ 가 겹쳤습니다.',
  'dot-segment': '. 과 .. 은 쓸 수 없습니다.',
  'dash-segment': '이름이 - 로 시작할 수 없습니다.',
  'too-shallow': '최상위 바로 아래 한 칸(/opt 같은 곳)에는 둘 수 없습니다 — 전용 폴더를 한 칸 더 두세요.',
  'too-deep': `${DIR_DEPTH_MAX}칸까지입니다.`,
  denied: '다른 계정이 쓸 수 있거나 재부팅 · 마운트에 따라 바뀌는 곳(/tmp · /home · /run 등) · 시스템 설정 · 패키지 트리(/etc · /usr/bin · /usr/lib 등) 아래에는 둘 수 없습니다.',
});
/**
 * 설치 디렉터리 판정(판정 코어 하나 — 저장 · 명령 만들기 · 엣지 작업 받기 · 웹이 같은 규칙). '' = 기본 경로(문제 없음).
 * @returns {null | keyof DIR_ISSUE_TEXT}
 */
export function dirIssue(dir) {
  if (dir === '' || dir == null) return null;
  if (typeof dir !== 'string') return 'not-string';
  if (dir.length > DIR_MAX) return 'too-long';
  if (dir[0] !== '/') return 'not-absolute';
  if (!/^[A-Za-z0-9._/-]+$/.test(dir)) return 'bad-char';
  if (dir.length > 1 && dir.endsWith('/')) return 'trailing-slash';
  const parts = dir.split('/').slice(1);
  if (parts.some((x) => x === '')) return 'empty-segment';
  if (parts.some((x) => x === '.' || x === '..')) return 'dot-segment';
  if (parts.some((x) => x[0] === '-')) return 'dash-segment';
  if (parts.length < DIR_DEPTH_MIN) return 'too-shallow';
  if (parts.length > DIR_DEPTH_MAX) return 'too-deep';
  if (DIR_DENY.some((d) => dir === d || dir.startsWith(`${d}/`))) return 'denied';
  return null;
}
/** 노드가 SSH 세션을 끊는 시한 — 실행 파일 시한(20분) + 준비 확인 · 디스크 목록 · 여유. 산수는 테스트가 고정한다. */
export const READY_EXEC_MS = 30_000;
export const AUDIT_DEADLINE_MS = (WRAPPER_TIMEOUT_S + RAID_TIMEOUT_S + 60) * 1000 + READY_EXEC_MS;

const PROGRAM_FILE = fileURLToPath(new URL('./rhel_disk_audit.py', import.meta.url));
let _program = null;
/** 받은 프로그램 원문(바이트 그대로 — 판본 sha 가 이 바이트의 sha256 이다). 읽지 못하면 null. */
export function programBytes() {
  if (_program) return _program;
  try { _program = fs.readFileSync(PROGRAM_FILE); } catch { _program = null; }
  return _program;
}
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
export function programSha() { const b = programBytes(); return b ? sha256(b) : null; }

/** 기본 경로(디렉터리 '') — 예전 상수 그대로. */
export const DEFAULT_PATHS = Object.freeze({ dir: '', program: PROGRAM_PATH, wrapper: WRAPPER_PATH });
/** 디렉터리 → 두 파일 경로. 검사를 지나지 못한 디렉터리는 null(그 값으로 명령 · 파일을 만들지 않는다). */
export function pathsFor(dir = '') {
  if (dir === '' || dir == null) return DEFAULT_PATHS;
  if (dirIssue(dir)) return null;
  return Object.freeze({ dir, program: `${dir}/rhel_disk_audit.py`, wrapper: `${dir}/dvc-disk-audit` });
}
/**
 * 준비 판정이 보는 경로 폴더 — all(있으면 root 소유 · 그룹/남 쓰기 금지) · need(있어야 함). 기본 경로는 예전 그대로,
 * 지정 디렉터리는 그 디렉터리와 위쪽 폴더 전부(최상위 제외 없이 — /opt 도 본다).
 */
export function dirsToCheck(paths) {
  if (!paths || paths.dir === '') return { all: ['/usr/local/libexec/dvc', '/usr/local/libexec', '/usr/local/sbin', '/usr/local'], need: ['/usr/local/libexec/dvc', '/usr/local/sbin'] };
  const parts = paths.dir.split('/').slice(1);
  const all = parts.map((_, i) => `/${parts.slice(0, parts.length - i).join('/')}`);
  return { all, need: [paths.dir] };
}

/**
 * 감싸는 실행 파일(POSIX sh · root 로 돈다 · 인자 없이만). 출력은 표준 출력 한 줄씩:
 *   ##DA BEGIN 2 <표지> → (프로그램 보고서 줄들) → ##DA <표지> EXIT <rc> → ##DA <표지> DISKS → (lsblk -P 줄) → [##DA <표지> RAID → (perccli/storcli 줄)] → ##DA <표지> END
 *   오류(첫 줄 · 프로그램이 돌기 전): ##DA ERR args|nopython|busy|tmp|nonce
 *  · **표지 = 실행마다 만드는 난수 16자**(v3.11.0 반증 F2) — 보고서에는 대상 서버의 로그 내용이 들어가고, 일반 계정도 줄바꿈이 든 로그를 남길 수 있다.
 *    해석은 첫 줄의 표지가 붙은 `##DA` 줄만 표지로 받는다(로그는 실행 전에 쓰였으므로 그 난수를 알 수 없다). 표지는 변수로만 두고 내보내지 않는다.
 *  · 겹쳐 돌지 않게 /run 의 잠금(flock) — 채널이 끊긴 뒤에도 root 프로그램은 시한까지 돈다(같은 서버를 곧바로 다시 누르면 'busy').
 *  · SIGPIPE 도 끝내기 처리(trap) — dash 계열 sh 에서 채널이 먼저 닫히면 EXIT trap 없이 죽어 임시 폴더가 남았다(반증 F9-d).
 *  · python 은 -I -S(사용자 · site 경로를 보지 않는다 — 프로그램은 표준 라이브러리만 쓴다).
 *  · 프로그램 시한은 timeout -s KILL(채널이 끊겨도 root 프로세스가 끝없이 남지 않게 — 프로그램은 끊긴 파이프를 만나도 계속 돈다).
 *  · 우선순위 nice 19 · ionice best-effort 7(유휴 등급은 바쁜 서버에서 끝나지 않을 수 있어 쓰지 않는다).
 *  · 보고서 파일은 임시 폴더에 쓰이고 끝나면 폴더째 지운다(대상 서버에 남기지 않는다).
 *  · 디스크 목록 — lsblk 의 SERIAL 칸이 없는 판(옛 util-linux)이면 SERIAL 없이 한 번 더.
 */
export function wrapperTextFor(paths = DEFAULT_PATHS) {
  return `#!/bin/sh
# dvc-disk-audit — 서버 집중 모니터링 '디스크 점검' 실행 파일(포탈 설치 묶음). root 소유 · sudoers 에서 인자 없이만 허용한다.
# 고정 경로의 점검 프로그램(받은 그대로)을 낮은 우선순위 · 시한 ${WRAPPER_TIMEOUT_S}초로 돌리고, 임시 폴더의 보고서 파일은 지운다.
# 끝에 디스크 목록(모델 · 시리얼 · WWN)을 덧붙인다. 출력은 표준 출력뿐이다.
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
umask 077
PROG=${paths.program}
if [ "$#" -ne 0 ]; then echo '##DA ERR args'; exit 64; fi
PY=$(command -v python3 2>/dev/null)
if [ -z "$PY" ]; then echo '##DA ERR nopython'; exit 69; fi
if command -v flock >/dev/null 2>&1 && [ -d /run ] && [ -w /run ]; then
  exec 9>/run/dvc-disk-audit.lock
  flock -n 9 || { echo '##DA ERR busy'; exit 75; }
fi
N=$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -dc '0-9a-f')
case "$N" in ''|*[!0-9a-f]*) echo '##DA ERR nonce'; exit 70 ;; esac
if [ "\${#N}" -ne 16 ]; then echo '##DA ERR nonce'; exit 70; fi
D=$(mktemp -d /tmp/dvc-disk-audit.XXXXXXXX) || { echo '##DA ERR tmp'; exit 70; }
trap 'rm -rf "$D"' EXIT
trap 'exit 143' HUP INT TERM
trap 'exit 141' PIPE
IO=''
if command -v ionice >/dev/null 2>&1; then IO='ionice -c2 -n7'; fi
echo "##DA BEGIN 2 $N"
cd "$D" || exit 70
timeout -s KILL ${WRAPPER_TIMEOUT_S} nice -n 19 $IO "$PY" -I -S "$PROG" --output-dir "$D" --timeout ${PROGRAM_TIMEOUT_S} 2>&1
echo "##DA $N EXIT $?"
echo "##DA $N DISKS"
lsblk -d -n -P -o NAME,TYPE,MODEL,SERIAL,WWN,SIZE,ROTA,TRAN 2>/dev/null | head -n 512 || true
if ! lsblk -d -n -o SERIAL >/dev/null 2>&1; then lsblk -d -n -P -o NAME,TYPE,MODEL,WWN,SIZE,ROTA,TRAN 2>/dev/null | head -n 512; fi
for T in perccli64 perccli storcli64 storcli /opt/MegaRAID/perccli/perccli64 /opt/MegaRAID/perccli/perccli /opt/MegaRAID/storcli/storcli64 /opt/MegaRAID/storcli/storcli /opt/lsi/perccli/perccli64 /opt/lsi/storcli/storcli64; do
  P=$(command -v "$T" 2>/dev/null) || continue
  [ -n "$P" ] || continue
  echo "##DA $N RAID"
  timeout -s KILL ${RAID_TIMEOUT_S} "$P" /call/eall/sall show all 2>/dev/null | grep -E '^Drive /c[0-9]|^ *[0-9]+:[0-9]+ +[0-9]+ |^(SN|WWN|Model Number) *=' | head -n 8000
  break
done
echo "##DA $N END"
`;
}
export const WRAPPER_TEXT = wrapperTextFor(DEFAULT_PATHS);
/** 실행 파일 판본 — 디렉터리마다 다르다(본문에 프로그램 경로). 검사를 지나지 못한 디렉터리는 null. */
export function wrapperSha(dir = '') { const p = pathsFor(dir); return p ? sha256(Buffer.from(wrapperTextFor(p), 'utf8')) : null; }

/**
 * 준비 확인(일반 계정 · root 아님 · 상수). python3 · 두 파일의 sha256 · 소유자 · 권한 · 경로 폴더 · sudo 규칙 · 서버 모델(/sys/class/dmi/id — 0444).
 *  · sudo -n -l <명령> 은 비밀번호 없이 그 명령이 허용되는지만 본다(실행하지 않는다).
 */
export function readyCommandFor(paths = DEFAULT_PATHS) {
  return [
  // 실행 파일과 같은 PATH(반증 F6) — 수집 계정의 PATH 에만 있는 python3(/usr/local/bin · SCL)는 실행 파일이 찾지 못한다
  'PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH',
  'LC_ALL=C; export LC_ALL',
  "echo '##DR 1'",
  'P=$(command -v python3 2>/dev/null)',
  "if [ -n \"$P\" ]; then echo \"##DR py $(\"$P\" -c 'import sys; print(\"%d.%d.%d\" % sys.version_info[:3])' 2>/dev/null)\"; else echo '##DR py -'; fi",
  `for f in ${paths.program} ${paths.wrapper}; do if [ -r "$f" ]; then echo "##DR file $f $(sha256sum "$f" 2>/dev/null | cut -c1-64) $(stat -c '%u:%g:%a' "$f" 2>/dev/null)"; elif [ -e "$f" ]; then echo "##DR file $f unreadable -"; else echo "##DR file $f - -"; fi; done`,
  `for d in ${dirsToCheck(paths).all.join(' ')}; do echo "##DR dir $d $(stat -c '%u:%g:%a' "$d" 2>/dev/null || echo -)"; done`,
  `if sudo -n -l ${paths.wrapper} >/dev/null 2>&1; then echo '##DR sudo ok'; else echo '##DR sudo no'; fi`,
  "V=$(head -c 64 /sys/class/dmi/id/sys_vendor 2>/dev/null | tr -d '\\n'); M=$(head -c 64 /sys/class/dmi/id/product_name 2>/dev/null | tr -d '\\n')",
  'echo "##DR dmi $V|$M"',
  "echo '##DR end'",
  ].join('\n');
}
export const READY_COMMAND = readyCommandFor(DEFAULT_PATHS);

/** 실행 — sudoers 의 한 줄과 정확히 같다(인자 없음). */
export function runCommandFor(paths = DEFAULT_PATHS) { return `sudo -n ${paths.wrapper}`; }
export const RUN_COMMAND = runCommandFor(DEFAULT_PATHS);
/** 수집 계정 이름 규칙(등록부 `registry.USER_RE` 와 같다 — 설치 명령 · sudoers 줄에 들어가는 유일한 값). */
export const ACCT_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
/** sudoers 한 줄(화면 · 설치 파일이 같은 글). */
export function sudoersLine(acct, paths = DEFAULT_PATHS) { return `${acct} ALL=(root) NOPASSWD: ${paths.wrapper} ""`; }

const EOF_PROGRAM = 'DVC_DISK_AUDIT_PROGRAM_EOF';
const EOF_WRAPPER = 'DVC_DISK_AUDIT_WRAPPER_EOF';

/**
 * 설치 파일(관리자가 대상 서버에서 root 로: `sh dvc-disk-audit-install.sh <수집 계정>` · 자동 설치는 설치 계정이 sudo 로 같은 파일을 한 번).
 *  · 두 파일을 따옴표 heredoc 으로 싣는다(셸이 내용을 펼치지 않는다) — 끝 표지가 내용에 있으면 만들지 않는다(throw).
 *  · 싣은 파일의 sha256 을 설치 전에 다시 확인한다(내려받기 손상).
 *  · 경로 폴더가 root 소유이고 그룹 · 남이 쓸 수 없는지 확인한다(아니면 설치하지 않는다 — root 로 도는 파일을 남이 바꿀 수 있게 된다).
 *  · sudoers 는 임시 파일에 써서 visudo -cf 로 검사한 뒤에만 넣는다.
 *  · v3.17.0: 디렉터리(`dir` — 검사를 지난 것만 · 파일 안에 고정)와 옛 위치(`oldDirs` — 다시 설치해 옮길 때)를 받는다. 지정 디렉터리는 위쪽 폴더까지
 *    root 소유 · 쓰기 금지 · 심링크 아님을 보고, 만든 뒤 네트워크 파일시스템 · 실행 금지(noexec) 마운트가 아닌지 본다. 옛 위치의 파일은 **포탈 판본과 같을 때만** 지운다.
 *    자동 설치가 읽는 표지는 `##DI …` 줄 — 단계(step) · 실패 까닭(fail) · 끝(ok). 그 밖의 글은 사람을 위한 것이다(자동 설치는 싣지 않는다).
 */
export const INSTALL_FAILS = Object.freeze(['args', 'not-root', 'no-acct', 'dir-symlink', 'dir-notdir', 'dir-owner', 'dir-writable', 'dir-traverse', 'dir-netfs', 'dir-noexec', 'no-includedir', 'damaged', 'visudo', 'install']);
export const INSTALL_STEPS = Object.freeze(['dir', 'files', 'sudoers', 'old']);
/**
 * v3.54.0 ⑧(v3.17.0 의 남은 것 — 설치 exec 시한을 넘긴 설치 파일이 원격에서 계속 돌 수 있었다: 채널을 닫아도 pty 없는 프로세스가 남는다):
 *   root 로 도는 파일(설치 · 접속 준비)은 스스로 `timeout` 아래에서 다시 돈다 — 시한이 되면 그 프로세스 묶음(자식까지)을 TERM → KILL 한다.
 *   원격 시한 + KILL 유예 < 그 exec 시한(시험이 산수를 고정). `timeout` 이 없는 서버는 예전 그대로(문서의 남은 것).
 *   손으로 받은 설치 파일도 같은 시한이다(설치는 보통 몇 초).
 */
export const REMOTE_KILL_S = 5;
export const INSTALL_REMOTE_LIMIT_S = 80;
/** 스스로 시한을 거는 파일 이름(포탈이 올린 난수 이름 — 절대 경로일 때만). */
export const SELF_TIMEOUT_NAMES = Object.freeze({ install: '.dvc-da-install.*.sh', prep: '.dvc-fm-prep.*.sh', uninstall: '.dvc-da-uninstall.*.sh', unprep: '.dvc-fm-unprep.*.sh' });
/**
 * 스스로 시한(셸 조각 — 파일 머리 PATH 다음에). 값은 이 파일의 상수뿐.
 * 반증 F1(sudo-timeout · 재현): 처음 판은 `[ -f "$0" ]` 만 봐, `sh -s` · `curl … | sudo sh` 처럼 표준 입력으로 돌리면 $0 이 'sh' 가 되고
 *   **현재 폴더의 'sh' 라는 파일을 root 로 다시 실행**했다 — 이제 $0 이 **포탈이 올린 그 파일의 절대 경로**(`/…/.dvc-da-install.<난수>.sh`)일 때만 다시 돈다.
 *   손으로 받은 설치 파일(이름이 다르다)은 시한 없이 예전처럼 돈다(사람이 보고 있다).
 */
export function selfTimeoutLines(limitS, kind = 'install') {
  if (!Number.isInteger(limitS) || limitS < 5 || limitS > 600) throw new Error('원격 시한 값이 규칙에 맞지 않습니다');
  const name = SELF_TIMEOUT_NAMES[kind];
  if (!name) throw new Error('원격 시한 파일 종류가 규칙에 맞지 않습니다');
  return `# 시한: ${limitS}초 안에 끝나지 않으면 스스로 멈춘다(포탈 exec 시한보다 짧게 — 접속이 끊겨도 root 프로세스가 남지 않게 · 포탈이 올린 파일일 때만)
case "$0" in /*/${name}) if [ -z "\${DVC_FM_TO:-}" ] && [ -f "$0" ] && [ ! -L "$0" ] && command -v timeout >/dev/null 2>&1; then DVC_FM_TO=1; export DVC_FM_TO; exec timeout -k ${REMOTE_KILL_S} ${limitS} /bin/sh "$0" "$@"; fi ;; esac`;
}
/** 네트워크 · 사용자 공간 파일시스템(stat -f %T 이름) — 설치하지 않는다. */
const NETFS = ['nfs', 'nfs4', 'cifs', 'smb', 'smb2', 'smbfs', 'fuse', 'fuseblk', 'ceph', 'glusterfs', '9p', 'afs', 'lustre', 'gfs2', 'ocfs2', 'sshfs', 'davfs'];
export function installScript({ dir = '', oldDirs = [] } = {}) {
  const prog = programBytes();
  if (!prog) throw new Error('점검 프로그램 파일을 읽지 못했습니다');
  const P = pathsFor(dir);
  if (!P) throw new Error('설치 디렉터리가 규칙에 맞지 않습니다');
  const olds = [...new Set((Array.isArray(oldDirs) ? oldDirs : []).map((x) => (x == null ? '' : x)))].filter((d) => d !== P.dir).map((d) => pathsFor(d)).filter(Boolean);
  const wrapper = wrapperTextFor(P);
  const progText = prog.toString('utf8');
  if (progText.includes(EOF_PROGRAM) || wrapper.includes(EOF_WRAPPER)) throw new Error('설치 파일 끝 표지가 내용과 겹칩니다');
  const pSha = programSha(); const wSha = wrapperSha(P.dir);
  const fail = (code, msg, rc) => `{ echo '##DI fail ${code}'; echo ${shq(msg)}; exit ${rc}; }`;
  const chk = dirsToCheck(P);
  // 경로 폴더 검사 — 기본 경로는 예전처럼(있으면) · 지정 디렉터리는 위쪽부터 전부(있으면) + 심링크 금지
  const dirCheck = P.dir === ''
    ? `for d in /usr/local /usr/local/sbin /usr/local/libexec; do
  [ -d "$d" ] || continue
  o=$(stat -c '%u' "$d"); m=$(stat -c '%a' "$d")
  if [ "$o" != 0 ]; then echo '##DI fail dir-owner'; echo "$d 가 root 소유가 아닙니다 — 설치하지 않습니다."; exit 73; fi
  case "$m" in *[2367]?|*[2367]) echo '##DI fail dir-writable'; echo "$d 를 그룹 · 다른 계정이 쓸 수 있습니다(권한 $m) — 설치하지 않습니다."; exit 73 ;; esac
  case "$m" in *[1357]) ;; *) echo '##DI fail dir-traverse'; echo "$d 를 다른 계정이 지나갈 수 없습니다(권한 $m) — 설치하지 않습니다."; exit 73 ;; esac
done`
    : `for d in ${[...chk.all].reverse().join(' ')}; do
  if [ -L "$d" ]; then echo '##DI fail dir-symlink'; echo "$d 가 심링크입니다 — 설치하지 않습니다."; exit 73; fi
  [ -e "$d" ] || continue
  if [ ! -d "$d" ]; then echo '##DI fail dir-notdir'; echo "$d 가 디렉터리가 아닙니다 — 설치하지 않습니다."; exit 73; fi
  o=$(stat -c '%u' "$d"); m=$(stat -c '%a' "$d")
  if [ "$o" != 0 ]; then echo '##DI fail dir-owner'; echo "$d 가 root 소유가 아닙니다 — 설치하지 않습니다."; exit 73; fi
  case "$m" in *[2367]?|*[2367]) echo '##DI fail dir-writable'; echo "$d 를 그룹 · 다른 계정이 쓸 수 있습니다(권한 $m) — 설치하지 않습니다."; exit 73 ;; esac
  case "$m" in *[1357]) ;; *) echo '##DI fail dir-traverse'; echo "$d 를 다른 계정이 지나갈 수 없습니다(권한 $m) — 수집 계정이 설치한 파일을 확인하지 못하므로 설치하지 않습니다."; exit 73 ;; esac
done`;
  // v3.17.0 반증 D6: 이미 있는 디렉터리는 소유자 · 권한을 바꾸지 않는다(검사만 — 없을 때만 root 0755 로 만든다)
  // v3.82.0 묶음 C 반증 uninstall-2(재현): 지정 디렉터리를 **설치가 만들었을 때만** 표지(DIR_MARK)를 남긴다 — 제거 · 옛 위치 정리는 표지가 있을 때만 rmdir
  //   (미리 있던 /usr/local/sbin 같은 공용 폴더를 지웠다). 표지를 못 쓰면 설치는 계속하고 그 폴더는 남는 쪽이다.
  // 묶음 C 통합 반증 2차 new 2-②(재현): 새로 만들 디렉터리는 **만들기 전에** 가장 가까운 있는 위쪽 폴더로 파일시스템 · noexec 를 본다 —
  //   예전엔 만든 뒤 검사해 NFS · noexec 아래에서 '빈 폴더 + 표지' 를 남긴 채 멈췄고 아무도 그 위치를 기억하지 않았다. 만들기 **앞에** '##DI mkdir'
  //   (중앙 install.touched 'dir' — 그 뒤 검사에서 멈추거나 시한에 걸려도 의심 곳으로 기억해 제거가 그 폴더를 본다 · 통합 반증 3차 new 10: 예전엔 install -d 뒤에
  //   찍어 그 사이 시한 kill 이면 폴더는 있는데 표지가 없었다). 만든 뒤 검사는 이미 있던 폴더를 위해 그대로 둔다.
  const makeDir = P.dir === ''
    ? "[ -d /usr/local/libexec/dvc ] || { echo '##DI mkdir'; install -d -o root -g root -m 0755 /usr/local/libexec/dvc; }"
    : `if [ ! -d ${P.dir} ]; then
A=${P.dir}; while [ ! -e "$A" ]; do A=$(dirname "$A"); done
FT=$(stat -f -c '%T' "$A" 2>/dev/null || echo '?')
case "$FT" in ${NETFS.map((x) => `${x}|${x}/*`).join('|')}) ${fail('dir-netfs', `${P.dir} 를 만들 위쪽 폴더가 네트워크 · 사용자 공간 파일시스템입니다 — 만들지 않고 멈춥니다.`, 73)} ;; esac
if command -v findmnt >/dev/null 2>&1; then OPTS=$(findmnt -n -o OPTIONS --target "$A" 2>/dev/null || true); case ",$OPTS," in *,noexec,*) ${fail('dir-noexec', `${P.dir} 를 만들 위쪽 폴더가 실행 금지(noexec)로 마운트돼 있습니다 — 만들지 않고 멈춥니다.`, 73)} ;; esac; fi
echo '##DI mkdir'
install -d -o root -g root -m 0755 ${P.dir} || ${fail('install', '디렉터리를 만들지 못했습니다.', 73)}
printf '%s\\n' '# 서버 집중 모니터링 디스크 점검 설치가 만든 디렉터리 — 제거할 때 비어 있으면 지운다' > ${P.dir}/${DIR_MARK} 2>/dev/null && chmod 0644 ${P.dir}/${DIR_MARK} 2>/dev/null
fi
o=$(stat -c '%u' ${P.dir}); m=$(stat -c '%a' ${P.dir})
if [ "$o" != 0 ] || [ -L ${P.dir} ]; then ${fail('dir-owner', `${P.dir} 가 root 소유 디렉터리가 아닙니다 — 설치하지 않습니다.`, 73)}; fi
case "$m" in *[2367]?|*[2367]) ${fail('dir-writable', `${P.dir} 를 그룹 · 다른 계정이 쓸 수 있습니다 — 설치하지 않습니다.`, 73)} ;; esac
FT=$(stat -f -c '%T' ${P.dir} 2>/dev/null || echo '?')
case "$FT" in ${NETFS.map((x) => `${x}|${x}/*`).join('|')}) ${fail('dir-netfs', `${P.dir} 가 네트워크 · 사용자 공간 파일시스템($FT)입니다 — 설치하지 않습니다.`, 73)} ;; esac
if command -v findmnt >/dev/null 2>&1; then OPTS=$(findmnt -n -o OPTIONS --target ${P.dir} 2>/dev/null || true); case ",$OPTS," in *,noexec,*) ${fail('dir-noexec', `${P.dir} 가 실행 금지(noexec)로 마운트돼 있습니다 — 설치하지 않습니다.`, 73)} ;; esac; fi`;
  // 옛 위치 정리 — 포탈 판본(그 위치의 실행 파일 판본)과 같을 때만 지운다 · 심링크 · 일반 파일이 아니면 두고 알린다
  // 묶음 C 반증 3차 uninstall3-5(재현): old_rm 은 **늘 0 을 돌려준다** — 예전엔 rm 실패(chattr +i · 읽기 전용 마운트 · SELinux)가 함수의 끝 상태가 되어
  //   set -eu 설치 파일이 새 파일 · sudoers 를 놓은 뒤 '##DI ok' 없이 끝났다(설치 실패로 보고). 실패는 '##DI old-keep <경로> rmfail' 로 알린다
  //   (남긴 까닭 changed · link · rmfail — 제거의 UNINSTALL_KEEPS 와 같은 낱말 · 중앙 parseInstallOut 은 old-keep 줄 수를 센다).
  // 반증 3차 uninstall3-6: 옛 위치가 기본 경로('') · 포탈 폴더(OWN_DIR)면 옛 위치 정리도 제거와 같은 da_rmdir_own(비었을 때만 rmdir — 새 프로그램이
  //   그 폴더에 있으면(D1 겹침) notempty 로 남는다) · 그 밖의 지정 디렉터리는 da_rmdir(설치가 만든 표지가 있고 비었을 때만). 실패해도 설치를 끊지 않는다(|| true · 2-2).
  const oldDirLine = (o) => (o.dir === '' || o.dir === OWN_DIR ? `da_rmdir_own ${OWN_DIR} >/dev/null || true` : `da_rmdir ${o.dir} >/dev/null || true`);
  const oldClean = olds.length ? `echo '##DI step old'
${DA_RMDIR_FUNC}
old_rm() {
  if [ -L "$1" ]; then echo "##DI old-keep $1 link"; echo "$1 는 심링크라 두었습니다."; return 0; fi
  [ -f "$1" ] || return 0
  h=$(sha256sum "$1" 2>/dev/null | cut -c1-64)
  if [ "$h" != "$2" ]; then echo "##DI old-keep $1 changed"; echo "$1 는 포탈 판본과 달라 두었습니다."; return 0; fi
  if rm -f "$1" 2>/dev/null; then echo "##DI old-rm $1"; else echo "##DI old-keep $1 rmfail"; echo "$1 를 지우지 못해 두었습니다(설치는 계속합니다)."; fi
  return 0
}
${[...new Set([...olds.flatMap((o) => [
    // v3.17.0 반증 D1: 방금 놓은 파일과 같은 경로는 건드리지 않는다(기본 경로 ↔ /usr/local/libexec/dvc 처럼 프로그램 경로가 겹친다)
    o.program !== P.program && o.program !== P.wrapper ? `old_rm ${o.program} ${pSha}` : '',
    o.wrapper !== P.wrapper && o.wrapper !== P.program ? `old_rm ${o.wrapper} ${wrapperSha(o.dir)}` : '',
  ]), ...olds.map((o) => oldDirLine(o))].filter(Boolean))].join('\n')}
` : '';
  return `#!/bin/sh
# 서버 집중 모니터링 — 디스크 점검(배드 섹터 점검 프로그램) 설치 파일
# 판본: 프로그램 ${pSha.slice(0, 12)} · 실행 파일 ${wSha.slice(0, 12)} · 디렉터리 ${P.dir || '기본 경로'}
# 사용법(대상 서버에서 root 로): sh dvc-disk-audit-install.sh <수집 계정>
#   설치하는 것: ${P.program}(0644) · ${P.wrapper}(0755) · ${SUDOERS_PATH}(0440 — <수집 계정> 이 그 실행 파일을 인자 없이만 root 로)
#   지우려면: rm -f ${SUDOERS_PATH} ${P.wrapper} ${P.program}
set -eu
umask 022
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
${selfTimeoutLines(INSTALL_REMOTE_LIMIT_S, 'install')}
ACCT="\${1:-}"
case "$ACCT" in
  ''|-*|*[!A-Za-z0-9._-]*) echo '##DI fail args'; echo "사용법: sh $0 <수집 계정>   (계정 이름은 영문 · 숫자 · . _ - 만)"; exit 64 ;;
esac
if [ "$#" -ne 1 ]; then echo '##DI fail args'; echo "사용법: sh $0 <수집 계정>"; exit 64; fi
if [ "$(id -u)" -ne 0 ]; then echo '##DI fail not-root'; echo 'root 로 실행하세요.'; exit 77; fi
if ! id "$ACCT" >/dev/null 2>&1; then echo '##DI fail no-acct'; echo "계정 $ACCT 가 이 서버에 없습니다."; exit 67; fi
if ! command -v python3 >/dev/null 2>&1; then echo '##DI nopy'; echo '주의: python3 가 없습니다 — 점검 프로그램은 Python 3.6 이상이 필요합니다(설치는 계속합니다).'; fi
echo '##DI step dir'
${dirCheck}
if [ ! -d /etc/sudoers.d ] || ! grep -Eq '^[#@]includedir[[:space:]]+/etc/sudoers.d' /etc/sudoers; then echo '##DI fail no-includedir'; echo '/etc/sudoers 에 includedir /etc/sudoers.d 가 없습니다 — 설치하지 않습니다.'; exit 78; fi
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 143' TERM INT HUP
cat > "$T/rhel_disk_audit.py" <<'${EOF_PROGRAM}'
${progText}${progText.endsWith('\n') ? '' : '\n'}${EOF_PROGRAM}
cat > "$T/dvc-disk-audit" <<'${EOF_WRAPPER}'
${wrapper}${wrapper.endsWith('\n') ? '' : '\n'}${EOF_WRAPPER}
echo "${pSha}  $T/rhel_disk_audit.py" | sha256sum -c --quiet - || { echo '##DI fail damaged'; echo '점검 프로그램이 손상됐습니다 — 설치 파일을 다시 내려받으세요.'; exit 65; }
echo "${wSha}  $T/dvc-disk-audit" | sha256sum -c --quiet - || { echo '##DI fail damaged'; echo '실행 파일이 손상됐습니다 — 설치 파일을 다시 내려받으세요.'; exit 65; }
printf '%s\\n' '# 서버 집중 모니터링 디스크 점검(포탈 설치 묶음) — 이 실행 파일 하나를 인자 없이만 허용한다' \\
  'Defaults!${P.wrapper} !requiretty' \\
  "$ACCT ALL=(root) NOPASSWD: ${P.wrapper} \\"\\"" > "$T/sudoers"
visudo -cf "$T/sudoers" >/dev/null || { echo '##DI fail visudo'; echo 'sudoers 검사(visudo)를 통과하지 못했습니다 — 아무것도 바꾸지 않았습니다.'; exit 65; }
${makeDir}
echo '##DI step files'
install -o root -g root -m 0644 "$T/rhel_disk_audit.py" ${P.program}
install -o root -g root -m 0755 "$T/dvc-disk-audit" ${P.wrapper}
echo '##DI step sudoers'
install -o root -g root -m 0440 "$T/sudoers" ${SUDOERS_PATH}
${oldClean}echo "##DI ok"
echo "설치했습니다 — 수집 계정 $ACCT · 디렉터리 ${P.dir || '기본 경로'} · 포탈 › 서버 집중 모니터링 › 디스크 점검에서 '준비 상태 다시 확인' 을 누르세요."
`;
}
/* ── 제거(v3.82.0 묶음 C ⑨ — 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '디스크 점검 제거 단추') ─────────────────────── */
/** 제거 파일의 원격 시한(초) — 설치와 같은 산수(원격 시한 + KILL 유예 < 그 exec 시한 — 시험 고정). */
export const UNINSTALL_REMOTE_LIMIT_S = 40;
/** 제거 파일이 멈춘 까닭(웹 `UNINSTALL_FAIL_TEXT` 와 같다). */
export const UNINSTALL_FAILS = Object.freeze(['args', 'not-root']);
/**
 * 지우는 함수(셸 조각 — 시험이 이 조각만 떼어 임시 파일에 돌린다):
 *  · `da_rm <파일> <sha256>` — **포탈 판본과 같은** 일반 파일만 지운다(심링크 · 다른 종류 · 내용이 바뀐 파일은 두고 알린다 — 관리자가 손댄 것을 지우지 않는다).
 *  · `da_sudoers <파일> <실행 파일 경로>` — 포탈이 쓴 꼴의 줄(주석 · `Defaults!<실행 파일> !requiretty` · `<계정> ALL=(root) NOPASSWD: <실행 파일> ""`)만 있고
 *    규칙 줄이 하나 이상일 때만 지운다. 다른 줄이 하나라도 있으면 두고 알린다(사람이 더한 규칙을 지우지 않는다).
 *  출력 표지: `##DU rm|keep|absent <경로> [까닭]`.
 */
/** 설치가 만든 지정 디렉터리 표지(그 디렉터리 안 · root 0644). 표지가 있고 그 밖에 아무것도 없을 때만 rmdir. */
export const DIR_MARK = '.dvc-made';
/** 기본 경로의 프로그램 폴더 — 포탈 이름이라 표지 없이도 비었으면 지운다(지정 디렉터리로 같은 곳을 골라도 같게). */
export const OWN_DIR = '/usr/local/libexec/dvc';
/** v3.82.0 묶음 C 반증 uninstall-2: 지정 디렉터리 지우기 — 링크 · 디렉터리 아님 · 표지 없음(미리 있던 폴더 · v3.82.0 전 설치) · 다른 것이 있음은 둔다. */
export const DA_RMDIR_FUNC = `da_rmdir() {
  [ -d "$1" ] || return 0
  if [ -L "$1" ]; then echo "##DU keepdir $1 link"; return 0; fi
  if [ ! -f "$1/${DIR_MARK}" ] || [ -L "$1/${DIR_MARK}" ]; then echo "##DU keepdir $1 nomark"; return 0; fi
  if [ -n "$(ls -A "$1" 2>/dev/null | grep -vxF '${DIR_MARK}')" ]; then echo "##DU keepdir $1 notempty"; return 0; fi
  rm -f "$1/${DIR_MARK}" && rmdir "$1" 2>/dev/null && echo "##DU rmdir $1"
}
# 포탈 이름의 폴더(기본 경로 — 지정 디렉터리로 같은 곳을 골라도): 표지가 있으면 함께 지우고 비었으면 rmdir · 아니면 까닭(반증 2차 uninstall2-3)
da_rmdir_own() {
  [ -d "$1" ] || return 0
  if [ -L "$1" ]; then echo "##DU keepdir $1 link"; return 0; fi
  if [ -f "$1/${DIR_MARK}" ] && [ ! -L "$1/${DIR_MARK}" ] && [ -z "$(ls -A "$1" 2>/dev/null | grep -vxF '${DIR_MARK}')" ]; then rm -f "$1/${DIR_MARK}"; fi
  if rmdir "$1" 2>/dev/null; then echo "##DU rmdir $1"; else echo "##DU keepdir $1 notempty"; fi
}`;
export const UNINSTALL_FUNCS = `da_rm() {
  if [ -L "$1" ]; then echo "##DU keep $1 link"; return 0; fi
  if [ ! -e "$1" ]; then echo "##DU absent $1"; return 0; fi
  if [ ! -f "$1" ]; then echo "##DU keep $1 notfile"; return 0; fi
  h=$(sha256sum "$1" 2>/dev/null | cut -c1-64)
  if [ "$h" != "$2" ]; then echo "##DU keep $1 changed"; return 0; fi
  if rm -f "$1"; then echo "##DU rm $1"; else echo "##DU keep $1 rmfail"; fi
}
da_sudoers() {
  if [ -L "$1" ]; then echo "##DU keep $1 link"; return 0; fi
  if [ ! -e "$1" ]; then echo "##DU absent $1"; return 0; fi
  if [ ! -f "$1" ]; then echo "##DU keep $1 notfile"; return 0; fi
  rule=0
  while IFS= read -r l || [ -n "$l" ]; do
    case "$l" in
      ''|'#'|'# '*) ;;
      "Defaults!$2 !requiretty") ;;
      *' ALL=(root) NOPASSWD: '*)
        a=\${l%% *}
        case "$a" in ''|-*|*[!A-Za-z0-9._-]*) echo "##DU keep $1 changed"; return 0 ;; esac
        if [ "$l" != "$a ALL=(root) NOPASSWD: $2 \\"\\"" ]; then echo "##DU keep $1 changed"; return 0; fi
        rule=1 ;;
      *) echo "##DU keep $1 changed"; return 0 ;;
    esac
  done < "$1"
  if [ "$rule" != 1 ]; then echo "##DU keep $1 changed"; return 0; fi
  if rm -f "$1"; then echo "##DU rm $1"; else echo "##DU keep $1 rmfail"; fi
}`;
/**
 * 제거 파일(포탈이 대상 서버에서 root 로 한 번 · 인자 없음). 디렉터리는 파일 안에 고정(검사를 지난 것만).
 * 순서: sudoers(규칙이 먼저 사라지게) → 실행 파일 → 프로그램 → 지정 디렉터리 · 기본 프로그램 폴더(비었을 때만 rmdir). 판본이 다른 파일 · 손댄 sudoers 는 두고 알린다.
 */
export function uninstallScript({ dir = '' } = {}) {
  const P = pathsFor(dir);
  if (!P) throw new Error('설치 디렉터리가 규칙에 맞지 않습니다');
  const pSha = programSha(); const wSha = wrapperSha(P.dir);
  if (!pSha || !wSha) throw new Error('점검 프로그램 파일을 읽지 못했습니다');
  return `#!/bin/sh
# 서버 집중 모니터링 — 디스크 점검(배드 섹터 점검 프로그램) 제거 파일 · 포탈이 대상 서버에서 root 로 한 번 돌린다(v3.82.0)
# 지우는 것: ${SUDOERS_PATH}(포탈이 쓴 꼴일 때만) · ${P.wrapper} · ${P.program}(포탈 판본과 같을 때만) · 비게 된 디렉터리
set -u
umask 022
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
${selfTimeoutLines(UNINSTALL_REMOTE_LIMIT_S, 'uninstall')}
if [ "$#" -ne 0 ]; then echo '##DU fail args'; exit 64; fi
if [ "$(id -u)" -ne 0 ]; then echo '##DU fail not-root'; exit 77; fi
trap 'exit 143' TERM INT HUP
${UNINSTALL_FUNCS}
${DA_RMDIR_FUNC}
echo '##DU step sudoers'
da_sudoers ${SUDOERS_PATH} ${P.wrapper}
echo '##DU step files'
da_rm ${P.wrapper} ${wSha}
da_rm ${P.program} ${pSha}
${P.dir && P.dir !== OWN_DIR ? `da_rmdir ${P.dir}` : `da_rmdir_own ${OWN_DIR}`}
echo '##DU ok'
`;
}

/** 사람에게 보일 글을 셸의 작은따옴표 글로(작은따옴표는 '\'' 로) — 안에 디렉터리 경로(검사를 지난 글자)가 들어간다. */
function shq(t) { return `'${String(t).replace(/'/g, "'\\''")}'`; }
