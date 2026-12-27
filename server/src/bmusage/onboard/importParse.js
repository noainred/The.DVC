/**
 * bmusage/onboard/importParse.js — 서버 등록 CSV/Excel 읽기(7b단계 · 설계 PROFILES §18 '템플릿' · §19 '업로드').
 *
 *  · 입력은 **파일 바이트**(웹이 base64 로 보낸다 — 서버에 보관하지 않는다: 이 함수의 메모리에서만 읽고 버린다).
 *  · 형식: `PK\x03\x04` 로 시작하면 .xlsx(**숨기지 않은** 첫 시트 · 값만 — 모두 숨겼으면 거부) · 아니면 CSV/TSV(구분자 자동 — util/csv.js 의 조각 스캐너 재사용).
 *  · 인코딩 감지(CSV): BOM(UTF-8 · UTF-16LE/BE) → UTF-8 → 실패면 EUC-KR. **모두 엄격하게** 읽는다(못 읽은 글자를 U+FFFD 로 바꿔 넣지 않는다). 감지 결과를 돌려준다.
 *    ⚠ Node 의 'euc-kr' 은 CP949 의 확장 글자(‘똠’ · ‘뷁’)를 모른다 — 실패하거나 U+0080~U+009F 로 풀린다. 다른 인코딩(Windows-1250/1252 의 € · ś)도 그렇게 풀리므로 그 글자가 있으면 모르는 인코딩으로 거부한다.
 *    한글 두 바이트와 우연히 겹치는 다른 인코딩은 가려낼 수 없다 — 그래서 어느 인코딩으로 읽었는지를 화면이 말한다.
 *  · .xlsx: 압축 폭탄 가드(svcmon/formats.js assertXlsxSizeOk — 실제로 풀며 상한) → exceljs. **수식은 결과값만**(캐시된 결과가 없으면 그 칸은
 *    ‘결과 없음’ 표지 — 빈 값으로 보지 않는다) · 서식 무시 · 리치 텍스트는 글자만 · 하이퍼링크는 표시 글자 · 오류 값(#N/A 등)은 ‘오류’ 표지.
 *    **병합 셀**: 그 병합이 걸친 행은 거부한다(exceljs 는 병합 범위의 모든 칸에 첫 칸 값을 돌려줘 이름 · 주소가 옆 행으로 복제된다 — 어느 행 값인지 모호).
 *    머리글 행에 병합이 걸리면 파일 전체를 거부한다.
 *  · 상한: 파일 4MB · 데이터 5,000행 · 칸 1,024자 · 열 64 · 엑셀의 글자 모두 2,000만 자. 넘으면 파일 오류(앞부분만 받지 않는다 — 일부 등록은 더 위험하다).
 *  · 머리글 별칭(한/영 · 대소문자 · 공백 · 밑줄 · 하이픈 · 별표 무시). 비밀 칸 이름(password · 비밀번호 · private_key …)은 **값을 읽지 않고** 그 칸에 값이 있는 행을 표시한다.
 */
import { parseCsvRowsAsync, unguardCell, delimiterHint } from '../../util/csv.js';
import { assertXlsxSizeOk, assertXlsxMergesOk, loadXlsxValues } from '../../svcmon/formats.js';
import { runXlsxWorker } from '../../util/xlsxWorkerRun.js';
import { createYielder } from '../../util/timeSlice.js';

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_ROWS = 5000;
export const MAX_CELL = 1024;
export const MAX_COLS = 64;
const EXTRA_ROWS = 50;   // 머리글 · 설명 행 여유 — 데이터 행 상한(MAX_ROWS)은 부르는 쪽이 센다
const MAX_LINES = 100_000;   // CSV 의 빈 줄까지 센 상한 — 빈 줄은 데이터 행 상한에 넣지 않지만, 줄바꿈만 든 큰 본문이 메모리를 먹지 않게
const XLSX_MAX_UNCOMPRESSED = 64 * 1024 * 1024;

/** 템플릿 열(설계 §18 목록 — '*' 는 필수). 순서가 템플릿 순서다. */
export const TEMPLATE_COLUMNS = Object.freeze([
  'name', 'corp', 'idrac_host', 'idrac_cred', 'service_tag', 'os_host', 'os_port', 'os_cred', 'os_key',
  'collect_via', 'class', 'purposes', 'role', 'mounts', 'switch_port', 'enabled', 'note',
]);
export const REQUIRED_COLUMNS = Object.freeze(['name', 'corp']);

/** 머리글 별칭 — 정규화한 머리글(소문자 · 공백/밑줄/하이픈/별표/슬래시 제거) → 열 이름. */
const ALIASES = {
  name: ['name', '서버명', '서버이름', '이름', 'hostname', '호스트명', 'servername'],
  corp: ['corp', '법인', '법인코드', 'vcenter', 'vcenterid', 'datacenter', '데이터센터'],
  idrac_host: ['idrachost', 'idrac', 'idrac주소', 'idracip', 'bmc', 'bmc주소'],
  idrac_cred: ['idraccred', 'idrac계정', 'idracaccount', 'idrac공통계정'],
  service_tag: ['servicetag', '서비스태그', 'tag', 'serial', '시리얼'],
  os_host: ['oshost', 'os주소', 'ssh주소', 'osip', 'sshhost', 'host', 'ip', '호스트'],
  os_port: ['osport', 'ssh포트', 'port', '포트', 'sshport'],
  os_cred: ['oscred', 'os계정', 'ssh계정', 'osaccount', 'os공통계정'],
  os_key: ['oskey', 'ssh키', 'sshkey', '키', 'key', '인증'],
  collect_via: ['collectvia', '수집경로', 'via', '경로', 'collectpath'],
  class: ['class', '분류', '구분'],
  purposes: ['purposes', 'purpose', '용도', 'apps', '기능'],
  role: ['role', '역할'],
  mounts: ['mounts', '마운트', 'mount'],
  switch_port: ['switchport', '스위치포트', 'switch', '스위치', 'cvp', 'cvp매핑'],
  enabled: ['enabled', '사용', '켬', '활성', 'enable'],
  note: ['note', '메모', '비고', 'memo', 'comment'],
};
/** 비밀 칸 이름 — 값은 읽지 않는다(그 행을 거부할 표지만). */
const SECRET_HEADERS = new Set(['password', 'passwd', 'pw', 'pwd', '비밀번호', '암호', 'secret', 'privatekey', '개인키', 'passphrase', 'token', 'idracpassword', 'ospassword', 'sshpassword', 'key내용', 'keydata']);

export const normHeader = (h) => unguardCell(String(h ?? '')).replace(/^﻿/, '').trim().toLowerCase().replace(/[\s_\-*/.()]+/g, '');
const ALIAS_INDEX = (() => { const m = new Map(); for (const [col, list] of Object.entries(ALIASES)) for (const a of list) m.set(a, col); return m; })();

const strictText = (label, bytes) => { try { return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes); } catch { return null; } };
/** EUC-KR 로 풀었는데 이런 글자가 나오면 EUC-KR 이 아니다 — C1 제어 글자(한 바이트가 그대로 넘어온 것) · 사용자 정의 영역. */
const NOT_KOREAN = /[\u0080-\u009f\ue000-\uf8ff]/;
/** 바이트 → 텍스트 + 감지한 인코딩. 못 읽는 글자가 하나라도 있으면 text 는 null 이다. */
export function decodeText(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  const got = (text, encoding) => (text === null ? { text: null, encoding: 'unknown' } : { text, encoding });
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return got(strictText('utf-8', b.subarray(3)), 'utf-8-bom');
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return got(strictText('utf-16le', b.subarray(2)), 'utf-16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return got(strictText('utf-16be', b.subarray(2)), 'utf-16be');
  const u8 = strictText('utf-8', b); if (u8 !== null) return got(u8, 'utf-8');
  const kr = strictText('euc-kr', b); return got(kr !== null && !NOT_KOREAN.test(kr) ? kr : null, 'euc-kr');
}

/** 셀 표지 — 값 대신 들어가는 특별한 꼴(분석이 행을 거부한다). */
export const CELL_NO_RESULT = '\u0000no-result';
export const CELL_ERROR = '\u0000error';

/** 엑셀 칸의 값 → 글자(순수). 키볼트 가져오기(keyvault/importFile.js)도 이 규칙을 쓴다. */
export function xlsxCellText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString().slice(0, 10) : '';
  if (typeof v === 'object') {
    if (Object.hasOwn(v, 'formula') || Object.hasOwn(v, 'sharedFormula')) {
      const r = v.result;
      if (r === undefined || r === null) return CELL_NO_RESULT;
      if (typeof r === 'object' && r && r.error) return CELL_ERROR;
      return xlsxCellText(r);
    }
    if (Object.hasOwn(v, 'error')) return CELL_ERROR;
    if (Array.isArray(v.richText)) return v.richText.map((x) => String(x?.text ?? '')).join('');
    if (Object.hasOwn(v, 'text')) return typeof v.text === 'string' ? v.text : xlsxCellText(v.text);
    if (Object.hasOwn(v, 'hyperlink')) return String(v.hyperlink ?? '');
  }
  return '';
}

const typeOf = (v) => (typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : v instanceof Date ? 'date' : '');
/** 엑셀 칸 하나 → { t: 글자, k: 종류, r?: 수식 결과의 종류 }. 종류가 빈 글자면 ‘글자 칸’ 이다. */
export function typedCell(cell) {
  const v = cell?.value; if (v == null) return { t: '', k: '' }; const t = xlsxCellText(v);
  if (typeof v !== 'object' || v instanceof Date) return { t, k: typeOf(v) };
  if (Object.hasOwn(v, 'formula') || Object.hasOwn(v, 'sharedFormula')) return t === CELL_NO_RESULT || t === CELL_ERROR || (typeof v.result === 'number' && !Number.isFinite(v.result)) ? { t: '', k: 'formula-error' } : { t, k: 'formula', r: typeOf(v.result) };
  if (Array.isArray(v.richText)) return { t, k: '' };
  if (Object.hasOwn(v, 'text')) return typeof v.text === 'string' ? { t, k: '' } : typedCell({ value: v.text });   // 링크 — 엑셀이 ‘a@b’ 꼴의 비밀번호를 링크로 만든다. 표시 글자의 종류로 본다(숫자 칸에 링크를 건 것은 숫자다)
  return t === CELL_ERROR ? { t: '', k: 'error' } : { t, k: '' };
}

/** 'AB' → 28(1부터 센 열 번호). */
const colNo = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
/** 'B3:C4' → { r1, r2, c1, c2 } 행 · 열 범위(1부터). */
function mergeRange(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(String(ref || '').trim());
  if (!m) return null;
  const a = Number(m[2]); const b = Number(m[4]); const c = colNo(m[1]); const d = colNo(m[3]);
  return { r1: Math.min(a, b), r2: Math.max(a, b), c1: Math.min(c, d), c2: Math.max(c, d) };
}

/** 이보다 작게 풀리는 파일은 여기서 바로 읽는다(작업자를 띄우는 시간이 더 길다). */
const INLINE_MAX = 1024 * 1024; const READ_MS = 120_000; const READ_WORKER = new URL('./xlsxReadWorker.js', import.meta.url);
/** 읽은 엑셀에서 받는 글자 수의 합 — 압축이 잘 되는 파일은 1MB 가 안 되어도 수억 자로 풀린다(메모리 1.8GB · 문자열 상한을 넘어 영어 오류가 나갔다 — 재현). */
export const MAX_TEXT = 20_000_000; const TOO_MUCH = `엑셀의 글자가 모두 ${MAX_TEXT.toLocaleString()}자를 넘습니다 — 필요한 열만 남기거나 파일을 나눠 올리세요.`;
/** 작업자가 메인에 넘기는 한 줄의 크기 — 메인이 한 번에 푸는 양이다(통째로 풀면 0.2~1.2초 멈췄다 — 실측). */
const LINE_CHARS = 100_000; const NL = Buffer.from('\n');
/**
 * 읽은 표나 오류를 여러 줄의 JSON 으로 — 작업자와 메인이 같은 꼴을 쓴다(오류의 code 를 잃지 않게). 첫 줄은 { error, code } 또는 표의 나머지(sheetRow · merges · sheet), 그다음 줄마다 행의 묶음.
 * 부르는 쪽(unpackXlsx)이 줄마다 차례를 양보한다.
 */
export async function packXlsx(buf, typed) {
  try {
    const { rows, ...rest } = await xlsxTable(buf, typed); const lines = [JSON.stringify(rest)]; let some = []; let n = 0;
    for (const row of rows) { const s = JSON.stringify(row); some.push(s); n += s.length; if (n >= LINE_CHARS) { lines.push(`[${some.join(',')}]`); some = []; n = 0; } } if (some.length) lines.push(`[${some.join(',')}]`);
    return { buffer: Buffer.concat(lines.flatMap((x) => [Buffer.from(x), NL])) };
  } catch (e) { return { buffer: Buffer.concat([Buffer.from(JSON.stringify({ error: String(e?.message || e).slice(0, 300), code: e?.code || '' })), NL]) }; }
}
async function unpackXlsx(buffer) {
  const pause = createYielder(); let at = 0; let head = null; const rows = [];
  for (let end = buffer.indexOf(10); end >= 0; end = buffer.indexOf(10, at)) {
    const x = JSON.parse(buffer.toString('utf8', at, end)); at = end + 1; if (!head) { if (x.error !== undefined) throw Object.assign(new Error(x.error), x.code ? { code: x.code } : {}); head = x; } else for (const row of x) rows.push(row); await pause();
  }
  return { rows, ...head };
}
/** 엑셀 바이트 → 표. 상한을 먼저 보고, 큰 것은 작업자 스레드에서 읽는다 — exceljs 의 해석은 쪼갤 수 없어 포탈 전체를 멈춘다(둘째 시트에 8,000행 목록이 든 1.1MB 파일에서 0.5초 · 작게 압축된 164KB 파일에서 3.8초 — 실측). */
async function readXlsx(buf, typed) {
  const size = assertXlsxSizeOk(buf, XLSX_MAX_UNCOMPRESSED);
  // 감사 M-4: exceljs 가 로드하며 병합을 칸 단위로 전개하기 전에 막는다(svcmon 가져오기와 같은 함수).
  //   154회차 Z3(메인): 유효성 검사(드롭다운)는 이 가져오기가 읽지 않는다 — exceljs 에 그 노드를 읽지 않게 하고(아래 ignoreNodes — 범위를 칸마다 전개하지 않는다)
  //   점검도 'ignored' 로 둔다(전체 열 드롭다운이 둘 이상 든 정상 양식 파일을 넓이 상한으로 거부하지 않게).
  assertXlsxMergesOk(buf, { dataValidations: 'ignored' });
  if (size.inflated <= INLINE_MAX) return xlsxTable(buf, typed);
  let r; try { r = await runXlsxWorker({ workerUrl: READ_WORKER, payload: { buf, typed }, inline: (x) => packXlsx(x.buf, x.typed), timeoutMs: READ_MS, tag: '엑셀 가져오기' }); } catch (e) {
    console.warn(`[엑셀 가져오기] 파일을 읽지 못했습니다: ${String(e?.code || e?.name || 'Error').slice(0, 60)}`);
    throw new Error(e?.code === 'timeout' ? `XLSX 를 읽는 데 ${READ_MS / 1000}초가 넘게 걸려 멈췄습니다 — 필요한 시트만 남기거나 파일을 나눠 올리세요.` : e?.code === 'worker-oom' ? 'XLSX 가 너무 커서 읽지 못했습니다 — 필요한 시트만 남기거나 파일을 나눠 올리세요.' : 'XLSX 를 읽지 못했습니다(서버 기록 확인).');
  }
  return unpackXlsx(r.buffer);
}
/** 칸 하나를 상한 + 1 자까지만 — 넘친 것은 넘친 것으로 보이되(그 행을 거른다) 본문은 들고 가지 않는다. */
const clip = (s) => (s.length > MAX_CELL ? s.slice(0, MAX_CELL + 1) : s);
/** .xlsx 의 숨기지 않은 첫 시트 → 표(행 = 칸의 배열 — 글자, typed 면 typedCell) + 병합 범위(시트 행 · 열 번호) + 읽은 시트(이름 · 읽지 않은 시트 수 · 숨긴 행 수 — 숨긴 행도 읽는다). */
async function xlsxTable(buf, typed) {
  let chars = 0; const cellOf = typed ? (c) => { const x = typedCell(c); x.t = clip(x.t); chars += x.t.length; return x; } : (c) => { const s = clip(xlsxCellText(c.value)); chars += s.length; return s; };
  // 159회차: 로드는 svcmon/formats.js loadXlsxValues 하나 — 유효성 검사 · 이름 정의 · 열 정의를 읽지 않고(exceljs 가 범위를 칸마다 전개한다) 행 번호를 확인한다.
  let wb;
  try { wb = await loadXlsxValues(buf, { onlyFirst: true }); } catch (e) { throw new Error(`XLSX 를 읽지 못했습니다(${String(e?.message || e).slice(0, 80)})`); }
  const sheets = wb.worksheets; if (!sheets.length) throw new Error('XLSX 에 시트가 없습니다.');
  // 숨긴 시트는 사람이 화면에서 보지 못한다 — 옛 값이 든 숨은 시트를 읽어 넣지 않는다
  const ws = sheets.find((x) => (x.state || 'visible') === 'visible');
  if (!ws) throw new Error('XLSX 의 시트가 모두 숨겨져 있습니다 — 읽을 시트의 숨기기를 취소하고 다시 저장하세요.');
  const merges = []; const refs = ws.model?.merges;   // model 은 읽을 때마다 시트를 통째로 다시 만든다 — 한 번만
  for (const ref of (Array.isArray(refs) ? refs : [])) { const r = mergeRange(ref); if (r) merges.push(r); }
  const rows = []; const sheetRow = []; let hidden = 0;
  let over = '';
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (over) return;
    if (rows.length >= MAX_ROWS + EXTRA_ROWS) { over = 'too-many-rows'; return; }
    const cells = [];
    const last = Math.min(row.cellCount, MAX_COLS + 1);
    for (let c = 1; c <= last; c += 1) cells.push(cellOf(row.getCell(c)));
    rows.push(cells); sheetRow.push(rowNumber); if (row.hidden) hidden += 1; if (chars > MAX_TEXT) over = 'too-much-text';
  });
  if (over) throw Object.assign(new Error(over), { code: over });
  return { rows, sheetRow, merges, sheet: { name: String(ws.name || '').slice(0, 64), others: sheets.length - 1, hidden } };
}

const TOO_MANY = `데이터 행이 ${MAX_ROWS.toLocaleString()}행을 넘습니다 — 파일을 나눠 올리세요.`;
const QUOTE_HELP = '큰따옴표로 시작하는 값은 값 전체를 큰따옴표로 감싸고, 값 안의 큰따옴표는 두 번 적어 주세요. 한 행도 읽지 않았습니다.';
/** 읽다가 멈춘 까닭 → 돌려줄 말. 칸의 내용은 없다. */
function readFail(e, strict) {
  const n = Number(e?.line) || 0;
  if (e?.code === 'open-quote') return { ok: false, code: 'open-quote', reason: `${n}행의 큰따옴표가 닫히지 않았습니다 — ${QUOTE_HELP}`, line: n };
  if (e?.code === 'cell-too-long' && strict) return { ok: false, code: 'open-quote', reason: `${n}행의 한 칸이 ${(MAX_CELL * 8).toLocaleString()}자를 넘습니다 — 큰따옴표가 닫히지 않아 뒤의 행까지 한 칸으로 읽혔을 수 있습니다. ${QUOTE_HELP}`, line: n };
  if (e?.code === 'too-many-rows') return { ok: false, code: 'too-many-rows', reason: TOO_MANY };
  if (e?.code === 'too-much-text') return { ok: false, code: 'too-much-text', reason: TOO_MUCH };
  if (e?.code === 'too-many-lines') return { ok: false, code: 'too-many-rows', reason: `빈 줄까지 ${MAX_LINES.toLocaleString()}줄을 넘습니다 — 데이터 아래의 빈 줄을 지우고 다시 저장하세요.` };
  return { ok: false, code: 'unreadable', reason: String(e?.message || e).slice(0, 200) };
}

/**
 * 파일 바이트 → 표(순수에 가깝다 — 보관하지 않는다). 크기 · 형식 · 인코딩 판정과 상한은 여기 하나다 — 서버 등록 가져오기와 키볼트 가져오기가 함께 쓴다.
 * @param {{fileName?:string, typed?:boolean, keepBlank?:boolean, strict?:boolean}} [o] typed — 엑셀 칸을 글자와 종류로 읽는다(typedCell · 기본은 글자). CSV 의 칸은 언제나 글자다. keepBlank — CSV 의 빈 줄도 남긴다(행 번호를 엑셀과 맞춘다).
 *   strict — 큰따옴표가 어긋난 CSV 를 통째로 거절한다(util/csv.js csvScanner — 값이 비밀번호인 키볼트 가져오기만 켠다).
 * @returns {Promise<{ok:true, format:'csv'|'xlsx', encoding:string, table:any[][], sheetRow:number[]|null, merges:{r1:number,r2:number,c1:number,c2:number}[], sheet:{name:string,others:number,hidden:number}|null} | {ok:false, code:string, reason:string, line?:number}>}
 */
export async function readTable(buf, { fileName = '', typed = false, keepBlank = false, strict = false } = {}) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (!b.length) return { ok: false, code: 'empty', reason: '빈 파일입니다.' };
  if (b.length > MAX_UPLOAD_BYTES) return { ok: false, code: 'too-large', reason: `파일이 ${MAX_UPLOAD_BYTES / 1048576}MB 를 넘습니다 — 나눠 올리세요.` };
  const isXlsx = b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  if (!isXlsx && /\.xls$/i.test(fileName)) return { ok: false, code: 'xls', reason: '옛 엑셀 형식(.xls)은 읽지 않습니다 — .xlsx 또는 CSV 로 저장하세요.' };
  try {
    if (isXlsx) { const x = await readXlsx(b, typed); return { ok: true, format: 'xlsx', encoding: 'xlsx', table: x.rows, sheetRow: x.sheetRow, merges: x.merges, sheet: x.sheet }; }
    const d = decodeText(b);
    if (d.text == null) return { ok: false, code: 'encoding', reason: '글자 인코딩을 알 수 없습니다 — Excel 에서 ‘CSV UTF-8(쉼표로 분리)’ 로 저장해 주세요.' };
    const table = await parseCsvRowsAsync(d.text, { maxRows: MAX_ROWS + EXTRA_ROWS, maxLines: MAX_LINES, maxCell: MAX_CELL * 8, keepBlank, strict });
    return { ok: true, format: 'csv', encoding: d.encoding, table, sheetRow: null, merges: [], sheet: null };
  } catch (e) { return readFail(e, strict); }
}

/**
 * 파일 바이트 → 정규화한 행.
 * @returns {Promise<{ok:true, format:'csv'|'xlsx', encoding:string, columns:string[], unknownColumns:string[], secretColumns:string[], rows:object[], fileWarnings:string[]}
 *                  | {ok:false, code:string, reason:string}>}
 *   행: { line(파일 행 번호 — CSV 는 줄 · XLSX 는 시트 행), cells:{열:값}, flags:{ merged?, noResult?:string[], cellError?:string[], secretCols?:string[] } }
 */
export async function parseOnboardFile(buf, { fileName = '' } = {}) {
  const rt = await readTable(buf, { fileName }); if (!rt.ok) return rt;
  const { table, sheetRow, merges, encoding } = rt; const fileWarnings = [];
  // 머리글 행 = 첫 비어 있지 않은 행. 주석 행('#' 로 시작)은 건너뛴다(템플릿 설명 행).
  let hi = 0;
  while (hi < table.length && String(table[hi][0] ?? '').trim().startsWith('#')) hi += 1;
  if (hi >= table.length) return { ok: false, code: 'no-header', reason: '머리글 행이 없습니다 — 템플릿을 내려받아 쓰세요.' };
  const header = table[hi];
  if (header.length > MAX_COLS) return { ok: false, code: 'too-many-cols', reason: `열이 ${MAX_COLS}개를 넘습니다.` };
  const headerSheetRow = sheetRow ? sheetRow[hi] : hi + 1;
  if (merges.some((m) => headerSheetRow >= m.r1 && headerSheetRow <= m.r2)) return { ok: false, code: 'merged-header', reason: '머리글 행에 병합 셀이 있습니다 — 병합을 풀고 한 칸에 한 열 이름만 두세요.' };
  const colOf = []; const unknownColumns = []; const secretColumns = []; const seen = new Map();
  header.forEach((h, i) => {
    const n = normHeader(h);
    if (!n) { colOf[i] = null; return; }
    if (SECRET_HEADERS.has(n)) { colOf[i] = { secret: true, label: String(h).trim().slice(0, 40) }; secretColumns.push(String(h).trim().slice(0, 40)); return; }
    const col = ALIAS_INDEX.get(n) || null;
    if (!col) { colOf[i] = null; unknownColumns.push(String(h).trim().slice(0, 40)); return; }
    if (seen.has(col)) { colOf[i] = { dup: col }; return; }
    seen.set(col, i); colOf[i] = { col };
  });
  const dupCols = colOf.filter((c) => c && c.dup).map((c) => c.dup);
  if (dupCols.length) return { ok: false, code: 'dup-header', reason: `같은 열이 두 번 있습니다(${[...new Set(dupCols)].join(', ')}) — 별칭까지 같은 열로 봅니다.` };
  const missing = REQUIRED_COLUMNS.filter((c) => !seen.has(c));
  if (missing.length) return { ok: false, code: 'missing-header', reason: `필수 열이 없습니다(${missing.join(', ')}).${delimiterHint(header)}` };
  if (!seen.has('idrac_host') && !seen.has('os_host')) return { ok: false, code: 'missing-header', reason: 'idrac_host 와 os_host 중 하나는 있어야 합니다.' };
  if (secretColumns.length) fileWarnings.push(`비밀 칸(${secretColumns.join(', ')})은 읽지 않습니다 — 값이 있는 행은 거부합니다(비밀은 공통 계정 · SSH 키 화면에서 한 번만 입력).`);
  if (unknownColumns.length) fileWarnings.push(`모르는 열은 무시합니다: ${unknownColumns.slice(0, 12).join(', ')}${unknownColumns.length > 12 ? ` 외 ${unknownColumns.length - 12}` : ''}`);
  const rows = [];
  for (let r = hi + 1; r < table.length; r += 1) {
    const raw = table[r];
    if (!raw.some((c) => String(c ?? '').trim() !== '')) continue;
    if (String(raw[0] ?? '').trim().startsWith('#')) continue;   // 설명 · 주석 행
    const line = sheetRow ? sheetRow[r] : r + 1;
    const cells = {}; const flags = {};
    raw.forEach((v, i) => {
      const c = colOf[i];
      if (!c) return;
      const s = String(v ?? '');
      if (c.secret) { if (s.trim() !== '') (flags.secretCols ||= []).push(c.label); return; }
      if (s === CELL_NO_RESULT) { (flags.noResult ||= []).push(c.col); cells[c.col] = ''; return; }
      if (s === CELL_ERROR) { (flags.cellError ||= []).push(c.col); cells[c.col] = ''; return; }
      if (s.length > MAX_CELL) { (flags.tooLong ||= []).push(c.col); cells[c.col] = ''; return; }
      cells[c.col] = unguardCell(s).trim();
    });
    if (sheetRow && merges.some((m) => line >= m.r1 && line <= m.r2)) flags.merged = true;
    rows.push({ line, cells, flags });
  }
  if (rows.length > MAX_ROWS) return { ok: false, code: 'too-many-rows', reason: TOO_MANY };
  if (!rows.length) return { ok: false, code: 'no-rows', reason: '데이터 행이 없습니다.' };
  return { ok: true, format: rt.format, encoding, columns: [...seen.keys()], unknownColumns, secretColumns, rows, fileWarnings };
}
