/**
 * scripts/obsidian/fetch-prs.mjs — GitHub PR 본문을 `data/prs.json` 에 모은다(처음엔 전부, 다음부터는 바뀐 것만).
 *
 * 공개 저장소라 토큰 없이 읽는다(시간당 60회 제한 — 처음 14회 안팎, 그 뒤로는 1~2회). 받지 못하면 앞서 받은 파일을 그대로 두고 종료 코드 3 —
 * 못 받은 것을 '빈 목록' 으로 덮지 않는다.
 *
 * 사용: node fetch-prs.mjs <data 폴더> [owner/repo]
 */
import fs from 'node:fs';
import path from 'node:path';

const [dir, repo = 'noainred/The.DVC'] = process.argv.slice(2);
if (!dir) { console.error('data 폴더를 주세요'); process.exit(2); }
const file = path.join(dir, 'prs.json');
// 형식이 다르거나 깨진 파일이면 처음부터 다시 받는다(받지 못하면 그 파일을 그대로 둔다).
const V = 2; let old = { updatedAt: '', prs: [] };
try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j.v === V && Array.isArray(j.prs)) old = j; } catch (e) { if (e.code !== 'ENOENT') console.error(`[fetch-prs] 앞서 받은 파일을 읽지 못해 처음부터 받습니다(${e.message.slice(0, 80)})`); }
const map = new Map(old.prs.map((p) => [p.number, p]));
const since = old.updatedAt;
let newest = since; let pages = 0; let changed = 0;
try {
  for (let page = 1; page <= 200; page += 1) {
    const r = await fetch(`https://api.github.com/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'obsidian-notes', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) throw new Error(`GitHub 응답 ${r.status}`);
    const list = await r.json();
    if (!Array.isArray(list)) throw new Error('GitHub 응답이 목록이 아닙니다');
    pages += 1;
    let done = list.length < 100;
    for (const p of list) {
      if (since && p.updated_at < since) { done = true; continue; }
      if (p.updated_at > newest) newest = p.updated_at;
      changed += 1;
      map.set(p.number, { number: p.number, title: p.title, state: p.merged_at ? 'merged' : p.state, createdAt: p.created_at, mergedAt: p.merged_at, closedAt: p.closed_at, base: p.base?.ref, branch: p.head?.ref, mergeSha: p.merge_commit_sha, body: p.body || '', own: ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(p.author_association) });
    }
    if (done) break;
  }
} catch (e) {
  console.error(`[fetch-prs] 받지 못했습니다(${e.message}) — 앞서 받은 ${old.prs.length}건을 그대로 씁니다`);
  process.exit(3);
}
const tmp = `${file}.tmp`;
fs.writeFileSync(tmp, JSON.stringify({ v: V, updatedAt: newest, prs: [...map.values()].sort((a, b) => a.number - b.number) }));
fs.renameSync(tmp, file);
console.log(`[fetch-prs] ${pages}쪽 읽음 · 새로 받거나 바뀐 것 ${changed}건 · 모두 ${map.size}건`);
