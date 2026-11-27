/**
 * focusMonUninstall3590.test.js — 디스크 점검 **자동 제거**(v3.59.0 묶음 C ⑨ · 사용자 "모두 넣어서 구현해줘" · 11-20 남은 일 '디스크 점검 제거 단추' · '기존 화면 틀로 바로 구현').
 *  ① 제거 파일 — 문법(sh · dash · bash) · 인자 없음 · root 아님 · 스스로 시한 · 디렉터리는 검사를 지난 것만 · 판본 sha 고정
 *  ② 지우는 함수를 **실제로 돌려서**(임시 파일 — 실제 /etc 를 건드리지 않는다) — 포탈 판본 · 포탈이 쓴 꼴만 지우고 손댄 것 · 심링크 · 다른 종류는 둔다 ·
 *     설치 파일이 쓰는 sudoers 꼴을 그대로 알아본다(설치 파일의 printf 줄을 돌려 만든 파일)
 *  ③ 실행 — sudo 비밀번호 · tty 면 아무것도 올리지 않는다 · 인자 없는 명령 · 표지 해석(경로 → 역할 · 모르는 경로 버림) · 시한 산수 · 실패하면 올린 파일만 지운다
 *  ④ 중앙 — 접수(설치된 곳 · 같은 서버 다른 계정 거절 · 한 서버에 하나) · 엣지 배달은 caps 'uninstall' 에만 · 결과 정제 · 중앙이 준비 줄로 다시 판정(ok · partial · check)
 *  ⑤ 라우트 문(관리자 · 설정 소유자 등급 · 데모 차단 · OTP) · 감사 · 데모 대상 · 웹 글 1:1
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TMP = [];
const tmpDir = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); TMP.push(d); return d; };
after(() => { for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
const DIR = tmpDir('fmun3590-');
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.SETTINGS_OWNERS = 'own';
process.env.CENTRAL_TOKEN = 'ctok-un-3590';
process.env.FOCUSMON_SSH_KEY = '';
process.env.AUTH_SECRET = 'test-secret-un-3590-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
delete process.env.CENTRAL_URL;

const B = await import('../src/focusmon/audit/bundle.js');
const I = await import('../src/focusmon/audit/install.js');
const U = await import('../src/focusmon/audit/uninstall.js');
const A = await import('../src/focusmon/audit/service.js');
const SET = await import('../src/focusmon/audit/settings.js');
const Wk = await import('../src/agent/focusMonWorker.js');
const W = await import('../../web/src/views/tools/focusMonAuditInstallText.js');
const { READY_TIMEOUT_MS } = await import('../src/focusmon/collector.js');

const shells = ['sh', 'dash', 'bash'].filter((s) => spawnSync('sh', ['-c', `command -v ${s}`]).status === 0);

test('① 제거 파일 — 문법 · 인자 없음 · root 아님 · 스스로 시한 · 검사를 지난 디렉터리만 · 판본 고정', () => {
  for (const dir of ['', '/opt/dvc/disk-audit']) {
    const s = B.uninstallScript({ dir });
    const f = path.join(tmpDir('fmun-sh-'), 'u.sh'); fs.writeFileSync(f, s);
    for (const sh of shells) assert.equal(spawnSync(sh, ['-n', f]).status, 0, `${sh} 문법 ${dir}`);
    const P = B.pathsFor(dir);
    assert.ok(s.includes(`da_rm ${P.wrapper} ${B.wrapperSha(dir)}`)); assert.ok(s.includes(`da_rm ${P.program} ${B.programSha()}`));
    assert.ok(s.includes(`da_sudoers ${B.SUDOERS_PATH} ${P.wrapper}`));
    assert.ok(s.indexOf('da_sudoers /etc') < s.indexOf(`da_rm ${P.wrapper}`), 'sudoers 를 먼저(규칙이 먼저 사라지게)');
    assert.ok(s.includes(B.selfTimeoutLines(B.UNINSTALL_REMOTE_LIMIT_S, 'uninstall')), '스스로 시한(포탈이 올린 파일 이름일 때만)');
    assert.equal(spawnSync('sh', [f, 'x'], { encoding: 'utf8' }).status, 64, '인자 거절');
    if (process.getuid && process.getuid() !== 0) assert.match(spawnSync('sh', [f], { encoding: 'utf8' }).stdout, /##DU fail not-root/);
  }
  assert.throws(() => B.uninstallScript({ dir: '/tmp/x' }), /규칙/);
  assert.match(B.uninstallScript({ dir: '/opt/dvc/da' }), /\nda_rmdir \/opt\/dvc\/da\n/, '지정 디렉터리는 설치가 만들었고(표지) 비었을 때만 rmdir');
  assert.equal(B.SELF_TIMEOUT_NAMES.uninstall, '.dvc-da-uninstall.*.sh');
});

test('② 지우는 함수를 실제로 돌려서 — 포탈 판본 · 포탈 꼴만 지우고 손댄 것 · 심링크 · 다른 종류는 둔다 · 설치 파일이 쓰는 꼴을 알아본다', () => {
  const d = tmpDir('fmun-run-');
  const W0 = '/opt/dvc/da/dvc-disk-audit';
  // 설치 파일이 sudoers 를 쓰는 printf 줄을 그대로 돌려 만든다(꼴이 바뀌면 이 시험이 잡는다)
  const ins = B.installScript({ dir: '/opt/dvc/da' });
  const a = ins.indexOf("printf '%s\\n' '# 서버 집중 모니터링 디스크 점검"); const b = ins.indexOf('> "$T/sudoers"', a);
  assert.ok(a > 0 && b > a, '설치 파일의 sudoers printf');
  const printf = ins.slice(a, b);
  for (const sh of shells) {
    const run = (cmd) => spawnSync(sh, ['-c', `${B.UNINSTALL_FUNCS}\n${cmd}`], { encoding: 'utf8' }).stdout.trim();
    spawnSync(sh, ['-c', `ACCT=dvcmon; ${printf} > ${d}/s-portal`]);
    fs.copyFileSync(`${d}/s-portal`, `${d}/s-extra`); fs.appendFileSync(`${d}/s-extra`, 'evil ALL=(ALL) NOPASSWD: ALL\n');
    fs.writeFileSync(`${d}/s-space`, `dvcmon ALL=(root) NOPASSWD: ${W0} "" \n`);
    fs.writeFileSync(`${d}/s-other-wrapper`, `dvcmon ALL=(root) NOPASSWD: /usr/local/sbin/dvc-disk-audit ""\n`);
    fs.writeFileSync(`${d}/s-badacct`, `-x ALL=(root) NOPASSWD: ${W0} ""\n`);
    fs.writeFileSync(`${d}/s-comments`, '# only\n');
    fs.rmSync(`${d}/s-link`, { force: true }); fs.symlinkSync(`${d}/s-portal`, `${d}/s-link`);
    assert.equal(run(`da_sudoers ${d}/s-extra ${W0}`), `##DU keep ${d}/s-extra changed`, `${sh} 사람이 더한 규칙`);
    assert.equal(run(`da_sudoers ${d}/s-space ${W0}`), `##DU keep ${d}/s-space changed`);
    assert.equal(run(`da_sudoers ${d}/s-other-wrapper ${W0}`), `##DU keep ${d}/s-other-wrapper changed`, '다른 실행 파일 경로');
    assert.equal(run(`da_sudoers ${d}/s-badacct ${W0}`), `##DU keep ${d}/s-badacct changed`);
    assert.equal(run(`da_sudoers ${d}/s-comments ${W0}`), `##DU keep ${d}/s-comments changed`, '규칙 줄이 없으면 포탈 것이라 단정하지 않는다');
    assert.equal(run(`da_sudoers ${d}/s-link ${W0}`), `##DU keep ${d}/s-link link`);
    assert.equal(run(`da_sudoers ${d}/s-none ${W0}`), `##DU absent ${d}/s-none`);
    assert.ok(fs.existsSync(`${d}/s-portal`) && fs.existsSync(`${d}/s-extra`));
    // 반증 uninstall-1(재현): '#' 뒤에 공백이 없는 줄은 sudoers 지시어 · 규칙이다(#include · #includedir · #<uid>) — 주석으로 건너뛰면 사람이 넣은 규칙째 지웠다
    for (const [n, extra] of [['uid', '#1001 ALL=(ALL) NOPASSWD: ALL'], ['inc', '#include /etc/sudoers.d/extra'], ['incd', '#includedir /etc/sudoers.d/more'], ['at', '@include /x']]) {
      fs.copyFileSync(`${d}/s-portal`, `${d}/s-${n}`); fs.appendFileSync(`${d}/s-${n}`, `${extra}\n`);
      assert.equal(run(`da_sudoers ${d}/s-${n} ${W0}`), `##DU keep ${d}/s-${n} changed`, `${sh} ${extra}`);
    }
    fs.copyFileSync(`${d}/s-portal`, `${d}/s-cmt`); fs.appendFileSync(`${d}/s-cmt`, '# 사람이 적은 메모\n#\n');
    assert.equal(run(`da_sudoers ${d}/s-cmt ${W0}`), `##DU rm ${d}/s-cmt`, `${sh} '# ' 로 시작하는 진짜 주석은 주석`);
    assert.equal(run(`da_sudoers ${d}/s-portal ${W0}`), `##DU rm ${d}/s-portal`, `${sh} 설치 파일이 쓴 꼴은 지운다`);
    assert.ok(!fs.existsSync(`${d}/s-portal`));
    // 파일
    fs.writeFileSync(`${d}/f-same`, 'hello\n'); const sha = spawnSync('sha256sum', [`${d}/f-same`], { encoding: 'utf8' }).stdout.slice(0, 64);
    fs.writeFileSync(`${d}/f-diff`, 'changed\n');
    fs.rmSync(`${d}/f-link`, { force: true }); fs.symlinkSync(`${d}/f-same`, `${d}/f-link`);
    fs.mkdirSync(`${d}/f-dir`, { recursive: true });
    assert.equal(run(`da_rm ${d}/f-diff ${sha}`), `##DU keep ${d}/f-diff changed`);
    assert.equal(run(`da_rm ${d}/f-link ${sha}`), `##DU keep ${d}/f-link link`);
    assert.equal(run(`da_rm ${d}/f-dir ${sha}`), `##DU keep ${d}/f-dir notfile`);
    assert.equal(run(`da_rm ${d}/f-none ${sha}`), `##DU absent ${d}/f-none`);
    assert.equal(run(`da_rm ${d}/f-same ${sha}`), `##DU rm ${d}/f-same`);
    assert.ok(!fs.existsSync(`${d}/f-same`) && fs.existsSync(`${d}/f-diff`) && fs.lstatSync(`${d}/f-link`).isSymbolicLink());
  }
});

test('②-2 디렉터리 — 설치가 만든 폴더(표지)만 지운다 · 미리 있던 폴더 · 다른 파일이 든 폴더 · 링크는 둔다(반증 uninstall-2 재현)', () => {
  const d = tmpDir('fmun-dir-');
  // 설치 파일의 디렉터리 만들기 줄을 그대로 돌린다(이미 있던 폴더에는 표지를 남기지 않는다)
  const ins = B.installScript({ dir: '/opt/dvcmk/da' });   // 디렉터리 규칙을 지나는 경로로 만들고 줄 안의 경로만 시험 폴더로 바꾼다
  const line = ins.split('\n').find((l) => l.startsWith('if [ ! -d /opt/dvcmk/da ]; then install -d'));
  assert.ok(line, '설치 파일의 디렉터리 만들기 줄');
  const mk = (dir) => spawnSync('sh', ['-c', `fail() { exit 9; }\n${line.split('/opt/dvcmk/da').join(dir).replace(/-o root -g root /, '')}`], { encoding: 'utf8' });
  fs.mkdirSync(`${d}/pre`);
  assert.equal(mk(`${d}/new`).status, 0); assert.equal(mk(`${d}/pre`).status, 0);
  assert.ok(fs.existsSync(`${d}/new/${B.DIR_MARK}`), '새로 만든 폴더에는 표지'); assert.equal(fs.existsSync(`${d}/pre/${B.DIR_MARK}`), false, '미리 있던 폴더에는 표지 없음');
  fs.mkdirSync(`${d}/full`); fs.writeFileSync(`${d}/full/${B.DIR_MARK}`, 'x'); fs.writeFileSync(`${d}/full/other`, 'y');
  fs.mkdirSync(`${d}/real`); fs.writeFileSync(`${d}/real/${B.DIR_MARK}`, 'x'); fs.symlinkSync(`${d}/real`, `${d}/lnk`);
  for (const sh of shells) {
    const run = (dir) => spawnSync(sh, ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir ${dir}`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(run(`${d}/pre`), `##DU keepdir ${d}/pre nomark`, `${sh} 미리 있던 폴더`);
    assert.equal(run(`${d}/full`), `##DU keepdir ${d}/full notempty`);
    assert.equal(run(`${d}/lnk`), `##DU keepdir ${d}/lnk link`);
    assert.equal(run(`${d}/none`), '', '없는 폴더는 말없이');
  }
  assert.equal(spawnSync('sh', ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir ${d}/new`], { encoding: 'utf8' }).stdout.trim(), `##DU rmdir ${d}/new`);
  assert.equal(fs.existsSync(`${d}/new`), false); assert.ok(fs.existsSync(`${d}/pre`) && fs.existsSync(`${d}/full/other`) && fs.existsSync(`${d}/real/${B.DIR_MARK}`));
  // 옛 위치 정리(설치 디렉터리를 바꿔 다시 설치)도 같은 함수 — 미리 있던 옛 지정 폴더를 지우지 않는다(변이 2회차가 찾은 빈 시험)
  const re = B.installScript({ dir: '/opt/dvcnew/da', oldDirs: ['/opt/dvcold/da'] });
  assert.ok(re.includes('da_rmdir /opt/dvcold/da >/dev/null || true') && re.includes('da_rmdir() {'), '옛 위치도 표지가 있을 때만 · 실패해도 설치를 끊지 않는다(set -eu — 반증 2차 uninstall2-2)');
  assert.doesNotMatch(re, /\nrmdir \/opt\/dvcold\/da/);
  assert.equal(B.installScript({ dir: '/opt/dvcnew/da', oldDirs: [''] }).includes('da_rmdir() {'), false, '옛 위치가 기본 경로면 함수도 싣지 않는다');
  // 반증 2차 uninstall2-3: 포탈 이름의 폴더(기본 경로)는 표지가 있어도 함께 지우고 비었으면 rmdir · 아니면 까닭
  fs.mkdirSync(`${d}/own1`); fs.writeFileSync(`${d}/own1/${B.DIR_MARK}`, 'x');
  fs.mkdirSync(`${d}/own2`); fs.writeFileSync(`${d}/own2/keep`, 'y');
  const own = (dir) => spawnSync('sh', ['-c', `${B.DA_RMDIR_FUNC}\nda_rmdir_own ${dir}`], { encoding: 'utf8' }).stdout.trim();
  assert.equal(own(`${d}/own1`), `##DU rmdir ${d}/own1`, '수정 전: 지정 설치가 남긴 표지 때문에 기본 경로 rmdir 이 말없이 실패했다');
  assert.equal(own(`${d}/own2`), `##DU keepdir ${d}/own2 notempty`);
  assert.match(B.uninstallScript({ dir: '' }), /\nda_rmdir_own \/usr\/local\/libexec\/dvc\n/);
  assert.match(B.uninstallScript({ dir: '/usr/local/libexec/dvc' }), /\nda_rmdir_own \/usr\/local\/libexec\/dvc\n/, '지정 디렉터리로 같은 곳을 골라도 포탈 폴더');
  assert.equal(U.parseUninstallOut('##DU keepdir /usr/local/libexec/dvc notempty\n', '').keepdir, 'notempty', '기본 경로의 까닭도 싣는다');
  // 제거 파일 · 옛 위치 정리 모두 같은 함수(예전엔 늘 rmdir)
  assert.match(B.uninstallScript({ dir: '/opt/dvc/da' }), /\nda_rmdir \/opt\/dvc\/da\n/);
  assert.doesNotMatch(B.uninstallScript({ dir: '/opt/dvc/da' }), /rmdir \/opt\/dvc\/da 2>/);
  const P = U.parseUninstallOut(`##DU keepdir /opt/dvc/da nomark\n##DU keepdir /etc evil\n`, '/opt/dvc/da');
  assert.equal(P.keepdir, 'nomark', '그 작업의 디렉터리 줄만');
  assert.equal(U.parseUninstallOut('##DU keepdir /etc nomark\n', '/opt/dvc/da').keepdir, null);
});

test('③ 실행 — sudo 비밀번호 · tty 면 올리지 않는다 · 인자 없는 명령 · 표지 → 역할 · 시한 산수 · 실패하면 올린 파일만 지운다', async () => {
  I._resetInstallForTest();
  const T = { id: 'fm-aaaaaaaa01', name: 'kr-db-01', host: '10.1.0.1', port: 22, username: 'dvcmon' };
  const KEYS = { keyInfo: () => ({ fingerprint: 'SHA256:focuskeyfp' }), privateKeyForConnect: () => 'FOCUS-PEM' };
  const credOk = () => ({ state: 'ok', src: 'server', acct: 'dvcadmin', key: 'kr-install', auth: { username: 'dvcadmin', privateKey: 'INSTALL-PEM', passphrase: '', fingerprint: 'SHA256:installfp' } });
  const P0 = B.pathsFor('');
  const notInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P0.program} - -`, `##DR file ${P0.wrapper} - -`, ...B.dirsToCheck(P0).all.map((dd) => `##DR dir ${dd} 0:0:755`), '##DR sudo no', '##DR end'].join('\n');
  const fake = ({ priv = 'sudo', out = `##DU step sudoers\n##DU rm ${B.SUDOERS_PATH}\n##DU step files\n##DU rm ${P0.wrapper}\n##DU rm ${P0.program}\n##DU ok\n##DU rc 0`, execThrow = null } = {}) => {
    const log = { execs: [], writes: [] };
    const connect = async (_o, fn) => fn({
      exec: async (cmd) => { log.execs.push(cmd); if (cmd === I.PRIV_COMMAND) return { stdout: `##DI priv ${priv}\n` }; if (cmd.includes('##DR 1')) return { stdout: notInst }; if (execThrow && cmd.includes('.dvc-da-uninstall.') && cmd.includes('/bin/sh')) throw execThrow; return { stdout: out }; },
      writeFile: async (p, c, m) => { log.writes.push({ p, m, c }); },
    });
    return { connect, log };
  };
  let f = fake({ priv: 'no' });
  let r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'sudo-password'); assert.equal(f.log.writes.length, 0, '아무것도 올리지 않는다');
  f = fake({ priv: 'tty' });
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } })).uninstall.code, 'sudo-tty');
  f = fake();
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '', program: B.programSha() } });
  assert.equal(r.uninstall.code, 'ok', JSON.stringify(r.uninstall)); assert.deepEqual(r.uninstall.removed, { sudoers: true, wrapper: true, program: true });
  assert.equal(f.log.writes.length, 1); assert.match(f.log.writes[0].p, U.UNINSTALL_FILE_RE); assert.equal(f.log.writes[0].m, 0o600);
  assert.equal(f.log.writes[0].c, B.uninstallScript({ dir: '' }), '올린 파일은 그 디렉터리의 제거 파일 그대로');
  const cmd = f.log.execs.find((x) => x.includes('.dvc-da-uninstall.'));
  assert.match(cmd, /^sudo -n \/bin\/sh "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"; echo "##DU rc \$\?"; rm -f "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"$/, '인자 없음 · 같은 명령 끝에서 지움');
  // 손댄 것이 있으면 partial(남긴 까닭은 정해 둔 이름만)
  f = fake({ out: `##DU step sudoers\n##DU keep ${B.SUDOERS_PATH} changed\n##DU step files\n##DU rm ${P0.wrapper}\n##DU keep ${P0.program} weird\n##DU keep /etc/passwd changed\n##DU ok\n##DU rc 0` });
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'partial'); assert.deepEqual(r.uninstall.kept, { sudoers: 'changed', program: 'changed' }, '모르는 까닭 · 모르는 경로는 싣지 않는다');
  // 원격 시한(124) · exec 시한 → 올린 파일만 지운다
  f = fake({ out: '##DU step sudoers\n##DU rc 124' });
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } })).uninstall.code, 'timeout');
  f = fake({ execThrow: new Error('exec 타임아웃') });
  r = await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '' } });
  assert.equal(r.uninstall.code, 'timeout'); assert.ok(f.log.execs.some((x) => /^rm -f "\$HOME\/\.dvc-da-uninstall\.[0-9a-f]{16}\.sh"$/.test(x)), '올린 파일만 지운다');
  // 판본 · 디렉터리 · 계정
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '', program: 'f'.repeat(64) } })).uninstall.code, 'version');
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: credOk, expect: { dir: '/tmp/x' } })).uninstall.code, 'bad-dir');
  assert.equal((await U.uninstallOnce(T, { keys: KEYS, connect: f.connect, credOf: () => ({ state: 'feature' }), expect: { dir: '' } })).uninstall.code, 'cred');
  // 시한 산수: 단계 합 ≤ 서버당 시한 · 원격 시한 + KILL 유예 < 제거 exec 시한
  assert.ok(U.UNINSTALL_BUDGET.total <= U.UNINSTALL_TIMEOUT_MS, `${U.UNINSTALL_BUDGET.total} ≤ ${U.UNINSTALL_TIMEOUT_MS}`);
  assert.ok((B.UNINSTALL_REMOTE_LIMIT_S + B.REMOTE_KILL_S) * 1000 < U.UNINSTALL_EXEC_MS);
  assert.ok(READY_TIMEOUT_MS > 0);
  // 표지 해석 — 순수
  const p = U.parseUninstallOut(`##DU rm ${B.SUDOERS_PATH}\n##DU absent ${P0.program}\n##DU keep ${P0.wrapper} link\n##DU rmdir /usr/local/libexec/dvc\n##DU fail nope\n##DU rc 3`, '');
  assert.deepEqual({ removed: p.removed, absent: p.absent, kept: p.kept, rmdir: p.rmdir, fail: p.fail, rc: p.rc }, { removed: { sudoers: true }, absent: { program: true }, kept: { wrapper: 'link' }, rmdir: true, fail: 'other', rc: 3 });
});

test('④ 중앙 — 접수 · 엣지 배달은 caps uninstall 에만 · 결과 정제 · 준비 줄로 다시 판정', async () => {
  A._resetForTest(); SET._resetForTest();
  assert.equal(SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' }).ok, true);
  const te = { id: 'fm-eeeeeeee02', name: 'pl-db-02', host: '10.48.0.2', port: 22, username: 'dvcmon', agent: 'edge-pl' };
  const mine = new Map([[te.id, te]]);
  A.handleEdgeAudit('edge-pl', mine, { cred: { [te.id]: { state: 'ok', src: 'corp', acct: 'pl-ops', key: 'pl-common' } } }, Date.now());
  const r = A.requestUninstall(te, { by: 'own' });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.dir, '/opt/dvc/disk-audit', '설치된 곳을 모르면 설정의 디렉터리');
  assert.equal(A.requestUninstall(te, { by: 'own' }).code, 'busy');
  assert.equal(A.requestInstall(te, { by: 'own' }).code, 'busy', '같은 서버의 설치와 겹치지 않는다');
  // 옛 엣지(caps 에 uninstall 없음)에는 내려보내지 않는다 — 모르는 작업 종류를 점검 실행으로 읽는다
  const old = A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'prep'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 500);
  assert.equal(old.jobs.length, 0);
  const out = A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'prep', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 1000);
  const job = out.jobs.find((j) => j.mode === 'uninstall');
  assert.ok(job); assert.equal(job.expect.dir, '/opt/dvc/disk-audit'); assert.deepEqual(job.expect.cands, ['/opt/dvc/disk-audit']);
  assert.ok(Array.isArray(out.known), 'root 작업을 싣는 응답에는 맡은 서버 목록');
  // 결과 정제
  const c = A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'lost', removed: { sudoers: true, evil: true }, kept: { wrapper: 'x', program: 'link' }, acct: 'a b<' } });
  assert.equal(c.uninstall.code, 'unreachable', "'lost' 는 중앙만 적는다"); assert.deepEqual(c.uninstall.removed, { sudoers: true }); assert.deepEqual(c.uninstall.kept, { program: 'link' }); assert.equal(c.uninstall.acct, '');
  // 다시 판정 — 노드가 ok 라고 해도 준비 줄이 설치 안 됨일 때만 ok
  const P = B.pathsFor('/opt/dvc/disk-audit');
  const notInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} - -`, `##DR file ${P.wrapper} - -`, ...B.dirsToCheck(P).all.map((d) => `##DR dir ${d} 0:0:755`), '##DR sudo no', '##DR end'];
  const stillInst = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} ${B.programSha()} 0:0:644`, `##DR file ${P.wrapper} ${B.wrapperSha(P.dir)} 0:0:755`, ...B.dirsToCheck(P).all.map((d) => `##DR dir ${d} 0:0:755`), '##DR sudo ok', '##DR end'];
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: r.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: stillInst, uninstall: { code: 'ok', step: 4, acct: 'pl-ops', removed: { sudoers: true } } } }] }, Date.now() + 3000);
  await new Promise((x) => setTimeout(x, 50));
  let rec = A.readinessOf(te.id);
  assert.equal(rec.lastUninstall.code, 'partial', '수정 전(가정): 노드의 ok 를 그대로 믿으면 남은 파일을 지웠다고 적는다'); assert.equal(rec.state, 'ready');
  const r2 = A.requestUninstall(te, { by: 'own', now: Date.now() + 4000 });
  assert.equal(r2.dir, '/opt/dvc/disk-audit');
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 5000);
  A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: r2.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok', step: 4, removed: { sudoers: true, wrapper: true, program: true } } } }] }, Date.now() + 6000);
  await new Promise((x) => setTimeout(x, 50));
  rec = A.readinessOf(te.id);
  assert.equal(rec.lastUninstall.code, 'ok'); assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, null, '설치 안 됨이면 설치된 곳을 지운다');
  // 반증 uninstall-3(재현): 파이썬이 없거나 낮아도 두 파일이 없으면 지운 것(예전엔 readyState 가 nopy 를 먼저 말해 늘 partial · 설치 위치가 남았다)
  const again = async (ready, uninstall, at) => {
    const rr = A.requestUninstall(te, { by: 'own', now: at });
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, at + 100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rr.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready, uninstall } }] }, at + 200);
    await new Promise((x) => setTimeout(x, 50));
    return A.readinessOf(te.id);
  };
  for (const [i, py] of [['##DR py -'], ['##DR py 3.4.10']].entries()) {
    rec = await again(notInst.map((l) => (l.startsWith('##DR py') ? py[0] : l)), { code: 'ok', removed: { wrapper: true, program: true } }, Date.now() + 10_000 + i * 2000);
    assert.equal(rec.lastUninstall.code, 'ok', py[0]); assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, null);
  }
  rec = await again(notInst.filter((l) => l !== '##DR end'), { code: 'ok' }, Date.now() + 20_000);
  assert.equal(rec.lastUninstall.code, 'check', '출력이 잘렸으면 모름(partial 이라 단정하지 않는다)');
  // 반증 uninstall-4(재현): 노드의 partial(손댄 sudoers 를 둠)은 준비 줄이 없어도 그대로
  rec = await again([], { code: 'partial', kept: { sudoers: 'changed' } }, Date.now() + 30_000);
  assert.equal(rec.lastUninstall.code, 'partial'); assert.deepEqual(rec.lastUninstall.kept, { sudoers: 'changed' });
  // 반증 2차 uninstall2-1(재현): 두 파일 가운데 하나만 남아 '설치 안 됨' 으로 보여도 설치 위치를 잊지 않는다 · 제거는 설정이 아니라 그 위치를 겨눈다
  SET.saveInstallDir('/opt/dvc/other', { by: 'own' });   // 설정을 바꿨다
  const half = ['##DR 1', '##DR py 3.6.8', `##DR file ${P.program} - -`, `##DR file ${P.wrapper} ${B.wrapperSha(P.dir)} 0:0:755`, ...B.dirsToCheck(P).all.map((x) => `##DR dir ${x} 0:0:755`), '##DR sudo ok', '##DR end'];
  rec = await again(half, { code: 'partial', kept: { wrapper: 'changed' } }, Date.now() + 40_000);
  assert.equal(rec.state, 'notinstalled'); assert.equal(rec.dir, '/opt/dvc/disk-audit', '남은 파일이 있으면 설치 위치를 둔다');
  { const rq = A.requestUninstall(te, { by: 'own', now: Date.now() + 50_000 });
    assert.equal(rq.dir, '/opt/dvc/disk-audit', '수정 전: 설정의 다른 디렉터리를 겨눠 남은 규칙 · 실행 파일을 지우지 못하고 \'손댐\' 이라 알렸다');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, Date.now() + 50_100);   // 그 작업을 끝내 둔다(뒤 단언이 busy 를 보지 않게)
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok' } } }] }, Date.now() + 50_200);
    await new Promise((x) => setTimeout(x, 50)); }
  SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' });
  // 변이 3회차(마지막 설치 위치): 설치 뒤 두 파일만 손으로 지워져 설치 위치를 잊었어도(sudoers 줄은 남음 — 그 위치의 래퍼를 가리킨다)
  //   제거는 (제거보다 새) 마지막 설치의 디렉터리를 겨눈다 — 설정을 바꿨으면 설정 쪽에서는 남은 규칙을 '손댐' 으로 본다
  { const t0 = Date.now() + 60_000;
    const ri = A.requestInstall(te, { by: 'own', now: t0 });
    assert.equal(ri.ok, true, JSON.stringify(ri));
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], results: [{ runId: ri.runId, result: { mode: 'install', ok: true, kind: 'done', dir: P.dir, ready: stillInst, install: { code: 'ok', step: 7, acct: 'pl-ops' } } }] }, t0 + 200);
    await new Promise((x) => setTimeout(x, 50));
    assert.equal(A.readinessOf(te.id).lastInstall.ok, true); assert.equal(A.readinessOf(te.id).dir, P.dir);
    const sudoOnly = notInst.map((l) => (l.startsWith('##DR sudo') ? '##DR sudo ok' : l));
    const rc = A.requestAudit(te, { mode: 'check', by: 'own', now: t0 + 200_000 });
    assert.equal(rc.ok, true, JSON.stringify(rc));
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 200_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['install', 'uninstall'], results: [{ runId: rc.runId, result: { mode: 'check', ok: true, kind: 'done', dir: P.dir, ready: sudoOnly } }] }, t0 + 200_200);
    await new Promise((x) => setTimeout(x, 50));
    assert.equal(A.readinessOf(te.id).dir, null, '두 파일이 없으면 설치 위치를 잊는다(전제)');
    SET.saveInstallDir('/opt/dvc/other', { by: 'own' });
    const rq = A.requestUninstall(te, { by: 'own', now: t0 + 300_000 });
    assert.equal(rq.dir, '/opt/dvc/disk-audit', '설치 위치를 잊었으면 마지막 설치의 디렉터리(설정 아님)');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 300_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: P.dir, ready: notInst, uninstall: { code: 'ok' } } }] }, t0 + 300_200);
    await new Promise((x) => setTimeout(x, 50));
    const rq2 = A.requestUninstall(te, { by: 'own', now: t0 + 400_000 });
    assert.equal(rq2.dir, '/opt/dvc/other', '제거가 마지막 설치보다 새로우면 설정의 디렉터리');
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], cred: { [te.id]: { state: 'ok', acct: 'pl-ops' } } }, t0 + 400_100);
    A.handleEdgeAudit('edge-pl', mine, { caps: ['uninstall'], results: [{ runId: rq2.runId, result: { mode: 'uninstall', ok: true, kind: 'done', dir: '/opt/dvc/other', ready: [], uninstall: { code: 'ok' } } }] }, t0 + 400_200);
    await new Promise((x) => setTimeout(x, 50));
    SET.saveInstallDir('/opt/dvc/disk-audit', { by: 'own' }); }
  // 디렉터리를 둔 까닭은 정제를 지나 기록까지
  assert.equal(A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'ok', keepdir: 'nomark' } }).uninstall.keepdir, 'nomark');
  assert.equal(A.cleanEdgeResult({ mode: 'uninstall', ok: true, kind: 'done', uninstall: { code: 'ok', keepdir: 'evil' } }).uninstall.keepdir, null);
  // 같은 서버로 보이는 다른 계정 항목이 있으면 거절(sudoers 하나)
  const peer = { ...te, id: 'fm-eeeeeeee03', username: 'other' };
  assert.equal(A.requestUninstall(te, { by: 'own', peers: [te, peer], now: Date.now() + 7000 }).code, 'host-shared');
  // 엣지는 caps 에 uninstall 을 싣는다 · not-mine 거절
  assert.ok(Wk.EDGE_AUDIT_CAPS.includes('uninstall'));
  SET.saveInstallDir('', { by: 'own' });
});

test('⑤ 라우트 문(관리자 · 설정 소유자 등급 · 데모 차단) · 감사 · 데모 대상 · 웹 글 1:1', async () => {
  A._resetForTest(); SET._resetForTest(); SET.saveInstallDir('', { by: 'own' });
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const svc = await import('../src/focusmon/service.js');
  const { auditEntriesWithAction } = await import('../src/audit.js');
  const users = { own: { username: 'own', role: 'admin', scope: null }, adm: { username: 'adm', role: 'admin', scope: null }, op: { username: 'op', role: 'operator', scope: null },
    demoOwn: { username: 'own', role: 'admin', scope: null, demoGuest: true } };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = users[req.headers['x-test-user'] || 'own']; next(); });
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (who, body) => { const r = await fetch(`${base}/api/tools/focus-mon/audit/uninstall`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-test-user': who }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    assert.equal((await call('op', { ids: ['fm-d0000000'] })).status, 403);
    const a = await call('adm', { ids: ['fm-d0000000'] }); assert.equal(a.status, 403); assert.equal(a.body.requiredOwner, true, '설정 소유자 등급 문');
    const d = await call('demoOwn', { ids: ['fm-d0000000'] }); assert.equal(d.status, 403); assert.match(String(d.body.reason), /데모 계정/);
    const ok = await call('own', { ids: ['fm-d0000000', 'fm-nope0000'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.results.find((x) => x.id === 'fm-nope0000').code, 'not-found');
    assert.ok(ok.body.results.find((x) => x.id === 'fm-d0000000').ok, JSON.stringify(ok.body.results));
    assert.ok(auditEntriesWithAction('focus-mon.audit.uninstall').length >= 1);
    assert.equal((await call('own', { ids: [] })).status, 400);
    const g = await fetch(`${base}/api/tools/focus-mon/audit`, { headers: { 'x-test-user': 'own' } }).then((x) => x.json());
    assert.deepEqual(g.install.uninstallCodes, [...U.UNINSTALL_CODES]);
  } finally { svc.stopFocusMon(); srv.close(); }
  // 웹 글 1:1
  assert.deepEqual(Object.keys(W.UNINSTALL_CODE_TEXT).sort(), [...U.UNINSTALL_CODES].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_ROLE_TEXT).sort(), [...U.UNINSTALL_ROLES].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_KEEP_TEXT).sort(), [...U.UNINSTALL_KEEPS].sort());
  assert.deepEqual(Object.keys(W.UNINSTALL_KEEPDIR_TEXT).sort(), [...U.UNINSTALL_KEEPDIR].sort());
  assert.match(W.uninstallResultText({ code: 'ok', keepdir: 'nomark' }).sub, /설치가 만든 폴더가 아니라/);
  assert.equal(W.uninstallRowState({ ready: { state: 'notinstalled' } }, { state: 'ok' }).can, true, '반증 uninstall-6: 설치 안 됨으로 보여도 남은 실행 파일 · 규칙을 지울 길은 연다');
  const t = W.uninstallResultText({ code: 'partial', removed: { wrapper: true }, kept: { sudoers: 'changed' } });
  assert.equal(t.tone, 'warn'); assert.match(t.sub, /지움: 실행 파일/); assert.match(t.sub, /sudoers 한 줄: 포탈이 놓은 것과 달라/);
  assert.equal(W.lastActionOf({ lastInstall: { at: 1, code: 'ok' }, lastUninstall: { at: 2, code: 'ok' } }).kind, 'uninstall');
  assert.equal(W.lastActionOf({ lastInstall: { at: 3, code: 'ok' }, lastUninstall: { at: 2, code: 'ok' } }).kind, 'install');
  assert.equal(W.uninstallRowState({ ready: { state: 'notinstalled' } }, { state: 'ok' }).gone, true, '설치 안 됨으로 보이는 서버(안내 글)');
  assert.equal(W.uninstallRowState({ ready: null }, { state: 'ok' }).can, true, '모르면 막지 않는다(노드가 파일을 보고 판단)');
  assert.equal(W.uninstallRowState({ ready: { state: 'ready' }, job: { mode: 'run' } }, { state: 'ok' }).can, false);
});
