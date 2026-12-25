// rooms3/electronics.js — furnishing of the round-3 room of kind "electronics" (Denkiya Raijin 電器屋 ライジン).
// One agent owns this file. Called by interiors_d.js: init() once, update(dt) every frame, stats() → {calls, tris, spots}.
//
// PROGRESS NOTES (round 3)
//   done: atlas (box art of 16 invented products, phone / tablet / laptop screens, price tags, section signs, banners,
//         posters, pegboards, repair mat, signs), animated demo texture shared by every TV, the whole room (TV wall,
//         left wall shelving + accessory pegboard, display tables with devices on security stands, headphone trees,
//         counter with glass lens case + POS + repair corner with lamp and open phone, back shelves, ceiling lights, duct,
//         banners, hanging drone (turns), robot vacuum in a demo pen (drives), floor zones, window stickers),
//         collision, the 'gadgets' spot, staff + customers, low-quality skip of small decor, lazy retry if the room
//         appears late, clean take-down on error.
//   in progress: —
//   not started: —
//
// Everything is built in the room-local frame of rooms.js (u right as you walk in, v into the room, door at u = v = 0),
// so it fits whatever rectangle / facing the shell agent gives the room. Mesh frame: x = -u, z = v (rotation.y = yawIn).
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, tint, JP_FONT } from '../../core/util.js';

const KIND = 'electronics';
let ROOM = null, BUILT = false, FAILED = false, retryT = 0, tries = 0;
const STATS = { calls: 0, tris: 0, spots: [] };
export function stats() { return STATS; }

// ═════════════════════════════════════════ atlas (one 1024² canvas) ═════════════════════════════════════════
const AS = 1024;
let AX = null, ATLAS = null, DEMO = null;
const CL = {};
let WU = 0.5 / AS, WV = 1 - 0.5 / AS;
const PEND = [];
/** Queue an atlas cell of w × h pixels; draw(ctx, dw, dh) paints it in design units (dw × dh, scaled to fit). */
function cell(name, w, h, draw, dw = w, dh = h) { PEND.push({ name, w, h, draw, dw, dh }); }
/** Skyline packing (tallest first), then paint every queued cell. */
function packAtlas() {
  const G4 = 4, NC = AS / G4, sky = new Int32Array(NC);
  PEND.sort((a, b) => b.h - a.h || b.w - a.w);
  for (const p of PEND) {
    const wc = Math.ceil((p.w + 4) / G4);
    let bx = 0, by = 1e9;
    for (let x = 0; x + wc <= NC; x++) { let y = 0; for (let k = x; k < x + wc; k++) if (sky[k] > y) y = sky[k]; if (y < by) { by = y; bx = x; } }
    for (let k = bx; k < bx + wc; k++) sky[k] = by + p.h + 4;
    const x = bx * G4 + 2, y = by + 2, w = p.w, h = p.h;
    if (y + h > AS) console.warn('[electronics] atlas full at ' + p.name);
    else {
      AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y); AX.scale(w / p.dw, h / p.dh);
      try { p.draw(AX, p.dw, p.dh); } catch (e) { console.warn('[electronics] paint ' + p.name, e); }
      AX.restore();
    }
    CL[p.name] = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS, w, h };
  }
  PEND.length = 0;
}
/** Sub-rectangle i of n across, j of m down (from the top). */
function sub(c, i, n, j = 0, m = 1) {
  const du = (c.u1 - c.u0) / n, dv = (c.v1 - c.v0) / m;
  return { u0: c.u0 + du * i, u1: c.u0 + du * (i + 1), v0: c.v1 - dv * (j + 1), v1: c.v1 - dv * j };
}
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
function bolt(c, x, y, s, col) { // the shop's lightning mark
  c.fillStyle = col; c.beginPath();
  c.moveTo(x + 0.15 * s, y - 0.5 * s); c.lineTo(x - 0.3 * s, y + 0.08 * s); c.lineTo(x - 0.02 * s, y + 0.08 * s);
  c.lineTo(x - 0.15 * s, y + 0.5 * s); c.lineTo(x + 0.3 * s, y - 0.1 * s); c.lineTo(x + 0.02 * s, y - 0.1 * s); c.closePath(); c.fill();
}

// invented brands + products (box art)
const PRODUCTS = [
  { k: 'phones', brand: 'HIBIKI', jp: 'ヘッドホン', en: 'NC-700', bg: '#1d1f24', fg: '#e8e8e8', ac: '#e8b040', w: 0.22, h: 0.25, d: 0.1 },
  { k: 'buds', brand: 'HIBIKI', jp: 'ワイヤレスイヤホン', en: 'AIR PODLET', bg: '#f2f2ee', fg: '#222', ac: '#3a8ad8', w: 0.12, h: 0.14, d: 0.05 },
  { k: 'speaker', brand: 'NAMI', jp: 'スピーカー', en: 'WAVE BOX', bg: '#2a6ab0', fg: '#fff', ac: '#ffd200', w: 0.2, h: 0.2, d: 0.18 },
  { k: 'router', brand: 'TSUNAGU', jp: 'Wi-Fiルーター', en: 'MESH 7', bg: '#f4f6f8', fg: '#1a3a6a', ac: '#20a8c8', w: 0.28, h: 0.22, d: 0.08 },
  { k: 'keyboard', brand: 'KUMOTEC', jp: 'キーボード', en: 'TYPE-ONE', bg: '#33363a', fg: '#fff', ac: '#8ac83a', w: 0.44, h: 0.15, d: 0.05 },
  { k: 'mouse', brand: 'KUMOTEC', jp: 'マウス', en: 'GLIDE', bg: '#7a3fb0', fg: '#fff', ac: '#f2d43a', w: 0.12, h: 0.16, d: 0.07 },
  { k: 'camera', brand: 'MIRU', jp: 'ミラーレス', en: 'M-5 KIT', bg: '#111214', fg: '#f4f4ee', ac: '#d8262e', w: 0.24, h: 0.2, d: 0.16 },
  { k: 'drone', brand: 'KAZE', jp: 'ドローン', en: 'AIR 2', bg: '#e8ecef', fg: '#1a1a1a', ac: '#f07a2a', w: 0.32, h: 0.22, d: 0.12 },
  { k: 'watch', brand: 'RAIJIN', jp: 'スマートウォッチ', en: 'PULSE', bg: '#d8262e', fg: '#fff', ac: '#ffd200', w: 0.12, h: 0.12, d: 0.1 },
  { k: 'battery', brand: 'PIKARI', jp: 'モバイルバッテリー', en: '20000mAh', bg: '#f2d43a', fg: '#222', ac: '#222', w: 0.14, h: 0.18, d: 0.04 },
  { k: 'pad', brand: 'RAIJIN', jp: 'コントローラー', en: 'PLAY PAD', bg: '#20a8c8', fg: '#fff', ac: '#f4f4ee', w: 0.2, h: 0.16, d: 0.08 },
  { k: 'cable', brand: 'PIKARI', jp: '充電ケーブル', en: 'USB-C 2m', bg: '#f4f4ee', fg: '#c81a22', ac: '#c81a22', w: 0.1, h: 0.16, d: 0.03 },
  { k: 'bulb', brand: 'PIKARI', jp: 'スマート電球', en: 'GLOW', bg: '#f0a419', fg: '#fff', ac: '#fff6c8', w: 0.1, h: 0.14, d: 0.1 },
  { k: 'webcam', brand: 'MIRU', jp: 'ウェブカメラ', en: 'HD CAM', bg: '#1f8a4c', fg: '#fff', ac: '#f4f4ee', w: 0.14, h: 0.18, d: 0.08 },
  { k: 'ssd', brand: 'KUMOTEC', jp: 'ポータブルSSD', en: '1TB', bg: '#3a3e46', fg: '#fff', ac: '#e85a9a', w: 0.12, h: 0.16, d: 0.04 },
  { k: 'case', brand: 'NAMI', jp: 'スマホケース', en: 'SOFT', bg: '#e85a9a', fg: '#fff', ac: '#fff', w: 0.1, h: 0.18, d: 0.03 },
];
function icon(c, k, x, y, s, col, ac) { // product silhouette centred at (x, y), size s
  c.fillStyle = col; c.strokeStyle = col; c.lineWidth = s * 0.07; c.lineCap = 'round';
  const circ = (cx, cy, r, f = true) => { c.beginPath(); c.arc(cx, cy, r, 0, 7); if (f) c.fill(); else c.stroke(); };
  switch (k) {
    case 'phones': c.beginPath(); c.arc(x, y + s * 0.05, s * 0.33, Math.PI, 0); c.stroke();
      rr(c, x - s * 0.42, y, s * 0.16, s * 0.3, s * 0.06); c.fill(); rr(c, x + s * 0.26, y, s * 0.16, s * 0.3, s * 0.06); c.fill(); break;
    case 'buds': rr(c, x - s * 0.28, y - s * 0.05, s * 0.56, s * 0.34, s * 0.14); c.fill(); c.fillStyle = ac; circ(x - s * 0.12, y + s * 0.12, s * 0.07); circ(x + s * 0.12, y + s * 0.12, s * 0.07); break;
    case 'speaker': rr(c, x - s * 0.3, y - s * 0.35, s * 0.6, s * 0.7, s * 0.1); c.fill(); c.fillStyle = ac; circ(x, y - s * 0.14, s * 0.1); circ(x, y + s * 0.14, s * 0.16); break;
    case 'router': rr(c, x - s * 0.38, y, s * 0.76, s * 0.22, s * 0.05); c.fill();
      for (const dx of [-0.28, 0, 0.28]) { c.beginPath(); c.moveTo(x + dx * s, y); c.lineTo(x + dx * s * 1.2, y - s * 0.35); c.stroke(); }
      c.fillStyle = ac; for (let i = 0; i < 4; i++) circ(x - s * 0.24 + i * s * 0.12, y + s * 0.11, s * 0.025); break;
    case 'keyboard': rr(c, x - s * 0.45, y - s * 0.16, s * 0.9, s * 0.32, s * 0.04); c.fill(); c.fillStyle = ac;
      for (let r = 0; r < 3; r++) for (let i = 0; i < 9; i++) c.fillRect(x - s * 0.41 + i * s * 0.092, y - s * 0.12 + r * s * 0.085, s * 0.07, s * 0.06); break;
    case 'mouse': c.beginPath(); c.ellipse(x, y, s * 0.2, s * 0.32, 0, 0, 7); c.fill(); c.strokeStyle = ac; c.beginPath(); c.moveTo(x, y - s * 0.3); c.lineTo(x, y - s * 0.08); c.stroke(); break;
    case 'camera': rr(c, x - s * 0.4, y - s * 0.22, s * 0.8, s * 0.48, s * 0.06); c.fill(); c.fillRect(x - s * 0.12, y - s * 0.32, s * 0.24, s * 0.12);
      c.fillStyle = '#555'; circ(x, y + s * 0.03, s * 0.19); c.fillStyle = ac; circ(x, y + s * 0.03, s * 0.1); c.fillStyle = '#88aadd'; circ(x - s * 0.03, y, s * 0.04); break;
    case 'drone': c.lineWidth = s * 0.06; c.beginPath(); c.moveTo(x - s * 0.32, y - s * 0.2); c.lineTo(x + s * 0.32, y + s * 0.2); c.moveTo(x + s * 0.32, y - s * 0.2); c.lineTo(x - s * 0.32, y + s * 0.2); c.stroke();
      rr(c, x - s * 0.12, y - s * 0.08, s * 0.24, s * 0.16, s * 0.04); c.fill(); c.strokeStyle = ac; c.lineWidth = s * 0.03;
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) circ(x + dx * s * 0.32, y + dy * s * 0.2, s * 0.12, false); break;
    case 'watch': c.fillRect(x - s * 0.12, y - s * 0.45, s * 0.24, s * 0.9); rr(c, x - s * 0.2, y - s * 0.22, s * 0.4, s * 0.44, s * 0.1); c.fill();
      c.fillStyle = '#111'; rr(c, x - s * 0.15, y - s * 0.17, s * 0.3, s * 0.34, s * 0.07); c.fill(); c.fillStyle = ac; T(c, '10:24', x, y, s * 0.1, ac); break;
    case 'battery': rr(c, x - s * 0.2, y - s * 0.36, s * 0.4, s * 0.72, s * 0.08); c.fill(); bolt(c, x, y, s * 0.4, '#fff'); break;
    case 'pad': rr(c, x - s * 0.42, y - s * 0.16, s * 0.84, s * 0.32, s * 0.16); c.fill(); c.fillStyle = ac;
      c.fillRect(x - s * 0.3, y - s * 0.03, s * 0.16, s * 0.06); c.fillRect(x - s * 0.25, y - s * 0.08, s * 0.06, s * 0.16);
      circ(x + s * 0.24, y - s * 0.05, s * 0.04); circ(x + s * 0.31, y + s * 0.03, s * 0.04); circ(x + s * 0.17, y + s * 0.03, s * 0.04); break;
    case 'cable': c.lineWidth = s * 0.05; for (let i = 0; i < 3; i++) circ(x, y, s * (0.14 + i * 0.07), false);
      c.fillRect(x + s * 0.3, y - s * 0.32, s * 0.08, s * 0.16); break;
    case 'bulb': circ(x, y - s * 0.08, s * 0.24); c.fillStyle = ac; circ(x, y - s * 0.08, s * 0.14); c.fillStyle = col; c.fillRect(x - s * 0.1, y + s * 0.14, s * 0.2, s * 0.18); break;
    case 'webcam': circ(x, y - s * 0.1, s * 0.22); c.fillStyle = '#222'; circ(x, y - s * 0.1, s * 0.1); c.fillStyle = col; c.fillRect(x - s * 0.04, y + s * 0.1, s * 0.08, s * 0.2); c.fillRect(x - s * 0.2, y + s * 0.28, s * 0.4, s * 0.06); break;
    case 'ssd': rr(c, x - s * 0.24, y - s * 0.34, s * 0.48, s * 0.68, s * 0.06); c.fill(); c.fillStyle = ac; c.fillRect(x - s * 0.24, y + s * 0.18, s * 0.48, s * 0.06); break;
    case 'case': rr(c, x - s * 0.18, y - s * 0.38, s * 0.36, s * 0.76, s * 0.08); c.fill(); c.fillStyle = ac; circ(x - s * 0.08, y - s * 0.27, s * 0.05); break;
    default: rr(c, x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6, s * 0.1); c.fill();
  }
}
function paintBoxArt(c, p, w, h) {
  c.fillStyle = p.bg; c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(255,255,255,0.12)'; c.beginPath(); c.moveTo(0, h * 0.75); c.lineTo(w, h * 0.35); c.lineTo(w, h * 0.55); c.lineTo(0, h * 0.95); c.fill();
  T(c, p.brand, 6, 13, 13, p.fg, { a: 'left', f: 'Arial, sans-serif' });
  c.fillStyle = p.ac; c.fillRect(6, 22, 26, 3);
  icon(c, p.k, w / 2, h * 0.5, w * 0.62, p.fg, p.ac);
  T(c, p.jp, w / 2, h - 26, 12, p.fg, { max: w - 8 });
  T(c, p.en, w / 2, h - 10, 11, p.ac, { f: 'Arial, sans-serif', max: w - 8 });
}
const WALL = ['#2a5fb0', '#d8262e', '#1f8a4c', '#7a3fb0', '#f07a2a', '#20a8c8'];
function paintPhone(c, w, h, i) {
  const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, WALL[i % 6]); g.addColorStop(1, WALL[(i + 2) % 6]);
  c.fillStyle = '#060608'; c.fillRect(0, 0, w, h);
  c.fillStyle = g; rr(c, 2, 2, w - 4, h - 4, 8); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.18)'; c.beginPath(); c.arc(w * 0.8, h * 0.25, w * 0.5, 0, 7); c.fill();
  T(c, ['21:47', '9:41', '22:10', '18:05', '23:30', '7:15'][i % 6], w / 2, h * 0.2, 17, '#fff', { f: 'Arial, sans-serif' });
  T(c, '12月7日 日曜日', w / 2, h * 0.31, 7, 'rgba(255,255,255,0.85)');
  for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) { c.fillStyle = ['#fff', '#ffd200', '#5ee8ff', '#8ac83a', '#ff8ab0'][(r * 4 + k + i) % 5]; rr(c, 6 + k * 14, h * 0.48 + r * 15, 10, 10, 3); c.fill(); }
  c.fillStyle = 'rgba(255,255,255,0.35)'; rr(c, 5, h - 18, w - 10, 13, 6); c.fill();
  c.fillStyle = '#000'; rr(c, w / 2 - 8, 5, 16, 5, 2.5); c.fill();
}
function paintTablet(c, w, h, i) {
  c.fillStyle = '#050506'; c.fillRect(0, 0, w, h);
  const sky = c.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, ['#1a2a5a', '#f08a4a', '#3a8ad8'][i]); sky.addColorStop(1, ['#e88a5a', '#3a2a5a', '#c8e8ff'][i]);
  c.fillStyle = sky; c.fillRect(3, 3, w - 6, h - 6);
  c.fillStyle = 'rgba(255,240,200,0.9)'; c.beginPath(); c.arc(w * 0.7, h * 0.35, 9, 0, 7); c.fill();
  c.fillStyle = ['#2a1a3a', '#1a1a2a', '#3a6a3a'][i]; c.beginPath(); c.moveTo(3, h - 3); c.lineTo(w * 0.3, h * 0.4); c.lineTo(w * 0.5, h * 0.62); c.lineTo(w * 0.72, h * 0.45); c.lineTo(w - 3, h - 3); c.fill();
  T(c, ['VIVID 8K', 'RAIJIN TAB', 'PHOTO'][i], w * 0.28, h * 0.18, 10, '#fff', { f: 'Arial, sans-serif' });
}
function paintLaptop(c, w, h, i) {
  const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, ['#3a2a7a', '#0a4a6a'][i]); g.addColorStop(1, ['#d84a8a', '#4ac8a8'][i]);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(245,245,250,0.94)'; rr(c, w * 0.12, h * 0.14, w * 0.56, h * 0.56, 4); c.fill();
  c.fillStyle = '#d8dce4'; c.fillRect(w * 0.12, h * 0.14, w * 0.56, 9);
  for (let k = 0; k < 5; k++) { c.fillStyle = '#9aa4b4'; c.fillRect(w * 0.16, h * 0.3 + k * 8, w * (0.2 + (k * 37 % 30) / 100), 3); }
  c.fillStyle = 'rgba(255,255,255,0.3)'; c.fillRect(0, h - 10, w, 10);
  for (let k = 0; k < 7; k++) { c.fillStyle = WALL[k % 6]; rr(c, w * 0.3 + k * 9, h - 9, 7, 7, 2); c.fill(); }
}
const PRICES = ['¥128,000', '¥39,800', '¥12,980', '¥89,800', '¥4,980', '¥59,800', '¥24,800', '¥198,000'];
function paintTag(c, w, h, i) { // one yellow price card
  c.fillStyle = '#ffe23a'; c.fillRect(0, 0, w, h);
  c.fillStyle = '#d8202a'; c.fillRect(0, 0, w, h * 0.32);
  T(c, i % 3 === 0 ? '特価' : i % 3 === 1 ? '新製品' : 'おすすめ', w / 2, h * 0.17, h * 0.22, '#fff');
  T(c, PRICES[i % 8], w / 2, h * 0.6, h * 0.3, '#c81a22', { f: 'Arial, sans-serif', max: w - 6 });
  T(c, '税込 ポイント10%', w / 2, h * 0.87, h * 0.13, '#333', { max: w - 4 });
}
function paintSign(c, w, h, jp, en, bg = '#d41e28', fg = '#fff', en2 = '#ffe680') {
  c.fillStyle = bg; c.fillRect(0, 0, w, h);
  c.fillStyle = '#ffd200'; c.fillRect(0, h - 5, w, 5);
  bolt(c, h * 0.45, h * 0.47, h * 0.7, '#ffd200');
  T(c, jp, w * 0.5 + h * 0.2, h * 0.38, h * 0.4, fg, { max: w - h * 1.2 });
  T(c, en, w * 0.5 + h * 0.2, h * 0.76, h * 0.2, en2, { f: 'Arial, sans-serif', max: w - h * 1.2 });
}
function paintAtlas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = AS;
  AX = cv.getContext('2d');
  AX.fillStyle = '#ffffff'; AX.fillRect(0, 0, AS, AS);
  cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  // box art, 16 × 104² (4 rows of 4 packed with the rest)
  for (let i = 0; i < PRODUCTS.length; i++) cell('art' + i, 88, 88, (c, w, h) => paintBoxArt(c, PRODUCTS[i], w, h), 104, 104);
  for (let i = 0; i < 6; i++) cell('ph' + i, 48, 100, (c, w, h) => paintPhone(c, w, h, i), 64, 132);
  for (let i = 0; i < 3; i++) cell('tab' + i, 112, 78, (c, w, h) => paintTablet(c, w, h, i), 132, 92);
  for (let i = 0; i < 2; i++) cell('lap' + i, 112, 73, (c, w, h) => paintLaptop(c, w, h, i), 132, 86);
  cell('tags', 448, 56, (c, w, h) => { for (let i = 0; i < 8; i++) { c.save(); c.translate(i * 64, 0); paintTag(c, 64, 64, i); c.restore(); } }, 512, 64);
  cell('strip', 448, 21, (c, w, h) => { // shelf-edge price rail
    c.fillStyle = '#f4f4ee'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8202a'; c.fillRect(0, 0, w, 3);
    for (let i = 0; i < 8; i++) { const x = i * 64 + 6; c.fillStyle = i % 3 === 0 ? '#ffe23a' : '#fff'; c.fillRect(x, 5, 52, 16); c.strokeStyle = '#bbb'; c.strokeRect(x, 5, 52, 16);
      T(c, PRICES[(i * 3) % 8], x + 26, 13, 10, '#c81a22', { f: 'Arial, sans-serif', max: 48 }); }
  }, 512, 24);
  cell('sgAudio', 352, 50, (c, w, h) => paintSign(c, w, h, 'オーディオ・PC周辺機器', 'AUDIO  ·  PC  ·  GAMING'), 448, 64);
  cell('sgAcc', 352, 50, (c, w, h) => paintSign(c, w, h, 'スマホアクセサリー', 'CABLES  ·  CASES  ·  CHARGERS', '#1d2a44'), 448, 64);
  cell('sgTV', 352, 50, (c, w, h) => paintSign(c, w, h, 'テレビ  4K・8K', 'VIVID SCREENS  —  PICK YOUR SIZE', '#111318'), 448, 64);
  cell('sgRepair', 352, 50, (c, w, h) => paintSign(c, w, h, '修理受付・ご相談', 'REPAIR & SERVICE  ·  SAME-DAY', '#1f6a3c'), 448, 64);
  cell('sgCam', 352, 50, (c, w, h) => paintSign(c, w, h, 'カメラ・交換レンズ', 'CAMERAS & LENSES', '#111318'), 448, 64);
  cell('front', 448, 84, (c, w, h) => { // counter front panel
    c.fillStyle = '#e9ebee'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d41e28'; c.fillRect(0, h * 0.62, w, h * 0.38); c.fillStyle = '#ffd200'; c.fillRect(0, h * 0.6, w, 4);
    bolt(c, 48, h * 0.32, 42, '#d41e28');
    T(c, '電器屋 ライジン', w * 0.47, h * 0.3, 30, '#c81a22');
    T(c, 'DENKIYA RAIJIN  ·  お会計 / 修理受付  CASHIER & REPAIR', w / 2, h * 0.81, 15, '#fff', { f: 'Arial, ' + JP_FONT, max: w - 20 });
  }, 512, 96);
  cell('cab', 448, 42, (c, w, h) => { // TV cabinet fascia
    c.fillStyle = '#16181c'; c.fillRect(0, 0, w, h);
    T(c, 'VIVID 8K  ·  全サイズ展示中  ON DISPLAY: 32″ – 75″', w / 2, h * 0.5, 18, '#e8ecf4', { f: 'Arial, ' + JP_FONT, max: w - 16 });
    c.fillStyle = '#ffd200'; c.fillRect(0, h - 3, w, 3);
  }, 512, 48);
  cell('sale', 288, 96, (c, w, h) => {
    c.fillStyle = '#d41e28'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffd200'; c.fillRect(0, 0, w, 8); c.fillRect(0, h - 8, w, 8);
    T(c, '年末大決算セール', w / 2, h * 0.38, 46, '#fff');
    T(c, 'YEAR-END SALE  —  UP TO 30% OFF', w / 2, h * 0.75, 22, '#ffe680', { f: 'Arial, sans-serif' });
  }, 384, 128);
  cell('thanks', 288, 96, (c, w, h) => {
    c.fillStyle = '#1d2a44'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffd200'; c.fillRect(0, h - 8, w, 8);
    T(c, 'ありがとうございました', w / 2, h * 0.4, 34, '#fff');
    T(c, 'THANK YOU — SEE YOU AGAIN', w / 2, h * 0.75, 20, '#9ec8ff', { f: 'Arial, sans-serif' });
  }, 384, 128);
  cell('points', 288, 96, (c, w, h) => {
    c.fillStyle = '#ffd200'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d41e28'; c.beginPath(); c.arc(64, h / 2, 50, 0, 7); c.fill();
    T(c, '10', 64, h / 2 - 6, 46, '#fff', { f: 'Arial Black, Arial, sans-serif' }); T(c, '倍', 64, h / 2 + 30, 16, '#fff');
    T(c, 'ポイント10倍', w * 0.6, h * 0.38, 40, '#c81a22');
    T(c, 'RAIJIN POINTS ×10 TODAY', w * 0.6, h * 0.74, 20, '#333', { f: 'Arial, sans-serif' });
  }, 384, 128);
  cell('newin', 288, 96, (c, w, h) => {
    c.fillStyle = '#111318'; c.fillRect(0, 0, w, h);
    T(c, '新製品 続々入荷', w / 2, h * 0.4, 40, '#ffd200');
    T(c, 'NEW ARRIVALS EVERY WEEK', w / 2, h * 0.76, 22, '#fff', { f: 'Arial, sans-serif' });
  }, 384, 128);
  cell('posterDrone', 160, 240, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#4aa8e8'); g.addColorStop(0.6, '#bfe4ff'); g.addColorStop(1, '#f4f0e0'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#3a6a4a'; c.beginPath(); c.moveTo(0, h * 0.78); c.lineTo(w * 0.35, h * 0.6); c.lineTo(w * 0.6, h * 0.72); c.lineTo(w, h * 0.55); c.lineTo(w, h); c.lineTo(0, h); c.fill();
    c.fillStyle = '#f4f4f4'; c.beginPath(); c.moveTo(w * 0.35, h * 0.6); c.lineTo(w * 0.42, h * 0.65); c.lineTo(w * 0.28, h * 0.65); c.fill();
    icon(c, 'drone', w / 2, h * 0.36, 120, '#222', '#f07a2a');
    T(c, '空を、撮ろう。', w / 2, h * 0.1, 24, '#fff');
    T(c, 'KAZE AIR 2', w / 2, h * 0.88, 22, '#1a1a1a', { f: 'Arial, sans-serif' });
    T(c, '4Kカメラ搭載  ¥89,800', w / 2, h * 0.95, 12, '#c81a22');
  }, 192, 288);
  cell('posterCam', 160, 240, (c, w, h) => {
    c.fillStyle = '#0c0d10'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(w / 2, h * 0.45, 4, w / 2, h * 0.45, 90); g.addColorStop(0, '#ff9a4a'); g.addColorStop(1, 'rgba(255,90,40,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    icon(c, 'camera', w / 2, h * 0.45, 130, '#1a1b1e', '#d8262e');
    T(c, '夜を、写す。', w / 2, h * 0.12, 24, '#fff');
    T(c, 'MIRU M-5', w / 2, h * 0.8, 26, '#fff', { f: 'Arial, sans-serif' });
    T(c, '夜景モード  NIGHT MODE', w / 2, h * 0.9, 12, '#ffb070');
  }, 192, 288);
  cell('pegAcc', 224, 336, (c, w, h) => { // accessory pegboard with blister packs
    c.fillStyle = '#e8e4dc'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 6; y < h; y += 12) for (let x = 6; x < w; x += 12) c.fillRect(x, y, 2, 2);
    const R = rng(77);
    for (let r = 0; r < 6; r++) for (let k = 0; k < 4; k++) {
      const x = 8 + k * 62, y = 8 + r * 62, p = PRODUCTS[[11, 15, 9, 1, 11, 15, 5, 14][(r * 4 + k) % 8]];
      c.fillStyle = '#888'; c.fillRect(x + 24, y, 4, 8);
      c.fillStyle = p.bg; c.fillRect(x + 2, y + 6, 52, 52);
      c.fillStyle = 'rgba(255,255,255,0.55)'; rr(c, x + 8, y + 18, 40, 30, 6); c.fill();
      icon(c, p.k, x + 28, y + 33, 30, p.k === 'case' ? WALL[(r + k) % 6] : '#333', p.ac);
      T(c, p.brand, x + 28, y + 12, 8, p.fg, { f: 'Arial, sans-serif' });
      c.fillStyle = '#ffe23a'; c.fillRect(x + 34, y + 48, 20, 9); T(c, '¥' + (980 + ((R() * 30) | 0) * 100), x + 44, y + 53, 6, '#c81a22', { f: 'Arial, sans-serif' });
    }
  }, 256, 384);
  cell('pegTool', 224, 140, (c, w, h) => { // tool board behind the repair corner
    c.fillStyle = '#f2f2ee'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,0.2)'; for (let y = 6; y < h; y += 12) for (let x = 6; x < w; x += 12) c.fillRect(x, y, 2, 2);
    for (let i = 0; i < 7; i++) { // screwdrivers
      const x = 14 + i * 16; c.fillStyle = ['#d8262e', '#2a5fb0', '#f0a419', '#1f8a4c', '#d8262e', '#33363a', '#7a3fb0'][i];
      rr(c, x - 4, 14, 8, 30, 3); c.fill(); c.fillStyle = '#9aa0a8'; c.fillRect(x - 1, 44, 2, 30 + (i % 3) * 8);
    }
    c.fillStyle = '#555'; for (let i = 0; i < 3; i++) { const x = 140 + i * 36; c.beginPath(); c.moveTo(x, 20); c.lineTo(x + 8, 70); c.lineTo(x + 3, 70); c.fill(); c.beginPath(); c.moveTo(x + 14, 20); c.lineTo(x + 8, 70); c.lineTo(x + 13, 70); c.fill(); }
    c.fillStyle = '#d8262e'; rr(c, 30, 100, 60, 40, 4); c.fill(); T(c, 'PARTS', 60, 120, 11, '#fff', { f: 'Arial, sans-serif' });
    c.fillStyle = '#2a5fb0'; rr(c, 100, 100, 60, 40, 4); c.fill(); T(c, 'ネジ', 130, 120, 12, '#fff');
    c.strokeStyle = '#444'; c.lineWidth = 4; c.beginPath(); c.arc(208, 118, 22, 0, 7); c.stroke(); c.fillStyle = '#444'; c.fillRect(204, 92, 8, 6);
  }, 256, 160);
  cell('mat', 96, 72, (c, w, h) => { // green repair mat
    c.fillStyle = '#2f7a52'; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1;
    for (let x = 0; x < w; x += 8) { c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, h); c.stroke(); }
    for (let y = 0; y < h; y += 8) { c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(w, y + 0.5); c.stroke(); }
    c.strokeStyle = '#f4d040'; c.strokeRect(4, 4, w - 8, h - 8);
  }, 128, 96);
  cell('innards', 56, 112, (c, w, h) => { // an opened phone
    c.fillStyle = '#2a2c30'; rr(c, 0, 0, w, h, 8); c.fill();
    c.fillStyle = '#3a3e46'; c.fillRect(6, 64, w - 12, 56); T(c, 'Li-ion', w / 2, 92, 9, '#c8ccd2', { f: 'Arial, sans-serif' });
    c.fillStyle = '#1f5a3a'; c.fillRect(6, 8, w - 12, 50);
    c.fillStyle = '#c8b060'; for (let i = 0; i < 6; i++) c.fillRect(10 + (i % 3) * 15, 14 + ((i / 3) | 0) * 20, 10, 8);
    c.fillStyle = '#111'; c.fillRect(12, 40, 18, 12); c.fillStyle = '#888'; c.beginPath(); c.arc(46, 20, 7, 0, 7); c.fill();
  }, 64, 128);
  cell('pos', 96, 64, (c, w, h) => {
    c.fillStyle = '#0c1a2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#1e88e5'; c.fillRect(0, 0, w, 12);
    T(c, 'お会計', 22, 6, 8, '#fff'); T(c, '¥39,800', w * 0.62, 32, 15, '#fff', { f: 'Arial, sans-serif' });
    c.fillStyle = '#ffd200'; c.fillRect(8, h - 16, w - 16, 10); T(c, 'ポイント 3,980 pt', w / 2, h - 11, 7, '#222');
  });
  cell('ticket', 160, 47, (c, w, h) => {
    c.fillStyle = '#0a0a0c'; c.fillRect(0, 0, w, h);
    T(c, 'お呼び出し番号', 50, 18, 12, '#ffffff'); T(c, 'NOW SERVING', 50, 38, 10, '#9aa', { f: 'Arial, sans-serif' });
    T(c, '042', 148, 28, 34, '#ff4a2a', { f: '"Courier New", monospace' });
  }, 192, 56);
  cell('vac', 160, 80, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#1f8a4c'; c.fillRect(0, 0, w, 26);
    T(c, '実演中', w / 2, 14, 18, '#fff'); T(c, 'ロボット掃除機 KURURI', w / 2, 46, 14, '#222');
    T(c, 'LIVE DEMO  ·  ¥54,800', w / 2, 70, 13, '#c81a22', { f: 'Arial, sans-serif' });
    c.fillStyle = '#ffd200'; c.fillRect(0, h - 8, w, 8);
  }, 192, 96);
  cell('hdr', 448, 56, (c, w, h) => { // four acrylic table headers (128 × 64 each)
    const H = [['最新スマホ', 'NEW PHONES', '#d41e28'], ['カメラ体験', 'TRY A CAMERA', '#111318'], ['タブレット', 'TABLETS', '#2a5fb0'], ['ノートPC', 'LAPTOPS', '#1f6a3c']];
    for (let i = 0; i < 4; i++) { const x = i * 128; c.fillStyle = H[i][2]; c.fillRect(x, 0, 128, h); c.fillStyle = '#ffd200'; c.fillRect(x, h - 5, 128, 5);
      T(c, H[i][0], x + 64, 24, 22, '#fff', { max: 120 }); T(c, H[i][1], x + 64, 48, 12, '#ffe680', { f: 'Arial, sans-serif' }); }
  }, 512, 64);
  cell('hphdr', 128, 48, (c, w, h) => { c.fillStyle = '#1d1f24'; c.fillRect(0, 0, w, h); T(c, 'ヘッドホン 試聴OK', w / 2, 17, 14, '#fff'); T(c, 'TRY ME', w / 2, 36, 12, '#e8b040', { f: 'Arial, sans-serif' }); });
  cell('logo', 160, 160, (c, w, h) => { // floor decal by the entrance
    c.fillStyle = '#8a8e94'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d41e28'; c.beginPath(); c.arc(w / 2, h / 2, w * 0.47, 0, 7); c.fill();
    c.strokeStyle = '#ffd200'; c.lineWidth = 6; c.beginPath(); c.arc(w / 2, h / 2, w * 0.41, 0, 7); c.stroke();
    bolt(c, w / 2, h * 0.42, 70, '#ffd200');
    T(c, 'ようこそ', w / 2, h * 0.7, 20, '#fff'); T(c, 'WELCOME', w / 2, h * 0.82, 13, '#ffe680', { f: 'Arial, sans-serif' });
  }, 192, 192);
  cell('exit', 112, 42, (c, w, h) => {
    c.fillStyle = '#1a9a4a'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(6, 6, 30, 36); c.fillStyle = '#1a9a4a'; c.fillRect(9, 9, 24, 33);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(54, 13, 5, 0, 7); c.fill(); c.lineWidth = 4; c.strokeStyle = '#fff'; c.lineCap = 'round';
    c.beginPath(); c.moveTo(52, 20); c.lineTo(46, 32); c.lineTo(40, 40); c.moveTo(46, 32); c.lineTo(54, 40); c.moveTo(52, 22); c.lineTo(60, 28); c.moveTo(52, 22); c.lineTo(44, 25); c.stroke();
    T(c, '非常口', 94, 18, 16, '#fff'); T(c, 'EXIT', 94, 36, 12, '#fff', { f: 'Arial, sans-serif' });
  }, 128, 48);
  cell('staff', 96, 48, (c, w, h) => { c.fillStyle = '#e8eaec'; c.fillRect(0, 0, w, h); T(c, 'スタッフ専用', w / 2, 17, 13, '#333'); T(c, 'STAFF ONLY', w / 2, 35, 11, '#c81a22', { f: 'Arial, sans-serif' }); });
  cell('bins', 256, 32, (c, w, h) => {
    const N = ['液晶', 'バッテリー', 'ネジ', 'カメラ', 'ケーブル', 'ボタン', '基板', '端子'];
    for (let i = 0; i < 8; i++) { c.fillStyle = '#fff'; c.fillRect(i * 32 + 2, 4, 28, 24); T(c, N[i], i * 32 + 16, 16, 7, '#222', { max: 26 }); }
  });
  cell('rug', 32, 32, (c, w, h) => { c.fillStyle = '#34383f'; c.fillRect(0, 0, w, h); c.strokeStyle = '#ffd200'; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6); }, 64, 64);
  packAtlas();
  const wc = CL.white; WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  ATLAS = new THREE.CanvasTexture(cv);
  ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
}

// ═════════════════════════════════════════ the TV demo (one animated texture for every screen) ═════════════════════════════════════════
const DF = 8; // frames: 2 across × 4 down, 256 × 128 each
function makeDemo() {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d');
  for (let f = 0; f < DF; f++) {
    const x0 = (f % 2) * 256, y0 = (f >> 1) * 128, t = f / DF;
    c.save(); c.beginPath(); c.rect(x0, y0, 256, 128); c.clip(); c.translate(x0, y0);
    const g = c.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, `hsl(${230 + t * 60}, 70%, ${18 + t * 10}%)`); g.addColorStop(1, `hsl(${300 + t * 50}, 80%, ${45 + t * 10}%)`);
    c.fillStyle = g; c.fillRect(0, 0, 256, 128);
    // aurora ribbons that sweep
    for (let k = 0; k < 3; k++) {
      c.strokeStyle = `hsla(${150 + k * 40 + t * 90}, 90%, 65%, 0.55)`; c.lineWidth = 10 - k * 2; c.beginPath();
      for (let x = 0; x <= 256; x += 8) { const y = 34 + k * 12 + Math.sin(x * 0.03 + t * 6.283 + k) * 10; if (x === 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.stroke();
    }
    // the sun rises across the loop
    c.fillStyle = 'rgba(255,230,170,0.95)'; c.beginPath(); c.arc(60 + t * 140, 92 - Math.sin(t * Math.PI) * 30, 13, 0, 7); c.fill();
    // a city skyline with a lattice tower
    c.fillStyle = '#0a0c18';
    for (let i = 0; i < 16; i++) { const bw = 12 + (i * 7) % 10, bh = 14 + (i * 13) % 28; c.fillRect(i * 16, 128 - bh, bw, bh); }
    c.beginPath(); c.moveTo(180, 128); c.lineTo(190, 50); c.lineTo(200, 128); c.fill(); c.fillRect(189, 40, 2, 12);
    c.fillStyle = 'rgba(255,200,120,0.85)'; for (let i = 0; i < 26; i++) c.fillRect((i * 37) % 250, 104 + (i * 11) % 20, 2, 2);
    // brand + caption
    const a = f < 4 ? 0.35 + f * 0.2 : 1;
    c.globalAlpha = a; T(c, 'VIVID 8K', 128, 22, 20, '#ffffff', { f: 'Arial Black, Arial, sans-serif' });
    T(c, f < 4 ? 'この色、本物以上。' : 'RAIJIN  ·  ライジン', 128, 44, 11, '#ffe680');
    c.globalAlpha = 1;
    c.fillStyle = 'rgba(255,255,255,0.8)'; c.fillRect(8, 120, 240 * ((f + 1) / DF), 2);
    c.restore();
  }
  DEMO = new THREE.CanvasTexture(cv);
  DEMO.colorSpace = THREE.SRGBColorSpace;
}
const DEMO_CELL = { u0: 0.002, u1: 0.498, v0: 0.752, v1: 0.998 };

// ═════════════════════════════════════════ geometry builder ═════════════════════════════════════════
const L = { main: [], glow: [], hot: [], glass: [], anim: [], drone: [], vac: [] };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _c = new THREE.Color();
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
let OM = new THREE.Matrix4(), BM = new THREE.Matrix4();
const STK = [];
let OC = 1, OS = 0, OU = 0, OV = 0;
/** Object frame: origin at layout (u, v) on the floor, its front (+z) facing layout direction (du, dv); +x = viewer's right. */
function place(u, v, du, dv) {
  const ry = Math.atan2(-du, dv);
  OC = Math.cos(ry); OS = Math.sin(ry); OU = u; OV = v;
  OM = new THREE.Matrix4().makeRotationY(ry); OM.setPosition(-u, 0, v);
  BM = OM; STK.length = 0;
}
/** Object (x, z) → layout {u, v}. */
const ol = (x, z) => ({ u: OU - (x * OC + z * OS), v: OV + (-x * OS + z * OC) });
function push(x, y, z, ry = 0, rx = 0) {
  STK.push(BM);
  _q.setFromEuler(_e.set(rx, ry, 0, 'YXZ'));
  BM = BM.clone().multiply(_m.compose(_p.set(x, y, z), _q, _s.set(1, 1, 1)));
}
function pop() { BM = STK.pop() || OM; }
function emit(list, g, x, y, z, ry = 0, rx = 0, rz = 0) {
  _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  _m.compose(_p.set(x, y, z), _q, _s.set(1, 1, 1));
  g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(BM, _m));
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  if (g.attributes.uv === undefined) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  L[list].push(g); return g;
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
/** Box: (x, z) centre, y0 bottom, size w h d; faces {px,nx,py,ny,pz,nz,all: cell | [cell, colour]}; pz = front. */
function box(list, x, y0, z, w, h, d, col, faces = null, ry = 0, rx = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, faces);
  return emit(list, g, x, y0 + h / 2, z, ry, rx, rz);
}
function cyl(list, x, y0, z, rt, rb, h, seg, col, rx = 0, rz = 0, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open); tint(g, col); whole(g, null);
  return emit(list, g, x, y0 + h / 2, z, 0, rx, rz);
}
/** Cylinder centred at (x, y, z) (not bottom-based) for parts lying on their side. */
function cylC(list, x, y, z, r, h, seg, col, ry = 0, rx = 0, rz = 0) {
  const g = new THREE.CylinderGeometry(r, r, h, seg, 1); tint(g, col); whole(g, null);
  return emit(list, g, x, y, z, ry, rx, rz);
}
function sph(list, x, y, z, r, col, ws = 8, hs = 6, half = false, flip = false) {
  const g = new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI); tint(g, col); whole(g, null);
  return emit(list, g, x, y, z, 0, flip ? Math.PI : 0);
}
/** Quad facing +z (object front), centre (x, y, z). */
function quad(list, x, y, z, w, h, cl, col = '#ffffff', ry = 0, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col); whole(g, cl);
  return emit(list, g, x, y, z, ry, rx);
}
/** Flat quad on the floor (or any horizontal surface) at height y: w along object x, d along object z, readable from +z. */
function floorQuad(list, x, y, z, w, d, cl, col = '#ffffff') { return quad(list, x, y, z, w, d, cl, col, 0, -Math.PI / 2); }

// ═════════════════════════════════════════ room context (collision, spots, people) ═════════════════════════════════════════
let R0 = null; // { room, Hw, V1, H, theta, rx, rz, fx, fz, cols, spots, handles }
const _w = { x: 0, y: 0, z: 0 };
function wyaw(du, dv) { const x = R0.rx * du + R0.fx * dv, z = R0.rz * du + R0.fz * dv; return Math.atan2(x, z); }
/** Solid box over a layout rectangle (u0..u1, v0..v1), height h. */
function solidL(u0, u1, v0, v1, h) {
  const a = rooms.toWorld(R0.room, u0, v0, {}), b = rooms.toWorld(R0.room, u1, v1, {});
  R0.cols.push(layout.addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h, 'furniture'));
}
/** Solid box over an object-local rectangle. */
function solidO(x0, x1, z0, z1, h) {
  const p = [ol(x0, z0), ol(x1, z1)];
  solidL(Math.min(p[0].u, p[1].u), Math.max(p[0].u, p[1].u), Math.min(p[0].v, p[1].v), Math.max(p[0].v, p[1].v), h);
}
function circL(u, v, r, h) { const p = rooms.toWorld(R0.room, u, v, _w); R0.cols.push(layout.addCircle(p.x, p.z, r, h, 'furniture')); }
function person(u, v, du, dv, opts, coll = true) {
  const p = rooms.toWorld(R0.room, u, v, {});
  let h = null;
  try { h = peds.spawnStatic?.(p.x, p.z, wyaw(du, dv), { y: R0.room.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { R0.handles.push(h); if (coll && opts.pose !== 'counter') R0.cols.push(layout.addCircle(p.x, p.z, 0.24, 1.7, 'static-ped')); }
  else PENDING.push({ x: p.x, z: p.z, yaw: wyaw(du, dv), opts, coll }); // pool busy / not ready: try again later from update()
  return h;
}
const PENDING = []; let pendT = 0, pendTries = 0;
function retryPeople() {
  for (let i = PENDING.length - 1; i >= 0; i--) {
    const q = PENDING[i];
    let h = null;
    try { h = peds.spawnStatic?.(q.x, q.z, q.yaw, { y: ROOM.y, ...q.opts }) || null; } catch (e) { h = null; }
    if (!h) continue;
    PENDING.splice(i, 1); R0.handles.push(h); STATS.peds = R0.handles.length;
    if (q.coll && q.opts.pose !== 'counter') R0.cols.push(layout.addCircle(q.x, q.z, 0.24, 1.7, 'static-ped'));
  }
}
function spotL(kind, u, v, du, dv, label, jp, r = 1.1, data = {}) {
  const p = rooms.toWorld(R0.room, u, v, {});
  const s = layout.addSpot({ kind, room: R0.room.id, x: p.x, z: p.z, y: R0.room.y, yaw: wyaw(du, dv), r, label, jp, data });
  R0.spots.push(s); return s;
}

// ═════════════════════════════════════════ furniture pieces (object-local, front = +z) ═════════════════════════════════════════
let HI = true;
const TOP = '#f3f3f0', DARK = '#1b1c1f', ALU = '#c9ccd0', STEEL = '#9aa0a8';

/** A phone on a security stand at (x, y, z) in the current frame, facing +z. */
function phoneStand(x, y, z, i, ry = 0) {
  push(x, y, z, ry);
  cyl('main', 0, 0, 0, 0.035, 0.04, 0.018, 10, '#2a2c30');
  box('main', 0, 0.018, -0.01, 0.012, 0.07, 0.012, '#3a3c40', null, 0, -0.35);
  push(0, 0.1, -0.025, 0, -0.32);
  box('main', 0, -0.078, 0, 0.076, 0.156, 0.008, ['#1a1b1e', '#d8d8dc', '#3a5a8a', '#c8a888', '#2a2c30', '#e8c8d0'][i % 6]);
  quad('glow', 0, 0, 0.0045, 0.07, 0.15, CL['ph' + (i % 6)]);
  pop();
  if (HI) {
    cylC('main', 0, 0.006, -0.08, 0.004, 0.11, 4, '#202022', 0, Math.PI / 2); // coiled security cable to the table
    quad('main', 0, 0.025, 0.075, 0.07, 0.042, sub(CL.tags, i % 8, 8), '#fff', 0, -0.9);
  }
  pop();
}
function tabletStand(x, y, z, i, ry = 0) {
  push(x, y, z, ry);
  box('main', 0, 0, 0, 0.12, 0.012, 0.09, '#d8dadc');
  box('main', 0, 0.012, -0.03, 0.015, 0.08, 0.015, ALU, null, 0, -0.4);
  push(0, 0.1, -0.02, 0, -0.42);
  box('main', 0, -0.09, 0, 0.26, 0.18, 0.008, '#2a2c30');
  quad('glow', 0, 0, 0.0045, 0.248, 0.168, CL['tab' + (i % 3)]);
  pop();
  if (HI) quad('main', 0.1, 0.025, 0.09, 0.07, 0.042, sub(CL.tags, (i + 3) % 8, 8), '#fff', 0, -0.9);
  pop();
}
function cameraOnPuck(x, y, z, i, ry = 0) {
  push(x, y, z, ry);
  cyl('main', 0, 0, 0, 0.05, 0.055, 0.02, 10, '#2a2c30');
  const body = i % 3 === 2 ? '#c8c8c4' : DARK;
  box('main', 0, 0.02, 0, 0.13, 0.085, 0.065, body);
  box('main', -0.045, 0.02, 0.025, 0.035, 0.08, 0.035, '#111');            // grip
  box('main', 0.01, 0.105, -0.005, 0.045, 0.03, 0.045, body);              // prism hump
  cylC('main', 0.01, 0.06, 0.07, 0.034, 0.07 + (i % 2) * 0.04, 12, '#18191b', 0, Math.PI / 2);
  cylC('main', 0.01, 0.06, 0.07 + (0.035 + (i % 2) * 0.02) + 0.002, 0.036, 0.008, 12, i % 2 ? '#c8a040' : '#d8262e', 0, Math.PI / 2);
  cylC('main', 0.04, 0.112, 0, 0.012, 0.01, 8, '#444');                    // dial
  if (HI) quad('main', 0, 0.025, 0.12, 0.07, 0.042, sub(CL.tags, (i + 5) % 8, 8), '#fff', 0, -0.9);
  pop();
}
function laptop(x, y, z, i, ry = 0) {
  push(x, y, z, ry);
  box('main', 0, 0, 0, 0.32, 0.014, 0.22, i % 2 ? '#c8ccd0' : '#3a3c42');
  quad('main', 0, 0.0145, 0.03, 0.28, 0.1, null, '#24262a', 0, -Math.PI / 2); // keyboard
  push(0, 0.014, -0.108, 0, -0.28);
  box('main', 0, 0, -0.004, 0.32, 0.21, 0.008, i % 2 ? '#c8ccd0' : '#3a3c42');
  quad('glow', 0, 0.105, 0.0005, 0.3, 0.19, CL['lap' + (i % 2)]);
  pop();
  if (HI) quad('main', 0.12, 0.016, 0.14, 0.07, 0.042, sub(CL.tags, (i + 1) % 8, 8), '#fff', 0, -0.9);
  pop();
}
/** Display table, object centre at the floor, long axis along object z (length len), devices on both long sides. */
function displayTable(theme, len, seed) {
  const W = 1.0, TY = 0.9;
  box('main', 0, 0, 0, W - 0.2, 0.08, len - 0.2, '#2a2c30');                 // kick
  box('main', 0, 0.08, 0, W - 0.16, TY - 0.13, len - 0.16, '#dfe1e3');       // plinth
  box('main', 0, TY - 0.05, 0, W + 0.02, 0.012, len + 0.02, '#c8a070');       // wood edge band
  box('main', 0, TY - 0.04, 0, W, 0.04, len, TOP);                             // top
  box('glow', 0, 0.1, len / 2 - 0.079, W - 0.2, 0.012, 0.004, '#ffffff', null); // light line under the top
  const n = Math.max(2, Math.floor((len - 0.2) / 0.36));
  for (let side = -1; side <= 1; side += 2) {
    for (let k = 0; k < n; k++) {
      const z = -len / 2 + 0.2 + (k + 0.5) * (len - 0.4) / n, x = side * (W / 2 - 0.16), ry = side * Math.PI / 2;
      const i = seed + k + (side > 0 ? 3 : 0);
      if (theme === 0) phoneStand(x, TY, z, i, ry);
      else if (theme === 1) cameraOnPuck(x, TY, z, i, ry);
      else if (theme === 2) { if (k % 2) phoneStand(x, TY, z, i + 1, ry); else tabletStand(x, TY, z, i, ry); }
      else laptop(x, TY, z, i, ry);
    }
  }
  // acrylic header at the door end, double-sided
  const hz = len / 2 - 0.12, hc = sub(CL.hdr, theme, 4);
  box('main', 0, TY, hz, 0.02, 0.32, 0.02, '#e8eaee');
  box('glow', 0, TY + 0.3, hz, 0.36, 0.18, 0.012, '#ffffff', { pz: hc, nz: hc });
}
/** Tree of headphones: base, pole, three tiers of arms. */
function headphoneTree(seed) {
  const R = rng(seed);
  cyl('main', 0, 0, 0, 0.26, 0.28, 0.03, 16, '#2a2c30');
  cyl('main', 0, 0.03, 0, 0.022, 0.022, 1.72, 8, ALU);
  box('glow', 0, 1.75, 0, 0.3, 0.12, 0.02, '#fff', { pz: CL.hphdr, nz: CL.hphdr });
  const cols = ['#1a1a1c', '#f2f2ee', '#c8202a', '#2a5fb0', '#d8b080', '#5a5e66', '#e85a9a', '#1f6a3c'];
  for (let t = 0; t < 3; t++) {
    const y = 0.7 + t * 0.36, n = HI ? 4 : 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + t * 0.6, ca = Math.cos(a), sa = Math.sin(a), r = 0.2;
      push(sa * r, y, ca * r, a);
      box('main', 0, 0.02, -r / 2, 0.012, 0.012, r, STEEL);
      const col = cols[(R() * cols.length) | 0];
      if (HI) {
        const g = new THREE.TorusGeometry(0.075, 0.011, 4, 10, Math.PI); tint(g, col); whole(g, null);
        emit('main', g, 0, 0.0, -0.06, Math.PI / 2);
      }
      cylC('main', 0.0, -0.035, -0.06 + 0.075, 0.045, 0.035, 10, col, Math.PI / 2, 0, Math.PI / 2);
      cylC('main', 0.0, -0.035, -0.06 - 0.075, 0.045, 0.035, 10, col, Math.PI / 2, 0, Math.PI / 2);
      pop();
    }
  }
}

// ═════════════════════════════════════════ the room ═════════════════════════════════════════
function build(room) {
  const sh = room.shell || {}, bb = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-bb.u0, bb.u1), V1 = sh.v1 ?? bb.v1, H = room.h, GV = rooms.DOOR.glassV;
  const o = rooms.toWorld(room, 0, 0, {}), ru = rooms.toWorld(room, 1, 0, {}), fv = rooms.toWorld(room, 0, 1, {});
  R0 = { room, Hw, V1, H, theta: rooms.yawIn(room), rx: ru.x - o.x, rz: ru.z - o.z, fx: fv.x - o.x, fz: fv.z - o.z, cols: [], spots: [], handles: [] };
  for (const k in L) L[k].length = 0;
  const R = rng(4242);

  // ── zones (all from the room-local frame) ──
  const SH_D = 0.45;                                   // left wall shelving depth
  const kU0 = Hw - 1.7, kU1 = Hw - 1.05;               // counter (front face at kU0, clerk behind)
  const kV1 = V1 - 1.0, kV0 = Math.max(2.5, V1 - 4.8); // counter length along v
  const glassL = Math.min(1.4, (kV1 - kV0) * 0.4);     // glass lens case at the door end of the counter
  const tvU0 = -Hw + 0.6, tvU1 = Hw - 2.0;             // TV wall (back) — leaves the corner behind the counter open
  const sv0 = 2.2, sv1 = V1;                           // left wall run

  // ── floor zones ──
  place(0, Math.min(1.75, V1 * 0.25), 0, -1);
  floorQuad('main', 0, 0.016, 0, 1.15, 1.15, CL.logo);   // welcome decal (facing in, read from the door)
  { // rug in front of the TV wall
    const u0 = tvU0 + 0.3, u1 = tvU1 - 0.3, v0 = V1 - 1.75, v1 = V1 - 0.55;
    place((u0 + u1) / 2, (v0 + v1) / 2, 0, -1); floorQuad('main', 0, 0.014, 0, u1 - u0, v1 - v0, CL.rug);
  }
  place(Hw - 0.7, (kV0 + kV1) / 2, -1, 0); floorQuad('main', 0, 0.014, 0, kV1 - kV0, 0.6, null, '#2a2c30'); // anti-fatigue mat behind the counter

  // ── TV wall ──
  {
    const wc = tvU1 - tvU0, uc = (tvU0 + tvU1) / 2;
    place(uc, V1, 0, -1);          // front faces the door; z = 0 at the back wall, +x = +u
    box('main', 0, 0, 0.24, wc, 0.5, 0.48, '#202226', { pz: [null, '#202226'] });
    box('main', 0, 0.5, 0.24, wc + 0.02, 0.02, 0.5, '#e8e8e6');
    const fw = Math.min(2.6, wc * 0.5);
    quad('glow', 0, 0.26, 0.4805, fw, fw * 48 / 512, CL.cab);
    solidO(-wc / 2, wc / 2, 0, 0.5, 1.5);
    const SIZES = [[1.45, 0.82], [1.22, 0.69], [0.96, 0.54], [0.73, 0.41]];
    const row = (y0, pat, zf, onStand, maxH) => {
      const list = []; let used = 0, k = 0;
      for (let guard = 0; guard < 20; guard++) {
        let s = SIZES[pat[k % pat.length]]; if (s[1] > maxH) s = SIZES.find(q => q[1] <= maxH) || null;
        if (!s || used + s[0] + (list.length ? 0.14 : 0) > wc - 0.2) break;
        used += s[0] + (list.length ? 0.14 : 0); list.push(s); k++;
      }
      let x = -used / 2;
      list.forEach((s, i) => {
        const cx = x + s[0] / 2, cy = y0 + s[1] / 2; x += s[0] + 0.14;
        box('main', cx, cy - s[1] / 2 - 0.012, zf, s[0] + 0.024, s[1] + 0.024, 0.04, '#0c0c0e');
        quad('anim', cx, cy, zf + 0.0205, s[0], s[1], DEMO_CELL);
        if (onStand) {
          box('main', cx, 0.52, zf, s[0] * 0.3, 0.012, 0.18, '#2a2c30');
          box('main', cx, 0.52, zf - 0.02, 0.06, y0 - 0.52, 0.03, '#2a2c30');
          if (HI) quad('main', cx + s[0] * 0.35, 0.56, 0.44, 0.13, 0.078, sub(CL.tags, (i * 3 + 1) % 8, 8), '#fff', 0, -0.35);
          if (HI && i % 2 === 0) box('main', cx, 0.52, zf + 0.15, s[0] * 0.6, 0.055, 0.08, '#18191b');
        } else box('main', cx, cy - 0.15, 0.02, 0.3, 0.3, 0.04, '#2a2c30');
        if (!onStand) box('glow', cx + s[0] / 2 - 0.03, cy - s[1] / 2 - 0.004, zf + 0.021, 0.008, 0.004, 0.002, '#7cff7c');
      });
    };
    row(0.6, [0, 1, 0, 1, 0], 0.26, true, 1);
    row(1.55, [1, 2, 1, 2, 1, 2], 0.05, false, 1);
    const topH = H - 0.15 - 2.36;
    if (topH >= 0.4) row(2.36, [2, 3, 2, 3, 2, 3, 2], 0.05, false, topH);
    else box('glow', 0, H - 0.5, 0.03, Math.min(2.8, wc * 0.6), Math.min(2.8, wc * 0.6) * 64 / 448, 0.02, '#fff', { pz: CL.sgTV });
    if (topH >= 0.4 && H - 2.36 - 0.6 < 0) { /* no room for the sign above: it lives on the cabinet fascia */ }
  }
  // staff door in the back corner behind the counter
  place(Hw - 1.0, V1, 0, -1);
  box('main', 0, 0, 0.01, 0.95, 2.12, 0.04, '#cfd2d6');
  box('main', 0, 0, 0.012, 0.85, 2.04, 0.04, '#e4e6e8');
  box('main', -0.32, 1.0, 0.04, 0.12, 0.03, 0.03, STEEL);
  quad('main', 0, 1.55, 0.034, 0.3, 0.15, CL.staff);

  // ── left wall: accessory pegboard + shelving bays full of boxed goods ──
  {
    const len = sv1 - sv0, vc = (sv0 + sv1) / 2;
    place(-Hw, vc, 1, 0);           // front faces +u; object +x = +v, z = distance from the wall
    solidO(-len / 2, len / 2, 0, SH_D, 2.1);
    let x0 = -len / 2;
    if (len > 3.4) { // pegboard section
      const pw = 1.2, px = x0 + pw / 2;
      box('main', px, 0, 0.22, pw - 0.04, 0.45, 0.42, '#d8dadc', { pz: [null, '#cfd2d6'] });
      box('main', px, 0.45, 0.22, pw - 0.02, 0.02, 0.44, TOP);
      box('main', px, 0.5, 0.03, pw - 0.06, 1.6, 0.03, '#e8e4dc', { pz: CL.pegAcc });
      box('glow', px, 2.1, 0.34, pw - 0.04, 0.3 * (pw - 0.04) / 1.16 * 0.5, 0.025, '#fff', { pz: CL.sgAcc });
      if (HI) for (let r = 0; r < 6; r++) for (let k = 0; k < 4; k++) // hooks
        box('main', px - 0.45 + k * 0.3, 0.5 + 1.6 - 0.07 - r * 0.262, 0.08, 0.006, 0.006, 0.1, STEEL);
      x0 += pw;
    }
    const rest = len / 2 - x0, nb = Math.max(1, Math.round(rest / 0.95)), bw = rest / nb;
    const LV = [0.1, 0.48, 0.86, 1.24, 1.62], families = [[0, 1], [2, 13], [3, 14], [4, 5], [10, 8], [6, 7], [9, 12], [11, 15]];
    for (let b = 0; b < nb; b++) {
      const bx = x0 + (b + 0.5) * bw;
      box('main', bx, 0, 0.02, bw - 0.01, 2.02, 0.02, '#e9ebed');
      box('main', bx - bw / 2 + 0.02, 0, 0.22, 0.035, 2.05, 0.44, ALU);
      if (b === nb - 1) box('main', bx + bw / 2 - 0.02, 0, 0.22, 0.035, 2.05, 0.44, ALU);
      box('main', bx, 0, 0.22, bw - 0.04, 0.1, 0.42, '#2a2c30');
      for (let s = 0; s < LV.length; s++) {
        const y = LV[s];
        box('main', bx, y, 0.22, bw - 0.04, 0.022, 0.42, '#f0f0ee');
        box('main', bx, y - 0.015, 0.435, bw - 0.04, 0.036, 0.008, '#fff', { pz: sub(CL.strip, (b + s) % 2, 2) });
        const fam = families[(b * 5 + s * 3) % families.length];
        let x = bx - bw / 2 + 0.05;
        for (let guard = 0; guard < 14; guard++) {
          const pi = fam[(guard + s) % fam.length], P = PRODUCTS[pi];
          const sc = 0.92 + R() * 0.12, w = P.w * sc, h = Math.min(0.33, P.h * sc), d = Math.min(0.36, Math.max(P.d, 0.06));
          if (x + w > bx + bw / 2 - 0.04) break;
          const art = CL['art' + pi], side = [null, P.bg];
          const stack = h < 0.15 && HI ? 2 : 1;
          for (let q = 0; q < stack; q++) box('main', x + w / 2, y + 0.022 + q * (h + 0.003), 0.42 - d / 2 - 0.01, w, h, d, '#ffffff', { all: side, pz: art });
          if (HI && d < 0.12) box('main', x + w / 2, y + 0.022, 0.42 - d * 1.5 - 0.02, w, h, d, '#ffffff', { all: side, pz: art }); // second row behind
          x += w + 0.012;
        }
      }
    }
    // section sign above the bays
    const sw = Math.min(2.6, rest - 0.1);
    box('glow', x0 + rest / 2, 2.12, 0.3, sw, sw * 64 / 448, 0.025, '#fff', { pz: CL.sgAudio });
  }

  // ── robot vacuum demo pen (front left, in the window) ──
  const pen = { u0: -Hw + 0.35, u1: Math.min(-Hw + 2.1, -1.35), v0: 0.5, v1: Math.min(1.95, sv0 - 0.15) };
  let vacBase = null;
  if (pen.u1 - pen.u0 > 1.0) {
    const pw = pen.u1 - pen.u0, pd = pen.v1 - pen.v0;
    place((pen.u0 + pen.u1) / 2, (pen.v0 + pen.v1) / 2, 0, -1); // front faces the street
    floorQuad('main', 0, 0.015, 0, pw, pd, null, '#b8c8b0');
    const ph = 0.46;
    for (const [x, z, w, d] of [[0, pd / 2, pw, 0.012], [0, -pd / 2, pw, 0.012], [pw / 2, 0, 0.012, pd], [-pw / 2, 0, 0.012, pd]]) {
      box('glass', x, 0.02, z, w, ph - 0.04, d, '#ffffff');
      box('main', x, ph - 0.02, z, Math.max(w, 0.03), 0.025, Math.max(d, 0.03), ALU);
    }
    for (const [x, z] of [[pw / 2, pd / 2], [-pw / 2, pd / 2], [pw / 2, -pd / 2], [-pw / 2, -pd / 2]]) box('main', x, 0, z, 0.035, ph, 0.035, ALU);
    // sign on a post, readable from the street (front) and from inside (back)
    box('main', pw / 2 - 0.15, 0, pd / 2 - 0.12, 0.025, 0.95, 0.025, ALU);
    box('glow', pw / 2 - 0.15, 0.9, pd / 2 - 0.12, 0.38, 0.19, 0.012, '#fff', { pz: CL.vac, nz: CL.vac });
    // charging dock
    box('main', -pw / 2 + 0.09, 0.015, -pd / 2 + 0.09, 0.08, 0.09, 0.16, '#2a2c30', null, Math.PI / 4);
    solidL(pen.u0, pen.u1, pen.v0, pen.v1, 0.46);
    vacBase = { u: (pen.u0 + pen.u1) / 2, v: (pen.v0 + pen.v1) / 2, r: Math.max(0.1, pd / 2 - 0.22), a: 0 }; vacBase.a = Math.max(0.02, pw / 2 - 0.22 - vacBase.r);
  }

  // ── headphone trees (front right, in the window) ──
  const trees = [];
  for (const [u, v] of [[Hw - 0.75, 1.05], [Hw - 1.95, 1.3]]) if (u > 1.6 && v < kV0 - 0.5) trees.push([u, v]);
  trees.forEach(([u, v], i) => { place(u, v, 0, -1); headphoneTree(11 + i); circL(u, v, 0.32, 1.8); });
  // right wall front: drone poster (and a low audio shelf when the counter starts far back)
  if (kV0 - 0.3 - 0.5 > 1.0) {
    const pv = Math.min(kV0 - 0.75, 2.4);
    place(Hw, pv, -1, 0); quad('main', 0, 1.6, 0.009, 0.6, 0.9, CL.posterDrone);
    box('main', 0, 1.12, 0.004, 0.66, 0.96, 0.006, '#202226');
    if (kV0 - 0.3 > pv + 1.2) { quad('main', -0.8, 1.6, 0.009, 0.6, 0.9, CL.posterCam); box('main', -0.8, 1.12, 0.004, 0.66, 0.96, 0.006, '#202226'); }
  }
  if (kV0 - 0.3 - 2.0 > 1.4) {
    const v0 = 2.6, v1 = kV0 - 0.3, len = v1 - v0;
    place(Hw, (v0 + v1) / 2, -1, 0);
    box('main', 0, 0, 0.25, len, 0.9, 0.5, '#2a2c30', { pz: [null, '#33363a'] });
    box('main', 0, 0.9, 0.25, len + 0.02, 0.02, 0.52, TOP);
    const n = Math.floor(len / 0.45);
    for (let k = 0; k < n; k++) { const x = -len / 2 + (k + 0.5) * len / n; box('main', x, 0.92, 0.25, 0.2, 0.3, 0.18, ['#1a1a1c', '#e8e8e6', '#2a5fb0'][k % 3]); cylC('main', x, 1.12, 0.341, 0.06, 0.004, 10, '#555', 0, Math.PI / 2); cylC('main', x, 1.0, 0.341, 0.03, 0.004, 8, '#555', 0, Math.PI / 2); }
    solidL(Hw - 0.5, Hw, v0, v1, 1.0);
  }

  // ── counter: glass lens case + cashier + repair corner ──
  let spot = null;
  {
    const len = kV1 - kV0, half = len / 2, D = kU1 - kU0;
    place((kU0 + kU1) / 2, (kV0 + kV1) / 2, -1, 0);   // front faces the shop floor (-u); object +x = toward the door (-v)
    const gx0 = half - glassL, gx1 = half;            // glass case range (object x)
    const sx0 = -half, sx1 = gx0;                      // solid part
    const sc = (sx0 + sx1) / 2, sl = sx1 - sx0;
    box('main', sc, 0, 0, sl, 0.08, D - 0.06, '#2a2c30');
    box('main', sc, 0.08, 0, sl, 0.9, D, '#e9ebee', { pz: CL.front });
    box('main', sc, 0.98, 0, sl + 0.02, 0.04, D + 0.06, '#d8c4a0');
    // glass case: base, frame, glass, two shelves of lenses + bodies, a light
    const gc = (gx0 + gx1) / 2, gl = gx1 - gx0;
    box('main', gc, 0, 0, gl, 0.28, D, '#2a2c30');
    for (const x of [gx0 + 0.02, gx1 - 0.02]) for (const z of [-D / 2 + 0.02, D / 2 - 0.02]) box('main', x, 0.28, z, 0.03, 0.72, 0.03, ALU);
    box('main', gc, 0.985, 0, gl, 0.025, D, ALU, { py: [null, '#b8bcc0'] });
    box('glass', gc, 0.28, D / 2 - 0.02, gl - 0.05, 0.7, 0.01, '#ffffff');
    box('glass', gc, 0.99, 0, gl - 0.05, 0.012, D - 0.05, '#ffffff');
    box('glass', gx1 - 0.02, 0.28, 0, 0.01, 0.7, D - 0.05, '#ffffff');
    box('hot', gc, 0.955, D / 2 - 0.08, gl - 0.1, 0.012, 0.02, '#ffffff');
    box('main', gc, 0.28, 0, gl - 0.06, 0.012, D - 0.06, '#f4f4f2');
    box('main', gc, 0.62, 0, gl - 0.06, 0.012, D - 0.06, '#f4f4f2');
    const nl = Math.max(3, Math.floor((gl - 0.1) / 0.16));
    for (let s = 0; s < 2; s++) for (let k = 0; k < nl; k++) {
      const x = gx0 + 0.1 + (k + 0.5) * (gl - 0.2) / nl, y = s ? 0.632 : 0.292, z = 0.05 + (k % 2) * -0.14;
      if (s === 1 && k % 3 === 1) { cameraOnPuck(x, y, z, k, 0); continue; }
      const r = 0.03 + ((k * 7 + s * 3) % 4) * 0.008, h = 0.06 + ((k * 5 + s) % 4) * 0.035;
      if (HI || k % 2 === 0) {
        cyl('main', x, y, z, r, r * 0.92, h, 10, ((k + s) % 3) ? '#18191b' : '#e4e4e0');
        cyl('main', x, y + h * 0.7, z, r + 0.002, r + 0.002, 0.008, 10, ((k + s) % 2) ? '#d8262e' : '#c8a040');
        if (HI) quad('main', x, y + 0.005, z + r + 0.03, 0.05, 0.03, sub(CL.tags, (k + s) % 8, 8), '#fff', 0, -1.0);
      }
    }
    solidO(-half, half, -D / 2, D / 2, 1.02);
    // on the counter: POS + customer display, bell, flyers; repair mat with an opened phone under a lamp
    const posX = sx1 - 0.35;
    box('main', posX, 1.0, -0.12, 0.2, 0.06, 0.16, '#2a2c30');
    push(posX, 1.06, -0.12, Math.PI, 0); box('main', 0, 0, 0, 0.03, 0.1, 0.03, '#2a2c30');
    push(0, 0.16, 0, 0, -0.35); box('main', 0, -0.07, -0.006, 0.3, 0.2, 0.012, '#18191b'); quad('glow', 0, 0.03, 0.0005, 0.27, 0.18, CL.pos); pop(); pop();
    box('main', posX - 0.25, 1.0, 0.15, 0.08, 0.012, 0.13, '#2a2c30');      // card reader
    box('glow', posX - 0.25, 1.012, 0.165, 0.05, 0.002, 0.04, '#8ad0ff');
    if (HI) {
      cyl('main', posX + 0.22, 1.0, 0.2, 0.035, 0.04, 0.012, 10, STEEL); sph('main', posX + 0.22, 1.012, 0.2, 0.03, '#c8ccd0', 8, 4, true); // bell
      box('main', posX + 0.42, 1.0, 0.12, 0.16, 0.012, 0.22, '#ffe23a', { py: sub(CL.tags, 0, 8) }, 0.2);           // flyers
      box('main', posX + 0.45, 1.012, 0.14, 0.16, 0.012, 0.22, '#fff', { py: sub(CL.tags, 2, 8) }, -0.15);
      cyl('main', posX - 0.5, 1.0, -0.2, 0.035, 0.035, 0.1, 8, '#2a5fb0'); // pen cup
      for (let k = 0; k < 3; k++) cyl('main', posX - 0.5 + (k - 1) * 0.012, 1.08, -0.2, 0.004, 0.004, 0.08, 4, ['#d8262e', '#111', '#2a5fb0'][k]);
    }
    // repair corner (the back end of the counter)
    const mx = sx0 + Math.min(0.6, sl * 0.25), mz = 0.0;
    floorQuad('glow', mx, 1.0225, mz, 0.62, 0.46, CL.mat);
    push(mx, 1.025, mz, -0.25);
    box('main', 0, 0, 0, 0.076, 0.009, 0.156, '#18191b', { py: CL.innards });                 // opened phone
    box('main', 0.13, 0, 0.02, 0.076, 0.007, 0.156, '#c8ccd0', null, 0.4);                   // its back cover
    box('main', -0.05, 0.007, 0.0, 0.068, 0.002, 0.15, '#0a0a0c', null, 0, 0, 0.0);        // the screen beside it
    pop();
    if (HI) {
      for (let k = 0; k < 4; k++) { // screwdrivers + tweezers on the mat
        const z = -0.17 + k * 0.05;
        cylC('main', mx - 0.2, 1.035, z, 0.009, 0.08, 6, ['#d8262e', '#2a5fb0', '#f0a419', '#1f8a4c'][k], 0, 0, Math.PI / 2);
        cylC('main', mx - 0.13, 1.032, z, 0.0025, 0.07, 4, STEEL, 0, 0, Math.PI / 2);
      }
      box('main', mx + 0.18, 1.025, -0.15, 0.12, 0.02, 0.08, '#d8262e');                     // parts tray
      for (let k = 0; k < 6; k++) box('main', mx + 0.14 + (k % 3) * 0.04, 1.045, -0.17 + ((k / 3) | 0) * 0.04, 0.03, 0.004, 0.03, ['#c8b060', '#3a3e46', '#1f5a3a'][k % 3]);
      cyl('main', mx + 0.2, 1.025, 0.15, 0.05, 0.05, 0.008, 12, '#ccddee');                  // magnifier
    }
    // the lamp: clamp base at the back edge, two arms, head over the phone
    const lb = { x: mx + 0.05, z: -D / 2 + 0.06 };
    cyl('main', lb.x, 1.0, lb.z, 0.05, 0.06, 0.03, 10, '#2a2c30');
    push(lb.x, 1.03, lb.z, 0, 0.35); box('main', 0, 0, 0, 0.018, 0.34, 0.018, '#e8e8e6'); pop();
    const ex = lb.x, ey = 1.03 + 0.34 * Math.cos(0.35), ez = lb.z + 0.34 * Math.sin(0.35);
    sph('main', ex, ey, ez, 0.018, '#2a2c30', 6, 4);
    push(ex, ey, ez, 0, 1.75); box('main', 0, 0, 0, 0.016, 0.3, 0.016, '#e8e8e6'); pop();
    const hx = ex, hy = ey + 0.3 * Math.cos(1.75), hz = ez + 0.3 * Math.sin(1.75);
    cyl('main', hx, hy - 0.06, hz, 0.025, 0.07, 0.07, 12, '#e8e8e6', 0, 0, true);
    cyl('hot', hx, hy - 0.061, hz, 0.065, 0.065, 0.004, 12, '#fff4dc');
    // back wall behind the clerk: bins + tool board + signs
    place(Hw, (kV0 + kV1) / 2, -1, 0);   // same object axes as the counter, z = distance from the right wall
    box('main', 0, 0, 0.17, len, 0.85, 0.34, '#d8dadc', { pz: [null, '#cfd2d6'] });   // low cupboard
    box('main', 0, 0.85, 0.17, len + 0.02, 0.025, 0.36, TOP);
    for (let k = 0; k < Math.floor(len / 0.5); k++) box('main', -len / 2 + 0.25 + k * 0.5, 0.42, 0.341, 0.12, 0.012, 0.01, STEEL);
    const tb = Math.min(1.3, len * 0.42);
    box('main', sx0 + tb / 2 + 0.05, 1.15, 0.015, tb, tb * 160 / 256, 0.02, '#f2f2ee', { pz: CL.pegTool });
    // two shelves of labelled repair bins
    const bl = len - tb - 0.25, bxC = sx0 + tb + 0.15 + bl / 2;
    for (let s = 0; s < 2; s++) {
      const y = 1.15 + s * 0.36;
      box('main', bxC, y, 0.14, bl, 0.02, 0.28, ALU);
      const nb2 = Math.floor(bl / 0.2);
      for (let k = 0; k < nb2; k++) {
        const x = bxC - bl / 2 + 0.1 + k * (bl - 0.04) / nb2;
        box('main', x, y + 0.02, 0.15, 0.17, 0.13, 0.24, ['#2a5fb0', '#d8262e', '#f0a419', '#1f8a4c'][(k + s) % 4], { pz: [null, ['#2a5fb0', '#d8262e', '#f0a419', '#1f8a4c'][(k + s) % 4]] });
        quad('main', x, y + 0.09, 0.271, 0.11, 0.035, sub(CL.bins, (k + s * 3) % 8, 8));
      }
    }
    const sgW = Math.min(2.4, len * 0.7);
    box('glow', 0, Math.min(H - 0.45, 2.15), 0.03, sgW, sgW * 64 / 448, 0.02, '#fff', { pz: CL.sgRepair });
    box('glow', bxC, 1.93, 0.03, 0.5, 0.146, 0.03, '#fff', { pz: CL.ticket });   // now-serving display above the bins
    { const cw = Math.min(1.0, gl - 0.1); box('glow', gc, 1.0, 0.0, cw, cw * 64 / 448, 0.01, '#fff', { pz: CL.sgCam, nz: CL.sgCam }); } // acrylic sign on the glass case
    solidL(Hw - 0.35, Hw, kV0, kV1 + 0.3, 2.0);

    // the spot: in front of the counter by the till, facing it (+u). Back in the counter's frame first: the back-wall
    // place() above moved the origin to the wall, which put the spot behind the counter and the clerks inside the wall.
    place((kU0 + kU1) / 2, (kV0 + kV1) / 2, -1, 0);
    const sp = ol(posX - 0.1, D / 2 + 0.7);
    spot = spotL('gadgets', sp.u, sp.v, 1, 0, 'Gadgets', 'ガジェット', 1.1);
    // the clerk behind the till, the repair tech behind the mat
    const ck = ol(posX - 0.1, -D / 2 - 0.36);
    person(ck.u, ck.v, -1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 3101 }, glance: true }, false);
    if (HI) { const tk = ol(mx, -D / 2 - 0.36); person(tk.u, tk.v, -1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 3117 } }, false); }
  }

  // ── display tables in columns between the left shelving and the counter aisle ──
  const tables = [];
  {
    const left = -Hw + SH_D, right = kU0 - 0.0, span = right - left;
    let ncol = 1; while ((span - (ncol + 1)) / (ncol + 2) >= 1.35 && ncol < 5) ncol++;
    const aisle = (span - ncol) / (ncol + 1);
    const tv0 = 2.35, tv1 = V1 - 1.95, avail = tv1 - tv0;
    const nrow = Math.max(1, Math.floor((avail + 1.2) / 3.0)), tl = Math.max(1.4, Math.min(1.8, (avail - (nrow - 1) * 1.2) / nrow));
    let ti = 0;
    for (let c = 0; c < ncol; c++) for (let r = 0; r < nrow; r++) {
      const u = left + aisle * (c + 1) + c + 0.5, v = tv0 + (avail - (nrow * tl + (nrow - 1) * 1.2)) / 2 + r * (tl + 1.2) + tl / 2;
      if (u + 0.5 > kU0 - 1.15 || v - tl / 2 < 1.95) continue;
      const theme = [0, 1, 2, 3][ti % 4];
      place(u, v, 0, -1); displayTable(theme, tl, ti * 5); solidL(u - 0.5, u + 0.5, v - tl / 2, v + tl / 2, 0.95);
      tables.push({ u, v, tl, theme }); ti++;
    }
  }

  // ── ceiling: light panels, duct, banners, drone, camera dome, exit sign ──
  {
    const lu0 = -Hw + 1.9, lu1 = Hw - 0.9, nc = Hw > 6.4 ? 4 : 3;
    for (let c = 0; c < nc; c++) {
      const u = lu0 + (lu1 - lu0) * (c + 0.5) / nc;
      for (let v = 1.1; v < V1 - 0.6; v += 1.8) {
        place(u, v, 0, 1);
        box('main', 0, H - 0.04, 0, 0.62, 0.035, 1.22, '#e8ecee');
        box('hot', 0, H - 0.05, 0, 0.56, 0.012, 1.16, '#f4f8ff');
      }
    }
    // round duct over the left aisle with hangers and two diffusers
    const du = -Hw + 1.05, dy = H - 0.3;
    place(du, (0.6 + V1 - 0.15) / 2, 0, 1);
    const dl = V1 - 0.75;
    cylC('main', 0, dy, 0, 0.15, dl, 10, '#b8bcc2', 0, Math.PI / 2);
    for (let z = -dl / 2 + 0.6; z < dl / 2; z += 1.5) { box('main', 0, dy + 0.14, z, 0.012, H - dy - 0.14, 0.03, STEEL); box('main', 0, dy - 0.02, z, 0.33, 0.03, 0.04, '#a8acb2'); }
    for (const z of [-dl / 4, dl / 4]) box('main', 0, dy - 0.24, z, 0.28, 0.12, 0.28, '#d0d4d8', { ny: [null, '#8a8e94'] });
    // banners hung across the floor, sale side to the door, thank-you side to the back
    const bw = Math.min(1.9, Hw * 0.36), bh = bw / 3, by = Math.max(2.2, H - 0.42 - bh);
    const bans = [[CL.sale, CL.thanks], [CL.points, CL.newin]];
    const bus = tables.length ? [tables[0].u + 0.2, (tables[tables.length - 1].u + 0.5 + kU0) / 2] : [-Hw * 0.4, Hw * 0.3];
    [2.0, Math.min(V1 - 2.6, 3.8)].forEach((v, i) => {
      if (v < 1.6) return;
      place(bus[i % 2], v, 0, -1);
      box('glow', 0, by, 0, bw, bh, 0.012, '#fff', { pz: bans[i][0], nz: bans[i][1] });
      for (const x of [-bw / 2 + 0.1, bw / 2 - 0.1]) box('main', x, by + bh, 0, 0.004, H - by - bh, 0.004, '#555');
      box('main', 0, by + bh, 0, bw + 0.02, 0.015, 0.02, ALU);
    });
    // exit sign over the door, facing in
    place(0, 0.55, 0, 1);
    const ey = Math.min(H - 0.12, 2.75) - 0.15;
    box('glow', 0, ey, 0, 0.42, 0.16, 0.05, '#fff', { pz: CL.exit, nz: CL.exit });
    box('main', 0, ey + 0.16, 0, 0.02, H - ey - 0.16, 0.02, ALU);
    // camera dome + smoke detectors
    place(-Hw + 0.9, V1 - 0.8, 0, 1); sph('main', 0, H - 0.012, 0, 0.09, '#1a1b1e', 10, 4, true, true); emit('main', (() => { const g = new THREE.CylinderGeometry(0.1, 0.1, 0.02, 10); tint(g, '#e8e8e6'); whole(g, null); return g; })(), 0, H - 0.01, 0);
    for (const [u, v] of [[0.4, V1 * 0.35], [Hw * 0.5, V1 * 0.7]]) { place(u, v, 0, 1); cyl('main', 0, H - 0.035, 0, 0.06, 0.07, 0.035, 10, '#f2f2f0'); }
  }

  // ── window stickers, facing the street (upper band of the glass) ──
  {
    const y0 = 2.42, y1 = H - 0.1;
    if (y1 - y0 > 0.22) {
      const sh2 = Math.min(0.5, y1 - y0), sw2 = sh2 * 3;
      const ul = -(Hw + 1.1) / 2, ur = (Hw + 1.1) / 2;
      place(ul, GV + 0.05, 0, -1); quad('glow', 0, y0 + sh2 / 2, 0, Math.min(sw2, Hw - 1.4), Math.min(sw2, Hw - 1.4) / 3, CL.sale);
      place(ur, GV + 0.05, 0, -1); quad('glow', 0, y0 + sh2 / 2, 0, Math.min(sw2, Hw - 1.4), Math.min(sw2, Hw - 1.4) / 3, CL.points);
    }
  }

  // ── animated: drone over a table, robot vacuum in its pen ──
  let drone = null, vac = null;
  {
    const t = tables.find(q => q.theme === 1) || tables[0];
    const du = t ? t.u : 0, dv = t ? t.v : V1 * 0.5, dy = Math.max(2.05, H - 0.9);
    place(du, dv, 0, -1);
    box('main', 0, dy + 0.06, 0, 0.004, H - dy - 0.06, 0.004, '#555');   // the wire it hangs from
    place(0, 0, 0, 1); // identity: drone mesh in its own frame
    const S = 1.6, W = '#f2f2f0', K = '#2a2c30';
    box('drone', 0, 0, 0, 0.2 * S, 0.06 * S, 0.14 * S, W);
    box('drone', 0, 0.06 * S, 0, 0.12 * S, 0.02 * S, 0.09 * S, '#d8262e');
    for (const a of [Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4]) {
      const x = Math.sin(a) * 0.17 * S, z = Math.cos(a) * 0.17 * S;
      box('drone', x / 2, 0.025 * S, z / 2, 0.02 * S, 0.016 * S, 0.24 * S, K, null, a);
      cyl('drone', x, 0.02 * S, z, 0.022 * S, 0.022 * S, 0.035 * S, 8, K);
      box('drone', x, 0.058 * S, z, 0.2 * S, 0.004 * S, 0.018 * S, '#3a3c40', null, a + 0.4);
      box('drone', x, 0.058 * S, z, 0.2 * S, 0.004 * S, 0.018 * S, '#3a3c40', null, a + 0.4 + Math.PI / 2);
      box('drone', x * 0.6, -0.05 * S, z * 0.6, 0.012 * S, 0.06 * S, 0.012 * S, K);
    }
    sph('drone', 0, -0.025 * S, 0.06 * S, 0.028 * S, '#18191b', 8, 6);
    box('drone', 0, -0.01 * S, 0.075 * S, 0.02 * S, 0.012 * S, 0.004 * S, '#ff3a2a');
    drone = { u: du, v: dv, y: dy };
    if (vacBase) {
      cyl('vac', 0, 0, 0, 0.17, 0.17, 0.07, 18, '#2a2c30');
      cyl('vac', 0, 0.07, 0, 0.155, 0.16, 0.008, 18, '#4a4e56');
      cyl('vac', 0, 0.078, -0.06, 0.04, 0.04, 0.025, 10, '#18191b');
      box('vac', 0, 0.02, 0.15, 0.2, 0.04, 0.03, '#1a1b1e');
      box('vac', 0, 0.079, 0.06, 0.03, 0.004, 0.012, '#40ff70');
      vac = vacBase;
    }
  }

  // ── people: a customer at the first table, one watching the TV wall, one by the vacuum pen ──
  if (tables.length) { const t = tables[0]; person(t.u - 0.5 - 0.42, t.v - 0.2, 1, 0, { pose: 'stand', look: { outfit: 'casualW', seed: 3150 }, glance: true }); }
  { const u = tvU0 + (tvU1 - tvU0) * 0.3; person(u, V1 - 1.3, 0, 1, { pose: 'stand', look: { outfit: 'office', seed: 3161 } }); }
  if (HI && vacBase && pen.u1 + 0.4 < -1.15) person(pen.u1 + 0.38, (pen.v0 + pen.v1) / 2 + 0.1, -1, 0, { pose: 'phone', look: { outfit: 'student', seed: 3177 } });

  return finish(room, drone, vac, spot);
}

// ═════════════════════════════════════════ meshes ═════════════════════════════════════════
let ANIM = null; // {group, demo, droneObj, vacObj, vac}
function mergeList(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), Cc = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3);
    U.set(g.attributes.uv.array, o * 2);
    if (g.attributes.color) Cc.set(g.attributes.color.array, o * 3); else Cc.fill(1, o * 3, (o + c) * 3);
    o += c; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2)); geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}
function finish(room, drone, vac, spot) {
  const g = rooms.group(room), kind = KIND;
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.55 }),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.95, roughness: 0.45 }),
    hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.4, roughness: 0.5 }),
    glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1, glow: 0.05 }),
    anim: rooms.litMat(0xffffff, { kind, map: DEMO, vertexColors: true, glow: 1.35, roughness: 0.3 }),
  };
  mats.drone = mats.main; mats.vac = mats.main;
  const origin = rooms.toWorld(room, 0, 0, {});
  let calls = 0, tris = 0;
  const made = {};
  for (const k of ['main', 'glow', 'hot', 'anim', 'glass', 'drone', 'vac']) {
    if (!L[k].length) continue;
    const geo = mergeList(L[k]); L[k].length = 0;
    const m = rooms.prep(new THREE.Mesh(geo, mats[k]));
    m.name = room.id + '-elec-' + k;
    if (k === 'glass') m.renderOrder = 2;
    if (k === 'drone' || k === 'vac') { const piv = new THREE.Group(); piv.position.set(origin.x, room.y, origin.z); piv.rotation.y = R0.theta; piv.add(m); g.add(piv); }
    else { m.position.set(origin.x, room.y, origin.z); m.rotation.y = R0.theta; g.add(m); }
    m.matrixAutoUpdate = k === 'drone' || k === 'vac';
    m.updateMatrix();
    made[k] = m; calls++; tris += geo.attributes.position.count / 3;
  }
  if (made.drone) made.drone.position.set(-drone.u, drone.y, drone.v);
  if (made.vac) made.vac.position.set(-vac.u, 0.012, vac.v + vac.r);
  ANIM = { group: g, droneM: made.drone || null, drone, vacM: made.vac || null, vac, t: 0, step: -1 };
  STATS.calls = calls; STATS.tris = Math.round(tris);
  STATS.spots = R0.spots.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)} yaw ${s.yaw.toFixed(2)}`);
  STATS.peds = R0.handles.length; STATS.room = room.id;
  room.data = room.data || {}; room.data.furnished = 'rooms3/electronics';
  return true;
}

function takeDown() {
  if (!R0) return;
  for (const c of R0.cols) { try { layout.removeCollider(c); } catch (_) { /* ignore */ } }
  for (const s of R0.spots) { try { layout.removeSpot(s); } catch (_) { /* ignore */ } }
  for (const h of R0.handles) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
  try { const g = rooms.group(R0.room); for (const ch of [...g.children]) if (/-elec-/.test(ch.name) || (ch.children[0] && /-elec-/.test(ch.children[0].name))) g.remove(ch); } catch (_) { /* ignore */ }
  for (const k in L) L[k].length = 0;
}

function tryBuild() {
  if (BUILT || FAILED) return;
  const room = layout.ROOMS.find(r => r.kind === KIND && !r.upper && r.door);
  if (!room) return;
  ROOM = room; BUILT = true;
  try {
    HI = !G.quality || G.quality.level !== 'low';
    if (!ATLAS) paintAtlas();
    if (!DEMO) makeDemo();
    build(room);
  } catch (e) {
    FAILED = true;
    console.error('[rooms3/electronics] ' + (e && e.message), e);
    takeDown(); ANIM = null;
    STATS.calls = 0; STATS.tris = 0; STATS.spots = []; STATS.error = String(e && e.message || e);
  }
}

export function init() { tryBuild(); }

const _sv = { x: 0, z: 0, a: 0 };
function stadium(s, a, r) { // position + heading along a stadium track (straights along x)
  const P = 4 * a + 2 * Math.PI * r; s = ((s % P) + P) % P;
  if (s < 2 * a) { _sv.x = -a + s; _sv.z = -r; _sv.a = Math.PI / 2; return _sv; }
  s -= 2 * a;
  if (s < Math.PI * r) { const t = -Math.PI / 2 + s / r; _sv.x = a + Math.cos(t) * r; _sv.z = Math.sin(t) * r; _sv.a = Math.PI / 2 - (t + Math.PI / 2); return _sv; }
  s -= Math.PI * r;
  if (s < 2 * a) { _sv.x = a - s; _sv.z = r; _sv.a = -Math.PI / 2; return _sv; }
  s -= 2 * a;
  const t = Math.PI / 2 + s / r; _sv.x = -a + Math.cos(t) * r; _sv.z = Math.sin(t) * r; _sv.a = Math.PI / 2 - (t + Math.PI / 2);
  return _sv;
}
export function update(dt) {
  if (!BUILT) { // the room may be registered after our init (shell agent still polishing): look again now and then
    retryT += dt || 0;
    if (retryT > 2 && tries < 30) { retryT = 0; tries++; tryBuild(); }
    return;
  }
  const A = ANIM;
  if (PENDING.length && pendTries < 20 && !FAILED) { pendT += dt || 0; if (pendT > 3) { pendT = 0; pendTries++; try { retryPeople(); } catch (e) { PENDING.length = 0; } } }
  if (!A || !A.group.visible) return;
  A.t += Math.min(dt || 0, 0.1);
  if (DEMO) { const s = Math.floor(A.t * 5) % DF; if (s !== A.step) { A.step = s; DEMO.offset.set((s % 2) * 0.5, -(s >> 1) * 0.25); } }
  if (A.droneM) { A.droneM.rotation.y = A.t * 0.35; A.droneM.position.y = A.drone.y + Math.sin(A.t * 1.3) * 0.025; }
  if (A.vacM && A.vac) {
    const p = stadium(A.t * 0.16, A.vac.a, A.vac.r);
    // track x runs along +u (mesh x = -u), z along v; heading: the vacuum model's front is +z
    A.vacM.position.set(-(A.vac.u + p.x), 0.012, A.vac.v + p.z);
    A.vacM.rotation.y = Math.atan2(-Math.sin(p.a), Math.cos(p.a));
  }
}
