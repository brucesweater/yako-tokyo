// buildings.js — every building on the 36 blocks (not shrine/park blocks, never inside block.reserved).
// Plots are packed along all four street frontages (N blocks: also along a yokochō alley cross), then each
// plot becomes a building: walls on one shared atlas shader (one window row = one storey, per-window lighting
// decided in the shader), plus merged detail geometry (parapets, roof gear, balconies, stairs, pipes, AC units)
// and a small emissive mesh. Per block: facade mesh + detail mesh + glow mesh (≤ 3 draw calls).
//
// PROGRESS NOTES (round 3, shells3): ten more street rooms (dojo, gym, sento, hotel, pharmacy, sushi, karaoke, books,
// catcafe, electronics) are planned AFTER the ten v2 rooms (roomRequests3), so the v2 rooms, ids, doors and lift spots do
// not move. Rule (ARCH3): door ≥ 12 m from every other room door, POI, activity start point and parking-lot mouth
// (doorClear). Plan entries now also carry the door point (dx, dz). Office canopies are skipped over a room front.
// done + verified (smoke sh3): all ten placed, walk-in tested. Fronts / finishes / lights per kind are in rooms.js.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — each block's detail mesh keeps its thin / small parts (rails, pipes,
// copings, AC units, vents: isFine) last in the index buffer; passes whose camera is not G.camera (the wet mirror) draw only
// the coarse part (onBeforeRender → drawRange). Main pass, shadows, colliders and rooms unchanged. DETAIL_STATS has the split.
import * as THREE from 'three';
import { G } from '../core/g.js';
import { rng, rand, randInt, pick, clamp, JP_FONT, JP_SERIF } from '../core/util.js';
import { BLOCKS, SW, CURB, addBox, SCRAMBLE, carveBox, addRoom, addSpot, blockIJ, PARKING, POI } from './layout.js';

/** Street- and alley-facing walls, filled by init():
 * {x, z, nx, nz, w, h, floors, kind, block, shop, groundH, screen, alley, roofFrame}
 * (x,z) = centre of the wall at ground level, (nx,nz) = unit outward normal (axis aligned), w = width, h = height (m).
 * groundH = top of the shop / ground-floor zone (y). shop = ground floor has shop fronts. alley = faces a yokochō alley.
 * screen:true entries are large flat panels reserved for LED screens: (x,z) is then the centre of the panel's FRONT
 * plane (already 0.6 m proud of the wall), w = panel width, sy0/sy1 = panel bottom/top (y). Put the screen 0.02 m in front.
 * roofFrame (or null) = an empty steel sign frame on the roof edge above this wall: {y0, y1, w, back} — y0 = roof top,
 * y1 = frame top, w = width, back = distance of the frame plane behind the wall plane. */
export const FACADES = [];
/** Every building footprint: {x0,x1,z0,z1,h,kind,block}. */
export const BUILDINGS = [];

const U = { uWin: { value: 2.4 }, uShop: { value: 2.0 }, uTime: { value: 0 }, uWet: { value: 0 } };
let facadeMat = null, detailMat = null, glowMat = null;

// ───────────────────────── style tables ─────────────────────────
// Upper-floor atlas cells: [bay width m, shader mode (0 home windows, 1 office clusters, 3 blank), lit probability, wall colour]
const ST = [
  [3.0, 0, 0.45, '#b9ab94'], // 0 beige tile
  [3.4, 0, 0.42, '#6e5446'], // 1 brown tile, twin windows
  [2.6, 0, 0.40, '#8e8c87'], // 2 exposed concrete, slit window
  [3.6, 0, 0.50, '#a3a19b'], // 3 concrete, balcony doors
  [2.8, 0, 0.45, '#d6d1c6'], // 4 white stucco, grilled window
  [2.8, 0, 0.45, '#cbbd9e'], // 5 cream stucco, shutter box
  [3.0, 1, 0.36, '#33475a'], // 6 blue glass curtain wall
  [3.6, 1, 0.36, '#7d8a83'], // 7 green glass + stone spandrel
  [4.2, 1, 0.38, '#b8bcc0'], // 8 silver metal panel, ribbon window
  [2.6, 1, 0.36, '#3d4044'], // 9 dark metal, punched windows
  [4.5, 1, 0.45, '#bfbab0'], // 10 tenant building, big glass
  [2.4, 0, 0.45, '#4a4a50'], // 11 dark tile pencil, vertical window
  [3.4, 3, 0.00, '#8a8883'], // 12 blank concrete side wall
  [3.0, 0, 0.15, '#a8a092'], // 13 tile side wall, small frosted window
  [3.0, 3, 0.00, '#2b2e31'], // 14 louvre / plant room
  [3.0, 0, 0.45, '#c4bfb3'], // 15 lap siding house
];
// Ground-floor atlas cells and their night brightness
const SH = { konbini: 0, izakaya: 1, shutter: 2, shutterDoor: 3, entrance: 4, arcade: 5, ramen: 6, drug: 7, lobby: 8, boutique: 9, genkan: 10, carport: 11, aptEntry: 12, bar: 13, retail: 14, karaoke: 15 };
// 3 = faded shutter + dental clinic, 4 = stair entrance + hair salon, 8 = office lobby + car park, 13 = snack bar + estate agent,
// 14 (retail) = café, 15 (karaoke) = bookshop + bank ATM lobby.
const SHB = [1.2, 1.25, 0.0, 0.9, 1.0, 1.2, 1.1, 1.2, 1.0, 0.95, 0.7, 0.25, 0.6, 1.0, 1.15, 1.1];

// ───────────────────────── atlas painting ─────────────────────────
let S = 512; // cell size in px (4×4 cells per atlas)
const pr = rng(424242);
const rgbs = (c, k = 1, a = 1) => `rgba(${clamp(c[0] * k, 0, 255) | 0},${clamp(c[1] * k, 0, 255) | 0},${clamp(c[2] * k, 0, 255) | 0},${a})`;
const hex2 = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
let noisePat = null;

function mkCanvas() { const c = document.createElement('canvas'); c.width = c.height = S * 4; return c; }
function fill(c, col, x, y, w, h) { c.fillStyle = col; c.fillRect(x, y, w, h); }
function vgrad(c, x, y, w, h, stops) {
  const g = c.createLinearGradient(0, y, 0, y + h);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.fillStyle = g; c.fillRect(x, y, w, h);
}
function hgrad(c, x, y, w, h, stops) {
  const g = c.createLinearGradient(x, 0, x + w, 0);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.fillStyle = g; c.fillRect(x, y, w, h);
}
function radial(c, x, y, r, inner, outer) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
}
function tiles(c, x, y, w, h, tw, th, rgb, jit, mortar, stagger = false) {
  fill(c, mortar, x, y, w, h);
  const gx = Math.min(0.0025, tw * 0.12), gy = Math.min(0.0025, th * 0.15);
  let row = 0;
  for (let yy = y; yy < y + h; yy += th, row++) {
    const off = stagger && row % 2 ? tw * 0.5 : 0;
    for (let xx = x - off; xx < x + w; xx += tw) {
      const k = 1 + (pr() - 0.5) * jit * 2;
      c.fillStyle = rgbs(rgb, k); c.fillRect(xx + gx, yy + gy, tw - gx, th - gy);
    }
  }
}
function stain(c, x, y, w, h, a = 0.25) {
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, `rgba(25,22,18,${a})`); g.addColorStop(1, 'rgba(25,22,18,0)');
  c.fillStyle = g; c.fillRect(x, y, w, h);
}
function streaks(c, n, a = 0.12) {
  for (let i = 0; i < n; i++) {
    const x = pr(), w = 0.004 + pr() * 0.02, y = pr() * 0.6, h = 0.2 + pr() * 0.6;
    stain(c, x, y, w, h, a * (0.4 + pr()));
  }
}
function noise(c, col, row, a) {
  c.save(); c.setTransform(1, 0, 0, 1, col * S, row * S); c.globalAlpha = a; c.fillStyle = noisePat; c.fillRect(0, 0, S, S); c.restore();
}
function glass(a, x, y, w, h, tone = [24, 32, 42]) {
  a.save(); a.beginPath(); a.rect(x, y, w, h); a.clip();
  vgrad(a, x, y, w, h, [[0, rgbs(tone, 2.1)], [0.4, rgbs(tone, 1.3)], [1, rgbs(tone, 0.85)]]);
  a.globalAlpha = 0.1; a.fillStyle = '#d8e4f0';
  a.beginPath(); a.moveTo(x + w * 0.2, y); a.lineTo(x + w * 0.45, y); a.lineTo(x + w * 0.1, y + h); a.lineTo(x - w * 0.15, y + h); a.fill();
  a.globalAlpha = 0.18; fill(a, '#000', x, y, w, h * 0.06);
  a.restore();
}
// Interior light painted into the emissive atlas (near-neutral; the shader tints per window).
function room(e, x, y, w, h, type) {
  e.save(); e.beginPath(); e.rect(x, y, w, h); e.clip();
  if (type === 'office') {
    vgrad(e, x, y, w, h, [[0, '#f4f7ff'], [0.35, '#d5dceb'], [1, '#7e8798']]);
    for (let row = 0; row < 2; row++) {
      const yy = y + h * (0.02 + row * 0.09), hh = h * (0.035 - row * 0.012);
      for (let k = 0; k < 4; k++) fill(e, '#ffffff', x + w * (0.04 + k * 0.25 + row * 0.06), yy, w * (0.16 - row * 0.04), hh);
    }
    e.globalAlpha = 0.55; fill(e, '#1a1d24', x, y + h * 0.62, w, h * 0.2);
    e.globalAlpha = 0.9;
    for (let k = 0; k < 4; k++) if (pr() < 0.7) fill(e, '#bcd6ff', x + w * (0.08 + k * 0.24), y + h * 0.55, w * 0.08, h * 0.07);
    e.globalAlpha = 0.35; fill(e, '#000', x + w * pr() * 0.8, y + h * 0.3, w * 0.03, h * 0.7);
  } else if (type === 'frost') {
    vgrad(e, x, y, w, h, [[0, '#7a7068'], [1, '#4a443e']]);
  } else {
    vgrad(e, x, y, w, h, [[0, '#fff2df'], [0.45, '#e2cfb5'], [1, '#9c8a76']]);
    radial(e, x + w * (0.3 + pr() * 0.4), y + h * 0.02, w * 0.45, 'rgba(255,255,245,0.9)', 'rgba(255,255,245,0)');
    e.globalAlpha = 0.5;
    if (pr() < 0.7) fill(e, '#2a2018', x + w * (0.05 + pr() * 0.5), y + h * 0.35, w * (0.15 + pr() * 0.2), h * 0.65);
    e.globalAlpha = 0.4; fill(e, '#2a2018', x, y + h * 0.78, w, h * 0.22);
    // curtains: fabric panels drawn in from the sides (or lace across), lit from behind
    const kind = pr();
    if (kind < 0.75) {
      const cc = pick(pr, ['#c89a6a', '#b07a62', '#8a9a78', '#7a8aa8', '#d0b080', '#a86a5a']);
      const lw = w * (0.12 + pr() * 0.35), rw = pr() < 0.3 ? w * (0.5 + pr() * 0.3) : w * (0.1 + pr() * 0.25);
      e.globalAlpha = 0.92; fill(e, cc, x, y, lw, h); fill(e, cc, x + w - rw, y, rw, h);
      e.globalAlpha = 0.28;
      for (let f = 0.03; f < 1; f += 0.07) { fill(e, '#000', x + lw * f, y, Math.max(0.002, lw * 0.025), h); fill(e, '#000', x + w - rw + rw * f, y, Math.max(0.002, rw * 0.025), h); }
    } else if (kind < 0.92) { e.globalAlpha = 0.45; fill(e, '#f2ece0', x, y, w, h); }
  }
  e.restore();
}
function win(a, e, x, y, w, h, o = {}) {
  const fw = o.fw ?? 0.018, panes = o.panes ?? 2;
  if (o.reveal !== false) fill(a, 'rgba(0,0,0,0.35)', x - fw * 2, y - fw * 2, w + fw * 4, h + fw * 4);
  fill(a, o.frame || '#9aa0a5', x - fw, y - fw, w + fw * 2, h + fw * 2);
  glass(a, x, y, w, h, o.tone);
  room(e, x, y, w, h, o.type || 'home');
  for (let k = 1; k < panes; k++) { const mx = x + (w * k) / panes - fw / 2; fill(a, o.frame || '#9aa0a5', mx, y, fw, h); e.clearRect(mx, y, fw, h); }
  if (o.transom) { const ty = y + h * o.transom; fill(a, o.frame || '#9aa0a5', x, ty, w, fw); e.clearRect(x, ty, w, fw); }
  if (o.grille) for (let yy = y + 0.03; yy < y + h; yy += 0.035) { fill(a, '#b8bcbf', x - fw, yy, w + fw * 2, 0.008); e.clearRect(x, yy, w, 0.008); }
  if (o.sill !== false) { fill(a, o.sillCol || '#c9c6bd', x - fw * 2.5, y + h + fw, w + fw * 5, 0.022); stain(a, x - fw, y + h + fw + 0.022, w + fw * 2, 0.22, 0.22); }
}
function concrete(a, base, seams = true) {
  fill(a, base, 0, 0, 1, 1);
  if (seams) {
    a.fillStyle = 'rgba(0,0,0,0.18)'; a.fillRect(0, 0, 0.004, 1); a.fillRect(0.5, 0, 0.003, 1); a.fillRect(0, 0.5, 1, 0.003); a.fillRect(0, 0.998, 1, 0.003);
    a.fillStyle = 'rgba(0,0,0,0.45)';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { a.beginPath(); a.arc(0.06 + i * 0.25 + 0.06, 0.06 + j * 0.25, 0.006, 0, 7); a.fill(); }
  }
  streaks(a, 10, 0.12);
}
function cellDo(ctxs, idx, fn) {
  const col = idx % 4, row = idx >> 2;
  for (const c of ctxs) { c.save(); c.translate(col * S, row * S); c.scale(S, S); c.beginPath(); c.rect(0, 0, 1, 1); c.clip(); }
  fn(...ctxs);
  for (const c of ctxs) c.restore();
  noise(ctxs[0], col, row, 0.10);
}

function paintUpper(a, e) {
  const T = (rgb, mortar, tw = 0.034, th = 0.014, jit = 0.07) => tiles(a, 0, 0, 1, 1, tw, th, rgb, jit, mortar);
  cellDo([a, e], 0, () => { // beige tile
    T([188, 174, 150], '#a59985'); fill(a, 'rgba(0,0,0,0.25)', 0, 0.975, 1, 0.025);
    win(a, e, 0.17, 0.24, 0.66, 0.5, { panes: 2 });
    fill(a, '#8d918f', 0.7, 0.8, 0.12, 0.06); // AC sleeve cover
    streaks(a, 4, 0.1);
  });
  cellDo([a, e], 1, () => { // brown tile twin windows
    T([112, 84, 68], '#5a463b', 0.034, 0.014, 0.1);
    win(a, e, 0.08, 0.27, 0.36, 0.44, { panes: 2, frame: '#5e6266' });
    win(a, e, 0.56, 0.27, 0.36, 0.44, { panes: 2, frame: '#5e6266' });
    fill(a, 'rgba(0,0,0,0.3)', 0, 0.96, 1, 0.04);
  });
  cellDo([a, e], 2, () => { // exposed concrete slit window
    concrete(a, '#8f8d88');
    win(a, e, 0.3, 0.14, 0.4, 0.64, { panes: 1, frame: '#3a3e42', transom: 0.7, sillCol: '#7d7b77' });
  });
  cellDo([a, e], 3, () => { // concrete balcony doors
    concrete(a, '#a4a29c');
    win(a, e, 0.08, 0.1, 0.84, 0.88, { panes: 4, frame: '#a9aeb2', sill: false });
    e.save(); e.globalCompositeOperation = 'multiply';
    hgrad(e, 0.08, 0.1, 0.84, 0.88, [[0, '#d8b890'], [0.18, '#ffffff'], [0.82, '#ffffff'], [1, '#d8b890']]); e.restore();
  });
  cellDo([a, e], 4, () => { // white stucco grilled window
    fill(a, '#d7d2c7', 0, 0, 1, 1); streaks(a, 8, 0.1);
    win(a, e, 0.2, 0.25, 0.6, 0.46, { panes: 2, grille: true });
    fill(a, 'rgba(0,0,0,0.12)', 0, 0.985, 1, 0.015);
  });
  cellDo([a, e], 5, () => { // cream stucco + shutter box
    fill(a, '#ccbe9f', 0, 0, 1, 1); streaks(a, 8, 0.1);
    win(a, e, 0.22, 0.28, 0.56, 0.46, { panes: 2 });
    fill(a, '#9a9284', 0.19, 0.2, 0.62, 0.07); fill(a, 'rgba(0,0,0,0.3)', 0.19, 0.27, 0.62, 0.008);
    fill(a, '#8a8476', 0.16, 0.27, 0.03, 0.47); fill(a, '#8a8476', 0.81, 0.27, 0.03, 0.47);
  });
  cellDo([a, e], 6, () => { // blue curtain wall
    glass(a, 0, 0, 1, 0.82, [22, 40, 58]); room(e, 0, 0, 1, 0.82, 'office');
    vgrad(a, 0, 0.82, 1, 0.18, [[0, '#26323d'], [1, '#1c252e']]);
    fill(a, '#6e7883', 0, 0, 0.016, 1); fill(a, '#6e7883', 0.492, 0, 0.016, 1); fill(a, '#6e7883', 0.984, 0, 0.016, 1);
    e.clearRect(0, 0, 0.016, 1); e.clearRect(0.492, 0, 0.016, 1); e.clearRect(0.984, 0, 0.016, 1);
    fill(a, '#7c8792', 0, 0.82, 1, 0.012);
  });
  cellDo([a, e], 7, () => { // green glass + stone spandrel
    fill(a, '#7e8b84', 0, 0, 1, 1); fill(a, 'rgba(255,255,255,0.08)', 0, 0.7, 1, 0.01);
    glass(a, 0.02, 0.08, 0.96, 0.6, [24, 40, 38]); room(e, 0.02, 0.08, 0.96, 0.6, 'office');
    for (const mx of [0.02, 0.34, 0.66, 0.97]) { fill(a, '#5e6a66', mx - 0.008, 0.08, 0.016, 0.6); e.clearRect(mx - 0.008, 0.08, 0.016, 0.6); }
    stain(a, 0, 0.69, 1, 0.2, 0.15);
  });
  cellDo([a, e], 8, () => { // silver metal ribbon window
    fill(a, '#b6babe', 0, 0, 1, 1);
    for (let y = 0; y < 1; y += 0.2) fill(a, 'rgba(0,0,0,0.16)', 0, y, 1, 0.006);
    fill(a, 'rgba(255,255,255,0.15)', 0, 0.07, 1, 0.01);
    glass(a, 0, 0.28, 1, 0.42, [26, 34, 44]); room(e, 0, 0.28, 1, 0.42, 'office');
    for (const mx of [0, 0.333, 0.666, 1]) { fill(a, '#8c9196', mx - 0.009, 0.28, 0.018, 0.42); e.clearRect(mx - 0.009, 0.28, 0.018, 0.42); }
    streaks(a, 5, 0.06);
  });
  cellDo([a, e], 9, () => { // dark metal punched
    fill(a, '#3c3f43', 0, 0, 1, 1);
    for (let x = 0; x < 1; x += 0.25) fill(a, 'rgba(255,255,255,0.06)', x, 0, 0.005, 1);
    fill(a, '#1c1e20', 0.22, 0.22, 0.56, 0.56);
    win(a, e, 0.25, 0.25, 0.5, 0.5, { panes: 1, frame: '#2a2c2f', sill: false, reveal: false, type: 'office' });
  });
  cellDo([a, e], 10, () => { // tenant big glass
    tiles(a, 0, 0, 1, 1, 0.05, 0.02, [192, 186, 176], 0.05, '#aaa49a');
    fill(a, '#e6e4de', 0.04, 0.04, 0.92, 0.12); fill(a, 'rgba(0,0,0,0.2)', 0.04, 0.16, 0.92, 0.006);
    win(a, e, 0.06, 0.21, 0.88, 0.58, { panes: 3, type: 'office', frame: '#a7acb0' });
  });
  cellDo([a, e], 11, () => { // pencil dark tile
    T([74, 74, 80], '#3c3c40', 0.03, 0.03, 0.12);
    win(a, e, 0.3, 0.12, 0.4, 0.7, { panes: 1, frame: '#2e3135', transom: 0.25 });
  });
  cellDo([a, e], 12, () => { // blank concrete
    concrete(a, '#8a8883'); streaks(a, 14, 0.14);
    if (pr() < 2) { fill(a, '#6c6a66', 0.7, 0.3, 0.08, 0.08); fill(a, '#3a3836', 0.71, 0.31, 0.06, 0.06); }
  });
  cellDo([a, e], 13, () => { // tile side wall, frosted window
    T([168, 160, 146], '#958d80');
    fill(a, '#9aa0a2', 0.39, 0.29, 0.22, 0.22); vgrad(a, 0.4, 0.3, 0.2, 0.2, [[0, '#c4c9cb'], [1, '#9ca2a4']]);
    room(e, 0.4, 0.3, 0.2, 0.2, 'frost'); stain(a, 0.39, 0.51, 0.22, 0.25, 0.2);
  });
  cellDo([a, e], 14, () => { // louvres
    fill(a, '#2a2d30', 0, 0, 1, 1);
    for (let y = 0; y < 1; y += 0.045) { fill(a, '#4a4e52', 0, y, 1, 0.012); fill(a, '#151719', 0, y + 0.012, 1, 0.01); }
    for (const x of [0, 0.5]) fill(a, '#1b1d1f', x, 0, 0.012, 1);
  });
  cellDo([a, e], 15, () => { // lap siding house
    fill(a, '#c5c0b4', 0, 0, 1, 1);
    for (let y = 0; y < 1; y += 0.045) { fill(a, 'rgba(0,0,0,0.16)', 0, y, 1, 0.006); fill(a, 'rgba(255,255,255,0.12)', 0, y + 0.006, 1, 0.004); }
    win(a, e, 0.25, 0.3, 0.5, 0.44, { panes: 2 });
    fill(a, '#8f897d', 0.22, 0.23, 0.56, 0.065);
  });
}

function shopFrame(a, e, x, y, w, h, opts = {}) {
  const fw = opts.fw ?? 0.014, col = opts.frame || '#9ca1a6';
  fill(a, col, x - fw, y - fw, w + fw * 2, h + fw * 2);
  glass(a, x, y, w, h, opts.tone || [20, 24, 30]);
  return fw;
}
function mullions(a, e, x, y, w, h, n, col = '#9ca1a6', fw = 0.012) {
  for (let k = 1; k < n; k++) { const mx = x + (w * k) / n - fw / 2; fill(a, col, mx, y, fw, h); e.clearRect(mx, y, fw, h); }
}
function fascia(a, col, h = 0.17) { fill(a, col, 0, 0, 1, h); fill(a, 'rgba(0,0,0,0.35)', 0, h, 1, 0.01); }
function kick(a, col = '#5a5a5a') { fill(a, col, 0, 0.955, 1, 0.045); }
function shelves(e, x, y, w, h, bright, rows = 4) {
  for (let r = 0; r < rows; r++) {
    const yy = y + (h * r) / rows;
    fill(e, 'rgba(60,60,60,1)', x, yy + h / rows - 0.01, w, 0.01);
    for (let xx = x; xx < x + w; xx += 0.012 + pr() * 0.02) {
      const hue = (pr() * 360) | 0;
      e.fillStyle = `hsl(${hue},${50 + pr() * 40}%,${bright * (40 + pr() * 30)}%)`;
      e.fillRect(xx, yy + h / rows * (0.25 + pr() * 0.2), 0.01 + pr() * 0.012, h / rows * 0.55);
    }
  }
}

// ── shop-front painting kit (cell units: x 0..1 ≈ 5.2 m, y 0..1 ≈ 3.9 m, y = 0 is the top of the ground floor)
const AX = 0.74; // 1 unit down ≈ 0.74 units across in metres, so round things are drawn as ellipses
function ell(c, col, x, y, rx, ry) { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 7); c.fill(); }
function poly(c, col, p) { c.fillStyle = col; c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); c.fill(); }
function txt(c, s, x, y, size, col, o = {}) {
  c.save(); c.translate(x, y); c.scale(size * (o.sx ?? AX) / 100, size / 100);
  c.font = `${o.wt || 700} 100px ${o.f || JP_FONT}`; c.textAlign = o.al || 'center'; c.textBaseline = 'middle';
  c.fillStyle = col; c.fillText(s, 0, 0); c.restore();
}
function cut(a, e, col, x, y, w, h) { fill(a, col, x, y, w, h); e.clearRect(x, y, w, h); }
/** Extruded metal / timber member: lit edge, shaded edge, never emissive. */
function bar(a, e, x, y, w, h, col = '#a9afb5') {
  cut(a, e, col, x, y, w, h);
  if (w < h) { fill(a, 'rgba(255,255,255,0.3)', x, y, w * 0.3, h); fill(a, 'rgba(0,0,0,0.35)', x + w * 0.72, y, w * 0.28, h); }
  else { fill(a, 'rgba(255,255,255,0.3)', x, y, w, h * 0.3); fill(a, 'rgba(0,0,0,0.35)', x, y + h * 0.72, w, h * 0.28); }
}
function frameBox(a, e, x, y, w, h, col, fw = 0.012) {
  bar(a, e, x - fw, y - fw, w + fw * 2, fw, col); bar(a, e, x - fw, y + h, w + fw * 2, fw, col);
  bar(a, e, x - fw, y, fw, h, col); bar(a, e, x + w, y, fw, h, col);
}
/** Room behind glass: P(u, v, z) → canvas point; u across, v 0 ceiling .. 1 floor, z 0 glass .. 1 back wall. */
function roomP(x, y, w, h, vx, vy, d) {
  const X = x + w * vx, Y = y + h * vy;
  return (u, v, z) => { const k = z * d, px = x + w * u, py = y + h * v; return [px + (X - px) * k, py + (Y - py) * k]; };
}
function qP(c, col, P, u0, v0, z0, u1, v1, z1, plane) { // plane: 'z' face-on, 'u' side wall, 'v' floor/ceiling
  let p;
  if (plane === 'z') p = [...P(u0, v0, z0), ...P(u1, v0, z0), ...P(u1, v1, z0), ...P(u0, v1, z0)];
  else if (plane === 'u') p = [...P(u0, v0, z0), ...P(u0, v0, z1), ...P(u0, v1, z1), ...P(u0, v1, z0)];
  else p = [...P(u0, v0, z0), ...P(u1, v0, z0), ...P(u1, v0, z1), ...P(u0, v0, z1)];
  poly(c, col, p);
}
function shell(e, P, o) {
  const A = P(0, 0, 0), B = P(1, 0, 0), C = P(1, 1, 0), D = P(0, 1, 0), a = P(0, 0, 1), b = P(1, 0, 1), c = P(1, 1, 1), d = P(0, 1, 1);
  const lg = (y0, y1, c0, c1) => { const g = e.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, c0); g.addColorStop(1, c1); return g; };
  poly(e, o.wall, [...A, ...a, ...d, ...D]); poly(e, o.wall2 || o.wall, [...B, ...b, ...c, ...C]);
  poly(e, lg(A[1], a[1], o.ceil[0], o.ceil[1]), [...A, ...B, ...b, ...a]);
  poly(e, lg(c[1], C[1], o.floor[0], o.floor[1]), [...d, ...c, ...C, ...D]);
  fill(e, o.back, a[0], a[1], b[0] - a[0], d[1] - a[1]);
  return { x0: a[0], y0: a[1], x1: b[0], y1: d[1] };
}
function ceilLights(e, P, zs, spans, col, th = 0.035) {
  for (const z of zs) for (const [u0, u1] of spans) {
    qP(e, col, P, u0, 0.004, z, u1, 0.004, z + th, 'v');
    const [gx, gy] = P((u0 + u1) / 2, 0.02, z + th / 2), [gx2] = P(u1, 0, z);
    e.save(); e.globalAlpha = 0.25; radial(e, gx, gy, Math.abs(gx2 - gx) * 1.1, col, 'rgba(255,255,255,0)'); e.restore();
  }
}
const hsl = (h, s, l) => `hsl(${h | 0},${s | 0}%,${l | 0}%)`;
/** Rows of small goods on a face-on shelf. */
function goods(e, x, y, w, h, rows, o = {}) {
  const rh = h / rows;
  for (let r = 0; r < rows; r++) {
    const yy = y + r * rh;
    fill(e, o.shelf || '#d8dcdf', x, yy + rh * 0.88, w, rh * 0.12);
    fill(e, 'rgba(0,0,0,0.35)', x, yy, w, rh * 0.1);
    for (let xx = x; xx < x + w;) {
      const bw = Math.min(x + w - xx, (o.min ?? 0.005) + pr() * (o.vr ?? 0.012)), bh = rh * (0.3 + pr() * 0.5);
      const hue = o.hues ? o.hues[(pr() * o.hues.length) | 0] + (pr() - 0.5) * 24 : pr() * 360;
      e.fillStyle = hsl(hue, (o.sat ?? 55) * (0.4 + pr() * 0.7), (o.lit ?? 55) * (0.65 + pr() * 0.55));
      e.fillRect(xx, yy + rh * 0.88 - bh, bw * 0.9, bh);
      if (pr() < 0.45) fill(e, 'rgba(255,255,255,0.4)', xx, yy + rh * 0.88 - bh * 0.6, bw * 0.9, bh * 0.15);
      xx += bw;
    }
  }
}
/** Goods on a shelf side that recedes into the room (plane u = const). */
function goodsP(e, P, u, v0, v1, z0, z1, rows, o = {}) {
  const rv = (v1 - v0) / rows;
  qP(e, o.back || '#8a9096', P, u, v0, z0, 0, v1, z1, 'u');
  for (let r = 0; r < rows; r++) {
    const va = v0 + r * rv;
    for (let z = z0; z < z1;) {
      const dz = Math.min(z1 - z, 0.015 + pr() * 0.03), top = va + rv * (0.15 + pr() * 0.4);
      const hue = o.hues ? o.hues[(pr() * o.hues.length) | 0] : pr() * 360;
      qP(e, hsl(hue, (o.sat ?? 55) * (0.4 + pr() * 0.7), (o.lit ?? 55) * (0.6 + pr() * 0.5)), P, u, top, z, 0, va + rv * 0.88, z + dz * 0.85, 'u');
      z += dz;
    }
    qP(e, o.shelf || '#e4e8ea', P, u, va + rv * 0.88, z0, 0, va + rv, z1, 'u');
  }
}
/** Dark figure; H = height in cell-y units (1.7 m ≈ 0.44). seated: torso only, sitting at yb. */
function person(e, col, x, yb, H, seated = false, turn = 0) {
  const top = seated ? yb - H * 0.52 : yb - H, ry = H * 0.065, rx = ry * AX, sw = H * 0.115;
  ell(e, col, x + turn * rx * 0.3, top + ry, rx, ry);
  const sh = top + ry * 2.2, hip = seated ? yb : yb - H * 0.02;
  e.fillStyle = col; e.beginPath();
  e.moveTo(x - rx * 0.5, top + ry * 1.8); e.lineTo(x + rx * 0.5, top + ry * 1.8);
  e.quadraticCurveTo(x + sw, sh, x + sw * 0.95, sh + ry * 1.2);
  e.lineTo(x + sw * (seated ? 0.9 : 0.5), hip); e.lineTo(x - sw * (seated ? 0.9 : 0.5), hip);
  e.lineTo(x - sw * 0.95, sh + ry * 1.2); e.quadraticCurveTo(x - sw, sh, x - rx * 0.5, top + ry * 1.8);
  e.fill();
}
function stool(e, col, x, yb, H) { fill(e, col, x - 0.014, yb - H, 0.028, H * 0.14); fill(e, col, x - 0.003, yb - H, 0.006, H); fill(e, col, x - 0.012, yb - 0.004, 0.024, 0.004); }
/** Glass: dim the interior where the street reflects (awning shade at the top, pavement and kerb at the bottom),
 *  a soft diagonal sheen, then the same on the albedo. Call before cutting frames. */
function glaze(a, e, x, y, w, h, k = 1) {
  e.save(); e.beginPath(); e.rect(x, y, w, h); e.clip();
  e.globalCompositeOperation = 'multiply';
  vgrad(e, x, y, w, h, [[0, 'rgb(110,112,118)'], [0.16, 'rgb(222,222,226)'], [0.7, 'rgb(236,236,236)'], [1, 'rgb(130,132,140)']]);
  hgrad(e, x, y, w, h, [[0, 'rgb(175,177,184)'], [0.12, 'rgb(255,255,255)'], [0.88, 'rgb(255,255,255)'], [1, 'rgb(175,177,184)']]);
  // the opposite side of the street, faintly mirrored: a darker band of building and a lit strip of signs
  e.globalAlpha = 0.5 * k; fill(e, 'rgb(150,152,165)', x, y + h * 0.18, w, h * 0.22); e.globalAlpha = 1;
  e.globalCompositeOperation = 'source-over'; e.globalAlpha = 0.06 * k; e.fillStyle = '#dfe8ff';
  for (const [s, bw] of [[0.15, 0.22], [0.55, 0.07], [0.72, 0.12]]) { e.beginPath(); e.moveTo(x + w * s, y); e.lineTo(x + w * (s + bw), y); e.lineTo(x + w * (s + bw - 0.3), y + h); e.lineTo(x + w * (s - 0.3), y + h); e.fill(); }
  e.restore();
  a.save(); a.beginPath(); a.rect(x, y, w, h); a.clip();
  a.globalAlpha = 0.07; a.fillStyle = '#e8f0ff';
  a.beginPath(); a.moveTo(x + w * 0.6, y); a.lineTo(x + w * 0.66, y); a.lineTo(x + w * 0.36, y + h); a.lineTo(x + w * 0.3, y + h); a.fill();
  a.globalAlpha = 0.3; vgrad(a, x, y + h * 0.82, w, h * 0.18, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,1)']]);
  a.restore();
}
function glassPane(a, x, y, w, h, tone) { glass(a, x, y, w, h, tone || [20, 24, 30]); }
/** Step + threshold under a frontage. */
function plinth(a, e, x, w, col = '#8c8a84') {
  cut(a, e, col, x, 0.955, w, 0.045); fill(a, 'rgba(255,255,255,0.22)', x, 0.955, w, 0.006); fill(a, 'rgba(0,0,0,0.3)', x, 0.993, w, 0.007);
}
/** Glass door leaf: frame, kick plate, push bar or pull handle, a little sticker. */
function doorLeaf(a, e, x, y, w, h, col, o = {}) {
  const fw = o.fw ?? 0.012;
  frameBox(a, e, x + fw, y + fw, w - fw * 2, h - fw * 2, col, fw);
  const kh = o.kick ?? 0.05;
  if (kh) { cut(a, e, o.kickCol || '#8e9398', x + fw, y + h - fw - kh, w - fw * 2, kh); fill(a, 'rgba(255,255,255,0.12)', x + fw, y + h - fw - kh, w - fw * 2, 0.004); }
  if (o.handle === 'pull') { const hx = o.right ? x + w * 0.16 : x + w * 0.84 - 0.008; bar(a, e, hx, y + h * 0.35, 0.008, h * 0.32, o.hcol || '#d0d4d8'); }
  else if (o.handle !== 'none') { bar(a, e, x + fw * 1.5, y + h * 0.56, w - fw * 3, 0.011, o.hcol || '#c4c8cc'); fill(a, 'rgba(0,0,0,0.25)', x + fw * 1.5, y + h * 0.56 + 0.011, w - fw * 3, 0.004); }
  if (o.sticker) txt(a, o.sticker, x + w / 2, y + h * 0.5, 0.022, 'rgba(255,255,255,0.75)');
}
function poster(a, e, x, y, w, h, bg, fg, s1, s2) {
  for (const [c, k] of [[a, 1], [e, 0.45]]) {
    c.save(); c.globalAlpha = k; fill(c, bg, x, y, w, h); fill(c, fg, x, y + h * 0.62, w, h * 0.38);
    txt(c, s1, x + w / 2, y + h * 0.3, h * 0.26, fg, { wt: 900 }); if (s2) txt(c, s2, x + w / 2, y + h * 0.8, h * 0.16, bg, { wt: 800 });
    c.restore();
  }
}
function wood(a, x, y, w, h, base, gap = 0.024) {
  fill(a, base, x, y, w, h);
  for (let xx = x; xx < x + w; xx += gap) { fill(a, 'rgba(0,0,0,0.28)', xx, y, 0.003, h); fill(a, `rgba(255,220,180,${0.03 + pr() * 0.05})`, xx + 0.004, y, gap - 0.006, h); }
}
function steam(e, x, y, n = 6) {
  e.save();
  for (let i = 0; i < n; i++) { e.globalAlpha = 0.08 + pr() * 0.06; radial(e, x + (pr() - 0.5) * 0.06, y - i * 0.025, 0.025 + i * 0.006, 'rgba(255,250,240,1)', 'rgba(255,250,240,0)'); }
  e.restore();
}
function shutterSlats(a, x, y, w, h, base = [150, 154, 158]) {
  vgrad(a, x, y, w, h, [[0, rgbs(base, 1.05)], [1, rgbs(base, 0.82)]]);
  for (let yy = y; yy < y + h; yy += 0.019) { fill(a, 'rgba(255,255,255,0.2)', x, yy, w, 0.004); fill(a, 'rgba(0,0,0,0.26)', x, yy + 0.013, w, 0.006); }
  for (let i = 0; i < 5; i++) { const sx = x + pr() * w; stain(a, sx, y + h * 0.3, 0.01 + pr() * 0.03, h * 0.7, 0.12); }
  a.save(); a.globalAlpha = 0.28; vgrad(a, x, y + h * 0.7, w, h * 0.3, [[0, 'rgba(70,50,30,0)'], [1, 'rgba(70,50,30,1)']]); a.restore();
  fill(a, '#4c5055', x, y + h - 0.022, w, 0.022); fill(a, 'rgba(255,255,255,0.2)', x, y + h - 0.022, w, 0.003);
  fill(a, '#3a3d40', x + w * 0.48, y + h - 0.03, w * 0.04, 0.008); // lock
}

function paintShops(a, e) {
  // ── 0 konbini: aluminium frame, auto doors, white strip lights, magazines at the glass, fridges at the back, ATM corner
  cellDo([a, e], SH.konbini, () => {
    fill(a, '#3c3f42', 0, 0, 1, 1);
    fill(a, '#eef0f1', 0, 0, 1, 0.12); fill(a, '#1aa39a', 0, 0.085, 1, 0.017); fill(a, '#f08a24', 0, 0.102, 1, 0.012);
    fill(a, '#2a2d30', 0, 0.12, 1, 0.035); for (let x = 0.08; x < 1; x += 0.14) { fill(a, '#d8dde0', x, 0.142, 0.02, 0.006); }
    const gx = 0.02, gy = 0.165, gw = 0.96, gh = 0.79;
    glassPane(a, gx, gy, gw, gh);
    const P = roomP(gx, gy, gw, gh, 0.44, 0.4, 0.5);
    const B = shell(e, P, { wall: '#d6dde1', ceil: ['#f2f5f6', '#e4eaec'], floor: ['#d2d8da', '#a4abae'], back: '#cfd6da' });
    // drinks fridges across the back wall
    const fw2 = (B.x1 - B.x0) / 7;
    for (let k = 0; k < 7; k++) {
      const fx = B.x0 + k * fw2; fill(e, '#5c6266', fx, B.y0 + 0.01, fw2, B.y1 - B.y0 - 0.01);
      fill(e, '#f4fbff', fx + 0.004, B.y0 + 0.016, fw2 - 0.008, B.y1 - B.y0 - 0.05);
      goods(e, fx + 0.006, B.y0 + 0.02, fw2 - 0.012, B.y1 - B.y0 - 0.06, 5, { min: 0.004, vr: 0.004, sat: 75, lit: 55, shelf: '#c0c8cc' });
    }
    ceilLights(e, P, [0.08, 0.28, 0.48, 0.68, 0.88], [[0.06, 0.3], [0.38, 0.62], [0.7, 0.94]], '#ffffff', 0.03);
    // gondolas receding (left of the vanishing point: we see their right sides)
    for (const [u0, u1] of [[0.04, 0.12], [0.2, 0.28]]) {
      goodsP(e, P, u1, 0.5, 1, 0.12, 0.85, 4, { sat: 60, lit: 58 });
      const f0 = P(u0, 0.5, 0.12), f1 = P(u1, 1, 0.12);
      fill(e, '#e9eef0', f0[0], f0[1], f1[0] - f0[0], f1[1] - f0[1]);
      goods(e, f0[0] + 0.003, f0[1] + 0.005, f1[0] - f0[0] - 0.006, f1[1] - f0[1] - 0.01, 4, { sat: 70, lit: 55 });
    }
    // counter + register on the right, staff behind
    qP(e, '#eef1f2', P, 0.62, 0.62, 0.2, 0.96, 0.62, 0.5, 'v');
    qP(e, '#b9c0c4', P, 0.62, 0.62, 0.2, 0.96, 1, 0.2, 'z');
    goods(e, ...(() => { const p0 = P(0.66, 0.2, 0.62), p1 = P(0.95, 0.5, 0.62); return [p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]]; })(), 5, { min: 0.003, vr: 0.003, sat: 40, lit: 50 });
    { const [px, py] = P(0.74, 0.62, 0.4); person(e, '#3a4650', px, py, 0.2, true); fill(e, '#2e3438', px + 0.03, py - 0.035, 0.035, 0.03); fill(e, '#7ad0ff', px + 0.033, py - 0.032, 0.028, 0.012); }
    { const [px, py] = P(0.33, 1, 0.45); person(e, '#2a3036', px, py, 0.3); }
    // ATM corner (far right pane)
    { const p0 = P(0.86, 0.38, 0.05), p1 = P(0.98, 1, 0.05); fill(e, '#8a9298', p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); fill(e, '#4a8ad8', p0[0] + 0.012, p0[1] + 0.05, p1[0] - p0[0] - 0.024, 0.05); fill(e, '#2a3034', p0[0] + 0.015, p0[1] + 0.13, p1[0] - p0[0] - 0.03, 0.02); txt(e, 'ATM', (p0[0] + p1[0]) / 2, p0[1] + 0.025, 0.025, '#ffffff', { wt: 900 }); }
    // magazine rack along the window, then the low counter wall
    fill(e, '#c9cfd2', 0.03, 0.73, 0.58, 0.13);
    for (let r = 0; r < 2; r++) for (let x = 0.035; x < 0.6;) { const mw = 0.022 + pr() * 0.012; e.fillStyle = hsl(pr() * 360, 30 + pr() * 50, 35 + pr() * 40); e.fillRect(x, 0.74 + r * 0.06, mw - 0.003, 0.05); fill(e, 'rgba(255,255,255,0.6)', x + 0.002, 0.745 + r * 0.06, mw * 0.6, 0.008); x += mw; }
    fill(e, '#7a8186', 0.03, 0.86, 0.58, 0.095);
    fill(e, '#3a3e42', 0.625, 0.915, 0.18, 0.04); // floor mat
    glaze(a, e, gx, gy, gw, gh);
    poster(a, e, 0.08, 0.5, 0.07, 0.12, '#f4f0e6', '#d8302a', '新', 'NEW');
    poster(a, e, 0.42, 0.52, 0.08, 0.1, '#ffe14a', '#1a1a1a', '¥128', '');
    txt(a, '24H', 0.9, 0.3, 0.05, 'rgba(255,255,255,0.8)', { wt: 900 });
    // frame: transom, mullions, door leaves
    const col = '#a9afb5';
    bar(a, e, gx, 0.33, 0.6, 0.012, col); bar(a, e, 0.81, 0.33, 0.17, 0.012, col);
    for (const x of [gx - 0.012, 0.31, 0.605, 0.81, 0.98]) bar(a, e, x, gy, 0.014, gh, col);
    bar(a, e, gx, gy - 0.012, gw, 0.012, col);
    doorLeaf(a, e, 0.619, 0.345, 0.096, 0.61, col, { sticker: '自動' }); doorLeaf(a, e, 0.715, 0.345, 0.096, 0.61, col, { sticker: 'ドア' });
    bar(a, e, 0.619, 0.333, 0.192, 0.012, col); cut(a, e, '#2e3236', 0.68, 0.336, 0.07, 0.008);
    plinth(a, e, 0, 1, '#7c8084');
  });

  // ── 1 izakaya: timber lattice window, sliding door (plain timber above it for the noren), warm low light
  cellDo([a, e], SH.izakaya, () => {
    wood(a, 0, 0, 1, 1, '#3a2618', 0.03); fill(a, '#24170e', 0, 0, 1, 0.17); fill(a, 'rgba(0,0,0,0.4)', 0, 0.17, 1, 0.01);
    const wx = 0.04, wy = 0.36, ww = 0.42, wh = 0.44;
    glassPane(a, wx, wy, ww, wh, [30, 20, 12]);
    const P = roomP(wx, wy, ww, wh, 0.5, 0.35, 0.55);
    shell(e, P, { wall: '#c08850', ceil: ['#7a5230', '#a87444'], floor: ['#8a5a32', '#4a2e18'], back: '#d49a5c' });
    { const p0 = P(0, 0.12, 1), p1 = P(1, 0.5, 1); for (let r = 0; r < 3; r++) for (let x = p0[0]; x < p1[0] - 0.01; x += 0.012) { e.fillStyle = hsl([30, 100, 0, 45][(pr() * 4) | 0], 50, 22 + pr() * 25); e.fillRect(x, p0[1] + r * 0.035 + 0.008, 0.008, 0.026); } }
    for (const lx of [0.25, 0.75]) { const [x, y] = P(lx, 0.08, 0.5); fill(e, '#3a2210', x - 0.001, P(lx, 0, 0.5)[1], 0.002, y - P(lx, 0, 0.5)[1]); radial(e, x, y + 0.01, 0.07, 'rgba(255,200,120,0.9)', 'rgba(255,200,120,0)'); ell(e, '#ffd590', x, y + 0.008, 0.012, 0.012); }
    qP(e, '#c08850', P, 0, 0.62, 0.15, 1, 0.62, 0.55, 'v'); qP(e, '#4a2c16', P, 0, 0.62, 0.15, 1, 1, 0.15, 'z');
    for (const [u, t] of [[0.2, -1], [0.45, 1], [0.72, 0]]) { const [x, y] = P(u, 0.68, 0.12); person(e, '#1e130b', x, y, 0.3, true, t); }
    for (const u of [0.1, 0.32, 0.58, 0.86]) { const [x, y] = P(u, 1, 0.08); stool(e, '#24160c', x, y, 0.1); }
    { const [x, y] = P(0.6, 0.55, 0.6); steam(e, x, y, 5); }
    glaze(a, e, wx, wy, ww, wh, 0.6);
    for (let x = wx; x < wx + ww; x += 0.03) bar(a, e, x, wy, 0.008, wh, '#2a1a10');
    for (const y of [wy + 0.02, wy + wh * 0.55]) bar(a, e, wx, y, ww, 0.01, '#2a1a10');
    frameBox(a, e, wx, wy, ww, wh, '#20140c', 0.016);
    cut(a, e, '#2c1c12', wx - 0.016, 0.81, ww + 0.032, 0.145); for (let x = wx; x < wx + ww; x += 0.03) fill(a, 'rgba(0,0,0,0.3)', x, 0.81, 0.004, 0.145);
    // menu board
    cut(a, e, '#1a120c', 0.475, 0.42, 0.06, 0.3); fill(a, '#e8dcc0', 0.481, 0.43, 0.048, 0.28);
    e.save(); e.globalAlpha = 0.3; fill(e, '#ffe8c0', 0.481, 0.43, 0.048, 0.28); e.restore();
    for (let i = 0; i < 4; i++) { txt(a, '焼鳥酒肴刺身'.substr(i, 1), 0.497, 0.455 + i * 0.06, 0.03, '#2a1a10', { f: JP_SERIF, wt: 900 }); txt(a, ['380', '420', '550', '680'][i], 0.518, 0.455 + i * 0.06, 0.016, '#a02020', { sx: 0.6 }); }
    // sliding door: frosted panes over a wooden lower panel; plain timber above for the noren
    const dx = 0.58, dy = 0.43, dw = 0.36, dh = 0.525;
    vgrad(a, dx, dy, dw, dh, [[0, '#cdb894'], [1, '#a88a62']]);
    vgrad(e, dx, dy, dw, dh, [[0, '#ffd9a0'], [0.7, '#e09a50'], [1, '#a05a28']]);
    e.save(); e.globalAlpha = 0.35; person(e, '#3a2010', dx + 0.1, dy + 0.42, 0.34, true); person(e, '#3a2010', dx + 0.24, dy + 0.4, 0.36, true, 1); e.restore();
    for (let x = dx; x <= dx + dw; x += dw / 6) bar(a, e, x - 0.004, dy, 0.008, dh, '#2a1a10');
    for (let y = dy; y < dy + dh * 0.65; y += 0.06) bar(a, e, dx, y, dw, 0.006, '#2a1a10');
    cut(a, e, '#3a2414', dx, dy + dh * 0.65, dw, dh * 0.35); for (let x = dx; x < dx + dw; x += 0.02) fill(a, 'rgba(0,0,0,0.35)', x, dy + dh * 0.65, 0.004, dh * 0.35);
    bar(a, e, dx + dw / 2 - 0.007, dy, 0.014, dh, '#1e120a'); frameBox(a, e, dx, dy, dw, dh, '#1e120a', 0.016);
    bar(a, e, dx + dw / 2 - 0.03, dy + dh * 0.45, 0.012, 0.05, '#7a6040');
    plinth(a, e, 0, 1, '#5a5650'); fill(a, '#2a2a28', 0.04, 0.955, 0.42, 0.01);
  });

  // ── 2 rolled-down steel shutters (plain, two bays)
  cellDo([a, e], SH.shutter, () => {
    tiles(a, 0, 0, 1, 1, 0.07, 0.03, [140, 136, 128], 0.05, '#7c7870');
    fill(a, '#c9c4ba', 0, 0, 1, 0.13); stain(a, 0, 0.13, 1, 0.1, 0.3);
    cut(a, e, '#6a6e72', 0.02, 0.14, 0.96, 0.05); fill(a, 'rgba(255,255,255,0.18)', 0.02, 0.14, 0.96, 0.006); fill(a, 'rgba(0,0,0,0.3)', 0.02, 0.185, 0.96, 0.005);
    shutterSlats(a, 0.035, 0.19, 0.455, 0.765); shutterSlats(a, 0.51, 0.19, 0.455, 0.765, [140, 146, 150]);
    for (const x of [0.02, 0.49, 0.965]) bar(a, e, x, 0.19, 0.016, 0.765, '#5c6064');
    fill(a, '#f2efe6', 0.22, 0.52, 0.05, 0.065); fill(a, 'rgba(0,0,0,0.5)', 0.226, 0.53, 0.038, 0.004); fill(a, 'rgba(0,0,0,0.4)', 0.226, 0.54, 0.03, 0.004); fill(a, 'rgba(0,0,0,0.4)', 0.226, 0.55, 0.034, 0.004);
    plinth(a, e, 0, 1, '#77746e');
  });

  // ── 3 shutter with faded shop lettering + a small dental clinic door
  cellDo([a, e], SH.shutterDoor, () => {
    tiles(a, 0, 0, 1, 1, 0.05, 0.02, [150, 145, 138], 0.06, '#8a857e');
    fill(a, '#bdb8ae', 0, 0, 0.6, 0.13); stain(a, 0, 0.13, 0.6, 0.1, 0.3);
    cut(a, e, '#6a6e72', 0.02, 0.14, 0.58, 0.05);
    shutterSlats(a, 0.035, 0.19, 0.55, 0.765, [156, 150, 140]);
    a.save(); a.globalAlpha = 0.22; txt(a, '丸八酒店', 0.31, 0.45, 0.11, '#7a2a20', { wt: 900, f: JP_SERIF }); txt(a, 'MARUHACHI LIQUOR', 0.31, 0.56, 0.03, '#2a3a6a', { wt: 800 }); a.restore();
    for (const x of [0.02, 0.585]) bar(a, e, x, 0.19, 0.016, 0.765, '#5c6064');
    // dental clinic: white panel, frosted glazing with a tooth mark, glass door
    fill(a, '#eef0ee', 0.62, 0.0, 0.38, 0.22); fill(a, '#3aa6b8', 0.62, 0.18, 0.38, 0.012);
    txt(a, 'さくら歯科', 0.81, 0.08, 0.06, '#2a6a7a', { wt: 800 }); txt(a, 'DENTAL CLINIC', 0.81, 0.14, 0.022, '#3a8a9a', { wt: 700 });
    const cx = 0.64, cy = 0.25, cw = 0.34, ch = 0.705;
    glassPane(a, cx, cy, cw, ch, [26, 34, 38]);
    const P = roomP(cx, cy, cw, ch, 0.4, 0.42, 0.45);
    shell(e, P, { wall: '#e4eeee', ceil: ['#f4f8f8', '#e8f0f0'], floor: ['#d8dedc', '#aeb6b4'], back: '#dfe9e8' });
    ceilLights(e, P, [0.15, 0.45, 0.75], [[0.2, 0.8]], '#ffffff', 0.03);
    qP(e, '#c8a878', P, 0.5, 0.62, 0.55, 0.95, 1, 0.55, 'z'); qP(e, '#f4f2ee', P, 0.5, 0.6, 0.45, 0.95, 0.6, 0.55, 'v');
    { const [x, y] = P(0.7, 0.62, 0.6); person(e, '#6a8a90', x, y, 0.18, true); }
    { const p0 = P(0.05, 0.75, 0.3), p1 = P(0.35, 0.86, 0.3); fill(e, '#5a8a9a', p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); }
    { const [x, y] = P(0.92, 0.6, 0.15); ell(e, '#3a6a3a', x, y, 0.02, 0.05); }
    glaze(a, e, cx, cy, cw, ch);
    // frosted band with a tooth
    for (const c of [a, e]) { c.save(); c.globalAlpha = c === a ? 0.55 : 0.5; fill(c, c === a ? '#dfe6e6' : '#9aa6a6', cx, cy + 0.3, cw * 0.5, 0.16); c.restore(); }
    ell(a, '#3aa6b8', cx + 0.085, cy + 0.38, 0.02, 0.03); ell(e, '#2a7a88', cx + 0.085, cy + 0.38, 0.02, 0.03);
    txt(a, '診療 9:30–19:00', cx + 0.085, cy + 0.44, 0.016, '#3a5a60', { wt: 600 });
    const col = '#c4c8cc';
    bar(a, e, cx - 0.012, cy, 0.012, ch, col); bar(a, e, cx + cw, cy, 0.012, ch, col); bar(a, e, cx - 0.012, cy - 0.012, cw + 0.024, 0.012, col);
    bar(a, e, cx + cw * 0.5, cy, 0.012, ch, col);
    doorLeaf(a, e, cx + cw * 0.5 + 0.012, cy + 0.12, cw * 0.5 - 0.012, ch - 0.12, col, { handle: 'pull', right: true, sticker: 'PULL' });
    bar(a, e, cx, cy + 0.12, cw, 0.012, col);
    plinth(a, e, 0, 1, '#7a766e');
  });

  // ── 4 narrow stair entrance with a tenant board + hair salon
  cellDo([a, e], SH.entrance, () => {
    tiles(a, 0, 0, 1, 1, 0.06, 0.03, [154, 148, 138], 0.05, '#86817a');
    fill(a, '#a9a49b', 0, 0, 0.36, 0.12);
    // stairwell
    const sx = 0.05, sy = 0.24, sw = 0.24, sh = 0.715;
    glassPane(a, sx, sy, sw, sh, [16, 18, 22]);
    const P = roomP(sx, sy, sw, sh, 0.5, 0.2, 0.7);
    shell(e, P, { wall: '#6a6660', ceil: ['#8a8680', '#a8a49c'], floor: ['#5a5650', '#3a3834'], back: '#8a8680' });
    for (let k = 0; k < 9; k++) { const v = 1 - k * 0.07, z = k * 0.1; qP(e, '#77736c', P, 0.15, v, z, 0.85, v, z + 0.1, 'v'); qP(e, '#4e4c47', P, 0.15, v, z + 0.1, 0.85, v + 0.07, z + 0.1, 'z'); }
    { const [x, y] = P(0.5, 0.02, 0.6); radial(e, x, y + 0.02, 0.07, 'rgba(255,250,235,1)', 'rgba(255,250,235,0)'); }
    glaze(a, e, sx, sy, sw, sh);
    frameBox(a, e, sx, sy, sw, sh, '#3a3d40', 0.012); bar(a, e, sx + sw / 2 - 0.006, sy, 0.012, sh, '#3a3d40');
    // tenant directory: lit name plates
    cut(a, e, '#2a2c2e', 0.3, 0.3, 0.05, 0.3);
    for (let k = 0; k < 6; k++) { fill(e, k === 2 ? '#3a3a3a' : '#f4ecd8', 0.305, 0.31 + k * 0.047, 0.04, 0.036); txt(a, k + 2 + 'F', 0.312, 0.328 + k * 0.047, 0.012, '#222'); }
    // salon
    fill(a, '#f0ece4', 0.37, 0, 0.63, 0.2); txt(a, 'hair & make', 0.62, 0.08, 0.04, '#3a3a3a', { wt: 300, f: 'Georgia, serif' }); txt(a, '髪結 しずく', 0.62, 0.15, 0.03, '#6a5a4a', { wt: 600 });
    const hx = 0.39, hy = 0.23, hw = 0.59, hh = 0.725;
    glassPane(a, hx, hy, hw, hh, [24, 26, 28]);
    const Q = roomP(hx, hy, hw, hh, 0.45, 0.42, 0.42);
    // a room of warm walnut and greige, lit in pools over the chairs (was near-white and read as a light box at night)
    const B = shell(e, Q, { wall: '#8c7964', wall2: '#7e6c5a', ceil: ['#a89a86', '#887a68'], floor: ['#64543f', '#322a22'], back: '#98856f' });
    vgrad(e, B.x0, B.y0, B.x1 - B.x0, B.y1 - B.y0, [[0, 'rgba(0,0,0,0)'], [0.6, 'rgba(0,0,0,0)'], [1, 'rgba(20,14,10,0.45)']]);
    for (let k = 0; k < 3; k++) {
      const x0 = B.x0 + 0.02 + k * (B.x1 - B.x0 - 0.04) / 3, mw = (B.x1 - B.x0 - 0.04) / 3 - 0.02;
      fill(e, '#c8b898', x0 - 0.005, B.y0 + 0.02, mw + 0.01, 0.2); fill(e, '#3e4650', x0, B.y0 + 0.025, mw, 0.19); fill(e, '#6a7680', x0 + mw * 0.1, B.y0 + 0.03, mw * 0.22, 0.18);
      fill(e, '#e8dcc0', x0 + mw * 0.15, B.y0 + 0.012, mw * 0.7, 0.008); // vanity light bar over each mirror
      fill(e, '#3a3028', x0, B.y0 + 0.23, mw, 0.03); // counter
      for (let q = 0; q < 4; q++) fill(e, hsl(pick(pr, [20, 200, 330, 40]), 35, 45 + pr() * 15), x0 + 0.01 + q * mw * 0.12, B.y0 + 0.205, mw * 0.06, 0.025); // bottles
    }
    for (const [u, sit] of [[0.3, 1], [0.62, 1]]) { const [x, y] = Q(u, 0.66, 0.55); fill(e, '#2a2a2c', x - 0.03, y - 0.005, 0.06, 0.06); fill(e, '#1a1a1a', x - 0.004, y + 0.05, 0.008, Q(u, 1, 0.55)[1] - y - 0.05); person(e, '#4a4038', x, y, 0.2, true); fill(e, '#f4f2ee', x - 0.026, y - 0.08, 0.052, 0.07); }
    { const [x, y] = Q(0.45, 1, 0.5); person(e, '#2e2824', x, y, 0.31, false, 1); }
    ceilLights(e, Q, [0.25, 0.6], [[0.27, 0.33], [0.6, 0.66]], '#ffe8c8', 0.03);
    { const [x, y] = Q(0.08, 0.7, 0.1); ell(e, '#3a5a30', x, y, 0.03, 0.07); fill(e, '#5a4a3a', x - 0.012, y + 0.05, 0.024, 0.06); }
    glaze(a, e, hx, hy, hw, hh);
    const col = '#2e3134';
    frameBox(a, e, hx, hy, hw, hh, col, 0.012);
    bar(a, e, hx + 0.38, hy, 0.012, hh, col);
    doorLeaf(a, e, hx + 0.392, hy + 0.13, hw - 0.392, hh - 0.13, col, { handle: 'pull', kick: 0.03, hcol: '#b89a60' });
    bar(a, e, hx, hy + 0.13, hw, 0.01, col);
    txt(a, 'OPEN 10–20', hx + 0.48, hy + 0.32, 0.018, 'rgba(255,255,255,0.8)');
    plinth(a, e, 0, 1, '#7a766e');
  });

  // ── 5 game centre: dark, crane machines at the glass, rows of glowing cabinets behind
  cellDo([a, e], SH.arcade, () => {
    fill(a, '#141418', 0, 0, 1, 1); fill(a, '#1c1c24', 0, 0, 1, 0.15);
    const gx = 0.02, gy = 0.17, gw = 0.96, gh = 0.785;
    glassPane(a, gx, gy, gw, gh, [16, 14, 24]);
    const P = roomP(gx, gy, gw, gh, 0.5, 0.42, 0.55);
    shell(e, P, { wall: '#1a1430', ceil: ['#0c0a18', '#18122a'], floor: ['#2a1a40', '#100a1c'], back: '#20183a' });
    for (const z of [0.15, 0.4, 0.65, 0.9]) { qP(e, '#ff4fd0', P, 0.05, 0.005, z, 0.95, 0.005, z + 0.008, 'v'); qP(e, '#40d8ff', P, 0.05, 0.005, z + 0.06, 0.95, 0.005, z + 0.066, 'v'); }
    // cabinets in two receding rows
    for (const [u, side] of [[0.36, 1], [0.64, -1]]) for (let k = 5; k >= 0; k--) {
      const z = 0.25 + k * 0.12, p0 = P(u - 0.05, 0.55, z), p1 = P(u + 0.05, 1, z);
      fill(e, '#0c0a14', p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]);
      e.fillStyle = hsl((k * 67 + u * 300) % 360, 90, 55); e.fillRect(p0[0] + (p1[0] - p0[0]) * 0.15, p0[1] + (p1[1] - p0[1]) * 0.1, (p1[0] - p0[0]) * 0.7, (p1[1] - p0[1]) * 0.28);
      fill(e, '#ffe070', p0[0], p0[1], p1[0] - p0[0], 0.004);
    }
    // crane machines at the glass
    for (let k = 0; k < 4; k++) {
      const x = 0.04 + k * 0.24 + (k > 1 ? 0.0 : 0), w = 0.17;
      if (k === 2) continue;
      const hue = [300, 190, 0, 50][k];
      fill(e, '#0a0a10', x, 0.3, w, 0.62);
      fill(e, hsl(hue, 100, 62), x, 0.3, w, 0.05); txt(e, ['CATCH!', 'クレーン', '', 'GET!'][k], x + w / 2, 0.325, 0.03, '#ffffff', { wt: 900 });
      fill(e, hsl(hue, 60, 20), x + 0.01, 0.36, w - 0.02, 0.36); radial(e, x + w / 2, 0.37, w * 0.5, hsl(hue, 80, 70), 'rgba(0,0,0,0)');
      for (let p = 0; p < 9; p++) ell(e, hsl(pr() * 360, 70, 55 + pr() * 20), x + 0.025 + pr() * (w - 0.05), 0.64 + pr() * 0.06, 0.016, 0.022);
      fill(e, '#c8c8d0', x + w / 2 - 0.002, 0.36, 0.004, 0.08); fill(e, '#e0e0e8', x + w / 2 - 0.015, 0.44, 0.03, 0.012);
      fill(e, hsl(hue, 100, 55), x, 0.72, w, 0.008); fill(e, '#1a1a24', x, 0.73, w, 0.19); ell(e, '#ff3a3a', x + w * 0.7, 0.77, 0.01, 0.014);
    }
    { const [x, y] = P(0.5, 1, 0.3); person(e, '#05040a', x - 0.04, y, 0.3); person(e, '#05040a', x + 0.06, P(0.6, 1, 0.5)[1], 0.25, false, 1); }
    glaze(a, e, gx, gy, gw, gh, 0.6);
    const col = '#2a2a30';
    for (const x of [gx - 0.012, 0.27, 0.51, 0.75, 0.98]) bar(a, e, x, gy, 0.014, gh, col);
    bar(a, e, gx, gy - 0.012, gw, 0.012, col); bar(a, e, gx, 0.29, gw, 0.01, col);
    plinth(a, e, 0, 1, '#3a3a40');
  });

  // ── 6 ramen: warm timber, window onto the counter, steaming pots, glass sliding door with ticket machine
  cellDo([a, e], SH.ramen, () => {
    wood(a, 0, 0, 1, 1, '#6a4428', 0.034); fill(a, '#2e1e14', 0, 0, 1, 0.16); fill(a, 'rgba(0,0,0,0.4)', 0, 0.16, 1, 0.01);
    const wx = 0.04, wy = 0.3, ww = 0.5, wh = 0.46;
    glassPane(a, wx, wy, ww, wh, [30, 22, 16]);
    const P = roomP(wx, wy, ww, wh, 0.5, 0.3, 0.55);
    const B = shell(e, P, { wall: '#d8c09a', ceil: ['#f4e6cc', '#e8d6b4'], floor: ['#8a6a48', '#5a4028'], back: '#e4d0ae' });
    fill(e, '#c8c8c8', B.x0, B.y0 + 0.05, B.x1 - B.x0, B.y1 - B.y0 - 0.05);
    for (let k = 0; k < 3; k++) { const x = B.x0 + 0.03 + k * 0.06; fill(e, '#9a9ea2', x, B.y1 - 0.06, 0.045, 0.04); steam(e, x + 0.022, B.y1 - 0.07, 6); }
    for (let k = 0; k < 6; k++) { fill(e, '#fff6e0', B.x0 + 0.01 + k * (B.x1 - B.x0 - 0.02) / 6, B.y0 + 0.008, (B.x1 - B.x0) / 6 - 0.008, 0.03); txt(e, '醤塩味噌豚辛特'.substr(k, 1), B.x0 + 0.01 + (k + 0.45) * (B.x1 - B.x0 - 0.02) / 6, B.y0 + 0.023, 0.02, '#4a2a10', { wt: 900 }); }
    { const [x, y] = P(0.65, 0.55, 0.85); person(e, '#f2f2ee', x, y + 0.05, 0.3); ell(e, '#ffffff', x, y - 0.17, 0.014, 0.012); }
    qP(e, '#d8a868', P, 0, 0.6, 0.1, 1, 0.6, 0.45, 'v'); qP(e, '#5a3418', P, 0, 0.6, 0.1, 1, 1, 0.1, 'z');
    for (const [u, t] of [[0.15, 0], [0.4, 1], [0.82, -1]]) { const [x, y] = P(u, 0.66, 0.08); person(e, '#22160c', x, y, 0.3, true, t); }
    ceilLights(e, P, [0.3, 0.7], [[0.15, 0.4], [0.6, 0.85]], '#fffaf0', 0.04);
    glaze(a, e, wx, wy, ww, wh);
    frameBox(a, e, wx, wy, ww, wh, '#3a2a1e', 0.016); bar(a, e, wx + ww / 2 - 0.006, wy, 0.012, wh, '#3a2a1e');
    cut(a, e, '#3a2414', wx - 0.016, 0.776, ww + 0.032, 0.18);
    // glass sliding door (plain above for the noren)
    const dx = 0.62, dy = 0.42, dw = 0.32, dh = 0.535;
    glassPane(a, dx, dy, dw, dh, [30, 22, 16]);
    const Q = roomP(dx, dy, dw, dh, 0.3, 0.2, 0.5);
    shell(e, Q, { wall: '#d4ba92', ceil: ['#f0e0c4', '#e4d0ae'], floor: ['#8a6a48', '#5a4028'], back: '#e0caa4' });
    { const p0 = Q(0.6, 0.15, 0.15), p1 = Q(0.95, 0.8, 0.15); fill(e, '#e8eaec', p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) fill(e, i === 0 && j === 0 ? '#ff5050' : '#f8f4e0', p0[0] + 0.006 + j * (p1[0] - p0[0] - 0.008) / 3, p0[1] + 0.02 + i * 0.028, (p1[0] - p0[0]) / 3 - 0.008, 0.02); fill(e, '#2a2a2a', p0[0] + 0.01, p1[1] - 0.06, p1[0] - p0[0] - 0.02, 0.02); }
    { const [x, y] = Q(0.3, 0.64, 0.5); person(e, '#22160c', x, y, 0.3, true); }
    glaze(a, e, dx, dy, dw, dh);
    doorLeaf(a, e, dx, dy, dw / 2 + 0.006, dh, '#5a4a3a', { handle: 'pull', right: true, kick: 0.04, kickCol: '#4a3a2a' });
    doorLeaf(a, e, dx + dw / 2 - 0.006, dy, dw / 2 + 0.006, dh, '#5a4a3a', { handle: 'none', kick: 0.04, kickCol: '#4a3a2a' });
    txt(a, '営業中', dx + dw * 0.75, dy + 0.2, 0.025, 'rgba(255,240,220,0.85)', { wt: 900 });
    plinth(a, e, 0, 1, '#6a6660');
  });

  // ── 7 drugstore: white, packed shelves, hand-written price cards, stacked boxes outside on the pavement
  cellDo([a, e], SH.drug, () => {
    fill(a, '#d8d8d4', 0, 0, 1, 1); fill(a, '#f4f4f0', 0, 0, 1, 0.13); fill(a, '#d42a2a', 0, 0.105, 1, 0.022);
    const gx = 0.02, gy = 0.16, gw = 0.96, gh = 0.795;
    glassPane(a, gx, gy, gw, gh, [26, 30, 34]);
    const P = roomP(gx, gy, gw, gh, 0.5, 0.4, 0.5);
    const B = shell(e, P, { wall: '#e2e6e8', ceil: ['#f6f8f8', '#eceff0'], floor: ['#d8dcdc', '#a8acae'], back: '#dde2e4' });
    goods(e, B.x0, B.y0 + 0.02, B.x1 - B.x0, B.y1 - B.y0 - 0.02, 6, { sat: 65, lit: 58, min: 0.004, vr: 0.006 });
    ceilLights(e, P, [0.1, 0.3, 0.5, 0.7, 0.9], [[0.05, 0.45], [0.55, 0.95]], '#ffffff', 0.025);
    for (const u of [0.1, 0.27, 0.73, 0.9]) goodsP(e, P, u, 0.42, 1, 0.12, 0.8, 5, { sat: 70, lit: 58 });
    // shelf faces at the glass, packed
    goods(e, 0.03, 0.36, 0.3, 0.42, 5, { sat: 75, lit: 58, min: 0.004, vr: 0.009 }); goods(e, 0.67, 0.36, 0.3, 0.42, 5, { sat: 75, lit: 58, min: 0.004, vr: 0.009 });
    { const [x, y] = P(0.5, 1, 0.4); person(e, '#2a2e34', x, y, 0.3); }
    glaze(a, e, gx, gy, gw, gh, 0.5);
    // hand-written price cards (POP)
    for (let k = 0; k < 16; k++) {
      const ix = k % 8, x = ix < 4 ? 0.04 + ix * 0.07 : 0.68 + (ix - 4) * 0.07, y = 0.37 + ((k / 8) | 0) * 0.17 + (pr() - 0.5) * 0.01;
      const bg = pick(pr, ['#ffe83a', '#ffe83a', '#ff5a3a', '#ffffff']), tilt = (pr() - 0.5) * 0.15;
      for (const [c, kk] of [[a, 1], [e, 1]]) { c.save(); c.translate(x + 0.017, y + 0.02); c.rotate(tilt); c.globalAlpha = kk; fill(c, bg, -0.017, -0.02, 0.034, 0.04); txt(c, '¥' + (98 + ((pr() * 9) | 0) * 100), 0, 0.003, 0.018, bg === '#ff5a3a' ? '#ffffff' : '#d01818', { wt: 900, f: '"Comic Sans MS","Chalkboard SE",' + JP_FONT }); c.restore(); }
    }
    txt(a, '激安', 0.5, 0.24, 0.06, 'rgba(220,30,30,0.85)', { wt: 900 }); txt(e, '激安', 0.5, 0.24, 0.06, '#c01818', { wt: 900 });
    const col = '#b0b4b8';
    for (const x of [gx - 0.012, 0.335, 0.655, 0.98]) bar(a, e, x, gy, 0.014, gh, col);
    bar(a, e, gx, gy - 0.012, gw, 0.012, col); bar(a, e, gx, 0.33, gw, 0.01, col);
    // stacked boxes on wagons outside, lit by the shop
    for (const [x0, x1] of [[0.03, 0.32], [0.68, 0.97]]) {
      cut(a, e, '#9a9ea2', x0, 0.93, x1 - x0, 0.012);
      for (let x = x0; x < x1 - 0.02;) {
        const bw = 0.035 + pr() * 0.03, st = 2 + ((pr() * 3) | 0);
        for (let s = 0; s < st; s++) {
          const bh = 0.04 + pr() * 0.02, y = 0.93 - (s + 1) * 0.05, hue = pick(pr, [0, 45, 200, 120, 330, 30]);
          fill(a, hsl(hue, 70, 55), x, y, bw - 0.004, bh); fill(a, 'rgba(255,255,255,0.7)', x + 0.004, y + 0.01, bw * 0.5, 0.008);
          e.save(); e.globalAlpha = 0.35; fill(e, hsl(hue, 70, 45), x, y, bw - 0.004, bh); e.restore();
        }
        x += bw;
      }
    }
    plinth(a, e, 0, 1, '#8c8a84');
  });

  // ── 8 office lobby + car-park entrance
  cellDo([a, e], SH.lobby, () => {
    fill(a, '#3a3d42', 0, 0, 1, 1);
    const gx = 0.02, gy = 0.04, gw = 0.56, gh = 0.915;
    glassPane(a, gx, gy, gw, gh, [18, 24, 32]);
    const P = roomP(gx, gy, gw, gh, 0.5, 0.5, 0.45);
    const B = shell(e, P, { wall: '#d4c4a8', ceil: ['#e8dcc4', '#d8c8aa'], floor: ['#c8b898', '#7a6a52'], back: '#e0d2b8' });
    for (let k = 0; k < 2; k++) { const x = B.x0 + 0.03 + k * 0.1; fill(e, '#9a9a96', x, B.y0 + 0.06, 0.07, B.y1 - B.y0 - 0.06); fill(e, '#6a6a68', x + 0.034, B.y0 + 0.06, 0.002, B.y1 - B.y0 - 0.06); fill(e, '#ffb040', x + 0.03, B.y0 + 0.035, 0.01, 0.012); }
    for (const z of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const u of [0.2, 0.5, 0.8]) { const [x, y] = P(u, 0, z); ell(e, '#ffffff', x, y + 0.004, 0.012 * (1 - z * 0.45), 0.004); radial(e, x, y + 0.01, 0.04 * (1 - z * 0.4), 'rgba(255,248,230,0.5)', 'rgba(255,248,230,0)'); }
    for (let k = 1; k < 4; k++) fill(e, 'rgba(110,90,70,0.35)', P(0.25 * k, 0.3, 1)[0], B.y0, 0.003, B.y1 - B.y0);
    qP(e, '#5a4632', P, 0.55, 0.7, 0.35, 0.9, 1, 0.35, 'z'); qP(e, '#f2e8d6', P, 0.55, 0.69, 0.3, 0.9, 0.69, 0.35, 'v');
    { const [x, y] = P(0.72, 0.7, 0.45); person(e, '#2a2a30', x, y, 0.16, true); }
    for (const u of [0.2, 0.32, 0.44]) qP(e, '#8a8e92', P, u, 0.78, 0.25, u + 0.012, 1, 0.25, 'z');
    { const [x, y] = P(0.06, 0.8, 0.1); ell(e, '#2e4a28', x, y - 0.06, 0.035, 0.1); fill(e, '#3a3632', x - 0.02, y - 0.01, 0.04, 0.1); }
    { const [x, y] = P(0.4, 1, 0.55); person(e, '#22252a', x, y, 0.25); }
    glaze(a, e, gx, gy, gw, gh);
    const col = '#4a4e54';
    for (const x of [gx - 0.01, 0.2, 0.39, 0.58]) bar(a, e, x, gy, 0.012, gh, col);
    bar(a, e, gx, gy - 0.01, gw, 0.01, col); bar(a, e, gx, 0.42, gw, 0.008, col);
    doorLeaf(a, e, 0.212, 0.43, 0.089, 0.525, col, { sticker: '' }); doorLeaf(a, e, 0.301, 0.43, 0.089, 0.525, col);
    // car park: header with hazard stripes + clearance sign, ramp going down, fluorescent tubes receding
    fill(a, '#7a7874', 0.6, 0, 0.4, 1); streaks(a, 4, 0.1);
    const kx = 0.63, ky = 0.36, kw = 0.35, kh = 0.6;
    vgrad(a, kx, ky, kw, kh, [[0, '#18181a'], [1, '#2c2c2e']]);
    const Q = roomP(kx, ky, kw, kh, 0.5, 0.75, 0.75);
    e.save(); e.globalAlpha = 0.4;
    shell(e, Q, { wall: '#5a5a58', ceil: ['#3a3a3a', '#5a5a58'], floor: ['#1a1a1a', '#6a6a66'], back: '#0a0a0a' });
    for (const z of [0.1, 0.3, 0.5, 0.7]) qP(e, '#f0f8ff', Q, 0.3, 0.01, z, 0.7, 0.01, z + 0.03, 'v');
    for (const z of [0.2, 0.5]) qP(e, '#e0c040', Q, 0.48, 1, z, 0.52, 1, z + 0.12, 'v');
    e.restore();
    for (let x = kx; x < kx + kw; x += 0.04) { poly(a, '#e8c020', [x, ky - 0.05, x + 0.02, ky - 0.05, x + 0.04, ky, x + 0.02, ky]); }
    fill(a, 'rgba(0,0,0,0.6)', kx, ky - 0.05, kw, 0.003);
    for (let x = kx; x < kx + kw; x += 0.04) poly(a, '#1a1a1a', [x + 0.02, ky - 0.05, x + 0.04, ky - 0.05, x + 0.06, ky, x + 0.04, ky].map((v, i) => i % 2 ? v : Math.min(v, kx + kw)));
    cut(a, e, '#f4f4f0', kx + 0.07, 0.16, 0.21, 0.1); fill(a, '#c82020', kx + 0.07, 0.16, 0.21, 0.025);
    txt(a, '高さ制限 2.1m', kx + 0.175, 0.218, 0.03, '#1a1a1a', { wt: 900 }); txt(a, 'P 入口', kx + 0.175, 0.173, 0.018, '#ffffff', { wt: 900 });
    ell(e, '#ff8a20', kx + 0.32, 0.2, 0.012, 0.016); ell(a, '#ffb050', kx + 0.32, 0.2, 0.012, 0.016);
    bar(a, e, kx - 0.016, ky - 0.05, 0.016, kh + 0.05, '#8a8884'); bar(a, e, kx + kw, ky - 0.05, 0.016, kh + 0.05, '#8a8884');
    plinth(a, e, 0, 0.6, '#6e6c66'); fill(a, '#5a5854', 0.6, 0.955, 0.4, 0.045); fill(a, '#e8c020', 0.63, 0.975, 0.35, 0.006);
  });

  // ── 9 boutique: black steel, spot-lit mannequins, rails at the back, tall glass door with a brass pull
  cellDo([a, e], SH.boutique, () => {
    fill(a, '#16161a', 0, 0, 1, 1); fill(a, '#0e0e10', 0, 0, 1, 0.16); fill(a, '#b89a60', 0, 0.155, 1, 0.005);
    const gx = 0.03, gy = 0.2, gw = 0.94, gh = 0.755;
    glassPane(a, gx, gy, gw, gh, [14, 14, 16]);
    const P = roomP(gx, gy, gw, gh, 0.45, 0.45, 0.45);
    const B = shell(e, P, { wall: '#4a4038', ceil: ['#1a1614', '#2a2420'], floor: ['#a89a88', '#4a4038'], back: '#5a4e44' });
    for (let x = B.x0 + 0.02; x < B.x1 - 0.02; x += 0.012) { e.fillStyle = hsl(20 + pr() * 40, 20 + pr() * 30, 18 + pr() * 30); e.fillRect(x, B.y0 + 0.06, 0.009, 0.14 + pr() * 0.06); }
    fill(e, '#b89a60', B.x0 + 0.02, B.y0 + 0.055, B.x1 - B.x0 - 0.04, 0.004);
    for (const [k, u, hue] of [[0, 0.14, 0], [1, 0.36, 30], [2, 0.58, 210]]) {
      const [x, y] = P(u, 1, 0.12);
      e.save(); e.globalAlpha = 0.85; radial(e, x, P(u, 0, 0.1)[1] + 0.02, 0.12, 'rgba(255,236,205,1)', 'rgba(255,236,205,0)'); e.restore();
      e.save(); e.globalAlpha = 0.5; radial(e, x, y - 0.005, 0.07, 'rgba(255,236,205,1)', 'rgba(255,236,205,0)'); e.restore();
      const H = 0.47, top = y - H;
      ell(e, '#e8e2da', x, top + 0.03, 0.017, 0.028); fill(e, '#d8d2ca', x - 0.004, top + 0.055, 0.008, 0.02);
      const c1 = hsl(hue, k === 1 ? 40 : 30, k === 0 ? 24 : 46), c2 = hsl(hue, 30, 30);
      poly(e, c1, [x - 0.04, top + 0.08, x + 0.04, top + 0.08, x + (k === 0 ? 0.075 : 0.05), y - (k === 2 ? 0.16 : 0.1), x - (k === 0 ? 0.075 : 0.05), y - (k === 2 ? 0.16 : 0.1)]);
      fill(e, 'rgba(255,255,255,0.12)', x - 0.04, top + 0.08, 0.02, 0.2);
      if (k === 2) { fill(e, c2, x - 0.028, y - 0.16, 0.024, 0.13); fill(e, c2, x + 0.004, y - 0.16, 0.024, 0.13); }
      fill(e, '#3a3632', x - 0.003, y - (k === 2 ? 0.03 : 0.1), 0.006, k === 2 ? 0.025 : 0.09); fill(e, '#2a2622', x - 0.03, y - 0.006, 0.06, 0.006);
    }
    { const [x, y] = P(0.48, 1, 0.65); person(e, '#1e1a16', x, y, 0.22, false, -1); }
    glaze(a, e, gx, gy, gw, gh, 0.7);
    txt(a, 'ATELIER 糸', 0.3, 0.3, 0.04, 'rgba(210,180,120,0.9)', { wt: 300, f: 'Georgia, serif' });
    const col = '#1c1c20';
    frameBox(a, e, gx, gy, gw, gh, col, 0.012);
    bar(a, e, 0.74, gy, 0.012, gh, col);
    doorLeaf(a, e, 0.752, gy, 0.218, gh, col, { handle: 'pull', right: true, kick: 0, hcol: '#c8a868' });
    plinth(a, e, 0, 1, '#3a3a3c');
  });

  // ── 10 house genkan (unchanged layout, gentler detail)
  cellDo([a, e], SH.genkan, () => {
    fill(a, '#d3cdc0', 0, 0, 1, 1); streaks(a, 6, 0.08);
    fill(a, '#7a7872', 0, 0.92, 1, 0.08); fill(a, 'rgba(255,255,255,0.15)', 0, 0.92, 1, 0.005);
    fill(a, '#3a3c3e', 0.1, 0.3, 0.3, 0.035); fill(a, 'rgba(0,0,0,0.25)', 0.1, 0.335, 0.3, 0.02); // little eave
    fill(a, '#2e2218', 0.12, 0.36, 0.25, 0.57); fill(a, '#4c3828', 0.13, 0.37, 0.23, 0.55);
    for (let y = 0.4; y < 0.9; y += 0.05) fill(a, 'rgba(0,0,0,0.25)', 0.13, y, 0.23, 0.005);
    fill(a, '#a8aeb0', 0.15, 0.4, 0.03, 0.4); room(e, 0.152, 0.402, 0.026, 0.396, 'frost');
    fill(a, '#c8b070', 0.32, 0.6, 0.008, 0.08); fill(a, '#6a5a3a', 0.318, 0.66, 0.012, 0.012);
    fill(a, '#ece8d8', 0.405, 0.4, 0.04, 0.05); radial(e, 0.425, 0.425, 0.05, 'rgba(255,230,180,1)', 'rgba(255,230,180,0)');
    fill(a, '#9a9688', 0.45, 0.55, 0.03, 0.05); fill(a, '#3a3a3a', 0.457, 0.56, 0.016, 0.01); // intercom
    fill(a, '#c0c4c4', 0.53, 0.38, 0.36, 0.3); vgrad(a, 0.545, 0.39, 0.33, 0.28, [[0, '#c8cdcf'], [1, '#9ea4a6']]);
    room(e, 0.545, 0.39, 0.33, 0.28, 'home'); e.save(); e.globalCompositeOperation = 'multiply'; fill(e, '#9a9080', 0.545, 0.39, 0.33, 0.28); e.restore();
    fill(a, '#b0b4b4', 0.71, 0.39, 0.008, 0.28); e.clearRect(0.71, 0.39, 0.008, 0.28);
    fill(a, '#c9c6bd', 0.52, 0.685, 0.38, 0.015);
    fill(a, '#9a9688', 0.6, 0.74, 0.08, 0.1); fill(a, '#6a8a5a', 0.06, 0.82, 0.05, 0.1); fill(a, '#7a5a3a', 0.07, 0.88, 0.03, 0.04);
  });
  cellDo([a, e], SH.carport, () => {
    fill(a, '#cdc6b8', 0, 0, 1, 1); streaks(a, 5, 0.08);
    vgrad(a, 0.24, 0.16, 0.74, 0.84, [[0, '#1b1b1d'], [1, '#3a3a3a']]);
    fill(a, '#28282a', 0.24, 0.16, 0.74, 0.05);
    fill(a, '#5a5c5e', 0.3, 0.6, 0.6, 0.34); fill(a, '#3a3c3e', 0.34, 0.5, 0.5, 0.12); fill(a, '#202224', 0.33, 0.86, 0.1, 0.08); fill(a, '#202224', 0.77, 0.86, 0.1, 0.08);
    fill(a, '#c83030', 0.31, 0.66, 0.04, 0.02); fill(a, '#c83030', 0.85, 0.66, 0.04, 0.02);
    // garage ceiling batten inside the opening (the old wall glow bloomed into a floating disc at night)
    fill(e, '#e8eef8', 0.5, 0.215, 0.22, 0.012); radial(e, 0.61, 0.23, 0.12, 'rgba(230,240,255,0.18)', 'rgba(230,240,255,0)');
    fill(a, '#8a867c', 0, 0.94, 1, 0.06);
  });

  // ── 12 apartment entrance: mailboxes, intercom, glass door, little lobby
  cellDo([a, e], SH.aptEntry, () => {
    tiles(a, 0, 0, 1, 1, 0.05, 0.025, [182, 176, 164], 0.05, '#9c968a');
    cut(a, e, '#555a5e', 0.26, 0.2, 0.48, 0.05); fill(a, 'rgba(0,0,0,0.3)', 0.26, 0.25, 0.48, 0.02);
    { radial(e, 0.5, 0.26, 0.08, 'rgba(240,248,255,1)', 'rgba(240,248,255,0)'); }
    const gx = 0.32, gy = 0.29, gw = 0.36, gh = 0.665;
    glassPane(a, gx, gy, gw, gh);
    const P = roomP(gx, gy, gw, gh, 0.45, 0.42, 0.5);
    const B = shell(e, P, { wall: '#d8dcd8', ceil: ['#f4f6f4', '#e4e8e4'], floor: ['#b8b4a8', '#8a867a'], back: '#e0e2de' });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) fill(e, '#9aa0a4', B.x0 + 0.005 + i * (B.x1 - B.x0 - 0.01) / 4, B.y0 + 0.06 + j * 0.035, (B.x1 - B.x0 - 0.01) / 4 - 0.004, 0.03);
    ceilLights(e, P, [0.3, 0.7], [[0.4, 0.6]], '#ffffff', 0.04);
    { const [x, y] = P(0.1, 0.9, 0.3); ell(e, '#3a5a34', x, y - 0.05, 0.02, 0.06); }
    glaze(a, e, gx, gy, gw, gh);
    const col = '#5a5e62';
    frameBox(a, e, gx, gy, gw, gh, col, 0.012);
    doorLeaf(a, e, gx, gy, gw / 2, gh, col, { handle: 'pull', right: false, kick: 0.04 });
    doorLeaf(a, e, gx + gw / 2, gy, gw / 2, gh, col, { handle: 'pull', right: true, kick: 0.04 });
    // name plate + intercom panel + mailboxes outside
    cut(a, e, '#e8e6e0', 0.08, 0.36, 0.16, 0.07); txt(a, 'メゾン鈴', 0.16, 0.395, 0.028, '#3a3a3a', { wt: 600, f: JP_SERIF });
    cut(a, e, '#3a3e42', 0.72, 0.5, 0.05, 0.1); fill(e, '#6aa0ff', 0.73, 0.51, 0.03, 0.02); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) fill(a, '#9aa0a4', 0.728 + i * 0.012, 0.545 + j * 0.016, 0.008, 0.01);
    cut(a, e, '#7a7e82', 0.79, 0.48, 0.17, 0.26);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) { fill(a, '#9ca0a4', 0.795 + i * 0.054, 0.485 + j * 0.05, 0.05, 0.045); fill(a, '#3a3e42', 0.81 + i * 0.054, 0.5 + j * 0.05, 0.02, 0.004); }
    plinth(a, e, 0.28, 0.44, '#8a867c'); fill(a, '#9c968a', 0, 0.955, 0.28, 0.045); fill(a, '#9c968a', 0.72, 0.955, 0.28, 0.045);
  });

  // ── 13 snack-bar door + real-estate office with listings taped to the glass
  cellDo([a, e], SH.bar, () => {
    fill(a, '#151515', 0, 0, 0.46, 1); for (let y = 0; y < 1; y += 0.04) fill(a, 'rgba(255,255,255,0.03)', 0, y, 0.46, 0.004);
    fill(a, '#0c0c0c', 0, 0, 0.46, 0.16);
    cut(a, e, '#3a2414', 0.12, 0.3, 0.2, 0.655); fill(a, '#5a2a24', 0.13, 0.31, 0.18, 0.635);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 7; j++) ell(a, '#3a1a14', 0.155 + i * 0.044, 0.36 + j * 0.08, 0.004, 0.005);
    fill(a, '#1a1008', 0.19, 0.38, 0.06, 0.08); vgrad(e, 0.195, 0.385, 0.05, 0.07, [[0, '#ffc070'], [1, '#a04010']]);
    bar(a, e, 0.285, 0.6, 0.01, 0.08, '#c8a050');
    cut(a, e, '#202020', 0.34, 0.24, 0.1, 0.06); fill(e, '#ffe0b8', 0.345, 0.245, 0.09, 0.05); txt(e, 'スナック 灯', 0.39, 0.27, 0.022, '#6a1a10', { wt: 800 });
    radial(e, 0.22, 0.27, 0.05, 'rgba(255,200,140,0.5)', 'rgba(255,200,140,0)');
    cut(a, e, '#202020', 0.35, 0.68, 0.08, 0.275); fill(e, '#ffe8c8', 0.355, 0.69, 0.07, 0.16);
    for (let i = 0; i < 5; i++) fill(e, '#5a3a20', 0.362, 0.705 + i * 0.026, 0.05, 0.006);
    // real estate
    fill(a, '#e6e4de', 0.46, 0, 0.54, 1); fill(a, '#2a5aa0', 0.46, 0, 0.54, 0.17); txt(a, 'ひかり不動産', 0.73, 0.075, 0.06, '#ffffff', { wt: 800 }); txt(a, '賃貸・売買', 0.73, 0.135, 0.025, '#d8e4ff', { wt: 600 });
    const gx = 0.48, gy = 0.21, gw = 0.5, gh = 0.745;
    glassPane(a, gx, gy, gw, gh, [24, 28, 32]);
    const P = roomP(gx, gy, gw, gh, 0.5, 0.42, 0.5);
    // a small office after hours: grey-blue walls, binders on the back wall, desks and monitors (was a near-white light panel)
    const EB = shell(e, P, { wall: '#7a8288', wall2: '#6c747a', ceil: ['#a4aaae', '#868c90'], floor: ['#5a5e60', '#34383a'], back: '#8a9096' });
    goods(e, EB.x0 + 0.01, EB.y0 + 0.03, EB.x1 - EB.x0 - 0.02, (EB.y1 - EB.y0) * 0.5, 3, { min: 0.006, vr: 0.006, sat: 30, lit: 40, hues: [210, 0, 45, 120], shelf: '#6a6e70' });
    vgrad(e, EB.x0, EB.y0, EB.x1 - EB.x0, EB.y1 - EB.y0, [[0, 'rgba(0,0,0,0)'], [0.55, 'rgba(0,0,0,0)'], [1, 'rgba(10,14,18,0.5)']]);
    ceilLights(e, P, [0.3, 0.7], [[0.25, 0.42], [0.58, 0.75]], '#f4f8ff', 0.025);
    qP(e, '#4a4e52', P, 0.1, 0.65, 0.5, 0.9, 1, 0.5, 'z'); // desk
    for (const u of [0.25, 0.68]) { qP(e, '#1a1e24', P, u - 0.08, 0.5, 0.52, u + 0.08, 0.64, 0.52, 'z'); qP(e, '#5a7ea8', P, u - 0.07, 0.51, 0.515, u + 0.07, 0.62, 0.515, 'z'); } // monitors
    { const [x, y] = P(0.4, 0.65, 0.6); person(e, '#2a2e34', x, y, 0.16, true); }
    glaze(a, e, gx, gy, gw, gh);
    // listing sheets taped in a grid
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
      if (i >= 3 && j >= 1) continue;
      const x = gx + 0.012 + i * 0.062, y = gy + 0.04 + j * 0.16 + (pr() - 0.5) * 0.006;
      for (const [c, k] of [[a, 1], [e, 0.32]]) {
        c.save(); c.globalAlpha = k; fill(c, '#f6f6f2', x, y, 0.055, 0.14);
        fill(c, '#d02a2a', x + 0.004, y + 0.006, 0.047, 0.02); fill(c, '#b8bcc0', x + 0.006, y + 0.035, 0.03, 0.045);
        for (let l = 0; l < 4; l++) fill(c, '#7a7e82', x + 0.006, y + 0.088 + l * 0.011, 0.043 - (l % 2) * 0.012, 0.004);
        c.restore();
      }
      txt(a, (5 + ((pr() * 9) | 0)) + '.' + ((pr() * 9) | 0) + '万', x + 0.0275, y + 0.016, 0.016, '#ffffff', { wt: 900 });
      fill(a, 'rgba(240,230,180,0.7)', x + 0.018, y - 0.004, 0.02, 0.008);
    }
    const col = '#9aa0a6';
    frameBox(a, e, gx, gy, gw, gh, col, 0.012);
    bar(a, e, gx + 0.31, gy, 0.012, gh, col);
    doorLeaf(a, e, gx + 0.322, gy + 0.1, gw - 0.322, gh - 0.1, col, { handle: 'pull', kick: 0.04, sticker: 'OPEN' });
    bar(a, e, gx + 0.31, gy + 0.1, gw - 0.31, 0.01, col);
    plinth(a, e, 0, 1, '#5a5854');
  });

  // ── 14 café: big pane, pendant lamps, tables, a few people, counter at the back
  cellDo([a, e], SH.retail, () => {
    wood(a, 0, 0, 1, 1, '#5a4030', 0.05); fill(a, '#2a2420', 0, 0, 1, 0.12); fill(a, '#c8a878', 0, 0.118, 1, 0.004);
    const gx = 0.03, gy = 0.16, gw = 0.94, gh = 0.795;
    glassPane(a, gx, gy, gw, gh, [26, 22, 18]);
    const P = roomP(gx, gy, gw, gh, 0.4, 0.42, 0.5);
    const B = shell(e, P, { wall: '#c8a888', wall2: '#bc9c7c', ceil: ['#3a2e24', '#5a4838'], floor: ['#8a6a4a', '#4a3424'], back: '#d4b896' });
    // counter + machine + menu board at the back
    fill(e, '#2a2420', B.x0 + 0.04, B.y0 + 0.03, 0.14, 0.09); for (let i = 0; i < 5; i++) fill(e, '#e8e0d0', B.x0 + 0.05, B.y0 + 0.045 + i * 0.014, 0.08 - (i % 2) * 0.03, 0.004);
    fill(e, '#6a4a30', B.x0 + 0.2, B.y1 - 0.08, B.x1 - B.x0 - 0.22, 0.08); fill(e, '#c8ccd0', B.x0 + 0.28, B.y1 - 0.13, 0.06, 0.05); fill(e, '#fff8e8', B.x0 + 0.285, B.y1 - 0.125, 0.012, 0.004);
    { const [x, y] = P(0.6, 0.62, 0.98); person(e, '#3a2a20', x, y + 0.04, 0.25); }
    // pendants
    for (const [u, z] of [[0.15, 0.2], [0.42, 0.2], [0.7, 0.2], [0.28, 0.6], [0.56, 0.6]]) {
      const [x, y0] = P(u, 0, z), [, y] = P(u, 0.38, z), s = 1 - z * 0.45;
      fill(e, '#1a1410', x - 0.0008, y0, 0.0016, y - y0);
      e.save(); e.globalAlpha = 0.55; radial(e, x, y + 0.04 * s, 0.13 * s, 'rgba(255,190,110,1)', 'rgba(255,190,110,0)'); e.restore();
      poly(e, '#2a2018', [x - 0.012 * s, y, x + 0.012 * s, y, x + 0.03 * s, y + 0.03 * s, x - 0.03 * s, y + 0.03 * s]);
      ell(e, '#ffe2a8', x, y + 0.03 * s, 0.026 * s, 0.006 * s);
    }
    // tables + people
    for (const [u, z, ppl] of [[0.15, 0.25, 1], [0.42, 0.25, 2], [0.7, 0.25, 0], [0.28, 0.6, 1], [0.56, 0.6, 1]]) {
      const [x, y] = P(u, 0.75, z), s = 1 - z * 0.45, [, yf] = P(u, 1, z);
      if (ppl) person(e, z > 0.5 ? '#4a3626' : '#2a1e16', x - 0.035 * s, y + 0.01, 0.3 * s, true, 1);
      if (ppl > 1) person(e, '#3a2a1e', x + 0.04 * s, y + 0.01, 0.29 * s, true, -1);
      ell(e, '#c89868', x, y, 0.045 * s, 0.008 * s); fill(e, '#2a1e16', x - 0.002, y, 0.004, yf - y); fill(e, '#f4f0e8', x - 0.008 * s, y - 0.01 * s, 0.01 * s, 0.01 * s);
    }
    { const [x, y] = P(0.94, 0.75, 0.15); ell(e, '#3a5a2e', x, y - 0.04, 0.03, 0.09); fill(e, '#c8c0b0', x - 0.015, y + 0.03, 0.03, P(0.94, 1, 0.15)[1] - y - 0.03); }
    glaze(a, e, gx, gy, gw, gh, 0.8);
    txt(a, 'Café 灯台', 0.33, 0.33, 0.045, 'rgba(255,245,225,0.85)', { wt: 400, f: 'Georgia, serif' });
    txt(a, 'COFFEE · CAKE · 9–22', 0.33, 0.38, 0.016, 'rgba(255,245,225,0.7)', { wt: 600 });
    const col = '#2a2420';
    frameBox(a, e, gx, gy, gw, gh, col, 0.014);
    bar(a, e, 0.5, gy, 0.012, gh, col); bar(a, e, 0.78, gy, 0.012, gh, col);
    doorLeaf(a, e, 0.792, gy + 0.2, 0.178, gh - 0.2, col, { handle: 'pull', right: true, kick: 0.035, kickCol: '#3a3028', hcol: '#c8a868' });
    bar(a, e, 0.78, gy + 0.19, 0.19, 0.012, col);
    cut(a, e, '#3a2c22', gx, 0.83, 0.75, 0.125); fill(a, 'rgba(255,255,255,0.08)', gx, 0.83, 0.75, 0.004);
    plinth(a, e, 0, 1, '#6a6660');
  });

  // ── 15 bookshop + bank ATM lobby
  cellDo([a, e], SH.karaoke, () => {
    fill(a, '#2e3a2e', 0, 0, 0.5, 1); fill(a, '#203020', 0, 0, 0.5, 0.15); txt(a, '本 灯書房', 0.25, 0.075, 0.055, '#e8dcb8', { wt: 700, f: JP_SERIF });
    const gx = 0.03, gy = 0.19, gw = 0.44, gh = 0.765;
    glassPane(a, gx, gy, gw, gh, [22, 24, 20]);
    const P = roomP(gx, gy, gw, gh, 0.55, 0.42, 0.55);
    const B = shell(e, P, { wall: '#d8c8a8', ceil: ['#f4ecd8', '#e8dcc4'], floor: ['#9a7a58', '#5a4430'], back: '#e0d2b4' });
    goods(e, B.x0, B.y0 + 0.02, B.x1 - B.x0, B.y1 - B.y0 - 0.02, 5, { min: 0.003, vr: 0.004, sat: 35, lit: 45, shelf: '#8a6a48', hues: [0, 30, 210, 120, 45] });
    for (const u of [0.02, 0.98]) goodsP(e, P, u, 0.1, 1, 0.0, 1, 7, { sat: 30, lit: 45, shelf: '#8a6a48', back: '#6a5038', hues: [0, 30, 210, 120, 45] });
    ceilLights(e, P, [0.15, 0.45, 0.75], [[0.25, 0.75]], '#fffaf0', 0.03);
    qP(e, '#7a5a3a', P, 0.15, 0.82, 0.12, 0.85, 1, 0.12, 'z');
    { const p0 = P(0.15, 0.8, 0.12), p1 = P(0.85, 0.8, 0.12); for (let x = p0[0]; x < p1[0] - 0.02; x += 0.028) { e.fillStyle = hsl(pr() * 360, 40, 50 + pr() * 25); e.fillRect(x, p0[1] - 0.02, 0.024, 0.02); } }
    { const [x, y] = P(0.4, 1, 0.5); person(e, '#2a2620', x, y, 0.27, false, 1); }
    glaze(a, e, gx, gy, gw, gh);
    frameBox(a, e, gx, gy, gw, gh, '#1e2a1e', 0.012); bar(a, e, gx + gw * 0.55, gy, 0.012, gh, '#1e2a1e');
    doorLeaf(a, e, gx + gw * 0.55 + 0.012, gy + 0.1, gw * 0.45 - 0.012, gh - 0.1, '#1e2a1e', { handle: 'pull', right: true, kick: 0.04 });
    bar(a, e, gx + gw * 0.55, gy + 0.1, gw * 0.45, 0.01, '#1e2a1e');
    // bank: grey stone, ATM corner
    tiles(a, 0.5, 0, 0.5, 1, 0.125, 0.08, [120, 124, 128], 0.04, '#6e7276');
    fill(a, '#1a5a40', 0.5, 0.04, 0.5, 0.1); txt(a, '夜行信用金庫', 0.75, 0.09, 0.045, '#ffffff', { wt: 800 });
    const bx = 0.54, by = 0.22, bw = 0.42, bh = 0.735;
    glassPane(a, bx, by, bw, bh, [20, 26, 30]);
    const Q = roomP(bx, by, bw, bh, 0.5, 0.42, 0.45);
    const C = shell(e, Q, { wall: '#c8d0d4', ceil: ['#f0f4f6', '#e0e6e8'], floor: ['#b8bcbc', '#7a7e80'], back: '#d4dade' });
    for (let k = 0; k < 3; k++) { const x = C.x0 + 0.01 + k * (C.x1 - C.x0 - 0.02) / 3, w = (C.x1 - C.x0 - 0.02) / 3 - 0.012; fill(e, '#7a8288', x, C.y0 + 0.05, w, C.y1 - C.y0 - 0.05); fill(e, '#2a6ad0', x + w * 0.15, C.y0 + 0.08, w * 0.7, 0.05); fill(e, '#3a3e42', x + w * 0.2, C.y0 + 0.16, w * 0.6, 0.012); fill(e, '#5a6268', x, C.y0 + 0.05, w, 0.012); }
    ceilLights(e, Q, [0.2, 0.5, 0.8], [[0.25, 0.75]], '#ffffff', 0.03);
    glaze(a, e, bx, by, bw, bh);
    txt(a, 'ATM', bx + bw * 0.25, by + 0.18, 0.05, 'rgba(255,255,255,0.85)', { wt: 900 }); txt(a, '8:00 – 23:00', bx + bw * 0.25, by + 0.23, 0.018, 'rgba(255,255,255,0.75)');
    const col = '#b8bec4';
    frameBox(a, e, bx, by, bw, bh, col, 0.012);
    doorLeaf(a, e, bx + bw / 2, by + 0.11, bw / 4, bh - 0.11, col, { sticker: '' }); doorLeaf(a, e, bx + bw * 0.75, by + 0.11, bw / 4, bh - 0.11, col);
    bar(a, e, bx, by + 0.1, bw, 0.012, col); bar(a, e, bx + bw / 2 - 0.006, by, 0.012, bh, col);
    plinth(a, e, 0, 1, '#7c7c78');
  });
}

function buildAtlases() {
  const n = document.createElement('canvas'); n.width = n.height = 128;
  const nc = n.getContext('2d'), id = nc.createImageData(128, 128);
  for (let i = 0; i < id.data.length; i += 4) { const v = (pr() * 255) | 0; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
  nc.putImageData(id, 0, 0);
  const mk = () => { const c = mkCanvas(); return [c, c.getContext('2d')]; };
  const [ca, a] = mk(), [cae, ae] = mk(), [cs, s] = mk(), [cse, se] = mk();
  noisePat = a.createPattern(n, 'repeat');
  paintUpper(a, ae);
  paintShops(s, se);
  shopCanvases = [cs, cse];
  const tex = (c) => {
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
    return t;
  };
  return [tex(ca), tex(cae), tex(cs), tex(cse)];
}

// ───────────────────────── materials ─────────────────────────
function makeFacadeMat(tA, tAE, tS, tSE) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.0 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { tA: { value: tA }, tAE: { value: tAE }, tS: { value: tS }, tSE: { value: tSE }, uWin: U.uWin, uShop: U.uShop, uTime: U.uTime, uWet: U.uWet });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 aUv;
attribute vec4 aCell;
attribute vec3 aTint;
varying vec2 vBU;
varying vec4 vBC;
varying vec3 vBT;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBU = aUv; vBC = aCell; vBT = aTint;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tA;
uniform sampler2D tAE;
uniform sampler2D tS;
uniform sampler2D tSE;
uniform float uWin;
uniform float uShop;
uniform float uTime;
uniform float uWet;
varying vec2 vBU;
varying vec4 vBC;
varying vec3 vBT;
float bHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <map_fragment>', `
vec2 bCl = fract(vBU);
vec2 bOff = vec2(mod(vBC.x, 4.0), 3.0 - floor(vBC.x / 4.0 + 0.01)) * 0.25;
vec2 bSt = bOff + (0.006 + bCl * 0.988) * 0.25;
vec2 bGx = dFdx(vBU) * 0.247;
vec2 bGy = dFdy(vBU) * 0.247;
float bGl = max(length(bGx), length(bGy));
if (bGl > 0.02) { bGx *= 0.02 / bGl; bGy *= 0.02 / bGl; }
vec4 bTex; vec4 bEm;
if (vBC.w > 1.5 && vBC.w < 2.5) { bTex = textureGrad(tS, bSt, bGx, bGy); bEm = textureGrad(tSE, bSt, bGx, bGy); }
else { bTex = textureGrad(tA, bSt, bGx, bGy); bEm = textureGrad(tAE, bSt, bGx, bGy); }
float bGlass = bEm.a;
diffuseColor.rgb *= bTex.rgb * vBT;
diffuseColor.rgb *= 1.0 - uWet * 0.18 * (1.0 - bGlass);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(roughness - uWet * 0.2, 0.06, bGlass);`)
      .replace('#include <emissivemap_fragment>', `
vec3 bE = vec3(0.0);
if (vBC.w < 1.5) {
  vec2 bId = floor(vBU);
  vec2 bKey = vBC.w < 0.5 ? bId : vec2(floor(bId.x / 3.0), bId.y);
  float h1 = bHash(bKey + vBC.y * 0.137);
  float h2 = bHash(bId * 1.73 + vBC.y * 0.311 + 3.1);
  float h3 = bHash(bId * 2.31 + vBC.y * 0.173 + 7.7);
  float on = step(h1, vBC.z);
  vec3 tc = vBC.w < 0.5
    ? (h2 < 0.5 ? vec3(1.0, 0.66, 0.36) : (h2 < 0.84 ? vec3(1.0, 0.85, 0.64) : vec3(0.8, 0.9, 1.0)))
    : (h2 < 0.72 ? vec3(0.84, 0.93, 1.0) : vec3(1.0, 0.9, 0.74));
  float m = 0.5 + 0.75 * h3;
  if (vBC.w < 0.5) {
    if (h3 < 0.2) m *= 0.4 + 0.6 * step(0.42, fract(bCl.y * 28.0));
    else if (h3 < 0.38) { m *= mix(0.2, 1.0, smoothstep(0.1, 0.24, 0.5 - abs(bCl.x - 0.5))); tc *= vec3(1.0, 0.78, 0.58); }
    else if (h3 < 0.43) { vec2 q = (bCl - vec2(0.3 + 0.4 * h2, 0.42)) * vec2(3.4, 1.5); m *= 0.2 + 0.8 * smoothstep(0.22, 0.3, length(q)); }
    float h4 = bHash(bId * 3.71 + vBC.y * 0.291 + 11.3);
    if (h4 < 0.3) { float thr = 0.4 + 0.32 * fract(h4 * 7.13); m *= mix(1.0, 0.1, smoothstep(thr - 0.012, thr + 0.012, bCl.y)); } // blind half down
    if (h4 > 0.78 && h2 > 0.5 && h2 < 0.84) tc = vec3(0.86, 0.94, 1.0); // LED ceiling light
    if (h2 > 0.95) tc = vec3(0.38, 0.52, 1.0) * (0.62 + 0.38 * sin(uTime * 9.0 + h1 * 40.0) * sin(uTime * 2.3 + h3 * 17.0)); // television
  } else {
    float hf = bHash(vec2(bId.y, vBC.y));
    float hf2 = fract(hf * 13.71 + vBC.y * 0.07);
    m *= 0.55 + 0.6 * hf;
    if (h3 < 0.15) m *= 0.4;
    if (hf < 0.27) on *= step(h1, 0.06);                    // whole floor gone home: a stray desk lamp
    else if (hf > 0.83) { on = 1.0; m = 0.95 + 0.25 * h3; } // whole floor still at work
    if (hf2 > 0.8) tc = vec3(1.0, 0.88, 0.7);               // warm floor (meeting rooms, a restaurant floor)
    else if (hf2 < 0.12) tc = vec3(0.7, 0.86, 1.0) * 0.8;   // dim emergency-light floor
  }
  bE = bEm.rgb * tc * (on * m * uWin);
} else if (vBC.w < 2.5) {
  bE = bEm.rgb * vBC.z * uShop;
}
totalEmissiveRadiance = bE;`);
  };
  m.customProgramCacheKey = () => 'yako-facade-v2';
  return m;
}

// ───────────────────────── geometry builders ─────────────────────────
class FacadeBuf {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.t = []; this.i = []; this.v = 0; }
  quad(lx, lz, rx, rz, y0, y1, nx, nz, u0, u1, v0, v1, cell, seed, lit, mode, tint) {
    this.p.push(lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz);
    for (let k = 0; k < 4; k++) { this.n.push(nx, 0, nz); this.c.push(cell, seed, lit, mode); this.t.push(tint[0], tint[1], tint[2]); }
    this.u.push(u0, v0, u1, v0, u1, v1, u0, v1);
    const v = this.v; this.i.push(v, v + 1, v + 2, v, v + 2, v + 3); this.v += 4;
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('aCell', new THREE.Float32BufferAttribute(this.c, 4));
    g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.t, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const _ca = new THREE.Vector3(), _cb = new THREE.Vector3(), _cc = new THREE.Vector3(), _cn = new THREE.Vector3();
const UNIT = [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, .5, -.5], [-.5, .5, -.5], [-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]];
const FACES = [[1, 5, 6, 2], [4, 0, 3, 7], [3, 2, 6, 7], [4, 5, 1, 0], [5, 4, 7, 6], [0, 1, 2, 3]];
const _v8 = Array.from({ length: 8 }, () => new THREE.Vector3());
class ColBuf {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.v = 0; }
  _vert(x, y, z, nx, ny, nz, c) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(c[0], c[1], c[2]); }
  /** Axis-aligned box: centre x,z; y0 = bottom; size w (x), h (y), d (z). No bottom face unless bottom. */
  box(x, y0, z, w, h, d, c, bottom = false, skip = 0) {
    if (this.fine && isFine(w, h, d)) return this.fine.box(x, y0, z, w, h, d, c, bottom, skip);
    const x0 = x - w / 2, x1 = x + w / 2, y1 = y0 + h, z0 = z - d / 2, z1 = z + d / 2;
    if (!(skip & 1)) this.q4(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, c);
    if (!(skip & 2)) this.q4(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, c);
    if (!(skip & 4)) this.q4(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, c);
    if (!(skip & 8)) this.q4(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, c);
    if (!(skip & 16)) this.q4(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, c);
    if (bottom) this.q4(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, c);
  }
  q4(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, c) {
    this._vert(ax, ay, az, nx, ny, nz, c); this._vert(bx, by, bz, nx, ny, nz, c); this._vert(cx, cy, cz, nx, ny, nz, c); this._vert(dx, dy, dz, nx, ny, nz, c);
    const v = this.v; this.i.push(v, v + 1, v + 2, v, v + 2, v + 3); this.v += 4;
  }
  /** Quad from 4 Vector3-like points (CCW seen from the front); normal computed. */
  quadP(a, b, c2, d, c) {
    _ca.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _cb.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    _cn.crossVectors(_ca, _cb).normalize();
    this.q4(a[0], a[1], a[2], b[0], b[1], b[2], c2[0], c2[1], c2[2], d[0], d[1], d[2], _cn.x, _cn.y, _cn.z, c);
  }
  tri(a, b, c2, c) {
    _ca.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _cb.set(c2[0] - a[0], c2[1] - a[1], c2[2] - a[2]);
    _cn.crossVectors(_ca, _cb).normalize();
    this._vert(a[0], a[1], a[2], _cn.x, _cn.y, _cn.z, c); this._vert(b[0], b[1], b[2], _cn.x, _cn.y, _cn.z, c); this._vert(c2[0], c2[1], c2[2], _cn.x, _cn.y, _cn.z, c);
    const v = this.v; this.i.push(v, v + 1, v + 2); this.v += 3;
  }
  /** Oriented box: unit cube transformed by matrix m. */
  obox(m, c) {
    if (this.fine) { const e = m.elements; if (isFine(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]))) return this.fine.obox(m, c); }
    for (let k = 0; k < 8; k++) _v8[k].set(UNIT[k][0], UNIT[k][1], UNIT[k][2]).applyMatrix4(m);
    _cc.set(0, 0, 0); for (let k = 0; k < 8; k++) _cc.add(_v8[k]); _cc.multiplyScalar(0.125);
    for (const f of FACES) {
      const a = _v8[f[0]], b = _v8[f[1]], cc = _v8[f[2]], d = _v8[f[3]];
      _ca.subVectors(b, a); _cb.subVectors(d, a); _cn.crossVectors(_ca, _cb).normalize();
      const fx = (a.x + cc.x) / 2 - _cc.x, fy = (a.y + cc.y) / 2 - _cc.y, fz = (a.z + cc.z) / 2 - _cc.z;
      if (_cn.x * fx + _cn.y * fy + _cn.z * fz >= 0) this.q4(a.x, a.y, a.z, b.x, b.y, b.z, cc.x, cc.y, cc.z, d.x, d.y, d.z, _cn.x, _cn.y, _cn.z, c);
      else this.q4(a.x, a.y, a.z, d.x, d.y, d.z, cc.x, cc.y, cc.z, b.x, b.y, b.z, -_cn.x, -_cn.y, -_cn.z, c);
    }
  }
  cyl(x, y0, z, r, h, c, seg = 8, cTop = c) {
    if (this.fine && isFine(2 * r, h, 2 * r)) return this.fine.cyl(x, y0, z, r, h, c, seg, cTop);
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
      const x0 = x + Math.cos(a0) * r, z0 = z + Math.sin(a0) * r, x1 = x + Math.cos(a1) * r, z1 = z + Math.sin(a1) * r;
      const am = (a0 + a1) / 2;
      this.q4(x1, y0, z1, x0, y0, z0, x0, y0 + h, z0, x1, y0 + h, z1, Math.cos(am), 0, Math.sin(am), c);
      this._vert(x, y0 + h, z, 0, 1, 0, cTop); this._vert(x1, y0 + h, z1, 0, 1, 0, cTop); this._vert(x0, y0 + h, z0, 0, 1, 0, cTop);
      const v = this.v; this.i.push(v, v + 1, v + 2); this.v += 3;
    }
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
// round 3.1 (pfs): "fine" detail = thin bars / rails / pipes / copings (second-largest size under 0.3 m) and small boxes
// (largest size under 1 m: AC units, vents, lamps). A block's detail buffer routes them to D.fine; the block's detail mesh
// keeps them LAST in its index buffer and draws only the coarse part in any pass whose camera is not G.camera (the wet
// mirror: half resolution, blurred and rippled, where 5 cm rails and 60 cm AC units cannot be seen). Main pass unchanged.
function isFine(a, b, c) {
  const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
  return mid < 0.3 || hi < 1.0;
}
/** Merge a ColBuf and its fine buffer into one geometry, fine triangles last; returns {geo, coarse (index count)}. */
function detailGeo(D) {
  const Fn = D.fine, nf = Fn ? Fn.i.length : 0;
  if (!nf) return { geo: D.geo(), coarse: Infinity };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(D.p.concat(Fn.p), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(D.n.concat(Fn.n), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(D.c.concat(Fn.c), 3));
  const ix = D.i.slice(), off = D.v;
  for (let k = 0; k < nf; k++) ix.push(Fn.i[k] + off);
  g.setIndex(ix);
  g.computeBoundingSphere(); g.computeBoundingBox();
  return { geo: g, coarse: D.i.length };
}
export const DETAIL_STATS = { coarse: 0, fine: 0 };
function mirrorCoarse(renderer, scene, camera, geometry) { geometry.drawRange.count = camera === G.camera ? Infinity : this.userData.coarseIdx; }
const colCache = new Map();
function C(hex) { let c = colCache.get(hex); if (!c) { const k = new THREE.Color(hex); c = [k.r, k.g, k.b]; colCache.set(hex, c); } return c; }
const mulC = (c, k) => [c[0] * k[0], c[1] * k[1], c[2] * k[2]];
const scC = (c, s) => [c[0] * s, c[1] * s, c[2] * s];

const _m4 = new THREE.Matrix4(), _r1 = new THREE.Matrix4(), _r2 = new THREE.Matrix4(), _s4 = new THREE.Matrix4();
/** Oriented box from centre, size (lx along local X, ly, lz), yaw then roll about local Z. */
function oboxAt(B, cx, cy, cz, lx, ly, lz, yaw, roll, c) {
  _m4.makeTranslation(cx, cy, cz); _r1.makeRotationY(yaw); _r2.makeRotationZ(roll); _s4.makeScale(lx, ly, lz);
  _m4.multiply(_r1).multiply(_r2).multiply(_s4);
  B.obox(_m4, c);
}

// ───────────────────────── plot packing ─────────────────────────
const KP = {
  R: { w0: 6.5, w1: 11.5, d0: 10, d1: 15 },
  M: { w0: 6, w1: 13, d0: 12, d1: 18 },
  N: { w0: 4.6, w1: 8.5, d0: 10, d1: 14 },
  C: { w0: 13, w1: 24, d0: 16, d1: 24 },
  O: { w0: 17, w1: 30, d0: 18, d1: 28 },
};
const GAP = 0.6;
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;

function depthPair(r, span, K) {
  let a = rand(r, K.d0, K.d1), c = rand(r, K.d0, K.d1);
  if (span - a - c - 2 * GAP < 8) { a = (span - GAP) / 2; c = span - GAP - a; if (a > K.d1 * 1.25) { a = Math.min(a, K.d1); c = Math.min(c, K.d1); } }
  return [a, c];
}
/** Free intervals along [a,b] after removing blocked ones. */
function freeIntervals(a, b, blocked) {
  blocked.sort((p, q) => p[0] - q[0]);
  const out = []; let s = a;
  for (const [p, q] of blocked) { if (q <= s) continue; if (p > s) out.push([s, Math.min(p, b)]); s = Math.max(s, q); if (s >= b) break; }
  if (s < b) out.push([s, b]);
  return out.filter(([p, q]) => q - p > 3.5);
}
function packSpan(r, a, b, K, out) {
  let s = a;
  while (b - s >= K.w0 * 0.75) {
    let w = rand(r, K.w0, K.w1);
    const rest = b - s - w;
    if (rest < K.w0 * 0.75) w = b - s;
    if (w > K.w1 * 1.45) w = (b - s - GAP) / 2;
    out.push([s, s + w]);
    s += w + (r() < 0.1 ? rand(r, 2, 3) : rand(r, 0.15, 0.7));
  }
}
/** Pack plots into rect R with side types R.sides.{n,s,e,w} ('street'|'alley'). */
function packLot(r, R, K, res, kind, plots) {
  const W = R.x1 - R.x0, D = R.z1 - R.z0;
  if (W < 5 || D < 5) return;
  const [dN, dS] = depthPair(r, D, K);
  const rows = [];
  rows.push({ side: 'n', axis: 'x', a: R.x0, b: R.x1, f0: R.z0, depth: dN, dir: 1 });
  rows.push({ side: 's', axis: 'x', a: R.x0, b: R.x1, f0: R.z1, depth: dS, dir: -1 });
  const za = R.z0 + dN + GAP, zb = R.z1 - dS - GAP;
  let dW = 0, dE = 0;
  if (zb - za > 4.5) {
    [dW, dE] = depthPair(r, W, K);
    rows.push({ side: 'w', axis: 'z', a: za, b: zb, f0: R.x0, depth: dW, dir: 1 });
    rows.push({ side: 'e', axis: 'z', a: za, b: zb, f0: R.x1, depth: dE, dir: -1 });
  }
  for (const row of rows) {
    const band = row.axis === 'x'
      ? { z0: Math.min(row.f0, row.f0 + row.dir * row.depth), z1: Math.max(row.f0, row.f0 + row.dir * row.depth) }
      : { x0: Math.min(row.f0, row.f0 + row.dir * row.depth), x1: Math.max(row.f0, row.f0 + row.dir * row.depth) };
    const blocked = [];
    for (const q of res) {
      if (row.axis === 'x') { if (q.z0 < band.z1 && q.z1 > band.z0 && q.x1 > row.a && q.x0 < row.b) blocked.push([q.x0, q.x1]); }
      else if (q.x0 < band.x1 && q.x1 > band.x0 && q.z1 > row.a && q.z0 < row.b) blocked.push([q.z0, q.z1]);
    }
    const spans = [];
    for (const [p, q] of freeIntervals(row.a, row.b, blocked)) packSpan(r, p, q, K, spans);
    for (const [s0, s1] of spans) {
      const d = row.depth * (r() < 0.3 ? rand(r, 0.72, 1) : 1);
      let p;
      const sides = { n: 'party', s: 'party', e: 'party', w: 'party' };
      const opp = { n: 's', s: 'n', e: 'w', w: 'e' };
      sides[row.side] = R.sides[row.side]; sides[opp[row.side]] = 'back';
      if (row.axis === 'x') {
        p = { x0: s0, x1: s1, z0: row.dir > 0 ? row.f0 : row.f0 - d, z1: row.dir > 0 ? row.f0 + d : row.f0 };
        if (Math.abs(s0 - R.x0) < 0.01) sides.w = R.sides.w;
        if (Math.abs(s1 - R.x1) < 0.01) sides.e = R.sides.e;
      } else {
        p = { z0: s0, z1: s1, x0: row.dir > 0 ? row.f0 : row.f0 - d, x1: row.dir > 0 ? row.f0 + d : row.f0 };
      }
      if (res.some(q => overlaps(p, q))) continue;
      p.sides = sides; p.front = row.side; p.kind = kind; p.interior = false;
      plots.push(p);
    }
  }
  // interior back buildings
  const ix0 = R.x0 + (dW || 0) + GAP, ix1 = R.x1 - (dE || 0) - GAP, iz0 = za, iz1 = zb;
  if (dW && ix1 - ix0 > 7 && iz1 - iz0 > 7) {
    const alongX = ix1 - ix0 >= iz1 - iz0, len = alongX ? ix1 - ix0 : iz1 - iz0;
    const n = Math.max(1, Math.round(len / (kind === 'O' || kind === 'C' ? 24 : 15)));
    const step = len / n;
    for (let k = 0; k < n; k++) {
      if (r() < 0.12) continue; // small courtyard / car park
      const a0 = (alongX ? ix0 : iz0) + k * step + (k ? GAP / 2 : 0), a1 = (alongX ? ix0 : iz0) + (k + 1) * step - (k < n - 1 ? GAP / 2 : 0);
      const p = alongX ? { x0: a0, x1: a1, z0: iz0, z1: iz1 } : { x0: ix0, x1: ix1, z0: a0, z1: a1 };
      if (p.x1 - p.x0 < 5 || p.z1 - p.z0 < 5) continue;
      if (res.some(q => overlaps(p, q))) continue;
      p.sides = { n: 'back', s: 'back', e: 'back', w: 'back' }; p.front = 'n'; p.kind = kind; p.interior = true;
      plots.push(p);
    }
  }
}

// ───────────────────────── building specs ─────────────────────────
const SIDES = ['n', 's', 'e', 'w'];
const NRM = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
/** Wall segment of a rect side, left→right as seen from outside. */
function sideLine(R, sd) {
  switch (sd) {
    case 'n': return [R.x1, R.z0, R.x0, R.z0, R.x1 - R.x0];
    case 's': return [R.x0, R.z1, R.x1, R.z1, R.x1 - R.x0];
    case 'e': return [R.x1, R.z1, R.x1, R.z0, R.z1 - R.z0];
    default: return [R.x0, R.z0, R.x0, R.z1, R.z1 - R.z0];
  }
}
const isFront = t => t === 'street' || t === 'alley';
function tintFor(r, cell) {
  const glassy = cell >= 6 && cell <= 9;
  const v = glassy ? 0.05 : 0.14, l = glassy ? rand(r, 0.92, 1.06) : rand(r, 0.82, 1.1);
  return [l * (1 + (r() - 0.5) * v), l * (1 + (r() - 0.5) * v * 0.6), l * (1 + (r() - 0.5) * v)];
}

function makeSpec(r, p, b, seed) {
  const W = p.x1 - p.x0, D = p.z1 - p.z0, k = p.kind;
  const s = { ...p, seed, block: b.id, tiers: [], setback: 0, roof: 'flat', balc: false, frame: false, stairs: false, tank: false, ac: 4, ant: false, bands: false, type: 'mixed', shopPool: null };
  let floors, fh = rand(r, 3.25, 3.5), gH, style;
  if (k === 'R') {
    const house = !p.interior && W < 11 && r() < 0.62;
    if (house) {
      s.type = 'house'; fh = rand(r, 3.0, 3.2); floors = randInt(r, 1, 2); gH = CURB + fh;
      style = pick(r, [4, 5, 15, 15, 1]); s.roof = r() < 0.65 ? 'gable' : 'flat'; s.setback = rand(r, 1.2, 2.4);
      s.ac = randInt(r, 0, 1); s.ant = r() < 0.5;
    } else {
      s.type = 'apt'; fh = rand(r, 3.0, 3.2); floors = randInt(r, 2, 4); gH = CURB + fh;
      style = pick(r, [3, 3, 4, 2, 0, 1]); s.balc = style === 3 || r() < 0.5; s.stairs = r() < 0.35; s.tank = r() < 0.4; s.ac = randInt(r, 2, 6); s.ant = r() < 0.3;
    }
  } else if (k === 'M') {
    floors = randInt(r, 3, 8); gH = CURB + rand(r, 3.7, 4.3); style = pick(r, [0, 0, 1, 2, 10, 10, 11, 8, 4, 9]);
    s.balc = r() < 0.2; s.frame = r() < 0.35; s.stairs = r() < 0.25; s.tank = r() < 0.5; s.ac = randInt(r, 3, 9); s.bands = r() < 0.5; s.ant = r() < 0.25;
    s.shopPool = ['konbini', 'izakaya', 'shutter', 'shutterDoor', 'ramen', 'drug', 'boutique', 'bar', 'izakaya', 'shutter', 'karaoke'];
  } else if (k === 'N') {
    s.type = 'pencil'; floors = randInt(r, 3, 7); gH = CURB + rand(r, 3.6, 4.0); style = pick(r, [10, 10, 11, 11, 1, 0, 9]);
    s.frame = r() < 0.55; s.stairs = r() < 0.3; s.tank = r() < 0.35; s.ac = randInt(r, 2, 6); s.bands = r() < 0.4;
    s.shopPool = ['izakaya', 'izakaya', 'bar', 'bar', 'ramen', 'ramen', 'arcade', 'shutterDoor', 'konbini'];
  } else if (k === 'C') {
    s.type = 'tower';
    const d = Math.hypot((p.x0 + p.x1) / 2 - SCRAMBLE.x, (p.z0 + p.z1) / 2 - SCRAMBLE.z);
    floors = p.interior ? randInt(r, 6, 11) : Math.round(clamp(22 - (d - 30) / 7, 10, 22) + rand(r, -2, 2)) - 1;
    fh = rand(r, 3.6, 3.9); gH = CURB + rand(r, 4.6, 5.4); style = pick(r, [6, 6, 7, 8, 9, 10]);
    s.frame = !p.interior && r() < 0.4; s.ac = randInt(r, 6, 14); s.ant = r() < 0.4;
    s.shopPool = ['retail', 'retail', 'konbini', 'drug', 'arcade', 'boutique', 'karaoke', 'entrance', 'retail'];
  } else { // O
    s.type = 'office'; floors = p.interior ? randInt(r, 8, 14) : randInt(r, 11, 29);
    fh = rand(r, 3.7, 4.0); gH = CURB + rand(r, 5.4, 6.4); style = pick(r, [6, 6, 7, 7, 8, 9]);
    s.ac = randInt(r, 6, 12); s.ant = r() < 0.3;
    s.shopPool = ['lobby', 'lobby', 'lobby', 'retail', 'konbini', 'boutique'];
  }
  if (p.interior && k !== 'R') { s.frame = false; s.balc = false; }
  s.floors = floors; s.fh = fh; s.gH = gH; s.style = style; s.tint = tintFor(r, style);
  s.lit = ST[style][2] * rand(r, 0.75, 1.25);
  // footprint after house setback
  const fp = { x0: p.x0, x1: p.x1, z0: p.z0, z1: p.z1 };
  if (s.setback) { if (p.front === 'n') fp.z0 += s.setback; else if (p.front === 's') fp.z1 -= s.setback; else if (p.front === 'w') fp.x0 += s.setback; else fp.x1 -= s.setback; }
  s.fp = fp;
  const top0 = gH + floors * fh;
  // tiers
  if (k === 'C' && !p.interior && floors > 8 && W > 12 && D > 12) {
    const pf = randInt(r, 2, 4), podTop = gH + pf * fh;
    const ins = {};
    for (const sd of SIDES) ins[sd] = isFront(p.sides[sd]) && r() < 0.5 ? 0 : rand(r, 1.2, 3.2);
    const t = { x0: fp.x0 + ins.w, x1: fp.x1 - ins.e, z0: fp.z0 + ins.n, z1: fp.z1 - ins.s };
    s.tiers.push({ ...fp, y0: CURB, top: podTop, floors: pf, style: pick(r, [10, 6, 8]), ins: null });
    s.tiers.push({ ...t, y0: podTop, top: top0, floors: floors - pf, style, ins });
  } else if (k === 'O' && !p.interior && floors > 14 && W > 16 && D > 16) {
    const nT = floors > 22 ? 3 : 2; let y = gH, prev = { ...fp }, left = floors, first = true;
    for (let tI = 0; tI < nT; tI++) {
      const n = tI === nT - 1 ? left : Math.round(floors * (tI === 0 ? rand(r, 0.35, 0.5) : rand(r, 0.25, 0.35)));
      left -= n;
      let R0 = prev, ins = null;
      if (!first) {
        ins = {}; for (const sd of SIDES) ins[sd] = rand(r, 1.5, 3.5);
        R0 = { x0: prev.x0 + ins.w, x1: prev.x1 - ins.e, z0: prev.z0 + ins.n, z1: prev.z1 - ins.s };
        if (R0.x1 - R0.x0 < 9 || R0.z1 - R0.z0 < 9) { R0 = prev; ins = null; }
      }
      s.tiers.push({ ...R0, y0: first ? CURB : y, top: y + n * fh, floors: n, style: first ? style : (r() < 0.6 ? style : pick(r, [6, 7, 8])), ins });
      y += n * fh; prev = R0; first = false;
    }
  } else {
    s.tiers.push({ ...fp, y0: CURB, top: top0, floors, style, ins: null });
  }
  s.top = s.tiers[s.tiers.length - 1].top;
  return s;
}

// ───────────────────────── geometry per building ─────────────────────────
const ACC = '#d6d6cf', ACF = '#2a2c2e';
function groundCells(r, s, w, sideType) {
  const out = [];
  if (s.type === 'house') {
    const n = Math.max(1, Math.round(w / 4.5));
    const door = randInt(r, 0, n - 1);
    for (let k = 0; k < n; k++) out.push(k === door ? [SH.genkan, 2, 0.8] : (r() < 0.3 && n > 1 ? [SH.carport, 2, 0.3] : [s.style, 0, s.lit]));
    return out;
  }
  if (s.type === 'apt') {
    const n = Math.max(1, Math.round(w / ST[s.style][0]));
    const door = randInt(r, 0, n - 1);
    for (let k = 0; k < n; k++) out.push(k === door && w > 3 ? [SH.aptEntry, 2, 0.9] : [s.style, 0, s.lit]);
    return out;
  }
  const mw = s.type === 'office' ? 6.5 : s.type === 'tower' ? 6 : s.type === 'pencil' ? 4.2 : 5.2;
  const n = Math.max(1, Math.round(w / mw));
  const ent = n >= 2 && s.type !== 'office' ? randInt(r, 0, n - 1) : -1;
  for (let k = 0; k < n; k++) {
    const nm = k === ent ? 'entrance' : pick(r, s.shopPool);
    out.push([SH[nm], 2, SHB[SH[nm]] * rand(r, 0.85, 1.15)]);
  }
  return out;
}

function addWalls(F, r, s) {
  const seed = s.seed;
  s.tiers.forEach((t, ti) => {
    for (const sd of SIDES) {
      let type = ti === 0 ? s.sides[sd] : (t.ins && t.ins[sd] > 0.5 ? 'exposed' : s.sides[sd]);
      if (ti > 0 && type === 'party') type = 'exposed';
      const [lx, lz, rx, rz, w] = sideLine(t, sd), [nx, nz] = NRM[sd];
      if (w < 0.3) continue;
      let yUp = t.y0;
      if (ti === 0) {
        yUp = s.gH;
        if (isFront(type)) {
          const cells = groundCells(r, s, w, type);
          const n = cells.length, tx = (rx - lx) / n, tz = (rz - lz) / n;
          (s._gc || (s._gc = {}))[sd] = n;
          const hole = s.rooms && s.rooms.find(q => q.side === sd && !q.upper); // v2: real shop front replaces these cells
          if (s.type === 'house' && sd === s.front) s._hcells = cells.map((c, k) => ({ cell: c[0], s0: -w / 2 + (k * w) / n, s1: -w / 2 + ((k + 1) * w) / n }));
          cells.forEach(([cell, mode, lit], k) => {
            if (hole && k >= hole.k0 && k <= hole.k1) return;
            const ax = lx + tx * k, az = lz + tz * k, bx = ax + tx, bz = az + tz;
            if (mode === 2) F.quad(ax, az, bx, bz, CURB, s.gH, nx, nz, 0, 1, 0, 1, cell, seed + k, lit, 2, s.type === 'house' || s.type === 'apt' ? s.tint : [1, 1, 1]);
            else F.quad(ax, az, bx, bz, CURB, s.gH, nx, nz, 0, Math.max(1, Math.round(w / n / ST[cell][0])), -0.02, (s.gH - CURB) / s.fh - 0.02, cell, seed, lit, ST[cell][1], s.tint);
          });
        } else {
          const blank = type === 'party' ? 12 : (s.type === 'house' || s.type === 'apt' ? s.style : 12);
          F.quad(lx, lz, rx, rz, CURB, s.gH, nx, nz, 0, Math.max(1, Math.round(w / ST[blank][0])), 0, (s.gH - CURB) / s.fh, blank, seed + 7, s.lit * 0.5, ST[blank][1], s.tint);
        }
      }
      const tTop = s.sky && ti === s.tiers.length - 1 ? t.top - s.fh : t.top; // v2: the top storey of the sky-deck tower is glass
      const fl = (tTop - yUp) / s.fh;
      if (fl < 0.05) continue;
      let cell = t.style, mode = ST[cell][1], lit = s.lit, bays = Math.max(1, Math.round(w / ST[cell][0]));
      if (type === 'party') {
        const tileFam = [0, 1, 10, 11, 13].includes(s.style);
        cell = tileFam ? 13 : 12; mode = ST[cell][1]; lit = cell === 13 ? 0.18 : 0; bays = Math.max(1, Math.round(w / 3.4));
      } else if (type === 'back') lit *= 0.75;
      F.quad(lx, lz, rx, rz, yUp, tTop, nx, nz, 0, bays, 0, fl, cell, seed + ti * 31 + (sd.charCodeAt(0) & 7), lit, mode, s.tint);
    }
  });
}

function wallFrame(t, sd) { // returns centre point and tangent of side sd of rect t
  const [lx, lz, rx, rz, w] = sideLine(t, sd);
  return { cx: (lx + rx) / 2, cz: (lz + rz) / 2, tx: (rx - lx) / w, tz: (rz - lz) / w, w, nx: NRM[sd][0], nz: NRM[sd][1] };
}
/** Box placed in wall coordinates: s along tangent from centre, o outward from wall plane (box centre), y bottom. */
function wbox(B, f, s, o, y, ws, h, d, c) {
  const x = f.cx + f.tx * s + f.nx * o, z = f.cz + f.tz * s + f.nz * o;
  const alongX = Math.abs(f.tx) > 0.5;
  // the face pressed against the wall can never be seen: drop it (o - d/2 <= ~0.15 m from the wall plane)
  let skip = 0;
  const fr = alongX ? (f.nz > 0 ? 1 : 2) : (f.nx > 0 ? 4 : 8), bk = alongX ? (f.nz > 0 ? 2 : 1) : (f.nx > 0 ? 8 : 4), sides = alongX ? 12 : 3;
  if (o - d / 2 < 0.15 && o - d / 2 > -0.05) skip = bk;
  if (d <= 0.012) skip = 31 & ~fr; // grille / sticker: front face only
  else if (d <= 0.03) skip |= sides | 16; // cloth, thin panels: no 2 cm side and top faces
  if (h <= 0.13 && ws > 1.5 && o - d / 2 < 0.15) skip |= sides; // long thin bands on the wall: end caps are a few cm
  B.box(x, y, z, alongX ? ws : d, h, alongX ? d : ws, c, false, skip);
}

// ── Suzunomori houses: roofs, balconies, gates, AC units (own rng: never touches the block stream)
/** Eave gutters + tile courses on a gable roof. */
function houseRoofTrim(D, hr, T, o, alongX, y0, y1, cx, cz, tileC) {
  const gc = C(hr() < 0.5 ? '#8a8a84' : '#4a4440'), lineC = scC(tileC, 0.62);
  if (alongX) {
    const xa = T.x0 - o, xb = T.x1 + o;
    for (const ze of [T.z0 - o, T.z1 + o]) {
      D.box(cx, y0 - 0.2, ze, xb - xa + 0.1, 0.13, 0.13, gc); // eave gutter
      for (let k = 1; k <= 6; k++) { // tile courses
        const f = k / 7, z = ze + (cz - ze) * f, y = y0 + (y1 - y0) * f + 0.025, dz = (cz - ze) * 0.012, dy = (y1 - y0) * 0.012;
        D.quadP([xa, y, z], [xb, y, z], [xb, y + dy, z + dz], [xa, y + dy, z + dz], lineC);
        D.quadP([xb, y, z], [xa, y, z], [xa, y + dy, z + dz], [xb, y + dy, z + dz], lineC);
      }
    }
  } else {
    const za = T.z0 - o, zb = T.z1 + o;
    for (const xe of [T.x0 - o, T.x1 + o]) {
      D.box(xe, y0 - 0.2, cz, 0.13, 0.13, zb - za + 0.1, gc);
      for (let k = 1; k <= 6; k++) {
        const f = k / 7, x = xe + (cx - xe) * f, y = y0 + (y1 - y0) * f + 0.025, dx = (cx - xe) * 0.012, dy = (y1 - y0) * 0.012;
        D.quadP([x, y, za], [x, y, zb], [x + dx, y + dy, zb], [x + dx, y + dy, za], lineC);
        D.quadP([x, y, zb], [x, y, za], [x + dx, y + dy, za], [x + dx, y + dy, zb], lineC);
      }
    }
  }
}
/** Single-pitch metal roof (katanagare) with standing seams, high wall and eave gutter. */
function houseShedRoof(D, hr, T, top, W, Dp, wallC) {
  const o = 0.35, alongX = W >= Dp, span = alongX ? Dp : W, rh = Math.min(1.6, span * 0.18);
  const mc = C(pick(hr, ['#6e757c', '#5a5f64', '#3e3834', '#4a5560'])), seam = scC(mc, 1.25);
  const hi = hr() < 0.5 ? -1 : 1; // +1: the high eave is on the +z (or +x) side
  const yl = top - 0.05, yh = top + rh;
  // local frame: a = along the ridge, b = across the slope (b0 low eave … b1 high eave)
  const a0 = (alongX ? T.x0 : T.z0) - o, a1 = (alongX ? T.x1 : T.z1) + o;
  const w0 = alongX ? T.z0 : T.x0, w1 = alongX ? T.z1 : T.x1;
  const bl = hi > 0 ? w0 - o : w1 + o, bh = hi > 0 ? w1 + o : w0 - o;
  const P = (a, b, y) => alongX ? [a, y, b] : [b, y, a];
  const yAt = b => yl + (yh - yl) * (b - bl) / (bh - bl);
  const ds = (p0, p1, p2, p3, c) => { D.quadP(p0, p1, p2, p3, c); D.quadP(p3, p2, p1, p0, c); };
  ds(P(a0, bl, yl), P(a1, bl, yl), P(a1, bh, yh), P(a0, bh, yh), mc);
  const wl = hi > 0 ? w0 : w1, wh = hi > 0 ? w1 : w0, aw0 = a0 + o, aw1 = a1 - o;
  ds(P(aw0, wh, top), P(aw1, wh, top), P(aw1, wh, yAt(wh) - 0.02), P(aw0, wh, yAt(wh) - 0.02), wallC); // high wall
  for (const a of [aw0, aw1]) ds(P(a, wl, top), P(a, wh, top), P(a, wh, yAt(wh) - 0.02), P(a, wl, yAt(wl) - 0.02), wallC); // side walls
  for (let a = a0 + 0.45; a < a1 - 0.2; a += 0.45) ds(P(a - 0.02, bl, yl + 0.03), P(a + 0.02, bl, yl + 0.03), P(a + 0.02, bh, yh + 0.03), P(a - 0.02, bh, yh + 0.03), seam); // standing seams
  const gc = C('#8a8a84'), gl = a1 - a0 + 0.1, ga = (a0 + a1) / 2;
  if (alongX) D.box(ga, yl - 0.18, bl, gl, 0.12, 0.12, gc); else D.box(bl, yl - 0.18, ga, 0.12, 0.12, gl, gc); // eave gutter
}
/** Gate posts get a name plate, intercom and a small lamp; one gate leaf stands open inside. */
function houseGate(D, L, hr, f, gate, gw, s) {
  const side = hr() < 0.5 ? -1 : 1, px = gate + side * gw / 2;
  wbox(D, f, px, 0.035, CURB + 0.9, 0.16, 0.24, 0.012, C(pick(hr, ['#d8c8a4', '#e4dccc', '#3a3a38']))); // 表札 name plate
  wbox(D, f, px, 0.035, CURB + 0.62, 0.1, 0.16, 0.012, C('#2a2c2e')); // intercom
  wbox(L, f, px, -0.12, CURB + 1.3, 0.14, 0.12, 0.14, C(hr() < 0.7 ? '#ffd9a0' : '#e8eef8')); // gate lamp
  const lx = gate - side * (gw / 2 - 0.05);
  wbox(D, f, lx, -0.45, CURB + 0.05, 0.035, 1.0, 0.6, C(pick(hr, ['#3a3c3e', '#5a4a3a', '#6a6e72']))); // open gate leaf
  // a potted plant by the door
  wbox(D, f, gate + side * 0.9, -s.setback + 0.35, CURB, 0.35, 0.5, 0.35, C('#6a5040'));
  wbox(D, f, gate + side * 0.9, -s.setback + 0.35, CURB + 0.5, 0.45, 0.45, 0.45, C('#2e4a2a'));
}
/** Upper-floor balcony with laundry pole, futon or washing, AC unit; ground AC unit with its pipe cover. */
function houseBalcony(D, L, hr, s) {
  const t0 = s.tiers[0], f = wallFrame(t0, s.front);
  if (f.w < 4) return;
  const metal = C('#7a7e82'), railC = C(pick(hr, ['#8a8e90', '#4a4c4e', '#c8c6c0', '#6a5a4a']));
  // ground-floor outdoor AC unit + pipe duct up the wall
  const busy = x => (s._hcells || []).some(c => (c.cell === SH.carport && x > c.s0 - 0.5 && x < c.s1 + 0.5) || (c.cell === SH.genkan && x > c.s0 - 0.5 && x < c.s0 + (c.s1 - c.s0) * 0.5 + 0.5));
  const sides = [-1, 1].map(k => k * (f.w / 2 - 0.6)).filter(x => !busy(x));
  if (hr() < 0.5) sides.reverse();
  if (sides.length) { const sx = sides[0];
    wbox(D, f, sx, 0.2, CURB, 0.8, 0.6, 0.3, C(ACC)); wbox(D, f, sx, 0.355, CURB + 0.08, 0.46, 0.46, 0.01, C(ACF));
    wbox(D, f, sx - 0.3, 0.06, CURB + 0.6, 0.09, 1.9, 0.09, C('#cfcac0')); }
  if (s.floors < 1 || hr() < 0.12) return;
  const bw = Math.min(f.w - 0.8, Math.max(2.6, f.w * (0.5 + hr() * 0.35))), off = (hr() - 0.5) * (f.w - bw - 0.4);
  const y = s.gH, dep = 0.9;
  wbox(D, f, off, dep / 2, y - 0.16, bw, 0.16, dep, C('#a8a49c')); // slab
  wbox(D, f, off, dep / 2, y - 0.2, bw - 0.1, 0.04, dep - 0.05, C('#5a5650')); // soffit shadow line
  const solid = hr() < 0.4;
  if (solid) wbox(D, f, off, dep - 0.03, y, bw, 1.0, 0.06, railC);
  else {
    for (let k = 0; k <= 1; k++) wbox(D, f, off, dep - 0.03, y + 0.3 + k * 0.35, bw, 0.03, 0.03, railC);
    for (let x = -bw / 2; x <= bw / 2 + 1e-3; x += bw / Math.max(2, Math.round(bw / 1.2))) wbox(D, f, off + x, dep - 0.03, y, 0.05, 1.0, 0.05, railC);
    for (const sx of [-bw / 2, bw / 2]) wbox(D, f, off + sx, dep / 2, y + 0.95, 0.05, 0.05, dep, railC);
  }
  wbox(D, f, off, dep - 0.03, y + 1.0, bw + 0.04, 0.05, 0.09, railC); // top rail
  // laundry pole on two wall brackets
  for (const sx of [-bw / 2 + 0.25, bw / 2 - 0.25]) wbox(D, f, off + sx, 0.4, y + 1.8, 0.03, 0.04, 0.8, metal);
  wbox(D, f, off, 0.72, y + 1.78, bw - 0.4, 0.03, 0.03, metal);
  const hang = hr();
  if (hang < 0.45) for (let q = 0; q < 2 + ((hr() * 4) | 0); q++) wbox(D, f, off - bw / 2 + 0.5 + q * 0.42, 0.72, y + 1.1 + hr() * 0.2, 0.34, 0.62 - hr() * 0.15, 0.02, C(pick(hr, ['#e8e8e0', '#9ab0d0', '#d08080', '#e0d090', '#6a7a8a', '#f0f0f0'])));
  else if (hang < 0.65) { const fc = C(pick(hr, ['#d8c8b0', '#b0c0d8', '#e0b0b0'])); wbox(D, f, off + (hr() - 0.5) * 0.6, dep + 0.02, y + 0.45, 1.4, 0.62, 0.05, fc); wbox(D, f, off + (hr() - 0.5) * 0.6, dep - 0.05, y + 1.03, 1.4, 0.05, 0.16, fc); } // futon over the rail
  if (hr() < 0.7) { const ax = off + (bw / 2 - 0.55) * (hr() < 0.5 ? -1 : 1); wbox(D, f, ax, 0.3, y, 0.8, 0.6, 0.3, C(ACC)); wbox(D, f, ax, 0.455, y + 0.08, 0.46, 0.46, 0.01, C(ACF)); }
}

function addDetails(D, L, r, s) {
  // houses: own stream so the block's main stream (and every building after this one) stays as it was
  const hr = s.type === 'house' ? rng(s.seed * 7 + 991) : null;
  if (hr && s.roof === 'flat' && hr() < 0.75) s.roof = hr() < 0.45 ? 'shed' : 'gable'; // most Japanese homes have pitched roofs
  const wallC = mulC(C(ST[s.style][3]), s.tint);
  const parC = scC(wallC, 0.92), roofC = C(r() < 0.45 ? '#4e5f55' : '#5b5c5e'), metalC = C('#6b6f73'), darkC = C('#2c2e30');
  const q2 = rng(s.seed * 17 + 3); // v2 roof surface: own stream
  const deckC = q2() < 0.5 ? roofC : C(pick(q2, ROOF_PAL));
  s._occ = [];
  // per-tier parapets, roof slabs
  s.tiers.forEach((t, ti) => {
    const last = ti === s.tiers.length - 1, W = t.x1 - t.x0, Dp = t.z1 - t.z0;
    if (last && (s.roof === 'gable' || s.roof === 'shed')) return;
    const ph = s.type === 'house' ? 0.5 : rand(r, 0.8, 1.15), th = 0.22;
    const pc = t.style >= 6 && t.style <= 9 ? scC(C('#8a9096'), 0.9) : (ti === 0 ? parC : mulC(C(ST[t.style][3]), s.tint));
    t.ph = ph;
    roofDeck(D, t, deckC, q2);
    D.box((t.x0 + t.x1) / 2, t.top, t.z0 + th / 2, W + 0.08, ph, th, pc);
    D.box((t.x0 + t.x1) / 2, t.top, t.z1 - th / 2, W + 0.08, ph, th, pc);
    D.box(t.x0 + th / 2, t.top, (t.z0 + t.z1) / 2, th, ph, Dp - th * 2, pc);
    D.box(t.x1 - th / 2, t.top, (t.z0 + t.z1) / 2, th, ph, Dp - th * 2, pc);
    D.box((t.x0 + t.x1) / 2, t.top + ph, t.z0 + th / 2, W + 0.12, 0.05, th + 0.06, C('#b8b6ae')); // coping
    D.box((t.x0 + t.x1) / 2, t.top + ph, t.z1 - th / 2, W + 0.12, 0.05, th + 0.06, C('#b8b6ae'));
  });
  const T = s.tiers[s.tiers.length - 1], top = T.top, W = T.x1 - T.x0, Dp = T.z1 - T.z0;
  const cx = (T.x0 + T.x1) / 2, cz = (T.z0 + T.z1) / 2;
  const inX = a => T.x0 + 0.8 + a * (W - 1.6), inZ = a => T.z0 + 0.8 + a * (Dp - 1.6);

  if (s.roof === 'shed') {
    houseShedRoof(D, hr, T, top, W, Dp, wallC);
  } else if (s.roof === 'gable') {
    const o = 0.45, alongX = W >= Dp, half = (alongX ? Dp : W) / 2, rh = half * 0.55;
    const tileC = C(pick(r, ['#3b4148', '#4a3a32', '#2f3a44', '#5a4a3a'])), under = C('#6a645a');
    const y0 = top - 0.12, y1 = top + rh;
    if (hr) houseRoofTrim(D, hr, T, o, alongX, y0, y1, cx, cz, tileC);
    if (alongX) {
      const xa = T.x0 - o, xb = T.x1 + o;
      D.quadP([xa, y0, T.z1 + o], [xb, y0, T.z1 + o], [xb, y1, cz], [xa, y1, cz], tileC);
      D.quadP([xb, y0, T.z0 - o], [xa, y0, T.z0 - o], [xa, y1, cz], [xb, y1, cz], tileC);
      D.quadP([xa, y1 - 0.12, cz], [xb, y1 - 0.12, cz], [xb, y0 - 0.12, T.z1 + o], [xa, y0 - 0.12, T.z1 + o], under);
      D.quadP([xb, y1 - 0.12, cz], [xa, y1 - 0.12, cz], [xa, y0 - 0.12, T.z0 - o], [xb, y0 - 0.12, T.z0 - o], under);
      D.tri([T.x0, top, T.z0], [T.x0, top, T.z1], [T.x0, y1 - 0.1, cz], wallC);
      D.tri([T.x1, top, T.z1], [T.x1, top, T.z0], [T.x1, y1 - 0.1, cz], wallC);
      D.box(cx, y1 - 0.05, cz, W + o * 2, 0.16, 0.3, scC(tileC, 0.8));
    } else {
      const za = T.z0 - o, zb = T.z1 + o;
      D.quadP([T.x1 + o, y0, zb], [T.x1 + o, y0, za], [cx, y1, za], [cx, y1, zb], tileC);
      D.quadP([T.x0 - o, y0, za], [T.x0 - o, y0, zb], [cx, y1, zb], [cx, y1, za], tileC);
      D.quadP([cx, y1 - 0.12, zb], [cx, y1 - 0.12, za], [T.x1 + o, y0 - 0.12, za], [T.x1 + o, y0 - 0.12, zb], under);
      D.quadP([cx, y1 - 0.12, za], [cx, y1 - 0.12, zb], [T.x0 - o, y0 - 0.12, zb], [T.x0 - o, y0 - 0.12, za], under);
      D.tri([T.x0, top, T.z1], [T.x1, top, T.z1], [cx, y1 - 0.1, T.z1], wallC);
      D.tri([T.x1, top, T.z0], [T.x0, top, T.z0], [cx, y1 - 0.1, T.z0], wallC);
      D.box(cx, y1 - 0.05, cz, 0.3, 0.16, Dp + o * 2, scC(tileC, 0.8));
    }
    D.box(T.x0 + W * 0.25, top, T.z0 + Dp * 0.3, 0.12, 2.0 + rh, 0.12, darkC); // chimney flue / vent pipe
  } else {
    // stair bulkhead
    if (W > 6 && Dp > 6 && s.type !== 'house') {
      const bw = rand(r, 2.4, 3.2), bd = rand(r, 3, 4), bh = 2.7;
      const bx = r() < 0.5 ? T.x0 + 0.3 + bw / 2 : T.x1 - 0.3 - bw / 2, bz = r() < 0.5 ? T.z0 + 0.3 + bd / 2 : T.z1 - 0.3 - bd / 2;
      D.box(bx, top, bz, bw, bh, bd, scC(wallC, 0.95));
      D.box(bx, top + bh, bz, bw + 0.2, 0.12, bd + 0.2, C('#8a8a86'));
      const dzs = bz < cz ? 1 : -1;
      D.box(bx, top, bz + dzs * (bd / 2 + 0.02), 0.9, 2.0, 0.05, C('#4a5056'));
      L.box(bx, top + 2.2, bz + dzs * (bd / 2 + 0.08), 0.3, 0.12, 0.12, C('#fff4e0'));
      s._bulk = { bx, bz, bw, bd }; s._occ.push({ x0: bx - bw / 2, x1: bx + bw / 2, z0: bz - bd / 2, z1: bz + bd / 2, big: true });
    }
    // water tank
    if (s.tank && W > 5 && Dp > 5) {
      const tx = inX(r()), tz = inZ(r());
      s._occ.push({ x0: tx - 1.1, x1: tx + 1.1, z0: tz - 1.0, z1: tz + 1.0, big: true });
      for (const [ox, oz] of [[-0.8, -0.7], [0.8, -0.7], [-0.8, 0.7], [0.8, 0.7]]) D.box(tx + ox, top, tz + oz, 0.1, 0.9, 0.1, metalC);
      if (r() < 0.5) {
        D.box(tx, top + 0.9, tz, 2.0, 1.6, 1.8, C('#9fb0b8'));
        for (let k = -2; k <= 2; k++) D.box(tx + k * 0.4, top + 0.9, tz + 0.91, 0.03, 1.6, 0.02, C('#7f9098'));
      } else D.cyl(tx, top + 0.9, tz, 1.0, 1.8, C('#b4bcc0'), 8, C('#8f989c'));
    }
    // AC units
    for (let k = 0; k < s.ac; k++) {
      const ax = inX(r()), az = inZ(r()), rot = r() < 0.5;
      s._occ.push({ x0: ax - 0.45, x1: ax + 0.45, z0: az - 0.45, z1: az + 0.45 });
      D.box(ax, top + 0.08, az, rot ? 0.32 : 0.82, 0.62, rot ? 0.82 : 0.32, C(ACC));
      D.box(ax + (rot ? 0.165 : 0), top + 0.16, az + (rot ? 0 : 0.165), rot ? 0.01 : 0.46, 0.46, rot ? 0.46 : 0.01, C(ACF), false, rot ? 27 : 30); // fan grille: front face only
      D.box(ax, top, az, rot ? 0.4 : 0.9, 0.08, rot ? 0.9 : 0.4, darkC);
    }
    // tower plant: cooling towers, louvred plant screen, mast
    if (s.type === 'tower' || s.type === 'office') {
      const n = randInt(r, 1, 3);
      for (let k = 0; k < n; k++) {
        const qx = inX(0.2 + r() * 0.6), qz = inZ(0.2 + r() * 0.6), qs = rand(r, 2.2, 3.2);
        s._occ.push({ x0: qx - qs / 2, x1: qx + qs / 2, z0: qz - qs / 2, z1: qz + qs / 2, big: true });
        D.box(qx, top, qz, qs, 2.2, qs, C('#8d9195'));
        D.box(qx, top + 2.2, qz, qs * 0.8, 0.3, qs * 0.8, C('#3a3c3e'));
      }
      if (r() < 0.5 && W > 12 && Dp > 12) { // helipad-like flat deck / plant screen ring
        const pw = W * 0.55, pd = Dp * 0.55, ph = 3;
        s._ring = { pw, pd };
        s._occ.push({ x0: cx - pw / 2 - 0.1, x1: cx + pw / 2 + 0.1, z0: cz - pd / 2 - 0.1, z1: cz - pd / 2 + 0.1, big: true }, { x0: cx - pw / 2 - 0.1, x1: cx + pw / 2 + 0.1, z0: cz + pd / 2 - 0.1, z1: cz + pd / 2 + 0.1, big: true },
          { x0: cx - pw / 2 - 0.1, x1: cx - pw / 2 + 0.1, z0: cz - pd / 2, z1: cz + pd / 2, big: true }, { x0: cx + pw / 2 - 0.1, x1: cx + pw / 2 + 0.1, z0: cz - pd / 2, z1: cz + pd / 2, big: true });
        D.box(cx, top, cz - pd / 2, pw, ph, 0.15, C('#3c4044')); D.box(cx, top, cz + pd / 2, pw, ph, 0.15, C('#3c4044'));
        D.box(cx - pw / 2, top, cz, 0.15, ph, pd, C('#3c4044')); D.box(cx + pw / 2, top, cz, 0.15, ph, pd, C('#3c4044'));
      }
      if (top > 45) {
        const ph0 = s.tiers[s.tiers.length - 1].ph || 1;
        for (const [ax, az] of [[T.x0 + 0.11, T.z0 + 0.11], [T.x1 - 0.11, T.z0 + 0.11], [T.x0 + 0.11, T.z1 - 0.11], [T.x1 - 0.11, T.z1 - 0.11]]) beacon(ax, top + ph0 + 0.05, az, 0.36, s);
        if (r() < 0.6) { const mx = inX(r()), mz = inZ(r()), mh = rand(r, 5, 10); if (!s.heli && !s._spire) { D.box(mx, top, mz, 0.25, mh, 0.25, C('#c0c0c0')); beacon(mx, top + mh, mz, 0.45, s); s._occ.push({ x0: mx - 0.3, x1: mx + 0.3, z0: mz - 0.3, z1: mz + 0.3 }); } }
      }
    }
  }
  // antennas
  if (s.ant) {
    const ax = inX(r()), az = inZ(r()), base = s.roof === 'gable' ? top + 1 : s.roof === 'shed' ? top + 0.8 : top, mh = rand(r, 2.2, 3.4);
    D.box(ax, base, az, 0.05, mh, 0.05, metalC);
    for (let k = 0; k < 3; k++) D.box(ax, base + mh - 0.15 - k * 0.35, az, 1.3 - k * 0.25, 0.03, 0.03, metalC);
    if (r() < 0.5) oboxAt(D, ax + 0.4, base + 0.8, az, 0.6, 0.6, 0.06, r() * 6, 0.6, C('#d8d8d4'));
  }
  // roof sign frame (empty steel frame over a street side)
  if (s.frame && s.roof !== 'gable') {
    const fs = SIDES.find(sd => isFront(s.sides[sd]) && sd === s.front) || SIDES.find(sd => isFront(s.sides[sd]));
    if (fs) {
      const f = wallFrame(T, fs), fw = Math.min(f.w * rand(r, 0.6, 0.9), 14), fhh = rand(r, 2.4, 4.6), back = 0.7;
      const y = top + 0.9, fc = C('#55595d');
      for (const sgn of [-1, 1]) { wbox(D, f, sgn * fw / 2, -back, top, 0.16, fhh + 0.9, 0.16, fc); wbox(D, f, sgn * fw / 2, -back - 1.4, top, 0.12, fhh * 0.8, 0.12, fc); }
      for (const yy of [y, y + fhh * 0.5, y + fhh]) wbox(D, f, 0, -back, yy - 0.06, fw + 0.2, 0.12, 0.12, fc);
      for (let k = -2; k <= 2; k++) wbox(D, f, (k * fw) / 5, -back, y, 0.06, fhh, 0.06, fc);
      s.frameInfo = { side: fs, y0: top, y1: y + fhh, w: fw, back };
    }
  }
  // per-wall details
  const t0 = s.tiers[0];
  for (const sd of SIDES) {
    const type = s.sides[sd], f = wallFrame(t0, sd);
    if (f.w < 2) continue;
    const front = isFront(type);
    // shop canopy ledge
    if (front && s.type !== 'house' && s.type !== 'apt') {
      if (s.type === 'office' && s.rooms && s.rooms.some(q => q.side === sd && !q.upper)) {
        // a real shop front (rooms.js) replaces the office canopy: it would hide the fascia sign
      } else if (s.type === 'office') {
        wbox(D, f, 0, 1.6, s.gH - 0.5, Math.min(f.w * 0.5, 12), 0.35, 3.2, C('#3a3e42'));
        wbox(L, f, 0, 2.9, s.gH - 0.52, Math.min(f.w * 0.5, 12) - 0.6, 0.04, 0.15, C('#fff2dc'));
        wbox(L, f, 0, 1.0, s.gH - 0.52, Math.min(f.w * 0.5, 12) - 0.6, 0.04, 0.15, C('#fff2dc'));
      } else {
        wbox(D, f, 0, 0.38, s.gH - 0.14, f.w - 0.1, 0.12, 0.76, C('#6a6c6e'));
        wbox(D, f, 0, 0.05, s.gH - 0.06, f.w, 0.06, 0.1, C('#3a3c3e'));
      }
    }
    // floor bands on street sides
    if (front && s.bands) for (let k = 1; k <= s.floors && s.gH + k * s.fh < t0.top + 0.01; k++) wbox(D, f, 0, 0.03, s.gH + k * s.fh - 0.12, f.w + 0.06, 0.12, 0.06, scC(wallC, 0.85));
    // downpipe
    if (type !== 'party' && t0.top > 5) {
      const ds = (r() < 0.5 ? -1 : 1) * (f.w / 2 - 0.25);
      wbox(D, f, ds, 0.1, CURB, 0.11, t0.top - CURB, 0.11, C(pick(r, ['#7d7f80', '#8a8070', '#5a5c5e'])));
      wbox(D, f, 0, 0.12, t0.top - 0.2, f.w, 0.12, 0.16, C('#7d7f80'));
    }
    // balconies (front for apartments / balcony styles, back for mixed)
    const wantBalc = s.balc && ((s.type === 'apt' && (front || type === 'back')) || (s.type !== 'apt' && type === 'back'));
    if (wantBalc) {
      const bw = f.w - 0.3, bayW = ST[s.style][0], units = Math.max(1, Math.round(f.w / (bayW * 2)));
      const panelC = C(pick(r, ['#b8bcbf', '#c9c4b6', '#8f9498', '#d4d2cc'])), slabC = C('#a29f98');
      for (let k = 0; k < s.floors && s.gH + k * s.fh < t0.top - 1; k++) {
        const y = s.gH + k * s.fh;
        wbox(D, f, 0, 0.55, y - 0.16, bw, 0.16, 1.1, slabC);
        wbox(D, f, 0, 1.08, y, bw, 1.05, 0.06, panelC);
        wbox(D, f, 0, 1.08, y + 1.05, bw + 0.02, 0.05, 0.1, C('#7a7e82'));
        for (let u = 0; u <= units; u++) wbox(D, f, -bw / 2 + (u * bw) / units, 0.55, y, 0.06, 2.3, 1.05, C('#c8c6c0'));
        for (let u = 0; u < units; u++) {
          const uc = -bw / 2 + ((u + 0.5) * bw) / units, uw = bw / units;
          if (r() < 0.6) wbox(D, f, uc, 0.8, y + 1.95, uw - 0.3, 0.03, 0.03, metalC); // laundry pole
          if (r() < 0.35) for (let q = 0; q < randInt(r, 2, 5); q++) wbox(D, f, uc - uw * 0.35 + q * 0.35, 0.8, y + 1.2 + r() * 0.2, 0.32, 0.7 - r() * 0.2, 0.02, C(pick(r, ['#e8e8e0', '#9ab0d0', '#d08080', '#e0d090', '#6a7a8a', '#f0f0f0'])));
          if (r() < 0.55) { wbox(D, f, uc + uw * 0.3, 0.45, y, 0.8, 0.62, 0.3, C(ACC)); wbox(D, f, uc + uw * 0.3, 0.61, y + 0.08, 0.46, 0.46, 0.01, C(ACF)); }
        }
      }
    } else if (type !== 'party' && s.type !== 'house' && s.type !== 'office' && !(s.type === 'tower' && front)) {
      // wall-hung AC units
      const bayW = ST[s.style][0], bays = Math.max(1, Math.round(f.w / bayW));
      const p = type === 'back' || type === 'alley' ? 0.4 : 0.18;
      for (let k = 0; k < s.floors; k++) for (let q = 0; q < bays; q++) {
        if (r() > p) continue;
        const y = s.gH + k * s.fh + 0.05; if (y > t0.top - 1) continue;
        const sx = -f.w / 2 + (q + 0.5) * (f.w / bays) + (r() < 0.5 ? -1 : 1) * bayW * 0.3;
        wbox(D, f, sx, 0.17, y, 0.82, 0.62, 0.32, C(ACC));
        wbox(D, f, sx, 0.335, y + 0.08, 0.46, 0.46, 0.01, C(ACF));
      }
    }
    // exterior stairs / fire escape on back, alley or corner sides
    if (s.stairs && !s._stairsDone && (type === 'back' || type === 'alley' || (type === 'street' && sd !== s.front)) && f.w > 5.5 && s.floors >= 2) {
      s._stairsDone = true;
      const run = Math.min(4.2, f.w - 1.2), s0 = -f.w / 2 + 0.5, s1 = s0 + run, out = 0.62, yaw = Math.atan2(-f.tz, f.tx);
      const stC = C(pick(r, ['#3c4440', '#5a3a2a', '#4a4e52', '#6a6a60']));
      let y = CURB;
      for (let k = 0; k <= s.floors && y < t0.top - 1; k++) {
        const yn = k === 0 ? s.gH : y + s.fh;
        if (yn > t0.top - 0.5) break;
        const dirUp = k % 2 === 0;
        const xa = dirUp ? s0 + 0.6 : s1 - 0.6, xb = dirUp ? s1 - 0.6 : s0 + 0.6;
        const mid = (xa + xb) / 2, len = Math.hypot(xb - xa, yn - y), ang = Math.atan2(yn - y, xb - xa);
        const px = f.cx + f.tx * mid + f.nx * out, pz = f.cz + f.tz * mid + f.nz * out;
        oboxAt(D, px, (y + yn) / 2, pz, len, 0.14, 0.9, yaw, ang, stC);
        oboxAt(D, px + f.nx * 0.45, (y + yn) / 2 + 0.9, pz + f.nz * 0.45, len, 0.05, 0.05, yaw, ang, stC);
        for (const sx of [s0 + 0.6, s1 - 0.6]) {
          wbox(D, f, sx, out, yn - 0.12, 1.2, 0.12, 1.24, stC);
          wbox(D, f, sx, out + 0.6, yn, 1.2, 1.0, 0.04, stC);
        }
        L.box(f.cx + f.tx * (s0 + 0.6) + f.nx * 0.12, yn + 2.2, f.cz + f.tz * (s0 + 0.6) + f.nz * 0.12, 0.25, 0.08, 0.08, C('#e8f0ff'));
        y = yn;
      }
    }
  }
  if (hr) houseBalcony(D, L, hr, s);
  // house low wall along the front, with a gate gap
  if (s.type === 'house' && s.setback > 0.8) {
    const f = wallFrame(s, s.front), wc = C(pick(r, ['#9a978f', '#8a8a84', '#b0aaa0']));
    let gate = rand(r, -f.w / 2 + 1.6, f.w / 2 - 1.6);
    const gw = 1.3, hc = s._hcells || [];
    const door = hc.find(c => c.cell === SH.genkan);
    if (door) gate = clamp(door.s0 + (door.s1 - door.s0) * 0.245, -f.w / 2 + 1.0, f.w / 2 - 1.0); // the gate opens onto the front door
    let segs = [[-f.w / 2 + 0.05, gate - gw / 2], [gate + gw / 2, f.w / 2 - 0.05]];
    for (const c of hc) if (c.cell === SH.carport) { // driveway: no wall in front of the built-in garage
      const g0 = c.s0 - 0.1, g1 = c.s1 + 0.1, out = [];
      for (const [a, b2] of segs) { if (b2 <= g0 || a >= g1) out.push([a, b2]); else { if (g0 - a > 0.3) out.push([a, g0]); if (b2 - g1 > 0.3) out.push([g1, b2]); } }
      segs = out;
    }
    houseGate(D, L, hr, f, gate, gw, s);
    for (const [a, b2] of segs) {
      if (b2 - a < 0.3) continue;
      const m = (a + b2) / 2, ln = b2 - a;
      wbox(D, f, m, -0.12, CURB, ln, 1.1, 0.16, wc);
      wbox(D, f, m, -0.12, CURB + 1.1, ln + 0.04, 0.05, 0.2, C('#b8b6ae'));
      const x0 = f.cx + f.tx * a - f.nx * 0.2, z0 = f.cz + f.tz * a - f.nz * 0.2, x1 = f.cx + f.tx * b2 - f.nx * 0.04, z1 = f.cz + f.tz * b2 - f.nz * 0.04;
      solid(x0, z0, x1, z1, 1.15, 'wall');
    }
    for (const sg of [-1, 1]) wbox(D, f, gate + sg * gw / 2, -0.12, CURB, 0.3, 1.3, 0.3, C('#6a6862'));
    // a few planters inside
    if (r() < 0.7) wbox(D, f, gate + (gate > 0 ? -1.5 : 1.5), -s.setback * 0.5, CURB, 0.5, 0.45, 0.4, C('#5a6a3a'));
  }
}

/** Big flat panels on the tower faces toward the scramble (reserved for LED screens). */
function addScreens(D, r, s, b) {
  if (s.type !== 'tower' || s.interior || s.top < 30) return;
  for (const sd of SIDES) {
    if (!isFront(s.sides[sd])) continue;
    const tier = s.tiers[s.tiers.length - 1];
    const f = wallFrame(tier, sd), dx = SCRAMBLE.x - f.cx, dz = SCRAMBLE.z - f.cz, d = Math.hypot(dx, dz);
    if (d > 100 || (dx * f.nx + dz * f.nz) / d < 0.22 || f.w < 10) continue;
    const pw = Math.min(f.w - 2, rand(r, 10, 17));
    const y0 = Math.max(s.tiers[0].top + 1.2, s.gH + 2 * s.fh); let y1 = Math.min(tier.top - 3, y0 + rand(r, 11, 18));
    if (y1 - y0 < 7) continue;
    const off = clamp(rand(r, -1, 1) * (f.w - pw) / 2 * 0.6, -(f.w - pw) / 2, (f.w - pw) / 2);
    if (s.sky) { y1 = Math.min(y1, tier.top - s.fh - 0.8); if (y1 - y0 < 6) continue; } // keep clear of the sky deck glass
    const frame = C('#24272a');
    wbox(D, f, off, 0.3, y0, pw, y1 - y0, 0.6, C('#121416'));
    wbox(D, f, off, 0.35, y0 - 0.35, pw + 0.5, 0.35, 0.7, frame);
    wbox(D, f, off, 0.35, y1, pw + 0.5, 0.35, 0.7, frame);
    wbox(D, f, off - pw / 2 - 0.12, 0.35, y0, 0.25, y1 - y0, 0.7, frame);
    wbox(D, f, off + pw / 2 + 0.12, 0.35, y0, 0.25, y1 - y0, 0.7, frame);
    for (let k = 0; k < 5; k++) wbox(D, f, off - pw / 2 + (k + 0.5) * pw / 5, 0.0, y1 + 0.3, 0.2, 0.6, 0.6, frame); // brackets
    if (!DRY) FACADES.push({ x: f.cx + f.tx * off + f.nx * 0.6, z: f.cz + f.tz * off + f.nz * 0.6, nx: f.nx, nz: f.nz, w: pw, h: s.top,
      floors: s.floors + 1, kind: s.kind, block: b.id, shop: false, groundH: s.gH, screen: true, alley: false, sy0: y0, sy1: y1, roofFrame: null });
  }
}

function recordFacades(s, b) {
  const t0 = s.tiers[0], last = s.tiers[s.tiers.length - 1];
  for (const sd of SIDES) {
    const type = s.sides[sd]; if (!isFront(type)) continue;
    const f = wallFrame(t0, sd);
    const flush = s.tiers.length === 1 || (last.ins && last.ins[sd] <= 0.5 && s.tiers.length === 2);
    const fi = s.frameInfo && s.frameInfo.side === sd ? s.frameInfo : null;
    if (DRY) continue;
    (s._fidx || (s._fidx = {}))[sd] = FACADES.length;
    FACADES.push({ x: f.cx, z: f.cz, nx: f.nx, nz: f.nz, w: f.w, h: flush ? s.top : t0.top, floors: s.floors + 1, kind: s.kind, block: b.id,
      shop: s.type !== 'house' && s.type !== 'apt', groundH: s.gH, screen: false, alley: type === 'alley',
      roofFrame: fi && flush ? { y0: fi.y0, y1: fi.y1, w: fi.w, back: fi.back } : null });
  }
}


// ───────────────────────── v2: the city from above ─────────────────────────
// Roof surfaces, rooftop plant, crowns, corner fins, entrance canopies, helipads, rooftop signs and blinking aircraft
// beacons. Every building uses its own rng streams (seeded from its seed), so the block streams — and with them the plots,
// the rooms and every v1 detail — stay exactly as they were. Geometry merges into the block's detail / glow meshes;
// beacons and rooftop sign faces are one city-wide mesh each (2 draw calls).
const ROOF_PAL = ['#8a8882', '#5f6f63', '#6e6a5f', '#45494b', '#7b7e7c', '#58655e', '#8d8579'];
const HELI_MIN = 98;
/** v2 debug / placement info: helipads [{x, z, y}] (deck top), rooftop sign count, beacon count, crown variants. */
export const ROOFS = { heli: [], gardens: [], solar: [], signs: 0, beacons: 0, crowns: { screen: 0, pent: 0, plain: 0 } };
let LOW = false;
/** Top face of a roof slab as membrane sheets / paver bays of slightly different shade (replaces the flat slab top). */
function roofDeck(D, t, base, q) {
  const W = t.x1 - t.x0, Dp = t.z1 - t.z0, alongX = W >= Dp, len = alongX ? W : Dp;
  const n = clamp(Math.round(len / (3 + q() * 3)), 1, 9), y = t.top + 0.08, pav = q() < 0.3;
  for (let k = 0; k < n; k++) {
    const a = k / n, b2 = (k + 1) / n, sh = pav ? 0.93 + q() * 0.12 : 0.84 + q() * 0.24;
    let c = scC(base, sh);
    if (q() < 0.12) c = scC(base, 0.68); // a newer, darker patch of membrane
    const x0 = alongX ? t.x0 + W * a : t.x0, x1 = alongX ? t.x0 + W * b2 : t.x1, z0 = alongX ? t.z0 : t.z0 + Dp * a, z1 = alongX ? t.z1 : t.z0 + Dp * b2;
    D.q4(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0, 0, 1, 0, c);
  }
}
// ── blinking beacons (one mesh for the city; per-vertex phase, < 0 = steady)
const BCN = { p: [], ph: [], i: [], v: 0 };
const UB = { uBT: { value: 0 }, uBK: { value: 4 } };
let beaconMesh = null, signMesh = null, signMat = null;
function beacon(x, y, z, sz, s) {
  if (DRY) return;
  const ph = s.top > 60 ? ((s.seed % 3) * 0.17 + (s.block % 2) * 0.5) % 1 : -1, h = sz / 2;
  const P = [[x - h, y, z - h], [x + h, y, z - h], [x + h, y + sz, z - h], [x - h, y + sz, z - h], [x - h, y, z + h], [x + h, y, z + h], [x + h, y + sz, z + h], [x - h, y + sz, z + h]];
  for (const f of [[1, 5, 6, 2], [4, 0, 3, 7], [3, 2, 6, 7], [5, 4, 7, 6], [0, 1, 2, 3]]) {
    for (const k of f) { BCN.p.push(...P[k]); BCN.ph.push(ph); }
    const v = BCN.v; BCN.i.push(v, v + 1, v + 2, v, v + 2, v + 3); BCN.v += 4;
  }
}
function makeBeaconMesh() {
  if (!BCN.v) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(BCN.p, 3));
  g.setAttribute('aPh', new THREE.Float32BufferAttribute(BCN.ph, 1));
  g.setIndex(BCN.i); g.computeBoundingSphere();
  const m = new THREE.MeshBasicMaterial({ color: 0xff1608 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, UB);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aPh;\nvarying float vPh;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPh = aPh;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBT;\nuniform float uBK;\nvarying float vPh;')
      .replace('#include <map_fragment>', `#include <map_fragment>
float bF = fract(uBT * 0.75 + vPh);
float bk = vPh < 0.0 ? 0.8 : 0.05 + 0.95 * smoothstep(0.0, 0.05, bF) * (1.0 - smoothstep(0.3, 0.42, bF));
diffuseColor.rgb *= bk * uBK;`);
  };
  m.customProgramCacheKey = () => 'yako-beacon-v1';
  const mesh = new THREE.Mesh(g, m);
  mesh.name = 'buildings-beacons'; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}
// ── rooftop signs: invented companies, one small atlas, one city-wide mesh (lit at night)
const SIGNS = [
  ['東雲電機', 'SHINONOME ELECTRIC', '#f4f4f0', '#1f4fa8', '#1f4fa8'],
  ['灯海銀行', 'TOMIUMI BANK', '#0f4a3a', '#ffffff', '#9fe0c0'],
  ['まるみ製菓', 'MARUMI SWEETS', '#c8202a', '#ffffff', '#ffe0a0'],
  ['星野ホーム', 'HOSHINO HOME', '#f6f2ea', '#e2661c', '#555555'],
  ['青嵐ビール', 'SEIRAN BEER', '#14204a', '#f0c048', '#f0c048'],
  ['月光カメラ', 'GEKKO CAMERA', '#0c0c0e', '#ffe23a', '#ffffff'],
  ['ことぶき保険', 'KOTOBUKI INSURANCE', '#ffffff', '#c8186e', '#c8186e'],
  ['ナギサ通運', 'NAGISA EXPRESS', '#0e6b74', '#ffffff', '#c0f0f0'],
];
const SGN = { p: [], n: [], u: [], i: [], v: 0 };
function makeSignAtlas() {
  const S2 = LOW ? 256 : 512, c = document.createElement('canvas'); c.width = S2 * 2; c.height = S2 * 2;
  const x = c.getContext('2d'), cw = S2, ch = S2 / 2;
  SIGNS.forEach(([jp, en, bg, fg, sub], i) => {
    const ox = (i % 2) * cw, oy = (i >> 1) * ch;
    x.fillStyle = bg; x.fillRect(ox, oy, cw, ch);
    x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = ch * 0.03; x.strokeRect(ox + ch * 0.04, oy + ch * 0.04, cw - ch * 0.08, ch - ch * 0.08);
    // a simple round mark on the left
    x.fillStyle = fg; x.beginPath(); x.arc(ox + ch * 0.5, oy + ch * 0.47, ch * 0.27, 0, 7); x.fill();
    x.fillStyle = bg; x.beginPath(); x.arc(ox + ch * 0.5 + ch * 0.07 * (i % 3 - 1), oy + ch * 0.47 - ch * 0.06, ch * 0.15, 0, 7); x.fill();
    x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillStyle = fg;
    x.font = `900 ${ch * 0.5 | 0}px ${JP_FONT}`;
    const tw = x.measureText(jp).width, room = cw - ch * 1.05;
    x.save(); x.translate(ox + ch * 0.9, oy + ch * 0.42); x.scale(Math.min(1, room / tw), 1); x.fillText(jp, 0, 0); x.restore();
    x.fillStyle = sub; x.font = `700 ${ch * 0.13 | 0}px Helvetica, Arial, sans-serif`;
    const ew = x.measureText(en).width;
    x.save(); x.translate(ox + ch * 0.92, oy + ch * 0.8); x.scale(Math.min(1, room / ew), 1); x.fillText(en, 0, 0); x.restore();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
function signQuad(f, s0, o, y0, w, h, cell) {
  const u0 = (cell % 2) * 0.5, u1 = u0 + 0.5, v1 = 1 - (cell >> 1) * 0.25, v0 = v1 - 0.25;
  const lx = f.cx + f.tx * (s0 - w / 2) + f.nx * o, lz = f.cz + f.tz * (s0 - w / 2) + f.nz * o;
  const rx = f.cx + f.tx * (s0 + w / 2) + f.nx * o, rz = f.cz + f.tz * (s0 + w / 2) + f.nz * o;
  SGN.p.push(lx, y0, lz, rx, y0, rz, rx, y0 + h, rz, lx, y0 + h, lz);
  for (let k = 0; k < 4; k++) SGN.n.push(f.nx, 0, f.nz);
  SGN.u.push(u0, v0, u1, v0, u1, v1, u0, v1);
  const v = SGN.v; SGN.i.push(v, v + 1, v + 2, v, v + 2, v + 3); SGN.v += 4;
}
function makeSignMesh() {
  if (!SGN.v) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(SGN.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(SGN.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(SGN.u, 2));
  g.setIndex(SGN.i); g.computeBoundingSphere();
  const t = makeSignAtlas();
  signMat = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.55, metalness: 0 });
  const mesh = new THREE.Mesh(g, signMat);
  mesh.name = 'buildings-roofsigns'; mesh.matrixAutoUpdate = false; mesh.updateMatrix();
  return mesh;
}
/** Horizontal quad that faces up whatever the point order. */
function upQuad(D, a, b2, c, d, col) {
  const ux = b2[0] - a[0], uz = b2[2] - a[2], vx = d[0] - a[0], vz = d[2] - a[2];
  if (uz * vx - ux * vz >= 0) D.quadP(a, b2, c, d, col); else D.quadP(a, d, c, b2, col);
}
/** Find a free spot of w × d on roof rect T, away from what is already there; registers it. */
function freeAt(q, T, w, d, occ, m = 0.4) {
  const ax0 = T.x0 + 0.35 + m + w / 2, ax1 = T.x1 - 0.35 - m - w / 2, az0 = T.z0 + 0.35 + m + d / 2, az1 = T.z1 - 0.35 - m - d / 2;
  if (ax1 < ax0 || az1 < az0) return null;
  for (let k = 0; k < 14; k++) {
    const x = ax0 + q() * (ax1 - ax0), z = az0 + q() * (az1 - az0);
    const R = { x0: x - w / 2 - m, x1: x + w / 2 + m, z0: z - d / 2 - m, z1: z + d / 2 + m };
    if (occ.some(o => overlaps(R, o))) continue;
    occ.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, big: w * d > 3 });
    return [x, z];
  }
  return null;
}
function preRoof(s) {
  const T = s.tiers[s.tiers.length - 1];
  s.heli = s.type === 'office' && !s.interior && !s.sky && s.top >= HELI_MIN && T.x1 - T.x0 >= 12.5 && T.z1 - T.z0 >= 12.5;
  s._spire = !!s.sky;
}
const LED_COLS = ['#eef4ff', '#eef4ff', '#dfeeff', '#c8e8ff', '#ffe2b8', '#a8f4ea', '#ffb0dc'];
/** Lattice mast with cross bracing; beacon on top. */
function lattice(D, x, y, z, h, wd, col, s) {
  const a = wd / 2;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) D.box(x + sx * a, y, z + sz * a, 0.08, h, 0.08, col);
  const n = Math.max(2, Math.round(h / 2.2)), st = h / n, L = Math.hypot(wd, st), ang = Math.atan2(st, wd);
  for (let k = 0; k < n; k++) {
    const yc = y + (k + 0.5) * st, sg = k % 2 ? 1 : -1;
    oboxAt(D, x, yc, z - a, L, 0.05, 0.05, 0, ang * sg, col);
    oboxAt(D, x, yc, z + a, L, 0.05, 0.05, 0, -ang * sg, col);
    oboxAt(D, x - a, yc, z, L, 0.05, 0.05, Math.PI / 2, ang * sg, col);
    oboxAt(D, x + a, yc, z, L, 0.05, 0.05, Math.PI / 2, -ang * sg, col);
  }
  beacon(x, y + h, z, 0.5, s);
  if (h > 9) beacon(x + a + 0.2, y + h * 0.55, z, 0.4, s);
}
function roofscape(F, D, L, s) {
  const q = rng(s.seed * 31 + 7), T = s.tiers[s.tiers.length - 1], top = T.top, W = T.x1 - T.x0, Dp = T.z1 - T.z0;
  const cx = (T.x0 + T.x1) / 2, cz = (T.z0 + T.z1) / 2, ph = T.ph || 1, occ = s._occ || (s._occ = []);
  const tall = s.type === 'tower' || s.type === 'office', flat = s.roof !== 'gable' && s.roof !== 'shed';
  const wallC = mulC(C(ST[s.style][3]), s.tint), steel = C('#5a5f63'), galv = C('#a4a9ac'), darkC = C('#2c2f32');
  if (s.frameInfo) { const f = wallFrame(T, s.frameInfo.side), a = f.cx - f.nx * 1.3, b2 = f.cz - f.nz * 1.3, hw = s.frameInfo.w / 2 + 0.3, alongX = Math.abs(f.tx) > 0.5;
    occ.push(alongX ? { x0: a - hw, x1: a + hw, z0: b2 - 1.3, z1: b2 + 1.3, big: true } : { x0: a - 1.3, x1: a + 1.3, z0: b2 - hw, z1: b2 + hw, big: true }); }
  if (s.type === 'house') {
    // a few gable roofs carry a row of solar panels on the +z / +x slope
    if (s.roof === 'gable' && q() < 0.2 && !LOW) {
      const alongX = W >= Dp, half = (alongX ? Dp : W) / 2, rh = half * 0.55, ang = Math.atan2(rh + 0.12, half + 0.45);
      const sl = Math.min(2.2, half * 0.8), n = Math.max(1, Math.min(4, Math.floor(((alongX ? W : Dp) - 0.6) / 1.15)));
      const yM = top - 0.12 + (rh + 0.12) * 0.5 + 0.1 / Math.cos(ang), pc = C('#1b2636');
      ROOFS.solar.push({ x: cx, z: cz, y: top });
      for (let k = 0; k < n; k++) {
        const along = (k - (n - 1) / 2) * 1.15;
        if (alongX) oboxAt(D, cx + along, yM, cz + (half + 0.45) * 0.5, sl, 0.06, 1.05, Math.PI / 2, ang, pc);
        else oboxAt(D, cx + (half + 0.45) * 0.5, yM, cz + along, sl, 0.06, 1.05, 0, -ang, pc);
      }
    }
    return;
  }
  if (!flat) return;
  const inner = { x0: T.x0 + 0.25, x1: T.x1 - 0.25, z0: T.z0 + 0.25, z1: T.z1 - 0.25 };
  // lift machine room (5+ storeys), louvred, with a vent cap
  if ((tall || s.floors >= 5) && W > 7 && Dp > 7 && !s.heli) {
    const lw = 2.2 + q() * 0.8, ld = 2.6 + q() * 0.8, lh = 3.1 + q() * 0.6, at = freeAt(q, T, lw, ld, occ, 0.3);
    if (at) {
      const [x, z] = at;
      D.box(x, top, z, lw, lh, ld, scC(wallC, 0.88));
      D.box(x, top + lh, z, lw + 0.16, 0.1, ld + 0.16, C('#8c8c88'));
      const side = x < cx ? 1 : -1;
      D.box(x + side * (lw / 2 + 0.012), top + lh * 0.45, z, 0.02, 0.9, ld * 0.55, darkC);
      D.box(x - lw * 0.2, top + lh + 0.1, z + ld * 0.2, 0.5, 0.35, 0.5, galv);
    }
  }
  // condenser yard: rows of big outdoor units on rails (towers, offices, taller mixed buildings)
  if ((tall || (s.floors >= 6 && q() < 0.5)) && W > 9 && Dp > 9) {
    const nc = tall ? 3 + ((q() * 3) | 0) : 2 + ((q() * 2) | 0), nr = tall && q() < 0.6 ? 2 : 1, uw = 1.05, ud = 0.8, gap = 0.3;
    const yw = nc * (uw + gap), yd = nr * (ud + 0.9), at = freeAt(q, T, yw, yd, occ, 0.4);
    if (at) {
      const [x, z] = at, uc = C(q() < 0.7 ? '#d4d4cc' : '#b9bdb8'), uh = 1.35 + q() * 0.35;
      for (let rI = 0; rI < nr; rI++) {
        const zz = z - yd / 2 + (rI + 0.5) * (ud + 0.9);
        D.box(x, top + 0.08, zz, yw, 0.12, ud + 0.2, darkC);
        for (let k = 0; k < nc; k++) {
          const xx = x - yw / 2 + (k + 0.5) * (uw + gap);
          D.box(xx, top + 0.2, zz, uw, uh, ud, uc);
          D.box(xx, top + 0.2 + uh, zz, uw * 0.72, 0.03, ud * 0.72, C(ACF), false, 15); // fan guard
          D.box(xx, top + 0.45, zz + (rI ? -1 : 1) * (ud / 2 + 0.005), uw * 0.8, uh * 0.6, 0.01, scC(uc, 0.7), false, rI ? 29 : 30); // coil grille
        }
      }
    }
  }
  // spare water tank of FRP panels on stilts (mixed / pencil / apartment roofs)
  if (!tall && !s.tank && W > 5 && Dp > 5 && q() < 0.4) {
    const at = freeAt(q, T, 2.0, 1.8, occ);
    if (at) {
      const [x, z] = at, tc = C(pick(q, ['#d8d2bc', '#a9c0cc', '#c9ccc4', '#b8c4b0']));
      for (const [ox, oz] of [[-0.8, -0.7], [0.8, -0.7], [-0.8, 0.7], [0.8, 0.7]]) D.box(x + ox, top, z + oz, 0.1, 0.7, 0.1, steel);
      D.box(x, top + 0.7, z, 2.0, 1.5, 1.8, tc);
      D.box(x, top + 1.45, z, 2.02, 0.04, 1.82, scC(tc, 0.8), false, 16);
      D.box(x + 0.6, top + 2.2, z, 0.5, 0.1, 0.5, scC(tc, 0.85));
    }
  }
  // galvanised ducts from the plant, on low stands
  if (!LOW && (tall || q() < 0.35) && W > 8 && Dp > 8) {
    const n = tall ? 1 + (q() < 0.5 ? 1 : 0) : 1;
    for (let k = 0; k < n; k++) {
      const alongX = q() < 0.5, len = 4 + q() * Math.min(7, (alongX ? W : Dp) - 5), dw = 0.6 + q() * 0.3, dh = 0.45 + q() * 0.2;
      const x = alongX ? clamp(cx + (q() - 0.5) * (W - len - 1.5), inner.x0 + len / 2 + 0.3, inner.x1 - len / 2 - 0.3) : inner.x0 + 0.8 + q() * (W - 2.1);
      const z = alongX ? inner.z0 + 0.8 + q() * (Dp - 2.1) : clamp(cz + (q() - 0.5) * (Dp - len - 1.5), inner.z0 + len / 2 + 0.3, inner.z1 - len / 2 - 0.3);
      const R = alongX ? { x0: x - len / 2, x1: x + len / 2, z0: z - dw / 2, z1: z + dw / 2 } : { x0: x - dw / 2, x1: x + dw / 2, z0: z - len / 2, z1: z + len / 2 };
      if (occ.some(o => o.big && overlaps(R, o))) continue;
      occ.push(R);
      const y = top + 0.08 + 0.35;
      D.box(x, y, z, alongX ? len : dw, dh, alongX ? dw : len, galv);
      for (let t = -len / 2 + 0.4; t <= len / 2 - 0.3; t += 2.2) D.box(alongX ? x + t : x, top + 0.08, alongX ? z : z + t, 0.08, 0.35, 0.08, steel);
      const ex = alongX ? x + len / 2 : x, ez = alongX ? z : z + len / 2; // elbow up into a rain hood
      D.box(ex - (alongX ? dw / 2 : 0), y, ez - (alongX ? 0 : dw / 2), dw, dh + 0.7, dw, galv);
      D.box(ex - (alongX ? dw / 2 : 0), y + dh + 0.7, ez - (alongX ? 0 : dw / 2), dw + 0.3, 0.12, dw + 0.3, scC(galv, 0.8));
    }
  }
  // vent stacks and a satellite dish
  if (!LOW) {
    const nv = (q() * 4) | 0;
    for (let k = 0; k < nv; k++) { const at = freeAt(q, T, 0.3, 0.3, occ, 0.2); if (at) D.cyl(at[0], top + 0.08, at[1], 0.08 + q() * 0.07, 0.5 + q() * 0.8, C('#9a9c9c'), 6, darkC); }
    if (q() < 0.3) {
      const at = freeAt(q, T, 1.0, 1.0, occ, 0.2);
      if (at) { D.box(at[0], top + 0.08, at[1], 0.08, 1.0, 0.08, steel); oboxAt(D, at[0], top + 1.2, at[1], 0.95, 0.95, 0.07, q() * 6.28, 0.7, C('#dcdcd6')); }
    }
  }
  // roof garden: planters, lawn, shrubs, a couple of small trees, a timber deck and a bench
  if (!LOW && !tall && !s._ring && W > 8 && Dp > 8 && q() < 0.22 || (!LOW && tall && !s.heli && W > 14 && Dp > 14 && q() < 0.18)) {
    const gw = Math.min(W - 3, 4 + q() * 4), gd = Math.min(Dp - 3, 3 + q() * 3), at = freeAt(q, T, gw, gd, occ, 0.3);
    if (at) {
      const [x, z] = at;
      ROOFS.gardens.push({ x, z, y: top });
      D.box(x, top + 0.08, z, gw, 0.42, gd, C('#8e8a80'));                      // planter kerb
      D.box(x, top + 0.08, z, gw - 0.24, 0.47, gd - 0.24, C('#4b6a34'), false, 15); // lawn top
      for (let k = 0; k < 7; k++) {
        const sx = x + (q() - 0.5) * (gw - 0.9), sz = z + (q() - 0.5) * (gd - 0.9), ss = 0.4 + q() * 0.5;
        D.box(sx, top + 0.5, sz, ss, 0.3 + q() * 0.4, ss, scC(C('#3f6a30'), 0.7 + q() * 0.6));
      }
      for (let k = 0; k < 2; k++) {
        const tx = x + (k ? 1 : -1) * (gw / 2 - 0.8), tz = z + (q() - 0.5) * (gd - 1.6), th = 1.4 + q() * 1.2;
        D.box(tx, top + 0.5, tz, 0.12, th, 0.12, C('#5a4632'));
        D.box(tx, top + 0.5 + th * 0.55, tz, 1.1, th * 0.7, 1.1, scC(C('#355f2a'), 0.8 + q() * 0.4));
        D.box(tx + 0.1, top + 0.5 + th * 0.8, tz - 0.1, 0.8, th * 0.55, 0.8, scC(C('#447a34'), 0.8 + q() * 0.4));
      }
      const along = gw > gd, dx = along ? 0 : gw / 2 + 0.9, dz = along ? gd / 2 + 0.9 : 0;
      const ddx = x + (x < cx ? dx : -dx), ddz = z + (z < cz ? dz : -dz);
      const dR = along ? { x0: ddx - gw * 0.4, x1: ddx + gw * 0.4, z0: ddz - 0.7, z1: ddz + 0.7 } : { x0: ddx - 0.7, x1: ddx + 0.7, z0: ddz - gd * 0.4, z1: ddz + gd * 0.4 };
      if (dR.x0 > inner.x0 && dR.x1 < inner.x1 && dR.z0 > inner.z0 && dR.z1 < inner.z1 && !occ.some(o => overlaps(dR, o))) {
        occ.push(dR);
        D.box(ddx, top + 0.08, ddz, dR.x1 - dR.x0, 0.12, dR.z1 - dR.z0, C('#8a6a4a'));              // timber deck
        D.box(ddx, top + 0.2, ddz, along ? 1.5 : 0.45, 0.42, along ? 0.45 : 1.5, C('#6a5038'));       // bench
      }
    }
  }
  // helipad (emergency landing deck) on the tallest office towers: raised steel deck over the plant
  if (s.heli) {
    const Sz = Math.min(W, Dp) * 0.8, y = top + 3.7, hs = Sz / 2;
    for (const gx of [-1, 0, 1]) for (const gz of [-1, 0, 1]) D.box(cx + gx * (hs - 0.6), top + 0.08, cz + gz * (hs - 0.6), 0.3, y - top - 0.08, 0.3, steel);
    D.box(cx, y, cz, Sz, 0.35, Sz, C('#3e4245'), true);
    const yt = y + 0.35 + 0.05, R1 = Math.min(hs - 1.2, 7.5), R2 = R1 - 0.45, N = 28, ring = C('#d9b52c'), white = C('#e9e9e2');
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
      upQuad(D, [cx + Math.cos(a0) * R2, yt, cz + Math.sin(a0) * R2], [cx + Math.cos(a1) * R2, yt, cz + Math.sin(a1) * R2], [cx + Math.cos(a1) * R1, yt, cz + Math.sin(a1) * R1], [cx + Math.cos(a0) * R1, yt, cz + Math.sin(a0) * R1], ring);
    }
    const hh = R2 * 0.55, hw = R2 * 0.38, bw = R2 * 0.12;
    D.box(cx - hw, yt - 0.05, cz, bw, 0.05, hh * 2, white, false, 15);
    D.box(cx + hw, yt - 0.05, cz, bw, 0.05, hh * 2, white, false, 15);
    D.box(cx, yt - 0.05, cz, hw * 2 - bw, 0.05, bw, white, false, 15);
    upQuad(D, [cx - hs + 0.2, yt, cz - hs + 0.2], [cx + hs - 0.2, yt, cz - hs + 0.2], [cx + hs - 0.2, yt, cz - hs + 0.45], [cx - hs + 0.2, yt, cz - hs + 0.45], white);
    upQuad(D, [cx - hs + 0.2, yt, cz + hs - 0.45], [cx + hs - 0.2, yt, cz + hs - 0.45], [cx + hs - 0.2, yt, cz + hs - 0.2], [cx - hs + 0.2, yt, cz + hs - 0.2], white);
    for (let k = 0; k < 12; k++) { // edge lights
      const a = k / 12, sd = k % 4, t2 = (a * 4) % 1 * Sz - hs;
      const lx = sd === 0 ? cx + t2 : sd === 1 ? cx + hs - 0.15 : sd === 2 ? cx - t2 : cx - hs + 0.15;
      const lz = sd === 0 ? cz - hs + 0.15 : sd === 1 ? cz + t2 : sd === 2 ? cz + hs - 0.15 : cz - t2;
      L.box(lx, yt - 0.05, lz, 0.22, 0.12, 0.22, C(k % 2 ? '#7dff9a' : '#fff6dc'));
    }
    for (const sx of [-1, 1]) D.box(cx + sx * hs, y - 0.6, cz, 0.08, 0.6, Sz, galv); // safety net frame
    D.box(cx + hs - 0.5, yt, cz + hs - 0.5, 0.06, 2.4, 0.06, steel);                   // windsock
    oboxAt(D, cx + hs - 0.95, yt + 2.2, cz + hs - 0.5, 0.9, 0.22, 0.22, 0.4, -0.25, C('#ff6a1a'));
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) beacon(cx + sx * (hs - 0.2), yt, cz + sz * (hs - 0.2), 0.42, s);
    ROOFS.heli.push({ x: cx, z: cz, y: yt, size: Sz });
  }
  if (!tall || s.interior || top < 34) return;
  // ── crowns: cornice + lit screen, stepped penthouse, or a plain cornice; corner fins; spire on the sky tower
  const ledC = C(pick(q, LED_COLS)), corn = C(q() < 0.5 ? '#c4c6c4' : '#3f4448');
  for (const sd of SIDES) { const f = wallFrame(T, sd); wbox(D, f, 0, 0.17, top - 0.5, f.w + 0.68, 0.32, 0.34, corn); }
  let variant = 'plain';
  const vr = q();
  if (s.sky || (!s.frame && !s._ring && !s.heli && vr < 0.42 && W >= 10 && Dp >= 10)) variant = 'screen';
  else if (!s.heli && vr < 0.8 && W >= 14 && Dp >= 14) variant = 'pent';
  if (variant === 'screen') {
    const H = s.sky ? 4.2 : 3 + q() * 2.6, y0 = top + ph + 0.05, y1 = y0 + H, bays = w => Math.max(1, Math.round(w / 3));
    for (const sd of SIDES) {
      const [lx, lz, rx, rz, w] = sideLine(T, sd), [nx, nz] = NRM[sd], f = wallFrame(T, sd);
      F.quad(lx, lz, rx, rz, y0, y1, nx, nz, 0, bays(w), 0, H / 3.2, 14, s.seed + 5, 0, 3, [1, 1, 1]);
      F.quad(rx, rz, lx, lz, y0, y1, -nx, -nz, 0, bays(w), 0, H / 3.2, 14, s.seed + 6, 0, 3, [0.8, 0.8, 0.8]);
      wbox(D, f, 0, -0.06, y1, f.w + 0.1, 0.14, 0.22, corn);
      wbox(L, f, 0, 0.05, y1 - 0.32, f.w, 0.11, 0.07, ledC);
    }
  } else if (variant === 'pent') {
    const ins = 2 + q() * 1.6, P = { x0: T.x0 + ins, x1: T.x1 - ins, z0: T.z0 + ins, z1: T.z1 - ins };
    for (const o of occ) { // step back from bulkheads, tanks and plant
      if (!o.big || !overlaps(P, o)) continue;
      const cut = [[o.x1 + 0.4 - P.x0, 'x0'], [P.x1 - (o.x0 - 0.4), 'x1'], [o.z1 + 0.4 - P.z0, 'z0'], [P.z1 - (o.z0 - 0.4), 'z1']].sort((a, b2) => a[0] - b2[0])[0];
      if (cut[1] === 'x0') P.x0 = o.x1 + 0.4; else if (cut[1] === 'x1') P.x1 = o.x0 - 0.4; else if (cut[1] === 'z0') P.z0 = o.z1 + 0.4; else P.z1 = o.z0 - 0.4;
    }
    if (P.x1 - P.x0 >= 7 && P.z1 - P.z0 >= 7) {
      const n = q() < 0.55 ? 1 : 2, y0 = top + 0.08, y1 = y0 + n * s.fh, cell = T.style;
      for (const sd of SIDES) {
        const [lx, lz, rx, rz, w] = sideLine(P, sd), [nx, nz] = NRM[sd];
        F.quad(lx, lz, rx, rz, y0, y1, nx, nz, 0, Math.max(1, Math.round(w / ST[cell][0])), 0, n, cell, s.seed + 91, s.lit, ST[cell][1], s.tint);
      }
      const pt = { ...P, top: y1 };
      roofDeck(D, pt, C('#5b5c5e'), q);
      for (const sd of SIDES) { const f = wallFrame(P, sd); wbox(D, f, 0, -0.1, y1, f.w + 0.1, 0.6, 0.2, corn); }
      for (const sd of SIDES) { const f = wallFrame(P, sd); if (q() < 0.5) wbox(L, f, 0, 0.04, y1 - 0.25, f.w, 0.1, 0.06, ledC); }
      if (s.top > 60) for (const [ax, az] of [[P.x0 + 0.15, P.z0 + 0.15], [P.x1 - 0.15, P.z1 - 0.15]]) beacon(ax, y1 + 0.6, az, 0.42, s);
      occ.push({ ...P, big: true });
    } else variant = 'plain';
  }
  ROOFS.crowns[variant]++;
  if (variant !== 'screen' && !LOW) for (const sd of SIDES) { const f = wallFrame(T, sd); if (q() < 0.4) wbox(L, f, 0, 0.36, top - 0.42, f.w + 0.4, 0.06, 0.05, ledC); } // lit cornice line
  if (s._spire) lattice(D, cx, top + 0.08, cz, 16, 0.9, C('#c8ccd0'), s);
  else if (!s.heli && top > 70 && q() < 0.4 && !LOW) { const at = freeAt(q, T, 1.2, 1.2, occ, 0.3); if (at) lattice(D, at[0], top + 0.08, at[1], 7 + q() * 6, 0.7, C('#b8bcc0'), s); }
  // corner fins (and sometimes a vertical light line) up the last tier
  if (!LOW) {
    const yA = Math.max(T.y0, s.gH + 0.3), yB = top + ph, fc = C(q() < 0.5 ? '#aeb2b5' : '#4a4f54'), led = q() < 0.3;
    for (const [x, z, sx, sz] of [[T.x0, T.z0, -1, -1], [T.x1, T.z0, 1, -1], [T.x1, T.z1, 1, 1], [T.x0, T.z1, -1, 1]]) {
      D.box(x + sx * 0.05, yA, z + sz * 0.05, 0.36, yB - yA, 0.36, fc);
      if (led) L.box(x + sx * 0.25, yA + 1, z + sz * 0.25, 0.07, yB - yA - 1, 0.07, ledC);
    }
  }
  // rooftop sign on its own steel frame over a street side (offices; signs.js keeps its box signs for N / M / C)
  if (s.type === 'office' && variant !== 'screen' && !s.heli && top < 95 && q() < 0.55) {
    const sd = isFront(s.sides[s.front]) ? s.front : SIDES.find(d => isFront(s.sides[d]));
    if (sd) {
      const f = wallFrame(T, sd), w = Math.min(f.w * 0.62, 15), h = clamp(w / 3.6, 2, 4.2), y0 = top + ph + 0.7, o = -1.85, sc = s.seed % 8;
      wbox(D, f, 0, o, y0 - 0.1, w + 0.2, h + 0.2, 0.3, C('#25282b'));
      for (const t2 of [-0.42, 0, 0.42]) {
        wbox(D, f, t2 * w, o - 0.1, top + 0.08, 0.16, y0 - top + h * 0.7, 0.16, steel);
        wbox(D, f, t2 * w, o - 1.3, top + 0.08, 0.12, y0 - top + h * 0.3, 0.12, steel);
        wbox(D, f, t2 * w, o + 0.6, y0 - 0.32, 0.1, 0.06, 1.0, steel);
        wbox(L, f, t2 * w, o + 1.05, y0 - 0.34, 0.3, 0.1, 0.16, C('#fff3d6'));
      }
      signQuad(f, 0, o + 0.2, y0, w, h, sc); ROOFS.signs++;
    }
  }
  // entrance canopy on the core towers' front (glass top, steel edge, tie rods, downlights)
  if (s.type === 'tower' && isFront(s.sides[s.front]) && !(s.rooms && s.rooms.some(r2 => r2.side === s.front && !r2.upper))) {
    const f = wallFrame(s.tiers[0], s.front), cw = Math.min(7, f.w * 0.4);
    if (f.w > 8) {
      const off = (q() - 0.5) * (f.w - cw) * 0.5, y = s.gH + 0.04, dep = 2.4;
      wbox(D, f, off, dep / 2, y, cw, 0.2, dep, C('#3a3f44'));
      wbox(D, f, off, dep - 0.03, y - 0.1, cw + 0.06, 0.36, 0.08, C('#c9ccce'));
      wbox(L, f, off, dep * 0.6, y - 0.03, cw - 0.7, 0.04, 0.14, C('#fff0d8'));
      const yaw = Math.atan2(-f.nz, f.nx), dl = dep - 0.2, dy = 1.9, len = Math.hypot(dl, dy), roll = Math.atan2(-dy, dl);
      for (const sg of [-1, 1]) {
        const sx = off + sg * (cw / 2 - 0.4), mx = f.cx + f.tx * sx + f.nx * (0.1 + dl / 2), mz = f.cz + f.tz * sx + f.nz * (0.1 + dl / 2);
        oboxAt(D, mx, y + 0.2 + dy / 2, mz, len, 0.05, 0.05, yaw, roll, C('#8a9096'));
      }
    }
  }
}

// ───────────────────────── block assembly ─────────────────────────
function buildBlock(b, dry = false) {
  DRY = dry;
  const r = rng(7919 * (b.id + 1) + 1337);
  const K = KP[b.kind];
  const L = { x0: b.x0 + SW, x1: b.x1 - SW, z0: b.z0 + SW, z1: b.z1 - SW };
  const res = b.reserved.map(q => ({ x0: q.x0 - 0.5, x1: q.x1 + 0.5, z0: q.z0 - 0.5, z1: q.z1 + 0.5 }));
  const plots = [];
  if (b.kind === 'N') {
    const a = 1.75, cx = b.cx, cz = b.cz;
    const q = [
      { x0: L.x0, x1: cx - a, z0: L.z0, z1: cz - a, sides: { n: 'street', w: 'street', s: 'alley', e: 'alley' } },
      { x0: cx + a, x1: L.x1, z0: L.z0, z1: cz - a, sides: { n: 'street', e: 'street', s: 'alley', w: 'alley' } },
      { x0: L.x0, x1: cx - a, z0: cz + a, z1: L.z1, sides: { s: 'street', w: 'street', n: 'alley', e: 'alley' } },
      { x0: cx + a, x1: L.x1, z0: cz + a, z1: L.z1, sides: { s: 'street', e: 'street', n: 'alley', w: 'alley' } },
    ];
    for (const R of q) packLot(r, R, K, res, 'N', plots);
  } else {
    packLot(r, { ...L, sides: { n: 'street', s: 'street', e: 'street', w: 'street' } }, K, res, b.kind, plots);
  }
  const F = new FacadeBuf(), D = new ColBuf(), Lg = new ColBuf();
  D.fine = new ColBuf(); // round 3.1: thin / small detail, last in the index buffer (see isFine)
  const plan = dry ? null : PLAN.get(b.id), specs = [];
  plots.forEach((p, k) => {
    const s = makeSpec(r, p, b, b.id * 211 + k * 7);
    s.k = k;
    if (plan) { const q = plan.filter(e => e.plot === k); if (q.length) { s.rooms = q; s.sky = q.some(e => e.upper); } }
    if (!dry) preRoof(s);
    addWalls(F, r, s);
    addDetails(D, Lg, r, s);
    addScreens(D, r, s, b);
    if (!dry) { try { roofscape(F, D, Lg, s); } catch (e) { console.error('[buildings] roofscape', e); } }
    recordFacades(s, b);
    specs.push(s);
    if (dry) return;
    const fp = s.tiers[0];
    addBox(fp.x0, fp.z0, fp.x1, fp.z1, s.top, 'building');
    BUILDINGS.push({ x0: fp.x0, x1: fp.x1, z0: fp.z0, z1: fp.z1, h: s.top, kind: s.kind, block: b.id });
    if (s.rooms) for (const q of s.rooms) { try { openRoom(s, q, b); } catch (e) { console.error('[buildings] room ' + q.kind, e); } }
  });
  DRY = false;
  if (dry) return specs;
  const out = [];
  if (F.v) out.push(new THREE.Mesh(F.geo(), facadeMat));
  if (D.v || D.fine.v) {
    const dg = detailGeo(D), dm = new THREE.Mesh(dg.geo, detailMat);
    if (dg.coarse !== Infinity) { dm.userData.coarseIdx = dg.coarse; dm.onBeforeRender = mirrorCoarse; }
    DETAIL_STATS.coarse += (dg.coarse === Infinity ? dg.geo.index.count : dg.coarse) / 3; DETAIL_STATS.fine += (dg.geo.index.count - Math.min(dg.coarse, dg.geo.index.count)) / 3;
    out.push(dm);
  }
  for (const m of out) { m.castShadow = true; m.receiveShadow = true; }
  if (D.v || D.fine.v) out[out.length - 1].castShadow = false; // balconies, AC units, rails: no visible shadow at night, big shadow-pass cost
  if (Lg.v) { const m = new THREE.Mesh(Lg.geo(), glowMat); out.push(m); }
  for (const m of out) { m.name = 'buildings-' + b.id; m.matrixAutoUpdate = false; m.updateMatrix(); G.scene.add(m); }
}


// ───────────────────────── v2: enterable rooms ─────────────────────────
// Each room takes a run of whole ground-floor cells of one building: those painted cells are left out, rooms.js builds the
// real shop front there. Choice is deterministic: the block is first built "dry" (same rng stream, no side effects) to
// learn its plots, then the best plot / side / cells for each room is picked by distance to a target point.
let DRY = false;
const solid = (x0, z0, x1, z1, h, tag) => (DRY ? null : addBox(x0, z0, x1, z1, h, tag));
const PLAN = new Map();          // block id → [{plot, kind, name, jp, side, k0, k1, D, hCap, style, upper}]
const TOWER = { lobby: null, sky: null };
const ROOM_FACADE = [];          // {fidx, sa, sb, f}: facade entries to shorten so signs.js keeps off the real shop fronts
const DOOR_W = 1.7;
const CORE4 = [[2, 2], [3, 2], [2, 3], [3, 3]];
function roomRequests() {
  const lot = PARKING[0];
  return [
    { kind: 'konbini', name: 'Hoshi Mart', jp: 'ホシマート', blocks: [[3, 3]], sides: ['s'], at: [30, 72.3], w: [7.5, 12.6], d: [6.5, 8] },
    { kind: 'arcade', name: 'Game Comet', jp: 'ゲームコメット', blocks: [[3, 3]], sides: ['s'], at: [60, 72.3], w: [8, 13.5], d: [8, 10] },
    { kind: 'apartment', name: 'Corpo Akari 101', jp: 'コーポ灯 101', blocks: [[3, 4]], sides: ['n'], at: [lot.x1 + 4, lot.z0], alt: [lot.x0 - 4, lot.z0], w: [4.8, 8.6], d: [7, 9] },
    { kind: 'clothing', name: 'Tsukiyo', jp: 'ツキヨ衣料店', blocks: CORE4, at: [SCRAMBLE.x, SCRAMBLE.z], w: [6, 10], d: [7, 9] },
    { kind: 'ramen', name: 'Ramen Tatsu', jp: 'らーめん 辰', blocks: [[4, 1]], sides: ['s'], at: [130, -86.45], w: [3.6, 6.4], d: [7, 9] },
    { kind: 'bar', name: 'Bar Lighthouse', jp: 'バー 灯台', blocks: [[4, 2], [4, 1], [4, 0]], sides: ['w'], at: [96.45, -40], w: [3.6, 6.8], d: [7, 10] },
    { kind: 'konbini', name: 'Kotori Mart', jp: 'ことりマート', style: 'konbini2', blocks: [[2, 4], [1, 4], [2, 5]], at: [-50, 87.7], w: [7.5, 12.6], d: [6.5, 8] },
    { kind: 'dealer', name: 'Shiomi Motors', jp: 'シオミ・モータース', blocks: [[3, 5], [2, 5], [4, 5], [3, 4], [2, 4], [4, 4]], sideOf: j => (j === 5 ? ['n'] : ['s']), at: [45, 172.2], w: [11.5, 20], d: [9, 11], hCap: 4.4 },
  ];
}
// Round 3: ten more street rooms, two per district, each on a road the player drives (at = wanted door point on the
// facade line). Planned after the v2 rooms, so those never move. fMin = fascia band kept above the room (m).
function roomRequests3() {
  return [
    { kind: 'dojo', name: 'Tesshin Budogu', jp: '鉄心武道具', blocks: [[1, 0], [1, 1]], sides: ['e'], at: [-97.7, -200], w: [7.5, 12], d: [8, 10.5], hCap: 3.6, fMin: 0.6 },     // suzu · Tsubaki Street
    { kind: 'catcafe', name: 'Neko Cafe Mikan', jp: '猫カフェ みかん', blocks: [[1, 5], [0, 5]], sides: ['n'], at: [-105, 172.2], w: [5, 7.6], d: [6, 8.5] },                       // suzu · Shiomi Avenue west
    { kind: 'sento', name: 'Tsuki-no-yu', jp: '月の湯', blocks: [[2, 0], [3, 0]], sides: ['s'], at: [-45, -167.7], w: [7, 11], d: [11, 15], hCap: 3.6, fMin: 0.6 },               // kita · Kitamachi Street
    { kind: 'hotel', name: 'Capsule Inn Hoshizora', jp: 'カプセルイン 星空', blocks: [[3, 0], [2, 0]], sides: ['n'], at: [45, -242.3], w: [6, 10], d: [10, 14] },                // kita · Station Front
    { kind: 'pharmacy', name: 'Midori Drug', jp: 'みどり薬局', blocks: [[2, 2], [2, 1]], sides: ['s'], at: [-45, -12.2], w: [10, 15], d: [7, 9.5] },                            // akari · Chuo Avenue west
    { kind: 'books', name: 'Shiori Books', jp: 'しおり書店', blocks: [[3, 1], [2, 1]], sides: ['w', 'e'], at: [12.2, -120], w: [6, 9.5], d: [7, 9.5] },                        // akari · Akari Avenue north
    { kind: 'gym', name: 'Kagura Boxing Gym', jp: '神楽ボクシングジム', blocks: [[5, 1], [5, 2], [5, 0]], sides: ['w'], at: [173.7, -120], w: [7, 11], d: [8, 11], hCap: 4.2, fMin: 0.8 }, // beni · Kagura Street
    { kind: 'karaoke', name: 'Karaoke Utage', jp: 'カラオケ 宴', blocks: [[5, 0], [4, 0]], sides: ['s'], at: [210, -167.7], w: [6, 9.5], d: [7, 9.5] },                          // beni · Kitamachi Street east
    { kind: 'sushi', name: 'Kaiten Sushi Uzushio', jp: '回転寿司 うずしお', blocks: [[4, 3], [5, 3]], sides: ['n'], at: [130, 12.2], w: [5, 8], d: [10, 13.5] },                 // shiomi · Chuo Avenue east
    { kind: 'electronics', name: 'Denkiya Raijin', jp: '電器屋 ライジン', blocks: [[3, 4], [2, 4]], sides: ['w', 'e'], at: [12.2, 125], w: [10, 15], d: [7, 10] },             // shiomi · Akari Avenue south
  ];
}
// Points a new room door must keep 12 m from (ARCH3): POIs, activity start points (activities.js START_POINTS: trial
// starts, drift zone centres, speed cameras, pursuit, demae — copied here, world modules never import game modules).
const ACT_PTS = [[0, 45], [250, 40], [90, -35], [-215, 160], [0, 160], [0, -160], [250, 250], [-130, -9.9], [9.9, -205], [-110, 150.1],
  [255.3, -80], [60, 255.4], [-255.3, -100], [5.5, -27], [141, -84.8]];
function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz, t = L2 > 0 ? clamp(((px - ax) * vx + (pz - az) * vz) / L2, 0, 1) : 0;
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}
/** True when a door at (x, z) keeps 12 m from other planned doors, POIs, activity starts and parking-lot mouths. */
function doorClear(x, z) {
  const M = 12;
  for (const list of PLAN.values()) for (const e of list) if (e.dx !== undefined && Math.hypot(x - e.dx, z - e.dz) < M) return false;
  for (const k in POI) { const p = POI[k]; if (p && Math.hypot(x - p.x, z - p.z) < M) return false; }
  for (const [ax, az] of ACT_PTS) if (Math.hypot(x - ax, z - az) < M) return false;
  for (const L of PARKING) {
    const d = L.side === 'n' ? segDist(x, z, L.x0, L.z0, L.x1, L.z0) : L.side === 's' ? segDist(x, z, L.x0, L.z1, L.x1, L.z1)
      : L.side === 'w' ? segDist(x, z, L.x0, L.z0, L.x0, L.z1) : segDist(x, z, L.x1, L.z0, L.x1, L.z1);
    if (d < M) return false;
  }
  return true;
}
function bestCand(q, list, used, allowUsed = false) {
  let best = null;
  for (const { b, s } of list) {
    if (!allowUsed && used.has(b.id + ':' + s.k)) continue;
    if (s.interior || s.type === 'house' || s.type === 'apt' || !s._gc) continue;
    if (s.gH - CURB - 0.5 < 2.7) continue;
    const t0 = s.tiers[0], want = q.sideOf ? q.sideOf(b.j) : q.sides;
    for (const sd of SIDES) {
      if (s.sides[sd] !== 'street' || (want && !want.includes(sd))) continue;
      const n = s._gc[sd]; if (!n) continue;
      const f = wallFrame(t0, sd), cw = f.w / n;
      const deep = (sd === 'n' || sd === 's' ? t0.z1 - t0.z0 : t0.x1 - t0.x0) - 0.6;
      const D = Math.min(q.d[1], deep); if (D < q.d[0]) continue;
      for (let k0 = 0; k0 < n; k0++) for (let k1 = k0; k1 < n; k1++) {
        const Wr = (k1 - k0 + 1) * cw - 0.6;
        if (Wr < q.w[0]) continue;
        if (Wr > q.w[1]) break;
        const sm = -f.w / 2 + (k0 + k1 + 1) * cw / 2, dx = f.cx + f.tx * sm, dz = f.cz + f.tz * sm;
        let dist = Math.hypot(dx - q.at[0], dz - q.at[1]);
        if (q.alt) dist = Math.min(dist, Math.hypot(dx - q.alt[0], dz - q.alt[1]));
        const score = dist + Math.abs(Wr - (q.w[0] + q.w[1]) / 2) * 1.5 + (q.d[1] - D) * 1.2;
        if (best && score >= best.score) continue;
        if (q.r3) { // round 3: the 12 m rule, and a ground floor tall enough for the room + its fascia band
          if (s.gH - CURB - (q.fMin || 0.5) < 3.1 || !doorClear(dx, dz)) continue;
        }
        best = { score, b, s, e: { plot: s.k, side: sd, k0, k1, D, dx, dz } };
      }
    }
  }
  return best;
}
function planRooms() {
  PLAN.clear();
  const cache = new Map(), used = new Set();
  const specsOf = (i, j) => { const b = blockIJ(i, j); if (b.kind === 'S' || b.kind === 'P' || b.kind === 'T') return []; if (!cache.has(b.id)) cache.set(b.id, buildBlock(b, true).map(s => ({ b, s }))); return cache.get(b.id); };
  const push = (b, e) => { if (!PLAN.has(b.id)) PLAN.set(b.id, []); PLAN.get(b.id).push(e); used.add(b.id + ':' + e.plot); };
  // the tallest tower at the scramble: lobby + sky deck
  let tw = null;
  for (const [i, j] of CORE4) for (const c of specsOf(i, j)) {
    const s = c.s; if (s.type !== 'tower' || s.interior || !s._gc || s.top < 30) continue;
    const T = s.tiers[s.tiers.length - 1]; if (T.x1 - T.x0 < 10 || T.z1 - T.z0 < 10) continue;
    if (!tw || s.top > tw.s.top) tw = c;
  }
  if (tw) {
    const c = bestCand({ w: [6.5, 11], d: [7, 9], at: [SCRAMBLE.x, SCRAMBLE.z] }, [tw], used, true);
    if (c) {
      push(tw.b, { ...c.e, kind: 'lobby', name: 'Akari Tower', jp: '灯タワー', hCap: 4.2 });
      push(tw.b, { plot: tw.s.k, kind: 'skydeck', name: 'Akari Tower Sky Deck', jp: '灯タワー展望台', upper: true });
    }
  }
  for (const q of roomRequests()) {
    const list = [];
    for (const [i, j] of q.blocks) list.push(...specsOf(i, j));
    const c = bestCand(q, list, used);
    if (c) push(c.b, { ...c.e, kind: q.kind, name: q.name, jp: q.jp, style: q.style, hCap: q.hCap });
    else console.warn('[buildings] no building found for room ' + q.kind);
  }
  // round 3 (after every v2 room, so none of those moves)
  for (const q of roomRequests3()) {
    try {
      const list = [];
      for (const [i, j] of q.blocks) list.push(...specsOf(i, j));
      const c = bestCand({ ...q, r3: true }, list, used);
      if (c) push(c.b, { ...c.e, kind: q.kind, name: q.name, jp: q.jp, style: q.style, hCap: q.hCap, fMin: q.fMin, r3: true });
      else console.warn('[buildings] no building found for room ' + q.kind);
    } catch (e) { console.error('[buildings] round-3 room ' + q.kind, e); }
  }
}
/** Hollow a planned room out of building spec s (called right after the building's collider is registered). */
function openRoom(s, q, b) {
  if (q.upper) return openSkydeck(s, q, b);
  const t0 = s.tiers[0], f = wallFrame(t0, q.side), n = s._gc[q.side], cw = f.w / n;
  const sa = -f.w / 2 + q.k0 * cw, sb = -f.w / 2 + (q.k1 + 1) * cw, sm = (sa + sb) / 2, Hs = (sb - sa) / 2, Hw = Hs - 0.3;
  const ox = f.cx + f.tx * sm, oz = f.cz + f.tz * sm, fx = -f.nx, fz = -f.nz, rx = f.tx, rz = f.tz;
  const P = (u, v) => [ox + rx * u + fx * v, oz + rz * u + fz * v];
  const v0 = 0.3, v1 = 0.3 + q.D;
  const [ax, az] = P(-Hw, v0), [bx, bz] = P(Hw, v1);
  const h = Math.min(q.hCap || 3.3, s.gH - CURB - (q.fMin || 0.5));
  carveBox(ax, az, bx, bz);
  const [dx0, dz0] = P(-DOOR_W / 2, -0.05), [dx1, dz1] = P(DOOR_W / 2, v0 + 0.05);
  carveBox(dx0, dz0, dx1, dz1);
  addBox(dx0, dz0, dx1, dz1, 0.35, 'doorsill'); // 0.35 m: stops every vehicle (minH 0.3), never a person (minH 0.4)
  const room = addRoom({ kind: q.kind, name: q.name, jp: q.jp, x0: ax, z0: az, x1: bx, z1: bz, y: CURB, h, side: q.side,
    door: { x: ox, z: oz, nx: f.nx, nz: f.nz, w: DOOR_W }, block: b.id,
    shell: { Hs, Hw, v0, v1, D: q.D, yTop: s.gH, style: q.style || q.kind, ox, oz, fx, fz, rx, rz } });
  ROOM_FACADE.push({ fidx: s._fidx ? s._fidx[q.side] : undefined, sa, sb, f });
  if (q.kind === 'lobby') TOWER.lobby = room;
}
function openSkydeck(s, q, b) {
  const T = s.tiers[s.tiers.length - 1], yb = T.top - s.fh, y = yb + 0.25, ceil = T.top - 0.4;
  const W = T.x1 - T.x0, Dp = T.z1 - T.z0, cx = (T.x0 + T.x1) / 2, cz = (T.z0 + T.z1) / 2;
  const hx = clamp(W * 0.16, 1.6, 2.6), hz = clamp(Dp * 0.16, 1.6, 2.6);
  const core = { x0: cx - hx, x1: cx + hx, z0: cz - hz, z1: cz + hz };
  const ddx = SCRAMBLE.x - cx, ddz = SCRAMBLE.z - cz;
  let fx = 0, fz = 0;
  if (Math.abs(ddx) > Math.abs(ddz)) fx = Math.sign(ddx) || 1; else fz = Math.sign(ddz) || 1;
  const ox = cx + fx * hx, oz = cz + fz * hz;
  TOWER.sky = addRoom({ kind: 'skydeck', name: q.name, jp: q.jp, x0: T.x0 + 0.3, z0: T.z0 + 0.3, x1: T.x1 - 0.3, z1: T.z1 - 0.3,
    y, h: ceil - y, side: null, door: null, block: b.id, solids: [core],
    shell: { upper: true, T: { x0: T.x0, z0: T.z0, x1: T.x1, z1: T.z1 }, yb, yt: T.top, core, ox, oz, fx, fz, rx: -fz, rz: fx } });
}
/** Lift spots between lobby and sky deck; shorten facade entries so signs.js leaves the real shop fronts alone. */
function finalizeRooms() {
  const L = TOWER.lobby, K = TOWER.sky;
  if (L && K) {
    const pl = (r, u, v) => [r.shell.ox + r.shell.rx * u + r.shell.fx * v, r.shell.oz + r.shell.rz * u + r.shell.fz * v];
    const yIn = r => Math.atan2(r.shell.fx, r.shell.fz);
    const [lx, lz] = pl(L, 0, L.shell.v1 - 0.9), [lax, laz] = pl(L, 0, L.shell.v1 - 1.8);
    const [kx, kz] = pl(K, 0, 0.9), [kax, kaz] = pl(K, 0, 1.7);
    addSpot({ kind: 'lift', room: L.id, x: lx, z: lz, y: L.y, yaw: yIn(L), r: 1.4, label: 'Lift to the Sky Deck', jp: '展望台行きエレベーター',
      data: { to: K.id, x: kax, z: kaz, y: K.y, yaw: yIn(K) } });
    addSpot({ kind: 'lift', room: K.id, x: kx, z: kz, y: K.y, yaw: yIn(K) + Math.PI, r: 1.4, label: 'Lift down to the lobby', jp: '1階行きエレベーター',
      data: { to: L.id, x: lax, z: laz, y: L.y, yaw: yIn(L) + Math.PI } });
  }
  for (const { fidx, sa, sb, f } of ROOM_FACADE) {
    const e = FACADES[fidx]; if (!e) continue;
    const segs = [[-f.w / 2, sa], [sb, f.w / 2]].filter(([a, c]) => c - a > 0.05).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
    const put = (o, [a, c]) => { const m = (a + c) / 2; o.x = f.cx + f.tx * m; o.z = f.cz + f.tz * m; o.w = c - a; return o; };
    if (!segs.length) { e.w = 0; continue; }
    put(e, segs[0]);
    if (segs[1] && segs[1][1] - segs[1][0] >= 1.6) FACADES.push(put({ ...e, roofFrame: null }, segs[1]));
  }
}
/** Debug: the room plan [[blockId, [{plot, kind, side, k0, k1, D}]]]. */
export function roomPlan() { return [...PLAN]; }

// ───────────────────────── module API ─────────────────────────
let shopCanvases = null;
/** Debug: mean emissive (0..1, alpha-weighted) per shop-atlas cell — used to keep the night glow level steady. */
/** Debug: [albedo, emissive] canvases of the shop atlas. */
export function shopAtlasCanvases() { return shopCanvases; }
export function shopEmissiveStats() {
  if (!shopCanvases) return null;
  const c = shopCanvases[1], x = c.getContext('2d'), out = [];
  for (let i = 0; i < 16; i++) {
    const d = x.getImageData((i % 4) * S, (i >> 2) * S, S, S).data;
    let t = 0; for (let k = 0; k < d.length; k += 16) t += (d[k] + d[k + 1] + d[k + 2]) * d[k + 3];
    out.push(+(t / (d.length / 16) / 765 / 255 * SHB[i]).toFixed(3));
  }
  return out;
}
export function init() {
  FACADES.length = 0; BUILDINGS.length = 0; TOWER.lobby = TOWER.sky = null; ROOM_FACADE.length = 0;
  S = G.quality && G.quality.level === 'low' ? 256 : 512;
  LOW = !!(G.quality && G.quality.level === 'low');
  BCN.p.length = BCN.ph.length = BCN.i.length = 0; BCN.v = 0;
  ROOFS.heli.length = ROOFS.gardens.length = ROOFS.solar.length = 0; ROOFS.signs = 0; ROOFS.crowns.screen = ROOFS.crowns.pent = ROOFS.crowns.plain = 0;
  SGN.p.length = SGN.n.length = SGN.u.length = SGN.i.length = 0; SGN.v = 0;
  const [tA, tAE, tS, tSE] = buildAtlases();
  facadeMat = makeFacadeMat(tA, tAE, tS, tSE);
  detailMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 });
  glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
  glowMat.color.setScalar(3);
  try { planRooms(); } catch (e) { console.error('[buildings] room plan', e); PLAN.clear(); }
  for (const b of BLOCKS) {
    if (b.kind === 'S' || b.kind === 'P' || b.kind === 'T') continue;
    try { buildBlock(b); } catch (e) { console.error('[buildings] block ' + b.id, e); }
  }
  try { finalizeRooms(); } catch (e) { console.error('[buildings] rooms', e); }
  try {
    ROOFS.beacons = BCN.v / 20;
    beaconMesh = makeBeaconMesh(); if (beaconMesh) G.scene.add(beaconMesh);
    signMesh = makeSignMesh(); if (signMesh) { signMesh.receiveShadow = true; G.scene.add(signMesh); }
  } catch (e) { console.error('[buildings] beacons / roof signs', e); }
  update(0);
}

export function update(dt) {
  const n = G.env ? G.env.night : 1;
  U.uWin.value = n * 0.75;
  U.uShop.value = 0.2 + n * 0.58;
  U.uTime.value = G.time;
  U.uWet.value = G.env ? G.env.wet || 0 : 0;
  if (glowMat) glowMat.color.setScalar(0.4 + n * 3.2);
  UB.uBT.value = G.time; UB.uBK.value = 0.2 + n * 2.8;
  if (signMat) signMat.emissiveIntensity = 0.04 + n * 0.95;
}
