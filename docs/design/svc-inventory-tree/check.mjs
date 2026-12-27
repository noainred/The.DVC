// Node 검사 — 눌러 보는 판의 로직을 스텁 DCLogic 으로 돌린다: 틀의 빈칸이 값에 다 있는지 · 줄을 전부 눌러 보고(고르기 · 접기/펴기) 오른쪽 칸이 꼭 하나만 켜지는지.
// 쓰는 법: node check.mjs <빌드한 폴더>
import fs from 'node:fs';
const D = new URL('.', import.meta.url).pathname; const { holes } = await import(D + 'src/mini.mjs');
const OUT = process.argv[2]; const boards = JSON.parse(fs.readFileSync(OUT + '/boards.json', 'utf8')); let bad = 0; const say = (...a) => { bad += 1; console.log('BAD', ...a); };
const RK = ['rAll', 'rFolder', 'rCorp', 'rSvcAll', 'rSvc', 'rUnread'];
for (const b of boards) {
  const html = fs.readFileSync(OUT + '/' + b.file, 'utf8'); const body = html.slice(html.indexOf('</helmet>'), html.indexOf('</x-dc>')); const src = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  if (!b.live) { if (/\{\{|<sc-/.test(body)) say(b.file, '정적 보드에 틀 문법이 남았다'); if (/법인별<\/span><span[^>]*>서비스별/.test(body)) say(b.file, '‘법인별 | 서비스별’ 단추가 남았다'); console.log(b.file.padEnd(22), 'static', (html.length / 1024).toFixed(0) + 'KB'); continue; }
  class DCLogic { constructor() { this.props = {}; } setState(p) { this.state = { ...this.state, ...(typeof p === 'function' ? p(this.state) : p) }; } }
  const c = new (new Function('DCLogic', src + '\nreturn Component;')(DCLogic))(); let v = c.renderVals();
  const H = holes(body); const miss = H.top.filter((k) => !(k in v)); if (miss.length) say(b.file, '값에 없는 빈칸', miss);
  const und = new Set(); for (const r of v.rows) { for (const f of H.fields.row || []) if (r[f] === undefined) und.add('row.' + f); for (const g of r.gs) for (const f of H.fields.g || []) if (g[f] === undefined) und.add('g.' + f); }
  if (und.size) say(b.file, '줄에 없는 필드', [...und]);
  const one = (w) => { const on = RK.filter((k) => v[k]); if (on.length !== 1) say(b.file, w, '오른쪽 칸이 하나가 아니다', on); return on[0]; };
  one('처음'); let picks = 0; let toggles = 0; const kinds = {}; const seen = new Set();
  for (let round = 0; round < 8; round++) {   // 펴면서 새로 나온 줄도 누른다
    let more = false;
    for (const r of c.renderVals().rows) {
      if (seen.has(r.id)) continue; seen.add(r.id); more = true;
      r.pick(); v = c.renderVals(); picks += 1; const k = one(r.id); kinds[k] = (kinds[k] || 0) + 1; if (v.rows.filter((x) => / sel|^sel|gh sel/.test(' ' + x.cls)).length !== 1) say(b.file, r.id, '고른 줄이 하나가 아니다');
      if (v.hasNote !== !!v.note) say(b.file, r.id, '주석 표시가 어긋난다');
      if (r.hasTw) { const was = c.renderVals().rows.length; c.renderVals().rows.find((x) => x.id === r.id).toggle(); const now = c.renderVals().rows.length; toggles += 1; if (was === now && (r.id === 'S' || r.id === 'C' || true) && c.db().kids.get(r.id)?.length) say(b.file, r.id, '접기 · 펴기에 줄 수가 그대로다'); if (!c.state.open[r.id]) c.toggle(r.id); }
    }
    if (!more) break;
  }
  const ids = c.renderVals().rows.map((r) => r.id); if (new Set(ids).size !== ids.length) say(b.file, '줄의 id 가 겹친다');
  console.log(b.file.padEnd(22), 'live  ', (html.length / 1024).toFixed(0) + 'KB', 'rows(all open)', ids.length, 'picks', picks, 'toggles', toggles, JSON.stringify(kinds));
}
console.log(bad ? `실패 ${bad}건` : 'OK'); process.exit(bad ? 1 : 0);
