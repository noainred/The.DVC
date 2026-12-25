/**
 * 반증 16회차 I(설치 · 제거 · 설치 시험 하네스 · CI) — 디버깅 17회차 I 묶음 수정의 고정.
 *
 *  I16-1  uninstall.sh --purge 가 로컬 수집 프로세스 설정 폴더(<CONFIG_DIR>-collector — v3.91 local-collector.sh)를 남겼다 — 그 안의 portal.env 에 중앙 공유 토큰 ·
 *         봉인 키가, secrets-key · vcenters.json(봉인한 vCenter 자격증명)이 있다. 퍼지면 지운다(이 설치가 만든 꼴일 때만 — 링크 · 폴더 아님 · 소유 · 표지 확인) ·
 *         설정 폴더도 링크면 지우지 않고 알린다. 통째 실행(퍼지 · 퍼지 아님)은 ossecDbg10I ① 이 본다.
 *  I16-2  잠금을 쥔 프로세스 안내가 root 셸에서만 맞았다(일반 계정 셸은 권한 오류를 2>/dev/null 이 숨겨 0줄 · 문서 꼴은 글롭을 부르는 셸이 펼쳐 hidepid 면 0줄)
 *         → sudo · 따옴표 안의 -path · 오류를 숨기지 않음(동작은 ossecDbg12I '잠금 ②' — 일반 계정 셸이 sudo 에 넘기는 인자 · 권한 오류가 보임).
 *  I16-3  신호 글 '쌓이면 번호가 낮은 신호부터' 가 INT 에서 틀렸다 → 'INT 가 있으면 INT, 없으면 번호가 가장 낮은 신호'(동작은 ossecDbg13I 'L14-5' · 글은 ossecDbg16I).
 *  I16-4  '/dev 통째 묶기' 스윕을 금지 목록에서 허용 목록으로 다시 설계 — 묶기 종류 mount 는 헬퍼(_nsDev.js) 안에서만(저장소 스윕은 ossecDbg12I · 표본은 13I · 16I).
 *         여기서는 허용 목록 자체(파일 둘 · 헬퍼 안의 묶기 줄 · 헬퍼가 내는 글)를 표본 자료의 '헬퍼 고정' 글과 글자로 고정하고 옛 꼴 재현 줄의 가드를 본다.
 *  I16-5  OS 보안 root 전용 e2e(ossecDbg2R)가 CI 어디서도 돌지 않았다 → root 단계 목록에(목록 대조는 ossecDbg16I · ciShard3875 ⑥).
 *  I16-6  root 단계 관문이 건너뜀 수만 봤다(이름 거름이면 시험이 0개여도 통과) → 돈 시험 수 하한(min_pass) · 파일 이름 줄 없음(관문 실행은 ossecDbg3I F-2).
 *
 * ⚠ uninstall.sh 는 통째로 돌리지 않는다 — 함수만 떼어 임시 폴더에서 돌린다(통째 실행은 ossecDbg10I 의 격리 하네스 안에서만).
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findBindMounts, nsDevMountLines, nsDevCoverLines, nsRootBaseLines, nsLegacyDevLines, BIND_ALLOWED_FILES, NS_DEVS } from './_nsDev.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const UNINSTALL = rd('packaging/offline/uninstall.sh');
const COLLECTOR_SH = rd('packaging/offline/local-collector.sh');
const LIBTXT = rd('packaging/offline/release-verify-lib.sh');
const DOC = rd('packaging/offline/OFFLINE-INSTALL.md');
const CI = rd('.github/workflows/ci.yml');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const BASE = fs.mkdtempSync(path.join(process.env.DVC_TEST_ORIG_TMPDIR || os.tmpdir(), 'ossec-dbg17i-'));
fs.chmodSync(BASE, 0o755);
process.on('exit', () => { try { fs.rmSync(BASE, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
let seq = 0;
const tmp = (p) => { const d = path.join(BASE, `${p}${++seq}`); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o755); return d; };
function shellFn(text, name) {
  const a = text.indexOf(`\n${name}() {`);
  if (a < 0) return null;
  const b = text.indexOf('\n}\n', a + 1);
  return b < 0 ? null : text.slice(a + 1, b + 2);
}
const SAMPLES = JSON.parse(rd('server/test/fixtures/devBindSweep.json'));
const pin = (note) => { const s = SAMPLES.find((x) => x.note === `헬퍼 고정 — ${note}`); assert.ok(s, `표본 자료에 '헬퍼 고정 — ${note}'`); return s.text; };

/* ── I16-1 퍼지 — 로컬 수집 프로세스 설정 폴더 ──────────────────────────────────────────────────────────────── */
const MARK_LINE = /\nVP_COLLECTOR_MARK_RE='[^\n]*\n/.exec(UNINSTALL)?.[0] || '';
const PURGE_FN = shellFn(UNINSTALL, 'vp_purge_collector_dir');
const CONFIG_FN = shellFn(UNINSTALL, 'vp_purge_config_dir');
/** 떼어 낸 함수를 set -euo pipefail(uninstall.sh 와 같다)로 돌린다 → { status, out } */
const runPurge = (dir, user) => {
  const r = spawnSync('bash', ['-c', `set -euo pipefail\n${MARK_LINE}\n${PURGE_FN}\nvp_purge_collector_dir "$1" "$2"\necho "rc=$?"`, '_', dir, user], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const ME = (spawnSync('id', ['-un'], { encoding: 'utf8' }).stdout || '').trim();
/** local-collector.sh enable 이 만드는 꼴(폴더 0750 · portal.env 0640 · 표지 · 비밀 줄) — 같은 표지 줄을 그 스크립트에서 읽는다 */
function collectorDir(parent, { marker = true, envLink = false } = {}) {
  const d = path.join(parent, 'vmware-portal-collector');
  fs.mkdirSync(d, { mode: 0o750 });
  const env = `# 로컬 수집 프로세스\n${marker ? 'LOCAL_COLLECTOR=1\n' : ''}EDGE_MODE=all\nEDGE_TOKEN=tok-not-real\nSECRETS_KEY=key-not-real\n`;
  if (envLink) { fs.writeFileSync(path.join(parent, 'elsewhere.env'), env); fs.symlinkSync(path.join(parent, 'elsewhere.env'), path.join(d, 'portal.env')); } else fs.writeFileSync(path.join(d, 'portal.env'), env, { mode: 0o640 });
  fs.writeFileSync(path.join(d, 'secrets-key'), 'k', { mode: 0o600 });
  fs.writeFileSync(path.join(d, 'vcenters.json'), '{"vcenters":[]}', { mode: 0o600 });
  return d;
}

test('I16-1 정적 — --purge 는 설정 폴더(링크면 지우지 않음) → 로컬 수집 프로세스 설정 폴더 → 계정 순으로 지운다(소유 확인이 서비스 계정 uid 를 보므로 계정보다 먼저) · 퍼지가 아니면 둘 다 남기고 알린다 · 주석이 동작과 같다', () => {
  assert.ok(PURGE_FN && CONFIG_FN && MARK_LINE, '함수 · 표지 정의');
  const purge = UNINSTALL.slice(UNINSTALL.indexOf('if [[ "$PURGE" -eq 1 ]]; then'), UNINSTALL.indexOf('\nfi\n', UNINSTALL.indexOf('if [[ "$PURGE" -eq 1 ]]; then')));
  const cfg = purge.indexOf('  vp_purge_config_dir "$CONFIG_DIR"\n');
  const col = purge.indexOf('  vp_purge_collector_dir "${CONFIG_DIR}-collector" "$SERVICE_USER"\n');
  const acct = purge.indexOf('  vp_purge_marked_user "$SERVICE_USER" "$VP_PORTAL_MARK"\n');
  assert.ok(cfg > 0 && col > cfg && acct > col, `순서: 설정 → 수집 폴더 → 계정\n${purge}`);
  assert.doesNotMatch(purge, /rm -rf "\$CONFIG_DIR"/, '설정 폴더를 링크 확인 없이 지우지 않는다');
  const keep = purge.slice(purge.indexOf('\nelse\n'));
  assert.match(keep, /로컬 수집 프로세스 설정 유지: \$\{CONFIG_DIR\}-collector {2}\(중앙 공유 토큰 · 봉인 키가 든다 — 완전 삭제는 --purge\)/, '퍼지가 아니면 남긴다고 알린다');
  // 예전 주석 '같은 규칙으로 남긴다' 는 퍼지에서도 남기는 동작과 맞았다(반증이 짚은 어긋남은 '같은 규칙' 이라는 말) — 이제 퍼지면 지운다고 말한다
  assert.match(UNINSTALL, /disable --now vmware-portal-collector 2>\/dev\/null \|\| true {3}# [^\n]*--purge 가 아니면 남기고 --purge 면 지운다\(아래 vp_purge_collector_dir/);
  assert.doesNotMatch(UNINSTALL, /CONFIG_DIR 과 같은 규칙으로 남긴다\n/);
  assert.match(UNINSTALL.slice(0, 1200), /--purge 는 설정 폴더와 함께 로컬 수집 프로세스 설정 폴더\(<설정 폴더>-collector/, '머리말 사용법');
  assert.match(DOC, /`--purge` 는 로컬 수집 프로세스 설정 폴더\(`\/etc\/vmware-portal-collector` — `local-collector\.sh enable` 이 만든 것\)도 지운다/);
  assert.match(DOC, /설정 폴더\(`\/etc\/vmware-portal`\)도 링크면 지우지 않고 알린다/);
  assert.match(COLLECTOR_SH, /포탈을 지울 때는 uninstall\.sh --purge 가 함께 지운다/, 'disable 안내도 퍼지를 말한다');
});

test('I16-1 표지 — uninstall.sh 의 표지 판정은 local-collector.sh 가 쓰는 줄을 받고 · 중앙(localCollector/assign.js MARKER)과 같은 입력에 같은 답을 낸다', () => {
  const js = /const MARKER = (\/\^[^\n]+\/m);/.exec(rd('server/src/localCollector/assign.js'))?.[1];
  assert.ok(js, '중앙 표지 정규식');
  const MARKER = new Function(`return ${js};`)();
  const written = /echo "(LOCAL_COLLECTOR=[^"]*)"/.exec(COLLECTOR_SH)?.[1];
  assert.equal(written, 'LOCAL_COLLECTOR=1', 'local-collector.sh 가 쓰는 표지 줄');
  const lines = [written, ' LOCAL_COLLECTOR = "true" ', "LOCAL_COLLECTOR='1'\r", 'LOCAL_COLLECTOR=1\t', 'LOCAL_COLLECTOR=0', '#LOCAL_COLLECTOR=1', 'LOCAL_COLLECTOR=11', 'XLOCAL_COLLECTOR=1', 'LOCAL_COLLECTOR=', 'LOCAL_COLLECTOR=yes'];
  for (const l of lines) {
    const sh = spawnSync('bash', ['-c', `${MARK_LINE}\nprintf '%s\\n' "$1" | grep -Eq -- "$VP_COLLECTOR_MARK_RE"`, '_', l]).status === 0;
    assert.equal(sh, MARKER.test(l), `같은 판정: ${JSON.stringify(l)} — uninstall ${sh}`);
  }
});

test('I16-1 vp_purge_collector_dir — local-collector.sh 가 만든 꼴(표지 · 소유)이면 비밀과 함께 지우고 · 없음은 조용히 · 링크 · 폴더 아님 · 표지 없음 · portal.env 가 링크면 지우지 않고 남은 비밀을 알린다', () => {
  assert.ok(ME, '지금 계정 이름');
  // 지움 — 소유가 그 서비스 계정(여기서는 이 시험의 계정 — root 로 돌면 uid 0 이라 root 소유 갈래)
  {
    const p = tmp('col'); const d = collectorDir(p);
    const r = runPurge(d, ME);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, new RegExp(`==> 로컬 수집 프로세스 설정 제거: ${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(중앙 공유 토큰 · 봉인 키 · 넘긴 vCenter 자격증명 포함\\)`));
    assert.equal(fs.existsSync(d), false, '폴더째 지웠다(portal.env · secrets-key · vcenters.json)');
  }
  // 없음 — 아무 말 없이 0(로컬 수집 프로세스를 켠 적 없는 서버)
  {
    const p = tmp('col');
    const r = runPurge(path.join(p, 'vmware-portal-collector'), ME);
    assert.equal(r.status, 0); assert.equal(r.out.trim(), 'rc=0');
  }
  // 링크 — 링크도 대상도 그대로 · 대상에 비밀이 남을 수 있다고 알린다(링크만 지우고 '제거' 라 하지 않는다)
  {
    const p = tmp('col'); const real = collectorDir(p);
    const ln = path.join(p, 'link-collector'); fs.symlinkSync(real, ln);
    const r = runPurge(ln, ME);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /⚠ 로컬 수집 프로세스 설정 자리\(.*link-collector\)가 링크입니다\(→ .*vmware-portal-collector\) — 이 설치가 둔 것이 아니라 지우지 않았습니다\. 링크 대상에 중앙 공유 토큰 · 봉인 키\(portal\.env · secrets-key\)가 남아 있을 수 있습니다/);
    assert.ok(fs.lstatSync(ln).isSymbolicLink() && fs.existsSync(path.join(real, 'portal.env')), '링크 · 대상 그대로');
  }
  // 폴더 아님
  {
    const p = tmp('col'); const f = path.join(p, 'vmware-portal-collector'); fs.writeFileSync(f, 'x');
    const r = runPurge(f, ME);
    assert.match(r.out, /가 폴더가 아닙니다 — 이 설치가 둔 것이 아니라 지우지 않았습니다/); assert.ok(fs.existsSync(f));
  }
  // 표지 없음 · portal.env 없음 · portal.env 가 링크(표지가 있는 파일을 가리켜도)
  for (const [label, make] of [['표지 없음', (p) => collectorDir(p, { marker: false })], ['portal.env 없음', (p) => { const d = collectorDir(p); fs.rmSync(path.join(d, 'portal.env')); return d; }], ['portal.env 가 링크', (p) => collectorDir(p, { envLink: true })]]) {
    const p = tmp('col'); const d = make(p);
    const r = runPurge(d, ME);
    assert.equal(r.status, 0, `${label}: ${r.out}`);
    assert.match(r.out, /는 local-collector\.sh 가 만든 로컬 수집 프로세스 설정 폴더인지 알 수 없어\(portal\.env 의 LOCAL_COLLECTOR=1 표지 없음\) 지우지 않았습니다 — 그 안에 비밀\(portal\.env · secrets-key · vcenters\.json\)이 있으면 확인한 뒤 직접 지우세요\(rm -rf -- /, label);
    assert.ok(fs.existsSync(path.join(d, 'secrets-key')), `${label}: 지우지 않았다`);
  }
});

test('I16-1 vp_purge_collector_dir 소유 — 소유가 root 나 그 서비스 계정이 아니면 지우지 않고 알린다 · 서비스 계정 소유면 지운다 · 계정이 이미 없으면(주인 없는 uid) 지우지 않는다', { skip: !IS_ROOT && 'root 필요(남의 소유 폴더를 만든다)' }, () => {
  const nobody = (spawnSync('id', ['-un', '65534'], { encoding: 'utf8' }).stdout || '').trim();
  assert.ok(nobody, 'uid 65534 계정');
  {
    const p = tmp('own'); const d = collectorDir(p); fs.chownSync(d, 65534, 65534);
    const r = runPurge(d, 'root');
    assert.match(r.out, /⚠ 로컬 수집 프로세스 설정 폴더\(.*\)의 소유\(uid 65534\)가 root 나 서비스 계정 root 이 아니라 이 설치가 만든 것인지 알 수 없어 지우지 않았습니다 — 그 안의 portal\.env · secrets-key · vcenters\.json 에 중앙 공유 토큰 · 봉인 키 · vCenter 자격증명이 있을 수 있습니다/);
    assert.ok(fs.existsSync(d));
  }
  {
    const p = tmp('own'); const d = collectorDir(p); fs.chownSync(d, 65534, 65534);
    const r = runPurge(d, nobody);
    assert.match(r.out, /==> 로컬 수집 프로세스 설정 제거:/, r.out);
    assert.equal(fs.existsSync(d), false, '서비스 계정 소유(local-collector.sh 의 install -d -o <계정>) — 지운다');
  }
  {
    const p = tmp('own'); const d = collectorDir(p); fs.chownSync(d, 54321, 54321);   // 계정을 이미 지웠고 그 uid 만 남은 꼴(--force 재실행 등)
    const r = runPurge(d, 'vp-no-such-user-17i');
    assert.match(r.out, /의 소유\(uid 54321\)가 root 나 서비스 계정 vp-no-such-user-17i 이 아니라/);
    assert.ok(fs.existsSync(d));
  }
});

test('I16-1 vp_purge_config_dir — 설정 폴더가 링크면 링크도 대상도 지우지 않고 알린다 · 폴더면 지운다', () => {
  const p = tmp('cfg');
  const real = path.join(p, 'real'); fs.mkdirSync(real); fs.writeFileSync(path.join(real, 'portal.env'), 'AUTH_SECRET=x\n');
  const ln = path.join(p, 'vmware-portal'); fs.symlinkSync(real, ln);
  const run = (d) => spawnSync('bash', ['-c', `set -euo pipefail\n${CONFIG_FN}\nvp_purge_config_dir "$1"; echo "rc=$?"`, '_', d], { encoding: 'utf8' });
  const a = run(ln);
  assert.match(a.stdout, /⚠ 설정 자리\(.*vmware-portal\)가 링크입니다\(→ .*real\) — 링크만 지우고 대상의 설정 · 비밀을 남기게 되므로 지우지 않았습니다/);
  assert.ok(fs.lstatSync(ln).isSymbolicLink() && fs.existsSync(path.join(real, 'portal.env')));
  const b = run(real);
  assert.match(b.stdout, /^rc=0$/m); assert.equal(fs.existsSync(real), false);
});

test('I16-1 로컬 수집 프로세스가 설정 폴더 밖에 남기는 비밀 — 코드 근거(유닛 쓰기 자리 하나 · 임시 폴더 사설 · 보고서 자리도 그 폴더) · 중앙 portal.env 에 더한 CENTRAL_TOKEN 은 설정 폴더 안', () => {
  const unit = rd('packaging/offline/vmware-portal-collector.service');
  assert.match(unit, /^ReadWritePaths=@CONFIG_DIR@-collector$/m, '쓰기 자리는 그 폴더 하나(앱 · 설정 폴더 밖은 ProtectSystem=full 아래 /etc · /usr 읽기 전용)');
  assert.match(unit, /^PrivateTmp=true$/m, '임시 파일은 단위의 사설 /tmp · /var/tmp(단위가 멈추면 사라진다)');
  assert.match(unit, /--report-directory=@CONFIG_DIR@-collector/, '치명 오류 보고서도 그 폴더(환경 변수는 싣지 않는다 — --report-exclude-env)');
  assert.match(unit, /--report-exclude-env/);
  assert.match(unit, /^EnvironmentFile=@CONFIG_DIR@-collector\/portal\.env$/m);
  // 중앙 portal.env 에 더하는 CENTRAL_TOKEN 줄은 중앙 설정 폴더(CENV=$CONFIG_DIR/portal.env) — 퍼지의 설정 폴더 지우기가 함께 지운다
  assert.match(COLLECTOR_SH, /^CENV="\$CONFIG_DIR\/portal\.env"$/m);
  assert.match(COLLECTOR_SH, /^COL_DIR="\$\{CONFIG_DIR\}-collector"$/m);
  // 중앙이 수집 프로세스 쪽에 쓰는 곳도 그 폴더 하나(봉인 키 · 정책 · vcenters.json — assign.js)
  const assign = rd('server/src/localCollector/assign.js');
  assert.match(assign, /export const collectorDir = \(\) => process\.env\.LOCAL_COLLECTOR_DIR \|\| `\$\{String\(config\.configDir\)\.replace\(\/\\\/\+\$\/, ''\)\}-collector`;/);
  assert.equal((assign.match(/atomicWriteFileSync\(path\.join\(/g) || []).length, 2, '쓰기 두 곳(봉인 키 · 정책 파일 · vcenters.json) 모두 그 폴더 안');
});

/* ── I16-2 잠금 안내 — 알림과 문서가 같은 명령 ──────────────────────────────────────────────────────────── */
test('I16-2 — 알림(lib)과 설치 문서가 같은 find 꼴을 싣는다(sudo · -ignore_readdir_race · 따옴표 안의 -path · 오류를 숨기지 않음) · 0줄의 뜻과 sudo 가 없을 때를 말한다', () => {
  const fn = shellFn(LIBTXT, 'vp_install_lock');
  const code = fn.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const FIND = "sudo find /proc -ignore_readdir_race -mindepth 3 -maxdepth 3 -path '/proc/[0-9]*/fd/*' -lname ";
  assert.ok(code.includes(`${FIND}'$f*' — `), '알림');
  assert.ok(DOC.includes(`\`${FIND}'/run/vmware-portal-install/install.lock*'\``), '문서');
  assert.equal(/VP_INSTALL_LOCK_DIR=\/run\/vmware-portal-install\n/.test(LIBTXT), true, '알림의 $f 는 그 폴더의 install.lock(문서의 글자와 같은 자리)');
  assert.match(code, /sudo 없이 일반 계정으로 돌리면 남의 프로세스를 읽지 못해\(Permission denied\) 찾지 못합니다 · 권한 오류 없이 아무것도 나오지 않으면 잠금을 쥔 실행이 없습니다/);
  assert.doesNotMatch(code, /-lname '\$f\*' 2>\/dev\/null/, '오류를 숨기지 않는다');
  assert.match(DOC, /`\/proc\/\[0-9\]\*\/fd\/\*` 는 따옴표 안이라 부르는 셸이 펼치지 않고\n {2}find 가 root 로 맞춰 본다/);
  assert.match(DOC, /권한 오류 없이 아무것도 나오지 않으면 잠금을 쥔 실행이 없다/);
});

/* ── I16-4 허용 목록 — 파일 · 헬퍼 안의 줄 · 헬퍼가 내는 글 ───────────────────────────────────────────────────── */
test('I16-4 허용 목록 — 묶기 mount 를 쓸 수 있는 파일은 헬퍼 · 표본 자료 둘뿐 · 헬퍼 안의 묶기 줄은 정해 둔 줄(표본 자료의 헬퍼 고정 글과 글자로) · 헬퍼가 내는 글도 고정 글과 같다', () => {
  assert.deepEqual([...BIND_ALLOWED_FILES], [path.join('server', 'test', '_nsDev.js'), path.join('server', 'test', 'fixtures', 'devBindSweep.json')]);
  assert.ok(Object.isFrozen(BIND_ALLOWED_FILES), '부르는 쪽이 목록을 늘리지 못한다');
  const self = rd('server/test/_nsDev.js');
  const lines = findBindMounts(self).map((h) => self.split('\n')[h.line - 1].trim());
  assert.deepEqual(lines, pin('_nsDev.js 안의 묶기 줄(줄마다 · 앞뒤 공백 뺌)').split('\n'), '헬퍼에 새 묶기 줄이 생기면 표본 자료의 이 고정 글을 함께 고친다(검토 표지)');
  assert.equal(lines.length, 8);
  assert.equal(nsDevMountLines(), pin('nsDevMountLines()'));
  assert.equal(nsDevCoverLines('"$W/devstage"'), pin(`nsDevCoverLines('"$W/devstage"')`));
  assert.equal(nsRootBaseLines(), pin('nsRootBaseLines()'));
  assert.equal(nsRootBaseLines({ usrLocal: true, hostNode: true }), pin('nsRootBaseLines({ usrLocal: true, hostNode: true })'));
  // 바탕 줄은 장치 줄(헬퍼 한 벌)을 그대로 품고 · /usr · lib 폴더 · node 폴더는 읽기 전용으로 다시 단다 · /dev 를 통째로 묶는 줄이 없다
  const base = nsRootBaseLines({ usrLocal: true, hostNode: true });
  assert.ok(base.includes(`\n${nsDevMountLines()}\n`));
  for (const dst of ['"$RT/usr"', '"$RT/hostnode"', '"$RT/$l"']) assert.ok(base.includes(`-o remount,bind,ro ${dst}`), dst);   // 묶기 글자를 이 파일에 쓰지 않는다(허용 목록 스윕)
  assert.doesNotMatch(base, /"\/dev"|\s\/dev\s|\/dev"? "\$RT\/dev"/);
  // 옛 꼴 재현 줄은 대역 장치 폴더에만 — 호스트 /dev · / · 그것으로 풀리는 경로 · 장치가 없는 폴더면 던진다
  for (const bad of ['/dev', '/dev/', '/', '/proc/self/root', '/proc/self/root/dev', '/./dev']) assert.throws(() => nsLegacyDevLines(bad, 'rbind'), /대역 장치 폴더가 아니다|경로가 이상하다/, bad);
  assert.throws(() => nsLegacyDevLines(tmp('nodev'), 'rbind'), /ENOENT|문자 장치가 아니다/);
  assert.throws(() => nsLegacyDevLines('/dev;x', 'rbind'), /경로가 이상하다/);
});

test('I16-4 옛 꼴 재현 줄 — 대역 장치 폴더(mknod)면 고정 글 그대로 · 종류가 둘뿐 · 장치가 하나라도 문자 장치가 아니면 던진다', { skip: !IS_ROOT && 'root 필요(mknod)' }, () => {
  const d = tmp('fakedev');
  for (const [n, a, b] of [['null', 1, 3], ['zero', 1, 5], ['random', 1, 8], ['urandom', 1, 9], ['tty', 5, 0]]) assert.equal(spawnSync('mknod', ['-m', '666', path.join(d, n), 'c', String(a), String(b)]).status, 0, n);
  assert.equal(nsLegacyDevLines(d, 'rbind'), pin("nsLegacyDevLines(<대역 폴더>, 'rbind')").replace('@SRC@', d));
  assert.equal(nsLegacyDevLines(d, 'bind-rw'), pin("nsLegacyDevLines(<대역 폴더>, 'bind-rw')").replaceAll('@SRC@', d));
  assert.throws(() => nsLegacyDevLines(d, 'move'), /옛 꼴 종류/);
  // 장치 하나를 보통 파일로 바꾼 폴더 — 대역 장치 폴더가 아니다(호스트 장치와 같은 inode 인 폴더는 만들지 않는다 — 호스트 /dev 에 하드 링크를 걸지 않는다)
  fs.rmSync(path.join(d, 'tty')); fs.writeFileSync(path.join(d, 'tty'), '');
  assert.throws(() => nsLegacyDevLines(d, 'rbind'), /대역 장치 tty 이 문자 장치가 아니다/);
});

test('I16-4 반증 16회차 탐침 45 — 양 33 · 허용 목록에서 걸리는 옛 음 9(안전 쪽) · 음 3 이 표본에 있고 판정이 맞다 · 옵션을 정적으로 알 수 없는 꼴도 걸린다', () => {
  const probes = SAMPLES.filter((s) => s.note.startsWith('반증 16회차 I16-4 탐침 — '));
  assert.equal(probes.length, 45);
  assert.equal(probes.filter((s) => s.want).length, 42);
  for (const s of probes) assert.equal(findBindMounts(s.text).length > 0, s.want, `${s.note}: ${JSON.stringify(s.text)}`);
  const unk = SAMPLES.filter((s) => /^반증 16회차 I16-4 (더함 — 양|탐침 — (파이썬 목록 더하기|JS concat))/.test(s.note));
  assert.ok(unk.length >= 12);
  for (const s of unk) assert.ok(findBindMounts(s.text).length > 0, s.note);
  const why = (t) => findBindMounts(t)[0]?.why || '';
  assert.match(why(SAMPLES.find((s) => /위치 인자 "\$@"/.test(s.note)).text), /옵션을 정적으로 알 수 없다\(위치 인자/);
  assert.match(why(SAMPLES.find((s) => /풀리지 않는 인자 배열/.test(s.note)).text), /인자 배열 args 을 같은 파일의 대입으로 풀지 못함/);
});

/* ── I16-5 · I16-6 CI root 단계 ───────────────────────────────────────────────────────────────────────── */
const STEP = (() => { const a = CI.indexOf('- name: 설치 스크립트 시험 — root 로'); assert.ok(a > 0); return CI.slice(a, CI.indexOf('\n      - ', a + 1)); })();
const RUN_LINE = /sudo env "PATH=\$PATH" node --test [^\n]*/.exec(STEP)?.[0] || '';
const ROOT_LIST = [...RUN_LINE.matchAll(/ (test\/[A-Za-z0-9]+\.test\.js)(?= |$)/g)].map((m) => m[1]);

test('I16-5 — root 단계가 OS 보안 root 전용 e2e(ossecDbg2R)와 이 파일을 돌린다 · 목록 파일이 모두 있고 겹치지 않는다 · 2R 의 e2e 가 러너에서 도는 조건(root · setpriv · python3 · nobody 가 들어오는 /tmp)을 관문 안내가 말한다', () => {
  for (const f of ['test/ossecDbg2R.test.js', 'test/ossecDbg17I.test.js']) assert.ok(ROOT_LIST.includes(f), f);
  assert.equal(new Set(ROOT_LIST).size, ROOT_LIST.length, '겹치는 파일 없음');
  for (const f of ROOT_LIST) assert.ok(fs.existsSync(path.join(ROOT, 'server', f)), f);
  // 2R 의 e2e 건너뜀 조건 — 러너 root 단계에서 모두 참이어야 한다(아니면 건너뜀 → 관문 실패로 드러난다)
  const r2 = rd('server/test/ossecDbg2R.test.js');
  assert.match(r2, /const SHARED_TMP = process\.env\.DVC_TEST_ORIG_TMPDIR \|\| os\.tmpdir\(\);/, '공유 임시 폴더는 격리 전의 TMPDIR(sudo 아래에서는 /tmp)');
  assert.match(r2, /const canDrop = isRoot && has\('setpriv'\) && has\('python3'\)/);
  assert.match(STEP, /python3\([^)]*ossecDbg2R 선점 경쟁\) · nobody 가 \/tmp 에 들어옴\(ossecDbg2R\)/);
  // 이 파일의 root 전용 시험(소유 · mknod)도 root 단계에서만 돈다 — 샤드에서는 건너뛴다(그래서 목록에 있다)
  const self = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8');
  assert.ok(self.split(`{ ${'skip'}: !IS_ROOT`).length - 1 >= 2);
});

test('I16-6 — root 단계 관문은 돈 시험 수 하한(min_pass)과 파일 이름 줄 없음도 본다 · 하한은 목록 파일의 맨 위 test( 수 이하(늘 지킬 수 있다)이고 그보다 많이 낮지 않다 · 명령에 이름 거름 · 샤드 인자가 없다', () => {
  assert.doesNotMatch(RUN_LINE, /--test-name-pattern|--test-skip-pattern|--test-only|--test-shard|--test-concurrency=0/, '거름 · 샤드 인자가 없다');
  const minPass = Number(/\n {10}min_pass=(\d+)\n/.exec(STEP)?.[1]);
  const top = ROOT_LIST.map((f) => (fs.readFileSync(path.join(ROOT, 'server', f), 'utf8').match(/^test(?:\.(?:skip|todo|only))?\(/gm) || []).length);
  const sum = top.reduce((a, b) => a + b, 0);
  assert.ok(Number.isInteger(minPass) && minPass > ROOT_LIST.length, `하한 ${minPass} 은 파일 수(${ROOT_LIST.length} — 모두 거른 꼴의 # pass)보다 크다`);
  assert.ok(minPass <= sum, `하한 ${minPass} ≤ 맨 위 test( 수 ${sum}(반복문으로 만드는 시험은 더 많이 돈다 — 하한은 늘 지킨다)`);
  assert.ok(minPass >= sum - 10, `하한 ${minPass} 이 맨 위 test( 수 ${sum} 보다 10 넘게 낮다 — 시험을 더했으면 ci.yml 의 min_pass 를 ${sum} 으로 올린다`);
  assert.match(STEP, /if \[ -z "\$passed" \] \|\| \[ "\$passed" -lt "\$min_pass" \]; then echo "::error::/);
  assert.match(STEP, /if grep -Eq '\^\(not \)\?ok \[0-9\]\+ - test\/\[\^ \]\+\[\.\]test\[\.\]js\$' "\$out"; then echo "::error::/);
});
