/**
 * v3.78 OS 보안 점검 1차 — 순수 코어(항목 목록 · 스크립트 · 출력 해석 · 판정 · 점수 · 수명 표 · 패턴 엔진).
 * 설계 docs/design/os-security/README.md §4 · §5 · §5-7 · §10(D-06 · D-07 · D-11 · D-17 · D-33 · D-34).
 *
 * 고정하는 것:
 *  ① 세 파일(catalog · script · judge)의 항목 번호가 같다 — 하나만 늘리면 실패.
 *  ② 스크립트는 ASCII · 고정 글(끼우는 값은 nonce 하나 — 형식 검사) · 상태를 바꾸는 명령이 없다.
 *  ③ Linux 스크립트를 이 기계의 sh 로 실제로 돌려 해석 · 판정까지 간다(머리 · END · 항목마다 결과).
 *  ④ 해석기는 다른 회차 · 겹침 · 다른 OS 출력을 버리고, 모르는 줄 · 둘째 머리 · 머리 앞 줄을 받지 않으며 길이를 먼저 자른다.
 *  ⑤ 판정 — 항목마다 통과 · 실패 · 못 읽음 · 해당 없음 경계. 못 읽음은 0 이 아니다. 점수의 판정 비율 문턱(2/3).
 *  ⑥ 패턴 판 — 기본 제공 판이 형식 검사 · 표본 자기 검사를 통과하고, 틀린 판(모르는 칸 · 정규식 · 상한 · 근거 없음 …)은 통째로 거부.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const CAT = await import('../src/ossec/catalog.js');
const SCR = await import('../src/ossec/script.js');
const PAR = await import('../src/ossec/parse.js');
const JDG = await import('../src/ossec/judge.js');
const LIFE = await import('../src/ossec/lifecycle.js');
const PAT = await import('../src/ossec/patterns.js');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NONCE = '0123456789abcdef';
// 기준 시각 — 실제 시각이 아니라 고정(경계에서 떨어진 2026-12-04 12:30 UTC · docs/rules/common.md)
const NOW = Date.UTC(2026, 11, 4, 12, 30);

/** root 로 돌 때 시험 파일끼리 대상용 잠금 표지(/run)를 함께 쓰지 않게 — 시험 폴더로 바꾼 사본을 돌린다(병렬 시험이 서로 '겹침' 으로 본 간헐 실패). */
const lockForTest = (script, dir) => (process.getuid?.() === 0 ? script.replace('L=/run/portal-ossec.lock', `L=${dir}/root-ossec.lock`) : script);
const out = (lines, { nonce = NONCE, os: o = 'linux', extra = '' } = {}) => [`OSSEC1 H nonce=${nonce} pid=42 os=${o} ${o === 'linux' ? 'uid=0' : 'admin=1'} v=1${extra}`, ...lines, 'OSSEC1 END'].join('\n');

test('① 항목 번호 — catalog · script · judge 가 같다, 1차는 높음만', () => {
  for (const o of ['linux', 'windows']) {
    const cat = CAT.checksFor(o).map((c) => c.id).sort();
    assert.deepEqual(SCR.scriptCheckIds(o).sort(), cat, `${o} 스크립트 ↔ 목록`);
    assert.ok(cat.length >= 9, `${o} 항목 수`);
  }
  assert.deepEqual(Object.keys(JDG.JUDGES).sort(), CAT.CHECKS.map((c) => c.id).sort(), '판정 함수 ↔ 목록');
  for (const c of CAT.CHECKS) {
    assert.match(c.id, /^[LW]-[A-Z]{2,3}-\d{2}$/, '항목 번호 형식(예전 catalog.CHECK_ID_RE — 시험만 쓰던 것이라 여기로 옮김 · 반증 10회차 S10-11)');
    assert.equal(c.severity, 'high', `${c.id} — 1차는 높음 항목만(결정 6 · 35)`);
    assert.ok(Object.hasOwn(CAT.AREAS, c.area), `${c.id} 영역`);
    for (const k of ['title', 'expected', 'why', 'fix', 'readHow']) {
      assert.ok(typeof c[k] === 'string' && c[k].length > 3, `${c.id}.${k}`);
      assert.ok(!c[k].includes('`'), `${c.id}.${k} — 화면 글에 백틱 금지`);
    }
    assert.ok(c.basis.length >= 1 && c.basis.every((b) => !/\d{2}\b/.test(b.replace(/^CIS/, ''))), `${c.id} 기준은 영역 이름까지만(KISA 번호 없음)`);
  }
  assert.equal(new Set(CAT.CHECKS.map((c) => c.id)).size, CAT.CHECKS.length, '번호 겹침 없음');
});

test('② 스크립트 — ASCII · nonce 형식 검사 · 상태를 바꾸는 명령 없음 · Windows 는 파일로 싣는다', () => {
  const l = SCR.buildLinuxScript({ nonce: NONCE });
  const w = SCR.buildWindowsScript({ nonce: NONCE });
  for (const [name, t] of [['linux', l], ['ps1', w.ps1], ['bat', w.bat]]) {
    assert.ok([...t].every((ch) => { const c = ch.charCodeAt(0); return c === 9 || c === 10 || c === 13 || (c >= 32 && c <= 126); }), `${name} 는 ASCII 만`);
  }
  assert.ok(l.includes(`N=${NONCE}\n`) && w.ps1.includes(`$N = '${NONCE}'`));
  for (const bad of ['', 'ABCDEF0123456789', '0123456789abcde', '0123456789abcdef0', "0123456789abcde'", '$(id)567890abcde', '0123456789abcdeg']) {
    assert.throws(() => SCR.buildLinuxScript({ nonce: bad }), /표지/, `linux nonce ${JSON.stringify(bad)}`);
    assert.throws(() => SCR.buildWindowsScript({ nonce: bad }), /표지/, `win nonce ${JSON.stringify(bad)}`);
  }
  assert.throws(() => SCR.buildWindowsScript({ nonce: NONCE, dir: 'C:\\x\\..\\y' }), /폴더/);
  assert.throws(() => SCR.buildWindowsScript({ nonce: NONCE, dir: 'C:\\a"&calc' }), /폴더/);
  // 끼우는 값이 nonce 하나뿐 — 같은 nonce 면 글이 같다(다른 입력이 글에 들어가지 않는다)
  assert.equal(SCR.buildLinuxScript({ nonce: NONCE }), l);
  // 상태를 바꾸는 명령이 없다(읽기 전용 — 설계 §4). 잠금 표지(mkdir · rmdir)와 보안 정책 임시 파일 지우기만 예외.
  const FORBID = [/\bsudo\b/, /\bchmod\b/, /\bchown\b/, /\buseradd\b/, /\busermod\b/, /(?<![\/\w.])passwd\b/, /systemctl\s+(start|stop|restart|enable|disable|reload)/, /\brm\s+-/, /\bkill\b/, /\bsed\s+-i\b/, /\btee\b/,
    /(^|[^2&])>\s*\/(?!dev\/null)/m, /\bcurl\b/, /\bwget\b/, /Invoke-Expression|\biex\b/i, /Set-ItemProperty|New-ItemProperty|Remove-ItemProperty/i, /Set-SmbServerConfiguration|Set-MpPreference|Stop-Service|Start-Service|Set-Service/i,
    /\bnet\s+user\b|\bnet\s+localgroup\b/i, /Invoke-WebRequest|DownloadString|Net\.WebClient/i];
  const lBody = l.replace(/^#.*$/gm, '');
  const wBody = w.ps1.replace(/^\s*#.*$/gm, '');
  for (const re of FORBID) {
    assert.ok(!re.test(lBody), `linux: ${re}`);
    assert.ok(!re.test(wBody), `ps1: ${re}`);
  }
  // 대상의 파일을 셸로 읽지 않는다(os-release 를 . 으로 읽으면 그 내용이 실행된다)
  assert.ok(!/(^|\s)\.\s+\/etc\//m.test(lBody) && !/\bsource\s+\//.test(lBody));
  // Windows: 본문은 파일로, .bat 은 그 파일을 부르기만(cmd 한 줄 8,191자 — D-17) · CRLF
  assert.ok(w.bat.length < 400 && w.bat.includes(w.ps1Path) && !w.bat.includes('OSSEC1'));
  assert.ok(w.ps1.split('\n').slice(0, -1).every((ln) => ln.endsWith('\r')), 'ps1 줄 끝 CRLF');
  assert.match(w.ps1Path, /^C:\\Windows\\Temp\\portal-ossec-[0-9a-f]{16}\.ps1$/);
  // 템플릿 리터럴 보간 사고 방지 — 셸 본문에 ${ 가 남지 않는다(sh 의 ${VAR} 는 JS 보간이 된다)
  assert.ok(!l.includes('${') && !l.includes('\\$'), 'linux 본문에 ${ 없음');
});

test('③ Linux 스크립트를 실제 sh 로 — 머리 · END · 항목마다 결과 · 잠금 표지 정리', { skip: process.platform !== 'linux' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec378-'));
  const f = path.join(dir, 's.sh');
  fs.writeFileSync(f, lockForTest(SCR.buildLinuxScript({ nonce: NONCE }), dir));
  const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir }, timeout: 120_000 });
  assert.equal(r.status, 0, r.stderr);
  const p = PAR.parseOutput(r.stdout, { os: 'linux', nonce: NONCE });
  assert.equal(p.ok, true, JSON.stringify(p.reason));
  assert.equal(p.end, true);
  assert.equal(p.ignored, 0, '모르는 줄 없음');
  const items = JDG.judgeTarget(p, { os: 'linux', now: NOW });
  assert.equal(items.length, CAT.checksFor('linux').length);
  for (const it of items) assert.ok(JDG.RESULTS.includes(it.result), `${it.id}: ${it.result}`);
  // 출력에 그 항목의 줄이 없어서 '못 읽음' 인 항목은 없어야 한다(스크립트가 모든 항목에 V · E · N 중 하나를 낸다)
  assert.deepEqual(items.filter((i) => i.reason === '출력에 없음').map((i) => i.id), []);
  const lock = process.getuid?.() === 0 ? path.join(dir, 'root-ossec.lock') : path.join(dir, '.portal-ossec.lock');
  assert.equal(fs.existsSync(lock), false, '끝나면 잠금 표지를 지운다');
  // 출력이 중간에 끊겨(SIGPIPE) 죽어도 잠금 표지를 남기지 않는다 — 처음 판은 EXIT · INT · TERM 만 잡아 30분 동안 busy 였다(이 작업 중 실측)
  const r3 = spawnSync('sh', ['-c', `sh '${f}' | head -n 1`], { encoding: 'utf8', env: { ...process.env, HOME: dir }, timeout: 60_000 });
  assert.match(r3.stdout, /^OSSEC1 H /);
  assert.equal(fs.existsSync(lock), false, '파이프가 끊겨도 잠금 표지를 지운다');
  assert.ok(SCR.buildLinuxScript({ nonce: NONCE }).includes("trap 'exit 1' HUP INT TERM PIPE"));
  // 겹침: 잠금 표지가 있으면 바로 끝난다(busy)
  {
    fs.mkdirSync(lock);
    const r2 = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir }, timeout: 60_000 });
    assert.equal(PAR.parseOutput(r2.stdout, { os: 'linux', nonce: NONCE }).reason, 'busy');
    assert.equal(fs.existsSync(lock), true, '남의 잠금은 지우지 않는다');
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});

test('③-2 스크립트 결함 수정(5축 점검) — rpm 이 끝나지 않으면 부분 목록을 쓰지 않음 · 잠금을 만들 수 없으면 겹침이 아님 · Windows 시한 · PS 2.0 · 출력 파일 0600', { skip: process.platform !== 'linux' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec378b-'));
  const f = path.join(dir, 's.sh');
  fs.writeFileSync(f, lockForTest(SCR.buildLinuxScript({ nonce: NONCE }), dir));
  // 1-3: 옛 시각 한 줄을 내고 실패하는 rpm — 예전에는 그 줄을 '마지막 갱신' 으로 써 거짓 실패였다
  const has = spawnSync('sh', ['-c', 'PATH=/usr/sbin:/usr/bin:/sbin:/bin command -v rpm'], { encoding: 'utf8' });
  if (has.status !== 0) {
    const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'rpm'), '#!/bin/sh\necho 1500000000\nexit 1\n', { mode: 0o755 });
    const r = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir, PATH: `${process.env.PATH}:${bin}` }, timeout: 120_000 });
    assert.doesNotMatch(r.stdout, /V L-PT-01 last 1500000000/, '끝나지 않은 rpm 의 부분 목록을 쓰지 않는다');
    assert.match(r.stdout, /OSSEC1 (E L-PT-01 fail|V L-PT-01 source dpkg)/);
  }
  // 1-4: 포트 칸은 늘 낸다('-' = 없음) — 이 기계에 ss 가 없을 수 있어 가짜 ss 로 그 길을 반드시 탄다
  const hasSs = spawnSync('sh', ['-c', 'PATH=/usr/sbin:/usr/bin:/sbin:/bin command -v ss || command -v netstat'], { encoding: 'utf8' }).status === 0;
  if (!hasSs) {
    const sb = path.join(dir, 'ssbin'); fs.mkdirSync(sb);
    const ssOut = (ports) => `#!/bin/sh\necho 'State Recv-Q Send-Q Local Address:Port Peer Address:Port'\n${ports.map((p) => `echo 'LISTEN 0 128 0.0.0.0:${p} 0.0.0.0:*'`).join('\n')}\n`;
    fs.writeFileSync(path.join(sb, 'ss'), ssOut([22, 443]), { mode: 0o755 });
    const a = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir, PATH: `${process.env.PATH}:${sb}` }, timeout: 120_000 });
    assert.match(a.stdout, /^OSSEC1 V L-SV-01 bad -$/m, '다섯 포트가 없으면 - 를 낸다');
    assert.match(a.stdout, /^OSSEC1 V L-SV-01 listen 2$/m, '읽은 듣는 소켓 수(머리 줄은 세지 않는다)');
    fs.writeFileSync(path.join(sb, 'ss'), ssOut([22, 23, 514]), { mode: 0o755 });
    const b = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir, PATH: `${process.env.PATH}:${sb}` }, timeout: 120_000 });
    assert.match(b.stdout, /^OSSEC1 V L-SV-01 bad 23 514 ?$/m);
  } else {
    const r0 = spawnSync('sh', [f], { encoding: 'utf8', env: { ...process.env, HOME: dir }, timeout: 120_000 });
    assert.match(r0.stdout, /^OSSEC1 (V L-SV-01 bad \S|E L-SV-01 )/m);
  }
  // 잠금 표지는 다른 계정이 먼저 만들 수 없는 곳에만(root /run · 자기 HOME) — /tmp 의 미리 아는 이름은 남이 만들어 두면 매 회차 겹침이었다(반증 5ⓑ — 앞 수정이 만든 결함)
  assert.doesNotMatch(SCR.buildLinuxScript({ nonce: NONCE }), /\/tmp\//);
  // 1-10: root 가 아니고 쓸 수 있는 HOME 이 없으면 /tmp 의 계정별 표지 — 표지를 못 만들어도 '겹침' 으로 끝내지 않는다
  if (process.getuid?.() === 0) {
    const g = path.join(dir, 'nobody.sh');
    fs.writeFileSync(g, SCR.buildLinuxScript({ nonce: NONCE }), { mode: 0o644 });
    fs.chmodSync(dir, 0o755);
    const r = spawnSync('runuser', ['-u', 'nobody', '--', 'sh', g], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/nonexistent' }, timeout: 120_000 });
    if (r.status === 0 || r.stdout) {
      const p = PAR.parseOutput(r.stdout, { os: 'linux', nonce: NONCE });
      assert.equal(p.ok, true, `쓸 수 있는 HOME 이 없어도 점검한다: ${p.reason} ${r.stderr.slice(0, 200)}`);
      assert.equal(fs.existsSync('/tmp/.portal-ossec-65534.lock'), false, '/tmp 에 표지를 만들지 않는다');
    }
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  // 1-5 · 1-6: Windows — PS 2.0 에 없는 멤버 열거를 쓰지 않는다 · 걸린 호출이 잠금을 영원히 쥐지 않게 스스로 끝내는 도우미
  const w = SCR.buildWindowsScript({ nonce: NONCE }).ps1;
  assert.doesNotMatch(w, /\.Properties\.Name/);
  assert.match(w, /\$k\.PSObject\.Properties\[\$name\]/);
  // 도우미는 시작하자마자 핸들을 쥐고 기다린다 — 나중에 PID 번호로 끝내지 않는다(번호가 재사용되면 무관한 프로세스를 끝낸다 — 5축 재확인 N1)
  assert.match(w, /\$p = Get-Process -Id ' \+ \$PID \+ ' -ErrorAction SilentlyContinue; if \(\$p -and -not \$p\.WaitForExit\(300000\)\) \{ \$p\.Kill\(\) \}/);
  assert.doesNotMatch(w, /Stop-Process -Id/);
  assert.match(w, /finally \{ if \(\$wd\) \{ try \{ \$wd\.Kill\(\) \} catch \{\} \}/);
  // 2-4: 게스트 도우미가 출력 파일을 0600 으로 만든다(돌아가는 동안 다른 사용자가 빈 암호 계정 이름을 읽지 않게)
  const go = fs.readFileSync(new URL('../src/gpu/guestops.js', import.meta.url), 'utf8');
  // 2회차 R2-H1: 출력은 배타적으로 만든 전용 폴더(mkdir · 0700) 안에 — 못 만들면 OUT_BLOCKED_EXIT(옛 set -C 줄은 FIFO 를 막지 못했다 · 실제 sh 시험은 ossecDbg2R)
  // 후속 F-A: 출력 폴더는 MakeDirectoryInGuest 로 이름이 보이기 전에 만들고 실행 줄은 확인만(made) · 안 되면 실행 줄 mkdir 로 내려간다(실제 sh 시험은 ossecDbg2R)
  // 3회차 R3-2 · R3-3: 확인하는 꼴(own) 하나 — 만든 길은 확인만, 내려간 길은 '우리 것이면 쓰고 · 아니면 배타적 mkdir'
  assert.match(go, /const own = `\[ -d \$\{dir\} \] && \[ ! -L \$\{dir\} \] && \[ -O \$\{dir\} \] && chmod 700 \$\{dir\} && rm -rf -- \$\{o\.out\} \$\{o\.err\}`;/, '만든 폴더는 확인 · 0700 으로 닫기');
  assert.match(go, /\? `\$\{own\} \|\| exit \$\{OUT_BLOCKED_EXIT\}`/);
  assert.match(go, /: `\{ \$\{own\}; \} \|\| mkdir -m 700 \$\{dir\} \|\| exit \$\{OUT_BLOCKED_EXIT\}`;/, '내려가는 길은 확인 또는 배타적 mkdir(반증 5ⓐ · 점검 R2 · 2회차 R2-H1 · 3회차 R3-2)');
  assert.match(go, /return `umask 077; \$\{prep\}; \{ \$\{cmd\}; \} 1>\$\{o\.out\} 2>\$\{o\.err\}`;/, '0600');
  assert.match(go, /args: `-c "\$\{linuxRunLine\(\{ dir: outDir, cmd: `sh \$\{scriptPath\}`, made \}\)\}"`/);
  assert.doesNotMatch(stripComments(go), /set -C/, '옛 noclobber 줄이 남지 않는다');
});

test('④ 해석기 — 다른 회차 · 겹침 · OS 불일치 · 모르는 줄 · 둘째 머리 · 길이 상한 · 제어 문자', () => {
  const ok = PAR.parseOutput(out(['OSSEC1 V L-AC-04 names root ', 'OSSEC1 V L-AC-04 names evil', 'OSSEC1 V X-ZZ-99 a b', 'OSSEC1 V L-AC-04 Bad b', 'OSSEC1 E L-AC-01 perm', 'OSSEC1 E L-AC-03 weird', 'OSSEC1 N L-SSH-01', 'OSSEC1 H nonce=ffffffffffffffff os=linux uid=0', 'junk']), { os: 'linux', nonce: NONCE });
  assert.equal(ok.ok, true);
  assert.equal(ok.items['L-AC-04'].fields.names, 'root', '같은 칸 둘째 값은 버린다');
  assert.equal(ok.items['L-AC-01'].error, 'perm');
  assert.equal(ok.items['L-AC-03'], undefined, '모르는 오류 코드는 받지 않는다');
  assert.equal(ok.items['L-SSH-01'].na, true);
  assert.equal(ok.header.nonce, NONCE, '둘째 머리는 버린다');
  assert.equal(ok.ignored, 6);
  assert.equal(PAR.parseOutput(out([], { nonce: 'ffffffffffffffff' }), { os: 'linux', nonce: NONCE }).reason, 'nonce-mismatch');
  assert.equal(PAR.parseOutput(`OSSEC1 H nonce=${NONCE} busy=1`, { os: 'linux', nonce: NONCE }).reason, 'busy');
  assert.equal(PAR.parseOutput(out([], { os: 'windows' }), { os: 'linux', nonce: NONCE }).reason, 'os-mismatch');
  assert.equal(PAR.parseOutput('hello\nworld', { os: 'linux', nonce: NONCE }).reason, 'no-header');
  // 머리 앞 줄은 받지 않는다(이전 출력이 앞에 붙어 와도 이번 값으로 읽지 않게)
  const pre = PAR.parseOutput(`OSSEC1 V L-AC-04 names evil\n${out(['OSSEC1 V L-AC-04 names root'])}`, { os: 'linux', nonce: NONCE });
  assert.equal(pre.items['L-AC-04'].fields.names, 'root');
  // 제어 문자 · 방향 제어 글자 · 길이
  const ctl = PAR.parseOutput(out([`OSSEC1 V L-AC-01 names a\u202eb\u0007c ${'x'.repeat(2000)}`]), { os: 'linux', nonce: NONCE });
  const v = ctl.items['L-AC-01'].fields.names;
  assert.ok(!/[\u202e\u0007]/.test(v) && v.length <= PAR.VALUE_MAX_CHARS, v.slice(0, 20));
  // 전체 · 줄 수 상한 — 크게 넣어도 잘라서 본다
  const huge = out(Array.from({ length: 5000 }, (_, i) => `OSSEC1 V L-AC-01 names n${i}`));
  const hp = PAR.parseOutput(huge, { os: 'linux', nonce: NONCE });
  assert.equal(hp.truncated, true);
  assert.equal(hp.end, false, '잘렸으면 END 를 못 본다(끝까지 읽었다고 말하지 않는다)');
  assert.equal(PAR.parseOutput(`${'A'.repeat(9_000_000)}\n${out([])}`, { os: 'linux', nonce: NONCE }).reason, 'no-header', '앞부분만 본다');
  // 실행 정책 · 빈 출력 분류
  assert.equal(PAR.classifyNoOutput('File C:\\x.ps1 cannot be loaded because running scripts is disabled on this system.'), 'execution-policy');
  assert.equal(PAR.classifyNoOutput('... is not digitally signed. You cannot run this script'), 'execution-policy');
  assert.equal(PAR.classifyNoOutput(''), 'empty');
  assert.equal(PAR.classifyNoOutput('something else'), 'unknown');
  assert.equal(PAR.runAsAdmin({ os: 'linux', uid: '0' }), true);
  assert.equal(PAR.runAsAdmin({ os: 'linux', uid: '1000' }), false);
  assert.equal(PAR.runAsAdmin({ os: 'linux', uid: '' }), null);
  assert.equal(PAR.runAsAdmin({ os: 'windows', admin: '0' }), false);
});

/** 항목 하나를 판정 — 칸 값으로. 끝까지 받은 출력(END 를 봄 — parse.js 의 end)으로 본다(끊긴 출력은 ⑤-3 · ossecDbg10S). */
const J = (id, fields, ctx = {}) => {
  const o = id.startsWith('W-') ? 'windows' : 'linux';
  const p = { ok: true, end: true, items: { [id]: { fields, error: null, na: false } } };
  return JDG.judgeTarget(p, { os: o, now: NOW, ...ctx }).find((x) => x.id === id);
};
const R = (id, fields, ctx) => J(id, fields, ctx).result;

test('⑤ 판정 — 항목마다 통과 · 실패 · 못 읽음 경계', () => {
  assert.equal(R('L-AC-01', { count: '0', names: '' }), 'pass');
  assert.equal(R('L-AC-01', { count: '2', names: 'a b' }), 'fail');
  assert.equal(R('L-AC-01', { count: '' }), 'unread', '빈 값은 0 이 아니다');
  assert.equal(R('L-AC-01', { count: '0x0' }), 'unread', '10진만');
  // 스크립트는 잠금 모듈이 없어도 pam_deny · conf_deny 줄을 낸다(script.js) — 그 모양 그대로. 칸이 모자라면 못 읽음(반증 10회차 R-D1 — 아래 두 줄)
  assert.equal(R('L-AC-03', { module: 'none', pam_deny: '', conf_deny: '' }), 'fail');
  assert.equal(R('L-AC-03', { module: 'none' }), 'unread', '판정에 쓰는 칸(pam_deny)이 없으면 끝까지 읽지 못한 것');
  assert.equal(R('L-AC-03', { module: 'pam_faillock', pam_deny: '' }), 'unread', 'pam_deny 가 비었는데 conf_deny 줄이 없으면 기본값 3회로 치지 않는다');
  assert.equal(R('L-AC-03', { module: 'pam_faillock', pam_deny: '', conf_deny: '' }), 'pass', 'faillock 기본 3회');
  assert.equal(R('L-AC-03', { module: 'pam_faillock', pam_deny: '', conf_deny: '10' }), 'fail');
  assert.equal(R('L-AC-03', { module: 'pam_faillock', pam_deny: '5', conf_deny: '10' }), 'pass', 'PAM 줄이 설정 파일보다 앞선다');
  assert.equal(R('L-AC-03', { module: 'pam_faillock', pam_deny: '0' }), 'fail', 'deny=0 은 잠그지 않음');
  assert.equal(R('L-AC-03', { module: 'pam_tally2', pam_deny: '', conf_deny: '' }), 'fail', 'pam_tally 는 기본값이 잠그지 않음');
  assert.equal(R('L-AC-03', { module: '' }), 'unread');
  assert.equal(R('L-AC-04', { names: 'root' }), 'pass');
  assert.equal(R('L-AC-04', { names: 'root toor' }), 'fail');
  assert.equal(R('L-AC-04', { names: '' }), 'unread');
  for (const v of ['no', 'prohibit-password', 'without-password', 'forced-commands-only', 'NO']) assert.equal(R('L-SSH-01', { permitrootlogin: v }), 'pass', v);
  assert.equal(R('L-SSH-01', { permitrootlogin: 'yes' }), 'fail');
  assert.equal(R('L-SSH-01', { permitrootlogin: '' }), 'unread');
  assert.equal(R('L-SSH-02', { permitemptypasswords: 'no' }), 'pass');
  assert.equal(R('L-SSH-02', { permitemptypasswords: 'yes' }), 'fail');
  assert.equal(R('L-SSH-02', { permitemptypasswords: 'maybe' }), 'unread');
  for (const m of ['0', '400', '600', '640']) assert.equal(R('L-FS-02', { stat: `root shadow ${m}` }), 'pass', m);
  for (const m of ['644', '660', '606', '777']) assert.equal(R('L-FS-02', { stat: `root shadow ${m}` }), 'fail', m);
  assert.equal(R('L-FS-02', { stat: 'bob shadow 600' }), 'fail', '소유자 root 아님');
  assert.equal(R('L-FS-02', { stat: 'root shadow 9z' }), 'unread');
  assert.equal(R('L-SV-01', { tool: 'ss', listen: '4', bad: '-' }), 'pass', "'-' = 다섯 포트 중 듣는 것 없음(듣는 소켓을 읽었을 때)");
  assert.equal(R('L-SV-01', { tool: 'ss', bad: '-' }), 'unread', '듣는 소켓 수가 없으면 목록을 이해하지 못한 것(5축 재확인 N7)');
  assert.equal(R('L-SV-01', { tool: 'ss', listen: '0', bad: '-' }), 'unread', '0 이면 파이프가 깨졌거나 모양이 다르다');
  assert.equal(R('L-SV-01', { tool: 'ss', listen: '5', bad: '21 23' }), 'fail');
  assert.equal(R('L-SV-01', { tool: 'ss', bad: '' }), 'unread', '빈 칸은 파이프가 깨진 것 — 통과가 아니다(5축 1-4)');
  assert.equal(R('L-SV-01', { tool: 'ss' }), 'unread', '칸이 없으면 못 읽음');
  assert.equal(R('L-SV-01', { tool: 'ss', listen: '2', bad: '21 23' }), 'fail');
  assert.equal(R('L-SV-01', { bad: '' }), 'unread', '도구를 못 읽었으면 통과가 아니다');
  const t = (d) => String(Math.floor(NOW / 1000) - d * 86_400);
  const now = String(Math.floor(NOW / 1000));
  assert.equal(R('L-PT-01', { last: t(90), now }), 'pass');
  assert.equal(R('L-PT-01', { last: t(91), now }), 'fail');
  assert.equal(R('L-PT-01', { last: '', now }), 'unread');
  assert.equal(R('L-PT-01', { last: String(Number(now) + 3 * 86_400), now }), 'unread', '대상 시계가 거꾸로');
  // 대상 시계로만 센다 — 포탈 시각(now)과 대상 시계가 크게 달라도 나이는 대상 둘의 차
  assert.equal(R('L-PT-01', { last: '1000', now: String(1000 + 10 * 86_400) }), 'pass');
  assert.equal(R('L-PT-02', { id: 'rocky', version: '9.4' }), 'pass');
  assert.equal(R('L-PT-02', { id: 'centos', version: '7' }), 'fail');
  assert.equal(R('L-PT-02', { id: 'ubuntu', version: '20.04' }), 'fail', '2025-05-31 지남');
  assert.equal(R('L-PT-02', { id: 'ubuntu', version: '24.04' }), 'pass');
  assert.equal(R('L-PT-02', { id: 'gentoo', version: '2.15' }), 'unread', '표에 없으면 못 읽음(통과 아님)');
  assert.equal(R('L-PT-02', { id: '__proto__', version: '1' }), 'unread');
  assert.equal(R('L-PT-02', { id: 'debian', version: '11' }, { now: Date.UTC(2026, 7, 31, 23, 59) }), 'pass', '종료일 그날 끝까지');
  assert.equal(R('L-PT-02', { id: 'debian', version: '11' }, { now: Date.UTC(2026, 8, 1, 0, 1) }), 'fail');

  assert.equal(R('W-AC-01', { disabled: '1' }), 'pass');
  assert.equal(R('W-AC-01', { disabled: '0' }), 'fail');
  assert.equal(R('W-AC-01', { disabled: '' }), 'unread');
  assert.equal(R('W-AC-03', { lockout: '0' }), 'fail');
  assert.equal(R('W-AC-03', { lockout: '5' }), 'pass');
  assert.equal(R('W-AC-03', { lockout: '6' }), 'fail');
  assert.equal(R('W-AC-03', { lockout: '' }), 'unread');
  assert.equal(R('W-AC-04', { value: '1' }), 'pass');
  assert.equal(R('W-AC-04', { value: 'absent' }), 'pass', '값이 없으면 기본값 1');
  assert.equal(R('W-AC-04', { value: '0' }), 'fail');
  assert.equal(R('W-AC-04', { value: 'nokey' }), 'unread');
  assert.equal(R('W-AC-05', { complexity: '1' }), 'pass');
  assert.equal(R('W-AC-05', { complexity: '0' }), 'fail');
  assert.equal(R('W-RD-01', { deny: '1', deny_policy: 'absent', nla: '0', nla_policy: 'nokey' }), 'na', '원격 데스크톱 꺼짐');
  assert.equal(R('W-RD-01', { deny: '0', deny_policy: 'absent', nla: '0', nla_policy: 'nokey' }), 'fail');
  assert.equal(R('W-RD-01', { deny: '0', deny_policy: 'absent', nla: '0', nla_policy: '1' }), 'pass', '그룹 정책이 로컬보다 앞선다');
  assert.equal(R('W-RD-01', { deny: '1', deny_policy: '0', nla: '0', nla_policy: 'nokey' }), 'fail', '정책이 허용으로 덮으면 해당');
  assert.equal(R('W-RD-01', { deny: '0', deny_policy: 'absent', nla: 'absent', nla_policy: 'nokey' }), 'unread');
  assert.equal(R('W-SV-01', { smb1: '0', source: 'cmdlet' }), 'pass');
  assert.equal(R('W-SV-01', { smb1: '1', source: 'cmdlet' }), 'fail');
  assert.equal(R('W-SV-01', { smb1: 'absent', source: 'registry' }), 'fail', '옛 판의 기본값은 켜짐');
  assert.equal(R('W-SV-01', { smb1: 'nokey', source: 'registry' }), 'unread');
  assert.equal(R('W-PT-01', { last: '', now }), 'unread');
  assert.equal(R('W-PT-01', { last: t(10), now }), 'pass');
  assert.equal(R('W-PT-02', { build: '17763', producttype: '3' }), 'pass');
  assert.equal(R('W-PT-02', { build: '9600', producttype: '3' }), 'fail');
  assert.equal(R('W-PT-02', { build: '17763', producttype: '1' }), 'unread', '클라이언트 판은 표에 없음');
  assert.equal(R('W-PT-02', { build: '99999', producttype: '3' }), 'unread');
  assert.equal(R('W-AV-01', { mode: 'Passive Mode', rtp: '0' }), 'na', '다른 백신이 주 백신');
  assert.equal(R('W-AV-01', { mode: 'EDR Block Mode', rtp: '0' }), 'na');
  assert.equal(R('W-AV-01', { mode: 'Normal', rtp: '1' }), 'pass');
  assert.equal(R('W-AV-01', { mode: 'Normal', rtp: '0' }), 'fail');
  assert.equal(R('W-AV-01', { mode: '', rtp: '' }), 'unread');
});

test('⑤-2 출력에 없음 · 오류 코드 · 해당 없음 · 예외(만료) · 판정 함수 예외', () => {
  const p = { ok: true, items: { 'L-AC-01': { fields: {}, error: 'perm', na: false }, 'L-SSH-01': { fields: {}, error: null, na: true } } };
  const items = JDG.judgeTarget(p, { os: 'linux', now: NOW });
  assert.equal(items.find((i) => i.id === 'L-AC-01').result, 'unread');
  assert.equal(items.find((i) => i.id === 'L-AC-01').reason, '권한 부족');
  assert.equal(items.find((i) => i.id === 'L-SSH-01').result, 'na');
  assert.equal(items.find((i) => i.id === 'L-AC-04').reason, '출력에 없음');
  const ex = new Map([['L-SSH-01', { until: NOW + 1, reason: 'x' }], ['L-AC-04', { until: NOW + 86_400_000, reason: '이전 계획' }], ['L-FS-02', { until: NOW - 1, reason: '만료' }]]);
  const p2 = { ok: true, items: { 'L-AC-04': { fields: { names: 'root toor' }, error: null, na: false }, 'L-FS-02': { fields: { stat: 'root shadow 644' }, error: null, na: false }, 'L-SSH-01': { fields: {}, error: null, na: true } } };
  // 예외는 조회 때 얹는다(보안 서비스 — applyExceptions 하나). judgeTarget 의 ctx.exceptions 가지는 호출처가 없어 지웠다(반증 10회차 S10-11)
  const i2 = JDG.applyExceptions(JDG.judgeTarget(p2, { os: 'linux', now: NOW }), ex, NOW);
  const ac04 = i2.find((i) => i.id === 'L-AC-04');
  assert.equal(ac04.result, 'exception');
  assert.equal(ac04.underlying, 'fail', '예외여도 원래 결과를 남긴다');
  assert.equal(i2.find((i) => i.id === 'L-FS-02').result, 'fail', '만료된 예외는 적용하지 않는다(저절로 통과로 바꾸지 않음)');
  assert.equal(i2.find((i) => i.id === 'L-SSH-01').result, 'na', '해당 없음에는 예외를 씌우지 않는다');
});

test('⑤-3 점수 — 통과 ÷ (통과 + 실패), 판정 비율 2/3 미만(판정 0 포함)이면 판정 부족, 해당 없음뿐이면 없음', () => {
  const mk = (arr) => arr.map((r, i) => ({ id: CAT.checksFor('linux')[i % 9].id, result: r }));
  const a = JDG.summarize(mk(['pass', 'pass', 'pass', 'fail', 'na', 'unread', 'pass', 'pass', 'fail']));
  assert.equal(a.applicable, 8); assert.equal(a.judged, 7);
  assert.equal(a.score, Math.round((5 / 7) * 100)); assert.equal(a.scoreState, 'ok'); assert.equal(a.highFail, 2);
  const b = JDG.summarize(mk(['pass', 'unread', 'unread', 'unread', 'pass', 'fail', 'na', 'na', 'na']));
  assert.equal(b.score, null, '판정 3 ÷ 해당 6 = 0.5 < 2/3');
  assert.equal(b.scoreState, 'insufficient');
  const c = JDG.summarize(mk(['unread', 'unread', 'na']));
  // dbg1 f1-8: 해당 항목이 있는데 판정 0건이면 '판정 부족'(예전 'none' 은 현황 어느 칸에도 세어지지 않았다) · 전부 해당 없음이면 'none'
  assert.equal(c.score, null); assert.equal(c.scoreState, 'insufficient', '못 읽음만 있으면 0 점이 아니라 판정 부족');
  const c2 = JDG.summarize(mk(['na', 'na']));
  assert.equal(c2.score, null); assert.equal(c2.scoreState, 'none', '전부 해당 없음 — 판정할 것이 없음');
  const d = JDG.summarize(mk(['pass', 'exception', 'pass', 'pass']));
  assert.equal(d.applicable, 3, '예외는 분모에서 뺀다'); assert.equal(d.score, 100);
  // 2/3 정확히는 점수를 낸다
  const e = JDG.summarize(mk(['pass', 'pass', 'unread']));
  assert.equal(e.scoreState, 'ok'); assert.equal(e.score, 100);
});

test('⑤-4 수명 표 — 모르는 판은 null · 클라이언트 판 제외 · 프로토타입 키 · 날짜 끝', () => {
  assert.deepEqual(LIFE.linuxEol('rhel', '8.6'), { name: 'RHEL 8', eol: '2029-05-31' });
  // 22.04 는 2026-12-12 제조사 문서(ubuntu.com/about/release-cycle 'May 2027') 대조로 2027-06-30 → 2027-05-31 로 고쳤다(사용자 결정 — 예전 날은 늦은 쪽이라 거짓 통과 쪽 오류)
  assert.deepEqual(LIFE.linuxEol('ubuntu', '22.04.3'), { name: 'Ubuntu 22.04', eol: '2027-05-31' });
  assert.equal(LIFE.linuxEol('ubuntu', '23.10'), null);
  assert.equal(LIFE.linuxEol('constructor', '1'), null);
  assert.equal(LIFE.linuxEol('rhel', '8;rm'), null);
  assert.equal(LIFE.windowsEol('17763', '1'), null);
  assert.deepEqual(LIFE.windowsEol('20348', '2'), { name: 'Windows Server 2022', eol: '2031-10-14' });
  assert.equal(LIFE.windowsEol('toString', '3'), null);
  assert.equal(LIFE.eolEndMs('2026-08-31'), Date.UTC(2026, 8, 1));
  assert.equal(LIFE.eolEndMs('nope'), null);
  // 2026-12-12 대조(사용자 결정) 뒤로는 '일부 줄만 대조' 임을 밝힌다(예전 'memory' — 전부 기억 기준이던 판)
  assert.equal(LIFE.LIFECYCLE_SOURCE.verified, 'partial', '일부 줄만 제조사 문서와 대조했음을 밝힌다');
  assert.match(LIFE.LIFECYCLE_SOURCE.label, /대조 2026-12-12 — 일부 줄은 대조 못 함/);
});

const BUILTIN_PATH = path.join(HERE, '..', 'src', 'ossec', 'builtin-patterns.json');
const builtin = () => JSON.parse(fs.readFileSync(BUILTIN_PATH, 'utf8'));

test('⑥ 패턴 — 기본 제공 판은 형식 · 표본 자기 검사 통과', () => {
  const raw = fs.readFileSync(BUILTIN_PATH, 'utf8');
  const v = PAT.validatePatternDoc(JSON.parse(raw), { rawText: raw });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.equal(v.patterns.length, 28);
  assert.match(v.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(PAT.selfCheck(v.patterns), []);
  for (const p of v.patterns) assert.ok(p.basis.length > 3, `${p.id} 근거`);
  // 앞뒤 순서 패턴은 없다(D-34) — 'sudo 실패 뒤 성공' 같은 이름이 되살아나지 않게
  assert.ok(!v.patterns.some((p) => /뒤\s*성공|후\s*성공/.test(p.name)));
});

test('⑥-2 패턴 — 틀린 판은 통째로 거부(모르는 칸 · 정규식 · 상한 · 근거 없음 · 번호 겹침 · 제어 문자 · 표본)', () => {
  const bad = (mut, re) => {
    const d = builtin(); mut(d);
    const v = PAT.validatePatternDoc(d);
    assert.equal(v.ok, false, `거부돼야 함: ${re}`);
    assert.ok(v.errors.some((e) => re.test(e)), `${re} ⊄ ${JSON.stringify(v.errors.slice(0, 3))}`);
    assert.equal(v.patterns, undefined, '일부만 받지 않는다');
  };
  bad((d) => { d.patterns[0].when[0].field = 'shell.command'; }, /모르는 칸/);
  bad((d) => { d.patterns[0].when[0].op = 'regex'; }, /정규식은 받지 않는다/);
  bad((d) => { d.patterns[0].when[0].op = 'matches'; }, /모르는 견주기/);
  bad((d) => { d.patterns[1].when[1].values = Array.from({ length: 41 }, (_, i) => `v${i}`); }, /1 ~ 40개/);
  bad((d) => { d.patterns[0].when[0].value = 'x'.repeat(201); }, /1 ~ 200자/);
  bad((d) => { d.patterns[0].when[0].value = 'a\nb'; }, /글자/);
  bad((d) => { d.patterns[0].basis = ''; }, /만든 근거/);
  bad((d) => { d.patterns[1].id = d.patterns[0].id; }, /겹칩니다/);
  bad((d) => { d.patterns[0].id = 'X-1'; }, /번호 형식/);
  bad((d) => { d.patterns[0].when = Array.from({ length: 7 }, () => ({ field: 'log.line', op: 'contains', value: 'a' })); }, /1 ~ 6개/);
  bad((d) => { d.patterns[0].when[0].values = ['a']; }, /하나만/);
  bad((d) => { d.patterns[0].samples.hit = []; }, /표본/);
  bad((d) => { d.patterns[0].samples.miss[0] = { 'cmd.exe': 'x' }; }, /칸 · 값/);
  bad((d) => { d.patterns[0].count = { min: 0, groupBy: 'source' }; }, /횟수/);
  bad((d) => { d.patterns[0].count = { min: 1, groupBy: 'pid' }; }, /횟수/);
  bad((d) => { d.version = '1.2'; }, /판 번호/);
  bad((d) => { d.format = 'x'; }, /판 형식/);
  bad((d) => { d.patterns = Array.from({ length: 501 }, () => d.patterns[0]); }, /상한 500/);
  bad((d) => { d.patterns[0].when[0] = { field: 'log.line', op: 'contains', value: 12 }; }, /글자여야/);
  // 문서가 스스로 적은 상한은 믿지 않는다
  bad((d) => { d.rules.limits.valuesPerCondition = 1000; d.patterns[1].when[1].values = Array.from({ length: 41 }, (_, i) => `v${i}`); }, /1 ~ 40개/);
  assert.equal(PAT.validatePatternDoc(null).ok, false);
  assert.equal(PAT.validatePatternDoc({ format: 'portal-os-security-patterns', v: 1, version: '1.2.3', patterns: 'x' }).ok, false);
});

test('⑥-3 견주기 — 여섯 가지 의미 · 칸이 없으면 안 맞음 · 글자 연산은 글자에만', () => {
  const v = PAT.validatePatternDoc(builtin());
  const by = (id) => v.patterns.find((p) => p.id === id);
  const p12 = by('P-LOG-0012');
  assert.equal(PAT.matchPattern(p12, { 'log.line': '198.51.100.24 - - "GET /upload/img.php?cmd=id HTTP/1.1" 200 54' }), true, '시안 ⑫ 의 예시 줄을 잡는다(D-36)');
  assert.equal(PAT.matchPattern(p12, { 'log.line': 'GET /index.html' }), false);
  assert.equal(PAT.matchPattern(p12, {}), false);
  assert.equal(PAT.matchPattern(p12, { 'log.line': 42 }), false, '글자 연산은 수에 맞지 않는다');
  const evt = by('P-EVT-0001');
  assert.equal(PAT.matchPattern(evt, { 'event.channel': 'Security', 'event.id': 1102 }), true);
  assert.equal(PAT.matchPattern(evt, { 'event.channel': 'Security', 'event.id': '1102' }), false, 'eq 는 형까지 같아야(글자 1102 ≠ 수 1102)');
  assert.equal(PAT.matchPattern(by('P-PROC-0014'), { 'process.path': '/tmp/x' }), true);
  assert.equal(PAT.matchPattern(by('P-PROC-0014'), { 'process.path': '/opt/tmp/x' }), false, 'startsWith');
  assert.equal(PAT.matchPattern(by('P-FILE-0003'), { 'file.inWebRoot': true, 'file.isNew': true, 'file.name': 'a.PHP' }), false, '대소문자는 그대로(정한 글자만)');
});
