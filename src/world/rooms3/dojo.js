// rooms3/dojo.js — furnishing of the round-3 room of kind "dojo" (one agent owns this file).
// Tesshin Budōgu 鉄心武道具: a martial-arts supply shop at the front (where the player buys his weapons) with a small raised
// tatami training floor at the back (two training dummies the player can hit; they rock and settle).
//
// PROGRESS NOTES (round 3)
//   done        — atlas (one 1024² canvas), shop: wall racks (bokken stand, horizontal rack, bat crate), uniform / belt
//                 shelving, glass blade case under three track spotlights (+ faint additive beams), armour on its chest,
//                 counter with till / soroban / ledger, tansu + shuriken board behind it, hanging signs + lanterns, window
//                 displays; dojo: tatami platform, kamidana, scrolls, rules board, name board, taiko, staff rack, bench;
//                 ceiling beams, lights, duct, AC; collision; armory spot; 4 static people; 2 dummies via combat.addTarget.
//   in progress — nothing.
//   not started — nothing planned beyond this.
//
// Everything is built in the room-local frame (rooms.js kit: u = right as you walk in, v = into the room, origin = door
// centre on the facade line), so the room may move or resize without edits here. Mesh frame: X = -u, Z = v.
// Draw calls: main + glow + hot + glass + beams + 2 dummies = 7.
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import * as combat from '../../game/combat.js';
import { rng, tint, JP_FONT, JP_SERIF } from '../../core/util.js';

let ROOM = null, GROUP = null, DONE = false, HI = true;
const STATS = { calls: 0, tris: 0, spots: [] };
const COLS = [], SPOTS = [], HANDLES = [], TARGETS = [], DUMMIES = [];
let beamMat = null;
export function stats() { return STATS; }
/** Test hook: tilt (rad) of each dummy and whether it is settled. */
export function _debug() { return DUMMIES.map(d => ({ tilt: +Math.hypot(d.ax, d.az).toFixed(3), rest: d.rest })); }

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null;
let ax = 0, ay = 0, rowH = 0, WU = 0, WV = 0;
const CL = {};
function cell(name, w, h, draw) {
  if (ax + w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
  const x = ax + 2, y = ay + 2;
  ax += w + 4; rowH = Math.max(rowH, h);
  if (y + h > AS) console.warn('[dojo] atlas full at ' + name);
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[dojo] paint ' + name, e); }
  AX.restore();
  const c = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  CL[name] = c; return c;
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, px, col, o = {}) { const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * (o.lh || 1.05), px, col, o); }
function grain(c, w, h, base, line, R, n = 26, vertical = false) {
  c.fillStyle = base; c.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    c.strokeStyle = line; c.globalAlpha = 0.25 + R() * 0.45; c.lineWidth = 0.6 + R() * 1.4; c.beginPath();
    const o = R() * (vertical ? w : h), a = 1 + R() * 3, f = 0.02 + R() * 0.05;
    for (let k = 0; k <= 24; k++) {
      const t = k / 24 * (vertical ? h : w), d = o + Math.sin(t * f + i) * a;
      if (vertical) { if (k) c.lineTo(d, t); else c.moveTo(d, t); } else { if (k) c.lineTo(t, d); else c.moveTo(t, d); }
    }
    c.stroke();
  }
  c.globalAlpha = 1;
}
const price = (id, def) => { try { const w = combat.WEAPONS && combat.WEAPONS[id]; return (w && w.price) || def; } catch (e) { return def; } };
const yen = n => '¥' + Math.round(n).toLocaleString('en-US');

function paintAtlas() {
  AC = document.createElement('canvas'); AC.width = AC.height = AS; AX = AC.getContext('2d');
  AX.fillStyle = '#ffffff'; AX.fillRect(0, 0, AS, AS);
  const R = rng(4242);
  const wc = cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  cell('wood', 128, 128, (c, w, h) => grain(c, w, h, '#efe6da', '#a88c6c', R, 30));
  cell('woodV', 64, 128, (c, w, h) => grain(c, w, h, '#efe6da', '#a88c6c', R, 18, true));
  cell('tatami', 256, 128, (c, w, h) => {
    c.fillStyle = '#c9c37e'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 3) { c.fillStyle = (x / 3) % 2 ? 'rgba(90,80,30,0.16)' : 'rgba(255,250,200,0.10)'; c.fillRect(x, 0, 2, h); }
    for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(120,110,50,${0.05 + R() * 0.08})`; c.fillRect(R() * w, 0, 1, h); }
    c.fillStyle = '#1e2a3c'; c.fillRect(0, 0, w, 11); c.fillRect(0, h - 11, w, 11);
    c.fillStyle = 'rgba(200,190,150,0.35)'; for (let x = 4; x < w; x += 12) { c.fillRect(x, 4, 5, 2); c.fillRect(x + 6, h - 6, 5, 2); }
  });
  cell('straw', 64, 128, (c, w, h) => {
    c.fillStyle = '#c8a860'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { c.fillStyle = R() < 0.5 ? 'rgba(120,90,30,0.35)' : 'rgba(250,230,160,0.35)'; c.fillRect(R() * w, 0, 1 + R() * 1.5, h); }
  });
  cell('armor', 128, 128, (c, w, h) => {
    c.fillStyle = '#16100e'; c.fillRect(0, 0, w, h);
    for (let r = 0; r < 8; r++) {
      const y = r * 16;
      c.fillStyle = '#2a1c18'; c.fillRect(0, y, w, 4);
      c.fillStyle = '#c9a24a'; for (let x = 2; x < w; x += 8) c.fillRect(x, y + 1, 2, 2);
      for (let x = 0; x < w; x += 4) { c.fillStyle = r === 0 ? '#c8c2b4' : r < 3 ? '#b8302c' : '#2d4f9e'; c.fillRect(x, y + 4, 3, 12); }
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(0, y + 14, w, 2);
    }
  });
  cell('tsuka', 64, 16, (c, w, h) => {
    c.fillStyle = '#e8e2d2'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#16120e'; for (let x = -8; x < w; x += 8) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 4, h / 2); c.lineTo(x, h); c.lineTo(x + 8, h); c.lineTo(x + 4, h / 2); c.lineTo(x + 8, 0); c.fill(); }
  });
  const scroll = (name, words, seed) => cell(name, 88, 352, (c, w, h) => {
    c.fillStyle = '#2b4a3a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c9a24a'; for (let y = 4; y < 46; y += 8) for (let x = (y / 8 % 2) * 5; x < w; x += 10) c.fillRect(x, y, 3, 3);
    for (let y = h - 46; y < h - 4; y += 8) for (let x = (y / 8 % 2) * 5; x < w; x += 10) c.fillRect(x, y, 3, 3);
    c.fillStyle = '#efe7d2'; c.fillRect(8, 48, w - 16, h - 96);
    c.fillStyle = 'rgba(140,110,60,0.10)'; for (let i = 0; i < 14; i++) c.fillRect(8, 48 + R() * (h - 96), w - 16, 1);
    const n = [...words].length, px = n > 3 ? 50 : 60;
    VT(c, words, w / 2, 62 + (h - 96 - 30 - n * px * 1.05) / 2, px, '#14100c', { f: JP_SERIF, w: '900' });
    c.fillStyle = '#b8241e'; c.fillRect(w / 2 - 9, h - 82, 18, 18); T(c, '鉄', w / 2, h - 73, 12, '#f4d8c8', { f: JP_SERIF });
    void seed;
  });
  scroll('scroll1', '心技体', 1); scroll('scroll2', '不動心', 2); scroll('scroll3', '一期一会', 3);
  cell('rules', 320, 240, (c, w, h) => {
    grain(c, w, h, '#d9c6a2', '#8a6a40', R, 20);
    c.strokeStyle = '#3a2614'; c.lineWidth = 8; c.strokeRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#f2ead6'; c.fillRect(14, 14, w - 28, h - 28);
    VT(c, '道場訓', w - 42, 26, 30, '#14100c', { f: JP_SERIF, w: '900' });
    const L = ['一 礼節を重んず', '一 道具を愛す', '一 己に克つ', '一 仲間を敬う', '一 稽古を怠らず'];
    for (let i = 0; i < L.length; i++) VT(c, L[i], w - 92 - i * 44, 28, 21, '#1c1814', { f: JP_SERIF, w: '700' });
    c.fillStyle = '#b8241e'; c.fillRect(26, h - 50, 20, 20);
  });
  cell('plaque', 360, 110, (c, w, h) => {
    grain(c, w, h, '#5a3a20', '#2a1a0c', R, 22);
    c.strokeStyle = '#2a1a0c'; c.lineWidth = 6; c.strokeRect(3, 3, w - 6, h - 6);
    T(c, '鉄心館', w / 2, h / 2 - 4, 66, '#f1e4c4', { f: JP_SERIF, w: '900' });
    T(c, 'TESSHIN-KAN', w / 2, h - 14, 13, '#d0a860', { f: 'Georgia,serif' });
  });
  cell('names', 512, 200, (c, w, h) => {
    grain(c, w, h, '#6a4628', '#2e1c0e', R, 18);
    c.fillStyle = '#f2ead6'; c.fillRect(w - 46, 8, 38, h - 16); VT(c, '門人', w - 27, 30, 26, '#14100c', { f: JP_SERIF, w: '900', lh: 1.6 });
    const S = ['山本', '佐々木', '中村', '小林', '加藤', '吉田', '山田', '松本', '井上', '木村', '林', '清水', '山崎', '森', '池田', '橋本', '阿部', '石川', '前田', '藤田', '岡田', '後藤', '長谷川', '村上'];
    const N = ['健', '葵', '翔', '陸', '結衣', '蓮', '花', '大翔', '凛', '悠', '陽向', '湊', '芽依', '樹', '蒼', '楓', '律', '紬', '新', '咲', '颯', '澪'];
    for (let row = 0; row < 2; row++) for (let i = 0; i < 21; i++) {
      const x = w - 58 - i * 21.5, y = 8 + row * 96;
      c.fillStyle = R() < 0.12 ? '#e8d6b0' : '#efe4c8'; c.fillRect(x - 9, y, 18, 88);
      c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x + 9, y, 1.5, 88);
      const nm = S[(R() * S.length) | 0] + N[(R() * N.length) | 0];
      VT(c, nm, x, y + 4, [...nm].length > 3 ? 13 : 15, '#16120e', { f: JP_SERIF, w: '700', lh: 1.0 });
    }
  });
  const tag = (name, jp, en, p) => cell(name, 150, 56, (c, w, h) => {
    c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, w, h); c.fillStyle = '#b8241e'; c.fillRect(0, 0, 6, h);
    T(c, jp, 14, 16, 16, '#1a1a1a', { a: 'left', max: 70 }); T(c, en, w - 6, 16, 10, '#666', { a: 'right', f: 'Arial,sans-serif', max: 60 });
    T(c, p, w - 8, 40, 22, '#b8241e', { a: 'right', f: 'Arial,sans-serif' });
  });
  tag('tag0', '木刀', 'BOKKEN', yen(price('bokken', 9000))); tag('tag1', 'バット', 'BAT', yen(price('bat', 4000)));
  tag('tag2', '刀', 'KATANA', yen(price('katana', 60000))); tag('tag3', '手裏剣10枚', 'SHURIKEN', yen(price('shuriken', 3000)));
  tag('tag4', '道着', 'GI', '¥8,800'); tag('tag5', '帯', 'BELT', '¥1,200'); tag('tag6', '竹刀', 'SHINAI', '¥5,500');
  const sign = (name, jp, en) => cell(name, 260, 76, (c, w, h) => {
    grain(c, w, h, '#3a2616', '#1a0e06', R, 14);
    c.strokeStyle = '#c9a24a'; c.lineWidth = 2; c.strokeRect(5, 5, w - 10, h - 10);
    T(c, jp, w / 2, 32, 30, '#f6efe0', { f: JP_SERIF, w: '900', max: w - 24 }); T(c, en, w / 2, 60, 12, '#d8b060', { f: 'Arial,sans-serif', max: w - 24 });
  });
  sign('cat0', '木刀・竹刀', 'BOKKEN · SHINAI'); sign('cat1', 'バット', 'BATS · 木製 / 金属'); sign('cat2', '道着・帯', 'UNIFORMS · BELTS'); sign('cat3', '手裏剣', 'SHURIKEN · 10枚入');
  cell('budogu', 380, 120, (c, w, h) => {
    c.fillStyle = '#16100a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#c9a24a'; c.lineWidth = 3; c.strokeRect(6, 6, w - 12, h - 12);
    T(c, '武具', 120, h / 2, 70, '#fbf4e4', { w: '900' });
    T(c, 'BUDŌGU', 280, h / 2 - 14, 26, '#e8c070', { f: 'Georgia,serif' });
    T(c, '鉄心武道具', 280, h / 2 + 22, 20, '#f0e0c0', { f: JP_SERIF });
  });
  cell('notice', 300, 110, (c, w, h) => {
    c.fillStyle = '#fffdf6'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8202a'; c.fillRect(0, 0, w, 24);
    T(c, 'お願い · PLEASE', w / 2, 13, 14, '#fff');
    T(c, '素振りは畳の上で', w / 2, 52, 28, '#1a1a1a', { max: w - 20 });
    T(c, 'Practice swings on the tatami only', w / 2, 88, 14, '#444', { f: 'Arial,sans-serif', max: w - 16 });
  });
  cell('poster', 200, 280, (c, w, h) => {
    c.fillStyle = '#141c34'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#c8202a'; c.beginPath(); c.arc(w * 0.58, 118, 62, 0, 7); c.fill();
    c.strokeStyle = '#0a0e1a'; c.lineCap = 'round'; c.lineWidth = 9; // a kendoka, raised shinai
    c.beginPath(); c.moveTo(118, 168); c.lineTo(112, 120); c.lineTo(122, 92); c.stroke();
    c.beginPath(); c.arc(124, 80, 12, 0, 7); c.fillStyle = '#0a0e1a'; c.fill();
    c.lineWidth = 5; c.beginPath(); c.moveTo(118, 100); c.lineTo(150, 64); c.lineTo(176, 44); c.stroke();
    c.lineWidth = 9; c.beginPath(); c.moveTo(112, 150); c.lineTo(96, 180); c.moveTo(116, 150); c.lineTo(134, 182); c.stroke();
    VT(c, '夜行杯', 34, 22, 40, '#f4efe2', { f: JP_SERIF, w: '900' });
    T(c, '剣道大会', w / 2, 206, 30, '#f4efe2', { f: JP_SERIF, w: '900' });
    T(c, '12.20 SUN · 市民体育館', w / 2, 236, 13, '#e8c070', { f: 'Arial,sans-serif' });
    T(c, '第十二回 · 一般の部 / 少年の部', w / 2, 258, 12, '#c8cde0');
  });
  cell('belts', 200, 280, (c, w, h) => {
    c.fillStyle = '#f8f4ea'; c.fillRect(0, 0, w, h);
    T(c, '帯の色', w / 2, 24, 26, '#1a1a1a', { f: JP_SERIF, w: '900' }); T(c, 'BELT RANKS', w / 2, 48, 12, '#555', { f: 'Arial,sans-serif' });
    const B = [['#f4f4f0', '白帯', '十級'], ['#f2d43a', '黄帯', '八級'], ['#f07a2a', '橙帯', '六級'], ['#2f9a4a', '緑帯', '四級'], ['#2a5fb0', '青帯', '三級'], ['#6a3e1e', '茶帯', '一級'], ['#141414', '黒帯', '初段']];
    for (let i = 0; i < B.length; i++) {
      const y = 66 + i * 30; c.fillStyle = B[i][0]; c.fillRect(16, y, 96, 18); c.strokeStyle = '#888'; c.lineWidth = 1; c.strokeRect(16, y, 96, 18);
      T(c, B[i][1], 140, y + 9, 15, '#1a1a1a'); T(c, B[i][2], 182, y + 9, 12, '#b8241e');
    }
  });
  cell('cal', 140, 190, (c, w, h) => {
    c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = '#1e2a4a'; c.fillRect(0, 0, w, 40);
    T(c, '12月', 40, 21, 22, '#fff'); T(c, 'DECEMBER 2026', 100, 21, 10, '#d8c890', { f: 'Arial,sans-serif' });
    const days = ['日', '月', '火', '水', '木', '金', '土'];
    for (let i = 0; i < 7; i++) T(c, days[i], 12 + i * 19, 52, 10, i === 0 ? '#c8202a' : '#333');
    for (let d = 1; d <= 31; d++) { const k = d + 1, col = k % 7, row = (k / 7) | 0; T(c, String(d), 12 + col * 19, 70 + row * 20, 11, col === 0 ? '#c8202a' : '#222', { f: 'Arial,sans-serif' }); }
    c.strokeStyle = '#c8202a'; c.lineWidth = 2; c.beginPath(); c.arc(12 + 6 * 19 - 19 * 0, 70 + 2 * 20, 9, 0, 7); c.stroke();
    T(c, '鉄心武道具', w / 2, h - 10, 10, '#666');
  });
  cell('clock', 128, 128, (c, w, h) => {
    c.fillStyle = '#3a2616'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f6f2e6'; c.beginPath(); c.arc(64, 64, 58, 0, 7); c.fill();
    c.strokeStyle = '#222'; for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2, r0 = i % 5 ? 52 : 46; c.lineWidth = i % 5 ? 1 : 3; c.beginPath(); c.moveTo(64 + Math.sin(a) * r0, 64 - Math.cos(a) * r0); c.lineTo(64 + Math.sin(a) * 56, 64 - Math.cos(a) * 56); c.stroke(); }
    T(c, '12', 64, 30, 14, '#222', { f: 'Arial,sans-serif' }); T(c, '6', 64, 99, 14, '#222', { f: 'Arial,sans-serif' }); T(c, '3', 98, 64, 14, '#222', { f: 'Arial,sans-serif' }); T(c, '9', 30, 64, 14, '#222', { f: 'Arial,sans-serif' });
    c.lineCap = 'round'; c.lineWidth = 5; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 + Math.sin(-0.5) * 30, 64 - Math.cos(-0.5) * 30); c.stroke();
    c.lineWidth = 3; c.beginPath(); c.moveTo(64, 64); c.lineTo(64 + Math.sin(1.1) * 44, 64 - Math.cos(1.1) * 44); c.stroke();
    c.fillStyle = '#c8202a'; c.beginPath(); c.arc(64, 64, 4, 0, 7); c.fill();
  });
  const gi = (name, base, line, lab) => cell(name, 120, 56, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    c.strokeStyle = line; c.lineWidth = 2; c.beginPath(); c.moveTo(0, 8); c.lineTo(w, 8); c.moveTo(0, h - 8); c.lineTo(w, h - 8); c.stroke();
    c.lineWidth = 6; c.beginPath(); c.moveTo(30, 0); c.lineTo(60, h * 0.55); c.lineTo(90, 0); c.stroke();
    c.fillStyle = '#c8202a'; c.fillRect(w - 30, h - 20, 22, 12); T(c, lab, w - 19, h - 14, 9, '#fff');
  });
  gi('giW', '#f2f0ea', '#c8c4b8', '3号'); gi('giB', '#1c2a4a', '#0e1626', '4号'); gi('giK', '#1a1a1c', '#000', '袴');
  const pbox = (name, bg, fg, jp, en, icon) => cell(name, 120, 80, (c, w, h) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(0, 0, w, 6);
    T(c, jp, 72, 30, 18, fg, { max: 88 }); T(c, en, 72, 56, 10, fg, { f: 'Arial,sans-serif', max: 88 });
    c.save(); c.translate(22, 40); c.fillStyle = fg;
    if (icon === 'star') { c.beginPath(); for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, r = i % 2 ? 6 : 16; c.lineTo(Math.sin(a) * r, -Math.cos(a) * r); } c.fill(); c.fillStyle = bg; c.beginPath(); c.arc(0, 0, 3, 0, 7); c.fill(); }
    else if (icon === 'ring') { c.lineWidth = 6; c.strokeStyle = fg; c.beginPath(); c.arc(0, 0, 12, 0, 7); c.stroke(); c.fillRect(-2, -6, 4, 12); }
    else { c.fillRect(-3, -16, 6, 32); c.fillRect(-10, 6, 20, 4); }
    c.restore();
  });
  pbox('box0', '#1a1a1e', '#d8dce4', '手裏剣', '10 PCS · 練習用', 'star'); pbox('box1', '#6a4224', '#f2e2c0', '鍔', 'TSUBA', 'ring');
  pbox('box2', '#1e2e52', '#e8ecf6', '竹刀袋', 'SHINAI BAG', 'bar'); pbox('box3', '#f4f2ea', '#b8241e', '手入れ', 'CARE KIT', 'bar');
  cell('keys', 128, 96, (c, w, h) => {
    c.fillStyle = '#7a5a22'; c.fillRect(0, 0, w, h);
    for (let r = 0; r < 5; r++) for (let k = 0; k < 7; k++) {
      const x = 12 + k * 17, y = 12 + r * 17; c.fillStyle = '#1a1410'; c.beginPath(); c.arc(x, y, 7.5, 0, 7); c.fill();
      c.fillStyle = r === 0 ? '#c8202a' : '#f2ecdc'; c.beginPath(); c.arc(x, y, 6, 0, 7); c.fill();
      T(c, String((9 - r + k) % 10), x, y + 0.5, 7, r === 0 ? '#fff' : '#222', { f: 'Arial,sans-serif' });
    }
  });
  cell('tillfront', 128, 64, (c, w, h) => {
    c.fillStyle = '#b88a3a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#6a4a18'; c.lineWidth = 2; c.strokeRect(4, 4, w - 8, h - 8);
    for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(16 + i * 19, 12, 5, 0, Math.PI); c.stroke(); c.beginPath(); c.arc(16 + i * 19, h - 12, 5, Math.PI, 0); c.stroke(); }
    c.fillStyle = '#e8c870'; c.beginPath(); c.ellipse(w / 2, h / 2, 30, 14, 0, 0, 7); c.fill(); c.stroke();
    T(c, '鉄心', w / 2, h / 2 + 1, 16, '#5a3a10', { f: JP_SERIF, w: '900' });
  });
  cell('display', 96, 40, (c, w, h) => { c.fillStyle = '#18140e'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2ecdc'; c.fillRect(4, 6, w - 8, h - 12); T(c, '¥ 9,000', w / 2, h / 2 + 1, 18, '#1a1a1a', { f: 'Georgia,serif' }); });
  cell('shoji', 128, 128, (c, w, h) => {
    c.fillStyle = '#fbf6e8'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#8a6a44'; for (let i = 0; i <= 4; i++) { c.fillRect(i * 31, 0, 4, h); c.fillRect(0, i * 31, w, 4); }
  });
  cell('ofuda', 40, 120, (c, w, h) => { c.fillStyle = '#fbf8f0'; c.fillRect(0, 0, w, h); VT(c, '鉄心守', w / 2, 10, 18, '#111', { f: JP_SERIF, w: '900' }); c.fillStyle = '#c8202a'; c.fillRect(w / 2 - 7, h - 26, 14, 14); });
  cell('win0', 280, 110, (c, w, h) => {
    c.fillStyle = '#f6efe0'; c.fillRect(0, 0, w, h); c.strokeStyle = '#1a1410'; c.lineWidth = 4; c.strokeRect(4, 4, w - 8, h - 8);
    T(c, '入門セット', w / 2, 40, 38, '#1a1410', { f: JP_SERIF, w: '900' }); T(c, 'STARTER SETS INSIDE · 木刀・道着・帯', w / 2, 82, 13, '#b8241e', { f: 'Arial,sans-serif', max: w - 20 });
  });
  cell('win1', 280, 110, (c, w, h) => {
    c.fillStyle = '#16100a'; c.fillRect(0, 0, w, h); c.strokeStyle = '#c9a24a'; c.lineWidth = 3; c.strokeRect(5, 5, w - 10, h - 10);
    T(c, '手裏剣 入荷', w / 2, 42, 36, '#fbf4e4', { f: JP_SERIF, w: '900' }); T(c, 'SHURIKEN IN STOCK · ' + yen(price('shuriken', 3000)) + ' / 10', w / 2, 82, 14, '#e8c070', { f: 'Arial,sans-serif', max: w - 20 });
  });
  cell('casecard', 200, 60, (c, w, h) => {
    c.fillStyle = '#1a1410'; c.fillRect(0, 0, w, h); c.fillStyle = '#c9a24a'; c.fillRect(0, h - 4, w, 4);
    T(c, '刀 · KATANA', w / 2, 20, 18, '#f6efe0', { f: JP_SERIF, w: '900' }); T(c, '展示品 DISPLAY  ' + yen(price('katana', 60000)), w / 2, 44, 13, '#e8c070', { f: 'Arial,sans-serif' });
  });
  cell('target', 96, 96, (c, w, h) => {
    c.fillStyle = '#7a3a22'; c.fillRect(0, 0, w, h);
    const C = ['#f2ead8', '#c8202a', '#f2ead8', '#c8202a']; for (let i = 0; i < 4; i++) { c.fillStyle = C[i]; c.beginPath(); c.arc(48, 48, 44 - i * 11, 0, 7); c.fill(); }
  });
  cell('mon', 64, 64, (c, w, h) => {
    c.fillStyle = '#121010'; c.fillRect(0, 0, w, h); c.strokeStyle = '#d4aa50'; c.lineWidth = 4; c.beginPath(); c.arc(32, 32, 26, 0, 7); c.stroke();
    c.fillStyle = '#d4aa50'; for (let i = 0; i < 3; i++) { const y = 16 + i * 12; c.beginPath(); c.moveTo(32, y); c.lineTo(44, y + 6); c.lineTo(32, y + 12); c.lineTo(20, y + 6); c.fill(); }
  });
  cell('grille', 128, 128, (c, w, h) => { c.fillStyle = '#e8e8e4'; c.fillRect(0, 0, w, h); c.fillStyle = '#b8bab6'; for (let i = 0; i < 4; i++) { c.fillRect(8, 8 + i * 3, w - 16, 1); c.fillRect(8, h - 20 + i * 3, w - 16, 1); } c.fillStyle = '#d4d6d2'; c.fillRect(30, 30, 68, 68); });
  ATLAS = new THREE.CanvasTexture(AC); ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 8;
}

// ═════════════════════════════════════════ builder ═════════════════════════════════════════
// Object frame: (U, V) position in room-local coordinates, facing (fu, fv); local a = to the object's right, b = forward.
const L = { main: [], glow: [], hot: [], glass: [], beam: [] };
const O = { U: 0, V: 0, fu: 0, fv: 1, ru: 1, rv: 0, ry: 0 };
function obj(U, V, fu = 0, fv = 1) { const l = Math.hypot(fu, fv) || 1; O.U = U; O.V = V; O.fu = fu / l; O.fv = fv / l; O.ru = O.fv; O.rv = -O.fu; O.ry = Math.atan2(-O.fu, O.fv); }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _c = new THREE.Color();
const ou = (a, b) => O.U + a * O.ru + b * O.fu;
const ov = (a, b) => O.V + a * O.rv + b * O.fv;
function put(list, g, a, y, b, ry = 0, rx = 0, rz = 0) {
  _p.set(-ou(a, b), y, ov(a, b));
  _q.setFromEuler(_e.set(rx, O.ry + ry, rz, 'YXZ'));
  g.applyMatrix4(_m.compose(_p, _q, _s));
  if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; }
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  L[list].push(g);
}
const KEYS = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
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
  const uv = g.attributes.uv; if (!uv) return;
  for (let k = 0; k < uv.count; k++) { if (cl) uv.setXY(k, cl.u0 + uv.getX(k) * (cl.u1 - cl.u0), cl.v0 + uv.getY(k) * (cl.v1 - cl.v0)); else uv.setXY(k, WU, WV); }
}
/** Box: (a, b) centre on the plan, y0 bottom; w across (a), h up, d along b. faces {px,nx,py,ny,pz,nz,all}; pz = front. */
function box(list, a, y0, b, w, h, d, col, o = null) {
  const g = new THREE.BoxGeometry(w, h, d); tint(g, col); faceUV(g, o);
  put(list, g, a, y0 + h / 2, b, o && o.ry || 0, o && o.rx || 0, o && o.rz || 0);
}
/** Cylinder centred at (a, yc, b) — axis up unless rotated (rx = π/2 → along b; rz = π/2 → across a). */
function cyl(list, a, yc, b, rt, rb, h, seg, col, o = null) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!(o && o.open)); tint(g, col); whole(g, o && o.cell);
  if (o && o.sz) g.scale(1, 1, o.sz);
  put(list, g, a, yc, b, o && o.ry || 0, o && o.rx || 0, o && o.rz || 0);
}
function sph(list, a, y, b, r, col, sx = 1, sy = 1, sz = 1, det = 1) {
  const g = new THREE.IcosahedronGeometry(r, det); g.scale(sx, sy, sz); tint(g, col); whole(g, null); put(list, g, a, y, b);
}
/** Flat panel facing the object's forward (b) direction, centre (a, y, b). ry turns it, rx tilts it (−: leans back). */
function quad(list, a, y, b, w, h, cl, col = '#ffffff', ry = 0, rx = 0) {
  const g = new THREE.PlaneGeometry(w, h); tint(g, col); whole(g, cl); put(list, g, a, y, b, ry, rx);
}
/** Room-local world point of object (a, b). */
const _w = { x: 0, y: 0, z: 0 };
function ow(a, b) { return rooms.toWorld(ROOM, ou(a, b), ov(a, b), _w); }
function solid(u0, u1, v0, v1, h) { // room-local rectangle → collision box
  const A = rooms.toWorld(ROOM, u0, v0, {}), B = rooms.toWorld(ROOM, u1, v1, {});
  COLS.push(layout.addBox(Math.min(A.x, B.x), Math.min(A.z, B.z), Math.max(A.x, B.x), Math.max(A.z, B.z), h, 'furniture'));
}
function circ(u, v, r, h) { const p = rooms.toWorld(ROOM, u, v, _w); COLS.push(layout.addCircle(p.x, p.z, r, h, 'furniture')); }
/** World yaw of a room-local direction (du, dv). */
function wyaw(du, dv) { const A = rooms.toWorld(ROOM, 0, 0, {}), B = rooms.toWorld(ROOM, du, dv, {}); return Math.atan2(B.x - A.x, B.z - A.z); }
function person(u, v, du, dv, opts, coll = true) {
  const p = rooms.toWorld(ROOM, u, v, {});
  let h = null;
  try { h = (peds.spawnStatic && peds.spawnStatic(p.x, p.z, wyaw(du, dv), { y: ROOM.y, ...opts })) || null; } catch (e) { h = null; }
  if (h) { HANDLES.push(h); if (coll && opts.pose !== 'counter' && opts.pose !== 'sit') COLS.push(layout.addCircle(p.x, p.z, 0.24, 1.7, 'static-ped')); }
  return h;
}
function mergeAll(list) {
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

// ═════════════════════════════════════════ pieces ═════════════════════════════════════════
const OAK = '#c89a62', RED_OAK = '#8a4a2a', EBONY = '#2a1c14', LACQ = '#141010', BRASS = '#b88a3a', STEEL = '#c8ccd2';
/** A bokken standing up, bottom at y0, local frame = current object frame. */
function bokkenUp(a, y0, b, col, lean = 0) { // leans back (toward -b) by `lean` radians
  const at = s => [y0 + s * Math.cos(lean), b - s * Math.sin(lean)];
  let [y, bb] = at(0.37); box('main', a, y - 0.37, bb, 0.03, 0.74, 0.026, col, { rx: -lean });
  [y, bb] = at(0.875); box('main', a, y - 0.135, bb, 0.034, 0.27, 0.03, col, { rx: -lean });
  if (HI) { [y, bb] = at(0.745); cyl('main', a, y, bb, 0.038, 0.038, 0.012, 8, '#1a1410', { rx: -lean }); }
}
/** A long item lying along the object's b axis, centre (a, y, b). kind: bokken | shinai | bat | katana | jo */
function lying(a, y, b, kind, col) {
  if (kind === 'shinai') {
    cyl('main', a, y, b + 0.12, 0.016, 0.016, 0.86, 6, '#d8c48a', { rx: Math.PI / 2 });
    cyl('main', a, y, b - 0.42, 0.018, 0.018, 0.26, 6, '#f2efe6', { rx: Math.PI / 2 });
    if (HI) { cyl('main', a, y, b + 0.56, 0.019, 0.019, 0.05, 6, '#e8e0c8', { rx: Math.PI / 2 }); cyl('main', a, y, b - 0.28, 0.035, 0.035, 0.01, 8, '#3a2416', { rx: Math.PI / 2 }); }
  } else if (kind === 'jo') {
    cyl('main', a, y, b, 0.013, 0.013, 1.25, 6, col, { rx: Math.PI / 2 });
  } else if (kind === 'katana') {
    box('main', a, y - 0.015, b + 0.13, 0.032, 0.03, 0.76, col);
    box('main', a, y - 0.017, b - 0.38, 0.034, 0.034, 0.25, '#ffffff', { all: CL.tsuka });
    cyl('glow', a, y, b - 0.245, 0.04, 0.04, 0.012, 10, BRASS, { rx: Math.PI / 2 });
  } else { // bokken
    box('main', a, y - 0.013, b + 0.12, 0.03, 0.026, 0.74, col);
    box('main', a, y - 0.015, b - 0.38, 0.034, 0.03, 0.27, col);
    if (HI) cyl('main', a, y, b - 0.24, 0.038, 0.038, 0.012, 8, '#1a1410', { rx: Math.PI / 2 });
  }
}
function bat(a, y0, b, col, rx = 0, rz = 0) {
  cyl('main', a, y0 + 0.42, b, 0.013, 0.033, 0.84, 8, col, { rx, rz });
  if (HI) cyl('main', a + Math.sin(rz) * 0.43, y0 + 0.85, b + Math.sin(rx) * 0.43, 0.019, 0.019, 0.016, 8, '#1a1410', { rx, rz });
}
function star(a, y, b, r, pts = 4) { // flat throwing star facing the object's forward
  const s = new THREE.Shape();
  for (let i = 0; i < pts * 2; i++) { const t = i / (pts * 2) * Math.PI * 2, rr = i % 2 ? r * 0.32 : r; const x = Math.sin(t) * rr, yy = Math.cos(t) * rr; if (i) s.lineTo(x, yy); else s.moveTo(x, yy); }
  s.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.12, 0, Math.PI * 2, true); s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.004, bevelEnabled: false, curveSegments: 6 });
  tint(g, STEEL); whole(g, null); put('glow', g, a, y, b);
}

// ═════════════════════════════════════════ the room ═════════════════════════════════════════
function build() {
  const room = ROOM, bb = rooms.bounds(room), sh = room.shell || {};
  const Hw = Math.min(sh.Hw ?? (bb.u1 - bb.u0) / 2, (bb.u1 - bb.u0) / 2);
  const UL = -Hw, UR = Hw, V0 = Math.max(0.3, sh.v0 ?? bb.v0), V1 = sh.v1 ?? bb.v1, H = room.h;
  const D = V1 - V0;
  if (Hw < 3.2 || D < 8) throw new Error('dojo room too small for the plan: ' + (2 * Hw).toFixed(2) + ' × ' + D.toFixed(2));
  // plan (room-local): shop v V0..VT, raised tatami VT..V1
  const VT = V1 - Math.min(4.2, D * 0.4);      // tatami front edge
  const TOP = 0.07;                             // tatami top above the floor
  const R = rng(9137);
  try { rooms.setFinish(room, { floor: 'darkWood' }); } catch (e) { /* shell may lack the hook */ }

  // ───────── ceiling: beams, light boxes, duct, AC, spotlight track ─────────
  obj(0, 0);
  const BEAMS = [];
  for (let v = V0 + 1.5; v < V1 - 0.2; v += 1.5) { BEAMS.push(v); box('main', 0, H - 0.17, v, 2 * Hw, 0.17, 0.13, '#6a4a2c', { all: CL.wood }); }
  const segs = [], edges = [V0 + 0.15, ...BEAMS, V1];
  for (let i = 0; i + 1 < edges.length; i++) segs.push([edges[i] + 0.15, Math.min(edges[i + 1] - 0.15, VT - 0.15)]);
  const mids = []; for (let i = 0; i + 1 < edges.length; i++) { const m = (edges[i] + edges[i + 1]) / 2; if (m > VT + 0.6 && edges[i + 1] - edges[i] > 1.2) mids.push(m); }
  for (const u of [-2.1, 2.1]) for (const [va, vb] of segs) {
    if (vb - va < 0.5) continue;
    box('main', u, H - 0.1, (va + vb) / 2, 0.24, 0.08, vb - va, '#7a5634', { all: CL.wood });
    box('hot', u, H - 0.112, (va + vb) / 2, 0.15, 0.014, vb - va - 0.06, '#fff4e2');
  }
  for (const u of [-Hw * 0.58, 0, Hw * 0.58]) for (const v of mids) {
    box('main', u, H - 0.06, v, 0.98, 0.06, 0.98, '#5a3c22', { all: CL.wood });
    quad('glow', u, H - 0.062, v, 0.9, 0.9, CL.shoji, '#ffffff', 0, Math.PI / 2);
  }
  const DU = Hw - 0.75;
  cyl('main', DU, H - 0.34, (V0 + V1) / 2, 0.14, 0.14, D - 0.4, 12, '#b4b8bc', { rx: Math.PI / 2 });
  for (let v = V0 + 1.2; v < V1 - 0.4; v += 2.4) { box('main', DU, H - 0.34, v, 0.3, 0.3, 0.05, '#8a8e92'); box('main', DU, H - 0.2, v, 0.02, 0.2, 0.02, '#555'); }
  box('main', DU - 0.18, H - 0.42, V0 + 2.6, 0.06, 0.2, 0.32, '#d8dad6', { px: CL.grille });
  box('main', -1.6, H - 0.07, V0 + 1.9, 0.62, 0.07, 0.62, '#e4e4e0', { ny: CL.grille });
  // spotlight track over the blade case
  const CV = V0 + 3.1;                       // glass case centre (v)
  box('main', 0, H - 0.05, CV, 2.0, 0.04, 0.05, '#1a1a1a');
  for (const u of [-0.62, 0, 0.62]) {
    obj(u, CV); box('main', 0, H - 0.12, 0, 0.03, 0.08, 0.03, '#1a1a1a');
    cyl('main', 0, H - 0.2, 0, 0.05, 0.045, 0.14, 10, '#141414', { rx: 0.15 });
    cyl('hot', 0, H - 0.272, -0.01, 0.038, 0.038, 0.006, 10, '#fff2d0', { rx: 0.15 });
    // the faint beam (additive) down to the case top
    const len = H - 0.28 - 1.22, g = new THREE.CylinderGeometry(0.035, 0.24, len, 14, 1, true);
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const k = 0.5 + pos.getY(i) / len; const b = 0.004 + 0.06 * k * k * k; col[i * 3] = b; col[i * 3 + 1] = b * 0.9; col[i * 3 + 2] = b * 0.72; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); whole(g, null);
    put('beam', g, 0, 1.22 + len / 2, 0.03);
    obj(0, 0);
  }

  // ───────── dojo walls: wainscot on three walls of the training floor ─────────
  box('main', UL + 0.012, 0, (VT + V1) / 2, 0.024, 0.95, V1 - VT, '#8a6440', { all: CL.woodV });
  box('main', UR - 0.012, 0, (VT + V1) / 2, 0.024, 0.95, V1 - VT, '#8a6440', { all: CL.woodV });
  box('main', 0, 0, V1 - 0.012, 2 * Hw, 0.95, 0.024, '#8a6440', { all: CL.woodV });
  box('main', UL + 0.03, 0.95, (VT + V1) / 2, 0.06, 0.04, V1 - VT, '#5a3c22'); box('main', UR - 0.03, 0.95, (VT + V1) / 2, 0.06, 0.04, V1 - VT, '#5a3c22');
  box('main', 0, 0.95, V1 - 0.03, 2 * Hw, 0.04, 0.06, '#5a3c22');
  // skirting in the shop
  box('main', UL + 0.01, 0, (V0 + VT) / 2, 0.02, 0.1, VT - V0, '#3a2616'); box('main', UR - 0.01, 0, (V0 + VT) / 2, 0.02, 0.1, VT - V0, '#3a2616');

  // ───────── tatami platform ─────────
  box('main', 0, 0, VT + 0.04, 2 * Hw, TOP, 0.08, '#4a2e18', { all: CL.wood }); // kamachi (polished edge board)
  {
    const tv0 = VT + 0.08, rowsN = Math.max(2, Math.round((V1 - tv0) / 0.95)), rw = (V1 - tv0) / rowsN;
    const nU = Math.max(3, Math.round(2 * Hw / 1.8)), mw = 2 * Hw / nU;
    for (let r = 0; r < rowsN; r++) {
      const v = tv0 + (r + 0.5) * rw, off = r % 2 ? mw / 2 : 0;
      const edges = [UL]; for (let k = 1; k <= nU; k++) { const e = UL + k * mw - off; if (e > UL + 0.05 && e < UR - 0.05) edges.push(e); } edges.push(UR);
      for (let k = 0; k + 1 < edges.length; k++) {
        const a0 = edges[k], a1 = edges[k + 1], tone = 0.92 + R() * 0.14;
        box('main', (a0 + a1) / 2, 0, v, a1 - a0 - 0.006, TOP - 0.004, rw - 0.006, new THREE.Color(tone, tone, tone * 0.97).getHex(), { py: CL.tatami, all: null });
      }
    }
  }
  // shoes left at the step
  if (HI) for (const [u, c] of [[-1.25, '#f2f2f0'], [-0.95, '#1a1a1a'], [0.9, '#2a4a8a']]) for (const s of [-0.06, 0.06]) {
    box('main', u + s, 0, VT - 0.2, 0.09, 0.07, 0.26, c); box('main', u + s, 0, VT - 0.2, 0.095, 0.015, 0.27, '#e8e8e4');
  }

  // ───────── back wall (shinzen): kamidana, rules board, plaque, scrolls ─────────
  obj(0, V1, 0, -1);  // object frame facing the door from the back wall (b = into the room toward the door)
  // kamidana shelf
  box('main', 0, 2.3, 0.2, 1.0, 0.04, 0.38, '#d8c4a0', { all: CL.wood });
  for (const a of [-0.4, 0.4]) box('main', a, 2.1, 0.12, 0.04, 0.2, 0.22, '#c8b08a');
  box('main', 0, 2.34, 0.18, 0.46, 0.05, 0.24, '#e2d0ac', { all: CL.wood });
  box('main', 0, 2.39, 0.16, 0.3, 0.24, 0.16, '#ecdcb8', { all: CL.wood, pz: CL.ofuda });
  box('main', 0.0, 2.63, 0.16, 0.38, 0.03, 0.26, '#7a6a52', { rx: 0 });
  box('main', -0.1, 2.62, 0.16, 0.22, 0.03, 0.26, '#6a5a44', { rz: 0.35 }); box('main', 0.1, 2.62, 0.16, 0.22, 0.03, 0.26, '#6a5a44', { rz: -0.35 });
  cyl('glow', 0, 2.47, 0.25, 0.045, 0.045, 0.012, 14, '#f0e6c8', { rx: Math.PI / 2 });
  for (const a of [-0.36, 0.36]) { cyl('main', a, 2.42, 0.24, 0.03, 0.025, 0.12, 8, '#f4f2ea'); sph('main', a, 2.55, 0.24, 0.07, '#2a5a2a', 1, 1.3, 1); }
  cyl('main', 0, 2.78, 0.33, 0.026, 0.026, 1.1, 8, '#d8c080', { rz: Math.PI / 2 });
  for (const a of [-0.3, 0, 0.3]) { quad('main', a, 2.66, 0.34, 0.06, 0.2, null, '#fbfaf4'); quad('main', a, 2.66, 0.335, 0.06, 0.2, null, '#fbfaf4', Math.PI); }
  // rules board, plaque, scrolls
  box('main', 0, 1.05, 0.02, 1.12, 0.84, 0.03, '#3a2614', { pz: CL.rules });
  box('main', -Hw * 0.55, 2.12, 0.025, 1.3, 0.4, 0.05, '#5a3a20', { pz: CL.plaque });
  box('main', -Hw * 0.55, 0.98, 0.012, 0.3, 1.1, 0.012, '#ffffff', { pz: CL.scroll1 });
  for (const y of [0.98, 2.08]) cyl('main', -Hw * 0.55, y, 0.03, 0.012, 0.012, 0.36, 6, EBONY, { rz: Math.PI / 2 });
  box('main', Hw * 0.55, 0.98, 0.012, 0.3, 1.1, 0.012, '#ffffff', { pz: CL.scroll2 });
  for (const y of [0.98, 2.08]) cyl('main', Hw * 0.55, y, 0.03, 0.012, 0.012, 0.36, 6, EBONY, { rz: Math.PI / 2 });
  // a rack of practice bokken on the back wall, right of the scroll
  box('main', Hw * 0.55, 2.15, 0.04, 1.25, 0.05, 0.08, '#3a2616');
  obj(-Hw * 0.55, V1 - 0.09, -1, 0); // turned frame: lying() runs along b = across the wall
  for (let i = 0; i < 3; i++) lying(0, 2.24 + i * 0.12, 0, 'bokken', [OAK, RED_OAK, EBONY][i]);

  // ───────── left wall of the dojo: name board, staff rack, taiko ─────────
  obj(UL, (VT + V1) / 2, 1, 0);   // facing +u (into the room) from the left wall
  const dLen = V1 - VT;
  // (a > 0 runs toward the door here) name board in the middle, staff rack in the back corner
  box('main', 0, 1.42, 0.02, Math.min(2.0, dLen - 1.6), 0.94, 0.04, '#6a4628', { pz: CL.names });
  const sa = -(dLen / 2 - 0.42);
  box('main', sa, 1.55, 0.06, 0.5, 0.05, 0.1, '#3a2616'); box('main', sa, 0.04, 0.1, 0.5, 0.05, 0.16, '#3a2616');
  for (let i = 0; i < 5; i++) cyl('main', sa + (i - 2) * 0.085, 0.98, 0.1, 0.014, 0.014, 1.82, 6, i % 2 ? '#9a6a3a' : '#6a4224');
  solid(UL, UL + 0.2, (VT + V1) / 2 - sa - 0.25, (VT + V1) / 2 - sa + 0.25, 1.9);
  // taiko drum in the front corner of the dojo
  obj(UL + 0.62, VT + 0.75, 1, -0.4);
  box('main', -0.18, 0, 0, 0.05, 0.42, 0.05, '#2a1a10', { rz: 0.3 }); box('main', 0.18, 0, 0, 0.05, 0.42, 0.05, '#2a1a10', { rz: -0.3 });
  box('main', 0, 0.36, 0, 0.5, 0.05, 0.08, '#2a1a10');
  cyl('main', 0, 0.68, 0, 0.27, 0.27, 0.42, 16, '#7a2a1a', { rz: Math.PI / 2 });
  cyl('main', 0, 0.68, 0, 0.22, 0.22, 0.43, 16, '#9a3a22', { rz: Math.PI / 2 });
  for (const s of [-1, 1]) cyl('main', s * 0.216, 0.68, 0, 0.24, 0.24, 0.01, 16, '#e8dcc0', { rz: Math.PI / 2 });
  box('main', 0.05, 0.96, 0.02, 0.36, 0.022, 0.022, '#c8a070', { ry: 0.2 }); box('main', 0.05, 0.96, -0.04, 0.36, 0.022, 0.022, '#c8a070', { ry: -0.15 });
  circ(UL + 0.62, VT + 0.75, 0.4, 1.0);

  // ───────── right wall of the dojo: bench, poster, clock, calendar ─────────
  obj(UR, (VT + V1) / 2, -1, 0);   // facing -u from the right wall; a > 0 = toward the door? (right of facing -u is -v)
  const bl = Math.min(2.2, dLen - 0.9);
  box('main', 0, 0.4, 0.2, bl, 0.05, 0.36, '#9a7048', { all: CL.wood });
  for (const a of [-bl / 2 + 0.12, bl / 2 - 0.12]) box('main', a, 0, 0.2, 0.06, 0.4, 0.3, '#5a3c22');
  quad('main', bl / 2 - 0.3, 1.62, 0.012, 0.5, 0.7, CL.belts);
  quad('main', 0.1, 2.45, 0.02, 0.36, 0.36, CL.clock); box('main', 0.1, 2.27, 0.005, 0.37, 0.37, 0.02, '#3a2616');
  quad('main', -bl / 2 + 0.05, 1.6, 0.008, 0.34, 0.46, CL.cal);
  solid(UR - 0.4, UR, (VT + V1) / 2 - bl / 2, (VT + V1) / 2 + bl / 2, 0.46);

  // ───────── shop, right wall: bokken stand, horizontal rack, bat crate ─────────
  const s0 = V0 + 1.25, s1 = Math.min(VT - 0.5, V0 + 5.6); // run of the right-wall racks (v)
  const sp = (s1 - s0) / 3;
  // 1) bokken standing in a slotted stand
  obj(UR - 0.17, s0 + sp / 2, -1, 0); // a runs toward -v? right of facing -u is (fv, -fu) = (0, 1) → +v
  box('main', 0, 0, 0, sp - 0.1, 0.1, 0.3, '#5a3a20', { all: CL.wood });
  box('main', 0, 0.74, 0.04, sp - 0.1, 0.05, 0.22, '#5a3a20', { all: CL.wood, pz: CL.wood });
  for (const a of [-(sp - 0.1) / 2 + 0.03, (sp - 0.1) / 2 - 0.03]) box('main', a, 0, 0.1, 0.05, 0.79, 0.05, '#4a2e18');
  const nB = Math.floor((sp - 0.25) / 0.11);
  for (let i = 0; i < nB; i++) bokkenUp(-(sp - 0.25) / 2 + i * 0.11 + 0.05, 0.08, 0.0, [OAK, RED_OAK, OAK, EBONY, '#d8b07a'][i % 5], 0.07);
  quad('main', 0, 0.765, 0.152, 0.3, 0.11, CL.tag0);
  quad('main', 0, 2.2, -0.15, 0.78, 0.23, CL.cat0);
  // 2) horizontal wall rack: shinai, bokken, jo
  obj(UR - 0.1, s0 + sp * 1.5, -1, 0);
  for (const a of [-(sp - 0.2) / 2, (sp - 0.2) / 2]) box('main', a, 0.45, -0.05, 0.06, 1.65, 0.05, '#4a2e18', { all: CL.woodV });
  const KINDS = ['shinai', 'bokken', 'shinai', 'bokken', 'jo', 'bokken', 'shinai'];
  for (let t = 0; t < 7; t++) {
    const y = 0.56 + t * 0.22;
    for (const a of [-(sp - 0.2) / 2, (sp - 0.2) / 2]) cyl('main', a, y - 0.02, 0.03, 0.008, 0.008, 0.12, 5, '#2a1a10', { rx: Math.PI / 2 });
    // lying() runs along the object's b; here the item must run along a → turned frame
    const sU = O.U, sV = O.V; obj(sU, sV + 0, 0, 1); // temporarily facing +v
    lying(-0.02, y + 0.01, 0, KINDS[t], [OAK, RED_OAK, EBONY, OAK][t % 4]);
    obj(sU, sV, -1, 0);
  }
  quad('main', 0, 0.38, 0.06, 0.3, 0.11, CL.tag6);
  // 3) bat crate
  obj(UR - 0.2, s0 + sp * 2.5, -1, 0);
  const cw = sp - 0.15;
  box('main', 0, 0, 0, cw, 0.06, 0.36, '#6a4628');
  for (const a of [-cw / 2 + 0.02, cw / 2 - 0.02]) box('main', a, 0, 0, 0.04, 0.56, 0.36, '#6a4628', { all: CL.wood });
  box('main', 0, 0.52, 0.16, cw, 0.05, 0.04, '#6a4628', { all: CL.wood }); box('main', 0, 0.52, -0.16, cw, 0.05, 0.04, '#6a4628');
  box('main', 0, 0.2, 0.17, cw, 0.08, 0.02, '#6a4628', { all: CL.wood });
  const BC = ['#d8b07a', '#c8925a', '#1a1a1a', '#e2c48e', STEEL, '#8a4a2a', '#d8b07a', '#202a48', '#c8925a', '#e2c48e'];
  const nBat = Math.max(4, Math.floor((cw - 0.1) / 0.11) * 2);
  for (let i = 0; i < nBat; i++) { const row = i % 2, k = i >> 1; bat(-cw / 2 + 0.1 + k * 0.11 + row * 0.05, 0.06, row ? 0.08 : -0.08, BC[i % BC.length], (R() - 0.5) * 0.12, (R() - 0.5) * 0.12 + (row ? -0.05 : 0.05) * 0); }
  quad('main', 0, 0.24, 0.182, 0.3, 0.11, CL.tag1);
  // three bats on wall pegs above
  for (let i = 0; i < 3; i++) {
    const y = 1.25 + i * 0.26;
    for (const a of [-0.35, 0.3]) cyl('main', a, y - 0.04, 0.12, 0.008, 0.008, 0.12, 5, '#2a1a10', { rx: Math.PI / 2 });
    cyl('main', -0.02, y, 0.15, 0.013, 0.033, 0.84, 8, BC[(i * 3 + 1) % BC.length], { rz: Math.PI / 2 });
  }
  quad('main', 0, 2.2, 0.03, 0.78, 0.23, CL.cat1);
  solid(UR - 0.4, UR, s0 - 0.05, s1 + 0.05, 2.3);

  // ───────── shop, left wall: uniform + belt shelving ─────────
  const l0 = V0 + 1.0, l1 = Math.min(V0 + 3.9, VT - 2.6), ll = l1 - l0;
  obj(UL + 0.21, (l0 + l1) / 2, 1, 0); // facing +u, a runs toward -v (right of +u is (0,-1))
  box('main', 0, 0, -0.2, ll, 2.2, 0.02, '#7a5634', { all: CL.wood });
  for (const a of [-ll / 2, 0, ll / 2]) box('main', a, 0, 0, 0.03, 2.2, 0.42, '#5a3c22', { all: CL.woodV });
  const SH = [0.08, 0.5, 0.9, 1.3, 1.7, 2.1];
  for (const y of SH) box('main', 0, y - 0.025, 0, ll, 0.025, 0.42, '#6a4a2c', { all: CL.wood });
  const bay = ll / 2 - 0.04;
  for (const side of [-1, 1]) {
    const ac = side * ll / 4;
    // floor: product boxes
    for (let k = 0; k < 3; k++) { const c = CL['box' + ((k + (side > 0 ? 1 : 0)) % 4)]; box('main', ac + (k - 1) * bay / 3, 0.08, 0.02, bay / 3 - 0.03, 0.22 + (k % 2) * 0.06, 0.34, '#ffffff', { pz: c, all: [null, '#d8d0c0'] }); }
    // hakama and gi stacks
    const rowsDef = [[0.5, 'giK', '#1a1a1c'], [0.9, 'giW', '#f2f0ea'], [1.3, side > 0 ? 'giB' : 'giW', side > 0 ? '#1c2a4a' : '#f2f0ea']];
    for (const [y, cn, col] of rowsDef) {
      const n = Math.max(2, Math.floor(bay / 0.36));
      for (let k = 0; k < n; k++) {
        const hN = 2 + ((R() * 3) | 0);
        for (let j = 0; j < hN; j++) box('main', ac - bay / 2 + (k + 0.5) * bay / n, y + j * 0.065, 0.02 + (R() - 0.5) * 0.02, bay / n - 0.04, 0.06, 0.32, col, { pz: [CL[cn], '#ffffff'], ry: (R() - 0.5) * 0.06 });
      }
    }
    // belts: coils in a grid
    const BCOL = ['#f4f4f0', '#f2d43a', '#f07a2a', '#2f9a4a', '#2a5fb0', '#6a3e1e', '#141414'];
    const nb = Math.max(3, Math.floor(bay / 0.13));
    for (let k = 0; k < nb; k++) for (let j = 0; j < 2; j++) {
      const col = BCOL[(k + (side > 0 ? 3 : 0)) % 7];
      cyl('main', ac - bay / 2 + (k + 0.5) * bay / nb, 1.7 + 0.025, -0.08 + j * 0.17, 0.055, 0.055, 0.045, 10, col);
      if (j === 1 && HI) cyl('main', ac - bay / 2 + (k + 0.5) * bay / nb, 1.7 + 0.07, 0.09, 0.055, 0.055, 0.045, 10, col);
    }
    // top: boxes and a rolled bag
    box('main', ac - bay / 4, 2.1, 0.0, bay / 2 - 0.06, 0.26, 0.32, '#ffffff', { pz: CL.box2, all: [null, '#c8c0b0'] });
    cyl('main', ac + bay / 4, 2.1 + 0.11, 0.0, 0.11, 0.11, bay / 2 - 0.1, 10, side > 0 ? '#1e2e52' : '#6a1a1a', { rz: Math.PI / 2 });
  }
  quad('main', ll / 4, 0.93, 0.215, 0.26, 0.097, CL.tag4); quad('main', -ll / 4, 1.73, 0.215, 0.26, 0.097, CL.tag5);
  quad('main', 0, 2.55, -0.17, 0.82, 0.24, CL.cat2);
  solid(UL, UL + 0.43, l0 - 0.04, l1 + 0.04, 2.3);

  // ───────── counter (left, back of the shop) with the shopkeeper's corner behind it ─────────
  const c0 = l1 + 0.45, c1 = Math.min(VT - 0.35, c0 + 2.0), cl = c1 - c0, cm = (c0 + c1) / 2;
  const CU = UL + 1.35;                     // centre line of the counter (u); front face at CU + 0.31
  obj(CU, cm, 1, 0);                        // facing +u (toward the customer); a runs toward -v
  box('main', 0, 0, 0, cl, 0.9, 0.56, '#6a4428', { all: CL.wood });
  box('main', 0, 0.9, 0.02, cl + 0.06, 0.05, 0.64, '#3a2414', { all: CL.wood });
  for (let k = 0; k < Math.floor(cl / 0.16); k++) box('main', -cl / 2 + 0.08 + k * 0.16, 0.08, 0.285, 0.1, 0.76, 0.012, '#7a5232', { all: CL.woodV });
  box('main', 0, 0, 0.29, cl, 0.08, 0.02, '#2a1a10');
  // till (keys toward the shopkeeper), display flag toward the customer
  {
    const ta = -cl / 2 + 0.35;
    box('main', ta, 0.95, -0.03, 0.42, 0.09, 0.4, '#7a5620');                              // cash drawer
    box('glow', ta, 1.04, -0.02, 0.38, 0.15, 0.26, BRASS, { pz: [CL.tillfront, '#ffffff'] });  // ornate body, front to the customer
    box('glow', ta, 1.06, -0.2, 0.38, 0.012, 0.17, '#ffffff', { py: CL.keys, rx: -0.55 });      // key bank toward the shopkeeper
    box('main', ta, 1.19, -0.05, 0.28, 0.13, 0.07, '#5a3a14', { pz: [CL.display, '#ffffff'], nz: [CL.display, '#ffffff'] });
    box('glow', ta, 1.32, -0.05, 0.3, 0.025, 0.08, BRASS); cyl('glow', ta, 1.36, -0.05, 0.02, 0.03, 0.05, 8, BRASS);
    cyl('main', ta + 0.21, 1.08, -0.04, 0.012, 0.012, 0.1, 6, '#3a2a1a', { rz: Math.PI / 2 });
    box('main', ta + 0.26, 1.02, -0.04, 0.012, 0.1, 0.012, '#3a2a1a'); cyl('main', ta + 0.27, 1.02, -0.04, 0.018, 0.018, 0.04, 8, '#1a1410');
  }
  // soroban, ledger, bell, tea, tray of tsuba, card stand
  box('main', 0.02, 0.95, -0.05, 0.34, 0.025, 0.12, '#2a1a10');
  if (HI) for (let r = 0; r < 13; r++) for (let k = 0; k < 5; k++) box('main', 0.02 - 0.15 + r * 0.025, 0.975, -0.05 + (k === 0 ? 0.035 : -0.045 + k * 0.016), 0.016, 0.013, 0.012, '#5a3018');
  box('main', 0.42, 0.95, -0.02, 0.3, 0.012, 0.22, '#1e2a4a', { ry: -0.1 });
  box('main', 0.35, 0.962, -0.02, 0.135, 0.008, 0.2, '#f6f2e6', { ry: -0.1, rz: 0.05 }); box('main', 0.49, 0.962, -0.02, 0.135, 0.008, 0.2, '#f6f2e6', { ry: -0.1, rz: -0.05 });
  if (HI) {
    sph('glow', cl / 2 - 0.15, 0.97, 0.18, 0.035, STEEL, 1, 0.7, 1); cyl('main', cl / 2 - 0.15, 0.955, 0.18, 0.04, 0.045, 0.012, 10, '#1a1a1a');
    cyl('main', cl / 2 - 0.35, 0.985, -0.12, 0.035, 0.03, 0.07, 10, '#5a6a5a'); cyl('main', cl / 2 - 0.5, 1.0, -0.15, 0.06, 0.06, 0.1, 10, '#2a2420');
    box('main', -0.32, 0.95, 0.14, 0.26, 0.02, 0.16, '#1a1410');
    for (let k = 0; k < 3; k++) cyl('glow', -0.4 + k * 0.08, 0.975, 0.14, 0.032, 0.032, 0.008, 10, ['#b88a3a', '#3a3a3a', '#8a5a2a'][k]);
  }
  // price card for the katana by the till (customer side)
  box('main', -cl / 2 + 0.75, 0.95, 0.22, 0.24, 0.08, 0.012, '#1a1410', { pz: CL.casecard, rx: -0.4 });
  // behind the counter: tansu, shelves with boxes, shuriken board
  obj(UL + 0.17, cm, 1, 0);
  box('main', 0, 0, 0, cl, 0.88, 0.34, '#4a2a16', { all: CL.wood });
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
    const a = -cl / 2 + (k + 0.5) * cl / 3, y = 0.06 + r * 0.27;
    box('main', a, y, 0.172, cl / 3 - 0.04, 0.24, 0.01, '#5a3420', { all: CL.wood });
    box('main', a, y + 0.1, 0.18, 0.08, 0.025, 0.012, '#141414');
  }
  for (const y of [1.3, 1.7]) {
    box('main', 0, y, -0.02, cl, 0.025, 0.3, '#5a3a20', { all: CL.wood });
    let a = -cl / 2 + 0.05;
    while (a < cl / 2 - 0.2) { const w = 0.16 + R() * 0.1, h = 0.12 + R() * 0.12, k = (R() * 4) | 0; box('main', a + w / 2, y + 0.025, 0, w - 0.02, h, 0.24, '#ffffff', { pz: CL['box' + k], all: [null, '#c8c0b0'] }); a += w; }
  }
  box('main', 0, 2.0, -0.13, Math.min(1.5, cl - 0.2), 0.62, 0.03, '#2a1a10');
  quad('main', 0, 2.5, -0.11, 0.6, 0.175, CL.cat3);
  for (let i = 0; i < 9; i++) { const a = -0.55 + (i % 5) * 0.27 + ((i / 5) | 0) * 0.13, y = 2.27 - ((i / 5) | 0) * 0.17; star(a, y, -0.112, 0.055 + (i % 3) * 0.008, i % 3 === 1 ? 6 : 4); }
  quad('main', 0.55, 2.08, -0.112, 0.24, 0.09, CL.tag3);
  // hanging sign above the counter (faces the door, both sides painted)
  obj(CU - 0.1, c0 + 0.15, 0, -1);
  box('glow', 0, 2.22, 0, 1.15, 0.36, 0.035, '#ffffff', { pz: CL.budogu, nz: CL.budogu, all: [null, '#2a1a10'] });
  for (const a of [-0.45, 0.45]) box('main', a, 2.58, 0, 0.008, H - 2.58, 0.008, '#222');
  // chōchin lanterns over the counter
  for (const vv of [c0 + 0.7, c1 - 0.45]) {
    obj(CU - 0.25, vv);
    sph('glow', 0, 2.25, 0, 0.16, '#f2e6d0', 1, 1.35, 1, 2); cyl('main', 0, 2.48, 0, 0.09, 0.09, 0.05, 10, '#1a1a1a'); cyl('main', 0, 2.03, 0, 0.09, 0.09, 0.04, 10, '#1a1a1a');
    box('main', 0, 2.5, 0, 0.008, H - 2.5, 0.008, '#222');
  }
  // the service corner is closed to the player (counter + gate)
  solid(UL, CU + 0.33, c0 - 0.04, c1 + 0.05, 1.05);
  obj(UL + (CU - 0.31 - UL) / 2, c1 + 0.03, 0, -1);
  box('main', 0, 0, 0, CU - 0.31 - UL - 0.02, 0.85, 0.04, '#5a3a20', { all: CL.woodV });
  // the notice on the dojo-side end of the counter
  obj(CU, c1 + 0.04 + 0.0, 0, 1);
  // (faces the tatami — readable by someone about to swing on it)
  quad('main', 0, 0.6, 0.002, 0.42, 0.155, CL.notice);
  // also a copy facing the door on the shelving end
  obj(UL + 0.215, l0 - 0.022, 0, -1); quad('main', 0, 1.55, 0, 0.4, 0.147, CL.notice);

  // ───────── glass blade case (centre) ─────────
  obj(0, CV, 0, -1); // front faces the door
  box('main', 0, 0, 0, 1.8, 0.78, 0.7, '#3a2414', { all: CL.wood });
  box('main', 0, 0.06, 0.352, 1.7, 0.62, 0.008, '#4a2e1a', { all: CL.wood });
  box('main', 0, 0.78, 0, 1.78, 0.02, 0.68, '#5a1018');
  for (const [a, b] of [[-0.89, -0.34], [0.89, -0.34], [-0.89, 0.34], [0.89, 0.34]]) box('main', a, 0.8, b, 0.02, 0.44, 0.02, '#1a1a1a');
  for (const b of [-0.34, 0.34]) box('main', 0, 1.22, b, 1.8, 0.02, 0.02, '#1a1a1a');
  for (const a of [-0.89, 0.89]) box('main', a, 1.22, 0, 0.02, 0.02, 0.7, '#1a1a1a');
  box('glass', 0, 0.8, -0.345, 1.76, 0.42, 0.006, '#ffffff'); box('glass', 0, 0.8, 0.345, 1.76, 0.42, 0.006, '#ffffff');
  box('glass', -0.885, 0.8, 0, 0.006, 0.42, 0.68, '#ffffff'); box('glass', 0.885, 0.8, 0, 0.006, 0.42, 0.68, '#ffffff');
  box('glass', 0, 1.225, 0, 1.76, 0.006, 0.68, '#ffffff');
  box('hot', 0, 1.205, 0.3, 1.6, 0.012, 0.03, '#fff4dc');
  // 3-tier sword stand at the back of the case; swords lie across (along a)
  box('main', 0, 0.8, 0.18, 0.9, 0.025, 0.16, LACQ);
  for (const a of [-0.36, 0.36]) { box('main', a, 0.8, 0.18, 0.035, 0.36, 0.12, LACQ); box('glow', a, 0.825, 0.245, 0.02, 0.3, 0.004, '#c9a24a'); }
  const across = (y, b, kind, col) => { const sU = O.U, sV = O.V, sf = [O.fu, O.fv]; obj(ou(0, b), ov(0, b), O.ru, O.rv); lying(0, y, 0, kind, col); obj(sU, sV, sf[0], sf[1]); };
  across(0.88, 0.18, 'katana', LACQ);
  across(0.99, 0.18, 'katana', '#5a1414');
  // the bare blade on the top tier (polished; sits in the glow pass so the spotlight reads on it)
  box('glow', 0.12, 1.1, 0.18, 0.74, 0.03, 0.005, '#e8eef4');
  box('main', 0.12, 1.1 + 0.022, 0.18, 0.74, 0.006, 0.006, '#9aa4ae');
  box('main', -0.39, 1.098, 0.18, 0.25, 0.034, 0.03, '#ffffff', { all: CL.tsuka });
  cyl('glow', -0.255, 1.115, 0.18, 0.04, 0.04, 0.012, 10, BRASS, { rz: Math.PI / 2 });
  // front row: tantō on a low stand, tsuba on the cloth, the price card
  box('main', -0.45, 0.8, -0.12, 0.3, 0.05, 0.08, LACQ);
  box('glow', -0.45, 0.86, -0.12, 0.2, 0.02, 0.004, '#e8eef4'); box('main', -0.62, 0.852, -0.12, 0.12, 0.028, 0.026, '#ffffff', { all: CL.tsuka });
  for (let k = 0; k < 3; k++) cyl('glow', 0.05 + k * 0.13, 0.81, -0.14, 0.04, 0.04, 0.01, 12, ['#b88a3a', '#2a2a2a', '#8a5a2a'][k]);
  box('main', 0.6, 0.8, -0.2, 0.26, 0.08, 0.012, '#1a1410', { pz: CL.casecard, rx: -0.5 });
  solid(-0.95, 0.95, CV - 0.4, CV + 0.4, 1.25);

  // ───────── armour on its chest (back right of the shop, facing the door, turned a little to the middle) ─────────
  const AU = Math.min(UR - 1.25, 2.5), AV = Math.min(VT - 0.85, s1 + 0.1);
  obj(AU, AV, -0.35, -1);
  box('main', 0, 0, 0, 0.74, 0.44, 0.56, LACQ, { pz: [null, LACQ] });
  quad('main', 0, 0.22, 0.282, 0.2, 0.2, CL.mon);
  box('glow', 0, 0.42, 0, 0.75, 0.02, 0.57, '#a8823a');
  // suneate (shin guards) hanging over the front
  for (const s of [-1, 1]) { box('main', s * 0.13, 0.06, 0.3, 0.11, 0.34, 0.025, '#1a1410'); box('glow', s * 0.13, 0.12, 0.315, 0.02, 0.24, 0.004, '#c9a24a'); }
  // haidate (thigh apron) across the lap
  box('main', 0, 0.44, 0.14, 0.46, 0.05, 0.3, '#ffffff', { all: CL.armor });
  // kusazuri (skirt plates)
  for (const [a, b, ry] of [[0, 0.17, 0], [-0.19, 0.03, -1.3], [0.19, 0.03, 1.3], [0, -0.15, Math.PI]]) box('main', a, 0.46, b, 0.25, 0.27, 0.025, '#ffffff', { all: CL.armor, ry, rx: ry === 0 ? -0.25 : 0 });
  // dō (cuirass)
  cyl('main', 0, 0.94, 0, 0.19, 0.165, 0.42, 12, '#ffffff', { cell: CL.armor, sz: 0.78 });
  box('main', 0, 1.1, 0.13, 0.26, 0.07, 0.03, '#1a1410'); box('glow', 0, 1.12, 0.147, 0.2, 0.012, 0.004, '#c9a24a');
  cyl('main', 0, 1.18, 0, 0.09, 0.1, 0.06, 10, '#1a1410');
  // sode (shoulder plates) and kote (sleeves) resting forward
  for (const s of [-1, 1]) {
    box('main', s * 0.27, 0.88, 0.0, 0.03, 0.27, 0.22, '#ffffff', { all: CL.armor, rz: -s * 0.22 });
    cyl('main', s * 0.24, 0.86, 0.1, 0.045, 0.04, 0.42, 8, '#2a3a5a', { rx: -0.75, rz: s * 0.08 });
    box('main', s * 0.21, 0.66, 0.26, 0.08, 0.05, 0.1, '#1a1410');
  }
  // kabuto (helmet): bowl, flared neck guard, visor, side wings, crest; dark mask beneath
  sph('main', 0, 1.33, 0.02, 0.1, '#0a0808', 1, 1, 1);
  sph('main', 0, 1.42, 0, 0.15, '#1c1614', 1, 0.78, 1.05, 2);
  for (let k = 0; k < 3; k++) cyl('main', 0, 1.34 - k * 0.045, -0.01, 0.155 + k * 0.03, 0.18 + k * 0.03, 0.045, 14, '#ffffff', { cell: CL.armor, open: true });
  box('main', 0, 1.39, 0.14, 0.26, 0.018, 0.09, '#1a1410', { rx: -0.25 });
  for (const s of [-1, 1]) box('main', s * 0.19, 1.3, 0.07, 0.03, 0.12, 0.08, '#ffffff', { all: CL.armor, ry: s * 0.5 });
  box('main', 0, 1.24, 0.12, 0.15, 0.1, 0.06, '#5a1a14');
  for (const s of [-1, 1]) box('glow', s * 0.065, 1.42, 0.17, 0.018, 0.26, 0.006, '#d8b050', { rz: s * 0.38 });
  circ(AU, AV, 0.48, 1.8);

  // ───────── window displays (low, so the room stays visible from the street) ─────────
  const W0 = V0 + 0.08, W1 = Math.min(V0 + 0.95, 1.3);
  // left: starter set on red felt, card facing the street
  obj(-(1.15 + (Hw - 0.45 - 1.15) / 2), (W0 + W1) / 2, 0, -1);
  const dw = Hw - 0.45 - 1.15;
  box('main', 0, 0, 0, dw, 0.26, W1 - W0, '#3a2414', { all: CL.wood });
  box('main', 0, 0.26, 0, dw - 0.02, 0.012, W1 - W0 - 0.02, '#6a141a');
  box('main', -dw / 2 + 0.35, 0.27, 0.08, 0.36, 0.03, 0.1, LACQ);
  for (const s of [-1, 1]) box('main', -dw / 2 + 0.35 + s * 0.15, 0.27, 0.08, 0.03, 0.2, 0.08, LACQ);
  { const sU = O.U, sV = O.V; obj(ou(-dw / 2 + 0.35, 0.08), ov(-dw / 2 + 0.35, 0.08), O.ru, O.rv); lying(0, 0.45, 0, 'bokken', RED_OAK); lying(0, 0.38, 0, 'bokken', OAK); obj(sU, sV, 0, -1); }
  for (let j = 0; j < 2; j++) box('main', 0.05, 0.27 + j * 0.065, 0.05, 0.32, 0.06, 0.28, '#f2f0ea', { pz: [CL.giW, '#ffffff'] });
  cyl('main', 0.05, 0.42, 0.05, 0.06, 0.06, 0.04, 10, '#141414');
  box('main', dw / 2 - 0.3, 0.27, 0.22, 0.42, 0.165, 0.015, '#f6efe0', { pz: CL.win0, all: [null, '#3a2414'], rx: -0.2 });
  // right: shinai barrel + shuriken card facing the street
  obj(1.15 + dw / 2, (W0 + W1) / 2, 0, -1);
  box('main', 0, 0, 0, dw, 0.26, W1 - W0, '#3a2414', { all: CL.wood });
  box('main', 0, 0.26, 0, dw - 0.02, 0.012, W1 - W0 - 0.02, '#1a1a20');
  cyl('main', dw / 2 - 0.35, 0.27 + 0.27, 0, 0.2, 0.18, 0.54, 14, '#6a4628', { cell: CL.woodV });
  for (const y of [0.34, 0.74]) cyl('main', dw / 2 - 0.35, y, 0, 0.205, 0.205, 0.03, 14, '#1a1410');
  for (let k = 0; k < 7; k++) { const t = k / 7 * Math.PI * 2; cyl('main', dw / 2 - 0.35 + Math.cos(t) * 0.09, 0.27 + 0.6, Math.sin(t) * 0.09, 0.016, 0.016, 1.16, 6, k % 3 ? '#d8c48a' : '#c8b070', { rx: Math.sin(t) * 0.1, rz: -Math.cos(t) * 0.1 }); }
  box('main', -dw / 2 + 0.4, 0.27, 0.1, 0.44, 0.17, 0.015, '#16100a', { pz: CL.win1, all: [null, '#16100a'], rx: -0.2 });
  for (let i = 0; i < 3; i++) { obj(1.15 + dw / 2, (W0 + W1) / 2, 0, -1); star(-dw / 2 + 0.4 + (i - 1) * 0.15 - 0.0, 0.52 + (i % 2) * 0.05, 0.02, 0.05, i === 1 ? 6 : 4); }
  solid(-(Hw - 0.45), -1.15, W0, W1, 0.5); solid(1.15, Hw - 0.45, W0, W1, 0.5);
  // umbrella stand inside the door, right
  obj(1.42, W1 + 0.32);
  cyl('main', 0, 0.22, 0, 0.12, 0.11, 0.44, 12, '#5a5e62', { open: true });
  cyl('main', 0.03, 0.55, 0.02, 0.012, 0.012, 0.85, 6, '#1a2a4a', { rz: -0.08 }); cyl('main', -0.04, 0.5, -0.02, 0.014, 0.014, 0.8, 6, '#8a1a1a', { rz: 0.1 });
  circ(1.42, W1 + 0.32, 0.15, 0.9);

  return { VT, TOP, CU, cm, c0, c1, CV, AU, AV, s0, s1 };
}

// ═════════════════════════════════════════ training dummies ═════════════════════════════════════════
function buildDummy(type) {
  const save = { L: { ...L } };
  for (const k in L) L[k] = [];
  obj(0, 0, 0, -1);
  if (type === 0) { // straw-wrapped post on a cross base
    box('main', 0, 0, 0, 0.62, 0.07, 0.12, '#4a2e18', { all: CL.wood }); box('main', 0, 0, 0, 0.12, 0.07, 0.62, '#4a2e18', { all: CL.wood });
    cyl('main', 0, 0.35, 0, 0.055, 0.06, 0.6, 10, '#6a4628');
    cyl('main', 0, 1.06, 0, 0.115, 0.12, 1.0, 14, '#ffffff', { cell: CL.straw });
    for (const y of [0.62, 0.86, 1.1, 1.34, 1.52]) cyl('main', 0, y, 0, 0.123, 0.123, 0.028, 14, '#7a5a2a');
    cyl('main', 0, 1.6, 0, 0.06, 0.112, 0.08, 14, '#d8bc70', { cell: CL.straw });
  } else { // padded figure on a weighted base
    cyl('main', 0, 0.09, 0, 0.27, 0.3, 0.18, 18, '#1a1a1c');
    cyl('main', 0, 0.2, 0, 0.22, 0.27, 0.04, 18, '#2a2a2e');
    cyl('main', 0, 0.36, 0, 0.045, 0.045, 0.3, 10, '#a8acb0');
    for (let k = 0; k < 5; k++) cyl('main', 0, 0.25 + k * 0.05, 0, 0.06, 0.06, 0.015, 10, '#6a6e72');
    cyl('main', 0, 0.84, 0, 0.18, 0.2, 0.66, 16, '#7a3a22', { sz: 0.82 });
    cyl('main', 0, 1.2, 0, 0.12, 0.18, 0.08, 16, '#6a3020', { sz: 0.82 });
    for (const y of [0.6, 1.08]) cyl('main', 0, y, 0, 0.205, 0.205, 0.035, 16, '#e8e2d2', { sz: 0.82 });
    quad('main', 0, 0.86, 0.168, 0.24, 0.24, CL.target);
    cyl('main', 0, 1.27, 0, 0.055, 0.06, 0.08, 10, '#5a2818');
    sph('main', 0, 1.42, 0, 0.12, '#8a4a2c', 1, 1.12, 1, 2);
    for (const s of [-1, 1]) cyl('main', s * 0.24, 1.0, 0.03, 0.06, 0.07, 0.22, 10, '#7a3a22', { rz: s * 1.15 });
  }
  const list = L.main;
  for (const k in L) L[k] = save.L[k];
  return mergeAll(list);
}
function addDummy(type, u, v, TOP, mat) {
  const geo = buildDummy(type);
  const m = rooms.prep(new THREE.Mesh(geo, mat));
  const p = rooms.toWorld(ROOM, u, v, {});
  m.position.set(p.x, ROOM.y + TOP, p.z);
  const yaw = rooms.yawIn(ROOM);
  m.rotation.set(0, yaw, 0);
  m.name = ROOM.id + '-dummy' + type;
  GROUP.add(m);
  const d = { mesh: m, yaw, ax: 0, az: 0, wx: 0, wz: 0, tw: 0, ww: 0, k: type ? 46 : 120, c: type ? 3.2 : 7, gain: type ? 1.0 : 0.45, rest: true, x: p.x, z: p.z, tris: geo.attributes.position.count / 3 };
  DUMMIES.push(d);
  circ(u, v, type ? 0.3 : 0.24, 0.98); // < 1 m: combat's line-of-sight test (minH 1.0) must not see the dummy as a wall
  try {
    const t = combat.addTarget ? combat.addTarget({
      x: p.x, z: p.z, y: ROOM.y + TOP, r: type ? 0.3 : 0.2, h: 1.65, dummy: true, room: ROOM.id,
      onHit(dmg, info) {
        const dx = (info && info.dx) || 0, dz = (info && info.dz) || 0, l = Math.hypot(dx, dz) || 1, imp = (0.9 + Math.min(80, dmg || 10) * 0.045) * d.gain;
        d.wx += dx / l * imp; d.wz += dz / l * imp; d.ww += (Math.random() - 0.5) * imp * (type ? 3 : 0.6); d.rest = false;
      },
    }) : null;
    if (t) TARGETS.push(t);
  } catch (e) { console.warn('[dojo] addTarget', e); }
  return d;
}
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _ax = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function stepDummy(d, dt) {
  if (d.rest) return;
  const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
  for (let i = 0; i < n; i++) {
    d.wx += (-d.k * d.ax - d.c * d.wx) * h; d.wz += (-d.k * d.az - d.c * d.wz) * h; d.ww += (-30 * d.tw - 2.5 * d.ww) * h;
    d.ax += d.wx * h; d.az += d.wz * h; d.tw += d.ww * h;
  }
  const a = Math.hypot(d.ax, d.az);
  if (a > 0.45) { d.ax *= 0.45 / a; d.az *= 0.45 / a; }
  if (Math.abs(d.tw) > 0.6) d.tw = Math.sign(d.tw) * 0.6;
  const e = Math.abs(d.ax) + Math.abs(d.az) + Math.abs(d.wx) + Math.abs(d.wz) + Math.abs(d.tw) + Math.abs(d.ww);
  if (e < 2e-4) { d.ax = d.az = d.wx = d.wz = d.tw = d.ww = 0; d.rest = true; }
  const ang = Math.hypot(d.ax, d.az);
  if (ang > 1e-6) { _ax.set(d.az / ang, 0, -d.ax / ang); _qa.setFromAxisAngle(_ax, ang); } else _qa.identity();
  _qb.setFromAxisAngle(_up, d.yaw + d.tw);
  d.mesh.quaternion.multiplyQuaternions(_qa, _qb);
}

// ═════════════════════════════════════════ init / update ═════════════════════════════════════════
function cleanup() {
  for (const c of COLS) { try { layout.removeCollider(c); } catch (e) { /* */ } }
  for (const s of SPOTS) { try { layout.removeSpot(s); } catch (e) { /* */ } }
  for (const h of HANDLES) { try { peds.removeStatic && peds.removeStatic(h); } catch (e) { /* */ } }
  for (const t of TARGETS) { try { combat.removeTarget && combat.removeTarget(t); } catch (e) { /* */ } }
  if (GROUP) for (const m of GROUP.children.filter(c => c.name && c.name.startsWith(ROOM.id + '-'))) GROUP.remove(m);
  COLS.length = SPOTS.length = HANDLES.length = TARGETS.length = DUMMIES.length = 0;
  for (const k in L) L[k] = [];
}
export function init() {
  if (DONE) return;
  const room = layout.ROOMS.find(r => r && r.kind === 'dojo' && !r.upper && r.door);
  if (!room) return; // the shell is not there (yet): nothing to do
  DONE = true;
  ROOM = room; HI = !G.quality || G.quality.level !== 'low';
  const t0 = performance.now();
  try {
    GROUP = rooms.group(room);
    paintAtlas(); STATS.msAtlas = Math.round(performance.now() - t0);
    const P = build();
    const kind = room.kind;
    const mats = {
      main: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.66 }),
      glow: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.95, roughness: 0.35, metalness: 0.2 }),
      hot: rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.4, roughness: 0.5 }),
      glass: rooms.litMat(0xdcecf2, { kind, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0.1, glow: 0.04 }),
    };
    beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true });
    mats.beam = beamMat;
    const origin = rooms.toWorld(room, 0, 0, {}), theta = rooms.yawIn(room);
    let calls = 0, tris = 0;
    for (const k of ['main', 'glow', 'hot', 'glass', 'beam']) {
      if (!L[k].length) continue;
      const geo = mergeAll(L[k]); L[k] = [];
      const m = rooms.prep(new THREE.Mesh(geo, mats[k]));
      m.position.set(origin.x, room.y, origin.z); m.rotation.y = theta; m.name = room.id + '-' + k;
      if (k === 'glass' || k === 'beam') m.renderOrder = 2;
      GROUP.add(m); calls++; tris += geo.attributes.position.count / 3;
    }
    // training dummies (own meshes, so they can rock)
    const dmat = mats.main;
    const du = Math.min(1.6, (room.shell && room.shell.Hw || 4) * 0.38), dv = P.VT + (rooms.bounds(room).v1 - P.VT) * 0.45;
    for (const [t, u] of [[0, -du], [1, du]]) { const d = addDummy(t, u, dv, P.TOP, dmat); calls++; tris += d.tris; }
    // the armory spot: on the free floor in front of the counter, facing it
    const su = P.CU + 0.31 + 0.66, sv = P.cm, sp = rooms.toWorld(room, su, sv, {});
    SPOTS.push(layout.addSpot({ kind: 'armory', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: wyaw(-1, 0), r: 1.2, label: 'Weapons', jp: '武具', data: { room: room.id } }));
    // people
    person(P.CU - 0.62, P.cm, 1, 0, { pose: 'counter', look: { outfit: 'elder', seed: 1907 }, glance: true }, false);
    person(rooms.bounds(room).u1 - 0.95, P.s0 + (P.s1 - P.s0) * 0.83, 1, 0.15, { pose: 'stand', look: { outfit: 'casualW', seed: 3311 }, glance: false });
    person(0.35, P.CV + 0.72, 0, -1, { pose: 'stand', look: { outfit: 'suit', seed: 5150 }, glance: true });
    const bH = (room.shell && room.shell.Hw) || 4;
    person(bH - 0.22, P.VT + (rooms.bounds(room).v1 - P.VT) * 0.5 + 0.15, -1, 0, { pose: 'sit', seatH: 0.45, look: { outfit: 'student', seed: 2718 }, glance: true }, false);
    STATS.calls = calls; STATS.tris = Math.round(tris);
    STATS.spots = SPOTS.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)} yaw ${s.yaw.toFixed(2)}`);
    STATS.peds = HANDLES.length; STATS.targets = TARGETS.length; STATS.ms = Math.round(performance.now() - t0);
    room.data = room.data || {}; room.data.furnished = 'rooms3/dojo';
  } catch (e) {
    console.error('[dojo] furnishing failed, room left empty: ' + (e && e.message), e);
    try { cleanup(); } catch (_) { /* */ }
    STATS.calls = 0; STATS.tris = 0; STATS.spots = []; STATS.error = String(e && e.message || e);
  }
}
let lastNight = -1;
export function update(dt) {
  if (!DONE || !GROUP || !GROUP.visible) return;
  const t = Math.min(0.05, dt || 0);
  for (let i = 0; i < DUMMIES.length; i++) stepDummy(DUMMIES[i], t);
  if (beamMat) { const n = G.env ? G.env.night : 1; if (Math.abs(n - lastNight) > 0.01) { lastNight = n; beamMat.color.setScalar(0.35 + 0.65 * n); } }
}
