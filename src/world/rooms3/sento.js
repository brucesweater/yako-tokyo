// rooms3/sento.js — furnishing of the round-3 room of kind "sento" (one agent owns this file).
// 月の湯 — a neighbourhood public bath in three zones front to back, all derived from the room-local frame (rooms.js kit):
//   1. entrance (genkan): stone floor, wooden step, shoe lockers with wooden key tags, umbrella stand, milk fridge,
//      the attendant's raised desk (bandai) with price board and a kamidana shelf above it;
//   2. changing room behind a wide opening with a half noren: rattan floor, wicker baskets on shelves, bench, vanity
//      with coin dryers, massage chair, a big dial scale, a standing fan and a turning ceiling fan;
//   3. bath hall behind a glass partition: washing stations on both side walls (taps, mirrors, showers, low stools,
//      buckets), two tiled pools (ぬる湯 + あつ湯 with floating yuzu), a hot-water spout, steam rising, a roof-lantern
//      coffer in the ceiling, and across the whole back wall an original painted mural of a mountain above the sea.
// Exports: init(), update(dt), stats() → {calls, tris, spots}.
// Spot: bath ('Soak ¥500', 入浴) at the front edge of the big pool. People: attendant at the desk + three customers
// (none in the bath hall). Draw calls ≈ 7 (main, glow, glass, water, steam, fan, yuzu).
//
// PROGRESS NOTES (round 3):
//   done — atlas (mural, lockers, noren, signs, posters, floors), all three zones, collision, spot, people, animation
//          (water scroll, steam puffs, ceiling fan, yuzu bob — only while the group is visible), low-quality trims.
//   in progress — nothing.   not started — nothing planned beyond verification polish.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import { ROOMS, addBox, addCircle, addSpot, removeSpot, removeCollider } from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, tint, mergeGeos, JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'sento';
let ROOM = null, GROUP = null, DONE = false, HI = true;
const STATS = { calls: 0, tris: 0, spots: 0 };
export function stats() { return STATS; }

// ═══════════════════════════════ atlas (one 1024² canvas) ═══════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null, WU = 0, WV = 0;
let ax = 0, ay = 0, rowH = 0;
const CL = {};
const REQ = [];
function cell(name, w, h, draw) { REQ.push({ name, w, h, draw }); }
/** Shelf-pack every queued cell (tallest first) below the mural band, then paint them. */
function pack(y0) {
  REQ.sort((a, b) => b.h - a.h || b.w - a.w);
  ax = 0; ay = y0; rowH = 0;
  for (const r of REQ) {
    if (ax + r.w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
    const x = ax + 2, y = ay + 2;
    ax += r.w + 4; rowH = Math.max(rowH, r.h);
    if (y + r.h > AS) console.warn('[sento] atlas full at ' + r.name);
    AX.save(); AX.beginPath(); AX.rect(x, y, r.w, r.h); AX.clip(); AX.translate(x, y);
    try { r.draw(AX, r.w, r.h); } catch (e) { console.warn('[sento] paint ' + r.name, e); }
    AX.restore();
    CL[r.name] = { u0: (x + 0.5) / AS, u1: (x + r.w - 0.5) / AS, v0: 1 - (y + r.h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  }
  REQ.length = 0;
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, px, col, o = {}) { const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * 1.08, px, col, o); }
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function speck(c, w, h, n, a, col, R) { for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${col},${a * R()})`; c.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 2); } }

// ── the mural: an original mountain above the sea, painted in flat sento style ──
function paintMural(c, w, h) {
  const R = rng(4242);
  let g = c.createLinearGradient(0, 0, 0, h * 0.68);
  g.addColorStop(0, '#4f8dcb'); g.addColorStop(0.5, '#97c3e4'); g.addColorStop(1, '#f6e6c2');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  // morning sun with a halo
  const sx = 175, sy = 112;
  g = c.createRadialGradient(sx, sy, 10, sx, sy, 110); g.addColorStop(0, 'rgba(255,236,190,0.9)'); g.addColorStop(1, 'rgba(255,236,190,0)');
  c.fillStyle = g; c.fillRect(0, 0, 400, 260);
  c.fillStyle = '#ef6a32'; c.beginPath(); c.arc(sx, sy, 30, 0, 7); c.fill();
  c.fillStyle = '#f7a04a'; c.beginPath(); c.arc(sx - 6, sy - 6, 20, 0, 7); c.fill();
  // ribbon clouds (long lozenges with a lavender underside)
  for (let i = 0; i < 9; i++) {
    const y = 30 + R() * 140, x = R() * w, L = 110 + R() * 200, t = 9 + R() * 9;
    c.fillStyle = 'rgba(176,170,214,0.55)'; rr(c, x - L / 2 + 8, y + t * 0.45, L, t, t / 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.92)'; rr(c, x - L / 2, y, L, t, t / 2); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.95)'; rr(c, x - L * 0.2, y - t * 0.7, L * 0.45, t, t / 2); c.fill();
  }
  // far ridges
  c.fillStyle = '#86a9cc'; c.beginPath(); c.moveTo(0, 252);
  for (let x = 0; x <= w; x += 16) c.lineTo(x, 214 + Math.sin(x * 0.011) * 10 + Math.sin(x * 0.031 + 1) * 5);
  c.lineTo(w, 252); c.closePath(); c.fill();
  // the mountain: concave flanks, snow cap with fingers running down the gullies
  const px = 610, py = 30, by = 254, hw = t => 20 + 480 * Math.pow(t, 1.55);
  const mpath = () => {
    c.beginPath(); c.moveTo(px - hw(1), by);
    for (let k = 20; k >= 0; k--) { const t = k / 20; c.lineTo(px - hw(t), py + (by - py) * t); }
    for (let k = 0; k <= 20; k++) { const t = k / 20; c.lineTo(px + hw(t), py + (by - py) * t); }
    c.closePath();
  };
  g = c.createLinearGradient(0, py, 0, by); g.addColorStop(0, '#2b477e'); g.addColorStop(1, '#5a7fb3');
  mpath(); c.fillStyle = g; c.fill();
  c.save(); mpath(); c.clip();
  c.fillStyle = 'rgba(20,30,70,0.28)'; c.beginPath(); c.moveTo(px + 6, py); c.lineTo(px + hw(1) + 40, by); c.lineTo(px + 120, by); c.closePath(); c.fill();
  c.fillStyle = '#f5f8fc'; c.beginPath(); c.moveTo(0, 0); c.lineTo(w, 0);
  for (let x = w; x >= 0; x -= 9) {
    const d = Math.abs(x - px), base = py + 46 + d * 0.07, k = Math.round(x / 9);
    c.lineTo(x, base + (k % 3 === 0 ? 20 + R() * 34 : k % 3 === 1 ? 6 + R() * 10 : -2));
  }
  c.closePath(); c.fill();
  c.fillStyle = 'rgba(120,150,200,0.45)'; c.beginPath(); c.moveTo(px + 4, py); c.lineTo(px + 120, py + 100); c.lineTo(px + 60, py + 110); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(25,35,80,0.35)'; c.lineWidth = 2;
  for (let i = 0; i < 9; i++) { const a = -1 + i * 0.25; c.beginPath(); c.moveTo(px + a * 18, py + 30); c.lineTo(px + a * 260, by - 30 - R() * 40); c.stroke(); }
  c.restore();
  // mist band + forested foothills
  c.fillStyle = '#2f5a4c'; c.beginPath(); c.moveTo(0, 258);
  for (let x = 0; x <= w; x += 12) c.lineTo(x, 236 + Math.sin(x * 0.02) * 8 + Math.sin(x * 0.007 + 2) * 9);
  c.lineTo(w, 258); c.closePath(); c.fill();
  for (let i = 0; i < 160; i++) { const x = R() * w, y = 238 + R() * 18, s = 3 + R() * 4; c.fillStyle = R() < 0.5 ? '#1f4436' : '#3d6e58'; c.beginPath(); c.moveTo(x, y - s * 1.6); c.lineTo(x + s, y + s); c.lineTo(x - s, y + s); c.closePath(); c.fill(); }
  for (let i = 0; i < 7; i++) { c.fillStyle = 'rgba(255,255,255,0.6)'; rr(c, i * 160 - 40 + R() * 60, 224 + R() * 10, 150 + R() * 80, 9, 5); c.fill(); }
  // sea
  g = c.createLinearGradient(0, 256, 0, h); g.addColorStop(0, '#5aa2d6'); g.addColorStop(0.3, '#2f78bb'); g.addColorStop(1, '#173f7c');
  c.fillStyle = g; c.fillRect(0, 256, w, h - 256);
  c.fillStyle = 'rgba(255,255,255,0.7)'; c.fillRect(0, 256, w, 2);
  // sun glitter
  for (let i = 0; i < 40; i++) { c.fillStyle = 'rgba(255,230,170,0.55)'; c.fillRect(sx - 30 + R() * 60 + (R() - 0.5) * i * 2, 262 + i * 2.2, 6 + R() * 14, 1.5); }
  // island with a small white lighthouse
  c.fillStyle = '#3d5546'; c.beginPath(); c.moveTo(840, 268); c.quadraticCurveTo(880, 244, 930, 268); c.closePath(); c.fill();
  c.fillStyle = '#f4f2ea'; c.fillRect(880, 236, 7, 22); c.fillStyle = '#c8302a'; c.fillRect(878, 232, 11, 6);
  // sailboats
  for (const [bx, byy, s] of [[420, 284, 1], [520, 268, 0.7], [760, 276, 0.6]]) {
    c.fillStyle = '#5a3a26'; c.fillRect(bx - 14 * s, byy, 28 * s, 4 * s);
    c.fillStyle = '#fbf6ea'; c.beginPath(); c.moveTo(bx, byy - 2); c.lineTo(bx, byy - 30 * s); c.lineTo(bx + 15 * s, byy - 4); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(bx - 2, byy - 4); c.lineTo(bx - 2, byy - 24 * s); c.lineTo(bx - 13 * s, byy - 4); c.closePath(); c.fill();
  }
  // rows of scalloped wave crests, bigger toward the front
  for (let r = 0; r < 6; r++) {
    const y = 270 + r * 12 + r * r * 2.6, s = 5 + r * 2.6, step = s * 2.4;
    c.strokeStyle = `rgba(255,255,255,${0.45 + r * 0.08})`; c.lineWidth = 1 + r * 0.45;
    for (let x = (r % 2) * step / 2; x < w; x += step) { c.beginPath(); c.arc(x, y, s, Math.PI * 1.05, Math.PI * 1.95); c.stroke(); }
  }
  // the front breaker: curling waves with claw foam
  for (let k = 0; k < 5; k++) {
    const x0 = 230 + k * 175, y0 = h - 6, H2 = 46 + (k % 2) * 18, W2 = 150;
    c.fillStyle = '#1b4a8a'; c.beginPath(); c.moveTo(x0 - W2 * 0.6, y0); c.quadraticCurveTo(x0 - W2 * 0.2, y0 - H2, x0 + W2 * 0.2, y0 - H2 * 0.9);
    c.quadraticCurveTo(x0 + W2 * 0.45, y0 - H2 * 0.85, x0 + W2 * 0.4, y0 - H2 * 0.45); c.quadraticCurveTo(x0 + W2 * 0.2, y0 - H2 * 0.6, x0 + W2 * 0.1, y0 - H2 * 0.35);
    c.quadraticCurveTo(x0 + W2 * 0.25, y0 - 10, x0 + W2 * 0.6, y0); c.closePath(); c.fill();
    c.strokeStyle = '#ffffff'; c.lineWidth = 3; c.beginPath(); c.moveTo(x0 - W2 * 0.45, y0 - 8); c.quadraticCurveTo(x0 - W2 * 0.15, y0 - H2 * 0.95, x0 + W2 * 0.2, y0 - H2 * 0.9);
    c.quadraticCurveTo(x0 + W2 * 0.45, y0 - H2 * 0.85, x0 + W2 * 0.4, y0 - H2 * 0.45); c.stroke();
    c.fillStyle = '#ffffff';
    for (let i = 0; i < 9; i++) { const a = i / 8, fx = x0 - W2 * 0.1 + a * W2 * 0.5, fy = y0 - H2 * (0.92 - 0.45 * a * a); c.beginPath(); c.arc(fx, fy - 4, 3.2 - a * 1.2, 0, 7); c.fill(); }
  }
  // left headland: rocks and two twisted pines leaning over the water
  c.fillStyle = '#4a3d33'; c.beginPath(); c.moveTo(0, h); c.lineTo(0, 268); c.lineTo(40, 262); c.lineTo(92, 286); c.lineTo(130, 300); c.lineTo(168, 330); c.lineTo(190, h); c.closePath(); c.fill();
  c.fillStyle = '#7a6550'; c.beginPath(); c.moveTo(0, 268); c.lineTo(40, 262); c.lineTo(92, 286); c.lineTo(70, 292); c.lineTo(30, 280); c.lineTo(0, 284); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(30,22,16,0.6)'; c.lineWidth = 2; for (let i = 0; i < 6; i++) { c.beginPath(); c.moveTo(20 + i * 26, 290 + i * 8); c.lineTo(40 + i * 24, h); c.stroke(); }
  const pine = (x, y, lean, s) => {
    c.strokeStyle = '#4a2e1c'; c.lineWidth = 7 * s; c.lineCap = 'round';
    c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + lean * 0.3, y - 60 * s, x + lean * 0.8, y - 70 * s, x + lean, y - 110 * s); c.stroke();
    const pads = [[0.45, -60, 46], [0.75, -88, 56], [1.0, -112, 44], [0.25, -40, 34]];
    for (const [t, dy, pw] of pads) {
      const cx = x + lean * t, cy = y + dy * s;
      c.lineWidth = 3 * s; c.beginPath(); c.moveTo(x + lean * t * 0.9, cy + 12 * s); c.lineTo(cx + pw * 0.3 * s, cy + 4 * s); c.stroke();
      c.fillStyle = '#1f4a34'; c.beginPath(); c.ellipse(cx + pw * 0.25 * s, cy, pw * s, 12 * s, 0, 0, 7); c.fill();
      c.fillStyle = '#3b7a50'; c.beginPath(); c.ellipse(cx + pw * 0.25 * s, cy - 5 * s, pw * 0.85 * s, 6 * s, 0, Math.PI, 0); c.fill();
    }
  };
  pine(40, 270, 120, 1.05); pine(96, 290, 70, 0.75);
  // gulls
  c.strokeStyle = '#33405a'; c.lineWidth = 1.6;
  for (const [bx, byy] of [[300, 150], [322, 160], [346, 146], [470, 120]]) { c.beginPath(); c.moveTo(bx - 7, byy - 3); c.quadraticCurveTo(bx - 3, byy - 6, bx, byy); c.quadraticCurveTo(bx + 3, byy - 6, bx + 7, byy - 3); c.stroke(); }
  // painter's brush texture + a signature
  for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '255,255,255' : '0,0,30'},${0.035 * R()})`; c.fillRect(R() * w, R() * h, 6 + R() * 18, 1 + R() * 1.5); }
  T(c, '昭和五十八年 湯絵 千鳥', w - 70, h - 12, 9, 'rgba(255,255,255,0.75)', { w: 'normal', f: JP_SERIF });
}

function paintAtlas(room) {
  AC = document.createElement('canvas'); AC.width = AC.height = AS; AX = AC.getContext('2d');
  AX.fillStyle = '#000'; AX.fillRect(0, 0, AS, AS);
  // the mural band across the top (painted in a 1024 × 384 design space, squeezed to 330 px high)
  AX.save(); AX.translate(2, 2); AX.beginPath(); AX.rect(0, 0, 1020, 330); AX.clip(); AX.scale(1020 / 1024, 330 / 384);
  try { paintMural(AX, 1024, 384); } catch (e) { console.warn('[sento] mural', e); }
  AX.restore();
  CL.mural = { u0: 2.5 / AS, u1: 1021.5 / AS, v0: 1 - 331.5 / AS, v1: 1 - 2.5 / AS };
  cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  const R = rng(77);
  // shoe locker fronts: 4 × 6 small doors with numbers and wooden key tags (some keys out: in use)
  const locker = (start) => (c, w, h) => {
    c.fillStyle = '#3a2618'; c.fillRect(0, 0, w, h);
    const cols = 4, rows = 6, dw = w / cols, dh = h / rows;
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const x = k * dw + 3, y = r * dh + 3, n = start + r * cols + k;
      c.fillStyle = `rgb(${200 + R() * 16 | 0},${172 + R() * 14 | 0},${128 + R() * 12 | 0})`; c.fillRect(x, y, dw - 6, dh - 6);
      c.fillStyle = 'rgba(90,60,30,0.18)'; for (let gk = 0; gk < 4; gk++) c.fillRect(x, y + R() * (dh - 6), dw - 6, 1);
      c.fillStyle = '#f4ecd8'; c.fillRect(x + 5, y + 6, 18, 13); T(c, String(n), x + 14, y + 13, 10, '#1a1410', { w: 'bold' });
      const inUse = R() < 0.3, tx = x + dw - 22, ty = y + 6;
      c.fillStyle = '#20140c'; c.fillRect(tx - 1, ty - 1, 12, dh - 16);
      if (!inUse) { c.fillStyle = '#c89a5c'; c.fillRect(tx, ty, 10, dh - 18); c.fillStyle = '#5a3418'; c.save(); c.translate(tx + 5, ty + (dh - 18) / 2); c.rotate(Math.PI / 2); T(c, String(n), 0, 0, 8, '#4a2410'); c.restore(); }
    }
  };
  cell('lockerA', 160, 228, locker(1)); cell('lockerB', 160, 228, locker(25));
  cell('wicker', 96, 64, (c, w, h) => {
    c.fillStyle = '#9a6e3a'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6) for (let x = 0; x < w; x += 8) { c.fillStyle = ((x / 8 + y / 6) % 2) ? '#c8995a' : '#b4844a'; c.fillRect(x + 1, y + 1, 7, 4); }
    c.fillStyle = '#6a4420'; c.fillRect(0, 0, w, 5); c.fillRect(0, h - 4, w, 4);
  });
  cell('basketIn', 64, 64, (c, w, h) => { c.fillStyle = '#7a542a'; c.fillRect(0, 0, w, h); c.fillStyle = '#4a3218'; c.fillRect(6, 6, w - 12, h - 12); });
  cell('basketFull', 64, 64, (c, w, h) => { c.fillStyle = '#7a542a'; c.fillRect(0, 0, w, h); c.fillStyle = '#4a3218'; c.fillRect(6, 6, w - 12, h - 12);
    c.fillStyle = '#3a5a8a'; rr(c, 9, 10, 44, 30, 6); c.fill(); c.fillStyle = '#e8e2d4'; rr(c, 14, 30, 38, 22, 5); c.fill(); c.fillStyle = '#c8c0b0'; c.fillRect(14, 40, 38, 2); });
  // noren: 5 indigo panels, the bath's name in white, waves along the hem
  const jp = [...(room.jp || '月の湯')].slice(0, 5);
  cell('noren', 640, 96, (c, w, h) => {
    c.fillStyle = '#1d3b6e'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#142a52'; c.fillRect(0, 0, w, 10);
    const pw = w / 5, first = Math.floor((5 - jp.length) / 2);
    jp.forEach((ch, i) => T(c, ch, (first + i + 0.5) * pw, h * 0.47, 50, '#ffffff', { f: JP_SERIF }));
    c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 1.5;
    for (let x = 0; x < w + 12; x += 12) for (const yy of [h - 6, h - 12]) { c.beginPath(); c.arc(x + (yy === h - 12 ? 6 : 0), yy + 6, 6, Math.PI, 0); c.stroke(); }
  });
  cell('price', 256, 160, (c, w, h) => {
    c.fillStyle = '#5a3a20'; c.fillRect(0, 0, w, h); c.fillStyle = '#efe4c8'; c.fillRect(6, 6, w - 12, h - 12);
    T(c, '入浴料金', w / 2, 26, 22, '#1a1410', { f: JP_SERIF });
    const rows = [['大人', '500円', 'Adult ¥500'], ['中人', '200円', 'Child ¥200'], ['小人', '100円', 'Infant ¥100']];
    rows.forEach(([a, b, e], i) => { const y = 58 + i * 30; T(c, a, 48, y, 18, '#1a1410', { f: JP_SERIF }); T(c, b, 138, y, 20, '#a8281e', { f: JP_SERIF }); T(c, e, 210, y + 1, 10, '#5a4a38', { w: 'normal' }); });
    T(c, '貸タオル 50円 ・ 石けん 30円', w / 2, h - 16, 11, '#3a2a1a');
  });
  cell('hours', 128, 160, (c, w, h) => {
    c.fillStyle = '#f4f0e4'; c.fillRect(0, 0, w, h); c.fillStyle = '#1d3b6e'; c.fillRect(0, 0, w, 34);
    T(c, '営業時間', w / 2, 17, 17, '#fff'); T(c, '15:00', w / 2, 56, 22, '#1a1a1a'); T(c, '〜 24:00', w / 2, 82, 18, '#1a1a1a');
    T(c, '定休日 月曜', w / 2, 112, 14, '#a8281e'); T(c, 'Open 3pm–midnight', w / 2, 134, 9, '#555', { w: 'normal' }); T(c, 'Closed Mondays', w / 2, 148, 9, '#555', { w: 'normal' });
  });
  cell('flyers', 192, 144, (c, w, h) => {
    c.fillStyle = '#b08254'; c.fillRect(0, 0, w, h); c.fillStyle = '#4a3020'; c.lineWidth = 6; c.strokeStyle = '#5a3a22'; c.strokeRect(3, 3, w - 6, h - 6);
    const fl = [['盆踊り', '#e85a3a', '町内会'], ['将棋教室', '#2a6ab0', '毎週土曜'], ['猫さがし', '#f2d43a', 'ミケ 三歳'], ['寄席', '#7a3fb0', '12/20']];
    fl.forEach(([t, col, s], i) => { const x = 12 + (i % 2) * 88, y = 12 + (i >> 1) * 64; c.save(); c.translate(x + 38, y + 28); c.rotate((R() - 0.5) * 0.12);
      c.fillStyle = '#f8f4ea'; c.fillRect(-38, -28, 76, 56); c.fillStyle = col; c.fillRect(-38, -28, 76, 16); T(c, t, 0, -20, 11, '#fff'); T(c, s, 0, 4, 11, '#222');
      c.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 0; k < 3; k++) c.fillRect(-30, 14 + k * 4, 60 - k * 12, 1.5);
      c.fillStyle = '#d8262e'; c.beginPath(); c.arc(0, -26, 3, 0, 7); c.fill(); c.restore(); });
  });
  cell('manners', 176, 236, (c, w, h) => {
    c.fillStyle = '#fbf7ec'; c.fillRect(0, 0, w, h); c.fillStyle = '#1d6e5a'; c.fillRect(0, 0, w, 40);
    T(c, '入浴の心得', w / 2, 20, 22, '#fff', { f: JP_SERIF });
    const it = [['かけ湯をしてから', 'Rinse before you soak'], ['タオルは湯船に入れない', 'No towels in the bath'], ['走らない', 'No running'], ['髪はまとめる', 'Tie long hair up'], ['よく拭いてから上がる', 'Dry off before you leave']];
    it.forEach(([a, e], i) => { const y = 60 + i * 35; c.fillStyle = '#1d6e5a'; c.beginPath(); c.arc(20, y, 9, 0, 7); c.fill(); T(c, String(i + 1), 20, y, 11, '#fff');
      T(c, a, 36, y - 5, 13, '#1a1a1a', { a: 'left', max: w - 42 }); T(c, e, 36, y + 11, 9, '#666', { a: 'left', w: 'normal' }); });
  });
  cell('calendar', 96, 136, (c, w, h) => {
    c.fillStyle = '#fbfaf4'; c.fillRect(0, 0, w, h); c.fillStyle = '#b8202a'; c.fillRect(0, 0, w, 50);
    c.fillStyle = '#f0c8a0'; c.beginPath(); c.arc(w / 2, 30, 14, 0, 7); c.fill(); c.fillStyle = '#2a4a2a'; c.fillRect(10, 40, w - 20, 8);
    T(c, '丸福酒店', w / 2, 8, 9, '#fff'); T(c, '12', 20, 64, 18, '#1a1a1a');
    for (let r = 0; r < 5; r++) for (let k = 0; k < 7; k++) { c.fillStyle = k === 0 ? '#c8282a' : '#444'; c.fillRect(8 + k * 12, 80 + r * 10, 7, 5); }
  });
  cell('fridgeHead', 192, 48, (c, w, h) => { c.fillStyle = '#f8f4ea'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a6ab0'; c.fillRect(0, h - 8, w, 8);
    T(c, '冷たい牛乳', w / 2, 18, 20, '#2a4f9a', { f: JP_SERIF }); T(c, 'COLD MILK', w / 2, 36, 10, '#c8323a'); });
  cell('fridgeTag', 192, 24, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); const t = ['牛乳 150', 'コーヒー 160', 'フルーツ 160'];
    t.forEach((s, i) => T(c, s, (i + 0.5) * w / 3, h / 2, 11, ['#2a4f9a', '#7a4a20', '#d0522a'][i])); });
  cell('fridgeBack', 64, 64, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dfe8ee'); c.fillStyle = g; c.fillRect(0, 0, w, h); });
  cell('planks', 192, 96, (c, w, h) => { // 2.0 × 1.0 m of boards (0.125 m wide)
    for (let i = 0; i < 8; i++) { c.fillStyle = `rgb(${150 + R() * 22 | 0},${110 + R() * 16 | 0},${72 + R() * 12 | 0})`; c.fillRect(0, i * 12, w, 11);
      c.fillStyle = 'rgba(60,36,16,0.2)'; for (let k = 0; k < 6; k++) c.fillRect(R() * w, i * 12 + R() * 10, 16 + R() * 30, 1); c.fillStyle = 'rgba(40,24,10,0.5)'; c.fillRect((R() * 0.8 + 0.1) * w, i * 12, 2, 11); }
  });
  cell('rattan', 192, 96, (c, w, h) => { // rattan mat: pale cane slats bound by dark cord every 0.4 m
    c.fillStyle = '#d8c08a'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) { c.fillStyle = `rgba(${R() < 0.5 ? '150,110,50' : '255,240,200'},${0.15 + R() * 0.25})`; c.fillRect(0, y, w, 2); }
    c.fillStyle = '#6a4a26'; for (let x = 0; x < w; x += 48) { c.fillRect(x, 0, 3, h); c.fillRect(x + 6, 0, 2, h); }
  });
  cell('stone', 128, 128, (c, w, h) => { c.fillStyle = '#4a4846'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) { c.fillStyle = `rgb(${84 + R() * 20 | 0},${82 + R() * 18 | 0},${78 + R() * 16 | 0})`; c.fillRect(i * 64 + 2, k * 64 + 2, 60, 60); }
    speck(c, w, h, 700, 0.3, '255,255,255', R); speck(c, w, h, 500, 0.3, '0,0,0', R); });
  cell('wainscot', 128, 128, (c, w, h) => { // 1 m of vertical boards with a top rail
    for (let i = 0; i < 8; i++) { c.fillStyle = `rgb(${120 + R() * 18 | 0},${80 + R() * 12 | 0},${48 + R() * 10 | 0})`; c.fillRect(i * 16, 0, 15, h); }
    c.fillStyle = '#4a2e18'; c.fillRect(0, 0, w, 10); c.fillStyle = 'rgba(255,255,255,0.15)'; c.fillRect(0, 10, w, 2); });
  cell('plaster', 64, 64, (c, w, h) => { c.fillStyle = '#ece4d2'; c.fillRect(0, 0, w, h); speck(c, w, h, 300, 0.07, '90,70,40', R); });
  cell('tile', 128, 128, (c, w, h) => { c.fillStyle = '#a9b2b4'; c.fillRect(0, 0, w, h); // 0.6 m: 4 × 4 tiles of 15 cm
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) { const v = 236 + R() * 12 | 0; c.fillStyle = `rgb(${v},${v + 2},${v})`; c.fillRect(i * 32 + 1.5, k * 32 + 1.5, 29, 29); c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(i * 32 + 3, k * 32 + 3, 10, 2); } });
  cell('poolTile', 64, 64, (c, w, h) => { c.fillStyle = '#5a9aa8'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) { c.fillStyle = `rgb(${110 + R() * 30 | 0},${190 + R() * 25 | 0},${200 + R() * 20 | 0})`; c.fillRect(i * 16 + 1, k * 16 + 1, 14, 14); } });
  cell('grate', 128, 16, (c, w, h) => { c.fillStyle = '#2a2c2e'; c.fillRect(0, 0, w, h); c.fillStyle = '#8a9094'; for (let x = 0; x < w; x += 6) c.fillRect(x, 1, 3, h - 2); });
  cell('mirror', 64, 96, (c, w, h) => { const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#dfe8ee'); g.addColorStop(0.45, '#9eb2c0'); g.addColorStop(0.55, '#c8d6de'); g.addColorStop(1, '#7c90a0'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.save(); c.translate(w * 0.3, 0); c.rotate(0.35); c.fillRect(0, 0, 8, h * 1.4); c.fillRect(14, 0, 3, h * 1.4); c.restore(); });
  cell('bucket', 128, 32, (c, w, h) => { c.fillStyle = '#f2c82a'; c.fillRect(0, 0, w, h); c.fillStyle = '#e0b018'; c.fillRect(0, 0, w, 4);
    for (let k = 0; k < 2; k++) { T(c, 'ユアミ', 32 + k * 64, h / 2 + 1, 15, '#c8202a'); } });
  const led = (txt, t) => (c, w, h) => { c.fillStyle = '#1a1210'; c.fillRect(0, 0, w, h); c.fillStyle = '#f4ecdc'; c.fillRect(0, 0, 62, h);
    T(c, txt, 31, h / 2, 17, '#1a1410', { f: JP_SERIF }); c.fillStyle = '#100808'; c.fillRect(68, 6, w - 74, h - 12); T(c, t, 68 + (w - 74) / 2, h / 2 + 1, 26, '#ff4a2a', { f: 'monospace' }); };
  cell('ledNuru', 160, 48, led('ぬる湯', '41.5℃')); cell('ledAtsu', 160, 48, led('あつ湯', '44.0℃'));
  cell('yuzu', 80, 160, (c, w, h) => { c.fillStyle = '#6a4424'; c.fillRect(0, 0, w, h); c.fillStyle = '#f4ead2'; c.fillRect(5, 5, w - 10, h - 10);
    T(c, '本日', w / 2, 20, 14, '#a8281e', { f: JP_SERIF }); VT(c, 'ゆず湯', w / 2, 32, 26, '#1a1410', { f: JP_SERIF });
    c.fillStyle = '#f2c82a'; c.beginPath(); c.arc(w / 2, h - 22, 9, 0, 7); c.fill(); c.fillStyle = '#3a7a3a'; c.fillRect(w / 2, h - 34, 6, 4); });
  const sign = (jpT, en, col) => (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = col; c.fillRect(0, 0, 8, h); c.fillRect(w - 8, 0, 8, h);
    T(c, jpT, w / 2, h * 0.4, 17, '#1a1a1a', { max: w - 24 }); T(c, en, w / 2, h * 0.78, 10, '#555', { w: 'normal' }); };
  cell('sRun', 192, 56, sign('浴場内は走らないで', 'Please walk — floors are wet', '#c8282a'));
  cell('sTowel', 192, 56, sign('タオルを湯船に入れないで', 'Keep towels out of the bath', '#1d6e5a'));
  cell('sValu', 192, 56, sign('貴重品はフロントへ', 'Valuables at the front desk', '#1d3b6e'));
  cell('clock', 96, 96, (c, w, h) => { c.fillStyle = '#ffffff'; c.beginPath(); c.arc(48, 48, 47, 0, 7); c.fill(); c.fillStyle = '#1a1a1a';
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; T(c, String(i || 12), 48 + Math.sin(a) * 36, 48 - Math.cos(a) * 36, 11, '#1a1a1a'); }
    c.strokeStyle = '#1a1a1a'; c.lineCap = 'round'; c.lineWidth = 4; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 + 18, 48 + 12); c.stroke();
    c.lineWidth = 2.5; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 - 6, 48 - 30); c.stroke(); c.strokeStyle = '#c8282a'; c.lineWidth = 1; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 + 26, 48 - 18); c.stroke(); });
  cell('dial', 96, 96, (c, w, h) => { c.fillStyle = '#f8f6ee'; c.beginPath(); c.arc(48, 48, 47, 0, 7); c.fill();
    for (let i = 0; i <= 50; i++) { const a = -Math.PI * 0.8 + i / 50 * Math.PI * 1.6; c.strokeStyle = '#222'; c.lineWidth = i % 5 ? 1 : 2; c.beginPath(); c.moveTo(48 + Math.sin(a) * 42, 48 - Math.cos(a) * 42); c.lineTo(48 + Math.sin(a) * (i % 5 ? 38 : 34), 48 - Math.cos(a) * (i % 5 ? 38 : 34)); c.stroke(); }
    for (let i = 0; i <= 5; i++) { const a = -Math.PI * 0.8 + i / 5 * Math.PI * 1.6; T(c, String(i * 30), 48 + Math.sin(a) * 26, 48 - Math.cos(a) * 26, 9, '#222'); }
    T(c, 'kg', 48, 68, 10, '#555'); T(c, 'ハカリ堂', 48, 30, 8, '#a8281e'); c.strokeStyle = '#d8262e'; c.lineWidth = 2; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 + 30, 48 - 22); c.stroke(); });
  cell('massage', 96, 64, (c, w, h) => { c.fillStyle = '#f2d43a'; c.fillRect(0, 0, w, h); T(c, 'マッサージ', w / 2, 16, 14, '#1a1a1a'); T(c, '10分 100円', w / 2, 38, 15, '#c8282a'); T(c, 'coins ¥100', w / 2, 55, 9, '#333', { w: 'normal' }); });
  cell('dryer', 96, 48, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a6ab0'; c.fillRect(0, 0, w, 18); T(c, 'ドライヤー', w / 2, 9, 12, '#fff'); T(c, '3分 20円', w / 2, 32, 14, '#1a1a1a'); });
  cell('skylight', 128, 96, (c, w, h) => { const g = c.createRadialGradient(w / 2, h / 2, 6, w / 2, h / 2, w * 0.6); g.addColorStop(0, '#fffdf4'); g.addColorStop(1, '#e8eef0'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(120,100,80,0.35)'; for (let x = 0; x <= w; x += w / 4) c.fillRect(x - 1, 0, 2, h); for (let y = 0; y <= h; y += h / 3) c.fillRect(0, y - 1, w, 2); });
  cell('puff', 64, 64, (c, w, h) => { const g = c.createRadialGradient(32, 32, 2, 32, 32, 31); g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.5, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); });
  cell('lantern', 64, 64, (c, w, h) => { c.fillStyle = '#fff2d8'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(160,110,60,0.35)'; for (let y = 2; y < h; y += 6) c.fillRect(0, y, w, 1); T(c, 'ゆ', w / 2, h / 2, 30, '#b8302a', { f: JP_SERIF }); });
  cell('towelCard', 64, 48, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); T(c, '貸タオル', w / 2, 16, 11, '#1d3b6e'); T(c, '50円', w / 2, 34, 14, '#c8282a'); });
  cell('shrine', 48, 32, (c, w, h) => { c.fillStyle = '#f4ecdc'; c.fillRect(0, 0, w, h); T(c, '御札', w / 2, h / 2, 13, '#1a1410', { f: JP_SERIF }); });
  pack(334);
  WU = (CL.white.u0 + CL.white.u1) / 2; WV = (CL.white.v0 + CL.white.v1) / 2;
  ATLAS = new THREE.CanvasTexture(AC); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
}

// water: a small tileable ripple / caustic texture that scrolls (only animated thing besides steam, fan and yuzu)
let WATER = null;
function makeWater() {
  const N = 128, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const c = cv.getContext('2d'), R = rng(909);
  c.fillStyle = '#b8c4c8'; c.fillRect(0, 0, N, N);
  for (let i = 0; i < 26; i++) { const x = R() * N, y = R() * N, r = 10 + R() * 22; for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) { c.fillStyle = `rgba(${R() < 0.5 ? '120,140,150' : '235,245,250'},0.18)`; c.beginPath(); c.arc(x + ox, y + oy, r, 0, 7); c.fill(); } }
  c.lineWidth = 1.6; c.lineCap = 'round';
  for (let i = 0; i < 34; i++) {
    const x = R() * N, y = R() * N, a = R() * 6.28, L = 10 + R() * 18, b = (R() - 0.5) * 14;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      c.strokeStyle = `rgba(255,255,255,${0.35 + R() * 0.4})`; c.beginPath(); c.moveTo(x + ox, y + oy);
      c.quadraticCurveTo(x + ox + Math.cos(a) * L / 2 - Math.sin(a) * b, y + oy + Math.sin(a) * L / 2 + Math.cos(a) * b, x + ox + Math.cos(a) * L, y + oy + Math.sin(a) * L); c.stroke();
    }
  }
  WATER = new THREE.CanvasTexture(cv); WATER.colorSpace = THREE.SRGBColorSpace; WATER.wrapS = WATER.wrapT = THREE.RepeatWrapping;
}

// ═══════════════════════════════ geometry helpers (object space: X = u, Y = up, Z = −v) ═══════════════════════════════
let O = null; // build context {room, L: lists, cols, spots, peds}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
function put(list, g, u, y, v, ry = 0, rx = 0, rz = 0) {
  _p.set(u, y, -v); _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')); _s.set(1, 1, 1);
  g.applyMatrix4(_m.compose(_p, _q, _s));
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  if (!g.attributes.color) tint(g, '#ffffff');
  O.L[list].push(g);
}
const sub = (cl, a0, a1, b0, b1) => ({ u0: cl.u0 + (cl.u1 - cl.u0) * a0, u1: cl.u0 + (cl.u1 - cl.u0) * a1, v0: cl.v0 + (cl.v1 - cl.v0) * b0, v1: cl.v0 + (cl.v1 - cl.v0) * b1 });
function mapUV(g, cl, from = 0, to = -1, flip = false) {
  const uv = g.attributes.uv, n = to < 0 ? uv.count : to;
  for (let k = from; k < n; k++) {
    if (cl) { const x = flip ? 1 - uv.getX(k) : uv.getX(k); uv.setXY(k, cl.u0 + x * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); }
    else uv.setXY(k, WU, WV);
  }
}
/** Box: centre (u, v) on plan, bottom y0; w along u, d along v; faces {px,nx,py,ny,pz (faces the door),nz,all: cell | [cell, colour]}. */
function box(list, u, y0, v, w, h, d, col, f = null, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col);
  const ca = g.attributes.color;
  for (let fi = 0; fi < 6; fi++) {
    const sp = f ? (f[KEYS[fi]] !== undefined ? f[KEYS[fi]] : f.all) : undefined;
    let cl = null, cc = null;
    if (Array.isArray(sp)) { cl = sp[0]; cc = sp[1]; } else if (sp) cl = sp;
    mapUV(g, cl, fi * 4, fi * 4 + 4);
    if (cc) { _c.set(cc); for (let k = fi * 4; k < fi * 4 + 4; k++) ca.setXYZ(k, _c.r, _c.g, _c.b); }
  }
  put(list, g, u, y0 + h / 2, v, ry);
}
/** Box from local extents. */
function boxE(list, ua, ub, ya, yb, va, vb, col, f = null) { box(list, (ua + ub) / 2, ya, (va + vb) / 2, Math.abs(ub - ua), yb - ya, Math.abs(vb - va), col, f); }
function cyl(list, u, y0, v, rt, rb, h, seg, col, cl = null, ry = 0, rx = 0, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open); tint(g, col); mapUV(g, cl);
  if (rx) put(list, g, u, y0, v, ry, rx); else put(list, g, u, y0 + h / 2, v, ry);
}
function sph(list, u, y, v, r, col, sx = 1, sy = 1, sz = 1, det = 1) {
  const g = new THREE.IcosahedronGeometry(r, det); g.scale(sx, sy, sz); tint(g, col); mapUV(g, null); put(list, g, u, y, v);
}
/** Plane centred at (u, y, v), facing the door by default (ry = π/2 faces +u, −π/2 faces −u, π faces the back). */
function quad(list, u, y, v, w, h, cl, col = '#ffffff', ry = 0, rx = 0, flip = false) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col); mapUV(g, cl, 0, -1, flip); put(list, g, u, y, v, ry, rx);
}
function disc(list, u, y, v, r, seg, cl, col = '#ffffff', ry = 0, rx = 0) {
  const g = new THREE.CircleGeometry(r, seg); tint(g, col); mapUV(g, cl); put(list, g, u, y, v, ry, rx);
}
/** A W × H plane tiled with a cell that covers tw × th metres (partial tiles at the far edges). */
function tiles(list, u, y, v, W, H, cl, tw, th, col = '#ffffff', ry = 0, rx = 0) {
  const parts = [];
  for (let x = 0; x < W - 1e-3; x += tw) for (let yy = 0; yy < H - 1e-3; yy += th) {
    const w = Math.min(tw, W - x), h = Math.min(th, H - yy);
    const g = new THREE.PlaneGeometry(w, h); tint(g, col); mapUV(g, sub(cl, 0, w / tw, 0, h / th));
    g.translate(-W / 2 + x + w / 2, -H / 2 + yy + h / 2, 0); parts.push(g);
  }
  const g = mergeGeos(parts); put(list, g, u, y, v, ry, rx);
}
// world-space helpers
const _w = {};
function ubox(ua, ub, va, vb, h) {
  const a = rooms.toWorld(O.room, ua, va, {}), b = rooms.toWorld(O.room, ub, vb, {});
  O.cols.push(addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h, 'furniture'));
}
function ucirc(u, v, r, h) { const p = rooms.toWorld(O.room, u, v, _w); O.cols.push(addCircle(p.x, p.z, r, h, 'furniture')); }
/** World yaw for a facing direction given in room-local (du, dv). */
function yawOf(du, dv) {
  const o = rooms.toWorld(O.room, 0, 0, {}), a = rooms.toWorld(O.room, du, dv, {});
  return Math.atan2(a.x - o.x, a.z - o.z);
}
function person(u, v, du, dv, opts, coll = false) {
  const p = rooms.toWorld(O.room, u, v, {});
  let h = null;
  try { h = peds.spawnStatic?.(p.x, p.z, yawOf(du, dv), { y: O.room.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { O.peds.push(h); if (coll) O.cols.push(addCircle(p.x, p.z, 0.24, 1.7, 'static-ped')); }
  return h;
}

// ═══════════════════════════════ the room ═══════════════════════════════
const ANIM = { fan: null, yuzu: null, steam: null, puffs: [], fanM: null, yuzuM: null, t: 0, M: new THREE.Matrix4(), hubU: 0, hubV: 0, hubY: 0 };

function build(room) {
  const b = rooms.bounds(room);
  const u0 = b.u0, u1 = b.u1, V0 = Math.max(b.v0, rooms.DOOR.glassV + 0.1), V1 = b.v1, H = room.h, W = u1 - u0, D = V1 - V0;
  if (W < 5.6 || D < 8.5 || H < 2.7) { console.warn('[sento] room too small for the bath plan', W, D, H); return false; }
  const cl = CL;
  const vA = V0 + Math.min(3.2, Math.max(2.4, D * 0.24));       // entrance | changing room (noren opening)
  const vB = vA + Math.min(3.2, Math.max(2.6, D * 0.25));       // changing room | bath hall (glass partition)
  const poolD = Math.min(2.2, Math.max(1.6, D * 0.17));
  const vBack = V1 - 0.13;                                      // face of the tiled back wall (covers the shell's staff door)
  const vP = vBack - poolD;                                     // front edge of the pools
  const OA = Math.min(1.9, W / 2 - 1.5), OB = 0.72;             // half openings of the two partitions
  const vS = V0 + Math.min(1.35, (vA - V0) * 0.5);              // genkan step
  const WOOD = '#8a5a34', DARK = '#4a2e1a', LIGHTW = '#c8a070';
  const CU = (u0 + u1) / 2, pT = 0.12;
  O.vA = vA; O.vB = vB; O.vP = vP;

  // ── floors ──
  tiles('main', CU, 0.012, (V0 - 0.02 + vS) / 2, W, vS - V0 + 0.02, cl.stone, 0.9, 0.9, '#ffffff', 0, -Math.PI / 2);
  boxE('main', u0, u1, 0, 0.035, vS - 0.07, vS, DARK);                                     // step edge beam
  tiles('main', CU, 0.02, (vS + vA) / 2, W, vA - vS, cl.planks, 2.0, 1.0, '#ffffff', 0, -Math.PI / 2);
  tiles('main', CU, 0.018, (vA + vB) / 2, W, vB - vA, cl.rattan, 1.6, 0.8, '#ffffff', 0, -Math.PI / 2);
  // ── wall cladding of the dry zones (wood wainscot + plaster over the shell's blue mosaic) ──
  for (const s of [-1, 1]) {
    const uw = s < 0 ? u0 + 0.006 : u1 - 0.006, ry = s < 0 ? Math.PI / 2 : -Math.PI / 2, L = vB - (V0 - 0.15);
    tiles('main', uw, H / 2, (V0 - 0.15 + vB) / 2, L, H, cl.plaster, 1.2, 1.2, '#ffffff', ry);
    tiles('main', uw - s * 0.004, 0.5, (V0 - 0.15 + vB) / 2, L, 1.0, cl.wainscot, 1.0, 1.0, '#ffffff', ry);
  }
  // bath hall: white tile wainscot on three walls, the mural above the back one
  for (const s of [-1, 1]) {
    const uw = s < 0 ? u0 + 0.006 : u1 - 0.006, ry = s < 0 ? Math.PI / 2 : -Math.PI / 2;
    tiles('main', uw, 0.65, (vB + vBack) / 2, vBack - vB, 1.3, cl.tile, 0.6, 0.6, '#ffffff', ry);
    boxE('main', s < 0 ? u0 : u1 - 0.03, s < 0 ? u0 + 0.03 : u1, 1.3, 1.34, vB, vBack, '#3a6a9a');   // blue cap tile
  }
  tiles('main', CU, 0.575, vBack, W, 1.15, cl.tile, 0.6, 0.6);
  boxE('main', u0, u1, 1.15, 1.19, vBack - 0.03, vBack, '#3a6a9a');
  quad('main', CU, 1.19 + (H - 0.02 - 1.19) / 2, vBack - 0.004, W, H - 0.02 - 1.19, cl.mural);

  // ═══ ENTRANCE ═══
  // shoe lockers along the left wall: two units with wooden key tags, plinth and cornice
  const lv0 = V0 + 0.12, lv1 = vA - 0.12, lL = (lv1 - lv0) / 2;
  for (let k = 0; k < 2; k++) {
    const vc = lv0 + lL * (k + 0.5);
    box('main', u0 + 0.21, 0.08, vc, 0.42, 1.72, lL - 0.02, '#ffffff', { px: k ? cl.lockerB : cl.lockerA, all: [null, '#5a3a22'] });
    box('main', u0 + 0.21, 0, vc, 0.4, 0.08, lL - 0.02, '#2a1a10');
    box('main', u0 + 0.23, 1.8, vc, 0.46, 0.05, lL + 0.01, DARK);
  }
  ubox(u0, u0 + 0.46, lv0, lv1, 1.85);
  if (HI) { // on the lockers: a lost-and-found box and a folded umbrella bag roll
    box('main', u0 + 0.22, 1.85, lv0 + 0.4, 0.3, 0.2, 0.36, '#c8b48a', { pz: [null, '#b8a47a'] });
    cyl('main', u0 + 0.2, 1.85, lv0 + 1.1, 0.06, 0.06, 0.28, 8, '#e8e2d4');
  }
  // umbrella stand with key locks by the lockers
  const usu = u0 + 0.78, usv = V0 + 0.32;
  box('main', usu, 0, usv, 0.5, 0.55, 0.24, '#7a7e82', { py: [null, '#4a4e52'] });
  if (HI) for (let i = 0; i < 4; i++) { box('main', usu - 0.18 + i * 0.12, 0.42, usv - 0.125, 0.05, 0.05, 0.01, i % 2 ? '#c8a050' : '#d8d8d0'); }
  cyl('main', usu - 0.12, 0.2, usv, 0.025, 0.02, 0.85, 6, '#1d3b6e'); cyl('main', usu + 0.1, 0.2, usv, 0.02, 0.02, 0.8, 6, '#a8281e');
  ubox(usu - 0.26, usu + 0.26, usv - 0.13, usv + 0.13, 0.6);
  // milk fridge against the right wall (faces −u): carcass, glowing back, shelves of bottles, glass door
  const fu = u1 - 0.33, fv = V0 + 0.15 + 0.38, fW = 0.72, fDp = 0.62, fH = 1.86;
  boxE('main', u1 - fDp, u1, 0, 0.12, fv - fW / 2, fv + fW / 2, '#2a2c2e');
  boxE('main', u1 - fDp, u1, fH - 0.02, fH, fv - fW / 2, fv + fW / 2, '#e8ecee');
  boxE('main', u1 - fDp, u1, 0.12, fH - 0.02, fv - fW / 2, fv - fW / 2 + 0.04, '#e8ecee');
  boxE('main', u1 - fDp, u1, 0.12, fH - 0.02, fv + fW / 2 - 0.04, fv + fW / 2, '#e8ecee');
  quad('glow', u1 - 0.03, 0.12 + (fH - 0.38) / 2, fv, fW - 0.08, fH - 0.38, cl.fridgeBack, '#ffffff', -Math.PI / 2);
  quad('glow', u1 - fDp - 0.004, fH - 0.13, fv, fW, 0.22, cl.fridgeHead, '#ffffff', -Math.PI / 2);
  const shelves = [0.34, 0.68, 1.02, 1.36];
  const MILK = [['#f8f8f2', '#2a5fb0'], ['#c8925a', '#7a4a20'], ['#f4b8a0', '#e05a3a']];
  for (let si = 0; si < shelves.length; si++) {
    const y = shelves[si];
    boxE('main', u1 - fDp + 0.04, u1 - 0.04, y - 0.015, y, fv - fW / 2 + 0.04, fv + fW / 2 - 0.04, '#c8ccd0');
    quad('glow', u1 - fDp + 0.035, y - 0.03, fv, fW - 0.1, 0.03, cl.fridgeTag, '#ffffff', -Math.PI / 2);
    if (!HI && si % 2) continue;
    for (let r = 0; r < 2; r++) for (let k = 0; k < 5; k++) {
      const [bc, cc] = MILK[(k + si) % 3];
      const bu = u1 - fDp + 0.12 + r * 0.16, bv = fv - fW / 2 + 0.1 + k * 0.13;
      cyl('glow', bu, y, bv, 0.03, 0.034, 0.15, 8, bc);
      cyl('glow', bu, y + 0.15, bv, 0.032, 0.032, 0.012, 8, cc);
    }
  }
  quad('glass', u1 - fDp - 0.01, 0.12 + (fH - 0.38) / 2, fv, fW - 0.06, fH - 0.36, null, '#ffffff', -Math.PI / 2);
  boxE('main', u1 - fDp - 0.04, u1 - fDp, 0.7, 1.2, fv - fW / 2 + 0.04, fv - fW / 2 + 0.07, '#b8bcc0');  // handle
  ubox(u1 - fDp - 0.04, u1, fv - fW / 2, fv + fW / 2, fH);
  // potted plant between fridge and desk
  const pu = u1 - 0.32, pv = fv + fW / 2 + 0.35;
  cyl('main', pu, 0, pv, 0.17, 0.13, 0.32, 10, '#8a4a2a');
  if (HI) for (let i = 0; i < 7; i++) { const a = i * 0.9; sph('main', pu + Math.cos(a) * 0.12, 0.55 + (i % 3) * 0.12, pv + Math.sin(a) * 0.12, 0.13, i % 2 ? '#3a7a3a' : '#2a6230', 1, 1.4, 1, 0); }
  ucirc(pu, pv, 0.2, 0.9);
  // the attendant's raised desk (bandai) on the right, in front of the partition
  const du0 = OA + 0.12, dv0 = vA - 1.2, dTop = 1.1;
  box('main', (du0 + u1) / 2, 0, dv0 + 0.06, u1 - du0, dTop, 0.12, WOOD);
  tiles('main', (du0 + u1) / 2, dTop / 2, dv0 - 0.003, u1 - du0, dTop, cl.wainscot, 1.0, 1.0);
  boxE('main', du0, du0 + 0.08, 0, dTop, dv0, vA - 0.06, WOOD, { nx: cl.wainscot });
  boxE('main', du0 - 0.05, u1, dTop, dTop + 0.045, dv0 - 0.06, dv0 + 0.36, '#6a4022');
  boxE('main', du0 + 0.08, u1, 0, 0.3, dv0 + 0.12, vA - 0.06, '#5a3a22');                     // raised platform
  const seatU = Math.min(u1 - 0.55, du0 + 1.05), seatV = vA - 0.42;
  cyl('main', seatU, 0.3, seatV, 0.17, 0.17, 0.5, 10, '#3a2a1e'); cyl('main', seatU, 0.8, seatV, 0.2, 0.2, 0.06, 12, '#8a2a22');
  ubox(du0 - 0.05, u1, dv0 - 0.06, vA - 0.06, dTop + 0.05);
  const dy = dTop + 0.045;
  box('main', du0 + 0.55, dy, dv0 + 0.16, 0.28, 0.08, 0.2, '#1f4a3a');                      // cash box
  cyl('main', du0 + 0.85, dy, dv0 + 0.1, 0.035, 0.045, 0.05, 10, '#c8a040'); sph('main', du0 + 0.85, dy + 0.065, dv0 + 0.1, 0.012, '#e8c860', 1, 1, 1, 0);
  for (let i = 0; i < 4; i++) box('main', du0 + 1.25, dy + i * 0.045, dv0 + 0.18, 0.3, 0.044, 0.22, i % 2 ? '#f4f4ee' : '#e8e8e2');   // rental towels
  quad('main', du0 + 1.0, dy + 0.06, dv0 - 0.02, 0.11, 0.08, cl.towelCard, '#ffffff', 0, -0.25);
  if (HI) {
    sph('main', du0 + 0.2, dy + 0.08, dv0 + 0.12, 0.07, '#f8f6f0', 1, 1.1, 0.9);                 // beckoning cat
    sph('main', du0 + 0.2, dy + 0.19, dv0 + 0.12, 0.055, '#f8f6f0'); box('main', du0 + 0.2, dy + 0.12, dv0 + 0.065, 0.08, 0.015, 0.01, '#c8282a');
    box('main', du0 + 0.255, dy + 0.18, dv0 + 0.12, 0.025, 0.08, 0.025, '#f8f6f0');
    for (let i = 0; i < 6; i++) box('main', du0 + 1.6 + (i % 3) * 0.07, dy, dv0 + 0.12 + (i >> 1 & 1) * 0.08, 0.06, 0.03, 0.06, ['#f2c82a', '#e8a0b8', '#a8d8f0'][i % 3]); // soap packets
    box('main', u1 - 0.3, dy, dv0 + 0.22, 0.24, 0.13, 0.12, '#4a4a48', { pz: [null, '#3a3a38'] });  // transistor radio
    cyl('main', u1 - 0.38, dy + 0.13, dv0 + 0.22, 0.004, 0.004, 0.3, 4, '#c8c8c8');
  }
  // price board and kamidana shelf on the partition above the attendant
  const pbu = (du0 + u1) / 2 + 0.05;
  box('main', pbu, 1.66, vA - pT / 2 - 0.02, 1.0, 0.62, 0.04, '#5a3a20');
  quad('main', pbu, 1.97, vA - pT / 2 - 0.042, 0.96, 0.58, cl.price);
  if (H > 2.9) {
    const ky = Math.min(2.5, H - 0.55);
    boxE('main', pbu - 0.45, pbu + 0.45, ky, ky + 0.035, vA - 0.36, vA - 0.06, '#d8c098');
    for (const s of [-1, 1]) boxE('main', pbu + s * 0.36 - 0.02, pbu + s * 0.36 + 0.02, ky - 0.18, ky, vA - 0.1, vA - 0.06, '#b89870');
    box('main', pbu, ky + 0.035, vA - 0.2, 0.32, 0.22, 0.16, '#e8d8b4'); box('main', pbu, ky + 0.255, vA - 0.2, 0.4, 0.04, 0.24, '#5a4a3a');
    quad('main', pbu, ky + 0.13, vA - 0.281, 0.12, 0.08, cl.shrine);
    for (const s of [-1, 1]) { cyl('main', pbu + s * 0.3, ky + 0.035, vA - 0.2, 0.025, 0.02, 0.08, 6, '#f4f4ee'); if (HI) sph('main', pbu + s * 0.3, ky + 0.17, vA - 0.2, 0.06, '#2a5a2a', 1, 1.6, 1, 0); }
    cyl('main', pbu, ky + 0.33, vA - 0.38, 0.018, 0.018, 0.9, 6, '#d8c890', null, Math.PI / 2, Math.PI / 2);
    if (HI) for (let i = 0; i < 4; i++) box('main', pbu - 0.3 + i * 0.2, ky + 0.22, vA - 0.38, 0.05, 0.1, 0.005, '#ffffff');
  }
  // pendant paper lamp over the entrance
  const lampV = (V0 + vA) / 2 + 0.2;
  cyl('main', 0, H - 0.6, lampV, 0.006, 0.006, 0.6, 4, '#2a2a2a');
  sph('glow', 0, H - 0.78, lampV, 0.2, '#ffffff', 1, 1.15, 1, 2);
  if (O.L.glow.length) mapUV(O.L.glow[O.L.glow.length - 1], cl.lantern);
  // ── partition A with the wide opening and the half noren ──
  const hdr = Math.min(2.6, H - 0.35);
  boxE('main', u0, -OA, 0, H, vA - pT / 2, vA + pT / 2, '#ffffff', { pz: cl.plaster, nz: cl.plaster, all: [null, '#e8e0cc'] });
  boxE('main', OA, u1, 0, H, vA - pT / 2, vA + pT / 2, '#ffffff', { pz: cl.plaster, nz: cl.plaster, all: [null, '#e8e0cc'] });
  for (const [a, c] of [[u0, -OA], [OA, u1]]) {
    tiles('main', (a + c) / 2, 0.5, vA - pT / 2 - 0.004, c - a, 1.0, cl.wainscot, 1.0, 1.0);
    tiles('main', (a + c) / 2, 0.5, vA + pT / 2 + 0.004, c - a, 1.0, cl.wainscot, 1.0, 1.0, '#ffffff', Math.PI);
  }
  boxE('main', -OA, OA, hdr, H, vA - pT / 2 - 0.02, vA + pT / 2 + 0.02, '#ffffff', { pz: cl.plaster, nz: cl.plaster, all: [null, '#e8e0cc'] });
  boxE('main', -OA - 0.02, OA + 0.02, hdr - 0.1, hdr, vA - pT / 2 - 0.03, vA + pT / 2 + 0.03, DARK);
  for (const s of [-1, 1]) boxE('main', s * OA - 0.07, s * OA + 0.07, 0, hdr, vA - pT / 2 - 0.03, vA + pT / 2 + 0.03, DARK);
  ubox(u0, -OA + 0.07, vA - pT / 2 - 0.03, vA + pT / 2 + 0.03, H); ubox(OA - 0.07, u1, vA - pT / 2 - 0.03, vA + pT / 2 + 0.03, H);
  const nw = (2 * OA - 0.24) / 5, nH = 0.42, ny = hdr - 0.12 - nH / 2;
  cyl('main', 0, hdr - 0.11, vA - pT / 2 - 0.06, 0.018, 0.018, 2 * OA - 0.1, 8, '#6a4a2a', null, Math.PI / 2, Math.PI / 2);
  for (let i = 0; i < 5; i++) {
    const nu = -OA + 0.12 + nw * (i + 0.5), sl = sub(cl.noren, i / 5, (i + 1) / 5, 0, 1);
    quad('main', nu, ny, vA - pT / 2 - 0.065, nw - 0.025, nH, sl);
    quad('main', nu, ny, vA - pT / 2 - 0.07, nw - 0.025, nH, sl, '#c8c8d0', Math.PI, 0, true);
  }
  // notices on the entrance face of the left partition: opening hours, a cork board of local flyers, a pink phone
  const lpu = (u0 + 0.46 + (-OA)) / 2;
  quad('main', lpu - 0.42, 1.55, vA - pT / 2 - 0.006, 0.36, 0.45, cl.hours);
  quad('main', lpu + 0.32, 1.5, vA - pT / 2 - 0.006, 0.66, 0.5, cl.flyers);
  if (HI) {
    boxE('main', lpu + 0.05, lpu + 0.55, 0.92, 0.95, vA - pT / 2 - 0.26, vA - pT / 2, '#6a4022');
    box('main', lpu + 0.3, 0.95, vA - pT / 2 - 0.13, 0.22, 0.14, 0.2, '#e86a9a');
    box('main', lpu + 0.3, 1.09, vA - pT / 2 - 0.13, 0.22, 0.04, 0.06, '#d85a8a');
  }

  // ═══ CHANGING ROOM ═══
  // wicker baskets in cubbies along the left wall
  const sv0 = vA + 0.32, sv1 = vB - 0.6, nC = Math.max(3, Math.floor((sv1 - sv0) / 0.42)), pc = (sv1 - sv0) / nC, sD = 0.45, sTop = 1.75;
  const boards = [0.06, 0.5, 0.94, 1.38];
  for (const y of boards) boxE('main', u0, u0 + sD, y - 0.025, y, sv0, sv1, LIGHTW);
  boxE('main', u0, u0 + sD, sTop - 0.03, sTop, sv0 - 0.02, sv1 + 0.02, WOOD);
  for (let k = 0; k <= nC; k++) boxE('main', u0, u0 + sD, 0, sTop - 0.03, sv0 + k * pc - 0.012, sv0 + k * pc + 0.012, WOOD);
  const RB = rng(31);
  for (let r = 0; r < 3; r++) for (let k = 0; k < nC; k++) {
    if (RB() < 0.12) continue;
    const full = RB() < 0.35, vc = sv0 + (k + 0.5) * pc;
    box('main', u0 + sD / 2 + 0.02, boards[r], vc, sD - 0.1, 0.24, pc - 0.07, '#ffffff', { px: cl.wicker, nx: cl.wicker, pz: cl.wicker, nz: cl.wicker, py: full ? cl.basketFull : cl.basketIn, ny: [null, '#6a4420'] });
  }
  if (HI) for (let k = 0; k < nC; k++) { const vc = sv0 + (k + 0.5) * pc; for (let i = 0; i < 3; i++) box('main', u0 + 0.24, boards[3] + i * 0.05, vc, 0.3, 0.048, pc - 0.12, ['#f4f4ee', '#9ac8e8', '#f4f4ee'][(i + k) % 3]); }
  ubox(u0, u0 + sD + 0.02, sv0 - 0.02, sv1 + 0.02, sTop);
  // bench
  const bu = u0 + 1.5, bv0 = vA + 0.7, bv1 = Math.max(bv0 + 1.0, vB - 0.9);
  boxE('main', bu - 0.19, bu + 0.19, 0.38, 0.43, bv0, bv1, LIGHTW);
  for (const vv of [bv0 + 0.12, bv1 - 0.12]) boxE('main', bu - 0.16, bu + 0.16, 0, 0.38, vv - 0.03, vv + 0.03, DARK);
  boxE('main', bu - 0.03, bu + 0.03, 0.12, 0.16, bv0 + 0.12, bv1 - 0.12, DARK);
  ubox(bu - 0.2, bu + 0.2, bv0, bv1, 0.45);
  if (HI) box('main', bu, 0.43, bv1 - 0.3, 0.3, 0.04, 0.24, '#f4f4ee');            // a folded towel left on the bench
  // standing fan in the corner by the glass, aimed at the bench
  const fnu = u0 + 0.38, fnv = vB - 0.32, fnY = 1.1;
  cyl('main', fnu, 0, fnv, 0.17, 0.18, 0.04, 14, '#5a8ab0'); cyl('main', fnu, 0.04, fnv, 0.018, 0.018, fnY - 0.12, 6, '#d8dcdc');
  box('main', fnu, fnY - 0.1, fnv, 0.11, 0.14, 0.16, '#5a8ab0', null, 0.7);
  { const fr = 0.2, ry = 0.7, cu = fnu + Math.sin(ry) * 0.12, cv = fnv - Math.cos(ry) * 0.12;
    const tg = new THREE.TorusGeometry(fr, 0.008, 4, 20); tint(tg, '#e0e4e4'); mapUV(tg, null); put('main', tg, cu, fnY, cv, ry);
    const tg2 = new THREE.TorusGeometry(fr * 0.55, 0.005, 4, 14); tint(tg2, '#e0e4e4'); mapUV(tg2, null); put('main', tg2, cu, fnY, cv, ry);
    for (let i = 0; i < 3; i++) { const g = new THREE.BoxGeometry(0.07, 0.16, 0.006); g.translate(0, 0.09, 0); g.rotateZ(i * Math.PI * 2 / 3); tint(g, '#a8d4ec'); mapUV(g, null); put('main', g, cu - Math.sin(ry) * 0.015, fnY, cv + Math.cos(ry) * 0.015, ry); }
  }
  ucirc(fnu, fnv, 0.22, 1.25);
  // right wall: vanity with coin dryers, massage chair, the big dial scale; clock above
  const vv0 = vA + 0.3, vv1 = Math.min(vv0 + 1.3, vB - 1.6), vcU = u1 - 0.25;
  boxE('main', u1 - 0.5, u1, 0, 0.72, vv0, vv1, '#e8e2d4', { nx: [null, '#d8d0c0'] });
  boxE('main', u1 - 0.53, u1, 0.72, 0.76, vv0 - 0.02, vv1 + 0.02, '#f4f0e8');
  box('main', u1 - 0.012, 1.0, (vv0 + vv1) / 2, 0.02, 0.86, vv1 - vv0 - 0.08, '#8a8e92');
  quad('glow', u1 - 0.024, 1.43, (vv0 + vv1) / 2, vv1 - vv0 - 0.16, 0.78, cl.mirror, '#ffffff', -Math.PI / 2);
  for (const s of [-1, 1]) {
    const dv = (vv0 + vv1) / 2 + s * ((vv1 - vv0) / 2 - 0.12);
    box('main', u1 - 0.06, 1.15, dv, 0.08, 0.12, 0.1, '#e8e8e4');
    box('main', u1 - 0.12, 1.02, dv, 0.1, 0.16, 0.07, '#3a3a3c'); cyl('main', u1 - 0.2, 1.14, dv, 0.035, 0.03, 0.12, 8, '#3a3a3c', null, Math.PI / 2, Math.PI / 2);
  }
  quad('main', u1 - 0.01, 1.98, (vv0 + vv1) / 2, 0.3, 0.15, cl.dryer, '#ffffff', -Math.PI / 2);
  if (HI) {
    cyl('main', u1 - 0.3, 0.76, vv0 + 0.25, 0.04, 0.04, 0.12, 8, '#a8d8d0'); cyl('main', u1 - 0.32, 0.76, vv0 + 0.45, 0.035, 0.035, 0.14, 8, '#f4e8d0');
    box('main', u1 - 0.3, 0.76, vv1 - 0.3, 0.12, 0.07, 0.22, '#f4f4ee');
  }
  cyl('main', u1 - 0.75, 0, (vv0 + vv1) / 2, 0.03, 0.12, 0.42, 8, '#c8ccd0'); cyl('main', u1 - 0.75, 0.42, (vv0 + vv1) / 2, 0.17, 0.17, 0.05, 12, '#8a2a22');
  ubox(u1 - 0.53, u1, vv0, vv1, 0.8);
  const mcv = vv1 + 0.45, mcU = u1 - 0.42;
  box('main', mcU, 0, mcv, 0.6, 0.42, 0.62, '#6a1c1c');
  box('main', mcU + 0.24, 0.42, mcv, 0.16, 0.78, 0.62, '#7a2222');
  box('main', mcU + 0.22, 1.2, mcv, 0.2, 0.18, 0.5, '#7a2222');
  for (const s of [-1, 1]) box('main', mcU - 0.02, 0.42, mcv + s * 0.33, 0.55, 0.2, 0.1, '#3a3a3c', s > 0 ? { nz: cl.massage } : { pz: cl.massage });
  box('main', mcU - 0.4, 0, mcv, 0.25, 0.25, 0.45, '#5a1818');
  ubox(mcU - 0.55, u1, mcv - 0.4, mcv + 0.4, 1.15);
  const scU = u1 - 0.34, scV = Math.min(vB - 0.45, mcv + 0.85);
  box('main', scU, 0, scV, 0.4, 0.08, 0.34, '#c8ccd0', { py: [null, '#4a4e52'] });
  box('main', scU + 0.14, 0.08, scV, 0.08, 1.12, 0.1, '#e8e4dc');
  cyl('main', scU + 0.14, 1.26, scV, 0.22, 0.22, 0.09, 20, '#e8e4dc', null, -Math.PI / 2, Math.PI / 2);
  disc('main', scU + 0.14 - 0.046, 1.26, scV, 0.2, 20, cl.dial, '#ffffff', -Math.PI / 2);
  ubox(scU - 0.21, scU + 0.21, scV - 0.18, scV + 0.18, 1.45);
  if (H > 2.7) { const cy = Math.min(2.45, H - 0.45); cyl('main', u1 - 0.03, cy, mcv, 0.19, 0.19, 0.05, 20, '#5a3a22', null, -Math.PI / 2, Math.PI / 2); disc('main', u1 - 0.056, cy, mcv, 0.17, 20, cl.clock, '#ffffff', -Math.PI / 2); }
  quad('main', u0 + 0.01, 2.2, (sv0 + sv1) / 2, 0.3, 0.42, cl.calendar, '#ffffff', Math.PI / 2);
  // notices on the changing-room side of partition A
  quad('main', u0 + 0.9 + 0.3, 1.55, vA + pT / 2 + 0.006, 0.48, 0.64, cl.manners, '#ffffff', Math.PI);
  quad('main', (OA + u1) / 2, 1.6, vA + pT / 2 + 0.006, 0.6, 0.175, cl.sValu, '#ffffff', Math.PI);
  // ceiling: two fluorescent fixtures; the turning fan is its own small mesh
  for (const s of [-1, 1]) { boxE('main', s * 1.7 - 0.6, s * 1.7 + 0.6, H - 0.07, H, (vA + vB) / 2 - 0.12, (vA + vB) / 2 + 0.12, '#e8e8e4'); boxE('glow', s * 1.7 - 0.55, s * 1.7 + 0.55, H - 0.075, H - 0.07, (vA + vB) / 2 - 0.08, (vA + vB) / 2 + 0.08, '#ffffff'); }
  boxE('glow', -0.5, 0.5, H - 0.08, H - 0.05, lampV - 1.6, lampV - 1.5, '#fff6e0');

  // ═══ GLASS PARTITION (sliding doors, two pushed open) ═══
  const gT = 0.08;
  for (const [a, c] of [[u0, -OB], [OB, u1]]) {
    boxE('main', a, c, 0, 0.9, vB - gT / 2, vB + gT / 2, WOOD);
    tiles('main', (a + c) / 2, 0.45, vB - gT / 2 - 0.003, c - a, 0.9, cl.wainscot, 1.0, 1.0);
    tiles('main', (a + c) / 2, 0.45, vB + gT / 2 + 0.003, c - a, 0.9, cl.wainscot, 1.0, 1.0, '#ffffff', Math.PI);
    boxE('main', a, c, 0.9, 0.95, vB - gT / 2 - 0.01, vB + gT / 2 + 0.01, DARK);
    const n = Math.max(1, Math.round((c - a) / 0.9));
    for (let k = 1; k < n; k++) { const uu = a + (c - a) * k / n; boxE('main', uu - 0.025, uu + 0.025, 0.95, 2.05, vB - gT / 2, vB + gT / 2, DARK); }
    quad('glass', (a + c) / 2, 1.5, vB, c - a, 1.1, null);
    quad('glass', (a + c) / 2, 1.5, vB, c - a, 1.1, null, '#ffffff', Math.PI);
    ubox(a, c, vB - gT / 2 - 0.02, vB + gT / 2 + 0.02, H);
  }
  boxE('main', u0, u1, 2.05, 2.12, vB - gT / 2 - 0.01, vB + gT / 2 + 0.01, DARK);
  boxE('main', u0, u1, H - 0.06, H, vB - gT / 2, vB + gT / 2, DARK);
  for (const uu of [-OB, OB]) boxE('main', uu - 0.04, uu + 0.04, 0, H, vB - gT / 2 - 0.01, vB + gT / 2 + 0.01, DARK);
  boxE('main', -OB, OB, 0, 0.008, vB - 0.03, vB + 0.03, '#9a9ea2');
  if (H - 2.18 > 0.2) { quad('glass', CU, (2.12 + H - 0.06) / 2, vB, W, H - 0.06 - 2.12, null); quad('glass', CU, (2.12 + H - 0.06) / 2, vB, W, H - 0.06 - 2.12, null, '#ffffff', Math.PI); }

  // ═══ BATH HALL ═══
  // washing stations on both side walls
  const rv0 = vB + 0.45, rv1 = vP - 0.35, nS = Math.max(2, Math.floor((rv1 - rv0) / 0.82)), pS = (rv1 - rv0) / nS, lD = 0.3, lH = 0.5;
  const RS = rng(53);
  for (const s of [-1, 1]) {
    const uw = s < 0 ? u0 : u1, inw = -s, ry = s < 0 ? Math.PI / 2 : -Math.PI / 2;
    boxE('main', Math.min(uw, uw + inw * lD), Math.max(uw, uw + inw * lD), 0, lH, rv0, rv1, '#ffffff', { all: [cl.tile, '#ffffff'] });
    boxE('main', Math.min(uw, uw + inw * (lD + 0.02)), Math.max(uw, uw + inw * (lD + 0.02)), lH, lH + 0.03, rv0 - 0.02, rv1 + 0.02, '#8a8e90');
    quad('main', uw + inw * (lD + 0.1), 0.006, (rv0 + rv1) / 2, rv1 - rv0, 0.12, cl.grate, '#ffffff', ry, -Math.PI / 2);
    ubox(Math.min(uw, uw + inw * lD), Math.max(uw, uw + inw * lD), rv0, rv1, lH + 0.03);
    for (let k = 0; k < nS; k++) {
      const vc = rv0 + pS * (k + 0.5), w0 = uw + inw * 0.008;
      quad('glow', w0 + inw * 0.012, 1.3, vc, 0.48, 0.6, cl.mirror, '#ffffff', ry);
      box('main', w0 + inw * 0.005, 0.98, vc, 0.012, 0.64, 0.52, '#8a8e92', null);
      for (const [dv, col] of [[-0.11, '#d8262e'], [0.11, '#2a5fb0']]) {
        cyl('main', uw + inw * 0.05, 0.78, vc + dv, 0.022, 0.022, 0.08, 8, '#c8ccd0', null, ry, Math.PI / 2);
        cyl('main', uw + inw * 0.1, 0.78, vc + dv, 0.028, 0.028, 0.025, 10, col, null, ry, Math.PI / 2);
      }
      cyl('main', uw + inw * 0.09, 0.69, vc, 0.014, 0.014, 0.12, 6, '#c8ccd0', null, ry, Math.PI / 2);
      cyl('main', uw + inw * 0.04, 0.85, vc + 0.24, 0.012, 0.012, 0.85, 6, '#c8ccd0');
      cyl('main', uw + inw * 0.07, 1.55, vc + 0.24, 0.04, 0.03, 0.06, 10, '#d8dcdc', null, ry, Math.PI / 2.6);
      if (HI) {
        for (let i = 0; i < 3; i++) cyl('main', uw + inw * 0.12, lH + 0.03, vc - 0.16 + i * 0.075, 0.03, 0.03, 0.17, 8, ['#f4f4ee', '#f0b8c8', '#b8e0b0'][i]);
        cyl('main', uw + inw * 0.12, lH + 0.2, vc - 0.16, 0.008, 0.008, 0.04, 4, '#2a2a2a');
      }
      // low stool and bucket
      const su = uw + inw * 0.68;
      box('main', su, 0.2, vc, 0.3, 0.035, 0.24, '#f2e6b8', null, RS() * 0.3 - 0.15);
      for (const dv of [-0.1, 0.1]) box('main', su, 0, vc + dv, 0.27, 0.2, 0.025, '#e8d8a0');
      const onStool = k % 2 === 0, bku = onStool ? su : uw + inw * 0.18, bkv = onStool ? vc : vc + 0.12, bky = onStool ? 0.235 : lH + 0.03;
      cyl('main', bku, bky, bkv, 0.125, 0.1, 0.13, 14, '#ffffff', cl.bucket, RS() * 6, 0, true);
      disc('main', bku, bky + 0.02, bkv, 0.1, 14, null, '#d8a818', 0, -Math.PI / 2);
    }
  }
  // stacked buckets and stools by the glass door
  const sbu = OB + 0.75, sbv = vB + 0.42;
  for (let t = 0; t < 2; t++) for (let i = 0; i < 6; i++) cyl('main', sbu + t * 0.27, 0.03 * i, sbv, 0.125, 0.1, 0.13, 14, '#ffffff', cl.bucket, i * 0.7, 0, true);
  for (let i = 0; i < 5; i++) box('main', sbu + 0.62, 0.2 + i * 0.05, sbv + 0.02, 0.3, 0.035, 0.24, i % 2 ? '#e8dca8' : '#f2e6b8', null, i * 0.05);
  for (const dv of [-0.1, 0.1]) box('main', sbu + 0.62, 0, sbv + 0.02 + dv, 0.27, 0.2, 0.025, '#e8d8a0');
  ubox(sbu - 0.15, sbu + 0.8, sbv - 0.15, sbv + 0.15, 0.62);
  // the pools: tiled rims with a stone cap, aqua basins, submerged step, two waters
  const uD = u0 + W * 0.6, rimH = 0.5, wy = 0.43;
  const RIM = { all: [cl.tile, '#ffffff'] };
  const capC = '#5a5a58';
  boxE('main', u0, u1, 0, rimH, vP, vP + 0.18, '#ffffff', { pz: [cl.tile, '#ffffff'], nz: [cl.poolTile, '#ffffff'], all: [cl.tile, '#ffffff'] });
  boxE('main', u0 - 0.01, u1 + 0.01, rimH, rimH + 0.04, vP - 0.03, vP + 0.2, capC);
  boxE('main', uD - 0.09, uD + 0.09, 0, rimH, vP + 0.18, vBack, '#ffffff', { px: [cl.poolTile, '#ffffff'], nx: [cl.poolTile, '#ffffff'], all: [cl.tile, '#ffffff'] });
  boxE('main', uD - 0.11, uD + 0.11, rimH, rimH + 0.04, vP + 0.18, vBack, capC);
  boxE('main', u0, u1, rimH, rimH + 0.04, vBack - 0.14, vBack, capC);
  for (const [a, c] of [[u0, uD - 0.09], [uD + 0.09, u1]]) {
    tiles('main', (a + c) / 2, 0.05, (vP + 0.18 + vBack) / 2, c - a, vBack - vP - 0.18, cl.poolTile, 0.6, 0.6, '#ffffff', 0, -Math.PI / 2);
    boxE('main', a, c, 0.05, 0.24, vP + 0.18, vP + 0.42, '#ffffff', { py: [cl.poolTile, '#d8f4f4'], pz: [cl.poolTile, '#ffffff'], all: [null, '#8ac8d0'] });
    tiles('main', a + 0.004, 0.25, (vP + vBack) / 2, vBack - vP, 0.5, cl.poolTile, 0.6, 0.6, '#ffffff', Math.PI / 2);
    tiles('main', c - 0.004, 0.25, (vP + vBack) / 2, vBack - vP, 0.5, cl.poolTile, 0.6, 0.6, '#ffffff', -Math.PI / 2);
    tiles('main', (a + c) / 2, 0.25, vBack - 0.004, c - a, 0.5, cl.poolTile, 0.6, 0.6, '#ffffff');
  }
  for (const [a, c, col] of [[u0, uD - 0.09, '#9ae0e8'], [uD + 0.09, u1, '#d8eaa0']]) {
    const g = new THREE.PlaneGeometry(c - a, vBack - vP - 0.18); const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * (c - a) / 0.9, uv.getY(k) * (vBack - vP - 0.18) / 0.9);
    tint(g, col); put('water', g, (a + c) / 2, wy, (vP + 0.18 + vBack) / 2, 0, -Math.PI / 2);
  }
  ubox(u0, u1, vP - 0.03, V1, H);
  // the hot-water spout: a rock on the back rim of the big pool, a bronze pipe, a falling stream and its ring
  const spU = uD - 0.55, spV = vBack - 0.2;
  sph('main', spU, rimH + 0.12, spV, 0.24, '#6a6258', 1.3, 0.9, 0.8, 0);
  sph('main', spU + 0.25, rimH + 0.05, spV + 0.02, 0.15, '#5a544c', 1.2, 0.8, 0.9, 0);
  cyl('main', spU, rimH + 0.2, spV - 0.2, 0.03, 0.035, 0.22, 8, '#a8743a', null, 0, Math.PI / 2);
  { const g = new THREE.CylinderGeometry(0.022, 0.03, rimH + 0.2 - wy, 8, 1, true); const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 0.3, uv.getY(k) * 0.6);
    tint(g, '#e8fbff'); put('water', g, spU, (wy + rimH + 0.2) / 2, spV - 0.33); }
  { const g = new THREE.RingGeometry(0.05, 0.2, 16); const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 0.5, uv.getY(k) * 0.5);
    tint(g, '#f4ffff'); put('water', g, spU, wy + 0.004, spV - 0.33, 0, -Math.PI / 2); }
  // bronze faucet over the hot pool
  cyl('main', (uD + u1) / 2 + 0.3, rimH + 0.04, vBack - 0.07, 0.02, 0.02, 0.22, 8, '#a8743a');
  cyl('main', (uD + u1) / 2 + 0.3, rimH + 0.24, vBack - 0.15, 0.018, 0.018, 0.18, 8, '#a8743a', null, 0, Math.PI / 2);
  // temperature boards on the back tiles and the "yuzu today" sign on the right wall
  quad('glow', (u0 + uD) / 2, 0.9, vBack - 0.006, 0.5, 0.15, cl.ledNuru);
  quad('glow', (uD + u1) / 2, 0.9, vBack - 0.006, 0.5, 0.15, cl.ledAtsu);
  quad('main', u1 - 0.012, 1.75, (vP + vBack) / 2, 0.3, 0.6, cl.yuzu, '#ffffff', -Math.PI / 2);
  quad('main', u0 + 0.012, 1.7, rv0 + 0.4, 0.56, 0.165, cl.sRun, '#ffffff', Math.PI / 2);
  quad('main', u1 - 0.012, 1.7, rv0 + 0.4, 0.56, 0.165, cl.sTowel, '#ffffff', -Math.PI / 2);
  // floating yuzu (own mesh: bobs gently)
  if (HI) {
    const RY = rng(12), yl = [];
    for (let i = 0; i < 11; i++) { const g = new THREE.IcosahedronGeometry(0.045, 1); tint(g, i % 4 ? '#f2c42a' : '#e8b020'); mapUV(g, null);
      g.translate(uD + 0.3 + RY() * (u1 - uD - 0.55), wy + 0.01, -(vP + 0.5 + RY() * (vBack - vP - 0.75))); yl.push(g); }
    O.L.yuzu.push(mergeGeos(yl));
  }
  // ceiling: the roof-lantern coffer (glowing skylight panel behind a timber frame), round lights, the exhaust duct
  const lu = (u0 + u1) / 2, lv = (vB + vBack) / 2, lw = Math.min(3.0, W - 2.6), ld = Math.min(2.4, vBack - vB - 1.6), lDrop = Math.min(0.3, H - 2.6);
  if (lDrop > 0.1) {
    for (const s of [-1, 1]) { boxE('main', lu - lw / 2 - 0.08, lu + lw / 2 + 0.08, H - lDrop, H, lv + s * ld / 2 - 0.08, lv + s * ld / 2 + 0.08, '#6a4428'); boxE('main', lu + s * lw / 2 - 0.08, lu + s * lw / 2 + 0.08, H - lDrop, H, lv - ld / 2, lv + ld / 2, '#6a4428'); }
    quad('glow', lu, H - 0.012, lv, lw, ld, cl.skylight, '#ffffff', 0, Math.PI / 2);
    for (let k = 1; k < 5; k++) boxE('main', lu - lw / 2 + lw * k / 5 - 0.025, lu - lw / 2 + lw * k / 5 + 0.025, H - lDrop * 0.55, H - 0.02, lv - ld / 2, lv + ld / 2, '#7a5232');
  }
  for (const [a, c] of [[u0 + 1.2, vB + 0.9], [u1 - 1.2, vB + 0.9], [u0 + 1.2, vP - 0.2], [u1 - 1.2, vP - 0.2]]) { cyl('main', a, H - 0.05, c, 0.19, 0.19, 0.05, 14, '#d8d8d4'); cyl('glow', a, H - 0.09, c, 0.16, 0.17, 0.04, 14, '#ffffff'); }
  const duU = u0 + 0.55;
  cyl('main', duU, H - 0.24, (vB + 0.2 + vBack - 0.3) / 2, 0.13, 0.13, vBack - 0.3 - vB - 0.2, 12, '#b8bcc0', null, 0, Math.PI / 2);
  for (let k = 0; k < 3; k++) boxE('main', duU - 0.14, duU + 0.14, H - 0.12, H, vB + 0.8 + k * 1.4 - 0.015, vB + 0.8 + k * 1.4 + 0.015, '#8a8e92');
  box('main', duU, H - 0.42, vBack - 0.5, 0.3, 0.06, 0.3, '#9a9ea2');

  // ── the ceiling fan (own mesh, turns) ──
  ANIM.hubU = 0.2; ANIM.hubV = (vA + vB) / 2; ANIM.hubY = H;
  { const fl = [];
    const add = g => { tint(g, g.userData.c || '#e8e4dc'); mapUV(g, null); fl.push(g.index ? g.toNonIndexed() : g); };
    let g = new THREE.CylinderGeometry(0.012, 0.012, 0.32, 6); g.translate(0, -0.16, 0); g.userData.c = '#d8d4cc'; add(g);
    g = new THREE.CylinderGeometry(0.09, 0.11, 0.12, 12); g.translate(0, -0.38, 0); g.userData.c = '#f0ece2'; add(g);
    for (let i = 0; i < 4; i++) { g = new THREE.BoxGeometry(0.62, 0.012, 0.13); g.translate(0.4, -0.42, 0); g.rotateY(i * Math.PI / 2); g.userData.c = '#8a5a34'; add(g); }
    O.L.fan.push(mergeGeos(fl));
  }

  // ── spot + people ──
  const spotU = (u0 + uD) / 2, spotV = vP - 0.55, sp = rooms.toWorld(room, spotU, spotV, {});
  O.spots.push(addSpot({ kind: 'bath', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: rooms.yawIn(room), r: 1.2, label: 'Soak', jp: '入浴', data: { price: 500 } }));
  person(seatU, seatV, -0.35, -1, { pose: 'sit', y: room.y + 0.3, seatH: 0.56, look: { outfit: 'elder', seed: 1926 }, glance: true });
  person(du0 + 0.45, dv0 - 0.55, 0.15, 1, { pose: 'talk', look: { outfit: 'casualW', seed: 3301 } }, true);
  person(mcU, mcv, -1, 0, { pose: 'sit', seatH: 0.44, look: { outfit: 'elder', seed: 5150 } });
  person(bu, (bv0 + bv1) / 2 - 0.15, 1, -0.2, { pose: 'sit', seatH: 0.43, look: { outfit: 'student', seed: 808 } });
  return true;
}

function finish(room) {
  const g = rooms.group(room), kind = KIND, L = O.L;
  const fr = rooms.toWorld(room, 0, 0, {}), rx = rooms.toWorld(room, 1, 0, {}), fv = rooms.toWorld(room, 0, 1, {});
  const M = ANIM.M.makeBasis(new THREE.Vector3(rx.x - fr.x, 0, rx.z - fr.z), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-(fv.x - fr.x), 0, -(fv.z - fr.z))).setPosition(fr.x, room.y, fr.z);
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.6 }),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.95, roughness: 0.4 }),
    glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0.1, glow: 0.04 }),
    water: rooms.litMat(0xffffff, { kind, map: WATER, vertexColors: true, roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.84, glow: 0.55 }),
  };
  const meshes = [];
  const mk = (list, mat, name, local = false) => {
    if (!L[list].length) return null;
    const geo = mergeGeos(L[list]);
    if (!local) geo.applyMatrix4(M);
    const m = rooms.prep(new THREE.Mesh(geo, mat)); m.name = 'sento-' + name;
    m.matrixAutoUpdate = false; m.updateMatrix(); g.add(m); meshes.push(m); return m;
  };
  mk('main', mats.main, 'main');
  mk('glow', mats.glow, 'glow');
  const w = mk('water', mats.water, 'water'); if (w) w.renderOrder = 1;
  const gl = mk('glass', mats.glass, 'glass'); if (gl) gl.renderOrder = 2;
  ANIM.fan = mk('fan', mats.main, 'fan', true);
  ANIM.yuzu = mk('yuzu', mats.main, 'yuzu', true);
  for (const m of [ANIM.fan, ANIM.yuzu]) if (m) { m.matrix.copy(M); m.frustumCulled = false; }
  // steam: one instanced mesh of soft puffs over the pools
  if (HI) {
    const pg = new THREE.PlaneGeometry(1, 1); mapUV(pg, CL.puff);
    const sm = new THREE.MeshBasicMaterial({ map: ATLAS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: true });
    const N = 14, im = rooms.prep(new THREE.InstancedMesh(pg, sm, N)); im.name = 'sento-steam'; im.frustumCulled = false; im.renderOrder = 3;
    const b = rooms.bounds(room), R = rng(2024), vBack = b.v1 - 0.13;
    for (let i = 0; i < N; i++) {
      const p = { u: b.u0 + 0.4 + R() * (b.u1 - b.u0 - 0.8), v: O.vP + 0.4 + R() * (vBack - O.vP - 0.6), t: R(), life: 6 + R() * 4, s: 0.6 + R() * 0.5, dr: (R() - 0.5) * 0.3 };
      ANIM.puffs.push(p); im.setColorAt(i, _c.setScalar(0));
    }
    g.add(im); meshes.push(im); ANIM.steam = im; ANIM.room = room;
  }
  let tris = 0;
  for (const m of meshes) { const geo = m.geometry, n = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3; tris += m.isInstancedMesh ? n * m.count : n; }
  STATS.calls = meshes.length; STATS.tris = Math.round(tris); STATS.spots = O.spots.length;
}

// ═══════════════════════════════ init / update ═══════════════════════════════
let tries = 0, waitT = 0;
function tryBuild() {
  const room = ROOMS.find(r => r && r.kind === KIND && !r.upper && r.door && r.shell);
  if (!room) return false;
  HI = !G.quality || G.quality.level !== 'low';
  O = { room, L: { main: [], glow: [], glass: [], water: [], fan: [], yuzu: [] }, cols: [], spots: [], peds: [] };
  try {
    if (!ATLAS) paintAtlas(room);
    if (!WATER) makeWater();
    if (!build(room)) { O = null; return true; }
    finish(room);
    ROOM = room; GROUP = rooms.group(room);
    room.data = room.data || {}; room.data.furnished = 'rooms3/sento';
  } catch (e) {
    console.error('[sento] build failed: ' + (e && e.message), e);
    for (const c of O.cols) { try { removeCollider(c); } catch (_) { /* ignore */ } }
    for (const s of O.spots) removeSpot(s);
    for (const h of O.peds) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
    try { const g = rooms.group(room); for (const ch of [...g.children]) if (/^sento-/.test(ch.name)) g.remove(ch); } catch (_) { /* ignore */ }
    ANIM.fan = ANIM.yuzu = ANIM.steam = null; ANIM.puffs.length = 0; ROOM = null; GROUP = null;
  }
  O = null;
  return true;
}
export function init() {
  if (DONE) return;
  DONE = tryBuild();
}

const _cam = new THREE.Vector3(), _wp = {}, _qq = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _sc = new THREE.Vector3(), _mm = new THREE.Matrix4(), _pp = new THREE.Vector3();
export function update(dt) {
  if (!DONE) { // the room may be registered late (shell agent still working): look again every few seconds
    waitT += dt || 0; if (waitT > 3 && tries < 20) { waitT = 0; tries++; DONE = tryBuild(); }
    return;
  }
  if (!GROUP || !GROUP.visible) return;
  const t = (ANIM.t += dt || 0);
  if (WATER) { WATER.offset.x = t * 0.022 + Math.sin(t * 0.6) * 0.04; WATER.offset.y = -t * 0.035 + Math.cos(t * 0.45) * 0.03; }
  if (ANIM.fan) { _mm.makeRotationY(t * 3.2); _mm.setPosition(ANIM.hubU, ANIM.hubY, -ANIM.hubV); ANIM.fan.matrix.multiplyMatrices(ANIM.M, _mm); ANIM.fan.matrixWorldNeedsUpdate = true; }
  if (ANIM.yuzu) { _mm.makeTranslation(0, Math.sin(t * 1.3) * 0.008, Math.sin(t * 0.4) * 0.02); ANIM.yuzu.matrix.multiplyMatrices(ANIM.M, _mm); ANIM.yuzu.matrixWorldNeedsUpdate = true; }
  const im = ANIM.steam;
  if (im && G.camera) {
    _cam.copy(G.camera.position);
    const room = ANIM.room;
    for (let i = 0; i < ANIM.puffs.length; i++) {
      const p = ANIM.puffs[i];
      p.t += (dt || 0) / p.life; if (p.t > 1) p.t -= 1;
      const k = p.t, w = rooms.toWorld(room, p.u + p.dr * k * 2, p.v, _wp);
      const y = room.y + 0.55 + k * 2.0, s = p.s * (0.6 + k * 1.1);
      const a = Math.sin(Math.PI * k) * 0.16;
      _qq.setFromAxisAngle(_up, Math.atan2(_cam.x - w.x, _cam.z - w.z));
      _mm.compose(_pp.set(w.x, y, w.z), _qq, _sc.set(s, s, s));
      im.setMatrixAt(i, _mm); im.setColorAt(i, _c.setScalar(a));
    }
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }
}
