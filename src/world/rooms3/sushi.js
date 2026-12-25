// rooms3/sushi.js — furnishing of the round-3 room of kind "sushi" (Kaiten Sushi Uzushio 回転寿司 うずしお). One agent owns
// this file; interiors_d.js calls init() / update(dt) / stats().
//
// PROGRESS NOTES (round 3)
//   done: atlas (one 1024² canvas: menu board, price board, hanging menu tags, lanterns, noren, prints, screens, labels,
//         wood / slate / lattice / rubber swatches, plate + fish-grain + roe swatches); island counter with the conveyor
//         belt (moving slats + plates in five price colours with nigiri / gunkan, animated only while the room's group is
//         visible), stools, per-seat tea taps / cups / ginger / soy / chopsticks / tablets / plate stacks, open kitchen
//         inside the loop (prep bench, neta case, rice tub, plate shelf, rice cooker, sink), canopy with lights and tags,
//         lanterns, ceiling beams / duct / downlights, wall dado + menu board + prints + signs + clock + scroll, back wall
//         kitchen pass with noren + plaque, two booths, drinks fridge, plate cart, sample case in the window, waiting
//         bench, reception kiosk, mat, umbrella stand; collision; spots (sushi-seat ×2); static people (chef, customers).
//   in progress: —        not started: —
// Everything is derived from the room-local frame (rooms.toWorld / bounds), so it follows the shell if it moves.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'sushi';
const SPEED = 0.09;          // belt speed (m/s)
const BELT_Y = 0.864;        // top of the belt slats (above the room floor)
let S = null;                // built state
let dead = false, retryT = 0, tries = 0;
const STATS = { calls: 0, tris: 0, spots: 0, peds: 0 };
export function stats() { return { calls: STATS.calls, tris: STATS.tris, spots: STATS.spots }; }

// plate colours = prices (same colours and prices as venues.js's sushi menu)
const PLATES = [
  { jp: '黄', en: 'yellow', c: '#f0cf2c', p: 200 },
  { jp: '赤', en: 'red', c: '#d63a2f', p: 300 },
  { jp: '青', en: 'blue', c: '#2f74c8', p: 400 },
  { jp: '金', en: 'gold', c: '#d6a536', p: 500 },
  { jp: '黒', en: 'black', c: '#2a2a30', p: 600 },
];
// toppings: k = 'n' nigiri | 'g' gunkan; pl = plate colour index
const NETA = [
  { jp: 'たまご', k: 'n', c: '#f4d04a', pl: 0 },
  { jp: 'サーモン', k: 'n', c: '#f4874c', pl: 1 },
  { jp: 'まぐろ', k: 'n', c: '#b81f2e', pl: 2 },
  { jp: 'いくら', k: 'g', c: '#e2441a', pl: 3 },
  { jp: '大とろ', k: 'n', c: '#eaa0a6', pl: 4 },
  { jp: 'えび', k: 'n', c: '#f6a284', pl: 1 },
  { jp: 'いか', k: 'n', c: '#f3f1ea', pl: 0 },
  { jp: 'はまち', k: 'n', c: '#ecd4c4', pl: 2 },
  { jp: 'コーン', k: 'g', c: '#f4d640', pl: 0 },
  { jp: 'うなぎ', k: 'n', c: '#6e3c1c', pl: 3 },
  { jp: 'ねぎとろ', k: 'g', c: '#dc8ea0', pl: 2 },
  { jp: 'あじ', k: 'n', c: '#b9c0c8', pl: 1 },
  { jp: 'うに', k: 'g', c: '#eca236', pl: 4 },
  { jp: 'ほたて', k: 'n', c: '#f2e6d6', pl: 3 },
];

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 1024;
let AX = null, ATLAS = null, ax = 0, ay = 0, rowH = 0, WU = 0, WV = 0;
const CL = {};
function cell(name, w, h, draw) {
  if (ax + w + 2 > AS) { ax = 0; ay += rowH + 2; rowH = 0; }
  const x = ax + 1, y = ay + 1;
  ax += w + 2; rowH = Math.max(rowH, h);
  if (y + h > AS) console.warn('[sushi] atlas full at ' + name);
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[sushi] paint ' + name, e); }
  AX.restore();
  return (CL[name] = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS });
}
/** Sub-rectangle of a cell (fractions, y measured from the top of the cell). */
function sub(c, fx0, fy0, fx1, fy1) {
  const du = c.u1 - c.u0, dv = c.v1 - c.v0;
  return { u0: c.u0 + du * fx0, u1: c.u0 + du * fx1, v0: c.v1 - dv * fy1, v1: c.v1 - dv * fy0 };
}
function font(c, size, o) { c.font = `${o.w || (o.bold ? 700 : 400)} ${size}px ${o.serif ? JP_SERIF : JP_FONT}`; }
function T(c, s, x, y, size, col, o = {}) {
  font(c, size, o); c.fillStyle = col; c.textAlign = o.al || 'left'; c.textBaseline = o.bl || 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, size, col, o = {}) { // vertical text, one glyph per line
  font(c, size, o); c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'top';
  const step = size * (o.lh || 1.04); let i = 0;
  for (const ch of s) { c.fillText(ch === 'ー' ? '丨' : ch, x, y + i * step); i++; }
}
function grainPaint(c, w, h, base, seed, n = 70, vertical = false) {
  const r = rng(seed); c.fillStyle = base; c.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    c.strokeStyle = `rgba(${r() < 0.55 ? '40,20,6' : '255,236,200'},${0.05 + r() * 0.12})`; c.lineWidth = 0.5 + r() * 1.6;
    c.beginPath();
    if (!vertical) { let y = r() * h; c.moveTo(0, y); for (let x = 0; x <= w; x += 16) { y += (r() - 0.5) * 2.2; c.lineTo(x, y); } }
    else { let x = r() * w; c.moveTo(x, 0); for (let y = 0; y <= h; y += 16) { x += (r() - 0.5) * 2.2; c.lineTo(x, y); } }
    c.stroke();
  }
}
function frameRect(c, x, y, w, h, col, lw) { c.strokeStyle = col; c.lineWidth = lw; c.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw); }
function plateIcon(c, x, y, r, col) {
  c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.ellipse(x, y + r * 0.18, r, r * 0.42, 0, 0, 7); c.fill();
  c.fillStyle = col; c.beginPath(); c.ellipse(x, y, r, r * 0.42, 0, 0, 7); c.fill();
  c.fillStyle = 'rgba(255,255,255,0.35)'; c.beginPath(); c.ellipse(x, y - r * 0.04, r * 0.62, r * 0.24, 0, 0, 7); c.fill();
}
function fishDraw(c, x, y, L, col, belly) {
  c.save(); c.translate(x, y); c.fillStyle = col;
  c.beginPath(); c.ellipse(0, 0, L / 2, L / 5.2, 0, 0, 7); c.fill();
  c.beginPath(); c.moveTo(L / 2 - 3, 0); c.lineTo(L / 2 + L / 5, -L / 6); c.lineTo(L / 2 + L / 7, 0); c.lineTo(L / 2 + L / 5, L / 6); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(-L / 8, -L / 6); c.lineTo(L / 8, -L / 3.6); c.lineTo(L / 5, -L / 7); c.closePath(); c.fill();
  c.fillStyle = belly; c.beginPath(); c.ellipse(0, L / 14, L / 2.3, L / 13, 0, 0, Math.PI); c.fill();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(-L / 2 + L / 7, -L / 32, L / 22, 0, 7); c.fill();
  c.fillStyle = '#111'; c.beginPath(); c.arc(-L / 2 + L / 7, -L / 32, L / 40, 0, 7); c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.3)'; c.lineWidth = 1; c.beginPath(); c.arc(-L / 2 + L / 4, 0, L / 7, -1, 1); c.stroke();
  c.restore();
}
function whirl(c, cx, cy, R, col, arms = 3, lw = 3) {
  c.strokeStyle = col; c.lineCap = 'round';
  for (let k = 0; k < arms; k++) {
    c.lineWidth = lw * (1 - k * 0.18); c.beginPath();
    for (let a = 0; a < 15; a += 0.08) { const r = R * a / 15, t = a + k * Math.PI * 2 / arms; const x = cx + Math.cos(t) * r, y = cy + Math.sin(t) * r; a ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.stroke();
  }
}

function paintAtlas() {
  AX.fillStyle = '#808080'; AX.fillRect(0, 0, AS, AS);
  ax = 0; ay = 0; rowH = 0;
  // ── row 1 (224) ──
  cell('fridge', 128, 224, (c, w, h) => {
    c.fillStyle = '#e9f3f5'; c.fillRect(0, 0, w, h);
    const rows = [['#2f8a46', '#e8f0e0'], ['#8a5a2a', '#f2e4c8'], ['#bfe0f0', '#2a6ab8'], ['#f0a020', '#ffffff']];
    for (let r = 0; r < 4; r++) {
      const y0 = 14 + r * 52; c.fillStyle = '#b8c2c6'; c.fillRect(0, y0 + 44, w, 4);
      for (let i = 0; i < 7; i++) {
        const x = 8 + i * 16.5, [bc, lc] = rows[r];
        c.fillStyle = bc; c.fillRect(x, y0 + 10, 12, 34); c.fillRect(x + 3, y0 + 2, 6, 9);
        c.fillStyle = r === 2 ? '#2a6ab8' : '#f4f4f4'; c.fillRect(x + 3, y0, 6, 4);
        c.fillStyle = lc; c.fillRect(x, y0 + 22, 12, 10);
        c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(x + 1, y0 + 11, 2, 30);
      }
    }
    T(c, '冷たいお茶', w / 2, h - 8, 10, '#24527a', { al: 'center', bold: true });
  });
  cell('menu', 500, 200, (c, w, h) => {
    c.fillStyle = '#1c2621'; c.fillRect(0, 0, w, h);
    const r = rng(9); for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,255,${r() * 0.04})`; c.beginPath(); c.ellipse(r() * w, r() * h, 20 + r() * 50, 8 + r() * 20, r() * 3, 0, 7); c.fill(); }
    T(c, '本日のおすすめ', 18, 26, 30, '#f6f2e6', { serif: true, bold: true });
    T(c, "TODAY'S SPECIALS", 250, 30, 14, '#e8d79c', { bold: true });
    c.strokeStyle = 'rgba(246,242,230,0.5)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(16, 48); c.lineTo(w - 16, 48); c.stroke();
    const items = [
      [3, '炙りのどぐろ', 'Seared rosy seabass'], [2, '本まぐろ 中とろ', 'Medium fatty tuna'], [1, 'うずしお巻', 'Whirlpool roll'],
      [2, '真鯛の昆布じめ', 'Kelp-cured sea bream'], [1, 'えんがわ炙り', 'Seared flounder fin'], [4, '特上 三貫盛り', "Chef's three"],
    ];
    items.forEach(([pl, jp, en], i) => {
      const y = 68 + i * 22.5;
      plateIcon(c, 28, y + 1, 10, PLATES[pl].c);
      T(c, jp, 46, y, 18, '#f6f2e6', { serif: true });
      T(c, en, 230, y + 1, 12, '#cfd8c8');
      T(c, '¥' + PLATES[pl].p, w - 18, y, 18, '#ffd36a', { al: 'right', bold: true });
    });
    c.fillStyle = '#e46a5a'; T(c, '数量限定', w - 18, 26, 14, '#ff8a76', { al: 'right', bold: true });
  });
  cell('scroll', 64, 192, (c, w, h) => {
    c.fillStyle = '#5a6a58'; c.fillRect(0, 0, w, h); c.fillStyle = '#f1e9d6'; c.fillRect(6, 10, w - 12, h - 20);
    VT(c, '一期一会', w / 2, 24, 28, '#1a1a1a', { serif: true, bold: true });
    c.fillStyle = '#c0281e'; c.fillRect(w / 2 - 6, 150, 12, 12); T(c, '渦', w / 2, 156, 9, '#fff', { al: 'center' });
  });
  cell('corridor', 128, 192, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#151210'); g.addColorStop(1, '#2a2420'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd9a0'; c.fillRect(46, 50, 36, 90); c.fillStyle = 'rgba(255,200,140,0.25)'; c.fillRect(36, 40, 56, 150);
    c.fillStyle = '#6a6e72'; for (let i = 0; i < 4; i++) { c.fillRect(4, 40 + i * 34, 34, 4); c.fillRect(90, 40 + i * 34, 34, 4); }
    c.fillStyle = '#9aa0a4'; for (let i = 0; i < 4; i++) { c.fillRect(8, 26 + i * 34, 12, 14); c.fillRect(22, 30 + i * 34, 10, 10); c.fillRect(96, 28 + i * 34, 14, 12); }
    c.fillStyle = '#3a3430'; c.fillRect(0, h - 20, w, 20);
  });
  cell('whirlP', 192, 192, (c, w, h) => {
    c.fillStyle = '#efe6d0'; c.fillRect(0, 0, w, h);
    whirl(c, w / 2, h / 2 + 6, 80, '#22406e', 4, 5); whirl(c, w / 2, h / 2 + 6, 60, '#5d86b8', 3, 2);
    c.fillStyle = '#c0281e'; c.fillRect(w - 34, 12, 20, 20); T(c, '渦', w - 24, 22, 15, '#f8eee0', { al: 'center', serif: true });
    VT(c, '鳴門', 20, 14, 15, '#22406e', { serif: true });
  });
  // ── row 2 (176) ──
  cell('noren', 256, 176, (c, w, h) => {
    c.fillStyle = '#1f3152'; c.fillRect(0, 0, w, h);
    const r = rng(4); for (let i = 0; i < 400; i++) { c.fillStyle = `rgba(255,255,255,${r() * 0.04})`; c.fillRect(r() * w, r() * h, 1, 3); }
    T(c, 'うず', w * 0.25, 66, 58, '#f4efe4', { al: 'center', serif: true, bold: true });
    T(c, 'しお', w * 0.75, 66, 58, '#f4efe4', { al: 'center', serif: true, bold: true });
    c.strokeStyle = '#f4efe4'; c.lineWidth = 3;
    for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(16 + i * 32 + k * 128, 150, 14, Math.PI, 0); c.stroke(); c.beginPath(); c.arc(16 + i * 32 + k * 128, 150, 7, Math.PI, 0); c.stroke(); }
    c.fillStyle = '#c0281e'; c.beginPath(); c.arc(w * 0.75 + 46, 30, 9, 0, 7); c.fill();
  });
  cell('fishP', 384, 160, (c, w, h) => {
    c.fillStyle = '#f2ead6'; c.fillRect(0, 0, w, h); frameRect(c, 0, 0, w, h, '#22406e', 4);
    T(c, '旬のさかな', 14, 20, 20, '#22406e', { serif: true, bold: true }); T(c, 'SEASONAL FISH', 130, 22, 11, '#a83a2a', { bold: true });
    const F = [['まだい', 'Sea bream', '#e07a7a', '#f4d0c8'], ['ぶり', 'Yellowtail', '#4a6a8a', '#e8e0c8'], ['さば', 'Mackerel', '#3a6a7a', '#e8eef0'],
      ['あじ', 'Horse mackerel', '#8a9aa8', '#f0ecd8'], ['かつお', 'Bonito', '#2a3a5a', '#d8dce0'], ['ひらめ', 'Flounder', '#8a7a5a', '#efe4cc']];
    F.forEach(([jp, en, col, bel], i) => {
      const x = 18 + (i % 3) * 122, y = 52 + Math.floor(i / 3) * 56;
      fishDraw(c, x + 40, y, 64, col, bel);
      T(c, jp, x + 4, y + 30, 13, '#1a1a1a', { serif: true, bold: true }); T(c, en, x + 50, y + 31, 9, '#5a4a3a');
    });
  });
  cell('lanR', 128, 128, (c, w, h) => {
    c.fillStyle = '#c62a20'; c.fillRect(0, 0, w, h);
    for (let y = 4; y < h; y += 8) { c.fillStyle = 'rgba(80,0,0,0.22)'; c.fillRect(0, y, w, 1.5); }
    c.fillStyle = '#1a1414'; c.fillRect(0, 0, w, 8); c.fillRect(0, h - 8, w, 8);
    for (const x of [w * 0.25, w * 0.75]) VT(c, '寿司', x, 24, 38, '#1a1210', { serif: true, bold: true });
  });
  cell('lanW', 128, 128, (c, w, h) => {
    c.fillStyle = '#f4ecd8'; c.fillRect(0, 0, w, h);
    for (let y = 4; y < h; y += 8) { c.fillStyle = 'rgba(120,80,30,0.15)'; c.fillRect(0, y, w, 1.5); }
    c.fillStyle = '#1a1414'; c.fillRect(0, 0, w, 8); c.fillRect(0, h - 8, w, 8);
    for (const x of [w * 0.25, w * 0.75]) VT(c, 'うずしお', x, 14, 24, '#b8241c', { serif: true, bold: true, lh: 1.0 });
  });
  cell('ticket', 96, 128, (c, w, h) => {
    c.fillStyle = '#f4f7fa'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1f5ea8'; c.fillRect(0, 0, w, 24); T(c, '受付', 8, 12, 13, '#fff', { bold: true }); T(c, 'RECEPTION', 40, 13, 8, '#cfe2ff', { bold: true });
    T(c, '何名様ですか？', w / 2, 36, 10, '#222', { al: 'center', bold: true }); T(c, 'How many?', w / 2, 49, 7, '#555', { al: 'center' });
    ['1', '2', '3', '4+'].forEach((s, i) => { const x = 8 + (i % 2) * 42, y = 58 + Math.floor(i / 2) * 22; c.fillStyle = '#e2ecf8'; c.fillRect(x, y, 38, 18); c.strokeStyle = '#1f5ea8'; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, 37, 17); T(c, s, x + 19, y + 9.5, 12, '#1f5ea8', { al: 'center', bold: true }); });
    c.fillStyle = '#e8463a'; c.fillRect(8, 104, 38, 16); c.fillStyle = '#2f9a5a'; c.fillRect(50, 104, 38, 16);
    T(c, 'カウンター', 27, 112, 7, '#fff', { al: 'center', bold: true }); T(c, 'テーブル', 69, 112, 7, '#fff', { al: 'center', bold: true });
  });
  // ── row 3 (112) ──
  cell('price', 512, 112, (c, w, h) => {
    c.fillStyle = '#f4ead4'; c.fillRect(0, 0, w, h); frameRect(c, 0, 0, w, h, '#3a2414', 5);
    T(c, 'お皿の色でお会計', 16, 20, 17, '#2a1a10', { serif: true, bold: true }); T(c, 'PRICE BY PLATE COLOUR · TAX INCL.', 196, 21, 11, '#a83228', { bold: true });
    PLATES.forEach((p, i) => {
      const x = 56 + i * 100;
      plateIcon(c, x, 54, 30, p.c);
      T(c, '¥' + p.p, x, 88, 22, '#1a1a1a', { al: 'center', bold: true });
      T(c, p.jp + '皿', x + 34, 46, 12, '#5a3a2a', { al: 'left', serif: true });
    });
  });
  cell('logo', 384, 112, (c, w, h) => {
    c.fillStyle = '#22324a'; c.fillRect(0, 0, w, h);
    whirl(c, 56, 56, 40, '#f4efe4', 3, 4);
    T(c, '回転寿司', 112, 36, 24, '#e8c27a', { serif: true, bold: true });
    T(c, 'うずしお', 112, 72, 38, '#f4efe4', { serif: true, bold: true });
    T(c, 'KAITEN SUSHI UZUSHIO', 114, 100, 11, '#9fb4d0', { bold: true });
  });
  cell('lattice', 112, 112, (c, w, h) => {
    c.fillStyle = '#efe2c4'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,240,210,0.6)'; c.fillRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#4a2e1a';
    for (let i = 0; i <= 4; i++) { c.fillRect(i * (w - 5) / 4, 0, 5, h); c.fillRect(0, i * (h - 5) / 4, w, 5); }
    c.strokeStyle = '#4a2e1a'; c.lineWidth = 2;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const x = 3 + i * (w - 5) / 4, y = 3 + j * (h - 5) / 4, s = (w - 5) / 4; c.beginPath(); c.moveTo(x + s / 2, y); c.lineTo(x + s, y + s / 2); c.lineTo(x + s / 2, y + s); c.lineTo(x, y + s / 2); c.closePath(); c.stroke(); }
  });
  // ── rows 4 + 5: hanging wooden menu tags (fuda) ──
  const tags = (list, seed) => (c, w, h) => {
    c.fillStyle = '#3a2516'; c.fillRect(0, 0, w, h);
    const n = list.length, tw = w / n;
    list.forEach(([jp, pl], i) => {
      const x = i * tw + 3, ww = tw - 6;
      grainPaint(c, 0, 0, 0, 0, 0);
      c.fillStyle = '#ecd6aa'; c.fillRect(x, 4, ww, h - 6);
      c.fillStyle = 'rgba(120,80,40,0.25)'; c.fillRect(x, 4, 2, h - 6); c.fillRect(x + ww - 2, 4, 2, h - 6);
      c.fillStyle = '#2a1a10'; c.beginPath(); c.arc(x + ww / 2, 9, 2, 0, 7); c.fill();
      const fs = jp.length > 3 ? 13 : 15;
      VT(c, jp, x + ww / 2, 14, fs, '#161010', { serif: true, bold: true, lh: 1.0 });
      c.fillStyle = PLATES[pl].c; c.beginPath(); c.arc(x + ww / 2, h - 12, 5, 0, 7); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 1; c.stroke();
    });
    void seed;
  };
  cell('tagsL', 1020, 96, tags([['まぐろ', 2], ['サーモン', 1], ['たまご', 0], ['えび', 1], ['いか', 0], ['はまち', 2], ['うなぎ', 3], ['いくら', 3],
    ['大とろ', 4], ['あじ', 1], ['ほたて', 3], ['鉄火巻', 1], ['かっぱ', 0], ['ねぎとろ', 2], ['うに', 4], ['コーン', 0], ['しめさば', 1], ['茶碗蒸', 1]], 1));
  cell('tagsR', 1020, 96, tags([['中とろ', 3], ['炙り鮭', 2], ['甘えび', 2], ['たこ', 1], ['いなり', 0], ['かんぱち', 2], ['穴子', 3], ['とびこ', 1],
    ['のどぐろ', 4], ['いわし', 1], ['赤貝', 3], ['納豆巻', 0], ['数の子', 3], ['えんがわ', 2], ['真鯛', 2], ['ツナ', 0], ['味噌汁', 0], ['プリン', 1]], 2));
  // ── row 6 (128) ──
  cell('mat', 256, 128, (c, w, h) => {
    c.fillStyle = '#2a2b2e'; c.fillRect(0, 0, w, h);
    const r = rng(12); for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(255,255,255,${r() * 0.06})`; c.fillRect(r() * w, r() * h, 1, 1); }
    frameRect(c, 6, 6, w - 12, h - 12, '#8a7a5a', 3);
    T(c, 'いらっしゃいませ', w / 2, 56, 26, '#d8cdb4', { al: 'center', serif: true, bold: true });
    T(c, 'WELCOME', w / 2, 92, 13, '#a8987a', { al: 'center', bold: true });
  });
  cell('sunP', 160, 120, (c, w, h) => {
    c.fillStyle = '#f0e6cc'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d0362a'; c.beginPath(); c.arc(100, 46, 26, 0, 7); c.fill();
    c.strokeStyle = '#1f3c6c'; c.lineWidth = 3;
    for (let row = 0; row < 4; row++) for (let i = -1; i < 7; i++) { c.beginPath(); c.arc(i * 28 + (row % 2) * 14, 78 + row * 12, 13, Math.PI, 0); c.stroke(); }
    VT(c, '朝凪', 18, 10, 16, '#1f3c6c', { serif: true });
  });
  cell('card', 64, 96, (c, w, h) => {
    c.fillStyle = '#fbf6ea'; c.fillRect(0, 0, w, h); c.fillStyle = '#c0281e'; c.fillRect(0, 0, w, 20);
    T(c, '季節限定', w / 2, 10, 11, '#fff', { al: 'center', bold: true });
    plateIcon(c, w / 2, 50, 20, PLATES[3].c); c.fillStyle = '#f2864a'; c.fillRect(w / 2 - 12, 42, 10, 6); c.fillRect(w / 2 + 2, 42, 10, 6);
    T(c, '炙りサーモン', w / 2, 72, 8, '#222', { al: 'center', bold: true }); T(c, '¥500', w / 2, 86, 11, '#c0281e', { al: 'center', bold: true });
  });
  cell('slate', 128, 128, (c, w, h) => {
    c.fillStyle = '#26272a'; c.fillRect(0, 0, w, h);
    const r = rng(21);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const k = 0.85 + r() * 0.3; c.fillStyle = `rgb(${58 * k | 0},${58 * k | 0},${60 * k | 0})`; c.fillRect(i * 64 + 1.5, j * 64 + 1.5, 61, 61); }
    for (let i = 0; i < 600; i++) { c.fillStyle = `rgba(255,255,255,${r() * 0.07})`; c.fillRect(r() * w, r() * h, 1.5, 1.5); }
  });
  cell('teaSign', 256, 72, (c, w, h) => {
    c.fillStyle = '#fbfaf4'; c.fillRect(0, 0, w, h); frameRect(c, 0, 0, w, h, '#2f7a46', 4);
    c.fillStyle = '#2f7a46'; c.beginPath(); c.moveTo(14, 18); c.lineTo(46, 18); c.lineTo(42, 54); c.lineTo(18, 54); c.closePath(); c.fill();
    c.strokeStyle = '#2f7a46'; c.lineWidth = 2; for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(22 + i * 8, 14); c.quadraticCurveTo(26 + i * 8, 8, 22 + i * 8, 2); c.stroke(); }
    T(c, 'お茶はセルフサービスです', 58, 26, 15, '#1a3a24', { bold: true, max: 190 });
    T(c, 'Green tea is self-service:', 58, 46, 10, '#3a4a3a'); T(c, 'powder in the cup, hot water from the tap.', 58, 59, 9, '#3a4a3a', { max: 192 });
  });
  cell('clock', 64, 64, (c, w, h) => {
    c.fillStyle = '#5a3a22'; c.fillRect(0, 0, w, h); c.fillStyle = '#f6f2e8'; c.fillRect(5, 5, w - 10, h - 10);
    c.fillStyle = '#222'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.fillRect(32 + Math.sin(a) * 22 - 1, 32 - Math.cos(a) * 22 - 1, i % 3 ? 2 : 3, i % 3 ? 2 : 3); }
    c.strokeStyle = '#111'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + Math.sin(-0.9) * 13, 32 - Math.cos(-0.9) * 13); c.stroke();
    c.lineWidth = 1.5; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + Math.sin(1.05) * 19, 32 - Math.cos(1.05) * 19); c.stroke();
    c.strokeStyle = '#c0281e'; c.lineWidth = 1; c.beginPath(); c.moveTo(32, 32); c.lineTo(32, 13); c.stroke();
  });
  cell('rubber', 64, 64, (c, w, h) => {
    c.fillStyle = '#2c2e30'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#16181a'; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { c.beginPath(); c.arc(4 + i * 8, 4 + j * 8, 2.4, 0, 7); c.fill(); }
  });
  // ── row 7 (64) ──
  cell('plaque', 256, 64, (c, w, h) => {
    grainPaint(c, w, h, '#3a2414', 31, 40);
    frameRect(c, 0, 0, w, h, '#1e120a', 4);
    T(c, 'うずしお', w / 2 - 18, 34, 36, '#e2bc6a', { al: 'center', serif: true, bold: true });
    VT(c, '創業一九七三', w - 22, 6, 8.5, '#c8a050', { serif: true, lh: 1.0 });
  });
  cell('check', 192, 64, (c, w, h) => {
    c.fillStyle = '#fbfaf4'; c.fillRect(0, 0, w, h); frameRect(c, 0, 0, w, h, '#c0281e', 3);
    c.fillStyle = '#c0281e'; c.beginPath(); c.arc(26, 32, 15, 0, 7); c.fill(); T(c, '会計', 26, 33, 11, '#fff', { al: 'center', bold: true });
    T(c, 'お会計はタッチパネルで', 48, 24, 12, '#222', { bold: true, max: 138 }); T(c, 'Pay with your seat tablet', 48, 44, 10, '#555', { max: 138 });
  });
  cell('caseLabel', 384, 56, (c, w, h) => {
    grainPaint(c, w, h, '#3a2616', 41, 30);
    T(c, 'お持ち帰り承ります', 16, 24, 22, '#f4ead4', { serif: true, bold: true });
    T(c, 'TAKE-OUT AVAILABLE', 16, 46, 11, '#e2bc6a', { bold: true });
    plateIcon(c, w - 70, 28, 18, PLATES[1].c); plateIcon(c, w - 30, 28, 18, PLATES[2].c);
  });
  cell('tablet', 96, 64, (c, w, h) => {
    c.fillStyle = '#13233a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d63a2f'; c.fillRect(0, 0, w, 12); T(c, 'ご注文  ORDER', 4, 6.5, 7, '#fff', { bold: true });
    for (let i = 0; i < 6; i++) { const x = 4 + (i % 3) * 30, y = 15 + Math.floor(i / 3) * 21; c.fillStyle = '#f2efe8'; c.fillRect(x, y, 27, 18); plateIcon(c, x + 13.5, y + 9, 8, PLATES[i % 5].c); c.fillStyle = NETA[i].c; c.fillRect(x + 8, y + 5, 11, 4); }
    c.fillStyle = '#2f9a5a'; c.fillRect(54, 57, 38, 6); T(c, 'お会計', 73, 60, 5.5, '#fff', { al: 'center', bold: true });
  });
  cell('plateTex', 32, 64, (c, w, h) => { // lathe profile runs bottom → rim → centre top; v = canvas bottom → top
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c4c4c4'; c.fillRect(0, h * 0.18, w, h * 0.1);
    c.fillStyle = '#f4f4f4'; c.fillRect(0, h * 0.28, w, h * 0.03);
    c.fillStyle = '#d8d8d8'; c.fillRect(0, h * 0.6, w, h * 0.4);
  });
  // ── row 8 (64) ──
  cell('woodL', 256, 64, (c, w, h) => grainPaint(c, w, h, '#d2b08a', 51));
  cell('woodD', 256, 64, (c, w, h) => grainPaint(c, w, h, '#5c3c24', 52));
  cell('slats', 256, 64, (c, w, h) => {
    c.fillStyle = '#3a2618'; c.fillRect(0, 0, w, h);
    const r = rng(53); for (let i = 0; i < 16; i++) { const k = 0.88 + r() * 0.24; c.fillStyle = `rgb(${196 * k | 0},${158 * k | 0},${112 * k | 0})`; c.fillRect(i * 16 + 1.5, 0, 13, h); }
  });
  cell('cards', 192, 32, (c, w, h) => {
    for (let i = 0; i < 6; i++) { const x = i * 32; c.fillStyle = '#fbf8f0'; c.fillRect(x + 2, 2, 28, 28); c.fillStyle = PLATES[[0, 1, 2, 3, 1, 4][i]].c; c.fillRect(x + 2, 2, 28, 7);
      T(c, '¥' + PLATES[[0, 1, 2, 3, 1, 4][i]].p, x + 16, 21, 9, '#222', { al: 'center', bold: true }); }
  });
  cell('grain', 64, 32, (c, w, h) => {
    c.fillStyle = '#d6d6d6'; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 2;
    for (let i = -4; i < 12; i++) { c.beginPath(); c.moveTo(i * 8, 0); c.quadraticCurveTo(i * 8 + 6, h / 2, i * 8 + 2, h); c.stroke(); }
    c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(0, 0, w, 4);
  });
  cell('roe', 32, 32, (c, w, h) => {
    c.fillStyle = '#b8b8b8'; c.fillRect(0, 0, w, h);
    const r = rng(61); for (let i = 0; i < 40; i++) { const x = r() * w, y = r() * h; c.fillStyle = '#e8e8e8'; c.beginPath(); c.arc(x, y, 3, 0, 7); c.fill(); c.fillStyle = '#ffffff'; c.fillRect(x - 1, y - 1.5, 1.5, 1.5); }
  });
  cell('white', 16, 16, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); });
  WU = (CL.white.u0 + CL.white.u1) / 2; WV = (CL.white.v0 + CL.white.v1) / 2;
}

// ═════════════════════════════════════════ geometry kit ═════════════════════════════════════════
// Object space of every mesh: X = −u, Y = height above the room floor, Z = v (right-handed); the meshes sit at the room
// origin with rotation.y = rooms.yawIn(room), so local (u, y, v) lands exactly where rooms.toWorld puts it.
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function M(u, y, v, ry = 0, rx = 0, sx = 1, sy = 1, sz = 1) { _q.setFromEuler(_e.set(rx, ry, 0, 'YXZ')); return _m.compose(_p.set(-u, y, v), _q, _s.set(sx, sy, sz)); }
/** Object yaw that turns an object's front (+Z) toward the local direction (du, dv). */
const ryOf = (du, dv) => Math.atan2(-du, dv);
function setCol(g, col, k = 1) {
  _c.set(col); const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r * k; a[i * 3 + 1] = _c.g * k; a[i * 3 + 2] = _c.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
}
/** Non-indexed, attributes {position, normal, uv, color}; uv mapped into rect (or the white texel). */
function fin(g, col, rect, k = 1) {
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  for (const key of Object.keys(g.attributes)) if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key);
  const uv = g.attributes.uv, n = g.attributes.position.count;
  if (!rect) for (let i = 0; i < n; i++) uv.setXY(i, WU, WV);
  else for (let i = 0; i < n; i++) uv.setXY(i, rect.u0 + uv.getX(i) * (rect.u1 - rect.u0), rect.v0 + uv.getY(i) * (rect.v1 - rect.v0));
  setCol(g, col, k);
  return g;
}
function add(list, g, col, rect, m, k = 1) { g = fin(g, col, rect, k); if (m) g.applyMatrix4(m); list.push(g); return g; }
/** Copy of a finished base geometry, colours multiplied by col, moved by m. */
function addG(list, base, col, m) {
  const g = base.clone(); _c.set(col); const a = g.attributes.color;
  for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) * _c.r, a.getY(i) * _c.g, a.getZ(i) * _c.b);
  if (m) g.applyMatrix4(m); list.push(g); return g;
}
function box(list, u0, u1, y0, y1, v0, v1, col, rect = null, k = 1) {
  return add(list, new THREE.BoxGeometry(Math.abs(u1 - u0), Math.abs(y1 - y0), Math.abs(v1 - v0)), col, rect, M((u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2), k);
}
/** Box centred at (u, y, v) with object size (sx along −u, sy, sz along v) turned by ry (object yaw) and rx. */
function boxR(list, u, y, v, sx, sy, sz, ry, rx, col, rect = null, k = 1) {
  return add(list, new THREE.BoxGeometry(sx, sy, sz), col, rect, M(u, y, v, ry, rx), k);
}
function cyl(list, u, v, y0, h, rt, rb, seg, col, rect = null, k = 1, open = false) {
  return add(list, new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), col, rect, M(u, y0 + h / 2, v), k);
}
/** Horizontal cylinder centred at (u, y, v), running along 'u' or 'v'. */
function hcyl(list, u, y, v, len, r, seg, along, col, k = 1) {
  return add(list, new THREE.CylinderGeometry(r, r, len, seg), col, null, M(u, y, v, along === 'u' ? Math.PI / 2 : 0, Math.PI / 2), k);
}
const LATHE = {};
function lathe(list, key, pts, seg, u, y, v, col, rect = null, ry = 0, rx = 0, k = 1) {
  let base = LATHE[key + '|' + seg];
  if (!base) base = LATHE[key + '|' + seg] = new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg);
  return add(list, base.clone(), col, rect, M(u, y, v, ry, rx), k);
}
function quad4(list, a, b, c, d, rect, col = '#ffffff', k = 1) {
  const P = [a, b, c, d].map(p => new THREE.Vector3(-p[0], p[1], p[2]));
  const n = _v1.subVectors(P[1], P[0]).cross(_v2.subVectors(P[3], P[0])).normalize();
  const r = rect || { u0: WU, u1: WU, v0: WV, v1: WV };
  const UV = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
  const pos = [], nor = [], uv = [];
  for (const i of [0, 1, 2, 0, 2, 3]) { pos.push(P[i].x, P[i].y, P[i].z); nor.push(n.x, n.y, n.z); uv.push(UV[i][0], UV[i][1]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  setCol(g, col, k); list.push(g); return g;
}
/** Upright picture centred at (cu, cy, cv) facing the local direction (nu, nv); tilt leans the top away from the viewer. */
function vquad(list, cu, cy, cv, nu, nv, w, h, rect, col = '#ffffff', k = 1, tilt = 0) {
  const ru = -nv, rv = nu, hw = w / 2, hh = h / 2, ct = Math.cos(tilt), st = Math.sin(tilt);
  const P = (a, b) => [cu + ru * a - nu * st * b, cy + ct * b, cv + rv * a - nv * st * b];
  return quad4(list, P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh), rect, col, k);
}
/** Flat picture facing up at height y, the top of the picture toward local (tu, tv). down = true → faces down. */
function hquad(list, cu, y, cv, tu, tv, w, h, rect, col = '#ffffff', k = 1, down = false) {
  const ru = tv * (down ? -1 : 1), rv = -tu * (down ? -1 : 1), hw = w / 2, hh = h / 2;
  const P = (a, b) => [cu + ru * a + tu * b, y, cv + rv * a + tv * b];
  return quad4(list, P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh), rect, col, k);
}
/** Rounded rectangle outline (local [u, v] points). */
function rrPts(cu, cv, A, B, r, seg = 5) {
  r = Math.max(0, Math.min(r, A - 1e-3, B - 1e-3));
  const out = [], C = [[cu + A - r, cv + B - r, 0], [cu - A + r, cv + B - r, Math.PI / 2], [cu - A + r, cv - B + r, Math.PI], [cu + A - r, cv - B + r, Math.PI * 1.5]];
  for (const [x, y, a0] of C) {
    if (r < 1e-3) { out.push([x, y]); continue; }
    for (let i = 0; i <= seg; i++) { const a = a0 + i / seg * Math.PI / 2; out.push([x + r * Math.cos(a), y + r * Math.sin(a)]); }
  }
  return out;
}
/** Extruded outline (optional hole) from y0 up h. rect → planar uv (length along v). */
function extr(list, outer, hole, y0, h, col, rect = null, k = 1) {
  const sh = new THREE.Shape(outer.map(([u, v]) => new THREE.Vector2(-u, -v)));
  if (hole) sh.holes.push(new THREE.Path(hole.map(([u, v]) => new THREE.Vector2(-u, -v))));
  let g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  const pos = g.attributes.position, uv = g.attributes.uv, n = pos.count;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < n; i++) { const x = pos.getX(i), z = pos.getZ(i); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (let i = 0; i < n; i++) uv.setXY(i, (pos.getZ(i) - z0) / Math.max(1e-6, z1 - z0), (pos.getX(i) - x0) / Math.max(1e-6, x1 - x0));
  return add(list, g, col, rect, null, k);
}

// ── sushi base geometries (plate-local: plate base at y = 0, long axis of the pieces along object X) ──
const GEO = {};
function buildBaseGeos() {
  // plate: profile bottom centre → foot → rim → top centre (so every face points outward)
  const prof = [[0, 0.004], [0.044, 0.004], [0.046, 0], [0.056, 0], [0.058, 0.004], [0.082, 0.016], [0.087, 0.021], [0.083, 0.023], [0.066, 0.012], [0, 0.0095]];
  GEO.plate = fin(new THREE.LatheGeometry(prof.map(([r, h]) => new THREE.Vector2(r, h)), 20), '#ffffff', CL.plateTex);
  GEO.plateS = fin(new THREE.LatheGeometry([[0, 0.003], [0.056, 0.003], [0.084, 0.017], [0.08, 0.019], [0, 0.009]].map(([r, h]) => new THREE.Vector2(r, h)), 12), '#ffffff', CL.plateTex);
  // rice: two oval mounds
  const rice = [];
  for (const z of [-0.022, 0.022]) { const g = new THREE.SphereGeometry(1, 9, 5); g.scale(0.031, 0.0145, 0.0148); g.translate(0, 0.0215, z); rice.push(fin(g, '#f7f5ee', null)); }
  GEO.rice = mergeGeometries(rice, false);
  // topping: two draped slabs
  const top = [];
  for (const z of [-0.022, 0.022]) {
    const g = new THREE.BoxGeometry(0.078, 0.0075, 0.036, 4, 1, 1);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) - 7.5 * x * x); }
    g.translate(0, 0.0365, z); g.computeVertexNormals(); top.push(fin(g, '#ffffff', CL.grain));
  }
  GEO.top = mergeGeometries(top, false);
  // gunkan: nori cylinder (dark sides) with a roe top
  const gun = [];
  for (const z of [-0.024, 0.024]) {
    const g = fin(new THREE.CylinderGeometry(0.023, 0.023, 0.032, 10, 1, false), '#ffffff', CL.roe);
    g.translate(0, 0.0095 + 0.016, z);
    const nr = g.attributes.normal, col = g.attributes.color, uv = g.attributes.uv;
    for (let i = 0; i < nr.count; i++) if (nr.getY(i) < 0.5) { col.setXYZ(i, 0.09, 0.11, 0.08); uv.setXY(i, WU, WV); }
    gun.push(g);
  }
  GEO.gun = mergeGeometries(gun, false);
  GEO.slat = fin(new THREE.BoxGeometry(0.062, 0.011, 0.25), '#a9b3bb', null);
  // shade the slat ends a little darker (reads as the crescent overlap)
  const sc = GEO.slat.attributes.color, sp = GEO.slat.attributes.position;
  for (let i = 0; i < sp.count; i++) if (Math.abs(sp.getZ(i)) > 0.12) sc.setXYZ(i, 0.5, 0.55, 0.6);
}
/** A plate of sushi as static geometry (display case, booth tables, kitchen tray). */
function plateStatic(list, u, y, v, ang, ni) {
  const n = NETA[ni % NETA.length];
  addG(list, GEO.plate, PLATES[n.pl].c, M(u, y, v, ang));
  if (n.k === 'g') addG(list, GEO.gun, n.c, M(u, y, v, ang));
  else { addG(list, GEO.rice, '#ffffff', M(u, y, v, ang)); addG(list, GEO.top, n.c, M(u, y, v, ang)); }
}

// ═════════════════════════════════════════ the belt path ═════════════════════════════════════════
function makePath(cu, cv, A, B, r) {
  const segs = [], L = (u0, v0, u1, v1) => segs.push({ t: 0, u0, v0, du: u1 - u0, dv: v1 - v0, len: Math.hypot(u1 - u0, v1 - v0) });
  const Arc = (cx, cy, a0) => segs.push({ t: 1, cx, cy, a0, len: r * Math.PI / 2 });
  L(cu + A, cv - B + r, cu + A, cv + B - r); Arc(cu + A - r, cv + B - r, 0);
  L(cu + A - r, cv + B, cu - A + r, cv + B); Arc(cu - A + r, cv + B - r, Math.PI / 2);
  L(cu - A, cv + B - r, cu - A, cv - B + r); Arc(cu - A + r, cv - B + r, Math.PI);
  L(cu - A + r, cv - B, cu + A - r, cv - B); Arc(cu + A - r, cv - B + r, Math.PI * 1.5);
  let P = 0; for (const s of segs) { s.s0 = P; P += s.len; }
  return { segs, P, r };
}
const _pt = { u: 0, v: 0, tu: 0, tv: 0 };
function pathAt(path, s) {
  s = ((s % path.P) + path.P) % path.P;
  const segs = path.segs; let k = 0;
  while (k < segs.length - 1 && s > segs[k].s0 + segs[k].len) k++;
  const g = segs[k], f = (s - g.s0) / g.len;
  if (g.t === 0) { _pt.u = g.u0 + g.du * f; _pt.v = g.v0 + g.dv * f; _pt.tu = g.du / g.len; _pt.tv = g.dv / g.len; }
  else { const a = g.a0 + f * Math.PI / 2; _pt.u = g.cx + path.r * Math.cos(a); _pt.v = g.cy + path.r * Math.sin(a); _pt.tu = -Math.sin(a); _pt.tv = Math.cos(a); }
  return _pt;
}

// ═════════════════════════════════════════ build ═════════════════════════════════════════
function findRoom() { return (layout.ROOMS || []).find(r => r && r.kind === KIND && r.door && !(r.data && r.data.custom)) || null; }

function cleanup() {
  if (!S) return;
  for (const c of S.cols) try { layout.removeCollider(c); } catch (e) { /* ignore */ }
  for (const s of S.spots) try { layout.removeSpot(s); } catch (e) { /* ignore */ }
  for (const h of S.peds) try { peds.removeStatic?.(h); } catch (e) { /* ignore */ }
  for (const m of S.meshes) { if (m.parent) m.parent.remove(m); m.geometry && m.geometry.dispose(); }
  S = null;
}

function build(room) {
  const t0 = performance.now();
  const LOW = !!(G.quality && G.quality.level === 'low');
  const group = rooms.group(room);
  const b = rooms.bounds(room), H = room.h || 3.2;
  const u0 = b.u0, u1 = b.u1, v0 = b.v0, v1 = b.v1;
  const uc = (u0 + u1) / 2, Wh = (u1 - u0) / 2, D = v1 - v0;
  const org = rooms.toWorld(room, 0, 0, {}), yaw = rooms.yawIn(room);
  const ex = rooms.toWorld(room, 1, 0, {}), ez = rooms.toWorld(room, 0, 1, {});
  const R = { x: ex.x - org.x, z: ex.z - org.z }, F = { x: ez.x - org.x, z: ez.z - org.z };
  const wyaw = (du, dv) => Math.atan2(R.x * du + F.x * dv, R.z * du + F.z * dv);
  S = { room, group, meshes: [], cols: [], spots: [], peds: [], plates: [], off: 0 };
  const L = { main: [], bright: [], glass: [] };
  const Lm = L.main, Lb = L.bright, Lg = L.glass;
  const r = rng(733);

  // collision helpers (local rect → world AABB)
  const solid = (a0, a1, c0, c1, h) => {
    const p = rooms.toWorld(room, a0, c0, {}), q = rooms.toWorld(room, a1, c1, {});
    S.cols.push(layout.addBox(Math.min(p.x, q.x), Math.min(p.z, q.z), Math.max(p.x, q.x), Math.max(p.z, q.z), h, 'furniture'));
  };
  const circ = (u, v, rr, h) => { const p = rooms.toWorld(room, u, v, {}); S.cols.push(layout.addCircle(p.x, p.z, rr, h, 'furniture')); };
  const person = (u, v, du, dv, opts) => {
    const p = rooms.toWorld(room, u, v, {}); let h = null;
    try { h = peds.spawnStatic?.(p.x, p.z, wyaw(du, dv), { y: room.y, ...opts }) || null; } catch (e) { h = null; }
    if (h) S.peds.push(h);
    return h;
  };
  const spot = (u, v, du, dv, data) => {
    const p = rooms.toWorld(room, u, v, {});
    const s = layout.addSpot({ kind: 'sushi-seat', room: room.id, x: p.x, z: p.z, y: room.y, yaw: wyaw(du, dv), r: 0.9, label: 'Eat sushi', jp: '寿司', data });
    S.spots.push(s); return s;
  };

  // ── plan ──
  const hwI = Math.max(1.2, Math.min(1.6, Wh - 2.1));            // island half width (outer counter edge)
  const vI0 = v0 + Math.min(2.6, Math.max(1.9, D * 0.21));          // island front end (toward the door)
  const bv0 = v1 - 1.85;                                            // booths start
  const vI1 = Math.max(vI0 + 3.5, bv0 - 1.35);                      // island back end
  const vc = (vI0 + vI1) / 2, hl = (vI1 - vI0) / 2, Li = vI1 - vI0;
  const A = hwI - 0.5, B = hl - 0.5, RC = 0.4;                      // belt centre line (rounded rect)
  const rrO = d => rrPts(uc, vc, A + d, B + d, RC + d);
  const STOOL_D = hwI + 0.3;                                        // stool centre distance from the island axis
  const nSt = Math.max(3, Math.floor((Li - 0.9) / 0.62) + 1), st0 = vc - (nSt - 1) * 0.62 / 2;
  const stoolV = i => st0 + i * 0.62;
  const RED = '#a82a24', STEEL = '#b9c0c6', STEEL_D = '#8c949b', WOOD_D = '#5c3c24', WOOD_L = '#d8b890';

  // ── floor: slate band round the island (under the stools), kitchen mat, entrance mat ──
  {
    const band = 0.62, segL = 0.62;
    for (const s of [-1, 1]) {
      const n = Math.max(1, Math.round((Li + band * 2) / segL)), len = (Li + band * 2) / n;
      for (let i = 0; i < n; i++) hquad(Lm, uc + s * (hwI + band / 2), 0.004, vI0 - band + len * (i + 0.5), 0, 1, band, len - 0.006, CL.slate, '#ffffff');
    }
    for (const vv of [vI0 - band / 2, vI1 + band / 2]) {
      const n = Math.max(1, Math.round(hwI * 2 / segL)), len = hwI * 2 / n;
      for (let i = 0; i < n; i++) hquad(Lm, uc - hwI + len * (i + 0.5), 0.004, vv, 0, 1, len - 0.006, band, CL.slate, '#ffffff');
    }
    box(Lm, -0.78, 0.78, 0, 0.01, v0 + 0.08, v0 + 1.05, '#24252a');
    hquad(Lm, 0, 0.0112, v0 + 0.565, 0, 1, 1.5, 0.92, CL.mat, '#ffffff');
  }

  // ── island: counter, belt track, rails, ledge, kitchen ──
  extr(Lm, rrPts(uc, vc, hwI, hl, 0), rrO(0.16), 0.80, 0.042, WOOD_L, CL.woodL);           // customer counter top
  extr(Lm, rrO(0.13), rrO(-0.13), 0.60, BELT_Y - 0.012 - 0.60, '#25292e');                     // belt track
  extr(Lm, rrO(0.16), rrO(0.13), 0.60, 0.29, STEEL, null, 1.05);                               // outer rail
  extr(Lm, rrO(-0.13), rrO(-0.16), 0.60, 0.29, STEEL, null, 1.05);                             // inner rail
  extr(Lm, rrO(-0.16), rrO(-0.345), 0.85, 0.025, STEEL);                                       // chef-side ledge
  extr(Lm, rrO(-0.325), rrO(-0.345), 0, 0.85, STEEL_D);                                        // kitchen-side apron
  extr(Lm, rrO(-0.345), null, 0.0, 0.014, '#ffffff', CL.rubber);                               // kitchen floor mat
  // outer panels (recessed for knees), plinth, foot rail
  const pI = hwI - 0.22;
  for (const s of [-1, 1]) {
    box(Lm, uc + s * (pI - 0.03), uc + s * pI, 0.1, 0.8, vI0 + 0.19, vI1 - 0.19, '#ffffff', CL.slats);
    box(Lm, uc + s * (pI - 0.05), uc + s * (pI - 0.02), 0, 0.1, vI0 + 0.19, vI1 - 0.19, '#2a2420');
    hcyl(Lm, uc + s * (hwI - 0.1), 0.2, vc, Li - 0.6, 0.016, 8, 'v', STEEL, 1.1);
    for (const f of [-0.42, 0, 0.42]) box(Lm, uc + s * (pI - 0.01), uc + s * (hwI - 0.1), 0.19, 0.21, vc + f * Li - 0.015, vc + f * Li + 0.015, STEEL);
  }
  for (const e of [-1, 1]) {
    const vv = vc + e * (hl - 0.21);
    box(Lm, uc - pI, uc + pI, 0.1, 0.8, vv - 0.015, vv + 0.015, '#ffffff', CL.slats);
    box(Lm, uc - pI + 0.02, uc + pI - 0.02, 0, 0.1, vv - 0.035 * e - 0.01, vv - 0.035 * e + 0.01, '#2a2420');
  }
  vquad(Lm, uc, 0.46, vI0 + 0.19 - 0.003, 0, -1, 1.5, 0.44, CL.logo, '#ffffff', 1.1);           // logo on the island end
  // stools + collision
  const stoolTop = 0.62;
  for (const s of [-1, 1]) for (let i = 0; i < nSt; i++) {
    const su = uc + s * STOOL_D, sv = stoolV(i);
    cyl(Lm, su, sv, 0, 0.03, 0.2, 0.21, 12, '#2c2c2e');
    cyl(Lm, su, sv, 0.03, 0.5, 0.032, 0.036, 8, STEEL, null, 1.1);
    cyl(Lm, su, sv, 0.25, 0.018, 0.15, 0.15, 12, STEEL, null, 1.0, true);
    cyl(Lm, su, sv, 0.53, 0.02, 0.17, 0.17, 12, '#3a3a3c');
    cyl(Lm, su, sv, 0.55, stoolTop - 0.55, 0.175, 0.18, 14, RED);
    circ(su, sv, 0.2, stoolTop);
  }
  solid(uc - hwI, uc + hwI, vI0, vI1, 1.0);

  // ── the kitchen inside the loop ──
  const Ak = A - 0.345, Bk = B - 0.345;
  {
    // prep bench along the left inner side, neta case + cutting board + rice tub on it
    const bu0 = uc - Ak + 0.02, bu1 = uc - 0.27, bva = vc - Math.min(1.9, Bk - 0.6), bvb = vc + Math.min(1.5, Bk - 0.8);
    box(Lm, bu0, bu1, 0, 0.86, bva, bvb, STEEL_D);
    box(Lm, bu0 - 0.005, bu1 + 0.01, 0.86, 0.885, bva - 0.01, bvb + 0.01, STEEL, null, 1.1);
    for (let vv = bva + 0.45; vv < bvb - 0.2; vv += 0.6) box(Lm, bu1 + 0.0, bu1 + 0.012, 0.42, 0.44, vv - 0.1, vv + 0.1, '#5a5e62');
    const nc0 = bva + 0.15, nc1 = Math.min(bvb - 1.0, bva + 1.6);
    box(Lm, bu0 + 0.02, bu0 + 0.27, 0.885, 0.92, nc0, nc1, '#3a3e42');
    box(Lg, bu0 + 0.02, bu0 + 0.27, 0.92, 1.14, nc0, nc1, '#ffffff');
    box(Lb, bu0 + 0.03, bu0 + 0.26, 1.13, 1.14, nc0 + 0.02, nc1 - 0.02, '#fff6e6', null, 0.9);
    const fishC = ['#b81f2e', '#f4874c', '#f2f0ea', '#f4d04a', '#c8434a', '#f6a284', '#e8a0a6', '#d8c8b0'];
    let fv = nc0 + 0.05, fi = 0;
    while (fv < nc1 - 0.14) { const w = 0.1 + r() * 0.06; box(Lm, bu0 + 0.07, bu0 + 0.22, 0.92, 0.96 + r() * 0.02, fv, fv + w, fishC[fi++ % fishC.length]); hquad(Lm, bu0 + 0.145, 0.921, fv + w / 2, 0, 1, 0.16, w + 0.02, null, '#2f8a46'); fv += w + 0.03; }
    box(Lm, bu0 + 0.32, bu1 - 0.02, 0.885, 0.91, bvb - 0.95, bvb - 0.5, '#ffffff', CL.woodL);
    box(Lm, bu0 + 0.36, bu0 + 0.38, 0.91, 0.915, bvb - 0.9, bvb - 0.62, '#dfe4e8', null, 1.2);
    lathe(Lm, 'tub', [[0, 0], [0.2, 0], [0.22, 0.11], [0.205, 0.115], [0.19, 0.03], [0, 0.03]], 18, (bu0 + bu1) / 2 + 0.03, 0.885, bvb - 0.25, '#c89a62', null);
    cyl(Lm, (bu0 + bu1) / 2 + 0.03, bvb - 0.25, 0.885 + 0.03, 0.06, 0.19, 0.19, 18, '#f6f4ec');
    for (const yy of [0.915, 0.965]) cyl(Lm, (bu0 + bu1) / 2 + 0.03, bvb - 0.25, yy, 0.012, 0.213, 0.211, 18, '#b0713a', null, 1, true);
    // plate shelf along the right inner side: stacks of clean plates by colour + a tray of fresh plates
    const pu0 = uc + 0.34, pu1 = uc + Ak - 0.02, pva = vc - Math.min(0.7, Bk - 0.9), pvb = vc + Math.min(1.9, Bk - 0.6);
    box(Lm, pu0, pu1, 0, 0.8, pva, pvb, STEEL_D);
    box(Lm, pu0 - 0.01, pu1 + 0.005, 0.8, 0.825, pva - 0.01, pvb + 0.01, STEEL, null, 1.1);
    if (!LOW) {
      let k = 0;
      for (let vv = pva + 0.6; vv < pvb - 0.08; vv += 0.2, k++) {
        const col = PLATES[k % 5].c, hN = 3 + (k * 7) % 4;
        for (let j = 0; j < hN; j++) cyl(Lm, (pu0 + pu1) / 2 + 0.02, vv, 0.825 + j * 0.022, 0.02, 0.086, 0.07, 12, col, null, j % 2 ? 0.86 : 1);
      }
      for (let j = 0; j < 3; j++) plateStatic(Lm, (pu0 + pu1) / 2 + 0.02, 0.825, pva + 0.1 + j * 0.18, Math.PI / 2, j * 3 + 1);
    }
    // rice cooker on a stand + soup pot at the front end, hand sink at the back end
    const cv0 = vc - Bk + 0.35;
    box(Lm, uc + 0.1, uc + Ak - 0.05, 0, 0.5, cv0 - 0.22, cv0 + 0.22, STEEL_D);
    cyl(Lm, uc + 0.38, cv0, 0.5, 0.3, 0.19, 0.19, 16, '#d8dde0', null, 1.05);
    lathe(Lm, 'lid', [[0, 0.06], [0.19, 0.0], [0.195, 0.01], [0.0, 0.07]].reverse(), 16, uc + 0.38, 0.8, cv0, '#c8cdd0');
    cyl(Lm, uc + 0.38, cv0, 0.86, 0.03, 0.025, 0.025, 8, '#222222');
    box(Lm, uc + 0.14, uc + 0.17, 0.62, 0.66, cv0 - 0.05, cv0 + 0.05, '#222222');
    cyl(Lm, uc - 0.35, cv0 + 0.05, 0, 0.62, 0.17, 0.17, 12, STEEL_D);
    cyl(Lm, uc - 0.35, cv0 + 0.05, 0.62, 0.22, 0.16, 0.15, 14, '#9aa2a8');
    cyl(Lm, uc - 0.35, cv0 + 0.05, 0.835, 0.006, 0.145, 0.145, 14, '#c8a060');
    const sv0 = vc + Bk - 0.32;
    box(Lm, uc - 0.3, uc + 0.36, 0, 0.84, sv0 - 0.2, sv0 + 0.2, STEEL_D);
    box(Lm, uc - 0.26, uc + 0.32, 0.84, 0.85, sv0 - 0.16, sv0 + 0.16, '#1e2226');
    cyl(Lm, uc + 0.03, sv0 + 0.15, 0.85, 0.22, 0.012, 0.012, 8, STEEL, null, 1.2);
    hcyl(Lm, uc + 0.03, 1.06, sv0 + 0.1, 0.1, 0.01, 6, 'v', STEEL, 1.2);
  }

  // ── seat props on the counter ledge (every seat / every pair of seats) ──
  const ledge = A + 0.16;                                             // inner edge of the customer counter (from the axis)
  const CUP = [[0, 0.002], [0.025, 0.002], [0.027, 0], [0.031, 0.006], [0.033, 0.07], [0.03, 0.072], [0.028, 0.012], [0, 0.01]];
  const SOY = [[0, 0], [0.024, 0], [0.025, 0.058], [0.017, 0.082], [0.009, 0.096], [0.009, 0.108], [0, 0.108]];
  const custL = Math.min(nSt - 2, 5), custR = Math.min(nSt - 2, 7), spotL = 1, spotR = Math.min(2, nSt - 1);
  for (const s of [-1, 1]) {
    const U = d => uc + s * d;
    for (let i = 0; i < nSt; i += 2) {
      const vm = (stoolV(i) + stoolV(Math.min(i + 1, nSt - 1))) / 2;
      // hot-water tap on the rail between the pair
      box(Lm, U(ledge + 0.005), U(ledge + 0.06), 0.842, 0.94, vm - 0.035, vm + 0.035, STEEL, null, 1.1);
      box(Lm, U(ledge + 0.06), U(ledge + 0.085), 0.9, 0.915, vm - 0.008, vm + 0.008, STEEL, null, 1.1);
      box(Lm, U(ledge + 0.015), U(ledge + 0.05), 0.94, 0.955, vm - 0.02, vm + 0.02, '#1a1a1a');
      // ordering tablet over the belt, facing the pair
      cyl(Lm, U(A), vm, 0.89, 0.28, 0.008, 0.01, 6, '#2a2a2c');
      boxR(Lm, U(A + 0.015), 1.24, vm, 0.012, 0.15, 0.22, 0, s * 0.3, '#1c1c1e');
      vquad(Lb, U(A + 0.024), 1.24, vm, s, 0, 0.2, 0.13, CL.tablet, '#ffffff', 1.0, 0.3);
      if (LOW) continue;
      // cup tray + upside-down cups, tea powder, soy, ginger box, chopsticks box
      box(Lm, U(ledge + 0.1), U(ledge + 0.24), 0.842, 0.852, vm + 0.05, vm + 0.21, '#2a1a12');
      lathe(Lm, 'cup', CUP, 10, U(ledge + 0.135), 0.852 + 0.072, vm + 0.09, '#e9e2d2', null, 0, Math.PI);
      lathe(Lm, 'cup', CUP, 10, U(ledge + 0.135), 0.852 + 0.072 + 0.03, vm + 0.09, '#e9e2d2', null, 0, Math.PI);
      lathe(Lm, 'cup', CUP, 10, U(ledge + 0.2), 0.852 + 0.072, vm + 0.16, '#3a5a4a', null, 0, Math.PI);
      cyl(Lm, U(ledge + 0.12), vm - 0.08, 0.842, 0.09, 0.028, 0.028, 10, '#2f7a46');
      cyl(Lm, U(ledge + 0.12), vm - 0.08, 0.932, 0.012, 0.03, 0.03, 10, '#d8d8d0');
      lathe(Lm, 'soy', SOY, 10, U(ledge + 0.06), 0.842, vm - 0.17, '#3a1a10');
      cyl(Lm, U(ledge + 0.06), vm - 0.17, 0.95, 0.018, 0.012, 0.012, 8, '#c8281e');
      box(Lm, U(ledge + 0.16), U(ledge + 0.25), 0.842, 0.92, vm - 0.24, vm - 0.15, '#1c1c1c');
      box(Lm, U(ledge + 0.155), U(ledge + 0.255), 0.92, 0.935, vm - 0.245, vm - 0.145, '#b8281e');
      box(Lm, U(ledge + 0.26), U(ledge + 0.33), 0.842, 0.91, vm - 0.1, vm + 0.1, '#ffffff', CL.woodD);
    }
    if (LOW) continue;
    // per seat: a cup of tea, finished plate stacks where someone has eaten
    for (let i = 0; i < nSt; i++) {
      const sv = stoolV(i), busy = (s < 0 && i === custL) || (s > 0 && i === custR), spotSeat = (s < 0 && i === spotL) || (s > 0 && i === spotR);
      if (busy || spotSeat || r() < 0.3) {
        lathe(Lm, 'cup', CUP, 10, U(hwI - 0.1), 0.842, sv - 0.08, '#e9e2d2');
        cyl(Lm, U(hwI - 0.1), sv - 0.08, 0.842 + 0.06, 0.002, 0.029, 0.029, 10, '#7a9a3a');
      }
      const nP = busy ? 4 + (i % 3) : (!spotSeat && r() < 0.28 ? 1 + Math.floor(r() * 4) : 0);
      for (let j = 0; j < nP; j++) addG(Lm, GEO.plateS, PLATES[Math.floor(r() * 5)].c, M(U(hwI - 0.16), 0.842 + j * 0.0125, sv + 0.1, 0));
    }
  }

  // ── canopy over the kitchen: lights, hanging menu tags, price board ──
  const cA = A - 0.12, cB = B - 0.22, cy0 = 2.5;
  box(Lm, uc - cA, uc + cA, cy0, H, vc - cB, vc + cB, '#ffffff', CL.woodD);
  box(Lb, uc - cA + 0.18, uc + cA - 0.18, cy0 - 0.02, cy0, vc - cB + 0.2, vc + cB - 0.2, '#f6ead2', null, 0.8); // diffuser: at 1.15 it burned to a flat white slab
  for (const s of [-1, 1]) vquad(Lm, uc + s * (cA + 0.006), 2.29, vc, s, 0, cB * 2 - 0.08, 0.42, s < 0 ? CL.tagsL : CL.tagsR, '#ffffff', 1.1);
  for (const s of [-1, 1]) box(Lm, uc + s * (cA + 0.004), uc + s * (cA + 0.02), 2.49, 2.51, vc - cB, vc + cB, '#2a1a10');
  vquad(Lm, uc, 2.84, vc - cB - 0.006, 0, -1, cA * 2 - 0.12, (cA * 2 - 0.12) * 112 / 512, CL.price, '#ffffff', 1.15);
  vquad(Lm, uc, 2.84, vc + cB + 0.006, 0, 1, cA * 2 - 0.12, (cA * 2 - 0.12) * 112 / 512, CL.price, '#ffffff', 1.0);

  // ── walls: dado, menu board, prints, signs ──
  for (const s of [-1, 1]) {
    const wu = s < 0 ? u0 : u1;
    box(Lm, wu, wu - s * 0.025, 0, 0.95, v0 + 0.02, v1, '#ffffff', CL.woodD);
    box(Lm, wu, wu - s * 0.045, 0.95, 0.99, v0 + 0.02, v1, '#3a2414');
  }
  box(Lm, u0, u1, 0, 0.95, v1 - 0.025, v1, '#ffffff', CL.woodD);
  box(Lm, u0, u1, 0.95, 0.99, v1 - 0.045, v1, '#3a2414');
  // left wall (faces +u)
  const mv0 = vI0 + 0.35, mw = Math.min(2.5, Li * 0.4);
  box(Lm, u0, u0 + 0.05, 1.28, 2.34, mv0, mv0 + mw, '#3a2414');
  vquad(Lm, u0 + 0.052, 1.81, mv0 + mw / 2, 1, 0, mw - 0.1, (mw - 0.1) * 200 / 500, CL.menu, '#ffffff', 1.25);
  for (const f of [0.25, 0.75]) { box(Lm, u0, u0 + 0.3, 2.5, 2.52, mv0 + mw * f - 0.01, mv0 + mw * f + 0.01, '#1a1a1a'); cyl(Lm, u0 + 0.3, mv0 + mw * f, 2.42, 0.1, 0.04, 0.035, 8, '#1a1a1a'); }
  const pv0 = vI0 + 0.35 + mw + 0.45;
  if (pv0 + 0.9 < vI1 + 0.4) { box(Lm, u0, u0 + 0.035, 1.35, 2.27, pv0, pv0 + 0.92, '#141414'); vquad(Lm, u0 + 0.037, 1.81, pv0 + 0.46, 1, 0, 0.8, 0.8, CL.whirlP, '#ffffff', 1.05); }
  box(Lm, u0, u0 + 0.04, 2.24, 2.6, vI1 - 0.55, vI1 - 0.19, '#5a3a22');
  vquad(Lm, u0 + 0.042, 2.42, vI1 - 0.37, 1, 0, 0.34, 0.34, CL.clock, '#ffffff', 1.1);
  const scv = (vI1 + bv0) / 2;
  vquad(Lm, u0 + 0.012, 1.72, scv, 1, 0, 0.34, 1.02, CL.scroll, '#ffffff', 1.05);
  hcyl(Lm, u0 + 0.025, 2.24, scv, 0.42, 0.012, 6, 'v', '#2a1a10'); hcyl(Lm, u0 + 0.025, 1.2, scv, 0.42, 0.014, 6, 'v', '#2a1a10');
  // reception kiosk + small price chart above it (front zone, left wall)
  const kv = v0 + 0.95;
  box(Lm, u0, u0 + 0.38, 0, 1.0, kv, kv + 0.46, '#e6e9ec');
  box(Lm, u0, u0 + 0.3, 1.0, 1.42, kv + 0.02, kv + 0.44, '#d4d8dc');
  vquad(Lb, u0 + 0.305, 1.2, kv + 0.23, 1, 0, 0.32, 0.38, CL.ticket, '#ffffff', 1.0, 0.18);
  box(Lm, u0 + 0.38, u0 + 0.385, 0.62, 0.66, kv + 0.12, kv + 0.34, '#1a1a1a');
  vquad(Lm, u0 + 0.012, 1.72, kv + 0.23, 1, 0, 0.82, 0.82 * 112 / 512, CL.price, '#ffffff', 1.0);
  solid(u0, u0 + 0.4, kv, kv + 0.46, 1.42);
  // right wall (faces −u)
  vquad(Lm, u1 - 0.012, 1.72, vI0 - 0.25, -1, 0, 0.62, 0.62 * 72 / 256, CL.teaSign, '#ffffff', 1.05);
  const fpv = vI0 + 0.4, fpw = Math.min(2.0, Li * 0.32);
  box(Lm, u1 - 0.035, u1, 1.3, 2.22, fpv, fpv + fpw, '#22406e');
  vquad(Lm, u1 - 0.037, 1.76, fpv + fpw / 2, -1, 0, fpw - 0.08, (fpw - 0.08) * 160 / 384, CL.fishP, '#ffffff', 1.05);
  const spv = fpv + fpw + 0.5;
  if (spv + 0.8 < vI1 + 0.4) { box(Lm, u1 - 0.035, u1, 1.45, 2.13, spv, spv + 0.86, '#1a1a1a'); vquad(Lm, u1 - 0.037, 1.79, spv + 0.43, -1, 0, 0.78, 0.585, CL.sunP, '#ffffff', 1.05); }
  vquad(Lm, u1 - 0.012, 1.65, vI1 - 0.2, -1, 0, 0.5, 0.5 * 64 / 192, CL.check, '#ffffff', 1.05);

  // ── back wall: kitchen pass with noren, plaque; drinks fridge; plate cart ──
  {
    const pw = 0.62;
    vquad(Lm, uc, 1.03, v1 - 0.028, 0, -1, pw * 2, 2.06, CL.corridor, '#ffffff', 1.0);
    for (const s of [-1, 1]) box(Lm, uc + s * pw, uc + s * (pw + 0.08), 0, 2.12, v1 - 0.12, v1, '#3a2414');
    box(Lm, uc - pw - 0.08, uc + pw + 0.08, 2.06, 2.16, v1 - 0.12, v1, '#3a2414');
    hcyl(Lm, uc, 2.03, v1 - 0.1, pw * 2 + 0.1, 0.012, 6, 'u', '#2a1a10');
    const half = (k) => sub(CL.noren, k * 0.5, 0, k * 0.5 + 0.5, 1);
    vquad(Lm, uc - pw / 2 - 0.006, 1.52, v1 - 0.105, 0, -1, pw - 0.02, 0.98, half(0), '#ffffff', 1.05);
    vquad(Lm, uc + pw / 2 + 0.006, 1.52, v1 - 0.11, 0, -1, pw - 0.02, 0.98, half(1), '#ffffff', 1.05);
    box(Lm, uc - 0.68, uc + 0.68, 2.27, 2.63, v1 - 0.05, v1, '#2a1a10');
    vquad(Lm, uc, 2.45, v1 - 0.052, 0, -1, 1.28, 0.32, CL.plaque, '#ffffff', 1.1);
    // drinks fridge (left of the pass)
    const fu1 = uc - pw - 0.14, fu0 = Math.max(u0 + 1.62, fu1 - 0.78);
    if (fu1 - fu0 > 0.45) {
      box(Lm, fu0, fu1, 0, 1.86, v1 - 0.64, v1 - 0.02, '#e2e6e8');
      vquad(Lb, (fu0 + fu1) / 2, 1.0, v1 - 0.645, 0, -1, fu1 - fu0 - 0.1, 1.5, CL.fridge, '#ffffff', 1.0);
      box(Lg, fu0 + 0.03, fu1 - 0.03, 0.22, 1.78, v1 - 0.665, v1 - 0.655, '#ffffff');
      box(Lm, fu1 - 0.07, fu1 - 0.05, 0.7, 1.3, v1 - 0.7, v1 - 0.665, STEEL, null, 1.1);
      box(Lm, fu0, fu1, 1.62, 1.86, v1 - 0.648, v1 - 0.64, '#24527a');
      solid(fu0, fu1, v1 - 0.7, v1, 1.86);
    }
    // plate cart (right of the pass)
    const cu0 = uc + pw + 0.16, cu1 = Math.min(u1 - 1.62, cu0 + 0.8);
    if (cu1 - cu0 > 0.45) {
      for (const yy of [0.12, 0.55, 0.98]) box(Lm, cu0, cu1, yy, yy + 0.025, v1 - 0.5, v1 - 0.06, STEEL, null, 1.05);
      for (const uu of [cu0 + 0.02, cu1 - 0.02]) for (const vv of [v1 - 0.48, v1 - 0.08]) box(Lm, uu - 0.012, uu + 0.012, 0, 1.06, vv - 0.012, vv + 0.012, STEEL_D);
      if (!LOW) {
        let k = 0;
        for (const yy of [0.145, 0.575]) for (let uu = cu0 + 0.13; uu < cu1 - 0.1; uu += 0.2, k++) {
          const n = 4 + (k % 4);
          for (let j = 0; j < n; j++) cyl(Lm, uu, v1 - 0.28, yy + j * 0.022, 0.02, 0.086, 0.07, 12, PLATES[k % 5].c, null, j % 2 ? 0.86 : 1);
        }
        for (let uu = cu0 + 0.13; uu < cu1 - 0.1; uu += 0.22) lathe(Lm, 'bowl', [[0, 0], [0.04, 0], [0.06, 0.05], [0.055, 0.052], [0, 0.012]], 12, uu, 1.005, v1 - 0.28, '#7a1e18');
      }
      solid(cu0, cu1, v1 - 0.52, v1, 1.06);
    }
  }

  // ── booths at the back ──
  const booths = [];
  for (const s of [-1, 1]) {
    const wu = s < 0 ? u0 : u1, U = (a, c) => [wu - s * a, wu - s * c];   // a, c = distance from the side wall
    const lenB = 1.55;
    const [a0, a1] = U(0, 1.5);
    const bx = (a, c, y0, y1, v_0, v_1, col, rect = null) => { const [p, q] = U(a, c); box(Lm, p, q, y0, y1, v_0, v_1, col, rect); };
    // bench A (its back faces the aisle) and bench B (against the back wall)
    bx(0, 1.5, 0, 0.38, bv0 + 0.09, bv0 + 0.5, WOOD_D, CL.woodD);
    bx(0.02, 1.48, 0.38, 0.465, bv0 + 0.1, bv0 + 0.5, RED);
    bx(0, 1.5, 0, 1.15, bv0, bv0 + 0.09, WOOD_D, CL.woodD);
    bx(0.02, 1.48, 0.52, 1.06, bv0 + 0.09, bv0 + 0.16, RED);
    bx(0, 1.52, 1.15, 1.18, bv0 - 0.01, bv0 + 0.1, WOOD_L, CL.woodL);
    vquad(Lm, (a0 + a1) / 2, 0.62, bv0 - 0.003, 0, -1, 1.44, 1.0, CL.lattice, '#ffffff', 1.05);
    bx(0, 1.5, 0, 0.38, v1 - 0.5, v1 - 0.03, WOOD_D, CL.woodD);
    bx(0.02, 1.48, 0.38, 0.465, v1 - 0.5, v1 - 0.06, RED);
    bx(0.02, 1.48, 0.52, 1.06, v1 - 0.13, v1 - 0.03, RED);
    // end panel of bench A toward the centre (wood)
    bx(1.48, 1.52, 0, 1.15, bv0, bv0 + 0.5, WOOD_D, CL.woodD);
    // table
    const tv0 = bv0 + 0.58, tv1 = v1 - 0.56, tvc = (tv0 + tv1) / 2;
    bx(0.02, 1.22, 0.70, 0.735, tv0, tv1, WOOD_L, CL.woodL);
    const tc = wu - s * 0.75;
    cyl(Lm, tc, tvc, 0, 0.7, 0.04, 0.04, 8, '#2a2a2c'); cyl(Lm, tc, tvc, 0, 0.025, 0.24, 0.25, 12, '#2a2a2c');
    // tablet + tea tap on the side wall, shelf above the back bench
    vquad(Lb, wu - s * 0.035, 1.12, tvc, -s, 0, 0.22, 0.145, CL.tablet, '#ffffff', 1.0, 0.15);
    box(Lm, wu, wu - s * 0.03, 1.02, 1.22, tvc - 0.13, tvc + 0.13, '#1c1c1e');
    box(Lm, wu, wu - s * 0.08, 0.735, 0.85, tvc - 0.22, tvc - 0.15, STEEL, null, 1.1);
    bx(0.08, 1.45, 1.62, 1.65, v1 - 0.24, v1 - 0.01, WOOD_D, CL.woodD);
    if (!LOW) {
      const tins = ['#2f7a46', '#c0281e', '#1f3c6c', '#d6a536', '#2f7a46'];
      for (let k = 0; k < 5; k++) { const [p] = U(0.2 + k * 0.27, 0); if (k === 2) lathe(Lm, 'jug', [[0, 0], [0.07, 0], [0.09, 0.08], [0.05, 0.18], [0.03, 0.2], [0.03, 0.23], [0, 0.23]], 12, p, 1.65, v1 - 0.12, '#e8e0cc'); else cyl(Lm, p, v1 - 0.12, 1.65, 0.15, 0.05, 0.05, 12, tins[k]); }
      const [pc] = U(0.95, 0);
      vquad(Lm, pc, 0.82, tvc + 0.08, 0, -1, 0.09, 0.135, CL.card, '#ffffff', 1.05, -0.15);
      const [p1] = U(0.2, 0), [p2] = U(0.3, 0);
      lathe(Lm, 'soy', SOY, 10, p1, 0.735, tvc + 0.18, '#3a1a10'); cyl(Lm, p1, tvc + 0.18, 0.843, 0.018, 0.012, 0.012, 8, '#c8281e');
      box(Lm, Math.min(p2, p2 - s * 0.08), Math.max(p2, p2 - s * 0.08), 0.735, 0.81, tvc + 0.06, tvc + 0.15, '#1c1c1c');
      for (const dv of [-0.18, 0.2]) { const [pu] = U(0.95, 0); lathe(Lm, 'cup', CUP, 10, pu, 0.735, tvc + dv, '#e9e2d2'); cyl(Lm, pu, tvc + dv, 0.735 + 0.06, 0.002, 0.029, 0.029, 10, '#7a9a3a'); }
    }
    solid(Math.min(a0, wu - s * lenB), Math.max(a0, wu - s * lenB), bv0, v1, 1.18);
    booths.push({ s, wu, tvc, U });
  }
  if (!LOW) { // the occupied booth (left): sushi on the table
    const bL = booths[0], [pu] = bL.U(0.5, 0), [pu2] = bL.U(0.78, 0);
    plateStatic(Lm, pu, 0.735, bL.tvc + 0.05, 0.3, 2); plateStatic(Lm, pu2, 0.735, bL.tvc - 0.08, -0.2, 9);
    for (let j = 0; j < 3; j++) addG(Lm, GEO.plateS, PLATES[j % 5].c, M(pu2, 0.735 + j * 0.0125, bL.tvc + 0.16, 0));
  }

  // ── front zone: sample case in the window, waiting bench, umbrella stand, plant ──
  {
    const cu0 = u0 + 0.08, cu1 = -1.15;
    if (cu1 - cu0 > 0.8) {
      box(Lm, cu0, cu1, 0, 0.8, v0 + 0.02, v0 + 0.5, WOOD_D, CL.woodD);
      vquad(Lm, (cu0 + cu1) / 2, 0.5, v0 + 0.017, 0, -1, cu1 - cu0 - 0.1, (cu1 - cu0 - 0.1) * 56 / 384, CL.caseLabel, '#ffffff', 1.1);
      box(Lm, cu0, cu1, 0.8, 0.82, v0 + 0.02, v0 + 0.5, '#efe6d2');
      box(Lm, cu0 + 0.03, cu1 - 0.03, 0.82, 0.9, v0 + 0.28, v0 + 0.48, '#efe6d2');
      box(Lg, cu0, cu1, 0.82, 1.24, v0 + 0.02, v0 + 0.5, '#ffffff');
      for (const uu of [cu0 + 0.012, cu1 - 0.012]) for (const vv of [v0 + 0.032, v0 + 0.488]) box(Lm, uu - 0.012, uu + 0.012, 0.82, 1.24, vv - 0.012, vv + 0.012, '#b08a4a');
      box(Lm, cu0, cu1, 1.24, 1.26, v0 + 0.02, v0 + 0.5, '#3a2414');
      box(Lb, cu0 + 0.05, cu1 - 0.05, 1.225, 1.235, v0 + 0.08, v0 + 0.44, '#fff6e6', null, 0.9);
      const n = Math.max(2, Math.floor((cu1 - cu0) / 0.24));
      for (let k = 0; k < n; k++) {
        const uu = cu0 + (k + 0.5) * (cu1 - cu0) / n;
        plateStatic(Lm, uu, 0.9, v0 + 0.38, Math.PI / 2 + 0.2, k * 2);
        plateStatic(Lm, uu + 0.06, 0.82, v0 + 0.15, Math.PI / 2 - 0.15, k * 2 + 5);
      }
      vquad(Lm, (cu0 + cu1) / 2, 0.865, v0 + 0.022, 0, -1, Math.min(1.5, cu1 - cu0 - 0.1), 0.05 * Math.min(1.5, cu1 - cu0 - 0.1) / 0.3, CL.cards, '#ffffff', 1.0);
      solid(cu0, cu1, v0, v0 + 0.52, 1.26);
    }
    const bu0 = 1.2, bu1 = u1 - 0.12;
    if (bu1 - bu0 > 0.8) {
      for (const dv of [0.06, 0.2, 0.34]) box(Lm, bu0, bu1, 0.42, 0.45, v0 + dv, v0 + dv + 0.11, WOOD_L, CL.woodL);
      for (const uu of [bu0 + 0.08, bu1 - 0.08]) box(Lm, uu - 0.03, uu + 0.03, 0, 0.42, v0 + 0.08, v0 + 0.42, '#2a2420');
      box(Lm, bu0 + 0.08, bu1 - 0.08, 0.12, 0.15, v0 + 0.22, v0 + 0.28, '#2a2420');
      solid(bu0, bu1, v0, v0 + 0.47, 0.46);
    }
    cyl(Lm, -1.28, v0 + 0.72, 0, 0.5, 0.12, 0.11, 12, '#3a3e42', null, 1, true);
    cyl(Lm, -1.28, v0 + 0.72, 0, 0.02, 0.11, 0.11, 12, '#1a1a1a');
    if (!LOW) {
      boxR(Lm, -1.25, 0.55, v0 + 0.7, 0.02, 0.85, 0.02, 0, 0.12, '#1f3152');
      boxR(Lm, -1.32, 0.52, v0 + 0.75, 0.03, 0.8, 0.03, 0.4, -0.1, '#e8eef0', null, 1.1);
      cyl(Lm, u1 - 0.32, v0 + 0.78, 0, 0.32, 0.17, 0.13, 12, '#2a2622');
      for (let k = 0; k < 7; k++) { const a = k * 0.9, h = 0.9 + r() * 0.6; cyl(Lm, u1 - 0.32 + Math.cos(a) * 0.06, v0 + 0.78 + Math.sin(a) * 0.06, 0.3, h, 0.008, 0.01, 5, '#5a8a3a'); add(Lm, new THREE.IcosahedronGeometry(0.11, 0), '#3f7a32', null, M(u1 - 0.32 + Math.cos(a) * 0.1, 0.3 + h, v0 + 0.78 + Math.sin(a) * 0.1, a, 0, 1, 1.6, 0.6)); }
    }
    circ(-1.28, v0 + 0.72, 0.14, 0.5);
    circ(u1 - 0.32, v0 + 0.78, 0.18, 0.6);
  }

  // ── ceiling: beams, duct, downlights, lanterns ──
  {
    const nb = Math.max(3, Math.round(D / 2.8));
    for (let k = 0; k < nb; k++) { const vv = v0 + (k + 0.5) * D / nb; box(Lm, u0, u1, H - 0.14, H, vv - 0.07, vv + 0.07, '#3a2618', CL.woodD); }
    const du = u1 - 0.42;
    hcyl(Lm, du, H - 0.3, (v0 + v1) / 2, D - 0.5, 0.13, 12, 'v', '#b8bec2', 0.95);
    for (let vv = v0 + 1.5; vv < v1 - 1; vv += 3.2) box(Lm, du - 0.12, du + 0.12, H - 0.45, H - 0.43, vv - 0.18, vv + 0.18, '#9aa0a4');
    for (let vv = v0 + 0.9; vv < v1 - 0.4; vv += 1.7) {
      cyl(Lb, u0 + 0.75, vv, H - 0.012, 0.01, 0.07, 0.07, 12, '#fff2d8', null, 1.3);
      cyl(Lb, u1 - 1.0, vv + 0.85, H - 0.012, 0.01, 0.07, 0.07, 12, '#fff2d8', null, 1.3);
    }
    const lanPts = []; for (let i = 0; i <= 8; i++) { const y = i / 8 * 0.42; lanPts.push([0.11 + 0.07 * Math.sin(Math.PI * i / 8), y]); }
    const lanterns = [];
    for (const s of [-1, 1]) for (const f of [0.12, 0.5, 0.88]) lanterns.push([uc + s * (hwI + 1.0), vI0 + Li * f, (lanterns.length % 2) ? 'lanW' : 'lanR']);
    lanterns.push([-2.15, v0 + 1.25, 'lanR'], [2.15, v0 + 1.25, 'lanW']);
    for (const [lu, lv, kind] of lanterns) {
      const yb = 2.18;
      lathe(Lb, 'lan', lanPts, 16, lu, yb, lv, '#ffffff', CL[kind], Math.PI / 2, 0, kind === 'lanR' ? 1.0 : 0.8);
      cyl(Lm, lu, lv, yb - 0.04, 0.05, 0.1, 0.1, 12, '#1a1414');
      cyl(Lm, lu, lv, yb + 0.41, 0.05, 0.1, 0.1, 12, '#1a1414');
      cyl(Lm, lu, lv, yb + 0.46, H - yb - 0.46, 0.005, 0.005, 4, '#1a1414');
      if (!LOW) cyl(Lm, lu, lv, yb - 0.14, 0.1, 0.004, 0.004, 4, '#c0281e');
    }
  }

  // ── merge static lists → meshes ──
  const kind = KIND;
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.6 }),
    bright: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 1.05, roughness: 0.5 }),
    glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1, glow: 0.05 }),
  };
  const place = m => { m.position.set(org.x, room.y, org.z); m.rotation.y = yaw; m.updateMatrix(); m.matrixAutoUpdate = false; rooms.prep(m); group.add(m); S.meshes.push(m); return m; };
  for (const key of ['main', 'bright', 'glass']) {
    const list = L[key]; if (!list.length) continue;
    const g = mergeGeometries(list, false); list.forEach(x => x.dispose());
    if (!g) throw new Error('merge failed: ' + key);
    const m = place(new THREE.Mesh(g, mats[key])); m.name = 'sushi-' + key;
    if (key === 'glass') m.renderOrder = 2;
  }

  // ── the belt: moving slats + plates (instanced) ──
  const path = makePath(uc, vc, A, B, RC);
  const nSl = Math.round(path.P / 0.075);
  const nSlots = Math.max(12, Math.round(path.P / 0.5));
  const order = NETA.map((_, i) => i); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const plates = []; let ni = 0, nN = 0, nG = 0;
  for (let k = 0; k < nSlots; k++) {
    if (k % 9 === 4 || k % 13 === 8) continue;                       // a few empty gaps on the belt
    const n = NETA[order[ni++ % order.length]];
    plates.push({ s: k * path.P / nSlots + (r() - 0.5) * 0.06, n, idx: n.k === 'g' ? nG++ : nN++ });
  }
  const im = (geo, n, colorFn) => {
    const m = new THREE.InstancedMesh(geo, mats.main, Math.max(1, n));
    m.count = n; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (colorFn) for (let i = 0; i < n; i++) m.setColorAt(i, _c.set(colorFn(i)));
    return place(m);
  };
  const plN = plates.filter(p => p.n.k === 'n'), plG = plates.filter(p => p.n.k === 'g');
  S.imPlate = im(GEO.plate, plates.length, i => PLATES[plates[i].n.pl].c); S.imPlate.name = 'sushi-plates';
  S.imRice = im(GEO.rice, plN.length, null); S.imRice.name = 'sushi-rice';
  S.imTop = im(GEO.top, plN.length, i => plN[i].n.c); S.imTop.name = 'sushi-toppings';
  S.imGun = im(GEO.gun, plG.length, i => plG[i].n.c); S.imGun.name = 'sushi-gunkan';
  S.imSlat = im(GEO.slat, nSl, null); S.imSlat.name = 'sushi-belt';
  S.path = path; S.plates = plates; S.nSl = nSl; S.pitch = path.P / nSl;
  placeBelt();
  for (const m of [S.imPlate, S.imRice, S.imTop, S.imGun, S.imSlat]) { m.computeBoundingSphere(); m.computeBoundingBox && m.computeBoundingBox(); }

  // ── spots (free stools near the door, one each side) and people ──
  const SPOT_D = STOOL_D + 0.8; // on free floor behind the stool (0.48 sat inside the stool's collider: the player could not reach it)
  spot(uc - SPOT_D, stoolV(spotL), 1, 0, { seat: 'L' + spotL });
  spot(uc + SPOT_D, stoolV(spotR), -1, 0, { seat: 'R' + spotR });
  person(uc + 0.06, vc - 0.15, -1, 0, { pose: 'counter', look: { outfit: 'chef', seed: 4101 }, glance: true });
  person(uc - STOOL_D, stoolV(custL), 1, 0, { pose: 'sit', seatH: stoolTop, look: { outfit: 'office', seed: 4102 } });
  const bL = booths[0], [bpu] = bL.U(0.55, 0);
  person(bpu, v1 - 0.3, 0, -1, { pose: 'sit', seatH: 0.465, look: { outfit: 'casual', seed: 4103 } });
  person(uc + STOOL_D, stoolV(custR), -1, 0, { pose: 'sit', seatH: stoolTop, look: { outfit: 'student', seed: 4104 } });
  person(uc + 0.1, vc + Math.min(1.25, Bk - 0.9), 1, 0, { pose: 'counter', look: { outfit: 'chef', seed: 4105 } });

  room.data = room.data || {}; room.data.furnished = 'rooms3/sushi';
  // stats
  let calls = 0, tris = 0;
  for (const m of S.meshes) {
    const g = m.geometry, t = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const n = m.isInstancedMesh ? m.count : 1; if (n > 0) { calls++; tris += t * n; }
  }
  STATS.calls = calls; STATS.tris = Math.round(tris); STATS.spots = S.spots.length; STATS.peds = S.peds.length;
  S.buildMs = performance.now() - t0;
}

/** Move the belt slats and the plates to the current belt offset. */
function placeBelt() {
  const P = S.path, off = S.off;
  const y = BELT_Y;
  for (let i = 0; i < S.nSl; i++) {
    const pt = pathAt(P, i * S.pitch + off);
    _q.setFromAxisAngle(_up, Math.atan2(-pt.tv, -pt.tu));
    _m.compose(_p.set(-pt.u, y - 0.0055, pt.v), _q, _s.set(1, 1, 1));
    S.imSlat.setMatrixAt(i, _m);
  }
  S.imSlat.instanceMatrix.needsUpdate = true;
  let iN = 0, iG = 0;
  for (let i = 0; i < S.plates.length; i++) {
    const pl = S.plates[i], pt = pathAt(P, pl.s + off);
    _q.setFromAxisAngle(_up, Math.atan2(-pt.tv, -pt.tu));
    _m.compose(_p.set(-pt.u, y, pt.v), _q, _s.set(1, 1, 1));
    S.imPlate.setMatrixAt(i, _m);
    if (pl.n.k === 'g') S.imGun.setMatrixAt(iG++, _m);
    else { S.imRice.setMatrixAt(iN, _m); S.imTop.setMatrixAt(iN++, _m); }
  }
  S.imPlate.instanceMatrix.needsUpdate = true; S.imRice.instanceMatrix.needsUpdate = true;
  S.imTop.instanceMatrix.needsUpdate = true; S.imGun.instanceMatrix.needsUpdate = true;
}

function tryBuild() {
  const room = findRoom();
  if (!room || !G.scene) return false;
  if (!ATLAS) {
    const cv = document.createElement('canvas'); cv.width = cv.height = AS;
    AX = cv.getContext('2d'); paintAtlas();
    ATLAS = new THREE.CanvasTexture(cv); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
    buildBaseGeos();
  }
  try { build(room); }
  catch (e) { cleanup(); dead = true; throw e; }
  return true;
}

export function init() {
  S = null; dead = false; tries = 0; retryT = 0;
  tryBuild();
}

export function update(dt) {
  if (!S) {
    if (dead || tries > 40) return;
    retryT -= dt || 0; if (retryT > 0) return;
    retryT = 3; tries++; tryBuild(); return;
  }
  if (!S.group.visible || !(dt > 0)) return;
  S.off = (S.off + Math.min(dt, 0.1) * SPEED) % S.path.P;
  placeBelt();
}
