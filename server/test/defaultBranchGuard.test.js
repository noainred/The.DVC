/**
 * GitHub 기본 브랜치는 main 이어야 한다(2026-12-25 사용자 결정 '추천안 A' — 근거 docs/rules/common.md '기본 브랜치는 main').
 *
 * 예약 실행(schedule)은 기본 브랜치에 있는 워크플로 판본으로만 돈다. 기본 브랜치가 v2.914 에서 멈춘 옛 개발 브랜치였던 동안
 * secfeed-bundle.yml(매일 06:17 KST · main 에만 있음)이 한 번도 돌지 않았고(예약 실행 0건 · 릴리스 'secfeed-bundle' 없음),
 * 새 클라우드 세션도 옛 코드 · 옛 CLAUDE.md 로 시작했다. 저장소 설정은 시험이 볼 수 없으므로 CI 가 실행 때 경고하고, 이 시험은
 *  ① 그 경고 단계를 실제로 돌려(bash) 세 경우를 고정한다 — 못 읽음 = notice · main = 조용 · 그 밖 = warning + 요약, 셋 다 종료 0(PR 을 막지 않는다)
 *  ② 단계가 PR 마다 도는 자리에 있고 값을 env 로만 받는다(run 안에 식을 넣지 않는다)
 *  ③ 지금 규칙 문서(루트 CLAUDE.md · 릴리스 스킬)가 옛 브랜치를 개발 브랜치로 가르치지 않는다 · 교훈 문서가 있다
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
const OLD = 'claude/vmware-global-monitoring-portal-nrnpnt';
const STEP_NAME = 'GitHub 기본 브랜치 확인(main 이 아니면 경고)';

/** ci.yml 의 job 하나 본문(다음 2칸 들여쓴 job 머리 전까지 — ciShard3875 와 같은 자르기). */
function jobBody(name) {
  const ci = read('.github/workflows/ci.yml');
  const m = ci.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z0-9_-]+:\\n|$)`));
  assert.ok(m, `ci.yml 에 ${name} job 이 없다`);
  return m[1];
}

/** job 본문에서 이름으로 단계 하나를 자른다(다음 6칸 '- ' 단계 머리 전까지). */
function stepBody(job, name) {
  const lines = jobBody(job).split('\n');
  const at = lines.findIndex((l) => l === `      - name: ${name}`);
  assert.ok(at >= 0, `${job} job 에 '${name}' 단계가 없다`);
  const out = [lines[at]];
  for (let i = at + 1; i < lines.length; i += 1) {
    if (/^ {6}- /.test(lines[i]) || /^ {4}\S/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

/** 단계의 `run: |` 블록을 들여쓰기를 걷어 셸 글로 돌려준다. */
function runScript(step) {
  const lines = step.split('\n');
  const at = lines.findIndex((l) => /^ {8}run: \|\s*$/.test(l));
  assert.ok(at >= 0, '단계에 run: | 블록이 없다');
  const body = [];
  for (let i = at + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '') { body.push(''); continue; }
    if (!/^ {10}/.test(lines[i])) break;
    body.push(lines[i].slice(10));
  }
  return body.join('\n').trimEnd() + '\n';
}

function runStep(value) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'default-branch-'));
  try {
    const script = path.join(dir, 'step.sh');
    const summary = path.join(dir, 'summary.md');
    fs.writeFileSync(script, runScript(stepBody('server-and-web', STEP_NAME)));
    fs.writeFileSync(summary, '');
    // GitHub 의 기본 셸과 같은 방식(bash -e) · 바깥 환경의 같은 이름 변수는 떼고 이 값만 넣는다
    const env = { ...process.env, GITHUB_STEP_SUMMARY: summary, DEFAULT_BRANCH: value };
    const r = spawnSync('bash', ['-e', script], { env, encoding: 'utf8', timeout: 20_000 });
    return { status: r.status, out: r.stdout + r.stderr, summary: fs.readFileSync(summary, 'utf8') };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  }
}

test('① 경고 단계를 실제로 돌린다 — 못 읽음 notice · main 조용 · 그 밖 warning, 셋 다 종료 0', () => {
  const unread = runStep('');
  assert.equal(unread.status, 0, unread.out);
  assert.match(unread.out, /^::notice[^\n]*::/m, '못 읽은 값은 notice(main 으로도 틀림으로도 치지 않는다)');
  assert.doesNotMatch(unread.out, /::warning/, '못 읽은 값에 경고를 내지 않는다');
  assert.equal(unread.summary, '', '못 읽음은 요약에 경고를 적지 않는다');

  const ok = runStep('main');
  assert.equal(ok.status, 0, ok.out);
  assert.equal(ok.out.trim(), '', 'main 이면 아무것도 내지 않는다');
  assert.equal(ok.summary, '');

  for (const v of [OLD, 'master', 'Main', 'main2']) {
    const bad = runStep(v);
    assert.equal(bad.status, 0, `${v}: 경고만 — PR 을 막지 않는다\n${bad.out}`);
    assert.match(bad.out, /^::warning title=기본 브랜치가 main 이 아닙니다::/m, `${v}: 경고 명령`);
    assert.ok(bad.out.includes(`'${v}'`), `${v}: 경고에 지금 기본 브랜치 이름이 실린다`);
    assert.ok(bad.out.includes('Default branch'), `${v}: 바꾸는 곳을 알려 준다`);
    assert.ok(bad.summary.includes(v), `${v}: 실행 요약에도 남긴다`);
  }
});

test('② 단계는 PR 마다 도는 job 의 첫 단계이고, 값은 env 로만 받는다', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /\non:\n[\s\S]*?\n {2}pull_request:/, 'ci.yml 이 pull_request 에 돈다');
  const job = jobBody('server-and-web');
  assert.doesNotMatch(job.split(/\n {4}steps:\n/)[0], /\n {4}if:/, 'job 이 조건으로 꺼지지 않는다');
  const steps = job.split(/\n {4}steps:\n/)[1];
  assert.ok(steps.startsWith(`      - name: ${STEP_NAME}\n`) || /^(?: {6}#[^\n]*\n)+ {6}- name: GitHub 기본 브랜치 확인/.test(steps),
    '첫 단계다(앞 단계가 실패해도 경고는 남는다)');
  const step = stepBody('server-and-web', STEP_NAME);
  assert.match(step, /\n {8}env:\n {10}DEFAULT_BRANCH: \$\{\{ github\.event\.repository\.default_branch \}\}\n/, '값은 env 로');
  assert.doesNotMatch(runScript(step), /\$\{\{/, 'run 안에 식을 직접 넣지 않는다');
  assert.doesNotMatch(runScript(step), /\bexit\b/, '종료 코드를 바꾸지 않는다(경고만)');
  assert.doesNotMatch(step, /continue-on-error/, '실패를 숨기는 옵션으로 경고를 대신하지 않는다');
});

test('③ 지금 규칙 문서는 옛 브랜치를 개발 브랜치로 가르치지 않고, 교훈 문서가 있다', () => {
  const root = read('CLAUDE.md');
  const line = root.split('\n').find((l) => l.startsWith('- 개발 브랜치:'));
  assert.ok(line, '루트 CLAUDE.md 에 개발 브랜치 줄이 있다');
  assert.ok(line.includes('`main`'), `개발 브랜치 줄이 main 을 가리킨다: ${line}`);
  assert.ok(!root.includes(OLD), '루트 CLAUDE.md 가 옛 브랜치 이름을 싣지 않는다');

  const skill = read('.claude/skills/release/SKILL.md');
  const commit = skill.split('\n').find((l) => l.includes('커밋·push → PR'));
  assert.ok(commit && commit.includes('main') && !commit.includes(OLD), `릴리스 스킬의 커밋 줄: ${commit}`);
  for (const l of skill.split('\n').filter((x) => x.includes(OLD))) {
    assert.match(l, /작업하지 않는다|멈췄다/, `옛 브랜치 이름은 '쓰지 말 것' 으로만 나온다: ${l}`);
  }

  const common = read('docs/rules/common.md');
  const toc = common.split('\n## 본문')[0];
  assert.match(toc, /GitHub 기본 브랜치는 `main`/, '목차에 있다');
  const item = common.slice(common.indexOf('- **GitHub 기본 브랜치는 `main` 이어야 한다'));
  assert.ok(item.length > 0 && common.includes('- **GitHub 기본 브랜치는 `main` 이어야 한다'), '본문에 있다');
  for (const s of ['schedule', 'secfeed-bundle', "github.ref == 'refs/heads/main'", 'defaultBranchGuard', '+refs/heads/main:refs/remotes/origin/main']) {
    assert.ok(item.split('\n## ')[0].includes(s), `교훈 본문에 '${s}' 가 있다`);
  }
});
