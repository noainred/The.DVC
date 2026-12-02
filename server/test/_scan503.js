// 지속 503 문장 훑기(랙 15회차 T15-1) — 주석을 지운 소스에서 `status(503)` 뒤 `.json(…)` 인자와 `{ … status: 503 … }` 객체를 괄호 균형으로 떼어,
//   '못 읽음' 꼴(한국어 '읽지 못' · `…Unreadable: true` · `readError: true`)인데 판정 규칙(`util/persistent503.js persistent503Body`)이 알아보는 표지가 없는 곳을 돌려준다.
//   14회차의 한 줄 규칙(같은 줄에 status(503) 와 `…Unreadable: true`)은 여러 줄 본문 · 객체 칸에 담은 상태 · readError · 한국어만인 본문을 보지 못했다(헛통과).
//   표지가 변수(`code: e.code`)면 판정을 미룬다(그 자리는 사람이 본다). 문자열 · 템플릿 안의 괄호는 센다에서 뺀다.
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';
import { persistent503Body } from '../src/util/persistent503.js';

function balanced(s, i, open, close) {
  let d = 0; let q = null;
  for (let j = i; j < s.length; j += 1) {
    const c = s[j];
    if (q) { if (c === '\\') { j += 1; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === open) d += 1; else if (c === close) { d -= 1; if (d === 0) return s.slice(i, j + 1); }
  }
  return null;
}
const UNREAD = /읽지 못|[Uu]nreadable\s*:\s*true|readError\s*:\s*true/;
const lit = (re, t) => re.exec(t)?.[1];
function marked(text) {
  if (/\bcode\s*:\s*[A-Za-z_$]/.test(text)) return true;   // 변수 표지 — 미룸
  return persistent503Body({ code: lit(/\bcode\s*:\s*'([^']+)'/, text), reason: lit(/\breason\s*:\s*'([^']+)'/, text), error: lit(/\berror\s*:\s*'([^']+)'/, text) });
}

/** @returns {string[]} '상대경로:줄 종류 본문 앞부분' */
export function unmarkedPersistent503(srcRoot) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!p.endsWith('.js')) continue;
      const src = stripComments(fs.readFileSync(p, 'utf8'));
      const rel = path.relative(srcRoot, p).split(path.sep).join('/');
      const lineOf = (i) => src.slice(0, i).split('\n').length;
      for (const m of src.matchAll(/status\(503\)/g)) {
        const j = src.indexOf('.json(', m.index);
        if (j < 0 || j - m.index > 200) continue;
        const arg = balanced(src, j + 5, '(', ')') || '';
        if (UNREAD.test(arg) && !marked(arg)) out.push(`${rel}:${lineOf(m.index)} json ${arg.slice(0, 100).replace(/\s+/g, ' ')}`);
      }
      for (const m of src.matchAll(/\bstatus\s*:\s*503\b/g)) {
        let k = m.index; let d = 0;
        for (; k >= 0; k -= 1) { const c = src[k]; if (c === '}') d += 1; else if (c === '{') { if (d === 0) break; d -= 1; } }
        if (k < 0) continue;
        const obj = balanced(src, k, '{', '}') || '';
        if (UNREAD.test(obj) && !marked(obj)) out.push(`${rel}:${lineOf(m.index)} obj ${obj.slice(0, 100).replace(/\s+/g, ' ')}`);
      }
    }
  };
  walk(srcRoot);
  return out;
}
