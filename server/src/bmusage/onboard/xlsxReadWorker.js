/**
 * bmusage/onboard/xlsxReadWorker.js — 올린 엑셀을 메인 이벤트 루프 밖에서 읽는 작업자(importParse.js readXlsx). 상한 점검은 메인이 먼저 했다. 파일은 이 스레드의 메모리에만 있고, 읽고 나면 스레드째 끝난다(util/xlsxWorkerRun.js).
 */
import { parentPort } from 'node:worker_threads';
import { serveXlsxWorker } from '../../util/xlsxWorkerRun.js';
import { packXlsx } from './importParse.js';

serveXlsxWorker(parentPort, ({ buf, typed }) => packXlsx(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength), typed));
