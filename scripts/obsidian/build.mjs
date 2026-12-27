/**
 * scripts/obsidian/build.mjs — 저장소 재료로 옵시디언 노트를 조립한다(메모리에서만 — 디스크 쓰기는 vault.mjs).
 *
 * 규약
 *  · 노트마다 `id` 가 있고 서로는 id 로만 가리킨다(`ref(id)`) — 이름은 마지막에 한 번 정하고, 없는 대상은 실패로 본다(끊긴 링크를 조용히 남기지 않는다).
 *  · 이름은 볼트 전체에서 겹치지 않게 갈래 낱말을 앞에 둔다(`모듈 …` · `기능 …` · `PR 12 …`). 옵시디언의 짧은 링크는 이름만 보기 때문이다.
 *  · 원문 문서는 고치지 않고 옮긴다. 이어지는 노트는 본문이 아니라 맨 끝 '이어진 노트' 에 모은다.
 *  · 상한 때문에 뺀 것은 몇 개를 뺐는지 적는다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cell, cleanRaw, commentToMd, escapeText, firstPart, frontmatter, guardMarkdown, headComment, noteName, parseFrontmatter, ref, REF_RE, splitDoc } from './text.mjs';
import { apiCallsIn, exportsOf, importsOf, listFiles, loadApi, loadBranches, loadChanged, loadCommits, loadReleases, loadTools, makeReader, testTitles, toolScreens } from './sources.mjs';

const GH = 'https://github.com/noainred/The.DVC';
export const DIRS = Object.freeze({
  top: '', guide: '01 개요', flow: '02 데이터 흐름', tool: '03 기능', mod: '04 서버 모듈', web: '05 웹 화면', api: '06 API', design: '07 설계와 시안',
  rule: '08 규칙과 교훈', audit: '09 점검 기록', ops: '10 운영 문서', refs: '11 레퍼런스', rel: '12 릴리스', pr: '13 PR 기록', day: '14 개발 일지', chat: '15 Claude 세션', wip: '16 반영 전 작업', shots: '첨부/시안', src: '첨부/시안 원본', draft: '첨부/시안 초안', img: '첨부/그림',
});
const num = (n) => Number(n).toLocaleString('en-US');
const kst = (iso) => (iso ? new Date(Date.parse(iso) + 9 * 3600_000).toISOString() : '');
const kstDay = (iso) => kst(iso).slice(0, 10);
const kstMin = (iso) => kst(iso).slice(0, 16).replace('T', ' ');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const srcLink = (p, line) => `[${p.replace(/([[\]_*])/g, '\\$1')}](${GH}/blob/main/${encodeURI(p)}${line ? `#L${line}` : ''})`;
const group = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

/**
 * @param {object} o  src=저장소 폴더 · data=커밋/PR 폴더 · shots=Set('topic/File.webp') 이미 찍은 시안 그림 · evidence=해설 노트 근거 파일의 지문 · extras=볼트에 따로 있는 목록 노트 이름(시작 노트에서 잇는다)
 *   draftShots=Set(…) main 에 없는 시안의 그림. 그 시안의 파일은 data/drafts(drafts.mjs), claude.ai 에 있는 시안의 목록은 data/cloud-designs.json — 둘 다 없어도 된다.
 *   strict=true 면 어긋난 것에서 멈춘다(글을 고치는 사람용). 매일 갱신은 false — 파일 하나의 이름이 바뀌었다고 노트 5천 개의 갱신이 멈추면 안 된다. 어긋난 것은 problems 로 돌려준다.
 * @returns {Promise<{ notes: Map<string,{path:string, text:string}>, assets: Array<{from:string,to:string}>, problems: string[], stats: object }>}
 */
export async function build({ src, data, shots = new Set(), draftShots = new Set(), evidence = {}, extras = [], strict = false }) {
  const problems = [];
  const files = listFiles(src); const fileSet = new Set(files); const has = (p) => fileSet.has(p);
  const read = makeReader(src);
  const notes = new Map(); const assets = [];
  const version = JSON.parse(read('package.json')).version;
  const add = (n) => { if (notes.has(n.id)) throw new Error(`같은 id 의 노트가 둘입니다: ${n.id}`); notes.set(n.id, { fm: {}, text: '', mention: '', ...n }); return n.id; };

  /* ── 재료 ── */
  const { tools, preset } = await loadTools(src, path.join(data, 'tools.json'));
  const screens = toolScreens(read, has);
  const api = loadApi(read);
  const releases = loadReleases(read); const relSet = new Set(releases.map((r) => r.version));
  const commits = loadCommits(path.join(data, 'commits.txt'));
  const changed = loadChanged(path.join(data, 'files.txt'));
  const prs = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(data, 'prs.json'), 'utf8')).prs;
  const prSet = new Set(prs.map((p) => p.number));
  const relRef = (v) => { const f = v.split('.').length === 2 ? `${v}.0` : v; return relSet.has(f) ? f : null; };

  /* ── 소스 그래프(서버 · 웹) ── */
  const code = files.filter((f) => /^(server|web)\/src\/.*\.(js|jsx|mjs)$/.test(f) && !/\.test\.jsx?$/.test(f));
  const imports = new Map(code.map((f) => [f, importsOf(f, read(f), has)]));
  const importedBy = new Map();
  for (const [f, ts] of imports) for (const t of ts) { if (!importedBy.has(t)) importedBy.set(t, new Set()); importedBy.get(t).add(f); }
  const modDirs = new Set(code.filter((f) => f.startsWith('server/src/')).map((f) => path.posix.dirname(f).slice('server/src/'.length) || '(최상위)').map((d) => (d === 'server/src' ? '(최상위)' : d)));
  const modOf = (f) => { if (!f.startsWith('server/src/')) return null; let d = path.posix.dirname(f).slice('server/src'.length).replace(/^\//, ''); if (!d) return '(최상위)'; while (d && !modDirs.has(d)) d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : ''; return d || null; };

  /* 웹은 폴더 하나에 화면이 수백 개라 파일 이름의 첫 낱말로 더 가른다(4개 이상 모이는 낱말만). */
  const webCode = code.filter((f) => f.startsWith('web/src/'));
  const bigDirs = new Set(['web/src/views', 'web/src/views/tools', 'web/src/components']);
  const word = (f) => (/^([A-Z][a-z0-9]*|[a-z0-9]+)/.exec(path.posix.basename(f)) || [''])[0].toLowerCase();
  const wordCount = new Map();
  for (const f of webCode) { const d = path.posix.dirname(f); if (bigDirs.has(d)) { const k = `${d}|${word(f)}`; wordCount.set(k, (wordCount.get(k) || 0) + 1); } }
  const webGroup = (f0) => {
    const f = f0.replace(/\.test\.(jsx?)$/, '.$1'); const d = path.posix.dirname(f); const short = d.slice('web/src'.length).replace(/^\//, '').replace(/\//g, '-') || '최상위';
    if (!bigDirs.has(d)) return short;
    return (wordCount.get(`${d}|${word(f)}`) || 0) >= 4 ? `${short} ${word(f)}` : `${short} 그 밖`;
  };
  const webGroups = group(webCode, webGroup);

  /* ── 시험 파일 배정 ── */
  const tests = files.filter((f) => /^server\/test\/.*\.test\.js$/.test(f) || /^web\/src\/.*\.test\.jsx?$/.test(f));
  const testHome = new Map(); const testAlso = new Map();
  const COMMON = new Set(['util', '(최상위)', 'auth', 'routes', 'routes/api', 'routes/central']);
  for (const t of tests) {
    if (t.startsWith('web/')) { const g = webGroup(t); testHome.set(t, `web:${webGroups.has(g) ? g : '최상위'}`); continue; }
    const cnt = new Map(); const s = read(t);
    for (const m of s.matchAll(/src\/((?:[\w-]+\/)*)([\w.-]+\.js)/g)) { const d = modOf(`server/src/${m[1]}${m[2]}`); if (d) cnt.set(d, (cnt.get(d) || 0) + 1); }
    const rank = [...cnt].sort((a, b) => (COMMON.has(a[0]) - COMMON.has(b[0])) || b[1] - a[1] || a[0].localeCompare(b[0]));
    testHome.set(t, rank.length ? `mod:${rank[0][0]}` : 'mod:(최상위)');
    testAlso.set(t, rank.slice(1).map((r) => r[0]));
  }

  /* ── 기능 ↔ 화면 · API ── */
  const apiIndex = api.map((r) => ({ ...r, segs: `${r.mount === '/api' ? '' : r.mount.replace(/^\/api/, '')}${r.path}`.split('/').filter(Boolean) }));
  const matchApi = (call) => {
    const segs = call.split('/').filter(Boolean); if (!segs.length) return [];
    return apiIndex.filter((r) => r.segs.length === segs.length && r.segs.every((s, i) => s === segs[i] || (s.startsWith(':') && segs[i].startsWith(':')) || (s.startsWith(':') && !apiIndex.some((x) => x.segs.length === segs.length && x.segs.every((y, j) => y === segs[j])))));
  };
  const toolInfo = new Map();
  const isShared = (f) => !/^web\/src\/views\//.test(f);
  for (const t of tools) {
    const root = screens.get(t.k); const seen = new Set();
    const go = (f) => { if (seen.has(f) || isShared(f) || f.endsWith('SpecialTools.jsx')) return; seen.add(f); for (const x of imports.get(f) || []) go(x); };
    if (root) go(root);
    toolInfo.set(t.k, { root, files: [...seen], apis: [], mods: new Set(), prs: [], rels: [] });
  }
  const useCount = new Map(); for (const i of toolInfo.values()) for (const f of i.files) useCount.set(f, (useCount.get(f) || 0) + 1);
  for (const i of toolInfo.values()) {
    const hit = new Map();
    for (const f of i.files) if (useCount.get(f) <= 3) for (const c of apiCallsIn(read(f))) for (const r of matchApi(c)) hit.set(`${r.method} ${r.mount}${r.path}`, r);
    i.apis = [...hit.values()].sort((a, b) => `${a.mount}${a.path}`.localeCompare(`${b.mount}${b.path}`));
    for (const r of i.apis) for (const x of imports.get(r.file) || []) { const m = modOf(x); if (m && !COMMON.has(m)) i.mods.add(m); }
  }
  const fileTools = new Map(); for (const [k, i] of toolInfo) for (const f of i.files) if (useCount.get(f) <= 2) { if (!fileTools.has(f)) fileTools.set(f, []); fileTools.get(f).push(k); }

  /* ── 커밋 → PR · 릴리스 ── */
  const byHash = new Map(commits.map((c) => [c.hash, c]));
  const chain = []; for (let c = commits[0]; c; c = byHash.get(c.parents[0])) chain.push(c);
  const owner = new Map(); const prCommits = new Map(); const prMerge = new Map(); const direct = [];
  for (const c of [...chain].reverse()) {
    const m = /^Merge pull request #(\d+)/.exec(c.subject) || /\(#(\d+)\)\s*$/.exec(c.subject);
    const n = m && prSet.has(Number(m[1])) ? Number(m[1]) : null;
    const mine = []; const st = [...(c.parents.slice(1)), ...(c.parents.length < 2 ? [c.hash] : [])];
    while (st.length) { const h = st.pop(); if (owner.has(h) || !byHash.has(h)) continue; owner.set(h, n ?? c.hash); mine.push(byHash.get(h)); st.push(...byHash.get(h).parents); }
    owner.set(c.hash, n ?? c.hash);
    if (n) { prCommits.set(n, [...(prCommits.get(n) || []), ...mine]); prMerge.set(n, c); } else direct.push(...(mine.length ? mine : [c]));
  }
  const verIn = (s) => [...String(s).matchAll(/\bv?(\d+\.\d+\.\d+)\b/g)].map((m) => m[1]).filter((v) => relSet.has(v));
  const relPrs = new Map(); const prRels = new Map();
  for (const p of prs) {
    const vs = new Set(verIn(p.title)); if (!vs.size) for (const c of prCommits.get(p.number) || []) for (const v of verIn(/\(v\d+\.\d+\.\d+\)/.exec(c.subject)?.[0] || '')) vs.add(v);
    prRels.set(p.number, [...vs]); for (const v of vs) { if (!relPrs.has(v)) relPrs.set(v, []); relPrs.get(v).push(p.number); }
  }
  const prFiles = (n) => { const c = prMerge.get(n); return c ? changed.get(c.hash) || [] : []; };
  const areaOf = (f) => { const m = modOf(f); if (m) return `mod:${m}`; if (/^web\/src\//.test(f)) { const g = webGroup(f); return webGroups.has(g) ? `web:${g}` : null; } const d = /^docs\/design\/([^/]+)\//.exec(f); if (d) return `design:${d[1]}`; return null; };
  const areaPrs = new Map();
  for (const p of prs) {
    const areas = new Set(); const ks = new Set();
    for (const { p: f } of prFiles(p.number)) { const a = areaOf(f); if (a) areas.add(a); for (const k of fileTools.get(f) || []) ks.add(k); }
    for (const a of areas) { if (!areaPrs.has(a)) areaPrs.set(a, []); areaPrs.get(a).push(p.number); }
    for (const k of ks) toolInfo.get(k).prs.push(p.number);
  }
  /* 릴리스 글에 기능 이름이 나오는가 — 네 글자 미만의 흔한 이름은 제목 맨 앞에 올 때만. */
  const plain = (s) => s.replace(/\([^)]*\)/g, '').trim();
  for (const t of tools) {
    const name = plain(t.label); const names = [...new Set([name, ...(Array.isArray(t.aka) ? t.aka : []).filter((a) => typeof a === 'string' && [...a].length >= 6)])];
    for (const r of releases) {
      const head = r.title; const body = r.notes.join('\n');
      if (names.some((n) => ([...n].length >= 5 ? head.includes(n) || body.includes(n) : head.startsWith(n)))) toolInfo.get(t.k).rels.push(r.version);
    }
  }

  /* ── 이어진 노트(언급) ── */
  const docId = new Map();                                             // 저장소 문서 경로 → 노트 id
  const mentions = (text, self) => {
    const got = new Map(); const put = (kind, id) => { if (id && id !== self && notes.has(id)) { if (!got.has(kind)) got.set(kind, new Set()); got.get(kind).add(id); } };
    for (const m of text.matchAll(/server\/src\/((?:[\w-]+\/)+)/g)) { let d = m[1].replace(/\/$/, ''); while (d && !modDirs.has(d)) d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : ''; if (d) put('모듈', `mod:${d}`); }
    for (const m of text.matchAll(/\b([a-z][\w]*(?:\/[\w]+)*)\/[\w.-]+\.js\b/g)) if (modDirs.has(m[1])) put('모듈', `mod:${m[1]}`);
    for (const m of text.matchAll(/#\/tools\/([a-z0-9-]+)/g)) put('기능', `tool:${m[1]}`);
    for (const m of text.matchAll(/docs\/design\/([\w-]+)/g)) put('시안', `design:${m[1]}`);
    for (const m of text.matchAll(/((?:docs\/)?(?:rules\/)?[\w.-]+\.(?:md|MD))\b/g)) for (const p of [m[1], `docs/${m[1]}`, `docs/rules/${m[1]}`]) if (docId.has(p)) { put('문서', docId.get(p)); break; }
    for (const m of text.matchAll(/\bv(\d+\.\d+(?:\.\d+)?)\b/g)) { const v = relRef(m[1]); if (v) put('릴리스', `rel:${v}`); }
    for (const m of text.matchAll(/(?:^|[\s(·,])(?:PR\s*)?#(\d{1,5})\b(?![0-9a-fA-F])/g)) if (prSet.has(Number(m[1])) && Number(m[1]) >= 10) put('PR', `pr:${m[1]}`);
    return got;
  };
  const linked = (got, cap = 80) => {
    const rows = [];
    for (const [kind, ids] of got) { const l = [...ids]; rows.push(`- **${kind}**: ${l.slice(0, cap).map((i) => ref(i)).join(' · ')}${l.length > cap ? ` · (외 ${num(l.length - cap)}개는 본문에서 찾으세요)` : ''}`); }
    return rows.length ? `\n\n## 이어진 노트\n\n${rows.join('\n')}\n` : '';
  };

  /* ── 저장소의 마크다운 문서 → 노트 ── */
  const mdFiles = files.filter((f) => /\.md$/i.test(f) && !f.startsWith('docs/obsidian/'));
  const AUDIT = /^(docs\/(AUDIT|PERF-AUDIT|REVIEW|WORKLOG|2026-)|SECURITY-AUDIT|security_check|codex_check|M3_UAGMON|docs\/rules\/(audits|server-security-history)\.md)/i;
  const REFS = new Set(['docs/API.md', 'docs/API-PUBLIC.md', 'docs/ENV.md', 'docs/CONFIG-FILES.md', 'docs/SETTINGS.md', 'docs/COMMON.md', 'docs/INDEX.md', 'docs/ARCH-CHECK.md']);
  const maybe = (f) => { try { return JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') problems.push(`재료를 읽지 못했습니다: ${f} — ${e.message}`); return null; } };
  const drafts = maybe('drafts/list.json') || []; const draftAt = new Map(drafts.map((x) => [x.path, x.branch]));
  const fixRel = (md, from) => md.replace(/(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^()\s]+(?:\([^()]*\))?)(?:\s+"[^"]*")?\)/g, (all, bang, label, href) => {
    if (!bang && /^!\[/.test(label)) return fixRel(label, from);   // 누르면 커지는 그림 — 그림만 옮긴다(노트의 그림은 스스로 커진다)
    if (/^(https?:|mailto:|obsidian:)/i.test(href)) return all;
    if (/^\\?#/.test(href)) return bang ? all : label;                       // 같은 글 안의 자리(guardMarkdown 이 `\\#` 로 막아 둔 것도)
    const [p0, hash = ''] = href.split('#'); let p; try { p = path.posix.normalize(path.posix.join(path.posix.dirname(from), decodeURIComponent(p0))); } catch { return all; }
    if (bang && !has(p) && draftAt.has(p)) return `![[${DIRS.draft}/${p.slice('docs/design/'.length)}]]`;
    if (bang) { if (!has(p)) return `${label}(그림 없음: ${p})`; const to = `${DIRS.img}/${p.replace(/^docs\/images\//, '').replace(/\//g, '-')}`; if (!assets.some((a) => a.to === to)) assets.push({ from: p, to }); return `![[${path.posix.basename(to)}]]`; }
    if (docId.has(p)) return ref(docId.get(p), label.replace(/[`*]/g, ''));
    return `[${label}](${GH}/${has(p) || draftAt.has(p) ? 'blob' : 'tree'}/${encodeURI(has(p) ? 'main' : draftAt.get(p) || draftAt.get(from) || 'main')}/${encodeURI(p.replace(/\/$/, ''))}${/^L\d+/.test(hash) ? `#${hash}` : ''})`;
  });
  const docTitle = (f, md) => (/^#\s+(.+?)\s*$/m.exec(md) || ['', path.posix.basename(f)])[1].replace(/[`*]/g, '');
  const modMd = new Map();                                              // 모듈 CLAUDE.md 는 모듈 노트 안에 싣는다
  const docPlan = [];
  for (const f of mdFiles) {
    const mod = /^server\/src\/(.+)\/CLAUDE\.md$/.exec(f);
    if (mod && modDirs.has(mod[1])) { modMd.set(mod[1], f); docId.set(f, `mod:${mod[1]}`); continue; }
    const ds = /^docs\/design\/([^/]+)\/(.+)$/.exec(f);
    if (ds) { const main = ds[2] === 'README.md'; docId.set(f, main ? `design:${ds[1]}` : `doc:${f}`); docPlan.push({ f, kind: main ? 'design' : 'designdoc', topic: ds[1] }); continue; }
    docId.set(f, `doc:${f}`);
    docPlan.push({ f, kind: AUDIT.test(f) ? 'audit' : f.startsWith('docs/rules/') ? 'rule' : REFS.has(f) ? 'refs' : 'ops' });
  }
  const KIND = { audit: ['점검', '점검'], rule: ['규칙', '규칙'], refs: ['참조', '레퍼런스'], ops: ['문서', '운영'], design: ['시안', '시안'], designdoc: ['시안', '시안'] };
  const baseName = (d) => {
    if (d.kind === 'design') return `시안 ${d.topic}`;
    if (d.kind === 'designdoc') return `시안 ${d.topic} ${path.posix.basename(d.f).replace(/\.md$/i, '')}`;
    const b = d.f.replace(/^docs\/(rules\/)?/, '').replace(/\.md$/i, '').replace(/\//g, '-').replace(/^\.claude-/, 'claude-');
    return `${KIND[d.kind][0]} ${b}`;
  };
  for (const d of docPlan) {
    if (d.f === 'docs/API.md') continue;                                // 아래 API 절이 표를 갈라 싣는다
    const md = cleanRaw(read(d.f)); const id = docId.get(d.f); const name = baseName(d); const title = docTitle(d.f, md);
    const folder = `${DIRS[d.kind === 'designdoc' ? 'design' : d.kind]}`;
    const fm = { tags: ['the-dvc', KIND[d.kind][1]], 원본: d.f, 제목: title };
    const one = (s) => fixRel(guardMarkdown(s), d.f);
    const limit = d.kind === 'rule' || AUDIT.test(d.f) ? 20_000 : 60_000;
    if (md.length <= 60_000 && !(d.kind === 'rule' && md.length > 30_000)) { add({ id, name, folder, fm, kind: d.kind, title, topic: d.topic, body: one(md), mention: md }); continue; }
    const { head, parts } = splitDoc(md, { max: limit });
    const w = String(parts.length).length; const ids = [];
    parts.forEach((p, i) => {
      const pid = `${id}#${i + 1}`; const t = cleanRaw(p.title).replace(/[`*]/g, '') || `${i + 1}번째`;
      add({ id: pid, name: `${name} ${String(i + 1).padStart(w, '0')} ${noteName(t, 48)}`, folder: `${folder}/${name}`, fm: { ...fm, 제목: t, 묶음: name }, kind: `${d.kind}-part`, title: t,
        body: `${ref(id, `◂ ${name}`)}\n\n${one(p.text)}`, mention: p.text }); ids.push([pid, t]);
    });
    add({ id, name, folder: `${folder}/${name}`, fm, kind: d.kind, title, topic: d.topic, mention: head,
      body: `${one(head)}\n\n## 나눈 노트 ${parts.length}개\n\n원문이 ${num(Math.round(Buffer.byteLength(md) / 1024))}KB 라 절마다 노트로 나눴습니다. 글은 그대로입니다.\n\n${ids.map(([i, t], k) => `${k + 1}. ${ref(i, noteName(t, 90).replace(/[|]/g, ' '))}`).join('\n')}` });
  }

  /* ── 서버 모듈 · 함수 · 시험 ── */
  const envRows = new Map(); for (const m of read('docs/ENV.md').matchAll(/^\| `([A-Z][A-Z0-9_]*)` \| (.*?) \| (.*?) \| (.*?) \|$/gm)) for (const f of m[4].split(/,\s*/)) { const p = `server/src/${f.trim().replace(/`/g, '')}`; if (!envRows.has(p)) envRows.set(p, []); envRows.get(p).push([m[1], m[2]]); }
  const cfgRows = new Map(); for (const m of read('docs/CONFIG-FILES.md').matchAll(/^\| `([^`]+)` \| ([^|]*) \| ((?:[^|\\]|\\.)*) \|.*\| ([^|]*) \|$/gm)) for (const f of m[4].split(/,\s*/)) { const p = `server/src/${f.trim().replace(/`/g, '')}`; if (!cfgRows.has(p)) cfgRows.set(p, []); cfgRows.get(p).push([m[1], m[2].trim(), m[3].trim()]); }
  const fileTable = (list) => ['| 파일 | 줄 | 하는 일 |', '|---|---:|---|', ...list.map((f) => `| ${srcLink(f).replace(/^\[[^\]]*\]/, `[${path.posix.basename(f)}]`)} | ${num(read(f).split('\n').length)} | ${cell(escapeText(firstPart(headComment(read(f)), 220))) || '(머리 주석 없음)'} |`)].join('\n');
  const headNotes = (list) => list.map((f) => { const h = headComment(read(f)); return h && h.length > 160 ? `### ${path.posix.basename(f)}\n\n${commentToMd(h)}` : ''; }).filter(Boolean).join('\n\n');
  const fnNote = (id, name, folder, list, back) => {
    let n = 0; const body = list.map((f) => {
      const ex = exportsOf(read(f)); if (!ex.length) return ''; n += ex.length;
      return `## ${path.posix.basename(f)}\n\n${ex.map((e) => `- \`${`${e.name}${e.sig}`.replace(/`/g, "'")}\` ${e.kind === '함수' ? '' : `(${e.kind}) `}${e.doc ? `— ${escapeText(e.doc.replace(/\s*\n\s*/g, ' '))}` : ''}`).join('\n')}`;
    }).filter(Boolean).join('\n\n');
    if (!n) return 0;
    add({ id, name, folder, fm: { tags: ['the-dvc', '함수'], 개수: n }, kind: 'fn', title: name, body: `${ref(back)} 가 밖으로 내보내는 이름 ${num(n)}개입니다. 설명은 코드에서 그 이름 바로 위에 적힌 주석이고, 비어 있으면 주석이 없는 것입니다.\n\n${body}` });
    return n;
  };
  const testsOf = group(tests, (t) => testHome.get(t));
  const testNote = (id, name, folder, list, back) => {
    if (!list?.length) return 0; let n = 0;
    const body = list.map((t) => {
      const ts = testTitles(read(t)); n += ts.length; const h = headComment(read(t)); const also = (testAlso.get(t) || []).filter((d) => !COMMON.has(d)).slice(0, 12);
      return `## ${path.posix.basename(t)}\n\n${h ? `${commentToMd(h)}\n\n` : ''}${ts.length ? ts.map((x) => `- ${escapeText(x)}`).join('\n') : '- (시험 이름을 글로 적지 않은 파일 — 이름을 코드가 만듭니다)'}${also.length ? `\n\n함께 다루는 모듈: ${also.map((d) => ref(`mod:${d}`)).join(' · ')}` : ''}`;
    }).join('\n\n');
    add({ id, name, folder, fm: { tags: ['the-dvc', '시험'], 파일: list.length, 시험: n }, kind: 'test', title: name, body: `${ref(back)} 를 지키는 자동 시험 ${num(list.length)}개 파일 · 이름 ${num(n)}개입니다. 시험 이름이 곧 그 모듈이 지켜야 하는 동작입니다.\n\n${body}` });
    return n;
  };
  const prTimeline = (list, cap = 60) => { const l = [...new Set(list)].sort((a, b) => b - a); if (!l.length) return ''; return `## 바뀐 기록(PR ${num(l.length)}건)\n\n${l.slice(0, cap).map((n) => { const p = prs.find((x) => x.number === n); return `- ${kstDay(p.mergedAt || p.createdAt)} ${ref(`pr:${n}`, `#${n}`)} ${escapeText(p.title)}`; }).join('\n')}${l.length > cap ? `\n- (더 오래된 ${num(l.length - cap)}건은 이 노트의 백링크와 ${ref('index:pr')} 에서 찾으세요)` : ''}\n`; };
  const toolsUsing = new Map(); for (const [k, i] of toolInfo) for (const m of i.mods) { if (!toolsUsing.has(m)) toolsUsing.set(m, []); toolsUsing.get(m).push(k); }
  const modFiles = group(code.filter((f) => f.startsWith('server/src/')), modOf);
  let fnTotal = 0; let testTotal = 0;
  for (const [dir, list] of modFiles) {
    const label = dir.replace(/\//g, '-'); const id = `mod:${dir}`; const name = dir === '(최상위)' ? '모듈 최상위 파일' : `모듈 ${label}`;
    const out = new Set(); const inn = new Set();
    for (const f of list) { for (const t of imports.get(f)) { const m = modOf(t); if (m && m !== dir) out.add(m); } for (const t of importedBy.get(f) || []) { const m = modOf(t); if (m && m !== dir) inn.add(m); } }
    const anchor = list.find((f) => /\/index\.js$/.test(f)) || [...list].sort((a, b) => ([...(importedBy.get(b) || [])].filter((x) => modOf(x) !== dir).length) - ([...(importedBy.get(a) || [])].filter((x) => modOf(x) !== dir).length)).find((f) => headComment(read(f))) || list[0];
    const fnN = fnNote(`modfn:${dir}`, `함수 ${label}`, `${DIRS.mod}/함수`, list, id); fnTotal += fnN;
    const tl = testsOf.get(id); testTotal += testNote(`modtest:${dir}`, `시험 ${label}`, `${DIRS.mod}/시험`, tl, id);
    const env = list.flatMap((f) => (envRows.get(f) || []).map((e) => [...e, f])); const cfg = list.flatMap((f) => (cfgRows.get(f) || []));
    const apis = api.filter((r) => modOf(r.file) === dir);
    const sub = [...modDirs].filter((d) => d.startsWith(`${dir}/`) && !d.slice(dir.length + 1).includes('/'));
    const up = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : null;
    const claude = modMd.get(dir);
    add({ id, name, folder: DIRS.mod, kind: 'mod', title: name, fm: { tags: ['the-dvc', '모듈'], 폴더: dir === '(최상위)' ? 'server/src' : `server/src/${dir}`, 파일: list.length, 줄: list.reduce((n, f) => n + read(f).split('\n').length, 0), 시험파일: tl?.length || 0 },
      mention: claude ? read(claude) : '', skipKinds: ['모듈'],
      body: [
        headComment(read(anchor)) ? `> 대표 파일 \`${path.posix.basename(anchor)}\` 의 머리 주석\n\n${commentToMd(headComment(read(anchor)))}` : '',
        [up && modDirs.has(up) ? `- 위 폴더: ${ref(`mod:${up}`)}` : '', sub.length ? `- 아래 폴더: ${sub.map((d) => ref(`mod:${d}`)).join(' · ')}` : '',
          toolsUsing.get(dir)?.length ? `- 이 모듈을 쓰는 화면: ${toolsUsing.get(dir).map((k) => ref(`tool:${k}`)).join(' · ')}` : '',
          out.size ? `- 가져다 쓰는 모듈: ${[...out].sort().map((m) => ref(`mod:${m}`)).join(' · ')}` : '', inn.size ? `- 이 모듈을 가져다 쓰는 모듈: ${[...inn].sort().map((m) => ref(`mod:${m}`)).join(' · ')}` : '',
          fnN ? `- 내보내는 함수 · 값 ${num(fnN)}개: ${ref(`modfn:${dir}`)}` : '', tl ? `- 지키는 시험 ${num(tl.length)}개 파일: ${ref(`modtest:${dir}`)}` : ''].filter(Boolean).join('\n'),
        `## 파일 ${num(list.length)}개\n\n${fileTable(list)}`,
        claude ? `## 되돌리면 안 되는 것\n\n원문: ${srcLink(claude)}\n\n${fixRel(guardMarkdown(cleanRaw(read(claude)).replace(/^(#{1,4}) /gm, '##$1 ')), claude)}` : '',
        cfg.length ? `## 저장하는 파일 · DB\n\n| 이름 | 종류 | 쓰임 |\n|---|---|---|\n${[...new Map(cfg.map((c) => [c[0], c])).values()].map((c) => `| \`${c[0]}\` | ${c[1]} | ${cell(guardMarkdown(c[2]))} |`).join('\n')}` : '',
        env.length ? `## 환경변수\n\n| 키 | 기본값 | 정의 |\n|---|---|---|\n${env.map((e) => `| \`${e[0]}\` | ${cell(e[1]) || '—'} | ${path.posix.basename(e[2])} |`).join('\n')}` : '',
        apis.length ? `## 여는 API ${num(apis.length)}개\n\n${apiTable(apis)}` : '',
        headNotes(list.filter((f) => f !== anchor)) ? `## 파일마다의 설명\n\n${headNotes(list.filter((f) => f !== anchor))}` : '',
        prTimeline(areaPrs.get(id) || []),
      ].filter(Boolean).join('\n\n') });
  }
  function apiTable(rows) { return `| 메서드 | 경로 | 게이트 | 소스 |\n|---|---|---|---|\n${rows.map((r) => `| ${r.method} | \`${r.mount}${r.path === '/' ? '' : r.path}\` | ${r.gate} | [${path.posix.basename(r.file)}:${r.line}](${GH}/blob/main/${r.file}#L${r.line}) |`).join('\n')}`; }

  /* ── 웹 ── */
  for (const [g, list] of webGroups) {
    const id = `web:${g}`; const name = `웹 ${g}`;
    const fnN = fnNote(`webfn:${g}`, `함수 웹 ${g}`, `${DIRS.web}/함수`, list, id); fnTotal += fnN;
    const tl = testsOf.get(id); testTotal += testNote(`webtest:${g}`, `시험 웹 ${g}`, `${DIRS.web}/시험`, tl, id);
    const ks = [...new Set(list.flatMap((f) => fileTools.get(f) || []))];
    add({ id, name, folder: DIRS.web, kind: 'web', title: name, fm: { tags: ['the-dvc', '웹'], 폴더: path.posix.dirname(list[0]), 파일: list.length, 시험파일: tl?.length || 0 },
      body: [[ks.length ? `- 이 파일들을 쓰는 기능: ${ks.map((k) => ref(`tool:${k}`)).join(' · ')}` : '', fnN ? `- 내보내는 함수 · 값: ${ref(`webfn:${g}`)}` : '', tl ? `- 지키는 시험: ${ref(`webtest:${g}`)}` : ''].filter(Boolean).join('\n'),
        `## 파일 ${num(list.length)}개\n\n${fileTable(list)}`, headNotes(list) ? `## 파일마다의 설명\n\n${headNotes(list)}` : '', prTimeline(areaPrs.get(id) || [])].filter(Boolean).join('\n\n') });
  }

  /* ── 웹 · 서버 밖의 소스 ── */
  const others = [['pyportal', '서비스 허브(Python)', /^pyportal\//], ['uagmon', 'UAG 모니터(Python)', /^uagmon\//], ['horizon-uag-monitor', 'Horizon UAG 모니터(Windows · C#)', /^horizon-uag-monitor\//], ['packaging', '설치 패키지 · 번들', /^packaging\//], ['scripts', '개발 · 릴리스 스크립트', /^scripts\//], ['workflows', 'GitHub 자동 검사 · 릴리스', /^\.github\//]];
  for (const [k, t, re] of others) {
    const list = files.filter((f) => re.test(f) && /\.(py|js|mjs|cjs|sh|ps1|bat|cs|yml|service|example)$/.test(f)); if (!list.length) continue;
    const kindOf = (f) => (/\.py$/.test(f) ? 'py' : /\.(js|mjs|cjs|cs)$/.test(f) ? 'js' : 'sh');
    const h = (f) => { try { return headComment(read(f), kindOf(f)); } catch { return ''; } };
    add({ id: `code:${k}`, name: `소스 ${k}`, folder: DIRS.ops, kind: 'code', title: t, fm: { tags: ['the-dvc', '소스'], 폴더: k === 'workflows' ? '.github/workflows' : k, 파일: list.length },
      body: `${t}의 파일 ${num(list.length)}개입니다.\n\n| 파일 | 줄 | 하는 일 |\n|---|---:|---|\n${list.map((f) => `| ${srcLink(f)} | ${num(read(f).split('\n').length)} | ${cell(escapeText(firstPart(h(f), 220))) || '(머리 주석 없음)'} |`).join('\n')}\n\n## 파일마다의 설명\n\n${list.map((f) => (h(f).length > 160 ? `### ${f}\n\n${commentToMd(h(f))}` : '')).filter(Boolean).join('\n\n')}` });
  }

  /* ── API ── */
  add({ id: 'doc:docs/API.md', name: '참조 API', folder: DIRS.api, kind: 'api', title: 'API 레퍼런스', fm: { tags: ['the-dvc', 'API'], 원본: 'docs/API.md', 엔드포인트: api.length },
    body: '' });
  const apiGroups = group(api, (r) => { const s = r.path.split('/').filter(Boolean); if (r.mount !== '/api' && r.mount !== '/api/admin') return r.mount; const a = s[0] === 'tools' && s[1] && !s[1].startsWith(':') ? `tools/${s[1]}` : (s[0] || '').startsWith(':') ? '' : s[0] || ''; return `${r.mount}/${a}`; });
  const small = new Map(); for (const [k, l] of [...apiGroups]) if (l.length < 4 && /^\/api\/(admin\/)?./.test(k) && /^\/api(\/admin)?$/.test(l[0].mount)) { const m = l[0].mount; small.set(m, [...(small.get(m) || []), ...l]); apiGroups.delete(k); }
  const apiIds = [];
  for (const [k, l] of [...apiGroups, ...[...small].map(([m, x]) => [`${m} 그 밖`, x])]) {
    const id = `api:${k}`; const mods = new Set(l.flatMap((r) => [...(imports.get(r.file) || [])].map(modOf)).filter((m) => m && !COMMON.has(m)));
    const ks = [...toolInfo].filter(([, i]) => i.apis.some((r) => l.includes(r))).map(([x]) => x);
    add({ id, name: `API ${noteName(k.replace(/^\/api\/?/, '') || '최상위', 60)}`, folder: DIRS.api, kind: 'api-part', title: k, fm: { tags: ['the-dvc', 'API'], 원본: 'docs/API.md', 엔드포인트: l.length },
      body: `\`${k}\` 의 엔드포인트 ${num(l.length)}개입니다. 게이트가 \`—\` 이면 표 밖(마운트 · 핸들러 안)에서 검사하는 경우가 있습니다 — ${ref('doc:docs/API.md')} 의 읽는 법을 보세요.\n\n${ks.length ? `- 부르는 화면: ${ks.map((x) => ref(`tool:${x}`)).join(' · ')}\n` : ''}${mods.size ? `- 라우트가 쓰는 모듈: ${[...mods].sort().map((m) => ref(`mod:${m}`)).join(' · ')}\n` : ''}\n${apiTable(l)}` });
    apiIds.push([id, k, l.length]);
  }
  { const md = cleanRaw(read('docs/API.md')); const cut = md.indexOf('\n---\n'); const tail = md.indexOf('\n## 게이트 헬퍼 용어집');
    notes.get('doc:docs/API.md').body = `${fixRel(guardMarkdown(md.slice(0, cut)), 'docs/API.md')}\n\n## 묶음별 노트 ${apiIds.length}개\n\n| 노트 | 엔드포인트 |\n|---|---:|\n${apiIds.sort((a, b) => a[1].localeCompare(b[1])).map(([i, , n]) => `| ${ref(i)} | ${n} |`).join('\n')}\n\n${tail > 0 ? fixRel(guardMarkdown(md.slice(tail)), 'docs/API.md') : ''}`; }

  /* ── 기능 ── */
  const cats = new Map(); for (const c of preset) for (const k of c.tools) { if (!cats.has(k)) cats.set(k, []); cats.get(k).push(c.label); }
  const backRefs = new Map();                                          // 기능 k → 이 기능을 말하는 시안 · 규칙 · 문서
  for (const n of [...notes.values()]) if (['design', 'designdoc', 'rule', 'rule-part', 'ops', 'audit-part', 'refs-part'].includes(n.kind)) {
    const ks = new Set([...n.mention.matchAll(/#\/tools\/([a-z0-9-]+)/g)].map((m) => m[1]));
    for (const [k, i] of toolInfo) if (i.root && useCount.get(i.root) <= 2 && n.mention.includes(path.posix.basename(i.root))) ks.add(k);
    for (const k of ks) if (toolInfo.has(k)) { if (!backRefs.has(k)) backRefs.set(k, []); backRefs.get(k).push(n); }
  }
  for (const t of tools) {
    const i = toolInfo.get(t.k); const state = t.comingSoon ? '준비 중(화면에서 잠김)' : t.disabled ? '꺼짐' : t.danger ? '사용 중(위험 작업)' : '사용 중';
    const back = group(backRefs.get(t.k) || [], (n) => (n.kind.startsWith('design') ? '시안' : n.kind.startsWith('rule') ? '규칙' : n.kind.startsWith('audit') ? '점검 기록' : '문서'));
    add({ id: `tool:${t.k}`, name: `기능 ${noteName(t.label, 60)}`, folder: DIRS.tool, kind: 'tool', title: t.label, mention: '',
      fm: { tags: ['the-dvc', '기능', ...(cats.get(t.k) || []).map((c) => `기능/${c.replace(/[^\p{L}\p{N}]+/gu, '-')}`)], 키: t.k, 주소: `#/tools/${t.k}`, 권한: t.adminOnly ? '관리자' : '조회 가능(계정의 기능 권한에 따름)', 상태: state, 다른이름: Array.isArray(t.aka) ? t.aka : [], 릴리스: i.rels.length, PR: i.prs.length },
      body: [
        `${t.icon} ${escapeText(t.desc)}`,
        [`- 여는 곳: \`<포탈 주소>/#/tools/${t.k}\``, `- 권한: ${t.adminOnly ? '관리자만' : '관리자가 아니어도 볼 수 있음(계정마다 기능 권한으로 켜고 끔)'}${t.perm ? ` · 필요한 권한 \`${t.perm}\`` : ''}`, `- 상태: ${state}${t.external ? ' · 별도 포탈로 열립니다' : ''}`, cats.get(t.k) ? `- 추천 분류: ${cats.get(t.k).join(' · ')}` : ''].filter(Boolean).join('\n'),
        i.mods.size ? `## 서버 모듈\n\n${[...i.mods].sort().map((m) => ref(`mod:${m}`)).join(' · ')}` : '',
        i.files.length ? `## 화면 파일 ${num(i.files.length)}개\n\n${fileTable(i.files)}` : (i.root ? '' : '## 화면 파일\n\n다른 메뉴나 별도 포탈로 이어지는 항목이라 이 기능만의 화면 파일을 자동으로 찾지 못했습니다.'),
        i.apis.length ? `## 부르는 API ${num(i.apis.length)}개\n\n화면 코드의 글자를 대조해 찾은 것이라, 주소를 조각으로 이어 만드는 호출은 빠질 수 있습니다.\n\n${apiTable(i.apis)}` : '',
        back.size ? `## 이 기능을 다루는 글\n\n${[...back].map(([k, l]) => `- **${k}**: ${l.slice(0, 60).map((n) => ref(n.id)).join(' · ')}${l.length > 60 ? ` · 외 ${l.length - 60}개` : ''}`).join('\n')}` : '',
        i.rels.length ? `## 릴리스에 남은 기록 ${num(i.rels.length)}건\n\n릴리스 글에 이 기능의 이름이 나오는 것입니다.\n\n${i.rels.map((v) => { const r = releases.find((x) => x.version === v); return `- ${r.date} ${ref(`rel:${v}`, `v${v}`)} ${escapeText(r.title)}`; }).join('\n')}` : '',
        prTimeline(i.prs, 80),
      ].filter(Boolean).join('\n\n') });
  }

  /* ── 시안 그림과 원본 ── */
  const put = (from, to) => { if (!assets.some((a) => a.to === to)) assets.push({ from, to }); };
  /** 시안 폴더의 그림 · 원본 HTML · 딸린 파일. 원본은 두 번 눌러 바로 열리게 실행기(support.js)를 같은 자리에 함께 둔다. */
  const gallery = (list, { pics, picDir, srcDir, real, web }) => {
    const cut = (f) => f.slice('docs/design/'.length); const pic = (f) => `${cut(f).replace(/\.html$/, '').replace(/\.dc$/, '')}.webp`; const base = (f) => path.posix.basename(f);
    const own = list.filter((f) => !/\.md$/i.test(f) && !base(f).startsWith('.')); const html = own.filter((f) => /\.html$/.test(f)); const rest = own.filter((f) => !html.includes(f) && base(f) !== 'support.js');
    for (const f of own) put(real(f), `${srcDir}/${cut(f)}`);
    for (const d of new Set(html.map((f) => path.posix.dirname(f)))) if (!own.includes(`${d}/support.js`)) put('docs/design/baremetal/support.js', `${srcDir}/${cut(`${d}/support.js`)}`);
    const link = (f, label) => `[[${srcDir}/${cut(f)}|${label}]]`;
    return `${html.length ? `\n\n## 화면 그림 ${html.length}장\n\n그림의 이름 · 주소 · 숫자는 시안용 가상 값입니다.\n\n${html.map((f) => `### ${cut(f).split('/').slice(1).join('/').replace(/(\.dc)?\.html$/, '')}\n\n${pics.has(pic(f)) ? `![[${picDir}/${pic(f)}]]` : '(그림을 아직 찍지 않았습니다)'}\n\n원본: ${link(f, '시안 HTML')} · [GitHub](${web(f)})`).join('\n\n')}` : ''}${rest.length ? `\n\n## 딸린 파일 ${rest.length}개\n\n${rest.map((f) => `- ${link(f, cut(f).split('/').slice(1).join('/'))}`).join('\n')}` : ''}`;
  };
  for (const n of [...notes.values()].filter((x) => x.kind === 'design')) {
    n.body += gallery(files.filter((f) => f.startsWith(`docs/design/${n.topic}/`)), { pics: shots, picDir: DIRS.shots, srcDir: DIRS.src, real: (f) => f, web: (f) => `${GH}/blob/main/${encodeURI(f)}` });
    const pt = prTimeline(areaPrs.get(`design:${n.topic}`) || []); if (pt) n.body += `\n\n${pt}`;
  }
  /* main 에 없는 시안 — 머지되지 않은 브랜치에만 있는 파일(drafts.mjs 가 꺼내 둔다). */
  for (const [topic, list] of group(drafts.filter((x) => !has(x.path)), (x) => x.topic)) {
    const real = (f) => path.join(data, 'drafts', f); const branch = list[0].branch; const name = `초안 ${topic}`; const folder = `${DIRS.wip}/시안 초안`; const id = `draft:${topic}`;
    const text = (f) => { try { return cleanRaw(fs.readFileSync(real(f), 'utf8')); } catch { problems.push(`시안 초안을 읽지 못했습니다: ${f}`); return ''; } };
    const md = list.map((x) => x.path).filter((f) => /\.md$/i.test(f)); const main = md.find((f) => f === `docs/design/${topic}/README.md`) || (md.length === 1 ? md[0] : ''); const fm = { tags: ['the-dvc', '시안', '반영-전'], 원본: main || list[0].path, 브랜치: branch };
    const others = md.filter((f) => f !== main).map((f) => { const label = f.slice('docs/design/'.length).replace(/\.md$/i, '').replace(/\//g, ' '); const t = text(f); return add({ id: `draftdoc:${f}`, name: `초안 ${label}`, folder, fm: { ...fm, 원본: f, 제목: docTitle(f, t) }, kind: 'draftdoc', title: docTitle(f, t), topic, body: `${ref(id, `◂ ${name}`)}\n\n${fixRel(guardMarkdown(t), f)}`, mention: t }); });
    const t = main ? text(main) : ''; const ps = prs.filter((p) => list.some((x) => x.branch === p.branch)).map((p) => `${ref(`pr:${p.number}`, `#${p.number}`)}(${{ merged: '반영됨', open: '열림' }[p.state] || '닫힘'})`);
    add({ id, name, folder, fm: { ...fm, 제목: main ? docTitle(main, t) : topic }, kind: 'draft', title: main ? docTitle(main, t) : topic, topic, mention: t,
      body: `> [!info] 아직 main 에 들어가지 않은 시안\n> 브랜치 ${[...new Set(list.map((x) => x.branch))].map((b) => `\`${b}\``).join(' · ')} · PR ${ps.slice(-5).join(' · ') || '없음'}${docId.has(`docs/design/${topic}/README.md`) ? ` · main 에 있는 것은 ${ref(`design:${topic}`)}` : ''}\n\n${fixRel(guardMarkdown(t), main || list[0].path)}${others.length ? `\n\n## 딸린 문서 ${others.length}개\n\n${others.map((x) => `- ${ref(x)}`).join('\n')}` : ''}${gallery(list.map((x) => x.path), { pics: draftShots, picDir: DIRS.draft, srcDir: DIRS.draft, real, web: (f) => `${GH}/blob/${encodeURI(draftAt.get(f))}/${encodeURI(f)}` })}` });
  }
  /* claude.ai 에서 만든 시안의 목록 — 어느 문서에 그 주소가 적혀 있는지 함께 찾는다. */
  const cloud = maybe('cloud-designs.json'); const ART = /claude\.ai\/(?:code\/)?(?:public\/)?artifacts?\/([\w-]{6,80})/g; const cited = new Map();
  if (cloud?.list?.length) for (const [id, t] of [...mdFiles.filter((f) => docId.has(f)).map((f) => [docId.get(f), read(f)]), ...[...notes.values()].filter((n) => ['draft', 'draftdoc'].includes(n.kind)).map((n) => [n.id, n.mention])]) for (const m of t.matchAll(ART)) { if (!cited.has(m[1])) cited.set(m[1], new Set()); cited.get(m[1]).add(id); }
  const citedIn = (x) => { const l = [...new Set([...(cited.get([...x.url.matchAll(ART)][0]?.[1]) || []), ...(x.docs || []).filter((f) => docId.has(f)).map((f) => docId.get(f))])];   /* docs = 주소가 바뀌어 저절로 찾지 못하는 것을 손으로 적은 자리 */ return `${l.slice(0, 6).map((x) => ref(x)).join(' · ')}${l.length > 6 ? ` 외 ${l.length - 6}` : ''}`; };

  /* ── 릴리스 ── */
  releases.forEach((r, k) => {
    const ps = relPrs.get(r.version) || []; const areas = new Set(ps.flatMap((n) => prFiles(n).map((f) => areaOf(f.p)))); const ks = [...toolInfo].filter(([, i]) => i.rels.includes(r.version)).map(([x]) => x);
    const next = releases[k - 1]; const prev = releases[k + 1];
    add({ id: `rel:${r.version}`, name: `v${r.version} ${noteName(r.title, 60)}`, folder: `${DIRS.rel}/${r.date.slice(0, 7)}`, kind: 'rel', title: r.title, mention: r.notes.join('\n'), skipKinds: ['PR'],
      fm: { tags: ['the-dvc', '릴리스'], 버전: r.version, 날짜: r.date, 제목: r.title },
      body: [`**${escapeText(r.title).replace(/\*\*/g, '')}**`, r.notes.map((x) => `- ${escapeText(x).replace(/\n+/g, '\n  ')}`).join('\n'),
        [ps.length ? `- PR: ${ps.map((n) => ref(`pr:${n}`)).join(' · ')}` : '', ks.length ? `- 이름이 나온 기능: ${ks.map((x) => ref(`tool:${x}`)).join(' · ')}` : '',
          areas.size > 1 || (areas.size === 1 && ![...areas][0] === false) ? `- 바뀐 곳: ${[...areas].filter(Boolean).sort().map((a) => ref(a)).join(' · ')}` : '',
          `- 그날의 일지: ${ref(`day:${r.date}`)}`, prev ? `- 앞 버전: ${ref(`rel:${prev.version}`, `v${prev.version}`)}` : '', next ? `- 다음 버전: ${ref(`rel:${next.version}`, `v${next.version}`)}` : ''].filter(Boolean).join('\n')].filter(Boolean).join('\n\n') });
  });

  /* ── PR ── */
  const commitText = (c, lv = '###') => `${lv} ${escapeText(c.subject)}\n\n\`${c.hash.slice(0, 8)}\` · ${kstMin(c.at)}\n${c.body ? `\n${guardMarkdown(c.body)}\n` : ''}`;
  // 줄마다 본다 — 여러 줄을 한 정규식으로 걷어 내면 빈 줄 수천 개짜리 본문 하나에 몇 분이 걸린다(실측: 빈 줄 8,000개에 89초).
  const FOOT = /^\s*(?:🤖 )?_?Generated (?:with|by) \[Claude Code\]\([^)]{0,300}\)_?\s*$|^https:\/\/claude\.ai\/code\/session_\w+\s*$/;
  const stripFoot = (b) => { const l = cleanRaw(b).split('\n').filter((x) => x.length > 400 || !FOOT.test(x)); while (l.length && /^\s*(?:-{3,})?\s*$/.test(l[l.length - 1].slice(0, 400)) && l[l.length - 1].length <= 400) l.pop(); return l.join('\n'); };
  for (const p of prs) {
    const fl = prFiles(p.number); const by = group(fl, (f) => areaOf(f.p) || `:${f.p.split('/').slice(0, f.p.startsWith('server/test/') ? 2 : 1).join('/')}`); const cs = (prCommits.get(p.number) || []).filter((c) => !/^Merge (branch|remote|pull)/.test(c.subject)).sort((a, b) => a.at.localeCompare(b.at));
    const S = { A: '새로', M: '고침', D: '지움' }; const body = p.own === false ? '' : stripFoot(p.body);
    const when = p.mergedAt || p.closedAt || p.createdAt;
    add({ id: `pr:${p.number}`, name: `PR ${p.number} ${noteName(p.title, 55)}`, folder: `${DIRS.pr}/${kstDay(when).slice(0, 7)}`, kind: 'pr', title: p.title, mention: `${p.title}\n${body}\n${cs.map((c) => `${c.subject}\n${c.body}`).join('\n')}`, skipKinds: ['릴리스'],
      fm: { tags: ['the-dvc', 'PR'], 번호: p.number, 상태: p.state === 'merged' ? '반영됨' : p.state === 'open' ? '열림' : '닫힘(반영 안 됨)', 연날: kstMin(p.createdAt), 반영한날: p.mergedAt ? kstMin(p.mergedAt) : '', 바뀐파일: fl.length, 커밋: cs.length },
      body: [`[GitHub 에서 보기](${GH}/pull/${p.number}) · 브랜치 \`${p.branch}\`${(prRels.get(p.number) || []).length ? ` · 릴리스 ${prRels.get(p.number).map((v) => ref(`rel:${v}`, `v${v}`)).join(' · ')}` : ''} · 일지 ${ref(`day:${kstDay(when)}`)}`,
        body ? fixRel(guardMarkdown(body), 'README.md') : p.own === false ? '(저장소 밖의 사람이 연 PR 이라 본문을 옮기지 않았습니다 — 위 링크에서 보세요)' : '(본문을 적지 않은 PR 입니다)',
        cs.length ? `## 커밋 ${num(cs.length)}개\n\n${cs.map((c) => commitText(c)).join('\n')}` : '',
        fl.length ? `## 바뀐 파일 ${num(fl.length)}개\n\n${[...by].map(([a, l]) => `- ${a.startsWith(':') ? `\`${a.slice(1)}\`` : ref(a)}: ${l.slice(0, 80).map((f) => `\`${path.posix.basename(f.p)}\`${f.s === 'M' ? '' : `(${S[f.s] || f.s})`}`).join(' · ')}${l.length > 80 ? ` · 외 ${num(l.length - 80)}개` : ''}`).join('\n')}` : ''].filter(Boolean).join('\n\n') });
  }

  /* ── 개발 일지(하루에 하나 · KST) ── */
  const days = new Set([...releases.map((r) => r.date), ...prs.map((p) => kstDay(p.mergedAt || p.closedAt || p.createdAt)), ...commits.map((c) => kstDay(c.at))]);
  const relBy = group(releases, (r) => r.date); const prBy = group(prs, (p) => kstDay(p.mergedAt || p.closedAt || p.createdAt)); const cBy = group(commits, (c) => kstDay(c.at)); const dBy = group(direct.filter((c) => c.parents.length < 2), (c) => kstDay(c.at));
  const dayList = [...days].sort();
  dayList.forEach((d, k) => {
    const rs = relBy.get(d) || []; const ps = (prBy.get(d) || []).sort((a, b) => a.number - b.number); const ds = dBy.get(d) || [];
    add({ id: `day:${d}`, name: `개발 일지 ${d}`, folder: `${DIRS.day}/${d.slice(0, 7)}`, kind: 'day', title: d, fm: { tags: ['the-dvc', '일지'], 날짜: d, 릴리스: rs.length, PR: ps.length, 커밋: (cBy.get(d) || []).length },
      body: [`${dayList[k - 1] ? `${ref(`day:${dayList[k - 1]}`, `◂ ${dayList[k - 1]}`)} · ` : ''}${ref(`month:${d.slice(0, 7)}`)}${dayList[k + 1] ? ` · ${ref(`day:${dayList[k + 1]}`, `${dayList[k + 1]} ▸`)}` : ''}`,
        `릴리스 ${rs.length}건 · PR ${ps.length}건 · 커밋 ${num((cBy.get(d) || []).length)}개`,
        rs.length ? `## 릴리스\n\n${rs.map((r) => `### ${ref(`rel:${r.version}`, `v${r.version}`)} ${escapeText(r.title)}\n\n${r.notes.map((x) => `- ${escapeText(x).replace(/\n+/g, '\n  ')}`).join('\n')}`).join('\n\n')}` : '',
        ps.length ? `## PR\n\n${ps.map((p) => `- ${ref(`pr:${p.number}`, `#${p.number}`)} ${escapeText(p.title)}${p.state === 'merged' ? '' : ` (${p.state === 'open' ? '열림' : '닫힘'})`}`).join('\n')}` : '',
        ds.length ? `## PR 없이 올린 커밋 ${num(ds.length)}개\n\n${ds.sort((a, b) => a.at.localeCompare(b.at)).map((c) => commitText(c)).join('\n')}` : ''].filter(Boolean).join('\n\n') });
  });
  for (const m of [...new Set(dayList.map((d) => d.slice(0, 7)))]) {
    const rs = releases.filter((r) => r.date.startsWith(m)); const ds = dayList.filter((d) => d.startsWith(m));
    add({ id: `month:${m}`, name: `개발 연표 ${m}`, folder: DIRS.day, kind: 'month', title: m, fm: { tags: ['the-dvc', '연표'], 달: m, 릴리스: rs.length },
      body: `릴리스 ${num(rs.length)}건 · PR ${num(prs.filter((p) => kstDay(p.mergedAt || p.closedAt || p.createdAt).startsWith(m)).length)}건 · 커밋 ${num(commits.filter((c) => kstDay(c.at).startsWith(m)).length)}개\n\n## 날짜별\n\n${ds.map((d) => `- ${ref(`day:${d}`, d)} — 릴리스 ${(relBy.get(d) || []).length} · PR ${(prBy.get(d) || []).length} · 커밋 ${(cBy.get(d) || []).length}`).join('\n')}\n\n## 릴리스\n\n| 날짜 | 버전 | 제목 |\n|---|---|---|\n${rs.map((r) => `| ${r.date} | ${ref(`rel:${r.version}`, `v${r.version}`)} | ${cell(escapeText(r.title))} |`).join('\n')}` });
  }

  /* ── 해설 노트(docs/obsidian — 사람이 읽는 글) ── */
  const guides = files.filter((f) => /^docs\/obsidian\/.+\.md$/.test(f)); const evidenceNow = {};
  for (const f of guides) add({ id: `guide:${path.posix.basename(f, '.md').normalize('NFC')}`, name: path.posix.basename(f, '.md').normalize('NFC'), folder: f.includes('/01-') ? DIRS.guide : DIRS.flow, kind: f.includes('/01-') ? 'guide' : 'flow', file: f });
  const PH = { 모듈: (v) => `mod:${v}`, 기능: (v) => `tool:${v}`, 시안: (v) => `design:${v}`, 규칙: (v) => docId.get(`docs/rules/${v}.md`), 문서: (v) => docId.get(has(v) ? v : `docs/${v}`), 버전: (v) => `rel:${v}`, PR: (v) => `pr:${v}` };
  for (const n of [...notes.values()].filter((x) => x.file)) {
    const { fm, body } = parseFrontmatter(cleanRaw(read(n.file))); const ev = Array.isArray(fm.근거) ? fm.근거 : [];
    for (const e of ev) if (!has(e)) problems.push(`${n.file}: 근거 파일이 없습니다 — ${e}`);
    evidenceNow[n.file] = Object.fromEntries(ev.filter(has).map((e) => [e, sha(read(e))]));
    const old = evidence[n.file] || {}; const moved = ev.filter((e) => old[e] && (!has(e) || old[e] !== sha(read(e))));
    let t = guardMarkdown(body.replace(/\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (all, a, h, l) => { const id = `guide:${a.trim().normalize('NFC')}`; if (!notes.has(id)) { problems.push(`${n.file}: 없는 해설 노트 링크 — ${a}`); return a; } return ref(id, l || ''); }));
    t = t.replace(/\{\{(모듈|기능|시안|규칙|문서|버전|PR|소스):([^}]+)\}\}/g, (all, k, v0) => {
      const v = v0.trim(); if (k === '소스') { const [p, line] = v.split(/:(?=\d+$)/); if (!has(p)) { problems.push(`${n.file}: 없는 소스 — ${v}`); return `\`${v}\``; } return srcLink(p, line); }
      const id = PH[k](v); if (!id || !notes.has(id)) { problems.push(`${n.file}: 없는 대상 — ${all}`); return `\`${v}\``; } return ref(id);
    });
    if (/\{\{[^}]*\}\}/.test(t.replace(/`[^`]*`/g, ''))) problems.push(`${n.file}: 알 수 없는 자리표시 — ${/\{\{[^}]*\}\}/.exec(t)[0]}`);
    const warn = moved.length ? `> [!warning] 이 글을 쓴 뒤 근거 파일 ${moved.length}개가 바뀌었습니다\n> 내용이 지금 코드와 다를 수 있습니다: ${moved.map((e) => (has(e) ? srcLink(e) : `${e}(없어짐)`)).join(' · ')}\n\n` : '';
    n.fm = { ...fm, tags: Array.isArray(fm.tags) ? fm.tags : ['the-dvc'], 원본: n.file }; n.title = n.name; n.mention = '';
    n.body = t.replace(/^\s*(# .*\n)/, `$1\n${warn}`);
  }

  /* ── 목록 · 시작 ── */
  const all = [...notes.values()]; const of = (...k) => all.filter((n) => k.includes(n.kind)); const byName = (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true });
  const idx = (id, name, title, body) => add({ id: `index:${id}`, name, folder: DIRS.top, kind: 'index', title, fm: { tags: ['the-dvc', '목록'] }, body });
  const toolRow = (t) => `| ${ref(`tool:${t.k}`)} | \`#/tools/${t.k}\` | ${t.adminOnly ? '관리자' : '조회 가능'} | ${cell(escapeText(firstPart(t.desc, 140)))} |`;
  idx('tool', 'DVC 기능 목록', '기능 목록', `특수 기능 ${tools.length}개입니다. 한 기능이 여러 분류에 들어갈 수 있습니다.\n\n${[...preset.map((c) => [`${c.icon} ${c.label}`, tools.filter((t) => c.tools.includes(t.k))]), ['그 밖', tools.filter((t) => !cats.has(t.k))]].filter(([, l]) => l.length).map(([h, l]) => `## ${h}\n\n| 기능 | 주소 | 권한 | 하는 일 |\n|---|---|---|---|\n${l.map(toolRow).join('\n')}`).join('\n\n')}`);
  idx('mod', 'DVC 모듈 목록', '서버 모듈 목록', `서버 폴더 ${of('mod').length}개입니다.\n\n| 모듈 | 파일 | 줄 | 시험 파일 | 하는 일 |\n|---|---:|---:|---:|---|\n${of('mod').sort(byName).map((n) => { const dir = n.id.slice(4); const f = modFiles.get(dir); const a = f.find((x) => /\/index\.js$/.test(x)) || f.find((x) => headComment(read(x))) || f[0]; return `| ${ref(n.id)} | ${n.fm.파일} | ${num(n.fm.줄)} | ${n.fm.시험파일} | ${cell(escapeText(firstPart(headComment(read(a)), 130)))} |`; }).join('\n')}`);
  idx('web', 'DVC 웹 목록', '웹 화면 목록', `웹 소스 묶음 ${of('web').length}개입니다. 화면 하나를 찾을 때는 ${ref('index:tool')} 이 빠릅니다.\n\n| 묶음 | 파일 | 시험 파일 |\n|---|---:|---:|\n${of('web').sort(byName).map((n) => `| ${ref(n.id)} | ${n.fm.파일} | ${n.fm.시험파일} |`).join('\n')}`);
  idx('design', 'DVC 시안 목록', '설계와 시안 목록', `설계 문서 ${of('design').length}개입니다.\n\n| 시안 | 제목 | 그림 |\n|---|---|---:|\n${of('design').sort(byName).map((n) => `| ${[n, ...of('designdoc').filter((x) => x.topic === n.topic)].map((x) => ref(x.id)).join(' · ')} | ${cell(escapeText(n.title))} | ${files.filter((f) => f.startsWith(`docs/design/${n.topic}/`) && /\.html$/.test(f)).length} |`).join('\n')}${of('draft').length ? `\n\n## 아직 main 에 없는 시안 ${of('draft').length}개\n\n${of('draft').sort(byName).map((n) => `- ${ref(n.id)} — ${escapeText(n.title)}`).join('\n')}` : ''}${cloud?.list?.length ? `\n\nclaude.ai 에서 만든 시안의 주소는 ${ref('index:cloud')} 에 있습니다.` : ''}`);
  if (cloud?.list?.length) idx('cloud', 'DVC 클로드 시안 목록', '클로드 시안 목록', `claude.ai 에서 만든 시안과 문서 ${cloud.list.length}건의 주소입니다(${cloud.at} 에 받은 목록 — 저절로 갱신되지 않습니다). 주소는 만든 계정으로 로그인해야 열립니다.\n\n마지막 칸이 비어 있으면 저장소의 문서와 아직 합쳐지지 않은 시안 어디에도 그 주소가 적혀 있지 않다는 뜻입니다. 내용이 다른 이름으로 들어갔을 수는 있습니다.\n\n| 마지막으로 고친 날 | 제목 | 종류 | 주소가 적힌 문서 |\n|---|---|---|---|\n${cloud.list.map((x) => `| ${x.date} | [${cell(escapeText(x.title))}](${x.url}) | ${cell(escapeText(x.type || '페이지'))} | ${citedIn(x)} |`).join('\n')}`);
  const docIdx = (id, name, kind, intro) => idx(id, name, name, `${intro}\n\n| 노트 | 제목 | 나눈 수 |\n|---|---|---:|\n${of(kind).sort(byName).map((n) => `| ${ref(n.id)} | ${cell(escapeText(n.title))} | ${all.filter((x) => x.id.startsWith(`${n.id}#`)).length || ''} |`).join('\n')}`);
  docIdx('rule', 'DVC 규칙 목록', 'rule', '영역마다 되돌리면 안 되는 것과 그 까닭입니다. 모듈 하나에만 해당하는 규칙은 그 모듈 노트의 ‘되돌리면 안 되는 것’ 에 있습니다.');
  docIdx('audit', 'DVC 점검 기록 목록', 'audit', '보안 · 성능 · 버그 점검 보고서와 회차별 기록입니다. 기록은 그 날짜의 상태이고, 남은 것이 뒤에 고쳐졌을 수 있습니다.');
  docIdx('ops', 'DVC 운영 문서 목록', 'ops', `설치 · 운영 · 기능별 상세 문서입니다. 서버 · 웹이 아닌 소스는 ${of('code').sort(byName).map((n) => ref(n.id)).join(' · ')} 에 있습니다.`);
  docIdx('refs', 'DVC 레퍼런스 목록', 'refs', `환경변수 · 설정 파일 · 공통 모듈처럼 찾아보는 문서입니다. API 전체는 ${ref('doc:docs/API.md')} 에 있습니다.`);
  const months = of('month').sort(byName).reverse();
  idx('rel', 'DVC 릴리스 목록', '릴리스 목록', `릴리스 ${num(releases.length)}건(${releases[releases.length - 1].date} ~ ${releases[0].date})입니다.\n\n${months.map((n) => `## ${ref(n.id, n.title)}\n\n${releases.filter((r) => r.date.startsWith(n.title)).map((r) => `- ${r.date} ${ref(`rel:${r.version}`, `v${r.version}`)} ${escapeText(r.title)}`).join('\n')}`).join('\n\n')}`);
  idx('pr', 'DVC PR 목록', 'PR 목록', `PR ${num(prs.length)}건입니다.\n\n${[...group([...prs].reverse(), (p) => kstDay(p.mergedAt || p.closedAt || p.createdAt).slice(0, 7))].sort((a, b) => b[0].localeCompare(a[0])).map(([m, l]) => `## ${m}\n\n${l.map((p) => `- ${ref(`pr:${p.number}`, `#${p.number}`)} ${escapeText(p.title)}`).join('\n')}`).join('\n\n')}`);
  idx('day', 'DVC 개발 일지 목록', '개발 일지 목록', `날짜 ${num(dayList.length)}일입니다.\n\n${months.map((n) => `## ${ref(n.id)}\n\n${dayList.filter((d) => d.startsWith(n.title)).reverse().map((d) => ref(`day:${d}`, d.slice(5))).join(' · ')}`).join('\n\n')}`);
  /* main 에 들어가지 않은 것 — 열린 PR 과 브랜치. 커밋은 main 에 없어도 내용은 다른 PR 로 들어갔을 수 있어 그 사실을 적는다. */
  const branches = loadBranches(data); const openPrs = prs.filter((p) => p.state === 'open').reverse();
  add({ id: 'wip', name: 'DVC 반영 전 작업', folder: DIRS.wip, kind: 'index', title: '반영 전 작업', fm: { tags: ['the-dvc', '목록'], 열린PR: openPrs.length, 브랜치: branches.length }, body: `아직 main 에 들어가지 않은 것입니다.\n\n## 열린 PR ${openPrs.length}건\n\n${openPrs.length ? `| PR | 만든 날 | 제목 | 브랜치 |\n|---|---|---|---|\n${openPrs.map((p) => `| ${ref(`pr:${p.number}`, `#${p.number}`)} | ${kstDay(p.createdAt)} | ${cell(escapeText(p.title))} | \`${p.branch}\` |`).join('\n')}` : '없습니다.'}\n\n## main 에 없는 커밋이 있는 브랜치 ${branches.length}개\n\n> [!note] 읽는 법\n> 커밋이 main 에 없다는 뜻입니다. 같은 내용이 다른 PR 로 이미 들어갔을 수 있으니, 이어서 쓰기 전에 그 브랜치의 PR 을 먼저 보세요.\n\n${branches.map((b) => { const ps = prs.filter((p) => p.branch === b.name).map((p) => `${ref(`pr:${p.number}`, `#${p.number}`)}(${{ merged: '반영됨', open: '열림' }[p.state] || '닫힘'})`); return `### ${escapeText(b.name)}\n\n- 마지막 커밋 ${kstMin(b.at)} · main 보다 앞선 커밋 ${num(b.ahead)} · 뒤처진 커밋 ${num(b.behind)}\n- PR: ${ps.slice(-20).join(' · ') || '없음'}${ps.length > 20 ? ` · 앞의 ${ps.length - 20}건은 줄임` : ''}\n- [GitHub 에서 main 과 비교](${GH}/compare/main...${encodeURI(b.name)})\n${b.commits.slice(0, 30).map((c) => `- \`${c.hash.slice(0, 8)}\` ${kstDay(c.at)} ${escapeText(c.subject)}`).join('\n')}${b.commits.length > 30 ? `\n- (커밋 ${b.commits.length - 30}개는 줄임)` : ''}`; }).join('\n\n') || '없습니다.'}` });

  const lines = (re) => files.filter((f) => re.test(f)).reduce((n, f) => n + read(f).split('\n').length, 0);
  const stats = { version, tools: tools.length, modules: of('mod').length, web: of('web').length, api: api.length, releases: releases.length, prs: prs.length, commits: commits.length, days: dayList.length, designs: of('design').length, tests: tests.length, testTitles: testTotal, exports: fnTotal, docs: mdFiles.length };
  idx('stat', 'DVC 숫자로 보기', '숫자로 보기', `이 노트를 만든 때의 저장소(v${version})를 센 값입니다.\n\n| 무엇 | 값 |\n|---|---:|\n${[['버전', `v${version}`], ['첫 커밋', kstMin(commits[commits.length - 1].at)], ['마지막 커밋', kstMin(commits[0].at)], ['릴리스', num(releases.length)], ['PR', num(prs.length)], ['커밋(main)', num(commits.length)], ['개발한 날', num(dayList.length)], ['특수 기능', num(tools.length)], ['API 엔드포인트', num(api.length)], ['서버 폴더', num(of('mod').length)], ['서버 코드 줄(시험 제외)', num(lines(/^server\/src\/.*\.js$/))], ['웹 코드 줄(시험 제외)', num(lines(/^web\/src\/(?!.*\.test\.).*\.(jsx?|css)$/))], ['시험 파일', num(tests.length)], ['이름을 읽은 시험', num(testTotal)], ['시험 코드 줄', num(tests.reduce((n, f) => n + read(f).split('\n').length, 0))], ['내보내는 함수 · 값', num(fnTotal)], ['설계 문서', num(of('design').length)], ['마크다운 문서', num(mdFiles.length)], ['환경변수', num(new Set([...envRows.values()].flat().map((e) => e[0])).size)]].map(([a, b]) => `| ${a} | ${b} |`).join('\n')}\n\n## 달마다\n\n| 달 | 릴리스 | PR | 커밋 |\n|---|---:|---:|---:|\n${months.map((n) => `| ${ref(n.id, n.title)} | ${releases.filter((r) => r.date.startsWith(n.title)).length} | ${prs.filter((p) => kstDay(p.mergedAt || p.closedAt || p.createdAt).startsWith(n.title)).length} | ${commits.filter((c) => kstDay(c.at).startsWith(n.title)).length} |`).join('\n')}`);
  const guideList = (k) => of(k).sort(byName).map((n) => `- ${ref(n.id)}`).join('\n');
  add({ id: 'home', name: 'the DVC 시작하기', folder: DIRS.top, kind: 'home', title: 'the DVC', fm: { tags: ['the-dvc', '시작'], 버전: version, 마지막커밋: kstMin(commits[0].at) }, body: `전 세계에 흩어진 vCenter · 서버 · 스토리지 · 네트워크를 한 화면에서 보고 다루는 포탈(VMware Global Monitoring Portal)의 개발 기록입니다. 저장소 [noainred/The.DVC](${GH}) 의 v${version} 에서 만들었습니다.\n\n## 처음 읽는 순서\n\n${guideList('guide')}\n- ${ref('index:stat')}\n\n## 데이터가 흐르는 길\n\n${guideList('flow')}\n\n## 찾아보기\n\n| 목록 | 무엇이 있나 |\n|---|---|\n| ${ref('index:tool')} | 특수 기능 ${tools.length}개 — 화면 · API · 모듈 · 바뀐 기록 |\n| ${ref('index:mod')} | 서버 폴더 ${of('mod').length}개 — 하는 일 · 되돌리면 안 되는 것 · 함수 · 시험 |\n| ${ref('index:web')} | 웹 소스 묶음 ${of('web').length}개 |\n| ${ref('doc:docs/API.md')} | API ${num(api.length)}개 |\n| ${ref('index:design')} | 설계 ${of('design').length}개와 화면 그림 |\n| ${ref('index:rule')} | 영역별 규칙과 그 까닭 |\n| ${ref('index:audit')} | 보안 · 성능 · 버그 점검 기록 |\n| ${ref('index:ops')} | 설치 · 운영 문서 |\n| ${ref('index:refs')} | 환경변수 · 설정 파일 · 공통 모듈 |\n| ${ref('index:rel')} | 릴리스 ${num(releases.length)}건 |\n| ${ref('index:pr')} | PR ${num(prs.length)}건 — 왜 그렇게 고쳤나 |\n| ${ref('index:day')} | 날짜별 개발 일지 ${dayList.length}일 |\n| ${ref('wip')} | 열린 PR ${openPrs.length}건 · main 에 없는 브랜치 ${branches.length}개 |${extras.map((x) => `\n| [[${x.name}]] | ${x.about} |`).join('')}\n\n## 최근 릴리스\n\n${releases.slice(0, 10).map((r) => `- ${r.date} ${ref(`rel:${r.version}`, `v${r.version}`)} ${escapeText(r.title)}`).join('\n')}\n\n> [!info] 이 노트를 고칠 때\n> 이 폴더의 노트는 저장소에서 자동으로 만든 것입니다. 하루 한 번 새 내용으로 갱신됩니다. **직접 고친 노트는 덮어쓰지 않습니다** — 대신 그 노트는 갱신도 멈추고, ${ref('update')} 에 이름이 남습니다. 다시 갱신을 받으려면 그 노트를 지우세요(다음 갱신 때 새로 만듭니다). 직접 만든 노트는 건드리지 않습니다.\n\n> [!tip] 그래프가 복잡하면\n> 그래프 보기의 검색 칸에 \`path:"the DVC" -path:"12 릴리스" -path:"13 PR" -path:"14 개발" -path:"함수" -path:"시험"\` 을 넣으면 기능 · 모듈 · 설계만 남습니다.` });
  add({ id: 'update', name: 'DVC 갱신 기록', folder: DIRS.top, kind: 'update', title: '갱신 기록', fm: { tags: ['the-dvc'] }, body: '' });

  /* ── 이름 확정 · 링크 풀기 ── */
  const used = new Map();
  for (const n of notes.values()) { const base = noteName(n.name, 90); n.name = base; for (let i = 2; used.has(n.name.toLowerCase()); i += 1) n.name = `${base} (${i})`; if (n.name !== base) problems.push(`노트 이름이 겹쳐 번호를 붙였습니다: ${n.name} (${n.id})`); const k = n.name.toLowerCase(); used.set(k, n.id); }
  const out = new Map(); const broken = new Set();
  for (const n of notes.values()) {
    const got = n.mention ? mentions(n.mention, n.id) : new Map(); for (const k of n.skipKinds || []) got.delete(k);
    let text = `${n.body || ''}${linked(got)}`;
    if (!/^\s*# /.test(text)) text = `# ${n.kind === 'rel' ? `v${n.fm.버전} ${escapeText(n.title)}` : n.kind === 'pr' ? `PR ${n.fm.번호} ${escapeText(n.title)}` : n.name}\n\n${text}`;
    text = text.split('\n').map((line) => { const table = /^\s*\|/.test(line); return line.replace(REF_RE, (m, id, label) => { const t = notes.get(id); if (!t) { broken.add(`${n.id} → ${id}`); return label || id; } const l = label.replace(/[[\]|]/g, ' ').trim(); return `[[${t.name}${l && l !== t.name ? `${table ? '\\|' : '|'}${l}` : ''}]]`; }); }).join('\n');
    out.set(`${n.folder ? `${n.folder}/` : ''}${n.name}.md`, { id: n.id, text: `${frontmatter(n.fm)}${text.replace(/\n{3,}/g, '\n\n').trimEnd()}\n` });
  }
  for (const x of broken) problems.push(`없는 노트를 가리키는 링크: ${x}`);
  const missing = mdFiles.filter((f) => !docId.has(f) || !notes.has(docId.get(f)));
  for (const m of missing) problems.push(`노트로 옮기지 못한 문서: ${m}`);
  if (strict && problems.length) throw Object.assign(new Error(`어긋난 곳이 ${problems.length}곳 있습니다`), { problems });
  stats.notes = out.size; stats.noScreen = tools.filter((t) => !toolInfo.get(t.k).root).map((t) => t.k); stats.directCommits = direct.length;
  return { notes: out, assets, problems, stats, evidence: evidenceNow };
}
