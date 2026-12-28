// 노션 올리기(scripts/obsidian/notion.mjs · docs/OBSIDIAN.md '노션') — 맥북에서 날마다 저절로 돌며 사용자의 노션에 쓴다.
// 고정하는 것: 사람이 고친 페이지를 덮지 않는다 · 같은 노트를 두 번 만들지 않는다 · 글을 잃지 않는다 · 키를 남기지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { asText, pieces, plain, splitMd, toNotion } from '../../scripts/obsidian/notion-md.mjs';
import { attachment, check, columns, connect, push, readVault } from '../../scripts/obsidian/notion.mjs';
import { fakeNotion } from './_fakeNotion.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'); const DB = '0'.repeat(32); const KEY = `ntn_${'k'.repeat(40)}`;
const put = (d, rel, s) => { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), s); };
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dvc-notion-')); t.after(() => { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }); return d; };
/** 볼트 하나와 가짜 노션 하나. note(rel, 글) 은 도구가 만든 노트로 장부에 올린다. */
async function world(t, notes, o) {
  const d = tmp(t); const s = await fakeNotion(o); t.after(() => s.close());
  const w = { d, s, book: {}, files: {} };
  w.note = (rel, body) => { if (body === null) { fs.rmSync(path.join(d, rel)); delete w.files[rel]; } else { put(d, rel, body); w.files[rel] = 'x'; } put(d, '.the-dvc-notes.json', JSON.stringify({ files: w.files })); };
  for (const [k, v] of Object.entries(notes)) w.note(k, v);
  w.push = (more = {}) => push({ api: connect({ token: KEY, base: s.base, gap: 0, timeout: 2000, retry: 20 }), out: d, db: DB, book: w.book, ...more });
  return w;
}
const fm = (o, body) => `---\n${Object.entries(o).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n${body}`;

test('글 바꾸기 — 링크 · 그림 · 콜아웃 · 코드 상자 · 주석', () => {
  const o = { title: '노트 하나', page: (n) => (n === '노트 둘' ? 'https://n/2' : ''), file: (n) => ({ '첨부/a.webp': '첨부/a.webp', '첨부/b.dc.html': '첨부/b.dc.html' })[n] || '' };
  const md = (s) => toNotion(s, o).segs.map((x) => x.md ?? x.blocks.map((b) => (b.rel ? `{${b.kind} ${b.rel}}` : `{${b.type}}`)).join('')).join('\n');
  assert.equal(md('# 노트 하나\n\n본문 [[노트 둘|[가림] \\[글\\] 둘째]] · [[노트 둘]] · [[없는 노트#절|이름만]]'), '본문 [\\[가림\\] \\[글\\] 둘째](https://n/2) · [노트 둘](https://n/2) · 이름만');
  assert.equal(md('| a |\n|---|\n| [[노트 둘\\|둘]] |'), '| a |\n|---|\n| [둘](https://n/2) |', '표 안의 링크는 세로줄을 막아 두었다');
  assert.equal(md('`[[노트 둘]]` 와 `<!-- x -->`\n\n```\n[[노트 둘]]\n<!-- 남김 -->\n```'), '`[[노트 둘]]` 와 `<!-- x -->`\n\n```text\n[[노트 둘]]\n<!-- 남김 -->\n```', '코드 안은 그대로 · 언어가 없으면 text');
  assert.equal(md('가 <!-- 숨김 --> 나\n<!-- 여러\n줄 -->다'), '가  나\n\n다');
  assert.equal(md('> [!info] 제목\n> 첫 줄 [[노트 둘]]\n> ```js\n> [[x]]\n> ```\n끝'), '<callout icon="ℹ️">\n**제목**\n\n첫 줄 [노트 둘](https://n/2)\n```javascript\n[[x]]\n```\n</callout>\n\n끝');
  assert.equal(md('### 그림\n\n![[첨부/a.webp]]\n\n원본: [[첨부/b.dc.html|시안 HTML]] · [GitHub](https://g/x)'), '{heading_3}{image 첨부/a.webp}{paragraph}{file 첨부/b.dc.html}', '짧은 글과 그림은 요청 하나로');
  const text = toNotion('원본: [[첨부/b.dc.html|시안 HTML]] · [GitHub](https://g/x)', o).segs[0].blocks[0].paragraph.rich_text; assert.equal(text.map((x) => x.text.content).join(''), '원본: 시안 HTML(아래 첨부) · GitHub'); assert.equal(text.at(-1).text.link.url, 'https://g/x');
  assert.match(md('- 목록\n\n![[첨부/a.webp]]'), /^- 목록\n\{image/, '목록은 마크다운으로 보낸다');
  assert.match(md(fm({ tags: 'x', 날짜: '2026-01-02', 버전: '1.2.0' }, '# 다른 제목\n\n글')), /^> 날짜 `2026-01-02` · 버전 `1\.2\.0`\n\n# 다른 제목\n\n글$/);
});

test('나누기 — 이으면 원문이고, 코드 상자와 표가 깨지지 않는다', () => {
  const big = `머리\n\n${Array.from({ length: 400 }, (_, i) => `- 항목 ${i} ${'가'.repeat(40)}\n  - 아래 ${i}`).join('\n')}\n\n| 이름 | 값 |\n|---|---|\n${Array.from({ length: 900 }, (_, i) => `| 줄${i} | ${i} |`).join('\n')}\n\n\`\`\`\`js\n${Array.from({ length: 900 }, (_, i) => (i === 5 ? '```' : `const x${i} = 1;`)).join('\n')}\n\`\`\`\`\n\n끝`;
  const parts = splitMd(big, { bytes: 9000, lines: 200 }); assert.ok(parts.length > 5);
  for (const p of parts) { assert.ok(Buffer.byteLength(p) <= 9000 && p.split('\n').length <= 201, `${Buffer.byteLength(p)} · ${p.split('\n').length}`); assert.equal((p.match(/^````/gm) || []).length % 2, 0, '열린 채 끝난 코드 상자가 없다'); if (/^\| 줄/m.test(p)) assert.match(p, /\| 이름 \| 값 \|\n\|---\|---\|\n\| 줄/); }
  const all = parts.join('\n'); for (const re of [/항목 \d+/g, /아래 \d+/g, /줄\d+/g, /const x\d+/g]) assert.deepEqual(all.match(re), big.match(re));
  // 콜아웃과 목록 안의 코드 상자를 가르면 닫고 다시 연다.
  const box = splitMd(`<callout icon="x">\n**제목**\n\n${'글자 글자\n'.repeat(400)}</callout>\n\n- 항목\n  \`\`\`js\n${'  let a;\n'.repeat(400)}  \`\`\`\n\n끝`, { bytes: 3000, lines: 100 });
  for (const p of box) { assert.equal((p.match(/<callout/g) || []).length, (p.match(/<\/callout>/g) || []).length); assert.equal((p.match(/^\s*```/gm) || []).length % 2, 0); } assert.equal(box.join('\n').match(/글자 글자/g).length, 400); assert.equal(box.join('\n').match(/let a;/g).length, 400);
  assert.deepEqual(splitMd('짧은 글'), ['짧은 글']); assert.equal(splitMd('가'.repeat(5000), { bytes: 3000 }).join('').length, 5000);
  assert.equal(asText('가 ```` 나'), '`````text\n가 ```` 나\n`````');
});

test('나누기 — 이 저장소에서 가장 큰 문서도 글자를 잃지 않는다', () => {
  const src = fs.readFileSync(path.join(ROOT, 'docs/rules/audits.md'), 'utf8').slice(0, 600_000); const t0 = performance.now(); const parts = splitMd(src);
  assert.ok(parts.every((p) => Buffer.byteLength(p) <= 60_000)); assert.equal(plain(parts.join('\n')), plain(src)); assert.ok(performance.now() - t0 < 10_000);
});

test('글 바꾸기 — 주석 속의 코드 · 닫히지 않은 주석 · 표 안의 그림이 뒤의 글을 지우지 않는다', () => {
  const o = { title: 'x', page: (n) => (n === '둘' ? 'https://n/2' : ''), file: (n) => (n === 'a.png' ? n : '') }; const md = (s) => toNotion(s, o).segs.map((x) => x.md ?? x.blocks.map((b) => (b.rel ? `{${b.rel}}` : '{글}')).join('')).join('\n');
  assert.equal(md('앞\n\n<!-- 참고 `a.md` 끝 -->\n\n뒤 [[둘]]'), '앞\n\n뒤 [둘](https://n/2)'); assert.equal(md('앞 <!-- 표시\n\n뒤 [[둘]]'), '앞 \\<!-- 표시\n\n뒤 [둘](https://n/2)'); assert.equal(md('`a` 설명 <!-- 숨김\n숨김 둘 -->끝\n뒤'), '`a` 설명 \n끝\n뒤');
  assert.equal(md('> 인용 <!-- 안 닫힘\n\n뒤\n\n끝 -->'), '> 인용 \\<!-- 안 닫힘\n\n뒤\n\n끝 -->', '인용에서 연 주석이 인용 밖의 글을 지우지 않는다'); assert.equal(md('> 가 <!-- 숨\n> 김 --> 나\n다'), '> 가 \n>  나\n다');
  // 글 가운데의 `<!--` 가 먼 데 있는 화살표까지 지우지 않는다 · 줄 앞에서 연 것은 빈 줄을 넘어 닫힌다 · 표의 칸은 그 줄 안에서만.
  assert.equal(md('앞 글의 <!-- 는 표시\n\n둘째\n\n## 제목\n\n```mermaid\nA --> B\n```\n\n뒤 [[둘]] -->'), '앞 글의 \\<!-- 는 표시\n\n둘째\n\n## 제목\n\n```mermaid\nA --> B\n```\n\n뒤 [둘](https://n/2) -->'); assert.equal(md('가\n<!-- 숨김\n\n둘 -->\n나'), '가\n\n나'); assert.equal(md('| a <!-- |\n|---|\n| b --> |'), '| a \\<!-- |\n|---|\n| b --> |'); assert.equal(md('## 가 <!-- 나\n다 --> 라'), '## 가 \\<!-- 나\n다 --> 라', '제목은 그 줄에서 끝난다'); assert.equal(md('<!-- 표시\n\n```\na --> b\n```\n끝'), '\\<!-- 표시\n\n```text\na --> b\n```\n끝');
  assert.equal(md('> ```\n> git <!-- 뒤 [[둘]]\n> ```\n> [[둘]]'), '> ```text\n> git <!-- 뒤 [[둘]]\n> ```\n> [둘](https://n/2)', '인용 안의 코드도 그대로'); assert.equal(md('```\n> ```\n[[둘]]\n```\n[[둘]]'), '```text\n> ```\n[[둘]]\n```\n[둘](https://n/2)'); assert.equal(md('[[둘|C:\\temp\\]]'), '[C:\\temp\\\\](https://n/2)');
  assert.equal(md('> [!info] `**강조**` 규칙\n> 글 <!-- 숨김 --> 끝\n> > [!warning] 안\n> > 둘'), '<callout icon="ℹ️">\n**`**강조**` 규칙**\n\n글  끝\n> **안**\n> 둘\n</callout>');
  assert.equal(md('| a | b |\n|---|---|\n| 1 | ![[a.png]] |\n| 2 | 둘 |\n\n뒤'), '| a | b |\n|---|---|\n| 1 |  |\n| 2 | 둘 |\n{a.png}{글}', '표를 가르지 않고 표가 끝난 뒤에 붙인다');
  assert.equal(md('```\n- ```\n[[둘]]\n```\n뒤 [[둘]] [[#둘째 절]]'), '```text\n- ```\n[[둘]]\n```\n뒤 [둘](https://n/2) 둘째 절'); assert.equal(md('[[둘|`x` 1~2 · 3~4]] \\[[둘]]'), '[\\`x\\` 1\\~2 · 3\\~4](https://n/2) \\[[둘]]', '링크의 글은 글자 그대로');
  assert.match(md('a &lt;b&gt;\n\n![[a.png]]'), /^a &lt;b&gt;\n\{a/); assert.match(md('**[이름](https://g/x)**\n\n![[a.png]]'), /^\*\*\[/, '블록으로 못 옮기는 꾸밈은 마크다운으로');
  assert.deepEqual(pieces('`a [[b]]` [[c]] <!-- `d` -->').list.map((x) => x.t), ['code', 'text', 'link', 'text']);
  const ms = (f) => { const t0 = performance.now(); f(); return performance.now() - t0; }; for (const [u, k] of [['<!-- ', 1], ['[[', 1], ['` `` ', 1], [' ', 1], ['> ', 1]]) { const a = ms(() => toNotion(`가${u.repeat(20_000 * k)}나`, o)); const b = ms(() => toNotion(`가${u.repeat(160_000 * k)}나`, o)); assert.ok(b < 200 + a * 40, `${JSON.stringify(u)} ${a} → ${b}`); }
});

test('나누기 — 아래 항목이 많은 목록은 항목 사이에서 끊고 뒤 조각을 내어 쓴다', () => {
  const md = `- **제목**\n${Array.from({ length: 300 }, (_, i) => `  - 항목 ${i} ${'가'.repeat(20)}\n    이어진 글 ${i}\n\n    \`\`\`js\n    let v${i};\n  x\n    \`\`\``).join('\n')}\n- 끝`; const parts = splitMd(md, { bytes: 6000, lines: 300 }); assert.ok(parts.length > 4);
  parts.forEach((p, i) => { assert.ok(Buffer.byteLength(p) <= 6000); if (i) assert.match(p, /^- /, `조각 ${i}: ${p.slice(0, 40)}`); assert.equal((p.match(/```/g) || []).length % 2, 0); }); for (const re of [/항목 \d+/g, /이어진 글 \d+/g, /let v\d+/g]) assert.deepEqual(parts.join('\n').match(re), md.match(re)); assert.match(parts[1], /^- 항목 \d+ 가+\n {2}이어진/);
  for (let n = 80; n < 140; n += 1) { const t = splitMd(`| 이름 | 값 |\n|---|---|\n${'| 가 | 나 |\n'.repeat(n)}`.trimEnd(), { bytes: 9e6, lines: 50 }); for (const x of t) assert.ok((x.match(/^\|---/gm) || []).length <= 1, `${n}줄: 되풀이한 머리줄이 표 가운데 끼었다`); assert.equal(t.join('\n').match(/\| 가 \|/g).length, n); }
  for (const x of splitMd(`<callout icon="x">\n글\n\n| 이름 | 값 |\n|---|---|\n${'| 가 | 나 |\n'.repeat(200)}</callout>`, { bytes: 9e6, lines: 50 })) assert.match(x, /\| 이름 \| 값 \|\n\|---\|---\|\n\| 가 \|/, '콜아웃 안의 표도'); const deep = splitMd(`- 항목\n\n  글\n\n  | 이름 | 값 |\n  |---|---|\n${'  | 가 | 나 |\n'.repeat(200)}`, { bytes: 9e6, lines: 50 }); for (const x of deep) if (/\| 가 \|/.test(x)) assert.match(x, /\| 이름 \| 값 \|\n\s*\|---\|---\|\n\s*\| 가 \|/, '목록 안의 표도 머리줄을 되풀이한다'); assert.equal(deep.join('\n').match(/\| 가 \|/g).length, 200);
  const wide = `| 이름 | ${'가'.repeat(230)} |\n|---|---|\n| 줄 | ${'나'.repeat(300)} |`; assert.deepEqual(splitMd(wide, { bytes: 1500, lines: 12 }), [wide], '행 하나짜리 표를 머리줄만 든 조각과 원문으로 가르지 않는다(끝없이 다시 보낸다)');
  for (let n = 200; n < 400; n += 10) for (const x of splitMd(`<callout icon="x">\n${'가'.repeat(n)}\n| 이름 | 값 |\n|---|---|\n| 줄 | ${'나'.repeat(300)} |\n| 줄 | ${'다'.repeat(300)} |\n</callout>`, { bytes: 1800, lines: 50 })) { assert.ok(Buffer.byteLength(x) <= 1800, `${Buffer.byteLength(x)}`); assert.doesNotMatch(x, /^\|---\|---\|$(?!\n)/m, '머리줄만 남은 조각'); }
  const wrap = splitMd(`- 항목\n${Array.from({ length: 60 }, (_, i) => `    이어진 **글** ${i} ${'가'.repeat(30)}`).join('\n')}`, { bytes: 1500, lines: 12 }); assert.ok(wrap.length > 3); for (const x of wrap) assert.doesNotMatch(x, /^ /, '들여쓴 채 시작하면 코드 상자로 읽힌다');
  const one = splitMd(`${'글 '.repeat(400)}${'[이름 하나](https://www.notion.so/0123456789) '.repeat(200)}\`코 드\``, { bytes: 1500 }); assert.ok(one.length > 5); assert.equal(one.join('').match(/\[이름 하나\]\(https:\/\/www\.notion\.so\/0123456789\)/g).length, 200); assert.ok(one.every((p) => !/\[[^\]]*$|\]\([^)]*$/.test(p)), '링크의 가운데에서 끊지 않는다');
});

test('올리기 — 서로 잇고, 다시 돌리면 아무것도 쓰지 않고, 바뀐 것만 고친다', async (t) => {
  const w = await world(t, { '시작.md': '# 시작\n\n[[둘]]', '12 릴리스/2026-01/둘.md': fm({ 버전: '1.0.0', 날짜: '2026-01-02' }, '# 둘\n\n[[시작]] ![[a.webp]]'), '첨부/a.webp': 'pic' });
  put(w.d, '내 메모.md', '직접 쓴 글'); let r = await w.push();
  assert.deepEqual([r.made, r.filled, r.files, r.failed], [2, 2, 1, []]); assert.equal(w.s.byPath('내 메모.md').length, 0, '직접 만든 노트는 올리지 않는다');
  const two = w.s.byPath('12 릴리스/2026-01/둘.md')[0]; assert.match(w.s.text('시작.md'), new RegExp(`\\[둘\\]\\(https://www\\.notion\\.so/${two.id.replace(/-/g, '')}\\)`)); assert.match(w.s.text('12 릴리스/2026-01/둘.md'), /\{image\}/);
  assert.deepEqual([two.props.폴더.select.name, two.props.번호.rich_text[0].text.content, two.props.날짜.date.start, two.props.묶음.rich_text[0].text.content], ['12 릴리스', 'v1.0.0', '2026-01-02', '2026-01']);
  w.s.calls.length = 0; r = await w.push(); assert.equal(r.same, 2); assert.equal(w.s.count(/^(POST \/v1\/(pages|file)|PATCH)/), 0, '바뀐 것이 없으면 읽기만 한다');
  w.note('시작.md', '# 시작\n\n고친 글 [[둘]]'); r = await w.push(); assert.deepEqual([r.made, r.filled, r.same, r.files], [0, 1, 1, 0]); assert.match(w.s.text('시작.md'), /^고친 글/);
  w.note('첨부/a.webp', 'pic2'); r = await w.push(); assert.deepEqual([r.filled, r.files], [1, 1], '그림만 바뀌어도 그 페이지를 고친다'); assert.equal(w.s.text('12 릴리스/2026-01/둘.md').match(/\{image\}/g).length, 1, '그림이 두 번 붙지 않는다');
  w.note('12 릴리스/2026-01/둘.md', '글만 고침 ![[a.webp]]'); r = await w.push(); assert.deepEqual([r.filled, r.files], [1, 0], '올려 둔 그림은 다시 올리지 않는다');
  w.note('시작.md', null); r = await w.push(); assert.equal(r.trashed, 1); assert.equal(w.s.byPath('시작.md').length, 0);
});

test('올리기 — 노션에서 사람이 고친 페이지는 덮지도 지우지도 않고 이름을 알린다. 휴지통에 넣으면 새로 만든다', async (t) => {
  const w = await world(t, { '하나.md': '1', '둘.md': '2' }); await w.push();
  const one = w.s.byPath('하나.md')[0]; const two = w.s.byPath('둘.md')[0]; for (const p of [one, two]) { p.by = 'person'; p.md = [{ md: '사람의 글' }]; }
  w.note('하나.md', '1b'); w.note('둘.md', null); let r = await w.push();
  assert.deepEqual(r.kept.sort(), ['둘.md', '하나.md']); assert.equal(w.s.text('하나.md'), '사람의 글'); assert.equal(two.trash, false); assert.match(w.s.text('(노션 올리기 기록)'), /갱신을 멈춘 페이지 2개[\s\S]*하나\.md/);
  one.trash = true; r = await w.push(); assert.equal(r.made, 1); assert.equal(w.s.text('하나.md'), '1b');
  // 판정한 뒤 쓰기 직전에 고친 것도 지킨다.
  w.note('하나.md', '1c'); const p = w.s.byPath('하나.md')[0]; w.s.fail = (c) => { if (c.method === 'GET' && c.url === `/v1/pages/${p.id}`) { p.by = 'person'; p.md = [{ md: '방금 고침' }]; } }; r = await w.push(); assert.deepEqual(r.kept.includes('하나.md'), true); assert.equal(w.s.text('하나.md'), '방금 고침');
});

test('올리기 — 답을 잃거나 끊겨도 같은 노트를 두 번 만들거나 글을 두 번 넣지 않는다', async (t) => {
  const w = await world(t, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`노트 ${i}.md`, `글 ${i}`]))); const hit = new Map();
  // 노트마다: 만들기는 '만들고 답을 잃음 · 아무것도 못 하고 끊김' 을 번갈아, 내용은 '쓰고 답을 잃음 → 503 → 됨' 으로.
  w.s.fail = (c) => { const make = c.method === 'POST' && c.url === '/v1/pages'; if (!make && !(c.method === 'PATCH' && /markdown/.test(c.url))) return undefined; const k = make ? c.body.properties.경로.rich_text[0].text.content : c.url; const n = (hit.get(k) || 0) + 1; hit.set(k, n); if (make) return n > 1 ? undefined : hit.size % 2 ? 'late' : 'cut'; return n === 1 ? 'late' : n === 2 ? { status: 503, body: { code: 'service_unavailable' } } : undefined; };
  const r = await w.push(); assert.deepEqual(r.failed, []); w.s.fail = () => undefined;
  assert.ok(hit.size > 20); for (let i = 0; i < 12; i += 1) { assert.equal(w.s.byPath(`노트 ${i}.md`).length, 1); assert.equal(w.s.text(`노트 ${i}.md`), `글 ${i}`); }
});

test('올리기 — 처음 올리는 동안 · 다시 보낼 때 · 조각 사이에 사람이 쓴 글도 지킨다', async (t) => {
  const human = (p) => { p.by = 'person'; p.md.push({ md: '사람의 글' }); }; const one = (w, k) => w.s.byPath(k)[0];
  // 빈 페이지를 만든 뒤 내용을 넣기 전에
  const a = await world(t, { '하나.md': '1' }); a.s.fail = (c) => { const p = one(a, '하나.md'); if (c.method === 'GET' && p && c.url === `/v1/pages/${p.id}` && p.by === 'bot-1') human(p); }; let r = await a.push(); assert.deepEqual(r.kept, ['하나.md']); a.s.fail = () => undefined; a.note('하나.md', '1b'); await a.push(); assert.equal(a.s.text('하나.md'), '사람의 글');
  // 쓰다가 끊긴 뒤 다시 보내기 전에
  const b = await world(t, { '하나.md': '1' }); await b.push(); b.note('하나.md', '1b'); let n = 0; const at = one(b, '하나.md').id; b.s.fail = (c) => { if (c.method !== 'PATCH' || !c.url.includes(at)) return undefined; n += 1; if (n === 1) human(one(b, '하나.md')); return n === 1 ? 'cut' : undefined; }; r = await b.push(); assert.deepEqual(r.kept, ['하나.md']); assert.match(b.s.text('하나.md'), /사람의 글/); assert.equal(n, 1);
  // 노션이 쉬라고 해서 쉬는 동안에
  const e = await world(t, { '하나.md': '1' }); await e.push(); e.note('하나.md', '1b'); n = 0; e.s.fail = (c) => { if (c.method !== 'PATCH' || !/markdown/.test(c.url) || n) return undefined; n += 1; human(one(e, '하나.md')); return { status: 429, body: { code: 'rate_limited' }, headers: { 'retry-after': '0.05' } }; }; r = await e.push(); assert.deepEqual(r.kept, ['하나.md']); assert.match(e.s.text('하나.md'), /사람의 글/);
  // 나눠 보내는 조각 사이에
  const c = await world(t, { '하나.md': '1' }); await c.push(); c.note('하나.md', Array.from({ length: 2000 }, (_, i) => `문단 ${i}`).join('\n\n')); n = 0; c.s.fail = (q) => { if (q.method === 'GET' && q.url.startsWith('/v1/pages/')) { n += 1; if (n === 2) human(one(c, '하나.md')); } }; r = await c.push(); assert.deepEqual(r.kept, ['하나.md']); c.s.fail = () => undefined; r = await c.push(); assert.deepEqual(r.kept, ['하나.md']); assert.match(c.s.text('하나.md'), /사람의 글/);
  const p = one(c, '하나.md'); assert.equal((await check({ api: connect({ token: KEY, base: c.s.base, gap: 0 }), out: c.d, book: { ...c.book, pages: { '하나.md': { id: p.id, sum: 'x' } } }, count: 5 })).count, 0, '사람이 고친 페이지는 견주지 않는다');
});

test('올리기 — 못 올린 첨부는 날마다 알리고 되면 넣는다 · 못 받는 블록 하나가 나머지를 막지 않는다', async (t) => {
  const w = await world(t, { '하나.md': '1\n\n![[a.webp]]\n\n둘\n\n![[b.webp]]', 'a.webp': 'a', 'b.webp': 'b' }); w.s.noFile = (f) => f.name === 'a.webp';
  let r = await w.push(); assert.equal(r.failed.length, 1); assert.match(r.failed[0], /a\.webp/); assert.equal(w.s.text('하나.md').match(/\{image\}/g).length, 1); assert.equal(r.filled, 1);
  w.s.calls.length = 0; r = await w.push(); assert.deepEqual([r.failed.length, r.same, r.filled], [1, 1, 0], '다음 날도 알리되 페이지를 다시 쓰지는 않는다'); assert.equal(w.s.count(/^PATCH \/v1\/(blocks|pages\/[^/]+\/markdown)/), 0); assert.match(w.s.text('(노션 올리기 기록)'), /올리지 못한 것 1개/);
  w.s.noFile = null; r = await w.push(); assert.deepEqual([r.failed, r.filled], [[], 1]); assert.equal(w.s.text('하나.md').match(/\{image\}/g).length, 2); assert.equal((await w.push()).same, 1);
  const v = await world(t, { '하나.md': '글 하나\n\n![[a.webp]]\n\n글 둘\n\n![[b.webp]]\n\n글 셋', 'a.webp': 'a', 'b.webp': 'b' }); v.s.noBlock = (b) => b.type === 'paragraph' && b.paragraph.rich_text[0].text.content === '글 둘'; r = await v.push(); assert.deepEqual([r.failed, r.raw, v.s.text('하나.md')], [[], ['하나.md'], '{paragraph}\n{image}\n{code}\n{image}\n{paragraph}']); assert.equal((await v.push()).same, 1);
  // 올라가기는 하는데 페이지에 붙지 않는 파일 — 날마다 알리되 다시 올리거나 다시 쓰지 않는다. 파일이 바뀌면 다시 해 본다.
  const u = await world(t, { '하나.md': '1\n\n![[a.webp]]\n\n![[b.webp]]', 'a.webp': 'a', 'b.webp': 'b' }); u.s.noBlock = (b) => b.type === 'image' && u.s.uploads.get(b.image.file_upload.id).name === 'a.webp'; r = await u.push(); assert.match(r.failed[0], /a\.webp/); assert.equal(u.s.text('하나.md').match(/\{image\}/g).length, 1);
  u.s.calls.length = 0; r = await u.push(); assert.deepEqual([r.failed.length, r.same, u.s.count(/^POST \/v1\/file|^PATCH \/v1\/blocks/)], [1, 1, 0]); u.s.noBlock = null; u.note('a.webp', 'a2'); r = await u.push(); assert.deepEqual([r.failed, r.filled, u.s.text('하나.md').match(/\{image\}/g).length], [[], 1, 2]);
  // 못 올린 첨부를 다시 붙이는 도중에 꺼져도 반쪽 페이지를 '다 된 것' 으로 두지 않는다 — 쓰기 전에 장부에서 먼저 지워 둔다.
  const k = await world(t, { '하나.md': '1\n\n![[a.webp]]', 'a.webp': 'a' }); k.s.noFile = () => true; let disk = ''; const save = () => { disk = JSON.stringify(k.book); }; await k.push({ save }); assert.ok(JSON.parse(disk).pages['하나.md'].sum); k.s.noFile = null; let seen = null; k.s.fail = (c) => { if (c.method === 'PATCH' && seen === null) seen = JSON.parse(disk).pages['하나.md'].sum ?? '없음'; }; await k.push({ save }); assert.equal(seen, '없음');
  const h = await world(t, { '하나.md': '![[a.webp]]', 'a.webp': 'a' }); h.s.fail = (c) => (c.method === 'PATCH' && /children$/.test(c.url) ? { status: 400, body: { code: 'validation_error', message: '보관된 페이지' } } : undefined); r = await h.push(); assert.equal(r.failed.length, 1); h.s.fail = () => undefined; r = await h.push(); assert.deepEqual([r.failed, h.s.text('하나.md')], [[], '{image}'], '페이지 전체가 거절된 날의 파일은 안 붙는 파일로 적어 두지 않는다');
  const g = await world(t, { '하나.md': '![[a.webp]]', 'a.webp': 'x'.repeat(50) }); g.s.fileCap = 10; r = await g.push(); assert.match(r.failed[0], /상한/); assert.equal(g.s.uploads.size, 0, '요금제의 상한보다 크면 보내지 않는다');
});

test('올리기 — 연결을 새로 만들어도 이어진다 · 옮긴 페이지는 두고 새로 · 사람의 복제본은 남의 것 · 사람의 키는 받지 않는다', async (t) => {
  const w = await world(t, { '하나.md': '1', '둘.md': '2' }); await w.push(); w.s.bot = 'bot-2'; w.note('하나.md', '1b'); let r = await w.push(); assert.deepEqual([r.filled, r.kept], [1, []]); assert.equal(w.s.text('하나.md'), '1b');
  const old = w.s.byPath('둘.md')[0]; old.parent = { type: 'page_id', page_id: 'p' }; w.note('둘.md', '2b'); w.s.calls.length = 0; r = await w.push(); assert.equal(r.made, 1); assert.equal(w.s.count(new RegExp(`^PATCH .*${old.id}`)), 0); assert.deepEqual([old.trash, old.md[0].md], [false, '2']); assert.equal(w.s.byPath('둘.md').find((p) => p !== old).md[0].md, '2b');
  // 목록을 읽은 뒤 쓰기 직전에 옮긴 것도 건드리지 않는다.
  const now = w.s.byPath('하나.md')[0]; const home = now.parent; w.note('하나.md', '1c'); w.s.fail = (c) => { if (c.method === 'GET' && c.url === `/v1/pages/${now.id}`) now.parent = { type: 'page_id', page_id: 'p' }; }; r = await w.push(); assert.deepEqual([r.filled, r.left, now.md[0].md], [0, 1, '1b']); w.s.fail = () => undefined; now.parent = home; w.note('하나.md', '1b'); await w.push();
  // 장부를 잃었고, 사람이 복제한 페이지가 먼저 나온다.
  const mine = w.s.byPath('하나.md')[0]; w.s.pages = new Map([['copy', { ...mine, id: 'copy', by: 'person', md: [{ md: '복제해 고침' }] }], ...w.s.pages]); w.book = {}; r = await w.push(); assert.equal(mine.trash, false); assert.equal(mine.md[0].md, '1b'); assert.equal(w.s.pages.get('copy').md[0].md, '복제해 고침'); assert.equal(w.s.pages.get('copy').trash, false); assert.deepEqual(r.kept, []);
  // 겹친 페이지를 못 치워도 나머지는 한다.
  w.s.pages.set('extra', { ...mine, id: 'extra', md: [] }); w.note('둘.md', '2c'); w.s.fail = (c) => (c.url === '/v1/pages/extra' && c.method === 'PATCH' ? { status: 400, body: { code: 'validation_error' } } : undefined); r = await w.push(); assert.equal(r.filled, 1); assert.match(r.failed[0], /겹친 페이지/);
  w.s.kind = 'person'; await assert.rejects(w.push(), /사람의 키/);
});

test('올리기 — 뒤에서 하겠다는 답을 끝까지 본다 · 한 번에 내주는 줄 수를 넘으면 폴더마다 읽는다 · 기록 페이지를 고치면 알린다', async (t) => {
  const w = await world(t, Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${i % 2 ? '가' : '나'}/노트 ${i}.md`, `글 ${i}`]))); const slow = new Set(['POST /v1/pages', 'PATCH markdown']); w.s.fail = (c) => (slow.delete(`${c.method} ${c.url.split('/').pop() === 'markdown' ? 'markdown' : c.url}`) ? 'task' : undefined); let r = await w.push(); assert.deepEqual([r.filled, r.failed, w.s.tasks.size], [40, [], 2]); for (let i = 0; i < 40; i += 1) assert.equal(w.s.text(`${i % 2 ? '가' : '나'}/노트 ${i}.md`), `글 ${i}`); w.s.fail = () => undefined;
  w.s.cap = 25; w.book = { bots: ['bot-1'] }; r = await w.push(); assert.equal(r.made, 0, '있는 페이지를 못 보고 또 만들지 않는다'); assert.equal(w.s.pages.size, 41); w.s.cap = 10; await assert.rejects(w.push(), /끝까지 읽지 못했습니다/); w.s.cap = Infinity;
  const log = w.s.byPath('(노션 올리기 기록)')[0]; log.by = 'person'; w.note('가/노트 1.md', '새 글'); r = await w.push(); assert.match(r.notes[0], /직접 고치셔서/);
});

test('올리기 — 노션이 쉬라고 하면 모두 쉰다 · 장부를 잃어도 경로로 짝을 찾는다 · 둘이 된 페이지는 하나로', async (t) => {
  const w = await world(t, { '하나.md': '1', '둘.md': '2' }); let once = true; const at = [];
  w.s.fail = (c) => { if (c.method === 'POST' && c.url === '/v1/pages') { at.push(Date.now()); if (once) { once = false; return { status: 429, body: { code: 'rate_limited' }, headers: { 'retry-after': '1' } }; } } return undefined; };
  let r = await w.push(); assert.deepEqual([r.made, r.failed], [2, []]); assert.ok(at[at.length - 1] - at[0] >= 950, 'Retry-After 만큼 쉰다');
  w.book = {}; const p = w.s.byPath('하나.md')[0]; w.s.pages.set('extra', { ...p, id: 'extra', md: [] }); r = await w.push(); assert.equal(r.made, 0); assert.equal(w.s.byPath('하나.md').length, 1); assert.equal(w.s.text('하나.md'), '1');
});

test('올리기 — 노션이 크기를 받지 않으면 나누고, 모양을 받지 않으면 원문을 코드 상자에 넣는다', async (t) => {
  const long = Array.from({ length: 300 }, (_, i) => `문단 ${i} ${'가'.repeat(30)}`).join('\n\n'); const w = await world(t, { '긴 글.md': long, '이상한 글.md': '받지않는글 <x>' }, { max: 4000 });
  const r = await w.push(); assert.deepEqual(r.failed, []); assert.deepEqual(w.s.text('긴 글.md').match(/문단 \d+/g), long.match(/문단 \d+/g)); assert.equal(w.s.text('이상한 글.md'), '```text\n받지않는글 <x>\n```'); assert.deepEqual(r.raw, ['이상한 글.md']);
  const next = long.replaceAll('문단', '고친 문단'); w.note('긴 글.md', next); await w.push(); assert.deepEqual(w.s.text('긴 글.md').match(/\S+ ?문단 \d+|문단 \d+/g), next.match(/고친 문단 \d+/g), '고칠 때도 나눈 조각이 서로를 덮지 않는다');
});

test('올리기 — 노션이 표를 아무리 작아도 받지 않으면 되풀이하지 않고 원문을 넣는다', { timeout: 20000 }, async (t) => {
  const row = (c, n) => `| ${c} | ${c.repeat(n)} |`; const w = await world(t, { '표.md': `앞\n\n${row('가', 230)}\n|---|---|\n${Array.from({ length: 6 }, () => row('나', 300)).join('\n')}\n\n뒤` });
  w.s.fail = (q) => { const x = q.body?.replace_content?.new_str ?? q.body?.insert_content?.content; return q.method === 'PATCH' && /^\|---/m.test(x || '') && !/^```/.test(x) ? { status: 400, body: { code: 'validation_error', message: '표' } } : undefined; };
  const r = await w.push(); assert.deepEqual(r.failed, []); assert.ok(r.raw.includes('표.md')); assert.ok(w.s.calls.length < 80, `요청 ${w.s.calls.length}`); const x = w.s.text('표.md'); assert.match(x, /앞/); assert.match(x, /뒤/); assert.equal(x.match(/^\| 나/gm).length, 6);
});

test('올리기 — 한 번에 많이 없어지면 지우지 않는다 · 노션이 텅 비어 보이면 멈춘다 · 시간이 다 되면 다음에 이어서', async (t) => {
  const w = await world(t, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`가/노트 ${i}.md`, `글 ${i}`]))); let r = await w.push({ until: 0 }); assert.ok(r.left >= 60); assert.equal(r.made, 0);
  await w.push(); for (let i = 0; i < 55; i += 1) w.note(`가/노트 ${i}.md`, null); r = await w.push(); assert.deepEqual([r.trashed, r.held.length], [0, 55]); r = await w.push({ deleteOk: true }); assert.equal(r.trashed, 55);
  const w2 = await world(t, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`가/노트 ${i}.md`, `글 ${i}`]))); await w2.push(); w2.s.pages.clear(); await assert.rejects(w2.push(), /60개가 보이지 않습니다/); assert.equal(w2.s.pages.size, 0);
  // 권한이 없어진 것처럼 잇달아 안 되면 수천 번 두드리지 않고 멈춘다.
  const w3 = await world(t, Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`가/노트 ${i}.md`, `글 ${i}`])), { fail: (c) => (c.method === 'POST' && c.url === '/v1/pages' ? { status: 403, body: { code: 'restricted_resource' } } : undefined) }); await assert.rejects(w3.push(), /403/); assert.ok(w3.s.count(/POST \/v1\/pages/) < 30);
});

test('첨부 — 시안 HTML 은 파일 하나로 열리게 옆 파일을 넣고, 노션이 모르는 종류는 .txt 로', (t) => {
  const d = tmp(t);
  put(d, 'x/a.dc.html', '<script src="./support.js"></script><link rel="stylesheet" href="./k.css"><script src="./none.js"></script><script src="./../../etc.js"></script>'); put(d, 'x/support.js', 'const a = "</script>$&";'); put(d, 'x/k.css', 'b{}'); put(d, 'x/gen.py', 'x');
  assert.equal(attachment(d, 'x/a.dc.html').body.toString(), '<script>const a = "<\\/script>$&";</script><style>b{}</style><script src="./none.js"></script><script src="./../../etc.js"></script>');
  assert.deepEqual([attachment(d, 'x/gen.py').name, attachment(d, 'x/gen.py').type, attachment(d, 'x/k.css').name], ['gen.py.txt', 'text/plain', 'k.css.txt']);
});

test('견주기 — 노션에 있는 글이 모자라면 알린다', async (t) => {
  const w = await world(t, { '하나.md': `# 하나\n\n${'글자 '.repeat(50)}[[둘]] <b>\n\n![[a.webp]]`, '둘.md': '2', 'a.webp': 'p' }); await w.push(); const api = connect({ token: KEY, base: w.s.base, gap: 0 }); const go = () => check({ api, out: w.d, book: w.book, count: 9 });
  assert.deepEqual((await go()).bad, []); w.s.byPath('하나.md')[0].md.pop(); assert.match((await go()).bad[0], /첨부 1 → 0/); w.s.byPath('하나.md')[0].md[0].md = '글자'; assert.match((await go()).bad[0], /글자 \d+ → 2/);
});

test('칸 · 볼트 읽기', (t) => {
  assert.equal(columns('13 PR 기록/2026-01/PR 7 이름.md', { 번호: '7', 연날: '2026-01-01 10:00', 반영한날: '2026-01-03 09:00' }).날짜.date.start, '2026-01-03'); assert.deepEqual(columns('시작.md', { 버전: '1.0.0' }).번호, { rich_text: [] });
  const d = tmp(t); assert.throws(() => readVault(d), /장부 없음/);
});

test('실행 — 키가 없거나 맞지 않으면 끝 코드 2, 키는 기록에도 장부에도 남지 않는다', async (t) => {
  const w = await world(t, { '하나.md': '1' }); const book = path.join(w.d, 'book.json');
  const run = (key, ...a) => new Promise((ok) => { const c = spawn(process.execPath, [path.join(ROOT, 'scripts/obsidian/notion.mjs'), '--out', w.d, '--db', DB, '--book', book, '--gap', '0', '--api', w.s.base, ...a]); let o = ''; c.stdout.on('data', (x) => { o += x; }); c.stderr.on('data', (x) => { o += x; }); c.stdin.end(key); c.on('exit', (code) => ok({ code, o })); });
  assert.equal((await run('')).code, 2); assert.equal(w.s.calls.length, 0);
  w.s.fail = () => ({ status: 401, body: { code: 'unauthorized', message: 'API token is invalid.' } }); const no = await run(`${KEY}\n`); assert.equal(no.code, 2); assert.doesNotMatch(no.o, /ntn_/);
  w.s.fail = () => undefined; const yes = await run(`${KEY}\n`, '--check', '5'); assert.equal(yes.code, 0, yes.o); assert.match(yes.o, /견줌 1장 · 어긋남 0/); assert.doesNotMatch(yes.o + fs.readFileSync(book, 'utf8'), /ntn_/); assert.deepEqual([...w.s.tokens], [`Bearer ${KEY}`]);
  // 앞의 올리기가 살아 있으면 물러나고, 꺼진 흔적이면 이어서 한다.
  fs.writeFileSync(`${book}.lock`, String(process.pid)); w.s.calls.length = 0; const busy = await run(`${KEY}\n`); assert.equal(busy.code, 6, busy.o); assert.equal(w.s.calls.length, 0); assert.ok(fs.existsSync(`${book}.lock`), '남의 잠금을 지우지 않는다'); fs.writeFileSync(`${book}.lock`, '999999999'); assert.equal((await run(`${KEY}\n`)).code, 0); assert.equal(fs.existsSync(`${book}.lock`), false);
  assert.equal((await run(KEY, '--api', 'https://example.com')).code, 0, '같은 옵션은 첫 값만'); const c = spawn(process.execPath, [path.join(ROOT, 'scripts/obsidian/notion.mjs'), '--out', w.d, '--db', DB, '--book', book, '--api', 'https://example.com']); let err = ''; c.stderr.on('data', (x) => { err += x; }); c.stdin.end(KEY); assert.equal(await new Promise((ok) => { c.on('close', ok); }), 1); assert.match(err, /127\.0\.0\.1 만/, '다른 주소로는 키를 보내지 않는다');
});

test('매일 도는 run.sh — 이 Node 에서 노션에 닿고, 키는 표준 입력으로만 가고, 겹치면 뒤의 것이 물러난다', { skip: process.platform === 'win32' }, async (t) => {
  const d = tmp(t); const s = await fakeNotion(); t.after(() => s.close()); const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  const src = path.join(d, 'src'); fs.mkdirSync(src); git('-C', src, 'init', '-q', '-b', 'main'); put(src, 'a', '1'); git('-C', src, 'add', '.'); git('-C', src, 'commit', '-qm', 'x'); const base = path.join(d, '작업 폴더'); fs.mkdirSync(path.join(base, 'data'), { recursive: true }); git('clone', '-q', src, path.join(base, 'repo'));
  const bin = path.join(d, 'bin'); const sh = (n, body) => { put(bin, n, `#!/bin/bash\n${body}\n`); fs.chmodSync(path.join(bin, n), 0o755); }; sh('osascript', `echo "$2" >> "${d}/told"`); sh('caffeinate', 'shift; exec "$@"'); sh('security', `[ "$1" = find-generic-password ] && echo ${KEY}`);
  put(base, 'run.sh', fs.readFileSync(path.join(ROOT, 'scripts/obsidian/run.sh'), 'utf8').replace('export PATH="', `export PATH="${bin}:`)); put(base, 'tools/scripts/obsidian/limit.mjs', fs.readFileSync(path.join(ROOT, 'scripts/obsidian/limit.mjs')));
  put(base, 'tools/scripts/obsidian/update.sh', `echo x >> "$1/data/ran"; sleep 1.2`); put(base, 'config.env', `NODE='${process.execPath}'\nOUT='${d}'\nNOTION='${DB}'\n`);
  put(base, 'tools/scripts/obsidian/notion.mjs', `import fs from 'node:fs'; const key = fs.readFileSync(0, 'utf8').trim(); const r = await fetch('${s.base}/v1/users/me', { headers: { authorization: 'Bearer ' + key } }); fs.appendFileSync(process.argv[process.argv.indexOf('--book') + 1], JSON.stringify({ ok: r.status, len: key.length, argv: process.argv.join(' ').includes('ntn_'), env: JSON.stringify(process.env).includes('ntn_') }) + '\\n');`);
  const run = () => new Promise((ok) => { spawn('/bin/bash', [path.join(base, 'run.sh')], { stdio: 'ignore' }).on('exit', ok); }); const first = run(); for (let i = 0; i < 400 && !fs.existsSync(path.join(base, 'running')); i += 1) await new Promise((ok) => { setTimeout(ok, 25); }); const second = await run(); assert.equal(second, 6); assert.equal(await first, 0, fs.readFileSync(path.join(base, 'update.log'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(base, 'data/ran'), 'utf8'), 'x\n'); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(base, 'data/notion.json'), 'utf8')), { ok: 200, len: KEY.length, argv: false, env: false }); assert.doesNotMatch(fs.readFileSync(path.join(base, 'update.log'), 'utf8'), /ntn_/); assert.equal(fs.existsSync(path.join(base, 'running')), false);
  // 도중에 꺼져 잠금만 남았으면 이어서 한다.
  put(base, 'running', '999999'); assert.equal(await run(), 0); assert.equal(fs.readFileSync(path.join(base, 'data/ran'), 'utf8'), 'x\nx\n'); assert.equal(fs.existsSync(path.join(d, 'told')), false); assert.deepEqual(fs.readdirSync(base).filter((f) => f.startsWith('running')), []);
  // 바깥만 멈춰도 시킨 일이 남아 돌지 않는다.
  put(base, 'tools/scripts/obsidian/update.sh', `touch "$1/data/began"; sleep 4; echo 살아남음 >> "$1/data/ran"`); const c = spawn('/bin/bash', [path.join(base, 'run.sh')], { stdio: 'ignore' }); for (let i = 0; i < 400 && !fs.existsSync(path.join(base, 'data/began')); i += 1) await new Promise((ok) => { setTimeout(ok, 25); }); c.kill('SIGTERM'); await new Promise((ok) => { setTimeout(ok, 5000); });
  // 노션에 올리는 도중이어도 마찬가지다.
  put(base, 'tools/scripts/obsidian/update.sh', 'true'); put(base, 'tools/scripts/obsidian/notion.mjs', `import fs from 'node:fs'; const d = process.argv[process.argv.indexOf('--book') + 1]; fs.writeFileSync(d + '.on', '1'); setTimeout(() => fs.writeFileSync(d + '.end', '1'), 3500);`); const c2 = spawn('/bin/bash', [path.join(base, 'run.sh')], { stdio: 'ignore' }); for (let i = 0; i < 400 && !fs.existsSync(path.join(base, 'data/notion.json.on')); i += 1) await new Promise((ok) => { setTimeout(ok, 25); }); c2.kill('SIGTERM'); await new Promise((ok) => { setTimeout(ok, 4500); });
  assert.equal(fs.existsSync(path.join(base, 'data/notion.json.on')), true); assert.equal(fs.existsSync(path.join(base, 'data/notion.json.end')), false, '올리기가 남아 돌았다');
  assert.equal(fs.readFileSync(path.join(base, 'data/ran'), 'utf8'), 'x\nx\n'); assert.equal(fs.existsSync(path.join(base, 'running')), false);
});

test('글 바꾸기 — 글 속의 파일 이름은 인라인 코드로 적는다(그대로 두면 노션이 남의 사이트로 가는 링크를 건다)', () => {
  const md = (s) => toNotion(s, { title: 'x', page: () => 'https://n/2' }).segs.map((x) => x.md ?? '{블록}').join('\n'); const same = (s) => assert.equal(md(s), s);
  assert.equal(md('# CLAUDE.md\n\n- docs/rules/common.md, README.md. (release.sh) a\\_b.py를 \\~/x/run.sh:12 Date.now()'), '# `CLAUDE.md`\n\n- `docs/rules/common.md`, `README.md`. (`release.sh`) `a_b.py`를 `~/x/run.sh`:12 `Date.now`()');
  assert.equal(md('| a.md | `b` c.sh |\n|---|---|\n    - 깊은 항목 x.md'), '| `a.md` | `b` `c.sh` |\n|---|---|\n    - 깊은 항목 `x.md`'); assert.equal(md('**볼 것 a.md** 뒤 **b.md**, 끝'), '**볼 것 `a.md`** 뒤 **`b.md`**, 끝'); assert.equal(md('~~a.sh 를 못 함~~ ~~b.sh~~ 1~2 · ~/c.sh'), '~~`a.sh` 를 못 함~~ ~~`b.sh`~~ 1~2 · `~/c.sh`');
  same('**a.md**를 가**b.md** 뒤 ~~c.md~~를'); same('api.notion.com · nodejs.org · x@y.sh · a.md.bak · b.mdx · v1.2.3');                       // `**` 가 글자로 보이게 되는 자리 · 진짜 주소 · 다른 끝
  same('[a.md](https://g/a.md) https://g/x/b.md <https://g/c.md> [`x` 가](docs/d.md)\n\n<div>e.md</div>\n\n    f.sh 들여쓴 코드\n\n```bash\ng.sh\n```'); same('앞 `docs/`a.md b.md`x` 뒤'); assert.equal(md('[[둘|a.md]]'), '[a.md](https://n/2)');
  same('- 잘린 `foo…\n- `cat a.md` 실행'); same('| 잘린 `foo… | `cat a.md` 실행 |\n|---|---|'); same('| 잘린 `foo… |\n|---|\n| `cat a.md` 실행 |'); same('| 잘린 `가 | `x a.md y` | 나` |\n|---|---|---|'); same('> | 잘린 `가 | `x a.md y` | 나` |\n> |---|---|---|'); same('| ```a | ```cat a.md x``` |\n|---|---|'); assert.equal(md('여는 ` 하나\n\n`b` 와 a.md'), '여는 ` 하나\n\n`b` 와 `a.md`');   // 짝 없는 백틱이 있는 문단은 어디까지 코드인지 모른다 — 그 문단만 둔다
  assert.equal(md('~~/etc/x.sh 는 지웠다~~'), '~~`/etc/x.sh` 는 지웠다~~'); same('_a.md 를 고쳤다_ __b.md 도__'); same('가***a.md*** 뒤 ***b.md***를'); same('```markdown\n> ```\n> sh a.md 글\n> ```\n```'); same('[글](docs/a.md "제목 b.md") [가](docs/x(1)/b.md)\n\n\ta.sh 들여쓴 코드'); same('[a.md] 를 보라\n\n[a.md]: https://g/x'); same('- > ```sh\n  > sh a.sh x\n  >\n  > sh b.sh y\n  >\n  > 끝\n  > ```'); assert.equal(md('> 여는 ` 하나\n>\n> a.md 글\n\n[주의]: b.md 를 먼저'), '> 여는 ` 하나\n>\n> `a.md` 글\n\n[주의]: `b.md` 를 먼저');
  const ms = (s) => { const t0 = performance.now(); md(s); return performance.now() - t0; }; for (const [u, n] of [...['a.md ', '[a', '](', '](a(', '<a', 'a:', 'a.', '\\_', '*a.md*', '**', '    ', '`a.md\n'].map((x) => [x, 20_000]), ['[\\', 5000]]) { const a = ms(`가${u.repeat(n)}나`); const b = ms(`가${u.repeat(n * 8)}나`); assert.ok(b < 200 + a * 40, `${JSON.stringify(u)} ${a} → ${b}`); }
});

test('견주기 — 노션이 글자를 보고 스스로 건 링크는 어긋남이 아니다', async (t) => {
  const w = await world(t, { '하나.md': `# 하나\n\n${'글자 '.repeat(50)} api.notion.com 과 x@y.com 과 설계.md 와 [둘째](https://g/둘째)` }); await w.push(); const api = connect({ token: KEY, base: w.s.base, gap: 0 }); const go = () => check({ api, out: w.d, book: w.book, count: 9 }); const p = w.s.byPath('하나.md')[0].md[0];
  const old = p.md; p.md = old.replace('api.notion.com', '[api.notion.com](http://api.notion.com)').replace('x@y.com', '[x@y.com](mailto:x@y.com)').replace('설계.md', '[<b>설계.md</b>](http://%EC%84%A4%EA%B3%84.md)').replace('[둘째]', '[페이지의 이름으로 바뀌어 보이는 링크의 글]'); assert.notEqual(p.md, old); assert.deepEqual((await go()).bad, []);
  p.md = p.md.replace('[api.notion.com](http://api.notion.com)', ''); assert.match((await go()).bad[0] || '', /글자 \d+ → \d+/, '정말 빠졌으면 알린다');
});
