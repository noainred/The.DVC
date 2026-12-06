/**
 * focusMonUnprep3590.test.js — 접속 준비 **되돌리기**(v3.81.0 묶음 C ⑨ — '만든 계정 지우기 / 키 거두기' · 사용자 "모두 넣어서 구현해줘").
 *  ① 되돌리기 파일을 **실제로 셸로**(가짜 getent · runuser · pgrep · userdel — 실제 계정 · /etc 를 건드리지 않는다): 이 노드 키 줄만 뺀다 · 다른 키 · 주석은 둔다 ·
 *     심링크 거부 · 계정 지우기는 포탈 표지 · 남은 키 없음 · 프로세스 없음 · 디스크 점검 sudoers 에 없음 · 홈에 다른 것 없음일 때만
 *  ② 실행 — sudo 비밀번호면 올리지 않는다 · 명령 값은 계정 이름 하나 · 계정 지우기를 골랐는데 두었으면 partial · 준비 계정 자신 · root 거절 · 시한 산수
 *  ③ 접속 준비가 만든 계정에 표지를 남긴다(GECOS) — 되돌리기가 그 표지로 가른다
 *  ⑥ 반증 3차(unprep3-1 · 3-2 · 3-3 · 3-5): 이 접속의 주소 · 포트로 sshd -T · 설정 본문의 Match 블록 키 소스(Include 포함) · %U · 시한에 끊겨도 한 일이 남음
 *  ⑦ 반증 3차 unprep3-1 · 3-2 를 **실제 sshd**(-f 로 감싼 하네스 · 이 컨테이너에 /usr/sbin/sshd 가 있을 때만)로 — Match LocalPort · LocalAddress · Address · Host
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

const CONN = Object.freeze({ caddr: '10.0.0.5', laddr: '10.1.0.9', lport: 22 });
const REAL_SSHD = '/usr/sbin/sshd';
// 반증 3차: 설정 본문(cfgTree — 샌드박스 ssh 폴더 안의 상대 경로 → 내용 · {link} 심링크 · {dir} 폴더) · 실제 sshd 감싸기(realSshd) · 안쪽 뒤에 멈추는 runuser(ruHang) · 안쪽을 돌리지 못한 runuser(ruFail)
function sandbox({ gecos = PR.ACCT_MARK, keys = null, procs = false, sudoers = '', extraHome = [], acct = 'dvcmon', uid = 1500, pass = '!!', cron = false, getentRc = null, sshFiles = [], homeLink = false, grepFail = null, sshdCfg = null, sysCron = '', atq = '', homeUnreadable = false, outerBlind = false, userdelHome = false,
  cfgTree = null, realSshd = false, ruHang = false, ruFail = false } = {}) {
  const root = fs.mkdtempSync(path.join(DIR, 'sb-'));
  const ssh = path.join(root, 'ssh'); fs.mkdirSync(ssh);
  for (const [rel, v] of Object.entries(cfgTree || { sshd_config: 'PubkeyAuthentication yes\n' })) {
    const f = path.join(ssh, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
    if (v && typeof v === 'object' && v.link) fs.symlinkSync(v.link, f);
    else if (v && typeof v === 'object' && v.dir) fs.mkdirSync(f);
    else fs.writeFileSync(f, String(v).split('@SSH@').join(ssh));
  }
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
  w('sshd', realSshd ? `echo "sshd $*" >> '${log}'; exec ${REAL_SSHD} -f '${path.join(ssh, 'sshd_config')}' "$@"`
    : `echo "sshd $*" >> '${log}'\n${sshdCfg === false ? 'exit 255' : `cat <<'CF'\n${sshdCfg || 'authorizedkeysfile .ssh/authorized_keys\nauthorizedkeyscommand none\nauthorizedprincipalscommand none\ntrustedusercakeys none'}\nCF`}`);
  w('atq', atq ? `printf '%s\\n' '${atq}'` : 'exit 0');
  const etc = path.join(root, 'etc'); fs.mkdirSync(path.join(etc, 'cron.d'), { recursive: true }); fs.writeFileSync(path.join(etc, 'crontab'), sysCron);
  // homeUnreadable 'top' — 홈 맨 위 목록만 못 읽음(.ssh 는 읽힘 — 변이 3회차: 맨 위 검사를 빼도 .ssh 검사가 같은 까닭을 내 살아남았다)
  if (homeUnreadable) w('ls', `for a; do case "$a" in -*) ;; ${homeUnreadable === 'top' ? '*/home/*/.ssh) ;; ' : ''}*/home/*) exit 2 ;; esac; done; exec /bin/ls "$@"`);
  // root 쪽(바깥)만 키 파일을 못 읽는 경우 흉내 — 바깥 검사 grep(-avE)은 아무것도 못 찾고, 안쪽(그 계정 · -acvE)은 그대로
  if (outerBlind) w('grep', `case "$1" in -avE) exit 1 ;; esac; exec /usr/bin/grep "$@"`);
  // userdel 이 홈을 못 지우고 실패(계정 줄은 지움)
  if (userdelHome) w('userdel', `for a; do n="$a"; done; grep -v "^$n:" '${pw}' > '${pw}.n'; mv '${pw}.n' '${pw}'; exit 12`);
  if (grepFail) w('grep', `case "$1" in -avF) ${grepFail === 'error' ? 'printf "%s\\n" "keep-only-first"; exit 2' : 'exit 0'} ;; esac; exec /usr/bin/grep "$@"`);
  w('runuser', ruFail ? `echo "runuser $1 $2" >> '${log}'; exit 1` : ruHang ? `echo "runuser $1 $2" >> '${log}'; shift 3; "$@"; r=$?; sleep 30; exit $r` : `echo "runuser $1 $2" >> '${log}'; shift 3; exec "$@"`);
  w('id', 'echo 0');
  w('pgrep', procs ? 'echo 4242; exit 0' : 'exit 1');
  if (!userdelHome) w('userdel', `echo "userdel $*" >> '${log}'; for a; do n="$a"; done; grep -v "^$n:" '${pw}' > '${pw}.n'; mv '${pw}.n' '${pw}'; rm -rf '${home}'`);
  const sud = path.join(root, 'sudoers'); fs.writeFileSync(sud, sudoers);
  return { root, bin, home, pw, log, sud, cronDir, etc, ssh };
}
function runUnprep(sb, acct, { removeAccount = false, args, env = {}, conn = CONN, wrap = null } = {}) {
  const s = UP.unprepScript({ blob: BLOB }, { removeAccount, conn })
    .split(`SSHC='${UP.SSHD_CONFIG_PATH}'`).join(`SSHC='${path.join(sb.ssh, 'sshd_config')}'`)   // 실제 /etc/ssh 대신 샌드박스 설정 본문
    .split(`SSHE='${UP.SSHD_DIR}'`).join(`SSHE='${sb.ssh}'`)
    .replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin; export PATH', `PATH=${sb.bin}:/usr/bin:/bin; export PATH`)
    .split(B.SUDOERS_PATH).join(sb.sud)   // 실제 /etc/sudoers.d 대신 시험 파일
    .split('/var/spool/cron').join(sb.cronDir)
    .split('/etc/crontab').join(`${sb.etc}/crontab`).split('/etc/cron.d/').join(`${sb.etc}/cron.d/`);
  const f = path.join(sb.root, 'unprep.sh'); fs.writeFileSync(f, s);
  const r = spawnSync(wrap ? wrap[0] : 'sh', [...(wrap ? wrap.slice(1) : []), ...(wrap ? ['sh'] : []), f, ...(args || [acct])], { encoding: 'utf8', env: { ...process.env, ...env } });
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
  // 표지가 없는 계정(사람이 만들었거나 v3.81.0 전) — 둔다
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
  const fake = ({ priv = 'root', out = '##DQ step key\n##DQ removed 1\n##DQ keys 0\n##DQ ok\n##DQ rc 0', conn = '##DP conn 10.0.0.5 50122 10.1.0.9 22' } = {}) => {
    const log = { execs: [], writes: [] };
    return { log, connect: async (_o, fn) => fn({ exec: async (cmd) => { log.execs.push(cmd); return cmd === PR.PREP_PRIV_COMMAND ? { stdout: `##DI priv ${priv}\n${conn}\n` } : { stdout: out }; }, writeFile: async (p, c, m) => { log.writes.push({ p, c, m }); } }) };
  };
  let f = fake({ priv: 'no' });
  assert.equal((await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk })).unprep.code, 'sudo-password'); assert.equal(f.log.writes.length, 0);
  f = fake();
  let r = await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: false } });
  assert.equal(r.unprep.code, 'ok'); assert.equal(r.unprep.removed, 1);
  assert.match(f.log.writes[0].p, UP.UNPREP_FILE_RE); assert.equal(f.log.writes[0].c, UP.unprepScript({ blob: BLOB }, { removeAccount: false, conn: CONN }), '올린 파일에 이 노드 블롭 · 선택 · 이 접속의 주소 · 포트가 고정');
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
  // 반증 4차 unprep4-2: 판정은 서버가 이어 적은 두 시각(lastUnprep.goneAt · lastPrep.keyAt)으로 — 아래 입력은 서버 모양 그대로(⑧ 이 실제 반영 경로로 본다)
  assert.equal(W.prepRowState({ login, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000, goneAt: 2000 } }).settled, false, '되돌린 뒤에는 다시 준비할 수 있다(반증 unprep-6)');
  assert.equal(W.prepRowState({ login: { kind: 'ok', at: 3000 }, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000, goneAt: 2000 } }).settled, false, '반증 2차 unprep2-2: 로그인 시각이 밀려도(엣지 상태 시각) 새 준비 전까지는 다시 준비할 수 있다');
  assert.equal(W.prepRowState({ login: { kind: 'ok', at: 3000 }, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000, goneAt: 2000 }, lastPrep: { at: 2500, code: 'ok', added: true, keyAt: 2500 } }).settled, true, '그 뒤에 다시 준비했으면(키를 넣고 확인) 준비됨');
  // 반증 3차 unprep3-4: 실패한 준비는 '새 준비' 가 아니다 — 낡은 '연결됨' 으로 다시 잠그지 않는다(웹 시험이 코드마다 본다)
  for (const code of ['unreachable', 'sudo-password', 'lost', 'busy', 'queue-full', 'not-mine']) {
    assert.equal(W.prepRowState({ login, cred: { state: 'ok' }, lastUnprep: { code: 'ok', removed: 1, at: 2000, goneAt: 2000 }, lastPrep: { at: 3000, code, keyAt: null } }).can, true, code);
  }
  // 반증 3차 unprep3-8: 확인 창 목록(조건) + 결과만인 까닭 = 서버 UNPREP_KEEPS(1:1)
  assert.deepEqual([...W.unprepKeepConditions().map((x) => x.key), ...W.UNPREP_KEEP_RESULT_ONLY].sort(), [...UP.UNPREP_KEEPS].sort());
  assert.ok(UP.UNPREP_KEEPS.includes('sshd-match'));
  assert.match(W.UNPREP_KEEP_TEXT.busy, /수집을 끝낸 뒤 다시 되돌리세요/, '반증 3차 unprep3-7: 수집 중이면 할 일');
  const t = W.unprepResultText({ code: 'partial', removed: 1, keys: 0, asked: true, keep: 'audit-sudoers' });
  assert.equal(t.tone, 'warn'); assert.match(t.sub, /키 줄 1개 거둠 · 남은 키 0줄 · 계정 둠 — 디스크 점검 sudoers/);
  assert.equal(W.unprepRowState({ username: 'root', cred: { state: 'ok' } }).can, false);
  assert.equal(W.unprepRowState({ username: 'u', cred: { state: 'ok' }, job: { mode: 'run' } }).can, false);
  assert.equal(W.unprepRowState({ username: 'u', cred: { state: 'ambig' } }).needPick, true);
});

const MINE = `restrict ssh-ed25519 ${BLOB} dvc-focusmon\n`;
test('⑥-1 반증 3차 unprep3-1 — 이 접속의 주소 · 포트로 sshd -T · 접속 값을 모르면 키만 거두고 계정은 둔다', () => {
  const mine = MINE;
  // 3-1: 명세는 접속 준비(prep.js)와 같은 꼴 — user · host · addr · laddr · lport(수정 전: host=localhost,addr=127.0.0.1 — Match LocalPort 가 있으면 sshd -T 가 늘 실패)
  let sb = sandbox({ keys: mine });
  let r = runUnprep(sb, 'dvcmon', { removeAccount: true });
  assert.equal(r.p.deleted, true, r.out);
  assert.match(r.log, /^sshd -T -C user=dvcmon,host=10\.0\.0\.5,addr=10\.0\.0\.5,laddr=10\.1\.0\.9,lport=22$/m, r.log);
  // 접속 값을 모르면 키는 거두고 계정은 둔다(sshd 에 묻지 않는다)
  sb = sandbox({ keys: mine });
  r = runUnprep(sb, 'dvcmon', { removeAccount: true, conn: null });
  assert.equal(r.p.removed, 1, r.out); assert.equal(r.p.keep, 'sshd-unknown'); assert.equal(r.acctGone, false); assert.doesNotMatch(r.log, /^sshd /m);
  assert.equal(runUnprep(sandbox({ keys: mine }), 'dvcmon', { conn: null }).p.removed, 1, '계정 지우기를 고르지 않으면 접속 값과 무관');
});

test('⑥-2 반증 3차 unprep3-2 — 설정 본문(Include 포함)의 Match 블록 안 키 소스는 계정을 둔다 · 못 읽음 · 모름은 sshd-unknown', () => {
  const mine = MINE;
  // 3-2: 설정 본문에서 Match 줄 뒤의 키 소스 → 둔다(sshd-match) · none · 다른 지시어 · 주석은 아님
  const keepCfg = (tree, o = {}) => { const x = runUnprep(sandbox({ keys: mine, cfgTree: tree, ...o }), 'dvcmon', { removeAccount: true }); return x.p.keep ?? (x.p.deleted ? 'deleted' : `?${x.out}`); };
  assert.equal(keepCfg({ sshd_config: 'Match Address 10.0.0.0/8\n  AuthorizedKeysFile .ssh/authorized_keys /etc/ssh/keys/%u\n' }), 'sshd-match', 'Match Address 안의 홈 밖 키 파일');
  assert.equal(keepCfg({ sshd_config: 'Match Host *.corp\n\tAuthorizedKeysCommand /usr/bin/fetch-keys %u\n' }), 'sshd-match', 'Match Host 안의 키 명령');
  assert.equal(keepCfg({ sshd_config: 'match user ops\n  trustedusercakeys /etc/ssh/ca.pub\n' }), 'sshd-match', '대소문자 무시');
  assert.equal(keepCfg({ sshd_config: 'Match Group admins\n  AuthorizedPrincipalsFile /etc/ssh/principals/%u\n' }), 'sshd-match');
  assert.equal(keepCfg({ sshd_config: 'Match User x\n  AuthorizedPrincipalsCommand=/usr/bin/p %u\n' }), 'sshd-match', '키워드=값 꼴');
  assert.equal(keepCfg({ sshd_config: 'Match User x\n  AuthorizedKeysCommand none\n  TrustedUserCAKeys NONE\n  ForceCommand internal-sftp\n' }), 'deleted', '값 none(대소문자 무시) · 키 소스가 아닌 지시어는 아님');
  assert.equal(keepCfg({ sshd_config: 'AuthorizedKeysFile .ssh/authorized_keys\nMatch User x\n  X11Forwarding no\n' }), 'deleted', 'Match 앞(전역)의 키 소스는 sshd -T 가 본다');
  assert.equal(keepCfg({ sshd_config: '#Match User anoncvs\n#  AuthorizedKeysFile /etc/x/%u\n' }), 'deleted', '주석');
  // Include — 상대 경로는 /etc/ssh 기준 · Match 안의 Include 는 그 파일 전체가 Match 안 · 여러 단 · 글롭
  assert.equal(keepCfg({ sshd_config: 'Match User ops\n  Include extra.conf\n', 'extra.conf': 'AuthorizedKeysFile /etc/ssh/k/%u\n' }), 'sshd-match', 'Match 안의 Include');
  assert.equal(keepCfg({ sshd_config: 'Include sshd_config.d/*.conf\n', 'sshd_config.d/50-site.conf': 'Match Address 10.0.0.0/8\n  AuthorizedKeysFile /etc/ssh/k/%u\n' }), 'sshd-match', 'Include 한 파일 안의 Match');
  assert.equal(keepCfg({ sshd_config: 'Include d/*.conf\n', 'd/10.conf': 'Include deep/x.conf\n', 'deep/x.conf': 'Match User a\n  AuthorizedKeysFile /k/%u\n' }), 'sshd-match', '두 단 Include');
  assert.equal(keepCfg({ sshd_config: 'Match User a\n  Include l1.conf\n', 'l1.conf': 'Include l2.conf\n', 'l2.conf': 'AuthorizedKeysFile /k/%u\n' }), 'sshd-match', 'Match 안의 두 단 Include — 둘째 파일도 Match 안');
  assert.equal(keepCfg({ sshd_config: 'Include @SSH@/abs.conf\n', 'abs.conf': 'Match User a\n  AuthorizedKeysCommand /x\n' }), 'sshd-match', '절대 경로 Include');
  assert.equal(keepCfg({ sshd_config: 'Include g.conf\nMatch User a\n  X11Forwarding no\n', 'g.conf': 'AuthorizedKeysFile .ssh/authorized_keys\n' }), 'deleted', 'Match 앞의 Include 는 전역');
  assert.equal(keepCfg({ sshd_config: 'Include m.conf\nAuthorizedKeysFile .ssh/authorized_keys\n', 'm.conf': 'Match User a\n  X11Forwarding no\n' }), 'deleted', 'Include 한 파일의 Match 는 부모로 번지지 않는다(실제 sshd 9.6 과 같다)');
  assert.equal(keepCfg({ sshd_config: 'Include nothing.d/*.conf /etc/ssh/none-such.conf\n' }), 'deleted', '맞는 파일이 없는 Include 는 sshd 도 건너뛴다');
  // 못 읽음 · 모름 → sshd-unknown
  assert.equal(keepCfg({ 'other.conf': 'x\n' }), 'sshd-unknown', 'sshd_config 가 없음');
  assert.equal(keepCfg({ sshd_config: 'Include dangling.conf\n', 'dangling.conf': { link: '/nonexistent/dvc-x.conf' } }), 'sshd-unknown', '끊긴 심링크 Include');
  assert.equal(keepCfg({ sshd_config: 'Include adir\n', adir: { dir: true } }), 'sshd-unknown', '폴더를 Include');
  assert.equal(keepCfg({ sshd_config: 'Include "/etc/ssh/my conf.d/*.conf"\n' }), 'sshd-unknown', '따옴표 · 공백이 든 Include 인자는 나눠 읽지 않는다');
  assert.equal(keepCfg({ sshd_config: 'Include sshd_config\n' }), 'sshd-unknown', '스스로를 Include — 깊이 상한');
  assert.equal(keepCfg({ sshd_config: 'Include a.conf a.conf\n', 'a.conf': 'Include a.conf a.conf\n' }), 'sshd-unknown', '갈래가 늘어남 — 파일 수 상한');
});

test('⑥-3 반증 3차 unprep3-3 — AuthorizedKeysFile 의 %U(숫자 uid)를 푼다 · 모르는 토큰은 모름', () => {
  const mine = MINE;
  // 3-3: %U(숫자 uid) · 모르는 토큰 · %% 글자
  fs.writeFileSync(path.join(DIR, 'centralU-1500'), `ssh-ed25519 ${OTHER} ops\n`);
  fs.writeFileSync(path.join(DIR, 'pct%u'), `ssh-ed25519 ${OTHER} ops\n`);
  const akf = (v) => runUnprep(sandbox({ keys: mine, sshdCfg: `authorizedkeysfile .ssh/authorized_keys ${v}\nauthorizedkeyscommand none\ntrustedusercakeys none` }), 'dvcmon', { removeAccount: true }).p.keep;
  assert.equal(akf(`${DIR}/centralU-%U`), 'other-keys', '%U 를 풀어 중앙 파일의 키를 본다(수정 전: 글자 그대로 — 없는 파일로 보고 지웠다)');
  assert.equal(akf(`${DIR}/central-%Z`), 'sshd-unknown', '풀고도 % 가 남으면 모름');
  assert.equal(akf(`${DIR}/pct%%u`), 'other-keys', '%% 는 글자 % 하나');
  assert.equal(akf(`${DIR}/centralU-%U-none`), null, '풀었는데 파일이 없으면 그대로');
  assert.equal(runUnprep(sandbox({ keys: mine, sshdCfg: 'authorizedkeysfile .ssh/authorized_keys NONE\nauthorizedkeyscommand none\ntrustedusercakeys none' }), 'dvcmon', { removeAccount: true }).p.deleted, true, '값 NONE 은 건너뜀');
  fs.rmSync(path.join(DIR, 'centralU-1500')); fs.rmSync(path.join(DIR, 'pct%u'));
});

test('⑥-4 반증 3차 unprep3-5 — 안쪽 줄은 받는 대로 흘린다(시한에 끊겨도 한 일이 남음) · 종료값은 바깥이 받는다', { skip: spawnSync('sh', ['-c', 'command -v timeout']).status === 0 ? false : 'timeout 명령이 없음(건너뜀)' }, () => {
  const mine = MINE; let sb; let r;
  // 3-5: 안쪽 줄은 받는 대로 흘린다 — runuser 가 안쪽을 마친 뒤 멈춰 시한에 끊겨도 'removed' · 'keys' 가 남는다
  sb = sandbox({ keys: `ssh-ed25519 ${OTHER} ops\n${mine}`, ruHang: true });
  const t0 = Date.now();
  r = runUnprep(sb, 'dvcmon', { wrap: ['timeout', '-k', '1', '2'] });
  assert.ok(Date.now() - t0 < 15_000);
  assert.equal(r.rc, 124, r.out); assert.equal(r.p.ok, false);
  assert.equal(r.p.removed, 1, `시한에 끊겨도 거둔 수가 남는다(수정 전: '##DQ step key' 만) — ${JSON.stringify(r.out)}`); assert.equal(r.p.keys, 1);
  assert.equal(r.keys, `ssh-ed25519 ${OTHER} ops\n`, '키는 실제로 거둬졌다');
  // 종료값은 바깥(root)이 받는다 — 판정용 줄은 출력에 흘리지 않는다 · runuser 가 안쪽을 돌리지 못하면 key-write
  r = runUnprep(sandbox({ keys: mine }), 'dvcmon'); assert.doesNotMatch(r.out, /##DQ irc/); assert.equal(r.p.ok, true);
  r = runUnprep(sandbox({ keys: mine, ruFail: true }), 'dvcmon'); assert.equal(r.p.fail, 'key-write', r.out);
});

test('⑥-5 반증 3차 unprep3-1 — 실행: 접속 준비와 같은 권한 확인으로 이 접속의 주소 · 포트를 받아 파일에 고정 · 모르면 키 거두기만', async () => {
  I._resetInstallForTest();
  const T = { id: 'fm-aaaaaaaa11', name: 'kr-db-11', host: '10.1.0.9', port: 22, username: 'dvcmon' };
  const KEYS = { keyInfo: () => ({ usable: true, fingerprint: 'SHA256:fk', publicKey: `ssh-ed25519 ${BLOB} dvc-focusmon` }) };
  const credOk = () => ({ state: 'ok', src: 'corp', acct: 'root', key: 'kr-root', auth: { username: 'root', privateKey: 'ROOT-PEM', fingerprint: 'SHA256:rootfp2' } });
  const mk = (connLine) => { const log = { execs: [], writes: [] }; return { log, connect: async (_o, fn) => fn({ exec: async (cmd) => { log.execs.push(cmd); return cmd === PR.PREP_PRIV_COMMAND ? { stdout: `##DI priv sudo\n${connLine}` } : { stdout: '##DQ step key\n##DQ removed 1\n##DQ keys 0\n##DQ step acct\n##DQ keep sshd-unknown\n##DQ ok\n##DQ rc 0' }; }, writeFile: async (p, c) => { log.writes.push({ p, c }); } }) }; };
  let f = mk('##DP conn 192.0.2.7 41000 198.51.100.3 2222\n');
  let r = await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: true } });
  assert.equal(f.log.execs[0], PR.PREP_PRIV_COMMAND, '권한 확인은 접속 준비와 같은 명령(SSH_CONNECTION 포함)');
  assert.equal(f.log.writes[0].c, UP.unprepScript({ blob: BLOB }, { removeAccount: true, conn: { caddr: '192.0.2.7', laddr: '198.51.100.3', lport: 2222 } }));
  assert.match(f.log.writes[0].c, /^CADDR='192\.0\.2\.7'$/m); assert.match(f.log.writes[0].c, /^LPORT='2222'$/m);
  assert.match(f.log.execs.find((x) => x.includes('.dvc-fm-unprep.')), /^sudo -n \/bin\/sh "\$HOME\/\.dvc-fm-unprep\.[0-9a-f]{16}\.sh" dvcmon;/, '명령 값은 여전히 계정 이름 하나');
  assert.equal(r.unprep.code, 'partial');
  // 접속 값이 없거나 규칙 밖 — 멈추지 않고(conn-unknown 이 아니다) 빈 값으로 올린다(파일이 계정을 둔다)
  for (const bad of ['', '##DP conn 1.2.3.4;id 1 5.6.7.8 22\n', '##DP conn 1.2.3.4 1 5.6.7.8 99999\n']) {
    f = mk(bad);
    r = await UP.unprepOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { removeAccount: true } });
    assert.equal(f.log.writes.length, 1, JSON.stringify(bad)); assert.equal(f.log.writes[0].c, UP.unprepScript({ blob: BLOB }, { removeAccount: true, conn: null }));
    assert.match(f.log.writes[0].c, /^CADDR=''$/m);
  }
  assert.throws(() => UP.unprepScript({ blob: BLOB }, { conn: { caddr: "1.2.3.4'", laddr: '1.1.1.1', lport: 22 } }), /규칙/);
  assert.throws(() => UP.unprepScript({ blob: BLOB }, { conn: { caddr: '1.2.3.4', laddr: '1.1.1.1', lport: 0 } }), /규칙/);
  assert.throws(() => UP.unprepScript({ blob: BLOB }, { conn: { caddr: '1.2.3.4\n##DP conn 1.1.1.1 1 2.2.2.2 22', laddr: '2.2.2.2', lport: 22 } }), /규칙/);
});

test('⑥-6 반증 4차 unprep4-1 — sshd 가 받아들이는 낯선 키워드 낱말(따옴표 · 맨 앞 = · 낱말 사이 CR)은 모름 · CRLF 파일은 그대로 읽는다', () => {
  const keepCfg = (tree) => { const x = runUnprep(sandbox({ keys: MINE, cfgTree: tree }), 'dvcmon', { removeAccount: true }); return x.p.keep ?? (x.p.deleted ? 'deleted' : `?${x.out}`); };
  const KF = '  AuthorizedKeysFile .ssh/authorized_keys /etc/ssh/keys/%u\n';
  // 수정 전(3차): 키워드를 '"match"' · '' · 'match\raddress' 로 읽어 Match 로 보지 않고 뒤 줄을 전역으로 여겨 지웠다(실제 sshd 9.6 은 모두 Match 블록 — ⑦-3)
  for (const [why, head] of [['따옴표 키워드', '"Match" Address 192.168.0.0/16\n'], ['맨 앞 =', '=Match Address 192.168.0.0/16\n'], ['공백 = 공백', ' = Match Address 192.168.0.0/16\n'],
    ['낱말 가운데 따옴표', 'Mat"ch" Address 192.168.0.0/16\n'], ['낱말 사이 CR', 'Match\rAddress 192.168.0.0/16\n']]) {
    assert.equal(keepCfg({ sshd_config: head + KF }), 'sshd-unknown', why);
  }
  assert.equal(keepCfg({ sshd_config: `Match Address 192.168.0.0/16\n  "AuthorizedKeysFile" .ssh/authorized_keys /etc/ssh/keys/%u\n` }), 'sshd-unknown', 'Match 안의 따옴표 키 파일 지시어');
  assert.equal(keepCfg({ sshd_config: 'Match Address 192.168.0.0/16\n  "AuthorizedKeysCommand" /bin/cat /etc/ssh/keys/%u\n' }), 'sshd-unknown', 'Match 안의 따옴표 키 명령 지시어');
  assert.equal(keepCfg({ sshd_config: '"Include" m.conf\n', 'm.conf': 'Match Address 192.168.0.0/16\n' + KF }), 'sshd-unknown', '따옴표 Include — 그 파일을 훑지 못한다');
  // CRLF 파일(sshd 도 줄 끝 CR 을 지운다) — 빈 줄 · 주석 · 숫자가 든 키워드(X11Forwarding)를 모름으로 보지 않는다 · Include 를 따라간다
  assert.equal(keepCfg({ sshd_config: '# site\r\n\r\nPubkeyAuthentication yes\r\nX11Forwarding no\r\nMatch User ops\r\n  X11Forwarding yes\r\n' }), 'deleted', 'CRLF 이고 Match 안에 키 소스 없음');
  assert.equal(keepCfg({ sshd_config: 'Match User ops\r\n  AuthorizedKeysFile /etc/ssh/keys/%u\r\n' }), 'sshd-match', 'CRLF Match 안의 키 소스');
  assert.equal(keepCfg({ sshd_config: 'Include m.conf\r\n', 'm.conf': 'Match User a\n  AuthorizedKeysCommand /x\n' }), 'sshd-match', 'CRLF Include 도 따라간다(줄 끝 CR 을 인자로 읽지 않는다)');
  assert.equal(keepCfg({ sshd_config: 'AuthorizedKeysFile=.ssh/authorized_keys\nMatch User ops\n  X11Forwarding no\n' }), 'deleted', '키워드=값 꼴은 그대로');
});

// 반증 3차 unprep3-1 · 3-2: 실제 sshd(-f 로 감싼 하네스 — 실제 /etc/ssh 를 읽지도 바꾸지도 않는다). 없으면 건너뛴다(건너뜀 표시).
const HAVE_SSHD = fs.existsSync(REAL_SSHD) && spawnSync('sh', ['-c', 'command -v ssh-keygen']).status === 0;
const realHarness = () => {
  const hk = path.join(DIR, 'hostkey-ed25519');
  if (!fs.existsSync(hk)) assert.equal(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', hk]).status, 0);
  return { hk, real: (cfg) => runUnprep(sandbox({ keys: MINE, realSshd: true, cfgTree: { sshd_config: `HostKey ${hk}\n${cfg}` } }), 'dvcmon', { removeAccount: true }) };
};
const SKIP_REAL = HAVE_SSHD ? false : `${REAL_SSHD} · ssh-keygen 이 없음(건너뜀)`;
test('⑦-1 반증 3차 unprep3-1 — 실제 sshd 로: Match LocalPort · LocalAddress 가 있어도 sshd -T 로 판정한다', { skip: SKIP_REAL }, () => {
  const { hk, real } = realHarness();
  // 실제 sshd 가 이 명세로 설정을 낸다(rc 0)는 것부터 — 아래 판정이 sshd-unknown 으로 빠지지 않게
  assert.equal(spawnSync(REAL_SSHD, ['-f', '/dev/null', '-o', `HostKey=${hk}`, '-T', '-C', 'user=dvcmon,host=10.0.0.5,addr=10.0.0.5,laddr=10.1.0.9,lport=22']).status, 0);
  let r = real('Match LocalPort 2222\n  ForceCommand internal-sftp\n');
  assert.equal(r.p.deleted, true, `Match LocalPort(수정 전: lport 가 명세에 없어 sshd -T 가 255 → sshd-unknown) — ${r.out}`);
  r = real('Match LocalAddress 10.9.9.9\n  ForceCommand internal-sftp\n');
  assert.equal(r.p.deleted, true, `Match LocalAddress(OpenSSH 8.0 은 laddr 없으면 실패 · 이 9.6 은 조용히 불일치) — ${r.out}`);
  // 이 접속에 맞는 Match LocalPort 22 블록(키 소스가 아닌 지시어) — sshd -T 가 이 접속 값으로 그 블록을 적용해도 판정이 끝까지 간다
  r = real('Match LocalPort 22\n  PasswordAuthentication no\n');
  assert.equal(r.p.deleted, true, r.out);
});
test('⑦-2 반증 3차 unprep3-2 · 3-3 — 실제 sshd 로: Match Address · Host 안 중앙 키 파일은 둔다 · 전역 %U 중앙 파일', { skip: SKIP_REAL }, () => {
  const { real } = realHarness(); let r;
  const kd = fs.mkdtempSync(path.join(DIR, 'rk-')); fs.writeFileSync(path.join(kd, 'dvcmon'), `ssh-ed25519 ${OTHER} ops\n`); fs.writeFileSync(path.join(kd, '1500'), `ssh-ed25519 ${OTHER} ops\n`);
  r = real(`Match Address 10.0.0.0/8\n  AuthorizedKeysFile .ssh/authorized_keys ${kd}/%u\n`);
  assert.equal(r.p.keep, 'sshd-match', `Match Address 안의 중앙 키 파일(수정 전: 127.0.0.1 로 봐서 지웠다) — ${r.out}`); assert.equal(r.acctGone, false); assert.equal(r.p.removed, 1, '키는 거둔다');
  r = real(`Match Host *.corp\n  AuthorizedKeysFile .ssh/authorized_keys ${kd}/%u\n`);
  assert.equal(r.p.keep, 'sshd-match', r.out);
  r = real(`AuthorizedKeysFile .ssh/authorized_keys ${kd}/%U\n`);
  assert.equal(r.p.keep, 'other-keys', `전역 %U 중앙 파일(실제 sshd -T 는 %U 를 글자 그대로 낸다) — ${r.out}`);
  r = real(`AuthorizedKeysFile .ssh/authorized_keys ${kd}/none-%u\n`);
  assert.equal(r.p.deleted, true, `대조: 중앙 파일이 없으면 지운다 — ${r.out}`);
});

test('⑦-3 반증 4차 unprep4-1 — 실제 sshd 로: 따옴표 · 맨 앞 = 의 Match 블록은 sshd 가 적용한다 → 모름으로 둔다 · CRLF 는 그대로', { skip: SKIP_REAL }, () => {
  const { hk, real } = realHarness();
  const kd = fs.mkdtempSync(path.join(DIR, 'rk4-')); fs.writeFileSync(path.join(kd, 'dvcmon'), `ssh-ed25519 ${OTHER} ops\n`);
  for (const head of ['"Match" Address 192.168.0.0/16', '=Match Address 192.168.0.0/16']) {
    const cfg = `${head}\n  AuthorizedKeysFile .ssh/authorized_keys ${kd}/%u\n`;
    // 먼저 sshd 의 해석: 배스천(192.168.3.4)에는 그 블록을 적용하고, 이 노드(10.0.0.5)에는 아니다 — 이 노드의 sshd -T 로는 보이지 않는 키 소스
    const f = path.join(DIR, 'q4.cfg'); fs.writeFileSync(f, `HostKey ${hk}\n${cfg}`);
    const at = (a) => spawnSync(REAL_SSHD, ['-f', f, '-T', '-C', `user=dvcmon,host=${a},addr=${a},laddr=10.1.0.9,lport=22`], { encoding: 'utf8' });
    assert.match(at('192.168.3.4').stdout, new RegExp(`^authorizedkeysfile \\.ssh/authorized_keys ${kd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/%u$`, 'm'), head);
    assert.doesNotMatch(at('10.0.0.5').stdout, new RegExp(kd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), head);
    const r = real(cfg);
    assert.equal(r.p.keep, 'sshd-unknown', `${head}(수정 전: 계정을 지웠다) — ${r.out}`); assert.equal(r.acctGone, false); assert.equal(r.p.removed, 1, '키는 거둔다');
  }
  const r = real('PubkeyAuthentication yes\r\n\r\nMatch User ops\r\n  X11Forwarding no\r\n');
  assert.equal(r.p.deleted, true, `CRLF 설정(sshd 가 받아들임)은 모름이 아니다 — ${r.out}`);
});

test('⑧ 반증 4차 unprep4-2 — 되돌림 상태는 확인한 시각(goneAt · keyAt)으로 — 두 번째 되돌리기 · 실패 · lost 가 다시 잠그지 않는다 · 늦게 온 결과는 접수 순서로', async () => {
  const A = await import('../src/focusmon/audit/service.js');
  const W = await import('../../web/src/views/tools/focusMonPrepText.js');
  A._resetForTest();
  const te = { id: 'fm-eeeeeeee21', name: 'pl-db-21', host: '10.48.0.21', port: 22, username: 'dvcmon', agent: 'edge-pl' };
  const mine = new Map([[te.id, te]]);
  let T = Date.now();
  // 엣지가 알려 온 준비 계정(cred 블록과 함께 와야 받는다 · 시한이 있어 묻기 전마다 다시 알린다)
  const sync = (body = {}) => A.handleEdgeAudit('edge-pl', mine, { caps: ['prep', 'unprep'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } }, credPrep: { [te.id]: { state: 'ok', src: 'corp', acct: 'root', key: 'pl-root' } }, ...body }, (T += 1000));
  /** 접수(접수 시각 at 을 함께 돌려준다 — goneAt · keyAt 의 기준) */
  const ask = (mode) => { sync(); const at = (T += 1000); const r = mode === 'unprep' ? A.requestUnprep(te, { by: 'own', removeAccount: true, now: at }) : A.requestPrep(te, { by: 'own', now: at }); assert.equal(r.ok, true, JSON.stringify(r)); return { ...r, at }; };
  const answer = async (mode, runId, payload) => {
    sync({ results: [{ runId, result: { mode, ok: ['ok', 'partial'].includes(payload.code), kind: 'done', [mode]: payload, ...(mode === 'prep' ? { login: { ok: payload.code === 'ok', kind: payload.code === 'ok' ? 'ok' : 'unreachable' } } : {}) } }] });
    await new Promise((x) => setTimeout(x, 30));
  };
  const run = async (mode, payload) => { const r = ask(mode); assert.ok(sync().jobs.some((j) => j.runId === r.runId), '배달'); await answer(mode, r.runId, payload); return r; };
  const lose = (mode) => { const r = ask(mode); A.sweep((T += A.DELIVER_TTL_MS + 60_000)); assert.equal(A.readinessOf(te.id)[mode === 'unprep' ? 'lastUnprep' : 'lastPrep'].code, 'lost'); return r; };
  // 키 로그인 근거는 원래 준비의 연결 시험 'ok'(메모리 — routes loginOf 는 시험 결과를 'auth' 상태보다 먼저 본다)로 고정 — 낡은 '연결됨'
  const st = () => {
    const rec = A.readinessOf(te.id) || {};
    const s = W.prepRowState({ id: te.id, name: te.name, username: 'dvcmon', login: { kind: 'ok', at: 1000 }, cred: { state: 'ok', key: 'k1', acct: 'root' }, credInstall: { state: 'ok', key: 'k1' }, hostShared: false, job: null, lastPrep: rec.lastPrep || null, lastUnprep: rec.lastUnprep || null });
    return { can: s.can, settled: s.settled, goneAt: rec.lastUnprep?.goneAt ?? null, keyAt: rec.lastPrep?.keyAt ?? null };
  };
  let u = await run('unprep', { code: 'partial', step: 4, removed: 1, keys: 0, keep: 'busy' });
  assert.deepEqual(st(), { can: true, settled: false, goneAt: u.at, keyAt: null }, '첫 되돌리기(거둠 · 수집 중이라 계정 둠)');
  // r4 재현: 안내대로 수집을 끝내고 다시 되돌림 — 키는 이미 없다(removed 0 · absent) · 계정은 다른 까닭으로 둠(수정 전: settled · can false 로 잠김)
  for (const keep of ['home-files', 'sshd-match', 'audit-sudoers', 'busy']) {
    u = await run('unprep', { code: 'partial', step: 4, removed: 0, absent: true, keys: 0, keep });
    assert.deepEqual({ keep, ...st() }, { keep, can: true, settled: false, goneAt: u.at, keyAt: null });
  }
  u = await run('unprep', { code: 'ok', step: 4, removed: 0, absent: true, keys: 0 });
  assert.deepEqual([st().can, st().goneAt], [true, u.at], '계정 지우기 없이 다시 되돌림(absent)');
  const gone = u.at;
  // 실패 · lost 되돌리기는 키가 있는지 모른다 — 앞서 확인한 시각을 잇는다(수정 전: 마지막 한 건이 덮어 잠김)
  for (const code of ['unreachable', 'sudo-password', 'auth', 'timeout', 'script']) {
    await run('unprep', { code, step: 1 });
    assert.deepEqual({ code, can: st().can, goneAt: st().goneAt }, { code, can: true, goneAt: gone });
  }
  lose('unprep'); assert.deepEqual([st().can, st().goneAt], [true, gone], 'lost 되돌리기');
  // 계정을 찾지 못함(noacct)은 없음과 이름 서비스 장애를 가를 수 없다 — 세지 않고 앞 값을 잇는다
  await run('unprep', { code: 'ok', step: 4, noacct: true }); assert.equal(st().goneAt, gone);
  // 실패 · lost · 넣은 표지 없는 준비는 키를 넣지 않았다 — 여전히 다시 준비할 수 있다
  await run('prep', { code: 'unreachable', step: 1 }); assert.deepEqual([st().can, st().keyAt], [true, null]);
  lose('prep'); assert.deepEqual([st().can, st().keyAt], [true, null]);
  await run('prep', { code: 'timeout', step: 5, added: true }); assert.deepEqual([st().can, st().keyAt], [true, null], '시한 — 끝까지 확인하지 않음');
  await run('prep', { code: 'login', step: 6, differs: true }); assert.deepEqual([st().can, st().keyAt], [true, null], 'login · 다른 옵션으로만 있음');
  // 키를 넣은 준비 → 준비됨 · 그 뒤 실패 · lost 준비가 덮어도 그대로(keyAt 을 잇는다)
  const p = await run('prep', { code: 'ok', step: 7, added: true });
  assert.deepEqual(st(), { can: false, settled: true, goneAt: gone, keyAt: p.at });
  await run('prep', { code: 'unreachable', step: 1 }); assert.deepEqual([st().settled, st().keyAt], [true, p.at], '실패한 준비가 덮어도 넣은 시각을 잇는다');
  lose('prep'); assert.deepEqual([st().settled, st().keyAt], [true, p.at], 'lost 준비');
  await run('unprep', { code: 'ok', step: 4, noacct: true }); assert.equal(st().settled, true, '계정 못 찾음은 키 없음 확인이 아니다');
  // 시한에 끊겼어도 이미 거둔 되돌리기(반증 3차 unprep3-5 — 흘린 줄)는 없음 확인이다 · 계정 지움도
  u = await run('unprep', { code: 'timeout', step: 3, rc: 124, removed: 1, keys: 1 }); assert.deepEqual([st().can, st().goneAt], [true, u.at], '시한 · 거둠');
  const p2 = await run('prep', { code: 'login', step: 6, have: true }); assert.deepEqual([st().settled, st().keyAt], [true, p2.at], 'login · 이미 있음');
  u = await run('unprep', { code: 'ok', step: 4, removed: 0, absent: true, deleted: true, keys: 0 }); assert.deepEqual([st().can, st().goneAt], [true, u.at], '계정 지움');
  await run('prep', { code: 'ok', step: 7, added: true }); assert.equal(st().settled, true);
  // 늦게 온 결과 — 결과를 받지 못해 lost 로 정리된 되돌리기(접수 U) 뒤에 다시 준비(접수 P > U)가 키를 넣었다. 그 뒤 도착한 되돌리기 결과(거둠)는
  //   실제로는 준비보다 먼저 돌았다(한 서버에 작업은 하나씩 — 엣지가 겹친 작업은 busy 로 돌려보낸다). 접수 시각으로 견주어 준비됨을 지킨다(반영 시각이면 다시 잠금이 풀린다)
  const ul = ask('unprep'); assert.ok(sync().jobs.some((j) => j.runId === ul.runId));
  A.sweep((T += A.SEEN_TTL_MS + 120_000)); assert.equal(A.readinessOf(te.id).lastUnprep.code, 'lost');
  const pl = await run('prep', { code: 'ok', step: 7, added: true }); assert.equal(st().settled, true);
  await answer('unprep', ul.runId, { code: 'partial', step: 4, removed: 1, keys: 0, keep: 'busy' });
  assert.equal(A.readinessOf(te.id).lastUnprep.code, 'partial', '늦은 결과도 반영한다');
  assert.deepEqual(st(), { can: false, settled: true, goneAt: ul.at, keyAt: pl.at }, '늦게 온 되돌리기 결과가 그 뒤의 준비를 무르지 않는다');
  // 접수 시각이 없는 작업(옛 상태)은 반영 시각
  assert.equal(A.unprepGoneAt(null, { removed: 1 }, {}, 777), 777); assert.equal(A.prepKeyAt(null, 'ok', { have: true }, { requestedAt: 'x' }, 778), 778);
  assert.equal(A.unprepGoneAt({ goneAt: 5 }, { removed: 0, noacct: true }, { requestedAt: 9 }, 10), 5); assert.equal(A.prepKeyAt({ keyAt: 6 }, 'script', { added: true }, { requestedAt: 9 }, 10), 6);
  assert.equal(A.unprepGoneAt({ goneAt: null }, null, { requestedAt: 9 }, 10), null); assert.equal(A.prepKeyAt(undefined, 'lost', null, { requestedAt: 9 }, 10), null);
  // 표지 하나씩 — 계정 지움만으로도 없음 확인(되돌리기 파일은 지금 거둠 · 없음을 먼저 찍지만 그 순서에 기대지 않는다) · 읽지 못한 거둔 수(null)는 0 과 같이 세지 않는다
  assert.equal(A.unprepGoneAt({ goneAt: 3 }, { removed: 0, deleted: true }, { requestedAt: 9 }, 10), 9); assert.equal(A.unprepGoneAt({ goneAt: 3 }, { removed: null }, { requestedAt: 9 }, 10), 3);
  for (const [code, p, want] of [['ok', { added: true }, 9], ['ok', { have: true }, 9], ['ok', { differs: true }, 9], ['ok', {}, 4], ['login', { added: true }, 9], ['login', { have: true }, 9], ['login', { differs: true }, 4], ['timeout', { added: true }, 4], ['script', { have: true }, 4]]) {
    assert.equal(A.prepKeyAt({ keyAt: 4 }, code, p, { requestedAt: 9 }, 10), want, `${code} ${JSON.stringify(p)}`);
  }
});
