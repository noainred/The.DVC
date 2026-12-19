/**
 * test/_auditCallScan.js — 라우트 소스의 `logAudit(…)` 호출 인자 글자를 뽑는다(v3.111 작업 기록 설계 정렬 A2 고정 시험용).
 * 문자열 · 템플릿(`${…}` 중첩 포함) 안의 괄호는 세지 않는다. 주석은 부르는 쪽이 먼저 지운다(_stripComments.js).
 */
export function auditCalls(src, name = 'logAudit') {
  const out = [];
  const re = new RegExp(`(?<![\\w$.])${name}\\(`, 'g');
  let m;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const end = matchParen(src, start);
    if (end < 0) { out.push(src.slice(start, start + 200)); continue; }
    out.push(src.slice(start, end));
    re.lastIndex = end;
  }
  return out;
}

// start = '(' 바로 뒤. 짝 ')' 의 위치(없으면 -1).
function matchParen(s, start) {
  let depth = 1;
  const stack = [];   // 템플릿 안의 ${ 깊이
  let i = start;
  while (i < s.length) {
    const c = s[i];
    if (c === '\'' || c === '"') { i = skipQuote(s, i, c); continue; }
    if (c === '`') { i = skipTemplate(s, i + 1); continue; }
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') { depth -= 1; if (depth === 0) return c === ')' ? i : -1; }
    i += 1;
  }
  return stack.length ? -1 : -1;
}
function skipQuote(s, i, q) {
  i += 1;
  while (i < s.length && s[i] !== q) { if (s[i] === '\\') i += 1; if (s[i] === '\n') return i; i += 1; }
  return i + 1;
}
// i = 여는 ` 뒤. 닫는 ` 뒤를 돌려준다.
function skipTemplate(s, i) {
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '`') return i + 1;
    if (c === '$' && s[i + 1] === '{') {
      let d = 1; i += 2;
      while (i < s.length && d > 0) {
        const x = s[i];
        if (x === '\'' || x === '"') { i = skipQuote(s, i, x); continue; }
        if (x === '`') { i = skipTemplate(s, i + 1); continue; }
        if (x === '{') d += 1; else if (x === '}') d -= 1;
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  return i;
}
