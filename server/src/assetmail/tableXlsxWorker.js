/**
 * 인프라 자산 메일 표 엑셀 워커 — 워크북 조립 · 직렬화를 메인 이벤트 루프 밖에서 한다(storage/usageXlsxWorker.js 와 같은 모양 · 같은 이유:
 * exceljs writeBuffer 는 쪼갤 수 없는 동기 코드라 큰 표에서 메인이 멈춘다). 메인과 **같은 buildTableWorkbook** 을 쓴다.
 * 메시지(메인 → 워커): { type:'begin', spec } → { type:'sheet', sheet } → { type:'rows', rows }… → { type:'build' }
 *   (반증 2회차 N13 — 큰 표를 한 메시지로 보내면 복제가 메인 스레드를 막는다 · tableXlsx.specMessages) · 옛 모양 { type:'build', spec } 도 받는다.
 * (워커 → 메인): { type:'ready' } · { type:'done', buf } · { type:'error', message }
 */
import { parentPort } from 'node:worker_threads';
import { buildTableWorkbook } from './tableXlsx.js';

let cur = null;
let broken = '';   // 순서가 어긋난 조각(begin 없이 sheet · sheet 없이 rows) — 빈 엑셀을 '성공' 으로 돌려주지 않고 오류로(반증 3회차 참고)
parentPort.on('message', async (msg) => {
  if (msg?.type === 'begin') { cur = { ...(msg.spec || {}), sheets: [] }; broken = ''; return; }
  if (msg?.type === 'sheet') { if (cur) cur.sheets.push({ ...(msg.sheet || {}), rows: [] }); else broken = 'begin 없이 sheet'; return; }
  if (msg?.type === 'rows') {
    const sh = cur?.sheets[cur.sheets.length - 1];
    if (sh && Array.isArray(msg.rows)) for (const r of msg.rows) sh.rows.push(r);
    else broken = 'sheet 없이 rows';
    return;
  }
  if (msg?.type !== 'build') return;
  try {
    if (!msg.spec && (broken || !cur)) throw new Error(`엑셀 조각 순서가 어긋났습니다(${broken || 'begin 없음'})`);
    const b = await buildTableWorkbook(msg.spec || cur);
    cur = null;
    const ab = (b.byteOffset === 0 && b.buffer.byteLength === b.byteLength) ? b.buffer : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    parentPort.postMessage({ type: 'done', buf: ab }, [ab]);
  } catch (err) {
    parentPort.postMessage({ type: 'error', message: String(err?.message || err) });
  }
});

parentPort.postMessage({ type: 'ready' });
