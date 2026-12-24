/**
 * RFC 4180 CSV 토크나이저 — 따옴표("...")로 감싼 필드 안의 쉼표·줄바꿈·이스케이프된 따옴표("")를
 * 온전히 처리한다. 순진한 line.split(',')은 비밀번호에 쉼표(p@ss,w0rd)나 줄바꿈이 있으면 필드를
 * 잘라 잘못된 자격증명을 저장했다(특수문자 iDRAC 비번 스캔/위임 인증 실패의 원인).
 * 따옴표로 감싸지 않은 필드는 규칙 미적용이라 기존 단순 CSV도 그대로 호환된다.
 *
 * 구분자(v2.345): 기본 쉼표. 첫 유효 줄에 쉼표가 하나도 없고 탭이 있으면 탭 구분(TSV)으로
 * 자동 전환한다 — 엑셀 복사-붙여넣기와 "텍스트(탭으로 분리)" 저장본이 모든 CSV 가져오기에서
 * "필수 헤더 없음"으로만 실패하던 실사용 문제의 해결. 쉼표가 하나라도 있으면 쉼표 CSV 로
 * 취급하므로 기존 파일의 동작은 변하지 않는다.
 *
 * 반환: string[][] (레코드별 셀 배열). 전부 공백인 레코드는 제외한다.
 */

import { createYielder } from './timeSlice.js';

/** UTF-8 BOM — 엑셀이 붙이고, 남겨 두면 첫 헤더 셀이 '﻿kind' 가 되어 매칭이 조용히 실패한다. */
const BOM = '﻿';

/** 첫 유효(비어있지 않은) 줄의 인용 구간 밖 쉼표/탭 개수로 구분자를 판정한다. 쉼표 우선. */
function sniffDelimiter(s) {
  let commas = 0; let tabs = 0; let inQuotes = false; let atFieldStart = true; let sawContent = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') { if (s[i + 1] === '"') i++; else inQuotes = false; }
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (sawContent || commas || tabs) break; // 첫 유효 줄까지만 본다
      atFieldStart = true; continue;           // 선행 빈 줄은 건너뛰기
    }
    if (c === '"' && atFieldStart) { inQuotes = true; sawContent = true; atFieldStart = false; continue; }
    if (c === ',') { commas++; atFieldStart = true; continue; }
    if (c === '\t') { tabs++; atFieldStart = true; continue; }
    if (c !== ' ') sawContent = true;
    atFieldStart = false;
  }
  return commas === 0 && tabs > 0 ? '\t' : ',';
}

/** 읽다가 멈춘 까닭 — code 와 행 번호만 싣는다. 칸의 내용은 싣지 않는다(비밀번호일 수 있다). */
const stop = (message, code, line = 0) => Object.assign(new Error(message), { code, ...(line ? { line } : {}) });

/**
 * CSV 를 **조각으로** 읽는다 — 상태를 이어받으므로 한 번에 읽어도(parseCsvRows) 나눠 읽어도(parseCsvRowsAsync) 같은 코드 · 같은 결과다(두 벌 금지).
 * 상한은 **스캔 중** 검사한다 — 전량 파싱 후 slice 하면 이미 메모리를 다 먹은 뒤다(1MB 개행 본문으로 heap +205MB·76ms 동기 블로킹 실측).
 *
 * strict(엄격한 따옴표 — 기본 꺼짐): 큰따옴표로 연 칸이 끝까지 닫히지 않거나, 닫는 따옴표 뒤에 구분 문자 · 줄 끝이 아닌 글자가 오면 **파일 전체를** 거절한다(code 'open-quote').
 *   큰따옴표로 시작하는 비밀번호를 감싸지 않고 적으면 그 칸이 뒤의 행들을 삼키고, 어디까지 삼켰는지 알 수 없다. 값이 달라지는 기본 동작은 그대로 둔다(열 곳 넘는 가져오기가 함께 쓴다).
 * maxLines: 빈 줄까지 센 줄 상한. 이것을 주면 maxRows 는 **글자가 있는 행만** 센다(엑셀이 붙인 빈 줄 때문에 ‘행이 너무 많다’ 고 하지 않게). 안 주면 예전처럼 maxRows 가 모든 줄을 센다.
 */
function csvScanner(text, { maxRows = 0, maxCell = 0, maxLines = 0, keepBlank = false, strict = false } = {}) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let closed = false;   // 방금 따옴표를 닫았다(strict — 다음 글자가 구분 문자 · 줄 끝이어야 한다)
  let filled = 0;
  let i = 0;
  let s = String(text ?? '');
  if (s.startsWith(BOM)) s = s.slice(BOM.length);
  const delim = sniffDelimiter(s);
  const hasText = (r) => r.some((cell) => cell.trim() !== '');
  const openQuote = () => stop(`CSV ${rows.length + 1}행의 큰따옴표가 닫히지 않았습니다.`, 'open-quote', rows.length + 1);
  const overCell = () => {
    if (maxCell && field.length > maxCell) throw stop(`CSV 셀이 최대 ${maxCell}자를 넘습니다(행 ${rows.length + 1}).`, 'cell-too-long', rows.length + 1);
  };
  const endRow = () => {
    rows.push(row);
    if (maxLines) { if (rows.length > maxLines) throw stop(`CSV 가 빈 줄까지 최대 ${maxLines}줄을 넘습니다.`, 'too-many-lines'); if (hasText(row)) filled += 1; } else filled = rows.length;
    row = [];
    if (maxRows && filled > maxRows) throw stop(`CSV 행이 최대 ${maxRows}행을 넘습니다.`, 'too-many-rows');
  };
  /** 글자를 limit 개까지 읽는다. @returns {boolean} 다 읽었는가 */
  const step = (limit = Infinity) => {
    const end = Math.min(s.length, i + limit);
    for (; i < end; i++) {
      const c = s[i];
      if (inQuotes) {
        if (c === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; overCell(); } // "" → 리터럴 따옴표
          else { inQuotes = false; closed = strict; }
        } else { field += c; overCell(); }
      } else if (closed && c !== delim && c !== '\n' && c !== '\r') {
        throw openQuote();
      } else if (c === '"' && field === '' && !closed) {
        inQuotes = true; // 필드 시작 위치의 따옴표만 인용 필드로 인식
      } else if (c === delim) {
        row.push(field); field = ''; closed = false;
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && s[i + 1] === '\n') i++; // CRLF
        row.push(field); field = ''; closed = false;
        endRow();
      } else { field += c; overCell(); }
    }
    if (i < s.length) return false;
    if (strict && inQuotes) throw openQuote();
    if (field !== '' || row.length) { row.push(field); field = ''; endRow(); }
    return true;
  };
  // keepBlank(v2.978 서버 집중 모니터링 CSV): 빈 줄도 남겨 호출부가 ‘엑셀 행 번호’ 를 그대로 셀 수 있게 한다(기본은 예전처럼 거른다).
  return { step, rows: () => (keepBlank ? rows : rows.filter(hasText)) };
}

/**
 * @param {string} text
 * @param {{maxRows?:number, maxCell?:number, maxLines?:number, keepBlank?:boolean, strict?:boolean}} [limits] 0 이면 무제한(기존 호출부 호환). 뜻은 csvScanner.
 */
export function parseCsvRows(text, limits = {}) {
  const x = csvScanner(text, limits); x.step();
  return x.rows();
}
/** 한 번에 읽는 글자 수 — 몇 ms. 조각 사이에서 시간을 보고 양보한다. */
const STEP_CHARS = 32_768;
/** parseCsvRows 와 같은 결과 — 큰 파일(몇 MB)을 읽는 동안 이벤트 루프를 막지 않는다. */
export async function parseCsvRowsAsync(text, limits = {}) {
  const x = csvScanner(text, limits); const pause = createYielder();
  while (!x.step(STEP_CHARS)) await pause();
  return x.rows();
}

// 순수 숫자(부호·소수·지수만) — 엑셀이 숫자로 읽을 뿐 수식으로 실행하지 않는다(v2.741 WEB-02).
// 웹 web/src/util/csv.js·pyportal hub/csvio.py 와 같은 규칙이어야 한다(테스트가 세 벌을 대조).
// '+' 로 시작하는 숫자열(+8210… 국제 전화번호 같은 식별자)은 가드한다 — 엑셀이 숫자로 바꿔 '+' 와
// 앞자리를 잃는다. 음수만 풀어 준다(정렬·합계에 들어가야 하는 것은 음수다).
const PLAIN_NUMBER_RE = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i;

/**
 * 스프레드시트 수식 인젝션 방어 — `= + - @`(및 탭/CR)로 시작하는 셀에 작은따옴표를 붙인다.
 * 엑셀에서 `=cmd|...` 같은 셀이 실행되는 것을 막는다(pyportal hub/csvio.py 와 같은 규칙).
 * ⚠ 유한 숫자와 순수 숫자 문자열(`-12.5`·`1e-3`)은 가드하지 않는다(`+3` 처럼 '+' 로 시작하는 것은 가드) — 예전엔 음수에도
 * 작은따옴표가 붙어 엑셀에서 텍스트가 되어 정렬·합계에서 빠졌다. `-2+3`·`=…`·`@…` 는 계속 가드한다.
 * unguardCell 은 가드가 붙은 값에만 반응하므로 옛 파일(`'-12.5`)도 그대로 되돌린다.
 */
export function guardCell(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  const s = String(v ?? '');
  if (PLAIN_NUMBER_RE.test(s)) return s;
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/**
 * guardCell 의 역함수 — 가져오기에서 반드시 **쌍으로** 적용한다.
 * 없으면 내보내기→가져오기를 반복할 때마다 `'` 가 한 겹씩 쌓여 값이 자란다.
 */
export function unguardCell(v) {
  const s = String(v ?? '');
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

/**
 * 필수 헤더 미발견 시 원인 힌트 — 헤더 행이 "한 셀"로 읽혔고 그 안이 공백으로 나뉜 여러 단어면
 * 구분자 문제(공백 정렬 텍스트)다. "필수 헤더 없음"만으로는 사용자가 원인을 알 수 없어(실사용
 * 문의) 각 가져오기 파서가 필수 헤더 오류 뒤에 덧붙인다. 해당 없으면 빈 문자열.
 */
export function delimiterHint(headerRow) {
  const one = Array.isArray(headerRow) && headerRow.length === 1 ? String(headerRow[0]).trim() : '';
  if (one.includes(';')) return ' 열이 하나로 읽혔습니다 — 세미콜론(;)으로 나눈 파일은 읽지 않습니다. 쉼표(,) 또는 탭으로 나눠 저장해 주세요(유럽 지역 설정의 엑셀은 CSV 를 세미콜론으로 저장합니다).';
  return /\s/.test(one)
    ? ' 열이 하나로 읽혔습니다 — 쉼표(,) 또는 탭 구분 파일만 지원하며 공백으로 정렬한 텍스트는 열을 나눌 수 없습니다. 엑셀에서 "CSV(쉼표로 분리)"로 저장하거나 샘플 CSV 양식을 사용하세요.'
    : '';
}

/**
 * 셀 하나 → CSV 칸(수식가드 + 필요한 경우만 따옴표). 단독 CR 도 quoting 한다(RFC 4180 — CR 을 담은 칸은 따옴표로 감싼다).
 * v2.743(감사 INJPKG-05): 라우트마다 손으로 쓴 `esc`(따옴표 판정에서 CR 을 빠뜨렸다)를 이 함수로 모은다. `.map(csvCell)` 로 써도 되게
 *   첫 인자만 본다(map 의 index·array 를 무시).
 */
export function csvCell(c) {
  const s = guardCell(c);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 셀 배열 → CSV 한 줄(수식가드 + 필요한 경우만 따옴표). 단독 CR 도 quoting 한다. */
export function csvLine(cells) {
  return cells.map((c) => csvCell(c)).join(',');
}

export { BOM as CSV_BOM };
