/**
 * util/memAvailable.js — 이 서버에서 **지금 새로 쓸 수 있는 메모리**(바이트). 리눅스는 `/proc/meminfo` 의 MemAvailable(커널이 회수 가능한 캐시까지 셈한 값)을 쓴다 —
 * `os.freemem()`(MemFree)은 페이지 캐시를 뺀 값이라 한참 작게 나온다(여유가 있는데 '없다' 고 말하게 된다). 못 읽으면 null(0 이 아니다 — 모름).
 */
import fs from 'node:fs';

/** `/proc/meminfo` 본문 → MemAvailable 바이트 또는 null. (순수) */
export function parseMemAvailable(text) {
  const m = /^MemAvailable:[ \t]{0,40}(\d{1,15})[ \t]{0,8}kB[ \t]{0,8}$/m.exec(String(text ?? '').slice(0, 16_384));
  if (!m) return null;
  const n = Number(m[1]) * 1024;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 지금 쓸 수 있는 메모리(바이트) 또는 null(리눅스가 아니거나 읽지 못함). */
export function memAvailableBytes(file = '/proc/meminfo') {
  try { return parseMemAvailable(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
