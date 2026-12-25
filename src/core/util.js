// util.js — small shared helpers. Add nothing module-specific here.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Seeded RNG: const r = rng(42); r() → [0,1). Always use this for world generation (the city must be identical every load). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const rand = (r, a, b) => a + (b - a) * r();
export const randInt = (r, a, b) => Math.floor(a + (b - a + 1) * r());
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Frame-rate independent approach: x = damp(x, target, lambda, dt). */
export const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
/** Shortest signed angle from a to b. */
export const angleDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
export const dampAngle = (a, b, lambda, dt) => a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));

/** Font stack with Japanese glyphs for canvas textures (system fonts — no web font loading needed). */
export const JP_FONT = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans CJK JP","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
export const JP_SERIF = '"Hiragino Mincho ProN","Noto Serif CJK JP","Yu Mincho",serif';

/** Canvas → texture. draw(ctx, w, h). opts: {repeat:[x,y], srgb:true, aniso:8, mip:true}. */
export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(opts.repeat[0], opts.repeat[1]); }
  t.anisotropy = opts.aniso ?? 8;
  if (opts.mip === false) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
  return t;
}
/** Merge geometries into one (drops groups). Attributes must match across inputs. Disposes the inputs. */
export function mergeGeos(geos) {
  if (!geos.length) return new THREE.BufferGeometry();
  const g = mergeGeometries(geos, false);
  geos.forEach(x => x.dispose());
  return g;
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
/** A box geometry already moved into place: centre (x,y,z), size (w,h,d), rotated ry about Y. For merging. */
export function boxAt(w, h, d, x, y, z, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  _q.setFromEuler(_e.set(0, ry, 0)); g.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s));
  return g;
}
/** Move/rotate any geometry in place and return it. */
export function place(g, x, y, z, ry = 0, rx = 0, rz = 0) {
  _q.setFromEuler(_e.set(rx, ry, rz)); g.applyMatrix4(_m.compose(_p.set(x, y, z), _q, _s));
  return g;
}
/** Paint every vertex of a geometry one colour (adds a `color` attribute) so differently coloured parts can be merged under one vertexColors material. */
export function tint(g, color) {
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
