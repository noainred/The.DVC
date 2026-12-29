/**
 * scripts/obsidian/notion-md.mjs — 옵시디언 노트의 글을 노션이 받는 조각으로 바꾼다(순수 함수만 — 네트워크 · 파일 없음).
 *
 * 노션의 마크다운(v2)은 CommonMark + GFM 표라 대부분 그대로 통한다(이스케이프한 글자도 풀어 읽는다 — 2026-12-27 시험 페이지로 확인). 다른 것만 바꾼다:
 *   `[[노트|글]]` → 노션 페이지 링크 · `![[그림]]` → 그림 블록 · `> [!info]` → 콜아웃 · 언어 없는 코드 상자 → text(그대로 두면 JavaScript 로 칠한다)
 *   · `<!-- 주석 -->` → 뺌(노션은 글자로 보인다) · 머리 정보 → 맨 위의 인용 한 줄 · 글 속의 파일 이름 → 인라인 코드(그대로 두면 웹 주소로 안다 — bareNames).
 *
 * 조각은 둘이다 — { md } 는 마크다운으로, { blocks } 는 블록으로 보낸다(그림 · 파일은 블록이어야 붙는다). 순서대로 붙이면 노트가 된다.
 */
import path from 'node:path';
import { outsideCode, parseFrontmatter } from './text.mjs';

const PICTURE = /\.(?:webp|png|jpe?g|gif|svg)$/i;
// 노션이 아는 이름만 넘긴다. 모르는 이름을 주면 JavaScript 로 칠한다.
const LANG = new Set('bash shell c css diff docker go graphql html java javascript json kotlin markdown mermaid php powershell python ruby rust scss sql swift toml typescript xml yaml text'.split(' '));
const ALIAS = { sh: 'bash', js: 'javascript', jsx: 'javascript', mjs: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', yml: 'yaml', md: 'markdown', jsonc: 'json', dockerfile: 'docker' };
const ICON = { info: 'ℹ️', note: '📝', tip: '💡', warning: '⚠️', caution: '⚠️', danger: '⛔', question: '❓', success: '✅', example: '📎' };
const FENCE = /^(\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?)(`{3,}|~{3,})(.*)$/;

/** 코드 상자(울타리)를 따라가며 줄마다 알려 준다 — 'open' 여는 줄 · 'in' 안 · 'end' 닫는 줄 · '' 밖. */
function fences() {
  let open = '';
  return (line) => {
    const m = FENCE.exec(line);
    if (open) { if (m && !m[1].trim() && m[2][0] === open[0] && m[2].length >= open.length && !m[3].trim()) { open = ''; return 'end'; } return 'in'; }
    if (m && !(m[2][0] === '`' && m[3].includes('`'))) { open = m[2]; return 'open'; }
    return '';
  };
}

/**
 * 한 줄을 조각으로 — { t: 'text' | 'code' | 'link', s } 의 목록. 주석은 뺀다. 먼저 시작한 것이 이긴다(주석 속의 백틱은 코드가 아니고, 코드 속의 `[[` 는 링크가 아니다).
 * 닫히지 않은 주석으로 끝나면 open 이 그 자리이고(아니면 -1) 그 앞까지만 준다. 한 번 훑으며 앞으로만 간다(아주 긴 줄에서도 선형).
 */
export function pieces(line) {
  const marks = [...line.matchAll(/`+|<!--|-->|\[\[|\]\]/g)].map((m) => ({ k: m[0][0] === '`' ? `\`${m[0].length}` : m[0], at: m.index, end: m.index + m[0].length })); const where = new Map(); marks.forEach((m, i) => { if (!where.has(m.k)) where.set(m.k, []); where.get(m.k).push(i); });
  const ptr = new Map(); const after = (k, i) => { const l = where.get(k); if (!l) return -1; let p = ptr.get(k) || 0; while (p < l.length && l[p] <= i) p += 1; ptr.set(k, p); return p < l.length ? l[p] : -1; };
  const out = []; let from = 0; let open = -1; const text = (to) => { if (to > from) out.push({ t: 'text', s: line.slice(from, to) }); };
  for (let i = 0; i < marks.length; i += 1) {
    const m = marks[i]; if (m.k === '-->' || m.k === ']]' || (line[m.at - 1] === '\\' && line[m.at - 2] !== '\\')) continue;   // 앞에 `\\` 가 있으면 글자다
    if (m.k === '<!--') { const j = after('-->', i); text(m.at); if (j < 0) { open = m.at; from = line.length; break; } from = marks[j].end; i = j; continue; }
    if (m.k === '[[') { let j = after(']]', i); if (j < 0 || marks[j].at - m.end > 600 || marks[j].at === m.end) continue; let end = marks[j].end; while (line[end] === ']') end += 1; text(m.at); out.push({ t: 'link', s: line.slice(m.end, end - 2) }); from = end; while (i + 1 < marks.length && marks[i + 1].at < end) i += 1; continue; }
    const j = after(m.k, i); if (j < 0) continue; text(m.at); out.push({ t: 'code', s: line.slice(m.at, marks[j].end) }); from = marks[j].end; i = j;
  }
  text(line.length); return { list: out, open };
}
const QUOTE = /^(?:> ?){1,9}/;
/** 줄마다 코드 상자의 어디인지(fences) — 인용(`>`) 안의 상자는 따로 따라간다. */
function codeLines(lines) {
  const outer = fences(); let inner = fences(); let open = false;
  return lines.map((l) => { if (l[0] === '>' && !open) return inner(l.replace(QUOTE, '')); inner = fences(); const at = outer(l); open = at === 'open' || at === 'in'; return at; });
}
/** 상자를 여는 줄 — 노션이 모르는 언어는 text 로. */
const openLine = (l) => { const q = l[0] === '>' ? QUOTE.exec(l)[0] : ''; const m = FENCE.exec(l.slice(q.length)); const w = m[3].trim().split(/[\s{]/)[0].toLowerCase(); const n = ALIAS[w] || w; return `${q}${m[1]}${m[2]}${LANG.has(n) ? n : 'text'}`; };
/**
 * 주석을 뺀다. 코드 상자 안의 것은 글자다. 여러 줄에 걸친 것은 마크다운의 규칙대로만 주석으로 본다 — 줄 앞에서 열었으면 처음 나오는 `-->` 까지, 글 가운데서 열었으면 그 문단(표는 그 줄) 안에서 닫혀야 한다.
 * 그렇게 닫히지 않으면 주석이 아니라 글자다. '`<!--` 를 쓴다' 고 적은 글 뒤의 문단들이 먼 데 있는 `-->`(그림 코드의 화살표)까지 사라지지 않게.
 */
function decomment(lines) {
  const mark = lines.map((l) => (l[0] === '>' ? QUOTE.exec(l)[0] : '')); const bare = lines.map((l, i) => l.slice(mark[i].length)); const code = codeLines(lines); const one = (i) => /^\s{0,20}(?:\||#{1,6}\s)/.test(bare[i]);
  const ends = []; let arrow = -1; let wall = Infinity; let edge = Infinity;            // 뒤쪽에서 가장 가까운 — 닫는 표시 · 문단의 끝 · 인용의 끝
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (i + 1 < lines.length && !mark[i + 1] !== !mark[i]) { wall = i + 1; if (mark[i]) edge = i + 1; }
    const ok = arrow >= 0 && !code[arrow]; ends[i] = { block: ok && (!mark[i] || arrow < edge), text: ok && arrow < wall && !one(i) };
    if (lines[i].includes('-->')) arrow = i; if (!bare[i].trim() || code[i] || one(i)) wall = i;
  }
  const out = []; let hide = false;
  lines.forEach((line, i) => {
    let l = line; if (hide) { const e = l.indexOf('-->'); if (e < 0) return; hide = false; l = mark[i] + l.slice(e + 3); } else if (code[i]) { out.push(l); return; }
    if (!l.includes('<!--')) { out.push(l); return; }
    const p = pieces(l); const head = p.list.map((x) => (x.t === 'link' ? `[[${x.s}]]` : x.s)).join('');
    if (p.open >= 0 && !ends[i][/^\s{0,3}$/.test(l.slice(mark[i].length, p.open)) ? 'block' : 'text']) out.push(head + l.slice(p.open).replace(/<!--/g, '\\<!--')); else { hide = p.open >= 0; out.push(head); }
  });
  return out;
}
/** 링크의 글 — 옵시디언은 글자 그대로 보이므로 마크다운이 되지 않게 막는다. */
const label = (s) => { const t = s.replace(/\\?([[\]~*_`<$|])/g, '\\$1'); let k = 0; while (t[t.length - 1 - k] === '\\') k += 1; return k % 2 ? `${t}\\` : t; };   // 끝의 역슬래시 하나는 닫는 괄호를 막는다

/**
 * 노트 한 장 → { segs, props, uses }.
 * @param {string} text 노트 원문(머리 정보 포함)
 * @param {object} o  title=페이지 제목 · page(이름) → 주소|'' · file(이름) → 상대 경로|''(볼트의 첨부)
 */
export function toNotion(text, { title = '', page = () => '', file = () => '' } = {}) {
  const { fm, body } = parseFrontmatter(text); const uses = new Set(); const segs = []; let buf = [];
  const flush = () => { const md = buf.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd(); if (md) segs.push({ md }); buf = []; };
  const attach = (rel, kind) => { uses.add(rel); flush(); segs.push({ media: [{ rel, kind }] }); };
  const target = (raw) => { const [t, ...l] = raw.replace(/\\\|/g, '|').split('|'); return { name: t.split('#')[0].trim(), label: l.join('|').trim() }; };
  const inline = (line, late) => {
    const { list } = pieces(line); let out = '';
    for (const x of list) {
      if (x.t !== 'link') { out += x.s; continue; }
      const { name, label: l } = target(x.s); const bang = out.endsWith('!') && !out.endsWith('\\!'); if (bang) out = out.slice(0, -1);
      const f = /\.[a-z0-9]{1,8}$/i.test(name) ? file(name) : '';
      if (f) { late.push([f, bang && PICTURE.test(f) ? 'image' : 'file']); if (!bang) out += `**${label(l || path.posix.basename(name))}**(아래 첨부)`; continue; }
      const url = name && page(name); const show = label(l || path.posix.basename(name) || x.s.replace(/^#+/, '')); out += url ? `[${show}](${url})` : show;
    }
    return out;
  };

  const info = Object.entries(fm).filter(([k, v]) => !['tags', '제목'].includes(k) && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k} ${(Array.isArray(v) ? v : [v]).map((x) => `\`${String(x).replace(/`/g, "'")}\``).join(' ')}`);
  if (info.length) buf.push(`> ${info.join(' · ')}`, '');

  const lines = decomment(body.split('\n')); const where = codeLines(lines); let first = true; let wait = [];   // wait = 표 안의 첨부(표가 끝난 뒤에 붙인다)
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i]; const at = where[i];
    if (wait.length && !/^\s*\|/.test(l)) { for (const [f, kind] of wait) attach(f, kind); wait = []; }
    if (at === 'open') { buf.push(openLine(l)); continue; }
    if (at) { buf.push(l); continue; }
    if (first && l.trim()) { first = false; const h = /^#\s+(.*)$/.exec(l); if (h && plain(h[1]) === plain(title)) continue; }   // 페이지 제목과 같은 첫 제목은 두 번 보인다
    // 콜아웃 — 이어지는 `>` 줄을 통째로 모아 안쪽을 다시 바꾼다.
    const k = /^>\s*\[!(\w+)\][+-]?\s*(.*)$/.exec(l);
    if (k) {
      const inner = []; while (i + 1 < lines.length && /^>/.test(lines[i + 1])) { i += 1; inner.push(lines[i].replace(/^> ?/, '').replace(/^((?:> ?){1,9})\[!(\w+)\][+-]? *(.*)$/, (m, q, kind, t) => `${q}**${t || kind}**`)); }   // 겹친 콜아웃은 인용으로
      const late = []; const inside = codeLines(inner); const deep = inner.map((x, j) => (inside[j] === 'open' ? openLine(x) : inside[j] ? x : inline(x, late))).join('\n').trim(); const head = inline(k[2], late).trim();
      buf.push('', `<callout icon="${ICON[k[1].toLowerCase()] || ICON.info}">`, head ? `**${pieces(head).list.map((x) => (x.t === 'text' ? x.s.replace(/\*\*/g, '') : x.s)).join('')}**` : deep.split('\n')[0], ...(head && deep ? ['', deep] : head ? [] : deep.split('\n').slice(1)), '</callout>', '');
      for (const [f, kind] of late) attach(f, kind); continue;
    }
    const late = []; const out = inline(l, late); if (out.trim() || !late.length) buf.push(out);
    if (/^\s*\|/.test(l)) wait.push(...late); else for (const [f, kind] of late) attach(f, kind);
  }
  for (const [f, kind] of wait) attach(f, kind); flush();
  return { segs: join(segs), fm, uses: [...uses] };
}

/**
 * 글 속의 파일 이름 · 코드의 이름을 인라인 코드로 적는다. 노션은 `CLAUDE.md` · `Date.now` 를 웹 주소로 알고 남의 사이트(http://CLAUDE.md)로 가는 링크를 건다 — 역슬래시나 문자 참조로 적어도 같다(2026-12-28 시험 페이지로 확인).
 * 링크 · 주소 · 태그 · 들여쓴 줄(코드일 수 있다)은 그대로 둔다. 굵게 · 취소선의 표시 바깥에 글자가 바로 붙은 것도 둔다(코드로 바꾸면 `**` · `~~` 가 글자로 보인다).
 * 끝자리는 노트에 실제로 나온 것 가운데 고른 것이다. 진짜 주소일 수 있는 것(.com · .org · .io · .kr …)은 링크가 맞으므로 넣지 않는다.
 */
const NAMES = 'md|sh|py|cc|zip|so|pl|ps1|now|name|at|id|host|target|health|read|check|total|by|map|new|live|open|global|events|to';
const SKIP = [/^(?:(?= {4}| {0,3}\t)[ \t]+(?![ \t]|[-*+] |\d{1,9}[.)] )| {0,3}<)[^\n]*/u, /\[(?:[^[\]\\\n]|\\.){0,1000}\]\((?:[^()\s]|\([^()\s]{0,200}\)){0,2000}(?:[ \t]{1,9}"[^"\n]{0,300}")?\)/u, /\]\((?:[^()\s]|\([^()\s]{0,200}\)){0,2000}(?:[ \t]{1,9}"[^"\n]{0,300}")?\)/u, /<[^<>\n]{1,500}>/u, /[a-z][a-z0-9+.-]{1,20}:\/\/[^\s<>]{1,2000}/u];   // 들여쓴 줄 · 태그로 시작한 줄 · 링크 · 글이 코드로 끊긴 링크의 뒤 · 태그 · 주소
const BARE = new RegExp(`${SKIP.map((r) => r.source).join('|')}|${/(?<![\w./@\\-])(?<![^\s\p{P}~][*~]{1,3})(?!_)((?:(?<!~)\\?~\/)?(?:\\_|[\w./-]){1,200}\.(?:NAMES))(?![\w/@\\-]|\.\w)(?![*~]{1,3}[^\s\p{P}~])/u.source.replace('NAMES', NAMES)}`, 'gimu');
const wrapNames = (md) => outsideCode(`\n${md}\n`, (s) => s.replace(BARE, (m, name, at) => (name && at && at + m.length < s.length ? `\`${name.replace(/\\([_~])/g, '$1')}\`` : m))).slice(1, -1);   // 코드에 바로 붙은 이름은 둔다(백틱이 겹친다)
/** 그 줄(표는 칸)만 보면 짝이 없는 백틱이 있는가 — 어디까지가 코드인지 확실하지 않다. */
const lone = (l) => (/^[\s>]*\|/.test(l) ? l.split(/(?<!\\)\|/) : [l]).some((c) => { let hit = false; outsideCode(`.${c}`, (x) => { hit ||= x.includes('`'); return x; }); return hit; });   // 앞의 점 = 칸의 맨 앞에 있는 ``` 를 코드 상자로 보지 않게
/** 링크의 주소를 따로 적은 줄(`[이름표]: 주소`). 이름표의 글을 바꾸면 링크가 끊기므로 이런 글은 통째로 둔다. */
const LABEL = /^ {0,3}\[[^[\]\n]{1,300}\]:[ \t]{1,9}\S{1,2000}(?:[ \t]{1,9}"[^"\n]{0,300}")?[ \t]{0,9}$/;
/** 문단마다 이름을 감싼다. 코드 상자는 건너뛰고, 짝 없는 백틱이 있는 문단은 그대로 둔다(다음 항목의 코드와 잘못 짝지어 코드 가운데에 백틱을 넣게 된다). */
function bareNames(md) {
  const lines = md.split('\n'); const code = codeLines(lines); if (lines.some((l, i) => !code[i] && LABEL.test(l))) return md; const out = []; let part = []; const put = () => { if (part.length) out.push(part.some(lone) ? part.join('\n') : wrapNames(part.join('\n'))); part = []; };
  lines.forEach((l, i) => { if (!code[i] && !/^(?:>[> \t]*|[ \t]*)$/.test(l)) part.push(l); else { put(); out.push(l); } }); put(); return out.join('\n');
}

/** 글자만 — 같은 글인지 견줄 때(꾸밈 · 링크 주소 · 띄어쓰기를 뺀다). */
export const plain = (s) => String(s).replace(/<\/?[a-z][^<>\n]{0,300}>/gi, '').replace(/\]\([^()\s]{0,2000}\)/g, ']').replace(/&(?:lt|gt|amp|quot);/g, '').replace(/[^\p{L}\p{N}]/gu, '');

/* ── 짧은 글과 그림이 번갈아 나오는 곳(시안 노트) — 요청 하나로 보내게 블록으로 바꿔 잇는다 ── */
const rich = (content, o = {}) => ({ type: 'text', text: { content: content.slice(0, 1900), ...(o.url ? { link: { url: o.url } } : {}) }, ...(o.bold ? { annotations: { bold: true } } : {}) });
/** 제목 · 한 줄 문단만 있는 글 → 블록. 표 · 목록 · 코드가 섞였으면 null(마크다운으로 보낸다). */
function simple(md) {
  const out = [];
  for (const l of md.split('\n')) {
    if (!l.trim()) continue;
    const h = /^(#{1,3}) (.*)$/.exec(l); const t = h ? h[2] : l;
    if (l.length > 1500 || /&[a-z#]|^\s*=+\s*$/i.test(l) || /[[\]]/.test(l.replace(/\[[^[\]*]{1,300}\]\(https?:\/\/[^()\s]{1,900}\)/g, '')) || /^\s*(?:[-*+>|#]|\d+[.)]|`{3}|~{3}|<|\$\$)|[<`\\$]|\*(?!\*)(?<!\*\*)|~~|(?:^|\W)_|https?:\/\/[^)\s]+(?![^(]*\))/.test(h ? t.replace(/^#/, '') : l.replace(/\]\(https?:\/\/[^()\s]+\)/g, ']'))) return null;
    const parts = []; let i = 0;
    for (const m of t.matchAll(/\[([^[\]]+)\]\((https?:\/\/[^()\s]+)\)|\*\*([^*]+)\*\*/g)) { if (m.index > i) parts.push(rich(t.slice(i, m.index))); parts.push(m[3] ? rich(m[3], { bold: true }) : rich(m[1], { url: m[2] })); i = m.index + m[0].length; }
    if (i < t.length) parts.push(rich(t.slice(i))); const type = h ? `heading_${h[1].length}` : 'paragraph'; out.push({ type, [type]: { rich_text: parts } });
  }
  return out;
}
function join(segs) {
  const out = []; const last = () => out[out.length - 1];
  for (let i = 0; i < segs.length; i += 1) {
    const s = segs[i]; const near = segs[i - 1]?.media || segs[i + 1]?.media; const list = s.media || (near && s.md.length < 3000 ? simple(s.md) : null);
    if (!list) { out.push({ md: bareNames(s.md) }); continue; }
    if (last()?.blocks && last().blocks.length + list.length <= 90) last().blocks.push(...list); else out.push({ blocks: [...list] });
  }
  return out;
}

/**
 * 긴 마크다운을 나눈다 — 이으면 원문이다(표를 가를 때 머리줄을 되풀이하고, 아래 항목이 많은 목록 항목을 가를 때 뒤 조각을 내어 쓰는 것만 다르다). 코드 상자 · 콜아웃 · 목록 항목의 가운데에서는 끊지 않는다.
 * 한 덩이가 상한보다 크면: 표는 줄에서, 코드 상자는 상자를 둘로, 그 밖에는 줄에서 끊는다.
 */
export function splitMd(md, { bytes = 60_000, lines = 700 } = {}) {
  const size = (s) => Buffer.byteLength(s); const fits = (s) => size(s) <= bytes && s.split('\n').length <= lines;
  if (fits(md)) return [md];
  const units = []; const step = fences(); let cur = []; let tag = false; const cut = () => { if (cur.length) { units.push(cur.join('\n')); cur = []; } };
  for (const l of md.split('\n')) {
    const at = step(l); if (at && at !== 'open') { cur.push(l); continue; }
    if (!at && /^<callout/.test(l)) { cut(); tag = true; }
    // 빈 줄 뒤에 들여쓰지 않은 줄이 오면 새 덩이다(들여썼으면 앞 목록 항목의 이어지는 글).
    if (!tag && cur.length && l.trim() && !/^\s/.test(l) && (!cur[cur.length - 1].trim() || /^#{1,6} /.test(l) || /^(?:[-*+]|\d+[.)]) /.test(l))) cut();
    cur.push(l); if (/^<\/callout>/.test(l)) { tag = false; cut(); }
  }
  cut();
  const small = units.flatMap((u) => (fits(u) ? [{ u }] : breakUnit(u, bytes, lines).map((x, i) => ({ u: x, cut: i > 0 }))));   // 한 덩이를 가른 조각끼리는 다시 합치지 않는다(되풀이한 머리줄이 표 가운데 끼인다)
  const out = []; let acc = []; let n = 0; let b = 0; const put = () => { if (acc.length) out.push(acc.join('\n')); acc = []; n = 0; b = 0; };
  for (const { u, cut: apart } of small) { const k = u.split('\n').length; const w = size(u) + 1; if (apart || b + w - 1 > bytes || n + k > lines) put(); acc.push(u); n += k; b += w; }
  put();
  return out.filter((x) => x.trim());
}
/** 상한보다 큰 덩이를 줄에서 끊는다. 표는 머리줄을 되풀이하고, 코드 상자 · 콜아웃 안에서 끊으면 닫고 다시 연다. */
function breakUnit(u, bytes, lines) {
  const ls = u.split('\n'); const lead = []; const trail = []; while (ls.length && !ls[0].trim()) lead.push(ls.shift()); while (ls.length && !ls[ls.length - 1].trim()) trail.push(ls.pop());
  const nested = breakItem(ls, bytes, lines); if (nested) { nested[0] = [...lead, nested[0]].join('\n'); nested[nested.length - 1] = [nested[nested.length - 1], ...trail].join('\n'); return nested; }
  const step = fences(); const size = (l) => Buffer.byteLength(l) + 1; const row = (l) => /^\s*\|/.test(l); const rule = (l) => /^\s*\|\s*:?-+/.test(l || '');
  let box = ''; let code = null; let head = null; let wide = 0;                            // 지금 안에 있는 콜아웃 · 코드 상자 · 표의 머리줄 둘(과 그 크기)
  const again = () => [...(box ? [box] : []), ...(head || []), ...(code ? [code.open] : [])]; const close = () => [...(code ? [code.end] : []), ...(box ? ['</callout>'] : [])];
  const out = []; let cur = [...lead]; let n = 0; let fresh = true; const all = ls.flatMap((x) => (row(x) ? [x] : chop(x, Math.max(500, bytes - 400))));
  all.forEach((l, i) => {
    if (code || !row(l)) { head = null; wide = 0; } const under = !code && !head && row(l) && rule(l) && row(all[i - 1] || ''); const top = !code && !head && row(l) && !under && rule(all[i + 1]);   // 표의 머리줄 · 그 아래 줄 · 첫 행은 떨어뜨리지 않는다(머리줄만 남은 조각이 생기고, 되풀이한 머리줄 탓에 조각이 줄지 않는다)
    if (!fresh && !under && (n + size(l) + (top ? size(all[i + 1]) + size(all[i + 2] || '') : 0) + 400 + wide > bytes || cur.length + (top ? 6 : 4) > lines)) { out.push([...cur, ...close()].join('\n')); cur = again(); n = cur.reduce((a, x) => a + size(x), 0); fresh = true; }
    const at = step(l); cur.push(l); n += size(l); fresh = false; if (under) { head = [all[i - 1], l]; wide = size(head[0]) + size(l); fresh = true; }
    if (at === 'open') { const m = FENCE.exec(l); const pad = m[1].replace(/\S/g, ' '); code = { open: `${pad}${m[2]}${m[3]}`, end: `${pad}${m[2]}` }; } else if (at === 'end') code = null;
    if (!at && /^<callout/.test(l)) box = l; else if (!at && /^<\/callout>/.test(l)) box = '';
  });
  out.push([...cur, ...trail].join('\n')); return out.map((x, i) => (i ? outdent(x) : x));
}
/** 들여쓴 글로 시작하는 조각을 첫 줄만큼 내어 쓴다 — 그대로 두면 코드 상자로 읽힌다. */
function outdent(s) { const l = s.split('\n'); const f = l.find((x) => x.trim()) || ''; const k = f.length - f.trimStart().length; return k ? l.map((x) => x.slice(Math.min(k, x.length - x.trimStart().length))).join('\n') : s; }
/** 아래 항목이 많은 목록 항목 — 바로 아래 항목(빈 줄 뒤의 글 · 코드 상자) 사이에서만 끊고, 뒤 조각은 그만큼 내어 쓴다(들여쓴 채 시작하면 코드 상자로 읽힌다). 그런 꼴이 아니면 null. */
function breakItem(ls, bytes, lines) {
  if (!/^(?:[-*+]|\d{1,9}[.)]) /.test(ls[0])) return null;
  const step = fences(); const at = ls.map((l) => step(l)); const pad = (l) => l.length - l.trimStart().length; let min = Infinity; ls.forEach((l, i) => { if (i && l.trim() && !['in', 'end'].includes(at[i])) min = Math.min(min, pad(l)); });
  if (min === Infinity || min < 1) return null;
  const parts = [[ls[0]]]; ls.slice(1).forEach((l, i) => { if (l.trim() && pad(l) === min && !['in', 'end'].includes(at[i + 1]) && (!ls[i].trim() || at[i + 1] || /^\s*(?:[-*+]|\d{1,9}[.)]) /.test(l))) parts.push([l]); else parts[parts.length - 1].push(l); }); if (parts.length < 2) return null;
  const size = (a) => a.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0); const out = []; let cur = parts[0]; let n = size(cur); let head = true;
  const cut = () => { if (!cur.length) return; const u = (head ? cur : cur.map((l) => (l.slice(0, min).trim() ? l : l.slice(min)))).join('\n'); head = false; if (Buffer.byteLength(u) > bytes || cur.length > lines) out.push(...breakUnit(u, bytes, lines)); else out.push(u); cur = []; n = 0; };
  for (const p of parts.slice(1)) { const k = size(p); if (n + k > bytes || cur.length + p.length > lines) cut(); cur = cur.concat(p); n += k; }
  cut(); return out;
}
/** 한 줄이 상한보다 길면(한 줄짜리 자료) 낱말에서 끊는다. 링크와 코드의 가운데에서는 끊지 않는다. */
const chop = (l, room) => {
  if (Buffer.byteLength(l) <= room) return [l]; const out = []; let cur = ''; let n = 0;
  const put = (x) => { const b = Buffer.byteLength(x); if (n && n + b > room) { out.push(cur); cur = ''; n = 0; } cur += x; n += b; };
  for (const [x] of l.matchAll(/\[(?:\\.|[^[\]\\\n]){0,600}\]\([^()\s]{1,600}\)|`[^`\n]{1,600}`|\s{1,200}|[^\s[`]{1,200}|[^]/gu)) { if (Buffer.byteLength(x) <= room) put(x); else for (const ch of x) put(ch); }
  return [...out, cur];
};

/** 노션이 받지 않은 글 — 잃지 않게 코드 상자에 원문 그대로 넣는다. */
export const asText = (md) => { let k = 3; for (const m of md.matchAll(/`+/g)) k = Math.max(k, m[0].length + 1); const t = '`'.repeat(k); return `${t}text\n${md}\n${t}`; };
