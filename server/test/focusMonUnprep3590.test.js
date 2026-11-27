/**
 * focusMonUnprep3590.test.js — 접속 준비 **되돌리기**(v3.59.0 묶음 C ⑨ — '만든 계정 지우기 / 키 거두기' · 사용자 "모두 넣어서 구현해줘").
 *  ① 되돌리기 파일을 **실제로 셸로**(가짜 getent · runuser · pgrep · userdel — 실제 계정 · /etc 를 건드리지 않는다): 이 노드 키 줄만 뺀다 · 다른 키 · 주석은 둔다 ·
 *     심링크 거부 · 계정 지우기는 포탈 표지 · 남은 키 없음 · 프로세스 없음 · 디스크 점검 sudoers 에 없음 · 홈에 다른 것 없음일 때만
 *  ② 실행 — sudo 비밀번호면 올리지 않는다 · 명령 값은 계정 이름 하나 · 계정 지우기를 골랐는데 두었으면 partial · 준비 계정 자신 · root 거절 · 시한 산수
 *  ③ 접속 준비가 만든 계정에 표지를 남긴다(GECOS) — 되돌리기가 그 표지로 가른다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fmunprep3590-'));
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'mock';
process.env.FOCUSMON_SSH_KEY = '';

const UP = await import('../src/focusmon/audit/unprep.js');
const PR = await import('../src/focusmon/audit/prep.js');
const B = await import('../src/focusmon/audit/bundle.js');
const I = await import('../src/focusmon/audit/install.js');

const BLOB = `AAAAC3NzaC1lZDI1NTE5AAAAI${'k'.repeat(43)}`;
const OTHER = `AAAAC3NzaC1lZDI1NTE5AAAAI${'z'.repeat(43)}`;

function sandbox({ gecos = PR.ACCT_MARK, keys = null, procs = false, sudoers = '', extraHome = [], acct = 'dvcmon', uid = 1500, pass = '!!', cron = false, getentRc = null, sshFiles = [], homeLink = false, grepFail = null, sshdCfg = null, sysCron = '', atq = '', homeUnreadable = false, outerBlind = false, userdelHome = false } = {}) {
  const root = fs.mkdtempSync(path.join(DIR, 'sb-'));
  const bin = path.join(root, 'bin'); const homes = path.join(root, 'home'); fs.mkdirSync(bin); fs.mkdirSync(homes);
  let home = path.join(homes, acct); fs.mkdirSync(path.join(home, '.ssh'), { recursive: true });
  for (const f of sshFiles) fs.writeFileSync(path.join(home, '.ssh', f), 'x');
  const cronDir = path.join(root, 'cron'); fs.mkdirSync(cronDir); if (cron) fs.writeFileSync(path.join(cronDir, acct), '* * * * * true\n');
  if (keys != null) fs.writeFileSync(path.join(home, '.ssh', 'authorized_keys'), keys);
  for (const f of extraHome) fs.writeFileSync(path.join(home, f), 'x');
  if (homeLink) { const real = home; home = path.join(homes, `${acct}-link`); fs.symlinkSync(real, home); }
  const pw = path.join(root, 'passwd'); fs.writeFileSync(pw, `${acct}:x:${uid}:1500:${gecos}:${home}:/bin/bash\n`);
  const sh = path.join(root, 'shadow'); fs.writeFileSync(sh, `${acct}:${pass}:19000:0:99999:7:::\n`);
  const log = path.join(root, 'log'); fs.writeFileSync(log, '');
  const w = (n, body) => { fs.writeFileSync(path.join(bin, n), `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(bin, n), 0o755); };
  w('getent', getentRc != null ? `exit ${getentRc}` : `if [ "$1" = shadow ]; then grep "^$2:" '${sh}' || exit 2; else grep "^$2:" '${pw}' || exit 2; fi`);
  // 가짜 grep — 키 줄 빼기(-avF)만 흉내(쓰다 만 출력 · 오류 종료값)로 바꾸고 나머지는 진짜 grep
  // 가짜 sshd -T(그 계정에 쓰는 설정) · atq — 기본은 홈의 authorized_keys 하나 · 다른 소스 없음
  w('sshd', sshdCfg === false ? 'exit 255' : `cat <<'CF'\n${sshdCfg || 'authorizedkeysfile .ssh/authorized_keys\nauthorizedkeyscommand none\nauthorizedprincipalscommand none\ntrustedusercakeys none'}\nCF`);
  w('atq', atq ? `printf '%s\\n' '${atq}'` : 'exit 0');
  const etc = path.join(root, 'etc'); fs.mkdirSync(path.join(etc, 'cron.d'), { recursive: true }); fs.writeFileSync(path.join(etc, 'crontab'), sysCron);
  // homeUnreadable 'top' — 홈 맨 위 목록만 못 읽음(.ssh 는 읽힘 — 변이 3회차: 맨 위 검사를 빼도 .ssh 검사가 같은 까닭을 내 살아남았다)
  if (homeUnreadable) w('ls', `for a; do case "$a" in -*) ;; ${homeUnreadable === 'top' ? '*/home/*/.ssh) ;; ' : ''}*/home/*) exit 2 ;; esac; done; exec /bin/ls "$@"`);
  // root 쪽(바깥)만 키 파일을 못 읽는 경우 흉내 — 바깥 검사 grep(-avE)은 아무것도 못 찾고, 안쪽(그 계정 · -acvE)은 그대로
  if (outerBlind) w('grep', `case "$1" in -avE) exit 1 ;; esac; exec /usr/bin/grep "$@"`);
  // userdel 이 홈을 못 지우고 실패(계정 줄은 지움)
  if (userdelHome) w('userdel', `for a; do n="$a"; done; grep -v "^$n:" '${pw}' > '${pw}.n'; mv '${pw}.n' '${pw}'; exit 12`);
  if (grepFail) w('grep', `case "$1" in -avF) ${grepFail === 'error' ? 'printf "%s\\n" "keep-only-first"; exit 2' : 'exit 0'} ;; esac; exec /usr/bin/grep "$@"`);
  w('runuser', `echo "runuser $1 $2" >> '${log}'; shift 3; exec "$@"`);
  w('id', 'echo 0');
  w('pgrep', procs ? 'echo 4242; exit 0' : 'exit 1');
  if (!userdelHome) w('userdel', `echo "userdel $*" >> '${log}'; for a; do n="$a"; done; grep -v "^$n:" '${pw}' > '${pw}.n'; mv '${pw}.n' '${pw}'; rm -rf '${home}'`);
  const sud = path.join(root, 'sudoers'); fs.writeFileSync(sud, sudoers);
  return { root, bin, home, pw, log, sud, cronDir, etc };
}
function runUnprep(sb, acct, { removeAccount = false, args, env = {} } = {}) {
  const s = UP.unprepScript({ blob: BLOB }, { removeAccount })
    .replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH', `PATH=${sb.bin}:/usr/bin:/bin; export PATH`)
    .split(B.SUDOERS_PATH).join(sb.sud)   // 실제 /etc/sudoers.d 대신 시험 파일
    .split('/var/spool/cron').join(sb.cronDir)
    .split('/etc/crontab').join(`${sb.etc}/crontab`).split('/etc/cron.d/').join(`${sb.etc}/cron.d/`);
  const f = path.join(sb.root, 'unprep.sh'); fs.writeFileSync(f, s);
  const r = spawnSync('sh', [f, ...(args || [acct])], { encoding: 'utf8', env: { ...process.env, ...env } });
  const ak = path.join(sb.home, '.ssh', 'authorized_keys');
  return { rc: r.status, out: r.stdout, p: UP.parseUnprepOut(r.stdout), log: fs.readFileSync(sb.log, 'utf8'), keys: fs.existsSync(ak) ? fs.readFileSync(ak, 'utf8') : null, acctGone: !fs.readFileSync(sb.pw, 'utf8').includes(`${acct}:`) };
}

test('① 되돌리기 파일을 실제로 — 이 노드 키 줄만 뺀다 · 다른 키 · 주석은 둔다 · 계정은 조건이 다 맞을 때만 지운다', () => {
  // 키만 거두기 — 다른 키 · 주석 · 빈 줄은 그대로
  let sb = sandbox({ keys: `# 관리자 메모\nssh-ed25519 ${OTHER} ops@x\nrestrict ssh-ed25519 ${BLOB} dvc-focusmon\n\n` });
  let r = runUnprep(sb, 'dvcmon');
  assert.equal(r.p.ok, true, r.out); assert.equal(r.p.removed, 1); assert.equal(r.p.keys, 1, '남은 키 줄 수');
  assert.equal(r.keys, `# 관리자 메모\nssh-ed25519 ${OTHER} ops@x\n\n`, '이 노드 키 줄만 빠졌다');
  assert.equal(fs.statSync(path.join(sb.home, '.ssh', 'authorized_keys')).mode & 0o777, 0o600);
  assert.doesNotMatch(r.log, /userdel/, '계정 지우기를 고르지 않았다');
  // 키가 없으면 absent · 다시 돌려도 같다
  r = runUnprep(sb, 'dvcmon'); assert.equal(r.p.absent, true); assert.equal(r.p.removed, 0);
  // 계정 지우기 — 다른 키가 남아 있으면 둔다
  r = runUnprep(sb, 'dvcmon', { removeAccount: true }); assert.equal(r.p.keep, 'other-keys'); assert.equal(r.acctGone, false);
  // 표지가 없는 계정(사람이 만들었거나 v3.59.0 전) — 둔다
  sb = sandbox({ gecos: 'Ops Team', keys: `restrict ssh-ed25519 ${BLOB} dvc-focusmon\n` });
  r = runUnprep(sb, 'dvcmon', { removeAccount: true }); assert.equal(r.p.keep, 'unmarked'); assert.equal(r.acctGone, false); assert.equal(r.p.removed, 1, '키는 거둔다');
  // 프로세스가 있으면 · 디스크 점검 sudoers 에 있으면 · 홈에 다른 파일이 있으면 둔다
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n`, procs: true });
  assert.equal(runUnprep(sb, 'dvcmon', { removeAccount: true }).p.keep, 'busy');
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n`, sudoers: 'dvcmon ALL=(root) NOPASSWD: /usr/local/sbin/dvc-disk-audit ""\n' });
  assert.equal(runUnprep(sb, 'dvcmon', { removeAccount: true }).p.keep, 'audit-sudoers', '디스크 점검을 먼저 제거하라');
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n`, extraHome: ['report.csv'] });
  assert.equal(runUnprep(sb, 'dvcmon', { removeAccount: true }).p.keep, 'home-files');
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n`, extraHome: ['*'] });
  assert.equal(runUnprep(sb, 'dvcmon', { removeAccount: true }).p.keep, 'home-files', "이름이 '*' 인 파일도 글자 그대로 본다(set -f)");
  // 대화형으로 쓴 흔적(기록 파일)이 있으면 둔다(반증 unprep-3)
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n`, extraHome: ['.bash_history'] });
  assert.equal(runUnprep(sb, 'dvcmon', { removeAccount: true }).p.keep, 'home-files');
  // 모두 맞으면 지운다(skel · .ssh/authorized_keys 만)
  sb = sandbox({ keys: `restrict ssh-ed25519 ${BLOB} x\n` });
  r = runUnprep(sb, 'dvcmon', { removeAccount: true });
  assert.equal(r.p.deleted, true, r.out); assert.equal(r.acctGone, true); assert.match(r.log, /userdel -r dvcmon/);
  // 계정이 없으면 noacct · ok
  r = runUnprep(sandbox({ keys: '' }), 'nobody2'); assert.equal(r.p.noacct, true); assert.equal(r.p.ok, true);
  // 심링크 — 따라가지 않는다
  sb = sandbox({ keys: null });
  fs.writeFileSync(path.join(sb.root, 'victim'), `restrict ssh-ed25519 ${BLOB} x\nkeep\n`);
  fs.symlinkSync(path.join(sb.root, 'victim'), path.join(sb.home, '.ssh', 'authorized_keys'));
  r = runUnprep(sb, 'dvcmon'); assert.equal(r.p.fail, 'key-symlink'); assert.equal(fs.readFileSync(path.join(sb.root, 'victim'), 'utf8'), `restrict ssh-ed25519 ${BLOB} x\nkeep\n`);
  // 인자 · root
  assert.equal(runUnprep(sandbox(), 'x', { args: ['a;b'] }).p.fail, 'args');
  assert.equal(runUnprep(sandbox(), 'root').p.fail, 'acct-root');
  // 이름이 root 가 아닌 uid 0 계정(toor 꼴) — 이름 검사만으로는 못 막는다(변이 검증이 찾은 빈 시험)
  { const t0 = runUnprep(sandbox({ acct: 'toor', uid: 0, keys: `restrict ssh-ed25519 ${BLOB} x\n` }), 'toor', { removeAccount: true }); assert.equal(t0.p.fail, 'acct-root', t0.out); assert.doesNotMatch(t0.log, /userdel|runuser/); }
  for (const sh of ['dash', 'bash']) { const f = path.join(DIR, `u-${sh}.sh`); fs.writeFileSync(f, UP.unprepScript({ blob: BLOB }, { removeAccount: true })); if (spawnSync('sh', ['-c', `command -v ${sh}`]).status === 0) assert.equal(spawnSync(sh, ['-n', f]).status, 0, sh); }
  assert.ok(UP.unprepScript({ blob: BLOB }).includes(B.selfTimeoutLines(UP.UNPREP_REMOTE_LIMIT_S, 'unprep')));
  assert.throws(() => UP.unprepScript({ blob: "x' ; rm -rf /" }), /규칙/);
});

test('①-2 반증 unprep-1~5 — 로케일 · NUL · grep 쓰기 실패 · .ssh 의 다른 파일 · 비밀번호 · crontab · 홈 심링크 · getent 장애', () => {
  const OTHER_LINE_CP949 = Buffer.concat([Buffer.from(`ssh-ed25519 ${OTHER} `), Buffer.from([0xc8, 0xab, 0xb1, 0xe6, 0xb5, 0xbf]), Buffer.from('@pc\n')]);
  const mine = Buffer.from(`restrict ssh-ed25519 ${BLOB} dvc-focusmon\n`);
  // ① 비 UTF-8 주석 줄 — UTF-8 로케일을 물려받아도 그 줄은 남는다 · 계정은 둔다(다른 키)
  let sb = sandbox({ keys: Buffer.concat([OTHER_LINE_CP949, mine]) });
  let r = runUnprep(sb, 'dvcmon', { removeAccount: true, env: { LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });
  assert.equal(r.p.removed, 1, r.out); assert.equal(r.p.keys, 1, '수정 전: 다른 사람 키 줄이 이진으로 빠져 keys 0 · 계정까지 지웠다');
  assert.deepEqual(fs.readFileSync(path.join(sb.home, '.ssh', 'authorized_keys')), OTHER_LINE_CP949); assert.equal(r.p.keep, 'other-keys');
  // NUL 바이트가 든 줄 — C 로케일에서도 출력 전체가 숨겨졌다
  const nul = Buffer.from(`ssh-ed25519 ${OTHER} a\nssh-rsa AAAA\0bad x\n`);
  sb = sandbox({ keys: Buffer.concat([nul, mine]) });
  r = runUnprep(sb, 'dvcmon');
  assert.equal(r.p.ok, true, r.out); assert.deepEqual(fs.readFileSync(path.join(sb.home, '.ssh', 'authorized_keys')), nul);
  // ② grep 쓰기 실패(오류 종료값) · 출력이 줄 수보다 적음 — 바꿔 넣지 않는다
  for (const mode of ['error', 'short']) {
    sb = sandbox({ keys: Buffer.concat([Buffer.from(`ssh-ed25519 ${OTHER} a\n`), mine]), grepFail: mode });
    r = runUnprep(sb, 'dvcmon');
    assert.equal(r.p.fail, 'key-write', `${mode}: ${r.out}`);
    assert.equal(fs.readFileSync(path.join(sb.home, '.ssh', 'authorized_keys'), 'utf8'), `ssh-ed25519 ${OTHER} a\n${mine}`, `${mode}: 원본 그대로`);
  }
  // ③ .ssh 의 다른 파일 · 비밀번호 · crontab — 계정을 둔다
  for (const [o, keep] of [[{ sshFiles: ['id_ed25519'] }, 'ssh-files'], [{ sshFiles: ['authorized_keys2'] }, 'ssh-files'], [{ pass: '$6$salt$hash' }, 'password'], [{ pass: '' }, 'password'], [{ cron: true }, 'crontab']]) {
    sb = sandbox({ keys: mine, ...o });
    r = runUnprep(sb, 'dvcmon', { removeAccount: true });
    assert.equal(r.p.keep, keep, JSON.stringify(o)); assert.equal(r.acctGone, false);
  }
  assert.equal(runUnprep(sandbox({ keys: mine, pass: '!' }), 'dvcmon', { removeAccount: true }).p.deleted, true, '잠긴 비밀번호(!)는 준비가 만든 그대로');
  // ④ 홈이 심링크 — 보지 않고 '없음' 이라 하지 않는다 · 홈이 아예 없으면 키도 없다
  sb = sandbox({ keys: mine, homeLink: true });
  r = runUnprep(sb, 'dvcmon'); assert.equal(r.p.fail, 'acct-home', r.out);
  sb = sandbox({ keys: mine }); fs.rmSync(sb.home, { recursive: true });
  r = runUnprep(sb, 'dvcmon'); assert.equal(r.p.ok, true); assert.equal(r.p.absent, true);
  // 반증 2차 unprep2-3 · 2-4 · 2-5 · 2-6: 홈 밖 키 소스 · 읽지 못한 홈 · 공백 이름 · 시스템 crontab · at
  const keepOf = (o) => runUnprep(sandbox({ keys: mine, ...o }), 'dvcmon', { removeAccount: true }).p.keep;
  assert.equal(keepOf({ sshdCfg: 'authorizedkeysfile .ssh/authorized_keys /etc/ssh/keys/%u\nauthorizedkeyscommand none\ntrustedusercakeys none' }), null, '홈 밖 파일이 없으면 그대로(지움)');
  { const sb2 = sandbox({ keys: mine, sshdCfg: `authorizedkeysfile .ssh/authorized_keys ${DIR}/central-%u\nauthorizedkeyscommand none\ntrustedusercakeys none` });
    fs.writeFileSync(path.join(DIR, 'central-dvcmon'), `ssh-ed25519 ${OTHER} ops\n`);
    const r2 = runUnprep(sb2, 'dvcmon', { removeAccount: true }); assert.equal(r2.p.keep, 'other-keys', '중앙 AuthorizedKeysFile 에 줄이 있으면 둔다'); fs.rmSync(path.join(DIR, 'central-dvcmon')); }
  assert.equal(keepOf({ sshdCfg: 'authorizedkeysfile .ssh/authorized_keys\nauthorizedkeyscommand /usr/bin/sss_ssh_authorizedkeys\ntrustedusercakeys none' }), 'other-auth');
  assert.equal(keepOf({ sshdCfg: 'authorizedkeysfile .ssh/authorized_keys\nauthorizedkeyscommand none\ntrustedusercakeys /etc/ssh/ca.pub' }), 'other-auth');
  assert.equal(keepOf({ sshdCfg: false }), 'sshd-unknown', '설정을 읽지 못하면 둔다');
  assert.equal(keepOf({ homeUnreadable: true }), 'home-unreadable', 'root 가 홈을 못 읽으면 둔다(예전엔 없음으로 열렸다)');
  assert.equal(keepOf({ homeUnreadable: 'top' }), 'home-unreadable', '홈 맨 위 목록만 못 읽어도 둔다(.ssh 만 보고 지우지 않는다)');
  assert.equal(keepOf({ extraHome: ['.bashrc .profile'] }), 'home-files', '이름에 공백 — 낱말로 나눠 skel 로 보지 않는다');
  assert.equal(keepOf({ sysCron: '* * * * * dvcmon /opt/job.sh\n' }), 'crontab', '/etc/crontab 의 사용자 칸');
  assert.equal(keepOf({ sysCron: '# * * * * * dvcmon x\n* * * * * root x\n' }), null, '주석 · 다른 계정은 아님');
  assert.equal(keepOf({ atq: '5\tThu Nov 27 10:00:00 2026 a dvcmon' }), 'crontab', 'at 대기열');
  { const sb3 = sandbox({ keys: Buffer.concat([Buffer.from(`ssh-ed25519 ${OTHER} ops\n`), mine]), outerBlind: true });
    assert.equal(runUnprep(sb3, 'dvcmon', { removeAccount: true }).p.keep, 'other-keys', 'root 가 못 읽어도 그 계정 권한으로 센 남은 키로 둔다(반증 2차 unprep2-4)'); }
  { const r4 = runUnprep(sandbox({ keys: mine, userdelHome: true }), 'dvcmon', { removeAccount: true });
    assert.equal(r4.p.deleted, true); assert.equal(r4.p.homeLeft, true, 'userdel 실패 · 계정은 지워짐 — 홈이 남았을 수 있음'); }
  for (const f of fs.existsSync('/etc/skel') ? fs.readdirSync('/etc/skel').slice(0, 2) : []) {
    assert.equal(runUnprep(sandbox({ keys: mine, extraHome: [f] }), 'dvcmon', { removeAccount: true }).p.deleted, true, `skel 파일(${f})만 있으면 지운다`);
  }
  // ⑤ getent — 2(없음)만 '계정 없음' · 그 밖은 모름(멈춤)
  assert.equal(runUnprep(sandbox({ getentRc: 2 }), 'dvcmon').p.noacct, true);
  for (const rc of [1, 3, 127]) assert.equal(runUnprep(sandbox({ getentRc: rc }), 'dvcmon').p.fail, 'acct-lookup', String(rc));
});

test('② 실행 — sudo 비밀번호면 올리지 않는다 · 명령 값 · partial · 준비 계정 자신 · 시한 산수', async () => {
  I._resetInstallForTest();
  const T = { id: 'fm-aaaaaaaa09', name: 'kr-db-09', host: '10.1.0.9', port: 22, username: 'dvcmon' };
  const KEYS = { keyInfo: () => ({ usable: true, fingerprint: 'SHA256:fk', publicKey: `ssh-ed25519 ${BLOB} dvc-focusmon` }) };
  const credOk = () => ({ state: 'ok', src: 'corp', acct: 'root', key: 'kr-root', auth: { username: 'root', privateKey: 'ROOT-PEM', fingerprint: 'SHA256:rootfp' } });
  const fake = ({ priv = 'root', out = '##DQ step key\n##DQ removed 1\n##DQ keys 0\n##DQ ok\n##DQ rc 0' } = {}) => {
    const log = { execs: [], writes: [] };
    return { log, connect: async (_o, fn) => fn({ exec: async (cmd) => { log.execs.push(cmd); return cmd === I.PRIV_COMMAND ? { stdout: `##DI priv ${priv}\n` } : { stdout: out }; }, writeFile: async (p, c, m) => { log.writes.push({ p, c, m }); } }) };
  };
  let f = fake({ priv: 'no' });
  assert.equal((await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk })).unprep.code, 'sudo-password'); assert.equal(f.log.writes.length, 0);
  f = fake();
  let r = await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: false } });
  assert.equal(r.unprep.code, 'ok'); assert.equal(r.unprep.removed, 1);
  assert.match(f.log.writes[0].p, UP.UNPREP_FILE_RE); assert.equal(f.log.writes[0].c, UP.unprepScript({ blob: BLOB }, { removeAccount: false }), '올린 파일에 이 노드 블롭 · 선택이 고정');
  assert.match(f.log.execs.find((x) => x.includes('.dvc-fm-unprep.')), /^\/bin\/sh "\$HOME\/\.dvc-fm-unprep\.[0-9a-f]{16}\.sh" dvcmon; echo "##DQ rc \$\?"; rm -f /, 'root 접속이면 sudo 없이 · 값은 계정 이름 하나');
  f = fake({ out: '##DQ step key\n##DQ removed 1\n##DQ keys 0\n##DQ step acct\n##DQ keep unmarked\n##DQ ok\n##DQ rc 0' });
  r = await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: true } });
  assert.equal(r.unprep.code, 'partial'); assert.equal(r.unprep.keep, 'unmarked'); assert.equal(r.unprep.asked, true);
  f = fake({ out: '##DQ step acct\n##DQ keep evil-thing\n##DQ ok' });
  assert.equal((await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: true } })).unprep.keep, 'userdel', '모르는 까닭은 정해 둔 이름으로');
  assert.equal((await UP.unprepOnce({ ...T, username: 'root' }, { keys: KEYS, connect: f.connect, credOf: credOk })).unprep.code, 'acct-root');
  assert.equal((await UP.unprepOnce({ ...T, username: 'root2' }, { keys: KEYS, connect: f.connect, credOf: () => ({ ...credOk(), auth: { ...credOk().auth, username: 'root2' } }) })).unprep.code, 'acct-prep', '수집 계정이 준비 계정 자신');
  assert.equal((await UP.unprepOnce(T, { keys: { keyInfo: () => ({ usable: false }) }, connect: f.connect, credOf: credOk })).unprep.code, 'no-key');
  assert.ok(UP.UNPREP_BUDGET.total <= UP.UNPREP_TIMEOUT_MS);
  assert.ok((UP.UNPREP_REMOTE_LIMIT_S + B.REMOTE_KILL_S) * 1000 < UP.UNPREP_EXEC_MS);
});

test('③ 접속 준비가 만든 계정에 표지(GECOS)를 남긴다 — 되돌리기가 그 표지로 가른다', () => {
  assert.equal(PR.ACCT_MARK, 'dvc-focusmon');
  assert.match(PR.prepScript(PR.keyLineFor(`ssh-ed25519 ${BLOB} dvc-focusmon`), { conn: { caddr: '10.0.0.1', laddr: '10.0.0.2', lport: 22 } }), /useradd -m -c 'dvc-focusmon' -s "\$S" "\$A"/);
  assert.match(UP.unprepScript({ blob: BLOB }, { removeAccount: true }), /if \[ "\$G" != 'dvc-focusmon' \]; then echo '##DQ keep unmarked'/);
});

test('④ 중앙 — 접수 · 엣지 배달은 caps unprep 에만 · 결과 정제 · 반영 · 계정 지우기 거절(같은 계정의 다른 항목)', async () => {
  const A = await import('../src/focusmon/audit/service.js');
  const Wk = await import('../src/agent/focusMonWorker.js');
  A._resetForTest();
  const te = { id: 'fm-eeeeeeee09', name: 'pl-db-09', host: '10.48.0.9', port: 22, username: 'dvcmon', agent: 'edge-pl' };
  const mine = new Map([[te.id, te]]);
  A.handleEdgeAudit('edge-pl', mine, { cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } }, credPrep: { [te.id]: { state: 'ok', src: 'corp', acct: 'root', key: 'pl-root' } } }, Date.now());
  const r = A.requestUnprep(te, { by: 'own', removeAccount: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.removeAccount, true);
  assert.equal(A.requestUnprep(te, { by: 'own' }).code, 'busy');
  assert.equal(A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'prep', 'uninstall'], credPrep: { [te.id]: { state: 'ok', acct: 'root' } } }, Date.now() + 500).jobs.length, 0, '옛 엣지에는 배달하지 않는다');
  const out = A.handleEdgeAudit('edge-pl', mine, { caps: ['unprep'], credPrep: { [te.id]: { state: 'ok', acct: 'root' } } }, Date.now() + 1000);
  const job = out.jobs.find((j) => j.mode === 'unprep');
  assert.ok(job); assert.equal(job.expect.removeAccount, true); assert.ok(Array.isArray(out.known));
  const c = A.cleanEdgeResult({ mode: 'unprep', ok: true, kind: 'done', unprep: { code: 'partial', keep: 'evil', removed: 99999, keys: -1, deleted: 'yes', acct: 'r<o>' } });
  assert.deepEqual({ code: c.unprep.code, keep: c.unprep.keep, removed: c.unprep.removed, keys: c.unprep.keys, deleted: c.unprep.deleted, acct: c.unprep.acct }, { code: 'partial', keep: null, removed: null, keys: null, deleted: false, acct: '' }, '범위 밖 수는 모름(0 이 아니다)');
  A.handleEdgeAudit('edge-pl', mine, { caps: ['unprep'], results: [{ runId: r.runId, result: { mode: 'unprep', ok: true, kind: 'done', unprep: { code: 'partial', step: 4, removed: 1, keys: 0, keep: 'unmarked', acct: 'root' } } }] }, Date.now() + 2000);
  await new Promise((x) => setTimeout(x, 50));
  const rec = A.readinessOf(te.id);
  assert.equal(rec.lastUnprep.code, 'partial'); assert.equal(rec.lastUnprep.keep, 'unmarked'); assert.equal(rec.lastUnprep.asked, true); assert.equal(rec.lastError ?? null, null, '점검 오류 칸에 적지 않는다');
  // 같은 서버 · 같은 수집 계정의 다른 항목 — 계정 지우기는 거절(키만은 된다)
  const twin = { ...te, id: 'fm-eeeeeeee10' };
  assert.equal(A.requestUnprep(te, { by: 'own', removeAccount: true, peers: [te, twin], now: Date.now() + 3000 }).code, 'host-shared');
  assert.equal(A.requestUnprep(te, { by: 'own', removeAccount: false, peers: [te, twin], now: Date.now() + 3000 }).ok, true);
  assert.ok(Wk.EDGE_AUDIT_CAPS.includes('unprep'));
});

test('⑤ 라우트 문 · 감사 · 데모 · 웹 글 1:1', async () => {
  process.env.AUTH_ENABLED = 'true'; process.env.SETTINGS_OWNERS = 'own'; process.env.AUTH_SECRET = 'test-secret-unprep-3590-xxxxxxxxxxxxxxxxxxxxxxxxxx';
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const { auditEntriesWithAction } = await import('../src/audit.js');
  const W = await import('../../web/src/views/tools/focusMonPrepText.js');
  const users = { own: { username: 'own', role: 'admin', scope: null }, adm: { username: 'adm', role: 'admin', scope: null }, demoOwn: { username: 'own', role: 'admin', scope: null, demoGuest: true } };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = users[req.headers['x-test-user'] || 'own']; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (who, body) => { const r = await fetch(`${base}/api/tools/focus-mon/prep/undo`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': who }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    assert.equal((await call('adm', { ids: ['fm-d0000001'] })).body.requiredOwner, true);
    const d = await call('demoOwn', { ids: ['fm-d0000001'] }); assert.equal(d.status, 403); assert.match(String(d.body.reason), /데모 계정/);
    const ok = await call('own', { ids: ['fm-d0000001'], removeAccount: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.ok(ok.body.results[0].ok, JSON.stringify(ok.body.results));
    assert.ok(auditEntriesWithAction('focus-mon.prep.undo').some((e) => /계정 지우기 고름/.test(e.detail || '')));
    const g = await fetch(`${base}/api/tools/focus-mon/prep`, { headers: { 'x-test-user': 'own' } }).then((x) => x.json());
    assert.deepEqual(g.unprepCodes, [...UP.UNPREP_CODES]); assert.equal(g.accountMark, 'dvc-focusmon');
  } finally { svc.stopFocusMon(); srv.close(); }
  assert.deepEqual(Object.keys(W.UNPREP_CODE_TEXT).sort(), [...UP.UNPREP_CODES].sort());
  assert.deepEqual(Object.keys(W.UNPREP_KEEP_TEXT).sort(), [...UP.UNPREP_KEEPS].sort());
  assert.deepEqual(Object.keys(W.UNPREP_FAIL_TEXT).sort(), [...UP.UNPREP_FAILS].sort(), '멈춘 까닭 글도 1:1(반증 unprep-7 — 예전엔 화면에 없었다)');
  assert.match(W.unprepResultText({ code: 'script', fail: 'key-write' }).sub, /안전하게 바꾸지 못함/);
  assert.deepEqual([W.unprepResultText({ code: 'ok', noacct: true }).tone, W.unprepResultText({ code: 'ok', noacct: true }).label], ['warn', '계정을 찾지 못함 — 키를 거두지 못했을 수 있음'], '반증 2차 unprep2-1: 없음과 장애를 가를 수 없다 — 성공이라 하지 않는다');
  assert.match(W.unprepResultText({ code: 'ok', deleted: true, asked: true, homeLeft: true }).sub, /홈 폴더는 남았을 수 있음/);
  const login = { kind: 'ok', at: 1000 };
  assert.equal(W.prepRowState({ login, cred: { state: 'ok' } }).settled, true);
  assert.equal(W.prepRowState({ login, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000 } }).settled, false, '되돌린 뒤에는 다시 준비할 수 있다(반증 unprep-6)');
  assert.equal(W.prepRowState({ login: { kind: 'ok', at: 3000 }, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000 } }).settled, false, '반증 2차 unprep2-2: 로그인 시각이 밀려도(엣지 상태 시각) 새 준비 전까지는 다시 준비할 수 있다');
  assert.equal(W.prepRowState({ login: { kind: 'ok', at: 3000 }, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000 }, lastPrep: { at: 2500, code: 'ok' } }).settled, true, '그 뒤에 다시 준비했으면 준비됨');
  const t = W.unprepResultText({ code: 'partial', removed: 1, keys: 0, asked: true, keep: 'audit-sudoers' });
  assert.equal(t.tone, 'warn'); assert.match(t.sub, /키 줄 1개 거둠 · 남은 키 0줄 · 계정 둠 — 디스크 점검 sudoers/);
  assert.equal(W.unprepRowState({ username: 'root', cred: { state: 'ok' } }).can, false);
  assert.equal(W.unprepRowState({ username: 'u', cred: { state: 'ok' }, job: { mode: 'run' } }).can, false);
  assert.equal(W.unprepRowState({ username: 'u', cred: { state: 'ambig' } }).needPick, true);
});
