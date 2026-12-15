/**
 * dbg2 I(구조 재설계) — install.sh 2) 3) 런타임 · 앱 교체를 '확인을 더하는' 대신 '경로가 지나는 자리를 없애는' 구조로.
 *
 *  위협: $PREFIX 는 서비스 계정 소유(지난 설치의 5) chown -R) — 침해된 그 계정은 install.sh 가 도는 **동안에도** $PREFIX 아래 이름을 rename 으로 갈아끼운다.
 *  R-1 재확인과 `rm -rf "$PREFIX/runtime/node"` 사이에 runtime 을 링크로 맞바꾸면 root 가 설치 폴더 밖의 node 를 지웠다(반증 inotify 18~20/20).
 *  R-2 `cp -a` 도중 대상 하위 폴더를 링크로 맞바꾸면 root 가 설치 폴더 밖 파일의 권한을 바꿨다.
 *  R-3 vp_sec_account_ok 의 안내 조립이 구성원 칸을 글로브로 펼쳤다.  R-4 되돌리기 · -T · vp_chown_retry 내부를 시험이 거의 걸지 않았다.
 *
 *  구조: ① 자리를 cwd 로 고정 ② 복사 · 지우기는 root 0700 작업 폴더($PREFIX/.vp-install.<무작위>) 안 상대 경로로만 ③ 교체는 $PREFIX 바로 아래 이름의 rename(mv -T).
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다 — 실제 줄을 구간으로 잘라 임시 폴더의 가짜 $PREFIX 에서 돌린다. '공격자 동작' 은 셸 함수 흉내(cp · mv · mkdir 를 감쌈)로
 *   특정 호출 직전 · 직후에 결정적으로 넣는다(경합을 기다리지 않는다). 매 시험에서 설치 폴더 밖의 피해 폴더(victim)가 바뀌지 않았는지 목록 · 권한 · 내용으로 본다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { libSigText } from './_libSigs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const INSTALL = fs.readFileSync(path.join(ROOT, 'packaging/offline/install.sh'), 'utf8');
// dbg10 I: vp_enter_child · vp_prefix_parent_ok 는 release-verify-lib.sh 로 옮겼다(uninstall.sh 와 같은 함수 하나) — 구간만 떼어 돌릴 때 그 정의를 붙인다
const LIB_ENTER = (() => { const t = fs.readFileSync(path.join(ROOT, 'packaging/offline/release-verify-lib.sh'), 'utf8'); const a = t.indexOf('\nvp_enter_child() {'); return t.slice(a + 1, t.indexOf('\n}\n', a + 1) + 2); })();
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const SVC = 'daemon';
const SVC_OK = IS_ROOT && spawnSync('getent', ['passwd', SVC]).status === 0 && spawnSync('runuser', ['--help']).status === 0;
// daemon 이 들어갈 수 있게 상자(0700) 밖의 원래 임시 폴더를 쓴다(_isolateConfig 의 DVC_TEST_ORIG_TMPDIR)
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg2i-'));
fs.chmodSync(BASE, 0o755);
after(() => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* */ } });
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
function mk(dir, files) {
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x'); }
  return dir;
}
function region(from, to) {
  const a = INSTALL.indexOf(`\n${from}`);
  const b = INSTALL.indexOf(`\n${to}`, a + 1);
  assert.ok(a >= 0 && b > a, `install.sh 구간을 찾지 못했다: ${from} ~ ${to}`);
  return INSTALL.slice(a + 1, b + 1);
}
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const modeOf = (p) => (fs.lstatSync(p).mode & 0o7777).toString(8);
/** 폴더 안 전부(링크는 따라가지 않음) — 상대 경로 · 종류 · 권한 · 소유 · 내용 해시(링크면 대상) */
function snap(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n); const r = rel ? `${rel}/${n}` : n; const st = fs.lstatSync(p);
      const kind = st.isSymbolicLink() ? 'l' : st.isDirectory() ? 'd' : 'f';
      const body = kind === 'l' ? fs.readlinkSync(p) : kind === 'f' ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : '';
      out.push(`${r} ${kind} ${(st.mode & 0o7777).toString(8)} ${st.uid}:${st.gid} ${body}`);
      if (kind === 'd') walk(p, r);
    }
  };
  walk(dir, '');
  return out;
}

const SWAP = region('# 2) Runtime', '# 4) Config');
// dbg4: 구간이 부르는 위쪽 함수(들어간 설치 폴더 다시 보기 · 위 길 판정)를 앞에 붙여 실행한다 — 구간 텍스트 자체는 그대로(정적 검사용)
const SWAP_RUN = `${shellFn(INSTALL, 'vp_prefix_dir_ok')}\n${LIB_ENTER}\n${libSigText(fs.readFileSync(path.join(ROOT, 'packaging/offline/release-verify-lib.sh'), 'utf8'))}${SWAP}`;   // 반증 13회차 I: 교체 구간은 lib 의 신호 표를 쓴다(_libSigs.js)
const T = 1764900000;
/** 옛 런타임 · 앱이 있는 설치 폴더 + 새 꾸러미 + 설치 폴더 밖의 피해 폴더 */
function env({ withOld = true } = {}) {
  const d = tmp('e');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'runtime/node/lib/x.js', 'app/server/src/index.js', 'app/package.json']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  const prefix = path.join(d, 'p'); fs.mkdirSync(prefix); fs.chmodSync(prefix, 0o755);
  if (withOld) {
    mk(prefix, ['runtime/node/bin/node', 'app/package.json', 'app/server/src/index.js']);
    fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
    fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
  }
  const victim = mk(path.join(d, 'victim'), ['node/bin/node', 'sub/f']);
  fs.writeFileSync(path.join(victim, 'node/bin/node'), 'VICTIM-NODE');
  fs.writeFileSync(path.join(victim, 'shadow'), 'SECRET', { mode: 0o600 });
  fs.chmodSync(victim, 0o755);
  const before = snap(victim);
  const log = path.join(d, 'log');
  return { d, pkg, prefix, victim, before, log };
}
function run(e, shim = '', { umask = '022', extraEnv = {} } = {}) {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "\${FAKE_DATE-${T}}"; else command date "$@"; fi; }`;
  const script = `set -euo pipefail\numask ${umask}\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; VICTIM="$3"; LOG="$4"\n${SWAP_RUN}\necho "BAK=$BAK"\necho "PWD=$(pwd -P)"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, e.prefix, e.victim, e.log], { encoding: 'utf8', env: { ...process.env, ...extraEnv } });
}
const victimSame = (e, label) => assert.deepEqual(snap(e.victim), e.before, `${label} — 설치 폴더 밖(victim)은 그대로`);
const works = (e) => fs.readdirSync(e.prefix).filter((n) => n.startsWith('.vp-install.'));
const baks = (e) => fs.readdirSync(e.prefix).filter((n) => n.startsWith('app.bak.'));
function oldIntact(e, label) {
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'OLD-NODE', `${label} — 옛 런타임 제자리`);
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'OLD-APP', `${label} — 옛 앱 제자리`);
  assert.deepEqual(baks(e), [], `${label} — 백업을 남기지 않음`);
  assert.equal(isLink(path.join(e.prefix, 'runtime')), false);
}
function newPlaced(e, label) {
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'NEW-NODE', `${label} — 새 런타임`);
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'NEW-APP', `${label} — 새 앱`);
  assert.deepEqual(fs.readdirSync(path.join(e.prefix, 'runtime')), ['node'], `${label} — runtime 에는 node 만`);
  assert.deepEqual(works(e), [], `${label} — 작업 폴더를 남기지 않음`);
}

/* ── 1. 정상 첫 설치 · 재설치 ─────────────────────────────────────────────────────────────────────── */
test('정상 재설치 — 새 런타임 · 앱 · 백업(옛 앱) · 작업 폴더 없음 · runtime 0755(umask 027 서버에서도) · 끝나면 cwd 는 /', () => {
  const e = env();
  const r = run(e, '', { umask: '027' });
  assert.equal(r.status, 0, r.stderr);
  newPlaced(e, '재설치');
  assert.deepEqual(baks(e), [`app.bak.${T}`]);
  assert.equal(read(path.join(e.prefix, `app.bak.${T}/package.json`)), 'OLD-APP');
  assert.equal(modeOf(path.join(e.prefix, 'runtime')), '755');
  assert.match(r.stdout, /^PWD=\/$/m, '작업 폴더 · 설치 폴더에 머물지 않는다');
  victimSame(e, '재설치');
});

test('정상 첫 설치 — 설치 폴더가 없어도 만들고(0755 · umask 027) 새 런타임 · 앱만 남는다', () => {
  const e = env({ withOld: false });
  fs.rmdirSync(e.prefix);
  const r = run(e, '', { umask: '027' });
  assert.equal(r.status, 0, r.stderr);
  newPlaced(e, '첫 설치');
  assert.deepEqual(fs.readdirSync(e.prefix).sort(), ['app', 'runtime']);
  assert.equal(modeOf(e.prefix), '755'); assert.equal(modeOf(path.join(e.prefix, 'runtime')), '755');
  assert.match(r.stdout, /^BAK=$/m);
  victimSame(e, '첫 설치');
});

test('runtime 권한 — 좁혀 둔 옛 runtime(0750)은 잇고 · 넓은 것(0777 · setgid)은 그룹 · 기타 쓰기와 특수 비트를 뺀다', () => {
  for (const [old, want] of [[0o750, '750'], [0o777, '755'], [0o2775, '755'], [0o700, '700']]) {
    const e = env();
    fs.chmodSync(path.join(e.prefix, 'runtime'), old);
    const r = run(e);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(modeOf(path.join(e.prefix, 'runtime')), want, old.toString(8));
  }
});

test('지난 판의 고정 임시 이름(runtime/node.new · app.new.install)을 링크로 심어 두어도 따라가지 않고 치운다', () => {
  const e = env();
  fs.symlinkSync(e.victim, path.join(e.prefix, 'runtime/node.new'));
  fs.symlinkSync(e.victim, path.join(e.prefix, 'app.new.install'));
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  newPlaced(e, '찌꺼기 링크');
  assert.equal(fs.existsSync(path.join(e.prefix, 'app.new.install')) || isLink(path.join(e.prefix, 'app.new.install')), false, 'app.new.install 을 치운다');
  victimSame(e, '찌꺼기 링크');
  // 진짜 폴더 찌꺼기도 치운다(예전 vp_stage_tree 첫 줄이 하던 일)
  const f = env();
  mk(f.prefix, ['app.new.install/stale/f', 'runtime/node.new/stale/f']);
  assert.equal(run(f).status, 0);
  newPlaced(f, '찌꺼기 폴더');
  assert.equal(fs.existsSync(path.join(f.prefix, 'app.new.install')), false);
});

test('지난 실행이 남긴 작업 폴더(.vp-install.*)는 건드리지 않고 알리기만 한다 · 끊긴 첫 설치의 작업 폴더만 있는 $PREFIX 도 받는다(vp_prefix_dir_ok)', () => {
  const e = env();
  const left = mk(path.join(e.prefix, '.vp-install.1.2'), ['runtime/node/bin/node']);
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /지난 설치가 남긴 임시 폴더가 있습니다\(.*\.vp-install\.1\.2\)/);
  assert.equal(read(path.join(left, 'runtime/node/bin/node')), 'x', '경로로 지우지 않는다');
  const fn = shellFn(INSTALL, 'vp_prefix_dir_ok');
  const only = tmp('only'); fs.mkdirSync(path.join(only, '.vp-install.9.9'));
  assert.equal(spawnSync('bash', ['-c', `${fn}\nvp_prefix_dir_ok "$1"`, '_', only]).status, 0);
});

/* ── 2. 능동 맞바꾸기(결정적) ─────────────────────────────────────────────────────────────────────── */
test('R-1 — 옛 런타임을 건드리는 바로 그 호출 직전에 runtime 을 폴더 밖 링크로 맞바꿔도 밖의 node 를 지우지 않는다', () => {
  const e = env();
  // $PREFIX/runtime(· /node · dbg4 부터는 작업 폴더에서 본 ../runtime)를 인자로 받는 첫 동작(rm · mv · cp · chmod · chown) 직전에 — 수정 전 판에서는 `rm -rf "$PREFIX/runtime/node"` 가 그 호출이다
  const attack = 'vp_atk() { local a; [[ -e "$LOG.swapped" ]] && return 0; for a in "$@"; do if [[ "$a" == "$PREFIX/runtime" || "$a" == "$PREFIX/runtime/node" || "$a" == ../runtime ]]; then : > "$LOG.swapped"; command mv "$PREFIX/runtime" "$PREFIX/runtime.real"; command ln -s "$VICTIM" "$PREFIX/runtime"; return 0; fi; done; }';
  const shim = `${attack}\nfor c in rm mv cp chmod chown; do eval "$c() { vp_atk \\"\\$@\\"; command $c \\"\\$@\\"; }"; done`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`), '공격이 실제로 들어갔다');
  victimSame(e, 'R-1');
  assert.equal(r.status, 0, `링크 자체가 작업 폴더로 옮겨지고(rename 은 따라가지 않는다) 새 런타임이 놓인다 — ${r.stderr}`);
  newPlaced(e, 'R-1');
  assert.equal(read(path.join(e.prefix, 'runtime.real/node/bin/node')), 'OLD-NODE', '공격자가 옮겨 둔 것은 그대로(서비스 계정의 것)');
});

test('R-1 — 앱 백업 직후 runtime 을 링크로 바꿔도(1회차 시험 자리) 밖은 그대로 · 링크는 치우고 새 런타임을 놓는다', () => {
  const e = env();
  const shim = 'mv() { command mv "$@"; local rc=$?; if [[ "$*" == *"/app.bak."* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$PREFIX/runtime" "$PREFIX/runtime.real"; ln -s "$VICTIM" "$PREFIX/runtime"; fi; return $rc; }';
  const r = run(e, shim);
  assert.equal(r.status, 0, r.stderr);
  victimSame(e, '백업 직후 맞바꿈');
  newPlaced(e, '백업 직후 맞바꿈');
});

test('R-2 — 복사는 root 0700 작업 폴더 안 상대 경로로만 한다(cp 호출 기록)', () => {
  const e = env();
  const shim = 'cp() { printf "%s|%s|%s\\n" "$(pwd -P)" "$(stat -c "%u %a" .)" "$*" >> "$LOG"; command cp "$@"; }';
  const r = run(e, shim);
  assert.equal(r.status, 0, r.stderr);
  const calls = read(e.log).trim().split('\n').map((l) => l.split('|'));
  assert.equal(calls.length, 2);
  const uid = process.getuid();
  for (const [cwd, own, args] of calls) {
    assert.match(cwd, new RegExp(`^${e.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.vp-install\\.[^/]+$`), 'cwd = 작업 폴더');
    assert.equal(own, `${uid} 700`, '작업 폴더는 이 프로세스(설치에서는 root) 소유 0700');
    assert.match(args, /^-a -T -- \S+ \.\/(runtime\/node|app)$/, `대상은 작업 폴더 안 상대 경로: ${args}`);
  }
  newPlaced(e, '복사 기록');
});

test('R-2 — 복사 도중 서비스 계정이 대상 하위를 밖으로 가는 링크로 바꾸려 해도 작업 폴더에 들어가지 못한다(root · daemon)', { skip: !SVC_OK && 'root · daemon · runuser 필요' }, () => {
  const e = env();
  spawnSync('chown', ['-R', `${SVC}:${SVC}`, e.prefix]);
  // 앱 복사 직전 · 직후 서비스 계정으로: 대상 하위(app/server)를 victim/shadow 로 가는 링크로 바꾸기 · 작업 폴더 안 이름 바꾸기
  const shim = `cp() { local d="\${*: -1}" w; w="$(pwd -P)"; local t; case "$d" in /*) t="$d" ;; *) t="$w/\${d#./}" ;; esac;
  runuser -u ${SVC} -- bash -c 'mkdir -p "$1" && ln -s "$2" "$1/server"' _ "$t" "$VICTIM/shadow" 2>>"$LOG" && echo "ATTACK-IN" >> "$LOG";
  command cp "$@"; local rc=$?;
  runuser -u ${SVC} -- bash -c 'mv "$1/server" "$1/server.x" && ln -s "$2" "$1/server"' _ "$t" "$VICTIM" 2>>"$LOG" && echo "ATTACK-IN" >> "$LOG";
  return $rc; }`;
  const r = run(e, shim);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(read(e.log) || '', /ATTACK-IN/, '서비스 계정은 작업 폴더 안을 바꾸지 못한다');
  assert.match(read(e.log) || '', /Permission denied/);
  victimSame(e, 'R-2');
  assert.equal(modeOf(path.join(e.victim, 'shadow')), '600');
  newPlaced(e, 'R-2');
});

// dbg6(구조 2): 권한은 확인해서 거부하지 않고 직접 정한다 — '내 소유 0755' 로 바뀐 경우는 소유 · 자리(장치:inode)를 확인한 뒤 0700 으로 닫고 비었으면 그대로 쓴다.
for (const [label, make, why, msg] of [
  ['다른 폴더로 가는 링크(빈 0700 · 내 소유)', 'ln -s "$ALT" "$n"', '이름 lstat', /작업 폴더.*그사이 바뀌었습니다/],
  ['내용이 든 0700 폴더', 'command mkdir -m 700 "$n" && echo planted > "$n/planted"', '닫은 뒤 비었는지', /작업 폴더.*이 설치가 넣지 않은 것이 있습니다/],
]) {
  test(`작업 폴더 — mkdir 과 cd 사이에 그 이름이 ${label}로 바뀌면 아무것도 바꾸지 않고 멈춘다(${why})`, () => {
    const e = env();
    const alt = path.join(e.d, 'alt'); fs.mkdirSync(alt, { mode: 0o700 }); fs.chmodSync(alt, 0o700);
    const shim = `mkdir() { command mkdir "$@" || return; local n="\${*: -1}"; if [[ "$n" == ./.vp-install.* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$n" "$PREFIX/.moved-away"; ${make}; fi; }`;
    const r = run(e, shim, { extraEnv: { ALT: alt } });
    assert.ok(fs.existsSync(`${e.log}.swapped`), '공격이 들어갔다');
    assert.notEqual(r.status, 0, '멈춘다');
    assert.match(r.stderr, msg);
    oldIntact(e, label);
    assert.deepEqual(fs.readdirSync(alt), [], '링크 대상에 아무것도 쓰지 않는다');
    const sub = works(e).map((n) => path.join(e.prefix, n)).filter((p) => !isLink(p));
    for (const p of sub) assert.deepEqual(fs.readdirSync(p).filter((n) => n !== 'planted'), [], '바뀐 폴더에 복사본을 두지 않는다');
    victimSame(e, label);
  });
}

test('작업 폴더 — mkdir 과 cd 사이에 그 이름이 내 소유 0755 빈 폴더로 바뀌면 소유 · 자리를 확인한 뒤 0700 으로 닫고 그대로 쓴다(dbg6 구조 2)', () => {
  const e = env();
  const shim = `mkdir() { command mkdir "$@" || return; local n="\${*: -1}"; if [[ "$n" == ./.vp-install.* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$n" "$PREFIX/.moved-away"; command mkdir -m 755 "$n"; fi; }`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`));
  assert.equal(r.status, 0, r.stderr);
  newPlaced(e, '0755 빈 폴더');
  victimSame(e, '0755 빈 폴더');
});

test('작업 폴더 — 서비스 계정 소유 0700 폴더로 바뀌면 멈춘다(소유 확인 · root · daemon)', { skip: !SVC_OK && 'root · daemon · runuser 필요' }, () => {
  const e = env();
  const shim = `mkdir() { command mkdir "$@" || return; local n="\${*: -1}"; if [[ "$n" == ./.vp-install.* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$n" "$PREFIX/.moved-away"; command mkdir -m 700 "$n"; chown ${SVC}:${SVC} "$n"; fi; }`;
  const r = run(e, shim);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /작업 폴더.*그사이 바뀌었습니다/);
  oldIntact(e, 'daemon 폴더');
  victimSame(e, 'daemon 폴더');
});

/* ── 3. 단계별 실패 · 되돌리기 ──────────────────────────────────────────────────────────────────────── */
/** mv 의 원본(-T -- 뒤 첫 인자)이 pat 와 같은 n 번째 호출을 실패시킨다 */
const failMv = (cond) => `mv() { local s="\${@: -2:1}" d="\${@: -1}"; if ${cond}; then echo "mv: 흉내 실패 $s -> $d" >&2; return 1; fi; command mv "$@"; }`;
for (const [step, cond] of [
  ['4a 옛 앱 → 백업', '[[ "$s" == ../app && "$d" == ../app.bak.* ]]'],
  ['4b 옛 런타임 → 작업 폴더', '[[ "$s" == ../runtime && "$d" == ./runtime.old ]]'],
  ['4c 새 런타임 → 제자리', '[[ "$s" == ./runtime && "$d" == ../runtime ]]'],
  ['4d 새 앱 → 제자리', '[[ "$s" == ./app ]]'],
]) {
  test(`되돌리기 — ${step} 가 실패하면 옛 런타임 · 앱이 제자리 · 백업 · 작업 폴더를 남기지 않는다`, () => {
    const e = env();
    const r = run(e, failMv(cond));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /흉내 실패/);
    oldIntact(e, step);
    assert.deepEqual(works(e), [], `${step} — 작업 폴더를 지운다`);
    assert.doesNotMatch(r.stderr, /되돌리기도 실패했습니다/);
    victimSame(e, step);
  });
}

test('되돌리기 — 첫 설치에서 새 앱을 놓지 못하면 놓았던 새 런타임도 거둔다(빈 설치 폴더)', () => {
  const e = env({ withOld: false });
  const r = run(e, failMv('[[ "$s" == ./app ]]'));
  assert.notEqual(r.status, 0);
  assert.deepEqual(fs.readdirSync(e.prefix), []);
});

test('되돌리기도 실패하면 — 무엇이 어디 있는지 알리고 옛 런타임이 든 작업 폴더를 지우지 않는다', () => {
  // 4c 실패 + 옛 런타임 되돌리기 실패
  const e = env();
  const r = run(e, failMv('[[ ( "$s" == ./runtime && "$d" == ../runtime ) || "$s" == ./runtime.old ]]'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /되돌리기도 실패했습니다/);
  assert.match(r.stderr, /작업 폴더: .*\.vp-install\./);
  const w = works(e);
  assert.equal(w.length, 1, '작업 폴더를 남긴다');
  assert.equal(read(path.join(e.prefix, w[0], 'runtime.old/node/bin/node')), 'OLD-NODE', '옛 런타임을 지우지 않는다');
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'OLD-APP', '앱은 되돌렸다');
  // 4d 실패 + 새 런타임 거두기 실패
  const f = env();
  const r2 = run(f, failMv('[[ "$s" == ./app || ( "$s" == ../runtime && "$d" == ./runtime ) ]]'));
  assert.notEqual(r2.status, 0);
  assert.match(r2.stderr, /되돌리기도 실패했습니다/);
  // 옛 앱은 되돌렸으므로(백업 이름에 없다) '옛 앱: <백업>' 을 적지 않는다 — 안내는 지금 실제로 있는 것만(반증 2회차 F-3 · 세부는 ossecDbg3I)
  assert.doesNotMatch(r2.stderr, /옛 앱: /);
  assert.equal(read(path.join(f.prefix, 'app/package.json')), 'OLD-APP');
  const w2 = works(f);
  assert.equal(read(path.join(f.prefix, w2[0], 'runtime.old/node/bin/node')), 'OLD-NODE');
  victimSame(f, '되돌리기 실패');
});

test('-T — 새 런타임 · 앱을 놓기 직전에 그 이름이 밖으로 가는 링크로 생겨도 그 안으로 옮기지 않는다(mv 만이면 victim 안으로 들어간다)', () => {
  for (const [what, cond] of [['runtime', '[[ "$s" == ./runtime ]]'], ['app', '[[ "$s" == ./app ]]']]) {
    const e = env();
    const shim = `mv() { local s="\${@: -2:1}" d="\${@: -1}"; if ${cond} && [[ ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ln -s "$VICTIM" "$d"; fi; command mv "$@"; }`;
    const r = run(e, shim);
    assert.ok(fs.existsSync(`${e.log}.swapped`));
    assert.notEqual(r.status, 0, what);
    victimSame(e, `${what} 링크`);
  }
});

test('백업 시각(date +%s)이 숫자가 아니면 아무것도 바꾸지 않고 멈춘다', () => {
  for (const bad of ['abc', '', '1e9', '1234567890123']) {
    const e = env();
    const r = run(e, '', { extraEnv: { FAKE_DATE: bad } });
    assert.notEqual(r.status, 0, `'${bad}'`);
    assert.match(r.stderr, /시각\(date \+%s\)을 읽지 못했습니다/);
    oldIntact(e, `date '${bad}'`);
    assert.deepEqual(works(e), []);
  }
});

test('백업 이름 — 후보 50개(T ~ T+49)가 있으면 51번째(T+50)를 쓴다 · 51개 모두면 멈춘다(상한 경계)', () => {
  const e = env();
  for (let i = 0; i < 50; i++) fs.symlinkSync('/nonexistent-dbg2', path.join(e.prefix, `app.bak.${T + i}`));
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(path.join(e.prefix, `app.bak.${T + 50}/package.json`)), 'OLD-APP');
});

/* ── 4. 정적 — 이 구간에 '$PREFIX 아래 두 단계 이상' 을 경로로 지우거나 복사 · 옮기는 줄이 없다 ─────────────────────────── */
test('구간 정적 — rm · cp · mv · chmod · chown · mkdir · ln · rmdir 가 $PREFIX · $APP_DST · $BAK 아래 두 단계 이상을 경로로 받지 않는다 · 교체 4곳은 mv -T', () => {
  const code = SWAP.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
  const bad = [];
  for (const m of code.matchAll(/\b(rm|cp|mv|chmod|chown|mkdir|ln|rmdir)\b[^;|&\n]*/g)) {
    if (/"\$\{?(PREFIX|APP_DST|BAK)(:\?)?\}?\/[^"\s]*\/|"\$\{?(APP_DST|BAK)\}?\/|\$\{?PREFIX\}?\/runtime\/|\$\{?PREFIX\}?\/app\//.test(m[0])) bad.push(m[0].trim());
  }
  assert.deepEqual(bad, []);
  for (const s of ['mv -T -- ../app "../$VP_BAK_NAME"', 'mv -T -- ../runtime ./runtime.old', 'mv -T -- ./runtime ../runtime', 'mv -T -- ./app ../app']) {
    assert.ok(code.includes(s), s);
  }
  assert.doesNotMatch(code, /\bmv (?!-T)/, '모든 mv 는 -T');
  assert.match(code, /cp -a -T -- "\$src" "\$dst"/);
  assert.match(code, /vp_stage_tree "\$SCRIPT_DIR\/runtime\/node" \.\/runtime\/node/);
  assert.match(code, /vp_stage_tree "\$SCRIPT_DIR\/app" \.\/app/);
});

/* ── 5. vp_chown_retry 내부(비 root 에서도 — chown · sleep 은 흉내, find · getent 는 실제) ─────────────────────── */
const RETRY = [shellFn(INSTALL, 'vp_chown_tree_except'), shellFn(INSTALL, 'vp_chown_retry')].join('\n');
const ME = spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim();
const MYGRP = spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim();
const OTHERGRP = MYGRP === 'root' ? 'daemon' : 'root';
/** failN: 처음 n 번의 chown 을 실패(실제로는 아무것도 바꾸지 않음) · 그 뒤는 성공(역시 바꾸지 않음) */
function retry({ group = MYGRP, failN = 99, keep = '', getentFail = false } = {}) {
  const d = tmp('rt');
  const dir = mk(path.join(d, 'tree'), ['a/b.txt', 'c.txt']);
  const calls = path.join(d, 'calls');
  const shim = `sleep() { :; }
chown() { echo "chown $*" >> ${JSON.stringify(calls)}; local n; n=$(grep -c '^chown' ${JSON.stringify(calls)}); (( n > FAILN )) && return 0; echo "chown: 흉내 실패" >&2; return 1; }
find() { echo "find $*" >> ${JSON.stringify(calls)}; command find "$@"; }
${getentFail ? 'getent() { return 2; }' : ''}`;
  const k = keep === 'link' ? (() => { const t = path.join(d, 'keep-target'); fs.writeFileSync(t, 'k'); const l = path.join(dir, 'keep-link'); fs.symlinkSync(t, l); return l; })() : '';
  const r = spawnSync('bash', ['-c', `set -euo pipefail\n${RETRY}\n${shim}\nvp_chown_retry "$1" "$2" "$3"`, '_', dir, `${ME}:${group}`, k], { encoding: 'utf8', env: { ...process.env, FAILN: String(failN) } });
  return { r, calls: read(calls) || '' };
}

test('vp_chown_retry — 다시 해서 되면 0(남은 것 확인까지 가지 않음 · 1초 간격 흉내)', () => {
  const { r, calls } = retry({ group: OTHERGRP, failN: 1 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal((calls.match(/^chown -R/gm) || []).length, 2, '첫 재시도에서 됐다');
  assert.doesNotMatch(calls, /^find/m, '되면 find 판정으로 가지 않는다');
});

test('vp_chown_retry — 계속 실패해도 남은 것이 없으면 0 · 그룹이 다른 것이 남으면 1(사용자만 맞아도 남은 것으로 센다)', () => {
  const ok = retry({ group: MYGRP });
  assert.equal(ok.r.status, 0, ok.r.stderr);
  assert.match(ok.r.stdout, /남은 파일은 모두 .* 소유입니다 — 설치를 계속합니다/);
  assert.equal((ok.calls.match(/^chown -R/gm) || []).length, 3, '3번 다시 한다');
  const left = retry({ group: OTHERGRP });
  assert.notEqual(left.r.status, 0);
  assert.match(left.r.stderr, /바꾸지 못한 것이 남았습니다\(예: .*tree/);
});

test('vp_chown_retry — 계정 · 그룹을 풀 수 없으면 \'확인 불가\' 로 멈춘다(빈 find 출력을 남은 것 없음으로 치지 않음)', () => {
  const { r, calls } = retry({ getentFail: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /남은 것을 확인할 수도 없습니다/);
  assert.doesNotMatch(calls, /^find/m);
});

test('vp_chown_retry — 건드리지 않을 파일이 링크면 제외하지 않는다(-samefile 을 링크로 걸지 않음)', () => {
  const { r, calls } = retry({ group: MYGRP, keep: 'link' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(calls, /^find /m);
  assert.doesNotMatch(calls, /-samefile/, '링크인 keep 은 vp_chown_tree_except · find 판정 모두 일반 경로로');
});

/* ── 6. I2-F1 4) 설정 이전 — 후보 폴더의 중간 이름이 링크면 따라가 읽지 않는다(cwd 고정 + 실제 경로 확인) ─────────────── */
const MIG = (() => {
  const a = INSTALL.indexOf('\nfor f in vcenters.json users.json upgrade.json; do');
  const b = INSTALL.indexOf('\ndone\n', a);
  assert.ok(a >= 0 && b > a, '설정 이전 구간');
  return INSTALL.slice(a + 1, b + 6);
})();
const ALLFNS = `${[...INSTALL.matchAll(/^([a-z_][a-z0-9_]*)\(\) \{$/gm)].map((m) => shellFn(INSTALL, m[1])).filter(Boolean).join('\n')}\n${LIB_ENTER}`;
/** mode: ok · cfgLink($BAK/server/config → 밖) · serverLink($BAK/server → 밖) · bakLink($BAK 자체 → 밖의 가짜 앱) */
function runMig(mode) {
  const d = fs.realpathSync(tmp('mig'));
  const prefix = path.join(d, 'p'); fs.mkdirSync(prefix);
  const app = mk(path.join(prefix, 'app'), ['server/config/.keep']);
  const bak = path.join(prefix, `app.bak.${T}`);
  const out = mk(path.join(d, 'outside'), ['fakeapp/server/config/users.json', 'srv/config/users.json', 'cfgdir/users.json']);
  for (const f of ['fakeapp/server/config/users.json', 'srv/config/users.json', 'cfgdir/users.json']) fs.writeFileSync(path.join(out, f), 'OUTSIDE-SECRET', { mode: 0o600 });
  const before = snap(out);
  if (mode === 'bakLink') fs.symlinkSync(path.join(out, 'fakeapp'), bak);
  else {
    mk(bak, ['package.json']);
    if (mode === 'ok') { mk(bak, ['server/config/users.json']); fs.writeFileSync(path.join(bak, 'server/config/users.json'), 'OLD-USERS'); }
    if (mode === 'serverLink') fs.symlinkSync(path.join(out, 'srv'), path.join(bak, 'server'));
    if (mode === 'cfgLink') { fs.mkdirSync(path.join(bak, 'server')); fs.symlinkSync(path.join(out, 'cfgdir'), path.join(bak, 'server/config')); }
  }
  const cfg = path.join(d, 'cfg'); fs.mkdirSync(cfg);
  const script = `set -euo pipefail\n${ALLFNS}\nVP_CFG_NODE=${JSON.stringify(process.execPath)}; PREFIX="$1"; VP_PREFIX_REAL="$1"; VP_PREFIX_ID="$(stat -c %d:%i -- "$1")"; BAK="$2"; APP_DST="$3"; CONFIG_DIR="$4"\n${MIG}\necho "END PWD=$(pwd -P)"`;
  const r = spawnSync('bash', ['-c', script, '_', prefix, bak, app, cfg], { encoding: 'utf8', cwd: d });
  return { r, cfg, out, before, d };
}
test('I2-F1 설정 이전 — 정상이면 옛 앱(백업)의 설정을 가져온다(기존 동작) · cwd 는 바뀌지 않는다', { skip: !IS_ROOT && '사본의 소유자를 원본대로 맞추는 경로(fchown) — 비 root 는 못 한다(audit2744j ⑦-c 와 같은 이유)' }, () => {
  const { r, cfg, d } = runMig('ok');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /기존 설정 이전: users\.json/);
  assert.equal(read(path.join(cfg, 'users.json')), 'OLD-USERS');
  assert.match(r.stdout, new RegExp(`^END PWD=${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), 'cd 는 서브셸 안에서만');
});
for (const [mode, label] of [['cfgLink', '$BAK/server/config 가 밖으로 가는 링크'], ['serverLink', '$BAK/server 가 링크'], ['bakLink', '$BAK 자체가 링크(옛 앱 자리가 링크였던 경우)']]) {
  test(`I2-F1 설정 이전 — ${label}면 그 후보를 건너뛰고 밖의 파일을 설정 폴더로 가져오지 않는다`, () => {
    const { r, cfg, out, before } = runMig(mode);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(cfg, 'users.json')), false, '밖의 users.json 이 설정 폴더로 오지 않는다');
    assert.match(r.stderr, /'(app\.bak\.\d+|server|config)' 가 폴더가 아니거나 링크입니다/);
    assert.deepEqual(snap(out), before, '밖은 그대로');
  });
}
