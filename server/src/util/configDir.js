/**
 * util/configDir.js — 설정 폴더 하나(leaf — path · url 만). `config.js` 와 보안 서비스 프로세스(`ossec/service/main.js`)가 같은 값을 쓴다.
 *
 * v3.78(5축 점검 2-2): 보안 서비스가 `config.js` 를 불러오면 그 모듈이 평가 때 `security/secretVault.js` 를 동적으로 불러왔다 —
 * 보안 서비스는 계정 저장소를 불러오지 않는다는 규칙(ossec/CLAUDE.md)을 정적 import 검사가 놓쳤다. 설정 폴더 계산만 여기로 뗐다.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** CONFIG_DIR 이 있으면 그 값, 없으면 server/config(개발 실행). */
export function resolveConfigDir(env = process.env) {
  return env.CONFIG_DIR || path.resolve(SERVER_ROOT, 'config');
}
