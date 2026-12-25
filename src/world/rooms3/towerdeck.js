// rooms3/towerdeck.js — furnishing of the Tokyo Tower MAIN DECK (kind "towerdeck", 150 m up; custom upper room built by
// tower.js: floor, ceiling, leaning glass, rail, core with the lift doors, look-down glass floor panels, lift spots).
//
// PROGRESS NOTES (round 3)
//   done: atlas (one 1024² canvas), dark slat ceiling + downlights + core soffit with cove line + slot diffusers, X-brace
//         carpet ring with baked light pools and a brass edge, amber LED line at the glass foot, LOOK DOWN frames and
//         lettering round the four glass floor panels, four coin telescopes (scope spots), brass direction plaques on the
//         rail (computed from the real POIs), corner benches round the four lattice columns, café kiosk (back counter,
//         machines, menus, front counter, pastry case, standing tables), souvenir shop (full shelving, counter, rotating
//         lattice model in a glass case, postcard spinner, pennants; souvenir spot), posters + floor guide on the lift
//         faces, two-sided hanging direction signs, statics (2 clerks + visitors), room.solids for all furniture.
//   in progress: —
//   not started: —
//
// Layout: everything is placed in a per-side frame derived from the room: side s (0 N, 1 E, 2 S, 3 W), n = outward normal,
// t = to your right when you face the glass, a = along t from the room centre, d = distance out from the centre, h = height
// above the floor. Core faces with lift spots stay clear (|a| < 2.4, d < core + 2.6); the café and the souvenir shop take
// the two core faces without lifts. Draw calls: base, glow, metal, glass, spinning model = 5.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'towerdeck';
let room = null, built = false, lookT = 0, looks = 0;
const ST = { calls: 0, tris: 0, spots: 0, peds: 0 };
const MY = { meshes: [], spots: [], statics: [], solids: [], spin: null, group: null };

/** { calls, tris, spots } of this room (0s while it is not built). */
export function stats() { return { calls: ST.calls, tris: ST.tris, spots: ST.spots, peds: ST.peds }; }

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null, ax = 0, ay = 0, rowH = 0;
const CL = {};
function cell(name, w, h, draw) {
  if (ax + w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
  const x = ax + 2, y = ay + 2;
  ax += w + 4; rowH = Math.max(rowH, h);
  if (y + h > AS) console.warn('[towerdeck] atlas full at ' + name);
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[towerdeck] paint ' + name, e); }
  AX.restore();
  const c = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  CL[name] = c; return c;
}
/** a sub-rectangle of a cell (fractions, k0..k1 across, j0..j1 up from the bottom) */
const sub = (c, k0, j0, k1, j1) => ({ u0: c.u0 + (c.u1 - c.u0) * k0, u1: c.u0 + (c.u1 - c.u0) * k1, v0: c.v0 + (c.v1 - c.v0) * j0, v1: c.v0 + (c.v1 - c.v0) * j1 });
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function brass(c, w, h) {
  const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#9c7630'); g.addColorStop(0.45, '#e0c078'); g.addColorStop(0.6, '#c9a253'); g.addColorStop(1, '#8a6626');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
}
function miniTower(c, x, base, hgt, col = '#e2561f', white = '#f0efe8') { // little lattice silhouette
  const w = hgt * 0.36;
  c.strokeStyle = col; c.lineWidth = Math.max(1, hgt / 40);
  c.beginPath(); c.moveTo(x - w / 2, base); c.quadraticCurveTo(x - w * 0.12, base - hgt * 0.45, x - 1, base - hgt * 0.92);
  c.moveTo(x + w / 2, base); c.quadraticCurveTo(x + w * 0.12, base - hgt * 0.45, x + 1, base - hgt * 0.92); c.stroke();
  for (let i = 1; i < 7; i++) {
    const t = i / 7, y = base - hgt * 0.9 * t, hw = (w / 2) * Math.pow(1 - t, 1.6) + 1;
    c.strokeStyle = i % 3 === 0 ? white : col; c.beginPath(); c.moveTo(x - hw, y); c.lineTo(x + hw, y); c.stroke();
  }
  c.fillStyle = white; c.fillRect(x - w * 0.16, base - hgt * 0.47, w * 0.32, hgt * 0.05); c.fillRect(x - w * 0.08, base - hgt * 0.76, w * 0.16, hgt * 0.035);
  c.fillStyle = col; c.fillRect(x - 0.6, base - hgt, 1.2, hgt * 0.1);
}

let PLAQ = []; // filled by plan(): [{key, jp, en, dist, below}]
let HANG = []; // hanging sign faces: [{key, left, right}]
function paintAtlas(low) {
  AC = document.createElement('canvas'); AC.width = AC.height = AS; AX = AC.getContext('2d');
  ax = ay = rowH = 0;
  AX.fillStyle = '#808080'; AX.fillRect(0, 0, AS, AS);
  cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  cell('carpet', 128, 128, (c, w, h) => { // 1 m tile: deep navy with the tower's X-bracing woven in
    c.fillStyle = '#1d2232'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { c.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.12)'; c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
    c.strokeStyle = 'rgba(150,72,40,0.55)'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(0, 0); c.lineTo(w, h); c.moveTo(w, 0); c.lineTo(0, h); c.stroke();
    c.strokeStyle = 'rgba(205,160,90,0.22)'; c.lineWidth = 2; c.strokeRect(1, 1, w - 2, h - 2);
    c.fillStyle = 'rgba(232,120,50,0.8)'; for (const [x, y] of [[w / 2, h / 2], [0, 0], [w, 0], [0, h], [w, h]]) { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); }
  });
  cell('ceil', 128, 128, (c, w, h) => { // 1.2 m dark slatted acoustic ceiling
    c.fillStyle = '#18191d'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { c.fillStyle = '#0b0b0d'; c.fillRect(x, 0, 4, h); c.fillStyle = 'rgba(255,255,255,0.05)'; c.fillRect(x + 4, 0, 2, h); }
    c.fillStyle = '#0a0a0b'; c.fillRect(0, 0, w, 2);
  });
  cell('grille', 128, 32, (c, w, h) => { c.fillStyle = '#3a3c40'; c.fillRect(0, 0, w, h); c.fillStyle = '#08090a'; for (let y = 4; y < h - 2; y += 6) c.fillRect(2, y, w - 4, 3); });
  cell('diff', 64, 64, (c, w, h) => { c.fillStyle = '#3c3e42'; c.fillRect(0, 0, w, h); c.strokeStyle = '#0c0c0e'; c.lineWidth = 3; for (let k = 6; k < 32; k += 7) c.strokeRect(k, k, w - 2 * k, h - 2 * k); });
  cell('disc', 64, 64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); g.addColorStop(0, '#ffffff'); g.addColorStop(0.55, '#ffe2b0'); g.addColorStop(0.78, '#8a6a40'); g.addColorStop(0.86, '#2a2622'); g.addColorStop(1, '#1a1a1c');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  cell('caution', 256, 32, (c, w, h) => { c.fillStyle = '#e8b923'; c.fillRect(0, 0, w, h); c.fillStyle = '#16161a'; for (let x = -h; x < w + h; x += 24) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + 12, h); c.lineTo(x + 12 + h, 0); c.lineTo(x + h, 0); c.fill(); } });
  cell('look', 512, 160, (c, w, h) => {
    c.fillStyle = '#141519'; c.fillRect(0, 0, w, h); c.strokeStyle = '#e8b923'; c.lineWidth = 6; c.strokeRect(5, 5, w - 10, h - 10);
    T(c, '足元注意', w / 2, 58, 64, '#f2c230'); T(c, 'LOOK DOWN  ▼  150 m', w / 2, 120, 34, '#f4ecd8', { f: 'Arial' });
  });
  for (const p of PLAQ) cell(p.key, 256, 160, (c, w, h) => {
    brass(c, w, h); c.strokeStyle = '#5a4214'; c.lineWidth = 4; rr(c, 7, 7, w - 14, h - 14, 10); c.stroke();
    c.fillStyle = '#3a2a0e'; c.beginPath(); c.moveTo(w / 2, 14); c.lineTo(w / 2 - 14, 34); c.lineTo(w / 2 + 14, 34); c.fill();
    T(c, p.jp, w / 2, 66, p.jp.length > 7 ? 30 : 36, '#2a1d0a', { max: w - 30, f: JP_SERIF });
    T(c, p.en, w / 2, 102, 20, '#3a2a10', { max: w - 30, f: 'Georgia, serif', w: 'bold' });
    T(c, p.below ? `真下 just below · ${p.dist} m` : `${p.dist >= 1000 ? (p.dist / 1000).toFixed(1) + ' km' : p.dist + ' m'}`, w / 2, 134, 18, '#4a3814', { f: 'Georgia, serif', w: 'normal' });
  });
  cell('scopeLbl', 256, 64, (c, w, h) => {
    c.fillStyle = '#1b1c20'; c.fillRect(0, 0, w, h); c.fillStyle = '#e2561f'; c.fillRect(0, 0, 10, h); c.fillRect(w - 10, 0, 10, h);
    T(c, '望遠鏡  ¥100', w / 2, 24, 26, '#f4ecd8'); T(c, 'TOWER VIEW · 40 sec', w / 2, 50, 15, '#d8c8a0', { f: 'Arial' });
  });
  cell('coin', 64, 96, (c, w, h) => {
    c.fillStyle = '#c9ccd0'; c.fillRect(0, 0, w, h); c.fillStyle = '#16161a'; c.fillRect(26, 14, 12, 26);
    T(c, '¥100', w / 2, 60, 18, '#c8282a', { f: 'Arial' }); c.fillStyle = '#2a2a2e'; c.fillRect(14, 74, 36, 12);
  });
  cell('menu1', 300, 190, (c, w, h) => menuBoard(c, w, h, 'ドリンク', 'DRINKS', [['ホットコーヒー', 'Hot coffee', 450], ['カフェラテ', 'Café latte', 520], ['抹茶ラテ', 'Matcha latte', 560], ['ゆず茶', 'Yuzu tea', 480], ['オレンジ', 'Orange juice', 420]]));
  cell('menu2', 300, 190, (c, w, h) => {
    c.fillStyle = '#231d18'; c.fillRect(0, 0, w, h); c.strokeStyle = '#e8a050'; c.lineWidth = 3; c.strokeRect(6, 6, w - 12, h - 12);
    T(c, '展望ソフト', w / 2 + 34, 44, 34, '#fff1d8'); T(c, 'SKY SOFT CREAM', w / 2 + 34, 76, 16, '#e8b070', { f: 'Arial' });
    T(c, '¥500', w / 2 + 34, 118, 40, '#ffd27a', { f: 'Arial' }); T(c, 'バニラ · 抹茶 · ミックス', w / 2 + 34, 158, 16, '#f0e2c8');
    c.fillStyle = '#d8a058'; c.beginPath(); c.moveTo(42, 172); c.lineTo(22, 104); c.lineTo(62, 104); c.fill();
    c.strokeStyle = '#a87030'; c.lineWidth = 2; for (let k = 0; k < 4; k++) { c.beginPath(); c.moveTo(24 + k * 10, 108); c.lineTo(44 + k * 4, 168); c.stroke(); }
    c.fillStyle = '#fff6e6'; for (const [x, y, r] of [[42, 96, 22], [42, 74, 17], [42, 56, 12], [43, 42, 6]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
  });
  cell('menu3', 300, 190, (c, w, h) => menuBoard(c, w, h, 'スナック', 'SNACKS', [['タワーどら焼き', 'Tower dorayaki', 380], ['焼きおにぎり', 'Grilled rice ball', 320], ['ホットドッグ', 'Hot dog', 550], ['夜景パフェ', 'Night-view parfait', 780], ['クッキー', 'Lattice cookie', 260]]));
  cell('cafeSign', 512, 96, (c, w, h) => {
    c.fillStyle = '#171310'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd59a'; for (const [x, y, r] of [[52, 52, 18], [72, 42, 22], [94, 52, 16]]) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
    T(c, '雲の上カフェ', 280, 40, 40, '#ffe7c0'); T(c, 'CAFÉ  KUMO-NO-UE  ·  150 m', 280, 76, 18, '#e8a860', { f: 'Arial' });
  });
  cell('cafeFront', 512, 128, (c, w, h) => {
    c.fillStyle = '#4a3020'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { c.fillStyle = (x / 16) % 2 ? '#553824' : '#432a1a'; c.fillRect(x, 0, 14, h); }
    c.fillStyle = '#f2e6cf'; rr(c, w / 2 - 120, 30, 240, 68, 34); c.fill();
    T(c, '雲の上カフェ', w / 2, 56, 26, '#3a2414'); T(c, 'CAFÉ · SOFT CREAM', w / 2, 84, 14, '#8a5a30', { f: 'Arial' });
  });
  cell('espresso', 128, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#8a8e94'); g.addColorStop(0.5, '#e4e6ea'); g.addColorStop(1, '#7a7e84'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#101418'; c.fillRect(30, 10, 68, 20); T(c, '93° READY', 64, 20, 11, '#7ee0ff', { f: 'Arial' });
    c.fillStyle = '#2a2c30'; for (const x of [36, 92]) { c.fillRect(x - 12, 52, 24, 14); c.fillRect(x - 4, 66, 8, 12); }
    c.fillStyle = '#1a1a1c'; c.fillRect(10, 104, 108, 14); T(c, 'KUMO', 64, 44, 10, '#333', { f: 'Arial' });
  });
  cell('softserve', 96, 160, (c, w, h) => {
    c.fillStyle = '#f2f2ee'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8382a'; c.fillRect(0, 0, w, 22); T(c, 'SOFT CREAM', w / 2, 11, 12, '#fff', { f: 'Arial' });
    c.fillStyle = '#d8a058'; c.beginPath(); c.moveTo(48, 120); c.lineTo(34, 80); c.lineTo(62, 80); c.fill();
    c.fillStyle = '#fffaf0'; c.strokeStyle = '#ccc'; for (const [y, r] of [[72, 16], [56, 12], [44, 7]]) { c.beginPath(); c.arc(48, y, r, 0, 7); c.fill(); c.stroke(); }
    c.fillStyle = '#9a9ea4'; c.fillRect(20, 132, 56, 20);
  });
  cell('pastry', 256, 64, (c, w, h) => {
    c.fillStyle = '#2a201a'; c.fillRect(0, 0, w, h);
    const items = [['#c8862e', 'cro'], ['#e8c868', 'mel'], ['#8a5a2a', 'dor'], ['#f0d8a0', 'ckk'], ['#c8862e', 'cro'], ['#6a3a1a', 'cho']];
    items.forEach(([col, k], i) => {
      const x = 22 + i * 42, y = 30;
      c.fillStyle = col;
      if (k === 'cro') { c.beginPath(); c.ellipse(x, y, 17, 10, 0, 0, 7); c.fill(); c.strokeStyle = '#7a4a1a'; c.lineWidth = 2; for (let j = -2; j <= 2; j++) { c.beginPath(); c.moveTo(x + j * 6, y - 9); c.lineTo(x + j * 6, y + 9); c.stroke(); } }
      else if (k === 'mel') { c.beginPath(); c.arc(x, y, 14, 0, 7); c.fill(); c.strokeStyle = '#b89838'; c.lineWidth = 1.5; for (let j = -1; j <= 1; j++) { c.beginPath(); c.moveTo(x - 12, y + j * 7); c.lineTo(x + 12, y + j * 7); c.stroke(); } }
      else { c.beginPath(); c.ellipse(x, y, 15, 12, 0, 0, 7); c.fill(); }
      c.fillStyle = '#f4ecd8'; c.fillRect(x - 13, 50, 26, 10); T(c, '¥' + (220 + i * 40), x, 55, 8, '#3a2414', { f: 'Arial' });
    });
  });
  cell('cabinet', 256, 64, (c, w, h) => {
    c.fillStyle = '#3e2a1c'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 64) { c.strokeStyle = '#25180e'; c.lineWidth = 3; c.strokeRect(x + 3, 3, 58, h - 6); c.fillStyle = '#b8b0a0'; c.fillRect(x + 50, h / 2 - 8, 3, 16); }
  });
  cell('souvSign', 512, 96, (c, w, h) => {
    c.fillStyle = '#16120e'; c.fillRect(0, 0, w, h);
    miniTower(c, 60, 86, 76, '#ff8a3a', '#fff1dc'); miniTower(c, w - 60, 86, 76, '#ff8a3a', '#fff1dc');
    T(c, 'おみやげ', w / 2, 40, 42, '#fff1dc'); T(c, 'SOUVENIRS  ·  TOKYO TOWER', w / 2, 76, 18, '#ffb070', { f: 'Arial' });
  });
  for (let r = 0; r < 6; r++) cell('shelf' + r, 512, 100, (c, w, h) => shelfRow(c, w, h, r));
  cell('souvFront', 512, 128, (c, w, h) => {
    c.fillStyle = '#e9e2d4'; c.fillRect(0, 0, w, h); c.fillStyle = '#e2561f'; c.fillRect(0, h - 22, w, 22); c.fillStyle = '#fff'; c.fillRect(0, h - 26, w, 4);
    miniTower(c, 70, 96, 80); T(c, 'おみやげ  SOUVENIRS', w / 2 + 30, 46, 30, '#2a2a2e'); T(c, '展望台限定 · deck exclusives', w / 2 + 30, 80, 16, '#6a5a4a', { f: 'Arial' });
  });
  cell('postcard', 256, 64, (c, w, h) => {
    const bg = ['#14204a', '#f0a050', '#2a4a7a', '#5a2a4a'];
    for (let i = 0; i < 4; i++) {
      const x = i * 64; c.fillStyle = '#f4f0e6'; c.fillRect(x + 2, 2, 60, 60); c.fillStyle = bg[i]; c.fillRect(x + 5, 5, 54, 54);
      if (i === 0) { c.fillStyle = '#ffd890'; for (let k = 0; k < 40; k++) c.fillRect(x + 6 + Math.random() * 50, 30 + Math.random() * 26, 1.5, 1.5); }
      if (i === 2) { c.fillStyle = '#e8ecf4'; c.beginPath(); c.moveTo(x + 10, 50); c.lineTo(x + 32, 18); c.lineTo(x + 54, 50); c.fill(); }
      miniTower(c, x + 32, 58, i === 2 ? 26 : 46, '#e2561f', '#fff');
    }
  });
  cell('pennant', 256, 128, (c, w, h) => {
    const col = ['#b8202a', '#1d2a5a', '#1f6a3a', '#5a2a7a'];
    for (let i = 0; i < 4; i++) {
      const x = i * 64; c.fillStyle = '#d8c89a'; c.fillRect(x + 4, 0, 56, 10); c.fillStyle = col[i]; c.beginPath(); c.moveTo(x + 4, 10); c.lineTo(x + 60, 10); c.lineTo(x + 32, h - 2); c.fill();
      c.save(); c.translate(x + 32, 50); c.fillStyle = '#f2d27a'; c.font = `bold 13px ${JP_FONT}`; c.textAlign = 'center';
      ['東', '京', 'タ', 'ワ', 'ー'].forEach((s, k) => c.fillText(s, 0, -22 + k * 13)); c.restore();
    }
  });
  cell('poster333', 160, 320, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0d1430'); g.addColorStop(1, '#2a1a3a'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    miniTower(c, w / 2, 250, 210, '#ff6a2a', '#fff4e4');
    T(c, '333 m', w / 2, 278, 30, '#fff4e4', { f: 'Georgia, serif' }); T(c, '東京タワー · 1958', w / 2, 304, 13, '#ffb880');
  });
  cell('posterNight', 160, 320, (c, w, h) => {
    c.fillStyle = '#0a0e1c'; c.fillRect(0, 0, w, h);
    for (let k = 0; k < 260; k++) { c.fillStyle = Math.random() < 0.7 ? '#ffd890' : '#9ad0ff'; c.fillRect(Math.random() * w, 150 + Math.random() * 120, 1.6, 1.6); }
    c.fillStyle = '#ff6a2a'; c.fillRect(w / 2 - 1, 120, 2, 60);
    T(c, '夜景', w / 2, 50, 44, '#fff1dc', { f: JP_SERIF }); T(c, 'NIGHT VIEW · 150 m', w / 2, 92, 13, '#ffb070', { f: 'Arial' });
    T(c, '灯町の夜を、真上から。', w / 2, 296, 12, '#e8dcc8');
  });
  cell('guide', 160, 320, (c, w, h) => {
    c.fillStyle = '#f2efe8'; c.fillRect(0, 0, w, h); c.fillStyle = '#1d2a4a'; c.fillRect(0, 0, w, 44);
    T(c, 'フロアガイド', w / 2, 18, 16, '#fff'); T(c, 'FLOOR GUIDE', w / 2, 36, 11, '#c8d4f0', { f: 'Arial' });
    const rows = [['トップデッキ', 'TOP DECK', '250 m', false], ['メインデッキ', 'MAIN DECK', '150 m', true], ['ロビー', 'LOBBY · 1F', '0 m', false]];
    rows.forEach(([jp, en, m, here], i) => {
      const y = 82 + i * 82; if (here) { c.fillStyle = '#e2561f'; c.fillRect(6, y - 30, w - 12, 64); }
      T(c, jp, w / 2, y - 10, 17, here ? '#fff' : '#1d2a4a'); T(c, `${en} · ${m}`, w / 2, y + 10, 11, here ? '#ffe8d8' : '#4a5a7a', { f: 'Arial' });
      if (here) T(c, '◀ 現在地 YOU ARE HERE', w / 2, y + 26, 10, '#fff', { f: 'Arial' });
    });
    miniTower(c, w / 2, 314, 54);
  });
  cell('posterTop', 160, 320, (c, w, h) => {
    c.fillStyle = '#e2561f'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff4e8'; c.fillRect(8, 8, w - 16, h - 16);
    T(c, '▲', w / 2, 58, 44, '#e2561f'); T(c, 'トップデッキ', w / 2, 120, 22, '#1d2a4a'); T(c, 'TOP DECK', w / 2, 148, 16, '#4a5a7a', { f: 'Arial' });
    T(c, '250 m', w / 2, 196, 38, '#e2561f', { f: 'Georgia, serif' }); T(c, '¥800 · この先のエレベーター', w / 2, 248, 11, '#1d2a4a'); T(c, 'lift on this side', w / 2, 266, 11, '#4a5a7a', { f: 'Arial' });
  });
  for (const s of HANG) cell(s.key, 512, 80, (c, w, h) => {
    c.fillStyle = '#16171b'; c.fillRect(0, 0, w, h); c.fillStyle = '#e2561f'; c.fillRect(w / 2 - 1, 10, 2, h - 20);
    if (s.left) { T(c, '←', 30, h / 2, 34, '#ffb070', { f: 'Arial' }); T(c, s.left[0], 140, 30, 26, '#f4ecd8'); T(c, s.left[1], 140, 58, 14, '#c8b898', { f: 'Arial' }); }
    if (s.right) { T(c, '→', w - 30, h / 2, 34, '#ffb070', { f: 'Arial' }); T(c, s.right[0], w - 140, 30, 26, '#f4ecd8'); T(c, s.right[1], w - 140, 58, 14, '#c8b898', { f: 'Arial' }); }
  });
  cell('register', 64, 48, (c, w, h) => { c.fillStyle = '#0a120c'; c.fillRect(0, 0, w, h); T(c, '¥ 0', w / 2, 18, 14, '#7cf0a0', { f: 'monospace' }); T(c, 'ありがとう', w / 2, 36, 9, '#7cf0a0'); });
  cell('tent', 128, 64, (c, w, h) => { c.fillStyle = '#fff8ec'; c.fillRect(0, 0, w, h); T(c, '本日のおすすめ', w / 2, 18, 13, '#a83228'); T(c, '展望ソフト ¥500', w / 2, 40, 14, '#2a2a2e'); });
  cell('bag', 64, 64, (c, w, h) => { c.fillStyle = '#f4efe4'; c.fillRect(0, 0, w, h); c.fillStyle = '#e2561f'; c.fillRect(0, h - 10, w, 10); miniTower(c, w / 2, 50, 40); });
  cell('wood', 64, 64, (c, w, h) => { c.fillStyle = '#5a3c26'; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 4) { c.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.12})`; c.fillRect(0, y, w, 2); } });
  cell('leather', 64, 64, (c, w, h) => { c.fillStyle = '#5a3426'; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 2; for (let x = 16; x < w; x += 16) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); } });
  const tex = new THREE.CanvasTexture(AC);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = low ? 1 : 4; tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.needsUpdate = true;
  return tex;
}
function menuBoard(c, w, h, jp, en, items) {
  c.fillStyle = '#211c17'; c.fillRect(0, 0, w, h); c.strokeStyle = '#e8a050'; c.lineWidth = 3; c.strokeRect(6, 6, w - 12, h - 12);
  T(c, jp, 18, 26, 22, '#fff1d8', { a: 'left' }); T(c, en, w - 18, 28, 14, '#e8b070', { a: 'right', f: 'Arial' });
  c.fillStyle = '#e8a050'; c.fillRect(18, 44, w - 36, 2);
  items.forEach(([j, e, p], i) => {
    const y = 66 + i * 26;
    T(c, j, 18, y - 4, 15, '#fff1d8', { a: 'left' }); T(c, e, 18, y + 9, 9, '#c8b090', { a: 'left', f: 'Arial', w: 'normal' });
    T(c, '¥' + p, w - 18, y, 16, '#ffd27a', { a: 'right', f: 'Arial' });
  });
}
function shelfRow(c, w, h, r) { // product rows (the souvenir list of venues.js and more), base line at the bottom
  c.fillStyle = '#2a221c'; c.fillRect(0, 0, w, h);
  const base = h - 14;
  c.fillStyle = '#f4ecd8'; c.fillRect(0, h - 14, w, 14);
  const tag = (x, s) => T(c, s, x, h - 7, 9, '#3a2a1a', { f: 'Arial' });
  if (r === 0) { // lattice models
    for (let i = 0; i < 9; i++) { const x = 30 + i * 56, hh = 54 + (i % 3) * 10; c.fillStyle = '#3a3026'; c.fillRect(x - 18, base - 8, 36, 8); miniTower(c, x, base - 8, hh); }
    tag(110, '鉄塔模型 ¥3,000'); tag(390, 'LATTICE MODEL');
  } else if (r === 1) { // snow globes + night lights
    for (let i = 0; i < 8; i++) {
      const x = 32 + i * 62;
      if (i % 2 === 0) { c.fillStyle = '#5a3a24'; c.fillRect(x - 20, base - 14, 40, 14); c.fillStyle = 'rgba(190,220,255,0.55)'; c.beginPath(); c.arc(x, base - 34, 22, 0, 7); c.fill(); miniTower(c, x, base - 16, 32); c.fillStyle = '#fff'; for (let k = 0; k < 10; k++) c.fillRect(x - 16 + Math.random() * 32, base - 52 + Math.random() * 30, 1.5, 1.5); }
      else { const g = c.createLinearGradient(0, base - 70, 0, base); g.addColorStop(0, '#fff2d8'); g.addColorStop(1, '#ffa040'); c.fillStyle = g; c.beginPath(); c.moveTo(x, base - 70); c.lineTo(x - 16, base); c.lineTo(x + 16, base); c.fill(); }
    }
    tag(100, 'スノードーム ¥1,800'); tag(400, 'ナイトライト ¥2,400');
  } else if (r === 2) { // cookie tins + senbei boxes
    const box = [['#e2561f', 'タワー', 'サブレ'], ['#1d2a5a', '夜景', 'せんべい'], ['#f2e8d0', '展望', 'もなか'], ['#2a5a3a', '抹茶', 'ラングドシャ']];
    for (let i = 0; i < 8; i++) {
      const b = box[i % 4], x = 6 + i * 63, bh = 58 + (i % 2) * 8; c.fillStyle = b[0]; c.fillRect(x, base - bh, 58, bh);
      c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x, base - bh, 58, 6);
      const ink = b[0] === '#f2e8d0' ? '#3a2a1a' : '#fff4e0'; T(c, b[1], x + 29, base - bh + 22, 14, ink); T(c, b[2], x + 29, base - bh + 40, 12, ink, { max: 54 });
    }
    tag(130, 'お菓子 SWEETS ¥980〜');
  } else if (r === 3) { // keyrings on hooks + plush
    c.fillStyle = '#8a8e94'; c.fillRect(0, 10, w * 0.55, 3);
    for (let i = 0; i < 12; i++) { const x = 14 + i * 23; c.strokeStyle = '#c8ccd0'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, 12); c.lineTo(x, 24); c.stroke(); for (let k = 0; k < 3; k++) { c.beginPath(); c.arc(x, 30 + k * 18, 4, 0, 7); c.stroke(); miniTower(c, x, 50 + k * 18, 16); } }
    for (let i = 0; i < 4; i++) {
      const x = 316 + i * 50, col = ['#ff9a3a', '#f4f0e8', '#ff9a3a', '#c8282a'][i];
      c.fillStyle = col; c.beginPath(); c.ellipse(x, base - 22, 20, 22, 0, 0, 7); c.fill(); c.beginPath(); c.arc(x, base - 52, 16, 0, 7); c.fill();
      c.beginPath(); c.moveTo(x - 14, base - 62); c.lineTo(x - 10, base - 76); c.lineTo(x - 4, base - 64); c.fill(); c.beginPath(); c.moveTo(x + 14, base - 62); c.lineTo(x + 10, base - 76); c.lineTo(x + 4, base - 64); c.fill();
      c.fillStyle = '#222'; c.fillRect(x - 7, base - 55, 3, 3); c.fillRect(x + 4, base - 55, 3, 3);
    }
    tag(80, 'キーホルダー ¥600'); tag(400, 'タワーにゃん ¥1,500');
  } else if (r === 4) { // pennants + postcard packs
    const col = ['#b8202a', '#1d2a5a', '#1f6a3a', '#5a2a7a'];
    for (let i = 0; i < 6; i++) { const x = 8 + i * 42; c.fillStyle = col[i % 4]; c.beginPath(); c.moveTo(x, 8); c.lineTo(x + 36, 8); c.lineTo(x + 18, base); c.fill(); c.fillStyle = '#f2d27a'; c.fillRect(x + 4, 12, 28, 3); }
    for (let i = 0; i < 6; i++) { const x = 270 + i * 40; c.fillStyle = '#f4f0e6'; c.fillRect(x, base - 52, 34, 52); c.fillStyle = ['#14204a', '#f0a050', '#2a4a7a'][i % 3]; c.fillRect(x + 3, base - 49, 28, 30); miniTower(c, x + 17, base - 20, 26); }
    tag(110, 'ペナント ¥900'); tag(380, 'ポストカード ¥300');
  } else { // T-shirts folded + mugs
    for (let i = 0; i < 5; i++) { const x = 8 + i * 52, col = ['#1d1d22', '#f2f0ea', '#e2561f', '#1d2a5a', '#f2f0ea'][i]; for (let k = 0; k < 3; k++) { c.fillStyle = col; c.fillRect(x, base - 16 - k * 17, 46, 15); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x, base - 2 - k * 17, 46, 1); } miniTower(c, x + 23, base - 37, 12, col === '#e2561f' ? '#fff' : '#e2561f'); }
    for (let i = 0; i < 6; i++) { const x = 290 + i * 36; c.fillStyle = ['#f4f0e8', '#e2561f', '#1d2a5a'][i % 3]; c.fillRect(x, base - 40, 26, 40); c.strokeStyle = c.fillStyle; c.lineWidth = 4; c.beginPath(); c.arc(x + 28, base - 20, 8, -1.4, 1.4); c.stroke(); }
    tag(130, 'Tシャツ ¥2,800'); tag(390, 'マグ MUG ¥1,200');
  }
}

// ═════════════════════════════════════════ geometry ═════════════════════════════════════════
const col = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };
class Geo {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.vc = 0; }
  /** quad a b c d (world [x,y,z]); uv cell r maps a→(u0,v0) b→(u1,v0) c→(u1,v1) d→(u0,v1); faces cross(b-a, d-a) unless
   * `hint` (a normal) disagrees, then it is flipped. */
  quad(a, b, c, d, r, k, hint) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = d[0] - a[0], e2y = d[1] - a[1], e2z = d[2] - a[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let flip = false;
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { flip = true; nx = -nx; ny = -ny; nz = -nz; }
    const i = this.vc, R = r || CL.white, P = [a, b, c, d], UV = [[R.u0, R.v0], [R.u1, R.v0], [R.u1, R.v1], [R.u0, R.v1]];
    for (let q = 0; q < 4; q++) { this.p.push(P[q][0], P[q][1], P[q][2]); this.n.push(nx, ny, nz); this.u.push(UV[q][0], UV[q][1]); this.c.push(k[0], k[1], k[2]); }
    this.vc += 4;
    if (flip) this.i.push(i, i + 2, i + 1, i, i + 3, i + 2); else this.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  tri(a, b, c, ua, ub, uc, k, nrm) {
    const i = this.vc;
    for (const [p, uv] of [[a, ua], [b, ub], [c, uc]]) { this.p.push(p[0], p[1], p[2]); this.n.push(nrm[0], nrm[1], nrm[2]); this.u.push(uv[0], uv[1]); this.c.push(k[0], k[1], k[2]); }
    this.vc += 3;
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (cr[0] * nrm[0] + cr[1] * nrm[1] + cr[2] * nrm[2] >= 0) this.i.push(i, i + 1, i + 2); else this.i.push(i, i + 2, i + 1);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// side frames: n = outward normal, t = right-hand when facing the glass
const SIDES = [{ nx: 0, nz: -1, tx: 1, tz: 0 }, { nx: 1, nz: 0, tx: 0, tz: 1 }, { nx: 0, nz: 1, tx: -1, tz: 0 }, { nx: -1, nz: 0, tx: 0, tz: -1 }];
let CX = 0, CZ = 0, Y0 = 0, HH = 3.6;
const W = (F, a, d, h) => [CX + F.tx * a + F.nx * d, Y0 + h, CZ + F.tz * a + F.nz * d];
const V = (F, a, d, h) => [F.tx * a + F.nx * d, h, F.tz * a + F.nz * d];
const yawOut = F => Math.atan2(F.nx, F.nz), yawIn = F => Math.atan2(-F.nx, -F.nz);
/** plane centred at (a, d, h): R / U are the viewer's right / up as (a, d, h) vectors; it faces R × U (the viewer). */
function plane(g, F, a, d, h, R, U, w, ht, r, k) {
  const c = W(F, a, d, h), rw = V(F, R[0], R[1], R[2]), uw = V(F, U[0], U[1], U[2]);
  const P = (sx, sy) => [c[0] + rw[0] * sx * w / 2 + uw[0] * sy * ht / 2, c[1] + rw[1] * sx * w / 2 + uw[1] * sy * ht / 2, c[2] + rw[2] * sx * w / 2 + uw[2] * sy * ht / 2];
  g.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), r, k);
}
// faces of a frame-aligned box: o.top / o.out (+n face) / o.in (−n face) / o.right (+t) / o.left (−t) / o.all: uv cells;
// o.skip: letters of faces to leave out ('t' top, 'b' bottom, 'o' out, 'i' in, 'r' right, 'l' left)
function box(g, F, a0, a1, d0, d1, h0, h1, k, o = {}) {
  const s = o.skip || '', A = o.all || null, P = (a, d, h) => W(F, a, d, h);
  if (!s.includes('t')) g.quad(P(a0, d0, h1), P(a1, d0, h1), P(a1, d1, h1), P(a0, d1, h1), o.top || A, k);
  if (!s.includes('b')) g.quad(P(a0, d1, h0), P(a1, d1, h0), P(a1, d0, h0), P(a0, d0, h0), o.bottom || A, k);
  if (!s.includes('o')) g.quad(P(a1, d1, h0), P(a0, d1, h0), P(a0, d1, h1), P(a1, d1, h1), o.out || A, o.kOut || k);
  if (!s.includes('i')) g.quad(P(a0, d0, h0), P(a1, d0, h0), P(a1, d0, h1), P(a0, d0, h1), o.in || A, o.kIn || k);
  if (!s.includes('r')) g.quad(P(a1, d0, h0), P(a1, d1, h0), P(a1, d1, h1), P(a1, d0, h1), o.right || A, k);
  if (!s.includes('l')) g.quad(P(a0, d1, h0), P(a0, d0, h0), P(a0, d0, h1), P(a0, d1, h1), o.left || A, k);
}
/** vertical cylinder at (a, d) from h0 (radius r0) to h1 (r1); caps: 't' / 'b' */
function cyl(g, F, a, d, h0, h1, r0, r1, seg, k, caps = 't', r = null) {
  const c = W(F, a, d, 0);
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg * Math.PI * 2, t1 = (i + 1) / seg * Math.PI * 2, tm = (t0 + t1) / 2;
    g.quad([c[0] + Math.cos(t0) * r0, Y0 + h0, c[2] + Math.sin(t0) * r0], [c[0] + Math.cos(t1) * r0, Y0 + h0, c[2] + Math.sin(t1) * r0],
      [c[0] + Math.cos(t1) * r1, Y0 + h1, c[2] + Math.sin(t1) * r1], [c[0] + Math.cos(t0) * r1, Y0 + h1, c[2] + Math.sin(t0) * r1], r, k, [Math.cos(tm), 0, Math.sin(tm)]);
  }
  if (caps.includes('t')) disc(g, [c[0], Y0 + h1, c[2]], r1, seg, 1, r, k);
  if (caps.includes('b')) disc(g, [c[0], Y0 + h0, c[2]], r0, seg, -1, r, k);
}
/** horizontal disc facing up (dir 1) or down (-1); uv = the cell's inscribed circle */
function disc(g, c, rad, seg, dir, r, k) {
  const R = r || CL.white, cu = (R.u0 + R.u1) / 2, cv = (R.v0 + R.v1) / 2, hu = (R.u1 - R.u0) / 2, hv = (R.v1 - R.v0) / 2;
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg * Math.PI * 2, t1 = (i + 1) / seg * Math.PI * 2;
    g.tri(c, [c[0] + Math.cos(t0) * rad, c[1], c[2] + Math.sin(t0) * rad], [c[0] + Math.cos(t1) * rad, c[1], c[2] + Math.sin(t1) * rad],
      [cu, cv], [cu + Math.cos(t0) * hu, cv + Math.sin(t0) * hv], [cu + Math.cos(t1) * hu, cv + Math.sin(t1) * hv], k, [0, dir, 0]);
  }
}
/** square-section or round tube between two world points (sides only) */
function tube(g, A, B, rad, seg, k) {
  const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], L = Math.hypot(dx, dy, dz); if (L < 1e-5) return;
  const w = [dx / L, dy / L, dz / L];
  let u = Math.abs(w[1]) < 0.95 ? [w[2], 0, -w[0]] : [0, -w[2], w[1]]; const ul = Math.hypot(...u); u = u.map(x => x / ul);
  const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg * Math.PI * 2, t1 = (i + 1) / seg * Math.PI * 2, tm = (t0 + t1) / 2;
    const o0 = [0, 1, 2].map(j => (u[j] * Math.cos(t0) + v[j] * Math.sin(t0)) * rad), o1 = [0, 1, 2].map(j => (u[j] * Math.cos(t1) + v[j] * Math.sin(t1)) * rad);
    const nm = [0, 1, 2].map(j => u[j] * Math.cos(tm) + v[j] * Math.sin(tm));
    g.quad([A[0] + o0[0], A[1] + o0[1], A[2] + o0[2]], [A[0] + o1[0], A[1] + o1[1], A[2] + o1[2]], [B[0] + o1[0], B[1] + o1[1], B[2] + o1[2]], [B[0] + o0[0], B[1] + o0[1], B[2] + o0[2]], null, k, nm);
  }
}
/** world-aligned horizontal grid of quads tiled with cell r every `t` m (sub = subdivision), facing up/down; kf(x, z) → colour */
function hgrid(g, x0, z0, x1, z1, y, t, r, kf, dir = 1, subd = 1) {
  const s = t / subd;
  for (let i = Math.floor(x0 / s); i * s < x1 - 1e-6; i++) for (let j = Math.floor(z0 / s); j * s < z1 - 1e-6; j++) {
    const xa = Math.max(x0, i * s), xb = Math.min(x1, (i + 1) * s), za = Math.max(z0, j * s), zb = Math.min(z1, (j + 1) * s);
    if (xb - xa < 1e-4 || zb - za < 1e-4) continue;
    const ox = Math.floor(i / subd) * t, oz = Math.floor(j / subd) * t;
    const fu = q => r.u0 + (r.u1 - r.u0) * ((q - ox) / t), fv = q => r.v1 - (r.v1 - r.v0) * ((q - oz) / t);
    const a = [xa, y, za], b = [xb, y, za], c = [xb, y, zb], d = [xa, y, zb];
    // per-vertex colour → build manually so each corner gets its own tint
    const k = [kf(xa, za), kf(xb, za), kf(xb, zb), kf(xa, zb)], idx = g.vc;
    const P = [a, b, c, d], UV = [[fu(xa), fv(za)], [fu(xb), fv(za)], [fu(xb), fv(zb)], [fu(xa), fv(zb)]];
    for (let q = 0; q < 4; q++) { g.p.push(...P[q]); g.n.push(0, dir, 0); g.u.push(...UV[q]); g.c.push(...k[q]); }
    g.vc += 4;
    // a→b→c is +x then +z: cross = (+x)×(+z) = −y → for dir 1 use the reversed winding
    if (dir > 0) g.i.push(idx, idx + 2, idx + 1, idx, idx + 3, idx + 2); else g.i.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
  }
}
/** rectangle minus holes → list of rects [x0,z0,x1,z1] */
function rectMinus(R, holes) {
  let out = [R];
  for (const h of holes) {
    const next = [];
    for (const q of out) {
      if (h[2] <= q[0] || h[0] >= q[2] || h[3] <= q[1] || h[1] >= q[3]) { next.push(q); continue; }
      if (h[1] > q[1]) next.push([q[0], q[1], q[2], h[1]]);
      if (h[3] < q[3]) next.push([q[0], h[3], q[2], q[3]]);
      const z0 = Math.max(q[1], h[1]), z1 = Math.min(q[3], h[3]);
      if (h[0] > q[0]) next.push([q[0], z0, h[0], z1]);
      if (h[2] < q[2]) next.push([h[2], z0, q[2], z1]);
    }
    out = next;
  }
  return out;
}

// ═════════════════════════════════════════ plan + build ═════════════════════════════════════════
function solid(F, a0, a1, d0, d1) { // frame box → world rect in room.solids
  const p = W(F, a0, d0, 0), q = W(F, a1, d1, 0);
  const s = { x0: Math.min(p[0], q[0]), z0: Math.min(p[2], q[2]), x1: Math.max(p[0], q[0]), z1: Math.max(p[2], q[2]), towerdeck: true };
  room.solids.push(s); MY.solids.push(s);
}
function spot(o) { const s = layout.addSpot({ room: room.id, y: room.y, data: {}, ...o }); MY.spots.push(s); return s; }
function person(F, a, d, yaw, opts) {
  try {
    const p = W(F, a, d, 0);
    const h = peds.spawnStatic?.(p[0], p[2], yaw, { y: room.y, ...opts });
    if (h) { MY.statics.push(h); return h; }
  } catch (e) { console.warn('[towerdeck] static', e); }
  return null;
}
const sideOf = (dx, dz) => { const v = [-dz, dx, dz, -dx]; let b = 0; for (let i = 1; i < 4; i++) if (v[i] > v[b]) b = i; return b; };
const toAD = (F, x, z) => ({ a: (x - CX) * F.tx + (z - CZ) * F.tz, d: (x - CX) * F.nx + (z - CZ) * F.nz });

function build(r) {
  room = r;
  const low = G.quality && G.quality.level === 'low';
  CX = room.cx; CZ = room.cz; Y0 = room.y; HH = room.h || 3.6;
  const HX = (room.x1 - room.x0) / 2, HZ = (room.z1 - room.z0) / 2;
  const core = (room.data && room.data.core) || room.solids[0];
  const KX = (core.x1 - core.x0) / 2, KZ = (core.z1 - core.z0) / 2;
  const sameRect = (a, b) => Math.abs(a.x0 - b.x0) < 0.01 && Math.abs(a.z0 - b.z0) < 0.01 && Math.abs(a.x1 - b.x1) < 0.01 && Math.abs(a.z1 - b.z1) < 0.01;
  const columns = room.solids.filter(s => !s.towerdeck && !sameRect(s, core));
  const holes = ((room.data && room.data.lookDown) || []).map(h => ({ ...h }));
  const FR = SIDES.map((S, s) => ({ ...S, s, D: s % 2 ? HX : HZ, A: s % 2 ? HZ : HX, CD: s % 2 ? KX : KZ, CA: s % 2 ? KZ : KX, lift: false, holes: [] }));
  // lift faces (from the lift spots of this room — never moved, never covered)
  for (const sp of layout.SPOTS) if (sp.room === room.id && sp.kind === 'lift') FR[sideOf(sp.x - CX, sp.z - CZ)].lift = true;
  for (const h of holes) {
    const mx = (h.x0 + h.x1) / 2, mz = (h.z0 + h.z1) / 2, F = FR[sideOf(mx - CX, mz - CZ)];
    const p = toAD(F, h.x0, h.z0), q = toAD(F, h.x1, h.z1);
    F.holes.push({ a0: Math.min(p.a, q.a), a1: Math.max(p.a, q.a), d0: Math.min(p.d, q.d), d1: Math.max(p.d, q.d) });
  }
  const free = [1, 3, 0, 2].filter(s => !FR[s].lift);
  const cafeF = free.length ? FR[free[0]] : null, souvF = free.length > 1 ? FR[free[1]] : null;

  // direction plaques: the five named places + the Akari Tower across town
  const blk = layout.blockIJ ? layout.blockIJ(1, 3) : null, P = layout.POI || {}, PER = layout.PERIM || {};
  const sky = layout.ROOMS.find(q => q.kind === 'skydeck');
  const places = [
    P.scramble && { jp: '灯町スクランブル', en: 'Akarimachi Scramble', x: P.scramble.x, z: P.scramble.z },
    PER.waterZ0 && { jp: '運河', en: 'The Canal', x: CX, z: (PER.waterZ0 + (PER.waterZ1 || PER.waterZ0 + 40)) / 2 },
    P.station && { jp: '灯町駅', en: 'Akarimachi Station', x: P.station.x, z: P.station.z },
    P.shrine && { jp: '鈴ノ森神社', en: 'Suzunomori Shrine', x: P.shrine.x, z: P.shrine.z },
    blk && { jp: '鈴ノ森公園', en: 'Suzunomori Park', x: blk.cx, z: blk.cz },
    sky && { jp: '灯町タワー', en: 'Akari Tower Sky Deck', x: sky.cx, z: sky.cz },
  ].filter(Boolean);
  PLAQ = []; const plaqPos = [];
  const used = [[], [], [], []];
  places.forEach((pl, i) => {
    const dx = pl.x - CX, dz = pl.z - CZ, dist = Math.round(Math.hypot(dx, dz) / 10) * 10;
    const F = FR[sideOf(dx, dz)], ad = toAD(F, pl.x, pl.z);
    let a = ad.a / Math.max(0.01, ad.d) * (F.D - 0.3);
    for (const hl of F.holes) if (a > hl.a0 - 0.45 && a < hl.a1 + 0.45) a = a >= (hl.a0 + hl.a1) / 2 ? hl.a1 + 0.48 : hl.a0 - 0.48;
    const TA = -Math.min(3.4, F.A - 1.2);
    if (Math.abs(a - TA) < 0.65) a = a > TA ? TA + 0.68 : TA - 0.68;
    for (let it = 0; it < 4; it++) for (const b of used[F.s]) if (Math.abs(a - b) < 0.5) a = a >= b ? b + 0.52 : b - 0.52;
    a = Math.max(-F.A + 0.5, Math.min(F.A - 0.5, a));
    used[F.s].push(a);
    const key = 'plq' + i; PLAQ.push({ key, jp: pl.jp, en: pl.en, dist, below: dist < 130 }); plaqPos.push({ F, a, key });
  });
  // hanging signs over the lift faces: arrows to the café / souvenirs (front = seen from the lifts, back = from the glass)
  HANG = []; const hangPos = [];
  const L_CAFE = ['カフェ', 'CAFÉ'], L_SOUV = ['おみやげ', 'SOUVENIRS'];
  const label = s => (cafeF && cafeF.s === s ? L_CAFE : souvF && souvF.s === s ? L_SOUV : null);
  FR.forEach(F => {
    if (!F.lift) return;
    const fr = { key: 'hang' + F.s + 'f', left: label((F.s + 3) % 4), right: label((F.s + 1) % 4) };
    const bk = { key: 'hang' + F.s + 'b', left: fr.right, right: fr.left };
    if (!fr.left && !fr.right) return;
    HANG.push(fr, bk); hangPos.push({ F, fr: fr.key, bk: bk.key });
  });

  const t0 = performance.now();
  ATLAS = paintAtlas(low);
  const gB = new Geo(), gL = new Geo(), gM = new Geo(), gG = new Geo(); // base, glow (lights / screens), metal, glass
  const WH = col(0xffffff);

  // ── downlight positions (also bake the light pools into the carpet) ──
  const lights = [];
  FR.forEach(F => {
    for (const a of [-4.8, -2.4, 0, 2.4, 4.8]) if (Math.abs(a) < F.A - 1) lights.push({ F, a, d: F.CD + 2.55 });
    lights.push({ F, a: F.A - 2.2, d: F.D - 1.25 }); // one over the walk near each corner
  });
  const pools = lights.map(l => { const p = W(l.F, l.a, l.d, 0); return [p[0], p[2]]; });
  const glowSpots = [];
  if (cafeF) { const p = W(cafeF, 0, cafeF.CD + 1.6, 0); glowSpots.push([p[0], p[2], 1.6]); }
  if (souvF) { const p = W(souvF, 0, souvF.CD + 1.6, 0); glowSpots.push([p[0], p[2], 1.6]); }
  const carpetK = (x, z) => {
    let f = 0.62;
    for (const [px, pz] of pools) { const q = (x - px) ** 2 + (z - pz) ** 2; if (q < 4) f += 0.55 * Math.exp(-q / 0.55); }
    for (const [px, pz, rr2] of glowSpots) { const q = (x - px) ** 2 + (z - pz) ** 2; f += 0.35 * Math.exp(-q / rr2); }
    f = Math.min(1.45, f); return [f, f, f];
  };

  // ── floor: carpet ring (core → 2.2 m short of the glass), brass edge, amber LED at the glass foot ──
  const CE = Math.min(HX, HZ) - 2.2;
  for (const q of rectMinus([CX - CE, CZ - CE, CX + CE, CZ + CE], [[core.x0, core.z0, core.x1, core.z1]]))
    hgrid(gB, q[0], q[1], q[2], q[3], Y0 + 0.012, 1.0, CL.carpet, carpetK, 1, 2);
  FR.forEach(F => {
    const e = CE * (F.s % 2 ? HX : HZ) / Math.min(HX, HZ);
    box(gM, F, -CE - 0.03, CE + 0.03, e - 0.02, e + 0.03, 0, 0.018, col(0xc8a050), { skip: 'bi' });
    box(gL, F, -F.A + 0.05, F.A - 0.05, F.D - 0.12, F.D - 0.06, 0, 0.005, col(0xff9a40, 0.55), { skip: 'b' });
  });
  // ── look-down panels: caution frame on the three inner sides + lettering beside each panel ──
  FR.forEach(F => {
    for (const hl of F.holes) {
      const e = 0.06, bw = 0.16, d0 = hl.d0 - e - bw, k = col(0xffffff);
      box(gB, F, hl.a0 - e - bw, hl.a1 + e + bw, d0, hl.d0 - e, 0, 0.01, k, { top: CL.caution, skip: 'b' });
      box(gB, F, hl.a0 - e - bw, hl.a0 - e, hl.d0 - e, hl.d1 + e, 0, 0.01, k, { top: CL.caution, skip: 'b' });
      box(gB, F, hl.a1 + e, hl.a1 + e + bw, hl.d0 - e, hl.d1 + e, 0, 0.01, k, { top: CL.caution, skip: 'b' });
      // brass corner studs
      for (const [aa, dd] of [[hl.a0 - e - bw / 2, d0 + bw / 2], [hl.a1 + e + bw / 2, d0 + bw / 2]]) cyl(gM, F, aa, dd, 0, 0.025, 0.05, 0.05, 8, col(0xd8b060));
      // lettering on the floor either side, reading for someone walking out toward the glass
      const lw = 0.95, lh = lw * 160 / 512, dm = (hl.d0 + hl.d1) / 2;
      for (const sgn of [-1, 1]) {
        const ac = sgn < 0 ? hl.a0 - e - bw - 0.12 - lw / 2 : hl.a1 + e + bw + 0.12 + lw / 2;
        plane(gL, F, ac, dm, 0.008, [1, 0, 0], [0, 1, 0], lw, lh, CL.look, col(0xffffff, 0.42));
      }
    }
  });

  // ── ceiling: dark slats under the tower's panels, slot diffusers along the glass, square diffusers, downlights ──
  const CY = Y0 + HH - 0.035, CO = Math.min(HX, HZ) + 0.46;
  for (const q of rectMinus([CX - CO, CZ - CO, CX + CO, CZ + CO], [[core.x0, core.z0, core.x1, core.z1]]))
    hgrid(gB, q[0], q[1], q[2], q[3], CY, 1.2, CL.ceil, () => [0.85, 0.85, 0.85], -1, 1);
  const DN = [0, -1, 0];
  FR.forEach(F => {
    // slot diffuser along the glass head
    { const a0 = -F.A + 0.6, a1 = F.A - 0.6, d0 = F.D - 0.05, d1 = F.D + 0.12, h = HH - 0.04; gB.quad(W(F, a0, d0, h), W(F, a1, d0, h), W(F, a1, d1, h), W(F, a0, d1, h), CL.grille, col(0xffffff, 0.8), DN); }
    if (!low) for (const a of [-3.6, 3.6]) { const d = F.D - 2.2, h = HH - 0.042, s = 0.3; gB.quad(W(F, a - s, d - s, h), W(F, a + s, d - s, h), W(F, a + s, d + s, h), W(F, a - s, d + s, h), CL.diff, col(0xffffff, 0.9), DN); }
    // core soffit with a warm cove line and pucks
    const sd = F.CD + 0.8, sa = F.s % 2 === 0 ? F.CA + 0.8 : F.CA, sh = HH - 0.42;
    box(gB, F, -sa, sa, F.CD, sd, sh, HH - 0.03, col(0x2a2420), { skip: 't', all: CL.wood });
    box(gL, F, -sa, sa, sd, sd + 0.012, sh - 0.025, sh + 0.0, col(0xffb060, 0.9), { skip: 'tbi' });
    for (let a = -F.CA + 0.6; a <= F.CA - 0.55; a += 1.2) disc(gL, W(F, a, F.CD + 0.42, sh - 0.004), 0.06, 10, -1, CL.disc, col(0xfff0d8, 1));
  });
  for (const l of lights) { disc(gL, W(l.F, l.a, l.d, HH - 0.045), 0.085, 12, -1, CL.disc, col(0xfff0d8, 1)); if (!low) cyl(gM, l.F, l.a, l.d, HH - 0.06, HH - 0.04, 0.1, 0.1, 12, col(0x6a6a6e), ''); }

  // ── telescopes (one per side, left of the look-down panel) + scope spots ──
  const ORG = col(0xd8551f), CHROME = col(0xd8dce2), DARKM = col(0x2a2c30), RUB = col(0x111214);
  FR.forEach(F => {
    const a = -Math.min(3.4, F.A - 1.2), d = F.D - 0.55;
    cyl(gM, F, a, d, 0, 0.04, 0.24, 0.22, 16, DARKM);
    cyl(gB, F, a, d, 0.04, 1.0, 0.085, 0.065, 12, ORG, '');
    cyl(gM, F, a, d, 0.04, 0.12, 0.11, 0.1, 12, CHROME, '');
    box(gM, F, a - 0.14, a + 0.14, d - 0.05, d + 0.05, 0.98, 1.1, DARKM);
    box(gM, F, a + 0.14, a + 0.17, d - 0.04, d + 0.04, 1.02, 1.28, DARKM); box(gM, F, a - 0.17, a - 0.14, d - 0.04, d + 0.04, 1.02, 1.28, DARKM);
    // coin box on the inner side of the post
    box(gB, F, a - 0.075, a + 0.075, d - 0.15, d - 0.06, 0.74, 0.94, col(0xb8bcc2), { in: CL.coin, kIn: col(0xffffff) });
    // head: body, hood, lenses out, eyepieces in, label on the inner face
    box(gB, F, a - 0.21, a + 0.21, d - 0.19, d + 0.2, 1.12, 1.4, ORG, { in: CL.scopeLbl, kIn: col(0xffffff, 0.95) });
    box(gM, F, a - 0.225, a + 0.225, d - 0.23, d + 0.22, 1.4, 1.43, CHROME);
    for (const s of [-0.1, 0.1]) {
      tube(gM, W(F, a + s, d + 0.2, 1.27), W(F, a + s, d + 0.31, 1.27), 0.075, 12, CHROME);
      plane(gB, F, a + s, d + 0.312, 1.27, [-1, 0, 0], [0, 0, 1], 0.13, 0.13, CL.disc, col(0x203048, 0.8));
      tube(gB, W(F, a + s * 0.62, d - 0.19, 1.3), W(F, a + s * 0.62, d - 0.29, 1.3), 0.035, 10, RUB);
    }
    box(gB, F, a - 0.21, a + 0.21, d - 0.24, d - 0.19, 1.34, 1.4, RUB); // brow pad
    solid(F, a - 0.26, a + 0.26, d - 0.27, d + 0.34);
    const sp = W(F, a, d - 0.78, 0);
    spot({ id: 'towerdeck-scope-' + 'NESW'[F.s], kind: 'scope', x: sp[0], z: sp[2], yaw: yawOut(F), r: 0.9, label: 'Telescope ¥100', jp: '望遠鏡', data: { side: 'NESW'[F.s] } });
  });

  // ── brass direction plaques on the rail (angled lecterns, the arrow points at the place) ──
  const BR = col(0xc8a050), cs = Math.cos(0.7), sn = Math.sin(0.7);
  for (const p of plaqPos) {
    const F = p.F, d = F.D - 0.36, a = p.a;
    plane(gB, F, a, d, 1.0, [1, 0, 0], [0, cs, sn], 0.42, 0.26, CL[p.key], col(0xffffff, 0.95));
    // back + edges of the plate
    box(gM, F, a - 0.225, a + 0.225, d - 0.11, d + 0.11, 0.86, 0.9, BR);
    box(gM, F, a - 0.02, a + 0.02, d + 0.02, d + 0.13, 0.9, 0.97, BR);
    box(gM, F, a - 0.03, a + 0.03, d + 0.09, d + 0.13, 0.0, 0.88, col(0x8a8e94));
  }

  // ── corner benches round the lattice columns (seats face the glass) ──
  const LEA = col(0xffffff, 0.9), PLI = col(0x1c1a18), FS = SIDES[0];
  const wbox = (g, x0, x1, z0, z1, h0, h1, k, o) => box(g, FS, x0 - CX, x1 - CX, CZ - z1, CZ - z0, h0, h1, k, o);
  const benchSeats = [];
  for (const c of columns) {
    const sx = Math.sign((c.x0 + c.x1) / 2 - CX) || 1, sz = Math.sign((c.z0 + c.z1) / 2 - CZ) || 1, dp = 0.5;
    const xo = sx > 0 ? c.x1 : c.x0, zo = sz > 0 ? c.z1 : c.z0;
    const zA = Math.min(c.z0, zo + sz * dp), zB = Math.max(c.z1, zo + sz * dp), xA = Math.min(xo, xo + sx * dp), xB = Math.max(xo, xo + sx * dp);
    // bench X (along the x-outer face, wraps the outer corner)
    wbox(gB, xA + 0.04, xB - 0.04, zA + 0.04, zB - 0.04, 0, 0.36, PLI);
    wbox(gB, xA, xB, zA, zB, 0.36, 0.45, LEA, { all: CL.leather });
    // bench Z (along the z-outer face)
    const zC = Math.min(zo, zo + sz * dp), zD = Math.max(zo, zo + sz * dp);
    wbox(gB, c.x0 + 0.04, c.x1 - 0.04, zC + 0.04, zD - 0.04, 0, 0.36, PLI);
    wbox(gB, c.x0, c.x1, zC, zD, 0.36, 0.45, LEA, { all: CL.leather });
    // backrests against the column faces
    wbox(gB, sx > 0 ? xo - 0.07 : xo, sx > 0 ? xo : xo + 0.07, Math.min(c.z0, zA), Math.max(c.z1, zB), 0.45, 0.86, LEA, { all: CL.leather });
    wbox(gB, c.x0, c.x1, sz > 0 ? zo - 0.07 : zo, sz > 0 ? zo : zo + 0.07, 0.45, 0.86, LEA, { all: CL.leather });
    const s1 = { x0: xA, z0: zA, x1: xB, z1: zB, towerdeck: true }, s2 = { x0: c.x0, z0: zC, x1: c.x1, z1: zD, towerdeck: true };
    room.solids.push(s1, s2); MY.solids.push(s1, s2);
    benchSeats.push({ x: xo + sx * 0.26, z: (c.z0 + c.z1) / 2, yaw: Math.atan2(sx, 0) });
  }

  // ── lift faces: posters at the ends of the core walls, hanging direction signs ──
  FR.forEach(F => {
    if (!F.lift) return;
    const posters = F.s === 2 ? ['guide', 'posterTop'] : ['poster333', 'posterNight'];
    [-1, 1].forEach(sg => {
      const a = sg * (F.CA - 0.42), d = F.CD + 0.025;
      if (Math.abs(a) < 2.2) return; // no room beside the lift doors
      box(gB, F, a - 0.33, a + 0.33, F.CD, d, 0.86, 2.14, col(0x1a1a1c), { skip: 'b' });
      plane(gL, F, a, d + 0.002, 1.5, [-1, 0, 0], [0, 0, 1], 0.6, 1.2, CL[posters[sg < 0 ? 1 : 0]], col(0xffffff, 0.5));
    });
  });
  for (const hp of hangPos) {
    const F = hp.F, d = F.CD + 2.25, h = 2.55, w = 2.0, ht = w * 80 / 512;
    box(gB, F, -w / 2 - 0.03, w / 2 + 0.03, d - 0.03, d + 0.03, h - ht / 2 - 0.03, h + ht / 2 + 0.03, col(0x111214));
    plane(gL, F, 0, d - 0.032, h, [1, 0, 0], [0, 0, 1], w, ht, CL[hp.fr], col(0xffffff, 0.75));
    plane(gL, F, 0, d + 0.032, h, [-1, 0, 0], [0, 0, 1], w, ht, CL[hp.bk], col(0xffffff, 0.75));
    for (const a of [-0.8, 0.8]) box(gM, F, a - 0.008, a + 0.008, d - 0.008, d + 0.008, h + ht / 2 + 0.03, HH - 0.04, col(0x9a9ea4), { skip: 'tb' });
  }

  // ── café kiosk ──
  if (cafeF) {
    const F = cafeF, D0 = F.CD, aw = Math.min(2.6, F.CA - 0.25);
    // back counter + worktop + machines
    box(gB, F, -aw, aw, D0, D0 + 0.6, 0, 0.9, col(0xffffff), { out: CL.cabinet, all: CL.wood, skip: 'b' });
    box(gB, F, -aw - 0.02, aw + 0.02, D0, D0 + 0.64, 0.9, 0.94, col(0xd8d2c6), { skip: 'b' });
    box(gM, F, -2.25, -1.35, D0 + 0.1, D0 + 0.52, 0.94, 1.4, col(0xffffff), { out: CL.espresso });
    box(gB, F, -0.95, -0.35, D0 + 0.08, D0 + 0.56, 0.94, 1.62, col(0xffffff), { out: CL.softserve, all: null, top: null });
    for (const a of [-0.78, -0.52]) { box(gM, F, a - 0.03, a + 0.03, D0 + 0.56, D0 + 0.66, 1.18, 1.26, CHROME); }
    if (!low) {
      cyl(gM, F, 0.15, D0 + 0.3, 0.94, 1.3, 0.09, 0.08, 10, col(0x2a2c30)); cyl(gB, F, 0.15, D0 + 0.3, 1.3, 1.42, 0.07, 0.09, 10, col(0x5a3a26));
      for (let i = 0; i < 4; i++) cyl(gB, F, 0.55 + i * 0.16, D0 + 0.3, 0.94, 1.12 + (i % 2) * 0.06, 0.045, 0.05, 10, col(i % 2 ? 0xf4efe4 : 0xe2561f));
      box(gB, F, 1.35, 2.2, D0 + 0.1, D0 + 0.5, 0.94, 1.05, col(0x9a9ea4)); // sink / drip tray
      cyl(gM, F, 1.75, D0 + 0.15, 1.05, 1.3, 0.015, 0.015, 6, CHROME, '');
    }
    // menus on the core wall + header on the soffit
    const md = D0 + 0.012;
    [[-1.7, 'menu1'], [0, 'menu2'], [1.7, 'menu3']].forEach(([a, k]) => {
      box(gB, F, a - 0.82, a + 0.82, D0, md, 1.68, 2.62, col(0x1a1612), { skip: 'b' });
      plane(gL, F, a, md + 0.002, 2.15, [-1, 0, 0], [0, 0, 1], 1.56, 1.56 * 190 / 300, CL[k], col(0xffffff, 0.62));
    });
    plane(gL, F, 0, D0 + 0.8 + 0.014, HH - 0.23, [-1, 0, 0], [0, 0, 1], 2.0, 2.0 * 96 / 512 * 1.0, CL.cafeSign, col(0xffffff, 0.85));
    // front counter
    const fa = Math.min(1.9, F.CA - 0.6), f0 = D0 + 1.3, f1 = D0 + 1.88;
    box(gB, F, -fa, fa, f0, f1, 0, 1.0, col(0xffffff), { out: CL.cafeFront, all: CL.wood, skip: 'b' });
    box(gB, F, -fa - 0.04, fa + 0.04, f0 - 0.04, f1 + 0.1, 1.0, 1.05, col(0xe6e0d4), { skip: 'b' });
    box(gL, F, -fa, fa, f1 + 0.1, f1 + 0.11, 0.985, 1.0, col(0xffb060, 0.7), { skip: 'tbi' }); // under-lip glow
    // pastry case (glass) with pastries
    box(gM, F, -1.6, -0.5, f0 + 0.05, f1 - 0.02, 1.05, 1.09, col(0x6a6e74));
    plane(gB, F, -1.05, f0 + 0.3, 1.14, [1, 0, 0], [0, 1, 0], 1.0, 0.36, CL.pastry, col(0xffffff, 1.1));
    box(gG, F, -1.6, -0.5, f0 + 0.05, f1 - 0.02, 1.09, 1.36, col(0xd8ecf4), { skip: 'b' });
    box(gB, F, 0.55, 0.9, f0 + 0.15, f0 + 0.42, 1.05, 1.15, col(0x2a2c30)); // register
    plane(gL, F, 0.725, f0 + 0.43, 1.2, [-1, 0, 0], [0, 0.3, 1], 0.24, 0.16, CL.register, col(0xffffff, 0.7));
    box(gB, F, 0.62, 0.84, f0 + 0.3, f0 + 0.36, 1.15, 1.32, col(0x2a2c30));
    if (!low) {
      // tent card, napkins, cups with lids
      plane(gB, F, 1.35, f1 - 0.05, 1.12, [-1, 0, 0], [0, 0.35, 1], 0.24, 0.12, CL.tent, col(0xffffff));
      box(gB, F, 1.1, 1.22, f0 + 0.2, f0 + 0.3, 1.05, 1.16, col(0xd8d8d0));
      for (let i = 0; i < 3; i++) { cyl(gB, F, 0.1 + i * 0.12, f0 + 0.25, 1.05, 1.17, 0.035, 0.042, 10, col(0xf4efe4)); cyl(gB, F, 0.1 + i * 0.12, f0 + 0.25, 1.17, 1.185, 0.044, 0.044, 10, col(0x2a2a2e)); }
    }
    solid(F, -aw, aw, D0, D0 + 0.66);
    solid(F, -fa - 0.04, fa + 0.04, f0 - 0.04, f1 + 0.1);
    // two standing tables out on the carpet
    const tables = [[3.75, D0 + 3.6], [-3.75, D0 + 3.3]];
    for (const [a, d] of tables) {
      if (Math.abs(a) > F.A - 3.2) continue;
      cyl(gM, F, a, d, 0, 0.03, 0.26, 0.26, 14, DARKM); cyl(gM, F, a, d, 0.03, 1.02, 0.04, 0.04, 8, DARKM, '');
      cyl(gB, F, a, d, 1.02, 1.06, 0.36, 0.36, 18, col(0xffffff), 't', CL.wood);
      if (!low) { cyl(gB, F, a + 0.1, d - 0.08, 1.06, 1.17, 0.035, 0.042, 10, col(0xf4efe4)); cyl(gB, F, a - 0.12, d + 0.06, 1.06, 1.1, 0.06, 0.06, 10, col(0xffffff)); cyl(gB, F, a - 0.12, d + 0.06, 1.1, 1.19, 0.035, 0.0, 8, col(0xd8a058), ''); }
      solid(F, a - 0.36, a + 0.36, d - 0.36, d + 0.36);
    }
    person(F, -0.4, D0 + 0.95, yawOut(F), { pose: 'counter', look: { outfit: 'clerk', seed: 3101 }, glance: true });
    MY.cafeTable = { F, a: tables[0][0], d: tables[0][1] };
  }

  // ── souvenir shop ──
  if (souvF) {
    const F = souvF, D0 = F.CD, aw = Math.min(2.7, F.CA - 0.2), sd = D0 + 0.4;
    // shelving: back panel, uprights, shelves, product fronts
    box(gB, F, -aw, aw, D0, D0 + 0.02, 0, 2.3, col(0x2a221c), { skip: 'b' });
    for (const a of [-aw, -aw / 3, aw / 3, aw]) box(gB, F, a - 0.025, a + 0.025, D0, sd, 0, 2.3, col(0x3a2e24));
    const levels = [0.12, 0.5, 0.88, 1.26, 1.64, 2.02];
    levels.forEach((h, li) => box(gB, F, -aw, aw, D0, sd, h - 0.025, h, col(0xe8e0d0), { skip: '' }));
    const bayW = (2 * aw) / 3;
    for (let li = 0; li < 5; li++) for (let b = 0; b < 3; b++) {
      const a = -aw + bayW * (b + 0.5), h = levels[li] + 0.18, k = (li * 3 + b * 2 + (li > 2 ? 1 : 0)) % 6;
      plane(gB, F, a, D0 + 0.26, h, [-1, 0, 0], [0, 0, 1], bayW - 0.06, 0.34, CL['shelf' + k], col(0xffffff, 1.05));
    }
    // shelf lights under each shelf (warm strip)
    if (!low) for (let li = 1; li < 6; li++) box(gL, F, -aw + 0.05, aw - 0.05, sd - 0.06, sd - 0.03, levels[li] - 0.04, levels[li] - 0.025, col(0xffd8a0, 0.65), { skip: 't' });
    // header on the shelving + sign on the soffit
    box(gB, F, -aw, aw, D0, D0 + 0.08, 2.3, 2.72, col(0x16120e), { skip: 'b' });
    plane(gL, F, 0, D0 + 0.082, 2.51, [-1, 0, 0], [0, 0, 1], 2.1, 2.1 * 96 / 512, CL.souvSign, col(0xffffff, 0.85));
    // counter
    const fa = Math.min(1.7, F.CA - 0.9), f0 = D0 + 1.25, f1 = D0 + 1.83;
    box(gB, F, -fa, fa, f0, f1, 0, 1.0, col(0xffffff), { out: CL.souvFront, all: CL.wood, skip: 'b' });
    box(gB, F, -fa - 0.04, fa + 0.04, f0 - 0.04, f1 + 0.06, 1.0, 1.04, col(0x2a2622), { skip: 'b' });
    box(gB, F, -1.3, -0.95, f0 + 0.12, f0 + 0.4, 1.04, 1.14, col(0x2a2c30));
    plane(gL, F, -1.125, f0 + 0.41, 1.19, [-1, 0, 0], [0, 0.3, 1], 0.24, 0.16, CL.register, col(0xffffff, 0.7));
    if (!low) {
      for (let i = 0; i < 3; i++) box(gB, F, 0.1 + i * 0.3, 0.32 + i * 0.3, f0 + 0.18, f0 + 0.3, 1.04, 1.34 - i * 0.03, col(0xffffff), { all: CL.bag });
      // small tray of keyrings + a stack of boxed models
      box(gB, F, -0.6, -0.2, f0 + 0.25, f1 - 0.08, 1.04, 1.07, col(0x1d2a4a));
      for (let i = 0; i < 3; i++) box(gB, F, 1.05, 1.45, f0 + 0.15, f0 + 0.45, 1.04 + i * 0.09, 1.12 + i * 0.09, col(i % 2 ? 0xe2561f : 0xf2efe8));
    }
    solid(F, -aw, aw, D0, sd + 0.02);
    solid(F, -fa - 0.04, fa + 0.04, f0 - 0.04, f1 + 0.06);
    // pedestal + glass case with the turning lattice model (its own mesh, animated while visible)
    const pa = Math.min(2.55, F.CA - 0.3), pd = D0 + 1.55;
    box(gB, F, pa - 0.24, pa + 0.24, pd - 0.24, pd + 0.24, 0, 1.0, col(0x1c1a18));
    box(gL, F, pa - 0.2, pa + 0.2, pd - 0.2, pd + 0.2, 1.0, 1.02, col(0xffd8a0, 0.8), { skip: 'b' });
    box(gG, F, pa - 0.21, pa + 0.21, pd - 0.21, pd + 0.21, 1.02, 1.6, col(0xd8ecf4), { skip: 'b' });
    solid(F, pa - 0.26, pa + 0.26, pd - 0.26, pd + 0.26);
    MY.spinAt = W(F, pa, pd, 1.025);
    // postcard spinner
    const qa = -pa, qd = pd;
    cyl(gM, F, qa, qd, 0, 0.03, 0.26, 0.26, 12, DARKM); cyl(gM, F, qa, qd, 0.03, 1.72, 0.02, 0.02, 6, CHROME, 't');
    for (let tier = 0; tier < 3; tier++) for (let i = 0; i < 6; i++) {
      const ang = i / 6 * Math.PI * 2 + tier * 0.4, h = 0.75 + tier * 0.33, rx = Math.cos(ang), rz = Math.sin(ang);
      // a postcard facing out from the pole: right = tangent, up = up
      const c = W(F, qa, qd, h), o = [c[0] + rx * 0.14, c[1], c[2] + rz * 0.14], tx = -rz, tz = rx, w = 0.15, ht = 0.15;
      if (low && tier > 0) continue;
      const q = sub(CL.postcard, (i % 4) / 4, 0, (i % 4 + 1) / 4, 1);
      gB.quad([o[0] - tx * w / 2, o[1] - ht / 2, o[2] - tz * w / 2], [o[0] + tx * w / 2, o[1] - ht / 2, o[2] + tz * w / 2], [o[0] + tx * w / 2, o[1] + ht / 2, o[2] + tz * w / 2], [o[0] - tx * w / 2, o[1] + ht / 2, o[2] - tz * w / 2], q, col(0xffffff));
    }
    solid(F, qa - 0.28, qa + 0.28, qd - 0.28, qd + 0.28);
    // pennants hanging from the soffit edge
    if (!low) for (let i = 0; i < 6; i++) {
      const a = -aw + 0.45 + i * (2 * aw - 0.9) / 5, q = sub(CL.pennant, (i % 4) / 4, 0, (i % 4 + 1) / 4, 1);
      plane(gB, F, a, D0 + 0.86, HH - 0.68, [-1, 0, 0], [0, 0, 1], 0.3, 0.5, q, col(0xffffff));
    }
    person(F, 0.7, D0 + 0.85, yawOut(F), { pose: 'counter', look: { outfit: 'clerk', seed: 3202 }, glance: true });
    const sp = W(F, 0, f1 + 0.62, 0);
    spot({ id: 'towerdeck-souvenir', kind: 'souvenir', x: sp[0], z: sp[2], yaw: yawIn(F), r: 1.1, label: 'Souvenirs', jp: 'おみやげ', data: {} });
  }

  // ── meshes ──
  const grp = rooms.group(room); MY.group = grp;
  const add = (g, mat, name, order) => {
    if (!g.vc) return null;
    const m = new THREE.Mesh(g.build(), mat); m.name = 'towerdeck-' + name; m.matrixAutoUpdate = false; m.updateMatrix();
    rooms.prep(m); if (order) m.renderOrder = order;
    grp.add(m); MY.meshes.push(m); ST.calls++; ST.tris += m.geometry.index.count / 3;
    return m;
  };
  add(gB, rooms.litTexMat(ATLAS, { kind: KIND, vertexColors: true, roughness: 0.82 }), 'base');
  add(gL, rooms.litTexMat(ATLAS, { vertexColors: true, glow: 1.0, roughness: 0.6 }), 'glow');
  add(gM, rooms.litTexMat(ATLAS, { kind: KIND, vertexColors: true, roughness: 0.32, metalness: 0.75 }), 'metal');
  add(gG, rooms.litMat(0xcfe6f0, { kind: KIND, transparent: true, opacity: 0.16, roughness: 0.05, glow: 0.05 }), 'glass', 3);

  // the turning lattice model (souvenir case)
  if (MY.spinAt) {
    const g = new Geo(), O = col(0xe2561f), Wt = col(0xf2efe8), Hh = 0.5, legs = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    const wAt = y => 0.11 * Math.exp(-y / 0.18) + 0.006;
    const N = 7;
    for (const [sx, sz] of legs) for (let i = 0; i < N; i++) {
      const y0 = i / N * Hh * 0.82, y1 = (i + 1) / N * Hh * 0.82, k = i === 3 || i === 5 ? Wt : O;
      tube(g, [sx * wAt(y0), y0, sz * wAt(y0)], [sx * wAt(y1), y1, sz * wAt(y1)], 0.006, 4, k);
    }
    for (let i = 1; i < N; i++) { const y = i / N * Hh * 0.82, w = wAt(y); for (let e = 0; e < 4; e++) { const [ax0, az0] = legs[e], [ax1, az1] = legs[(e + 1) % 4]; tube(g, [ax0 * w, y, az0 * w], [ax1 * w, y, az1 * w], 0.003, 3, i % 3 ? O : Wt); } }
    const dk = (y, w, hh) => { g.quad([-w, y + hh, -w], [w, y + hh, -w], [w, y + hh, w], [-w, y + hh, w], null, Wt, [0, 1, 0]); for (const [ax0, az0, ax1, az1] of [[-w, w, w, w], [w, w, w, -w], [w, -w, -w, -w], [-w, -w, -w, w]]) g.quad([ax0, y, az0], [ax1, y, az1], [ax1, y + hh, az1], [ax0, y + hh, az0], null, Wt, [(ax0 + ax1) / 2, 0, (az0 + az1) / 2]); };
    dk(Hh * 0.45, wAt(Hh * 0.45) + 0.012, 0.03); dk(Hh * 0.75, wAt(Hh * 0.75) + 0.008, 0.02);
    tube(g, [0, Hh * 0.8, 0], [0, Hh * 1.06, 0], 0.004, 4, O);
    { const s = 0.15; g.quad([-s, 0, -s], [s, 0, -s], [s, 0, s], [-s, 0, s], null, col(0x1d1a18), [0, 1, 0]); }
    const m = new THREE.Mesh(g.build(), rooms.litTexMat(ATLAS, { vertexColors: true, glow: 0.55, roughness: 0.5 }));
    m.name = 'towerdeck-model'; m.position.set(MY.spinAt[0], MY.spinAt[1], MY.spinAt[2]); rooms.prep(m);
    grp.add(m); MY.spin = m; MY.meshes.push(m); ST.calls++; ST.tris += m.geometry.index.count / 3;
  }

  // ── visitors (after the clerks: statics are shared by every room) ──
  const visitors = [];
  const fN = FR[0], fS = FR[2], fW = souvF || FR[3], fE = cafeF || FR[1];
  // visitors at the glass stand on free floor: give each one that really spawned a small body box so the player walks round
  // them (the static pool is shared by every room and may be full: no person → no invisible wall)
  const atGlass = (F, a, d, yaw, opts) => { if (person(F, a, d, yaw, opts)) solid(F, a - 0.2, a + 0.2, d - 0.2, Math.min(d + 0.2, F.D - 0.3)); };
  visitors.push(() => atGlass(fN, 2.7, fN.D - 0.5, yawOut(fN), { pose: 'phone', look: { outfit: 'casualW', seed: 3303 } }));
  visitors.push(() => { if (benchSeats.length) { const b = benchSeats[2 % benchSeats.length]; try { const h = peds.spawnStatic?.(b.x, b.z, b.yaw, { y: room.y, pose: 'sit', seatH: 0.45, look: { outfit: 'office', seed: 3404 } }); if (h) MY.statics.push(h); } catch (e) { /* none */ } } });
  visitors.push(() => atGlass(fS, 2.4, fS.D - 0.5, yawOut(fS) + 0.25, { pose: 'talk', look: { outfit: 'casual', seed: 3505 } }));
  visitors.push(() => atGlass(fS, 3.05, fS.D - 0.55, yawOut(fS) - 0.35, { pose: 'stand', look: { outfit: 'student', seed: 3606 } }));
  if (MY.cafeTable) visitors.push(() => { const t = MY.cafeTable; if (person(t.F, t.a, t.d + 0.62, yawIn(t.F), { pose: 'stand', look: { outfit: 'nightW', seed: 3707 } })) solid(t.F, t.a - 0.2, t.a + 0.2, t.d + 0.42, t.d + 0.82); });
  void fW; void fE;
  for (const v of visitors) v();

  ST.spots = MY.spots.length; ST.peds = MY.statics.length; ST.tris = Math.round(ST.tris);
  room.data.furnished = 'rooms3/towerdeck';
  built = true;
  const ms = performance.now() - t0;
  if (ms > 40) console.warn('[towerdeck] init ' + ms.toFixed(1) + ' ms');
}

function teardown() {
  for (const m of MY.meshes) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); }
  for (const s of MY.spots) layout.removeSpot(s);
  for (const h of MY.statics) { try { peds.removeStatic?.(h); } catch (e) { /* gone */ } }
  if (room) for (const s of MY.solids) { const k = room.solids.indexOf(s); if (k >= 0) room.solids.splice(k, 1); }
  MY.meshes.length = MY.spots.length = MY.statics.length = MY.solids.length = 0; MY.spin = null;
  ST.calls = ST.tris = ST.spots = ST.peds = 0; built = false;
}

function tryBuild() {
  const r = layout.ROOMS.find(q => q && q.kind === KIND);
  if (!r) return false;
  try { build(r); } catch (e) { teardown(); throw e; }
  return true;
}

export function init() { tryBuild(); }

export function update(dt) {
  if (!built) {
    if (looks > 90) return;
    lookT -= dt; if (lookT > 0) return;
    lookT = 2; looks++; tryBuild(); return;
  }
  if (MY.spin && MY.group && MY.group.visible) MY.spin.rotation.y += dt * 0.5;
}
