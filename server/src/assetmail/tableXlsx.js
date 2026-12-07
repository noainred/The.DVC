/**
 * assetmail/tableXlsx.js — 인프라 자산 메일의 '새로 만드는' 엑셀(00 목차 · 03 물리 서버 · 05 스토리지 · 06 네트워크 · 08 IP 스캔 · 09 백업 ·
 * 10 만료 · 점검 · 11 주간 변경 · 12 전력)을 그리는 공용 표 렌더러. 이미 있는 내보내기(01 VM · 02 호스트 · 04 GPU · 07 IP 대장)는 그 렌더러를 그대로 쓴다.
 *
 * 서식은 VM 엑셀(vcenter/vmXlsxStyle.js — 승인 시안 ③④)과 같은 팔레트다: 제목 · 기준 글 · 묶음 띠 · 남색 머리 · 줄무늬 · 머리 고정 · 자동 필터.
 *  · 값은 바꾸지 않는다. 못 읽은 값은 '—'(흐린 글자) — 0 으로 채우지 않는다(호출부 책임 — 여기는 그리기만).
 *  · 칸 값은 원시값 또는 { v, tone?, link? } — tone: ok(초록 굵게) · warn(주황 바탕) · bad(빨강 바탕) · muted(흐린 기울임) · bold.
 *    link 는 같은 파일 안의 시트 이름(그 시트 A1 로 가는 링크).
 *  · 수식 칸을 만들지 않는다. '=' '+' '-' '@' 로 시작하는 글자는 엑셀이 수식으로 읽지 않게 앞에 작은따옴표 처리(exceljs 는 문자열로
 *    쓰므로 수식이 되지는 않지만 CSV 로 다시 저장할 때를 위해 — util/csv.js guardCell 과 같은 판정).
 *  ⚠ 워커(tableXlsxWorker.js)에서도 로드된다 — store · config · DB 같은 부수효과 있는 import 를 넣지 말 것.
 */
import { Worker } from 'node:worker_threads';
import ExcelJS from 'exceljs';
import { deadlineMs } from '../util/deadline.js';
import { guardCell } from '../util/csv.js';
import { PAL, BORDER, fill, numFmtOf, styleHeadRow } from '../vcenter/vmXlsxStyle.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const SHEET_NAME_MAX = 31;
export const DASH = '—';
/** 한 시트의 줄 상한 — 엑셀 한계(1,048,576)보다 훨씬 작게(메일 첨부). 넘으면 잘랐다고 그 시트 2행에 적는다. */
export const SHEET_ROWS_MAX = 200_000;

const TONE = Object.freeze({
  ok: { font: { bold: true, color: { argb: PAL.green } } },
  warn: { font: { bold: true, color: { argb: PAL.amberFg } }, bg: PAL.amberBg },
  bad: { font: { bold: true, color: { argb: PAL.redFg } }, bg: PAL.redBg },
  muted: { font: { italic: true, color: { argb: PAL.faint } } },
  bold: { font: { bold: true } },
});

/** 시트 이름 정리 — 엑셀 금지 문자 `\ / ? * [ ] :` 를 '_' 로, 앞뒤 작은따옴표 제거, 31자, 겹치면 '~2'. */
export function uniqueSheetNames(names, reserved = []) {
  const used = new Set(reserved.map((x) => String(x).toLowerCase()));
  return names.map((n0) => {
    const base = (String(n0 ?? '').replace(/[\\/?*[\]:]/g, '_').replace(/^'+|'+$/g, '').trim() || '시트').slice(0, SHEET_NAME_MAX);
    let name = base; let i = 2;
    while (used.has(name.toLowerCase())) { const tail = `~${i++}`; name = base.slice(0, SHEET_NAME_MAX - tail.length) + tail; }
    used.add(name.toLowerCase());
    return name;
  });
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const valOf = (c) => (isObj(c) ? c.v : c);
const textLen = (v) => (v == null ? 1 : String(v).length);

/** 칸 값(원시) → 엑셀에 쓸 값. null · undefined · '' 는 '—'. 문자열은 수식 시작 문자를 막는다. */
function cellValue(v) {
  if (v == null || v === '') return DASH;
  if (typeof v === 'number') return Number.isFinite(v) ? v : DASH;
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (v instanceof Date) return v;
  return guardCell(String(v));
}

/**
 * 표 사양 → 워크북 버퍼(메인 · 워커 공용 — 같은 함수).
 * @param {{ creator?:string, sheets: Array<{ name:string, title?:string, note?:string, bands?:Array<[string, number, string?, string?]>,
 *   head:string[], widths?:number[], rows:Array<any[]>, empty?:string, freezeCols?:number }> }} spec
 */
export async function buildTableWorkbook(spec) {
  const wb = new ExcelJS.Workbook();
  wb.creator = spec?.creator || 'VMware Global Monitoring Portal';
  const fixed = spec?.created ? new Date(spec.created) : null;
  if (fixed && Number.isFinite(fixed.getTime())) { wb.created = fixed; wb.modified = fixed; }
  const sheets = Array.isArray(spec?.sheets) ? spec.sheets : [];
  const names = uniqueSheetNames(sheets.map((s) => s.name));
  const nameMap = new Map(sheets.map((s, i) => [s.name, names[i]]));
  for (let si = 0; si < sheets.length; si++) {
    const s = sheets[si];
    const head = Array.isArray(s.head) ? s.head : [];
    const allRows = Array.isArray(s.rows) ? s.rows : [];
    const rows = allRows.length > SHEET_ROWS_MAX ? allRows.slice(0, SHEET_ROWS_MAX) : allRows;
    let top = 0;
    const headRowNo = (s.title ? 1 : 0) + (s.note || allRows.length > SHEET_ROWS_MAX ? 1 : 0) + (s.bands?.length ? 1 : 0) + 1;
    const ws = wb.addWorksheet(names[si], {
      views: [{ state: 'frozen', ySplit: headRowNo, xSplit: Math.max(0, Math.min(head.length, s.freezeCols ?? 1)) }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    if (s.title) {
      const r = ws.addRow([s.title]);
      r.getCell(1).font = { bold: true, size: 14, color: { argb: PAL.title } };
      r.height = 22; top++;
    }
    if (s.note || allRows.length > SHEET_ROWS_MAX) {
      const t = [s.note || '', allRows.length > SHEET_ROWS_MAX ? `${s.note ? ' · ' : ''}⚠ ${allRows.length.toLocaleString('en-US')}줄 중 앞 ${SHEET_ROWS_MAX.toLocaleString('en-US')}줄만 담았습니다.` : ''].join('');
      ws.addRow([t]).getCell(1).font = { color: { argb: PAL.muted } };
      top++;
    }
    if (s.bands?.length) {
      const band = ws.addRow([]);
      let col = 1;
      for (const [label, span0, bg = 'FFF1F5F9', fg = 'FF334155'] of s.bands) {
        const span = Math.max(1, Math.min(head.length - col + 1, Number(span0) || 1));
        if (span <= 0) break;
        for (let k = col; k < col + span; k++) {
          const c = band.getCell(k);
          c.fill = fill(bg); c.font = { bold: true, size: 9, color: { argb: fg } }; c.border = BORDER;
        }
        band.getCell(col).value = label;
        if (span > 1) ws.mergeCells(band.number, col, band.number, col + span - 1);
        col += span;
        if (col > head.length) break;
      }
      top++;
    }
    if (head.length) styleHeadRow(ws.addRow(head), { height: 30 });
    if (!rows.length) {
      const r = ws.addRow([s.empty || '해당하는 항목이 없습니다.']);
      r.getCell(1).font = { italic: true, color: { argb: PAL.muted } };
    }
    const widths = head.map((h, i) => (Array.isArray(s.widths) && s.widths[i] ? s.widths[i] : Math.max(8, Math.min(48, textLen(h) + 2))));
    if (!s.widths) {
      // 너비 — 머리와 앞 500줄의 글자 수(상한 48)
      for (const row of rows.slice(0, 500)) {
        for (let i = 0; i < head.length; i++) widths[i] = Math.max(widths[i], Math.min(48, textLen(valOf(row?.[i])) + 2));
      }
    }
    for (let ri = 0; ri < rows.length; ri++) {
      const src = Array.isArray(rows[ri]) ? rows[ri] : [];
      const r = ws.addRow(head.map((_, i) => cellValue(valOf(src[i]))));
      const zebra = ri % 2 === 1;
      for (let i = 0; i < head.length; i++) {
        const c = r.getCell(i + 1);
        const raw = src[i];
        const v = c.value;
        const t = isObj(raw) && raw.tone ? TONE[raw.tone] : null;
        let bg = zebra ? PAL.zebra : null;
        if (t?.bg) bg = t.bg;
        if (v === DASH) c.font = { color: { argb: PAL.faint } };
        if (t?.font) c.font = t.font;
        if (typeof v === 'number') { c.numFmt = numFmtOf(v); c.alignment = { horizontal: 'right' }; }
        if (isObj(raw) && raw.link && nameMap.has(raw.link)) {
          c.value = { text: String(v), hyperlink: `#'${nameMap.get(raw.link).replace(/'/g, "''")}'!A1` };
          c.font = { color: { argb: 'FF1D4ED8' }, underline: true };
        }
        if (bg) c.fill = fill(bg);
        c.border = BORDER;
      }
    }
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    if (head.length && rows.length) ws.autoFilter = { from: { row: top + 1, column: 1 }, to: { row: top + 1, column: head.length } };
  }
  if (!sheets.length) wb.addWorksheet('빈 파일').addRow(['담을 내용이 없습니다.']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/* ── 워커 실행(메인 스레드를 막지 않게 — usageXlsx.renderUsageWorkbook 과 같은 모양) ─────────────────────── */
const READY_TIMEOUT_MS = 60_000;
/** 워커로 보낼 때 한 메시지의 줄 수 — postMessage 의 복제는 메인 스레드에서 동기다(반증 2회차 N13 — 13만 줄 한 번에 444ms). 조각 사이에 양보한다. */
export const POST_ROWS = 2_000;
import { yieldTurn } from '../util/timeSlice.js';   // 공용 양보 줄(직접 setImmediate 금지 — test/yieldQueueAll3800)
const yieldNow = () => yieldTurn();
/** 표 사양을 조각 메시지로(머리 · 시트 머리 · 줄 조각 · 만들기). 순수 — 시험이 조각 크기를 본다. */
export function* specMessages(spec, rowsPer = POST_ROWS) {
  const { sheets = [], ...rest } = spec || {};
  yield { type: 'begin', spec: { ...rest, sheets: [] } };
  for (const sh of sheets) {
    const { rows = [], ...head } = sh || {};
    yield { type: 'sheet', sheet: { ...head, rows: [] } };
    for (let i = 0; i < rows.length; i += rowsPer) yield { type: 'rows', rows: rows.slice(i, i + rowsPer) };
  }
  yield { type: 'build' };
}
let _workerUrl = new URL('./tableXlsxWorker.js', import.meta.url);
/** 테스트 전용 — 띄우지 못하는 가짜 워커로 인라인 경로를 확인한다. */
export function _setTableXlsxWorkerUrlForTest(url) { _workerUrl = url || new URL('./tableXlsxWorker.js', import.meta.url); }
const codedError = (code, message) => Object.assign(new Error(message), { code });

/**
 * 표 사양 → .xlsx 바이트(워커 스레드). 워커를 띄우지 못하면 메인에서 만든다(콘솔에 사유).
 * @returns {Promise<{buffer:Buffer, mode:'worker'|'inline', reason?:string}>}
 */
export async function renderTableWorkbook(spec, { timeoutMs, signal = null } = {}) {
  if (signal?.aborted) throw codedError('aborted', '작업을 멈췄습니다.');
  if (String(process.env.ASSET_MAIL_XLSX_WORKER ?? '1').trim() === '0') return { buffer: await buildTableWorkbook(spec), mode: 'inline', reason: 'disabled' };
  const limit = deadlineMs(timeoutMs ?? process.env.ASSET_MAIL_XLSX_TIMEOUT_MS ?? 300_000, 300_000);
  let worker;
  try { worker = new Worker(_workerUrl); } catch (err) {
    console.warn(`[asset-mail] 엑셀 워커를 띄우지 못했습니다(${err.message}) — 메인 스레드에서 만듭니다.`);
    return { buffer: await buildTableWorkbook(spec), mode: 'inline', reason: 'spawn-failed' };
  }
  let ready = false; let settled = false; let timer = null; let readyTimer = null;
  const outcome = await new Promise((resolve) => {
    const onAbort = () => finish({ err: codedError('aborted', '작업을 멈췄습니다.') });
    function finish(v) {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearTimeout(readyTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      worker.removeAllListeners('message'); worker.removeAllListeners('error'); worker.removeAllListeners('exit');
      worker.on('error', () => {});
      worker.terminate().catch(() => {});
      resolve(v);
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    readyTimer = setTimeout(() => finish({ startFailed: `기동 ${Math.round(READY_TIMEOUT_MS / 1000)}초 안에 준비되지 않음` }), READY_TIMEOUT_MS);
    timer = setTimeout(() => finish({ err: codedError('timeout', `엑셀 생성이 ${Math.round(limit / 1000)}초 안에 끝나지 않아 멈췄습니다.`) }), limit);
    worker.on('message', (msg) => {
      if (msg?.type === 'ready') {
        ready = true; clearTimeout(readyTimer);
        (async () => {
          try {
            for (const m of specMessages(spec)) {
              if (settled) return;
              worker.postMessage(m);
              if (m.type === 'rows') await yieldNow();
            }
          } catch (err) { finish({ err: codedError('worker-error', `엑셀 워커로 보내지 못했습니다: ${String(err?.message || err).slice(0, 300)}`) }); }
        })();
        return;
      }
      if (msg?.type === 'done' && msg.buf instanceof ArrayBuffer) return finish({ buffer: Buffer.from(msg.buf) });
      if (msg?.type === 'error') return finish({ err: codedError('worker-error', `엑셀 생성 실패: ${String(msg.message || '알 수 없는 오류').slice(0, 300)}`) });
    });
    worker.on('error', (err) => {
      if (!ready) return finish({ startFailed: err?.message || String(err) });
      const oom = err?.code === 'ERR_WORKER_OUT_OF_MEMORY';
      finish({ err: codedError(oom ? 'worker-oom' : 'worker-error', oom ? '엑셀 워커가 메모리 한도를 넘어 끝났습니다(포탈은 영향 없음).' : `엑셀 워커 오류: ${String(err?.message || err).slice(0, 300)}`) });
    });
    worker.on('exit', (code) => {
      if (!ready) return finish({ startFailed: `기동 중 종료(코드 ${code})` });
      finish({ err: codedError('worker-exit', `엑셀 워커가 결과 없이 끝났습니다(코드 ${code}).`) });
    });
  });
  if (outcome.startFailed != null) {
    if (signal?.aborted) throw codedError('aborted', '작업을 멈췄습니다.');
    console.warn(`[asset-mail] 엑셀 워커를 띄우지 못했습니다(${outcome.startFailed}) — 메인 스레드에서 만듭니다.`);
    return { buffer: await buildTableWorkbook(spec), mode: 'inline', reason: 'spawn-failed' };
  }
  if (outcome.err) throw outcome.err;
  return { buffer: outcome.buffer, mode: 'worker' };
}
