// ablate.mjs — real-time GPU cost table: frame rate with vsync off while hiding one part of the scene at a time.
// Build first: MIN=0 ./build.sh dist/smoke-prof.   node tools/ablate.mjs ['<js run after start>']
import puppeteer from 'puppeteer-core';
import path from 'node:path';
const pre = process.argv[2] || '';
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,720',
    '--hide-scrollbars', '--allow-file-access-from-files', '--disable-gpu-vsync', '--disable-frame-rate-limit'],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'log') console.log(m.text()); });
await page.goto('file://' + path.join(process.cwd(), (process.env.DIR || 'dist/smoke-prof') + '/index.html'));
await page.waitForFunction('window.TOKYO && window.TOKYO.ready', { timeout: 60000 });
await page.evaluate(async (pre) => {
  const T = TOKYO, wait = ms => new Promise(r => setTimeout(r, ms));
  T.startGame(); await wait(4000);
  if (T.mods.env.setQuality) T.mods.env.setQuality('high'); await wait(2500);
  if (pre) { await (new Function('T', 'wait', 'return (async () => {' + pre + '})()'))(T, wait); await wait(2000); }
  const fps = async (ms = 1400) => { const f0 = T.frame, t0 = performance.now(); await wait(ms); return (T.frame - f0) / ((performance.now() - t0) / 1000); };
  const size = () => T.renderer.domElement.width + 'x' + T.renderer.domElement.height;
  const base = await fps(2500); const s = T.stats();
  console.log(`BASE ${base.toFixed(0)} fps (${(1000 / base).toFixed(1)} ms) ${size()} calls ${s.calls} tris ${s.tris} | quality keys: ${Object.keys(T.quality).join(',')}`);
  const row = (label, f) => console.log(`${label.padEnd(34)} ${f.toFixed(0).padStart(4)} fps  ${(1000 / f).toFixed(1).padStart(5)} ms  saves ${(1000 / base - 1000 / f).toFixed(1).padStart(5)} ms  ${size()}`);
  for (const key of Object.keys(T.quality)) { const old = T.quality[key]; if (old !== true) continue; T.quality[key] = false; await wait(500); row('quality.' + key + ' = false', await fps()); T.quality[key] = old; await wait(300); }
  const groups = new Map();
  for (const c of T.scene.children) { if (!c.visible) continue; const k = c.name || '(' + c.type + ')'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
  console.log('scene children:', T.scene.children.length, 'groups:', groups.size);
  for (const [k, list] of groups) { if (list[0].isLight || list[0].isCamera) continue; list.forEach(c => c.visible = false); await wait(250); row('hide ' + k + ' ×' + list.length, await fps(900)); list.forEach(c => c.visible = true); }
}, pre);
await browser.close();
