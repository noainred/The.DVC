/**
 * keyvault/importFile.js — 키볼트 계정 가져오기의 **파일 읽기**(시안 Import ①② · 설계 docs/design/key-vault/README.md §12). 판정은 importPlan.js, 저장은 importApply.js 다.
 *
 *  · 바이트 → 행. 형식 · 크기 · 인코딩 · 상한은 서버 등록 가져오기와 같은 함수(bmusage/onboard/importParse.js readTable)로 읽는다 — 상한 두 벌을 만들지 않는다.
 *  · 값 칸(비밀번호 · 토큰)은 **글자 그대로** 받는다: 자르지 않고 · 수식 방지용 따옴표를 떼지 않고 · 수식을 계산하지 않는다. 다른 칸은 앞뒤 공백을 자른다.
 *  · CSV 의 큰따옴표가 어긋나면 **파일을 통째로 거절**한다(strict) — 큰따옴표로 시작하는 비밀번호를 감싸지 않으면 뒤의 행들을 삼켜 다른 서버의 비밀번호가 이 서버의 값이 된다. 바르게 감싼 칸이라도 줄바꿈 · 제어 글자가 들어 있으면 그 행을 표시한다(어느 칸이든 — 메모로 삼킨 비밀번호도 있다).
 *  · 칸이 밀린 흔적을 표시한다(판정이 그 행을 건너뛴다). extra — 머리글보다 칸이 많은 CSV 행: 감싸지 않은 쉼표가 든 비밀번호는 잘린 채 다음 열로 밀린다. **넘친 칸이 비어 있어도** 표시한다(쉼표로 끝나는 비밀번호 · 끝에 쉼표가 더 붙은 줄은 가려낼 수 없다). unnamed — 이름 없는 열에 든 값.
 *    **머리글보다 칸이 적은** CSV 줄은 행이 아니라 파일에 묻는다(shape): 끝의 빈 칸을 생략한 줄과 가운데 칸을 빠뜨린 줄은 글자로 가려낼 수 없다 — 뒤의 것이면 비밀번호가 계정 이름 자리로 당겨진다. 줄이 하나뿐이거나 밀린 줄이 더 많으면 ‘가장 흔한 칸 수’ 도 틀린 쪽을 가리킨다(재현).
 *  · 엑셀 칸의 **종류**를 함께 돌려준다(글자 · 숫자 · 날짜 · 참/거짓 · 수식 · 오류 · 수식 오류). 값 칸이 글자가 아니면 판정이 그 행을 건너뛴다 — 앞자리 0 이 사라졌거나 지수 표기로 바뀐 비밀번호를 넣지 않는다. 오류 · 결과 없는 수식은 **빈 칸이 아니다**(빈 칸으로 읽으면 범위 · 기능이 넓어진다).
 *  · 병합이 걸친 행을 표시한다(exceljs 는 병합 범위의 모든 칸에 첫 칸 값을 돌려준다 — 한 비밀번호가 여러 서버에 들어간다). 법인 · 구분 **한 열만** 세로로 병합한 것은 사람이 흔히 쓰는 꼴이고 뜻도 하나라 받는다.
 *  · 머리글 아래에서 # 로 시작한 행은 읽지 않지만 **몇 행인지 말한다**(첫 열이 비밀번호면 # 로 시작하는 값일 수 있다).
 *  · 이 모듈이 돌려주는 행에는 비밀이 들어 있다. 응답 · 로그 · 감사에 싣지 않는다(부르는 쪽 importPlan.publicRow 가 거른다).
 */
import { unguardCell, delimiterHint } from '../util/csv.js';
import { createYielder } from '../util/timeSlice.js';
import { readTable, normHeader, MAX_ROWS, MAX_CELL, MAX_COLS } from '../bmusage/onboard/importParse.js';

/** 열(시안 ① 표의 순서 — 양식 · CSV 예시 · 내보내기가 같은 이름을 쓴다). 한글 머리글은 두 번째 칸. */
export const COLUMNS = Object.freeze([
  ['corp', '법인'], ['kind', '구분'], ['scope', '범위'], ['target', '대상'], ['group', '묶음'], ['auth', '인증 방식'], ['username', '계정'], ['domain', '도메인'],
  ['password', '비밀번호'], ['key', 'SSH 키'], ['token', '토큰'], ['expires', '만료일'], ['features', '허용 기능'], ['note', '메모'],
].map((x) => Object.freeze(x)));
export const COLUMN_KEYS = Object.freeze(COLUMNS.map(([k]) => k));
export const SECRET_COLUMNS = Object.freeze(['password', 'token']);
const SECRET = new Set(SECRET_COLUMNS); const VALUE = new Set([...SECRET_COLUMNS, 'key']);
const HEAD = new Map(COLUMNS.flatMap(([k, ko]) => [[normHeader(k), k], [normHeader(ko), k]]));

const LABEL = Object.freeze(Object.fromEntries(COLUMNS));

const txt = (c) => (typeof c === 'string' ? c : c?.t ?? ''); const kindOf = (c) => (typeof c === 'string' ? '' : c?.k || '');
/** 한 칸짜리 값에 있을 수 없는 글자 — 줄바꿈 · 탭 · 제어 글자. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const isComment = (row) => txt(row[0]).trim().startsWith('#'); const isBlank = (row) => !row.some((c) => txt(c).trim() !== '' || kindOf(c));
/** ‘#’ · ‘#번호’ 열로 시작하는 머리글 — 첫 칸이 번호 열이고 나머지에 아는 열 이름이 둘 이상이면 설명 줄이 아니라 머리글이다. */
const isNumberedHeader = (row) => /^#\s{0,4}(번호|no\.?)?$/i.test(txt(row[0]).trim()) && row.slice(1, MAX_COLS).filter((c) => HEAD.has(normHeader(txt(c)))).length >= 2;
/** 병합이 걸친 행 번호. 법인 · 구분 한 열만의 세로 병합은 뺀다. */
function mergedLines(merges, colOf, last) {
  const out = new Set();
  for (const m of merges) { const col = m.c1 === m.c2 ? colOf[m.c1 - 1] : null; if (col === 'corp' || col === 'kind') continue; for (let l = m.r1; l <= Math.min(m.r2, last); l += 1) out.add(l); }
  return out;
}

/** Excel 이 CSV 로 저장할 때 끝의 빈 열을 생략하는 단위(시트의 1~16행 · 17~32행 …). 확인하지 못한 지식이라, 어긋나면 묻는 쪽으로 떨어지게 쓴다. */
const BLOCK = 16; const blockOf = (line) => Math.floor((line - 1) / BLOCK);
/**
 * 머리글보다 칸이 적은 줄이 있는가 — 없거나 Excel 의 생략으로 볼 수 있으면 null. sizes — 줄마다 [줄 번호, 칸 수, 값이 든 마지막 칸](머리글 아래 · 빈 줄과 # 줄은 뺀다). at — 머리글의 줄.
 * Excel 의 생략으로 보는 것은 짧은 줄이 든 **모든** 묶음이 이럴 때뿐이다: 머리글이 든 묶음이 아니고(거기서는 머리글이 너비를 정한다) · 두 줄 이상이고 · 칸 수가 모두 같고 · 그 칸 수가 이 파일에서 값이 든 마지막 열이며 그 열에 값이 있다.
 *   생략한 열을 다른 줄이 쓰고 있으면(앞 묶음에만 메모) Excel 이 만든 파일이어도 묻는다 — 칸을 빠뜨린 줄과 가려낼 수 없다.
 */
function shapeOf(sizes, width, at) {
  const short = sizes.filter(([, n]) => n < width); if (!short.length) return null; let end = 0; const blocks = new Map();
  for (const [line, n, last] of sizes) { end = Math.max(end, last); const k = blockOf(line); const b = blocks.get(k) || { rows: 0, min: n, max: n, last: 0 }; b.rows += 1; b.min = Math.min(b.min, n); b.max = Math.max(b.max, n); b.last = Math.max(b.last, last); blocks.set(k, b); }
  const trimmed = short.every(([line]) => { const k = blockOf(line); const b = blocks.get(k); return k > blockOf(at) && b.rows > 1 && b.min === b.max && b.max === end && b.last === end; });
  return trimmed ? null : { width, short: short.length, lines: short.slice(0, 5).map(([line]) => line) };
}

/**
 * @returns {Promise<{ok:true, format:'csv'|'xlsx', encoding:string, columns:string[], unknownColumns:string[], sheet:{name:string,others:number,hidden:number}|null, commented:{n:number,lines:number[]}, shape:{width:number,short:number,lines:number[]}|null,
 *   rows:{line:number, v:Object<string,string>, k:Object<string,string>, flags:{merged?:boolean, extra?:boolean, unnamed?:boolean, control?:string[], tooLong?:string[]}}[]} | {ok:false, code:string, reason:string}>}
 *   shape — 머리글보다 칸이 적은 CSV 줄이 있어 물어야 한다: 머리글의 칸 수 · 그런 줄의 수 · 앞의 다섯 줄 번호.
 */
export async function parseVaultFile(buf, { fileName = '' } = {}) {
  const rt = await readTable(buf, { fileName, typed: true, keepBlank: true, strict: true }); if (!rt.ok) return rt;
  const { table, sheetRow, merges } = rt; const pause = createYielder();
  let hi = 0; while (hi < table.length && (isBlank(table[hi]) || (isComment(table[hi]) && !isNumberedHeader(table[hi])))) { hi += 1; await pause(); }
  if (hi >= table.length) return { ok: false, code: 'no-header', reason: '머리글 행이 없습니다 — 양식을 내려받아 쓰세요.' };
  const header = table[hi].map(txt); if (header.length > MAX_COLS) return { ok: false, code: 'too-many-cols', reason: `열이 ${MAX_COLS}개를 넘습니다.` };
  if (sheetRow && merges.some((m) => sheetRow[hi] >= m.r1 && sheetRow[hi] <= m.r2)) return { ok: false, code: 'merged-header', reason: '머리글 행에 병합 셀이 있습니다 — 병합을 풀고 한 칸에 한 열 이름만 두세요.' };
  const colOf = []; const unknownColumns = []; const seen = new Set(); const noName = [];
  for (const [i, h] of header.entries()) {
    const n = normHeader(h); const col = n ? HEAD.get(n) || null : null; colOf[i] = col; noName[i] = h.trim() === '';
    if (!noName[i] && !col) unknownColumns.push(h.trim().slice(0, 40));
    if (col && seen.has(col)) return { ok: false, code: 'dup-header', reason: `같은 열이 두 번 있습니다(${col}) — 영문 이름과 한글 머리글은 같은 열입니다.` };
    if (col) seen.add(col);
  }
  const missing = ['corp', 'kind'].filter((c) => !seen.has(c));
  if (missing.length) return { ok: false, code: 'missing-header', reason: `필수 열이 없습니다(${missing.join(', ')}).${delimiterHint(header)}` };
  const merged = sheetRow ? mergedLines(merges, colOf, sheetRow.at(-1)) : new Set(); const rows = []; const sizes = []; const commented = { n: 0, lines: [] };
  for (let r = hi + 1; r < table.length; r += 1) {
    await pause(); const raw = table[r]; if (isBlank(raw)) continue; const line = sheetRow ? sheetRow[r] : r + 1;
    if (isComment(raw)) { commented.n += 1; if (commented.lines.length < 20) commented.lines.push(line); continue; }
    const v = {}; const k = {}; const flags = {}; let last = 0; if (!sheetRow && raw.length > header.length) flags.extra = true;
    for (const [i, c] of raw.entries()) {
      const col = colOf[i]; const s = txt(c); const named = i < header.length && !noName[i]; if (s.trim() !== '') last = i + 1;
      if (CONTROL.test(s)) (flags.control ||= []).push(col ? LABEL[col] : `${i + 1}번째`);
      if (!named) { if ((s.trim() !== '' || kindOf(c)) && !flags.extra) flags.unnamed = true; continue; }
      if (!col) continue;
      if (s.length > MAX_CELL) { (flags.tooLong ||= []).push(col); continue; }
      // 값 칸의 수식은 결과가 무엇이든 수식이다. 다른 칸은 결과의 종류로 본다(숫자가 된 계정 이름은 숫자 칸과 같다)
      if (kindOf(c)) k[col] = kindOf(c) === 'formula' && !VALUE.has(col) && c.r ? c.r : kindOf(c);
      v[col] = SECRET.has(col) ? s : unguardCell(s).trim();
    }
    if (merged.has(line)) flags.merged = true;
    rows.push({ line, v, k, flags }); sizes.push([line, raw.length, last]);
    if (rows.length > MAX_ROWS) return { ok: false, code: 'too-many-rows', reason: `데이터 행이 ${MAX_ROWS.toLocaleString()}행을 넘습니다 — 파일을 나눠 올리세요.` };
  }
  if (!rows.length) return { ok: false, code: 'no-rows', reason: `데이터 행이 없습니다${commented.n ? `(# 로 시작해 읽지 않은 행 ${commented.n}개)` : ''}.` };
  return { ok: true, format: rt.format, encoding: rt.encoding, columns: [...seen], unknownColumns, sheet: rt.sheet, commented, shape: sheetRow ? null : shapeOf(sizes, header.length, hi + 1), rows };
}
