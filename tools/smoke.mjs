// smoke.mjs <tag> [js] — run dist/smoke-<tag>/index.html in headless Chrome, report errors, take screenshots.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';

const tag = process.argv[2] || 'main';
const userJs = process.argv[3] || 'T.startGame(); T.step(120); await shot("default");';
const root = process.cwd();
fs.mkdirSync('shots', { recursive: true });

// VIEW=844x390 → another screen size (default 1280x720); TOUCH=1 → a touch screen (phone / tablet layout).
const [VW, VH] = (process.env.VIEW || '1280x720').split('x').map(Number);
const TOUCH = !!process.env.TOUCH;
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', `--window-size=${VW},${VH}`, '--hide-scrollbars', '--allow-file-access-from-files'],
  defaultViewport: { width: VW, height: VH, deviceScaleFactor: 1, hasTouch: TOUCH, isMobile: TOUCH },
});
const page = await browser.newPage();
const problems = [];
page.on('pageerror', e => problems.push('PAGE ERROR: ' + (e.stack || e.message)));
page.on('console', m => {
  const t = m.type(), txt = m.text();
  if (t === 'error') problems.push('console.error: ' + txt.slice(0, 600));
  else if (t === 'warning' && /THREE|WebGL|shader/i.test(txt)) problems.push('warning: ' + txt.slice(0, 400));
});
let shots = 0;
await page.exposeFunction('__shot', async name => {
  if (++shots > 4) { console.log('(screenshot limit reached)'); return; }
  const file = `shots/${tag}-${String(name).replace(/[^\w-]/g, '_')}.png`;
  await page.screenshot({ path: file });
  console.log('screenshot → ' + path.join(root, file));
});
await page.exposeFunction('__log', (...a) => console.log('log:', ...a.map(x => (typeof x === 'string' ? x : JSON.stringify(x)))));

const t0 = Date.now();
let failed = false;
try {
  await page.goto('file://' + path.join(root, `dist/smoke-${tag}/index.html`) + (process.env.REALTIME ? '' : '?smoke'));
  await page.waitForFunction('window.TOKYO && window.TOKYO.ready', { timeout: 180000 });
  console.log(`boot ${Date.now() - t0} ms`);
  const res = await page.evaluate(async js => {
    const T = window.TOKYO, shot = async n => { await new Promise(r => requestAnimationFrame(() => r())); await window.__shot(n); }, log = (...a) => window.__log(...a);
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFn('T', 'shot', 'log', js)(T, shot, log);
    const a = performance.now(); T.step(30); const ms = (performance.now() - a) / 30;
    return { stats: T.stats(), msPerFrame: +ms.toFixed(2), mode: T.mode, errors: T.errors.slice(0, 12) };
  }, userJs);
  console.log('stats', JSON.stringify(res.stats), 'ms/frame', res.msPerFrame, 'mode', res.mode);
  if (res.errors.length) { failed = true; console.log('MODULE ERRORS (G.errors):'); res.errors.forEach(e => console.log('  ' + e.split('\n').slice(0, 4).join('\n    '))); }
} catch (e) { failed = true; console.log('SMOKE FAILED: ' + (e.stack || e.message || e)); }
if (problems.length) { failed = true; console.log('PROBLEMS:'); [...new Set(problems)].slice(0, 20).forEach(p => console.log('  ' + p)); }
if (!failed) console.log('OK — no errors');
await browser.close();
process.exit(failed ? 1 : 0);
