/**
 * rack/roomXlsx.js — 랙 실장도 전산실 엑셀(사용자 엑셀 실장도와 같은 꼴).
 *
 * 26회차 R26L-1(재현 — routes/api/rack.js 에서 옮김): 시트 조립은 랙마다 양보했지만 마지막 직렬화(writeBuffer — 시트 XML · 압축)는 쪼갤 수 없는 동기 코드라
 *   랙 400대(전산실 상한)에서 메인 이벤트 루프가 0.6~0.9초 멈췄다(라우트 경유 0.59~0.91초 — C4 의 '다른 요청을 붙잡지 않게' 가 직렬화에는 지켜지지 않았다).
 *   이제 조립 · 직렬화를 공용 엑셀 워커(util/xlsxWorkerRun.js · 워커 파일 roomXlsxWorker.js)에서 한다 — 결과 파일은 같은 buildRoomXlsx 가 만든다.
 *   끄는 길 env RACK_XLSX_WORKER=0 · 시한 RACK_XLSX_TIMEOUT_MS(기본 5분). 워커를 띄우지 못하면 메인에서 만든다(경고 — 예전 동작).
 *   워커는 라우터를 불러오지 않는다(원장 · 설정을 여는 모듈을 워커에 싣지 않게) — 그래서 이 파일로 옮겼다. 라우터는 같은 이름을 다시 내보낸다(기존 시험).
 */
import ExcelJS from 'exceljs';
import { todayStamp } from '../util/dayKey.js';
import { runXlsxWorker } from '../util/xlsxWorkerRun.js';
import { cutUnits } from '../util/cutUnits.js';

/**
 * 엑셀 시트 이름 — 금지 글자(\\ / ? * [ ] :) · 앞뒤 작은따옴표 · 예약어 'History' 를 피하고 31자로 자른다(반증 F2 — 그런 전산실 이름이면 내보내기가 500 이었다).
 */
const sheetEdge = (c) => c === "'" || /\s/u.test(c);
/** 앞뒤의 작은따옴표 · 공백을 함께 걷는다(엑셀은 시트 이름의 처음 · 끝 글자가 작은따옴표면 거부한다). */
export function trimSheetEdges(s) {
  let a = 0; let b = s.length;
  while (a < b && sheetEdge(s[a])) a += 1;
  while (b > a && sheetEdge(s[b - 1])) b -= 1;
  return s.slice(a, b);
}
export function sheetNameOf(name) {
  // 48회차 R48L-1(재현): 31자로 자른 자리가 서로게이트 쌍 가운데면 엑셀 탭에 '�' 가 나왔다(원장 · 화면은 이모지 그대로) — 자르기는 `util/cutUnits.js`(워커가 싣는 모듈 목록 — 의존 없는 모듈) 로.
  // 48회차 R48L-3(L 재현 · 11-20 부터): 따옴표를 뺀 **뒤에** 공백을 다듬어, 자른 끝이 "' "(따옴표 + 공백)이면 끝에 따옴표가 남았다 — exceljs 가 던져 엑셀이 500.
  //   앞뒤의 따옴표 · 공백을 함께 걷는다(어느 쪽이 먼저 와도 · 둘이 섞여도).
  let s = trimSheetEdges(cutUnits(trimSheetEdges(String(name || '').replace(/[\\/?*[\]:]/g, ' ')), 31));
  if (!s) s = '전산실';
  if (s.toLowerCase() === 'history') s = `전산실 ${s}`;
  return cutUnits(s, 31);
}

/**
 * 49회차 R49L-2(L 재현 · 11-20 엑셀 내보내기부터): XML 1.0 이 금지한 글자(비문자 U+FFFE · U+FFFF · 짝 없는 서로게이트 · 탭 · 줄바꿈 밖의 C0 제어)가 이름에 있으면
 *   exceljs 가 그대로 적어 200 으로 내려간 파일이 열리지 않았다(시트 이름 '2:125 disallowed character' · 칸). 정리(`layout.js cleanText`)는 비문자를 남긴다 —
 *   화면에는 보이는 네모로 그려져(Chromium 실측 8px) 가림과 무관하다. 엑셀로 나가는 글만 여기서(보기 전체를 한 번) 거른다 — 이미 저장된 행에도 닿는다.
 */
const XML_BAD = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
export const xmlSafe = (s) => (typeof s === 'string' ? s.replace(XML_BAD, '') : s);
function xmlSafeDeep(v) {
  if (typeof v === 'string') return xmlSafe(v);
  if (Array.isArray(v)) return v.map(xmlSafeDeep);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = xmlSafeDeep(x); return o; }
  return v;
}

const fmtU = (p) => `U${p.uStart}${p.uSize > 1 ? `–${p.uStart + p.uSize - 1}` : ''}`;
/** 엑셀 장비 칸의 식별 줄(모델 / 시리얼 / 추가 시리얼 / 호스트 이름) — 전면 칸과 후면 줄이 같은 함수를 쓴다(1회차 점검 정확성 3: 후면 줄에 추가 시리얼이 빠졌다). */
const placeIdLine = (p) => [p.model, p.serial, ...(p.extraSerials || []), p.link?.hostname || ''].filter(Boolean).join(' / ');

/**
 * 시트 하나에 그리는 랙 수(점검 C4 — 측정): ExcelJS 의 mergeCells 는 병합마다 그 시트의 기존 병합 전부와 겹침을 검사해 비용이 병합 수의 제곱이다.
 * 랙 300개를 한 시트에 그리면 중앙 이벤트 루프가 약 21초 멈췄다(랙당 병합 약 55회). 시트를 RACKS_PER_SHEET 대씩 나누고 랙마다 양보한다.
 */
export const RACKS_PER_SHEET = 12;
/** 나눈 시트 이름 — 전산실 이름 뒤에 랙 번호 범위(31자 · 금지 글자 규칙은 sheetNameOf). 시트가 하나면 예전처럼 전산실 이름만. */
export function sheetNamesOf(roomName, rackCount, per = RACKS_PER_SHEET) {
  const n = Math.max(1, Math.ceil(rackCount / per));
  if (n === 1) return [sheetNameOf(roomName)];
  const out = [];
  for (let k = 0; k < n; k += 1) {
    const tail = ` ${k * per + 1}-${Math.min(rackCount, (k + 1) * per)}`;
    out.push(sheetNameOf(`${cutUnits(sheetNameOf(roomName), 31 - tail.length).trim()}${tail}`));
  }
  return out;
}
const yieldTurn = () => new Promise((r) => setImmediate(r));

// 19회차 반증 W19-1(재현): 실서비스 화면은 데모(mock) 자료에 '데모' 배지를 다는데 엑셀은 같은 장비를 실제 장비처럼 적었다(포탈 밖으로 나가는 산출물) —
//   응답과 같은 표시(`applyDemoMarks` 의 demo)를 칸에 적는다. mock 이면 표시가 없다(원장 전부가 데모 — 화면과 같다).
const DEMO_CELL = ' (데모)';
const demoNoteOf = (view) => {
  const n = (view.places || []).filter((p) => p.demo).length + (view.racks || []).filter((r) => r.demo).length;
  return n || view.room?.demo || view.site?.demo ? ' — 데모(mock) 자료가 섞여 있습니다((데모) 표시)' : '';
};
export async function buildRoomXlsx(view0, { stamp = null } = {}) {
  const view = xmlSafeDeep(view0);   // 49회차 R49L-2 — 시트 이름 · 칸 · 머리 칸 모두 이 보기에서 나온다
  const day = stamp || todayStamp();   // 워커 경로는 메인이 정한 날짜를 받는다(워커의 env 사본과 갈리지 않게 — 26회차)
  const wb = new ExcelJS.Workbook();
  wb.creator = 'THE DAVINCI';
  const names = sheetNamesOf(view.room.name, view.racks.length);
  const thin = { style: 'thin', color: { argb: 'FF808080' } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const COLS = 5; const GAP = 1;
  let ws = null;
  for (const [idx, rack] of view.racks.entries()) {
    const i = idx % RACKS_PER_SHEET;
    if (i === 0 || !ws) {
      ws = wb.addWorksheet(names[Math.floor(idx / RACKS_PER_SHEET)]);
      ws.getCell(1, 1).value = `${view.corp.name} › ${view.site.name} › ${view.room.name} — 랙 실장도(포탈 원장 · ${day})${demoNoteOf(view)}`;
      ws.getCell(1, 1).font = { bold: true, size: 12 };
    }
    if (idx) await yieldTurn();   // 랙마다 양보 — 큰 전산실 내보내기가 다른 요청을 붙잡지 않게
    const c0 = 1 + i * (COLS + GAP);
    const H = rack.heightU;
    ws.getColumn(c0).width = 5; ws.getColumn(c0 + 1).width = 40; ws.getColumn(c0 + 2).width = 8; ws.getColumn(c0 + 3).width = 10; ws.getColumn(c0 + 4).width = 10;
    ws.getColumn(c0 + COLS).width = 3;
    ws.mergeCells(3, c0, 3, c0 + COLS - 1);
    const title = ws.getCell(3, c0);
    title.value = `${rack.name}${rack.role ? ` ${rack.role}` : ''}${rack.row ? ` · ${rack.row} 줄` : ''}${rack.demo ? DEMO_CELL : ''}`;
    title.font = { bold: true, size: 12 }; title.alignment = { horizontal: 'center' }; title.border = box;
    ['U', '장비', '무게(kg)', '운전전력(W)', '정격전력(W)'].forEach((h, k) => {
      const c = ws.getCell(4, c0 + k); c.value = h; c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF000000' } }; c.alignment = { horizontal: 'center' }; c.border = box;
    });
    const rowOfU = (u) => 5 + (H - u);
    for (let u = H; u >= 1; u -= 1) {
      const r = rowOfU(u);
      ws.getCell(r, c0).value = u; ws.getCell(r, c0).alignment = { horizontal: 'center' };
      for (let k = 0; k < COLS; k += 1) ws.getCell(r, c0 + k).border = box;
    }
    const mine = view.places.filter((p) => p.rackId === rack.id);
    const front = mine.filter((p) => p.face !== 'rear');
    for (const p of front) {
      const top = rowOfU(p.uStart + p.uSize - 1); const bot = rowOfU(p.uStart);
      const cells = [c0 + 1, c0 + 2, c0 + 3, c0 + 4];
      if (bot > top) for (const c of cells) ws.mergeCells(top, c, bot, c);
      const lines = [p.label || '', placeIdLine(p)].filter(Boolean);
      const cell = ws.getCell(top, c0 + 1);
      cell.value = `${lines.join('\n')}${p.face === 'front' ? ' (앞 반깊이)' : ''}${p.demo ? DEMO_CELL : ''}`;
      cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9D9D9' } };
      cell.font = { bold: true };
      [p.weightKg, p.opW, p.ratedW].forEach((v, k) => { const x = ws.getCell(top, c0 + 2 + k); x.value = v ?? null; x.alignment = { vertical: 'middle', horizontal: 'right' }; });
    }
    let r = rowOfU(1) + 1;
    const t = rack.totals;
    const part = (n, read) => (read < n ? ` (${n}대 중 ${read}대)` : '');
    const sumRow = (label, value) => {
      ws.mergeCells(r, c0, r, c0 + 2);
      const a = ws.getCell(r, c0); a.value = label; a.alignment = { horizontal: 'center' }; a.border = box;
      ws.mergeCells(r, c0 + 3, r, c0 + 4);
      const b = ws.getCell(r, c0 + 3); b.value = value; b.alignment = { horizontal: 'right' }; b.border = box;
      r += 1;
    };
    sumRow(`실장율(N/${H})`, t.usePct == null ? '—' : `${t.usePct}% (${t.usedU}U)`);
    sumRow('전력량 합계(운전)', t.opW == null ? '—' : `${t.opW} W${part(t.devices, t.opRead)}`);
    sumRow('전력량 합계(정격)', t.ratedW == null ? '—' : `${t.ratedW} W${part(t.devices, t.ratedRead)}`);
    sumRow('장비 무게 합계', t.weightKg == null ? '—' : `${t.weightKg} kg${part(t.devices, t.weightRead)}`);
    sumRow('세로 PDU(A · B 계통)', `A ${rack.pduA} · B ${rack.pduB}`);
    const rear = mine.filter((p) => p.face === 'rear');
    for (const p of rear) {
      const vals = [p.weightKg != null ? `${p.weightKg} kg` : '', p.opW != null ? `운전 ${p.opW} W` : '', p.ratedW != null ? `정격 ${p.ratedW} W` : ''].filter(Boolean).join(' · ');
      sumRow(`후면 ${fmtU(p)}`, [[p.label, placeIdLine(p)].filter(Boolean).join(' / ') + (p.demo ? DEMO_CELL : ''), vals].filter(Boolean).join(' — '));
    }
  }
  if (!ws) {   // 랙이 없는 전산실도 제목 시트 하나는 남긴다(예전 동작)
    ws = wb.addWorksheet(names[0]);
    ws.getCell(1, 1).value = `${view.corp.name} › ${view.site.name} › ${view.room.name} — 랙 실장도(포탈 원장 · ${day})${demoNoteOf(view)}`;
    ws.getCell(1, 1).font = { bold: true, size: 12 };
  }
  return wb.xlsx.writeBuffer();
}

/**
 * 워커로 넘길 보기 — 엑셀이 읽는 칸만(구조적 복제(structured clone)는 메인 스레드에서 돈다 · 연결 정보 · 하드웨어 요약 같은 큰 칸을 싣지 않는다).
 * 칸을 더 읽게 buildRoomXlsx 를 고치면 여기에도 넣는다 — 시험(rackXlsxWorker1208)이 '전체 보기 = 줄인 보기' 를 셀 단위로 대조한다.
 */
export function xlsxViewOf(view) {
  const v = view || {};
  const pick = (o, keys) => { const out = {}; for (const k of keys) if (o && o[k] !== undefined) out[k] = o[k]; return out; };
  return {
    corp: pick(v.corp, ['name']), site: pick(v.site, ['name', 'demo']), room: pick(v.room, ['name', 'demo']),
    racks: (v.racks || []).map((r) => ({ ...pick(r, ['id', 'name', 'role', 'row', 'demo', 'heightU', 'pduA', 'pduB']), totals: { ...(r?.totals || {}) } })),
    places: (v.places || []).map((p) => ({
      ...pick(p, ['rackId', 'face', 'uStart', 'uSize', 'label', 'model', 'serial', 'demo', 'weightKg', 'opW', 'ratedW']),
      extraSerials: Array.isArray(p?.extraSerials) ? [...p.extraSerials] : [],
      link: p?.link?.hostname ? { hostname: p.link.hostname } : null,
    })),
  };
}
/** 워커 입구 — payload = { view(xlsxViewOf), stamp }. */
export async function buildRoomXlsxPayload(payload) {
  const p = payload || {};
  const out = await buildRoomXlsx(p.view, { stamp: p.stamp });
  return { buffer: Buffer.isBuffer(out) ? out : Buffer.from(out), meta: { racks: (p.view?.racks || []).length } };
}
let _workerUrl = new URL('./roomXlsxWorker.js', import.meta.url);
/** 시험 전용 — 띄우지 못하는 가짜 워커로 인라인 경로를 확인한다. */
export function _setRackXlsxWorkerUrlForTest(url) { _workerUrl = url || new URL('./roomXlsxWorker.js', import.meta.url); }
let lastRenderMode = null;
/** 마지막 생성이 워커였는가(시험 · 진단). */
export const rackXlsxLastRenderMode = () => lastRenderMode;
/** 라우트 입구 — 워커에서 만들고(못 띄우면 메인) Buffer 를 돌려준다. 요청이 끊기면(signal) code 'aborted' 로 던진다. */
export async function renderRoomXlsx(view, { signal = null } = {}) {
  const r = await runXlsxWorker({
    workerUrl: _workerUrl, payload: { view: xlsxViewOf(view), stamp: todayStamp() }, inline: buildRoomXlsxPayload, signal, tag: 'rack-xlsx',
    timeoutMs: process.env.RACK_XLSX_TIMEOUT_MS ?? 300_000,   // 해석 · 상하한은 runXlsxWorker 의 deadlineMs
    disabled: String(process.env.RACK_XLSX_WORKER ?? '1').trim() === '0',
  });
  lastRenderMode = r.mode;
  return r.buffer;
}
