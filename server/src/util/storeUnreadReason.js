/**
 * util/storeUnreadReason.js — 두 파일 저장소(서비스 인벤토리 `servicemap/store.js` · 물리서버 폴더 `bmfolders/store.js`)의 못 읽음 사유 문구(순수 — 판정 하나).
 *
 * 화면 반증 11d S11d-4(재현): 두 파일 중 하나는 읽기 오류(권한 · 디스크 — 원본 온전)이고 다른 하나는 손상(형식 오류)이면, 예전 표지는 `readError: true` 하나라
 *   라우트 · 화면이 '손상이 아니고 원본은 그대로 — 초기화할 일이 아닙니다' 라고 말했다(손상 파일에 대해 틀린 말). 표지는 이제 `mixed` · `readFiles` · `corruptFiles` 를 싣고,
 *   문구는 여기 하나에서 고른다(두 라우트가 같은 판정 — 복제 금지). 초기화는 읽기 오류가 남아 있는 동안 거절한다(보수 — 읽히는 원본을 치우지 않게).
 *
 * ⚠ util/ 규약(arch2579): util · node 내장만 import 한다.
 */
import { READ_RETRY_MS } from './jsonFileRead.js';

const names = (a) => (Array.isArray(a) && a.length ? a.map((x) => String(x).slice(0, 80)).join(' · ') : '');
const sec = () => Math.round(READ_RETRY_MS / 1000);

/**
 * 503(registryUnreadable)의 사유 — 읽기 오류 · 섞임만. 손상만이면 null(부르는 쪽의 손상 문구 — 화면마다 조치가 다르다).
 * @param {null|{readError?:boolean, mixed?:boolean, readFiles?:string[], corruptFiles?:string[]}} le  저장소 storeLoadError()
 * @param {string} what  사람이 읽는 이름(예 '서비스 인벤토리 저장소')
 */
export function storeUnreadReason(le, what) {
  if (!le || typeof le !== 'object' || !le.readError) return null;
  const rf = names(le.readFiles);
  if (le.mixed) {
    return `${what} 파일 중 ${rf || '하나'}은(는) 읽지 못했고(읽기 오류 — 원본은 그대로) ${names(le.corruptFiles) || '다른 하나'}은(는) 손상입니다 — `
      + `읽기 오류(파일 권한 · 소유자 · 디스크)를 먼저 고치십시오. ${sec()}초마다 다시 읽고, 읽히면 손상 파일만 남아 백업에서 복원하거나 전체 범위 관리자가 초기화할 수 있습니다.`;
  }
  return `${what} 파일${rf ? `(${rf})` : ''}을 읽지 못했습니다 — 손상이 아니라 원본은 그대로 두었고 ${sec()}초마다 다시 읽습니다(파일 권한 · 소유자 · 디스크를 확인하십시오).`;
}

/** 초기화(store.reset) 409 사유 — 읽기 오류가 하나라도 남아 있는 동안. 없으면 null. */
export function storeResetRefusal(le) {
  if (!le || typeof le !== 'object' || !le.readError) return null;
  if (le.mixed) {
    return `저장소 파일 ${names(le.readFiles) || '하나'}을(를) 읽지 못한 상태(권한 · 디스크)라 지금은 초기화하지 않습니다 — 원본은 그대로입니다. `
      + `읽기 오류를 고치면 ${sec()}초 안에 다시 읽고, 그 뒤 손상 파일(${names(le.corruptFiles) || '나머지'})만 초기화할 수 있습니다.`;
  }
  return `저장소 파일을 읽지 못한 것(권한 · 디스크)이라 초기화하지 않습니다 — 원본은 그대로이고, 고치면 ${sec()}초 안에 다시 읽습니다.`;
}
