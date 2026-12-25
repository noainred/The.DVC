/**
 * dbg3 I — install.sh 2) 3) 교체 구간의 반증 2회차 낮음 항목(F-1 · F-2 · F-3 · 전제 알림).
 *
 *  F-1  $PREFIX 에 들어간 뒤의 `pwd -P` 대조(구한 실제 경로 = 들어간 곳)를 빼도 시험이 몰랐다(변이 X1 생존) — 그 상황을 만들어 고정한다.
 *  F-2  root 로만 도는 시험(작업 폴더 진입 불가 · 소유 확인 · chown 재시도)이 비 root CI 에서 건너뛰어졌다 — ci.yml 에 root 단계를 두고 그 단계를 고정한다.
 *  F-3  vp_work_stuck 이 이미 되돌려 없는 runtime.old 를 안내했다 — 갈래마다 안내가 가리키는 것이 실제로 있는지 본다.
 *  전제 알림  교체의 방어는 $PREFIX 의 위 폴더들이 root 소유(그룹 · 기타 쓰기 없음)일 때 성립한다 — 아니면 멈추지 않고 ⚠ 한 줄.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다 — 실제 줄을 구간으로 잘라 임시 폴더의 가짜 $PREFIX 에서 돌린다(ossecDbg2I 와 같은 방식).
 */
import './_isolateConfig.js';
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
const LIB = path.join(ROOT, 'packaging/offline/release-verify-lib.sh');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
// 위 폴더 소유를 보는 시험이 있어 상자(_isolateConfig 의 0700 폴더) 밖의 원래 임시 폴더를 쓴다
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg3i-'));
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
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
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

function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
// dbg4: 구간이 부르는 위쪽 함수(들어간 설치 폴더 다시 보기 · 위 길 판정)를 앞에 붙여 실행한다 — 구간 텍스트 자체는 그대로(정적 검사용)
// dbg10 I: vp_enter_child · vp_prefix_parent_ok 는 release-verify-lib.sh 로 옮겼다(uninstall.sh 와 같은 함수 하나) — 구간만 떼어 돌릴 때 그 정의를 붙인다
const LIBTXT = fs.readFileSync(LIB, 'utf8');
const SWAP = `${shellFn(INSTALL, 'vp_prefix_dir_ok')}\n${shellFn(LIBTXT, 'vp_enter_child')}\n${libSigText(LIBTXT)}${region('# 2) Runtime', '# 4) Config')}`;   // 반증 13회차 I: 교체 구간은 lib 의 신호 표를 쓴다(_libSigs.js)
// 사용자 결정 D1(dbg10): 위 길 판정은 install.sh 맨 앞(서명 확인 · 계정 단계 전)으로 옮겼다 — 그 블록을 그대로 꺼내 구간 앞에 붙인다
const GATE = (() => { const a = INSTALL.indexOf('\nVP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?\n'); assert.ok(a > 0, '위 길 판정 블록'); return INSTALL.slice(a + 1, INSTALL.indexOf('\nfi\n', a + 1) + 4); })();
const T = 1764900000;
function env({ withOld = true } = {}) {
  const d = tmp('e');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'app/package.json']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  const prefix = path.join(d, 'p'); fs.mkdirSync(prefix); fs.chmodSync(prefix, 0o755);
  if (withOld) {
    mk(prefix, ['runtime/node/bin/node', 'app/package.json']);
    fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
    fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
  }
  return { d, pkg, prefix, log: path.join(d, 'log') };
}
/** lib: release-verify-lib.sh 를 install.sh 처럼 먼저 source 한다(판정 함수 vp_path_controllers). gate: 맨 앞 위 길 판정(D1)을 구간 앞에 붙인다 · allow: --allow-shared-parent */
function run(e, shim = '', { lib = false, extraEnv = {}, gate = false, allow = false } = {}) {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const src = lib ? `source ${JSON.stringify(LIB)}\n` : '';
  const g = gate ? `ALLOW_SHARED_PARENT=${allow ? 1 : 0}\n${GATE}\n` : '';
  const script = `set -euo pipefail\numask 022\n${src}${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; LOG="$3"\n${g}${SWAP}\necho "BAK=$BAK"\necho "PWD=$(pwd -P)"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, e.prefix, e.log], { encoding: 'utf8', env: { ...process.env, ...extraEnv } });
}
const works = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.vp-install.'));
function oldIntact(e, label) {
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'OLD-NODE', `${label} — 옛 런타임 제자리`);
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'OLD-APP', `${label} — 옛 앱 제자리`);
}
function newPlaced(e, label) {
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'NEW-NODE', `${label} — 새 런타임`);
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'NEW-APP', `${label} — 새 앱`);
  assert.deepEqual(works(e.prefix), [], `${label} — 작업 폴더를 남기지 않음`);
}

/* ── F-1 $PREFIX 에 들어간 뒤의 실제 경로 대조 ─────────────────────────────────────────────────────── */
// dbg6(구조 1): 들어간 곳 판정은 경로 글자(pwd -P · readlink) 대신 이름 lstat + 장치:inode(vp_enter_child) — F-1 의 두 경우를 그 꼴로 다시 본다.
test('F-1 설치 폴더 이름이 링크면(시작 때 확인 뒤 바뀜) — 작업 폴더도 만들지 않고 아무것도 바꾸지 않은 채 멈춘다', () => {
  const e = env();
  const real = path.join(e.d, 'real');
  fs.renameSync(e.prefix, real);
  fs.symlinkSync(real, e.prefix);
  const before = snap(real);
  const r = run(e);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /설치 폴더\(.*\)로 들어가지 못했습니다 — 그 이름이 폴더가 아니거나 링크이거나/);
  assert.doesNotMatch(r.stderr, /작업 폴더/, '작업 폴더 단계까지 가지 않는다');
  assert.deepEqual(snap(real), before, '링크 대상은 그대로(작업 폴더 · 백업 없음)');
});

test('F-1 이름을 lstat 한 직후 · 들어가기 전에 그 이름이 다른 곳으로 가는 링크로 바뀌면 — 두 곳 모두 그대로 두고 멈춘다(장치:inode)', () => {
  const e = env();
  const other = mk(path.join(e.d, 'other'), ['keep/f']);
  const beforeReal = snap(e.prefix); const beforeOther = snap(other);
  // vp_enter_child 의 첫 stat(이름 lstat) 직후에 설치 폴더 이름을 other 로 가는 링크로 바꾼다(전제 밖 — 위 폴더를 쓸 수 있는 계정의 맞바꿈 흉내)
  const shim = `stat() { command stat "$@"; local rc=$?; if [[ "\${*: -1}" == ./p && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$PREFIX" "$PREFIX.real"; ln -s ${JSON.stringify(other)} "$PREFIX"; fi; return $rc; }`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`), '맞바꿈이 일어났다');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /설치 폴더\(.*\)로 들어가지 못했습니다/);
  assert.deepEqual(snap(`${e.prefix}.real`), beforeReal, '원래 설치 폴더 그대로');
  assert.deepEqual(snap(other), beforeOther, '바뀐 링크가 가리키는 곳에도 작업 폴더 · 백업을 만들지 않는다');
});

/* ── F-3 되돌리기까지 실패한 갈래마다 — 안내가 가리키는 것이 실제로 있다 · 작업 폴더에 있는 것은 모두 안내에 있다 ───────────── */
const failMv = (cond) => `mv() { local s="\${@: -2:1}" d="\${@: -1}"; if ${cond}; then echo "mv: 흉내 실패 $s -> $d" >&2; return 1; fi; command mv "$@"; }`;
const STUCK = [
  ['4b 실패 + 앱 되돌리기 실패', '[[ ( "$s" == ../runtime && "$d" == ./runtime.old ) || "$s" == ../app.bak.* ]]'],
  ['4c 실패 + 옛 런타임 되돌리기 실패', '[[ ( "$s" == ./runtime && "$d" == ../runtime ) || "$s" == ./runtime.old ]]'],
  ['4c 실패 + 앱 되돌리기 실패', '[[ ( "$s" == ./runtime && "$d" == ../runtime ) || "$s" == ../app.bak.* ]]'],
  ['4d 실패 + 새 런타임 거두기 실패', '[[ "$s" == ./app || ( "$s" == ../runtime && "$d" == ./runtime ) ]]'],
  ['4d 실패 + 옛 런타임 되돌리기 실패', '[[ "$s" == ./app || "$s" == ./runtime.old ]]'],
  ['4d 실패 + 앱 되돌리기 실패(반증 F-3 갈래)', '[[ "$s" == ./app || "$s" == ../app.bak.* ]]'],
];
const NAME_OF = { 'runtime.old': /runtime\.old\(옛 런타임\)/, runtime: /(^|· )runtime\(새 꾸러미의 런타임 복사본\)/, app: /(^|· )app\(새 꾸러미의 앱 복사본\)/ };
for (const [label, cond] of STUCK) {
  test(`F-3 되돌리기도 실패 — ${label}: 안내의 옛 앱 · 작업 폴더 · 그 안의 이름이 실제와 같다`, () => {
    const e = env();
    const r = run(e, failMv(cond));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /되돌리기도 실패했습니다/, label);
    const bakLine = r.stderr.match(/^ {2}옛 앱: (\S+) \(/m);
    const bak = fs.readdirSync(e.prefix).filter((n) => n.startsWith('app.bak.'));
    if (bakLine) assert.ok(exists(bakLine[1]), `${label} — 안내한 옛 앱 자리(${bakLine[1]})가 있다`);
    assert.equal(!!bakLine, bak.length === 1, `${label} — 백업이 남았으면 안내하고, 없으면 안내하지 않는다`);
    if (bak.length) assert.equal(read(path.join(e.prefix, bak[0], 'package.json')), 'OLD-APP');
    const wl = r.stderr.match(/^ {2}작업 폴더: (\S+) \(root 전용(?:\) — 안에 (.+)| — 비어 있음\))$/m);
    assert.ok(wl, `${label} — 작업 폴더 줄: ${r.stderr}`);
    assert.ok(fs.statSync(wl[1]).isDirectory(), `${label} — 안내한 작업 폴더가 있다`);
    const inside = fs.readdirSync(wl[1]).sort();
    if (!wl[2]) assert.deepEqual(inside, [], `${label} — '비어 있음' 이면 비어 있다`);
    for (const [n, re] of Object.entries(NAME_OF)) {
      assert.equal(re.test(wl[2] || ''), inside.includes(n), `${label} — ${n}: 안내 ${re.test(wl[2] || '')} · 실제 ${inside.includes(n)} (${inside.join(',')})`);
    }
    // 옛 런타임은 어디엔가 남아 있다(지우지 않는다)
    const oldRt = [path.join(e.prefix, 'runtime/node/bin/node'), path.join(wl[1], 'runtime.old/node/bin/node')].filter((p) => read(p) === 'OLD-NODE');
    assert.equal(oldRt.length, 1, `${label} — 옛 런타임은 정확히 한 곳에`);
  });
}

/* ── 위 길 판정 — 사용자 결정 D1(dbg10 I): 기본은 아무것도 바꾸지 않고 멈춘다 · --allow-shared-parent 면 알리고 계속(예전 동작) ─────────── */
const PARENT_WARN = /^⚠ 설치 폴더의 위 길\(.*\)을 root 말고 다른 계정도 바꿀 수 있습니다 — /m;
const PARENT_STOP = /^✖ 설치 폴더의 위 길\(.*\)을 root 말고 다른 계정도 바꿀 수 있어 설치를 멈춥니다 — .*아무것도 바꾸지 않았습니다\.$/m;
/** 이 시험의 임시 폴더 아래 설치 폴더의 위 길이 root 전용인가(같은 판정 함수 — release-verify-lib.sh) — 아니면 '조용' 시험의 전제가 없다 */
const baseRootOnly = IS_ROOT && spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\nvp_prefix_parent_ok "$1"`, '_', path.join(BASE, 'p')]).status === 0;

test('위 길 판정 — 위 길이 root 전용(바로 위 폴더 0755 · 그 위 sticky 폴더의 root 항목은 괜찮음)이면 조용히 끝까지', { skip: !baseRootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다' }, () => {
  const e = env();
  const r = run(e, '', { lib: true, gate: true });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /위 길|위 폴더/);
  newPlaced(e, 'root 위 폴더');
});

test('위 길 판정 — 다른 계정이 바꿀 수 있으면(바로 위 sticky 1777 · 1775 · 다른 계정 소유 · 그룹 쓰기 · 더 위가 다른 계정 · 남의 폴더 안 링크) 기본은 아무것도 바꾸지 않고 멈추고, --allow-shared-parent 면 ⚠ 하나 · 끝까지', () => {
  const cases = [];
  if (IS_ROOT) {
    cases.push(['바로 위 폴더가 sticky 1777(반증 3회차 M-1 — 예전에는 조용했다)', (e) => fs.chmodSync(e.d, 0o1777)]);
    cases.push(['바로 위 폴더가 sticky 1775(그룹 쓰기)', (e) => fs.chmodSync(e.d, 0o1775)]);
    cases.push(['다른 계정 소유', (e) => fs.chownSync(e.d, 65534, 65534)]);
    cases.push(['root 소유 · 그룹 쓰기', (e) => fs.chmodSync(e.d, 0o775)]);
    cases.push(['더 위 폴더가 다른 계정 소유', (e) => { const up = path.dirname(e.d); const mid = path.join(up, `mid${++seq}`); fs.mkdirSync(mid); fs.chmodSync(mid, 0o755); const nd = path.join(mid, 'e'); fs.renameSync(e.d, nd); fs.chownSync(mid, 65534, 65534); e.d = nd; e.pkg = path.join(nd, 'pkg'); e.prefix = path.join(nd, 'p'); e.log = path.join(nd, 'log'); }]);
    // 반증 3회차 L-1: 준 경로가 '다른 계정 소유 폴더 안의 링크' 를 지난다(실제 경로의 위 폴더는 root 0755) — 예전에는 실제 경로만 봐 조용했다
    cases.push(['남의 폴더 안 링크를 지나는 경로(L-1)', (e) => { const up = path.dirname(e.d); const a = path.join(up, `a${++seq}`); fs.mkdirSync(a); fs.chmodSync(a, 0o755); fs.symlinkSync(e.d, path.join(a, 'b')); fs.chownSync(a, 65534, 65534); e.prefix = path.join(a, 'b', 'p'); }]);
  } else {
    cases.push(['이 계정 소유(비 root)', () => {}]);
  }
  for (const [label, prep] of cases) {
    // ① 기본 — 멈춘다(작업 폴더도 만들지 않는다 · 옛 런타임 · 앱 그대로)
    const s0 = env();
    prep(s0);
    const r0 = run(s0, '', { lib: true, gate: true });
    assert.equal(r0.status, 1, `${label} — 기본은 멈춘다: ${r0.stdout}`);
    assert.match(r0.stderr, PARENT_STOP, label);
    assert.ok(r0.stderr.includes(`위 길(${path.dirname(s0.prefix)} 쪽)`), `${label} — 준 경로의 위 폴더를 적는다`);
    assert.match(r0.stderr, /--allow-shared-parent 를 더해 다시 실행하세요/, `${label} — 우회 방법을 알린다`);
    assert.doesNotMatch(r0.stdout, /^BAK=/m, `${label} — 교체 구간에 들어가지 않는다`);
    oldIntact(s0, label);
    assert.deepEqual(works(s0.prefix), [], `${label} — 작업 폴더를 만들지 않는다`);
    // ② --allow-shared-parent — 예전처럼 알리고 끝까지
    const e = env();
    prep(e);
    const r = run(e, '', { lib: true, gate: true, allow: true });
    assert.equal(r.status, 0, `${label} — 우회 인자면 계속: ${r.stderr}`);
    assert.match(r.stdout, PARENT_WARN, label);
    assert.equal((r.stdout.match(/^⚠ 설치 폴더의 위 길/gm) || []).length, 1, `${label} — ⚠ 하나`);
    assert.ok(r.stdout.includes(`위 길(${path.dirname(e.prefix)} 쪽)`), `${label} — 준 경로의 위 폴더를 적는다`);
    assert.match(r.stdout, /SELinux 라벨 복원\(restorecon\)과 서비스 단위가 실행하는 경로는 그 이름을 따릅니다/, `${label} — 남는 전제를 사실대로`);
    newPlaced(e, label);
  }
});

test('위 길 판정 — install.sh 는 release-verify-lib.sh 가 없으면 아무것도 바꾸기 전에 멈추고, 판정은 잠금 뒤(잠금 아래) · 서명 확인 · 계정 단계 · 자리 고정보다 앞이다(정적)', () => {
  const at = (needle) => { const i = INSTALL.indexOf(needle); assert.ok(i > 0, needle); return i; };
  // 반증 11회차 I L4: 꾸러미 확인 목록은 VP_PKG_FILES 배열 하나(목록 자체는 ossecDbg10I '반증 11회차 L4' 가 build-package.sh 와 대조한다)
  const need = at('for VP_E in "${VP_PKG_FILES[@]}"; do');
  const src = at('source "$SCRIPT_DIR/release-verify-lib.sh"');
  const chk = at('VP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?');
  const lock = at('vp_install_lock "$VP_SELF" "${VP_ARGV[@]}" || exit 1');
  const sig = at('if ! verify_release_package "$PREFIX"');
  const user = at('useradd --system --no-create-home --shell /sbin/nologin');
  const real = at('vp_enter_child "${PREFIX##*/}"');
  const work = at('VP_WORK=""');
  // 반증 12회차 I: 잠금을 lib 를 읽자마자로 옮겼다(예전: 위 길 판정 뒤) — 위 길 판정은 잠금을 쥔 셸이 다시 실행한 자식이 잠금 아래에서 한 번 한다. 바꾸기 전인 것은 그대로.
  assert.ok(need < src && src < lock && lock < chk && chk < sig && sig < user && user < real && real < work, `순서 ${need} < ${src} < ${lock} < ${chk} < ${sig} < ${user} < ${real} < ${work}`);
  assert.equal(INSTALL.split('vp_prefix_parent_ok "$PREFIX"').length - 1, 1, '판정은 한 번(교체 구간에서 다시 하지 않는다 — root 전용 길은 판정 뒤에도 그대로)');
  assert.match(GATE, /if \[\[ \$ALLOW_SHARED_PARENT -ne 1 \]\]; then[\s\S]*?exit 1\n  fi/, '기본은 멈춘다');
  assert.match(INSTALL, /--allow-shared-parent\) ALLOW_SHARED_PARENT=1; shift ;;/);
  assert.doesNotMatch(INSTALL, /vp_path_root_only "\$VP_E"/, 'sticky 를 받는 옛 판정(vp_path_root_only)으로 설치 폴더의 위를 보지 않는다');
  assert.doesNotMatch(INSTALL, /^vp_prefix_parent_ok\(\) \{|^vp_enter_child\(\) \{/m, '판정 함수는 release-verify-lib.sh 하나(복제 없음)');
  const doc = fs.readFileSync(path.join(ROOT, 'packaging/offline/OFFLINE-INSTALL.md'), 'utf8');
  assert.match(doc, /바로 위 폴더는 sticky\(`\/tmp` 같은 1777\)여도 해당한다/, '설치 문서 — sticky 도 해당');
  assert.match(doc, /install\.sh 는 \*\*아무것도 바꾸지 않고\s+멈춘다\*\*/, '설치 문서 — 기본은 멈춘다(D1)');
  assert.match(doc, /`--allow-shared-parent`/);
  assert.doesNotMatch(doc, /sticky 폴더는 괜찮음/, '틀린 옛 문장이 남지 않는다');
  assert.doesNotMatch(doc, /⚠ 로 알리고 설치는 계속한다/, 'D1 전의 옛 문장이 남지 않는다');
});

/* ── F-2 root 로만 도는 설치 시험을 CI 에서 돌린다 ─────────────────────────────────────────────────── */
test('F-2 ci.yml — 의존성을 깐 job 안에서 설치 스크립트 시험을 root 로 돌리고 건너뛴 시험이 있으면 실패한다', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  // v3.87.5: 서버 단위테스트는 샤드 job(server-tests)으로 나갔다 — root 단계는 server-and-web job 의 '의존성 설치' 뒤에 있으면 된다(예전: 같은 job 의 서버 단위테스트 뒤)
  const job = ci.indexOf('\n  server-and-web:');
  const after = ci.slice(job + 1).search(/\n  [A-Za-z0-9_-]+:\n/);   // 다음 job 머리
  const jobEnd = after < 0 ? ci.length : job + 1 + after;
  const deps = ci.indexOf('- name: 의존성 설치', job);
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  const next = ci.indexOf('\n      - ', a + 1);
  assert.ok(job > 0 && deps > job && a > deps && a < jobEnd, 'server-and-web job 의 의존성 설치 뒤에 있다');
  const step = ci.slice(a, next);
  assert.match(step, /working-directory: server/);
  assert.match(step, /set -o pipefail/, 'tee 로 받아도 시험 실패가 단계 실패가 된다');
  assert.match(step, /sudo env "PATH=\$PATH" node --test --test-reporter=tap --import \.\/test\/_isolateConfig\.js --experimental-sqlite/);
  for (const f of ['test/ossecDbg1I.test.js', 'test/ossecDbg2I.test.js', 'test/ossecDbg3I.test.js', 'test/ossecDbg4I.test.js', 'test/ossecDbg5I.test.js', 'test/ossecDbg6I.test.js']) assert.ok(step.includes(f), f);
  assert.doesNotMatch(step, /continue-on-error/);
  // 단계의 셸을 그대로 돌린다 — sudo 를 흉내 내 가짜 TAP 출력을 주고 끝 코드를 본다(건너뜀이 조용히 지나가지 않는가)
  const lines = step.split('\n');
  const at = lines.findIndex((l) => /^ {8}run: \|$/.test(l));
  assert.ok(at > 0, 'run: | 블록');
  const body = [];
  for (const l of lines.slice(at + 1)) { if (l.trim() && !l.startsWith(' '.repeat(10))) break; body.push(l.slice(10)); }
  const d = tmp('ci');
  // 반증 16회차 I16-6: 관문은 건너뜀 0 에 더해 돈 시험 수 하한(min_pass)과 '파일 이름 줄 없음' 도 본다 — 가짜 TAP 의 통과 수는 기본으로 하한 이상
  const minPass = Number(/\n {10}min_pass=(\d+)\n/.exec(step)?.[1]);
  assert.ok(minPass > 12, `돈 시험 수 하한이 목록 파일 수보다 크다: ${minPass}`);
  const tap = (skipped, pass = minPass, lines = 'ok 1 - a\n') => `TAP version 13\n${lines}1..1\n# tests ${pass}\n# pass ${pass}\n# fail 0\n${skipped == null ? '' : `# skipped ${skipped}\n`}# todo 0\n`;
  const runStep = (out, rc = 0) => {
    fs.writeFileSync(path.join(d, 'fake.tap'), out);
    const shim = `sudo() { cat "$FAKE_TAP"; return ${rc}; }`;
    return spawnSync('bash', ['-e', '-c', `${shim}\n${body.join('\n')}`], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: d, FAKE_TAP: path.join(d, 'fake.tap') } }).status;
  };
  assert.equal(runStep(tap(0)), 0, '건너뜀 0 · 실패 0 → 통과');
  assert.equal(runStep(tap(3)), 1, '건너뜀 3 → 실패');
  assert.equal(runStep(tap(10)), 1, '건너뜀 10 → 실패');
  assert.equal(runStep(tap(null)), 1, '# skipped 줄이 없으면 → 실패');
  assert.notEqual(runStep(tap(0), 1), 0, '시험이 실패(끝 코드 1)하면 tee 를 지나도 → 실패');
  // 반증 16회차 I16-6 — 이름 거름으로 시험이 하나도 돌지 않은 꼴(node 22: 파일마다 'ok N - test/<파일>' 한 줄 · # pass = 파일 수 · # skipped 0)은 실패
  const filtered = Array.from({ length: 12 }, (_, i) => `ok ${i + 1} - test/ossecDbg${i}I.test.js\n`).join('');
  assert.equal(runStep(tap(0, 12, filtered)), 1, '모두 거른 꼴(# pass 12 = 파일 수) → 실패');
  assert.equal(runStep(tap(0, minPass - 1)), 1, '하한보다 적게 돌았으면 → 실패');
  assert.equal(runStep(tap(0, minPass + 40, `ok 1 - a\nok 2 - test/ossecDbg2R.test.js\n`)), 1, '시험이 남지 않은 파일이 하나라도 있으면(통과 수가 넉넉해도) → 실패');
  assert.equal(runStep(tap(0, minPass, `ok 1 - a\n    ok 1 - test/x.test.js 를 이름에 쓴 하위 시험\n`)), 0, '들여 쓴 하위 시험 줄 · 이름 안의 글은 파일 줄이 아니다');
  assert.equal(runStep(tap(0, null)), 1, '# pass 줄이 없으면 → 실패');
});
