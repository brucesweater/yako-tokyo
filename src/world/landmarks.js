// landmarks.js — the special places and the horizon.
// Elevated railway + Akarimachi Station + two commuter trains, the perimeter walls of buildings (W / E / N),
// the canal's far bank, three parallax rings of far towers (the old lattice spire went in round 3), the
// Suzunomori shrine, the park, the koban and the Kagura body shop.
// Everything static is merged per area and material (MB builders below); the trains are 2 meshes each.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — heavy map-edge batches split into 3 × 3 cells (ground.splitGeoGrid);
// lm.farRings out of the wet mirror (always beyond its 110 m far plane).
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { rng, rand, pick, clamp, lerp, JP_FONT, JP_SERIF, canvasTex } from '../core/util.js';
import { SW, CURB, BLOCKS, PERIM, RAIL, ZROADS, POI, addBox, addCircle } from './layout.js';
import * as env from '../render/env.js';
import { splitGeoGrid } from './ground.js';
import * as tower from './tower.js'; // round 3: main.js INIT_ORDER lacks 'tower', so landmarks starts it (tower.init is idempotent)

const TAU = Math.PI * 2;
const col = (hex, k = 1) => { const c = new THREE.Color(hex); if (k !== 1) c.multiplyScalar(k); return c; };

// ───────────────────────── mesh builder (non-indexed triangles, pos/normal/uv/color [+ far attrs]) ─────────────────────────
function wuv(p, nx, ny, nz, s) {
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  if (ay >= ax && ay >= az) return [p[0] / s, p[2] / s];
  if (ax >= az) return [p[2] / s, p[1] / s];
  return [p[0] / s, p[1] / s];
}
class MB {
  constructor(far = false) { this.P = []; this.N = []; this.U = []; this.C = []; this.far = far; this.W = []; this.E = []; this.w = 0; this.e = null; }
  get n() { return this.P.length / 3; }
  v(x, y, z, nx, ny, nz, u, v, c) {
    this.P.push(x, y, z); this.N.push(nx, ny, nz); this.U.push(u, v); this.C.push(c.r, c.g, c.b);
    if (this.far) { this.W.push(this.w); const e = this.e; this.E.push(e ? e.r : 0, e ? e.g : 0, e ? e.b : 0); }
  }
  /** a,b,c,d counter-clockwise seen from the front. uv: null (world), [u0,v0,u1,v1] (BL,BR,TR,TL) or 4 pairs. */
  quad(a, b, c, d, uv, cl, s = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let t;
    if (!uv) t = [wuv(a, nx, ny, nz, s), wuv(b, nx, ny, nz, s), wuv(c, nx, ny, nz, s), wuv(d, nx, ny, nz, s)];
    else if (typeof uv[0] === 'number') t = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    else t = uv;
    const P = [a, b, c, d], I = [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 6; i++) { const k = I[i]; this.v(P[k][0], P[k][1], P[k][2], nx, ny, nz, t[k][0], t[k][1], cl); }
  }
  tri(a, b, c, cl, s = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) { const t = wuv(p, nx, ny, nz, s); this.v(p[0], p[1], p[2], nx, ny, nz, t[0], t[1], cl); }
  }
  /** Axis box (optionally rotated ry about its centre). o: {s, uv (fixed rect all faces), top, bottom, ry, luv (local-UV seed), skip:'+x-z…'} */
  box(x0, y0, z0, x1, y1, z1, cl, o = {}) {
    if (x0 > x1) [x0, x1] = [x1, x0]; if (z0 > z1) [z0, z1] = [z1, z0];
    const s = o.s || 1, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ry = o.ry || 0, cs = Math.cos(ry), sn = Math.sin(ry);
    const T = (x, y, z) => { const dx = x - cx, dz = z - cz; return [cx + dx * cs + dz * sn, y, cz - dx * sn + dz * cs]; };
    const sk = o.skip || '', L = o.luv;
    const F = (key, a, b, c, d, la, lb) => {
      if (sk.includes(key)) return;
      let uv = o.uv || null;
      if (L !== undefined) {
        if (key === '+y' || key === '-y') uv = [0, -100, 0.001, -100];
        else uv = [[la + L, a[1]], [lb + L, b[1]], [lb + L, c[1]], [la + L, d[1]]];
      }
      this.quad(T(...a), T(...b), T(...c), T(...d), uv, cl, s);
    };
    if (o.top !== false) F('+y', [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (o.bottom) F('-y', [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    F('+z', [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], x0, x1);
    F('-z', [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], -x1, -x0);
    F('+x', [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], -z1, -z0);
    F('-x', [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], z0, z1);
  }
  /** Box centred at (x,z) with size w×d. */
  cbox(x, y0, z, w, h, d, cl, o) { this.box(x - w / 2, y0, z - d / 2, x + w / 2, y0 + h, z + d / 2, cl, o); }
  /** Append a three.js geometry (already placed). keepUV keeps its own uv, else world box-mapping with scale s. */
  geo(g, cl, s = 1, keepUV = false) {
    const gg = g.index ? g.toNonIndexed() : g;
    if (!gg.attributes.normal) gg.computeVertexNormals();
    const p = gg.attributes.position, n = gg.attributes.normal, u = gg.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const pp = [p.getX(i), p.getY(i), p.getZ(i)], nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
      const t = keepUV && u ? [u.getX(i), u.getY(i)] : wuv(pp, nx, ny, nz, s);
      this.v(pp[0], pp[1], pp[2], nx, ny, nz, t[0], t[1], cl);
    }
    if (gg !== g) gg.dispose(); g.dispose();
  }
  /** Horizontal quad facing up. */
  hrect(x0, z0, x1, z1, y, cl, s = 1, uv = null) { this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], uv, cl, s); }
  /** Vertical quad from A (left as seen from the front) to B; front normal = (B−A) × up. */
  wall(ax, az, bx, bz, y0, y1, uv, cl, s = 1) { this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], uv, cl, s); }
  /** Thin square beam between two points (no caps). */
  seg(p, q, t, cl) {
    const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], L = Math.hypot(dx, dy, dz) || 1;
    const d = [dx / L, dy / L, dz / L];
    let ux = d[1] * 0 - d[2] * 1, uy = d[2] * 0 - d[0] * 0, uz = d[0] * 1 - d[1] * 0; // d × up
    let ul = Math.hypot(ux, uy, uz); if (ul < 1e-4) { ux = 1; uy = 0; uz = 0; ul = 1; }
    ux /= ul; uy /= ul; uz /= ul;
    const wx = uy * d[2] - uz * d[1], wy = uz * d[0] - ux * d[2], wz = ux * d[1] - uy * d[0];
    const h = t / 2, cr = [];
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) cr.push([ux * a * h + wx * b * h, uy * a * h + wy * b * h, uz * a * h + wz * b * h]);
    for (let i = 0; i < 4; i++) {
      const A = cr[i], B = cr[(i + 1) % 4];
      this.quad([p[0] + A[0], p[1] + A[1], p[2] + A[2]], [p[0] + B[0], p[1] + B[1], p[2] + B[2]],
        [q[0] + B[0], q[1] + B[1], q[2] + B[2]], [q[0] + A[0], q[1] + A[1], q[2] + A[2]], null, cl, 2);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute(this.far ? 'aCol' : 'color', new THREE.Float32BufferAttribute(this.C, 3));
    if (this.far) {
      g.setAttribute('aWin', new THREE.Float32BufferAttribute(this.W, 1));
      g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.E, 3));
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// ───────────────────────── textures ─────────────────────────
const TX = {};
function noiseFill(ctx, w, h, r, base, amp, n = 4000, size = 2) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = (r() - 0.5) * amp, s = size * (0.5 + r());
    ctx.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    ctx.fillRect(r() * w, r() * h, s, s);
  }
}
function blotches(ctx, w, h, r, n, rad, alpha, dark = true) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rr = rad * (0.4 + r());
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
    const c = dark ? '0,0,0' : '255,255,255';
    g.addColorStop(0, `rgba(${c},${alpha * r()})`); g.addColorStop(1, `rgba(${c},0)`);
    ctx.fillStyle = g;
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { ctx.save(); ctx.translate(ox, oy); ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2); ctx.restore(); }
  }
}
function makeTextures() {
  const r = rng(9101);
  const rep = { repeat: [1, 1] };
  TX.brick = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#5d5550'; c.fillRect(0, 0, w, h);
    const rows = 16, rh = h / rows, bw = w / 4;
    for (let j = 0; j < rows; j++) for (let i = -1; i < 5; i++) {
      const x = i * bw + (j % 2) * bw / 2, y = j * rh;
      const k = 0.75 + r() * 0.35, rr = Math.floor(118 * k + r() * 20), gg = Math.floor(62 * k), bb = Math.floor(48 * k);
      c.fillStyle = `rgb(${rr},${gg},${bb})`; c.fillRect(x + 3, y + 3, bw - 6, rh - 6);
      c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(x + 3, y + rh - 7, bw - 6, 4);
      c.fillStyle = 'rgba(255,220,200,0.07)'; c.fillRect(x + 3, y + 3, bw - 6, 3);
    }
    blotches(c, w, h, r, 30, 90, 0.35);
    noiseFill2(c, w, h, r, 9000, 0.12);
  }, rep);
  TX.conc = canvasTex(512, 512, (c, w, h) => {
    noiseFill(c, w, h, r, '#9a9a96', 0.1, 14000, 2);
    blotches(c, w, h, r, 26, 110, 0.18); blotches(c, w, h, r, 14, 80, 0.08, false);
    for (let i = 0; i < 40; i++) { const x = r() * w, len = 40 + r() * 200; const g = c.createLinearGradient(0, 0, 0, len); g.addColorStop(0, 'rgba(20,20,20,0.18)'); g.addColorStop(1, 'rgba(20,20,20,0)'); c.fillStyle = g; c.save(); c.translate(x, r() * h * 0.3); c.fillRect(0, 0, 2 + r() * 5, len); c.restore(); }
    c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(0, 0, w, 3); c.fillRect(0, 0, 3, h);
    c.fillStyle = 'rgba(0,0,0,0.25)'; for (const [x, y] of [[w * 0.25, h * 0.5], [w * 0.75, h * 0.5], [w * 0.25, 0], [w * 0.75, 0]]) { c.beginPath(); c.arc(x, y + 30, 4, 0, TAU); c.fill(); }
  }, rep);
  TX.roof = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#6b7075'; c.fillRect(0, 0, w, h);
    const cols = 4, cw = w / cols;
    for (let i = 0; i < cols; i++) {
      const g = c.createLinearGradient(i * cw, 0, (i + 1) * cw, 0);
      g.addColorStop(0, '#2a2d31'); g.addColorStop(0.3, '#8a9096'); g.addColorStop(0.55, '#a9afb5'); g.addColorStop(0.85, '#50555a'); g.addColorStop(1, '#202326');
      c.fillStyle = g; c.fillRect(i * cw, 0, cw, h);
    }
    for (let j = 0; j < 4; j++) { c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(0, j * 64 + 58, w, 6); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(0, j * 64, w, 3); }
    noiseFill2(c, w, h, r, 3000, 0.1);
  }, rep);
  TX.stone = canvasTex(256, 256, (c, w, h) => {
    noiseFill(c, w, h, r, '#a19d96', 0.22, 9000, 1.5);
    blotches(c, w, h, r, 10, 60, 0.15);
    c.fillStyle = 'rgba(30,28,26,0.6)'; c.fillRect(0, 0, w, 3); c.fillRect(0, 0, 3, h); c.fillRect(0, h / 2, w / 2, 2); c.fillRect(w / 2, 0, 2, h / 2);
  }, rep);
  TX.wood = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#d8d2c8'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { c.strokeStyle = `rgba(60,40,30,${0.04 + r() * 0.1})`; c.lineWidth = 0.6 + r() * 1.6; c.beginPath(); const x = r() * w; c.moveTo(x, 0); c.bezierCurveTo(x + (r() - 0.5) * 12, h * 0.3, x + (r() - 0.5) * 12, h * 0.7, x + (r() - 0.5) * 6, h); c.stroke(); }
    blotches(c, w, h, r, 10, 50, 0.12);
  }, rep);
  TX.leaf = canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#7a7a7a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 2200; i++) { const v = r(); c.fillStyle = v < 0.5 ? `rgba(0,0,0,${0.25 + r() * 0.35})` : `rgba(255,255,255,${0.15 + r() * 0.3})`; const s = 3 + r() * 7; c.beginPath(); c.ellipse(r() * w, r() * h, s, s * 0.6, r() * 3, 0, TAU); c.fill(); }
  }, rep);
  TX.ground = canvasTex(512, 512, (c, w, h) => {
    noiseFill(c, w, h, r, '#8a8a8a', 0.35, 30000, 1.6);
    blotches(c, w, h, r, 30, 70, 0.22); blotches(c, w, h, r, 20, 50, 0.12, false);
  }, rep);
  TX.pave = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = '#3a3836'; c.fillRect(0, 0, w, h);
    const n = 4, s = w / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = 150 + Math.floor(r() * 40); c.fillStyle = `rgb(${k},${k - 4},${k - 10})`; c.fillRect(i * s + 3, j * s + 3, s - 6, s - 6);
    }
    noiseFill2(c, w, h, r, 16000, 0.18); blotches(c, w, h, r, 16, 70, 0.2);
  }, rep);
  TX.glow = canvasTex(128, 128, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.5)'); g.addColorStop(0.6, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }, { srgb: false });
  makeFacade(r); makeTrainTex(r); makeAtlas(r);
}
function noiseFill2(c, w, h, r, n, amp) {
  for (let i = 0; i < n; i++) { const v = (r() - 0.5) * amp; c.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`; c.fillRect(r() * w, r() * h, 1.5, 1.5); }
}

// Facade: 16 bays × 30 floors, colour + emissive (lit windows) in two canvases.
const FAC = { bays: 16, floors: 30, bayW: 3.0, floorH: 3.3 };
function makeFacade(r) {
  const W = 1024, H = 1020, cw = W / FAC.bays, ch = H / FAC.floors;
  const cc = document.createElement('canvas'); cc.width = W; cc.height = 1024;
  const ce = document.createElement('canvas'); ce.width = W; ce.height = 1024;
  const a = cc.getContext('2d'), e = ce.getContext('2d');
  noiseFill(a, W, 1024, r, '#b4b2ad', 0.08, 20000, 2);
  blotches(a, W, 1024, r, 40, 120, 0.12);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, 1024);
  for (let j = 0; j < FAC.floors; j++) {
    const y = j * ch;
    a.fillStyle = 'rgba(0,0,0,0.22)'; a.fillRect(0, y + ch - 3, W, 3);
    a.fillStyle = 'rgba(255,255,255,0.10)'; a.fillRect(0, y + ch - 6, W, 2);
    for (let i = 0; i < FAC.bays; i++) {
      const x = i * cw, wx = x + 9, wy = y + 6, ww = cw - 18, wh = ch - 13;
      a.fillStyle = '#1c2228'; a.fillRect(wx, wy, ww, wh);
      const gl = a.createLinearGradient(wx, wy, wx + ww, wy + wh); gl.addColorStop(0, 'rgba(120,140,160,0.35)'); gl.addColorStop(1, 'rgba(20,25,30,0)');
      a.fillStyle = gl; a.fillRect(wx, wy, ww, wh);
      a.fillStyle = '#5c6066'; a.fillRect(wx + ww / 2 - 1, wy, 2, wh); a.fillRect(wx - 1, wy + wh, ww + 2, 2);
      const lit = r() < 0.36;
      if (lit) {
        const warm = r() < 0.62, k = 0.55 + r() * 0.45;
        const cr = warm ? [255, 196, 120] : [200, 225, 255];
        const gr = e.createLinearGradient(0, wy, 0, wy + wh);
        gr.addColorStop(0, `rgba(${cr[0] * k | 0},${cr[1] * k | 0},${cr[2] * k | 0},1)`); gr.addColorStop(1, `rgba(${cr[0] * k * 0.6 | 0},${cr[1] * k * 0.6 | 0},${cr[2] * k * 0.6 | 0},1)`);
        e.fillStyle = gr; e.fillRect(wx, wy, ww, wh);
        if (r() < 0.5) { e.fillStyle = 'rgba(0,0,0,0.55)'; const cv = r(); e.fillRect(wx, wy, ww * cv * 0.5, wh); e.fillRect(wx + ww * (1 - cv * 0.4), wy, ww * cv * 0.4, wh); }
        if (r() < 0.3) { e.fillStyle = 'rgba(0,0,0,0.7)'; for (let k2 = 0; k2 < wh; k2 += 3) e.fillRect(wx, wy + k2, ww, 1); }
        if (r() < 0.25) { e.fillStyle = 'rgba(0,0,0,0.8)'; e.beginPath(); e.ellipse(wx + ww * (0.3 + r() * 0.4), wy + wh, 4, 8, 0, Math.PI, 0); e.fill(); }
        e.fillStyle = '#000'; e.fillRect(wx + ww / 2 - 1, wy, 2, wh);
        a.fillStyle = 'rgba(255,230,190,0.25)'; a.fillRect(wx, wy, ww, wh);
      } else if (r() < 0.12) { // AC unit / balcony rail under the window
        a.fillStyle = '#8d9092'; a.fillRect(wx + 2, wy + wh - 8, 14, 8);
      }
    }
  }
  TX.facC = new THREE.CanvasTexture(cc); TX.facC.colorSpace = THREE.SRGBColorSpace;
  TX.facE = new THREE.CanvasTexture(ce); TX.facE.colorSpace = THREE.SRGBColorSpace;
  for (const t of [TX.facC, TX.facE]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
}

// Train: interior strip (top half) + destination display + white / red patches (bottom half).
function makeTrainTex(r) {
  TX.train = canvasTex(1024, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, '#fffaf0'); g.addColorStop(0.35, '#f2f0e6'); g.addColorStop(1, '#b9bcb8');
    c.fillStyle = g; c.fillRect(0, 0, w, 128);
    c.fillStyle = '#d8d4c8'; for (let x = 0; x < w; x += 128) c.fillRect(x + 20, 4, 80, 16); // ad cards
    c.fillStyle = 'rgba(120,130,140,0.6)'; c.fillRect(0, 22, w, 2);
    for (let x = 6; x < w; x += 22) { c.fillStyle = 'rgba(90,95,100,0.7)'; c.fillRect(x, 24, 1, 14); c.beginPath(); c.arc(x + 0.5, 41, 3, 0, TAU); c.strokeStyle = 'rgba(80,85,90,0.8)'; c.lineWidth = 1.5; c.stroke(); }
    // passengers
    let x = 4;
    while (x < w - 20) {
      const stand = r() < 0.55, s = 0.85 + r() * 0.3, k = 30 + Math.floor(r() * 30);
      c.fillStyle = `rgb(${k},${k + 3},${k + 10})`;
      if (stand) {
        const hy = 46 + r() * 12;
        c.beginPath(); c.ellipse(x + 10 * s, hy, 7 * s, 8.5 * s, 0, 0, TAU); c.fill();
        c.beginPath(); c.moveTo(x - 4 * s, 128); c.quadraticCurveTo(x - 3 * s, hy + 12, x + 10 * s, hy + 10); c.quadraticCurveTo(x + 23 * s, hy + 12, x + 24 * s, 128); c.fill();
        if (r() < 0.4) { c.fillRect(x + 18 * s, hy - 26, 3, 28); } // arm to strap
        if (r() < 0.3) { c.fillStyle = 'rgba(160,200,255,0.9)'; c.fillRect(x + 6 * s, hy + 16, 6, 4); } // phone glow
        x += 22 * s + r() * 30;
      } else {
        const hy = 92 + r() * 6;
        c.beginPath(); c.ellipse(x + 9 * s, hy, 6.5 * s, 7.5 * s, 0, 0, TAU); c.fill();
        c.beginPath(); c.moveTo(x - 3, 128); c.quadraticCurveTo(x, hy + 10, x + 9 * s, hy + 9); c.quadraticCurveTo(x + 19 * s, hy + 10, x + 21 * s, 128); c.fill();
        x += 20 * s + r() * 12;
      }
      if (r() < 0.18) x += 40 + r() * 60;
    }
    // bottom: destination display
    c.fillStyle = '#050505'; c.fillRect(0, 128, 512, 64);
    c.fillStyle = '#ffb030'; c.font = `bold 40px ${JP_FONT}`; c.textBaseline = 'middle'; c.fillText('各停  汐見', 16, 160);
    c.fillStyle = '#7fe0ff'; c.font = 'bold 30px sans-serif'; c.fillText('LOCAL  SHIOMI', 250, 162);
    c.fillStyle = '#fff'; c.fillRect(600, 140, 100, 100);
    c.fillStyle = '#ff2a10'; c.fillRect(720, 140, 100, 100);
    c.fillStyle = '#0c1014'; c.fillRect(840, 140, 100, 100);
  }, {});
}
const TUV = { strip: [0, 0.5, 1, 1], dest: [0, 0.25, 0.5, 0.5], white: [0.6, 0.08, 0.68, 0.42], red: [0.71, 0.08, 0.8, 0.42] };

// Sign atlas 2048×1024 (glowing signs, shop fronts, boards).
const AW = 2048, AH = 1024;
const R = (x, y, w, h) => [x / AW, 1 - (y + h) / AH, (x + w) / AW, 1 - y / AH];
const AT = {
  station: R(0, 0, 1536, 160), koban: R(1536, 0, 512, 128), garage: R(0, 160, 768, 160), platform: R(768, 160, 512, 128),
  depart: R(1280, 160, 768, 160), shop: k => R(k * 256, 320, 256, 256), shopLow: k => R(k * 256, 320 + 150, 256, 106),
  notice: R(256, 576, 256, 192), plaque: R(512, 576, 128, 256), kiosk: R(640, 576, 512, 256), ads: R(1152, 576, 512, 256),
  tickets: R(1664, 576, 384, 256), kobanIn: R(0, 832, 256, 192), peg: R(256, 832, 512, 192), shoji: R(768, 832, 256, 192),
  gates: R(1024, 832, 512, 64), park: R(1024, 896, 512, 128), white: R(1990, 970, 40, 40),
  hosV: R(0, 576, 128, 256), er: R(128, 576, 128, 128), closed: R(128, 704, 128, 128), hosH: R(1536, 832, 448, 64), works: R(1536, 896, 448, 64),
};
function text(c, s, x, y, font, colr, align = 'left', base = 'middle') { c.font = font; c.fillStyle = colr; c.textAlign = align; c.textBaseline = base; c.fillText(s, x, y); }
function vtext(c, s, x, y, size, font, colr) { c.font = `${size}px ${font}`; c.fillStyle = colr; c.textAlign = 'center'; c.textBaseline = 'top'; [...s].forEach((ch, i) => c.fillText(ch, x, y + i * size * 1.02)); }
function lantern(c, x, y, rw, rh, colr, label) {
  const g = c.createRadialGradient(x, y, 1, x, y, rw * 1.1); g.addColorStop(0, '#fff2c0'); g.addColorStop(0.5, colr); g.addColorStop(1, '#3a0800');
  c.fillStyle = g; c.beginPath(); c.ellipse(x, y, rw, rh, 0, 0, TAU); c.fill();
  c.fillStyle = '#111'; c.fillRect(x - rw * 0.55, y - rh - 3, rw * 1.1, 4); c.fillRect(x - rw * 0.55, y + rh - 1, rw * 1.1, 4);
  c.strokeStyle = 'rgba(60,10,0,0.35)'; c.lineWidth = 1; for (let k = -2; k <= 2; k++) { c.beginPath(); c.ellipse(x, y + k * rh * 0.35, rw * Math.sqrt(1 - (k * 0.35) ** 2), 1.2, 0, 0, TAU); c.stroke(); }
  if (label) vtext(c, label, x, y - rh * 0.65, rh * 0.6, JP_SERIF, '#1a0500');
}
function makeAtlas(r) {
  TX.atlas = canvasTex(AW, AH, (c) => {
    c.fillStyle = '#101010'; c.fillRect(0, 0, AW, AH);
    // station sign
    { c.save(); c.translate(0, 0); const g = c.createLinearGradient(0, 0, 0, 160); g.addColorStop(0, '#f4f7f8'); g.addColorStop(1, '#dfe6ea'); c.fillStyle = g; c.fillRect(0, 0, 1536, 160);
      c.fillStyle = '#0f8f86'; c.fillRect(0, 128, 1536, 16); c.fillStyle = '#123'; c.fillRect(0, 0, 1536, 6);
      text(c, '灯町駅', 70, 70, `bold 104px ${JP_FONT}`, '#111821');
      text(c, 'Akarimachi Station', 1480, 64, `600 72px "Helvetica Neue",Arial,sans-serif`, '#18323a', 'right');
      text(c, 'あかりまち', 470, 104, `500 28px ${JP_FONT}`, '#333');
      c.fillStyle = '#0f8f86'; c.beginPath(); c.arc(560, 62, 30, 0, TAU); c.fill(); text(c, '灯', 560, 64, `bold 34px ${JP_FONT}`, '#fff', 'center');
      c.restore(); }
    // koban sign
    { c.fillStyle = '#f6f6f2'; c.fillRect(1536, 0, 512, 128); c.fillStyle = '#c9a43a'; c.beginPath(); c.arc(1600, 64, 34, 0, TAU); c.fill(); c.fillStyle = '#f6f6f2'; c.beginPath(); c.arc(1600, 64, 20, 0, TAU); c.fill(); c.fillStyle = '#c9a43a'; c.beginPath(); c.arc(1600, 64, 10, 0, TAU); c.fill();
      text(c, '交番', 1660, 58, `bold 78px ${JP_FONT}`, '#121212'); text(c, 'KOBAN', 1990, 66, `bold 54px Arial,sans-serif`, '#1a3570', 'right'); }
    // garage sign
    { c.fillStyle = '#f2efe6'; c.fillRect(0, 160, 768, 160); c.fillStyle = '#b8121a'; c.fillRect(0, 160, 768, 12); c.fillRect(0, 308, 768, 12);
      text(c, '神楽板金', 30, 236, `900 106px ${JP_FONT}`, '#b8121a');
      text(c, '鈑金・塗装', 740, 214, `bold 34px ${JP_FONT}`, '#222', 'right'); text(c, 'KAGURA BODY WORKS', 740, 262, `bold 28px Arial,sans-serif`, '#222', 'right'); }
    // platform name board
    { c.fillStyle = '#f5f7f7'; c.fillRect(768, 160, 512, 128); c.fillStyle = '#0f8f86'; c.fillRect(768, 248, 512, 40);
      text(c, '灯町', 1024, 196, `bold 60px ${JP_FONT}`, '#111', 'center'); text(c, 'Akarimachi', 1024, 236, `600 22px Arial`, '#333', 'center');
      text(c, '← 鈴ノ森', 780, 268, `bold 22px ${JP_FONT}`, '#fff'); text(c, '北口 →', 1268, 268, `bold 22px ${JP_FONT}`, '#fff', 'right'); }
    // departure board
    { c.fillStyle = '#060606'; c.fillRect(1280, 160, 768, 160); c.fillStyle = '#1a1a1a'; c.fillRect(1280, 160, 768, 34);
      text(c, '発車案内  Departures', 1296, 178, `bold 22px ${JP_FONT}`, '#ddd');
      const rows = [['各停', '汐見', '21:04', '#ffae2a'], ['快速', '北口・鈴ノ森', '21:09', '#ff4c3a'], ['各停', '汐見', '21:16', '#ffae2a']];
      rows.forEach((rw, i) => { const y = 214 + i * 36; text(c, rw[0], 1296, y, `bold 26px ${JP_FONT}`, rw[3]); text(c, rw[1], 1400, y, `bold 26px ${JP_FONT}`, '#ffd27a'); text(c, rw[2], 2030, y, `bold 28px monospace`, '#ffd27a', 'right'); }); }
    // shop fronts (arches): 8 variants, 256×256 each, arch tympanum on top, shopfront below
    const shops = [
      { bg: '#2a1408', glow: '#ffb35a', sign: '居酒屋 灯り', sc: '#ffe9c0', sb: '#401004', noren: '#1d2a52', nt: '酒', lan: '#ff3a14' },
      { bg: '#2e2a1a', glow: '#fff1c8', sign: '中華そば 高架下', sc: '#c41616', sb: '#ffd84a', noren: '#f2efe6', nt: 'らーめん', ntc: '#b01010' },
      { bg: '#1e1008', glow: '#e89a40', sign: '立ち飲み 七番', sc: '#ffd890', sb: '#1a0d06', noren: '#6b1414', nt: '七', lan: '#ffb020' },
      { shutter: true, sign: '本日休業' },
      { bg: '#2a0e06', glow: '#ff9a50', sign: 'やきとり 鳥鉄', sc: '#ffffff', sb: '#a8140c', noren: '#a8140c', nt: '焼鳥', lan: '#ff3a14' },
      { bg: '#24160c', glow: '#ffcf8a', sign: '喫茶 ガード', sc: '#3a2010', sb: '#e8d2a8', window: true },
      { bg: '#120818', glow: '#ff6ad0', sign: '円盤堂 RECORDS', sc: '#ff7ae0', sb: '#160818', records: true },
      { bg: '#0e1a10', glow: '#d8ffd0', sign: '花屋 小春', sc: '#ffffff', sb: '#2f6a3a', flowers: true },
    ];
    shops.forEach((s, k) => {
      const x0 = k * 256, y0 = 320;
      c.save(); c.beginPath(); c.rect(x0, y0, 256, 256); c.clip();
      // tympanum: dark lattice glass, warm light behind
      c.fillStyle = '#0b0b0d'; c.fillRect(x0, y0, 256, 256);
      if (s.shutter) {
        c.fillStyle = '#2b2d30'; c.fillRect(x0, y0 + 60, 256, 196);
        for (let y = y0 + 60; y < y0 + 256; y += 6) { c.fillStyle = 'rgba(255,255,255,0.07)'; c.fillRect(x0, y, 256, 2); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x0, y + 4, 256, 2); }
        c.fillStyle = '#d8d6cc'; c.fillRect(x0 + 90, y0 + 150, 76, 40); text(c, s.sign, x0 + 128, y0 + 170, `bold 15px ${JP_FONT}`, '#333', 'center');
        c.fillStyle = 'rgba(255,240,200,0.5)'; c.fillRect(x0 + 120, y0 + 64, 16, 6);
        c.restore(); return;
      }
      const tg = c.createRadialGradient(x0 + 128, y0 + 110, 10, x0 + 128, y0 + 110, 150); tg.addColorStop(0, s.glow); tg.addColorStop(1, '#100804');
      c.globalAlpha = 0.55; c.fillStyle = tg; c.fillRect(x0, y0, 256, 112); c.globalAlpha = 1;
      c.strokeStyle = '#141008'; c.lineWidth = 3; for (let x = x0; x < x0 + 256; x += 20) { c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y0 + 100); c.stroke(); } for (let y = y0 + 20; y < y0 + 100; y += 20) { c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + 256, y); c.stroke(); }
      // sign board
      c.fillStyle = s.sb; c.fillRect(x0 + 8, y0 + 100, 240, 34); c.strokeStyle = 'rgba(0,0,0,0.6)'; c.strokeRect(x0 + 8, y0 + 100, 240, 34);
      text(c, s.sign, x0 + 128, y0 + 118, `bold 22px ${JP_FONT}`, s.sc, 'center');
      // interior
      const ig = c.createLinearGradient(0, y0 + 134, 0, y0 + 256); ig.addColorStop(0, s.glow); ig.addColorStop(1, s.bg);
      c.fillStyle = ig; c.fillRect(x0 + 6, y0 + 134, 244, 122);
      // shelves / bottles / counter
      c.fillStyle = 'rgba(40,20,10,0.65)'; for (let y = y0 + 146; y < y0 + 200; y += 16) c.fillRect(x0 + 12, y, 232, 3);
      for (let i = 0; i < 40; i++) { c.fillStyle = `hsla(${r() * 360},50%,${30 + r() * 30}%,0.8)`; c.fillRect(x0 + 14 + r() * 226, y0 + 136 + Math.floor(r() * 4) * 16, 4, 10); }
      c.fillStyle = 'rgba(30,14,6,0.9)'; c.fillRect(x0 + 6, y0 + 214, 244, 42); c.fillStyle = 'rgba(255,220,170,0.25)'; c.fillRect(x0 + 6, y0 + 214, 244, 3);
      // customers silhouettes
      for (let i = 0; i < 3; i++) if (r() < 0.75) { const px = x0 + 40 + i * 70 + r() * 20; c.fillStyle = '#0e0806'; c.beginPath(); c.arc(px, y0 + 196, 9, 0, TAU); c.fill(); c.fillRect(px - 13, y0 + 205, 26, 51); }
      if (s.window) { c.fillStyle = 'rgba(255,240,210,0.15)'; c.fillRect(x0 + 20, y0 + 140, 216, 70); c.strokeStyle = '#2a1a0a'; c.lineWidth = 4; c.strokeRect(x0 + 20, y0 + 140, 216, 70); c.beginPath(); c.moveTo(x0 + 128, y0 + 140); c.lineTo(x0 + 128, y0 + 210); c.stroke(); }
      if (s.records) { for (let i = 0; i < 18; i++) { c.fillStyle = `hsl(${r() * 360},60%,${35 + r() * 20}%)`; c.fillRect(x0 + 14 + i * 13, y0 + 186, 11, 26); } text(c, 'OPEN', x0 + 210, y0 + 150, 'bold 16px Arial', '#7affff', 'center'); }
      if (s.flowers) { for (let i = 0; i < 60; i++) { c.fillStyle = `hsl(${pick(r, [0, 40, 320, 50, 280])},70%,${50 + r() * 20}%)`; c.beginPath(); c.arc(x0 + 12 + r() * 232, y0 + 200 + r() * 50, 3 + r() * 4, 0, TAU); c.fill(); } }
      // noren
      if (s.noren) {
        const panels = 4, pw = 200 / panels;
        for (let i = 0; i < panels; i++) { c.fillStyle = s.noren; c.fillRect(x0 + 28 + i * pw, y0 + 136, pw - 3, 48); }
        c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x0 + 28, y0 + 136, 200, 4);
        text(c, s.nt, x0 + 128, y0 + 162, `bold 26px ${JP_SERIF}`, s.ntc || '#f4efe4', 'center');
      }
      if (s.lan) { lantern(c, x0 + 20, y0 + 172, 13, 20, s.lan, ''); lantern(c, x0 + 236, y0 + 172, 13, 20, s.lan, ''); }
      c.restore();
    });
    // notice board
    { const x0 = 256, y0 = 576; c.fillStyle = '#5a4a32'; c.fillRect(x0, y0, 256, 192); c.fillStyle = '#c9b48a'; c.fillRect(x0 + 8, y0 + 8, 240, 176);
      const posters = [['防犯', '#e8f0ff', '#2244aa'], ['交通安全', '#fff3d0', '#c03010'], ['お知らせ', '#ffffff', '#222'], ['落とし物', '#e8ffe8', '#207040'], ['夜道注意', '#ffe8f0', '#a01050']];
      posters.forEach((p, i) => { const px = x0 + 14 + (i % 3) * 78, py = y0 + 14 + Math.floor(i / 3) * 86; c.fillStyle = p[1]; c.fillRect(px, py, 70, 78); text(c, p[0], px + 35, py + 16, `bold 13px ${JP_FONT}`, p[2], 'center'); c.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 0; k < 5; k++) c.fillRect(px + 8, py + 32 + k * 8, 54 - (k % 2) * 14, 3); c.fillStyle = '#c22'; c.beginPath(); c.arc(px + 35, py + 3, 3, 0, TAU); c.fill(); }); }
    // torii plaque
    { const x0 = 512, y0 = 576; c.fillStyle = '#0b0f1c'; c.fillRect(x0, y0, 128, 256); c.strokeStyle = '#c9a24a'; c.lineWidth = 8; c.strokeRect(x0 + 6, y0 + 6, 116, 244); vtext(c, '鈴ノ森', x0 + 64, y0 + 30, 62, JP_SERIF, '#e5c05a'); }
    // kiosk
    { const x0 = 640, y0 = 576; const g = c.createLinearGradient(0, y0, 0, y0 + 256); g.addColorStop(0, '#fbfdff'); g.addColorStop(1, '#c8d4dc'); c.fillStyle = g; c.fillRect(x0, y0, 512, 256);
      c.fillStyle = '#e8402a'; c.fillRect(x0, y0, 512, 40); text(c, 'あかりマート  AKARI MART', x0 + 256, y0 + 21, `bold 26px ${JP_FONT}`, '#fff', 'center');
      for (let s = 0; s < 4; s++) { c.fillStyle = '#9aa4ac'; c.fillRect(x0 + 10, y0 + 70 + s * 44, 492, 4); for (let i = 0; i < 46; i++) { c.fillStyle = `hsl(${r() * 360},55%,${45 + r() * 25}%)`; c.fillRect(x0 + 12 + i * 10.6, y0 + 52 + s * 44, 8, 18); } }
      for (let i = 0; i < 4; i++) { const px = x0 + 60 + i * 120 + r() * 30; c.fillStyle = 'rgba(30,34,40,0.85)'; c.beginPath(); c.arc(px, y0 + 160, 11, 0, TAU); c.fill(); c.fillRect(px - 15, y0 + 172, 30, 84); }
      c.fillStyle = 'rgba(40,50,60,0.6)'; for (let x = 0; x < 512; x += 128) c.fillRect(x0 + x, y0 + 40, 4, 216); }
    // ads
    { const x0 = 1152, y0 = 576; let g = c.createLinearGradient(0, y0, 0, y0 + 256); g.addColorStop(0, '#0d2a5a'); g.addColorStop(1, '#5aa0d8'); c.fillStyle = g; c.fillRect(x0, y0, 256, 256);
      c.fillStyle = '#e8f0ff'; c.beginPath(); c.moveTo(x0 + 30, y0 + 200); c.lineTo(x0 + 128, y0 + 90); c.lineTo(x0 + 226, y0 + 200); c.fill(); c.fillStyle = '#244a7a'; c.fillRect(x0, y0 + 200, 256, 56);
      text(c, '夜行バスで、雪の町へ。', x0 + 128, y0 + 40, `bold 20px ${JP_FONT}`, '#fff', 'center'); text(c, '北へ 2,980円〜', x0 + 128, y0 + 228, `bold 22px ${JP_FONT}`, '#ffe070', 'center');
      g = c.createLinearGradient(x0 + 256, 0, x0 + 512, 0); g.addColorStop(0, '#ff5a8a'); g.addColorStop(1, '#ffb05a'); c.fillStyle = g; c.fillRect(x0 + 256, y0, 256, 256);
      c.fillStyle = '#fff'; c.beginPath(); c.roundRect(x0 + 350, y0 + 60, 68, 150, 18); c.fill(); c.fillStyle = '#ff5a8a'; c.fillRect(x0 + 350, y0 + 110, 68, 40);
      text(c, 'ソーダ水', x0 + 384, y0 + 34, `bold 26px ${JP_FONT}`, '#fff', 'center'); text(c, 'SHUWA', x0 + 384, y0 + 131, 'bold 18px Arial', '#fff', 'center'); text(c, '夜をはじけろ。', x0 + 384, y0 + 234, `bold 18px ${JP_FONT}`, '#fff', 'center'); }
    // tickets
    { const x0 = 1664, y0 = 576; c.fillStyle = '#d9dde0'; c.fillRect(x0, y0, 384, 256); c.fillStyle = '#16365e'; c.fillRect(x0, y0, 384, 46);
      text(c, 'きっぷうりば  Tickets', x0 + 192, y0 + 24, `bold 24px ${JP_FONT}`, '#fff', 'center');
      for (let i = 0; i < 4; i++) { const px = x0 + 14 + i * 92; c.fillStyle = '#b8bec4'; c.fillRect(px, y0 + 60, 80, 196); c.fillStyle = '#2a8ae0'; c.fillRect(px + 10, y0 + 76, 60, 46); c.fillStyle = '#9fd4ff'; c.fillRect(px + 14, y0 + 80, 52, 10); c.fillStyle = '#333'; c.fillRect(px + 30, y0 + 140, 20, 6); c.fillStyle = '#ff9a20'; c.fillRect(px + 12, y0 + 136, 8, 8); } }
    // koban interior
    { const x0 = 0, y0 = 832; const g = c.createLinearGradient(0, y0, 0, y0 + 192); g.addColorStop(0, '#f6f8f4'); g.addColorStop(1, '#a8aea8'); c.fillStyle = g; c.fillRect(x0, y0, 256, 192);
      c.fillStyle = '#5a6c80'; c.fillRect(x0 + 20, y0 + 30, 90, 60); c.fillStyle = '#d0d6dc'; c.fillRect(x0 + 24, y0 + 34, 82, 52); c.fillStyle = '#7a8a5a'; for (let i = 0; i < 12; i++) c.fillRect(x0 + 26 + r() * 74, y0 + 36 + r() * 44, 6, 4);
      c.fillStyle = '#8a7050'; c.fillRect(x0 + 10, y0 + 132, 236, 60); c.fillStyle = '#3a3a40'; c.fillRect(x0 + 160, y0 + 108, 40, 26);
      c.fillStyle = '#1a2230'; c.beginPath(); c.arc(x0 + 150, y0 + 92, 13, 0, TAU); c.fill(); c.fillRect(x0 + 134, y0 + 104, 32, 30); c.fillStyle = '#26324a'; c.fillRect(x0 + 136, y0 + 78, 28, 7); }
    // garage pegboard
    { const x0 = 256, y0 = 832; c.fillStyle = '#8c8a7e'; c.fillRect(x0, y0, 512, 192); c.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 6; y < 192; y += 12) for (let x = 6; x < 512; x += 12) c.fillRect(x0 + x, y0 + y, 2, 2);
      for (let i = 0; i < 26; i++) { const px = x0 + 14 + i * 19, py = y0 + 20 + (i % 3) * 8; c.fillStyle = pick(r, ['#c42020', '#202020', '#3060c0', '#888']); c.fillRect(px, py, 5, 40 + r() * 30); c.fillRect(px - 3, py, 11, 7); }
      c.fillStyle = '#c42020'; c.fillRect(x0 + 20, y0 + 120, 200, 60); c.fillStyle = '#2a2a2a'; for (let k = 0; k < 4; k++) c.fillRect(x0 + 24, y0 + 124 + k * 14, 192, 10); c.fillStyle = '#ddd'; for (let k = 0; k < 4; k++) c.fillRect(x0 + 110, y0 + 128 + k * 14, 20, 3);
      c.fillStyle = '#f2d020'; c.fillRect(x0 + 300, y0 + 110, 180, 30); text(c, '安全第一', x0 + 390, y0 + 126, `bold 22px ${JP_FONT}`, '#111', 'center'); }
    // shoji / lattice doors with warm light
    { const x0 = 768, y0 = 832; c.fillStyle = '#ffd89a'; c.fillRect(x0, y0, 256, 192); const g = c.createRadialGradient(x0 + 128, y0 + 100, 10, x0 + 128, y0 + 100, 160); g.addColorStop(0, 'rgba(255,240,200,1)'); g.addColorStop(1, 'rgba(200,110,40,1)'); c.fillStyle = g; c.fillRect(x0, y0, 256, 192);
      c.strokeStyle = '#3a1a0a'; c.lineWidth = 3; for (let x = 0; x <= 256; x += 16) { c.beginPath(); c.moveTo(x0 + x, y0); c.lineTo(x0 + x, y0 + 192); c.stroke(); } for (let y = 0; y <= 192; y += 16) { c.beginPath(); c.moveTo(x0, y0 + y); c.lineTo(x0 + 256, y0 + y); c.stroke(); }
      c.lineWidth = 8; c.strokeStyle = '#5a1608'; c.strokeRect(x0 + 2, y0 + 2, 252, 188); c.beginPath(); c.moveTo(x0 + 128, y0); c.lineTo(x0 + 128, y0 + 192); c.stroke(); }
    // ticket gate overhead
    { c.fillStyle = '#16365e'; c.fillRect(1024, 832, 512, 64); text(c, '改札口  Ticket Gates  →', 1280, 864, `bold 30px ${JP_FONT}`, '#fff', 'center'); }
    // park name board
    { c.fillStyle = '#3b2a1a'; c.fillRect(1024, 896, 512, 128); c.fillStyle = '#e9dcc0'; c.fillRect(1032, 904, 496, 112); text(c, '鈴ノ森公園', 1280, 946, `bold 52px ${JP_SERIF}`, '#2a1a0a', 'center'); text(c, 'SUZUNOMORI PARK', 1280, 994, 'bold 24px Arial', '#4a3a2a', 'center'); }
    // hospital: vertical pylon face, emergency box, horizontal band
    { const x0 = 0, y0 = 576; c.fillStyle = '#f7fafb'; c.fillRect(x0, y0, 128, 256); c.fillStyle = '#1f7fa8'; c.fillRect(x0, y0, 128, 64);
      c.fillStyle = '#fff'; c.beginPath(); c.arc(x0 + 64, y0 + 32, 24, 0, TAU); c.fill(); text(c, 'H', x0 + 64, y0 + 34, 'bold 34px Arial,sans-serif', '#1f7fa8', 'center');
      vtext(c, '汐見病院', x0 + 64, y0 + 72, 40, `bold ${JP_FONT}`, '#14303e'); c.fillStyle = '#1f7fa8'; c.fillRect(x0, y0 + 240, 128, 16); }
    { const x0 = 128, y0 = 576; c.fillStyle = '#d0141c'; c.fillRect(x0, y0, 128, 128); c.fillStyle = '#fff'; c.fillRect(x0 + 6, y0 + 6, 116, 74);
      text(c, '救急', x0 + 64, y0 + 44, `900 52px ${JP_FONT}`, '#d0141c', 'center'); text(c, 'EMERGENCY', x0 + 64, y0 + 98, 'bold 17px Arial,sans-serif', '#fff', 'center'); text(c, '24h  →', x0 + 64, y0 + 118, 'bold 14px Arial,sans-serif', '#ffd8d8', 'center'); }
    { const x0 = 128, y0 = 704; c.fillStyle = '#f4f4f0'; c.fillRect(x0, y0, 128, 128); c.fillStyle = '#d01818'; c.beginPath(); c.arc(x0 + 64, y0 + 46, 36, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.fillRect(x0 + 36, y0 + 40, 56, 12);
      text(c, '通行止め', x0 + 64, y0 + 100, `bold 24px ${JP_FONT}`, '#111', 'center'); text(c, 'ROAD CLOSED', x0 + 64, y0 + 120, 'bold 12px Arial,sans-serif', '#333', 'center'); }
    { const x0 = 1536, y0 = 832; c.fillStyle = '#f7fafb'; c.fillRect(x0, y0, 448, 64); c.fillStyle = '#1f7fa8'; c.fillRect(x0, y0, 64, 64); text(c, 'H', x0 + 32, y0 + 34, 'bold 40px Arial,sans-serif', '#fff', 'center');
      text(c, '汐見病院', x0 + 80, y0 + 33, `bold 40px ${JP_FONT}`, '#14303e'); text(c, 'SHIOMI HOSPITAL', x0 + 436, y0 + 34, 'bold 20px Arial,sans-serif', '#1f7fa8', 'right'); }
    { const x0 = 1536, y0 = 896; c.save(); c.beginPath(); c.rect(x0, y0, 448, 64); c.clip(); for (let i = 0; i < 15; i++) { c.fillStyle = i % 2 ? '#f4f4f0' : '#e8a010'; c.beginPath(); c.moveTo(x0 + i * 32, y0); c.lineTo(x0 + i * 32 + 32, y0); c.lineTo(x0 + i * 32 + 8, y0 + 64); c.lineTo(x0 + i * 32 - 24, y0 + 64); c.fill(); }
      c.fillStyle = '#f4f4f0'; c.fillRect(x0 + 104, y0 + 8, 240, 48); text(c, 'この先 工事中', x0 + 224, y0 + 26, `bold 22px ${JP_FONT}`, '#111', 'center'); text(c, 'ROAD WORKS AHEAD', x0 + 224, y0 + 47, 'bold 13px Arial,sans-serif', '#333', 'center'); c.restore(); }
    c.fillStyle = '#ffffff'; c.fillRect(1984, 960, 64, 64);
  }, { aniso: 8 });
}

// ───────────────────────── materials ─────────────────────────
const M = {};
let farMat, towerMat, airMat, clockTex, clockCtx, clockMin = -1;
const FAR_VS = /* glsl */`
attribute vec3 aCol; attribute float aWin; attribute vec3 aGlow;
varying vec3 vCol; varying vec3 vGlow; varying vec2 vUv; varying float vWin; varying float vDist; varying vec3 vN;
void main(){ vCol = aCol; vGlow = aGlow; vUv = uv; vWin = aWin; vN = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position, 1.0); vDist = distance(wp.xyz, cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * wp; }`;
const FAR_FS = /* glsl */`
uniform vec3 uFog; uniform vec3 uSun; uniform float uFogK, uAmb, uWinK, uNight;
varying vec3 vCol; varying vec3 vGlow; varying vec2 vUv; varying float vWin; varying float vDist; varying vec3 vN;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 g = vUv / vec2(3.0, 3.4); vec2 cell = floor(g); vec2 f = fract(g);
  float inW = step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.80);
  // daylight: faces shaded by the sun (roofs brightest), glazing reads as darker glass bands, fading to an average far away
  vec3 n = normalize(vN); float day = 1.0 - uNight;
  float sh = n.y > 0.6 ? 1.12 : 0.58 + 0.55 * max(dot(n, uSun), 0.0) + 0.08 * n.x;
  vec3 base = vCol * uAmb * mix(1.0, sh, day);
  float wpx = length(fwidth(g)), facade = step(4.0, vUv.y);
  float glaze = inW * facade * (1.0 - smoothstep(0.3, 0.9, wpx));
  base = mix(base, base * 0.5 + vec3(0.035, 0.05, 0.07) * uAmb, glaze * day);
  base *= 1.0 - 0.2 * day * facade * smoothstep(0.3, 0.9, wpx);
  float h = hash(cell);
  // windows light in runs along a floor (offices / flats), not as random dots; a few whole floors stay dark
  float run = hash(vec2(floor(cell.x / 5.0) + cell.y * 17.0, cell.y));
  float flr = hash(vec2(cell.y, 3.7));
  float lit = step(1.0 - min(vWin * 2.3, 0.95), run) * step(0.18, h) * step(0.12, flr) * inW * step(4.0, vUv.y);
  vec3 wc = mix(vec3(1.0, 0.72, 0.42), vec3(0.74, 0.86, 1.0), step(0.55, fract(run * 13.7)));
  vec3 win = wc * lit * uWinK * (0.55 + 0.8 * fract(h * 31.1));
  // when a window cell shrinks below a couple of pixels, fade to its average brightness so far towers read as lit, not as sparse dots
  float px = length(fwidth(g));
  vec3 avg = vec3(0.95, 0.82, 0.66) * min(vWin * 2.3, 0.95) * 0.82 * 0.36 * uWinK * 1.1 * step(4.0, vUv.y);
  win = mix(win, avg, smoothstep(0.3, 0.9, px)) * uNight + vec3(0.9, 0.72, 0.55) * vWin * 0.06 * uNight; // + faint facade glow
  float fogF = 1.0 - exp(-vDist * uFogK);
  vec3 c = mix(base, uFog, fogF) + (win + vGlow * uNight) * (1.0 - fogF * 0.8);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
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
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, ...o });
  M.brick = std({ map: TX.brick, roughness: 0.9 });
  M.conc = std({ map: TX.conc });
  M.metal = std({ roughness: 0.45, metalness: 0.65 });
  M.wood = std({ map: TX.wood, roughness: 0.7 });
  M.roof = std({ map: TX.roof, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide });
  M.stone = std({ map: TX.stone, roughness: 0.9 });
  M.leaf = std({ map: TX.leaf, roughness: 0.95 });
  const leafTex = canvasTex(256, 256, drawLeafAtlas, { aniso: 4 });
  M.leafc = std({ map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.92 });
  M.cherryc = std({ map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9, emissive: new THREE.Color(1.0, 0.62, 0.74), emissiveIntensity: 0.45 });
  M.cherryc.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;'); };
  M.cherryc.customProgramCacheKey = () => 'lm-cherryc';
  M.cherry = std({ map: TX.leaf, roughness: 0.9, emissive: new THREE.Color(1.0, 0.62, 0.74), emissiveIntensity: 0.5 });
  M.cherry.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;'); };
  M.cherry.customProgramCacheKey = () => 'lm-cherry';
  // floodlit vermilion (torii, hall pillars): the wood keeps its texture but carries a warm glow scaled by vertex colour
  M.woodLit = std({ map: TX.wood, roughness: 0.6, emissive: new THREE.Color(1.0, 0.55, 0.38), emissiveIntensity: 0.3 });
  M.woodLit.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor.rgb;'); };
  M.woodLit.customProgramCacheKey = () => 'lm-woodlit';
  M.groundN = std({ map: TX.ground, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  M.groundP = std({ map: TX.pave, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  try { if (env.applyWetReflection) env.applyWetReflection(M.groundP, { strength: 0.7, puddles: 0.5 }); } catch (e) { /* optional */ }
  M.em = new THREE.MeshBasicMaterial({ vertexColors: true });
  M.atlasEm = new THREE.MeshBasicMaterial({ vertexColors: true, map: TX.atlas });
  M.atlasPr = std({ map: TX.atlas, roughness: 0.7 });
  M.glow = new THREE.MeshBasicMaterial({ map: TX.glow, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  fadeFar(M.glow, 60, 170);
  M.facade = std({ map: TX.facC, emissiveMap: TX.facE, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.8, metalness: 0.05 });
  M.trainBody = std({ roughness: 0.32, metalness: 0.75 });
  M.trainWin = new THREE.MeshBasicMaterial({ vertexColors: true, map: TX.train });
  const farU = () => ({ uFog: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uFogK: { value: 0.0021 }, uAmb: { value: 0.05 }, uWinK: { value: 1.6 }, uNight: { value: 1 } });
  farMat = new THREE.ShaderMaterial({ uniforms: farU(), vertexShader: FAR_VS, fragmentShader: FAR_FS, fog: false });
  towerMat = new THREE.ShaderMaterial({ uniforms: farU(), vertexShader: FAR_VS, fragmentShader: FAR_FS, fog: false });
  towerMat.uniforms.uFogK.value = 0.0013;
  airMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: /* glsl */`attribute float aPhase; attribute float aWhite; uniform float uTime; uniform float uPx; varying float vOn; varying float vW;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; float d = -mv.z;
        float t = fract(uTime * (aWhite > 0.5 ? 1.1 : 0.5) + aPhase); vOn = aWhite > 0.5 ? step(t, 0.06) : smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.25, 0.42, t)); vW = aWhite;
        gl_PointSize = clamp(uPx * 2600.0 / d, 2.5, 11.0) * (aWhite > 0.5 ? 1.3 : 1.0); }`,
    fragmentShader: /* glsl */`varying float vOn; varying float vW; void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.0, length(c));
      vec3 colr = mix(vec3(1.0, 0.06, 0.02) * 5.0, vec3(4.0, 4.4, 5.0), vW); gl_FragColor = vec4(colr * vOn * a, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  // station clock face (redrawn once per game minute)
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; clockCtx = cv.getContext('2d');
  clockTex = new THREE.CanvasTexture(cv); clockTex.colorSpace = THREE.SRGBColorSpace; clockTex.anisotropy = 8;
  M.clock = new THREE.MeshBasicMaterial({ map: clockTex, color: new THREE.Color(0.95, 0.95, 0.92) });
}
function drawClock(hour) {
  const c = clockCtx, h = Math.floor(hour) % 12, m = Math.floor((hour % 1) * 60);
  c.fillStyle = '#f6f4ee'; c.beginPath(); c.arc(128, 128, 126, 0, TAU); c.fill();
  c.lineWidth = 10; c.strokeStyle = '#1c2a30'; c.beginPath(); c.arc(128, 128, 120, 0, TAU); c.stroke();
  for (let i = 0; i < 60; i++) { const a = i / 60 * TAU, l = i % 5 ? 6 : 18, w = i % 5 ? 2 : 6; c.lineWidth = w; c.beginPath(); c.moveTo(128 + Math.sin(a) * 108, 128 - Math.cos(a) * 108); c.lineTo(128 + Math.sin(a) * (108 - l), 128 - Math.cos(a) * (108 - l)); c.stroke(); }
  const hand = (a, len, w, colr) => { c.lineWidth = w; c.strokeStyle = colr; c.lineCap = 'round'; c.beginPath(); c.moveTo(128 - Math.sin(a) * 14, 128 + Math.cos(a) * 14); c.lineTo(128 + Math.sin(a) * len, 128 - Math.cos(a) * len); c.stroke(); };
  hand((h + m / 60) / 12 * TAU, 62, 10, '#111'); hand(m / 60 * TAU, 92, 6, '#111');
  c.fillStyle = '#0f8f86'; c.beginPath(); c.arc(128, 128, 7, 0, TAU); c.fill();
  text(c, 'AKARIMACHI', 128, 172, 'bold 15px Arial', '#556', 'center');
  clockTex.needsUpdate = true;
}

// ───────────────────────── builders per area × material ─────────────────────────
const BUILD = new Map();
const AREA = { perim: 'edge', bank: 'edge', rail: 'edge', misc: 'mid', park: 'mid' };
function B(area, mat) { area = AREA[area] || area; const k = area + '|' + mat; let b = BUILD.get(k); if (!b) { b = new MB(); b.area = area; b.mat = mat; BUILD.set(k, b); } return b; }
const meshes = [];
const MAT_OPTS = {
  brick: { cast: true, recv: true }, conc: { cast: true, recv: true }, metal: { cast: true, recv: false }, wood: { cast: true, recv: true },
  roof: { cast: true, recv: true }, woodLit: { cast: true, recv: true }, stone: { cast: true, recv: true }, leaf: { cast: true, recv: true }, leafc: { cast: false, recv: false }, cherryc: { cast: false, recv: false }, // canopies: no visible shadow at night cherry: { cast: true, recv: false },
  groundN: { layer: LAYER.GROUND, recv: true }, groundP: { layer: LAYER.GROUND, recv: true }, em: {}, atlasEm: {}, atlasPr: { recv: true },
  glow: { layer: LAYER.FX, order: 5 }, facade: { cast: true, recv: true }, xsign: {},
};
function addMesh(geo, mat, o = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = !!o.cast && G.quality.shadows !== false; m.receiveShadow = !!o.recv;
  if (o.layer !== undefined) m.layers.set(o.layer);
  if (o.order) m.renderOrder = o.order;
  m.matrixAutoUpdate = false; m.updateMatrix();
  G.scene.add(m); meshes.push(m);
  return m;
}
function flushBuilders() {
  for (const b of BUILD.values()) {
    if (!b.n) continue;
    const far = b.area === 'far', o = MAT_OPTS[b.mat] || {};
    // round 3.1 (pfs): the map-edge batches (perimeter, banks, railway) ring the whole city, so as one mesh each they were
    // drawn in every pass from everywhere; the heavy ones are split into 3 × 3 cells (172 m) so the main,
    // mirror (110 m far plane) and shadow (90 m box) passes cull the cells they cannot see. Same triangles, same picture.
    // Only batches ≥ 9k triangles, and cells under 2.5k triangles stay merged (draw calls matter too).
    if (b.area === 'edge' && b.n >= 27000) {
      const whole = b.build(), parts = splitGeoGrid(whole, { cell: 172, n: 3, maxTri: 120, minTris: 2500 });
      for (const pt of parts) { const m = addMesh(pt.geo, M[b.mat], o); m.name = 'lm.' + b.area + '.' + b.mat; }
      whole.dispose();
      continue;
    }
    const m = addMesh(b.build(), M[b.mat], far ? { ...o, cast: false, recv: false } : o); m.name = 'lm.' + b.area + '.' + b.mat;
    if (far) m.userData.noMirror = b.mat !== 'em'; // the viaduct's sodium lamps reflect in the canal, nothing else far does
  }
  BUILD.clear();
}
// glow pool on the ground (or any horizontal plane)
function glowH(area, x, y, z, size, cl) { const h = size / 2; B(area, 'glow').hrect(x - h, z - h, x + h, z + h, y, cl, 1, [0, 0, 1, 1]); }
// vertical glow halo facing (nx,nz)
function glowV(area, x, y, z, size, nx, nz, cl) {
  const h = size / 2, lx = nz, lz = -nx; // wall() front normal = (B−A) × up = (−dz, dx)
  B(area, 'glow').wall(x - lx * h, z - lz * h, x + lx * h, z + lz * h, y - h, y + h, [0, 0, 1, 1], cl);
}

// shared geometry templates
const geoT = {};
function tmpl() {
  // stone lantern (tōrō): stone part + light box
  const parts = [];
  const add = (g, y) => { g.translate(0, y, 0); parts.push(g); };
  add(new THREE.CylinderGeometry(0.42, 0.5, 0.25, 6), 0.125);
  add(new THREE.CylinderGeometry(0.3, 0.36, 0.2, 6), 0.35);
  add(new THREE.CylinderGeometry(0.15, 0.17, 1.0, 8), 0.95);
  add(new THREE.CylinderGeometry(0.38, 0.2, 0.22, 6), 1.56);
  add(new THREE.CylinderGeometry(0.02, 0.62, 0.42, 6), 2.33);
  add(new THREE.CylinderGeometry(0.64, 0.64, 0.06, 6), 2.12);
  add(new THREE.SphereGeometry(0.11, 8, 6), 2.6);
  for (const k of [[0.22, 0.22], [-0.22, 0.22], [0.22, -0.22], [-0.22, -0.22]]) { const g = new THREE.BoxGeometry(0.07, 0.42, 0.07); g.translate(k[0], 1.88, k[1]); parts.push(g); }
  geoT.toroStone = parts.map(g => g.index ? g.toNonIndexed() : g);
  // komainu (stylised guardian lion), facing +z
  const k = [];
  const kb = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); k.push(g); };
  kb(1.1, 0.9, 1.5, 0, 0.45, 0); kb(1.0, 0.12, 1.4, 0, 0.96, 0); // plinth
  kb(0.6, 0.45, 0.9, 0, 1.25, -0.15); // haunches
  kb(0.55, 0.7, 0.4, 0, 1.4, 0.25); // chest
  const head = new THREE.IcosahedronGeometry(0.3, 1); head.translate(0, 1.95, 0.32); k.push(head);
  const mane = new THREE.IcosahedronGeometry(0.36, 1); mane.scale(1, 1, 0.7); mane.translate(0, 1.88, 0.18); k.push(mane);
  kb(0.14, 0.5, 0.14, -0.17, 1.27, 0.42); kb(0.14, 0.5, 0.14, 0.17, 1.27, 0.42); // forelegs
  kb(0.24, 0.12, 0.18, 0, 1.86, 0.6); // snout
  const tail = new THREE.IcosahedronGeometry(0.2, 0); tail.translate(0, 1.6, -0.55); k.push(tail);
  geoT.komainu = k.map(g => g.index ? g.toNonIndexed() : g);
}
function placeParts(b, parts, x, y, z, ry, cl, s = 1, sc = 1) {
  const m = new THREE.Matrix4().makeRotationY(ry); m.scale(new THREE.Vector3(sc, sc, sc)); m.setPosition(x, y, z);
  for (const p of parts) { const g = p.clone(); g.applyMatrix4(m); b.geo(g, cl, s); }
}

// ───────────────────────── trees ─────────────────────────
/** Foliage as alpha-tested leaf cards (many small leaves per card), normals pointing out of the crown. */
const _lc = new THREE.Color();
function leafCards(b, r, cx, cy, cz, rad, sy, cl) {
  const n = Math.round(8 + 2.4 * rad * rad);
  for (let k = 0; k < n; k++) {
    let ux, uy, uz, l2; do { ux = r() * 2 - 1; uy = r() * 2 - 1; uz = r() * 2 - 1; l2 = ux * ux + uy * uy + uz * uz; } while (l2 > 1 || l2 < 0.05);
    const L = Math.sqrt(l2), sh = 0.6 + 0.4 * L;
    const px = cx + ux / L * sh * rad, py = cy + uy / L * sh * rad * sy, pz = cz + uz / L * sh * rad;
    const on = new THREE.Vector3(ux, uy * 0.8 + 0.2, uz).normalize();
    const t = new THREE.Vector3(r() * 2 - 1, (r() * 2 - 1) * 0.6, r() * 2 - 1).normalize();
    const bb = new THREE.Vector3().crossVectors(on, t); if (bb.lengthSq() < 1e-3) bb.set(0, 1, 0); bb.normalize(); t.crossVectors(bb, on).normalize();
    const hs = rad * (0.4 + r() * 0.18), q = k & 3, u0 = (q & 1) * 0.5, v0 = (q >> 1) * 0.5;
    _lc.copy(cl).multiplyScalar((0.55 + 0.45 * (uy / L * 0.5 + 0.5)) * (0.75 + r() * 0.45));
    const P = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, -1, 0, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
    for (const [a1, b1, u, v] of P) b.v(px + (t.x * a1 + bb.x * b1) * hs, py + (t.y * a1 + bb.y * b1) * hs, pz + (t.z * a1 + bb.z * b1) * hs, on.x, on.y, on.z, u0 + u * 0.5, v0 + v * 0.5, _lc);
  }
}
function drawLeafAtlas(c, w, h) {
  c.clearRect(0, 0, w, h);
  const rr = rng(4243), q = w / 2;
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell & 1) * q, oy = (cell >> 1) * q;
    c.strokeStyle = 'rgb(70,60,50)'; c.lineWidth = 2;
    for (let t = 0; t < 3; t++) { c.beginPath(); c.moveTo(ox + q * 0.5, oy + q * 0.95); c.lineTo(ox + q * (0.2 + rr() * 0.6), oy + q * (0.15 + rr() * 0.3)); c.stroke(); }
    for (let k = 0; k < 60; k++) {
      const a = rr() * Math.PI * 2, d = Math.sqrt(rr()) * q * 0.43, s = q * (0.035 + rr() * 0.03), l = 150 + Math.floor(rr() * 105);
      c.fillStyle = `rgb(${l},${l},${l})`; c.save(); c.translate(ox + q / 2 + Math.cos(a) * d, oy + q / 2 + Math.sin(a) * d); c.rotate(rr() * 6.3);
      c.beginPath(); c.ellipse(0, 0, s, s * 0.55, 0, 0, Math.PI * 2); c.fill(); c.restore();
    }
  }
}
function tree(area, r, x, z, h, rad, opts = {}) {
  const y0 = CURB, trunkH = h * (opts.trunk || 0.42);
  const tc = opts.trunkCol || col(0x3a2c22, 0.9 + r() * 0.2);
  const t = new THREE.CylinderGeometry(rad * 0.08, rad * 0.13, trunkH + rad * 0.4, 6); t.translate(x, y0 + (trunkH + rad * 0.4) / 2, z);
  B(area, 'wood').geo(t, tc, 1);
  const blobs = opts.blobs || 4, mat = opts.cherry ? 'cherry' : 'leaf';
  for (let i = 0; i < blobs; i++) {
    const a = r() * TAU, d = i === 0 ? 0 : rad * (0.35 + r() * 0.35);
    const br = rad * (i === 0 ? 0.8 : 0.5 + r() * 0.3);
    const g = new THREE.IcosahedronGeometry(br, 1);
    g.scale(1, opts.flat || 0.8, 1);
    const by = y0 + trunkH + rad * 0.35 + (i === 0 ? 0 : (r() - 0.3) * rad * 0.5);
    g.translate(x + Math.cos(a) * d, by, z + Math.sin(a) * d);
    let cl;
    if (opts.cherry) {
      g.dispose();
      leafCards(B(area, 'cherryc'), r, x + Math.cos(a) * d, by, z + Math.sin(a) * d, br, opts.flat || 0.8, col(pick(r, [0xf3cbd6, 0xeec0cc, 0xf6d6de, 0xe8b4c2]), 0.9 + r() * 0.2));
      continue;
    }
    cl = opts.leafCol ? opts.leafCol.clone().multiplyScalar(0.8 + r() * 0.4) : col(pick(r, [0x1f3a24, 0x284a2a, 0x1a3220, 0x2f4f2c]), 0.85 + r() * 0.3);
    g.dispose();
    leafCards(B(area, 'leafc'), r, x + Math.cos(a) * d, by, z + Math.sin(a) * d, br, opts.flat || 0.8, cl);
  }
  addCircle(x, z, Math.max(0.25, rad * 0.12), 4, 'tree');
}

// ───────────────────────── curved temple roof ─────────────────────────
/** Concave gable roof centred (cx,cz), ridge along local x (rotated ry). len × dep footprint at the eaves. */
function curvedRoof(area, cx, cz, ridgeY, len, dep, H, lift, ry, cl, ridgeCol) {
  const b = B(area, 'roof'), cs = Math.cos(ry), sn = Math.sin(ry), NU = 14, NV = 7;
  const P = (u, v, s) => {
    const lx = (u - 0.5) * len * (1 + 0.05 * v), lz = s * v * dep / 2;
    const y = ridgeY - H * (1 - (1 - v) * (1 - v)) + lift * Math.pow(Math.abs(2 * u - 1), 3) * v * v;
    return [cx + lx * cs + lz * sn, y, cz - lx * sn + lz * cs];
  };
  const slope = Math.hypot(dep / 2, H);
  for (const s of [1, -1]) for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
    const u0 = i / NU, u1 = (i + 1) / NU, v0 = j / NV, v1 = (j + 1) / NV;
    const a = P(u0, v0, s), bb = P(u1, v0, s), c = P(u1, v1, s), d = P(u0, v1, s);
    const uvq = [[u0 * len / 1.2, v0 * slope / 1.2], [u1 * len / 1.2, v0 * slope / 1.2], [u1 * len / 1.2, v1 * slope / 1.2], [u0 * len / 1.2, v1 * slope / 1.2]];
    if (s > 0) b.quad(a, d, c, bb, [uvq[0], uvq[3], uvq[2], uvq[1]], cl); else b.quad(a, bb, c, d, uvq, cl);
    if (j === NV - 1) { // fascia board along the eave
      const e0 = P(u0, 1, s), e1 = P(u1, 1, s);
      b.quad([e0[0], e0[1] - 0.32, e0[2]], [e1[0], e1[1] - 0.32, e1[2]], e1, e0, null, col(0x2a1a12), 1);
    }
  }
  // ridge cap (box rotates about its own centre)
  const r0 = P(0, 0, 1), r1 = P(1, 0, 1);
  const rl = Math.hypot(r1[0] - r0[0], r1[2] - r0[2]);
  B(area, 'roof').box(cx - rl / 2, ridgeY - 0.1, cz - 0.35, cx + rl / 2, ridgeY + 0.45, cz + 0.35, ridgeCol || col(0x2b2f33), { ry, s: 1.2 });
  // gable triangles (upper part, set in from the roof ends), dark timber
  const dark = col(0x3a2216), VG = 0.6;
  for (const u of [0.05, 0.95]) {
    const yb = P(u, VG, 1)[1];
    for (const s of [1, -1]) for (let j = 0; j < NV; j++) {
      const v0 = j / NV * VG / 1, v1 = (j + 1) / NV * VG;
      const p0 = P(u, v0, s), p1 = P(u, v1, s);
      b.quad(p0, p1, [p1[0], yb, p1[2]], [p0[0], yb, p0[2]], null, dark, 1);
    }
  }
}

// ───────────────────────── railway, station, arches ─────────────────────────
const TRACK_S = RAIL.z + 3.5, TRACK_N = RAIL.z - 3.5; // westbound south track, eastbound north track (left-hand running)
const DECK = { z0: -280, z1: -PERIM.wall, y0: RAIL.y - 0.8, y1: RAIL.y, x: 760 };
const ST = { x: 34 };
function buildRailway(r) {
  const A = 'rail', zf = DECK.z1; // street face of the arcade (z = -258)
  const cConc = col(0x9c9a94), cConcD = col(0x76746f), cMetal = col(0x5c6166), cRail = col(0xa8adb3);
  // deck slab, fascia, noise walls
  B(A, 'conc').box(-DECK.x, DECK.y0, DECK.z0, DECK.x, DECK.y1, zf - 0.02, cConc, { s: 4, bottom: true });
  for (const [xa, xb] of [[-DECK.x, -ST.x], [ST.x, DECK.x]]) {
    B(A, 'conc').box(xa, 6.9, zf - 0.4, xb, 7.75, zf + 0.12, col(0xaaa8a2), { s: 4 });
    B(A, 'conc').box(xa, 7.75, zf - 0.35, xb, 9.3, zf - 0.1, col(0x8e8e8a), { s: 4 });
    B(A, 'metal').box(xa, 9.3, zf - 0.38, xb, 9.4, zf - 0.07, cMetal);
  }
  B(A, 'conc').box(-DECK.x, RAIL.y, DECK.z0, DECK.x, 9.3, DECK.z0 + 0.25, col(0x8e8e8a), { s: 4 });
  // track slabs + rails + cable trough
  for (const tz of [TRACK_S, TRACK_N]) {
    for (const o of [-0.75, 0.75]) B(A, 'conc').box(-DECK.x, RAIL.y, tz + o - 0.32, DECK.x, RAIL.y + 0.16, tz + o + 0.32, cConcD, { s: 4 });
    for (const o of [-0.533, 0.533]) B(A, 'metal').box(-DECK.x, RAIL.y + 0.16, tz + o - 0.035, DECK.x, RAIL.y + 0.28, tz + o + 0.035, cRail);
  }
  B(A, 'conc').box(-DECK.x, RAIL.y, zf - 6.6, DECK.x, RAIL.y + 0.35, zf - 6.2, cConcD, { s: 4 });
  // piers outside the arcade
  for (let x = -DECK.x + 10; x <= DECK.x - 10; x += 20) {
    if (Math.abs(x) < 266) continue;
    B(A, 'conc').box(x - 1.2, 0, DECK.z0 + 1, x + 1.2, DECK.y0, zf - 1, cConc, { s: 4 });
  }
  // catenary masts, crossbeams and wires
  const CW = RAIL.y + 0.28 + 5.3, MW = CW + 0.75, BEAM = MW + 0.5;
  for (let x = -750; x <= 750; x += 50) {
    for (const mz of [TRACK_S + 2.6, TRACK_N - 2.6]) B(A, 'metal').box(x - 0.18, RAIL.y, mz - 0.13, x + 0.18, BEAM + 0.3, mz + 0.13, cMetal);
    B(A, 'metal').box(x - 0.14, BEAM - 0.25, TRACK_N - 2.7, x + 0.14, BEAM + 0.1, TRACK_S + 2.7, cMetal);
    for (const tz of [TRACK_S, TRACK_N]) {
      B(A, 'metal').box(x - 0.03, CW, tz - 0.03, x + 0.03, BEAM - 0.25, tz + 0.03, cMetal); // hanger
      B(A, 'metal').box(x - 0.15, MW - 0.1, tz - 0.12, x + 0.15, MW + 0.05, tz + 0.12, col(0x9a8a70)); // insulator
    }
    if (x % 100 === 0) { const g = (x / 100) % 2 === 0; B(A, 'em').box(x + 0.2, RAIL.y + 3.6, TRACK_S + 2.45, x + 0.45, RAIL.y + 3.85, TRACK_S + 2.6, g ? col(0x30ff90, 3) : col(0xff3020, 3)); }
  }
  for (const tz of [TRACK_S, TRACK_N]) {
    B(A, 'metal').box(-DECK.x, CW - 0.02, tz - 0.018, DECK.x, CW + 0.02, tz + 0.018, col(0x3a3020));
    B(A, 'metal').box(-DECK.x, MW - 0.02, tz - 0.018, DECK.x, MW + 0.02, tz + 0.018, col(0x3a3020));
  }
  B(A, 'metal').box(-DECK.x, BEAM + 0.2, TRACK_S + 2.55, DECK.x, BEAM + 0.24, TRACK_S + 2.6, col(0x2a2a2a)); // feeder

  // ── brick arcade with shops under the tracks
  const bayW = 9.6, hw = 2.8, spring = 3.2, yTop = 6.9;
  const shape = new THREE.Shape();
  const xa = -bayW / 2, xb = bayW / 2;
  shape.moveTo(xa, CURB); shape.lineTo(-hw, CURB); shape.lineTo(-hw, spring);
  shape.absarc(0, spring, hw, Math.PI, 0, true);
  shape.lineTo(hw, CURB); shape.lineTo(xb, CURB); shape.lineTo(xb, yTop); shape.lineTo(xa, yTop); shape.lineTo(xa, CURB);
  const bayGeo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false, curveSegments: 12 });
  bayGeo.translate(0, 0, zf - 1.0);
  const nb = Math.floor((262 - ST.x) / bayW);
  const variants = [0, 1, 2, 4, 5, 6, 7, 3];
  for (const side of [-1, 1]) {
    const start = ST.x + ((262 - ST.x) - nb * bayW) / 2;
    for (let i = 0; i < nb; i++) {
      const cx = side * (start + bayW * (i + 0.5));
      const g = bayGeo.clone(); g.translate(cx, 0, 0);
      B(A, 'brick').geo(g, col(0xffffff, 0.9 + r() * 0.15), 1.2);
      // stone springers + keystone + plinth band
      B(A, 'stone').box(cx - xb, CURB, zf - 0.02, cx + xb, 0.75, zf + 0.06, col(0x8a8580), { s: 1.5 });
      B(A, 'stone').box(cx - 0.35, spring + hw - 0.2, zf - 0.02, cx + 0.35, spring + hw + 0.55, zf + 0.08, col(0xa09a90), { s: 1.5 });
      for (const sx of [-1, 1]) B(A, 'stone').box(cx + sx * hw - 0.3, spring - 0.18, zf - 0.02, cx + sx * hw + 0.3, spring + 0.1, zf + 0.07, col(0x9a948a), { s: 1.5 });
      // shop front (atlas) in the arch
      const v = variants[(i * 5 + (side > 0 ? 3 : 0) + Math.floor(r() * 3)) % variants.length];
      const lit = v !== 3;
      const k = lit ? 1.25 + r() * 0.5 : 0.55;
      B(A, 'atlasEm').wall(cx - hw, zf - 0.99, cx + hw, zf - 0.99, CURB, spring + hw, AT.shop(v), col(0xffffff, k));
      // step / threshold
      B(A, 'stone').box(cx - hw + 0.1, CURB, zf - 0.9, cx + hw - 0.1, CURB + 0.12, zf + 0.25, col(0x6d6a66), { s: 1.5 });
      if (lit) {
        const warm = v === 7 ? col(0xbfffd0) : v === 6 ? col(0xff70d0) : col(0xffa860);
        glowH(A, cx, CURB + 0.03, zf + 1.8, 6.5, warm.clone().multiplyScalar(0.55));
        glowV(A, cx, 2.2, zf - 0.6, 6.0, 0, 1, warm.clone().multiplyScalar(0.18));
        // red lanterns or a hanging lamp at the front
        if (v === 0 || v === 4 || v === 2) {
          for (const sx of [-1.9, 1.9]) {
            const lg = new THREE.CylinderGeometry(0.24, 0.24, 0.62, 8); const sp = new THREE.SphereGeometry(0.3, 8, 6); sp.scale(1, 1.1, 1);
            sp.translate(cx + sx, 2.75, zf + 0.25); B(A, 'em').geo(sp, v === 2 ? col(0xffa020, 2.2) : col(0xff3010, 2.4), 1); lg.dispose();
            B(A, 'metal').box(cx + sx - 0.02, 3.08, zf + 0.23, cx + sx + 0.02, 3.4, zf + 0.27, col(0x111111));
            glowV(A, cx + sx, 2.75, zf + 0.6, 1.6, 0, 1, (v === 2 ? col(0xffa020) : col(0xff3010)).multiplyScalar(0.5));
          }
        } else if (v !== 3) {
          B(A, 'em').box(cx - 0.35, 3.0, zf + 0.15, cx + 0.35, 3.12, zf + 0.5, col(0xfff0d8, 3));
        }
        // a bicycle, crates, a menu stand or a tiny planter at some fronts
        const pr = r();
        if (pr < 0.3) { B(A, 'metal').box(cx + 1.6, CURB, zf + 0.5, cx + 2.3, CURB + 0.95, zf + 0.62, col(0x2a2a30)); B(A, 'atlasPr').wall(cx + 1.62, zf + 0.63, cx + 2.28, zf + 0.63, CURB + 0.25, CURB + 0.92, AT.notice, col(0xffffff, 0.8)); }
        else if (pr < 0.55) { B(A, 'wood').box(cx - 2.4, CURB, zf + 0.3, cx - 1.6, CURB + 0.7, zf + 0.9, col(0x6a5040)); B(A, 'leaf').cbox(cx - 2.0, CURB + 0.7, zf + 0.6, 0.7, 0.5, 0.5, col(0x2f5a30)); }
      } else {
        B(A, 'em').box(cx - 0.12, spring + 0.6, zf + 0.0, cx + 0.12, spring + 0.75, zf + 0.25, col(0xfff0d0, 1.6));
      }
    }
    // solid brick ends of the arcade
    const e0 = side * ST.x, e1 = side * start, f0 = side * (start + nb * bayW), f1 = side * 262;
    for (const [p, q] of [[e0, e1], [f0, f1]]) if (Math.abs(q - p) > 0.05) B(A, 'brick').box(Math.min(p, q), CURB, zf - 1, Math.max(p, q), yTop, zf, col(0xffffff, 0.9), { s: 1.2 });
    // street lamp brackets on the piers (warm sconces)
    for (let i = 0; i <= nb; i++) {
      const px = side * (start + bayW * i);
      B(A, 'metal').box(px - 0.06, 4.2, zf - 0.02, px + 0.06, 4.35, zf + 0.5, col(0x1a1a1a));
      B(A, 'em').box(px - 0.14, 4.0, zf + 0.38, px + 0.14, 4.2, zf + 0.62, col(0xffd9a0, 3.2));
      glowH(A, px, CURB + 0.03, zf + 1.4, 4.5, col(0xffc080, 0.32));
    }
  }
  buildStation(r);
}

function buildStation(r) {
  const A = 'rail', zf = DECK.z1, X = ST.x;
  const cTile = col(0xc9c4ba), cDark = col(0x2a2d31), cMetal = col(0x4a4f55);
  // wings either side of the concourse entrance
  for (const s of [-1, 1]) {
    const xa = s * 12, xb = s * X;
    B(A, 'conc').box(Math.min(xa, xb), CURB, zf - 10, Math.max(xa, xb), 5.2, zf - 0.05, cTile, { s: 4, skip: '+z' });
    // shopfront glazing with the kiosk (W) / ticket hall (E)
    const g0 = Math.min(xa, xb) + 0.6, g1 = Math.max(xa, xb) - 0.6;
    for (let k = 0; k < 4; k++) { const pa = g0 + (g1 - g0) * k / 4, pb = g0 + (g1 - g0) * (k + 1) / 4; B(A, 'atlasEm').wall(pa, zf - 0.3, pb, zf - 0.3, CURB, 3.7, s < 0 ? AT.kiosk : AT.tickets, col(0xffffff, 1.35)); }
    B(A, 'conc').wall(Math.min(xa, xb), zf - 0.05, g0, zf - 0.05, CURB, 5.2, null, cTile, 4);
    B(A, 'conc').wall(g1, zf - 0.05, Math.max(xa, xb), zf - 0.05, CURB, 5.2, null, cTile, 4);
    B(A, 'conc').wall(g0, zf - 0.05, g1, zf - 0.05, 3.7, 5.2, null, cTile, 4);
    for (let x = g0; x <= g1 + 0.01; x += (g1 - g0) / 4) B(A, 'metal').box(x - 0.06, CURB, zf - 0.32, x + 0.06, 3.7, zf - 0.12, cDark);
    B(A, 'conc').box(g0, CURB, zf - 0.32, g1, 0.55, zf - 0.1, col(0x55524e), { s: 4 });
  }
  // upper body (glazing band, sign band) and the clock tower. The centre (|x| < CX, the Akari Avenue axis) is kept low
  // (roof line at 7.1 m) so trains on the viaduct read from the scramble; the tall wings and clock tower stand either side.
  const CX = 14, TX = 24;
  for (const s of [-1, 1]) B(A, 'conc').box(s * CX, 5.2, zf - 10, s * X, 11.2, zf - 0.3, cTile, { s: 4, skip: '+z' });
  B(A, 'conc').box(-CX, 5.2, zf - 10, CX, 7.1, zf - 0.3, cTile, { s: 4, skip: '+z' });
  B(A, 'conc').wall(-X, zf - 0.3, X, zf - 0.3, 5.2, 5.4, null, cTile, 4);
  B(A, 'em').wall(-X + 0.4, zf - 0.28, X - 0.4, zf - 0.28, 5.4, 7.0, null, col(0x9ab8d0, 0.55));
  for (let x = -X + 0.4; x <= X - 0.39; x += 2.4) B(A, 'metal').box(x - 0.05, 5.4, zf - 0.3, x + 0.05, 7.0, zf - 0.18, cDark);
  B(A, 'metal').box(-X, 6.95, zf - 0.32, X, 7.1, zf - 0.12, cDark);
  for (const s of [-1, 1]) {
    B(A, 'conc').wall(s < 0 ? -X : CX, zf - 0.3, s < 0 ? -CX : X, zf - 0.3, 7.0, 11.2, null, col(0xb3aea4), 4);
    B(A, 'conc').box(s * (CX - 0.3), 11.0, zf - 10.3, s * (X + 0.3), 11.45, zf - 0.05, col(0x8e8a84), { s: 4 });
  }
  B(A, 'conc').box(-CX, 7.1, zf - 10.3, CX, 7.4, zf - 0.05, col(0x8e8a84), { s: 4 });
  // station name on a dark panel across the low centre (same aspect as before)
  B(A, 'metal').box(-7.9, 5.3, zf - 0.3, 7.9, 7.05, zf - 0.1, col(0x15181c));
  B(A, 'atlasEm').wall(-7.55, zf - 0.09, 7.55, zf - 0.09, 5.42, 6.95, AT.station, col(0xffffff, 0.95));

  // clock tower on the east wing
  B(A, 'conc').box(TX - 2.2, 11.2, zf - 2.2, TX + 2.2, 15.8, zf - 0.4, col(0xbfb9ae), { s: 4 });
  B(A, 'metal').box(TX - 2.4, 15.8, zf - 2.4, TX + 2.4, 16.05, zf - 0.2, cDark);
  const cg = new THREE.CircleGeometry(1.45, 32); cg.translate(TX, 13.5, zf - 0.33);
  const cm = addMesh(cg, M.clock, {}); cm.name = 'lm.clock';
  B(A, 'metal').geo(place2(new THREE.TorusGeometry(1.5, 0.08, 6, 32), TX, 13.5, zf - 0.33), cDark, 1);
  // canopy over the sidewalk
  const c0 = -30, c1 = 30, cz0 = zf, cz1 = zf + 3.4;
  B(A, 'metal').box(c0, 3.95, cz0, c1, 4.25, cz1, col(0x3c4046), { bottom: true });
  B(A, 'metal').box(c0, 4.25, cz1 - 0.12, c1, 4.45, cz1, col(0x6a7076));
  for (const lz of [cz0 + 1.0, cz0 + 2.5]) B(A, 'em').box(c0 + 0.6, 3.9, lz - 0.08, c1 - 0.6, 3.95, lz + 0.08, col(0xf2f6ff, 3.4), { bottom: true });
  for (const px of [-25, -15, 15, 25]) { B(A, 'metal').box(px - 0.1, CURB, cz1 - 0.42, px + 0.1, 3.95, cz1 - 0.22, col(0x2c3036)); addCircle(px, cz1 - 0.32, 0.15, 4, 'canopy-post'); }
  for (let x = -26; x <= 26; x += 6.5) glowH(A, x, CURB + 0.03, cz0 + 2.0, 7.5, col(0xdfe8ff, 0.42));
  // concourse interior
  const iz0 = zf - 10, ix = 12;
  B(A, 'groundP').hrect(-ix, iz0, ix, zf - 0.05, CURB + 0.01, col(0xb8b4ac), 1.6);
  B(A, 'conc').hrect(-ix, zf - 0.05, ix, iz0, 5.2, col(0x6a6864), 4); // ceiling (faces down by order)
  B(A, 'conc').wall(-ix, iz0 + 0.02, ix, iz0 + 0.02, CURB, 5.2, null, col(0xcfcac0), 4); // back wall
  B(A, 'conc').wall(-ix + 0.02, zf - 0.05, -ix + 0.02, iz0, CURB, 5.2, null, col(0xcfcac0), 4); // west inner wall faces +x
  B(A, 'conc').wall(ix - 0.02, iz0, ix - 0.02, zf - 0.05, CURB, 5.2, null, col(0xcfcac0), 4);
  for (let x = -10; x <= 10; x += 4) for (const z of [iz0 + 2.5, iz0 + 6.5]) B(A, 'em').quad([x - 1.2, 5.18, z - 0.5], [x + 1.2, 5.18, z - 0.5], [x + 1.2, 5.18, z + 0.5], [x - 1.2, 5.18, z + 0.5], null, col(0xf4f8ff, 2.6));
  B(A, 'atlasEm').wall(-4.5, iz0 + 0.05, 4.5, iz0 + 0.05, 3.0, 4.9, AT.depart, col(0xffffff, 1.6));
  B(A, 'atlasEm').wall(-11.5, iz0 + 0.05, -6.0, iz0 + 0.05, 1.0, 3.7, AT.ads, col(0xffffff, 1.3));
  B(A, 'atlasEm').wall(6.0, iz0 + 0.05, 11.5, iz0 + 0.05, 1.0, 3.7, AT.ads, col(0xffffff, 1.3));
  B(A, 'atlasEm').wall(-6, zf - 4.2, 6, zf - 4.2, 3.6, 4.4, AT.gates, col(0xffffff, 1.5));
  B(A, 'metal').box(-6, 4.4, zf - 4.22, 6, 5.2, zf - 4.18, cMetal);
  // ticket gates
  const gz = zf - 5.0;
  for (let i = 0; i <= 12; i++) {
    const gx = -7.2 + i * 1.2;
    B(A, 'metal').box(gx - 0.14, CURB, gz - 0.8, gx + 0.14, CURB + 1.0, gz + 0.8, col(0xb8bcc2));
    B(A, 'em').box(gx - 0.12, CURB + 1.0, gz - 0.7, gx + 0.12, CURB + 1.04, gz + 0.1, i % 2 ? col(0x40a0ff, 2.6) : col(0x50ff90, 2.2));
    B(A, 'em').box(gx - 0.08, CURB + 0.7, gz + 0.8, gx + 0.08, CURB + 0.85, gz + 0.82, i % 3 ? col(0x30ff70, 3) : col(0xff3030, 3));
  }
  glowH(A, 0, CURB + 0.03, gz, 14, col(0x80c0ff, 0.25));
  // interior people-free benches and a pillar pair
  for (const px of [-8.5, 8.5]) B(A, 'conc').box(px - 0.45, CURB, iz0 + 3.6, px + 0.45, 5.2, iz0 + 4.5, col(0xd8d2c8), { s: 4 });

  // island platform on the deck + roof
  const pz0 = RAIL.z - 1.6, pz1 = RAIL.z + 1.6, PY = RAIL.y + 1.1, px0 = RAIL.platform.x0, px1 = RAIL.platform.x1;
  B(A, 'conc').box(px0, RAIL.y, pz0, px1, PY, pz1, col(0xa6a39c), { s: 4 });
  for (const ez of [pz0 + 0.35, pz1 - 0.35]) B(A, 'conc').hrect(px0, ez - 0.2, px1, ez + 0.2, PY + 0.005, col(0xd8b020), 1);
  for (const ez of [pz0 + 0.04, pz1 - 0.04]) B(A, 'conc').hrect(px0, ez - 0.04, px1, ez + 0.04, PY + 0.006, col(0xeeeeee), 1);
  const RY = RAIL.y + 5.1;
  for (let x = px0 + 4; x <= px1 - 4; x += 8) B(A, 'metal').box(x - 0.15, PY, RAIL.z - 0.15, x + 0.15, RY, RAIL.z + 0.15, col(0x50565c));
  B(A, 'metal').box(px0 - 2, RY, RAIL.z - 2.2, px1 + 2, RY + 0.22, RAIL.z + 2.2, col(0x5a6066), { bottom: true });
  B(A, 'metal').box(px0 - 2, RY + 0.22, RAIL.z - 0.4, px1 + 2, RY + 0.55, RAIL.z + 0.4, col(0x6a7076));
  for (const lz of [RAIL.z - 1.0, RAIL.z + 1.0]) B(A, 'em').box(px0, RY - 0.08, lz - 0.07, px1, RY, lz + 0.07, col(0xf4f8ff, 3.2), { bottom: true });
  for (let x = px0 + 6; x <= px1 - 6; x += 9) glowH(A, x, PY + 0.02, RAIL.z, 7, col(0xe8f0ff, 0.38));
  for (const nx of [-34, 34]) {
    B(A, 'metal').box(nx - 0.03, RY - 0.9, RAIL.z - 0.03, nx + 0.03, RY, RAIL.z + 0.03, col(0x222222));
    B(A, 'metal').box(nx - 1.9, RY - 1.75, RAIL.z - 0.06, nx + 1.9, RY - 0.85, RAIL.z + 0.06, col(0x222222));
    B(A, 'atlasEm').wall(nx - 1.8, RAIL.z + 0.07, nx + 1.8, RAIL.z + 0.07, RY - 1.7, RY - 0.9, AT.platform, col(0xffffff, 1.4));
    B(A, 'atlasEm').wall(nx + 1.8, RAIL.z - 0.07, nx - 1.8, RAIL.z - 0.07, RY - 1.7, RY - 0.9, AT.platform, col(0xffffff, 1.4));
  }
  // stair house in the middle of the platform
  B(A, 'conc').box(-7, PY, RAIL.z - 0.9, 7, PY + 1.1, RAIL.z + 0.9, col(0x8c8a84), { s: 4 });
  B(A, 'em').box(-7, PY + 1.1, RAIL.z - 0.9, 7, PY + 1.15, RAIL.z + 0.9, col(0x9ad0ff, 1.0));
  for (const bx of [-22, -16, 16, 22, 44, -44]) { B(A, 'metal').box(bx - 0.9, PY, RAIL.z - 0.2, bx + 0.9, PY + 0.45, RAIL.z + 0.2, col(0x2f6f9a)); }
  // vending machines on the platform
  for (const vx of [10, 11]) { B(A, 'metal').box(vx - 0.45, PY, RAIL.z + 0.6, vx + 0.45, PY + 1.83, RAIL.z + 1.3, col(0xe02020)); B(A, 'em').box(vx - 0.38, PY + 0.95, RAIL.z + 1.3, vx + 0.38, PY + 1.65, RAIL.z + 1.32, col(0xfff4e0, 2.2)); }
}
function place2(g, x, y, z, ry = 0) { g.rotateY(ry); g.translate(x, y, z); return g; }

// ───────────────────────── trains ─────────────────────────
const CAR_L = 15, CARS = 8, TRAIN_L = CAR_L * CARS;
const TRAINS = [];
function buildTrainGeo(r) {
  const body = new MB(), win = new MB();
  const silver = col(0xb9bec4), teal = col(0x0aa394), dark = col(0x16181a), roofC = col(0x7d8186), doorC = col(0xa3a8ae);
  const W2 = 1.45, Y0 = 0.95, Y1 = 3.85;
  for (let i = 0; i < CARS; i++) {
    const cx = (CARS / 2 - 0.5 - i) * CAR_L, xa = cx - 7.35, xb = cx + 7.35;
    body.box(xa, Y0, -W2, xb, Y1, W2, silver);
    body.box(xa, 1.62, -W2 - 0.012, xb, 1.84, W2 + 0.012, teal, { top: false });
    body.box(xa, 3.2, -W2 - 0.008, xb, 3.26, W2 + 0.008, teal, { top: false });
    body.box(xa + 0.1, Y1, -1.3, xb - 0.1, 4.05, 1.3, roofC);
    body.box(cx - 3.2, 4.05, -0.9, cx - 0.8, 4.4, 0.9, col(0x9a9ea2)); body.box(cx + 0.8, 4.05, -0.9, cx + 3.2, 4.4, 0.9, col(0x9a9ea2));
    body.box(xa + 0.6, 0.55, -1.25, xb - 0.6, Y0, 1.25, dark);
    for (const bx of [-5.0, 5.0]) body.box(cx + bx - 1.3, 0.12, -1.15, cx + bx + 1.3, 0.75, 1.15, col(0x222426));
    if (i < CARS - 1) body.box(xa - 0.32, 1.0, -0.65, xa + 0.02, 3.5, 0.65, dark);
    if (i === 2 || i === 5) { // pantograph
      for (const s of [-1, 1]) { body.seg([cx - 0.8, 4.05, s * 0.6], [cx, 5.0, s * 0.5], 0.06, dark); body.seg([cx + 0.8, 4.05, s * 0.6], [cx, 5.0, s * 0.5], 0.06, dark); }
      body.box(cx - 0.12, 5.0, -0.85, cx + 0.12, 5.06, 0.85, dark);
    }
    // doors (slightly darker panels) and windows on both sides
    const doors = [-5.55, -1.85, 1.85, 5.55];
    for (const s of [-1, 1]) {
      const z = s * (W2 + 0.006), zw = s * (W2 + 0.014);
      for (const d of doors) {
        body.box(cx + d - 0.68, 1.0, z - 0.004, cx + d + 0.68, 3.15, z + 0.004, doorC, { top: false });
        for (const lf of [-0.33, 0.33]) {
          const u0 = r() * 0.85, uvr = [u0, 0.5 + 0.06, u0 + 0.035, 1];
          const x0 = cx + d + lf - 0.22, x1 = cx + d + lf + 0.22;
          if (s > 0) win.wall(x0, zw, x1, zw, 2.0, 3.0, uvr, col(0xffffff, 1.5)); else win.wall(x1, zw, x0, zw, 2.0, 3.0, uvr, col(0xffffff, 1.5));
        }
      }
      for (const wx of [-3.7, 0, 3.7, -6.75, 6.75]) {
        const hwid = Math.abs(wx) > 6 ? 0.38 : 1.05;
        if (Math.abs(wx) > 6 && ((i === 0 && wx > 0) || (i === CARS - 1 && wx < 0))) continue;
        const u0 = r() * 0.8, uw = hwid * 2 / 20;
        const x0 = cx + wx - hwid, x1 = cx + wx + hwid, uvr = [u0, 0.5, u0 + uw, 1];
        if (s > 0) win.wall(x0, zw, x1, zw, 1.95, 3.05, uvr, col(0xffffff, 1.6)); else win.wall(x1, zw, x0, zw, 1.95, 3.05, uvr, col(0xffffff, 1.6));
      }
    }
  }
  // cab ends: lead (+x) and rear (−x)
  for (const e of [1, -1]) {
    const xe = e * TRAIN_L / 2;
    body.box(Math.min(xe, xe + e * 0.15), Y0, -W2 + 0.05, Math.max(xe, xe + e * 0.15), Y1, W2 - 0.05, silver);
    const xf = xe + e * 0.16;
    const q = (z0, z1, y0, y1, uv, cl) => { if (e > 0) win.wall(xf, z1, xf, z0, y0, y1, uv, cl); else win.wall(xf, z0, xf, z1, y0, y1, uv, cl); };
    q(-1.25, 1.25, 2.0, 3.25, TUV.white, col(0x0b0e12, 1)); // windscreen (dark)
    q(-0.9, 0.9, 3.35, 3.65, TUV.dest, col(0xffffff, 1.7));
    if (e > 0) { q(-1.2, -0.75, 1.25, 1.5, TUV.white, col(0xffffff, 6)); q(0.75, 1.2, 1.25, 1.5, TUV.white, col(0xffffff, 6)); }
    else { q(-1.2, -0.8, 1.25, 1.48, TUV.red, col(0xffffff, 4)); q(0.8, 1.2, 1.25, 1.48, TUV.red, col(0xffffff, 4)); }
    body.box(Math.min(xe, xe + e * 0.4), 0.6, -1.0, Math.max(xe, xe + e * 0.4), 1.0, 1.0, dark); // coupler skirt
  }
  return { body: body.build(), win: win.build() };
}
function buildTrains(r) {
  const g = buildTrainGeo(r);
  for (const [dir, off] of [[1, 0], [-1, 45]]) {
    const grp = new THREE.Group();
    const b = new THREE.Mesh(g.body, M.trainBody); b.castShadow = G.quality.shadows !== false; b.receiveShadow = true;
    const w = new THREE.Mesh(g.win, M.trainWin);
    // head-light spill on the rails ahead (glow, FX layer)
    grp.add(b, w);
    grp.rotation.y = dir > 0 ? 0 : Math.PI;
    grp.position.set(0, RAIL.y + 0.28, dir > 0 ? TRACK_N : TRACK_S);
    grp.visible = false;
    G.scene.add(grp);
    TRAINS.push({ grp, dir, off, x: 0, v: 0, active: false, state: '', cycle: -1, prevX: -1e9 });
  }
}
const V = 22, ACC = 1.0, XS = 600, BRK = V * V / (2 * ACC), TB = V / ACC, DWELL = 12, PERIOD = 90;
const T1 = (XS - BRK) / V;
const _pr = { x: 0, v: 0, dwell: false };
function profile(u, stop) {
  _pr.dwell = false;
  if (!stop) { _pr.x = -XS - 70 + V * u; _pr.v = V; return _pr; }
  if (u < T1) { _pr.x = -XS + V * u; _pr.v = V; }
  else if (u < T1 + TB) { const t = u - T1; _pr.x = -BRK + V * t - 0.5 * ACC * t * t; _pr.v = V - ACC * t; }
  else if (u < T1 + TB + DWELL) { _pr.x = 0; _pr.v = 0; _pr.dwell = true; }
  else if (u < T1 + 2 * TB + DWELL) { const t = u - (T1 + TB + DWELL); _pr.x = 0.5 * ACC * t * t; _pr.v = ACC * t; }
  else { const t = u - (T1 + 2 * TB + DWELL); _pr.x = BRK + V * t; _pr.v = V; }
  return _pr;
}
function updateTrains() {
  let best = null, bd = 1e9;
  for (const T of TRAINS) {
    const tt = G.time + T.off, cyc = Math.floor(tt / PERIOD), u = tt - cyc * PERIOD;
    const stop = ((cyc * 7 + (T.dir > 0 ? 1 : 2)) % 3) !== 0;
    const p = profile(u, stop);
    const active = p.x > -XS - 75 && p.x < XS + 75;
    const fresh = cyc !== T.cycle;
    if (!fresh && active) {
      if (stop && p.dwell && T.state !== 'dwell') G.emit('train', { x: 0, z: T.grp.position.z });
      if (!stop && T.prevX < 0 && p.x >= 0) G.emit('train', { x: 0, z: T.grp.position.z });
    }
    T.cycle = cyc; T.state = p.dwell ? 'dwell' : 'move'; T.prevX = p.x;
    T.x = T.dir * p.x; T.v = p.v; T.active = active;
    T.grp.visible = active; T.grp.position.x = T.x;
    if (active && Math.abs(T.x) < bd) { bd = Math.abs(T.x); best = T; }
  }
  const tr = G.world.train;
  if (best) { tr.x = best.x; tr.z = best.grp.position.z; tr.speed = best.v; tr.dir = best.dir; tr.active = true; tr.stopped = best.state === 'dwell'; }
  else { tr.active = false; tr.speed = 0; tr.stopped = false; }
}

// ───────────────────────── perimeter walls, north skyline, far bank ─────────────────────────
const WALLC = [0xbab5ab, 0x9a9fa4, 0x7b8086, 0xcfcabd, 0x6a7078, 0x8e8478, 0xa8a090, 0x58606a];
/** One facade building. front: 'x+' | 'x-' | 'z+' | 'z-' (direction its street face looks). */
function facadeBuilding(b, area, r, x0, z0, x1, z1, h, front, shops = true) {
  const cl = col(pick(r, WALLC), 0.85 + r() * 0.25);
  const su = r() * 48, sv = Math.floor(r() * 30) * FAC.floorH;
  const ux = 1 / (FAC.bays * FAC.bayW), vy = 1 / (FAC.floors * FAC.floorH);
  const y0 = CURB, gf = 4.2, top = y0 + h;
  const topUV = [3 / 1024, 0.5, 3 / 1024, 0.5];
  // body: upper floors (window texture), roof
  const face = (ax, az, bx, bz, ya, yb) => {
    const L = Math.hypot(bx - ax, bz - az);
    b.wall(ax, az, bx, bz, ya, yb, [su * ux, (ya + sv) * vy, (su + L) * ux, (yb + sv) * vy], cl);
  };
  const sides = { 'x+': [[x1, z1, x1, z0]], 'x-': [[x0, z0, x0, z1]], 'z+': [[x0, z1, x1, z1]], 'z-': [[x1, z0, x0, z0]] };
  const all = [[x0, z1, x1, z1], [x1, z1, x1, z0], [x1, z0, x0, z0], [x0, z0, x0, z1]];
  const fr = sides[front][0];
  for (const f of all) {
    const isFront = f[0] === fr[0] && f[1] === fr[1] && f[2] === fr[2] && f[3] === fr[3];
    face(f[0], f[1], f[2], f[3], isFront && shops ? y0 + gf : y0, top);
    if (isFront && shops) {
      // ground floor: dark base + glowing shop fronts
      b.wall(f[0], f[1], f[2], f[3], y0, y0 + gf, topUV, col(0x3a3a3c));
      const L = Math.hypot(f[2] - f[0], f[3] - f[1]), dx = (f[2] - f[0]) / L, dz = (f[3] - f[1]) / L;
      const ox = -dz * 0.06, oz = dx * 0.06; // outward normal of wall() = (−dz, dx)
      let s = 0.6;
      while (s < L - 3) {
        const w = Math.min(L - s - 0.6, 3.5 + r() * 3);
        if (w < 2.5) break;
        const ax = f[0] + dx * s, az = f[1] + dz * s, bx = ax + dx * w, bz = az + dz * w;
        const v = pick(r, [0, 1, 2, 4, 5, 6, 7, 0, 1]);
        B(area, 'atlasEm').wall(ax + ox, az + oz, bx + ox, bz + oz, y0 + 0.1, y0 + 3.5, AT.shopLow(v), col(0xffffff, 1.0 + r() * 0.6));
        B(area, 'em').wall(ax + ox * 2, az + oz * 2, bx + ox * 2, bz + oz * 2, y0 + 3.55, y0 + 3.75, null, pick(r, [col(0xffe0b0, 2.0), col(0xd0e8ff, 2.0), col(0xff70b0, 2.2), col(0x70ffe0, 2.0)]));
        s += w + 0.8 + r() * 2;
      }
    }
  }
  b.hrect(x0, z0, x1, z1, top, cl.clone().multiplyScalar(0.6), 1, topUV);
  // parapet + rooftop box
  if (r() < 0.6) { const w = Math.min(x1 - x0, z1 - z0) * 0.3; const cx = (x0 + x1) / 2 + (r() - 0.5) * 4, cz = (z0 + z1) / 2 + (r() - 0.5) * 4; b.box(cx - w / 2, top, cz - w / 2, cx + w / 2, top + 2.5 + r() * 2, cz + w / 2, cl.clone().multiplyScalar(0.7), { uv: topUV }); }
  roofKit(area, x0, z0, x1, z1, top, cl);
  return top;
}
/** v2: what the rooftops look like from the observation deck — parapet, plant, a water tank now and then.
 *  Own rng so the v1 city layout (which shares the generation rng) stays exactly as it was. */
let RR = null;
function roofKit(area, x0, z0, x1, z1, top, cl) {
  if (!RR) RR = rng(5151);
  const r = RR, cb = B(area, 'conc'), pc = cl.clone().multiplyScalar(0.62), T = 0.3, ph = 0.85 + r() * 0.4;
  cb.box(x0, top, z0, x1, top + ph, z0 + T, pc, { s: 3 }); cb.box(x0, top, z1 - T, x1, top + ph, z1, pc, { s: 3 });
  cb.box(x0, top, z0 + T, x0 + T, top + ph, z1 - T, pc, { s: 3 }); cb.box(x1 - T, top, z0 + T, x1, top + ph, z1 - T, pc, { s: 3 });
  if (G.quality.level === 'low') return;
  const w = x1 - x0, d = z1 - z0, n = Math.floor(r() * 3.2);
  for (let i = 0; i < n; i++) { // AC / plant boxes
    const cx = x0 + 2 + r() * (w - 4), cz = z0 + 2 + r() * (d - 4), sw = 1.2 + r() * 1.8, sd = 0.9 + r() * 1.2;
    B(area, 'metal').box(cx - sw / 2, top, cz - sd / 2, cx + sw / 2, top + 0.8 + r() * 0.9, cz + sd / 2, col(pick(r, [0x9aa0a4, 0xb4b6b0, 0x80888e])));
  }
  if (r() < 0.22 && w > 10 && d > 10) { // elevated water tank
    const cx = x0 + 3 + r() * (w - 6), cz = z0 + 3 + r() * (d - 6), tc = col(pick(r, [0x8fa6b0, 0xb8b0a0, 0x7f8a90]));
    for (const [ox, oz] of [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]]) B(area, 'metal').box(cx + ox - 0.07, top, cz + oz - 0.07, cx + ox + 0.07, top + 1.6, cz + oz + 0.07, col(0x50565c), { top: false });
    const g = new THREE.CylinderGeometry(1.3, 1.3, 2.2, 8); g.translate(cx, top + 2.7, cz); cb.geo(g, tc, 2);
  }
}
const AIR = [];
const FACB = new MB();
const WH = { x: -150, z: 382, y: 45, R: 36 };          // the Ferris wheel on the far bank
const PORT = { x0: 140, x1: 380 };                      // warehouses, quay cranes, container yard
const BANK_GAPS = [[WH.x - 54, WH.x + 54], [PORT.x0, PORT.x1]];
function buildPerimeter(r) {
  const W = PERIM.wall;
  // west + east walls
  // the east-west streets carry on through the wall as side streets closed by road works (see sideStreet)
  const GAPS = ZROADS.filter(rd => rd.c > -200).map(rd => ({ c: rd.c, hw: rd.hw, cls: rd.cls, g0: rd.c - rd.hw - SW - 0.4, g1: rd.c > 200 ? W + 4 : rd.c + rd.hw + SW + 0.4 }));
  for (const s of [-1, 1]) {
    const b = FACB; let z = -W + 2;
    while (z < W - 1) {
      const gp = GAPS.find(g => z > g.g0 - 0.01 && z < g.g1);
      if (gp) { z = gp.g1; continue; }
      let wd = Math.min(W - z, 12 + r() * 16);
      const nx = GAPS.find(g => g.g0 > z && g.g0 < z + wd + 3);
      if (nx) wd = nx.g0 - z;
      if (wd < 1) { z += wd; continue; }
      const st = 8 + Math.floor(r() * 18), h = st * 3.3 + 1;
      const dep = 18 + r() * 8, set = r() * 1.2;
      const xa = s < 0 ? -W - set - dep : W + set, xb = s < 0 ? -W - set : W + set + dep;
      const top = facadeBuilding(b, 'perim', r, xa, z, xb, z + wd, h, s < 0 ? 'x+' : 'x-');
      if (h > 60 && r() < 0.6) AIR.push([s < 0 ? xa + 3 : xb - 3, top + 3, z + wd / 2, r(), 0]);
      z += wd + (r() < 0.2 ? 0.6 : 0);
    }
  }
  for (const s of [-1, 1]) for (const g of GAPS) sideStreet(r, s, g);
  for (const s of [-1, 1]) canalBridge(s * 400);
  // north skyline behind the railway
  { const b = FACB; for (let row = 0; row < 3; row++) { let x = -560 + r() * 20; const zb = -286 - row * 42; while (x < 560) { const wd = 16 + r() * 26, dep = 16 + r() * 16, h = (5 + Math.floor(r() * (10 + row * 6))) * 3.3; const zz = zb - r() * 10; const top = facadeBuilding(b, 'perim', r, x, zz - dep, x + wd, zz, h, 'z+', false); if (h > 55 && r() < 0.5) AIR.push([x + wd / 2, top + 2, zz - dep / 2, r(), 0]); x += wd + 2 + r() * 8; } }
  }
  // far bank of the canal: towers + embankment
  { const b = FACB; const z0 = PERIM.waterZ1;
    for (let row = 0; row < 3; row++) { let x = -560 + r() * 20; const zb = z0 + 12 + row * 40; while (x < 560) { const wd = 14 + r() * 28, dep = 16 + r() * 14, h = (6 + Math.floor(r() * (14 + row * 8))) * 3.3; const zz = zb + r() * 8;
      if (BANK_GAPS.some(([ga, gb]) => x + wd > ga && x < gb)) { x += wd + 2 + r() * 10; continue; } // v2: wheel plaza + port
      const top = facadeBuilding(b, 'bank', r, x, zz, x + wd, zz + dep, h, 'z-', row === 0); if (h > 60 && r() < 0.5) AIR.push([x + wd / 2, top + 2, zz + dep / 2, r(), 0]); x += wd + 2 + r() * 10; } }
    // railing, lamps, trees, benches on the far promenade
    B('bank', 'metal').box(-560, CURB + 0.95, z0 + 0.3, 560, CURB + 1.05, z0 + 0.38, col(0x606870));
    B('bank', 'metal').box(-560, CURB + 0.5, z0 + 0.31, 560, CURB + 0.56, z0 + 0.37, col(0x505860)); // mid rail (posts every 10 m: cheap at this range)
    for (let x = -560; x <= 560; x += 10) B('bank', 'metal').box(x - 0.04, CURB, z0 + 0.3, x + 0.04, CURB + 0.95, z0 + 0.38, col(0x505860));
    for (let x = -408; x <= 408; x += 18) {
      B('bank', 'metal').box(x - 0.08, CURB, z0 + 2.2, x + 0.08, CURB + 4.2, z0 + 2.36, col(0x2a2e33));
      B('bank', 'em').box(x - 0.22, CURB + 4.2, z0 + 2.06, x + 0.22, CURB + 4.5, z0 + 2.5, col(0xffd6a0, 3.6));
      glowH('bank', x, CURB + 0.03, z0 + 2.3, 9, col(0xffb070, 0.45));
      glowV('bank', x, CURB + 4.35, z0 + 2.0, 2.2, 0, -1, col(0xffc080, 0.45));
    }
    // trees: full crowns across from the map, thinner and sparser down the reaches (only seen at a grazing angle), none past 330 m
    for (let x = -330; x <= 330; x += Math.abs(x) < 262 ? 9 + r() * 4 : 16 + r() * 6) { if (x > PORT.x0 - 3 && x < PORT.x1 + 3) continue; tree('bank', r, x, z0 + 6.5, 6 + r() * 2.5, 2.4 + r() * 0.8, { blobs: Math.abs(x) < 262 ? 3 : 2 }); }
  }
}

/** A street running on out of the map through the W / E wall: road, kerbs, lamps, buildings either side, closed at the
 *  mouth by a road-works barricade (the world boundary stands there anyway), ending in fog at a cross building. */
function sideStreet(r, s, g) {
  const A = 'perim', canal = g.c > 200, LEN = canal ? 300 : 150;
  const m0 = PERIM.wall, m1 = m0 + LEN, X = (d) => s * d; // d = distance from the map centre line
  const zN = g.c - g.hw, zS = g.c + g.hw, Yr = CURB + 0.012, YS = CURB + 0.15;
  const xa = Math.min(X(m0), X(m1)), xb = Math.max(X(m0), X(m1));
  const gN = B('park', 'groundN'); // shares the park's ground mesh (one draw call fewer)
  gN.hrect(xa, zN, xb, zS, Yr, col(0x303236), 1.8);
  // markings: avenues a yellow centre + white lane dashes, streets a white dashed centre
  if (g.cls === 'avenue') {
    gN.hrect(xa, g.c - 0.3, xb, g.c - 0.15, Yr + 0.006, col(0xc89a28), 1); gN.hrect(xa, g.c + 0.15, xb, g.c + 0.3, Yr + 0.006, col(0xc89a28), 1);
    for (let d = m0 + 4; d < m1 - 3; d += 10) for (const lz of [g.c - g.hw / 2, g.c + g.hw / 2]) gN.hrect(Math.min(X(d), X(d + 5)), lz - 0.07, Math.max(X(d), X(d + 5)), lz + 0.07, Yr + 0.006, col(0xc8c8c0), 1);
  } else for (let d = m0 + 4; d < m1 - 3; d += 9) gN.hrect(Math.min(X(d), X(d + 4.5)), g.c - 0.07, Math.max(X(d), X(d + 4.5)), g.c + 0.07, Yr + 0.006, col(0xc8c8c0), 1);
  for (const ez of [zN + 0.3, zS - 0.3]) gN.hrect(xa, ez - 0.07, xb, ez + 0.07, Yr + 0.006, col(0xb8b8b0), 1);
  // sidewalks (the canal side runs on as the promenade to the railing)
  const swS = canal ? PERIM.waterZ0 - 0.05 : zS + SW;
  B(A, 'conc').box(xa, CURB, zN - SW, xb, YS, zN, col(0x8c8a86), { s: 3 });
  B(A, 'conc').box(xa, CURB, zS, xb, YS, swS, col(0x8c8a86), { s: 3 });
  if (canal) {
    // railing along the canal, broken where the bridge (|x| = 400) leaves the promenade
    for (const [da, db] of [[m0, 393.5], [406.5, m1]]) B(A, 'metal').box(X(da), YS + 0.95, swS - 0.6, X(db), YS + 1.05, swS - 0.52, col(0x606870));
    for (const [da, db] of [[m0, 393.5], [406.5, m1]]) B(A, 'metal').box(X(da), YS + 0.5, swS - 0.58, X(db), YS + 0.56, swS - 0.54, col(0x505860));
    for (let d = m0 + 2; d < m1; d += 10) if (Math.abs(d - 400) > 6.5) B(A, 'metal').cbox(X(d), YS, swS - 0.56, 0.08, 0.95, 0.08, col(0x505860));
  }
  // street lamps, staggered on both sides
  for (let d = m0 + 12; d < m1 - 4; d += 36) for (const [lz, nz] of [[zN - 0.5, 1], [zS + 0.5, -1]]) {
    const x = X(d + (nz > 0 ? 0 : 18)); if (Math.abs(x) > m1 - 4) continue;
    B(A, 'metal').box(x - 0.08, YS, lz - 0.08, x + 0.08, YS + 6.2, lz + 0.08, col(0x2a2e33), { top: false });
    B(A, 'em').box(x - 0.16, YS + 6.0, lz - nz * 0.1, x + 0.16, YS + 6.14, lz + nz * 1.5, col(0xf2f0ff, 3.2), { bottom: true });
    glowH(A, x, Yr + 0.02, lz + nz * 2.2, 8, col(0xd8e0ff, 0.34));
  }
  // buildings either side, fronts (with shops) on the street
  const row = (north) => {
    let d = m0 + 28 + r() * 2;
    while (d < m1 - 6) {
      const wd = Math.min(12 + r() * 18, m1 - d), dep = 16 + r() * 8, h = (5 + Math.floor(r() * 16)) * 3.3 + 1;
      if (wd < 6) break;
      const zf = north ? zN - SW - 0.3 - r() * 0.6 : zS + SW + 0.3 + r() * 0.6;
      const x0 = Math.min(X(d), X(d + wd)), x1 = Math.max(X(d), X(d + wd));
      facadeBuilding(FACB, A, r, x0, north ? zf - dep : zf, x1, north ? zf : zf + dep, h, north ? 'z+' : 'z-', r() < 0.8);
      d += wd + 0.4 + r() * 2.5;
    }
  };
  row(true); if (!canal) row(false);
  // the far end: a cross building closes the vista (lost in the haze)
  if (!canal) { const zc0 = zN - SW - 14, zc1 = zS + SW + 14, h = (10 + Math.floor(r() * 8)) * 3.3; facadeBuilding(FACB, A, r, Math.min(X(m1 + 2), X(m1 + 24)), zc0, Math.max(X(m1 + 2), X(m1 + 24)), zc1, h, s > 0 ? 'x-' : 'x+'); }
  // road-works barricade across the mouth: striped boards on legs, red lamps, a closed sign
  const bx = X(m0 + 0.9), fn = -s; // boards face back into the map
  const z0 = zN - SW + 0.4, z1 = (canal ? PERIM.promenadeZ - 0.2 : zS + SW - 0.4);
  const nB = Math.max(2, Math.round((z1 - z0) / 2.4)), bw = (z1 - z0) / nB;
  for (let i = 0; i < nB; i++) {
    const za = z0 + i * bw + 0.1, zb = za + bw - 0.2, yb = (za > zN && zb < zS) ? Yr : YS;
    const [pa, pb] = fn < 0 ? [za, zb] : [zb, za];
    B(A, 'atlasEm').wall(bx, pa, bx, pb, yb + 0.62, yb + 0.98, AT.works, col(0xffffff, 0.75));
    B(A, 'metal').box(bx - 0.22, yb, za + 0.1, bx + 0.22, yb + 0.6, zb - 0.1, col(0xc8c4b8), { top: false }); // barrier base
    if (i % 2 === 0) {
      B(A, 'em').box(bx - 0.06, yb + 0.98, (za + zb) / 2 - 0.06, bx + 0.06, yb + 1.12, (za + zb) / 2 + 0.06, col(0xff2410, 4.5));
      glowV(A, bx + fn * 0.15, yb + 1.05, (za + zb) / 2, 0.9, fn, 0, col(0xff3018, 0.5));
    }
  }
  // closed sign on a stand in the middle of the carriageway, and a works light pool behind
  const sz = g.c + (canal ? 0 : g.hw * 0.25);
  B(A, 'metal').box(bx - 0.04, Yr, sz - 0.04, bx + 0.04, Yr + 1.4, sz + 0.04, col(0x404448));
  B(A, 'atlasEm').wall(bx + fn * 0.06, fn < 0 ? sz - 0.55 : sz + 0.55, bx + fn * 0.06, fn < 0 ? sz + 0.55 : sz - 0.55, Yr + 1.3, Yr + 2.4, AT.closed, col(0xffffff, 0.9));
  glowH(A, X(m0 + 5), Yr + 0.02, g.c, 9, col(0xffb060, 0.22));
}
/** A low concrete road bridge over the canal far down the promenade, lamps reflected in the water. */
function canalBridge(x) {
  const A = 'bank', z0 = PERIM.waterZ0 - 3, z1 = PERIM.waterZ1 + 3, hw = 6, top = CURB + 0.35;
  B(A, 'conc').box(x - hw, -0.7, z0, x + hw, top, z1, col(0x9a968e), { s: 4, bottom: true });
  B(A, 'conc').box(x - hw - 0.3, -0.85, z0 + 3, x + hw + 0.3, -0.7, z1 - 3, col(0x7a766e), { s: 4, bottom: true });
  for (const pz of [PERIM.waterZ0 + 16, PERIM.waterZ1 - 16]) B(A, 'conc').box(x - hw + 1, -2.0, pz - 1.2, x + hw - 1, -0.7, pz + 1.2, col(0x6e6a64), { s: 4 });
  for (const sx of [-1, 1]) {
    const px = x + sx * (hw - 0.2);
    B(A, 'conc').box(px - 0.2, top, z0, px + 0.2, top + 0.5, z1, col(0xb0aca4), { s: 4 });
    B(A, 'metal').box(px - 0.04, top + 1.0, z0, px + 0.04, top + 1.08, z1, col(0x707880));
    for (let z = z0 + 1; z < z1; z += 4) B(A, 'metal').box(px - 0.03, top + 0.5, z - 0.03, px + 0.03, top + 1.0, z + 0.03, col(0x606870), { top: false });
    for (let z = z0 + 6; z < z1 - 2; z += 13) {
      B(A, 'metal').box(px - 0.07, top + 0.5, z - 0.07, px + 0.07, top + 4.6, z + 0.07, col(0x2a2e33));
      B(A, 'em').cbox(px, top + 4.6, z, 0.4, 0.34, 0.4, col(0xffd6a0, 3.4));
      glowV(A, px, top + 4.75, z, 2.0, -sx, 0, col(0xffc080, 0.45));
      glowH(A, px - sx * 2, top + 0.02, z, 7, col(0xffb070, 0.35));
    }
  }
}

// ───────────────────────── far skyline rings + broadcasting tower ─────────────────────────
function buildFar(r) {
  const b = new MB(true);
  const rings = [[470, 30, 110, 0.18], [650, 40, 170, 0.15], [880, 50, 240, 0.12]];
  if (G.quality.level === 'low') rings.pop();
  for (const [R0, hmin, hmax, dens] of rings) {
    let a = r() * 0.05;
    while (a < TAU) {
      const w = 18 + r() * 40, d = 18 + r() * 20, h = hmin + Math.pow(r(), 1.8) * (hmax - hmin);
      const rr = R0 + (r() - 0.5) * 40, cx = Math.sin(a) * rr, cz = Math.cos(a) * rr;
      if (Math.abs(cz - RAIL.z) > 48 && !(cz > 235 && cz < 330)) {
        const k = 0.6 + r() * 0.5; b.w = dens * (0.6 + r() * 0.8); b.e = null;
        b.box(cx - w / 2, -40, cz - d / 2, cx + w / 2, h, cz + d / 2, col(pick(r, [0x8a9098, 0x9a948a, 0x7a8590, 0xa0a4a8]), k), { ry: a + Math.PI, luv: r() * 3000 });
        if (h > 95) AIR.push([cx, h + 2, cz, r(), 0]);
        if (r() < 0.25) { b.w = 0; b.box(cx - w * 0.2, h, cz - d * 0.2, cx + w * 0.2, h + 6 + r() * 10, cz + d * 0.2, col(0x606870), { ry: a + Math.PI, luv: 0 }); }
      }
      a += (w + 4 + r() * 30) / rr;
    }
  }
  const n0 = b.n; buildCarpet(b); farRing4(b); // v2: the city carries on beyond the map
  FAR_STATS.outerTris = (b.n - n0) / 3;
  const m = new THREE.Mesh(b.build(), farMat); m.name = 'lm.farRings'; m.matrixAutoUpdate = false; m.updateMatrix(); m.frustumCulled = false;
  m.userData.noMirror = true; // round 3.1: ≥ 470 m out, always beyond the wet mirror's 110 m far plane (it was drawn there and clipped)
  G.scene.add(m); meshes.push(m);
  // aircraft warning lights
  const pos = [], ph = [], wh = [];
  for (const a of AIR) { pos.push(a[0], a[1], a[2]); ph.push(a[3]); wh.push(a[4]); }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  pg.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  pg.setAttribute('aWhite', new THREE.Float32BufferAttribute(wh, 1));
  const pts = new THREE.Points(pg, airMat); pts.frustumCulled = false; pts.name = 'lm.airLights'; pts.renderOrder = 6;
  G.scene.add(pts); meshes.push(pts);
}
// round 3: the far-skyline "Akari Spire" was removed — the real Tokyo Tower (tower.js) is now the one lattice tower.

// ───────────────────────── shrine ─────────────────────────
function buildShrine(r, blk) {
  const A = 'shrine', lx0 = blk.x0 + SW, lx1 = blk.x1 - SW, lz0 = blk.z0 + SW, lz1 = blk.z1 - SW, cx = (lx0 + lx1) / 2, Y = CURB;
  const verm = col(0xc8401c), vermD = col(0x8a2410), blk_ = col(0x141210), white = col(0xe8e4da), gold = col(0xc9a24a);
  const gravel = col(0x9a948a), earth = col(0x5c5246);
  // ground: gravel over the whole lot, dark earth under the trees, stone approach
  const gN = B('park', 'groundN'); // shrine + park ground share one mesh per material
  const clr = { x0: cx - 15, x1: cx + 15, z0: lz0 + 6, z1: lz1 - 0.5 };
  gN.hrect(lx0, lz0, lx1, clr.z0, Y + 0.01, earth, 2.5);
  gN.hrect(lx0, clr.z1, lx1, lz1, Y + 0.01, earth, 2.5);
  gN.hrect(lx0, clr.z0, clr.x0, clr.z1, Y + 0.01, earth, 2.5);
  gN.hrect(clr.x1, clr.z0, lx1, clr.z1, Y + 0.01, earth, 2.5);
  gN.hrect(clr.x0, clr.z0, clr.x1, clr.z1, Y + 0.01, gravel, 1.2);
  const gP = B('park', 'groundP');
  const hallFz = lz0 + 26; // hall front face z
  gP.hrect(cx - 1.7, hallFz + 3, cx + 1.7, lz1 + 0.01, Y + 0.02, col(0xb6b0a4), 1.0);
  gP.hrect(cx - 7, hallFz - 0.5, cx + 7, hallFz + 3, Y + 0.02, col(0xa8a296), 1.0); // forecourt
  gP.hrect(cx + 1.7, lz1 - 15.2, cx + 9, lz1 - 12.8, Y + 0.02, col(0xa8a296), 1.0); // spur to the water pavilion
  // low wall around the lot (stone base, plaster, tiled cap) with openings S (approach) and E
  const wallSeg = (ax, az, bx, bz) => {
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
    const t = 0.35;
    const ex0 = x0 - (x1 - x0 < 0.01 ? t / 2 : 0), ex1 = x1 + (x1 - x0 < 0.01 ? t / 2 : 0), ez0 = z0 - (z1 - z0 < 0.01 ? t / 2 : 0), ez1 = z1 + (z1 - z0 < 0.01 ? t / 2 : 0);
    B(A, 'stone').box(ex0, Y, ez0, ex1, Y + 0.45, ez1, col(0x7a756e), { s: 1.5 });
    B(A, 'conc').box(ex0 + 0.03, Y + 0.45, ez0 + 0.03, ex1 - 0.03, Y + 1.05, ez1 - 0.03, white, { s: 4 });
    B(A, 'roof').box(ex0 - 0.12, Y + 1.05, ez0 - 0.12, ex1 + 0.12, Y + 1.2, ez1 + 0.12, col(0x3a3e44), { s: 1.2 });
    addBox(ex0, ez0, ex1, ez1, 1.2, 'shrine-wall');
  };
  const I = 0.3, w0 = lx0 + I, w1 = lx1 - I, z0w = lz0 + I, z1w = lz1 - I;
  wallSeg(w0, z0w, w1, z0w); wallSeg(w0, z0w, w0, z1w);
  wallSeg(w0, z1w, cx - 3.2, z1w); wallSeg(cx + 3.2, z1w, w1, z1w);
  const ez = lz1 - 14; wallSeg(w1, z0w, w1, ez - 1.6); wallSeg(w1, ez + 1.6, w1, z1w);
  for (const px of [cx - 3.2, cx + 3.2]) { B(A, 'stone').box(px - 0.3, Y, z1w - 0.3, px + 0.3, Y + 1.5, z1w + 0.3, col(0x8a857e), { s: 1.5 }); }
  gP.hrect(w1, ez - 1.4, lx1 + 0.01, ez + 1.4, Y + 0.02, col(0xa8a296), 1.0);
  gP.hrect(cx + 1.7, ez - 1.2, w1, ez + 1.2, Y + 0.021, col(0xa8a296), 1.0);

  // big vermilion torii (myōjin style) over the approach
  const tz = lz1 - 4.5, tW = 3.4, tH = 7.2;
  for (const s of [-1, 1]) {
    const px = cx + s * tW;
    const g = new THREE.CylinderGeometry(0.34, 0.4, tH, 10); g.translate(px, Y + tH / 2, tz); B(A, 'woodLit').geo(g, verm, 1);
    const kb = new THREE.CylinderGeometry(0.46, 0.46, 0.5, 10); kb.translate(px, Y + 0.25, tz); B(A, 'wood').geo(kb, blk_, 1);
    const dai = new THREE.CylinderGeometry(0.6, 0.66, 0.5, 10); dai.translate(px, Y + 0.0, tz); B(A, 'stone').geo(dai, col(0x8a857e), 1.5);
    addCircle(px, tz, 0.45, 7, 'torii');
  }
  // nuki (tie beam) through the pillars
  B(A, 'woodLit').box(cx - tW - 1.0, Y + tH - 1.9, tz - 0.22, cx + tW + 1.0, Y + tH - 1.45, tz + 0.22, verm);
  // kasagi + shimaki: curved top lintels
  const lintel = (y0, th, ext, lift, dep, cl) => {
    const sh = new THREE.Shape(); const N = 16, half = tW + ext;
    const yt = (x) => y0 + th + lift * Math.pow(Math.abs(x) / half, 2.4);
    const yb = (x) => y0 + lift * 0.8 * Math.pow(Math.abs(x) / half, 2.6);
    sh.moveTo(-half, yb(-half));
    for (let i = 0; i <= N; i++) { const x = -half + 2 * half * i / N; sh.lineTo(x, yb(x)); }
    for (let i = N; i >= 0; i--) { const x = -half + 2 * half * i / N; sh.lineTo(x, yt(x)); }
    const g = new THREE.ExtrudeGeometry(sh, { depth: dep, bevelEnabled: false }); g.translate(cx, 0, tz - dep / 2);
    B(A, cl === verm ? 'woodLit' : 'wood').geo(g, cl, 1);
  };
  lintel(Y + tH - 0.15, 0.42, 1.9, 0.55, 0.62, verm);
  lintel(Y + tH + 0.27, 0.3, 2.1, 0.62, 0.74, blk_);
  B(A, 'woodLit').box(cx - 0.16, Y + tH - 1.45, tz - 0.16, cx + 0.16, Y + tH - 0.15, tz + 0.16, verm); // gakuzuka
  B(A, 'atlasEm').wall(cx - 0.42, tz + 0.2, cx + 0.42, tz + 0.2, Y + tH - 1.4, Y + tH - 0.2, AT.plaque, col(0xffffff, 0.9));
  B(A, 'atlasEm').wall(cx + 0.42, tz - 0.2, cx - 0.42, tz - 0.2, Y + tH - 1.4, Y + tH - 0.2, AT.plaque, col(0xffffff, 0.7));
  glowH(A, cx, Y + 0.04, tz, 9, col(0xffa060, 0.35));
  glowV(A, cx - tW, Y + 2.5, tz + 0.5, 3.5, 0, 1, col(0xff6030, 0.26)); glowV(A, cx + tW, Y + 2.5, tz + 0.5, 3.5, 0, 1, col(0xff6030, 0.26));
  glowV(A, cx, Y + tH - 0.6, tz + 0.5, 5.5, 0, 1, col(0xff7040, 0.16));
  // ground up-lights on the torii
  for (const s of [-1, 1]) { B(A, 'em').box(cx + s * tW - 0.1, Y, tz + 1.0, cx + s * tW + 0.1, Y + 0.08, tz + 1.2, col(0xffe0b0, 1.8)); }

  // stone lanterns along the approach
  for (let z = lz1 - 9; z > hallFz + 5; z -= 5.5) for (const s of [-1, 1]) {
    const x = cx + s * 3.0;
    placeParts(B(A, 'stone'), geoT.toroStone, x, Y, z, 0, col(0x9a958c), 1.2);
    for (const [ox, oz] of [[0.18, 0], [-0.18, 0], [0, 0.18], [0, -0.18]]) {
      const ww = oz === 0 ? 0.03 : 0.3, dd = oz === 0 ? 0.3 : 0.03;
      B(A, 'em').cbox(x + ox, Y + 1.7, z + oz, ww, 0.36, dd, col(0xffc070, 3.2));
    }
    glowH(A, x, Y + 0.04, z, 5.5, col(0xffa050, 0.5));
    glowV(A, x, Y + 1.88, z, 1.4, -s, 0, col(0xffb060, 0.5));
    addCircle(x, z, 0.5, 2.6, 'toro');
  }
  // komainu pair
  for (const s of [-1, 1]) { placeParts(B(A, 'stone'), geoT.komainu, cx + s * 3.4, Y, hallFz + 4.2, s > 0 ? -Math.PI / 2 : Math.PI / 2, col(0x8f8a82), 1.0); addBox(cx + s * 3.4 - 0.6, hallFz + 3.4, cx + s * 3.4 + 0.6, hallFz + 5.0, 2.2, 'komainu'); }

  // worship hall (haiden) on a stone base, honden behind
  const hx0 = cx - 7, hx1 = cx + 7, hz0 = hallFz - 11, hz1 = hallFz, BASE = 1.0;
  B(A, 'stone').box(hx0 - 0.6, Y, hz0 - 0.6, hx1 + 0.6, Y + BASE, hz1 + 0.6, col(0x7d786f), { s: 1.5 });
  for (let k = 0; k < 4; k++) B(A, 'stone').box(cx - 2.2, Y, hz1 + 0.6 + k * 0.38, cx + 2.2, Y + BASE - k * 0.25, hz1 + 0.98 + k * 0.38, col(0x8a857c), { s: 1.5 });
  const FY = Y + BASE;
  B(A, 'wood').box(hx0, FY, hz0, hx1, FY + 0.18, hz1, col(0x5a3c28));
  // pillars + walls
  for (let i = 0; i <= 4; i++) { const px = hx0 + 0.25 + i * (hx1 - hx0 - 0.5) / 4; for (const pz of [hz1 - 0.25, hz0 + 0.25]) { const g = new THREE.CylinderGeometry(0.2, 0.2, 4.4, 8); g.translate(px, FY + 2.2, pz); B(A, pz > hz0 + 1 ? 'woodLit' : 'wood').geo(g, verm, 1); } }
  for (const pz of [hz0 + 3.8, hz0 + 7.4]) for (const px of [hx0 + 0.25, hx1 - 0.25]) { const g = new THREE.CylinderGeometry(0.2, 0.2, 4.4, 8); g.translate(px, FY + 2.2, pz); B(A, 'wood').geo(g, verm, 1); }
  B(A, 'conc').box(hx0 + 0.3, FY, hz0 + 0.3, hx1 - 0.3, FY + 4.3, hz1 - 0.7, white, { s: 4 });
  B(A, 'wood').box(hx0 + 0.1, FY + 4.0, hz0 + 0.1, hx1 - 0.1, FY + 4.5, hz1 - 0.1, verm);
  B(A, 'wood').box(hx0 + 0.1, FY + 0.18, hz0 + 0.1, hx1 - 0.1, FY + 0.5, hz1 - 0.1, vermD);
  B(A, 'wood').box(hx0 - 0.5, FY + 4.5, hz0 - 0.5, hx1 + 0.5, FY + 4.9, hz1 + 0.5, col(0x3a2418)); // bracket course
  // glowing lattice doors on the front
  for (let i = 0; i < 3; i++) { const dx0 = hx0 + 1.6 + i * 3.8; B(A, 'atlasEm').wall(dx0, hz1 - 0.68, dx0 + 3.0, hz1 - 0.68, FY + 0.5, FY + 3.6, AT.shoji, col(0xffffff, 1.05)); }
  glowH(A, cx, FY + 0.2, hz1 + 0.5, 10, col(0xffa050, 0.35));
  glowH(A, cx, Y + 0.04, hz1 + 3, 12, col(0xff9a40, 0.32));
  // railing on the veranda
  B(A, 'wood').box(hx0 - 0.3, FY + 0.7, hz1 + 0.35, cx - 2.3, FY + 0.8, hz1 + 0.45, verm);
  B(A, 'wood').box(cx + 2.3, FY + 0.7, hz1 + 0.35, hx1 + 0.3, FY + 0.8, hz1 + 0.45, verm);
  // layered roofs: main curved gable + lower skirt + front porch roof (kōhai)
  curvedRoof(A, cx, (hz0 + hz1) / 2, FY + 9.2, 18.5, 15.5, 4.2, 0.9, 0, col(0x4e555c), col(0x2a2f34));
  curvedRoof(A, cx, hz1 + 1.8, FY + 5.7, 7.4, 5.4, 1.3, 0.35, Math.PI / 2, col(0x4e555c), col(0x2a2f34));
  // chigi + katsuogi on the ridge
  for (let i = -2; i <= 2; i++) B(A, 'wood').box(cx + i * 2.2 - 0.25, FY + 9.6, (hz0 + hz1) / 2 - 0.35, cx + i * 2.2 + 0.25, FY + 9.95, (hz0 + hz1) / 2 + 0.35, col(0x2a1a10));
  for (const s of [-1, 1]) { B(A, 'wood').seg([cx + s * 9.5, FY + 9.3, (hz0 + hz1) / 2], [cx + s * 10.4, FY + 11.2, (hz0 + hz1) / 2], 0.22, col(0x2a1a10)); }
  // porch pillars + offering box + bell rope + shimenawa
  for (const s of [-1, 1]) { const g = new THREE.CylinderGeometry(0.18, 0.18, 4.0, 8); g.translate(cx + s * 2.6, FY + 2.0, hz1 + 3.6); B(A, 'wood').geo(g, verm, 1); }
  B(A, 'wood').box(cx - 1.1, FY, hz1 + 1.2, cx + 1.1, FY + 0.85, hz1 + 1.9, col(0x4a2e1a));
  B(A, 'metal').box(cx - 1.0, FY + 0.85, hz1 + 1.25, cx + 1.0, FY + 0.88, hz1 + 1.85, gold);
  B(A, 'metal').geo(place2(new THREE.SphereGeometry(0.28, 10, 6), cx, FY + 3.5, hz1 + 2.4), gold, 1);
  for (const [cc, o] of [[col(0xc81818), -0.06], [white, 0.06]]) B(A, 'wood').seg([cx + o, FY + 3.3, hz1 + 2.4], [cx + o * 2, FY + 0.95, hz1 + 2.5], 0.07, cc);
  const rope = new THREE.CatmullRomCurve3([new THREE.Vector3(cx - 2.6, FY + 3.7, hz1 + 3.75), new THREE.Vector3(cx - 1.2, FY + 3.25, hz1 + 3.8), new THREE.Vector3(cx, FY + 3.1, hz1 + 3.8), new THREE.Vector3(cx + 1.2, FY + 3.25, hz1 + 3.8), new THREE.Vector3(cx + 2.6, FY + 3.7, hz1 + 3.75)]);
  B(A, 'wood').geo(new THREE.TubeGeometry(rope, 18, 0.17, 6), col(0xc8b47a), 0.5);
  for (const sx of [-1.6, -0.5, 0.5, 1.6]) { const yy = FY + 3.2 + Math.abs(sx) * 0.12; for (let k = 0; k < 3; k++) B(A, 'em').cbox(cx + sx + (k % 2) * 0.08, yy - 0.22 - k * 0.2, hz1 + 3.82, 0.12, 0.18, 0.01, col(0xfffaf0, 1.1)); }
  // hanging paper lanterns
  for (const s of [-1, 1]) { const g = new THREE.SphereGeometry(0.32, 10, 7); g.scale(1, 1.35, 1); g.translate(cx + s * 4.6, FY + 3.2, hz1 + 0.2); B(A, 'em').geo(g, col(0xffd8a0, 2.4), 1); glowV(A, cx + s * 4.6, FY + 3.2, hz1 + 0.6, 2.2, 0, 1, col(0xffb060, 0.5)); }
  addBox(hx0 - 0.6, hz0 - 0.6, hx1 + 0.6, hz1 + 2.3, 10, 'shrine-hall');
  addBox(cx - 1.1, hz1 + 1.2, cx + 1.1, hz1 + 1.9, 1.1, 'offering');
  addCircle(cx - 2.6, hz1 + 3.6, 0.22, 4, 'pillar'); addCircle(cx + 2.6, hz1 + 3.6, 0.22, 4, 'pillar');
  // honden (inner sanctuary) behind
  const nz1 = hz0 - 1.2, nz0 = nz1 - 6;
  B(A, 'stone').box(cx - 4.6, Y, nz0 - 0.4, cx + 4.6, Y + 1.4, nz1 + 0.4, col(0x7d786f), { s: 1.5 });
  B(A, 'wood').box(cx - 3.8, Y + 1.4, nz0, cx + 3.8, Y + 4.6, nz1, col(0xd8cfc0));
  B(A, 'wood').box(cx - 4.0, Y + 4.4, nz0 - 0.2, cx + 4.0, Y + 4.8, nz1 + 0.2, verm);
  curvedRoof(A, cx, (nz0 + nz1) / 2, Y + 8.0, 10.5, 9.5, 2.9, 0.6, 0, col(0x5f8f80), col(0x3f6f62));
  B(A, 'wood').box(cx - 1.4, Y + 1.4, hz0 - 1.3, cx + 1.4, Y + 3.6, nz1, col(0x5a3c28)); // connecting corridor
  addBox(cx - 4.6, nz0 - 0.4, cx + 4.6, hz0, 8, 'honden');

  // water pavilion (temizuya)
  const tx = cx + 9, tzp = lz1 - 14;
  for (const [ox, oz] of [[-1.6, -1.1], [1.6, -1.1], [-1.6, 1.1], [1.6, 1.1]]) { B(A, 'wood').cbox(tx + ox, Y, tzp + oz, 0.22, 2.7, 0.22, col(0x6a4a30)); addCircle(tx + ox, tzp + oz, 0.18, 2.7, 'pavilion'); }
  curvedRoof(A, tx, tzp, Y + 3.9, 4.8, 3.8, 1.25, 0.3, 0, col(0x4e555c), col(0x2a2f34));
  B(A, 'stone').box(tx - 1.1, Y, tzp - 0.55, tx + 1.1, Y + 0.85, tzp + 0.55, col(0x8a857c), { s: 1.5 });
  B(A, 'em').box(tx - 0.95, Y + 0.78, tzp - 0.42, tx + 0.95, Y + 0.8, tzp + 0.42, col(0x18304a, 1.0)); // water
  for (let k = 0; k < 5; k++) B(A, 'wood').seg([tx - 0.8 + k * 0.4, Y + 0.95, tzp - 0.25], [tx - 0.8 + k * 0.4, Y + 0.88, tzp + 0.35], 0.04, col(0xd9c49a));
  B(A, 'em').box(tx - 0.15, Y + 2.55, tzp - 0.15, tx + 0.15, Y + 2.7, tzp + 0.15, col(0xffd8a0, 2.5));
  glowH(A, tx, Y + 0.04, tzp, 6, col(0xffb070, 0.45));
  addBox(tx - 1.1, tzp - 0.55, tx + 1.1, tzp + 0.55, 0.85, 'basin');
  // ema rack
  const ex = cx + 9.5, ez2 = hallFz + 4;
  for (const s of [-1, 1]) B(A, 'wood').cbox(ex + s * 2.1, Y, ez2, 0.14, 2.2, 0.14, col(0x6a4a30));
  for (const yy of [Y + 1.0, Y + 1.6]) B(A, 'wood').box(ex - 2.1, yy, ez2 - 0.04, ex + 2.1, yy + 0.06, ez2 + 0.04, col(0x6a4a30));
  B(A, 'roof').box(ex - 2.5, Y + 2.2, ez2 - 0.45, ex + 2.5, Y + 2.32, ez2 + 0.45, col(0x3a3e44), { s: 1.2 });
  for (let i = 0; i < 46; i++) { const yy = (i % 2 ? Y + 1.25 : Y + 1.85) - r() * 0.1; const x = ex - 1.95 + (i >> 1) * 0.17 + r() * 0.05; for (const s of [-1, 1]) B(A, 'wood').box(x - 0.075, yy - 0.2, ez2 + s * 0.05, x + 0.075, yy - 0.05, ez2 + s * 0.068, col(0xe2c894, 0.9 + r() * 0.2), { top: false }); }
  addBox(ex - 2.2, ez2 - 0.3, ex + 2.2, ez2 + 0.3, 2.2, 'ema');
  // sacred tree with shimenawa and a low fence
  const sx = cx - 11.5, sz = hallFz + 9;
  { const t = new THREE.CylinderGeometry(0.85, 1.3, 9, 10); t.translate(sx, Y + 4.5, sz); B(A, 'wood').geo(t, col(0x3a2c20), 1.5);
    for (let k = 0; k < 5; k++) { const a = k / 5 * TAU; B(A, 'wood').seg([sx, Y + 6 + k * 0.6, sz], [sx + Math.cos(a) * 4.5, Y + 9.5 + r() * 2, sz + Math.sin(a) * 4.5], 0.45, col(0x3a2c20)); }
    for (let k = 0; k < 9; k++) { const a = r() * TAU, d = r() * 4.5; const g = new THREE.IcosahedronGeometry(3.2 + r() * 1.6, 1); g.scale(1, 0.7, 1); g.translate(sx + Math.cos(a) * d, Y + 11 + r() * 3.5, sz + Math.sin(a) * d); B(A, 'leaf').geo(g, col(0x1d3622, 0.8 + r() * 0.4), 2); }
    const tor = new THREE.TorusGeometry(1.12, 0.14, 8, 28); tor.rotateX(Math.PI / 2); tor.translate(sx, Y + 2.6, sz); B(A, 'wood').geo(tor, col(0xc8b47a), 0.5);
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; B(A, 'em').cbox(sx + Math.cos(a) * 1.18, Y + 2.25, sz + Math.sin(a) * 1.18, 0.12, 0.42, 0.12, col(0xfffaf0, 1.0)); }
    for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; B(A, 'wood').cbox(sx + Math.cos(a) * 2.4, Y, sz + Math.sin(a) * 2.4, 0.1, 0.7, 0.1, col(0x6a4a30)); }
    const fr = new THREE.TorusGeometry(2.4, 0.04, 4, 32); fr.rotateX(Math.PI / 2); fr.translate(sx, Y + 0.62, sz); B(A, 'wood').geo(fr, col(0x6a4a30), 1);
    addCircle(sx, sz, 1.4, 9, 'sacred-tree');
    glowH(A, sx, Y + 0.04, sz, 7, col(0xffc080, 0.25)); B(A, 'em').box(sx + 1.6, Y, sz + 1.6, sx + 1.9, Y + 0.1, sz + 1.9, col(0xffe0b0, 3)); }
  // dense dark trees around the edge (avoid the clearing, hall, paths)
  let placed = 0;
  for (let i = 0; i < 260 && placed < (G.quality.level === 'low' ? 34 : 64); i++) {
    const x = rand(r, lx0 + 2.2, lx1 - 2.2), z = rand(r, lz0 + 2.2, lz1 - 2.2);
    if (x > clr.x0 - 1 && x < clr.x1 + 1 && z > hallFz - 1) continue;
    if (x > cx - 9 && x < cx + 9 && z > hz0 - 9) continue;
    if (Math.abs(z - ez) < 3.5 && x > cx) continue;
    tree(A, r, x, z, 9 + r() * 6, 2.8 + r() * 1.6, { blobs: 4 + Math.floor(r() * 2), leafCol: col(pick(r, [0x1a3020, 0x1f3826, 0x24301e]), 1), trunk: 0.38 });
    placed++;
  }
  // a few low shrubs along the approach
  for (let z = lz1 - 7; z > hallFz + 6; z -= 3.4) for (const s of [-1, 1]) { const g = new THREE.IcosahedronGeometry(0.75, 1); g.scale(1.2, 0.7, 1); g.translate(cx + s * 5.2, Y + 0.45, z + r()); B(A, 'leaf').geo(g, col(0x2a4a2a, 0.8 + r() * 0.3), 1.5); }
}

// ───────────────────────── park ─────────────────────────
function buildPark(r, blk) {
  const A = 'park', lx0 = blk.x0 + SW, lx1 = blk.x1 - SW, lz0 = blk.z0 + SW, lz1 = blk.z1 - SW, cx = (lx0 + lx1) / 2, cz = (lz0 + lz1) / 2, Y = CURB;
  const gN = B(A, 'groundN'), gP = B(A, 'groundP');
  gN.hrect(lx0, lz0, lx1, lz1, Y + 0.01, col(0x3e5a2c), 2.0);
  const pathC = col(0xb8ab92), PW = 1.4;
  // ring path + cross paths to the four entrances + central plaza
  const ri = 7;
  const rx0 = lx0 + ri, rx1 = lx1 - ri, rz0 = lz0 + ri, rz1 = lz1 - ri;
  gP.hrect(rx0 - PW, rz0 - PW, rx1 + PW, rz0 + PW, Y + 0.02, pathC, 1.2);
  gP.hrect(rx0 - PW, rz1 - PW, rx1 + PW, rz1 + PW, Y + 0.02, pathC, 1.2);
  gP.hrect(rx0 - PW, rz0 + PW, rx0 + PW, rz1 - PW, Y + 0.02, pathC, 1.2);
  gP.hrect(rx1 - PW, rz0 + PW, rx1 + PW, rz1 - PW, Y + 0.02, pathC, 1.2);
  gP.hrect(cx - PW, lz0 - 0.01, cx + PW, rz0 - PW, Y + 0.021, pathC, 1.2);
  gP.hrect(cx - PW, rz1 + PW, cx + PW, lz1 + 0.01, Y + 0.021, pathC, 1.2);
  gP.hrect(lx0 - 0.01, cz - PW, rx0 - PW, cz + PW, Y + 0.021, pathC, 1.2);
  gP.hrect(rx1 + PW, cz - PW, lx1 + 0.01, cz + PW, Y + 0.021, pathC, 1.2);
  gP.hrect(cx - PW, rz0 + PW, cx + PW, cz - 6, Y + 0.022, pathC, 1.2);
  gP.hrect(cx - PW, cz + 6, cx + PW, rz1 - PW, Y + 0.022, pathC, 1.2);
  gP.hrect(rx0 + PW, cz - PW, cx - 6, cz + PW, Y + 0.022, pathC, 1.2);
  gP.hrect(cx + 6, cz - PW, rx1 - PW, cz + PW, Y + 0.022, pathC, 1.2);
  { const N = 28; for (let i = 0; i < N; i++) { const a0 = i / N * TAU, a1 = (i + 1) / N * TAU; gP.tri([cx, Y + 0.045, cz], [cx + Math.sin(a0) * 6.5, Y + 0.045, cz + Math.cos(a0) * 6.5], [cx + Math.sin(a1) * 6.5, Y + 0.045, cz + Math.cos(a1) * 6.5], col(0xc8bca4), 1.2); } }
  // centre: round planter with a sculpture-free stone bench ring + drinking fountain
  { const g = new THREE.CylinderGeometry(2.6, 2.7, 0.55, 28, 1, true); g.translate(cx, Y + 0.275, cz); B(A, 'stone').geo(g, col(0x8a857c), 1.5);
    const top = new THREE.RingGeometry(2.25, 2.7, 28); top.rotateX(-Math.PI / 2); top.translate(cx, Y + 0.55, cz); B(A, 'stone').geo(top, col(0x9a958c), 1.5);
    const soil = new THREE.CircleGeometry(2.3, 28); soil.rotateX(-Math.PI / 2); soil.translate(cx, Y + 0.45, cz); B(A, 'leaf').geo(soil, col(0x2a3a1e), 1);
    addCircle(cx, cz, 2.7, 0.55, 'planter');
    tree(A, r, cx, cz, 6.5, 3.4, { cherry: true, blobs: 6, trunk: 0.38, flat: 0.62 });
    B(A, 'metal').cbox(cx + 5.2, Y, cz + 2.2, 0.35, 0.9, 0.35, col(0x9aa0a6)); addCircle(cx + 5.2, cz + 2.2, 0.25, 0.9, 'fountain'); }
  // cherry trees along the ring path (outside it) + some on the lawn
  const cherries = [];
  for (let i = 0; i < 24; i++) {
    let x, z, ok = false;
    for (let t = 0; t < 30 && !ok; t++) {
      const side = Math.floor(r() * 4), u = r();
      if (side === 0) { x = lerp(rx0, rx1, u); z = rz0 - 3.4; } else if (side === 1) { x = lerp(rx0, rx1, u); z = rz1 + 3.4; }
      else if (side === 2) { x = rx0 - 3.4; z = lerp(rz0, rz1, u); } else { x = rx1 + 3.4; z = lerp(rz0, rz1, u); }
      if (i > 17) { x = rand(r, rx0 + 4, rx1 - 4); z = rand(r, rz0 + 4, rz1 - 4); }
      ok = Math.abs(x - cx) > 3.2 && Math.abs(z - cz) > 3.2 && !(x > rx1 - 16 && z < rz0 + 16) && cherries.every(c => Math.hypot(c[0] - x, c[1] - z) > 5.2) && Math.hypot(x - cx, z - cz) > 9;
    }
    if (!ok) continue;
    cherries.push([x, z]);
    tree(A, r, x, z, 5.5 + r() * 2, 2.8 + r() * 1.0, { cherry: true, blobs: 5 + Math.floor(r() * 2), trunk: 0.36, flat: 0.62, trunkCol: col(0x2a1e18) });
    // up-light fixture + soft pink pool + fallen petals
    B(A, 'em').box(x + 0.6, Y, z + 0.6, x + 0.85, Y + 0.12, z + 0.85, col(0xfff0f0, 3));
    glowH(A, x, Y + 0.04, z, 6.5, col(0xff9ab8, 0.32));
    const pc = new THREE.CircleGeometry(2.6, 16); pc.rotateX(-Math.PI / 2); pc.translate(x, Y + 0.035, z); gN.geo(pc, col(0x8a6a70), 1.5);
  }
  // playground (north-east corner, inside the ring)
  const px0 = rx1 - 15, px1 = rx1 - 2.5, pz0 = rz0 + 2.5, pz1 = rz0 + 14;
  gP.hrect(px0, pz0, px1, pz1, Y + 0.022, col(0x7a3a30), 1.0);
  const yel = col(0xe8b820), red = col(0xd03020), blue = col(0x2a6ad0), grn = col(0x30a050), steel = col(0x9aa0a6);
  // slide: ladder, platform, chute
  { const sx = px0 + 3, sz = pz0 + 3;
    for (const [ox, oz] of [[0, 0], [1.2, 0], [0, 1.2], [1.2, 1.2]]) B(A, 'metal').cbox(sx + ox, Y, sz + oz, 0.1, 2.2, 0.1, blue);
    B(A, 'metal').box(sx - 0.1, Y + 1.6, sz - 0.1, sx + 1.3, Y + 1.7, sz + 1.3, yel);
    for (let k = 0; k < 6; k++) B(A, 'metal').box(sx - 0.05, Y + 0.25 + k * 0.27, sz - 0.6, sx + 1.25, Y + 0.29 + k * 0.27, sz - 0.56, steel);
    for (const ox of [0, 1.2]) B(A, 'metal').seg([sx + ox, Y, sz - 0.58], [sx + ox, Y + 1.7, sz - 0.05], 0.07, blue);
    const ch0 = [sx + 0.05, Y + 1.65, sz + 1.3], ch1 = [sx + 1.15, Y + 1.65, sz + 1.3], ch2 = [sx + 1.15, Y + 0.3, sz + 4.4], ch3 = [sx + 0.05, Y + 0.3, sz + 4.4];
    B(A, 'metal').quad(ch3, ch2, ch1, ch0, null, red); B(A, 'metal').quad(ch0, ch1, ch2, ch3, null, red);
    for (const ox of [0, 1.1]) B(A, 'metal').seg([sx + 0.05 + ox, Y + 1.95, sz + 1.3], [sx + 0.05 + ox, Y + 0.6, sz + 4.4], 0.08, red);
    addBox(sx - 0.2, sz - 0.7, sx + 1.4, sz + 4.4, 1.7, 'slide'); }
  // swings: A-frame with two seats
  { const wx = px1 - 5, wz = pz1 - 2.5, L = 4.2;
    for (const s of [-1, 1]) { B(A, 'metal').seg([wx + s * L / 2, Y, wz - 1.1], [wx + s * L / 2, Y + 2.5, wz], 0.1, grn); B(A, 'metal').seg([wx + s * L / 2, Y, wz + 1.1], [wx + s * L / 2, Y + 2.5, wz], 0.1, grn); addCircle(wx + s * L / 2, wz, 0.3, 2.5, 'swing'); }
    B(A, 'metal').box(wx - L / 2, Y + 2.45, wz - 0.06, wx + L / 2, Y + 2.57, wz + 0.06, grn);
    for (const sx of [-0.9, 0.9]) { for (const o of [-0.22, 0.22]) B(A, 'metal').box(wx + sx + o - 0.01, Y + 0.55, wz - 0.01, wx + sx + o + 0.01, Y + 2.45, wz + 0.01, steel); B(A, 'wood').box(wx + sx - 0.26, Y + 0.5, wz - 0.12, wx + sx + 0.26, Y + 0.56, wz + 0.12, col(0x303030)); } }
  // climbing frame (jungle gym)
  { const jx = px0 + 9.5, jz = pz0 + 3.5, n = 3, s = 0.9;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) B(A, 'metal').cbox(jx + i * s, Y, jz + j * s, 0.06, n * s, 0.06, i % 2 ? yel : red);
    for (let k = 1; k <= n; k++) for (let i = 0; i <= n; i++) { B(A, 'metal').box(jx, Y + k * s - 0.03, jz + i * s - 0.03, jx + n * s, Y + k * s + 0.03, jz + i * s + 0.03, blue); B(A, 'metal').box(jx + i * s - 0.03, Y + k * s - 0.03, jz, jx + i * s + 0.03, Y + k * s + 0.03, jz + n * s, blue); }
    addBox(jx, jz, jx + n * s, jz + n * s, n * s, 'jungle-gym'); }
  // benches facing the paths
  const bench = (x, z, ry) => {
    const b = B(A, 'wood'), m = B(A, 'metal');
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    for (const lx of [-0.75, 0.75]) { const [ax, az] = P(lx, 0); m.box(ax - 0.04, Y, az - 0.25, ax + 0.04, Y + 0.45, az + 0.25, col(0x2a2c30), { ry }); }
    for (let k = 0; k < 3; k++) { const [ax, az] = P(0, -0.16 + k * 0.16); b.box(ax - 0.9, Y + 0.43, az - 0.06, ax + 0.9, Y + 0.47, az + 0.06, col(0x8a6040), { ry }); }
    for (let k = 0; k < 2; k++) { const [ax, az] = P(0, -0.27); b.box(ax - 0.9, Y + 0.6 + k * 0.17, az - 0.02, ax + 0.9, Y + 0.72 + k * 0.17, az + 0.02, col(0x8a6040), { ry }); }
    const [qx, qz] = P(0, 0); addCircle(qx, qz, 0.5, 0.8, 'bench');
  };
  for (const [x, z, ry] of [[cx - 12, rz0 + 2.6, Math.PI], [cx + 10, rz1 - 2.6, 0], [rx0 + 2.6, cz - 10, Math.PI / 2], [rx0 + 2.6, cz + 10, Math.PI / 2], [rx1 - 2.6, cz + 12, -Math.PI / 2], [cx - 8, rz1 - 2.6, 0], [cx + 4.5, cz - 4.5, Math.PI * 0.75], [cx - 4.5, cz + 4.5, -Math.PI * 0.25]]) bench(x, z, ry);
  // park lamps (globe on a post)
  const lamps = [[rx0, rz0], [rx1, rz0], [rx0, rz1], [rx1, rz1], [cx, rz0], [cx, rz1], [rx0, cz], [rx1, cz], [cx + 6.8, cz + 6.8], [cx - 6.8, cz - 6.8]];
  for (const [x0, z0] of lamps) {
    const x = x0 + 1.8, z = z0 + 1.8;
    const p = new THREE.CylinderGeometry(0.06, 0.09, 3.6, 8); p.translate(x, Y + 1.8, z); B(A, 'metal').geo(p, col(0x2a2e33), 1);
    const gl = new THREE.SphereGeometry(0.28, 14, 10); gl.translate(x, Y + 3.85, z); B(A, 'em').geo(gl, col(0xfff0d8, 3.4), 1);
    glowH(A, x, Y + 0.04, z, 8, col(0xffd8a8, 0.42)); addCircle(x, z, 0.12, 3.6, 'lamp');
  }
  // low fence with four entrances (+ name board at the south entrance)
  const fence = (ax, az, bx, bz) => {
    const L = Math.hypot(bx - ax, bz - az); if (L < 0.5) return;
    const dx = (bx - ax) / L, dz = (bz - az) / L;
    for (let s = 0; s <= L + 0.01; s += 2) { const x = ax + dx * s, z = az + dz * s; B(A, 'metal').cbox(x, Y, z, 0.06, 0.85, 0.06, col(0x3a5a3a)); }
    for (const y of [Y + 0.3, Y + 0.78]) B(A, 'metal').box(Math.min(ax, bx) - 0.025, y, Math.min(az, bz) - 0.025, Math.max(ax, bx) + 0.025, y + 0.05, Math.max(az, bz) + 0.025, col(0x3a5a3a));
    addBox(Math.min(ax, bx) - 0.05, Math.min(az, bz) - 0.05, Math.max(ax, bx) + 0.05, Math.max(az, bz) + 0.05, 0.85, 'park-fence');
  };
  const f0x = lx0 + 0.3, f1x = lx1 - 0.3, f0z = lz0 + 0.3, f1z = lz1 - 0.3, g = 2.2;
  fence(f0x, f0z, cx - g, f0z); fence(cx + g, f0z, f1x, f0z); fence(f0x, f1z, cx - g, f1z); fence(cx + g, f1z, f1x, f1z);
  fence(f0x, f0z, f0x, cz - g); fence(f0x, cz + g, f0x, f1z); fence(f1x, f0z, f1x, cz - g); fence(f1x, cz + g, f1x, f1z);
  for (const s of [-1, 1]) B(A, 'stone').cbox(cx + s * (g + 0.25), Y, f1z, 0.4, 1.0, 0.4, col(0x8a857c), { s: 1.5 });
  B(A, 'wood').cbox(cx - g - 1.8, Y, f1z - 0.4, 0.12, 1.6, 0.12, col(0x3b2a1a)); B(A, 'wood').cbox(cx - g - 0.4, Y, f1z - 0.4, 0.12, 1.6, 0.12, col(0x3b2a1a));
  B(A, 'atlasPr').wall(cx - g - 1.9, f1z - 0.33, cx - g - 0.3, f1z - 0.33, Y + 1.0, Y + 1.4, AT.park, col(0xffffff));
  // hedges along the fence inside
  for (let x = lx0 + 1.5; x < lx1 - 1.5; x += 2.4) for (const z of [lz0 + 1.3, lz1 - 1.3]) if (Math.abs(x - cx) > 3.5) { const h = new THREE.IcosahedronGeometry(0.9, 1); h.scale(1.4, 0.65, 0.8); h.translate(x, Y + 0.5, z); B(A, 'leaf').geo(h, col(0x24401f, 0.8 + r() * 0.3), 1.5); }
}

// ───────────────────────── koban ─────────────────────────
function buildKoban(r, rc) {
  const A = 'misc', x0 = rc.x0 + 0.3, x1 = rc.x1 - 0.3, z0 = rc.z0 + 0.3, z1 = rc.z1 - 0.2, Y = CURB, H1 = 3.4, H = 6.6;
  const wallC = col(0xe4ded0), trim = col(0x3a3e44), roofC = col(0x4a4e54);
  B(A, 'groundP').hrect(rc.x0, rc.z0, rc.x1, rc.z1, Y + 0.012, col(0x8e8a84), 1.0);
  // body with door on the west (Akari Avenue) and windows on the south (Chuo Avenue)
  B(A, 'conc').box(x0, Y, z0, x1, Y + H, z1, wallC, { s: 4, skip: '-x+z' });
  // west face pieces around the door
  const dz0 = z1 - 3.2, dz1 = z1 - 1.0;
  B(A, 'conc').wall(x0, z0, x0, dz0, Y, Y + H, null, wallC, 4);
  B(A, 'conc').wall(x0, dz1, x0, z1, Y, Y + H, null, wallC, 4);
  B(A, 'conc').wall(x0, dz0, x0, dz1, Y + 2.5, Y + H, null, wallC, 4);
  B(A, 'atlasEm').wall(x0 + 0.5, dz0, x0 + 0.5, dz1, Y, Y + 2.5, AT.kobanIn, col(0xffffff, 1.35)); // lit interior through the door
  B(A, 'conc').wall(x0, dz0, x0 + 0.5, dz0, Y, Y + 2.5, null, wallC, 4); B(A, 'conc').wall(x0 + 0.5, dz1, x0, dz1, Y, Y + 2.5, null, wallC, 4);
  B(A, 'conc').hrect(x0, dz1, x0 + 0.5, dz0, Y + 2.5, wallC, 4);
  for (const zz of [dz0, (dz0 + dz1) / 2, dz1]) B(A, 'metal').box(x0 - 0.04, Y, zz - 0.04, x0 + 0.04, Y + 2.5, zz + 0.04, trim);
  // south face with windows
  B(A, 'conc').wall(x0, z1, x1, z1, Y, Y + H, null, wallC, 4);
  B(A, 'atlasEm').wall(x0 + 1.2, z1 + 0.02, x1 - 2.6, z1 + 0.02, Y + 1.0, Y + 2.6, AT.kobanIn, col(0xffffff, 1.2));
  B(A, 'atlasPr').wall(x1 - 2.2, z1 + 0.03, x1 - 0.5, z1 + 0.03, Y + 0.9, Y + 2.2, AT.notice, col(0xffffff)); // notice board
  B(A, 'metal').box(x1 - 2.3, Y + 0.85, z1, x1 - 0.4, Y + 2.3, z1 + 0.025, col(0x4a3a2a));
  for (const [ax, bx] of [[x0 + 0.9, x0 + 3.0], [x0 + 3.6, x1 - 0.7]]) B(A, 'em').wall(ax, z1 + 0.02, bx, z1 + 0.02, Y + H1 + 0.8, Y + H1 + 2.2, null, col(0xdce8f0, 1.3));
  B(A, 'em').wall(x0, z0 + 0.8, x0, z0 + 2.4, Y + H1 + 0.8, Y + H1 + 2.2, null, col(0xdce8f0, 1.2));
  // floor band, roof slab, parapet
  B(A, 'metal').box(x0 - 0.15, Y + H1, z0 - 0.15, x1 + 0.15, Y + H1 + 0.18, z1 + 0.15, trim);
  B(A, 'metal').box(x0 - 0.35, Y + H, z0 - 0.35, x1 + 0.35, Y + H + 0.35, z1 + 0.35, roofC);
  // signs 交番 KOBAN on the west and south
  B(A, 'atlasEm').wall(x0 - 0.06, z0 + 0.6, x0 - 0.06, z1 - 0.6, Y + 2.75, Y + 3.3, AT.koban, col(0xffffff, 1.6));
  B(A, 'atlasEm').wall(x0 + 0.6, z1 + 0.06, x1 - 0.6, z1 + 0.06, Y + 2.75, Y + 3.3, AT.koban, col(0xffffff, 1.6));
  // red lamp on a bracket at the south-west corner
  B(A, 'metal').box(x0 - 0.7, Y + 3.85, z1 + 0.0, x0 + 0.1, Y + 3.95, z1 + 0.08, trim);
  B(A, 'em').geo(place2(new THREE.SphereGeometry(0.27, 16, 12), x0 - 0.6, Y + 3.65, z1 + 0.3), col(0xff1808, 5), 1);
  B(A, 'metal').geo(place2(new THREE.CylinderGeometry(0.18, 0.26, 0.12, 8), x0 - 0.6, Y + 3.95, z1 + 0.3), trim, 1);
  glowV(A, x0 - 0.62, Y + 3.65, z1 + 0.62, 2.4, -0.7, 0.7, col(0xff2010, 0.75));
  glowH(A, x0 - 1.5, Y + 0.035, z1 + 1.0, 5.5, col(0xff3020, 0.3));
  glowH(A, x0 - 1.2, Y + 0.035, (dz0 + dz1) / 2, 5, col(0xf0f4ff, 0.35));
  // white wash from the door light and the lamp so the box reads from across the avenue; a lit band under the roof
  glowV(A, x0 - 0.05, Y + 1.8, (z0 + dz0) / 2, 3.2, -1, 0, col(0xfff2e4, 0.2));
  glowV(A, (x0 + x1) / 2, Y + 1.9, z1 + 0.05, 4.0, 0, 1, col(0xfff2e4, 0.22));
  B(A, 'em').box(x0 - 0.2, Y + H - 0.12, z1 + 0.16, x1 + 0.2, Y + H, z1 + 0.22, col(0xeaf2ff, 2.2));
  B(A, 'em').box(x0 - 0.22, Y + H - 0.12, z0 - 0.2, x0 - 0.16, Y + H, z1 + 0.2, col(0xeaf2ff, 2.2));
  // standing guard board + bicycle rack
  B(A, 'metal').box(x0 - 0.9, Y, dz1 + 0.3, x0 - 0.5, Y + 1.2, dz1 + 0.34, col(0x2a2a2a));
  for (let k = 0; k < 2; k++) B(A, 'metal').box(x1 - 0.9 - k * 0.9, Y, z0 - 0.1 - 0.05, x1 - 0.85 - k * 0.9, Y + 0.95, z0 - 0.1 + 1.6, col(0xdddddd));
  addBox(rc.x0 + 0.3, rc.z0 + 0.3, rc.x1 - 0.3, rc.z1 - 0.2, H, 'koban');
}

// ───────────────────────── hospital frontage ─────────────────────────
/** The hospital itself is an ordinary block building (buildings.js); this marks it from the street: a lit pylon with the
 *  name, an emergency-entrance light box and a white pool on the pavement beside the respawn point. */
function buildHospital(p) {
  const A = 'misc', Y = CURB, zb = p.z + 1.05; // just in front of the building line, back edge of the pavement
  const px = p.x - 6.5;
  // pylon: dark plinth, steel body, name faces both ways along the avenue, lit cap with the H mark
  B(A, 'stone').box(px - 0.7, Y, zb - 0.45, px + 0.7, Y + 0.35, zb + 0.15, col(0x5a5856), { s: 1.5 });
  B(A, 'metal').box(px - 0.55, Y + 0.35, zb - 0.3, px + 0.55, Y + 6.6, zb, col(0xd8dcde));
  B(A, 'atlasEm').wall(px + 0.56, zb - 0.02, px + 0.56, zb - 0.28, Y + 1.2, Y + 6.4, AT.hosV, col(0xffffff, 1.5)); // faces +x
  B(A, 'atlasEm').wall(px - 0.56, zb - 0.28, px - 0.56, zb - 0.02, Y + 1.2, Y + 6.4, AT.hosV, col(0xffffff, 1.5)); // faces -x
  B(A, 'atlasEm').wall(px - 0.5, zb - 0.31, px + 0.5, zb - 0.31, Y + 4.3, Y + 6.4, [AT.hosV[0], AT.hosV[3] - (AT.hosV[3] - AT.hosV[1]) * 0.25, AT.hosV[2], AT.hosV[3]], col(0xffffff, 1.4)); // faces -z (street)
  B(A, 'em').box(px - 0.6, Y + 6.6, zb - 0.35, px + 0.6, Y + 6.75, zb + 0.05, col(0x9fe0ff, 2.4));
  addBox(px - 0.7, zb - 0.45, px + 0.7, zb + 0.15, 6.6, 'hospital-sign');
  glowV(A, px, Y + 3.8, zb - 0.45, 3.4, 0, -1, col(0xcfefff, 0.22));
  // emergency light box on two posts, facing the avenue, and the name band over it
  const ex = p.x + 6.5;
  for (const sx of [-1.1, 1.1]) B(A, 'metal').box(ex + sx - 0.05, Y, zb - 0.25, ex + sx + 0.05, Y + 3.3, zb - 0.15, col(0x3a3e44));
  B(A, 'metal').box(ex - 1.25, Y + 1.9, zb - 0.32, ex + 1.25, Y + 3.4, zb - 0.1, col(0x2a2c30));
  B(A, 'atlasEm').wall(ex + 0.68, zb - 0.33, ex - 0.68, zb - 0.33, Y + 2.0, Y + 3.36, AT.er, col(0xffffff, 1.7));
  for (const sx of [-1, 1]) { const a = ex + Math.max(sx * 1.2, sx * 0.76), b = ex + Math.min(sx * 1.2, sx * 0.76); B(A, 'em').wall(a, zb - 0.33, b, zb - 0.33, Y + 2.0, Y + 3.36, null, col(0xff2a20, 2.4)); } // red side lights
  addBox(ex - 1.25, zb - 0.32, ex + 1.25, zb - 0.1, 3.4, 'er-sign');
  glowV(A, ex, Y + 2.7, zb - 0.6, 3.6, 0, -1, col(0xff3020, 0.28));
  glowH(A, ex, Y + 0.03, zb - 1.6, 5, col(0xff4030, 0.22));
  // a low lit name band on the kerb line between them (a planter wall with the name), white pool on the pavement
  B(A, 'stone').box(p.x - 3.2, Y, zb - 0.4, p.x + 3.2, Y + 0.75, zb - 0.05, col(0x6a6866), { s: 1.5 });
  B(A, 'atlasEm').wall(p.x + 2.7, zb - 0.41, p.x - 2.7, zb - 0.41, Y + 0.12, Y + 0.7, AT.hosH, col(0xffffff, 1.3));
  B(A, 'leaf').box(p.x - 3.1, Y + 0.75, zb - 0.38, p.x + 3.1, Y + 1.05, zb - 0.07, col(0x2f5a30));
  addBox(p.x - 3.2, zb - 0.4, p.x + 3.2, zb - 0.05, 0.75, 'hospital-planter');
  glowH(A, p.x, Y + 0.03, zb - 1.5, 9, col(0xdfefff, 0.3));
}

// ───────────────────────── body shop ─────────────────────────
function buildGarage(r, rc) {
  const A = 'misc', x0 = rc.x0, x1 = rc.x1, z0 = rc.z0, z1 = rc.z1, Y = CURB, H = 5.0, T = 0.25;
  const wallC = col(0xa8a49a), trim = col(0x2e3238);
  B(A, 'groundP').hrect(x0, z0, x1, z1, Y + 0.012, col(0x6a7074), 1.0);
  // walls N, S, E (open to the west)
  B(A, 'conc').box(x0, Y, z0, x1, Y + H, z0 + T, wallC, { s: 4 });
  B(A, 'conc').box(x0, Y, z1 - T, x1, Y + H, z1, wallC, { s: 4 });
  B(A, 'conc').box(x1 - T, Y, z0, x1, Y + H, z1, wallC, { s: 4 });
  B(A, 'conc').box(x0, Y + H, z0, x1, Y + H + 0.3, z1, col(0x7a7670), { s: 4, bottom: true });
  // fascia with the sign over the opening, shutter drum, guide rails
  B(A, 'conc').box(x0 - 0.2, Y + 4.1, z0, x0 + 0.3, Y + H + 0.3, z1, col(0xe8e4dc), { s: 4 });
  B(A, 'atlasEm').wall(x0 - 0.22, z0 + 0.6, x0 - 0.22, z1 - 0.6, Y + 4.18, Y + 5.2, AT.garage, col(0xffffff, 1.5));
  B(A, 'metal').geo(place2(new THREE.CylinderGeometry(0.28, 0.28, z1 - z0 - 0.5, 14).rotateX(Math.PI / 2), x0 + 0.55, Y + 3.82, (z0 + z1) / 2), col(0x8a8e92), 1);
  B(A, 'metal').box(x0 + 0.3, Y + 3.62, z0 + 0.3, x0 + 0.42, Y + 3.7, z1 - 0.3, col(0x9a9ea2)); // shutter bottom bar
  for (const zz of [z0 + T + 0.05, z1 - T - 0.15]) B(A, 'metal').box(x0 + 0.2, Y, zz, x0 + 0.35, Y + 4.1, zz + 0.1, trim);
  // interior: tube lights, pegboard, lift, tyres, bench, drums
  for (const zz of [z0 + 3, (z0 + z1) / 2, z1 - 3]) B(A, 'em').box(x0 + 1.5, Y + H - 0.1, zz - 0.06, x1 - 1.0, Y + H - 0.02, zz + 0.06, col(0xf0f6ff, 3.6), { bottom: true });
  B(A, 'atlasPr').wall(x1 - T - 0.02, z0 + 1.0, x1 - T - 0.02, z1 - 1.0, Y + 0.9, Y + 3.2, AT.peg, col(0xffffff, 1.1));
  B(A, 'atlasEm').wall(x0 + 3.5, z0 + T + 0.02, x0 + 7.5, z0 + T + 0.02, Y + 1.2, Y + 3.0, AT.ads, col(0xffffff, 0.6));
  for (const lz of [z0 + 2.6, z1 - 2.6]) { B(A, 'metal').box(x0 + 6.4, Y, lz - 0.25, x0 + 6.9, Y + 3.6, lz + 0.25, col(0x2a5ab0)); B(A, 'metal').box(x0 + 5.0, Y + 0.25, lz - 0.08, x0 + 8.3, Y + 0.35, lz + 0.08, col(0x3a3e44)); }
  B(A, 'wood').box(x1 - 1.2, Y, z0 + 1.2, x1 - T, Y + 0.95, z0 + 4.5, col(0x5a4030));
  B(A, 'metal').box(x1 - 1.2, Y + 0.95, z0 + 1.2, x1 - T, Y + 1.0, z0 + 4.5, col(0x8a8e92));
  for (let k = 0; k < 5; k++) { const g = new THREE.TorusGeometry(0.3, 0.13, 8, 16); g.rotateX(Math.PI / 2); g.translate(x1 - 0.8, Y + 0.13 + k * 0.26, z1 - 1.0); B(A, 'metal').geo(g, col(0x141414), 1); }
  for (let k = 0; k < 2; k++) { const g = new THREE.CylinderGeometry(0.3, 0.3, 0.9, 14); g.translate(x1 - 0.8 - k * 0.7, Y + 0.45, z1 - 2.2); B(A, 'metal').geo(g, k ? col(0x2050a0) : col(0xb02020), 1); }
  B(A, 'metal').box(x0 + 2.0, Y, z1 - T - 0.7, x0 + 2.8, Y + 1.2, z1 - T - 0.1, col(0xc83020)); // compressor
  glowH(A, (x0 + x1) / 2, Y + 0.03, (z0 + z1) / 2, 12, col(0xe8f0ff, 0.4));
  glowH(A, x0 - 2.5, Y + 0.03, (z0 + z1) / 2, 8, col(0xe8f0ff, 0.28));
  addBox(x0, z0, x1, z0 + T, H, 'garage-wall');
  addBox(x0, z1 - T, x1, z1, H, 'garage-wall');
  addBox(x1 - T, z0, x1, z1, H, 'garage-wall');
  addBox(x1 - 1.2, z0 + 1.2, x1 - T, z0 + 4.5, 1.0, 'garage-bench');
  addCircle(x1 - 0.8, z1 - 1.0, 0.45, 1.4, 'tyres');
  for (const lz of [z0 + 2.6, z1 - 2.6]) addBox(x0 + 6.4, lz - 0.25, x0 + 6.9, lz + 0.25, 3.6, 'lift');
}

// ───────────────────────── v2: expressway viaduct, waterfront, outer city ─────────────────────────
/** The elevated expressway above the canal (scenery: nobody drives on it). zc = centre line, y = road surface. */
export const XWAY = { zc: 285, y: 11, z0: 275.4, z1: 294.6, x: 900 };
const XAW = 1024, XAH = 512;
const XR = (x, y, w, h) => [x / XAW, 1 - (y + h) / XAH, (x + w) / XAW, 1 - y / XAH];
const XAT = { sign: k => XR((k % 2) * 512, Math.floor(k / 2) * 192, 512, 192), co: k => XR(k * 341, 384, 341, 128) };
function makeXwayTex() {
  return canvasTex(XAW, XAH, (c) => {
    c.fillStyle = '#101010'; c.fillRect(0, 0, XAW, XAH);
    const green = (x, y, f) => { c.fillStyle = '#16603d'; c.fillRect(x + 3, y + 3, 506, 186); c.strokeStyle = '#eef3ee'; c.lineWidth = 5; c.strokeRect(x + 11, y + 11, 490, 170); f(x, y); };
    const arrow = (x, y, a, s) => { c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = '#eef3ee'; c.fillRect(-s * 0.12, -s * 0.1, s * 0.24, s * 0.6); c.beginPath(); c.moveTo(-s * 0.32, -s * 0.05); c.lineTo(0, -s * 0.45); c.lineTo(s * 0.32, -s * 0.05); c.fill(); c.restore(); };
    // 0: route shield + destinations
    green(0, 0, (x, y) => {
      c.fillStyle = '#eef3ee'; c.beginPath(); c.arc(x + 66, y + 96, 40, 0, TAU); c.fill();
      text(c, 'Y3', x + 66, y + 98, 'bold 38px Arial,sans-serif', '#16603d', 'center');
      text(c, '星凪', x + 128, y + 62, `bold 50px ${JP_FONT}`, '#fff'); text(c, 'Hoshinagi', x + 130, y + 104, 'bold 22px Arial,sans-serif', '#fff');
      text(c, '3 km', x + 486, y + 64, 'bold 36px Arial,sans-serif', '#fff', 'right');
      text(c, '鷺ノ浜', x + 128, y + 146, `bold 34px ${JP_FONT}`, '#fff'); text(c, 'Saginohama', x + 262, y + 150, 'bold 20px Arial,sans-serif', '#fff');
      text(c, '7 km', x + 486, y + 148, 'bold 30px Arial,sans-serif', '#fff', 'right');
    });
    // 1: exit sign with the yellow EXIT tab
    green(512, 0, (x, y) => {
      c.fillStyle = '#f0c020'; c.fillRect(x + 22, y + 22, 128, 64); text(c, '出口', x + 86, y + 46, `bold 34px ${JP_FONT}`, '#111', 'center'); text(c, 'EXIT', x + 86, y + 76, 'bold 16px Arial,sans-serif', '#111', 'center');
      text(c, '灯港', x + 176, y + 74, `bold 58px ${JP_FONT}`, '#fff'); text(c, 'Akari Port', x + 180, y + 124, 'bold 26px Arial,sans-serif', '#fff');
      text(c, '1/2 km', x + 486, y + 150, 'bold 32px Arial,sans-serif', '#fff', 'right'); arrow(x + 440, y + 80, 0.6, 90);
    });
    // 2: lane arrows
    green(0, 192, (x, y) => {
      arrow(x + 90, y + 120, 0, 110); arrow(x + 300, y + 120, 0.7, 110);
      text(c, '湾岸方面', x + 26, y + 40, `bold 30px ${JP_FONT}`, '#fff'); text(c, 'Bayside', x + 160, y + 42, 'bold 20px Arial,sans-serif', '#fff');
      text(c, '月見台', x + 330, y + 40, `bold 30px ${JP_FONT}`, '#fff'); text(c, 'Tsukimidai', x + 360, y + 172, 'bold 20px Arial,sans-serif', '#fff');
    });
    // 3: electronic message board (amber LED on black) + speed limit
    { const x = 512, y = 192; c.fillStyle = '#050505'; c.fillRect(x + 3, y + 3, 506, 186); c.strokeStyle = '#3a3a3a'; c.lineWidth = 6; c.strokeRect(x + 6, y + 6, 500, 180);
      text(c, 'この先 渋滞 2km', x + 190, y + 70, `bold 40px ${JP_FONT}`, '#ffa020', 'center'); text(c, 'CONGESTION 2 km', x + 190, y + 128, 'bold 26px "Courier New",monospace', '#ffa020', 'center');
      c.fillStyle = '#fff'; c.beginPath(); c.arc(x + 430, y + 96, 58, 0, TAU); c.fill(); c.strokeStyle = '#d0201a'; c.lineWidth = 13; c.beginPath(); c.arc(x + 430, y + 96, 51, 0, TAU); c.stroke();
      text(c, '80', x + 430, y + 100, 'bold 52px Arial,sans-serif', '#1a3a8a', 'center'); }
    // 4–6: warehouse company boards
    const co = [['夜鷺ロジ', 'YOSAGI LOGI', '#1d4f9c'], ['第七倉庫', 'WAREHOUSE No.7', '#b02a22'], ['月波冷蔵', 'TSUKINAMI COLD STORE', '#127a6e']];
    co.forEach(([jp, en, cl], i) => { const x = i * 341, y = 384; c.fillStyle = '#eceae2'; c.fillRect(x + 4, y + 6, 333, 116); c.fillStyle = cl; c.fillRect(x + 4, y + 96, 333, 26);
      text(c, jp, x + 170, y + 52, `bold 52px ${JP_FONT}`, cl, 'center'); text(c, en, x + 170, y + 110, 'bold 17px Arial,sans-serif', '#fff', 'center'); });
  }, { aniso: 8 });
}

let flowMat = null, flowPtsMat = null, dotsMat = null, wheelLightMat = null, gondolaMat = null;
const FLOW_L = XWAY.x * 2, FLOW_T = 300; // loop length (m) and the time after which every lane repeats (1800/24, 1800/30 s)
const FOG_GLSL = 'float fogF = 1.0 - exp(-pow(vD * uFogD, 2.0));';
function buildExpressway(r) {
  const A = 'far', Y = XWAY.y, z0 = XWAY.z0, z1 = XWAY.z1, zc = XWAY.zc, X = XWAY.x;
  const cC = col(0xa29e96), cCd = col(0x7c7973), cF = col(0xc6c2b8), cM = col(0x555b61), cW = col(0x8a949a);
  // deck slab, light fascia bands with a drip edge, box girder underneath, asphalt + markings on top
  B(A, 'conc').box(-X, Y - 0.85, z0, X, Y, z1, cC, { s: 4, bottom: true });
  for (const [za, zb] of [[z0 - 0.06, z0 + 0.3], [z1 - 0.3, z1 + 0.06]]) B(A, 'conc').box(-X, Y - 1.05, za, X, Y - 0.15, zb, cF, { s: 4, bottom: true });
  B(A, 'conc').box(-X, Y - 2.5, z0 + 3.2, X, Y - 0.85, z1 - 3.2, cCd, { s: 4, bottom: true, top: false });
  B(A, 'conc').hrect(-X, z0 + 0.5, X, z1 - 0.5, Y + 0.006, col(0x3c3d40), 6);
  const cL = col(0xe2ded2);
  for (const [za, zb] of [[z0 + 0.75, z0 + 0.9], [zc - 0.9, zc - 0.75], [zc + 0.75, zc + 0.9], [z1 - 0.9, z1 - 0.75]]) B(A, 'conc').hrect(-X, za, X, zb, Y + 0.012, cL, 4);
  for (const lz of [(z0 + zc) / 2, (zc + z1) / 2]) for (let x = -X; x < X; x += 20) B(A, 'conc').hrect(x, lz - 0.08, x + 8, lz + 0.08, Y + 0.012, cL, 4);
  // median barrier
  B(A, 'conc').box(-X, Y, zc - 0.3, X, Y + 0.9, zc + 0.3, cF, { s: 4 });
  // outer parapets, emergency bays, sound walls along the city stretch
  const BAYS = [{ x0: -250, x1: -205, side: 1 }, { x0: 135, x1: 180, side: -1 }, { x0: 520, x1: 565, side: 1 }];
  for (const side of [-1, 1]) {
    const ze = side < 0 ? z0 : z1, pieces = []; let xs = -X;
    for (const b of BAYS.filter(b => b.side === side)) { pieces.push([xs, b.x0, 0]); pieces.push([b.x0, b.x1, 3.2]); xs = b.x1; }
    pieces.push([xs, X, 0]);
    for (const [xa, xb, o] of pieces) {
      const zo = ze + side * o, zi = zo - side * 0.45;
      B(A, 'conc').box(xa, Y, zi, xb, Y + 1.1, zo, cF, { s: 4 });
      if (o) {
        B(A, 'conc').box(xa, Y - 0.85, ze, xb, Y, zo, cC, { s: 4, bottom: true });
        B(A, 'conc').box(xa, Y - 1.05, zo - side * 0.3, xb, Y - 0.15, zo + side * 0.06, cF, { s: 4, bottom: true });
        for (const ex of [xa, xb]) B(A, 'conc').box(ex - 0.22, Y, ze, ex + 0.22, Y + 1.1, zo, cF, { s: 4 });
        B(A, 'conc').hrect(xa + 3, Math.min(ze, zo) + 0.6, xb - 3, Math.max(ze, zo) - 0.6, Y + 0.01, col(0x5a5c60), 4);
        // SOS phone box with a green lamp
        const px = (xa + xb) / 2, pz = zo - side * 0.95;
        B(A, 'metal').cbox(px, Y, pz, 0.9, 1.9, 0.6, col(0xd8d4c8));
        B(A, 'em').cbox(px, Y + 1.92, pz, 0.32, 0.22, 0.32, col(0x30ff90, 3.5));
        glowV(A, px, Y + 2.0, pz + side * 0.4, 1.6, 0, side, col(0x40ff90, 0.5));
      }
      const wa = Math.max(xa, -340), wb = Math.min(xb, 340);
      if (wb > wa) {
        B(A, 'metal').box(wa, Y + 1.1, zo - side * 0.32, wb, Y + 3.3, zo - side * 0.2, cW);
        B(A, 'metal').box(wa, Y + 3.3, zo - side * 0.38, wb, Y + 3.42, zo - side * 0.14, cM);
        for (let x = Math.ceil(wa / 4) * 4; x <= wb; x += 4) B(A, 'metal').box(x - 0.09, Y + 1.1, zo - side * 0.44, x + 0.09, Y + 3.42, zo - side * 0.1, cM, { top: false });
      }
    }
  }
  // piers standing in the water: column, waterline band, hammerhead crosshead
  for (let x = -X + 20; x < X; x += 40) {
    if (Math.abs(Math.abs(x) - 400) < 12) continue; // the low road bridges
    B(A, 'conc').box(x - 1.3, -3, zc - 1.6, x + 1.3, Y - 3.2, zc + 1.6, cC, { s: 4 });
    B(A, 'conc').box(x - 1.45, -1.3, zc - 1.75, x + 1.45, -0.75, zc + 1.75, col(0x45433f), { s: 4 });
    B(A, 'conc').box(x - 1.2, Y - 4.4, zc - 5, x + 1.2, Y - 3.2, zc + 5, cC, { s: 4, bottom: true });
    B(A, 'conc').box(x - 1.2, Y - 3.2, z0 + 1.4, x + 1.2, Y - 2.5, z1 - 1.4, cC, { s: 4, bottom: true });
    // a lamp under the crosshead on each side: lights the column and throws a pool onto the water
    for (const s of [-1, 1]) {
      B(A, 'em').box(x - 0.3, Y - 3.45, zc + s * 2.6 - 0.2, x + 0.3, Y - 3.2, zc + s * 2.6 + 0.2, col(0xffe6c0, 3.2), { bottom: true });
      glowV(A, x, Y - 4.6, zc + s * 1.62, 4.2, 0, s, col(0xffc890, 0.32));
      glowH(A, x, -1.0, zc + s * 3.5, 9, col(0xffb070, 0.3));
    }
  }
  // sodium lamps on the median: pole, twin arms, heads, light on the road and halos seen from both banks
  for (let x = -X + 16; x < X; x += 32) {
    B(A, 'metal').box(x - 0.12, Y + 0.9, zc - 0.12, x + 0.12, Y + 10.1, zc + 0.12, cM);
    for (const s of [-1, 1]) {
      B(A, 'metal').seg([x, Y + 9.8, zc], [x, Y + 10.25, zc + s * 3.3], 0.14, cM);
      B(A, 'em').box(x - 0.34, Y + 10.0, Math.min(zc + s * 3.0, zc + s * 3.9), x + 0.34, Y + 10.2, Math.max(zc + s * 3.0, zc + s * 3.9), col(0xffa040, 4.2), { bottom: true });
      glowH(A, x, Y + 0.03, zc + s * 4.6, 14, col(0xff9a40, 0.38));
      glowV(A, x, Y + 10.0, zc + s * 3.5 + s * 0.5, 2.6, 0, s, col(0xffa050, 0.55));
      // sodium spill on the outer sound wall / parapet and the fascia, seen from both banks
      const ze = s < 0 ? z0 - 0.08 : z1 + 0.08;
      glowV(A, x, Y + 0.6, ze, 6.4, 0, s, col(0xff9a48, 0.22));
    }
  }
  // overhead gantry signs (dir -1: eastbound carriageway on the north half, sign faces west)
  const GANT = [[-620, 1, 0], [-300, -1, 0], [-140, 1, 2], [60, -1, 3], [300, 1, 3], [480, -1, 1], [700, -1, 2]];
  for (const [gx, dir, k] of GANT) {
    const zo = dir < 0 ? z0 + 0.25 : z1 - 0.25, zm = dir < 0 ? (z0 + zc) / 2 : (zc + z1) / 2, zmed = zc - dir * 0.75;
    for (const pz of [zo, zmed]) B(A, 'metal').box(gx - 0.2, Y + (pz === zmed ? 0.9 : 1.1), pz - 0.2, gx + 0.2, Y + 8.4, pz + 0.2, col(0x6a7076));
    for (const yy of [Y + 5.2, Y + 7.9]) B(A, 'metal').box(gx - 0.1, yy, Math.min(zo, zmed), gx + 0.3, yy + 0.25, Math.max(zo, zmed), col(0x6a7076));
    B(A, 'metal').box(gx + (dir < 0 ? 0.05 : -0.35), Y + 4.9, zm - 4.05, gx + (dir < 0 ? 0.35 : -0.05), Y + 8.05, zm + 4.05, col(0x4a5056));
    const fx = gx - dir * 0.01;
    if (dir < 0) B(A, 'xsign').wall(fx, zm - 4, fx, zm + 4, Y + 5.0, Y + 8.0, XAT.sign(k), col(0xffffff, 0.95));
    else B(A, 'xsign').wall(fx, zm + 4, fx, zm - 4, Y + 5.0, Y + 8.0, XAT.sign(k), col(0xffffff, 0.95));
    for (const oz of [-2.6, 0, 2.6]) B(A, 'em').box(gx + dir * 0.6 - 0.12, Y + 4.7, zm + oz - 0.2, gx + dir * 0.6 + 0.12, Y + 4.82, zm + oz + 0.2, col(0xf0f4ff, 2.4), { bottom: true });
  }
}

/** Traffic on the viaduct: shader-moved bodies (one mesh) + head / tail lights as points (one mesh). */
function buildXTraffic(r) {
  const Y = XWAY.y, low = G.quality.level === 'low';
  const lanes = [{ z: 278.1, v: 24 }, { z: 281.9, v: 30 }, { z: 288.1, v: -30 }, { z: 291.9, v: -24 }];
  const P = [], N = [], C = [], F = [], LP = [], LC = [], LF = [];
  const face = (a, b, c2, d, n, cl, fl) => { for (const p of [a, b, c2, a, c2, d]) { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); C.push(cl.r, cl.g, cl.b); F.push(fl[0], fl[1]); } };
  const box = (x0, y0, za, x1, y1, zb, cl, fl) => {
    face([x0, y1, zb], [x1, y1, zb], [x1, y1, za], [x0, y1, za], [0, 1, 0], cl, fl);
    face([x0, y0, zb], [x1, y0, zb], [x1, y1, zb], [x0, y1, zb], [0, 0, 1], cl, fl);
    face([x1, y0, za], [x0, y0, za], [x0, y1, za], [x1, y1, za], [0, 0, -1], cl, fl);
    face([x1, y0, zb], [x1, y0, za], [x1, y1, za], [x1, y1, zb], [1, 0, 0], cl, fl);
    face([x0, y0, za], [x0, y0, zb], [x0, y1, zb], [x0, y1, za], [-1, 0, 0], cl, fl);
  };
  const BODY = [0x1a1c20, 0xd8d8d4, 0x8a8e94, 0x2a3550, 0x6a1a1a, 0xc8c4b8, 0x30343a, 0xe8e6e0];
  for (const ln of lanes) {
    const dir = Math.sign(ln.v);
    let s = r() * 30;
    while (s < FLOW_L - 14) {
      const truck = r() < (ln.v * dir < 27 ? 0.3 : 0.08), len = truck ? 9 + r() * 3 : 4.2 + r() * 0.6, hl = len / 2, fl = [s, ln.v];
      const z = ln.z, w = truck ? 1.25 : 0.86;
      if (truck) {
        const cab = col(pick(r, [0xe8e6e0, 0x2a4a8a, 0x3a7a4a, 0xc8c4b8]));
        box(-hl, Y + 0.45, z - w, hl - 2.2, Y + 3.5, z + w, col(pick(r, [0xc8c8c4, 0xa8acb0, 0xd8d0c0, 0x7a8288])), fl); // box body (rear in local −x)
        box(hl - 2.1, Y + 0.45, z - w, hl, Y + 2.7, z + w, cab, fl);
        for (const zz of [z - w + 0.1, z + w - 0.1]) for (const xx of [-hl + 0.1, hl - 2.3]) { LP.push(dir * xx, Y + 3.52, zz); LC.push(1.0, 0.55, 0.08); LF.push(s, ln.v); }
      } else {
        const bc = col(pick(r, BODY));
        box(-hl, Y + 0.3, z - w, hl, Y + 0.95, z + w, bc, fl);
        box(-hl + 0.9, Y + 0.95, z - w + 0.1, hl - 1.2, Y + 1.42, z + w - 0.1, bc.clone().multiplyScalar(0.6), fl);
      }
      for (const zz of [z - w + 0.2, z + w - 0.2]) {
        LP.push(dir * (hl + 0.05), Y + 0.7, zz); LC.push(1.6, 1.55, 1.4); LF.push(s, ln.v);
        LP.push(-dir * (hl + 0.05), Y + 0.8, zz); LC.push(1.3, 0.06, 0.02); LF.push(s, ln.v);
      }
      s += len + (low ? 40 : 18) + r() * (low ? 60 : 40);
    }
  }
  // the bodies were built facing +x; flip westbound ones about their own centre (x → −x) so their lights lead
  for (let i = 0; i < P.length; i += 3) if (F[(i / 3) * 2 + 1] < 0) { P[i] = -P[i]; N[i] = -N[i]; }
  // flipping x mirrors the winding: swap two vertices of each westbound triangle
  for (let t = 0; t < P.length / 9; t++) {
    if (F[t * 6 + 1] >= 0) continue;
    const a = t * 9 + 3, b = t * 9 + 6; for (let k = 0; k < 3; k++) { const tmp = P[a + k]; P[a + k] = P[b + k]; P[b + k] = tmp; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('aFlow', new THREE.Float32BufferAttribute(F, 2));
  const U = { uTime: { value: 0 }, uL: { value: FLOW_L }, uFog: { value: new THREE.Color() }, uFogD: { value: 0.003 }, uAmb: { value: 0.05 }, uDay: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uNight: { value: 1 }, uPx: { value: 1 } };
  const FLOW_VS = 'attribute vec2 aFlow; uniform float uTime, uL;\n vec3 flowPos(vec3 p){ p.x += mod(aFlow.x + uTime * aFlow.y, uL) - uL * 0.5; return p; }\n';
  flowMat = new THREE.ShaderMaterial({ uniforms: U, fog: false,
    vertexShader: FLOW_VS + `attribute vec3 aCol; varying vec3 vCol; varying vec3 vN; varying float vD;
      void main(){ vec4 wp = modelMatrix * vec4(flowPos(position), 1.0); vD = distance(wp.xyz, cameraPosition); vN = normal; vCol = aCol; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform vec3 uFog; uniform vec3 uSun; uniform float uFogD, uAmb, uDay; varying vec3 vCol; varying vec3 vN; varying float vD;
      void main(){ float l = uAmb * (0.55 + 0.45 * max(vN.y, 0.0)) + uDay * 0.75 * max(dot(vN, uSun), 0.0);
        vec3 c = vCol * l + vCol * (1.0 - uDay) * vec3(0.16, 0.1, 0.05) * (0.4 + 0.6 * max(vN.y, 0.0)); // sodium spill from the lamps
        ${FOG_GLSL} gl_FragColor = vec4(mix(c, uFog, fogF), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const m = new THREE.Mesh(g, flowMat); m.name = 'lm.xwayTraffic'; m.frustumCulled = false; m.matrixAutoUpdate = false; m.userData.noMirror = true;
  G.scene.add(m); meshes.push(m);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(LP, 3)); pg.setAttribute('aCol', new THREE.Float32BufferAttribute(LC, 3)); pg.setAttribute('aFlow', new THREE.Float32BufferAttribute(LF, 2));
  flowPtsMat = new THREE.ShaderMaterial({ uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: FLOW_VS + `attribute vec3 aCol; uniform float uPx, uFogD, uNight; varying vec3 vC;
      void main(){ vec4 mv = modelViewMatrix * vec4(flowPos(position), 1.0); gl_Position = projectionMatrix * mv; float d = -mv.z;
        gl_PointSize = clamp(uPx * 380.0 / d, 1.6, 6.5); vC = aCol * exp(-pow(d * uFogD, 2.0)) * (0.08 + 0.92 * uNight) * 2.2; }`,
    fragmentShader: `varying vec3 vC; void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.05, length(c)); gl_FragColor = vec4(vC * a, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }` });
  const pts = new THREE.Points(pg, flowPtsMat); pts.name = 'lm.xwayLights'; pts.frustumCulled = false; pts.renderOrder = 6; pts.userData.noMirror = true;
  pts.layers.set(LAYER.FX);
  G.scene.add(pts); meshes.push(pts);
}

/** Far bank: wheel plaza, warehouses, quay cranes, container yard. */
function buildWaterfront(r) {
  const A = 'far', zq = PERIM.waterZ1, low = G.quality.level === 'low';
  // ── wheel plaza: paving, trees, lamps, the boarding hall
  B('park', 'groundP').hrect(WH.x - 52, zq + 4, WH.x + 52, zq + 118, CURB + 0.02, col(0xa8a49c), 1.6);
  for (let i = 0; i < 10; i++) { const x = WH.x - 46 + i * 10.2; if (Math.abs(x - WH.x) < 18) continue; tree('bank', r, x, zq + 9, 5.5 + r() * 2, 2.2 + r() * 0.6, { blobs: 2 }); }
  for (let x = WH.x - 44; x <= WH.x + 44; x += 22) for (const z of [zq + 30, zq + 60]) {
    B(A, 'metal').box(x - 0.08, CURB, z - 0.08, x + 0.08, CURB + 4.5, z + 0.08, col(0x2a2e33));
    B(A, 'em').cbox(x, CURB + 4.5, z, 0.5, 0.3, 0.5, col(0xfff0d8, 3.4));
    glowH(A, x, CURB + 0.05, z, 10, col(0xffd8a0, 0.4));
  }
  const hz = WH.z - 20;
  B(A, 'conc').box(WH.x - 9, CURB, hz - 4, WH.x + 9, CURB + 4.2, hz + 4, col(0xd8d6d0), { s: 3 });
  B(A, 'em').box(WH.x - 9.05, CURB + 0.4, hz - 4.05, WH.x + 9.05, CURB + 2.8, hz - 3.98, col(0xffe6c0, 1.6));
  B(A, 'em').box(WH.x - 9.2, CURB + 4.2, hz - 4.2, WH.x + 9.2, CURB + 4.5, hz + 4.2, col(0xff70c0, 2.6));
  // the wheel's A-frame legs (static) — the wheel itself turns (buildWheel)
  const cS = col(0xd4d8dc);
  for (const sz of [-1, 1]) for (const sx of [-1, 1]) B(A, 'metal').seg([WH.x + sx * 17, CURB, WH.z + sz * 7], [WH.x, WH.y, WH.z + sz * 2.9], 1.1, cS);
  for (const sz of [-1, 1]) B(A, 'metal').seg([WH.x - 9, WH.y * 0.48, WH.z + sz * 5], [WH.x + 9, WH.y * 0.48, WH.z + sz * 5], 0.6, cS);
  B(A, 'metal').box(WH.x - 1.2, WH.y - 1.2, WH.z - 3.2, WH.x + 1.2, WH.y + 1.2, WH.z + 3.2, col(0x8a9096));
  // ── port: quay apron, warehouses, quay cranes, container yard, gantry cranes
  const P0 = PORT.x0 + 4, P1 = PORT.x1 - 4;
  B('park', 'groundP').hrect(PORT.x0, zq + 4, PORT.x1, zq + 120, CURB + 0.02, col(0x7c7a76), 2.2);
  for (let x = P0; x < P1; x += 8) B('park', 'groundP').hrect(x, zq + 12.9, x + 4, zq + 13.1, CURB + 0.03, col(0xd8c040), 1); // crane rail line
  for (let x = P0; x < P1; x += 8) B('park', 'groundP').hrect(x, zq + 27.9, x + 4, zq + 28.1, CURB + 0.03, col(0xd8c040), 1);
  // warehouses (z 336…362), fronts to the water
  { let x = P0, k = 0;
    while (x < P1 - 20) {
      const wd = Math.min(P1 - x, 40 + r() * 22), h = 10 + r() * 3.5, wz0 = zq + 26, wz1 = wz0 + 26;
      const cl = col(pick(r, [0x9aa4ac, 0xbab4a4, 0x8c98a0, 0xc4c0b4]), 0.88 + r() * 0.2), top = CURB + h, zm = (wz0 + wz1) / 2, rh = 2.4, rc = col(0x56606a);
      B(A, 'conc').box(x, CURB, wz0, x + wd, top, wz1, cl, { s: 3, top: false });
      B(A, 'metal').quad([x + wd, top, wz0 - 0.5], [x, top, wz0 - 0.5], [x, top + rh, zm], [x + wd, top + rh, zm], null, rc);
      B(A, 'metal').quad([x, top, wz1 + 0.5], [x + wd, top, wz1 + 0.5], [x + wd, top + rh, zm], [x, top + rh, zm], null, rc);
      B(A, 'conc').tri([x, top, wz0], [x, top, wz1], [x, top + rh, zm], cl); B(A, 'conc').tri([x + wd, top, wz1], [x + wd, top, wz0], [x + wd, top + rh, zm], cl);
      // roller doors with a lamp each, a strip of lit office windows, the company board
      const nd = Math.max(2, Math.floor(wd / 9));
      for (let i = 0; i < nd; i++) {
        const dx = x + (i + 0.5) * wd / nd;
        B(A, 'metal').wall(dx + 2.4, wz0 - 0.05, dx - 2.4, wz0 - 0.05, CURB, CURB + 4.6, null, col(i % 3 === 1 ? 0xb8a060 : 0x50565c));
        B(A, 'em').box(dx - 0.25, CURB + 5.0, wz0 - 0.5, dx + 0.25, CURB + 5.2, wz0, col(0xfff2d8, 3.6), { bottom: true });
        glowH(A, dx, CURB + 0.05, wz0 - 3, 8, col(0xffe0b0, 0.4));
        glowV(A, dx, CURB + 5.1, wz0 - 0.55, 1.8, 0, -1, col(0xffe0b0, 0.5));
      }
      for (let wx = x + 2; wx < x + wd - 3; wx += 2.6) if (r() < 0.55) B(A, 'em').wall(wx + 1.6, wz0 - 0.04, wx, wz0 - 0.04, top - 3.6, top - 2.6, null, r() < 0.6 ? col(0xffe2b0, 1.3) : col(0xd0e4ff, 1.2));
      const cx = x + wd / 2;
      B(A, 'xsign').wall(cx + 4, wz0 - 0.09, cx - 4, wz0 - 0.09, top - 2.5 + 0.0, top - 0.25 + 0.0, XAT.co(k % 3), col(0xffffff, 0.9));
      k++; x += wd + 3 + r() * 3;
    } }
  // quay cranes on rails at the water's edge: portal legs, booms raised, red beacons, floodlights
  const RED = col(0xb8322a), WHT = col(0xdcdcd6);
  for (const cx of [P0 + 40, P0 + 130]) {
    const za = zq + 13, zb = zq + 28, yp = 30, M_ = B(A, 'metal');
    for (const sx of [-1, 1]) {
      for (const lz of [za, zb]) M_.box(cx + sx * 8 - 0.7, CURB, lz - 0.7, cx + sx * 8 + 0.7, yp, lz + 0.7, sx < 0 ? RED : WHT);
      M_.box(cx + sx * 8 - 0.6, yp - 1.2, za - 0.6, cx + sx * 8 + 0.6, yp, zb + 0.6, RED);
      M_.seg([cx + sx * 8, CURB + 2, za], [cx + sx * 8, yp - 2, zb], 0.4, WHT);
      M_.seg([cx + sx * 3, yp, za - 1], [cx + sx * 3, yp + 46, za - 12], 0.9, sx < 0 ? RED : WHT);  // raised boom
      M_.seg([cx + sx * 3, yp, za - 1], [cx + sx * 3, yp, zb + 14], 0.9, WHT);                      // back-reach
      M_.seg([cx + sx * 3, yp, zb + 1], [cx + sx * 2, yp + 24, zb - 2], 0.8, RED);                   // apex frame
      M_.seg([cx + sx * 2, yp + 24, zb - 2], [cx + sx * 3, yp + 46, za - 12], 0.25, WHT);           // stays
      M_.seg([cx + sx * 2, yp + 24, zb - 2], [cx + sx * 3, yp, zb + 14], 0.25, WHT);
    }
    M_.box(cx - 8.6, yp, za - 0.6, cx + 8.6, yp + 1.4, za + 0.6, RED); M_.box(cx - 8.6, yp, zb - 0.6, cx + 8.6, yp + 1.4, zb + 0.6, RED);
    M_.box(cx - 3.6, yp + 23, zb - 2.6, cx + 3.6, yp + 25, zb - 1.4, RED);
    M_.box(cx - 1.5, yp - 3.4, za + 2, cx + 1.5, yp - 1.2, za + 5, WHT); // operator cab
    B(A, 'em').box(cx - 1.4, yp - 2.8, za + 1.97, cx + 1.4, yp - 1.8, za + 2.0, col(0xd8ecff, 1.6));
    for (const sx of [-1, 1]) { B(A, 'em').cbox(cx + sx * 8, yp - 1.6, za - 0.8, 0.8, 0.4, 0.4, col(0xf4f8ff, 4)); glowH(A, cx + sx * 8, CURB + 0.05, za - 4, 16, col(0xe8f0ff, 0.38)); }
    AIR.push([cx, yp + 47.5, za - 12.5, r(), 0], [cx, yp + 26, zb - 2, r(), 0]);
  }
  // container yard (z 366…400) with two rail-mounted gantry cranes
  const CC = [0xa8402e, 0x2a5a9a, 0x3a7a4a, 0xc8a040, 0x7a8288, 0xd8d6d0, 0x8a3a6a, 0x2a8a8a];
  for (let x = P0 + 2; x < P1 - 13; x += 13.2) for (let z = zq + 58; z < zq + 92; z += 2.9) {
    const n = Math.floor(r() * 4.6); if (!n) continue;
    for (let i = 0; i < n; i++) B(A, 'metal').box(x, CURB + i * 2.6, z, x + 12.2, CURB + (i + 1) * 2.6 - 0.04, z + 2.5, col(pick(r, CC), 0.8 + r() * 0.3), { top: i === n - 1 });
  }
  for (const gx of [P0 + 70, P0 + 170]) {
    const za = zq + 55, zb = zq + 95, yg = 24;
    for (const lz of [za, zb]) for (const sx of [-1, 1]) B(A, 'metal').box(gx + sx * 6 - 0.6, CURB, lz - 0.6, gx + sx * 6 + 0.6, yg, lz + 0.6, col(0x2a6aa8));
    for (const sx of [-1, 1]) B(A, 'metal').box(gx + sx * 6 - 0.8, yg - 0.6, za - 0.8, gx + sx * 6 + 0.8, yg + 1.6, zb + 0.8, col(0x2a6aa8));
    B(A, 'metal').box(gx - 6, yg + 1.6, (za + zb) / 2 - 2, gx + 6, yg + 3.2, (za + zb) / 2 + 2, col(0xd8d6d0));
    B(A, 'em').cbox(gx, yg - 0.9, (za + zb) / 2, 1.2, 0.4, 1.2, col(0xf4f8ff, 3.6));
    glowH(A, gx, CURB + 10.6, (za + zb) / 2, 18, col(0xe8f0ff, 0.3));
    AIR.push([gx, yg + 3.6, (za + zb) / 2, r(), 0]);
  }
  void low;
}

/** The Ferris wheel: structure + LED pattern turn as one group, gondolas hang level (instanced). */
let wheelGrp = null, wheelRot = 0;
const NG = 32;
const _gm = new THREE.Matrix4();
function buildWheel() {
  const R = WH.R, b = new MB(), cS = col(0xdfe3e6), cD = col(0x9aa0a6), NS = 64;
  const P = (rr, a, z) => [Math.cos(a) * rr, Math.sin(a) * rr, z];
  for (const z of [-1.7, 1.7]) for (let i = 0; i < NS; i++) {
    const a0 = i / NS * TAU, a1 = (i + 1) / NS * TAU;
    b.seg(P(R, a0, z), P(R, a1, z), 0.6, cS);
    b.seg(P(R * 0.9, a0, z), P(R * 0.9, a1, z), 0.3, cS);
    if (i % 2 === 0) b.seg(P(R, a0, z), P(R * 0.9, a1, z), 0.16, cS);
  }
  for (let i = 0; i < 32; i++) { const a = i / 32 * TAU; for (const z of [-1.7, 1.7]) b.seg(P(1.6, a + (z > 0 ? 0.1 : -0.1), z * 1.5), P(R * 0.9, a, z), 0.12, cS); }
  const hub = new THREE.CylinderGeometry(2.0, 2.0, 5.6, 16); hub.rotateX(Math.PI / 2); b.geo(hub, cD, 2);
  const sm = new THREE.Mesh(b.build(), M.metal); sm.name = 'lm.wheel';
  // LED lines: outer rim on both faces + every second spoke, coloured by a shader pattern that changes every 14 s
  const LPp = [], LA = [];
  const strip = (pa, pb, aa, ab, ra, rb, z, w) => {
    const dx = pb[0] - pa[0], dy = pb[1] - pa[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * w, ny = dx / l * w;
    const q = [[pa[0] - nx, pa[1] - ny, ra, aa], [pb[0] - nx, pb[1] - ny, rb, ab], [pb[0] + nx, pb[1] + ny, rb, ab], [pa[0] + nx, pa[1] + ny, ra, aa]];
    const order = z > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) { LPp.push(q[k][0], q[k][1], z); LA.push(q[k][3], q[k][2]); }
  };
  for (const z of [-1.95, 1.95]) {
    for (let i = 0; i < NS; i++) { const a0 = i / NS, a1 = (i + 1) / NS; strip(P(R + 0.1, a0 * TAU, 0), P(R + 0.1, a1 * TAU, 0), a0, a1, 1, 1, z, 0.22); }
    for (let i = 0; i < 16; i++) { const a = i / 16; const sp = 2; for (let k = 0; k < sp; k++) strip(P(2 + (R - 2) * k / sp, a * TAU, 0), P(2 + (R - 2) * (k + 1) / sp, a * TAU, 0), a, a, k / sp, (k + 1) / sp, z, 0.14); }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(LPp, 3)); lg.setAttribute('aAR', new THREE.Float32BufferAttribute(LA, 2));
  wheelLightMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uNight: { value: 1 }, uFog: { value: new THREE.Color() }, uFogD: { value: 0.003 } }, fog: false, side: THREE.DoubleSide,
    vertexShader: `attribute vec2 aAR; varying vec2 vAR; varying float vD; void main(){ vAR = aAR; vec4 wp = modelMatrix * vec4(position, 1.0); vD = distance(wp.xyz, cameraPosition); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform float uTime, uNight, uFogD; uniform vec3 uFog; varying vec2 vAR; varying float vD;
      vec3 hue(float h){ return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
      void main(){ float t = uTime, a = vAR.x, rr = vAR.y, mode = mod(floor(t / 14.0), 4.0);
        vec3 c0 = hue(fract(a + t * 0.04));
        vec3 c1 = mix(vec3(1.0, 0.25, 0.65), vec3(0.25, 0.8, 1.0), step(0.5, fract(rr * 2.5 - t * 0.5)));
        vec3 c2 = vec3(1.0, 0.82, 0.55) * (0.3 + 0.7 * step(0.8, fract(a * 24.0 - t * 1.2)));
        vec3 c3 = mix(vec3(0.3, 1.0, 0.55), vec3(1.0, 0.85, 0.25), step(0.5, fract(a * 8.0 + t * 0.15)));
        vec3 c = mode < 0.5 ? c0 : mode < 1.5 ? c1 : mode < 2.5 ? c2 : c3;
        c *= 0.25 + 3.2 * uNight;
        ${FOG_GLSL} gl_FragColor = vec4(mix(c, uFog, fogF), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const lm = new THREE.Mesh(lg, wheelLightMat); lm.name = 'lm.wheelLights';
  wheelGrp = new THREE.Group(); wheelGrp.name = 'lm.wheelGroup'; wheelGrp.position.set(WH.x, WH.y, WH.z); wheelGrp.userData.noMirror = true;
  wheelGrp.add(sm, lm); for (const o of [sm, lm]) o.userData.noMirror = true; // geometry is centred on the hub, so culling is rotation-proof
  G.scene.add(wheelGrp); meshes.push(sm, lm);
  // gondolas: a cabin with a lit window band, hung level under the rim
  const gb = new MB(), dark = col(0x1c2026), win = col(0xffe2b8, 1.7);
  gb.box(-1.15, -1.3, -1.0, 1.15, 1.3, 1.0, dark, { bottom: true });
  for (const [ax, az, bx, bz] of [[-1.16, 1.01, 1.16, 1.01], [1.16, -1.01, -1.16, -1.01], [1.17, 1.0, 1.17, -1.0], [-1.17, -1.0, -1.17, 1.0]]) gb.wall(ax, az, bx, bz, -0.3, 0.75, null, win);
  gb.box(-0.12, 1.3, -0.12, 0.12, 2.4, 0.12, col(0x80868c));
  gondolaMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const gi = new THREE.InstancedMesh(gb.build(), gondolaMat, NG); gi.name = 'lm.gondolas'; gi.userData.noMirror = true;
  gi.boundingSphere = new THREE.Sphere(new THREE.Vector3(WH.x, WH.y, WH.z), WH.R + 6); // fixed: the gondolas never leave it
  const tc = new THREE.Color(), GC = [0xff9ab0, 0x9ad8ff, 0xffe08a, 0xb0ffb8, 0xffffff, 0xd0a8ff];
  for (let i = 0; i < NG; i++) gi.setColorAt(i, tc.set(GC[i % GC.length]));
  G.scene.add(gi); meshes.push(gi); wheelGrp.userData.gondolas = gi;
  placeGondolas();
}
function placeGondolas() {
  const gi = wheelGrp.userData.gondolas, R = WH.R + 0.2;
  for (let i = 0; i < NG; i++) { const a = i / NG * TAU + wheelRot; _gm.makeTranslation(WH.x + Math.cos(a) * R, WH.y + Math.sin(a) * R - 2.5, WH.z); gi.setMatrixAt(i, _gm); }
  gi.instanceMatrix.needsUpdate = true;
}

/** Lantern-lit pleasure boats drifting up and down the canal (not on low). */
const BOATS = [{ z: 272.5, A: 330, w: 0.0041, ph: 0.4 }, { z: 297.5, A: 300, w: 0.0047, ph: 3.5 }];
let boatHull = null, boatLit = null;
const _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(1, 1, 1), _bm = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);
function buildBoats() {
  if (G.quality.level === 'low') return;
  const h = new MB(), l = new MB(), Wy = -1.05, hull = col(0x3a2418), wood = col(0x6a4a30), roof = col(0x24262a);
  h.box(-7.5, Wy - 0.5, -2.1, 7.0, Wy + 1.0, 2.1, hull, { bottom: true });
  h.quad([7.0, Wy - 0.5, 2.1], [9.2, Wy + 1.2, 0], [9.2, Wy + 1.2, 0], [7.0, Wy + 1.0, 2.1], null, hull); // bow
  h.quad([7.0, Wy + 1.0, -2.1], [9.2, Wy + 1.2, 0], [9.2, Wy + 1.2, 0], [7.0, Wy - 0.5, -2.1], null, hull);
  h.tri([7.0, Wy + 1.0, 2.1], [9.2, Wy + 1.2, 0], [7.0, Wy + 1.0, -2.1], wood);
  h.box(-7.6, Wy + 0.98, -2.15, 7.0, Wy + 1.12, 2.15, wood);
  h.box(-5.6, Wy + 1.1, -1.85, 5.6, Wy + 1.4, 1.85, wood);
  for (let x = -5.6; x <= 5.61; x += 1.4) for (const z of [-1.85, 1.85]) h.box(x - 0.06, Wy + 1.4, z - 0.06, x + 0.06, Wy + 2.9, z + 0.06, wood, { top: false });
  h.box(-6.1, Wy + 2.9, -2.35, 6.1, Wy + 3.1, 2.35, roof, { bottom: true });
  h.box(-5.0, Wy + 3.1, -0.3, 5.0, Wy + 3.4, 0.3, roof);
  // shoji glow between the posts, lanterns under both eaves, a lamp at the bow
  for (let x = -5.6; x < 5.5; x += 1.4) {
    l.wall(x + 0.08, 1.84, x + 1.32, 1.84, Wy + 1.45, Wy + 2.6, null, col(0xffd9a0, 1.6));
    l.wall(x + 1.32, -1.84, x + 0.08, -1.84, Wy + 1.45, Wy + 2.6, null, col(0xffd9a0, 1.6));
  }
  for (let x = -5.6; x <= 5.61; x += 1.12) for (const z of [-2.4, 2.4]) l.cbox(x, Wy + 2.45, z, 0.32, 0.4, 0.32, col(0xff3a1e, 3.2), { bottom: true });
  l.cbox(8.4, Wy + 1.6, 0, 0.3, 0.45, 0.3, col(0xffc070, 3.6));
  boatHull = new THREE.InstancedMesh(h.build(), M.wood, BOATS.length); boatHull.name = 'lm.boats'; boatHull.userData.noMirror = true; boatHull.frustumCulled = false;
  boatLit = new THREE.InstancedMesh(l.build(), M.em, BOATS.length); boatLit.name = 'lm.boatLights'; boatLit.frustumCulled = false; // reflected in the canal
  G.scene.add(boatHull, boatLit); meshes.push(boatHull, boatLit);
  placeBoats();
}
function placeBoats() {
  const t = G.time || 0;
  for (let i = 0; i < BOATS.length; i++) {
    const b = BOATS[i], ph = t * b.w + b.ph, v = b.A * b.w * Math.cos(ph);
    _bp.set(b.A * Math.sin(ph), Math.sin(t * 0.9 + i) * 0.05, b.z);
    _bq.setFromAxisAngle(_up, (1 - clamp(v / 0.25, -1, 1)) * Math.PI / 2);
    _bm.compose(_bp, _bq, _bs); boatHull.setMatrixAt(i, _bm); boatLit.setMatrixAt(i, _bm);
  }
  boatHull.instanceMatrix.needsUpdate = true; boatLit.instanceMatrix.needsUpdate = true;
}

/** Outer city: low-rise carpet (merged into the far rings mesh) and a ground plane of streets + dotted lamps fading into haze. */
const CELL = 30;
/** Debug numbers for the v2 far scenery (triangles added to the far-rings mesh). */
export const FAR_STATS = { outerTris: 0 };
function outerExclusions() {
  const SWm = SW + 27, ex = [
    [-296, -268, 296, 320],            // the map, its perimeter buildings, canal, promenades
    [-99999, 248, 99999, 318],         // the canal all the way
    [-612, -428, 612, -250],           // railway + north skyline
    [-795, -298, 795, -246],           // railway further out
    [-612, 310, 612, 446],             // far bank rows, wheel plaza, port
    [-570, 204, 570, 250],             // the canal-side street's buildings
  ];
  for (const rd of ZROADS) if (rd.c > -200 && rd.c < 200) for (const s of [-1, 1]) ex.push(s < 0 ? [-442, rd.c - rd.hw - SWm, -250, rd.c + rd.hw + SWm] : [250, rd.c - rd.hw - SWm, 442, rd.c + rd.hw + SWm]);
  return ex;
}
function buildCarpet(b) {
  const r = rng(1010), low = G.quality.level === 'low', ex = outerExclusions(), N = 22;
  const hit = (x0, z0, x1, z1) => ex.some(e => x1 > e[0] && x0 < e[2] && z1 > e[1] && z0 < e[3]);
  const PAL = [0x8a9098, 0x9a948a, 0x7a8590, 0xa0a4a8, 0xb0aa9c, 0x6e767e];
  const put = (x0, z0, x1, z1, h) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const skip = Math.abs(cx) > Math.abs(cz) ? (cx > 0 ? '+x' : '-x') : (cz > 0 ? '+z' : '-z'); // the face turned away from the city is never seen
    b.w = 0.1 + r() * 0.28; b.e = null;
    b.box(x0, 0, z0, x1, h, z1, col(pick(r, PAL), 0.7 + r() * 0.45), { luv: r() * 3000, skip });
    if (h > 72) AIR.push([cx, h + 1.5, cz, r(), 0]);
  };
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const x0 = i * CELL + 4.5, z0 = j * CELL + 4.5, x1 = x0 + CELL - 9, z1 = z0 + CELL - 9;
    if (hit(x0, z0, x1, z1) || (low && r() < 0.5)) continue;
    const d = Math.hypot(x0 + 10, z0 + 10), hk = 1 + Math.max(0, 1 - Math.abs(d - 480) / 260) * 0.6; // a touch taller toward the ring
    const m = r(), tall = r() < 0.035;
    const H = () => (tall ? 45 + r() * 45 : 7 + Math.pow(r(), 2.2) * 30 * hk);
    if (m < 0.33) put(x0, z0, x1, z1, H());
    else if (m < 0.68) { const sx = r() < 0.5, k = 0.35 + r() * 0.3;
      if (sx) { const xm = x0 + (x1 - x0) * k; put(x0, z0, xm - 0.6, z1, H()); put(xm + 0.6, z0, x1, z1, H()); }
      else { const zm = z0 + (z1 - z0) * k; put(x0, z0, x1, zm - 0.6, H()); put(x0, zm + 0.6, x1, z1, H()); } }
    else { const xm = (x0 + x1) / 2, zm = (z0 + z1) / 2;
      for (const [a0, c0, a1, c1] of [[x0, z0, xm - 0.6, zm - 0.6], [xm + 0.6, z0, x1, zm - 0.6], [x0, zm + 0.6, xm - 0.6, z1], [xm + 0.6, zm + 0.6, x1, z1]]) if (r() < 0.85) put(a0, c0, a1, c1, H()); }
  }
}
function buildOuterGround() {
  const ex = outerExclusions();
  const disc = ex.map(e => `if (p.x > ${e[0].toFixed(1)} && p.x < ${e[2].toFixed(1)} && p.y > ${e[1].toFixed(1)} && p.y < ${e[3].toFixed(1)}) discard;`).join('\n  ');
  dotsMat = new THREE.ShaderMaterial({
    uniforms: { uFog: { value: new THREE.Color() }, uFogK: { value: 0.0017 }, uAmb: { value: 0.05 }, uNight: { value: 1 }, uTime: { value: 0 } },
    fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: `varying vec3 vW; varying float vD; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vD = distance(wp.xyz, cameraPosition); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform vec3 uFog; uniform float uFogK, uAmb, uNight, uTime; varying vec3 vW; varying float vD;
      float lm(float d, float w, float aa){ return 1.0 - smoothstep(w, w + aa, d); }
      void main(){
        vec2 p = vW.xz;
        ${disc}
        vec2 q = p / ${CELL.toFixed(1)}; vec2 kq = floor(q + 0.5); vec2 o = (q - kq) * ${CELL.toFixed(1)}; vec2 dd = abs(o);
        vec2 fw = max(fwidth(p), vec2(1e-3));
        float road = max(lm(dd.x, 4.0, fw.x), lm(dd.y, 4.0, fw.y));
        float sx = abs(fract(p.y / 15.0 + 0.5) - 0.5) * 15.0, sz = abs(fract(p.x / 15.0 + 0.5) - 0.5) * 15.0;
        float lamp = max(lm(abs(dd.x - 3.4), 0.3, fw.x) * lm(sx, 0.3, fw.y), lm(abs(dd.y - 3.4), 0.3, fw.y) * lm(sz, 0.3, fw.x));
        float artX = 1.0 - step(0.5, mod(abs(kq.y), 4.0)), artZ = 1.0 - step(0.5, mod(abs(kq.x), 4.0));
        float head = artX * lm(abs(o.y + 1.6), 0.25, fw.y) * step(fract((p.x - uTime * 15.0) / 37.0), 0.12)
                   + artZ * lm(abs(o.x - 1.6), 0.25, fw.x) * step(fract((p.y - uTime * 15.0) / 37.0), 0.12);
        float tail = artX * lm(abs(o.y - 1.6), 0.25, fw.y) * step(fract((p.x + uTime * 15.0) / 41.0), 0.12)
                   + artZ * lm(abs(o.x + 1.6), 0.25, fw.x) * step(fract((p.y + uTime * 15.0) / 41.0), 0.12);
        float aaF = smoothstep(0.35, 1.1, max(fw.x, fw.y));
        lamp = mix(lamp, road * 0.16, aaF);
        float art = max(artX * lm(dd.y, 4.0, fw.y), artZ * lm(dd.x, 4.0, fw.x));
        head = mix(head, art * 0.035, aaF); tail = mix(tail, art * 0.035, aaF);
        vec3 alb = mix(vec3(0.36, 0.36, 0.35), vec3(0.16, 0.165, 0.175), road);
        vec3 em = (vec3(1.0, 0.7, 0.4) * lamp * 2.4 + vec3(0.6, 0.45, 0.3) * road * 0.1 + vec3(1.0, 0.95, 0.85) * head * 2.6 + vec3(1.0, 0.1, 0.04) * tail * 2.2) * uNight;
        float fogF = 1.0 - exp(-vD * uFogK);
        gl_FragColor = vec4(mix(alb * uAmb, uFog, fogF) + em * (1.0 - fogF * 0.85), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const g = new THREE.PlaneGeometry(3000, 3000, 1, 1); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, dotsMat); m.position.y = CURB + 0.08; m.name = 'lm.outerGround'; m.frustumCulled = false; m.userData.noMirror = true;
  m.matrixAutoUpdate = false; m.updateMatrix(); G.scene.add(m); meshes.push(m);
}

/** A last, faint ring of skyline far out in the haze (medium / high). */
function farRing4(b) {
  if (G.quality.level === 'low') return;
  const r = rng(1011), R0 = 1130; let a = r() * 0.1;
  while (a < TAU) {
    const w = 24 + r() * 50, d = 20 + r() * 24, h = 50 + Math.pow(r(), 1.6) * 210, rr = R0 + (r() - 0.5) * 90, cx = Math.sin(a) * rr, cz = Math.cos(a) * rr;
    if (!(cz > 240 && cz < 330)) {
      b.w = 0.08 + r() * 0.1; b.e = null;
      b.box(cx - w / 2, -40, cz - d / 2, cx + w / 2, h, cz + d / 2, col(pick(r, [0x8a9098, 0x9a948a, 0x7a8590]), 0.55 + r() * 0.3), { ry: a + Math.PI, luv: r() * 3000 });
      if (h > 170) AIR.push([cx, h + 2, cz, r(), 0]);
    }
    a += (w + 10 + r() * 50) / rr;
  }
}

// ───────────────────────── init / update ─────────────────────────
let lastNight = -1;
/** v2 far animation: viaduct traffic, ground traffic, wheel + its lights, boats. Allocation-free. */
function updateFar(dt) {
  const t = G.time || 0;
  flowMat.uniforms.uTime.value = t % FLOW_T;
  flowMat.uniforms.uPx.value = G.renderer ? G.renderer.getPixelRatio() : 1;
  dotsMat.uniforms.uTime.value = t % 148;
  wheelLightMat.uniforms.uTime.value = t % 5600;
  if (G.quality.level !== 'low' && wheelGrp) {
    wheelRot = (wheelRot + dt * 0.0175) % TAU; // one turn in six minutes
    wheelGrp.rotation.z = wheelRot; placeGondolas();
  }
  if (boatHull) placeBoats();
}
export function init() {
  G.world.train = { x: 0, z: RAIL.z, speed: 0, active: false, dir: 1, stopped: false };
  const r = rng(77231);
  makeTextures(); makeMaterials(); tmpl();
  buildRailway(rng(1001));
  buildTrains(rng(1002));
  buildPerimeter(rng(1003));
  M.xsign = new THREE.MeshBasicMaterial({ vertexColors: true, map: makeXwayTex() });
  buildExpressway(rng(1020)); buildWaterfront(rng(1021));
  const shrine = BLOCKS.find(b => b.kind === 'S'); if (shrine) buildShrine(rng(1004), shrine);
  const park = BLOCKS.find(b => b.kind === 'P'); if (park) buildPark(rng(1005), park);
  for (const b of BLOCKS) for (const rc of b.reserved) {
    if (rc.use === 'koban') buildKoban(rng(1006), rc);
    if (rc.use === 'garage') buildGarage(rng(1007), rc);
  }
  if (POI.hospital) buildHospital(POI.hospital);
  flushBuilders();
  { const m = addMesh(FACB.build(), M.facade, MAT_OPTS.facade); m.name = 'lm.facades'; }
  buildXTraffic(rng(1022)); buildWheel(); buildBoats(); buildOuterGround();
  buildFar(rng(1008)); // after perimeter + waterfront + carpet (collects aircraft lights)
  drawClock(G.clock.hour || 20);
  void r;
  G.world.landmarkMeshes = meshes.length;
  try { tower.init(); } catch (e) { console.error('[tower.init via landmarks]', e); (G.errors || []).push('tower.init: ' + (e && e.stack || e)); }
}

export function update(dt) {
  if (!M.em) return;
  const night = clamp(G.env.night ?? 1, 0, 1);
  if (Math.abs(night - lastNight) > 0.002) {
    lastNight = night;
    const k = 0.1 + 0.9 * night;
    M.em.color.setScalar(lerp(0.35, 1, night));
    M.atlasEm.color.setScalar(lerp(0.55, 1, night));
    M.trainWin.color.setScalar(lerp(0.6, 1, night));
    M.glow.opacity = k; M.glow.color.setScalar(k);
    M.facade.emissiveIntensity = 1.5 * k;
    M.cherry.emissiveIntensity = 0.55 * night;
    M.woodLit.emissiveIntensity = 0.3 * night;
    M.xsign.color.setScalar(lerp(0.8, 0.62, night));
    gondolaMat.color.setScalar(lerp(0.45, 1, night));
    flowMat.uniforms.uAmb.value = lerp(0.5, 0.04, night); flowMat.uniforms.uDay.value = 1 - night; flowMat.uniforms.uNight.value = night;
    dotsMat.uniforms.uAmb.value = lerp(0.62, 0.045, night); dotsMat.uniforms.uNight.value = night;
    wheelLightMat.uniforms.uNight.value = night;
    for (const fm of [farMat, towerMat]) {
      fm.uniforms.uAmb.value = lerp(0.62, 0.045, night);
      fm.uniforms.uWinK.value = lerp(0.15, 1.4, night);
      fm.uniforms.uNight.value = lerp(0.05, 1, night);
    }
  }
  const fogC = G.scene.fog ? G.scene.fog.color : G.env.fogColor;
  farMat.uniforms.uFog.value.copy(fogC); towerMat.uniforms.uFog.value.copy(fogC);
  if (G.env.sunDir) { farMat.uniforms.uSun.value.copy(G.env.sunDir); towerMat.uniforms.uSun.value.copy(G.env.sunDir); flowMat.uniforms.uSun.value.copy(G.env.sunDir); }
  const fogD = G.scene.fog && G.scene.fog.density !== undefined ? G.scene.fog.density : 0.003;
  flowMat.uniforms.uFog.value.copy(fogC); flowMat.uniforms.uFogD.value = fogD;
  wheelLightMat.uniforms.uFog.value.copy(fogC); wheelLightMat.uniforms.uFogD.value = fogD;
  dotsMat.uniforms.uFog.value.copy(fogC);
  updateFar(dt);
  const rain = G.env.rain || 0;
  farMat.uniforms.uFogK.value = 0.0017 + rain * 0.0009; dotsMat.uniforms.uFogK.value = farMat.uniforms.uFogK.value;
  towerMat.uniforms.uFogK.value = 0.0011 + rain * 0.0006;
  airMat.uniforms.uTime.value = G.time;
  airMat.uniforms.uPx.value = G.renderer ? G.renderer.getPixelRatio() : 1;
  updateTrains();
  const mn = Math.floor((G.clock.hour || 0) * 60);
  if (mn !== clockMin) { clockMin = mn; drawClock(G.clock.hour || 0); }
}
