#!/usr/bin/env node
/**
 * scripts/obsidian/drafts.mjs — main 에 아직 없는 시안(머지되지 않은 브랜치의 docs/design 파일)을 꺼내 `data/drafts/` 에 둔다.
 *
 *  · 꺼내는 것은 '그 브랜치가 새로 만든 파일이고 지금 main 에 없는 것' 이다. main 에 있는 시안의 다른 판(옛 README 등)은 꺼내지 않는다.
 *  · 같은 자리의 파일이 여러 브랜치에 있으면 마지막 커밋이 가장 새로운 브랜치의 것을 쓴다.
 *  · 모양은 저장소와 같다(`drafts/docs/design/<주제>/…`) — shots.mjs 가 그대로 찍는다. 목록은 `drafts/list.json`.
 *
 * 사용: node drafts.mjs --repo <저장소> --branches <branches.txt> --out <data/drafts>
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { isMainModule } from '../../server/src/util/isMainModule.js';
import { arg } from './cli.mjs';

const run = promisify(execFile); const ROOT = 'docs/design/'; const MAX = 5_000_000;
const safe = (p) => /^docs\/design\/[^\u0000-\u001f\\]+$/.test(p) && p.split('/').every((x) => x && x !== '.' && x !== '..');   // 이름이 폴더 밖을 가리키면 쓰지 않는다
/** 시안의 주제 — 폴더 이름. 폴더 없이 놓인 문서는 그 파일 이름. */
export const topicOf = (p) => { const r = p.slice(ROOT.length); return r.includes('/') ? r.slice(0, r.indexOf('/')) : r.replace(/\.[^.]+$/, ''); };

/** @returns {Promise<Array<{path:string,topic:string,branch:string,oid:string}>>} branches 는 새로운 순서. */
export async function findDrafts(repo, branches) {
  const git = async (...a) => (await run('git', ['-C', repo, '-c', 'core.quotePath=false', ...a], { maxBuffer: 64e6 })).stdout;
  const inMain = new Set((await git('ls-tree', '-r', '-z', '--name-only', 'refs/remotes/origin/main', ROOT)).split('\0')); const got = new Map(); const skipped = [];
  // main 의 이력에 있던 바로 그 판 — 스쿼시로 합쳐졌다가 지운 시안은 브랜치에 '새 파일' 로 남아 있지만 '아직 안 들어온 것' 이 아니다. 같은 자리의 새 내용은 새 시안이다.
  const was = new Set(); { const l = (await git('log', '-z', '--raw', '--no-abbrev', '--no-renames', '--format=', 'refs/remotes/origin/main', '--', ROOT)).split('\0'); l.forEach((x, i) => { const m = /:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) [A-Z]$/.exec(x); if (m) { was.add(`${m[1]} ${l[i + 1]}`); was.add(`${m[2]} ${l[i + 1]}`); } }); }
  for (const b of branches) {
    const at = `refs/remotes/origin/${b}`;
    let added; try { added = (await git('diff', '-z', '--name-only', '--no-renames', '--diff-filter=A', `refs/remotes/origin/main...${at}`, '--', ROOT)).split('\0'); } catch { skipped.push(b); continue; }   // 공통 조상이 없는 브랜치
    const want = new Set(added.filter((p) => p && safe(p) && !inMain.has(p) && !got.has(p))); if (!want.size) continue;
    for (const l of (await git('ls-tree', '-r', '-z', at, ROOT)).split('\0')) { const m = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/s.exec(l); if (m && want.has(m[2]) && !was.has(`${m[1]} ${m[2]}`)) got.set(m[2], { path: m[2], topic: topicOf(m[2]), branch: b, oid: m[1] }); }
  }
  if (skipped.length) console.log(`[drafts] main 과 이어지지 않아 보지 못한 브랜치 ${skipped.length}개: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ' …' : ''}`);
  return [...got.values()].sort((a, b) => a.path.localeCompare(b.path));
}

async function main() {
  for (const k of ['repo', 'branches', 'out']) if (!arg(k)) throw new Error(`--${k} 을 주세요`);
  const repo = path.resolve(arg('repo')); const out = path.resolve(arg('out')); const file = path.join(out, 'list.json');
  const names = fs.readFileSync(arg('branches'), 'utf8').split('\n').map((l) => l.split('\x1f')[0]).filter((b) => b && b !== 'HEAD' && b !== 'main');
  const list = await findDrafts(repo, names); let old = []; try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 처음 */ }
  const had = new Map(old.map((x) => [x.path, x.oid])); const keep = []; const fresh = []; let gone = 0; const record = (l) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(l)); fs.renameSync(`${file}.tmp`, file); };
  // 받을 것을 먼저 모두 받는다(이 클론은 파일의 내용을 그때 내려받는다) — 도중에 끊기면 앞서 꺼낸 것과 목록이 그대로 남아 노트를 만들 수 있다.
  const box = path.join(out, '.new'); fs.rmSync(box, { recursive: true, force: true }); fs.mkdirSync(box, { recursive: true });
  for (const x of list) {
    if (had.get(x.path) !== x.oid || !fs.existsSync(path.join(out, x.path))) {
      const { stdout } = await run('git', ['-C', repo, 'cat-file', 'blob', x.oid], { encoding: 'buffer', maxBuffer: 64e6 });
      if (stdout.length > MAX) { console.error(`[drafts] 너무 커서 뺐습니다: ${x.path}`); continue; }
      fs.writeFileSync(path.join(box, String(fresh.length)), stdout); fresh.push(x);
    }
    keep.push(x);
  }
  // 없어진 것을 치운 뒤에 놓는다 — 파일이던 이름이 폴더가 되는(또는 거꾸로) 때에도 놓을 수 있게.
  const want = new Set(keep.map((x) => x.path)); const isNew = new Set(fresh.map((x) => x.path));
  for (const x of old) if (!want.has(x.path) && safe(x.path)) { fs.rmSync(path.join(out, x.path), { force: true, recursive: true }); gone += 1; for (let d = path.dirname(path.join(out, x.path)); d.length > path.join(out, ROOT).length; d = path.dirname(d)) try { fs.rmdirSync(d); } catch { break; } }
  record(keep.filter((x) => !isNew.has(x.path)));
  fresh.forEach((x, i) => { const p = path.join(out, x.path); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.renameSync(path.join(box, String(i)), p); }); fs.rmSync(box, { recursive: true, force: true });
  // 시안이 부르는 실행기 — 찍을 때 필요하다(shots.mjs 가 이 자리에서 읽는다).
  const kit = path.join(out, ROOT, 'baremetal/support.js'); fs.mkdirSync(path.dirname(kit), { recursive: true }); fs.copyFileSync(path.join(repo, ROOT, 'baremetal/support.js'), kit);
  record(keep);
  console.log(`[drafts] main 에 없는 시안 파일 ${keep.length}개(주제 ${new Set(keep.map((x) => x.topic)).size}개) · 새로 꺼냄 ${fresh.length} · 없어짐 ${gone}`);
}

if (isMainModule(import.meta)) main().catch((e) => { console.error(`[drafts] ${e.message}`); process.exit(1); });
