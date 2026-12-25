// rooms3/towerlobby.js — furnishing of the round-3 room of kind "towerlobby": the ground-floor lobby of the Tokyo Tower base
// building (shell, entrance, lift doors and lift spots are tower.js's — this file adds no spots and never moves the lifts).
//
// PROGRESS NOTES (round 3)
//   done: atlas (price board, timeline, medallion, signs, products, posters, lift indicator frames), polished cream marble
//         floor with a granite runner + medallion, ticket counter (two windows behind glass, two staff), price board, queue
//         barriers, 1:150 tower model in a lit glass case, wall timeline + bench, souvenir corner (wall shelves, island,
//         window table with plush mascots, cash desk + clerk), floor-guide pylon, lift lobby (frames, call panel, animated
//         floor indicators, hanging sign, floor decals), lockers + stamp desk, posters, staff door, ceiling (lit coves,
//         downlight lenses, bulkhead, duct with diffusers, sprinklers, exit sign), visitors, collision.
//   in progress: nothing.   not started: nothing planned.
//
// Room-local frame (rooms.js kit): origin = centre of the entrance on the facade line, +v into the room, +u to your right as
// you walk in, y up from the floor. Everything is derived from that frame and rooms.bounds(room).
// Draw calls: floor (polished), main, glow, glass, lift indicators = 5.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { JP_FONT, JP_SERIF } from '../../core/util.js';

const KIND = 'towerlobby';
let ROOM = null, GRP = null, BUILT = false, tries = 0, retryT = 0;
const ST = { calls: 0, tris: 0, spots: 0 };
const MESHES = [];
export function stats() { return { calls: ST.calls, tris: ST.tris, spots: ST.spots, ms: ST.ms, atlasFull: ST.atlasFull, people: ST.people }; }

// ═════════════════════════════════════════ atlas (1024²) ═════════════════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null;
const PK = { x0: 0, y0: 0, w: AS, h: AS, ax: 0, ay: 0, rowH: 0 };
let atlasFull = 0;
/** Pack the next cells into this rectangle of the atlas (shelf packing, rows left to right). */
function region(x0, y0, w, h) { PK.x0 = x0; PK.y0 = y0; PK.w = w; PK.h = h; PK.ax = PK.ay = PK.rowH = 0; }
const CL = {};
function cell(name, w, h, draw) {
  if (PK.ax + w + 4 > PK.w) { PK.ax = 0; PK.ay += PK.rowH + 4; PK.rowH = 0; }
  const x = PK.x0 + PK.ax + 2, y = PK.y0 + PK.ay + 2;
  PK.ax += w + 4; PK.rowH = Math.max(PK.rowH, h);
  if (PK.ay + h + 4 > PK.h || y + h > AS) { atlasFull++; console.warn('[towerlobby] atlas full at ' + name); }
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[towerlobby] paint ' + name, e); }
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
let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const OR = '#e0501c', NAVY = '#14203a', CREAM = '#f3efe6';

// small tower silhouette (base at bx, by; height h; frac = how much is built)
function towerSil(c, bx, by, h, col, frac = 1, lw = 2) {
  const w = h * 0.26;
  c.strokeStyle = col; c.lineWidth = lw; c.lineJoin = 'round';
  const top = by - h * frac;
  const xAt = (y, s) => { const t = (by - y) / h; const half = w * Math.exp(-t * 3.1) * (1 - t * 0.15) + h * 0.006; return bx + s * half; };
  for (const s of [-1, 1]) { c.beginPath(); for (let y = by; y >= Math.max(top, by - h * 0.9); y -= 2) c.lineTo(xAt(y, s), y); c.stroke(); }
  // bracing
  c.lineWidth = Math.max(1, lw * 0.5);
  for (let k = 1; k < 14; k++) {
    const y0 = by - h * 0.9 * (k - 1) / 13, y1 = by - h * 0.9 * k / 13; if (y1 < top) break;
    c.beginPath(); c.moveTo(xAt(y0, -1), y0); c.lineTo(xAt(y1, 1), y1); c.moveTo(xAt(y0, 1), y0); c.lineTo(xAt(y1, -1), y1); c.stroke();
  }
  if (frac >= 1) {
    // arch between the legs, the two decks, the mast
    c.lineWidth = lw; c.beginPath(); c.moveTo(xAt(by, -1) + w * 0.35, by); c.quadraticCurveTo(bx, by - h * 0.32, xAt(by, 1) - w * 0.35, by); c.stroke();
    c.fillStyle = col;
    const d1 = by - h * 0.45, d2 = by - h * 0.75;
    c.fillRect(xAt(d1, -1) - 2, d1 - h * 0.035, xAt(d1, 1) - xAt(d1, -1) + 4, h * 0.035);
    c.fillRect(xAt(d2, -1) - 1, d2 - h * 0.022, xAt(d2, 1) - xAt(d2, -1) + 2, h * 0.022);
    c.beginPath(); c.moveTo(bx, by - h * 0.9); c.lineTo(bx, by - h); c.stroke();
  }
}

function paintAtlas() {
  AC = document.createElement('canvas'); AC.width = AC.height = AS; AX = AC.getContext('2d');
  seed = 7; atlasFull = 0;
  region(0, 0, AS, 512);
  AX.fillStyle = '#808080'; AX.fillRect(0, 0, AS, AS);

  // ── row 0: price board + medallion
  cell('price', 760, 252, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#16233f'); g.addColorStop(1, '#0d1628');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = OR; c.fillRect(0, 0, w, 46);
    T(c, '入場料金', 24, 24, 28, '#fff', { a: 'left' }); T(c, 'ADMISSION · 料金表', 160, 25, 16, '#ffe6d8', { a: 'left', w: '600' });
    T(c, '東京タワー', w - 22, 24, 22, '#fff', { a: 'right', f: JP_SERIF });
    const row = (y, jp, en, sub, price) => {
      towerSil(c, 52, y + 30, 54, '#ff8a4c', 1, 2);
      T(c, jp, 98, y, 32, '#ffffff', { a: 'left' });
      T(c, en, 100, y + 30, 16, '#b9c6de', { a: 'left', w: '600' });
      if (sub) T(c, sub, 100, y + 50, 13, '#8fa0bf', { a: 'left', w: '500' });
      T(c, price, w - 30, y + 14, 50, '#ffd27a', { a: 'right' });
      T(c, '大人 Adult', w - 220, y + 18, 15, '#b9c6de', { a: 'right', w: '600' });
    };
    row(76, 'メインデッキ', 'MAIN DECK · 150 m', '展望・おみやげ  views · souvenirs', '¥1,200');
    c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(24, 140, w - 48, 2);
    row(164, 'トップデッキ', 'TOP DECK · 250 m', 'メインデッキで追加 · add on at the Main Deck', '+¥800');
    c.fillStyle = 'rgba(255,255,255,0.1)'; c.fillRect(0, h - 26, w, 26);
    T(c, '営業時間 9:00 – 23:00  ·  最終入場 22:30  ·  チケットは当日のみ有効 · valid today only', w / 2, h - 13, 13, '#c7d2e6', { w: '600' });
  });
  cell('medal', 252, 252, (c, w, h) => {
    granite(c, w, h, '#3b3936');
    const cx = w / 2, cy = h / 2;
    c.fillStyle = '#c9a45a'; c.beginPath(); c.arc(cx, cy, 122, 0, 7); c.fill();
    c.fillStyle = '#efe9dc'; c.beginPath(); c.arc(cx, cy, 116, 0, 7); c.fill();
    c.fillStyle = OR; c.beginPath(); c.arc(cx, cy, 92, 0, 7); c.fill();
    c.fillStyle = '#f6f1e6'; c.beginPath(); c.arc(cx, cy, 86, 0, 7); c.fill();
    // ring text
    c.save(); c.translate(cx, cy);
    const ring = '東京タワー · TOKYO TOWER · 1958 · 333 m · ';
    c.font = `bold 13px ${JP_FONT}`; c.fillStyle = '#5a4630'; c.textAlign = 'center'; c.textBaseline = 'middle';
    const chars = [...ring];
    for (let i = 0; i < chars.length; i++) { c.save(); c.rotate(i / chars.length * Math.PI * 2); c.fillText(chars[i], 0, -104); c.restore(); }
    c.restore();
    // plan: four legs + the core, compass star with N toward the entrance (canvas bottom)
    c.fillStyle = '#c9a45a';
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, L = k % 2 ? 40 : 76;
      c.beginPath(); c.moveTo(cx + Math.sin(a) * L, cy + Math.cos(a) * L); c.lineTo(cx + Math.sin(a + 0.35) * 12, cy + Math.cos(a + 0.35) * 12);
      c.lineTo(cx, cy); c.lineTo(cx + Math.sin(a - 0.35) * 12, cy + Math.cos(a - 0.35) * 12); c.closePath(); c.fill();
    }
    c.fillStyle = OR; for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) c.fillRect(cx + sx * 46 - 8, cy + sy * 46 - 8, 16, 16);
    c.fillStyle = '#3b3936'; c.beginPath(); c.arc(cx, cy, 9, 0, 7); c.fill();
    T(c, 'N', cx, cy + 74, 16, '#2a2a2a');
  });

  // ── row 1: timeline
  cell('timeline', 1020, 252, (c, w, h) => {
    c.fillStyle = CREAM; c.fillRect(0, 0, w, h);
    c.fillStyle = '#e8e1d2'; c.fillRect(0, h - 40, w, 40);
    T(c, '東京タワーのあゆみ', 24, 30, 30, '#2a2420', { a: 'left', f: JP_SERIF });
    T(c, 'THE TOWER, YEAR BY YEAR', 300, 32, 15, '#8a6a4a', { a: 'left', w: '700' });
    c.fillStyle = OR; c.fillRect(24, 54, 300, 3);
    const base = 186;
    c.fillStyle = OR; c.fillRect(30, base, w - 60, 5);
    const nodes = [
      [100, '1957', '着工', 'work begins', 0.32],
      [270, '1958', '完成 333 m', 'completed, 333 m', 1],
      [440, '1958', '展望台 150 m', 'main deck opens', 1],
      [610, '1989', 'ライトアップ', 'new floodlights', 1],
      [780, '2018', 'トップデッキ', 'top deck, 250 m', 1],
      [940, '今夜', 'TONIGHT', 'you are here', 1],
    ];
    nodes.forEach(([x, yr, jp, en, frac], i) => {
      if (i === 5) { c.fillStyle = '#1a2440'; c.beginPath(); c.arc(x, base - 66, 56, 0, 7); c.fill(); c.fillStyle = '#fff8d0';
        for (let k = 0; k < 14; k++) { c.fillRect(x - 46 + rnd() * 92, base - 116 + rnd() * 70, 2, 2); } }
      if (i === 3) { c.strokeStyle = 'rgba(255,140,60,0.55)'; c.lineWidth = 2; for (let k = 0; k < 9; k++) { const a = -Math.PI / 2 + (k - 4) * 0.22; c.beginPath(); c.moveTo(x, base - 6); c.lineTo(x + Math.cos(a) * 120, base - 6 + Math.sin(a) * 120); c.stroke(); } }
      const col = i === 5 ? '#ff9a50' : (i === 0 ? '#9a7a5a' : '#c84a1c');
      towerSil(c, x, base - 6, 112, col, frac, 2.2);
      if (i === 0) { c.strokeStyle = '#6a6a6a'; c.lineWidth = 2; c.beginPath(); c.moveTo(x + 30, base - 6); c.lineTo(x + 30, base - 80); c.lineTo(x - 10, base - 80); c.stroke(); c.beginPath(); c.moveTo(x + 30, base - 80); c.lineTo(x + 44, base - 66); c.stroke(); }
      if (i === 2) { c.fillStyle = '#ffd27a'; c.fillRect(x - 14, base - 6 - 112 * 0.45 - 4, 28, 4); }
      if (i === 4) { c.fillStyle = '#ffd27a'; c.beginPath(); c.arc(x, base - 6 - 112 * 0.75 - 1, 5, 0, 7); c.fill(); }
      c.fillStyle = '#fff'; c.beginPath(); c.arc(x, base + 2, 9, 0, 7); c.fill(); c.fillStyle = OR; c.beginPath(); c.arc(x, base + 2, 6, 0, 7); c.fill();
      T(c, yr, x, base + 22, 22, '#2a2420');
      T(c, jp, x, base + 44, 14, '#3a3028', { w: '700' });
      T(c, en, x - 0, base + 58, 11, '#7a6a5a', { w: '600' });
    });
    T(c, '約5年ごとに塗り替え · repainted about every five years', w - 24, 30, 13, '#7a6a5a', { a: 'right', w: '600' });
    T(c, '鉄骨 約4,000 t · about 4,000 t of steel', w - 24, 50, 13, '#7a6a5a', { a: 'right', w: '600' });
  });

  // ── row 2: tall things on the left, product rows + signs stacked to their right
  region(0, 512, 364, 304);
  cell('pylon', 96, 300, (c, w, h) => {
    c.fillStyle = '#1d212a'; c.fillRect(0, 0, w, h);
    c.fillStyle = OR; c.fillRect(0, 0, w, 40);
    T(c, 'フロアガイド', w / 2, 15, 13, '#fff'); T(c, 'FLOOR GUIDE', w / 2, 31, 10, '#ffe0d0', { w: '700' });
    const fl = [['250m', 'トップデッキ', 'Top Deck'], ['150m', 'メインデッキ', 'Main Deck'], ['1F', 'ロビー', 'Lobby']];
    fl.forEach(([f, jp, en], i) => {
      const y = 70 + i * 62;
      c.fillStyle = i === 2 ? OR : '#3a4152'; rr(c, 6, y - 16, 34, 32, 4); c.fill();
      T(c, f, 23, y, f.length > 3 ? 10 : 13, '#fff');
      T(c, jp, 68, y - 7, 11, '#fff'); T(c, en, 68, y + 8, 9, '#aab4c8', { w: '600' });
      if (i < 2) { c.fillStyle = '#4a5266'; c.fillRect(22, y + 18, 2, 26); }
    });
    T(c, 'チケット · 模型', w / 2, 248, 10, '#d8dde8', { w: '600' }); T(c, 'おみやげ · エレベーター', w / 2, 263, 9, '#d8dde8', { w: '600' });
    c.fillStyle = '#e8402a'; c.beginPath(); c.arc(16, 284, 5, 0, 7); c.fill(); T(c, '現在地 You are here', 56, 284, 9, '#fff', { w: '600' });
  });
  for (let k = 0; k < 2; k++) cell('poster' + k, 128, 192, (c, w, h) => {
    if (k === 0) {
      const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a1430'); g.addColorStop(0.7, '#283a6a'); g.addColorStop(1, '#e08a4a');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff8d8'; for (let i = 0; i < 30; i++) c.fillRect(rnd() * w, rnd() * 80, 1.5, 1.5);
      c.fillStyle = '#10182a'; for (let i = 0; i < 12; i++) { const bw = 8 + rnd() * 14, bh = 14 + rnd() * 40; c.fillRect(i * 11 - 4, h - 30 - bh, bw, bh + 30); }
      c.fillStyle = '#ffd98a'; for (let i = 0; i < 70; i++) c.fillRect(rnd() * w, h - 70 + rnd() * 40, 1.5, 1.5);
      towerSil(c, 64, h - 30, 120, '#ff7a3a', 1, 2.4);
      T(c, '夜景', w / 2, 26, 28, '#fff', { f: JP_SERIF }); T(c, 'NIGHT VIEW', w / 2, 50, 12, '#ffd8b8', { w: '700' });
      c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(0, h - 22, w, 22); T(c, '23:00まで · open late', w / 2, h - 11, 10, '#fff', { w: '600' });
    } else {
      c.fillStyle = '#f2ece0'; c.fillRect(0, 0, w, h);
      c.fillStyle = OR; c.beginPath(); c.moveTo(0, h); c.lineTo(w / 2, 40); c.lineTo(w, h); c.fill();
      c.fillStyle = '#f2ece0'; c.beginPath(); c.moveTo(22, h); c.lineTo(w / 2, 80); c.lineTo(w - 22, h); c.fill();
      c.fillStyle = '#1a2440'; c.fillRect(30, 96, w - 60, 14);
      T(c, 'TOP', w / 2, 140, 26, '#1a2440'); T(c, 'DECK', w / 2, 164, 26, '#1a2440');
      T(c, '250 m', w / 2, 24, 18, OR); T(c, 'もっと上へ · go higher', w / 2, h - 10, 10, '#5a4a3a', { w: '600' });
    }
  });

  region(364, 512, 660, 304);
  // ── product rows (shelf faces): 320 × 56, each about 8 items
  const PROD = [
    [['タワー最中', '#c84a1c'], ['夜景クッキー', '#1a2440'], ['333サブレ', '#d8a040'], ['展望チョコ', '#5a2a18'], ['夜行ラムネ', '#2a8ac8'], ['あんこ饅頭', '#8a5a3a'], ['タワー煎餅', '#b88a3a'], ['抹茶ラング', '#4a7a3a']],
    [['キーホルダー', '#e0501c'], ['マグネット', '#2a5fb0'], ['ピンバッジ', '#c8282a'], ['ミニタワー', '#e06a2a'], ['ポストカード', '#f0c040'], ['手ぬぐい', '#1d3b6e'], ['ミハリ人形', '#ff8a3a'], ['ボールペン', '#33363a']],
    [['Tシャツ S', '#f4f4ee'], ['Tシャツ M', '#1a1a1a'], ['Tシャツ L', '#e0501c'], ['マグカップ', '#f4f4ee'], ['タンブラー', '#7a8a9a'], ['エコバッグ', '#d8c8a8'], ['ノート', '#3a6a9a'], ['ハンカチ', '#e88aa8']],
    [['夜景カレンダー', '#0a1430'], ['ガイドブック', '#f0a419'], ['模型キット', '#c84a1c'], ['スノードーム', '#a8d8f0'], ['ミハリぬいぐるみ', '#ff8a3a'], ['ランタン', '#c8282a'], ['写真集', '#2a2a2a'], ['パズル', '#5a9a4a']],
  ];
  PROD.forEach((row, ri) => cell('prod' + ri, 320, 56, (c, w, h) => {
    c.fillStyle = '#ece8e0'; c.fillRect(0, 0, w, h);
    const n = row.length, iw = w / n;
    row.forEach(([name, col], i) => {
      const x = i * iw, bh = 32 + ((i * 7 + ri * 3) % 4) * 4, y = h - 8 - bh;
      for (let k = 0; k < 3; k++) {
        const ox = x + 3 + k * (iw - 6) / 3, ow = (iw - 6) / 3 - 1;
        c.fillStyle = col; c.fillRect(ox, y, ow, bh);
        c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(ox, y, ow, 4);
        c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(ox + ow - 2, y, 2, bh);
      }
      const light = ['#f4f4ee', '#f0c040', '#d8c8a8', '#a8d8f0', '#d8a040', '#f0a419'].includes(col);
      c.fillStyle = light ? 'rgba(255,255,255,0.0)' : 'rgba(0,0,0,0)';
      T(c, name, x + iw / 2, y + bh / 2, 9, light ? '#2a2420' : '#ffffff', { max: iw - 6 });
      // price tag rail
      c.fillStyle = '#ffffff'; c.fillRect(x + iw / 2 - 12, h - 7, 24, 7); T(c, '¥' + (500 + ((i * 37 + ri * 53) % 12) * 100), x + iw / 2, h - 3.5, 6, '#c8282a');
    });
  }));

  // ── signs (320 × 56)
  const sign = (name, bg, draw) => cell(name, 320, 56, (c, w, h) => { c.scale(w / 384, h / 64); c.fillStyle = bg; c.fillRect(0, 0, 384, 64); draw(c, 384, 64); });
  sign('sElev', '#1c1f25', (c, w, h) => {
    c.fillStyle = OR; c.beginPath(); c.moveTo(34, 12); c.lineTo(52, 34); c.lineTo(16, 34); c.fill(); c.fillRect(28, 34, 12, 18);
    T(c, 'エレベーター', 70, 22, 22, '#fff', { a: 'left' }); T(c, 'ELEVATORS', 72, 46, 13, '#c0c6d0', { a: 'left', w: '700' });
    T(c, 'メインデッキ 150m', w - 16, 22, 15, '#ffd27a', { a: 'right' }); T(c, 'to the Main Deck', w - 16, 44, 11, '#c0c6d0', { a: 'right', w: '600' });
  });
  sign('sWelcome', NAVY, (c, w, h) => { T(c, 'ようこそ 東京タワーへ', w / 2, 24, 22, '#fff', { f: JP_SERIF }); T(c, 'WELCOME TO TOKYO TOWER', w / 2, 48, 12, '#ffcfb0', { w: '700' }); c.fillStyle = OR; c.fillRect(0, h - 4, w, 4); });
  sign('sThanks', NAVY, (c, w, h) => { T(c, 'ご来塔ありがとうございました', w / 2, 24, 20, '#fff', { f: JP_SERIF }); T(c, 'THANK YOU FOR VISITING', w / 2, 48, 12, '#ffcfb0', { w: '700' }); c.fillStyle = OR; c.fillRect(0, h - 4, w, 4); });
  sign('sSouv', OR, (c, w, h) => {
    T(c, 'おみやげ', 120, 30, 30, '#fff'); T(c, 'SOUVENIRS · GIFTS', 290, 24, 14, '#fff', { w: '700' }); T(c, '免税 · tax-free', 290, 44, 11, '#ffe0d0', { w: '600' });
  });
  sign('sTickets', NAVY, (c, w, h) => { T(c, 'チケット売場', 120, 32, 26, '#fff'); T(c, 'TICKETS', 290, 32, 22, '#ffd27a'); c.fillStyle = OR; c.fillRect(0, 0, w, 4); });
  sign('sCounter', '#5a3a26', (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#7a5236'); g.addColorStop(1, '#4a2e1c'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(40,20,10,0.35)'; for (let x = 0; x < w; x += 24) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
    c.fillStyle = OR; c.fillRect(0, h - 9, w, 5);
    T(c, '東京タワー', w / 2, 22, 18, '#f6eadc', { f: JP_SERIF }); T(c, 'TICKET COUNTER', w / 2, 40, 9, '#e8d0b8', { w: '700' });
  });
  region(0, 816, AS, 208);
  cell('lockers', 80, 80, (c, w, h) => {
    c.fillStyle = '#b8c0c8'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = i * 24, y = j * 24; c.fillStyle = (i + j) % 2 ? '#c8d0d8' : '#c0c8d0'; c.fillRect(x + 1, y + 1, 22, 22);
      c.fillStyle = '#2a3a5a'; c.fillRect(x + 3, y + 3, 9, 6); T(c, String(1 + i + j * 4), x + 7.5, y + 6.5, 5, '#fff');
      c.fillStyle = '#e8a020'; c.fillRect(x + 16, y + 10, 3, 6);
    }
  });
  // marble + granite tiles
  for (let k = 0; k < 2; k++) cell('marble' + k, 80, 80, (c, w, h) => {
    c.fillStyle = k ? '#e9e4da' : '#efebe3'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 240; i++) { c.fillStyle = rnd() < 0.5 ? 'rgba(200,190,175,0.35)' : 'rgba(255,255,255,0.5)'; c.fillRect(rnd() * w, rnd() * h, 1.4, 1.4); }
    c.strokeStyle = 'rgba(160,150,135,0.45)'; c.lineWidth = 0.9;
    for (let i = 0; i < 4; i++) { c.beginPath(); let x = rnd() * w, y = 0; c.moveTo(x, y); while (y < h) { x += (rnd() - 0.5) * 18; y += 8 + rnd() * 8; c.lineTo(x, y); } c.stroke(); }
    c.fillStyle = 'rgba(150,140,128,0.7)'; c.fillRect(0, 0, w, 1); c.fillRect(0, 0, 1, h);
  });
  cell('granite', 80, 80, (c, w, h) => granite(c, w, h, '#3b3936'));
  cell('ceil', 80, 80, (c, w, h) => { c.fillStyle = '#e4e4e0'; c.fillRect(0, 0, w, h); c.fillStyle = '#d2d3cf'; for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) c.fillRect(5 + i * 8.4, 5 + j * 8.4, 1.4, 1.4); c.fillStyle = '#a9aaa6'; c.fillRect(0, 0, w, 2); c.fillRect(0, 0, 2, h); });
  cell('feet', 64, 64, (c, w, h) => {
    c.fillStyle = 'rgba(0,0,0,0)'; c.clearRect(0, 0, w, h); c.fillStyle = '#e8e2d6'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#2a7ac8'; for (const [x, y, r] of [[22, 30, 0.2], [42, 30, -0.2]]) { c.save(); c.translate(x, y); c.rotate(r); c.beginPath(); c.ellipse(0, 4, 7, 13, 0, 0, 7); c.fill(); c.beginPath(); c.ellipse(0, -14, 5, 5, 0, 0, 7); c.fill(); c.restore(); }
  });
  cell('diffuser', 48, 48, (c, w, h) => { c.fillStyle = '#d4d6d2'; c.fillRect(0, 0, w, h); c.strokeStyle = '#8a8c88'; c.lineWidth = 2; for (let k = 0; k < 4; k++) c.strokeRect(4 + k * 5, 4 + k * 5, w - 8 - k * 10, h - 8 - k * 10); });
  cell('plaque', 160, 56, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#d8b870'); g.addColorStop(0.5, '#f0dca0'); g.addColorStop(1, '#b8954a');
    c.fillStyle = g; c.fillRect(0, 0, w, h); c.strokeStyle = '#8a6a2a'; c.lineWidth = 2; c.strokeRect(3, 3, w - 6, h - 6);
    T(c, '東京タワー 1/150 模型', w / 2, 17, 13, '#3a2a10', { f: JP_SERIF }); T(c, 'SCALE MODEL 1:150', w / 2, 32, 9, '#4a3a1a', { w: '700' });
    T(c, '333 m → 2.22 m', w / 2, 45, 9, '#4a3a1a', { w: '600' });
  });
  cell('stamp', 160, 56, (c, w, h) => {
    c.fillStyle = '#f6efe0'; c.fillRect(0, 0, w, h); c.strokeStyle = '#c8282a'; c.lineWidth = 3; c.strokeRect(4, 4, w - 8, h - 8);
    c.strokeStyle = '#c8282a'; c.beginPath(); c.arc(30, h / 2, 19, 0, 7); c.stroke(); towerSil(c, 30, h / 2 + 14, 28, '#c8282a', 1, 1.2);
    T(c, '記念スタンプ', 102, 22, 16, '#c8282a'); T(c, 'STAMP · 無料 free', 102, 40, 9, '#6a4a3a', { w: '700' });
  });
  cell('endline', 128, 64, (c, w, h) => { c.fillStyle = '#ffd23a'; c.fillRect(0, 0, w, h); c.fillStyle = '#1a1a1a'; c.fillRect(0, 0, w, 6); c.fillRect(0, h - 6, w, 6);
    T(c, '最後尾', w / 2, 24, 22, '#1a1a1a'); T(c, 'END OF LINE', w / 2, 46, 11, '#1a1a1a', { w: '800' }); });
  cell('brochure', 128, 64, (c, w, h) => {
    const cols = [OR, NAVY, '#2a8a5a', '#f0c040', '#c8282a', '#5a3a8a'];
    for (let i = 0; i < 6; i++) { const x = (i % 3) * 43, y = Math.floor(i / 3) * 32; c.fillStyle = cols[i]; c.fillRect(x + 1, y + 1, 41, 30); c.fillStyle = '#fff'; c.fillRect(x + 4, y + 18, 35, 9); towerSil(c, x + 21, y + 17, 14, '#fff', 1, 1); }
  });
  cell('call', 32, 64, (c, w, h) => { c.fillStyle = '#9aa0a6'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffd27a'; c.beginPath(); c.arc(16, 24, 8, 0, 7); c.fill(); c.fillStyle = '#1a1a1a'; c.beginPath(); c.moveTo(16, 18); c.lineTo(21, 27); c.lineTo(11, 27); c.fill(); c.fillStyle = '#5a6066'; c.beginPath(); c.arc(16, 46, 8, 0, 7); c.fill(); });
  for (let k = 1; k <= 2; k++) cell('win' + k, 160, 44, (c, w, h) => {
    c.fillStyle = NAVY; c.fillRect(0, 0, w, h);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(22, h / 2, 15, 0, 7); c.fill(); T(c, String(k), 22, h / 2 + 1, 20, NAVY);
    T(c, 'チケット', 84, 16, 15, '#fff'); T(c, 'TICKETS', 84, 33, 11, '#ffd27a', { w: '700' });
    c.fillStyle = '#3ad07a'; c.beginPath(); c.arc(w - 12, h / 2, 5, 0, 7); c.fill();
  });
  cell('exitq', 128, 48, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); T(c, '← 出口', w / 2, 17, 16, NAVY); T(c, 'WAY OUT', w / 2, 36, 10, NAVY, { w: '800' }); });
  cell('wait', 128, 48, (c, w, h) => { c.fillStyle = '#ffd23a'; rr(c, 2, 2, w - 4, h - 4, 10); c.fill(); T(c, 'ここでお待ちください', w / 2, 18, 11, '#1a1a1a'); T(c, 'PLEASE WAIT HERE', w / 2, 34, 9, '#1a1a1a', { w: '800' }); });
  cell('disp', 96, 40, (c, w, h) => { c.fillStyle = '#0a1210'; c.fillRect(0, 0, w, h); T(c, '¥1,200', w / 2, 16, 15, '#6aff9a'); T(c, 'ありがとうございます', w / 2, 32, 8, '#6aff9a', { w: '600' }); });
  cell('lfloor', 128, 64, (c, w, h) => { c.fillStyle = '#e8e2d6'; c.fillRect(0, 0, w, h); c.strokeStyle = OR; c.lineWidth = 4; rr(c, 4, 4, w - 8, h - 8, 8); c.stroke();
    T(c, '▲ 乗り口', w / 2, 24, 15, OR); T(c, 'LIFT · STAND CLEAR', w / 2, 44, 9, '#5a4a3a', { w: '800' }); });
  cell('exit', 96, 40, (c, w, h) => {
    c.fillStyle = '#1a9a50'; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.fillRect(6, 6, 22, 28); c.fillStyle = '#1a9a50'; c.fillRect(10, 9, 14, 25);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(40, 11, 4, 0, 7); c.fill(); c.lineWidth = 4; c.strokeStyle = '#fff';
    c.beginPath(); c.moveTo(38, 16); c.lineTo(34, 26); c.lineTo(28, 33); c.moveTo(34, 26); c.lineTo(42, 32); c.moveTo(37, 18); c.lineTo(46, 22); c.moveTo(37, 18); c.lineTo(30, 20); c.stroke();
    T(c, '非常口', 72, 14, 12, '#fff'); T(c, 'EXIT', 72, 29, 11, '#fff');
  });
  cell('staff', 96, 40, (c, w, h) => { c.fillStyle = '#e8e8e4'; c.fillRect(0, 0, w, h); T(c, '関係者以外', w / 2, 11, 10, '#c8282a'); T(c, '立入禁止', w / 2, 23, 10, '#c8282a'); T(c, 'STAFF ONLY', w / 2, 34, 8, '#333', { w: '700' }); });
  // lift indicator frames (the two lifts run half a cycle apart)
  IND.forEach((f, i) => cell('ind' + i, 88, 32, (c, w, h) => {
    c.fillStyle = '#0c0c0e'; c.fillRect(0, 0, w, h);
    const up = f[1] === 1, down = f[1] === -1;
    c.fillStyle = up ? '#ffb040' : '#3a2a1a'; c.beginPath(); c.moveTo(14, 6); c.lineTo(22, 15); c.lineTo(6, 15); c.fill();
    c.fillStyle = down ? '#ffb040' : '#3a2a1a'; c.beginPath(); c.moveTo(14, 27); c.lineTo(22, 18); c.lineTo(6, 18); c.fill();
    T(c, f[0], 60, h / 2 + 1, f[0].length > 3 ? 15 : 19, '#ffb040', { f: 'monospace' });
  }));
  cell('brass', 16, 16, c => { c.fillStyle = '#d8b464'; c.fillRect(0, 0, 16, 16); });
  // flat white last (any spare corner)
  CL.white = cell('white', 8, 8, c => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, 8, 8); });
  const w = CL.white; CL.W = { u0: (w.u0 + w.u1) / 2, u1: (w.u0 + w.u1) / 2, v0: (w.v0 + w.v1) / 2, v1: (w.v0 + w.v1) / 2 };

  ATLAS = new THREE.CanvasTexture(AC);
  ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
  ATLAS.needsUpdate = true;
}
function granite(c, w, h, base) {
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  const cols = ['#4d4a47', '#2c2a28', '#5a5550', '#706a62'];
  for (let i = 0; i < w * h / 30; i++) { c.fillStyle = cols[(rnd() * 4) | 0]; c.fillRect(rnd() * w, rnd() * h, 1.5, 1.5); }
}
// frames: [text, dir]; 1F → main deck → back
const IND = [['1F', 0], ['30m', 1], ['75m', 1], ['120m', 1], ['150m', 0], ['120m', -1], ['75m', -1], ['30m', -1]];

// ═════════════════════════════════════════ geometry ═════════════════════════════════════════
let OX = 0, OZ = 0, RX = 1, RZ = 0, FX = 0, FZ = 1, Y0 = 0;
const P = { u: 0, v: 0, au: 1, av: 0, bu: 0, bv: 1 };
/** Object placement: origin (u, v), front normal (nu, nv). Object axes: a = right as seen from the front, b = toward the front. */
function place(u, v, nu = 0, nv = -1) { P.u = u; P.v = v; P.bu = nu; P.bv = nv; P.au = -nv; P.av = nu; }
function wp(a, y, b) { const lu = P.u + a * P.au + b * P.bu, lv = P.v + a * P.av + b * P.bv; return [OX + RX * lu + FX * lv, Y0 + y, OZ + RZ * lu + FZ * lv]; }
function wn(na, ny, nb) { const lu = na * P.au + nb * P.bu, lv = na * P.av + nb * P.bv; return [RX * lu + FX * lv, ny, RZ * lu + FZ * lv]; }
function L(u, y, v) { return [OX + RX * u + FX * v, Y0 + y, OZ + RZ * u + FZ * v]; }
const _col = new THREE.Color();
const CC = new Map();
function col(hex, k = 1) { const key = hex * 7 + k; let c = CC.get(key); if (!c) { _col.setHex(hex); c = [_col.r * k, _col.g * k, _col.b * k]; CC.set(key, c); } return c; }

class Geo {
  constructor() { this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.vc = 0; }
  vert(p, n, s, t, c) { this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.t.push(s, t); this.c.push(c[0], c[1], c[2]); return this.vc++; }
  quad(A, B, C, D, N, r, c) {
    r = r || CL.W;
    const i = this.vert(A, N, r.u0, r.v0, c); this.vert(B, N, r.u1, r.v0, c); this.vert(C, N, r.u1, r.v1, c); this.vert(D, N, r.u0, r.v1, c);
    const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2], e2x = D[0] - A[0], e2y = D[1] - A[1], e2z = D[2] - A[2];
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    if (cx * N[0] + cy * N[1] + cz * N[2] >= 0) this.i.push(i, i + 1, i + 2, i, i + 2, i + 3); else this.i.push(i, i + 2, i + 1, i, i + 3, i + 2);
    return i;
  }
  tri(A, B, C, N, c) {
    const r = CL.W, i = this.vert(A, N, r.u0, r.v0, c); this.vert(B, N, r.u0, r.v0, c); this.vert(C, N, r.u0, r.v0, c);
    const e1x = B[0] - A[0], e1y = B[1] - A[1], e1z = B[2] - A[2], e2x = C[0] - A[0], e2y = C[1] - A[1], e2z = C[2] - A[2];
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    if (cx * N[0] + cy * N[1] + cz * N[2] >= 0) this.i.push(i, i + 1, i + 2); else this.i.push(i, i + 2, i + 1);
  }
}
/** Box in the current placement. o: {f (front +b rect), k (back), t (top), s (sides), skip: letters of faces t b f k r l}. */
function box(g, a0, a1, y0, y1, b0, b1, c, o = {}) {
  const sk = o.skip || '';
  if (!sk.includes('t')) g.quad(wp(a0, y1, b1), wp(a1, y1, b1), wp(a1, y1, b0), wp(a0, y1, b0), wn(0, 1, 0), o.t, o.ct || c);
  if (!sk.includes('b')) g.quad(wp(a0, y0, b0), wp(a1, y0, b0), wp(a1, y0, b1), wp(a0, y0, b1), wn(0, -1, 0), null, c);
  if (!sk.includes('f')) g.quad(wp(a0, y0, b1), wp(a1, y0, b1), wp(a1, y1, b1), wp(a0, y1, b1), wn(0, 0, 1), o.f, o.cf || c);
  if (!sk.includes('k')) g.quad(wp(a1, y0, b0), wp(a0, y0, b0), wp(a0, y1, b0), wp(a1, y1, b0), wn(0, 0, -1), o.k, c);
  if (!sk.includes('r')) g.quad(wp(a1, y0, b1), wp(a1, y0, b0), wp(a1, y1, b0), wp(a1, y1, b1), wn(1, 0, 0), o.s, o.cs || c);
  if (!sk.includes('l')) g.quad(wp(a0, y0, b0), wp(a0, y0, b1), wp(a0, y1, b1), wp(a0, y1, b0), wn(-1, 0, 0), o.s, o.cs || c);
}
/** Flat panel facing the placement front (+b), at offset b, bottom y0. */
function panel(g, a0, a1, y0, y1, b, r, c) { g.quad(wp(a0, y0, b), wp(a1, y0, b), wp(a1, y1, b), wp(a0, y1, b), wn(0, 0, 1), r, c); }
/** Vertical prism (seg sides) in the current placement. */
function cyl(g, a, b, y0, y1, r0, r1, seg, c, caps = 2) {
  const sl = (r0 - r1) / Math.max(1e-4, y1 - y0);
  for (let k = 0; k < seg; k++) {
    const t0 = k / seg * Math.PI * 2, t1 = (k + 1) / seg * Math.PI * 2, tm = (t0 + t1) / 2;
    const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
    g.quad(wp(a + c0 * r0, y0, b + s0 * r0), wp(a + c1 * r0, y0, b + s1 * r0), wp(a + c1 * r1, y1, b + s1 * r1), wp(a + c0 * r1, y1, b + s0 * r1),
      wn(Math.cos(tm), sl, Math.sin(tm)), null, c);
    if (caps & 2 && r1 > 0) g.tri(wp(a, y1, b), wp(a + c0 * r1, y1, b + s0 * r1), wp(a + c1 * r1, y1, b + s1 * r1), wn(0, 1, 0), c);
    if (caps & 1 && r0 > 0) g.tri(wp(a, y0, b), wp(a + c1 * r0, y0, b + s1 * r0), wp(a + c0 * r0, y0, b + s0 * r0), wn(0, -1, 0), c);
  }
}
/** Square-section member between two WORLD points. */
function beam(g, A, B, t, c) {
  const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], Ln = Math.hypot(dx, dy, dz); if (Ln < 1e-5) return;
  const wx = dx / Ln, wy = dy / Ln, wz = dz / Ln;
  let ux, uy, uz;
  if (Math.abs(wy) < 0.95) { ux = wz; uy = 0; uz = -wx; } else { ux = 0; uy = -wz; uz = wy; }
  const l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
  const vx = wy * uz - wz * uy, vy = wz * ux - wx * uz, vz = wx * uy - wy * ux, h = t / 2;
  const N = [[ux, uy, uz], [vx, vy, vz], [-ux, -uy, -uz], [-vx, -vy, -vz]];
  for (let k = 0; k < 4; k++) {
    const n0 = N[(k + 3) & 3], n1 = N[k], n2 = N[(k + 1) & 3];
    const o0 = [(n0[0] + n1[0]) * h, (n0[1] + n1[1]) * h, (n0[2] + n1[2]) * h], o1 = [(n1[0] + n2[0]) * h, (n1[1] + n2[1]) * h, (n1[2] + n2[2]) * h];
    g.quad([A[0] + o0[0], A[1] + o0[1], A[2] + o0[2]], [A[0] + o1[0], A[1] + o1[1], A[2] + o1[2]], [B[0] + o1[0], B[1] + o1[1], B[2] + o1[2]], [B[0] + o0[0], B[1] + o0[1], B[2] + o0[2]], n1, null, c);
  }
}
const ICO = new Map();
function blob(g, a, y, b, sx, sy, sz, c, det = 1) {
  let pos = ICO.get(det); if (!pos) { pos = new THREE.IcosahedronGeometry(1, det).toNonIndexed().attributes.position.array; ICO.set(det, pos); }
  for (let i = 0; i < pos.length; i += 9) {
    const q = k => wp(a + pos[i + k] * sx, y + pos[i + k + 1] * sy, b + pos[i + k + 2] * sz);
    const mx = (pos[i] + pos[i + 3] + pos[i + 6]) / 3, my = (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, mz = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
    const n = wn(mx / sx, my / sy, mz / sz), nl = Math.hypot(n[0], n[1], n[2]) || 1;
    g.tri(q(0), q(3), q(6), [n[0] / nl, n[1] / nl, n[2] / nl], c);
  }
}
/** Floor (or ceiling, dir = -1) quad in room-local u/v, texture top toward +v (reads from the entrance). rot: 0..3 quarter turns. */
function flat(g, u0, u1, v0, v1, y, r, c, dir = 1, rot = 0) {
  r = r || CL.W;
  const uv = [[r.u0, r.v0], [r.u1, r.v0], [r.u1, r.v1], [r.u0, r.v1]];
  const A = L(u0, y, v0), B = L(u1, y, v0), C = L(u1, y, v1), D = L(u0, y, v1);
  const q = [A, B, C, D], N = [0, dir, 0];
  const i = g.vc;
  for (let k = 0; k < 4; k++) g.vert(q[k], N, uv[(k + rot) & 3][0], uv[(k + rot) & 3][1], c);
  const e1 = [B[0] - A[0], B[2] - A[2]], e2 = [D[0] - A[0], D[2] - A[2]], cy = e1[1] * e2[0] - e1[0] * e2[1];
  if (cy * dir >= 0) g.i.push(i, i + 1, i + 2, i, i + 2, i + 3); else g.i.push(i, i + 2, i + 1, i, i + 3, i + 2);
}
/** sub-rectangle of an atlas cell (fractions). */
function sub(r, f0, f1, g0 = 0, g1 = 1) { return { u0: r.u0 + (r.u1 - r.u0) * f0, u1: r.u0 + (r.u1 - r.u0) * f1, v0: r.v0 + (r.v1 - r.v0) * g0, v1: r.v0 + (r.v1 - r.v0) * g1 }; }

// ═════════════════════════════════════════ collision, people ═════════════════════════════════════════
const COLS = [];
let SOLID_H = 0;
function solid(u0, u1, v0, v1, h) {
  const A = L(u0, 0, v0), B = L(u1, 0, v1);
  try { COLS.push(layout.addBox(Math.min(A[0], B[0]), Math.min(A[2], B[2]), Math.max(A[0], B[0]), Math.max(A[2], B[2]), SOLID_H + h, 'towerlobby')); } catch (e) { /* ignore */ }
}
function solidC(u, v, r, h) { const A = L(u, 0, v); try { COLS.push(layout.addCircle(A[0], A[2], r, SOLID_H + h, 'towerlobby')); } catch (e) { /* ignore */ } }
const PEOPLE = [];
function person(u, v, du, dv, opts, coll = true) {
  const A = L(u, 0, v), dx = RX * du + FX * dv, dz = RZ * du + FZ * dv;
  let h = null;
  try { h = peds.spawnStatic?.(A[0], A[2], Math.atan2(dx, dz), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { PEOPLE.push(h); if (coll) solidC(u, v, 0.24, 1.7); }
  return h;
}

// ═════════════════════════════════════════ build ═════════════════════════════════════════
let FL = null, MN = null, GW = null, GL = null, IN = null; // floor, main, glow, glass, indicators
const INDQ = []; // {vi, phase}
let indT = 0, indStep = -1;

function frameFromRoom(room) {
  const o = rooms.toWorld(room, 0, 0, {}), r = rooms.toWorld(room, 1, 0, {}), f = rooms.toWorld(room, 0, 1, {});
  OX = o.x; OZ = o.z; RX = r.x - o.x; RZ = r.z - o.z; FX = f.x - o.x; FZ = f.z - o.z; Y0 = room.y;
  SOLID_H = room.y;
}

function build(room) {
  const t0 = performance.now();
  const low = G.quality && G.quality.level === 'low';
  frameFromRoom(room);
  const B = rooms.bounds(room);
  const U0 = B.u0, U1 = B.u1, V0 = B.v0, V1 = B.v1, H = room.h || 4.2;
  const UM = (U0 + U1) / 2;      // the entrance axis is u = 0, but keep the room centred if it shifts
  const WL = U0, WR = U1;        // left / right walls
  const WB = V1;                 // back wall (lifts)
  const doorW = room.door && room.door.w ? room.door.w : 8;
  FL = new Geo(); MN = new Geo(); GW = new Geo(); GL = new Geo(); IN = new Geo();
  const k1 = col(0xffffff);

  // ───────── floor: cream marble field, granite border + runner to the lifts, medallion ─────────
  {
    const yF = 0.014, bw = 0.3, ru = 1.8;
    const field = (a0, a1, b0, b1) => {
      const ts = 1.2;
      for (let u = a0; u < a1 - 1e-3; u += ts) for (let v = b0; v < b1 - 1e-3; v += ts) {
        const u2 = Math.min(a1, u + ts), v2 = Math.min(b1, v + ts);
        const iu = Math.round(u / ts), iv = Math.round(v / ts);
        const cl = CL['marble' + ((iu + iv) & 1)], r = sub(cl, 0, (u2 - u) / ts, 0, (v2 - v) / ts);
        const j = 0.96 + rnd() * 0.06;
        flat(FL, u, u2, v, v2, yF, r, [j, j, j * 0.995], 1, (iu * 3 + iv) & 3);
      }
    };
    field(-ru - 0.06 > U0 + bw ? U0 + bw : U0, -ru - 0.06, V0, WB - bw);
    field(ru + 0.06, U1 - bw, V0, WB - bw);
    // border strips (granite)
    const gr = CL.granite;
    const strip = (u0, u1, v0, v1) => { for (let u = u0; u < u1 - 1e-3; u += 1.2) for (let v = v0; v < v1 - 1e-3; v += 1.2) { const u2 = Math.min(u1, u + 1.2), v2 = Math.min(v1, v + 1.2); flat(FL, u, u2, v, v2, yF, sub(gr, 0, (u2 - u) / 1.2, 0, (v2 - v) / 1.2), k1); } };
    strip(U0, U0 + bw, V0, WB); strip(U1 - bw, U1, V0, WB); strip(U0 + bw, -ru - 0.06, WB - bw, WB); strip(ru + 0.06, U1 - bw, WB - bw, WB);
    // runner from the entrance to the lifts
    strip(-ru, ru, V0, WB);
    // brass inlay lines either side of the runner
    for (const s of [-1, 1]) flat(FL, s > 0 ? ru : -ru - 0.06, s > 0 ? ru + 0.06 : -ru, V0, WB, yF + 0.001, CL.brass, col(0xffffff, 0.95));
    // medallion
    const mc = V0 + (WB - V0) * 0.47, mr = 1.5;
    flat(FL, -mr, mr, mc - mr, mc + mr, yF + 0.002, CL.medal, k1);
    // floor decals: lift waiting marks, queue feet + wait signs (set in the sections below)
  }

  // ───────── left: ticket counter, staff, glass, price board, queue ─────────
  const cu0 = WL, cuStaff = WL + 1.0, cuF = WL + 1.8;     // wall, counter back, counter front
  const cv0 = V0 + 1.6, cv1 = Math.min(WB - 2.0, cv0 + 5.0); // counter span along v
  const win = [cv0 + (cv1 - cv0) * 0.28, cv0 + (cv1 - cv0) * 0.72];
  {
    // counter body (front faces +u)
    place(cuF, (cv0 + cv1) / 2, 1, 0);           // a = +v, b = +u (toward the customer)
    const half = (cv1 - cv0) / 2;
    box(MN, -half, half, 0, 0.95, -0.8, 0, col(0x5a3a26), { f: CL.sCounter, skip: 'b' });
    box(MN, -half - 0.03, half + 0.03, 0.95, 1.0, -0.84, 0.06, col(0xe8e4dc), { skip: 'b' });              // stone top
    box(MN, -half, half, 0, 0.08, -0.02, 0.02, col(0x1a1a1a), { skip: 'tb' });                           // kick plate
    // glass screen with frames, window headers
    for (const s of [-1, 1]) box(MN, s * half - 0.03, s * half + 0.03, 1.0, 2.15, -0.44, -0.38, col(0x2a2c30));
    box(MN, -half, half, 1.95, 2.15, -0.46, -0.36, col(0x1c2234));
    GL.quad(wp(-half, 1.0, -0.41), wp(half, 1.0, -0.41), wp(half, 1.95, -0.41), wp(-half, 1.95, -0.41), wn(0, 0, 1), null, k1);
    for (let k = 0; k < 2; k++) {
      const a = win[k] - (cv0 + cv1) / 2;
      panel(GW, a - 0.45, a + 0.45, 1.96, 2.14, -0.355, CL['win' + (k + 1)], col(0xffffff, 0.8));
      // pass-through slot, card terminal, customer display, ticket printer + monitor behind the glass
      box(MN, a - 0.25, a + 0.25, 1.0, 1.06, -0.48, -0.34, col(0x9aa0a6));
      place(cuF, (cv0 + cv1) / 2, 1, 0);
      box(MN, a + 0.22, a + 0.34, 1.0, 1.05, -0.2, -0.04, col(0x22252a));
      box(MN, a + 0.24, a + 0.32, 1.05, 1.07, -0.18, -0.06, col(0x3a5a7a));
      box(MN, a - 0.42, a - 0.18, 1.0, 1.2, -0.3, -0.24, col(0x1a1c20));
      panel(GW, a - 0.41, a - 0.19, 1.02, 1.18, -0.239, CL.disp, col(0xffffff, 0.8));
      box(MN, a - 0.2, a + 0.2, 1.0, 1.14, -0.78, -0.56, col(0x2a2c30));                                     // ticket printer
      box(MN, a - 0.24, a + 0.24, 1.14, 1.46, -0.6, -0.56, col(0x16181c));                                   // monitor (back to us)
      box(MN, a - 0.03, a + 0.03, 1.0, 1.14, -0.62, -0.58, col(0x16181c));
      // brochure stand on the customer side
      if (!low) box(MN, a + 0.38, a + 0.46, 1.0, 1.24, -0.16, -0.06, col(0xe0501c), { f: sub(CL.brochure, 0, 0.34, 0.5, 1) });
    }
    // staff-side back cabinet + partitions at both ends
    place(cu0, (cv0 + cv1) / 2, 1, 0);
    box(MN, -half, half, 0, 1.0, 0, 0.3, col(0xd8d4cc), { skip: 'k' });
    for (let i = 0; i < 10 && !low; i++) box(MN, -half + 0.3 + i * 0.12, -half + 0.38 + i * 0.12, 1.0, 1.28, 0.05, 0.27, col([0x2a5fb0, 0xe0501c, 0x1a1a1a, 0xf0c040][i % 4]));
    for (const v of [cv0 - 0.08, cv1 + 0.08]) { place(cu0 + 0.9, v, 0, v < cv0 ? -1 : 1); box(MN, -0.9, 0.9, 0, 1.05, -0.04, 0.04, col(0x5a3a26)); }
    // price board on the left wall (faces +u), bulkhead with its fascia above
    place(WL + 0.02, (cv0 + cv1) / 2, 1, 0);
    box(MN, -half - 0.08, half + 0.08, 2.27, 3.83, 0, 0.06, col(0x1a1c22), { skip: 'k' });
    panel(GW, -half, half, 2.33, 3.77, 0.062, CL.price, col(0xffffff, 0.92));
    place(WL, (cv0 + cv1) / 2, 1, 0);
    box(MN, -half - 0.1, half + 0.1, 3.88, H - 0.005, 0, 2.0, col(0xe2e2de), { skip: 'tk' });
    panel(GW, -half * 0.42, half * 0.42, 3.92, 4.16, 2.004, CL.sTickets, col(0xffffff, 0.75));
    for (let k = 0; k < 4; k++) { const a = -half + (k + 0.5) * (2 * half / 4); place(WL, (cv0 + cv1) / 2, 1, 0); cyl(GW, a, 1.2, 3.875, 3.88, 0.09, 0.09, 8, col(0xfff4e0, 1.0), 1); }
    solid(cu0, cuF, cv0 - 0.15, cv1 + 0.15, 1.05);

    // staff
    person(cuStaff - 0.3, win[0], 1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 3101 }, glance: true }, false);
    person(cuStaff - 0.3, win[1], 1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 3102 }, glance: true }, false);

    // queue: posts + belts. Lane between line A and line B, the U-turn behind A's end, the window zone along the counter.
    const uA = cuF + 1.45, uB = cuF + 2.85, vBack = cv1 + 0.4;
    const lineA = [[uA, cv0 + 0.4], [uA, cv1 - 0.4]], lineB = [[uB, cv0 - 0.2], [uB, vBack]], lineC = [[uB, vBack], [cuF + 0.05, vBack]];
    const postAt = (u, v) => { place(u, v, 0, -1); cyl(FL, 0, 0, 0, 0.02, 0.17, 0.16, 10, col(0xcfd3d6), 2); cyl(FL, 0, 0, 0.02, 0.97, 0.028, 0.028, 8, col(0xd8dcdf), 0); cyl(FL, 0, 0, 0.97, 1.0, 0.04, 0.035, 8, col(0xd8dcdf), 2); };
    const beltLine = (p0, p1, posts) => {
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), n = Math.max(1, Math.round(len / 1.45));
      for (let i = 0; i <= n; i++) if (i > 0 || posts) postAt(p0[0] + (p1[0] - p0[0]) * i / n, p0[1] + (p1[1] - p0[1]) * i / n);
      const du = p1[0] - p0[0], dv = p1[1] - p0[1];
      place((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, dv / len, -du / len);   // front normal perpendicular to the belt
      box(MN, -len / 2, len / 2, 0.86, 0.92, -0.008, 0.008, col(0xb8202a), { skip: 'b' });
      const A2 = L(p0[0], 0, p0[1]), B2 = L(p1[0], 0, p1[1]);
      try { COLS.push(layout.addBox(Math.min(A2[0], B2[0]) - 0.06, Math.min(A2[2], B2[2]) - 0.06, Math.max(A2[0], B2[0]) + 0.06, Math.max(A2[2], B2[2]) + 0.06, SOLID_H + 1.0, 'towerlobby')); } catch (e) { /* ignore */ }
    };
    beltLine(lineA[0], lineA[1], true); beltLine(lineB[0], lineB[1], true); beltLine(lineC[0], lineC[1], false);
    // end-of-line sign on the first lane post, way-out sign on line A's first post
    place(uB, cv0 - 0.2, 0, -1); box(MN, -0.012, 0.012, 1.0, 1.25, -0.012, 0.012, col(0xd8dcdf)); box(MN, -0.22, 0.22, 1.18, 1.42, -0.01, 0.01, col(0xffd23a), { f: CL.endline, k: CL.endline });
    place(uA, cv0 + 0.4, 0, -1); box(MN, -0.18, 0.18, 1.0, 1.14, -0.01, 0.01, col(0xffffff), { f: CL.exitq });
    // floor marks: feet in the lane, wait marks at the windows
    if (!low) for (let i = 0; i < 4; i++) { const v = cv0 + 0.4 + i * 1.1; flat(FL, (uA + uB) / 2 - 0.16, (uA + uB) / 2 + 0.16, v - 0.16, v + 0.16, 0.017, CL.feet, k1); }
    for (let k = 0; k < 2; k++) flat(FL, cuF + 0.3, cuF + 1.1, win[k] - 0.15, win[k] + 0.15, 0.017, CL.wait, k1, 1, 3);
    // visitors: one at window 1, one in the lane on the phone
    person(cuF + 0.42, win[0], -1, 0, { pose: 'stand', look: { outfit: 'casualW', seed: 3111 } });
    person((uA + uB) / 2, cv0 + 2.6, 0, 1, { pose: 'phone', look: { outfit: 'office', seed: 3112 } });

    // front-left corner: plant, brochure rack; floor-guide pylon beside the entrance
    plant(WL + 0.55, V0 + 0.55);
    place(WL + 1.75, V0 + 0.32, 0, 1);
    box(MN, -0.5, 0.5, 0, 1.45, -0.3, 0, col(0x2a2c30));
    for (let r = 0; r < 4; r++) { const y = 0.35 + r * 0.28; box(MN, -0.46, 0.46, y, y + 0.22, 0.0, 0.05, col(0xffffff), { f: sub(CL.brochure, 0, 1, r & 1 ? 0 : 0.5, r & 1 ? 0.5 : 1) }); }
    solid(WL + 1.2, WL + 2.3, V0, V0 + 0.6, 1.45);
    const pu = -(doorW / 2) - 0.75;
    place(pu, V0 + 0.95, 0, -1);
    box(MN, -0.32, 0.32, 0, 0.06, -0.14, 0.14, col(0x2a2c30));
    box(MN, -0.28, 0.28, 0.06, 2.0, -0.07, 0.07, col(0x1d212a), { f: CL.pylon, k: CL.pylon });
    box(GW, -0.28, 0.28, 2.0, 2.04, -0.07, 0.07, col(0xe0501c, 0.9), { skip: 'b' });
    solid(pu - 0.34, pu + 0.34, V0 + 0.78, V0 + 1.12, 2.0);
  }

  // ───────── back wall: lifts (frames, call panel, indicators), hanging sign, attendant; lockers + stamp desk; posters, staff door ─────────
  const lifts = (room.data && room.data.lifts) ? room.data.lifts.map(p => rooms.toLocal(room, p.x, p.z, {})) : [{ u: -1.4, v: WB }, { u: 1.4, v: WB }];
  {
    lifts.forEach((lp, i) => {
      place(lp.u, WB - 0.03, 0, -1);
      for (const s of [-1, 1]) box(MN, s * 0.66 - 0.05, s * 0.66 + 0.05, 0, 2.36, 0, 0.05, col(0xb8bec4), { skip: 'k' });
      box(MN, -0.71, 0.71, 2.3, 2.4, 0, 0.05, col(0xb8bec4), { skip: 'k' });
      box(MN, -0.5, 0.5, 2.8, 3.18, 0, 0.04, col(0x2a2c30), { skip: 'k' });
      const vi = IN.quad(wp(-0.44, 2.84, 0.042), wp(0.44, 2.84, 0.042), wp(0.44, 3.14, 0.042), wp(-0.44, 3.14, 0.042), wn(0, 0, 1), CL.ind0, col(0xffffff, 0.95));
      INDQ.push({ vi, phase: i * 4 });
      // floor mark in front of each lift
      flat(FL, lp.u - 0.5, lp.u + 0.5, WB - 0.95, WB - 0.45, 0.017, CL.lfloor, k1);
    });
    const midU = (lifts[0].u + lifts[lifts.length - 1].u) / 2, maxU = Math.max(...lifts.map(q => q.u));
    place(midU, WB - 0.03, 0, -1);
    box(MN, -0.07, 0.07, 0.95, 1.35, 0, 0.02, col(0x9aa0a6), { f: CL.call, skip: 'k' });
    // hanging sign over the lift lobby (both faces)
    place(midU, WB - 1.5, 0, -1);
    box(MN, -1.3, 1.3, 3.3, 3.74, -0.04, 0.04, col(0x1c1f25));
    panel(GW, -1.26, 1.26, 3.33, 3.71, 0.041, CL.sElev, col(0xffffff, 0.8));
    place(midU, WB - 1.5, 0, 1); panel(GW, -1.26, 1.26, 3.33, 3.71, 0.041, CL.sElev, col(0xffffff, 0.8));
    place(midU, WB - 1.5, 0, -1);
    for (const s of [-1, 1]) box(MN, s * 1.1 - 0.01, s * 1.1 + 0.01, 3.74, H, -0.01, 0.01, col(0x9aa0a6), { skip: 'tb' });
    // attendant beside the right lift, facing the room
    person(maxU + 2.0, WB - 0.6, -0.4, -1, { pose: 'stand', look: { outfit: 'guard', seed: 3121 }, glance: true });

    // back-left: lockers + stamp desk with its sign
    place(WL + 0.8, WB, 0, -1);
    box(MN, -0.75, 0.75, 0, 1.8, 0, 0.45, col(0xb8c0c8), { f: CL.lockers, skip: 'k' });
    box(MN, -0.75, 0.75, 1.8, 1.84, 0, 0.47, col(0x8a9098), { skip: 'k' });
    solid(WL, WL + 1.6, WB - 0.47, WB, 1.84);
    const su = WL + 2.6;
    place(su, WB, 0, -1);
    box(MN, -0.6, 0.6, 0, 0.88, 0, 0.5, col(0x6a4a30), { skip: 'k' });
    box(MN, -0.62, 0.62, 0.88, 0.92, 0, 0.52, col(0xe8e4dc), { skip: 'k' });
    box(MN, -0.5, -0.2, 0.92, 0.94, 0.15, 0.35, col(0x6a1a1a));                    // ink pad
    for (let k = 0; k < 3 && !low; k++) { cyl(MN, -0.05 + k * 0.18, 0.25, 0.92, 1.0, 0.035, 0.035, 8, col(0x8a5a2a)); cyl(MN, -0.05 + k * 0.18, 0.25, 1.0, 1.06, 0.018, 0.018, 6, col(0xe0501c)); }
    box(MN, 0.3, 0.55, 0.92, 0.93, 0.12, 0.38, col(0xf4f0e6));                     // stamp sheets
    box(MN, -0.5, 0.5, 1.25, 1.6, 0, 0.02, col(0xf6efe0), { f: CL.stamp, skip: 'k' });
    solid(su - 0.62, su + 0.62, WB - 0.52, WB, 0.92);
    // fire extinguisher on the left wall corner
    place(WL + 0.12, WB - 0.9, 1, 0); cyl(MN, 0, 0, 0.12, 0.62, 0.08, 0.08, 10, col(0xc8202a)); box(MN, -0.12, 0.12, 0.95, 1.2, -0.02, 0, col(0xc8202a));

    // back-right: posters, staff door with exit sign
    const ru0 = maxU + 4.8;   // just past the shell's floor guide
    const posterAt = (u, k) => { place(u, WB, 0, -1); box(MN, -0.52, 0.52, 1.08, 2.62, 0, 0.03, col(0xc8a45a), { skip: 'k' }); panel(MN, -0.48, 0.48, 1.12, 2.58, 0.031, CL['poster' + k], col(0xffffff, 1.05)); };
    if (ru0 + 0.6 < WR - 2.4) posterAt(ru0 + 0.6, 0);
    const du = WR - 1.2;
    place(du, WB, 0, -1);
    box(MN, -0.5, 0.5, 0, 2.1, 0, 0.02, col(0x8a9098), { skip: 'k' });
    box(MN, -0.56, 0.56, 2.1, 2.16, 0, 0.04, col(0x5a6066), { skip: 'k' });
    for (const s of [-1, 1]) box(MN, s * 0.53 - 0.03, s * 0.53 + 0.03, 0, 2.1, 0, 0.04, col(0x5a6066), { skip: 'k' });
    box(MN, -0.4, 0.4, 0.98, 1.02, 0.02, 0.07, col(0xd0d4d8));                     // push bar
    box(MN, -0.2, 0.2, 1.5, 1.66, 0.02, 0.025, col(0xe8e8e4), { f: CL.staff });
    box(GW, -0.3, 0.3, 2.3, 2.5, 0, 0.08, col(0x1a9a50, 0.9), { f: CL.exit });
    if (ru0 + 1.9 < du - 0.8) posterAt(du - 1.5, 1);
  }

  // ───────── right: souvenir corner (cash desk, window table, island, wall shelves) ─────────
  const shelfFace = (g, a0, a1, y0, y1, b, ri, seedK) => {      // a full shelf: products block with the row printed on its face
    const n = Math.max(1, Math.round((a1 - a0) / 1.0));
    for (let i = 0; i < n; i++) {
      const s0 = a0 + (a1 - a0) * i / n, s1 = a0 + (a1 - a0) * (i + 1) / n;
      const r = sub(CL['prod' + ((ri + i) % 4)], ((i + seedK) % 2) * 0.5, ((i + seedK) % 2) * 0.5 + 0.5);
      box(g, s0 + 0.01, s1 - 0.01, y0, y1, b - 0.26, b, col(0xffffff, 0.98), { f: r, skip: 'bk', ct: col(0x8a8680), cs: col(0x9a948a) });
    }
  };
  {
    const sv0 = V0, su0 = (doorW / 2) + 0.8;
    // cash desk in the front-right corner (clerk between the desk and the glass)
    const cdu0 = WR - 2.15, cdu1 = WR - 0.3, cdv0 = V0 + 0.75, cdv1 = cdv0 + 0.6;
    place((cdu0 + cdu1) / 2, cdv1, 0, 1);
    const hw = (cdu1 - cdu0) / 2;
    box(MN, -hw, hw, 0, 0.98, -0.6, 0, col(0xe8e4dc), { skip: 'b' });
    box(MN, -hw - 0.03, hw + 0.03, 0.98, 1.02, -0.63, 0.04, col(0x5a3a26), { skip: 'b' });
    box(MN, -hw, hw, 0.12, 0.3, 0, 0.004, col(0xe0501c), { skip: 'tbk' });
    box(MN, -0.5, -0.12, 1.02, 1.12, -0.5, -0.2, col(0x2a2c30));                  // register
    box(MN, -0.45, -0.17, 1.12, 1.32, -0.42, -0.38, col(0x16181c));
    box(MN, 0.2, 0.5, 1.02, 1.22, -0.5, -0.2, col(0xf2efe8));                     // paper bags
    box(MN, 0.18, 0.52, 1.02, 1.03, -0.52, -0.18, col(0xe0501c));
    mascot(MN, -0.0, 1.02, -0.12, 0.6, low);
    solid(cdu0, WR, V0, cdv1, 1.05);
    person((cdu0 + cdu1) / 2 + 0.2, V0 + 0.4, 0, 1, { pose: 'counter', look: { outfit: 'clerk', seed: 3131 }, glance: true }, false);
    // window display table (seen from the street): plush pyramid, snow globes, NEW card
    const tu0 = su0, tu1 = Math.min(cdu0 - 0.5, su0 + 3.0), tv0 = V0 + 0.12, tv1 = V0 + 0.7;
    place((tu0 + tu1) / 2, (tv0 + tv1) / 2, 0, -1);
    const thw = (tu1 - tu0) / 2;
    box(MN, -thw, thw, 0.66, 0.72, -0.29, 0.29, col(0xf2efe8), { skip: '' });
    for (const s of [-1, 1]) box(MN, s * (thw - 0.08) - 0.04, s * (thw - 0.08) + 0.04, 0, 0.66, -0.22, 0.22, col(0x2a2c30));
    if (!low) {
      for (let r = 0; r < 3; r++) for (let k = 0; k <= 2 - r; k++) mascot(MN, -thw + 0.45 + k * 0.32 + r * 0.16, 0.72 + r * 0.22, 0.0, 1, false);
      for (let k = 0; k < 4; k++) { const a = thw - 0.25 - k * 0.3; cyl(MN, a, 0.05, 0.72, 0.78, 0.07, 0.065, 8, col(0x3a2a1c)); blob(GL, a, 0.86, 0.05, 0.08, 0.08, 0.08, k1, 1); blob(MN, a, 0.84, 0.05, 0.02, 0.06, 0.02, col(0xe0501c), 0); }
      box(MN, -0.22, 0.04, 0.72, 0.9, -0.2, -0.18, col(0xffd23a), { f: sub(CL.endline, 0, 1, 0.2, 0.8) });
    }
    solid(tu0, tu1, tv0, tv1, 0.75);
    // island gondola (double-sided)
    const iu0 = su0 + 0.7, iu1 = iu0 + 2.2, iv0 = V0 + 2.0, iv1 = iv0 + 1.0;
    place((iu0 + iu1) / 2, (iv0 + iv1) / 2, 0, -1);
    const ihw = (iu1 - iu0) / 2;
    box(MN, -ihw, ihw, 0, 0.12, -0.5, 0.5, col(0x2a2c30));
    box(MN, -0.04, 0.04, 0.12, 1.45, -0.5, 0.5, col(0xe8e4dc));
    box(MN, -ihw, ihw, 0.12, 1.42, -0.05, 0.05, col(0xe8e4dc));
    for (const side of [-1, 1]) {
      place((iu0 + iu1) / 2, (iv0 + iv1) / 2, 0, side < 0 ? -1 : 1);
      for (let r = 0; r < 3; r++) {
        const y = 0.14 + r * 0.42;
        box(MN, -ihw, ihw, y - 0.03, y, 0, 0.48, col(0xd8d4cc), { skip: 'b' });
        if (!low || r === 1) shelfFace(MN, -ihw + 0.02, ihw - 0.02, y, y + 0.3, 0.46, r + (side > 0 ? 2 : 0), r);
      }
    }
    place(iu1, (iv0 + iv1) / 2, 1, 0); box(MN, -0.5, 0.5, 0.12, 1.42, 0, 0.02, col(0xffffff), { f: sub(CL.brochure, 0, 1, 0, 1) });
    place(iu0, (iv0 + iv1) / 2, -1, 0); box(MN, -0.5, 0.5, 0.12, 1.42, 0, 0.02, col(0xffffff), { f: CL.brochure });
    if (!low) mascot(MN, 0, 1.42, 0, 2.6, false, (iu0 + iu1) / 2 + ihw - 0.35, (iv0 + iv1) / 2);
    solid(iu0, iu1, iv0, iv1, 1.45);
    // souvenir sign hanging over the island
    place((iu0 + iu1) / 2, (iv0 + iv1) / 2, 0, -1);
    box(MN, -1.0, 1.0, 3.3, 3.72, -0.03, 0.03, col(0xe0501c));
    panel(GW, -0.98, 0.98, 3.31, 3.71, 0.031, CL.sSouv, col(0xffffff, 0.75));
    place((iu0 + iu1) / 2, (iv0 + iv1) / 2, 0, 1); panel(GW, -0.98, 0.98, 3.31, 3.71, 0.031, CL.sSouv, col(0xffffff, 0.75));
    place((iu0 + iu1) / 2, (iv0 + iv1) / 2, 0, -1);
    for (const s of [-1, 1]) box(MN, s * 0.85 - 0.01, s * 0.85 + 0.01, 3.72, H, -0.01, 0.01, col(0x9aa0a6), { skip: 'tb' });
    // wall shelves on the right wall (face -u), from the cash desk to the timeline
    const wv0 = cdv1 + 0.25, wv1 = Math.min(WB - 4.6, wv0 + 2.6);
    place(WR, (wv0 + wv1) / 2, -1, 0);
    const whw = (wv1 - wv0) / 2;
    box(MN, -whw, whw, 0, 2.1, 0, 0.04, col(0xe8e4dc), { skip: 'k' });
    for (const s of [-1, 1]) box(MN, s * whw - 0.03, s * whw + 0.03, 0, 2.1, 0, 0.46, col(0xd8d4cc));
    box(MN, -whw, whw, 0, 0.12, 0, 0.46, col(0x2a2c30));
    for (let r = 0; r < 5; r++) {
      const y = 0.15 + r * 0.38;
      box(MN, -whw, whw, y - 0.025, y, 0.02, 0.46, col(0xd8d4cc), { skip: 'b' });
      if (!low || r % 2 === 0) shelfFace(MN, -whw + 0.04, whw - 0.04, y, y + 0.28, 0.44, r, r + 1);
    }
    box(GW, -whw, whw, 2.1, 2.14, 0.0, 0.46, col(0xfff0d8, 0.9), { skip: 'b' });
    box(MN, -whw, whw, 2.14, 2.4, 0.4, 0.46, col(0xe0501c), { f: sub(CL.sSouv, 0, 1, 0.15, 0.85) });
    solid(WR - 0.48, WR, wv0 - 0.04, wv1 + 0.04, 2.1);
    // a visitor browsing the wall shelves
    person(WR - 1.1, (wv0 + wv1) / 2 + 0.3, 1, 0.1, { pose: 'stand', look: { outfit: 'nightW', seed: 3141 } });
  }

  // ───────── right/back: tower model in its case, timeline wall + bench ─────────
  {
    const mu = (doorW / 2) + 2.4, mv = V0 + (WB - V0) * 0.66;
    place(mu, mv, 0, -1);
    box(MN, -0.78, 0.78, 0, 0.1, -0.78, 0.78, col(0x1a1a1c));
    box(MN, -0.72, 0.72, 0.1, 0.9, -0.72, 0.72, col(0x3a2a20));
    box(MN, -0.76, 0.76, 0.9, 0.95, -0.76, 0.76, col(0x1a1a1c));
    panel(MN, -0.38, 0.38, 0.35, 0.6, 0.721, CL.plaque, col(0xffffff, 1.05));
    // glass case + frame + lit cap
    const cy0 = 0.95, cy1 = 3.35, e = 0.7;
    GL.quad(wp(-e, cy0, e), wp(e, cy0, e), wp(e, cy1, e), wp(-e, cy1, e), wn(0, 0, 1), null, k1);
    GL.quad(wp(e, cy0, -e), wp(-e, cy0, -e), wp(-e, cy1, -e), wp(e, cy1, -e), wn(0, 0, -1), null, k1);
    GL.quad(wp(e, cy0, e), wp(e, cy0, -e), wp(e, cy1, -e), wp(e, cy1, e), wn(1, 0, 0), null, k1);
    GL.quad(wp(-e, cy0, -e), wp(-e, cy0, e), wp(-e, cy1, e), wp(-e, cy1, -e), wn(-1, 0, 0), null, k1);
    for (const [sa, sb] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) box(MN, sa * e - 0.02, sa * e + 0.02, cy0, cy1, sb * e - 0.02, sb * e + 0.02, col(0x16181c));
    box(MN, -e - 0.04, e + 0.04, cy1, cy1 + 0.12, -e - 0.04, e + 0.04, col(0x16181c), { skip: '' });
    box(GW, -e + 0.05, e - 0.05, cy1 - 0.01, cy1, -e + 0.05, e - 0.05, col(0xfff4e0, 1.0), { skip: 't' });
    // base plate: plaza + base building in miniature
    box(MN, -0.5, 0.5, 0.95, 0.97, -0.5, 0.5, col(0xb8b4aa));
    box(MN, -0.1, 0.1, 0.97, 1.03, -0.03, 0.08, col(0xd9dbd8));
    towerModel(mu, mv, 0.97, low);
    solid(mu - 0.8, mu + 0.8, mv - 0.8, mv + 0.8, cy1 + 0.12);
    // two visitors looking at the model
    person(mu - 0.45, mv - 1.45, 0.15, 1, { pose: 'talk', look: { outfit: 'casual', seed: 3151 } });
    person(mu + 0.35, mv - 1.5, -0.25, 1, { pose: 'stand', look: { outfit: 'student', seed: 3152 }, glance: true });

    // timeline on the right wall (faces -u): frame, ledge, light bar above
    const tv0 = WB - 0.25, tvLen = Math.min(4.6, WB - V0 - 4.5);
    const tvc = tv0 - tvLen / 2;
    place(WR - 0.01, tvc, -1, 0);
    const thw = tvLen / 2;
    box(MN, -thw - 0.06, thw + 0.06, 0.94, 2.26, 0, 0.03, col(0x2a2420), { skip: 'k' });
    panel(MN, -thw, thw, 1.0, 2.2, 0.032, CL.timeline, col(0xffffff, 1.1));
    box(MN, -thw - 0.06, thw + 0.06, 0.9, 0.94, 0, 0.12, col(0x2a2420), { skip: 'k' });
    box(GW, -thw, thw, 2.5, 2.54, 0.04, 0.2, col(0xfff4e0, 1.0), { skip: 't' });
    box(MN, -thw, thw, 2.54, 2.6, 0.0, 0.2, col(0x2a2c30), { skip: 'b' });
    // bench facing the timeline
    const bu = WR - 2.4, bv0 = tvc - 1.0, bv1 = tvc + 1.0;
    place(bu, (bv0 + bv1) / 2, 1, 0);
    box(MN, -1.0, 1.0, 0.4, 0.46, -0.22, 0.22, col(0x8a5a36), { skip: '' });
    for (const s of [-1, 1]) box(MN, s * 0.85 - 0.04, s * 0.85 + 0.04, 0, 0.4, -0.18, 0.18, col(0x2a2c30));
    solid(bu - 0.22, bu + 0.22, bv0, bv1, 0.46);
    person(bu, (bv0 + bv1) / 2 + 0.35, 1, 0, { pose: 'sit', seatH: 0.46, look: { outfit: 'elder', seed: 3161 } }, false);
  }

  // ───────── ceiling: lit coves along the axis, downlight lenses, duct + diffusers, sprinklers, signs over the entrance ─────────
  {
    const yC = H - 0.014;
    for (const s of [-1, 1]) {
      const u = s * 3.1;
      place(u, (V0 + WB) / 2, 0, -1);
      box(MN, -0.16, 0.16, yC - 0.14, yC, -(WB - V0) / 2 + 0.5, (WB - V0) / 2 - 0.4, col(0xd8dad6), { skip: 't' });
      flat(GW, u - 0.07, u + 0.07, V0 + 0.6, WB - 0.5, yC - 0.142, null, col(0xfff4e0, 1.0), -1);
    }
    // our own ceiling just under the shell's (hides its z-fighting with the base building) + a downlight in every other tile
    const yCl = H - 0.012;
    for (let u = U0, iu = 0; u < U1 - 1e-3; u += 1.2, iu++) for (let v = V0, iv = 0; v < WB - 1e-3; v += 1.2, iv++) {
      const u2 = Math.min(U1, u + 1.2), v2 = Math.min(WB, v + 1.2);
      flat(MN, u, u2, v, v2, yCl, sub(CL.ceil, 0, (u2 - u) / 1.2, 0, (v2 - v) / 1.2), col(0xffffff, 0.98), -1);
      const cu = (u + u2) / 2, cvv = (v + v2) / 2;
      if (u2 - u < 1.0 || v2 - v < 1.0 || (iu + iv) & 1) continue;
      if (cu < WL + 2.2 && cvv > cv0 - 0.3 && cvv < cv1 + 0.3) continue;     // bulkhead
      if (Math.abs(Math.abs(cu) - 3.1) < 0.4) continue;                       // coves
      place(cu, cvv, 0, -1);
      cyl(MN, 0, 0, yCl - 0.006, yCl - 0.001, 0.13, 0.13, 10, col(0xb8bab6), 1);
      cyl(GW, 0, 0, yCl - 0.008, yCl - 0.006, 0.095, 0.095, 10, col(0xfff6e6, 1.0), 1);
    }
    // duct along the right side with round diffusers
    const duU = WR - 1.25;
    place(duU, (V0 + WB) / 2, 0, -1);
    {
      const len = WB - V0 - 0.8, seg = 10;
      for (let k = 0; k < seg; k++) {
        const t0 = k / seg * Math.PI * 2, t1 = (k + 1) / seg * Math.PI * 2, tm = (t0 + t1) / 2, r = 0.2, yc = H - 0.38;
        MN.quad(L(duU + Math.cos(t0) * r, yc + Math.sin(t0) * r, V0 + 0.4), L(duU + Math.cos(t1) * r, yc + Math.sin(t1) * r, V0 + 0.4),
          L(duU + Math.cos(t1) * r, yc + Math.sin(t1) * r, V0 + 0.4 + len), L(duU + Math.cos(t0) * r, yc + Math.sin(t0) * r, V0 + 0.4 + len),
          [RX * Math.cos(tm), Math.sin(tm), RZ * Math.cos(tm)], null, col(0xc8ccd0));
      }
      for (let k = 0; k < 7; k++) { const v = V0 + 0.7 + k * (len - 0.6) / 6; place(duU, v, 0, -1); cyl(MN, 0, 0, H - 0.18, H, 0.015, 0.015, 4, col(0x6a6e72), 0); }
      for (let k = 0; k < 3; k++) { const v = V0 + 1.6 + k * (len - 2.0) / 2; place(duU, v, 0, -1); cyl(MN, 0, 0, H - 0.72, H - 0.58, 0.07, 0.07, 8, col(0xc8ccd0), 0); cyl(MN, 0, 0, H - 0.76, H - 0.72, 0.24, 0.2, 10, col(0xd8dad6), 3); }
    }
    // square diffusers + sprinklers + smoke detectors
    if (!low) {
      for (const [u, v] of [[-6.0, V0 + 2.5], [-6.0, WB - 2.0], [0, V0 + 2.4], [0, WB - 3.2], [6.5, V0 + 4.2]]) flat(MN, u - 0.3, u + 0.3, v - 0.3, v + 0.3, yC - 0.002, CL.diffuser, k1, -1);
      for (let u = U0 + 2.6; u < U1 - 1; u += 3.0) for (let v = V0 + 1.4; v < WB - 0.6; v += 3.0) { place(u, v, 0, -1); cyl(MN, 0, 0, yC - 0.06, yC, 0.012, 0.012, 4, col(0xd8d8d8), 0); cyl(MN, 0, 0, yC - 0.07, yC - 0.06, 0.03, 0.03, 6, col(0xc8a040), 3); }
      for (const [u, v] of [[-4.5, V0 + 4.5], [4.5, V0 + 2.2], [0, WB - 1.0]]) { place(u, v, 0, -1); cyl(MN, 0, 0, yC - 0.05, yC, 0.07, 0.065, 10, col(0xf0f0ec), 1); }
    }
    // welcome / thank-you sign hanging just inside the entrance
    place(0, V0 + 1.0, 0, -1);
    box(MN, -1.5, 1.5, 3.36, 3.76, -0.04, 0.04, col(0x14203a));
    panel(GW, -1.46, 1.46, 3.38, 3.74, 0.041, CL.sWelcome, col(0xffffff, 0.75));
    place(0, V0 + 1.0, 0, 1); panel(GW, -1.46, 1.46, 3.38, 3.74, 0.041, CL.sThanks, col(0xffffff, 0.75));
    place(0, V0 + 1.0, 0, -1);
    for (const s of [-1, 1]) box(MN, s * 1.3 - 0.01, s * 1.3 + 0.01, 3.76, H, -0.01, 0.01, col(0x9aa0a6), { skip: 'tb' });
  }

  // ───────── meshes ─────────
  const kind = KIND;
  const mFloor = rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.3, metalness: 0, bright: 1.3 });
  mFloor.envMapIntensity = 0.45;
  const mMain = rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.62 });
  const mGlow = rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 1.0, roughness: 0.5 });
  const mGlass = rooms.litMat(0xd2e6ee, { kind, transparent: true, opacity: 0.16, roughness: 0.06, glow: 0.05, side: THREE.DoubleSide });
  mk(FL, mFloor, 'towerlobby-floor');
  mk(MN, mMain, 'towerlobby-main');
  mk(GW, mGlow, 'towerlobby-glow');
  const g = mk(GL, mGlass, 'towerlobby-glass'); if (g) g.renderOrder = 2;
  IN_MESH = mk(IN, mGlow, 'towerlobby-indicators');
  ST.calls = MESHES.length;
  ST.tris = MESHES.reduce((s, m) => s + m.geometry.index.count / 3, 0);
  ST.spots = 0;
  BUILT = true;
  ST.atlasFull = atlasFull; ST.people = PEOPLE.length;
}
let IN_MESH = null;
function mk(g, mat, name) {
  if (!g.vc) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.n, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.t, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(g.c, 3));
  geo.setIndex(g.i);
  geo.computeBoundingSphere();
  const m = new THREE.Mesh(geo, mat); m.name = name;
  rooms.prep(m); m.matrixAutoUpdate = false; m.updateMatrix();
  GRP.add(m); MESHES.push(m);
  return m;
}

// potted plant (placement-free: room-local u, v)
function plant(u, v) {
  place(u, v, 0, -1);
  cyl(MN, 0, 0, 0, 0.55, 0.2, 0.26, 10, col(0x2a2c30), 2);
  cyl(MN, 0, 0, 0.5, 0.53, 0.24, 0.24, 10, col(0x3a2a1c), 2);
  cyl(MN, 0, 0, 0.53, 1.0, 0.025, 0.025, 5, col(0x5a4028), 0);
  const gC = [0x2f6a34, 0x3a7a3a, 0x285a2c];
  blob(MN, 0, 1.15, 0, 0.36, 0.3, 0.36, col(gC[0]), 1);
  blob(MN, 0.12, 1.45, -0.05, 0.26, 0.24, 0.26, col(gC[1]), 1);
  blob(MN, -0.1, 1.68, 0.06, 0.18, 0.2, 0.18, col(gC[2]), 1);
  solidC(u, v, 0.3, 1.0);
}
// mascot "Mihari" (見張り, the lookout): round orange body, white belly band, two dot eyes, antenna with a red lamp.
// s = scale (1 ≈ 0.22 m tall). Placed in the current placement at (a, y, b); optional absolute u, v.
function mascot(g, a, y, b, s, low, u, v) {
  if (u !== undefined) { place(u, v, 0, -1); a = 0; b = 0; }
  const k = 0.1 * s;
  blob(g, a, y + k * 1.05, b, k, k * 1.05, k * 0.9, col(0xff7a2a), 1);
  blob(g, a, y + k * 0.9, b + k * 0.18, k * 0.82, k * 0.45, k * 0.76, col(0xf6f0e4), 1);
  if (!low) {
    for (const sx of [-1, 1]) box(g, a + sx * k * 0.35 - k * 0.09, a + sx * k * 0.35 + k * 0.09, y + k * 1.25, y + k * 1.45, b + k * 0.8, b + k * 0.92, col(0x1a1a1a));
    cyl(g, a, b, y + k * 2.0, y + k * 2.6, k * 0.06, k * 0.06, 4, col(0xd0d0d0), 0);
    blob(g, a, y + k * 2.7, b, k * 0.16, k * 0.16, k * 0.16, col(0xe8202a), 0);
  }
}

// 1:150 lattice model of the tower (same profile as tower.js: half-width w(y) = -0.08 + 26.08·e^(−y/128) up to the top deck)
function towerModel(mu, mv, y0, low) {
  const s = 1 / 150;
  const wAt = y => (y <= 254 ? -0.08 + 26.08 * Math.exp(-y / 128) : (-0.08 + 26.08 * Math.exp(-254 / 128)) + (1.3 - (-0.08 + 26.08 * Math.exp(-254 / 128))) * Math.min(1, (y - 254) / 42));
  const WB_ = [[52, 62], [94, 106], [126, 138], [168, 180], [200, 212], [230, 242], [262, 270], [280, 288], [300, 307], [314, 320], [326, 333]];
  const paint = y => (WB_.some(([a, b]) => y >= a && y < b) ? col(0xeeeee8, 0.62) : col(0xe0501c, 0.7));
  const LV = [0, 9, 19, 30, 42, 54, 66, 79, 92, 106, 120, 134, 145.8, 154.6, 168, 183, 198, 214, 230, 247.2, 254, 268, 282, 296];
  place(mu, mv, 0, -1);
  const pt = (x, y, z) => wp(x * s, y0 + y * s, z * s);
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < LV.length - 1; i++) {
    const ya = LV[i], yb = LV[i + 1], wa = wAt(ya), wb = wAt(yb), c = paint((ya + yb) / 2);
    for (let k = 0; k < 4; k++) {
      const [sx, sz] = corners[k], [tx, tz] = corners[(k + 1) & 3];
      beam(GW, pt(sx * wa, ya, sz * wa), pt(sx * wb, yb, sz * wb), ya < 60 ? 0.016 : 0.012, c);                  // chord
      if (yb > 50) beam(GW, pt(sx * wb, yb, sz * wb), pt(tx * wb, yb, tz * wb), 0.007, c);                         // ring
      if (ya >= 50 && !(low && i % 2)) {                                                                             // X bracing
        beam(GW, pt(sx * wa, ya, sz * wa), pt(tx * wb, yb, tz * wb), 0.005, c);
        beam(GW, pt(tx * wa, ya, tz * wa), pt(sx * wb, yb, sz * wb), 0.005, c);
      }
    }
  }
  // the arches between the legs (bottom 50 m): a polyline per face
  for (let k = 0; k < 4; k++) {
    const [sx, sz] = corners[k], [tx, tz] = corners[(k + 1) & 3], N = 8;
    let prev = null;
    for (let j = 0; j <= N; j++) {
      const t = j / N, y = 46 * Math.sin(t * Math.PI) ** 0.7, w = wAt(y) * 0.98;
      const x = (sx + (tx - sx) * t) * w, z = (sz + (tz - sz) * t) * w;
      const P2 = pt(x, y, z); if (prev) beam(GW, prev, P2, 0.01, col(0xe0501c, 0.7)); prev = P2;
    }
  }
  // decks (window bands glow), lattice above, mast
  const deck = (y1, y2, w, c) => { place(mu, mv, 0, -1); box(GW, -w * s, w * s, y0 + y1 * s, y0 + y2 * s, -w * s, w * s, c); };
  deck(145.8, 150, wAt(150) + 1.2, col(0xd9dbd8, 0.6)); deck(150, 154.6, wAt(150) + 1.2, col(0xfff4d8, 1.0));
  deck(247.2, 254, wAt(250) + 0.8, col(0xfff4d8, 0.95));
  place(mu, mv, 0, -1);
  cyl(GW, 0, 0, y0 + 296 * s, y0 + 333 * s, 0.006, 0.0025, 4, col(0xeeeee8, 0.7), 0);
  box(GW, -0.004, 0.004, y0 + 333 * s, y0 + 333 * s + 0.008, -0.004, 0.004, col(0xff2020, 1.0));
}

// ═════════════════════════════════════════ init / update ═════════════════════════════════════════
function findRoom() { return (layout.ROOMS || []).find(r => r && r.kind === KIND) || null; }
export function init() {
  try {
    ROOM = findRoom();
    if (!ROOM) return;
    GRP = rooms.group(ROOM);
    const t0 = performance.now();
    if (!ATLAS) paintAtlas();
    build(ROOM);
    ST.ms = Math.round(performance.now() - t0);
  } catch (e) {
    console.error('[towerlobby] init', e);
    cleanup();
    throw e;
  }
}
function cleanup() {
  for (const m of MESHES) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); }
  MESHES.length = 0;
  for (const c of COLS) try { layout.removeCollider?.(c); } catch (e) { /* ignore */ }
  COLS.length = 0;
  for (const h of PEOPLE) try { peds.removeStatic?.(h); } catch (e) { /* ignore */ }
  PEOPLE.length = 0; BUILT = false;
}
export function update(dt) {
  if (!BUILT) {
    // the room may be registered late: look again every 2 s for a while
    if (tries < 30 && (retryT -= dt) <= 0) { retryT = 2; tries++; if (findRoom()) init(); }
    return;
  }
  if (!GRP || !GRP.visible || !IN_MESH) return;
  indT += dt;
  const step = Math.floor(indT / 1.7);
  if (step === indStep) return;
  indStep = step;
  const uv = IN_MESH.geometry.attributes.uv;
  for (const q of INDQ) {
    const r = CL['ind' + ((step + q.phase) % IND.length)];
    uv.setXY(q.vi, r.u0, r.v0); uv.setXY(q.vi + 1, r.u1, r.v0); uv.setXY(q.vi + 2, r.u1, r.v1); uv.setXY(q.vi + 3, r.u0, r.v1);
  }
  uv.needsUpdate = true;
}
