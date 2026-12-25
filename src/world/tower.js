// tower.js — the Tokyo Tower 東京タワー (round 3, docs/ARCH3.md "Tokyo Tower"): lattice exterior, base building, plaza,
// its three custom rooms (lobby, main deck at 150 m, top deck at 250 m) with their SHELLS, and the two lift pairs.
//
// PROGRESS NOTES (round 3)
//   done: lattice (curved legs as 4-chord lattice columns, belt truss, X-braced faces that get finer toward the top, plan
//         bracing, lift shaft + stair frame, antenna mast), paint bands, night floodlight shader with a slow twinkle,
//         beacons, deck boxes, base building (open north entrance, canopy, signs, ticket board, floor guide), plaza paving
//         with the name inlay, footings + collision, three custom rooms with shells, lift spots (prices on the way up).
//   not started: moving lift cars in the shaft (left out to stay at 8 draw calls).
//   round 3.1 (pfs, frame cost): the frame leaves the wet-mirror pass while the camera is > 180 m from the footprint (the
//         mirror's 110 m far plane clipped it there anyway). No far LOD: the low frame thins the floodlit lattice visibly.
//   note: main.js's INIT_ORDER has no 'tower', so landmarks.init() calls tower.init() at its end (init is idempotent; update()
//         also starts it if nothing did). Lift spots: tower-lift-up, tower-lift-deck-down, tower-lift-deck-up, tower-lift-top-down.
//         room.data: lobby {custom, lifts, ceiling}; deck {custom, core, lookDown[], rail, glassLean}; top {custom, core, rail, glassLean}.
//         The corner columns of the frame pass through both decks (they are in room.solids). Test hook: _debug().
//
// Draw calls: frame, base, paving (GROUND layer), glass, 3 room shells, beacons = 8. Everything is in world coordinates.
// Room ids: towerlobby-1, towerdeck-1, towertop-1 (kinds towerlobby / towerdeck / towertop, data.custom = true).
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { rng, clamp, lerp, JP_FONT, JP_SERIF } from '../core/util.js';
import { CURB, TOWER_SITE, addBox, addRoom, carveBox, addSpot } from './layout.js';

/** The tower. lobby / deck / top are the room objects (set in init). */
export const TOWER = { x: TOWER_SITE.cx, z: TOWER_SITE.cz, h: 333, lobby: null, deck: null, top: null, deckY: 150, topY: 250 };

const CX = TOWER_SITE.cx, CZ = TOWER_SITE.cz;
const H = 333, DECK_Y = 150, TOP_Y = 250;
const DECK_LO = 145.8, DECK_HI = 154.6, TOP_LO = 247.2, TOP_HI = 254.0, LAT_TOP = 296;
const DECK_IN = 10.5, TOP_IN = 5.5;     // inner half-size of the room floors
const CORE_D = 3.0, CORE_T = 1.6;        // core half-size on the main deck / top deck
const LOB = { x0: CX - 11, x1: CX + 11, z0: CZ - 11.6, z1: CZ - 3.0, h: 4.2 };
const BASE = { x0: CX - 15, x1: CX + 15, z0: CZ - 12, z1: CZ + 13, top: 10.2 };
const FOOT = 26;                         // footing centres at (±26, ±26)

// outer corner half-width of the lattice at height y, and the width of each corner column
function wAt(y) {
  if (y <= TOP_HI) return -0.08 + 26.08 * Math.exp(-y / 128);
  const a = -0.08 + 26.08 * Math.exp(-TOP_HI / 128);
  return lerp(a, 1.3, clamp((y - TOP_HI) / (LAT_TOP - TOP_HI), 0, 1));
}
function sAt(y) { return y <= TOP_HI ? 4.6 * Math.exp(-y / 120) + 0.5 : 0; }

// ───────────────────────── colours ─────────────────────────
const C = hex => new THREE.Color(hex);
const ORANGE = C(0xe0501c), WHITE = C(0xeeeee8), DECKW = C(0xd9dbd8), STEEL = C(0x3b4046), DARK = C(0x23272c),
  CONC = C(0xa09d96), PAVE_C = C(0xffffff), GREYF = C(0xc8c8c4), LAMP = C(0xfff1d8);
// white bands (everything else is international orange); boundaries are snapped to panel levels
const WHITE_BANDS = [[52, 62], [94, 106], [126, 138], [168, 180], [200, 212], [230, 242], [262, 270], [280, 288], [300, 307], [314, 320], [326, 333]];
let bandEdges = WHITE_BANDS;
function paint(y) { for (const [a, b] of bandEdges) if (y >= a && y < b) return WHITE; return ORANGE; }

// ───────────────────────── geometry builder ─────────────────────────
class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.g = []; this.ix = []; this.vc = 0; }
  v(x, y, z, nx, ny, nz, u, w, col, g) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, w); this.c.push(col.r, col.g, col.b); this.g.push(g);
    return this.vc++;
  }
  /** quad a b c d (any winding: it faces n). r = uv rect [u0 v0 u1 v1] mapped a→(u0,v0) b→(u1,v0) c→(u1,v1) d→(u0,v1). */
  quad(a, b, c, d, n, r, col, g) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    let nx = n ? n[0] : cx, ny = n ? n[1] : cy, nz = n ? n[2] : cz;
    if (!n) { const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; }
    const i = this.vc;
    this.v(a[0], a[1], a[2], nx, ny, nz, r[0], r[1], col, g); this.v(b[0], b[1], b[2], nx, ny, nz, r[2], r[1], col, g);
    this.v(c[0], c[1], c[2], nx, ny, nz, r[2], r[3], col, g); this.v(d[0], d[1], d[2], nx, ny, nz, r[0], r[3], col, g);
    if (cx * nx + cy * ny + cz * nz >= 0) this.ix.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else this.ix.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  /** square-section member from A to B (t = side). No end caps. */
  beam(A, B, t, col, g) {
    const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], L = Math.hypot(dx, dy, dz); if (L < 1e-4) return;
    const wx = dx / L, wy = dy / L, wz = dz / L;
    let ux, uy, uz;
    if (Math.abs(wy) < 0.95) { ux = wz; uy = 0; uz = -wx; } else { ux = 0; uy = -wz; uz = wy; }
    let l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
    const vx = wy * uz - wz * uy, vy = wz * ux - wx * uz, vz = wx * uy - wy * ux, h = t / 2;
    const N = [[ux, uy, uz], [vx, vy, vz], [-ux, -uy, -uz], [-vx, -vy, -vz]];
    const r = UV.WHITE;
    for (let k = 0; k < 4; k++) {
      const n0 = N[(k + 3) & 3], n1 = N[k], n2 = N[(k + 1) & 3];
      const ox0 = (n0[0] + n1[0]) * h, oy0 = (n0[1] + n1[1]) * h, oz0 = (n0[2] + n1[2]) * h;
      const ox1 = (n1[0] + n2[0]) * h, oy1 = (n1[1] + n2[1]) * h, oz1 = (n1[2] + n2[2]) * h;
      this.quad([A[0] + ox0, A[1] + oy0, A[2] + oz0], [A[0] + ox1, A[1] + oy1, A[2] + oz1],
        [B[0] + ox1, B[1] + oy1, B[2] + oz1], [B[0] + ox0, B[1] + oy0, B[2] + oz0], n1, r, col, g);
    }
  }
  /** axis-aligned box; r = uv rect for every face (or {top, side, bottom}); skip = string of faces to leave out ('t','b','n','s','e','w'). */
  box(x0, y0, z0, x1, y1, z1, r, col, g, skip = '') {
    const R = Array.isArray(r) ? { t: r, s: r, b: r } : r;
    if (!skip.includes('t')) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], R.t, col, g);
    if (!skip.includes('b')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, -1, 0], R.b || R.s, col, g);
    if (!skip.includes('n')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], R.s, col, g);
    if (!skip.includes('s')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], R.s, col, g);
    if (!skip.includes('w')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], R.s, col, g);
    if (!skip.includes('e')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], R.s, col, g);
  }
  /** vertical wall from (xa,za) to (xb,zb), facing n, uv rect stretched over it. */
  wall(xa, za, xb, zb, y0, y1, n, r, col, g) { this.quad([xa, y0, za], [xb, y0, zb], [xb, y1, zb], [xa, y1, za], n, r, col, g); }
  /** horizontal rectangle tiled with uv rect r every `t` metres (world-aligned), facing up (dir 1) or down (-1). */
  hgrid(x0, z0, x1, z1, y, t, r, col, g, dir = 1) {
    const n = [0, dir, 0];
    for (let i = Math.floor(x0 / t); i * t < x1 - 1e-6; i++) for (let k = Math.floor(z0 / t); k * t < z1 - 1e-6; k++) {
      const a = Math.max(x0, i * t), b = Math.min(x1, (i + 1) * t), c = Math.max(z0, k * t), d = Math.min(z1, (k + 1) * t);
      if (b - a < 1e-4 || d - c < 1e-4) continue;
      const fu0 = (a - i * t) / t, fu1 = (b - i * t) / t, fv0 = (c - k * t) / t, fv1 = (d - k * t) / t;
      const uu = q => r[0] + (r[2] - r[0]) * q, vv = q => r[3] - (r[3] - r[1]) * q;
      this.quad([a, y, c], [b, y, c], [b, y, d], [a, y, d], n, [uu(fu0), vv(fv0), uu(fu1), vv(fv1)], col, g);
    }
  }
  /** vertical wall tiled every tu metres along it and tv metres up. */
  vgrid(xa, za, xb, zb, y0, y1, tu, tv, n, r, col, g) {
    const L = Math.hypot(xb - xa, zb - za), dx = (xb - xa) / L, dz = (zb - za) / L;
    for (let s = 0; s < L - 1e-4; s += tu) for (let y = y0; y < y1 - 1e-4; y += tv) {
      const s1 = Math.min(L, s + tu), yy = Math.min(y1, y + tv), fu = (s1 - s) / tu, fv = (yy - y) / tv;
      this.quad([xa + dx * s, y, za + dz * s], [xa + dx * s1, y, za + dz * s1], [xa + dx * s1, yy, za + dz * s1], [xa + dx * s, yy, za + dz * s], n,
        [r[0], r[1], r[0] + (r[2] - r[0]) * fu, r[1] + (r[3] - r[1]) * fv], col, g);
    }
  }
  /** cylinder side (seg sides) from y0 r0 to y1 r1 around (x, z). */
  cyl(x, z, y0, y1, r0, r1, seg, col, g) {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      this.quad([x + Math.cos(a0) * r0, y0, z + Math.sin(a0) * r0], [x + Math.cos(a1) * r0, y0, z + Math.sin(a1) * r0],
        [x + Math.cos(a1) * r1, y1, z + Math.sin(a1) * r1], [x + Math.cos(a0) * r1, y1, z + Math.sin(a0) * r1], [Math.cos(am), 0, Math.sin(am)], UV.WHITE, col, g);
    }
  }
  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.g, 1));
    geo.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.ix, 1) : new THREE.Uint16BufferAttribute(this.ix, 1));
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    return geo;
  }
}
/** rectangle minus holes → list of rects [x0, z0, x1, z1] */
function rectMinus(r, holes) {
  let out = [r];
  for (const h of holes) {
    const nx = [];
    for (const q of out) {
      if (h[0] >= q[2] || h[2] <= q[0] || h[1] >= q[3] || h[3] <= q[1]) { nx.push(q); continue; }
      if (h[0] > q[0]) nx.push([q[0], q[1], h[0], q[3]]);
      if (h[2] < q[2]) nx.push([h[2], q[1], q[2], q[3]]);
      const a = Math.max(q[0], h[0]), b = Math.min(q[2], h[2]);
      if (h[1] > q[1]) nx.push([a, q[1], b, h[1]]);
      if (h[3] < q[3]) nx.push([a, h[3], b, q[3]]);
    }
    out = nx;
  }
  return out;
}

// ───────────────────────── atlas ─────────────────────────
const AW = 2048, AH = 2048;
const REG = {
  WHITE: [8, 8, 48, 48], PAVE: [64, 0, 256, 256], FLOOR: [320, 0, 256, 256], LOBBYF: [576, 0, 256, 256], CEIL: [832, 0, 256, 256],
  CONC: [1088, 0, 256, 256], PANEL: [1344, 0, 256, 256], WOOD: [1600, 0, 256, 256], LIFT: [1856, 0, 192, 384],
  WIN: [0, 256, 1024, 128], FAC: [0, 384, 1024, 256], SIGNJP: [0, 640, 1024, 256], SIGNEN: [0, 896, 1024, 128],
  TICK: [1024, 384, 384, 576], GUIDE: [1408, 384, 384, 576], NAME: [0, 1024, 2048, 384], LOOK: [0, 1536, 512, 128],
  LIFTL: [512, 1536, 512, 128], LIFTL2: [1024, 1536, 512, 128], DECKN: [1536, 1536, 512, 128], GLASSF: [1088, 256, 256, 128],
};
const UV = {};
for (const k in REG) { const [x, y, w, h] = REG[k], p = k === 'WHITE' ? 16 : 2; UV[k] = [(x + p) / AW, 1 - (y + h - p) / AH, (x + w - p) / AW, 1 - (y + p) / AH]; }
/** sub-rect of a region in 0..1 fractions (fu0, fv0 from the bottom-left) */
const sub = (k, a, b, c, d) => { const r = UV[k]; return [lerp(r[0], r[2], a), lerp(r[1], r[3], b), lerp(r[0], r[2], c), lerp(r[1], r[3], d)]; };

function paintAtlas(low) {
  const cv = document.createElement('canvas'), k = low ? 0.5 : 1;
  cv.width = AW * k; cv.height = AH * k;
  const c = cv.getContext('2d'); c.scale(k, k);
  const r = rng(3330);
  const fill = (col, x, y, w, h) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  const speck = (x, y, w, h, n, cols, s = 1.5) => { for (let i = 0; i < n; i++) { c.fillStyle = cols[(r() * cols.length) | 0]; c.fillRect(x + r() * w, y + r() * h, s * (0.5 + r()), s * (0.5 + r())); } };
  const text = (s, x, y, size, col, font = JP_FONT, align = 'center', weight = 'bold') => { c.font = `${weight} ${size}px ${font}`; c.fillStyle = col; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y); };
  fill('#ffffff', 0, 0, 64, 64);
  { // PAVE: 2.4 m tile, 4×4 granite setts with joints
    const [x, y] = REG.PAVE; fill('#8f8b84', x, y, 256, 256);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const t = 0.82 + r() * 0.18, g = (v) => Math.round(v * t);
      fill(`rgb(${g(186)},${g(181)},${g(172)})`, x + i * 64 + 2, y + j * 64 + 2, 60, 60);
      speck(x + i * 64 + 2, y + j * 64 + 2, 60, 60, 90, ['#9d988f', '#cfcac0', '#7e7a74', '#b2ada4']);
    }
    c.fillStyle = 'rgba(40,36,30,0.10)'; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(x + r() * 256, y + r() * 256, 10 + r() * 30, 0, 7); c.fill(); }
  }
  { // FLOOR (decks): light polished stone 1.2 m with a fine joint and soft veins
    const [x, y] = REG.FLOOR; fill('#d6d3cc', x, y, 256, 256);
    c.strokeStyle = 'rgba(150,145,138,0.35)'; c.lineWidth = 1.2;
    for (let i = 0; i < 7; i++) { c.beginPath(); let px = x + r() * 256, py = y; c.moveTo(px, py); for (let s = 0; s < 8; s++) { px += (r() - 0.5) * 50; py += 32; c.lineTo(px, py); } c.stroke(); }
    speck(x, y, 256, 256, 400, ['#c9c5bd', '#e4e1da'], 1.2);
    fill('#9a958d', x, y, 256, 3); fill('#9a958d', x, y, 3, 256);
  }
  { // LOBBYF: dark granite 1.2 m, polished
    const [x, y] = REG.LOBBYF; fill('#3a3836', x, y, 256, 256);
    speck(x, y, 256, 256, 900, ['#4d4a47', '#2c2a28', '#5a5550', '#706a62'], 1.6);
    const gr = c.createLinearGradient(x, y, x + 256, y + 256); gr.addColorStop(0, 'rgba(255,255,255,0.07)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(255,255,255,0.05)');
    c.fillStyle = gr; c.fillRect(x, y, 256, 256);
    fill('#1c1b1a', x, y, 256, 3); fill('#1c1b1a', x, y, 3, 256);
  }
  { // CEIL: 1.2 m white panel with a round downlight
    const [x, y] = REG.CEIL; fill('#cfd0cc', x, y, 256, 256);
    fill('#a9aaa6', x, y, 256, 4); fill('#a9aaa6', x, y, 4, 256);
    const g = c.createRadialGradient(x + 128, y + 128, 4, x + 128, y + 128, 46);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, '#fff6e2'); g.addColorStop(0.55, '#9a9890'); g.addColorStop(1, 'rgba(207,208,204,0)');
    c.fillStyle = g; c.beginPath(); c.arc(x + 128, y + 128, 46, 0, 7); c.fill();
  }
  { // CONC
    const [x, y] = REG.CONC; fill('#9c9992', x, y, 256, 256); speck(x, y, 256, 256, 1200, ['#8d8a83', '#aaa69e', '#86837c'], 2);
    fill('#7d7a73', x, y + 126, 256, 2); fill('#7d7a73', x + 126, y, 2, 256);
  }
  { // PANEL: white metal cladding with seams + rivets
    const [x, y] = REG.PANEL; fill('#e3e4e0', x, y, 256, 256);
    for (let i = 0; i < 2; i++) { fill('#b5b7b4', x, y + i * 128, 256, 3); fill('#b5b7b4', x + i * 128, y, 3, 256); }
    c.fillStyle = '#c9cbc8'; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { c.beginPath(); c.arc(x + 12 + i * 64, y + 12 + j * 64, 2, 0, 7); c.fill(); }
  }
  { // WOOD: warm vertical slats (core walls)
    const [x, y] = REG.WOOD; fill('#6b4a30', x, y, 256, 256);
    for (let i = 0; i < 16; i++) { const t = 0.85 + r() * 0.3; fill(`rgb(${Math.round(150 * t)},${Math.round(108 * t)},${Math.round(70 * t)})`, x + i * 16 + 2, y, 12, 256); }
    c.strokeStyle = 'rgba(70,45,25,0.25)'; for (let i = 0; i < 40; i++) { const px = x + r() * 256; c.beginPath(); c.moveTo(px, y); c.lineTo(px + (r() - 0.5) * 6, y + 256); c.stroke(); }
  }
  { // LIFT: steel frame + two brushed leaves + floor indicator
    const [x, y, w, h] = REG.LIFT; fill('#545a60', x, y, w, h);
    const g = c.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, '#8d949b'); g.addColorStop(0.5, '#c4cacf'); g.addColorStop(1, '#868d94');
    c.fillStyle = g; c.fillRect(x + 14, y + 40, w - 28, h - 40);
    c.strokeStyle = 'rgba(255,255,255,0.12)'; for (let i = 0; i < 60; i++) { const px = x + 14 + r() * (w - 28); c.beginPath(); c.moveTo(px, y + 40); c.lineTo(px, y + h); c.stroke(); }
    fill('#2f3337', x + w / 2 - 1, y + 40, 2, h - 40);
    fill('#101215', x + w / 2 - 34, y + 8, 68, 24); text('▲ ▼', x + w / 2, y + 21, 16, '#ffb347', 'Arial');
  }
  { // WIN: 4 bays of observation-deck windows, warm lit interior
    const [x, y] = REG.WIN;
    for (let b = 0; b < 4; b++) {
      const bx = x + b * 256; const g = c.createLinearGradient(0, y, 0, y + 128);
      g.addColorStop(0, '#2b3442'); g.addColorStop(0.35, '#f2d7a2'); g.addColorStop(0.75, '#d9b47c'); g.addColorStop(1, '#3a3026');
      c.fillStyle = g; c.fillRect(bx, y, 256, 128);
      for (let i = 0; i < 3; i++) { fill('rgba(30,24,20,0.55)', bx + 30 + i * 70 + r() * 20, y + 64 + r() * 10, 10, 50); fill('rgba(30,24,20,0.55)', bx + 31 + i * 70, y + 54, 8, 10); }
      fill('#30353b', bx, y, 256, 10); fill('#30353b', bx, y + 118, 256, 10); fill('#30353b', bx, y, 10, 128); fill('#30353b', bx + 126, y, 5, 128);
    }
  }
  { // FAC: 4 bays × 1 floor of the base building (shops + offices behind glass)
    const [x, y] = REG.FAC;
    for (let b = 0; b < 4; b++) {
      const bx = x + b * 256; fill('#d7d7d2', bx, y, 256, 256);
      const lit = r() > 0.25, g = c.createLinearGradient(0, y + 60, 0, y + 220);
      g.addColorStop(0, lit ? '#f6e3bf' : '#3a4350'); g.addColorStop(1, lit ? '#c99c64' : '#232a33');
      c.fillStyle = g; c.fillRect(bx + 16, y + 56, 224, 168);
      if (lit) { for (let i = 0; i < 3; i++) fill('rgba(40,30,20,0.4)', bx + 30 + r() * 180, y + 150 + r() * 30, 14 + r() * 20, 50); fill('rgba(255,255,255,0.5)', bx + 16, y + 56, 224, 8); }
      fill('#596068', bx + 126, y + 56, 4, 168); fill('#596068', bx + 16, y + 136, 224, 3);
      fill('#b9bab5', bx, y + 236, 256, 20);
    }
  }
  { // SIGNJP: 東京タワー, white panel, red letters
    const [x, y, w, h] = REG.SIGNJP; fill('#f6f4ee', x, y, w, h); fill('#c8261c', x, y, w, 14); fill('#c8261c', x, y + h - 14, w, 14);
    text('東京タワー', x + w / 2, y + 112, 150, '#c8261c', JP_FONT, 'center', '900');
    text('TOKYO TOWER', x + w / 2, y + 205, 46, '#2a2d33', 'Arial', 'center', 'bold');
  }
  { // SIGNEN: canopy fascia
    const [x, y, w, h] = REG.SIGNEN; fill('#1d2026', x, y, w, h); fill('#e0501c', x, y + h - 10, w, 10);
    text('TOKYO TOWER', x + 250, y + 58, 58, '#ffffff', 'Arial', 'center', 'bold');
    text('正面入口  MAIN ENTRANCE', x + 770, y + 58, 34, '#f2c79a', JP_FONT, 'center', 'bold');
  }
  { // TICK: ticket prices
    const [x, y, w, h] = REG.TICK; fill('#14171c', x, y, w, h); fill('#e0501c', x, y, w, 70);
    text('料金案内', x + w / 2, y + 26, 34, '#ffffff'); text('TICKETS', x + w / 2, y + 56, 20, '#ffe9d6', 'Arial');
    const rows = [['メインデッキ', 'Main Deck 150 m', '¥1,200'], ['トップデッキ', 'Top Deck 250 m', '+¥800'], ['', 'buy at the lift', '']];
    rows.forEach(([jp, en, p], i) => {
      const yy = y + 130 + i * 120;
      text(jp, x + 24, yy, 32, '#ffffff', JP_FONT, 'left'); text(en, x + 24, yy + 38, 20, '#9aa4b0', 'Arial', 'left', 'normal');
      text(p, x + w - 24, yy + 14, 40, '#ffb347', 'Arial', 'right'); fill('#2c323a', x + 20, yy + 64, w - 40, 2);
    });
    text('営業時間 9:00–23:00', x + w / 2, y + h - 90, 26, '#d9dee4'); text('OPEN 9:00–23:00', x + w / 2, y + h - 52, 20, '#9aa4b0', 'Arial');
  }
  { // GUIDE: floor guide
    const [x, y, w, h] = REG.GUIDE; fill('#14171c', x, y, w, h); fill('#e0501c', x, y, w, 70);
    text('フロアガイド', x + w / 2, y + 26, 32, '#ffffff'); text('FLOOR GUIDE', x + w / 2, y + 56, 20, '#ffe9d6', 'Arial');
    // little tower pictogram on the left
    c.strokeStyle = '#e0501c'; c.lineWidth = 4; c.beginPath(); c.moveTo(x + 40, y + h - 40); c.quadraticCurveTo(x + 66, y + 260, x + 72, y + 100); c.lineTo(x + 76, y + 100); c.quadraticCurveTo(x + 82, y + 260, x + 108, y + h - 40); c.stroke();
    fill('#ffffff', x + 60, y + 180, 28, 12); fill('#ffffff', x + 66, y + 118, 16, 8);
    const rows = [['250m', 'トップデッキ', 'Top Deck', 118], ['150m', 'メインデッキ', 'Main Deck · souvenirs', 186], ['1F', 'ロビー・チケット', 'Lobby · tickets · lifts', h - 70]];
    rows.forEach(([f, jp, en, yy]) => {
      text(f, x + 140, y + yy, 30, '#ffb347', 'Arial', 'left'); text(jp, x + 220, y + yy - 12, 26, '#ffffff', JP_FONT, 'left');
      text(en, x + 220, y + yy + 18, 17, '#9aa4b0', 'Arial', 'left', 'normal');
    });
  }
  { // NAME: the name set in the paving (light granite letters, brass rules, dark granite field)
    const [x, y, w, h] = REG.NAME; fill('#4a4743', x, y, w, h); speck(x, y, w, h, 6000, ['#5a5651', '#3c3a37', '#67625b'], 2);
    fill('#b8925a', x + 20, y + 20, w - 40, 6); fill('#b8925a', x + 20, y + h - 26, w - 40, 6);
    text('東京タワー', x + 560, y + h / 2 + 4, 230, '#d9d4c8', JP_SERIF, 'center', 'bold');
    text('TOKYO TOWER', x + 1450, y + h / 2 - 30, 150, '#d9d4c8', 'Georgia, serif', 'center', 'bold');
    text('333 m · 1958', x + 1450, y + h / 2 + 100, 60, '#b8925a', 'Georgia, serif', 'center', 'normal');
  }
  { // LOOK: look-down window floor sign
    const [x, y, w, h] = REG.LOOK; fill('#1b1e22', x, y, w, h); fill('#ffb347', x, y, 8, h);
    text('ルックダウンウィンドウ', x + 262, y + 44, 34, '#ffffff'); text('LOOK DOWN WINDOW · 150 m below', x + 262, y + 92, 22, '#ffb347', 'Arial');
  }
  { // LIFTL: lift label (up), LIFTL2 (down), DECKN deck name for the core wall
    for (const [key, jp, en] of [['LIFTL', 'エレベーター ▲', 'LIFT · UP'], ['LIFTL2', 'エレベーター ▼', 'LIFT · DOWN'], ['DECKN', 'メインデッキ 150m', 'MAIN DECK']]) {
      const [x, y, w, h] = REG[key]; fill('#202429', x, y, w, h); fill('#e0501c', x, y + h - 8, w, 8);
      text(jp, x + w / 2, y + 44, 38, '#ffffff'); text(en, x + w / 2, y + 92, 24, '#f2c79a', 'Arial');
    }
  }
  { // GLASSF: steel rim for the glass floor panels (light ring)
    const [x, y, w, h] = REG.GLASSF; fill('#8a9096', x, y, w, h); fill('#ffe2b0', x + 8, y + 8, w - 16, h - 16); fill('#8a9096', x + 14, y + 14, w - 28, h - 28);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// ───────────────────────── materials ─────────────────────────
let atlas = null, frameMat = null, roomMat = null, glassMat = null, beaconMat = null;
const FU = { uT: { value: 0 }, uK: { value: 1 }, uMixW: { value: 0.32 }, uTw: { value: 0.07 }, uFogMul: { value: 0.3 }, uEmis: { value: new THREE.Color(1.0, 0.66, 0.36) } };
const RU = { uT: FU.uT, uK: { value: 0.9 }, uMixW: { value: 0.0 }, uTw: { value: 0 }, uFogMul: { value: 1 }, uEmis: { value: new THREE.Color(1.0, 0.95, 0.86) } };
function towerMaterial(U, opts) {
  const m = new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: opts.roughness, metalness: opts.metalness });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying float vWY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow; vWY = position.y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uT, uK, uMixW, uTw, uFogMul; uniform vec3 uEmis;\nvarying float vGlow;\nvarying float vWY;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    vec3 vc = vec3(1.0);
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    vc = vColor.rgb;
#endif
    float tw = 1.0 + uTw * sin(uT * 0.55 - vWY * 0.045);
    totalEmissiveRadiance += uEmis * mix(vc, vec3(1.0), uMixW) * sampledDiffuseColor.rgb * vGlow * uK * tw;
  }`)
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
#ifdef FOG_EXP2
  float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth * uFogMul );
#else
  float fogFactor = smoothstep( fogNear, fogFar, vFogDepth ) * uFogMul;
#endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`);
  };
  m.customProgramCacheKey = () => 'yako-tower';
  return m;
}
function makeBeaconMat() {
  return new THREE.ShaderMaterial({
    uniforms: { uT: FU.uT, uPx: { value: 1 }, uNight: { value: 1 } },
    vertexShader: /* glsl */`attribute float aPh; attribute float aKind; uniform float uT, uPx, uNight; varying vec3 vC; varying float vA; varying float vW;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; vW = aKind > 1.5 ? 1.0 : 0.0;
        float s = 0.5 + 0.5 * sin(uT * 2.4 + aPh * 6.2832);
        float blink = aKind > 1.5 ? 1.0 : (aKind > 0.5 ? 0.25 + 0.75 * smoothstep(0.35, 0.65, s) : 0.85 + 0.15 * s);
        vA = blink * mix(0.45, 1.0, uNight);
        vC = aKind > 1.5 ? vec3(1.0, 0.92, 0.8) : vec3(1.0, 0.012, 0.008); // (green 0.07 came out orange after tone mapping + sRGB)
        gl_PointSize = clamp((1400.0 + 500.0 * (1.0 - vW)) / max(-mv.z, 1.0), 5.0, 26.0) * uPx; }`,
    fragmentShader: /* glsl */`varying vec3 vC; varying float vA; varying float vW;
      void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r); a = a * a;
        // red lamps stay below the tone-mapping shoulder so they read red (at 4x they burnt to peach-white on the orange steel)
        float core = smoothstep(0.35, 0.0, r); gl_FragColor = vec4(vC * vA * mix(a * 0.42 + core * 0.5, a * 2.5 + core * 4.0, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
}

// ───────────────────────── the lattice ─────────────────────────
function floodAt(y) { return 0.62 + 0.55 * Math.exp(-y / 55) + 0.22 * Math.exp(-(((y - 150) / 14) ** 2)) + 0.18 * Math.exp(-(((y - 250) / 9) ** 2)) - 0.12 * clamp((y - 260) / 70, 0, 1); }
function levelsBetween(y0, y1, step) {
  // march with step(y) then rescale so the levels land exactly on y0 and y1
  const raw = [y0]; let y = y0;
  while (y < y1 - 0.5) { y += step(y); raw.push(Math.min(y, y1)); }
  const n = Math.max(1, Math.round((raw.length - 1) * (y1 - y0) / Math.max(1e-3, raw[raw.length - 1] - y0)));
  const k = (raw.length - 1) / n, out = [];
  for (let i = 0; i <= n; i++) { const f = i * k, a = Math.floor(f), b = Math.min(raw.length - 1, a + 1); out.push(lerp(raw[a], raw[b], f - a)); }
  out[0] = y0; out[out.length - 1] = y1;
  return out;
}

function buildFrame(F, low) {
  // face levels (above the legs) — the panels get finer toward the top
  const fstep = y => clamp(0.6 * wAt(y), 2.1, 9);
  const faceLv = [...levelsBetween(46, DECK_LO, fstep), ...levelsBetween(DECK_HI, TOP_LO, fstep).slice(0), ...levelsBetween(TOP_HI, LAT_TOP, fstep)];
  // snap the paint bands to panel levels
  const keys = [0, 12, 22, 31, 40, ...faceLv];
  const snap = v => { let b = v, bd = 1e9; for (const k of keys) { const d = Math.abs(k - v); if (d < bd) { bd = d; b = k; } } return v > LAT_TOP ? v : b; };
  bandEdges = WHITE_BANDS.map(([a, b]) => [snap(a), snap(b)]);
  const P = (sx, sz, y, ix = 0, iz = 0) => { const w = wAt(y), s = sAt(y); return [CX + sx * (w - ix * s), y, CZ + sz * (w - iz * s)]; };
  const T = (y, a, b) => lerp(a, b, clamp(y / 250, 0, 1)); // member size by height
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];

  // 1) corner columns: 4 chords + lacing on each face, from the footing to the top deck; single chord above
  const colKeys = [0, 12, 22, 31, 40, ...faceLv.filter(y => y <= TOP_HI)];
  const lace = [];
  for (let i = 0; i < colKeys.length - 1; i++) {
    const a = colKeys[i], b = colKeys[i + 1];
    const dk = (a >= DECK_LO - 0.01 && b <= DECK_HI + 0.01) || (a >= TOP_LO - 0.01 && b <= TOP_HI + 0.01) ? 'deck' : '';
    const s = sAt((a + b) / 2), n = Math.max(1, Math.round((b - a) / Math.max(low ? 2.2 : 1.3, 1.15 * s)));
    for (let k = 0; k < n; k++) lace.push([lerp(a, b, k / n), lerp(a, b, (k + 1) / n), dk]);
  }
  for (const [sx, sz] of corners) {
    for (let li = 0; li < lace.length; li++) {
      const [a, b, tag] = lace[li], ym = (a + b) / 2, col = paint(ym), g = floodAt(ym), tc = T(ym, 0.42, 0.16), tl = T(ym, 0.16, 0.07);
      const ch = [[0, 0], [1, 0], [1, 1], [0, 1]];
      const gd = tag === 'deck' ? 0.22 : 1; // inside the deck boxes the columns are lit by the room, not the floodlights
      for (const [ix, iz] of ch) F.beam(P(sx, sz, a, ix, iz), P(sx, sz, b, ix, iz), tc, col, g * gd * (ix || iz ? 0.85 : 1));
      // lacing: zig-zag on the four faces, battens every other step
      const z = li & 1;
      for (let f = 0; f < 4; f++) {
        const [ia, ja] = ch[f], [ib, jb] = ch[(f + 1) & 3];
        if (z) F.beam(P(sx, sz, a, ia, ja), P(sx, sz, b, ib, jb), tl, col, g * gd * 0.8);
        else F.beam(P(sx, sz, a, ib, jb), P(sx, sz, b, ia, ja), tl, col, g * gd * 0.8);
        if (!z && !low) F.beam(P(sx, sz, b, ia, ja), P(sx, sz, b, ib, jb), tl * 0.9, col, g * gd * 0.8);
      }
    }
    // single chord from the top deck to the antenna base
    for (let i = 0; i < faceLv.length - 1; i++) {
      const a = faceLv[i], b = faceLv[i + 1]; if (a < TOP_HI - 0.01) continue;
      F.beam(P(sx, sz, a), P(sx, sz, b), 0.34, paint((a + b) / 2), floodAt((a + b) / 2));
    }
  }
  // face plane helper: point on face f (0 N, 1 E, 2 S, 3 W) at height y and fraction t (0..1 between the inner chords)
  const faceP = (f, y, t) => {
    const w = wAt(y), s = sAt(y), e = w - s, u = -e + 2 * e * t;
    switch (f) { case 0: return [CX + u, y, CZ - w]; case 1: return [CX + w, y, CZ + u]; case 2: return [CX - u, y, CZ + w]; default: return [CX - w, y, CZ - u]; }
  };
  // 2) belt truss at 40–46 and knee braces down to the legs (the open "arches" you walk under)
  for (let f = 0; f < 4; f++) {
    const n = 8;
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      F.beam(faceP(f, 46, t0), faceP(f, 46, t1), 0.5, ORANGE, floodAt(46));
      F.beam(faceP(f, 40, t0), faceP(f, 40, t1), 0.5, ORANGE, floodAt(40));
      F.beam(k & 1 ? faceP(f, 40, t0) : faceP(f, 46, t0), k & 1 ? faceP(f, 46, t1) : faceP(f, 40, t1), 0.3, ORANGE, floodAt(43));
      F.beam(faceP(f, 40, t0), faceP(f, 46, t0), 0.26, ORANGE, floodAt(43));
    }
    // knee braces: from the belt quarter points down to the inner chords of the legs (curved look from 3 segments)
    for (const side of [0, 1]) {
      const tb = side ? 0.72 : 0.28, pts = [];
      for (let k = 0; k <= 3; k++) {
        const q = k / 3, y = lerp(40, 14, q), t = lerp(tb, side ? 1 : 0, Math.sqrt(q));
        pts.push(faceP(f, y, t));
      }
      for (let k = 0; k < 3; k++) F.beam(pts[k], pts[k + 1], 0.55, ORANGE, floodAt(30));
      for (let k = 1; k < 3; k++) F.beam(pts[k], faceP(f, lerp(40, 14, k / 3) + 4, side ? 1 : 0), 0.22, ORANGE, floodAt(28));
    }
  }
  // 3) X-braced faces (none through the deck boxes)
  for (let i = 0; i < faceLv.length - 1; i++) {
    const a = faceLv[i], b = faceLv[i + 1], ym = (a + b) / 2;
    if ((a >= DECK_LO - 0.01 && b <= DECK_HI + 0.01) || (a >= TOP_LO - 0.01 && b <= TOP_HI + 0.01)) continue;
    const w = wAt(ym), s = sAt(ym), Wd = 2 * (w - s), dy = b - a;
    const n = ym > TOP_HI ? 1 : Math.max(1, Math.min(low ? 3 : 4, Math.round(Wd / (dy * 1.15))));
    const col = paint(ym), g = floodAt(ym) * 0.95, td = T(ym, 0.3, 0.12), th = T(ym, 0.34, 0.14);
    for (let f = 0; f < 4; f++) {
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        F.beam(faceP(f, a, t0), faceP(f, b, t1), td, col, g);
        F.beam(faceP(f, a, t1), faceP(f, b, t0), td, col, g);
        if (!low && ym < DECK_LO && dy > 4.5) { // diamond sub-bracing in the big lower panels
          const tm = (t0 + t1) / 2, yh = (a + b) / 2;
          F.beam(faceP(f, yh, t0), faceP(f, yh, t1), td * 0.7, col, g * 0.9);
          F.beam(faceP(f, a, tm), faceP(f, yh, t0 + (t1 - t0) * 0.25), td * 0.6, col, g * 0.9);
        }
      }
      F.beam(faceP(f, b, 0), faceP(f, b, 1), th, col, g);
    }
    // plan bracing every few levels (seen from below)
    if (i % 4 === 0 && ym < TOP_LO) {
      const y = b, A = P(1, 1, y, 1, 1), B2 = P(-1, -1, y, 1, 1), C2 = P(-1, 1, y, 1, 1), D2 = P(1, -1, y, 1, 1);
      F.beam(A, B2, th * 0.8, col, g * 0.7); F.beam(C2, D2, th * 0.8, col, g * 0.7);
    }
  }
  // plan bracing under the belt (looking straight up between the legs)
  { const y = 46, A = P(1, 1, y, 1, 1), B2 = P(-1, -1, y, 1, 1), C2 = P(-1, 1, y, 1, 1), D2 = P(1, -1, y, 1, 1);
    F.beam(A, B2, 0.45, ORANGE, 0.9); F.beam(C2, D2, 0.45, ORANGE, 0.9);
    for (const [sx, sz] of corners) F.beam(P(sx, sz, y, 1, 1), [CX + sx * 2.6, y, CZ + sz * 2.6], 0.3, ORANGE, 0.8); }

  // 4) lift shaft (±2.6) from the base roof to the main deck, (±1.4) on to the top deck; stair frame east of the shaft
  const shaft = (y0, y1, hw, step, x0 = -hw, x1 = hw) => {
    const n = Math.max(1, Math.round((y1 - y0) / step));
    for (let k = 0; k < n; k++) {
      const a = lerp(y0, y1, k / n), b = lerp(y0, y1, (k + 1) / n), col = paint((a + b) / 2), g = floodAt((a + b) / 2) * 0.55;
      const cs = [[x0, -hw], [x1, -hw], [x1, hw], [x0, hw]];
      for (const [x, z] of cs) F.beam([CX + x, a, CZ + z], [CX + x, b, CZ + z], 0.22, col, g);
      for (let f = 0; f < 4; f++) {
        const [xa, za] = cs[f], [xb, zb] = cs[(f + 1) & 3];
        F.beam([CX + xa, b, CZ + za], [CX + xb, b, CZ + zb], 0.14, col, g);
        if (!low && (f === 1 || f === 3)) F.beam([CX + (k & 1 ? xa : xb), a, CZ + (k & 1 ? za : zb)], [CX + (k & 1 ? xb : xa), b, CZ + (k & 1 ? zb : za)], 0.1, col, g);
      }
    }
  };
  shaft(BASE.top, DECK_LO, 2.6, 3.4);
  shaft(DECK_HI, TOP_LO, 1.4, 3.0);
  if (!low) { // stairs: flights zig-zag up a frame beside the shaft (x 2.6 … 4.8)
    shaft(BASE.top, DECK_LO, 2.6, 3.4, 2.6, 4.8);
    const fl = 3.4, n = Math.floor((DECK_LO - BASE.top) / fl);
    for (let k = 0; k < n; k++) {
      const a = BASE.top + k * fl, b = a + fl, dir = k & 1 ? -1 : 1, za = -2.2 * dir, zb = 2.2 * dir;
      for (const x of [3.0, 4.4]) F.beam([CX + x, a + 0.1, CZ + za], [CX + x, b, CZ + zb], 0.08, DARK, 0.25);
      F.box(CX + 2.75, b - 0.12, CZ + (dir > 0 ? 2.2 : -2.6), CX + 4.65, b, CZ + (dir > 0 ? 2.6 : -2.2), UV.WHITE, DARK, 0.2);
      for (let s = 1; s < 5; s++) { const q = s / 5, y = lerp(a, b, q), zz = lerp(za, zb, q); F.box(CX + 2.95, y - 0.04, CZ + zz - 0.18, CX + 4.45, y, CZ + zz + 0.18, UV.WHITE, STEEL, 0.25, 'nsb'); }
      for (const x of [2.85, 4.55]) F.beam([CX + x, a + 1.0, CZ + za], [CX + x, b + 0.9, CZ + zb], 0.04, WHITE, 0.4);
    }
  }
  // 5) antenna mast with its little platforms
  const mastSec = [[LAT_TOP, 308, 1.0, 0.85], [308, 320, 0.7, 0.6], [320, 330, 0.45, 0.35], [330, H, 0.22, 0.12]];
  for (const [a, b, r0, r1] of mastSec) {
    const n = Math.ceil((b - a) / 3);
    for (let k = 0; k < n; k++) { const ya = lerp(a, b, k / n), yb = lerp(a, b, (k + 1) / n); F.cyl(CX, CZ, ya, yb, lerp(r0, r1, k / n), lerp(r0, r1, (k + 1) / n), 8, paint((ya + yb) / 2), floodAt(ya) * 0.9); }
  }
  for (const [y, rr] of [[LAT_TOP, 2.0], [308, 1.4], [320, 1.0]]) {
    F.box(CX - rr, y - 0.25, CZ - rr, CX + rr, y, CZ + rr, UV.WHITE, STEEL, 0.4);
    for (let k = 0; k < 8; k++) { const a0 = k / 8 * Math.PI * 2, a1 = (k + 1) / 8 * Math.PI * 2; F.beam([CX + Math.cos(a0) * rr, y + 0.9, CZ + Math.sin(a0) * rr], [CX + Math.cos(a1) * rr, y + 0.9, CZ + Math.sin(a1) * rr], 0.05, WHITE, 0.5); }
  }
  // 6) deck boxes (exterior)
  deckExterior(F, DECK_Y, DECK_IN, 9.2, DECK_LO, DECK_HI, true);
  deckExterior(F, TOP_Y, TOP_IN, 4.5, TOP_LO, TOP_HI, false);
  return faceLv;
}

const LOOK_HALF = 0.9, LOOK_IN = 9.55, LOOK_OUT = 10.3; // look-down panels (main deck): along ±0.9, outward 9.55..10.3
function lookHoles() {
  return [
    [CX - LOOK_HALF, CZ - LOOK_OUT, CX + LOOK_HALF, CZ - LOOK_IN], [CX - LOOK_HALF, CZ + LOOK_IN, CX + LOOK_HALF, CZ + LOOK_OUT],
    [CX - LOOK_OUT, CZ - LOOK_HALF, CX - LOOK_IN, CZ + LOOK_HALF], [CX + LOOK_IN, CZ - LOOK_HALF, CX + LOOK_OUT, CZ + LOOK_HALF],
  ];
}
/** the box of an observation deck seen from outside: window-band lower storey, slab with holes, roof, parapet. */
function deckExterior(F, y, inner, lowHalf, lo, hi, main) {
  const slabB = y - 0.45, ext = inner + 0.25, roofY = y + (main ? 3.6 : 3.2), roofT = hi;
  // lower storey: window band all round + soffit
  const yb0 = lo, yb1 = slabB;
  for (let f = 0; f < 4; f++) {
    const [xa, za, xb, zb, n] = sideOf(f, lowHalf);
    const L = 2 * lowHalf, nb = Math.max(1, Math.round(L / 1.9));
    for (let k = 0; k < nb; k++) {
      const q0 = k / nb, q1 = (k + 1) / nb, b = k & 3;
      F.wall(lerp(xa, xb, q0), lerp(za, zb, q0), lerp(xa, xb, q1), lerp(za, zb, q1), yb0 + 0.35, yb1 - 0.15, n, sub('WIN', b / 4, 0, (b + 1) / 4, 1), WHITE, 0.95);
    }
    F.wall(xa, za, xb, zb, yb0, yb0 + 0.35, n, UV.PANEL, DECKW, 0.25);
    F.wall(xa, za, xb, zb, yb1 - 0.15, yb1, n, UV.PANEL, DECKW, 0.25);
  }
  F.box(CX - lowHalf, yb0 - 0.4, CZ - lowHalf, CX + lowHalf, yb0, CZ + lowHalf, { t: UV.PANEL, s: UV.PANEL, b: UV.CEIL }, DECKW, 0.55, 't');
  // slab: underside of the overhang (with look-down holes on the main deck) + fascia
  const holes = main ? lookHoles() : [];
  const ring = rectMinus([CX - ext, CZ - ext, CX + ext, CZ + ext], [[CX - lowHalf, CZ - lowHalf, CX + lowHalf, CZ + lowHalf], ...holes]);
  for (const q of ring) F.quad([q[0], slabB, q[3]], [q[2], slabB, q[3]], [q[2], slabB, q[1]], [q[0], slabB, q[1]], [0, -1, 0], UV.PANEL, DECKW, 0.45);
  for (const h of holes) { // hole linings
    F.wall(h[0], h[1], h[2], h[1], slabB, y, [0, 0, 1], UV.WHITE, STEEL, 0.4); F.wall(h[2], h[3], h[0], h[3], slabB, y, [0, 0, -1], UV.WHITE, STEEL, 0.4);
    F.wall(h[0], h[3], h[0], h[1], slabB, y, [1, 0, 0], UV.WHITE, STEEL, 0.4); F.wall(h[2], h[1], h[2], h[3], slabB, y, [-1, 0, 0], UV.WHITE, STEEL, 0.4);
  }
  for (let f = 0; f < 4; f++) {
    const [xa, za, xb, zb, n] = sideOf(f, ext), [ia, ja, ib, jb] = sideOf(f, inner);
    F.wall(xa, za, xb, zb, slabB, y + 0.02, n, UV.PANEL, DECKW, 0.5);
    F.quad([ia, y + 0.02, ja], [ib, y + 0.02, jb], [xb, y + 0.02, zb], [xa, y + 0.02, za], [0, 1, 0], UV.WHITE, DECKW, 0.3); // slab top outside the glass
  }
  // roof: fascia leaning out over the glass, roof slab, parapet, equipment
  const rext = ext + 0.55;
  for (let f = 0; f < 4; f++) {
    const [xa, za, xb, zb, n] = sideOf(f, rext);
    F.wall(xa, za, xb, zb, roofY, roofT, n, UV.PANEL, DECKW, 0.55);
    // orange pin-stripe and a lit band of the name on the main deck
    F.wall(xa + n[0] * 0.02, za + n[2] * 0.02, xb + n[0] * 0.02, zb + n[2] * 0.02, roofT - 0.18, roofT - 0.06, n, UV.WHITE, ORANGE, 0.9);
  }
  F.box(CX - rext, roofY + 0.01, CZ - rext, CX + rext, roofY + 0.09, CZ + rext, { t: UV.CONC, s: UV.PANEL, b: UV.PANEL }, DECKW, 0.5, 't');
  F.hgrid(CX - rext, CZ - rext, CX + rext, CZ + rext, roofT, 2.4, UV.CONC, GREYF, 0.12);
  if (main) {
    for (const [x, z] of [[-6, -5], [5, 6], [-5, 6.5]]) F.box(CX + x - 1.1, roofT, CZ + z - 0.8, CX + x + 1.1, roofT + 1.2, CZ + z + 0.8, UV.PANEL, GREYF, 0.2, 'b');
  }
}
/** side f of a square of half-size h around the tower: [xa, za, xb, zb, outward normal]; f 0 N, 1 E, 2 S, 3 W */
function sideOf(f, h) {
  switch (f) {
    case 0: return [CX + h, CZ - h, CX - h, CZ - h, [0, 0, -1]];
    case 1: return [CX + h, CZ + h, CX + h, CZ - h, [1, 0, 0]];
    case 2: return [CX - h, CZ + h, CX + h, CZ + h, [0, 0, 1]];
    default: return [CX - h, CZ - h, CX - h, CZ + h, [-1, 0, 0]];
  }
}

// ───────────────────────── room shells (interiors) ─────────────────────────
/** an observation deck interior: tiled floor (minus core + look-down holes), ceiling, core walls with lift doors, glass
 * with mullions (leaning out), handrail. Glass goes into GL. Returns the shell geometry. */
function deckShell(S, GL, y, h, inner, core, main, liftFaces) {
  const ceil = y + h, holes = main ? lookHoles() : [];
  // floor
  for (const q of rectMinus([CX - inner, CZ - inner, CX + inner, CZ + inner], [[CX - core, CZ - core, CX + core, CZ + core], ...holes]))
    S.hgrid(q[0], q[1], q[2], q[3], y + 0.003, 1.2, UV.FLOOR, WHITE, 0.32);
  // ceiling (panels with downlights)
  for (const q of rectMinus([CX - inner - 0.5, CZ - inner - 0.5, CX + inner + 0.5, CZ + inner + 0.5], [[CX - core, CZ - core, CX + core, CZ + core]]))
    S.hgrid(q[0], q[1], q[2], q[3], ceil, 1.2, UV.CEIL, WHITE, 0.55, -1);
  // core walls: wood with lift doors (two per lift face) and labels
  for (let f = 0; f < 4; f++) {
    const [xa, za, xb, zb, n] = sideOf(f, core);
    S.vgrid(xa, za, xb, zb, y, ceil, 1.6, 1.6, n, UV.WOOD, WHITE, 0.3);
    S.wall(xa + n[0] * 0.01, za + n[2] * 0.01, xb + n[0] * 0.01, zb + n[2] * 0.01, y, y + 0.1, n, UV.WHITE, DARK, 0.2);
    const lf = liftFaces[f];
    if (lf) {
      const L = Math.hypot(xb - xa, zb - za), dx = (xb - xa) / L, dz = (zb - za) / L;
      for (const off of (core < 2 ? [0] : [-1.4, 1.4])) { // door centre offsets along the wall (world x for N/S faces)
        const s = L / 2 + (f === 0 ? -off : f === 2 ? off : off);
        const o = 0.03, ax = xa + dx * (s - 0.62) + n[0] * o, az = za + dz * (s - 0.62) + n[2] * o, bx = xa + dx * (s + 0.62) + n[0] * o, bz = za + dz * (s + 0.62) + n[2] * o;
        S.wall(ax, az, bx, bz, y, y + 2.3, n, UV.LIFT, WHITE, 0.4);
        const lx0 = xa + dx * (s - 0.6) + n[0] * 0.04, lz0 = za + dz * (s - 0.6) + n[2] * 0.04, lx1 = xa + dx * (s + 0.6) + n[0] * 0.04, lz1 = za + dz * (s + 0.6) + n[2] * 0.04;
        S.wall(lx0, lz0, lx1, lz1, y + 2.45, y + 2.75, n, lf === 'down' ? UV.LIFTL2 : UV.LIFTL, WHITE, 0.7);
      }
    }
  }
  // corner girders are the frame's own columns passing through (see buildFrame); glass + mullions + rail
  const lean = 0.5, mH = 0.08;
  for (let f = 0; f < 4; f++) {
    const [xa, za, xb, zb, n] = sideOf(f, inner);
    const L = 2 * inner, nb = Math.round(L / 1.75), dx = (xb - xa) / L, dz = (zb - za) / L;
    for (let k = 0; k <= nb; k++) {
      const s = k / nb * L, bx = xa + dx * s, bz = za + dz * s;
      S.beam([bx, y, bz], [bx + n[0] * lean, ceil, bz + n[2] * lean], mH, DARK, 0.15);
      if (k < nb) { // rail posts + rail
        const s2 = (k + 1) / nb * L, cx2 = xa + dx * s2, cz2 = za + dz * s2, ri = -0.25;
        S.beam([bx + n[0] * ri + dx * 0.4, y, bz + n[2] * ri + dz * 0.4], [bx + n[0] * ri + dx * 0.4, y + 0.95, bz + n[2] * ri + dz * 0.4], 0.04, STEEL, 0.3);
        S.beam([bx + n[0] * ri, y + 0.95, bz + n[2] * ri], [cx2 + n[0] * ri, y + 0.95, cz2 + n[2] * ri], 0.06, GREYF, 0.35);
      }
    }
    // sill + head transoms
    S.beam([xa, y + 0.04, za], [xb, y + 0.04, zb], 0.1, DARK, 0.15);
    S.beam([xa + n[0] * lean, ceil - 0.05, za + n[2] * lean], [xb + n[0] * lean, ceil - 0.05, zb + n[2] * lean], 0.1, DARK, 0.15);
    // glass (leans out) + the triangle closing the ceiling gap is the ceiling margin above
    GL.quad([xa, y, za], [xb, y, zb], [xb + n[0] * lean, ceil, zb + n[2] * lean], [xa + n[0] * lean, ceil, za + n[2] * lean], [n[0], 0, n[2]], UV.WHITE, WHITE, 0);
  }
  // look-down windows: glass panel + lit rim + floor sign beside each
  for (const hl of holes) {
    GL.quad([hl[0], y - 0.02, hl[3]], [hl[2], y - 0.02, hl[3]], [hl[2], y - 0.02, hl[1]], [hl[0], y - 0.02, hl[1]], [0, 1, 0], UV.WHITE, WHITE, 0);
    const e = 0.06;
    S.box(hl[0] - e, y, hl[1] - e, hl[2] + e, y + 0.02, hl[1], UV.GLASSF, WHITE, 0.8, 'b'); S.box(hl[0] - e, y, hl[3], hl[2] + e, y + 0.02, hl[3] + e, UV.GLASSF, WHITE, 0.8, 'b');
    S.box(hl[0] - e, y, hl[1], hl[0], y + 0.02, hl[3], UV.GLASSF, WHITE, 0.8, 'b'); S.box(hl[2], y, hl[1], hl[2] + e, y + 0.02, hl[3], UV.GLASSF, WHITE, 0.8, 'b');
    // sign on the floor just inside the panel (toward the core)
    const mx = (hl[0] + hl[2]) / 2, mz = (hl[1] + hl[3]) / 2, ox = Math.sign(CX - mx) * (Math.abs(mx - CX) > 1 ? 1 : 0), oz = Math.sign(CZ - mz) * (Math.abs(mz - CZ) > 1 ? 1 : 0);
    const sx = mx + ox * 0.95, sz = mz + oz * 0.95, hw = 0.8, hd = 0.2, ys = y + 0.006;
    // the reader stands on the core side facing the window: bottom edge toward him, left to his left
    const fx = -ox, fz = -oz, rx = -fz, rz = fx;
    const bl = [sx - rx * hw - fx * hd, ys, sz - rz * hw - fz * hd], br = [sx + rx * hw - fx * hd, ys, sz + rz * hw - fz * hd];
    const tr = [sx + rx * hw + fx * hd, ys, sz + rz * hw + fz * hd], tl = [sx - rx * hw + fx * hd, ys, sz - rz * hw + fz * hd];
    S.quad(bl, br, tr, tl, [0, 1, 0], UV.LOOK, WHITE, 0.55);
  }
}

/** the lobby interior (street level). */
function lobbyShell(S, GL) {
  const y = CURB, ceil = y + LOB.h;
  S.hgrid(LOB.x0, LOB.z0, LOB.x1, LOB.z1, y + 0.008, 1.2, UV.LOBBYF, WHITE, 0.3);
  S.hgrid(LOB.x0, LOB.z0, LOB.x1, LOB.z1, ceil, 1.2, UV.CEIL, WHITE, 0.55, -1);
  // side walls (panels) + back wall (core, wood) with the two lift doors
  S.vgrid(LOB.x0, LOB.z1, LOB.x0, LOB.z0, y, ceil, 1.6, 1.6, [1, 0, 0], UV.PANEL, GREYF, 0.3);
  S.vgrid(LOB.x1, LOB.z0, LOB.x1, LOB.z1, y, ceil, 1.6, 1.6, [-1, 0, 0], UV.PANEL, GREYF, 0.3);
  S.vgrid(LOB.x1, LOB.z1, LOB.x0, LOB.z1, y, ceil, 1.6, 1.6, [0, 0, -1], UV.WOOD, WHITE, 0.32);
  for (const off of [-1.4, 1.4]) {
    const x = CX + off, z = LOB.z1 - 0.03;
    S.wall(x + 0.62, z, x - 0.62, z, y, y + 2.3, [0, 0, -1], UV.LIFT, WHITE, 0.45);
    S.wall(x + 0.6, z - 0.01, x - 0.6, z - 0.01, y + 2.45, y + 2.75, [0, 0, -1], UV.LIFTL, WHITE, 0.75);
  }
  // floor guide on the back wall, left of the lifts
  S.wall(CX - 4.2, LOB.z1 - 0.03, CX - 6.2, LOB.z1 - 0.03, y + 0.9, y + 3.9, [0, 0, -1], UV.GUIDE, WHITE, 0.6);
  S.wall(CX + 6.2, LOB.z1 - 0.03, CX + 4.2, LOB.z1 - 0.03, y + 0.9, y + 3.9, [0, 0, -1], UV.TICK, WHITE, 0.6);
  // skirting
  for (const [xa, za, xb, zb, n] of [[LOB.x0 + 0.01, LOB.z1, LOB.x0 + 0.01, LOB.z0, [1, 0, 0]], [LOB.x1 - 0.01, LOB.z0, LOB.x1 - 0.01, LOB.z1, [-1, 0, 0]], [LOB.x1, LOB.z1 - 0.01, LOB.x0, LOB.z1 - 0.01, [0, 0, -1]]])
    S.wall(xa, za, xb, zb, y, y + 0.12, n, UV.WHITE, DARK, 0.2);
  // front: glass either side of the 8 m opening, mullions, header
  const zf = BASE.z0 + 0.2;
  for (const [a, b] of [[LOB.x0, CX - 4], [CX + 4, LOB.x1]]) {
    GL.quad([a, y, zf], [b, y, zf], [b, ceil, zf], [a, ceil, zf], [0, 0, -1], UV.WHITE, WHITE, 0);
    const n = Math.round((b - a) / 1.75);
    for (let k = 0; k <= n; k++) { const x = lerp(a, b, k / n); S.box(x - 0.05, y, zf - 0.06, x + 0.05, ceil, zf + 0.06, UV.WHITE, DARK, 0.15); }
  }
  S.box(CX - 4.1, ceil - 0.5, zf - 0.12, CX + 4.1, ceil, zf + 0.12, UV.WHITE, DARK, 0.15);
  for (const x of [CX - 4, CX + 4]) S.box(x - 0.12, y, zf - 0.12, x + 0.12, ceil, zf + 0.12, UV.WHITE, STEEL, 0.25);
}

// ───────────────────────── base building, plaza, footings ─────────────────────────
function buildBase(Bz, low) {
  const y0 = CURB, top = BASE.top, f1 = y0 + LOB.h + 0.2;
  // facades: E, W, S fully; N above the lobby and the solid ends beside the glass front
  const bay = 3.0, floorH = (top - f1) / 2;
  const facade = (xa, za, xb, zb, n, from) => {
    const L = Math.hypot(xb - xa, zb - za), nb = Math.max(1, Math.round(L / bay)), dx = (xb - xa) / L, dz = (zb - za) / L;
    for (let fl = from; fl < 3; fl++) {
      const ya = fl === 0 ? y0 : f1 + (fl - 1) * floorH, yb = fl === 0 ? f1 : ya + floorH;
      for (let k = 0; k < nb; k++) {
        const s0 = k / nb * L, s1 = (k + 1) / nb * L, b = (k * 7 + fl * 3) & 3;
        Bz.wall(xa + dx * s0, za + dz * s0, xa + dx * s1, za + dz * s1, ya, yb, n, sub('FAC', b / 4, 0, (b + 1) / 4, 1), WHITE, 0.75);
      }
    }
  };
  facade(BASE.x1, BASE.z1, BASE.x0, BASE.z1, [0, 0, 1], 0);   // south
  facade(BASE.x1, BASE.z0, BASE.x1, BASE.z1, [1, 0, 0], 0);   // east
  facade(BASE.x0, BASE.z1, BASE.x0, BASE.z0, [-1, 0, 0], 0);  // west
  facade(BASE.x1, BASE.z0, BASE.x0, BASE.z0, [0, 0, -1], 1);  // north, upper floors
  // north ground floor: solid ends beside the lobby glass, plinth
  for (const [a, b] of [[BASE.x0, LOB.x0], [LOB.x1, BASE.x1]]) {
    Bz.vgrid(b, BASE.z0, a, BASE.z0, y0, f1, 1.6, 1.6, [0, 0, -1], UV.PANEL, GREYF, 0.2);
    Bz.wall(a, BASE.z0 + 0.2, a, BASE.z0, y0, f1, [a < CX ? 1 : -1, 0, 0], UV.PANEL, GREYF, 0.2);
  }
  Bz.box(BASE.x0 - 0.1, f1 - 0.2, BASE.z0 - 0.15, BASE.x1 + 0.1, f1 + 0.05, BASE.z1 + 0.15, UV.PANEL, DECKW, 0.25);
  // lobby frame reveal (between the facade line and the glass)
  Bz.box(LOB.x0 - 0.01, f1 - 0.25, BASE.z0, LOB.x1 + 0.01, f1 - 0.2, BASE.z0 + 0.2, UV.WHITE, DARK, 0.1, 't');
  // roof: slab, parapet, machine room around the shaft foot
  Bz.hgrid(BASE.x0, BASE.z0, BASE.x1, BASE.z1, top, 2.4, UV.CONC, GREYF, 0.08);
  for (let f = 0; f < 4; f++) {
    const pts = [[BASE.x0, BASE.z0], [BASE.x1, BASE.z0], [BASE.x1, BASE.z1], [BASE.x0, BASE.z1]];
    const [ax, az] = pts[f], [bx, bz] = pts[(f + 1) & 3];
    const n = f === 0 ? [0, 0, -1] : f === 1 ? [1, 0, 0] : f === 2 ? [0, 0, 1] : [-1, 0, 0];
    Bz.wall(ax, az, bx, bz, top, top + 0.9, n, UV.PANEL, DECKW, 0.25);
    Bz.wall(ax - n[0] * 0.2, az - n[2] * 0.2, bx - n[0] * 0.2, bz - n[2] * 0.2, top, top + 0.9, [-n[0], 0, -n[2]], UV.PANEL, GREYF, 0.15);
    Bz.quad([ax, top + 0.9, az], [bx, top + 0.9, bz], [bx - n[0] * 0.2, top + 0.9, bz - n[2] * 0.2], [ax - n[0] * 0.2, top + 0.9, az - n[2] * 0.2], [0, 1, 0], UV.WHITE, DECKW, 0.2);
  }
  Bz.box(CX - 3.4, top, CZ - 3.4, CX + 5.4, top + 3.0, CZ + 3.4, UV.PANEL, GREYF, 0.2, 'b');
  for (const [x, z] of [[-10, 6], [-6, 8], [9, 7], [10, -6]]) Bz.box(CX + x - 1.2, top, CZ + z - 0.9, CX + x + 1.2, top + 1.4, CZ + z + 0.9, UV.PANEL, GREYF, 0.12, 'b');
  // canopy over the entrance with lit soffit and fascia sign
  const cz0 = BASE.z0 - 4.6, cy = y0 + 4.75;
  Bz.box(CX - 7, cy, cz0, CX + 7, cy + 0.35, BASE.z0, { t: UV.CONC, s: UV.PANEL, b: UV.WHITE }, DECKW, 0.3);
  Bz.hgrid(CX - 7, cz0, CX + 7, BASE.z0, cy - 0.005, 1.2, UV.CEIL, WHITE, 0.9, -1);
  Bz.wall(CX + 7, cz0 - 0.02, CX - 7, cz0 - 0.02, cy - 0.25, cy + 0.6, [0, 0, -1], UV.SIGNEN, WHITE, 0.75);
  for (const x of [CX - 6.6, CX + 6.6]) Bz.box(x - 0.1, y0, cz0 + 0.3, x + 0.1, cy, cz0 + 0.5, UV.WHITE, STEEL, 0.25);
  // the big name over the canopy
  Bz.wall(CX + 8, BASE.z0 - 0.18, CX - 8, BASE.z0 - 0.18, f1 + 0.7, f1 + 4.7, [0, 0, -1], UV.SIGNJP, WHITE, 0.62);
  Bz.box(CX - 8.1, f1 + 0.6, BASE.z0 - 0.17, CX + 8.1, f1 + 4.8, BASE.z0, UV.WHITE, DARK, 0.1, 'n');
  // ticket board + floor guide standing on the plaza either side of the entrance
  for (const [x, key] of [[CX - 9.5, 'TICK'], [CX + 9.5, 'GUIDE']]) {
    const zb = BASE.z0 - 1.6;
    Bz.box(x - 1.0, y0, zb - 0.12, x + 1.0, y0 + 2.9, zb + 0.12, UV.WHITE, DARK, 0.1);
    Bz.wall(x + 0.9, zb - 0.13, x - 0.9, zb - 0.13, y0 + 0.2, y0 + 2.8, [0, 0, -1], UV[key], WHITE, 0.6);
    addBox(x - 1.0, zb - 0.15, x + 1.0, zb + 0.15, 2.9, 'tower-sign');
  }
  // footings: concrete plinths with steel shoes and floodlights aimed up the legs
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const fx = CX + sx * FOOT, fz = CZ + sz * FOOT, s0 = sAt(0), ox = fx + sx * (wAt(0) - FOOT) - sx * s0 / 2, oz = fz + sz * (wAt(0) - FOOT) - sz * s0 / 2;
    Bz.box(ox - 3.3, y0, oz - 3.3, ox + 3.3, y0 + 0.9, oz + 3.3, UV.CONC, CONC, 0.12, 'b');
    Bz.box(ox - 2.9, y0 + 0.9, oz - 2.9, ox + 2.9, y0 + 1.2, oz + 2.9, UV.CONC, CONC, 0.12, 'b');
    for (const [ix, iz] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const px = CX + sx * (wAt(0) - ix * s0), pz = CZ + sz * (wAt(0) - iz * s0);
      Bz.box(px - 0.45, y0 + 1.2, pz - 0.45, px + 0.45, y0 + 1.9, pz + 0.45, UV.WHITE, ORANGE, 0.9, 'b');
    }
    addBox(ox - 3.3, oz - 3.3, ox + 3.3, oz + 3.3, 30, 'tower-leg');
    // floodlights on the plaza side of each footing (housings with a bright lens)
    for (const [dx, dz] of [[-sx, 0], [0, -sz]]) {
      const lx = ox + dx * 4.4, lz = oz + dz * 4.4;
      Bz.box(lx - 0.35, y0, lz - 0.35, lx + 0.35, y0 + 0.45, lz + 0.35, UV.WHITE, DARK, 0.1, 'b');
      Bz.box(lx - 0.28, y0 + 0.45, lz - 0.28, lx + 0.28, y0 + 0.47, lz + 0.28, UV.WHITE, LAMP, low ? 2.2 : 3.0, 'b');
      addBox(lx - 0.35, lz - 0.35, lx + 0.35, lz + 0.35, 0.47, 'tower-flood'); // was walk-through
    }
  }
  // collision: base building with the lobby and its doorway carved out
  addBox(BASE.x0, BASE.z0, BASE.x1, BASE.z1, top + 1, 'tower-base');
  carveBox(LOB.x0, LOB.z0, LOB.x1, LOB.z1);
  carveBox(CX - 4, BASE.z0 - 0.05, CX + 4, LOB.z0 + 0.05);
  for (const x of [CX - 6.6, CX + 6.6]) addBox(x - 0.1, BASE.z0 - 4.3, x + 0.1, BASE.z0 - 4.1, 4, 'tower-canopy');
  // stone bollards across the 8 m entrance: 1.3 m gaps let people through, no car fits (it drove into the lobby before)
  for (let k = -2; k <= 2; k++) {
    const x = CX + k * 1.8, z = BASE.z0 - 1.0;
    Bz.box(x - 0.25, y0, z - 0.25, x + 0.25, y0 + 0.76, z + 0.25, UV.CONC, CONC, 0.14, 'b');
    Bz.box(x - 0.27, y0 + 0.76, z - 0.27, x + 0.27, y0 + 0.82, z + 0.27, UV.WHITE, STEEL, 0.3, 'b');
    addBox(x - 0.27, z - 0.27, x + 0.27, z + 0.27, 0.82, 'tower-bollard');
  }
}
function buildPaving(Pv) {
  const S = TOWER_SITE, y = CURB + 0.02, nameW = 26, nameD = nameW * 384 / 2048, nz = (S.z0 + BASE.z0) / 2 - 0.5;
  const name = [CX - nameW / 2, nz - nameD / 2, CX + nameW / 2, nz + nameD / 2];
  for (const q of rectMinus([S.x0, S.z0, S.x1, S.z1], [[BASE.x0, BASE.z0, BASE.x1, BASE.z1], name])) Pv.hgrid(q[0], q[1], q[2], q[3], y, 2.4, UV.PAVE, PAVE_C, 0.14); // floodlit plaza
  Pv.quad([name[0], y + 0.002, name[1]], [name[2], y + 0.002, name[1]], [name[2], y + 0.002, name[3]], [name[0], y + 0.002, name[3]], [0, 1, 0],
    [UV.NAME[2], UV.NAME[1], UV.NAME[0], UV.NAME[3]], PAVE_C, 0.3);
  // reads for someone walking in from Chuo Avenue toward the entrance (top of the letters to the south)
}

// ───────────────────────── rooms + lifts ─────────────────────────
function registerRooms() {
  const colSolid = (y) => { const w = wAt(y + 1.5), s = sAt(y + 1.5), out = []; for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const a = CX + sx * (w + 0.12), b = CX + sx * (w - s - 0.12), c = CZ + sz * (w + 0.12), d = CZ + sz * (w - s - 0.12);
    out.push({ x0: Math.min(a, b), z0: Math.min(c, d), x1: Math.max(a, b), z1: Math.max(c, d) }); } return out; };
  const lobby = addRoom({ kind: 'towerlobby', name: 'Tokyo Tower', jp: '東京タワー', x0: LOB.x0, z0: LOB.z0, x1: LOB.x1, z1: LOB.z1, y: CURB, h: LOB.h,
    side: 'n', door: { x: CX, z: BASE.z0, nx: 0, nz: -1, w: 8 }, block: TOWER_SITE.block, shell: null,
    data: { custom: true, lifts: [{ x: CX - 1.4, z: LOB.z1 }, { x: CX + 1.4, z: LOB.z1 }], ceiling: CURB + LOB.h } });
  const deck = addRoom({ kind: 'towerdeck', name: 'Main Deck', jp: 'メインデッキ', x0: CX - DECK_IN, z0: CZ - DECK_IN, x1: CX + DECK_IN, z1: CZ + DECK_IN,
    y: DECK_Y, h: 3.6, side: null, door: null, block: TOWER_SITE.block, shell: null,
    solids: [{ x0: CX - CORE_D, z0: CZ - CORE_D, x1: CX + CORE_D, z1: CZ + CORE_D }, ...colSolid(DECK_Y)],
    data: { custom: true, core: { x0: CX - CORE_D, z0: CZ - CORE_D, x1: CX + CORE_D, z1: CZ + CORE_D }, lookDown: lookHoles().map(h => ({ x0: h[0], z0: h[1], x1: h[2], z1: h[3] })),
      rail: 0.25, glassLean: 0.5 } });
  const top = addRoom({ kind: 'towertop', name: 'Top Deck', jp: 'トップデッキ', x0: CX - TOP_IN, z0: CZ - TOP_IN, x1: CX + TOP_IN, z1: CZ + TOP_IN,
    y: TOP_Y, h: 3.2, side: null, door: null, block: TOWER_SITE.block, shell: null,
    solids: [{ x0: CX - CORE_T, z0: CZ - CORE_T, x1: CX + CORE_T, z1: CZ + CORE_T }, ...colSolid(TOP_Y)],
    data: { custom: true, core: { x0: CX - CORE_T, z0: CZ - CORE_T, x1: CX + CORE_T, z1: CZ + CORE_T }, rail: 0.25, glassLean: 0.5 } });
  TOWER.lobby = lobby; TOWER.deck = deck; TOWER.top = top;
  // lifts (yaw: the way the player faces; forward = (sin yaw, cos yaw))
  const N = Math.PI, S = 0;
  addSpot({ id: 'tower-lift-up', kind: 'lift', room: lobby.id, x: CX - 1.4, z: LOB.z1 - 0.9, y: CURB, yaw: S, r: 1.2, label: 'Lift to the Main Deck · 150 m', jp: 'メインデッキ行きエレベーター',
    data: { to: deck.id, x: CX + 1.4, z: CZ - CORE_D - 1.6, y: DECK_Y, yaw: N, price: 1200 } });
  addSpot({ id: 'tower-lift-deck-down', kind: 'lift', room: deck.id, x: CX - 1.4, z: CZ - CORE_D - 0.85, y: DECK_Y, yaw: S, r: 1.2, label: 'Lift down to the lobby', jp: '1階行きエレベーター',
    data: { to: lobby.id, x: CX + 1.4, z: LOB.z1 - 1.8, y: CURB, yaw: N } });
  addSpot({ id: 'tower-lift-deck-up', kind: 'lift', room: deck.id, x: CX - 1.4, z: CZ + CORE_D + 0.85, y: DECK_Y, yaw: N, r: 1.2, label: 'Lift to the Top Deck · 250 m', jp: 'トップデッキ行きエレベーター',
    data: { to: top.id, x: CX, z: CZ - CORE_T - 2.1, y: TOP_Y, yaw: N, price: 800 } });
  addSpot({ id: 'tower-lift-top-down', kind: 'lift', room: top.id, x: CX, z: CZ - CORE_T - 0.75, y: TOP_Y, yaw: S, r: 1.0, label: 'Lift down to the Main Deck', jp: 'メインデッキ行きエレベーター',
    data: { to: deck.id, x: CX + 1.4, z: CZ + CORE_D + 1.6, y: DECK_Y, yaw: S } });
}

// ───────────────────────── init / update ─────────────────────────
const meshes = { frame: null, base: null, paving: null, glass: null, lobby: null, deck: null, top: null, beacons: null };
let lastNight = -1, ready = false;
export const stats = { tris: 0, calls: 0 };
/** test hook: triangle counts of the frame and the deck shells built at a quality level (no side effects). */
export function _debug() {
  const count = low => { const F = new Geo(), D = new Geo(), T2 = new Geo(), GL = new Geo(); buildFrame(F, low);
    deckShell(D, GL, DECK_Y, 3.6, DECK_IN, CORE_D, true, ['down', null, 'up', null]); deckShell(T2, GL, TOP_Y, 3.2, TOP_IN, CORE_T, false, ['down', null, null, null]);
    const t = g => g.ix.length / 3; buildFrame(new Geo(), G.quality.level === 'low'); return { frame: t(F), deck: t(D), top: t(T2), glass: t(GL) }; };
  const m = {}; for (const k in meshes) { const o = meshes[k]; if (o && o.geometry) m[k] = o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count; }
  return { meshes: m, high: count(false), low: count(true) };
}

export function init() {
  if (ready) return; // landmarks.init() starts the tower (main.js's INIT_ORDER has no 'tower'); a second call is a no-op
  ready = true;
  const low = G.quality && G.quality.level === 'low';
  atlas = paintAtlas(low);
  frameMat = towerMaterial(FU, { roughness: 0.55, metalness: 0.12 });
  roomMat = towerMaterial(RU, { roughness: 0.6, metalness: 0.05 });
  glassMat = new THREE.MeshStandardMaterial({ color: 0x6d8090, transparent: true, opacity: 0.2, roughness: 0.04, metalness: 0.3, depthWrite: false, side: THREE.DoubleSide });
  beaconMat = makeBeaconMat();

  registerRooms();
  const F = new Geo(), Bz = new Geo(), Pv = new Geo(), GL = new Geo(), SL = new Geo(), SD = new Geo(), ST = new Geo();
  buildFrame(F, low);
  buildBase(Bz, low);
  buildPaving(Pv);
  lobbyShell(SL, GL);
  deckShell(SD, GL, DECK_Y, 3.6, DECK_IN, CORE_D, true, ['down', null, 'up', null]);
  deckShell(ST, GL, TOP_Y, 3.2, TOP_IN, CORE_T, false, ['down', null, null, null]);

  const add = (geo, mat, name, o = {}) => {
    const m = new THREE.Mesh(geo, mat); m.name = name; m.matrixAutoUpdate = false; m.updateMatrix();
    m.castShadow = !!o.cast; m.receiveShadow = !!o.receive; if (o.noMirror !== undefined) m.userData.noMirror = o.noMirror;
    if (o.layer !== undefined) m.layers.set(o.layer); if (o.order) m.renderOrder = o.order;
    G.scene.add(m); stats.tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3; stats.calls++;
    return m;
  };
  meshes.frame = add(F.build(), frameMat, 'tower-frame', { receive: true, noMirror: G.quality.level !== 'high' });
  meshes.base = add(Bz.build(), frameMat, 'tower-base', { cast: true, receive: true });
  meshes.base.userData.keepShadow = true;
  meshes.paving = add(Pv.build(), frameMat, 'tower-plaza', { receive: true, layer: LAYER.GROUND });
  meshes.lobby = add(SL.build(), roomMat, 'tower-shell-lobby', { noMirror: true });
  meshes.deck = add(SD.build(), roomMat, 'tower-shell-deck', { noMirror: true });
  meshes.top = add(ST.build(), roomMat, 'tower-shell-top', { noMirror: true });
  meshes.glass = add(GL.build(), glassMat, 'tower-glass', { noMirror: true, order: 2 });

  // beacons: deck roof corners, mast platforms, the top light
  const bp = [], ph = [], kd = [];
  const push = (x, y, z, k, p) => { bp.push(x, y, z); kd.push(k); ph.push(p); };
  const rd = DECK_IN + 0.8, rt = TOP_IN + 0.8; // main-deck lamps sit just clear of the lit roof fascia so they read red against the sky
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { push(CX + sx * (rd + 0.25), DECK_HI + 1.2, CZ + sz * (rd + 0.25), 1, 0); push(CX + sx * rt, TOP_HI + 0.7, CZ + sz * rt, 1, 0.5); }
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { push(CX + sx * (wAt(100) + 0.3), 100, CZ + sz * (wAt(100) + 0.3), 0, 0.2); push(CX + sx * 2.1, LAT_TOP + 0.3, CZ + sz * 2.1, 1, 0.75); }
  push(CX, 308.3, CZ + 1.5, 0, 0.1); push(CX, 308.3, CZ - 1.5, 0, 0.1); push(CX, H + 0.4, CZ, 2, 0);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  pg.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1));
  pg.setAttribute('aKind', new THREE.Float32BufferAttribute(kd, 1));
  const pts = new THREE.Points(pg, beaconMat); pts.name = 'tower-beacons'; pts.frustumCulled = false; pts.renderOrder = 6; pts.layers.set(LAYER.FX);
  G.scene.add(pts); meshes.beacons = pts; stats.calls++;
  G.world.tower = TOWER;
  update(0);
}

export function update(dt) {
  if (!ready) { if (!G.scene) return; try { init(); } catch (e) { console.error('[tower]', e); } }
  if (!meshes.beacons) return;
  FU.uT.value = G.time || 0;
  const night = clamp(G.env ? G.env.night : 1, 0, 1);
  if (Math.abs(night - lastNight) > 0.002) {
    lastNight = night;
    FU.uK.value = lerp(0.03, 0.78, night * night * (3 - 2 * night));
    RU.uK.value = lerp(0.55, 0.9, night);
    beaconMat.uniforms.uNight.value = night;
  }
  beaconMat.uniforms.uPx.value = G.renderer ? G.renderer.getPixelRatio() : 1;
  const cam = G.camera ? G.camera.position : null;
  if (cam) {
    const dx = cam.x - CX, dz = cam.z - CZ, d2 = dx * dx + dz * dz;
    meshes.lobby.visible = d2 < 160 * 160 && cam.y < 60;
    meshes.deck.visible = d2 + (cam.y - DECK_Y) ** 2 < 900 * 900;
    meshes.top.visible = d2 + (cam.y - TOP_Y) ** 2 < 900 * 900;
    // round 3.1 (pfs): the wet mirror only draws within 110 m of the camera, so while the camera is more than 180 m from
    // the tower's footprint (110 m + 70 m for env.js's 1.5 s rescan at driving speed) its reflection is clipped away
    // anyway: keep the 61k-triangle frame out of the mirror pass there. Nearer, on high, it reflects as before.
    const ex = Math.max(Math.abs(cam.x - CX) - 30, 0), ez = Math.max(Math.abs(cam.z - CZ) - 30, 0);
    const noMir = G.quality.level !== 'high' || ex * ex + ez * ez > 180 * 180;
    if (meshes.frame.userData.noMirror !== noMir) meshes.frame.userData.noMirror = noMir;
  }
}
