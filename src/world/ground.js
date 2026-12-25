// ground.js — every ground surface: asphalt, paint, crosswalks, sidewalks, kerbs, gutters, manholes,
// coin-parking lots, perimeter paving, the canal promenade and the canal itself.
// Everything is merged by material (≈10 draw calls). Textures are procedural canvases, built once.
// PROGRESS NOTES (round 3, env3): done — dropped kerbs at every crosswalk mouth (crossRamps), the zebra across Suzu Lane
// from the tower lot to the park's west gate with diamonds + tactile pads, tactile branch into the tower entrance
// (towerPaint). 徐行 text kept off the zebra.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — splitGeoGrid() (exported; signs.js uses it too) splits every merged
// ground layer that matters (road, kerb, paint) into 3 × 3 cells of 172 m (+ one cell for huge triangles) so three.js culls the cells behind the camera.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { rng, rand, randInt, canvasTex, JP_FONT, clamp } from '../core/util.js';
import {
  SW, CURB, CW_W, STOP_BACK, XROADS, ZROADS, NODES, EDGES, BLOCKS, PARKING, PERIM, BOUND,
  laneOffset, crosswalks, surfaceAt, blockIJ, addCircle,
} from './layout.js';
import * as layout from './layout.js';
import { applyWetReflection } from '../render/env.js';

// ───────────────────────── geometry builder ─────────────────────────
class Builder {
  constructor(pud = false) { this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; this.vc = 0; this.pud = pud ? [] : null; this.pv = 0; }
  v(x, y, z, nx, ny, nz, u, v, col) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    this.c.push(col.r, col.g, col.b);
    if (this.pud) this.pud.push(this.pv);
    return this.vc++;
  }
  /** Quad from 4 points in order around the edge; winding chosen so the face points along N. */
  quad(P, UV, col, N) {
    const a = P[0], b = P[1], c = P[2];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const flip = cx * N[0] + cy * N[1] + cz * N[2] < 0;
    const i0 = this.vc;
    for (let k = 0; k < 4; k++) this.v(P[k][0], P[k][1], P[k][2], N[0], N[1], N[2], UV[k][0], UV[k][1], col);
    if (!flip) this.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    else this.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
  }
  /** Horizontal rectangle at height y with UVs from uvFn(x,z). */
  hrect(x0, z0, x1, z1, y, col, uvFn) {
    if (x1 - x0 < 1e-4 || z1 - z0 < 1e-4) return;
    const P = [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
    this.quad(P, P.map(p => uvFn(p[0], p[2])), col, UP);
  }
  /** Grid of vertices already pushed (rows × cols starting at base), facing up. */
  gridIdx(base, rows, cols) {
    const P = this.p, i = k => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]];
    const a = i(base), b = i(base + 1), c = i(base + cols);
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    const flip = (uz * vx - ux * vz) < 0;
    for (let r = 0; r < rows - 1; r++) for (let q = 0; q < cols - 1; q++) {
      const k0 = base + r * cols + q, k1 = k0 + 1, k2 = k0 + cols + 1, k3 = k0 + cols;
      if (!flip) this.idx.push(k0, k1, k2, k0, k2, k3); else this.idx.push(k0, k2, k1, k0, k3, k2);
    }
  }
  /** Axis-aligned box (no bottom). uv: {rect:[u0,v0,u1,v1]} maps every face to a rect; {scale:s} = world-space. */
  box(x0, y0, z0, x1, y1, z1, col, uv) {
    const f = (P, N) => {
      let UV;
      if (uv.rect) { const [u0, v0, u1, v1] = uv.rect; UV = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]; }
      else {
        const s = uv.scale;
        UV = P.map(p => N[1] !== 0 ? [p[0] / s, p[2] / s] : N[0] !== 0 ? [p[2] / s, p[1] / s] : [p[0] / s, p[1] / s]);
      }
      this.quad(P, UV, col, N);
    };
    f([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], UP);
    f([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
    f([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]);
    f([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0]);
    f([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]);
  }
  /** Flat disc facing up; UV circle centred (cu,cv) radius ru. */
  disc(x, y, z, r, seg, col, cu, cv, ru) {
    const c0 = this.v(x, y, z, 0, 1, 0, cu, cv, col);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      this.v(x + ca * r, y, z + sa * r, 0, 1, 0, cu + ca * ru, cv - sa * ru, col);
    }
    for (let k = 0; k < seg; k++) this.idx.push(c0, c0 + 2 + k, c0 + 1 + k); // (z+ is "down" in screen) → faces up
  }
  /** Flat polygon at height y fanned from (x,z); pts = [[x,z],…] in order round the edge (star-shaped from the centre). */
  fan(x, z, pts, y, col, uvFn) {
    const c0 = this.v(x, y, z, 0, 1, 0, ...uvFn(x, z), col);
    for (const [px, pz] of pts) this.v(px, y, pz, 0, 1, 0, ...uvFn(px, pz), col);
    const a = pts[0], b = pts[1];
    const flip = ((a[1] - z) * (b[0] - x) - (a[0] - x) * (b[1] - z)) < 0; // y of (a−c)×(b−c): keep the face pointing up
    for (let k = 0; k < pts.length - 1; k++) {
      if (!flip) this.idx.push(c0, c0 + 1 + k, c0 + 2 + k); else this.idx.push(c0, c0 + 2 + k, c0 + 1 + k);
    }
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.pud) g.setAttribute('aPud', new THREE.Float32BufferAttribute(this.pud, 1));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const UP = [0, 1, 0];
const grey = (v) => new THREE.Color(v, v, v);
const WHITE = grey(1);

// ───────────────────────── noise helpers (tileable) ─────────────────────────
function makeNoise(seed, period) {
  const r = rng(seed), g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const i0 = ((xi % period) + period) % period, i1 = (i0 + 1) % period;
    const j0 = ((yi % period) + period) % period, j1 = (j0 + 1) % period;
    const a = g[j0 * period + i0], b = g[j0 * period + i1], c = g[j1 * period + i0], d = g[j1 * period + i1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}
/** fbm in [0,1] over a texture of size W px, base lattice `cells` across, tileable. */
function makeFbm(seed, cells, oct) {
  const ns = []; for (let k = 0; k < oct; k++) ns.push(makeNoise(seed + k * 101, cells << k));
  return (u, v) => { // u,v in [0,1)
    let s = 0, a = 0.5, t = 0;
    for (let k = 0; k < oct; k++) { const f = cells << k; s += ns[k](u * f, v * f) * a; t += a; a *= 0.5; }
    return s / t;
  };
}
/** Draw a shape at (x,y) and its wrapped copies so the texture tiles. */
function wrapDraw(w, h, x, y, rad, fn) {
  for (const ox of [0, -w, w]) for (const oy of [0, -h, h]) {
    if (ox && (x + ox < -rad || x + ox > w + rad)) continue;
    if (oy && (y + oy < -rad || y + oy > h + rad)) continue;
    fn(x + ox, y + oy);
  }
}

// ───────────────────────── textures ─────────────────────────
const ASPH_S = 6;      // metres per asphalt detail tile
const MACRO_S = 64;    // metres per macro tile
const PAVER_S = 2.4;   // metres per paver tile (8×8 of 30 cm)
const CONC_S = 4;

function texAsphalt() {
  return canvasTex(1024, 1024, (ctx, w, h) => {
    const img = ctx.createImageData(w, h), d = img.data, r = rng(501);
    const f = makeFbm(502, 8, 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = f(x / w, y / h);
      const v = 50 + (n - 0.5) * 26 + (r() - 0.5) * 26;
      const i = (y * w + x) * 4; d[i] = v; d[i + 1] = v; d[i + 2] = v + 2; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    for (let k = 0; k < 16000; k++) { // aggregate stones
      const x = r() * w, y = r() * h, s = 0.8 + r() * r() * 3.2;
      const light = r() < 0.72;
      const c = light ? 70 + r() * 70 : 18 + r() * 18;
      ctx.fillStyle = `rgb(${c | 0},${c | 0},${(c + r() * 6) | 0})`;
      wrapDraw(w, h, x, y, s, (px, py) => { ctx.beginPath(); ctx.ellipse(px, py, s, s * (0.6 + r() * 0.4), r() * 3, 0, 7); ctx.fill(); });
    }
  }, { repeat: [1, 1] });
}

/** Macro: R = albedo multiplier (128 = 1×), G = gloss/puddle mask. Linear data, tileable. */
function texMacro() {
  return canvasTex(1024, 1024, (ctx, w, h) => {
    const R = new Float32Array(w * h), Gm = new Float32Array(w * h), r = rng(777);
    const f = makeFbm(778, 6, 4), fp = makeFbm(779, 5, 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      R[i] = 128 + (f(x / w, y / h) - 0.5) * 46;
      const p = fp(x / w, y / h);
      Gm[i] = clamp((p - 0.6) / 0.08, 0, 1) * 230;
    }
    const at = (x, y) => (((y % h) + h) % h) * w + (((x % w) + w) % w);
    const rect = (x0, y0, rw, rh, dv, gl) => {
      for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) {
        const i = at(x, y), edge = (x - x0 < 2 || x0 + rw - x <= 2 || y - y0 < 2 || y0 + rh - y <= 2);
        if (edge) { R[i] -= 38; Gm[i] = Math.max(Gm[i], 200); } else { R[i] += dv; Gm[i] = Math.max(Gm[i], gl); }
      }
    };
    const px = MACRO_S / w; // metres per px
    for (let k = 0; k < 9; k++) { // repair patches
      const rw = ((1.5 + r() * 6) / px) | 0, rh = ((1.2 + r() * 3.5) / px) | 0;
      const dv = r() < 0.6 ? -(14 + r() * 18) : 12 + r() * 14;
      rect((r() * w) | 0, (r() * h) | 0, r() < 0.5 ? rw : rh, r() < 0.5 ? rh : rw, dv, dv < 0 ? 40 : 0);
    }
    for (let k = 0; k < 4; k++) { // long tar seams
      const vert = r() < 0.5, c = (r() * w) | 0;
      for (let t = 0; t < w; t++) for (let q = 0; q < 2; q++) {
        const i = vert ? at(c + q + ((Math.sin(t * 0.02) * 1.5) | 0), t) : at(t, c + q);
        R[i] -= 34; Gm[i] = 210;
      }
    }
    for (let k = 0; k < 40; k++) { // cracks (random walks)
      let x = r() * w, y = r() * h, a = r() * 6.28; const n = 30 + r() * 140;
      for (let t = 0; t < n; t++) {
        a += (r() - 0.5) * 0.9; x += Math.cos(a); y += Math.sin(a);
        const i = at(x | 0, y | 0); R[i] -= 40; Gm[i] = Math.max(Gm[i], 150);
        if (r() < 0.03) { const b = a + (r() < 0.5 ? 1 : -1); for (let s = 0; s < 12; s++) { const j = at((x + Math.cos(b) * s) | 0, (y + Math.sin(b) * s) | 0); R[j] -= 28; } }
      }
    }
    for (let k = 0; k < 46; k++) { // oil stains, concentrated near lane centres is not knowable here: scatter
      const cx = r() * w, cy = r() * h, rad = (0.25 + r() * 0.9) / px, el = 0.5 + r() * 0.7;
      for (let y = -rad; y <= rad; y++) for (let x = -rad; x <= rad; x++) {
        const dd = Math.sqrt((x / rad) ** 2 + (y / (rad * el)) ** 2); if (dd > 1) continue;
        const fall = (1 - dd) ** 0.7, i = at((cx + x) | 0, (cy + y) | 0);
        R[i] -= 48 * fall; Gm[i] = Math.max(Gm[i], 170 * fall);
      }
    }
    const img = ctx.createImageData(w, h), d = img.data;
    for (let i = 0; i < w * h; i++) { d[i * 4] = clamp(R[i], 20, 250); d[i * 4 + 1] = clamp(Gm[i], 0, 255); d[i * 4 + 2] = 0; d[i * 4 + 3] = 255; }
    ctx.putImageData(img, 0, 0);
  }, { repeat: [1, 1], srgb: false });
}

function texPaver() {
  return canvasTex(1024, 1024, (ctx, w, h) => {
    const r = rng(901), T = 128, pal = [[124, 124, 120], [112, 113, 112], [134, 131, 124], [100, 101, 103], [118, 116, 110], [128, 118, 108]];
    ctx.fillStyle = '#2e2e2e'; ctx.fillRect(0, 0, w, h);
    for (let ty = 0; ty < 8; ty++) for (let tx = 0; tx < 8; tx++) {
      const c = pal[Math.floor(r() * (r() < 0.9 ? 5 : 6))], k = 0.88 + r() * 0.18;
      ctx.fillStyle = `rgb(${c[0] * k | 0},${c[1] * k | 0},${c[2] * k | 0})`;
      ctx.fillRect(tx * T + 3, ty * T + 3, T - 6, T - 6);
      const g = ctx.createLinearGradient(tx * T, ty * T, tx * T + T, ty * T + T);
      g.addColorStop(0, 'rgba(255,255,255,0.06)'); g.addColorStop(1, 'rgba(0,0,0,0.12)');
      ctx.fillStyle = g; ctx.fillRect(tx * T + 3, ty * T + 3, T - 6, T - 6);
      if (r() < 0.12) { ctx.fillStyle = `rgba(20,18,16,${0.15 + r() * 0.2})`; ctx.beginPath(); ctx.ellipse(tx * T + 20 + r() * 88, ty * T + 20 + r() * 88, 8 + r() * 30, 6 + r() * 20, r() * 3, 0, 7); ctx.fill(); }
      if (r() < 0.07) { ctx.strokeStyle = 'rgba(30,30,30,0.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); let x = tx * T + r() * T, y = ty * T + 3; ctx.moveTo(x, y); for (let s = 0; s < 8; s++) { x += (r() - 0.5) * 22; y += T / 8; ctx.lineTo(x, y); } ctx.stroke(); }
    }
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 22; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    ctx.putImageData(img, 0, 0);
    for (let k = 0; k < 120; k++) { // gum spots and grime
      ctx.fillStyle = `rgba(${r() < 0.5 ? '40,40,40' : '160,160,155'},${0.3 + r() * 0.4})`;
      ctx.beginPath(); ctx.arc(r() * w, r() * h, 1.5 + r() * 3, 0, 7); ctx.fill();
    }
  }, { repeat: [1, 1] });
}

function texConcrete() {
  return canvasTex(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h), d = img.data, r = rng(333), f = makeFbm(334, 4, 5);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = 100 + (f(x / w, y / h) - 0.5) * 50 + (r() - 0.5) * 18, i = (y * w + x) * 4;
      d[i] = v; d[i + 1] = v; d[i + 2] = v - 3; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(30,30,30,0.5)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 1); ctx.lineTo(w, 1); ctx.moveTo(1, 0); ctx.lineTo(1, h); ctx.stroke();
    for (let k = 0; k < 40; k++) { ctx.fillStyle = `rgba(25,25,22,${0.05 + r() * 0.12})`; ctx.beginPath(); ctx.ellipse(r() * w, r() * h, 10 + r() * 50, 6 + r() * 30, r() * 3, 0, 7); ctx.fill(); }
  }, { repeat: [1, 1] });
}

/** Granite kerb: top band (v 0.5..1) and face band (v 0..0.5); one stone per U unit, joint at u=0. */
function texKerb() {
  return canvasTex(512, 256, (ctx, w, h) => {
    const r = rng(444);
    ctx.fillStyle = '#9a9894'; ctx.fillRect(0, 0, w, 128);
    ctx.fillStyle = '#8a8884'; ctx.fillRect(0, 128, w, 128);
    const g = ctx.createLinearGradient(0, 128, 0, 256); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(20,18,15,0.55)');
    ctx.fillStyle = g; ctx.fillRect(0, 128, w, 128);
    for (let k = 0; k < 9000; k++) {
      const c = r() < 0.5 ? 40 + r() * 40 : 170 + r() * 70;
      ctx.fillStyle = `rgba(${c | 0},${c | 0},${c | 0},${0.5 + r() * 0.5})`;
      ctx.fillRect(r() * w, r() * h, 1 + r() * 2, 1 + r() * 2);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(0, 118, w, 8); // arris highlight
    ctx.fillStyle = '#2a2826'; ctx.fillRect(0, 0, 5, h); // joint
    ctx.fillStyle = 'rgba(30,25,20,0.35)'; for (let k = 0; k < 6; k++) ctx.fillRect(r() * w, 128 + r() * 100, 30 + r() * 80, 6 + r() * 20);
  }, { repeat: [1, 1] });
}

// Paint atlas (2048²). Regions in canvas px [x, y, w, h].
const ATL = 2048;
const R_STRIPE = [[0, 0, 128, 1024], [128, 0, 128, 1024], [256, 0, 128, 1024], [384, 0, 128, 1024]];
const R_TOMARE = [512, 0, 256, 1024];
const R_40 = [768, 0, 256, 1024], R_30 = [1024, 0, 256, 1024];
const R_AS = [1280, 0, 256, 1024], R_ASR = [1536, 0, 256, 1024], R_ASL = [1792, 0, 256, 1024];
const R_BIKE = [0, 1024, 256, 512];
const R_TLINE = [256, 1024, 256, 1024];
const R_TDOT = [512, 1024, 512, 512];
const R_DIG = d => [512 + (d - 1) * 128, 1536, 128, 256];
const R_DIAMOND = [1024, 1024, 256, 512], R_JOKO = [1280, 1024, 256, 512], R_BUSONLY = [1664, 1024, 384, 1024]; // v2

function texPaint() {
  return canvasTex(ATL, ATL, (ctx) => {
    const r = rng(1234);
    ctx.clearRect(0, 0, ATL, ATL);
    ctx.fillStyle = '#fff';
    // stripes (slightly ragged edges)
    for (const [x, y, w, h] of R_STRIPE) {
      ctx.beginPath(); ctx.moveTo(x + 4 + r() * 3, y);
      for (let t = 0; t <= h; t += 32) ctx.lineTo(x + 3 + r() * 4, y + t);
      for (let t = h; t >= 0; t -= 32) ctx.lineTo(x + w - 3 - r() * 4, y + t);
      ctx.fill();
    }
    // 止まれ (elongated, read from the driver's seat: 止 is farthest = top)
    const glyph = (txt, x, y, w, h, sy, size) => {
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.translate(x + w / 2, y + h / 2); ctx.scale(1, sy);
      ctx.font = `bold ${size}px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, 0, 0); ctx.restore();
    };
    ['止', 'ま', 'れ'].forEach((ch, k) => glyph(ch, 512, k * 340, 256, 340, 1.45, 228));
    glyph('40', 768, 0, 256, 1024, 3.6, 250);
    glyph('30', 1024, 0, 256, 1024, 3.6, 250);
    // arrows
    const head = (x, y, ang, s) => { // tip at (x,y), pointing along ang (0 = up)
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * 0.62, s); ctx.lineTo(s * 0.2, s); ctx.lineTo(s * 0.2, s * 1.05);
      ctx.lineTo(-s * 0.2, s * 1.05); ctx.lineTo(-s * 0.2, s); ctx.lineTo(-s * 0.62, s); ctx.closePath(); ctx.fill(); ctx.restore();
    };
    const shaft = (pts, wd) => { ctx.lineWidth = wd; ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let k = 2; k < pts.length; k += 2) ctx.lineTo(pts[k], pts[k + 1]); ctx.stroke(); };
    { const [x] = R_AS; shaft([x + 128, 1010, x + 128, 230], 50); head(x + 128, 20, 0, 220); }
    { const [x] = R_ASR; shaft([x + 90, 1010, x + 90, 260], 46); head(x + 90, 40, 0, 200);
      ctx.lineWidth = 42; ctx.beginPath(); ctx.moveTo(x + 90, 760); ctx.quadraticCurveTo(x + 90, 560, x + 175, 540); ctx.stroke(); head(x + 252, 532, Math.PI / 2, 120); }
    { const [x] = R_ASL; shaft([x + 166, 1010, x + 166, 260], 46); head(x + 166, 40, 0, 200);
      ctx.lineWidth = 42; ctx.beginPath(); ctx.moveTo(x + 166, 760); ctx.quadraticCurveTo(x + 166, 560, x + 81, 540); ctx.stroke(); head(x + 4, 532, -Math.PI / 2, 120); }
    // bicycle navigation mark: blue chevron above a white bicycle
    { const [x, y] = R_BIKE;
      ctx.fillStyle = '#1f62c9';
      ctx.beginPath(); ctx.moveTo(x + 128, y + 12); ctx.lineTo(x + 248, y + 170); ctx.lineTo(x + 248, y + 250); ctx.lineTo(x + 128, y + 110); ctx.lineTo(x + 8, y + 250); ctx.lineTo(x + 8, y + 170); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 14; ctx.lineCap = 'round';
      const cy = y + 410;
      ctx.beginPath(); ctx.arc(x + 128, cy - 66, 44, 0, 7); ctx.stroke(); // wheels (viewed lengthwise: stacked)
      ctx.beginPath(); ctx.arc(x + 128, cy + 66, 44, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + 128, cy - 66); ctx.lineTo(x + 100, cy); ctx.lineTo(x + 128, cy + 66); ctx.moveTo(x + 100, cy); ctx.lineTo(x + 150, cy - 20); ctx.lineTo(x + 128, cy - 66);
      ctx.moveTo(x + 90, cy - 30); ctx.lineTo(x + 166, cy - 30); ctx.stroke();
    }
    // tactile paving: guidance bars (4 tiles) and warning dots (2×2 tiles), coloured, shaded
    { const [x, y] = R_TLINE;
      for (let t = 0; t < 4; t++) {
        const ty = y + t * 256;
        ctx.fillStyle = '#7d5f0c'; ctx.fillRect(x, ty, 256, 256);
        ctx.fillStyle = '#d6a517'; ctx.fillRect(x + 3, ty + 3, 250, 250);
        for (let b = 0; b < 4; b++) {
          const bx = x + 34 + b * 58;
          ctx.fillStyle = '#9c760c'; ctx.fillRect(bx + 4, ty + 26, 28, 210);
          ctx.fillStyle = '#e9bb2c'; ctx.fillRect(bx, ty + 22, 26, 208);
          ctx.fillStyle = '#f6d46a'; ctx.fillRect(bx + 2, ty + 24, 7, 200);
        }
      }
    }
    { const [x, y] = R_TDOT;
      for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
        const ox = x + tx * 256, oy = y + ty * 256;
        ctx.fillStyle = '#7d5f0c'; ctx.fillRect(ox, oy, 256, 256);
        ctx.fillStyle = '#d6a517'; ctx.fillRect(ox + 3, oy + 3, 250, 250);
        for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) {
          const cx = ox + 32 + a * 48, cy = oy + 32 + b * 48;
          ctx.fillStyle = '#9c760c'; ctx.beginPath(); ctx.arc(cx + 3, cy + 3, 15, 0, 7); ctx.fill();
          ctx.fillStyle = '#e9bb2c'; ctx.beginPath(); ctx.arc(cx, cy, 15, 0, 7); ctx.fill();
          ctx.fillStyle = '#f8da78'; ctx.beginPath(); ctx.arc(cx - 5, cy - 5, 5, 0, 7); ctx.fill();
        }
      }
    }
    // v2: crossing-ahead diamond, 徐行 (slow), バス専用 (bus only) — read from the driver's seat, first character farthest
    { const [x, y, w, h] = R_DIAMOND; ctx.strokeStyle = '#fff'; ctx.lineWidth = 26; ctx.lineJoin = 'miter';
      ctx.beginPath(); ctx.moveTo(x + w / 2, y + 22); ctx.lineTo(x + w - 22, y + h / 2); ctx.lineTo(x + w / 2, y + h - 22); ctx.lineTo(x + 22, y + h / 2); ctx.closePath(); ctx.stroke(); }
    ctx.fillStyle = '#fff';
    ['徐', '行'].forEach((ch, k) => glyph(ch, R_JOKO[0], R_JOKO[1] + k * 256, 256, 256, 1.0, 236));
    ['バ', 'ス', '専', '用'].forEach((ch, k) => glyph(ch, R_BUSONLY[0], R_BUSONLY[1] + k * 256, 384, 256, 1.0, 250));
    // bay numbers
    ctx.fillStyle = '#fff';
    for (let dg = 1; dg <= 9; dg++) { const [x, y, w, h] = R_DIG(dg); glyph(String(dg), x, y, w, h, 1.7, 140); }
    // wear: punch holes and scuffs out of the white paint (not out of the coloured tactile/bike art)
    ctx.globalCompositeOperation = 'destination-out';
    const wear = (x, y, w, h, n, streak) => {
      for (let k = 0; k < n; k++) {
        ctx.fillStyle = `rgba(0,0,0,${0.1 + r() * 0.5})`;
        ctx.beginPath(); ctx.ellipse(x + r() * w, y + r() * h, 0.6 + r() * 1.8, 0.6 + r() * 1.6, r() * 3, 0, 7); ctx.fill();
      }
      for (let k = 0; k < streak; k++) {
        ctx.fillStyle = `rgba(0,0,0,${0.08 + r() * 0.22})`;
        ctx.fillRect(x + r() * w, y + r() * h, 3 + r() * 16, 60 + r() * 300);
      }
      const g = ctx.createRadialGradient(x + w * r(), y + h * r(), 2, x + w / 2, y + h / 2, h * 0.6);
      g.addColorStop(0, 'rgba(0,0,0,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    };
    R_STRIPE.forEach((s, k) => wear(s[0], s[1], s[2], s[3], 900 + k * 500, 6 + k * 4));
    for (const s of [R_TOMARE, R_40, R_30, R_AS, R_ASR, R_ASL]) wear(s[0], s[1], s[2], s[3], 1800, 10);
    wear(R_BIKE[0], R_BIKE[1], 256, 512, 500, 2);
    wear(512, 1536, 9 * 128, 256, 1600, 0);
    for (const s of [R_DIAMOND, R_JOKO]) wear(s[0], s[1], s[2], s[3], 900, 4);
    wear(R_BUSONLY[0], R_BUSONLY[1], R_BUSONLY[2], R_BUSONLY[3], 2400, 12);
    ctx.globalCompositeOperation = 'source-over';
  }, { aniso: 8 });
}

/** Metal atlas 512²: manhole (TL), grate (TR), painted steel (BL), coin-lot lock plate (BR). */
function texMetal() {
  return canvasTex(512, 512, (ctx) => {
    const r = rng(2024);
    // manhole cover — invented ward emblem: a lantern 灯 in a ring of interlocking camellia petals
    { const cx = 128, cy = 128;
      ctx.fillStyle = '#26241f'; ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = '#3d3a34'; ctx.beginPath(); ctx.arc(cx, cy, 126, 0, 7); ctx.fill();
      ctx.strokeStyle = '#6c665b'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(cx, cy, 119, 0, 7); ctx.stroke();
      ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, 104, 0, 7); ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, 102, 0, 7); ctx.clip();
      ctx.strokeStyle = '#5f594f'; ctx.lineWidth = 3;
      for (let y = -6; y < 8; y++) for (let x = -6; x < 8; x++) { // hex non-slip pattern
        const hx = cx + x * 26 + (y & 1) * 13, hy = cy + y * 22.5;
        ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + Math.PI / 6; ctx.lineTo(hx + Math.cos(a) * 11, hy + Math.sin(a) * 11); } ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = '#3d3a34'; ctx.beginPath(); ctx.arc(cx, cy, 52, 0, 7); ctx.fill();
      ctx.fillStyle = '#6f695e';
      for (let k = 0; k < 5; k++) { const a = k * Math.PI * 2 / 5; ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * 34, cy + Math.sin(a) * 34, 18, 11, a, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#2b2924'; ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7); ctx.fill();
      ctx.fillStyle = '#7a7366'; ctx.font = `bold 30px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('灯', cx, cy + 1);
      ctx.font = `bold 15px ${JP_FONT}`; ctx.fillText('下 水', cx, cy + 80); ctx.fillText('AKARI', cx, cy - 80);
      for (let k = 0; k < 2500; k++) { ctx.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '150,140,120'},${r() * 0.25})`; ctx.fillRect(r() * 256, r() * 256, 2, 2); }
    }
    // drain grate
    { ctx.fillStyle = '#4a4740'; ctx.fillRect(256, 0, 256, 256);
      ctx.fillStyle = '#0b0b0b'; for (let k = 0; k < 9; k++) ctx.fillRect(256 + 22, 16 + k * 26, 212, 13);
      ctx.fillStyle = '#5c584f'; ctx.fillRect(256 + 124, 10, 8, 236);
      for (let k = 0; k < 1500; k++) { ctx.fillStyle = `rgba(${r() < 0.6 ? '60,40,20' : '0,0,0'},${r() * 0.3})`; ctx.fillRect(256 + r() * 256, r() * 256, 2, 2); }
    }
    // painted steel
    { ctx.fillStyle = '#80868e'; ctx.fillRect(0, 256, 256, 256);
      for (let k = 0; k < 3000; k++) { ctx.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * 0.07})`; ctx.fillRect(r() * 256, 256 + r() * 256, 3, 3); } }
    // lock plate: steel with yellow/black chevrons
    { ctx.fillStyle = '#55585c'; ctx.fillRect(256, 256, 256, 256);
      ctx.save(); ctx.beginPath(); ctx.rect(276, 300, 216, 168); ctx.clip();
      ctx.fillStyle = '#e2b300'; ctx.fillRect(276, 300, 216, 168);
      ctx.fillStyle = '#151515'; for (let k = -6; k < 10; k++) { ctx.beginPath(); ctx.moveTo(276 + k * 40, 300); ctx.lineTo(296 + k * 40, 300); ctx.lineTo(296 + k * 40 + 168, 468); ctx.lineTo(276 + k * 40 + 168, 468); ctx.fill(); }
      ctx.restore(); }
  }, { aniso: 8 });
}
const UV_MANHOLE = [0.25, 0.75, 0.245];
const UV_GRATE = [0.53, 0.53, 0.97, 0.97];
const UV_STEEL = [0.05, 0.05, 0.45, 0.45];
const UV_LOCK = [0.55, 0.05, 0.95, 0.45];

/** Emissive canvas 1024×512: coin-parking board (left 768) and lamp-head white (right). */
function texSign() {
  return canvasTex(1024, 512, (ctx) => {
    ctx.fillStyle = '#f7c600'; ctx.fillRect(0, 0, 768, 512);
    ctx.fillStyle = '#ffd92e'; ctx.fillRect(10, 10, 748, 492);
    ctx.fillStyle = '#16307a'; ctx.fillRect(28, 28, 230, 300);
    ctx.fillStyle = '#fff'; ctx.font = `bold 270px Helvetica, Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('P', 143, 186);
    ctx.fillStyle = '#141414'; ctx.font = `bold 92px ${JP_FONT}`; ctx.textAlign = 'left'; ctx.fillText('ヨルパーク', 282, 96);
    ctx.fillStyle = '#d4121e'; ctx.font = `bold 118px Helvetica, Arial, sans-serif`; ctx.fillText('24h', 290, 230);
    ctx.fillStyle = '#141414'; ctx.font = `bold 34px ${JP_FONT}`; ctx.fillText('YORU PARK', 520, 236);
    ctx.fillStyle = '#16307a'; ctx.fillRect(28, 350, 712, 4);
    ctx.fillStyle = '#141414'; ctx.font = `bold 46px ${JP_FONT}`;
    ctx.fillText('30分 ¥220', 40, 404); ctx.font = `bold 38px ${JP_FONT}`; ctx.fillText('夜間最大 ¥900（20時〜8時）', 40, 466);
    ctx.fillStyle = '#0d8f3a'; ctx.fillRect(560, 368, 180, 124);
    ctx.fillStyle = '#eaffef'; ctx.font = `bold 100px ${JP_FONT}`; ctx.textAlign = 'center'; ctx.fillText('空', 650, 432);
    // lamp head
    const g = ctx.createLinearGradient(768, 0, 1024, 0); g.addColorStop(0, '#ffd9a0'); g.addColorStop(0.5, '#fff3dc'); g.addColorStop(1, '#ffd9a0');
    ctx.fillStyle = g; ctx.fillRect(768, 0, 256, 256);
    ctx.fillStyle = '#1a1a1c'; ctx.fillRect(768, 256, 256, 256);
  }, { aniso: 4 });
}
const UV_BOARD = [0, 0, 0.75, 1];
const UV_LAMP = [0.78, 0.55, 0.98, 0.95];

function texGlow() {
  return canvasTex(128, 128, (ctx, w) => {
    const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, w);
  }, { aniso: 1 });
}

// ───────────────────────── materials ─────────────────────────
let M = null;
const wetU = { value: 0.9 };
const waterU = { uTime: { value: 0 }, uNight: { value: 1 } };

/** Patch a ground material with the two-scale macro (patches, cracks, stains, puddles). Idempotent and chain-safe. */
function patchMacro(mat, macro, key, opts) {
  const mine = (sh) => {
    if (sh.vertexShader.includes('vGXZ')) return;
    sh.uniforms.tMacro = { value: macro }; sh.uniforms.uGWet = wetU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGXZ;\nuniform sampler2D tMacro;\nuniform float uGWet;')
      .replace('#include <map_fragment>', `#include <map_fragment>
  vec4 gMa = texture2D(tMacro, vGXZ * ${(1 / MACRO_S).toFixed(6)});
  vec4 gMb = texture2D(tMacro, vGXZ * ${(1 / (MACRO_S * 2.71)).toFixed(6)} + vec2(0.37, 0.61));
  float gPud = max(gMa.g, gMb.g * 0.8);
  diffuseColor.rgb *= clamp(gMa.r * 2.0, 0.25, 1.7) * (0.82 + gMb.r * 0.36);
  diffuseColor.rgb *= mix(1.0, 0.72, gPud * uGWet);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor *= mix(1.0, 0.72, uGWet);
  roughnessFactor = mix(roughnessFactor, 0.08, gPud * uGWet);`);
  };
  mat.onBeforeCompile = mine;
  mat.customProgramCacheKey = () => 'ground-' + key;
  applyWetReflection(mat, opts);
  if (mat.onBeforeCompile !== mine) {
    const theirs = mat.onBeforeCompile;
    mat.onBeforeCompile = function (sh, r) { mine(sh, r); theirs.call(this, sh, r); };
  }
  const k2 = mat.customProgramCacheKey;
  if (k2 && k2() !== 'ground-' + key) { mat.customProgramCacheKey = () => 'ground-' + key + '|' + k2(); }
  return mat;
}

/** v2: puddles collect along the kerbs. The road geometry carries aPud (1 at the kerb, 0 a metre out); after the wet-road
 *  patch has run, raise its puddle mask there (patchy, by noise) so the gutters mirror the signs. Skipped cleanly when
 *  the wet patch is missing. */
function gutterPuddles(mat) {
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = function (sh, rr) {
    if (prev) prev.call(this, sh, rr);
    const hook = 'roughnessFactor = mix(roughnessFactor, 0.05, wetPud);';
    if (!sh.fragmentShader.includes(hook) || !sh.fragmentShader.includes('yk_noise')) return;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPud;\nvarying float vPud;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPud = aPud;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPud;')
      .replace(hook, `{
    float gpN = yk_noise(vWetWorld.xz * vec2(0.23, 0.23)) * 0.7 + yk_noise(vWetWorld.xz * 1.1) * 0.3;
    float gp = smoothstep(0.32, 0.5, vPud * (0.35 + gpN)) * wetAmt;
    if (gp > wetPud) { diffuseColor.rgb *= mix(1.0, 0.75, gp - wetPud); wetPud = gp; }
  }
  ` + hook);
  };
  mat.customProgramCacheKey = () => pk + '|gutterPud';
  mat.needsUpdate = true;
}

/** Additive light pools / glow quads: no fog (fog turns additive quads into pale blobs) and fade out with view distance. */
function fadeFar(mat, near, far) {
  mat.fog = false;
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, rr) => {
    if (prev) prev.call(mat, sh, rr);
    sh.vertexShader = 'varying float vFadeD;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vFadeD = -mvPosition.z;');
    sh.fragmentShader = 'varying float vFadeD;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.rgb *= 1.0 - smoothstep(' + near.toFixed(1) + ', ' + far.toFixed(1) + ', vFadeD);');
  };
  mat.customProgramCacheKey = () => pk + '|fadeFar' + near + '_' + far;
  mat.needsUpdate = true;
  return mat;
}
function makeMaterials() {
  const tAsph = texAsphalt(), tMacro = texMacro(), tPaver = texPaver(), tConc = texConcrete(), tKerb = texKerb();
  const tPaint = texPaint(), tMetal = texMetal(), tSign = texSign(), tGlow = texGlow();
  const road = new THREE.MeshStandardMaterial({ map: tAsph, bumpMap: tAsph, bumpScale: 1.2, roughness: 0.82, metalness: 0, vertexColors: true });
  patchMacro(road, tMacro, 'road', { strength: 1, puddles: 0.7 });
  gutterPuddles(road);
  const paver = new THREE.MeshStandardMaterial({ map: tPaver, bumpMap: tPaver, bumpScale: 1.0, roughness: 0.8, metalness: 0, vertexColors: true });
  patchMacro(paver, tMacro, 'paver', { strength: 0.6, puddles: 0.3 });
  const concrete = new THREE.MeshStandardMaterial({ map: tConc, roughness: 0.88, metalness: 0, vertexColors: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const kerb = new THREE.MeshStandardMaterial({ map: tKerb, roughness: 0.62, metalness: 0, vertexColors: true });
  const paint = new THREE.MeshStandardMaterial({ map: tPaint, roughness: 0.5, metalness: 0, vertexColors: true, transparent: true,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const metal = new THREE.MeshStandardMaterial({ map: tMetal, roughness: 0.42, metalness: 0.55, vertexColors: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
  const metalProps = new THREE.MeshStandardMaterial({ map: tMetal, roughness: 0.45, metalness: 0.5, vertexColors: true });
  const emissive = new THREE.MeshBasicMaterial({ map: tSign, color: 0xffffff });
  const glow = new THREE.MeshBasicMaterial({ map: tGlow, vertexColors: true, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
  fadeFar(glow, 55, 150);
  const water = makeWaterMaterial();
  return { road, paver, concrete, kerb, paint, metal, metalProps, emissive, glow, water };
}

function makeWaterMaterial() {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uNight: { value: 1 } }]),
    vertexShader: `
      #include <common>
      #include <fog_pars_vertex>
      varying vec3 vW;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime, uNight;
      varying vec3 vW;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
      float wav(vec2 p) {
        float t = uTime;
        return vn(p * vec2(0.22, 1.5) + vec2(0.0, t * 0.45)) * 0.55 + vn(p * vec2(0.6, 3.2) - vec2(t * 0.1, t * 0.8)) * 0.3
             + vn(p * vec2(1.8, 6.0) + vec2(t * 0.3, -t * 1.2)) * 0.15;
      }
      void main() {
        vec2 p = vW.xz; float e = 0.05;
        float hx = wav(p + vec2(e, 0.0)) - wav(p - vec2(e, 0.0));
        float hz = wav(p + vec2(0.0, e)) - wav(p - vec2(0.0, e));
        vec3 N = normalize(vec3(-hx * 1.6, 1.0, -hz * 1.6));
        vec3 V = normalize(cameraPosition - vW);
        float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        // long vertical streaks of reflected city light (run along z, toward the viewer), broken into ripple dashes
        float sx = p.x * 0.35 + N.x * 1.4;
        float col = floor(sx), fx = fract(sx);
        float rn = h21(vec2(col, 7.3));
        float on = step(0.6, rn);
        float wdt = 0.08 + 0.18 * h21(vec2(col, 1.9));
        float strip = smoothstep(wdt, 0.0, abs(fx - 0.5));
        vec3 lc = rn > 0.93 ? vec3(1.0, 0.18, 0.55) : rn > 0.86 ? vec3(0.2, 0.85, 1.0) : rn > 0.8 ? vec3(1.0, 0.3, 0.2) : rn > 0.75 ? vec3(0.5, 1.0, 0.6) : vec3(1.0, 0.72, 0.42);
        float along = smoothstep(0.3, 0.7, vn(vec2(col * 3.7, p.y * 0.04 + rn * 9.0)));
        float dash = smoothstep(0.42, 0.8, vn(vec2(p.x * 0.5 + N.x * 2.0, p.y * 2.6 + uTime * 0.9)));
        float far = smoothstep(262.0, 305.0, p.y) * 0.7 + 0.3;
        vec3 streak = lc * on * strip * along * dash * far * (0.25 + fres * 1.2) * uNight * 0.9;
        vec3 sky = mix(vec3(0.008, 0.011, 0.02), vec3(0.04, 0.045, 0.075), fres);
        vec3 base = vec3(0.003, 0.005, 0.008) + sky;
        float glint = pow(max(N.x * 0.7 + 0.71, 0.0), 80.0) * 0.12;
        gl_FragColor = vec4(base + streak + vec3(glint) * uNight, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// ───────────────────────── road surface ─────────────────────────
const uvAsph = (x, z) => [x / ASPH_S, z / ASPH_S];
const uvPaver = (x, z) => [x / PAVER_S, z / PAVER_S];
const uvConc = (x, z) => [x / CONC_S, z / CONC_S];

function laneCentres(rd) {
  if (rd.cls === 'avenue') return [-5.7, -2.2, 2.2, 5.7];
  const o = rd.w * 0.25; return [-o, o];
}
function lateralBreaks(rd) {
  const hw = rd.hw, L = [{ o: -hw, f: 1.08 }, { o: -hw + 0.7, f: 1.0 }, { o: hw - 0.7, f: 1.0 }, { o: hw, f: 1.08 }];
  for (const c of laneCentres(rd)) for (const t of [c - 0.78, c + 0.78]) {
    L.push({ o: t - 0.42, f: 1.0 }, { o: t, f: 0.74 }, { o: t + 0.42, f: 1.0 });
  }
  L.sort((a, b) => a.o - b.o);
  const out = [];
  for (const p of L) {
    if (p.o < -hw - 1e-6 || p.o > hw + 1e-6) continue;
    const last = out[out.length - 1];
    if (last && p.o - last.o < 0.08) { last.f = Math.min(last.f, p.f); continue; }
    out.push({ ...p });
  }
  return out;
}

function buildRoads(B, r) {
  const tmp = new THREE.Color();
  // segments between intersection boxes
  const seg = (rd, along, s0, s1) => {
    const lats = lateralBreaks(rd), rows = Math.max(2, Math.ceil((s1 - s0) / 3.5) + 1), base = B.vc;
    const colF = lats.map(() => 0.94 + 0.1 * r());
    for (let k = 0; k < rows; k++) {
      const s = s0 + (s1 - s0) * k / (rows - 1), rowF = 0.93 + 0.12 * r();
      for (let l = 0; l < lats.length; l++) {
        const x = along === 'z' ? rd.c + lats[l].o : s, z = along === 'z' ? s : rd.c + lats[l].o;
        const f = lats[l].f * rowF * colF[l] * (0.97 + 0.06 * r());
        tmp.setScalar(f);
        const uv = uvAsph(x, z), ed = rd.hw - Math.abs(lats[l].o); // distance from the kerb
        B.pv = ed < 0.05 ? 1 : ed < 0.75 ? 0.45 : 0; // gutter puddles (aPud), shaped by noise in the shader
        B.v(x, 0, z, 0, 1, 0, uv[0], uv[1], tmp);
      }
    }
    B.gridIdx(base, rows, lats.length);
    B.pv = 0;
  };
  for (const rd of XROADS) for (let j = 0; j < ZROADS.length - 1; j++) seg(rd, 'z', ZROADS[j].c + ZROADS[j].hw, ZROADS[j + 1].c - ZROADS[j + 1].hw);
  for (const rd of ZROADS) for (let i = 0; i < XROADS.length - 1; i++) seg(rd, 'x', XROADS[i].c + XROADS[i].hw, XROADS[i + 1].c - XROADS[i + 1].hw);
  // intersection boxes (4×4 grid with a darker, polished centre)
  for (const n of NODES) {
    const N = 5, base = B.vc;
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
      const x = n.x - n.hx + (2 * n.hx) * b / (N - 1), z = n.z - n.hz + (2 * n.hz) * a / (N - 1);
      const edge = a === 0 || b === 0 || a === N - 1 || b === N - 1;
      tmp.setScalar((edge ? 0.98 : 0.84) * (0.94 + 0.1 * r()));
      const uv = uvAsph(x, z); B.v(x, 0, z, 0, 1, 0, uv[0], uv[1], tmp);
    }
    B.gridIdx(base, N, N);
  }
}

// ───────────────────────── paint ─────────────────────────
const C_WHITE = new THREE.Color(0xe4e4dc), C_YELLOW = new THREE.Color(0xe8a21a), C_TACT = grey(0.8), C_ART = grey(0.85);
function regionUV(R) { return [R[0] / ATL, 1 - (R[1] + R[3]) / ATL, (R[0] + R[2]) / ATL, 1 - R[1] / ATL]; }
/** Upright decal: centre (cx,cz), forward (fx,fz) = canvas top, length L along f, width W. vFrac crops the region from the bottom. */
function decal(B, cx, cz, fx, fz, L, W, y, R, col, vFrac = 1) {
  const [u0, v0, u1, v1full] = regionUV(R), v1 = v0 + (v1full - v0) * vFrac;
  const lx = fz, lz = -fx, hl = L / 2, hw = W / 2;
  const P = [
    [cx - fx * hl + lx * hw, y, cz - fz * hl + lz * hw], // back-left
    [cx - fx * hl - lx * hw, y, cz - fz * hl - lz * hw], // back-right
    [cx + fx * hl - lx * hw, y, cz + fz * hl - lz * hw], // front-right
    [cx + fx * hl + lx * hw, y, cz + fz * hl + lz * hw], // front-left
  ];
  B.quad(P, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], col, UP);
}
let paintRng = null;
/** Painted line from (x0,z0) to (x1,z1), width w, chunked so the worn stripe texture keeps its scale. */
function line(B, x0, z0, x1, z1, w, col, y = 0.012, chunk = 4, R = null) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz); if (len < 0.05) return;
  const fx = dx / len, fz = dz / len;
  for (let s = 0; s < len - 1e-4; s += chunk) {
    const c = Math.min(chunk, len - s), m = s + c / 2;
    decal(B, x0 + fx * m, z0 + fz * m, fx, fz, c, w, y, R || R_STRIPE[(paintRng() * 4) | 0], col, c / chunk);
  }
}
const ep = (e, s, lat) => [e.ax + e.dx * s + e.lx * lat, e.az + e.dz * s + e.lz * lat];

function buildPaint(P) {
  paintRng = rng(4242);
  const r = paintRng;
  const garage = blockIJ(5, 4), gx0 = XROADS[5].c + 0.4, gx1 = garage.x0 - 0.45, gz0 = garage.cz - 5, gz1 = garage.cz + 5;
  const inGarageBox = (x, z) => x > gx0 - 0.5 && x < gx1 + 0.5 && z > gz0 - 1 && z < gz1 + 1;
  for (const e of EDGES) {
    const rd = e.road, hw = rd.hw, len = e.len, f = [e.dx, e.dz];
    const L = (s0, s1, lat, w, col) => { const a = ep(e, s0, lat), b = ep(e, s1, lat); line(P, a[0], a[1], b[0], b[1], w, col); };
    // centre lines, once per undirected segment
    if (e.dx + e.dz > 0) {
      if (rd.cls === 'avenue') { L(5.4, len - 5.4, 0.2, 0.15, C_YELLOW); L(5.4, len - 5.4, -0.2, 0.15, C_YELLOW); }
      else if (rd.cls === 'street') L(5.4, len - 5.4, 0, 0.15, C_YELLOW);
    }
    // edge line on this direction's kerb side
    const edgeLat = rd.cls === 'avenue' ? 7.65 : rd.cls === 'street' ? 3.95 : 2.8;
    L(5.4, len - 5.4, edgeLat, 0.15, C_WHITE);
    // avenue lane divider: dashed 5/5, solid on the last 30 m before the stop line
    if (rd.cls === 'avenue') {
      for (let s = 7; s + 5 < len - 36; s += 10) L(s, s + 5, 3.95, 0.15, C_WHITE);
      L(len - 36, len - STOP_BACK - 0.1, 3.95, 0.15, C_WHITE);
    }
    // stop line
    { const s = len - STOP_BACK + 0.225, a = ep(e, s, 0.12), b = ep(e, s, hw - 0.3); line(P, a[0], a[1], b[0], b[1], 0.45, C_WHITE); }
    // 止まれ on lanes
    if (rd.cls === 'lane') { const [x, z] = ep(e, len - STOP_BACK - 3.4, hw / 2); decal(P, x, z, f[0], f[1], 4.8, 1.7, 0.012, R_TOMARE, C_WHITE); }
    // speed numbers
    if (rd.cls !== 'lane') {
      const R = rd.cls === 'avenue' ? R_40 : R_30;
      const lats = rd.cls === 'avenue' ? [2.2, 5.7] : [hw / 2];
      for (const lat of lats) { const [x, z] = ep(e, 19, lat); decal(P, x, z, f[0], f[1], 4.6, 1.5, 0.012, R, C_WHITE); }
    }
    // turn arrows on avenues (left-hand traffic: inner lane straight/right, outer lane straight/left)
    if (rd.cls === 'avenue') {
      for (const s of [len - STOP_BACK - 11, len - STOP_BACK - 38]) {
        let [x, z] = ep(e, s, 2.2); decal(P, x, z, f[0], f[1], 5, 1.6, 0.012, R_ASR, C_WHITE);
        [x, z] = ep(e, s, 5.7); decal(P, x, z, f[0], f[1], 5, 1.6, 0.012, R_ASL, C_WHITE);
      }
    }
    // blue bicycle navigation marks along street edges
    if (rd.cls === 'street') {
      for (let s = 30; s < len - STOP_BACK - 6; s += 14) {
        const [x, z] = ep(e, s, 3.3); if (inGarageBox(x, z)) continue;
        decal(P, x, z, f[0], f[1], 1.5, 0.75, 0.012, R_BIKE, C_ART);
      }
    }
  }
  // v2 road text, tar seams, old markings (own random stream: the v1 paint above keeps its look)
  { const r2 = rng(5151), TAR = grey(0.05), GHOST = grey(0.34);
    for (const e of EDGES) {
      const rd = e.road, hw = rd.hw, len = e.len, f = [e.dx, e.dz], stopS = len - STOP_BACK;
      const lats = rd.cls === 'avenue' ? [2.2, 5.7] : [hw / 2];
      const okS = (s, half) => s - half > 8 && s + half < stopS - 2 && (rd.cls === 'lane' || Math.abs(s - 19) > half + 2.6)
        && (rd.cls !== 'avenue' || (Math.abs(s - (stopS - 11)) > half + 2.6 && Math.abs(s - (stopS - 38)) > half + 2.6));
      // crossing-ahead diamonds on streets and avenues
      if (rd.cls !== 'lane') for (const s of [stopS - 24, stopS - 50]) { if (!okS(s, 1.8)) continue; for (const lat of lats) { const [x, z] = ep(e, s, lat); decal(P, x, z, f[0], f[1], 3.6, 1.35, 0.012, R_DIAMOND, C_WHITE); } }
      // 徐行 mid-block on lanes
      if (rd.cls === 'lane' && len > 40) {
        // round 3: keep the text off the tower zebra on Suzu Lane (and its diamonds)
        const Z = towerZebra(), clearZ = (x, z) => !Z || Math.abs(x - Z.rd.c) > Z.rd.hw + 1 || Math.abs(z - Z.z) > 20;
        for (const k of [0.45, 0.2, 0.75]) { const s = len * k; if (!okS(s, 1.6)) continue; const [x, z] = ep(e, s, hw / 2); if (!clearZ(x, z)) continue; decal(P, x, z, f[0], f[1], 3.2, 1.5, 0.012, R_JOKO, C_WHITE); break; }
      }
      // バス専用 in the kerb lane of some avenue blocks, with the solid lane line beside it
      if (rd.cls === 'avenue' && r2() < 0.45) {
        const s = (22 + stopS - 41) / 2; if (okS(s, 3.2)) { const [x, z] = ep(e, s, 5.7); decal(P, x, z, f[0], f[1], 6.2, 2.2, 0.012, R_BUSONLY, C_WHITE); }
      }
      // ghost of an older stop line (repainted 1.3 m further forward)
      if (r2() < 0.4) { const s = stopS + 0.225 - 1.3, a = ep(e, s, 0.4), b = ep(e, s, hw - 0.5); line(P, a[0], a[1], b[0], b[1], 0.4, GHOST, 0.011); }
      // tar seams: along the paving joints (beside the centre line, at avenue lane joints), broken and wavy
      if (rd.cls !== 'lane') {
        const seamLats = rd.cls === 'avenue' ? [3.75, 0.55] : [e.dx + e.dz > 0 ? 0.32 : -1];
        for (const lat of seamLats) {
          if (lat < 0) continue;
          let s = 6;
          while (s < len - 6) {
            const run = rand(r2, 3, 11), wob = rand(r2, -0.08, 0.08);
            if (r2() < 0.75) { const a = ep(e, s, lat + wob), b = ep(e, Math.min(s + run, len - 6), lat - wob); line(P, a[0], a[1], b[0], b[1], 0.06 + r2() * 0.04, TAR, 0.0105, 4); }
            s += run + rand(r2, 0.5, 6);
          }
        }
      }
      // short transverse crack-seal lines across the lane
      for (let k = 0, n = randInt(r2, 0, 3); k < n; k++) {
        const s = rand(r2, 8, len - 10), sk = rand(r2, -0.6, 0.6), a = ep(e, s, 0.4), b = ep(e, s + sk, hw - 0.6);
        line(P, a[0], a[1], b[0], b[1], 0.05, TAR, 0.0105, 4);
      }
    }
  }
  // crosswalks (zebras exactly on the layout's centre lines), tactile pads at their mouths
  const bar = 0.45, pitch = 0.9;
  for (const n of NODES) {
    const cws = crosswalks(n);
    for (const cw of cws) {
      const dx = cw.bx - cw.ax, dz = cw.bz - cw.az, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
      const px = -uz, pz = ux; // bars run perpendicular to the walking direction
      if (cw.axis === 'diag') {
        const second = cw.ax > cw.bx;
        for (let t = 1.9; t < len - 1.9; t += pitch) {
          if (second && Math.abs(t - len / 2) < 2.4) continue;
          decal(P, cw.ax + ux * t, cw.az + uz * t, px, pz, CW_W, bar, 0.013, R_STRIPE[(r() * 4) | 0], C_WHITE);
        }
        continue;
      }
      const nb = Math.floor((len - 0.8 + bar) / pitch), t0 = len / 2 - (nb - 1) * pitch / 2;
      for (let k = 0; k < nb; k++) { const t = t0 + k * pitch; decal(P, cw.ax + ux * t, cw.az + uz * t, px, pz, CW_W, bar, 0.012, R_STRIPE[(r() * 4) | 0], C_WHITE); }
      for (const end of [[cw.ax, cw.az, -ux, -uz], [cw.bx, cw.bz, ux, uz]]) {
        const [ex, ez, ox, oz] = end, cx = ex + ox * 0.55, cz = ez + oz * 0.55;
        if (surfaceAt(cx, cz) !== 'sidewalk') continue;
        for (const q of [-0.9, -0.3, 0.3, 0.9]) decal(P, cx - oz * q, cz + ox * q, ox, oz, 0.6, 0.6, CURB + 0.006, R_TDOT, C_TACT);
        const a0 = 0.85, a1 = 1.75; // link to the guidance line along the sidewalk centre
        line(P, ex + ox * a0, ez + oz * a0, ex + ox * a1, ez + oz * a1, 0.3, C_TACT, CURB + 0.006, 1.2, R_TLINE);
      }
    }
    if (n.scramble) {
      const { x, z, hx, hz } = n, i = 0.35;
      line(P, x - hx + i, z - hz + i, x + hx - i, z - hz + i, 0.3, C_WHITE, 0.013);
      line(P, x - hx + i, z + hz - i, x + hx - i, z + hz - i, 0.3, C_WHITE, 0.013);
      line(P, x - hx + i, z - hz + i, x - hx + i, z + hz - i, 0.3, C_WHITE, 0.013);
      line(P, x + hx - i, z - hz + i, x + hx - i, z + hz - i, 0.3, C_WHITE, 0.013);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = x + sx * (hx + 0.75), cz = z + sz * (hz + 0.75);
        decal(P, cx, cz, 0, 1, 0.6, 0.6, CURB + 0.006, R_TDOT, C_TACT);
      }
    }
  }
  // yellow box at the body-shop driveway
  { const y = 0.013, w = 0.2;
    line(P, gx0, gz0, gx1, gz0, w, C_YELLOW, y); line(P, gx0, gz1, gx1, gz1, w, C_YELLOW, y);
    line(P, gx0, gz0, gx0, gz1, w, C_YELLOW, y); line(P, gx1, gz0, gx1, gz1, w, C_YELLOW, y);
    line(P, gx0, gz0, gx1, gz1, w, C_YELLOW, y); line(P, gx1, gz0, gx0, gz1, w, C_YELLOW, y);
    const zm = (gz0 + gz1) / 2; line(P, gx0, zm - 2.5, gx1, zm + 2.5, w, C_YELLOW, y); line(P, gx1, zm - 2.5, gx0, zm + 2.5, w, C_YELLOW, y);
  }
  // tactile guidance line along the centre of every block's sidewalk
  const tl = (x0, z0, x1, z1) => line(P, x0, z0, x1, z1, 0.3, C_TACT, CURB + 0.006, 1.2, R_TLINE);
  for (const b of BLOCKS) {
    const o = SW / 2 + 0.1;
    tl(b.x0 + o, b.z0 + o, b.x1 - o, b.z0 + o); tl(b.x0 + o, b.z1 - o, b.x1 - o, b.z1 - o);
    tl(b.x0 + o, b.z0 + o + 0.15, b.x0 + o, b.z1 - o - 0.15); tl(b.x1 - o, b.z0 + o + 0.15, b.x1 - o, b.z1 - o - 0.15);
  }
  // perimeter + promenade guidance lines
  { const o = BOUND.x1 + 0.2 + 1.7;
    tl(-o, -o, o, -o); tl(-o, -o + 0.15, -o, BOUND.z1 + 2.2); tl(o, -o + 0.15, o, BOUND.z1 + 2.2); tl(-o, BOUND.z1 + 2.2, o, BOUND.z1 + 2.2); }
  towerPaint(P, tl);
}

// ───────────────────────── round 3: the Tokyo Tower block ─────────────────────────
/** The zebra across Suzu Lane (tower lot east edge → the park's west gate), its crossing-ahead diamonds, tactile pads
 *  at both mouths, and a tactile branch from the north pavement's guidance line into the tower entrance. */
function towerZebra() {
  const S = layout.TOWER_SITE; if (!S || !Number.isFinite(S.cz)) return null;
  const tb = BLOCKS[S.block]; if (!tb) return null;
  const rd = XROADS[tb.i + 1], pb = BLOCKS.find(b => b.i === tb.i + 1 && b.j === tb.j);
  if (!rd || !pb) return null;
  return { z: S.cz, ax: tb.x1, bx: pb.x0, rd, tb, pb };
}
function towerPaint(P, tl) {
  const Z = towerZebra(); if (!Z) return;
  const S = layout.TOWER_SITE, bar = 0.45, pitch = 0.9, len = Z.bx - Z.ax;
  const nb = Math.floor((len - 0.8 + bar) / pitch), t0 = len / 2 - (nb - 1) * pitch / 2;
  for (let k = 0; k < nb; k++) decal(P, Z.ax + t0 + k * pitch, Z.z, 0, 1, CW_W, bar, 0.014, R_STRIPE[k & 3], C_WHITE);
  // crossing-ahead diamonds, one per approach in its own (left-hand) lane
  for (const [dz, side] of [[-16, 1], [16, -1]]) decal(P, Z.rd.c + side * Z.rd.hw * 0.5, Z.z + dz, 0, 1, 3.0, 1.15, 0.0125, R_DIAMOND, C_WHITE);
  // tactile pads at both mouths + links to the pavement guidance lines
  for (const [ex, ox] of [[Z.ax, -1], [Z.bx, 1]]) {
    const cx = ex + ox * 0.55;
    for (const q of [-0.9, -0.3, 0.3, 0.9]) decal(P, cx, Z.z + q, ox, 0, 0.6, 0.6, CURB + 0.006, R_TDOT, C_TACT);
    tl(ex + ox * 0.85, Z.z, ex + ox * 1.75, Z.z);
  }
  // tower entrance: branch from the north pavement guidance line to the lot edge, warning dots at the plaza
  const zg = Z.tb.z0 + SW / 2 + 0.1 + 0.15;
  tl(S.cx, zg, S.cx, S.z0 - 0.75);
  for (const q of [-0.9, -0.3, 0.3, 0.9]) decal(P, S.cx + q, S.z0 - 0.4, 0, 1, 0.6, 0.6, CURB + 0.006, R_TDOT, C_TACT);
}
/** Kerb ramps (dropped kerb) at every crosswalk mouth on block b and at the tower zebra. Same units as the lot ramps. */
function crossRamps(b, ramps, k) {
  const h = CW_W / 2 + 0.15, near = (a, c) => Math.abs(a - c) < 0.35;
  const add = (x, z) => {
    if (near(z, b.z0) && x > b.x0 && x < b.x1) ramps.n.push([x - h - b.x0, x + h - b.x0]);
    else if (near(z, b.z1) && x > b.x0 && x < b.x1) ramps.s.push([x - h - b.x0, x + h - b.x0]);
    else if (near(x, b.x0) && z > b.z0 && z < b.z1) ramps.w.push([z - h - b.z0 - k, z + h - b.z0 - k]);
    else if (near(x, b.x1) && z > b.z0 && z < b.z1) ramps.e.push([z - h - b.z0 - k, z + h - b.z0 - k]);
  };
  for (const n of NODES) {
    if (n.x < b.x0 - 40 || n.x > b.x1 + 40 || n.z < b.z0 - 40 || n.z > b.z1 + 40) continue;
    for (const cw of crosswalks(n)) { if (cw.axis === 'diag') continue; add(cw.ax, cw.az); add(cw.bx, cw.bz); }
  }
  const Z = towerZebra();
  if (Z && (b === Z.tb || b === Z.pb)) add(b === Z.tb ? Z.ax : Z.bx, Z.z);
}

// ───────────────────────── sidewalks, kerbs, gutters, grates, manholes ─────────────────────────
/** Kerb run along the edge line (ax,az)→(bx,bz); (ix,iz) = unit vector into the raised side. ramps: [[s0,s1]] dropped sections. */
const KERB_YEL = new THREE.Color(1.55, 1.12, 0.16);
function kerbRun(K, ax, az, bx, bz, ix, iz, ramps = [], width = 0.2, yel = 0) {
  const len = Math.hypot(bx - ax, bz - az), fx = (bx - ax) / len, fz = (bz - az) / len, U = 0.9;
  const cuts = [0, len]; for (const [s0, s1] of ramps) cuts.push(clamp(s0, 0, len), clamp(s1, 0, len));
  cuts.sort((a, b) => a - b);
  const col = grey(1);
  for (let k = 0; k < cuts.length - 1; k++) {
    const s0 = cuts[k], s1 = cuts[k + 1]; if (s1 - s0 < 1e-3) continue;
    const mid = (s0 + s1) / 2, ramp = ramps.some(([a, b]) => mid > a && mid < b);
    const yo = ramp ? 0.035 : CURB, yi = CURB;
    const p = (s, d, y) => [ax + fx * s + ix * d, y, az + fz * s + iz * d];
    for (let s = s0; s < s1 - 1e-4; s += U) { // one quad per stone so the joints line up
      const e = Math.min(s + U, s1), u0 = (s % U) / U, u1 = u0 + (e - s) / U;
      col.setScalar(0.88 + 0.16 * Math.abs(Math.sin(s * 12.9898 + ax * 0.31) * 0.99));
      if (yel && !ramp && (s < yel || s > len - yel)) col.multiply(KERB_YEL); // v2: painted no-stopping kerb near corners
      const top = [p(s, 0, yo), p(e, 0, yo), p(e, width, yi), p(s, width, yi)];
      const tn = ramp ? (() => { const dy = yi - yo; const l = Math.hypot(dy, width); return [-ix * dy / l, width / l, -iz * dy / l]; })() : UP;
      K.quad(top, [[u0, 0.52], [u1, 0.52], [u1, 0.98], [u0, 0.98]], col, tn);
      K.quad([p(s, 0, -0.06), p(e, 0, -0.06), p(e, 0, yo), p(s, 0, yo)], [[u0, 0.02], [u1, 0.02], [u1, 0.48], [u0, 0.48]], col, [-ix, 0, -iz]);
    }
  }
}

/** Corner fillet radius on the kerb line. Kept under 1 m: the corner bollards and signal poles (props.js) stand
 *  0.3–0.7 m from the old square corner, and the layout's collision is square — a bigger radius would leave them in the road. */
const FIL = 0.8, FIL_SEG = 7;
/** One rounded block corner. (cx,cz) = old square kerb corner, (sx,sz) = signs pointing into the block. */
function roundCorner(S, K, Rd, cx, cz, sx, sz, col, k) {
  const ox = cx + sx * FIL, oz = cz + sz * FIL;           // fillet centre
  const a0 = Math.atan2(-sz, 0), a1 = Math.atan2(0, -sx); // directions to the two tangent points
  let da = a1 - a0; if (da > Math.PI) da -= Math.PI * 2; if (da < -Math.PI) da += Math.PI * 2;
  const arc = (rad) => { const out = []; for (let i = 0; i <= FIL_SEG; i++) { const a = a0 + da * i / FIL_SEG; out.push([ox + Math.cos(a) * rad, oz + Math.sin(a) * rad]); } return out; };
  // sidewalk slab (SW × SW) whose outer corner follows the kerb's inner edge
  const ri = FIL - k, slab = [[cx + sx * SW, cz + sz * k], ...arc(ri), [cx + sx * k, cz + sz * SW]];
  S.fan(cx + sx * SW, cz + sz * SW, slab, CURB, col, uvPaver);
  // asphalt in the cut-off corner, flush with the road (y = 0) and meeting the intersection box edge-to-edge
  const ro = arc(FIL), tc = new THREE.Color().setScalar(0.97);
  Rd.fan(cx, cz, ro, 0, tc, uvAsph);
  // curved kerb: top (CURB) from the outer to the inner radius, face from below the road up to CURB
  const U = 0.9, kc = grey(1);
  let s = 0;
  for (let i = 0; i < FIL_SEG; i++) {
    const am = a0 + da * (i + 0.5) / FIL_SEG, N = [Math.cos(am), 0, Math.sin(am)];
    const pa = ro[i], pb = ro[i + 1], len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const qa = arc(ri)[i], qb = arc(ri)[i + 1], u0 = s / U, u1 = (s + len) / U; s += len;
    kc.setScalar(0.88 + 0.16 * Math.abs(Math.sin(cx * 0.31 + cz * 0.17 + i * 1.7))).multiply(KERB_YEL);
    K.quad([[pa[0], CURB, pa[1]], [pb[0], CURB, pb[1]], [qb[0], CURB, qb[1]], [qa[0], CURB, qa[1]]], [[u0, 0.52], [u1, 0.52], [u1, 0.98], [u0, 0.98]], kc, UP);
    K.quad([[pa[0], -0.06, pa[1]], [pb[0], -0.06, pb[1]], [pb[0], CURB, pb[1]], [pa[0], CURB, pa[1]]], [[u0, 0.02], [u1, 0.02], [u1, 0.48], [u0, 0.48]], kc, N);
  }
}

const BAND_TINT = new THREE.Color(0.86, 0.83, 0.78), _band = new THREE.Color();
function buildBlocks(S, C, K, Rd, MG, r) {
  const tmp = new THREE.Color(), rC = rng(6161);
  for (const b of BLOCKS) {
    const { x0, x1, z0, z1 } = b, k = 0.2;
    const pv = () => { tmp.setScalar(0.9 + 0.14 * r()); return tmp.clone(); };
    const cN = pv(), cS = pv(), cW = pv(), cE = pv(); // same four draws as before, so the rest of the stream is unchanged
    // v2: a 0.6 m band of darker, warmer setts along the kerb, the lighter paving behind it
    const BD = 0.6, band = c => _band.copy(c).multiply(BAND_TINT);
    S.hrect(x0 + SW, z0 + k, x1 - SW, z0 + k + BD, CURB, band(cN), uvPaver); S.hrect(x0 + SW, z0 + k + BD, x1 - SW, z0 + SW, CURB, cN, uvPaver);
    S.hrect(x0 + SW, z1 - k - BD, x1 - SW, z1 - k, CURB, band(cS), uvPaver); S.hrect(x0 + SW, z1 - SW, x1 - SW, z1 - k - BD, CURB, cS, uvPaver);
    S.hrect(x0 + k, z0 + SW, x0 + k + BD, z1 - SW, CURB, band(cW), uvPaver); S.hrect(x0 + k + BD, z0 + SW, x0 + SW, z1 - SW, CURB, cW, uvPaver);
    S.hrect(x1 - k - BD, z0 + SW, x1 - k, z1 - SW, CURB, band(cE), uvPaver); S.hrect(x1 - SW, z0 + SW, x1 - k - BD, z1 - SW, CURB, cE, uvPaver);
    // utility covers in the pavement (own random stream)
    for (const [ax, az, bx, bz, ox, oz] of [[x0, z0, x1, z0, 0, 1], [x0, z1, x1, z1, 0, -1], [x0, z0, x0, z1, 1, 0], [x1, z0, x1, z1, -1, 0]]) {
      const L = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / L, tz = (bz - az) / L;
      for (let t = 9 + rC() * 10; t < L - 9; t += 14 + rC() * 18) {
        const o = rC() < 0.6 ? 0.85 : SW - 0.55, cx = ax + tx * t + ox * o, cz = az + tz * t + oz * o, y = CURB + 0.004;
        if (rC() < 0.3) { MG.disc(cx, y, cz, 0.3, 18, grey(0.85), UV_MANHOLE[0], UV_MANHOLE[1], UV_MANHOLE[2]); continue; }
        const hx = rC() < 0.5 ? 0.3 : 0.45, hz = 0.3, [u0, v0, u1, v1] = UV_STEEL, cc = grey(0.42 + rC() * 0.12);
        const ax2 = Math.abs(tx) > 0.5 ? hx : hz, az2 = Math.abs(tx) > 0.5 ? hz : hx;
        MG.quad([[cx - ax2, y, cz - az2], [cx + ax2, y, cz - az2], [cx + ax2, y, cz + az2], [cx - ax2, y, cz + az2]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], cc, UP);
      }
    }
    // rounded corners: slab, curved kerb, and asphalt filling the cut-off corner
    for (const [cx, cz, sx, sz, col] of [[x0, z0, 1, 1, cN], [x1, z0, -1, 1, cN], [x0, z1, 1, -1, cS], [x1, z1, -1, -1, cS]]) roundCorner(S, K, Rd, cx, cz, sx, sz, col, k);
    // interior minus parking lots
    const lots = PARKING.filter(p => p.block === b.id);
    const ix0 = x0 + SW, ix1 = x1 - SW, iz0 = z0 + SW, iz1 = z1 - SW;
    const xs = [ix0, ix1], zs = [iz0, iz1];
    for (const l of lots) { xs.push(clamp(l.x0, ix0, ix1), clamp(l.x1, ix0, ix1)); zs.push(clamp(l.z0, iz0, iz1), clamp(l.z1, iz0, iz1)); }
    const ux = [...new Set(xs)].sort((a, c) => a - c), uz = [...new Set(zs)].sort((a, c) => a - c);
    for (let a = 0; a < ux.length - 1; a++) for (let c = 0; c < uz.length - 1; c++) {
      const mx = (ux[a] + ux[a + 1]) / 2, mz = (uz[c] + uz[c + 1]) / 2;
      if (lots.some(l => mx > l.x0 && mx < l.x1 && mz > l.z0 && mz < l.z1)) continue;
      tmp.setScalar(0.75 + 0.1 * r()); C.hrect(ux[a], uz[c], ux[a + 1], uz[c + 1], CURB, tmp, uvConc);
    }
    // driveway ramps in the kerb
    const ramps = { n: [], s: [], w: [], e: [] };
    for (const l of lots) {
      if (l.side === 'n' || l.side === 's') ramps[l.side].push([l.x0 - x0 + 0.3, l.x1 - x0 - 0.3]);
      else ramps[l.side].push([l.z0 - z0 + 0.3 - k, l.z1 - z0 - 0.3 - k]);
    }
    if (b.i === 5 && b.j === 4) ramps.w.push([b.cz - 5 - z0 - k, b.cz + 5 - z0 - k]);
    crossRamps(b, ramps, k); // round 3: dropped kerbs at the crossings
    const sh = (a, d) => a.map(([s0, s1]) => [s0 - d, s1 - d]);
    const YL = 4.6;
    kerbRun(K, x0 + FIL, z0, x1 - FIL, z0, 0, 1, sh(ramps.n, FIL), 0.2, YL);
    kerbRun(K, x0 + FIL, z1, x1 - FIL, z1, 0, -1, sh(ramps.s, FIL), 0.2, YL);
    kerbRun(K, x0, z0 + FIL, x0, z1 - FIL, 1, 0, sh(ramps.w, FIL - k), 0.2, YL);
    kerbRun(K, x1, z0 + FIL, x1, z1 - FIL, -1, 0, sh(ramps.e, FIL - k), 0.2, YL);
  }
  // concrete L-gutters along every kerb, with drain grates; manholes in the carriageway
  const gw = 0.36, gy = 0.004;
  const gut = (rd, along, s0, s1) => {
    for (const side of [-1, 1]) {
      const lo = side * (rd.hw - gw / 2);
      if (along === 'z') { const x = rd.c + side * rd.hw; tmp.setScalar(0.95); C.hrect(Math.min(x, x - side * gw), s0, Math.max(x, x - side * gw), s1, gy, tmp, uvConc); }
      else { const z = rd.c + side * rd.hw; tmp.setScalar(0.95); C.hrect(s0, Math.min(z, z - side * gw), s1, Math.max(z, z - side * gw), gy, tmp, uvConc); }
      for (let s = s0 + 9 + r() * 6; s < s1 - 9; s += 18 + r() * 8) {
        const [u0, v0, u1, v1] = UV_GRATE, c = rd.c + lo;
        const P = along === 'z' ? [[c - 0.15, gy + 0.003, s - 0.45], [c + 0.15, gy + 0.003, s - 0.45], [c + 0.15, gy + 0.003, s + 0.45], [c - 0.15, gy + 0.003, s + 0.45]]
          : [[s - 0.45, gy + 0.003, c - 0.15], [s + 0.45, gy + 0.003, c - 0.15], [s + 0.45, gy + 0.003, c + 0.15], [s - 0.45, gy + 0.003, c + 0.15]];
        MG.quad(P, along === 'z' ? [[u0, v0], [u1, v0], [u1, v1], [u0, v1]] : [[u0, v0], [u0, v1], [u1, v1], [u1, v0]], WHITE, UP);
      }
    }
    for (let s = s0 + 14 + r() * 10; s < s1 - 12; s += 26 + r() * 22) {
      const lat = (r() - 0.5) * 2 * (rd.hw - 1.6);
      const x = along === 'z' ? rd.c + lat : s, z = along === 'z' ? s : rd.c + lat;
      MG.disc(x, 0.008, z, 0.32, 24, grey(0.9 + 0.1 * r()), UV_MANHOLE[0], UV_MANHOLE[1], UV_MANHOLE[2]);
    }
  };
  for (const rd of XROADS) for (let j = 0; j < ZROADS.length - 1; j++) gut(rd, 'z', ZROADS[j].c + ZROADS[j].hw, ZROADS[j + 1].c - ZROADS[j + 1].hw);
  for (const rd of ZROADS) for (let i = 0; i < XROADS.length - 1; i++) gut(rd, 'x', XROADS[i].c + XROADS[i].hw, XROADS[i + 1].c - XROADS[i + 1].hw);
}

// ───────────────────────── parking lots ─────────────────────────
function buildLots(Rd, P, C, MG, MP, E, GL, r) {
  const tmp = new THREE.Color(), D = 9.5, y = CURB;
  const signCol = new THREE.Color(1.0, 0.82, 0.3);
  for (const L of PARKING) {
    tmp.setScalar(0.9); Rd.hrect(L.x0, L.z0, L.x1, L.z1, y + 0.001, tmp, uvAsph);
    let o, di, td, half;
    if (L.side === 'n') { o = [(L.x0 + L.x1) / 2, L.z0]; di = [0, 1]; td = [1, 0]; half = (L.x1 - L.x0) / 2; }
    else if (L.side === 's') { o = [(L.x0 + L.x1) / 2, L.z1]; di = [0, -1]; td = [1, 0]; half = (L.x1 - L.x0) / 2; }
    else if (L.side === 'w') { o = [L.x0, (L.z0 + L.z1) / 2]; di = [1, 0]; td = [0, 1]; half = (L.z1 - L.z0) / 2; }
    else { o = [L.x1, (L.z0 + L.z1) / 2]; di = [-1, 0]; td = [0, 1]; half = (L.z1 - L.z0) / 2; }
    const pt = (t, d) => [o[0] + td[0] * t + di[0] * d, o[1] + td[1] * t + di[1] * d];
    const n = L.spots.length, py = y + 0.012;
    for (let k = 0; k <= n; k++) { // bay lines
      const t = (k - n / 2) * 2.8, a = pt(t, 1.4), b = pt(t, D - 0.45);
      line(P, a[0], a[1], b[0], b[1], 0.12, C_WHITE, py);
    }
    { const a = pt(-n * 1.4, D - 0.45), b = pt(n * 1.4, D - 0.45); line(P, a[0], a[1], b[0], b[1], 0.12, C_WHITE, py); }
    for (let k = 0; k < n; k++) {
      const t = (k - (n - 1) / 2) * 2.8;
      const c = pt(t, 0.95); decal(P, c[0], c[1], di[0], di[1], 0.75, 0.42, py, R_DIG(k + 1), C_WHITE);
      // wheel stops (two short concrete blocks)
      for (const s of [-0.62, 0.62]) {
        const w = pt(t + s, 8.35), ax = Math.abs(td[0]) > 0.5;
        const hx = ax ? 0.27 : 0.08, hz = ax ? 0.08 : 0.27;
        tmp.setScalar(0.95); C.box(w[0] - hx, y, w[1] - hz, w[0] + hx, y + 0.11, w[1] + hz, tmp, { scale: 0.6 });
      }
      // lock plate in the middle of the bay
      const lp = pt(t, 4.6), ax = Math.abs(td[0]) > 0.5, hx = ax ? 0.38 : 0.55, hz = ax ? 0.55 : 0.38;
      MG.box(lp[0] - hx, y, lp[1] - hz, lp[0] + hx, y + 0.045, lp[1] + hz, WHITE, { rect: UV_LOCK });
    }
    // low boundary blocks on the three non-driveway sides (0.25 m: below the collider threshold)
    const bb = (t0, d0, t1, d1) => { const a = pt(t0, d0), b = pt(t1, d1); tmp.setScalar(0.85);
      C.box(Math.min(a[0], b[0]), y, Math.min(a[1], b[1]), Math.max(a[0], b[0]), y + 0.25, Math.max(a[1], b[1]), tmp, { scale: 0.8 }); };
    bb(-half, D - 0.2, half, D); bb(-half, 0.8, -half + 0.2, D - 0.2); bb(half - 0.2, 0.8, half, D - 0.2);
    // lit coin-parking sign at the back corner
    const sp = pt(half - 0.75, D - 0.55), poleH = 2.35;
    MP.box(sp[0] - 0.06, y, sp[1] - 0.06, sp[0] + 0.06, y + poleH, sp[1] + 0.06, grey(0.55), { rect: UV_STEEL });
    addCircle(sp[0], sp[1], 0.12, 3.6, 'sign');
    const bc = pt(half - 0.75 - 0.35, D - 0.55), bw = 1.6, bh = 1.1, by0 = y + poleH, by1 = by0 + bh, dep = 0.12;
    const lt = [td[0] * bw / 2, td[1] * bw / 2], th = [di[0] * dep / 2, di[1] * dep / 2];
    const ax = Math.abs(lt[0]) + Math.abs(th[0]), az = Math.abs(lt[1]) + Math.abs(th[1]);
    MP.box(bc[0] - ax, by0, bc[1] - az, bc[0] + ax, by1, bc[1] + az, grey(0.35), { rect: UV_STEEL });
    { // front face toward the driveway (normal = −di); canvas left = viewer's left (viewer faces +di)
      const fx = bc[0] - di[0] * (dep / 2 + 0.012), fz = bc[1] - di[1] * (dep / 2 + 0.012);
      const lx = di[1], lz = -di[0]; // left of viewer facing di
      const [u0, v0, u1, v1] = UV_BOARD;
      E.quad([[fx + lx * bw / 2, by0, fz + lz * bw / 2], [fx - lx * bw / 2, by0, fz - lz * bw / 2], [fx - lx * bw / 2, by1, fz - lz * bw / 2], [fx + lx * bw / 2, by1, fz + lz * bw / 2]],
        [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], WHITE, [-di[0], 0, -di[1]]);
      const g = pt(half - 1.6, D - 2.2); glowQuad(GL, g[0], y + 0.02, g[1], 5.5, signCol, 0.55);
    }
  }
}

function glowQuad(GL, x, y, z, size, col, k) {
  const c = col.clone().multiplyScalar(k), h = size / 2;
  GL.quad([[x - h, y, z - h], [x + h, y, z - h], [x + h, y, z + h], [x - h, y, z + h]], [[0, 0], [1, 0], [1, 1], [0, 1]], c, UP);
}

// ───────────────────────── perimeter, promenade, canal, far ground ─────────────────────────
function buildPerimeter(S, C, K, MP, E, GL, Rd, r) {
  const B1 = BOUND.x1, k = 0.2, OUT = 262, tmp = new THREE.Color();
  const pv = () => { tmp.setScalar(0.92 + 0.1 * r()); return tmp; };
  // N / W / E sidewalks out past the perimeter wall line, S promenade to the railing
  S.hrect(-OUT, -OUT, OUT, -B1 - k, CURB, pv(), uvPaver);
  S.hrect(-OUT, -B1 - k, -B1 - k, B1 + k, CURB, pv(), uvPaver);
  S.hrect(B1 + k, -B1 - k, OUT, B1 + k, CURB, pv(), uvPaver);
  S.hrect(-OUT, B1 + k, OUT, PERIM.promenadeZ, CURB, pv(), uvPaver);
  kerbRun(K, -B1 - k, -B1, B1 + k, -B1, 0, -1);
  kerbRun(K, -B1 - k, B1, B1 + k, B1, 0, 1);
  kerbRun(K, -B1, -B1, -B1, B1, -1, 0);
  kerbRun(K, B1, -B1, B1, B1, 1, 0);
  // granite coping between railing and water
  for (let x = -OUT; x < OUT - 1e-3; x += 0.9) {
    const e = Math.min(x + 0.9, OUT); tmp.setScalar(0.85 + 0.15 * r());
    K.quad([[x, CURB, PERIM.promenadeZ], [e, CURB, PERIM.promenadeZ], [e, CURB, PERIM.waterZ0], [x, CURB, PERIM.waterZ0]], [[0, 0.52], [(e - x) / 0.9, 0.52], [(e - x) / 0.9, 0.98], [0, 0.98]], tmp, UP);
  }
  // steel railing: posts every 2 m, top + mid rails
  const rz = (PERIM.promenadeZ + PERIM.promenadeZ + 0.5) / 2, steel = grey(0.42);
  for (let x = -OUT; x <= OUT; x += 2) MP.box(x - 0.035, CURB, rz - 0.035, x + 0.035, CURB + 1.08, rz + 0.035, steel, { rect: UV_STEEL });
  MP.box(-OUT, CURB + 1.04, rz - 0.045, OUT, CURB + 1.12, rz + 0.045, grey(0.5), { rect: UV_STEEL });
  MP.box(-OUT, CURB + 0.55, rz - 0.02, OUT, CURB + 0.59, rz + 0.02, steel, { rect: UV_STEEL });
  MP.box(-OUT, CURB + 0.08, rz - 0.02, OUT, CURB + 0.11, rz + 0.02, steel, { rect: UV_STEEL });
  // bollard lamps along the promenade + warm pools of light on the paving
  const warm = new THREE.Color(1.0, 0.7, 0.4);
  for (let x = -248; x <= 248; x += 16) {
    const z = PERIM.promenadeZ - 0.55;
    MP.box(x - 0.09, CURB, z - 0.09, x + 0.09, CURB + 0.78, z + 0.09, grey(0.3), { rect: UV_STEEL });
    E.box(x - 0.1, CURB + 0.78, z - 0.1, x + 0.1, CURB + 0.95, z + 0.1, WHITE, { rect: UV_LAMP });
    MP.box(x - 0.12, CURB + 0.95, z - 0.12, x + 0.12, CURB + 0.99, z + 0.12, grey(0.25), { rect: UV_STEEL });
    addCircle(x, z, 0.12, 0.95, 'bollard');
    glowQuad(GL, x, CURB + 0.02, z - 0.9, 6.5, warm, 0.5);
  }
  // canal walls (stained, darker toward the waterline)
  const top = CURB, bot = -2.6, X = 900;
  const wall = (z, nz) => {
    const n = 60, w = (2 * X) / n;
    for (let i = 0; i < n; i++) {
      const xa = -X + i * w, xb = xa + w, ct = grey(0.5), cb = grey(0.12);
      const i0 = C.vc;
      C.v(xa, bot, z, 0, 0, nz, xa / CONC_S, bot / CONC_S, cb); C.v(xb, bot, z, 0, 0, nz, xb / CONC_S, bot / CONC_S, cb);
      C.v(xb, top, z, 0, 0, nz, xb / CONC_S, top / CONC_S, ct); C.v(xa, top, z, 0, 0, nz, xa / CONC_S, top / CONC_S, ct);
      if (nz > 0) C.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3); else C.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
    }
  };
  wall(PERIM.waterZ0, 1); wall(PERIM.waterZ1, -1);
  // far ground (never void): around the paved square and beyond the canal, flush with the paving
  const fg = grey(0.38);
  C.hrect(-X, -X, X, -OUT, CURB, fg, uvConc);
  C.hrect(-X, -OUT, -OUT, PERIM.waterZ0, CURB, fg, uvConc);
  C.hrect(OUT, -OUT, X, PERIM.waterZ0, CURB, fg, uvConc);
  C.hrect(-X, PERIM.waterZ1 + 4, X, X, CURB, fg, uvConc);
  // the far bank: a strip of paving with its own kerb-line glow so the shore reads at night
  S.hrect(-X, PERIM.waterZ1, X, PERIM.waterZ1 + 4, CURB, grey(0.7), uvPaver);
}

// ───────────────────────── round 3.1: split merged geometry into grid cells ─────────────────────────
/** Split a merged geometry (indexed or not, no groups) into a grid of cells so three.js can frustum-cull what is behind
 * the camera (one mesh for the whole city is always drawn). Each triangle goes to the cell holding its centroid; triangles
 * bigger than maxTri (far ground, canal walls) go to one extra "rest" geometry. Every attribute is kept (any itemSize).
 * opts.minTris: cells with fewer triangles are merged into the rest geometry (fewer draw calls).
 * Returns [{geo, cell}] (empty cells dropped). Used by ground.js, signs.js. The picture is unchanged by construction. */
export function splitGeoGrid(geo, opts = {}) {
  const x0 = opts.x0 ?? -258, z0 = opts.z0 ?? -258, cell = opts.cell ?? 129, n = opts.n ?? 4, maxTri = opts.maxTri ?? cell * 0.75;
  const pos = geo.attributes.position, idx = geo.index ? geo.index.array : null;
  const nt = (idx ? idx.length : pos.count) / 3;
  if (!nt) return [];
  const names = Object.keys(geo.attributes);
  const vi = (t, k) => idx ? idx[t * 3 + k] : t * 3 + k;
  const nb = n * n + 1, tris = [];
  for (let b = 0; b < nb; b++) tris.push([]);
  for (let t = 0; t < nt; t++) {
    const a = vi(t, 0), b = vi(t, 1), c = vi(t, 2);
    const ax = pos.getX(a), az = pos.getZ(a), bx = pos.getX(b), bz = pos.getZ(b), cx = pos.getX(c), cz = pos.getZ(c);
    const ext = Math.max(Math.abs(ax - bx), Math.abs(bx - cx), Math.abs(ax - cx), Math.abs(az - bz), Math.abs(bz - cz), Math.abs(az - cz));
    let k;
    if (ext > maxTri) k = n * n;
    else {
      const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3;
      k = clamp(Math.floor((mx - x0) / cell), 0, n - 1) + n * clamp(Math.floor((mz - z0) / cell), 0, n - 1);
    }
    tris[k].push(t);
  }
  // cells too light to be worth a draw call of their own join the "rest" geometry (always drawn, but small)
  const minTris = opts.minTris || 0;
  if (minTris) for (let k = 0; k < n * n; k++) if (tris[k].length && tris[k].length < minTris) { for (const t of tris[k]) tris[n * n].push(t); tris[k].length = 0; }
  const out = [];
  for (let k = 0; k < nb; k++) {
    const T = tris[k]; if (!T.length) continue;
    const map = new Map(), order = [];
    const ix = new Uint32Array(T.length * 3);
    for (let i = 0; i < T.length; i++) for (let j = 0; j < 3; j++) {
      const v = vi(T[i], j);
      let m = map.get(v); if (m === undefined) { m = order.length; map.set(v, m); order.push(v); }
      ix[i * 3 + j] = m;
    }
    const g = new THREE.BufferGeometry();
    for (const nm of names) {
      const A = geo.attributes[nm], sz = A.itemSize, src = A.array, dst = new src.constructor(order.length * sz);
      for (let i = 0; i < order.length; i++) for (let q = 0; q < sz; q++) dst[i * sz + q] = src[order[i] * sz + q];
      g.setAttribute(nm, new THREE.BufferAttribute(dst, sz, A.normalized));
    }
    g.setIndex(new THREE.BufferAttribute(order.length > 65535 ? ix : new Uint16Array(ix), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    out.push({ geo: g, cell: k < n * n ? k : -1 });
  }
  return out;
}

// ───────────────────────── init / update ─────────────────────────
const meshes = [];
function addMesh(B, mat, layer = LAYER.GROUND, shadow = true, split = false) {
  if (!B.vc) return null;
  const whole = B.geo();
  // round 3.1: the three heaviest merged ground layers (road, kerb, paint) are split into 3 × 3 cells (172 m) so the ones
  // behind the camera are culled (more cells would cost more draw calls than they save)
  const parts = split ? splitGeoGrid(whole, { cell: 172, n: 3, minTris: 6000 }) : [{ geo: whole }];
  const base = 'ground-' + meshes.length;
  let first = null;
  for (const pt of parts) {
    const m = new THREE.Mesh(pt.geo, mat);
    m.layers.set(layer); m.receiveShadow = shadow; m.matrixAutoUpdate = false; m.updateMatrix();
    m.name = base;
    G.scene.add(m); meshes.push(m);
    if (!first) first = m; else first.userData.parts = (first.userData.parts || [first]).concat([m]);
  }
  if (split && parts.length > 1) whole.dispose();
  return first;
}
/** Apply fn to a mesh returned by addMesh and to the other cells it was split into. */
function eachPart(m, fn) { if (!m) return; const L = m.userData.parts || [m]; for (const o of L) fn(o); }

export function init() {
  M = makeMaterials();
  const r = rng(90210);
  const Rd = new Builder(true), P = new Builder(), S = new Builder(), C = new Builder(), K = new Builder();
  const MG = new Builder(), MP = new Builder(), E = new Builder(), GL = new Builder();
  buildRoads(Rd, r);
  buildPaint(P);
  buildBlocks(S, C, K, Rd, MG, r);
  buildLots(Rd, P, C, MG, MP, E, GL, r);
  buildPerimeter(S, C, K, MP, E, GL, Rd, r);

  addMesh(Rd, M.road, LAYER.GROUND, true, true);
  addMesh(S, M.paver);
  addMesh(C, M.concrete);
  addMesh(K, M.kerb, LAYER.GROUND, true, true);
  const pm = addMesh(P, M.paint, LAYER.GROUND, true, true); eachPart(pm, o => { o.renderOrder = 1; });
  addMesh(MG, M.metal);
  const mp = addMesh(MP, M.metalProps, LAYER.DEFAULT); eachPart(mp, o => { o.castShadow = false; o.userData.noMirror = true; }); // small kerb-side metal: no visible night shadow
  addMesh(E, M.emissive, LAYER.DEFAULT, false);
  const gl = addMesh(GL, M.glow, LAYER.GROUND, false); eachPart(gl, o => { o.renderOrder = 2; });
  // canal water
  const wg = new THREE.PlaneGeometry(1800, PERIM.waterZ1 - PERIM.waterZ0, 1, 1); wg.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(wg, M.water);
  water.position.set(0, -1.05, (PERIM.waterZ0 + PERIM.waterZ1) / 2);
  water.name = 'ground-water'; water.layers.set(LAYER.GROUND); water.matrixAutoUpdate = false; water.updateMatrix();
  G.scene.add(water); meshes.push(water);
  update(0);
}

export function update(dt) {
  if (!M) return;
  const night = G.env?.night ?? 1, wet = G.env?.wet ?? 0.9;
  wetU.value = wet;
  M.water.uniforms.uTime.value = G.time;
  M.water.uniforms.uNight.value = 0.25 + 0.75 * night;
  M.emissive.color.setScalar(0.8 + 1.2 * night);
  M.glow.color.setScalar(night);
  M.glow.visible = night > 0.02;
}
