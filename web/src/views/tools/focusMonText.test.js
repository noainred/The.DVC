/**
 * 집중 모니터링(v2.976) 화면 문구 · 차트 좌표 — 순수 함수 회귀.
 *  · 못 읽은 값(null · '' · undefined)은 0 이 아니라 '—'(단위 없음) · 선은 끊는다.
 *  · 서버가 보내는 수집 상태 이름(central/focusMonEdge.js STATES)과 화면 문구(STATE_TEXT)가 1:1.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DASH, STATE_TEXT, STATE_KEYS, pctText, msText, bpsText, bytesText, iostatText, metricValueText, remainText, etText,
  levelOf, awaitLevel, cardBadge, sessionPill, installCommand, shouldStopPolling, IOSTAT_LABEL, SUMMARY_COLS, TABS,
  INSTALL_NOTE, retrySentText, TEST_TEXT,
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

describe('설치 명령', () => {
  it('계정 이름이 셸 안전하지 않으면 예시 계정으로 · 키가 없으면 빈 글', () => {
    expect(installCommand('', 'dvcmon')).toBe('');
    const c = installCommand('ssh-ed25519 AAAA test', 'a;rm -rf /');
    expect(c).not.toMatch(/rm -rf/);
    expect(c).toMatch(/^U=dvcmon$/m);
    expect(c).toMatch(/useradd -m "\$U"/);
    expect(installCommand('ssh-ed25519 AAAA test', 'svc.mon')).toMatch(/^U=svc\.mon$/m);
  });

  /*
   * v3.122.1(사용자 보고 2026-12-23 '로그인이 안 돼'): 예전 시험은 글자 모양만 봤다 — 명령을 한 번도 돌려 보지 않아
   * '계정 이름과 같은 그룹이 있다' 는 가정(install -g u · chown u:u)이 v2.976 부터 그대로 나갔다. 이제 **실제로 실행**한다:
   * 계정 · 권한을 바꾸는 명령(id · useradd · usermod · chage · getent · stat · runuser)만 PATH 앞의 가짜로 두고, 나머지(셸 · cat · mkdir · chmod · tail)는 진짜다.
   * 가짜 runuser 는 계정만 바꾸지 않고 뒤의 명령을 그대로 돌린다 — 파일은 임시 폴더 안의 가짜 홈에 실제로 써진다.
   */
  const PUB = 'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBFakeFakeFakeFakeFake= dvc-focusmon@node';
  const STUBS = {
    id: 'for a in "$@"; do last=$a; done\n[ -e "$SB/users/$last" ]',
    useradd: 'echo "useradd $*" >> "$SB/calls"\nif [ -e "$SB/fail-useradd" ]; then echo "useradd: group exists" >&2; exit 9; fi\nfor a in "$@"; do last=$a; done\n: > "$SB/users/$last"; mkdir -p "$SB/home/$last"',
    usermod: 'echo "usermod $*" >> "$SB/calls"',
    chage: 'echo "chage $*" >> "$SB/calls"',
    getent: '[ "$1" = passwd ] && [ -e "$SB/users/$2" ] || exit 2\necho "$2:x:1000:1000::$SB/home/$2:/bin/bash"',
    stat: 'for a in "$@"; do last=$a; done\nif grep -qxF -- "$last" "$SB/rootowned" 2>/dev/null; then echo root; else echo "$last" | sed -n "s|^$SB/home/\\([^/]*\\)/.*|\\1|p"; fi',
    runuser: 'echo "runuser $1 $2 $3" >> "$SB/calls"\nif [ -e "$SB/fail-runuser" ]; then exit 1; fi\nshift 3\nexec "$@"',
  };
  function sandbox({ users = [], homes = users } = {}) {
    const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-install-'));
    fs.mkdirSync(path.join(sb, 'bin')); fs.mkdirSync(path.join(sb, 'users')); fs.mkdirSync(path.join(sb, 'home'));
    for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(sb, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    for (const u of users) fs.writeFileSync(path.join(sb, 'users', u), '');
    for (const u of homes) fs.mkdirSync(path.join(sb, 'home', u));
    const run = (user, { shell = 'sh', pub = PUB } = {}) => {
      const r = spawnSync(shell, ['-s'], { input: `${installCommand(pub, user)}\n`, encoding: 'utf8', env: { ...process.env, SB: sb, PATH: `${path.join(sb, 'bin')}:${process.env.PATH}` } });
      return { code: r.status, out: `${r.stdout}${r.stderr}`, lines: `${r.stdout}${r.stderr}`.split('\n').filter(Boolean) };
    };
    const calls = () => (fs.existsSync(path.join(sb, 'calls')) ? fs.readFileSync(path.join(sb, 'calls'), 'utf8').split('\n').filter(Boolean) : []);
    const keyFile = (u) => path.join(sb, 'home', u, '.ssh', 'authorized_keys');
    const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
    return { sb, run, calls, keyFile, mode, done: () => fs.rmSync(sb, { recursive: true, force: true }) };
  }
  const shells = ['sh', ...(spawnSync('bash', ['-c', 'exit 0']).status === 0 ? ['bash'] : [])];
  const posix = process.platform !== 'win32';

  it.runIf(posix)('실제 실행 — 이미 있는 계정: 그 계정 권한으로 키를 넣는다 · 계정은 건드리지 않는다 · 끝에 OK', () => {
    for (const shell of shells) {
      const x = sandbox({ users: ['sbpadmin'] });
      try {
        const r = x.run('sbpadmin', { shell });
        expect(r.code, r.out).toBe(0);
        expect(r.lines.at(-1)).toBe('OK: key installed for sbpadmin');
        expect(fs.readFileSync(x.keyFile('sbpadmin'), 'utf8')).toBe(`restrict ${PUB}\n`);
        expect(x.mode(x.keyFile('sbpadmin'))).toBe('600'); expect(x.mode(path.dirname(x.keyFile('sbpadmin')))).toBe('700');
        // 있는 계정은 만들지도 · 비밀번호 칸 · 만료도 바꾸지 않는다 · 쓰기는 runuser 로(그 계정 권한)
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
      expect(fs.readFileSync(x.keyFile('dvcmon'), 'utf8')).toBe(`restrict ${PUB}\n`);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 기존 키 파일이 줄바꿈 없이 끝나도 앞 키와 붙지 않는다 · 두 번 돌려도 깨지지 않는다', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('ops')), { mode: 0o755 });
      fs.writeFileSync(x.keyFile('ops'), 'ssh-ed25519 AAAAexisting someone@pc'); // 끝에 줄바꿈 없음
      expect(x.run('ops').code).toBe(0);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`ssh-ed25519 AAAAexisting someone@pc\nrestrict ${PUB}\n`);
      expect(x.mode(path.dirname(x.keyFile('ops')))).toBe('700');
      expect(x.run('ops').code).toBe(0);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8').split('\n')).toEqual(['ssh-ed25519 AAAAexisting someone@pc', `restrict ${PUB}`, `restrict ${PUB}`, '']);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 실패하면 거기서 멈추고 OK 가 나오지 않는다(예전: 끝난 것처럼 보였다)', () => {
    // 예전 명령이 남긴 root 소유 키 파일 — 고치는 명령을 알려 주고 멈춘다(파일은 그대로)
    let x = sandbox({ users: ['sbpadmin'] });
    try {
      fs.mkdirSync(path.dirname(x.keyFile('sbpadmin')));
      fs.writeFileSync(x.keyFile('sbpadmin'), 'restrict OLD\n');
      fs.writeFileSync(path.join(x.sb, 'rootowned'), `${x.keyFile('sbpadmin')}\n`);
      const r = x.run('sbpadmin');
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(`FAIL: ${x.keyFile('sbpadmin')} is not owned by sbpadmin (fix: chown -h sbpadmin: ${x.keyFile('sbpadmin')})`);
      expect(r.out).not.toContain('OK:');
      expect(fs.readFileSync(x.keyFile('sbpadmin'), 'utf8')).toBe('restrict OLD\n');
      expect(x.calls()).toEqual([]);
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
    // 그 계정 권한으로 쓰지 못함(runuser 실패) — OK 없음
    x = sandbox({ users: ['ro'] });
    try { fs.writeFileSync(path.join(x.sb, 'fail-runuser'), ''); const r = x.run('ro'); expect(r.code).not.toBe(0); expect(r.out).not.toContain('OK:'); expect(fs.existsSync(x.keyFile('ro'))).toBe(false); } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 공개키 주석의 따옴표 · $( ) · 백틱은 글자 그대로 들어간다(실행되지 않는다)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      const marker = path.join(x.sb, 'pwned');
      const evil = `ssh-ed25519 AAAAevil it's "$(touch ${marker})" \`touch ${marker}\` \\n`;
      const r = x.run('ops', { pub: evil });
      expect(r.code, r.out).toBe(0);
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe(`restrict ${evil}\n`);
      expect(fs.existsSync(marker)).toBe(false);
    } finally { x.done(); }
  });

  it.runIf(posix)('실제 실행 — 공개키 글에 줄바꿈 · EOF 가 섞여도 heredoc 이 끊기지 않는다(첫 줄만 쓴다)', () => {
    const x = sandbox({ users: ['ops'] });
    try {
      const marker = path.join(x.sb, 'pwned');
      for (const evil of [`ssh-ed25519 AAAAevil c\nEOF\ntouch ${marker}\n`, `ssh-ed25519 AAAAevil c\r\nEOF\r\ntouch ${marker}\r\n`]) {
        const cmd = installCommand(evil, 'ops');
        expect(cmd.split('\n').filter((l) => l === 'EOF').length).toBe(1);
        expect(cmd).not.toContain('touch');
        const r = x.run('ops', { pub: evil });
        expect(r.code, r.out).toBe(0);
        expect(fs.existsSync(marker)).toBe(false);
      }
      expect(fs.readFileSync(x.keyFile('ops'), 'utf8')).toBe('restrict ssh-ed25519 AAAAevil c\nrestrict ssh-ed25519 AAAAevil c\n');
      expect(installCommand('\n\n', 'ops')).toBe(''); expect(installCommand('   ', 'ops')).toBe(''); expect(installCommand(null, 'ops')).toBe('');
    } finally { x.done(); }
  });

  it('명령 글 — 그룹 이름을 가정하지 않는다 · 실행 줄에 한글 없음 · 안내 글에 백틱 없음', () => {
    const c = installCommand(PUB, 'sbpadmin');
    // 예전 결함의 모양이 돌아오지 않게: 계정 이름을 그룹으로 쓰는 install -g · chown 계정:계정 · ~계정 펼침
    expect(c).not.toMatch(/install -d/); expect(c).not.toMatch(/-g sbpadmin/); expect(c).not.toMatch(/chown [^\n]*sbpadmin:sbpadmin/); expect(c).not.toMatch(/~sbpadmin/);
    expect(c).toMatch(/runuser -u "\$U" -- \/bin\/sh -c '/);
    expect(c).toMatch(/H=\$\(getent passwd "\$U" \| cut -d: -f6\)/);
    // 서브셸 + set -e — exit 가 운영자 셸을 닫지 않는다 · 마지막 줄이 실패를 가리는 || true 가 아니다
    const lines = c.split('\n');
    expect(lines[1]).toBe('('); expect(lines[2]).toBe('set -e'); expect(lines.at(-1)).toBe(')'); expect(lines.at(-2)).toBe('echo "OK: key installed for $U"');
    // 실행되는 줄(주석 밖)에는 ASCII 만 — 터미널 글자셋과 무관하게
    for (const l of lines.filter((x) => !x.startsWith('#'))) expect(/^[\x20-\x7e]*$/.test(l), l).toBe(true);
    expect(INSTALL_NOTE).not.toContain('`'); expect(INSTALL_NOTE).toMatch(/OK: key installed/); expect(INSTALL_NOTE).toMatch(/chage/);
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
