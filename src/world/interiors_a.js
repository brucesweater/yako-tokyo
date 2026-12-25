// interiors_a.js — v2: furnishes the rooms of kind konbini (both), arcade, ramen and clothing, registers their spots and
// places their static people. Everything is built in each room's own frame (rooms.js kit), merged per material into a
// handful of meshes inside rooms.group(room) (culled with the room), and textured from ONE canvas atlas drawn in init().
// Two tiny extra canvases animate: arcade screens (offset steps) and ramen steam (offset scroll); they only tick while the
// room is visible.
//
// Exports: init(), update(dt), stats() → {roomId: {calls, tris, spots}}, FURNISHED (array of room ids that were furnished).
// Spots registered (layout.addSpot, field room = room id): counter (konbini ×2), crane ×2 / cabinet ×2 / gacha ×1 (arcade),
// ramen-seat ×2 (ramen), rack ×2 (clothing).
import * as THREE from 'three';
import { G } from '../core/g.js';
import { ROOMS, addBox, addCircle, addSpot, removeSpot, removeCollider } from './layout.js';
import * as rooms from './rooms.js';
import * as peds from '../entities/peds.js';
import { rng, tint, JP_FONT, JP_SERIF } from '../core/util.js';

export const FURNISHED = [];
const STATS = {};
export function stats() { return STATS; }

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 2048;
let AC = null, AX = null, ATLAS = null;
let ax = 0, ay = 0, rowH = 0;
const CL = {};
let WU = 0, WV = 0;
function cell(name, w, h, draw) {
  if (ax + w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
  const x = ax + 2, y = ay + 2;
  ax += w + 4; rowH = Math.max(rowH, h);
  if (y + h > AS) { console.warn('[interiors_a] atlas full at ' + name); }
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[interiors_a] paint ' + name, e); }
  AX.restore();
  const c = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS, w, h };
  CL[name] = c; return c;
}
/** Half of a product-row cell (k = 0 | 1): products read at their real width on a 1 m shelf. */
const half = (c, k) => (c ? { u0: c.u0 + (c.u1 - c.u0) * 0.5 * k, u1: c.u0 + (c.u1 - c.u0) * 0.5 * (k + 1), v0: c.v0, v1: c.v1 } : null);
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, px, col, o = {}) { // vertical text, top at y
  const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * 1.05, px, col, o);
}
const PAL = ['#d8262e', '#f0a419', '#1f8a4c', '#2a5fb0', '#7a3fb0', '#e85a9a', '#f2d43a', '#20a8c8', '#f07a2a', '#33363a', '#f4f4ee', '#8ac83a', '#b8202a', '#5a2a18'];
const LIGHTC = new Set(['#f2d43a', '#f4f4ee', '#8ac83a', '#f0a419', '#20a8c8']);
const ink = col => (LIGHTC.has(col) ? '#222' : '#fff');
const W_SNACK = ['うすしお', 'のりしお', 'コンソメ', 'えびせん', 'サクサク', 'ポテト', 'たこ焼', 'チーズ'];
const W_CUP = ['しお', 'しょうゆ', 'カレー', 'みそ', 'とんこつ', 'うどん', 'そば', '担々'];
const W_BOT = ['緑茶', 'ほうじ茶', '麦茶', '天然水', 'サイダー', 'コーヒー', 'レモン', 'スポーツ', '紅茶', 'ミルク'];
const W_BOX = ['チョコ', 'クッキー', 'ビスケ', 'グミ', 'ラムネ', 'ガム', 'あめ', 'ワッフル'];
const W_HOUSE = ['洗剤', 'ティッシュ', '電池', '歯ブラシ', '絆創膏', 'マスク', 'シャンプー', '靴下'];
const W_BENTO = ['鮭', 'ツナマヨ', '梅', '昆布', '明太', 'おかか'];
const W_BREAD = ['メロン', 'あんぱん', 'カレー', 'クリーム', '食パン', 'ドーナツ'];

function drawBag(c, x, base, R) {
  const w = 28 + (R() * 14 | 0), h = (base - 8) * (0.74 + R() * 0.2), y = base - h, col = PAL[R() * PAL.length | 0], wd = W_SNACK[R() * W_SNACK.length | 0];
  const n = 1 + (R() * 3 | 0);
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = col; rr(c, X, y, w, h, 5); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(X + 3, y + 5, 3, h - 10);
    c.fillStyle = 'rgba(0,0,0,0.28)'; c.fillRect(X, y, w, 4); c.fillRect(X, y + h - 4, w, 4);
    c.fillStyle = '#fff3d0'; c.beginPath(); c.ellipse(X + w / 2, y + h * 0.66, w * 0.34, h * 0.17, 0, 0, 7); c.fill();
    c.fillStyle = '#d99a38'; c.beginPath(); c.ellipse(X + w / 2, y + h * 0.68, w * 0.22, h * 0.09, 0, 0, 7); c.fill();
    T(c, wd, X + w / 2, y + h * 0.32, 9, ink(col), { max: w - 4 });
  }
  return n * (w + 1);
}
function drawCup(c, x, base, R) {
  const w = 26 + (R() * 8 | 0), h = (base - 8) * (0.5 + R() * 0.25), y = base - h, col = PAL[R() * PAL.length | 0], wd = W_CUP[R() * W_CUP.length | 0];
  const n = 2 + (R() * 3 | 0);
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = col; c.beginPath(); c.moveTo(X, y + 5); c.lineTo(X + w, y + 5); c.lineTo(X + w - 3, base); c.lineTo(X + 3, base); c.closePath(); c.fill();
    c.fillStyle = '#f2f0e8'; c.fillRect(X - 1, y, w + 2, 6);
    c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(X + 3, y + h * 0.35, w - 6, h * 0.3);
    T(c, wd, X + w / 2, y + h * 0.5, 9, col === '#f4f4ee' ? '#c22' : col, { max: w - 6 });
  }
  return n * (w + 1);
}
function drawBottle(c, x, base, R, hk = 1) {
  const w = 17 + (R() * 6 | 0), h = (base - 8) * (0.82 + R() * 0.14) * hk, y = base - h, col = PAL[R() * PAL.length | 0], wd = W_BOT[R() * W_BOT.length | 0];
  const n = 2 + (R() * 3 | 0), liq = ['#c8e0a0', '#d8b070', '#e8f4ff', '#5a3a20', '#f0e070', '#f8f8f0'][R() * 6 | 0];
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = liq; rr(c, X, y + h * 0.22, w, h * 0.78, 4); c.fill();
    c.fillRect(X + w * 0.3, y + h * 0.06, w * 0.4, h * 0.2);
    c.fillStyle = PAL[(R() * 4) | 0]; c.fillRect(X + w * 0.28, y, w * 0.44, h * 0.08);
    c.fillStyle = col; c.fillRect(X, y + h * 0.42, w, h * 0.32);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(X + 2, y + h * 0.25, 2, h * 0.7);
    VT(c, wd.slice(0, 3), X + w / 2, y + h * 0.43, 7, ink(col));
  }
  return n * (w + 1);
}
function drawBox(c, x, base, R) {
  const w = 26 + (R() * 26 | 0), h = (base - 8) * (0.45 + R() * 0.4), y = base - h, col = PAL[R() * PAL.length | 0], wd = W_BOX[R() * W_BOX.length | 0];
  const n = 1 + (R() * 3 | 0), c2 = PAL[R() * PAL.length | 0];
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = col; c.fillRect(X, y, w, h);
    c.fillStyle = c2; c.fillRect(X, y + h * 0.7, w, h * 0.12);
    c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(X + w - 3, y, 3, h);
    T(c, wd, X + w / 2, y + h * 0.38, Math.min(12, h * 0.3), ink(col), { max: w - 4 });
  }
  return n * (w + 1);
}
function drawCan(c, x, base, R) {
  const w = 15 + (R() * 3 | 0), h = (base - 8) * 0.48, y = base - h, col = PAL[R() * PAL.length | 0];
  const n = 3 + (R() * 4 | 0);
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = '#c8ccd0'; c.fillRect(X, y, w, 4); c.fillRect(X, base - 3, w, 3);
    c.fillStyle = col; c.fillRect(X, y + 4, w, h - 7);
    c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(X + 2, y + 4, 2, h - 7);
  }
  return n * (w + 1);
}
function drawHouse(c, x, base, R) {
  const k = R(), col = PAL[R() * PAL.length | 0], wd = W_HOUSE[R() * W_HOUSE.length | 0];
  if (k < 0.5) { // detergent bottle
    const w = 26, h = (base - 8) * 0.8, y = base - h, n = 1 + (R() * 3 | 0);
    for (let i = 0; i < n; i++) {
      const X = x + i * (w + 1);
      c.fillStyle = col; rr(c, X, y + 8, w, h - 8, 6); c.fill(); c.fillRect(X + 4, y, 10, 10);
      c.fillStyle = '#ffffff'; c.fillRect(X + 3, y + h * 0.45, w - 6, h * 0.3);
      T(c, wd, X + w / 2, y + h * 0.6, 8, col, { max: w - 6 });
    }
    return n * (w + 1);
  }
  const w = 44, h = (base - 8) * 0.42, y = base - h, n = 1 + (R() * 2 | 0);
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = '#f4f2ec'; c.fillRect(X, y, w, h); c.fillStyle = col; c.fillRect(X, y + h * 0.55, w, h * 0.45);
    T(c, wd, X + w / 2, y + h * 0.3, 9, '#333', { max: w - 4 });
  }
  return n * (w + 1);
}
function drawBento(c, x, base, R) {
  const K = Math.max(1, (base - 8) / 42);
  if (R() < 0.55) { // onigiri
    const w = 26 * K, h = 30 * K, y = base - h - 2, n = 2 + (R() * 3 | 0), wd = W_BENTO[R() * W_BENTO.length | 0], tag = PAL[R() * 6 | 0];
    for (let i = 0; i < n; i++) {
      const X = x + i * (w + 1);
      c.fillStyle = '#f6f4ee'; c.beginPath(); c.moveTo(X + w / 2, y); c.lineTo(X + w, y + h); c.lineTo(X, y + h); c.closePath(); c.fill();
      c.fillStyle = '#1e2a20'; c.fillRect(X + w * 0.3, y + h * 0.5, w * 0.4, h * 0.5);
      c.fillStyle = tag; c.fillRect(X + w * 0.2, y + h * 0.3, w * 0.6, 6);
      T(c, wd, X + w / 2, y + h * 0.82, 7 * K, '#fff');
    }
    return n * (w + 1);
  }
  const w = 52 * K, h = 26 * K, y = base - h - 2, n = 1 + (R() * 2 | 0);
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = '#1a1a1a'; c.fillRect(X, y, w, h);
    c.fillStyle = '#f2efe4'; c.fillRect(X + 3, y + 3, w * 0.45, h - 6);
    c.fillStyle = '#c8682a'; c.fillRect(X + w * 0.52, y + 3, w * 0.22, h * 0.5);
    c.fillStyle = '#5a9a3a'; c.fillRect(X + w * 0.76, y + 3, w * 0.2, h * 0.5);
    c.fillStyle = '#e8c040'; c.fillRect(X + w * 0.52, y + h * 0.56, w * 0.44, h * 0.34);
    c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(X, y, w, 3);
  }
  return n * (w + 1);
}
function drawBread(c, x, base, R) {
  const K = Math.max(1, (base - 8) / 42), w = 34 * K, h = 34 * K, y = base - h - 2, n = 1 + (R() * 3 | 0), wd = W_BREAD[R() * W_BREAD.length | 0], col = PAL[R() * PAL.length | 0];
  for (let i = 0; i < n; i++) {
    const X = x + i * (w + 1);
    c.fillStyle = 'rgba(255,255,255,0.5)'; rr(c, X, y, w, h, 6); c.fill();
    c.fillStyle = '#d8a050'; c.beginPath(); c.ellipse(X + w / 2, y + h * 0.6, w * 0.4, h * 0.3, 0, 0, 7); c.fill();
    c.fillStyle = col; c.fillRect(X + 3, y + 3, w - 6, 9 * K);
    T(c, wd, X + w / 2, y + 8 * K, 7 * K, ink(col), { max: w - 8 });
  }
  return n * (w + 1);
}
const DRAW = { snack: drawBag, cup: drawCup, bottle: drawBottle, box: drawBox, can: drawCan, house: drawHouse, bento: drawBento, bread: drawBread };
function paintRow(type, seed, chilled) {
  return (c, w, h) => {
    const R = rng(seed);
    const g = c.createLinearGradient(0, 0, 0, h);
    if (chilled) { g.addColorStop(0, '#3e4a56'); g.addColorStop(1, '#7c8a96'); } else { g.addColorStop(0, '#26282c'); g.addColorStop(1, '#5c6064'); }
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const rail = 16, base = h - rail;
    let x = 2;
    const mix = type === 'mix' ? ['snack', 'box', 'cup', 'can'] : null;
    while (x < w - 10) { const t = mix ? mix[R() * mix.length | 0] : type; x += DRAW[t](c, x, base, R) + 2 + R() * 3; }
    c.fillStyle = '#eceff1'; c.fillRect(0, base, w, rail); c.fillStyle = '#b8bec4'; c.fillRect(0, base, w, 2);
    for (let px = 6; px < w - 34; px += 44 + R() * 34) {
      const yel = R() < 0.3;
      c.fillStyle = yel ? '#ffe23a' : '#ffffff'; c.fillRect(px, base + 3, 32, 11);
      if (yel) { c.fillStyle = '#d0202a'; c.fillRect(px, base + 3, 6, 11); }
      T(c, '¥' + (98 + (R() * 30 | 0) * 10), px + 19, base + 9, 8, yel ? '#c01818' : '#222');
    }
  };
}
function paintFridge(seed, kind) {
  return (c, w, h) => {
    const R = rng(seed);
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#dfe9f2'); g.addColorStop(0.5, '#f8fbff'); g.addColorStop(1, '#dfe9f2');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const rows = 5, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const base = (r + 1) * rh - 12;
      let x = 3;
      while (x < w - 12) {
        const t = kind === 'can' && r > 2 ? 'can' : (kind === 'milk' && r < 2 ? 'box' : 'bottle');
        x += DRAW[t](c, x, base, R, 0.9) + 2;
      }
      c.fillStyle = '#c4ccd4'; c.fillRect(0, base, w, 12); c.fillStyle = '#ffffff'; c.fillRect(0, base, w, 3);
      for (let px = 6; px < w - 28; px += 40 + R() * 20) { c.fillStyle = '#fff'; c.fillRect(px, base + 3, 26, 8); T(c, '¥' + (110 + (R() * 12 | 0) * 10), px + 13, base + 7, 7, '#c01818'); }
    }
    c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillRect(0, 0, 5, h); c.fillRect(w - 5, 0, 5, h);
  };
}
function paintSign(bg, fg, jp, en, o = {}) {
  return (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    if (o.stripe) { c.fillStyle = o.stripe; c.fillRect(0, h - h * 0.14, w, h * 0.14); if (o.stripe2) { c.fillStyle = o.stripe2; c.fillRect(0, h - h * 0.24, w, h * 0.1); } }
    if (o.border) { c.strokeStyle = o.border; c.lineWidth = Math.max(2, h * 0.05); c.strokeRect(c.lineWidth, c.lineWidth, w - c.lineWidth * 2, h - c.lineWidth * 2); }
    T(c, jp, w / 2, h * (en ? 0.4 : 0.5), h * (o.jk || 0.42), fg, { max: w * 0.92, f: o.f });
    if (en) T(c, en, w / 2, h * 0.76, h * 0.16, o.en || fg, { max: w * 0.9, w: '600' });
  };
}

// ═════════════════════════════════════════ geometry builder ═════════════════════════════════════════
let C = null; // current room context
const O = { x: 0, z: 0, c: 1, s: 0, ry: 0 };
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const _c = new THREE.Color();
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler(0, 0, 0, 'YXZ'), _p4 = new THREE.Vector3(), _s4 = new THREE.Vector3();
const _w = { x: 0, y: 0, z: 0 };
let HI = true;

function begin(room, mirror) {
  const sh = room.shell || {}, bb = rooms.bounds(room);
  C = { room, mirror, S: mirror ? 1 : -1, Hw: sh.Hw ?? (bb.u1 - bb.u0) / 2, V1: sh.v1 ?? bb.v1, H: room.h,
    theta: rooms.yawIn(room), L: { main: [], glow: [], hot: [], glass: [], anim: [], steam: [] }, spots: [], peds: 0, cols: [], handles: [] };
  return C;
}
/** Object pose in layout coordinates (u right as you walk in, v into the room), ry in the mesh frame. */
function obj(u, v, ry = 0) { O.x = C.S * u; O.z = v; O.ry = ry; O.c = Math.cos(ry); O.s = Math.sin(ry); }
/** Mesh-frame yaw of a layout direction (du, dv). */
const yawL = (du, dv) => Math.atan2(C.S * du, dv);
/** Object a-coordinate of layout depth v, for objects turned ±90° (their x axis runs along v). */
const A = v => (O.z - v) / O.s;
function put(list, g, a, y, b, ry = 0, rx = 0, sx = 1, sy = 1, sz = 1) {
  _p4.set(O.x + a * O.c + b * O.s, y, O.z - a * O.s + b * O.c);
  _q4.setFromEuler(_e4.set(rx, O.ry + ry, 0, 'YXZ'));
  _s4.set(sx, sy, sz);
  g.applyMatrix4(_m4.compose(_p4, _q4, _s4));
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  C.L[list].push(g);
}
function faceUV(g, o) {
  const uv = g.attributes.uv, ca = g.attributes.color;
  for (let fi = 0; fi < 6; fi++) {
    const sp = o ? (o[KEYS[fi]] !== undefined ? o[KEYS[fi]] : o.all) : undefined;
    let cl = null, col = null;
    if (Array.isArray(sp)) { cl = sp[0]; col = sp[1]; } else if (sp) cl = sp;
    for (let k = fi * 4; k < fi * 4 + 4; k++) {
      if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0));
      else uv.setXY(k, WU, WV);
      if (col != null) { _c.set(col); ca.setXYZ(k, _c.r, _c.g, _c.b); }
    }
  }
}
function whole(g, cl) {
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) {
    if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV);
  }
}
/** Box in object coordinates: (a, b) centre on the floor plan, y0 bottom; faces {px,nx,py,ny,pz,nz,all: cell | [cell, colour]}. pz = front. */
function box(list, a, y0, b, w, h, d, col, o = null) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, o);
  put(list, g, a, y0 + h / 2, b, o && o.ry || 0, o && o.rx || 0);
}
function cyl(list, a, y0, b, rt, rb, h, seg, col, o = null) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!(o && o.open)); tint(g, col); whole(g, o && o.cell);
  put(list, g, a, y0 + h / 2, b, o && o.ry || 0, o && o.rx || 0);
}
function sph(list, a, y, b, r, col, sx = 1, sy = 1, sz = 1, det = 1) {
  const g = new THREE.IcosahedronGeometry(r, det); tint(g, col); whole(g, null);
  put(list, g, a, y, b, 0, 0, sx, sy, sz);
}
function quad(list, a, y, b, w, h, cl, col = '#ffffff', ry = 0, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col); whole(g, cl);
  put(list, g, a, y, b, ry, rx);
}
// world helpers (object coords → world)
function ow(a, b) {
  const x = O.x + a * O.c + b * O.s, z = O.z - a * O.s + b * O.c; // mesh frame
  const u = x / C.S;
  return rooms.toWorld(C.room, C.mirror ? -u : u, z, _w);
}
function osolid(a0, a1, b0, b1, h) {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const [a, b] of [[a0, b0], [a1, b0], [a0, b1], [a1, b1]]) { const p = ow(a, b); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  C.cols.push(addBox(x0, z0, x1, z1, h, 'furniture'));
}
function ocirc(a, b, r, h) { const p = ow(a, b); C.cols.push(addCircle(p.x, p.z, r, h, 'furniture')); }
function oyaw(da, db) { const lx = da * O.c + db * O.s, lz = -da * O.s + db * O.c; return C.theta + Math.atan2(lx, lz); }
function ospot(kind, a, b, da, db, label, jp, r = 1.0) {
  const p = ow(a, b);
  const s = addSpot({ kind, room: C.room.id, x: p.x, z: p.z, y: C.room.y, yaw: oyaw(da, db), r, label, jp });
  C.spots.push(s); return s;
}
function operson(a, b, da, db, opts, coll = true) {
  const p = ow(a, b), x = p.x, z = p.z;
  let h = null;
  try { h = peds.spawnStatic?.(x, z, oyaw(da, db), { y: C.room.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { C.peds++; C.handles.push(h); if (coll && opts.pose !== 'counter') C.cols.push(addCircle(x, z, 0.24, 1.7, 'static-ped')); }
  return h;
}
function finish(room) {
  const g = rooms.group(room), Lk = C.L, kind = room.kind;
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.62 }),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: kind === 'konbini' ? 0.95 : 0.85, roughness: 0.5 }),
    hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.4, roughness: 0.5 }),
    glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0.1, glow: 0.04 }),
    anim: SCREEN_TEX ? rooms.litMat(0xffffff, { kind, map: SCREEN_TEX, vertexColors: true, glow: 1.25, roughness: 0.4 }) : null,
    steam: STEAM_MAT,
  };
  let calls = 0, tris = 0;
  const meshes = [];
  for (const k of ['main', 'glow', 'hot', 'anim', 'glass', 'steam']) {
    if (!Lk[k].length || !mats[k]) continue;
    let geo;
    try { geo = mergeAll(Lk[k]); } catch (e) { console.warn('[interiors_a] merge ' + k, e); continue; }
    const m = new THREE.Mesh(geo, mats[k]);
    m.position.set(rooms.toWorld(room, 0, 0, _w).x, room.y, _w.z); m.rotation.y = C.theta;
    m.name = room.id + '-' + k; rooms.prep(m);
    if (k === 'glass' || k === 'steam') m.renderOrder = 2;
    if (k === 'steam') m.layers.set(0);
    g.add(m); meshes.push(m);
    calls++; tris += geo.attributes.position.count / 3;
  }
  STATS[room.id] = { calls, tris: Math.round(tris), spots: C.spots.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)}`), peds: C.peds };
  FURNISHED.push(room.id);
  return { group: g, meshes };
}
function mergeAll(list) {
  // merge non-indexed geometries with position/normal/uv/color into one
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), Cc = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3);
    U.set(g.attributes.uv.array, o * 2); Cc.set(g.attributes.color.array, o * 3);
    o += c; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2)); geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}

// shared bits
function ceilingStrips(us, v0, v1, seg = 1.2, gap = 0.3) {
  const H = C.H;
  for (const u of us) {
    for (let v = v0; v + seg <= v1 + 0.01; v += seg + gap) {
      obj(u, v + seg / 2, 0);
      box('main', 0, H - 0.07, 0, 0.2, 0.06, seg, '#e8ecee');
      box('hot', 0, H - 0.085, 0, 0.13, 0.016, seg - 0.04, '#f4f8ff');
    }
  }
}

// ═════════════════════════════════════════ animated textures ═════════════════════════════════════════
let SCREEN_TEX = null, STEAM_TEX = null, STEAM_MAT = null;
function makeScreens() {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d'), N = 128;
  for (let g = 0; g < 4; g++) for (let f = 0; f < 4; f++) {
    const X = g * N, Y = f * N;
    c.save(); c.beginPath(); c.rect(X, Y, N, N); c.clip(); c.translate(X, Y);
    const R = rng(g * 31 + 7);
    if (g === 0) { // space shooter
      c.fillStyle = '#05040e'; c.fillRect(0, 0, N, N);
      for (let i = 0; i < 40; i++) { const sx = R() * N, sy = (R() * N + f * 10) % N; c.fillStyle = i % 3 ? '#8888aa' : '#ffffff'; c.fillRect(sx, sy, 2, 2); }
      for (let i = 0; i < 6; i++) { const ex = 14 + i * 18 + Math.sin(f * 1.6 + i) * 6, ey = 22 + (i % 2) * 14 + f * 2; c.fillStyle = ['#ff4a8a', '#ffd23a', '#4af0ff'][i % 3]; c.fillRect(ex, ey, 10, 7); c.fillRect(ex - 3, ey + 4, 3, 4); c.fillRect(ex + 10, ey + 4, 3, 4); }
      const px = 40 + f * 12; c.fillStyle = '#7cf0ff'; c.fillRect(px, 104, 14, 8); c.fillRect(px + 5, 98, 4, 6);
      c.fillStyle = '#ffffff'; c.fillRect(px + 6, 86 - f * 8, 2, 8);
      T(c, 'SCORE ' + (1200 + f * 150), 34, 8, 8, '#ffffff', { a: 'center', f: 'monospace' });
    } else if (g === 1) { // racer
      const sky = c.createLinearGradient(0, 0, 0, 56); sky.addColorStop(0, '#1a0a3a'); sky.addColorStop(1, '#e05a8a');
      c.fillStyle = sky; c.fillRect(0, 0, N, 56);
      c.fillStyle = '#ffcf5a'; c.beginPath(); c.arc(64, 54, 16, Math.PI, 0); c.fill();
      c.fillStyle = '#160a24'; c.fillRect(0, 56, N, 72);
      c.fillStyle = '#3a3a48'; c.beginPath(); c.moveTo(58, 56); c.lineTo(70, 56); c.lineTo(124, N); c.lineTo(4, N); c.closePath(); c.fill();
      for (let k = 0; k < 5; k++) { const t = ((k + f * 0.25) % 5) / 5, y = 56 + t * t * 72, w = 1 + t * 6; c.fillStyle = '#ffffff'; c.fillRect(64 - w / 2, y, w, 2 + t * 6); }
      for (let k = 0; k < 6; k++) { const t = ((k + f * 0.25) % 6) / 6, y = 56 + t * t * 72; c.fillStyle = k % 2 ? '#ff3a5a' : '#ffffff'; c.fillRect(60 - t * 58, y, 3 + t * 6, 2 + t * 5); c.fillRect(66 + t * 56, y, 3 + t * 6, 2 + t * 5); }
      c.fillStyle = '#ff3a3a'; c.fillRect(48 + Math.sin(f * 1.5) * 6, 100, 32, 14); c.fillStyle = '#ffd23a'; c.fillRect(50 + Math.sin(f * 1.5) * 6, 110, 6, 3); c.fillRect(72 + Math.sin(f * 1.5) * 6, 110, 6, 3);
      T(c, (180 + f * 9) + 'km/h', 100, 10, 9, '#7cf0ff', { f: 'monospace' });
    } else if (g === 2) { // ninja platformer
      c.fillStyle = '#1a2a5a'; c.fillRect(0, 0, N, N);
      c.fillStyle = '#f2e8b0'; c.beginPath(); c.arc(100, 24, 12, 0, 7); c.fill();
      c.fillStyle = '#0e1630'; for (let i = 0; i < 8; i++) c.fillRect(i * 18 - (f * 4) % 18, 70 - (i % 3) * 10, 16, 60);
      c.fillStyle = '#8a5a2a'; for (let i = 0; i < 10; i++) { c.fillRect(i * 16 - (f * 4) % 16, 108, 15, 20); c.fillStyle = i % 2 ? '#8a5a2a' : '#a06a34'; }
      const jy = [0, -10, -16, -8][f]; c.fillStyle = '#222'; c.fillRect(40, 90 + jy, 12, 18); c.fillStyle = '#f0f0f0'; c.fillRect(42, 92 + jy, 8, 4);
      c.fillStyle = '#e83a3a'; c.fillRect(38, 94 + jy, 3, 2);
      c.fillStyle = '#ffd23a'; for (let i = 0; i < 4; i++) c.fillRect(64 + i * 14 - f * 3, 76, 5, 5);
      T(c, 'ネコ忍者', 30, 10, 10, '#ffffff');
    } else { // falling blocks
      c.fillStyle = '#0c0c18'; c.fillRect(0, 0, N, N);
      c.strokeStyle = '#3a3a6a'; c.lineWidth = 2; c.strokeRect(34, 6, 60, 116);
      const cols = ['#ff4a4a', '#4aff8a', '#4a8aff', '#ffd23a', '#d24aff'];
      for (let yy = 0; yy < 5; yy++) for (let xx = 0; xx < 6; xx++) if (R() < 0.8) { c.fillStyle = cols[(xx + yy) % 5]; c.fillRect(35 + xx * 10, 112 - yy * 10, 9, 9); }
      c.fillStyle = cols[f % 5]; const fy = 14 + f * 14; c.fillRect(55, fy, 9, 9); c.fillRect(65, fy, 9, 9); c.fillRect(65, fy + 10, 9, 9); c.fillRect(75, fy + 10, 9, 9);
      T(c, 'LINES', 112, 20, 8, '#fff', { f: 'monospace' }); T(c, String(12 + f), 112, 32, 10, '#ffd23a', { f: 'monospace' });
    }
    // scanlines
    c.fillStyle = 'rgba(0,0,0,0.18)'; for (let y = 0; y < N; y += 3) c.fillRect(0, y, N, 1);
    c.restore();
  }
  SCREEN_TEX = new THREE.CanvasTexture(cv); SCREEN_TEX.colorSpace = THREE.SRGBColorSpace;
  SCREEN_TEX.wrapS = SCREEN_TEX.wrapT = THREE.RepeatWrapping; SCREEN_TEX.anisotropy = 4;
}
function screenCell(game) { const N = 0.25; return { u0: game * N + 0.002, u1: (game + 1) * N - 0.002, v0: 0.75 + 0.002, v1: 1 - 0.002 }; }
function makeSteam() {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 256;
  const c = cv.getContext('2d'), R = rng(99);
  for (let i = 0; i < 26; i++) {
    const x = 32 + (R() - 0.5) * 26, y = R() * 256, r = 9 + R() * 14;
    for (const oy of [-256, 0, 256]) {
      const g = c.createRadialGradient(x, y + oy, 0, x, y + oy, r); g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(x - r, y + oy - r, r * 2, r * 2);
    }
  }
  // fade to the sides
  const fg = c.createLinearGradient(0, 0, 64, 0); fg.addColorStop(0, 'rgba(0,0,0,1)'); fg.addColorStop(0.3, 'rgba(0,0,0,0)'); fg.addColorStop(0.7, 'rgba(0,0,0,0)'); fg.addColorStop(1, 'rgba(0,0,0,1)');
  c.globalCompositeOperation = 'destination-out'; c.fillStyle = fg; c.fillRect(0, 0, 64, 256);
  STEAM_TEX = new THREE.CanvasTexture(cv); STEAM_TEX.colorSpace = THREE.SRGBColorSpace; STEAM_TEX.wrapS = STEAM_TEX.wrapT = THREE.RepeatWrapping;
  STEAM_MAT = new THREE.MeshBasicMaterial({ map: STEAM_TEX, transparent: true, depthWrite: false, opacity: 0.55, side: THREE.DoubleSide, vertexColors: true, color: 0xfff4e8 });
}

// ═════════════════════════════════════════ atlas contents ═════════════════════════════════════════
function paintAtlas(rlist) {
  AC = document.createElement('canvas'); AC.width = AS; AC.height = AS; AX = AC.getContext('2d');
  AX.fillStyle = '#808080'; AX.fillRect(0, 0, AS, AS);
  const wc = cell('white', 12, 12, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  // ── 512-tall row: fridges, crane backs, ticket machine, mirror
  cell('fridge0', 256, 512, paintFridge(11, 'tea'));
  cell('fridge1', 256, 512, paintFridge(23, 'can'));
  cell('fridge2', 256, 512, paintFridge(37, 'milk'));
  cell('mirror', 128, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#9aa6ae'); g.addColorStop(0.35, '#e6eef2'); g.addColorStop(0.5, '#b8c4ca'); g.addColorStop(0.75, '#dfe8ec'); g.addColorStop(1, '#8a969e');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(60,50,40,0.35)'; c.fillRect(0, h * 0.78, w, h * 0.22); // reflected floor
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.save(); c.translate(w * 0.3, 0); c.rotate(0.25); c.fillRect(0, 0, 10, h * 1.2); c.fillRect(22, 0, 4, h * 1.2); c.restore();
  });
  cell('ticket', 192, 512, (c, w, h) => {
    c.fillStyle = '#d8dadc'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#2a2c30'; c.fillRect(8, 8, w - 16, 40); T(c, '食券 TICKETS', w / 2, 28, 18, '#ffd23a');
    const items = [['醤油', '850'], ['味噌', '900'], ['塩', '850'], ['豚骨', '900'], ['つけ麺', '950'], ['特製', '1150'], ['餃子', '350'], ['ライス', '150'], ['替玉', '100'], ['味玉', '120'], ['チャーシュー', '300'], ['ウーロン茶', '200']];
    items.forEach((it, i) => {
      const x = 10 + (i % 3) * 58, y = 60 + Math.floor(i / 3) * 62;
      c.fillStyle = i < 6 ? '#f4f0e0' : '#e0ecf4'; c.fillRect(x, y, 54, 54);
      c.fillStyle = '#c8282a'; c.fillRect(x, y, 54, 6);
      T(c, it[0], x + 27, y + 24, 13, '#222', { max: 50 }); T(c, it[1], x + 27, y + 44, 12, '#c8282a');
      c.fillStyle = '#7ad04a'; c.fillRect(x + 44, y + 46, 7, 5);
    });
    c.fillStyle = '#2a2c30'; c.fillRect(20, 320, 60, 14); c.fillRect(110, 320, 60, 30); T(c, '¥', 50, 346, 14, '#333'); T(c, '紙幣', 140, 362, 11, '#333');
    c.fillStyle = '#1a1a1a'; c.fillRect(30, 400, w - 60, 24); T(c, 'おつり・食券', w / 2, 440, 12, '#333');
    c.fillStyle = '#9aa0a4'; c.fillRect(0, h - 40, w, 40);
  });
  cell('crane0', 256, 512, (c, w, h) => { // crane cabinet front (lower) + back panel (upper half)
    const g = c.createLinearGradient(0, 0, 0, h / 2); g.addColorStop(0, '#2a0a4a'); g.addColorStop(1, '#8a2aa8');
    c.fillStyle = g; c.fillRect(0, 0, w, h / 2);
    const R = rng(5); for (let i = 0; i < 40; i++) { c.fillStyle = ['#ffd23a', '#ff8ad8', '#7cf0ff', '#ffffff'][i % 4]; const x = R() * w, y = R() * h / 2, s = 2 + R() * 5; c.fillRect(x, y, s, s); }
    T(c, '★ GET! ★', w / 2, h * 0.12, 28, '#ffffff');
    // lower: cabinet front
    c.fillStyle = '#f4f2f8'; c.fillRect(0, h / 2, w, h / 2);
    c.fillStyle = '#e83a9a'; c.fillRect(0, h / 2, w, 30);
    c.fillStyle = '#2a2a34'; rr(c, 20, h / 2 + 50, 110, 60, 8); c.fill();
    c.fillStyle = '#ff3a5a'; c.beginPath(); c.arc(50, h / 2 + 80, 16, 0, 7); c.fill(); c.fillStyle = '#3a8aff'; c.beginPath(); c.arc(100, h / 2 + 80, 16, 0, 7); c.fill();
    c.fillStyle = '#ffd23a'; c.fillRect(160, h / 2 + 56, 60, 40); T(c, '¥100', 190, h / 2 + 76, 16, '#222');
    c.fillStyle = '#111'; rr(c, 140, h / 2 + 130, 100, 90, 6); c.fill(); T(c, '景品口', 190, h / 2 + 236, 13, '#555');
    T(c, '1PLAY ¥100 · 6PLAY ¥500', w / 2, h - 20, 13, '#c82a8a');
  });
  // ── 256-tall row
  cell('cabFront', 128, 256, (c, w, h) => {
    c.fillStyle = '#16161e'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#2c2c38'; c.fillRect(30, 40, 68, 90); c.fillStyle = '#ffd23a'; c.fillRect(44, 60, 14, 22); c.fillRect(70, 60, 14, 22);
    T(c, '100', 51, 96, 10, '#ffd23a'); T(c, '100', 77, 96, 10, '#ffd23a');
    c.fillStyle = '#e83a3a'; c.fillRect(56, 104, 16, 4);
    c.fillStyle = '#20202a'; c.fillRect(10, 170, w - 20, 70);
    for (let i = 0; i < 6; i++) { c.fillStyle = '#2e2e3a'; c.fillRect(14, 176 + i * 10, w - 28, 4); }
  });
  cell('cabPanel', 256, 128, (c, w, h) => {
    c.fillStyle = '#1a1a26'; c.fillRect(0, 0, w, h);
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#3a1a5a'); g.addColorStop(1, '#1a3a6a'); c.fillStyle = g; c.fillRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#111'; c.beginPath(); c.arc(60, 64, 22, 0, 7); c.fill(); c.fillStyle = '#e83a3a'; c.beginPath(); c.arc(60, 64, 12, 0, 7); c.fill();
    [['#ff3a5a', 130, 50], ['#ffd23a', 170, 44], ['#3aff8a', 210, 50], ['#3a8aff', 130, 88], ['#ff8a3a', 170, 82], ['#d23aff', 210, 88]].forEach(([col, x, y]) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, 12, 0, 7); c.fill(); c.fillStyle = 'rgba(255,255,255,0.4)'; c.beginPath(); c.arc(x - 3, y - 3, 4, 0, 7); c.fill(); });
  });
  cell('cabSide', 128, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0a14'); g.addColorStop(1, '#1a1030'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#ff3ab0'; c.lineWidth = 6; c.beginPath(); c.moveTo(0, 60); c.lineTo(w, 20); c.stroke();
    c.strokeStyle = '#3ae8ff'; c.lineWidth = 4; c.beginPath(); c.moveTo(0, 90); c.lineTo(w, 50); c.stroke();
    c.fillStyle = '#ffd23a'; c.beginPath(); c.moveTo(20, 200); c.lineTo(60, 150); c.lineTo(100, 210); c.closePath(); c.fill();
  });
  for (let i = 0; i < 4; i++) cell('gacha' + i, 128, 256, (c, w, h) => {
    const cols = ['#e83a3a', '#3a8aff', '#ffd23a', '#3ac88a'], col = cols[i];
    c.fillStyle = col; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f4f4f4'; rr(c, 10, 10, w - 20, 120, 10); c.fill(); // capsule window
    const R = rng(40 + i); for (let k = 0; k < 18; k++) { const x = 22 + R() * 84, y = 22 + R() * 96; c.fillStyle = PAL[R() * 8 | 0]; c.beginPath(); c.arc(x, y, 11, Math.PI, 0); c.fill(); c.fillStyle = 'rgba(255,255,255,0.85)'; c.beginPath(); c.arc(x, y, 11, 0, Math.PI); c.fill(); }
    c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(16, 14, 8, 110);
    c.fillStyle = '#ffffff'; c.fillRect(14, 138, w - 28, 50); T(c, ['ねこ部', 'ちび怪獣', 'ミニ寿司', '夜行カー'][i], w / 2, 156, 15, '#222'); T(c, '200円', w / 2, 177, 13, col);
    c.fillStyle = '#d0d4d8'; c.beginPath(); c.arc(w / 2, 214, 18, 0, 7); c.fill(); c.fillStyle = '#888'; c.fillRect(w / 2 - 14, 211, 28, 6);
    c.fillStyle = '#222'; c.fillRect(w / 2 - 22, 238, 44, 14);
  });
  cell('change', 128, 256, (c, w, h) => {
    c.fillStyle = '#e8eaec'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a5fb0'; c.fillRect(0, 0, w, 56);
    T(c, '両替機', w / 2, 22, 20, '#fff'); T(c, 'CHANGE', w / 2, 44, 12, '#ffd23a');
    c.fillStyle = '#222'; c.fillRect(24, 76, 80, 16); T(c, '¥1000 → ¥100×10', w / 2, 108, 10, '#333');
    c.fillStyle = '#3a3a3a'; c.fillRect(30, 170, 68, 50); c.fillStyle = '#7ad04a'; c.fillRect(56, 130, 16, 8);
  });
  cell('booth', 256, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); for (let i = 0; i <= 10; i++) g.addColorStop(i / 10, i % 2 ? '#e86ab8' : '#f48ad0');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    T(c, '撮影ブース', w / 2, 60, 34, '#ffffff'); T(c, 'PHOTO BOOTH · 400円', w / 2, 100, 16, '#fff6a0');
    c.fillStyle = 'rgba(255,255,255,0.9)'; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(40 + i * 58, 170, 18, 0, 7); c.fill(); }
  });
  cell('prizes', 512, 256, (c, w, h) => {
    c.fillStyle = '#20182a'; c.fillRect(0, 0, w, h);
    const R = rng(77);
    for (let r = 0; r < 3; r++) {
      const base = (r + 1) * (h / 3) - 8; let x = 4;
      while (x < w - 30) {
        if (R() < 0.5) { const s = 24 + R() * 18, col = PAL[R() * 9 | 0]; c.fillStyle = col; c.beginPath(); c.arc(x + s / 2, base - s / 2, s / 2, 0, 7); c.fill(); c.beginPath(); c.arc(x + s * 0.2, base - s * 0.95, s * 0.18, 0, 7); c.arc(x + s * 0.8, base - s * 0.95, s * 0.18, 0, 7); c.fill(); c.fillStyle = '#111'; c.fillRect(x + s * 0.32, base - s * 0.6, 3, 3); c.fillRect(x + s * 0.62, base - s * 0.6, 3, 3); x += s + 4; }
        else { const bw = 26 + R() * 20, bh = 40 + R() * 30, col = PAL[R() * 12 | 0]; c.fillStyle = col; c.fillRect(x, base - bh, bw, bh); c.fillStyle = 'rgba(255,255,255,0.7)'; c.fillRect(x + 4, base - bh + 8, bw - 8, bh * 0.5); c.fillStyle = PAL[R() * 6 | 0]; c.fillRect(x + 8, base - bh + 12, bw - 16, bh * 0.3); x += bw + 4; }
      }
      c.fillStyle = '#c8ccd0'; c.fillRect(0, base, w, 8);
    }
  });
  cell('plushTop', 256, 256, (c, w, h) => {
    c.fillStyle = '#f4d8e8'; c.fillRect(0, 0, w, h);
    const R = rng(91); for (let i = 0; i < 60; i++) { const x = R() * w, y = R() * h, s = 14 + R() * 22, col = PAL[R() * 12 | 0]; c.fillStyle = col; c.beginPath(); c.arc(x, y, s, 0, 7); c.fill(); c.fillStyle = 'rgba(255,255,255,0.25)'; c.beginPath(); c.arc(x - s * 0.3, y - s * 0.3, s * 0.3, 0, 7); c.fill(); }
  });
  cell('poster0', 128, 256, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#1a0a3a'); g.addColorStop(1, '#e83a8a'); c.fillStyle = g; c.fillRect(0, 0, w, h); T(c, '新台入荷', w / 2, 40, 24, '#ffd23a'); T(c, 'NEW GAMES', w / 2, 70, 14, '#fff'); c.fillStyle = '#7cf0ff'; c.beginPath(); c.moveTo(64, 100); c.lineTo(110, 200); c.lineTo(18, 200); c.closePath(); c.fill(); T(c, '夜行レーサー', w / 2, 230, 15, '#fff'); });
  cell('poster1', 128, 256, (c, w, h) => { c.fillStyle = '#f4efe2'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8282a'; c.fillRect(0, 0, w, 50); T(c, '替玉', w / 2, 28, 28, '#fff', { f: JP_SERIF }); VT(c, '一玉無料', w / 2, 66, 28, '#222', { f: JP_SERIF }); T(c, '学生さん限定', w / 2, 228, 12, '#c8282a'); });
  cell('poster2', 128, 256, (c, w, h) => { c.fillStyle = '#d8d2c8'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a2a2a'; c.fillRect(30, 40, 68, 150); c.fillStyle = '#b8462a'; c.fillRect(30, 70, 68, 70); c.fillStyle = '#e8dcc8'; c.beginPath(); c.arc(64, 30, 16, 0, 7); c.fill(); T(c, 'AW · 秋冬', w / 2, 214, 15, '#222', { w: '300' }); T(c, 'NEW ARRIVALS', w / 2, 236, 10, '#555', { w: '300' }); });
  cell('poster3', 128, 256, (c, w, h) => { c.fillStyle = '#ffe23a'; c.fillRect(0, 0, w, h); T(c, 'ポイント', w / 2, 50, 20, '#c8282a'); T(c, '2倍', w / 2, 110, 54, '#c8282a'); T(c, '毎週金曜日', w / 2, 170, 15, '#222'); T(c, 'DOUBLE POINTS FRI', w / 2, 200, 9, '#222'); });
  cell('curtain', 128, 256, (c, w, h) => { for (let x = 0; x < w; x++) { const k = 0.7 + 0.3 * Math.sin(x / w * Math.PI * 7); c.fillStyle = `rgb(${(90 * k) | 0},${(84 * k) | 0},${(76 * k) | 0})`; c.fillRect(x, 0, 1, h); } });
  cell('menuWall', 512, 256, (c, w, h) => { // ramen wooden plaques
    c.fillStyle = '#3a2618'; c.fillRect(0, 0, w, h);
    const it = [['醤油らーめん', '850'], ['味噌らーめん', '900'], ['塩らーめん', '850'], ['豚骨らーめん', '900'], ['つけ麺', '950'], ['餃子', '350'], ['ライス', '150'], ['替玉', '100']];
    it.forEach((m, i) => { const x = 4 + i * 63; c.fillStyle = i % 2 ? '#d8b888' : '#e4c89a'; c.fillRect(x, 6, 58, h - 12); c.fillStyle = 'rgba(80,50,20,0.15)'; for (let k = 0; k < 6; k++) c.fillRect(x, 6 + k * 40 + (i * 7) % 20, 58, 2); VT(c, m[0], x + 29, 12, m[0].length > 5 ? 24 : 28, '#1a1008', { f: JP_SERIF }); T(c, m[1], x + 29, h - 26, 18, '#a8181a', { f: JP_SERIF }); });
  });
  cell('noren', 256, 128, (c, w, h) => {
    c.fillStyle = '#1c2a4a'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.05)'; for (let x = 0; x < w; x += 4) c.fillRect(x, 0, 1, h);
    const rm = rlist.find(r => r.kind === 'ramen');
    const t = ['ら', 'ー', 'め', 'ん']; t.forEach((s, i) => T(c, s, w * (i + 0.5) / 4, h * 0.5, 56, '#f4ecdc', { f: JP_SERIF }));
    T(c, (rm && rm.name) || 'RAMEN', w / 2, h - 10, 11, '#e0b060', { w: '600' });
  });
  cell('mags', 512, 128, (c, w, h) => {
    c.fillStyle = '#2a2c30'; c.fillRect(0, 0, w, h);
    const R = rng(13), tt = ['週刊 夜行', 'MONTHLY CAR', 'まんが王', 'TOKYO STYLE', '釣り人', 'ゲーム通信', '月刊 麺', 'NIGHT RUN', '料理帖', 'たび路'];
    for (let i = 0; i < 10; i++) {
      const x = 2 + i * 51, col = PAL[R() * PAL.length | 0];
      c.fillStyle = col; c.fillRect(x, 4, 48, h - 8);
      c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(x + 4, 30, 40, 54);
      c.fillStyle = PAL[R() * 9 | 0]; c.beginPath(); c.arc(x + 24, 56, 14, 0, 7); c.fill();
      T(c, tt[i], x + 24, 16, 10, ink(col), { max: 44 }); T(c, '¥' + (380 + (R() * 30 | 0) * 10), x + 24, h - 18, 9, ink(col));
    }
  });
  cell('hotcase', 256, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#fff2c8'); g.addColorStop(1, '#e8b860'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    const R = rng(3), nm = ['からあげ', 'コロッケ', 'ポテト', '焼き鳥'];
    for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) {
      const x = 8 + k * 62, y = 12 + r * 58;
      for (let i = 0; i < 4; i++) { c.fillStyle = ['#c87a2a', '#d89a3a', '#e8c050', '#8a4a1a'][k]; c.beginPath(); c.ellipse(x + 12 + (i % 2) * 22, y + 12 + (i >> 1) * 14, 11, 7, R(), 0, 7); c.fill(); }
      c.fillStyle = '#fff'; c.fillRect(x, y + 36, 52, 14); T(c, nm[k] + ' ' + (150 + k * 30), x + 26, y + 43, 8, '#c01818', { max: 50 });
    }
  });
  cell('steamer', 128, 128, (c, w, h) => {
    c.fillStyle = '#f0f4f4'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) { const x = 24 + (i % 3) * 40, y = 34 + (i / 3 | 0) * 50; c.fillStyle = '#fbfaf4'; c.beginPath(); c.arc(x, y, 17, 0, 7); c.fill(); c.strokeStyle = '#d8d2c0'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y - 4, 6, 0, 7); c.stroke(); }
    c.fillStyle = '#c8282a'; c.fillRect(0, h - 18, w, 18); T(c, '肉まん ¥130', w / 2, h - 9, 11, '#fff');
  });
  cell('coffee', 128, 256, (c, w, h) => {
    c.fillStyle = '#2a2420'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8a070'; c.fillRect(0, 0, w, 40);
    T(c, '珈琲', w / 2, 20, 20, '#2a1a10', { f: JP_SERIF });
    c.fillStyle = '#111'; c.fillRect(14, 54, w - 28, 40); T(c, 'HOT ¥110 · ICE ¥150', w / 2, 74, 9, '#7cf0ff');
    [['R', '#e8e0d0'], ['L', '#e8e0d0'], ['ICE', '#9ad0ff']].forEach((b, i) => { c.fillStyle = b[1]; c.fillRect(14 + i * 36, 104, 30, 22); T(c, b[0], 29 + i * 36, 115, 10, '#222'); });
    c.fillStyle = '#0c0c0c'; c.fillRect(24, 150, w - 48, 90); c.fillStyle = '#555'; c.fillRect(54, 150, 20, 18);
  });
  cell('atm', 128, 256, (c, w, h) => {
    c.fillStyle = '#d8dde2'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a7a5a'; c.fillRect(0, 0, w, 46);
    T(c, 'ほしぞら銀行', w / 2, 16, 12, '#fff'); T(c, 'ATM 24h', w / 2, 34, 14, '#ffd23a');
    c.fillStyle = '#0e2a3a'; c.fillRect(16, 60, w - 32, 70); T(c, 'いらっしゃいませ', w / 2, 90, 10, '#7cf0ff'); T(c, 'WELCOME', w / 2, 108, 9, '#7cf0ff');
    c.fillStyle = '#333'; c.fillRect(20, 150, 40, 8); c.fillRect(70, 150, 40, 8); c.fillRect(30, 190, 68, 12);
  });
  cell('copier', 128, 128, (c, w, h) => { c.fillStyle = '#ececea'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a5fb0'; c.fillRect(0, 0, w, 28); T(c, 'マルチコピー', w / 2, 14, 13, '#fff'); c.fillStyle = '#123'; c.fillRect(10, 40, 70, 44); T(c, 'COPY · PRINT', 45, 62, 8, '#7cf0ff'); for (let i = 0; i < 9; i++) { c.fillStyle = '#9aa'; c.fillRect(88 + (i % 3) * 12, 40 + (i / 3 | 0) * 12, 9, 9); } c.fillStyle = '#8a8e92'; c.fillRect(0, 100, w, 28); });
  cell('till', 64, 64, (c, w, h) => { c.fillStyle = '#0e2030'; c.fillRect(0, 0, w, h); c.fillStyle = '#7cf0ff'; T(c, '¥ 0', w / 2, 20, 14, '#7cf0ff'); c.fillStyle = '#2a8a5a'; c.fillRect(6, 36, 24, 20); c.fillStyle = '#c8682a'; c.fillRect(34, 36, 24, 20); });
  cell('basket', 128, 64, (c, w, h) => { c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, h); c.fillStyle = '#7a1018'; for (let x = 4; x < w; x += 10) for (let y = 10; y < h - 6; y += 10) c.fillRect(x, y, 6, 6); });
  cell('icecream', 256, 128, (c, w, h) => { c.fillStyle = '#eaf4ff'; c.fillRect(0, 0, w, h); const R = rng(8); for (let i = 0; i < 40; i++) { const x = R() * w, y = R() * h, col = PAL[R() * 12 | 0]; c.fillStyle = col; c.fillRect(x, y, 22, 14); c.fillStyle = '#fff'; c.fillRect(x + 3, y + 3, 10, 4); } });
  cell('cards', 256, 128, (c, w, h) => { c.fillStyle = '#202024'; c.fillRect(0, 0, w, h); const R = rng(21); for (let i = 0; i < 16; i++) { const x = 6 + (i % 8) * 31, y = 6 + (i / 8 | 0) * 60, col = PAL[R() * 9 | 0]; c.fillStyle = col; rr(c, x, y, 27, 52, 3); c.fill(); c.fillStyle = 'rgba(255,255,255,0.8)'; c.fillRect(x + 4, y + 30, 19, 8); T(c, ['GIFT', 'GAME', 'MUSIC', 'POINT'][i % 4], x + 13, y + 14, 6, ink(col)); } });
  cell('stack', 256, 64, (c, w, h) => { const R = rng(4); for (let y = 0; y < h; y += 8) { c.fillStyle = '#d8d4cc'; c.fillRect(0, y, w, 8); c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(0, y + 6, w, 2); } });
  // signs and banners
  const k1 = rlist.find(r => r.id === 'konbini-1') || rlist.find(r => r.kind === 'konbini'), k2 = rlist.filter(r => r.kind === 'konbini')[1];
  cell('kname0', 256, 64, paintSign('#f4f6f2', '#17703c', (k1 && k1.jp) || 'ほしマート', (k1 && k1.name) || 'HOSHI MART', { stripe: '#1f8a4c', stripe2: '#f0a419', en: '#d0522a' }));
  cell('kname1', 256, 64, paintSign('#f4f2ee', '#2a4f9a', (k2 && k2.jp) || 'ことりマート', (k2 && k2.name) || 'KOTORI MART', { stripe: '#2a5fb0', stripe2: '#d23a3a', en: '#c8323a' }));
  cell('kcounter0', 256, 64, (c, w, h) => { c.fillStyle = '#f2f2ee'; c.fillRect(0, 0, w, h); c.fillStyle = '#1f8a4c'; c.fillRect(0, h * 0.62, w, h * 0.2); c.fillStyle = '#f0a419'; c.fillRect(0, h * 0.82, w, h * 0.1); T(c, 'レジ · REGISTER', w / 2, h * 0.32, 15, '#17703c'); });
  cell('kcounter1', 256, 64, (c, w, h) => { c.fillStyle = '#f2f0ec'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a5fb0'; c.fillRect(0, h * 0.62, w, h * 0.2); c.fillStyle = '#d23a3a'; c.fillRect(0, h * 0.82, w, h * 0.1); T(c, 'レジ · REGISTER', w / 2, h * 0.32, 15, '#2a4f9a'); });
  cell('bOden', 192, 96, paintSign('#c8282a', '#ffffff', 'おでん 始めました', 'ODEN IS BACK', { jk: 0.3, border: '#ffd23a' }));
  cell('bNiku', 192, 96, paintSign('#ffffff', '#c8282a', '肉まん ¥130', 'STEAMED BUNS', { jk: 0.32, border: '#c8282a' }));
  cell('bNew', 192, 96, paintSign('#ffd23a', '#c8282a', '新発売', 'NEW!', { jk: 0.44 }));
  cell('bCoffee', 192, 96, paintSign('#3a2418', '#f4e2c0', 'いれたて珈琲', 'FRESH COFFEE ¥110', { jk: 0.3, f: JP_SERIF }));
  cell('b24', 192, 96, paintSign('#1f8a4c', '#ffffff', '24時間営業', 'OPEN 24 HOURS', { jk: 0.32 }));
  cell('bSale', 192, 96, paintSign('#d0202a', '#ffe23a', '特売', 'SALE', { jk: 0.5 }));
  cell('drinkHdr', 256, 48, paintSign('#1c3a6a', '#ffffff', 'つめた〜い ドリンク', 'COLD DRINKS', { jk: 0.42, en: '#9ad8ff' }));
  cell('chillHdr', 256, 48, paintSign('#f4f6f2', '#c8282a', 'おにぎり · お弁当', 'RICE BALLS · BENTO', { jk: 0.42, en: '#333' }));
  cell('craneHdr0', 256, 64, paintSign('#ff3ab0', '#ffffff', 'つかみ王', 'CATCH KING', { jk: 0.46, en: '#fff6a0' }));
  cell('craneHdr1', 256, 64, paintSign('#3ac8ff', '#ffffff', 'ふわふわキャッチ', 'FLUFFY CATCH', { jk: 0.38, en: '#1a1a4a' }));
  cell('craneHdr2', 256, 64, paintSign('#ffd23a', '#c8282a', 'ゲット！', 'GET IT!', { jk: 0.5, en: '#7a1aa8' }));
  const titles = [['宇宙ドーナツ', 'SPACE DONUT', '#2a0a5a', '#ffd23a'], ['夜行レーサー', 'NIGHT RACER', '#5a0a2a', '#7cf0ff'], ['ネコ忍者', 'NEKO NINJA', '#0a3a2a', '#ffffff'], ['積み木大戦', 'BLOCK WAR', '#3a1a0a', '#ff8ad8']];
  titles.forEach((t, i) => cell('marq' + i, 256, 64, paintSign(t[2], t[3], t[0], t[1], { jk: 0.44, en: '#ffffff' })));
  cell('prizeHdr', 256, 64, paintSign('#1a1030', '#ffd23a', '景品カウンター', 'PRIZE COUNTER', { jk: 0.4, en: '#ff8ad8' }));
  const arc = rlist.find(r => r.kind === 'arcade'), clo = rlist.find(r => r.kind === 'clothing'), rmn = rlist.find(r => r.kind === 'ramen');
  cell('arcName', 256, 64, paintSign('#120820', '#ff5ad8', (arc && arc.jp) || 'ゲームコメット', (arc && arc.name) || 'GAME COMET', { jk: 0.42, en: '#5ee8ff' }));
  cell('cloName', 256, 96, (c, w, h) => { c.fillStyle = '#ece7df'; c.fillRect(0, 0, w, h); T(c, (clo && clo.jp) || '月夜', w / 2, h * 0.4, 34, '#1d1d1d', { w: '300' }); T(c, ((clo && clo.name) || 'TSUKIYO').toUpperCase(), w / 2, h * 0.78, 14, '#4a4a4a', { w: '300' }); });
  cell('rmnName', 256, 64, paintSign('#1a1410', '#f3ead8', (rmn && rmn.jp) || '麺屋', (rmn && rmn.name) || 'RAMEN', { jk: 0.46, en: '#e0b060', f: JP_SERIF }));
  cell('fitting', 128, 64, paintSign('#2a2a2a', '#f0ece4', '試着室', 'FITTING ROOM', { jk: 0.4, en: '#bbb' }));
  cell('tag', 64, 32, paintSign('#ffffff', '#222', '¥12,800', null, { jk: 0.5 }));
  cell('wood', 128, 128, (c, w, h) => { c.fillStyle = '#8a5a32'; c.fillRect(0, 0, w, h); const R = rng(6); for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '40,20,8' : '200,150,90'},${0.08 + R() * 0.12})`; c.fillRect(0, R() * h, w, 1 + R() * 3); } });
  cell('steel', 128, 128, (c, w, h) => { c.fillStyle = '#b8bcc0'; c.fillRect(0, 0, w, h); const R = rng(9); for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,255,${R() * 0.15})`; c.fillRect(R() * w, 0, 1, h); } });
  // ── product rows (512×128)
  const types = ['snack', 'cup', 'bottle', 'box', 'house', 'bento', 'bread', 'can', 'mix'];
  types.forEach((t, i) => { cell('p_' + t + '0', 512, 128, paintRow(t, 100 + i * 17, t === 'bento' || t === 'bread')); });
  ['snack', 'cup', 'box', 'house', 'mix'].forEach((t, i) => { cell('p_' + t + '1', 512, 128, paintRow(t, 500 + i * 29, false)); });
  ATLAS = new THREE.CanvasTexture(AC); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 8;
  ATLAS.userData = { usedHeight: ay + rowH };
}

// ═════════════════════════════════════════ furniture pieces ═════════════════════════════════════════
/** Double-sided gondola, length along object x, faces ±z. Products from the cells in `rows` (array of names). */
function gondola(len, depth, ht, rows, R, sides = 2) {
  box('main', 0, 0, 0, len, 0.1, depth, '#5a5e62');
  box('main', 0, 0.1, 0, len - 0.02, ht - 0.1, 0.04, '#b8bcc0');
  box('main', 0, ht - 0.03, 0, len, 0.03, depth * 0.55, '#8a8e92');
  const lv = [0.1, 0.4, 0.7, 1.0], segN = Math.max(1, Math.round(len / 1.0)), seg = len / segN;
  for (let sd = 0; sd < sides; sd++) {
    const sgn = sd ? -1 : 1, ry = sd ? Math.PI : 0, hd = depth / 2 - 0.02;
    for (let l = 0; l < lv.length; l++) {
      const y = lv[l], hh = l === lv.length - 1 ? ht - y - 0.06 : 0.28;
      box('main', 0, y, sgn * (0.02 + hd / 2), len, 0.02, hd, '#cfd3d6');
      for (let s = 0; s < segN; s++) {
        const a = -len / 2 + seg * (s + 0.5), cname = rows[(R() * rows.length) | 0], d = hd - 0.06;
        const tc = ['#7a7468', '#8a8478', '#6a6a70', '#8a7a6a'][(R() * 4) | 0], hc = half(CL[cname], (R() * 2) | 0);
        box('main', a, y + 0.02, sgn * (0.05 + d / 2), seg - 0.03, hh - 0.02, d, '#ffffff', { ry, pz: hc, py: [null, tc], px: [null, '#8a8a84'], nx: [null, '#8a8a84'] });
      }
    }
  }
  // end caps (promo products facing ±x)
  for (const e of [-1, 1]) {
    box('main', e * (len / 2 + 0.22), 0, 0, 0.44, 0.1, depth, '#5a5e62');
    for (let l = 0; l < 3; l++) { const pc = half(CL[rows[(l + (e > 0 ? 1 : 0)) % rows.length]], l & 1); box('main', e * (len / 2 + 0.2), 0.1 + l * 0.38, 0, 0.36, 0.34, depth - 0.04, '#ffffff', { ry: e * Math.PI / 2, pz: pc, px: pc, nx: pc, py: [null, '#9a9e9a'] }); }
    box('main', e * (len / 2 + 0.2), 1.24, 0, 0.36, 0.02, depth, '#cfd3d6');
    quad('glow', e * (len / 2 + 0.41), 1.38, 0, depth * 0.9, 0.26, CL[e > 0 ? 'bSale' : 'bNew'], '#ffffff', e * Math.PI / 2);
  }
}
function fridgeRow(u0, u1, V1, H, variant) {
  const dw = 0.75, n = Math.max(1, Math.floor((u1 - u0) / dw)), w = n * dw, uc = (u0 + u1) / 2, vc = V1 - 0.42;
  obj(uc, vc, yawL(0, -1)); // front faces the door (−v)
  const D = 0.8, h = 2.1;
  box('main', 0, 0, 0, w + 0.06, 0.16, D, '#3a3e42');
  box('main', 0, h, 0, w + 0.06, Math.min(0.45, H - h - 0.05), D, '#e6e8ea');
  quad('glow', 0, h + 0.2, D / 2 + 0.005, w, 0.3, CL.drinkHdr);
  for (let i = 0; i < n; i++) {
    const a = -w / 2 + dw * (i + 0.5);
    quad('glow', a, 0.16 + (h - 0.16) / 2, -D / 2 + 0.06, dw - 0.04, h - 0.18, CL['fridge' + ((i + variant) % 3)]);
    box('glow', a, 0.16, 0, dw - 0.06, 0.02, D - 0.12, '#dfe8f0', { py: [null, '#f4f8ff'] });
    box('hot', a, h - 0.04, -0.05, dw - 0.1, 0.02, 0.05, '#f0f6ff');
    for (let s = 1; s < 5; s++) box('glow', a, 0.16 + s * (h - 0.16) / 5 - 0.02, 0, dw - 0.06, 0.012, D - 0.14, '#e4ecf4');
    quad('glass', a, 0.16 + (h - 0.16) / 2, D / 2 - 0.02, dw - 0.05, h - 0.2);
    box('main', a + dw / 2 - 0.1, 0.8, D / 2 - 0.0, 0.025, 0.7, 0.04, '#d8dcdf');
  }
  for (let i = 0; i <= n; i++) { box('main', -w / 2 + dw * i, 0.16, D / 2 - 0.05, 0.05, h - 0.16, 0.1, '#2a2e32'); box('glow', -w / 2 + dw * i, 0.16, -0.05, 0.012, h - 0.16, D - 0.2, '#c8d4de'); }
  box('main', 0, 0.16, D / 2 - 0.02, w, 0.05, 0.04, '#2a2e32');
  return { w, D, uc, vc };
}

// ═════════════════════════════════════════ konbini ═════════════════════════════════════════
function konbini(room, variant) {
  const mir = variant === 1;
  begin(room, mir);
  const { Hw, V1, H } = C, R = rng(1000 + variant * 77);
  const st = variant ? ['#2a5fb0', '#d23a3a'] : ['#1f8a4c', '#f0a419'];
  const staffU = (mir ? -1 : 1) * (Hw - 0.9);
  const sfx = String(variant);
  // fridge wall (back), clear of the staff door
  const fu0 = staffU < 0 ? staffU + 0.65 : -Hw + 0.12, fu1 = staffU > 0 ? staffU - 0.65 : Hw - 0.12;
  const fr = fridgeRow(fu0, fu1, V1, H, variant);
  { const p0 = -fr.w / 2, p1 = fr.w / 2; obj(fr.uc, fr.vc, yawL(0, -1)); osolid(p0 - 0.03, p1 + 0.03, -fr.D / 2, fr.D / 2, 2.2); }
  // magazine rack along the front glass (left of the door)
  const mu0 = -Hw + 0.25, mu1 = -1.25, mL = mu1 - mu0;
  obj((mu0 + mu1) / 2, 0.52, yawL(0, 1));
  box('main', 0, 0, 0, mL, 0.45, 0.4, '#d8dadc', { nz: [null, '#6a6e72'] });
  for (let l = 0; l < 3; l++) box('main', 0, 0.45 + l * 0.2, -0.05 + l * -0.04, mL, 0.24, 0.12, '#ffffff', { rx: -0.25, pz: CL.mags, py: [null, '#e0e0e0'] });
  box('main', 0, 0.45, -0.17, mL, 0.6, 0.04, '#c8ccd0', { nz: [null, '#5a5e62'] });
  osolid(-mL / 2, mL / 2, -0.2, 0.2, 1.05);
  // copier + ATM against the left wall near the front
  obj(-Hw + 0.4, 1.45, yawL(1, 0));
  box('main', 0, 0, 0, 0.78, 0.95, 0.66, '#e8e8e6', { pz: CL.copier });
  box('main', 0, 0.95, -0.05, 0.74, 0.18, 0.56, '#d4d6d6'); box('glow', 0.12, 1.0, 0.2, 0.3, 0.02, 0.16, '#9ad8ff', { rx: -0.4 });
  osolid(-0.4, 0.4, -0.35, 0.35, 1.2);
  obj(-Hw + 0.38, 2.35, yawL(1, 0));
  box('main', 0, 0, 0, 0.62, 1.5, 0.6, '#d8dde2', { pz: CL.atm });
  box('glow', 0, 1.5, 0.05, 0.62, 0.22, 0.5, '#2a7a5a');
  osolid(-0.32, 0.32, -0.32, 0.32, 1.7);
  // chilled open case along the left wall (rice balls, bento, bread)
  const cv0 = 2.85, cv1 = Math.min(7.4, V1 - 0.9);
  obj(-Hw + 0.27, (cv0 + cv1) / 2, yawL(1, 0));
  { const L = cv1 - cv0;
    box('main', 0, 0, -0.02, L, 0.25, 0.5, '#3a3e42');
    box('main', 0, 0.25, -0.2, L, 1.75, 0.1, '#e4e6e8');
    box('main', 0, 1.9, -0.05, L, 0.12, 0.5, '#e8eaec');
    quad('glow', 0, 1.96, 0.205, L, 0.12, CL.chillHdr);
    box('hot', 0, 1.88, 0.1, L - 0.1, 0.015, 0.05, '#f4fbff');
    const rows = ['p_bento0', 'p_bento0', 'p_bread0', 'p_bento0'];
    for (let l = 0; l < 4; l++) {
      const y = 0.25 + l * 0.4, dd = 0.42 - l * 0.05;
      box('glow', 0, y, -0.15 + dd / 2, L, 0.02, dd, '#dfe8f0');
      const segN = Math.max(1, Math.round(L / 1.1)), seg = L / segN;
      for (let s = 0; s < segN; s++) box('main', -L / 2 + seg * (s + 0.5), y + 0.02, -0.15 + (dd - 0.04) / 2, seg - 0.04, 0.2, dd - 0.06, '#ffffff', { pz: half(CL[rows[(l + s) % 4]], s & 1), py: [null, '#d8d2c4'] });
    }
    box('glow', 0, 0.25, 0.17, L, 0.12, 0.04, '#cfe4f0');
    osolid(-L / 2, L / 2, -0.27, 0.25, 2.0);
  }
  // gondolas
  const wallFront = -Hw + 0.52, gR = -1.55, gd = 0.8;
  const aisle = (gR - wallFront - gd) / 2;
  const gus = [wallFront + aisle + gd / 2, -1.15, 1.15];
  const gv0 = 2.5, gv1 = Math.max(gv0 + 2.0, V1 - 0.8 - 1.25 - 0.44), gl = gv1 - gv0;
  const sets = [['p_snack' + sfx, 'p_box' + sfx, 'p_snack0', 'p_mix' + sfx], ['p_cup' + sfx, 'p_can0', 'p_cup0', 'p_mix0'], ['p_house' + sfx, 'p_box0', 'p_house0', 'p_bottle0']];
  gus.forEach((gu, i) => {
    obj(gu, (gv0 + gv1) / 2, yawL(1, 0));
    gondola(gl, gd, 1.45, sets[i].filter(n => CL[n]), R);
    osolid(-gl / 2 - 0.44, gl / 2 + 0.44, -gd / 2, gd / 2, 1.45);
  });
  // counter (right side, +u), staff aisle behind, back shelf
  const cu0 = Hw - 1.6, cu1 = Hw - 1.0, cv0c = 1.7, cv1c = 5.0, cl = cv1c - cv0c;
  obj((cu0 + cu1) / 2, (cv0c + cv1c) / 2, yawL(-1, 0)); // front faces the shop (−u)
  box('main', 0, 0, 0, cl, 0.96, 0.6, '#f2f2ee', { pz: CL['kcounter' + sfx] });
  box('main', 0, 0.96, -0.02, cl + 0.04, 0.04, 0.66, '#c8c4bc');
  box('main', 0, 0, 0.31, cl, 0.08, 0.02, '#4a4e52');
  osolid(-cl / 2, cl / 2, -0.33, 0.33, 1.0);
  // coffee machine at the door end
  { const a = A(cv0c + 0.3);
    box('main', a, 1.0, 0, 0.42, 0.62, 0.48, '#2a2420', { pz: CL.coffee });
    box('hot', a, 1.62, 0.02, 0.36, 0.015, 0.4, '#ffe0b0');
    for (let k = 0; k < 2; k++) cyl('main', A(cv0c + 0.62 + k * 0.1), 1.0, 0.1, 0.04, 0.03, 0.28, 8, '#f4f0e8');
  }
  // tills, hot case, steamer
  for (const a of [A(cv0c + 1.2), A(cv1c - 0.3)]) {
    box('main', a, 1.0, 0.05, 0.36, 0.1, 0.32, '#2a2c30');
    box('main', a, 1.1, 0.08, 0.32, 0.24, 0.04, '#1a1c20', { rx: 0.25, nz: CL.till, pz: CL.till });
    box('glow', a, 1.1, -0.18, 0.18, 0.12, 0.02, '#7cf0ff', { rx: -0.3 });
    box('main', a + (A(1) - A(0)) * 0.3, 1.0, -0.15, 0.18, 0.03, 0.2, '#3a3c40');
  }
  { const a = A(cv0c + 1.92);
    box('main', a, 1.0, 0, 0.62, 0.06, 0.46, '#3a3e42');
    box('glow', a, 1.06, 0, 0.58, 0.02, 0.42, '#ffd890', { py: CL.hotcase });
    box('glass', a, 1.06, 0, 0.62, 0.44, 0.46, '#ffffff');
    box('hot', a, 1.47, 0, 0.56, 0.02, 0.4, '#ffe8b0');
    box('main', a, 1.5, 0, 0.64, 0.04, 0.48, '#3a3e42');
    const b = A(cv0c + 2.55);
    box('main', b, 1.0, 0.02, 0.44, 0.08, 0.4, '#d8dadc');
    box('glow', b, 1.08, 0.02, 0.4, 0.34, 0.36, '#ffffff', { pz: CL.steamer, nz: CL.steamer, py: [null, '#e8eef0'] });
    box('main', b, 1.42, 0.02, 0.44, 0.05, 0.4, '#c8282a');
  }
  // impulse rack on the counter edge + tray + charity box
  if (HI) { box('main', A(cv0c + 0.75), 1.0, -0.22, 0.3, 0.16, 0.12, '#ffffff', { pz: CL.p_box0, nz: CL.p_box0 }); box('main', A(cv0c + 1.55), 1.0, -0.25, 0.14, 0.12, 0.1, '#e8c040'); }
  // back shelf behind the clerk
  obj(Hw - 0.21, (cv0c + cv1c) / 2, yawL(-1, 0));
  box('main', 0, 0, 0, cl, 0.9, 0.38, '#e4e2dc');
  box('main', 0, 0.9, 0.08, cl, 1.0, 0.22, '#ffffff', { pz: CL.cards });
  box('main', 0, 1.9, 0, cl, 0.06, 0.38, '#d8d6d0');
  quad('glow', 0, 2.25, 0.16, Math.min(2.2, cl * 0.7), 0.55, CL['kname' + sfx]);
  osolid(-cl / 2, cl / 2, -0.19, 0.19, 1.9);
  // basket stack + umbrella bucket near the door
  obj(1.4, 0.5, yawL(0, 1));
  for (let k = 0; k < 6; k++) box('main', 0, 0.02 + k * 0.07, 0, 0.5 - k * 0.002, 0.07, 0.36, st[1] === '#d23a3a' ? '#2a5fb0' : '#c8202a', { pz: CL.basket, nz: CL.basket, px: CL.basket, nx: CL.basket });
  box('main', 0, 0, 0, 0.56, 0.02, 0.42, '#3a3a3a');
  osolid(-0.28, 0.28, -0.21, 0.21, 0.5);
  obj(2.3, 0.45, 0);
  cyl('main', 0, 0, 0, 0.18, 0.16, 0.5, 12, '#4a4e52', { open: true });
  if (HI) for (let k = 0; k < 7; k++) { const ang = k * 0.9; cyl('main', Math.cos(ang) * 0.09, 0.1, Math.sin(ang) * 0.09, 0.012, 0.03, 0.85, 6, k % 3 ? '#dfe8ee' : '#f4f6f8', { rx: Math.sin(ang) * 0.08 }); }
  ocirc(0, 0, 0.2, 0.9);
  // back-corner extra: ice-cream chest (mirror) or stock cart (normal)
  if (mir) {
    obj(Hw - 0.42, 6.2, yawL(-1, 0));
    box('main', 0, 0, 0, 1.3, 0.8, 0.7, '#e8ecee');
    box('glow', 0, 0.8, 0, 1.22, 0.01, 0.62, '#ffffff', { py: CL.icecream });
    box('glass', 0, 0.81, 0, 1.24, 0.06, 0.64, '#ffffff');
    quad('main', 0, 0.45, 0.352, 1.0, 0.24, CL.bNew);
    osolid(-0.65, 0.65, -0.35, 0.35, 0.86);
  } else {
    obj(Hw - 0.3, 6.4, yawL(-1, 0));
    box('main', 0, 0, 0, 0.8, 0.12, 0.5, '#5a5e62');
    for (let k = 0; k < 3; k++) box('main', (k - 1) * 0.25, 0.12, 0, 0.24, 0.3 + (k % 2) * 0.12, 0.42, '#b88a5a');
    box('main', 0, 0.12, -0.24, 0.8, 1.1, 0.02, '#8a8e92');
    osolid(-0.4, 0.4, -0.26, 0.26, 1.2);
  }
  // floor mat inside the door
  obj(0, 0.85, 0); box('main', 0, 0, 0, 1.5, 0.008, 1.0, '#3a4a44');
  // ceiling: strips + hanging banners + posters
  ceilingStrips([-Hw + 1.3, (gus[0] + gus[1]) / 2, 0, 2.35, Hw - 0.7], 0.6, V1 - 0.9);
  const bn = variant ? ['bNew', 'b24', 'bNiku', 'bSale'] : ['bOden', 'bCoffee', 'bNiku', 'bNew'];
  [[(gus[0] + gus[1]) / 2, 2.2], [0, 3.8], [2.35, 2.2], [(gus[0] + gus[1]) / 2, 5.6]].forEach(([u, v], i) => {
    obj(u, v, yawL(0, -1));
    box('main', 0, H - 0.6, 0, 0.96, 0.4, 0.01, '#ffffff', { pz: CL[bn[i]], nz: CL[bn[(i + 1) % 4]] });
    box('main', 0, H - 0.2, 0, 0.004, 0.2, 0.004, '#888888');
  });
  obj(-Hw + 0.02, 1.45, yawL(1, 0)); quad('main', 0, 1.75, 0.005, 0.4, 0.8, CL.poster3);
  obj(Hw - 0.02, 6.5, yawL(-1, 0)); quad('main', 0, 1.6, 0.005, 0.4, 0.8, CL.poster3);
  // spot + people
  obj(cu0 - 0.55, cv0c + 1.2, 0);
  ospot('counter', 0, 0, C.S, 0, 'Shop', 'お買い物', 1.1);
  obj(Hw - 0.6, cv0c + 1.2, 0); operson(0, 0, -C.S, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 11 + variant }, glance: true }, false);
  obj(-2.7, 1.05, 0); operson(0, 0, 0, -1, { pose: 'stand', look: { outfit: variant ? 'student' : 'office', seed: 21 + variant } });
  obj(2.1, 4.9, 0); operson(0, 0, -C.S, 0.15, { pose: variant ? 'phone' : 'stand', look: { outfit: 'casual', seed: 31 + variant } });
  return finish(room);
}

// ═════════════════════════════════════════ arcade ═════════════════════════════════════════
const PLUSH = ['#f4c8d8', '#ffe08a', '#a8d8f0', '#f4f0e8', '#c8a888', '#b8e8a8', '#e8a8f0', '#ffb070'];
function crane(hdr, R, bodyCol) {
  const w = 0.9, d = 0.9;
  box('main', 0, 0, 0, w, 0.86, d, bodyCol, { pz: CL.crane0 && { u0: CL.crane0.u0, u1: CL.crane0.u1, v0: CL.crane0.v0, v1: (CL.crane0.v0 + CL.crane0.v1) / 2 } });
  box('main', 0, 0.86, 0.38, w, 0.04, 0.14, '#ffffff');
  // posts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box('main', sx * (w / 2 - 0.025), 0.86, sz * (d / 2 - 0.025), 0.05, 0.9, 0.05, bodyCol);
  box('glass', 0, 0.88, 0, w - 0.06, 0.86, d - 0.06, '#ffffff', { py: null, ny: null });
  // interior: back panel, plush heap, chute
  quad('glow', 0, 1.31, -d / 2 + 0.06, w - 0.1, 0.84, CL.crane0 && { u0: CL.crane0.u0, u1: CL.crane0.u1, v0: (CL.crane0.v0 + CL.crane0.v1) / 2, v1: CL.crane0.v1 });
  box('glow', 0, 0.86, -0.05, w - 0.1, 0.14, d - 0.24, '#d878b0', { py: [CL.plushTop, '#ffffff'] });
  box('glass', 0.27, 0.86, 0.27, 0.28, 0.3, 0.28, '#ffffff', { py: null });
  const n = HI ? 9 : 4;
  for (let i = 0; i < n; i++) {
    const a = -0.32 + R() * 0.46, b = -0.32 + R() * 0.38, col = PLUSH[(R() * PLUSH.length) | 0], s = 0.07 + R() * 0.04;
    sph('glow', a, 1.02 + s, b, s, col, 1.1, 0.95, 1);
    sph('glow', a, 1.02 + s * 2.4, b + 0.01, s * 0.8, col);
    sph('glow', a - s * 0.55, 1.02 + s * 3.0, b, s * 0.28, col, 1, 1, 1, 0); sph('glow', a + s * 0.55, 1.02 + s * 3.0, b, s * 0.28, col, 1, 1, 1, 0);
  }
  // gantry + claw
  box('main', 0, 1.7, -0.05, w - 0.1, 0.03, 0.04, '#c8ccd0');
  const ca = -0.1 + R() * 0.2, cb = -0.1 + R() * 0.1;
  cyl('main', ca, 1.48, cb, 0.006, 0.006, 0.22, 4, '#d8dcdf');
  cyl('main', ca, 1.42, cb, 0.035, 0.03, 0.07, 8, '#e8c040');
  for (let k = 0; k < 3; k++) { const an = k * 2.09; box('main', ca + Math.sin(an) * 0.03, 1.34, cb + Math.cos(an) * 0.03, 0.012, 0.1, 0.012, '#e8c040', { ry: an, rx: 0.4 }); }
  box('hot', 0, 1.72, 0, w - 0.1, 0.02, d - 0.1, '#ffffff');
  // header
  box('main', 0, 1.74, 0, w, 0.32, d, bodyCol);
  quad('glow', 0, 1.9, d / 2 + 0.003, w - 0.04, 0.28, CL[hdr]);
  quad('glow', 0, 1.9, -d / 2 - 0.003, w - 0.04, 0.28, CL[hdr], '#ffffff', Math.PI);
}
function cabinet(game, marq) {
  const w = 0.7, d = 0.8;
  box('main', 0, 0, 0, w, 0.82, d, '#1a1a24', { pz: CL.cabFront, px: CL.cabSide, nx: CL.cabSide });
  box('main', 0, 0.82, 0.12, w, 0.1, 0.42, '#222230', { rx: 0.2, py: CL.cabPanel });
  box('main', -w / 2 + 0.02, 0.82, -0.08, 0.04, 0.98, d - 0.16, '#141420', { px: CL.cabSide, nx: CL.cabSide });
  box('main', w / 2 - 0.02, 0.82, -0.08, 0.04, 0.98, d - 0.16, '#141420', { px: CL.cabSide, nx: CL.cabSide });
  box('main', 0, 0.82, -0.3, w - 0.06, 0.98, 0.2, '#0e0e16');
  box('main', 0, 0.95, -0.12, w - 0.08, 0.6, 0.06, '#0a0a10', { rx: -0.22 });
  quad('anim', 0, 1.26, -0.05, w - 0.16, 0.48, screenCell(game), '#ffffff', 0, -0.22);
  box('main', 0, 1.6, -0.08, w, 0.2, d - 0.16, '#141420');
  quad('glow', 0, 1.7, 0.322, w - 0.04, 0.17, CL['marq' + marq]);
  box('glow', 0, 0.02, 0.405, w, 0.03, 0.01, ['#ff3ab0', '#3ae8ff', '#ffd23a', '#7a5aff'][game]);
}
function gachaTower(i0) {
  box('main', 0, 0, 0, 0.98, 0.32, 0.5, '#2a2a34');
  for (let r = 0; r < 2; r++) for (let k = 0; k < 2; k++) box('main', (k - 0.5) * 0.48, 0.32 + r * 0.72, 0, 0.46, 0.7, 0.46, '#ffffff', { pz: CL['gacha' + ((i0 + r * 2 + k) % 4)], py: [null, '#d8dadc'] });
  box('hot', 0, 1.76, 0.2, 0.96, 0.03, 0.06, '#ffd8f4');
}
function arcade(room) {
  begin(room, false);
  const { Hw, V1, H } = C, R = rng(3030);
  const bodies = ['#e83a9a', '#3ab8e8', '#ffd23a', '#8a5aff'], hdrs = ['craneHdr0', 'craneHdr1', 'craneHdr2'];
  // front cranes (both sides of the door), facing in
  let ci = 0;
  for (const side of [-1, 1]) {
    const uIn = 1.35, uOut = Hw - 0.15, n = Math.floor((uOut - uIn) / 0.92);
    for (let k = 0; k < n; k++) {
      const u = side * (uIn + 0.46 + k * 0.92);
      obj(u, 0.83, yawL(0, 1));
      crane(hdrs[ci % 3], R, bodies[ci % 4]); ci++;
      osolid(-0.45, 0.45, -0.45, 0.45, 2.05);
    }
  }
  // middle crane island facing the door
  const isl = [-1.38, -0.46, 0.46, 1.38];
  isl.forEach((u, k) => { obj(u, 3.45, yawL(0, -1)); crane(hdrs[(k + 1) % 3], R, bodies[(k + 2) % 4]); osolid(-0.45, 0.45, -0.45, 0.45, 2.05); });
  // cabinet island (back to back)
  const cabU = [-2.45, -1.75, -1.05, -0.35, 0.35, 1.05, 1.75, 2.45];
  cabU.forEach((u, k) => {
    obj(u, 6.0, yawL(0, -1)); cabinet(k % 4, k % 4);
    obj(u, 6.8, yawL(0, 1)); cabinet((k + 2) % 4, (k + 2) % 4);
  });
  obj(0, 6.4, 0); osolid(-2.82, 2.82, -0.8, 0.8, 1.8); box('glow', 0, 1.8, 0, 5.6, 0.04, 0.02, '#ff3ab0');
  // right-wall cabinets facing −u
  const rv0 = 2.3, rv1 = Math.min(7.6, V1 - 2.6), rn = Math.floor((rv1 - rv0) / 0.72);
  for (let k = 0; k < rn; k++) { obj(Hw - 0.42, rv0 + 0.36 + k * 0.72, yawL(-1, 0)); cabinet((k + 1) % 4, (k + 3) % 4); }
  obj(Hw - 0.42, (rv0 + rv0 + rn * 0.72) / 2, yawL(-1, 0)); osolid(-rn * 0.36, rn * 0.36, -0.42, 0.42, 1.8);
  // gacha wall (left wall) facing +u
  const gv0 = 2.1, gv1 = Math.min(8.6, V1 - 1.6), gn = Math.floor((gv1 - gv0) / 1.0);
  for (let k = 0; k < gn; k++) { obj(-Hw + 0.27, gv0 + 0.5 + k * 1.0, yawL(1, 0)); gachaTower(k); }
  obj(-Hw + 0.27, gv0 + gn * 0.5, yawL(1, 0)); osolid(-gn * 0.5, gn * 0.5, -0.26, 0.26, 1.8);
  // photo booth back-left corner
  obj(-Hw + 0.9, V1 - 0.75, yawL(0, -1));
  box('main', 0, 0, 0, 1.7, 2.1, 1.4, '#f48ad0', { pz: CL.booth, px: CL.booth, nx: CL.booth });
  box('hot', 0, 2.1, 0, 1.7, 0.06, 1.4, '#ffd8f4');
  osolid(-0.85, 0.85, -0.7, 0.7, 2.1);
  // change machine on the back wall
  obj(-0.3, V1 - 0.3, yawL(0, -1)); box('main', 0, 0, 0, 0.6, 1.6, 0.55, '#e8eaec', { pz: CL.change }); osolid(-0.3, 0.3, -0.28, 0.28, 1.6);
  obj(0.45, V1 - 0.3, yawL(0, -1)); box('main', 0, 0, 0, 0.6, 1.6, 0.55, '#e8eaec', { pz: CL.change }); osolid(-0.3, 0.3, -0.28, 0.28, 1.6);
  // prize counter (back right) with showcase + wall shelf
  const pu0 = 1.35, pu1 = Hw - 0.8, pl = pu1 - pu0, pv = V1 - 1.55;
  obj((pu0 + pu1) / 2, pv, yawL(0, -1));
  box('main', 0, 0, 0, pl, 0.62, 0.6, '#2a1a3a');
  box('glow', 0, 0.62, 0, pl - 0.04, 0.02, 0.56, '#ffffff', { py: CL.plushTop });
  box('glass', 0, 0.62, 0, pl, 0.4, 0.6, '#ffffff', { py: null });
  box('main', 0, 1.02, 0, pl + 0.04, 0.04, 0.64, '#d8d0e0');
  box('glow', 0, 0.1, 0.305, pl, 0.03, 0.01, '#3ae8ff');
  osolid(-pl / 2, pl / 2, -0.3, 0.3, 1.06);
  { const s0 = pu0 - 0.05, s1 = Hw - 1.5; obj((s0 + s1) / 2, V1 - 0.2, yawL(0, -1));
    box('main', 0, 0, 0, s1 - s0, 2.0, 0.36, '#ffffff', { pz: CL.prizes }); }
  quad('glow', 0, 2.35, 0.19, 1.6, 0.4, CL.prizeHdr);
  // LED strips: ceiling perimeter + posters + name sign
  const led = ['#ff3ab0', '#3ae8ff'];
  obj(-Hw + 0.04, V1 / 2 + 0.15, 0); box('hot', 0, H - 0.1, 0, 0.03, 0.03, V1 - 0.4, led[0]);
  obj(Hw - 0.04, V1 / 2 + 0.15, 0); box('hot', 0, H - 0.1, 0, 0.03, 0.03, V1 - 0.4, led[1]);
  obj(0, V1 - 0.04, 0); box('hot', 0, H - 0.1, 0, Hw * 2 - 0.2, 0.03, 0.03, led[0]);
  for (const v of [2.4, 5.0, 7.8]) { obj(0, v, 0); box('hot', 0, H - 0.04, 0, Hw * 2 - 1.2, 0.02, 0.06, v === 5.0 ? led[1] : led[0]); }
  ceilingStrips([-2.5, 2.5], 1.0, V1 - 1.2, 1.0, 0.8);
  obj(-Hw + 0.02, 1.6, yawL(1, 0)); quad('main', 0, 1.6, 0.005, 0.5, 1.0, CL.poster0);
  obj(0, V1 - 0.02, yawL(0, -1)); quad('glow', -2.0, 2.4, 0.005, 1.6, 0.4, CL.arcName);
  // spots
  obj(isl[0], 3.45 - 1.0, 0); ospot('crane', 0, 0, 0, 1, 'Claw crane', 'クレーンゲーム', 0.85);
  obj(isl[3], 3.45 - 1.0, 0); ospot('crane', 0, 0, 0, 1, 'Claw crane', 'クレーンゲーム', 0.85);
  obj(cabU[1], 6.0 - 0.9, 0); ospot('cabinet', 0, 0, 0, 1, 'Arcade game', 'ゲーム', 0.85);
  obj(cabU[5], 6.0 - 0.9, 0); ospot('cabinet', 0, 0, 0, 1, 'Arcade game', 'ゲーム', 0.85);
  obj(-Hw + 1.15, gv0 + 1.5, 0); ospot('gacha', 0, 0, -C.S, 0, 'Capsule toy', 'ガチャ', 0.9);
  // people
  obj(-(1.35 + 0.46 + 0.92), 1.75, 0); operson(0, 0, 0, -1, { pose: 'stand', look: { outfit: 'student', seed: 41 } });
  obj(cabU[3], 6.0 - 0.9, 0); operson(0, 0, 0, 1, { pose: 'stand', look: { outfit: 'casual', seed: 42 } });
  obj(cabU[6], 6.8 + 0.9, 0); operson(0, 0, 0, -1, { pose: 'stand', look: { outfit: 'street', seed: 43 } });
  obj(Hw - 1.3, rv0 + 0.36 + 2 * 0.72, 0); operson(0, 0, C.S, 0, { pose: 'stand', look: { outfit: 'office', seed: 44 } });
  obj((pu0 + pu1) / 2, V1 - 0.85, 0); operson(0, 0, 0, -1, { pose: 'counter', look: { outfit: 'clerk', seed: 45 }, glance: true }, false);
  return finish(room);
}

// ═════════════════════════════════════════ ramen ═════════════════════════════════════════
function ramen(room) {
  begin(room, false);
  const { Hw, V1, H } = C, R = rng(4040);
  const wood = '#a8784a', dark = '#4a3020';
  // counter: eating top u∈[0.12, 0.95], body face at u=0.5, raised ledge to 1.2
  const cv0 = 1.9, cv1 = V1 - 0.02, cl = cv1 - cv0, cvm = (cv0 + cv1) / 2;
  obj(0.725, cvm, yawL(-1, 0)); // object +z faces the customers (−u); a runs along v
  box('main', 0, 0, 0.0, cl, 0.92, 0.45, dark, { pz: [CL.wood, '#c89a6a'] });
  box('main', 0, 0.92, 0.18, cl, 0.05, 0.83, wood, { py: [CL.wood, '#e0b080'] });
  box('main', 0, 0.97, -0.3, cl, 0.2, 0.06, dark);
  box('main', 0, 1.17, -0.38, cl, 0.03, 0.3, wood, { py: [CL.wood, '#d8a878'] });
  box('main', 0, 0, 0.22, cl, 0.08, 0.02, '#2a1a10');
  osolid(-cl / 2, cl / 2, -0.45, 0.6, 1.0);
  // condiments, water, chopsticks along the counter
  const nSeat = Math.floor((cv1 - 0.5 - 2.4) / 0.62) + 1;
  for (let i = 0; i < nSeat; i += 2) {
    const a = A(2.4 + i * 0.62 + 0.31);
    box('main', a, 0.97, -0.18, 0.2, 0.012, 0.1, '#2a1a10');
    cyl('main', a - 0.06, 0.98, -0.18, 0.022, 0.025, 0.12, 8, '#3a1a10');
    cyl('main', a, 0.98, -0.18, 0.02, 0.02, 0.09, 8, '#e8e0d0');
    cyl('main', a + 0.06, 0.98, -0.18, 0.03, 0.03, 0.08, 8, '#c8282a');
    box('main', a, 0.98, -0.07, 0.24, 0.07, 0.06, '#5a3a20');
    if (HI) { cyl('glass', a + 0.15, 0.97, 0.12, 0.035, 0.03, 0.1, 8, '#ffffff'); cyl('main', a + 0.15, 0.97, 0.12, 0.03, 0.026, 0.06, 8, '#dfeef4'); }
  }
  // two bowls in front of the seated customers (set below)
  // stools along the counter
  const stoolU = -0.25, stools = [];
  for (let i = 0; i < nSeat; i++) {
    const v = 2.4 + i * 0.62; stools.push(v);
    obj(stoolU, v, 0);
    cyl('main', 0, 0, 0, 0.2, 0.22, 0.03, 12, '#2a2a2a');
    cyl('main', 0, 0.03, 0, 0.025, 0.025, 0.62, 6, '#b8bcc0');
    cyl('main', 0, 0.3, 0, 0.14, 0.14, 0.015, 10, '#b8bcc0', { open: true });
    cyl('main', 0, 0.65, 0, 0.17, 0.16, 0.07, 14, '#b8282a');
    ocirc(0, 0, 0.17, 0.72);
  }
  // left wall ledge with a few stools
  const lv0 = 3.0, lv1 = V1 - 0.4;
  obj(-Hw + 0.18, (lv0 + lv1) / 2, yawL(1, 0));
  box('main', 0, 0.95, 0, lv1 - lv0, 0.04, 0.34, wood, { py: [CL.wood, '#e0b080'] });
  for (let k = 0; k < 3; k++) box('main', -(lv1 - lv0) / 2 + 0.2 + k * ((lv1 - lv0 - 0.4) / 2), 0.55, -0.12, 0.04, 0.4, 0.04, dark, { rx: 0.6 });
  osolid(-(lv1 - lv0) / 2, (lv1 - lv0) / 2, -0.17, 0.17, 0.99);
  const lst = [];
  for (let v = lv0 + 0.5; v < lv1 - 0.3; v += 0.75) {
    lst.push(v); obj(-Hw + 0.62, v, 0);
    cyl('main', 0, 0, 0, 0.18, 0.2, 0.03, 12, '#2a2a2a'); cyl('main', 0, 0.03, 0, 0.025, 0.025, 0.62, 6, '#b8bcc0'); cyl('main', 0, 0.65, 0, 0.16, 0.15, 0.07, 14, '#b8282a');
    ocirc(0, 0, 0.16, 0.72);
  }
  // menu plaques on the left wall above the ledge + hanging over the counter
  obj(-Hw + 0.015, 2.0 + Math.min(2.5, (V1 - 2.0) / 2), yawL(1, 0));
  box('main', 0, 1.75, 0.01, Math.min(4.6, V1 - 3.6), 0.62, 0.02, '#ffffff', { pz: CL.menuWall });
  obj(1.1, cvm, yawL(-1, 0));
  box('main', 0, 2.08, 0, cl - 0.4, 0.08, 0.06, dark);
  box('main', -cl / 4, 1.62, 0.04, Math.min(3.2, cl / 2 - 0.2), 0.44, 0.02, '#ffffff', { pz: CL.menuWall, nz: CL.menuWall });
  box('main', cl / 4, 1.62, 0.04, Math.min(3.2, cl / 2 - 0.2), 0.44, 0.02, '#ffffff', { pz: CL.menuWall, nz: CL.menuWall });
  // front kitchen wall from the counter end to the right wall
  obj((0.55 + Hw) / 2, cv0 - 0.08, yawL(0, -1));
  box('main', 0, 0, 0, Hw - 0.55, 1.2, 0.16, dark, { pz: [CL.wood, '#b08050'] });
  box('main', 0, 1.2, 0, Hw - 0.5, 0.04, 0.24, wood);
  if (HI) for (let k = 0; k < 6; k++) cyl('glass', -0.9 + k * 0.16, 1.24, 0, 0.035, 0.03, 0.11, 8, '#ffffff');
  osolid(-(Hw - 0.55) / 2, (Hw - 0.55) / 2, -0.1, 0.1, 1.2);
  // kitchen worktop along the right wall
  const kv0 = cv0 + 0.1, kv1 = V1 - 1.15, kl = kv1 - kv0;
  obj(Hw - 0.33, (kv0 + kv1) / 2, yawL(-1, 0));
  box('main', 0, 0, 0, kl, 0.88, 0.64, '#b8bcc0', { pz: [CL.steel, '#c8ccd0'] });
  box('main', 0, 0.88, 0, kl, 0.03, 0.66, '#d8dcdf', { py: [CL.steel, '#e0e4e6'] });
  osolid(-kl / 2, kl / 2, -0.33, 0.33, 0.95);
  // burners + stock pots
  const pots = [[A(kv1 - 0.4), 0.25, 0.5], [A(kv1 - 0.95), 0.22, 0.42], [A(kv1 - 1.45), 0.17, 0.3]];
  for (const [a, r, h] of pots) {
    cyl('main', a, 0.91, 0, r + 0.03, r + 0.03, 0.06, 10, '#2a2a2a');
    cyl('main', a, 0.97, 0, r, r, h, 16, '#c8ccd0', { cell: CL.steel });
    cyl('main', a, 0.97 + h - 0.02, 0, r - 0.02, r - 0.02, 0.025, 16, '#c89a50');
    box('main', a + r + 0.02, 0.97 + h - 0.12, 0, 0.05, 0.03, 0.05, '#888');
  }
  // noodle boiler with baskets
  { const a = A(kv1 - 2.1);
    box('main', a, 0.91, 0, 0.6, 0.12, 0.5, '#a8acb0', { py: [null, '#5a6066'] });
    for (let k = 0; k < 4; k++) { const ba = a - 0.21 + k * 0.14; cyl('main', ba, 1.0, 0.05, 0.05, 0.05, 0.08, 8, '#d8dcdf', { open: true }); box('main', ba, 1.08, 0.18, 0.015, 0.015, 0.22, '#3a2a1a', { rx: 0.5 }); }
  }
  // bowls stacks + topping tray + ladles
  { const a = A(kv1 - 2.85);
    for (let s = 0; s < 3; s++) for (let k = 0; k < 6; k++) cyl('main', a + (s - 1) * 0.22, 0.91 + k * 0.055, -0.1, 0.1, 0.06, 0.05, 12, k % 2 ? '#f4f0e8' : '#b8282a');
    box('main', A(kv1 - 3.35), 0.91, 0.05, 0.4, 0.04, 0.3, '#d8dcdf');
    for (let k = 0; k < 4; k++) box('main', A(kv1 - 3.23 - k * 0.08), 0.95, 0.05, 0.07, 0.02, 0.26, ['#f0d8b0', '#5a9a3a', '#e8c040', '#2a2a20'][k]);
  }
  // hood over the burners
  obj(Hw - 0.42, kv1 - 1.5, yawL(-1, 0));
  box('main', 0, 2.05, 0, 3.0, Math.min(0.55, H - 2.1), 0.84, '#c8ccd0', { pz: [CL.steel, '#c8ccd0'], ny: [null, '#8a8e92'] });
  box('hot', 0, 2.04, 0.3, 2.9, 0.015, 0.06, '#ffe0b0');
  // chef shelf (rice cooker, small fridge) by the staff door side
  obj(Hw - 0.33, V1 - 0.7, yawL(-1, 0));
  box('main', 0, 0, 0, 0.5, 0.85, 0.6, '#d8dcdf', { pz: [CL.steel, '#d8dcdf'] });
  cyl('main', 0, 0.85, 0, 0.17, 0.17, 0.28, 14, '#e8e4dc');
  osolid(-0.25, 0.25, -0.3, 0.3, 1.1);
  // steam over the pots
  if (STEAM_MAT) for (const [a, r] of pots.slice(0, 2)) {
    obj(Hw - 0.33, kv0 + kl / 2, yawL(-1, 0));
    quad('steam', a, 1.75, 0, 0.55, 0.9, { u0: 0, u1: 1, v0: 0, v1: 1 }, '#ffffff', 0.4);
    quad('steam', a, 1.75, 0, 0.55, 0.9, { u0: 0.15, u1: 1.15, v0: 0.3, v1: 1.3 }, '#ffffff', 0.4 + Math.PI / 2);
  }
  // ticket machine + water by the door (left wall)
  obj(-Hw + 0.3, 0.92, yawL(1, 0));
  box('main', 0, 0, 0, 0.72, 1.62, 0.56, '#c8cacc', { pz: CL.ticket });
  box('glow', 0, 1.62, 0.04, 0.72, 0.12, 0.48, '#ffd23a');
  osolid(-0.36, 0.36, -0.28, 0.28, 1.74);
  obj(-Hw + 0.22, 1.75, yawL(1, 0));
  box('main', 0, 0, 0, 0.4, 1.0, 0.4, '#e8e8e6'); cyl('glass', 0, 1.0, 0, 0.13, 0.13, 0.35, 12, '#ffffff'); cyl('main', 0, 1.0, 0, 0.12, 0.12, 0.25, 12, '#cfe6f0');
  osolid(-0.2, 0.2, -0.2, 0.2, 1.35);
  // posters + name plaque
  obj(-Hw + 0.015, 2.3, yawL(1, 0)); quad('main', 0, 1.65, 0.005, 0.38, 0.76, CL.poster1);
  obj(Hw - 0.01, V1 - 0.6, yawL(-1, 0)); quad('glow', 0, 2.25, 0.01, 0.9, 0.24, CL.rmnName);
  // pendant lamps over the counter (warm)
  for (let i = 0; i < 5; i++) {
    const v = cv0 + 0.6 + i * (cl - 1.2) / 4;
    obj(0.3, v, 0);
    cyl('main', 0, 1.95, 0, 0.004, 0.004, H - 1.95, 4, '#222');
    cyl('main', 0, 1.82, 0, 0.06, 0.2, 0.16, 12, '#2a1a10', { open: true });
    sph('hot', 0, 1.83, 0, 0.055, '#ffc070');
  }
  // noren across the top of the doorway (outside the glass line, bottom at 1.95 m: never in the way)
  obj(0, -0.1, yawL(0, -1));
  box('main', 0, 2.56, 0, 1.96, 0.025, 0.025, '#5a3a20');
  for (let k = 0; k < 4; k++) {
    const a = -0.735 + k * 0.49, cx = { u0: CL.noren.u0 + (CL.noren.u1 - CL.noren.u0) * k / 4, u1: CL.noren.u0 + (CL.noren.u1 - CL.noren.u0) * (k + 1) / 4, v0: CL.noren.v0, v1: CL.noren.v1 };
    box('main', a, 1.95, 0, 0.47, 0.6, 0.008, '#ffffff', { pz: cx, nz: cx });
  }
  // spots at two free stools; customers on two others; chef in the kitchen
  const sA = Math.min(3, nSeat - 1), sB = Math.min(nSeat - 2, 8);
  obj(stoolU - 0.5, stools[sA], 0); ospot('ramen-seat', 0, 0, -C.S, 0, 'Eat ramen', 'ラーメンを食べる', 0.85);
  obj(stoolU - 0.5, stools[sB], 0); ospot('ramen-seat', 0, 0, -C.S, 0, 'Eat ramen', 'ラーメンを食べる', 0.85);
  const cA = 1, cB = Math.min(nSeat - 1, 6) === sB ? Math.min(nSeat - 1, 5) : Math.min(nSeat - 1, 6);
  for (const ci of [cA, cB]) {
    obj(stoolU, stools[ci], 0); operson(0, 0, -C.S, 0, { pose: 'sit', seatH: 0.72, look: { outfit: ci === cA ? 'office' : 'casual', seed: 50 + ci } }, false);
    obj(0.42, stools[ci], 0);
    cyl('main', 0, 0.97, 0, 0.13, 0.07, 0.09, 14, '#b8282a'); cyl('main', 0, 1.055, 0, 0.115, 0.115, 0.01, 14, '#d8a058');
    if (HI) box('main', 0.06, 1.07, 0, 0.18, 0.006, 0.006, '#e8d8b0', { ry: 0.4 });
  }
  obj(1.6, cvm - 0.5, 0); operson(0, 0, -C.S, 0, { pose: 'counter', look: { outfit: 'chef', seed: 61 }, glance: true }, false);
  // back wall, the first thing seen from the door (review: it was bare white tile): staff door with a short noren, a shelf
  // with bottles and a beckoning cat, a clock, a small TV in the corner. All flat against the wall or above head height.
  { const bw = V1 - 0.01, fz = yawL(0, -1), du = Math.max(-Hw + 1.25, -1.15);
    obj(du, bw, fz);
    box('main', 0, 0, 0.02, 0.98, 2.08, 0.04, '#3a2416', { pz: [CL.wood, '#5a3a22'] });
    box('main', 0, 0.02, 0.05, 0.84, 2.0, 0.02, '#2a1a10', { pz: [CL.wood, '#8a5a34'] });
    box('main', 0.3, 0.98, 0.065, 0.03, 0.12, 0.02, '#b8bcc0');
    box('main', 0, 2.0, 0.09, 0.98, 0.022, 0.022, '#5a3a20');
    for (const k of [-1, 1]) { box('main', k * 0.21, 1.42, 0.085, 0.4, 0.58, 0.008, '#22324a'); sph('main', k * 0.21, 1.68, 0.09, 0.06, '#f0ece4', 1, 1, 0.12); }
    if (H > 2.75) { // clock over the door
      cyl('main', 0, 2.42 - 0.015, 0.03, 0.16, 0.16, 0.03, 20, '#2a1a10', { rx: Math.PI / 2 });
      cyl('main', 0, 2.42 - 0.01, 0.05, 0.14, 0.14, 0.02, 20, '#f4f0e6', { rx: Math.PI / 2 });
      box('main', 0, 2.42, 0.065, 0.012, 0.1, 0.006, '#111'); box('main', 0.035, 2.4, 0.065, 0.07, 0.01, 0.006, '#111', { ry: 0, rx: 0 });
    }
    const s0 = -Hw + 0.12, s1 = du - 0.58; // shelf between the left wall and the door
    if (s1 - s0 > 0.4) {
      obj((s0 + s1) / 2, bw, fz);
      const sl = s1 - s0;
      box('main', 0, 1.95, 0.12, sl, 0.03, 0.24, wood, { py: [CL.wood, '#c89a6a'] });
      for (const e of [-1, 1]) box('main', e * (sl / 2 - 0.08), 1.8, 0.02, 0.03, 0.15, 0.2, '#2a2a2a');
      const nb = Math.max(2, Math.floor((sl - 0.4) / 0.11));
      for (let k = 0; k < nb; k++) {
        const a = -sl / 2 + 0.38 + k * 0.11, col = ['#2a4a2a', '#5a2a1a', '#e8e0c8', '#1a2a3a'][k % 4], h = 0.26 + (k % 3) * 0.03;
        cyl('main', a, 1.98, 0.12, 0.035, 0.04, h, 8, col); cyl('main', a, 1.98 + h, 0.12, 0.014, 0.025, 0.08, 6, col);
        box('main', a, 2.04, 0.161, 0.05, 0.08, 0.002, '#f2ead8');
      }
      // beckoning cat at the shelf end (white, red collar, one paw up)
      const ca = -sl / 2 + 0.18;
      sph('main', ca, 2.08, 0.12, 0.085, '#f6f2ea', 1, 1.15, 0.9); sph('main', ca, 2.24, 0.12, 0.075, '#f6f2ea', 1.1, 0.95, 0.95);
      for (const e of [-1, 1]) sph('main', ca + e * 0.045, 2.31, 0.12, 0.025, '#f6f2ea', 1, 1.3, 0.6);
      box('main', ca, 2.15, 0.12, 0.13, 0.025, 0.15, '#c8282a'); sph('main', ca, 2.14, 0.2, 0.018, '#e8c040');
      sph('main', ca + 0.07, 2.2, 0.15, 0.03, '#f6f2ea', 1, 1.6, 1);
      for (const e of [-1, 1]) box('main', ca + e * 0.028, 2.25, 0.19, 0.016, 0.006, 0.004, '#222');
    }
    if (H > 2.8 && du + 0.62 < 0.3) { // small TV high in the corner by the counter end, tilted down
      obj(Math.min(0.15, du + 0.95), bw - 0.18, fz);
      box('main', 0, 2.5, 0.04, 0.05, H - 2.5, 0.05, '#1a1a1a');
      box('main', 0, 2.2, 0.08, 0.62, 0.38, 0.06, '#151515', { rx: -0.2 });
      box('glow', 0, 2.21, 0.115, 0.56, 0.32, 0.004, '#4a7aa8', { rx: -0.2 });
    }
  }
  return finish(room);
}

// ═════════════════════════════════════════ clothing ═════════════════════════════════════════
const RUNS = [['#1a1a1a', '#2a2a2e', '#3a3a40'], ['#2a3a5a', '#3a4e78', '#5a6e98'], ['#5a4a32', '#7a6440', '#9a8058'], ['#6a2a22', '#8a3a2a', '#a8503a'], ['#3a4a32', '#50643e', '#6a7e52'], ['#d8d0c0', '#c8bea8', '#b8ac94']];
function rail(len, R, runs, shirts = false) {
  // rail along object x at 1.62 m (jackets) / 1.45 (shirts), garments perpendicular
  const y = shirts ? 1.45 : 1.62;
  box('main', 0, y, 0, len, 0.025, 0.025, '#2a2a2a');
  let a = -len / 2 + 0.08, ri = 0;
  while (a < len / 2 - 0.08) {
    const run = runs[ri % runs.length]; ri++;
    const n = 4 + ((R() * 4) | 0);
    for (let k = 0; k < n && a < len / 2 - 0.08; k++) {
      const col = run[Math.min(run.length - 1, (k * run.length / n) | 0)], gl = shirts ? 0.68 : 0.78 + R() * 0.12;
      box('main', a, y - 0.06, 0, 0.006, 0.06, 0.36, '#c8b898', { rx: 0 });
      box('main', a, y - 0.06 - gl, 0, 0.05, gl, 0.46, col);
      box('main', a, y - 0.08, 0, 0.055, 0.04, 0.2, col);
      a += 0.07 + R() * 0.02;
    }
    a += 0.06;
  }
}
function mannequin(jacket, pants, R) {
  cyl('main', 0, 0, 0, 0.18, 0.2, 0.03, 16, '#2a2a2a');
  cyl('main', 0, 0.03, 0, 0.015, 0.015, 0.75, 6, '#9a9a9a');
  cyl('main', -0.09, 0.15, 0, 0.065, 0.055, 0.8, 10, pants); cyl('main', 0.09, 0.15, 0, 0.065, 0.055, 0.8, 10, pants);
  cyl('main', 0, 0.9, 0, 0.17, 0.15, 0.2, 14, pants);
  cyl('main', 0, 1.05, 0, 0.21, 0.18, 0.5, 14, jacket);
  box('main', 0, 1.05, 0.12, 0.08, 0.48, 0.1, jacket);
  for (const sx of [-1, 1]) cyl('main', sx * 0.25, 0.86, 0, 0.055, 0.06, 0.62, 8, jacket, { rx: 0 });
  cyl('main', 0, 1.55, 0, 0.045, 0.05, 0.1, 8, '#e8e4dc');
  sph('main', 0, 1.74, 0, 0.1, '#ece8e0', 0.85, 1.15, 0.95);
  box('main', 0, 1.42, 0.13, 0.22, 0.12, 0.04, jacket === '#d8d0c0' ? '#8a7a60' : '#d8d0c0', { rx: -0.3 });
}
function clothing(room) {
  begin(room, false);
  const { Hw, V1, H } = C, R = rng(5050);
  try { rooms.setFinish?.(room, { floor: 'wood' }); } catch (e) { /* kit missing: keep its floor */ }
  const oak = '#b88a5a', black = '#1e1e1e';
  // left wall: jacket rail + shelf above
  const jv0 = 1.8, jv1 = Math.min(6.4, V1 - 2.9), jl = jv1 - jv0;
  obj(-Hw + 0.32, (jv0 + jv1) / 2, yawL(1, 0));
  for (const e of [-1, 1]) box('main', e * jl / 2, 0, -0.3, 0.04, 2.0, 0.04, black);
  rail(jl - 0.1, R, [RUNS[0], RUNS[1], RUNS[2], RUNS[3]]);
  box('main', 0, 1.95, -0.12, jl, 0.03, 0.36, oak);
  for (let k = 0; k < 7; k++) { const a = -jl / 2 + 0.35 + k * (jl - 0.7) / 6, col = RUNS[k % 6][1]; for (let s = 0; s < 4; s++) box('main', a, 1.98 + s * 0.045, -0.12, 0.32, 0.04, 0.28, s % 2 ? col : RUNS[k % 6][0]); }
  // shoe plinth under the jackets
  box('main', 0, 0, -0.05, jl - 0.1, 0.12, 0.42, '#2a2622');
  if (HI) for (let k = 0; k < Math.floor((jl - 0.3) / 0.36); k++) {
    const a = -jl / 2 + 0.3 + k * 0.36, sc = ['#1a1a1a', '#e8e4dc', '#6a4028', '#2a3a5a', '#b8b0a0'][k % 5];
    for (const o of [-0.055, 0.055]) { box('main', a + o, 0.12, 0.0, 0.09, 0.07, 0.26, sc, { ry: 0.08 }); box('main', a + o, 0.12, 0.09, 0.092, 0.012, 0.27, '#d8d4cc', { ry: 0.08 }); }
  }
  osolid(-jl / 2, jl / 2, -0.32, 0.3, 2.0);
  quad('glow', 0, 2.6, -0.29, 1.6, 0.6, CL.cloName);
  // right wall: cubby shelving with folded stacks
  const sv0 = 1.8, sv1 = Math.min(5.2, V1 - 3.0), sl = sv1 - sv0;
  obj(Hw - 0.03, (sv0 + sv1) / 2, yawL(-1, 0));
  box('main', 0, 0, -0.02, sl, 2.2, 0.04, '#d8cfc0');
  const nc = Math.max(2, Math.round(sl / 0.55)), cw = sl / nc;
  for (let r = 0; r <= 4; r++) box('main', 0, r * 0.5 + 0.08, 0.2, sl, 0.03, 0.44, oak);
  for (let k = 0; k <= nc; k++) box('main', -sl / 2 + k * cw, 0.08, 0.2, 0.03, 2.03, 0.44, oak);
  for (let r = 0; r < 4; r++) for (let k = 0; k < nc; k++) {
    const run = RUNS[(r * 2 + k) % 6], a = -sl / 2 + cw * (k + 0.5), n = 4 + ((R() * 4) | 0);
    for (let s = 0; s < n + 2; s++) box('main', a + (R() - 0.5) * 0.02, r * 0.5 + 0.11 + s * 0.036, 0.22, Math.min(0.3, cw - 0.14), 0.034, 0.3, run[s % run.length], { pz: [CL.stack, run[s % run.length]] });
  }
  osolid(-sl / 2, sl / 2, -0.04, 0.44, 2.2);
  // centre table with folded stacks
  obj(0, 2.9, yawL(0, 1));
  box('main', 0, 0.72, 0, 1.4, 0.05, 0.9, oak, { py: [CL.wood, '#c89a6a'] });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box('main', sx * 0.64, 0, sz * 0.38, 0.05, 0.72, 0.05, black);
  for (let k = 0; k < 8; k++) { const run = RUNS[(k + 1) % 6], a = -0.48 + (k % 4) * 0.32, b = k < 4 ? -0.2 : 0.2, n = 4 + ((R() * 4) | 0); for (let s = 0; s < n; s++) { const sc = [CL.stack, run[s % 3]]; box('main', a + (R() - 0.5) * 0.015, 0.77 + s * 0.034, b, 0.27, 0.032, 0.24, run[s % 3], { pz: sc, nz: sc, px: sc, nx: sc }); } }
  quad('main', 0, 1.06, -0.02, 0.2, 0.1, CL.tag, '#ffffff', 0, -0.6);
  osolid(-0.7, 0.7, -0.45, 0.45, 0.8);
  // free-standing shirt rail along v at the centre
  const rv0 = 4.4, rv1 = Math.min(5.9, V1 - 3.0), rl = rv1 - rv0;
  obj(0, (rv0 + rv1) / 2, yawL(1, 0));
  for (const e of [-1, 1]) { box('main', e * rl / 2, 0, 0, 0.03, 1.5, 0.03, '#b8bcc0'); box('main', e * rl / 2, 0, 0, 0.06, 0.03, 0.5, '#b8bcc0'); }
  rail(rl - 0.1, R, [RUNS[5], RUNS[1], RUNS[4]], true);
  osolid(-rl / 2, rl / 2, -0.26, 0.26, 1.5);
  // mannequins in the window
  const mq = [[-2.55, '#3a4e78', '#2a2a2e'], [-1.7, '#8a3a2a', '#d8d0c0'], [2.2, '#50643e', '#1a1a1a']];
  for (const [u, j, p] of mq) {
    obj(u, 0.78, yawL(0, -1));
    box('main', 0, 0, 0, 0.62, 0.12, 0.62, '#2a2a2a');
    obj(u, 0.78, yawL(0, -1) + (R() - 0.5) * 0.5);
    mannequin(j, p, R);
    obj(u, 0.78, 0); ocirc(0, 0, 0.32, 1.8);
  }
  // mirror on the left wall
  obj(-Hw + 0.04, jv1 + 0.65, yawL(1, 0));
  box('main', 0, 0.05, 0, 0.74, 1.95, 0.04, '#2a2a2a');
  quad('glow', 0, 1.02, 0.025, 0.66, 1.86, CL.mirror);
  // fitting rooms (back left)
  const fu0 = -Hw, fu1 = Math.min(-0.5, Hw - 2.2), fv0 = V1 - 1.25, fw = (fu1 - fu0) / 2;
  for (let k = 0; k < 3; k++) { obj(fu0 + k * fw, (fv0 + V1) / 2, 0); box('main', 0, 0, 0, 0.05, 2.15, V1 - fv0, '#e8e2d8'); }
  obj((fu0 + fu1) / 2, fv0, 0);
  box('main', 0, 2.15, 0, fu1 - fu0 + 0.05, 0.08, 0.05, '#e8e2d8');
  quad('main', 0, 2.38, -0.03, 0.7, 0.35, CL.fitting, '#ffffff', yawL(0, -1));
  for (let k = 0; k < 2; k++) {
    obj(fu0 + fw * (k + 0.5), fv0 + 0.06, yawL(0, -1));
    box('main', 0, 2.08, 0, fw - 0.06, 0.02, 0.02, '#888');
    box('main', 0, 0.12, 0, fw - 0.1, 1.94, 0.03, '#5a544c', { pz: CL.curtain, nz: CL.curtain });
  }
  obj((fu0 + fu1) / 2, (fv0 + V1) / 2, 0); osolid(-(fu1 - fu0) / 2 - 0.03, (fu1 - fu0) / 2 + 0.03, -(V1 - fv0) / 2, (V1 - fv0) / 2, 2.15);
  // counter (back right) with assistant behind
  const ku0 = Math.max(fu1 + 1.2, 0.2), ku1 = Hw - 0.75, kv = V1 - 1.65, kl = ku1 - ku0;
  obj((ku0 + ku1) / 2, kv, yawL(0, -1));
  box('main', 0, 0, 0, kl, 0.95, 0.55, '#2a2a2a', { pz: [CL.wood, '#9a7048'] });
  box('main', 0, 0.95, 0, kl + 0.06, 0.04, 0.6, oak);
  box('main', -kl / 4, 0.99, -0.05, 0.28, 0.02, 0.2, '#222'); box('glow', -kl / 4, 1.0, -0.05, 0.24, 0.18, 0.012, '#9ad8ff', { rx: -0.35 });
  for (let k = 0; k < 4; k++) box('main', kl / 4, 0.99 + k * 0.012, 0, 0.34, 0.01, 0.24, '#d8c8a8');
  box('main', kl / 3, 0.99, 0.15, 0.2, 0.18, 0.12, '#1a1a1a');
  osolid(-kl / 2, kl / 2, -0.28, 0.28, 1.0);
  // plant in the front-right corner
  obj(Hw - 0.4, 1.4, 0);
  cyl('main', 0, 0, 0, 0.2, 0.16, 0.42, 12, '#d8d2c4');
  for (let k = 0; k < (HI ? 7 : 3); k++) sph('main', (R() - 0.5) * 0.35, 0.7 + R() * 0.8, (R() - 0.5) * 0.35, 0.16 + R() * 0.08, '#3a5a2a');
  ocirc(0, 0, 0.25, 1.2);
  // track lights
  for (const u of [-1.3, 1.3]) {
    obj(u, V1 / 2, 0); box('main', 0, H - 0.04, 0, 0.04, 0.03, V1 - 1.2, '#1a1a1a');
    for (let k = 0; k < 5; k++) {
      const b = -(V1 - 1.6) / 2 + k * (V1 - 1.6) / 4, rx = u < 0 ? 0 : 0;
      box('main', 0, H - 0.1, b, 0.03, 0.06, 0.03, '#1a1a1a');
      cyl('main', 0, H - 0.26, b, 0.05, 0.05, 0.16, 10, '#1a1a1a', { rx: 0.5 * (k % 2 ? 1 : -1) + rx });
      sph('hot', 0, H - 0.3, b + 0.07 * (k % 2 ? 1 : -1), 0.035, '#fff2dc');
    }
  }
  obj(Hw - 0.02, V1 - 3.2 > sv1 ? (sv1 + V1 - 2.2) / 2 : V1 - 2.6, yawL(-1, 0)); quad('main', 0, 1.6, 0.005, 0.45, 0.9, CL.poster2);
  // back wall behind the counter (review: a bare white wall faced the door): name panel over two floating shelves of
  // folded stacks, shoe boxes and paper bags. Staff side only, above the counter line.
  { const s0 = ku0 - 0.1, s1 = Hw - 0.06, sl = s1 - s0;
    if (sl > 0.9) {
      obj((s0 + s1) / 2, V1 - 0.01, yawL(0, -1));
      if (H > 2.9) { box('main', 0, 2.2, 0.01, Math.min(1.62, sl - 0.1), 0.66, 0.02, '#d8d0c4'); quad('glow', 0, 2.53, 0.022, Math.min(1.5, sl - 0.2), 0.56, CL.cloName); }
      for (let r = 0; r < 2; r++) {
        const y = r ? 1.72 : 1.28;
        box('main', 0, y - 0.03, 0.15, sl, 0.03, 0.3, oak);
        let a = -sl / 2 + 0.2, k = 0;
        while (a < sl / 2 - 0.2) {
          if (r === 0) { const run = RUNS[(k + 2) % 6]; for (let s = 0; s < 5; s++) box('main', a, y + s * 0.034, 0.16, 0.28, 0.032, 0.24, run[s % 3], { pz: [CL.stack, run[s % 3]] }); a += 0.38; }
          else if (k % 2 === 0) { for (let s = 0; s < 2; s++) box('main', a, y + s * 0.125, 0.15, 0.32, 0.12, 0.2, s ? '#e8e2d6' : '#c8703a'); a += 0.42; }
          else { box('main', a, y, 0.13, 0.26, 0.3, 0.1, k % 4 === 1 ? '#e6dccb' : '#1e1e1e'); box('main', a, y + 0.3, 0.13, 0.12, 0.08, 0.012, '#8a7a60'); a += 0.36; }
          k++;
        }
      }
    }
  }
  // spots: jacket rail and centre rail
  obj(-Hw + 1.15, (jv0 + jv1) / 2, 0); ospot('rack', 0, 0, -C.S, 0, 'Browse jackets', '試着', 1.0);
  obj(-0.85, (rv0 + rv1) / 2, 0); ospot('rack', 0, 0, C.S, 0, 'Browse jackets', '試着', 0.8);
  obj((ku0 + ku1) / 2, kv + 0.75, 0); operson(0, 0, 0, -1, { pose: 'counter', look: { outfit: 'suit', seed: 71 }, glance: true }, false);
  return finish(room);
}

// ═════════════════════════════════════════ init / update ═════════════════════════════════════════
const ANIM = []; // {group, kind}
let animT = 0, scrStep = -1;
export function init() {
  if (FURNISHED.length) return;
  HI = !G.quality || G.quality.level !== 'low';
  const mine = ROOMS.filter(r => (r.kind === 'konbini' || r.kind === 'arcade' || r.kind === 'ramen' || r.kind === 'clothing') && !r.upper && r.door);
  if (!mine.length) return;
  paintAtlas(mine);
  makeScreens(); makeSteam();
  let k = 0;
  for (const room of mine) {
    try {
      let res = null;
      if (room.kind === 'konbini') res = konbini(room, k++ % 2);
      else if (room.kind === 'arcade') { res = arcade(room); if (res) ANIM.push({ group: res.group, kind: 'screens' }); }
      else if (room.kind === 'ramen') { res = ramen(room); if (res) ANIM.push({ group: res.group, kind: 'steam' }); }
      else if (room.kind === 'clothing') res = clothing(room);
      room.data = room.data || {}; room.data.furnished = 'interiors_a';
    } catch (e) {
      // a room that fails is taken out cleanly: no half-registered colliders, spots or people
      console.error('[interiors_a] ' + room.id + ': ' + (e && e.message), e);
      if (C && C.room === room) {
        for (const c of C.cols) { try { removeCollider(c); } catch (_) { /* ignore */ } }
        for (const sp of C.spots) removeSpot(sp);
        for (const h of C.handles) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
      }
    }
  }
  C = null;
}
export function update(dt) {
  if (!ANIM.length) return;
  animT += dt || 0;
  for (let i = 0; i < ANIM.length; i++) {
    const a = ANIM[i];
    if (!a.group.visible) continue;
    if (a.kind === 'screens' && SCREEN_TEX) { const s = Math.floor(animT * 6) & 3; if (s !== scrStep) { scrStep = s; SCREEN_TEX.offset.y = -s * 0.25; } }
    else if (a.kind === 'steam' && STEAM_TEX) STEAM_TEX.offset.y = -((animT * 0.18) % 1);
  }
}
