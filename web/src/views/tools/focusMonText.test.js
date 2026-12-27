/**
 * 집중 모니터링(v2.976) 화면 문구 · 차트 좌표 — 순수 함수 회귀.
 *  · 못 읽은 값(null · '' · undefined)은 0 이 아니라 '—'(단위 없음) · 선은 끊는다.
 *  · 서버가 보내는 수집 상태 이름(central/focusMonEdge.js STATES)과 화면 문구(STATE_TEXT)가 1:1.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DASH, STATE_TEXT, STATE_KEYS, pctText, msText, bpsText, bytesText, iostatText, metricValueText, remainText, etText,
  levelOf, awaitLevel, cardBadge, sessionPill, installCommand, shouldStopPolling, IOSTAT_LABEL, SUMMARY_COLS, TABS,
  INSTALL_NOTE, INSTALL_NO_KEY_NOTE, INSTALL_KEY_MAX, installKeyLine, retrySentText, TEST_TEXT,
} from './focusMonText.js';
import { niceMax, yScale, linePath, areaPath, stackedAreas, spreadLabels, heatColor, HEAT_EMPTY, cellShade, seriesMax, indexAt } from './focusMonChart.js';

const SETTINGS = { warnPct: 80, critPct: 90, wAwaitWarnMs: 20 };

describe('수집 상태 이름 — 서버와 1:1', () => {
  it('central/focusMonEdge.js STATES 와 STATE_TEXT 키가 같다', () => {
    const src = fs.readFileSync(new URL('../../../../server/src/central/focusMonEdge.js', import.meta.url), 'utf8');
    const m = src.match(/const STATES = new Set\(\[([^\]]+)\]\)/);
    expect(m).toBeTruthy();
    const server = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    expect([...STATE_KEYS].sort()).toEqual(server);
    for (const k of STATE_KEYS) expect(['ok', 'warn', 'crit', 'off']).toContain(STATE_TEXT[k].tone);
  });
  it('iostat 열 이름 · 요약 열은 서버 IOSTAT_COLS 안에 있다', () => {
    const src = fs.readFileSync(new URL('../../../../server/src/focusmon/rates.js', import.meta.url), 'utf8');
    const m = src.match(/export const IOSTAT_COLS = Object\.freeze\(\[([^\]]+)\]\)/) || src.match(/export const IOSTAT_COLS = \[([^\]]+)\]/);
    expect(m).toBeTruthy();
    const cols = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(cols.length).toBe(13);
    expect(Object.keys(IOSTAT_LABEL).sort()).toEqual([...cols].sort());
    for (const c of SUMMARY_COLS) expect(cols).toContain(c);
  });
});

describe('값 문구 — 못 읽은 값은 0 이 아니다', () => {
  it('null · 빈 문자열 · undefined 는 단위 없이 —', () => {
    for (const v of [null, undefined, '', 'x']) {
      expect(pctText(v)).toBe(DASH); expect(msText(v)).toBe(DASH); expect(bpsText(v)).toBe(DASH);
      expect(bytesText(v)).toBe(DASH); expect(iostatText('wAwait', v)).toBe(DASH); expect(remainText(v)).toBe(DASH); expect(etText(v)).toBe(DASH);
    }
    expect(pctText(0)).toBe('0%');
    expect(iostatText('util', 0)).toBe('0%');
    expect(iostatText('wAwait', 0)).toBe('0.00');
  });
  it('단위 · 자릿수', () => {
    expect(bpsText(8_454_275_262)).toBe('8.5 Gb/s');
    expect(bpsText(299_000_000)).toBe('299 Mb/s');
    expect(bytesText(274_877_906_944)).toBe('256 GB');
    expect(msText(3076.4)).toBe('3,076 ms');
    expect(msText(7.81)).toBe('7.8 ms');
    expect(metricValueText('disk', 'util', 31.2)).toBe('31%');
    expect(metricValueText('net', 'rx', 1e9)).toBe('1.0 Gb/s');
    expect(remainText(14 * 60_000 + 10_000)).toBe('14:10');
    expect(etText(111_600)).toBe('1일 07:00');
    expect(etText(3600)).toBe('01:00:00');
  });
});

describe('판정 · 배지', () => {
  it('임계 — 경계값 포함 · 결측은 판정 없음', () => {
    expect(levelOf(79.9, SETTINGS)).toBe(''); expect(levelOf(80, SETTINGS)).toBe('warn'); expect(levelOf(90, SETTINGS)).toBe('crit');
    expect(levelOf(null, SETTINGS)).toBe(''); expect(levelOf(95, null)).toBe('');
    expect(awaitLevel(20, SETTINGS)).toBe('warn'); expect(awaitLevel(null, SETTINGS)).toBe('');
  });
  it('카드 배지 — 정상 아님 > 지연 > 값 없음 > 응답 없는 디스크 > 가장 높은 지표', () => {
    expect(cardBadge({ status: { state: 'auth' } }, { cpu: 99 }, SETTINGS)).toEqual({ label: '키 로그인 거부', tone: 'warn' });
    expect(cardBadge({ status: { state: 'ok', stale: true } }, { cpu: 99 }, SETTINGS).label).toBe('지연');
    expect(cardBadge({ status: null }, null, SETTINGS)).toEqual({ label: '값 없음', tone: 'off' });
    expect(cardBadge({ status: { state: 'ok' } }, { stuck: true, cpu: 10 }, SETTINGS).tone).toBe('crit');
    expect(cardBadge({ status: { state: 'ok' } }, { cpu: 40, mem: 88, net: 82, disk: 89 }, SETTINGS)).toEqual({ label: '주의 · 디스크', tone: 'warn' });
    expect(cardBadge({ status: { state: 'ok' } }, { cpu: 40, mem: 50 }, SETTINGS)).toBeNull();
  });
  it('수집 알약 · 폴링 중단', () => {
    expect(sessionPill(null, 0).live).toBe(false);
    const p = sessionPill({ mode: 'watch', until: 70_000, targets: [1, 2], interval: 2 }, 10_000);
    expect(p).toMatchObject({ live: true, text: '수집 중', remain: '01:00' });
    expect(shouldStopPolling({ status: 403 })).toBe(true); expect(shouldStopPolling({ status: 404 })).toBe(true);
    expect(shouldStopPolling({ status: 500 })).toBe(false); expect(shouldStopPolling(null)).toBe(false);
  });
  it('탭 키는 주소 조각 — 바꾸지 않는다', () => {
    expect(TABS.map((t) => t.key)).toEqual(['overview', 'compare', 'procs', 'load', 'audit', 'bench', 'alerts', 'targets']); // v3.11.0 디스크 점검 탭 · v3.16.0 알림 탭(옛 키는 그대로)
  });
});

// 이 묶음의 시험은 명령을 실제로 돌린다(시험 하나가 수십 번 — 동기 실행) — 느린 CI 에서도 시한에 걸리지 않게 넉넉히 준다
// (vitest 2 는 동기 시험에 시한을 걸지 못하지만, 그 동작에 기대지 않는다)
describe('설치 명령', { timeout: 180_000 }, () => {
  const PUB = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBFakeFakeFakeFakeFakeFa= dvc-focusmon@node'; // 블롭이 ‘=’ 로 끝나는 키 — 끝의 ‘=’ 만 빠진 경우를 따로 본다(키는 맨 위 KEY= 줄과 글자 그대로 견준다 — 길이 어림이 아니다)
  // ‘=’ 이 없는 둘째 키(ed25519 꼴 — 반증 7회차 B6: 시험 키가 하나뿐이라 ‘키 줄에 = 이 없으면 옵션을 보지 않는다’ 는 변이가 살아남았다)
  const PUB2 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeFakeFakeFakeFakeFakeFakeFakeFakeFakeFak dvc-focusmon@node';
  const BLOB = PUB.split(' ')[1];
  const LINE = `restrict ${PUB}`;

  it('키가 규칙 밖이면 빈 글(명령을 만들지 않는다) · 계정 이름이 셸 안전하지 않으면 예시 계정으로', () => {
    for (const bad of ['', '   ', '\n\n', null, undefined, 'ssh-ed25519 AAAA test', `ssh-dss ${'A'.repeat(60)}`, `sk-ssh-ed25519@openssh.com ${'A'.repeat(60)}`, 'not a key']) expect(installCommand(bad, 'dvcmon'), String(bad)).toBe('');
    const c = installCommand(PUB, 'a;rm -rf /');
    expect(c).not.toMatch(/rm -rf/);
    expect(c).toMatch(/^U=dvcmon$/m);
    expect(c).toMatch(/useradd -m "\$U"/);
    expect(installCommand(PUB, 'svc.mon')).toMatch(/^U=svc\.mon$/m);
    // U= 줄은 따옴표 없이 실린다 — 셸에 뜻이 있는 글자는 하나도 받지 않는다(반증 6-4: 규칙에 $ 를 더한 변이가 살아남았다 — 반례가 ‘;’ 하나뿐이었다). 서버 등록부 규칙과의 대조는 server/test/focusMonLogin31221
    const uLine = (name) => installCommand(PUB, name).split('\n')[3];
    for (const bad of ['a$b', '$(id)', 'a`id`', "a'b", 'a"b', 'a b', 'a\tb', 'a\nb', 'a\\b', 'a|b', 'a&b', 'a>b', 'a<b', 'a*', 'a?', 'a[b]', '~a', 'a#b', 'a!b', 'a=b', 'a/b', 'a:b', 'a,b', 'a(b)', 'a{b}', 'a%b', 'a@b', 'a+b',
      '-a', '.a', '1a', '가나', '', ' ', 'a'.repeat(33), 'dvcmon\n', null, undefined, 7, {}, ['a']]) expect(uLine(bad), JSON.stringify(bad)).toBe('U=dvcmon');
    for (const good of ['_svc', 'a', 'A1', 'a.b-c_d', 'svc-mon', 'a'.repeat(32), 'sbpadmin']) expect(uLine(good), good).toBe(`U=${good}`);
    // 인쇄되는 ASCII 를 하나씩 — 받는 글자는 영문 · 숫자 · _ . - 뿐이다
    const okCh = [];
    for (let ch = 0x20; ch < 0x7f; ch += 1) { const s1 = String.fromCharCode(ch); if (uLine(`a${s1}b`) === `U=a${s1}b`) okCh.push(s1); else expect(uLine(`a${s1}b`), s1).toBe('U=dvcmon'); }
    expect(okCh.join('')).toBe('-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz');
  });

  it('키 줄(installKeyLine) — 종류 · 블롭 · 고른 글자의 주석만 · 첫 줄만 · 길면 만들지 않는다', () => {
    expect(installKeyLine(PUB)).toBe(LINE);
    expect(installKeyLine(`  ${PUB}  \n`)).toBe(LINE);
    expect(installKeyLine(`ssh-ed25519 ${BLOB}`)).toBe(`restrict ssh-ed25519 ${BLOB} dvc-focusmon`);
    // 주석의 공백 · 따옴표 · $ · 백틱 · ! 은 ‘-’ 로(명령 글에 들어가지 않는다) — 서버 pubKeyForLine 과 같은 글자(server/test/focusMonLogin31221 이 대조)
    expect(installKeyLine(`ssh-ed25519 ${BLOB} it's "my key" $(id) \`id\` !x`)).toBe(`restrict ssh-ed25519 ${BLOB} it-s--my-key----id---id---x`);
    expect(installKeyLine(`ssh-rsa ${BLOB} "'"`)).toBe(`restrict ssh-rsa ${BLOB} dvc-focusmon`); // 영문 · 숫자가 하나도 안 남으면 기본 표지
    expect(installKeyLine(`${PUB}\nssh-ed25519 ${BLOB} second`)).toBe(LINE);
    expect(installKeyLine(`${PUB}\r\nEOF\r\n`)).toBe(LINE);
    expect(installKeyLine(`ssh-ed25519 ${'A'.repeat(INSTALL_KEY_MAX)}`)).toBe(null); // 자르지 않는다 — 잘린 블롭은 다른 키다
    expect(installKeyLine(`ssh-ed25519 ${'A'.repeat(INSTALL_KEY_MAX - 'ssh-ed25519 '.length)}`)).toBe(`restrict ssh-ed25519 ${'A'.repeat(INSTALL_KEY_MAX - 'ssh-ed25519 '.length)} dvc-focusmon`);
    for (const bad of [null, undefined, '', 7, {}, 'ssh-ed25519', `ssh-ed25519 ${BLOB.slice(0, 39)}`, `ssh-ed25519 ${BLOB}!`, `ecdsa-sha2-nistp999 ${BLOB}`]) expect(installKeyLine(bad), String(bad)).toBe(null);
  });

  /*
   * v3.122.1(사용자 보고 2026-12-23 '로그인이 안 돼'): 예전 시험은 글자 모양만 봤다 — 명령을 한 번도 돌려 보지 않아
   * '계정 이름과 같은 그룹이 있다' 는 가정(install -g u · chown u:u)이 v2.976 부터 그대로 나갔다. 이제 **실제로 실행**한다:
   * 계정 · 권한을 다루는 명령(id · useradd · usermod · chage · getent · stat 의 소유 · chown · runuser)만 PATH 앞의 가짜로 두고, 나머지(sh · cat · mkdir · chmod · grep · tail · cut)는 진짜다.
   * 가짜 runuser 는 계정만 바꾸지 않고 뒤의 명령을 그대로 돌린다 — 파일은 임시 폴더 안의 가짜 홈에 실제로 써진다(심링크 · 권한 판정도 진짜 파일로).
   * 가짜가 못 보는 것(진짜 uid · 다른 계정의 쓰기 거부 · sshd)은 실제 계정 · sshd 로 따로 확인했다 — docs/rules/focusmon.md ‘v3.122.1’.
   */
  const STUBS = {
    id: 'u=""; f=""\nfor a in "$@"; do case "$a" in -u|-g) f=$a;; *) u=$a;; esac; done\nif [ -z "$u" ]; then if [ -e "$SB/notroot" ]; then echo 1000; else echo 0; fi; exit 0; fi\n[ -e "$SB/users/$u" ] || exit 1\ncase "$f" in -u) echo 1000;; -g) echo 1001;; esac',
    useradd: 'echo "useradd $*" >> "$SB/calls"\nif [ -e "$SB/fail-useradd" ]; then echo "useradd: group exists" >&2; exit 9; fi\nfor a in "$@"; do last=$a; done\n: > "$SB/users/$last"; mkdir -p "$SB/home/$last"\nif [ -e "$SB/shadow-on" ]; then mkdir -p "$SB/shadow"; printf "%s" "!!" > "$SB/shadow/$last"; fi\nif [ -e "$SB/fail-useradd-late" ]; then echo "useradd: cannot open /etc/group" >&2; exit 10; fi',
    usermod: 'echo "usermod $*" >> "$SB/calls"\nif [ -e "$SB/fail-usermod" ]; then echo "usermod: cannot lock /etc/passwd" >&2; exit 1; fi\nif [ -e "$SB/shadow-on" ] && [ "$1" = -p ]; then printf "%s" "$2" > "$SB/shadow/$3"; fi',
    chage: 'echo "chage $*" >> "$SB/calls"\nif [ -e "$SB/fail-chage" ]; then echo "chage: command not found" >&2; exit 127; fi',
    getent: 'if [ "$1" = shadow ]; then [ -e "$SB/shadow/$2" ] || exit 2; f=$(cat "$SB/shadow/$2"); case "$f" in *:*) echo "$2:$f";; *) echo "$2:$f:19000:0:99999:7:::";; esac; exit 0; fi\n[ "$1" = passwd ] && [ -e "$SB/users/$2" ] || exit 2\necho "$2:x:1000:1001::$SB/home/$2:/bin/bash"',
    // 소유(%u)만 가짜 — $SB/rootowned 에 적힌 경로는 0(root) · $SB/otherowned 는 제3자(2000) · 나머지는 그 계정(1000). 권한 글자(%A)와 그 밖의 꼴은 진짜 stat(-L 이면 심링크를 따라간다)
    stat: 'L=""; if [ "$1" = -L ]; then L=-L; shift; fi\nfmt=$2; p=$3\nreal() { PATH=${PATH#*:} stat $L "$@"; }\nrg() { PATH=${PATH#*:} GREP_OPTIONS= grep "$@"; }\nown=1000; if rg -qxF -- "$p" "$SB/rootowned" 2>/dev/null; then own=0; fi\nif rg -qxF -- "$p" "$SB/otherowned" 2>/dev/null; then own=2000; fi\ncase "$fmt" in %u) echo "$own";; %u%A) echo "$own$(real -c %A "$p")";; *) real -c "$fmt" "$p";; esac',
    chown: 'echo "chown $*" >> "$SB/calls"',
    runuser: 'echo "runuser $1 $2 $3" >> "$SB/calls"\nif [ -e "$SB/fail-runuser" ]; then exit 1; fi\nshift 3\nexec "$@"',
  };
  function sandbox({ users = [], homes = users } = {}) {
    const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-install-'));
    fs.mkdirSync(path.join(sb, 'bin')); fs.mkdirSync(path.join(sb, 'users')); fs.mkdirSync(path.join(sb, 'home'));
    // 가짜 도구는 **자기 자리**에서 SB 를 안다 — 7판의 안쪽은 빈 환경(env -i)에서 돌아 환경 변수가 닿지 않는다(PATH 만 넘어온다)
    for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(sb, 'bin', name), `#!/bin/sh\nSB=\${0%/bin/*}\n${body}\n`, { mode: 0o755 });
    for (const u of users) fs.writeFileSync(path.join(sb, 'users', u), '');
    for (const u of homes) { fs.mkdirSync(path.join(sb, 'home', u)); fs.chmodSync(path.join(sb, 'home', u), 0o755); }
    const run = (user, { shell = 'sh', pub = PUB, pre = '', edit = (c) => c, env = {} } = {}) => {
      const r = spawnSync(shell, ['-s'], { input: `${pre ? `${pre}\n` : ''}${edit(installCommand(pub, user))}\n`, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...env, SB: sb, PATH: `${path.join(sb, 'bin')}:${process.env.PATH}` } });
      return { code: r.status, out: `${r.stdout}${r.stderr}`, lines: `${r.stdout}${r.stderr}`.split('\n').filter(Boolean), so: r.stdout.split('\n').filter(Boolean) };
    };
    const calls = () => (fs.existsSync(path.join(sb, 'calls')) ? fs.readFileSync(path.join(sb, 'calls'), 'utf8').split('\n').filter(Boolean) : []);
    const home = (u) => path.join(sb, 'home', u);
    const keyFile = (u) => path.join(sb, 'home', u, '.ssh', 'authorized_keys');
    const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
    const rootOwned = (...ps) => fs.appendFileSync(path.join(sb, 'rootowned'), ps.map((x) => `${x}\n`).join(''));
    const otherOwned = (...ps) => fs.appendFileSync(path.join(sb, 'otherowned'), ps.map((x) => `${x}\n`).join(''));
    // 그 계정이 권한을 바꿀 수 없는 디렉터리 · 파일(남의 것)을 가짜 chmod 로 만든다 — 진짜 chmod 처럼 오류 줄을 내고 실패한다
    const noChmod = () => fs.writeFileSync(path.join(sb, 'bin', 'chmod'), '#!/bin/sh\necho "chmod: changing permissions: Operation not permitted" >&2\nexit 1\n', { mode: 0o755 });
    // /etc/shadow 의 비밀번호 칸(8판 — 잠긴 계정 알림). 적어 두지 않은 계정은 getent shadow 가 실패한다(shadow 를 쓰지 않는 서버 · LDAP 계정과 같은 길)
    //   9판: 쌍점이 든 글이면 둘째 칸부터의 온 줄이다(바꾼 날 · 최대 사용 기간 · 만료일 칸까지 정한다)
    const shadow = (u, field) => { fs.mkdirSync(path.join(sb, 'shadow'), { recursive: true }); fs.writeFileSync(path.join(sb, 'shadow', u), field); };
    // 9판: 가짜 date — 몸통(sh 글)을 준다. 만료 · 사용 기간 판정을 진짜 시각에 기대지 않고 고정한다
    const date = (body) => fs.writeFileSync(path.join(sb, 'bin', 'date'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return { sb, run, calls, home, keyFile, mode, rootOwned, otherOwned, noChmod, shadow, date, done: () => fs.rmSync(sb, { recursive: true, force: true }) };
  }
  const shells = ['sh', ...(spawnSync('bash', ['-c', 'exit 0']).status === 0 ? ['bash'] : [])];
  const posix = process.platform !== 'win32';
  const nonRoot = typeof process.getuid === 'function' && process.getuid() !== 0;
  const [TYPE] = PUB.split(' ');
  const NOTE = 'NOTE: this key is already in authorized_keys - nothing added';
  const NOTE_OTHER = 'NOTE: this key is already in authorized_keys with other options or comment - left as is (if the test from the portal fails, check the options on that line)';
  // 넣은 **뒤에** 알린다(반증 5-3 — 예전: ‘adding a clean line’ 이라고 한 뒤 쓰지 못하고 FAIL 로 끝난 경우가 있었다)
  const NOTE_JOINED = 'NOTE: authorized_keys had this key on a line sshd may not read as this key (joined to another line, tabs, broken options?) - added a clean line, check the old one';
  const NOTE_NUL = 'NOTE: authorized_keys has NUL bytes (damaged or UTF-16 file?) - added the key after an empty line, check the other lines';
  const notOwned = (p, u) => `FAIL: ${p} is not owned by ${u} - if it is a leftover: runuser -u ${u} -- mv ${p} ${p}.bak and run this again; if root manages it on purpose: add the key line by hand`;
  const noMode = (f, u) => `FAIL: ${u} could not set the mode of ${path.dirname(f)} or ${f} - read-only or immutable (lsattr)?`;
  const noRun = (u, code) => `FAIL: the key step did not run as ${u} (exit code ${code}) - check runuser and /bin/sh on this server`;
  const BAD_KEY = 'FAIL: the key line of this command is not: [options] type key comment (was it edited? no spaces inside options) - copy the command again';
  // 7판(반증 6회차): 키 줄의 키가 맨 위 KEY= 줄과 다르다(붙여 넣다 손상) · 키 줄에 덧붙인 옵션을 판정할 수 없다 — 둘 다 그 계정 쪽에서 무엇도 바꾸기 전에 멈춘다
  const KEY_MISMATCH = 'FAIL: the key line of this command does not hold the key this command was made for (the KEY= line at the top) - damaged when pasted? copy the command again';
  const badOpts = (shown) => `FAIL: the key line of this command has options this command cannot check (${shown}) - a typo, or from= or command= twice? write them like from="10.0.0.1,10.0.0.2",restrict (values in double quotes, a comma between options, no spaces); for an option only some sshd versions accept (expiry-time, permitlisten ...) add the key line by hand`;
  // 심링크 너머는 읽지도 않는다 — 그래서 ‘이미 있을 수도 있다’ 를 글에 적는다(반증 5-3 — 예전 글: add the key by hand. 키가 이미 있고 로그인이 되는 서버에서도 그렇게 말했다)
  const linkDir = (s) => `FAIL: ${s} is a symlink or not a directory - not handled by this command: add the key line by hand (if it is not there already)`;
  const linkFile = (s) => `FAIL: ${s}/authorized_keys is a symlink or not a plain file - not handled by this command: add the key line by hand (if it is not there already)`;
  const noWrite = (f, u) => `FAIL: ${u} could not write ${f} - read-only or immutable file (lsattr), or the disk is full`;
  const lastNul = (f) => `FAIL: the last line of ${f} has NUL bytes after text and no line end - an old sshd (up to 7.7) reads such a line only while it is the last one, so a key on it would stop working once a line is added. Decide by hand: if no key on that line is still wanted, delete the line; if one is, replace the whole line with that key entry alone (its options if it has any, type, key, comment), with no NUL bytes and with a line end. Adding only a line end, or the key again on a new line below, is not enough while the NUL bytes stay. Then run this again`;
  const NO_AWK = 'FAIL: awk is missing on this server - add the key line by hand';
  const cannotCheck = (opts) => `FAIL: authorized_keys already has this key with options this command cannot check (${opts}) - a typo, a repeated option, a cert-authority line, or an option not every sshd accepts (principals, expiry-time ...): if the test from the portal logs in, leave it as is; else correct that line, or add the key line by hand`;
  // 8판(반증 7회차): 다른 옵션이 붙은 이 키의 줄이 ‘일부 sshd 만 읽는 꼴’ 로 있으면 옆에 넣지 않는다(탭 · 공백 둘 · 종류 이름의 별칭 · NUL 주변 · 16KB 이상)
  // 9판(반증 8회차): 키 글자 사이에 탭 · CR · VT · FF 가 낀 줄도 같다(sshd 는 키를 풀 때 공백류를 건너뛴다 — CR · VT · FF 가 낀 줄은 잰 두 판이 모두 읽는다).
  //   글도 ‘not every sshd reads’ 에서 ‘not in the plain form … some sshd may read such a line, and then …’ 으로 — 어느 판도 읽지 않는 줄(종류 이름 오타 — 반증 8-1)에서도 틀리지 않게
  const notEvery = (opts) => `FAIL: authorized_keys already has this key with other options (${opts}), on a line that is not in the plain form (a tab or two spaces between the fields, another name for the key type, a tab or control character inside the key, NUL bytes or a very long line?) - some sshd may read such a line, and then a new line next to it would lift those options, so nothing is added: if the test from the portal logs in, leave it as is; else correct that line (one space between options, type and key), or add the key line by hand`;
  // 8판: 키 줄에 값이 있는 옵션을 덧붙였으면 — 값(from= 의 주소 등)은 보지 않았다고 넣은 뒤에 알린다
  const NOTE_VALUES = 'NOTE: the option values of the key line (from= ...) are not checked by this command - if the test from the portal fails, check them';
  // 8판: 잠긴 계정(비밀번호 칸이 ! 로 시작) — UsePAM no 인 sshd 는 키 로그인도 거부한다(실제 sshd 9.6 · 7.4 로 확인). 있는 계정은 바꾸지 않고 알린다
  // 9판: authorized_keys2 의 다른 옵션 줄 · 만료된 계정 · 사용 기간이 지난(바꿔야 하는) 비밀번호
  const inKeys2 = (opts) => `FAIL: authorized_keys2 has this key with other options (${opts}) - sshd reads that file too unless sshd_config names only authorized_keys, and then a new line in authorized_keys would lift those options, so nothing is added: if the test from the portal logs in, leave it as is; else correct or remove that line, or add the key line by hand`;
  const expNote = (u) => `NOTE: the account ${u} is expired (/etc/shadow) - sshd refuses its logins (an sshd with UsePAM no from the day after the expiry date): if the test from the portal fails, run chage -E -1 ${u} (no expiry date)`;
  const ageNote = (u, day) => `NOTE: the password of ${u} is past its maximum age or must be changed (/etc/shadow) - an sshd with UsePAM yes refuses key logins then: if the test from the portal fails, run chage -d ${day} ${u} (marks it as changed today; chage -M 99999 ${u} takes the age limit off)`;
  // 9판(반증 9회차 3-2): 아직 오지 않은 만료일 · 최대 사용 기간도 미리 알린다(3650일 안에 올 때) — 그날부터 같은 까닭으로 거부된다
  const expSoonNote = (u, n) => `NOTE: the account ${u} expires in ${n} day(s) (/etc/shadow) - from that day on sshd refuses its logins (an sshd with UsePAM no from the day after): chage -E -1 ${u} takes the expiry date off`;
  const ageSoonNote = (u, n) => `NOTE: the password of ${u} passes its maximum age in ${n} day(s) (/etc/shadow) - from then on an sshd with UsePAM yes refuses key logins too: chage -M 99999 ${u} takes the age limit off`;
  const lockNote = (u) => `NOTE: the password of ${u} is locked (/etc/shadow) - an sshd with UsePAM no refuses key logins of a locked account too: if the test from the portal fails, run usermod -p '*' ${u} (that also drops a locked password, if there was one)`;
  const NO_USERADD = (u) => `FAIL: useradd could not create ${u} (its message is above) - create the account by hand, then run this again`;
  const strict = (p) => `FAIL: key is in place, but sshd (StrictModes) refuses it while ${p} is `;
  const STRICT_TAIL = ' - it must be owned by ops or root and not writable by group or others';

  it.runIf(posix)('실제 실행 — 이미 있는 계정: 그 계정 권한으로 키를 넣는다 · 계정은 건드리지 않는다 · 끝에 OK', () => {
    for (const shell of shells) {
      const x = sandbox({ users: ['sbpadmin'] });
      try {
        const r = x.run('sbpadmin', { shell });
        expect(r.code, r.out).toBe(0);
        expect(r.lines).toEqual(['OK: key installed for sbpadmin']);
        expect(fs.readFileSync(x.keyFile('sbpadmin'), 'utf8')).toBe(`${LINE}\n`);
        expect(x.mode(x.keyFile('sbpadmin'))).toBe('600'); expect(x.mode(path.dirname(x.keyFile('sbpadmin')))).toBe('700');
        // 있는 계정은 만들지도 · 비밀번호 칸 · 만료도 바꾸지 않는다 · root 는 chown 하지 않는다 · 쓰기는 runuser 로(그 계정 권한)
        expect(x.calls()).toEqual(['runuser -u sbpadmin --']);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 없는 계정: 만들고 · 비밀번호 칸은 * · 만료를 푼 뒤 키를 넣는다', () => {
    const x = sandbox();
    try {
      const r = x.run('dvcmon');
      expect(r.code, r.out).toBe(0);
      expect(r.lines.at(-1)).toBe('OK: key installed for dvcmon');
      expect(x.calls()).toEqual(['useradd -m dvcmon', 'usermod -p * dvcmon', 'chage -M 99999 -E -1 -I -1 dvcmon', 'runuser -u dvcmon --']);
      expect(fs.readFileSync(x.keyFile('dvcmon'), 'utf8')).toBe(`${LINE}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 새 계정의 usermod -p · chage 가 실패해도 멈추지 않는다: WARN 한 줄을 남기고 키를 넣는다(반증 6-4 — 예전 시험은 이 둘이 실패하는 경우를 돌려 보지 않았다)', () => {
    // set -e 아래라 ‘|| echo WARN’ 이 없으면 여기서 끊겨 계정만 생기고 키가 없다(chage 가 없는 최소 설치 · 잠긴 /etc/passwd)
    for (const [fails, warns] of [[['usermod'], ['WARN: usermod -p failed']], [['chage'], ['WARN: chage failed']], [['usermod', 'chage'], ['WARN: usermod -p failed', 'WARN: chage failed']]]) {
      const x = sandbox();
      try {
        for (const f of fails) fs.writeFileSync(path.join(x.sb, `fail-${f}`), '');
        const r = x.run('dvcmon');
        expect(r.code, r.out).toBe(0); expect(r.so, fails.join('+')).toEqual([...warns, 'OK: key installed for dvcmon']);
        expect(x.calls()).toEqual(['useradd -m dvcmon', 'usermod -p * dvcmon', 'chage -M 99999 -E -1 -I -1 dvcmon', 'runuser -u dvcmon --']);
        expect(fs.readFileSync(x.keyFile('dvcmon'), 'utf8')).toBe(`${LINE}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 기존 키 파일이 줄바꿈 없이 끝나도 앞 키와 붙지 않는다 · 두 번 돌리면 더 넣지 않는다(NOTE)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops')), { mode: 0o755 });
      fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 AAAAexisting someone@pc'); // 끝에 줄바꿈 없음
      const r1 = x.run('ops');
      expect(r1.code, r1.out).toBe(0); expect(r1.out).not.toContain('NOTE:');
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`ssh-ed25519 AAAAexisting someone@pc\n${LINE}\n`);
      expect(x.mode(path.dirname(x.keyFile('ops')))).toBe('700');
      // 예전: 돌릴 때마다 같은 줄이 하나씩 늘었다(반증 1-5)
      const r2 = x.run('ops');
      expect(r2.code, r2.out).toBe(0);
      expect(r2.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`ssh-ed25519 AAAAexisting someone@pc\n${LINE}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 같은 키가 서버가 읽는 자리에 다른 옵션 · 주석으로 있으면 그대로 둔다(제한 없는 줄을 옆에 더 넣지 않는다) · 주석 처리된 줄은 없는 것으로 본다', () => {
    // 접속 자동 준비가 주소 제한으로 넣어 둔 줄 — 손 명령이 제한 없는 줄을 더하면 제한이 무의미해진다(반증 1-5).
    // ‘서버가 읽는 자리’ = 줄 맨 앞, 또는 옵션 한 덩이 바로 뒤(따옴표 안의 공백 · \" 는 옵션의 일부 — sshd 와 같은 읽기)
    //   종류와 블롭 사이는 **공백 한 칸**, 블롭 뒤는 공백이나 줄 끝 — OpenSSH 7.6 까지의 읽기(RHEL 7.8 = 7.4 · 반증 4-1). 옵션 뒤의 탭 · 줄 앞 공백 · 줄 끝 CR 은 7.4 도 읽는다
    for (const prepped of [
      `restrict,from="10.20.30.40" ${PUB}\n`,
      `from="10.0.0.1, 10.0.0.2",restrict ${PUB}\n`,
      `command="echo \\"hi there\\"",no-pty ${PUB}\n`,
      `environment="A=\\"b c\\"",restrict ${PUB}\n`,
      // sshd 는 옵션 이름의 대소문자를 가리지 않고, 쉼표 사이가 비어도 받는다(실제 sshd 7.4 · 9.6 로 확인)
      `RESTRICT ${PUB}\n`, `no-X11-forwarding,No-Pty,port-forwarding ${PUB}\n`, `restrict, ${PUB}\n`, `,restrict ${PUB}\n`, `restrict,,no-pty ${PUB}\n`,
      // 7.4 부터 9.x 까지 모든 sshd 가 아는 옵션 · 여러 번 와도 되는 옵션(실제 sshd 두 판으로 확인 — environment · permitopen · tunnel · 꼬리표 옵션)
      `tunnel="1",agent-forwarding,user-rc ${PUB}\n`, `environment="A=b",ENVIRONMENT="B=c",permitopen="h:1",permitopen="h:2" ${PUB}\n`, `tunnel="1",tunnel="2",restrict,restrict,no-pty,pty ${PUB}\n`,
      `command="true",from="127.0.0.1",environment="A=b",permitopen="h:1",tunnel="1" ${PUB}\n`, `command="" ${PUB}\n`,
      // ‘한 번만’ 은 옵션 덩이(첫 낱말) 안에서만 센다 — 주석에 from= · command= 가 여러 번 있어도 옵션이 아니다
      `from="10.0.0.1",command="x" ${TYPE} ${BLOB} from=a,from=b command=x,command=y\n`, `${TYPE} ${BLOB} from=a,from=b,command=x,command=y\n`,
      // 판정할 수 없는 줄이 같이 있어도, 읽는 줄이 하나 있으면 ‘있음’ 이다
      `restict ${PUB}\nfrom="10.0.0.1" ${PUB}\n`,
      `${TYPE} ${BLOB} other-comment\n`,
      `${TYPE} ${BLOB}\n`,
      `  \trestrict\t${TYPE} ${BLOB} c\n`,
      `${TYPE} ${BLOB} \n`,
      `${TYPE} ${BLOB}\t\n`,
      `restrict ${TYPE} ${BLOB}\r\n`,
      `${LINE}\r\n`,
      `ssh-ed25519 AAAAother someone@pc\n# note\nrestrict,from="10.20.30.40" ${PUB}\nssh-rsa AAAAthird x\n`,
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), prepped);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, JSON.stringify(prepped)).toEqual([NOTE_OTHER, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(prepped);
      } finally { x.done(); }
    }
    // 블롭이 더 길거나(앞부분만 같다) 종류가 다른 줄은 이 키가 아니다 — 넣는다(같은 글자가 다른 자리에 있어 알림은 나온다)
    for (const other of [`${TYPE} ${BLOB}XYZ other\n`, `ssh-rsa ${BLOB} other\n`, `${TYPE}x ${BLOB} other\n`]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), other);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, other).toEqual([NOTE_JOINED, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${other}${LINE}\n`);
      } finally { x.done(); }
    }
    const x = sandbox({ users: ['ops'] });
    try {
      const off = `# ${LINE}\n  #${LINE}\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), off);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.out).not.toContain('NOTE:');
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${off}${LINE}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 같은 키가 **판정할 수 없는 옵션**(오타 · cert-authority · 모르는 옵션)으로 있으면 넣지도 OK 라고 하지도 않는다: 그 옵션을 알리고 멈춘다(반증 5-5 — 예전: ‘left as is’ + OK 인데 서버는 그 줄을 거부했다)', () => {
    // 옵션 글자로만 된 덩이인데 sshd 가 아는 옵션이 아니다 — 오타면 서버가 그 줄을 버리고(옆에 온전한 줄을 넣으면 로그인은 되지만 그 줄의 의도 — 주소 제한 등 — 를 넘어선다),
    //   이 명령이 모르는 새 옵션이면 살아 있는 제한이다. 어느 쪽인지 알 수 없으니 넣지 않고(제한을 풀지 않는다) OK 라고도 하지 않는다 — 사람이 그 줄을 고친다
    for (const [line, shown] of [
      [`restict ${PUB}`, 'restict'], // 오타 — sshd: Bad options
      [`cert-authority ${PUB}`, 'cert-authority'], // 이 키를 CA 로 등록한 줄 — 그 키 자체로는 로그인되지 않는다
      [`no-restrict ${PUB}`, 'no-restrict'],
      [`x=y,restrict ${PUB}`, 'x=y,restrict'],
      [`from= ${PUB}`, 'from='], // 따옴표 없는 값
      [`from=10.0.0.1 ${PUB}`.replace('10.0.0.1', '10'), 'from=10'],
      [`from="127.0.0.1"x ${PUB}`, 'from=""x'], // 닫는 따옴표 뒤의 군글자(따옴표 값은 "" 로 줄여 보인다)
      [`x="a b" ${PUB}`, 'x=""'],
      [`restrict,command ${PUB}`, 'restrict,command'], // 값이 있어야 하는 옵션에 값이 없다
      // principals= 는 CA 줄의 옵션이다 — 보통 키 줄에 있으면 새 sshd 는 거부한다(실제 sshd 로 확인: 9.6 거부 · 7.4 는 받는다 — 판마다 달라 ‘있음’ 이라고 하지 않는다)
      [`principals="a,b",restrict ${PUB}`, 'principals="",restrict'],
      // 옵션 자리에 키 종류 낱말이 한 번 더 — 종류 이름으로 시작한다고 ‘옵션 없는 줄’ 로 읽지 않는다(실제 sshd 두 판 모두 거부)
      [`${TYPE} ${PUB}`, TYPE],
      // command= · from= 이 두 번 — 새 sshd 는 거부한다(실제 sshd: 9.6 거부 · 7.4 는 받는다). 대소문자가 달라도 · 사이에 다른 옵션이 있어도 같다
      [`from="127.0.0.1",from="127.0.0.1" ${PUB}`, 'from="",from=""'],
      [`from="127.0.0.1",restrict,FROM="10.0.0.1" ${PUB}`, 'from="",restrict,FROM=""'],
      [`command="a",no-pty,,Command="b c" ${PUB}`, 'command="",no-pty,,Command=""'],
      // 새 판에만 있는 옵션 — 7.4 는 그 줄을 거부한다(실제 sshd: 7.4 거부 · 9.6 은 받는다). 판마다 달라 ‘있음’ 이라고 하지 않는다
      [`expiry-time="20300101",restrict ${PUB}`, 'expiry-time="",restrict'],
      [`permitlisten="8080",permitopen="h:1" ${PUB}`, 'permitlisten="",permitopen=""'],
      [`verify-required ${PUB}`, 'verify-required'], [`restrict,no-touch-required ${PUB}`, 'restrict,no-touch-required'],
      // 알림에 싣는 옵션 덩이는 80자까지
      [`${'no-pty,'.repeat(40)}x ${PUB}`, 'no-pty,'.repeat(40).slice(0, 80)],
    ]) {
      for (const pre of ['', '# c\nssh-rsa AAAAother o@o\n']) {
        const x = sandbox({ users: ['ops'] });
        try {
          const before = `${pre}${line}\n`;
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
          for (let i = 0; i < 2; i++) {
            const r = x.run('ops');
            expect(r.code, line).not.toBe(0); expect(r.lines, line).toEqual([cannotCheck(shown)]);
            expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), line).toBe(before);
          }
        } finally { x.done(); }
      }
    }
    // 같은 줄(통째로 같은 줄)이 따로 있으면 그것으로 ‘이미 있음’ — 판정할 수 없는 줄은 따지지 않는다
    const x = sandbox({ users: ['ops'] });
    try {
      const before = `restict ${PUB}\n${LINE}\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(before);
    } finally { x.done(); }
    { // 판정할 수 없는 줄이 둘이면 첫 줄의 옵션 하나만 알린다(FAIL 은 한 줄)
      const x = sandbox({ users: ['ops'] });
      try {
        const before = `restict ${PUB}\nx=y ${PUB}\n`;
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code).not.toBe(0); expect(r.lines).toEqual([cannotCheck('restict')]); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(before);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — OpenSSH 7.4(RHEL 7.8)가 읽지 못하는 꼴의 같은 키는 ‘이미 있음’ 이 아니다: 탭 · 공백 둘 · 깨진 옵션 · BOM(반증 4-1 — 예전: NOTE + OK 인데 7.4 는 로그인 거부)', () => {
    const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
    for (const before of [
      Buffer.from(`restrict ${TYPE}\t${BLOB} c\n`), // 종류와 블롭 사이가 탭(7.6 까지: 구분은 공백 한 칸뿐)
      Buffer.from(`restrict ${TYPE}  ${BLOB} c\n`), // 공백 둘
      Buffer.from(`${TYPE} ${BLOB}\tc\n`), // 블롭과 주석 사이가 탭
      Buffer.from(`restrict\t${TYPE}\t${BLOB}\tc\n`), // 표에서 복사해 탭이 낀 줄
      Buffer.concat([BOM, Buffer.from(`${LINE}\n`)]), // 윈도 편집기가 붙인 BOM — 옵션 낱말이 깨진다(모든 판이 거부)
      Buffer.from(`from="127.0.0.1,restrict ${PUB}\n`), // 닫는 따옴표가 빠진 옵션(손 편집 오타)
      Buffer.from(`re.strict ${PUB}\n`), // 옵션 이름에 쓸 수 없는 글자
      // 값 자리(= 바로 뒤)가 아닌 따옴표 — sshd 는 옵션 이름으로 읽다 거부한다(반증 5-5 — 예전: 따옴표 글을 어디서든 통째로 지워 ‘있음’ + OK 라고 했다)
      Buffer.from(`restrict,"x y" ${PUB}\n`),
      Buffer.from(`""${PUB}\n`),
      Buffer.from(`restrict\\" ${PUB}\n`), // 따옴표 밖의 \" — 예전에는 지우고 ‘restrict’ 로 읽었다
      // 진짜 0x02 바이트 — 명령이 값(="…")을 줄여 쓰는 표지와 같다: 표지로 읽으면 ‘from= 뒤에 값이 있다’ 고 본다(따옴표 없는 값 — 모든 판이 거부). 파일의 0x01 · 0x02 는 0x03 으로 옮겨 본다
      Buffer.from(`from=\x02 ${PUB}\n`, 'latin1'), Buffer.from(`restrict\x01 ${PUB}\n`, 'latin1'),
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        const after = Buffer.concat([before, Buffer.from(`${LINE}\n`)]);
        expect(r.code, r.out).toBe(0); expect(r.lines, JSON.stringify(before.toString('latin1'))).toEqual([NOTE_JOINED, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), before.toString('latin1')).toBe(true);
        const r2 = x.run('ops');
        expect(r2.code, r2.out).toBe(0); expect(r2.lines).toEqual([NOTE, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), '두 번째에 늘지 않는다').toBe(true);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 서버가 읽지 않는 자리의 같은 키(예전 명령이 앞 줄에 붙여 쓴 줄)는 ‘이미 있음’ 이 아니다: 새 줄을 넣고 알린다(반증 3-1 — 예전: NOTE + OK 인데 로그인은 계속 거부)', () => {
    // 예전 명령(v2.976 ~ v3.123.0)은 줄바꿈 없이 끝나는 키 파일에 그대로 덧붙였다 — 포탈 키가 앞 키의 주석(또는 블롭)에 붙어 sshd 가 키로 읽지 않는다
    for (const before of [
      `ssh-ed25519 AAAAexisting someone@pc${LINE}\n`, // 앞 키에 주석이 있었다
      `ssh-ed25519 AAAAexisting${LINE}\n`, // 주석이 없었다 — 앞 키의 블롭에 붙었다(앞 키도 깨진다 — 그래서 ‘check the old one’)
      `ssh-ed25519 AAAAexisting someone@pc${PUB}\n`, // restrict 없이 붙은 줄
      `ssh-ed25519 AAAAexisting${PUB}\n`, // restrict 없이 · 앞 키에 주석도 없이 붙은 줄 — 이 블롭이 셋째 칸에 온다(둘째 칸은 앞 키의 블롭 + 종류 이름)
      `ssh-rsa AAAAother x y ${PUB}\n`, // 다른 키 줄의 뒤쪽 칸
      `from="10.0.0.1" ssh-rsa AAAAother x ${PUB}\n`, // 옵션 뒤의 다른 키 · 그 뒤 칸
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, JSON.stringify(before)).toEqual([NOTE_JOINED, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
        // 한 번 더 — 이제 온전한 줄이 있다(더 넣지 않는다)
        const r2 = x.run('ops');
        expect(r2.code, r2.out).toBe(0); expect(r2.lines).toEqual([NOTE, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 키 파일은 바이트로 읽는다(LC_ALL=C · grep -a): UTF-8 이 아닌 글자가 섞여도 판정이 같다(반증 3-4 — 예전: 돌릴 때마다 같은 줄이 늘었다)', () => {
    const euckr = Buffer.from([0xbf, 0xee, 0xbf, 0xb5, 0x20, 0xc6, 0xc0]); // EUC-KR 두 낱말(가운데 공백)
    const cases = [
      // 따옴표 안에 UTF-8 이 아닌 바이트와 공백이 든 옵션 — UTF-8 로케일의 sed 는 그 따옴표 글을 못 지워 ‘없는 키’ 로 보고 제한 없는 줄을 더 넣는다
      [Buffer.concat([Buffer.from('command="echo '), euckr, Buffer.from(`",no-pty ${PUB}\n`)]), [NOTE_OTHER], ''],
      // 그런 주석 줄 뒤의 온전한 줄
      [Buffer.concat([Buffer.from('# '), euckr, Buffer.from(`\n${LINE}\n`)]), [NOTE], ''],
    ];
    for (const [before, notes, added] of cases) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops', { env: { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });
        expect(r.code, r.out).toBe(0); expect(r.lines, before.toString('latin1')).toEqual([...notes, 'OK: key installed for ops']);
        const after = Buffer.concat([before, Buffer.from(added)]);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after)).toBe(true);
        const r2 = x.run('ops', { env: { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });
        expect(r2.code, r2.out).toBe(0); expect(fs.readFileSync(x.keyFile('ops')).equals(after), '두 번째에 늘지 않는다').toBe(true);
      } finally { x.done(); }
    }
    // 운영 서버의 보통 꼴 — **LC_ALL 은 환경에 없고** LANG · LC_CTYPE 만 UTF-8 이다(반증 6-4: 위는 LC_ALL 을 환경에 넣어 줘서, 셸 변수로만 C 를 두는 변이 — export 를 뺀 것 — 를 잡지 못했다.
    //   sed · grep 은 자식 프로세스라 환경에 실린 값만 본다). 7판은 안쪽을 빈 환경(env -i … LC_ALL=C)에서 돌려 root 셸의 로케일이 닿지 않는다
    for (const env of [{ LC_ALL: undefined, LANG: 'C.UTF-8' }, { LC_ALL: undefined, LANG: undefined, LC_CTYPE: 'C.UTF-8' }, { LC_ALL: undefined, LANG: 'C.UTF-8', LC_COLLATE: 'C.UTF-8', LC_MESSAGES: 'C.UTF-8' }]) {
      for (const [before, notes, added] of cases) {
        const x = sandbox({ users: ['ops'] });
        try {
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
          const r = x.run('ops', { env });
          expect(r.code, r.out).toBe(0); expect(r.lines, `${JSON.stringify(env)} ${before.toString('latin1')}`).toEqual([...notes, 'OK: key installed for ops']);
          expect(fs.readFileSync(x.keyFile('ops')).equals(Buffer.concat([before, Buffer.from(added)]))).toBe(true);
        } finally { x.done(); }
      }
    }
    // 기본 로케일이 UTF-8 인 libc 흉내 — 빈 환경만으로는 바이트 읽기가 되지 않는 서버가 있다(musl 은 LC_ALL · LC_* · LANG 이 모두 없으면 C.UTF-8 로 본다 — 소스 판독 · 돌려 보지 않음. glibc 는 C).
    //   그래서 env 가 LC_ALL=C 를 **넣는다**: `env -i` 줄에서 LC_ALL=C 를 뺀 변이(V3)가 glibc 에서는 모든 시험을 지나갔다 → sed · grep 을 ‘LC_ALL 이 없으면 C.UTF-8’ 로 감싸서 고정한다
    for (const [before, notes, added] of cases) {
      const x = sandbox({ users: ['ops'] });
      try {
        for (const tool of ['sed', 'grep']) fs.writeFileSync(path.join(x.sb, 'bin', tool), `#!/bin/sh\n[ -n "$LC_ALL" ] || { LC_ALL=C.UTF-8; export LC_ALL; }\nPATH=\${PATH#*:} exec ${tool} "$@"\n`, { mode: 0o755 });
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops', { env: { LC_ALL: undefined, LANG: undefined, LC_CTYPE: undefined } });
        expect(r.code, r.out).toBe(0); expect(r.lines, `기본 로케일 UTF-8 흉내 ${before.toString('latin1')}`).toEqual([...notes, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(Buffer.concat([before, Buffer.from(added)]))).toBe(true);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 판정은 **빈 환경**에서 돈다: root 셸의 GREP_OPTIONS 가 안쪽 grep 에 닿지 않는다(반증 6-2 — grep 2.20 이하 = RHEL 7 에서 --color=always · -n 은 과한 FAIL, -v 는 갈래가 뒤집히고, -m 0 은 같은 줄을 또 넣었다)', () => {
    // 요즘 grep(3.6 이상)은 GREP_OPTIONS 를 읽지 않는다 — 옛 grep 처럼 그 값을 인자 앞에 붙이는 가짜 grep 을 PATH 앞에 둔다(진짜 grep 2.20 은 CentOS 7.8 사용자 공간에서 따로 확인 — docs/rules/focusmon.md ‘7판’)
    const oldGrep = (x) => fs.writeFileSync(path.join(x.sb, 'bin', 'grep'), '#!/bin/sh\no=$GREP_OPTIONS; unset GREP_OPTIONS\nPATH=${PATH#*:} exec grep $o "$@"\n', { mode: 0o755 });
    // 가짜가 정말 옛 grep 처럼 구는지부터 본다(이 확인이 없으면 아래가 헛돈다)
    let x = sandbox();
    try {
      oldGrep(x);
      const count = (opt) => spawnSync(path.join(x.sb, 'bin', 'grep'), ['-c', 'a'], { input: 'a\nb\nc\n', encoding: 'utf8', env: { PATH: `${path.join(x.sb, 'bin')}:${process.env.PATH}`, ...(opt ? { GREP_OPTIONS: opt } : {}) } }).stdout.trim();
      expect(count('')).toBe('1'); expect(count('-v')).toBe('2');
    } finally { x.done(); }
    const OTHER_KEY = 'ssh-ed25519 AAAAexisting someone@pc\n';
    for (const opt of ['--color=always', '-n', '--color=always -n', '-v', '-m 0', '-c', '-o', '-i', '-b', '-H', '-l', '-q', '-x', '-w', '-F', '-E']) {
      for (const [before, want, added] of [
        [`${OTHER_KEY}from="10.0.0.1" ${PUB}\n`, [NOTE_OTHER, 'OK: key installed for ops'], ''], // 다른 옵션으로 있음 → 그대로 둠
        [`${OTHER_KEY}${LINE}\n`, [NOTE, 'OK: key installed for ops'], ''], // 같은 줄이 있음
        [OTHER_KEY, ['OK: key installed for ops'], `${LINE}\n`], // 없음 → 한 줄 넣음
        [`${OTHER_KEY}restict ${PUB}\n`, [cannotCheck('restict')], null], // 판정할 수 없는 옵션 → 멈춤
      ]) {
        x = sandbox({ users: ['ops'] });
        try {
          oldGrep(x);
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
          const r = x.run('ops', { env: { GREP_OPTIONS: opt } });
          expect(r.code === 0, `${opt} · ${before}: ${r.out}`).toBe(added !== null); expect(r.lines, `${opt} · ${before}`).toEqual(want);
          expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), `${opt} · ${before}`).toBe(`${before}${added ?? ''}`);
          if (added !== null) { // 두 번째에도 늘지 않는다(-m 0 은 ‘없다’ 로 읽혀 돌릴 때마다 덧붙였다)
            const r2 = x.run('ops', { env: { GREP_OPTIONS: opt } });
            expect(r2.code, r2.out).toBe(0); expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), `${opt} · 두 번째`).toBe(`${before}${added}`);
          }
        } finally { x.done(); }
      }
    }
  });

  it.runIf(posix)('실제 실행 — NUL 이 든 줄과 그 **다음 줄**의 키는 ‘이미 있음’ 이 아니다(OpenSSH 7.7 까지는 둘 다 버릴 수 있다) · 새 줄은 빈 줄 하나 뒤에 넣는다 · 0x01 은 NUL 이 아니다(실제 7.4 로 확인 — 반증 4-2 후속 · 5-2 · 5-6)', () => {
    // 7.7 까지의 읽기(fgets · 16,384바이트 버퍼): 줄 가운데에 NUL 이 있으면 ‘줄이 너무 길다’ 로 보고 **다음 줄 끝까지** 버린다. 맨 앞이 NUL 인 줄은 보통 그 줄만 건너뛰지만,
    //   버퍼보다 긴 줄이면 뒷부분을 새 줄처럼 읽다 다음 줄을 버리기도 한다 — 그래서 **보수적으로** 센다: ⓐ NUL 이 든 줄 ⓑ 그 바로 다음 줄은 없는 것(읽는 서버에서는 온전한 줄이 하나 더 생길 뿐이다)
    //   ⓒ NUL 이 있는 파일에는 빈 줄을 하나 두고 넣는다(그 빈 줄이 버려지는 ‘다음 줄’ 이 된다). 7.8 부터(getline)는 그 줄만 NUL 에서 끊어 읽는다.
    const cases = [
      // [처음 내용, 알림, 덧붙는 글]
      [`junk\0junk\n${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 가운데 NUL 줄 바로 뒤의 온전한 줄 — 7.4 는 읽지 않는다(실측: 로그인 거부)
      [`# n\0x\n${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 주석 줄이어도 같다(줄을 자르는 단계가 주석 판정보다 먼저)
      [`# n\0x\nssh-ed25519 AAAAexisting someone@pc${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`],
      [`\0\0junk\n${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 맨 앞이 NUL 인 줄 뒤 — 7.4 는 읽지만(짧은 줄) 세지 않는다(보수적 — 줄이 하나 더 생길 뿐)
      [`junk\0junk\n\n${LINE}\n`, [NOTE], ''], // 사이에 줄이 하나 있으면 읽는다(이 명령이 넣는 꼴)
      [`junk\0a\njunk\0b\n${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // NUL 줄 둘 뒤 — 바로 앞 줄이 NUL 줄이다
      [`\0junk\njunk\0b\n${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 맨 앞 NUL 줄 + 가운데 NUL 줄 뒤 — 7.4 는 이 키 줄을 버린다(줄을 둘씩 묶어 버리는 판정은 여기서 ‘있음’ 이라고 했다)
      [`ssh-ed25519 AAAAexisting someone@pc\n\0\0\0\0${LINE}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 예전 명령이 NUL 뒤에 붙여 쓴 줄(반증 4-2)
      [`restrict\0 ${PUB}\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`],
      [`${LINE}\0tail\n`, [NOTE_JOINED, NOTE_NUL], `\n${LINE}\n`], // 키 줄 뒤쪽에 NUL — 7.8 부터는 읽지만 7.7 까지는 버린다
      // 0x01 은 NUL 이 아니다(반증 5-6 — 예전: NUL 을 0x01 로 바꿔 찾아, 0x01 이 든 줄을 NUL 줄로 보고 ‘NUL bytes’ 라고 알렸다)
      [`x\x01y\n${LINE}\n`, [NOTE], ''],
      [`x\x01y\n`, [], `${LINE}\n`],
    ];
    for (const [text, notes, added] of cases) {
      const before = Buffer.from(text, 'latin1');
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops', { env: { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });
        expect(r.code, r.out).toBe(0); expect(r.lines, JSON.stringify(text)).toEqual([...notes, 'OK: key installed for ops']);
        const after = Buffer.concat([before, Buffer.from(added)]);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), JSON.stringify(text)).toBe(true);
        const r2 = x.run('ops', { env: { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });
        expect(r2.code, r2.out).toBe(0); expect(r2.lines, JSON.stringify(text)).toEqual([NOTE, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), '두 번째에 늘지 않는다').toBe(true);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 키 파일의 끝 바이트가 줄바꿈이 아니면(NUL 포함) 줄을 바꾼 뒤에 넣는다(반증 4-2 — 예전: $(tail -c 1) 이 NUL 을 버려 키가 NUL 뒤에 붙었다 · OK 인데 로그인 거부)', () => {
    // 남의 키 줄은 **진짜 길이**로 쓴다(표준 꼴 ed25519 키 줄 = 종류 11 + 공백 + 키 68자 = 80바이트 이상 · Ed25519 의 가장 짧은 꼴은 별칭 72바이트 — 아래 멈추는 행 · 잰 것 가운데 가장 짧은 줄은 퇴화한 DSA 키의 68바이트[7.4 — 반증 2 실측 · 나도 다시 쟀다]) — 14번 글의 가드가 ‘NUL 아닌 바이트 40개 이상 바로 뒤의 NUL’ 을 보기 때문이다
    const BL = `AAAAC3NzaC1lZDI1NTE5AAAAI${'x'.repeat(43)}`; const OTH = `ssh-ed25519 ${BL} someone@pc`;
    expect(BL.length).toBe(68); expect(OTH.length).toBe(91);
    const A72 = `ED25519 AAAAB0VEMjU1MTkAAAAg${'x'.repeat(43)}=`; expect(A72.length).toBe(72);
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${OTH}\n`, 'utf16le')]); // PowerShell 5 의 > 가 남기는 꼴(끝 바이트 00)
    for (const [before, nul] of [
      [Buffer.from(`${OTH}\n\0\0\0\0`), true], // 멀쩡한 줄 + 끝 NUL(전원 장애 뒤 0 으로 채워진 꼬리) — 끝 줄이 NUL 뿐이다
      [Buffer.from('junk\0\0\0\0'), true], // 줄바꿈 없이 NUL 꼬리(키가 아닌 짧은 글) — 7.7 까지는 이 줄 다음 줄을 버린다(빈 줄이 그 자리를 채운다)
      [Buffer.from(`${OTH}\n# AAAA\n\0x AAAA y\0`), true], // 마지막 줄이 NUL 로 시작하고 NUL 앞의 글이 짧다 — 어느 sshd 도 그 줄을 키로 읽지 않는다(막지 않는다)
      [Buffer.alloc(400), true], // 전부 NUL
      [utf16, true],
      [Buffer.from(OTH, 'utf16le'), true], // 줄 끝 없는 UTF-16LE — 글자마다 NUL 이라 NUL 앞의 글이 한 바이트씩이다(막지 않는다 — 실제 7.4 · 7.7 · 9.6: 덧붙인 키가 읽힌다)
      [Buffer.from(OTH), false], // 줄바꿈 없이 끝남
      [Buffer.from(`${OTH}\n`), false], // 보통의 파일 — 빈 줄을 두지 않는다
      [Buffer.alloc(0), false], // 0바이트 파일 — 앞에 빈 줄을 두지 않는다
      [Buffer.from('x\x01y'), false], // 0x01 은 NUL 이 아니다 — 빈 줄을 두지 않는다
      // 14번 글의 문턱 — NUL 바로 앞의 ‘NUL 아닌 바이트’ 가 39개면 넣는다(40개면 멈춘다 — 아래). 로그인이 되는 키 줄은 그보다 길다: 잰 것 가운데 가장 짧은 줄이 68바이트(퇴화한 DSA 키 — 7.4 · 반증 2 실측 · 나도 다시 쟀다 · DSA 는 q 가 160비트보다 작으면 OpenSSL 이 서명을 검증하지 않아 64바이트 아래로는 내려가지 않는다[1.0.2k · 3.0.13 실측]) · Ed25519 는 72바이트(아래 멈추는 행)
      [Buffer.from(`${'k'.repeat(39)}\0junk`), true],
      [Buffer.from(`${'k'.repeat(39)}\0${'k'.repeat(39)}\0\0${'k'.repeat(60)}`), true], // 39 + NUL 이 두 번 · 끝의 긴 글 뒤에는 NUL 이 없다
      [Buffer.from(`${'k'.repeat(200)}\n${'k'.repeat(39)}\0`), true], // 앞줄의 글은 세지 않는다(가드는 마지막 줄만 본다)
      [Buffer.from(`${OTH}\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIcu\0\0\0\0`), true], // 잘린 키 줄(39바이트) + NUL 꼬리 — 실제 세 sshd 로 쟀다(온전한 줄의 키는 그대로 읽힌다)
      // NUL 뒤에 글만 있는 끝 줄(그 글 뒤에는 NUL 이 없다) — 7.7 까지의 sshd 가 조각 뒤에 남은 그 키를 읽고 있어도 줄을 덧붙인 뒤에 계속 읽는다(실제 7.4 · 7.7 로 쟀다 — 12-28)
      [Buffer.from(`\0${'/'.repeat(16382)}${OTH}`, 'latin1'), true],
      [Buffer.from(`\0\0\0\0\0${OTH}`), true],
      // 줄 끝이 있는 줄의 NUL 은 가드 밖이다(7.7 까지는 그 줄을 이미 읽지 않는다) — 가드는 **마지막 줄만** 본다
      [Buffer.from(`${OTH}\0junk\n`), true],
      [Buffer.from(`\0${'/'.repeat(16382)}${OTH}\0junk\n`, 'latin1'), true],
      [Buffer.from(`\0${'/'.repeat(16382)}${OTH}\0junk\nssh-rsa AAAAother o@o`, 'latin1'), true],
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        const fixNl = before.length > 0 && before[before.length - 1] !== 0x0a;
        const after = Buffer.concat([before, Buffer.from(`${fixNl ? '\n' : ''}${nul ? '\n' : ''}${LINE}\n`)]);
        // 셸의 ‘ignored null byte’ 경고 줄도 섞이지 않는다(bash 4.4 이상)
        expect(r.code, r.out).toBe(0); expect(r.lines, before.toString('latin1').slice(0, 60)).toEqual([...(nul ? [NOTE_NUL] : []), 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), before.toString('latin1').slice(0, 60)).toBe(true);
        const r2 = x.run('ops');
        expect(r2.code, r2.out).toBe(0); expect(r2.lines).toEqual([NOTE, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(after), '두 번째에 늘지 않는다').toBe(true);
      } finally { x.done(); }
    }
    // 줄 끝 없는 마지막 줄에 ‘글 + NUL’ 이 있다 — OpenSSH 7.7 까지는 그 줄을 **마지막 줄인 동안만** 첫 NUL 앞까지 읽는다(실제 7.4 · 7.7 로 확인 — 반증 5-4: 예전 판은 뒤에 덧붙여
    //   남의 키가 7.4 에서 로그인되지 않게 만들고 OK 라고 했다). 덧붙이지 않고 멈춘다 — 파일은 그대로 · 같은 키가 그 줄에 있어도 같다(7.4 가 읽는 줄은 그 줄뿐이다)
    //   14번 글: 그 줄에서 무엇이 키로 읽히는지는 **흉내 내지 않는다** — ‘NUL 아닌 바이트 40개 이상 + 바로 뒤 NUL’ 이면 멈춘다(11 ~ 13번 글은 ‘공백 + AAAA’ 꼴을 찾다가 회차마다 놓쳤다)
    for (const before of [
      Buffer.from(`${OTH}\0\0\0\0`),
      Buffer.from(`# c\nssh-rsa AAAAfirst a@b\nfrom="10.0.0.1" ${OTH}\0`),
      Buffer.from(`${LINE}\0\0`),
      // 문턱: NUL 바로 앞이 40바이트 · 첫 NUL 앞은 39 지만 둘째 NUL 앞이 40(줄 어디서든 본다 — sshd 의 조각이 어디서 시작하는지에 기대지 않는다) · 잘린 키 줄 40바이트 + NUL 꼬리
      Buffer.from(`${'k'.repeat(40)}\0junk`),
      Buffer.from(`${'k'.repeat(39)}\0${'k'.repeat(40)}\0`),
      Buffer.from(`${OTH}\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIcut\0\0\0\0`),
      // Ed25519 의 가장 짧은 키 줄(72바이트 — 종류 이름을 별칭 ‘ED25519’ 로 적고 블롭 안쪽 종류도 별칭인 꼴: 7.4 는 그 키로 로그인된다 · 7.7 · 9.6 은 거부 — 실측 12-28) + NUL: 문턱보다 길어 멈춘다
      Buffer.from(`${A72}\0junk`),
      // NUL 바로 앞 40바이트 안에 인쇄 가능한 ASCII 가 아닌 바이트가 있어도 센다(반증 2 · 14번 글 재확인 확정 B — 가드의 ‘NUL 아닌 바이트’ 를 ‘인쇄 가능한 글자’ 나 ‘제어 글자가 아닌 것’ 으로 좁힌 변이가
      //   행동 시험을 모두 통과했고, 그 변이를 넣은 글은 아래 앞의 세 꼴에서 덧붙여 남의 키를 7.4 · 7.7 에서 끊었다 — 실측): 키 줄 끝의 CR + NUL 꼬리(CRLF 로 저장된 파일) · 주석의 8비트 글자 · 주석 끝의 탭 · 0x01 이 낀 40바이트
      Buffer.from(`${OTH}\r\0\0`),
      Buffer.from(`ssh-ed25519 ${BL} caf\xe9 pc\0`, 'latin1'),
      Buffer.from(`${OTH}\t\0`),
      Buffer.from(`${'k'.repeat(20)}\x01${'k'.repeat(19)}\0`),
      // 조각 읽기(12번 글 — 반증 2 확정 1 · 실제 7.4 로 재현): NUL 로 시작하는 16383바이트 조각 뒤에 남은 것이 ‘키 + NUL’ 이다 — 조각 하나 · 앞에 다른 줄 + 조각 둘 · 남은 것이 꼭 16382바이트
      Buffer.from(`\0${'/'.repeat(16382)}${OTH}\0junk`, 'latin1'),
      Buffer.from(`ssh-rsa AAAAfirst a@b\n\0${'/'.repeat(16382)}\0${'x'.repeat(16382)}${OTH}\0\0\0\0`, 'latin1'),
      Buffer.from(`\0${'/'.repeat(16382)}${OTH}\0${'j'.repeat(16382 - OTH.length - 1)}`, 'latin1'),
      // 키 글자 사이의 탭 · CR · VT · FF(13번 글 — 반증 2 확정 A · 실제 7.4 로 재현): 7.6 까지의 sshd 는 종류 뒤 공백 다음부터 다음 공백까지를 키로 읽고 그 안의 네 글자를 건너뛴다
      Buffer.from(`ssh-ed25519 \r${BL} someone@pc\0junk`),
      Buffer.from(`ssh-ed25519 AA\t${BL.slice(2)} someone@pc\0\0`),
      Buffer.from(`ssh-ed25519 \x0b${BL} someone@pc\0`),
      Buffer.from(`from="10.0.0.1" ssh-ed25519 A\x0c${BL.slice(1)} someone@pc\0junk`),
      // 종류와 키 사이가 탭(14번 글 — 반증 2 · 13번 글 재확인 의심 1 · 7.7p1 을 직접 빌드해 쟀다): 7.7 은 종류와 키를 공백 **이나 탭**에서 끊는다. 13번 글은 탭을 지우고 보아
      //   ‘ssh-ed25519AAAA…’ 로 읽고 덧붙였고(알림 + OK) 그 남의 키가 7.7 에서 끊겼다 — 탭 하나 · 탭 둘(주석 없음) · 옵션 뒤도 탭 · 조각 뒤에 남은 꼴
      Buffer.from(`ssh-ed25519\t${BL} someone@pc\0junk`),
      Buffer.from(`ssh-ed25519\t\t${BL}\0`),
      Buffer.from(`from="10.0.0.1"\tssh-ed25519\t${BL} someone@pc\0junk`),
      Buffer.from(`\0${'/'.repeat(16382)}ssh-ed25519\t${BL} someone@pc\0junk`, 'latin1'),
      // 과한 쪽(잃을 키는 없다 — 손상된 파일이라 사람이 보게 한다): 13번 글이 ‘어느 sshd 도 읽지 않는다’ 고 보아 넣던 꼴(남은 것이 16383바이트 — 7.4 도 너무 긴 줄로 버린다) · 키가 아닌 긴 글 + NUL
      Buffer.from(`\0${'/'.repeat(16382)}${OTH}\0${'j'.repeat(16383 - OTH.length - 1)}`, 'latin1'),
      Buffer.from(`\0${'/'.repeat(16381)}\t${OTH}\0${'j'.repeat(16383 - OTH.length - 1)}`, 'latin1'),
      Buffer.from(`# ${'c'.repeat(60)}\0`),
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        for (let i = 0; i < 2; i++) {
          const r = x.run('ops');
          const what = JSON.stringify(before.toString('latin1').slice(-80));
          expect(r.code, what).not.toBe(0); expect(r.lines, what).toEqual([lastNul(x.keyFile('ops'))]);
          expect(fs.readFileSync(x.keyFile('ops')).equals(before), '덧붙이지 않는다').toBe(true);
        }
      } finally { x.done(); }
    }
    // 가드는 **키를 넣을 때만** 돈다(반증 2 · 14번 글 재확인 확정 A — 가드 세 줄을 ‘넣는 갈래’ 앞으로 옮긴 변이가 시험을 모두 통과했다): 이 키가 이미 온전한 줄로 있으면 마지막 줄이 손상돼 있어도
    //   넣을 것이 없어 멈추지 않는다 — 이미 설치된 서버에서 다시 돌려도 손대지 않을 파일을 고치라고 하지 않는다(파일 그대로 · 같은 줄 → ‘nothing added’ · 주석만 다른 줄 → ‘left as is’)
    for (const [before, note] of [
      [Buffer.from(`${LINE}\n${OTH}\0junk`), NOTE],
      [Buffer.from(`${OTH}\n${LINE} again\n${'k'.repeat(60)}\0`), NOTE_OTHER],
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, note).toEqual([note, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(before), '그대로 둔다').toBe(true);
      } finally { x.done(); }
    }
    // 멈춤 글의 처방을 따른 뒤(반증 2 · 13번 글 재확인이 짚은 빈 곳 — 실제 세 sshd 로도 쟀다): ㉠ 그 줄을 키 줄만 남겨 다시 쓰고 줄 끝 → 넣는다(NUL 이 없어 알림도 없다)
    //   ㉡ 그 줄을 지운다 → 넣는다 ㉢ 줄 끝만 더한다(NUL 은 그대로 — 글이 ‘안 된다’ 고 한 길): 이 명령은 막지 못한다(그 줄은 이제 마지막 줄이 아니다) — NUL 알림 + OK.
    //   ㉢ 뒤에는 7.7 까지의 sshd 가 그 키를 읽지 않는다(실측 — 그래서 글에 적는다). 여기서는 명령이 무엇을 하는지만 고정한다
    //   ㉣ (15번 글 — 반증 2 · 14번 글 재확인 2-2) 손상된 줄은 두고 그 아래에 키 줄을 다시 적는다 — 글이 ‘안 된다’ 고 한 또 하나의 길: 7.7 까지는 NUL 줄 바로 다음 줄을 버려 그 키를 읽지 않는다(반증 2 실측 —
    //   9.6 은 읽는다). 이 명령은 역시 막지 못한다 — NUL 알림 + OK
    for (const [fixed, nul] of [[`ssh-rsa AAAAfirst a@b\n${OTH}\n`, false], ['ssh-rsa AAAAfirst a@b\n', false], [`ssh-rsa AAAAfirst a@b\n${OTH}\0junk\n`, true], [`ssh-rsa AAAAfirst a@b\n${OTH}\0junk\n${OTH}\n`, true]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), `ssh-rsa AAAAfirst a@b\n${OTH}\0junk`);
        const r0 = x.run('ops'); expect(r0.code, fixed).not.toBe(0); expect(r0.lines, fixed).toEqual([lastNul(x.keyFile('ops'))]);
        fs.writeFileSync(x.keyFile('ops'), fixed);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, fixed).toEqual([...(nul ? [NOTE_NUL] : []), 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'latin1'), fixed).toBe(`${fixed}${nul ? '\n' : ''}${LINE}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 키 줄은 붙여 넣은 글의 **첫 비지 않은 줄 하나**다: 빈 줄이 끼어도(CRLF 가 줄바꿈 둘로 들어오는 터미널) 판정 · 쓰는 글이 같다(반증 5-1 — 예전: 키 파일에 빈 줄이 있으면 ‘이미 있음’ + OK 인데 키는 없었다)', () => {
    // 예전: K=$(cat) 이 앞의 빈 줄을 그대로 들고, grep -xF 는 여러 줄 패턴의 빈 줄을 ‘빈 줄과 일치’ 로 읽었다 → 키 파일에 빈 줄만 있어도 NOTE + OK(실제 sshd 로 확인: 로그인 거부)
    const before = 'ssh-ed25519 AAAAexisting someone@pc\n\n# note\n\n';
    for (const [what, edit] of [
      ['키 줄 앞뒤에 빈 줄', (c) => c.replace(`\n${LINE}\n`, `\n\n${LINE}\n\n`)],
      ['모든 줄 사이에 빈 줄(CRLF 가 줄바꿈 둘로)', (c) => c.replace(/\n/g, '\n\n')],
      ['키 줄 앞에 공백 · CR 뿐인 줄', (c) => c.replace(`\n${LINE}\n`, `\n  \n\r\n \n${LINE}\n`)],
    ]) {
      for (const shell of shells) {
        const x = sandbox({ users: ['ops'] });
        try {
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
          const ed = (c) => { const e = edit(c); expect(e, what).not.toBe(c); return e; };
          const r = x.run('ops', { shell, edit: ed });
          expect(r.code, `${what} · ${shell}: ${r.out}`).toBe(0); expect(r.lines, `${what} · ${shell}`).toEqual(['OK: key installed for ops']);
          // 쓰는 글은 키 줄 하나다(앞에 빈 줄을 같이 쓰지 않는다)
          expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), `${what} · ${shell}`).toBe(`${before}${LINE}\n`);
          const r2 = x.run('ops', { shell, edit: ed });
          expect(r2.code, r2.out).toBe(0); expect(r2.lines, `${what} · ${shell}`).toEqual([NOTE, 'OK: key installed for ops']);
          expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), `${what} · ${shell}`).toBe(`${before}${LINE}\n`);
        } finally { x.done(); }
      }
    }
    // 키 줄이 아예 없으면(빈 줄뿐) 멈춘다 — 그 계정의 홈에 아무것도 만들지 않는다
    let x = sandbox({ users: ['ops'] });
    try {
      const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, '\n\n \n') });
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([BAD_KEY]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false);
    } finally { x.done(); }
    // 줄이 **둘**이면 첫 줄만 쓴다(반증 6-4 — ‘비지 않은 줄 전부’ · ‘마지막 비지 않은 줄’ 로 바꾼 변이를 글 고정 시험만 잡았다): 둘째 줄의 키는 들어가지 않는다
    const SECOND = `restrict ssh-ed25519 AAAA${'B'.repeat(64)} second@x`;
    for (const shell of shells) {
      x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { shell, edit: (c) => { const e = c.replace(`\n${LINE}\n`, `\n${LINE}\n${SECOND}\n`); expect(e).not.toBe(c); return e; } });
        expect(r.code, r.out).toBe(0); expect(r.lines, shell).toEqual(['OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), shell).toBe(`${LINE}\n`);
      } finally { x.done(); }
      // 순서가 바뀌면(다른 키의 줄이 첫 줄) 이 명령이 넣으려던 키가 아니다 — 넣지 않고 멈춘다
      x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { shell, edit: (c) => c.replace(`\n${LINE}\n`, `\n${SECOND}\n${LINE}\n`) });
        expect(r.code, shell).not.toBe(0); expect(r.lines, shell).toEqual([KEY_MISMATCH]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 16KB 이상인 줄의 같은 키는 ‘이미 있음’ 이 아니다(OpenSSH 7.7 까지는 16,383바이트 이상인 줄을 통째로 버린다 — 반증 5-2: 실제 7.4 에서 16,382 는 읽고 16,383 은 거부) · 키 줄이 그만큼 길면 쓰지 않는다', () => {
    const head = `${TYPE} ${BLOB} `;
    for (const [len, notes, added] of [[16382, [NOTE_OTHER], false], [16383, [NOTE_JOINED], true], [40000, [NOTE_JOINED], true]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const before = `${head}${'c'.repeat(len - head.length)}\n`;
        expect(before.length).toBe(len + 1);
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, String(len)).toEqual([...notes, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8') === `${before}${added ? `${LINE}\n` : ''}`, String(len)).toBe(true);
        const r2 = x.run('ops');
        expect(r2.code, r2.out).toBe(0); expect(r2.lines, String(len)).toEqual([added ? NOTE : NOTE_OTHER, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8') === `${before}${added ? `${LINE}\n` : ''}`, `${len}: 두 번째에 늘지 않는다`).toBe(true);
      } finally { x.done(); }
    }
    // 긴 줄 **다음** 줄은 읽는다(NUL 이 없는 긴 줄은 그 줄만 버려진다)
    let x = sandbox({ users: ['ops'] });
    try {
      const before = `${'x'.repeat(40000)}\n${LINE}\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8') === before).toBe(true);
    } finally { x.done(); }
    // 키 줄 자체가 16,383바이트 이상이면(명령 글을 손으로 고친 경우) 쓰지 않는다 — 옛 sshd 가 못 읽는 줄을 넣고 OK 라고 하지 않는다(돌릴 때마다 늘지도 않는다)
    for (const [len, ok] of [[16382, true], [16383, false]]) {
      x = sandbox({ users: ['ops'] });
      try {
        const long = `${LINE}${'c'.repeat(len - LINE.length)}`;
        const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${long}\n`) });
        if (ok) { expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8') === `${long}\n`).toBe(true); }
        else { expect(r.code).not.toBe(0); expect(r.lines).toEqual([BAD_KEY]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false); }
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — awk 가 없는 서버에서는 무엇도 바꾸기 전에 멈춘다(서버가 읽는 줄을 awk 로 고른다 — 없이 돌면 ‘없는 키’ 로 보고 돌릴 때마다 덧붙인다)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      const tools = path.join(x.sb, 'tools'); fs.mkdirSync(tools);
      const where = (t) => spawnSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).stdout.trim();
      // 명령이 쓰는 도구만 둔 PATH(awk 만 뺀다) — sh 는 첫 줄의 sh <<
      for (const t of ['sh', 'env', 'stat', 'cut', 'sed', 'tr', 'grep', 'tail', 'wc', 'chmod', 'mkdir', 'cat']) { const w = where(t); expect(w, t).toMatch(/^\//); fs.symlinkSync(w, path.join(tools, t)); }
      const pre = `PATH=${path.join(x.sb, 'bin')}:${tools}; export PATH`;
      const r = x.run('ops', { pre });
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([NO_AWK]);
      expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false);
      // 같은 PATH 에 awk 만 더하면 된다(다른 도구가 빠져서 멈춘 것이 아니다)
      fs.symlinkSync(where('awk'), path.join(tools, 'awk'));
      const r2 = x.run('ops', { pre });
      expect(r2.code, r2.out).toBe(0); expect(r2.lines).toEqual(['OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 쓰기가 실패하면 OK 가 아니다: 까닭 한 줄 · 셸 오류 줄 없음 · ‘넣었다’ 는 알림 없음(파일 크기 제한으로 실제 쓰기 실패를 만든다 — 디스크 가득 · 쿼터와 같은 길)', () => {
    const inside = '  # everything below runs as the account, not as root - and in an empty environment (env -i: no GREP_OPTIONS, locale or shell functions of the root shell)\n';
    // 안쪽 셸에서만 파일 크기 제한을 0 으로 둔다(가짜 도구의 기록 파일은 그 전에 쓴다) · XFSZ 를 무시해야 셸이 죽지 않고 쓰기 오류(EFBIG)를 받는다
    const edit = (c) => { expect(c).toContain(inside); return c.replace(inside, `${inside}  trap "" XFSZ; ulimit -f 0\n`); };
    for (const [before, what] of [
      ['ssh-ed25519 AAAAexisting someone@pc\n', '줄바꿈으로 끝남'],
      ['ssh-ed25519 AAAAexisting someone@pc', '줄바꿈 없이 끝남(줄바꿈 보정부터 실패)'],
      [`ssh-ed25519 AAAAexisting someone@pc${LINE}\n`, '붙은 줄(알림 대상) — 쓰지 못했으면 알림도 없다'],
      [`junk\0junk\n`, 'NUL 이 든 파일(빈 줄부터 실패)'],
      [null, '키 파일 없음'],
    ]) {
      for (const shell of shells) {
        const x = sandbox({ users: ['ops'] });
        try {
          fs.mkdirSync(path.dirname(x.keyFile('ops')));
          if (before != null) fs.writeFileSync(x.keyFile('ops'), before);
          const r = x.run('ops', { shell, edit });
          expect(r.code, `${what} · ${shell}`).not.toBe(0); expect(r.lines, `${what} · ${shell}`).toEqual([noWrite(x.keyFile('ops'), 'ops')]);
          expect(fs.existsSync(x.keyFile('ops')) ? fs.readFileSync(x.keyFile('ops'), 'latin1') : '', what).toBe(before ?? '');
        } finally { x.done(); }
      }
    }
  });

  it.runIf(posix)('실제 실행 — 끝나면 root 가 .ssh 의 SELinux 문맥을 맞춘다(restorecon -R) · 실패로 끝나면 부르지 않는다 · restorecon 이 실패해도(SELinux 꺼짐) OK', () => {
    const log = (x) => fs.writeFileSync(path.join(x.sb, 'bin', 'restorecon'), '#!/bin/sh\necho "restorecon $*" >> "$SB/calls"\n', { mode: 0o755 });
    let x = sandbox({ users: ['ops'] });
    try {
      log(x);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']);
      expect(x.calls()).toEqual(['runuser -u ops --', `restorecon -R ${path.dirname(x.keyFile('ops'))}`]);
    } finally { x.done(); }
    x = sandbox({ users: ['ops'] });
    try {
      log(x); fs.chmodSync(x.home('ops'), 0o777);
      const r = x.run('ops');
      expect(r.code).not.toBe(0); expect(x.calls()).toEqual(['runuser -u ops --']);
    } finally { x.done(); }
    x = sandbox({ users: ['ops'] });
    try {
      fs.writeFileSync(path.join(x.sb, 'bin', 'restorecon'), '#!/bin/sh\necho "restorecon: SELinux is disabled" >&2\nexit 1\n', { mode: 0o755 });
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 키 줄의 종류 · 블롭에 고른 글자 밖의 것이 있으면 쓰지 않는다(정규식에 넣기 전에 본다 — 명령 글을 손으로 고친 경우)', () => {
    for (const bad of ['restrict ssh-ed25519 AAAA*[x] c', 'restrict ssh-ed25519', 'restrict', 'restrict ssh-ed25519$ AAAA c', 'restrict ssh-ed25519 AA\\\\AA c', 'restrict ssh-ed25519 AA^A c',
      `from="10.0.0.1, 10.0.0.2",restrict ${PUB}`, `restrict ${BLOB} c`, `restrict ${TYPE} c`, `x ${TYPE}`]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 AAAAexisting someone@pc\n');
        fs.chmodSync(path.dirname(x.keyFile('ops')), 0o755); fs.chmodSync(x.keyFile('ops'), 0o644);
        const r = x.run('ops', { edit: (c) => { expect(c.includes(`\n${LINE}\n`)).toBe(true); return c.replace(`\n${LINE}\n`, `\n${bad}\n`); } });
        // 까닭을 ‘쓰지 못했다’ 로 말하지 않는다(반증 4-7 — 예전: 읽기 전용 · 디스크 가득이라고 했다)
        expect(r.code, bad).not.toBe(0); expect(r.lines, bad).toEqual([BAD_KEY]);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe('ssh-ed25519 AAAAexisting someone@pc\n');
        // 키 줄은 **무엇도 바꾸기 전에** 본다 — 권한도 그대로다(반증 5-6 — 예전: .ssh 700 · 키 파일 600 으로 바꾼 뒤에 멈췄다)
        expect(x.mode(path.dirname(x.keyFile('ops'))), bad).toBe('755'); expect(x.mode(x.keyFile('ops')), bad).toBe('644');
      } finally { x.done(); }
    }
    // 손으로 고친 키 줄 — 종류를 **이름으로** 찾는다(칸 번호가 아니다 · 반증 4-7): restrict 를 지운 줄 · 옵션을 덧붙인 줄(공백 없이)
    for (const [edited, existing, want, added] of [
      [PUB, '', ['OK: key installed for ops'], true],
      [`from="10.0.0.1",restrict ${PUB}`, '', [NOTE_VALUES, 'OK: key installed for ops'], true],
      // 같은 키가 주소 제한으로 이미 있다 — restrict 를 지운 줄로 돌려도 제한 없는 줄을 옆에 더 넣지 않는다(예전: 칸이 밀려 ‘붙은 줄’ 이라며 더 넣었다)
      [PUB, `from="127.0.0.1" ${PUB}\n`, [NOTE_OTHER, 'OK: key installed for ops'], false],
      // 거꾸로 — 이미 있는 줄에 주소 제한을 덧붙여 다시 돌려도 그 줄은 그대로다(넣지 않았으니 ‘값은 보지 않았다’ 는 알림도 없다 · 옵션을 바꾸려면 그 줄을 직접 고친다)
      [`from="10.0.0.1",restrict ${PUB}`, `${LINE}\n`, [NOTE_OTHER, 'OK: key installed for ops'], false],
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        if (existing) { fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), existing); }
        const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${edited}\n`) });
        expect(r.code, r.out).toBe(0); expect(r.lines, edited).toEqual(want);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${existing}${added ? `${edited}\n` : ''}`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 손으로 고친 키 줄의 **옵션**은 넣기 전에 본다: 모든 sshd 가 받는 꼴이 아니면 멈춘다 · 권한도 바꾸지 않는다(반증 6-1 — 예전: 그대로 넣고 OK 인데 서버가 그 줄을 버려 로그인 거부)', () => {
    // 아래 꼴은 실제 sshd 두 판(7.4 · 9.6)에서 그 줄로 로그인이 거부됐다(expiry-time 만 9.6 이 받는다 — 판마다 다른 것은 판정하지 않는다) — docs/rules/focusmon.md ‘7판’
    const ESC = String.fromCharCode(27);
    for (const [opts, shown = opts] of [
      ['from=127.0.0.1,restrict'], // 따옴표 없는 값
      ['from="127.0.0.1"restrict'], // 쉼표 빠짐
      ['form="127.0.0.1",restrict'], // 이름 오타
      ['from="127.0.0.1,restrict'], // 닫지 않은 따옴표
      ['restict'], ['restrict,,nopty'], ['norestrict'], ['restrict,from'], ['restrict,command'], ['restrict,from='],
      ['from=\u201c127.0.0.1\u201d,restrict', 'from=???127.0.0.1???,restrict'], // 둥근 따옴표(문서에서 복사) — 글자 밖은 ? 로 보인다
      ['from="10.0.0.1",from="10.0.0.2",restrict'], ['command="a",restrict,command="b"'], // 두 번 쓴 from= · command=(9.6 거부)
      ['expiry-time="20300101",restrict'], ['permitlisten="8080",restrict'], ['no-touch-required,restrict'], ['verify-required'], // 새 판에만 있는 옵션(7.4 거부)
      ['cert-authority,restrict'], ['principals="a",restrict'],
      [`restrict,${'x'.repeat(100)}`, `restrict,${'x'.repeat(51)}`], // 보이는 글은 60자까지
      ['restrict,$(id)`id`;x', 'restrict,??id??id??x'], [`restrict,${ESC}[2J`, 'restrict,??2J'], // 실행되지도 · 터미널 제어 글자로 찍히지도 않는다
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 AAAAexisting someone@pc\n');
        fs.chmodSync(path.dirname(x.keyFile('ops')), 0o755); fs.chmodSync(x.keyFile('ops'), 0o644);
        const r = x.run('ops', { edit: (c) => { expect(c.includes(`\n${LINE}\n`)).toBe(true); return c.replace(`\n${LINE}\n`, `\n${opts} ${PUB}\n`); } });
        expect(r.code, opts).not.toBe(0); expect(r.lines, opts).toEqual([badOpts(shown)]); expect(r.out, opts).not.toContain('uid=');
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), opts).toBe('ssh-ed25519 AAAAexisting someone@pc\n');
        expect(x.mode(path.dirname(x.keyFile('ops'))), opts).toBe('755'); expect(x.mode(x.keyFile('ops')), opts).toBe('644');
        expect(x.calls(), opts).toEqual(['runuser -u ops --']);
      } finally { x.done(); }
    }
    // 받는 꼴 — 7.4 부터 9.x 까지 모든 sshd 가 아는 옵션의 쉼표 목록(이름 대소문자 무시 · 쉼표 사이가 비어도 된다 · 값 안의 \" 와 공백 없는 쉼표 목록) · 그대로 넣는다
    for (const opts of ['from="10.0.0.1",restrict', 'FROM="10.0.0.1",RESTRICT', ',restrict', 'restrict,,no-pty', 'restrict,', 'environment="A=b",restrict', 'command="/usr/bin/true",from="10.0.0.1,10.0.0.2",no-pty',
      'from="a\\"b",restrict', 'command="true\\"\\"",no-pty', 'restrict,pty,no-user-rc,agent-forwarding,no-x11-forwarding,port-forwarding', 'permitopen="127.0.0.1:22",tunnel="1",restrict', 'command="",restrict']) {
      const x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${opts} ${PUB}\n`) });
        // 값이 있는 옵션(=)이면 ‘값은 보지 않았다’ 는 알림이 붙는다(8판) — 값이 없는 옵션뿐이면 붙지 않는다
        expect(r.code, `${opts}: ${r.out}`).toBe(0); expect(r.lines, opts).toEqual([...(opts.includes('=') ? [NOTE_VALUES] : []), 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), opts).toBe(`${opts} ${PUB}\n`);
        // 한 번 더 — 같은 줄이 있다: 넣지 않았으니 값 알림도 없다
        const r2 = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${opts} ${PUB}\n`) });
        expect(r2.code, opts).toBe(0); expect(r2.lines, opts).toEqual([NOTE, 'OK: key installed for ops']);
      } finally { x.done(); }
    }
    // 같은 판정이 키 파일의 줄에도 쓰인다(판정 코어는 하나) — 위에서 ‘받는 꼴’ 인 옵션으로 이미 있으면 그대로 두고, ‘멈추는 꼴’ 로 있으면 판정하지 않는다
    for (const [opts, want] of [['FROM="10.0.0.1",RESTRICT', [NOTE_OTHER, 'OK: key installed for ops']], ['restrict,,no-pty', [NOTE_OTHER, 'OK: key installed for ops']], ['restrict,,nopty', [cannotCheck('restrict,,nopty')]]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), `${opts} ${PUB}\n`);
        const r = x.run('ops');
        expect(r.lines, opts).toEqual(want); expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), opts).toBe(`${opts} ${PUB}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 키 줄의 키는 맨 위 KEY= 줄과 **글자 그대로** 같아야 한다: 붙여 넣다 빠지거나 바뀐 키는 넣지 않는다(반증 6-1b — 예전: 글자가 빠진 블롭을 넣고 OK · 로그인은 거부)', () => {
    const mid = Math.floor(BLOB.length / 2);
    const drop1 = BLOB.slice(0, mid) + BLOB.slice(mid + 1);
    const drop4 = BLOB.slice(0, mid) + BLOB.slice(mid + 4); // 길이는 그대로 4의 배수 — 길이 어림으로는 잡지 못한다
    const subst = BLOB.slice(0, mid) + (BLOB[mid] === 'A' ? 'B' : 'A') + BLOB.slice(mid + 1); // 길이가 같다
    const fi = [...BLOB].findIndex((ch, k) => k > 8 && /[a-z]/.test(ch)); const flip = BLOB.slice(0, fi) + BLOB[fi].toUpperCase() + BLOB.slice(fi + 1);
    expect(flip).not.toBe(BLOB); expect(flip.toLowerCase()).toBe(BLOB.toLowerCase());
    const keyLine = `\n${LINE}\n`; const top = `\nKEY=${TYPE}:${BLOB}\n`;
    for (const [what, edit] of [
      ['키 줄의 블롭에서 한 글자가 빠짐', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, drop1)}\n`)],
      ['키 줄의 블롭에서 네 글자가 빠짐', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, drop4)}\n`)],
      ['키 줄의 블롭 한 글자가 바뀜', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, subst)}\n`)],
      ['키 줄의 종류 이름이 잘림', (c) => c.replace(keyLine, `\n${LINE.replace(TYPE, TYPE.slice(0, -1))}\n`)],
      ['키 줄이 다른 키', (c) => c.replace(keyLine, `\nrestrict ssh-ed25519 AAAA${'B'.repeat(64)} other@x\n`)],
      ['맨 위 KEY= 줄에서 한 글자가 빠짐', (c) => c.replace(top, `\nKEY=${TYPE}:${drop1}\n`)],
      ['맨 위 KEY= 줄이 없음', (c) => c.replace(top, '\n')],
      ['맨 위 KEY= 줄에 종류가 없음', (c) => c.replace(top, `\nKEY=${BLOB}\n`)],
      // 끝이 잘린 것은 ‘앞부분이 같다’ — 통째로 같아야 한다(어느 쪽이 짧아도)
      ['키 줄의 블롭 끝 글자(=)가 빠짐', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, BLOB.slice(0, -1))}\n`)],
      ['키 줄의 블롭 끝 네 글자가 빠짐', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, BLOB.slice(0, -4))}\n`)],
      ['맨 위 KEY= 줄의 끝 글자(=)가 빠짐', (c) => c.replace(top, `\nKEY=${TYPE}:${BLOB.slice(0, -1)}\n`)],
      ['맨 위 KEY= 줄의 끝 네 글자가 빠짐', (c) => c.replace(top, `\nKEY=${TYPE}:${BLOB.slice(0, -4)}\n`)],
      // 블롭은 대소문자를 가린다
      ['키 줄의 블롭 한 글자의 대소문자가 바뀜', (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, flip)}\n`)],
      ['맨 위 KEY= 줄의 한 글자의 대소문자가 바뀜', (c) => c.replace(top, `\nKEY=${TYPE}:${flip}\n`)],
      // 까닭의 순서: 꼴 → 키 → 옵션 — 키가 다르면 옵션 오타보다 그것을 먼저 말한다(다시 복사하면 둘 다 풀린다)
      ['키도 다르고 옵션도 오타', (c) => c.replace(keyLine, `\nrestict ${TYPE} ${subst} c\n`)],
    ]) {
      for (const shell of shells) {
        const x = sandbox({ users: ['ops'] });
        try {
          const r = x.run('ops', { shell, edit: (c) => { expect(c.includes(keyLine) && c.includes(top), what).toBe(true); const e = edit(c); expect(e, what).not.toBe(c); return e; } });
          expect(r.code, `${what} · ${shell}`).not.toBe(0); expect(r.lines, `${what} · ${shell}`).toEqual([KEY_MISMATCH]);
          expect(fs.existsSync(path.dirname(x.keyFile('ops'))), what).toBe(false); expect(x.calls()).toEqual(['runuser -u ops --']);
        } finally { x.done(); }
      }
    }
    // ‘=’ 이 없는 키에서도 끝이 잘린 블롭을 가른다(시험 키가 ‘=’ 로 끝나는 것 하나뿐이면 ‘끝의 = 를 떼고 견준다’ 는 변이와 구별되지 않는다)
    { const [T2, B2] = PUB2.split(' '); const kl2 = `\nrestrict ${PUB2}\n`; const top2 = `\nKEY=${T2}:${B2}\n`;
      for (const [what, edit] of [
        ['키 줄의 블롭 끝 글자가 빠짐', (c) => c.replace(kl2, `\nrestrict ${T2} ${B2.slice(0, -1)} dvc-focusmon@node\n`)],
        ['맨 위 KEY= 줄의 끝 글자가 빠짐', (c) => c.replace(top2, `\nKEY=${T2}:${B2.slice(0, -1)}\n`)],
      ]) {
        const x2 = sandbox({ users: ['ops'] });
        try {
          const r = x2.run('ops', { pub: PUB2, edit: (c) => { expect(c.includes(kl2) && c.includes(top2), what).toBe(true); const e = edit(c); expect(e, what).not.toBe(c); return e; } });
          expect(r.code, what).not.toBe(0); expect(r.lines, what).toEqual([KEY_MISMATCH]); expect(fs.existsSync(path.dirname(x2.keyFile('ops'))), what).toBe(false);
        } finally { x2.done(); }
      }
    }
    // 그 계정 쪽에서 **무엇도 바꾸기 전에** 멈춘다 — 열려 있던 권한(755 · 644)도 그대로다
    let x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 AAAAexisting someone@pc\n');
      fs.chmodSync(path.dirname(x.keyFile('ops')), 0o755); fs.chmodSync(x.keyFile('ops'), 0o644);
      const r = x.run('ops', { edit: (c) => c.replace(keyLine, `\n${LINE.replace(BLOB, subst)}\n`) });
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([KEY_MISMATCH]);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe('ssh-ed25519 AAAAexisting someone@pc\n');
      expect(x.mode(path.dirname(x.keyFile('ops')))).toBe('755'); expect(x.mode(x.keyFile('ops'))).toBe('644');
    } finally { x.done(); }
    // 둘을 **같이** 다른 키로 바꾸면(일부러 다른 키를 넣는 사람) 그 키를 넣는다 — 대조는 붙여 넣기 손상을 가르는 것이지 키를 고르는 것이 아니다
    x = sandbox({ users: ['ops'] });
    try {
      const other = `ssh-ed25519 AAAA${'B'.repeat(64)}`;
      const r = x.run('ops', { edit: (c) => c.replace(top, `\nKEY=${other.replace(' ', ':')}\n`).replace(keyLine, `\nrestrict ${other} other@x\n`) });
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`restrict ${other} other@x\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 8판: 키 줄과 키 파일의 줄은 **같은 손질**(앞 공백 · 제어 글자 · 값 줄이기)을 거쳐 같은 판정으로 간다(반증 7-1 — 7판은 탭으로 시작하는 키 줄을 막았다 · 6판은 넣었다 / 7-2 — 키 줄의 0x02 를 값 표지로 읽어 OK 라고 했다)', () => {
    // 줄 앞의 공백 · 탭은 sshd 도 건너뛴다 — 떼고 읽고, 뗀 줄을 넣는다(실제 sshd 두 판: 그 줄로 로그인된다)
    for (const [lead, body] of [['\t', LINE], ['  ', LINE], [' \t ', LINE], ['\t', PUB], ['   ', `from="10.0.0.1",restrict ${PUB}`]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const edit = (c) => { expect(c.includes(`\n${LINE}\n`)).toBe(true); return c.replace(`\n${LINE}\n`, `\n${lead}${body}\n`); };
        const r = x.run('ops', { edit });
        expect(r.code, `${JSON.stringify(lead + body)}: ${r.out}`).toBe(0);
        expect(r.lines, JSON.stringify(lead)).toEqual([...(body.includes('from=') ? [NOTE_VALUES] : []), 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), JSON.stringify(lead)).toBe(`${body}\n`);
        const r2 = x.run('ops', { edit });
        expect(r2.code).toBe(0); expect(r2.lines, JSON.stringify(lead)).toEqual([NOTE, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${body}\n`);
      } finally { x.done(); }
    }
    // 키 줄의 진짜 0x01 · 0x02 바이트 — 파일 줄과 같이 0x03 으로 옮겨 본다: 값 표지(0x02)로 읽히지 않는다(모든 sshd 가 그 줄을 거부한다 — 실제 두 판으로 확인)
    for (const [opts, shown] of [['from=\x02,restrict', 'from=?,restrict'], ['restrict\x01', 'restrict?'], ['from=\x02', 'from=?'], ['command=\x02,from=\x02', 'command=?,from=?']]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${opts} ${PUB}\n`) });
        expect(r.code, shown).not.toBe(0); expect(r.lines, shown).toEqual([badOpts(shown)]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false);
      } finally { x.done(); }
    }
    // ‘=’ 이 없는 키(ed25519 꼴)에서도 옵션을 본다 · 받는 꼴은 넣는다(반증 7회차 B6)
    const LINE2 = `restrict ${PUB2}`;
    expect(PUB2.split(' ')[1]).not.toContain('=');
    for (const opts of ['restict', 'norestrict', 'cert-authority', 'restrict,x']) {
      const x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { pub: PUB2, edit: (c) => { expect(c.includes(`\n${LINE2}\n`)).toBe(true); return c.replace(`\n${LINE2}\n`, `\n${opts} ${PUB2}\n`); } });
        expect(r.code, opts).not.toBe(0); expect(r.lines, opts).toEqual([badOpts(opts)]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false);
      } finally { x.done(); }
    }
    for (const line of [LINE2, PUB2, `no-pty ${PUB2}`]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { pub: PUB2, edit: (c) => c.replace(`\n${LINE2}\n`, `\n${line}\n`) });
        expect(r.code, r.out).toBe(0); expect(r.lines, line).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${line}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 8판: **다른 옵션**이 붙은 이 키의 줄이 일부 sshd 만 읽는 꼴이면 옆에 넣지 않고 멈춘다 — 새 줄이 그 줄의 제한(from= · command=)을 넘어서지 않게(반증 7회차 1-2 — 종류 이름의 별칭 · 탭으로 나뉜 줄 옆에 온전한 줄을 넣어, 그 줄을 읽는 sshd 에서 주소 제한이 풀렸다: 실제 sshd 두 판으로 확인)', () => {
    const big = `from="${'10.20.30.40,'.repeat(1500)}10.0.0.1"`; // 16KB 를 넘는 옵션 덩이
    for (const [line, shown] of [
      [`from="10.0.0.1" ${TYPE}\t${BLOB} c`, 'from=""'], // 종류와 블롭 사이가 탭 — 7.6 까지는 읽지 못하지만 그 뒤 판은 주소 제한 줄로 읽는다
      [`from="10.0.0.1" ${TYPE}  ${BLOB} c`, 'from=""'], // 공백 둘
      [`from="10.0.0.1"\t${TYPE}\t${BLOB}\tc`, 'from=""'],
      [`command="/usr/local/bin/only-this",no-pty rsa-sha2-256 ${BLOB} c`, 'command="",no-pty'], // 종류 이름의 별칭(rsa-sha2-256 · 512 는 두 판 모두 ssh-rsa 키로 읽는다)
      [`from="10.0.0.1, 10.0.0.2" ED25519 ${BLOB}`, 'from=""'], // 짧은 이름(7.4 만 읽는다) · 주석 없음 · 값 안의 공백
      [`no-pty ${TYPE}\t${BLOB}`, 'no-pty'], // 값이 없는 다른 옵션
      [`Restrict ${TYPE}\t${BLOB} c`, 'Restrict'], // 대소문자만 다른 옵션 덩이도 ‘다른 옵션’ 이다(보수적)
      [`restrict,from="10.0.0.1" ${TYPE}x ${BLOB} c`, 'restrict,from=""'], // 종류 이름 자리의 다른 글
      [`  \tfrom="10.0.0.1" ${TYPE}\t${BLOB} c\r`, 'from=""'], // 줄 앞 공백 · 줄 끝 CR
      [`cert-authority ${TYPE}\t${BLOB}`, 'cert-authority'],
      // NUL 이 든 줄의 다음 줄 · NUL 이 뒤쪽에 든 줄 · 16KB 이상인 줄 — 7.7 까지는 버리지만 그 뒤 판은 읽는다(예전: 빈 줄 뒤에 온전한 줄을 넣었다)
      [`junk\0junk\nfrom="10.0.0.1" ${PUB}`, 'from=""'],
      [`from="10.0.0.1" ${PUB} \0tail`, 'from=""'],
      // 블롭 **바로 뒤**가 NUL — 7.8 부터는 줄을 NUL 에서 끊어 읽는다(주소 제한 줄 그대로). 8판 첫 글은 블롭 뒤가 공백 · 줄 끝일 때만 보아 이 꼴 옆에 온전한 줄을 넣었다(스스로 찾음 — 실제 9.6 으로 확인)
      [`from="10.0.0.1" ${TYPE} ${BLOB}\0tail`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB}\0`, 'from=""'],
      [`from="10.0.0.1" ${TYPE}\t${BLOB}\0\0 c`, 'from=""'],
      [`${big} ${PUB}`, 'from=""'],
      // 9판: 키 글자 **사이**에 낀 공백류 — sshd 는 키를 풀 때 건너뛴다(실제 sshd: CR · VT · FF 가 낀 줄은 9.6 · 7.4 둘 다, 탭이 낀 줄은 7.4 가 주소 제한 줄 그대로 읽는다).
      //   8판은 블롭이 이어져 있지 않은 이 줄을 찾지 못해 온전한 줄을 넣었다(가운데 꼴은 알림도 없이 — 반증 8회차 1-A · 스스로도 잼)
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\r${BLOB.slice(40)} c`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\v${BLOB.slice(40)} c`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\f${BLOB.slice(40)}`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} \r${BLOB} c`, 'from=""'], // 블롭 맨 앞의 CR
      [`from="10.0.0.1" ${TYPE} ${BLOB.match(/.{1,64}/g).join('\r')} c`, 'from=""'], // 64칸마다 CR(CRLF 로 접힌 키 글을 줄바꿈만 지워 이은 줄)
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\t${BLOB.slice(40)} c`, 'from=""'], // 탭 — 7.4 는 블롭을 다음 **공백**까지로 본다
      [`from="10.0.0.1"\t${TYPE} ${BLOB.slice(0, 7)}\t\t${BLOB.slice(7, 50)}\t${BLOB.slice(50)}`, 'from=""'], // 옵션 뒤가 탭 · 블롭 안에 탭 여럿(7.4)
      [`command="x",no-pty ${TYPE} ${BLOB.slice(0, 40)}\r\t${BLOB.slice(40)} c`, 'command="",no-pty'],
      [`from="10.0.0.1"\t${TYPE}\t${BLOB.slice(0, 40)}\f${BLOB.slice(40)}\tc`, 'from=""'], // 탭으로 나뉜 줄 + 블롭 안의 FF(새 판이 읽는다)
      // 세 가지 읽기가 서로를 가리지 않게 — 하나만 잡는 줄: ‘CR VT FF 를 뺀 읽기’ 만(탭으로 나뉜 줄 + 블롭 안의 CR · VT) · ‘7.4 식 읽기’ 만(블롭 안에 탭과 VT · FF 가 같이)
      [`from="10.0.0.1"\t${TYPE}\t${BLOB.slice(0, 40)}\r${BLOB.slice(40)}\tc`, 'from=""'],
      [`from="10.0.0.1"\t${TYPE}\t${BLOB.slice(0, 40)}\v${BLOB.slice(40)}`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\v\t${BLOB.slice(40)} c`, 'from=""'],
      //   (자름 자리는 블롭 **안**이어야 한다 — 처음에는 slice(40, 80) · slice(80) 이라 75자인 시험 키에서 FF 가 블롭 바로 뒤에 놓였고, ‘7.4 식 읽기가 FF 를 빼지 않음’ 변이가 살아남았다)
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 20)}\t${BLOB.slice(20, 40)}\f${BLOB.slice(40)} c`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 20)}\t${BLOB.slice(20, 40)}\r${BLOB.slice(40)} c`, 'from=""'],
      //   ‘적힌 그대로’ 만: 블롭 바로 뒤가 CR · VT · FF 이고 그 뒤에 글이 이어지는 줄(공백류 뒤는 보지 않는다 — 8판 그대로 · 보수적으로 멈춘다)
      [`from="10.0.0.1" ${TYPE} ${BLOB}\rjunk`, 'from=""'],
      [`from="10.0.0.1" ${TYPE}\t${BLOB}\fjunk c`, 'from=""'],
      // 반증 9회차(반증 2 · 시험의 빈 곳 ③): NUL 로 잘린 줄에서도 ‘CR VT FF 를 뺀 읽기’ 를 한다 — 탭으로 나뉜 줄 + 블롭 안의 CR + 그 뒤의 NUL(7.8 부터의 sshd 가 NUL 앞까지를 주소 제한 줄로 읽는다 — 실제 9.6).
      //   ‘둘째 읽기는 NUL 없는 줄에만’ 이라는 변이가 행동 시험을 모두 지났다(글 고정 시험만 잡았다)
      [`from="10.0.0.1"\t${TYPE}\t${BLOB.slice(0, 40)}\r${BLOB.slice(40)}\0junk`, 'from=""'],
    ]) {
      for (const pre of ['', '# c\nssh-rsa AAAAother o@o\n']) {
        const x = sandbox({ users: ['ops'] });
        try {
          const before = Buffer.from(`${pre}${line}\n`, 'latin1');
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
          for (let i = 0; i < 2; i++) {
            const r = x.run('ops');
            expect(r.code, JSON.stringify(line.slice(0, 80))).toBe(1); expect(r.lines, JSON.stringify(line.slice(0, 80))).toEqual([notEvery(shown)]);
            expect(fs.readFileSync(x.keyFile('ops')).equals(before), JSON.stringify(line.slice(0, 80))).toBe(true);
          }
        } finally { x.done(); }
      }
    }
    // 키 줄 쪽 옵션이 다르면(손으로 고친 키 줄 · restrict 를 지운 줄) — 포탈이 만든 ‘restrict’ 줄도 ‘다른 옵션’ 이다
    for (const edited of [PUB, `from="10.0.0.1",restrict ${PUB}`, `no-pty ${PUB}`]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const before = `restrict ${TYPE}\t${BLOB} c\n`;
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops', { edit: (c) => { expect(c.includes(`\n${LINE}\n`)).toBe(true); return c.replace(`\n${LINE}\n`, `\n${edited}\n`); } });
        expect(r.code, edited).toBe(1); expect(r.lines, edited).toEqual([notEvery('restrict')]); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(before);
      } finally { x.done(); }
    }
    // **같은 옵션 덩이**(이 명령의 키 줄과 같은 글)면 넣는다 — 제한이 달라지지 않는다(7.4 가 읽지 못하는 줄을 고쳐 준다 · 반증 4-1 그대로). NUL 주변 · 별칭도 같다
    for (const before of [`restrict ${TYPE}\t${BLOB} c\n`, `restrict rsa-sha2-256 ${BLOB} c\n`, `restrict\t${TYPE}  ${BLOB}\n`]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, JSON.stringify(before)).toEqual([NOTE_JOINED, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
      } finally { x.done(); }
    }
    // 옵션 **이름**이 같고 값만 다른 줄은 가르지 못한다(값은 보지 않는다 — 남긴 것): 넣고 알린다
    let x = sandbox({ users: ['ops'] });
    try {
      const before = `from="10.9.9.9",restrict ${TYPE}\t${BLOB} c\n`; const edited = `from="10.0.0.1",restrict ${PUB}`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${edited}\n`) });
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE_JOINED, NOTE_VALUES, 'OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${edited}\n`);
    } finally { x.done(); }
    // 모든 판이 읽는 줄(그대로 둠) · 똑같은 줄이 따로 있으면 그것으로 끝난다 — 넣지 않으니 넘어설 것이 없다. 판정할 수 없는 옵션 줄이 같이 있으면 그 글이 먼저다
    for (const [before, want] of [
      [`from="10.0.0.1" ${TYPE}\t${BLOB} c\nrestrict,from="10.0.0.1" ${PUB}\n`, [NOTE_OTHER, 'OK: key installed for ops']],
      [`from="10.0.0.1" ${TYPE}\t${BLOB} c\n${LINE}\n`, [NOTE, 'OK: key installed for ops']],
      [`restict ${PUB}\nfrom="10.0.0.1" ${TYPE}\t${BLOB} c\n`, [cannotCheck('restict')]],
    ]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.lines, JSON.stringify(before)).toEqual(want); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(before);
      } finally { x.done(); }
    }
    // 여기에 걸리지 **않는** 줄 — 지금처럼 온전한 줄을 넣고 알린다: 옵션이 없는 줄(넘어설 제한이 없다) · 블롭이 셋째 칸이 아닌 줄 · 둘째 칸이 블롭인 줄(앞 키의 블롭에 붙은 줄) · 옵션 글자가 아닌 첫 칸(모든 판이 버린다)
    for (const before of [`${TYPE}\t${BLOB} c\n`, `rsa-sha2-256 ${BLOB} c\n`, `ssh-ed25519 AAAAexisting${PUB}\n`, `from="10.0.0.1" ssh-rsa AAAAother ${BLOB}\n`, `from="10.0.0.1" x y ${BLOB}\n`,
      `from="10.0.0.1" ${TYPE}\t${BLOB}XYZ other\n`, // 블롭이 더 긴 다른 키(앞부분만 같다) — 이 키의 줄이 아니다
      `from="10.0.0.1 ${TYPE}\t${BLOB} c\n`, `from=10.0.0.1 ${TYPE}\t${BLOB} c\n`, `# from="10.0.0.1" ${TYPE}\t${BLOB} c\n`,
      // 9판: 종류와 블롭 **사이** · 옵션과 종류 사이의 CR 은 칸을 나누지 않는다 — 어느 sshd 도 그 줄을 읽지 않는다(실제 sshd 9.6 · 7.4)
      `from="10.0.0.1" ${TYPE}\r${BLOB} c\n`, `from="10.0.0.1"\r${TYPE} ${BLOB} c\n`]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, `${JSON.stringify(before)}: ${r.out}`).toBe(0); expect(r.lines, JSON.stringify(before)).toEqual([...(before.startsWith('#') ? [] : [NOTE_JOINED]), 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
      } finally { x.done(); }
    }
    // 9판: 블롭 사이에 공백류가 끼어 있어도 **같은 옵션 덩이 · 옵션 없는 줄**이면 넣는다(넘어설 제한이 없다 — 블롭이 이어져 있지 않아 ‘읽지 못할 줄’ 알림은 없다).
    //   블롭 사이가 **공백**이면 어느 sshd 도 그 줄을 이 키로 읽지 않는다(실제 sshd) — 다른 옵션이 붙어 있어도 넣는다
    for (const before of [`restrict ${TYPE} ${BLOB.slice(0, 40)}\r${BLOB.slice(40)} c\n`, `${TYPE} ${BLOB.slice(0, 40)}\t${BLOB.slice(40)} c\n`, `restrict\t${TYPE} ${BLOB.slice(0, 40)}\t${BLOB.slice(40)}\n`,
      `from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)} ${BLOB.slice(40)} c\n`, `from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\r ${BLOB.slice(40)} c\n`]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, `${JSON.stringify(before)}: ${r.out}`).toBe(0); expect(r.lines, JSON.stringify(before)).toEqual(['OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
      } finally { x.done(); }
    }
    // NUL 에서 끊으면 이 키의 줄이 **아닌** 것 — 어느 sshd 도 그 줄을 이 키로 읽지 않는다(7.7 까지는 줄을 버리고, 그 뒤 판은 NUL 앞까지만 읽는다): 빈 줄 뒤에 넣고 알린다
    for (const before of [`from="10.0.0.1" ${TYPE}\0 ${BLOB} c\n`, `from="10.0.0.1"\0 ${TYPE}\t${BLOB} c\n`, `from="10.0\0.0.1" ${TYPE}\t${BLOB} c\n`, `no-pty\0,from="10.0.0.1" ${TYPE}\t${BLOB}\n`]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), Buffer.from(before, 'latin1'));
        const r = x.run('ops');
        expect(r.code, `${JSON.stringify(before)}: ${r.out}`).toBe(0); expect(r.lines, JSON.stringify(before)).toEqual([NOTE_JOINED, NOTE_NUL, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'latin1')).toBe(`${before}\n${LINE}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 9판: authorized_keys2 에 **다른 옵션**으로 있으면 넣지 않고 멈춘다 — OpenSSH 의 기본 설정은 그 파일도 읽는다(반증 8회차 1-B · 실제 sshd 9.6: authorized_keys2 의 from= 줄 때문에 거부되던 로그인이, 명령이 authorized_keys 에 넣은 온전한 줄로 허용됐다)', () => {
    const two = (x, u) => `${x.keyFile(u)}2`;
    // 꼴을 가리지 않는다 — 온전한 꼴(그 파일을 읽는 서버에서는 제한이 살아 있는 줄이다) · 탭 · 별칭 · 블롭 안의 공백류 · NUL 주변. authorized_keys 는 없음 · 빔 · 다른 키만
    for (const [content, shown] of [
      [`from="10.0.0.1" ${PUB}\n`, 'from=""'],
      [`from="10.0.0.1",restrict ${PUB}\n`, 'from="",restrict'],
      [`command="/bin/only",no-pty ${TYPE}\t${BLOB} c\n`, 'command="",no-pty'],
      [`no-pty rsa-sha2-256 ${BLOB}\n`, 'no-pty'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\r${BLOB.slice(40)} c\n`, 'from=""'],
      [`from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\t${BLOB.slice(40)} c\n`, 'from=""'],
      [`junk\0junk\nfrom="10.0.0.1" ${PUB}\n`, 'from=""'],
      [`from="10.0.0.1" ${PUB}`, 'from=""'], // 줄 끝이 없는 마지막 줄
      [`# c\nssh-rsa AAAAother o@o\n${LINE}\nno-pty ${PUB}\n`, 'no-pty'], // 같은 옵션 줄이 같이 있어도 다른 옵션 줄이 있으면 멈춘다
    ]) {
      for (const ak of [null, '', 'ssh-rsa AAAAother o@o\n']) {
        const x = sandbox({ users: ['ops'] });
        try {
          fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(two(x, 'ops'), Buffer.from(content, 'latin1'));
          if (ak !== null) fs.writeFileSync(x.keyFile('ops'), ak);
          for (let i = 0; i < 2; i++) {
            const r = x.run('ops');
            expect(r.code, JSON.stringify(content.slice(0, 80))).toBe(1); expect(r.lines, JSON.stringify(content.slice(0, 80))).toEqual([inKeys2(shown)]);
            if (ak === null) expect(fs.existsSync(x.keyFile('ops'))).toBe(false); else expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(ak);
            expect(fs.readFileSync(two(x, 'ops')).equals(Buffer.from(content, 'latin1'))).toBe(true);
          }
        } finally { x.done(); }
      }
    }
    // 키 줄 쪽 옵션이 다르면(주소 제한을 덧붙인 키 줄) — authorized_keys2 의 ‘restrict’ 줄도 ‘다른 옵션’ 이다
    let x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(two(x, 'ops'), `${LINE}\n`);
      const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\nfrom="10.0.0.1",restrict ${PUB}\n`) });
      expect(r.code).toBe(1); expect(r.lines).toEqual([inKeys2('restrict')]); expect(fs.existsSync(x.keyFile('ops'))).toBe(false);
    } finally { x.done(); }
    // 넣을 것이 없으면(authorized_keys 에 이미 있다) authorized_keys2 는 보지 않는다 — 새 줄이 없으니 넘어설 것도 없다
    for (const [ak, want] of [[`${LINE}\n`, [NOTE, 'OK: key installed for ops']], [`from="10.9.9.9" ${PUB}\n`, [NOTE_OTHER, 'OK: key installed for ops']]]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), ak); fs.writeFileSync(two(x, 'ops'), `from="10.0.0.1" ${PUB}\n`);
        const r = x.run('ops');
        expect(r.code, r.out).toBe(0); expect(r.lines, ak).toEqual(want); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(ak);
      } finally { x.done(); }
    }
    // authorized_keys 쪽의 멈춤이 먼저다(판정할 수 없는 옵션 · 다른 옵션 줄) — 그 글이 가리키는 파일이 맞아야 한다
    for (const [ak, want] of [[`restict ${PUB}\n`, cannotCheck('restict')], [`no-pty ${TYPE}\t${BLOB}\n`, notEvery('no-pty')]]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), ak); fs.writeFileSync(two(x, 'ops'), `from="10.0.0.1" ${PUB}\n`);
        const r = x.run('ops');
        expect(r.code).toBe(1); expect(r.lines, ak).toEqual([want]);
      } finally { x.done(); }
    }
    // 걸리지 **않는** authorized_keys2 — 지금처럼 authorized_keys 에 넣는다(그 파일의 줄은 ‘읽지 못할 줄’ 알림의 대상이 아니다): 같은 옵션 덩이(어느 꼴이든) · 옵션 없는 줄 · 주석 줄 · 다른 키 · 빈 파일
    for (const content of [`${LINE}\n`, `restrict ${TYPE}\t${BLOB}\n`, `restrict ${TYPE} ${BLOB.slice(0, 40)}\r${BLOB.slice(40)}\n`, `${PUB}\n`, `# from="10.0.0.1" ${PUB}\n`, 'from="10.0.0.1" ssh-rsa AAAAother o@o\n', `from="10.0.0.1" ${TYPE} ${BLOB}XYZ c\n`, '']) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(two(x, 'ops'), content);
        const r = x.run('ops');
        expect(r.code, `${JSON.stringify(content)}: ${r.out}`).toBe(0); expect(r.lines, JSON.stringify(content)).toEqual(['OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`); expect(fs.readFileSync(two(x, 'ops'), 'utf8')).toBe(content);
      } finally { x.done(); }
    }
    // 보통 파일이 아닌 authorized_keys2(디렉터리 · 끊어진 심링크 · FIFO)는 읽지 않는다 — FIFO 를 열면 명령이 멈춰 선다. 파일로 가는 심링크는 따라가 읽는다(읽기만 — 그 계정 권한)
    for (const kind of ['dir', 'dangling', 'fifo']) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops')));
        if (kind === 'dir') fs.mkdirSync(two(x, 'ops'));
        else if (kind === 'dangling') fs.symlinkSync(path.join(x.sb, 'nowhere'), two(x, 'ops'));
        else if (spawnSync('mkfifo', [two(x, 'ops')]).status !== 0) continue;
        const r = x.run('ops');
        expect(r.code, `${kind}: ${r.out}`).toBe(0); expect(r.lines, kind).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
      } finally { x.done(); }
    }
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(path.join(x.sb, 'elsewhere'), `from="10.0.0.1" ${PUB}\n`); fs.symlinkSync(path.join(x.sb, 'elsewhere'), two(x, 'ops'));
      const r = x.run('ops');
      expect(r.code).toBe(1); expect(r.lines).toEqual([inKeys2('from=""')]); expect(fs.existsSync(x.keyFile('ops'))).toBe(false);
    } finally { x.done(); }
    // 반증 9회차(반증 2 · 시험의 빈 곳 ①): **root 것**인 authorized_keys2 도 본다 — 실제 sshd 두 판이 root 것 644 를 읽는다(‘그 계정 것일 때만 본다’ 는 변이가 행동 시험을 모두 지났다)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(two(x, 'ops'), `from="10.0.0.1" ${PUB}\n`); x.rootOwned(two(x, 'ops'));
      const r = x.run('ops');
      expect(r.code).toBe(1); expect(r.lines).toEqual([inKeys2('from=""')]); expect(fs.existsSync(x.keyFile('ops'))).toBe(false);
    } finally { x.done(); }
    // 반증 9회차(반증 2 · 시험의 빈 곳 ②): authorized_keys 에 이 키가 ‘읽지 못할 꼴’ 로 있어도(같은 옵션 덩이 — 알림만 하고 넣는 경우) authorized_keys2 의 다른 옵션 줄은 본다
    //   (‘읽지 못할 꼴이 있으면 authorized_keys2 를 보지 않는다’ 는 변이가 행동 시험을 모두 지났다)
    x = sandbox({ users: ['ops'] });
    try {
      const ak = `restrict\t${TYPE}\t${BLOB} c\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), ak); fs.writeFileSync(two(x, 'ops'), `from="10.0.0.1" ${PUB}\n`);
      const r = x.run('ops');
      expect(r.code).toBe(1); expect(r.lines).toEqual([inKeys2('from=""')]); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(ak);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 9판(반증 9회차 · 반증 2 확정 1): NUL 로 시작하는 16383바이트 이상 줄에 **숨은** 다른 옵션 줄 옆에도 넣지 않는다 — 7.7 까지의 sshd 는 줄을 16383바이트 조각으로 읽으면서 NUL 로 시작하는 조각을 건너뛰고, 남은 것이 조각보다 짧으면 새 줄로 읽는다(실제 sshd 7.4: 그 자리의 from= 줄이 주소 제한 줄로 읽혔고, 8판 · 9판 초안이 넣은 온전한 줄로 제한이 풀렸다)', () => {
    const two = (x, u) => `${x.keyFile(u)}2`;
    const piece = (c = '/') => `\0${c.repeat(16382)}`; // NUL 로 시작하는 꽉 찬 조각 하나(16383바이트)
    const hid = `from="10.0.0.1" ${PUB}`;
    // 멈춘다 — 조각 하나 · 둘 뒤 / 채움이 공백(줄 앞 공백은 sshd 가 건너뛴다) + 탭으로 나뉜 숨은 줄(종류 뒤까지 탭인 이 꼴은 실제 7.4 가 읽지 않는다 — 반증 2 실측: 멈추는 것은 과한 쪽이다) /
    //   옵션 뒤만 탭인 숨은 줄(실제 7.4 가 읽는다 — 반증 2 실측) / 둘째 줄 / 줄 끝이 없는 마지막 줄 / 남은 것이 꼭 16382바이트(조각에 줄 끝까지 들어가는 가장 긴 줄 — 실제 7.4 가 읽는다)
    //   세 읽기 모두에 숨은 줄이 실린다 — ‘CR VT FF 를 뺀 읽기’ 만 잡는 꼴 · ‘7.4 식 읽기’ 만 잡는 꼴
    //   마지막: 조각 경계에서 한 글자 어긋난 줄(‘xfrom=’) — 7.4 는 옵션 불량으로 버리지만 이 명령은 멈춘다(과한 쪽: 옵션 글자로만 된 첫 칸의 뜻은 가리지 않는다 — 8판부터의 규칙)
    for (const [content, shown] of [
      [`${piece()}${hid}\n`, 'from=""'],
      [`${piece()}${piece('x')}${hid}\n`, 'from=""'],
      [`${piece(' ')}   from="10.0.0.1"\t${TYPE}\t${BLOB} c\n`, 'from=""'],
      [`${piece()}from="10.0.0.1"\t${TYPE} ${BLOB} c\n`, 'from=""'],
      [`ssh-rsa AAAAother o@o\n${piece()}${hid}\n`, 'from=""'],
      [`${piece()}${hid}`, 'from=""'],
      [`${piece()}${hid}${'c'.repeat(16382 - hid.length)}\n`, 'from=""'],
      [`${piece()}from="10.0.0.1"\t${TYPE}\t${BLOB.slice(0, 40)}\r${BLOB.slice(40)}\tc\n`, 'from=""'],
      [`${piece()}from="10.0.0.1" ${TYPE} ${BLOB.slice(0, 40)}\v\t${BLOB.slice(40)} c\n`, 'from=""'],
      [`${piece()}x${hid}\n`, 'xfrom=""'],
      // 숨은 줄은 파일의 줄과 **따로** 실린다 — 줄 끝이 없는 마지막 줄(다른 키) 뒤에 붙어 버리지 않는다
      [`${piece()}${hid}\nssh-rsa AAAAother o@o`, 'from=""'],
      // ‘적힌 그대로 읽기’ 만 잡는 꼴(블롭 바로 뒤가 CR 이고 글이 이어진다)도 숨은 줄에서 본다
      [`${piece()}from="10.0.0.1" ${TYPE} ${BLOB}\rjunk\n`, 'from=""'],
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        const before = Buffer.from(content, 'latin1'); const what = JSON.stringify(content.slice(-120));
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        const r = x.run('ops');
        expect(r.code, what).toBe(1); expect(r.lines, what).toEqual([notEvery(shown)]); expect(fs.readFileSync(x.keyFile('ops')).equals(before), what).toBe(true);
      } finally { x.done(); }
    }
    // authorized_keys2 에 숨은 줄(강제 명령) — 반증 2 의 재현: 알림 하나 없이 OK 였고, 두 파일을 읽는 7.4 에서 강제 명령이 사라졌다
    let x = sandbox({ users: ['ops'] });
    try {
      const before = Buffer.from(`${piece()}command="echo only" ${PUB}\n`, 'latin1');
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(two(x, 'ops'), before);
      const r = x.run('ops');
      expect(r.code).toBe(1); expect(r.lines).toEqual([inKeys2('command=""')]); expect(fs.existsSync(x.keyFile('ops'))).toBe(false); expect(fs.readFileSync(two(x, 'ops')).equals(before)).toBe(true);
    } finally { x.done(); }
    // 넣는다(알림 둘 — 이 키의 글이 파일에 있고 NUL 이 있다): 숨은 줄의 옵션이 키 줄과 같다(제한이 달라지지 않는다) · 조각 읽기가 **아닌** 꼴 — 실제 sshd 두 판 모두 읽지 않는다:
    //   NUL 이 줄 가운데(7.7 까지는 줄을 통째로 버린다) · NUL 로 시작하지만 짧은 줄 · 남은 것이 16383바이트(조각에 줄 끝이 들어가지 않는다 — ‘너무 긴 줄’ 로 버린다) · 남은 조각이 다시 NUL 로 시작 · 채움이 조각보다 길다(숨은 줄 앞에 옵션 글자가 아닌 글이 붙는다 — 어느 sshd 도 옵션으로 읽지 못한다)
    for (const content of [
      `${piece()}${LINE}\n`,
      `xxxxxxxxxx${piece()}${hid}\n`,
      `\0${'/'.repeat(20)} ${hid}\n`,
      `${piece()}${hid}${'c'.repeat(16383 - hid.length)}\n`,
      `${piece()}\0${hid}\n`,
      `\0${'/'.repeat(16390)}${hid}\n`,
    ]) {
      x = sandbox({ users: ['ops'] });
      try {
        const what = JSON.stringify(content.slice(-120));
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), Buffer.from(content, 'latin1'));
        const r = x.run('ops');
        expect(r.code, `${what}: ${r.out.slice(0, 300)}`).toBe(0); expect(r.lines, what).toEqual([NOTE_JOINED, NOTE_NUL, 'OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops')).equals(Buffer.from(`${content}\n${LINE}\n`, 'latin1')), what).toBe(true);
      } finally { x.done(); }
    }
    // NUL 로 시작하지 **않는** 긴 줄은 조각으로 나뉘지 않는다 — 7.7 까지는 ‘너무 긴 줄’ 로 남은 것까지 버린다(실제 7.4 · 9.6 은 줄 전체를 옵션 불량으로 버린다): 넣고 알린다(NUL 이 없으니 알림 하나)
    x = sandbox({ users: ['ops'] });
    try {
      const before = `${'/'.repeat(16383)}${hid}\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops');
      expect(r.code, r.out.slice(0, 300)).toBe(0); expect(r.lines).toEqual([NOTE_JOINED, 'OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}${LINE}\n`);
    } finally { x.done(); }
    // 보통 줄은 awk 를 거치지 않는다 — 숨은 줄을 찾는 awk 가 죽어도(옛 awk · 메모리) 못 보는 것은 숨은 줄뿐이고, 다른 줄의 판정은 그대로다
    x = sandbox({ users: ['ops'] });
    try {
      fs.writeFileSync(path.join(x.sb, 'bin', 'awk'), '#!/bin/sh\ncase "$*" in *substr*) exit 1;; esac\nPATH=${PATH#*:} exec awk "$@"\n', { mode: 0o755 });
      const before = `from="10.0.0.1" ${TYPE}\t${BLOB} c\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(1); expect(r.lines).toEqual([notEvery('from=""')]); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(before);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — **남긴 것**(반증 9회차 · 반증 2 확정 2 — 반증 3 · 나도 같은 것을 쟀다): 같은 RSA 키를 다른 글자로 적은 줄은 이 키의 줄로 알아보지 못한다 — 키를 글자로 견준다. 이 시험은 닫지 못한 것을 고정한다(닫으면 기대를 멈춤으로 바꾸고 docs/rules/focusmon.md 의 ‘남긴 것’ 을 고칠 것)', () => {
    // RSA 공개키 글 = string "ssh-rsa" · mpint e · mpint n. mpint 앞에 0 바이트를 하나 더 넣으면 글자는 달라지는데 sshd 는 같은 수로 읽는다
    //   (실제 sshd 9.6 · 7.4: ssh-keygen -lf 지문이 같고, 그 줄의 from= 이 그대로 적용됐다 — 그 옆에 넣은 온전한 줄로 주소 제한이 풀린다).
    //   포탈이 스스로 만드는 키(ECDSA P-256)에는 이 길이 없다(압축 꼴 · 덧붙인 바이트를 두 sshd 가 거부 — 반증 2 실측). id_rsa 를 복사해 쓰는 포탈만 해당한다
    const str = (b) => Buffer.concat([Buffer.from([0, 0, b.length >> 8, b.length & 255]), b]);
    const n = Buffer.concat([Buffer.from([0, 0xc3]), Buffer.alloc(255, 0x5a)]); // 2048비트 꼴 — 맨 앞의 0 하나가 표준 인코딩이다
    const blob = (nn) => Buffer.concat([str(Buffer.from('ssh-rsa')), str(Buffer.from([1, 0, 1])), str(nn)]).toString('base64');
    const pub = `ssh-rsa ${blob(n)} dvc-focusmon@node`; const same = blob(Buffer.concat([Buffer.from([0]), n])); // 같은 수 · 다른 글자
    expect(same).not.toBe(blob(n)); expect(same.includes(blob(n))).toBe(false);
    const x = sandbox({ users: ['ops'] });
    try {
      const before = `from="10.0.0.1" ssh-rsa ${same} c\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops', { pub });
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}restrict ${pub}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — **남긴 것**(반증 2 · 14번 글 재확인 확정 C — 내가 다시 쟀다): 같은 Ed25519 키를 블롭 안쪽의 종류 이름만 별칭(ED25519)으로 적은 줄도 이 키의 줄로 알아보지 못한다 — 키를 글자로 견준다. 이 시험은 닫지 못한 것을 고정한다(닫으면 기대를 멈춤으로 바꾸고 docs/rules/focusmon.md 의 ‘남긴 것’ 을 고칠 것)', () => {
    // Ed25519 공개키 글 = string "ssh-ed25519" · string 공개키 32바이트. 안쪽 이름을 "ED25519" 로 적으면 base64 글자가 전부 달라지는데 sshd 는 같은 키로 읽는다
    //   (실제 sshd 7.4 · 7.7 · 9.6: from="10.9.9.9" 로 걸린 그 줄만 있을 때 거부 → 이 명령이 알림 없이 온전한 줄을 넣는다 → 세 판 모두 로그인 = 주소 제한이 풀린다. RSA 의 ‘RSA’ · ‘rsa-sha2-256’ · ‘rsa-sha2-512’ 도 7.4 · 9.6 이 같은 키로 읽는다 — 반증 2 실측 · 7.7 의 RSA 는 재지 못했다).
    //   포탈이 스스로 만드는 키(ECDSA P-256)에는 이 길이 없다(ECDSA 의 안쪽 별칭은 7.4 · 9.6 이 거부 — 실측). id_ed25519 · id_rsa 를 복사해 쓰는 포탈만 해당하고, OpenSSH 도구는 그런 줄을 만들지 않는다(손으로 만든 줄 — 다른 도구는 확인하지 못했다)
    const str = (b) => Buffer.concat([Buffer.from([0, 0, b.length >> 8, b.length & 255]), b]);
    const blob = (name) => Buffer.concat([str(Buffer.from(name)), str(Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255)))]).toString('base64'); // 되풀이되지 않는 32바이트(되풀이되면 base64 글자도 되풀이돼 두 글이 겹친다)
    const pub = `ssh-ed25519 ${blob('ssh-ed25519')} dvc-focusmon@node`; const same = blob('ED25519'); // 같은 키 · 다른 글자
    expect(blob('ssh-ed25519').length).toBe(68); expect(same.length).toBe(64); expect(same.slice(0, 20)).toBe('AAAAB0VEMjU1MTkAAAAg'); expect(same.includes(blob('ssh-ed25519').slice(-24))).toBe(false);
    const x = sandbox({ users: ['ops'] });
    try {
      const before = `from="10.9.9.9" ssh-ed25519 ${same} c\n`;
      fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
      const r = x.run('ops', { pub });
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${before}restrict ${pub}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 9판: 만료된 계정 · 사용 기간이 지난(바꿔야 하는) 비밀번호도 OK 앞에 알린다 — 만료된 계정은 어느 sshd 든, 비밀번호 쪽은 UsePAM yes 인 sshd 가 키 로그인도 거부한다(반증 8회차 3-3: 잠금 + 만료 계정은 잠금 알림의 처방만으로 로그인이 되지 않았다 · 실제 sshd 9.6 · 7.4 네 개로 확인) · 있는 계정은 바꾸지 않는다', () => {
    const DAY = 20000; // 가짜 date 가 말하는 오늘(1970-01-01 부터의 날 수) — 진짜 시각에 기대지 않는다
    const today = `if [ "$1" = +%s ]; then echo ${DAY * 86400 + 3600}; else exit 1; fi`;
    // 칸: 비밀번호 : 바꾼 날 : 최소 : 최대 : 경고 : 유예 : 만료일 :
    //   기대(공백으로 나눈 표지 — 나오는 순서대로): L = 잠금 · E = 만료됨 · e<N> = N일 뒤 만료 · P = 비밀번호 기간이 지남(바꿔야 함) · p<N> = N일 뒤에 기간이 지남
    const noteOf = (w) => (w === 'L' ? lockNote('ops') : w === 'E' ? expNote('ops') : w === 'P' ? ageNote('ops', DAY) : w[0] === 'e' ? expSoonNote('ops', Number(w.slice(1))) : ageSoonNote('ops', Number(w.slice(1))));
    for (const [tail, want] of [
      ['*:19000:0:99999:7:::', ''],
      ['*:19000:0:99999:7::20000:', 'E'], // 만료일 = 오늘 — PAM 은 그날부터 거부한다(실제 sshd)
      ['*:19000:0:99999:7::20001:', 'e1'], // 내일이 만료일 — 오늘은 된다(실제 sshd) · 미리 알린다
      ['*:19000:0:99999:7::23650:', 'e3650'], ['*:19000:0:99999:7::23651:', ''], // 미리 알리는 것은 3650일 안에 올 때만
      ['*:19000:0:99999:7::1:', 'E'], ['*:19000:0:99999:7::0:', 'E'],
      ['*:19000:0:99999:7::-1:', ''],
      // 앞에 0 이 붙은 수 · 수가 아닌 글 · 너무 긴 수는 견주지 않는다(셸 산술이 8진수로 읽거나 오류로 멈춘다 — OK 를 내지 못하고 끝나면 안 된다).
      //   이 칸들은 가짜 getent 가 적힌 그대로 찍은 것이다 — 진짜 glibc getent 는 앞의 0 · + 를 고쳐 찍고 글 · 음수가 든 줄은 내지 않는다(2.39 기준 — 2.17 은 음수를 빈 칸으로 읽는다: 반증 9회차 재확인 4-3 · 실제 서버의 행동이 아니라 ‘죽지 않는다’ 는 방어 시험)
      ['*:19000:0:99999:7::01:', ''], ['*:19000:0:99999:7::08:', ''], ['*:19000:0:99999:7::12345678:', ''], ['*:19000:0:99999:7::1x:', ''], ['*:19000:0:99999:7:: 1:', ''],
      ['*:0:0:99999:7:::', 'P'], // 다음 로그인에 바꾸기(chage -d 0)
      ['*:19910:0:90:7:::', 'p1'], // 딱 90일째 — 아직 아니다(지난 날 수가 최대보다 **클** 때) · 내일 지난다
      ['*:19909:0:90:7:::', 'P'],
      ['*:19911:0:90:7:::', 'p2'], ['*:20000:0:90:7:::', 'p91'], // 오늘 바꾼 비밀번호 · 최대 90 — 91일 뒤
      ['*:20000:0:3649:7:::', 'p3650'], ['*:20000:0:3650:7:::', ''], // 미리 알리는 것은 3650일 안에 올 때만
      ['*:19909:0::7:::', ''], ['*:19909:0:-1:7:::', ''], // 최대 칸이 비었거나 -1 — 기간 없음
      // 바꾼 날 칸이 **빈** 계정(이미지 · 설치기가 만든 계정) — pam_unix 는 빈 칸을 -1 로 읽는다: 최대가 오늘 일 수 이하면 UsePAM yes 가 키 로그인을 닫는다
      //   (반증 9회차 확정 1 — 9판 초안은 알리지 않았고 이 표가 그 틀린 가정을 고정하고 있었다 · 실제 sshd 9.6 · 7.4 로 경계 확인: 최대 = 오늘 → 닫힘 · 오늘 + 1 → 열림)
      ['*::0:90:7:::', 'P'], ['*::0:20000:7:::', 'P'], ['*::0:20001:7:::', 'p1'], ['*::0:0:7:::', 'P'], ['*::0:23650:7:::', 'p3650'], ['*::0:23651:7:::', ''],
      ['*::0::7:::', ''], ['*::0:99999:7:::', ''], ['*::0:-1:7:::', ''], ['*::0:090:7:::', ''],
      ['*:20005:0:90:7:::', 'p96'], // 바꾼 날이 앞날(시계가 틀린 서버) — 지금은 PAM 이 기간을 보지 않는다 · 그날부터 91일째에 지난다
      ['*:019909:0:90:7:::', ''], ['*:19909:0:090:7:::', ''], ['*:19909:0:08:7:::', ''], ['*:19909:0:9x:7:::', ''], ['*:1x:0:90:7:::', ''], ['*:123456789:0:90:7:::', ''],
      // 자릿수 상한 — 20자리 수가 든 칸은 견주지 않는다(dash 는 그런 수의 산술에서 죽는다 · 반증 9회차: 상한을 푼 변이가 살아남았다)
      ['*:99999999999999999999:0:90:7:::', ''], ['*:19909:0:99999999999999999999:7:::', ''], ['*:19000:0:99999:7::99999999999999999999:', ''], ['*::0:99999999999999999999:7:::', ''],
      ['*:19999:0:0:7:::', 'P'], ['*:20000:0:0:7:::', 'p1'], // 최대 0
      ['!:0:0:90:7::1:', 'L E P'], // 셋 다 — 잠금 · 만료 · 비밀번호 순서
      ['!!:19909:0:90:7::1', 'L E P'], // 끝 칸이 없는 줄
      ['!:19950:0:90:7::20030:', 'L e30 p41'], // 미리 알림 둘 — 같은 순서
      ['$6$salt$hash:19909:0:90:7:10:19999:x', 'E P'],
      // 비밀번호 칸이 비었거나 한 글자여도 뒤 칸이 밀리지 않는다(해시를 잘라 내는 sed 가 쌍점을 먹지 않는다)
      [':19909:0:90:7:::', 'P'], [':19000:0:99999:7::1:', 'E'], [':19910:0:90:7:::', 'p1'], ['x:19909:0:90:7::1:', 'E P'], ['!:19910:0:90:7:::', 'L p1'],
      // getent 가 줄을 둘 내면(진짜 glibc getent 는 한 줄만 낸다 — 2.17 은 실측 · 2.39 는 가정) 칸마다 두 줄이 된다: 수로 받지 않는다(받으면 산술에서 죽어 OK 가 나오지 않는다 · 반증 9회차 확정 2)
      ['*:1:0:5:7:::\nops:*:1:0:5:7:::', ''], ['*:19000:0:99999:7::1:\nops:*:19000:0:99999:7::1:', ''], ['!:0:0:90:7::1:\nops:!:0:0:90:7::1:', 'L'],
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        x.shadow('ops', tail); x.date(today);
        const notes = want.split(' ').filter(Boolean).map(noteOf);
        const r = x.run('ops');
        expect(r.code, `${tail}: ${r.out}`).toBe(0); expect(r.lines, tail).toEqual([...notes, 'OK: key installed for ops']);
        expect(x.calls(), tail).toEqual(['runuser -u ops --']); // 계정은 바꾸지 않는다(chage · usermod 를 부르지 않는다)
        const r2 = x.run('ops');
        expect(r2.code).toBe(0); expect(r2.lines, tail).toEqual([NOTE, ...notes, 'OK: key installed for ops']);
      } finally { x.done(); }
    }
    // 오늘을 알 수 없으면(date 가 실패 · 수가 아닌 글 · 빈 글 · 0 으로 시작 · 너무 긴 수) 날짜 판정은 하지 않는다 — 잠금 알림은 그대로 · OK 까지 간다(산술 오류로 죽지 않는다)
    //   date 가 줄을 둘 내도(가정) 수로 받지 않는다 — 받으면 날 수를 셈하다 죽는다(확정 2)
    for (const body of ['exit 1', 'echo %s', 'echo', 'echo 08', 'echo 0', 'echo -5', 'echo 1728003600x', 'echo 9999999999999999999999', 'echo "17 28"', 'printf "5\\n5\\n"', 'printf "1728003600\\n5\\n"']) {
      // shadow 줄은 넷(반증 9회차 재확인 4-1 — 바꾼 날 0 인 줄 하나만 쓰던 때는 ‘바꾼 날 0 갈래만 막는’ 변이가 살아남았다):
      //   바꾼 날이 0 · 빈 칸 · 수인 줄, 만료일이 곧 오는 줄 모두 — 오늘을 모르면 날 수를 말하지 않는다(‘in 90 day(s)’ 같은 틀린 예고를 내지 않는다)
      for (const [line, notes] of [['!:0:0:90:7::1:', [lockNote('ops')]], ['*::0:90:7:::', []], ['*:5:0:90:7:::', []], ['*:19000:0:99999:7::100:', []]]) {
        const x = sandbox({ users: ['ops'] });
        try {
          x.shadow('ops', line); x.date(body);
          const r = x.run('ops');
          expect(r.code, `${body} · ${line}: ${r.out}`).toBe(0); expect(r.lines, `${body} · ${line}`).toEqual([...notes, 'OK: key installed for ops']);
        } finally { x.done(); }
      }
    }
    // 진짜 date 로도 — 1970 년에 바꾼 비밀번호 · 1970 년에 만료된 계정(날 수는 실행한 날이라 앞뒤 하루를 받아들인다)
    let x = sandbox({ users: ['ops'] });
    try {
      x.shadow('ops', '*:1:0:90:7::1:');
      const r = x.run('ops'); const d = Math.floor(Date.now() / 86400000);
      expect(r.code, r.out).toBe(0); expect(r.lines.length, r.out).toBe(3); expect(r.lines[0]).toBe(expNote('ops')); expect([d - 1, d, d + 1].map((n) => ageNote('ops', n))).toContain(r.lines[1]); expect(r.lines[2]).toBe('OK: key installed for ops');
    } finally { x.done(); }
    // shadow 를 읽지 못하는 계정(LDAP · SSSD) — 알림 없음
    x = sandbox({ users: ['ops'] });
    try { x.date(today); const r = x.run('ops'); expect(r.code).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); } finally { x.done(); }
    // 비밀번호 해시는 이 셸에 들어오지 않는다 — 명령을 추적(-x)으로 돌려 변수 대입 · 명령 인자 어디에도 해시 · 솔트가 없음을 본다
    //   (칸 전체를 변수에 담아 printf 로 넘기면, printf 가 내장 명령이 아닌 sh 에서는 그 인자가 ps 에 보인다). UTF-8 로캘 + 깨진 바이트가 낀 칸에서도 같다(sed 를 LC_ALL=C 로 돌린다)
    for (const sh of shells) {
      for (const [field, env] of [['!$6$SALTsalt$HASHhashTAIL', {}], ['$6$SALTsalt$HASHhashTAIL', {}], [Buffer.concat([Buffer.from('!$6$SALTsalt'), Buffer.from([0xff]), Buffer.from('HASHhashTAIL')]), { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' }]]) {
        x = sandbox({ users: ['ops'] });
        try {
          fs.mkdirSync(path.join(x.sb, 'shadow')); fs.writeFileSync(path.join(x.sb, 'shadow', 'ops'), Buffer.concat([Buffer.from(field), Buffer.from(':0:0:90:7::1:')])); x.date(today);
          const r = x.run('ops', { env, edit: (c) => c.replace("sh <<':'\n", `${sh} -x <<':'\n`) });
          const locked = String(field).startsWith('!');
          expect(r.code, r.out).toBe(0); expect(r.so, `${sh} ${field}`).toEqual([...(locked ? [lockNote('ops')] : []), expNote('ops'), ageNote('ops', DAY), 'OK: key installed for ops']);
          expect(r.out).toMatch(/^\+ U=ops$/m); // 추적이 켜져 있다 — 관으로 이어진 명령(getent | sed)의 추적 줄은 두 프로세스가 같이 써서 섞인다: 혼자 도는 대입 줄로 본다
          for (const secret of ['HASHhash', 'hashTAIL', 'SALTsalt']) expect(r.out, `${sh} ${secret}`).not.toContain(secret);
        } finally { x.done(); }
      }
    }
    // 실패로 끝나면 이 알림들도 없다 · 새로 만든 계정은 명령이 사용 기간 · 만료를 풀어 두므로(chage) 알림이 없다
    x = sandbox({ users: ['ops'] });
    try {
      x.shadow('ops', '!:0:0:90:7::1:'); x.date(today);
      const r = x.run('ops', { edit: (c) => c.replace(`\nKEY=${TYPE}:${BLOB}\n`, `\nKEY=${TYPE}:${BLOB.slice(1)}\n`) });
      expect(r.code).toBe(1); expect(r.lines).toEqual([KEY_MISMATCH]);
    } finally { x.done(); }
    x = sandbox();
    try {
      fs.writeFileSync(path.join(x.sb, 'shadow-on'), ''); x.date(today);
      const r = x.run('dvcmon');
      expect(r.code, r.out).toBe(0); expect(r.so).toEqual(['OK: key installed for dvcmon']);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 8판: 잠긴 계정(비밀번호 칸이 ! 로 시작)이면 OK 앞에 알린다 — UsePAM no 인 sshd 는 잠긴 계정의 키 로그인도 거부한다(반증 7회차 1-1 — 예전 명령이 만든 계정이 그렇다 · 실제 sshd 9.6 · 7.4 로 확인: OK 인데 거부) · 있는 계정은 바꾸지 않는다', () => {
    for (const [field, locked] of [['!', true], ['!!', true], ['!$6$salt$hash', true], ['!*', true], ['*', false], ['$6$salt$hash', false], ['', false], ['x', false], ['*!', false], ['$6$a!b', false], [' !', false]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        x.shadow('ops', field);
        const r = x.run('ops');
        expect(r.code, JSON.stringify(field)).toBe(0); expect(r.lines, JSON.stringify(field)).toEqual([...(locked ? [lockNote('ops')] : []), 'OK: key installed for ops']);
        // 계정은 바꾸지 않는다 — usermod 를 부르지 않는다
        expect(x.calls(), field).toEqual(['runuser -u ops --']);
        // 한 번 더(키가 이미 있다) — 알림은 그대로 OK 바로 앞이다
        const r2 = x.run('ops');
        expect(r2.code).toBe(0); expect(r2.lines, JSON.stringify(field)).toEqual([NOTE, ...(locked ? [lockNote('ops')] : []), 'OK: key installed for ops']);
      } finally { x.done(); }
    }
    // 실패로 끝나면 이 알림도 없다(FAIL 한 줄) — OK 가 나올 때만 OK 바로 앞에 낸다
    let x = sandbox({ users: ['ops'] });
    try {
      x.shadow('ops', '!!');
      const r = x.run('ops', { edit: (c) => c.replace(`\nKEY=${TYPE}:${BLOB}\n`, `\nKEY=${TYPE}:${BLOB.slice(1)}\n`) });
      expect(r.code).toBe(1); expect(r.lines).toEqual([KEY_MISMATCH]);
    } finally { x.done(); }
    // 새로 만든 계정 — useradd 뒤의 칸은 ‘!!’ 이고 usermod -p 가 ‘*’ 로 바꾼다: 알림 없음. usermod 가 실패하면 WARN 뒤에 이 알림이 까닭을 말한다
    for (const [failUsermod, want] of [[false, ['OK: key installed for dvcmon']], [true, ['WARN: usermod -p failed', lockNote('dvcmon'), 'OK: key installed for dvcmon']]]) {
      x = sandbox();
      try {
        fs.writeFileSync(path.join(x.sb, 'shadow-on'), ''); if (failUsermod) fs.writeFileSync(path.join(x.sb, 'fail-usermod'), '');
        const r = x.run('dvcmon');
        expect(r.code, r.out).toBe(0); expect(r.so, String(failUsermod)).toEqual(want);
        expect(fs.readFileSync(path.join(x.sb, 'shadow', 'dvcmon'), 'utf8')).toBe(failUsermod ? '!!' : '*');
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 실패하면 거기서 멈추고 OK 가 나오지 않는다(예전: 끝난 것처럼 보였다)', () => {
    // 예전 명령이 남긴 root 소유 키 파일(그 계정은 쓰지 못한다) — 그 계정 권한으로 옮겨 두는 법을 알리고 멈춘다(파일은 그대로)
    let x = sandbox({ users: ['sbpadmin'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('sbpadmin')));
      fs.writeFileSync(x.keyFile('sbpadmin'), 'restrict OLD\n');
      x.rootOwned(x.keyFile('sbpadmin')); x.noChmod();
      const r = x.run('sbpadmin');
      const f = x.keyFile('sbpadmin');
      expect(r.code).not.toBe(0);
      expect(r.lines).toEqual([notOwned(f, 'sbpadmin')]);
      expect(r.out).not.toContain('OK:');
      expect(fs.readFileSync(f, 'utf8')).toBe('restrict OLD\n');
      // root 로 고치라고 권하지 않는다(반증 1-1 — chown 안내를 따르면 심링크 너머 남의 파일이 그 계정 소유가 됐다) · root 가 chown 하지도 않는다
      expect(r.out).not.toMatch(/chown/); expect(x.calls()).toEqual(['runuser -u sbpadmin --']);
    } finally { x.done(); }
    // .ssh 디렉터리가 그 계정 것이 아님 — 같은 안내(디렉터리 경로로)
    x = sandbox({ users: ['sbpadmin'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('sbpadmin')));
      x.rootOwned(path.dirname(x.keyFile('sbpadmin'))); x.noChmod();
      const r = x.run('sbpadmin');
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(path.dirname(x.keyFile('sbpadmin')), 'sbpadmin')]); expect(r.out).not.toContain('OK:');
    } finally { x.done(); }
    // 쓰기가 성공했으면 소유를 따지지 않는다(미리 막지 않는다 — uid 를 같이 쓰는 계정 · 숫자 비교 · 반증 1-2)
    x = sandbox({ users: ['shared'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('shared'))); x.rootOwned(path.dirname(x.keyFile('shared')));
      const r = x.run('shared');
      expect(r.code, r.out).toBe(0); expect(r.lines.at(-1)).toBe('OK: key installed for shared');
    } finally { x.done(); }
    // 홈 디렉터리가 없는 계정
    x = sandbox({ users: ['nohome'], homes: [] });
    try { const r = x.run('nohome'); expect(r.code).not.toBe(0); expect(r.out).toContain('FAIL: no home directory for nohome'); expect(r.out).not.toContain('OK:'); expect(x.calls()).toEqual([]); } finally { x.done(); }
    // useradd 실패(같은 이름의 그룹이 이미 있음 등) — 뒤 단계를 하지 않는다
    x = sandbox();
    try {
      fs.writeFileSync(path.join(x.sb, 'fail-useradd'), '');
      const r = x.run('dvcmon');
      // 8판(반증 7회차 D-7b): useradd 의 오류 줄 뒤에 FAIL 한 줄 — 예전에는 set -e 로 조용히 끝나 ‘FAIL 줄이 까닭’ 이라는 안내와 맞지 않았다
      expect(r.code).toBe(1); expect(r.so).toEqual([NO_USERADD('dvcmon')]); expect(r.out).toContain('useradd: group exists'); expect(r.out).not.toContain('OK:'); expect(x.calls()).toEqual(['useradd -m dvcmon']);
      expect(fs.existsSync(x.keyFile('dvcmon'))).toBe(false);
    } finally { x.done(); }
    // 9판(반증 8회차 8-2): useradd 가 0 이 아닌 값으로 끝났으면 **계정이 생겨 있어도** 멈춘다(그룹 · 홈이 반쯤 된 계정에 키를 넣고 OK 라고 하지 않는다) — 다시 실행하면 있는 계정으로 이어 간다
    x = sandbox();
    try {
      fs.writeFileSync(path.join(x.sb, 'fail-useradd-late'), '');
      const r = x.run('dvcmon');
      expect(r.code).toBe(1); expect(r.so).toEqual([NO_USERADD('dvcmon')]); expect(r.out).toContain('useradd: cannot open /etc/group'); expect(x.calls()).toEqual(['useradd -m dvcmon']);
      expect(fs.existsSync(path.join(x.sb, 'users', 'dvcmon'))).toBe(true); expect(fs.existsSync(x.keyFile('dvcmon'))).toBe(false);
      const r2 = x.run('dvcmon');
      expect(r2.code, r2.out).toBe(0); expect(r2.so).toEqual(['OK: key installed for dvcmon']); expect(x.calls()).toEqual(['useradd -m dvcmon', 'runuser -u dvcmon --']);
    } finally { x.done(); }
    // 안쪽(그 계정 권한) 단계가 돌지 못함(runuser 자체의 실패 — 안쪽이 까닭을 말하지 못했다) — 종료값을 알리고 OK 없음
    x = sandbox({ users: ['ro'] });
    try { fs.writeFileSync(path.join(x.sb, 'fail-runuser'), ''); const r = x.run('ro'); expect(r.code).not.toBe(0); expect(r.lines).toEqual([noRun('ro', 1)]); expect(r.out).not.toContain('OK:'); expect(fs.existsSync(x.keyFile('ro'))).toBe(false); } finally { x.done(); }
    // root 가 아니면 아무것도 하지 않는다
    x = sandbox({ users: ['ops'] });
    try { fs.writeFileSync(path.join(x.sb, 'notroot'), ''); const r = x.run('ops'); expect(r.code).not.toBe(0); expect(r.lines).toEqual(['FAIL: run this as root']); expect(x.calls()).toEqual([]); expect(fs.existsSync(path.dirname(x.keyFile('ops')))).toBe(false); } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — .ssh 는 만드는 순간부터 700 이다(뒤의 chmod 에 기대지 않는다 — 만든 뒤 권한을 좁히기 전의 틈이 없다)', () => {
    // chmod 를 아무 일도 하지 않는 가짜로 바꿔, 디렉터리 권한이 mkdir -m 에서 오는지 본다. 그 계정이 만드는 길 · root 가 만드는 길(남이 못 쓰는 root 소유 홈) 둘 다
    for (const rootHome of [false, true]) {
      const x = sandbox({ users: ['mk'] });
      try {
        fs.writeFileSync(path.join(x.sb, 'bin', 'chmod'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
        if (rootHome) x.rootOwned(x.home('mk'));
        const r = x.run('mk', { pre: 'umask 022' });
        expect(r.code, r.out).toBe(0);
        expect(x.calls().some((c) => c.startsWith('chown ')), String(rootHome)).toBe(rootHome);
        expect(x.mode(path.dirname(x.keyFile('mk'))), String(rootHome)).toBe('700');
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 그 계정 것이면 권한부터 맞추고(읽기 전용 · 권한 없는 키 파일도 고쳐 쓴다 — 반증 3-3) · 같은 키가 있으면 쓰지 않고 · 넣어야 하는데 남의 것이면 쓰기 전에 조용히 멈춘다', () => {
    const dirOf = (x) => path.dirname(x.keyFile('ops'));
    // ⓐ root 가 일부러 관리하는 키 파일에 키 줄이 이미 있다(안내대로 손으로 넣은 서버) — 다시 돌려도 FAIL 이 아니다 · 오류 줄도 없다 · 아무것도 바꾸지 않는다
    let x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x), { mode: 0o755 }); fs.writeFileSync(x.keyFile('ops'), `${LINE}\n`, { mode: 0o644 });
      x.rootOwned(dirOf(x), x.keyFile('ops')); x.noChmod();
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
      expect(x.mode(x.keyFile('ops'))).toBe('644'); expect(x.mode(dirOf(x))).toBe('755');
    } finally { x.done(); }
    // ⓑ 그 계정 것이면 느슨한 권한을 좁힌다(키가 있어도 — 그룹 쓰기 가능한 .ssh · 키 파일은 서버 StrictModes 가 거부한다)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); fs.chmodSync(dirOf(x), 0o775);
      fs.writeFileSync(x.keyFile('ops'), `${LINE}\n`); fs.chmodSync(x.keyFile('ops'), 0o664);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(x.mode(dirOf(x))).toBe('700'); expect(x.mode(x.keyFile('ops'))).toBe('600');
    } finally { x.done(); }
    // ⓒ 그 계정 것인 읽기 전용(400) 파일에 키가 없다 — 권한을 고쳐서 넣는다(예전 판: code 85 로 멈췄다)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 OTHERKEY o@o\n'); fs.chmodSync(x.keyFile('ops'), 0o400);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`ssh-ed25519 OTHERKEY o@o\n${LINE}\n`); expect(x.mode(x.keyFile('ops'))).toBe('600');
    } finally { x.done(); }
    // ⓓ 그 계정 것인 권한 없는(000) 파일에 키가 있다 — 읽게 고친 뒤에 본다(더 넣지 않는다)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); fs.writeFileSync(x.keyFile('ops'), `${LINE}\n`); fs.chmodSync(x.keyFile('ops'), 0o000);
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual([NOTE, 'OK: key installed for ops']);
      expect(x.mode(x.keyFile('ops'))).toBe('600'); expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
    } finally { x.done(); }
    // ⓔ 넣어야 하는데 .ssh 가 그 계정 것이 아니다 — 쓰기 전에 멈춘다: 셸 오류 줄(cannot create · chmod: …) 없이 FAIL 한 줄 · 파일을 만들지 않는다
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); x.rootOwned(dirOf(x)); x.noChmod();
      const r = x.run('ops');
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(dirOf(x), 'ops')]);
      expect(fs.existsSync(x.keyFile('ops'))).toBe(false);
    } finally { x.done(); }
    // ⓕ 넣어야 하는데 키 파일이 남의 것이다 — 누구나 쓸 수 있는(666) 파일이어도 덧붙이지 않는다(반증 e5: 예전 판은 줄을 붙인 뒤에 FAIL 이라고 했다)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 OTHERKEY o@o\n'); fs.chmodSync(x.keyFile('ops'), 0o666);
      x.rootOwned(x.keyFile('ops')); x.noChmod();
      for (let i = 0; i < 2; i++) {
        const r = x.run('ops');
        expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(x.keyFile('ops'), 'ops')]);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe('ssh-ed25519 OTHERKEY o@o\n');
      }
    } finally { x.done(); }
    // ⓖ 그 계정 것인데도 권한을 못 바꾼다(읽기 전용 파일 시스템 · 변경 금지 속성) — 남의 것이라고 하지 않고 까닭 후보를 알린다
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); x.noChmod();
      const r = x.run('ops');
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([noMode(x.keyFile('ops'), 'ops')]);
      expect(fs.existsSync(x.keyFile('ops'))).toBe(false);
    } finally { x.done(); }
    // ⓗ .ssh 는 그 계정 것(권한이 맞춰진다)이고 **키 파일만** 남의 것(666)이다 — 키 파일의 chmod 실패 하나만으로도 쓰기 전에 멈춘다
    //    (ⓕ 는 .ssh 의 chmod 도 같이 실패해, 키 파일 쪽 표시를 지운 변이가 살아남았다 — 반증 5회차 X9)
    x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(dirOf(x)); fs.chmodSync(dirOf(x), 0o755);
      fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 OTHERKEY o@o\n'); fs.chmodSync(x.keyFile('ops'), 0o666);
      x.otherOwned(x.keyFile('ops'));
      fs.writeFileSync(path.join(x.sb, 'bin', 'chmod'), '#!/bin/sh\ncase "$2" in */authorized_keys) echo "chmod: changing permissions: Operation not permitted" >&2; exit 1;; esac\nPATH=${PATH#*:} chmod "$@"\n', { mode: 0o755 });
      for (let i = 0; i < 2; i++) {
        const r = x.run('ops');
        expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(x.keyFile('ops'), 'ops')]);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe('ssh-ed25519 OTHERKEY o@o\n');
      }
      expect(x.mode(dirOf(x))).toBe('700'); expect(x.mode(x.keyFile('ops'))).toBe('666');
    } finally { x.done(); }
    // ⓘ root 가 관리하는 키 파일에 같은 키가 서버가 못 읽을 수 있는 꼴(탭)로 있다 — 넣지 못하므로 ‘넣었다’ 는 알림 없이 FAIL 한 줄(반증 5-3 — 예전: ‘adding a clean line’ 알림 뒤에 FAIL)
    x = sandbox({ users: ['ops'] });
    try {
      const tabbed = `restrict ${TYPE}\t${BLOB} c\n`;
      fs.mkdirSync(dirOf(x), { mode: 0o755 }); fs.writeFileSync(x.keyFile('ops'), tabbed, { mode: 0o644 });
      x.rootOwned(dirOf(x), x.keyFile('ops')); x.noChmod();
      const r = x.run('ops');
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(dirOf(x), 'ops')]);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(tabbed);
    } finally { x.done(); }
  });

  // root 로 도는 시험 환경에서는 -r 이 늘 참이라 볼 수 없다(CI 는 root 가 아니다) — 실제 계정으로도 확인했다(docs/rules/focusmon.md)
  it.runIf(posix && nonRoot)('실제 실행 — 그 계정이 읽지 못하는 남의 키 파일은 읽으려 들지 않는다(grep · sed 의 ‘Permission denied’ 줄이 섞이지 않는다) · 쓰기 전에 멈춘다', () => {
    const x = sandbox({ users: ['ro'] });
    const f = x.keyFile('ro');
    try {
      fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, `${LINE}\n`); fs.chmodSync(f, 0o000);
      x.rootOwned(f); x.noChmod();
      const r = x.run('ro');
      expect(r.code).not.toBe(0); expect(r.lines).toEqual([notOwned(f, 'ro')]);
    } finally { fs.chmodSync(f, 0o600); x.done(); }
    // 그 계정이 쓸 수 없는 홈(555)에는 .ssh 를 만들지 못한다 — mkdir 의 오류 줄 없이 까닭 한 줄(실제 mkdir 실패 — root 로는 볼 수 없다)
    const y = sandbox({ users: ['ro'] });
    try {
      fs.chmodSync(y.home('ro'), 0o555);
      const r = y.run('ro');
      expect(r.code).not.toBe(0);
      expect(r.lines).toEqual([`FAIL: ro could not create ${path.dirname(y.keyFile('ro'))} - check the owner and mode of ${y.home('ro')}`]);
    } finally { fs.chmodSync(y.home('ro'), 0o755); y.done(); }
    // 들어갈 수 없는 홈(000) — cd 의 오류 줄 없이 까닭 한 줄
    const z = sandbox({ users: ['ro'] });
    try {
      fs.chmodSync(z.home('ro'), 0o000);
      const r = z.run('ro');
      expect(r.code).not.toBe(0);
      expect(r.lines).toEqual([`FAIL: ro cannot enter ${z.home('ro')} - check the owner and mode of that directory`]);
    } finally { fs.chmodSync(z.home('ro'), 0o755); z.done(); }
    // 반증 9회차(반증 2 · 시험의 빈 곳 ④): 읽을 수 없는 authorized_keys2(000)는 열려 들지 않는다 — 셸의 ‘cannot open’ 줄이 섞이지 않고 평소처럼 넣는다(sshd 도 그 계정으로 읽으니 그 파일을 읽지 못한다 — 실제 sshd 두 판)
    const w = sandbox({ users: ['ro'] });
    const f2 = `${w.keyFile('ro')}2`;
    try {
      fs.mkdirSync(path.dirname(f2)); fs.writeFileSync(f2, `from="10.0.0.1" ${PUB}\n`); fs.chmodSync(f2, 0o000);
      const r = w.run('ro');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ro']); expect(fs.readFileSync(w.keyFile('ro'), 'utf8')).toBe(`${LINE}\n`);
    } finally { fs.chmodSync(f2, 0o600); w.done(); }
  });

  it.runIf(posix)('실제 실행 — OK 는 홈 · .ssh · 키 파일이 서버(StrictModes)가 받는 소유 · 권한일 때만 나온다(키가 이미 있던 경우도 — 반증 3-2: 예전 판은 NOTE + OK 인데 로그인은 거부) · 아니면 그 경로를 알리고 FAIL', () => {
    const dirOf = (x) => path.dirname(x.keyFile('ops'));
    // 홈의 권한 — 그룹 · 다른 사용자가 쓸 수 있으면 키는 들어가지만 OK 가 아니다(예전 판: WARN 뒤에 OK)
    for (const [m, bad] of [[0o775, true], [0o757, true], [0o777, true], [0o755, false], [0o700, false], [0o750, false]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.chmodSync(x.home('ops'), m);
        const r = x.run('ops');
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), m.toString(8)).toBe(`${LINE}\n`);
        if (bad) {
          expect(r.code, m.toString(8)).not.toBe(0); expect(r.lines.length, r.out).toBe(1);
          expect(r.lines[0].startsWith(strict(x.home('ops'))), r.out).toBe(true); expect(r.lines[0].endsWith(STRICT_TAIL), r.out).toBe(true);
        } else { expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']); }
      } finally { x.done(); }
    }
    // 소유 — root 나 그 계정 것이 아니면 서버가 거부한다: 제3자 소유 홈(키는 새로 들어감)
    let x = sandbox({ users: ['ops'] });
    try {
      x.otherOwned(x.home('ops'));
      const r = x.run('ops');
      expect(r.code).not.toBe(0); expect(r.lines.length, r.out).toBe(1); expect(r.lines[0].startsWith(strict(x.home('ops')))).toBe(true);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
    } finally { x.done(); }
    // 같은 키가 이미 든 키 파일 · .ssh 가 남의 것 — ‘이미 있음’ 만으로 OK 라고 하지 않는다
    for (const [what, setup, bad] of [
      ['제3자 소유 644 키 파일', (y) => { fs.chmodSync(y.keyFile('ops'), 0o644); y.otherOwned(y.keyFile('ops')); }, (y) => [y.keyFile('ops')]],
      ['root 소유 664 키 파일', (y) => { fs.chmodSync(y.keyFile('ops'), 0o664); y.rootOwned(y.keyFile('ops')); }, (y) => [y.keyFile('ops')]],
      ['root 소유 666 키 파일', (y) => { fs.chmodSync(y.keyFile('ops'), 0o666); y.rootOwned(y.keyFile('ops')); }, (y) => [y.keyFile('ops')]],
      ['root 소유 775 .ssh', (y) => { fs.chmodSync(dirOf(y), 0o775); y.rootOwned(dirOf(y)); }, (y) => [dirOf(y)]],
      ['제3자 소유 .ssh + 그룹 쓰기 홈(둘 다 알린다)', (y) => { y.otherOwned(dirOf(y)); fs.chmodSync(y.home('ops'), 0o775); }, (y) => [y.home('ops'), dirOf(y)]],
    ]) {
      x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(dirOf(x)); fs.writeFileSync(x.keyFile('ops'), `${LINE}\n`);
        setup(x); x.noChmod();
        const r = x.run('ops');
        const want = bad(x);
        expect(r.code, what).not.toBe(0); expect(r.out, what).not.toContain('OK:');
        expect(r.lines.length, `${what}: ${r.out}`).toBe(1 + want.length); expect(r.lines[0], what).toBe(NOTE);
        want.forEach((p, i) => { expect(r.lines[1 + i].startsWith(strict(p)), `${what}: ${r.out}`).toBe(true); expect(r.lines[1 + i].endsWith(STRICT_TAIL), what).toBe(true); });
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), what).toBe(`${LINE}\n`);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 확인은 서버가 보는 눈으로: 심링크를 따라가고(홈이 심링크인 계정 — 반증 4-3) · 그 계정 권한으로 본다(root 가 홈 안을 못 보는 NFS — 반증 4-4) · 예전: 로그인은 되는데 FAIL', () => {
    // ⓐ 홈이 심링크(/home/ops → /data/home/ops — 홈을 다른 볼륨에 둔 서버). 가짜 getent 는 심링크 경로를 홈으로 준다
    let x = sandbox({ users: ['ops'] });
    try {
      const real = path.join(x.sb, 'data-ops');
      fs.renameSync(x.home('ops'), real); fs.symlinkSync(real, x.home('ops'));
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']);
      expect(fs.readFileSync(path.join(real, '.ssh', 'authorized_keys'), 'utf8')).toBe(`${LINE}\n`);
      expect(x.mode(path.join(real, '.ssh'))).toBe('700');
      expect(x.calls()).toEqual(['runuser -u ops --']); // 심링크 홈에는 root 가 .ssh 를 만들지 않는다(심링크 너머를 root 가 믿지 않는다)
      // 심링크 너머의 진짜 홈이 그룹 쓰기 가능이면 서버가 거부한다 — 따라가서 본 값으로 말한다
      fs.chmodSync(real, 0o775);
      const r2 = x.run('ops');
      expect(r2.code).not.toBe(0); expect(r2.lines.length, r2.out).toBe(2); expect(r2.lines[0]).toBe(NOTE);
      expect(r2.lines[1].startsWith(strict(x.home('ops'))), r2.out).toBe(true); expect(r2.lines[1]).toContain('drwxrwxr-x');
    } finally { x.done(); }
    // ⓑ 확인하는 stat 은 runuser 안쪽(그 계정 권한)에서 돈다 — root 쪽에는 없다(root 가 NFS root_squash 홈 안을 못 봐도 판정이 같다)
    x = sandbox({ users: ['ops'] });
    try {
      const c = installCommand(PUB, 'ops');
      const inner = c.slice(c.indexOf("/bin/sh -c '"), c.indexOf("' sh \"$H\" \"$U\" \"$N\" \"$KEY\" <<'DVC_KEY_LINE'"));
      expect(inner.length).toBeGreaterThan(2000);
      const outer = c.replace(inner, '');
      expect(inner).toMatch(/stat -L -c %u%A "\$P" 2>\/dev\/null\)" in 0\[d-\]\?\?\?\?-\?\?-\?\|"\$N"\[d-\]\?\?\?\?-\?\?-\?\)/);
      expect(outer.match(/stat /g)).toEqual(['stat ']); expect(outer).toMatch(/case "\$\(stat -c %u%A "\$H"\)" in 0d/);
      // 실제 실행: root 쪽 stat 이 홈 안(.ssh · 키 파일)에서 실패해도 결과가 같다 — 가짜 stat 을 ‘runuser 밖에서는 홈 안을 못 본다’ 로 바꾼다
      const stub = fs.readFileSync(path.join(x.sb, 'bin', 'stat'), 'utf8');
      const head = '#!/bin/sh\nSB=${0%/bin/*}\n'; expect(stub.startsWith(head)).toBe(true);
      fs.writeFileSync(path.join(x.sb, 'bin', 'stat'), stub.replace(head, `${head}if [ ! -e "$SB/as-user" ]; then for a in "$@"; do case "$a" in */.ssh|*/.ssh/*) echo "stat: cannot stat: Permission denied" >&2; exit 1;; esac; done; fi\n`), { mode: 0o755 });
      fs.writeFileSync(path.join(x.sb, 'bin', 'runuser'), `${head}echo "runuser $1 $2 $3" >> "$SB/calls"\nshift 3\n: > "$SB/as-user"\n"$@"; rc=$?\nrm -f "$SB/as-user"\nexit $rc\n`, { mode: 0o755 });
      const r = x.run('ops');
      expect(r.code, r.out).toBe(0); expect(r.lines).toEqual(['OK: key installed for ops']);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — .ssh 나 authorized_keys 가 심링크면 멈춘다(그 너머의 남의 파일에 쓰지도 · 권한을 바꾸지도 않는다 — 반증 1-1)', () => {
    for (const which of ['dir', 'file']) {
      const x = sandbox({ users: ['victim', 'crafty'] });
      try {
        const vdir = path.dirname(x.keyFile('victim'));
        fs.mkdirSync(vdir, { mode: 0o755 }); fs.chmodSync(vdir, 0o755);
        fs.writeFileSync(x.keyFile('victim'), 'ssh-ed25519 VICTIMKEY v@v\n', { mode: 0o644 }); fs.chmodSync(x.keyFile('victim'), 0o644);
        if (which === 'dir') fs.symlinkSync(vdir, path.dirname(x.keyFile('crafty')));
        else { fs.mkdirSync(path.dirname(x.keyFile('crafty'))); fs.symlinkSync(x.keyFile('victim'), x.keyFile('crafty')); }
        const r = x.run('crafty');
        const s = path.dirname(x.keyFile('crafty'));
        expect(r.code, which).not.toBe(0);
        expect(r.lines, which).toEqual([which === 'dir' ? linkDir(s) : linkFile(s)]);
        expect(fs.readFileSync(x.keyFile('victim'), 'utf8')).toBe('ssh-ed25519 VICTIMKEY v@v\n');
        expect(x.mode(x.keyFile('victim'))).toBe('644'); expect(x.mode(vdir)).toBe('755');
        expect(x.calls()).toEqual(['runuser -u crafty --']);
      } finally { x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — .ssh 가 디렉터리가 아니거나 authorized_keys 가 보통 파일이 아니면(디렉터리 · FIFO) 읽지도 쓰지도 않고 멈춘다(FIFO 에서 멈춰 서지 않는다 · 셸 오류 줄 없음)', () => {
    for (const which of ['ssh-file', 'keys-dir', 'keys-fifo']) {
      const x = sandbox({ users: ['odd'] });
      try {
        const s = path.dirname(x.keyFile('odd'));
        if (which === 'ssh-file') fs.writeFileSync(s, 'x\n');
        else { fs.mkdirSync(s); if (which === 'keys-dir') fs.mkdirSync(x.keyFile('odd')); else expect(spawnSync('mkfifo', [x.keyFile('odd')]).status).toBe(0); }
        const t0 = Date.now();
        const r = x.run('odd');
        expect(Date.now() - t0, which).toBeLessThan(20000);
        expect(r.code, which).not.toBe(0);
        expect(r.lines, which).toEqual([which === 'ssh-file' ? linkDir(s) : linkFile(s)]);
        if (which === 'ssh-file') expect(fs.readFileSync(s, 'utf8')).toBe('x\n');
      } finally { x.done(); }
    }
    // 닫힌(000) .ssh 안의 심링크 · FIFO — 권한을 연 **뒤에** 본다(반증 4-6: 예전에는 닫힌 채로 봐서 검사를 지나쳤고, 심링크 너머 파일에 덧붙이거나 FIFO 에서 멈춰 섰다)
    for (const which of ['link', 'fifo']) {
      const x = sandbox({ users: ['odd'] });
      const s = path.dirname(x.keyFile('odd'));
      try {
        fs.mkdirSync(s); const notes = path.join(x.home('odd'), 'notes.txt'); fs.writeFileSync(notes, 'my notes\n');
        if (which === 'link') fs.symlinkSync(notes, x.keyFile('odd')); else expect(spawnSync('mkfifo', [x.keyFile('odd')]).status).toBe(0);
        fs.chmodSync(s, 0o000);
        const t0 = Date.now();
        const r = x.run('odd');
        expect(Date.now() - t0, which).toBeLessThan(20000);
        expect(r.code, which).not.toBe(0); expect(r.lines, which).toEqual([linkFile(s)]);
        expect(fs.readFileSync(notes, 'utf8')).toBe('my notes\n');
      } finally { fs.chmodSync(s, 0o700); x.done(); }
    }
  });

  it.runIf(posix)('실제 실행 — 까닭은 안쪽(그 계정 권한)이 한 줄로 말한다 · 안쪽이 돌지 못했으면 root 쪽이 종료값을 알린다(어느 쪽이든 OK 없음 · 셸 오류 줄 없음)', () => {
    // 안쪽이 FAIL 을 찍고 90 으로 끝나면 root 쪽은 줄을 더하지 않는다 · 그 밖의 종료값(runuser 가 없음 127 · PAM 거부 1 …)은 안쪽이 말하지 못한 것이다
    for (const [code, want] of [[90, () => []], [1, (u) => [noRun(u, 1)]], [127, (u) => [noRun(u, 127)]], [2, (u) => [noRun(u, 2)]]]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.writeFileSync(path.join(x.sb, 'bin', 'runuser'), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
        const r = x.run('ops');
        expect(r.code, String(code)).toBe(1); expect(r.lines, String(code)).toEqual(want('ops')); expect(r.out).not.toContain('OK:');
      } finally { x.done(); }
    }
    // 진짜 안쪽 스크립트: 들어갈 수 없는 홈 경로(없는 디렉터리를 홈이라고 넘긴다) — 셸의 cd 오류 줄이 섞이지 않는다
    const x = sandbox({ users: ['ops'] });
    try {
      const r = x.run('ops', { edit: (c) => { expect(c).toContain(`' sh "$H" "$U" "$N" "$KEY" <<'DVC_KEY_LINE'`); return c.replace(`' sh "$H" "$U" "$N" "$KEY" <<'DVC_KEY_LINE'`, `' sh "$H/none" "$U" "$N" "$KEY" <<'DVC_KEY_LINE'`); } });
      expect(r.code).toBe(1); expect(r.lines).toEqual([`FAIL: ops cannot enter ${x.home('ops')}/none - check the owner and mode of that directory`]);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — root 소유 홈: 남이 못 쓰는 홈이고 .ssh 가 없을 때만 root 가 만들어 넘긴다(반증 1-3) · 그 밖에는 root 가 손대지 않는다', () => {
    // ⓐ root 소유 755 · .ssh 없음 → root 가 mkdir + chown -h(숫자 uid:gid) 뒤 그 계정이 쓴다
    let x = sandbox({ users: ['svc'] });
    try {
      x.rootOwned(x.home('svc'));
      const r = x.run('svc');
      expect(r.code, r.out).toBe(0); expect(r.lines.at(-1)).toBe('OK: key installed for svc');
      expect(x.calls()).toEqual([`chown -h 1000:1001 ${path.dirname(x.keyFile('svc'))}`, 'runuser -u svc --']);
      expect(fs.readFileSync(x.keyFile('svc'), 'utf8')).toBe(`${LINE}\n`); expect(x.mode(path.dirname(x.keyFile('svc')))).toBe('700');
    } finally { x.done(); }
    // ⓑ root 소유지만 그룹 · **다른 사용자**가 쓸 수 있는 홈 — 그 안의 이름을 다른 계정이 바꿀 수 있다. root 는 만들지도 chown 하지도 않는다(그 계정이 만든다)
    //   (반증 6-4: ‘다른 사용자 쓰기’ 자리를 받아 주는 변이를 글 고정 시험만 잡았다 — 그룹 쓰기 775 만 돌려 봤다)
    for (const mode of [0o775, 0o757, 0o777, 0o1777]) {
      x = sandbox({ users: ['svc'] });
      try {
        x.rootOwned(x.home('svc')); fs.chmodSync(x.home('svc'), mode);
        const r = x.run('svc');
        expect(x.calls(), mode.toString(8)).toEqual(['runuser -u svc --']); expect(fs.readFileSync(x.keyFile('svc'), 'utf8')).toBe(`${LINE}\n`);
        // 그런 홈은 서버(StrictModes)도 거부한다 — 키는 들어갔지만 OK 가 아니다
        expect(r.code, mode.toString(8)).not.toBe(0); expect(r.lines.length, r.out).toBe(1); expect(r.lines[0].startsWith(strict(x.home('svc')))).toBe(true);
      } finally { x.done(); }
    }
    // ⓒ root 소유 홈 · .ssh 가 이미 있음(심링크 포함 — **가리키는 곳이 없는 심링크도**: [ -e ] 는 거짓이라 [ -L ] 을 따로 본다) → root 는 손대지 않는다
    for (const link of [false, true, 'dangling']) {
      x = sandbox({ users: ['svc', 'other'] });
      try {
        x.rootOwned(x.home('svc'));
        const dir = path.dirname(x.keyFile('svc')); const far = path.dirname(x.keyFile('other'));
        if (link === true) fs.mkdirSync(far);
        if (link) fs.symlinkSync(far, dir); else fs.mkdirSync(dir);
        const r = x.run('svc');
        expect(x.calls(), String(link)).toEqual(['runuser -u svc --']);
        expect(r.code === 0, String(link)).toBe(!link);
        // 심링크면 그 계정 쪽이 한 줄로 멈춘다 — 그 너머에 무엇도 만들지 않는다(끊긴 심링크의 대상 폴더도)
        if (link) { expect(r.lines, String(link)).toEqual([linkDir(dir)]); expect(fs.existsSync(far), String(link)).toBe(link === true); expect(fs.existsSync(x.keyFile('other')), String(link)).toBe(false); }
      } finally { x.done(); }
    }
    // ⓓ 그 계정 소유 홈 · .ssh 없음(보통의 경우) → root 가 만들지 않는다(그 계정이 만든다)
    x = sandbox({ users: ['ops'] });
    try { expect(x.run('ops').code).toBe(0); expect(x.calls()).toEqual(['runuser -u ops --']); } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 공개키 주석의 따옴표 · $( ) · 백틱은 명령 글에 들어가지 않는다(‘-’ 로 바뀐 줄이 들어간다)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      const marker = path.join(x.sb, 'pwned');
      const evil = `ssh-ed25519 ${BLOB} it's "$(touch ${marker})" \`touch ${marker}\` \\n`;
      const cmd = installCommand(evil, 'ops');
      const keyLine = cmd.split('\n').find((l) => l.startsWith('restrict '));
      // 키 줄에는 고른 글자만 남는다(따옴표 · $ · 괄호 · 백틱 · 역슬래시가 없다 — 낱말 touch 는 글자로만 남는다)
      expect(keyLine).toBe(installKeyLine(evil)); expect(/^[A-Za-z0-9+/= @._:-]+$/.test(keyLine), keyLine).toBe(true);
      const r = x.run('ops', { pub: evil });
      expect(r.code, r.out).toBe(0);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${keyLine}\n`);
      expect(fs.existsSync(marker)).toBe(false);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 공개키 글에 줄바꿈 · heredoc 끝 표지가 섞여도 끊기지 않는다(첫 줄만 쓴다)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      const marker = path.join(x.sb, 'pwned');
      for (const evil of [`${PUB}\nDVC_KEY_LINE\ntouch ${marker}\n`, `${PUB}\r\n:\r\ntouch ${marker}\r\n`, `${PUB}\n':'\ntouch ${marker}\n`, `${PUB}\nEOF\ntouch ${marker}\n`]) {
        const cmd = installCommand(evil, 'ops');
        expect(cmd.split('\n').filter((l) => l === 'DVC_KEY_LINE').length).toBe(1);
        expect(cmd.split('\n').filter((l) => l === ':').length).toBe(1); expect(cmd.split('\n').filter((l) => l === "':'").length).toBe(1);
        expect(cmd).not.toContain(marker); expect(cmd).not.toContain('touch');
        const r = x.run('ops', { pub: evil });
        expect(r.code, r.out).toBe(0);
        expect(fs.existsSync(marker)).toBe(false);
      }
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`${LINE}\n`);
    } finally { x.done(); }
  });

  it('명령 글 — sh 에 통째로 넘긴다 · 그룹 이름을 가정하지 않는다 · root 로 고치라고 권하지 않는다 · 전부 ASCII · 안내 글에 백틱 없음', () => {
    const c = installCommand(PUB, 'sbpadmin');
    const lines = c.split('\n');
    // root 의 셸이 무엇이든 sh 가 실행한다 · 운영자 셸에 set -e · 변수가 남지 않는다.
    //   끝 표지는 ':' — sh 계열은 ‘:’ 줄에서, csh 는 따옴표째인 ‘':'’ 줄에서 끝난다(실제 tcsh 로 확인: 이름 표지는 csh 에서 끝나지 않았다). 남는 줄은 두 셸 모두 빈 명령
    expect(lines[0]).toBe("sh <<':'"); expect(lines.at(-1)).toBe(':'); expect(lines.at(-2)).toBe("':'"); expect(lines.at(-3)).toBe('echo "OK: key installed for $U"');
    expect(lines.slice(1, -2).some((l) => l === ':' || l === "':'")).toBe(false);
    expect(lines[2]).toBe('set -e'); expect(lines[3]).toBe('U=sbpadmin');
    // 7판: 이 명령이 넣는 키(종류:블롭)를 맨 위에 한 번 더 싣는다 — **따옴표 없이**(고른 글자뿐 · 따옴표 짝이 하나 더 생기면 붙여 넣다 깨졌을 때 뒤의 글이 문자열로 삼켜진다)
    expect(lines[4]).toBe(`KEY=${TYPE}:${BLOB}`); expect(/^KEY=[A-Za-z0-9+/=.:@-]+$/.test(lines[4])).toBe(true);
    // 예전 결함의 모양이 돌아오지 않게: 계정 이름을 그룹으로 쓰는 install -g · chown 계정:계정 · ~계정 펼침
    expect(c).not.toMatch(/install -d/); expect(c).not.toMatch(/-g sbpadmin/); expect(c).not.toMatch(/chown [^\n]*sbpadmin:sbpadmin/); expect(c).not.toMatch(/~sbpadmin/);
    // 7판: 안쪽은 **빈 환경**에서 돈다(root 셸의 GREP_OPTIONS · 로케일 · 내보낸 함수가 판정에 닿지 않는다 — PATH 만 넘긴다) · 안쪽이 환경을 따로 손보지 않는다(한 가지 장치)
    expect(lines.filter((l) => l.startsWith('runuser '))).toEqual([`runuser -u "$U" -- env -i PATH="$PATH" LC_ALL=C /bin/sh -c '`]);
    expect(c).not.toMatch(/GREP_OPTIONS=|unset |export /);
    expect(c).toMatch(/H=\$\(getent passwd "\$U" \| cut -d: -f6\)/);
    // 소유는 숫자 uid 로 견준다(이름 %U 가 아니다 — 반증 1-2) · root 의 chown 은 남이 못 쓰는 root 소유 홈에 새로 만든 .ssh 하나뿐(-h)
    expect(c).not.toMatch(/stat -c %U/); expect(c).toMatch(/stat -c %u "\$P"/); expect(c).toMatch(/stat -L -c %u%A "\$P" 2>\/dev\/null\)" in 0\[d-\]\?\?\?\?-\?\?-\?\|"\$N"\[d-\]\?\?\?\?-\?\?-\?\)/);
    expect(c.match(/chown/g)).toEqual(['chown']); expect(c).toMatch(/0d\?\?\?\?-\?\?-\?\)\n {2}mkdir -m 700 "\$S" && chown -h "\$N:\$\(id -g "\$U"\)" "\$S"/);
    // 현재 폴더 · 상대 경로를 바꾸는 줄이 없다(줄이 따로 실행돼도 root 의 현재 폴더에 손대지 않는다) · umask 를 바꾸지 않는다
    expect(c).not.toMatch(/chmod [0-7]+ \.(\s|$)/m); expect(c).not.toMatch(/umask/); expect(c).not.toMatch(/\bcd \.ssh\b/);
    // 대화형 셸의 이력 확장(!) · 탭 완성에 걸리지 않는다 — ! 뒤는 공백이나 = 뿐 · 탭 없음
    expect(c).not.toMatch(/![^ =]/); expect(c).not.toContain('\t'); expect(lines.some((l) => l.startsWith('^'))).toBe(false);
    // 붙여 넣는 글 **전부** ASCII — 주석 줄도(반증 4-5: 한글 주석 줄이 bracketed paste 가 꺼진 bash + 8비트를 메타로 읽는 readline 에서 이력 명령을 불러 root 로 실행됐다)
    for (const l of lines) expect(/^[\x20-\x7e]*$/.test(l), l).toBe(true);
    expect(lines.filter((x) => x.startsWith('#')).length).toBe(7); expect(lines.filter((x) => /^ +# /.test(x)).length).toBe(17);
    // 안쪽(runuser 에 넘기는 작은따옴표 글)에는 작은따옴표가 없다 — 하나라도 있으면 글이 거기서 끊긴다
    const inner = c.slice(c.indexOf("/bin/sh -c '") + 12, c.indexOf("' sh \"$H\" \"$U\" \"$N\" \"$KEY\" <<'DVC_KEY_LINE'"));
    expect(inner.length).toBeGreaterThan(2000); expect(inner).not.toContain("'");
    // 끝 바이트는 줄 수로 본다($(tail -c 1) 은 NUL 을 버린다 — 반증 4-2) · 종류와 블롭 사이는 공백 한 칸(7.4 — 반증 4-1) · 옵션은 쓸 수 있는 글자만
    expect(c).toMatch(/\[ "\$\(tail -c 1 "\$F" \| wc -l\)" -eq 1 \]/); expect(c).not.toMatch(/-z "\$\(tail -c 1/);
    expect(c).toContain('\\{0,1\\}${T} ${B}\\( .*\\)\\{0,1\\}[[:space:]]*\\$"'); expect(c).toContain('"^\\([A-Za-z0-9=,$Y-]\\{1,\\}[[:blank:]]\\{1,\\}\\)\\{0,1\\}');
    // 6판(반증 5회차): 키 줄은 첫 비지 않은 줄 하나(5-1) · 무엇도 바꾸기 전에 본다(키 줄 → awk → cd → chmod 순) · NUL 표지는 0x01 과 겹치지 않는다(5-6) ·
    //   따옴표 글은 값 자리(= 뒤)에서만 지운다 · \" 는 표지로 남긴다(5-5)
    //   8판: 줄 앞의 공백 · 탭은 떼고 읽는다(sshd 도 건너뛴다 — 반증 7-1: 7판은 탭으로 시작하는 키 줄을 막았다)
    expect(inner).toContain('K=$(sed -n "/[^[:space:]]/{s/^[[:blank:]]*//;p;q;}")'); expect(inner).not.toContain('K=$(cat)');
    const at = (t) => { const i = inner.indexOf(t); expect(i, t).toBeGreaterThan(-1); return i; };
    expect(at('K=$(sed')).toBeLessThan(at('copy the command again')); expect(at('copy the command again')).toBeLessThan(at('command -v awk'));
    // 7판: 키 줄 판정 셋(꼴 → 맨 위 KEY 와 같은 키 → 옵션)이 모두 awk · cd · chmod 앞이다 · 키는 **글자 그대로** 견준다(길이 어림이 아니다)
    expect(at('is not: [options] type key comment')).toBeLessThan(at('[ "$T:$B" = "$4" ] || fail')); expect(at('[ "$T:$B" = "$4" ] || fail')).toBeLessThan(at('| known)" ] || {'));
    expect(at('| known)" ] || {')).toBeLessThan(at('command -v awk')); expect(inner).not.toMatch(/% 4/);
    expect(at('command -v awk')).toBeLessThan(at('cd "$H"')); expect(at('cd "$H"')).toBeLessThan(at('chmod 700'));
    expect(inner).toContain('nul() { tr "\\000\\001\\002" "\\001\\003\\003"; }'); expect(inner.match(/\btr "/g).length).toBe(1); expect(inner.match(/\bnul [<|]|\| nul\b/g).length).toBe(6); expect(inner.match(/\btr -d "\\0/g).length).toBe(2);
    // 8판: 줄의 손질(앞 공백 · 주석 줄 · \" 표지 · 값 줄이기)은 norm **하나**다 — 키 줄(C) · 모든 판이 읽는 줄(V) · 일부만 읽는 줄(G)이 같은 함수를 거친다
    //   (7판은 같은 글이 두 곳에 있었고 그 앞의 손질이 달랐다 — 반증 7-1 · 7-2). 키 줄도 파일 줄처럼 nul 을 거친다(진짜 0x01 · 0x02 가 표지로 읽히지 않게)
    expect(inner.split('-e "s/[\\\\]\\"/$Z/g" -e "s/=\\"[^\\"]*\\"/=$Y/g"').length).toBe(2);
    expect(inner).toContain('norm() { sed -e "s/$Z.*//" -e "s/^[[:blank:]]*//" -e "/^#/d" -e "s/[\\\\]\\"/$Z/g" -e "s/=\\"[^\\"]*\\"/=$Y/g"; }'); // 맨 앞: NUL 에서 끊는다(nul 을 거친 뒤라 \\001 = NUL) — \\" 표지를 남기기 **전**이어야 한다
    expect(inner.match(/\| norm\b/g).length).toBe(5); expect(inner).toContain('C=$(printf "%s\\n" "$K" | nul | norm)'); expect(inner).toContain('V=$(good | norm | grep -a "^'); expect(inner.match(/rows "\$1" \| norm \|/g).length).toBe(3);
    // 9판(반증 9회차 · 반증 2 확정 1): other 의 세 읽기는 **rows** 를 읽는다 — 파일의 줄(nul 그대로) + 빈 줄 + 7.7 까지의 sshd 가 새 줄로 읽는 ‘남은 것’(NUL 로 시작하는 16383바이트 조각들 뒤 · 조각보다 짧을 때만).
    //   보통 줄은 awk 를 거치지 않는다(nul < "$1" 이 rows 안에만 둘 — 앞의 것이 보통 줄이다)
    //   조각 읽기는 **hid 하나**이고 rows 만 부른다(12 · 13번 글에서는 ‘끝 줄 NUL’ 가드도 불렀다 — 14번 글의 가드는 읽기 모형을 쓰지 않는다)
    expect(inner).toContain('hid() { awk -v z="$Z" "{ n = length(\\$0); p = 1; while (p + 16382 <= n && substr(\\$0, p, 1) == z) p += 16383; if (p > 1 && n - p < 16382) print substr(\\$0, p) }"; }');
    expect(inner).toContain('rows() { nul < "$1"; echo; nul < "$1" | hid; }');
    //   14번 글(반증 2 · 13번 글 재확인 — 실제 7.7 로 확정): ‘끝 줄 NUL’ 가드는 sshd 가 무엇을 키로 읽는지 흉내 내지 않는다 — 마지막 줄에 ‘NUL 아닌 바이트 40개 이상 + 바로 뒤 NUL’ 이 있는지만 본다.
    //   그래서 가드에는 hid · 글자 지우기 · AAAA 가 없다(되살리면 판마다 다른 읽기 규칙에 다시 묶인다 — 12 · 13 · 14번 글이 그 자리에서 한 번씩 놓쳤다)
    expect(inner).toContain('    [ ! -s "$F" ] || [ "$(tail -c 1 "$F" | wc -l)" -eq 1 ] || ! tail -n 1 "$F" | nul | grep -aq "[^$Z]\\{40\\}$Z" ||\n');
    expect(inner).not.toContain(' AAAA[^$Z]*$Z'); expect(inner.match(/\\\{40\\\}/g).length).toBe(1);
    expect(inner.match(/tr -d "\\011\\013\\014\\015"/g).length).toBe(1); expect(inner).toContain('| tr -d "\\011\\013\\014\\015" | gm; } | grep -av');
    expect(inner).toContain('Decide by hand: if no key on that line is still wanted, delete the line; if one is, replace the whole line with that key entry alone (its options if it has any, type, key, comment), with no NUL bytes and with a line end. Adding only a line end, or the key again on a new line below, is not enough while the NUL bytes stay. Then run this again"');
    expect(inner).not.toContain('remove the NUL bytes'); expect(inner).not.toContain('rewrite that line as just'); expect(inner).not.toContain('if not, delete the line');
    //   가드의 자리(반증 2 · 14번 글 재확인 확정 A): **넣는 갈래 안** — 폴더를 만든 뒤 · 쓰기 바로 앞. 갈래 앞으로 옮기면 이 키가 이미 있는 서버에서 다시 돌릴 때 멈춘다(위 ‘실제 실행’ 의 행이 본다)
    expect(inner).toContain('- check the owner and mode of $H"\n    # sshd up to 7.7 takes a last line with no line end'); expect(inner).toContain('Then run this again"\n    W=0; Q=0\n');
    expect(at('  if [ "$A" = 0 ]; then')).toBeLessThan(at('tail -n 1 "$F"')); expect(at('tail -n 1 "$F"')).toBeLessThan(at('W=0; Q=0'));
    expect(inner.match(/\| hid\b/g).length).toBe(1); expect(inner.match(/tail -n 1 "\$F"/g).length).toBe(1); expect(inner.match(/p \+= 16383/g).length).toBe(1);
    expect(inner.match(/nul < "\$1"/g).length).toBe(2); expect(inner.match(/\bawk -v z=/g).length).toBe(2); // good · hid — awk 를 부르는 곳은 둘뿐이다
    expect(inner.match(/\bsed /g).length).toBe(4); // norm · opts · 키 줄 읽기 · other 의 ‘첫 칸 뒤를 공백 하나로’ — 손질하는 sed 가 따로 더 있지 않다
    // 옵션 이름은 sshd 가 아는 것만 ‘읽는 줄’ 이다(대소문자 무시 — grep -i 는 옵션 덩이를 보는 둘째 단계에만: 블롭은 대소문자를 가린다)
    //   ‘그대로 둠’ 은 7.4 부터 9.x 까지 모든 sshd 가 읽는 옵션 꼴만 — 새 판에만 있는 옵션 · principals= · 두 번 온 command= / from= 은 판마다 달라 판정하지 않는다(실제 sshd 두 판 대조)
    expect(inner).toContain('O="restrict|(no-)?(port-forwarding|agent-forwarding|x11-forwarding|pty|user-rc)|(command|from|environment|permitopen|tunnel)=$Y"');
    expect(inner).toContain('grep -aiE "^((($O)?(,($O)?)*)[[:blank:]]+)?(ssh|ecdsa)-[^[:blank:]]* AAAA" |');
    expect(inner).toContain('grep -aiv -e "^[^[:blank:]]*command=[^[:blank:]]*command=" -e "^[^[:blank:]]*from=[^[:blank:]]*from="; }');
    // 7판: ‘모든 sshd 가 받는 옵션 꼴’ 판정은 known 하나다 — 키 파일의 줄(V)과 **이 명령의 키 줄(K)** 에 같은 판정을 쓴다(6-1: 키 줄의 옵션은 보지 않고 넣었다)
    expect(inner.match(/\| known\)/g).length).toBe(2); expect(inner).toContain('[ -n "$(printf "%s\\n" "$C" | known)" ] ||'); expect(inner).toContain('elif [ -n "$(printf "%s\\n" "$V" | known)" ]; then');
    expect(inner).toContain('| cut -c1-80; }');
    // 8판: 다른 옵션 덩이 + 종류 이름 자리 + 이 블롭(셋째 칸)인 줄은 **파일의 모든 줄**에서 찾는다(NUL 주변 · 긴 줄 포함 — good 이 아니다) · 키 줄과 같은 옵션 덩이 · 둘째 칸이 블롭인 줄은 뺀다
    //   9판: 세 가지로 읽는다(other) — 적힌 그대로 · CR VT FF 를 뺀 것(sshd 는 키 안의 공백류를 건너뛴다) · 7.4 처럼(첫 칸 뒤만 공백 하나로 맞추고 탭도 뺀다). 셋 다 같은 gm 을 거치고, 빼는 줄(같은 옵션 덩이 · 둘째 칸이 블롭)도 한 곳이다
    expect(inner).toContain('gm() { grep -a "^[A-Za-z0-9=,$Y-]\\{1,\\}[[:blank:]]\\{1,\\}[^[:blank:]]\\{1,\\}[[:blank:]]\\{1,\\}${B}\\([[:space:]].*\\)\\{0,1\\}\\$"; }');
    expect(inner).toContain('  other() { { rows "$1" | norm | gm; rows "$1" | norm | tr -d "\\013\\014\\015" | gm\n');
    expect(inner).toContain('    rows "$1" | norm | sed -e "s/^\\([^[:blank:]]*\\)[[:blank:]]\\{1,\\}/\\1 /" | tr -d "\\011\\013\\014\\015" | gm; } | grep -av -e "^$KO[[:blank:]]" -e "^[^[:blank:]]*[[:blank:]]\\{1,\\}AAAA"; }\n');
    expect(inner.match(/\| gm\b/g).length).toBe(3); expect(inner.match(/\bother "/g).length).toBe(2); expect(inner).toContain('    G=$(other "$F")\n');
    //   9판: authorized_keys2 는 **넣는 갈래의 맨 앞**에서 본다 — 넣을 것이 없으면 보지 않고, 무엇을 쓰거나 소유를 따지기 전이다. 보통 파일일 때만 읽는다(FIFO 를 열지 않는다)
    expect(inner).toContain('  if [ "$A" = 0 ]; then\n    # authorized_keys2: '); expect(inner).toContain('    G=; [ ! -f "${F}2" ] || [ ! -r "${F}2" ] || G=$(other "${F}2")\n    [ -z "$G" ] || { X=$(printf "%s\\n" "$G" | opts)\n      fail "authorized_keys2 has this key with other options ($X) - ');
    expect(at('G=; [ ! -f "${F}2" ]')).toBeLessThan(at('is not owned by')); expect(at('G=; [ ! -f "${F}2" ]')).toBeLessThan(at('>> "$F"'));
    expect(inner).toContain('case "$C" in "$T "*) KO=;; *) KO=${C%% *};; esac');
    //   갈래의 순서: 같은 줄 → 모든 판이 읽는 줄(그대로 둠) → 판정할 수 없는 옵션(멈춤) → 일부만 읽는 다른 옵션 줄(멈춤) → 다른 자리의 블롭(넣고 알림)
    expect(at('nothing added')).toBeLessThan(at('left as is')); expect(at('left as is')).toBeLessThan(at('with options this command cannot check')); expect(at('with options this command cannot check')).toBeLessThan(at('on a line that is not in the plain form'));
    expect(at('on a line that is not in the plain form')).toBeLessThan(at('then J=1')); expect(at('then J=1')).toBeLessThan(at('authorized_keys2 has this key with other options'));
    // 8판: 값 알림은 넣은 **뒤에**(쓰기 실패 뒤가 아니다) · 값이 있는 옵션(=)일 때만
    expect(at('could not write')).toBeLessThan(at('case "$KO" in *=*) echo "NOTE: the option values of the key line'));
    // 8판(root 쪽): useradd 가 실패하면 FAIL 한 줄 · 잠긴 계정 알림은 OK 바로 앞 — 느낌표는 글에 싣지 않고 printf 로 만든다(이력 확장) · 있는 계정을 바꾸는 줄은 없다(usermod 는 새 계정 한 번뿐)
    expect(c).toContain('  useradd -m "$U" || fail "useradd could not create $U (its message is above) - create the account by hand, then run this again"\n');
    //   9판: shadow 줄은 한 번 읽는다 · 만료 · 사용 기간 알림이 잠금 알림 뒤, OK 바로 앞 — 수로 견주는 칸은 num 을 거친 것만(앞에 0 이 붙은 수 · 긴 수 · 글은 셸 산술에 넣지 않는다)
    //   비밀번호 칸은 **첫 글자만** 셸로 들어온다 — 해시는 관(pipe) 안의 sed 가 잘라 낸다(셸 변수 · 명령 인자에 실리지 않는다). sed 는 LC_ALL=C 로(root 쪽은 빈 환경이 아니다 — UTF-8 로캘에서는 깨진 바이트 뒤가 남는다)
    //   반증 9회차: num 은 **한 줄짜리** 수만 받는다(표지 글자를 붙여 견준다 — 명령 치환이 끝 줄바꿈을 떼어 ‘빈 글’ 로 보이던 것) · 바꾼 날 칸이 비면 -1 로 센다(pam_unix) · 아직 오지 않은 날도 3650일 안이면 알린다
    expect(lines.slice(-24)).toEqual([
      expect.stringMatching(/^# the account in \/etc\/shadow - told, not changed: /), expect.stringMatching(/^# {3}an account on or past its expiry date - /), expect.stringMatching(/^# {3}an expiry date or a maximum age that is still ahead is told as well, when that day comes within 3650 days$/),
      expect.stringMatching(/^# {3}of the password field only the first character comes into this shell - /),
      'W=$(getent shadow "$U" 2>/dev/null | LC_ALL=C sed -e "s/^\\([^:]*:[^:]\\{0,1\\}\\)[^:]*/\\1/") || W=',
      'L=$(printf "\\041"); case "$(printf "%s\\n" "$W" | cut -d: -f2)" in "$L"*)',
      expect.stringMatching(/^ {2}echo "NOTE: the password of \$U is locked \(\/etc\/shadow\) - .*";; esac$/),
      expect.stringMatching(/^# num <text> <most digits>: /),
      'num() { case "$1" in ""|0?*) return 1;; esac; [ "${#1}" -le "$2" ] && [ "$(printf "%s." "$1" | tr -d 0-9)" = . ]; }',
      'D=$(date +%s 2>/dev/null) || D=; if num "$D" 12; then D=$((D / 86400)); else D=0; fi',
      'C=$(printf "%s\\n" "$W" | cut -d: -f3); M=$(printf "%s\\n" "$W" | cut -d: -f5); E=$(printf "%s\\n" "$W" | cut -d: -f8)',
      'if [ "$D" -gt 0 ] && num "$E" 7; then if [ "$E" -le "$D" ]; then',
      expect.stringMatching(/^ {2}echo "NOTE: the account \$U is expired \(\/etc\/shadow\) - .*"$/),
      'elif [ "$((E - D))" -le 3650 ]; then',
      expect.stringMatching(/^ {2}echo "NOTE: the account \$U expires in \$\(\(E - D\)\) day\(s\) \(\/etc\/shadow\) - .*"; fi; fi$/),
      expect.stringMatching(/^# P: the days until the password passes its maximum age \(0 or less: it has, or it must be changed now\) - /),
      'P=; if [ "$D" -gt 0 ]; then if [ "$C" = 0 ]; then P=0; elif num "$M" 7; then if [ -z "$C" ]; then P=$((M - D)); elif num "$C" 7; then P=$((C + M + 1 - D)); fi; fi; fi',
      'if [ -n "$P" ] && [ "$P" -le 0 ]; then',
      expect.stringMatching(/^ {2}echo "NOTE: the password of \$U is past its maximum age or must be changed \(\/etc\/shadow\) - .*"$/),
      'elif [ -n "$P" ] && [ "$P" -le 3650 ]; then',
      expect.stringMatching(/^ {2}echo "NOTE: the password of \$U passes its maximum age in \$P day\(s\) \(\/etc\/shadow\) - .*"; fi$/),
      'echo "OK: key installed for $U"', "':'", ':']);
    // 산술은 다섯 곳뿐이고 모두 num 을 거친 값만 쓴다(오늘의 날 수 · 만료까지 남은 날[조건 · 글] · 바꾼 날이 빈 계정 · 보통 계정)
    expect(c.match(/\$\(\(/g).length).toBe(5); expect(c.match(/getent shadow/g).length).toBe(1); expect(c.match(/\bchage /g).length).toBe(7); // chage: 새 계정에 한 번 실행(+ 그 실패 글) · 나머지 다섯은 알림 글 속이다(실행하지 않는다)
    expect(c.match(/^ *chage /gm).length).toBe(1);
    expect(c.match(/usermod -p '\*' "\$U"/g).length).toBe(1); expect(c.match(/usermod/g).length).toBe(3); expect(c).not.toContain('!!');
    const oLine = inner.split('\n').filter((l) => l.includes('O="')); expect(oLine.length).toBe(1);
    for (const w of ['cert-authority', 'principals', 'expiry-time', 'permitlisten', 'touch-required', 'verify-required']) expect(oLine[0], w).not.toContain(w);
    for (const w of ['cert-authority|', 'principals|', 'expiry-time|', 'permitlisten|', 'touch-required', 'verify-required']) expect(inner, w).not.toContain(w);
    expect(inner.match(/grep -a[a-zA-Z]*i[a-zA-Z]*/g)).toEqual(['grep -aiE', 'grep -aiv']);
    // 알림(붙은 줄 · NUL)은 쓴 **뒤에** 낸다 — 쓰지 못했으면 ‘넣었다’ 고 하지 않는다(5-3)
    expect(at('could not write')).toBeLessThan(at('added a clean line')); expect(at('added a clean line')).toBeLessThan(at('added the key after an empty line'));
    for (const note of [INSTALL_NOTE, INSTALL_NO_KEY_NOTE]) expect(note).not.toContain('`');
    for (const w of [/OK: key installed/, /FAIL: …/, /NOTE: …/, /key is in place/, /chage/, /is not owned/, /‘':'’ · ‘:’ 두 줄/, /authorized_keys already has this key with options this command cannot check/, /제한을 풀지 않습니다/,
      // 7판: 키 줄에서 멈추는 두 까닭 · OK 가 보지 않는 것(sshd 설정 · from= 의 값 — 반증 6-3: 글에 없었다)
      /the key line of this command …/, /does not hold the key this command was made for/, /has options this command cannot check/, /KEY= 줄/, /sshd -T/, /AllowUsers · AllowGroups · DenyUsers · AuthorizedKeysFile · PubkeyAuthentication · AuthenticationMethods/, /접속 자동 준비/,
      /값이 맞는지는 이 명령이 확인하지 못합니다/,
      // 8판: FAIL 줄 없이 끝나는 경우 · 잠긴 계정 · 다른 옵션이 붙은 줄 옆에는 넣지 않는다 · 값 알림 · 이미 있는 줄에는 옵션이 반영되지 않는다 · 넣을 것이 없어도 권한은 맞춘다
      /FAIL 줄도 없이 끝났으면/, /the password of … is locked/, /UsePAM no/, /usermod -p/, /with other options \(…\), on a line that is not in the plain form/, /키 글자 사이에 탭 · 제어 글자가 낀 줄/, /authorized_keys2 has this key with other options \(…\)/, /the account … is expired/, /the password of … is past its maximum age or must be changed/, /그 줄에 적힌 chage 명령/, /… expires in N day\(s\)/, /… passes its maximum age in N day\(s\)/, /미리 알림/, /the option values of the key line/, /이미 있는 줄에는 반영되지 않습니다/, /넣을 것이 없을 때에도/]) expect(INSTALL_NOTE).toMatch(w);
    expect(INSTALL_NOTE).not.toMatch(/WARN: … writable/);
    expect(INSTALL_NOTE).not.toMatch(/chown/);
    // 화면: 키가 명령에 넣을 수 없는 꼴이면 빈 상자 대신 까닭을 보인다
    const jsx = fs.readFileSync(new URL('./FocusMonBulk.jsx', import.meta.url), 'utf8');
    expect(jsx).toMatch(/if \(!installCommand\(node\.key\.publicKey, 'dvcmon'\)\) return <div className="fm-card">[^\n]*\{INSTALL_NO_KEY_NOTE\}/);
  });
});

describe('다시 연결 안내(v3.122.1)', () => {
  const t = { name: 'LESASBPDPNB27', agent: 'edge-nj' };
  it('엣지 서버 — 시험을 같이 보냈을 때만 시험한다고 말한다(예전: 늘 시험한다고 했다)', () => {
    const a = retrySentText(t, { ok: true, via: 'edge', test: true });
    expect(a.ok).toBe(true); expect(a.reason).toMatch(/엣지 edge-nj 에 다시 연결을 보냈습니다 — 정지를 풀고 한 번 시험합니다/); expect(a.reason).toMatch(/키 로그인 칸/);
    const b = retrySentText(t, { ok: true, via: 'edge', test: false });
    expect(b.ok).toBe(true); expect(b.reason).not.toMatch(/한 번 시험합니다/); expect(b.reason).toMatch(/연결 시험은 건너뜁니다/); expect(b.reason).toMatch(/‘시험’ 을 누르면/);
    for (const x of [a, b]) expect(x.reason).not.toContain('`');
  });
  it('화면이 이 함수를 쓴다(예전: 화면 안에서 응답의 test 칸을 보지 않고 글을 만들었다)', () => {
    const src = fs.readFileSync(new URL('./FocusMonTool.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/\/retry`, \{\}\)\.then\(\(r\) => retrySentText\(t, r\)\)/);
    expect(src).not.toMatch(/정지를 풀고 한 번 시험합니다/);
  });
  it('중앙 서버 — 결과 · 수집기 · 정지만 풂(예전 글 그대로)', () => {
    expect(retrySentText(t, { ok: true, via: 'central', result: { ok: false, kind: 'auth', error: '키 로그인이 거부됐습니다' } })).toEqual({ ok: false, reason: `LESASBPDPNB27: ${TEST_TEXT.auth} — 키 로그인이 거부됐습니다` });
    expect(retrySentText(t, { ok: true, via: 'central', result: { ok: true, kind: 'ok' } })).toEqual({ ok: true, reason: `LESASBPDPNB27: ${TEST_TEXT.ok}` });
    expect(retrySentText(t, { ok: true, via: 'central', running: true }).reason).toBe('LESASBPDPNB27 을(를) 다시 연결합니다(수집기가 한 번 시도).');
    expect(retrySentText(t, { ok: true, via: 'central', running: false, test: false }).reason).toBe('LESASBPDPNB27: 정지를 풀었습니다 — 방금 시험해 10초 뒤에 ‘시험’ 을 누르면 한 번 접속합니다.');
    expect(retrySentText(null, null).ok).toBe(true);
  });
});

describe('차트 좌표', () => {
  it('niceMax · yScale', () => {
    expect(niceMax(3076)).toBe(5000); expect(niceMax(24.2)).toBe(25); expect(niceMax(null)).toBe(1); expect(niceMax(0)).toBe(1);
    const y = yScale({ max: 100, top: 0, bottom: 100 });
    expect(y(0)).toBe(100); expect(y(100)).toBe(0); expect(y(150)).toBe(0);
    const yl = yScale({ max: 1000, log: true, top: 0, bottom: 100 });
    expect(yl(0)).toBe(100); expect(Math.round(yl(1000))).toBe(0); expect(yl(10)).toBeLessThan(80);
  });
  it('null 은 선 · 면을 끊는다(0 으로 그리지 않는다)', () => {
    const y = (v) => 100 - v;
    const d = linePath([1, 2, null, 4, 5], { x0: 0, x1: 4, y });
    expect(d.match(/M/g).length).toBe(2);
    expect(d).not.toMatch(/ 100\.0/);
    expect(linePath([], { x0: 0, x1: 1, y })).toBe('');
    expect(areaPath([1, null, 3], { x0: 0, x1: 2, y, base: 100 })).toBe('');
    expect(areaPath([1, 2, null], { x0: 0, x1: 2, y, base: 100 })).toMatch(/Z$/);
  });
  it('쌓은 면 — 한 층이라도 결측인 칸은 모든 층에서 끊는다', () => {
    const y = (v) => 100 - v;
    const [a, b] = stackedAreas([[10, 10, 10], [5, null, 5]], { x0: 0, x1: 2, y });
    expect(a).toBe(''); expect(b).toBe('');
    const [c, d] = stackedAreas([[10, 10], [5, 5]], { x0: 0, x1: 1, y });
    expect(c).toMatch(/^M0\.0 90\.0/); expect(d).toMatch(/^M0\.0 85\.0/);
  });
  it('끝 이름표 · 색 · 칸', () => {
    expect(spreadLabels([{ key: 'a', y: 10 }, { key: 'b', y: 12 }, { key: 'c', y: null }])).toEqual({ a: 10, b: 26 });
    expect(heatColor(null, 10)).toBe(HEAT_EMPTY);
    expect(heatColor(10, 10)).not.toBe(heatColor(0, 10));
    expect(cellShade(null, 10)).toBe(''); expect(cellShade(0, 10)).toBe(''); expect(cellShade(5, 10)).toMatch(/^rgba/);
    expect(seriesMax([[1, null, 3], null, ['', 2]])).toBe(3); expect(seriesMax([[null]])).toBeNull();
    expect(indexAt(50, { x0: 0, x1: 100, count: 3 })).toBe(1); expect(indexAt(-60, { x0: 0, x1: 100, count: 3 })).toBeNull();
  });
});

describe('차트 툴팁 좌표(v2.977)', () => {
  it('비율 → 칸 · 값 · 시각 · x — 칸 수가 다른 시리즈도 같은 비율로 읽는다', async () => {
    const C = await import('./focusMonChart.js');
    expect(C.indexAtFrac(0, 5)).toBe(0); expect(C.indexAtFrac(1, 5)).toBe(4); expect(C.indexAtFrac(0.5, 5)).toBe(2);
    expect(C.indexAtFrac(1.7, 5)).toBe(4); expect(C.indexAtFrac(null, 5)).toBeNull(); expect(C.indexAtFrac(0.5, 0)).toBeNull();
    expect(C.valueAtFrac([1, null, 3], 0.5)).toBeNull();
    expect(C.valueAtFrac([1, '', 3], 0.5)).toBeNull();
    expect(C.valueAtFrac([1, 2, 3], 1)).toBe(3);
    expect(C.timeAtIndex(0, 4, 0, 400)).toBe(50); expect(C.timeAtIndex(3, 4, 0, 400)).toBe(350);
    expect(C.xAtIndex(2, 5, 0, 100)).toBe(50); expect(C.xAtIndex(0, 1, 10, 20)).toBe(10);
  });
  it('툴팁 줄 — 고정한 시리즈 먼저, 나머지는 그 시각 값이 큰 순 · 값 없음은 뒤', async () => {
    const C = await import('./focusMonChart.js');
    const s = [
      { key: 'a', vals: [1, 1], pinned: false }, { key: 'b', vals: [9, 9], pinned: false },
      { key: 'c', vals: [null, null], pinned: false }, { key: 'p', vals: [0, 0], pinned: true },
    ];
    expect(C.tipRows(s, 0).map((r) => r.key)).toEqual(['p', 'b', 'a', 'c']);
    expect(C.tipRows(s, 0, { limit: 2 }).map((r) => r.key)).toEqual(['p', 'b']);
    expect(C.tipRows(s, 0)[0].v).toBe(0);
  });
});
