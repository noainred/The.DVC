#!/usr/bin/env node
/**
 * scripts/obsidian/wip.mjs — 컴퓨터의 작업 폴더에만 있는 것(커밋하지 않은 변경 · 올리지 않은 커밋 · 보관해 둔 변경)을 노트로 남긴다.
 *
 *  · 작업 폴더에는 읽기 명령만 쓴다. 색인도 건드리지 않게 `--no-optional-locks` 를 붙인다.
 *  · 비밀 · 설정 파일(.env · 키 · `vcenters.json` …)은 이름만 적고, 글 속의 비밀로 보이는 값은 가린다(redact.mjs). 결과는 볼트에만 쓴다.
 *  · 큰 파일(2MB 넘음)과 200개를 넘는 새 파일은 이름만 적는다 — 노트 하나가 수십 MB 가 되거나 읽다가 멈추지 않게.
 *  · `--main` 을 주면 새 파일마다 main 에 같은 파일이 있는지 견줘 적는다 — 이미 들어간 초안인지 알 수 있게.
 *
 * 사용: node wip.mjs --out <볼트 안의 폴더>/16\ 반영\ 전\ 작업/맥북 --repo <폴더> [--repo <폴더> …] [--main <main 을 받아 둔 저장소>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { configNames, isSecretFile, redact } from './redact.mjs';
import { cell, escapeText, frontmatter, noteName } from './text.mjs';
import { loadLedger, report, syncFiles } from './vault.mjs';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg, args, flag } from './cli.mjs';

const DIFF_MAX = 400_000; const FILE_MAX = 120_000; const READ_MAX = 2_000_000; const SHOW_MAX = 200; const SHOW_CHARS = 3_000_000; const ROW_MAX = 500; const COMMIT_MAX = 200;
const LANG = { '.js': 'js', '.mjs': 'js', '.jsx': 'jsx', '.ts': 'ts', '.tsx': 'tsx', '.py': 'python', '.sh': 'bash', '.json': 'json', '.html': 'html', '.css': 'css', '.go': 'go' };
const git = (dir, ...a) => execFileSync('git', ['--no-optional-locks', '-c', 'core.quotePath=false', '-C', dir, ...a], { encoding: 'utf8', maxBuffer: 256 << 20, timeout: 300_000, stdio: ['ignore', 'pipe', 'pipe'] });
const fence = (body, lang = '') => { const n = Math.max(3, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)); return `${'`'.repeat(n)}${lang}\n${body.trimEnd()}\n${'`'.repeat(n)}`; };
const cut = (s, max) => (s.length > max ? `${s.slice(0, max)}\n… (뒤 ${(s.length - max).toLocaleString('en-US')}자는 줄임)` : s);

/** 작업 폴더 하나에서 올리지 않은 것을 읽는다. */
export function readRepo(dir, main = '') {
  const lines = (s) => s.split('\n').filter(Boolean); const names = (s) => s.split('\0').filter(Boolean);   // 이름은 -z 로 — 따옴표 · 줄바꿈이 든 이름도 그대로 온다
  const mainText = (p) => { try { return git(main, 'show', `refs/remotes/origin/main:${p}`); } catch { return null; } };
  const own = path.join(dir, 'docs/CONFIG-FILES.md');
  const known = configNames((main && mainText('docs/CONFIG-FILES.md')) || (fs.existsSync(own) ? fs.readFileSync(own, 'utf8') : '')); const secretFile = (p) => isSecretFile(p, known);
  const status = names(git(dir, 'status', '--porcelain=v1', '-uall', '--no-renames', '-z')); const fresh = status.filter((l) => l.startsWith('??')).map((l) => l.slice(3));
  const [hash, at, subject] = git(dir, 'log', '-1', '--format=%h%x1f%cI%x1f%s').trim().split('\x1f');
  let chars = 0; let shown = 0;
  const files = fresh.map((p) => {
    const abs = path.join(dir, p); const st = fs.lstatSync(abs, { throwIfNoEntry: false }); if (!st?.isFile()) return { p, note: '파일이 아님' };
    if (secretFile(p)) return { p, size: st.size, note: '비밀 · 설정 파일이라 내용을 옮기지 않음' };
    if (st.size > READ_MAX) return { p, size: st.size, note: '커서 내용을 옮기지 않음' };
    if (shown >= SHOW_MAX || chars >= SHOW_CHARS) return { p, size: st.size, note: '파일이 많아 내용을 옮기지 않음' };
    let buf; try { buf = fs.readFileSync(abs); } catch (e) { return { p, size: st.size, note: `읽지 못함(${e.code})` }; }
    if (buf.subarray(0, 8000).includes(0)) return { p, size: st.size, note: '글 파일이 아님' };
    const text = buf.toString('utf8'); const m = main ? mainText(p) : undefined; if (m !== text) { shown += 1; chars += text.length; }
    return { p, size: st.size, text, main: m === undefined ? '' : m === null ? 'main 에 없음' : m === text ? 'main 과 같음' : 'main 에 다른 내용으로 있음' };
  });
  const edited = status.filter((l) => !l.startsWith('??'));
  // 두 시점의 차이 — 비밀 파일은 통째로 뺀다(보관해 둔 변경 · 올리지 않은 커밋도 같다).
  const diff = (...range) => { try { return diffOf(...range); } catch (e) { if (e.code !== 'ENOBUFS') throw e; return '# 차이가 256MB 를 넘어 옮기지 않음\n'; } };
  const diffOf = (...range) => {
    const secret = names(git(dir, 'diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', ...range)).filter(secretFile);
    return git(dir, 'diff', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv', ...range, '--', ':/', ...secret.map((p) => `:(top,exclude,literal)${p}`)) + secret.map((p) => `# ${p} — 비밀 · 설정 파일이라 내용을 옮기지 않음\n`).join('');
  };
  const EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';   // 빈 나무 — 부모가 없는 첫 커밋과 견줄 때
  const ahead = lines(git(dir, 'log', '--branches', 'HEAD', '--not', '--remotes', '--no-merges', '--format=%H%x1f%cI%x1f%D%x1f%s%x1f%P'));
  return {
    name: path.basename(dir), dir, branch: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), head: { hash, at, subject }, edited, files,
    diff: edited.length ? diff('HEAD') : '', more: Math.max(0, ahead.length - COMMIT_MAX),
    commits: ahead.slice(0, COMMIT_MAX).map((l) => { const [h, when, refs, text, parents] = l.split('\x1f'); return { h, when, refs, text, diff: diff(parents.split(' ')[0] || EMPTY, h) }; }),
    // `git stash -u` 로 보관한 새 파일은 세 번째 부모에 따로 들어 있다.
    stash: lines(git(dir, 'stash', 'list', '--format=%gd%x1f%cI%x1f%s%x1f%H%x1f%P')).map((l) => { const [ref, when, text, h, parents] = l.split('\x1f'); const [base, , extra] = parents.split(' '); return { ref, when, text, diff: diff(base, h) + (extra ? diff(EMPTY, extra) : '') }; }),
  };
}

export function buildWip(repos) {
  const notes = new Map(); let hidden = 0; const safe = (s) => { const r = redact(s); hidden += r.hidden; return r.text; };
  const rows = []; const used = new Set();
  // 이름이 같은 작업 폴더가 둘이면 상위 폴더 이름을 붙인다 — 붙이지 않으면 뒤의 것이 앞의 노트를 덮는다.
  const title = (r) => { const twin = repos.filter((x) => x.name.toLowerCase() === r.name.toLowerCase()).length > 1; const base = noteName(`맥북 작업 ${r.name}${twin ? ` (${path.basename(path.dirname(r.dir))})` : ''}`, 80); let n = base; for (let i = 2; used.has(n.toLowerCase()); i += 1) n = `${base} ${i}`; used.add(n.toLowerCase()); return n; };
  const say = (s) => escapeText(safe(s));
  let room = SHOW_CHARS; const part = (s, max, lang) => { const t = cut(safe(s), Math.min(max, room)); room = Math.max(0, room - t.length); return fence(t, lang); };
  for (const r0 of repos) {
    const r = { ...r0, branch: safe(r0.branch) }; room = SHOW_CHARS;
    const n = r.edited.length + r.files.length + r.commits.length + r.stash.length; const name = title(r0);
    rows.push(`| ${n ? `[[${name}]]` : escapeText(r.name)} | \`${r.branch}\` | ${r.edited.length} | ${r.files.length} | ${r.commits.length} | ${r.stash.length} |`);
    if (!n) continue;
    const body = [`# ${name}`, `\`${r.dir}\` 에만 있고 GitHub 에는 없는 것입니다.\n\n- 브랜치: \`${r.branch}\`\n- 그 자리의 마지막 커밋: \`${r.head.hash}\` ${r.head.at.slice(0, 10)} ${say(r.head.subject)}`];
    if (r.commits.length) body.push(`## 올리지 않은 커밋 ${r.commits.length + (r.more || 0)}개\n\n${r.more ? `최근 ${r.commits.length}개만 옮겼습니다.\n\n` : ''}${r.commits.map((c) => `### ${c.when.slice(0, 10)} ${say(c.text)}\n\n\`${c.h.slice(0, 9)}\`${c.refs ? ` · ${say(c.refs)}` : ''}\n\n${part(c.diff, FILE_MAX, 'diff')}`).join('\n\n')}`);
    if (r.files.length) body.push(`## 새 파일 ${r.files.length}개\n\n| 파일 | 크기 | 비고 |\n|---|---:|---|\n${r.files.slice(0, ROW_MAX).map((f) => `| \`${cell(safe(f.p))}\` | ${(f.size ?? 0).toLocaleString('en-US')} | ${f.note || f.main || ''} |`).join('\n')}${r.files.length > ROW_MAX ? `\n\n… 외 ${r.files.length - ROW_MAX}개` : ''}`);
    if (r.edited.length) body.push(`## 고친 파일 ${r.edited.length}개\n\n${r.edited.map((l) => `- \`${cell(safe(l.trim()))}\``).join('\n')}\n\n### 고친 내용\n\n${part(r.diff, DIFF_MAX, 'diff')}`);
    for (const s of r.stash) body.push(`## 보관해 둔 변경 — ${say(s.text)}\n\n${s.ref} · ${s.when.slice(0, 10)}\n\n${part(s.diff, DIFF_MAX, 'diff')}`);
    const show = r.files.filter((f) => f.text !== undefined && f.main !== 'main 과 같음' && !/(?:^|\/)package-lock\.json$/.test(f.p));
    if (show.length) body.push(`## 새 파일의 내용\n\n${show.map((f) => `### ${say(f.p)}\n\n${part(f.text, FILE_MAX, LANG[path.extname(f.p)] || (path.extname(f.p) === '.md' ? 'markdown' : ''))}`).join('\n\n')}`);
    notes.set(`${name}.md`, `${frontmatter({ tags: ['the-dvc', '반영-전'], 폴더: r.dir, 브랜치: r.branch })}${body.join('\n\n')}\n`);
  }
  notes.set('DVC 맥북 작업 목록.md', `${frontmatter({ tags: ['the-dvc', '목록', '반영-전'] })}# DVC 맥북 작업 목록\n\n맥북의 작업 폴더에서 GitHub 에 올리지 않은 것을 센 값입니다. 노트를 만들 때의 상태입니다.\n\n| 폴더 | 브랜치 | 고친 파일 | 새 파일 | 올리지 않은 커밋 | 보관 |\n|---|---|---:|---:|---:|---:|\n${rows.join('\n')}\n`);
  return { notes, hidden };
}

function main() {
  const out = arg('out'); if (!out) throw new Error('--out 을 주세요');
  const ledger = loadLedger(path.resolve(out)); const repos = []; const bad = [];
  for (const d of args('repo')) { try { repos.push(readRepo(path.resolve(d), arg('main'))); } catch (e) { bad.push(`${d}: ${String(e.stderr || e.message).split('\n')[0]}`); } }
  for (const b of bad) console.error(`[wip] 읽지 못했습니다 — ${b}`);
  if (bad.length) throw new Error('읽지 못한 폴더가 있어 노트를 고치지 않습니다(있던 노트를 지우지 않게)');
  const b = buildWip(repos); fs.mkdirSync(out, { recursive: true });
  const r = syncFiles(path.resolve(out), ledger, b.notes, { deleteOk: flag('delete-ok') });
  console.log(`[wip] 폴더 ${repos.length}곳 · 새로 ${r.created.length} · 고침 ${r.updated.length} · 지움 ${r.removed.length} · 그대로 ${r.same}${report('wip', r)} · 가린 값 ${b.hidden}`);
}
if (isMainModule(import.meta)) { try { main(); } catch (e) { console.error(`[wip] ${e.message}`); if (process.env.DEBUG) console.error(e.stack); process.exit(1); } }
