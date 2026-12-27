/**
 * scripts/obsidian/text.mjs — 옵시디언 노트용 글 처리(순수 함수만 — 파일 · 네트워크 없음).
 *
 * 저장소의 글은 GitHub · 포탈 화면용이라 옵시디언에서는 그대로 두면 뜻이 바뀌는 글자가 있다:
 *   `$…$` 는 수식 · `%%…%%` 는 숨은 주석(글이 사라진다) · `==…==` 는 형광펜 · `[[…]]` 는 링크 · `#낱말` 은 태그.
 * 코드(백틱 · 울타리) 안은 원문 그대로 두고 밖에서만 막는다.
 */

/** 링크 자리표시 — 이름이 다 정해진 뒤 vault.mjs 가 옵시디언 링크로 바꾼다(본문에 나올 수 없는 제어 문자로 감싼다). */
export const ref = (id, label = '') => `\u0001${id}\u0002${label}\u0003`;
export const REF_RE = /\u0001([^\u0001\u0002\u0003]*)\u0002([^\u0001\u0002\u0003]*)\u0003/g;

/** 수백 칸의 빈칸 · 수십 줄의 빈 줄을 줄인다 — 뜻은 없으면서 아래의 정규식을 제곱으로 느리게 만드는 재료다(공개 저장소의 PR 본문 · 옮겨 붙인 글이 들어온다). */
const squeeze = (s) => (s.length < 200 ? s : s.replace(/[^\S\n]{200,}/g, (m) => m.slice(0, 200)).replace(/\n{20,}/g, '\n'.repeat(20)).replace(/\n(?:[^\S\n]{0,200}\n){39,}/g, '\n'.repeat(20)).replace(/={200,}/g, (m) => m.slice(0, 200)));
/** 원문에 섞인 제어 문자(탭 · 줄바꿈 제외)를 지운다 — 자리표시와 겹치지 않게 맨 먼저 부른다. */
// eslint-disable-next-line no-control-regex
export const cleanRaw = (s) => squeeze(String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''));

/** 코드가 아닌 조각에만 fn 을 적용한다. 울타리(``` · ~~~)와 인라인 백틱을 건너뛴다. */
export function outsideCode(md, fn) {
  const out = [];
  let fence = null;
  let buf = [];
  const flush = () => { if (buf.length) { out.push(inlineOutside(buf.join('\n'), fn)); buf = []; } };
  for (const line of md.split('\n')) {
    const m = /^\s{0,12}(?:(?:[-*+>]|\d{1,9}[.)])\s+)?(`{3,}|~{3,})/.exec(line);
    if (fence) {
      out.push(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(line.indexOf(m[1]) + m[1].length).trim()) fence = null;
      continue;
    }
    if (m && !(m[1][0] === '`' && line.slice(line.indexOf(m[1]) + m[1].length).includes('`'))) { flush(); fence = m[1]; out.push(line); continue; }
    buf.push(line);
  }
  flush();
  return out.join('\n');
}

/** 한 덩이 글에서 인라인 코드(`…` · ``…``)를 건너뛴다. 닫히지 않은 백틱은 글로 본다. 문단(빈 줄)을 넘는 짝은 짓지 않는다. */
function inlineOutside(text, fn) {
  let out = ''; let i = 0; let plain = '';
  const push = () => { if (plain) { out += fn(plain); plain = ''; } };
  while (i < text.length) {
    if (text[i] !== '`') { const n = text.indexOf('`', i); const e = n < 0 ? text.length : n; plain += text.slice(i, e); i = e; continue; }
    let n = i; while (text[n] === '`') n += 1;
    const tick = text.slice(i, n);
    let j = n; let close = -1;
    while (j < text.length) {
      const k = text.indexOf('`', j); if (k < 0) break;
      let e = k; while (text[e] === '`') e += 1;
      if (e - k === tick.length) { close = k; break; }
      j = e;
    }
    if (close < 0 || /\n[ \t]*\n/.test(text.slice(n, close))) { plain += tick; i = n; continue; }
    push(); out += text.slice(i, close + tick.length); i = close + tick.length;
  }
  push();
  return out;
}

/** 표의 줄에서 코드(`a|b`) 안의 세로줄은 칸을 가른다 — 머리줄과 칸 수가 어긋난 줄만 골라, 막았을 때 수가 맞으면 막는다. */
export function fixTables(md) {
  const count = (l) => l.replace(/\\\|/g, '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').length;
  const lines = md.split('\n'); let fence = ''; let want = 0;
  return lines.map((l, i) => {
    const f = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(l);
    if (f) { if (!fence) fence = f[1]; else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = ''; want = 0; return l; }
    if (fence) return l;
    if (/^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l) && (lines[i - 1] || '').includes('|')) { want = count(l); return l; }
    if (!want || !l.trim().startsWith('|')) { want = 0; return l; }
    if (count(l) <= want) return l;
    const safe = l.replace(/(`+)(?:(?!\1).)+?\1(?!`)/g, (c) => c.replace(/(\\?)\|/g, (m, b) => (b ? m : '\\|')));
    if (count(safe) <= want) return safe;
    const or = safe.replace(/(?<=[^\s|\\])\|{1,2}(?=[^\s|])/g, (m) => '\\|'.repeat(m.length));   // 코드 표시 없이 붙여 쓴 `N||d` · `<a|b>`
    return count(or) === want ? or : l;
  }).join('\n');
}

const VOID_TAGS = new Set(['br', 'hr', 'img']);
const PAIR_TAGS = new Set('a b i p div span sub sup table thead tbody tr td th ul ol li details summary code pre kbd strong em center h1 h2 h3 h4 h5 h6'.split(' '));

// 옵시디언 플러그인이 코드로 실행하는 꼴 — 코드 울타리 안이어도 돈다(Dataview 의 dataviewjs · Templater 의 <% … %> · 인라인 $=). 옮겨 온 글은 보기만 하는 것이다.
const RUN_LANG = /^(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+){0,3}(?:`{3,}|~{3,})\s*)(?:\{\s*)?(?:dataview\w*|datacore\w*|js-engine|templater|tasks|button|meta-bind[\w-]*|run-[\w-]+|query|execute[\w-]*)\b.*$/gim;
/** Templater · Dataview 가 글 어디에서나(제목 · 표 · 코드 안) 실행하는 두 꼴을 끊는다. 노트를 쓰는 자리(vault.mjs)가 모든 글에 한 번 더 건다. */
export const disarm = (s) => s.replace(/<%/g, '<\u200b%').replace(/`(\$?=)/g, '`\u200b$1');
/** 실행될 수 있는 꼴과, 열어 보기만 해도 바깥으로 요청이 나가는 그림을 막는다. */
const defuse = (s) => disarm(s.replace(RUN_LANG, '$1text'))
  .replace(/!(\[[^\]\n]{0,300}\]\[)/g, '$1').replace(/!(\[[^\]\n[]{1,300}\])(?![([])/g, '$1').replace(/\bstyle\s{0,5}=\s{0,5}(?:"[^"\n]{0,1000}?url\([^"\n]{0,1000}"|'[^'\n]{0,1000}?url\([^'\n]{0,1000}')/gi, 'style=""')
  .replace(/!(\[[^\]\n]{0,300}\]\(\s{0,5}<?(?:https?:)?\/\/)/gi, '$1').replace(/<img\b(?=[^>\n]{0,1000}\bsrc\s{0,5}=\s{0,5}["']?(?:https?:)?\/\/)/gi, '\\<img').replace(/\]\(\s{0,5}<?obsidian:/gi, '](x-obsidian:');

/** 마크다운 문서에서 옵시디언만의 문법으로 읽힐 글자를 막는다(코드 밖). */
export function guardMarkdown(md0) {
  const md = defuse(squeeze(md0));
  const closed = new Set();
  outsideCode(md, (s) => { for (const m of s.matchAll(/<\/([a-z][a-z0-9]*)>/gi)) closed.add(m[1].toLowerCase()); return s; });
  return outsideCode(fixTables(md), (s) => s
    .replace(/(\\)?\$/g, (m, esc) => (esc ? m : '\\$'))
    .replace(/%%/g, '\\%\\%')
    .replace(/={2,}(?=\S)/g, (m, i, all) => (/^\s*$/.test(all.slice(all.lastIndexOf('\n', i) + 1, i)) ? m : m.replace(/=/g, '\\=')))
    .replace(/\[\[/g, '\\[\\[')
    .replace(/(^|[\s(·,|])#(?=[^\s#\d])/g, (m, a, i, all) => `${a}\\#`)
    // `<법인>` · `<id>` 처럼 태그가 아닌 꺾쇠는 화면에서 사라진다 — 문서가 실제로 쓰는 태그만 남긴다.
    // 글 속의 `<table> 대신` 처럼 닫히지 않은 태그도 막는다(그대로 두면 뒤의 글이 표 안으로 빨려 들어간다).
    .replace(/<(\/?)([a-z][a-z0-9]*)?\b(?:[^<>\n]*>)?/gi, (m, slash, tag, i, all) => {
      if (all[i - 1] === '\\' || /^<(?:!--|https?:|mailto:)/.test(m)) return m;
      const t = (tag || '').toLowerCase();
      if (m.endsWith('>') && (VOID_TAGS.has(t) || (PAIR_TAGS.has(t) && closed.has(t)))) return m;
      return `\\${m}`;
    })
    .replace(/<(?![a-z/!])/gi, (m, i, all) => (all[i - 1] === '\\' ? m : '\\<')));
}

/** 마크다운이 아닌 글(릴리스 노트 · 커밋 제목)을 마크다운으로. `**강조**` 와 백틱만 살린다(포탈 BoldText 와 같은 규칙 + 백틱). */
export function escapeText(s) {
  return outsideCode(cleanRaw(s), (t) => t
    .replace(/\\/g, '\\\\')
    .replace(/\*\*([^*\n]+)\*\*/g, '\u0004$1\u0005')
    .replace(/[*_~$|]/g, '\\$&')
    .replace(/%%/g, '\\%\\%').replace(/==/g, '\\=\\=')
    .replace(/[[\]<]/g, '\\$&')
    .replace(/(^|[\s(·,])#(?=\S)/g, '$1\\#')
    .replace(/^(\s*)([-+]|\d+[.)])(?=\s)/gm, '$1\\$2')
    .replace(/\u0004/g, '**').replace(/\u0005/g, '**'));
}

/** 표 칸 — 줄바꿈을 접고 세로줄을 막는다(코드 안의 세로줄도 표를 가르므로 함께 막는다). */
export const cell = (s) => String(s ?? '').split('\n').map((x) => x.trim()).filter(Boolean).join(' ').replace(/(?<!\\)(\\*)\|/g, (m, b) => (b.length % 2 ? m : `${b}\\|`)).trim();

/** 파일 이름으로 쓸 수 있게(옵시디언 링크가 못 쓰는 # ^ [ ] | 와 파일 이름에 못 쓰는 \ / : * ? " < > 를 뺀다). */
export function noteName(s, max = 70) {
  const t = cleanRaw(s).replace(/[*`]/g, '').replace(/[\\/:|]/g, '-').replace(/[#^[\]?"<>]/g, '').replace(/\s+/g, ' ').replace(/^[\s.\-]+/, '').normalize('NFC').trim();
  const cut = [...t].slice(0, max).join('');
  return cut.replace(/[\s.\-·—(,]+$/, '').trim() || '이름 없음';
}

/** YAML 머리 정보. 값은 글 · 수 · 배열만. */
export function frontmatter(fm) {
  const q = (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(String(v)));
  const rows = [];
  for (const [k, v] of Object.entries(fm)) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (Array.isArray(v)) rows.push(`${k}:`, ...v.map((x) => `  - ${q(x)}`)); else rows.push(`${k}: ${q(v)}`);
  }
  return `---\n${rows.join('\n')}\n---\n`;
}

/** 손으로 쓴 해설 노트의 머리 정보 — 우리가 정한 모양(값 하나 · `[a, b]` · `  - 항목`)만 읽는다. */
export function parseFrontmatter(md) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(md);
  if (!m) return { fm: {}, body: md };
  const fm = {}; let key = null;
  const un = (s) => s.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
  for (const line of m[1].split('\n')) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && key) { if (!Array.isArray(fm[key])) fm[key] = []; fm[key].push(un(item[1])); continue; }
    const kv = /^([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    key = kv[1].trim();
    const v = kv[2].trim();
    fm[key] = v.startsWith('[') && v.endsWith(']') ? v.slice(1, -1).split(',').map(un).filter(Boolean) : (v ? un(v) : []);
  }
  return { fm, body: md.slice(m[0].length) };
}

/** 소스 파일의 머리 주석 원문(맨 앞 주석 덩이). import 만 앞에 있으면 건너뛰고 찾는다. 없으면 ''. */
export function headComment(src, kind = 'js') {
  const lines = cleanRaw(src).split('\n');
  let i = 0;
  if (kind === 'py' || kind === 'sh') {
    while (i < lines.length && (/^#!/.test(lines[i]) || /^#.*coding[:=]/.test(lines[i]) || !lines[i].trim())) i += 1;
    const d = /^[rub]*("""|''')(.*)$/i.exec(lines[i] || '');
    if (kind === 'py' && d) {
      const out = [];
      let rest = d[2];
      for (;;) {
        const e = rest.indexOf(d[1]);
        if (e >= 0) { out.push(rest.slice(0, e)); break; }
        out.push(rest); i += 1; if (i >= lines.length) break; rest = lines[i];
      }
      return dedent(out.join('\n'));
    }
    const out = [];
    while (i < lines.length && /^\s*#/.test(lines[i])) { out.push(lines[i].replace(/^\s*#+ ?/, '')); i += 1; }
    return dedent(out.join('\n'));
  }
  let guard = 0;
  while (i < lines.length && guard < 60) {
    const t = lines[i].trim();
    if (t.startsWith('/*') || t.startsWith('//')) break;
    if (!t || t.startsWith('#!') || /^['"]use strict['"]/.test(t) || /^(import|export \{|export \*|\}? ?from|[A-Za-z_$, {}]+,?$|\} from)/.test(t)) { i += 1; guard += 1; continue; }
    return '';
  }
  return commentAt(lines, i).text;
}

/** lines[i] 에서 시작하는 주석 덩이 → { text, end }(end = 다음 줄 번호). */
export function commentAt(lines, i) {
  const t = (lines[i] || '').trim();
  if (t.startsWith('/*')) {
    const out = [];
    let j = i;
    for (; j < lines.length; j += 1) {
      let s = lines[j];
      if (j === i) s = s.replace(/^\s*\/\*+!? ?/, '');
      const e = s.indexOf('*/');
      const body = e >= 0 ? s.slice(0, e) : s;
      out.push(j === i ? body : body.replace(/^\s*\*+ ?/, ''));
      if (e >= 0) { j += 1; break; }
    }
    return { text: dedent(out.join('\n')), end: j };
  }
  const out = []; let j = i;
  while (j < lines.length && /^\s*\/\//.test(lines[j])) { out.push(lines[j].replace(/^\s*\/\/+ ?/, '')); j += 1; }
  return { text: dedent(out.join('\n')), end: j };
}

function dedent(s) {
  const lines = s.replace(/\t/g, '  ').split('\n').map((x) => x.trimEnd());
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const pad = Math.min(...lines.slice(1).filter((x) => x.trim()).map((x) => /^ */.exec(x)[0].length), 99);
  return lines.map((x, i) => (i === 0 ? x.trim() : x.slice(pad === 99 ? 0 : Math.min(pad, /^ */.exec(x)[0].length)))).join('\n');
}

/** 주석 글 → 마크다운. 이어지는 줄은 한 문단으로 잇고, `·` · `-` · `*` · `1)` 로 시작하는 줄은 목록으로. */
export function commentToMd(text) {
  const out = []; let para = null;
  const flush = () => { if (para) { out.push(para.pre + escapeText(para.t.join(' ')).trim()); para = null; } };
  const stack = [];
  // 모양(자료 구조 · 도식 · 칸 맞춤)을 그려 둔 덩이는 이으면 뜻이 깨진다 — 그대로 코드 상자에.
  const blocks = cleanRaw(text).split(/\n[ \t]*\n/);
  if (blocks.some(isDrawn)) return blocks.map((b) => (isDrawn(b) ? `\`\`\`\`text\n${b}\n\`\`\`\`` : commentToMd(b))).filter(Boolean).join('\n\n');
  for (const raw of cleanRaw(text).split('\n')) {
    if (!raw.trim()) { flush(); if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
    const ind = /^ */.exec(raw)[0].length;
    const m = /^(?:[·•*-]|\d{1,2}[.)]|[①-⑳])\s*(?=\S)/.exec(raw.trim());
    if (m && !/^\*\*/.test(raw.trim()) && !/^-{2,}/.test(raw.trim())) {
      flush();
      while (stack.length && stack[stack.length - 1] >= ind) stack.pop();
      stack.push(ind);
      const mark = /^[·•*-]/.test(m[0]) ? '' : `${m[0].trim().replace(/[.)]$/, ')')} `;
      para = { pre: `${'  '.repeat(Math.min(stack.length - 1, 4))}- `, t: [mark + raw.trim().slice(m[0].length)] };
    } else if (para) para.t.push(raw.trim());
    else { stack.length = 0; para = { pre: '', t: [raw.trim()] }; }
  }
  flush();
  // 문단과 목록 사이에 빈 줄이 없으면 옵시디언이 목록으로 읽지 않는 경우가 있다.
  const fixed = [];
  for (const l of out) {
    const prev = fixed[fixed.length - 1];
    if (/^\s*- /.test(l) && prev && !/^\s*- /.test(prev)) fixed.push('');
    if (!/^\s*- /.test(l) && l && prev && /^\s*- /.test(prev)) fixed.push('');
    fixed.push(l);
  }
  return fixed.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const isDrawn = (b) => {
  const ls = b.split('\n').filter((x) => x.trim());
  return ls.length >= 2 && (/^\s*[{[]\s*(\w+\s*[,:]|$|')/.test(ls[0]) || ls.filter((x) => /[│├└┌─▶◀]{2}|[│├└]/.test(x)).length >= 2 || ls.filter((x) => /\S {3,}\S/.test(x)).length >= Math.max(2, ls.length / 2));
};

/** 첫 문장 · 첫 문단만(표 칸용). 길면 자르고 … 를 붙인다. */
export function firstPart(text, max = 180) {
  const p = cleanRaw(text).split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
  const a = [...p];
  return a.length > max ? `${a.slice(0, max - 1).join('')}…` : p;
}

/**
 * 큰 문서를 노트 여러 개로 가른다 — 제목(## → ### → ####)을 먼저 쓰고, 제목이 없는 큰 절은 맨 바깥 목록 항목(`- `)으로 가른다.
 * 글자를 버리지 않는다: 모든 조각을 이으면 원문이다(머리 = 첫 조각 `head`).
 */
export function splitDoc(md, { max = 40_000, itemMin = 1_500 } = {}) {
  const lines = md.split('\n');
  const parts = cutAt(lines, headingCuts(lines, 2));
  const head = parts.shift();
  const out = [];
  for (const p of parts) out.push(...shrink(p, 3, max, itemMin));
  return { head: head.join('\n'), parts: out };
}
const size = (ls) => ls.reduce((n, l) => n + l.length + 1, 0);
function shrink(lines, level, max, itemMin) {
  if (size(lines) <= max) return [{ title: titleOf(lines), text: lines.join('\n') }];
  for (let lv = level; lv <= 4; lv += 1) {
    const cuts = headingCuts(lines, lv).filter((i) => i > 0);
    if (cuts.length) return cutAt(lines, cuts).flatMap((p) => shrink(p, lv + 1, max, itemMin));
  }
  const cuts = itemCuts(lines);
  if (cuts.length < 2) return [{ title: titleOf(lines), text: lines.join('\n') }];
  const merged = [];
  for (const p of cutAt(lines, cuts)) {
    const last = merged[merged.length - 1];
    if (last && (size(last) < itemMin || (size(p) < itemMin && size(last) + size(p) < max / 4))) last.push(...p); else merged.push([...p]);
  }
  return merged.map((p) => ({ title: titleOf(p), text: p.join('\n') }));
}
function fenceMap(lines) {
  const inFence = []; let f = null;
  for (const l of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    inFence.push(!!f || !!m);
    if (m) { if (!f) f = m[1]; else if (m[1][0] === f[0] && m[1].length >= f.length) f = null; }
  }
  return inFence;
}
function headingCuts(lines, level) {
  const fenced = fenceMap(lines); const re = new RegExp(`^#{${level}} \\S`);
  return lines.map((l, i) => (!fenced[i] && re.test(l) ? i : -1)).filter((i) => i >= 0);
}
function itemCuts(lines) {
  const fenced = fenceMap(lines);
  return lines.map((l, i) => (!fenced[i] && /^[-*] \S/.test(l) ? i : -1)).filter((i) => i >= 0);
}
function cutAt(lines, cuts) {
  const c = [...cuts].filter((x) => x > 0); const out = []; let from = 0;
  for (const x of c) { out.push(lines.slice(from, x)); from = x; }
  out.push(lines.slice(from));
  if (cuts[0] === 0) out.unshift([]);                         // 첫 줄부터 제목이면 머리는 비었다
  return out;
}
function titleOf(lines) {
  // '## 본문' 처럼 뜻이 없는 제목 바로 뒤에서 갈린 조각은 그 안의 첫 항목이 제목이다.
  const l = (lines.find((x) => x.trim() && !/^#{1,6}\s+본문\s*$/.test(x)) || lines.find((x) => x.trim()) || '').trim();
  const h = /^#{1,6}\s+(.*)$/.exec(l);
  if (h) return h[1].trim();
  const t = l.replace(/^[-*]\s+/, '').replace(/^[⚠★\uFE0F\s]+/u, '');
  const b = /\*\*(.+?)\*\*/.exec(t);
  return (b && b.index < 12 ? b[1] : t).trim();
}
