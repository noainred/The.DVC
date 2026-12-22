/**
 * 진입 판정 하나(`util/isMainModule.js`) — rma 진입 결함의 재현 · 회귀 시험.
 *
 * 결함(재현 — 수정 전 실측): `rma/agent.js` 는 `path.resolve(argv[1]) === fileURLToPath(import.meta.url)` 로 진입을 가렸다. Node 는 진입 모듈의
 * import.meta.url 을 실제 경로로 풀지만 argv[1] 은 풀지 않아, 설치 폴더(또는 그 위)나 파일이 링크면 main 을 부르지 않고 **출력 없이 끝 코드 0** 으로
 * 끝났다(단위 Restart=always — 3초마다 뜨고 끝나기를 되풀이). 같은 판정이 15곳에 서로 다른 꼴로 복제돼 있었다 — 헬퍼 하나로 모았다.
 *
 *  ① 경로 판정(isEntryPath — import.meta.main 이 없는 Node 의 판정): 링크 폴더 · 링크 파일 · 확장자 없음 · 다른 파일 · argv 없음 · 경로 없음 · 한글/공백 경로
 *  ② isMainModule(meta): Node 가 준 import.meta.main 이 먼저 · 없으면 ①
 *  ③ 실제 프로세스: 링크 경로로 띄운 rma/agent.js · verifyCli.js · scripts/release-sign.mjs 가 진입한다(외부 접속 없이 — 곧바로 끝나는 인자로) ·
 *     `node -e` 로 불러오기만 하면 진입이 아니다 · 경로 판정(②의 폴백)도 실제 argv[1] 로 맞다
 *  ④ 소스 스윕(쓰임 허용 목록 — 반증 M2): server/src · scripts · packaging 에서 헬퍼 밖 argv 쓰임이 index 1 에 닿지 않고 Node 의 진입 답(import.meta.main ·
 *     require.main · process.mainModule · module.parent)을 읽지 않는다 · 반증의 꼴 표(잡는 것 · 남는 것) · 오탐 없음 · 알려진 진입 15곳은 헬퍼를 부른다
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..');
const ROOT = path.join(SERVER, '..');
const HELPER = path.join(SERVER, 'src', 'util', 'isMainModule.js');
const { isMainModule, isEntryPath } = await import(pathToFileURL(HELPER).href);

const WIN = process.platform === 'win32';
const NATIVE_MAIN = typeof import.meta.main === 'boolean';   // 22.18.0 부터(배포 런타임 22.23.5)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'is-main-'));
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };

/** real/sub/mod.js · real/sub/other.js · linkdir → real · linkfile.js → real/sub/mod.js */
function fixture() {
  const d = tmp();
  const sub = path.join(d, 'real', 'sub');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(d, 'real', 'package.json'), '{"type":"module"}\n');
  fs.writeFileSync(path.join(sub, 'mod.js'), '');
  fs.writeFileSync(path.join(sub, 'other.js'), '');
  fs.symlinkSync(path.join(d, 'real'), path.join(d, 'linkdir'));
  fs.symlinkSync(path.join(sub, 'mod.js'), path.join(d, 'linkfile.js'));
  const self = path.join(sub, 'mod.js');
  return { d, sub, self, url: pathToFileURL(self).href };
}

/* ── ① 경로 판정 ─────────────────────────────────────────────────────────────────────────────── */
test('① isEntryPath — 링크 폴더 · 링크 파일 · 확장자 없음은 진입 · 다른 파일 · 없는 파일 · 폴더는 아님', { skip: WIN }, () => {
  const f = fixture();
  try {
    assert.equal(isEntryPath(f.self, f.url), true, '실제 경로');
    assert.equal(isEntryPath(path.join(f.d, 'linkdir', 'sub', 'mod.js'), f.url), true, '설치 폴더(위)가 링크');
    assert.equal(isEntryPath(path.join(f.d, 'linkfile.js'), f.url), true, '파일이 링크');
    assert.equal(isEntryPath(path.join(f.sub, 'mod'), f.url), true, '확장자 없이 부른 진입');
    assert.equal(isEntryPath(path.join(f.d, 'linkdir', 'sub', 'mod'), f.url), true, '링크 + 확장자 없음');
    assert.equal(isEntryPath(path.join(f.sub, 'other.js'), f.url), false, '다른 파일');
    assert.equal(isEntryPath(path.join(f.sub, 'other'), f.url), false, '다른 파일(확장자 없이)');
    assert.equal(isEntryPath(path.join(f.sub, 'nope.js'), f.url), false, '없는 파일');
    assert.equal(isEntryPath(path.join(f.sub, 'nope'), f.url), false, '없는 파일(확장자 없이)');
    assert.equal(isEntryPath(f.sub, f.url), false, '폴더');
    // 이름이 같은 확장자 없는 파일이 따로 있으면 그것이 진입이다(그 파일을 이 파일로 보지 않는다)
    fs.writeFileSync(path.join(f.d, 'mod'), '');
    fs.symlinkSync(f.self, path.join(f.d, 'mod.js'));
    assert.equal(isEntryPath(path.join(f.d, 'mod'), f.url), false, '같은 이름의 확장자 없는 파일');
    fs.rmSync(path.join(f.d, 'mod'));
    assert.equal(isEntryPath(path.join(f.d, 'mod'), f.url), true, '그 파일이 없으면 링크 + 확장자 없음');
  } finally { rm(f.d); }
});

test('① isEntryPath — argv 없음 · 문자열 아님 · 경로 없음(file: 가 아닌 URL · 빈 값)은 진입이 아니다(던지지 않는다)', () => {
  const url = pathToFileURL(HELPER).href;
  for (const a of [undefined, null, '', 0, 42, {}, []]) assert.equal(isEntryPath(a, url), false, `argv1=${JSON.stringify(a)}`);
  for (const u of [undefined, null, '', 'not a url', 'data:text/javascript,1', 'https://example.invalid/x.js', 'node:fs']) {
    assert.equal(isEntryPath(HELPER, u), false, `selfUrl=${JSON.stringify(u)}`);
  }
  assert.equal(isEntryPath(HELPER, url), true, '대조 — 같은 파일이면 진입');
});

test('① isEntryPath — 실제 경로에 한글 · 공백이 있어도 맞다(URL 의 퍼센트 인코딩을 경로로 쓰지 않는다)', { skip: WIN }, () => {
  const d = tmp();
  try {
    const dir = path.join(d, '한글 폴더');
    fs.mkdirSync(dir);
    const self = path.join(dir, 'cli.js');
    fs.writeFileSync(self, '');
    const url = pathToFileURL(self).href;
    assert.match(url, /%20|%E1|%E2|%EB|%ED/i, '고정물 전제 — URL 이 인코딩돼 있다');
    assert.equal(isEntryPath(self, url), true);
    // 대조: 옛 sshaccess/inboxImportCli.js 의 꼴(path.resolve(new URL(url).pathname))은 이 경로를 진입으로 보지 못했다
    assert.notEqual(path.resolve(new URL(url).pathname), path.resolve(self), '옛 꼴은 인코딩된 경로를 견줬다');
  } finally { rm(d); }
});

/* ── ② isMainModule(meta) ────────────────────────────────────────────────────────────────────── */
test('② isMainModule — Node 가 준 import.meta.main 이 먼저 · 없으면 실제 경로 판정 · meta 가 없으면 아님', { skip: WIN }, () => {
  const f = fixture();
  try {
    const viaLink = path.join(f.d, 'linkdir', 'sub', 'mod.js');
    assert.equal(isMainModule({ url: f.url, main: true }, path.join(f.sub, 'other.js')), true, 'Node 의 답(진입)이 경로보다 먼저');
    assert.equal(isMainModule({ url: f.url, main: false }, f.self), false, 'Node 의 답(진입 아님)이 경로보다 먼저 — node -e 로 불러오기만 한 경우');
    assert.equal(isMainModule({ url: f.url }, viaLink), true, 'import.meta.main 이 없는 Node — 링크 경로도 진입');
    assert.equal(isMainModule({ url: f.url }, path.join(f.sub, 'mod')), true, 'import.meta.main 이 없는 Node — 확장자 없음');
    assert.equal(isMainModule({ url: f.url }, path.join(f.sub, 'other.js')), false);
    assert.equal(isMainModule({ url: f.url, main: 'yes' }, path.join(f.sub, 'other.js')), false, 'boolean 이 아닌 main 은 믿지 않는다');
    assert.equal(isMainModule(undefined, f.self), false);
    assert.equal(isMainModule(null, f.self), false);
    assert.equal(isMainModule({ url: f.url }, undefined), false, 'argv[1] 없음');
    // 기본값은 실제 process.argv[1](이 시험 파일) — 헬퍼 자신은 진입이 아니다
    assert.equal(isMainModule({ url: pathToFileURL(HELPER).href }), false);
  } finally { rm(f.d); }
});

/* ── ③ 실제 프로세스 ─────────────────────────────────────────────────────────────────────────── */
const run = (args, { env = {}, cwd = ROOT } = {}) => {
  const r = spawnSync(process.execPath, args, { cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, signal: r.signal, out: r.stdout || '', err: r.stderr || '' };
};

test('③ 실제 프로세스 — 경로 판정(폴백)도 실제 argv[1] 로 맞다: 링크 폴더 · 링크 파일 · 확장자 없음은 진입 · 다른 진입이 불러오면 아님', { skip: WIN }, () => {
  const f = fixture();
  try {
    const probe = path.join(f.sub, 'probe.js');
    fs.writeFileSync(probe, `import { isMainModule } from ${JSON.stringify(pathToFileURL(HELPER).href)};\n`
      + 'process.stdout.write(JSON.stringify({ fallback: isMainModule({ url: import.meta.url }), native: isMainModule(import.meta) }));\n');
    fs.writeFileSync(path.join(f.sub, 'outer.js'), "await import('./probe.js');\n");
    fs.symlinkSync(probe, path.join(f.d, 'probe-link.js'));
    const want = JSON.stringify({ fallback: true, native: true });
    for (const p of [probe, path.join(f.d, 'linkdir', 'sub', 'probe.js'), path.join(f.d, 'probe-link.js'), path.join(f.sub, 'probe'), path.join(f.d, 'linkdir', 'sub', 'probe')]) {
      const r = run([p]);
      assert.equal(r.code, 0, `${p}: ${r.err}`);
      assert.equal(r.out, want, p);
    }
    const o = run([path.join(f.d, 'linkdir', 'sub', 'outer.js')]);
    assert.equal(o.out, JSON.stringify({ fallback: false, native: false }), `다른 진입이 불러온 모듈은 진입이 아니다: ${o.err}`);
    if (NATIVE_MAIN) {
      // `node -e` 로 불러오기만 하면서 첫 인자로 이 파일 경로를 준 경우 — Node 의 답은 '아님'(경로 판정만 쓰던 때는 진입으로 봤다 · 남긴 것 ⓐ)
      const e = run(['-e', `import(${JSON.stringify(pathToFileURL(probe).href)})`, probe]);
      assert.equal(JSON.parse(e.out).native, false, e.err);
    }
  } finally { rm(f.d); }
});

test('③ 실제 프로세스 — 링크 경로로 띄운 rma/agent.js 가 main 을 부른다(출력 없이 끝 코드 0 으로 끝나지 않는다)', { skip: WIN }, () => {
  const d = tmp();
  try {
    // 설치 자리(@PREFIX@/app)가 링크인 꼴 · 파일 링크 · 확장자 없음. CENTRAL_URL 을 비워 main 이 첫 줄에서 끝 코드 2 로 끝나게 한다(외부 접속 없음).
    fs.symlinkSync(ROOT, path.join(d, 'app'));
    const agent = path.join(SERVER, 'src', 'rma', 'agent.js');
    fs.symlinkSync(agent, path.join(d, 'agent-link.js'));
    const cfg = path.join(d, 'cfg');
    fs.mkdirSync(cfg);
    const env = { CONFIG_DIR: cfg, CENTRAL_URL: '', CENTRAL_TOKEN: '', EDGE_TOKEN: '', AGENT_CENTRAL_TOKEN: '' };
    for (const p of [agent, path.join(d, 'app', 'server', 'src', 'rma', 'agent.js'), path.join(d, 'agent-link.js'), path.join(d, 'app', 'server', 'src', 'rma', 'agent')]) {
      const r = run([p], { env });
      assert.equal(r.code, 2, `${p} — 끝 코드 ${r.code} · 출력 '${r.out}${r.err}'(0 이고 출력이 없으면 main 을 부르지 않은 것)`);
      assert.match(r.err, /CENTRAL_URL 이 비어 있습니다/, p);
    }
    assert.deepEqual(fs.readdirSync(cfg), [], '설정 폴더에 아무것도 쓰지 않는다');
    if (NATIVE_MAIN) {
      // 불러오기만 하면 main 을 부르지 않는다(첫 인자가 이 파일 경로여도)
      const e = run(['-e', `import(${JSON.stringify(pathToFileURL(agent).href)})`, agent], { env });
      assert.equal(e.code, 0, e.err);
      assert.equal(`${e.out}${e.err}`, '', '불러오기만 했는데 main 이 돌았다');
    }
  } finally { rm(d); }
});

test('③ 실제 프로세스 — 링크 경로로 띄운 확인 도구(upgrade/verifyCli.js) · scripts/release-sign.mjs 도 진입한다', { skip: WIN }, () => {
  const d = tmp();
  try {
    fs.symlinkSync(ROOT, path.join(d, 'repo'));
    // verifyCli: 인자가 없으면 사용법 + 끝 코드 3(확인 도구의 0 은 '서명 확인' 이라 출력 없는 0 은 가장 나쁜 실패다)
    const v = run([path.join(d, 'repo', 'server', 'src', 'upgrade', 'verifyCli.js')], { env: { CONFIG_DIR: path.join(d, 'cfg') } });
    assert.equal(v.code, 3, v.err);
    assert.match(v.out, /사용법: verifyCli\.js/);
    // release-sign: 모르는 인자면 오류 + 끝 코드 1(서명 · 파일 쓰기 · 외부 접속 전에 끝난다)
    for (const p of [path.join(d, 'repo', 'scripts', 'release-sign.mjs')]) {
      const r = run([p, '--no-such-arg']);
      assert.equal(r.code, 1, `${p}: ${r.out}${r.err}`);
      assert.match(r.err, /알 수 없는 인자: --no-such-arg/);
    }
  } finally { rm(d); }
});

/* ── ④ 소스 스윕 ─────────────────────────────────────────────────────────────────────────────── */
// 판단(반증 M2): '진입 판정 후보(argv 와 import.meta.url 을 함께 쓰는 파일)' 목록 고정 방식은 쓰지 않았다 — 그 목록(지금 16파일)에는 진입 파일들, 곧
// 진입 판정이 다시 적힐 자리가 그대로 들어가서 목록 안 파일이 진입 판정을 다시 적으면 잡지 못한다. 대신 **쓰임 허용 목록**:
//  · Node 의 진입 답(import.meta.main · require.main · process.mainModule · module.parent)은 헬퍼 밖에서 어떤 꼴로도 읽지 않는다 —
//    import.meta 는 .url · .dirname · .filename · .resolve 와 isMainModule(import.meta) 만 허용(별칭 · 구조 분해 · 대괄호는 모두 위반).
//  · process.argv(별칭 · 구조 분해 · node:process 의 argv 포함)는 index 1 에 닿을 수 없는 쓰임만 허용 — .slice(2 이상) · .includes/.indexOf · .length ·
//    [2 이상 숫자] · 앞 두 칸을 비운 구조 분해([, , a] = process.argv) · 그대로 넘기는 .slice(1)(자기 재실행) · 별칭 정의. 나머지(모르는 꼴)는 위반.
//  · argv 를 통째로 함수에 넘기는 곳은 그 함수 안의 index 1 읽기를 따라가지 못하므로 파일 목록으로 고정한다(PASS_WHOLE_ARGV).
const SWEEP_ROOTS = ['server/src', 'scripts', 'packaging'];
const SWEEP_EXT = /\.(?:m|c)?[jt]s$/;
/** 훑는 파일 — node_modules 와 제3자 브라우저 번들(vendor/ — intro 의 babel · react 축소본)은 뺀다. 점으로 시작하는 폴더는 훑는다(반증 M2). */
const swept = (rel) => SWEEP_EXT.test(rel) && !rel.split('/').some((p) => p === 'node_modules' || p === 'vendor');
const PASS_WHOLE_ARGV = new Set(['scripts/focusmon-fixture.mjs']);   // main(process.argv) — main 은 argv.slice(2) 만 읽는다(판독)
const ENTRY_FILES = [
  'server/src/rma/agent.js', 'server/src/ossec/service/main.js', 'server/src/upgrade/verifyCli.js', 'server/src/sshaccess/inboxImportCli.js',
  'scripts/release-sign.mjs', 'scripts/release-keygen.mjs', 'scripts/secfeed-keygen.mjs', 'scripts/bareos-bundle-sign.mjs', 'scripts/secfeed-bundle-sign.mjs',
  'scripts/tools-catalog.mjs', 'scripts/arch-doc.mjs', 'scripts/common-doc.mjs', 'scripts/focusmon-fixture.mjs', 'scripts/focusmon-rhel-check.mjs',
  'packaging/secfeed-bundle/build.mjs',
];
const ID = '[A-Za-z_$][\\w$]*';
const esc = (s) => s.replace(/[$]/g, '\\$');

/** 주석을 지운 소스 하나에서 헬퍼 밖 진입 판정 재료를 찾는다 → [{ line, what, at }]. */
export function entryViolations(src, { passWholeArgv = false } = {}) {
  const out = [];
  const add = (i, what) => out.push({ line: src.slice(0, i).split('\n').length, what, at: src.slice(i, i + 48).replace(/\s+/g, ' ') });
  // (가) Node 의 진입 답 — 무조건 금지
  for (const m of src.matchAll(/(?<![\w$])import\s*\.\s*meta(?![\w$])/g)) {
    const before = src.slice(Math.max(0, m.index - 40), m.index);
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/^\s*\.\s*(?:url|dirname|filename|resolve)(?![\w$])/.test(after)) continue;
    if (/(?<![\w$])isMainModule\s*\(\s*$/.test(before) && /^\s*\)/.test(after)) continue;
    add(m.index, 'import.meta 를 .url · .dirname · .filename · .resolve · isMainModule(import.meta) 밖으로 씀');
  }
  const NODE_ANSWER = [
    [/(?<![\w$])require\s*(?:\?\.\s*|\.\s*)main(?![\w$])/g, 'require.main'],
    [/(?<![\w$])require\s*(?:\?\.\s*)?\[\s*['"`]main['"`]\s*\]/g, "require['main']"],
    [/\{[^{}]*(?<![\w$])main(?![\w$])[^{}]*\}\s*=\s*require(?![\w$])(?!\s*\()/g, '{ main } = require'],
    [/(?<![\w$])mainModule(?![\w$])/g, 'process.mainModule'],
    [/(?<![\w$])module\s*(?:\?\.\s*|\.\s*)parent(?![\w$])/g, 'module.parent'],
  ];
  for (const [re, what] of NODE_ANSWER) for (const m of src.matchAll(re)) add(m.index, what);
  // (나) argv — process 의 이름(기본 · 이름 공간 import · 별칭)과 argv 배열의 별칭을 모은다
  const procNames = new Set(['process']);
  const argvAliases = new Set();
  for (const m of src.matchAll(/(?<![\w$])import\s+([^;'"`]*?)\s+from\s*['"](?:node:)?process['"]/g)) {
    const clause = m[1];
    const def = /^\s*([A-Za-z_$][\w$]*)/.exec(clause); if (def) procNames.add(def[1]);
    const ns = /\*\s*as\s+([A-Za-z_$][\w$]*)/.exec(clause); if (ns) procNames.add(ns[1]);
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) for (const s of named[1].matchAll(/(?<![\w$])argv(?:\s+as\s+([A-Za-z_$][\w$]*))?/g)) argvAliases.add(s[1] || 'argv');
  }
  const procAlt = () => [...procNames].map(esc).join('|');
  for (let round = 0; round < 4; round++) {
    const before = procNames.size + argvAliases.size;
    for (const m of src.matchAll(new RegExp(`(?<![\\w$])(?:const|let|var)\\s+(${ID})\\s*=\\s*(?:globalThis\\s*\\.\\s*)?(?:${procAlt()})\\s*(?=[;\\n])`, 'g'))) procNames.add(m[1]);
    for (const m of src.matchAll(new RegExp(`\\{([^{}]*)\\}\\s*=\\s*(?:globalThis\\s*\\.\\s*)?(?:${procAlt()})(?![\\w$])(?!\\s*(?:\\.|\\[|\\?\\.))`, 'g'))) {
      for (const s of m[1].matchAll(/(?<![\w$])argv(?:\s*:\s*([A-Za-z_$][\w$]*))?/g)) argvAliases.add(s[1] || 'argv');
    }
    const argvExpr = argvExprSource(procAlt(), argvAliases);
    for (const m of src.matchAll(new RegExp(`(?<![\\w$])(?:const|let|var)\\s+(${ID})\\s*=\\s*(?:${argvExpr})\\s*(?=[;\\n])`, 'g'))) argvAliases.add(m[1]);
    if (procNames.size + argvAliases.size === before) break;
  }
  const argvRe = new RegExp(argvExprSource(procAlt(), argvAliases), 'g');
  for (const m of src.matchAll(argvRe)) {
    const start = m.index; const end = start + m[0].length;
    const before = src.slice(Math.max(0, start - 200), start);
    const after = src.slice(end, end + 200);
    // 구조 분해 · import 의 이름 자리(별칭이 처음 생기는 곳)는 쓰임이 아니다
    if (/[{,]\s*$/.test(before) && /^\s*(?:[,}]|:\s*[A-Za-z_$]|as\s)/.test(after)) continue;
    if (/(?<![\w$])(?:const|let|var)\s+$/.test(before) && /^\s*=(?!=)/.test(after)) continue;   // 별칭 이름 자리(const a = process.argv)
    if (/^\s*\.\s*slice\s*\(\s*(?:[2-9]|[1-9]\d+)\s*[,)]/.test(after)) continue;
    if (/^\s*\.\s*slice\s*\(\s*1\s*\)\s*[,)]/.test(after) && /[(,]\s*$/.test(before)) continue;   // 그대로 넘김(자기 재실행 — upgrade.js)
    if (/^\s*\.\s*(?:includes|indexOf|lastIndexOf)\s*\(/.test(after)) continue;
    if (/^\s*\.\s*length(?![\w$])/.test(after)) continue;
    if (/^\s*(?:\?\.\s*)?\[\s*(?:[2-9]|[1-9]\d+)\s*\]/.test(after)) continue;
    if (/\[\s*,\s*,[^\][]*\]\s*=\s*$/.test(before) && /^\s*(?:[;\n]|$)/.test(after)) continue;   // [, , a, …] = process.argv
    if (/(?<![\w$])(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*$/.test(before) && /^\s*(?:[;\n]|$)/.test(after)) continue;   // 별칭 정의 — 별칭 쪽에서 본다
    if (passWholeArgv && /[(,]\s*$/.test(before) && /^\s*[,)]/.test(after)) continue;
    add(start, `argv 를 index 1 에 닿을 수 있게 씀: ${m[0].replace(/\s+/g, '')}${after.slice(0, 16).replace(/\s+/g, ' ')}`);
  }
  return out;
}
function argvExprSource(procAlt, aliases) {
  const proc = `(?<![\\w$])(?:${procAlt})(?:['"\`]\\s*\\])?\\s*(?:(?:\\?\\.|\\.)\\s*argv(?![\\w$])|(?:\\?\\.\\s*)?\\[\\s*['"\`]argv['"\`]\\s*\\])`;
  const al = [...aliases].map(esc);
  return al.length ? `${proc}|(?<![\\w$.'"\`])(?:${al.join('|')})(?![\\w$'"\`])` : proc;
}

function sourcesUnder(rel) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'vendor') continue;
      const r = path.join(dir, e.name);
      if (e.isDirectory()) walk(r);
      else if (swept(r.split(path.sep).join('/'))) out.push(r.split(path.sep).join('/'));
    }
  };
  walk(rel);
  return out;
}

test('④ 소스 스윕 — server/src · scripts · packaging 에서 진입 판정 재료(argv index 1 · Node 의 진입 답)는 util/isMainModule.js 밖에 없다', () => {
  const files = SWEEP_ROOTS.flatMap(sourcesUnder);
  assert.ok(files.length > 500, `훑은 파일 ${files.length}개 — 폴더를 잘못 읽었는지 확인`);
  const bad = [];
  for (const rel of files) {
    if (rel === 'server/src/util/isMainModule.js') continue;
    const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    for (const v of entryViolations(src, { passWholeArgv: PASS_WHOLE_ARGV.has(rel) })) bad.push(`${rel}:${v.line} ${v.what} — ${v.at}`);
  }
  assert.deepEqual(bad, [], '진입 판정은 `isMainModule(import.meta)` 로 — 직접 견주면 링크 경로에서 출력 없이 끝 코드 0 으로 끝난다');
  // 목록이 낡지 않게: 목록의 파일은 실제로 argv 를 통째로 넘긴다(목록 없이 돌리면 위반이 나와야 한다)
  for (const rel of PASS_WHOLE_ARGV) {
    const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.ok(entryViolations(src).length > 0, `${rel} 는 이제 argv 를 통째로 넘기지 않는다 — PASS_WHOLE_ARGV 에서 빼세요`);
  }
});

/**
 * 반증 M2 의 24꼴(+ 남는 꼴) — 스윕 판정에 그대로 넣어 무엇이 잡히고 무엇이 남는지 고정한다. 잡히던 것이 빠지거나 남은 것이 잡히면 이 표를 고칠 것.
 * file: 확장자 · 폴더 꼴은 훑는 파일 고르기(SWEEP_EXT · 점 폴더)로 본다.
 */
const CMP = ' === fileURLToPath(import.meta.url)) main();';
const FORMS = [
  // 예전 스윕도 잡던 7꼴
  ['R1 argv[1].endsWith', "if (process.argv[1].endsWith('agent.js')) main();", true],
  ['R2 순서 바꿈', 'if (fileURLToPath(import.meta.url) === process.argv[1]) main();', true],
  ["R3 같은 줄 'http://'", `const u = 'http://x'; if (process.argv[1]${CMP}`, true],
  ['R4 같은 줄 정규식 /\\/\\//', `const re = /\\/\\//; if (process.argv[1]${CMP}`, true],
  ['R5 템플릿 안 //', `const t = \`a//b\`; if (process.argv[1]${CMP}`, true],
  ['R6 argv[1 ]', `if (process.argv[1 ]${CMP}`, true],
  ['R7 globalThis.process.argv [1]', `if (globalThis.process.argv [1]${CMP}`, true],
  // 예전 스윕이 놓친 17꼴
  ['R8 process.argv?.[1]', `if (process.argv?.[1]${CMP}`, true],
  ['R9 const a = process.argv; a[1]', `const a = process.argv;\nif (a[1]${CMP}`, true],
  ['R10 const { argv } = process', `const { argv } = process;\nif (argv[1]${CMP}`, true],
  ["R11 import { argv } from 'node:process'", `import { argv } from 'node:process';\nif (argv[1]${CMP}`, true],
  ['R12 const [node, self] = process.argv', `const [node, self] = process.argv;\nif (self${CMP}`, true],
  ['R12b const [, self] = process.argv', `const [, self] = process.argv;\nif (self${CMP}`, true],
  ['R13 .slice(1)[0]', `if (process.argv.slice(1)[0]${CMP}`, true],
  ["R14 process['argv'][1]", `if (process['argv'][1]${CMP}`, true],
  ['R15 argv[0x1]', `if (process.argv[0x1]${CMP}`, true],
  ['R16 argv.find((x, i) => i === 1)', `if (process.argv.find((x, i) => i === 1)${CMP}`, true],
  ['R17 argv.at(-1)', `if (process.argv.at(-1)${CMP}`, true],
  ["R18 import.meta['main']", "if (import.meta['main']) main();", true],
  ['R19 const { main } = import.meta', 'const { main: isEntry } = import.meta;\nif (isEntry) main();', true],
  ['R20 const m = import.meta; m.main', 'const m = import.meta;\nif (m.main) main();', true],
  ['R21 .cjs require.main === module', 'if (require.main === module) main();', true],
  ['R22 process.mainModule', 'if (process.mainModule === module) main();', true],
  ['R23 .ts 파일', 'file:scripts/x.ts', true],
  ['R24 점으로 시작하는 폴더', 'file:scripts/.hidden/x.mjs', true],
  // 더 본 꼴
  ['R25 import.meta?.main', 'if (import.meta?.main) main();', true],
  ["R26 import P from 'node:process'; P.argv[1]", `import P from 'node:process';\nif (P.argv[1]${CMP}`, true],
  ['R27 const p = process; p.argv[1]', `const p = process;\nif (p.argv[1]${CMP}`, true],
  ['R28 [...process.argv][1]', `if ([...process.argv][1]${CMP}`, true],
  ['R29 process.argv[i] (숫자가 아닌 첨자)', `const i = 1; if (process.argv[i]${CMP}`, true],
  ["R30 { main } = require", 'const { main: m } = require;\nif (m === module) main();', true],
  ['R31 module.parent', 'if (!module.parent) main();', true],
  // 남는 꼴(못 잡는다 — 까닭)
  ["N1 Reflect.get(process, 'argv')[1] — 동적 접근(이름이 문자열 인자)", `if (Reflect.get(process, 'argv')[1]${CMP}`, false],
  ["N2 process[k][1] — 계산된 키", `const k = 'ar' + 'gv'; if (process[k][1]${CMP}`, false],
  ['N3 목록 파일 안에서 통째로 넘긴 argv 를 함수가 [1] 로 읽음 — 자료 흐름은 따라가지 않는다', 'whole:function f(a) { return a[1]; }\nif (f(process.argv)' + CMP, false],
  ["N4 module.id === '.' (CJS 의 다른 관용구 — 이 저장소에 CJS 진입 없음)", "if (module.id === '.') main();", false],
  ['N5 vendor/ 아래 파일 — 제3자 브라우저 번들(babel.min.js 의 문자열에 import.meta 가 있다)이라 훑지 않는다', 'file:server/src/intro/vendor/x.js', false],
];
test('④ 반증 M2 의 꼴 표 — 잡는 것 · 남는 것을 고정한다(시험 안 변이)', () => {
  const rows = [];
  for (const [name, code, want] of FORMS) {
    let got;
    if (code.startsWith('file:')) got = swept(code.slice(5));
    else if (code.startsWith('whole:')) got = entryViolations(code.slice(6), { passWholeArgv: true }).length > 0;
    else got = entryViolations(stripComments(code)).length > 0;
    rows.push([name, got]);
    assert.equal(got, want, `${name} — ${want ? '잡혀야 한다' : '남는 꼴로 적었는데 잡힌다(표를 고칠 것)'}`);
  }
  assert.ok(rows.filter(([, g]) => g).length >= 31);
});

test('④ 정상 쓰임은 위반이 아니다(오탐 없음 — 이 저장소의 실제 꼴)', () => {
  const OK = [
    'const [, , version, distDir, existingPath, outPath] = process.argv;',          // packaging/release/update-versions.mjs
    'const args = process.argv.slice(2);',
    "if (process.argv.includes('--check')) check();",
    "const arg = process.argv[2] || '15';",
    "const PORT = process.argv[2] || '4797'; const SHOTS = process.argv[3] || '';",  // scripts/ui-fit/*.cjs
    'const child = spawnFn(process.execPath, process.argv.slice(1), { stdio: "inherit" });',  // upgrade/upgrade.js 자기 재실행
    "const HERE = path.dirname(fileURLToPath(import.meta.url)); const w = new URL('./x.js', import.meta.url);",
    "const r = import.meta.resolve('./x.js'); const d = import.meta.dirname; const f = import.meta.filename;",
    'if (isMainModule(import.meta)) main();',
    "import process from 'node:process';\nconst o = parseArgs(process.argv.slice(2));",
    "const policy = s.policy === 'require' ? 'require' : 'warn'; const m = { main: 1 }.main;",
    'function parseArgs(argv) { for (let i = 0; i < argv.length; i++) if (argv[i] === "--x") return argv[i + 1]; }',
    'const n = process.argv.length;',
    'const all = process.argv;\nconst rest = all.slice(2);',   // 별칭도 index 1 에 닿지 않으면 정상
  ];
  for (const code of OK) assert.deepEqual(entryViolations(stripComments(code)), [], code);
});

test('④ 알려진 진입 15곳은 헬퍼를 import 해 isMainModule(import.meta) 로 가린다(헬퍼 자신은 다른 것을 import 하지 않는다)', () => {
  for (const rel of ENTRY_FILES) {
    const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.match(src, /(?<![\w$])isMainModule\(\s*import\.meta\s*\)/, `${rel} — 진입 판정이 헬퍼가 아니다`);
    const imp = /import\s*\{[^}]*\bisMainModule\b[^}]*\}\s*from\s*'([^']+)'/.exec(src);
    assert.ok(imp, `${rel} — 헬퍼 import 가 없다`);
    assert.equal(path.resolve(path.dirname(path.join(ROOT, rel)), imp[1]), HELPER, `${rel} — 다른 isMainModule 을 import 한다`);
  }
  // 헬퍼는 node 내장만 쓴다(scripts · 확인 도구 사본 · 꾸러미 빌드 잡이 의존성 설치 없이 부른다)
  const imports = [...stripComments(fs.readFileSync(HELPER, 'utf8')).matchAll(/^import\s.*from\s*'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(imports.filter((s) => !s.startsWith('node:')), [], '헬퍼가 node 내장 밖을 import 한다');
});
