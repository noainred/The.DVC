/**
 * ossec/appVersion.js — 디스크의 앱 판(server/package.json). 포탈(통신 판 대조)과 보안 서비스(판 바뀜 감시)가 같이 쓴다(leaf).
 * 못 읽으면 null — 업그레이드가 폴더를 바꾸는 순간 잠깐 없을 수 있다(판이 바뀐 것으로 치지 않는다).
 */
import fs from 'node:fs';

const PKG_URL = new URL('../../package.json', import.meta.url);
export function readAppVersion(url = PKG_URL) {
  try { const v = JSON.parse(fs.readFileSync(url, 'utf8')).version; return typeof v === 'string' && v ? v : null; } catch { return null; }
}
