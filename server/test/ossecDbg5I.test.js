/**
 * dbg5 I — install.sh 의 반증 4회차 M-1 · M-2 · L-1 ~ L-3.
 *
 *  M-1  (4회차가 만든 회귀) 고정 경로가 위 폴더 '/' 뒤에 '/' 를 또 이어 '//vmware-portal' 이 되어, 최상위 설치 경로(--prefix /vmware-portal · /data)에서
 *       pwd -P 와 글자가 어긋나 설치 · 재설치가 늘 멈췄다 → 푼 위 폴더의 끝 '/' 를 떼고 잇는다.
 *  M-2  작업 폴더 확인이 '%u %a' 를 "$EUID 700" 글자로 대조해, setgid 설치 폴더(물려받은 것 포함)에서 새 작업 폴더가 2700 이라 늘 멈추고 '침해' 를 안내했다
 *       → 소유자 + 접근 비트 0700 + setuid · sticky 없음(setgid 는 받는다).
 *  L-1  전제 알림 · 문서가 '시작 전 맞바꿈' 의 결과를 줄여 말했다(소유만이 아니라 runtime 삭제 · app 개명 · 새 꾸러미 · 전체 소유 넘김).
 *  L-2  멈춤 안내가 '들어간 곳이 다릅니다' 라면서 같은 경로를 보였다 → 들어간 곳과 고정할 실제 경로를 둘 다.
 *  L-3  되돌리기 실패 안내의 '제자리 runtime' 상태 갱신 네 곳을 지워도 시험이 몰랐다.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다. 최상위 경로는 호스트의 / 를 건드리지 않게 **사설 마운트 이름공간 + tmpfs 임시 루트 + chroot** 안에서
 *   교체 구간 줄을 그대로 돌린다(root 만 — 반증 4회차의 방법). 그 밖은 임시 폴더의 가짜 $PREFIX 에서.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const INSTALL = fs.readFileSync(path.join(ROOT, 'packaging/offline/install.sh'), 'utf8');
const LIB = path.join(ROOT, 'packaging/offline/release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg5i-'));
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
const SWAP = region('# 2) Runtime', '# 4) Config');
const DEPS = ['vp_check_prefix', 'vp_prefix_dir_ok', 'vp_prefix_parent_ok'].map((n) => shellFn(INSTALL, n)).join('\n');
const T = 1764900000;
const works = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.vp-install.'));

function env({ withOld = true, prefixMode = null, parentMode = null } = {}) {
  const d = tmp('e');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'app/package.json']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  const par = path.join(d, 'par'); fs.mkdirSync(par); fs.chmodSync(par, parentMode ?? 0o755);
  const prefix = path.join(par, 'p');
  if (withOld || prefixMode != null) { fs.mkdirSync(prefix); if (parentMode != null && (parentMode & 0o2000)) { /* setgid 는 mkdir 가 물려받는다 */ } else fs.chmodSync(prefix, prefixMode ?? 0o755); }
  if (prefixMode != null) fs.chmodSync(prefix, prefixMode);
  if (withOld) {
    mk(prefix, ['runtime/node/bin/node', 'app/package.json']);
    fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
    fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
  }
  return { d, pkg, par, prefix, log: path.join(d, 'log') };
}
/** given: --prefix 로 준 글자(없으면 e.prefix) — vp_check_prefix 로 정규화한 뒤 구간을 돈다(install.sh 앞부분과 같은 순서) */
function run(e, shim = '', { given = null } = {}) {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const script = `set -euo pipefail\numask 022\nsource ${JSON.stringify(LIB)}\n${DEPS}\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; LOG="$3"\nVP_PREFIX=""; vp_check_prefix "$PREFIX" || exit 9; PREFIX="$VP_PREFIX"\n${SWAP}\necho "BAK=$BAK"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, given ?? e.prefix, e.log], { encoding: 'utf8' });
}
function newPlaced(prefix, label) {
  assert.equal(read(path.join(prefix, 'runtime/node/bin/node')), 'NEW-NODE', `${label} — 새 런타임`);
  assert.equal(read(path.join(prefix, 'app/package.json')), 'NEW-APP', `${label} — 새 앱`);
  assert.deepEqual(works(prefix), [], `${label} — 작업 폴더를 남기지 않음`);
}

/* ── M-1 최상위 설치 경로 ───────────────────────────────────────────────────────────────────────────── */
// 고정 경로를 구하는 줄(들) — VP_PREFIX_REAL= 줄과, 바로 앞에 그 값을 만드는 VP_E= 줄이 있으면 함께
const REAL_LINES = (() => {
  const b0 = INSTALL.indexOf('\nVP_PREFIX_REAL=');
  assert.ok(b0 > 0, '고정 경로를 구하는 줄');
  const prev = INSTALL.lastIndexOf('\n', b0 - 1);
  const a = INSTALL.slice(prev + 1, b0).startsWith('VP_E="$(readlink -m') ? prev : b0;
  const b = INSTALL.indexOf('\n', b0 + 1);
  return INSTALL.slice(a + 1, b + 1);
})();
test('M-1 고정 경로 — 위 폴더가 / 여도 \'//이름\' 이 아니라 \'/이름\' (조각 실행 · 모든 계정)', () => {
  for (const [p, want] of [['/vmware-portal', '/vmware-portal'], ['/data', '/data'], ['/srv/portal', '/srv/portal']]) {
    const r = spawnSync('bash', ['-c', `set -euo pipefail\nPREFIX="$1"\n${REAL_LINES}\nprintf '%s' "$VP_PREFIX_REAL"`, '_', p], { encoding: 'utf8' });
    assert.equal(r.stdout, want, p);
  }
});

test('M-1 --prefix 의 다른 모양(끝 / · 연속 //) — vp_check_prefix 가 정규화한 뒤 고정 경로가 그 폴더와 같다 · . · .. 마디는 거부', () => {
  const chk = (g) => spawnSync('bash', ['-c', `${shellFn(INSTALL, 'vp_check_prefix')}\nVP_PREFIX=""; vp_check_prefix "$1" || exit 9; PREFIX="$VP_PREFIX"\n${REAL_LINES}\nprintf '%s|%s' "$PREFIX" "$VP_PREFIX_REAL"`, '_', g], { encoding: 'utf8' });
  for (const [g, want] of [['/vmware-portal/', '/vmware-portal'], ['//vmware-portal', '/vmware-portal'], ['/opt/vmware-portal/', '/opt/vmware-portal'], ['/opt//vmware-portal//', '/opt/vmware-portal'], ['/data', '/data']]) {
    const r = chk(g);
    assert.equal(r.status, 0, g);
    assert.equal(r.stdout, `${want}|${want}`, g);
  }
  for (const g of ['/opt/./vmware-portal', '/opt/../vmware-portal', '/opt/vmware-portal/..']) assert.equal(chk(g).status, 9, `${g} 는 거부`);
});

test('M-1 --prefix 의 다른 모양으로 실제 재설치 — 끝 / · 연속 // 를 준 경로도 끝까지 된다', () => {
  for (const suffix of ['/', '//']) {
    const e = env();
    const given = suffix === '/' ? `${e.prefix}/` : e.prefix.replace(/\/p$/, '//p//');
    const r = run(e, '', { given });
    assert.equal(r.status, 0, `${given}: ${r.stderr}`);
    newPlaced(e.prefix, given);
  }
});

const CAN_NS = IS_ROOT && spawnSync('unshare', ['-m', '--propagation', 'private', 'true']).status === 0 && spawnSync('chroot', ['--help']).status === 0;
/** 사설 마운트 이름공간 안 tmpfs 임시 루트에 chroot 해서 최상위 경로(/이름)로 구간을 돈다 — 호스트의 / 는 건드리지 않는다 */
function runTop(prefix, kind) {
  const w = tmp('top');
  fs.writeFileSync(path.join(w, 'lib.sh'), fs.readFileSync(LIB));
  fs.writeFileSync(path.join(w, 'deps.sh'), DEPS);
  fs.writeFileSync(path.join(w, 'region.sh'), SWAP);
  fs.writeFileSync(path.join(w, 'inner.sh'), `set -uo pipefail
PFX="$1"; KIND="$2"; E=/work
mkdir -p $E/pkg/runtime/node/bin $E/pkg/app; echo NEW-NODE > $E/pkg/runtime/node/bin/node; echo NEW-APP > $E/pkg/app/package.json
if [[ "$KIND" == old ]]; then mkdir -p "$PFX/runtime/node/bin" "$PFX/app"; echo OLD-NODE > "$PFX/runtime/node/bin/node"; echo OLD-APP > "$PFX/app/package.json"; fi
( set -euo pipefail
  date() { if [[ "\${1-}" == '+%s' ]]; then echo ${T}; else command date "$@"; fi; }
  SCRIPT_DIR="$E/pkg"; PREFIX="$PFX"
  source /w/lib.sh; source /w/deps.sh
  VP_PREFIX=""; vp_check_prefix "$PREFIX" || exit 9; PREFIX="$VP_PREFIX"
  source /w/region.sh
  echo "END rc=0" ) > /work/out.txt 2>&1
rc=$?
echo "rc=$rc"
echo "node=$(cat "\${PFX%/}/runtime/node/bin/node" 2>/dev/null || echo 없음) app=$(cat "\${PFX%/}/app/package.json" 2>/dev/null || echo 없음) bak=$(ls -d "\${PFX%/}"/app.bak.* 2>/dev/null | wc -l) work=$(ls -d "\${PFX%/}"/.vp-install.* 2>/dev/null | wc -l)"
cat /work/out.txt
`);
  const outer = `set -euo pipefail
W="$1"
mount --make-rprivate / 2>/dev/null || true
RT="$(mktemp -d "$W/root.XXXX")"; mount -t tmpfs tmpfs "$RT"
mkdir -p "$RT/usr" "$RT/dev" "$RT/w" "$RT/work" "$RT/etc" "$RT/proc" "$RT/tmp"
mount --bind /usr "$RT/usr"; mount --bind "$W" "$RT/w"; mount --rbind /dev "$RT/dev"; mount --bind /proc "$RT/proc" 2>/dev/null || true
for l in bin lib lib64 lib32 libx32 sbin; do
  if [[ -L /$l ]]; then ln -s "$(readlink /$l)" "$RT/$l"; elif [[ -d /$l ]]; then mkdir -p "$RT/$l"; mount --bind "/$l" "$RT/$l"; fi
done
cp /etc/passwd /etc/group "$RT/etc/"
chroot "$RT" /bin/bash /w/inner.sh "$2" "$3"`;
  return spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', outer, '_', w, prefix, kind], { encoding: 'utf8' });
}
test('M-1 최상위 설치 경로(/vmware-portal · /data · 끝 / 를 준 /vmware-portal/) — 재설치 · 첫 설치가 끝까지 된다(사설 이름공간 · tmpfs 루트)', { skip: !CAN_NS && 'root · unshare -m · chroot 필요' }, () => {
  for (const [p, kind] of [['/vmware-portal', 'old'], ['/vmware-portal', 'first'], ['/data', 'old'], ['/vmware-portal/', 'old']]) {
    const r = runTop(p, kind);
    assert.equal(r.status, 0, `${p} ${kind}: ${r.stderr}`);
    assert.match(r.stdout, /^rc=0$/m, `${p} ${kind}: ${r.stdout}`);
    assert.match(r.stdout, /^node=NEW-NODE app=NEW-APP bak=(1|0) work=0$/m, `${p} ${kind}: ${r.stdout}`);
    if (kind === 'old') assert.match(r.stdout, / bak=1 /, '재설치는 백업 하나');
  }
});

test('L-2 멈춤 안내 — 들어간 곳과 고정할 실제 경로를 둘 다 보인다', () => {
  const e = env();
  const shim = 'readlink() { if [[ "${1-}" == -m ]]; then echo "/elsewhere-dbg5"; return 0; fi; command readlink "$@"; }';
  const r = run(e, shim);
  assert.notEqual(r.status, 0);
  const m = r.stderr.match(/들어간 곳\((.*?)\)이 고정할 실제 경로\((.*?)\)와 다릅니다/);
  assert.ok(m, r.stderr);
  assert.equal(m[1], fs.realpathSync(e.prefix));
  assert.equal(m[2], '/elsewhere-dbg5/p');
  assert.notEqual(m[1], m[2]);
});

/* ── M-2 setgid 설치 폴더 ───────────────────────────────────────────────────────────────────────────── */
test('M-2 setgid 설치 폴더(직접 · 위 폴더에서 물려받음) — 재설치 · 첫 설치가 끝까지 되고 작업 폴더가 남지 않는다', () => {
  const cases = [
    ['설치 폴더 2755 · 재설치', { prefixMode: 0o2755 }],
    ['위 폴더 2755 에서 물려받음 · 재설치', { parentMode: 0o2755 }],
    ['위 폴더 2755 에서 물려받음 · 첫 설치', { parentMode: 0o2755, withOld: false }],
  ];
  for (const [label, opt] of cases) {
    const e = env(opt);
    const r = run(e);
    assert.equal(r.status, 0, `${label}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /그사이 바뀌었습니다/, label);
    newPlaced(e.prefix, label);
    assert.ok(fs.statSync(e.prefix).mode & 0o2000, `${label} — 설치 폴더에 setgid 가 있었다(시험 전제)`);
  }
});

test('M-2 작업 폴더 권한 판정 — 소유자 · 접근 비트 0700 · setuid/sticky 없음(setgid 는 받음)', () => {
  const fn = shellFn(region('# 2) Runtime', '# 4) Config'), 'vp_work_mode_ok');
  assert.ok(fn, 'vp_work_mode_ok');
  const d = tmp('wm');
  const judge = (mode) => {
    const w = path.join(d, `w${mode.toString(8)}`); fs.mkdirSync(w); fs.chmodSync(w, mode);
    return spawnSync('bash', ['-c', `${fn}\ncd "$1" && vp_work_mode_ok`, '_', w]).status;
  };
  assert.equal(judge(0o700), 0, '0700');
  assert.equal(judge(0o2700), 0, '2700(setgid) 받음');
  for (const m of [0o750, 0o755, 0o710, 0o701, 0o1700, 0o4700, 0o600]) assert.equal(judge(m), 1, m.toString(8));
});

/* ── L-3 되돌리기 실패 안내의 '제자리 runtime' — 상태 갱신 네 곳 ──────────────────────────────────────── */
const failMv = (cond) => `mv() { local s="\${@: -2:1}" d="\${@: -1}"; if ${cond}; then echo "mv: 흉내 실패 $s -> $d" >&2; return 1; fi; command mv "$@"; }`;
for (const [label, cond, want, actual] of [
  ['4c 실패 + 옛 런타임 되돌리기 실패 — 4b 뒤 "없음"', '[[ ( "$s" == ./runtime && "$d" == ../runtime ) || "$s" == ./runtime.old ]]', /runtime = 이 설치가 둔 것 없음/, null],
  ['4c 실패 + 앱 되돌리기 실패 — 4c 되돌리기 뒤 "옛 런타임"', '[[ ( "$s" == ./runtime && "$d" == ../runtime ) || "$s" == ../app.bak.* ]]', /runtime = 옛 런타임 /, 'OLD-NODE'],
  ['4d 실패 + 옛 런타임 되돌리기 실패 — 4d 빼기 뒤 "없음"', '[[ "$s" == ./app || "$s" == ./runtime.old ]]', /runtime = 이 설치가 둔 것 없음/, null],
  ['4d 실패 + 앱 되돌리기 실패 — 4d 되돌리기 뒤 "옛 런타임"', '[[ "$s" == ./app || "$s" == ../app.bak.* ]]', /runtime = 옛 런타임 /, 'OLD-NODE'],
]) {
  test(`L-3 ${label}`, () => {
    const e = env();
    const r = run(e, failMv(cond));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /되돌리기도 실패했습니다/);
    const line = r.stderr.split('\n').find((l) => l.includes('제자리(이 설치가 마지막으로 둔 것 기준)')) || '';
    assert.match(line, want, line);
    assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), actual, '안내가 실제와 같다');
  });
}

/* ── L-1 알림 문구 · 정적 ─────────────────────────────────────────────────────────────────────────────── */
test('L-1 전제 알림 · 문서 — 시작 전 맞바꿈의 결과(runtime 지움 · app 개명 · 새 꾸러미 · 전체 소유 넘김 · 바깥 작용)를 사실대로', { skip: !IS_ROOT && '다른 계정 소유 위 폴더를 만들어야 한다' }, () => {
  const e = env();
  fs.chownSync(e.par, 65534, 65534);
  const r = run(e);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /설치가 \*\*시작되기 전에\*\* 설치 폴더 이름 자리에/);
  assert.match(r.stdout, /runtime 을 지우고 app 을 app\.bak\.<초> 로 바꾼 뒤 새 꾸러미를 놓고 그 폴더 전체의 소유를 서비스 계정에 넘깁니다\(설치 폴더 밖 작용\)/);
  assert.match(r.stdout, /자리를 고정한 뒤의 이름 맞바꿈.*바깥에 작용하지 않지만/);
  const doc = fs.readFileSync(path.join(ROOT, 'packaging/offline/OFFLINE-INSTALL.md'), 'utf8');
  assert.match(doc, /전체의 소유를 서비스 계정에 넘긴다\*\*\(설치 폴더 밖 작용/);
  assert.match(doc, /setgid 가 있어도/);
  assert.doesNotMatch(doc, /그 조건을 맞춘 폴더면 그 폴더의 소유를 서비스 계정에 넘긴다/, '줄여 말한 옛 문장');
});

test('정적 — 교체 구간의 정리 · 되돌리기 함수(vp_work_abort · vp_work_stuck · vp_undo_app)도 $PREFIX · $APP_DST · $BAK 를 경로로 바꾸지 않는다', () => {
  const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  for (const n of ['vp_work_abort', 'vp_work_stuck', 'vp_undo_app', 'vp_work_mode_ok']) {
    const fn = shellFn(SWAP, n);
    assert.ok(fn, n);
    const bad = [...strip(fn).matchAll(/(?:^|[;&|(!{]\s*|then\s+|else\s+|\s)(rm|cp|mv|chmod|chown|mkdir|ln|rmdir)\b[^;|&\n]*/gm)].map((m) => m[0]).filter((c) => /"\$\{?(PREFIX|APP_DST|BAK)\b/.test(c));
    assert.deepEqual(bad, [], n);
  }
  assert.doesNotMatch(strip(SWAP), /"\$EUID 700"/, '작업 폴더 권한을 글자로 대조하지 않는다(M-2)');
});
