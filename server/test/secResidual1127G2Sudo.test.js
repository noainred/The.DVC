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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = process.env.G2_SRC ? path.resolve(process.env.G2_SRC) : path.resolve(HERE, '..', '..');
const SRC = path.join(REPO, 'server', 'src');
const LIB = path.join(REPO, 'packaging', 'offline', 'release-verify-lib.sh');
const WRAPPERS = ['otp-enroll.sh', 'user-admin.sh'];
const TMP = [];
const tmpDir = (base = os.tmpdir()) => { const d = fs.mkdtempSync(path.join(base, 'g2sudo-')); TMP.push(d); return d; };
after(() => { for (const d of TMP) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* */ } } });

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
      assert.match(code, /\n\s*vp_env_scrub\s*\n/, `${f}: 권한을 내리기 전에 root 셸 export 를 정리한다`);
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
const bashRun = (script, args = [], opts = {}) => spawnSync('bash', ['-c', script, '_', ...args], { encoding: 'utf8', timeout: 120_000, ...opts });

test('G2 사본 — vp_as_user 는 라이브러리 · 두 래퍼가 글자 그대로 같다 · vp_env_scrub 은 두 래퍼가 같고 허용 목록(PATH · TERM · LANG · LC_* · TZ · SECRETS_KEY)만 남긴다(셸 변수는 남김 · readonly 에도 멈추지 않음)', () => {
  const lib = fnOf(LIB, 'vp_as_user');
  assert.ok(lib, 'release-verify-lib.sh 에 vp_as_user');
  for (const w of WRAPPERS) assert.equal(fnOf(path.join(REPO, w), 'vp_as_user'), lib, `${w}: vp_as_user 사본이 라이브러리와 같다`);
  const scrub = fnOf(path.join(REPO, WRAPPERS[0]), 'vp_env_scrub');
  assert.ok(scrub, `${WRAPPERS[0]} 에 vp_env_scrub`);
  assert.equal(fnOf(path.join(REPO, WRAPPERS[1]), 'vp_env_scrub'), scrub, 'vp_env_scrub 사본이 같다');
  const r = bashRun(`set -euo pipefail\n${scrub}\nexport ROOT_ONLY=1 SECRETS_KEY=k-123 LANG=C.UTF-8 LC_ALL=C TZ=UTC NODE_OPTIONS=--inspect AUTH_SECRET=zz\ndeclare -rx RO_X=1\nvp_env_scrub\nenv | cut -d= -f1 | sort | tr '\\n' ' '\necho "|shell:\${ROOT_ONLY}"`);
  assert.equal(r.status, 0, r.stderr);
  const names = r.stdout.split('|')[0].trim().split(/\s+/);
  for (const k of ['SECRETS_KEY', 'PATH', 'LANG', 'LC_ALL', 'TZ']) assert.ok(names.includes(k), `${k} 는 남긴다: ${names}`);
  for (const k of ['ROOT_ONLY', 'NODE_OPTIONS', 'AUTH_SECRET', 'HOME']) assert.equal(names.includes(k), false, `${k} 는 넘기지 않는다: ${names}`);
  assert.match(r.stdout, /\|shell:1/, '셸 변수 자체는 지우지 않는다(export 표시만 뗀다)');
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
console.log('@@'+JSON.stringify({uid:process.getuid(),has:'SECRETS_KEY' in process.env,fp:k?require('crypto').createHash('sha256').update(k).digest('hex').slice(0,12):null,leak,rootOnly:'VP_G2_ROOT_ONLY' in process.env,cfg:process.env.CONFIG_DIR||null}));
if(ex)process.exit(Number(ex));`;
  for (const f of ['otp-enroll', 'user-admin']) fs.writeFileSync(path.join(td, `${f}.js`), body);
  spawnSync('chown', ['-R', `${NOBODY.uid}:${NOBODY.gid}`, cfg]);
  const pe = path.join(cfg, 'portal.env');
  fs.writeFileSync(pe, `# 포탈 환경\nPORT=8080\nexport SECRETS_KEY='${KEY_A}'\n`); fs.chownSync(pe, 0, 0); fs.chmodSync(pe, 0o640);
  return { base, prefix, app, cfg };
}
const fakeOut = (r) => { const l = String(r.stdout || '').split('\n').find((x) => x.startsWith('@@')); return l ? JSON.parse(l.slice(2)) : null; };
function wrapperEnv(fx, extra = {}) {
  const env = { ...process.env, CONFIG_DIR: fx.cfg, SERVICE_NAME: 'vp-g2fu-nonexistent-svc', VP_ROOT_TOOLS_BASE: path.join(fx.base, 'none'), VP_G2_ROOT_ONLY: '1', ...extra };
  for (const k of CHILD_ENV_DROP) delete env[k];
  delete env.VP_LAUNCHER; delete env.VP_LAUNCHER_CMD;
  return env;
}

test('G3 git 소스 래퍼를 root 로 직접(root 소유 래퍼 없음) — 서비스 계정으로 내림 · portal.env(root:root)의 키는 환경으로만(조상 명령줄에 없음) · root 셸 변수는 넘기지 않음 · 종료 코드 전달 · runuser 가 없으면 setpriv', { skip: ROOT_SKIP }, () => {
  const fx = wrapperFixture('run');
  const want = { uid: NOBODY.uid, has: true, fp: fpOf(KEY_A), leak: false, rootOnly: false, cfg: fx.cfg };
  for (const w of WRAPPERS) {
    const r = spawnSync(path.join(fx.app, w), ['--list'], { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 60_000, input: '' });
    assert.equal(r.status, 0, `${w}: ${r.stdout}${r.stderr}`);
    assert.deepEqual(fakeOut(r), want, `${w}: ${r.stdout}${r.stderr}`);
    const rc = spawnSync(path.join(fx.app, w), ['--exit=3'], { encoding: 'utf8', env: wrapperEnv(fx), cwd: '/', timeout: 60_000, input: '' });
    assert.equal(rc.status, 3, `${w}: 도구의 종료 코드를 그대로 돌려준다 — ${rc.stderr}`);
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

const HAS_PY = has('python3'); const HAS_LOGGER = has('logger'); const HAS_UNSHARE = has('unshare');
const NS_OK = IS_ROOT && HAS_UNSHARE && spawnSync('unshare', ['-m', '--propagation', 'private', 'true'], { encoding: 'utf8' }).status === 0;
const LOG_SKIP = ROOT_SKIP || (!HAS_RUNUSER ? 'runuser 가 없음(기록 감지 시험은 runuser 경로만)' : false) || (!HAS_PY || !HAS_LOGGER ? 'python3 · logger 가 있을 때만' : false) || (!NS_OK ? '마운트 이름공간(unshare -m)을 만들 수 있을 때만' : false);

test('G4 가짜 /dev/log(격리 마운트 이름공간) — 래퍼 실행이 남긴 기록에 키가 없다 · 대조: sudo --preserve-env=SECRETS_KEY 는 같은 감지기에 ENV=SECRETS_KEY=<값> 으로 잡힌다', { skip: LOG_SKIP }, () => {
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
  // 준비가 실패하면 멈추고(set -e), 그 뒤로는 끝 표지 · 수신기 정리를 반드시 한다(수신기가 파이프를 쥐고 남지 않게 — 출력은 /dev/null).
  const script = `set -e
W="$1"; APP="$2"; CTRL_KEY="$3"; HAS_SUDO="$4"
mkdir -p "$W/olddev"; mount --bind /dev "$W/olddev"; mount -t tmpfs none /dev
for n in null zero tty urandom random full; do touch /dev/$n; mount --bind "$W/olddev/$n" /dev/$n; done
ln -sf /proc/self/fd /dev/fd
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
  const r = spawnSync('unshare', ['-m', '--propagation', 'private', 'bash', '-c', script, '_', w, fx.app, KEY_CTRL, HAS_SUDO ? '1' : '0'], { encoding: 'utf8', env, cwd: '/', timeout: 90_000 });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /rc-otp=0[^]*rc-users=0/, `두 래퍼가 성공: ${r.stdout}\n${r.stderr}`);
  const outs = String(r.stdout).split('\n').filter((l) => l.startsWith('@@')).map((l) => JSON.parse(l.slice(2)));
  assert.equal(outs.length, 2, `두 래퍼 모두 실행됐다: ${r.stdout}`);
  for (const o of outs) assert.deepEqual([o.uid, o.has, o.fp, o.leak], [NOBODY.uid, true, fpOf(KEY_A), false]);
  const log = fs.readFileSync(logFile, 'utf8');
  assert.match(log, /vpg2fu: probe-start/, `감지기가 동작한다(logger 줄): ${log}`);
  assert.match(log, /vpg2fu: vpg2fu-end/);
  assert.equal(log.includes(KEY_A), false, `래퍼 실행 기록에 키가 없다:\n${log}`);
  if (HAS_SUDO) assert.ok(log.includes(`ENV=SECRETS_KEY=${KEY_CTRL}`), `대조 — sudo --preserve-env 는 기록에 키를 남긴다(이 감지기가 수정 전 래퍼를 잡는다):\n${log}`);
});
