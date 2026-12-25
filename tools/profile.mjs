// profile.mjs [seconds] ['<js run after start, before profiling>'] — real-time CPU profile of dist/smoke-prof/index.html
// (build it first: MIN=0 ./build.sh dist/smoke-prof). Prints fps and the functions with the most self time.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
const secs = Number(process.argv[2] || 4), pre = process.argv[3] || '';
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720', '--hide-scrollbars', '--allow-file-access-from-files'],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
await page.goto('file://' + path.join(process.cwd(), (process.env.DIR || 'dist/smoke-prof') + '/index.html'));
await page.waitForFunction('window.TOKYO && window.TOKYO.ready', { timeout: 60000 });
const wait = ms => new Promise(r => setTimeout(r, ms));
await page.evaluate(() => { TOKYO.startGame(); });
await wait(5000);
if (pre) { await page.evaluate(new Function('return (async () => {' + pre + '})()')); await wait(2500); }
const cdp = await page.createCDPSession();
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
const f0 = await page.evaluate(() => TOKYO.frame), t0 = Date.now();
await cdp.send('Profiler.start'); await wait(secs * 1000);
const { profile } = await cdp.send('Profiler.stop');
const f1 = await page.evaluate(() => TOKYO.frame), dt = (Date.now() - t0) / 1000;
const info = await page.evaluate(() => ({ q: TOKYO.quality.level, s: TOKYO.stats(), w: TOKYO.renderer.domElement.width, h: TOKYO.renderer.domElement.height }));
console.log(`fps ${((f1 - f0) / dt).toFixed(1)} | quality ${info.q} | ${info.w}x${info.h} | calls ${info.s.calls} tris ${info.s.tris}`);
const byId = new Map(profile.nodes.map(n => [n.id, n])), self = new Map();
profile.samples.forEach((id, i) => { const n = byId.get(id), k = (n.callFrame.functionName || '(anon)') + ':' + (n.callFrame.lineNumber + 1); self.set(k, (self.get(k) || 0) + (profile.timeDeltas[i] || 0) / 1000); });
const total = [...self.values()].reduce((a, b) => a + b, 0);
[...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 22).forEach(([k, ms]) => console.log(`${(ms / total * 100).toFixed(1).padStart(5)}%  ${ms.toFixed(0).padStart(5)} ms  ${k}`));
await browser.close();
