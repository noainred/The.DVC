/**
 * secResidual1127G2Sudo.test.js — 보안 잔여 11-27 G2 후속 [6](통합 점검 2차 — 반증 통과 · 2026-12-05): git 소스 래퍼의 권한 내림이 마스터 키를 sudo 기록에 남겼다.
 *
 * 결함: otp-enroll.sh · user-admin.sh 의 root 분기가 `sudo -u … --preserve-env=SECRETS_KEY` 로 권한을 내렸다 — sudo 는 그 목록을 명령줄 env 인자와 같은 경로(env_add)로
 *   정책 플러그인에 넘기고 기록 줄의 'ENV=SECRETS_KEY=<값>' 으로 남긴다(/var/log/secure · journald · 원격 syslog — sudo 1.9.15p5 재현). 주석 · 규칙 문서의
 *   '환경으로 넘기니 sudo 로그에 안 남는다' 는 틀렸다(/proc cmdline 에 안 남는다는 것만 맞다).
 * 수정: runuser → setpriv(vp_as_user — packaging/offline/release-verify-lib.sh 와 글자 같은 사본)로 내린다. 둘 다 환경을 그대로 넘기므로 root 셸의 export 는
 *   허용 목록만 남긴다(vp_env_scrub — sudo env_reset 이 하던 몫). 키는 export 된 채 **환경으로만** 간다.
 *   G1 소스 스윕 · G1b 규칙 자체 · G2 사본 대조 · 환경 정리 · G3 실제 래퍼 실행(root — 강등 uid · 키는 환경으로만 · 조상 명령줄에 없음 · root 셸 변수 안 넘김 · 종료 코드 · setpriv 경로) ·
 *   G4 가짜 /dev/log(root + 마운트 이름공간 — 래퍼 실행 기록에 키가 없고, 대조 sudo --preserve-env 는 같은 감지기에 남는다).
 *
 * `G2_SRC`(저장소 루트)로 다른 트리(수정 전 판본 · 변이 사본)를 가리킬 수 있다 — 그 트리의 래퍼 · 라이브러리 · server/src 를 쓴다.
 * root 전용 시험(G3 · G4)은 CI 일반 계정에서 건너뛴다(사유를 skip 에 싣는다) — 순수 부분(G1 · G1b · G2)은 어디서나 돈다.
 *
 * 반증(2026-12-06) 반영: S-1 sudo 호출자(SUDO_USER)를 넘겨 user-admin 감사 줄의 '(sudo:<이름>)' 을 살린다(G2 · G3 · G3b 실제 감사 기록) ·
 *   S-2 vp_as_user 의 실패 닫힘(runuser · setpriv 없음 → 126 · 명령 미실행)을 root 없이 세 사본 각각 고정(G2c — CI 에서도 돈다) ·
 *   N-2 compgen 이 없으면 정리하지 못하므로 멈춘다(실패 닫힘) · N-3 정리 함수의 지역 변수가 같은 이름 export 를 가리지 않게 · N-1 umask 는 sudo 처럼 022 와 합친다 ·
 *   N-4 --pty(터미널) 경로 실측(G3c — python pty.fork · root).
 *
 * 반증 13회차 I · 사용자 결정 4(2026-12-13) — 하네스만 바꿨다(시험의 뜻은 그대로): G4 가 가짜 /dev/log 를 두려고 이름공간 안에서 **호스트 /dev 를 통째로(쓰기 가능)**
 *   임시 폴더에 묶고 그 폴더에서 장치 여섯을 읽기 전용 없이 다시 묶었다 — 안쪽에서 그 폴더를 지우거나 바꾸면 호스트 /dev 가 바뀌는 꼴(11회차 변이 실행 중 호스트 /dev/null 이
 *   보통 파일로 바뀐 사고와 같은 꼴)이었고 앞뒤 장치 단언도 없었다 · 12회차 스윕(두 꼴)은 이 줄을 못 잡았다. 이제 공용 헬퍼 _nsDev.js nsDevCoverLines(장치 다섯을 하나씩 ·
 *   읽기 전용 · 무대 폴더에서 /dev/<이름> 으로) + 앞뒤 devState() 단언 · 스윕은 저장소 시험 전체를 뜻으로 본다(ossecDbg12I · ossecDbg13I). /dev/full 은 이 시험이 쓰지 않아 뺐다.
 *   바뀌지 않은 것: 래퍼 기록에 SECRETS_KEY 가 없다 · 대조 sudo --preserve-env 는 ENV=SECRETS_KEY=<값> 으로 잡힌다 · 두 래퍼 rc 0 · 강등 uid · 키 지문 — 단언 글자 그대로.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';
import { nsDevCoverLines, devState } from './_nsDev.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.G2_SRC ? path.resolve(process.env.G2_SRC) : path.resolve(HERE, '..', '..');
const SRC = path.join(REPO, 'server', 'src');
const LIB = path.join(REPO, 'packaging', 'offline', 'release-verify-lib.sh');
const WRAPPERS = ['otp-enroll.sh', 'user-admin.sh'];
// v3.84.0 병합(v3.83.0 묶음 C): vp_as_user 는 도우미 여섯에 기댄다 — 사본 대조 · 실행 시험은 도우미와 함께 싣는다.
const AS_USER_HELPERS = ['vp_drop_exec', 'vp_own_child', 'vp_sess_left', 'vp_sess_kill', 'vp_pipe_holders', 'vp_fwd_sig', 'vp_abs_tool'];   // 반증 11k Q1: 도구 찾기 판정 하나
// 제어 터미널이 있으면(개발자 터미널에서 npm test) vp_as_user 가 떼어 냄 경로(setsid · 중계)로 간다 — 시험이 PATH 를 가짜 도구 폴더로 바꾸므로
//   setsid 를 못 찾아 126 이 된다. 새 세션에서 돌려 '터미널 없음' 경로를 고정한다(CI 와 같은 조건). setsid 가 없으면 그대로.
const SETSID = ['/usr/bin/setsid', '/bin/setsid'].find((p) => fs.existsSync(p)) || '';
const noTty = (argv) => (SETSID ? [SETSID, '-w', ...argv] : argv);
const ODD_ENV = { 'BASH_FUNC_which%%': '() { echo hi; }', 'A-B': 'root-secret' };   // RHEL root 셸의 which 함수 꼴 · 식별자가 아닌 이름(반증 3회차 T-3)
const TMP = [];
const tmpDir = (base = os.tmpdir()) => { const d = fs.mkdtempSync(path.join(base, 'g2sudo-')); TMP.push(d); return d; };
after(() => { for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });
// 반증 11l N1: 'sh 이름' 은 spawn 의 argv0 가 아니라 sh 라는 이름의 링크로 띄운다(noTty 의 setsid 가 argv0 를 가져가 bash 가 POSIX 로 뜨지 않았다 — 재현).
//   모드마다 POSIX 가 실제로 켜졌는지 셸 안에서 확인한다(POSIX_PROBE → posix=0 · 1).
const SH_LINK = (() => { const d = tmpDir(); const l = path.join(d, 'sh'); fs.symlinkSync('/bin/bash', l); return l; })();
const POSIX_MODES = [['일반', '/bin/bash', [], {}, 0], ['--posix', '/bin/bash', ['--posix'], {}, 1], ['POSIXLY_CORRECT', '/bin/bash', [], { POSIXLY_CORRECT: '1' }, 1], ['sh 이름', SH_LINK, [], {}, 1]];
const POSIX_PROBE = 'if [[ -o posix ]]; then echo posix=1; else echo posix=0; fi\n';

const KEY_A = 'G2fu-key-alpha-' + 'a'.repeat(24);
const KEY_CTRL = 'G2fu-control-key-' + 'c'.repeat(22);
const fpOf = (k) => crypto.createHash('sha256').update(k).digest('hex').slice(0, 12);
const CHILD_ENV_DROP = ['CENTRAL_URL', 'CENTRAL_TOKEN', 'AUTH_SECRET', 'SECRETS_KEY', 'SECRETS_KEY_LOST', 'DEFAULT_ADMIN_PASSWORD', 'LOGIN_POLICY_USERS', 'SETTINGS_OWNERS', 'OTP_ROLE_ENFORCE', 'NODE_TEST_CONTEXT', 'HAPROXY_DATAPLANE_PASS', 'PROXY_SSH_PASS'];

/* ══ [6] 셸 래퍼 — 권한 내림이 마스터 키를 sudo 기록에 남기지 않는다 ══════════════════════════════════════════════════ */

/** 셸 원문 → { code: 주석을 뺀 원문, bare: 주석 · 따옴표 안 글자를 뺀 원문, open: 끝의 따옴표 상태(null 이어야 균형) }. 개행은 남긴다. */
export function shScan(src) {
  const s = String(src); let code = '', bare = ''; let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") { code += ch; if (ch === "'") { q = null; bare += ch; } else if (ch === '\n') bare += '\n'; continue; }
    if (q === '"') {
      if (ch === '\\' && i + 1 < s.length) { code += ch + s[i + 1]; if (s[i + 1] === '\n') bare += '\n'; i++; continue; }
      code += ch; if (ch === '"') { q = null; bare += ch; } else if (ch === '\n') bare += '\n'; continue;
    }
    if (ch === '\\' && i + 1 < s.length) { code += ch + s[i + 1]; bare += ch + s[i + 1]; i++; continue; }
    if (ch === "'" || ch === '"') { q = ch; code += ch; bare += ch; continue; }
    if (ch === '#' && (i === 0 || /[\s;|&()]/.test(s[i - 1]))) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; continue; }
    code += ch; bare += ch;
  }
  return { code, bare, open: q };
}
const isShellScript = (p) => {
  try { const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(80); const n = fs.readSync(fd, b, 0, 80, 0); fs.closeSync(fd); return /^#!\S*\/(env\s+)?(ba|da|k|z)?sh\b/.test(b.subarray(0, n).toString('utf8')); } catch { return false; }
};
function shellFiles() {
  const out = [];
  for (const n of fs.readdirSync(REPO)) if (n.endsWith('.sh')) out.push(path.join(REPO, n));
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.isFile() && (e.name.endsWith('.sh') || isShellScript(p))) out.push(p);
    }
  };
  for (const d of ['packaging', 'scripts', 'pyportal', 'uagmon', 'horizon-uag-monitor', 'server', 'web']) if (fs.existsSync(path.join(REPO, d))) walk(path.join(REPO, d));
  return out;
}
function jsFiles(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (e.name.endsWith('.js')) out.push(p); } };
  walk(dir);
  return out;
}
const CMD = String.raw`(?:^|[\s;|&(\x60])`;
const PRESERVE_KEY_RE = /--preserve-env=[^\s;|&)'"]*\bSECRETS_KEY\b/;   // sudo 가 ENV= 로 기록하는 꼴(목록에 키)
const SUDO_RE = new RegExp(`${CMD}sudo(?:\\s|$)`);
const KEY_ASSIGN_RE = /\bSECRETS_KEY=/;
const ENV_KEY_RE = new RegExp(`${CMD}env\\s[^\\n]*\\bSECRETS_KEY=`);     // 명령줄(/proc/<pid>/cmdline)에 키

test('G1 소스 스윕 — 셸 · 패키징 스크립트에 sudo 로 키를 넘기는 꼴(--preserve-env=…SECRETS_KEY · sudo … SECRETS_KEY=)과 명령줄 키(env … SECRETS_KEY=)가 없다 · 앱 트리 래퍼는 sudo 를 부르지 않고 vp_as_user 로 내린다', () => {
  const files = shellFiles();
  assert.ok(files.length >= 10, `훑을 셸 파일 ${files.length}개`);
  for (const w of WRAPPERS) assert.ok(files.includes(path.join(REPO, w)), `${w} 가 스윕 대상`);
  assert.ok(files.includes(LIB), 'release-verify-lib.sh 가 스윕 대상');
  const bad = [];
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    const { code, bare, open } = shScan(t);
    assert.equal(open, null, `${path.relative(REPO, f)}: 따옴표 균형(주석 제거기 전제)`);
    const lines = code.replace(/\\\r?\n/g, ' ').split('\n');
    lines.forEach((l, i) => {
      const at = `${path.relative(REPO, f)}:${i + 1}`;
      if (PRESERVE_KEY_RE.test(l)) bad.push(`${at} --preserve-env 목록에 SECRETS_KEY(sudo 기록 ENV= 에 평문): ${l.trim().slice(0, 140)}`);
      if (SUDO_RE.test(l) && KEY_ASSIGN_RE.test(l)) bad.push(`${at} sudo 줄에 SECRETS_KEY=(sudo 기록에 평문): ${l.trim().slice(0, 140)}`);
      if (ENV_KEY_RE.test(l)) bad.push(`${at} env … SECRETS_KEY=(명령줄에 키): ${l.trim().slice(0, 140)}`);
    });
    if (WRAPPERS.includes(path.basename(f)) && path.dirname(f) === REPO) {
      const bl = bare.split('\n');
      bl.forEach((l, i) => { if (SUDO_RE.test(l)) bad.push(`${path.relative(REPO, f)}:${i + 1} 앱 트리 래퍼가 sudo 를 부른다(따옴표 밖): ${lines[i]?.trim().slice(0, 140)}`); });
      assert.match(code, /\n\s*vp_env_scrub \|\| exit 126\s*\n/, `${f}: 권한을 내리기 전에 root 셸 export 를 정리하고, 정리하지 못하면 멈춘다(실패 닫힘)`);
      assert.match(code, /vp_as_user "\$RUN_USER" env CONFIG_DIR="\$CONFIG_DIR" /, `${f}: root 분기는 vp_as_user 로 내린다`);
    }
  }
  // JS(서버) — 셸 명령을 글자로 만드는 곳에도 --preserve-env 키 목록이 없다
  for (const f of jsFiles(SRC)) {
    const t = stripComments(fs.readFileSync(f, 'utf8'));
    if (PRESERVE_KEY_RE.test(t)) bad.push(`${path.relative(REPO, f)} --preserve-env 목록에 SECRETS_KEY`);
  }
  assert.deepEqual(bad, [], bad.join('\n'));
});

test('G1b 스윕 규칙 자체 — 지적 [6] 의 원문(수정 전 두 줄) · 변형을 잡고, 주석 · 안내 문구는 잡지 않는다', () => {
  const hit = (src) => {
    const { code } = shScan(src);
    return code.replace(/\\\r?\n/g, ' ').split('\n').some((l) => PRESERVE_KEY_RE.test(l) || (SUDO_RE.test(l) && KEY_ASSIGN_RE.test(l)) || ENV_KEY_RE.test(l));
  };
  assert.equal(hit('  KEEP_ENV=(); if [[ -n "${SECRETS_KEY:-}" ]]; then KEEP_ENV=(--preserve-env=SECRETS_KEY); fi\n'), true, '수정 전 otp-enroll.sh:98');
  assert.equal(hit('sudo -u "$U" --preserve-env=PATH,SECRETS_KEY env X=1 node t.js\n'), true, '목록 안의 키');
  assert.equal(hit('sudo -u "$U" SECRETS_KEY="$K" node t.js\n'), true, 'sudo 의 VAR=값 인자');
  assert.equal(hit('sudo -u "$U" \\\n  env SECRETS_KEY="$K" node t.js\n'), true, '줄 이음');
  assert.equal(hit('exec env SECRETS_KEY="$K" node t.js\n'), true, '명령줄 env 인자');
  assert.equal(hit('# sudo -u x --preserve-env=SECRETS_KEY 는 금지\nexport SECRETS_KEY="$K"\n'), false, '주석 · export 는 아니다');
  assert.equal(hit('echo "sudo vmware-portal-otp 로 실행하세요"\nexport SECRETS_KEY="$VP_SKEY"\n'), false, '안내 문구');
  assert.equal(shScan('a="x # y" # z\nb=${#c}\n').code, 'a="x # y" \nb=${#c}\n', '따옴표 안 # · ${#…} 는 주석이 아니다');
});

const fnOf = (file, name) => {
  const s = fs.readFileSync(file, 'utf8'); const i = s.indexOf(`\n${name}() {\n`);
  if (i < 0) return null;
  const j = s.indexOf('\n}\n', i + 1);
  return j < 0 ? null : s.slice(i + 1, j + 3);
};
/** 실행 시험에 싣는 vp_as_user — 도우미 여섯 + 본체(없는 것이 있으면 null). */
const asUserFns = (file) => { const fs6 = [...AS_USER_HELPERS, 'vp_as_user'].map((n) => fnOf(file, n)); return fs6.every(Boolean) ? fs6.join('') : null; };
const bashRun = (script, args = [], opts = {}) => spawnSync('bash', ['-c', script, '_', ...args], { encoding: 'utf8', timeout: 120_000, ...opts });
// 반증 2회차 R-4: 정리 함수는 bash -p 에서만 돈다(래퍼 셋은 #!/bin/bash -p) — 정리 시험은 -p 로 부른다.
const bashRunP = (script, args = [], opts = {}) => spawnSync('/bin/bash', ['-p', '-c', script, '_', ...args], { encoding: 'utf8', timeout: 120_000, ...opts });

test('G2 사본 — vp_as_user 는 라이브러리 · 두 래퍼가 글자 그대로 같다 · vp_env_scrub 은 두 래퍼가 같고 허용 목록(PATH · TERM · LANG · LC_* · TZ · SECRETS_KEY · SUDO_USER)만 남긴다(셸 변수는 남김 · readonly 에도 멈추지 않음 · 지역 변수 이름과 겹치는 export 도 · compgen 없음은 실패 · umask 는 022 와 합침)', () => {
  const lib = fnOf(LIB, 'vp_as_user');
  assert.ok(lib, 'release-verify-lib.sh 에 vp_as_user');
  for (const w of WRAPPERS) assert.equal(fnOf(path.join(REPO, w), 'vp_as_user'), lib, `${w}: vp_as_user 사본이 라이브러리와 같다`);
  for (const h of AS_USER_HELPERS) {   // v3.84.0 병합: 도우미도 글자 그대로(한쪽만 고치면 래퍼의 권한 내림이 라이브러리와 달라진다)
    const lh = fnOf(LIB, h); assert.ok(lh, `release-verify-lib.sh 에 ${h}`);
    for (const w of WRAPPERS) assert.equal(fnOf(path.join(REPO, w), h), lh, `${w}: ${h} 사본이 라이브러리와 같다`);
  }
  const scrub = fnOf(LIB, 'vp_env_scrub');
  assert.ok(scrub, 'release-verify-lib.sh 에 vp_env_scrub(root 소유 실행 래퍼가 싣는 사본 — 반증 2회차)');
  for (const w of WRAPPERS) assert.equal(fnOf(path.join(REPO, w), 'vp_env_scrub'), scrub, `${w}: vp_env_scrub 사본이 라이브러리와 같다`);
  // 반증 N-3: 정리 함수의 지역 변수와 같은 이름(n · _d · _f)의 export 도 뗀다 · S-1: sudo 호출자(SUDO_USER)는 남긴다(감사 줄 '(sudo:<이름>)')
  //   반증 6회차 W-2(재현): 옛 이름(n · _d · _f)은 지금 지역 변수가 아니다 — 지금 이름(__vp_scrub_*)과 IFS 의 export 는 지역 변수에 가려 사후 확인이 1 로 막았다(실패 닫힘 · 4회차 판은 샜다).
  //   지역 변수를 만들기 전에 떼므로 정리되고 0 이어야 한다.
  const r = bashRunP(`set -euo pipefail\n${scrub}\nexport ROOT_ONLY=1 SECRETS_KEY=k-123 LANG=C.UTF-8 LC_ALL=C TZ=UTC NODE_OPTIONS=--inspect AUTH_SECRET=zz SUDO_USER=alice n=root-secret _d=x1 _f=x2 __vp_scrub_n=s-n __vp_scrub_f=s-f __vp_scrub_l=s-l __vp_scrub_r=s-r IFS\nxfn() { :; }; export -f xfn\ndeclare -rx RO_X=1\nvp_env_scrub\nenv | cut -d= -f1 | sort | tr '\\n' ' '\necho "|shell:\${ROOT_ONLY}|fn:$(declare -Fx | wc -l)"`);
  assert.equal(r.status, 0, r.stderr);
  const names = r.stdout.split('|')[0].trim().split(/\s+/);
  for (const k of ['SECRETS_KEY', 'PATH', 'LANG', 'LC_ALL', 'TZ', 'SUDO_USER']) assert.ok(names.includes(k), `${k} 는 남긴다: ${names}`);
  for (const k of ['ROOT_ONLY', 'NODE_OPTIONS', 'AUTH_SECRET', 'HOME', 'n', '_d', '_f', '__vp_scrub_n', '__vp_scrub_f', '__vp_scrub_l', '__vp_scrub_r', 'IFS']) assert.equal(names.includes(k), false, `${k} 는 넘기지 않는다: ${names}`);
  assert.match(r.stdout, /\|shell:1\|/, '셸 변수 자체는 지우지 않는다(export 표시만 뗀다)');
  assert.match(r.stdout, /\|fn:0\s*$/, '내보낸 함수도 뗀다');
  // 반증 N-2: compgen 이 없는 bash(progcomp 없이 빌드)에서는 정리할 수 없다 — 조용히 통과하지 않고 실패로 끝낸다(래퍼는 `|| exit 126`)
  const nc = bashRunP(`${scrub}\nexport AUTH_SECRET=zz\nenable -n compgen\nvp_env_scrub; echo "rc=$?"\nenv | grep -c '^AUTH_SECRET=' || true`);
  assert.match(nc.stdout, /rc=1\b/, `compgen 없음 → 실패: ${nc.stdout}${nc.stderr}`);
  assert.match(nc.stderr, /compgen/, '사유를 밝힌다');
  // 반증 N-1: sudo 는 umask 를 022 와 합쳤다(대상 계정 파일이 root 셸의 느슨한 umask 로 생기지 않게) — 같은 몫을 정리 함수가 한다(더 엄격한 umask 는 그대로)
  for (const [u, want] of [['0000', '0022'], ['0002', '0022'], ['0077', '0077'], ['0027', '0027']]) {
    const um = bashRunP(`${scrub}\numask ${u}\nvp_env_scrub\numask`);
    assert.equal(um.stdout.trim(), want, `umask ${u} → ${want}: ${um.stdout}${um.stderr}`);
  }
});

test('G2d 함수 가림(반증 2회차 R-4 — 재현) — 환경의 BASH_FUNC_export%% · umask%% · compgen%% 가 있어도 bash -p 의 정리는 위험 변수를 떼고 umask 를 합친다 · -p 가 아니면 실패로 끝낸다 · 래퍼 셋은 -p 로만 돈다(머리 · 다시 실행 · 실행 래퍼의 bash 호출)', () => {
  const scrub = fnOf(LIB, 'vp_env_scrub');
  assert.ok(scrub);
  const shadow = { 'BASH_FUNC_export%%': '() { :; }', 'BASH_FUNC_umask%%': '() { :; }', 'BASH_FUNC_compgen%%': '() { echo PATH; }', 'BASH_FUNC_declare%%': '() { :; }' };
  const base = { PATH: process.env.PATH, NODE_OPTIONS: '--inspect', LD_PRELOAD: '/nonexistent.so', AUTH_SECRET: 'zz', SECRETS_KEY: 'k-123', ...shadow };
  const body = `${scrub}\numask 0000\nvp_env_scrub; echo "rc=$?"\necho "um=$(umask)"\nenv | cut -d= -f1 | grep -v '^BASH_FUNC_' | sort | tr '\\n' ' '`;
  // -p: 환경의 함수를 가져오지 않는다 → export · umask 는 builtin 그대로 → 떼고 합친다
  const rp = spawnSync('/bin/bash', ['-p', '-c', body], { encoding: 'utf8', env: base, timeout: 30_000 });
  assert.match(rp.stdout, /rc=0\b/, rp.stdout + rp.stderr);
  assert.match(rp.stdout, /um=0022\b/, `umask 합침: ${rp.stdout}`);
  const names = rp.stdout.split('\n').pop().trim().split(/\s+/);
  for (const k of ['NODE_OPTIONS', 'LD_PRELOAD', 'AUTH_SECRET']) assert.equal(names.includes(k), false, `${k} 는 넘기지 않는다: ${names}`);
  assert.ok(names.includes('SECRETS_KEY'), `키는 남긴다: ${names}`);
  // -p 가 아니면(함수를 가져오는 모드): 예전 판은 rc=0 · NODE_OPTIONS 남음 · umask 0000 — 이제 실패로 끝낸다(래퍼는 '|| exit 126')
  const rn = spawnSync('/bin/bash', ['-c', body], { encoding: 'utf8', env: base, timeout: 30_000 });
  assert.match(rn.stdout, /rc=1\b/, `-p 가 아니면 실패: ${rn.stdout}${rn.stderr}`);
  assert.match(rn.stderr, /bash -p 가 아니어서/, '사유를 밝힌다');
  // 래퍼 셋은 -p 로만: 앱 트리 둘은 머리 #!/bin/bash -p + 첫 실행 줄이 -p 다시 실행 · 실행 래퍼 생성기는 머리 · 앱 트리 호출 모두 -p · 내리기 전에 정리
  for (const w of WRAPPERS) {
    const src = fs.readFileSync(path.join(REPO, w), 'utf8');
    assert.equal(src.split('\n')[0], '#!/bin/bash -p', `${w}: 머리`);
    const code = shScan(src).code.split('\n').map((l) => l.trim()).filter(Boolean);
    assert.equal(code[0], 'case "$-" in *p*) ;; *) exec /bin/bash -p -- "$0" "$@" ;; esac', `${w}: 첫 실행 줄(머리 · 주석 다음)이 -p 다시 실행: ${code[0]}`);
    // 'bash <래퍼>' 로 불려도 -p 로 다시 돈다(머리 ~ 다시 실행 줄만 떼어 실제로 실행)
    const dir = tmpDir(); const f = path.join(dir, w);
    const head = src.slice(0, src.indexOf('exec /bin/bash -p -- "$0" "$@" ;; esac') + 'exec /bin/bash -p -- "$0" "$@" ;; esac'.length);
    fs.writeFileSync(f, `${head}\necho "flags=$-"\ntype -t export\n`, { mode: 0o755 });
    const rr = spawnSync('/bin/bash', [f], { encoding: 'utf8', env: { PATH: process.env.PATH, ...shadow }, timeout: 30_000 });
    assert.match(rr.stdout, /flags=\S*p/, `${w}: bash 로 불러도 -p: ${rr.stdout}${rr.stderr}`);
    assert.match(rr.stdout, /\nbuiltin\s*$/, `${w}: 환경의 export 함수를 가져오지 않았다: ${rr.stdout}`);
  }
  const lib = shScan(fs.readFileSync(LIB, 'utf8')).code;
  const gen = lib.slice(lib.indexOf('vp_write_launcher() {'), lib.indexOf('\n}\n', lib.indexOf('vp_write_launcher() {')));
  assert.match(gen, /echo '#!\/bin\/bash -p'/, '실행 래퍼 머리 -p');
  assert.doesNotMatch(gen, /\/bin\/bash "\$APP_TOOL"/, '앱 트리 래퍼를 -p 없이 부르지 않는다');
  assert.equal((gen.match(/\/bin\/bash -p "\$APP_TOOL"/g) || []).length, 4, '앱 트리 호출 넷 모두 -p(root 아님 · root 서비스 · keys import · 그 밖 — v3.84.0 병합으로 keys 하나 더)');
  assert.match(gen, /declare -f [^\n]*\bvp_as_user vp_env_scrub /, '실행 래퍼가 정리 함수를 싣는다');
  // 정리는 서비스 계정으로 내리는 모든 호출(keys import · 그 밖)보다 앞 · cd / 뒤 · 실패 닫힘(v3.84.0 병합: keys 분기도 정리 뒤)
  const scrubAt = gen.indexOf('\nvp_env_scrub || exit 126');
  const asAt = [...gen.matchAll(/\n\s*vp_as_user "\$SERVICE_USER"/g)].map((m) => m.index);
  assert.ok(scrubAt > gen.indexOf('\ncd / '), '정리는 cd / 뒤');
  assert.equal(asAt.length, 2, `vp_as_user 호출 둘(keys import · 그 밖) — ${asAt.length}`);
  for (const a of asAt) assert.ok(scrubAt > 0 && scrubAt < a, '실행 래퍼가 내리기 전에 정리한다(실패 닫힘 — keys 포함)');
  // SECRETS_KEY 는 그 키를 쓰는 도구(otp · users)에만 — keys 도구에는 넘기지 않는다(v3.84.0 병합)
  assert.match(gen, /\nif \[\[ "\$KIND" == otp \|\| "\$KIND" == users \]\]; then\n {2}VP_KNODE=""[\s\S]*?\n {2}if \[\[ \$\{#VP_SKEY\} -ge 16 \]\]; then export SECRETS_KEY="\$VP_SKEY"; fi\n/, 'SECRETS_KEY 는 otp · users 에만');
});

test('G2c vp_as_user 실패 닫힘(반증 S-2) — runuser · setpriv 가 둘 다 없으면 126 · 명령을 실행하지 않는다 · 있으면 그 도구로만 부른다(세 사본 각각 · root 불필요 — CI 에서도 돈다) · PATH 를 내보내지 않은 셸에서도(v3.84.0 CI rc=127)', () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  const dir = tmpDir();
  const none = path.join(dir, 'none'); const ru = path.join(dir, 'ru'); const sp = path.join(dir, 'sp');
  for (const d of [none, ru, sp]) fs.mkdirSync(d);
  const rec = path.join(dir, 'rec.txt');
  for (const [d, name] of [[ru, 'runuser'], [sp, 'setpriv']]) {
    fs.writeFileSync(path.join(d, name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "$REC"\n`); fs.chmodSync(path.join(d, name), 0o755);
  }
  const idBin = spawnSync('sh', ['-c', 'command -v id'], { encoding: 'utf8' }).stdout.trim();
  assert.ok(idBin, 'id 명령');
  fs.symlinkSync(idBin, path.join(sp, 'id'));   // setpriv 갈래는 id 로 uid · gid 를 구한다
  const sp2 = path.join(dir, 'sp2'); fs.mkdirSync(sp2);   // 반증 11l S1: 둘째 setpriv(앞에 두면 이것을 써야 한다)
  fs.writeFileSync(path.join(sp2, 'setpriv'), `#!/bin/bash\nprintf '%s\\n' "setpriv2 $*" >> "$REC"\n`); fs.chmodSync(path.join(sp2, 'setpriv'), 0o755);
  // v3.84.0 CI 실측(rc=127 · env: 'runuser': No such file or directory): 환경에 PATH 없이 시작한 bash 는 PATH="$1" 을 내보내지 않는다 — 예전 판은 type -P(셸 PATH)로
  //   확인하고 /usr/bin/env 가 기본 경로로 다시 찾아 실패했다. 로컬은 node 의 표준 입력이 소켓이라 bash 가 ~/.bashrc 를 읽고(원격 셸 판정) 그 안의 프로필이
  //   PATH 를 내보내 가려졌다 — --norc · 표준 입력 /dev/null 로 CI 와 같게 하고, 내보내지 않았음을 직접 확인한다(exported=0). export 한 경우도 함께 본다.
  const run = (fn, binDir, mark, exp = '') => { const [c, ...a] = noTty(['/bin/bash', '--norc', '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\n${exp}PATH="$1"\ncase "$(/usr/bin/env)" in PATH=*|*$'\\n'PATH=*) echo exported=1 ;; *) echo exported=0 ;; esac\nvp_as_user root mark x 'y z'\necho "rc=$?"`, '_', binDir]);
    return spawnSync(c, a, { encoding: 'utf8', timeout: 30_000, env: { MARK: mark, REC: rec }, stdio: ['ignore', 'pipe', 'pipe'] }); };
  for (const [label, file] of copies) {
    const fn = asUserFns(file);
    assert.ok(fn, `${label}: vp_as_user`);
    const mark = path.join(dir, `mark-${label}`);
    fs.writeFileSync(rec, '');
    const r0 = run(fn, none, mark);
    assert.match(r0.stdout, /rc=126\b/, `${label}: 둘 다 없으면 126 — ${r0.stdout}${r0.stderr}`);
    assert.equal(fs.existsSync(mark), false, `${label}: 둘 다 없으면 명령을 실행하지 않는다(root 로 앱 트리를 돌리지 않는다)`);
    assert.doesNotMatch(r0.stdout, /\bran\b/, `${label}: 명령 미실행`);
    assert.match(r0.stderr, /runuser·setpriv 가 없어/, `${label}: 사유를 밝힌다`);
    for (const exp of ['', 'export ']) {
      fs.writeFileSync(rec, '');
      const r1 = run(fn, ru, mark, exp);
      assert.match(r1.stdout, exp ? /exported=1\b/ : /exported=0\b/, `${label}: 시험 조건 — PATH ${exp ? '내보냄' : '내보내지 않음'}: ${r1.stdout}`);
      assert.match(r1.stdout, /rc=0\b/, `${label} ${exp || '내보내지 않음'}: ${r1.stdout}${r1.stderr}`);
      const r2 = run(fn, sp, mark, exp);
      assert.match(r2.stdout, /rc=0\b/, `${label} ${exp || '내보내지 않음'}: ${r2.stdout}${r2.stderr}`);
      assert.equal(fs.existsSync(mark), false, `${label}: 명령은 도구가 부른다(셸이 직접 돌리지 않는다)`);
      assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), ['runuser -u root -- mark x y z', 'setpriv --reuid=0 --regid=0 --init-groups -- mark x y z'], `${label}: 부르는 꼴`);
    }
    // 확인한 파일만 부른다: 상대 PATH 항목('.')으로만 찾을 수 있으면 쓰지 않는다(없음과 같이 126 · 미실행)
    { const [c, ...a] = noTty(['/bin/bash', '--norc', '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\ncd "$1" && PATH=.\nvp_as_user root mark x\necho "rc=$?"`, '_', ru]);
      const rr = spawnSync(c, a, { encoding: 'utf8', timeout: 30_000, env: { MARK: mark, REC: rec }, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.match(rr.stdout, /rc=126\b/, `${label}: 상대 경로로 찾은 runuser 는 쓰지 않는다 — ${rr.stdout}${rr.stderr}`);
      assert.equal(fs.existsSync(mark), false, `${label}: 상대 경로 — 명령 미실행`); }
    // 반증 11j P1(재현): 빈 값 · 해제 PATH 는 bash 가 현재 폴더에서 찾아 '절대 경로' 로 돌려준다 — 찾지 않은 것으로(126 · 미실행 · 가짜 runuser 미호출)
    for (const setPath of ['PATH=', 'unset PATH']) {
      fs.writeFileSync(rec, '');
      const [c, ...a] = noTty(['/bin/bash', '--norc', '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\ncd "$1" && ${setPath}\nvp_as_user root mark x\necho "rc=$?"`, '_', ru]);
      const rr = spawnSync(c, a, { encoding: 'utf8', timeout: 30_000, env: { MARK: mark, REC: rec }, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.match(rr.stdout, /rc=126\b/, `${label} ${setPath}: 현재 폴더에서 찾은 runuser 는 쓰지 않는다 — ${rr.stdout}${rr.stderr}`);
      assert.equal(fs.readFileSync(rec, 'utf8'), '', `${label} ${setPath}: 가짜 runuser 미호출`);
      assert.equal(fs.existsSync(mark), false, `${label} ${setPath}: 명령 미실행`);
    }
    // 반증 11k Q1(재현): POSIX 모드(bash --posix · POSIXLY_CORRECT · sh 이름)의 type -P 는 상대 결과를 현재 폴더 기준 절대 경로로 돌려줬다 —
    //   PATH='<setpriv 폴더>:.' · 현재 폴더에 가짜 runuser 면 예전 판은 그 runuser 를 root 로 불렀다. 이제 절대 항목만 훑어 setpriv 로 내린다(세 모드 모두).
    for (const [mode, bin, extra, env0, px] of POSIX_MODES) {
      fs.writeFileSync(rec, '');
      const [c, ...a] = noTty([bin, '--norc', ...extra, '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\n${POSIX_PROBE}PATH="$1:."\nvp_as_user root mark x\necho "rc=$?"`, '_', sp]);
      const rr = spawnSync(c, a, { encoding: 'utf8', timeout: 30_000, cwd: ru, env: { MARK: mark, REC: rec, ...env0 }, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.match(rr.stdout, new RegExp(`posix=${px}\\b`), `${label} ${mode}: 시험 조건 — POSIX ${px ? '켜짐' : '꺼짐'}: ${rr.stdout}`);
      assert.match(rr.stdout, /rc=0\b/, `${label} ${mode}: ${rr.stdout}${rr.stderr}`);
      assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), ['setpriv --reuid=0 --regid=0 --init-groups -- mark x'], `${label} ${mode}: 현재 폴더의 runuser 가 아니라 절대 항목의 setpriv`);
      // 반증 11l S1: 앞에서부터 첫 일치 — setpriv 가 두 절대 항목에 있으면 앞쪽(sp2 가 앞이면 sp2)
      fs.writeFileSync(rec, '');
      const [c3, ...a3] = noTty([bin, '--norc', ...extra, '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\nPATH="$1:$2"\nvp_as_user root mark x\necho "rc=$?"`, '_', sp2, sp]);
      const r3 = spawnSync(c3, a3, { encoding: 'utf8', timeout: 30_000, cwd: ru, env: { MARK: mark, REC: rec, ...env0 }, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.match(r3.stdout, /rc=0\b/, `${label} ${mode} 첫 일치: ${r3.stdout}${r3.stderr}`);
      assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), ['setpriv2 --reuid=0 --regid=0 --init-groups -- mark x'], `${label} ${mode}: 앞쪽 항목(sp2)의 setpriv`);
      for (const setPath of ['PATH=', 'unset PATH', 'PATH=.', 'PATH=:', "PATH=' '"]) {
        fs.writeFileSync(rec, '');
        const [c2, ...a2] = noTty([bin, '--norc', ...extra, '-c', `${fn}\nmark() { : > "$MARK"; echo ran; }\n${setPath}\nvp_as_user root mark x\necho "rc=$?"`]);
        const r2 = spawnSync(c2, a2, { encoding: 'utf8', timeout: 30_000, cwd: ru, env: { MARK: mark, REC: rec, ...env0 }, stdio: ['ignore', 'pipe', 'pipe'] });
        assert.match(r2.stdout, /rc=126\b/, `${label} ${mode} ${setPath}: ${r2.stdout}${r2.stderr}`);
        assert.equal(fs.readFileSync(rec, 'utf8'), '', `${label} ${mode} ${setPath}: 가짜 runuser 미호출`);
      }
    }
    assert.equal(fs.existsSync(mark), false, `${label}: 명령은 도구가 부른다`);
    // 소스: 맨 이름으로 부르지 않는다(찾기는 vp_abs_tool 하나 · 도움말 · pdeathsig · 내리기 모두 절대 경로 변수)
    const body = fnOf(file, 'vp_as_user');
    const code = shScan(body).code;
    assert.doesNotMatch(code, /(^|[\s(;&|])(runuser|setpriv) (-u|--)/m, `${label}: runuser · setpriv 를 맨 이름으로 실행하지 않는다`);
    assert.match(code, /\n\s*vpru="\$\(vp_abs_tool runuser\)" \|\| vpru=""\n\s*vpsp="\$\(vp_abs_tool setpriv\)" \|\| vpsp=""\n/, `${label}: 찾기는 vp_abs_tool 하나`);
    assert.doesNotMatch(code, /type -P|command -v (runuser|setpriv)|hash -t/, `${label}: type -P · command -v 로 찾지 않는다(POSIX 모드 · 빈 PATH 에서 현재 폴더)`);
  }
});

test('G2j vp_safe_read 권한 내린 읽기(반증 11j P2 — 재현) — 셸이 확인한 setpriv · runuser 를 절대 경로로 넘긴다: PATH 를 내보내지 않은 셸에서 timeout 이 기본 경로의 다른 파일(/usr/bin/setpriv)을 부르거나 127 이던 것 · 내보낸 경우도 같은 꼴(root 불필요 — id 는 함수로 0)', () => {
  const dir = tmpDir();
  const sp = path.join(dir, 'sp'); const ru = path.join(dir, 'ru');
  for (const d of [sp, ru]) fs.mkdirSync(d);
  const rec = path.join(dir, 'rec.txt'); const f = path.join(dir, 'portal.env'); fs.writeFileSync(f, 'A=1\n');
  fs.writeFileSync(path.join(sp, 'setpriv'), `#!/bin/bash\nprintf '%s\\n' "setpriv \${*:1:7}" >> "$REC"\nprintf '0 644\\nA=1\\n'\n`);
  fs.writeFileSync(path.join(ru, 'runuser'), `#!/bin/bash\nprintf '%s\\n' "runuser \${*:1:6}" >> "$REC"\nprintf '0 644\\nA=1\\n'\n`);
  for (const d of [sp, ru]) fs.chmodSync(path.join(d, d === sp ? 'setpriv' : 'runuser'), 0o755);
  const need = ['timeout', 'stat'].concat(['getent', 'cut']);
  for (const n of need) { const b = spawnSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' }).stdout.trim(); assert.ok(b, n); for (const d of [sp, ru]) fs.symlinkSync(b, path.join(d, n)); }
  const fn = ['vp_abs_tool', 'vp_safe_read'].map((n) => fnOf(LIB, n)).join(''); assert.ok(fnOf(LIB, 'vp_abs_tool') && fnOf(LIB, 'vp_safe_read'), 'vp_abs_tool · vp_safe_read');
  const run = (binDir, as, exp) => spawnSync('/bin/bash', ['--norc', '-c', `${fn}\nid() { echo 0; }\n${exp}PATH="$1"\ncase "$(/usr/bin/env)" in PATH=*|*$'\\n'PATH=*) echo exported=1 ;; *) echo exported=0 ;; esac\nout="$(vp_safe_read "$2" "" "$3")"; echo "rc=$?"; printf '%s\\n' "$out"`, '_', binDir, f, as],
    { encoding: 'utf8', timeout: 30_000, env: { REC: rec }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const exp of ['', 'export ']) {
    fs.writeFileSync(rec, '');
    const a = run(sp, '65534:65534', exp);
    assert.match(a.stdout, exp ? /exported=1\b/ : /exported=0\b/, `시험 조건: ${a.stdout}`);
    assert.match(a.stdout, /rc=0\b/, `setpriv 갈래 ${exp || '내보내지 않음'}: ${a.stdout}${a.stderr}`);
    assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), [`setpriv --reuid=65534 --regid=65534 --clear-groups -- /usr/bin/env -i PATH=${sp}`], `확인한 setpriv 를 불렀다(기본 경로의 다른 파일이 아니다) ${exp || '내보내지 않음'}`);
    fs.writeFileSync(rec, '');
    const b = run(ru, '0:0', exp);
    assert.match(b.stdout, /rc=0\b/, `runuser 갈래 ${exp || '내보내지 않음'}: ${b.stdout}${b.stderr}`);
    assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), [`runuser -u root -- /usr/bin/env -i PATH=${ru}`], `확인한 runuser 를 불렀다 ${exp || '내보내지 않음'}`);
  }
  // 반증 11k Q1(재현): POSIX 모드 · 상대 PATH — 현재 폴더(sp)의 가짜 setpriv 가 아니라 절대 항목(ru)의 runuser 로 내린다(세 모드)
  for (const [mode, bin, extra, env0, px] of POSIX_MODES) {
    fs.writeFileSync(rec, '');
    const r = spawnSync(bin, ['--norc', ...extra, '-c', `${fn}\nid() { echo 0; }\n${POSIX_PROBE}PATH="$1:."\nout="$(vp_safe_read "$2" "" "$3")"; echo "rc=$?"`, '_', ru, f, '0:0'],
      { encoding: 'utf8', timeout: 30_000, cwd: sp, env: { REC: rec, ...env0 }, stdio: ['ignore', 'pipe', 'pipe'] });
    assert.match(r.stdout, new RegExp(`posix=${px}\\b`), `${mode}: 시험 조건 — POSIX ${px ? '켜짐' : '꺼짐'}: ${r.stdout}`);
    assert.match(r.stdout, /rc=0\b/, `${mode}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(fs.readFileSync(rec, 'utf8').trim().split('\n'), [`runuser -u root -- /usr/bin/env -i PATH=${ru}:.`], `${mode}: 현재 폴더의 setpriv 가 아니라 절대 항목의 runuser`);
  }
  const code = shScan(fnOf(LIB, 'vp_safe_read')).code;
  assert.doesNotMatch(code, /pre=\((setpriv|runuser) /, '맨 이름을 timeout 에 넘기지 않는다');
  assert.match(code, /if vpd="\$\(vp_abs_tool setpriv\)"; then pre=\("\$vpd" /, 'setpriv 갈래는 vp_abs_tool');
  assert.match(code, /elif vpd="\$\(vp_abs_tool runuser\)" && u=/, 'runuser 갈래는 vp_abs_tool');
  assert.doesNotMatch(code, /type -P|command -v (runuser|setpriv)/, 'type -P · command -v 로 찾지 않는다');
  // 설치본 도구로 하는 서명 확인(_vp_verify_run)의 권한 내림도 같은 판정 하나
  const lib = shScan(fs.readFileSync(LIB, 'utf8')).code;
  const vr = lib.slice(lib.indexOf('_vp_verify_run() {'), lib.indexOf('\n  }\n', lib.indexOf('_vp_verify_run() {')));
  assert.match(vr, /if vpd="\$\(vp_abs_tool setpriv\)"; then drop=\("\$vpd" /, '_vp_verify_run setpriv');
  assert.match(vr, /elif vpd="\$\(vp_abs_tool runuser\)" && getent/, '_vp_verify_run runuser');
  assert.doesNotMatch(vr, /command -v (runuser|setpriv)|type -P/, '_vp_verify_run 은 command -v 로 찾지 않는다');
});

test('G2k vp_abs_tool(반증 11k Q1 — 도구 찾기 판정 하나) — PATH 의 절대 항목만 앞에서부터 · 실행 가능한 일반 파일만 · 상대 · 빈 · 해제 PATH 와 POSIX 모드에서도 현재 폴더를 보지 않는다 · 이름에 / 금지 · 세 사본 같은 글자(G2 사본)', () => {
  const dir = tmpDir();
  const A = path.join(dir, 'a'); const A2 = path.join(dir, 'a2'); const B = path.join(dir, 'b'); const C = path.join(dir, 'c'); const D = path.join(dir, 'd');
  for (const d of [A, A2, B, C, D]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(A, 'tool'), '#!/bin/sh\n', { mode: 0o755 });
  fs.writeFileSync(path.join(A2, 'tool'), '#!/bin/sh\n', { mode: 0o755 });  // 반증 11l S1: 둘째 실행 파일 — 앞쪽 항목이 이긴다
  fs.writeFileSync(path.join(B, 'tool'), '#!/bin/sh\n', { mode: 0o644 });   // 실행 권한 없음
  fs.mkdirSync(path.join(C, 'tool'));                                       // 폴더
  fs.writeFileSync(path.join(D, 'tool'), '#!/bin/sh\n', { mode: 0o755 });   // 상대 항목 'd'
  fs.writeFileSync(path.join(dir, 'tool'), '#!/bin/sh\n', { mode: 0o755 }); // 반증 11l N2: 현재 폴더(cwd)에도 실행 파일 — 빈 · '.' · ':' 사례가 실제로 가르게
  const fn = fnOf(LIB, 'vp_abs_tool'); assert.ok(fn);
  const cases = [
    [`PATH=${A}`, 'tool', `${A}/tool`], [`PATH=${B}:${C}:${A}`, 'tool', `${A}/tool`], [`PATH=${B}:.:${A}`, 'tool', `${A}/tool`],
    [`PATH=${A}:${A2}`, 'tool', `${A}/tool`], [`PATH=${A2}:${A}`, 'tool', `${A2}/tool`],   // 앞에서부터 첫 일치(반증 11l S1)
    [`PATH=${A}/`, 'tool', `${A}//tool`], ['PATH=', 'tool', ''], ['unset PATH', 'tool', ''], ['PATH=.', 'tool', ''], ['PATH=:', 'tool', ''], ['PATH=::', 'tool', ''],
    ["PATH=' '", 'tool', ''], ['PATH=d', 'tool', ''], ['PATH=./', 'tool', ''], [`PATH=${B}:${C}`, 'tool', ''],
    [`PATH=${A}`, '../a/tool', ''], [`PATH=${A}`, '', ''], [`PATH=${A}`, 'a/tool', ''],
    [`PATH=$'/nonexistent\\n'${A}`, 'tool', ''],   // 줄바꿈 뒤 항목은 보지 않는다(적게 찾는 쪽)
  ];
  for (const [mode, bin, extra, env0, px] of POSIX_MODES) {
    for (const [setPath, name, want] of cases) {
      const r = spawnSync(bin, ['--norc', ...extra, '-c', `${fn}\n${POSIX_PROBE}${setPath}\nout="$(vp_abs_tool "$1")"; echo "rc=$? out=[$out]"`, '_', name],
        { encoding: 'utf8', timeout: 30_000, cwd: dir, env: { ...env0 }, stdio: ['ignore', 'pipe', 'pipe'] });
      assert.equal(r.stdout.trim(), `posix=${px}\n${want ? `rc=0 out=[${want}]` : 'rc=1 out=[]'}`, `${mode} ${setPath} '${name}': ${r.stdout}${r.stderr}`);
    }
  }
});

test('G2e vp_as_user 가 넘기는 환경(반증 3회차 T-3 — 재현) — 이 셸이 내보내는 변수만: bash 가 모르는 환경 글자(식별자가 아닌 이름 · -p 가 가져오지 않은 함수 글자)는 이름만 env -u 로 떼고 값(키)은 명령줄에 싣지 않는다 · 확인할 수 없으면 126 · 세 사본 각각(root 불필요)', () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  const dir = tmpDir();
  const ru = path.join(dir, 'ru'); const sp = path.join(dir, 'sp');
  for (const d of [ru, sp]) fs.mkdirSync(d);
  const dump = path.join(dir, 'dump.txt');
  // 가짜 도구: 받은 인자 · 처음 환경의 이름(/proc — 날것 그대로)만 적는다(값은 적지 않는다)
  const fake = `#!/bin/bash -p\n{ printf 'ARGS %s\\n' "$*"; while IFS= read -r -d '' e; do printf 'ENV %s\\n' "\${e%%=*}"; done < /proc/$$/environ; } > "$DUMP"\n`;
  for (const [d, name] of [[ru, 'runuser'], [sp, 'setpriv']]) { fs.writeFileSync(path.join(d, name), fake); fs.chmodSync(path.join(d, name), 0o755); }
  const idBin = spawnSync('sh', ['-c', 'command -v id'], { encoding: 'utf8' }).stdout.trim();
  fs.symlinkSync(idBin, path.join(sp, 'id'));
  const KEYV = 'k-g2e-secret-123';
  const env = { PATH: process.env.PATH, DUMP: dump, SECRETS_KEY: KEYV, ...ODD_ENV, 'BASH_FUNC_export%%': '() { :; }' };
  const run = (fn, binDir, pre = '') => { const [c, ...a] = noTty(['/bin/bash', '-p', '-c', `${fn}\n${pre}\nPATH="$1"\nvp_as_user root /bin/true x 'y z'\necho "rc=$?"`, '_', binDir]); return spawnSync(c, a, { encoding: 'utf8', timeout: 30_000, env }); };
  for (const [label, file] of copies) {
    const fn = fnOf(file, 'vp_as_user');
    assert.ok(fn, `${label}: vp_as_user`);
    const fnx = asUserFns(file);   // 실행에는 도우미까지(v3.84.0 병합)
    assert.ok(fnx, `${label}: vp_as_user 도우미`);
    // 명령줄에는 이름만: 뗄 목록에 넣는 꼴은 '-u 이름' 하나뿐 · env -i(이름=값) 를 쓰지 않는다
    assert.deepEqual(fn.match(/__vp_strip\+=\([^)]*\)/g), ['__vp_strip+=(-u "$__vp_n")'], `${label}: 뗄 목록은 이름만`);
    assert.doesNotMatch(fn, /env -i\b/, `${label}: env -i 이름=값(키가 ps 에 보인다)을 쓰지 않는다`);
    for (const [bin, tool, args] of [[ru, 'runuser', '-u root -- /bin/true x y z'], [sp, 'setpriv', '--reuid=0 --regid=0 --init-groups -- /bin/true x y z']]) {
      fs.rmSync(dump, { force: true });
      const r = run(fnx, bin);
      assert.match(r.stdout, /rc=0\b/, `${label}/${tool}: ${r.stdout}${r.stderr}`);
      const lines = fs.readFileSync(dump, 'utf8').split('\n');
      assert.equal(lines[0], `ARGS ${args}`, `${label}/${tool}: 부르는 꼴`);
      const names = lines.filter((l) => l.startsWith('ENV ')).map((l) => l.slice(4));
      for (const k of ['BASH_FUNC_which%%', 'A-B', 'BASH_FUNC_export%%']) assert.equal(names.includes(k), false, `${label}/${tool}: ${k} 는 떼고 넘긴다 — ${names}`);
      for (const k of ['SECRETS_KEY', 'PATH', 'DUMP']) assert.ok(names.includes(k), `${label}/${tool}: 내보내는 변수 ${k} 는 환경으로 넘긴다 — ${names}`);
      assert.equal(fs.readFileSync(dump, 'utf8').includes(KEYV), false, `${label}/${tool}: 키 값은 인자에 없다`);
    }
    // 확인할 수 없으면(compgen 이 꺼진 bash) 내리지 않는다
    fs.rmSync(dump, { force: true });
    const rc = run(fnx, ru, 'enable -n compgen');
    assert.match(rc.stdout, /rc=126\b/, `${label}: compgen 이 없으면 126 — ${rc.stdout}${rc.stderr}`);
    assert.equal(fs.existsSync(dump), false, `${label}: 도구를 부르지 않는다`);
    assert.match(rc.stderr, /넘길 환경을 확인할 수 없어/, `${label}: 사유`);
    // 반증 6회차 참고 2(재현): 환경 목록 명령 치환만 실패하면(설명자 · 메모리 · 프로세스 수) 빈 목록이라 SECRETS_KEY · SUDO_USER 까지 떼고 0 으로 내렸다 — 끝 표지로 126
    fs.rmSync(dump, { force: true });
    const tr = run(fnx, ru, `lim=$(ulimit -S -n)\nset -T\ntrap 'case "$BASH_COMMAND" in *"compgen -e; echo ."*) ulimit -S -n 3 ;; *) ulimit -S -n "$lim" ;; esac' DEBUG`);
    assert.match(tr.stdout, /rc=126\b/, `${label}: 환경 목록을 못 읽으면 126 — ${tr.stdout}${tr.stderr}`);
    assert.equal(fs.existsSync(dump), false, `${label}: 도구를 부르지 않는다`);
    assert.match(tr.stderr, /환경 목록을 읽지 못해/, `${label}: 사유`);
  }
});

/* ── G2f · G2g: 반증 4회차(U-2 · U-3 · U-4 · U-5 · U-8) ─────────────────────────────────────────────────────── */
const HAS_PY_CTYPES = spawnSync('python3', ['-c', 'import ctypes'], { encoding: 'utf8' }).status === 0;
// 날 환경으로 exec 한다(Node · env 로는 '=' 없는 글자 · 이름 없는 '=값' 을 만들 수 없다) — argv · envp 를 그대로 execve 에
const RAW_EXEC_PY = `import ctypes, json, sys
libc = ctypes.CDLL(None, use_errno=True)
spec = json.load(open(sys.argv[1]))
argv = [a.encode() for a in spec['argv']]
envp = [e.encode() for e in spec['env']]
A = (ctypes.c_char_p * (len(argv) + 1))(*argv, None)
E = (ctypes.c_char_p * (len(envp) + 1))(*envp, None)
libc.execve(argv[0], A, E)
sys.exit(127)
`;
function rawExec(dir, argv, env) {
  const py = path.join(dir, 'rawexec.py'); if (!fs.existsSync(py)) fs.writeFileSync(py, RAW_EXEC_PY);
  const spec = path.join(dir, `spec-${crypto.randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(spec, JSON.stringify({ argv, env }));
  return spawnSync('python3', ['-I', py, spec], { encoding: 'utf8', timeout: 60_000 });
}

test('G2f vp_as_user 날 환경(반증 4회차 U-3 · U-4 · U-5 — 재현) — 줄바꿈이 든 이름은 늘 뗀다(목록 부분 일치로 통과했다) · 이름 없는 \'=값\' · \'=\' 없는 글자는 bash 가 버려 자식에 가지 않고 명령줄에도 싣지 않는다(rc 0 — env -u \'\' 125 없음) · 세 사본(root 불필요)', { skip: HAS_PY_CTYPES ? false : 'python3(ctypes) 가 없어 날 환경을 만들 수 없음' }, () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  const dir = tmpDir();
  const ru = path.join(dir, 'ru'); fs.mkdirSync(ru);
  const dump = path.join(dir, 'dump.txt');
  // 가짜 runuser: 받은 인자와 처음 환경의 글자 전부(%q — 줄바꿈이 보이게)를 적는다
  fs.writeFileSync(path.join(ru, 'runuser'), `#!/bin/bash -p\n{ printf 'ARGS %q\\n' "$*"; while IFS= read -r -d '' e; do printf 'ENV %q\\n' "$e"; done < /proc/$$/environ; } > "$DUMP"\n`);
  fs.chmodSync(path.join(ru, 'runuser'), 0o755);
  const KEYV = 'k-g2f-secret-456';
  const baseEnv = [`PATH=${process.env.PATH}`, `DUMP=${dump}`, `SECRETS_KEY=${KEYV}`];
  // 줄바꿈 이름이 예전 대조(줄로 이은 목록에서 부분 일치)를 통과하려면 이웃한 두 이름이어야 한다 — 이 bash 의 compgen -e 순서에서 고른다
  const lst = rawExec(dir, ['/bin/bash', '-p', '-c', 'compgen -e'], baseEnv);
  const names = String(lst.stdout).split('\n').filter(Boolean);
  assert.ok(names.length >= 2, `시험 전제: 내보낸 변수 둘 이상 — ${lst.stdout}${lst.stderr}`);
  const NL = `${names[0]}\n${names[1]}`;
  const env = [...baseEnv, 'NOEQ_ROOT_SECRET_G2F', '=emptyname-secret-g2f', `${NL}=leak-nl-g2f`];
  for (const [label, file] of copies) {
    const fn = asUserFns(file);   // 도우미까지(v3.84.0 병합)
    assert.ok(fn, `${label}: vp_as_user`);
    fs.rmSync(dump, { force: true });
    const r = rawExec(dir, noTty(['/bin/bash', '-p', '-c', `${fn}\nPATH="$1"\nvp_as_user root /bin/true x\necho "rc=$?"`, '_', ru]), env);
    assert.match(r.stdout, /rc=0\b/, `${label}: ${r.stdout}${r.stderr}`);
    const out = fs.readFileSync(dump, 'utf8');
    const args = out.split('\n')[0];
    assert.ok(args.startsWith('ARGS '), out.slice(0, 200));
    for (const bad of ['leak-nl-g2f', 'NOEQ_ROOT_SECRET_G2F', 'emptyname-secret-g2f']) assert.equal(out.includes(bad), false, `${label}: '${bad}' 가 자식 환경 · 인자에 없다 — ${out.slice(0, 600)}`);
    assert.equal(out.includes(KEYV), true, `${label}: 키는 환경으로 넘긴다(대조)`);
    assert.equal(args.includes(KEYV), false, `${label}: 키 값은 인자에 없다`);
  }
});

test('G2g vp_env_scrub 사후 확인(반증 4회차 U-2 — 재현) — 정리가 듣지 않으면(정리 명령이 가려짐) 남은 변수 · 함수를 다시 읽어 1(서비스 계정으로 내리지 않음) · 정상이면 0 · /dev/fd 리다이렉트를 쓰지 않는다 · 세 사본(root 불필요)', () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  for (const [label, file] of copies) {
    const fn = fnOf(file, 'vp_env_scrub');
    assert.ok(fn, `${label}: vp_env_scrub`);
    assert.doesNotMatch(fn.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /<\s*<\(/, `${label}: 프로세스 치환(/dev/fd)으로 읽지 않는다(주석 줄 제외)`);
    const run = (pre) => spawnSync('/bin/bash', ['-p', '-c', `${fn}\n${pre}\nvp_env_scrub; echo "rc=$?"; echo "left=$(compgen -e | grep -c G2G_)"; echo "fx=$(declare -Fx | grep -c g2g_fn)"`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH, G2G_ROOT_ONLY: 'v' } });
    // 정상 — 허용 목록 밖 변수 · 내보낸 함수를 뗀다
    const ok = run('g2g_fn() { :; }; export -f g2g_fn');
    assert.match(ok.stdout, /rc=0\b[\s\S]*left=0\b[\s\S]*fx=0\b/, `${label}: 정상 정리 — ${ok.stdout}${ok.stderr}`);
    // 정리 명령이 가려지면(export 함수 — 실제로는 /dev 가 없을 때의 리다이렉트 실패 등) 사후 확인이 잡는다
    const v = run('export() { :; }');
    assert.match(v.stdout, /rc=1\b/, `${label}: 변수가 남으면 1 — ${v.stdout}${v.stderr}`);
    assert.match(v.stderr, /환경 변수 'G2G_ROOT_ONLY' 을\(를\) 정리하지 못해/, `${label}: 사유`);
    const f = spawnSync('/bin/bash', ['-p', '-c', `${fn}\ng2g_fn() { :; }; export -f g2g_fn; export() { if [[ "$1" == -nf ]]; then :; else builtin export "$@"; fi; }\nvp_env_scrub; echo "rc=$?"`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH } });
    assert.match(f.stdout, /rc=1\b/, `${label}: 함수가 남으면 1 — ${f.stdout}${f.stderr}`);
    assert.match(f.stderr, /내보낸 함수 'g2g_fn' 을\(를\) 정리하지 못해/, `${label}: 사유`);
    // 명령 치환을 만들 수 없으면(파일 설명자 상한 — 파이프 실패) 목록을 '빈 것' 으로 읽어 0 으로 끝나지 않는다 — 처음부터 막히면 앞의 compgen 확인이 먼저 잡는다
    const u = spawnSync('/bin/bash', ['-p', '-c', `${fn}\nulimit -n 3\nvp_env_scrub; echo "rc=$?"`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH, G2G_ROOT_ONLY: 'v' } });
    assert.match(u.stdout, /rc=1\b/, `${label}: 명령 치환 실패면 1 — ${u.stdout}${u.stderr}`);
    // 반증 5회차 V-1(재현): 실패가 compgen 확인 **뒤에** 시작되면(메모리 · pids 고갈) 두 회차가 모두 빈 목록을 읽어 사후 확인도 지나간다 — 끝 표지가 유일한 잠금이다.
    //   함수 본문은 그대로 두고 DEBUG 덫으로 그 명령 치환 직전에만 설명자 상한을 낮춘다(변이 MS_nosent 생존 자리). 함수 목록 쪽도 같게.
    //   반증 6회차 W-1(재현): 덫이 상한을 되돌리지 않으면 다음 회차의 환경 목록 표지가 대신 1 을 내 함수 목록 쪽 표지만 뺀 변이(MS_nosentFn)가 살았다 —
    //   그 명령 치환에서만 실패시키고(나머지 명령은 원래 상한) 내보낸 함수를 두고, 사유를 갈래별로 좁힌다.
    const trap = (pat) => spawnSync('/bin/bash', ['-p', '-c', `${fn}\ng2g_fn() { :; }; export -f g2g_fn\nlim=$(ulimit -S -n)\nset -T\ntrap 'case "$BASH_COMMAND" in *"${pat}"*) ulimit -S -n 3 ;; *) ulimit -S -n "$lim" ;; esac' DEBUG\nvp_env_scrub; rc=$?\ntrap - DEBUG\nulimit -S -n "$lim"\necho "rc=$rc"; echo "fx=$(declare -Fx | grep -c g2g_fn)"`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH, G2G_ROOT_ONLY: 'v' } });
    for (const [pat, why] of [['compgen -e; echo .', /환경 목록을 읽지 못해/], ['declare -Fx; echo .', /함수 목록을 읽지 못해/]]) {
      const t = trap(pat);
      assert.match(t.stdout, /rc=1\b/, `${label}: '${pat}' 만 실패해도 1 — ${t.stdout}${t.stderr}`);
      assert.match(t.stderr, why, `${label}: '${pat}' 사유 — ${t.stderr}`);
    }
    { const t = trap('no-such-command-g2g'); assert.match(t.stdout, /rc=0\b[\s\S]*fx=0\b/, `${label}: 덫만 있고 실패가 없으면 정상 정리(대조) — ${t.stdout}${t.stderr}`); }
    // 반증 5회차 V-2(재현): umask 합치기가 명령 치환을 쓰면 그 순간의 실패로 0000 이 남은 채 0 이었다 — 기호 모드(go-w)는 지금 값을 읽지 않는다
    const m = spawnSync('/bin/bash', ['-p', '-c', `${fn}\numask 0000\nset -T\ntrap 'case "$BASH_COMMAND" in umask\\ *) ulimit -S -n 3 ;; esac' DEBUG\nvp_env_scrub; rc=$?\ntrap - DEBUG\necho "rc=$rc"\numask`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH } });
    assert.match(m.stdout, /rc=0\b\s+0022\b/, `${label}: umask 줄에서 파이프를 못 만들어도 022 와 합친다 — ${m.stdout}${m.stderr}`);
  }
});

test('G2i vp_env_scrub 큰 환경(반증 5회차 V-3 — 재현: 줄마다 나머지를 복사하던 나누기가 4천 개 × 206자 이름에서 24초) — 이름 나누기는 선형 · 식별자 밖 글자가 끼면 실패 · 세 사본(root 불필요)', () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  for (const [label, file] of copies) {
    const fn = fnOf(file, 'vp_env_scrub');
    // 4천 개 × 약 200자 — 선형이면 1초 안팎(경합 포함), 제곱 나누기는 수십 초. 시간은 함수 안쪽만($EPOCHREALTIME) — bash 자체의 변수 수 비용(명령 치환마다)은 이 크기에서 작다
    const r = spawnSync('/bin/bash', ['-p', '-c', `${fn}\nfor ((i=0;i<4000;i++)); do printf -v n 'V%0199d' "$i"; export "$n=x"; done\nt0=$EPOCHREALTIME; vp_env_scrub; rc=$?; t1=$EPOCHREALTIME\necho "rc=$rc ms=$(( (\${t1/./} - \${t0/./}) / 1000 )) left=$(compgen -e | grep -c '^V')"`], { encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH } });
    const mm = /rc=(\d+) ms=(\d+) left=(\d+)/.exec(r.stdout);
    assert.ok(mm, `${label}: ${r.stdout}${r.stderr}${r.signal || ''}`);
    assert.deepEqual([mm[1], mm[3]], ['0', '0'], `${label}: 다 뗀다`);
    assert.ok(Number(mm[2]) < 10_000, `${label}: 4천 개 × 200자 정리가 10초를 넘었다(${mm[2]}ms — 제곱 나누기 회귀)`);
  }
  // 식별자 밖 글자(있을 수 없지만 글롭이 끼면 다른 이름을 뗀다)는 실패 — compgen 을 가려 흉내(bash -p 라 환경 함수가 아니라 이 셸의 정의)
  const fn = fnOf(LIB, 'vp_env_scrub');
  const g = spawnSync('/bin/bash', ['-p', '-c', `${fn}\nexport G2I_X=1\ncompgen() { if [[ "$1" == -e ]]; then echo 'G2I_*'; else builtin compgen "$@"; fi; }\nvp_env_scrub; echo "rc=$?"`], { encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH } });
  // compgen 이 함수로 가려지면 type -t 확인이 먼저 막는다(builtin 이 아님) — 글자 검사는 소스로 본다
  assert.match(g.stdout, /rc=1\b/, g.stdout + g.stderr);
  assert.match(fn, /case "\$__vp_scrub_l" in \*\[!A-Za-z0-9_\$'\\n'\]\*\)[^\n]*return 1/, '식별자 밖 글자 검사(실패 닫힘)');
  assert.match(fn, /for __vp_scrub_n in \$__vp_scrub_l; do/, '변수 목록은 단어 나누기 한 번(선형)');
  assert.match(fn, /local __vp_scrub_n="" __vp_scrub_f="" IFS=\$' \\t\\n'/, 'IFS 는 함수 안에서 기본값으로');
});

/* ── G3 · G4: 실제 래퍼 실행(root 일 때만) ─────────────────────────────────────────────────────────────────── */
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const idOf = (flag, who) => { const r = spawnSync('id', [flag, who], { encoding: 'utf8' }); return r.status === 0 ? Number(r.stdout.trim()) : null; };
const NOBODY = { uid: idOf('-u', 'nobody'), gid: idOf('-g', 'nobody') };
const has = (cmd, env) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8', env }).status === 0;
const HAS_RUNUSER = has('runuser'); const HAS_SETPRIV = has('setpriv'); const HAS_SUDO = has('sudo');
const ROOT_SKIP = !IS_ROOT || NOBODY.uid == null || !(HAS_RUNUSER || HAS_SETPRIV) ? '권한 강등 시험 — root + nobody + runuser 또는 setpriv 가 있을 때만(CI 일반 계정에서는 건너뜀 — 순수 부분은 G1 · G2)' : false;

/** 앱 트리 사본(/opt/vp/app 꼴) + 가짜 도구(받은 환경 · 조상 명령줄 보고) + root:root 0640 portal.env. */
function wrapperFixture(tag) {
  const base = fs.mkdtempSync(path.join('/tmp', `g2sudo-${tag}-`)); TMP.push(base);
  fs.chmodSync(base, 0o755);
  const prefix = path.join(base, 'opt', 'vp'); const app = path.join(prefix, 'app'); const cfg = path.join(base, 'etc');
  fs.mkdirSync(app, { recursive: true }); fs.mkdirSync(cfg);
  for (const d of [path.join(base, 'opt'), prefix, app]) fs.chmodSync(d, 0o755);
  for (const w of WRAPPERS) { fs.copyFileSync(path.join(REPO, w), path.join(app, w)); fs.chmodSync(path.join(app, w), 0o755); }
  fs.mkdirSync(path.join(prefix, 'runtime', 'node', 'bin'), { recursive: true });
  fs.symlinkSync(process.execPath, path.join(prefix, 'runtime', 'node', 'bin', 'node'));
  const td = path.join(app, 'server', 'src', 'tools'); fs.mkdirSync(td, { recursive: true });
  // CommonJS(가까운 package.json 없음) — 키 값은 싣지 않고 지문만 · 조상 프로세스 명령줄에 키가 보였는가 · root 셸 전용 변수가 넘어왔는가
  const body = `const fs=require('fs');const k=process.env.SECRETS_KEY||'';let leak=false,pid=process.pid,n=0;
while(pid>1&&n++<16){let cl='';try{cl=fs.readFileSync('/proc/'+pid+'/cmdline','utf8')}catch{}if(k&&cl.includes(k))leak=true;let st='';try{st=fs.readFileSync('/proc/'+pid+'/stat','utf8')}catch{break}pid=Number(st.slice(st.lastIndexOf(')')+2).split(' ')[1]);}
const ex=(process.argv.find(a=>a.startsWith('--exit='))||'').slice(7);
console.log('@@'+JSON.stringify({uid:process.getuid(),has:'SECRETS_KEY' in process.env,fp:k?require('crypto').createHash('sha256').update(k).digest('hex').slice(0,12):null,leak,rootOnly:'VP_G2_ROOT_ONLY' in process.env,cfg:process.env.CONFIG_DIR||null,sudoUser:process.env.SUDO_USER||null,tty:require('tty').isatty(0),t0:(()=>{try{return fs.readlinkSync('/proc/self/fd/0')}catch{return null}})(),um:((()=>{try{return fs.readFileSync('/proc/self/status','utf8')}catch{return ''}})().match(/Umask:\\s*(\\d+)/)||[])[1]||null,bf:Object.keys(process.env).filter(k=>k.startsWith('BASH_FUNC_')).length,odd:Object.keys(process.env).filter(k=>!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)).length}));
if(ex)process.exit(Number(ex));`;
  for (const f of ['otp-enroll', 'user-admin']) fs.writeFileSync(path.join(td, `${f}.js`), body);
  spawnSync('chown', ['-R', `${NOBODY.uid}:${NOBODY.gid}`, cfg]);
  const pe = path.join(cfg, 'portal.env');
  fs.writeFileSync(pe, `# 포탈 환경\nPORT=8080\nexport SECRETS_KEY='${KEY_A}'\n`); fs.chownSync(pe, 0, 0); fs.chmodSync(pe, 0o640);
  return { base, prefix, app, cfg };
}
const fakeOut = (r, keepT0 = false) => { const l = String(r.stdout || '').split(/\r?\n/).find((x) => x.startsWith('@@{')); if (!l) return null; const o = JSON.parse(l.slice(2)); if (!keepT0) { delete o.t0; delete o.um; delete o.bf; delete o.odd; } return o; };
function wrapperEnv(fx, extra = {}) {
  const env = { ...process.env, CONFIG_DIR: fx.cfg, SERVICE_NAME: 'vp-g2fu-nonexistent-svc', VP_ROOT_TOOLS_BASE: path.join(fx.base, 'none'), VP_G2_ROOT_ONLY: '1', SUDO_USER: 'alice', ...extra };
  for (const k of CHILD_ENV_DROP) delete env[k];
  delete env.VP_LAUNCHER; delete env.VP_LAUNCHER_CMD;
  return env;
}

test('G3 git 소스 래퍼를 root 로 직접(root 소유 래퍼 없음) — 서비스 계정으로 내림 · portal.env(root:root)의 키는 환경으로만(조상 명령줄에 없음) · root 셸 변수는 넘기지 않음 · 종료 코드 전달 · runuser 가 없으면 setpriv', { skip: ROOT_SKIP }, () => {
  const fx = wrapperFixture('run');
  const want = { uid: NOBODY.uid, has: true, fp: fpOf(KEY_A), leak: false, rootOnly: false, cfg: fx.cfg, sudoUser: 'alice', tty: false };   // S-1: sudo 호출자는 넘긴다
  for (const w of WRAPPERS) {
    const r = spawnSync(path.join(fx.app, w), ['--list'], { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 60_000, input: '' });
    assert.equal(r.status, 0, `${w}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(fakeOut(r), want, `${w}: ${r.stdout}${r.stderr}`);
    const rc = spawnSync(path.join(fx.app, w), ['--exit=3'], { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 60_000, input: '' });
    assert.equal(rc.status, 3, `${w}: 도구의 종료 코드를 그대로 돌려준다 — ${rc.stderr}`);
    // 반증 3회차 T-3(재현): bash -p 가 가져오지 않은 함수 글자(RHEL root 셸의 which) · 식별자가 아닌 이름은 bash 가 그대로 넘겼다 — 이제 떼고 넘긴다
    const rf = spawnSync(path.join(fx.app, w), ['--list'], { encoding: 'utf8', env: wrapperEnv(fx, ODD_ENV), cwd: '/', timeout: 60_000, input: '' });
    const of = fakeOut(rf, true);
    assert.ok(of, `${w}: ${rf.stdout}${rf.stderr}`);
    assert.deepEqual([of.bf, of.odd], [0, 0], `${w}: 함수 글자 · 식별자가 아닌 이름은 서비스 계정 프로세스에 가지 않는다 — ${rf.stdout}`);
    delete of.t0; delete of.um; delete of.bf; delete of.odd;
    assert.deepEqual(of, want, `${w}: 나머지는 같다(키는 환경으로 · 호출자 이름)`);
  }
  // runuser 가 PATH 에 없으면 setpriv(같은 결과) — 이 호스트에서 그 PATH 로 runuser 가 정말 안 보일 때만
  const noRunuserPath = '/usr/bin:/bin';
  if (HAS_SETPRIV && !has('runuser', { PATH: noRunuserPath }) && has('setpriv', { PATH: noRunuserPath })) {
    for (const w of WRAPPERS) {
      const r = spawnSync(path.join(fx.app, w), ['--list'], { encoding: 'utf8', env: wrapperEnv(fx, { PATH: noRunuserPath }), cwd: '/', timeout: 60_000, input: '' });
      assert.deepEqual(fakeOut(r), want, `${w}(setpriv): ${r.stdout}${r.stderr}`);
    }
  }
});

test('G3d root 소유 실행 래퍼(반증 2회차 — 실행 래퍼가 정리 없이 runuser 로 내렸다) — sudo 없이 root 셸에서 불러도 root 셸 변수 · 환경의 함수 가림 · 느슨한 umask 가 서비스 계정 프로세스로 가지 않는다 · 키는 환경으로만', { skip: ROOT_SKIP }, () => {
  const fx = wrapperFixture('launch');
  const tools = path.join(fx.base, 'libexec'); fs.mkdirSync(tools); fs.chmodSync(tools, 0o755);
  const g = spawnSync('/bin/bash', ['-c', 'set -euo pipefail\nsource "$1"\nvp_write_launcher "$2/vmware-portal-otp" otp "$3" nobody vp-g2fu-nonexistent-svc "$4" "$2"\nvp_write_launcher "$2/vmware-portal-users" users "$3" nobody vp-g2fu-nonexistent-svc "$4" "$2"', '_', LIB, tools, fx.prefix, fx.cfg], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(g.status, 0, g.stdout + g.stderr);
  const want = { uid: NOBODY.uid, has: true, fp: fpOf(KEY_A), leak: false, rootOnly: false, cfg: fx.cfg, sudoUser: 'alice', tty: false };
  for (const kind of ['vmware-portal-otp', 'vmware-portal-users']) {
    const launcher = path.join(tools, kind);
    assert.equal(fs.readFileSync(launcher, 'utf8').split('\n')[0], '#!/bin/bash -p', `${kind}: 머리`);
    // root 셸(umask 0000 · VP_G2_ROOT_ONLY export · export · umask 를 가리는 환경의 함수)에서 sudo 없이 — sh 가 umask 를 바꾸고 함수 변수는 env 로 그 뒤에 싣는다
    const r = spawnSync('sh', ['-c', 'umask 0000; exec env "BASH_FUNC_export%%=() { :; }" "BASH_FUNC_umask%%=() { :; }" "BASH_FUNC_which%%=() { echo hi; }" "A-B=root-secret" "$@"', 'sh', launcher, '--list'],
      { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 60_000, input: '' });
    assert.equal(r.status, 0, `${kind}: ${r.stdout}${r.stderr}`);
    const o = fakeOut(r, true);
    assert.ok(o, `${kind}: ${r.stdout}${r.stderr}`);
    assert.equal(o.um, '0022', `${kind}: 서비스 계정 프로세스의 umask 는 022 와 합쳐진다(root 셸 0000 이 아니라): ${o.um}`);
    // 반증 3회차 T-3(재현 — 예전 판 bf=2): -p 는 함수 글자를 가져오지 않지만 bash 는 그 글자를 자식에게 그대로 넘겼다 — 이제 이름으로 떼고 넘긴다
    assert.deepEqual([o.bf, o.odd], [0, 0], `${kind}: 함수 글자(export · umask · which) · 식별자가 아닌 이름(A-B)이 서비스 계정 프로세스에 가지 않는다 — ${r.stdout}`);
    delete o.t0; delete o.um; delete o.bf; delete o.odd;
    assert.deepEqual(o, want, `${kind}: 강등 · 키는 환경으로 · root 셸 변수(VP_G2_ROOT_ONLY) 안 넘김 · 호출자 이름은 넘김 — ${r.stdout}${r.stderr}`);
  }
});

const HAS_PY = has('python3'); const HAS_LOGGER = has('logger'); const HAS_UNSHARE = has('unshare');

test('G3b 실제 user-admin 도구 · 실제 감사 기록(반증 S-1) — root 로 래퍼를 부르면 서비스 계정으로 내려도 감사 줄에 sudo 호출자 \'(sudo:<이름>)\' 가 남는다', { skip: ROOT_SKIP }, () => {
  const fx = wrapperFixture('audit');
  // 가짜 도구 대신 실제 서버 트리(앱 트리 server → 저장소 server). 경로는 모두 다른 계정이 읽을 수 있어야 한다(서비스 계정 nobody 로 돈다).
  fs.rmSync(path.join(fx.app, 'server'), { recursive: true, force: true });
  // v3.87.5(반증 14회차 I L14-1 · CI 실측): 예전에는 저장소 server 를 링크했다 — 러너의 저장소 조상(/home/runner 0750)을 서비스 계정(nobody)이 지나지 못해
  //   'Cannot find module …/user-admin.js' 로 실패했다(건너뜀이 아니라 실패). 다른 G3 처럼 /tmp 고정물에 실제 트리를 복사한다(src · package.json · node_modules).
  const sv = path.join(fx.app, 'server'); fs.mkdirSync(sv, { recursive: true }); fs.chmodSync(sv, 0o755);
  for (const part of ['src', 'package.json', 'node_modules']) fs.cpSync(path.join(REPO, 'server', part), path.join(sv, part), { recursive: true, dereference: true });
  const input = '2\npark\n\n3\ny\nPassw0rd-park\nPassw0rd-park\n1\ny\ny\n0\n';   // userAdmin2723 ③ 과 같은 흐름(계정 생성 하나)
  const r = spawnSync(path.join(fx.app, 'user-admin.sh'), [], { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 90_000, input });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const auditFile = path.join(fx.cfg, 'audit.ndjson');
  assert.ok(fs.existsSync(auditFile), `감사 파일이 생겼다: ${r.stdout}\n${r.stderr}`);
  const rows = fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const mine = rows.filter((e) => String(e.target || '').includes('park') || String(e.detail || '').includes('park'));
  assert.ok(mine.length >= 1, `park 계정 변경이 감사에 남는다: ${JSON.stringify(rows)}`);
  for (const e of mine) {
    assert.equal(e.user, 'cli:nobody', `주체는 서비스 계정(내린 계정): ${JSON.stringify(e)}`);
    assert.match(String(e.detail || ''), /\(sudo:alice\)$/, `sudo 호출자가 남는다: ${JSON.stringify(e)}`);
  }
  assert.equal(fs.readFileSync(auditFile, 'utf8').includes('Passw0rd-park'), false, '비밀번호는 감사에 싣지 않는다');
  assert.equal(fs.statSync(path.join(fx.cfg, 'users.json')).uid, NOBODY.uid, 'users.json 은 서비스 계정 소유(root 가 아님)');
});

const PTY_SKIP = ROOT_SKIP || (!HAS_RUNUSER || !/--pty/.test(spawnSync('runuser', ['--help'], { encoding: 'utf8' }).stdout || '') ? 'runuser --pty 가 있을 때만' : false) || (!HAS_PY ? 'python3 가 있을 때만' : false);

test('G3c 터미널 경로(반증 N-4 — python pty.fork) — 터미널에서 부르면 runuser --pty 로 새 터미널을 만들어 도구가 그 터미널을 받는다(root 셸 터미널을 넘기지 않는다) · 키 · 종료 코드 전달', { skip: PTY_SKIP }, () => {
  const fx = wrapperFixture('pty');
  const w = tmpDir('/tmp'); fs.chmodSync(w, 0o755);
  const py = path.join(w, 'ptyrun.py');
  fs.writeFileSync(py, [
    'import os, pty, sys, json',
    'wrapper = sys.argv[1]',
    'pid, fd = pty.fork()',
    'if pid == 0:',
    '    os.write(1, ("@@T" + os.ttyname(0) + "\\n").encode())',
    '    os.execv(wrapper, [wrapper, "--exit=7"])',
    'buf = b""',
    'while True:',
    '    try: d = os.read(fd, 65536)',
    '    except OSError: break',
    '    if not d: break',
    '    buf += d',
    '_, st = os.waitpid(pid, 0)',
    'print("@@R" + json.dumps({"out": buf.decode("utf-8", "replace"), "rc": os.waitstatus_to_exitcode(st)}))',
  ].join('\n'));
  for (const wr of WRAPPERS) {
    // 병합 반증 M4: pty 경로도 이름 떼기(envx)를 거친다 — 식별자가 아닌 이름 · 함수 글자를 넣어 부른다(예전에는 생성물 정규식만 지켰다)
    const r = spawnSync('python3', ['-I', py, path.join(fx.app, wr)], { encoding: 'utf8', env: wrapperEnv(fx, ODD_ENV), cwd: '/', timeout: 60_000 });
    const line = String(r.stdout).split('\n').find((l) => l.startsWith('@@R'));
    assert.ok(line, `${wr}: ${r.stdout}\n${r.stderr}`);
    const res = JSON.parse(line.slice(3));
    assert.equal(res.rc, 7, `${wr}: 도구의 종료 코드를 그대로 — ${res.out}`);
    const parentTty = (res.out.split(/\r?\n/).find((l) => l.startsWith('@@T')) || '').slice(3);
    assert.match(parentTty, /^\/dev\/pts\/\d+$/, `${wr}: 부른 쪽 터미널: ${res.out}`);
    const o = fakeOut({ stdout: res.out }, true);
    assert.ok(o, `${wr}: 도구가 돌았다: ${res.out}`);
    assert.deepEqual([o.uid, o.has, o.fp, o.leak, o.rootOnly, o.sudoUser, o.tty], [NOBODY.uid, true, fpOf(KEY_A), false, false, 'alice', true], `${wr}: ${res.out}`);
    assert.match(String(o.t0), /^\/dev\/pts\/\d+$/, `${wr}: 도구의 표준 입력은 터미널: ${o.t0}`);
    assert.notEqual(o.t0, parentTty, `${wr}: root 셸의 터미널이 아니라 runuser --pty 가 만든 새 터미널(서비스 계정 코드가 root 터미널에 TIOCSTI 로 글자를 넣지 못하게)`);
    assert.deepEqual([o.bf, o.odd], [0, 0], `${wr}: pty 경로도 함수 글자 · 식별자가 아닌 이름을 서비스 계정 프로세스에 넘기지 않는다 — ${res.out}`);
  }
});
const NS_OK = IS_ROOT && HAS_UNSHARE && spawnSync('unshare', ['-m', '--propagation', 'private', 'true'], { encoding: 'utf8' }).status === 0;
const LOG_SKIP = ROOT_SKIP || (!HAS_RUNUSER ? 'runuser 가 없음(기록 감지 시험은 runuser 경로만)' : false) || (!HAS_PY || !HAS_LOGGER ? 'python3 · logger 가 있을 때만' : false) || (!NS_OK ? '마운트 이름공간(unshare -m)을 만들 수 있을 때만' : false);

test('G4 가짜 /dev/log(격리 마운트 이름공간) — 래퍼 실행이 남긴 기록에 키가 없다 · 대조: sudo --preserve-env=SECRETS_KEY 는 같은 감지기에 ENV=SECRETS_KEY=<값> 으로 잡힌다', { skip: LOG_SKIP }, (t) => {
  const fx = wrapperFixture('log');
  const w = tmpDir('/tmp'); fs.chmodSync(w, 0o755);
  const listener = path.join(w, 'listen.py'); const logFile = path.join(w, 'syslog.txt');
  fs.writeFileSync(listener, [
    'import socket, sys, os, time',
    'p, out = sys.argv[1], sys.argv[2]',
    'try: os.unlink(p)',
    'except FileNotFoundError: pass',
    's = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM); s.bind(p); os.chmod(p, 0o666); s.settimeout(0.3)',
    'open(out + ".ready", "w").close()',
    'end = time.time() + 60',
    'with open(out, "ab") as f:',
    '  while time.time() < end:',
    '    try: d = s.recv(65536)',
    '    except socket.timeout: continue',
    '    f.write(d + b"\\n"); f.flush()',
    '    if b"vpg2fu-end" in d: break',
  ].join('\n'));
  // 이 이름공간 안에서만 /dev 를 tmpfs 로 가린다(호스트 /dev 는 그대로 — 이름공간이 끝나면 사라진다)
  // 반증 13회차 I · 사용자 결정 4: 장치는 공용 헬퍼(_nsDev.js nsDevCoverLines)로 — 다섯을 하나씩 · 읽기 전용으로 무대 폴더에 묶고 /dev 를 가린 뒤 다시 묶는다
  //   (예전: 호스트 /dev 를 통째로 쓰기 가능하게 이름공간 안 폴더에 묶었다 — 머리말 참고). 앞뒤로 호스트 장치를 견준다.
  // 준비가 실패하면 멈추고(set -e), 그 뒤로는 끝 표지 · 수신기 정리를 반드시 한다(수신기가 파이프를 쥐고 남지 않게 — 출력은 /dev/null).
  const script = `set -e
W="$1"; APP="$2"; CTRL_KEY="$3"; HAS_SUDO="$4"
${nsDevCoverLines('"$W/devstage"')}
set +e
python3 -I "$W/listen.py" /dev/log "$W/syslog.txt" >/dev/null 2>&1 </dev/null &
PY=$!
for i in $(seq 1 100); do [[ -f "$W/syslog.txt.ready" ]] && break; sleep 0.05; done
logger -t vpg2fu "probe-start"
"$APP/otp-enroll.sh" --list </dev/null; echo "rc-otp=$?"
"$APP/user-admin.sh" --list </dev/null; echo "rc-users=$?"
if [[ "$HAS_SUDO" == 1 ]]; then SECRETS_KEY="$CTRL_KEY" sudo -u nobody --preserve-env=SECRETS_KEY true </dev/null; fi
logger -t vpg2fu "vpg2fu-end"
for i in $(seq 1 100); do kill -0 "$PY" 2>/dev/null || break; sleep 0.05; done
kill "$PY" 2>/dev/null; wait "$PY" 2>/dev/null
exit 0
`;
  const env = wrapperEnv(fx);
  const devBefore = devState();
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', script, '_', w, fx.app, KEY_CTRL, HAS_SUDO ? '1' : '0'], { encoding: 'utf8', env, cwd: '/', timeout: 90_000 });
  assert.deepEqual(devState(), devBefore, '호스트 /dev 장치(null · zero · random · urandom · tty)가 그대로 — 종류 · 번호 · 권한 · 소유 · inode(반증 13회차 I · 사용자 결정 4)');
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /rc-otp=0[^]*rc-users=0/, `두 래퍼가 성공: ${r.stdout}\n${r.stderr}`);
  const outs = String(r.stdout).split('\n').filter((l) => l.startsWith('@@')).map((l) => JSON.parse(l.slice(2)));
  assert.equal(outs.length, 2, `두 래퍼 모두 실행됐다: ${r.stdout}`);
  for (const o of outs) assert.deepEqual([o.uid, o.has, o.fp, o.leak], [NOBODY.uid, true, fpOf(KEY_A), false]);
  const log = fs.readFileSync(logFile, 'utf8');
  assert.match(log, /vpg2fu: probe-start/, `감지기가 동작한다(logger 줄): ${log}`);
  assert.match(log, /vpg2fu: vpg2fu-end/);
  assert.equal(log.includes(KEY_A), false, `래퍼 실행 기록에 키가 없다:\n${log}`);
  if (HAS_SUDO) {
    // v3.87.5(CI 실측): GitHub 러너(ubuntu-26.04)의 sudo 는 --preserve-env 로 넘긴 값을 기록 줄에 싣지 않았다('root : *** ; USER=nobody ; COMMAND=/usr/bin/true') —
    //   대조(수정 전 래퍼가 키를 기록에 남긴다)는 ENV= 를 싣는 sudo(이 컨테이너 · Rocky 9 의 sudo 1.9.15)에서만 보인다. 판 번호로 가르지 않고 **본 것으로** 가른다:
    //   감지기가 대조 실행의 sudo 줄을 잡았는지는 늘 단언하고, 그 줄에 ENV= 가 있으면 키가 실렸음을 단언 · 없으면 진단만 남긴다.
    const sudoLine = log.split('\n').find((l) => /sudo:[^\n]*COMMAND=\/usr\/bin\/true/.test(l));
    assert.ok(sudoLine, `대조 실행의 sudo 줄이 감지기에 잡힌다:\n${log}`);
    if (/\bENV=/.test(sudoLine)) assert.ok(sudoLine.includes(`ENV=SECRETS_KEY=${KEY_CTRL}`), `대조 — sudo --preserve-env 는 기록에 키를 남긴다(이 감지기가 수정 전 래퍼를 잡는다):\n${log}`);
    else t.diagnostic('이 sudo 는 --preserve-env 값을 기록에 싣지 않아 대조(수정 전 래퍼의 키 노출)를 보일 수 없다 — ENV= 를 싣는 sudo(Rocky 9 1.9.15 등)에서 본다');
  }
});

test('G2h 확인할 수 없는 갈래(반증 4회차 U-2 · U-8 — 격리 마운트 이름공간에서 재현) — /proc 를 가리면 vp_as_user 126(도구를 부르지 않음 — 변이 MF 생존 자리) · /dev 를 가려도 vp_env_scrub 이 정리한다(예전: /dev/fd 가 없어 아무것도 떼지 않고 0 — 5회차 V-4 정정: 실패가 아니라 정리 성공을 고정) · 세 사본', { skip: NS_OK ? false : '마운트 이름공간(unshare -m · root)을 만들 수 있을 때만' }, () => {
  const copies = [['release-verify-lib.sh', LIB], ...WRAPPERS.map((w) => [w, path.join(REPO, w)])];
  const dir = tmpDir('/tmp'); fs.chmodSync(dir, 0o755);
  const ru = path.join(dir, 'ru'); fs.mkdirSync(ru);
  const dump = path.join(dir, 'dump.txt');
  fs.writeFileSync(path.join(ru, 'runuser'), `#!/bin/bash -p\necho called > "$DUMP"\n`); fs.chmodSync(path.join(ru, 'runuser'), 0o755);
  // 이름공간 안에서 tmpfs 로 가린 뒤 bash -p 로 시험 글(파일)을 돌린다 — 가림은 이 이름공간에만(호스트 /proc · /dev 는 그대로)
  const inNs = (hide, scriptFile) => spawnSync('unshare', ['-m', '--propagation', 'private', '--', '/bin/bash', '-c', `mount -t tmpfs none ${hide} && exec /bin/bash -p "$0" "$1"`, scriptFile, ru],
    { encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, DUMP: dump, G2H_ROOT_ONLY: 'v' } });
  for (const [label, file] of copies) {
    const asUser = fnOf(file, 'vp_as_user'); const scrub = fnOf(file, 'vp_env_scrub');
    assert.ok(asUser && scrub, label);
    const a = path.join(dir, `a-${path.basename(file)}.sh`);
    fs.writeFileSync(a, `${asUser}\nPATH="$1:$PATH"\nvp_as_user root /bin/true\necho "rc=$?"\n`);
    fs.rmSync(dump, { force: true });
    const ra = inNs('/proc', a);
    assert.match(ra.stdout, /rc=126\b/, `${label}: /proc 가 없으면 126 — ${ra.stdout}${ra.stderr}`);
    assert.equal(fs.existsSync(dump), false, `${label}: 도구를 부르지 않는다`);
    const b = path.join(dir, `b-${path.basename(file)}.sh`);
    fs.writeFileSync(b, `${scrub}\nvp_env_scrub; rc=$?\necho "rc=$rc left=$(compgen -e | grep -c G2H_)"\n`);
    // 반증 5회차 V-4(정정): root + tmpfs 에서는 '2>/dev/null' 이 일반 파일을 만들어 성공하므로 이 갈래가 고정하는 것은 '/dev/fd 없이도 정리된다' 이다
    //   (4회차 판은 같은 조건에서 left 1 · rc 0 — 실패 열림). 사후 확인(rc 1)은 G2g 가 고정한다.
    const rb = inNs('/dev', b);
    const m = /rc=(\d+) left=(\d+)/.exec(rb.stdout);
    assert.ok(m, `${label}: ${rb.stdout}${rb.stderr}`);
    assert.deepEqual([m[1], m[2]], ['0', '0'], `${label}: /dev(/dev/fd)가 없어도 정리하고 0 — rc=${m[1]} 남은=${m[2]}`);
  }
});
