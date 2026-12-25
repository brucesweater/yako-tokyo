// compose: node tools/.pfs-compose.mjs out.png a.png b.png [c.png d.png ...]  (grid, 2 columns, half size)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const [out, ...ins] = process.argv.slice(2);
const imgs = ins.map(f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'));
const W = 640, H = 360, cols = 2, rows = Math.ceil(imgs.length / cols);
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
const p = await b.newPage(); await p.setViewport({ width: W * cols, height: H * rows });
await p.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(${cols},${W}px);line-height:0">${imgs.map(s => `<img src="${s}" width=${W} height=${H}>`).join('')}</body>`);
await p.screenshot({ path: out }); await b.close();
