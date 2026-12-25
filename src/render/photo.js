// photo.js — photo mode (v2). V (or the pause menu's PHOTO button → 'menu' {open:'photo'}) freezes the world and hands
// the camera to a free-flying photo camera with filters, letterbox, vignette and a SNAP button that saves a JPEG.
//
// While active: G.modal = 'photo', G.timeScale = 0, document.body has class "photo" (the HUD hides itself),
// G.cameraOverride = this module's camera. Everything is restored exactly on exit.
// Exports: init, update, enter(), exit(), snap() → Promise<dataURL|null>, isActive(), setFilter(i), FILTERS.
import * as THREE from 'three';
import { G } from '../core/g.js';
import { clamp } from '../core/util.js';
import { groundY } from '../world/layout.js';

/** CSS filters (applied to the canvas live and to the saved picture through a 2D canvas). */
export const FILTERS = [
  { id: 'natural', name: 'Natural', jp: 'そのまま', css: 'none' },
  { id: 'neon', name: 'Neon', jp: 'ネオン', css: 'saturate(1.5) contrast(1.12) brightness(1.05) hue-rotate(-6deg)' },
  { id: 'mono', name: 'Mono', jp: '白黒', css: 'grayscale(1) contrast(1.3) brightness(1.06)' },
  { id: 'film', name: 'Film', jp: 'フィルム', css: 'sepia(0.32) saturate(0.88) contrast(1.1) brightness(1.04)' },
  { id: 'dream', name: 'Dream', jp: '夢', css: 'blur(0.7px) saturate(1.3) brightness(1.14) contrast(0.9) hue-rotate(14deg)' },
];

const DIGITS = FILTERS.map((f, i) => 'Digit' + (i + 1)), NUMPAD = FILTERS.map((f, i) => 'Numpad' + (i + 1));
const RANGE = 80;          // metres from the player the camera may roam
const SPEED = 7;           // m/s, Shift ×3.5
const LOOK = 0.0032;       // rad per pixel of drag at FOV 58

let active = false, enteredFrame = -1, clearPending = false, busy = false;
let prevTimeScale = 1, prevOverride = null, prevCanvasFilter = '', hadBodyClass = false, prevFov = 58;
let yaw = 0, pitch = 0, fov = 58, filter = 0, letterbox = false, vignette = true, panelHidden = false;
let dragging = false, dragX = 0, dragY = 0, shotCount = 0;
const pos = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _v = new THREE.Vector3();
let root = null, panel = null, vigEl = null, barT = null, barB = null, flashEl = null, prevBox = null, prevImg = null, prevNote = null;
let fovEl = null, hintEl = null, filterBtns = [], lbBtn = null, vgBtn = null;
let work = null;

// ───────────────────────── DOM ─────────────────────────
const CSS = `
#yk-photo{position:fixed;inset:0;z-index:60;pointer-events:none;display:none;font:12px/1.35 -apple-system,"Hiragino Sans","Noto Sans JP","Segoe UI",sans-serif;color:#e9edf2;user-select:none;-webkit-user-select:none}
#yk-photo.on{display:block}
#yk-photo .vig{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 52%,rgba(0,0,0,.55) 100%);display:none}
#yk-photo .vig.on{display:block}
#yk-photo .bar{position:absolute;left:0;right:0;height:max(0px,calc((100vh - 100vw / 2.39) / 2));background:#000;display:none}
#yk-photo .bar.on{display:block}
#yk-photo .bar.t{top:0} #yk-photo .bar.b{bottom:0}
#yk-photo .flash{position:absolute;inset:0;background:#fff;opacity:0;transition:opacity .35s ease-out}
#yk-photo .frame{position:absolute;inset:18px;border:1px solid rgba(255,255,255,.18);pointer-events:none}
#yk-photo .frame::before,#yk-photo .frame::after{content:"";position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border:1px solid rgba(255,255,255,.35);border-radius:50%}
#yk-photo .frame::after{width:2px;height:2px;margin:-1px 0 0 -1px;background:rgba(255,255,255,.6);border:0}
#yk-photo .tag{position:absolute;left:28px;top:26px;letter-spacing:.18em;font-size:11px;opacity:.8}
#yk-photo .tag b{color:#ff4f9a;font-weight:600;margin-right:.6em}
#yk-photo .panel{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);pointer-events:auto;display:flex;flex-direction:column;align-items:center;gap:6px;
  max-width:calc(100vw - 24px);padding:8px 10px;background:rgba(8,10,16,.72);border:1px solid rgba(255,255,255,.12);border-radius:10px;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
#yk-photo .panel.hide{display:none}
#yk-photo .row{display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:center}
#yk-photo button{font:inherit;color:inherit;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:5px 9px;cursor:pointer;line-height:1.15}
#yk-photo button:hover{background:rgba(255,255,255,.14)}
#yk-photo button.sel{border-color:#38e1ff;color:#bff4ff;background:rgba(56,225,255,.14)}
#yk-photo button small{display:block;font-size:10px;opacity:.65}
#yk-photo button.snap{background:#ff3d8b;border-color:#ff7fb0;color:#fff;font-weight:700;letter-spacing:.12em;padding:8px 16px}
#yk-photo button.snap:hover{background:#ff5c9e}
#yk-photo .sep{width:1px;align-self:stretch;background:rgba(255,255,255,.12);margin:0 2px}
#yk-photo .fov{min-width:58px;text-align:center;opacity:.85;font-variant-numeric:tabular-nums}
#yk-photo .hint{position:absolute;left:50%;bottom:4px;transform:translateX(-50%);font-size:10.5px;opacity:.55;white-space:nowrap;max-width:96vw;overflow:hidden;text-overflow:ellipsis}
#yk-photo .hint.hide{display:none}
#yk-photo.bare .frame,#yk-photo.bare .tag{display:none}
#yk-photo .show{position:absolute;right:14px;bottom:14px;pointer-events:auto;opacity:.45;display:none;padding:4px 8px;font-size:11px}
#yk-photo.bare .show{display:block}
#yk-photo .prev{position:absolute;right:22px;top:22px;width:236px;pointer-events:auto;background:rgba(8,10,16,.85);border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:7px;display:none}
#yk-photo .prev.on{display:block}
#yk-photo .prev img{display:block;width:100%;border-radius:4px;-webkit-touch-callout:default;user-select:auto;-webkit-user-select:auto;pointer-events:auto}
#yk-photo .prev p{margin:6px 2px 0;font-size:10.5px;opacity:.8}
#yk-photo .prev .x{position:absolute;right:-8px;top:-8px;width:22px;height:22px;padding:0;border-radius:50%;background:#111}
`;

function el(tag, cls, parent, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  if (parent) parent.appendChild(e);
  return e;
}
function btn(parent, html, fn, cls) {
  const b = el('button', cls || '', parent, html);
  b.type = 'button';
  b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); fn(); b.blur(); });
  return b;
}

function buildDom() {
  if (root || typeof document === 'undefined') return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  root = el('div', '', document.body); root.id = 'yk-photo';
  vigEl = el('div', 'vig on', root);
  barT = el('div', 'bar t', root); barB = el('div', 'bar b', root);
  el('div', 'frame', root);
  el('div', 'tag', root, '<b>●</b>PHOTO 写真モード');
  flashEl = el('div', 'flash', root);
  panel = el('div', 'panel', root);
  const r1 = el('div', 'row', panel), r2 = el('div', 'row', panel);
  filterBtns = FILTERS.map((f, i) => btn(r1, `${f.name}<small>${i + 1} · ${f.jp}</small>`, () => setFilter(i)));
  el('div', 'sep', r1);
  lbBtn = btn(r1, 'Bars<small>L · 2.39:1</small>', () => { letterbox = !letterbox; syncDom(); });
  vgBtn = btn(r1, 'Vignette<small>O · 周辺減光</small>', () => { vignette = !vignette; syncDom(); });
  btn(r2, '−', () => zoomBy(6));
  fovEl = el('div', 'fov', r2, '58°');
  btn(r2, '+', () => zoomBy(-6));
  el('div', 'sep', r2);
  btn(r2, 'Hide<small>H · 隠す</small>', () => { panelHidden = true; syncDom(); });
  btn(r2, 'SNAP<small>Enter · 撮影</small>', () => { snap(); }, 'snap');
  btn(r2, 'Exit<small>V / Esc · 戻る</small>', () => exit());
  btn(root, 'Panel · H', () => { panelHidden = false; syncDom(); }, 'show');
  hintEl = el('div', 'hint', root, 'WASD move · R / F up-down · drag to look · wheel or [ ] zoom · Shift faster · H hide panel · Enter / Space snap · V / Esc exit');
  prevBox = el('div', 'prev', root);
  prevImg = el('img', '', prevBox); prevImg.alt = 'Your photo';
  prevNote = el('p', '', prevBox);
  btn(prevBox, '×', () => prevBox.classList.remove('on'), 'x');
}

function syncDom() {
  if (!root) return;
  root.classList.toggle('on', active);
  filterBtns.forEach((b, i) => b.classList.toggle('sel', i === filter));
  lbBtn.classList.toggle('sel', letterbox); vgBtn.classList.toggle('sel', vignette);
  barT.classList.toggle('on', letterbox); barB.classList.toggle('on', letterbox);
  vigEl.classList.toggle('on', vignette);
  panel.classList.toggle('hide', panelHidden);
  root.classList.toggle('bare', panelHidden);
  hintEl.classList.toggle('hide', panelHidden || !!(G.input && G.input.touch));
  if (fovEl) fovEl.textContent = Math.round(fov) + '°';
  if (active && G.canvas) G.canvas.style.filter = FILTERS[filter].css === 'none' ? prevCanvasFilter : FILTERS[filter].css;
}

// ───────────────────────── mouse drag (own listeners: no pointer lock in photo mode) ─────────────────────────
function onDown(e) {
  if (!active || e.target !== G.canvas) return;
  e.stopPropagation(); e.preventDefault();       // keeps input.js from grabbing pointer lock / punching
  dragging = true;
}
function onMove(e) {
  if (!active || !dragging) return;
  dragX += e.movementX || 0; dragY += e.movementY || 0;
}
function onUp() { dragging = false; }

// ───────────────────────── public ─────────────────────────
export function init() {
  if (typeof window === 'undefined') return;
  buildDom();
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  window.addEventListener('blur', onUp);
  G.on('menu', d => {
    if (!d || d.open !== 'photo' || active) return;
    if (G.mode === 'pause' && G.setPaused) G.setPaused(false);
    enter();
  });
  G.on('newgame', () => { if (active) exit(); });
  shotCount = +(G.store && G.store.get ? G.store.get('photoCount', 0) : 0) || 0;
}

export function isActive() { return active; }

export function setFilter(i) {
  filter = ((i | 0) % FILTERS.length + FILTERS.length) % FILTERS.length;
  syncDom();
}

/** Enter photo mode (only while playing and no other modal owns the keyboard). Returns true when it started. */
export function enter() {
  if (active || G.mode !== 'play' || (G.modal && !(G.modal === 'photo' && clearPending))) return false;
  if (clearPending) { clearPending = false; }
  buildDom();
  active = true; enteredFrame = G.frame;
  G.modal = 'photo';
  prevTimeScale = G.timeScale; G.timeScale = 0;
  prevOverride = G.cameraOverride; G.cameraOverride = cameraUpdate;
  hadBodyClass = document.body.classList.contains('photo');
  document.body.classList.add('photo');
  prevCanvasFilter = G.canvas ? G.canvas.style.filter : '';
  if (G.input && G.input.locked && G.input.locked()) G.input.unlock();
  const c = G.camera;
  c.updateMatrixWorld();
  pos.setFromMatrixPosition(c.matrixWorld);
  c.getWorldQuaternion(_q); _e.setFromQuaternion(_q, 'YXZ');
  yaw = _e.y; pitch = clamp(_e.x, -1.45, 1.45);
  prevFov = c.fov; fov = clamp(c.fov, 20, 90);
  panelHidden = false; dragging = false; dragX = dragY = 0;
  if (prevBox) prevBox.classList.remove('on');
  syncDom();
  G.emit('ui', { type: 'open' });
  return true;
}

/** Leave photo mode and restore modal, time scale, camera override, canvas filter and the body class. */
export function exit() {
  if (!active) return;
  active = false; dragging = false;
  G.timeScale = prevTimeScale;
  if (G.cameraOverride === cameraUpdate) G.cameraOverride = prevOverride || null;
  prevOverride = null;
  if (!hadBodyClass) document.body.classList.remove('photo');
  if (G.canvas) G.canvas.style.filter = prevCanvasFilter;
  const c = G.camera; c.fov = prevFov; c.updateProjectionMatrix();
  if (prevBox) prevBox.classList.remove('on');
  syncDom();
  // G.modal is released after this frame, so the Esc / back key that closed photo mode does not also open the pause menu
  clearPending = true;
  setTimeout(releaseModal, 0);
  G.emit('ui', { type: 'close' });
}
function releaseModal() {
  if (!clearPending) return;
  clearPending = false;
  if (G.modal === 'photo' && !active) G.modal = null;
}

export function update(dt) {
  if (clearPending && G.frame !== enteredFrame) releaseModal();
  if (active) {
    if (G.mode === 'title') exit();
    return;
  }
  if (G.mode !== 'play' || G.modal) return;
  const inp = G.input;
  if (inp && (inp.actHit('photo') || inp.hit('KeyV'))) enter();
}

function zoomBy(d) { fov = clamp(fov + d, 20, 90); if (fovEl) fovEl.textContent = Math.round(fov) + '°'; }

function padHit(b) { const p = G.input && G.input.pad; return !!(p && p.on && p.btn[b] && !p.prev[b]); }

// The camera, run by main.js after player.updateCamera with the real frame time (the world is frozen).
function cameraUpdate(rawDt) {
  if (!active) return;
  const dt = Math.min(rawDt || 0, 0.05), inp = G.input, c = G.camera;
  const fresh = G.frame === enteredFrame;
  if (inp && !fresh) {
    if (inp.hit('Escape') || inp.actHit('photo') || inp.hit('KeyV') || inp.actHit('back')) { exit(); return; }
    if (inp.hit('Enter') || inp.hit('NumpadEnter') || inp.hit('Space') || padHit(0)) snap();
    if (inp.hit('KeyH') || padHit(3)) { panelHidden = !panelHidden; syncDom(); }
    for (let i = 0; i < FILTERS.length; i++) if (inp.hit(DIGITS[i]) || inp.hit(NUMPAD[i])) setFilter(i);
    if (inp.hit('KeyT') || padHit(2)) setFilter(filter + 1);
    if (inp.hit('KeyL')) { letterbox = !letterbox; syncDom(); }
    if (inp.hit('KeyO')) { vignette = !vignette; syncDom(); }
  }
  // look: own mouse drag + whatever input.js reports (gamepad right stick, touch drag, pointer lock)
  const sens = LOOK * (fov / 58);
  const lx = dragX + (inp ? inp.lookX || 0 : 0), ly = dragY + (inp ? inp.lookY || 0 : 0);
  dragX = dragY = 0;
  yaw -= lx * sens; pitch = clamp(pitch - ly * sens, -1.5, 1.5);
  // zoom
  if (inp) {
    if (inp.wheel) zoomBy(clamp(inp.wheel, -4, 4) * 2);
    const z = (inp.key('BracketRight') || inp.key('Equal') ? -1 : 0) + (inp.key('BracketLeft') || inp.key('Minus') ? 1 : 0);
    if (z) zoomBy(z * 30 * dt);
  }
  // move (horizontal, relative to where the camera looks) + up / down
  if (inp) {
    const fast = inp.key('ShiftLeft') || inp.key('ShiftRight') || !!(inp.pad && inp.pad.on && inp.pad.btn[4]);
    const sp = SPEED * (fast ? 3.5 : 1) * dt;
    const mx = clamp(inp.moveX ? inp.moveX() : 0, -1, 1), my = clamp(inp.moveY ? inp.moveY() : 0, -1, 1);
    const up = (inp.key('KeyR') || inp.key('KeyE') || inp.key('PageUp') ? 1 : 0) - (inp.key('KeyF') || inp.key('KeyC') || inp.key('PageDown') ? 1 : 0)
      + (inp.pad && inp.pad.on ? (inp.pad.rt || 0) - (inp.pad.lt || 0) : 0);
    const s = Math.sin(yaw), k = Math.cos(yaw);
    pos.x += (-s * my + k * mx) * sp;
    pos.z += (-k * my - s * mx) * sp;
    pos.y += up * sp;
  }
  // stay near the player and above the ground
  const pp = G.player && G.player.pos;
  if (pp) {
    _v.subVectors(pos, pp);
    _v.y -= 1.5;
    const d = _v.length();
    if (d > RANGE) pos.copy(pp).addScaledVector(_v, RANGE / d).y += 1.5;
  }
  const gy = groundY(pos.x, pos.z) + 0.3;
  if (pos.y < gy) pos.y = gy;
  // place the camera
  c.position.copy(pos);
  _e.set(pitch, yaw, 0, 'YXZ');
  c.quaternion.setFromEuler(_e);
  if (Math.abs(c.fov - fov) > 1e-3) { c.fov = fov; c.updateProjectionMatrix(); }
  c.updateMatrixWorld();
}

// ───────────────────────── snap ─────────────────────────
function loadImage(src) {
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
}

/** Take a picture: render, apply the filter / bars / vignette, download yako-<n>.jpg and show a preview.
 * Resolves to the JPEG data URL (or null if the frame could not be read). Emits 'photo' {}. */
export async function snap() {
  if (busy || !G.shot) return null;
  busy = true;
  try {
    const raw = G.shot();
    if (!raw || raw.length < 32) return null;
    const im = await loadImage(raw);
    const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
    if (!work) work = document.createElement('canvas');
    work.width = w; work.height = h;
    const ctx = work.getContext('2d');
    const css = FILTERS[filter].css;
    const native = css !== 'none' && 'filter' in ctx;
    if (native) ctx.filter = css;
    ctx.drawImage(im, 0, 0, w, h);
    if (native) ctx.filter = 'none';
    else if (css !== 'none') softFilter(ctx, w, h, FILTERS[filter].id);
    if (vignette) {
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.hypot(w, h) * 0.5);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
    if (letterbox) {
      const bh = Math.max(0, Math.round((h - w / 2.39) / 2));
      if (bh > 0) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, bh); ctx.fillRect(0, h - bh, w, bh); }
    }
    const out = work.toDataURL('image/jpeg', 0.92);
    shotCount++;
    if (G.store && G.store.set) G.store.set('photoCount', shotCount);
    const name = `yako-${shotCount}.jpg`;
    flash();
    if (active && prevBox) {
      prevImg.src = out;
      prevNote.textContent = cannotSave()
        ? `This page cannot save files — right-click / long-press the picture and choose Save image. このページでは保存できません。右クリック / 長押しで保存してください。`
        : `${name} — if no download appeared, right-click / long-press the picture to save it. 右クリック / 長押しで保存。`;
      prevBox.classList.add('on');
    }
    download(out, name);
    G.emit('photo', {});
    G.emit('ui', { type: 'select' });
    return out;
  } catch (e) {
    console.warn('photo: snap failed', e);
    return null;
  } finally { busy = false; }
}

function flash() {
  if (!flashEl) return;
  flashEl.style.transition = 'none'; flashEl.style.opacity = '0.75';
  void flashEl.offsetWidth;
  flashEl.style.transition = ''; flashEl.style.opacity = '0';
}

// review (round 3): inside a sandboxed frame (the artifact page: opaque origin, no 'allow-downloads') a download link does
// nothing at all, so the picture is shown with a plain "cannot save here" note instead of a silent click.
let noSave = null;
function cannotSave() {
  if (noSave !== null) return noSave;
  noSave = false;
  try { if (window.self === window.top) return noSave; } catch (_) { return (noSave = true); }
  noSave = String(window.origin) === 'null';   // framed with an opaque origin = sandboxed without allow-same-origin
  return noSave;
}
function download(url, name) {
  if (G.smoke || cannotSave()) return; // headless tests: no file dialogs · sandboxed frame: blocked anyway
  try {
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
  } catch (e) { /* sandboxed frame: the preview stays up so the picture can be saved by hand */ }
}

// Fallback when the 2D canvas has no `filter` (older Safari): per-pixel approximations of the CSS filters.
function softFilter(ctx, w, h, id) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (id === 'mono') { r = g = b = (l - 128) * 1.3 + 128 + 15; }
    else if (id === 'neon') { r = l + (r - l) * 1.5; g = l + (g - l) * 1.5; b = l + (b - l) * 1.5; r = (r - 128) * 1.12 + 140; g = (g - 128) * 1.12 + 140; b = (b - 128) * 1.12 + 140; }
    else if (id === 'film') { const sr = 0.393 * r + 0.769 * g + 0.189 * b, sg = 0.349 * r + 0.686 * g + 0.168 * b, sb = 0.272 * r + 0.534 * g + 0.131 * b;
      r = r + (sr - r) * 0.32; g = g + (sg - g) * 0.32; b = b + (sb - b) * 0.32; r = (r - 128) * 1.1 + 133; g = (g - 128) * 1.1 + 133; b = (b - 128) * 1.1 + 133; }
    else if (id === 'dream') { r = (l + (r - l) * 1.3) * 1.14; g = (l + (g - l) * 1.3) * 1.14; b = (l + (b - l) * 1.3) * 1.18; r = (r - 128) * 0.9 + 128; g = (g - 128) * 0.9 + 128; b = (b - 128) * 0.9 + 128; }
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r; d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g; d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  ctx.putImageData(img, 0, 0);
}
