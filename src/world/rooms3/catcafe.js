// rooms3/catcafe.js — furnishing of the round-3 room of kind "catcafe" (Neko Cafe Mikan 猫カフェ みかん; one agent owns this file).
//
// PROGRESS NOTES (round 3, catcafe):
//   done        — atlas (one 1024² canvas), shell dressing (wainscot, rugs, ceiling duct, paper lanterns, track lights),
//                 shoe locker + rules board, counter (coffee machine, cake dome, register, menu chalkboard, staff),
//                 low sofa + table + cushions, cat tree, wall walkways + steps, window perch, scratching post, cat bed,
//                 tunnel, toys, bowls, posters; seven modelled cats in ONE animated mesh (two strollers, a washer, a
//                 window watcher, three sleepers that lift their heads when you come close); collision; spots; people.
//   in progress — nothing.
//   not started — cats reacting to a fight in the room.
//
// Everything is built in the room's own frame (rooms.js kit): mesh frame M = (x = -u, y up, z = v) on a child group
// placed at the door origin with rotation.y = yawIn(room), so nothing here depends on world coordinates.
// Draw calls: main (atlas), glow (lanterns, chalkboard light, bulbs), glass (cake dome), cats (animated) = 4.
// Exports: init(), update(dt), stats() → {calls, tris, spots}.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'catcafe';
let ROOM = null, ROOT = null, GRP = null, BUILT = false, HI = true;
let tries = 0, retryT = 0;
const COLS = [], SPOTS = [], STATICS = [];
const STATS = { calls: 0, tris: 0, spots: 0 };
export function stats() { return STATS; }

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 1024, AH = 1536; // 1024 wide, 1536 tall: the 7 cat coats + faces overflowed a 1024² sheet (cake, white… were dropped)
let AC = null, AX = null, ATLAS = null, WU = 0, WV = 0;
const CL = {};
const SPECS = [];
const spec = (name, w, h, draw) => SPECS.push({ name, w, h, draw });
function packAtlas() {
  SPECS.sort((a, b) => b.h - a.h);
  let ax = 0, ay = 0, rowH = 0;
  for (const s of SPECS) {
    if (ax + s.w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
    const x = ax + 2, y = ay + 2;
    ax += s.w + 4; rowH = Math.max(rowH, s.h);
    if (y + s.h > AH) { console.warn('[catcafe] atlas full at ' + s.name); continue; }
    AX.save(); AX.beginPath(); AX.rect(x, y, s.w, s.h); AX.clip(); AX.translate(x, y);
    try { s.draw(AX, s.w, s.h); } catch (e) { console.warn('[catcafe] paint ' + s.name, e); }
    AX.restore();
    CL[s.name] = { u0: (x + 0.5) / AS, u1: (x + s.w - 0.5) / AS, v0: 1 - (y + s.h - 0.5) / AH, v1: 1 - (y + 0.5) / AH };
  }
}
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
let seed = 7;
const R = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
function grain(c, w, h, base, dark, n = 26, vertical = false) {
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    c.strokeStyle = dark; c.globalAlpha = 0.08 + R() * 0.16; c.lineWidth = 0.6 + R() * 1.6;
    c.beginPath();
    const o = R() * (vertical ? w : h), a = 1 + R() * 3, f = 0.02 + R() * 0.05;
    for (let t = 0; t <= (vertical ? h : w); t += 4) { const d = o + Math.sin(t * f) * a; vertical ? c.lineTo(d, t) : c.lineTo(t, d); }
    c.stroke();
  }
  c.globalAlpha = 1;
}

// ── the seven cats (coats, eyes, names) ──
const CATDEF = [
  { id: 'mikan', jp: 'みかん', en: 'Mikan', base: '#e08a3c', stripe: '#a8521a', sA: 0.55, belly: '#f6d6aa', muzzle: '#f8e6c8', ear: '#d47a30', eye: '#d8a82a', leg: '#e49448', tail: ['#e08a3c', '#b4601e'], pose: 'sit', sleep: false, age: '3さい ♂', like: 'まどべ' },
  { id: 'komugi', jp: 'こむぎ', en: 'Komugi', base: '#9c7c58', stripe: '#3a2a1a', sA: 0.9, belly: '#dccaa8', muzzle: '#ece0ca', ear: '#7a5e40', eye: '#8cbc3c', leg: '#8e6e4c', tail: ['#9c7c58', '#3e2e1e'], pose: 'walk', sleep: false, age: '2さい ♀', like: 'さんぽ' },
  { id: 'omochi', jp: 'おもち', en: 'Omochi', base: '#f2efe8', stripe: null, belly: '#ffffff', muzzle: '#ffffff', ear: '#efe8e0', eye: '#6ab4e8', leg: '#f4f1ea', tail: ['#f2efe8', '#f2efe8'], pose: 'loaf', sleep: true, age: '5さい ♀', like: 'たかいところ' },
  { id: 'azuki', jp: 'あずき', en: 'Azuki', base: '#f4efe4', stripe: null, calico: true, belly: '#ffffff', muzzle: '#ffffff', ear: '#d9822e', eye: '#c8a030', leg: '#f4efe4', tail: ['#d9822e', '#2a2420'], pose: 'curl', sleep: true, age: '4さい ♀', like: 'ソファ' },
  { id: 'sora', jp: 'ソラ', en: 'Sora', base: '#8a9099', stripe: '#6c727c', sA: 0.35, belly: '#a9afb6', muzzle: '#b4bac0', ear: '#7c828a', eye: '#e0b030', leg: '#868c94', tail: ['#8a9099', '#737980'], pose: 'curl', sleep: true, age: '6さい ♂', like: 'おひるね' },
  { id: 'sumi', jp: 'すみ', en: 'Sumi', base: '#1e1b1d', stripe: null, belly: '#2a2628', muzzle: '#262224', ear: '#1e1b1d', earIn: '#5a3a3e', eye: '#d6c23a', leg: '#1e1b1d', tail: ['#1e1b1d', '#1e1b1d'], nose: '#3a2a2c', pose: 'wash', sleep: false, age: '1さい ♂', like: 'けづくろい' },
  { id: 'kinako', jp: 'きなこ', en: 'Kinako', base: '#ecdec6', stripe: null, point: '#5a4234', belly: '#f6eedc', muzzle: '#6a5040', ear: '#5a4234', eye: '#4a9ae0', leg: '#6a5040', tail: ['#5a4234', '#4a3428'], pose: 'walk', sleep: false, age: '3さい ♀', like: 'たなのうえ' },
];
const CD = Object.fromEntries(CATDEF.map(d => [d.id, d]));

/** Frontal cat head for signs and polaroids. */
function catFace(c, x, y, s, d, sleep = false) {
  const ear = (sx) => { c.fillStyle = d.ear; c.beginPath(); c.moveTo(x + sx * s * 0.86, y - s * 0.2); c.lineTo(x + sx * s * 0.72, y - s * 1.08); c.lineTo(x + sx * s * 0.2, y - s * 0.78); c.fill();
    c.fillStyle = d.earIn || '#eba4a6'; c.beginPath(); c.moveTo(x + sx * s * 0.7, y - s * 0.36); c.lineTo(x + sx * s * 0.66, y - s * 0.88); c.lineTo(x + sx * s * 0.36, y - s * 0.7); c.fill(); };
  ear(-1); ear(1);
  c.fillStyle = d.base; c.beginPath(); c.ellipse(x, y, s, s * 0.86, 0, 0, Math.PI * 2); c.fill();
  c.save(); c.beginPath(); c.ellipse(x, y, s, s * 0.86, 0, 0, Math.PI * 2); c.clip();
  if (d.calico) { c.fillStyle = '#d9822e'; c.beginPath(); c.ellipse(x - s * 0.55, y - s * 0.5, s * 0.6, s * 0.5, 0.4, 0, 7); c.fill(); c.fillStyle = '#2a2420'; c.beginPath(); c.ellipse(x + s * 0.7, y - s * 0.65, s * 0.45, s * 0.35, -0.3, 0, 7); c.fill(); }
  if (d.point) { const g = c.createRadialGradient(x, y + s * 0.3, s * 0.1, x, y + s * 0.3, s * 0.9); g.addColorStop(0, d.point); g.addColorStop(1, 'rgba(90,66,52,0)'); c.fillStyle = g; c.fillRect(x - s, y - s, s * 2, s * 2); }
  if (d.stripe) { c.strokeStyle = d.stripe; c.globalAlpha = d.sA; c.lineWidth = s * 0.09; for (const k of [-0.22, 0, 0.22]) { c.beginPath(); c.moveTo(x + k * s, y - s * 0.86); c.lineTo(x + k * s * 1.3, y - s * 0.45); c.stroke(); } c.globalAlpha = 1; }
  c.fillStyle = d.muzzle; c.beginPath(); c.ellipse(x - s * 0.17, y + s * 0.32, s * 0.24, s * 0.2, 0, 0, 7); c.ellipse(x + s * 0.17, y + s * 0.32, s * 0.24, s * 0.2, 0, 0, 7); c.fill();
  c.restore();
  const ey = y - s * 0.08, ex = s * 0.38;
  if (sleep) { c.strokeStyle = '#2a1e1a'; c.lineWidth = Math.max(1.2, s * 0.07); for (const sx of [-1, 1]) { c.beginPath(); c.arc(x + sx * ex, ey - s * 0.05, s * 0.16, 0.2, Math.PI - 0.2); c.stroke(); } }
  else for (const sx of [-1, 1]) {
    c.fillStyle = d.eye; c.beginPath(); c.ellipse(x + sx * ex, ey, s * 0.17, s * 0.15, 0, 0, 7); c.fill();
    c.fillStyle = '#111'; c.beginPath(); c.ellipse(x + sx * ex, ey, s * 0.055, s * 0.13, 0, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x + sx * ex + s * 0.05, ey - s * 0.05, s * 0.04, 0, 7); c.fill();
  }
  c.fillStyle = d.nose || '#e07c88'; c.beginPath(); c.moveTo(x - s * 0.09, y + s * 0.16); c.lineTo(x + s * 0.09, y + s * 0.16); c.lineTo(x, y + s * 0.26); c.fill();
  c.strokeStyle = d.base === '#1e1b1d' ? 'rgba(220,220,220,.6)' : 'rgba(40,30,25,.55)'; c.lineWidth = Math.max(0.8, s * 0.035);
  for (const sx of [-1, 1]) for (const k of [-0.06, 0.06]) { c.beginPath(); c.moveTo(x + sx * s * 0.3, y + s * 0.3 + k * s); c.lineTo(x + sx * s * 1.05, y + s * 0.24 + k * s * 2.2); c.stroke(); }
}
function paw(c, x, y, s, col) {
  c.fillStyle = col; c.beginPath(); c.ellipse(x, y + s * 0.25, s * 0.42, s * 0.34, 0, 0, 7); c.fill();
  for (const [dx, dy] of [[-0.42, -0.18], [-0.15, -0.42], [0.15, -0.42], [0.42, -0.18]]) { c.beginPath(); c.ellipse(x + dx * s, y + dy * s, s * 0.14, s * 0.17, 0, 0, 7); c.fill(); }
}
function mikanLogo(c, x, y, s) {
  c.fillStyle = '#e8822a'; c.beginPath(); c.moveTo(x - s * 0.62, y - s * 0.5); c.lineTo(x - s * 0.5, y - s * 1.12); c.lineTo(x - s * 0.12, y - s * 0.86); c.fill();
  c.beginPath(); c.moveTo(x + s * 0.62, y - s * 0.5); c.lineTo(x + s * 0.5, y - s * 1.12); c.lineTo(x + s * 0.12, y - s * 0.86); c.fill();
  c.beginPath(); c.arc(x, y, s, 0, 7); c.fill();
  c.fillStyle = '#f6a050'; c.beginPath(); c.arc(x - s * 0.3, y - s * 0.3, s * 0.35, 0, 7); c.fill();
  c.fillStyle = '#4a8a3a'; c.beginPath(); c.ellipse(x + s * 0.18, y - s * 0.95, s * 0.28, s * 0.12, -0.5, 0, 7); c.fill();
  c.strokeStyle = '#5a2a10'; c.lineWidth = s * 0.08; for (const sx of [-1, 1]) { c.beginPath(); c.arc(x + sx * s * 0.34, y - s * 0.02, s * 0.14, 0.3, Math.PI - 0.3); c.stroke(); }
  c.beginPath(); c.arc(x - s * 0.1, y + s * 0.3, s * 0.1, 0, Math.PI); c.arc(x + s * 0.1, y + s * 0.3, s * 0.1, 0, Math.PI); c.stroke();
}

function defineAtlas() {
  spec('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  // materials
  spec('wood', 128, 128, (c, w, h) => grain(c, w, h, '#c79d6e', '#6a4424', 30));
  spec('woodD', 128, 128, (c, w, h) => grain(c, w, h, '#6e4a2e', '#2a180c', 30));
  spec('boards', 128, 128, (c, w, h) => {
    for (let i = 0; i < 6; i++) { c.save(); c.translate(i * w / 6, 0); grain(c, w / 6, h, shade('#d2ab7e', 0.9 + R() * 0.16), '#7a5030', 5, true); c.restore(); c.fillStyle = 'rgba(60,36,18,.55)'; c.fillRect(i * w / 6, 0, 1.5, h); }
    c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(0, 0, w, 3);
  });
  spec('fabric', 64, 64, (c, w, h) => { c.fillStyle = '#e8e8e8'; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 2) { c.fillStyle = `rgba(0,0,0,${0.04 + (y % 4 ? 0.03 : 0)})`; c.fillRect(0, y, w, 1); } for (let x = 0; x < w; x += 3) { c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(x, 0, 1, h); } });
  spec('sisal', 64, 64, (c, w, h) => { c.fillStyle = '#c8aa78'; c.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 4) { c.fillStyle = 'rgba(90,64,30,.45)'; c.fillRect(0, y, w, 1.5); c.fillStyle = 'rgba(255,240,200,.25)'; c.fillRect(0, y + 2, w, 1); } });
  spec('carpet', 64, 64, (c, w, h) => { c.fillStyle = '#ececec'; c.fillRect(0, 0, w, h); for (let i = 0; i < 500; i++) { c.fillStyle = `rgba(0,0,0,${R() * 0.12})`; c.fillRect(R() * w, R() * h, 1.5, 1.5); } });
  spec('duct', 64, 64, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#9ea2a6'); g.addColorStop(0.5, '#d6d9dc'); g.addColorStop(1, '#8a8e92'); c.fillStyle = g; c.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 8) { c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(x, 0, 1.5, h); } });
  // coats: canvas top = head end, x 0.25 = belly, x 0.75 = spine (wraps at the edges)
  for (const d of CATDEF) spec('coat_' + d.id, 96, 96, (c, w, h) => {
    c.fillStyle = d.base; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x++) { const b = 0.5 + 0.5 * Math.cos(2 * Math.PI * (x / w - 0.25)); c.fillStyle = d.belly; c.globalAlpha = Math.pow(b, 3) * 0.85; c.fillRect(x, 0, 1, h); }
    c.globalAlpha = 1;
    if (d.stripe) for (let y = 6; y < h; y += 9 + (R() * 3 | 0)) for (let x = 0; x < w; x++) {
      const b = 0.5 + 0.5 * Math.cos(2 * Math.PI * (x / w - 0.75));
      c.fillStyle = d.stripe; c.globalAlpha = d.sA * Math.max(0, b * 1.3 - 0.25); c.fillRect(x, y + Math.sin(x * 0.2) * 1.5, 1, 3.5);
    }
    c.globalAlpha = 1;
    if (d.calico) for (let i = 0; i < 9; i++) {
      const x = w * (0.45 + R() * 0.6), y = R() * h, rx = 8 + R() * 16, ry = 6 + R() * 12;
      c.fillStyle = i % 3 === 0 ? '#2a2420' : '#d9822e';
      for (const o of [-w, 0, w]) { c.beginPath(); c.ellipse(x + o, y, rx, ry, R() * 3, 0, 7); c.fill(); }
    }
    if (d.point) { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(120,90,70,.35)'); g.addColorStop(0.3, 'rgba(0,0,0,0)'); g.addColorStop(0.8, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(90,66,52,.5)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }
    if (d.id === 'sumi') { for (let x = 0; x < w; x++) { const b = 0.5 + 0.5 * Math.cos(2 * Math.PI * (x / w - 0.75)); c.fillStyle = 'rgba(120,110,130,.22)'; c.globalAlpha = Math.pow(b, 6); c.fillRect(x, 0, 1, h); } c.globalAlpha = 1; }
    for (let i = 0; i < 260; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},${0.05 + R() * 0.06})`; c.fillRect(R() * w, R() * h, 1, 2); }
  });
  // faces: head sphere UV — front of the face at x = 0.25 w, equator at y = 0.5 h
  for (const d of CATDEF) spec('face_' + d.id, 224, 112, (c, w, h) => {
    c.fillStyle = d.base; c.fillRect(0, 0, w, h);
    const fx = w * 0.25, ey = h * 0.44;
    if (d.calico) { c.fillStyle = '#d9822e'; c.beginPath(); c.ellipse(fx - 22, 26, 34, 30, 0.3, 0, 7); c.fill(); c.fillStyle = '#2a2420'; c.beginPath(); c.ellipse(fx + 40, 18, 30, 22, 0, 0, 7); c.ellipse(w * 0.75, 30, 40, 24, 0, 0, 7); c.fill(); }
    if (d.point) { const g = c.createRadialGradient(fx, h * 0.62, 4, fx, h * 0.62, 38); g.addColorStop(0, d.point); g.addColorStop(1, 'rgba(90,66,52,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }
    if (d.stripe) {
      c.strokeStyle = d.stripe; c.globalAlpha = d.sA; c.lineWidth = 3;
      for (const k of [-9, 0, 9]) { c.beginPath(); c.moveTo(fx + k, 8); c.lineTo(fx + k * 1.25, 34); c.stroke(); }
      for (const sx of [-1, 1]) for (const k of [0, 8]) { c.beginPath(); c.moveTo(fx + sx * 26, ey + 6 + k); c.lineTo(fx + sx * 44, ey + 2 + k); c.stroke(); }
      for (let x = w * 0.5; x < w; x += 12) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 4, h * 0.7); c.stroke(); }
      c.globalAlpha = 1;
    }
    // light chin / muzzle zone
    c.fillStyle = d.muzzle; c.globalAlpha = 0.85; c.beginPath(); c.ellipse(fx, h * 0.7, 22, 16, 0, 0, 7); c.fill(); c.globalAlpha = 1;
    const ex = 13;
    if (d.sleep) { c.strokeStyle = d.id === 'sumi' ? '#888' : '#2a1e1a'; c.lineWidth = 2.2; for (const sx of [-1, 1]) { c.beginPath(); c.arc(fx + sx * ex, ey - 3, 5.5, 0.25, Math.PI - 0.25); c.stroke(); } }
    else for (const sx of [-1, 1]) {
      c.fillStyle = '#1a1210'; c.beginPath(); c.ellipse(fx + sx * ex, ey, 6.6, 5.6, sx * 0.18, 0, 7); c.fill();
      c.fillStyle = d.eye; c.beginPath(); c.ellipse(fx + sx * ex, ey, 5.6, 4.7, sx * 0.18, 0, 7); c.fill();
      c.fillStyle = '#0c0808'; c.beginPath(); c.ellipse(fx + sx * ex, ey, 1.6, 4.3, 0, 0, 7); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.arc(fx + sx * ex + 1.8, ey - 1.6, 1.2, 0, 7); c.fill();
    }
  });
  // signs
  spec('rules', 224, 300, (c, w, h) => {
    c.fillStyle = '#5a3a22'; c.fillRect(0, 0, w, h); c.fillStyle = '#fbf3e2'; c.fillRect(6, 6, w - 12, h - 12);
    c.fillStyle = '#e8822a'; c.fillRect(6, 6, w - 12, 46);
    paw(c, 26, 28, 13, '#fff3e0'); paw(c, w - 26, 28, 13, '#fff3e0');
    T(c, 'ねこのおやくそく', w / 2, 23, 18, '#fff'); T(c, 'HOUSE RULES', w / 2, 42, 10, '#fff3e0', { f: 'Helvetica, Arial, sans-serif' });
    const L = [['ねこを抱っこしないでね', 'Please don\'t pick up the cats'], ['寝ている子は起こさないで', 'Let sleeping cats sleep'], ['フラッシュ撮影は禁止', 'No flash photos'],
      ['人のごはんはあげないで', 'No human food for cats'], ['入店前に手を消毒', 'Sanitise your hands first'], ['大きな声はひかえめに', 'Soft voices, please']];
    L.forEach(([jp, en], i) => {
      const y = 70 + i * 37;
      c.fillStyle = '#e8822a'; c.beginPath(); c.arc(22, y + 4, 10, 0, 7); c.fill(); T(c, String(i + 1), 22, y + 5, 12, '#fff');
      T(c, jp, 38, y, 13, '#3a2414', { a: 'left', max: w - 46 }); T(c, en, 38, y + 15, 9, '#8a6a50', { a: 'left', w: 'normal', f: 'Helvetica, Arial, sans-serif', max: w - 46 });
    });
    T(c, 'ご協力ありがとうございます ♡', w / 2, h - 16, 10, '#b06020');
  });
  spec('menu', 288, 200, (c, w, h) => {
    c.fillStyle = '#6a4424'; c.fillRect(0, 0, w, h); c.fillStyle = '#22352b'; c.fillRect(8, 8, w - 16, h - 16);
    for (let i = 0; i < 300; i++) { c.fillStyle = `rgba(255,255,255,${R() * 0.04})`; c.fillRect(8 + R() * (w - 16), 8 + R() * (h - 16), 3, 1); }
    const ch = 'rgba(250,246,234,.92)';
    T(c, 'MENU', 70, 30, 24, ch, { f: 'Georgia, serif' }); T(c, 'メニュー', 70, 52, 12, '#f6c48a');
    catFace(c, 222, 38, 18, CD.sumi);
    const items = [['ブレンドコーヒー', 'Blend coffee', '500'], ['カフェラテ', 'Café latte', '550'], ['抹茶ラテ', 'Matcha latte', '600'], ['みかんソーダ', 'Mikan soda', '500'], ['ケーキセット', 'Cake + drink', '900']];
    items.forEach(([jp, en, p], i) => {
      const y = 76 + i * 20;
      T(c, jp, 22, y, 12, ch, { a: 'left' }); T(c, en, 130, y + 1, 9, 'rgba(230,226,214,.7)', { a: 'left', w: 'normal', f: 'Helvetica, Arial, sans-serif' });
      T(c, '¥' + p, w - 22, y, 12, ch, { a: 'right' });
      c.fillStyle = 'rgba(250,246,234,.25)'; for (let x = 205; x < w - 50; x += 5) c.fillRect(x, y + 2, 2, 1);
    });
    T(c, '入店料 30分 ¥1,000 (1ドリンク付)', w / 2, h - 18, 11, '#f6a050');
  });
  spec('board', 448, 160, (c, w, h) => {
    grain(c, w, h, '#b88a5a', '#5a3a1e', 20);
    c.fillStyle = '#e8822a'; rr(c, 120, 6, 208, 26, 12); c.fill();
    T(c, '看板猫のごあんない · OUR CATS', w / 2, 20, 13, '#fff');
    CATDEF.forEach((d, i) => {
      const x = 10 + i * 62, y = 38, rot = (i % 2 ? 1 : -1) * 0.04;
      c.save(); c.translate(x + 28, y + 56); c.rotate(rot); c.translate(-28, -56);
      c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(2, 3, 56, 114);
      c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, 56, 114);
      c.fillStyle = ['#f6e2c8', '#e2ecd8', '#dde6f0', '#f0e0e6', '#e6e2f0', '#f2ead0', '#e0eef0'][i]; c.fillRect(4, 4, 48, 52);
      catFace(c, 28, 34, 15, d);
      T(c, d.jp, 28, 68, 12, '#3a2414'); T(c, d.en, 28, 82, 9, '#8a6040', { f: 'Helvetica, Arial, sans-serif' });
      T(c, d.age, 28, 95, 8, '#6a5040'); T(c, '好き: ' + d.like, 28, 106, 7, '#9a7050', { max: 52 });
      c.fillStyle = '#d0402a'; c.beginPath(); c.arc(28, 3, 3, 0, 7); c.fill();
      c.restore();
    });
  });
  spec('logo', 256, 96, (c, w, h) => {
    c.fillStyle = '#f6e8ce'; rr(c, 0, 0, w, h, 14); c.fill(); c.strokeStyle = '#7a3e1c'; c.lineWidth = 3; rr(c, 4, 4, w - 8, h - 8, 11); c.stroke();
    mikanLogo(c, 46, 52, 26);
    T(c, '猫カフェ みかん', 160, 40, 24, '#7a3e1c'); T(c, 'NEKO CAFE MIKAN', 160, 70, 13, '#d0762a', { f: 'Helvetica, Arial, sans-serif' });
  });
  spec('lockers', 160, 152, (c, w, h) => {
    grain(c, w, h, '#c79d6e', '#6a4424', 16);
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
      const x = 6 + k * 50, y = 6 + r * 48;
      c.fillStyle = '#3a2614'; c.fillRect(x, y, 46, 42);
      c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(x, y, 46, 6);
      if ((r * 3 + k) % 4 !== 1) { const col = ['#e8822a', '#4a7a9a', '#d8c8a8', '#8a5a8a'][(r + k) % 4]; for (const s of [0, 1]) { c.fillStyle = col; rr(c, x + 6 + s * 18, y + 24, 16, 13, 5); c.fill(); c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(x + 8 + s * 18, y + 25, 11, 4); } }
      c.fillStyle = '#c8a050'; c.fillRect(x + 17, y + 8, 12, 9); T(c, String(r * 3 + k + 1), x + 23, y + 13, 8, '#3a2614');
    }
  });
  spec('rug', 192, 192, (c, w, h) => {
    const x = w / 2, y = h / 2;
    const ring = (r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
    ring(96, '#c8642a'); ring(88, '#f2e2c4'); ring(84, '#e8a050'); ring(78, '#f6ead2');
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.save(); c.translate(x + Math.cos(a) * 64, y + Math.sin(a) * 64); c.rotate(a + Math.PI / 2); paw(c, 0, 0, 8, '#d88a48'); c.restore(); }
    ring(46, '#e8822a'); ring(40, '#f6c070'); mikanLogo(c, x, y + 6, 22);
    for (let i = 0; i < 900; i++) { c.fillStyle = `rgba(0,0,0,${R() * 0.07})`; c.fillRect(R() * w, R() * h, 1.5, 1.5); }
  });
  spec('mat', 256, 80, (c, w, h) => {
    c.fillStyle = '#7a5a36'; c.fillRect(0, 0, w, h); for (let i = 0; i < 1600; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '40,26,12' : '200,170,120'},${R() * 0.25})`; c.fillRect(R() * w, R() * h, 2, 1); }
    c.strokeStyle = '#f2e2c4'; c.lineWidth = 3; rr(c, 8, 8, w - 16, h - 16, 8); c.stroke();
    T(c, 'ようこそ  WELCOME', w / 2, h / 2, 22, '#f6ead2'); paw(c, 30, h / 2, 10, '#f6ead2'); paw(c, w - 30, h / 2, 10, '#f6ead2');
  });
  spec('poster', 160, 224, (c, w, h) => {
    c.fillStyle = '#e8822a'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff3e0'; c.fillRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#f6d8b0'; c.beginPath(); c.arc(w / 2, 100, 56, 0, 7); c.fill();
    catFace(c, w / 2, 106, 40, CD.mikan);
    T(c, '今月の看板猫', w / 2, 28, 16, '#7a3e1c'); T(c, 'CAT OF THE MONTH', w / 2, 46, 9, '#d0762a', { f: 'Helvetica, Arial, sans-serif' });
    T(c, 'みかん', w / 2, 176, 22, '#7a3e1c'); T(c, '窓辺の見張り番 · window watcher', w / 2, 198, 8, '#9a6a40', { max: w - 20 });
  });
  spec('cork', 224, 160, (c, w, h) => {
    c.fillStyle = '#6a4424'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8955e'; c.fillRect(6, 6, w - 12, h - 12);
    for (let i = 0; i < 1200; i++) { c.fillStyle = `rgba(${R() < 0.5 ? '90,50,20' : '240,200,150'},${R() * 0.3})`; c.fillRect(6 + R() * (w - 12), 6 + R() * (h - 12), 1.5, 1.5); }
    const ids = ['komugi', 'sora', 'omochi', 'azuki', 'sumi', 'kinako'];
    ids.forEach((id, i) => {
      const x = 16 + (i % 3) * 68, y = 14 + (i / 3 | 0) * 72;
      c.save(); c.translate(x + 28, y + 30); c.rotate((R() - 0.5) * 0.25); c.translate(-28, -30);
      c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, 56, 62); c.fillStyle = ['#f2d8c0', '#d8e4f0', '#e8f0d8'][i % 3]; c.fillRect(4, 4, 48, 42);
      catFace(c, 28, 28, 12, CD[id], i === 2);
      c.fillStyle = '#e8b896'; c.beginPath(); c.arc(44, 40, 7, 0, 7); c.fill();
      T(c, ['また来たよ!', 'ソラ寝てた', 'おもち♡', 'あずき最高', 'すみ!', 'きなこ!'][i], 28, 54, 8, '#4a3020');
      c.restore();
      c.fillStyle = ['#d0402a', '#2a6ab0', '#f2c230'][i % 3]; c.beginPath(); c.arc(x + 28, y + 2, 3.5, 0, 7); c.fill();
    });
  });
  spec('coffee', 96, 96, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#8a8e92'); g.addColorStop(0.5, '#e2e4e6'); g.addColorStop(1, '#8a8e92'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1a1c20'; rr(c, 14, 10, 68, 26, 4); c.fill(); c.fillStyle = '#7ad8ff'; T(c, '93°C  ●●○', 48, 23, 10, '#9ae6ff');
    T(c, 'KOHAKU', 48, 48, 11, '#3a2a1c', { f: 'Georgia, serif' });
    c.fillStyle = '#2a2c30'; c.fillRect(20, 60, 56, 10); c.fillStyle = '#c8282a'; c.beginPath(); c.arc(30, 82, 4, 0, 7); c.fill(); c.fillStyle = '#2aa84a'; c.beginPath(); c.arc(44, 82, 4, 0, 7); c.fill();
  });
  spec('jars', 256, 48, (c, w, h) => {
    ['珈琲豆', 'ほうじ茶', '抹茶', 'ざらめ'].forEach((s, i) => { c.fillStyle = ['#f4ead6', '#efe4cc', '#e4efd8', '#f6f0e8'][i]; c.fillRect(i * 64, 0, 64, h); c.strokeStyle = '#6a4424'; c.lineWidth = 2; c.strokeRect(i * 64 + 4, 4, 56, h - 8); T(c, s, i * 64 + 32, h / 2, 12, '#4a2a14', { f: JP_SERIF, max: 54 }); });
  });
  spec('bowls', 256, 32, (c, w, h) => {
    ['みかん', 'こむぎ', 'おもち', 'ソラ'].forEach((s, i) => { c.fillStyle = ['#e8822a', '#7a9a4a', '#6a9ad0', '#9a8ab8'][i]; rr(c, i * 64 + 3, 3, 58, h - 6, 8); c.fill(); T(c, s, i * 64 + 32, h / 2 + 1, 13, '#fff'); });
  });
  spec('clock', 96, 96, (c, w, h) => {
    c.fillStyle = '#fbf6ea'; c.beginPath(); c.arc(48, 48, 46, 0, 7); c.fill(); c.strokeStyle = '#6a4424'; c.lineWidth = 4; c.stroke();
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; T(c, String(i || 12), 48 + Math.sin(a) * 34, 48 - Math.cos(a) * 34, 10, '#4a3020'); }
    c.fillStyle = 'rgba(30,27,29,.18)'; catFace(c, 48, 60, 12, { ...CD.sumi, base: 'rgba(30,27,29,.18)', ear: 'rgba(30,27,29,.18)', muzzle: 'rgba(0,0,0,0)', eye: '#d6c23a' });
    c.strokeStyle = '#2a1e18'; c.lineCap = 'round'; c.lineWidth = 3.5; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 - 16, 48 - 12); c.stroke(); c.lineWidth = 2.2; c.beginPath(); c.moveTo(48, 48); c.lineTo(48 + 22, 48 - 20); c.stroke();
  });
  spec('shoesign', 192, 64, (c, w, h) => {
    c.fillStyle = '#fbf3e2'; rr(c, 0, 0, w, h, 8); c.fill(); c.strokeStyle = '#e8822a'; c.lineWidth = 3; rr(c, 3, 3, w - 6, h - 6, 6); c.stroke();
    T(c, 'くつをぬいでね', w / 2 + 14, 24, 17, '#7a3e1c'); T(c, 'Shoes off, slippers on', w / 2 + 14, 46, 10, '#b06020', { f: 'Helvetica, Arial, sans-serif' });
    c.fillStyle = '#e8822a'; rr(c, 12, 18, 14, 30, 6); c.fill(); rr(c, 28, 18, 14, 30, 6); c.fill();
  });
  spec('card', 64, 96, (c, w, h) => {
    c.fillStyle = '#fff6e6'; c.fillRect(0, 0, w, h); c.fillStyle = '#e8822a'; c.fillRect(0, 0, w, 20); T(c, 'おすすめ', w / 2, 10, 10, '#fff');
    c.fillStyle = '#f6a64a'; rr(c, 20, 28, 24, 34, 4); c.fill(); c.fillStyle = '#fff'; c.fillRect(22, 30, 20, 6); c.fillStyle = '#4a8a3a'; c.fillRect(37, 22, 2, 12);
    T(c, 'みかんソーダ', w / 2, 74, 9, '#7a3e1c', { max: 60 }); T(c, '¥500', w / 2, 88, 11, '#d0602a');
  });
  spec('cake', 128, 64, (c, w, h) => {
    c.fillStyle = '#f6e6c4'; c.fillRect(0, 0, 64, h); c.fillStyle = '#fffaf0'; c.fillRect(0, 20, 64, 8); c.fillRect(0, 42, 64, 8); c.fillStyle = '#e04a5a'; for (let x = 4; x < 64; x += 14) { c.beginPath(); c.arc(x, 24, 3.5, 0, 7); c.fill(); c.beginPath(); c.arc(x + 7, 46, 3.5, 0, 7); c.fill(); }
    c.fillStyle = '#5a3420'; c.fillRect(64, 0, 64, h); c.fillStyle = '#8a5a38'; c.fillRect(64, 16, 64, 10); c.fillRect(64, 38, 64, 10); c.fillStyle = '#3a2014'; c.fillRect(64, 0, 64, 6);
  });
  spec('decal', 192, 192, (c, w, h) => {
    c.fillStyle = '#e8822a'; c.beginPath(); c.arc(96, 96, 95, 0, 7); c.fill(); c.fillStyle = '#fff3e0'; c.beginPath(); c.arc(96, 96, 86, 0, 7); c.fill();
    mikanLogo(c, 96, 74, 26);
    T(c, '猫カフェ みかん', 96, 122, 19, '#7a3e1c'); T(c, 'OPEN 11:00 – 21:00', 96, 144, 12, '#d0762a', { f: 'Helvetica, Arial, sans-serif' }); T(c, '猫スタッフ 7匹 在籍中', 96, 164, 11, '#7a3e1c');
  });
  spec('callig', 112, 160, (c, w, h) => {
    c.fillStyle = '#2a1e16'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2ead6'; c.fillRect(7, 7, w - 14, h - 14);
    T(c, '猫', w / 2, 66, 64, '#1a1410', { f: JP_SERIF }); T(c, 'ねこはいいね', w / 2, 122, 11, '#3a2a1e', { f: JP_SERIF });
    c.fillStyle = '#c8282a'; c.fillRect(w / 2 - 7, 136, 14, 14);
  });
  spec('print', 128, 112, (c, w, h) => {
    c.fillStyle = '#e8d8b8'; c.fillRect(0, 0, w, h); c.fillStyle = '#1e2a44'; c.fillRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#f2d890'; c.beginPath(); c.arc(84, 40, 20, 0, 7); c.fill();
    c.fillStyle = '#0e1220'; c.fillRect(8, 84, w - 16, 20);
    c.beginPath(); c.ellipse(46, 74, 14, 16, 0, 0, 7); c.fill(); c.beginPath(); c.arc(46, 52, 10, 0, 7); c.fill();
    c.beginPath(); c.moveTo(38, 46); c.lineTo(39, 34); c.lineTo(45, 43); c.fill(); c.beginPath(); c.moveTo(54, 46); c.lineTo(53, 34); c.lineTo(47, 43); c.fill();
    c.strokeStyle = '#0e1220'; c.lineWidth = 5; c.beginPath(); c.moveTo(58, 86); c.quadraticCurveTo(76, 84, 70, 66); c.stroke();
  });
}

// ═════════════════════════════════════════ geometry accumulators ═════════════════════════════════════════
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _v = new THREE.Vector3(), _nm = new THREE.Matrix3(), _col = new THREE.Color();
const I4 = new THREE.Matrix4();
const newAcc = () => ({ p: [], n: [], uv: [], c: [], i: [], g: [], t: [], vc: 0 });
/** Matrix: room-local (u, y, v) → mesh frame (x = -u). yaw = mesh yaw (0 = facing +v, the way you walk in). */
function M(u, y, v, yaw = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _p.set(-u, y, v); _e.set(rx, yaw, rz, 'YXZ'); _q.setFromEuler(_e); _s.set(sx, sy, sz); return _m.compose(_p, _q, _s);
}
/** Mesh yaw that turns a model's +Z toward the local direction (du, dv). */
const yawTo = (du, dv) => Math.atan2(-du, dv);
const DIR = { 'v+': 0, 'v-': Math.PI, 'u+': -Math.PI / 2, 'u-': Math.PI / 2 };
function addG(A, g, m, col = '#ffffff', cell = null, grp = 0, flip = false) {
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, ca = g.attributes.color, tt = g.userData.tt;
  _nm.getNormalMatrix(m);
  const base = A.vc; _col.set(col);
  for (let k = 0; k < pos.count; k++) {
    _v.fromBufferAttribute(pos, k).applyMatrix4(m); A.p.push(_v.x, _v.y, _v.z);
    _v.fromBufferAttribute(nor, k).applyMatrix3(_nm).normalize(); if (flip) _v.negate(); A.n.push(_v.x, _v.y, _v.z);
    if (uv && g.userData.uvDone) A.uv.push(uv.getX(k), uv.getY(k));
    else if (uv && cell) A.uv.push(cell.u0 + uv.getX(k) * (cell.u1 - cell.u0), cell.v0 + uv.getY(k) * (cell.v1 - cell.v0));
    else A.uv.push(WU, WV);
    if (ca) A.c.push(ca.getX(k) * _col.r, ca.getY(k) * _col.g, ca.getZ(k) * _col.b); else A.c.push(_col.r, _col.g, _col.b);
    A.g.push(grp); A.t.push(tt ? tt[k] : 0);
  }
  const ix = g.index;
  const n = ix ? ix.count : pos.count;
  for (let k = 0; k < n; k += 3) {
    const a = ix ? ix.getX(k) : k, b = ix ? ix.getX(k + 1) : k + 1, c = ix ? ix.getX(k + 2) : k + 2;
    if (flip) A.i.push(base + a, base + c, base + b); else A.i.push(base + a, base + b, base + c);
  }
  A.vc += pos.count;
  g.dispose();
}
const FACE = ['u-', 'u+', 'top', 'bot', 'v+', 'v-']; // BoxGeometry face order px, nx, py, ny, pz, nz in the mesh frame
function faceMap(g, f) {
  const uv = g.attributes.uv; let ca = null;
  for (let fi = 0; fi < 6; fi++) {
    const sp = f[FACE[fi]] !== undefined ? f[FACE[fi]] : f.all;
    let cl = null, col = null;
    if (Array.isArray(sp)) { cl = sp[0]; col = sp[1]; } else if (sp) cl = sp;
    if (col && !ca) { ca = new THREE.Float32BufferAttribute(new Float32Array(uv.count * 3).fill(1), 3); g.setAttribute('color', ca); }
    for (let k = fi * 4; k < fi * 4 + 4; k++) {
      if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV);
      if (col) { _col.set(col); ca.setXYZ(k, _col.r, _col.g, _col.b); }
    }
  }
  g.userData.uvDone = true;
}
let A_MAIN = null, A_GLOW = null, A_GLASS = null;
/** Axis-aligned box by extents in room-local coordinates. f: faces {all, 'u+', 'u-', 'v+', 'v-', top, bot: cell | [cell, colour]}. */
function bx(A, u0, u1, y0, y1, v0, v1, col, f = null) {
  const g = new THREE.BoxGeometry(Math.abs(u1 - u0), Math.abs(y1 - y0), Math.abs(v1 - v0));
  if (f) faceMap(g, f);
  addG(A, g, M((u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2), col, f ? null : null);
}
/** Box centred (u, v), bottom y0, size w (model x) × h × d (model z), turned by mesh yaw. */
function bxr(A, u, y0, v, w, h, d, yaw, col, f = null, rx = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d); if (f) faceMap(g, f);
  addG(A, g, M(u, y0 + h / 2, v, yaw, rx, rz), col);
}
function cy(A, u, y0, v, rt, rb, h, seg, col, cell = null, o = {}) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!o.open);
  addG(A, g, M(u, y0 + h / 2, v, o.yaw || 0, o.rx || 0, o.rz || 0), col, cell, 0, !!o.flip);
}
function sp(A, u, y, v, r, col, sx = 1, sy = 1, sz = 1, wS = 10, hS = 7, cell = null) {
  const g = new THREE.SphereGeometry(r, wS, hS);
  addG(A, g, M(u, y, v, 0, 0, 0, sx, sy, sz), col, cell);
}
/** Flat panel facing local direction dir ('u+' | 'u-' | 'v+' | 'v-'), centre (u, y, v). */
function pl(A, cell, u, y, v, w, h, dir, col = '#ffffff') {
  addG(A, new THREE.PlaneGeometry(w, h), M(u, y, v, DIR[dir]), col, cell);
}
/** Flat on the floor (text top toward +v unless yaw given). */
function floorQ(A, cell, u, y, v, w, d, col = '#ffffff', yaw = Math.PI) {
  addG(A, new THREE.PlaneGeometry(w, d), M(u, y, v, yaw, -Math.PI / 2), col, cell);
}
function disc(A, cell, u, y, v, r, seg, col = '#ffffff', yaw = Math.PI) {
  addG(A, new THREE.CircleGeometry(r, seg), M(u, y, v, yaw, -Math.PI / 2), col, cell);
}
function torus(A, u, y, v, R0, r, col, cell = null, rs = 6, ts = 16) {
  addG(A, new THREE.TorusGeometry(R0, r, rs, ts), M(u, y, v, 0, -Math.PI / 2), col, cell);
}
function meshOf(A, mat, name) {
  if (!A || !A.vc) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(A.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(A.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(A.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(A.c, 3));
  g.setIndex(A.vc > 65535 ? new THREE.Uint32BufferAttribute(A.i, 1) : new THREE.Uint16BufferAttribute(A.i, 1));
  g.computeBoundingSphere();
  const m = rooms.prep(new THREE.Mesh(g, mat)); m.name = 'catcafe-' + name;
  ROOT.add(m);
  STATS.calls++; STATS.tris += A.i.length / 3;
  return m;
}

// ═════════════════════════════════════════ collision, spots, people ═════════════════════════════════════════
function solid(u0, u1, v0, v1, h) {
  const a = rooms.toWorld(ROOM, u0, v0), b = rooms.toWorld(ROOM, u1, v1);
  const r = { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z) };
  if (ROOM.upper) { ROOM.solids.push(r); COLS.push({ solids: r }); }
  else COLS.push(layout.addBox(r.x0, r.z0, r.x1, r.z1, h, 'furniture'));
}
function round(u, v, r, h) {
  if (ROOM.upper) return solid(u - r, u + r, v - r, v + r, h);
  const p = rooms.toWorld(ROOM, u, v); COLS.push(layout.addCircle(p.x, p.z, r, h, 'furniture'));
}
function worldYaw(du, dv) { const a = rooms.toWorld(ROOM, 0, 0), b = rooms.toWorld(ROOM, du, dv); return Math.atan2(b.x - a.x, b.z - a.z); }
function spot(kind, u, v, du, dv, label, jp, r, data, id) {
  const p = rooms.toWorld(ROOM, u, v);
  const s = layout.addSpot({ id, kind, room: ROOM.id, x: p.x, z: p.z, y: ROOM.y, yaw: worldYaw(du, dv), r, label, jp, data });
  SPOTS.push(s); STATS.spots++; return s;
}
function person(u, v, du, dv, opts, coll = true) {
  const p = rooms.toWorld(ROOM, u, v);
  let h = null;
  try { h = peds.spawnStatic?.(p.x, p.z, worldYaw(du, dv), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { STATICS.push(h); if (coll && opts.pose !== 'counter' && !ROOM.upper) COLS.push(layout.addCircle(p.x, p.z, 0.24, 1.6, 'static-ped')); }
  return h;
}

// ═════════════════════════════════════════ the room ═════════════════════════════════════════
let U0 = 0, U1 = 0, V0 = 0, V1 = 0, H = 3;
function furnish() {
  const A = A_MAIN, GL = A_GLOW;
  const wood = CL.wood, woodD = CL.woodD, boards = CL.boards, fab = CL.fabric, sisal = CL.sisal, carpet = CL.carpet;
  const W = U1 - U0;

  // ── wainscot (boards, 0.9 m) + rail on the side and back walls ──
  const wain = (alongU, fixed, a0, a1, inward) => {
    const n = Math.max(1, Math.round((a1 - a0) / 1.0)), st = (a1 - a0) / n;
    for (let k = 0; k < n; k++) {
      const s0 = a0 + k * st, s1 = s0 + st;
      if (alongU) bx(A, s0, s1, 0, 0.9, fixed, fixed + inward * 0.02, '#ffffff', { all: boards, top: [null, '#8a6040'] });
      else bx(A, fixed, fixed + inward * 0.02, 0, 0.9, s0, s1, '#ffffff', { all: boards, top: [null, '#8a6040'] });
    }
    if (alongU) bx(A, a0, a1, 0.9, 0.95, fixed, fixed + inward * 0.04, '#7a5232', { all: woodD });
    else bx(A, fixed, fixed + inward * 0.04, 0.9, 0.95, a0, a1, '#7a5232', { all: woodD });
  };
  wain(false, U0, V0 + 0.5, V1, 1); wain(false, U1, V0 + 0.55, V1, -1); wain(true, V1, U0, U1, -1);
  // skirting along the front glass ends
  // ── floor: welcome mat, round rug, runner by the counter ──
  floorQ(A, CL.mat, 0, 0.006, V0 + 0.75, 1.3, 0.42);
  disc(A, CL.rug, 0.35, 0.007, 5.5 + (V1 - 8.8) * 0.5, 1.35, 40);
  floorQ(A, fab, U0 + 2.0, 0.005, (2.15 + 4.15) / 2, 0.8, 2.3, '#b65a3a', 0);

  // ── front left: shoe lockers along the left wall, rules board above, sanitiser stand, plant ──
  const lv0 = V0 + 0.45, lv1 = V0 + 1.45, lu1 = U0 + 0.4;
  bx(A, U0, lu1, 0, 0.95, lv0, lv1, '#ffffff', { all: wood, 'u+': CL.lockers });
  bx(A, U0, lu1 + 0.02, 0.95, 0.98, lv0 - 0.02, lv1 + 0.02, '#ffffff', { all: woodD });
  pl(A, CL.rules, U0 + 0.012, 1.58, (lv0 + lv1) / 2, 0.66, 0.88, 'u+');
  if (HI) {
    // acrylic "shoes off" sign + lint-roller basket on the locker top
    bxr(A, U0 + 0.24, 0.98, lv0 + 0.3, 0.02, 0.16, 0.44, DIR['u+'], '#ffffff', { 'v+': CL.shoesign, 'v-': [null, '#e8e2d6'] });
    cy(A, U0 + 0.2, 0.98, lv1 - 0.22, 0.09, 0.08, 0.1, 10, '#b08a58', sisal);
    for (const k of [-0.03, 0.03]) cy(A, U0 + 0.2 + k, 1.04, lv1 - 0.22, 0.022, 0.022, 0.1, 8, '#ffffff', null, { rz: 0.3 + k * 6 });
    // slippers waiting on the floor in front of the lockers
    for (let i = 0; i < 3; i++) for (const s of [0, 1]) bxr(A, U0 + 0.62, 0.0, lv0 + 0.18 + i * 0.32 + s * 0.11, 0.26, 0.04, 0.095, DIR['u+'], ['#e8822a', '#4a7a9a', '#d8c8a8'][i], null);
  }
  cy(A, -1.42, 0, V0 + 0.42, 0.02, 0.02, 1.05, 8, '#c8ccd0'); cy(A, -1.42, 0, V0 + 0.42, 0.14, 0.16, 0.03, 14, '#5a5e64');
  bxr(A, -1.42, 0.95, V0 + 0.42, 0.11, 0.18, 0.09, DIR['v+'], '#f4f4f0', { 'v+': [null, '#f4f4f0'], top: [null, '#2a6ab0'] });
  round(-1.42, V0 + 0.42, 0.15, 1.1);
  // big plant in the front-left corner (seen from the street)
  const pu = U0 + 0.42, pv = V0 + 0.32;
  cy(A, pu, 0, pv, 0.2, 0.15, 0.42, 14, '#e8dcc8');
  cy(A, pu, 0.38, pv, 0.18, 0.18, 0.02, 14, '#4a3624');
  for (let i = 0; i < (HI ? 11 : 6); i++) {
    const a = i * 2.39, r = 0.05 + (i % 4) * 0.06, y = 0.62 + (i % 5) * 0.2;
    sp(A, pu + Math.cos(a) * r, y, pv + Math.sin(a) * r * 0.7 + 0.04, 0.17, ['#3e7a3a', '#4c8a40', '#356a32'][i % 3], 1.2, 0.55, 0.9, 7, 5);
  }
  cy(A, pu, 0.4, pv, 0.015, 0.015, 0.9, 5, '#5a4a2a');
  round(pu, pv, 0.23, 1.2);
  // window decal on the glass, readable from the street
  addG(A, new THREE.CircleGeometry(0.3, 28), M(U0 + 1.15, 1.42, 0.15, Math.PI), '#ffffff', CL.decal);

  // ── counter on the left ──
  const cv0 = 2.15, cv1 = Math.min(4.15, V1 - 4.4), cu0 = U0 + 0.95, cu1 = U0 + 1.55, cvm = (cv0 + cv1) / 2;
  const segN = 2, segL = (cv1 - cv0) / segN;
  for (let k = 0; k < segN; k++) bx(A, cu0, cu1, 0.08, 1.0, cv0 + k * segL, cv0 + (k + 1) * segL, '#ffffff', { all: wood, 'u+': boards, 'v-': boards, 'v+': boards });
  bx(A, cu0 + 0.03, cu1 - 0.03, 0, 0.08, cv0 + 0.03, cv1 - 0.03, '#3a2616');
  bx(A, cu0 - 0.02, cu1 + 0.05, 1.0, 1.045, cv0 - 0.04, cv1 + 0.04, '#ffffff', { all: woodD });
  pl(A, CL.logo, cu1 + 0.004, 0.62, cvm, 0.82, 0.31, 'u+');
  // back counter + shelves + menu chalkboard on the left wall
  const bu1 = U0 + 0.42;
  bx(A, U0, bu1, 0, 0.9, cv0 + 0.1, cv1 - 0.1, '#ffffff', { all: wood, 'u+': boards });
  bx(A, U0, bu1 + 0.02, 0.9, 0.93, cv0 + 0.08, cv1 - 0.08, '#e8e2d4');
  for (const y of [1.18, 1.46]) { bx(A, U0, U0 + 0.24, y, y + 0.03, cv0 + 0.2, cv1 - 0.2, '#ffffff', { all: woodD }); }
  addG(GL, new THREE.PlaneGeometry(1.15, 0.8), M(U0 + 0.012, 2.1, cvm, DIR['u+']), '#ffffff', CL.menu);
  bx(A, U0, U0 + 0.05, 2.52, 2.55, cvm - 0.6, cvm + 0.6, '#2a2a2a');
  for (const k of [-0.35, 0.35]) { cy(A, U0 + 0.12, 2.5, cvm + k, 0.035, 0.03, 0.06, 8, '#2a2a2a', null, { rz: 1.2 }); sp(GL, U0 + 0.16, 2.46, cvm + k, 0.022, '#fff2d8'); }
  if (HI) {
    // cups and jars on the shelves
    for (let i = 0; i < 7; i++) cy(A, U0 + 0.12, 1.21, cv0 + 0.32 + i * (cv1 - cv0 - 0.64) / 6, 0.036, 0.03, 0.08, 10, ['#f4efe6', '#e8822a', '#f4efe6', '#7a9ab8', '#f4efe6', '#d8c0a0', '#f4efe6'][i]);
    for (let i = 0; i < 4; i++) {
      const v = cv0 + 0.35 + i * (cv1 - cv0 - 0.7) / 3;
      cy(A, U0 + 0.12, 1.49, v, 0.055, 0.055, 0.16, 12, '#e8f0f0');
      cy(A, U0 + 0.12, 1.49, v, 0.05, 0.05, 0.11, 12, ['#4a2a14', '#8a5a2a', '#6a9a3a', '#f2e8d8'][i]);
      cy(A, U0 + 0.12, 1.65, v, 0.058, 0.058, 0.025, 12, '#6a4424', woodD);
      pl(A, CL.jars, U0 + 0.176, 1.56, v, 0.08, 0.05, 'u+');
      A.uv.length; // keep lint quiet
    }
    // jar label cells: remap the last four planes to quarter cells
    // (simple approach: draw the full strip small — readable as labels from the counter)
    // kettle + milk pitcher + grinder on the back counter
    cy(A, U0 + 0.2, 0.93, cv0 + 0.4, 0.08, 0.1, 0.16, 12, '#c8ccd0'); cy(A, U0 + 0.2, 1.09, cv0 + 0.4, 0.02, 0.06, 0.05, 10, '#2a2a2a');
    cy(A, U0 + 0.2, 0.93, cv1 - 0.45, 0.06, 0.07, 0.24, 10, '#f4efe6');
  }
  // counter top: espresso machine, grinder, register, cake dome, beckoning cat, menu stand
  const ty = 1.045;
  bxr(A, cu0 + 0.3, ty, cv0 + 0.3, 0.42, 0.36, 0.34, DIR['u+'], '#ffffff', { all: [null, '#c8ccd0'], 'v+': CL.coffee, top: [null, '#3a3c40'] });
  if (HI) {
    for (const k of [-0.09, 0.09]) { cy(A, cu0 + 0.43, ty + 0.12, cv0 + 0.3 + k, 0.025, 0.02, 0.06, 8, '#2a2a2a'); cy(A, cu0 + 0.47, ty, cv0 + 0.3 + k, 0.035, 0.03, 0.07, 10, '#f4efe6'); }
    for (let i = 0; i < 4; i++) cy(A, cu0 + 0.18, ty + 0.36 + i * 0.045, cv0 + 0.24, 0.04, 0.035, 0.045, 10, '#f4efe6');
    cy(A, cu0 + 0.25, ty, cv0 + 0.72, 0.06, 0.07, 0.2, 10, '#2a2a2c'); cy(A, cu0 + 0.25, ty + 0.2, cv0 + 0.72, 0.07, 0.04, 0.1, 10, '#c8ccd0');
  }
  // register tablet on a stand
  bxr(A, cu0 + 0.3, ty, cvm + 0.05, 0.08, 0.12, 0.05, DIR['u+'], '#c8ccd0');
  bxr(A, cu0 + 0.3, ty + 0.12, cvm + 0.05, 0.24, 0.17, 0.015, DIR['u-'], '#1a1a1e', { 'v+': [null, '#3a8ac8'] }, -0.35);
  // cake dome on a stand (glass mesh) with three cakes
  const dU = cu0 + 0.3, dV = cv1 - 0.42;
  cy(A, dU, ty, dV, 0.03, 0.05, 0.12, 10, '#f4efe6'); cy(A, dU, ty + 0.12, dV, 0.2, 0.2, 0.015, 24, '#f4efe6');
  addG(A_GLASS, new THREE.SphereGeometry(0.19, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M(dU, ty + 0.135, dV, 0, 0, 0, 1, 1.15, 1), '#ffffff');
  sp(A, dU, ty + 0.36, dV, 0.022, '#d8c8a0');
  const cake = (u, v, a, which) => { const g = new THREE.CylinderGeometry(0.075, 0.075, 0.08, 10, 1, false, 0, Math.PI / 3); addG(A, g, M(u, ty + 0.175, v, a), '#ffffff', which ? { u0: CL.cake.u0 + (CL.cake.u1 - CL.cake.u0) / 2, u1: CL.cake.u1, v0: CL.cake.v0, v1: CL.cake.v1 } : { u0: CL.cake.u0, u1: CL.cake.u0 + (CL.cake.u1 - CL.cake.u0) / 2, v0: CL.cake.v0, v1: CL.cake.v1 }); if (!which) sp(A, u + 0.03 * Math.sin(a + 0.5), ty + 0.225, v + 0.03 * Math.cos(a + 0.5), 0.016, '#d8343e'); };
  cake(dU - 0.06, dV - 0.05, 0.3, 0); cake(dU + 0.06, dV - 0.02, 2.4, 1); cake(dU, dV + 0.08, 4.4, 0);
  // beckoning cat figurine (original: round, orange bib) at the front end of the counter
  const mU = cu0 + 0.45, mV = cv0 + 0.08;
  sp(A, mU, ty + 0.07, mV, 0.065, '#f8f4ec', 1, 1.1, 0.9); sp(A, mU, ty + 0.17, mV, 0.055, '#f8f4ec');
  for (const s of [-1, 1]) cy(A, mU + s * 0.032, ty + 0.205, mV, 0.0, 0.02, 0.04, 4, '#f8f4ec');
  sp(A, mU + 0.055, ty + 0.17, mV + 0.01, 0.022, '#f8f4ec'); cy(A, mU, ty + 0.11, mV, 0.045, 0.05, 0.015, 12, '#d8282a'); sp(A, mU, ty + 0.1, mV + 0.05, 0.014, '#f2c230');
  // menu stand at the customer edge
  bxr(A, cu1 - 0.04, ty, cvm - 0.35, 0.09, 0.13, 0.01, DIR['u+'], '#ffffff', { 'v+': CL.card, 'v-': [null, '#fff6e6'] }, -0.12);
  // bar stools + the order spot between them
  const su = cu1 + 0.32;
  for (const v of [cv0 + 0.25, cv1 - 0.25]) {
    cy(A, su, 0.66, v, 0.17, 0.16, 0.06, 16, '#ffffff', CL.fabric); A.c.length;
    cy(A, su, 0.0, v, 0.025, 0.025, 0.66, 8, '#3a2a1c'); torus(A, su, 0.28, v, 0.12, 0.012, '#3a2a1c'); cy(A, su, 0, v, 0.17, 0.19, 0.02, 14, '#3a2a1c');
    round(su, v, 0.18, 0.7);
  }
  // stool seats are fabric tinted orange: recolour by a thin cushion on top
  for (const v of [cv0 + 0.25, cv1 - 0.25]) cy(A, su, 0.72, v, 0.16, 0.17, 0.03, 16, '#d8742e', fab);
  solid(cu0 - 0.02, cu1 + 0.05, cv0 - 0.04, cv1 + 0.04, 1.05);
  solid(U0, bu1 + 0.02, cv0 + 0.08, cv1 - 0.08, 0.93);
  solid(U0, lu1 + 0.02, lv0 - 0.02, lv1 + 0.02, 0.98);
  spot('cafe-seat', cu1 + 0.62, cvm, -1, 0, 'Order', '注文', 0.9, { menu: 'catcafe' }, 'cafe-seat-' + ROOM.id);
  person(U0 + 0.68, cvm, 1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 311 }, glance: true }, false);
  person(su, cv1 - 0.25, -1, 0, { pose: 'sit', seatH: 0.75, look: { outfit: 'casualW', seed: 4121 } }, false);

  // ── left wall, back half: bowls, water fountain, walkways, cat condo, art ──
  const fv0 = cv1 + 0.4;
  bx(A, U0 + 0.03, U0 + 0.38, 0, 0.03, fv0, fv0 + 1.0, '#ffffff', { all: woodD });
  addG(A, new THREE.PlaneGeometry(0.98, 0.12), M(U0 + 0.385, 0.04, fv0 + 0.5, DIR['u+']), '#ffffff', CL.bowls);
  for (let i = 0; i < 4; i++) {
    const v = fv0 + 0.125 + i * 0.25;
    cy(A, U0 + 0.2, 0.03, v, 0.085, 0.06, 0.05, 14, ['#e8822a', '#7a9a4a', '#6a9ad0', '#9a8ab8'][i]);
    if (HI) cy(A, U0 + 0.2, 0.06, v, 0.07, 0.07, 0.022, 12, i === 3 ? '#9ac8e0' : '#8a5a2a');
  }
  const wv = fv0 + 1.25;
  cy(A, U0 + 0.22, 0, wv, 0.13, 0.15, 0.16, 16, '#f4f4f0'); cy(A, U0 + 0.22, 0.16, wv, 0.1, 0.13, 0.04, 16, '#9ad0e8'); cy(A, U0 + 0.22, 0.2, wv, 0.012, 0.02, 0.05, 8, '#c8ccd0');
  round(U0 + 0.22, wv, 0.16, 0.45);
  const plank = (v0, v1, y) => { bx(A, U0, U0 + 0.3, y, y + 0.035, v0, v1, '#ffffff', { all: wood, top: carpet ? [carpet, '#b8a890'] : wood }); for (const v of [v0 + 0.12, v1 - 0.12]) bx(A, U0, U0 + 0.025, y - 0.16, y, v - 0.015, v + 0.015, '#3a2a1c'); };
  const pv0 = fv0 - 0.15;
  plank(pv0, pv0 + 0.8, 1.2); plank(pv0 + 0.95, pv0 + 1.95, 1.6); plank(pv0 + 2.1, Math.min(pv0 + 2.9, V1 - 0.35), 2.0);
  // cat condo on the wall (box with a round door)
  const kv = pv0 + 2.45;
  if (kv + 0.3 < V1 - 0.9) {
    bx(A, U0, U0 + 0.34, 1.08, 1.44, kv - 0.28, kv + 0.28, '#ffffff', { all: wood });
    addG(A, new THREE.CircleGeometry(0.11, 18), M(U0 + 0.342, 1.24, kv, DIR['u+']), '#1a120c');
  }
  pl(A, CL.callig, U0 + 0.012, 1.95, pv0 + 0.45, 0.32, 0.46, 'u+');

  // ── back wall: low sofa, table, cushions, cats board, long walkway shelf, garland ──
  const sU0 = U0 + 0.25, sU1 = Math.min(U0 + 2.85, -0.3), sV0 = V1 - 0.85, sMid = (sU0 + sU1) / 2;
  const sofa = '#3f6f6a';
  bx(A, sU0, sU1, 0.08, 0.3, sV0, V1 - 0.02, sofa, { all: fab });
  for (const [a, b] of [[sU0 + 0.18, sMid], [sMid, sU1 - 0.18]]) bx(A, a + 0.01, b - 0.01, 0.3, 0.42, sV0 + 0.02, V1 - 0.28, sofa, { all: fab });
  bx(A, sU0, sU1, 0.3, 0.76, V1 - 0.28, V1 - 0.02, sofa, { all: fab });
  for (const u of [sU0, sU1 - 0.18]) bx(A, u, u + 0.18, 0.3, 0.55, sV0, V1 - 0.28, sofa, { all: fab });
  for (const u of [sU0 + 0.08, sU1 - 0.08]) for (const v of [sV0 + 0.08, V1 - 0.1]) cy(A, u, 0, v, 0.025, 0.02, 0.08, 6, '#2a1a10');
  // throw cushions
  bxr(A, sU0 + 0.42, 0.42, V1 - 0.36, 0.38, 0.34, 0.12, 0.25, '#e8822a', { all: fab }, -0.25);
  bxr(A, sMid + 0.05, 0.42, V1 - 0.36, 0.36, 0.32, 0.12, -0.1, '#efe4cc', { all: fab }, -0.25);
  solid(sU0, sU1, sV0, V1, 0.76);
  // cats board + walkway shelf above it
  pl(A, CL.board, sMid, 1.5, V1 - 0.012, 2.1, 0.75, 'v-');
  const shU0 = U0 + 0.03, shU1 = U1 - 0.95, shY = 2.15;
  bx(A, shU0, shU1, shY - 0.04, shY, V1 - 0.3, V1, '#ffffff', { all: wood, top: [carpet, '#c0b098'] });
  for (let u = shU0 + 0.3; u < shU1; u += 0.9) bx(A, u - 0.015, u + 0.015, shY - 0.22, shY - 0.04, V1 - 0.22, V1, '#3a2a1c');
  // garland of warm bulbs
  if (HI) {
    const n = 16, gu0 = U0 + 0.2, gu1 = U1 - 1.0;
    let pu = 0, pyy = 0;
    for (let i = 0; i <= n; i++) {
      const u = gu0 + (gu1 - gu0) * i / n, y = 2.78 - 0.1 * Math.sin((i % 4) / 4 * Math.PI);
      sp(GL, u, y - 0.03, V1 - 0.05, 0.022, ['#ffd27a', '#ff9a5a', '#fff0c8', '#ffb0a0'][i % 4], 1, 1.3, 1, 6, 4);
      if (i) { const du = u - pu, dy = y - pyy, L = Math.hypot(du, dy); bxr(A, (u + pu) / 2, (y + pyy) / 2 - 0.004, V1 - 0.05, L, 0.008, 0.008, 0, '#2a2a2a', null, 0, Math.atan2(dy, -du)); }
      pu = u; pyy = y;
    }
  }
  // low table + cups + floor cushions
  const tU0 = sU0 + 0.3, tU1 = Math.min(tU0 + 1.0, sU1 - 0.25), tV0 = sV0 - 1.05, tV1 = sV0 - 0.45, tUm = (tU0 + tU1) / 2;
  bx(A, tU0, tU1, 0.32, 0.36, tV0, tV1, '#ffffff', { all: wood });
  for (const u of [tU0 + 0.06, tU1 - 0.06]) for (const v of [tV0 + 0.06, tV1 - 0.06]) bx(A, u - 0.025, u + 0.025, 0, 0.32, v - 0.025, v + 0.025, '#5a3a22');
  solid(tU0, tU1, tV0, tV1, 0.45);
  if (HI) {
    cy(A, tUm - 0.2, 0.36, tV0 + 0.25, 0.04, 0.034, 0.08, 10, '#f4efe6'); cy(A, tUm - 0.2, 0.43, tV0 + 0.25, 0.034, 0.034, 0.004, 10, '#6a3a1c');
    cy(A, tUm + 0.18, 0.36, tV1 - 0.2, 0.035, 0.03, 0.12, 10, '#f6a64a'); cy(A, tUm + 0.18, 0.47, tV1 - 0.2, 0.004, 0.004, 0.08, 4, '#ffffff', null, { rz: 0.2 });
    bxr(A, tUm + 0.05, 0.36, tV0 + 0.18, 0.08, 0.12, 0.01, DIR['v-'], '#ffffff', { 'v+': CL.card, 'v-': [null, '#fff6e6'] }, -0.12);
    // a cat teaser wand lying on the table
    cy(A, tUm - 0.05, 0.37, tV1 - 0.15, 0.005, 0.005, 0.5, 5, '#c8a060', null, { rz: Math.PI / 2, yaw: 0.4 });
    sp(A, tUm + 0.18, 0.375, tV1 - 0.06, 0.03, '#e84a8a', 1.6, 0.5, 0.8, 6, 4);
  }
  const zab = (u, v, col, a) => { bxr(A, u, 0, v, 0.55, 0.08, 0.55, a, col, { all: fab, top: [fab, col] }); sp(A, u, 0.08, v, 0.02, '#3a2a1c'); };
  zab(tUm, tV0 - 0.45, '#c8642a', 0.1);
  zab(0.35 + 0.55, 4.6, '#7a8ab0', -0.3);
  zab(0.35 - 0.6, 6.4, '#d8b860', 0.5);
  person(sU0 + 0.42, V1 - 0.5, 0, -1, { pose: 'sit', seatH: 0.42, look: { outfit: 'student', seed: 902 }, glance: true }, false);

  // ── right back corner: cat tree to the ceiling ──
  const cu = U1 - 0.42, cvv = V1 - 0.42;
  bx(A, U1 - 0.8, U1 - 0.03, 0, 0.07, V1 - 0.8, V1 - 0.03, '#ffffff', { all: [carpet, '#cbb89a'] });
  bx(A, U1 - 0.75, U1 - 0.08, 0.07, 0.5, V1 - 0.75, V1 - 0.1, '#ffffff', { all: [carpet, '#d8c8aa'] });
  addG(A, new THREE.CircleGeometry(0.12, 18), M(U1 - 0.42, 0.28, V1 - 0.749, DIR['v-']), '#1e140c');
  const posts = [[U1 - 0.62, V1 - 0.6], [U1 - 0.2, V1 - 0.22], [U1 - 0.62, V1 - 0.22]];
  for (const [u, v] of posts) cy(A, u, 0.5, v, 0.055, 0.055, H - 0.5, 10, '#ffffff', sisal);
  const plat = (u, v, y, w, d, col = '#d0bea0') => bx(A, u - w / 2, u + w / 2, y - 0.045, y, v - d / 2, v + d / 2, '#ffffff', { all: [carpet, col] });
  plat(U1 - 0.44, V1 - 0.48, 1.05, 0.62, 0.62);
  disc(A, carpet, U1 - 0.3, 1.6, V1 - 0.3, 0.27, 18, '#c8b494'); cy(A, U1 - 0.3, 1.55, V1 - 0.3, 0.27, 0.27, 0.05, 18, '#c8b494', carpet);
  plat(cu, cvv, 2.6, 0.62, 0.62, '#d8c8aa'); torus(A, cu, 2.63, cvv, 0.24, 0.05, '#c8b494', carpet, 6, 18);
  // hammock between posts
  addG(A, new THREE.SphereGeometry(0.22, 14, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M(U1 - 0.48, 2.1, V1 - 0.32, 0, 0, 0, 1, 0.35, 0.8), '#e8822a', fab);
  addG(A, new THREE.SphereGeometry(0.22, 14, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M(U1 - 0.48, 2.1, V1 - 0.32, 0, 0, 0, 0.98, 0.33, 0.78), '#e8822a', fab, 0, true);
  if (HI) { cy(A, U1 - 0.2, 0.62, V1 - 0.78, 0.003, 0.003, 0.43, 4, '#f4efe6'); sp(A, U1 - 0.2, 0.6, V1 - 0.78, 0.04, '#e84a8a'); }
  solid(U1 - 0.8, U1, V1 - 0.8, V1, H);

  // ── right wall: window perch at the front glass, steps, scratching post, cat bed, toys, tunnel, art ──
  const wu0 = 1.25, wv1 = V0 + 0.52;
  bx(A, wu0, U1, 0, 0.5, V0, wv1, '#ffffff', { all: wood, 'v+': boards });
  for (let k = 0; k < 2; k++) { const u = wu0 + 0.3 + k * 0.9; bx(A, u, u + 0.6, 0.08, 0.38, wv1, wv1 + 0.005, '#2a1a10'); if (HI) bx(A, u + 0.05, u + 0.55, 0.08, 0.22, wv1 - 0.3, wv1 + 0.004, ['#e8d8b8', '#c87a4a'][k], { all: fab }); }
  bx(A, wu0 + 0.03, U1 - 0.03, 0.5, 0.56, V0 + 0.03, wv1 - 0.03, '#f0dcb8', { all: fab });
  for (let k = 0; k < 6; k++) { const u = wu0 + 0.1 + k * (U1 - wu0 - 0.2) / 6; bx(A, u, u + 0.12, 0.5, 0.562, V0 + 0.04, wv1 - 0.04, '#e8822a', { all: fab }); }
  solid(wu0, U1, V0, wv1, 0.56);
  if (HI) {
    // cat-grass planter and a little round bed on the perch
    bx(A, wu0 + 0.12, wu0 + 0.42, 0.56, 0.64, V0 + 0.12, V0 + 0.32, '#f4efe6');
    for (let i = 0; i < 9; i++) cy(A, wu0 + 0.16 + (i % 3) * 0.1, 0.64, V0 + 0.16 + (i / 3 | 0) * 0.07, 0.0, 0.012, 0.14 + (i % 2) * 0.05, 3, '#6ab83a', null, { rz: (i % 3 - 1) * 0.25 });
  }
  torus(A, U1 - 0.35, 0.6, V0 + 0.26, 0.17, 0.05, '#9a8ab8', fab, 6, 16); disc(A, fab, U1 - 0.35, 0.57, V0 + 0.26, 0.17, 16, '#b8aad0');
  // wall steps up to the tree
  const stepV0 = 2.4, stepV1 = V1 - 1.3, nSt = 7;
  for (let k = 0; k < nSt; k++) {
    const v = stepV0 + (stepV1 - stepV0) * k / (nSt - 1), y = 0.85 + k * 0.2;
    bx(A, U1 - 0.27, U1, y - 0.035, y, v - 0.18, v + 0.18, '#ffffff', { all: wood, top: [carpet, '#c0b098'] });
    bx(A, U1 - 0.025, U1, y - 0.15, y - 0.035, v - 0.012, v + 0.012, '#3a2a1c');
  }
  // scratching post
  const spU = U1 - 0.33, spV = 3.0;
  bx(A, spU - 0.18, spU + 0.18, 0, 0.04, spV - 0.18, spV + 0.18, '#ffffff', { all: [carpet, '#cbb89a'] });
  cy(A, spU, 0.04, spV, 0.065, 0.065, 0.72, 12, '#ffffff', sisal);
  cy(A, spU, 0.76, spV, 0.15, 0.15, 0.04, 14, '#ffffff', carpet);
  if (HI) { cy(A, spU + 0.1, 0.56, spV, 0.003, 0.003, 0.2, 4, '#f4efe6'); sp(A, spU + 0.1, 0.55, spV, 0.035, '#f2c230'); }
  round(spU, spV, 0.2, 0.8);
  // grey cat's round bed on the floor
  const bU = U1 - 0.62, bV = 5.0;
  disc(A, fab, bU, 0.07, bV, 0.3, 20, '#d8c8e0'); cy(A, bU, 0, bV, 0.3, 0.31, 0.07, 20, '#8a7aa8', fab);
  torus(A, bU, 0.1, bV, 0.28, 0.075, '#8a7aa8', fab, 7, 20);
  round(bU, bV, 0.34, 0.45);
  // toy basket
  const kU = U1 - 0.3, kV = 4.05;
  cy(A, kU, 0, kV, 0.19, 0.16, 0.26, 14, '#b08a58', sisal, { open: true }); cy(A, kU, 0, kV, 0.18, 0.15, 0.26, 14, '#8a6a40', sisal, { open: true, flip: true });
  disc(A, null, kU, 0.02, kV, 0.16, 12, '#6a4a2a');
  if (HI) {
    for (let i = 0; i < 4; i++) { const a = i * 1.7; cy(A, kU + Math.cos(a) * 0.06, 0.18, kV + Math.sin(a) * 0.06, 0.005, 0.005, 0.55, 4, '#c8a060', null, { rz: Math.cos(a) * 0.35, rx: Math.sin(a) * 0.35 }); sp(A, kU + Math.cos(a) * 0.15, 0.72, kV + Math.sin(a) * 0.15, 0.045, ['#e84a8a', '#4ab8e8', '#f2c230', '#8ae84a'][i], 0.6, 1.6, 0.6, 6, 4); }
    for (let i = 0; i < 3; i++) sp(A, kU - 0.05 + i * 0.05, 0.25, kV + (i - 1) * 0.06, 0.04, ['#e8822a', '#4ab8e8', '#e84a4a'][i]);
  }
  round(kU, kV, 0.2, 0.45);
  // crinkle tunnel on the floor
  const tnU = U1 - 0.45, tnV0 = 5.95, tnV1 = Math.min(6.85, V1 - 1.4);
  if (tnV1 - tnV0 > 0.5) {
    const L = tnV1 - tnV0;
    cy(A, tnU, 0.18, (tnV0 + tnV1) / 2 - L / 2, 0.18, 0.18, L, 14, '#4a8ab8', fab, { open: true, rx: Math.PI / 2 });
    cy(A, tnU, 0.18, (tnV0 + tnV1) / 2 - L / 2, 0.175, 0.175, L, 14, '#2a5a88', fab, { open: true, rx: Math.PI / 2, flip: true });
    for (let k = 0; k <= 3; k++) torus(A, tnU, 0.18, tnV0 + L * k / 3, 0.18, 0.01, '#2a4a6a', null, 4, 14), A_MAIN.p.length;
    solid(tnU - 0.2, tnU + 0.2, tnV0, tnV1, 0.42);
  }
  // right wall art: cork board, poster, clock, print
  pl(A, CL.cork, U1 - 0.012, 1.55, 1.55, 0.92, 0.66, 'u-');
  pl(A, CL.poster, U1 - 0.012, 2.1, 4.6, 0.46, 0.64, 'u-');
  addG(A, new THREE.CircleGeometry(0.19, 24), M(U1 - 0.03, 2.6, 6.3, DIR['u-']), '#ffffff', CL.clock); cy(A, U1 - 0.02, 2.6, 6.3, 0.2, 0.2, 0.04, 24, '#6a4424', null, { rz: Math.PI / 2, yaw: 0 }); A.p.length;
  pl(A, CL.print, U1 - 0.012, 1.35, V1 - 1.55, 0.44, 0.38, 'u-');
  // a customer on a pouf, watching the strolling cat
  const poU = Math.min(1.55, U1 - 1.5), poV = V1 - 1.25;
  cy(A, poU, 0, poV, 0.25, 0.26, 0.4, 16, '#c8a060', fab); torus(A, poU, 0.4, poV, 0.22, 0.04, '#b08a48', fab);
  round(poU, poV, 0.27, 0.45);
  person(poU, poV, -0.8, -0.6, { pose: 'sit', seatH: 0.42, look: { outfit: 'casual', seed: 5530 } }, false);

  // ── ceiling: spiral duct, paper lanterns, track lights ──
  const dU2 = 1.1, dY = H - 0.27;
  cy(A, dU2, dY, (V0 + V1) / 2 - (V1 - V0 - 0.6) / 2, 0.15, 0.15, V1 - V0 - 0.6, 14, '#ffffff', CL.duct, { rx: Math.PI / 2 });
  for (let v = V0 + 0.8; v < V1 - 0.3; v += 1.6) { cy(A, dU2, dY + 0.13, v, 0.006, 0.006, 0.16, 4, '#5a5e64'); torus(A, dU2, dY, v, 0.155, 0.012, '#7a7e84'); }
  for (const v of [V0 + 2.6, V0 + 6.0]) cy(A, dU2, dY - 0.2, v, 0.12, 0.06, 0.08, 14, '#c8ccd0');
  const lantern = (u, v, y, r) => {
    cy(A, u, y + r, v, 0.004, 0.004, H - y - r, 4, '#2a2a2a');
    sp(GL, u, y, v, r, '#ffe6bc', 1, 1.12, 1, 14, 9);
    for (const k of [-0.5, 0, 0.5]) torus(A, u, y + k * r * 1.1, v, r * Math.sqrt(1 - k * k * 0.9) + 0.003, 0.004, '#8a6a4a', null, 3, 18);
    cy(A, u, y + r * 1.05, v, r * 0.35, r * 0.35, 0.03, 10, '#2a2a2a');
  };
  lantern(cu1 - 0.3, cv0 + 0.5, 2.3, 0.13); lantern(cu1 - 0.3, cv1 - 0.5, 2.3, 0.13);
  lantern(tUm, (tV0 + tV1) / 2, 2.15, 0.2);
  lantern(0.35, 5.5 + (V1 - 8.8) * 0.5, 2.35, 0.28);
  const trU = -0.6;
  bx(A, trU - 0.02, trU + 0.02, H - 0.04, H, V0 + 1.0, V1 - 1.0, '#2a2a2a');
  for (let k = 0; k < 4; k++) {
    const v = V0 + 1.5 + k * (V1 - V0 - 3.0) / 3, a = k % 2 ? 0.5 : -0.5;
    cy(A, trU, H - 0.12, v, 0.04, 0.045, 0.1, 10, '#2a2a2a', null, { rx: a });
    sp(GL, trU, H - 0.15, v + Math.sin(a) * 0.06, 0.03, '#fff0d0', 1, 0.5, 1, 8, 4);
  }
  return { cu0, cu1, cv0, cv1, cvm, sU0, sU1, sV0, tU0, tU1, tV0, tV1, bU, bV, wu0, shU0, shU1, shY, W };
}

// ═════════════════════════════════════════ cats ═════════════════════════════════════════
// Cat-local frame: +Z forward (nose), Y up, origin on the surface under the body. Vertex groups: 0 body, 1 head,
// 2 tail (t = 0 base … 1 tip), 3..6 legs (front-left, front-right, back-left, back-right).
const CATS = [];
let CAT_MESH = null, CAT_POS = null, CAT_NOR = null, catT = 0;
function catSphere(A, cx, cy2, cz, rx, ry, rz, cell, col, grp, rotX = 0, ws = 12, hs = 8) {
  const g = new THREE.SphereGeometry(1, ws, hs); if (rotX) g.rotateX(rotX); g.scale(rx, ry, rz); g.translate(cx, cy2, cz);
  addG(A, g, I4, col, cell, grp);
}
function catHead(A, d, hm) {
  const face = CL['face_' + d.id];
  const add = (g, col, cell) => addG(A, g, _hm.copy(hm), col, cell, 1);
  const s = new THREE.SphereGeometry(1, 14, 10); s.scale(0.088, 0.077, 0.082); add(s, '#ffffff', face);
  const mz = new THREE.SphereGeometry(1, 9, 6); mz.scale(0.04, 0.028, 0.03); mz.translate(0, -0.024, 0.064); add(mz, d.muzzle, null);
  const ns = new THREE.SphereGeometry(0.0095, 6, 4); ns.translate(0, -0.008, 0.091); add(ns, d.nose || '#d87a84', null);
  for (const sx of [-1, 1]) {
    const e = new THREE.ConeGeometry(0.034, 0.058, 4, 1); e.rotateY(Math.PI / 4); e.rotateZ(-sx * 0.32); e.translate(sx * 0.05, 0.075, -0.008); add(e, d.ear, null);
    const ei = new THREE.ConeGeometry(0.022, 0.04, 4, 1); ei.rotateY(Math.PI / 4); ei.scale(1, 1, 0.5); ei.rotateZ(-sx * 0.32); ei.translate(sx * 0.048, 0.071, 0.008); add(ei, d.earIn || '#e8a0a4', null);
  }
}
const _hm = new THREE.Matrix4();
function catLeg(A, d, grp, px, py, pz, len, r = 0.022) {
  const g = new THREE.CylinderGeometry(r, r * 0.86, len, 6, 1, true); g.translate(px, py - len / 2, pz); addG(A, g, I4, d.leg, null, grp);
  const p = new THREE.SphereGeometry(r * 1.15, 7, 5); p.scale(1, 0.7, 1.3); p.translate(px, py - len + r * 0.4, pz + 0.006); addG(A, p, I4, d.calico || d.id === 'komugi' ? '#f4efe6' : d.leg, null, grp);
}
function catTail(A, d, pts, r = 0.021) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  const segs = 12, g = new THREE.TubeGeometry(curve, segs, r, 5, false);
  const pos = g.attributes.position, uv = g.attributes.uv, n = pos.count, tt = new Float32Array(n), col = new Float32Array(n * 3);
  const c0 = new THREE.Color(d.tail[0]), c1 = new THREE.Color(d.tail[1]), cc = new THREE.Color(), P = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const t = uv.getX(k); tt[k] = t;
    curve.getPointAt(Math.min(1, t), P);
    const sc = 1 - 0.4 * t;
    pos.setXYZ(k, P.x + (pos.getX(k) - P.x) * sc, P.y + (pos.getY(k) - P.y) * sc, P.z + (pos.getZ(k) - P.z) * sc);
    const band = d.calico ? (t > 0.5 ? 1 : 0) : d.stripe ? (Math.floor(t * 7) % 2) : d.point ? Math.min(1, t * 1.6) : 0;
    cc.copy(c0).lerp(c1, band); col[k * 3] = cc.r; col[k * 3 + 1] = cc.g; col[k * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.userData.tt = tt;
  addG(A, g, I4, '#ffffff', null, 2);
  const end = curve.getPointAt(1), tip = new THREE.SphereGeometry(r * 0.62, 6, 4); tip.translate(end.x, end.y, end.z);
  tip.userData.tt = new Float32Array(tip.attributes.position.count).fill(1);
  addG(A, tip, I4, d.tail[1], null, 2);
}
/** Build one cat's geometry for its pose; returns {A, head pivot, leg pivots, body centre y}. */
function buildCat(d, sc) {
  const A = newAcc(), coat = CL['coat_' + d.id], hm = new THREE.Matrix4();
  const hq = new THREE.Quaternion(), he = new THREE.Euler(), hp = new THREE.Vector3(), hs = new THREE.Vector3(1, 1, 1);
  let pivot = [0, 0.26, 0.16], legs = [], by = 0.2;
  if (d.pose === 'walk') {
    catSphere(A, 0, 0.2, -0.01, 0.092, 0.098, 0.2, coat, '#ffffff', 0, Math.PI / 2);
    catSphere(A, 0, 0.215, 0.11, 0.088, 0.094, 0.1, coat, '#ffffff', 0, Math.PI / 2, 10, 7);
    hm.compose(hp.set(0, 0.315, 0.225), hq.setFromEuler(he.set(0.1, 0, 0)), hs); catHead(A, d, hm);
    pivot = [0, 0.27, 0.15];
    legs = [[0.048, 0.17, 0.12], [-0.048, 0.17, 0.12], [0.052, 0.17, -0.12], [-0.052, 0.17, -0.12]];
    legs.forEach((p, k) => catLeg(A, d, 3 + k, p[0], p[1], p[2], 0.17));
    catTail(A, d, [[0, 0.24, -0.19], [0, 0.31, -0.27], [0, 0.43, -0.31], [0, 0.53, -0.29], [0.01, 0.57, -0.23]]);
  } else if (d.pose === 'sit' || d.pose === 'wash') {
    catSphere(A, 0, 0.165, -0.02, 0.094, 0.15, 0.11, coat, '#ffffff', 0);
    for (const sx of [-1, 1]) catSphere(A, sx * 0.064, 0.075, -0.05, 0.058, 0.07, 0.092, coat, '#ffffff', 0, 0, 9, 6);
    hm.compose(hp.set(0, 0.36, 0.05), hq.setFromEuler(he.set(0, 0, 0)), hs); catHead(A, d, hm);
    pivot = [0, 0.3, 0.02]; by = 0;
    legs = [[0.036, 0.21, 0.065], [-0.036, 0.21, 0.065]];
    legs.forEach((p, k) => catLeg(A, d, 3 + k, p[0], p[1], p[2], 0.205, 0.02));
    for (const sx of [-1, 1]) catSphere(A, sx * 0.062, 0.016, 0.035, 0.026, 0.017, 0.036, null, d.leg, 0, 0, 7, 5);
    catTail(A, d, [[0, 0.035, -0.13], [0.085, 0.022, -0.11], [0.125, 0.02, -0.02], [0.105, 0.02, 0.085], [0.045, 0.02, 0.125]], 0.02);
  } else if (d.pose === 'curl') {
    catSphere(A, 0, 0.075, 0, 0.16, 0.085, 0.14, coat, '#ffffff', 0, 0, 14, 8);
    hm.compose(hp.set(0.07, 0.105, 0.115), hq.setFromEuler(he.set(0.32, -0.75, 0.25)), hs); catHead(A, d, hm);
    pivot = [0.045, 0.1, 0.06]; by = 0;
    for (const [x, z] of [[0.0, 0.15], [0.065, 0.17]]) catSphere(A, x, 0.028, z, 0.026, 0.02, 0.036, null, d.leg, 0, 0, 7, 5);
    catTail(A, d, [[-0.12, 0.04, -0.09], [-0.17, 0.035, 0.02], [-0.12, 0.035, 0.13], [-0.02, 0.04, 0.175], [0.08, 0.05, 0.18]]);
  } else { // loaf
    catSphere(A, 0, 0.085, 0, 0.095, 0.085, 0.16, coat, '#ffffff', 0, Math.PI / 2);
    hm.compose(hp.set(0, 0.168, 0.15), hq.setFromEuler(he.set(0.15, 0, 0)), hs); catHead(A, d, hm);
    pivot = [0, 0.14, 0.1]; by = 0;
    for (const sx of [-1, 1]) catSphere(A, sx * 0.032, 0.018, 0.165, 0.024, 0.017, 0.032, null, d.leg, 0, 0, 7, 5);
    catTail(A, d, [[0, 0.03, -0.15], [0.075, 0.025, -0.125], [0.105, 0.025, -0.02], [0.095, 0.025, 0.09]]);
  }
  // scale the whole cat
  for (let k = 0; k < A.p.length; k++) A.p[k] *= sc;
  return { A, pivot: pivot.map(x => x * sc), legs: legs.map(p => p.map(x => x * sc)), by: by * sc };
}

/** Place a cat. path: {type: 'still'} | {type: 'loop', cu, cv, au, av} | {type: 'shelf', u0, u1, v, y}. */
function addCat(id, u, y, v, du, dv, sc, path, spotRef = null) {
  const d = CD[id]; if (!d) return;
  const b = buildCat(d, sc);
  CATS.push({ d, A: b.A, pivot: b.pivot, legs: b.legs, by: b.by, u, y, v, yaw: yawTo(du, dv), yaw0: yawTo(du, dv), path: path || { type: 'still' },
    hp: 0, hy: 0, legA: [0, 0, 0, 0], tA: 0, tPh: Math.random() * 6, br: 1, bob: 0, s: Math.random() * Math.PI * 2, ph: 0, state: 0, stT: 0, dir: 1, turn: 0, spot: spotRef, wake: 0 });
}
function buildCatMesh() {
  if (!CATS.length) return;
  const A = newAcc();
  for (const c of CATS) {
    c.off = A.vc; const S = c.A;
    c.n = S.vc; c.P = new Float32Array(S.p); c.N = new Float32Array(S.n); c.G = new Uint8Array(S.g); c.T = new Float32Array(S.t);
    for (let k = 0; k < S.p.length; k++) { A.p.push(S.p[k]); A.n.push(S.n[k]); A.c.push(S.c[k]); }
    for (let k = 0; k < S.uv.length; k++) A.uv.push(S.uv[k]);
    for (let k = 0; k < S.i.length; k++) A.i.push(S.i[k] + c.off);
    A.vc += S.vc; c.A = null;
  }
  CAT_MESH = meshOf(A, rooms.litMat(0xffffff, { kind: KIND, map: ATLAS, vertexColors: true, roughness: 0.9, bright: 1.15 }), 'cats');
  if (!CAT_MESH) return;
  CAT_MESH.frustumCulled = false;
  CAT_POS = CAT_MESH.geometry.attributes.position; CAT_NOR = CAT_MESH.geometry.attributes.normal;
  CAT_POS.setUsage(THREE.DynamicDrawUsage); CAT_NOR.setUsage(THREE.DynamicDrawUsage);
  for (const c of CATS) poseCat(c);
  CAT_POS.needsUpdate = true; CAT_NOR.needsUpdate = true;
}
function poseCat(c) {
  const P = c.P, N = c.N, Gp = c.G, TT = c.T, n = c.n, out = CAT_POS.array, nout = CAT_NOR.array, o = c.off * 3;
  const cyw = Math.cos(c.yaw), syw = Math.sin(c.yaw);
  const chp = Math.cos(c.hp), shp = Math.sin(c.hp), chy = Math.cos(c.hy), shy = Math.sin(c.hy);
  const [hx, hy0, hz] = c.pivot;
  const lc = c.legA.map(Math.cos), ls = c.legA.map(Math.sin);
  const X = -c.u, Y = c.y + c.bob, Z = c.v;
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    let x = P[j], y = P[j + 1], z = P[j + 2], nx = N[j], ny = N[j + 1], nz = N[j + 2];
    const g = Gp[i];
    if (g === 1) {
      x -= hx; y -= hy0; z -= hz;
      let y2 = y * chp - z * shp, z2 = y * shp + z * chp; y = y2; z = z2;
      let x2 = x * chy + z * shy; z2 = -x * shy + z * chy; x = x2; z = z2;
      x += hx; y += hy0; z += hz;
      y2 = ny * chp - nz * shp; z2 = ny * shp + nz * chp; ny = y2; nz = z2;
      x2 = nx * chy + nz * shy; z2 = -nx * shy + nz * chy; nx = x2; nz = z2;
    } else if (g === 2) {
      const t = TT[i], w = t * t * c.tA;
      if (w) { x += w * Math.sin(c.tPh - t * 2.4); z += w * 0.25 * Math.cos(c.tPh - t * 2.4); }
    } else if (g >= 3) {
      const k = g - 3, L = c.legs[k];
      if (L && c.legA[k]) {
        const py = L[1], pz = L[2], yy = y - py, zz = z - pz;
        y = py + yy * lc[k] - zz * ls[k]; z = pz + yy * ls[k] + zz * lc[k];
        const y2 = ny * lc[k] - nz * ls[k], z2 = ny * ls[k] + nz * lc[k]; ny = y2; nz = z2;
      }
    } else if (c.br !== 1) y = c.by + (y - c.by) * c.br;
    out[o + j] = X + x * cyw + z * syw; out[o + j + 1] = Y + y; out[o + j + 2] = Z - x * syw + z * cyw;
    nout[o + j] = nx * cyw + nz * syw; nout[o + j + 1] = ny; nout[o + j + 2] = -nx * syw + nz * cyw;
  }
}
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const _pl = { u: 0, v: 0 };
function animCats(dt) {
  catT += dt;
  const p = G.player, pp = p && p.pos && !p.inVehicle ? p.pos : null;
  let near = null;
  if (pp && Math.abs(pp.y - ROOM.y) < 1.5) { rooms.toLocal(ROOM, pp.x, pp.z, _pl); near = _pl; }
  for (const c of CATS) {
    const path = c.path, d = c.d;
    c.tPh += dt * 2.2;
    if (path.type === 'loop' || path.type === 'shelf') {
      // walkers: walk, sometimes pause and look round
      c.stT -= dt;
      if (c.stT <= 0) { c.state = c.state ? 0 : 1; c.stT = c.state ? 9 + Math.random() * 6 : 2.5 + Math.random() * 2.5; }
      const walking = c.state === 1 && !c.turn;
      const spd = walking ? 0.24 * (path.type === 'shelf' ? 0.8 : 1) : 0;
      if (path.type === 'loop') {
        const su = -path.au * Math.sin(c.s), sv = path.av * Math.cos(c.s), L = Math.hypot(su, sv) || 1;
        c.s += spd * dt / L;
        c.u = path.cu + path.au * Math.cos(c.s); c.v = path.cv + path.av * Math.sin(c.s);
        c.yaw = yawTo(-path.au * Math.sin(c.s), path.av * Math.cos(c.s));
      } else {
        if (c.turn > 0) {
          c.turn -= dt; const k = 1 - Math.max(0, c.turn) / 1.4;
          c.yaw = yawTo(-c.dir, 0) + Math.PI * (1 - k) * 1; // turning round over 1.4 s
          if (c.turn <= 0) { c.turn = 0; c.yaw = yawTo(c.dir, 0); }
        } else {
          c.u += c.dir * spd * dt;
          if (c.u > path.u1 || c.u < path.u0) { c.u = Math.max(path.u0, Math.min(path.u1, c.u)); c.dir = -c.dir; c.turn = 1.4; }
          else c.yaw = yawTo(c.dir, 0);
        }
      }
      const stepping = walking || c.turn > 0;
      c.ph += (stepping ? (walking ? spd : 0.12) * dt / 0.3 : 0) * Math.PI * 2;
      const a = stepping ? 0.42 : 0;
      c.legA[0] = damp(c.legA[0], Math.sin(c.ph) * a, 12, dt); c.legA[3] = c.legA[0];
      c.legA[1] = damp(c.legA[1], -Math.sin(c.ph) * a, 12, dt); c.legA[2] = c.legA[1];
      c.bob = stepping ? Math.abs(Math.sin(c.ph)) * 0.006 : 0;
      c.hy = damp(c.hy, stepping ? Math.sin(catT * 0.7) * 0.15 : Math.sin(catT * 0.9 + c.s) * 0.6, 3, dt);
      c.hp = damp(c.hp, stepping ? 0.08 : -0.05, 3, dt);
      c.tA = stepping ? 0.05 : 0.08;
    } else if (d.pose === 'sit') {
      // window watcher: follows the street with its head, tail tip flicks
      c.hy = Math.sin(catT * 0.23) * 0.6 + Math.sin(catT * 0.71) * 0.2; c.hp = Math.sin(catT * 0.4) * 0.08 - 0.05;
      c.tA = 0.035 * (0.5 + 0.5 * Math.sin(catT * 0.5)); c.tPh = catT * 3.2;
    } else if (d.pose === 'wash') {
      const cyc = catT % 9, washing = cyc < 6.5;
      const w = washing ? Math.sin(catT * 5.5) : 0;
      c.legA[1] = damp(c.legA[1], washing ? -2.05 + 0.18 * w : 0, 6, dt);
      c.hp = damp(c.hp, washing ? 0.42 + 0.1 * w : -0.05, 6, dt);
      c.hy = damp(c.hy, washing ? -0.28 : Math.sin(catT * 1.3) * 0.5, 4, dt);
      c.tA = 0.02; c.tPh = catT * 1.6;
    } else {
      // sleepers breathe; they lift their heads when someone comes close (the petting spots)
      c.br = 1 + 0.035 * Math.sin(catT * 1.5 + c.s);
      let w = 0;
      if (near) { const du = near.u - c.u, dv = near.v - c.v, dd = du * du + dv * dv; if (dd < 1.7 * 1.7) w = 1; }
      c.wake = damp(c.wake, w, w ? 1.5 : 0.6, dt);
      let look = 0;
      if (near && c.wake > 0.05) {
        const lyaw = yawTo(near.u - c.u, near.v - c.v); let dyaw = lyaw - c.yaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2; while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        look = Math.max(-0.7, Math.min(0.7, dyaw));
      }
      c.hy = c.wake * look; c.hp = -0.35 * c.wake;
      c.tA = 0.02 + 0.03 * c.wake; c.tPh = catT * (1 + c.wake * 2);
    }
    poseCat(c);
  }
  CAT_POS.needsUpdate = true; CAT_NOR.needsUpdate = true;
}

// ═════════════════════════════════════════ init / update ═════════════════════════════════════════
function cleanup() {
  for (const c of COLS) { try { if (c && c.solids) { const k = ROOM.solids.indexOf(c.solids); if (k >= 0) ROOM.solids.splice(k, 1); } else layout.removeCollider(c); } catch (_) { /* ignore */ } }
  for (const s of SPOTS) { try { layout.removeSpot(s); } catch (_) { /* ignore */ } }
  for (const h of STATICS) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
  COLS.length = 0; SPOTS.length = 0; STATICS.length = 0; CATS.length = 0; CAT_MESH = null; CAT_POS = null; CAT_NOR = null;
  if (ROOT && ROOT.parent) ROOT.parent.remove(ROOT);
  ROOT = null; STATS.calls = 0; STATS.tris = 0; STATS.spots = 0;
}
function build(room) {
  ROOM = room; HI = !G.quality || G.quality.level !== 'low';
  const bb = rooms.bounds(room);
  U0 = bb.u0; U1 = bb.u1; V0 = bb.v0; V1 = bb.v1; H = room.h || 3;
  if (U1 - U0 < 4.6 || V1 - V0 < 6.2) { console.warn('[catcafe] room too small for the layout:', U1 - U0, V1 - V0); return false; }
  if (!ATLAS) {
    AC = document.createElement('canvas'); AC.width = AS; AC.height = AH; AX = AC.getContext('2d');
    seed = 7; defineAtlas(); packAtlas();
    ATLAS = new THREE.CanvasTexture(AC); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 8;
    const w = CL.white; WU = (w.u0 + w.u1) / 2; WV = (w.v0 + w.v1) / 2;
  }
  GRP = rooms.group(room);
  ROOT = new THREE.Group(); ROOT.name = 'catcafe-furniture'; ROOT.userData.noMirror = true;
  const o = rooms.toWorld(room, 0, 0);
  ROOT.position.set(o.x, room.y, o.z); ROOT.rotation.y = rooms.yawIn(room);
  GRP.add(ROOT);
  A_MAIN = newAcc(); A_GLOW = newAcc(); A_GLASS = newAcc();
  const L = furnish();
  // cats (two of them sleep beside the petting spots)
  const bedS = spot('cat', L.bU - 0.98, L.bV, 1, 0, 'Pet the cat', 'なでる', 0.9, { cat: 'Sora', coat: 'grey' }, 'cat-' + room.id + '-sora');
  const sofaU = L.sU1 - 0.48;
  const sofaS = spot('cat', sofaU + 0.05, L.sV0 - 0.55, 0, 1, 'Pet the cat', 'なでる', 0.9, { cat: 'Azuki', coat: 'calico' }, 'cat-' + room.id + '-azuki');
  addCat('azuki', sofaU, 0.42, L.sV0 + 0.3, -0.6, -1, 1.0, null, sofaS);
  addCat('sora', L.bU, 0.075, L.bV, -1, 0.3, 1.0, null, bedS);
  addCat('mikan', 2.25, 0.565, V0 + 0.28, 0, -1, 1.05, null);
  addCat('omochi', U0 + 0.15, 1.635, (CATS.length, (L.cv1 + 0.4 - 0.15) + 1.45), 1, 0, 0.95, null);
  addCat('sumi', U1 - 0.48, 1.05, V1 - 0.5, -0.2, -1, 0.95, null);
  addCat('komugi', 0.35, 0.0, 5.5, 1, 0, 1.0, { type: 'loop', cu: 0.35, cv: 5.5 + (V1 - 8.8) * 0.5, au: 1.0, av: 1.45 });
  addCat('kinako', L.shU0 + 0.5, L.shY, V1 - 0.15, 1, 0, 0.92, { type: 'shelf', u0: L.shU0 + 0.3, u1: L.shU1 - 0.25 });
  // meshes
  meshOf(A_MAIN, rooms.litMat(0xffffff, { kind: KIND, map: ATLAS, vertexColors: true, roughness: 0.72 }), 'main');
  meshOf(A_GLOW, rooms.litMat(0xffffff, { kind: KIND, map: ATLAS, vertexColors: true, glow: 1.15, roughness: 0.5 }), 'glow');
  const gm = meshOf(A_GLASS, rooms.litMat(0xe4f0f4, { kind: KIND, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.1, glow: 0.06 }), 'glass');
  if (gm) gm.renderOrder = 2;
  buildCatMesh();
  A_MAIN = A_GLOW = A_GLASS = null;
  room.data = room.data || {}; room.data.furnished = 'catcafe';
  return true;
}
export function init() {
  if (BUILT) return;
  tries++;
  const room = layout.ROOMS.find(r => r && r.kind === KIND && !r.upper && r.door);
  if (!room) return;
  const t0 = performance.now();
  try {
    BUILT = build(room) === true;
    if (!BUILT) cleanup();
  } catch (e) {
    console.error('[catcafe] build failed: ' + (e && e.message), e);
    cleanup(); BUILT = true; // do not retry every frame after a real failure
    G.errors && G.errors.push('rooms3/catcafe.build: ' + (e && e.stack || e));
  }
  STATS.ms = Math.round(performance.now() - t0);
}
export function update(dt) {
  if (!BUILT) { // the room may be registered late: look again every 3 s for a while
    retryT += dt || 0;
    if (retryT > 3 && tries < 20) { retryT = 0; init(); }
    return;
  }
  if (!CAT_MESH || !GRP || !GRP.visible || !dt) return;
  animCats(Math.min(dt, 0.1));
}
