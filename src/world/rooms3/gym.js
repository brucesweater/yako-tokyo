// rooms3/gym.js — furnishing of the round-3 room of kind "gym": Kagura Boxing Gym 神楽ボクシングジム (one agent owns this file).
//
// PROGRESS NOTES (round 3)
//   done: atlas (ring canvas logo, apron skirt, 6 fight / club posters, banner, wall logo, rules, schedule, calendar, lockers,
//         mirror, training floor, puzzle mats, three bag leathers, plate, belt), ring (platform, canvas, posts, pads, ropes,
//         steps, stool), heavy-bag frame + 3 swinging bags (combat targets), speed bags, round timer (live canvas), lockers,
//         mirrors, racks (dumbbells, gloves, mitts, plates, kettlebells, ropes), bench, desk, shoe rack, cooler, ceiling
//         (duct, battens, ring light rig), floor overlays, spot gym-bag, three people, collision.
//   in progress: —
//   not started: —
//
// Layout (room-local u = right as you walk in, v = into the room): ring in the back-right corner, heavy bags on a steel frame
// along the mirrored left wall, lockers + speed bags + round timer on the back wall, weights / gloves on the right wall by
// the window, desk and shoe rack at the front left. Everything is derived from rooms.bounds(room) — no world coordinates.
// Exports: init(), update(dt), stats() → {calls, tris, spots}.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import { ROOMS, addBox, addCircle, addSpot, removeSpot, removeCollider } from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import * as combat from '../../game/combat.js';
import { rng, tint, JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'gym';
const STATS = { calls: 0, tris: 0, spots: 0 };
export function stats() { return STATS; }

let R = null, GRP = null, HI = true, built = false;
const COLS = [], SPOTS = [], PEOPLE = [], TARGETS = [], MESHES = [];
const BAGS = [];      // {pivot, px, pz, vx, vz}
let TIMER = null;     // {tex, ctx, t, sec}
let TH = 0;           // room yaw (mesh frame rotation)

// ═══════════════════════════════ atlas (1024², drawn once) ═══════════════════════════════
const AS = 1024;
let AX = null, ATLAS = null;
const CL = {};
let WU = 0, WV = 0;
function cell(name, x, y, w, h, draw) {
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[gym] paint ' + name, e); }
  AX.restore();
  CL[name] = { u0: (x + 1) / AS, u1: (x + w - 1) / AS, v0: 1 - (y + h - 1) / AS, v1: 1 - (y + 1) / AS };
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, px, col, o = {}) { const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * 1.04, px, col, o); }
let rnd = rng(1979);
function speck(c, w, h, n, col, a, sz = 2) {
  for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${col},${(a * rnd()).toFixed(3)})`; c.fillRect(rnd() * w, rnd() * h, 1 + rnd() * sz, 1 + rnd() * sz); }
}
function arcText(c, s, cx, cy, r, mid, px, col, top = true) {
  c.save(); c.font = `bold ${px}px ${JP_FONT}`; c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle';
  const ch = [...s], step = (px * 0.78) / r, a0 = mid - (step * (ch.length - 1)) / 2 * (top ? 1 : -1);
  for (let i = 0; i < ch.length; i++) {
    const a = a0 + (top ? 1 : -1) * step * i;
    c.save(); c.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r); c.rotate(a + (top ? Math.PI / 2 : -Math.PI / 2)); c.fillText(ch[i], 0, 0); c.restore();
  }
  c.restore();
}
function boxer(c, x, y, s, dir, col, rim) { // simple fighter silhouette, guard up; dir = 1 faces right
  c.save(); c.translate(x, y); c.scale(dir * s, s);
  c.fillStyle = col; c.strokeStyle = rim; c.lineWidth = 0.03;
  c.beginPath(); c.moveTo(-0.42, 1.0); c.lineTo(-0.36, 0.05); c.quadraticCurveTo(-0.3, -0.42, 0.0, -0.46); c.quadraticCurveTo(0.32, -0.42, 0.34, 0.0); c.lineTo(0.3, 1.0); c.closePath(); c.fill(); c.stroke();
  c.beginPath(); c.arc(0.02, -0.68, 0.2, 0, Math.PI * 2); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(0.2, -0.3); c.lineTo(0.5, -0.2); c.lineTo(0.56, -0.5); c.lineWidth = 0.13; c.strokeStyle = col; c.stroke();
  c.beginPath(); c.arc(0.58, -0.58, 0.15, 0, Math.PI * 2); c.fill(); c.lineWidth = 0.03; c.strokeStyle = rim; c.stroke();
  c.beginPath(); c.arc(0.3, -0.72, 0.14, 0, Math.PI * 2); c.fill(); c.stroke();
  c.restore();
}
const POSTERS = [
  { bg: ['#1a0a0a', '#6a1010'], acc: '#f0c040', top: 'KAGURA FIGHT NIGHT', title: '紅の決戦', a: '鷹見 リュウ', ae: 'RYU TAKAMI', b: '大門 ケン', be: 'KEN DAIMON', date: '12.20 SUN 18:00', venue: '紅ホール · BENI HALL', ca: '#0a0a0a', cb: '#0a0a0a' },
  { bg: ['#06122a', '#1f3f8a'], acc: '#ffd34a', top: 'BAYSIDE LIGHTWEIGHT TITLE', title: '湾岸ライト級王座戦', a: '白石 ハル', ae: 'HARU SHIRAISHI', b: '黒田 タイガ', be: 'TAIGA KURODA', date: '1.17 SAT 19:00', venue: '汐見アリーナ · SHIOMI ARENA', ca: '#020814', cb: '#020814' },
  { bg: ['#1a1a1a', '#e8b820'], acc: '#ffffff', top: 'ROOKIE CUP FINAL', title: '新人王トーナメント決勝', a: '早瀬 レオ', ae: 'LEO HAYASE', b: '三上 ジョー', be: 'JOE MIKAMI', date: '2.08 SUN 17:30', venue: '紅ホール · BENI HALL', ca: '#111', cb: '#111' },
  { vintage: true },
  { bg: ['#1c0c26', '#c83a8a'], acc: '#ffe0f0', top: "WOMEN'S FLYWEIGHT", title: 'フライ級 頂上決戦', a: '桐谷 ミオ', ae: 'MIO KIRITANI', b: '南 サラ', be: 'SARA MINAMI', date: '3.14 SAT 18:30', venue: '鈴森ホール · SUZUMORI HALL', ca: '#12061a', cb: '#12061a' },
  { recruit: true },
];
function paintPoster(c, w, h, P) {
  if (P.recruit) {
    c.fillStyle = '#f6f2ea'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, 46); T(c, '会員募集', w / 2, 24, 30, '#fff', { max: w - 10 });
    T(c, 'MEMBERS WANTED', w / 2, 58, 13, '#c8202a', { f: 'Helvetica,Arial,sans-serif' });
    // glove
    c.fillStyle = '#c8202a'; c.beginPath(); c.ellipse(w / 2 + 4, 108, 34, 30, -0.3, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(w / 2 - 26, 100, 13, 17, 0.2, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f4f4f0'; c.fillRect(w / 2 - 14, 132, 36, 18); c.fillStyle = '#9a1418'; c.fillRect(w / 2 - 14, 140, 36, 3);
    c.fillStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.ellipse(w / 2 + 14, 96, 12, 7, -0.4, 0, Math.PI * 2); c.fill();
    const L = [['初心者歓迎', 'BEGINNERS WELCOME'], ['女性・ジュニア', 'WOMEN · JUNIOR'], ['見学無料', 'FREE VISIT']];
    L.forEach((l, i) => { T(c, '● ' + l[0], 12, 172 + i * 24, 15, '#1a1a1a', { a: 'left', max: w - 20 }); T(c, l[1], 28, 184 + i * 24, 8, '#7a7a7a', { a: 'left', w: '600', f: 'Helvetica,Arial,sans-serif' }); });
    c.fillStyle = '#1a1a1a'; c.fillRect(0, h - 18, w, 18); T(c, '神楽ボクシングジム', w / 2, h - 9, 11, '#fff');
    return;
  }
  if (P.vintage) {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#e8d6b0'); g.addColorStop(1, '#c8aa78'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#7a2414'; c.fillRect(6, 6, w - 12, 30); T(c, 'RETURN OF THE TIGER', w / 2, 21, 13, '#f2e2c0', { f: 'Georgia,serif', max: w - 20 });
    boxer(c, w * 0.42, 150, 78, 1, '#3a2414', '#5a3a20');
    VT(c, '虎帰還', w - 26, 46, 28, '#7a2414', { f: JP_SERIF });
    T(c, '1988', 34, 62, 22, '#3a2414', { f: 'Georgia,serif' });
    T(c, '大河 虎太郎', w / 2, h - 46, 18, '#2a1a0c', { f: JP_SERIF });
    T(c, 'KOTARO OKAWA · 12R', w / 2, h - 28, 10, '#5a3a20', { f: 'Georgia,serif' });
    T(c, '神楽ジム 伝説の一戦', w / 2, h - 12, 10, '#7a2414');
    speck(c, w, h, 160, '90,60,30', 0.35, 3);
    return;
  }
  const g = c.createLinearGradient(0, 0, w * 0.4, h); g.addColorStop(0, P.bg[0]); g.addColorStop(1, P.bg[1]); c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.save(); c.globalAlpha = 0.18; c.fillStyle = P.acc; c.beginPath(); c.moveTo(0, h * 0.62); c.lineTo(w, h * 0.3); c.lineTo(w, h * 0.42); c.lineTo(0, h * 0.74); c.fill(); c.restore();
  T(c, P.top, w / 2, 13, 10, P.acc, { f: 'Helvetica,Arial,sans-serif', max: w - 10 });
  T(c, P.title, w / 2, 32, 17, '#ffffff', { max: w - 10 });
  boxer(c, w * 0.27, 128, 50, 1, P.ca, P.acc);
  boxer(c, w * 0.73, 128, 50, -1, P.cb, '#ffffff');
  T(c, 'VS', w / 2, 112, 30, P.acc, { f: 'Impact,Helvetica,sans-serif' });
  c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(0, 176, w, 46);
  T(c, P.a, w * 0.27, 190, 14, '#fff', { max: w * 0.48 }); T(c, P.ae, w * 0.27, 207, 7, P.acc, { f: 'Helvetica,Arial,sans-serif', max: w * 0.46 });
  T(c, P.b, w * 0.73, 190, 14, '#fff', { max: w * 0.48 }); T(c, P.be, w * 0.73, 207, 7, P.acc, { f: 'Helvetica,Arial,sans-serif', max: w * 0.46 });
  T(c, P.date, w / 2, 232, 12, P.acc, { f: 'Helvetica,Arial,sans-serif' });
  T(c, P.venue, w / 2, 245, 8, '#ddd', { max: w - 10 });
}
function paintBag(c, w, h, base, band, ink, word, serif) {
  const g = c.createLinearGradient(0, 0, w, 0);
  for (let i = 0; i <= 4; i++) { g.addColorStop(i / 4, i % 2 ? base : shade(base, 0.82)); }
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.fillStyle = band; c.fillRect(0, h * 0.06, w, h * 0.06); c.fillRect(0, h * 0.86, w, h * 0.06);
  c.strokeStyle = 'rgba(0,0,0,.35)'; c.setLineDash([2, 3]); c.lineWidth = 1;
  for (const y of [h * 0.05, h * 0.13, h * 0.85, h * 0.93]) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
  c.beginPath(); c.moveTo(w * 0.5, 0); c.lineTo(w * 0.5, h); c.stroke(); c.setLineDash([]);
  VT(c, word, w * 0.75, h * 0.24, 20, ink, { f: serif ? JP_SERIF : JP_FONT });
  speck(c, w, h, 90, '255,255,255', 0.12, 3); speck(c, w, h, 90, '0,0,0', 0.18, 3);
  // worn patch where the punches land
  c.fillStyle = 'rgba(255,255,255,.07)'; c.beginPath(); c.ellipse(w * 0.75, h * 0.42, w * 0.12, h * 0.16, 0, 0, Math.PI * 2); c.fill();
}
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function paintAtlas(P) {
  const cv = document.createElement('canvas'); cv.width = cv.height = AS;
  AX = cv.getContext('2d');
  AX.fillStyle = '#ffffff'; AX.fillRect(1010, 1010, 14, 14);
  WU = 1017 / AS; WV = 1 - 1017 / AS;
  rnd = rng(1979);

  // ring canvas (384²): the platform top seen from above; text reads from the door (canvas top = far side)
  cell('canvas', 0, 0, 384, 384, (c, w, h) => {
    const ap = Math.round(0.24 / P.RS * w);
    c.fillStyle = '#1d2f5a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c3cad3'; c.fillRect(ap, ap, w - ap * 2, h - ap * 2);
    speck(c, w, h, 900, '60,70,90', 0.22, 3);
    // scuffs from footwork
    for (let i = 0; i < 26; i++) { c.strokeStyle = `rgba(40,40,50,${0.05 + rnd() * 0.08})`; c.lineWidth = 2 + rnd() * 6; c.beginPath(); const x = ap + rnd() * (w - ap * 2), y = ap + rnd() * (h - ap * 2); c.arc(x, y, 8 + rnd() * 26, rnd() * 6, rnd() * 6 + 1.4); c.stroke(); }
    const cx = w / 2, cy = h / 2;
    c.fillStyle = '#f4f2ec'; c.beginPath(); c.arc(cx, cy, 104, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#b81c24'; c.beginPath(); c.arc(cx, cy, 98, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f4f2ec'; c.beginPath(); c.arc(cx, cy, 64, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#1a1a1a'; c.beginPath(); c.arc(cx, cy, 58, 0, Math.PI * 2); c.fill();
    T(c, '神', cx, cy + 4, 82, '#f4f2ec', { f: JP_SERIF });
    arcText(c, 'KAGURA BOXING GYM', cx, cy, 81, -Math.PI / 2, 21, '#f4f2ec', true);
    arcText(c, '神楽拳闘倶楽部 · 1979', cx, cy, 81, Math.PI / 2, 19, '#f4f2ec', false);
    T(c, '紅通り商店会', cx, ap + 26, 18, 'rgba(29,47,90,.55)');
    T(c, 'KAGURA', cx, h - ap - 26, 22, 'rgba(184,28,36,.45)', { f: 'Helvetica,Arial,sans-serif' });
  });
  // training floor overlay (left half of the room) — dark rubber, worn where people stand at the bags, footwork ladder
  cell('floor', 384, 0, 256, 352, (c, w, h) => {
    c.fillStyle = '#3c3e43'; c.fillRect(0, 0, w, h);
    // rubber tile seams (1 m)
    const pu = w / (P.fu1 - P.fu0), pv = h / (P.fv1 - P.fv0);
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 1.2;
    for (let u = Math.ceil(P.fu0); u < P.fu1; u++) { const x = (u - P.fu0) * pu; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    for (let v = Math.ceil(P.fv0); v < P.fv1; v++) { const y = (P.fv1 - v) * pv; c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    speck(c, w, h, 900, '140,140,150', 0.2, 2);
    const X = u => (u - P.fu0) * pu, Y = v => (P.fv1 - v) * pv;
    // worn rings where boxers pivot in front of each bag
    for (const vb of P.bagV) {
      const gr = c.createRadialGradient(X(P.uf + 0.75), Y(vb), 2, X(P.uf + 0.75), Y(vb), 0.75 * pu);
      gr.addColorStop(0, 'rgba(120,118,112,.30)'); gr.addColorStop(0.6, 'rgba(110,108,100,.14)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
    }
    // footwork ladder in yellow tape on the open floor
    const lu = P.uf + 2.0, lv0 = P.bagV[0] + 0.2;
    c.strokeStyle = 'rgba(230,190,40,.85)'; c.lineWidth = 2.2;
    c.strokeRect(X(lu - 0.22), Y(lv0 + 2.4), 0.44 * pu, 2.4 * pv);
    for (let k = 1; k < 6; k++) { c.beginPath(); c.moveTo(X(lu - 0.22), Y(lv0 + k * 0.4)); c.lineTo(X(lu + 0.22), Y(lv0 + k * 0.4)); c.stroke(); }
    // taped X marks
    c.strokeStyle = 'rgba(240,240,236,.7)'; c.lineWidth = 2;
    for (const [u, v] of [[P.uf + 2.6, P.bagV[2] + 0.4], [P.uf + 1.6, P.bagV[1] + 0.9]]) { c.beginPath(); c.moveTo(X(u) - 6, Y(v) - 6); c.lineTo(X(u) + 6, Y(v) + 6); c.moveTo(X(u) + 6, Y(v) - 6); c.lineTo(X(u) - 6, Y(v) + 6); c.stroke(); }
    speck(c, w, h, 300, '0,0,0', 0.25, 3);
  });
  // puzzle mats (4 × 4 interlocking tiles)
  cell('mats', 640, 0, 192, 192, (c, w, h) => {
    const n = 4, s = w / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      c.fillStyle = (i + j) % 2 ? '#161618' : '#45464c'; c.fillRect(i * s, j * s, s, s);
      c.fillStyle = (i + j) % 2 ? '#45464c' : '#161618';
      for (let k = 0; k < 3; k++) { c.fillRect(i * s + s * (0.2 + k * 0.25), j * s - 3, s * 0.12, 6); }
    }
    speck(c, w, h, 500, '160,160,160', 0.16, 2);
  });
  // bag leathers (cylinder side wraps once round the bag; the word sits at u = 0.75, facing the frame's +u side)
  cell('bagA', 832, 0, 96, 128, (c, w, h) => paintBag(c, w, h, '#b8221c', '#141214', '#f4efe4', '稽古', true));
  cell('bagB', 928, 0, 96, 128, (c, w, h) => paintBag(c, w, h, '#22386e', '#d8b040', '#e8c860', '神楽', false));
  cell('bagC', 832, 128, 96, 128, (c, w, h) => paintBag(c, w, h, '#9a7046', '#2a1a10', '#2a1a10', '根性', true));
  cell('plate', 928, 128, 64, 64, (c, w, h) => {
    c.fillStyle = '#18181a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#2c2c30'; c.lineWidth = 3; for (const r of [28, 20, 12]) { c.beginPath(); c.arc(32, 32, r, 0, Math.PI * 2); c.stroke(); }
    T(c, '20', 32, 18, 12, '#e8e8e8', { f: 'Helvetica,Arial,sans-serif' }); T(c, 'kg', 32, 47, 9, '#c8c8c8', { f: 'Helvetica,Arial,sans-serif' });
    c.fillStyle = '#888'; c.beginPath(); c.arc(32, 32, 5, 0, Math.PI * 2); c.fill();
  });
  cell('belt', 928, 196, 96, 48, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#f8e080'); g.addColorStop(0.5, '#c89a28'); g.addColorStop(1, '#f0d070'); c.fillStyle = g;
    c.beginPath(); c.ellipse(w / 2, h / 2, w / 2 - 1, h / 2 - 1, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#b81c24'; c.beginPath(); c.ellipse(w / 2, h / 2, w / 2 - 12, h / 2 - 9, 0, 0, Math.PI * 2); c.fill();
    T(c, 'CHAMPION', w / 2, h / 2 - 3, 11, '#f8e080', { f: 'Georgia,serif' }); T(c, '湾岸', w / 2, h / 2 + 9, 9, '#f8e080');
  });
  // mirror (vertical, light streaks)
  cell('mirror', 640, 192, 64, 192, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#59636c'); g.addColorStop(0.18, '#7e8b94'); g.addColorStop(0.55, '#a3afb7'); g.addColorStop(0.74, '#8d99a2'); g.addColorStop(0.76, '#3e454c'); g.addColorStop(1, '#30363c'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,.75)'; c.fillRect(6, 10, 30, 3); c.fillRect(44, 14, 20, 2);
    c.fillStyle = 'rgba(184,28,36,.55)'; c.fillRect(0, h * 0.62, w, 3);
    c.fillStyle = 'rgba(255,255,255,.22)'; c.beginPath(); c.moveTo(8, h); c.lineTo(26, h); c.lineTo(58, 0); c.lineTo(40, 0); c.fill();
    c.fillStyle = 'rgba(255,255,255,.12)'; c.beginPath(); c.moveTo(30, h); c.lineTo(36, h); c.lineTo(64, 30); c.lineTo(64, 18); c.fill();
  });
  // lockers (bank of six, 2.4 × 1.8 m)
  cell('lockers', 704, 256, 320, 240, (c, w, h) => {
    const n = 6, s = w / n;
    const NAMES = ['リュウ', 'ケン', '', 'ハル', 'ミオ', 'ジョー'];
    for (let i = 0; i < n; i++) {
      const x = i * s;
      const g = c.createLinearGradient(x, 0, x + s, 0); g.addColorStop(0, '#5f7268'); g.addColorStop(0.5, '#6e8278'); g.addColorStop(1, '#58695f');
      c.fillStyle = g; c.fillRect(x, 0, s, h);
      c.fillStyle = '#2a332e'; c.fillRect(x, 0, 1.5, h); c.fillRect(x + s - 1.5, 0, 1.5, h);
      c.fillStyle = '#26302a'; for (let k = 0; k < 5; k++) c.fillRect(x + s * 0.22, 14 + k * 6, s * 0.56, 3);
      c.fillStyle = '#e8e4d8'; c.fillRect(x + s * 0.3, 50, s * 0.4, 13); T(c, String(i + 1), x + s / 2, 57, 10, '#222', { f: 'Helvetica,Arial,sans-serif' });
      if (NAMES[i]) { c.fillStyle = '#f2f2ea'; c.fillRect(x + s * 0.18, 72, s * 0.64, 12); T(c, NAMES[i], x + s / 2, 78, 9, '#1a1a1a', { max: s * 0.6 }); }
      c.fillStyle = '#c8ccd0'; c.fillRect(x + s * 0.72, h * 0.48, 4, 22); c.fillStyle = '#222'; c.fillRect(x + s * 0.72 + 0.5, h * 0.48 + 26, 3, 3);
      c.fillStyle = '#26302a'; for (let k = 0; k < 3; k++) c.fillRect(x + s * 0.22, h - 30 + k * 6, s * 0.56, 3);
    }
    // stickers and a dent or two
    c.fillStyle = '#c8202a'; c.beginPath(); c.arc(s * 1.5, 120, 9, 0, Math.PI * 2); c.fill(); T(c, '神', s * 1.5, 120, 10, '#fff');
    c.fillStyle = '#f0c040'; c.fillRect(s * 4.3, 110, 22, 14); T(c, 'KO!', s * 4.3 + 11, 117, 8, '#1a1a1a', { f: 'Helvetica,Arial,sans-serif' });
    speck(c, w, h, 260, '20,26,22', 0.25, 3);
  });
  // apron skirt (1024 × 150)
  cell('skirt', 0, 500, 1024, 150, (c, w, h) => {
    c.fillStyle = '#16264c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d8b040'; c.fillRect(0, 8, w, 4); c.fillRect(0, h - 12, w, 4);
    T(c, '神楽ボクシングジム', w * 0.3, h / 2, 74, '#ffffff', { max: w * 0.56 });
    T(c, 'KAGURA BOXING GYM', w * 0.78, h / 2 - 14, 40, '#d8b040', { f: 'Helvetica,Arial,sans-serif', max: w * 0.4 });
    T(c, 'SINCE 1979 · BENI-KOJI', w * 0.78, h / 2 + 26, 20, '#c8d0e0', { f: 'Helvetica,Arial,sans-serif', w: '600' });
    speck(c, w, h, 500, '0,0,0', 0.3, 3);
  });
  // posters
  for (let i = 0; i < 6; i++) cell('poster' + i, i * 170, 654, 170, 250, (c, w, h) => paintPoster(c, w, h, POSTERS[i]));
  // cloth banner 七転八起
  cell('banner', 0, 388, 448, 108, (c, w, h) => {
    c.fillStyle = '#f2ede0'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(0,0,0,.05)'; for (let x = 0; x < w; x += 18) c.fillRect(x, 0, 2, h);
    T(c, '七転八起', w * 0.44, h * 0.47, 78, '#141414', { f: JP_SERIF, max: w * 0.78 });
    c.fillStyle = '#c0242a'; c.fillRect(w - 66, 22, 44, 44); T(c, '神楽', w - 44, 44, 15, '#f2ede0', { f: JP_SERIF });
    T(c, 'FALL SEVEN TIMES, STAND UP EIGHT', w * 0.44, h - 10, 11, '#6a6a6a', { f: 'Helvetica,Arial,sans-serif', w: '600' });
  });
  cell('calendar', 452, 388, 84, 108, (c, w, h) => {
    c.fillStyle = '#fbfbf8'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, 22); T(c, '12 DEC 2026', w / 2, 11, 10, '#fff', { f: 'Helvetica,Arial,sans-serif' });
    for (let d = 0; d < 31; d++) { const k = d + 2, x = 6 + (k % 7) * 10.6, y = 32 + Math.floor(k / 7) * 14; T(c, String(d + 1), x + 4, y, 7, k % 7 === 0 ? '#c8202a' : '#333', { f: 'Helvetica,Arial,sans-serif', w: '600' }); }
    c.strokeStyle = '#c8202a'; c.lineWidth = 1.6; c.beginPath(); c.arc(6 + (21 % 7) * 10.6 + 4, 32 + Math.floor(21 / 7) * 14, 6, 0, Math.PI * 2); c.stroke();
    T(c, '試合!', w / 2, h - 8, 9, '#c8202a');
  });
  cell('shoesign', 540, 388, 96, 48, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, 4); c.fillRect(0, h - 4, w, 4);
    T(c, '土足厳禁', w / 2, 18, 17, '#1a1a1a'); T(c, 'PLEASE REMOVE SHOES', w / 2, 36, 7, '#555', { f: 'Helvetica,Arial,sans-serif' });
  });
  cell('radio', 540, 440, 48, 24, (c, w, h) => { c.fillStyle = '#2a2a2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#555'; for (let x = 3; x < 22; x += 3) c.fillRect(x, 3, 1.5, h - 6); c.fillStyle = '#e8a020'; c.fillRect(27, 6, 17, 6); T(c, 'FM', 35, 17, 6, '#ccc'); });
  // TV picture: last week's fight on replay (low-res on purpose)
  cell('tv', 640, 388, 64, 40, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0c1420'); g.addColorStop(1, '#1a2438'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c8cfd8'; c.beginPath(); c.moveTo(8, 34); c.lineTo(56, 34); c.lineTo(48, 18); c.lineTo(16, 18); c.closePath(); c.fill();
    c.strokeStyle = '#c8202a'; c.lineWidth = 1; c.beginPath(); c.moveTo(16, 14); c.lineTo(48, 14); c.stroke();
    c.fillStyle = '#1a1a1a'; c.fillRect(25, 15, 4, 11); c.fillStyle = '#b8221c'; c.fillRect(35, 16, 4, 10);
    c.fillStyle = '#f2d43a'; c.fillRect(24, 13, 6, 3); c.fillStyle = '#ffffff'; c.fillRect(34, 14, 6, 3);
    c.fillStyle = 'rgba(0,0,0,.65)'; c.fillRect(0, 0, w, 7); T(c, 'R7  1:42', 14, 4, 5, '#ffd34a', { f: 'Helvetica,Arial,sans-serif' }); T(c, 'REPLAY', 52, 4, 5, '#ff5a5a', { f: 'Helvetica,Arial,sans-serif' });
    c.fillStyle = 'rgba(255,255,255,.06)'; for (let y = 0; y < h; y += 2) c.fillRect(0, y, w, 1);
  });
  // wall logo
  cell('logo', 0, 908, 384, 112, (c, w, h) => {
    c.fillStyle = '#111113'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#b81c24'; c.beginPath(); c.arc(56, h / 2, 44, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#111113'; c.beginPath(); c.arc(56, h / 2, 34, 0, Math.PI * 2); c.fill();
    T(c, '神', 56, h / 2 + 2, 48, '#f4f2ec', { f: JP_SERIF });
    T(c, 'KAGURA', 232, 38, 52, '#f4f2ec', { f: 'Impact,Helvetica,sans-serif', max: 260 });
    T(c, 'BOXING GYM', 232, 76, 26, '#d8262e', { f: 'Helvetica,Arial,sans-serif', max: 260 });
    T(c, '神楽ボクシングジム · since 1979', 232, 100, 12, '#9a9a9a', { max: 260 });
  });
  cell('rules', 388, 908, 88, 112, (c, w, h) => {
    c.fillStyle = '#fbfaf6'; c.fillRect(0, 0, w, h); c.strokeStyle = '#8a8a8a'; c.lineWidth = 3; c.strokeRect(1.5, 1.5, w - 3, h - 3);
    T(c, 'ジムの心得', w / 2, 13, 12, '#c8202a'); T(c, 'GYM RULES', w / 2, 25, 7, '#555', { f: 'Helvetica,Arial,sans-serif' });
    const L = ['一、挨拶を忘れるな', '二、道具は元の場所へ', '三、スパーは許可制', '四、水分をこまめに', '五、ゴングは守れ'];
    L.forEach((s, i) => T(c, s, 8, 40 + i * 14, 8.5, '#1a1a1a', { a: 'left', max: w - 12 }));
    T(c, '会長', w - 12, h - 9, 7, '#555');
  });
  cell('sched', 480, 908, 160, 112, (c, w, h) => {
    c.fillStyle = '#b08a5a'; c.fillRect(0, 0, w, h); speck(c, w, h, 400, '80,50,20', 0.35, 2);
    c.strokeStyle = '#5a3e22'; c.lineWidth = 4; c.strokeRect(2, 2, w - 4, h - 4);
    c.fillStyle = '#fbfaf2'; c.fillRect(10, 10, 88, 92);
    T(c, '練習時間', 54, 21, 12, '#1a1a1a'); T(c, 'TRAINING HOURS', 54, 32, 6.5, '#666', { f: 'Helvetica,Arial,sans-serif' });
    [['月–金', '15:00–22:00'], ['土', '10:00–18:00'], ['日・祝', '休み CLOSED'], ['スパー', '火・金 19:00']].forEach((r, i) => {
      T(c, r[0], 16, 48 + i * 14, 8, '#c8202a', { a: 'left' }); T(c, r[1], 50, 48 + i * 14, 8, '#1a1a1a', { a: 'left', f: 'Helvetica,Arial,sans-serif', w: '600' });
    });
    c.fillStyle = '#f6e27a'; c.fillRect(106, 14, 44, 40); T(c, '減量中!', 128, 28, 9, '#1a1a1a'); T(c, '−2.4kg', 128, 42, 8, '#c8202a', { f: 'Helvetica,Arial,sans-serif' });
    c.fillStyle = '#a8d8f0'; c.fillRect(108, 60, 42, 40); T(c, '1.17', 129, 72, 10, '#1a1a1a', { f: 'Helvetica,Arial,sans-serif' }); T(c, '計量', 129, 88, 9, '#1a1a1a');
    for (const [x, y] of [[54, 12], [128, 16], [129, 62]]) { c.fillStyle = '#d82020'; c.beginPath(); c.arc(x, y, 2.5, 0, Math.PI * 2); c.fill(); }
  });
  ATLAS = new THREE.CanvasTexture(cv);
  ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 8;
  AX = null;
}

// ═══════════════════════════════ geometry kit (mesh frame: x = −u, y up, z = v; origin = door centre on the floor) ═══════════════════════════════
const L = { main: [], glow: [], hot: [] };
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
// face keys in room terms: MU faces −u, PU faces +u, PV faces +v (away from the door), MV faces −v (toward the door)
const MU = 'px', PU = 'nx', TOP = 'py', PV = 'pz', MV = 'nz';
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Color(), _up = new THREE.Vector3(0, 1, 0);
function fin(list, g) {
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  if (!g.attributes.color) tint(g, '#ffffff');
  (Array.isArray(list) ? list : L[list]).push(g); return g;
}
function put(list, g, u, y, v, ry = 0, rx = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')); _s.set(sx, sy, sz);
  g.applyMatrix4(_m.compose(_p.set(-u, y, v), _q, _s)); _s.set(1, 1, 1);
  return fin(list, g);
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
function whole(g, cl) {
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) { if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV); }
}
/** Box: centre (u, v) on the plan, bottom y0, size w (along u) × h × d (along v). o: face cells {px.., all, ry}. */
function box(list, u, y0, v, w, h, d, col, o = null) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, o);
  return put(list, g, u, y0 + h / 2, v, o && o.ry || 0, o && o.rx || 0, o && o.rz || 0);
}
/** Cylinder standing on (u, y0, v); rx / rz tilt it (π/2 about z → lies along u, about x → along v). */
function cyl(list, u, y0, v, rt, rb, h, seg, col, o = null) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!(o && o.open)); tint(g, col); whole(g, o && o.cell);
  return put(list, g, u, y0 + h / 2, v, o && o.ry || 0, o && o.rx || 0, o && o.rz || 0);
}
/** Cylinder centred at (u, y, v) lying along u (axis 'u') or v (axis 'v'). */
function rod(list, u, y, v, r, len, axis, seg, col, cell = null) {
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, false); tint(g, col); whole(g, cell);
  return put(list, g, u, y, v, 0, axis === 'v' ? Math.PI / 2 : 0, axis === 'u' ? Math.PI / 2 : 0);
}
/** Cylinder between two room points [u, y, v]. */
function rodTo(list, A, B, r, seg, col) {
  _a.set(-A[0], A[1], A[2]); _b.set(-B[0], B[1], B[2]);
  const len = _a.distanceTo(_b); if (len < 1e-4) return null;
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true); tint(g, col); whole(g, null);
  _q.setFromUnitVectors(_up, _b.clone().sub(_a).normalize());
  g.applyMatrix4(_m.compose(_p.copy(_a).add(_b).multiplyScalar(0.5), _q, _s));
  return fin(list, g);
}
function sph(list, u, y, v, r, col, sx = 1, sy = 1, sz = 1, det = 1, cell = null) {
  const g = new THREE.IcosahedronGeometry(r, det); tint(g, col); whole(g, cell);
  return put(list, g, u, y, v, 0, 0, 0, sx, sy, sz);
}
/** Quad from four mesh-frame corners (bl, br, tr, tl) — front face is the side where they run anticlockwise. */
function quad4(list, P0, P1, P2, P3, cl, col = '#ffffff') {
  const pos = [P0, P1, P2, P0, P2, P3].flat();
  const ux = cl ? [cl.u0, cl.u1, cl.u1, cl.u0, cl.u1, cl.u0] : [WU, WU, WU, WU, WU, WU];
  const vy = cl ? [cl.v0, cl.v0, cl.v1, cl.v0, cl.v1, cl.v1] : [WV, WV, WV, WV, WV, WV];
  const uvs = []; for (let i = 0; i < 6; i++) uvs.push(ux[i], vy[i]);
  _a.set(P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]); _b.set(P3[0] - P0[0], P3[1] - P0[1], P3[2] - P0[2]); _a.cross(_b).normalize();
  const nrm = []; for (let i = 0; i < 6; i++) nrm.push(_a.x, _a.y, _a.z);
  _c.set(col); const cols = []; for (let i = 0; i < 6; i++) cols.push(_c.r, _c.g, _c.b);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return fin(list, g);
}
/** Vertical picture centred at (u, yc, v); (ru, rv) = the viewer's right-hand direction in room terms
 * (back wall (1,0), right wall (0,−1), left wall (0,1), facing the door (−1,0)). Reads the right way round from in front. */
function pic(list, u, yc, v, ru, rv, w, h, cl, col = '#ffffff') {
  const x = -u, z = v, rx = -ru * w / 2, rz = rv * w / 2, hh = h / 2;
  return quad4(list, [x - rx, yc - hh, z - rz], [x + rx, yc - hh, z + rz], [x + rx, yc + hh, z + rz], [x - rx, yc + hh, z - rz], cl, col);
}
/** Horizontal picture on the floor plan at height y, u0..u1 × v0..v1, top of the picture toward +v (reads from the door). */
function flat(list, u0, u1, v0, v1, y, cl, col = '#ffffff') {
  return quad4(list, [-u0, y, v0], [-u1, y, v0], [-u1, y, v1], [-u0, y, v1], cl, col);
}
function mergeAll(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), C = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3);
    U.set(g.attributes.uv.array, o * 2); C.set(g.attributes.color.array, o * 3);
    o += c; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}

// ═══════════════════════════════ world helpers ═══════════════════════════════
const _w = { x: 0, y: 0, z: 0 };
function W(u, v) { return rooms.toWorld(R, u, v, _w); }
function solid(u0, u1, v0, v1, h, tag = 'furniture') {
  const a = rooms.toWorld(R, u0, v0, {}), b = rooms.toWorld(R, u1, v1, {});
  COLS.push(addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h, tag));
}
function circ(u, v, r, h, tag = 'furniture') { const p = W(u, v); COLS.push(addCircle(p.x, p.z, r, h, tag)); }
function yawOf(du, dv) { // world heading of a room-local direction
  const a = rooms.toWorld(R, 0, 0, {}), b = rooms.toWorld(R, du, dv, {});
  return Math.atan2(b.x - a.x, b.z - a.z);
}
function person(u, v, du, dv, opts, coll = true) {
  const p = W(u, v), x = p.x, z = p.z;
  let h = null;
  try { h = peds.spawnStatic?.(x, z, yawOf(du, dv), { y: R.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { PEOPLE.push(h); if (coll) COLS.push(addCircle(x, z, 0.24, (opts.y != null ? opts.y - R.y : 0) + 1.75, 'static-ped')); }
  return h;
}

// ═══════════════════════════════ the plan ═══════════════════════════════
function plan(room) {
  const bb = rooms.bounds(room);
  const UL = bb.u0, UR = bb.u1, V0 = bb.v0, V1 = bb.v1, H = room.h;
  const RS = Math.max(3.4, Math.min(4.6, UR - 0.35 - 0.3, V1 - V0 - 4.6));
  const ru1 = UR - 0.35, ru0 = ru1 - RS, rv1 = V1 - 0.35, rv0 = rv1 - RS;
  const uf = UL + 1.25, vf0 = Math.max(V0 + 1.7, 2.0), vf1 = Math.max(vf0 + 4.2, Math.min(rv1 - 1.2, V1 - 1.65));
  const bagV = [vf0 + 0.8, (vf0 + vf1) / 2, vf1 - 0.8];
  const YB = Math.min(2.85, H - 0.38);
  return { UL, UR, V0, V1, H, RS, RH: 0.8, ru0, ru1, rv0, rv1, uf, vf0, vf1, bagV, YB,
    fu0: UL + 0.04, fu1: ru0 - 0.1, fv0: V0 + 0.02, fv1: V1 - 0.47 }; // review: overlay runs to the ring (the bare shell floor read as a black hole)
}

// ═══════════════════════════════ build ═══════════════════════════════
function build(P) {
  const { UL, UR, V0, V1, H, RS, RH, ru0, ru1, rv0, rv1, uf, vf0, vf1, bagV, YB } = P;
  const STEEL = '#2a2c30', CHROME = '#b8bcc2', WHITE = '#f2f2ee';

  // ── floor overlays ──
  flat('main', P.fu0, P.fu1, P.fv0, P.fv1, 0.004, CL.floor);
  flat('main', Math.max(ru0 + 1.6, 1.5), UR - 0.02, V0 + 0.08, rv0 - 0.06, 0.006, CL.mats);
  flat('main', -0.8, 0.8, V0 + 0.04, V0 + 1.15, 0.006, null, '#3a2c20');      // coir mat inside the door
  flat('main', -0.72, 0.72, V0 + 0.12, V0 + 1.07, 0.008, null, '#4e3c2a');

  // ── walls: dark wainscot + red stripe on the back and right walls, baseboard under the mirrors ──
  const ulk = UL + 2.45;
  pic('main', (ulk + UR) / 2, 0.5, V1 - 0.012, 1, 0, UR - ulk, 1.0, null, '#3c3e42');
  pic('main', (ulk + UR) / 2, 1.06, V1 - 0.013, 1, 0, UR - ulk, 0.1, null, '#b81c24');
  pic('main', UR - 0.012, 0.5, (V0 + V1) / 2, 0, -1, V1 - V0, 1.0, null, '#3c3e42');
  pic('main', UR - 0.013, 1.06, (V0 + V1) / 2, 0, -1, V1 - V0, 0.1, null, '#b81c24');
  pic('main', UL + 0.012, 0.15, (V0 + V1) / 2, 0, 1, V1 - V0, 0.3, null, '#2a2a2c');

  // ── mirrors along the left wall (three panels in aluminium frames) ──
  const mv0 = vf0 - 0.1, mv1 = V1 - 0.5, mN = 3, mw = (mv1 - mv0) / mN;
  for (let i = 0; i < mN; i++) {
    const vc = mv0 + mw * (i + 0.5);
    pic('main', UL + 0.025, 1.27, vc, 0, 1, mw - 0.03, 1.9, CL.mirror, '#ffffff');
    box('main', UL + 0.02, 0.3, vc - mw / 2 + 0.01, 0.03, 1.94, 0.025, CHROME);
  }
  box('main', UL + 0.02, 0.3, mv1 - 0.01, 0.03, 1.94, 0.025, CHROME);
  box('main', UL + 0.025, 0.29, (mv0 + mv1) / 2, 0.035, 0.03, mv1 - mv0, CHROME);
  box('main', UL + 0.025, 2.22, (mv0 + mv1) / 2, 0.035, 0.03, mv1 - mv0, CHROME);

  // ── heavy-bag frame (steel, braced to the wall) ──
  const vmid = (vf0 + vf1) / 2;
  for (const v of [vf0, vf1]) {
    box('main', uf, 0, v, 0.1, YB + 0.12, 0.1, STEEL);
    box('main', uf, 0, v, 0.5, 0.02, 0.4, STEEL);
    box('main', uf, 0.02, v, 0.104, 0.3, 0.104, '#e8b820');
    rodTo('main', [uf, YB - 0.55, v], [uf, YB, v + (v === vf0 ? 0.55 : -0.55)], 0.025, 5, STEEL);
    circ(uf, v, 0.12, 3.0);
  }
  box('main', uf, YB, vmid, 0.12, 0.12, vf1 - vf0 + 0.1, STEEL);
  for (const v of [vf0, vmid, vf1]) box('main', (UL + uf) / 2, YB + 0.02, v, uf - UL, 0.08, 0.08, STEEL);
  for (const vb of bagV) box('main', uf, YB - 0.04, vb, 0.06, 0.04, 0.14, '#c8202a');

  // ── the ring ──
  const rcu = (ru0 + ru1) / 2, rcv = (rv0 + rv1) / 2;
  box('main', rcu, 0, rcv, RS, RH - 0.004, RS, '#16264c');
  pic('glow', rcu, (RH - 0.06) / 2, rv0 - 0.006, 1, 0, RS - 0.02, RH - 0.06, CL.skirt);
  pic('glow', ru0 - 0.006, (RH - 0.06) / 2, rcv, 0, 1, RS - 0.02, RH - 0.06, CL.skirt);
  flat('main', ru0, ru1, rv0, rv1, RH, CL.canvas);
  // apron edge trim
  for (const [u, v, w, d] of [[rcu, rv0, RS, 0.04], [rcu, rv1, RS, 0.04], [ru0, rcv, 0.04, RS], [ru1, rcv, 0.04, RS]]) box('main', u, RH - 0.03, v, w + 0.02, 0.05, d + 0.02, '#0e1830');
  const ins = 0.22, pu0 = ru0 + ins, pu1 = ru1 - ins, pv0 = rv0 + ins, pv1 = rv1 - ins;
  const ROPE_Y = [0.42, 0.72, 1.02, 1.32], ROPE_C = ['#1f3f9a', WHITE, WHITE, '#c8202a'];
  const posts = [[pu0, pv0, WHITE], [pu1, pv0, '#1f3f9a'], [pu1, pv1, WHITE], [pu0, pv1, '#c8202a']];
  for (const [u, v, padC] of posts) {
    cyl('main', u, RH, v, 0.05, 0.05, 1.45, 8, CHROME);
    const du = u < rcu ? 0.06 : -0.06, dv = v < rcv ? 0.06 : -0.06;
    box('main', u + du, RH + 0.3, v + dv, 0.17, 1.12, 0.17, padC);
  }
  for (let i = 0; i < 4; i++) {
    const y = RH + ROPE_Y[i], col = ROPE_C[i];
    rod('main', rcu, y, pv0, 0.022, pu1 - pu0, 'u', 6, col);
    rod('main', rcu, y, pv1, 0.022, pu1 - pu0, 'u', 6, col);
    rod('main', pu0, y, rcv, 0.022, pv1 - pv0, 'v', 6, col);
    rod('main', pu1, y, rcv, 0.022, pv1 - pv0, 'v', 6, col);
  }
  for (const [u, v, w, d] of [[rcu, pv0, 0.06, 0.035], [rcu, pv1, 0.06, 0.035], [pu0, rcv, 0.035, 0.06], [pu1, rcv, 0.035, 0.06]]) box('main', u, RH + 0.4, v, w, 0.95, d, WHITE);
  // steps at the front-left corner
  const su = Math.min(ru0 + 1.1, rcu - 0.4);
  box('main', su, 0, rv0 - 0.25, 0.62, RH / 3, 0.5, '#1d2f5a', { [TOP]: [null, '#2a2c30'] }); // review: apron navy, not bare grey
  box('main', su, 0, rv0 - 0.125, 0.62, RH * 2 / 3, 0.25, '#1d2f5a', { [TOP]: [null, '#2a2c30'] });
  box('main', su, RH / 3 - 0.009, rv0 - 0.5 + 0.0085, 0.626, 0.012, 0.025, '#e8c040');      // yellow nosing on each tread
  box('main', su, RH * 2 / 3 - 0.009, rv0 - 0.25 + 0.0085, 0.626, 0.012, 0.025, '#e8c040');
  // towel over the front top rope, corner stool + bucket in the blue corner
  if (HI) {
    box('main', rcu + 0.6, RH + 1.06, pv0, 0.38, 0.28, 0.012, '#f4f4f0', { rx: 0.15 });
    box('main', rcu + 0.6, RH + 1.06, pv0 + 0.03, 0.38, 0.26, 0.012, '#e8e8e4', { rx: -0.2 });
    const cu = pu1 - 0.45, cv = pv0 + 0.45;
    cyl('main', cu, RH + 0.42, cv, 0.17, 0.17, 0.05, 10, '#c8202a');
    for (const [a, b] of [[-0.11, -0.11], [0.11, -0.11], [0.11, 0.11], [-0.11, 0.11]]) rodTo('main', [cu + a, RH, cv + b], [cu + a * 0.8, RH + 0.42, cv + b * 0.8], 0.012, 4, CHROME);
    cyl('main', cu - 0.32, RH, cv + 0.05, 0.13, 0.11, 0.28, 10, '#d8d8d4');
  }

  // ── back wall: lockers, speed bags, round timer, banner, water cooler ──
  const lu0 = UL + 0.05, lu1 = UL + 2.45, lw = lu1 - lu0;
  box('main', (lu0 + lu1) / 2, 0, V1 - 0.225, lw, 1.8, 0.45, '#5f7268', { [MV]: CL.lockers, [TOP]: [null, '#4c5c54'] });
  box('main', (lu0 + lu1) / 2, 0, V1 - 0.24, lw + 0.02, 0.08, 0.44, '#1e2420');
  if (HI) { // kit on top of the lockers
    rod('main', lu0 + 0.5, 1.95, V1 - 0.25, 0.15, 0.62, 'u', 10, '#1a1a1c');
    box('main', lu0 + 1.25, 1.8, V1 - 0.25, 0.5, 0.32, 0.4, '#b89868', { [MV]: [null, '#c8a878'] });
    box('main', lu0 + 1.9, 1.8, V1 - 0.25, 0.34, 0.12, 0.3, '#c8202a');
    box('main', lu0 + 1.9, 1.92, V1 - 0.25, 0.3, 0.1, 0.28, '#1f3f9a');
  }
  solid(lu0, lu1, V1 - 0.48, V1, 2.7);   // taller than player.LOW_MAX: never stood on (the ceiling is low)
  pic('main', (lu0 + lu1) / 2, 2.42, V1 - 0.015, 1, 0, 2.2, 0.53, CL.banner);
  const sbU = [Math.max(lu1 + 0.38, -2.3), Math.max(lu1 + 1.45, -1.2)];
  for (const u of sbU) {
    const v = V1 - 0.38;
    cyl('main', u, 1.98, v, 0.31, 0.31, 0.05, 16, '#6a4a2c');
    cyl('main', u, 2.03, v, 0.12, 0.12, 0.04, 8, STEEL);
    box('main', u - 0.2, 2.03, (V1 + v) / 2, 0.05, 0.05, V1 - v, STEEL);
    box('main', u + 0.2, 2.03, (V1 + v) / 2, 0.05, 0.05, V1 - v, STEEL);
    rodTo('main', [u - 0.2, 2.06, v], [u - 0.2, 2.5, V1 - 0.01], 0.015, 4, STEEL);
    rodTo('main', [u + 0.2, 2.06, v], [u + 0.2, 2.5, V1 - 0.01], 0.015, 4, STEEL);
    cyl('main', u, 1.9, v, 0.012, 0.012, 0.08, 4, CHROME);
    sph('main', u, 1.76, v, 0.09, '#a8582c', 1, 1.45, 1, 1);
    solid(u - 0.34, u + 0.34, V1 - 0.72, V1, 2.7);
  }
  // round timer housing (the live face is its own small canvas, see makeTimer)
  const tu = (sbU[0] + sbU[1]) / 2;
  P.timer = { u: tu, y: 2.66, v: V1 - 0.078 };
  box('main', tu, 2.45, V1 - 0.04, 0.78, 0.42, 0.07, '#111114');
  box('main', tu, 2.87, V1 - 0.03, 0.06, 0.12, 0.04, STEEL);
  // water cooler beside the ring corner
  const wu = Math.min(ru0 - 0.3, sbU[1] + 0.62);
  box('main', wu, 0, V1 - 0.22, 0.32, 0.98, 0.32, '#e8e8e4', { [MV]: [null, '#f0f0ec'] });
  cyl('main', wu, 0.98, V1 - 0.22, 0.13, 0.13, 0.4, 12, '#7ab8e0');
  box('main', wu - 0.06, 0.74, V1 - 0.38, 0.04, 0.05, 0.03, '#2060c8');
  box('main', wu + 0.06, 0.74, V1 - 0.38, 0.04, 0.05, 0.03, '#d02020');
  cyl('main', wu - 0.22, 0.55, V1 - 0.2, 0.04, 0.04, 0.3, 8, '#f4f4f4');
  solid(wu - 0.2, wu + 0.2, V1 - 0.42, V1, 2.7);
  // big wall logo behind the ring + light rig poster space
  pic('main', rcu, 2.68, V1 - 0.015, 1, 0, Math.min(2.6, RS - 0.4), 0.76, CL.logo);

  // ── right wall: belt case and a poster behind the ring ──
  box('main', UR - 0.04, 1.88, rcv - 0.55, 0.06, 0.62, 1.05, '#4a0e12');
  box('main', UR - 0.08, 2.15, rcv - 0.55, 0.02, 0.1, 0.92, '#141210');
  pic('main', UR - 0.095, 2.2, rcv - 0.55, 0, -1, 0.3, 0.17, CL.belt);
  for (const dv of [-0.32, 0.32]) box('main', UR - 0.09, 2.16, rcv - 0.55 + dv, 0.015, 0.08, 0.13, '#d8b040');
  pic('main', UR - 0.015, 2.32, rcv + 0.85, 0, -1, 0.5, 0.74, CL.poster4);
  pic('main', UR - 0.015, 2.32, rcv + 1.5, 0, -1, 0.5, 0.74, CL.poster0);

  // ── right wall by the window: rope board, dumbbells, gloves, mitts, schedule, plate tree, kettlebells ──
  const rv = 1.45, rvE = Math.min(3.25, rv + 1.8), rack0 = UR - 0.55;
  box('main', UR - 0.03, 1.2, V0 + 0.6, 0.03, 0.8, 0.62, '#c8b48a');
  if (HI) {
    for (let i = 0; i < 3; i++) {
      const v = V0 + 0.4 + i * 0.2, col = ['#c8202a', '#1f3f9a', '#e8b820'][i];
      box('main', UR - 0.07, 1.86, v, 0.05, 0.03, 0.03, CHROME);
      rodTo('main', [UR - 0.08, 1.86, v], [UR - 0.1, 1.25, v - 0.05], 0.008, 4, col);
      rodTo('main', [UR - 0.08, 1.86, v], [UR - 0.1, 1.25, v + 0.05], 0.008, 4, col);
      box('main', UR - 0.1, 1.15, v - 0.05, 0.03, 0.12, 0.03, '#222');
      box('main', UR - 0.1, 1.15, v + 0.05, 0.03, 0.12, 0.03, '#222');
    }
    for (let i = 0; i < 3; i++) { const v = V0 + 0.42 + i * 0.26; sph('main', UR - 0.2, 0.11, v, 0.1, '#1c1c1e', 1, 0.95, 1, 1); box('main', UR - 0.2, 0.18, v, 0.025, 0.1, 0.12, '#1c1c1e'); }
  }
  solid(UR - 0.35, UR, V0 + 0.25, V0 + 1.05, 0.5);
  // dumbbell rack (two tiers)
  box('main', (rack0 + UR) / 2, 0, (rv + rvE) / 2, UR - rack0, 0.05, rvE - rv, STEEL);
  for (const v of [rv + 0.03, rvE - 0.03]) box('main', (rack0 + UR) / 2, 0, v, UR - rack0, 0.78, 0.05, STEEL);
  for (const [y, du] of [[0.34, 0], [0.7, 0.08]]) box('main', (rack0 + UR) / 2 + du, y, (rv + rvE) / 2, UR - rack0 - 0.08, 0.035, rvE - rv, '#3a3c40');
  if (HI) {
    const n = Math.max(2, Math.floor((rvE - rv) / 0.28));
    for (let t = 0; t < 2; t++) for (let i = 0; i < n; i++) {
      const v = rv + 0.18 + i * ((rvE - rv - 0.36) / (n - 1)), k = t * n + i, hr = 0.05 + 0.008 * (k % n), y = (t ? 0.735 : 0.375) + hr;
      const uc = (rack0 + UR) / 2 + (t ? 0.08 : 0);
      rod('main', uc, y, v, 0.016, 0.34, 'u', 5, CHROME);
      rod('main', uc - 0.13, y, v, hr, 0.07, 'u', 6, '#1c1c1e');
      rod('main', uc + 0.13, y, v, hr, 0.07, 'u', 6, '#1c1c1e');
    }
  }
  solid(rack0 - 0.03, UR, rv, rvE, 0.85);
  // glove bar + gloves hanging in pairs
  box('main', UR - 0.05, 1.86, (rv + rvE) / 2, 0.04, 0.04, rvE - rv, CHROME);
  if (HI) {
    const GC = ['#c8202a', '#1f3f9a', '#151515', '#e0a818', '#c8202a', '#f2f2ee'];
    const n = 6;
    for (let i = 0; i < n; i++) {
      const v = rv + 0.17 + i * ((rvE - rv - 0.34) / (n - 1)), col = GC[i % GC.length];
      for (const dv of [-0.065, 0.065]) {
        sph('main', UR - 0.15, 1.6, v + dv, 0.1, col, 1.05, 1.3, 0.75, 1);
        cyl('main', UR - 0.15, 1.73, v + dv, 0.055, 0.06, 0.1, 8, col === '#f2f2ee' ? '#c8202a' : '#f2f2ee');
        rodTo('main', [UR - 0.15, 1.82, v + dv], [UR - 0.06, 1.88, v], 0.006, 3, '#f2f2ee');
      }
    }
  }
  // shelf with mitts, wraps and headgear
  box('main', UR - 0.15, 2.12, (rv + rvE) / 2, 0.3, 0.03, rvE - rv, '#7a5a3a');
  for (const v of [rv + 0.15, rvE - 0.15]) box('main', UR - 0.04, 2.0, v, 0.02, 0.12, 0.03, STEEL);
  if (HI) {
    for (let i = 0; i < 4; i++) sph('main', UR - 0.16, 2.17 + (i % 2) * 0.05, rv + 0.25 + i * 0.12, 0.11, i % 2 ? '#c8202a' : '#1a1a1a', 1, 0.3, 0.85, 1);
    for (let i = 0; i < 5; i++) cyl('main', UR - 0.14, 2.15, rv + 0.95 + i * 0.07, 0.03, 0.03, 0.06, 8, ['#c8202a', '#1f3f9a', '#151515', '#f2f2ee', '#e0a818'][i]);
    sph('main', UR - 0.16, 2.26, rvE - 0.3, 0.12, '#c8202a', 1, 1.1, 1, 1);
    sph('main', UR - 0.16, 2.26, rvE - 0.55, 0.12, '#1f3f9a', 1, 1.1, 1, 1);
  }
  pic('main', UR - 0.015, 2.62, (rv + rvE) / 2, 0, -1, 1.25, 0.48, CL.sched);
  // plate tree
  const ptv = Math.min(rvE + 0.55, rv0 - 0.45), ptu = UR - 0.42;
  cyl('main', ptu, 0, ptv, 0.03, 0.03, 1.05, 6, STEEL);
  box('main', ptu, 0, ptv, 0.5, 0.04, 0.08, STEEL); box('main', ptu, 0, ptv, 0.08, 0.04, 0.5, STEEL);
  for (const [dy, du, r] of [[0.3, -1, 0.22], [0.3, 1, 0.22], [0.68, -1, 0.16], [0.68, 1, 0.16]]) {
    rod('main', ptu + du * 0.12, dy, ptv, 0.015, 0.24, 'u', 5, CHROME);
    for (let k = 0; k < 2; k++) rod('main', ptu + du * (0.06 + k * 0.045), dy, ptv, r, 0.04, 'u', 14, '#18181a', CL.plate);
  }
  circ(ptu, ptv, 0.28, 1.1);
  pic('main', UR - 0.015, 1.85, ptv, 0, -1, 0.46, 0.68, CL.poster5);
  // flat bench with a towel and a bottle
  const bu = Math.max(ru0 + 1.8, 2.3) + 0.55, bv = (rv + rvE) / 2 + 0.1;
  box('main', bu, 0.36, bv, 1.2, 0.1, 0.3, '#5a1a1c');
  for (const du of [-0.45, 0.45]) { box('main', bu + du, 0, bv, 0.06, 0.36, 0.06, STEEL); box('main', bu + du, 0, bv, 0.08, 0.03, 0.42, STEEL); }
  box('main', bu, 0.18, bv, 0.9, 0.05, 0.06, STEEL);
  if (HI) { box('main', bu - 0.3, 0.46, bv, 0.32, 0.02, 0.26, '#f2f2ee'); cyl('main', bu + 0.42, 0.46, bv + 0.06, 0.035, 0.035, 0.2, 8, '#38a0d8'); cyl('main', bu + 0.42, 0.66, bv + 0.06, 0.02, 0.02, 0.03, 6, '#f2f2ee'); }
  solid(bu - 0.62, bu + 0.62, bv - 0.21, bv + 0.21, 0.5);
  // medicine balls by the ring steps
  if (HI) for (let i = 0; i < 3; i++) sph('main', su + 0.95 + i * 0.36, 0.15, rv0 - 0.24, 0.15, ['#3a5a2a', '#7a1e1e', '#1e3a6a'][i], 1, 1, 1, 1);

  // ── front left: desk with the logbook, rules, calendar; shoe rack by the door ──
  const du0 = UL + 0.05, du1 = UL + 0.65, dv0 = V0 + 0.25, dv1 = Math.min(vf0 - 0.3, V0 + 1.45);
  box('main', (du0 + du1) / 2, 0.71, (dv0 + dv1) / 2, du1 - du0, 0.04, dv1 - dv0, '#7a5a3a');
  box('main', (du0 + du1) / 2, 0, (dv0 + dv1) / 2, du1 - du0 - 0.06, 0.71, dv1 - dv0 - 0.08, '#3a3c40', { [PU]: [null, '#46484c'] });
  if (HI) {
    box('main', (du0 + du1) / 2 + 0.05, 0.75, (dv0 + dv1) / 2, 0.24, 0.015, 0.34, '#f4f2ea', { ry: 0.1 });
    box('main', (du0 + du1) / 2 + 0.05, 0.765, (dv0 + dv1) / 2 + 0.001, 0.008, 0.002, 0.3, '#888', { ry: 0.1 });
    box('main', du0 + 0.16, 0.75, dv1 - 0.18, 0.22, 0.11, 0.1, '#2a2a2a', { [PU]: CL.radio });
    cyl('main', du0 + 0.25, 0.75, dv0 + 0.16, 0.06, 0.05, 0.1, 10, '#6a4a2c');
    for (let i = 0; i < 4; i++) cyl('main', du0 + 0.22 + (i % 2) * 0.06, 0.85, dv0 + 0.13 + (i >> 1) * 0.06, 0.025, 0.025, 0.05, 6, ['#c8202a', '#f2f2ee', '#1f3f9a', '#151515'][i]);
    cyl('main', du0 + 0.42, 0.75, dv1 - 0.38, 0.03, 0.03, 0.012, 10, '#d8d8d8');
  }
  solid(du0, du1, dv0, dv1, 0.9);
  pic('main', UL + 0.015, 1.65, (dv0 + dv1) / 2 - 0.15, 0, 1, 0.55, 0.7, CL.rules);
  pic('main', UL + 0.015, 1.65, Math.min(dv1 - 0.05, mv0 - 0.2), 0, 1, 0.3, 0.39, CL.calendar);
  // shoe rack against the front wall, left of the door (slippers inside)
  const sr0 = -2.45, sr1 = -1.35, sv = V0 + 0.04;
  box('main', (sr0 + sr1) / 2, 0, sv, sr1 - sr0, 0.9, 0.035, '#8a6a46');
  for (const u of [sr0, (sr0 + sr1) / 2, sr1]) box('main', u, 0, sv + 0.17, 0.03, 0.9, 0.34, '#9a7a52');
  for (const y of [0, 0.3, 0.6, 0.88]) box('main', (sr0 + sr1) / 2, y, sv + 0.17, sr1 - sr0, 0.025, 0.34, '#9a7a52');
  if (HI) {
    const SC = ['#2a2a2c', '#f2f2ee', '#c8202a', '#1f3f9a', '#3a3a3c', '#e0a818'];
    let k = 0;
    for (const y of [0.025, 0.325, 0.625]) for (const uc of [sr0 + 0.27, sr1 - 0.27]) {
      if (k === 4) { k++; continue; }
      for (const d of [-0.07, 0.07]) box('main', uc + d, y, sv + 0.18, 0.1, 0.09, 0.28, SC[k % SC.length]);
      k++;
    }
    box('main', -1.9, 0.913, sv + 0.17, 0.3, 0.15, 0.012, '#ffffff', { [MV]: CL.shoesign, [PV]: CL.shoesign, rx: -0.12 });
  }
  solid(sr0 - 0.02, sr1 + 0.02, V0, sv + 0.36, 0.95);

  // ── posters above the mirrors ──
  const pv = [vf0 + 0.95, vf0 + 1.75, vmid + 0.85, vmid + 1.65];
  ['poster1', 'poster2', 'poster3', 'poster0'].forEach((n, i) => { if (pv[i] < V1 - 0.6) pic('main', UL + 0.015, 2.66, pv[i], 0, 1, 0.42, 0.62, CL[n]); });

  // ── ceiling: duct, battens, ring light rig ──
  const dU = Math.min(-1.2, uf + 2.6), dY = H - 0.36;
  rod('main', dU, dY, (V0 + 0.5 + V1) / 2, 0.2, V1 - V0 - 0.5, 'v', 12, '#9aa0a6');
  for (let v = V0 + 0.9; v < V1 - 0.2; v += 1.25) {
    rod('main', dU, dY, v, 0.212, 0.04, 'v', 12, '#7e848a');
    if (HI) box('main', dU, dY + 0.2, v, 0.04, H - dY - 0.2, 0.025, '#5a5e64');
  }
  cyl('main', dU, dY, V0 + 0.25, 0.2, 0.2, 0.02, 12, '#6a7076', { rx: Math.PI / 2 });
  for (const v of [V0 + 2.4, (V0 + V1) / 2 + 1.2]) { box('main', dU, dY - 0.26, v, 0.34, 0.08, 0.34, '#c8ccd0'); box('main', dU, dY - 0.265, v, 0.28, 0.012, 0.28, '#3a3e44'); }
  const batten = (u, v0, v1) => {
    for (let v = v0; v + 1.2 <= v1 + 0.01; v += 1.55) {
      box('main', u, H - 0.36, v + 0.6, 0.17, 0.07, 1.2, '#d8dcde');
      box('hot', u, H - 0.373, v + 0.6, 0.11, 0.014, 1.14, '#f4f8ff');
      for (const dv of [0.15, 1.05]) box('main', u, H - 0.29, v + dv, 0.012, 0.29, 0.012, '#6a6e72');
    }
  };
  batten(uf + 1.0, V0 + 0.8, V1 - 0.6);
  batten(Math.min(ru0 + 1.2, UR - 1.2), V0 + 0.8, rv0 - 0.3);
  batten(-0.25, V0 + 1.0, rv0 + 0.4);
  // ring rig: square truss with four lamps aimed at the canvas
  const rq = (RS - 1.3) / 2, rY = H - 0.3;
  rod('main', rcu, rY, rcv - rq, 0.03, rq * 2, 'u', 6, '#1a1a1c'); rod('main', rcu, rY, rcv + rq, 0.03, rq * 2, 'u', 6, '#1a1a1c');
  rod('main', rcu - rq, rY, rcv, 0.03, rq * 2, 'v', 6, '#1a1a1c'); rod('main', rcu + rq, rY, rcv, 0.03, rq * 2, 'v', 6, '#1a1a1c');
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const u = rcu + a * rq, v = rcv + b * rq;
    box('main', u, rY + 0.03, v, 0.015, H - rY - 0.03, 0.015, '#4a4e52');
    box('main', u, rY - 0.2, v, 0.34, 0.16, 0.34, '#18181a');
    box('hot', u, rY - 0.212, v, 0.28, 0.014, 0.28, '#fff6e4');
  }
  box('glow', rcu, rY - 0.05, rcv, 0.5, 0.05, 0.5, '#f0f0e8');

  // ── industrial wall fan over the ring corner ──
  if (HI) {
    const fu = UR - 0.3, fv = V1 - 0.9;
    box('main', UR - 0.05, 2.55, fv, 0.06, 0.2, 0.16, STEEL);
    cyl('main', fu, 2.62, fv, 0.27, 0.27, 0.14, 14, '#2a2c30', { rz: Math.PI / 2 + 0.25, open: true });
    cyl('main', fu, 2.62, fv, 0.06, 0.06, 0.08, 8, '#6a6e72', { rz: Math.PI / 2 + 0.25 });
  }

  // ── TV on the right wall above the rope board, red sprinkler pipe, hand wraps drying, trophies, weigh-in scale ──
  box('main', UR - 0.06, 2.22, V0 + 0.62, 0.06, 0.46, 0.76, '#111114');
  pic('glow', UR - 0.092, 2.45, V0 + 0.62, 0, -1, 0.7, 0.4, CL.tv, '#ffffff');
  box('main', UR - 0.03, 2.38, V0 + 0.62, 0.03, 0.1, 0.12, STEEL);
  rod('main', Math.min(2.6, UR - 1.4), H - 0.14, (V0 + V1) / 2, 0.035, V1 - V0 - 0.3, 'v', 6, '#b8202a');
  if (HI) for (let v = V0 + 1.4; v < V1 - 0.6; v += 2.8) { cyl('main', Math.min(2.6, UR - 1.4), H - 0.26, v, 0.012, 0.012, 0.1, 4, '#c8a040'); cyl('main', Math.min(2.6, UR - 1.4), H - 0.29, v, 0.035, 0.02, 0.025, 8, '#d8d8d8'); }
  if (HI) {
    const A = [uf, YB - 0.7, vf1], B = [UL + 0.03, YB - 0.55, vf1 + 0.75];
    rodTo('main', A, B, 0.004, 3, '#e8e8e8');
    const WC = ['#c8202a', '#f2f2ee', '#151515', '#1f3f9a', '#c8202a'];
    for (let i = 0; i < 5; i++) {
      const k = (i + 0.7) / 5.4, u = A[0] + (B[0] - A[0]) * k, y = A[1] + (B[1] - A[1]) * k - 0.02, v = A[2] + (B[2] - A[2]) * k;
      box('main', u, y - 0.5, v, 0.05, 0.5, 0.008, WC[i], { ry: Math.atan2(B[2] - A[2], B[0] - A[0]) + Math.PI / 2 });
    }
    // trophies on a shelf beside the belt
    const tv = rcv - 1.6;
    box('main', UR - 0.13, 1.92, tv, 0.24, 0.03, 0.9, '#7a5a3a');
    for (let i = 0; i < 4; i++) {
      const v = tv - 0.33 + i * 0.22, hh = [0.32, 0.22, 0.42, 0.26][i];
      box('main', UR - 0.13, 1.95, v, 0.09, 0.05, 0.09, '#2a1a10');
      cyl('main', UR - 0.13, 2.0, v, 0.012, 0.012, hh * 0.45, 5, '#d8b040');
      cyl('main', UR - 0.13, 2.0 + hh * 0.45, v, 0.055, 0.02, hh * 0.4, 10, '#e8c050');
      sph('main', UR - 0.13, 2.0 + hh * 0.9, v, 0.025, '#e8c050', 1, 1, 1, 0);
    }
  }
  // doctor's beam scale for weigh-ins, between the desk and the shoe rack
  {
    const cu = UL + 1.15, cv = V0 + 0.4;
    box('main', cu, 0, cv, 0.36, 0.08, 0.42, '#c8ccd0'); box('main', cu, 0.08, cv, 0.3, 0.01, 0.34, '#1a1a1a');
    box('main', cu, 0.08, cv - 0.17, 0.06, 1.32, 0.05, '#d8dcde');
    box('main', cu, 1.36, cv - 0.17, 0.1, 0.12, 0.07, '#c8ccd0');
    box('main', cu, 1.44, cv - 0.15, 0.5, 0.02, 0.025, '#e8e8e8'); box('main', cu + 0.11, 1.43, cv - 0.15, 0.03, 0.04, 0.04, '#333');
    box('main', cu, 1.3, cv - 0.15, 0.5, 0.02, 0.025, '#e8e8e8'); box('main', cu - 0.08, 1.29, cv - 0.15, 0.03, 0.04, 0.04, '#333');
    if (HI) { box('main', cu, 1.48, cv - 0.18, 0.012, 0.55, 0.012, '#d8dcde'); box('main', cu, 1.9, cv - 0.11, 0.025, 0.012, 0.14, '#d8dcde'); }
    solid(cu - 0.2, cu + 0.2, cv - 0.22, cv + 0.22, 1.5, 'furniture-post');
  }

  // ── people ──
  const RY = R.y + RH;
  person(rcu - 0.65, rcv + 0.25, 1, -0.25, { pose: 'stand', look: { outfit: 'casual', seed: 2104 }, y: RY });
  person(rcu + 0.55, rcv - 0.05, -1, 0.25, { pose: 'talk', look: { outfit: 'elder', seed: 1979 }, glance: true, y: RY });
  person(uf + 2.05, bagV[1] + 1.15, -1, 0, { pose: 'stand', look: { outfit: 'casual', seed: 4242 } });

  // ── collision for the ring: canvas (you can land on it) inside four rope walls ──
  solid(ru0, ru1, rv0, rv1, RH);
  const t = 0.06, top = RH + 1.36;
  // front rope wall with a gap over the steps: walk up the steps and duck between the ropes
  if (su - 0.55 > pu0 + t) solid(pu0 - t, su - 0.55, pv0 - t, pv0 + t, top);
  solid(su + 0.55, pu1 + t, pv0 - t, pv0 + t, top);
  solid(pu0 - t, pu1 + t, pv1 - t, pv1 + t, top);
  solid(pu0 - t, pu0 + t, pv0 - t, pv1 + t, top); solid(pu1 - t, pu1 + t, pv0 - t, pv1 + t, top);
  solid(su - 0.31, su + 0.31, rv0 - 0.5, rv0 - 0.25, RH / 3);
  solid(su - 0.31, su + 0.31, rv0 - 0.25, rv0, RH * 2 / 3);
}

// ── swinging heavy bags: one small mesh each, hung from a pivot at the hook ──
function makeBag(P, vb, cl) {
  const list = [], YB = P.YB, BT = 1.95, BL = 1.15, br = 0.18;
  const top = BT - YB, bot = top - BL;           // local y (≤ 0) of the bag top / bottom under the hook
  const lk = (y, ry) => { const g = new THREE.BoxGeometry(0.045, 0.085, 0.014); tint(g, '#9aa0a8'); faceUV(g, null); return put(list, g, 0, y, 0, ry); };
  const chainBot = top + 0.35;
  for (let y = -0.04, k = 0; y > chainBot; y -= 0.07, k++) lk(y - 0.04, k % 2 ? Math.PI / 2 : 0);
  { const g = new THREE.CylinderGeometry(0.03, 0.03, 0.05, 8); tint(g, '#6a6e74'); whole(g, null); put(list, g, 0, chainBot - 0.02, 0); }
  for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) rodTo(list, [0, chainBot - 0.04, 0], [a * br * 0.7, top + 0.02, b * br * 0.7], 0.006, 3, '#3a3a3c');
  { const g = new THREE.CylinderGeometry(br + 0.006, br + 0.006, 0.05, 16); tint(g, '#141214'); whole(g, null); put(list, g, 0, top - 0.02, 0); }
  { const g = new THREE.CylinderGeometry(br, br * 0.97, BL, 16, 1); tint(g, '#ffffff'); whole(g, cl); put(list, g, 0, (top + bot) / 2, 0); }
  { const g = new THREE.CylinderGeometry(br * 0.97, br * 0.9, 0.05, 16); tint(g, '#1a1416'); whole(g, null); put(list, g, 0, bot - 0.02, 0); }
  const geo = mergeAll(list);
  const mesh = rooms.prep(new THREE.Mesh(geo, matMain()));
  const pivot = new THREE.Object3D();
  const p = W(P.uf, vb);
  pivot.position.set(p.x, R.y + YB, p.z); pivot.rotation.set(0, TH, 0, 'YXZ');
  pivot.add(mesh); GRP.add(pivot); MESHES.push(mesh);
  const bag = { pivot, mesh, px: 0, pz: 0, vx: 0, vz: 0, live: false };
  BAGS.push(bag);
  // combat target: the bag body
  const tgt = { x: p.x, z: p.z, y: R.y + BT - BL, r: br + 0.02, h: BL, onHit: (dmg, info) => hitBag(bag, dmg, info) };
  try { const h = combat.addTarget?.(tgt); if (h) TARGETS.push(h); } catch (e) { /* combat not ready */ }
  circ(P.uf, vb, br + 0.02, 0.8);          // low top (≤ 1 m) so combat's wall test never blocks a punch at the bag
  return { geo, bag, x: p.x, z: p.z };
}
function hitBag(bag, dmg, info) {
  let dx = info && info.dx, dz = info && info.dz;
  if (!(Math.abs(dx) + Math.abs(dz) > 1e-4)) { const pp = G.player && G.player.pos; dx = pp ? bag.pivot.position.x - pp.x : 1; dz = pp ? bag.pivot.position.z - pp.z : 0; }
  const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
  const c = Math.cos(TH), s = Math.sin(TH);
  const lx = dx * c - dz * s, lz = dx * s + dz * c;          // world direction → pivot frame
  const k = Math.min(2.4, 0.45 + (dmg || 10) * 0.035 + (info && info.kb ? info.kb * 0.08 : 0));
  bag.vx += lx * k; bag.vz += lz * k; bag.live = true;
}
let MAT_MAIN = null;
function matMain() { return MAT_MAIN || (MAT_MAIN = rooms.litMat(0xffffff, { kind: KIND, map: ATLAS, vertexColors: true, roughness: 0.62 })); }

// ── live round timer (own 256×128 canvas, redrawn once a second while the room is visible) ──
function makeTimer(P) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const list = [];
  pic(list, P.timer.u, P.timer.y, P.timer.v - 0.002, 1, 0, 0.72, 0.36, { u0: 0, u1: 1, v0: 0, v1: 1 });
  const geo = mergeAll(list);
  const mat = rooms.litMat(0xffffff, { kind: KIND, map: tex, vertexColors: true, glow: 1.6, roughness: 0.4 });
  const m = rooms.prep(new THREE.Mesh(geo, mat));
  const o = W(0, 0); m.position.set(o.x, R.y, o.z); m.rotation.y = TH; m.name = R.id + '-timer';
  GRP.add(m); MESHES.push(m);
  TIMER = { tex, ctx: cv.getContext('2d'), t: 75 + Math.random() * 120, sec: -1 };
  drawTimer();
  return geo;
}
const ROUND = 180, REST = 60;
function drawTimer() {
  const c = TIMER.ctx, cyc = ROUND + REST, tt = TIMER.t % cyc, rest = tt >= ROUND, left = Math.ceil(rest ? cyc - tt : ROUND - tt);
  const rn = 1 + (Math.floor(TIMER.t / cyc) % 12), warn = !rest && left <= 30;
  c.fillStyle = '#060607'; c.fillRect(0, 0, 256, 128);
  c.fillStyle = '#1a1a1c'; c.fillRect(4, 4, 248, 120);
  c.fillStyle = '#060607'; c.fillRect(10, 26, 170, 92);
  const mm = Math.floor(left / 60), ss = left % 60, txt = `${mm}:${String(ss).padStart(2, '0')}`;
  c.font = 'bold 76px "Courier New",Courier,monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = 'rgba(90,10,10,.55)'; c.fillText('8:88', 95, 74);
  c.fillStyle = rest ? '#ff3a2a' : warn ? '#ffc020' : '#ff5a3a'; c.fillText(txt, 95, 74);
  c.font = 'bold 15px Helvetica,Arial,sans-serif'; c.fillStyle = '#c8c8c8'; c.textAlign = 'left'; c.fillText(rest ? 'REST  休憩' : `ROUND ${rn}`, 12, 15);
  c.textAlign = 'center';
  const lamp = (y, on, col, lab) => { c.fillStyle = on ? col : '#222'; c.beginPath(); c.arc(218, y, 13, 0, Math.PI * 2); c.fill(); c.font = 'bold 9px Helvetica,Arial,sans-serif'; c.fillStyle = '#888'; c.fillText(lab, 218, y + 21); };
  lamp(30, !rest && !warn, '#30e060', 'GO');
  lamp(78, rest || warn, rest ? '#ff3030' : '#ffc020', rest ? 'REST' : '30s');
  c.font = 'bold 10px ' + JP_FONT; c.fillStyle = '#d8262e'; c.textAlign = 'right'; c.fillText('神楽', 180, 15);
  TIMER.tex.needsUpdate = true;
}

function finish() {
  const kind = KIND;
  const mats = {
    main: matMain(),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.6, roughness: 0.25, metalness: 0.1 }),
    hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.4, roughness: 0.5 }),
  };
  const o = W(0, 0), ox = o.x, oz = o.z;
  let calls = 0, tris = 0;
  for (const k of ['main', 'glow', 'hot']) {
    if (!L[k].length) continue;
    const geo = mergeAll(L[k]); L[k].length = 0;
    const m = rooms.prep(new THREE.Mesh(geo, mats[k]));
    m.position.set(ox, R.y, oz); m.rotation.y = TH; m.name = R.id + '-' + k;
    GRP.add(m); MESHES.push(m);
    calls++; tris += geo.attributes.position.count / 3;
  }
  return { calls, tris };
}

function teardown() {
  for (const c of COLS) { try { removeCollider(c); } catch (_) { /* ignore */ } }
  for (const s of SPOTS) { try { removeSpot(s); } catch (_) { /* ignore */ } }
  for (const h of PEOPLE) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
  for (const t of TARGETS) { try { combat.removeTarget?.(t); } catch (_) { /* ignore */ } }
  for (const m of MESHES) { try { (m.parent && m.parent !== GRP ? m.parent : m).removeFromParent(); m.geometry.dispose(); } catch (_) { /* ignore */ } }
  COLS.length = SPOTS.length = PEOPLE.length = TARGETS.length = MESHES.length = BAGS.length = 0;
  L.main.length = L.glow.length = L.hot.length = 0;
  TIMER = null; built = false;
}

export function init() {
  if (built) return;
  const room = ROOMS.find(r => r && r.kind === KIND && r.door && !r.upper);
  if (!room) return;                              // shell not there (yet): do nothing
  R = room; GRP = rooms.group(room); TH = rooms.yawIn(room);
  if (!GRP) return;
  HI = !G.quality || G.quality.level !== 'low';
  try {
    const P = plan(room);
    paintAtlas(P);
    build(P);
    const s = finish();
    let calls = s.calls, tris = s.tris;
    for (let i = 0; i < 3; i++) { const b = makeBag(P, P.bagV[i], CL[['bagA', 'bagB', 'bagC'][i]]); calls++; tris += b.geo.attributes.position.count / 3; }
    const tg = makeTimer(P); calls++; tris += tg.attributes.position.count / 3;
    // the mini-game spot: free floor in front of the red bag, facing it
    const bA = W(P.uf, P.bagV[0]), bx = bA.x, bz = bA.z, sp = W(P.uf + 0.85, P.bagV[0]);
    const spot = addSpot({ kind: 'gym-bag', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: Math.atan2(bx - sp.x, bz - sp.z), r: 1.0, label: 'Heavy bag', jp: 'サンドバッグ' });
    if (spot) SPOTS.push(spot);
    room.data = room.data || {}; room.data.furnished = 'rooms3/gym';
    STATS.calls = calls; STATS.tris = Math.round(tris); STATS.spots = SPOTS.length;
    STATS.spot = spot ? { kind: spot.kind, x: +spot.x.toFixed(2), z: +spot.z.toFixed(2), yaw: +spot.yaw.toFixed(3) } : null;
    STATS.people = PEOPLE.length; STATS.targets = TARGETS.length;
    built = true;
  } catch (e) {
    console.error('[rooms3/gym] ' + (e && e.message), e);
    teardown();
    throw e;
  }
}

const WN2 = 9.81 / 1.45, DAMP = 0.75, MAXA = 0.42;
export function update(dt) {
  if (!built || !GRP || !GRP.visible) return;
  dt = Math.min(dt || 0, 0.05);
  for (let i = 0; i < BAGS.length; i++) {
    const b = BAGS[i];
    if (!b.live) continue;
    const n = dt > 0.02 ? 2 : 1, h = dt / n;
    for (let k = 0; k < n; k++) {
      b.vx += (-WN2 * b.px - DAMP * b.vx) * h; b.vz += (-WN2 * b.pz - DAMP * b.vz) * h;
      b.px += b.vx * h; b.pz += b.vz * h;
    }
    if (Math.abs(b.px) > MAXA) { b.px = Math.sign(b.px) * MAXA; b.vx *= -0.3; }
    if (Math.abs(b.pz) > MAXA) { b.pz = Math.sign(b.pz) * MAXA; b.vz *= -0.3; }
    b.pivot.rotation.set(-b.pz, TH, b.px, 'YXZ');
    if (Math.abs(b.px) + Math.abs(b.pz) + Math.abs(b.vx) + Math.abs(b.vz) < 2e-4) { b.px = b.pz = b.vx = b.vz = 0; b.live = false; b.pivot.rotation.set(0, TH, 0, 'YXZ'); }
  }
  if (TIMER) {
    TIMER.t += dt;
    const s = Math.floor(TIMER.t);
    if (s !== TIMER.sec) { TIMER.sec = s; drawTimer(); }
  }
}
