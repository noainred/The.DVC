/**
 * v3.87.5(2026-12-14 사용자 결정 '서버 시험을 나눠 병렬'): CI 서버 단위테스트를 node --test --test-shard 로 job 셋에 나눈다.
 * 12-13 부터 러너 처리량이 약 2.8배 느려져 한 job 의 45분 시한에 걸렸다(시험 실패 0). 나눈 뒤에도 지켜야 할 것:
 *  ① matrix 의 샤드 목록과 `--test-shard=${{ matrix.shard }}/N` 의 N 이 같다(하나만 바꾸면 일부 파일이 어느 샤드에도 안 들어가거나 두 번 돈다).
 *  ② 샤드 명령의 node 인자는 server/package.json 의 test 스크립트와 같다(격리 import · sqlite · 파일 시한 · 글롭 — 한쪽만 바뀌면 CI 와 로컬이 다른 시험을 돈다).
 *  ③ 다른 job 이 서버 단위테스트를 또 돌리지 않는다(시간 낭비 · 시한 재발).
 *  ④ node 의 샤드 나눔이 실제로 전부를 한 번씩 덮는다 — 임시 폴더에 작은 시험 파일을 만들어 샤드마다 돈 파일을 모아 본다.
 *  ⑤ (12-15) 릴리스 워크플로도 같은 모양이다 — 한 잡에서 `npm test` 를 통째로 돌리다 90분 잡 시한에 빌드가 못 들어갔다(run 49444696256).
 *     시험 3분할 잡이 build-and-publish 의 needs 에 있어야 '시험을 통과한 커밋만 게시' 가 유지되고, 서명 사전 점검은 시험보다 먼저 돈다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const noComments = (s) => s.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const CI = noComments(read('.github/workflows/ci.yml'));
const REL = noComments(read('.github/workflows/release.yml'));

/** 워크플로에서 job 하나의 본문(다음 2칸 들여쓴 job 머리 전까지). */
function jobBody(name, text = CI, file = 'ci.yml') {
  const m = text.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z0-9_-]+:\\n|$)`));
  assert.ok(m, `${file} 에 ${name} job 이 없다`);
  return m[1];
}

/** 샤드 job 하나가 ①② 를 지키는가 — matrix 1..N = --test-shard 의 N · 명령 인자 = package.json test 스크립트. */
function assertShardJob(body, where) {
  const list = body.match(/shard:\s*\[([^\]]*)\]/);
  assert.ok(list, `${where}: matrix.shard 목록`);
  const shards = list[1].split(',').map((x) => Number(x.trim()));
  const n = body.match(/--test-shard=\$\{\{ matrix\.shard \}\}\/(\d+)/);
  assert.ok(n, `${where}: --test-shard=\${{ matrix.shard }}/N`);
  const N = Number(n[1]);
  assert.ok(N >= 2, `${where}: 샤드 수 ${N}`);
  assert.deepEqual(shards, Array.from({ length: N }, (_, i) => i + 1), `${where}: matrix ${shards} 와 /${N}`);
  assert.match(body, /timeout-minutes:\s*\d+/, `${where}: 샤드에도 시한(멈춤 방지)`);
  const script = JSON.parse(read('server/package.json')).scripts.test;
  const cmd = body.match(/run:\s*(node --test[^\n]*)/);
  assert.ok(cmd, `${where}: 샤드 job 의 node --test 명령`);
  const strip = (s) => s.replace(/\s*--test-shard=\$\{\{ matrix\.shard \}\}\/\d+/, '').trim().split(/\s+/).sort();
  assert.deepEqual(strip(cmd[1]), strip(script), `${where}: ${cmd[1]}\nnpm: ${script}`);
  assert.match(body, /working-directory:\s*server/, `${where}: server 폴더에서`);
}

test('① matrix 샤드 목록 = 1..N 이고 --test-shard 의 N 과 같다', () => {
  const body = jobBody('server-tests');
  const list = body.match(/shard:\s*\[([^\]]*)\]/);
  assert.ok(list, 'matrix.shard 목록');
  const shards = list[1].split(',').map((x) => Number(x.trim()));
  const n = body.match(/--test-shard=\$\{\{ matrix\.shard \}\}\/(\d+)/);
  assert.ok(n, '--test-shard=${{ matrix.shard }}/N');
  const N = Number(n[1]);
  assert.ok(N >= 2, `샤드 수 ${N}`);
  assert.deepEqual(shards, Array.from({ length: N }, (_, i) => i + 1), `matrix ${shards} 와 /${N}`);
  assert.match(body, /fail-fast:\s*false/, '한 샤드가 실패해도 나머지 결과를 본다');
  assert.match(body, /timeout-minutes:\s*\d+/, '샤드에도 시한(멈춤 방지)');
});

test('② 샤드 명령의 인자는 server/package.json test 스크립트와 같다(샤드 인자만 더함)', () => {
  const script = JSON.parse(read('server/package.json')).scripts.test;
  const cmd = jobBody('server-tests').match(/run:\s*(node --test[^\n]*)/);
  assert.ok(cmd, '샤드 job 의 node --test 명령');
  const strip = (s) => s.replace(/\s*--test-shard=\$\{\{ matrix\.shard \}\}\/\d+/, '').trim().split(/\s+/).sort();
  assert.deepEqual(strip(cmd[1]), strip(script), `CI: ${cmd[1]}\nnpm: ${script}`);
  assert.match(jobBody('server-tests'), /working-directory:\s*server/);
});

test('③ 다른 job 은 서버 단위테스트를 다시 돌리지 않는다', () => {
  for (const job of ['server-and-web', 'ui-fit', 'pyportal']) {
    const body = jobBody(job);
    assert.doesNotMatch(body, /npm --prefix server test\b/, `${job}: npm --prefix server test`);
    assert.doesNotMatch(body, /node --test[^\n]*(?<![\w/])test\/\*\.test\.js/, `${job}: 서버 시험 전체 글롭(uagmon/test 는 다른 것)`);
  }
});

test('④ node 의 --test-shard 는 파일을 빠짐 · 겹침 없이 나눈다(임시 시험 파일 11개 · 샤드 3)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-shard-'));
  try {
    const names = Array.from({ length: 11 }, (_, i) => `f${String(i).padStart(2, '0')}.test.js`);
    for (const f of names) fs.writeFileSync(path.join(dir, f), `require('node:test')('${f}', () => {});\n`);
    const seen = [];
    // 바깥 node --test 가 자식에 NODE_TEST_CONTEXT 를 물려주면 자식 러너가 tap 대신 내부 형식으로 보고한다 — 떼고 부른다
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    for (let k = 1; k <= 3; k += 1) {
      const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', `--test-shard=${k}/3`, ...names], { cwd: dir, env, encoding: 'utf8', timeout: 60_000 });
      assert.equal(r.status, 0, r.stderr);
      for (const m of r.stdout.matchAll(/^ok \d+ - (f\d\d\.test\.js)$/gm)) seen.push(m[1]);
    }
    assert.deepEqual([...seen].sort(), names, `샤드 셋을 합친 파일: ${seen}`);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
});

test('⑤ release.yml — 시험 3분할 잡이 게시 잡의 needs 에 있고, 게시 잡은 시험을 다시 돌리지 않으며, 서명 사전 점검이 시험보다 먼저다', () => {
  const tests = jobBody('unit-tests', REL, 'release.yml');
  assertShardJob(tests, 'release.yml unit-tests');
  const needsOf = (body) => {
    const m = body.match(/^ {4}needs:\s*(\[[^\]]*\]|[A-Za-z0-9_-]+)\s*$/m);
    return m ? m[1].replace(/[[\]\s]/g, '').split(',').filter(Boolean) : [];
  };
  const build = jobBody('build-and-publish', REL, 'release.yml');
  assert.ok(needsOf(build).includes('unit-tests'), `build-and-publish needs: ${needsOf(build)} — 빠지면 시험 없이 게시된다`);
  assert.doesNotMatch(build, /\bnpm test\b|npm --prefix server test\b/, 'build-and-publish 가 서버 시험을 통째로 다시 돈다(90분 시한 재발)');
  assert.doesNotMatch(build, /node --test[^\n]*(?<![\w/])test\/\*\.test\.js/, 'build-and-publish: 서버 시험 전체 글롭');
  // 서명 사전 점검: 시험보다 먼저(시험 30분 뒤에 '키 없음' 으로 실패하지 않게) · 비밀은 그 단계 env 에만
  const pre = jobBody('release-preflight', REL, 'release.yml');
  assert.match(pre, /run: node scripts\/release-sign\.mjs --check/);
  assert.ok(needsOf(tests).includes('release-preflight'), `unit-tests needs: ${needsOf(tests)}`);
  assert.ok(needsOf(build).includes('release-preflight'), `build-and-publish needs: ${needsOf(build)}`);
  assert.doesNotMatch(pre.split(/\n {4}steps:/)[0], /RELEASE_SIGNING_KEY/, '비밀을 잡 env 에 두지 않는다');
  assert.doesNotMatch(tests, /RELEASE_SIGNING_KEY|secrets\./, '시험 잡에는 비밀이 없다');
  // 게시 잡은 점검을 다시 하지 않고 앞 잡의 결과를 읽는다(release-preflight.outputs.signed)
  assert.doesNotMatch(build, /release-sign\.mjs --check/);
  assert.match(build, /needs\.release-preflight\.outputs\.signed/);
});
