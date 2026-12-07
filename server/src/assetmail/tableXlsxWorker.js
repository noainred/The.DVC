/**
 * 인프라 자산 메일 표 엑셀 워커 — 워크북 조립 · 직렬화를 메인 이벤트 루프 밖에서 한다(storage/usageXlsxWorker.js 와 같은 모양 · 같은 이유:
 * exceljs writeBuffer 는 쪼갤 수 없는 동기 코드라 큰 표에서 메인이 멈춘다). 메인과 **같은 buildTableWorkbook** 을 쓴다.
 * 메시지(메인 → 워커): { type:'build', spec } · (워커 → 메인): { type:'ready' } · { type:'done', buf } · { type:'error', message }
 */
import { parentPort } from 'node:worker_threads';
import { buildTableWorkbook } from './tableXlsx.js';

parentPort.on('message', async (msg) => {
  if (msg?.type !== 'build') return;
  try {
    const b = await buildTableWorkbook(msg.spec);
    const ab = (b.byteOffset === 0 && b.buffer.byteLength === b.byteLength) ? b.buffer : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    parentPort.postMessage({ type: 'done', buf: ab }, [ab]);
  } catch (err) {
    parentPort.postMessage({ type: 'error', message: String(err?.message || err) });
  }
});

parentPort.postMessage({ type: 'ready' });
