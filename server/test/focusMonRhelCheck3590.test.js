/**
 * focusMonRhelCheck3590.test.js — 실서버 확인 도구(묶음 C ①②③ · 사용자 "모두 넣어서 구현해줘" · 고른 것 '확인 도구까지 만들기').
 *  ① 생성물(packaging/tools/focusmon-rhel-check.sh)은 생성기 결과와 같다 · 수집 원문은 포탈이 보내는 스크립트 그대로
 *  ② 읽기 전용: 결과 파일 하나 말고는 쓰지 않는다(쓰기 · 계정 · 권한 명령 없음 · sudo 는 -n · root 로는 정해 둔 읽기 명령만)
 *  ③ 이 컨테이너에서 실제로 돈다(sh · bash · dash) · 결과 파일을 덮어쓰지 않는다 · 인자 검사
 *  ④ 변환기: 호스트 이름을 가리고 · 포탈 해석기로 다시 읽어 프레임 2개 이상일 때만 픽스처를 쓴다 · 아는 키만 · 판정 요약
 *  ⑤ 받은 RHEL 픽스처(rhel-*.txt)는 모두 포탈 해석기로 읽힌다(사용자가 결과 파일을 주면 이 시험이 그 원문을 고정한다)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(HERE, '..', '..');
const GEN = path.join(ROOT, 'scripts', 'focusmon-rhel-check.mjs');
const CONV = path.join(ROOT, 'scripts', 'focusmon-fixture.mjs');
const OUT = path.join(ROOT, 'packaging', 'tools', 'focusmon-rhel-check.sh');
const FIX = path.join(HERE, 'fixtures', 'focusmon');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fmck3590-'));

const G = await import(GEN);
const C = await import(CONV);
const P = await import('../src/focusmon/parse.js');
const SCRIPT = await import('../src/focusmon/script.js');

/** 수집 원문(포탈 스크립트 — 이미 상수로 고정된 것)을 뺀 확인 도구 본문. */
const wrapperPart = (text) => { const a = text.indexOf("cat <<'DVC_FM_CHECK_COLLECT_EOF'"); const b = text.indexOf('\nDVC_FM_CHECK_COLLECT_EOF\n'); return text.slice(0, a) + text.slice(b); };

test('① 생성물은 생성기 결과와 같다 · 수집 원문은 포탈이 보내는 스크립트 그대로', async () => {
  const want = await G.generate();
  assert.equal(fs.readFileSync(OUT, 'utf8'), want, 'node scripts/focusmon-rhel-check.mjs 로 다시 만드세요');
  assert.ok(want.includes(`\n${SCRIPT.scriptFor(2, 5)}`), '수집 스크립트 사본을 두 벌 두지 않는다');
  assert.throws(() => G.buildCheckScript('echo DVC_FM_CHECK_COLLECT_EOF'), /끝 표지/);
  assert.equal(fs.statSync(OUT).mode & 0o111, 0o111, '실행 권한');
});

test('② 읽기 전용 — 결과 파일 하나 말고는 쓰지 않는다 · sudo 는 -n · root 로는 정해 둔 읽기 명령만', async () => {
  // 명령 이름 목록(command -v 로 '있는가' 만 본다)은 실행이 아니다 — 그 한 줄은 빼고 본다(그 줄이 command -v 만 하는지는 따로 본다)
  const full = wrapperPart(await G.generate());
  const haveLine = full.split('\n').find((l) => l.startsWith('for c in sshd '));
  assert.ok(haveLine); assert.match(full, /for c in sshd [^\n]*; do\n  if command -v "\$c" >\/dev\/null 2>&1; then HAVE="\$HAVE \$c"; fi\ndone/);
  const w = full.replace(haveLine, '').replace(/^\s*#.*$/gm, '');   // 주석 줄은 뺀다
  for (const bad of [/\brm\b/, /\bmv\b/, /\bchmod\b/, /\bchown\b/, /\buseradd\b/, /\busermod\b/, /\buserdel\b/, /\bchage\b/, /\btee\b/, /\binstall\s/, /\bsed -i/, /\bcp\b/, /\bln\b/, /\bmkdir\b/, /\bvisudo\b/, /\bsystemctl\b/, /\brestorecon\b/, />>/])
    assert.doesNotMatch(w, bad, `쓰기 · 바꾸기 명령 없음: ${bad}`);
  // 쓰는 곳: exec 3>"$OUT" 하나 · 나머지 리다이렉트는 &3 · /dev/null · 2>&1
  const redirs = [...w.matchAll(/(\d?)>(?!&)\s*("[^"]*"|\S+)/g)].map((m) => (m[2].startsWith('"') ? m[2] : m[2].replace(/[)"';]+$/, '')));
  assert.deepEqual([...new Set(redirs)].sort(), ['"$OUT"', '/dev/null'].sort(), `리다이렉트 대상 ${JSON.stringify([...new Set(redirs)])}`);
  // sudo 를 부르는 곳(뒤에 깃발이 오는 것)은 모두 -n(비밀번호 없이) — 판 글자를 읽는 -V 만 예외 · 깃발 없이 부르는 곳은 없다
  const flags = [...w.matchAll(/\bsudo\s+(-[A-Za-z])/g)].map((m) => m[1]);
  assert.ok(flags.length >= 8);
  assert.deepEqual([...new Set(flags)].sort(), ['-V', '-n'].sort(), `sudo 깃발 ${JSON.stringify([...new Set(flags)])}`);
  const bare = [...w.matchAll(/(^|[\s(;&|])sudo\s+(?!-[nV]\b)(?!>\/dev\/null)(?!\$\()(\S+)/gm)].map((m) => m[2]);
  assert.deepEqual(bare, [], '깃발 없는 sudo 실행 없음');
  const rootCmds = [...w.matchAll(/lim 10 sudo -n (\S+)( \S+)?/g)].map((m) => `${m[1]}${m[2] || ''}`);
  for (const c of rootCmds) assert.ok(['"$SSHD" -T', 'grep -Ec', "sh -c", 'test -e', 'sudo -n'].some((x) => c.startsWith(x)), `root 로 도는 것은 읽기뿐: ${c}`);
  assert.match(w, /set -C\nexec 3>"\$OUT"/, '결과 파일은 없을 때만 만든다(noclobber)');
  assert.match(w, /umask 077/, '결과 파일은 0600');
});

test('③ 이 컨테이너에서 실제로 돈다(sh · bash · dash) · 덮어쓰지 않는다 · 인자 검사', () => {
  for (const sh of ['sh', 'bash', 'dash']) {
    if (spawnSync('sh', ['-c', `command -v ${sh}`]).status !== 0) continue;
    const d = tmp();
    try {
      const out = path.join(d, 'r.txt');
      const r = spawnSync(sh, [OUT, '-o', out, '-t', '3'], { cwd: d, encoding: 'utf8', timeout: 60_000 });
      assert.equal(r.status, 0, `${sh}: ${r.stderr}`);
      const c = C.parseCheck(fs.readFileSync(out, 'utf8'));
      assert.ok(c.ended && c.collect.length > 20, `${sh}: 끝 표지 · 수집 원문`);
      assert.equal(c.collectRc, 124, '정해 둔 초에 멈춤');
      assert.equal(fs.statSync(out).mode & 0o077, 0, '0600');
      const again = spawnSync(sh, [OUT, '-o', out, '-t', '3'], { cwd: d, encoding: 'utf8', timeout: 30_000 });
      assert.equal(again.status, 73, '있는 파일은 덮어쓰지 않는다');
      fs.symlinkSync('/etc/passwd', path.join(d, 'l.txt'));
      assert.equal(spawnSync(sh, [OUT, '-o', path.join(d, 'l.txt')], { encoding: 'utf8' }).status, 73, '링크도 쓰지 않는다');
      for (const bad of [['-t', '2'], ['-t', '121'], ['-t', 'x'], ['-x'], ['-o']]) assert.equal(spawnSync(sh, [OUT, ...bad], { cwd: d, encoding: 'utf8' }).status, 64, `${sh} ${bad}`);
    } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  }
});

test('④ 변환기 — 호스트 이름 가림 · 해석기로 다시 읽음 · 아는 키만 · 판정 요약 · 덮어쓰지 않음', () => {
  const d = tmp();
  try {
    const out = path.join(d, 'r.txt');
    assert.equal(spawnSync('sh', [OUT, '-o', out, '-t', '5'], { cwd: d, encoding: 'utf8', timeout: 60_000 }).status, 0);
    const fx = path.join(d, 'fx'); fs.mkdirSync(fx);
    const r = spawnSync(process.execPath, [CONV, out, '--name', 'unit', '--out', fx], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^③ ✔ 수집 원문 — 프레임 \d+개/m);
    const files = fs.readdirSync(fx).sort();
    assert.equal(files.length, 2);
    const txt = fs.readFileSync(path.join(fx, files.find((f) => f.endsWith('.txt'))), 'utf8');
    assert.match(txt, /^host redacted$/m); assert.doesNotMatch(txt, /^host (?!redacted)/m, '호스트 이름을 가렸다');
    let frames = 0; let hello = null;
    const p = P.createFrameParser({ onHello: (h) => { hello = h; }, onFrame: () => { frames += 1; } });
    for (const l of txt.split('\n')) p.push(l);
    assert.ok(frames >= 2 && hello.isLinux);
    const j = JSON.parse(fs.readFileSync(path.join(fx, files.find((f) => f.endsWith('.json'))), 'utf8'));
    assert.ok(Object.keys(j.keys).every((k) => C.KNOWN_KEYS.includes(k)), '아는 키만');
    assert.equal(spawnSync(process.execPath, [CONV, out, '--name', 'unit', '--out', fx], { encoding: 'utf8' }).status, 73, '덮어쓰지 않는다');
    assert.equal(spawnSync(process.execPath, [CONV, out, '--name', '../x', '--out', fx], { encoding: 'utf8' }).status, 64, '이름 규칙');
  } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
  // 남의 파일 — 모르는 키 · 규칙 밖 글자 · 첫 줄
  assert.throws(() => C.parseCheck('hello'), /결과 파일이 아닙니다/);
  const c = C.parseCheck('##CK 1 0123456789ab\n##CK meta\nk release Red Hat Enterprise Linux Server release 7.8 (Maipo)\nk evil x\nk kernel \u0007bad\n##CK collect 3\n##HELLO 1\nhost secret-db01\n##END\n##CK collect-rc 124\n##CK end');
  assert.equal(c.keys.evil, undefined); assert.match(c.keys.kernel, /글자 규칙 밖/);
  assert.equal(C.fixtureBase(c, 'site'), 'rhel-7.8-site');
  assert.deepEqual(C.redactCollect(c.collect), ['##HELLO 1', 'host redacted', '##END']);
  // 판정 — 모르는 것은 '확인 못 함'(값이 없다고 장애로 단정하지 않는다)
  const v = C.judgeCheck(c, { frames: 0 });
  assert.equal(v.find((x) => x.item.startsWith('sshd -T -C')).verdict, 'unknown');
  const ok = C.judgeCheck({ keys: { 'sshd-T-C': '0', 'l-U-denied': '1 0', 'l-U-root': '0 0', 'timeout-term': '124', 'timeout-kill': '137', python3: '3.6.8', 'home-opts': 'rw,nosuid,noexec' }, collectRc: 124 }, { frames: 3 });
  assert.equal(ok.find((x) => x.item.startsWith('sshd -T -C')).verdict, 'ok');
  assert.equal(ok.find((x) => x.item.startsWith('python3')).verdict, 'ok', 'RHEL 7.8 의 3.6.8');
  assert.equal(ok.find((x) => x.item.startsWith('홈 마운트')).verdict, 'warn');
});

test('⑤ 받은 RHEL 픽스처(rhel-*.txt)는 모두 포탈 해석기로 읽힌다', () => {
  const list = fs.readdirSync(FIX).filter((f) => /^rhel-.*\.txt$/.test(f));
  for (const f of list) {
    let frames = 0; let hello = null;
    const p = P.createFrameParser({ onHello: (h) => { hello = h; }, onFrame: () => { frames += 1; } });
    for (const l of fs.readFileSync(path.join(FIX, f), 'utf8').split('\n')) p.push(l);
    assert.ok(frames >= 2, `${f}: 프레임 ${frames}`); assert.equal(hello?.isLinux, true, f);
    assert.ok(fs.existsSync(path.join(FIX, f.replace(/\.txt$/, '.check.json'))), `${f}: 판정 요약 짝`);
  }
  // 아직 받은 원문이 없다 — 그 사실을 숨기지 않는다(문서 docs/focusmon-rhel-check.md 가 '실서버 미확인' 으로 적는다)
  assert.ok(list.length >= 0);
});
