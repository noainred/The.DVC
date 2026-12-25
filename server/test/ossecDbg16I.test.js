/**
 * 반증 14회차 I(설치 · 설치 시험 하네스) 낮음 L14-2 ~ L14-6 — 디버깅 16회차 I 묶음 수정의 고정(정적 · 일반 계정으로 도는 것).
 *
 *  L14-2  잠금을 못 잡았을 때의 안내 'lslocks | grep vmware-portal-install' 은 0줄이었다(잠금은 곧 끝나는 flock 명령이 걸어 lslocks 가 '(unknown) … /…' 로만 냄)
 *         → fd 표에서 잠금 파일을 가리키는 프로세스를 찾는 명령. 쥔 동안 그 명령을 실제로 돌려 잡은 셸이 나오는지는 ossecDbg12I '잠금 ②'(root 단계).
 *  L14-3  '/dev 통째 묶기' 스윕(_nsDev.js findWholeDevBinds — 반증 16회차 I16-4 에 허용 목록 findBindMounts 로 다시 설계)이 정적 꼴 일곱을 놓쳤다 — 표본은 fixtures/devBindSweep.json('반증 14회차 I L14-3' 표지 · 이 파일 원문에
 *         꼴을 적지 않는다 — 저장소 스윕에 걸리지 않게). 모든 표본의 판정은 ossecDbg13I 'L13-6 스윕 표본' 도 돈다.
 *  L14-4  시험 공백 둘 — ① CI root 단계에 secResidual1127G2Sudo 가 있다는 고정 없음(빠지면 G3 · G4 가 어디서도 돌지 않는다) ·
 *         ② 잠금 자리 바로 위 폴더의 '그룹 쓰기' 반쪽(sticky + 그룹 쓰기 — ossecDbg13I 'L14-4', root 단계).
 *  L14-5  주석 · 문서의 '첫 신호의 꼴로 끝난다' 는 틀렸다 — 함께 쌓인 신호면 번호가 낮은 쪽(동작 고정은 ossecDbg13I 'L14-5', root 단계).
 *  L14-6  ossecDbg13I 의 정리(after)가 끝난 자식의 pid 에 root 로 SIGKILL 을 보냈다(pid 다시 쓰임이면 무관한 프로세스) — 살아 있는 우리 자식에만.
 *  관찰   vp_sig_stop · vp_swap_trap 의 끝 코드 산술에 따옴표가 없어 IFS 에 숫자가 있으면 exit 가 쪼개졌다(143 → 2) — 따옴표.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBindMounts } from './_nsDev.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LIB = path.join(ROOT, 'packaging/offline/release-verify-lib.sh');
const LIBTXT = rd('packaging/offline/release-verify-lib.sh');
const INSTALL = rd('packaging/offline/install.sh');
const DOC = rd('packaging/offline/OFFLINE-INSTALL.md');
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}

test('L14-2 — 잠금을 못 잡았을 때의 안내 · 설치 문서가 lslocks 가 아니라 잠금 파일을 가리키는 fd 를 찾는 명령을 싣는다(쥔 동안 실제로 돌려 보는 시험은 ossecDbg12I)', () => {
  const fn = shellFn(LIBTXT, 'vp_install_lock');
  assert.ok(fn);
  const code = fn.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(code, /lslocks/, '보여 주지 않는 안내(lslocks)를 싣지 않는다');
  // 반증 16회차 I16-2: 14회차의 새 명령(find /proc/[0-9]*/fd … 2>/dev/null)은 root 셸에서만 맞았다 — 이제 sudo · 따옴표 안의 -path · 오류를 숨기지 않음(동작은 ossecDbg12I '잠금 ②')
  assert.match(code, /잠금을 쥔 프로세스는 root 로 찾습니다 — sudo find \/proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '\/proc\/\[0-9\]\*\/fd\/\*' -lname '\$f\*' — 나온 \/proc\/<pid>\/fd\/<n> 의 <pid> 가 잠금을 잡은 셸입니다\(ps -fp <pid>\)/);
  assert.doesNotMatch(code, /find \/proc\/\[0-9\]\*\/fd -lname/, '부르는 셸이 펼치는 글롭 꼴을 남기지 않는다');
  assert.doesNotMatch(DOC, /lslocks \| grep/);
  assert.match(DOC, /\*\*root 로\*\* `sudo find \/proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '\/proc\/\[0-9\]\*\/fd\/\*' -lname '\/run\/vmware-portal-install\/install\.lock\*'`/);
  assert.doesNotMatch(DOC, /`sudo find \/proc\/\[0-9\]\*\/fd -lname/, '문서의 옛 꼴(글롭을 부르는 셸이 펼침 — hidepid 서버에서 0줄)');
  assert.match(DOC, /`lslocks` 로는 보이지 않는다 — 잠금을 건 것은 곧 끝나는 `flock` 명령이라/);
  assert.match(DOC, /util-linux 2\.39 확인 · Rocky 9 의 2\.37 도 같은 원리로 추정/, '확인한 판과 추정을 가른다');
  // 동작 시험이 root 단계 파일에 있다(일반 단계에서는 건너뛴다)
  assert.match(rd('server/test/ossecDbg12I.test.js'), /반증 14회차 I L14-2: 안내한 명령이 쥔 동안 잡은 셸을 실제로 보여 준다/);
});

test('L14-3 — 스윕이 반증 14회차의 정적 꼴 일곱(경로를 붙인 mount · 여러 줄 JS 배열 · 여러 줄 파이썬 목록 · 인자 배열 변수 · ${이름:-값} · 가운데 /./ · case 기본 갈래)을 잡는다 · 반증 16회차 I16-4 허용 목록 뒤에도(옛 음 가운데 헬퍼 밖 묶기는 이제 걸린다 · mount 가 아닌 명령 · 주석은 그대로 음)', () => {
  const samples = JSON.parse(rd('server/test/fixtures/devBindSweep.json'));
  const seven = samples.filter((s) => /^반증 14회차 I L14-3 꼴 \d[a-z]? — /.test(s.note));
  assert.deepEqual([...new Set(seven.map((s) => /꼴 (\d)/.exec(s.note)[1]))].sort(), ['1', '2', '3', '4', '5', '6', '7'], '보고의 일곱 꼴이 모두 표본에 있다');
  assert.equal(seven.length, 9, '꼴 1 은 접두 셋(/bin · /usr/bin · sudo /sbin)');
  for (const s of seven) {
    assert.equal(s.want, true, s.note);
    assert.ok(findBindMounts(s.text).length > 0, `${s.note}: 걸려야 한다 — ${JSON.stringify(s.text)}`);
  }
  const more = samples.filter((s) => /^반증 14회차 I L14-3 더함 — /.test(s.note));
  assert.ok(more.length >= 8, '가까운 꼴(:= 대입 · .. · /proc/<pid>/root · command -v · /usr/local · 셸 배열 · JS 펼침 · / 재귀)');
  for (const s of more) assert.ok(s.want && findBindMounts(s.text).length > 0, `${s.note}: ${JSON.stringify(s.text)}`);
  // 반증 16회차 I16-4: 옛 음 가운데 '묶기이지만 장치 하나 · 임시 루트 · / 비재귀' 는 허용 목록에서 헬퍼 밖이면 걸린다(표지를 바꿔 양으로) — 남은 음은 mount 가 아닌 명령 · 주석
  const flipped = samples.filter((s) => /^반증 16회차 I16-4 허용 목록 — 헬퍼 밖 묶기는 인자와 무관하게 걸린다\(옛 음: 반증 14회차 I L14-3 음 — /.test(s.note));
  assert.equal(flipped.length, 7, `옛 음에서 양으로 바꾼 것: ${flipped.map((s) => s.note).join(' | ')}`);
  for (const s of flipped) assert.ok(s.want && findBindMounts(s.text).length > 0, s.note);
  const neg = samples.filter((s) => /^반증 14회차 I L14-3 음 — /.test(s.note));
  assert.deepEqual(neg.map((s) => /음 — ([^(]+)/.exec(s.note)[1].trim()).sort(), ['JS 블록 주석 안', 'mountpoint'], '남은 음');
  for (const s of neg) assert.deepEqual(s.want === false && findBindMounts(s.text), [], `${s.note}: 걸리지 않아야 한다 — ${JSON.stringify(s.text)}`);
  // 여러 줄 꼴은 배열이 시작한 줄을 알린다(줄 번호가 원문과 맞는다 — 주석 줄을 비워도 줄 수는 그대로)
  const multi = seven.find((s) => /꼴 2 /.test(s.note));
  const h = findBindMounts(`// 머리 주석\n/*\n * 블록 주석\n */\n${multi.text}`);
  assert.deepEqual(h.map((x) => x.line), [5], JSON.stringify(h));
});

test('L14-4 ① — CI root 단계가 설치 · root 시험 파일 전부(1I ~ 6I · 10I · 12I · 13I · secResidual1127G2Sudo)를 돌리고 건너뜀 0 을 요구한다 · 14회차 동작 시험(L14-2 · L14-4 · L14-5)은 그 파일들 안에 있다', () => {
  const ci = rd('.github/workflows/ci.yml');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  assert.ok(a > 0, 'root 단계가 있다');
  const step = ci.slice(a, ci.indexOf('\n      - ', a + 1));
  const run = /sudo env "PATH=\$PATH" node --test [^\n]*/.exec(step)?.[0] || '';
  // 반증 16회차 I16-5: OS 보안 root 전용 e2e(ossecDbg2R — 출력 폴더 선점 · 위조 경쟁)와 17회차 I(ossecDbg17I — 퍼지 · 잠금 안내)도 같은 까닭으로 root 단계에 든다
  for (const f of ['ossecDbg1I', 'ossecDbg2I', 'ossecDbg3I', 'ossecDbg4I', 'ossecDbg5I', 'ossecDbg6I', 'ossecDbg10I', 'ossecDbg12I', 'ossecDbg13I', 'secResidual1127G2Sudo', 'ossecDbg2R', 'ossecDbg17I']) {
    assert.match(run, new RegExp(` test/${f}\\.test\\.js(?= |$)`), `root 단계가 ${f} 를 돌린다(빠지면 root 전용 시험이 어디서도 돌지 않는다)`);
  }
  assert.match(step, /if \[ "\$skipped" != 0 \]; then echo "::error::/, '건너뜀이 있으면 실패');
  const t13 = rd('server/test/ossecDbg13I.test.js');
  assert.match(t13, /\ntest\('반증 14회차 I L14-4 — 바로 위 폴더가 root:root sticky 이고 그룹 쓰기\(1775 · 1770\)면/);
  assert.match(t13, /\ntest\('반증 14회차 I L14-5 — 돌던 명령\(손자\)을 기다리는 동안 신호가 둘 이상 쌓이면/);
  // 이 파일은 root 없이 다 돈다(일반 단계로 충분 — root 단계 목록에 넣지 않아도 건너뜀이 없다)
  const self = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  assert.equal(self.split(`{ ${'skip'}:`).length, 1, '건너뛰는 시험이 없다');
});

test('L14-5 — 자식 · 교체 구간의 신호 처리 주석과 설치 문서가 \'첫 신호\' 가 아니라 \'처리를 시작한 신호 · 함께 쌓이면 INT 가 있으면 INT, 없으면 번호가 가장 낮은 쪽\'(반증 16회차 I16-3) 을 말한다', () => {
  for (const [name, t] of [['lib', LIBTXT], ['install.sh', INSTALL], ['OFFLINE-INSTALL.md', DOC]]) assert.doesNotMatch(t, /첫 신호의 꼴(?:\(128\+n\))?로 끝난다/, `${name}: 틀린 말을 남기지 않는다`);
  const lib = LIBTXT.slice(LIBTXT.indexOf('# vp_sig_stop <이름> <번호>'), LIBTXT.indexOf('\nvp_sig_stop() {'));
  assert.match(lib, /이 처리를 시작한 신호의 꼴로 끝나는데,\n#   그 신호가 먼저 보낸 신호라는 보장은 없다/);
  // 반증 16회차 I16-3: 16회차 글 '번호가 낮은 신호부터' 는 HUP · INT 가 함께 쌓이면 틀렸다 — 'INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호'(동작 고정은 ossecDbg13I 'L14-5')
  assert.match(lib, /온 차례는 남지 않고 \*\*INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호\*\*의 처리가 먼저 돈다/);
  assert.doesNotMatch(lib, /쌓인 처리를 \*\*번호가 낮은 신호부터\*\* 돌린다/, '16회차의 틀린 글');
  assert.match(lib, /추정 — 소스는 확인하지 못했다/, '원인은 추정임을 밝힌다');
  assert.match(shellFn(INSTALL, 'vp_swap_trap'), /vp_trap_term_sigs ':'   # [^\n]*이 처리를 시작한 신호의 꼴\(128\+n\)로 끝난다\(lib vp_sig_stop 과 같은 까닭 · 함께 쌓인 신호면 INT 가 있으면 INT · 없으면 번호가 가장 낮은 쪽/);
  assert.match(DOC, /돌던 명령이 끝나기를 기다리는 동안 신호가 둘 이상 왔으면 먼저 보낸 신호가 아니라 \*\*INT\(Ctrl-C\)가 있으면 INT, 없으면 번호가 가장 낮은 신호\*\*의 이름으로 알리고 그 신호로/);
  assert.match(DOC, /HUP 뒤 Ctrl-C 도 INT/);
  assert.doesNotMatch(DOC, /\*\*번호가 낮은 신호\*\*의 이름으로/, '16회차의 틀린 글');
});

test('L14-6 — ossecDbg13I 의 정리는 ChildProcess 를 적고 아직 끝나지 않은 우리 자식에만 SIGKILL 을 보낸다(pid 숫자 목록에 보내지 않는다) · root 단계 시험 파일의 정리(after)는 pid 로 kill 하지 않는다', () => {
  const t = rd('server/test/ossecDbg13I.test.js');
  const pushes = [...t.matchAll(/kids\.push\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(pushes.length >= 4, `자식을 적는 곳: ${pushes}`);
  for (const p of pushes) assert.doesNotMatch(p, /\.pid\b|^\d/, `pid 숫자가 아니라 ChildProcess 를 적는다: ${p}`);
  const ROOT_FILES = ['ossecDbg1I', 'ossecDbg2I', 'ossecDbg3I', 'ossecDbg4I', 'ossecDbg5I', 'ossecDbg6I', 'ossecDbg10I', 'ossecDbg12I', 'ossecDbg13I', 'secResidual1127G2Sudo', 'ossecDbg2R', 'ossecDbg17I'];   // 반증 16회차 I16-5 — root 단계 목록과 같게
  for (const n of ROOT_FILES) {
    const txt = rd(`server/test/${n}.test.js`);
    for (let i = txt.indexOf('\nafter('); i >= 0; i = txt.indexOf('\nafter(', i + 1)) {
      const body = txt.slice(i, txt.indexOf('\n});', i));
      assert.doesNotMatch(body, /process\.kill\(/, `${n}: 정리에서 pid 로 kill 하지 않는다(끝난 자식의 pid 는 다시 쓰일 수 있다)`);
      if (/\.kill\(/.test(body)) assert.match(body, /if \(c\.exitCode === null && c\.signalCode === null\) \{ try \{ c\.kill\('SIGKILL'\);/, `${n}: 끝나지 않은 자식에만`);
    }
  }
});

test('관찰(반증 14회차 I) — 처리가 불린 자리의 IFS 에 숫자가 있어도(local IFS=1 · 4) vp_sig_stop · vp_swap_trap 은 128+n 으로 끝난다(예전: exit 가 쪼개져 2 · 1)', () => {
  const swap = shellFn(INSTALL, 'vp_swap_trap');
  assert.ok(swap);
  const d = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg16i-'));
  try {
    for (const ifs of ['1', '4', '3']) {
      const a = spawnSync('bash', ['-c', `source "$1"\nf() { local IFS=${ifs}; vp_sig_stop TERM 15; }\nf`, '_', LIB], { encoding: 'utf8' });
      assert.equal(a.status, 143, `vp_sig_stop · IFS=${ifs}: ${a.stderr}`);
      assert.doesNotMatch(a.stderr, /numeric argument|too many arguments/);
      const b = spawnSync('bash', ['-c', `source "$1"\nPREFIX=/nonexistent VP_WORK=w VP_BAK_NAME=\n${swap}\nf() { local IFS=${ifs}; vp_swap_trap HUP 1; }\nf`, '_', LIB], { encoding: 'utf8', cwd: d });
      assert.equal(b.status, 129, `vp_swap_trap · IFS=${ifs}: ${b.stderr}`);
      assert.match(b.stderr, /✖ 런타임 · 앱을 바꾸는 도중 신호\(HUP\)로 멈췄습니다/);
    }
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});
