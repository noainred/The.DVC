/**
 * dbg4 I — install.sh 의 반증 3회차 M-1 · L-1 · L-2 · L-4 (설치 폴더 위 길 · sticky 부모 · 되돌리기 안내).
 *
 *  M-1  전제 알림이 sticky 부모(1777)에서 조용했고, 그 조건에서 서비스 계정이 설치 폴더 이름을 바깥으로 가는 링크로 바꾸면 root 가 교체 · 정리를
 *       "$PREFIX/runtime" 같은 경로로 해서 바깥의 runtime 을 지우고 app 을 덮었다(재현 3/3 · 끝 코드 0).
 *       → 교체 · 되돌리기 · 정리는 작업 폴더에서 본 '..' 로(작업 폴더는 root 0700 이라 다른 부모로 옮겨지지 않는다 — 실측) ·
 *         4) 설정 이전 · 5) 소유 변경 · SELinux 보정은 고정한 설치 폴더(실제 경로 + 장치:inode — vp_cd_prefix) 안에서 '.' 로 ·
 *         고정할 실제 경로는 위 폴더만 풀고 마지막 이름은 그대로 · 들어간 폴더를 다시 본다(vp_prefix_dir_ok .).
 *  L-1  알림이 '남의 폴더 안 링크를 지나는 경로' 를 놓쳤다 → 준 경로의 마디마다(vp_path_controllers) + 바로 위 폴더는 sticky 도 '다른 계정이 쓸 수 있음'.
 *  L-2  되돌리기 실패 안내 — 백업 이름 자리에 없을 때 · 4d 실패 + 새 런타임 빼기 실패(제자리 runtime 이 새 것)를 말한다.
 *  L-4  vp_work_stuck 의 닿지 않는 '비어 있음' 갈래를 없앴다 · lib 의 sticky 허용(vp_path_root_only — 도구 사본 판정)은 그 뜻대로 시험한다.
 *
 * ⚠ install.sh 는 통째로 실행하지 않는다 — 실제 줄을 구간으로 잘라 임시 폴더의 가짜 $PREFIX 에서 돌린다. '공격자 동작' 은 셸 함수 흉내로 결정적으로 넣고,
 *   root 이고 nobody 계정이 있으면 그 동작을 **실제 nobody 권한으로**(runuser) 한다. 매 시험에서 설치 폴더 밖(victim)이 그대로인지 본다.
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
const NB = 'nobody';
const NB_OK = IS_ROOT && spawnSync('getent', ['passwd', NB]).status === 0 && spawnSync('runuser', ['--help']).status === 0;
const NB_UID = NB_OK ? Number(spawnSync('id', ['-u', NB], { encoding: 'utf8' }).stdout) : null;
// nobody 가 닿을 수 있게 상자(_isolateConfig 의 0700 폴더) 밖의 원래 임시 폴더를 쓴다
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg4i-'));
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
const ALLFNS = [...INSTALL.matchAll(/^([a-z_][a-z0-9_]*)\(\) \{$/gm)].map((m) => shellFn(INSTALL, m[1])).filter(Boolean).join('\n');
// 사용자 결정 D1(dbg10 I): 위 길 판정은 install.sh 맨 앞(서명 확인 · 계정 단계 전)으로 옮겼다 — 그 블록을 그대로 꺼내 구간 앞에 붙인다(--allow-shared-parent 로 계속하는 갈래)
const GATE = (() => { const a = INSTALL.indexOf('\nVP_E=0; vp_prefix_parent_ok "$PREFIX" || VP_E=$?\n'); assert.ok(a > 0, '위 길 판정 블록'); return INSTALL.slice(a + 1, INSTALL.indexOf('\nfi\n', a + 1) + 4); })();
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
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
const CFG = region('# 4) Config', '# 5) Permissions');
const PERM = region('# 5) Permissions', '# SELinux 라벨 처리');
const T = 1764900000;
/**
 * 설치 폴더 <d>/par/p(옛 런타임 · 앱 — 꾸러미 파일 files 개) + 새 꾸러미 + 바깥 피해 폴더 victim(runtime/important · app/keep).
 * sticky: 바로 위 폴더 par 를 1777 로 · owner: 설치 폴더를 그 uid 소유로(지난 설치의 chown -R 흉내).
 */
function env({ withOld = true, sticky = false, owner = null, files = 0 } = {}) {
  const d = tmp('e');
  const pkg = mk(path.join(d, 'pkg'), ['runtime/node/bin/node', 'app/package.json', 'app/server/config/vcenters.json']);
  fs.writeFileSync(path.join(pkg, 'runtime/node/bin/node'), 'NEW-NODE');
  fs.writeFileSync(path.join(pkg, 'app/package.json'), 'NEW-APP');
  for (let i = 0; i < files; i++) { const f = path.join(pkg, 'app/server/node_modules', `m${Math.floor(i / 100)}`, `f${i}.js`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'.repeat(2000)); }
  const par = path.join(d, 'par'); fs.mkdirSync(par); fs.chmodSync(par, sticky ? 0o1777 : 0o755);
  const prefix = path.join(par, 'p'); fs.mkdirSync(prefix); fs.chmodSync(prefix, 0o755);
  if (withOld) {
    mk(prefix, ['runtime/node/bin/node', 'app/package.json', 'app/server/config/users.json']);
    fs.writeFileSync(path.join(prefix, 'runtime/node/bin/node'), 'OLD-NODE');
    fs.writeFileSync(path.join(prefix, 'app/package.json'), 'OLD-APP');
  }
  if (owner != null) spawnSync('chown', ['-R', `${owner}:${owner}`, prefix]);
  const victim = mk(path.join(d, 'victim'), ['runtime/important', 'app/keep', 'app/server/config/users.json']);
  fs.writeFileSync(path.join(victim, 'app/server/config/users.json'), 'VICTIM-USERS', { mode: 0o600 });
  fs.chmodSync(victim, 0o755);
  return { d, pkg, par, prefix, victim, before: snap(victim), log: path.join(d, 'log'), cfg: path.join(d, 'etc') };
}
function run(e, shim = '', { lib = true, extra = '', tail = '', extraEnv = {} } = {}) {
  const dateShim = `date() { if [[ "\${1-}" == "+%s" ]]; then echo "${T}"; else command date "$@"; fi; }`;
  const src = lib ? `source ${JSON.stringify(LIB)}\n` : '';
  const script = `set -euo pipefail\numask 022\n${src}${ALLFNS}\n${dateShim}\n${shim}\nSCRIPT_DIR="$1"; PREFIX="$2"; VICTIM="$3"; LOG="$4"; CONFIG_DIR="$5"\n${extra}\n${SWAP}\necho "BAK=$BAK"\n${tail}\necho "END PWD=$(pwd -P)"`;
  return spawnSync('bash', ['-c', script, '_', e.pkg, e.prefix, e.victim, e.log, e.cfg], { encoding: 'utf8', env: { ...process.env, ...extraEnv } });
}
const victimSame = (e, label) => assert.deepEqual(snap(e.victim), e.before, `${label} — 설치 폴더 밖(victim)은 그대로`);
const works = (dir) => fs.readdirSync(dir).filter((n) => n.startsWith('.vp-install.'));
/** 공격자 동작을 실제 nobody 권한으로(가능하면) — 아니면 이 프로세스 권한으로 */
const sq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
const asAtk = (cmd) => (NB_OK ? `runuser -u ${NB} -- bash -c ${sq(cmd)} _ "$PREFIX" "$VICTIM"` : `bash -c ${sq(cmd)} _ "$PREFIX" "$VICTIM"`);
// 설치 폴더 이름을 <이름>.real 로 바꾸고 그 자리에 바깥으로 가는 링크(= sticky 부모 안에서 설치 폴더 소유자가 할 수 있는 두 동작 — 반증 실측 dvcnb3)
const RENAME_TO_LINK = 'mv "$1" "$1.real" && ln -s "$2" "$1"';

/* ── M-1 sticky 부모 · 설치 폴더 소유자가 이름을 바깥 링크로 바꿈 ──────────────────────────────────────────── */
for (const when of ['런타임 복사 중(첫 cp)', '앱 복사 중(둘째 cp)', '옛 앱 백업 직후(4a 뒤)']) {
  test(`M-1 sticky 부모 — ${when} 설치 폴더 이름을 바깥 링크로 바꿔도 바깥은 그대로 · 새 것은 진짜 설치 폴더에 놓인다${NB_OK ? '(공격은 실제 nobody)' : ''}`, () => {
    const e = env({ sticky: true, owner: NB_OK ? NB_UID : null });
    const trig = when.startsWith('런타임') ? '[[ "${*: -1}" == ./runtime/node ]]'
      : when.startsWith('앱') ? '[[ "${*: -1}" == ./app ]]' : 'false';
    const shim = when.startsWith('옛 앱')
      ? `mv() { command mv "$@"; local rc=$?; if [[ "\${*: -1}" == ../app.bak.* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ${asAtk(RENAME_TO_LINK)}; fi; return $rc; }`
      : `cp() { if ${trig} && [[ ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ${asAtk(RENAME_TO_LINK)}; fi; command cp "$@"; }`;
    // dbg10 D1: sticky 부모는 기본으로 멈춘다(아래 '위 길 판정' 시험) — 여기서는 --allow-shared-parent 로 계속한 경우에도 고정한 자리가 밖에 작용하지 않는지 본다
    const r = run(e, shim, { extra: `ALLOW_SHARED_PARENT=1\n${GATE}` });
    assert.ok(fs.existsSync(`${e.log}.swapped`), '공격이 들어갔다');
    assert.ok(isLink(e.prefix), '설치 폴더 이름은 바깥 링크가 됐다(공격 성공)');
    victimSame(e, when);
    assert.equal(r.status, 0, `교체 구간은 고정한 자리에서 끝난다 — ${r.stderr}`);
    const real = `${e.prefix}.real`;
    assert.equal(read(path.join(real, 'runtime/node/bin/node')), 'NEW-NODE', '진짜 설치 폴더에 새 런타임');
    assert.equal(read(path.join(real, 'app/package.json')), 'NEW-APP', '진짜 설치 폴더에 새 앱');
    assert.equal(read(path.join(real, `app.bak.${T}/package.json`)), 'OLD-APP', '옛 앱 백업도 진짜 설치 폴더에');
    assert.deepEqual(works(real), [], '작업 폴더를 남기지 않음');
    assert.match(r.stdout, /⚠ 설치 폴더의 위 길/, 'sticky 부모를 알린다(예전에는 조용했다)');
  });
}

test('M-1 이어서 — 그 뒤 4) 설정 이전 · 5) 소유 변경은 바깥(링크 대상)에 작용하지 않는다(설정을 가져오지 않음 · 소유를 넘기지 않고 멈춤)', () => {
  const e = env({ sticky: true, owner: NB_OK ? NB_UID : null });
  const shim = `cp() { if [[ "\${*: -1}" == ./app && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ${asAtk(RENAME_TO_LINK)}; fi; command cp "$@"; }`;
  fs.mkdirSync(e.cfg);
  // 4) 은 설정 이전 고리만(vp_cfg_state · vp_cfg_copy_new 는 실제 함수) · 5) 는 소유 변경 한 줄까지
  const tail = `${CFG.slice(CFG.indexOf('\nfor f in vcenters.json'))}\n${PERM}`;
  const r = run(e, shim, { tail: `VP_CFG_NODE=${JSON.stringify(process.execPath)}; SERVICE_USER=${IS_ROOT ? 'daemon' : JSON.stringify(spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim())}; vp_rma_env_request() { :; }\n${tail}` });
  assert.ok(isLink(e.prefix));
  assert.notEqual(r.status, 0, '5) 에서 멈춘다');
  assert.match(r.stderr, /설치 폴더\(.*\)가 이 설치가 고정한 자리\(.*\)가 아닙니다 — .*소유자를 바꾸지 않고 멈춥니다/);
  assert.match(r.stderr, /옛 위치의 (users|vcenters)\.json 를 설정으로 가져오지 않습니다/);
  assert.equal(fs.existsSync(path.join(e.cfg, 'users.json')), false, '바깥(victim)의 users.json 을 설정으로 가져오지 않는다');
  victimSame(e, '4) · 5)');
});

test('M-1 — 시작 때(설치 폴더에 들어가기 직전) 이름이 바깥 링크로 바뀌어 있으면 들어가지 않고 멈춘다(이름 lstat · 장치:inode — dbg6)', () => {
  const e = env({ sticky: true, owner: NB_OK ? NB_UID : null });
  const shim = `mkdir() { command mkdir "$@" || return; if [[ "\${*: -1}" == "$PREFIX" && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ${asAtk(RENAME_TO_LINK)}; fi; }`;
  const before = snap(`${e.d}/par`);
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /설치 폴더\(.*\)로 들어가지 못했습니다 — 그 이름이 폴더가 아니거나 링크이거나/);
  victimSame(e, '시작 때');
  assert.equal(read(path.join(`${e.prefix}.real`, 'runtime/node/bin/node')), 'OLD-NODE');
  assert.ok(before.length > 0);
});

test('M-1 — 들어가기 직전 설치 폴더 자리에 같은 부모의 다른 폴더(포탈 설치본 아님)가 옮겨져 있으면 멈춘다(들어간 폴더를 다시 본다)', () => {
  const e = env();
  const other = mk(path.join(e.par, 'important'), ['data/secret']);
  const otherBefore = snap(other);
  const shim = `mkdir() { command mkdir "$@" || return; if [[ "\${*: -1}" == "$PREFIX" && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; command mv "$PREFIX" "$PREFIX.real"; command mv ${JSON.stringify(other)} "$PREFIX"; fi; }`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /이미 다른 파일이 든 폴더입니다/);
  assert.deepEqual(snap(e.prefix), otherBefore, '옮겨 놓은 폴더는 그대로(작업 폴더도 만들지 않음)');
});

test('vp_cd_prefix — 고정한 뒤 같은 이름 자리에 다른 폴더를 두면(경로 대조는 같다) 장치:inode 로 알아채고 5) 소유 변경을 하지 않는다', () => {
  const e = env();
  const d2 = path.join(e.par, 'other');
  mk(d2, ['runtime/x', 'app/y']);
  const r = run(e, '', { tail: `cd /; command mv "$PREFIX" "$PREFIX.moved"; command mv ${JSON.stringify(d2)} "$PREFIX"\nSERVICE_USER=${IS_ROOT ? 'daemon' : JSON.stringify(spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout.trim())}; vp_rma_env_request() { :; }\n${PERM}` });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /고정한 자리.*가 아닙니다/);
  if (IS_ROOT) assert.equal(fs.statSync(path.join(e.prefix, 'runtime/x')).uid, 0, '바꿔 놓은 폴더의 소유를 넘기지 않는다');
});

test('M-1 sticky 부모 — 정상 재설치 · 첫 설치는 그대로 된다(알림만)', () => {
  for (const withOld of [true, false]) {
    const e = env({ sticky: true, withOld });
    const r = run(e);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'NEW-NODE');
    assert.equal(read(path.join(e.prefix, 'app/package.json')), 'NEW-APP');
    assert.deepEqual(works(e.prefix), []);
    assert.match(r.stdout, /^END PWD=\/$/m);
    victimSame(e, withOld ? '재설치' : '첫 설치');
  }
});

test('M-1 — 작업 폴더를 확인한 뒤 이름이 바깥 링크로 바뀌어도 옛 runtime 권한은 진짜 설치 폴더의 것을 잇는다', () => {
  const e = env({ sticky: true, owner: NB_OK ? NB_UID : null });
  fs.chmodSync(path.join(e.prefix, 'runtime'), 0o750);   // 진짜 설치 폴더는 좁혀 두었다 · 바깥(victim/runtime)은 0755
  // 옛 runtime 의 종류 · 권한을 읽기 직전에 서비스 계정이 이름을 바깥 링크로
  const shim = `stat() { if [[ "$*" == *"%F:%a"* && ! -e "$LOG.swapped" ]]; then : > "$LOG.swapped"; ${asAtk(RENAME_TO_LINK)}; fi; command stat "$@"; }`;
  const r = run(e, shim);
  assert.ok(fs.existsSync(`${e.log}.swapped`) && isLink(e.prefix));
  assert.equal(r.status, 0, r.stderr);
  assert.equal((fs.statSync(path.join(`${e.prefix}.real`, 'runtime')).mode & 0o777).toString(8), '750', '진짜 설치 폴더의 옛 runtime 권한(0750)을 잇는다');
  victimSame(e, '권한 잇기');
});

test('SELinux 보정 — 라벨 확인 · chcon 은 고정한 설치 폴더 안(\'.\')에서 한다 · 이름이 바깥 링크로 바뀌었으면 하지 않는다', () => {
  const SEL = region('# SELinux 라벨 처리', '# 6) systemd service');
  const shim = `getenforce() { echo Enforcing; }\nrestorecon() { :; }\nsemanage() { :; }
stat() { if [[ "\${2-}" == %C ]]; then [[ -e "\${@: -1}" ]] || return 1; echo "system_u:object_r:default_t:s0"; return 0; fi; command stat "$@"; }
chcon() { echo "CHCON $* @ $(pwd -P)" >> "$LOG"; }`;
  for (const swapped of [false, true]) {
    const e = env({ sticky: true, owner: NB_OK ? NB_UID : null });
    // 바깥에도 같은 이름의 node 를 둔다 — 경로로 라벨을 보면(예전) 바깥 것을 보고 보정 안내를 낸다(변이 D26)
    mk(e.victim, ['runtime/node/bin/node']); e.before = snap(e.victim);
    const tail = `${swapped ? asAtk(RENAME_TO_LINK) : ':'}\n${SEL}`;
    const r = run(e, shim, { tail });
    assert.equal(r.status, 0, r.stderr);
    const log = read(e.log) || '';
    if (!swapped) {
      assert.match(log, new RegExp(`^CHCON -R -t usr_t \\. @ ${fs.realpathSync(e.prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), '고정한 설치 폴더 안에서 .');
    } else {
      assert.equal(log, '', '바뀌었으면 라벨 확인 · chcon 을 하지 않는다');
      assert.doesNotMatch(r.stdout, /⚠ SELinux/, '바깥 것의 라벨을 보고 안내하지 않는다');
      victimSame(e, 'SELinux');
    }
  }
});

/* ── L-2 되돌리기 실패 안내 ─────────────────────────────────────────────────────────────────────────── */
const failMv = (cond, extra = '') => `mv() { local s="\${@: -2:1}" d="\${@: -1}"; if ${cond}; then ${extra} echo "mv: 흉내 실패 $s -> $d" >&2; return 1; fi; command mv "$@"; }`;
test('L-2 ① 백업 이름을 정했는데 그 자리에 없으면(누가 옮김) 그 사실을 알린다', () => {
  const e = env();
  // 4b 를 실패시키면서 그 순간 백업을 다른 이름으로 옮긴다(앱 되돌리기도 실패 → 되돌리기 실패 안내)
  const r = run(e, failMv('[[ "$s" == ../runtime && "$d" == ./runtime.old ]]', 'command mv ../app.bak.* ../moved-away;'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /되돌리기도 실패했습니다/);
  assert.match(r.stderr, /옛 앱: 백업 이름\(.*app\.bak\.\d+\)에 없습니다 — .*누가 옮겼을 수 있습니다/);
  assert.match(r.stderr, /\$?runtime = 옛 런타임 · .*app = 이 설치가 둔 것 없음/);
});

test('L-2 ② 4d 실패 + 새 런타임 빼기 실패 — 제자리 runtime 이 **새** 런타임이라고 알린다', () => {
  const e = env();
  const r = run(e, failMv('[[ "$s" == ./app || ( "$s" == ../runtime && "$d" == ./runtime ) ]]'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /되돌리기도 실패했습니다/);
  assert.match(r.stderr, /runtime = \*\*새\*\* 꾸러미의 런타임\(옛 앱과 맞지 않을 수 있습니다\)/);
  assert.equal(read(path.join(e.prefix, 'runtime/node/bin/node')), 'NEW-NODE', '안내가 실제와 같다');
  assert.match(r.stderr, /app = 옛 앱/, '앱은 되돌렸다');
  assert.equal(read(path.join(e.prefix, 'app/package.json')), 'OLD-APP');
});

test('L-4 K4 — vp_work_stuck 에 닿지 않는 \'비어 있음\' 갈래가 없다 · 부르는 갈래마다 작업 폴더에 새 꾸러미 복사본이 남는다(정적)', () => {
  const fn = shellFn(INSTALL, 'vp_work_stuck');
  assert.ok(fn);
  assert.doesNotMatch(fn, /비어 있음\)/);
});

/* ── L-1 · 판정 ─────────────────────────────────────────────────────────────────────────────────────── */
const judge = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}\n${shellFn(INSTALL, 'vp_prefix_parent_ok')}\nvp_prefix_parent_ok "$1"; echo "rc=$? why=$VP_PARENT_WHY"`, '_', p], { encoding: 'utf8' }).stdout;
test('vp_prefix_parent_ok — 바로 위 폴더 sticky(1777 · 1775) · 그룹 쓰기는 1 · root 0755 는 0 · 그 위 sticky 폴더 안의 root 항목은 괜찮다', { skip: !IS_ROOT && 'root 소유 폴더를 만들어야 한다' }, () => {
  const d = tmp('j');
  const ok = path.join(d, 'ok'); fs.mkdirSync(ok); fs.chmodSync(ok, 0o755);
  assert.match(judge(path.join(ok, 'p')), /^rc=0 /);
  for (const m of [0o1777, 0o1775, 0o775, 0o757]) {
    const x = path.join(d, `m${m.toString(8)}`); fs.mkdirSync(x); fs.chmodSync(x, m);
    assert.match(judge(path.join(x, 'p')), /^rc=1 why=.*(쓸 수 있습니다)/, m.toString(8));
  }
  // 그 위가 sticky 여도 그 안의 다음 마디가 root 소유 0755 면 괜찮다
  const st = path.join(d, 'st'); fs.mkdirSync(st); fs.chmodSync(st, 0o1777);
  const inner = path.join(st, 'inner'); fs.mkdirSync(inner); fs.chmodSync(inner, 0o755);
  assert.match(judge(path.join(inner, 'p')), /^rc=0 /);
  // 그 안의 다음 마디가 다른 계정 소유면 그 계정을 답한다
  fs.chownSync(inner, 65534, 65534);
  assert.match(judge(path.join(inner, 'p')), /^rc=1 why=.*65534/);
});

test('L-1 vp_prefix_parent_ok — 준 경로가 다른 계정 소유 폴더 안의 링크를 지나면(실제 위 폴더는 root 0755) 1', { skip: !IS_ROOT && 'root 소유 폴더를 만들어야 한다' }, () => {
  const d = tmp('l1');
  const realPar = path.join(d, 'real'); fs.mkdirSync(realPar); fs.chmodSync(realPar, 0o755);
  const a = path.join(d, 'a'); fs.mkdirSync(a); fs.chmodSync(a, 0o755);
  fs.symlinkSync(realPar, path.join(a, 'b'));
  assert.match(judge(path.join(a, 'b', 'p')), /^rc=0 /, '모두 root 면 0');
  fs.chownSync(a, 65534, 65534);
  assert.match(judge(path.join(a, 'b', 'p')), /^rc=1 why=.*65534/);
  assert.match(judge(path.join(realPar, 'p')), /^rc=0 /, '실제 경로로 주면 0 — 준 경로를 본다');
});

test('L-4 L1 — lib 의 vp_path_root_only 는 sticky 폴더 안의 root 항목을 받는다(도구 사본 판정의 뜻 — 설치 폴더 판정에는 더 쓰지 않는다)', { skip: !IS_ROOT && 'root 소유 폴더를 만들어야 한다' }, () => {
  const d = tmp('l4');
  const st = path.join(d, 'st'); fs.mkdirSync(st); fs.chmodSync(st, 0o1777);
  const inner = path.join(st, 'inner'); fs.mkdirSync(inner); fs.chmodSync(inner, 0o755);
  const rc = (p) => spawnSync('bash', ['-c', `source ${JSON.stringify(LIB)}; vp_path_root_only "$1"`, '_', p]).status;
  assert.equal(rc(inner), 0, 'sticky 안 root 항목');
  const gw = path.join(d, 'gw'); fs.mkdirSync(gw); fs.chmodSync(gw, 0o775);
  const in2 = path.join(gw, 'inner'); fs.mkdirSync(in2); fs.chmodSync(in2, 0o755);
  assert.equal(rc(in2), 1, 'sticky 아닌 그룹 쓰기 위 폴더');
  assert.doesNotMatch(INSTALL.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /vp_path_root_only/, 'install.sh 는 설치 폴더 판정에 vp_path_root_only 를 쓰지 않는다');
});

/* ── 정적 — 고정한 뒤 root 가 설치 폴더를 경로로 받아 바꾸는 명령이 없다 ──────────────────────────────────── */
test('정적 — 교체 구간(설치 폴더에 들어간 뒤) · 4) 설정 이전 · 5) 소유 변경 · SELinux 보정이 $PREFIX · $APP_DST · $BAK 를 경로로 바꾸지 않는다', () => {
  const strip = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
  const swap = strip(SWAP);
  const anchored = swap.slice(swap.indexOf('if ! cd -P -- "$PREFIX"'));
  const bad = [];
  for (const m of anchored.matchAll(/(?:^|[;&|(!{]\s*|then\s+|else\s+|\s)(rm|cp|mv|chmod|chown|mkdir|ln|rmdir|chcon|restorecon)\b[^;|&\n]*/gm)) {
    if (/"\$\{?(PREFIX|APP_DST|BAK)\b/.test(m[0])) bad.push(m[0].trim());
  }
  assert.deepEqual(bad, [], '교체 구간');
  const perm = strip(PERM);
  assert.doesNotMatch(perm, /chown -R [^|\n]*"\$PREFIX"/, '5) 는 "$PREFIX" 를 chown -R 하지 않는다');
  assert.match(perm, /vp_chown_install_tree "\$SERVICE_USER:\$SERVICE_USER" \|\| vp_chown_retry \. /, '고정한 자리 \'.\' · 작업 폴더를 빼는 함수(dbg10 L1)');
  assert.match(shellFn(INSTALL, 'vp_chown_install_tree'), /chown -h -- "\$1" \. \|\| return 1\n  find \. -mindepth 1 \\\( -path '\.\/\.vp-install\.\*' -prune \\\) -o -exec chown -h -- "\$1" \{\} \+/);
  const sel = strip(region('# SELinux 라벨 처리', '# 6) systemd service'));
  assert.doesNotMatch(sel, /chcon[^\n]*"\$PREFIX"/);
  assert.match(sel, /\( vp_cd_prefix && chcon -R -t usr_t \. \)/);
  const cfg = strip(CFG);
  assert.match(cfg, /if ! vp_cd_prefix; then/);
  assert.doesNotMatch(cfg, /cd -P -- "\$VP_MIG_DIR/);
});

/* ── 실제 nobody — 작업 폴더의 '..' 근거 ───────────────────────────────────────────────────────────────── */
test('근거 실측 — root 0700 작업 폴더는 nobody 가 같은 부모 안에서 개명만 하고 다른 부모로는 못 옮긴다 · cwd 의 \'..\' 는 늘 그 설치 폴더', { skip: !NB_OK && 'root · nobody · runuser 필요' }, () => {
  const d = tmp('nb');
  const p = path.join(d, 'p'); fs.mkdirSync(p); fs.chownSync(p, NB_UID, NB_UID);
  const q = path.join(d, 'q'); fs.mkdirSync(q); fs.chownSync(q, NB_UID, NB_UID);
  const w = path.join(p, 'W'); fs.mkdirSync(w, { mode: 0o700 }); fs.chmodSync(w, 0o700);
  fs.writeFileSync(path.join(w, 'keep'), 'k');
  const pino = fs.statSync(p).ino;
  const script = `cd -P "$1/p/W" || exit 9
runuser -u ${NB} -- mv "$1/p/W" "$1/p/W2" && echo RENAMED
runuser -u ${NB} -- mv "$1/p/W2" "$1/q/W3" 2>/dev/null && echo MOVED || echo NOMOVE
runuser -u ${NB} -- rmdir "$1/p/W2" 2>/dev/null && echo REMOVED || echo NOTREMOVED
stat -c %i ..`;
  const r = spawnSync('bash', ['-c', script, '_', d], { encoding: 'utf8' });
  const out = r.stdout.trim().split('\n');
  assert.deepEqual(out.slice(0, 3), ['RENAMED', 'NOMOVE', 'NOTREMOVED'], r.stderr);
  assert.equal(Number(out[3]), pino, "cwd 의 '..' 는 그 설치 폴더");
});
