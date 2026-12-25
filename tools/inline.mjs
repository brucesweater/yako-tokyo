// inline.mjs <outdir> — put <outdir>/game.js inside src/index.html → <outdir>/index.html (one self-contained file).
import fs from 'node:fs';
const out = process.argv[2] || 'dist';
const js = fs.readFileSync(`${out}/game.js`, 'utf8').replace(/<\/script/gi, '<\\/script');
const html = fs.readFileSync('src/index.html', 'utf8').replace('<!--GAME-->', () => `<script>\n${js}\n</script>`);
fs.writeFileSync(`${out}/index.html`, html);
console.log(`${out}/index.html ${(html.length / 1024).toFixed(0)} KB`);
