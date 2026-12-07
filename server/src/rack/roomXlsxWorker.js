/**
 * 랙 실장도 전산실 엑셀 워커(26회차 R26L-1) — 워크북 조립 · 직렬화를 메인 이벤트 루프 밖에서 한다(util/xlsxWorkerRun.js 머리말).
 * 시트 · 글자는 메인과 같은 buildRoomXlsx 다(결과 파일이 같다).
 */
import { parentPort } from 'node:worker_threads';
import { serveXlsxWorker } from '../util/xlsxWorkerRun.js';
import { buildRoomXlsxPayload } from './roomXlsx.js';

serveXlsxWorker(parentPort, buildRoomXlsxPayload);
