/**
 * idracHostView.js — iDRAC 상세 창의 '접속 주소' 한 칸(머리 배지 · 버전 탭이 같은 판정을 쓴다 · vitest `rackR69Wfix1221`).
 *   69회차 R69W-3(W 재현 · 낮음 — 68회차 R68W-1 의 남은 자리): 랙 · 서버 폴더 화면은 비정규 IPv4('192.168.001.010' — 브라우저는 8진으로 192.168.1.8)에 링크를 만들지 않게 고쳤지만
 *   이 창의 두 링크는 적힌 글자 그대로 `https://` 를 붙여 **다른 장비**의 로그인 화면으로 보냈다. 판단은 `bmFolders/hwText.js ipv4Noncanon` 하나(사본 금지).
 */
import { ipv4Noncanon, splitHost, IPV4_NONCANON_NOTE } from '../tools/bmFolders/hwText.js';

const MAX_LEN = 300;
const DOTTED = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** @returns {{ text:string, web:string, note:string }} text 빈 글 = 주소 없음 · web 빈 글 = 링크를 만들지 않는다(note 가 까닭) */
export function idracHostView(idracHost) {
  // 자른 글자로 링크를 만들면 적은 것과 다른 주소다(70회차) — 등록 상한(300자)을 넘는 값은 글자만 보인다
  if (String(idracHost || '').length > MAX_LEN) return { text: String(idracHost).slice(0, MAX_LEN), web: '', note: '주소가 너무 길어 링크를 만들지 않습니다.' };
  const text = String(idracHost || '').replace(/^https?:\/\//i, '').replace(/\/{1,300}$/, '');
  if (!text) return { text: '', web: '', note: '' };
  // 이름 부분만(경로 · 사용자 정보를 뗀다) — 브라우저도 이 부분만 주소로 읽는다
  const name = text.split(/[/\\?#]/)[0].split('@').pop();
  if (ipv4Noncanon(name)) return { text, web: '', note: IPV4_NONCANON_NOTE };
  let u; try { u = new URL(`https://${text}`); } catch { return { text, web: '', note: '' }; }
  // 우리가 아는 꼴이 아닌데 브라우저가 IPv4 로 읽는 글자(전각 숫자 등)도 적은 것과 다른 주소일 수 있다 — 링크를 만들지 않는다
  if (!splitHost(name) && DOTTED.test(u.hostname)) return { text, web: '', note: IPV4_NONCANON_NOTE };
  return { text, web: `https://${text}`, note: '' };
}
