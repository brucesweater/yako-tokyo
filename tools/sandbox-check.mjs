// sandbox-check.mjs — load dist/index.html inside a sandboxed iframe (allow-scripts only, like a claude.ai artifact:
// no same-origin, so localStorage throws, and no pointer lock) and play for a few seconds in real time.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';

const root = process.cwd();
const wrap = path.join(root, 'dist/sandbox-test.html');
fs.writeFileSync(wrap, '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts" src="index.html"></iframe>');
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--window-size=1280,720', '--hide-scrollbars', '--allow-file-access-from-files'],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
const problems = [];
page.on('pageerror', e => problems.push('PAGE ERROR: ' + (e.stack || e.message)));
page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text().slice(0, 500)); });
await page.goto('file://' + wrap);
const wait = ms => new Promise(r => setTimeout(r, ms));
let frame = null;
for (let i = 0; i < 100 && !frame; i++) { await wait(200); frame = page.frames().find(f => f !== page.mainFrame()); }
await frame.waitForFunction('window.TOKYO && window.TOKYO.ready', { timeout: 60000 });
const ls = await frame.evaluate(() => { try { localStorage.getItem('x'); return 'allowed'; } catch (e) { return 'blocked: ' + e.name; } });
console.log('localStorage in the frame:', ls);
await wait(1500);
// click START with a real mouse click
const box = await frame.evaluate(() => { const b = document.querySelector('.yk-mode.story') || [...document.querySelectorAll('button')].find(e => /STORY|START/i.test(e.textContent || '') && e.offsetParent !== null); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
await page.mouse.click(box.x, box.y);
await wait(3000);
const press = async (key, ms) => { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); };
await page.mouse.click(640, 360); // focus the frame; a click on the canvas (asks for pointer lock: refused in the sandbox)
const p0 = await frame.evaluate(() => { const p = TOKYO.player.pos || TOKYO.player; return { x: p.x, z: p.z, f: TOKYO.frame }; });
await press('KeyW', 3000);
await press('KeyD', 600);
const p1 = await frame.evaluate(() => { const p = TOKYO.player.pos || TOKYO.player; return { x: p.x, z: p.z, f: TOKYO.frame, mode: TOKYO.mode, locked: TOKYO.input.locked(), errors: TOKYO.errors.slice(0, 8) }; });
console.log('mode', p1.mode, '| walked', Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(1), 'm | fps', ((p1.f - p0.f) / 3.6).toFixed(0), '| pointer locked', p1.locked);
await page.keyboard.press('Escape'); await wait(600);
const m2 = await frame.evaluate(() => TOKYO.mode); console.log('after Esc:', m2);
await page.keyboard.press('Escape'); await wait(600);
fs.mkdirSync('shots', { recursive: true });
await page.screenshot({ path: 'shots/sandbox.png' });
if (p1.errors.length) { console.log('MODULE ERRORS:'); p1.errors.forEach(e => console.log('  ' + e.split('\n').slice(0, 3).join('\n    '))); }
if (problems.length) { console.log('PROBLEMS:'); [...new Set(problems)].slice(0, 15).forEach(p => console.log('  ' + p)); }
if (!problems.length && !p1.errors.length) console.log('OK — no errors in the sandboxed frame');
await browser.close();
fs.unlinkSync(wrap);
