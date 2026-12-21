// 지속 503 문장 훑기(랙 15회차 T15-1 · 16회차 T16-1) — 주석을 지운 소스에서 셋을 본다.
//   ① 생산 응답: `status(503)` 뒤 `.json(…)` · `.send(…)` 인자, `statusCode = 503` 뒤 응답 인자
//   ② 상태 객체: `{ … status: 503 … }`(+ `Object.assign(new Error(글), { status: 503 … })` 의 글)
//   ③ 소비처: `status(X.status …).json({ … })` — 객체 리터럴로 새 본문을 만들면 X 의 지속 503 표지를 옮기는가(`...codeOf503(X)` · `...X` · `code: X.code` · `error: X.code`) ·
//      상태 식이 503 을 그대로 낼 수 있는가(17회차 F3 — 503 을 502 로 바꾸는 사상은 표지를 옮겨도 머리가 붙지 않는다)
//   ①② 는 '못 읽음' 꼴(한국어 '읽지 못' · '읽을 수 없' · '손상' · `…Unreadable:` · `readError: true`)인데 판정 규칙(`util/persistent503.js persistent503Body`)이 알아보는 표지가
//   **바깥 칸**에 없는 곳을 돌려준다(안쪽 객체의 code 는 응답 판정이 보지 않는다 — 16회차 P2). 표지가 변수(`code: e.code`) · 표지를 옮기는 펼치기면 판정을 미룬다(그 자리는 사람이 본다).
//   16회차 T16-1(재현): 15회차 판은 ②의 생산자만 보고 그 객체를 응답으로 옮기는 소비처는 보지 않아, 실제 응답에 표지가 없는 경로(보류 걸기 · 서비스 지도 전역 연산 ·
//   수집 서버 법인 매칭 · 저장값 쓰기)를 통과시켰다 — ③ 이 그 꼴이다. 문자열 · 템플릿 안의 괄호는 세기에서 뺀다.
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';
import { persistent503Body } from '../src/util/persistent503.js';

function balancedEnd(s, i, open, close) {
  let d = 0; let q = null;
  for (let j = i; j < s.length; j += 1) {
    const c = s[j];
    if (q) { if (c === '\\') { j += 1; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === open) d += 1; else if (c === close) { d -= 1; if (d === 0) return j; }
  }
  return -1;
}
function balanced(s, i, open, close) { const e = balancedEnd(s, i, open, close); return e < 0 ? null : s.slice(i, e + 1); }
/** 객체 리터럴(`{ … }`)의 바깥 칸들(쉼표로 나눈 글 — 안쪽 괄호 · 글자 안의 쉼표는 나누지 않는다). 객체가 아니면 null. */
function topSegments(obj) {
  const t = String(obj || '').trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return null;
  const segs = []; let d = 0; let q = null; let cur = '';
  for (let j = 1; j < t.length - 1; j += 1) {
    const c = t[j];
    if (q) { cur += c; if (c === '\\') { cur += t[j + 1] ?? ''; j += 1; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; cur += c; continue; }
    if (c === '{' || c === '(' || c === '[') d += 1; else if (c === '}' || c === ')' || c === ']') d -= 1;
    if (c === ',' && d === 0) { segs.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) segs.push(cur.trim());
  return segs;
}
const strLit = (v) => { const m = /^(['"])((?:\\.|(?!\1).)*)\1$/s.exec(String(v || '').trim()); return m ? m[2] : null; };
const UNREAD = /읽지 못|읽을 수 없|손상|[Uu]nreadable\s*:|readError\s*:\s*(?:true\b|!)/;
/** 바깥 칸에 판정 규칙이 알아보는 표지가 있는가(변수 표지 · 표지를 옮기는 펼치기는 true — 미룸). 객체가 아니면 null(판정 못 함). */
function marked(obj) {
  const segs = topSegments(obj); if (!segs) return null;
  const v = {};
  for (const s of segs) {
    if (s.startsWith('...')) { if (/\bcode/.test(s)) return true; continue; }   // `...codeOf503(r)` · `...(r.code ? { code: r.code } : {})` — 미룸
    const bm = /^body\s*:\s*(\{[\s\S]*\})$/.exec(s); if (bm && marked(bm[1])) return true;   // `{ status: 503, body: { … } }` — 소비처가 body 를 그대로 보낸다
    const m = /^(code|reason|error)\s*:\s*([\s\S]+)$/.exec(s); if (!m) continue;
    const lit = strLit(m[2]);
    if (lit != null) v[m[1]] = lit; else if (m[1] === 'code' && /^[A-Za-z_$]/.test(m[2].trim())) return true;   // `code: e.code` — 미룸
  }
  return persistent503Body(v);
}
/** status(X.status …) 소비처가 새 객체 본문에 X 의 표지를 옮기는가 */
function forwards(obj, id) {
  const segs = topSegments(obj); if (!segs) return true;   // 객체 리터럴이 아니면(`X.body` · 변수) 그 값이 그대로 나간다
  // X 를 통째로 펼치기(`...X` · `...(X)` · `...X.body` · `...X.extra` — 이 저장소의 오류 객체는 extra 에 code 를 싣는다) · 도우미(`...codeOf503(X)`) ·
  //   `code: X.code` · `error: X.code` · 조건부 펼치기 안의 `code: X.code`. `...(X.code ? { [X.code]: true } : {})` 같은 깃발 바꾸기는 옮기지 않는다(16회차 P16-1).
  const whole = new RegExp(`^\\.\\.\\.\\s*(?:\\(\\s*${id}\\s*\\)|${id}(?:\\.(?:body|extra))?|codeOf503\\(\\s*${id}\\s*\\))$`);
  const field = new RegExp(`^(?:code|error)\\s*:\\s*${id}\\??\\.code(?:\\s*(?:\\|\\||\\?\\?)\\s*(?:null|undefined|''))?$`);   // 18회차: `e?.code || null` 도 옮김
  const inner = new RegExp(`\\b(?:code|error)\\s*:\\s*${id}\\.code\\b`);
  return segs.some((s) => whole.test(s) || field.test(s) || (s.startsWith('...') && inner.test(s)));
}
const RESP = /\.(?:json|send)\(/g;
/**
 * 상태 식의 값 — X.status(· X?.status · Number(X.status)) 자리에 503 을 넣고 계산한다(18회차 F18-5). 숫자 · 공백 · 괄호 · 비교 · 삼항 · || · ?? · && · ! 만 남으면 계산하고,
 *   그 밖의 글자(변수 · 함수 · 문자열)가 남으면 null(판정 못 함). 소스에서 뽑은 글을 계산하므로 남은 글자를 먼저 좁힌다(임의 코드를 돌리지 않는다).
 */
export function status503Of(expr, id) {
  const e = id.replace(/\$/g, '\\$');
  const sub = String(expr).replace(new RegExp(`Number\\(\\s*(?<![\\w$])${e}\\??\\.status\\s*\\)`, 'g'), '503').replace(new RegExp(`(?<![\\w$])${e}\\??\\.status\\b`, 'g'), '503');
  if (!/^[\d\s()?:|&!=<>]+$/.test(sub) || !/\d/.test(sub)) return null;
  try { const v = Function(`"use strict"; return (${sub});`)(); return typeof v === 'number' && Number.isFinite(v) ? v : (v === true || v === false ? null : null); } catch { return null; }
}
function respArgAfter(src, from, max = 200, sameStmt = true) {
  RESP.lastIndex = from; const m = RESP.exec(src);
  if (!m || m.index - from > max) return null;
  const semi = src.indexOf(';', from); if (sameStmt && semi >= 0 && semi < m.index) return null;   // 같은 문장 안만(`statusCode = 503;` 은 다음 문장의 응답)
  const a = balanced(src, m.index + m[0].length - 1, '(', ')'); if (!a) return null;
  return a.slice(1, -1).trim();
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
      const show = (t) => String(t).slice(0, 100).replace(/\s+/g, ' ');
      // ① 생산 응답
      for (const m of src.matchAll(/status\(\s*503\s*\)|\bstatusCode\s*=\s*503\b/g)) {
        const sc = !m[0].startsWith('status(');
        const arg = respArgAfter(src, m.index + m[0].length, sc ? 300 : 200, !sc);
        if (!arg || !UNREAD.test(arg)) continue;
        const mk = marked(arg);
        if (mk === false || (mk === null && !/\bcode\b/.test(arg))) out.push(`${rel}:${lineOf(m.index)} json ${show(arg)}`);
      }
      // ② 상태 객체(+ Error 글)
      for (const m of src.matchAll(/\bstatus\s*:\s*503\b/g)) {
        let k = m.index; let d = 0;
        for (; k >= 0; k -= 1) { const c = src[k]; if (c === '}') d += 1; else if (c === '{') { if (d === 0) break; d -= 1; } }
        if (k < 0) continue;
        const obj = balanced(src, k, '{', '}') || '';
        // `Object.assign(new Error(글), { status: 503 … })` — 글이 사유다(응답은 e.message 로 나간다)
        const before = src.slice(Math.max(0, k - 600), k);
        let text = obj;
        const ai = before.lastIndexOf('Object.assign(');
        const ne = ai >= 0 ? /^Object\.assign\(\s*new\s+\w*Error\(/.exec(before.slice(ai)) : null;
        if (ne) {
          const st = ai + ne[0].length - 1; const en = balancedEnd(before, st, '(', ')');
          if (en >= 0 && /^\s*,\s*$/.test(before.slice(en + 1))) text = `${before.slice(st, en + 1)} ${obj}`;
        }
        if (UNREAD.test(text) && !marked(obj)) out.push(`${rel}:${lineOf(m.index)} obj ${show(text)}`);
      }
      // ③ 소비처 — 17회차 F3(재현): 상태를 **다른 값으로 바꾸는** 소비처(`status(e.status === 404 ? 404 : 502)`)도 codeOf503 만 실으면 통과했다 —
      //   생산자가 503 + 못 읽음 표지를 던지면 응답은 502 · 머리 없음 · 웹 재시도인데 훑기는 '옮겼다' 로 보았다.
      //   18회차 F18-5(재현): 17회차 판은 식에 '503' 글자만 있으면 통과(`e.status === 503 ? 502 : e.status`)하고 `e?.status` · `Number(e.status)` 는 보지도 않았다 —
      //   이제 상태 식을 **값으로** 판정한다(`status503Of` — X.status 자리에 503 을 넣고 숫자 · 비교 · 삼항 · || · ?? 만 계산). 503 이면 옮김을 따지고,
      //   5xx 의 다른 값이면 maps503(웹이 다시 보내고 '업그레이드 중' 안내), 4xx 면 통과(다시 보내지 않고 사유를 보인다 — 503 표지는 잃지만 화면 해가 없다 · 기록의 수용).
      //   계산할 수 없는 식(변수 · 함수 호출)과 변수로 받은 상태(`status(st)`)는 판정하지 않는다(사람이 본다 — 기록의 수용).
      for (const m of src.matchAll(/status\(/g)) {
        const open = m.index + m[0].length - 1;
        const close = balancedEnd(src, open, '(', ')');
        if (close < 0) continue;
        const expr = src.slice(open + 1, close).trim();
        const idm = /^(?:Number\(\s*)?([A-Za-z_$][\w$]*)\??\.status\b/.exec(expr);
        if (!idm || !/^\s*\.(?:json|send)\(/.test(src.slice(close + 1, close + 40))) continue;
        const v = status503Of(expr, idm[1]);
        if (v == null) continue;
        if (v !== 503) { if (v >= 500) out.push(`${rel}:${lineOf(m.index)} maps503 ${show(expr)}`); continue; }
        const arg = respArgAfter(src, close);
        if (arg && !forwards(arg, idm[1])) out.push(`${rel}:${lineOf(m.index)} consumer ${show(arg)}`);
      }
    }
  };
  walk(srcRoot);
  return out;
}
/** 시험 전용 — 판정 조각(합성 꼴 시험) */
export const _scan503ForTest = { marked, forwards, topSegments, status503Of };
