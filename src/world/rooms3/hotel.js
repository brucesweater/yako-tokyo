// rooms3/hotel.js — furnishing of the round-3 room of kind "hotel": Capsule Inn Hoshizora (カプセルイン 星空), a capsule hotel.
// One agent owns this file. Called by interiors_c.js: init() once after buildings / room shells / people exist, update(dt)
// every frame. stats() → {calls, tris, spots}.
//
// PROGRESS NOTES (round 3)
//   done: whole room (reception with key board, slipper rack, shoe lockers, luggage scale, rules sign; sleeping hall with
//         two tiers of moulded pods on both walls, blinds, numbers, ladders, reading lights; lockers, vending corner,
//         manga lounge; starry corridor ceiling, ducts, lights), one atlas, colliders, the 'capsule' spot, four statics,
//         blinds animation (lights going on / off behind the blinds, one tablet flicker) only while the room is visible.
//   in progress: —
//   not started: —
//
// Everything is built in the room-local frame of the rooms.js kit (u = right as you walk in, v = into the room, y = up from
// the floor) and derived from rooms.bounds(room): nothing uses world coordinates. Mesh frame = (x = -u, y, z = v), one
// mesh per material placed at toWorld(room, 0, 0) and turned by yawIn(room). Draw calls: main, glow, hot, blind, glass.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { JP_FONT, JP_SERIF } from '../../core/util.js';

const STATS = { calls: 0, tris: 0, spots: [] };
export function stats() { return STATS; }

let BUILT = false, ROOM = null, GROUP = null, HI = true;
let C = null; // build context
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color(), _w = { x: 0, y: 0, z: 0 }, _w2 = { x: 0, y: 0, z: 0 };

// ═════════════════════════════════════ atlas ═════════════════════════════════════
const AS = 1024;
let AX = null, ATLAS = null;
const CL = {};
let WU = 0, WV = 0;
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
function VT(c, s, x, y, px, col, o = {}) { const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * 1.02, px, col, o); }
let sr = 1; const R = () => { sr = (sr * 16807) % 2147483647; return (sr - 1) / 2147483646; };
const PAL = ['#c8323a', '#e8a020', '#2a8a4c', '#2a5fb0', '#7a3fb0', '#e05a90', '#f2d43a', '#20a0c0', '#f07a2a', '#33363a', '#efeee8', '#8ac83a', '#5a2a18', '#1d3b6e'];
const LIGHTC = new Set(['#f2d43a', '#efeee8', '#8ac83a', '#e8a020', '#20a0c0']);
const ink = col => (LIGHTC.has(col) ? '#1a1a1a' : '#ffffff');
function slash(c, x, y, r) { // red prohibition ring + bar
  c.strokeStyle = '#d42a2a'; c.lineWidth = r * 0.18; c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke();
  c.beginPath(); c.moveTo(x - r * 0.7, y - r * 0.7); c.lineTo(x + r * 0.7, y + r * 0.7); c.stroke();
}

function paintAtlas(n) {
  const cv = document.createElement('canvas'); cv.width = cv.height = AS;
  AX = cv.getContext('2d'); AX.fillStyle = '#ffffff'; AX.fillRect(0, 0, AS, AS);
  const list = [];
  const add = (name, w, h, draw) => list.push({ name, w, h, draw });
  add('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  add('logo', 448, 96, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0d1834'); g.addColorStop(1, '#16244c'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { c.fillStyle = `rgba(200,220,255,${0.2 + R() * 0.6})`; c.fillRect(R() * w, R() * h, 1 + R() * 1.4, 1 + R() * 1.4); }
    T(c, 'カプセルイン 星空', w / 2, 38, 40, '#eef4ff'); T(c, 'C A P S U L E   I N N   ·   H O S H I Z O R A', w / 2, 78, 15, '#8fc4ff');
    T(c, '★', 26, 38, 22, '#ffd88a'); T(c, '★', w - 26, 38, 22, '#ffd88a');
  });
  add('keys', 288, 176, (c, w, h) => {
    c.fillStyle = '#3a2a1e'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(0,0,0,${R() * 0.12})`; c.fillRect(0, R() * h, w, 1); }
    c.strokeStyle = '#b8955a'; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6);
    T(c, '鍵  KEYS', w / 2, 15, 12, '#e8d8b0');
    for (let r = 0; r < 4; r++) for (let k = 0; k < 8; k++) {
      const x = 22 + k * 34.8, y = 38 + r * 36;
      c.fillStyle = '#c8a860'; c.beginPath(); c.arc(x, y, 3, 0, 7); c.fill();
      const side = r < 2 ? 'A' : 'B', num = (r % 2) * 8 + k + 1;
      T(c, side + String(num).padStart(2, '0'), x, y + 24, 9, '#e8d8b0');
    }
  });
  add('rules', 200, 280, (c, w, h) => {
    c.fillStyle = '#f6f4ee'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1a2a52'; c.fillRect(0, 0, w, 42); T(c, 'ご利用案内', w / 2, 16, 18, '#ffffff'); T(c, 'HOUSE RULES', w / 2, 33, 10, '#9fc8ff');
    const rows = [['館内は土足禁止', 'Shoes off, slippers on', 'shoe'], ['全館禁煙', 'No smoking anywhere', 'smoke'], ['23時以降はお静かに', 'Quiet after 23:00', 'quiet'],
      ['就寝エリア通話禁止', 'No calls in the pod hall', 'phone'], ['カプセル内飲食禁止', 'No food in the pods', 'food'], ['チェックアウト 10:00', 'Check-out by 10:00', 'clock']];
    rows.forEach(([jp, en, ic], i) => {
      const y = 64 + i * 37, x = 26;
      if (i) { c.fillStyle = '#d8d4ca'; c.fillRect(8, y - 19, w - 16, 1); }
      c.fillStyle = '#ffffff'; c.beginPath(); c.arc(x, y, 14, 0, 7); c.fill();
      c.fillStyle = '#1a2a52'; c.strokeStyle = '#1a2a52'; c.lineWidth = 2;
      if (ic === 'shoe') { c.beginPath(); c.moveTo(x - 8, y + 5); c.lineTo(x - 8, y - 4); c.lineTo(x - 2, y - 4); c.lineTo(x + 1, y + 1); c.lineTo(x + 8, y + 2); c.lineTo(x + 8, y + 5); c.closePath(); c.fill(); slash(c, x, y, 13); }
      else if (ic === 'smoke') { c.fillRect(x - 9, y + 1, 15, 4); c.fillStyle = '#e8a020'; c.fillRect(x + 6, y + 1, 3, 4); c.beginPath(); c.moveTo(x + 6, y - 2); c.quadraticCurveTo(x + 2, y - 6, x + 6, y - 10); c.stroke(); slash(c, x, y, 13); }
      else if (ic === 'quiet') { c.beginPath(); c.arc(x - 1, y, 8, 0.6, 5.7); c.arc(x + 3, y - 2, 6.5, 5.3, 1.0, true); c.closePath(); c.fill(); T(c, 'z', x + 8, y - 7, 9, '#1a2a52'); }
      else if (ic === 'phone') { rr(c, x - 5, y - 9, 10, 18, 2); c.fill(); c.fillStyle = '#9fc8ff'; c.fillRect(x - 3, y - 6, 6, 10); slash(c, x, y, 13); }
      else if (ic === 'food') { c.beginPath(); c.arc(x, y, 8, 0, Math.PI); c.fill(); c.fillRect(x - 9, y - 1, 18, 2); c.beginPath(); c.moveTo(x + 2, y - 2); c.lineTo(x + 9, y - 10); c.moveTo(x + 5, y - 2); c.lineTo(x + 11, y - 9); c.stroke(); slash(c, x, y, 13); }
      else { c.beginPath(); c.arc(x, y, 9, 0, 7); c.stroke(); c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - 7); c.moveTo(x, y); c.lineTo(x - 5, y - 3); c.stroke(); }
      T(c, jp, 48, y - 6, 13, '#1a2340', { a: 'left', max: w - 54 }); T(c, en, 48, y + 9, 9, '#5a6680', { a: 'left', w: 'normal', max: w - 54 });
    });
  });
  add('price', 220, 260, (c, w, h) => {
    c.fillStyle = '#101a30'; c.fillRect(0, 0, w, h); c.strokeStyle = '#c8a860'; c.lineWidth = 2; c.strokeRect(5, 5, w - 10, h - 10);
    T(c, '料金のご案内', w / 2, 26, 18, '#ffd88a'); T(c, 'RATES', w / 2, 46, 10, '#c8b890');
    const rows = [['宿泊 1泊', 'OVERNIGHT', '¥3,000'], ['休憩 3時間', '3-HOUR REST', '¥1,500'], ['延長 1時間', 'EXTRA HOUR', '¥500'],
      ['チェックイン', 'CHECK-IN', '17:00〜'], ['チェックアウト', 'CHECK-OUT', '〜10:00'], ['シャワー', 'SHOWERS', '24h']];
    rows.forEach(([jp, en, p], i) => {
      const y = 76 + i * 30;
      c.fillStyle = 'rgba(200,168,96,0.35)'; c.fillRect(14, y + 14, w - 28, 1);
      T(c, jp, 16, y - 3, 13, '#eef2ff', { a: 'left' }); T(c, en, 16, y + 9, 8, '#8fa4c8', { a: 'left', w: 'normal' });
      T(c, p, w - 16, y + 2, i < 3 ? 16 : 13, i < 3 ? '#ffd88a' : '#eef2ff', { a: 'right' });
    });
  });
  add('header', 448, 56, (c, w, h) => {
    c.fillStyle = '#0d1830'; c.fillRect(0, 0, w, h);
    T(c, '就寝エリア', w / 2, 22, 24, '#e4eeff'); T(c, 'SLEEPING PODS', w / 2, 45, 11, '#8fc4ff');
    T(c, '◀ A', 44, h / 2, 20, '#9fd0ff'); T(c, 'B ▶', w - 44, h / 2, 20, '#9fd0ff');
  });
  add('header2', 448, 56, (c, w, h) => {
    c.fillStyle = '#0d1830'; c.fillRect(0, 0, w, h);
    T(c, 'フロント · 出口', w / 2, 22, 22, '#e4eeff'); T(c, 'RECEPTION  ·  EXIT', w / 2, 45, 11, '#8fc4ff');
  });
  const nn = Math.max(1, Math.min(7, n));
  add('nums', 7 * 56, 4 * 22, (c, w, h) => {
    c.fillStyle = '#05080e'; c.fillRect(0, 0, w, h);
    for (let row = 0; row < 4; row++) for (let i = 0; i < 7; i++) {
      const side = row < 2 ? 'A' : 'B', tier = row % 2, num = tier * nn + i + 1, x = i * 56, y = row * 22;
      c.fillStyle = '#0c1220'; rr(c, x + 2, y + 2, 52, 18, 4); c.fill();
      T(c, side + String(num).padStart(2, '0'), x + 28, y + 11.5, 14, '#a8d8ff');
    }
  });
  add('panel', 128, 96, (c, w, h) => {
    c.fillStyle = '#ddd5c6'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#10161e'; rr(c, 10, 10, 60, 32, 4); c.fill(); T(c, '23:41', 40, 22, 15, '#7fe0ff'); T(c, 'ALARM 06:30', 40, 36, 7, '#5ab0d0', { w: 'normal' });
    const icon = (x, y, k) => { c.fillStyle = '#f4f0e8'; c.beginPath(); c.arc(x, y, 9, 0, 7); c.fill(); c.strokeStyle = '#7a705e'; c.lineWidth = 1.5; c.stroke(); c.fillStyle = '#5a5240';
      if (k === 0) { c.beginPath(); c.arc(x, y - 1, 4, 0, 7); c.fill(); c.fillRect(x - 2, y + 3, 4, 3); } else if (k === 1) { for (let a = 0; a < 3; a++) { c.beginPath(); c.ellipse(x + Math.cos(a * 2.1) * 3, y + Math.sin(a * 2.1) * 3, 3.5, 1.6, a * 2.1, 0, 7); c.fill(); } } else { c.beginPath(); c.moveTo(x - 4, y + 3); c.quadraticCurveTo(x - 4, y - 5, x, y - 5); c.quadraticCurveTo(x + 4, y - 5, x + 4, y + 3); c.closePath(); c.fill(); } };
    icon(24, 62, 0); icon(48, 62, 1); icon(72, 62, 2);
    T(c, '照明', 24, 82, 8, '#5a5240'); T(c, '換気', 48, 82, 8, '#5a5240'); T(c, '呼出', 72, 82, 8, '#5a5240');
    c.fillStyle = '#f4f0e8'; rr(c, 92, 14, 26, 30, 3); c.fill(); c.fillStyle = '#3a3428'; c.fillRect(99, 22, 3, 9); c.fillRect(108, 22, 3, 9);
    c.fillStyle = '#3a3428'; rr(c, 94, 56, 10, 5, 1); c.fill(); rr(c, 106, 56, 10, 5, 1); c.fill(); T(c, 'USB', 105, 70, 7, '#5a5240');
  });
  add('blind', 64, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#cfc6b6'); g.addColorStop(0.5, '#f6f0e4'); g.addColorStop(1, '#cfc6b6');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) { c.fillStyle = 'rgba(90,70,40,0.22)'; c.fillRect(0, y, w, 1); c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(0, y + 1, w, 1); }
    c.fillStyle = 'rgba(80,60,30,0.35)'; c.fillRect(0, h - 6, w, 6); c.fillStyle = '#8a7a5a'; c.fillRect(w / 2 - 6, h - 12, 12, 4);
  });
  add('stars', 192, 192, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.75); g.addColorStop(0, '#13204a'); g.addColorStop(1, '#070d22'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(150,180,255,0.14)'; c.lineWidth = 1; c.beginPath(); c.moveTo(30, 40); c.lineTo(62, 58); c.lineTo(80, 44); c.lineTo(110, 70); c.moveTo(120, 140); c.lineTo(150, 128); c.lineTo(170, 150); c.stroke();
    for (let i = 0; i < 170; i++) { const tw = R(); c.fillStyle = tw < 0.15 ? '#ffe6b8' : tw < 0.3 ? '#bcd4ff' : '#ffffff'; c.globalAlpha = 0.35 + R() * 0.65; const s = R() < 0.9 ? 1 : 2; c.fillRect(R() * w, R() * h, s, s); }
    c.globalAlpha = 1;
    for (const [x, y] of [[30, 40], [62, 58], [80, 44], [110, 70], [120, 140], [150, 128], [170, 150], [40, 160]]) { const gg = c.createRadialGradient(x, y, 0, x, y, 5); gg.addColorStop(0, '#ffffff'); gg.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = gg; c.fillRect(x - 5, y - 5, 10, 10); }
  });
  const vend = (c, w, h, kind) => {
    const body = kind ? '#1a2442' : '#eef1f4';
    c.fillStyle = body; c.fillRect(0, 0, w, h);
    c.fillStyle = kind ? '#c8a860' : '#2a6ab8'; c.fillRect(0, 0, w, 16);
    T(c, kind ? 'アメニティ  AMENITY' : 'ほし飲料  HOSHI DRINKS', w / 2, 8.5, 10, '#ffffff');
    const g = c.createLinearGradient(0, 20, 0, 180); g.addColorStop(0, kind ? '#fff6e4' : '#eaf4ff'); g.addColorStop(1, kind ? '#f0e2c4' : '#cfe2f6');
    c.fillStyle = g; c.fillRect(8, 20, w - 16, 160);
    const items = kind ? [['歯ブラシ', 100], ['カミソリ', 150], ['タオル', 200], ['耳栓', 100], ['充電器', 500], ['靴下', 300], ['アイマスク', 200], ['カップ麺', 180], ['下着', 400], ['化粧水', 300], ['綿棒', 100], ['ヘアゴム', 100]] : null;
    for (let row = 0; row < 3; row++) {
      const yb = 20 + (row + 1) * 53 - 12;
      c.fillStyle = kind ? '#c8a860' : (row === 2 ? '#c8323a' : '#2a6ab8'); c.fillRect(8, yb + 1, w - 16, 11);
      if (!kind) T(c, row === 2 ? 'あたたかい HOT' : 'つめたい COLD', 30, yb + 6.5, 7, '#fff');
      const cols = kind ? 4 : 6;
      for (let k = 0; k < cols; k++) {
        const cw = (w - 20) / cols, x = 10 + k * cw;
        if (kind) {
          const it = items[row * 4 + k], col = PAL[(row * 4 + k * 3) % PAL.length];
          c.fillStyle = col; c.fillRect(x + 3, yb - 34, cw - 6, 33); c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(x + 4, yb - 22, cw - 8, 10);
          T(c, it[0], x + cw / 2, yb - 17, 7, '#222', { max: cw - 8 });
          T(c, '¥' + it[1], x + cw / 2, yb + 6.5, 7, '#1a1a1a', { w: 'bold' });
        } else {
          const col = PAL[(row * 5 + k * 7) % PAL.length], liq = ['#c8e0a0', '#d8b070', '#e8f4ff', '#5a3a20', '#f0e070', '#f8f8f0'][(k + row) % 6];
          const bw = cw * 0.55, bx = x + (cw - bw) / 2, bh = row === 2 ? 26 : 36, by = yb - bh;
          c.fillStyle = liq; rr(c, bx, by + bh * 0.25, bw, bh * 0.75, 3); c.fill(); c.fillRect(bx + bw * 0.3, by + 3, bw * 0.4, bh * 0.25);
          c.fillStyle = col; c.fillRect(bx, by + bh * 0.45, bw, bh * 0.3); c.fillStyle = PAL[(k + 3) % 4]; c.fillRect(bx + bw * 0.28, by, bw * 0.44, 4);
          c.fillStyle = '#ffffff'; c.fillRect(x + 4, yb + 2.5, cw - 8, 8); T(c, '¥' + (row === 2 ? 160 : [130, 150, 110][k % 3]), x + cw / 2, yb + 6.8, 6.5, row === 2 ? '#c8323a' : '#1a3a7a');
        }
      }
    }
    for (let k = 0; k < 6; k++) { c.fillStyle = '#ff7a3a'; c.beginPath(); c.arc(20 + k * 30, 190, 3, 0, 7); c.fill(); }
    T(c, kind ? '星空 オリジナル' : 'つめたい · あったか', 70, 212, 10, kind ? '#ffd88a' : '#2a6ab8');
    c.fillStyle = kind ? '#0d1428' : '#d8dde2'; rr(c, w - 54, 198, 44, 64, 4); c.fill();
    c.fillStyle = '#101418'; c.fillRect(w - 46, 206, 28, 12); T(c, '¥0', w - 32, 212.5, 9, '#ff5a3a');
    c.fillStyle = '#5a6068'; c.fillRect(w - 30, 226, 4, 12); c.fillRect(w - 48, 244, 32, 4);
    c.fillStyle = '#0a0c10'; rr(c, 16, 262, w - 32, 28, 4); c.fill(); T(c, 'とりだし口', w / 2, 276, 9, '#8a8e94');
  };
  add('vend1', 160, 300, (c, w, h) => vend(c, w, h, 0));
  add('vend2', 160, 300, (c, w, h) => vend(c, w, h, 1));
  add('manga', 384, 72, (c, w, h) => {
    c.fillStyle = '#2a2018'; c.fillRect(0, 0, w, h);
    const titles = ['夜行少年', '星くず探偵', '麺屋ゴロー', '走れタクシー', '猫の街', '東京ネオン', '月の湯日記', '空手部!', '深夜食堂X', '雷鳴'];
    let x = 1, t = 0;
    while (x < w - 6) {
      const run = 4 + (R() * 9 | 0), col = PAL[R() * PAL.length | 0], hh = 56 + (R() * 14 | 0), title = titles[t++ % titles.length];
      for (let k = 0; k < run && x < w - 6; k++) {
        const sw = 8 + (R() * 3 | 0);
        c.fillStyle = col; c.fillRect(x, h - hh, sw - 1, hh);
        c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x, h - hh, 1, hh);
        c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x + sw - 2, h - hh, 1, hh);
        VT(c, title.slice(0, 4), x + sw / 2 - 0.5, h - hh + 3, 6, ink(col));
        c.fillStyle = '#ffffff'; c.fillRect(x + 1, h - 10, sw - 3, 7); T(c, String(k + 1), x + sw / 2 - 0.5, h - 6.5, 6, '#111');
        x += sw;
      }
      x += 1 + (R() * 3 | 0);
    }
  });
  add('covers', 256, 80, (c, w, h) => {
    const cv2 = [['夜行少年', '#1d2a5a', '#ffd34a', '1'], ['星くず探偵', '#f2e6cc', '#7a2a2a', '3'], ['麺屋ゴロー', '#c8323a', '#ffffff', '12'], ['猫の街', '#2a8a7a', '#fff6d8', '5']];
    cv2.forEach(([t, bg, fg, v], i) => {
      const x = i * 64 + 2; c.fillStyle = bg; c.fillRect(x, 0, 60, h);
      c.fillStyle = fg; c.globalAlpha = 0.85; c.beginPath(); c.arc(x + 30, 48, 14, 0, 7); c.fill(); c.fillRect(x + 18, 58, 24, 22); c.globalAlpha = 1;
      T(c, t, x + 30, 14, 10, fg, { max: 56 }); T(c, v, x + 50, 30, 11, fg);
    });
  });
  add('locker', 384, 192, (c, w, h) => {
    for (let r = 0; r < 2; r++) for (let k = 0; k < 8; k++) {
      const x = k * 48, y = r * 96, g = c.createLinearGradient(x, 0, x + 48, 0); g.addColorStop(0, '#7d8ea2'); g.addColorStop(1, '#5e6e82');
      c.fillStyle = g; c.fillRect(x + 1, y + 1, 46, 94);
      c.fillStyle = 'rgba(0,0,0,0.35)'; for (let s = 0; s < 5; s++) c.fillRect(x + 10, y + 10 + s * 5, 28, 2);
      c.fillStyle = '#f2f2ee'; rr(c, x + 15, y + 42, 18, 12, 2); c.fill(); T(c, String(r * 8 + k + 1), x + 24, y + 48.5, 9, '#1a2030');
      c.fillStyle = '#1a1e24'; rr(c, x + 34, y + 58, 9, 16, 2); c.fill(); c.fillStyle = (r * 8 + k) % 3 === 1 ? '#ff4a3a' : '#3aff8a'; c.fillRect(x + 37, y + 61, 3, 2);
      c.fillStyle = 'rgba(0,0,0,0.4)'; c.fillRect(x + 1, y + 92, 46, 3);
    }
  });
  add('shoe', 320, 200, (c, w, h) => {
    c.fillStyle = '#6a4a2c'; c.fillRect(0, 0, w, h);
    for (let r = 0; r < 4; r++) for (let k = 0; k < 8; k++) {
      const x = k * 40, y = r * 50, num = r * 8 + k + 1;
      c.fillStyle = '#c9a878'; c.fillRect(x + 1.5, y + 1.5, 37, 47);
      c.fillStyle = 'rgba(120,80,40,0.18)'; for (let g = 0; g < 4; g++) c.fillRect(x + 3 + R() * 33, y + 2, 1, 46);
      c.fillStyle = '#2a1e14'; c.fillRect(x + 12, y + 6, 16, 22);
      if ((num * 7) % 5 !== 2) { c.fillStyle = '#8a5a32'; c.fillRect(x + 13, y + 7, 14, 20); T(c, String(num), x + 20, y + 17, 9, '#f4e8d0'); }
      c.fillStyle = '#4a3420'; c.fillRect(x + 14, y + 38, 12, 3);
    }
  });
  add('counter', 384, 64, (c, w, h) => {
    c.fillStyle = '#5a3e28'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 12) { c.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,220,170'},${0.06 + R() * 0.08})`; c.fillRect(i, 0, 10, h); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(i + 10, 0, 2, h); }
    c.fillStyle = '#0d1830'; c.fillRect(0, 18, w, 26);
    T(c, '★  フロント  RECEPTION  ★', w / 2, 31.5, 15, '#ffd88a');
  });
  add('tablet', 96, 64, (c, w, h) => {
    c.fillStyle = '#0f2238'; c.fillRect(0, 0, w, h); T(c, 'チェックイン', w / 2, 12, 11, '#ffffff'); T(c, 'CHECK-IN', w / 2, 24, 7, '#8fc4ff');
    c.fillStyle = '#2a6ab8'; rr(c, 8, 34, 36, 18, 3); c.fill(); rr(c, 52, 34, 36, 18, 3); c.fill(); T(c, '日本語', 26, 43, 8, '#fff'); T(c, 'English', 70, 43, 8, '#fff');
  });
  add('scale', 64, 64, (c, w, h) => {
    c.fillStyle = '#f4f4ee'; c.beginPath(); c.arc(32, 32, 30, 0, 7); c.fill(); c.strokeStyle = '#333'; c.lineWidth = 2; c.stroke();
    for (let i = 0; i <= 12; i++) { const a = Math.PI * 0.75 + i / 12 * Math.PI * 1.5; c.beginPath(); c.moveTo(32 + Math.cos(a) * 24, 32 + Math.sin(a) * 24); c.lineTo(32 + Math.cos(a) * 28, 32 + Math.sin(a) * 28); c.stroke(); }
    T(c, '0', 16, 46, 8, '#222'); T(c, '15', 32, 12, 8, '#222'); T(c, '30', 48, 46, 8, '#222'); T(c, 'kg', 32, 46, 8, '#222');
    c.strokeStyle = '#d42a2a'; c.beginPath(); c.moveTo(32, 32); c.lineTo(22, 20); c.stroke();
  });
  add('pStars', 128, 180, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#060c24'); g.addColorStop(1, '#1c2c5c'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { c.fillStyle = `rgba(255,255,255,${0.3 + R() * 0.7})`; c.fillRect(R() * w, R() * h * 0.6, 1, 1); }
    c.fillStyle = '#f2e6cc'; for (let k = 0; k < 3; k++) { rr(c, 14 + k * 34, 112, 30, 22, 9); c.fill(); }
    c.fillStyle = '#ffcf7a'; for (let k = 0; k < 3; k++) { rr(c, 19 + k * 34, 117, 20, 13, 6); c.fill(); }
    T(c, '星空の下で、', w / 2, 40, 14, '#ffffff', { f: JP_SERIF }); T(c, '眠る。', w / 2, 62, 16, '#ffffff', { f: JP_SERIF });
    T(c, 'SLEEP UNDER THE STARS', w / 2, 152, 8, '#9fc8ff'); T(c, 'CAPSULE INN HOSHIZORA', w / 2, 166, 7, '#c8b890', { w: 'normal' });
  });
  add('pBreak', 128, 180, (c, w, h) => {
    c.fillStyle = '#f4ead6'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8502a'; c.fillRect(0, 0, w, 34);
    T(c, '朝ごはん', w / 2, 14, 15, '#ffffff'); T(c, 'BREAKFAST 7:00 – 9:30', w / 2, 27, 7.5, '#ffe6c8');
    c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(w / 2, 86, 46, 30, 0, 0, 7); c.fill(); c.strokeStyle = '#d8cbb0'; c.lineWidth = 2; c.stroke();
    for (const [x, y] of [[-18, 0], [14, -4]]) { c.fillStyle = '#fbfaf4'; c.beginPath(); c.moveTo(w / 2 + x, 70 + y); c.lineTo(w / 2 + x + 16, 98 + y); c.lineTo(w / 2 + x - 16, 98 + y); c.closePath(); c.fill(); c.fillStyle = '#1e2a22'; c.fillRect(w / 2 + x - 9, 88 + y, 18, 10); }
    c.fillStyle = '#7a4a22'; c.beginPath(); c.arc(w / 2 + 34, 104, 10, 0, 7); c.fill(); c.fillStyle = '#c89a5a'; c.beginPath(); c.arc(w / 2 + 34, 103, 7, 0, 7); c.fill();
    T(c, 'おにぎりセット', w / 2, 130, 12, '#3a2a1e'); T(c, 'RICE BALLS + MISO', w / 2, 144, 7.5, '#7a5a3e'); T(c, '¥350', w / 2, 163, 17, '#c8502a');
  });
  add('pSento', 128, 180, (c, w, h) => {
    c.fillStyle = '#1d3b6e'; c.fillRect(0, 0, w, h); c.fillStyle = '#f4efe4'; c.fillRect(6, 6, w - 12, h - 12);
    c.fillStyle = '#1d3b6e'; c.beginPath(); c.arc(w / 2, 62, 30, 0, 7); c.fill(); c.fillStyle = '#f4efe4'; c.beginPath(); c.arc(w / 2 + 12, 54, 26, 0, 7); c.fill();
    T(c, 'ゆ', w / 2 - 8, 70, 30, '#ffffff', { f: JP_SERIF });
    T(c, '銭湯 月の湯', w / 2, 112, 15, '#1d3b6e', { f: JP_SERIF }); T(c, 'TSUKI-NO-YU', w / 2, 128, 8, '#8a5a2a');
    T(c, '宿泊のお客様', w / 2, 146, 9, '#1d3b6e'); T(c, '入浴 ¥500', w / 2, 162, 13, '#c8323a');
  });
  add('pTower', 128, 180, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0e28'); g.addColorStop(1, '#3a1e3e'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#ff7a2a'; c.lineWidth = 2; c.beginPath(); c.moveTo(w / 2, 14); c.lineTo(w / 2 - 6, 60); c.lineTo(w / 2 - 30, 150); c.moveTo(w / 2, 14); c.lineTo(w / 2 + 6, 60); c.lineTo(w / 2 + 30, 150); c.stroke();
    c.lineWidth = 1; for (let y = 50; y < 150; y += 10) { const k = (y - 14) / 136, x = 6 + k * 24; c.beginPath(); c.moveTo(w / 2 - x, y); c.lineTo(w / 2 + x, y + 10); c.moveTo(w / 2 + x, y); c.lineTo(w / 2 - x, y + 10); c.stroke(); }
    c.fillStyle = '#ffffff'; c.fillRect(w / 2 - 12, 74, 24, 5); c.fillRect(w / 2 - 6, 40, 12, 3); c.fillStyle = '#ff2a2a'; c.fillRect(w / 2 - 1, 10, 2, 3);
    c.fillStyle = 'rgba(255,190,90,0.6)'; for (let i = 0; i < 40; i++) c.fillRect(R() * w, 150 + R() * 20, 2, 1);
    T(c, '東京タワー', w / 2, 160, 14, '#ffffff'); T(c, 'TOKYO TOWER · NIGHT VIEW', w / 2, 173, 7, '#ffb87a');
  });
  const sign = (name, jp, en, bg, fg, sub) => add(name, 256, 48, (c, w, h) => { c.fillStyle = bg; c.fillRect(0, 0, w, h); T(c, jp, w / 2, 18, 18, fg); T(c, en, w / 2, 37, 10, sub); });
  sign('sManga', 'まんがコーナー', 'MANGA LOUNGE · PLEASE READ HERE', '#2a1e14', '#ffe6b0', '#c8a870');
  sign('sLocker', 'ロッカー', 'LOCKERS · KEY ON YOUR WRIST', '#0d1830', '#e4eeff', '#8fc4ff');
  sign('sVend', '自動販売機', 'VENDING', '#0d1830', '#e4eeff', '#8fc4ff');
  sign('sQuiet', 'お静かに', 'PLEASE KEEP QUIET · 23:00 – 7:00', '#0d1830', '#ffe6b0', '#8fc4ff');
  sign('sWifi', 'Wi-Fi 無料', 'HOSHIZORA-GUEST · PASS ON KEY TAG', '#f4f2ec', '#1a2a52', '#5a6680');
  sign('sLuggage', 'お荷物置き場', 'LUGGAGE · AT YOUR OWN RISK', '#f4f2ec', '#1a2a52', '#5a6680');
  sign('sShoe', '下足箱', 'SHOES HERE · TAKE THE WOODEN KEY', '#3a2a1e', '#f4e8d0', '#c8a870');
  add('exit', 128, 48, (c, w, h) => {
    c.fillStyle = '#16904a'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.fillRect(6, 6, 30, 36); c.fillStyle = '#16904a'; c.fillRect(10, 10, 22, 30);
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(24, 15, 3, 0, 7); c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.moveTo(23, 19); c.lineTo(20, 29); c.lineTo(26, 36); c.moveTo(20, 29); c.lineTo(14, 35); c.moveTo(22, 22); c.lineTo(28, 25); c.moveTo(22, 22); c.lineTo(16, 24); c.stroke();
    T(c, '非常口', 82, 18, 16, '#ffffff'); T(c, 'EXIT', 82, 36, 12, '#ffffff');
  });
  add('carpet', 96, 192, (c, w, h) => {
    c.fillStyle = '#18203a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '120,140,200'},${R() * 0.18})`; c.fillRect(R() * w, R() * h, 1, 1); }
    c.fillStyle = 'rgba(220,190,120,0.55)';
    for (let y = 12; y < h; y += 24) for (let x = (y / 24) % 2 ? 24 : 48; x < w - 10; x += 48) { c.save(); c.translate(x, y); c.rotate(Math.PI / 4); c.fillRect(-1.5, -1.5, 3, 3); c.restore(); }
    c.fillStyle = '#c8a860'; c.fillRect(4, 0, 2, h); c.fillRect(w - 6, 0, 2, h);
  });
  add('mat', 192, 72, (c, w, h) => {
    c.fillStyle = '#26282e'; c.fillRect(0, 0, w, h); c.strokeStyle = '#4a4e56'; c.lineWidth = 3; c.strokeRect(6, 6, w - 12, h - 12);
    T(c, 'ようこそ', w / 2, 28, 20, '#9aa0aa'); T(c, '★ WELCOME ★', w / 2, 52, 12, '#7a808a');
  });
  add('vent', 128, 32, (c, w, h) => { c.fillStyle = '#a4a8ac'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a2c30'; for (let x = 6; x < w - 4; x += 6) c.fillRect(x, 5, 3, h - 10); });
  add('bulkA', 384, 40, (c, w, h) => { c.fillStyle = '#0d1830'; c.fillRect(0, 0, w, h); T(c, `A  01 – ${String(nn * 2).padStart(2, '0')}  ·  上段 / 下段  UPPER / LOWER`, w / 2, h / 2 + 1, 15, '#a8d8ff'); });
  add('bulkB', 384, 40, (c, w, h) => { c.fillStyle = '#0d1830'; c.fillRect(0, 0, w, h); T(c, `B  01 – ${String(nn * 2).padStart(2, '0')}  ·  上段 / 下段  UPPER / LOWER`, w / 2, h / 2 + 1, 15, '#a8d8ff'); });
  add('brochure', 96, 64, (c, w, h) => {
    const cols = ['#c8323a', '#2a6ab8', '#f2d43a']; const tt = ['周辺地図', '銭湯', 'タワー'];
    for (let k = 0; k < 3; k++) { c.fillStyle = cols[k]; c.fillRect(k * 32 + 1, 0, 30, h); c.fillStyle = '#ffffff'; c.fillRect(k * 32 + 4, 20, 24, 18); T(c, tt[k], k * 32 + 16, 10, 8, k === 2 ? '#222' : '#fff'); }
  });
  // pack (tallest first) and paint
  list.sort((a, b) => b.h - a.h);
  let x = 0, y = 0, rowH = 0;
  for (const it of list) {
    if (x + it.w + 4 > AS) { x = 0; y += rowH + 4; rowH = 0; }
    const cx = x + 2, cy = y + 2; x += it.w + 4; rowH = Math.max(rowH, it.h);
    if (cy + it.h > AS) console.warn('[rooms3/hotel] atlas full at ' + it.name);
    sr = 11 + it.name.length * 97 + it.name.charCodeAt(0);
    AX.save(); AX.beginPath(); AX.rect(cx, cy, it.w, it.h); AX.clip(); AX.translate(cx, cy);
    try { it.draw(AX, it.w, it.h); } catch (e) { console.warn('[rooms3/hotel] paint ' + it.name, e); }
    AX.restore();
    CL[it.name] = { u0: (cx + 0.5) / AS, u1: (cx + it.w - 0.5) / AS, v0: 1 - (cy + it.h - 0.5) / AS, v1: 1 - (cy + 0.5) / AS };
  }
  const wc = CL.white; WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  ATLAS = new THREE.CanvasTexture(cv); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
  ATLAS.generateMipmaps = true; ATLAS.minFilter = THREE.LinearMipmapLinearFilter;
}
/** Sub-rectangle of a cell: fractions (fu0..fu1, fv0..fv1) with v measured from the TOP of the cell. */
function sub(cl, fu0, fu1, fv0, fv1) {
  return { u0: cl.u0 + (cl.u1 - cl.u0) * fu0, u1: cl.u0 + (cl.u1 - cl.u0) * fu1, v0: cl.v1 - (cl.v1 - cl.v0) * fv1, v1: cl.v1 - (cl.v1 - cl.v0) * fv0 };
}

// ═════════════════════════════════════ geometry helpers ═════════════════════════════════════
// pose: an object frame in the mesh frame. (a, y, b) object coords: +b = the way the object faces.
const P = { x: 0, z: 0, ry: 0, c: 1, s: 0 };
/** Object frame at room-local (u, v), turned ry (mesh yaw; use fy() to face a local direction). */
function pose(u, v, ry = 0) { P.x = -u; P.z = v; P.ry = ry; P.c = Math.cos(ry); P.s = Math.sin(ry); }
/** Mesh yaw that makes an object's +b face the local direction (du, dv). */
const fy = (du, dv) => Math.atan2(-du, dv);
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
function put(list, g, a, y, b, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _p.set(P.x + a * P.c + b * P.s, y, P.z - a * P.s + b * P.c);
  _q.setFromEuler(_e.set(rx, P.ry + ry, rz, 'YXZ')); _s.set(sx, sy, sz);
  g.applyMatrix4(_m.compose(_p, _q, _s));
  if (g.index) { const ng = g.toNonIndexed(); g.dispose(); g = ng; }
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
  C.L[list].push(g);
  return g;
}
function tint(g, col) {
  _c.set(col); const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
function whole(g, cl) {
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) { if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV); }
}
function faceUV(g, o) {
  const uv = g.attributes.uv, ca = g.attributes.color;
  for (let fi = 0; fi < 6; fi++) {
    const sp = o ? (o[KEYS[fi]] !== undefined ? o[KEYS[fi]] : o.all) : undefined;
    let cl = null, col = null;
    if (Array.isArray(sp)) { cl = sp[0]; col = sp[1]; } else if (sp) cl = sp;
    for (let k = fi * 4; k < fi * 4 + 4; k++) {
      if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV);
      if (col != null) { _c.set(col); ca.setXYZ(k, _c.r, _c.g, _c.b); }
    }
  }
}
/** Box: (a, b) centre on the plan, y0 bottom, w along a, d along b. o = {px,nx,py,ny,pz,nz,all: cell | [cell, colour], ry, rx}. */
function box(list, a, y0, b, w, h, d, col, o = null) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, o);
  return put(list, g, a, y0 + h / 2, b, o && o.ry || 0, o && o.rx || 0);
}
function cyl(list, a, y, b, rt, rb, h, seg, col, rx = 0, rz = 0, ry = 0) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, false); tint(g, col); whole(g, null);
  return put(list, g, a, y, b, ry, rx, rz);
}
function sph(list, a, y, b, r, col, sx = 1, sy = 1, sz = 1, det = 1) {
  const g = new THREE.IcosahedronGeometry(r, det); tint(g, col); whole(g, null);
  return put(list, g, a, y, b, 0, 0, 0, sx, sy, sz);
}
/** Flat textured quad facing +b of the pose (rx tilts it). y = centre. */
function quad(list, a, y, b, w, h, cl, col = '#ffffff', ry = 0, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col); whole(g, cl);
  return put(list, g, a, y, b, ry, rx);
}
/** Quad on a wall / face at room-local (u, v) facing local direction (du, dv). */
function wallQuad(list, u, y, v, du, dv, w, h, cl, col = '#ffffff') { pose(u, v, fy(du, dv)); return quad(list, 0, y, 0, w, h, cl, col); }
/** Box in room space: centre (u, v), size su × h × sv (aligned with the room axes). */
function rbox(list, u, y0, v, su, h, sv, col, o = null) { pose(u, v, 0); return box(list, 0, y0, 0, su, h, sv, col, o); }
function rrPts(cx, cy, w, h, r, seg) {
  const pts = [], x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const cs = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  for (const [ox, oy, a0] of cs) for (let k = 0; k <= seg; k++) { const a = a0 + (k / seg) * Math.PI / 2; pts.push(new THREE.Vector2(ox + Math.cos(a) * r, oy + Math.sin(a) * r)); }
  return pts;
}
function shapeGeo(list, shape, col, segs = 4) {
  const g = new THREE.ShapeGeometry(shape, segs); tint(g, col); whole(g, null);
  return put(list, g, 0, 0, 0);
}
/** Raw quad strips in object coords (for the pod tunnels). */
function tunnel(list, pts, b0, b1, col) {
  const n = pts.length, pos = new Float32Array(n * 18), nor = new Float32Array(n * 18), uv = new Float32Array(n * 12), cc = new Float32Array(n * 18);
  _c.set(col);
  let o = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n], dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L; // inward (CCW outline)
    // triangles seen from inside: p0 q0 q1 / p0 q1 p1 — check winding against the inward normal
    let A = [p.x, p.y, b0], B = [q.x, q.y, b0], Cq = [q.x, q.y, b1], D = [p.x, p.y, b1];
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = D[0] - A[0], vy = D[1] - A[1], vz = D[2] - A[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz;
    if (cx * nx + cy * ny < 0) { const t = B; B = D; D = t; }
    for (const V of [A, B, Cq, A, Cq, D]) {
      pos[o * 3] = V[0]; pos[o * 3 + 1] = V[1]; pos[o * 3 + 2] = V[2];
      nor[o * 3] = nx; nor[o * 3 + 1] = ny; nor[o * 3 + 2] = 0;
      uv[o * 2] = WU; uv[o * 2 + 1] = WV; cc[o * 3] = _c.r; cc[o * 3 + 1] = _c.g; cc[o * 3 + 2] = _c.b; o++;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
  return put(list, g, 0, 0, 0);
}
function mergeAll(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const Pp = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), Cc = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    Pp.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3);
    U.set(g.attributes.uv.array, o * 2); Cc.set(g.attributes.color.array, o * 3);
    o += c; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(Pp, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2)); geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}
// world-side helpers (room-local → world)
function solid(ua, ub, va, vb, h) {
  const a = rooms.toWorld(ROOM, ua, va, _w), x0 = a.x, z0 = a.z, b = rooms.toWorld(ROOM, ub, vb, _w2);
  C.cols.push(layout.addBox(Math.min(x0, b.x), Math.min(z0, b.z), Math.max(x0, b.x), Math.max(z0, b.z), h, 'furniture'));
}
function circ(u, v, r, h, tag = 'furniture') { const p = rooms.toWorld(ROOM, u, v, _w); C.cols.push(layout.addCircle(p.x, p.z, r, h, tag)); }
/** World yaw (forward = (sin, cos)) of the local direction (du, dv). */
function wyaw(du, dv) { const a = rooms.toWorld(ROOM, 0, 0, _w), b = rooms.toWorld(ROOM, du, dv, _w2); return Math.atan2(b.x - a.x, b.z - a.z); }
function person(u, v, du, dv, opts, coll = true) {
  const p = rooms.toWorld(ROOM, u, v, _w), x = p.x, z = p.z;
  let h = null;
  try { h = peds.spawnStatic?.(x, z, wyaw(du, dv), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { C.handles.push(h); if (coll) C.cols.push(layout.addCircle(x, z, 0.26, 1.7, 'static-ped')); }
  return h;
}

// ═════════════════════════════════════ the room ═════════════════════════════════════
const PITCH = 1.1, HW = 0.92, HH = 0.86, HR = 0.22, TIER = 1.1, BASE = 0.30, FACE0 = 0.16, FACE1 = 2.52;
const IVORY = '#ebe6dc', BEZEL = '#f8f7f3', WOOD = '#6e4e36', WOOD_L = '#c8a87a', DARK = '#26282e', STEEL = '#b8bec4';

function layoutOf(room) {
  const bb = rooms.bounds(room);
  const u0 = bb.u0 + 0.02, u1 = bb.u1 - 0.02, v0 = bb.v0, v1 = bb.v1 - 0.02, H = room.h || 3.2, W = u1 - u0;
  const two = W >= 6.6;
  const Bd = two ? Math.min(2.45, (W - 2.4) / 2) : Math.min(2.45, W - 2.8);
  let vs = v0 + 4.55, n = Math.floor((v1 - 1.95 - vs - 0.12) / PITCH);
  if (n < 3) { vs = v0 + 3.9; n = Math.floor((v1 - 2.0 - vs - 0.12) / PITCH); }
  n = Math.max(1, Math.min(7, n));
  const ve = vs + 0.12 + n * PITCH;
  const cu0 = u0 + Bd, cu1 = two ? u1 - Bd : u1, ucx = (cu0 + cu1) / 2;
  return { u0, u1, v0, v1, H, W, two, Bd, vs, n, ve, cu0, cu1, ucx, depth: Math.min(2.05, Bd - 0.25) };
}

/** One block of pods along a side wall. s = -1 (left wall) or +1 (right wall). */
function podBlock(Lo, s, openSet, lit) {
  const { vs, n, Bd, H } = Lo, side = s < 0 ? 'A' : 'B';
  const uf = s < 0 ? Lo.u0 + Bd : Lo.u1 - Bd, Lh = (n * PITCH + 0.12) / 2, vmid = vs + Lh, as = s < 0 ? 1 : -1;
  const DEP = Lo.depth;
  const setPose = () => pose(uf, vmid, fy(-s, 0));
  setPose();
  // moulded face with all the openings
  const shape = new THREE.Shape([new THREE.Vector2(-Lh, FACE0), new THREE.Vector2(Lh, FACE0), new THREE.Vector2(Lh, FACE1), new THREE.Vector2(-Lh, FACE1)]);
  const holes = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < n; i++) {
    const a = as * (vs + 0.06 + PITCH * (i + 0.5) - vmid), yc = BASE + t * TIER + HH / 2;
    holes.push({ a, yc, t, i, id: side + String(t * n + i + 1).padStart(2, '0') });
    shape.holes.push(new THREE.Path(rrPts(a, yc, HW, HH, HR, 4)));
  }
  shapeGeo('main', shape, IVORY, 4);
  // plinth (recessed toe-kick with a warm strip at the floor), bulkhead, end panels, LED cove
  box('main', 0, 0, -Bd / 2 - 0.05, 2 * Lh, FACE0, Bd - 0.1, DARK);
  box('hot', 0, 0.012, -0.075, 2 * Lh - 0.1, 0.018, 0.02, '#ffc070');
  box('main', 0, FACE1, -Bd / 2 + 0.02, 2 * Lh, H - FACE1, Bd + 0.04, WOOD);
  box('hot', 0, FACE1 - 0.012, 0.03, 2 * Lh - 0.04, 0.012, 0.02, '#ffe0b0');
  for (const e of [-1, 1]) box('main', e * (Lh - 0.03), 0, -Bd / 2 + 0.02, 0.06, H, Bd + 0.04, WOOD);
  quad('glow', 0, FACE1 + (H - FACE1) * 0.5, 0.062, Math.min(2.2, 2 * Lh - 1.4), 0.2, CL[s < 0 ? 'bulkA' : 'bulkB']);
  if (HI) for (const e of [-1, 1]) quad('main', e * Math.min(2.2, Lh - 0.6), FACE1 + (H - FACE1) * 0.5, 0.062, 0.5, 0.13, CL.vent);
  for (const h of holes) {
    setPose();
    const open = openSet.has(h.id), yb = h.yc - HH / 2;
    // bezel ring
    const ring = new THREE.Shape(rrPts(h.a, h.yc, HW + 0.08, HH + 0.08, HR + 0.04, 4)); ring.holes.push(new THREE.Path(rrPts(h.a, h.yc, HW, HH, HR, 4)));
    const rg = new THREE.ExtrudeGeometry(ring, { depth: 0.03, bevelEnabled: false, curveSegments: 4 }); tint(rg, BEZEL); whole(rg, null); put('main', rg, 0, 0, 0);
    // number plate + status lamp above the opening
    const nc = sub(CL.nums, h.i / 7, (h.i + 1) / 7, ((s < 0 ? 0 : 2) + h.t) / 4, ((s < 0 ? 0 : 2) + h.t + 1) / 4);
    quad('glow', h.a - 0.06, yb + HH + 0.085, 0.004, 0.2, 0.078, nc);
    box('hot', h.a + 0.08, yb + HH + 0.075, 0.006, 0.022, 0.02, 0.012, open ? '#5aff9a' : '#ff5a4a');
    if (open) {
      const inner = rrPts(h.a, h.yc, HW, HH, HR, 4);
      tunnel('glow', inner, 0, -DEP, '#f1e2c8');
      const cap = new THREE.Shape(inner); const cg = new THREE.ShapeGeometry(cap, 4); tint(cg, '#e2d2b6'); whole(cg, null); put('glow', cg, 0, 0, -DEP);
      quad('glow', h.a, yb + 0.5, -DEP + 0.005, 0.3, 0.225, CL.panel);
      // bedding
      box('glow', h.a, yb, -DEP / 2 - 0.02, HW - 0.14, 0.1, DEP - 0.1, '#bfc8d4');
      box('glow', h.a, yb + 0.1, -DEP / 2 - 0.12, HW - 0.15, 0.025, DEP - 0.35, '#e6e2da');
      box('glow', h.a, yb + 0.1, -0.36, HW - 0.18, 0.09, 0.42, '#8fa6cc');
      box('glow', h.a, yb + 0.19, -0.36, HW - 0.2, 0.012, 0.06, '#e8ecf4');
      sph('glow', h.a, yb + 0.17, -DEP + 0.26, 0.16, '#f2eee6', 1.7, 0.42, 1.0);
      if (HI) { box('glow', h.a - 0.12, yb + 0.21, -0.75, 0.3, 0.05, 0.22, '#2a3a6a'); box('glow', h.a + 0.18, yb + 0.21, -0.72, 0.2, 0.04, 0.16, '#f4f2ee'); }
      // reading light on the side wall near the pillow
      box('main', h.a + HW / 2 - 0.035, yb + 0.5, -DEP + 0.5, 0.05, 0.06, 0.12, '#3a3430');
      box('hot', h.a + HW / 2 - 0.063, yb + 0.49, -DEP + 0.5, 0.008, 0.05, 0.09, '#ffe2a8');
      // rolled-up blind under the top edge
      cyl('main', h.a, yb + HH - 0.06, -0.07, 0.035, 0.035, HW - 0.12, 10, '#e4dccb', 0, Math.PI / 2);
    } else {
      // blind down (lit or dark, animated in update)
      const g = new THREE.PlaneGeometry(HW + 0.02, HH + 0.02); tint(g, '#ffffff'); whole(g, CL.blind);
      put('blind', g, h.a, h.yc, -0.03);
      C.blinds.push({ id: h.id, lit: lit(h.id) ? 1 : 0, k: lit(h.id) ? 1 : 0, flick: false });
      if (HI && h.t === 0 && (h.i * 3 + (s < 0 ? 1 : 0)) % 4 === 1) { // a pair of slippers left outside an occupied pod
        for (const e of [-1, 1]) { box('main', h.a + e * 0.065, 0.01, 0.3, 0.095, 0.022, 0.25, '#30343c', { ry: e * 0.06 }); box('main', h.a + e * 0.065, 0.03, 0.35, 0.1, 0.03, 0.09, '#1d2f5a', { ry: e * 0.06 }); }
      }
    }
    // ladder up to the upper pod (in the gap left of each column)
    if (h.t === 1) {
      const la = h.a - PITCH / 2; // the gap between this column and the previous one
      for (const e of [-1, 1]) {
        box('main', la + e * 0.065, 0.02, 0.12, 0.022, 1.36, 0.028, STEEL);
        box('main', la + e * 0.065, 0.36, 0.06, 0.018, 0.03, 0.1, STEEL); box('main', la + e * 0.065, 1.22, 0.06, 0.018, 0.03, 0.1, STEEL);
      }
      for (const y of [0.42, 0.78, 1.12]) cyl('main', la, y, 0.12, 0.013, 0.013, 0.13, 6, '#d8dde2', 0, Math.PI / 2);
    }
  }
  // duct along the corridor edge, with round diffusers
  if (HI) {
    pose(uf + (-s) * 0.22, vmid, 0);
    cyl('main', 0, H - 0.15, 0, 0.1, 0.1, 2 * Lh - 0.1, 10, '#c4c8cc', Math.PI / 2);
    for (let i = 0; i < n; i += 2) { const v = as * (vs + 0.06 + PITCH * (i + 0.5) - vmid); cyl('main', 0, H - 0.27, as * v, 0.075, 0.06, 0.04, 10, '#e8eaec'); cyl('hot', 0, H - 0.292, as * v, 0.035, 0.035, 0.006, 8, '#cfd8e0'); }
  }
  // collision: the whole block, to the ceiling, ladders included
  if (s < 0) solid(Lo.u0, uf + 0.16, vs, vs + 2 * Lh, H); else solid(uf - 0.16, Lo.u1, vs, vs + 2 * Lh, H);
  return holes;
}

function build(room) {
  ROOM = room; GROUP = rooms.group(room);
  HI = !(G.quality && G.quality.level === 'low');
  const Lo = layoutOf(room), { u0, u1, v0, v1, H, vs, ve, cu0, cu1, ucx, n, Bd, two } = Lo;
  C = { L: { main: [], glow: [], hot: [], blind: [], glass: [] }, cols: [], spots: [], handles: [], blinds: [] };
  paintAtlas(n);
  try { rooms.setFinish?.(room, { wall: 'wallpaper' }); } catch (e) { /* keep the shell's own walls */ }
  const theta = rooms.yawIn(room);

  // ── which pods are open (made up, blind rolled up) and which blinds glow ──
  const k = Math.min(2, n - 1);
  const spotId = 'A' + String(k + 1).padStart(2, '0');
  const open = new Set([spotId, 'A' + String(n + 2).padStart(2, '0'), 'B02', 'B' + String(n + Math.max(1, n - 1)).padStart(2, '0')]);
  if (n >= 5) { open.add('A' + String(Math.min(n, 5)).padStart(2, '0')); open.add('B' + String(n).padStart(2, '0')); }
  const lit = id => ((id.charCodeAt(0) * 7 + parseInt(id.slice(1), 10) * 5) % 9) < 5;

  // ═══ sleeping hall ═══
  podBlock(Lo, -1, open, lit);
  if (two) podBlock(Lo, 1, open, lit);
  else { rbox('main', u1 - 0.05, 0, (vs + ve) / 2, 0.1, H, ve - vs, WOOD); }
  // header beam over the corridor mouth: front sign toward the door, back sign toward the hall
  rbox('main', ucx, 2.42, vs + 0.06, cu1 - cu0 + 0.02, H - 2.42, 0.2, WOOD);
  wallQuad('glow', ucx, 2.42 + (H - 2.42) / 2, vs - 0.045, 0, -1, Math.min(2.6, cu1 - cu0 - 0.3), (H - 2.42) * 0.72, CL.header);
  wallQuad('glow', ucx, 2.42 + (H - 2.42) / 2, vs + 0.165, 0, 1, Math.min(2.6, cu1 - cu0 - 0.3), (H - 2.42) * 0.72, CL.header2);
  rbox('hot', ucx, 2.405, vs + 0.06, cu1 - cu0 - 0.2, 0.015, 0.05, '#ffe0b0');
  // starry ceiling over the corridor
  {
    const a0 = cu0 + (two ? 0.4 : 0.4), a1 = cu1 - (two ? 0.4 : 0.1), nu = 2, nv = Math.max(1, Math.round((ve - vs - 0.2) / 1.6));
    const du = (a1 - a0) / nu, dv = (ve - vs - 0.2) / nv;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      pose(a0 + du * (i + 0.5), vs + 0.2 + dv * (j + 0.5), (i + j) % 2 ? Math.PI : 0);
      quad('glow', 0, H - 0.02, 0, du, dv, CL.stars, '#ffffff', 0, Math.PI / 2);
    }
  }
  // corridor runner (from the reception to the vending machines)
  {
    const rw = Math.min(1.5, cu1 - cu0 - 1.1), ra = v0 + 1.6, rb = v1 - 0.95, nseg = Math.max(1, Math.round((rb - ra) / 2.2)), sl = (rb - ra) / nseg;
    for (let j = 0; j < nseg; j++) { pose(ucx, ra + sl * (j + 0.5), 0); quad('main', 0, 0.018, 0, rw, sl, CL.carpet, '#ffffff', 0, -Math.PI / 2); }
  }
  // hanging quiet sign mid-corridor (two faces)
  if (n >= 3) {
    const vq = vs + (ve - vs) * 0.55;
    rbox('main', ucx, 2.62, vq, 1.0, 0.24, 0.03, '#1a2238');
    wallQuad('glow', ucx, 2.74, vq - 0.017, 0, -1, 0.94, 0.18, CL.sQuiet); wallQuad('glow', ucx, 2.74, vq + 0.017, 0, 1, 0.94, 0.18, CL.sQuiet);
    for (const e of [-0.4, 0.4]) rbox('main', ucx + e, 2.86, vq, 0.01, H - 2.86, 0.01, '#888c90');
  }

  // ═══ reception ═══
  // counter (faces the door), staff gap at the wall end, key board + logo on the pod-block end behind the clerk
  const cA = u1 - 2.3, cB = u1 - 0.45, cv = vs - 1.4, cw = cB - cA, ccu = (cA + cB) / 2;
  pose(ccu, cv, Math.PI);
  box('main', 0, 0.08, 0, cw, 0.94, 0.56, WOOD, { pz: [CL.counter, '#ffffff'] });
  box('main', 0, 0, 0.02, cw - 0.04, 0.08, 0.5, DARK);
  box('main', 0, 1.02, 0.02, cw + 0.06, 0.04, 0.66, WOOD_L);
  box('main', 0, 0.74, -0.42, cw - 0.04, 0.03, 0.34, WOOD_L);
  box('main', cw / 2 + 0.01, 0, -0.42, 0.04, 0.74, 0.34, WOOD);
  box('hot', 0, 0.06, 0.29, cw - 0.06, 0.012, 0.012, '#ffc070');
  if (HI) {
    // things on the counter: check-in tablet, bell, leaflets, earplug tray, little plant; monitor on the work shelf
    box('main', -cw / 2 + 0.42, 1.06, 0.12, 0.05, 0.12, 0.05, '#3a3e44');
    pose(ccu, cv, Math.PI); box('main', -cw / 2 + 0.42, 1.13, 0.12, 0.27, 0.19, 0.015, '#1a1c20', { rx: -0.45, pz: [CL.tablet, '#ffffff'] });
    sph('main', 0.25, 1.065, 0.18, 0.04, '#d8dce0', 1, 0.6, 1); cyl('main', 0.25, 1.06, 0.18, 0.05, 0.05, 0.012, 10, '#2a2c30'); cyl('main', 0.25, 1.1, 0.18, 0.006, 0.006, 0.02, 4, '#d8dce0');
    box('glass', -cw / 2 + 0.12, 1.06, 0.2, 0.2, 0.16, 0.08, '#dcecf2');
    box('main', -cw / 2 + 0.12, 1.06, 0.2, 0.18, 0.13, 0.01, '#ffffff', { pz: [CL.brochure, '#ffffff'] });
    box('main', 0.55, 1.06, 0.12, 0.22, 0.04, 0.14, '#f4f2ee');
    for (let i = 0; i < 6; i++) sph('main', 0.47 + (i % 3) * 0.07, 1.11, 0.09 + (i / 3 | 0) * 0.06, 0.018, ['#f2d43a', '#e05a90', '#20a0c0'][i % 3], 1, 0.8, 1, 0);
    cyl('main', cw / 2 - 0.15, 1.12, 0.1, 0.06, 0.05, 0.12, 8, '#e8e4dc'); sph('main', cw / 2 - 0.15, 1.24, 0.1, 0.09, '#3a7a3a', 1, 0.8, 1, 1);
    box('main', 0.1, 0.77, -0.42, 0.42, 0.28, 0.04, '#1a1c20', { ry: Math.PI });
    box('main', -0.4, 0.77, -0.45, 0.25, 0.05, 0.14, '#2a2c30');
  }
  // the board of room keys + 3D tags, and the backlit logo
  const ub = two ? u1 - Bd / 2 : u1 - 1.2;
  if (!two) rbox('main', ub, 0, vs + 0.03, 2.4, H, 0.06, WOOD);
  wallQuad('main', ub, 1.55, vs - 0.003, 0, -1, 1.2, 0.733, CL.keys);
  pose(ub, vs - 0.01, Math.PI);
  for (let r = 0; r < 4; r++) for (let kk = 0; kk < 8; kk++) {
    if (((r * 8 + kk) * 5) % 7 < 3) continue; // in use: key out
    const a = -0.6 + (22 + kk * 34.8) / 288 * 1.2, y = 1.55 + 0.733 / 2 - (38 + r * 36) / 176 * 0.733;
    box('main', a, y - 0.075, 0.012, 0.03, 0.065, 0.008, r < 2 ? '#1d3b6e' : '#8a5a32');
    box('main', a, y - 0.012, 0.012, 0.012, 0.014, 0.006, '#c8a860');
  }
  wallQuad('glow', ub, 2.28, vs - 0.004, 0, -1, Math.min(1.9, (two ? Bd : 2.4) - 0.3), Math.min(1.9, (two ? Bd : 2.4) - 0.3) * 96 / 448, CL.logo);
  // soffit with downlights above the counter
  rbox('main', u1 - 1.3, H - 0.28, vs - 1.05, 2.6, 0.28, 2.1, '#3a2a22');
  for (const du of [-0.75, 0, 0.75]) { pose(u1 - 1.3 + du, vs - 1.05, 0); cyl('hot', 0, H - 0.285, 0, 0.065, 0.065, 0.01, 12, '#fff2d8'); }
  // luggage scale beside the counter
  {
    const su = cA - 0.38, sv = cv - 0.05;
    pose(su, sv, fy(0, -1));
    box('main', 0, 0, 0, 0.42, 0.06, 0.34, '#3a3e44'); box('main', 0, 0.06, 0, 0.38, 0.01, 0.3, '#1a1c20');
    box('main', 0, 0.06, -0.14, 0.05, 0.86, 0.04, '#b8bec4');
    box('main', 0, 0.86, -0.14, 0.22, 0.22, 0.06, '#e8e8e4', { pz: [CL.scale, '#ffffff'] });
    solid(su - 0.22, su + 0.22, sv - 0.18, sv + 0.18, 0.95);
  }
  solid(cA - 0.02, u1, cv - 0.36, cv + 0.62, 1.06);
  // rates board, sento poster and Wi-Fi card on the right wall by the door
  wallQuad('main', u1 - 0.005, 1.6, v0 + 1.1, -1, 0, 0.62, 0.733, CL.price);
  wallQuad('main', u1 - 0.005, 1.55, v0 + 2.05, -1, 0, 0.42, 0.59, CL.pSento);
  wallQuad('main', u1 - 0.005, 1.2, Math.min(vs - 2.0, v0 + 2.75), -1, 0, 0.42, 0.079, CL.sWifi);
  // luggage shelf under the boards: two open tiers with cases and bags, tagged
  {
    const lv0 = v0 + 0.75, lv1 = Math.min(vs - 2.15, v0 + 2.75), LL = lv1 - lv0;
    if (LL > 0.9) {
      pose(u1 - 0.23, (lv0 + lv1) / 2, fy(-1, 0));
      for (const e of [-1, 1]) for (const f of [-1, 1]) box('main', e * (LL / 2 - 0.02), 0, f * 0.19, 0.025, 0.95, 0.025, '#2a2c30');
      for (const y of [0.08, 0.5, 0.93]) box('main', 0, y, 0, LL, 0.025, 0.42, y > 0.9 ? WOOD_L : '#3a3e44');
      if (HI) {
        const cases = [[-0.55, 0.105, 0.38, 0.44, 0.24, '#c8323a'], [-0.12, 0.105, 0.34, 0.38, 0.22, '#2a4a7a'], [0.33, 0.105, 0.42, 0.4, 0.26, '#9aa0a8'],
          [-0.5, 0.525, 0.3, 0.3, 0.2, '#3a5a3a'], [-0.05, 0.525, 0.4, 0.22, 0.28, '#e0a030'], [0.42, 0.525, 0.26, 0.34, 0.18, '#1a1c20']];
        for (const [a, y, w, h, d, col] of cases) {
          if (Math.abs(a) + w / 2 > LL / 2 - 0.03) continue;
          box('main', a, y, 0, w, h, d, col); box('main', a, y + h, 0, w * 0.35, 0.03, 0.03, '#1a1c20');
          box('main', a + w * 0.3, y + h * 0.5, d / 2 + 0.008, 0.05, 0.08, 0.004, '#f4f2ea');
        }
      }
      wallQuad('main', u1 - 0.005, 1.08, (lv0 + lv1) / 2, -1, 0, 0.8, 0.15, CL.sLuggage);
      solid(u1 - 0.45, u1, lv0, lv1, 0.97);
    }
  }
  // plant in the front right corner + umbrella stand by the door
  if (HI) {
    pose(u1 - 0.32, v0 + 0.38, 0); cyl('main', 0, 0.2, 0, 0.17, 0.14, 0.4, 10, '#d8d0c0');
    for (let i = 0; i < 6; i++) sph('main', Math.cos(i) * 0.1, 0.62 + (i % 3) * 0.22, Math.sin(i) * 0.1, 0.17, i % 2 ? '#2f6a34' : '#3d7c40', 1, 1.3, 1, 1);
    pose(1.32, v0 + 0.32, 0); cyl('main', 0, 0.26, 0, 0.13, 0.12, 0.52, 10, '#7a8088');
    for (let i = 0; i < 3; i++) cyl('main', Math.cos(i * 2.1) * 0.05, 0.62, Math.sin(i * 2.1) * 0.05, 0.022, 0.03, 0.75, 6, ['#1a2a52', '#c8323a', '#e8e4dc'][i], 0.08);
  }
  circ(u1 - 0.32, v0 + 0.38, 0.22, 1.2); circ(1.32, v0 + 0.32, 0.15, 0.6);
  // inside mat (reads as you walk in)
  pose(0, v0 + 0.62, Math.PI); quad('main', 0, 0.017, 0, 1.5, 0.56, CL.mat, '#ffffff', 0, -Math.PI / 2);
  // shoe lockers on the left wall + sign
  const scols = Math.max(3, Math.min(6, Math.floor((vs - 1.9 - v0 - 0.25) / 0.4)));
  const sv0 = v0 + 0.25, sv1 = sv0 + scols * 0.4;
  pose(u0 + 0.2, (sv0 + sv1) / 2, fy(1, 0));
  box('main', 0, 0.06, 0, sv1 - sv0, 1.84, 0.4, '#8a6440', { pz: [sub(CL.shoe, 0, scols / 8, 0, 1), '#ffffff'] });
  box('main', 0, 0, 0.02, sv1 - sv0 - 0.02, 0.06, 0.36, DARK);
  box('main', 0, 1.9, 0, sv1 - sv0 + 0.02, 0.03, 0.42, WOOD_L);
  wallQuad('main', u0 + 0.005, 2.3, (sv0 + sv1) / 2 - 0.55, 1, 0, 1.1, 0.206, CL.sShoe);
  wallQuad('main', u0 + 0.005, 2.42, (sv0 + sv1) / 2 + 0.62, 1, 0, 0.42, 0.59, CL.pBreak);
  if (HI) { pose(u0 + 0.2, sv0 + 0.3, 0); for (let i = 0; i < 3; i++) box('main', 0, 1.93 + i * 0.05, 0, 0.3, 0.05, 0.22, i % 2 ? '#e8ecf4' : '#9fb4d8'); }
  solid(u0, u0 + 0.42, sv0, sv1, 1.93);
  // bench to sit and change shoes
  {
    const bu = u0 + 0.95, bv0 = sv0 + 0.4, bv1 = Math.min(sv1 - 0.2, bv0 + 1.4);
    pose(bu, (bv0 + bv1) / 2, fy(1, 0));
    box('main', 0, 0.38, 0, bv1 - bv0, 0.05, 0.4, WOOD_L);
    for (const e of [-1, 1]) box('main', e * ((bv1 - bv0) / 2 - 0.1), 0, 0, 0.06, 0.38, 0.34, WOOD);
    solid(bu - 0.2, bu + 0.2, bv0, bv1, 0.43);
    C.bench = { u: bu, v: (bv0 + bv1) / 2 + 0.25 };
  }
  // slipper rack: open shelves full of pairs
  {
    const rv0 = sv1 + 0.15, rv1 = vs - 0.15, L = rv1 - rv0;
    if (L > 0.6) {
      pose(u0 + 0.19, (rv0 + rv1) / 2, fy(1, 0));
      for (const e of [-1, 1]) box('main', e * (L / 2 - 0.015), 0, 0, 0.03, 0.82, 0.36, WOOD);
      for (let t = 0; t < 4; t++) box('main', 0, 0.04 + t * 0.255, 0, L - 0.06, 0.025, 0.36, WOOD_L);
      box('main', 0, 0, -0.17, L, 0.82, 0.02, WOOD);
      if (HI) {
        const pairs = Math.floor((L - 0.1) / 0.27);
        for (let t = 0; t < 3; t++) for (let i = 0; i < pairs; i++) {
          if ((t * 5 + i * 3) % 7 === 4) continue;
          const a = -L / 2 + 0.17 + i * 0.27, col = (t + i) % 3 === 0 ? '#5a6478' : '#1d2f5a';
          for (const e of [-1, 1]) box('main', a + e * 0.058, 0.065 + t * 0.255, 0.01, 0.1, 0.03, 0.26, col, { py: [CL.white, (t + i) % 2 ? '#e8e4dc' : '#c8d0dc'], ry: e * 0.05 });
        }
      }
      solid(u0, u0 + 0.38, rv0, rv1, 0.85);
    }
  }
  // rules sign on the left pod-block end, facing the door
  {
    const ru = u0 + Bd / 2;
    const rx = Bd > 1.9 ? ru - 0.42 : ru;
    wallQuad('main', rx, 1.5, vs - 0.003, 0, -1, 0.72, 1.008, CL.rules);
    rbox('main', rx, 0.98, vs - 0.01, 0.78, 0.04, 0.012, '#c8a860');
    if (Bd > 1.9) { rbox('main', ru + 0.5, 1.13, vs - 0.012, 0.56, 0.76, 0.02, '#c8a860'); wallQuad('glow', ru + 0.5, 1.51, vs - 0.024, 0, -1, 0.5, 0.703, CL.pStars); }
  }
  // exit sign over the door (seen from inside), ring light over the hall, ducts and ceiling bits
  rbox('main', 0, 2.47, v0 + 0.5, 0.48, 0.18, 0.05, '#1a1c20', { nz: [CL.white, '#1a1c20'] });
  wallQuad('glow', 0, 2.56, v0 + 0.526, 0, 1, 0.44, 0.165, CL.exit);
  for (const e of [-0.18, 0.18]) rbox('main', e, 2.65, v0 + 0.5, 0.008, H - 2.65, 0.008, '#888c90');
  {
    const rv = (v0 + vs - 1.0) / 2 + 0.2;
    pose(ucx - 0.6, rv, 0);
    const tg = new THREE.TorusGeometry(0.62, 0.03, 6, 40); tint(tg, '#fff4e0'); whole(tg, null); put('hot', tg, 0, H - 0.55, 0, 0, Math.PI / 2);
    const tg2 = new THREE.TorusGeometry(0.62, 0.045, 6, 40); tint(tg2, '#d8d4cc'); whole(tg2, null); put('main', tg2, 0, H - 0.52, 0, 0, Math.PI / 2);
    for (let i = 0; i < 3; i++) { const a = i * 2.094; cyl('main', Math.cos(a) * 0.6, H - 0.26, Math.sin(a) * 0.6, 0.004, 0.004, 0.5, 3, '#9a9ea2'); }
  }
  rbox('main', u0 + 0.28, H - 0.3, (v0 + vs) / 2 + 0.2, 0.5, 0.3, vs - v0 - 0.4, '#b4b8bc');
  wallQuad('main', u0 + 0.531, H - 0.15, v0 + 1.6, 1, 0, 0.6, 0.15, CL.vent);
  wallQuad('main', u0 + 0.531, H - 0.15, vs - 1.0, 1, 0, 0.6, 0.15, CL.vent);
  if (HI) {
    for (const [u, v] of [[ucx + 0.6, v0 + 1.4], [ucx - 0.4, vs - 0.6], [ucx, ve - 1.5], [ucx + 0.5, v1 - 1.2]]) { pose(u, v, 0); cyl('main', 0, H - 0.03, 0, 0.05, 0.05, 0.03, 8, '#eeeeec'); cyl('main', 0, H - 0.06, 0, 0.012, 0.02, 0.03, 6, '#c8a040'); }
    pose(ucx + 0.9, (v0 + vs) / 2, 0); cyl('main', 0, H - 0.025, 0, 0.07, 0.07, 0.025, 10, '#f4f4f2'); cyl('hot', 0, H - 0.04, 0, 0.01, 0.01, 0.008, 6, '#ff3a2a');
  }

  // ═══ back: lockers, vending corner, manga lounge ═══
  const Lb = v1 - ve;
  // vending machines at the end of the corridor
  for (let i = 0; i < 2; i++) {
    const vu = ucx + (i ? 0.5 : -0.5), vv = v1 - 0.38;
    pose(vu, vv, Math.PI);
    box('main', 0, 0.05, 0, 0.94, 1.78, 0.72, i ? '#1a2442' : '#e8ecf0');
    box('main', 0, 0, 0, 0.9, 0.05, 0.68, DARK);
    quad('glow', 0, 0.05 + 1.78 / 2, 0.362, 0.9, 1.69, CL[i ? 'vend2' : 'vend1']);
    quad('glass', 0, 1.22, 0.375, 0.82, 0.92, null, '#dcecf2');
    box('hot', 0, 1.795, 0.362, 0.9, 0.03, 0.02, i ? '#ffd88a' : '#d8ecff');
  }
  if (HI) { pose(ucx + 1.18, v1 - 0.28, Math.PI); box('main', 0, 0, 0, 0.36, 0.78, 0.4, '#2a6ab8'); cyl('main', -0.08, 0.785, 0.02, 0.05, 0.05, 0.01, 10, '#0a0c10'); cyl('main', 0.08, 0.785, 0.02, 0.05, 0.05, 0.01, 10, '#0a0c10'); solid(ucx + 0.98, ucx + 1.38, v1 - 0.5, v1, 0.8); }
  wallQuad('glow', ucx, 2.22, v1 - 0.004, 0, -1, 1.1, 0.206, CL.sVend);
  solid(ucx - 1.0, ucx + 1.0, v1 - 0.76, v1, 1.83);
  // lockers on the back wall, left
  {
    const lc = Math.max(2, Math.min(8, Math.floor((ucx - 1.08 - u0 - 0.05) / 0.42)));
    const lu0 = u0 + 0.05, lu1 = lu0 + lc * 0.42;
    pose((lu0 + lu1) / 2, v1 - 0.26, Math.PI);
    box('main', 0, 0.08, 0, lu1 - lu0, 1.8, 0.52, '#5e6e82', { pz: [sub(CL.locker, 0, lc / 8, 0, 1), '#ffffff'] });
    box('main', 0, 0, 0.02, lu1 - lu0 - 0.02, 0.08, 0.48, DARK);
    box('main', 0, 1.88, 0, lu1 - lu0 + 0.02, 0.03, 0.54, '#4a5868');
    wallQuad('glow', (lu0 + lu1) / 2, 2.22, v1 - 0.004, 0, -1, 1.2, 0.225, CL.sLocker);
    solid(lu0, lu1, v1 - 0.52, v1, 1.91);
  }
  // manga lounge on the right: full shelf, two cube stools, a low table, a floor lamp
  {
    const mu0 = ucx + 1.45 + (HI ? 0 : -0.25), mu1 = u1 - 0.04, ML = mu1 - mu0;
    if (ML > 0.8) {
      pose((mu0 + mu1) / 2, v1 - 0.17, Math.PI);
      box('main', 0, 0, -0.15, ML, 1.38, 0.02, '#4a3424');
      for (const e of [-1, 1]) box('main', e * (ML / 2 - 0.012), 0, 0, 0.024, 1.38, 0.32, WOOD);
      const tiers = 4, th = 1.32 / tiers;
      for (let t = 0; t <= tiers; t++) box('main', 0, 0.03 + t * th, 0, ML - 0.02, 0.022, 0.32, WOOD_L);
      // the manga cell spans 0.6 m of shelf (spines ≈ 1.4 cm); each 0.3 m run shows a different half of it
      const mc = CL.manga, segL = 0.3;
      let q = 0;
      for (let t = 0; t < tiers; t++) {
        for (let x = -ML / 2 + 0.03; x < ML / 2 - 0.06; x += segL) {
          const w = Math.min(segL, ML / 2 - 0.03 - x), f0 = ((q++ * 0.618) % 1) * 0.5;
          quad('main', x + w / 2, 0.052 + t * th + 0.095, 0.1, w, 0.19, sub(mc, f0, f0 + w / 0.6, 0, 1));
        }
      }
      if (HI) {
        for (let i = 0; i < 3; i++) quad('main', -ML / 2 + 0.35 + i * 0.6, 1.43 + 0.1, 0.02, 0.15, 0.2, sub(CL.covers, i / 4, (i + 1) / 4, 0, 1), '#ffffff', 0, -0.2);
      }
      wallQuad('main', (mu0 + mu1) / 2, 2.2, v1 - 0.004, 0, -1, 1.2, 0.225, CL.sManga);
      solid(mu0, mu1, v1 - 0.34, v1, 1.4);
      if (Lb > 1.85) {
        const tv = v1 - 1.05, tu = (mu0 + mu1) / 2;
        pose(tu, tv, 0); cyl('main', 0, 0.2, 0, 0.3, 0.3, 0.03, 16, WOOD_L); cyl('main', 0, 0.1, 0, 0.04, 0.12, 0.2, 8, '#2a2c30');
        if (HI) { box('main', 0.08, 0.215, 0.05, 0.13, 0.02, 0.18, '#c8323a', { ry: 0.4 }); cyl('main', -0.12, 0.25, -0.06, 0.035, 0.03, 0.08, 8, '#f4f2ee'); }
        circ(tu, tv, 0.3, 0.42);
        for (const e of [-1, 1]) {
          const st = tu + e * 0.72; pose(st, tv, 0);
          box('main', 0, 0, 0, 0.38, 0.4, 0.38, e < 0 ? '#e0803a' : '#2a6ab8'); box('main', 0, 0.4, 0, 0.36, 0.04, 0.36, '#f2ead8');
          circ(st, tv, 0.24, 0.44);
          C.stools = C.stools || []; C.stools.push({ u: st, v: tv, e });
        }
        if (HI && u1 - tu > 1.25) { pose(u1 - 0.28, ve + 0.32, 0); cyl('main', 0, 0, 0, 0.12, 0.14, 0.03, 10, '#2a2c30'); cyl('main', 0, 0.03, 0, 0.012, 0.012, 1.45, 6, '#2a2c30'); sph('hot', 0, 1.55, 0, 0.13, '#ffd8a0', 1, 1, 1, 1); circ(u1 - 0.28, ve + 0.32, 0.15, 1.6); }
      }
    }
  }
  // posters on the back ends of the pod blocks (seen from the back of the hall)
  rbox('main', u0 + Bd / 2, 0.98, ve + 0.012, 0.68, 0.94, 0.02, '#1a1c20'); wallQuad('glow', u0 + Bd / 2, 1.45, ve + 0.024, 0, 1, 0.62, 0.872, CL.pTower);
  if (two) { rbox('main', u1 - Bd / 2, 0.98, ve + 0.012, 0.68, 0.94, 0.02, '#c8a860'); wallQuad('glow', u1 - Bd / 2, 1.45, ve + 0.024, 0, 1, 0.62, 0.872, CL.pStars); }
  // back ceiling: crossing duct with grilles, strip light
  rbox('main', (u0 + u1) / 2, H - 0.26, v1 - 0.42, u1 - u0, 0.26, 0.4, '#b4b8bc');
  for (const du of [-1.8, 1.8]) wallQuad('main', ucx + du, H - 0.13, v1 - 0.623, 0, -1, 0.6, 0.15, CL.vent);
  rbox('hot', ucx, H - 0.03, ve + Math.max(0.4, Lb * 0.3), Math.min(3, u1 - u0 - 2), 0.025, 0.1, '#eef4ff');

  // ═══ merge into meshes ═══
  const kind = room.kind;
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.62 }),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.8, roughness: 0.5 }),
    hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.2, roughness: 0.5 }),
    blind: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.95, roughness: 0.8 }),
    glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.1, glow: 0.04 }),
  };
  const o = rooms.toWorld(room, 0, 0, _w);
  let calls = 0, tris = 0;
  for (const key of ['main', 'glow', 'hot', 'blind', 'glass']) {
    if (!C.L[key].length) continue;
    const geo = mergeAll(C.L[key]);
    const m = new THREE.Mesh(geo, mats[key]);
    m.position.set(o.x, room.y, o.z); m.rotation.y = theta; m.name = room.id + '-hotel-' + key; rooms.prep(m);
    m.matrixAutoUpdate = false; m.updateMatrix();
    if (key === 'glass') m.renderOrder = 2;
    GROUP.add(m); C.meshes = C.meshes || []; C.meshes.push(m);
    if (key === 'blind') BLIND = { mesh: m, col: geo.attributes.color };
    calls++; tris += geo.attributes.position.count / 3;
  }
  BLINDS = C.blinds;
  if (BLINDS.length > 3) { const fb = BLINDS[(BLINDS.length * 0.6) | 0]; fb.flick = true; fb.lit = fb.k = 1; } // someone watching a tablet
  if (BLIND) for (let i = 0; i < BLINDS.length; i++) paintBlind(i);

  // ═══ spot: the open lower pod ═══
  {
    const vc = vs + 0.06 + PITCH * (k + 0.5), su = cu0 + 0.72;
    const p = rooms.toWorld(room, su, vc, _w);
    const s = layout.addSpot({ kind: 'capsule', room: room.id, x: p.x, z: p.z, y: room.y, yaw: wyaw(-1, 0), r: 1.2, label: 'Sleep', jp: '宿泊', data: { capsule: spotId } });
    C.spots.push(s);
  }

  // ═══ people ═══
  person(u1 - 1.35, vs - 0.6, 0, -1, { pose: 'counter', look: { outfit: 'clerk', seed: 7311 }, glance: true }, false);
  if (C.bench) person(C.bench.u, C.bench.v, 1, 0, { pose: 'sit', seatH: 0.43, look: { outfit: 'office', seed: 2201 } }, false);
  person(ucx - 0.5, v1 - 1.25, 0, 1, { pose: 'stand', look: { outfit: 'casual', seed: 551 } });
  if (C.stools && C.stools.length > 1) { const st = C.stools[1]; person(st.u, st.v, -1, 0, { pose: 'sit', seatH: 0.44, look: { outfit: 'student', seed: 9001 } }, false); }

  STATS.calls = calls; STATS.tris = Math.round(tris);
  STATS.spots = C.spots.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)} yaw ${s.yaw.toFixed(2)}`);
  STATS.peds = C.handles.length; STATS.room = room.id;
  room.data = room.data || {}; room.data.furnished = 'rooms3/hotel';
}

// ═════════════════════════════════════ blinds animation ═════════════════════════════════════
let BLIND = null, BLINDS = [], animT = 0, nextToggle = 4, flickT = 0;
const DARKC = [0.24, 0.205, 0.18], LITC = [1.0, 0.8, 0.55], TABC = [0.6, 0.74, 1.0];
function paintBlind(i) {
  const b = BLINDS[i], a = BLIND.col.array, base = i * 6 * 3;
  const tgt = b.flick ? TABC : LITC, f = b.flick ? (0.75 + Math.random() * 0.25) : 1;
  const r = DARKC[0] + (tgt[0] * f - DARKC[0]) * b.k, g = DARKC[1] + (tgt[1] * f - DARKC[1]) * b.k, bl = DARKC[2] + (tgt[2] * f - DARKC[2]) * b.k;
  for (let v = 0; v < 6; v++) { a[base + v * 3] = r; a[base + v * 3 + 1] = g; a[base + v * 3 + 2] = bl; }
}
function cleanup() {
  if (C) {
    for (const c of C.cols) { try { layout.removeCollider(c); } catch (_) { /* ignore */ } }
    for (const s of C.spots) { try { layout.removeSpot(s); } catch (_) { /* ignore */ } }
    for (const h of C.handles) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
    for (const m of C.meshes || []) { try { m.parent && m.parent.remove(m); m.geometry.dispose(); } catch (_) { /* ignore */ } }
  }
  BLIND = null; BLINDS = []; STATS.calls = 0; STATS.tris = 0; STATS.spots = [];
}

export function init() {
  if (BUILT) return;
  const room = (layout.ROOMS || []).find(r => r && r.kind === 'hotel' && !r.upper && r.door && r.shell);
  if (!room) return; // the shell agent has not registered it (yet): do nothing
  BUILT = true;
  const t0 = performance.now();
  try { build(room); STATS.initMs = Math.round(performance.now() - t0); }
  catch (e) { console.error('[rooms3/hotel] build failed, room left empty: ' + (e && e.message), e); cleanup(); }
  C = null;
}

export function update(dt) {
  if (!BLIND || !GROUP || !GROUP.visible || !BLINDS.length) return;
  dt = dt || 0; animT += dt;
  let dirty = false;
  if (animT > nextToggle) { // somebody switches a reading light on or off
    nextToggle = animT + 3.5 + Math.random() * 5;
    const i = (Math.random() * BLINDS.length) | 0, b = BLINDS[i];
    if (!b.flick) b.lit = b.lit ? 0 : 1;
  }
  for (let i = 0; i < BLINDS.length; i++) {
    const b = BLINDS[i];
    if (b.k !== b.lit) { b.k = b.lit > b.k ? Math.min(b.lit, b.k + dt * 1.6) : Math.max(b.lit, b.k - dt * 1.6); paintBlind(i); dirty = true; }
  }
  flickT -= dt;
  if (flickT <= 0) { flickT = 0.12 + Math.random() * 0.25; for (let i = 0; i < BLINDS.length; i++) if (BLINDS[i].flick && BLINDS[i].k > 0) { paintBlind(i); dirty = true; } }
  if (dirty) BLIND.col.needsUpdate = true;
}
