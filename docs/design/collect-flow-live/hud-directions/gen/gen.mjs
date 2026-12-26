import fs from 'node:fs';
import { S } from './model.mjs';
const OUT = process.env.HUD_OUT || S + '/out'; fs.mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2); const on = (k) => !want.length || want.includes(k);
if (on('a')) { const { buildA } = await import('./a.mjs'); fs.writeFileSync(OUT + '/DirA.dc.html', buildA()); }
if (on('b')) { const { buildB } = await import('./b.mjs'); fs.writeFileSync(OUT + '/DirB.dc.html', buildB()); }
if (on('c')) { const { buildC } = await import('./c.mjs'); fs.writeFileSync(OUT + '/DirC.dc.html', buildC()); }
if (on('t')) { const { buildT } = await import('./t.mjs'); fs.writeFileSync(OUT + '/MapTaste.dc.html', buildT()); }
for (const x of fs.readdirSync(OUT)) console.log(x, fs.statSync(OUT + '/' + x).size);
