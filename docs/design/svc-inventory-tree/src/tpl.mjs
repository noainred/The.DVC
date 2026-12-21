// 공용 틀 — body.html 의 <!--ICONS--> 자리에 아이콘마다 <sc-if> + 문자 그대로의 SVG 를 넣는다(아이콘 경로는 logic.js ic() 하나에서 읽는다).
// logic.js 의 __INIT__ · __CFG__ · __DATA__ 자리는 logicFor 하나가 채운다(데이터는 src/data.json — 목 서버 v3.115.0 응답을 간추린 것).
import fs from 'node:fs';
const SRC = new URL('.', import.meta.url).pathname;
export const cssSrc = () => fs.readFileSync(SRC + 'style.css', 'utf8').trim();
const dataSrc = () => fs.readFileSync(SRC + 'data.json', 'utf8').trim();
export function logicFor(init, cfg) {
  const d = dataSrc();
  return fs.readFileSync(SRC + 'logic.js', 'utf8').trim().replace('__INIT__', () => JSON.stringify(init)).replace('__CFG__', () => JSON.stringify(cfg)).replace('__DATA__', () => d);
}
export function component(init, cfg, props = {}) {
  class DCLogic { constructor() { this.props = {}; } setState(p) { this.state = { ...this.state, ...(typeof p === 'function' ? p(this.state) : p) }; } }
  const C = new Function('DCLogic', logicFor(init, cfg) + '\nreturn Component;')(DCLogic);
  const c = new C(); c.props = props; return c;
}
export function bodyHtml() {
  const I = component({}, { variant: 'A', narrow: false, mode: 'app', tag: '' }).ic();
  const icons = Object.keys(I).filter((k) => !['r', 'd', 'none'].includes(k)).map((k) => `<sc-if value="{{ row.i.${k} }}" hint-placeholder-val="{{ ${k === 'folder'} }}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[k]}"></path></svg></sc-if>`).join('');
  const b = fs.readFileSync(SRC + 'body.html', 'utf8').trim();
  if (!b.includes('<!--ICONS-->')) throw new Error('no ICONS slot');
  return b.replace('<!--ICONS-->', icons);
}
