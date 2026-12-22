/** util/josa.js — 이름 뒤에 붙는 조사(이/가 · 을/를 · 으로/로). 화면(web/src/views/tools/svcTree/svcSetText.js 의 tailOf)과 같은 판정이다 — server/test/josa.test.js 가 같은 입력으로 맞춘다. */
const DIGIT = ['', 'l', '', 'n', '', '', 'n', 'l', 'l', ''];   // 끝 숫자를 읽은 소리 — 영(ㅇ)은 아래에서 따로
/** 끝소리: '' 받침 없음 · 'l' ㄹ 받침 · 'n' 그 밖의 받침. 영문은 읽는 소리를 어림한다(Backup → 업 · Network → 크 · Storage → 지). */
export function tailOf(word) {
  const w = String(word || '').slice(-200).replace(/[^0-9A-Za-z\uac00-\ud7a3]+$/u, '').slice(-24); if (!w) return ''; const c = w[w.length - 1];
  if (c >= '\uac00' && c <= '\ud7a3') { const j = (c.charCodeAt(0) - 0xac00) % 28; return j === 0 ? '' : j === 8 ? 'l' : 'n'; }
  if (c >= '0' && c <= '9') return c === '0' ? 'n' : DIGIT[Number(c)];
  const letters = /[A-Za-z]+$/.exec(w)[0];
  if (letters.length === 1 || letters === letters.toUpperCase()) return c === 'L' || c === 'l' || c === 'R' || c === 'r' ? 'l' : /[MNmn]/.test(c) ? 'n' : '';   // 한 글자씩 읽는 말(DB · VDI)
  const s = letters.toLowerCase(); const last = s[s.length - 1]; const prev = s[s.length - 2];
  if (last === 'e' && /[lmn]/.test(prev)) return prev === 'l' ? 'l' : 'n';   // File · Time · Machine
  if (last === 'l') return 'l'; if (last === 'm' || last === 'n' || s.endsWith('ng')) return 'n';
  if (/[pbtk]/.test(last) && (/[aeiou]/.test(prev) || prev === last || s.endsWith('ck'))) return 'n';   // Web · Net · App · Stack
  return '';
}
/** 조사 붙이기 — josa('10.Backup', '을', '를') → '을'. '으로/로' 는 ㄹ 받침이면 '로'. */
export function josa(word, withTail, noTail) { const t = tailOf(word); return !t || (t === 'l' && withTail === '으로') ? noTail : withTail; }
/** ‘이름’ 뒤에 조사까지 — q('10.Backup', '이', '가'). */
export const q = (name, a, b) => `‘${name}’${a ? ` ${josa(name, a, b)}` : ''}`;
