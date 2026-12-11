/**
 * ossec/service/stallWatch.js — 보안 서비스의 **이벤트 루프 멈춤 감시**(반증 10회차 S10-5).
 *
 * 운영의 유일한 길(격리 단위 vmware-portal-sec.service)은 `Restart=always` 라 프로세스가 **끝났을 때만** 다시 뜬다 — 살아 있으나 걸린(이벤트 루프가
 * 돌지 않는) 서비스는 그대로 남아 OS 보안 화면이 503 이고 사람이 systemctl restart 를 해야 했다(데모 자식에만 감독기의 걸림 감시가 있었다).
 *
 * 방식: 본 스레드가 STALL_BEAT_MS 마다 단조 시계(hrtime — 벽시계가 뛰어도 흔들리지 않는다) 값을 공유 메모리에 적고, 워커 스레드가 STALL_POLL_MS 마다 본다.
 * 마지막 심박이 STALL_MS 보다 오래되면 표준 오류에 한 줄(fs.writeSync — 걸린 본 스레드를 거치지 않는다)을 쓰고 프로세스에 SIGKILL 을 보낸다
 * (걸린 본 스레드는 SIGTERM 처리기를 돌리지 못한다) → systemd(Restart=always) · 감독기가 다시 띄운다.
 * 거짓 끝냄 막기: 감시 자신의 차례도 늦었으면(프로세스 · VM 이 통째로 멈췄다 풀림 — 두 스레드가 같이 멈춤) 그 차례는 판단하지 않는다.
 * STALL_MS 는 서비스의 가장 긴 동기 작업(조회 · 다시 판정 조각 · 정리 조각 — 수백 ms)보다 훨씬 길다.
 */
import { Worker } from 'node:worker_threads';

export const STALL_MS = 60_000;
export const STALL_POLL_MS = 5_000;
export const STALL_BEAT_MS = 1_000;

const WORKER_SRC = `
const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const cell = new BigInt64Array(workerData.sab);
const ms = () => process.hrtime.bigint() / 1000000n;
let prev = ms();
setInterval(() => {
  const t = ms();
  const selfGap = Number(t - prev); prev = t;
  if (selfGap > workerData.pollMs * 3) return;
  const gap = Number(t - Atomics.load(cell, 0));
  if (gap <= workerData.stallMs) return;
  try { fs.writeSync(2, '[ossec] 이벤트 루프가 ' + Math.round(gap / 1000) + '초 동안 돌지 않아(걸림) 프로세스를 끝냅니다 — systemd(Restart=always)가 다시 띄웁니다\\n'); } catch {}
  try { process.kill(workerData.pid, workerData.signal); } catch {}
}, workerData.pollMs);
`;

/**
 * 감시를 시작한다(서비스 진입점에서 한 번). 워커 · 심박 타이머는 프로세스를 붙들지 않는다(unref).
 * @returns {{ stop: () => void }}
 */
export function startStallWatch({ stallMs = STALL_MS, pollMs = STALL_POLL_MS, beatMs = STALL_BEAT_MS, signal = 'SIGKILL', pid = process.pid } = {}) {
  const sab = new SharedArrayBuffer(8);
  const cell = new BigInt64Array(sab);
  const beat = () => { Atomics.store(cell, 0, process.hrtime.bigint() / 1_000_000n); };
  beat();
  const t = setInterval(beat, beatMs);
  t.unref?.();
  const w = new Worker(WORKER_SRC, { eval: true, workerData: { sab, stallMs, pollMs, signal, pid } });
  w.unref();
  w.on('error', (e) => { try { process.stderr.write(`[ossec] 멈춤 감시를 띄우지 못했습니다: ${String(e?.message || e).slice(0, 160)}\n`); } catch { /* 출력 없음 */ } });
  return { stop() { clearInterval(t); w.terminate().catch(() => {}); } };
}
