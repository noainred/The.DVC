/**
 * focusmon/bench/bundle.js — 디스크 속도 측정의 **고정된 것들**(설계 docs/design/focus-mon/disk-bench/README.md · 컨펌 2026-12-22).
 *
 *  · 대상 서버에 놓이는 것: 감싸는 실행 파일(wrapper.sh + common.sh) · 자체 프로그램(dvc_disk_bench.py) · 서버 설정 · sudoers 세 줄(quick · read · write).
 *  · 원격 명령은 **상수 다섯**이다(준비 확인 · quick · read · write · 남은 임시 파일 지우기). 사용자 값 · 서버 값이 들어갈 자리가 없다.
 *    지우기는 sudoers 를 늘리지 않으려고 write 명령의 표준 입력에 고정 낱말 clean 을 준다(사용자 결정 2026-12-22).
 *  · 쓰기 자리 · 뺄 디스크 · 파일 크기는 서버의 root 소유 설정 파일에만 있다 — 포탈은 보내지 않고 읽어서 보여 주기만 한다.
 *  · 한도(바쁨 문턱 · 실행 시한)는 실행 파일 안의 상수가 원본이고 여기서는 그 글에서 읽는다(화면 · 실행 파일이 다른 숫자를 말하지 않게).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ACCT_RE, selfTimeoutLines, INSTALL_REMOTE_LIMIT_S } from '../audit/bundle.js';

export const WRAPPER_PATH = '/usr/local/sbin/dvc-disk-bench';
export const PROGRAM_PATH = '/usr/local/libexec/dvc/dvc_disk_bench.py';
export const CONF_PATH = '/etc/dvc/disk-bench.conf';
export const SUDOERS_PATH = '/etc/sudoers.d/dvc-disk-bench';
export const PROFILES = Object.freeze(['quick', 'read', 'write']);
/** 준비 판정이 보는 폴더 — 있으면 root 소유 · 쓰기 금지(need 는 있어야 한다). */
export const DIRS = Object.freeze({ all: Object.freeze(['/usr/local/libexec/dvc', '/usr/local/libexec', '/usr/local/sbin', '/usr/local']), need: Object.freeze(['/usr/local/libexec/dvc', '/usr/local/sbin']) });

const read = (name) => fs.readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8');
const sha256 = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
let _files = null;
function files() {
  if (_files) return _files;
  const common = read('common.sh');
  const join = (name) => { const t = read(name); const i = t.indexOf('#@@COMMON@@\n'); if (i < 0) throw new Error(`${name} 에 공통 조각 자리가 없습니다`); return t.slice(0, i) + common + t.slice(i + '#@@COMMON@@\n'.length); };
  _files = Object.freeze({ wrapper: join('wrapper.sh'), ready: join('ready.sh'), program: read('dvc_disk_bench.py') });
  return _files;
}
export const wrapperText = () => files().wrapper;
export const programText = () => files().program;
export const wrapperSha = () => sha256(files().wrapper);
export const programSha = () => sha256(files().program);
/** 이 노드가 아는 판본(작업에 실어 보낸다 — 중앙 · 엣지 판이 달라도 중앙 기준). */
export const shas = () => ({ wrapper: wrapperSha(), program: programSha() });

const constOf = (name) => { const m = new RegExp(`^${name}=(\\d{1,5})$`, 'm').exec(files().wrapper); if (!m) throw new Error(`실행 파일에 ${name} 이 없습니다`); return Number(m[1]); };
export const busyMax = () => constOf('BUSY_MAX');
export const wrapperLimitS = () => constOf('LIMIT_S');
export const keepFree = () => ({ gb: constOf('KEEP_GB'), pct: constOf('KEEP_PCT') });

/** 원격 명령(상수). 표준 입력은 닫아 준다 — 실행 파일이 첫 줄을 기다리지 않게. */
export const readyCommand = () => files().ready;
export const RUN_COMMANDS = Object.freeze({
  quick: `sudo -n ${WRAPPER_PATH} quick </dev/null`,
  read: `sudo -n ${WRAPPER_PATH} read </dev/null`,
  write: `sudo -n ${WRAPPER_PATH} write </dev/null`,
  clean: `echo clean | sudo -n ${WRAPPER_PATH} write`,
});

/** 시한 — 서버당 15분(접속 · 준비 확인 · 측정 · 치우기 전부). 산수는 시험이 고정한다. */
export const BENCH_DEADLINE_MS = 15 * 60_000;
export const READY_EXEC_MS = 45_000;
export const CHECK_DEADLINE_MS = 90_000;

export const sudoersLines = (acct) => PROFILES.map((p) => `${acct} ALL=(root) NOPASSWD: ${WRAPPER_PATH} ${p}`);
export const CONF_DEFAULT = `# ${CONF_PATH} — 디스크 속도 측정의 서버 설정(root 만 고친다 · 포탈은 읽기만 한다)
# 쓰기 측정을 허용할 자리(공백으로 나눔 · root 소유 폴더). 비우면 쓰기 측정을 하지 않는다. 예: write_dirs = /data /nvme
write_dirs =
# 재지 않을 디스크(공백으로 나눔). 예: skip_devices = sdc
skip_devices =
# 임시 파일 크기(GB · 1 ~ 16)
write_size_gb = 4
`;

/**
 * 설치 파일(root 로 한 번: sh dvc-disk-bench-install.sh <수집 계정>). 자동 설치(audit/install.js)도 같은 파일을 쓴다 — 표지 `##DI` 와 까닭 이름은 디스크 점검 설치와 같다.
 *  · 이미 있는 서버 설정은 **건드리지 않는다**(쓰기 자리는 서버 관리자의 것).
 */
export function installScript() {
  const { wrapper, program } = files();
  const [EW, EP, EC] = ['DVC_DISK_BENCH_WRAPPER_EOF', 'DVC_DISK_BENCH_PROGRAM_EOF', 'DVC_DISK_BENCH_CONF_EOF'];
  if (wrapper.includes(EW) || program.includes(EP) || !wrapper.endsWith('\n') || !program.endsWith('\n')) throw new Error('설치 파일 끝 표지가 내용과 겹치거나 줄 끝이 없습니다');
  return `#!/bin/sh
# 서버 집중 모니터링 — 디스크 속도 측정 설치 파일
# 판본: 실행 파일 ${wrapperSha().slice(0, 12)} · 자체 프로그램 ${programSha().slice(0, 12)}
# 사용법(대상 서버에서 root 로): sh dvc-disk-bench-install.sh <수집 계정>
#   놓는 것: ${WRAPPER_PATH}(0755) · ${PROGRAM_PATH}(0644) · ${CONF_PATH}(0644 — 없을 때만) · ${SUDOERS_PATH}(0440 — 세 줄)
#   지우려면: rm -f ${SUDOERS_PATH} ${WRAPPER_PATH} ${PROGRAM_PATH} ${CONF_PATH}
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
if ! command -v python3 >/dev/null 2>&1 && ! command -v fio >/dev/null 2>&1; then echo '##DI nopy'; echo '주의: fio 도 python3 도 없습니다 — 둘 중 하나가 있어야 잴 수 있습니다(설치는 계속합니다).'; fi
echo '##DI step dir'
for d in /usr/local /usr/local/sbin /usr/local/libexec /usr/local/libexec/dvc /etc /etc/dvc; do
  if [ -L "$d" ]; then echo '##DI fail dir-symlink'; echo "$d 가 심링크입니다 — 설치하지 않습니다."; exit 73; fi
  [ -d "$d" ] || continue
  o=$(stat -c '%u' "$d"); m=$(stat -c '%a' "$d")
  if [ "$o" != 0 ]; then echo '##DI fail dir-owner'; echo "$d 가 root 소유가 아닙니다 — 설치하지 않습니다."; exit 73; fi
  case "$m" in *[2367]?|*[2367]) echo '##DI fail dir-writable'; echo "$d 를 그룹 · 다른 계정이 쓸 수 있습니다(권한 $m) — 설치하지 않습니다."; exit 73 ;; esac
  case "$m" in *[1357]) ;; *) echo '##DI fail dir-traverse'; echo "$d 를 다른 계정이 지나갈 수 없습니다(권한 $m) — 설치하지 않습니다."; exit 73 ;; esac
done
if [ ! -d /etc/sudoers.d ] || ! grep -Eq '^[#@]includedir[[:space:]]+/etc/sudoers.d' /etc/sudoers; then echo '##DI fail no-includedir'; echo '/etc/sudoers 에 includedir /etc/sudoers.d 가 없습니다 — 설치하지 않습니다.'; exit 78; fi
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 143' TERM INT HUP
cat > "$T/wrapper" <<'${EW}'
${wrapper}${EW}
cat > "$T/program" <<'${EP}'
${program}${EP}
cat > "$T/conf" <<'${EC}'
${CONF_DEFAULT}${EC}
echo "${wrapperSha()}  $T/wrapper" | sha256sum -c --quiet - || { echo '##DI fail damaged'; echo '실행 파일이 손상됐습니다 — 설치 파일을 다시 내려받으세요.'; exit 65; }
echo "${programSha()}  $T/program" | sha256sum -c --quiet - || { echo '##DI fail damaged'; echo '자체 프로그램이 손상됐습니다 — 설치 파일을 다시 내려받으세요.'; exit 65; }
printf '%s\\n' '# 서버 집중 모니터링 디스크 속도 측정(포탈 설치 묶음) — 이 실행 파일을 아래 세 낱말로만 허용한다' \\
  'Defaults!${WRAPPER_PATH} !requiretty' \\
${PROFILES.map((p) => `  "$ACCT ALL=(root) NOPASSWD: ${WRAPPER_PATH} ${p}"`).join(' \\\n')} > "$T/sudoers"
visudo -cf "$T/sudoers" >/dev/null || { echo '##DI fail visudo'; echo 'sudoers 검사(visudo)를 통과하지 못했습니다 — 아무것도 바꾸지 않았습니다.'; exit 65; }
for d in /usr/local/libexec/dvc /etc/dvc; do [ -d "$d" ] || install -d -o root -g root -m 0755 "$d"; done
echo '##DI step files'
install -o root -g root -m 0644 "$T/program" ${PROGRAM_PATH}
install -o root -g root -m 0755 "$T/wrapper" ${WRAPPER_PATH}
if [ -e ${CONF_PATH} ] || [ -L ${CONF_PATH} ]; then echo '서버 설정 ${CONF_PATH} 은 이미 있어 그대로 두었습니다.'; else install -o root -g root -m 0644 "$T/conf" ${CONF_PATH}; fi
echo '##DI step sudoers'
install -o root -g root -m 0440 "$T/sudoers" ${SUDOERS_PATH}
echo '##DI ok'
echo "설치했습니다 — 수집 계정 $ACCT. 쓰기 측정을 하려면 ${CONF_PATH} 의 write_dirs 에 허용할 자리를 적으세요."
`;
}
export { ACCT_RE };
