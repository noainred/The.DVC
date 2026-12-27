/**
 * scripts/obsidian/sources.mjs — 옵시디언 노트의 재료를 저장소에서 읽는다(쓰기 없음 · 네트워크 없음).
 *
 * 손으로 적는 목록을 두지 않는다 — 기능은 `web/src/views/specialToolsList.js`, 모듈은 폴더, API 는 `docs/API.md`(생성물),
 * 릴리스는 `server/src/release-notes.json`, 커밋 · PR 은 update.sh 가 받아 둔 `data/` 에서 읽는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cleanRaw, commentAt, headComment } from './text.mjs';

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);

/** 저장소의 파일 목록(저장소 기준 경로, `/` 구분, 이름순). */
export function listFiles(root) {
  const out = [];
  const go = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) go(path.join(dir, e.name), r); else if (e.isFile()) out.push(r);
    }
  };
  go(root, '');
  return out.sort();
}

export const makeReader = (root) => {
  const cache = new Map();
  return (rel) => {
    if (!cache.has(rel)) cache.set(rel, fs.readFileSync(path.join(root, rel), 'utf8'));
    return cache.get(rel);
  };
};

/** 상대 경로 import 대상(저장소 기준 경로). */
export function importsOf(rel, src, has) {
  const out = new Set();
  for (const m of src.matchAll(/(?:import\s[^'"`;]*?from\s*|import\s*\(\s*|import\s*|export\s[^'"`;]*?from\s*)['"](\.[^'"]+)['"]/g)) {
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
    const hit = [base, `${base}.js`, `${base}.jsx`, `${base}/index.js`, `${base}/index.jsx`].find(has);
    if (hit) out.add(hit);
  }
  return out;
}

/** 내보내는 이름과 그 바로 위 주석. */
export function exportsOf(src) {
  const lines = cleanRaw(src).split('\n');
  const out = []; let last = null;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (/^(\/\*|\/\/)/.test(l)) { last = commentAt(lines, i); i = last.end - 1; continue; }
    const m = /^export\s+(default\s+)?(?:(async)\s+)?(function\*?|class|const|let)\s+([\w$]+)?\s*(.*)$/.exec(l);
    if (m) {
      const isFn = m[3].startsWith('function') || /^=\s*(async\s*)?(\([^)]*\)|[\w$]+)\s*=>/.test(m[5]);
      let sig = '';
      if (isFn) {
        let s = m[5].replace(/^=\s*(async\s*)?/, ''); let j = i;
        while (j < lines.length - 1 && j < i + 12 && count(s, '(') > count(s, ')')) { j += 1; s += ` ${lines[j].trim()}`; }
        sig = s.startsWith('(') ? balanced(s) : `(${(/^[\w$]+/.exec(s) || [''])[0]})`;
      }
      out.push({ name: m[4] || 'default', kind: m[3].startsWith('function') || isFn ? '함수' : m[3] === 'class' ? '클래스' : '값', sig: sig.replace(/\s+/g, ' ').slice(0, 220), doc: last && last.end === i ? last.text : '' });
    }
    if (l.trim()) last = null;
  }
  return out;
}
const count = (s, c) => s.split(c).length - 1;
function balanced(s) { let d = 0; for (let i = 0; i < s.length; i += 1) { if (s[i] === '(') d += 1; if (s[i] === ')') { d -= 1; if (!d) return s.slice(0, i + 1); } } return s; }

/** 시험 파일의 시험 이름들. */
export function testTitles(src) {
  const out = [];
  for (const m of cleanRaw(src).matchAll(/(?:^|[\s;{])(?:test|it)(?:\.\w+)?\(\s*(?:'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\])*)`)/g)) {
    out.push((m[1] ?? m[2] ?? m[3]).replace(/\\(['"`\\])/g, '$1').replace(/\s+/g, ' '));
  }
  return out;
}

/**
 * 기능 카탈로그 · 추천 분류. 두 파일은 데이터지만 코드라 불러오면 실행된다 — 날마다 도는 갱신은 저장소만 읽을 수 있는 별도 프로세스(tools-json.mjs)로
 * 뽑아 둔 것을 읽고, 손으로 돌릴 때(뽑아 둔 것이 없을 때)만 바로 불러온다.
 */
export async function loadTools(root, dumped = '') {
  if (dumped && fs.existsSync(dumped)) return JSON.parse(fs.readFileSync(dumped, 'utf8'));
  const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
  const { TOOLS } = await imp('web/src/views/specialToolsList.js');
  const { PRESET } = await imp('server/src/toolcats/catalog.js');
  if (!Array.isArray(TOOLS) || !TOOLS.length) throw new Error('specialToolsList.js 의 TOOLS 를 읽지 못했습니다');
  return { tools: TOOLS, preset: PRESET };
}

/** 기능 키 → 화면 파일. SpecialTools.jsx 의 `tool === 'k' && <Comp` 와 import 를 맞춘다. */
export function toolScreens(read, has) {
  const file = 'web/src/views/SpecialTools.jsx';
  const src = read(file);
  const comp = new Map();
  for (const m of src.matchAll(/(?:const\s+(\w+)\s*=\s*(?:React\.)?lazy\(\s*\(\)\s*=>\s*import\(\s*'([^']+)'\)|import\s+(\w+)(?:\s*,\s*\{[^}]*\})?\s+from\s+'([^']+)'|import\s+\{([^}]*)\}\s+from\s+'([^']+)')/g)) {
    const target = m[2] || m[4] || m[6];
    if (!target.startsWith('.')) continue;
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
    if (!has(rel)) continue;
    for (const n of (m[1] || m[3] || m[5] || '').split(',')) { const name = n.trim().split(/\s+as\s+/).pop(); if (name) comp.set(name, rel); }
  }
  const out = new Map();
  for (const m of src.matchAll(/tool === '([\w-]+)'(?:\s*\|\|\s*tool === '([\w-]+)')?\)?\s*&&\s*(?:\(\s*)?<(\w+)/g)) {
    for (const k of [m[1], m[2]]) if (k) out.set(k, comp.get(m[3]) || file);
  }
  return out;
}

/** docs/API.md 의 표 → 행 목록. 형식이 바뀌어 한 줄도 못 읽으면 던진다. */
export function loadApi(read) {
  const rows = []; let mount = '';
  for (const l of read('docs/API.md').split('\n')) {
    const h = /^## `(\/[^`]*)`/.exec(l); if (h) { mount = h[1]; continue; }
    if (/^## /.test(l)) { mount = ''; continue; }
    const m = mount && /^\| (GET|POST|PUT|PATCH|DELETE|ALL|USE) \| `([^`]+)` \| (.*) \| \[([^\]]+?):(\d+)\]/.exec(l);
    if (m) rows.push({ mount, method: m[1], path: m[2], gate: m[3], file: m[4], line: Number(m[5]) });
  }
  if (!rows.length) throw new Error('docs/API.md 에서 엔드포인트를 한 줄도 읽지 못했습니다(표 형식이 바뀌었는지 확인)');
  return rows;
}

/** 화면 코드가 부르는 포탈 API 경로(문자열 · 템플릿의 `${…}` 는 `:x`). */
export function apiCallsIn(src) {
  const out = new Set();
  for (const m of src.matchAll(/['"`](\/[a-z][\w-]*(?:\/(?:[\w.:-]|\$\{[^}]*\})+)*)/g)) out.add(m[1].replace(/\$\{[^}]*\}/g, ':x'));
  return out;
}

/** git log 결과(커밋) — update.sh 가 만든 구분자 형식. */
export function loadCommits(file) {
  return cleanSplit(fs.readFileSync(file, 'utf8')).map((r) => {
    const [hash, parents, at, subject, body = ''] = r.split('\x1f');
    return { hash, parents: parents.split(' ').filter(Boolean), at, subject, body: cleanRaw(body).split('\n').filter((l) => !/^(Co-Authored-By|Claude-Session|Signed-off-by):/i.test(l)).join('\n').trim() };
  });
}
/** 첫 부모 이력의 커밋마다 바뀐 파일. */
export function loadChanged(file) {
  const out = new Map();
  for (const r of cleanSplit(fs.readFileSync(file, 'utf8'))) {
    const [hash, ...ls] = r.split('\n');
    out.set(hash.trim(), ls.filter(Boolean).map((l) => { const [s, p] = l.split('\t'); return { s: s[0], p }; }).filter((x) => x.p));
  }
  return out;
}
const cleanSplit = (s) => s.split(/\x1e(?=[0-9a-f]{40})/).map((x) => x.replace(/^\x1e/, '')).filter((x) => /^[0-9a-f]{40}/.test(x));   // 커밋 글에 구분자가 섞여 있어도 커밋 번호 앞에서만 가른다

/** 릴리스 노트. 옛 항목(v1.2 ~ v1.46)에는 다른 릴리스가 통째로 끼어 있다 — 맨 바깥에 같은 버전이 있을 때만 뺀다. */
export function loadReleases(read) {
  const { notes } = JSON.parse(read('server/src/release-notes.json'));
  const top = new Set(notes.map((r) => r.version));
  return notes.map((r) => ({
    version: r.version, date: r.date, title: r.title || '',
    notes: r.notes.flatMap((x) => (typeof x === 'string' ? [x] : top.has(x.version) ? [] : [`(v${x.version} ${x.title}) ${(x.notes || []).filter((y) => typeof y === 'string').join(' ')}`])),
  }));
}

export { headComment };

/** main 에 들어가지 않은 브랜치와 그 커밋(없으면 빈 목록 — 두 파일은 update.sh 가 만든다). */
export function loadBranches(dataDir) {
  const text = (n) => { const p = path.join(dataDir, n); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
  const list = text('branches.txt').split('\n').filter(Boolean).map((l) => { const [name, at, ab = ''] = l.split('\x1f'); const [ahead, behind] = ab.split(' ').map(Number); return { name, at, ahead, behind, commits: [] }; });
  const by = new Map(list.map((b) => [b.name, b]));
  for (const rec of text('branch-commits.txt').split(/\x1e(?=[0-9a-f]{40})/)) {
    const [hash, from = '', at, subject = ''] = rec.replace(/\n$/, '').split('\x1f'); const b = by.get(from.replace(/^(?:refs\/remotes\/)?origin\//, ''));
    if (b && hash) b.commits.push({ hash, at, subject });
  }
  return list;
}
