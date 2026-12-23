/**
 * backup/keyStoreNow.js — 복원이 합칠 **지금** SSH 키 저장소(ssh-keys.json)의 글자, 또는 합칠 수 없는 까닭. 예약할 때(service.js)와 적용할 때(stagedRestore.js)가 같은 판정을 쓴다.
 *   번들에는 개인키 · 비밀번호가 없어 지금 파일과 합쳐야 한다. 합칠 상대를 못 읽은 것을 ‘없음’ 으로 보면 키가 전부 빠진 파일이 원본 자리를 차지하고도 성공으로 끝난다.
 *   ‘없음’ 은 파일도 보존본도 없을 때뿐이다 — 저장소 로더가 손상본을 옆으로 옮긴 뒤(보존본만 남음)와 0바이트 파일도 손상이다(재현: 거절한 뒤 다시 누르면 통과했다).
 */
import fs from 'node:fs';
import path from 'node:path';
import { corruptOnlyReason } from '../util/registryCore.js';
import { KEY_FILE_NAME, isKeyStoreText } from '../bmusage/onboard/keyBundle.js';

const WHY = '백업에는 개인키 · 비밀번호가 없어 지금 파일과 합쳐야 합니다';
/** @returns {{text:string, issue:string}} issue 가 있으면 이 파일만 복원하지 않는다(지금 파일 · 보존본은 그대로). */
export function keyStoreNow(configDir) {
  const file = path.join(configDir, KEY_FILE_NAME);
  let text = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code !== 'ENOENT') return { text: '', issue: `지금 SSH 키 저장소를 읽지 못해(${String(e?.code || 'read-error').slice(0, 32)}) 복원하지 않았습니다 — ${WHY}(지금 파일이 개인키의 유일한 사본입니다). 파일 권한 · 소유자 · 디스크를 확인한 뒤 다시 복원하세요.` };
  }
  if (text === null) {
    const left = corruptOnlyReason(file); if (!left) return { text: '', issue: '' };   // 정말 없음(재해 복구 · 새 설치)
    const name = /\(([^()]+)\)/.exec(left)?.[1] || `${KEY_FILE_NAME}.corrupt…`;
    return { text: '', issue: `지금 SSH 키 저장소가 손상돼 보존본(${name})만 남아 있어 복원하지 않았습니다 — ${WHY}. 보존본을 고쳐 ${KEY_FILE_NAME} 으로 되돌린 뒤 다시 복원하세요. 보존본을 포기하려면 설정 폴더 밖으로 옮긴 뒤 다시 복원하세요(개인키 · 비밀번호는 다시 등록해야 합니다).` };
  }
  if (!isKeyStoreText(text)) return { text: '', issue: `지금 SSH 키 저장소가 손상돼 복원하지 않았습니다 — ${WHY}. 손상된 파일은 포탈이 보존본(${KEY_FILE_NAME}.corrupt…)으로 남기니 고쳐서 되돌린 뒤 다시 복원하세요.` };
  return { text, issue: '' };
}
