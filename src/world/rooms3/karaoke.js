// rooms3/karaoke.js — furnishing of the round-3 room of kind "karaoke" (Karaoke Utage カラオケ 宴; one agent owns this file).
//
// PROGRESS NOTES (round 3)
//   done        — whole room: reception (counter, price board by the half hour, song-book wall + tablet dock, neon,
//                 hanging promo monitor, umbrella stand, A-board), glass partition with a door frame (no leaf), one party
//                 room (U sofa, low table with tambourines / maracas / two mics / drinks menu / glasses, KOEBOX rack,
//                 speakers, big lyric screen with colour bars + bouncing invented lyrics, disco ball with moving spots,
//                 colour-cycling strip lights, exit door, intercom), people, collision, the 'karaoke' spot.
//   in progress — nothing.   not started — nothing planned.
//
// Layout (room-local frame of rooms.js: u right as you walk in, v into the room; everything derives from the shell):
//   reception v ∈ [v0, vP]: counter along the left wall, price board behind it, song books along the right wall.
//   partition at v = vP (glass + header with the neon logo), opening at the right end (u ∈ [Hw-1.62, Hw-0.38]).
//   party room v ∈ [vP, v1]: lyric screen on the RIGHT wall facing -u, U sofa = left wall + partition leg + back leg,
//   open toward the screen; the singer stands at (Hw-1.3, mid) facing the screen.
// Draw calls: main, glow, hot, glass (atlas), screen (animated canvas), ball, spots (instanced), strips = 8.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, tint, JP_FONT } from '../../core/util.js';

let ROOM = null, BUILT = false, TRIED = 9; // TRIED starts high: the first update() looks at once (main.js may not call init())
const ST = { calls: 0, tris: 0, spots: [] };
export function stats() { return { calls: ST.calls, tris: ST.tris, spots: ST.spots.slice(), people: HANDLES.length, atlasFull: ATLAS_FULL }; }

// ═════════════════════════════════════════ atlas (one 1024² canvas) ═════════════════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null;
let ax = 0, ay = 0, rowH = 0;
const CL = {};
let WU = 0.5, WV = 0.5, GU = 0.5, GV = 0.5, ATLAS_FULL = false;
function cell(name, w, h, draw) {
  if (ax + w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
  const x = ax + 2, y = ay + 2;
  ax += w + 4; rowH = Math.max(rowH, h);
  if (y + h > AS) { console.warn('[karaoke] atlas full at ' + name); ATLAS_FULL = true; }
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[karaoke] paint ' + name, e); }
  AX.restore();
  const c = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  CL[name] = c; return c;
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
/** Neon text: coloured halo + white-hot core. */
function N(c, s, x, y, px, col, o = {}) {
  c.save(); c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  c.shadowColor = col; c.shadowBlur = px * 0.5; c.lineJoin = 'round';
  c.strokeStyle = col; c.lineWidth = Math.max(2, px * 0.09); c.strokeText(s, x, y);
  c.shadowBlur = px * 0.25; c.strokeText(s, x, y);
  c.shadowBlur = 0; c.strokeStyle = 'rgba(255,255,255,0.92)'; c.lineWidth = Math.max(1, px * 0.035); c.strokeText(s, x, y);
  c.restore();
}
const SONG_COL = ['#c8203a', '#1d4fa0', '#e8a21a', '#1f8a52', '#6a2a9a', '#e05a96', '#2a2a30', '#18a0b8', '#d8d0c0', '#a8302a'];

function paintAtlas() {
  AC = document.createElement('canvas'); AC.width = AS; AC.height = AS; AX = AC.getContext('2d');
  AX.fillStyle = '#808080'; AX.fillRect(0, 0, AS, AS);
  const R = rng(4417);
  // rows packed to fit 1024² (shelf packer follows call order): 320 / 180 / 150 / 100 / 64 / 64 / 64 / 32 px
  cell('price', 512, 320, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#24103a'); g.addColorStop(1, '#120820'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#ffcc4a'; c.lineWidth = 4; rr(c, 6, 6, w - 12, h - 12, 10); c.stroke();
    T(c, '料金表', 150, 36, 34, '#ffd34a'); T(c, 'PRICE LIST', 330, 38, 22, '#ff8ad8', { w: '800' });
    T(c, '30分 / 1名様 · per person, 30 min', w / 2, 70, 15, '#e8dcff', { w: '600' });
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(16, 86, w - 32, 30);
    T(c, '平日 MON–FRI', 318, 101, 16, '#ffffff'); T(c, '土日祝 WEEKEND', 444, 101, 16, '#ffffff');
    const rows = [['昼 DAY', '11:00–18:00', '¥180', '¥240'], ['夜 NIGHT', '18:00–翌5:00', '¥320', '¥380'], ['フリータイム', 'FREE TIME 〜18:00', '¥1,280', '¥1,580'], ['深夜パック', 'LATE PACK 23:00–5:00', '¥1,800', '¥2,100']];
    rows.forEach((r, i) => {
      const y = 140 + i * 38;
      T(c, r[0], 24, y - 6, 18, '#ffffff', { a: 'left' }); T(c, r[1], 24, y + 12, 11, '#bfb0e0', { a: 'left', w: '600' });
      T(c, r[2], 318, y, 24, '#ffe27a'); T(c, r[3], 444, y, 24, '#ffe27a');
      c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(16, y + 20, w - 32, 1);
    });
    c.fillStyle = '#ff4fa8'; rr(c, 16, 282, 228, 28, 6); c.fill(); T(c, '学生 STUDENT 20% OFF', 130, 296, 15, '#fff');
    c.fillStyle = '#28c8e8'; rr(c, 256, 282, 240, 28, 6); c.fill(); T(c, 'ドリンクバー付 +¥400', 376, 296, 15, '#08202a');
  });
  cell('logo', 400, 180, (c, w, h) => {
    c.fillStyle = '#0a0610'; c.fillRect(0, 0, w, h);
    N(c, '宴', 92, 92, 128, '#ff3fb4', { f: JP_FONT });
    N(c, 'UTAGE', 272, 66, 62, '#4ae8ff', { w: '900' });
    N(c, 'KARAOKE · カラオケ', 272, 128, 26, '#ffd34a');
  });
  cell('tablet', 64, 96, (c, w, h) => {
    c.fillStyle = '#0c0c12'; c.fillRect(0, 0, w, h); c.fillStyle = '#ff4fa8'; c.fillRect(4, 4, w - 8, 14); T(c, '選曲', 32, 11, 9, '#fff');
    for (let i = 0; i < 6; i++) { c.fillStyle = i === 1 ? '#3a8af0' : '#e8ecf4'; c.fillRect(6, 22 + i * 11, w - 12, 8); }
    c.fillStyle = '#ffd34a'; c.fillRect(6, 88, 24, 5); c.fillStyle = '#28c8e8'; c.fillRect(34, 88, 24, 5);
  });
  const wc = cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  const gc = cell('glasspx', 8, 8, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = 'rgba(220,236,246,0.13)'; c.fillRect(0, 0, w, h); });
  GU = (gc.u0 + gc.u1) / 2; GV = (gc.v0 + gc.v1) / 2;
  cell('rug', 160, 160, (c, w, h) => {
    c.fillStyle = '#2a0e3a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#d8a83a'; c.lineWidth = 3; c.strokeRect(6, 6, w - 12, h - 12); c.lineWidth = 1; c.strokeRect(12, 12, w - 24, h - 24);
    for (let i = 0; i < 26; i++) { const x = 20 + R() * (w - 40), y = 20 + R() * (h - 40), s = 3 + R() * 5; c.fillStyle = ['#ff4fa8', '#4ae8ff', '#ffd34a'][i % 3]; c.save(); c.translate(x, y); c.rotate(R() * 3); c.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5, rr2 = k % 2 ? s * 0.45 : s; c.lineTo(Math.cos(a) * rr2, Math.sin(a) * rr2); } c.fill(); c.restore(); }
  });
  cell('poster0', 128, 180, (c, w, h) => { // pop singer
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#ff9ad0'); g.addColorStop(1, '#7a3ae0'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 14; i++) { c.fillStyle = 'rgba(255,255,255,' + (0.2 + R() * 0.5) + ')'; c.beginPath(); c.arc(R() * w, R() * h * 0.6, 1 + R() * 3, 0, 7); c.fill(); }
    c.fillStyle = '#2a1430'; c.beginPath(); c.ellipse(64, 70, 26, 30, 0, 0, 7); c.fill();
    c.fillStyle = '#f4d0b8'; c.beginPath(); c.ellipse(64, 76, 17, 21, 0, 0, 7); c.fill();
    c.fillStyle = '#2a1430'; c.fillRect(38, 48, 52, 14);
    c.fillStyle = '#ffffff'; c.beginPath(); c.moveTo(30, 150); c.quadraticCurveTo(64, 92, 98, 150); c.fill();
    T(c, 'ミナト・ルカ', 64, 132, 15, '#fff'); T(c, '新曲「星屑タクシー」', 64, 154, 11, '#fff'); T(c, 'NOW ON KOEBOX', 64, 170, 9, '#ffe27a');
  });
  cell('poster1', 128, 180, (c, w, h) => { // band
    c.fillStyle = '#101820'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#28c8e8'; for (let i = 0; i < 4; i++) { c.fillRect(14 + i * 27, 60 - i * 6, 18, 70 + i * 6); }
    c.fillStyle = '#101820'; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(23 + i * 27, 56 - i * 6, 8, 0, 7); c.fill(); }
    c.fillStyle = '#f4d0b8'; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(23 + i * 27, 52 - i * 6, 7, 0, 7); c.fill(); }
    T(c, 'NEON SARDINE', 64, 22, 14, '#ff5ab4', { w: '900' }); T(c, 'ネオンサーディン', 64, 146, 12, '#fff'); T(c, '全国ツアー決定!', 64, 166, 11, '#ffe27a');
  });
  cell('poster2', 128, 180, (c, w, h) => { // enka
    c.fillStyle = '#f2ead8'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1a2a4a'; c.beginPath(); c.moveTo(0, 120); c.quadraticCurveTo(64, 96, 128, 118); c.lineTo(128, 180); c.lineTo(0, 180); c.fill();
    c.fillStyle = '#c8282a'; c.beginPath(); c.arc(96, 42, 18, 0, 7); c.fill();
    c.font = `bold 22px ${JP_FONT}`; c.fillStyle = '#1a1a1a'; c.textAlign = 'center'; c.textBaseline = 'middle';
    ['港', 'の', '灯'].forEach((ch, i) => c.fillText(ch, 26, 30 + i * 26));
    T(c, '小雪川はる', 70, 100, 13, '#1a1a1a'); T(c, '演歌 ENKA', 64, 150, 12, '#f2ead8'); T(c, '好評配信中', 64, 168, 11, '#ffd34a');
  });
  cell('aboard', 128, 180, (c, w, h) => { // A-board face (chalk)
    c.fillStyle = '#1c2420'; c.fillRect(0, 0, w, h); c.strokeStyle = '#8a6a40'; c.lineWidth = 8; c.strokeRect(0, 0, w, h);
    T(c, '本日のおすすめ', 64, 22, 14, '#ffffff'); T(c, "TODAY'S DEAL", 64, 40, 11, '#ffd34a');
    T(c, '学生', 64, 70, 22, '#ff9ad0'); T(c, '30分 ¥120', 64, 98, 20, '#ffffff');
    T(c, 'ハニトー', 64, 128, 16, '#9ae8ff'); T(c, '半額 HALF PRICE', 64, 148, 11, '#ffffff'); T(c, '♪ ♪ ♪', 64, 166, 14, '#ffd34a');
  });
  cell('menu', 128, 180, (c, w, h) => {
    c.fillStyle = '#fff6ea'; c.fillRect(0, 0, w, h); c.fillStyle = '#ff4fa8'; c.fillRect(0, 0, w, 30);
    T(c, 'DRINK ドリンク', 64, 15, 14, '#fff');
    const it = [['ウーロン茶', '300', '#a8662a'], ['メロンソーダ', '350', '#3ad85a'], ['ハイボール', '480', '#e8c060'], ['生ビール', '520', '#f0b020'], ['いちごパフェ', '680', '#ff7aa8'], ['ポテト', '450', '#f0d040']];
    it.forEach((q, i) => {
      const y = 46 + i * 22; c.fillStyle = q[2]; c.beginPath(); c.arc(12, y, 6, 0, 7); c.fill();
      T(c, q[0], 22, y, 11, '#2a1a20', { a: 'left' }); T(c, '¥' + q[1], 120, y, 11, '#c81a5a', { a: 'right' });
    });
    T(c, '内線 9 でご注文', 64, 172, 10, '#6a4a5a');
  });
  cell('rules', 128, 180, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#28c8e8'; c.fillRect(0, 0, w, 28); T(c, 'MEMBERS 会員', 64, 14, 13, '#06202a');
    c.fillStyle = '#ff4fa8'; rr(c, 14, 40, 100, 62, 8); c.fill(); T(c, '宴', 40, 71, 30, '#fff'); T(c, 'CARD', 84, 71, 16, '#fff');
    ['入会金 無料', '室料 10% OFF', 'ポイント 2倍', 'お誕生日 特典'].forEach((s, i) => T(c, '・' + s, 14, 118 + i * 16, 11, '#2a2a30', { a: 'left' }));
  });
  cell('speaker', 128, 150, (c, w, h) => {
    c.fillStyle = '#18181c'; c.fillRect(0, 0, w, h);
    const cone = (y, r) => { const g = c.createRadialGradient(64, y, 2, 64, y, r); g.addColorStop(0, '#5a5a62'); g.addColorStop(0.25, '#1a1a1e'); g.addColorStop(0.8, '#2e2e34'); g.addColorStop(1, '#0a0a0c'); c.fillStyle = g; c.beginPath(); c.arc(64, y, r, 0, 7); c.fill(); c.strokeStyle = '#4a4a52'; c.lineWidth = 2; c.stroke(); };
    cone(40, 26); cone(104, 38); T(c, 'KOE', 64, 145, 9, '#8a8a92');
  });
  cell('tuft', 128, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#f0f0f0'); g.addColorStop(1, '#d8d8d8'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const cx = 21 + x * 43 + (y % 2) * 0, cy = 21 + y * 43;
      const rg = c.createRadialGradient(cx, cy, 1, cx, cy, 24); rg.addColorStop(0, '#9a9a9a'); rg.addColorStop(0.2, '#ffffff'); rg.addColorStop(1, '#d0d0d0'); c.fillStyle = rg; c.fillRect(cx - 22, cy - 22, 44, 44);
      c.fillStyle = '#707070'; c.beginPath(); c.arc(cx, cy, 2.5, 0, 7); c.fill();
    }
  });
  cell('quilt', 128, 128, (c, w, h) => {
    c.fillStyle = '#e8e8e8'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#9a9a9a'; c.lineWidth = 2;
    for (let k = -2; k < 6; k++) { c.beginPath(); c.moveTo(k * 32, 0); c.lineTo(k * 32 + 128, 128); c.stroke(); c.beginPath(); c.moveTo(k * 32 + 128, 0); c.lineTo(k * 32, 128); c.stroke(); }
    c.fillStyle = '#ffffff'; for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) { c.beginPath(); c.arc(x * 32, y * 32, 2, 0, 7); c.fill(); }
  });
  cell('stage', 128, 128, (c, w, h) => {
    c.fillStyle = '#140820'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#ffd34a'; c.lineWidth = 5; c.beginPath(); c.arc(64, 64, 56, 0, 7); c.stroke();
    c.strokeStyle = '#ff4fa8'; c.lineWidth = 2; c.beginPath(); c.arc(64, 64, 47, 0, 7); c.stroke();
    T(c, '★', 64, 46, 26, '#ffd34a'); T(c, 'STAGE', 64, 78, 20, '#ffffff', { w: '900' });
  });
  cell('counter', 320, 96, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#3a1050'); g.addColorStop(0.5, '#5a1a70'); g.addColorStop(1, '#3a1050'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#ffcc4a'; c.lineWidth = 2; c.strokeRect(8, 8, w - 16, h - 16);
    T(c, '宴', 60, 48, 46, '#ffcc4a'); T(c, 'KARAOKE UTAGE', 196, 38, 24, '#ffffff', { w: '800' }); T(c, '受付 · お会計', 196, 66, 16, '#ffd8f0');
  });
  cell('intercom', 48, 80, (c, w, h) => {
    c.fillStyle = '#e8e6e0'; c.fillRect(0, 0, w, h); c.fillStyle = '#2a2a30'; rr(c, 6, 6, 36, 26, 4); c.fill(); T(c, '内線', 24, 19, 10, '#ffd34a');
    for (let i = 0; i < 9; i++) { c.fillStyle = i === 8 ? '#ff4fa8' : '#a8aab0'; c.fillRect(8 + (i % 3) * 12, 38 + Math.floor(i / 3) * 12, 9, 9); }
  });
  cell('pos', 96, 64, (c, w, h) => {
    c.fillStyle = '#0c1a2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#28c8e8'; c.fillRect(4, 4, w - 8, 10);
    for (let i = 0; i < 4; i++) { c.fillStyle = i % 2 ? '#1c3a54' : '#26506e'; c.fillRect(4, 18 + i * 10, w - 8, 9); }
    c.fillStyle = '#ff4fa8'; c.fillRect(w - 30, h - 12, 26, 8);
  });
  cell('neonSing', 256, 100, (c, w, h) => { c.fillStyle = '#0a0610'; c.fillRect(0, 0, w, h); N(c, '♪ SING!', 128, 52, 54, '#ffd34a', { w: '900' }); });
  cell('neonRecep', 256, 80, (c, w, h) => { c.fillStyle = '#0a0610'; c.fillRect(0, 0, w, h); N(c, '受付 RECEPTION', 128, 40, 30, '#4ae8ff'); });
  cell('neonBooks', 256, 80, (c, w, h) => { c.fillStyle = '#0a0610'; c.fillRect(0, 0, w, h); N(c, '歌本 SONG BOOKS', 128, 40, 28, '#ff5ad8'); });
  cell('exit', 160, 64, (c, w, h) => {
    c.fillStyle = '#16a04a'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.fillRect(6, 6, 52, 52);
    c.fillStyle = '#16a04a'; c.beginPath(); c.arc(36, 16, 5, 0, 7); c.fill(); c.lineWidth = 5; c.strokeStyle = '#16a04a'; c.lineCap = 'round';
    c.beginPath(); c.moveTo(34, 24); c.lineTo(28, 38); c.lineTo(20, 50); c.moveTo(28, 38); c.lineTo(38, 44); c.lineTo(40, 54); c.moveTo(33, 27); c.lineTo(44, 32); c.moveTo(32, 27); c.lineTo(22, 32); c.stroke();
    T(c, '非常口', 108, 24, 22, '#ffffff'); T(c, 'EXIT', 108, 48, 18, '#ffffff', { w: '900' });
  });
  cell('clock', 64, 64, (c, w, h) => {
    c.fillStyle = '#111'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.beginPath(); c.arc(32, 32, 28, 0, 7); c.fill();
    c.fillStyle = '#222'; for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; c.fillRect(32 + Math.sin(a) * 23 - 1, 32 - Math.cos(a) * 23 - 1, 3, 3); }
    c.strokeStyle = '#111'; c.lineWidth = 3; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + 12 * Math.sin(5.8), 32 - 12 * Math.cos(5.8)); c.stroke();
    c.lineWidth = 2; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + 20 * Math.sin(2.1), 32 - 20 * Math.cos(2.1)); c.stroke();
  });
  cell('songs0', 512, 64, songRow(11, ['J-POP', 'J-POP', 'アニメ', 'アニメ', '演歌', '歌謡曲']));
  cell('neonRoom', 256, 64, (c, w, h) => { c.fillStyle = '#0a0610'; c.fillRect(0, 0, w, h); N(c, 'PARTY ROOM 201', 128, 33, 26, '#7aff8a', { w: '800' }); });
  cell('facets', 64, 64, (c, w, h) => { for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const k = 150 + (R() * 105 | 0); c.fillStyle = `rgb(${k},${k},${k + 10})`; c.fillRect(x * 8, y * 8, 8, 8); } });
  cell('dot', 64, 64, (c, w, h) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  cell('duct', 64, 64, (c, w, h) => { for (let x = 0; x < w; x += 4) { c.fillStyle = (x / 4) % 2 ? '#b8bcc2' : '#e4e8ec'; c.fillRect(x, 0, 4, h); } });
  cell('songs1', 512, 64, songRow(29, ['洋楽', 'WESTERN', 'デュエット', 'ボカロ', 'K-POP', '新曲']));
  cell('machine', 256, 64, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#c8ccd2'); g.addColorStop(1, '#8a8e96'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    T(c, 'KOEBOX', 46, 20, 18, '#1a1a1e', { w: '900' }); T(c, 'STAGE 7', 46, 42, 11, '#3a3a40');
    c.fillStyle = '#0a0a10'; c.fillRect(100, 12, 140, 30); T(c, '♪ 0427  ▶', 170, 27, 18, '#5affb4', { f: 'monospace' });
    for (let i = 0; i < 6; i++) { c.fillStyle = i === 2 ? '#ff4fa8' : '#3a3a40'; c.beginPath(); c.arc(110 + i * 22, 54, 4, 0, 7); c.fill(); }
  });
  cell('grille', 64, 64, (c, w, h) => { c.fillStyle = '#eceae6'; c.fillRect(0, 0, w, h); c.fillStyle = '#b0b0aa'; for (let i = 0; i < 4; i++) { c.fillRect(6, 6 + i * 2, w - 12, 1); c.fillRect(6, h - 14 + i * 2, w - 12, 1); c.fillRect(6 + i * 2, 6, 1, h - 12); c.fillRect(w - 14 + i * 2, 6, 1, h - 12); } c.fillStyle = '#d8d6d0'; c.fillRect(18, 18, w - 36, h - 36); });
  cell('songs2', 512, 64, songRow(47, ['童謡', 'ゲーム', 'ロック', 'バラード', '懐メロ', '索引 INDEX']));
  cell('frost', 256, 64, (c, w, h) => {
    c.clearRect(0, 0, w, h); c.fillStyle = 'rgba(236,240,250,0.55)'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.0)';
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 8; i++) { const x = 16 + i * 32; c.save(); c.translate(x, 32); c.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5 - Math.PI / 2, r2 = k % 2 ? 4 : 10; c.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); } c.fillStyle = 'rgba(0,0,0,0.75)'; c.fill(); c.restore(); }
    c.globalCompositeOperation = 'source-over';
  });
  cell('labels', 512, 32, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
    const L2 = [['J-POP', '#ff4fa8'], ['アニメ・ゲーム', '#28c8e8'], ['演歌・歌謡曲', '#c8282a'], ['洋楽 WESTERN', '#1d4fa0'], ['新曲 NEW', '#e8a21a']];
    L2.forEach((q, i) => { const x = i * w / 5; c.fillStyle = q[1]; c.fillRect(x + 2, 2, w / 5 - 4, h - 4); T(c, q[0], x + w / 10, h / 2, 14, '#fff', { max: w / 5 - 8 }); });
  });
  ATLAS = new THREE.CanvasTexture(AC); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 8;
}
function songRow(seed, genres) { // thick song-catalogue binders standing spine-out
  return (c, w, h) => {
    const R = rng(seed); c.fillStyle = '#141018'; c.fillRect(0, 0, w, h);
    let x = 1, gi = 0;
    while (x < w - 6) {
      const bw = 16 + (R() * 14 | 0), col = SONG_COL[R() * SONG_COL.length | 0], hh = h - 2 - (R() * 6 | 0);
      c.fillStyle = col; c.fillRect(x, h - hh, bw, hh);
      c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x + 2, h - hh, 2, hh);
      c.fillStyle = 'rgba(0,0,0,0.3)'; c.fillRect(x + bw - 2, h - hh, 2, hh);
      c.fillStyle = col === '#d8d0c0' ? '#2a2a2a' : '#ffffff'; c.fillRect(x + 3, h - hh + 6, bw - 6, 2); c.fillRect(x + 3, h - 10, bw - 6, 2);
      const g = genres[gi++ % genres.length];
      c.save(); c.translate(x + bw / 2, h - hh / 2 - 2); c.rotate(-Math.PI / 2); T(c, g, 0, 0, Math.min(10, bw - 6), col === '#d8d0c0' ? '#2a2a2a' : '#ffffff', { max: hh - 22 }); c.restore();
      x += bw + 1;
    }
  };
}

// ═════════════════════════════════════════ animated screen (lyrics + promo) ═════════════════════════════════════════
let SC = null, SX = null, SCREEN_TEX = null, scrT = 0, scrAcc = 1;
const LYR = [ // invented song: 星屑タクシー (Stardust Taxi) by the invented singer ミナト・ルカ
  ['ネオンの海を 泳いでいこう', 'let’s swim across a sea of neon'],
  ['きみの声が 夜を照らす', 'your voice lights up the night'],
  ['星屑タクシー 止まらないで', 'stardust taxi, please don’t stop'],
  ['朝が来るまで 歌っていよう', 'let’s keep singing till the morning comes'],
];
const SKY = []; // skyline heights
function makeScreen() {
  SC = document.createElement('canvas'); SC.width = 512; SC.height = 512; SX = SC.getContext('2d');
  const R = rng(911); for (let i = 0; i < 40; i++) SKY.push(20 + R() * 60);
  SCREEN_TEX = new THREE.CanvasTexture(SC); SCREEN_TEX.colorSpace = THREE.SRGBColorSpace;
  SCREEN_TEX.generateMipmaps = false; SCREEN_TEX.minFilter = THREE.LinearFilter;
  drawScreen(0);
}
function drawScreen(t) {
  const c = SX, W = 512, H = 288;
  // ── lyric screen (top 512×288)
  const hue = (t * 8) % 360;
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, `hsl(${hue + 250},60%,14%)`); g.addColorStop(1, `hsl(${hue + 300},70%,26%)`);
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 9; i++) { // drifting bokeh
    const x = ((i * 97 + t * (12 + i * 3)) % (W + 80)) - 40, y = 40 + ((i * 53) % 150) + Math.sin(t + i) * 8;
    c.fillStyle = `hsla(${(hue + i * 40) % 360},90%,70%,0.16)`; c.beginPath(); c.arc(x, y, 14 + (i % 4) * 7, 0, 7); c.fill();
  }
  c.fillStyle = 'rgba(10,4,20,0.85)'; // skyline
  const off = (t * 10) % 16;
  for (let i = 0; i < SKY.length; i++) { const x = i * 16 - off; c.fillRect(x, H - 40 - SKY[i], 14, SKY[i] + 40); }
  c.fillStyle = 'rgba(255,220,120,0.5)';
  for (let i = 0; i < SKY.length; i += 2) { const x = i * 16 - off; for (let k = 0; k < SKY[i] / 12; k++) c.fillRect(x + 3 + (k % 2) * 6, H - 36 - SKY[i] + 6 + k * 10, 3, 3); }
  // colour bars (equaliser) along the bottom
  for (let i = 0; i < 32; i++) {
    const v = 0.25 + 0.75 * Math.abs(Math.sin(t * (3.1 + (i % 5) * 0.7) + i * 0.9) * Math.cos(t * 1.3 + i * 0.37));
    const bh = 6 + v * 34; c.fillStyle = `hsl(${(i * 11 + hue * 2) % 360},95%,60%)`; c.fillRect(4 + i * 16, H - 4 - bh, 12, bh);
  }
  // title
  c.fillStyle = 'rgba(0,0,0,0.45)'; c.fillRect(8, 8, 214, 40);
  T(c, '♪ 星屑タクシー', 16, 21, 16, '#ffffff', { a: 'left' }); T(c, 'ミナト・ルカ  /  KOEBOX 0427', 16, 39, 10, '#ffd34a', { a: 'left' });
  // lyrics with a colour wipe and a bouncing ball
  const per = 5, li = Math.floor(t / per) % LYR.length, p = (t % per) / per, nx = (li + 1) % LYR.length;
  const y1 = 128, y2 = 184;
  c.font = `bold 30px ${JP_FONT}`; const w1 = c.measureText(LYR[li][0]).width, x1 = (W - w1) / 2;
  c.lineJoin = 'round'; c.textAlign = 'left'; c.textBaseline = 'middle';
  c.strokeStyle = '#100418'; c.lineWidth = 6; c.strokeText(LYR[li][0], x1, y1); c.fillStyle = '#ffffff'; c.fillText(LYR[li][0], x1, y1);
  const wp = Math.max(0, Math.min(1, (p - 0.08) / 0.84)) * w1;
  c.save(); c.beginPath(); c.rect(x1, y1 - 24, wp, 48); c.clip(); c.strokeStyle = '#ffffff'; c.lineWidth = 6; c.strokeText(LYR[li][0], x1, y1); c.fillStyle = '#ff3fa0'; c.fillText(LYR[li][0], x1, y1); c.restore();
  const by = y1 - 30 - Math.abs(Math.sin(t * Math.PI * 2.4)) * 16;
  c.fillStyle = '#ffd34a'; c.beginPath(); c.arc(x1 + wp, by, 6, 0, 7); c.fill();
  T(c, LYR[li][1], W / 2, y1 + 26, 12, '#e8dcff', { w: '600' });
  c.font = `bold 26px ${JP_FONT}`; const w2 = c.measureText(LYR[nx][0]).width;
  c.strokeStyle = '#100418'; c.lineWidth = 5; c.textAlign = 'left'; c.strokeText(LYR[nx][0], (W - w2) / 2 + 30, y2); c.fillStyle = '#d8e8ff'; c.fillText(LYR[nx][0], (W - w2) / 2 + 30, y2);
  // ── promo panel (bottom 512×224)
  const Y = 288, PH = 224, slide = Math.floor(t / 4) % 3;
  c.fillStyle = slide === 0 ? '#2a0a3a' : slide === 1 ? '#082838' : '#3a0a20'; c.fillRect(0, Y, W, PH);
  c.fillStyle = 'rgba(255,255,255,0.08)'; for (let i = 0; i < 8; i++) c.fillRect(((i * 80 + t * 40) % 640) - 64, Y, 30, PH);
  if (slide === 0) { T(c, '学生 STUDENT', W / 2, Y + 50, 34, '#ff9ad0'); T(c, '30分 ¥120', W / 2, Y + 112, 64, '#ffffff'); T(c, '平日 11:00–18:00 · 学生証をご提示ください', W / 2, Y + 168, 18, '#ffd34a'); }
  else if (slide === 1) { T(c, 'フリータイム', W / 2, Y + 54, 40, '#4ae8ff'); T(c, 'FREE TIME ¥1,280', W / 2, Y + 114, 44, '#ffffff'); T(c, 'ドリンクバー付 · DRINK BAR INCLUDED', W / 2, Y + 168, 18, '#ffd34a'); }
  else { T(c, '新曲配信 NEW SONGS', W / 2, Y + 50, 30, '#ffd34a'); T(c, '星屑タクシー', W / 2, Y + 108, 50, '#ffffff'); T(c, 'ミナト・ルカ · 今夜から歌える!', W / 2, Y + 166, 20, '#ff9ad0'); }
  const mx = W - ((t * 90) % (W + 520));
  c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(0, Y + PH - 30, W, 30);
  T(c, '★ 本日 23時まで 室料10%OFF ★ 会員カード 入会無料 ★ ハニートースト半額 ★', mx, Y + PH - 15, 16, '#ffffff', { a: 'left' });
  if (SCREEN_TEX) SCREEN_TEX.needsUpdate = true;
}

// ═════════════════════════════════════════ geometry kit (room-local u, v → mesh frame) ═════════════════════════════════════════
const L = { main: [], glow: [], hot: [], glass: [], anim: [], strip: [] };
let SXu = -1; // mesh x = SXu * u (rotation.y = yawIn(room) puts mesh +Z along +v)
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _w = { x: 0, y: 0, z: 0 };
/** mesh-frame yaw that turns an object's front (+Z) toward local direction (du, dv). */
const face = (du, dv) => Math.atan2(SXu * du, dv);
/** yaw for a floor decal whose text "up" points along local (du, dv) (use with rx = -π/2). */
const floorYaw = (du, dv) => Math.atan2(-SXu * du, -dv);
function put(list, g, u, y, v, ry = 0, rx = 0, rz = 0) {
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  _p.set(SXu * u, y, v); _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  g.applyMatrix4(_m.compose(_p, _q, _s));
  L[list].push(g); return g;
}
function uvAll(g, cl) {
  const uv = g.attributes.uv;
  for (let k = 0; k < uv.count; k++) {
    if (cl === 'glass') uv.setXY(k, GU, GV);
    else if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0));
    else uv.setXY(k, WU, WV);
  }
}
function faceUV(g, o) { // per-face atlas cell / colour (index order of BoxGeometry faces)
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
/** Box centred on (u, v), bottom y0; w across its front, d deep; front (pz) turned by ry (use face()). */
function box(list, u, v, y0, w, h, d, col, o = null, ry = 0, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, o);
  return put(list, g, u, y0 + h / 2, v, ry, rx);
}
/** Axis-aligned box from local ranges. Faces: pz = +v side, nz = -v side, px/nx = the two u sides. */
function abox(list, u0, u1, v0, v1, y0, y1, col, o = null) {
  return box(list, (u0 + u1) / 2, (v0 + v1) / 2, y0, Math.abs(u1 - u0), y1 - y0, v1 - v0, col, o, 0);
}
function cyl(list, u, v, y0, rt, rb, h, seg, col, cl = null, ry = 0, rx = 0, rz = 0, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open); tint(g, col); uvAll(g, cl);
  return put(list, g, u, y0 + h / 2, v, ry, rx, rz);
}
function sph(list, u, y, v, r, col, sx = 1, sy = 1, sz = 1, det = 1) {
  const g = new THREE.IcosahedronGeometry(r, det); g.scale(sx, sy, sz); tint(g, col); uvAll(g, null);
  return put(list, g, u, y, v);
}
function quad(list, u, y, v, w, h, cl, col, ry = 0, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col || '#ffffff'); uvAll(g, cl);
  return put(list, g, u, y, v, ry, rx);
}
function quadUV(list, u, y, v, w, h, r, col, ry = 0, rx = 0) { // explicit uv rect {u0,u1,v0,v1}
  const g = new THREE.PlaneGeometry(w, h); tint(g, col || '#ffffff');
  const uv = g.attributes.uv; for (let k = 0; k < uv.count; k++) uv.setXY(k, r.u0 + uv.getX(k) * (r.u1 - r.u0), r.v0 + uv.getY(k) * (r.v1 - r.v0));
  return put(list, g, u, y, v, ry, rx);
}
function torus(list, u, y, v, R, r, col, rx = Math.PI / 2, ry = 0) {
  const g = new THREE.TorusGeometry(R, r, 6, 18); tint(g, col); uvAll(g, null);
  return put(list, g, u, y, v, ry, rx);
}
function mergeList(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), U = new Float32Array(n * 2), Cc = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, o * 3); Nn.set(g.attributes.normal.array, o * 3);
    U.set(g.attributes.uv.array, o * 2); Cc.set(g.attributes.color.array, o * 3);
    o += c; g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2)); geo.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}
// collision / spots / people in room-local coordinates
const COLS = [], HANDLES = [];
function solid(u0, u1, v0, v1, h) {
  const a = rooms.toWorld(ROOM, u0, v0, {}), b = rooms.toWorld(ROOM, u1, v1, {});
  COLS.push(layout.addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h, 'furniture'));
}
function wYaw(du, dv) { // world yaw (forward = (sin, cos)) of a local direction
  const o = rooms.toWorld(ROOM, 0, 0, {}), p = rooms.toWorld(ROOM, du, dv, {});
  return Math.atan2(p.x - o.x, p.z - o.z);
}
function person(u, v, du, dv, opts, coll = 0) {
  const p = rooms.toWorld(ROOM, u, v, _w), x = p.x, z = p.z;
  let h = null;
  try { h = peds.spawnStatic?.(x, z, wYaw(du, dv), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { HANDLES.push(h); if (coll) COLS.push(layout.addCircle(x, z, coll, 1.7, 'static-ped')); }
  return h;
}

// ═════════════════════════════════════════ the room ═════════════════════════════════════════
let D = null; // dimensions + animated parts
function build(room) {
  ROOM = room;
  const sh = room.shell || {}, bb = rooms.bounds(room);
  const Hw = sh.Hw ?? Math.min(-bb.u0, bb.u1), V0 = sh.v0 ?? Math.max(0.3, bb.v0), V1 = sh.v1 ?? bb.v1, H = room.h;
  // handedness of the frame: mesh x = SXu * u
  const th = rooms.yawIn(room), o = rooms.toWorld(room, 0, 0, {}), r1 = rooms.toWorld(room, 1, 0, {});
  SXu = ((r1.x - o.x) * Math.cos(th) - (r1.z - o.z) * Math.sin(th)) >= 0 ? 1 : -1;
  const HI = !(G.quality && G.quality.level === 'low');
  const Dd = V1 - V0;
  const vP = V0 + Math.min(4.3, Math.max(3.0, Dd * 0.44));        // partition centre line
  const PT = 0.05;                                                // half thickness
  const uA = Hw - 1.62, uB = Hw - 0.38;                           // opening (door frame) in the partition
  const pv0 = vP + PT, vS = (pv0 + V1) / 2, Dp = V1 - pv0;        // party room
  const R = rng(5303);
  const F_U = face(1, 0), F_NU = face(-1, 0), F_V = face(0, 1), F_NV = face(0, -1);
  const TOPH = Math.min(H, 3.6);

  // ════════ RECEPTION ════════
  // entrance mat inside the door + floor runner toward the partition opening
  // (floor decals sit ≥ 2 cm up: the shell floor is drawn with a polygon offset toward the camera)
  abox('main', -0.8, 0.8, 0.36, 1.34, 0, 0.022, '#262230', { py: [null, '#3a2a48'] });
  // counter along the left wall (receptionist between it and the wall)
  const cu0 = -Hw + 0.8, cu1 = -Hw + 1.42, cv0 = Math.max(V0 + 1.25, 1.55), cv1 = vP - 0.12, cvm = (cv0 + cv1) / 2, cl = cv1 - cv0;
  abox('main', cu0, cu1 - 0.16, cv0, cv1, 0, 0.9, '#2a1838');                                                  // desk body
  abox('main', cu0 - 0.03, cu1 - 0.14, cv0 - 0.03, cv1, 0.9, 0.94, '#e8e2ea');                                // desk top (staff side)
  box('main', cu1 - 0.08, cvm, 0.06, cl, 1.0, 0.16, '#3a1050', null, F_U);                                      // front panel
  { const lw = Math.min(cl - 0.2, 1.3); quad('glow', cu1 + 0.004, 0.6, cvm, lw, lw * 96 / 320, CL.counter, '#ffffff', F_U); } // logo plate
  abox('main', cu1 - 0.2, cu1 + 0.03, cv0 - 0.03, cv1, 1.06, 1.1, '#f2eef4');                                 // high ledge
  abox('hot', cu1 - 0.02, cu1 + 0.005, cv0, cv1, 0.02, 0.05, '#ff3fa8');                                       // toe-kick neon line
  abox('hot', cu1 - 0.02, cu1 + 0.005, cv0, cv1, 1.0, 1.02, '#4ae8ff');                                        // ledge glow line
  abox('main', cu0, cu1 - 0.16, cv0 - 0.03, cv0, 0, 0.94, '#3a2048');                                         // end panel
  abox('main', cu0 + 0.02, cu1 - 0.18, cv1 - 0.55, cv1 - 0.53, 0.941, 0.945, '#8a8090');                       // flap seam
  solid(cu0 - 0.03, cu1 + 0.03, cv0 - 0.03, cv1, 1.1);
  // on the counter: POS screen (faces the staff), card reader, bell, standing price card, two customer baskets
  box('main', cu0 + 0.3, cvm + 0.25, 0.94, 0.06, 0.12, 0.06, '#202024', null, F_NU);
  box('glow', cu0 + 0.34, cvm + 0.25, 1.06, 0.34, 0.22, 0.03, '#ffffff', { nz: CL.pos, all: [null, '#1a1a20'] }, F_U, -0.15);
  box('main', cu1 - 0.1, cvm - 0.15, 1.1, 0.08, 0.02, 0.12, '#1c1c22');
  box('glow', cu1 - 0.1, cvm - 0.15, 1.12, 0.06, 0.004, 0.05, '#5affb4');
  cyl('main', cu1 - 0.1, cvm + 0.02, 1.1, 0.035, 0.045, 0.012, 10, '#2a2a2a');
  sph('main', cu1 - 0.1, 1.125, cvm + 0.02, 0.035, '#d8c070', 1, 0.7, 1);
  box('glow', cu1 - 0.1, cvm - 0.45, 1.1, 0.16, 0.22, 0.02, '#ffffff', { pz: CL.aboard, nz: CL.aboard, all: [null, '#ffffff'] }, F_U, -0.12);
  if (HI) for (let k = 0; k < 2; k++) { // baskets: tablet + two mics, ready for the next group
    const bv = cvm + 0.55 + k * 0.32; if (bv > cv1 - 0.62) break;
    abox('main', cu1 - 0.38, cu1 - 0.1, bv - 0.13, bv + 0.13, 1.1, 1.18, '#ff4fa8');
    abox('main', cu1 - 0.36, cu1 - 0.12, bv - 0.11, bv + 0.11, 1.105, 1.11, '#3a1030');
    box('glow', cu1 - 0.25, bv - 0.02, 1.13, 0.16, 0.008, 0.11, '#ffffff', { py: CL.tablet, all: [null, '#101014'] }, F_U);
    cyl('main', cu1 - 0.18, bv + 0.07, 1.13 - 0.09, 0.02, 0.02, 0.18, 8, '#18181c', null, F_V, 0, Math.PI / 2);
  }
  // receptionist + one customer paying at the counter
  person(-Hw + 0.42, cvm, 1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 7311 }, glance: true });
  person(cu1 + 0.36, cvm - 0.1, -1, 0, { pose: 'stand', look: { outfit: 'nightW', seed: 7322 } }, 0.24);
  // left wall behind the counter: price board, clock, members poster, low back cabinet with mic baskets
  const pbW = Math.min(1.5, cl + 0.25), pbH = pbW * 0.625, pbY = Math.min(1.5, TOPH - 0.25 - pbH);
  box('main', -Hw + 0.02, cvm, pbY - 0.03, pbW + 0.06, pbH + 0.06, 0.04, '#ffcc4a', null, F_U);
  quad('glow', -Hw + 0.045, pbY + pbH / 2, cvm, pbW, pbH, CL.price, '#ffffff', F_U);
  quad('glow', -Hw + 0.03, Math.min(pbY + pbH + 0.22, TOPH - 0.2), cvm + pbW / 2 - 0.2, 0.26, 0.26, CL.clock, '#ffffff', F_U);
  if (cv0 - V0 > 0.9) quad('glow', -Hw + 0.03, 1.55, (V0 + cv0) / 2 + 0.25, 0.42, 0.59, CL.rules, '#ffffff', F_U);
  abox('main', -Hw, -Hw + 0.3, cvm - Math.min(0.7, cl / 2 - 0.1), cvm + Math.min(0.7, cl / 2 - 0.1), 0, 0.7, '#2a1838');
  abox('main', -Hw, -Hw + 0.32, cvm - Math.min(0.72, cl / 2 - 0.08), cvm + Math.min(0.72, cl / 2 - 0.08), 0.7, 0.73, '#e8e2ea');
  if (HI) for (let k = 0; k < 3; k++) { // tambourines hanging on hooks by the board
    const tv = cvm - pbW / 2 - 0.22 - k * 0.0; if (tv < cv0) break;
    torus('main', -Hw + 0.05, 1.3 - k * 0.28, tv, 0.1, 0.014, ['#ff4fa8', '#ffd34a', '#28c8e8'][k], 0, F_U);
  }
  // umbrella stand + A-board near the front left
  cyl('main', -Hw + 0.28, 0.55, 0, 0.17, 0.17, 0.5, 12, '#5a5e66', null, 0, 0, 0, true);
  if (HI) for (let k = 0; k < 4; k++) cyl('main', -Hw + 0.22 + (k % 2) * 0.12, 0.5 + (k >> 1) * 0.1, 0.1, 0.012, 0.012, 0.85, 5, ['#1a1a20', '#2a5fb0', '#d8262e', '#e8e8e0'][k], null, 0, (k - 1.5) * 0.06, (k % 2 - 0.5) * 0.12);
  COLS.push(layout.addCircle(rooms.toWorld(room, -Hw + 0.28, 0.55, _w).x, _w.z, 0.2, 0.6, 'furniture'));
  { // A-board facing the door
    const au = -Hw + 0.55, avv = Math.min(1.25, cv0 - 0.35);
    box('glow', au, avv - 0.08, 0, 0.5, 0.82, 0.03, '#ffffff', { nz: CL.aboard, all: [null, '#8a6a40'] }, 0, 0.18);
    box('main', au, avv + 0.1, 0, 0.5, 0.82, 0.03, '#8a6a40', null, 0, -0.18);
  }
  // right wall: song-book wall with the tablet dock, neon above
  const sv0 = V0 + 1.15, sv1 = vP - 0.14, sl = sv1 - sv0, svm = (sv0 + sv1) / 2, su = Hw - 0.34;
  if (sl > 0.8) {
    abox('main', su, Hw, sv0, sv1, 0, 0.08, '#18101e');
    abox('main', su, Hw, sv0 - 0.03, sv0, 0, 2.0, '#2a1838'); abox('main', su, Hw, sv1, sv1 + 0.03, 0, 2.0, '#2a1838');
    abox('main', su, Hw, sv0, sv1, 1.97, 2.0, '#2a1838'); abox('main', Hw - 0.02, Hw, sv0, sv1, 0.08, 1.97, '#120a18');
    const shelves = [0.08, 0.48, 0.92, 1.42];
    for (let k = 0; k < shelves.length; k++) {
      const y = shelves[k];
      abox('main', su, Hw - 0.02, sv0, sv1, y, y + 0.025, '#3a2448');
      if (k === 2) { // tablet charging dock: one row of tablets standing in slots, screens glowing
        abox('main', su + 0.04, Hw - 0.04, sv0 + 0.05, sv1 - 0.05, y + 0.025, y + 0.07, '#101014');
        const n = Math.max(3, Math.floor((sl - 0.1) / 0.2));
        for (let i = 0; i < n; i++) {
          const tv = sv0 + 0.1 + (i + 0.5) * (sl - 0.2) / n;
          box('glow', su + 0.13, tv, y + 0.05, 0.17, 0.24, 0.012, '#ffffff', { pz: CL.tablet, all: [null, '#0c0c10'] }, F_NU, -0.18);
          box('hot', su + 0.06, tv, y + 0.03, 0.012, 0.008, 0.004, i % 3 === 0 ? '#ffb030' : '#5aff8a', null, F_NU);
        }
      } else { // binders standing spine-out (spines face -u, into the shop)
        const cellK = CL['songs' + (k % 3)], rowH2 = (shelves[k + 1] ?? 1.97) - y - 0.06;
        const bh = Math.min(0.36, rowH2);
        box('main', su + 0.16, svm, y + 0.025, sl - 0.06, bh, 0.28, '#2a1a30', { pz: cellK, py: [null, '#e8e4dc'] }, F_NU);
      }
      for (const hv of [-1, 1]) box('main', su + 0.005, svm + hv * sl / 4, y - 0.03, sl / 2 - 0.01, 0.055, 0.01, '#ffffff', { pz: CL.labels }, F_NU); // shelf-edge labels
    }
    if (TOPH > 2.55) quad('hot', Hw - 0.03, Math.min(2.32, TOPH - 0.2), svm, Math.min(1.3, sl), Math.min(1.3, sl) * 0.3125, CL.neonBooks, '#ffffff', F_NU);
    solid(su, Hw, sv0 - 0.03, sv1 + 0.03, 2.0);
  }
  // ceiling of the reception: silver flex duct, downlights, hanging promo monitor facing the door
  cyl('main', Hw * 0.35, (V0 + vP) / 2, TOPH - 0.24 - (vP - V0 - 0.2) / 2, 0.14, 0.14, vP - V0 - 0.2, 12, '#ffffff', CL.duct, 0, Math.PI / 2);
  for (const vv of [V0 + 0.9, (V0 + vP) / 2 + 0.3, vP - 0.6]) {
    cyl('main', -Hw * 0.35, vv, TOPH - 0.03, 0.09, 0.09, 0.03, 12, '#1a1a1e');
    cyl('hot', -Hw * 0.35, vv, TOPH - 0.035, 0.06, 0.06, 0.006, 12, '#ffe8c8');
  }
  const pmY = Math.min(2.25, TOPH - 0.6);
  if (pmY > 2.1) {
    const pu = cu1 - 0.1, pvv = cv0 + 0.15;
    for (const du of [-0.3, 0.3]) cyl('main', pu + du, pvv, pmY + 0.38, 0.008, 0.008, TOPH - pmY - 0.38, 4, '#202024');
    box('main', pu, pvv + 0.03, pmY - 0.02, 0.86, 0.42, 0.05, '#101014');
    quadUV('anim', pu, pmY + 0.19, pvv, 0.8, 0.35, { u0: 0, u1: 1, v0: 0, v1: 224 / 512 }, '#ffffff', F_NV);
  }
  // reception walls: posters on the right wall near the door, a neon on the left above the rules
  if (sv0 - V0 > 0.75) quad('glow', Hw - 0.02, 1.5, (V0 + sv0) / 2 + 0.2, 0.36, 0.5, CL.poster0, '#ffffff', F_NU);

  // ════════ PARTITION (glass, black frame, header with the neon logo; opening at the right end, no leaf) ════════
  const hdr = Math.min(2.25, TOPH - 0.25), gy0 = 0.1;
  const posts = [-Hw + 0.02];
  { const n = Math.max(1, Math.round((uA - (-Hw)) / 1.15)); for (let k = 1; k <= n; k++) posts.push(-Hw + (uA - (-Hw)) * k / n); }
  posts.push(uB, Hw - 0.02);
  for (const pu of posts) abox('main', pu - 0.03, pu + 0.03, vP - PT, vP + PT, 0, hdr, '#141018');
  abox('main', -Hw, Hw, vP - PT - 0.02, vP + PT + 0.02, hdr, TOPH, '#1a1024', { nz: [null, '#1e1028'], pz: [null, '#2a1838'] }); // header / bulkhead
  abox('main', -Hw, uA, vP - PT, vP + PT, 0, gy0, '#141018');                     // kick rail
  abox('main', uB, Hw, vP - PT, vP + PT, 0, gy0, '#141018');
  abox('main', uA - 0.03, uB + 0.03, vP - PT, vP + PT, 2.1, hdr, '#141018');       // door head (opening 2.1 m clear)
  abox('main', uA - 0.04, uB + 0.04, vP - PT - 0.01, vP + PT + 0.01, 0, 0.006, '#8a8c90'); // threshold strip
  const pane = (u0, u1) => {
    const w = u1 - u0 - 0.06; if (w < 0.05) return; const um = (u0 + u1) / 2;
    const fz0 = 1.0, fz1 = 1.38;
    quad('glass', um, (gy0 + fz0) / 2, vP, w, fz0 - gy0, 'glass', '#ffffff', F_NV);
    quad('glass', um, (fz0 + fz1) / 2, vP, w, fz1 - fz0, CL.frost, '#ffffff', F_NV);
    quad('glass', um, (fz1 + hdr) / 2, vP, w, hdr - fz1, 'glass', '#ffffff', F_NV);
  };
  for (let k = 0; k < posts.length - 1; k++) { if (posts[k] >= uA - 0.01 && posts[k + 1] <= uB + 0.01) continue; pane(posts[k], posts[k + 1]); }
  solid(-Hw, uA, vP - PT, vP + PT, H);
  solid(uB, Hw, vP - PT, vP + PT, H);
  // header signs (front, facing the door): neon logo over the glass, room plate over the opening, neon reception sign
  const hh = TOPH - hdr;
  if (hh > 0.3) {
    const lh = Math.min(0.62, hh - 0.08), lw = lh * 400 / 180, lu = Math.max(-Hw + lw / 2 + 0.1, Math.min(uA - lw / 2 - 0.1, -0.25));
    quad('hot', lu, hdr + hh / 2, vP - PT - 0.03, lw, lh, CL.logo, '#ffffff', F_NV);
    const rh = Math.min(0.22, hh - 0.08);
    quad('hot', (uA + uB) / 2, hdr + 0.05 + rh / 2, vP - PT - 0.03, rh * 4, rh, CL.neonRoom, '#ffffff', F_NV);
  }
  quad('hot', (uA + uB) / 2, Math.min(1.9, hdr - 0.18), vP + PT + 0.03, 0.5, 0.125, CL.neonRoom, '#ffffff', F_V); // inside, over the frame
  quad('hot', (cu0 + cu1) / 2 - 0.05, 0.72, cv0 - 0.035, 0.56, 0.175, CL.neonRecep, '#ffffff', F_NV); // reception neon on the counter end (faces the door)

  // ════════ PARTY ROOM ════════
  // rug inside the U, padded quilted walls behind the sofa, dark acoustic panels around the screen
  const uL = Hw - 2.25;                               // where the two sofa legs end
  const sd = 0.72;                                    // sofa depth
  { const ru0 = -Hw + sd + 0.02, ru1 = uL + 0.4, rv0 = vS - (Dp - 2 * sd - 0.1) / 2, rv1 = vS + (Dp - 2 * sd - 0.1) / 2;
    abox('main', ru0, ru1, rv0, rv1, 0, 0.024, '#3a1450', { py: [null, '#2a0e3a'] });
    quad('main', (ru0 + ru1) / 2, 0.026, vS, ru1 - ru0 - 0.02, rv1 - rv0 - 0.02, CL.rug, '#ffffff', floorYaw(0, 1), -Math.PI / 2); }
  { const n = Math.max(1, Math.round((Dp - 0.02) / 1.1)), w = (Dp - 0.02) / n;
    for (let k = 0; k < n; k++) box('main', -Hw + 0.015, pv0 + 0.01 + w * (k + 0.5), 0.4, w - 0.01, 1.1, 0.03, '#b02a6a', { pz: [CL.quilt, '#c8327a'] }, F_U); }
  { const n = Math.max(1, Math.round((uL + Hw) / 1.1)), w = (uL + Hw) / n;
    for (let k = 0; k < n; k++) box('main', -Hw + w * (k + 0.5), V1 - 0.015, 0.4, w - 0.01, 1.1, 0.03, '#b02a6a', { pz: [CL.quilt, '#c8327a'] }, F_NV); }
  abox('main', Hw - 0.03, Hw, pv0, V1, 0.0, TOPH - 0.12, '#141018');
  // U sofa: base along the left wall + legs along the partition and the back wall (seat 0.42, back 0.86)
  const SOFA = '#a8164a', SOFA2 = '#7a0e36', PIPE = '#e8c870';
  const seat = (u0, u1, v0, v1, back) => { // back: 'u' (back at u0) | 'vp' (back at v0) | 'vb' (back at v1)
    abox('main', u0, u1, v0, v1, 0, 0.1, '#1a0c14');
    const segs = Math.max(1, Math.round(Math.max(u1 - u0, v1 - v0) / 0.62));
    for (let k = 0; k < segs; k++) {
      if (back === 'u') { const a = v0 + (v1 - v0) * k / segs, b = v0 + (v1 - v0) * (k + 1) / segs; abox('main', u0 + 0.2, u1, a + 0.006, b - 0.006, 0.1, 0.42, SOFA, { py: [CL.tuft, SOFA] }); abox('main', u0, u0 + 0.2, a + 0.006, b - 0.006, 0.1, 0.86, SOFA2, { px: [CL.tuft, SOFA2], nx: [CL.tuft, SOFA2] }); }
      else { const a = u0 + (u1 - u0) * k / segs, b = u0 + (u1 - u0) * (k + 1) / segs; const bv0 = back === 'vp' ? v0 : v1 - 0.2, bv1 = back === 'vp' ? v0 + 0.2 : v1, s0 = back === 'vp' ? v0 + 0.2 : v0, s1 = back === 'vp' ? v1 : v1 - 0.2;
        abox('main', a + 0.006, b - 0.006, s0, s1, 0.1, 0.42, SOFA, { py: [CL.tuft, SOFA] }); abox('main', a + 0.006, b - 0.006, bv0, bv1, 0.1, 0.86, SOFA2, { pz: [CL.tuft, SOFA2], nz: [CL.tuft, SOFA2] }); }
    }
  };
  seat(-Hw, -Hw + sd, pv0, V1, 'u');
  seat(-Hw + sd, uL, pv0, pv0 + sd, 'vp');
  seat(-Hw + sd, uL, V1 - sd, V1, 'vb');
  abox('main', -Hw + sd, -Hw + sd + 0.015, pv0 + sd, V1 - sd, 0.38, 0.4, PIPE);              // brass piping along the base front
  for (const [a, b] of [[pv0, pv0 + sd], [V1 - sd, V1]]) abox('main', uL - 0.14, uL, a, b, 0.1, 0.6, SOFA2, { all: [CL.tuft, SOFA2] }); // armrests
  abox('strip', -Hw + sd + 0.02, -Hw + sd + 0.03, pv0 + sd, V1 - sd, 0.03, 0.06, '#ffffff');  // under-sofa glow lines
  abox('strip', -Hw + sd, uL, pv0 + sd + 0.02, pv0 + sd + 0.03, 0.03, 0.06, '#ffffff');
  abox('strip', -Hw + sd, uL, V1 - sd - 0.03, V1 - sd - 0.02, 0.03, 0.06, '#ffffff');
  solid(-Hw, -Hw + sd, pv0, V1, 0.5);
  solid(-Hw + sd, uL, pv0, pv0 + sd, 0.5);
  solid(-Hw + sd, uL, V1 - sd, V1, 0.5);
  // low table (gloss black top, LED edge)
  const tv0 = pv0 + sd + 0.36, tv1 = V1 - sd - 0.36, tl = Math.max(0.8, Math.min(2.0, tv1 - tv0)), tvm = (tv0 + tv1) / 2;
  const tu0 = -Hw + sd + 0.38, tw = Math.max(0.6, Math.min(0.95, uL - tu0 - 0.15)), tum = tu0 + tw / 2;
  abox('main', tu0 + 0.08, tu0 + tw - 0.08, tvm - tl / 2 + 0.08, tvm + tl / 2 - 0.08, 0, 0.4, '#18121c');
  abox('main', tu0, tu0 + tw, tvm - tl / 2, tvm + tl / 2, 0.4, 0.45, '#0c0a10', { py: [null, '#16121c'] });
  abox('strip', tu0 - 0.004, tu0 + tw + 0.004, tvm - tl / 2 - 0.004, tvm + tl / 2 + 0.004, 0.405, 0.415, '#ffffff');
  solid(tu0, tu0 + tw, tvm - tl / 2, tvm + tl / 2, 0.45);
  // on the table
  const TY = 0.45;
  const mic = (u, v, ry, col) => { // wireless mic lying on the table
    cyl('main', u, v, TY + 0.022 - 0.1, 0.021, 0.017, 0.2, 10, col, null, ry, 0, Math.PI / 2);
    const dx = Math.cos(ry) * 0.12, dz = -Math.sin(ry) * 0.12; // the wide end (head) lies toward mesh -x after the roll
    sph('main', u - SXu * dx, TY + 0.03, v - dz, 0.032, '#c8ccd2', 1, 1, 1, 1);
    box('glow', u, v, TY + 0.04, 0.03, 0.004, 0.01, '#ffffff', { all: [null, '#5affb4'] }, ry);
  };
  mic(tum - 0.12, tvm - 0.25, 0.4, '#1c1c22'); mic(tum + 0.1, tvm - 0.05, -0.3, '#d8dce4');
  const tamb = (u, v, col) => { cyl('main', u, v, TY, 0.12, 0.12, 0.035, 18, col, null, 0, 0, 0, true); cyl('main', u, v, TY + 0.03, 0.115, 0.115, 0.003, 18, '#f4ecd8');
    if (HI) for (let k = 0; k < 5; k++) { const a = k * 1.256; cyl('main', u + Math.cos(a) * 0.12, v + Math.sin(a) * 0.12, TY + 0.008, 0.022, 0.022, 0.018, 8, '#d8d8de'); } };
  tamb(tum + 0.05, tvm + tl / 2 - 0.2, '#ff4fa8');
  if (tl > 1.2) tamb(tum - 0.15, tvm + tl / 2 - 0.5, '#28c8e8');
  const mara = (u, v, ry, col) => { sph('main', u, TY + 0.045, v, 0.045, col, 1.15, 1, 1, 1); cyl('main', u + SXu * Math.cos(ry) * 0.1, v - Math.sin(ry) * 0.1, TY + 0.014 - 0.08, 0.012, 0.014, 0.16, 6, '#f4f0e8', null, ry, 0, Math.PI / 2); };
  mara(tum + 0.2, tvm + 0.25, 0.9, '#ffd34a'); mara(tum + 0.26, tvm + 0.4, 1.3, '#e8262e');
  box('glow', tum - 0.22, tvm + 0.1, TY, 0.13, 0.19, 0.04, '#ffffff', { pz: CL.menu, nz: CL.menu, all: [null, '#ffffff'] }, F_U); // drinks menu tent card (faces the screen side)
  box('glow', tum - 0.05, tvm + 0.12, TY, 0.18, 0.012, 0.13, '#ffffff', { py: CL.tablet, all: [null, '#101014'] }, F_U);           // song tablet
  if (HI) {
    const drinks = [['#3ad85a', -0.3, -0.5], ['#a8662a', 0.25, -0.42], ['#f0b020', -0.28, 0.45], ['#e8c060', 0.3, 0.12], ['#ff7aa8', -0.05, 0.62], ['#a8662a', 0.15, -0.7]];
    for (const [col, du, dv] of drinks) {
      const u = tum + du * (tw / 0.95), v = tvm + dv * (tl / 1.9);
      cyl('main', u, v, TY, 0.033, 0.03, 0.115, 10, col);                       // drink
      cyl('glass', u, v, TY + 0.11, 0.036, 0.036, 0.02, 10, '#ffffff', 'glass', 0, 0, 0, true); // glass rim
      cyl('main', u + 0.01, v, TY + 0.08, 0.004, 0.004, 0.12, 4, '#ff4fa8', null, 0, 0, 0.18);  // straw
      cyl('main', u, v, TY - 0.001, 0.045, 0.045, 0.003, 10, '#f4f0e8');           // coaster
    }
    abox('main', tum + 0.05, tum + 0.27, tvm - tl / 2 + 0.1, tvm - tl / 2 + 0.3, TY, TY + 0.02, '#ffffff'); // fries plate
    for (let k = 0; k < 9; k++) box('main', tum + 0.08 + R() * 0.16, tvm - tl / 2 + 0.13 + R() * 0.14, TY + 0.02, 0.012, 0.012, 0.07, '#f0c840', null, R() * 3);
  }
  // the lyric screen on the right wall (faces -u, toward the sofa) with the KOEBOX rack under it
  const sw = Math.max(1.3, Math.min(2.1, Dp - 1.7)), shh = sw * 288 / 512, sy0 = Math.min(1.0, TOPH - 0.35 - shh);
  box('main', Hw - 0.05, vS, sy0 - 0.04, sw + 0.08, shh + 0.08, 0.06, '#08080a', null, F_NU);
  quadUV('anim', Hw - 0.085, sy0 + shh / 2, vS, sw, shh, { u0: 0, u1: 1, v0: 224 / 512, v1: 1 }, '#ffffff', F_NU);
  abox('main', Hw - 0.46, Hw - 0.03, vS - 0.5, vS + 0.5, 0, 0.56, '#121016', { nx: [null, '#1a1820'] });
  box('glow', Hw - 0.47, vS - 0.12, 0.34, 0.52, 0.13, 0.02, '#ffffff', { pz: CL.machine, all: [null, '#8a8e96'] }, F_NU); // KOEBOX machine front
  box('main', Hw - 0.47, vS - 0.12, 0.12, 0.52, 0.16, 0.02, '#2a2a30', null, F_NU);                                       // amplifier
  for (let k = 0; k < 4; k++) box('hot', Hw - 0.485, vS - 0.32 + k * 0.08, 0.18, 0.02, 0.02, 0.006, k === 1 ? '#ff4fa8' : '#5affb4', null, F_NU);
  box('main', Hw - 0.24, vS + 0.32, 0.56, 0.2, 0.05, 0.14, '#202024', null, F_NU);                                          // mic charger cradle
  cyl('main', Hw - 0.24, vS + 0.28, 0.6, 0.02, 0.018, 0.16, 8, '#1c1c22'); cyl('main', Hw - 0.24, vS + 0.36, 0.6, 0.02, 0.018, 0.16, 8, '#d8dce4');
  solid(Hw - 0.46, Hw, vS - 0.5, vS + 0.5, 0.56);
  // speakers flanking the screen (angled toward the sofa), subwoofer on the floor
  const spY = Math.min(sy0 + shh - 0.2, TOPH - 0.6);
  for (const s of [-1, 1]) {
    const sv = vS + s * (sw / 2 + 0.3); if (sv < pv0 + 0.2 || sv > V1 - 0.2) continue;
    box('main', Hw - 0.17, sv, spY, 0.3, 0.44, 0.24, '#141418', { pz: CL.speaker }, face(-1, -s * 0.35));
    box('main', Hw - 0.03, sv, spY + 0.15, 0.06, 0.06, 0.06, '#2a2a30');
  }
  box('main', Hw - 0.25, Math.min(V1 - 0.3, vS + sw / 2 + 0.3), 0, 0.4, 0.42, 0.4, '#141418', { pz: CL.speaker }, F_NU);
  solid(Hw - 0.45, Hw, Math.min(V1 - 0.3, vS + sw / 2 + 0.3) - 0.2, Math.min(V1 - 0.3, vS + sw / 2 + 0.3) + 0.2, 0.42);
  // the stage decal where the singer stands
  const spotU = Hw - 1.3;
  quad('glow', spotU, 0.03, vS, 0.9, 0.9, CL.stage, '#ffffff', floorYaw(1, 0), -Math.PI / 2);
  // neon on the left wall over the sofa (faces the screen), posters on the back wall, intercom, exit sign over the staff door
  const nsY = Math.min(1.75, TOPH - 0.75);
  quad('hot', -Hw + 0.03, nsY + 0.3, vS, 1.1, 0.43, CL.neonSing, '#ffffff', F_U);
  if (uL + Hw > 1.6) { quad('glow', -Hw + sd + 0.35, 1.75, V1 - 0.02, 0.4, 0.56, CL.poster1, '#ffffff', F_NV); quad('glow', -Hw + sd + 0.85, 1.75, V1 - 0.02, 0.4, 0.56, CL.poster2, '#ffffff', F_NV); }
  box('glow', uL + 0.25, V1 - 0.02, 1.25, 0.12, 0.2, 0.04, '#ffffff', { pz: CL.intercom, all: [null, '#e8e6e0'] }, F_NV);
  box('main', uL + 0.25, V1 - 0.07, 1.36, 0.05, 0.16, 0.05, '#e8e6e0', null, F_NV);
  const exU = Hw - 0.9;
  if (TOPH > 2.45) box('glow', exU, V1 - 0.04, Math.min(2.2, TOPH - 0.22), 0.4, 0.16, 0.06, '#ffffff', { nz: CL.exit, pz: CL.exit, all: [null, '#e8e8e8'] }, F_NV);
  // party-room ceiling: AC cassette, two ceiling speakers, disco-ball motor, coloured cove strips round the edge
  box('main', (-Hw + uL) / 2, pv0 + 0.9, TOPH - 0.04, 0.62, 0.04, 0.62, '#ffffff', { ny: CL.grille });
  for (const vv of [pv0 + 0.6, V1 - 0.6]) { cyl('main', Hw - 1.0, vv, TOPH - 0.02, 0.13, 0.13, 0.02, 14, '#e8e8e4'); cyl('main', Hw - 1.0, vv, TOPH - 0.025, 0.1, 0.1, 0.004, 14, '#3a3a40'); }
  abox('strip', -Hw + 0.02, Hw - 0.02, pv0 + 0.02, pv0 + 0.05, TOPH - 0.08, TOPH - 0.05, '#ffffff');
  abox('strip', -Hw + 0.02, Hw - 0.02, V1 - 0.05, V1 - 0.02, TOPH - 0.08, TOPH - 0.05, '#ffffff');
  abox('strip', -Hw + 0.02, -Hw + 0.05, pv0 + 0.02, V1 - 0.02, TOPH - 0.08, TOPH - 0.05, '#ffffff');
  abox('strip', Hw - 0.05, Hw - 0.02, pv0 + 0.02, V1 - 0.02, TOPH - 0.08, TOPH - 0.05, '#ffffff');
  const ballU = tum + 0.1, ballV = tvm, ballY = TOPH - 0.5;
  abox('main', ballU - 0.06, ballU + 0.06, ballV - 0.06, ballV + 0.06, TOPH - 0.08, TOPH, '#1a1a1e');
  cyl('main', ballU, ballV, ballY + 0.16, 0.006, 0.006, TOPH - 0.08 - ballY - 0.16, 4, '#c8c8cc');
  // two friends on the base sofa, facing the screen
  person(-Hw + 0.46, vS - 0.5, 1, 0, { pose: 'sit', seatH: 0.42, look: { outfit: 'casualW', seed: 7341 }, glance: true });
  person(-Hw + 0.46, vS + 0.45, 1, 0, { pose: 'sit', seatH: 0.42, look: { outfit: 'street', seed: 7352 } });

  // ════════ the spot: stand on the stage, face the screen ════════
  const sp = rooms.toWorld(room, spotU, vS, {});
  const spot = layout.addSpot({ kind: 'karaoke', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: wYaw(1, 0), r: 1.0, label: 'Sing', jp: 'カラオケ',
    data: { screen: rooms.toWorld(room, Hw - 0.085, vS, {}) } });
  ST.spots = [`karaoke@${sp.x.toFixed(2)},${sp.z.toFixed(2)} yaw ${spot.yaw.toFixed(2)}`];

  // ════════ meshes ════════
  const grp = rooms.group(room), kind = room.kind;
  const mats = {
    main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.6, bright: 1.6 }),
    glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 1.0, roughness: 0.5 }),
    hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.2, roughness: 0.5 }),
    glass: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, transparent: true, opacity: 1, roughness: 0.05, metalness: 0.1, glow: 0.08, side: THREE.DoubleSide }),
    anim: rooms.litMat(0xffffff, { kind, map: SCREEN_TEX, vertexColors: true, glow: 1.3, roughness: 0.35 }),
    strip: new THREE.MeshBasicMaterial({ color: 0xff40c0, vertexColors: true }),
  };
  let calls = 0, tris = 0;
  const meshes = {};
  for (const k of ['main', 'glow', 'hot', 'anim', 'strip', 'glass']) {
    if (!L[k].length) continue;
    const geo = mergeList(L[k]); L[k].length = 0;
    const m = new THREE.Mesh(geo, mats[k]);
    m.position.set(o.x, room.y, o.z); m.rotation.y = th; m.name = room.id + '-' + k; rooms.prep(m);
    if (k === 'glass') m.renderOrder = 2;
    grp.add(m); meshes[k] = m; calls++; tris += geo.attributes.position.count / 3;
  }
  // disco ball (own mesh: it turns)
  const bg = new THREE.IcosahedronGeometry(0.16, 2).toNonIndexed(); bg.computeVertexNormals();
  { const n = bg.attributes.position.count, col = new Float32Array(n * 3), uv = new Float32Array(n * 2); const Rb = rng(77);
    for (let f = 0; f < n / 3; f++) { const k = 0.45 + Rb() * 0.55, tintB = Rb() < 0.12 ? [1, 0.6, 0.9] : Rb() < 0.12 ? [0.6, 0.95, 1] : [1, 1, 1]; for (let j = 0; j < 3; j++) { const i = f * 3 + j; col[i * 3] = k * tintB[0]; col[i * 3 + 1] = k * tintB[1]; col[i * 3 + 2] = k * tintB[2]; uv[i * 2] = WU; uv[i * 2 + 1] = WV; } }
    bg.setAttribute('color', new THREE.BufferAttribute(col, 3)); bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
  const ball = new THREE.Mesh(bg, rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 1.6, roughness: 0.15, metalness: 0.5 }));
  const bw = rooms.toWorld(room, ballU, ballV, {}); ball.position.set(bw.x, room.y + ballY, bw.z); ball.name = room.id + '-discoball'; rooms.prep(ball);
  grp.add(ball); calls++; tris += bg.attributes.position.count / 3;
  // disco spots: one instanced quad set, recomputed each frame while the room is visible
  const NS = HI ? 72 : 32;
  const pg = new THREE.PlaneGeometry(1, 1); uvAll(pg, CL.dot);
  const spotMat = new THREE.MeshBasicMaterial({ map: ATLAS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2 });
  const inst = new THREE.InstancedMesh(pg, spotMat, NS);
  inst.position.set(o.x, room.y, o.z); inst.rotation.y = th; inst.name = room.id + '-discospots'; rooms.prep(inst); inst.renderOrder = 3;
  inst.frustumCulled = false;
  const dirs = [], Rs = rng(31);
  const pal = ['#ffffff', '#ffffff', '#ffffff', '#ffe0f4', '#ff7ad0', '#7ae8ff', '#ffe27a'];
  for (let i = 0; i < NS; i++) {
    let x, y, z; do { x = Rs() * 2 - 1; y = Rs() * 2 - 1; z = Rs() * 2 - 1; } while (x * x + y * y + z * z > 1 || x * x + y * y + z * z < 0.05);
    if (y > 0.55) y = -y * 0.7; // mostly sideways and down
    const l = Math.hypot(x, y, z); dirs.push(x / l, y / l, z / l);
    _c.set(pal[i % pal.length]).multiplyScalar(0.55 + Rs() * 0.45); inst.setColorAt(i, _c);
  }
  inst.instanceColor.needsUpdate = true;
  grp.add(inst); calls++; tris += NS * 2;
  D = { Hw, V1, pv0, H: TOPH, ballU, ballV, ballY, ball, inst, dirs, NS, strip: mats.strip, t: R() * 10,
    box: { x0: -(Hw - 0.03), x1: Hw - 0.03, z0: pv0 + 0.03, z1: V1 - 0.03, y0: 0.015, y1: TOPH - 0.015 }, grp, center: rooms.toWorld(room, 0, vS, {}) };
  updateSpots(0);
  ST.calls = calls; ST.tris = Math.round(tris);
  BUILT = true;
}

// ═════════════════════════════════════════ animation ═════════════════════════════════════════
const _qn = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
{ // plane +Z → inward normal of each face of the party-room box (mesh frame): -x wall, +x wall, floor, ceiling, near (partition), back
  const e = new THREE.Euler();
  _qn[0].setFromEuler(e.set(0, Math.PI / 2, 0));   // hits x0 wall → normal +x
  _qn[1].setFromEuler(e.set(0, -Math.PI / 2, 0));  // x1 wall → normal -x
  _qn[2].setFromEuler(e.set(-Math.PI / 2, 0, 0));  // floor → normal +y
  _qn[3].setFromEuler(e.set(Math.PI / 2, 0, 0));   // ceiling → normal -y
  _qn[4].setFromEuler(e.set(0, 0, 0));             // partition side → normal +z
  _qn[5].setFromEuler(e.set(0, Math.PI, 0));       // back wall → normal -z
}
const _sp = new THREE.Vector3(), _ss = new THREE.Vector3(), _mm = new THREE.Matrix4();
function updateSpots(a) {
  const d = D, B = d.box, cx = SXu * d.ballU, cy = d.ballY, cz = d.ballV, ca = Math.cos(a), sa = Math.sin(a);
  for (let i = 0; i < d.NS; i++) {
    const x0 = d.dirs[i * 3], y = d.dirs[i * 3 + 1], z0 = d.dirs[i * 3 + 2];
    const x = x0 * ca + z0 * sa, z = -x0 * sa + z0 * ca;
    let t = 1e9, fi = -1, q;
    if (x < -1e-4) { q = (B.x0 - cx) / x; if (q < t) { t = q; fi = 0; } } else if (x > 1e-4) { q = (B.x1 - cx) / x; if (q < t) { t = q; fi = 1; } }
    if (y < -1e-4) { q = (B.y0 - cy) / y; if (q < t) { t = q; fi = 2; } } else if (y > 1e-4) { q = (B.y1 - cy) / y; if (q < t) { t = q; fi = 3; } }
    if (z < -1e-4) { q = (B.z0 - cz) / z; if (q < t) { t = q; fi = 4; } } else if (z > 1e-4) { q = (B.z1 - cz) / z; if (q < t) { t = q; fi = 5; } }
    let s = 0.05 + t * 0.035;
    _sp.set(cx + x * t, cy + y * t, cz + z * t);
    if (fi === 4 && _sp.y > 0.88) s = 0.0001; // nothing on the partition glass
    _ss.set(s, s, s);
    _mm.compose(_sp, _qn[Math.max(0, fi)], _ss); d.inst.setMatrixAt(i, _mm);
  }
  d.inst.instanceMatrix.needsUpdate = true;
}

// ═════════════════════════════════════════ module API ═════════════════════════════════════════
export function init() {
  try {
    const room = layout.ROOMS.find(r => r && r.kind === 'karaoke');
    if (!room) return;                // shell not there (yet): update() looks again now and then
    if (!AC) paintAtlas();
    if (!SC) makeScreen();
    build(room);
  } catch (e) {
    BUILT = true;                     // never retry a broken build every frame
    console.error('[rooms3/karaoke] init', e);
    throw e;
  }
}
export function update(dt) {
  if (!BUILT) { // the room may be registered late: look every ~2 s
    if ((TRIED += dt || 0) > 2) { TRIED = 0; if (layout.ROOMS.some(r => r && r.kind === 'karaoke')) init(); }
    return;
  }
  const d = D; if (!d || !d.grp.visible) return;
  const cam = G.camera ? G.camera.position : null;
  if (!cam) return;
  const dx = cam.x - d.center.x, dz = cam.z - d.center.z, near = dx * dx + dz * dz < 40 * 40;
  if (!near) return;
  const step = Math.min(dt || 0, 0.1);
  d.t += step;
  d.ball.rotation.y = d.t * 0.55;
  updateSpots(d.t * 0.55);
  d.strip.color.setHSL((d.t * 0.06) % 1, 0.95, 0.55);
  scrAcc += step;
  if (scrAcc >= 1 / 12) { scrAcc = 0; scrT = d.t; drawScreen(scrT); }
}
