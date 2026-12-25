// rooms3/pharmacy.js — furnishing of the round-3 room of kind "pharmacy" (Midori Drug みどり薬局). One agent owns this file.
//
// PROGRESS NOTES (round 3)
//   done: whole room — floor tiles + shine, ceiling lights / ducts / detectors, 4 double-sided gondolas with end caps and
//         ~2,000 merged product boxes / bottles (one 1024² atlas of invented labels), shelf rails, wobbler price bursts,
//         hanging aisle signs + POP cards + fair banner, cosmetics wall (lit shelves, brand headers, vanity mirror), chilled
//         drinks case (4 glass doors), daily-goods wall, baby shelf, dispensing counter (register, acrylic screens), medicine
//         drawer wall, green cross (pulses while visible), waiting bench, BP kiosk, posters, wagons, baskets, mask tower,
//         exit sign; collision; spot 'pharmacy'; pharmacist (white coat) + cashier + 3 customers.
//   in progress: —
//   not started: —
// Everything is built in the room-local frame (rooms.js kit: +u = right as you walk in, +v = into the room, origin = door
// centre on the facade line) and transformed to world coordinates while it is written, so the room follows its shell.
// Meshes: main (atlas), glow (lit shelves, signs), hot (light fixtures), glass, shine (floor reflections), cross (animated).
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, JP_FONT } from '../../core/util.js';

const KIND = 'pharmacy';
let ROOM = null, GROUP = null, CROSS_MAT = null, DONE = false, animT = 0;
const STATS = { calls: 0, tris: 0, spots: [] };
const COLS = [], SPOTS_MINE = [], HANDLES = [];
export function stats() { return STATS; }

// ═════════════════════════════════════════ atlas ═════════════════════════════════════════
const AS = 1024;
let AC = null, AX = null, ATLAS = null;
const CL = {};
const REQ = [];
function req(name, w, h, draw) { REQ.push({ name, w, h, draw }); }
function packAtlas() {
  AC = document.createElement('canvas'); AC.width = AC.height = AS;
  AX = AC.getContext('2d');
  AX.fillStyle = '#ffffff'; AX.fillRect(0, 0, AS, AS);
  REQ.sort((a, b) => b.h - a.h || b.w - a.w);
  let ax = 0, ay = 0, rowH = 0, miss = 0;
  for (const r of REQ) {
    if (ax + r.w + 2 > AS) { ax = 0; ay += rowH + 2; rowH = 0; }
    if (ay + r.h + 2 > AS) { miss++; continue; }
    const x = ax + 1, y = ay + 1; ax += r.w + 2; rowH = Math.max(rowH, r.h);
    AX.save(); AX.beginPath(); AX.rect(x, y, r.w, r.h); AX.clip(); AX.translate(x, y);
    try { r.draw(AX, r.w, r.h); } catch (e) { /* a bad label stays blank */ }
    AX.restore();
    CL[r.name] = { u0: (x + 0.5) / AS, u1: (x + r.w - 0.5) / AS, v0: 1 - (y + r.h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  }
  if (miss) console.warn('[pharmacy] atlas full: ' + miss + ' cells dropped');
  STATS.atlas = Math.round((ay + rowH) / AS * 100) + '%';
  ATLAS = new THREE.CanvasTexture(AC);
  ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4; ATLAS.needsUpdate = true;
}
const cl = name => CL[name] || CL.white;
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
const EN = 'Helvetica, Arial, sans-serif';
function crossPath(c, x, y, s) { // plus sign centred at x, y, overall size s
  const a = s * 0.32;
  c.beginPath(); c.rect(x - a / 2, y - s / 2, a, s); c.rect(x - s / 2, y - a / 2, s, a); c.fill();
}

// palettes + invented product names
const PAL = ['#e2262e', '#1f6fd0', '#14a05a', '#f2b705', '#f06a1a', '#8a3fc0', '#e8508a', '#18a8c8', '#22283a', '#0e7a6a', '#c81e5a', '#3a9a2a'];
const LIGHT_INK = new Set(['#f2b705', '#18a8c8']);
const inkOn = col => (LIGHT_INK.has(col) ? '#1a1a1a' : '#ffffff');
const MEDS = {
  cold: [['カゼピタ', 'COLD'], ['ネツオフ', 'FEVER'], ['セキトメール', 'COUGH'], ['ハナクリア', 'NASAL'], ['ノドスッキリ', 'THROAT'], ['カゼナイト', 'NIGHT'], ['コンコンS', 'COUGH'], ['ゾクゾク', 'CHILL']],
  pain: [['イタミン', 'PAIN'], ['ズツウラク', 'HEADACHE'], ['ケロリ錠', 'RELIEF'], ['ハレナイン', 'SWELLING'], ['ヒエピタ', 'COOLING'], ['カタコリン', 'SHOULDER'], ['ペタシップ', 'PATCH'], ['ハラリラ', 'CRAMPS']],
  stomach: [['イチョウ散', 'STOMACH'], ['スッキリ胃', 'DIGEST'], ['ハラカラ', 'GAS'], ['オツウジ', 'FIBRE'], ['ゲリトメ', 'TUMMY'], ['イグスリ', 'ANTACID'], ['ムカムカ', 'NAUSEA'], ['チョウセイ', 'GUT']],
};
const EYE = ['メクール', 'アイスイ', 'メヨロシ', 'ヒトミ', 'クリア目', 'ドライ目'];
const VITA = ['ビタC', 'マルチ', '鉄分', 'カルシウム', 'ビタB', '亜鉛'];
const TONIC = ['ゲンキ', 'タフ100', 'ファイト', 'ネバル'];
const SHAMPOO = ['ツヤミ', 'サラサラ', 'モイスト', 'クール', 'ボタニカ', 'ハチミツ', 'リペア', 'ふんわり'];
const ORAL = ['ハミガキ', 'ホワイト', 'シミナイ', 'ハグキ', 'ミント', 'クリア'];
const SKIN = ['うるる', '保湿', 'ヒアル', 'UV', 'アクネ', 'ミルク'];
const SUPP = ['コラーゲン', 'プロテイン', '乳酸菌', '青汁', 'DHA', 'ビタミン'];
const HOUSE = ['洗剤', '柔軟剤', '漂白剤', 'トイレ', 'キッチン', '消臭'];
const SNACK = ['のど飴', 'グミ', 'ナッツ', 'ラムネ', 'チョコ', 'おかき'];
const BIG = [['ティッシュ', '5箱', '#f4f4f0', '#1f6fd0'], ['トイレット', '12ロール', '#f8f4ec', '#e8508a'], ['おむつ', 'Mサイズ', '#eaf4ff', '#18a8c8'],
  ['おしりふき', '3個', '#f2fbf2', '#14a05a'], ['キッチンペーパー', '4ロール', '#fffaf0', '#f06a1a'], ['マスク', '50枚', '#f4f8ff', '#1f6fd0']];
const BABY = [['ミルク', '#f6f2e6', '#f2b705'], ['ベビーフード', '#fff4e8', '#f06a1a'], ['ベビーソープ', '#eef8ff', '#18a8c8'], ['ほにゅう瓶', '#f6f0ff', '#8a3fc0']];
const DRINK = [['緑茶', '#3a9a2a', '#cde8a8'], ['ほうじ茶', '#8a5a2a', '#d8b080'], ['麦茶', '#b07a2a', '#e8c890'], ['天然水', '#1f6fd0', '#e8f4ff'],
  ['スポーツ', '#18a8c8', '#e8f8ff'], ['炭酸水', '#0e7a6a', '#eafff8'], ['ブラック', '#22283a', '#4a3020'], ['カフェオレ', '#8a5a2a', '#d8b890'],
  ['ミルク', '#1f6fd0', '#f8f8f4'], ['オレンジ', '#f06a1a', '#ffb040'], ['りんご', '#e2262e', '#f8e090'], ['エナジー', '#8a3fc0', '#f2e040']];
const BRANDS = [['HANAMI', '#f4d0dc', '#b02a5a'], ['SORA', '#dcecfa', '#1f5fb0'], ['KIREI LAB', '#202024', '#f4f4f0'], ['mochi', '#fff0e0', '#e0703a'], ['AOI', '#d8f2ee', '#0e7a6a']];
const POP = [['本日の', 'おすすめ', 'TODAY', '#e2262e'], ['ポイント', '5倍', '5× POINTS', '#f2b705'], ['新発売', 'NEW', 'NEW IN', '#1f6fd0'],
  ['花粉', '対策', 'POLLEN CARE', '#14a05a'], ['乾燥肌に', 'うるおい', 'DRY SKIN', '#e8508a'], ['まとめ買い', 'お得', 'BUY 2 SAVE', '#f06a1a']];
const BURST = [['¥198', '#f2e030', '#e2262e'], ['¥98', '#e2262e', '#ffffff'], ['20%', '#f2e030', '#1a1a1a'], ['特価', '#e2262e', '#ffef40'], ['¥398', '#ffffff', '#e2262e'], ['半額', '#f2b705', '#e2262e']];
const TOPPER = [['冬のかぜ対策', 'WINTER COLD CARE', '#1f6fd0'], ['目のつかれに', 'FOR TIRED EYES', '#18a8c8'], ['うるおい肌フェア', 'MOISTURE FAIR', '#e8508a'], ['毎日の健康に', 'DAILY HEALTH', '#14a05a']];
const AISLES = [['化粧品・スキンケア', 'Cosmetics & Skin care'], ['ヘアケア・オーラル', 'Hair & Oral care'], ['医薬品', 'Medicines'], ['サプリ・健康食品', 'Supplements'], ['日用品・飲料', 'Daily goods & Drinks']];

function paintAtlas() {
  req('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  req('floor', 64, 64, (c, w, h) => {
    const R = rng(11); c.fillStyle = '#d8d6d0'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f6f5f1'; c.fillRect(1, 1, w - 2, h - 2);
    for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(120,120,110,${0.12 * R()})`; c.fillRect(R() * w, R() * h, 1 + R() * 2, 1); }
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.04)');
    c.fillStyle = g; c.fillRect(1, 1, w - 2, h - 2);
  });
  req('shine', 64, 64, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    const g = c.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(0.45, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  req('grille', 32, 32, (c, w, h) => { c.fillStyle = '#e8e8e4'; c.fillRect(0, 0, w, h); c.fillStyle = '#9a9c9e'; for (let i = 3; i < w - 2; i += 4) c.fillRect(i, 3, 2, h - 6); });
  req('rail', 256, 16, (c, w, h) => {
    const R = rng(5); c.fillStyle = '#e4e6e8'; c.fillRect(0, 0, w, h); c.fillStyle = '#c4c6c8'; c.fillRect(0, 0, w, 1); c.fillRect(0, h - 1, w, 1);
    for (let x = 6; x < w - 30; x += 34 + (R() * 22 | 0)) {
      const y = R() < 0.25; c.fillStyle = y ? '#ffe23a' : '#ffffff'; c.fillRect(x, 2, 28, h - 4);
      T(c, '¥' + (98 + (R() * 9 | 0) * 100), x + 14, h / 2, 9, y ? '#d8202a' : '#222', { f: EN });
    }
  });
  req('drawer', 192, 112, (c, w, h) => {
    const cw = w / 6, ch = h / 4; c.fillStyle = '#b8b2a4'; c.fillRect(0, 0, w, h);
    const R = rng(21);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
      const x = i * cw, y = j * ch; c.fillStyle = '#efe9dc'; c.fillRect(x + 1, y + 1, cw - 2, ch - 2);
      c.fillStyle = '#ffffff'; c.fillRect(x + 5, y + 4, cw - 10, 8);
      c.fillStyle = '#556'; c.fillRect(x + 7, y + 7, (cw - 14) * (0.4 + R() * 0.6), 2);
      c.fillStyle = '#7a7468'; c.fillRect(x + cw / 2 - 6, y + ch - 9, 12, 3);
    }
  });
  req('cross', 128, 128, (c, w, h) => {
    c.fillStyle = '#063a1e'; c.fillRect(0, 0, w, h);
    for (let y = 2; y < h; y += 6) for (let x = 2; x < w; x += 6) {
      const d = Math.max(Math.abs(x - w / 2), Math.abs(y - h / 2)) / (w / 2);
      c.fillStyle = d > 0.86 ? '#d8ffe8' : d < 0.3 ? '#9dffc8' : '#2ee07a'; c.beginPath(); c.arc(x + 1, y + 1, 2.2, 0, 7); c.fill();
    }
  });
  req('mirror', 64, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#dfe9f0'); g.addColorStop(0.5, '#a9bccb'); g.addColorStop(1, '#cbd8e2');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.45)'; c.beginPath(); c.moveTo(w * 0.15, 0); c.lineTo(w * 0.45, 0); c.lineTo(0, h * 0.5); c.lineTo(0, h * 0.25); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.25)'; c.beginPath(); c.moveTo(w, h * 0.45); c.lineTo(w, h * 0.6); c.lineTo(w * 0.3, h); c.lineTo(w * 0.1, h); c.fill();
  });
  req('basket', 64, 40, (c, w, h) => {
    c.fillStyle = '#c81e2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#8a1018';
    for (let x = 4; x < w; x += 6) c.fillRect(x, 6, 3, h - 10);
    c.fillStyle = '#e8343e'; c.fillRect(0, 0, w, 4); c.fillRect(0, 9, w, 2); c.fillRect(0, 20, w, 2); c.fillRect(0, 31, w, 2);
    T(c, 'みどり', w / 2, 15, 8, '#ffffff');
  });
  req('exit', 128, 44, (c, w, h) => {
    c.fillStyle = '#12a050'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.fillRect(3, 3, w - 6, h - 6); c.fillStyle = '#12a050'; c.fillRect(5, 5, w - 10, h - 10);
    T(c, '出口', 40, h / 2, 18, '#ffffff'); T(c, 'EXIT', 92, h / 2, 16, '#ffffff', { f: EN });
  });
  req('bp', 96, 64, (c, w, h) => {
    c.fillStyle = '#1c2a3a'; c.fillRect(0, 0, w, h); T(c, '血圧計', w / 2, 14, 13, '#ffffff'); T(c, 'BLOOD PRESSURE', w / 2, 28, 8, '#9ad0ff', { f: EN });
    c.fillStyle = '#0a1420'; c.fillRect(10, 36, w - 20, 22); T(c, '120 / 78', w / 2, 47, 13, '#5effa0', { f: 'monospace' });
  });
  req('reg', 64, 48, (c, w, h) => {
    c.fillStyle = '#0c1a28'; c.fillRect(0, 0, w, h); c.fillStyle = '#16324e'; c.fillRect(3, 3, w - 6, 14);
    T(c, '合計', 14, 10, 8, '#fff'); T(c, '¥1,280', 44, 10, 9, '#ffe23a', { f: EN });
    c.fillStyle = '#2a8a5a'; c.fillRect(4, 22, 26, 10); c.fillStyle = '#d8402a'; c.fillRect(34, 22, 26, 10); c.fillStyle = '#3a6ab0'; c.fillRect(4, 35, 56, 9);
  });
  req('bag', 48, 56, (c, w, h) => { c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#14a05a'; crossPath(c, w / 2, h * 0.42, 22); T(c, 'みどり薬局', w / 2, h * 0.82, 7, '#14804a'); });
  // product labels
  for (const cat of Object.keys(MEDS)) MEDS[cat].forEach((m, i) => req(`med-${cat}-${i}`, 40, 56, (c, w, h) => {
    const R = rng(cat.length * 100 + i * 7 + 3), col = PAL[(i * 5 + cat.length * 3) % PAL.length], c2 = PAL[(i * 3 + 4) % PAL.length], style = i % 3;
    c.fillStyle = '#fbfbf7'; c.fillRect(0, 0, w, h);
    if (style === 0) { c.fillStyle = col; c.fillRect(0, 0, w, h * 0.46); c.fillStyle = c2; c.fillRect(0, h * 0.46, w, 3); T(c, m[0], w / 2, h * 0.24, 9, inkOn(col), { max: w - 3 }); T(c, m[1], w / 2, h * 0.6, 7, col, { f: EN, max: w - 4 }); }
    else if (style === 1) { c.fillStyle = col; c.beginPath(); c.moveTo(0, h * 0.62); c.lineTo(w, h * 0.38); c.lineTo(w, h); c.lineTo(0, h); c.fill(); T(c, m[0], w / 2, h * 0.2, 9, col, { max: w - 3 }); T(c, m[1], w / 2, h * 0.36, 6, '#555', { f: EN, max: w - 4 }); }
    else { c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.beginPath(); c.arc(w / 2, h * 0.42, w * 0.34, 0, 7); c.fill(); T(c, m[0], w / 2, h * 0.42, 8, col, { max: w * 0.66 }); T(c, m[1], w / 2, h * 0.12, 6, inkOn(col), { f: EN, max: w - 4 }); }
    c.fillStyle = style === 1 ? '#ffffff' : '#333'; T(c, R() < 0.5 ? '12錠' : (R() < 0.5 ? '24錠' : '30包'), w / 2, h * 0.86, 7, style === 1 ? '#fff' : '#333');
    c.fillStyle = '#e2262e'; if (R() < 0.4) { c.fillRect(2, h - 12, 9, 9); T(c, '指', 6.5, h - 7.5, 7, '#fff'); }
  }));
  EYE.forEach((n, i) => req('eye-' + i, 32, 56, (c, w, h) => {
    const col = ['#18a8c8', '#1f6fd0', '#0e7a6a', '#8a3fc0', '#e2262e', '#22283a'][i];
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, col); g.addColorStop(1, '#ffffff'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(w / 2, h * 0.62, 10, 6, 0, 0, 7); c.fill(); c.fillStyle = col; c.beginPath(); c.arc(w / 2, h * 0.62, 4, 0, 7); c.fill();
    T(c, n, w / 2, h * 0.22, 7, '#fff', { max: w - 2 }); T(c, 'EYE', w / 2, h * 0.88, 6, col, { f: EN });
  }));
  VITA.forEach((n, i) => req('vita-' + i, 64, 40, (c, w, h) => {
    const col = ['#f06a1a', '#14a05a', '#c81e5a', '#1f6fd0', '#e2262e', '#22283a'][i];
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = col; c.fillRect(0, 0, w, 8); c.fillRect(0, h - 6, w, 6);
    T(c, n, w / 2, h * 0.5, 11, col, { max: w * 0.45 }); T(c, '60日分', w / 2, h * 0.78, 6, '#444');
  }));
  TONIC.forEach((n, i) => req('tonic-' + i, 48, 32, (c, w, h) => {
    c.fillStyle = '#5a2a10'; c.fillRect(0, 0, w, h); c.fillStyle = ['#f2b705', '#e2262e', '#1f6fd0', '#14a05a'][i]; c.fillRect(0, 6, w, h - 12);
    T(c, n, w / 2, h / 2, 8, '#fff', { max: w * 0.4 });
  }));
  SHAMPOO.forEach((n, i) => req('sham-' + i, 80, 56, (c, w, h) => {
    const col = ['#f4d0dc', '#dcecfa', '#d8f2ee', '#c8e0ff', '#e8f0d0', '#ffe8b0', '#2a2a30', '#fff0f4'][i], ink = i === 6 ? '#f2d080' : ['#b02a5a', '#1f5fb0', '#0e7a6a', '#1f6fd0', '#3a7a2a', '#a8600a', '', '#c8507a'][i];
    c.fillStyle = col; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.75)'; rr(c, w * 0.2, h * 0.2, w * 0.6, h * 0.62, 6); c.fill();
    T(c, n, w / 2, h * 0.42, 8, ink, { max: w * 0.56 }); T(c, i % 2 ? 'SHAMPOO' : 'CONDITIONER', w / 2, h * 0.62, 5, ink, { f: EN, max: w * 0.56 });
  }));
  ORAL.forEach((n, i) => req('oral-' + i, 96, 28, (c, w, h) => {
    const col = ['#1f6fd0', '#ffffff', '#14a05a', '#c81e5a', '#18a8c8', '#e2262e'][i], ink = col === '#ffffff' ? '#1f6fd0' : '#fff';
    c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = col === '#ffffff' ? '#e2262e' : '#ffffff'; c.fillRect(0, h - 6, w, 3);
    T(c, n, w * 0.4, h * 0.42, 12, ink, { max: w * 0.6 }); c.fillStyle = 'rgba(255,255,255,0.8)'; c.beginPath(); c.arc(w * 0.84, h * 0.45, 7, 0, 7); c.fill();
  }));
  SKIN.forEach((n, i) => req('skin-' + i, 64, 40, (c, w, h) => {
    const col = ['#f8e0e8', '#e0f0fa', '#f0ecff', '#fff4c8', '#e0f8e8', '#fffaf2'][i], ink = ['#c8507a', '#1f6fd0', '#7a3fc0', '#c87a0a', '#14a05a', '#8a6a4a'][i];
    c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = ink; c.fillRect(0, h * 0.7, w, 2);
    T(c, n, w / 2, h * 0.4, 11, ink, { max: w * 0.4 }); T(c, 'SKIN', w / 2, h * 0.84, 6, ink, { f: EN });
  }));
  SUPP.forEach((n, i) => req('supp-' + i, 48, 64, (c, w, h) => {
    const col = ['#e8508a', '#22283a', '#f2b705', '#3a9a2a', '#1f6fd0', '#f06a1a'][i];
    c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(4, h * 0.3, w - 8, h * 0.32);
    T(c, n, w / 2, h * 0.46, 9, col, { max: w - 10 }); T(c, '30日分', w / 2, h * 0.8, 7, inkOn(col)); T(c, 'SUPPLEMENT', w / 2, h * 0.14, 5, inkOn(col), { f: EN, max: w - 4 });
  }));
  HOUSE.forEach((n, i) => req('house-' + i, 80, 56, (c, w, h) => {
    const col = ['#1f6fd0', '#e8508a', '#f4f4f0', '#18a8c8', '#f2b705', '#14a05a'][i], ink = col === '#f4f4f0' ? '#1f6fd0' : inkOn(col);
    c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,0.85)'; c.beginPath(); c.arc(w / 2, h * 0.5, w * 0.3, 0, 7); c.fill();
    T(c, n, w / 2, h * 0.5, 9, col === '#f4f4f0' ? '#1f6fd0' : col, { max: w * 0.55 }); T(c, '詰替', w / 2, h * 0.85, 7, ink);
  }));
  SNACK.forEach((n, i) => req('snack-' + i, 48, 56, (c, w, h) => {
    const col = ['#e2262e', '#8a3fc0', '#a86a2a', '#18a8c8', '#5a2a18', '#f06a1a'][i];
    c.fillStyle = col; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, 0, w, 5); c.fillRect(0, h - 5, w, 5);
    c.fillStyle = '#fff6d8'; c.beginPath(); c.ellipse(w / 2, h * 0.64, w * 0.32, h * 0.16, 0, 0, 7); c.fill();
    T(c, n, w / 2, h * 0.3, 10, '#fff', { max: w - 6 });
  }));
  BIG.forEach((b, i) => req('big-' + i, 80, 64, (c, w, h) => {
    c.fillStyle = b[2]; c.fillRect(0, 0, w, h); c.fillStyle = b[3]; c.fillRect(0, 0, w, h * 0.24); c.fillRect(0, h - 6, w, 6);
    T(c, b[0], w / 2, h * 0.12, 10, '#ffffff', { max: w - 6 }); T(c, b[1], w / 2, h * 0.52, 15, b[3], { max: w - 8 });
    c.fillStyle = b[3]; c.globalAlpha = 0.25; c.beginPath(); c.arc(w * 0.8, h * 0.78, 9, 0, 7); c.fill(); c.globalAlpha = 1;
  }));
  BABY.forEach((b, i) => req('baby-' + i, 56, 56, (c, w, h) => {
    c.fillStyle = b[1]; c.fillRect(0, 0, w, h); c.fillStyle = b[2]; c.fillRect(0, h * 0.7, w, h * 0.3);
    c.fillStyle = '#ffd8b0'; c.beginPath(); c.arc(w / 2, h * 0.38, 10, 0, 7); c.fill(); c.fillStyle = '#333'; c.fillRect(w / 2 - 5, h * 0.36, 2, 2); c.fillRect(w / 2 + 3, h * 0.36, 2, 2);
    T(c, b[0], w / 2, h * 0.84, 8, '#fff', { max: w - 4 });
  }));
  DRINK.forEach((d, i) => req('drink-' + i, 64, 52, (c, w, h) => {
    c.fillStyle = d[2]; c.fillRect(0, 0, w, h);                        // liquid above + below the label
    c.fillStyle = '#ffffff'; c.fillRect(0, h * 0.3, w, h * 0.42); c.fillStyle = d[1]; c.fillRect(0, h * 0.3, w, 4); c.fillRect(0, h * 0.72 - 4, w, 4);
    T(c, d[0], w / 2, h * 0.51, 9, d[1], { max: w * 0.5 });
  }));
  BRANDS.forEach((b, i) => {
    req('cos-' + i, 32, 64, (c, w, h) => {
      c.fillStyle = b[1]; c.fillRect(0, 0, w, h); c.fillStyle = b[2]; c.fillRect(0, h * 0.78, w, 2);
      c.save(); c.translate(w / 2, h * 0.45); c.rotate(-Math.PI / 2); T(c, b[0], 0, 0, 8, b[2], { f: EN, max: h * 0.8 }); c.restore();
    });
    req('brand-' + i, 160, 46, (c, w, h) => { c.fillStyle = b[1]; c.fillRect(0, 0, w, h); T(c, b[0], w / 2, h / 2, 20, b[2], { f: 'Georgia, serif', w: '600', max: w - 10 }); });
  });
  // signs
  AISLES.forEach((a, i) => req('aisle-' + i, 288, 56, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#14a05a'; c.fillRect(0, 0, 52, h); c.fillRect(0, h - 4, w, 4);
    T(c, String(i + 1), 26, h / 2, 32, '#ffffff', { f: EN });
    T(c, a[0], 170, h * 0.38, 20, '#1a1a1a', { max: w - 70 }); T(c, a[1], 170, h * 0.76, 11, '#14804a', { f: EN, max: w - 70 });
  }));
  const header = (name, w, h, jp, en, bg, fg, en2) => req(name, w, h, (c) => {
    c.fillStyle = bg; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(0, 0, w, h * 0.12);
    T(c, jp, w * 0.36, h / 2, h * 0.48, fg, { max: w * 0.58 }); T(c, en, w * 0.8, h / 2, h * 0.24, en2 || fg, { f: EN, max: w * 0.34 });
  });
  header('beauty', 448, 64, 'ビューティー・コスメ', 'BEAUTY', '#ffffff', '#c8306a');
  header('cold', 448, 64, 'つめたいドリンク', 'COLD DRINKS', '#1f6fd0', '#ffffff', '#bfe4ff');
  header('daily', 320, 56, '日用品', 'DAILY GOODS', '#ffffff', '#1f6fd0');
  header('baby', 320, 56, 'ベビー・介護', 'BABY & CARE', '#fff4f8', '#e8508a');
  header('fasL', 384, 72, 'お会計', 'CHECKOUT', '#14a05a', '#ffffff', '#d8ffe8');
  header('fasR', 384, 72, '処方せん受付', 'PRESCRIPTIONS', '#14a05a', '#ffffff', '#d8ffe8');
  req('cfront', 448, 56, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#14a05a'; c.fillRect(0, h - 10, w, 10); c.fillStyle = '#14a05a'; crossPath(c, 24, h * 0.42, 26);
    T(c, '調剤薬局', 120, h * 0.42, 24, '#14804a'); T(c, 'PHARMACY · おくすりの相談はこちら', 320, h * 0.42, 12, '#333', { f: JP_FONT, max: 220 });
  });
  req('fair', 384, 80, (c, w, h) => {
    c.fillStyle = '#e2262e'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffe23a'; c.fillRect(0, 6, w, 4); c.fillRect(0, h - 10, w, 4);
    T(c, '健康応援フェア', w / 2, h * 0.42, 32, '#ffffff'); T(c, 'HEALTH FAIR · ポイント2倍', w / 2, h * 0.75, 12, '#ffe23a', { max: w - 20 });
  });
  POP.forEach((p, i) => req('pop-' + i, 96, 128, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = p[3]; c.fillRect(0, 0, w, h * 0.62); c.fillStyle = '#ffffff'; c.fillRect(4, 4, w - 8, 2);
    T(c, p[0], w / 2, h * 0.2, 17, inkOn(p[3]), { max: w - 8 }); T(c, p[1], w / 2, h * 0.44, 26, inkOn(p[3]), { max: w - 8 });
    T(c, p[2], w / 2, h * 0.76, 11, p[3] === '#f2b705' ? '#b07a00' : p[3], { f: EN, max: w - 8 }); T(c, 'みどり薬局', w / 2, h * 0.9, 8, '#888');
  }));
  BURST.forEach((b, i) => req('burst-' + i, 80, 80, (c, w, h) => {
    c.fillStyle = b[1]; c.fillRect(0, 0, w, h); T(c, b[0], w / 2, h * 0.47, b[0].length > 3 ? 20 : 24, b[2], { f: b[0][0] === '¥' || b[0][0] === '2' ? EN : JP_FONT, max: w * 0.7 });
    if (b[0] === '20%') T(c, 'OFF', w / 2, h * 0.72, 12, b[2], { f: EN });
  }));
  TOPPER.forEach((t, i) => req('top-' + i, 256, 80, (c, w, h) => {
    c.fillStyle = t[2]; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.fillRect(6, 6, w - 12, h - 12); c.fillStyle = t[2]; c.fillRect(6, h - 22, w - 12, 16);
    T(c, t[0], w / 2, h * 0.38, 26, t[2], { max: w - 24 }); T(c, t[1], w / 2, h - 14, 11, '#ffffff', { f: EN });
  }));
  const poster = (name, draw) => req(name, 112, 160, draw);
  poster('post-0', (c, w, h) => {
    c.fillStyle = '#eaf6ff'; c.fillRect(0, 0, w, h); c.fillStyle = '#1f6fd0'; c.fillRect(0, 0, w, 34);
    T(c, 'かぜ予防', w / 2, 13, 15, '#fff'); T(c, '3つのポイント', w / 2, 27, 9, '#d8ecff');
    [['手洗い', 'Wash hands'], ['うがい', 'Gargle'], ['睡眠', 'Sleep well']].forEach((p, k) => {
      const y = 50 + k * 36; c.fillStyle = ['#18a8c8', '#14a05a', '#8a3fc0'][k]; c.beginPath(); c.arc(20, y + 6, 12, 0, 7); c.fill();
      T(c, String(k + 1), 20, y + 6, 12, '#fff', { f: EN }); T(c, p[0], 66, y + 1, 12, '#1a1a1a'); T(c, p[1], 66, y + 15, 7, '#555', { f: EN });
    });
    T(c, 'みどり薬局', w / 2, h - 8, 7, '#1f6fd0');
  });
  poster('post-1', (c, w, h) => {
    c.fillStyle = '#fff8e8'; c.fillRect(0, 0, w, h); c.fillStyle = '#f06a1a'; c.fillRect(0, h - 40, w, 40);
    c.fillStyle = '#14a05a'; rr(c, 30, 26, 52, 66, 4); c.fill(); c.fillStyle = '#fff'; c.fillRect(36, 34, 40, 8); crossPath(c, 56, 66, 20);
    T(c, 'お薬手帳', w / 2, 108, 15, '#1a1a1a'); T(c, 'Bring your medicine notebook', w / 2, 124, 6, '#555', { f: EN });
    T(c, 'ご持参ください', w / 2, h - 20, 11, '#fff');
  });
  poster('post-2', (c, w, h) => {
    c.fillStyle = '#f2fff4'; c.fillRect(0, 0, w, h); c.fillStyle = '#14a05a'; c.fillRect(0, 0, w, 6); c.fillRect(0, h - 6, w, 6);
    T(c, '予防接種', w / 2, 24, 15, '#14804a'); T(c, 'FLU SHOTS', w / 2, 40, 9, '#333', { f: EN });
    c.fillStyle = '#ffffff'; rr(c, 14, 52, w - 28, 62, 6); c.fill(); c.strokeStyle = '#14a05a'; c.lineWidth = 2; c.stroke();
    T(c, '受付中', w / 2, 72, 16, '#e2262e'); T(c, '10月〜1月', w / 2, 96, 11, '#333');
    T(c, '薬剤師にご相談ください', w / 2, 134, 8, '#333', { max: w - 10 }); T(c, 'Ask our pharmacist', w / 2, 148, 7, '#14804a', { f: EN });
  });
  packAtlas();
}

// ═════════════════════════════════════════ geometry builder (room-local → world) ═════════════════════════════════════════
let F = null; // frame
const mk = () => ({ p: [], n: [], t: [], c: [] });
let BM = null, BG = null, BH = null, BGL = null, BS = null, BX = null; // main, glow, hot, glass, shine, cross
let HI = true;
function wp(u, y, v) { return [F.ox + F.rx * u + F.fx * v, F.y + y, F.oz + F.rz * u + F.fz * v]; }
function wd(du, dy, dv) { return [F.rx * du + F.fx * dv, dy, F.rz * du + F.fz * dv]; }
const _cc = new THREE.Color(), CC = new Map();
function rgb(hex, k = 1) {
  const key = hex + '|' + k; let a = CC.get(key);
  if (!a) { _cc.setHex(hex); a = [Math.min(1, _cc.r * k), Math.min(1, _cc.g * k), Math.min(1, _cc.b * k)]; CC.set(key, a); }
  return a;
}
function pv(B, P, N, u, v, C) { B.p.push(P[0], P[1], P[2]); B.n.push(N[0], N[1], N[2]); B.t.push(u, v); B.c.push(C[0], C[1], C[2]); }
/** World quad P0..P3 (BL, BR, TR, TL) with per-vertex normals and uvs; winding fixed so the front faces the normals. */
function quadW(B, P0, P1, P2, P3, N0, N1, N2, N3, T0, T1, T2, T3, C) {
  const ex = P1[0] - P0[0], ey = P1[1] - P0[1], ez = P1[2] - P0[2], fx = P2[0] - P0[0], fy = P2[1] - P0[1], fz = P2[2] - P0[2];
  const gx = P3[0] - P0[0], gy = P3[1] - P0[1], gz = P3[2] - P0[2];
  let cx = ey * fz - ez * fy, cy = ez * fx - ex * fz, cz = ex * fy - ey * fx;
  if (cx * cx + cy * cy + cz * cz < 1e-14) { cx = fy * gz - fz * gy; cy = fz * gx - fx * gz; cz = fx * gy - fy * gx; }
  const s = cx * (N0[0] + N2[0] + N1[0]) + cy * (N0[1] + N2[1] + N1[1]) + cz * (N0[2] + N2[2] + N1[2]);
  if (s >= 0) {
    pv(B, P0, N0, T0[0], T0[1], C); pv(B, P1, N1, T1[0], T1[1], C); pv(B, P2, N2, T2[0], T2[1], C);
    pv(B, P0, N0, T0[0], T0[1], C); pv(B, P2, N2, T2[0], T2[1], C); pv(B, P3, N3, T3[0], T3[1], C);
  } else {
    pv(B, P0, N0, T0[0], T0[1], C); pv(B, P2, N2, T2[0], T2[1], C); pv(B, P1, N1, T1[0], T1[1], C);
    pv(B, P0, N0, T0[0], T0[1], C); pv(B, P3, N3, T3[0], T3[1], C); pv(B, P2, N2, T2[0], T2[1], C);
  }
}
function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
/** A rectangle centred at local (cu, cy, cv) with outward normal n and texture-up `up` (local directions); w along the
 *  viewer's right, h along up. Texture reads the right way round for someone looking at the face. sub = [a0, a1, b0, b1]. */
function face(B, cu, cy, cv, n, up, w, h, cell, col, sub) {
  const C = wp(cu, cy, cv), N = wd(n[0], n[1], n[2]), U = wd(up[0], up[1], up[2]);
  const r = cross3(N, U); const R = [-r[0], -r[1], -r[2]];
  const hw = w / 2, hh = h / 2;
  const P = (a, b) => [C[0] + R[0] * a + U[0] * b, C[1] + R[1] * a + U[1] * b, C[2] + R[2] * a + U[2] * b];
  const c = cell || CL.white; let u0 = c.u0, u1 = c.u1, v0 = c.v0, v1 = c.v1;
  if (sub) { const du = u1 - u0, dv = v1 - v0; u0 = c.u0 + du * sub[0]; u1 = c.u0 + du * sub[1]; v0 = c.v0 + dv * sub[2]; v1 = c.v0 + dv * sub[3]; }
  quadW(B, P(-hw, -hh), P(hw, -hh), P(hw, hh), P(-hw, hh), N, N, N, N, [u0, v0], [u1, v0], [u1, v1], [u0, v1], col);
}
const EDGE = c => ({ u0: c.u0, u1: c.u0 + 0.6 / AS, v0: c.v0, v1: c.v1 });
const TOPE = c => ({ u0: c.u0, u1: c.u1, v0: c.v1 - 0.6 / AS, v1: c.v1 });
/** Axis-aligned local box. o: {px, nx, py, ny, pz, nz} = cell | false (skip); unset = plain. ny is skipped unless given.
 *  o.lab = the face that carries a label (sides then take the label's edge colour). */
function box(B, u0, u1, y0, y1, v0, v1, hex, o = {}) {
  const um = (u0 + u1) / 2, ym = (y0 + y1) / 2, vm = (v0 + v1) / 2, du = u1 - u0, dy = y1 - y0, dv = v1 - v0;
  const lab = o.lab ? o[o.lab] : null;
  const side = lab ? EDGE(lab) : null, top = lab ? TOPE(lab) : null;
  const k = o.k || 1;
  const pick = (key, dflt) => (o[key] === false ? false : o[key] || dflt);
  let c;
  if ((c = pick('px', side)) !== false) face(B, u1, ym, vm, [1, 0, 0], [0, 1, 0], dv, dy, c, rgb(hex, (o.lab === 'px' ? 1 : 0.86) * k));
  if ((c = pick('nx', side)) !== false) face(B, u0, ym, vm, [-1, 0, 0], [0, 1, 0], dv, dy, c, rgb(hex, (o.lab === 'nx' ? 1 : 0.86) * k));
  if ((c = pick('pz', side)) !== false) face(B, um, ym, v1, [0, 0, 1], [0, 1, 0], du, dy, c, rgb(hex, (o.lab === 'pz' ? 1 : 0.92) * k));
  if ((c = pick('nz', side)) !== false) face(B, um, ym, v0, [0, 0, -1], [0, 1, 0], du, dy, c, rgb(hex, (o.lab === 'nz' ? 1 : 0.92) * k));
  if ((c = pick('py', top)) !== false) face(B, um, y1, vm, [0, 1, 0], [0, 0, 1], du, dv, c, rgb(hex, 1.0 * k));
  if (o.ny) face(B, um, y0, vm, [0, -1, 0], [0, 0, 1], du, dv, o.ny === true ? null : o.ny, rgb(hex, 0.7 * k));
}
/** Vertical (frustum) cylinder at local (u, v) from y0 to y1, radii r0 (bottom) r1 (top); the label (cell) wraps with its
 *  centre facing local direction (fu, fv). cap: top disc colour (hex) or null. */
function cyl(B, u, v, y0, y1, r0, r1, seg, cell, hex, fu, fv, cap) {
  const C0 = wp(u, y0, v), C1 = wp(u, y1, v), Fw = wd(fu, 0, fv), Rw = [Fw[2], 0, -Fw[0]];
  const c = cell || CL.white, col = rgb(hex), slope = (r0 - r1) / Math.max(0.01, y1 - y0);
  const ring = [];
  for (let i = 0; i <= seg; i++) {
    const th = -Math.PI + (i / seg) * Math.PI * 2, cs = Math.cos(th), sn = Math.sin(th);
    const d = [Fw[0] * cs + Rw[0] * sn, 0, Fw[2] * cs + Rw[2] * sn];
    const nl = Math.hypot(1, slope); ring.push({ d, n: [d[0] / nl, slope / nl, d[2] / nl], uu: c.u0 + (c.u1 - c.u0) * (i / seg) });
  }
  for (let i = 0; i < seg; i++) {
    const a = ring[i], b = ring[i + 1];
    const A0 = [C0[0] + a.d[0] * r0, C0[1], C0[2] + a.d[2] * r0], B0 = [C0[0] + b.d[0] * r0, C0[1], C0[2] + b.d[2] * r0];
    const B1 = [C1[0] + b.d[0] * r1, C1[1], C1[2] + b.d[2] * r1], A1 = [C1[0] + a.d[0] * r1, C1[1], C1[2] + a.d[2] * r1];
    quadW(B, A0, B0, B1, A1, a.n, b.n, b.n, a.n, [a.uu, c.v0], [b.uu, c.v0], [b.uu, c.v1], [a.uu, c.v1], col);
  }
  if (cap != null && r1 > 0.001) {
    const cc = rgb(cap), up = [0, 1, 0], wu = (CL.white.u0 + CL.white.u1) / 2, wv = (CL.white.v0 + CL.white.v1) / 2, W = [wu, wv];
    for (let i = 1; i < seg - 1; i += 2) {
      const a = ring[0], b = ring[i], d2 = ring[i + 1], e = ring[Math.min(seg, i + 2)];
      const P = q => [C1[0] + q.d[0] * r1, C1[1], C1[2] + q.d[2] * r1];
      quadW(B, P(a), P(b), P(d2), P(e), up, up, up, up, W, W, W, W, cc);
    }
  }
}
/** Horizontal prism (duct) between local points a and b, radius r. */
function prism(B, a, b, r, seg, hex) {
  const A = wp(a[0], a[1], a[2]), Bp = wp(b[0], b[1], b[2]);
  const ax = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]], L = Math.hypot(ax[0], ax[1], ax[2]); ax[0] /= L; ax[1] /= L; ax[2] /= L;
  const p1 = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let q = cross3(ax, p1); const ql = Math.hypot(q[0], q[1], q[2]); q = [q[0] / ql, q[1] / ql, q[2] / ql];
  const p = cross3(q, ax), col = rgb(hex), W = [(CL.white.u0 + CL.white.u1) / 2, (CL.white.v0 + CL.white.v1) / 2];
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg * Math.PI * 2, t1 = (i + 1) / seg * Math.PI * 2;
    const d0 = [p[0] * Math.cos(t0) + q[0] * Math.sin(t0), p[1] * Math.cos(t0) + q[1] * Math.sin(t0), p[2] * Math.cos(t0) + q[2] * Math.sin(t0)];
    const d1 = [p[0] * Math.cos(t1) + q[0] * Math.sin(t1), p[1] * Math.cos(t1) + q[1] * Math.sin(t1), p[2] * Math.cos(t1) + q[2] * Math.sin(t1)];
    const k = 0.8 + 0.25 * Math.max(0, (d0[1] + d1[1]) / 2);
    quadW(B, [A[0] + d0[0] * r, A[1] + d0[1] * r, A[2] + d0[2] * r], [Bp[0] + d0[0] * r, Bp[1] + d0[1] * r, Bp[2] + d0[2] * r],
      [Bp[0] + d1[0] * r, Bp[1] + d1[1] * r, Bp[2] + d1[2] * r], [A[0] + d1[0] * r, A[1] + d1[1] * r, A[2] + d1[2] * r], d0, d0, d1, d1, W, W, W, W,
      [col[0] * k, col[1] * k, col[2] * k]);
  }
}
/** Star burst (price card) in a vertical plane, centre local (u, y, v), normal n; double-sided when two = true. */
function star(B, u, y, v, n, R1, R2, pts, cell, two = true) {
  const c = cell || CL.white, cu = (c.u0 + c.u1) / 2, cv = (c.v0 + c.v1) / 2, hu = (c.u1 - c.u0) / 2, hv = (c.v1 - c.v0) / 2, col = rgb(0xffffff);
  for (const sgn of two ? [1, -1] : [1]) {
    const nn = [n[0] * sgn, n[1] * sgn, n[2] * sgn];
    const C = wp(u, y, v), N = wd(nn[0], nn[1], nn[2]), U = [0, 1, 0], r = cross3(N, U), Rv = [-r[0], -r[1], -r[2]];
    const P = (a, b) => [C[0] + Rv[0] * a + U[0] * b + N[0] * 0.002, C[1] + b, C[2] + Rv[2] * a + U[2] * b + N[2] * 0.002];
    const K = pts * 2;
    for (let i = 0; i < K; i += 2) {
      const ang = k => (k / K) * Math.PI * 2 + Math.PI / 2, rad = k => (k % 2 === 0 ? R1 : R2);
      const pt = k => [Math.cos(ang(k)) * rad(k), Math.sin(ang(k)) * rad(k)];
      const a = pt(i), b = pt(i + 1), d = pt(i + 2);
      const T = q => [cu + (q[0] / R1) * hu, cv + (q[1] / R1) * hv];
      quadW(B, P(0, 0), P(a[0], a[1]), P(b[0], b[1]), P(d[0], d[1]), N, N, N, N, [cu, cv], T(a), T(b), T(d), col);
    }
  }
}

// ═════════════════════════════════════════ products ═════════════════════════════════════════
// item(R) → {t: 'box' | 'cyl' | 'pump' | 'jar', w, h, d, cell, hex, n: facings}
const CAT = {
  cold: R => ({ t: 'box', w: 0.1, h: 0.13 + R() * 0.03, cell: 'med-cold-' + (R() * 8 | 0), n: 2 + (R() * 3 | 0) }),
  pain: R => ({ t: 'box', w: 0.09 + R() * 0.03, h: 0.11 + R() * 0.04, cell: 'med-pain-' + (R() * 8 | 0), n: 2 + (R() * 3 | 0) }),
  stomach: R => ({ t: 'box', w: 0.1, h: 0.12 + R() * 0.04, cell: 'med-stomach-' + (R() * 8 | 0), n: 2 + (R() * 3 | 0) }),
  eye: R => ({ t: 'box', w: 0.055, h: 0.1, cell: 'eye-' + (R() * 6 | 0), n: 3 + (R() * 4 | 0) }),
  vita: R => ({ t: 'jar', w: 0.075, h: 0.13, cell: 'vita-' + (R() * 6 | 0), hex: 0xffffff, cap: [0xf06a1a, 0xffffff, 0x14a05a][R() * 3 | 0], n: 2 + (R() * 3 | 0) }),
  tonic: R => ({ t: 'cyl', w: 0.05, h: 0.12, cell: 'tonic-' + (R() * 4 | 0), hex: 0xffffff, cap: 0xd8b030, n: 4 + (R() * 4 | 0) }),
  shampoo: R => ({ t: 'pump', w: 0.085, h: 0.2 + R() * 0.03, cell: 'sham-' + (R() * 8 | 0), hex: 0xffffff, n: 2 + (R() * 2 | 0) }),
  oral: R => ({ t: 'box', w: 0.19, h: 0.05, cell: 'oral-' + (R() * 6 | 0), n: 1, stack: 2 + (R() * 3 | 0) }),
  skin: R => ({ t: R() < 0.5 ? 'jar' : 'box', w: 0.07, h: 0.07 + R() * 0.05, cell: 'skin-' + (R() * 6 | 0), hex: 0xffffff, cap: 0xf4f0ea, n: 2 + (R() * 3 | 0) }),
  supp: R => ({ t: 'box', w: 0.11, h: 0.16 + R() * 0.04, cell: 'supp-' + (R() * 6 | 0), n: 2 + (R() * 2 | 0) }),
  house: R => ({ t: 'pump', w: 0.1, h: 0.22, cell: 'house-' + (R() * 6 | 0), hex: 0xffffff, n: 2 + (R() * 2 | 0), noPump: true }),
  snack: R => ({ t: 'box', w: 0.13, h: 0.17 + R() * 0.04, d: 0.06, cell: 'snack-' + (R() * 6 | 0), n: 2 + (R() * 2 | 0) }),
  big: R => ({ t: 'box', w: 0.3 + R() * 0.08, h: 0.24, cell: 'big-' + (R() * 6 | 0), n: 1 + (R() * 2 | 0) }),
  baby: R => ({ t: R() < 0.4 ? 'jar' : 'box', w: 0.11, h: 0.15, cell: 'baby-' + (R() * 4 | 0), hex: 0xffffff, cap: 0xf2b705, n: 2 + (R() * 2 | 0) }),
};
/** Fill a shelf: items stand on height y, front face at uF (local u) facing direction s (±1 along u), along v from a to b.
 *  When along = 'u' the roles swap (front at v = uF facing ±v, run along u). maxH limits height. */
function fillShelf(B, cat, R, uF, s, a, b, y, maxH, depth, along = 'v') {
  const gen = CAT[cat]; if (!gen) return;
  let x = a + 0.01;
  while (x < b - 0.04) {
    const it = gen(R); const h = Math.min(it.h, maxH - 0.01); const w = it.w, n = it.n || 1;
    let m = 0; for (let xx = x; m < n && xx + w < b - 0.005; xx += w + 0.006) m++;
    for (let k = 0; k < m; k++) {
      putItem(B, it, uF, s, x + w / 2, y, w, h, depth, along, R, k === 0, k === m - 1);
      x += w + 0.006;
    }
    x += 0.012;
  }
}
function putItem(B, it, uF, s, x, y, w, h, depth, along, R, first = true, last = true) {
  const cell = cl(it.cell), d = Math.min(depth, it.d ? Math.max(it.d, depth * 0.85) : depth);
  // local coordinates: front line at uF, item extends back by d
  const fu = along === 'v' ? s : 0, fv = along === 'v' ? 0 : s;
  const at = (off, along2) => (along === 'v' ? [uF - s * off, along2] : [along2, uF - s * off]); // (depth offset, position along) → [u, v]
  if (it.t === 'box') {
    const st = it.stack || 1, hh = h;
    for (let j = 0; j < st; j++) {
      const y0 = y + j * (hh + 0.002), y1 = y0 + hh;
      if (along === 'v') {
        const u0 = s > 0 ? uF - d : uF, u1 = s > 0 ? uF : uF + d;
        box(B, u0, u1, y0, y1, x - w / 2, x + w / 2, 0xffffff, { [s > 0 ? 'px' : 'nx']: cell, lab: s > 0 ? 'px' : 'nx', [s > 0 ? 'nx' : 'px']: false, nz: first ? undefined : false, pz: last ? undefined : false });
      } else {
        const v0 = s > 0 ? uF - d : uF, v1 = s > 0 ? uF : uF + d;
        box(B, x - w / 2, x + w / 2, y0, y1, v0, v1, 0xffffff, { [s > 0 ? 'pz' : 'nz']: cell, lab: s > 0 ? 'pz' : 'nz', [s > 0 ? 'nz' : 'pz']: false, nx: first ? undefined : false, px: last ? undefined : false });
      }
    }
    return;
  }
  // round items: one row at the front (the rest of the depth hidden behind)
  const r = w / 2 - 0.004, [cu, cv] = at(r + 0.005, x);
  if (it.t === 'cyl') {
    cyl(B, cu, cv, y, y + h * 0.72, r, r, 6, cell, 0xffffff, fu, fv, null);
    cyl(B, cu, cv, y + h * 0.72, y + h * 0.86, r, r * 0.45, 6, EDGE(cell), 0xffffff, fu, fv, null);
    cyl(B, cu, cv, y + h * 0.86, y + h, r * 0.5, r * 0.5, 5, null, it.cap || 0xd8b030, fu, fv, it.cap || 0xd8b030);
  } else if (it.t === 'jar') {
    cyl(B, cu, cv, y, y + h * 0.82, r, r, 6, cell, 0xffffff, fu, fv, null);
    cyl(B, cu, cv, y + h * 0.82, y + h, r * 0.92, r * 0.92, 6, null, it.cap || 0xffffff, fu, fv, it.cap || 0xffffff);
  } else { // pump / detergent bottle: flattened look from an 8-sided body + shoulder + pump
    cyl(B, cu, cv, y, y + h * 0.78, r, r * 0.96, 6, cell, 0xffffff, fu, fv, null);
    cyl(B, cu, cv, y + h * 0.78, y + h * 0.86, r * 0.96, r * 0.4, 6, EDGE(cell), 0xffffff, fu, fv, null);
    if (!it.noPump) {
      cyl(B, cu, cv, y + h * 0.86, y + h, r * 0.22, r * 0.22, 5, null, 0xf0f0ec, fu, fv, 0xf0f0ec);
      if (HI) { const [nu, nv] = at(r + 0.005 - 0.03, x); box(B, Math.min(cu, nu) - 0.006, Math.max(cu, nu) + 0.006, y + h - 0.012, y + h, Math.min(cv, nv) - 0.006, Math.max(cv, nv) + 0.006, 0xf0f0ec); }
    } else cyl(B, cu, cv, y + h * 0.86, y + h * 0.95, r * 0.4, r * 0.4, 6, null, 0xf4f4f0, fu, fv, 0xf4f4f0);
  }
}

// ═════════════════════════════════════════ furniture ═════════════════════════════════════════
const LV = [0.1, 0.38, 0.66, 0.94, 1.22]; // gondola shelf levels (deck + 4)
const GH = 1.52;                          // gondola height
function gondola(gc, GV0, GV1, cats, R, ti) {
  const hw = 0.45, len = GV1 - GV0, nb = Math.max(2, Math.round(len / 0.95)), bay = len / nb;
  // plinth, spine, cap
  box(BM, gc - hw, gc + hw, 0, 0.1, GV0, GV1, 0xdedfdc, { py: false });
  box(BM, gc - 0.025, gc + 0.025, 0.1, GH, GV0, GV1, 0xeeeeea);
  box(BM, gc - 0.06, gc + 0.06, GH, GH + 0.025, GV0, GV1, 0xd0d2d4);
  for (let i = 0; i <= nb; i++) { const v = GV0 + i * bay; box(BM, gc - 0.04, gc + 0.04, 0.1, GH, v - 0.015, v + 0.015, 0xc8cacc); }
  for (const s of [-1, 1]) {
    const cat = cats[s < 0 ? 0 : 1], uF = gc + s * (hw - 0.01);
    for (let li = 0; li < LV.length; li++) {
      const y = LV[li], top = li < LV.length - 1 ? LV[li + 1] - 0.03 : GH + 0.12;
      if (li > 0) {
        box(BM, s > 0 ? gc + 0.025 : gc - hw, s > 0 ? gc + hw : gc - 0.025, y - 0.022, y, GV0, GV1, 0xf4f4f2);
        for (let i = 0; i < nb; i++) face(BM, uF + s * 0.012, y - 0.026, GV0 + (i + 0.5) * bay, [s, 0, 0], [0, 1, 0], bay - 0.03, 0.036, cl('rail'), rgb(0xffffff));
      }
      const bottomCat = li === 0 ? (cat === 'cold' || cat === 'pain' || cat === 'stomach' || cat === 'eye' ? 'supp' : cat === 'shampoo' || cat === 'house' ? 'big' : cat) : cat;
      fillShelf(BM, bottomCat, R, uF - s * 0.01, s, GV0 + 0.02, GV1 - 0.02, y, top - y, 0.38, 'v');
    }
    // wobblers (price bursts sticking out into the aisle) and a shelf talker strip
    if (HI) for (let k = 0; k < 3; k++) {
      const li = 1 + (R() * 3 | 0), v = GV0 + 0.3 + R() * (len - 0.6);
      star(BG, uF + s * 0.1, LV[li] + 0.03, v, [0, 0, 1], 0.085, 0.062, 9, cl('burst-' + (R() * 6 | 0)));
      box(BM, Math.min(uF, uF + s * 0.05), Math.max(uF, uF + s * 0.05), LV[li] - 0.01, LV[li] + 0.005, v - 0.003, v + 0.003, 0xf0f0f0);
    }
  }
  // end caps: front (faces the door) and back (faces the counter)
  for (const e of [-1, 1]) {
    const vF = e < 0 ? GV0 - 0.34 : GV1 + 0.34, vB = e < 0 ? GV0 : GV1;
    const v0 = Math.min(vF, vB), v1 = Math.max(vF, vB);
    box(BM, gc - hw, gc + hw, 0, 0.1, v0, v1, 0xdedfdc, { py: false });
    box(BM, gc - hw, gc - hw + 0.02, 0.1, GH, v0, v1, 0xd8dadc); box(BM, gc + hw - 0.02, gc + hw, 0.1, GH, v0, v1, 0xd8dadc);
    const ecCat = ['cold', 'eye', 'skin', 'supp', 'tonic', 'shampoo', 'snack', 'vita'][(ti * 2 + (e > 0 ? 1 : 0)) % 8];
    for (let li = 0; li < 4; li++) {
      const y = [0.1, 0.48, 0.86, 1.24][li];
      if (li > 0) {
        box(BM, gc - hw + 0.02, gc + hw - 0.02, y - 0.022, y, v0, v1, 0xf4f4f2);
        face(BM, gc, y - 0.026, vF + e * 0.012, [0, 0, e], [0, 1, 0], 0.86, 0.036, cl('rail'), rgb(0xffffff));
      }
      fillShelf(BM, li === 0 ? 'big' : ecCat, R, vF - e * 0.01, e, gc - hw + 0.03, gc + hw - 0.03, y, (li < 3 ? 0.38 : 0.3) - 0.03, 0.3, 'u');
    }
    // topper card + burst
    box(BM, gc - 0.012, gc + 0.012, GH, GH + 0.08, (v0 + v1) / 2 - 0.01, (v0 + v1) / 2 + 0.01, 0xb8babc);
    box(BG, gc - hw + 0.02, gc + hw - 0.02, GH + 0.08, GH + 0.36, vF - e * 0.03, vF - e * 0.01, 0xffffff,
      { [e < 0 ? 'nz' : 'pz']: cl('top-' + ((ti + (e > 0 ? 2 : 0)) % 4)), lab: e < 0 ? 'nz' : 'pz', [e < 0 ? 'pz' : 'nz']: cl('top-' + ((ti + 1) % 4)) });
    star(BG, gc + hw - 0.08, GH + 0.36, vF - e * 0.005, [0, 0, e], 0.12, 0.09, 10, cl('burst-' + ((ti * 2 + (e > 0 ? 1 : 0)) % 6)), false);
  }
  return { u0: gc - hw, u1: gc + hw, v0: GV0 - 0.34, v1: GV1 + 0.34, h: GH + 0.05 };
}

function cosmeticsWall(Uw, V0c, V1c, R) {
  // Uw = wall line (left wall), shelves extend to Uw + 0.45, facing +u
  const D = 0.45, uF = Uw + D, nb = Math.max(2, Math.round((V1c - V0c) / 1.0)), bay = (V1c - V0c) / nb, mirrorBay = Math.floor(nb / 2);
  box(BM, Uw, uF, 0, 0.9, V0c, V1c, 0xf6f4f2, { px: false });                    // lower cabinets
  for (let i = 0; i < nb; i++) {
    const v0 = V0c + i * bay, v1 = v0 + bay, b = BRANDS[i % BRANDS.length], bhex = parseInt(b[1].slice(1), 16), ink = parseInt(b[2].slice(1), 16);
    face(BM, uF, 0.45, (v0 + v1) / 2, [1, 0, 0], [0, 1, 0], bay - 0.02, 0.86, null, rgb(0xf8f6f4));
    box(BM, uF - 0.01, uF + 0.005, 0.8, 0.86, v0 + 0.03, v1 - 0.03, ink);     // brand stripe on the drawers
    box(BM, Uw + 0.02, Uw + 0.04, 0.9, 2.02, v0 + 0.01, v1 - 0.01, bhex, { px: null });  // coloured back panel
    box(BM, Uw, uF, 0.9, 2.3, v0 - 0.02, v0 + 0.02, 0xe8e6e4);                    // bay divider
    box(BG, Uw + 0.04, uF, 2.02, 2.3, v0 + 0.02, v1 - 0.02, 0xffffff, { px: cl('brand-' + (i % BRANDS.length)), lab: 'px' });
    // tester table
    box(BM, Uw + 0.04, uF + 0.12, 0.9, 0.93, v0 + 0.03, v1 - 0.03, 0xffffff);
    if (i === mirrorBay) {
      face(BG, Uw + 0.05, 1.45, (v0 + v1) / 2, [1, 0, 0], [0, 1, 0], 0.46, 0.8, cl('mirror'), rgb(0xffffff));
      box(BM, Uw + 0.04, Uw + 0.07, 1.03, 1.87, (v0 + v1) / 2 - 0.27, (v0 + v1) / 2 + 0.27, 0xd8d0c8, { px: false });
      for (let k = 0; k < 6; k++) {                        // vanity bulbs around the mirror
        const vv = (v0 + v1) / 2 + (k < 3 ? -0.29 : 0.29), yy = 1.15 + (k % 3) * 0.3;
        box(BH, Uw + 0.05, Uw + 0.09, yy - 0.02, yy + 0.02, vv - 0.02, vv + 0.02, 0xfff4dc);
      }
      for (const yy of [1.9]) shelfRow(Uw, uF, v0, v1, yy, i, R);
      if (HI) for (let k = 0; k < 7; k++) cosItem(uF - 0.04 + 0.12 - 0.08, 0.93, v0 + 0.1 + k * (bay - 0.2) / 6, i, R, 0.6); // testers on the table
    } else {
      for (const yy of [1.15, 1.4, 1.65, 1.9]) shelfRow(Uw, uF, v0, v1, yy, i, R);
      if (HI) for (let k = 0; k < 6; k++) cosItem(uF + 0.04, 0.93, v0 + 0.12 + k * (bay - 0.24) / 5, i, R, 0.7);
      for (let k = 0; k < 9; k++) cosItem(uF - 0.12, 0.93, v0 + 0.08 + k * (bay - 0.16) / 8, i, R, 1.0);
    }
  }
  box(BM, Uw, uF, 2.3, 2.34, V0c, V1c, 0xe0dedc);
  return { u0: Uw, u1: uF + 0.12, v0: V0c, v1: V1c, h: 2.3 };
}
function shelfRow(Uw, uF, v0, v1, y, bi, R) {
  box(BM, Uw + 0.04, uF - 0.04, y - 0.012, y, v0 + 0.02, v1 - 0.02, 0xe8f2f6);   // glass shelf
  box(BH, uF - 0.05, uF - 0.03, y - 0.03, y - 0.012, v0 + 0.03, v1 - 0.03, 0xffffff); // LED strip under the front edge
  const n = Math.floor((v1 - v0 - 0.08) / 0.055);
  for (let k = 0; k < n; k++) cosItem(uF - 0.1, y, v0 + 0.06 + k * 0.055, bi, R, 1);
}
function cosItem(u, y, v, bi, R, scale) {
  const b = BRANDS[bi % BRANDS.length], bhex = parseInt(b[1].slice(1), 16), ink = parseInt(b[2].slice(1), 16), t = R();
  if (t < 0.35) { // boxed item
    box(BM, u - 0.03, u + 0.02, y, y + 0.12 * scale, v - 0.02, v + 0.02, 0xffffff, { px: cl('cos-' + (bi % BRANDS.length)), lab: 'px' });
  } else if (t < 0.6) { // lipstick / mascara
    cyl(BM, u, v, y, y + 0.05 * scale, 0.011, 0.011, 5, null, ink, 1, 0, null);
    cyl(BM, u, v, y + 0.05 * scale, y + 0.075 * scale, 0.008, 0.006, 4, null, [0xc8203a, 0xe85a7a, 0x9a2a3a, 0xf08a6a][R() * 4 | 0], 1, 0, 0xc8203a);
  } else if (t < 0.85) { // lotion bottle
    cyl(BM, u, v, y, y + 0.11 * scale, 0.02, 0.018, 5, null, bhex === 0x202024 ? 0x303034 : bhex, 1, 0, null);
    cyl(BM, u, v, y + 0.11 * scale, y + 0.14 * scale, 0.009, 0.009, 4, null, ink, 1, 0, ink);
  } else { // compact
    box(BM, u - 0.03, u + 0.03, y, y + 0.018, v - 0.024, v + 0.024, ink);
  }
}

function drinksCase(Uw, V0c, V1c, R) {
  // right wall at u = Uw (positive), case extends to Uw - 0.8, facing -u
  const D = 0.8, uF = Uw - D, nd = Math.max(2, Math.round((V1c - V0c) / 1.0)), dw = (V1c - V0c) / nd, H = 2.02;
  box(BM, uF, Uw, 0, 0.16, V0c, V1c, 0x3a3e44, { nx: cl('grille'), py: false });
  box(BM, uF, Uw, H, H + 0.04, V0c, V1c, 0xd4d8dc);
  box(BM, uF, Uw, 0.16, H, V0c - 0.04, V0c, 0xd4d8dc); box(BM, uF, Uw, 0.16, H, V1c, V1c + 0.04, 0xd4d8dc);
  face(BG, Uw - 0.03, (0.16 + H) / 2, (V0c + V1c) / 2, [-1, 0, 0], [0, 1, 0], V1c - V0c, H - 0.16, null, rgb(0xeef8ff));   // lit back
  face(BG, (uF + Uw) / 2, H - 0.005, (V0c + V1c) / 2, [0, -1, 0], [0, 0, 1], V1c - V0c, D - 0.06, null, rgb(0xffffff));        // lit roof
  box(BG, uF + 0.01, Uw, H + 0.04, H + 0.34, V0c, V1c, 0x1f6fd0);
  box(BG, uF - 0.01, uF + 0.01, H + 0.04, H + 0.34, (V0c + V1c) / 2 - 1.05, (V0c + V1c) / 2 + 1.05, 0xffffff, { nx: cl('cold'), lab: 'nx' });
  for (let i = 0; i < nd; i++) {
    const v0 = V0c + i * dw, v1 = v0 + dw;
    for (let k = 0; k < 5; k++) {
      const y = 0.2 + k * 0.36;
      box(BM, uF + 0.06, Uw - 0.04, y - 0.015, y, v0 + 0.02, v1 - 0.02, 0x9aa0a6);
      face(BM, uF + 0.06 - 0.002, y - 0.02, (v0 + v1) / 2, [-1, 0, 0], [0, 1, 0], dw - 0.06, 0.03, cl('rail'), rgb(0xffffff));
      const nb = Math.floor((dw - 0.06) / 0.08);
      for (let j = 0; j < nb; j++) {
        const di = (i * 3 + (k + (j / 4 | 0)) % 3) % DRINK.length, v = v0 + 0.05 + j * 0.08 + 0.035, u = uF + 0.13;
        const can = di >= 9 && k > 2;
        if (can) { cyl(BM, u, v, y, y + 0.12, 0.032, 0.032, 6, cl('drink-' + di), 0xffffff, -1, 0, 0xc8ccd0); continue; }
        cyl(BM, u, v, y, y + 0.17, 0.033, 0.033, 6, cl('drink-' + di), 0xffffff, -1, 0, null);
        cyl(BM, u, v, y + 0.17, y + 0.215, 0.033, 0.013, 6, TOPE(cl('drink-' + di)), 0xffffff, -1, 0, null);
        cyl(BM, u, v, y + 0.215, y + 0.235, 0.014, 0.014, 5, null, [0xffffff, 0xe2262e, 0x1f6fd0, 0x14a05a][di % 4], -1, 0, [0xffffff, 0xe2262e, 0x1f6fd0, 0x14a05a][di % 4]);
      }
    }
    // door: frame + glass + handle
    box(BM, uF - 0.03, uF, 0.16, H, v0, v0 + 0.035, 0x5a6068); box(BM, uF - 0.03, uF, 0.16, H, v1 - 0.035, v1, 0x5a6068);
    box(BM, uF - 0.03, uF, 0.16, 0.22, v0, v1, 0x5a6068); box(BM, uF - 0.03, uF, H - 0.06, H, v0, v1, 0x5a6068);
    face(BGL, uF - 0.015, (0.22 + H - 0.06) / 2, (v0 + v1) / 2, [-1, 0, 0], [0, 1, 0], dw - 0.07, H - 0.28, null, rgb(0xffffff));
    box(BM, uF - 0.06, uF - 0.03, 0.8, 1.5, v1 - 0.09, v1 - 0.07, 0xc8ccd0);
    if (HI) face(BG, uF - 0.031, 1.72, v0 + dw * 0.3, [-1, 0, 0], [0, 1, 0], 0.16, 0.16, cl('burst-' + (i % 6)), rgb(0xffffff));
  }
  return { u0: uF - 0.06, u1: Uw, v0: V0c - 0.04, v1: V1c + 0.04, h: 2.4 };
}

function wallShelf(Uw, V0c, V1c, R, cats, facing, hdr) {
  // a wall shelf whose back is at (u = Uw when facing = 'nx', i.e. faces -u) — or a back-wall shelf (facing 'nz', back at v = Uw)
  const D = 0.45, levels = [0.1, 0.55, 1.0, 1.45], H = 1.82;
  if (facing === 'nx') {
    const uF = Uw - D;
    box(BM, uF, Uw, 0, 0.1, V0c, V1c, 0xdedfdc, { py: false });
    box(BM, Uw - 0.03, Uw, 0.1, H, V0c, V1c, 0xf0f0ec);
    box(BM, uF, Uw, 0.1, H, V0c, V0c + 0.03, 0xd8dadc); box(BM, uF, Uw, 0.1, H, V1c - 0.03, V1c, 0xd8dadc);
    levels.forEach((y, li) => {
      if (li) { box(BM, uF, Uw - 0.03, y - 0.022, y, V0c + 0.03, V1c - 0.03, 0xf4f4f2); face(BM, uF - 0.002, y - 0.026, (V0c + V1c) / 2, [-1, 0, 0], [0, 1, 0], V1c - V0c - 0.08, 0.036, cl('rail'), rgb(0xffffff)); }
      fillShelf(BM, cats[li % cats.length], R, uF + 0.01, -1, V0c + 0.04, V1c - 0.04, y, (levels[li + 1] || H + 0.3) - y - 0.03, 0.4, 'v');
    });
    if (hdr) box(BG, uF + 0.25, Uw, H + 0.1, H + 0.38, (V0c + V1c) / 2 - 0.8, (V0c + V1c) / 2 + 0.8, 0xffffff, { nx: cl(hdr), lab: 'nx' });
    return { u0: uF, u1: Uw, v0: V0c, v1: V1c, h: H };
  }
  // back wall: Uw = back wall v, V0c..V1c = u range, facing -v
  const vF = Uw - D;
  box(BM, V0c, V1c, 0, 0.1, vF, Uw, 0xdedfdc, { py: false });
  box(BM, V0c, V1c, 0.1, H, Uw - 0.03, Uw, 0xf0f0ec);
  box(BM, V0c, V0c + 0.03, 0.1, H, vF, Uw, 0xd8dadc); box(BM, V1c - 0.03, V1c, 0.1, H, vF, Uw, 0xd8dadc);
  levels.forEach((y, li) => {
    if (li) { box(BM, V0c + 0.03, V1c - 0.03, y - 0.022, y, vF, Uw - 0.03, 0xf4f4f2); face(BM, (V0c + V1c) / 2, y - 0.026, vF - 0.002, [0, 0, -1], [0, 1, 0], V1c - V0c - 0.08, 0.036, cl('rail'), rgb(0xffffff)); }
    fillShelf(BM, cats[li % cats.length], R, vF + 0.01, -1, V0c + 0.04, V1c - 0.04, y, (levels[li + 1] || H + 0.3) - y - 0.03, 0.4, 'u');
  });
  if (hdr) box(BG, (V0c + V1c) / 2 - 0.8, (V0c + V1c) / 2 + 0.8, H + 0.1, H + 0.38, Uw - 0.06, Uw - 0.02, 0xffffff, { nz: cl(hdr), lab: 'nz' });
  return { u0: V0c, u1: V1c, v0: vF, v1: Uw, h: H };
}

function dispensary(U0, U1, VC0, V1, H, R) {
  const CU0 = Math.max(U0 + 2.6, -3.4), CU1 = Math.min(U1 - 2.6, 3.4), VC1 = VC0 + 0.62, VK = V1 - 0.6;
  const solids = [];
  // customer counter
  box(BM, CU0, CU1, 0, 0.98, VC0 + 0.04, VC1, 0xf6f6f2, { nz: false });
  box(BM, CU0, CU1, 0, 0.1, VC0 + 0.03, VC0 + 0.05, 0x2a2e34);                     // kick
  face(BM, (CU0 + CU1) / 2, 0.58, VC0 + 0.04, [0, 0, -1], [0, 1, 0], CU1 - CU0, 0.96, null, rgb(0xf8f8f4));
  face(BG, 1.1, 0.62, VC0 + 0.035, [0, 0, -1], [0, 1, 0], Math.min(3.2, CU1 - 0.2 - (-1)), 0.4, cl('cfront'), rgb(0xffffff));
  box(BM, CU0 - 0.02, CU1 + 0.02, 0.98, 1.03, VC0 - 0.02, VC1 + 0.02, 0xd8e2dc);    // top slab
  box(BM, CU0, CU1, 0.1, 0.16, VC0 + 0.03, VC0 + 0.045, 0x14a05a);
  solids.push({ u0: CU0 - 0.02, u1: CU1 + 0.02, v0: VC0 - 0.02, v1: VC1 + 0.02, h: 1.03 });
  // side partitions closing the dispensing area
  for (const u of [CU0, CU1]) {
    const a = u === CU0 ? u - 0.05 : u, b = u === CU0 ? u : u + 0.05;
    box(BM, a, b, 0, 1.03, VC1, VK, 0xf0f0ec); face(BGL, (a + b) / 2, 1.5, (VC1 + VK) / 2, [u === CU0 ? -1 : 1, 0, 0], [0, 1, 0], VK - VC1, 0.94, null, rgb(0xffffff));
    solids.push({ u0: a, u1: b, v0: VC1, v1: V1, h: 1.9 });
  }
  solids.push({ u0: CU0, u1: CU1, v0: VK, v1: V1, h: 0.98 }); // review: the back worktop (a player jumping the counter stood inside it)
  // acrylic screens on the counter (register + pharmacy window)
  face(BGL, -2.25, 1.32, VC0 + 0.25, [0, 0, -1], [0, 1, 0], 1.6, 0.56, null, rgb(0xffffff));
  face(BGL, 1.2, 1.32, VC0 + 0.25, [0, 0, -1], [0, 1, 0], 3.0, 0.56, null, rgb(0xffffff));
  box(BM, -3.06, -3.04, 1.03, 1.6, VC0 + 0.24, VC0 + 0.26, 0xb8c0c4); box(BM, -1.46, -1.44, 1.03, 1.6, VC0 + 0.24, VC0 + 0.26, 0xb8c0c4);
  box(BM, -0.31, -0.29, 1.03, 1.6, VC0 + 0.24, VC0 + 0.26, 0xb8c0c4); box(BM, 2.69, 2.71, 1.03, 1.6, VC0 + 0.24, VC0 + 0.26, 0xb8c0c4);
  // register
  box(BM, -2.65, -2.05, 1.03, 1.12, VC0 + 0.3, VC0 + 0.58, 0x2a2e34);
  box(BM, -2.5, -2.2, 1.12, 1.16, VC0 + 0.42, VC0 + 0.5, 0x3a3e44);
  face(BG, -2.35, 1.32, VC0 + 0.42, [0, 0, -1], [0, 1, 0], 0.26, 0.2, cl('reg'), rgb(0xffffff));
  box(BM, -2.36, -2.34, 1.16, 1.22, VC0 + 0.46, VC0 + 0.48, 0x3a3e44);
  box(BM, -1.95, -1.6, 1.03, 1.05, VC0 + 0.05, VC0 + 0.24, 0x1f6fd0);               // cash tray
  // pharmacy window counter top: tray, bell, leaflets, sanitizer, bags
  if (HI) {
    box(BM, 0.2, 0.55, 1.03, 1.045, VC0 + 0.05, VC0 + 0.24, 0x1f6fd0);
    cyl(BM, 0.85, VC0 + 0.14, 1.03, 1.06, 0.035, 0.03, 8, null, 0xd8b030, 0, -1, 0xe8c040);
    box(BM, 1.4, 1.62, 1.03, 1.3, VC0 + 0.06, VC0 + 0.14, 0xe8e8e4);
    for (let k = 0; k < 3; k++) face(BM, 1.44 + k * 0.07, 1.22, VC0 + 0.055, [0, 0, -1], [0, 1, 0], 0.06, 0.12, cl(['post-0', 'post-1', 'post-2'][k]), rgb(0xffffff));
    cyl(BM, 2.2, VC0 + 0.12, 1.03, 1.2, 0.03, 0.03, 8, null, 0xe8f4ff, 0, -1, null); cyl(BM, 2.2, VC0 + 0.12, 1.2, 1.24, 0.012, 0.012, 5, null, 0xf0f0f0, 0, -1, 0xf0f0f0);
    for (let k = 0; k < 4; k++) box(BM, 1.7 + k * 0.03, 1.72 + k * 0.03 + 0.22, 1.045 + k * 0.006, 1.05 + k * 0.006, VC0 + 0.4, VC0 + 0.56, 0xffffff);
    box(BM, -0.1, 0.12, 1.03, 1.3, VC0 + 0.44, VC0 + 0.56, 0xffffff, { nz: cl('bag'), lab: 'nz' });
    box(BM, 0.3, 0.58, 1.03, 1.08, VC0 + 0.42, VC0 + 0.58, 0x3a3e44);              // card reader
  }
  // back: cupboards + worktop, drawer wall, top shelf, signs, cross
  const DU0 = CU0 + 0.1, DU1 = CU1 - 0.1;
  box(BM, DU0, DU1, 0, 0.9, VK, V1, 0xf2f0ea, { nz: null });
  box(BM, DU0 - 0.02, DU1 + 0.02, 0.9, 0.94, VK - 0.03, V1, 0xd8e2dc);
  box(BM, DU0, DU1, 0.94, 2.1, V1 - 0.36, V1, 0xb8b2a4, { nz: false });
  const nw = Math.max(1, Math.round((DU1 - DU0) / 1.1)), cw = (DU1 - DU0) / nw;
  for (let i = 0; i < nw; i++) for (let j = 0; j < 2; j++) face(BM, DU0 + (i + 0.5) * cw, 1.23 + j * 0.58, V1 - 0.361, [0, 0, -1], [0, 1, 0], cw, 0.58, cl('drawer'), rgb(0xffffff));
  box(BM, DU0, DU1, 2.1, 2.13, V1 - 0.36, V1, 0xe8e6e0);
  fillShelf(BM, 'stomach', R, V1 - 0.33, -1, DU0 + 0.05, -0.5, 2.13, 0.15, 0.25, 'u');
  fillShelf(BM, 'eye', R, V1 - 0.33, -1, 0.5, DU1 - 0.05, 2.13, 0.15, 0.25, 'u');
  if (HI) { // worktop things: pill counter, printer, packets, baskets of prescriptions
    box(BM, DU0 + 0.3, DU0 + 0.7, 0.94, 1.12, VK + 0.05, VK + 0.4, 0xe8e8e4); face(BG, DU0 + 0.5, 1.07, VK + 0.049, [0, 0, -1], [0, 1, 0], 0.22, 0.06, null, rgb(0x5ec8ff));
    box(BM, DU1 - 0.8, DU1 - 0.35, 0.94, 1.14, VK + 0.04, VK + 0.45, 0x3a3e44);
    for (let k = 0; k < 4; k++) box(BM, -1.2 + k * 0.42, -0.86 + k * 0.42, 0.94, 1.02, VK + 0.08, VK + 0.38, [0x1f6fd0, 0xf2b705, 0x14a05a, 0xe2262e][k]);
    for (let k = 0; k < 10; k++) box(BM, -1.1 + k * 0.16 + (k > 4 ? 0.2 : 0), -1.0 + k * 0.16 + (k > 4 ? 0.2 : 0), 1.02, 1.05, VK + 0.12, VK + 0.32, 0xffffff);
  }
  // signs on the back wall
  box(BG, DU0, -0.55, 2.42, 2.9, V1 - 0.05, V1 - 0.01, 0xffffff, { nz: cl('fasL'), lab: 'nz' });
  box(BG, 0.55, DU1, 2.42, 2.9, V1 - 0.05, V1 - 0.01, 0xffffff, { nz: cl('fasR'), lab: 'nz' });
  // green cross: white plate + LED cross (animated material)
  const cy = Math.min(2.7, H - 0.5), S = 0.7;
  box(BM, -0.42, 0.42, cy - 0.41, cy + 0.41, V1 - 0.08, V1 - 0.01, 0xf8faf8, { nz: null });
  const a = S * 0.34, zc = V1 - 0.085;
  face(BX, 0, cy, zc, [0, 0, -1], [0, 1, 0], a, S, cl('cross'), rgb(0xffffff), [0.5 - 0.17, 0.5 + 0.17, 0, 1]);
  face(BX, -(S + a) / 4, cy, zc, [0, 0, -1], [0, 1, 0], (S - a) / 2, a, cl('cross'), rgb(0xffffff), [0, 0.33, 0.33, 0.67]);
  face(BX, (S + a) / 4, cy, zc, [0, 0, -1], [0, 1, 0], (S - a) / 2, a, cl('cross'), rgb(0xffffff), [0.67, 1, 0.33, 0.67]);
  return { solids, CU0, CU1, VC1, VK };
}

// ═════════════════════════════════════════ build ═════════════════════════════════════════
function solid(o, h) { // local rect → world collider (street room)
  const a = rooms.toWorld(ROOM, o.u0, o.v0), b = rooms.toWorld(ROOM, o.u1, o.v1);
  COLS.push(layout.addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h ?? o.h, 'furniture'));
}
function circ(u, v, r, h) { const p = rooms.toWorld(ROOM, u, v); COLS.push(layout.addCircle(p.x, p.z, r, h, 'furniture')); }
function yawOf(du, dv) { const d = wd(du, 0, dv); return Math.atan2(d[0], d[2]); }
function person(u, v, du, dv, opts) {
  const p = rooms.toWorld(ROOM, u, v); let h = null;
  try { h = peds.spawnStatic?.(p.x, p.z, yawOf(du, dv), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) HANDLES.push(h);
  return h;
}

function furnish(room) {
  const b = rooms.bounds(room), U0 = b.u0, U1 = b.u1, V0 = Math.max(b.v0, 0.3), V1 = b.v1, H = room.h || 3.3;
  const o = rooms.toWorld(room, 0, 0), ou = rooms.toWorld(room, 1, 0), ov = rooms.toWorld(room, 0, 1);
  F = { ox: o.x, oz: o.z, rx: ou.x - o.x, rz: ou.z - o.z, fx: ov.x - o.x, fz: ov.z - o.z, y: room.y };
  BM = mk(); BG = mk(); BH = mk(); BGL = mk(); BS = mk(); BX = mk();
  const R = rng(4242);
  const VC0 = V1 - 1.85;                         // customer side of the dispensing counter
  const GV0 = 2.4, GV1 = Math.max(GV0 + 1.9, VC0 - 1.75);
  const solids = [];

  // ── floor: polished tiles, darker in the dispensary, shine under the lights
  const TS = 0.6, nu = Math.ceil((U1 - U0) / TS), nv = Math.ceil((V1 - V0) / TS);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const u0 = U0 + i * TS, u1 = Math.min(U1, u0 + TS), v0 = V0 + j * TS, v1 = Math.min(V1, v0 + TS);
    const um = (u0 + u1) / 2, vm = (v0 + v1) / 2, disp = vm > VC0 + 0.62 && Math.abs(um) < 3.3;
    const k = 0.95 + R() * 0.05 + ((i + j) % 2 ? 0 : 0.02);
    face(BM, um, 0.006, vm, [0, 1, 0], [0, 0, 1], u1 - u0, v1 - v0, cl('floor'), rgb(disp ? 0xc8ccc8 : 0xffffff, k),
      [0, (u1 - u0) / TS, 0, (v1 - v0) / TS]);
  }
  // perimeter skirting
  box(BM, U0, U1, 0, 0.08, V1 - 0.02, V1, 0xc8ccc8); box(BM, U0, U0 + 0.02, 0, 0.08, V0, V1, 0xc8ccc8); box(BM, U1 - 0.02, U1, 0, 0.08, V0, V1, 0xc8ccc8);

  // ── ceiling: light rows over the aisles, a round duct, diffusers, detectors
  const lightRows = [U0 + 1.25, -2.78, 0, 2.78, U1 - 1.4].filter(u => u > U0 + 0.5 && u < U1 - 0.5);
  for (const u of lightRows) {
    for (let v = 0.9; v + 1.2 < V1 - 0.3; v += 1.8) {
      box(BM, u - 0.11, u + 0.11, H - 0.06, H - 0.005, v, v + 1.2, 0xd8dadc, { py: false });
      face(BH, u, H - 0.062, v + 0.6, [0, -1, 0], [0, 0, 1], 0.18, 1.16, null, rgb(0xffffff));
      if (HI) face(BS, u, 0.009, v + 0.6, [0, 1, 0], [0, 0, 1], 0.7, 1.9, cl('shine'), rgb(0xffffff));
    }
  }
  const dv = 0.9 + 1.8 * Math.max(1, Math.round((VC0 - 0.2 - 0.6) / 1.8)) - 0.3;
  prism(BM, [U0, H - 0.32, dv], [U1, H - 0.32, dv], 0.17, 8, 0xc4c8cc);
  for (let u = U0 + 1.0; u < U1 - 0.5; u += 2.2) box(BM, u - 0.015, u + 0.015, H - 0.16, H, dv - 0.015, dv + 0.015, 0x8a8e92);
  for (const u of [U0 + 3.2, U1 - 3.2]) { box(BM, u - 0.24, u + 0.24, H - 0.05, H - 0.005, 1.6, 2.08, 0xe8e8e4, { ny: cl('grille') }); }
  box(BM, U1 - 0.65, U1 - 0.25, H - 0.26, H, 1.0, dv - 0.2, 0xc4c8cc, { py: false, ny: true });   // rectangular duct over the drinks aisle
  if (HI) {
    for (const [u, v] of [[-1.4, 3.2], [1.4, 6.0], [-4.6, 7.8], [4.6, 2.2]]) cyl(BM, u, v, H - 0.04, H, 0.06, 0.07, 8, null, 0xf4f4f2, 1, 0, null);
    cyl(BM, 0, 1.2, H - 0.09, H, 0.05, 0.09, 8, null, 0x2a2e34, 1, 0, null);  // camera dome
    for (let u = U0 + 2; u < U1 - 1; u += 3) for (const v of [3.0, 6.0]) cyl(BM, u, v, H - 0.03, H, 0.015, 0.015, 5, null, 0xc8a040, 1, 0, null); // sprinklers
  }

  // ── gondolas
  const cols = [];
  const cL1 = -1.65, cR1 = 1.65, cL2 = Math.max(-3.9, U0 + 2.2), cR2 = Math.min(3.9, U1 - 2.45);
  if (cL2 <= -3.8) cols.push([cL2, ['skin', 'shampoo']]);
  cols.push([cL1, ['oral', 'cold']]); cols.push([cR1, ['stomach', 'vita']]);
  if (cR2 >= 3.8) cols.push([cR2, ['supp', 'house']]);
  cols.forEach(([gc, cats], ti) => { solids.push(gondola(gc, GV0, GV1, cats, R, ti)); });
  // the centre-aisle side of gondola cL1 gets pain on its lower half too: mixed by the end cap. eye drops on cR1's upper rows
  // hanging aisle signs (double-sided) and POP cards
  const aisleUs = [];
  const edges = [U0 + 0.45]; cols.forEach(([gc]) => { edges.push(gc - 0.45, gc + 0.45); }); edges.push(U1 - 0.8);
  for (let i = 0; i + 1 < edges.length; i += 2) aisleUs.push((edges[i] + edges[i + 1]) / 2);
  const vS = (GV0 + GV1) / 2;
  aisleUs.forEach((u, i) => {
    const ai = Math.min(AISLES.length - 1, Math.round(i * (AISLES.length - 1) / Math.max(1, aisleUs.length - 1)));
    const w = 1.15;
    box(BG, u - w / 2, u + w / 2, 2.42, 2.66, vS - 0.015, vS + 0.015, 0xffffff, { nz: cl('aisle-' + ai), pz: cl('aisle-' + ai), lab: 'nz' });
    box(BM, u - w / 2 + 0.1, u - w / 2 + 0.11, 2.66, H, vS - 0.005, vS + 0.005, 0x9a9ea2); box(BM, u + w / 2 - 0.11, u + w / 2 - 0.1, 2.66, H, vS - 0.005, vS + 0.005, 0x9a9ea2);
  });
  cols.forEach(([gc], i) => {
    for (const v of [GV0 + 0.9, GV1 - 0.9]) {
      const pi = (i * 2 + (v > vS ? 1 : 0)) % POP.length;
      box(BG, gc - 0.17, gc + 0.17, 1.98, 2.43, v - 0.004, v + 0.004, 0xffffff, { nz: cl('pop-' + pi), pz: cl('pop-' + ((pi + 3) % POP.length)), lab: 'nz' });
      box(BM, gc - 0.003, gc + 0.003, 2.43, H, v - 0.003, v + 0.003, 0xb0b4b8);
    }
  });
  // fair banner over the centre aisle near the door
  box(BG, -0.85, 0.85, 2.3, 2.64, 1.85, 1.87, 0xffffff, { nz: cl('fair'), pz: cl('fair'), lab: 'nz' });
  box(BM, -0.86, 0.86, 2.64, 2.66, 1.84, 1.88, 0xc8ccd0);
  for (const u of [-0.7, 0.7]) box(BM, u - 0.004, u + 0.004, 2.66, H, 1.855, 1.865, 0x9a9ea2);

  // ── walls: cosmetics (left), drinks + daily goods (right), baby shelf (back right)
  solids.push(cosmeticsWall(U0, 1.8, Math.min(GV1 + 0.6, VC0 - 1.0), R));
  if (HI) box(BG, U0, U0 + 0.04, 2.45, 2.85, 2.6, 5.4, 0xffffff, { px: cl('beauty'), lab: 'px' });
  const DV0 = 2.2, DV1 = Math.min(DV0 + 4.0, VC0 - 1.2);
  solids.push(drinksCase(U1, DV0, DV1, R));
  const WV0 = DV1 + 0.25;
  if (V1 - WV0 > 1.2) solids.push(wallShelf(U1, WV0, V1, R, ['big', 'house', 'snack', 'snack'], 'nx', 'daily'));
  const disp = dispensary(U0, U1, VC0, V1, H, R);
  for (const s of disp.solids) solids.push(s);
  const BU0 = disp.CU1 + 0.25, BU1 = (V1 - WV0 > 1.2) ? U1 - 0.45 : U1;
  if (BU1 - BU0 > 1.0) solids.push(wallShelf(V1, BU0, BU1, R, ['big', 'baby', 'baby', 'skin'], 'nz', 'baby'));

  // ── back left: waiting bench, BP kiosk, posters
  const bv0 = Math.min(GV1 + 0.6, VC0 - 1.0) + 0.5, bv1 = Math.min(V1 - 0.35, bv0 + 2.0);
  if (bv1 - bv0 > 1.0) {
    box(BM, U0, U0 + 0.45, 0, 0.42, bv0, bv1, 0x2a6a4a, { nx: false });
    box(BM, U0 + 0.02, U0 + 0.44, 0.42, 0.47, bv0, bv1, 0x1f8a5a);
    box(BM, U0, U0 + 0.08, 0.47, 0.9, bv0, bv1, 0x1f8a5a, { nx: false });
    box(BM, U0 + 0.4, U0 + 0.44, 0, 0.42, bv0 + 0.05, bv0 + 0.1, 0x8a8e92); box(BM, U0 + 0.4, U0 + 0.44, 0, 0.42, bv1 - 0.1, bv1 - 0.05, 0x8a8e92);
    solids.push({ u0: U0, u1: U0 + 0.45, v0: bv0, v1: bv1, h: 0.47 });
    face(BM, U0 + 0.006, 1.45, bv0 + 0.5, [1, 0, 0], [0, 1, 0], 0.42, 0.6, cl('post-0'), rgb(0xffffff));
    face(BM, U0 + 0.006, 1.45, bv0 + 1.15, [1, 0, 0], [0, 1, 0], 0.42, 0.6, cl('post-2'), rgb(0xffffff));
    if (HI) { box(BM, U0 + 0.02, U0 + 0.3, 0.47, 0.5, bv1 - 0.45, bv1 - 0.15, 0xe8e0d0); }
  }
  const kU = Math.max(U0 + 0.9, disp.CU0 - 0.85);
  if (kU < disp.CU0 - 0.5) {
    box(BM, kU - 0.32, kU + 0.32, 0, 0.45, V1 - 0.6, V1 - 0.05, 0xe8ecef);          // seat
    box(BM, kU - 0.32, kU + 0.32, 0.45, 1.3, V1 - 0.25, V1 - 0.05, 0xdfe4e8);        // body
    box(BM, kU - 0.3, kU - 0.18, 0.45, 0.72, V1 - 0.6, V1 - 0.25, 0xc8d0d6); box(BM, kU + 0.18, kU + 0.3, 0.45, 0.72, V1 - 0.6, V1 - 0.25, 0xc8d0d6);
    cyl(BM, kU + 0.24, V1 - 0.4, 0.72, 0.84, 0.07, 0.07, 8, null, 0x1f6fd0, 0, -1, 0x1a1a1a); // arm cuff
    face(BG, kU, 1.08, V1 - 0.255, [0, 0, -1], [0, 1, 0], 0.4, 0.27, cl('bp'), rgb(0xffffff));
    solids.push({ u0: kU - 0.32, u1: kU + 0.32, v0: V1 - 0.6, v1: V1, h: 1.3 });
    face(BM, kU, 1.85, V1 - 0.012, [0, 0, -1], [0, 1, 0], 0.4, 0.57, cl('post-1'), rgb(0xffffff));
  }

  // ── front: baskets, wagons, mask tower, exit sign
  { // basket stack
    const bu = 1.55, bv = 0.72;
    box(BM, bu - 0.29, bu + 0.29, 0, 0.06, bv - 0.21, bv + 0.21, 0x9a9ea2);
    box(BM, bu - 0.26, bu + 0.26, 0.06, 0.62, bv - 0.18, bv + 0.18, 0xffffff, { px: cl('basket'), nx: cl('basket'), pz: cl('basket'), nz: cl('basket'), py: false, lab: 'nz' });
    face(BM, bu, 0.62, bv, [0, 1, 0], [0, 0, 1], 0.5, 0.34, null, rgb(0x8a1018));
    for (let k = 0; k < 5; k++) box(BM, bu - 0.265, bu + 0.265, 0.12 + k * 0.1, 0.13 + k * 0.1, bv - 0.185, bv + 0.185, 0xe8343e, { py: false });
    box(BM, bu - 0.2, bu + 0.2, 0.62, 0.64, bv - 0.02, bv + 0.02, 0x2a2a2a); box(BM, bu - 0.02, bu + 0.02, 0.62, 0.66, bv - 0.15, bv + 0.15, 0x2a2a2a);
    solids.push({ u0: bu - 0.29, u1: bu + 0.29, v0: bv - 0.21, v1: bv + 0.21, h: 0.66 });
  }
  const wagon = (wu, wv, cat, bi) => {
    box(BM, wu - 0.5, wu + 0.5, 0.12, 0.72, wv - 0.32, wv + 0.32, 0xe8e8e4, { py: false });
    box(BM, wu - 0.5, wu + 0.5, 0.6, 0.72, wv - 0.33, wv - 0.31, 0xe2262e); box(BM, wu - 0.5, wu + 0.5, 0.6, 0.72, wv + 0.31, wv + 0.33, 0xe2262e);
    box(BM, wu - 0.48, wu + 0.48, 0.12, 0.62, wv - 0.3, wv + 0.3, 0xd8d8d4, { px: false, nx: false, pz: false, nz: false });
    for (const [a, c] of [[-0.42, -0.26], [0.42, -0.26], [-0.42, 0.26], [0.42, 0.26]]) box(BM, wu + a - 0.03, wu + a + 0.03, 0, 0.12, wv + c - 0.03, wv + c + 0.03, 0x3a3e44);
    // heap of products
    const RR = rng(77 + bi);
    for (let k = 0; k < 26; k++) {
      const it = CAT[cat](RR), pu = wu - 0.4 + RR() * 0.8, pv = wv - 0.22 + RR() * 0.44, y = 0.62 + RR() * 0.06, w = it.w * 0.9, h = Math.min(it.h, 0.14);
      const facing = RR() < 0.5 ? 'nz' : 'pz';
      box(BM, pu - w / 2, pu + w / 2, y, y + h * 0.7, pv - 0.04, pv + 0.04, 0xffffff, { [facing]: cl(it.cell), lab: facing });
    }
    box(BM, wu + 0.38, wu + 0.39, 0.72, 1.12, wv - 0.005, wv + 0.005, 0xb0b4b8);
    star(BG, wu + 0.38, 1.18, wv, [0, 0, -1], 0.15, 0.11, 11, cl('burst-' + bi));
    solids.push({ u0: wu - 0.5, u1: wu + 0.5, v0: wv - 0.33, v1: wv + 0.33, h: 0.75 });
  };
  wagon(Math.max(U0 + 0.8, -3.0), 1.05, 'snack', 1);
  if (U1 > 4.6) wagon(Math.min(U1 - 2.6, 3.4), 1.05, 'cold', 3);
  if (U1 > 5.2) { // mask tower
    const mu = U1 - 0.75, mv = 0.85;
    box(BM, mu - 0.3, mu + 0.3, 0, 1.55, mv - 0.3, mv + 0.3, 0xf0f0ec);
    for (let k = 0; k < 4; k++) {
      const y = 0.15 + k * 0.35;
      box(BM, mu - 0.3, mu + 0.3, y - 0.02, y, mv - 0.34, mv - 0.3, 0xf4f4f2);
      fillShelf(BM, k % 2 ? 'big' : 'eye', rng(90 + k), mv - 0.31, -1, mu - 0.28, mu + 0.28, y, 0.3, 0.12, 'u');
    }
    box(BG, mu - 0.3, mu + 0.3, 1.55, 1.85, mv - 0.31, mv - 0.29, 0xffffff, { nz: cl('pop-3'), lab: 'nz', pz: cl('pop-0') });
    solids.push({ u0: mu - 0.3, u1: mu + 0.3, v0: mv - 0.34, v1: mv + 0.3, h: 1.6 });
  }
  box(BG, -0.32, 0.32, 2.5, 2.72, 0.34, 0.4, 0xffffff, { pz: cl('exit'), lab: 'pz' });
  box(BM, -0.005, 0.005, 2.72, H, 0.365, 0.375, 0x8a8e92);

  // ── meshes
  const g = rooms.group(room);
  GROUP = g;
  const kind = KIND;
  const mats = {
    main: [BM, rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, roughness: 0.55 })],
    glow: [BG, rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 0.95, roughness: 0.45 })],
    hot: [BH, rooms.litMat(0xffffff, { kind, map: ATLAS, vertexColors: true, glow: 2.4, roughness: 0.4 })],
    glass: [BGL, rooms.litMat(0xd8eef4, { kind, transparent: true, opacity: 0.16, roughness: 0.06, metalness: 0.2, glow: 0.05 })],
    shine: [BS, rooms.litMat(0xffffff, { kind, map: ATLAS, transparent: true, opacity: 0.32, roughness: 0.2, glow: 0.9 })],
  };
  CROSS_MAT = new THREE.MeshBasicMaterial({ map: ATLAS, vertexColors: true, color: 0xffffff, toneMapped: false });
  mats.cross = [BX, CROSS_MAT];
  let calls = 0, tris = 0;
  for (const k of Object.keys(mats)) {
    const [B, m] = mats[k]; if (!B.p.length) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(B.t, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, m); mesh.name = room.id + '-' + k; rooms.prep(mesh);
    if (k === 'glass' || k === 'shine') mesh.renderOrder = 2;
    g.add(mesh); calls++; tris += B.p.length / 9;
  }
  BM = BG = BH = BGL = BS = BX = null;

  // ── collision
  for (const s of solids) solid(s);

  // ── spot: the pharmacy window (player stands in front of the counter, facing it)
  const su = 0.35, sv = VC0 - 0.5, sp = rooms.toWorld(room, su, sv);
  const spot = layout.addSpot({ kind: 'pharmacy', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: rooms.yawIn(room), r: 1.1, label: 'Pharmacy', jp: '薬局', data: {} });
  SPOTS_MINE.push(spot);

  // ── people
  const ph = person(su, VC0 + 0.62 + 0.36, 0, -1, { pose: 'counter', look: { outfit: 'office', seed: 311 }, glance: true });
  if (ph) { // white coat over a shirt and tie: long white top + coat tails
    try {
      ph.cTop?.setHex?.(0xf4f6f4); ph.cArm?.setHex?.(0xf4f6f4); ph.collar = true; ph.cShirt?.setHex?.(0x9ab8d8);
      ph.tail = 2; ph.tailL = 0.95; ph.cTail?.setHex?.(0xf4f6f4); ph.apron = false; ph.band = false; ph.bag = 0; ph.mask = false;
      ph.cThigh?.copy?.(ph.cBot);
    } catch (e) { /* look stays as dressed */ }
  }
  const cs = person(-2.35, VC0 + 0.62 + 0.36, 0, -1, { pose: 'counter', look: { outfit: 'clerk', seed: 57 }, glance: true });
  if (cs) { try { cs.cApron?.setHex?.(0x1f9a5a); cs.mask = true; } catch (e) { /* fine */ } }
  const c1 = person(U0 + 0.9, 3.75, -1, 0, { pose: 'stand', look: { outfit: 'casualW', seed: 903 } });
  if (c1) circ(U0 + 0.9, 3.75, 0.24, 1.7);
  const c2 = person(-0.82, GV0 + 1.6, -1, 0.15, { pose: 'stand', look: { outfit: 'office', seed: 418 } });
  if (c2) circ(-0.82, GV0 + 1.6, 0.24, 1.7);
  if (bv1 - bv0 > 1.0) person(U0 + 0.26, bv0 + 0.75, 1, 0, { pose: 'sit', seatH: 0.47, look: { outfit: 'elder', seed: 71 } });

  STATS.calls = calls; STATS.tris = Math.round(tris);
  STATS.spots = SPOTS_MINE.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)} yaw ${s.yaw.toFixed(2)}`);
  STATS.peds = HANDLES.length; STATS.room = room.id;
  room.data = room.data || {}; room.data.furnished = 'rooms3/pharmacy';
}

function cleanup() {
  for (const c of COLS) { try { layout.removeCollider(c); } catch (_) { /* ignore */ } }
  for (const s of SPOTS_MINE) { try { layout.removeSpot(s); } catch (_) { /* ignore */ } }
  for (const h of HANDLES) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
  COLS.length = 0; SPOTS_MINE.length = 0; HANDLES.length = 0;
  if (GROUP) for (const m of GROUP.children.slice()) if (m.name && m.name.startsWith(ROOM.id + '-')) { GROUP.remove(m); m.geometry?.dispose?.(); }
}

export function init() {
  if (DONE) return;
  const room = layout.ROOMS.find(r => r && r.kind === KIND && !r.upper && r.door);
  if (!room) return;
  DONE = true; ROOM = room;
  HI = !G.quality || G.quality.level !== 'low';
  const t0 = performance.now();
  try {
    paintAtlas();
    furnish(room);
  } catch (e) {
    console.error('[pharmacy] furnish failed: ' + (e && e.message), e);
    cleanup(); STATS.calls = 0; STATS.tris = 0; STATS.spots = []; STATS.error = String(e && e.message);
  }
  STATS.initMs = Math.round(performance.now() - t0);
}

export function update(dt) {
  if (!CROSS_MAT || !GROUP || !GROUP.visible) return;
  animT += dt || 0;
  // LED cross: a slow breathing pulse with a quick double flash every 6 s
  const ph = animT % 6, flash = ph > 5.2 && ((ph * 10 | 0) % 3 === 0);
  const k = flash ? 1.25 : 0.82 + 0.18 * Math.sin(animT * 2.2);
  CROSS_MAT.color.setScalar(k);
}
