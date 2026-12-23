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
  const PUB = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBFakeFakeFakeFakeFakeFa= dvc-focusmon@node'; // 블롭 76자(4의 배수 — 7판은 붙여 넣다 글자가 빠진 블롭을 길이로 가른다)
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
    useradd: 'echo "useradd $*" >> "$SB/calls"\nif [ -e "$SB/fail-useradd" ]; then echo "useradd: group exists" >&2; exit 9; fi\nfor a in "$@"; do last=$a; done\n: > "$SB/users/$last"; mkdir -p "$SB/home/$last"',
    usermod: 'echo "usermod $*" >> "$SB/calls"\nif [ -e "$SB/fail-usermod" ]; then echo "usermod: cannot lock /etc/passwd" >&2; exit 1; fi',
    chage: 'echo "chage $*" >> "$SB/calls"\nif [ -e "$SB/fail-chage" ]; then echo "chage: command not found" >&2; exit 127; fi',
    getent: '[ "$1" = passwd ] && [ -e "$SB/users/$2" ] || exit 2\necho "$2:x:1000:1001::$SB/home/$2:/bin/bash"',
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
    return { sb, run, calls, home, keyFile, mode, rootOwned, otherOwned, noChmod, done: () => fs.rmSync(sb, { recursive: true, force: true }) };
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
  const badOpts = (shown) => `FAIL: the key line of this command has options this command cannot check (${shown}) - a typo? write them like from="10.0.0.1",restrict (values in double quotes, a comma between options, no spaces); for an option only some sshd versions accept (expiry-time, permitlisten ...) add the key line by hand`;
  // 심링크 너머는 읽지도 않는다 — 그래서 ‘이미 있을 수도 있다’ 를 글에 적는다(반증 5-3 — 예전 글: add the key by hand. 키가 이미 있고 로그인이 되는 서버에서도 그렇게 말했다)
  const linkDir = (s) => `FAIL: ${s} is a symlink or not a directory - not handled by this command: add the key line by hand (if it is not there already)`;
  const linkFile = (s) => `FAIL: ${s}/authorized_keys is a symlink or not a plain file - not handled by this command: add the key line by hand (if it is not there already)`;
  const noWrite = (f, u) => `FAIL: ${u} could not write ${f} - read-only or immutable file (lsattr), or the disk is full`;
  const lastNul = (f) => `FAIL: the last line of ${f} has NUL bytes after a key and no line end - old sshd (up to 7.7) would stop reading that key once a line is added: remove the NUL bytes, then run this again`;
  const NO_AWK = 'FAIL: awk is missing on this server - add the key line by hand';
  const cannotCheck = (opts) => `FAIL: authorized_keys already has this key with options this command cannot check (${opts}) - a typo, a repeated option, a cert-authority line, or an option not every sshd accepts (principals, expiry-time ...): if the test from the portal logs in, leave it as is; else correct that line, or add the key line by hand`;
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
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ssh-ed25519 AAAAexisting someone@pc\n', 'utf16le')]); // PowerShell 5 의 > 가 남기는 꼴(끝 바이트 00)
    for (const [before, nul] of [
      [Buffer.from('ssh-ed25519 AAAAexisting someone@pc\n\0\0\0\0'), true], // 멀쩡한 줄 + 끝 NUL(전원 장애 뒤 0 으로 채워진 꼬리)
      [Buffer.from('junk\0\0\0\0'), true], // 줄바꿈 없이 NUL 꼬리(키가 아닌 줄) — 7.7 까지는 이 줄 다음 줄을 버린다(빈 줄이 그 자리를 채운다)
      [Buffer.from('ssh-ed25519 AAAAexisting someone@pc\n# AAAA\n\0x AAAA y\0'), true], // 마지막 줄이 NUL 로 시작한다 — 어느 sshd 도 그 줄을 키로 읽지 않는다(막지 않는다)
      [Buffer.alloc(400), true], // 전부 NUL
      [utf16, true],
      [Buffer.from('ssh-ed25519 AAAAexisting someone@pc'), false], // 줄바꿈 없이 끝남
      [Buffer.from('ssh-ed25519 AAAAexisting someone@pc\n'), false], // 보통의 파일 — 빈 줄을 두지 않는다
      [Buffer.alloc(0), false], // 0바이트 파일 — 앞에 빈 줄을 두지 않는다
      [Buffer.from('x\x01y'), false], // 0x01 은 NUL 이 아니다 — 빈 줄을 두지 않는다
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
    // 마지막 줄이 ‘키 + NUL’ 이고 줄 끝이 없다 — OpenSSH 7.7 까지는 그 키를 **마지막 줄인 동안만** 읽는다(실제 7.4 로 확인 — 반증 5-4: 예전 판은 뒤에 덧붙여
    //   남의 키가 7.4 에서 로그인되지 않게 만들고 OK 라고 했다). 덧붙이지 않고 멈춘다 — 파일은 그대로 · 같은 키가 그 줄에 있어도 같다(7.4 가 읽는 줄은 그 줄뿐이다)
    for (const before of [
      Buffer.from('ssh-ed25519 AAAAexisting someone@pc\0\0\0\0'),
      Buffer.from('# c\nssh-rsa AAAAfirst a@b\nfrom="10.0.0.1" ssh-ed25519 AAAAexisting someone@pc\0'),
      Buffer.from(`${LINE}\0\0`),
    ]) {
      const x = sandbox({ users: ['ops'] });
      try {
        fs.mkdirSync(path.dirname(x.keyFile('ops'))); fs.writeFileSync(x.keyFile('ops'), before);
        for (let i = 0; i < 2; i++) {
          const r = x.run('ops');
          expect(r.code, before.toString('latin1')).not.toBe(0); expect(r.lines, before.toString('latin1')).toEqual([lastNul(x.keyFile('ops'))]);
          expect(fs.readFileSync(x.keyFile('ops')).equals(before), '덧붙이지 않는다').toBe(true);
        }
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
      [`from="10.0.0.1",restrict ${PUB}`, '', ['OK: key installed for ops'], true],
      // 같은 키가 주소 제한으로 이미 있다 — restrict 를 지운 줄로 돌려도 제한 없는 줄을 옆에 더 넣지 않는다(예전: 칸이 밀려 ‘붙은 줄’ 이라며 더 넣었다)
      [PUB, `from="127.0.0.1" ${PUB}\n`, [NOTE_OTHER, 'OK: key installed for ops'], false],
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
      'from="a\\"b",restrict', 'restrict,pty,no-user-rc,agent-forwarding,no-x11-forwarding,port-forwarding', 'permitopen="127.0.0.1:22",tunnel="1",restrict', 'command="",restrict']) {
      const x = sandbox({ users: ['ops'] });
      try {
        const r = x.run('ops', { edit: (c) => c.replace(`\n${LINE}\n`, `\n${opts} ${PUB}\n`) });
        expect(r.code, `${opts}: ${r.out}`).toBe(0); expect(r.lines, opts).toEqual(['OK: key installed for ops']);
        expect(fs.readFileSync(x.keyFile('ops'), 'utf8'), opts).toBe(`${opts} ${PUB}\n`);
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
      expect(r.code).not.toBe(0); expect(r.out).not.toContain('OK:'); expect(x.calls()).toEqual(['useradd -m dvcmon']);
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
    expect(lines.filter((x) => x.startsWith('#')).length).toBe(1); expect(lines.filter((x) => /^ +# /.test(x)).length).toBe(8);
    // 안쪽(runuser 에 넘기는 작은따옴표 글)에는 작은따옴표가 없다 — 하나라도 있으면 글이 거기서 끊긴다
    const inner = c.slice(c.indexOf("/bin/sh -c '") + 12, c.indexOf("' sh \"$H\" \"$U\" \"$N\" \"$KEY\" <<'DVC_KEY_LINE'"));
    expect(inner.length).toBeGreaterThan(2000); expect(inner).not.toContain("'");
    // 끝 바이트는 줄 수로 본다($(tail -c 1) 은 NUL 을 버린다 — 반증 4-2) · 종류와 블롭 사이는 공백 한 칸(7.4 — 반증 4-1) · 옵션은 쓸 수 있는 글자만
    expect(c).toMatch(/\[ "\$\(tail -c 1 "\$F" \| wc -l\)" -eq 1 \]/); expect(c).not.toMatch(/-z "\$\(tail -c 1/);
    expect(c).toContain('\\{0,1\\}${T} ${B}\\( .*\\)\\{0,1\\}[[:space:]]*\\$"'); expect(c).toContain('"^\\([A-Za-z0-9=,$Y-]\\{1,\\}[[:blank:]]\\{1,\\}\\)\\{0,1\\}');
    // 6판(반증 5회차): 키 줄은 첫 비지 않은 줄 하나(5-1) · 무엇도 바꾸기 전에 본다(키 줄 → awk → cd → chmod 순) · NUL 표지는 0x01 과 겹치지 않는다(5-6) ·
    //   따옴표 글은 값 자리(= 뒤)에서만 지운다 · \" 는 표지로 남긴다(5-5)
    expect(inner).toContain('K=$(sed -n "/[^[:space:]]/{p;q;}")'); expect(inner).not.toContain('K=$(cat)');
    const at = (t) => { const i = inner.indexOf(t); expect(i, t).toBeGreaterThan(-1); return i; };
    expect(at('K=$(sed')).toBeLessThan(at('copy the command again')); expect(at('copy the command again')).toBeLessThan(at('command -v awk'));
    // 7판: 키 줄 판정 셋(꼴 → 맨 위 KEY 와 같은 키 → 옵션)이 모두 awk · cd · chmod 앞이다 · 키는 **글자 그대로** 견준다(길이 어림이 아니다)
    expect(at('is not: [options] type key comment')).toBeLessThan(at('[ "$T:$B" = "$4" ] || fail')); expect(at('[ "$T:$B" = "$4" ] || fail')).toBeLessThan(at('| known)" ] || {'));
    expect(at('| known)" ] || {')).toBeLessThan(at('command -v awk')); expect(inner).not.toMatch(/% 4/);
    expect(at('command -v awk')).toBeLessThan(at('cd "$H"')); expect(at('cd "$H"')).toBeLessThan(at('chmod 700'));
    expect(inner).toContain('nul() { tr "\\000\\001\\002" "\\001\\003\\003"; }'); expect(inner.match(/\btr "/g).length).toBe(1); expect(inner.match(/\bnul [<|]|\| nul /g).length).toBe(3);
    expect(inner.split('-e "s/[\\\\]\\"/$Z/g" -e "s/=\\"[^\\"]*\\"/=$Y/g"').length).toBe(3); // 값 줄이기는 두 곳(known · V)에서 같은 글이다
    // 옵션 이름은 sshd 가 아는 것만 ‘읽는 줄’ 이다(대소문자 무시 — grep -i 는 옵션 덩이를 보는 둘째 단계에만: 블롭은 대소문자를 가린다)
    //   ‘그대로 둠’ 은 7.4 부터 9.x 까지 모든 sshd 가 읽는 옵션 꼴만 — 새 판에만 있는 옵션 · principals= · 두 번 온 command= / from= 은 판마다 달라 판정하지 않는다(실제 sshd 두 판 대조)
    expect(inner).toContain('O="restrict|(no-)?(port-forwarding|agent-forwarding|x11-forwarding|pty|user-rc)|(command|from|environment|permitopen|tunnel)=$Y"');
    expect(inner).toContain('grep -aiE "^((($O)?(,($O)?)*)[[:blank:]]+)?(ssh|ecdsa)-[^[:blank:]]* AAAA" |');
    expect(inner).toContain('grep -aiv -e "^[^[:blank:]]*command=[^[:blank:]]*command=" -e "^[^[:blank:]]*from=[^[:blank:]]*from="; }');
    // 7판: ‘모든 sshd 가 받는 옵션 꼴’ 판정은 known 하나다 — 키 파일의 줄(V)과 **이 명령의 키 줄(K)** 에 같은 판정을 쓴다(6-1: 키 줄의 옵션은 보지 않고 넣었다)
    expect(inner.match(/\| known\)/g).length).toBe(2); expect(inner).toContain('[ -n "$(printf "%s\\n" "$K" | known)" ] ||'); expect(inner).toContain('elif [ -n "$(printf "%s\\n" "$V" | known)" ]; then');
    expect(inner).toContain('| cut -c1-80)');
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
      /값이 맞는지는 이 명령이 확인하지 못합니다/]) expect(INSTALL_NOTE).toMatch(w);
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
