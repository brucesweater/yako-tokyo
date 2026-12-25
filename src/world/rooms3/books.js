// rooms3/books.js — furnishing of the round-3 room of kind "books" (Shiori Books しおり書店). One agent owns this file.
//
// PROGRESS NOTES (round 3, room-books)
//   done: atlas (spines, covers, manga strips, magazines, hand-written cards, signs), left + right wall floor-to-ceiling
//         bookcases with procedural runs (heights / thickness / leaning / face-out / lying stacks / stock boxes), back manga
//         wall (8 invented series, numbered volumes) + COMICS header, magazine rack by the window (spot 'bookshelf'),
//         new-releases table with stacks + cards, double-sided island bookcase, till counter (register, bell, paper covers,
//         wrapping-paper rolls, gift parcels), rolling ladder, reading stool, window display, pendant lamps, beams, duct,
//         hanging signs, cork board, clock, rug, collision, bookseller + two readers with open books, ceiling fan (anim).
//   in progress: —      not started: —
//
// Everything is built in the room-local frame of rooms.js (u right as you walk in, v into the room, y up from the floor)
// and written straight into typed buffers in mesh space (x = -u, y, z = v); the meshes sit at toWorld(0, 0) turned by
// yawIn(room). Three draw calls: main (atlas × vertex colour), glow (lamps, display), fan (animated, skipped on low).
import * as THREE from 'three';
import { G } from '../../core/g.js';
import * as layout from '../layout.js';
import * as rooms from '../rooms.js';
import * as peds from '../../entities/peds.js';
import { rng, JP_FONT, JP_SERIF } from '../../core/util.js';

const HAND = '"Klee","Klee One","YuKyokasho","Hannotate SC",' + JP_FONT;
let STATS = { calls: 0, tris: 0, spots: [] };
export function stats() { return STATS; }
let ROOM = null, GROUP = null, FAN = null, done = false;
const COLS = [], SPOTS = [], PEOPLE = [];

// ═════════════════════════════════════ atlas (1024²) ═════════════════════════════════════
const AS = 1024;
let AX = null, ATLAS = null, ax = 0, ay = 0, rowH = 0, WU = 0, WV = 0;
const CL = {};
function cell(name, w, h, draw) {
  if (ax + w + 4 > AS) { ax = 0; ay += rowH + 4; rowH = 0; }
  const x = ax + 2, y = ay + 2;
  ax += w + 4; rowH = Math.max(rowH, h);
  if (y + h > AS) console.warn('[books] atlas full at ' + name);
  AX.save(); AX.beginPath(); AX.rect(x, y, w, h); AX.clip(); AX.translate(x, y);
  try { draw(AX, w, h); } catch (e) { console.warn('[books] paint ' + name, e); }
  AX.restore();
  const c = { u0: (x + 0.5) / AS, u1: (x + w - 0.5) / AS, v0: 1 - (y + h - 0.5) / AS, v1: 1 - (y + 0.5) / AS };
  CL[name] = c; return c;
}
/** Sub-rectangle of a cell: fractions (a..b across, c..d down from the top). */
function sub(cl, a, b, c = 0, d = 1) {
  return { u0: cl.u0 + (cl.u1 - cl.u0) * a, u1: cl.u0 + (cl.u1 - cl.u0) * b, v0: cl.v1 - (cl.v1 - cl.v0) * d, v1: cl.v1 - (cl.v1 - cl.v0) * c };
}
function T(c, s, x, y, px, col, o = {}) {
  c.font = `${o.w || 'bold'} ${px}px ${o.f || JP_FONT}`; c.fillStyle = col; c.textAlign = o.a || 'center'; c.textBaseline = 'middle';
  if (o.max) c.fillText(s, x, y, o.max); else c.fillText(s, x, y);
}
function VT(c, s, x, y, px, col, o = {}) { const ch = [...s]; for (let i = 0; i < ch.length; i++) T(c, ch[i], x, y + px * 0.55 + i * px * 1.02, px, col, o); }
function rr(c, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

const COVERS = [
  ['夜の図書館', 'The Night Library', '森川ハル', '#1d2a48', '#f2d27a', 'moon'],
  ['坂の上の灯り', 'Light on the Hill', '青木澪', '#e8dcc4', '#b8402a', 'hill'],
  ['七月の鯨', 'July Whale', '佐野透', '#2a7a9a', '#ffffff', 'wave'],
  ['東京迷子', 'Lost in Tokyo', '南ゆい', '#f2b6a0', '#2a2a3a', 'city'],
  ['珈琲と雨', 'Coffee and Rain', '北村蒼', '#4a3a30', '#f0e6d2', 'rain'],
  ['月を売る店', 'The Moon Shop', '白石灯', '#24203a', '#f4e8b0', 'moon'],
  ['最後の終電', 'The Last Train', '早瀬遼', '#c8302a', '#ffffff', 'rail'],
  ['猫と三日月', 'Cat & Crescent', '宮下ちさ', '#f0e8d0', '#3a3a4a', 'cat'],
  ['海辺のレシピ', 'Seaside Recipes', '小川菜々', '#9ad0c8', '#1a4a50', 'wave'],
  ['星の地図帳', 'Atlas of Stars', '天野光', '#101830', '#a8c8ff', 'stars'],
  ['火曜日の魔女', 'Tuesday Witch', '藤田柚', '#5a2a6a', '#f2c8e8', 'stars'],
  ['路地裏の時計', 'Clock in the Alley', '石川恒', '#d8c49a', '#3a2a1a', 'city'],
];
const MANGA = [ // title, colour, accent
  ['雷鳴の剣士', '#1f3c8a', '#f2d23a'], ['ねこ探偵ミケ', '#f2c21a', '#c8302a'], ['宇宙配達便', '#14868a', '#ffffff'],
  ['放課後バンド部', '#e8608a', '#ffffff'], ['深海都市', '#2a2058', '#5ee0ff'], ['お弁当日和', '#4a9a3a', '#fff2c0'],
  ['幽霊アパート', '#3a2a3a', '#c8a8ff'], ['星屑ラーメン', '#e86a1a', '#2a1a10'],
];
const MAGS = [ // masthead, sub, bg, fg, picture
  ['MOTOR NIGHT', 'モーターナイト', '#14141a', '#ff3a3a', 'car'], ['東京ナイトガイド', 'TOKYO NIGHT GUIDE', '#1a2a5a', '#ffd23a', 'city'],
  ['DRIFT 教本', 'DRIFT MANUAL', '#f2d23a', '#1a1a1a', 'car'], ['ねこ時間', 'NEKO JIKAN', '#f6efe2', '#e8608a', 'cat'],
  ['週刊少年スピカ', 'WEEKLY SPICA', '#f4f4ee', '#d8262e', 'hero'], ['COOK 365', '毎日ごはん', '#fff6e6', '#2a8a4a', 'bowl'],
  ['STREET SNAP', 'ストリートスナップ', '#e8e4dc', '#1a1a1a', 'person'], ['TABI 旅ノート', '冬の温泉特集', '#2a6a8a', '#ffffff', 'hill'],
  ['PIXEL', '月刊ゲーム', '#5a2ab0', '#5ef0ff', 'pixel'], ['GREEN ROOM', '観葉植物', '#dfe8d4', '#2a5a2a', 'plant'],
  ['RUN & BIKE', 'ラン＆バイク', '#ff6a1a', '#ffffff', 'person'], ['将棋の時間', 'SHOGI TIME', '#e8d8b0', '#3a2414', 'grid'],
];
const POPS = [
  ['号泣必至！', 'A sure tear-jerker', '#d8262e'], ['店員イチオシ', 'Staff pick ★', '#1f5ab0'], ['映画化決定', 'Now a film!', '#e86a1a'],
  ['一気読み注意', 'You won\'t stop', '#2a8a4a'], ['最新刊入荷', 'Newest volume in', '#d8262e'], ['夜ふかし本', 'For late nights', '#5a2ab0'],
  ['ブックカバー', 'おかけします ✓', '#8a5a2a'], ['完結！', 'Series complete', '#1f5ab0'],
];
const CATS = [
  ['文芸', 'FICTION'], ['文庫', 'BUNKO'], ['新書', 'PAPERBACKS'], ['旅行', 'TRAVEL'], ['料理', 'COOKING'], ['芸術', 'ART'],
  ['科学', 'SCIENCE'], ['歴史', 'HISTORY'], ['児童書', 'CHILDREN'], ['実用', 'HOW-TO'], ['車・バイク', 'MOTOR'], ['詩歌', 'POETRY'],
];
const KANJI = '夜月星海空風雨花雪森川山道街灯影光時夢旅猫鳥魚坂島橋窓扉本紙声音色春夏秋冬朝昼東京物語記録手帖詩集論入門史';

function picture(c, kind, x, y, w, h, fg, bg) {
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = fg; c.strokeStyle = fg; c.lineWidth = 2;
  const cx = x + w / 2, cy = y + h / 2;
  if (kind === 'moon') { c.beginPath(); c.arc(cx + w * 0.1, cy, h * 0.3, 0, 7); c.fill(); c.fillStyle = bg; c.beginPath(); c.arc(cx + w * 0.22, cy - h * 0.06, h * 0.27, 0, 7); c.fill(); }
  else if (kind === 'hill') { c.beginPath(); c.moveTo(x, y + h); c.quadraticCurveTo(cx, y + h * 0.15, x + w, y + h * 0.75); c.lineTo(x + w, y + h); c.fill(); c.fillStyle = '#ffd86a'; c.fillRect(cx - 2, y + h * 0.36, 4, 5); }
  else if (kind === 'wave') { for (let i = 0; i < 4; i++) { c.beginPath(); for (let k = 0; k <= w; k += 4) c.lineTo(x + k, y + h * (0.3 + i * 0.18) + Math.sin(k * 0.25 + i) * 3); c.stroke(); } }
  else if (kind === 'city') { const R = rng(w * 7 + h); for (let k = 0; k < w; k += 7) { const bh = h * (0.3 + R() * 0.6); c.fillRect(x + k, y + h - bh, 6, bh); } }
  else if (kind === 'rain') { for (let i = 0; i < 14; i++) c.fillRect(x + (i * 13) % w, y + (i * 29) % h, 1, 6); c.beginPath(); c.arc(cx, cy + h * 0.15, h * 0.18, 0, Math.PI); c.fill(); }
  else if (kind === 'rail') { c.fillRect(x, cy + h * 0.2, w, 2); c.fillRect(x + w * 0.1, cy - h * 0.1, w * 0.8, h * 0.25); c.fillStyle = bg; for (let k = 0; k < 4; k++) c.fillRect(x + w * 0.16 + k * w * 0.18, cy - h * 0.05, w * 0.1, h * 0.08); }
  else if (kind === 'cat') { c.beginPath(); c.ellipse(cx, cy + h * 0.12, w * 0.22, h * 0.24, 0, 0, 7); c.fill(); c.beginPath(); c.arc(cx, cy - h * 0.16, w * 0.15, 0, 7); c.fill(); c.beginPath(); c.moveTo(cx - w * 0.14, cy - h * 0.2); c.lineTo(cx - w * 0.1, cy - h * 0.36); c.lineTo(cx - w * 0.02, cy - h * 0.26); c.moveTo(cx + w * 0.14, cy - h * 0.2); c.lineTo(cx + w * 0.1, cy - h * 0.36); c.lineTo(cx + w * 0.02, cy - h * 0.26); c.fill(); }
  else if (kind === 'stars') { const R = rng(h * 3); for (let i = 0; i < 22; i++) c.fillRect(x + R() * w, y + R() * h, 1.5, 1.5); c.beginPath(); c.arc(cx, cy, 3, 0, 7); c.fill(); }
  else if (kind === 'car') { c.beginPath(); c.moveTo(x + w * 0.08, cy + h * 0.15); c.lineTo(x + w * 0.2, cy - h * 0.05); c.lineTo(x + w * 0.62, cy - h * 0.08); c.lineTo(x + w * 0.92, cy + h * 0.08); c.lineTo(x + w * 0.92, cy + h * 0.2); c.lineTo(x + w * 0.08, cy + h * 0.2); c.fill(); c.fillStyle = '#111'; c.beginPath(); c.arc(x + w * 0.27, cy + h * 0.2, h * 0.08, 0, 7); c.arc(x + w * 0.75, cy + h * 0.2, h * 0.08, 0, 7); c.fill(); c.fillStyle = 'rgba(255,255,255,0.5)'; for (let i = 0; i < 5; i++) c.fillRect(x, cy - h * 0.3 + i * 5, w * 0.3, 1); }
  else if (kind === 'hero') { c.beginPath(); c.arc(cx, cy - h * 0.1, h * 0.16, 0, 7); c.fill(); c.fillRect(cx - w * 0.15, cy + h * 0.05, w * 0.3, h * 0.4); c.strokeStyle = '#f2d23a'; c.lineWidth = 3; for (let i = 0; i < 8; i++) { const a = i * 0.8; c.beginPath(); c.moveTo(cx + Math.cos(a) * h * 0.25, cy + Math.sin(a) * h * 0.25); c.lineTo(cx + Math.cos(a) * h * 0.45, cy + Math.sin(a) * h * 0.45); c.stroke(); } }
  else if (kind === 'bowl') { c.beginPath(); c.arc(cx, cy, w * 0.3, 0, Math.PI); c.fill(); c.fillStyle = '#f2d27a'; c.fillRect(cx - w * 0.28, cy - 3, w * 0.56, 4); c.fillStyle = '#c8302a'; c.beginPath(); c.arc(cx + 6, cy - 4, 4, 0, 7); c.fill(); }
  else if (kind === 'person') { c.beginPath(); c.arc(cx, y + h * 0.25, h * 0.11, 0, 7); c.fill(); c.fillRect(cx - w * 0.12, y + h * 0.36, w * 0.24, h * 0.36); c.fillRect(cx - w * 0.1, y + h * 0.72, w * 0.08, h * 0.28); c.fillRect(cx + w * 0.02, y + h * 0.72, w * 0.08, h * 0.28); }
  else if (kind === 'pixel') { const R = rng(9); for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) if (R() < 0.5) c.fillRect(cx - 18 + i * 6, cy - 18 + k * 6, 5, 5); }
  else if (kind === 'plant') { for (let i = 0; i < 7; i++) { c.beginPath(); c.ellipse(cx + Math.cos(i) * 10, cy - 4 + Math.sin(i * 2) * 8, 4, 10, i, 0, 7); c.fill(); } c.fillStyle = '#b86a3a'; c.fillRect(cx - 9, cy + 12, 18, 14); }
  else if (kind === 'grid') { c.lineWidth = 1; for (let i = 0; i <= 6; i++) { c.beginPath(); c.moveTo(x + 6 + i * (w - 12) / 6, y + 6); c.lineTo(x + 6 + i * (w - 12) / 6, y + h - 6); c.moveTo(x + 6, y + 6 + i * (h - 12) / 6); c.lineTo(x + w - 6, y + 6 + i * (h - 12) / 6); c.stroke(); } }
  c.restore();
}

function paintAtlas() {
  const cv = document.createElement('canvas'); cv.width = cv.height = AS;
  AX = cv.getContext('2d'); ax = ay = rowH = 0;
  AX.fillStyle = '#ffffff'; AX.fillRect(0, 0, AS, AS);
  const wc = cell('white', 8, 8, (c, w, h) => { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); });
  WU = (wc.u0 + wc.u1) / 2; WV = (wc.v0 + wc.v1) / 2;
  cell('wood', 128, 64, (c, w, h) => { // greyscale grain, streaks along the length (texture u)
    c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, w, h); const R = rng(11);
    for (let i = 0; i < 46; i++) { const y = R() * h; c.strokeStyle = `rgba(${R() < 0.5 ? '90,90,90' : '255,255,255'},${0.1 + R() * 0.18})`; c.lineWidth = 0.6 + R() * 1.6; c.beginPath(); c.moveTo(0, y); for (let x = 0; x <= w; x += 8) c.lineTo(x, y + Math.sin(x * 0.05 + i) * 1.6); c.stroke(); }
  });
  cell('pages', 32, 32, (c, w, h) => { c.fillStyle = '#f4f0e6'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(120,100,70,0.22)'; for (let y = 1; y < h; y += 2) c.fillRect(0, y, w, 1); });
  // spines: greyscale designs multiplied by the book colour
  for (let k = 0; k < 8; k++) cell('sp' + k, 32, 128, (c, w, h) => {
    const R = rng(100 + k); c.fillStyle = '#d4d4d4'; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.35)'; c.fillRect(0, 0, 3, h); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(w - 3, 0, 3, h);
    const title = Array.from({ length: 3 + (R() * 3 | 0) }, () => KANJI[R() * KANJI.length | 0]).join('');
    if (k === 0) { c.fillStyle = '#fff'; c.fillRect(0, 8, w, 2); c.fillRect(0, h - 12, w, 2); VT(c, title, w / 2, 16, 13, '#ffffff', { f: JP_SERIF }); }
    else if (k === 1) { c.fillStyle = '#3a3a3a'; c.fillRect(0, h - 26, w, 26); T(c, '◆', w / 2, h - 13, 10, '#e0e0e0'); VT(c, title, w / 2, 10, 13, '#2a2a2a'); }
    else if (k === 2) { c.fillStyle = '#f8f8f8'; c.fillRect(4, 16, w - 8, 66); VT(c, title.slice(0, 4), w / 2, 18, 13, '#222'); c.fillStyle = '#444'; c.fillRect(0, h - 10, w, 10); }
    else if (k === 3) { c.fillStyle = '#fff'; c.fillRect(0, 5, w, 1); c.fillRect(0, 8, w, 1); c.fillRect(0, h - 9, w, 1); c.fillRect(0, h - 6, w, 1); VT(c, title, w / 2, 18, 12, '#fafafa', { f: JP_SERIF }); }
    else if (k === 4) { VT(c, title, w / 2, 12, 13, '#1e1e1e', { f: JP_SERIF }); c.fillStyle = '#fff'; c.beginPath(); c.arc(w / 2, h - 12, 5, 0, 7); c.fill(); }
    else if (k === 5) { c.fillStyle = '#7a7a7a'; c.fillRect(0, h * 0.62, w, h * 0.38); VT(c, title.slice(0, 4), w / 2, 8, 12, '#ffffff'); T(c, '文庫', w / 2, h - 12, 9, '#f0f0f0'); }
    else if (k === 6) { for (let y = 0; y < h; y += 12) { c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(0, y, w, 5); } c.fillStyle = '#fff'; c.fillRect(3, 30, w - 6, 50); VT(c, title.slice(0, 4), w / 2, 32, 11, '#333'); }
    else { VT(c, title, w / 2, 14, 12, '#ffffff'); c.fillStyle = 'rgba(255,255,255,0.7)'; c.fillRect(6, h - 16, w - 12, 2); }
  });
  COVERS.forEach((cv2, i) => cell('cv' + i, 64, 96, (c, w, h) => {
    const [jp, en, au, bg, fg, pic] = cv2; c.fillStyle = bg; c.fillRect(0, 0, w, h);
    picture(c, pic, 0, h * 0.34, w, h * 0.46, fg, bg);
    T(c, jp, w / 2, 14, Math.min(12, 58 / jp.length * 1.25), fg, { f: JP_SERIF, max: w - 6 });
    T(c, en, w / 2, 27, 7, fg, { w: '600', max: w - 6 });
    T(c, au, w / 2, h - 9, 8, fg, { w: '600' });
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(0, 0, 2, h);
  }));
  MANGA.forEach((m, s) => cell('mg' + s, 256, 112, (c, w, h) => {
    const [title, col, acc] = m, N = 16, vw = w / N;
    for (let v = 0; v < N; v++) {
      const x = v * vw; c.fillStyle = col; c.fillRect(x, 0, vw, h);
      c.fillStyle = acc; c.fillRect(x, 4, vw, 4);
      c.fillStyle = '#fbfbf6'; c.fillRect(x + 1.5, 14, vw - 3, 62);
      VT(c, title.slice(0, 5), x + vw / 2, 15, 10.5, '#1a1a1a');
      c.fillStyle = acc; c.beginPath(); c.arc(x + vw / 2, h - 22, 6.2, 0, 7); c.fill();
      T(c, String(v + 1), x + vw / 2, h - 21.5, v + 1 > 9 ? 8 : 10, col === '#f2c21a' ? '#fff' : col);
      c.fillStyle = 'rgba(255,255,255,0.75)'; c.fillRect(x + 4, h - 9, vw - 8, 2);
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x + vw - 1, 0, 1, h); c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x, 0, 1, h);
    }
  }));
  MANGA.forEach((m, s) => cell('mc' + s, 64, 96, (c, w, h) => {
    const [title, col, acc] = m; c.fillStyle = '#f6f2ea'; c.fillRect(0, 0, w, h);
    c.fillStyle = col; c.fillRect(0, 0, w, 22); T(c, title, w / 2, 11, Math.min(11, 60 / title.length * 1.2), '#fff', { max: w - 4 });
    picture(c, ['hero', 'cat', 'stars', 'person', 'wave', 'bowl', 'moon', 'bowl'][s], 4, 24, w - 8, h - 40, col, '#f6f2ea');
    c.fillStyle = acc; c.beginPath(); c.arc(w - 10, h - 10, 7, 0, 7); c.fill(); T(c, '1', w - 10, h - 10, 9, col);
  }));
  MAGS.forEach((m, i) => cell('mz' + i, 84, 112, (c, w, h) => {
    const [mast, subt, bg, fg, pic] = m; c.fillStyle = bg; c.fillRect(0, 0, w, h);
    picture(c, pic, 6, 30, w - 12, h - 52, fg, bg);
    T(c, mast, w / 2, 14, Math.min(17, 160 / mast.length), fg, { max: w - 6 });
    T(c, subt, w / 2, 28, 7, fg, { w: '600', max: w - 8 });
    c.fillStyle = fg; c.fillRect(4, h - 20, w * 0.55, 2);
    T(c, '12月号', 6, h - 11, 8, fg, { a: 'left' }); T(c, '¥780', w - 6, h - 11, 8, fg, { a: 'right' });
  }));
  POPS.forEach((p, i) => cell('pop' + i, 112, 72, (c, w, h) => {
    const [jp, en, col] = p; c.fillStyle = '#fffdf4'; c.fillRect(0, 0, w, h);
    c.strokeStyle = col; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6);
    c.fillStyle = ['#f2d23a', '#8ad0f0', '#f0a8c0'][i % 3]; c.fillRect(w / 2 - 14, 0, 28, 7); // tape
    c.save(); c.translate(w / 2, h / 2); c.rotate((i % 2 ? -1 : 1) * 0.05);
    T(c, jp, 0, -9, 19, col, { f: HAND, max: w - 12 }); T(c, en, 0, 15, 11, '#333', { f: HAND, w: '600', max: w - 14 });
    c.strokeStyle = col; c.lineWidth = 1.5; c.beginPath(); c.moveTo(-40, 3); c.quadraticCurveTo(0, 7, 40, 2); c.stroke();
    c.restore(); T(c, '★', w - 14, h - 13, 10, col);
  }));
  CATS.forEach((k, i) => cell('cat' + i, 128, 32, (c, w, h) => {
    c.fillStyle = '#2a2018'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8a060'; c.fillRect(0, h - 2, w, 2);
    T(c, k[0], w * 0.36, h / 2, 17, '#f4ead4', { f: JP_SERIF }); T(c, k[1], w * 0.8, h / 2 + 1, 8, '#c8a060', { w: '600', max: w * 0.36 });
  }));
  cell('comics', 512, 64, (c, w, h) => {
    c.fillStyle = '#12100e'; c.fillRect(0, 0, w, h); c.fillStyle = '#e8b040'; c.fillRect(0, 4, w, 2); c.fillRect(0, h - 6, w, 2);
    T(c, 'コミック', 120, h / 2, 34, '#fff4dc'); T(c, 'COMICS', 270, h / 2 + 2, 22, '#e8b040', { w: '800' });
    c.fillStyle = '#d8262e'; rr(c, 340, 14, 160, 36, 6); c.fill(); T(c, '新刊入荷 NEW IN', 420, 32, 17, '#ffffff');
  });
  cell('cashier', 256, 64, (c, w, h) => {
    c.fillStyle = '#1e2a22'; c.fillRect(0, 0, w, h); c.strokeStyle = '#c8a060'; c.lineWidth = 2; c.strokeRect(4, 4, w - 8, h - 8);
    T(c, 'お会計', 86, h / 2, 26, '#f4ead4', { f: JP_SERIF }); T(c, 'CASHIER', 190, h / 2 + 1, 15, '#c8a060', { w: '700' });
  });
  cell('staff', 128, 40, (c, w, h) => { c.fillStyle = '#e8e8e2'; c.fillRect(0, 0, w, h); T(c, 'STAFF ONLY', w / 2, 13, 13, '#333', { w: '800' }); T(c, '関係者以外立入禁止', w / 2, 29, 10, '#a82a2a'); });
  cell('display', 96, 32, (c, w, h) => { c.fillStyle = '#06140c'; c.fillRect(0, 0, w, h); T(c, '¥1,540', w - 6, 12, 15, '#7dffb0', { a: 'right', f: 'monospace' }); T(c, 'ありがとうございました', w / 2, 25, 8, '#7dffb0', { max: w - 6 }); });
  const wrapCols = [['#c8a070', '#8a5a2a'], ['#f4f0e8', '#c8302a'], ['#1d2a48', '#e8c060']];
  wrapCols.forEach((wcol, i) => cell('wrap' + i, 64, 64, (c, w, h) => {
    c.fillStyle = wcol[0]; c.fillRect(0, 0, w, h); c.fillStyle = wcol[1];
    if (i === 0) { for (let y = 4; y < h; y += 16) for (let x = (y / 16 % 2) * 8 + 2; x < w; x += 16) { c.fillRect(x, y, 3, 10); c.beginPath(); c.moveTo(x, y + 10); c.lineTo(x + 1.5, y + 8); c.lineTo(x + 3, y + 10); c.fill(); } T(c, 'しおり', w / 2, h / 2, 9, wcol[1]); }
    else if (i === 1) { for (let k = 0; k < w; k += 8) { c.globalAlpha = 0.45; c.fillRect(k, 0, 4, h); c.fillRect(0, k, w, 4); } c.globalAlpha = 1; }
    else { for (let k = 0; k < 18; k++) T(c, '★', (k * 23) % w, (k * 37) % h, 7, wcol[1]); }
  }));
  cell('rug', 128, 64, (c, w, h) => {
    c.fillStyle = '#7a2a24'; c.fillRect(0, 0, w, h); c.strokeStyle = '#d8b878'; c.lineWidth = 3; c.strokeRect(5, 5, w - 10, h - 10);
    c.strokeStyle = '#1d2a48'; c.lineWidth = 2; c.strokeRect(11, 11, w - 22, h - 22);
    c.fillStyle = '#d8b878'; for (let k = 0; k < 5; k++) { const x = 24 + k * 20; c.beginPath(); c.moveTo(x, h / 2 - 9); c.lineTo(x + 8, h / 2); c.lineTo(x, h / 2 + 9); c.lineTo(x - 8, h / 2); c.fill(); }
  });
  cell('clock', 64, 64, (c, w, h) => {
    c.fillStyle = '#f6f2e8'; c.beginPath(); c.arc(32, 32, 30, 0, 7); c.fill(); c.strokeStyle = '#2a2018'; c.lineWidth = 3; c.stroke();
    for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; c.fillStyle = '#2a2018'; c.fillRect(32 + Math.sin(a) * 24 - 1, 32 - Math.cos(a) * 24 - 1, 2.5, 2.5); }
    c.strokeStyle = '#111'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + Math.sin(-0.5) * 14, 32 - Math.cos(-0.5) * 14); c.stroke();
    c.lineWidth = 1.6; c.beginPath(); c.moveTo(32, 32); c.lineTo(32 + Math.sin(2.1) * 21, 32 - Math.cos(2.1) * 21); c.stroke();
  });
  cell('cork', 160, 112, (c, w, h) => {
    c.fillStyle = '#b88a58'; c.fillRect(0, 0, w, h); const R = rng(77);
    for (let i = 0; i < 260; i++) { c.fillStyle = R() < 0.5 ? 'rgba(90,60,30,0.35)' : 'rgba(230,200,150,0.3)'; c.fillRect(R() * w, R() * h, 2, 2); }
    const fl = [['朗読会', '12/14 19:00', '#fff8e8', '#1d2a48'], ['古本買取', 'We buy books', '#f2d23a', '#1a1a1a'], ['読書会', '毎月第2土曜', '#e8f4ff', '#2a6ab0'], ['サイン会', '早瀬遼 先生', '#ffe8ee', '#c8302a'], ['ポイント2倍', '水曜日', '#e8ffe8', '#2a8a4a']];
    fl.forEach((f, k) => { const x = 8 + (k % 3) * 50, y = 8 + Math.floor(k / 3) * 52, rot = (R() - 0.5) * 0.12;
      c.save(); c.translate(x + 22, y + 22); c.rotate(rot); c.fillStyle = f[2]; c.fillRect(-22, -22, 44, 46);
      T(c, f[0], 0, -8, 10, f[3]); T(c, f[1], 0, 8, 7, '#333', { max: 40 }); c.fillStyle = '#d8262e'; c.beginPath(); c.arc(0, -19, 2.5, 0, 7); c.fill(); c.restore(); });
  });
  cell('poster', 112, 160, (c, w, h) => {
    c.fillStyle = '#1d2a48'; c.fillRect(0, 0, w, h); picture(c, 'moon', 0, 20, w, 70, '#f2d27a', '#1d2a48');
    T(c, '夜の朗読会', w / 2, 104, 17, '#f4ead4', { f: JP_SERIF }); T(c, 'READING NIGHT', w / 2, 121, 9, '#f2d27a', { w: '700' });
    T(c, '12.14 SAT 19:00', w / 2, 138, 10, '#ffffff', { w: '700' }); T(c, 'しおり書店 2F', w / 2, 151, 8, '#c8b890');
  });
  cell('aboard', 112, 144, (c, w, h) => {
    c.fillStyle = '#6a4a2a'; c.fillRect(0, 0, w, h); c.fillStyle = '#1e2a24'; c.fillRect(6, 6, w - 12, h - 12);
    T(c, '今月の新刊', w / 2, 26, 17, '#fffbe8', { f: HAND }); T(c, 'NEW THIS MONTH', w / 2, 44, 9, '#f2d23a', { f: HAND, w: '600' });
    c.strokeStyle = '#fffbe8'; c.lineWidth = 1; c.beginPath(); c.moveTo(16, 52); c.lineTo(w - 16, 52); c.stroke();
    ['夜の図書館', '七月の鯨', '最後の終電'].forEach((s, k) => T(c, '・' + s, 16, 68 + k * 17, 12, ['#fffbe8', '#ffc8d8', '#c8e8ff'][k], { f: HAND, a: 'left' }));
    T(c, '☕ ごゆっくり', w / 2, h - 18, 11, '#f2d23a', { f: HAND });
  });
  cell('spread', 128, 80, (c, w, h) => {
    c.fillStyle = '#fbfaf6'; c.fillRect(0, 0, w, h); c.fillStyle = '#d8d0c0'; c.fillRect(w / 2 - 1, 0, 2, h);
    c.fillStyle = '#e86a1a'; c.fillRect(6, 6, w / 2 - 14, 34); c.fillStyle = '#2a6ab0'; c.fillRect(w / 2 + 8, 30, w / 2 - 14, 30);
    c.fillStyle = '#888'; for (let k = 0; k < 6; k++) { c.fillRect(6, 46 + k * 5, w / 2 - 14, 1.5); c.fillRect(w / 2 + 8, 8 + k * 3.5, w / 2 - 14, 1.2); }
  });
  cell('opened', 128, 80, (c, w, h) => {
    c.fillStyle = '#f6f0e0'; c.fillRect(0, 0, w, h); c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(w / 2 - 3, 0, 6, h);
    c.fillStyle = '#555'; for (let col = 0; col < 9; col++) for (let k = 0; k < 11; k++) if ((col * 7 + k * 3) % 13) { c.fillRect(8 + col * 6 + (col > 4 ? 10 : 0), 8 + k * 6, 3, 4); }
  });
  cell('rackback', 512, 48, (c, w, h) => {
    c.fillStyle = '#2a2018'; c.fillRect(0, 0, w, h); c.fillStyle = '#c8a060'; c.fillRect(0, 3, w, 1.5); c.fillRect(0, h - 4.5, w, 1.5);
    T(c, 'しおり書店', 110, h / 2, 26, '#f4ead4', { f: JP_SERIF }); T(c, 'BOOKS · MAGAZINES · COMICS', 340, h / 2 + 1, 16, '#c8a060', { w: '700' });
  });
  cell('hours', 128, 64, (c, w, h) => {
    c.clearRect(0, 0, w, h); c.fillStyle = '#20180f'; c.fillRect(0, 0, w, h);
    T(c, 'しおり書店', w / 2, 13, 13, '#f4ead4', { f: JP_SERIF }); T(c, '営業時間', w / 2, 30, 10, '#ffffff'); T(c, '10:00 – 23:00', w / 2, 44, 12, '#f2d27a', { w: '700' }); T(c, '年中無休 OPEN DAILY', w / 2, 57, 7, '#c8b890');
  });
  cell('box', 64, 40, (c, w, h) => { c.fillStyle = '#c49a66'; c.fillRect(0, 0, w, h); c.fillStyle = '#8a6438'; c.fillRect(0, h / 2 - 2, w, 4); c.fillStyle = '#fff'; c.fillRect(10, 8, 30, 12); T(c, '在庫', 25, 14, 9, '#333'); });
  const HS = [['文芸・文庫', 'FICTION'], ['コミック', 'COMICS'], ['雑誌', 'MAGAZINES'], ['レジ', 'REGISTER']];
  HS.forEach((s, i) => cell('hang' + i, 192, 56, (c, w, h) => {
    c.fillStyle = '#f4ead4'; c.fillRect(0, 0, w, h); c.fillStyle = '#7a2a24'; c.fillRect(0, 0, 10, h); c.fillRect(w - 10, 0, 10, h);
    T(c, s[0], w / 2, 22, 22, '#2a2018', { f: JP_SERIF }); T(c, s[1], w / 2, 44, 11, '#7a2a24', { w: '700' });
  }));
  cell('slip', 16, 48, (c, w, h) => { c.fillStyle = '#fffdf2'; c.fillRect(0, 0, w, h); VT(c, '取置', w / 2, 4, 9, '#c8302a'); });
  ATLAS = new THREE.CanvasTexture(cv);
  ATLAS.colorSpace = THREE.SRGBColorSpace; ATLAS.anisotropy = 4;
}

// ═════════════════════════════════════ geometry buffers (mesh space) ═════════════════════════════════════
class GB {
  constructor() { this.p = []; this.n = []; this.t = []; this.c = []; this.i = []; this.vc = 0; }
  quad(a, b, c, d, n, uv, col) {
    const base = this.vc;
    for (const q of [a, b, c, d]) this.p.push(q[0], q[1], q[2]);
    for (let k = 0; k < 4; k++) { this.n.push(n[0], n[1], n[2]); this.c.push(col[0], col[1], col[2]); }
    this.t.push(...uv);
    this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.vc += 4;
  }
  tri(a, b, c, n, col) {
    const base = this.vc;
    for (const q of [a, b, c]) { this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]); this.c.push(col[0], col[1], col[2]); this.t.push(WU, WV); }
    this.i.push(base, base + 1, base + 2); this.vc += 3;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
  get tris() { return this.i.length / 3; }
}
const colCache = new Map();
function C(hex, k = 1) {
  const key = hex + '|' + k; let c = colCache.get(key);
  if (!c) { const q = new THREE.Color(hex); c = [Math.min(1, q.r * k), Math.min(1, q.g * k), Math.min(1, q.b * k)]; colCache.set(key, c); }
  return c;
}
const M = (u, y, v) => [-u, y, v];                     // local → mesh space
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const neg = a => [-a[0], -a[1], -a[2]];
const F = { PX: 1, NX: 2, PY: 4, NY: 8, PZ: 16, NZ: 32 };
const ALL = 63, NOBOT = 55, SHOWN = 1 | 2 | 4 | 16; // SHOWN: front, top, sides (books on a shelf)
function faceUV(cl, rot) {
  if (!cl) return [WU, WV, WU, WV, WU, WV, WU, WV];
  const { u0, u1, v0, v1 } = cl;
  return rot ? [u1, v0, u1, v1, u0, v1, u0, v0] : [u0, v0, u1, v0, u1, v1, u0, v1];
}
/** Core box in local space. c = centre [u, y, v]; az = local direction the "front" faces; ay = local up of the front.
 *  w along ax (viewer's right when looking at the front), h along ay, d along az.
 *  o: {faces, front, top, back, all (cells), rot (front uv turned 90°), topCol, frontCol, sideCol} */
function tbox(B, c, az, ay, w, h, d, col, o = {}) {
  const cm = M(c[0], c[1], c[2]);
  const Z = norm(M(az[0], az[1], az[2])), X = norm(cross(norm(M(ay[0], ay[1], ay[2])), Z)), Y = cross(Z, X);
  const hx = w / 2, hy = h / 2, hz = d / 2, faces = o.faces ?? ALL;
  const FD = [ // bit, normal, half, t1, e1, t2, e2, cell, colour
    [F.PZ, Z, hz, X, hx, Y, hy, o.front ?? o.all, o.frontCol, o.rot],
    [F.NZ, neg(Z), hz, neg(X), hx, Y, hy, o.back ?? o.all, null, false],
    [F.PX, X, hx, neg(Z), hz, Y, hy, o.all, o.pxCol ?? o.sideCol, false],
    [F.NX, neg(X), hx, Z, hz, Y, hy, o.all, o.sideCol, false],
    [F.PY, Y, hy, X, hx, neg(Z), hz, o.top ?? o.all, o.topCol, false],
    [F.NY, neg(Y), hy, X, hx, Z, hz, o.all, null, false],
  ];
  for (const [bit, n, hh, t1, e1, t2, e2, cl, fc, rot] of FD) {
    if (!(faces & bit)) continue;
    const fcen = add(cm, n, hh);
    const a = add(add(fcen, t1, -e1), t2, -e2), b = add(add(fcen, t1, e1), t2, -e2), cc = add(add(fcen, t1, e1), t2, e2), d2 = add(add(fcen, t1, -e1), t2, e2);
    B.quad(a, b, cc, d2, n, faceUV(cl, rot), fc || col);
  }
}
const UP = [0, 1, 0];
/** Axis-aligned box from local extents, front facing the door (-v). */
function abox(B, u0, u1, y0, y1, v0, v1, col, o = {}) {
  tbox(B, [(u0 + u1) / 2, (y0 + y1) / 2, (v0 + v1) / 2], [0, 0, -1], UP, u1 - u0, y1 - y0, v1 - v0, col, o);
}
/** Flat card/plane (front face only) at centre c facing local dir az, up ay. */
function card(B, c, az, ay, w, h, cl, col = C('#ffffff')) { tbox(B, c, az, ay, w, h, 0.004, col, { faces: F.PZ, front: cl }); }
/** Cylinder: base centre (local), axis (local), radii, length. o: {inner, capTop, capBot, cell, open} */
function cyl(B, base, axis, rT, rB, len, seg, col, o = {}) {
  const b = M(base[0], base[1], base[2]), A = norm(M(axis[0], axis[1], axis[2]));
  const ref = Math.abs(A[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const P1 = norm(cross(A, ref)), P2 = cross(A, P1), top = add(b, A, len), slope = (rB - rT) / len;
  const cl = o.cell;
  for (let i = 0; i < seg; i++) {
    const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
    const dir0 = add(add([0, 0, 0], P1, Math.cos(a0)), P2, Math.sin(a0)), dir1 = add(add([0, 0, 0], P1, Math.cos(a1)), P2, Math.sin(a1));
    const pb0 = add(b, dir0, rB), pb1 = add(b, dir1, rB), pt0 = add(top, dir0, rT), pt1 = add(top, dir1, rT);
    const dm = norm(add(dir0, dir1)), n = norm(add(dm, A, slope));
    const uv = cl ? [cl.u0 + (cl.u1 - cl.u0) * i / seg, cl.v0, cl.u0 + (cl.u1 - cl.u0) * (i + 1) / seg, cl.v0, cl.u0 + (cl.u1 - cl.u0) * (i + 1) / seg, cl.v1, cl.u0 + (cl.u1 - cl.u0) * i / seg, cl.v1] : faceUV(null);
    if (o.inner) B.quad(pb1, pb0, pt0, pt1, neg(n), uv, col);
    else B.quad(pb0, pb1, pt1, pt0, n, uv, col);
    if (o.capTop && rT > 0) B.tri(top, pt0, pt1, A, o.capCol || col);
    if (o.capBot && rB > 0) B.tri(b, pb1, pb0, neg(A), o.capCol || col);
  }
}

// ═════════════════════════════════════ room helpers ═════════════════════════════════════
let R = Math.random, HI = true, Hw = 3, V1 = 8, H = 3.2;
const _w = { x: 0, y: 0, z: 0 };
function solid(u0, u1, v0, v1, h) {
  const a = rooms.toWorld(ROOM, u0, v0, {}), b = rooms.toWorld(ROOM, u1, v1, {});
  COLS.push(layout.addBox(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z), h, 'furniture'));
}
function circle(u, v, r, h) { const p = rooms.toWorld(ROOM, u, v, _w); COLS.push(layout.addCircle(p.x, p.z, r, h, 'furniture')); }
/** World yaw of a local horizontal direction (du, dv). */
function yawOf(du, dv) { const o = rooms.toWorld(ROOM, 0, 0, {}), p = rooms.toWorld(ROOM, du, dv, {}); return Math.atan2(p.x - o.x, p.z - o.z); }
function person(u, v, du, dv, opts, coll = true) {
  const p = rooms.toWorld(ROOM, u, v, {});
  let h = null;
  try { h = peds.spawnStatic?.(p.x, p.z, yawOf(du, dv), { y: ROOM.y, ...opts }) || null; } catch (e) { h = null; }
  if (h) { PEOPLE.push(h); if (coll) COLS.push(layout.addCircle(p.x, p.z, 0.24, 1.7, 'static-ped')); }
  return h;
}
const vary = (hex, amt = 0.08) => C(hex, 1 + (R() - 0.5) * 2 * amt);

const HARD = ['#6b1e22', '#1f2f4a', '#2c4a34', '#1a1a1c', '#8a6a2a', '#e8e2d0', '#5a3a2a', '#3a5a6a', '#7a2a4a', '#c8b890', '#2a2a3a', '#9a3a20', '#44506a', '#b84a2a', '#d8d0b8', '#f0ece0', '#2a4a5a'];
const RUNS = ['#e8dcc0', '#2a6ab0', '#c8302a', '#e8c020', '#1f8a5c', '#f4f2ea', '#e88aa8', '#6a4aa0', '#3a3a3a', '#d86a2a', '#8ab8d8', '#a8c87a'];
const PAGE = C('#efe6cc');

/** Fill one shelf with books. Shelf frame: origin o (local [u, y, v] at the left end, on the shelf surface, at the front
 *  edge), along = local unit dir to the viewer's right, out = local unit dir toward the viewer. len = usable length,
 *  gap = clear height, depth = shelf depth. */
function fillShelf(B, o, along, out, len, gap, depth, style = 'mixed') {
  const pt = (x, y, z) => [o[0] + along[0] * x - out[0] * z, o[1] + y, o[2] + along[2] * x - out[2] * z]; // z = depth back from the front
  let x = 0.004, guard = 0;
  const maxH = gap - 0.02;
  while (x < len - 0.02 && guard++ < 400) {
    const r = R(), left = len - x;
    if (style === 'top' && R() < 0.35 && left > 0.4) { // stock boxes on the top shelf
      const bw = 0.32 + R() * 0.12, bh = Math.min(maxH, 0.22 + R() * 0.08);
      tbox(B, pt(x + bw / 2, bh / 2, 0.02 + depth * 0.45), out, UP, bw, bh, Math.min(0.3, depth - 0.03), C('#c49a66', 0.9 + R() * 0.15), { front: CL.box, faces: SHOWN, topCol: C('#b88c5a') });
      x += bw + 0.01; continue;
    }
    if (r < 0.06 && left > 0.16 && maxH > 0.2) { // face-out book
      const i = R() * COVERS.length | 0, w = 0.13 + R() * 0.02, h = Math.min(maxH - 0.01, 0.19 + R() * 0.02), tilt = 0.12;
      const ayv = [out[0] * -Math.sin(tilt), Math.cos(tilt), out[2] * -Math.sin(tilt)];
      tbox(B, pt(x + w / 2 + 0.005, h / 2 * Math.cos(tilt), 0.03 + h / 2 * Math.sin(tilt)), out, ayv, w, h, 0.022, C('#ffffff'), { front: CL['cv' + i], faces: SHOWN | F.NZ, sideCol: PAGE, topCol: PAGE });
      x += w + 0.015; continue;
    }
    if (r < 0.11 && left > 0.3) { // lying stack
      const n = 2 + (R() * 3 | 0), bw = 0.19 + R() * 0.07; let y = 0;
      for (let k = 0; k < n; k++) {
        const t = 0.018 + R() * 0.03, bl = bw - R() * 0.03, col = vary(HARD[R() * HARD.length | 0], 0.1);
        if (y + t > maxH) break;
        tbox(B, pt(x + bw / 2 + (R() - 0.5) * 0.01, y + t / 2, 0.012 + 0.08), out, UP, bl, t, 0.15 + R() * 0.03, col, { front: CL['sp' + (R() * 8 | 0)], rot: true, faces: SHOWN, topCol: col, sideCol: PAGE });
        y += t;
      }
      x += bw + 0.01; continue;
    }
    // a run of books: sides between neighbours of a run are hidden, so only the run's two ends get side faces
    const isRun = style === 'bunko' ? R() < 0.85 : R() < 0.5;
    const n = isRun ? 4 + (R() * 11 | 0) : 2 + (R() * 6 | 0);
    const runCol = RUNS[R() * RUNS.length | 0], runSp = R() * 8 | 0;
    const runH = Math.min(maxH, style === 'bunko' ? 0.152 + R() * 0.03 : 0.17 + R() * 0.1), runD = 0.105 + R() * 0.06, setback = 0.004 + R() * 0.02;
    const ts = [];
    let sum = 0;
    for (let k = 0; k < n; k++) { const t = isRun ? 0.013 + R() * 0.018 : 0.02 + R() * 0.034; if (x + sum + t > len - 0.004) break; ts.push(t); sum += t + 0.0006; }
    let open = true; // the previous book's side is not covering this one's left side
    for (let k = 0; k < ts.length; k++) {
      const t = ts[k], last = k === ts.length - 1;
      const h = isRun ? runH + (R() - 0.5) * 0.004 : Math.min(maxH, 0.17 + R() * 0.13);
      const d = isRun ? runD : Math.min(depth - 0.02, 0.14 + R() * 0.09);
      const col = isRun ? vary(runCol, 0.06) : vary(HARD[R() * HARD.length | 0], 0.1);
      const sp = isRun ? runSp : (R() * 8 | 0), sb = isRun ? setback + R() * 0.003 : 0.004 + R() * 0.025;
      const gapAfter = !last && R() < 0.06;
      const faces = F.PZ | F.PY | (open || !isRun ? F.NX : 0) | (last || gapAfter || !isRun ? F.PX : 0);
      tbox(B, pt(x + t / 2, h / 2, sb + d / 2), out, UP, t, h, d, col, { front: CL['sp' + sp], faces, topCol: PAGE });
      x += t + (gapAfter ? 0.004 : 0.0006); open = gapAfter;
    }
    if (R() < 0.12 && len - x > 0.08 && len - x < 0.5) { // a leaning book in the gap at the end of a run
      const t = 0.022 + R() * 0.02, h = Math.min(maxH, 0.2 + R() * 0.07), a = 0.18 + R() * 0.22, col = vary(HARD[R() * HARD.length | 0]);
      const xp = x + h * Math.sin(a) + 0.002;
      if (xp + t * Math.cos(a) < len - 0.01) {
        // top leans toward -along (onto the previous book)
        const ayv = [along[0] * -Math.sin(a), Math.cos(a), along[2] * -Math.sin(a)];
        const cx = xp + (t / 2) * Math.cos(a) - (h / 2) * Math.sin(a), cy = (t / 2) * Math.sin(a) + (h / 2) * Math.cos(a);
        tbox(B, pt(cx, cy, 0.02 + 0.08), out, ayv, t, h, 0.16, col, { front: CL['sp' + (R() * 8 | 0)], faces: SHOWN, topCol: PAGE });
        x = xp + t * Math.cos(a) + 0.04;
      }
    }
  }
}

/** A wall bookcase: runs along `along` from local point p0 (left end, floor, at the BACK of the case), `out` = into the room.
 *  len, depth, height; bays ~0.9 m; returns nothing. */
function bookcase(B, p0, along, out, len, depth, height, cats, opts = {}) {
  const wood = C(opts.wood || '#8a5e38'), dark = C('#2a1c12'), woodCell = CL.wood;
  const P = (x, y, z) => [p0[0] + along[0] * x + out[0] * z, y, p0[2] + along[2] * x + out[2] * z];
  const nb = Math.max(1, Math.round(len / 0.92)), bw = len / nb, plinth = 0.1, topY = height - (opts.cornice ?? 0.16);
  const nShelf = Math.max(3, Math.round((topY - plinth) / (opts.pitch || 0.33))), pitch = (topY - plinth) / nShelf;
  // back panel (dark), plinth, cornice, uprights, shelves
  tbox(B, P(len / 2, height / 2, 0.01), out, UP, len, height, 0.02, dark, { faces: F.PZ });
  tbox(B, P(len / 2, plinth / 2, depth - 0.03), out, UP, len, plinth, 0.02, wood, { faces: F.PZ | F.PY, all: woodCell });
  tbox(B, P(len / 2, (topY + height) / 2, depth / 2), out, UP, len + 0.02, height - topY, depth + 0.02, wood, { faces: F.PZ | F.NY | F.PX | F.NX, all: woodCell });
  for (let b = 0; b <= nb; b++) tbox(B, P(b * bw, (plinth + topY) / 2, depth / 2), out, UP, 0.024, topY - plinth, depth, C(opts.wood || '#8a5e38', 0.92), { faces: F.PZ | F.PX | F.NX, all: woodCell });
  for (let s = 0; s <= nShelf; s++) {
    const y = plinth + s * pitch;
    if (s < nShelf) tbox(B, P(len / 2, y - 0.011, depth / 2), out, UP, len, 0.022, depth, wood, { faces: F.PZ | F.PY | (s ? F.NY : 0), all: woodCell });
  }
  // books
  for (let b = 0; b < nb; b++) {
    for (let s = 0; s < nShelf; s++) {
      const y = plinth + s * pitch, style = s === nShelf - 1 && nShelf > 6 ? 'top' : (opts.style || (R() < 0.4 ? 'bunko' : 'mixed'));
      const o = P(b * bw + 0.012, y, depth);
      if (opts.skip && opts.skip(b, s)) continue;
      fillShelf(B, [o[0], y, o[2]], along, out, bw - 0.024, pitch - 0.022, depth - 0.02, style);
    }
    // category header on the cornice
    if (cats) card(B, P(b * bw + bw / 2, (topY + height) / 2, depth + 0.012), out, UP, Math.min(0.6, bw - 0.12), Math.min(0.15, (height - topY) * 0.8), CL['cat' + cats[b % cats.length]]);
  }
  return { nb, bw, pitch, plinth, topY, nShelf, P };
}

// ═════════════════════════════════════ the room ═════════════════════════════════════
function build(room) {
  const sh = room.shell || {}, bb = rooms.bounds(room);
  Hw = sh.Hw ?? Math.min(-bb.u0, bb.u1); V1 = sh.v1 ?? bb.v1; H = room.h || 3;
  const gv = rooms.DOOR.glassV;
  const B = new GB(), Gl = new GB(), Fan = new GB();
  const theta = rooms.yawIn(room);
  const wood = '#8a5e38', darkWood = '#4a3020';

  // ── layout numbers (all local) ──
  const shelfD = 0.34, uL = -Hw + shelfD;            // left wall case face
  const cU0 = Hw - 1.65, cU1 = Hw - 1.05, cV0 = 1.55, cV1 = 3.4;  // till counter
  const backD = 0.27, vB = V1 - backD;                // manga wall face
  const uc = (uL + cU0) / 2;                          // centre line of the free floor
  const tV0 = 2.05, tV1 = 2.95, tW = Math.min(1.5, (cU0 - uL) - 2.5);  // new releases table
  const iV0 = 3.75, iV1 = Math.min(V1 - 1.45, iV0 + 4.2), iW = 0.66; // island
  const hasIsland = iV1 - iV0 >= 1.2;
  const rackU1 = -1.1, rackV1 = 0.72, frontV = gv + 0.13; // keep clear of the sliding leaves (v ≈ 0.17–0.21)                 // magazine rack (by the window, left)
  const rV0 = cV1 + 0.45;                             // right wall case starts behind the till

  // ── floor: rug inside the door, runner in front of the counter ──
  card(B, [0, 0.016, 1.0], [0, 1, 0], [0, 0, 1], 1.3, 1.1, CL.rug);
  // ── ceiling: beams, duct, sprinklers ──
  const beamVs = [V1 * 0.28, V1 * 0.52, V1 * 0.76];
  for (const bv of beamVs) abox(B, uL, Hw - shelfD, H - 0.17, H, bv - 0.08, bv + 0.08, C(darkWood), { faces: F.NY | F.PZ | F.NZ, all: CL.wood });
  const ductU = Hw - 0.85, ductY = H - 0.36;
  cyl(B, [ductU, ductY, 0.45], [0, 0, 1], 0.14, 0.14, V1 - 0.45, 12, C('#b8bcc0'), { capBot: true });
  for (let v = 1.2; v < V1 - 0.4; v += 1.1) cyl(B, [ductU, ductY, v], [0, 0, 1], 0.147, 0.147, 0.03, 12, C('#8a8e92'), {});
  for (const dv of [1.7, V1 - 1.6]) { abox(B, ductU - 0.16, ductU + 0.16, ductY - 0.2, ductY - 0.12, dv - 0.16, dv + 0.16, C('#d8dcdc'), { faces: ALL }); abox(B, ductU - 0.13, ductU + 0.13, ductY - 0.201, ductY - 0.2, dv - 0.13, dv + 0.13, C('#3a3e40'), { faces: F.NY }); }
  if (HI) for (const [su, sv] of [[uc, 1.6], [uc, V1 * 0.64], [Hw - 2.2, V1 * 0.4], [-Hw + 1.2, V1 * 0.88]]) cyl(B, [su, H - 0.06, sv], [0, 1, 0], 0.03, 0.02, 0.06, 8, C('#d8d8d0'), { capBot: true });

  // ── left wall: floor-to-ceiling bookcase ──
  const lv0 = rackV1 + 0.1, lLen = vB - lv0;
  bookcase(B, [-Hw, 0, lv0], [0, 0, 1], [1, 0, 0], lLen, shelfD, H - 0.02, [0, 1, 0, 2, 7, 11, 5, 6, 3]);
  solid(-Hw, uL, lv0, V1, H);
  // rolling ladder on a rail
  const railY = H - 0.42, ladV = hasIsland ? Math.min(iV0 + 0.9, vB - 0.6) : Math.max(lv0 + 2.5, vB - 1.2);
  cyl(B, [uL + 0.06, railY, lv0 + 0.1], [0, 0, 1], 0.016, 0.016, lLen - 0.2, 8, C('#c8a050'));
  for (let v = lv0 + 0.3; v < vB - 0.1; v += 1.5) abox(B, uL, uL + 0.07, railY - 0.02, railY + 0.02, v - 0.01, v + 0.01, C('#a88038'));
  {
    const footU = uL + 0.55, topU = uL + 0.08, len = Math.hypot(footU - topU, railY), dir = [(topU - footU) / len, railY / len, 0];
    for (const dv of [-0.22, 0.22]) {
      tbox(B, [(footU + topU) / 2, railY / 2, ladV + dv], [0, 0, -1], dir, 0.03, len, 0.06, C('#6a4428'), { all: CL.wood });
      cyl(B, [footU, 0.04, ladV + dv], [0, 0, 1], 0.035, 0.035, 0.03, 8, C('#222'));
    }
    for (let k = 1; k * 0.27 < railY - 0.1; k++) { const t = k * 0.27 / railY; cyl(B, [footU + (topU - footU) * t, railY * t, ladV - 0.21], [0, 0, 1], 0.013, 0.013, 0.42, 6, C('#7a5030')); }
    abox(B, topU - 0.03, topU + 0.05, railY - 0.06, railY + 0.03, ladV - 0.24, ladV + 0.24, C('#b08840'), { faces: ALL });
    solid(uL, footU + 0.08, ladV - 0.27, ladV + 0.27, 2.2);
  }

  // ── magazine rack against the window (left of the door), covers facing in ──
  {
    const u0 = -Hw + 0.02, u1 = rackU1, len = u1 - u0, v0 = frontV;
    abox(B, u0, u1, 0, 0.36, v0, rackV1, C(darkWood), { faces: ALL ^ F.NY, all: CL.wood });
    abox(B, u0, u1, 0.36, 1.28, v0, v0 + 0.04, C(darkWood), { faces: ALL ^ F.NY, all: CL.wood });               // back board
    card(B, [(u0 + u1) / 2, 1.18, v0 - 0.003], [0, 0, -1], UP, Math.min(len - 0.1, 1.9), Math.min(0.17, (len - 0.1) / 10.6), CL.rackback); // printed back (street side)
    abox(B, u0, u0 + 0.03, 0.36, 1.2, v0, rackV1, C(darkWood), { all: CL.wood }); abox(B, u1 - 0.03, u1, 0.36, 1.2, v0, rackV1, C(darkWood), { all: CL.wood });
    card(B, [(u0 + u1) / 2, 1.235, v0 + 0.043], [0, 0, 1], UP, Math.min(0.9, len * 0.5), 0.085, CL.hang2);
    // bundled back issues on the low shelf front
    for (let x = u0 + 0.06; x < u1 - 0.3; x += 0.31) abox(B, x, x + 0.27, 0.36, 0.36 + 0.03 + R() * 0.05, rackV1 - 0.32, rackV1 - 0.02, vary('#e8e4dc', 0.05), { faces: F.PZ | F.PY | F.PX | F.NX, top: CL['mz' + (R() * 12 | 0)] });
    const tiers = [[0.42, rackV1 - 0.08], [0.72, rackV1 - 0.22], [1.0, rackV1 - 0.36]];
    let mi = 0;
    tiers.forEach(([ty, tv], ti) => {
      if (tv < v0 + 0.08) return;
      abox(B, u0 + 0.03, u1 - 0.03, ty - 0.02, ty, tv - 0.1, tv + 0.06, C(wood), { all: CL.wood });
      abox(B, u0 + 0.03, u1 - 0.03, ty, ty + 0.04, tv + 0.05, tv + 0.065, C('#c8a050'), { faces: F.PZ | F.NZ | F.PY });
      const tilt = 0.3;
      for (let x = u0 + 0.06 + (ti % 2) * 0.05; x < u1 - 0.24; x += 0.2) {
        const i = (mi++ * 5 + ti * 3) % MAGS.length, w = 0.21, h = 0.28;
        // magazine leans back (top toward -v... away from the reader = toward the window)
        const yy = ty + 0.004 + h / 2 * Math.cos(tilt), vv = tv + 0.045 - h / 2 * Math.sin(tilt) - (mi % 2) * 0.006;
        tbox(B, [x + w / 2, yy, vv], [0, Math.sin(tilt), Math.cos(tilt)], [0, Math.cos(tilt), -Math.sin(tilt)], w, h, 0.006, C('#ffffff'), { front: CL['mz' + i], faces: F.PZ | F.PY | F.PX });
      }
    });
    solid(-Hw, u1, gv, rackV1, 1.25);
  }

  // ── window display (right of the door): low plinth, books facing the street, chalk A-board ──
  {
    const u0 = 1.15, u1 = Hw - 0.1, v0 = frontV, v1 = 0.86;
    if (u1 - u0 > 0.6) {
      abox(B, u0, u1, 0, 0.42, v0, v1, C('#3a2418'), { faces: ALL ^ F.NY, all: CL.wood });
      abox(B, u0 + 0.02, u1 - 0.02, 0.42, 0.43, v0 + 0.02, v1 - 0.02, C('#7a2a24'), { faces: F.PY });
      const n = Math.max(1, Math.floor((u1 - u0 - 0.6) / 0.34));
      for (let k = 0; k < n; k++) {
        const x = u0 + 0.62 + k * 0.34, i = (k * 4 + 1) % COVERS.length, tilt = 0.2;
        abox(B, x - 0.07, x + 0.07, 0.43, 0.45, 0.4, 0.48, C('#c8a050'));
        tbox(B, [x, 0.43 + 0.1, 0.46], [0, Math.sin(tilt), -Math.cos(tilt)], [0, Math.cos(tilt), Math.sin(tilt)], 0.13, 0.19, 0.022, C('#ffffff'), { front: CL['cv' + i], back: null, faces: F.PZ | F.NZ | F.PY | F.PX | F.NX, sideCol: PAGE });
        for (let s = 0; s < 3; s++) abox(B, x - 0.065, x + 0.065, 0.43 + s * 0.025, 0.43 + (s + 1) * 0.025, 0.6, 0.79, C('#ffffff'), { faces: ALL ^ F.NY, top: CL['cv' + ((i + 5) % 12)], all: null, topCol: C('#ffffff'), frontCol: PAGE });
      }
      // A-board facing the street, standing on the plinth at the left end
      const ax0 = u0 + 0.3, tl = 0.18;
      tbox(B, [ax0, 0.43 + 0.36, 0.52], [0, Math.sin(tl), -Math.cos(tl)], [0, Math.cos(tl), Math.sin(tl)], 0.44, 0.72, 0.02, C('#ffffff'), { front: CL.aboard, faces: F.PZ | F.NZ | F.PX | F.NX | F.PY, all: null, back: null, sideCol: C('#6a4a2a') });
      solid(u0, Hw, gv, v1, 0.45);
    }
  }
  // hours decal on the inside of the left glass pane, readable from the street
  if (HI) card(B, [-1.45, 1.45, gv + 0.022], [0, 0, -1], UP, 0.36, 0.18, CL.hours);

  // ── till counter (right), back cabinet, wrapping paper, bell ──
  {
    const top = 0.95;
    abox(B, cU0, cU1, 0, top - 0.04, cV0, cV1, C(darkWood), { faces: ALL ^ F.NY, all: CL.wood });
    for (let v = cV0 + 0.12; v < cV1 - 0.2; v += 0.46) abox(B, cU0 - 0.012, cU0, 0.12, top - 0.14, v, v + 0.36, C('#5a3a26'), { faces: F.PZ | F.NZ | F.NX | F.PY, all: CL.wood }); // panels
    abox(B, cU0 - 0.03, cU1 + 0.02, top - 0.04, top, cV0 - 0.03, cV1 + 0.03, C('#a87a4a'), { faces: ALL, all: CL.wood });
    abox(B, cU1, Hw - 0.42, 0, top, cV0, cV0 + 0.05, C(darkWood), { faces: ALL ^ F.NY, all: CL.wood });            // front return
    abox(B, cU1, Hw - 0.42, top - 0.05, top - 0.01, cV1 - 0.04, cV1, C('#6a4428'), { faces: ALL, all: CL.wood });  // flap
    abox(B, cU1 + 0.02, cU1 + 0.05, 0, top - 0.05, cV1 - 0.04, cV1, C('#6a4428')); abox(B, Hw - 0.47, Hw - 0.44, 0, top - 0.05, cV1 - 0.04, cV1, C('#6a4428'));
    // register + customer display (glow) facing the shop
    const rv = cV0 + 0.85;
    abox(B, cU0 + 0.12, cU0 + 0.44, top, top + 0.1, rv - 0.17, rv + 0.17, C('#2a2c30'), { faces: ALL ^ F.NY });
    tbox(B, [cU0 + 0.3, top + 0.13, rv], [-0.94, 0.34, 0], UP, 0.3, 0.06, 0.25, C('#3a3c40'), { faces: ALL });   // keypad slope
    cyl(B, [cU0 + 0.16, top + 0.1, rv + 0.12], [0, 1, 0], 0.012, 0.012, 0.2, 6, C('#2a2c30'));
    abox(B, cU0 + 0.135, cU0 + 0.17, top + 0.28, top + 0.36, rv + 0.03, rv + 0.21, C('#1a1c1e'), { faces: ALL });
    tbox(Gl, [cU0 + 0.133, top + 0.32, rv + 0.12], [-1, 0, 0], UP, 0.16, 0.055, 0.002, C('#ffffff'), { faces: F.PZ, front: CL.display });
    abox(B, cU0 + 0.08, cU0 + 0.16, top, top + 0.025, rv - 0.42, rv - 0.3, C('#1a1a1a'), { faces: ALL ^ F.NY }); // card terminal
    // the bell (brass dome on a base)
    const bu = cU0 + 0.1, bv = cV0 + 0.25;
    cyl(B, [bu, top, bv], [0, 1, 0], 0.045, 0.048, 0.012, 14, C('#3a2a1a'), { capTop: true });
    cyl(B, [bu, top + 0.012, bv], [0, 1, 0], 0.012, 0.04, 0.034, 14, C('#d8b050'), {});
    cyl(B, [bu, top + 0.046, bv], [0, 1, 0], 0.004, 0.012, 0.008, 10, C('#e8c868'), {});
    cyl(B, [bu, top + 0.054, bv], [0, 1, 0], 0.006, 0.006, 0.016, 8, C('#c8a040'), { capTop: true });
    // folded paper book covers + bookmarks + gift parcels
    for (let k = 0; k < 6; k++) abox(B, cU0 + 0.3, cU0 + 0.48, top + k * 0.004, top + (k + 1) * 0.004, cV1 - 0.42 + k * 0.002, cV1 - 0.16 + k * 0.002, C('#ffffff'), { faces: F.PY | F.NX | F.PZ, top: CL.wrap0, all: null });
    if (HI) {
      tbox(B, [cU0 + 0.05, top + 0.09, cV1 - 0.28], [-1, 0, 0], [0.12, 1, 0], 0.17, 0.11, 0.004, C('#ffffff'), { faces: F.PZ, front: CL.pop6 });
      for (const [gu, gv2, wi] of [[cU0 + 0.33, cV0 + 0.32, 1], [cU0 + 0.42, cV0 + 0.3, 2]]) {
        const h = 0.05 + wi * 0.01; abox(B, gu - 0.08, gu + 0.08, top, top + h, gv2 - 0.11, gv2 + 0.11, C('#ffffff'), { faces: ALL ^ F.NY, all: CL['wrap' + wi] });
        abox(B, gu - 0.082, gu + 0.082, top, top + h + 0.002, gv2 - 0.012, gv2 + 0.012, C('#c8302a'), { faces: ALL ^ F.NY }); abox(B, gu - 0.012, gu + 0.012, top, top + h + 0.003, gv2 - 0.112, gv2 + 0.112, C('#c8302a'), { faces: ALL ^ F.NY });
      }
      cyl(B, [cU0 + 0.5, top, cV0 + 1.5], [0, 1, 0], 0.035, 0.03, 0.1, 10, C('#2a5a8a'), { capTop: true, capCol: C('#222') });  // pen cup
      for (let k = 0; k < 3; k++) cyl(B, [cU0 + 0.49 + k * 0.01, top + 0.1, cV0 + 1.5 + (k - 1) * 0.012], [0.1 * (k - 1), 1, 0.1], 0.004, 0.004, 0.06, 5, C(['#c8302a', '#222', '#2a6ab0'][k]));
    }
    // back cabinet + shelf of reserved orders + wrapping rolls on the wall
    abox(B, Hw - 0.42, Hw, 0, 0.88, cV0 - 0.25, cV1 + 0.3, C(wood), { faces: ALL ^ F.NY, all: CL.wood });
    for (let v = cV0 - 0.2; v < cV1 + 0.2; v += 0.5) abox(B, Hw - 0.43, Hw - 0.42, 0.1, 0.8, v, v + 0.44, C('#6a4428'), { faces: F.NX });
    for (let k = 0; k < 8; k++) abox(B, Hw - 0.38, Hw - 0.06, 0.88 + k * 0.003, 0.88 + (k + 1) * 0.003, cV0 + 0.4, cV0 + 0.75, C(k % 2 ? '#c8a070' : '#b89060'), { faces: F.PY | F.NX }); // paper bags
    const sy = 1.62;
    abox(B, Hw - 0.26, Hw, sy - 0.02, sy, cV0 - 0.1, cV1 + 0.2, C(wood), { faces: ALL, all: CL.wood });
    fillShelf(B, [Hw - 0.25, sy, cV0], [0, 0, 1], [-1, 0, 0], Math.min(1.1, cV1 - cV0 - 0.3), 0.3, 0.24, 'mixed');
    if (HI) for (let k = 0; k < 7; k++) card(B, [Hw - 0.262, sy + 0.2, cV0 + 0.08 + k * 0.15], [-1, 0, 0], UP, 0.022, 0.07, CL.slip);
    const wy = 1.24, wv0 = cV0 + 0.95, wv1 = Math.min(cV1 + 0.2, wv0 + 1.0);
    for (const bv of [wv0, wv1]) abox(B, Hw - 0.2, Hw, wy - 0.06, wy + 0.06, bv - 0.015, bv + 0.015, C('#3a3a3a'), { faces: ALL });
    cyl(B, [Hw - 0.15, wy, wv0], [0, 0, 1], 0.008, 0.008, wv1 - wv0, 6, C('#888'));
    const rl = (wv1 - wv0 - 0.06) / 3;
    for (let k = 0; k < 3; k++) {
      const v0 = wv0 + 0.03 + k * rl;
      cyl(B, [Hw - 0.15, wy, v0], [0, 0, 1], 0.055, 0.055, rl - 0.01, 14, C('#ffffff'), { cell: CL['wrap' + k], capTop: true, capBot: true, capCol: C('#e8e0d0') });
      card(B, [Hw - 0.205, wy - 0.17, v0 + (rl - 0.01) / 2], [-1, 0, 0], UP, rl - 0.012, 0.3, CL['wrap' + k]);  // hanging sheet
    }
    abox(B, Hw - 0.23, Hw - 0.2, wy - 0.34, wy - 0.31, wv0, wv1, C('#9a9a9a'), { faces: ALL });           // cutter bar
    // wall clock above, cork board by the window
    cyl(B, [Hw - 0.02, 2.25, cV0 + 0.55], [-1, 0, 0], 0.17, 0.17, 0.04, 20, C('#2a2018'), {});
    card(B, [Hw - 0.065, 2.25, cV0 + 0.55], [-1, 0, 0], UP, 0.31, 0.31, CL.clock);
    if (HI) { abox(B, Hw - 0.03, Hw, 1.32, 2.12, gv + 0.35, gv + 1.15, C('#6a4428'), { faces: F.NX }); card(B, [Hw - 0.032, 1.72, gv + 0.75], [-1, 0, 0], UP, 0.76, 0.54, CL.cork); }
    // hanging REGISTER sign over the counter
    hangSign(B, cU0 + 0.3, 2.42, (cV0 + cV1) / 2, [-1, 0, 0], 0.62, 0.18, CL.hang3);
    solid(cU0 - 0.03, cU1, cV0 - 0.03, cV1 + 0.03, 0.95);
    solid(cU1, Hw - 0.42, cV0, cV0 + 0.05, 0.95);
    solid(cU1, Hw - 0.42, cV1 - 0.04, cV1, 0.95);
    solid(Hw - 0.42, Hw, cV0 - 0.25, cV1 + 0.3, 0.9);
  }

  // ── right wall bookcase behind the till ──
  if (V1 - rV0 > 1.2) {
    const len = V1 - rV0 - 0.02;
    bookcase(B, [Hw, 0, V1 - 0.02], [0, 0, -1], [-1, 0, 0], len, shelfD, H - 0.02, [10, 4, 3, 9, 8, 5]);
    solid(Hw - shelfD, Hw, rV0, V1, H);
  }

  // ── back wall: the manga wall ──
  const mU0 = uL, mU1 = Hw - 1.5;
  {
    const len = mU1 - mU0, P = (x, y, z) => [mU0 + x, y, V1 - z];
    const plinth = 0.1, headY = H - 0.42, pitch = 0.232, nS = Math.max(4, Math.floor((headY - plinth) / pitch));
    const top = plinth + nS * pitch;
    tbox(B, P(len / 2, H / 2, 0.012), [0, 0, -1], UP, len, H, 0.02, C('#241810'), { faces: F.PZ });
    abox(B, mU0, mU1, 0, plinth, vB + 0.03, vB + 0.05, C(wood), { faces: F.PZ | F.PY, all: CL.wood });
    abox(B, mU0, mU1, top, H, vB - 0.01, V1, C('#2a1c12'), { faces: F.PZ | F.NY });
    card(B, [(mU0 + mU1) / 2, (top + H) / 2, vB - 0.016], [0, 0, -1], UP, Math.min(len - 0.2, (H - top - 0.06) * 8), Math.min(H - top - 0.06, (len - 0.2) / 8), CL.comics);
    const nb = Math.max(1, Math.round(len / 0.9)), bw = len / nb;
    for (let b = 0; b <= nb; b++) abox(B, mU0 + b * bw - 0.012, mU0 + b * bw + 0.012, plinth, top, vB, V1, C(wood, 0.92), { faces: F.PZ | F.PX | F.NX, all: CL.wood });
    for (let s = 0; s < nS; s++) {
      const y = plinth + s * pitch;
      abox(B, mU0, mU1, y - 0.02, y, vB, V1, C(wood), { faces: F.PZ | F.PY | (s ? F.NY : 0), all: CL.wood });
      for (let b = 0; b < nb; b++) {
        let x = b * bw + 0.016, end = (b + 1) * bw - 0.016, ser = (b * 3 + s * 5) % MANGA.length, guard = 0;
        const faceShelf = s === 3 && (b % 2 === 0);
        while (x < end - 0.04 && guard++ < 40) {
          if (faceShelf && guard <= 2) { // face-out first volumes with a hand-written card
            const w = 0.128, h = 0.182; if (x + w > end) break;
            tbox(B, [mU0 + x + w / 2, y + h / 2 * 0.99, vB + 0.05], [0, 0.1, -1], UP, w, h, 0.016, C('#ffffff'), { front: CL['mc' + ser], faces: SHOWN, sideCol: PAGE, topCol: PAGE });
            if (guard === 1 && HI) tbox(B, [mU0 + x + w / 2, y - 0.05, vB - 0.006], [0, 0, -1], [0.06, 1, 0], 0.11, 0.07, 0.003, C('#ffffff'), { faces: F.PZ, front: CL['pop' + [4, 7, 1, 3][(b + s) % 4]] });
            x += w + 0.02; ser = (ser + 1) % MANGA.length; continue;
          }
          const n0 = (R() < 0.6 ? 0 : (R() * 8 | 0)), n = Math.min(16 - n0, 5 + (R() * 12 | 0)), vw = 0.0175;
          let cnt = Math.min(n, Math.floor((end - x) / vw)); if (cnt < 2) break;
          const w = cnt * vw, h = 0.182, d = 0.13, sb = 0.006 + R() * 0.008;
          const cl = sub(CL['mg' + ser], n0 / 16, (n0 + cnt) / 16);
          tbox(B, [mU0 + x + w / 2, y + h / 2, vB + sb + d / 2], [0, 0, -1], UP, w, h, d, C('#ffffff'), { front: cl, faces: SHOWN, topCol: PAGE, sideCol: C(MANGA[ser][1]) });
          x += w + (R() < 0.25 ? 0.0175 : 0.002); // sometimes a sold-out volume leaves a gap
          ser = (ser + 1 + (R() * 3 | 0)) % MANGA.length;
        }
      }
    }
    solid(mU0, mU1, vB, V1, H);
    // staff door plate + poster beside the staff door
    card(B, [Hw - 0.9, 2.28, V1 - 0.065], [0, 0, -1], UP, 0.36, 0.11, CL.staff);
    card(B, [Hw - 0.9, 1.45, V1 - 0.07], [0, 0, -1], UP, 0.3, 0.43, CL.poster);
  }

  // ── new releases table (and, in a wide shop, a second "bunko fair" table in the right aisle) ──
  displayTable(B, uc, (tV0 + tV1) / 2, [1, 0], tW, tV1 - tV0, 0, null);
  const fairU = hasIsland ? (uc + iW / 2 + (Hw - shelfD)) / 2 : 99;
  if (hasIsland && (Hw - shelfD) - (uc + iW / 2) >= 3.4 && iV1 - iV0 > 2.2) displayTable(B, fairU, (iV0 + iV1) / 2 - 0.2, [0, 1], Math.min(2.2, iV1 - iV0 - 0.6), 0.86, 6, CL.fair);
  // ── island: double-sided low bookcase, face-out end caps ──
  if (hasIsland) {
    const u0 = uc - iW / 2, u1 = uc + iW / 2, ih = 1.42, len = iV1 - iV0;
    abox(B, u0, u1, ih - 0.03, ih, iV0 - 0.02, iV1 + 0.02, C('#a87a4a'), { faces: ALL, all: CL.wood });
    abox(B, uc - 0.02, uc + 0.02, 0, ih - 0.03, iV0, iV1, C('#2a1c12'), { faces: F.PX | F.NX });
    for (const side of [-1, 1]) { // side -1 faces -u (left aisle), +1 faces +u
      const out = [side, 0, 0], along = [0, 0, side < 0 ? -1 : 1];
      const p0 = side < 0 ? [uc, 0, iV1] : [uc, 0, iV0];
      bookcase(B, p0, along, out, len, iW / 2, ih - 0.03, side < 0 ? [1, 0] : [6, 2], { cornice: 0.04, pitch: 0.31, style: 'mixed' });
    }
    // end caps: face-out books (front toward the door, back toward the manga wall)
    for (const [vv, dz] of [[iV0, -1], [iV1, 1]]) {
      abox(B, u0, u1, 0, ih - 0.03, Math.min(vv, vv + dz * 0.02), Math.max(vv, vv + dz * 0.02), C(wood), { faces: ALL ^ F.NY, all: CL.wood });
      for (let r2 = 0; r2 < 3; r2++) {
        const y = 0.18 + r2 * 0.4;
        abox(B, u0 + 0.02, u1 - 0.02, y - 0.02, y + 0.03, Math.min(vv + dz * 0.02, vv + dz * 0.07), Math.max(vv + dz * 0.02, vv + dz * 0.07), C('#c8a050'), { faces: ALL ^ F.NY });
        for (let k = 0; k < 2; k++) {
          const i = (r2 * 2 + k + (dz > 0 ? 5 : 0)) % COVERS.length, tl = 0.14;
          tbox(B, [uc + (k - 0.5) * 0.3, y + 0.1, vv + dz * 0.045], [0, Math.sin(tl), dz * Math.cos(tl)], [0, Math.cos(tl), -dz * Math.sin(tl)], 0.13, 0.19, 0.022, C('#ffffff'), { front: CL['cv' + i], faces: ALL ^ F.NY, sideCol: PAGE, topCol: PAGE });
        }
      }
      if (dz < 0) tbox(B, [uc, ih + 0.08, vv + 0.04], [0, 0.15, -1], UP, 0.2, 0.13, 0.003, C('#ffffff'), { faces: F.PZ, front: CL.pop1 });
    }
    // flat stacks on top
    for (let k = 0; k < Math.min(4, Math.floor(len / 0.5)); k++) {
      const vv = iV0 + 0.35 + k * 0.5, i = (k * 5 + 4) % COVERS.length, n = 2 + (R() * 4 | 0);
      for (let s = 0; s < n; s++) tbox(B, [uc + (k % 2 ? 0.12 : -0.12), ih + 0.024 * (s + 0.5), vv], [k % 2 ? 1 : -1, 0, 0], UP, 0.128, 0.024, 0.188, C('#ffffff'), { faces: s === n - 1 ? (ALL ^ F.NY) : (F.PZ | F.NZ | F.PX | F.NX), top: CL['cv' + i], frontCol: PAGE, sideCol: PAGE, all: null });
    }
    solid(u0, u1, iV0 - 0.08, iV1 + 0.08, ih);
  }

  // ── reading stool (right aisle, by the right wall case) with a book left on it ──
  const stU = Hw - shelfD - 0.42, stV = Math.min(V1 - 1.2, rV0 + 1.3);
  if (stV > rV0 + 0.4) {
    const r = 0.17, sh2 = 0.45;
    cyl(B, [stU, sh2 - 0.035, stV], [0, 1, 0], r, r, 0.035, 16, C('#8a5a30'), { capTop: true });
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.4; const lu = stU + Math.cos(a) * r * 0.7, lv = stV + Math.sin(a) * r * 0.7; cyl(B, [lu + Math.cos(a) * 0.04, 0, lv + Math.sin(a) * 0.04], [-Math.cos(a) * 0.09, 1, -Math.sin(a) * 0.09], 0.016, 0.018, sh2 - 0.03, 6, C('#6a4428')); }
    cyl(B, [stU, 0.16, stV], [0, 1, 0], r * 0.72, r * 0.72, 0.016, 12, C('#6a4428'));
    tbox(B, [stU + 0.02, sh2 + 0.012, stV], [0.3, 0, -1], UP, 0.13, 0.024, 0.19, C('#2c4a34'), { faces: ALL ^ F.NY, top: null, sideCol: PAGE, frontCol: PAGE });
    circle(stU, stV, 0.2, 0.46);
  }

  // ── pendant lamps (glow inside), hanging signs ──
  const lamps = [[uc, (tV0 + tV1) / 2]];
  if (hasIsland) { lamps.push([uc, iV0 + (iV1 - iV0) * 0.3]); if (iV1 - iV0 > 2.4) lamps.push([uc, iV0 + (iV1 - iV0) * 0.78]); }
  lamps.push([cU0 + 0.3, cV0 + 1.3]);
  if (HI) lamps.push([-Hw + 1.2, V1 - 0.95]);
  const lampY = Math.max(2.3, H - 0.85);
  for (const [lu, lv] of lamps) {
    cyl(B, [lu, lampY + 0.2, lv], [0, 1, 0], 0.003, 0.003, H - lampY - 0.2, 4, C('#1a1a1a'));
    cyl(B, [lu, H - 0.02, lv], [0, 1, 0], 0.04, 0.04, 0.02, 10, C('#2a3a30'), { capBot: true });
    cyl(B, [lu, lampY, lv], [0, 1, 0], 0.045, 0.2, 0.2, 16, C('#2a4a3a'), { capTop: true });
    cyl(Gl, [lu, lampY + 0.002, lv], [0, 1, 0], 0.04, 0.195, 0.19, 16, C('#fff2d0'), { inner: true });
    cyl(Gl, [lu, lampY + 0.02, lv], [0, 1, 0], 0.035, 0.05, 0.1, 10, C('#fff8e0'), { capBot: true });
    cyl(B, [lu, lampY - 0.004, lv], [0, 1, 0], 0.2, 0.205, 0.006, 16, C('#c8a050'), {});
  }
  hangSign(B, uL + 0.75, 2.38, lv0 + 1.6, [0, 0, -1], 0.66, 0.19, CL.hang0, true);
  hangSign(B, (mU0 + mU1) / 2, 2.42, V1 - 1.15, [0, 0, -1], 0.66, 0.19, CL.hang1, true);
  // convex security mirror in the back-right corner
  if (HI) { cyl(B, [Hw - 0.5, H - 0.42, V1 - 0.5], [-0.5, -0.3, -0.5], 0.0, 0.2, 0.06, 16, C('#d8e0e8'), { capBot: false }); abox(B, Hw - 0.43, Hw - 0.39, H - 0.4, H - 0.02, V1 - 0.43, V1 - 0.39, C('#555')); }

  // ── people: the bookseller, a reader at the magazines, a reader at the manga wall ──
  const readerU = -Hw + 0.62, readerV = rackV1 + 0.42;
  person(Hw - 0.73, (cV0 + cV1) / 2 + 0.25, -1, 0, { pose: 'counter', look: { outfit: 'clerk', seed: 4101 }, glance: true });
  person(readerU, readerV, 0, -1, { pose: 'counter', look: { outfit: 'student', seed: 4102 } });
  openPages(B, readerU, readerV, 0, -1, CL.spread, 0.42);
  const r2u = -Hw + 0.85, r2v = V1 - 0.78;
  if (r2v > (hasIsland ? iV1 + 0.4 : tV1 + 0.6)) {
    person(r2u, r2v, 0.15, 1, { pose: 'counter', look: { outfit: 'casualW', seed: 4103 } });
    openPages(B, r2u, r2v, 0.15, 1, CL.opened, 0.26);
  }

  // ── spot: browse at the magazine rack ──
  const spotU = Math.max(-1.5, readerU + 0.95), spotV = rackV1 + 0.6;
  const sp = rooms.toWorld(room, spotU, spotV, {});
  SPOTS.push(layout.addSpot({ kind: 'bookshelf', room: room.id, x: sp.x, z: sp.z, y: room.y, yaw: yawOf(0, -1), r: 1.1, label: 'Browse', jp: '立ち読み' }));

  // ── meshes ──
  const g = rooms.group(room), o = rooms.toWorld(room, 0, 0, {});
  const mk = (buf, mat, name) => {
    if (!buf.vc) return null;
    const m = new THREE.Mesh(buf.build(), mat); m.position.set(o.x, room.y, o.z); m.rotation.y = theta; m.name = room.id + '-' + name;
    rooms.prep(m); g.add(m); return m;
  };
  const mainMat = rooms.litMat(0xffffff, { kind: 'books', map: ATLAS, vertexColors: true, roughness: 0.75 });
  const glowMat = rooms.litMat(0xffffff, { kind: 'books', map: ATLAS, vertexColors: true, glow: 1.6, roughness: 0.5 });
  const meshes = [mk(B, mainMat, 'main'), mk(Gl, glowMat, 'glow')];
  // ceiling fan (animated) over the middle of the room
  if (HI) {
    const fv = beamVs[1] - 0.9 > tV1 ? beamVs[1] - 0.9 : (beamVs[0] + beamVs[1]) / 2;
    cyl(Fan, [0, -0.3, 0], [0, 1, 0], 0.012, 0.012, 0.3, 6, C('#3a2a1a'));
    cyl(Fan, [0, -0.42, 0], [0, 1, 0], 0.09, 0.07, 0.12, 12, C('#3a2a1a'), { capBot: true, capTop: true });
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; tbox(Fan, [Math.cos(a) * 0.38, -0.37, Math.sin(a) * 0.38], [-Math.sin(a), 0, Math.cos(a)], [0.08 * Math.cos(a), 1, 0.08 * Math.sin(a)], 0.6, 0.008, 0.13, C('#6a4428'), { all: CL.wood }); }
    const fm = new THREE.Mesh(Fan.build(), mainMat);
    const fp = rooms.toWorld(room, uc + 0.1, fv, {});
    fm.position.set(fp.x, room.y + H, fp.z); fm.name = room.id + '-fan'; rooms.prep(fm); g.add(fm); FAN = fm; meshes.push(fm);
  }
  // floor finish: worn boards suit an old bookshop better than cork
  try { rooms.setFinish(room, { floor: 'wood' }); } catch (e) { /* keep the shell floor */ }
  let tris = 0, calls = 0;
  for (const m of meshes) if (m) { calls++; tris += m.geometry.index ? m.geometry.index.count / 3 : m.geometry.attributes.position.count / 3; }
  STATS = { calls, tris: Math.round(tris), spots: SPOTS.map(s => `${s.kind}@${s.x.toFixed(2)},${s.z.toFixed(2)} yaw ${s.yaw.toFixed(2)}`), people: PEOPLE.length, room: room.id };
  GROUP = g;
}

/** Display table: centre (cu, cv), long axis L (local unit [du, dv]), size len × wid. Flat stacks on both long sides
 *  (covers readable from that side), a riser down the middle with books standing face-out, hand-written cards on the
 *  front side (-S), stacks on the low shelf, optional end sign at the -L end. */
function displayTable(B, cu, cv, L, len, wid, k0, endSign) {
  const S = [-L[1], L[0]], top = 0.74;
  const P = (a, y, b) => [cu + L[0] * a + S[0] * b, y, cv + L[1] * a + S[1] * b];
  const front = [-S[0], 0, -S[1]], back = [S[0], 0, S[1]];
  tbox(B, P(0, top - 0.02, 0), front, UP, len, 0.04, wid, C('#6a4428'), { faces: ALL, all: CL.wood });
  for (const [la, lb] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) tbox(B, P(la * (len / 2 - 0.06), (top - 0.04) / 2, lb * (wid / 2 - 0.06)), front, UP, 0.06, top - 0.04, 0.06, C('#4a3020'), { faces: F.PZ | F.NZ | F.PX | F.NX, all: CL.wood });
  tbox(B, P(0, 0.13, 0), front, UP, len - 0.16, 0.02, wid - 0.16, C('#4a3020'), { all: CL.wood });   // low shelf
  const nlow = Math.floor((len - 0.2) / 0.3);
  for (let k = 0; k < nlow; k++) for (let s2 = 0; s2 < 3; s2++) {
    const i = (k * 3 + s2 + k0) % 12;
    tbox(B, P(-len / 2 + 0.24 + k * 0.3, 0.155 + s2 * 0.03, 0), front, UP, 0.24, 0.03, wid - 0.3, C(COVERS[i][3]), { faces: ALL ^ F.NY, top: CL['cv' + i], topCol: C('#ffffff'), frontCol: PAGE, sideCol: PAGE });
  }
  tbox(B, P(0, top + 0.05, 0), front, UP, len - 0.2, 0.1, 0.12, C('#5a3a26'), { all: CL.wood });    // riser
  const ncol = Math.max(2, Math.floor((len - 0.1) / 0.28));
  let ci = k0;
  for (let k = 0; k < ncol; k++) {
    const a = -len / 2 + 0.05 + (k + 0.5) * (len - 0.1) / ncol;
    for (const side of [-1, 1]) { // flat stacks: text "up" = -az = away from the side it is read from
      const i = (ci++ * 7 + 3) % COVERS.length, n = 3 + (R() * 7 | 0), t = 0.022 + R() * 0.008, rot = (R() - 0.5) * 0.25;
      const az = norm([(side < 0 ? front : back)[0] * Math.cos(rot) + L[0] * Math.sin(rot), 0, (side < 0 ? front : back)[2] * Math.cos(rot) + L[1] * Math.sin(rot)]);
      const bb = side * (wid / 2 - 0.17);
      for (let s2 = 0; s2 < n; s2++) tbox(B, P(a + (R() - 0.5) * 0.006, top + t * (s2 + 0.5), bb + (R() - 0.5) * 0.006), az, UP, 0.128, t, 0.188, C(COVERS[i][3]),
        { faces: s2 === n - 1 ? (ALL ^ F.NY) : (F.PZ | F.NZ | F.PX | F.NX), top: CL['cv' + i], topCol: C('#ffffff'), frontCol: PAGE, sideCol: PAGE, pxCol: C(COVERS[i][3]), all: null });
    }
    const i2 = (k * 5 + 2 + k0) % COVERS.length, tl = 0.18, fz = k % 2 ? 1 : -1; // standing face-out on the riser
    tbox(B, P(a, top + 0.1 + 0.095, 0), [S[0] * fz * Math.cos(tl), Math.sin(tl), S[1] * fz * Math.cos(tl)], [-S[0] * fz * Math.sin(tl), Math.cos(tl), -S[1] * fz * Math.sin(tl)],
      0.13, 0.19, 0.024, C(COVERS[i2][3]), { front: CL['cv' + i2], faces: ALL ^ F.NY, sideCol: PAGE, topCol: PAGE });
  }
  for (let k = 0; k < Math.max(1, ncol - 1); k++) { // hand-written cards along the front edge
    const a = -len / 2 + 0.05 + (k + 1) * (len - 0.1) / ncol;
    tbox(B, P(a, top + 0.06, -wid / 2 + 0.05), [front[0], 0.25, front[2]], UP, 0.15, 0.1, 0.003, C('#ffffff'), { faces: F.PZ, front: CL['pop' + [0, 1, 2, 5, 3, 7][(k + k0) % 6]] });
    tbox(B, P(a, top + 0.01, -wid / 2 + 0.05), front, UP, 0.008, 0.02, 0.01, C('#c8a050'));
  }
  if (endSign) { // sign on a little stand at the -L end, facing out along -L
    const az = [-L[0], 0, -L[1]];
    tbox(B, P(-len / 2 + 0.12, top + 0.2, 0), az, UP, 0.42, 0.17, 0.012, C('#ffffff'), { front: endSign, back: endSign, all: null, sideCol: C('#5a3a26') });
    tbox(B, P(-len / 2 + 0.12, top + 0.05, 0), az, UP, 0.02, 0.1, 0.02, C('#c8a050'));
  }
  const p0 = P(-len / 2, 0, -wid / 2), p1 = P(len / 2, 0, wid / 2);
  solid(Math.min(p0[0], p1[0]), Math.max(p0[0], p1[0]), Math.min(p0[2], p1[2]), Math.max(p0[2], p1[2]), 0.76);
}
/** Double-sided hanging sign on two thin rods. az = the way the front faces. */
function hangSign(B, u, y, v, az, w, h, cl, both = false) {
  const side = az[0] !== 0 ? [0, 0, 1] : [1, 0, 0];
  tbox(B, [u, y, v], az, UP, w, h, 0.012, C('#ffffff'), { front: cl, back: both ? cl : null, faces: ALL, all: null, sideCol: C('#5a3a26') });
  for (const k of [-1, 1]) cyl(B, [u + side[0] * k * w * 0.4, y + h / 2, v + side[2] * k * w * 0.4], [0, 1, 0], 0.003, 0.003, H - y - h / 2, 4, C('#222'));
}
/** An open magazine / book held at the hands of a 'counter'-pose reader standing at (u, v) facing (du, dv). */
function openPages(B, u, v, du, dv, cl, w) {
  const l = Math.hypot(du, dv), fu = du / l, fv = dv / l, ru = fv, rv = -fu; // reader's right = (fv, -fu)
  const cx = u + fu * 0.3, cv = v + fv * 0.3, y = 1.04, b = 0.85, hw = w / 2, hh = w * 0.62;
  for (const s of [-1, 1]) {
    const half = s < 0 ? sub(cl, 0, 0.5) : sub(cl, 0.5, 1);
    // page normal points back up at the reader's face; each half folds up a little toward the spine
    const az = norm([-fu * Math.sin(b) - s * ru * 0.22, Math.cos(b), -fv * Math.sin(b) - s * rv * 0.22]);
    const ayv = [fu * Math.cos(b), Math.sin(b), fv * Math.cos(b)];
    tbox(B, [cx + ru * s * hw / 2, y, cv + rv * s * hw / 2], az, ayv, hw, hh, 0.004, C('#ffffff'), { front: half, faces: F.PZ | F.NZ, back: null, all: null });
  }
}

// ═════════════════════════════════════ lifecycle ═════════════════════════════════════
export function init() {
  if (done) return;
  const room = layout.ROOMS.find(r => r.kind === 'books' && !r.upper);
  if (!room || !room.shell) return;                      // shell not built yet: do nothing
  if (room.data && room.data.furnished) return;
  const t0 = performance.now();
  HI = !G.quality || G.quality.level !== 'low';
  R = rng(4100);
  ROOM = room;
  try {
    paintAtlas();
    build(room);
    room.data = room.data || {}; room.data.furnished = 'rooms3/books';
    done = true;
  } catch (e) {
    console.error('[rooms3/books] ' + (e && e.message), e);
    for (const c of COLS) { try { layout.removeCollider(c); } catch (_) { /* ignore */ } }
    for (const s of SPOTS) layout.removeSpot(s);
    for (const h of PEOPLE) { try { peds.removeStatic?.(h); } catch (_) { /* ignore */ } }
    COLS.length = SPOTS.length = PEOPLE.length = 0;
    if (GROUP) { for (const ch of [...GROUP.children]) if (ch.name && ch.name.startsWith(room.id + '-')) GROUP.remove(ch); }
    FAN = null;
    throw e;
  }
  STATS.initMs = Math.round(performance.now() - t0);
}
let fanA = 0;
export function update(dt) {
  if (!FAN || !GROUP || !GROUP.visible) return;
  fanA = (fanA + (dt || 0) * 2.4) % (Math.PI * 2);
  FAN.rotation.y = fanA;
}
