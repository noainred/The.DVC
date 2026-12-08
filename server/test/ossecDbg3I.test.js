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
const SWAP = `${['vp_prefix_dir_ok', 'vp_prefix_parent_ok'].map((n) => shellFn(INSTALL, n)).join('\n')}\n${region('# 2) Runtime', '# 4) Config')}`;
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
/** lib: release-verify-lib.sh 를 install.sh 0) 처럼 먼저 source 한다(전제 알림의 판정 함수 vp_path_root_only). */
function run(e, shim = '', { lib = false, extraEnv = {} } = {}) {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const src = lib ? `source ${JSON.stringify(LIB)}\n` : '';
  const script = `set -euo pipefail\numask 022\n${src}${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; LOG="$3"\n${SWAP}\necho "BAK=$BAK"\necho "PWD=$(pwd -P)"`;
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
test('F-1 구한 실제 경로와 들어간 곳이 다르면(readlink 흉내) — 작업 폴더도 만들지 않고 아무것도 바꾸지 않은 채 멈춘다', () => {
  const e = env();
  const before = snap(e.prefix);
  // readlink -m 만 다른 곳을 답한다(그 사이 $PREFIX 가 다른 곳을 가리키게 된 것과 같은 상황)
  const shim = 'readlink() { if [[ "${1-}" == -m ]]; then echo "${PREFIX%/*}/elsewhere"; return 0; fi; command readlink "$@"; }';
  const r = run(e, shim);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /설치 폴더\(.*\)로 들어가지 못했거나, 들어간 곳\(.*\)이 고정할 실제 경로\(.*\)와 다릅니다/);
  assert.doesNotMatch(r.stderr, /작업 폴더/, '작업 폴더 단계까지 가지 않는다');
  assert.deepEqual(snap(e.prefix), before, '설치 폴더는 그대로(작업 폴더 · 백업 없음)');
});

test('F-1 $PREFIX 가 링크였다가 실제 경로를 구한 직후 다른 곳을 가리키게 바뀌면 — 두 곳 모두 그대로 두고 멈춘다', () => {
  const e = env();
  const other = mk(path.join(e.d, 'other'), ['keep/f']);
  const real = path.join(e.d, 'real');
  fs.renameSync(e.prefix, real);
  fs.symlinkSync(real, e.prefix);
  const beforeReal = snap(real); const beforeOther = snap(other);
  // 첫 readlink -m 이 답한 직후 링크를 other 로 바꾼다(전제 밖 — 위 폴더를 쓸 수 있는 계정의 맞바꿈 흉내)
  const shim = `readlink() { local r; r="$(command readlink "$@")"; if [[ "\${1-}" == -m && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ln -sfn ${JSON.stringify(other)} "$PREFIX"; fi; printf '%s\\n' "$r"; }`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`), '맞바꿈이 일어났다');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /들어간 곳\(.*\)이 고정할 실제 경로\(.*\)와 다릅니다/);
  assert.deepEqual(snap(real), beforeReal, '원래 설치 폴더 그대로');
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

/* ── 전제 알림 — $PREFIX 의 위 길(dbg4 반증 3회차 M-1 · L-1 로 판정 바뀜: 바로 위 폴더는 sticky 도 '다른 계정이 쓸 수 있음') ─────────── */
const PARENT_WARN = /^⚠ 설치 폴더의 위 길\(.*\)을 root 말고 다른 계정도 바꿀 수 있습니다 — /m;
const INSTALL_FN = (n) => { const a = INSTALL.indexOf(`\n${n}() {`); const b = INSTALL.indexOf('\n}\n', a + 1); return INSTALL.slice(a + 1, b + 2); };
/** 이 시험의 임시 폴더 아래 설치 폴더의 위 길이 root 전용인가(install.sh 의 같은 판정 함수로) — 아니면 '조용' 시험의 전제가 없다 */
const baseRootOnly = IS_ROOT && spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\n${INSTALL_FN('vp_prefix_parent_ok')}\nvp_prefix_parent_ok "$1"`, '_', path.join(BASE, 'p')]).status === 0;

test('전제 알림 — 위 길이 root 전용(바로 위 폴더 0755 · 그 위 sticky 폴더의 root 항목은 괜찮음)이면 조용하다', { skip: !baseRootOnly && 'root 이고 임시 폴더의 위 길이 root 전용이어야 한다' }, () => {
  const e = env();
  const r = run(e, '', { lib: true });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /위 길|위 폴더/);
  newPlaced(e, 'root 위 폴더');
});

test('전제 알림 — 위 길을 다른 계정이 바꿀 수 있으면(바로 위 sticky 1777 · 1775 · 다른 계정 소유 · 그룹 쓰기 · 더 위가 다른 계정 · 남의 폴더 안 링크) ⚠ 하나 · 설치는 계속한다', () => {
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
    const e = env();
    prep(e);
    const r = run(e, '', { lib: true });
    assert.equal(r.status, 0, `${label} — 설치는 계속: ${r.stderr}`);
    assert.match(r.stdout, PARENT_WARN, label);
    assert.equal((r.stdout.match(/^⚠ 설치 폴더의 위 길/gm) || []).length, 1, `${label} — ⚠ 하나`);
    assert.ok(r.stdout.includes(`위 길(${path.dirname(e.prefix)} 쪽)`), `${label} — 준 경로의 위 폴더를 적는다`);
    assert.match(r.stdout, /SELinux 라벨 복원\(restorecon\)과 서비스 단위가 실행하는 경로는 그 이름을 따릅니다/, `${label} — 남는 전제를 사실대로`);
    newPlaced(e, label);
  }
});

test('전제 알림 — 판정 함수가 없으면(release-verify-lib.sh 없는 옛 형식) 확인하지 못했다고 알리고 계속한다', () => {
  const e = env();
  const r = run(e, '', { lib: false });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /root 만 바꿀 수 있는지 확인하지 못했습니다\(release-verify-lib\.sh 없음\)/);
  newPlaced(e, '판정 함수 없음');
});

test('전제 알림 — install.sh 는 판정 함수를 0) 에서 source 하고, 알림은 설치 폴더를 고정한 뒤 · 교체 전에 · 멈추지 않는다(정적)', () => {
  const src = INSTALL.indexOf('source "$SCRIPT_DIR/release-verify-lib.sh"');
  const real = INSTALL.indexOf('VP_PREFIX_REAL="${VP_E%/}/${PREFIX##*/}"');
  const chk = INSTALL.indexOf('vp_prefix_parent_ok "$PREFIX" || VP_E=$?');
  const work = INSTALL.indexOf('VP_WORK=""');
  assert.ok(src > 0 && real > src && chk > real && work > chk, `순서 ${src} < ${real} < ${chk} < ${work}`);
  const blk = INSTALL.slice(chk, INSTALL.indexOf('\nfi\n', chk));
  assert.doesNotMatch(blk, /\bexit\b|\breturn\b/, '알리기만 — 멈추지 않는다');
  assert.doesNotMatch(INSTALL, /vp_path_root_only "\$VP_E"/, 'sticky 를 받는 옛 판정(vp_path_root_only)으로 설치 폴더의 위를 보지 않는다');
  const doc = fs.readFileSync(path.join(ROOT, 'packaging/offline/OFFLINE-INSTALL.md'), 'utf8');
  assert.match(doc, /바로 위 폴더는 sticky\(`\/tmp` 같은 1777\)여도 해당한다/, '설치 문서 — sticky 도 해당');
  assert.doesNotMatch(doc, /sticky 폴더는 괜찮음/, '틀린 옛 문장이 남지 않는다');
});

/* ── F-2 root 로만 도는 설치 시험을 CI 에서 돌린다 ─────────────────────────────────────────────────── */
test('F-2 ci.yml — 서버 단위테스트 뒤에 설치 스크립트 시험을 root 로 돌리고 건너뛴 시험이 있으면 실패한다', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const unit = ci.indexOf('- name: 서버 단위테스트 (node:test)');
  const a = ci.indexOf('- name: 설치 스크립트 시험 — root 로');
  const next = ci.indexOf('\n      - ', a + 1);
  assert.ok(unit > 0 && a > unit, '서버 단위테스트 단계 뒤에 있다');
  const step = ci.slice(a, next);
  assert.match(step, /working-directory: server/);
  assert.match(step, /set -o pipefail/, 'tee 로 받아도 시험 실패가 단계 실패가 된다');
  assert.match(step, /sudo env "PATH=\$PATH" node --test --test-reporter=tap --import \.\/test\/_isolateConfig\.js --experimental-sqlite/);
  for (const f of ['test/ossecDbg1I.test.js', 'test/ossecDbg2I.test.js', 'test/ossecDbg3I.test.js', 'test/ossecDbg4I.test.js', 'test/ossecDbg5I.test.js']) assert.ok(step.includes(f), f);
  assert.doesNotMatch(step, /continue-on-error/);
  // 단계의 셸을 그대로 돌린다 — sudo 를 흉내 내 가짜 TAP 출력을 주고 끝 코드를 본다(건너뜀이 조용히 지나가지 않는가)
  const lines = step.split('\n');
  const at = lines.findIndex((l) => /^ {8}run: \|$/.test(l));
  assert.ok(at > 0, 'run: | 블록');
  const body = [];
  for (const l of lines.slice(at + 1)) { if (l.trim() && !l.startsWith(' '.repeat(10))) break; body.push(l.slice(10)); }
  const d = tmp('ci');
  const tap = (skipped) => `TAP version 13\nok 1 - a\n1..1\n# tests 1\n# pass 1\n# fail 0\n${skipped == null ? '' : `# skipped ${skipped}\n`}# todo 0\n`;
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
});
