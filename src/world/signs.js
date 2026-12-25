// signs.js — signage and neon: the thing that makes it Tokyo.
// Everything is generated once in init() from buildings.FACADES (seeded, identical every load):
//   · three 2048² canvas atlases of ~150 invented signs (vertical 袖看板, tall banners, fascia, box signs,
//     billboards, lanterns, noren, nobori, corporate logos, the 紅小路 gate) used as map + emissiveMap,
//   · one merged mesh per atlas (baked UVs, per-vertex emissive gain + flicker mode in `aE`),
//   · merged neon tubes (outlines, pictograms, stroke-font words, chasing arrows; a few flicker),
//   · merged dark steel (brackets, legs, wires, gate pillars),
//   · four animated LED screen channels (canvas, redrawn a few times a second) on the screen:true facades,
//   · additive coloured light spill on sidewalks / roads (LAYER.GROUND, so the wet mirror skips it),
//   · a pool of ≤ 4 PointLights re-assigned to the brightest signs nearest the camera.
// Draw calls: 3 atlas + 1 neon + 1 steel + 1 spill + 4 screens = 10.
// PROGRESS NOTES (round 3.1, pfs — frame cost): done — atlas / neon / steel / spill layers split into 3 × 3 cells of 172 m
// (ground.splitGeoGrid) so cells behind the camera and beyond the mirror's 110 m are culled; a few more calls, far fewer triangles.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { rng, rand, randInt, pick, clamp, damp, JP_FONT, JP_SERIF } from '../core/util.js';
import { BLOCKS, XROADS, ZROADS, SW, CURB, SCRAMBLE, groundY, addCircle, blockIJ } from './layout.js';
import { FACADES } from './buildings.js';
import { splitGeoGrid } from './ground.js';

/** Counts of what was generated (for debugging / smoke logs). */
export const STATS = { facades: 0, signs: 0, neonSegs: 0, lanterns: 0, screens: 0, spill: 0, lights: 0 };

// ───────────────────────── trades & invented names ─────────────────────────
const TR = {
  izakaya: { w: ['居酒屋', '大衆酒場', '酒場'], n: ['とり源', '八兵衛', 'まる富', 'ひょうたん', '千鳥', '夜桜', 'たぬき', '福助', '大漁', '万福', '赤ちょうちん'], en: 'IZAKAYA', pal: [['#c8102e', '#ffffff'], ['#fff4e0', '#b00000'], ['#141414', '#ffb000'], ['#2a1a0a', '#ffcc66']] },
  yakitori: { w: ['焼鳥', 'やきとり', '炭火焼鳥'], n: ['鳥よし', 'とり平', '串八', '炭吉', '鳥ぼん'], en: 'YAKITORI', pal: [['#ffcc00', '#a00000'], ['#b31b1b', '#fff2c0'], ['#fff', '#222']] },
  ramen: { w: ['らーめん', 'ラーメン', 'つけ麺', '中華そば'], n: ['辰', '豚道', '一閃', '麺屋 灯', '夜鳴き', 'ずず'], en: 'RAMEN', pal: [['#ffde00', '#cc0000'], ['#cc0000', '#ffffff'], ['#1b1b1b', '#ff4d2e']] },
  karaoke: { w: ['カラオケ'], n: ['ルナ', 'うたの森', '夜鳴鳥', 'ポップスター', '歌声館'], en: 'KARAOKE', pal: [['#ff2fa8', '#ffffff'], ['#1a0033', '#ff5af0'], ['#0090e0', '#ffffff'], ['#ffe600', '#e4007f']] },
  bar: { w: ['BAR', 'バー', 'ショットバー'], n: ['黒猫', '月光', 'オリオン', '止まり木', '琥珀'], en: 'BAR', pal: [['#0b0b14', '#33ccff'], ['#0b0b14', '#ff66cc'], ['#2b0010', '#ffd27a']] },
  snack: { w: ['スナック'], n: ['夜想', 'あけみ', 'ゆかり', '紫苑', 'まりも'], en: 'SNACK', pal: [['#ffe8f4', '#c2185b'], ['#5b0a63', '#ffffff'], ['#ffffff', '#7b1fa2']] },
  yakiniku: { w: ['焼肉', 'ホルモン'], n: ['牛若', '炎', '大将', '肉の灯'], en: 'YAKINIKU', pal: [['#141414', '#ff3b1f'], ['#c41e1e', '#ffffff']] },
  sushi: { w: ['寿司', '鮨', 'すし'], n: ['一心', '魚がし', '大漁', '銀次'], en: 'SUSHI', pal: [['#ffffff', '#1a237e'], ['#0d2b52', '#ffffff'], ['#f2e6c9', '#7a0b0b']] },
  mahjong: { w: ['麻雀', 'まあじゃん'], n: ['東風', '白', '満貫', '大三元'], en: 'MAHJONG', pal: [['#0b5d1e', '#ffffff'], ['#ffffff', '#0b5d1e'], ['#003b2a', '#66ff66']] },
  hotel: { w: ['ホテル', 'HOTEL'], n: ['ルミエール', '月下', 'シエル', 'ヴィラ灯'], en: 'HOTEL', pal: [['#1a0a2e', '#ff7ad9'], ['#2b0a3d', '#99ffff']] },
  game: { w: ['ゲームセンター', 'ゲーム'], n: ['ピコピコ', '星屑', 'ジャンボ'], en: 'AMUSEMENT', pal: [['#ff0055', '#ffef00'], ['#000000', '#00ffff']] },
  netcafe: { w: ['ネットカフェ', 'まんが喫茶'], n: ['夜行', 'コミックの森'], en: 'NET CAFE 24H', pal: [['#0050b3', '#ffffff'], ['#ff7a00', '#ffffff']] },
  massage: { w: ['マッサージ', '整体'], n: ['ほぐし処 和', 'らくらく', 'もみの木'], en: 'MASSAGE', pal: [['#2e7d32', '#ffffff'], ['#ffffff', '#2e7d32']] },
  oden: { w: ['おでん'], n: ['ひさご', 'きよ', 'こんぶ'], en: 'ODEN', pal: [['#f5e6c8', '#3b2412'], ['#3b2412', '#f5e6c8']] },
  chuka: { w: ['中華', '餃子'], n: ['龍門', '福来', '珍味楼'], en: 'CHINESE', pal: [['#cc0000', '#ffd700'], ['#ffd700', '#b00000']] },
  drug: { w: ['薬', 'くすり', 'ドラッグ'], n: ['ひかり', 'ミドリ', '灯屋'], en: 'DRUG STORE', pal: [['#ffeb00', '#0039a6'], ['#e60012', '#ffffff']] },
  dental: { w: ['歯科', '歯科医院'], n: ['さくら', '汐見', 'すずの森'], en: 'DENTAL CLINIC', pal: [['#ffffff', '#0077c8'], ['#e3f4ff', '#00599c']] },
  clinic: { w: ['内科', 'クリニック', '耳鼻科', '眼科'], n: ['灯町', '中央', 'あおば'], en: 'CLINIC', pal: [['#ffffff', '#008a5e'], ['#ffffff', '#d6006e']] },
  juku: { w: ['学習塾', '進学塾'], n: ['明星ゼミ', '一番星', '未来塾'], en: 'SCHOOL', pal: [['#003f8a', '#ffffff'], ['#ffffff', '#e65100']] },
  estate: { w: ['不動産'], n: ['灯町ハウス', 'すまいの森', '三ツ星'], en: 'REAL ESTATE', pal: [['#00695c', '#ffffff'], ['#ff6f00', '#ffffff']] },
  pawn: { w: ['質', '質屋'], n: ['まるよし', '大福', '金丸'], en: 'PAWN', pal: [['#1a1a1a', '#ffcc00'], ['#ffffff', '#111111']] },
  kissa: { w: ['喫茶', '純喫茶', '珈琲'], n: ['コロン', '白鷺', 'ランプ', 'ベル'], en: 'COFFEE', pal: [['#3e2723', '#ffe0b2'], ['#fff8e1', '#5d4037']] },
  yen100: { w: ['百円ショップ', '100円'], n: ['百福', 'ハッピー百'], en: '¥100 SHOP', pal: [['#e4007f', '#ffffff'], ['#ff9900', '#ffffff']] },
  conbini: { w: ['ヨルマート'], n: ['ヨルマート'], en: 'YORU MART', pal: [['#ffffff', '#00994d']] },
  salon: { w: ['美容室', 'ヘアサロン'], n: ['アン', 'ルル', 'ソレイユ'], en: 'HAIR SALON', pal: [['#ffffff', '#333333'], ['#f8bbd0', '#880e4f']] },
  laundry: { w: ['コインランドリー'], n: ['しろくま'], en: 'COIN LAUNDRY', pal: [['#0091ea', '#ffffff']] },
  eikaiwa: { w: ['英会話'], n: ['ハロー', 'トーク灯'], en: 'ENGLISH', pal: [['#d50000', '#ffffff']] },
  soba: { w: ['そば', '立ち喰いそば', 'うどん'], n: ['富士見', '一茶', 'さらしな'], en: 'SOBA', pal: [['#1b3a5c', '#ffffff'], ['#f0e0b0', '#1b3a5c']] },
};
const NIGHT = ['izakaya', 'izakaya', 'izakaya', 'yakitori', 'yakitori', 'ramen', 'ramen', 'karaoke', 'karaoke', 'bar', 'bar', 'snack', 'snack',
  'yakiniku', 'sushi', 'mahjong', 'hotel', 'game', 'netcafe', 'massage', 'oden', 'chuka'];
const DAY = ['drug', 'drug', 'dental', 'clinic', 'juku', 'estate', 'pawn', 'kissa', 'yen100', 'conbini', 'salon', 'laundry', 'eikaiwa', 'soba'];
const ACCENTS = ['#ffd400', '#ff2f6d', '#2fe0ff', '#7dff5a', '#ffffff', '#ff8a00', '#c77dff'];
const NEON_COLS = ['#ff2a6d', '#ff3df2', '#26f0ff', '#3dff8a', '#ffd23d', '#ff6a1a', '#9d6bff', '#ffffff', '#ff1f1f'];

const phone = r => `03-${randInt(r, 3000, 6999)}-${String(randInt(r, 0, 9999)).padStart(4, '0')}`;
const luma = hex => { const c = new THREE.Color(hex); return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b; };
const hexCol = hex => new THREE.Color(hex);

// ───────────────────────── canvas drawing helpers ─────────────────────────
const AS = 2048;
function cellUV(x, y, w, h, pad = 3) {
  return { u0: (x + pad) / AS, u1: (x + w - pad) / AS, v0: 1 - (y + h - pad) / AS, v1: 1 - (y + pad) / AS };
}
function fitText(ctx, str, cx, cy, maxW, size, col, weight = '900', fam = JP_FONT, glow = 0) {
  ctx.font = `${weight} ${size}px ${fam}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = col;
  const m = ctx.measureText(str).width, sx = m > maxW ? maxW / m : 1;
  ctx.save(); ctx.translate(cx, cy); ctx.scale(sx, 1);
  if (glow) { ctx.shadowColor = col; ctx.shadowBlur = glow; ctx.fillText(str, 0, 0); }
  ctx.fillText(str, 0, 0); ctx.restore();
}
const ROT = 'ー〜~-—－';
function vChars(ctx, str, cx, y0, y1, maxW, col, glow = 0, weight = '900', fam = JP_FONT) {
  const ch = Array.from(str.replace(/\s/g, '')); const n = ch.length; if (!n) return;
  const step = (y1 - y0) / n, size = Math.min(maxW, step * 0.9);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = col;
  if (glow) { ctx.shadowColor = col; ctx.shadowBlur = glow; }
  for (let i = 0; i < n; i++) {
    const c = ch[i], cy = y0 + (i + 0.5) * step;
    const latin = /[A-Za-z0-9¥]/.test(c);
    ctx.font = `${weight} ${latin ? size * 0.92 : size}px ${fam}`;
    if (ROT.includes(c)) { ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI / 2); ctx.fillText(c, 0, 0); ctx.restore(); }
    else ctx.fillText(c, cx, cy);
  }
  ctx.shadowBlur = 0;
}
function vGrad(ctx, x, y, w, h, c) {
  const g = ctx.createLinearGradient(x, y, x, y + h), cc = hexCol(c);
  const hi = cc.clone().lerp(new THREE.Color(1, 1, 1), 0.18), lo = cc.clone().multiplyScalar(0.82);
  g.addColorStop(0, '#' + hi.getHexString()); g.addColorStop(0.5, c); g.addColorStop(1, '#' + lo.getHexString());
  return g;
}
function casing(ctx, x, y, w, h) {
  ctx.fillStyle = '#2a2c30'; ctx.fillRect(x, y, w, h);
  for (let i = 0; i < 40; i++) { ctx.fillStyle = `rgba(${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},${i % 2 ? 255 : 0},0.04)`; ctx.fillRect(x, y + (i / 40) * h, w, h / 80); }
}
/** Gain = how hard a design glows: dark backgrounds with bright text glow hard, white boxes glow softer. */
function gainFor(bg, style) { if (style === 'neon') return 2.8; const l = luma(bg); return l < 0.25 ? 2.2 : l > 0.75 ? 0.85 : 1.35; }

// one sign design ------------------------------------------------------------------------------
function drawVertical(ctx, x, y, w, h, key, r, tall) {
  const T = TR[key]; let [bg, fg] = pick(r, T.pal);
  const style = pick(r, tall ? ['full', 'band', 'neon', 'full', 'band'] : ['full', 'band', 'neon', 'full', 'band', 'frame']);
  const ac = r() < 0.5 ? fg : pick(r, ACCENTS);
  const word = pick(r, T.w), name = pick(r, T.n);
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  const dark = style === 'neon';
  ctx.fillStyle = dark ? '#08070d' : vGrad(ctx, x, y, w, h, bg); ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = dark ? fg : (luma(bg) > 0.7 ? fg : ac); ctx.lineWidth = dark ? 4 : 6;
  if (dark) { ctx.shadowColor = fg; ctx.shadowBlur = 10; }
  ctx.strokeRect(x + 7, y + 7, w - 14, h - 14); ctx.shadowBlur = 0;
  let ty0 = y + 18, ty1 = y + h - 16;
  const tc = dark ? fg : fg;
  if (style === 'band') {
    const bh = tall ? 120 : 82;
    ctx.fillStyle = luma(bg) > 0.6 ? fg : ac; ctx.fillRect(x + 7, y + 7, w - 14, bh);
    fitText(ctx, word.length <= 4 ? word : T.en, x + w / 2, y + 7 + bh / 2, w - 24, bh * 0.42, luma(ctx.fillStyle) > 0.55 ? '#111' : '#fff', '800');
    ty0 = y + bh + 18;
    vChars(ctx, name, x + w / 2, ty0, ty1 - (tall ? 90 : 52), w * 0.74, tc);
    fitText(ctx, `${randInt(r, 2, 7)}F`, x + w / 2, ty1 - (tall ? 45 : 24), w - 30, tall ? 46 : 34, tc, '800', 'sans-serif');
  } else if (style === 'frame') {
    // small floor-directory style: trade on top, name, phone stub
    fitText(ctx, word, x + w / 2, y + 44, w - 26, 34, tc, '800');
    ctx.fillStyle = tc; ctx.fillRect(x + 18, y + 70, w - 36, 3);
    vChars(ctx, name, x + w / 2, y + 84, ty1 - 64, w * 0.7, tc);
    fitText(ctx, phone(r).slice(0, 7), x + w / 2, ty1 - 36, w - 22, 20, tc, '700', 'sans-serif');
    fitText(ctx, `${randInt(r, 2, 6)}F`, x + w / 2, ty1 - 12, w - 22, 22, tc, '800', 'sans-serif');
  } else {
    const txt = (word + name).length <= (tall ? 9 : 6) ? word + name : (r() < 0.5 ? word : name);
    vChars(ctx, txt, x + w / 2, ty0 + 4, ty1 - (dark ? 4 : 40), w * 0.76, tc, dark ? 16 : 0, '900', r() < 0.3 ? JP_SERIF : JP_FONT);
    if (!dark) fitText(ctx, r() < 0.5 ? `${randInt(r, 2, 8)}F` : T.en, x + w / 2, ty1 - 18, w - 24, 26, tc, '800', 'sans-serif');
  }
  ctx.restore();
  return { gain: gainFor(bg, style), col: hexCol(dark || luma(bg) > 0.75 ? fg : bg) };
}

function drawHorizontal(ctx, x, y, w, h, key, r) {
  const T = TR[key]; const [bg, fg] = pick(r, T.pal);
  const style = key === 'conbini' ? 'conbini' : pick(r, ['plain', 'icon', 'neon', 'plain', 'icon', 'stripe']);
  const word = pick(r, T.w), name = pick(r, T.n), ac = pick(r, ACCENTS);
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (style === 'conbini') {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, w, h);
    const bands = ['#00994d', '#ff7a00', '#e60033'];
    bands.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(x, y + h - 30 + i * 10, w, 10); });
    fitText(ctx, 'YORU MART', x + w * 0.38, y + 44, w * 0.62, 52, '#00994d', '900', 'Helvetica, Arial, sans-serif');
    fitText(ctx, 'ヨルマート', x + w * 0.38, y + 84, w * 0.5, 26, '#333', '800');
    ctx.fillStyle = '#e60033'; ctx.beginPath(); ctx.arc(x + w * 0.84, y + 50, 38, 0, Math.PI * 2); ctx.fill();
    fitText(ctx, '24', x + w * 0.84, y + 52, 60, 44, '#fff', '900', 'Helvetica, Arial, sans-serif');
    ctx.restore(); return { gain: 1.35, col: hexCol('#e8fff2') };
  }
  const dark = style === 'neon';
  ctx.fillStyle = dark ? '#09080f' : vGrad(ctx, x, y, w, h, bg); ctx.fillRect(x, y, w, h);
  if (style === 'stripe') { ctx.fillStyle = ac; ctx.fillRect(x, y + 6, w, 8); ctx.fillRect(x, y + h - 14, w, 8); }
  ctx.strokeStyle = dark ? fg : 'rgba(0,0,0,0.35)'; ctx.lineWidth = dark ? 4 : 3;
  if (dark) { ctx.shadowColor = fg; ctx.shadowBlur = 10; } ctx.strokeRect(x + 5, y + 5, w - 10, h - 10); ctx.shadowBlur = 0;
  let x0 = x + 14;
  if (style === 'icon') {
    const s = h - 24; ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(x + 12 + s / 2, y + h / 2, s / 2, 0, Math.PI * 2); ctx.fill();
    fitText(ctx, Array.from(word)[0], x + 12 + s / 2, y + h / 2 + 2, s * 0.8, s * 0.68, bg, '900');
    x0 = x + s + 24;
  }
  const main = word.length + name.length <= 9 ? `${word} ${name}` : name;
  fitText(ctx, main, (x0 + x + w - 12) / 2, y + h * 0.42, x + w - 12 - x0, h * 0.56, fg, '900', r() < 0.25 ? JP_SERIF : JP_FONT, dark ? 18 : 0);
  const sub = `${T.en}${T.en ? '  ' : ''}☎ ${phone(r)}`;
  fitText(ctx, sub, (x0 + x + w - 12) / 2, y + h * 0.82, (x + w - 12 - x0) * 0.9, h * 0.15, dark ? fg : fg, '700', 'Helvetica, Arial, sans-serif');
  ctx.restore();
  return { gain: gainFor(bg, style), col: hexCol(dark || luma(bg) > 0.75 ? fg : bg) };
}

function drawSquare(ctx, x, y, w, h, spec) {
  const [ch, bg, fg, sub] = spec;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = vGrad(ctx, x, y, w, h, bg); ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = fg; ctx.lineWidth = 8; ctx.strokeRect(x + 10, y + 10, w - 20, h - 20);
  fitText(ctx, ch, x + w / 2, y + h * 0.44, w * 0.75, h * 0.56, fg, '900', ch === 'P' ? 'Helvetica, Arial, sans-serif' : JP_FONT);
  fitText(ctx, sub, x + w / 2, y + h * 0.82, w * 0.78, h * 0.12, fg, '800');
  ctx.restore();
  return { gain: gainFor(bg, 'plain'), col: hexCol(luma(bg) > 0.75 ? fg : bg) };
}

function drawLantern(ctx, x, y, w, h, base, ink, text) {
  const g = ctx.createLinearGradient(x, y, x, y + h);
  const c = hexCol(base);
  g.addColorStop(0, '#' + c.clone().multiplyScalar(0.55).getHexString()); g.addColorStop(0.5, base); g.addColorStop(1, '#' + c.clone().multiplyScalar(0.55).getHexString());
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.22)'; for (let k = 1; k < 16; k++) ctx.fillRect(x, y + (k / 16) * h, w, 2); // bamboo ribs
  ctx.fillStyle = '#111'; ctx.fillRect(x, y, w, 26); ctx.fillRect(x, y + h - 26, w, 26);
  for (const cx of [x + w * 0.25, x + w * 0.75]) {
    if (text === '●') { ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(cx, y + h / 2, w * 0.13, 0, Math.PI * 2); ctx.fill(); fitText(ctx, '灯', cx, y + h / 2 + 2, w * 0.18, w * 0.16, base, '900', JP_SERIF); }
    else vChars(ctx, text, cx, y + 50, y + h - 50, w * 0.2, ink, 0, '900', JP_SERIF);
  }
}
function drawNoren(ctx, x, y, w, h, bg, fg, text) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.06)'; for (let k = 0; k < 30; k++) ctx.fillRect(x + (k / 30) * w, y, 1, h);
  const n = Array.from(text).length;
  for (let i = 0; i < n; i++) fitText(ctx, Array.from(text)[i], x + (i + 0.5) * w / n, y + h * 0.42, w / n * 0.8, w / n * 0.7, fg, '900', JP_SERIF);
  ctx.fillStyle = bg; for (let i = 1; i < n; i++) ctx.fillRect(x + i * w / n - 3, y + h * 0.12, 6, h); // splits
}
function drawNobori(ctx, x, y, w, h, bg, fg, text) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fg; ctx.fillRect(x, y, w, 18); ctx.fillRect(x, y, 14, h);
  vChars(ctx, text, x + w / 2 + 6, y + 40, y + h - 30, w * 0.66, fg, 0, '900');
}
function drawLogo(ctx, x, y, w, h, kind, jp, en) {
  ctx.clearRect(x, y, w, h);
  ctx.fillStyle = '#f4f8ff'; ctx.strokeStyle = '#f4f8ff'; ctx.lineWidth = 9;
  const m = h * 0.38, cx = x + h * 0.6, cy = y + h / 2;
  ctx.beginPath();
  if (kind === 0) { ctx.arc(cx, cy, m, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy, m * 0.45, 0, Math.PI * 2); ctx.fill(); }
  else if (kind === 1) { ctx.moveTo(cx - m, cy + m); ctx.lineTo(cx, cy - m); ctx.lineTo(cx + m, cy + m); ctx.closePath(); ctx.fill(); }
  else if (kind === 2) { for (let k = 0; k < 3; k++) { ctx.fillRect(cx - m + k * m * 0.75, cy - m + k * m * 0.4, m * 0.5, 2 * m - k * m * 0.4); } }
  else { ctx.rect(cx - m, cy - m, 2 * m, 2 * m); ctx.stroke(); ctx.beginPath(); ctx.moveTo(cx - m, cy + m); ctx.lineTo(cx + m, cy - m); ctx.stroke(); }
  fitText(ctx, jp, x + h * 1.3 + (w - h * 1.4) * 0.3, cy + 2, (w - h * 1.4) * 0.55, h * 0.62, '#f4f8ff', '700', JP_FONT);
  fitText(ctx, en, x + h * 1.3 + (w - h * 1.4) * 0.78, cy + 2, (w - h * 1.4) * 0.4, h * 0.4, '#cfe2ff', '600', 'Helvetica, Arial, sans-serif');
}
function drawGate(ctx, x, y, w, h) {
  const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, '#7a0010'); g.addColorStop(1, '#3a0008');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#ffcc55'; ctx.lineWidth = 6; ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
  fitText(ctx, '紅小路', x + w / 2, y + h * 0.5, w * 0.62, h * 0.74, '#ffd6e0', '900', JP_SERIF, 8);
  fitText(ctx, 'BENI', x + w * 0.09, y + h / 2, w * 0.12, h * 0.22, '#ffcc55', '700', 'Georgia, serif');
  fitText(ctx, 'KŌJI', x + w * 0.91, y + h / 2, w * 0.12, h * 0.22, '#ffcc55', '700', 'Georgia, serif');
}
function drawAwning(ctx, x, y, w, h) {
  for (let k = 0; k < 10; k++) { ctx.fillStyle = k % 2 ? '#ffffff' : '#c9c9c9'; ctx.fillRect(x + (k / 10) * w, y, w / 10 + 1, h); }
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x, y + h - 6, w, 6);
}

// billboards (1024×512) -----------------------------------------------------------------------
function drawBillboard(ctx, x, y, w, h, k) {
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  if (k === 0) { // soda
    const g = ctx.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, '#02133a'); g.addColorStop(1, '#00b3d6');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    for (let i = 0; i < 70; i++) { const bx = x + ((i * 137) % w), by = y + ((i * 263) % h), br = 4 + (i % 7) * 3; ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, by, br, 0, 7); ctx.stroke(); }
    const cg = ctx.createLinearGradient(x + 620, 0, x + 820, 0); cg.addColorStop(0, '#7fdcff'); cg.addColorStop(0.45, '#ffffff'); cg.addColorStop(1, '#0a6f9a');
    ctx.fillStyle = cg; ctx.beginPath(); ctx.roundRect(x + 630, y + 70, 190, 380, 26); ctx.fill();
    vChars(ctx, 'ひかるソーダ', x + 725, y + 110, y + 420, 46, '#0b2d6b', 0, '900');
    fitText(ctx, 'シュワッと、夜を。', x + 310, y + 190, 520, 76, '#ffffff', '900');
    fitText(ctx, 'HIKARU SODA  ZERO SUGAR', x + 310, y + 290, 520, 34, '#bff4ff', '700', 'Helvetica, Arial, sans-serif');
  } else if (k === 1) { // phone
    ctx.fillStyle = '#050608'; ctx.fillRect(x, y, w, h);
    const sg = ctx.createLinearGradient(x + 130, y + 60, x + 330, y + 460); sg.addColorStop(0, '#ff3d9a'); sg.addColorStop(0.5, '#6a3dff'); sg.addColorStop(1, '#00e0ff');
    ctx.fillStyle = '#444'; ctx.beginPath(); ctx.roundRect(x + 120, y + 40, 220, 440, 34); ctx.fill();
    ctx.fillStyle = sg; ctx.beginPath(); ctx.roundRect(x + 132, y + 52, 196, 416, 26); ctx.fill();
    fitText(ctx, 'PRISM 9', x + 680, y + 180, 560, 120, '#ffffff', '200', 'Helvetica Neue, Helvetica, Arial, sans-serif');
    fitText(ctx, '見たままを、夜も。', x + 680, y + 300, 520, 54, '#d9d9e6', '600');
    fitText(ctx, 'NIGHT CAMERA  ·  新登場', x + 680, y + 380, 520, 28, '#8a8aa0', '600', 'Helvetica, Arial, sans-serif');
  } else if (k === 2) { // movie
    const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, '#1a0207'); g.addColorStop(1, '#5c0a12');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#0a0103'; for (let i = 0; i < 26; i++) { const bw = 20 + (i * 53) % 40, bh = 60 + (i * 97) % 190; ctx.fillRect(x + i * 40, y + h - bh, bw, bh); }
    ctx.fillStyle = '#ffd9a0'; for (let i = 0; i < 140; i++) ctx.fillRect(x + (i * 71) % w, y + h - 20 - (i * 37) % 170, 4, 5);
    fitText(ctx, '終電のあとで', x + w / 2, y + 150, 800, 120, '#fff4e6', '900', JP_SERIF, 20);
    fitText(ctx, 'AFTER THE LAST TRAIN', x + w / 2, y + 245, 700, 40, '#ffb0a0', '600', 'Georgia, serif');
    fitText(ctx, '近日公開', x + w / 2, y + 305, 300, 40, '#ffffff', '800');
  } else { // tower sales
    const g = ctx.createLinearGradient(x, y, x, y + h); g.addColorStop(0, '#0b1d3a'); g.addColorStop(1, '#2a5d8f');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#9fc6ee'; ctx.fillRect(x + 760, y + 40, 120, h - 40); ctx.fillStyle = '#c9e2ff'; ctx.fillRect(x + 800, y + 20, 50, h - 20);
    ctx.fillStyle = '#ffe9a6'; for (let i = 0; i < 90; i++) ctx.fillRect(x + 770 + (i % 6) * 18, y + 60 + Math.floor(i / 6) * 28, 10, 12);
    fitText(ctx, '汐見ベイタワー', x + 380, y + 150, 640, 96, '#ffffff', '900');
    fitText(ctx, '全室オーシャンビュー  第1期 分譲中', x + 380, y + 260, 640, 40, '#cfe6ff', '700');
    fitText(ctx, '0120-82-1180', x + 380, y + 350, 520, 54, '#ffd23d', '800', 'Helvetica, Arial, sans-serif');
  }
  ctx.restore();
}

// ───────────────────────── atlases ─────────────────────────
const CAT = { v: [], t: [], h: [], s: [], bb: [], lantern: [], noren: [], nobori: [], logo: [], gate: null, awning: null, casing: [] };
const BY = { v: {}, t: {}, h: {} };
function reg(list, by, e) { list.push(e); if (by) (by[e.trade] ||= []).push(e); return e; }

function buildAtlases(r) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = AS; const x = c.getContext('2d'); x.fillStyle = '#2a2c30'; x.fillRect(0, 0, AS, AS); return [c, x]; };
  // Atlas A — vertical: 2 rows × 16 standard (128×512) + 16 tall (128×1024); the last tall cell is casing.
  const [cA, xA] = mk();
  const vTrades = [...NIGHT, ...DAY];
  for (let k = 0; k < 32; k++) {
    const x = (k % 16) * 128, y = Math.floor(k / 16) * 512, key = vTrades[k % vTrades.length];
    const d = drawVertical(xA, x, y, 128, 512, key, r, false);
    reg(CAT.v, BY.v, { a: 0, uv: cellUV(x, y, 128, 512), trade: key, gain: d.gain, col: d.col });
  }
  const tallTrades = ['karaoke', 'hotel', 'game', 'izakaya', 'yakiniku', 'ramen', 'netcafe', 'drug', 'juku', 'clinic', 'mahjong', 'bar', 'sushi', 'snack', 'estate'];
  for (let k = 0; k < 15; k++) {
    const x = k * 128, y = 1024, key = tallTrades[k];
    const d = drawVertical(xA, x, y, 128, 1024, key, r, true);
    reg(CAT.t, BY.t, { a: 0, uv: cellUV(x, y, 128, 1024), trade: key, gain: d.gain, col: d.col });
  }
  casing(xA, 1920, 1024, 128, 1024); CAT.casing[0] = cellUV(1920, 1024, 128, 1024, 8);

  // Atlas B — horizontal fascia: 4 × 16 cells of 512×128; the last is casing.
  const [cB, xB] = mk();
  const hTrades = [...NIGHT, ...DAY, ...NIGHT, ...DAY];
  for (let k = 0; k < 63; k++) {
    const x = (k % 4) * 512, y = Math.floor(k / 4) * 128, key = hTrades[k % hTrades.length];
    const d = drawHorizontal(xB, x, y, 512, 128, key, r);
    reg(CAT.h, BY.h, { a: 1, uv: cellUV(x, y, 512, 128), trade: key, gain: d.gain, col: d.col });
  }
  casing(xB, 1536, 1920, 512, 128); CAT.casing[1] = cellUV(1536, 1920, 512, 128, 8);

  // Atlas C — billboards, lanterns, noren, nobori, box signs, logos, gate, awning, casing.
  const [cC, xC] = mk();
  const bbCols = ['#20d0ff', '#b060ff', '#ff6040', '#80c0ff'];
  for (let k = 0; k < 4; k++) {
    const x = (k % 2) * 1024, y = Math.floor(k / 2) * 512;
    drawBillboard(xC, x, y, 1024, 512, k);
    CAT.bb.push({ a: 2, uv: cellUV(x, y, 1024, 512), gain: 1.5, col: hexCol(bbCols[k]) });
  }
  const lanterns = [['#d8141c', '#140a08', '酒'], ['#d8141c', '#140a08', 'やきとり'], ['#f4eedd', '#b0101a', 'おでん'], ['#e01a22', '#141010', '●']];
  lanterns.forEach((L, k) => { drawLantern(xC, k * 256, 1024, 256, 512, ...L); CAT.lantern.push({ a: 2, uv: cellUV(k * 256, 1024, 256, 512, 2), col: hexCol(L[0] === '#f4eedd' ? '#ffd9a0' : '#ff3a1a') }); });
  const norens = [['#1d2a4d', '#ffffff', '居酒屋'], ['#7a1518', '#ffffff', 'らーめん']];
  norens.forEach((N, k) => { drawNoren(xC, 1024 + k * 256, 1024, 256, 512, ...N); CAT.noren.push({ a: 2, uv: cellUV(1024 + k * 256, 1024, 256, 512, 2) }); });
  const noboris = [['#e8102a', '#ffffff', '生ビール190円'], ['#ffd400', '#c00000', '営業中'], ['#0b5fb0', '#ffffff', '飲み放題']];
  noboris.forEach((N, k) => { drawNobori(xC, 1536 + k * 170, 1024, 170, 512, ...N); CAT.nobori.push({ a: 2, uv: cellUV(1536 + k * 170, 1024, 170, 512, 2) }); });
  const squares = [['薬', '#ffeb00', '#0039a6', 'ドラッグ ひかり'], ['酒', '#ffffff', '#111111', '地酒 銘酒'], ['鮨', '#0d2b52', '#ffffff', '一心'], ['質', '#141414', '#ffcc00', 'まるよし'],
    ['湯', '#0058a8', '#ffffff', '銭湯 鈴の湯'], ['歯', '#ffffff', '#0077c8', 'さくら歯科'], ['麺', '#cc0000', '#ffffff', '中華そば'], ['P', '#0050c8', '#ffffff', '24h  ¥300/20分']];
  squares.forEach((S, k) => { const x = k * 256, y = 1536; const d = drawSquare(xC, x, y, 256, 256, S); CAT.s.push({ a: 2, uv: cellUV(x, y, 256, 256), gain: d.gain, col: d.col }); });
  const logos = [[0, '汐見生命', 'SHIOMI LIFE'], [1, '神楽電機', 'KAGURA ELECTRIC'], [2, 'みなも銀行', 'MINAMO BANK']];
  logos.forEach((L, k) => { const x = (k % 2) * 1024, y = 1792 + Math.floor(k / 2) * 128; drawLogo(xC, x, y, 1024, 128, ...L); CAT.logo.push({ a: 2, uv: cellUV(x, y, 1024, 128, 4), gain: 1.7, col: hexCol('#dfe9ff') }); });
  drawGate(xC, 1024, 1920, 512, 128); CAT.gate = { a: 2, uv: cellUV(1024, 1920, 512, 128), gain: 1.45, col: hexCol('#ff2a50') };
  casing(xC, 1536, 1920, 256, 128); CAT.casing[2] = cellUV(1536, 1920, 256, 128, 8);
  drawAwning(xC, 1792, 1920, 256, 128); CAT.awning = cellUV(1792, 1920, 256, 128, 2);

  const tex = c => {
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; return t;
  };
  return [tex(cA), tex(cB), tex(cC)];
}

// ───────────────────────── geometry buffers ─────────────────────────
const WHITE = new THREE.Color(1, 1, 1);
class Buf {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.e = []; this.i = []; this.vc = 0; }
  v(x, y, z, nx, ny, nz, u, v, col, e0, e1) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v); this.c.push(col.r, col.g, col.b); this.e.push(e0, e1); return this.vc++;
  }
  /** Quad from 4 corners (bl, br, tr, tl) with one normal. */
  q(a, b, c, d, nx, ny, nz, uv, col, e0, e1) {
    const k = this.vc, U = uv || ZUV;
    this.v(a[0], a[1], a[2], nx, ny, nz, U.u0, U.v0, col, e0, e1); this.v(b[0], b[1], b[2], nx, ny, nz, U.u1, U.v0, col, e0, e1);
    this.v(c[0], c[1], c[2], nx, ny, nz, U.u1, U.v1, col, e0, e1); this.v(d[0], d[1], d[2], nx, ny, nz, U.u0, U.v1, col, e0, e1);
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aE', new THREE.Float32BufferAttribute(this.e, 2));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const ZUV = { u0: 0, u1: 0, v0: 0, v1: 0 };
/** Vertical quad centred at (cx,cz), right vector X (unit, horizontal), half width hw, y0..y1. Normal = X × up. */
function quadV(B, cx, cz, Xx, Xz, hw, y0, y1, uv, col, e0, e1 = 0) {
  B.q([cx - Xx * hw, y0, cz - Xz * hw], [cx + Xx * hw, y0, cz + Xz * hw], [cx + Xx * hw, y1, cz + Xz * hw], [cx - Xx * hw, y1, cz - Xz * hw], -Xz, 0, Xx, uv, col, e0, e1);
}
function quadH(B, cx, y, cz, Rx, Rz, hw, hd, uv, col, e0, up = true) {
  const Nx = -Rz, Nz = Rx;
  const p0 = [cx - Rx * hw + Nx * hd, y, cz - Rz * hw + Nz * hd], p1 = [cx + Rx * hw + Nx * hd, y, cz + Rz * hw + Nz * hd];
  const p2 = [cx + Rx * hw - Nx * hd, y, cz + Rz * hw - Nz * hd], p3 = [cx - Rx * hw - Nx * hd, y, cz - Rz * hw - Nz * hd];
  if (up) B.q(p0, p1, p2, p3, 0, 1, 0, uv, col, e0, 0); else B.q(p3, p2, p1, p0, 0, -1, 0, uv, col, e0, 0);
}
/** Oriented box: base centre (cx,y0,cz), width w along R=(Rx,Rz), depth d along N=R×up, height h. */
function obox(B, cx, y0, cz, Rx, Rz, w, h, d, uvF, uvB, uvS, col, eF, eB, fl = 0) {
  const Nx = -Rz, Nz = Rx, y1 = y0 + h;
  quadV(B, cx + Nx * d / 2, cz + Nz * d / 2, Rx, Rz, w / 2, y0, y1, uvF, col, eF, fl);
  quadV(B, cx - Nx * d / 2, cz - Nz * d / 2, -Rx, -Rz, w / 2, y0, y1, uvB, col, eB, fl);
  quadV(B, cx + Rx * w / 2, cz + Rz * w / 2, -Nx, -Nz, d / 2, y0, y1, uvS, col, 0, 0);
  quadV(B, cx - Rx * w / 2, cz - Rz * w / 2, Nx, Nz, d / 2, y0, y1, uvS, col, 0, 0);
  quadH(B, cx, y1, cz, Rx, Rz, w / 2, d / 2, uvS, col, 0, true);
  quadH(B, cx, y0, cz, Rx, Rz, w / 2, d / 2, uvS, col, 0, false);
}
/** Square-section tube between two 3D points (neon, wires). (pnx,pny,pnz) orients one face. */
const _d = new THREE.Vector3(), _e = new THREE.Vector3(), _f = new THREE.Vector3(), _pn = new THREE.Vector3();
const C4 = [[1, 1], [-1, 1], [-1, -1], [1, -1]], C3 = [[0, 1.3], [-1.13, -0.65], [1.13, -0.65]];
function tube(B, ax, ay, az, bx, by, bz, r, pnx, pny, pnz, col, e0, e1) {
  _d.set(bx - ax, by - ay, bz - az); const len = _d.length(); if (len < 1e-4) return; _d.divideScalar(len);
  _pn.set(pnx, pny, pnz); _e.crossVectors(_d, _pn); if (_e.lengthSq() < 1e-6) _e.crossVectors(_d, _pn.set(0, 1, 0)); _e.normalize();
  _f.crossVectors(_e, _d).normalize();
  ax -= _d.x * r; ay -= _d.y * r; az -= _d.z * r; bx += _d.x * r; by += _d.y * r; bz += _d.z * r;
  const C = r < 0.02 ? C3 : C4, NC = C.length; // thin wires / hangers: triangular prism (6 tris instead of 8)
  for (let k = 0; k < NC; k++) {
    const [s0, t0] = C[k], [s1, t1] = C[(k + 1) % NC];
    const o0x = (_e.x * s0 + _f.x * t0) * r, o0y = (_e.y * s0 + _f.y * t0) * r, o0z = (_e.z * s0 + _f.z * t0) * r;
    const o1x = (_e.x * s1 + _f.x * t1) * r, o1y = (_e.y * s1 + _f.y * t1) * r, o1z = (_e.z * s1 + _f.z * t1) * r;
    const nx = (o0x + o1x), ny = (o0y + o1y), nz = (o0z + o1z), nl = Math.hypot(nx, ny, nz) || 1;
    B.q([ax + o0x, ay + o0y, az + o0z], [ax + o1x, ay + o1y, az + o1z], [bx + o1x, by + o1y, bz + o1z], [bx + o0x, by + o0y, bz + o0z], nx / nl, ny / nl, nz / nl, null, col, e0, e1);
  }
  STATS.neonSegs++;
}
/** True when (x,z) is on the sidewalk where a crosswalk lands (pedestrians walk straight through there). */
function cwMouth(x, z) {
  let xr = XROADS[0], zr = ZROADS[0];
  for (const q of XROADS) if (Math.abs(q.c - x) < Math.abs(xr.c - x)) xr = q;
  for (const q of ZROADS) if (Math.abs(q.c - z) < Math.abs(zr.c - z)) zr = q;
  const dx = Math.abs(x - xr.c), dz = Math.abs(z - zr.c);
  return (dx > xr.hw + 0.5 && dx < xr.hw + 5.5 && dz > zr.hw - 0.2 && dz < zr.hw + SW + 0.6) ||
         (dz > zr.hw + 0.5 && dz < zr.hw + 5.5 && dx > xr.hw - 0.2 && dx < xr.hw + SW + 0.6);
}
/** Paper lantern: bulged cylinder wrapped with an atlas cell. */
function lantern(B, S, x, yTop, z, R, H, cell, gain, seg = 8, rows = 4) {
  const base = B.vc, U = cell.uv;
  for (let j = 0; j <= rows; j++) {
    const v = j / rows, y = yTop - H + v * H, rad = R * (0.62 + 0.38 * Math.sin(Math.PI * (0.06 + 0.88 * v)));
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, cx = Math.cos(a), sz = Math.sin(a);
      B.v(x + cx * rad, y, z + sz * rad, cx, 0, sz, U.u0 + (U.u1 - U.u0) * (k / seg), U.v0 + (U.v1 - U.v0) * v, WHITE, gain, 0);
    }
  }
  for (let j = 0; j < rows; j++) for (let k = 0; k < seg; k++) {
    const a = base + j * (seg + 1) + k, b = a + seg + 1;
    B.i.push(a, b, a + 1, a + 1, b, b + 1);
  }
  // black rims + hanger
  // caps instead of boxes (2 tris each, not 12): top cap seen from above, bottom cap closes the shade seen from below
  quadH(S, x, yTop + 0.005, z, 1, 0, R * 0.7, R * 0.7, null, RIM, 0, true);
  quadH(S, x, yTop - H, z, 1, 0, R * 0.62, R * 0.62, null, RIM, 0, false);
  STATS.lanterns++;
}
const RIM = new THREE.Color('#141414'), STEEL = new THREE.Color('#3a3d42'), DARKSTEEL = new THREE.Color('#222428'), WIRE = new THREE.Color('#111111');
const LACQUER = new THREE.Color('#6a0d16');

// ───────────────────────── neon shapes (unit box, x right, y up) ─────────────────────────
const circ = (cx, cy, r, n = 14, a0 = 0, a1 = Math.PI * 2) => { const o = []; for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; o.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return o; };
const PICTO = {
  beer: [[[-0.3, -0.45], [0.15, -0.45], [0.15, 0.3], [-0.3, 0.3], [-0.3, -0.45]], [[0.15, 0.15], [0.35, 0.15], [0.35, -0.25], [0.15, -0.25]],
    [[-0.33, 0.3], [-0.25, 0.42], [-0.12, 0.37], [0, 0.45], [0.1, 0.37], [0.18, 0.3]]],
  fish: [circ(-0.08, 0, 0.3, 16).map(([x, y]) => [x, (y) * 0.6]), [[0.2, 0], [0.45, 0.2], [0.45, -0.2], [0.2, 0]], circ(-0.24, 0.05, 0.035, 6)],
  cat: [circ(0, -0.08, 0.28, 16), [[-0.24, 0.07], [-0.2, 0.42], [-0.06, 0.2]], [[0.06, 0.2], [0.2, 0.42], [0.24, 0.07]],
    [[-0.46, -0.06], [-0.16, -0.1]], [[-0.46, -0.2], [-0.16, -0.15]], [[0.46, -0.06], [0.16, -0.1]], [[0.46, -0.2], [0.16, -0.15]],
    circ(-0.1, 0.0, 0.04, 6), circ(0.1, 0.0, 0.04, 6)],
  bowl: [[[-0.44, 0], [0.44, 0]], circ(0, 0, 0.44, 14, Math.PI, Math.PI * 2).map(([x, y]) => [x, y * 0.8]), [[-0.15, -0.4], [0.15, -0.4]],
    [[0.02, 0.06], [0.4, 0.46]], [[0.14, 0.03], [0.48, 0.38]], [[-0.22, 0.08], [-0.16, 0.18], [-0.24, 0.28], [-0.18, 0.4]], [[-0.06, 0.08], [0, 0.18], [-0.08, 0.28], [-0.02, 0.4]]],
  cocktail: [[[-0.35, 0.4], [0.35, 0.4], [0, 0], [-0.35, 0.4]], [[0, 0], [0, -0.36]], [[-0.2, -0.42], [0.2, -0.42]], circ(0.12, 0.27, 0.06, 8), [[0.12, 0.27], [0.3, 0.48]]],
  note: [circ(-0.22, -0.3, 0.12, 10), circ(0.22, -0.2, 0.12, 10), [[-0.1, -0.3], [-0.1, 0.4], [0.34, 0.5], [0.34, -0.2]], [[-0.1, 0.26], [0.34, 0.36]]],
  heart: [(() => { const o = []; for (let k = 0; k <= 24; k++) { const t = (k / 24) * Math.PI * 2; o.push([0.026 * 16 * Math.sin(t) ** 3, 0.026 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) + 0.05]); } return o; })()],
  star: [(() => { const o = []; for (let k = 0; k <= 10; k++) { const a = Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? 0.2 : 0.46; o.push([Math.cos(a) * rr, Math.sin(a) * rr]); } return o; })()],
};
const ARROW = [[[-0.48, 0], [-0.3, 0]], [[-0.24, 0], [-0.06, 0]], [[0, 0], [0.18, 0]], [[0.22, 0.2], [0.44, 0], [0.22, -0.2]]]; // chase segments
const FONT = {
  A: [[[0, 0], [0.5, 1], [1, 0]], [[0.22, 0.42], [0.78, 0.42]]],
  B: [[[0, 0], [0, 1], [0.7, 1], [0.9, 0.86], [0.9, 0.64], [0.7, 0.5], [0, 0.5]], [[0.7, 0.5], [1, 0.36], [1, 0.14], [0.8, 0], [0, 0]]],
  C: [[[1, 0.85], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0], [0.8, 0], [1, 0.15]]],
  E: [[[1, 1], [0, 1], [0, 0], [1, 0]], [[0, 0.5], [0.7, 0.5]]],
  H: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.5], [1, 0.5]]],
  K: [[[0, 0], [0, 1]], [[1, 1], [0, 0.42]], [[0.3, 0.6], [1, 0]]],
  L: [[[0, 1], [0, 0], [1, 0]]],
  N: [[[0, 0], [0, 1], [1, 0], [1, 1]]],
  O: [[[0.3, 0], [0.7, 0], [1, 0.3], [1, 0.7], [0.7, 1], [0.3, 1], [0, 0.7], [0, 0.3], [0.3, 0]]],
  P: [[[0, 0], [0, 1], [0.8, 1], [1, 0.85], [1, 0.65], [0.8, 0.5], [0, 0.5]]],
  R: [[[0, 0], [0, 1], [0.8, 1], [1, 0.85], [1, 0.65], [0.8, 0.5], [0, 0.5]], [[0.5, 0.5], [1, 0]]],
  S: [[[1, 0.85], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.62], [0.2, 0.5], [0.8, 0.5], [1, 0.38], [1, 0.2], [0.8, 0], [0.2, 0], [0, 0.15]]],
  T: [[[0, 1], [1, 1]], [[0.5, 1], [0.5, 0]]],
  2: [[[0, 0.8], [0.2, 1], [0.8, 1], [1, 0.8], [1, 0.6], [0, 0], [1, 0]]],
  4: [[[0.75, 0], [0.75, 1], [0, 0.32], [1, 0.32]]],
};
const WORDS = ['BAR', 'OPEN', 'HOTEL', 'SNACK', '24H'];

// ───────────────────────── module state ─────────────────────────
let ready = false;
let atlasMats = [], neonMat = null, steelMat = null, spillMat = null;
const U = { uTime: { value: 0 }, uGain: { value: 1 }, uNeon: { value: 1 }, uSpill: { value: 1 }, uScrGain: { value: 1.6 }, uScr: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()] } };
const CANDS = []; // light candidates {x,y,z,col,p,ch}
const lights = [], slots = [];
let lightTimer = 0;
const channels = [];
let rrIndex = 0, chRate = 8;
const _cp = new THREE.Vector3();

const FLICK_GLSL = /* glsl */`
float signFlick(float m, float t) {
  if (m < 0.5) return 1.0;
  if (m >= 1000.0) { float k = m - 1000.0; return mod(floor(t * 5.0) - k, 6.0) < 3.0 ? 1.0 : 0.12; }
  float w = fract(sin(floor(t * 0.4 + m * 0.13) * 91.7 + m) * 43758.5453);
  if (w < 0.62) return 1.0;
  float n = fract(sin(floor(t * 14.0) * 12.9898 + m * 78.233) * 43758.5453);
  return n < 0.45 ? 0.08 : 1.0;
}
`;
function atlasMaterial(tex) {
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, vertexColors: true, roughness: 0.55, metalness: 0.05, alphaTest: 0.35 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uGain = U.uGain;
    sh.vertexShader = 'attribute vec2 aE;\nvarying float vEm;\nuniform float uTime;\n' + FLICK_GLSL + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vEm = aE.x * signFlick(aE.y, uTime);');
    sh.fragmentShader = 'varying float vEm;\nuniform float uGain;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vEm * uGain;');
  };
  m.customProgramCacheKey = () => 'yako-sign-atlas';
  return m;
}

// ───────────────────────── facade dressing ─────────────────────────
const KCFG = {
  N: { trade: 0.82, fascia: 1.0, col: 0.92, colStorey: 0.88, both: 9, band: 0.35, tall: 0.42, neon: 0.55, word: 0.3, roof: 0.4, awning: 0.05, nobori: 0.2, box: 0.35, proj: 0.62 },
  C: { trade: 0.45, fascia: 0.95, col: 0.3, colStorey: 0.6, both: 99, band: 0.12, tall: 0.55, neon: 0.18, word: 0.05, roof: 0.25, awning: 0.05, nobori: 0.08, box: 0.15, proj: 0.7 },
  M: { trade: 0.4, fascia: 0.88, col: 0.55, colStorey: 0.6, both: 14, band: 0.18, tall: 0.15, neon: 0.15, word: 0.08, roof: 0.22, awning: 0.3, nobori: 0.15, box: 0.25, proj: 0.6 },
  O: { trade: 0.2, fascia: 0.45, col: 0.04, colStorey: 0.4, both: 99, band: 0.0, tall: 0.04, neon: 0.0, word: 0.0, roof: 0.05, awning: 0.05, nobori: 0.0, box: 0.05, proj: 0.6 },
  R: { trade: 0.05, fascia: 0.35, col: 0.0, colStorey: 0, both: 99, band: 0.0, tall: 0.0, neon: 0.0, word: 0.0, roof: 0.0, awning: 0.3, nobori: 0.05, box: 0.15, proj: 0.55 },
};
function pickTrade(r, p) { return r() < p ? pick(r, NIGHT) : pick(r, DAY); }
function pickCell(list, by, trade, r) { const a = by && by[trade]; return a && a.length && r() < 0.85 ? pick(r, a) : pick(r, list); }

function addCand(x, y, z, col, p, ch = -1) { CANDS.push({ x, y, z, col: col.clone(), p, ch }); }

function spill(SP, f, s, o0, o1, width, col, strength, ch = -1) {
  const tx = f.nz, tz = -f.nx, steps = Math.max(2, Math.ceil((o1 - o0) / 0.9));
  const c = col.clone().multiplyScalar(strength);
  for (let k = 0; k < steps; k++) {
    const a = o0 + (o1 - o0) * k / steps, b = o0 + (o1 - o0) * (k + 1) / steps, wa = width * (1 + 0.5 * (a - o0) / Math.max(1, o1 - o0)), wb = width * (1 + 0.5 * (b - o0) / Math.max(1, o1 - o0));
    const mx = f.x + tx * s + f.nx * (a + b) / 2, mz = f.z + tz * s + f.nz * (a + b) / 2;
    const y = groundY(mx, mz) + 0.02;
    const P = (ss, oo) => [f.x + tx * ss + f.nx * oo, y, f.z + tz * ss + f.nz * oo];
    SP.q(P(s - wa / 2, a), P(s + wa / 2, a), P(s + wb / 2, b), P(s - wb / 2, b), 0, 1, 0, { u0: 0, u1: 1, v0: k / steps, v1: (k + 1) / steps }, c, ch, 0);
  }
  STATS.spill++;
}

function neonLoop(NB, pts, toWorld, r, col, e0, e1) {
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = toWorld(pts[k]), b = toWorld(pts[k + 1]);
    tube(NB, a[0], a[1], a[2], b[0], b[1], b[2], r, a[3], 0, a[4], col, e0, e1);
  }
}

function dressFacade(f, idx, BA, SP, NB, ST) {
  const r = rng(90001 + idx * 7919);
  const K = KCFG[f.kind] || KCFG.M; const kind = f.kind;
  const tx = f.nz, tz = -f.nx, nx = f.nx, nz = f.nz;
  const W = (s, o) => [f.x + tx * s + nx * o, f.z + tz * s + nz * o];
  const gH = f.groundH ?? 4.2, upper = Math.max(0, (f.floors || 2) - 1);
  let fh = upper > 0 ? (f.h - gH) / upper : 3.3; if (!(fh > 2.6 && fh < 5)) fh = 3.3;
  const alley = !!f.alley, w = f.w;
  if (w < 1.6) return;
  const cas = CAT.casing;
  const tradeP = alley ? 0.92 : K.trade;
  const signCol = new THREE.Color();

  // ── tenants + ground floor (fascia, lanterns, noren, awnings, spill)
  const tenants = [];
  if (f.shop) {
    let s = -w / 2 + 0.25; const end = w / 2 - 0.25;
    while (end - s > 1.8) { let tw = alley ? rand(r, 2.6, 4.2) : rand(r, 3.4, 7.2); if (end - s - tw < 2.2) tw = end - s; tenants.push([s, s + tw, pickTrade(r, tradeP)]); s += tw; }
  }
  for (const [a, b, trade] of tenants) {
    const tw = b - a, cs = (a + b) / 2;
    if (r() < (alley ? 0.92 : K.fascia)) {
      const cell = pickCell(CAT.h, BY.h, trade, r);
      const big = kind === 'C' || kind === 'O';
      let y1 = Math.min(gH - 0.12, big ? 5.2 : 4.0), hh = big ? 1.0 : (alley ? 0.55 : 0.72);
      let y0 = y1 - hh; if (y0 < 2.35) { y0 = 2.35; y1 = y0 + hh; }
      const sw = Math.min(tw - 0.3, hh * 4.6), [cx, cz] = W(cs, 0.26);
      obox(BA[1], cx, y0, cz, tx, tz, sw, hh, 0.22, cell.uv, cas[1], cas[1], WHITE, cell.gain, 0, r() < 0.04 ? 1 + idx : 0);
      STATS.signs++;
      if (cell.gain > 1.2) { const [lx, lz] = W(cs, 1.4); addCand(lx, y0, lz, cell.col, sw * hh * cell.gain * 0.5); }
      spill(SP, f, cs, 0.05, alley ? 1.7 : 5.2, sw * 1.05, cell.col, 0.32);
      if ((kind === 'N' || alley) && r() < 0.3) { // neon outline around the fascia
        const nc = hexCol(pick(r, NEON_COLS)), o = 0.39, m = 0.07;
        const pts = [[cs - sw / 2 - m, y0 - m], [cs + sw / 2 + m, y0 - m], [cs + sw / 2 + m, y1 + m], [cs - sw / 2 - m, y1 + m], [cs - sw / 2 - m, y0 - m]];
        neonLoop(NB, pts, ([s, y]) => { const [x, z] = W(s, o); return [x, y, z, nx, nz]; }, 0.022, nc, 1, r() < 0.15 ? 1 + idx * 3 : 0);
      }
    }
    // shop window light
    const warm = trade === 'conbini' || trade === 'drug' || trade === 'yen100' ? hexCol('#e6f4ff') : hexCol(pick(r, ['#ffd9a8', '#ffe4c0', '#fff0dc']));
    spill(SP, f, cs, 0.05, alley ? 1.6 : 4.2, tw * 0.9, warm, trade === 'conbini' ? 0.5 : 0.28);
    // izakaya: lanterns + noren
    const izakaya = trade === 'izakaya' || trade === 'yakitori' || trade === 'oden';
    if (izakaya && (kind === 'N' || kind === 'M' || alley) && tw > 2.2) {
      const cell = trade === 'oden' ? CAT.lantern[2] : trade === 'yakitori' ? CAT.lantern[1] : CAT.lantern[r() < 0.5 ? 0 : 3];
      const sides = tw > 3.4 ? [a + 0.45, b - 0.45] : [r() < 0.5 ? a + 0.45 : b - 0.45];
      for (const s of sides) {
        const [bx, bz] = W(s, 0.06), [lx, lz] = W(s, 0.48);
        tube(ST, bx, 2.95, bz, lx, 2.95, lz, 0.02, 0, 1, 0, DARKSTEEL, 0, 0);
        tube(ST, lx, 2.95, lz, lx, 2.82, lz, 0.008, nx, 0, nz, WIRE, 0, 0);
        lantern(BA[2], ST, lx, 2.82, lz, 0.27, 0.74, cell, 1.9);
        addCand(lx, 2.5, lz, cell.col, 1.0);
      }
      const nw = Math.min(1.8, tw - 1.1);
      if (nw > 0.8) {
        const nc = CAT.noren[trade === 'izakaya' ? 0 : r() < 0.5 ? 0 : 1], U0 = nc.uv;
        const [rx0, rz0] = W(cs - nw / 2 - 0.05, 0.2), [rx1, rz1] = W(cs + nw / 2 + 0.05, 0.2);
        tube(ST, rx0, 2.18, rz0, rx1, 2.18, rz1, 0.015, nx, 0, nz, hexCol('#5a3a1a'), 0, 0);
        for (let p = 0; p < 3; p++) {
          const s0 = cs - nw / 2 + p * nw / 3, u0 = U0.u0 + (U0.u1 - U0.u0) * p / 3, u1 = U0.u0 + (U0.u1 - U0.u0) * (p + 1) / 3;
          const [px, pz] = W(s0 + nw / 6, 0.2 + (p - 1) * 0.004);
          quadV(BA[2], px, pz, tx, tz, nw / 6 - 0.02, 1.42, 2.16, { u0, u1, v0: U0.v0, v1: U0.v1 }, WHITE, 0.55, 0);
        }
      }
    } else if (r() < K.awning && tw > 2.4 && gH > 3.2) {
      const ya = Math.min(gH - 0.08, 3.25), out = 1.05, drop = 0.42, aw = tw - 0.3;
      if (ya - drop - 0.28 > 2.25) {
        const col = hexCol(pick(r, ['#c8202a', '#1f6e3a', '#1f3f8a', '#d87a10', '#5a2a6a', '#8a1a1a']));
        const P = (s, o, y) => { const [x, z] = W(s, o); return [x, y, z]; };
        BA[2].q(P(cs - aw / 2, out, ya - drop), P(cs + aw / 2, out, ya - drop), P(cs + aw / 2, 0.03, ya), P(cs - aw / 2, 0.03, ya), nx * 0.4, 0.9, nz * 0.4, CAT.awning, col, 0.12, 0);
        const [vx, vz] = W(cs, out);
        quadV(BA[2], vx, vz, tx, tz, aw / 2, ya - drop - 0.28, ya - drop, CAT.awning, col, 0.12, 0);
        quadV(BA[2], vx - nx * 0.01, vz - nz * 0.01, -tx, -tz, aw / 2, ya - drop - 0.28, ya - drop, CAT.awning, col.clone().multiplyScalar(0.6), 0.05, 0);
      }
    }
    let nbOK = false, nb, s, px, pz;
    if (r() < K.nobori && !alley) { nb = pick(r, CAT.nobori); s = r() < 0.5 ? a + 0.35 : b - 0.35; [px, pz] = W(s, 0.55); nbOK = !cwMouth(px, pz); }
    if (nbOK) { // nobori flag on a pole at the shop front (never in a crosswalk mouth)
      tube(ST, px, CURB, pz, px, CURB + 2.6, pz, 0.018, nx, 0, nz, hexCol('#b8b8b8'), 0, 0);
      const [fx, fz] = W(s + 0.25, 0.55);
      quadV(BA[2], fx, fz, tx, tz, 0.22, CURB + 0.7, CURB + 2.5, nb.uv, WHITE, 0.25, 0);
      quadV(BA[2], fx - nx * 0.005, fz - nz * 0.005, -tx, -tz, 0.22, CURB + 0.7, CURB + 2.5, nb.uv, WHITE, 0.25, 0);
      addCircle(px, pz, 0.05, 2.6, 'nobori');
    }
  }

  // ── projecting vertical signs (袖看板), stacked one per storey per tenant
  const projMax = alley ? 0.62 : clamp(rand(r, 0.5, 0.78), 0.5, 0.78);
  const edges = [];
  if (upper > 0 && r() < (alley ? 0.65 : K.col)) {
    const sE = w / 2 - 0.5;
    if (w > K.both) edges.push(-sE, sE); else edges.push(r() < 0.5 ? -sE : sE);
  }
  for (const sE of edges) {
    const tall = !alley && upper >= 3 && r() < K.tall;
    if (tall) {
      const cell = pickCell(CAT.t, BY.t, pickTrade(r, tradeP), r);
      const sw = kind === 'C' ? rand(r, 1.05, 1.25) : rand(r, 0.85, 1.05);
      const y0 = Math.max(3.2, gH + 0.3), y1 = Math.min(f.h - 0.7, y0 + sw * rand(r, 6.5, 8.5));
      if (y1 - y0 > 4) {
        const oc = 0.2 + sw / 2, [cx, cz] = W(sE, oc);
        obox(BA[0], cx, y0, cz, nx, nz, sw, y1 - y0, 0.3, cell.uv, cell.uv, cas[0], WHITE, cell.gain, cell.gain, r() < 0.05 ? 7 + idx : 0);
        STATS.signs++;
        // steel brackets
        for (const yy of [y0 + 0.4, (y0 + y1) / 2, y1 - 0.4]) { const [ax, az] = W(sE, 0.0), [bx, bz] = W(sE, 0.22); tube(ST, ax, yy, az, bx, yy, bz, 0.04, tx, 0, tz, STEEL, 0, 0); }
        // neon outline in the sign's plane (normal = tangent)
        if (r() < 0.75) {
          const nc = hexCol(pick(r, NEON_COLS)), m = 0.06;
          const pts = [[0.2 - m, y0 - m], [0.2 + sw + m, y0 - m], [0.2 + sw + m, y1 + m], [0.2 - m, y1 + m], [0.2 - m, y0 - m]];
          neonLoop(NB, pts, ([o, y]) => { const [x, z] = W(sE, o); return [x, y, z, tx, tz]; }, 0.025, nc, 1, r() < 0.2 ? 11 + idx : 0);
        }
        const [lx, lz] = W(sE + (sE > 0 ? -1.2 : 1.2), 1.4);
        addCand(lx, Math.min(y0 + 2.5, 8), lz, cell.col, 2.2);
        spill(SP, f, sE + (sE > 0 ? -0.6 : 0.6), 0.1, 3.4, 2.0, cell.col, 0.22);
        continue;
      }
    }
    const storeys = alley ? Math.min(upper, 2) : upper;
    const sw = projMax, oc = 0.15 + sw / 2;
    for (let k = 0; k < storeys; k++) {
      if (r() > (alley ? 0.8 : K.colStorey)) continue;
      const yb = gH + k * fh, y0 = Math.max(3.0, yb + 0.22), y1 = Math.min(yb + fh - 0.22, f.h - 0.35);
      if (y1 - y0 < 1.1) continue;
      const hh = Math.min(y1 - y0, sw * 4.6), ys = y0 + (y1 - y0 - hh) / 2;
      const cell = pickCell(CAT.v, BY.v, pickTrade(r, tradeP), r), [cx, cz] = W(sE, oc);
      obox(BA[0], cx, ys, cz, nx, nz, sw, hh, 0.18, cell.uv, cell.uv, cas[0], WHITE, cell.gain, cell.gain, r() < 0.04 ? 3 + idx * 5 + k : 0);
      STATS.signs++;
      const [ax, az] = W(sE, 0), [bx, bz] = W(sE, 0.16);
      tube(ST, ax, ys + hh - 0.15, az, bx, ys + hh - 0.15, bz, 0.03, tx, 0, tz, STEEL, 0, 0);
      tube(ST, ax, ys + 0.15, az, bx, ys + 0.15, bz, 0.03, tx, 0, tz, STEEL, 0, 0);
      if (k < 2) { const [lx, lz] = W(sE + (sE > 0 ? -0.6 : 0.6), 1.2); addCand(lx, ys + hh * 0.5, lz, cell.col, sw * hh * cell.gain * 0.35); }
    }
    if (storeys > 0) spill(SP, f, sE + (sE > 0 ? -0.4 : 0.4), 0.1, alley ? 1.6 : 2.8, 1.4, CAT.v[idx % CAT.v.length].col, 0.14);
  }

  // ── small projecting box signs (薬, 歯, 湯 …) at ~3.2 m
  if (f.shop && r() < (alley ? 0.3 : K.box) && w > 3) {
    const cell = pick(r, CAT.s), s = rand(r, -w / 2 + 1.2, w / 2 - 1.2), bw = 0.62, [cx, cz] = W(s, 0.14 + bw / 2);
    obox(BA[2], cx, Math.max(3.05, Math.min(gH + 0.3, 4.4)), cz, nx, nz, bw, bw, 0.2, cell.uv, cell.uv, cas[2], WHITE, cell.gain, cell.gain, 0);
    const [ax, az] = W(s, 0), [bx, bz] = W(s, 0.14), yb = Math.max(3.05, Math.min(gH + 0.3, 4.4)) + bw / 2;
    tube(ST, ax, yb, az, bx, yb, bz, 0.035, tx, 0, tz, STEEL, 0, 0);
    STATS.signs++;
  }

  // ── flat band signs on the wall, one per storey per tenant
  if (upper > 0 && K.band > 0) {
    for (let k = 0; k < upper; k++) {
      if (r() > (alley ? K.band * 0.5 : K.band)) continue;
      const yb = gH + k * fh, bh = 0.78, y0 = yb + 0.12;
      if (y0 + bh > f.h - 0.4) break;
      const bw = Math.min(w - 2.6, bh * 4.6); if (bw < 1.6) break;
      const s = rand(r, -(w - 2.6 - bw) / 2, (w - 2.6 - bw) / 2), cell = pickCell(CAT.h, BY.h, pickTrade(r, tradeP), r), [cx, cz] = W(s, 0.06);
      obox(BA[1], cx, y0, cz, tx, tz, bw, bh, 0.1, cell.uv, cas[1], cas[1], WHITE, cell.gain * 0.9, 0, 0);
      STATS.signs++;
    }
  }

  // ── neon pictograms and words on the wall (storey 1–2)
  if (upper > 0 && !alley && r() < K.neon && w > 3.4) {
    const shape = PICTO[pick(r, Object.keys(PICTO))], sz = rand(r, 1.0, 1.45), s = rand(r, -w / 2 + 1.3, w / 2 - 1.3);
    const yc = gH + fh * 0.55 + (upper > 1 && r() < 0.4 ? fh : 0);
    if (yc + sz / 2 < f.h - 0.3) {
      const nc = hexCol(pick(r, NEON_COLS)), fl = r() < 0.25 ? 21 + idx : 0;
      for (const pl of shape) neonLoop(NB, pl, ([u, v]) => { const [x, z] = W(s + u * sz, 0.07); return [x, yc + v * sz, z, nx, nz]; }, 0.022, nc, 1, fl);
      const [lx, lz] = W(s, 1.2); addCand(lx, yc, lz, nc, 1.2);
    }
  }
  if (upper > 0 && !alley && r() < K.word && w > 4.5) {
    const word = pick(r, WORDS), lh = rand(r, 0.5, 0.7), lw = lh * 0.62, gap = lh * 0.24, total = word.length * (lw + gap) - gap;
    if (total < w - 2) {
      const s0 = rand(r, -w / 2 + 1, w / 2 - 1 - total), y0 = gH + (r() < 0.5 ? 0.25 : fh + 0.25), nc = hexCol(pick(r, NEON_COLS));
      if (y0 + lh < f.h - 0.3) {
        Array.from(word).forEach((chr, i) => {
          const gl = FONT[chr]; if (!gl) return;
          for (const pl of gl) neonLoop(NB, pl, ([u, v]) => { const [x, z] = W(s0 + i * (lw + gap) + u * lw, 0.07); return [x, y0 + v * lh, z, nx, nz]; }, 0.02, nc, 1, i === 1 && r() < 0.3 ? 31 + idx : 0);
        });
      }
    }
  }
  // chasing arrow pointing at a door
  if (tenants.length && (kind === 'N' || alley) && r() < 0.18) {
    const [a, b] = tenants[0], dir = r() < 0.5 ? 1 : -1, s = (a + b) / 2, nc = hexCol(pick(r, NEON_COLS)), y = Math.min(gH + 0.35, f.h - 0.5);
    ARROW.forEach((pl, k) => neonLoop(NB, pl, ([u, v]) => { const [x, z] = W(s + u * 1.2 * dir, 0.07); return [x, y + v * 1.2, z, nx, nz]; }, 0.024, nc, 1, 1000 + k));
  }

  // ── rooftop: billboard in the frame, or a box sign on legs, or a corporate logo
  if (f.roofFrame) {
    const R = f.roofFrame, bw = R.w - 0.1, y0 = R.y0 + 0.9, y1 = R.y1, o = -R.back + 0.14;
    const wide = bw / Math.max(0.5, y1 - y0) > 3.4, cell = wide ? pick(r, CAT.h) : pick(r, CAT.bb), [cx, cz] = W(0, o);
    obox(BA[cell.a], cx, y0, cz, tx, tz, bw, y1 - y0, 0.1, cell.uv, cas[cell.a], cas[cell.a], WHITE, cell.gain * (wide ? 1 : 1.0), 0, 0);
    STATS.signs++;
    for (let k = -1; k <= 1; k++) { // flood lamps on arms
      const s = k * bw * 0.33, [ax, az] = W(s, o + 0.06), [bx, bz] = W(s, o + 0.9);
      tube(ST, ax, y0 - 0.1, az, bx, y0 - 0.25, bz, 0.03, tx, 0, tz, STEEL, 0, 0);
      tube(NB, bx, y0 - 0.25, bz, bx + nx * 0.05, y0 - 0.2, bz + nz * 0.05, 0.07, tx, 0, tz, hexCol('#fff3d6'), 0.8, 0);
    }
  } else if ((kind === 'N' || kind === 'M' || kind === 'C') && r() < K.roof && w > 4.5 && !alley) {
    const bw = Math.min(w - 1.5, rand(r, 4.5, 8.5)), bh = bw / 4.2, y0 = f.h + 1.0, o = -0.9;
    const cell = pickCell(CAT.h, BY.h, pickTrade(r, tradeP), r), [cx, cz] = W(0, o);
    obox(BA[1], cx, y0, cz, tx, tz, bw, bh, 0.25, cell.uv, cell.uv, cas[1], WHITE, cell.gain, cell.gain, 0);
    STATS.signs++;
    for (const sg of [-0.42, 0, 0.42]) {
      const [lx, lz] = W(sg * bw, o), [bx, bz] = W(sg * bw, o - 1.2);
      tube(ST, lx, f.h, lz, lx, y0, lz, 0.05, tx, 0, tz, STEEL, 0, 0);
      tube(ST, bx, f.h, bz, lx, y0 + bh * 0.5, lz, 0.035, tx, 0, tz, STEEL, 0, 0);
    }
  }
  if (kind === 'O' && f.h > 30 && w >= 12 && r() < 0.6) {
    const cell = pick(r, CAT.logo), lw = Math.min(w * 0.62, 16), lh = lw / 8, y1 = f.h - 1.3, [cx, cz] = W(0, 0.08);
    quadV(BA[2], cx, cz, tx, tz, lw / 2, y1 - lh, y1, cell.uv, WHITE, cell.gain, 0);
    STATS.signs++;
  }
  // C towers: occasional tall flat banner high up (department-store style)
  if (kind === 'C' && f.h > 24 && w > 10 && r() < 0.35) {
    const cell = pick(r, CAT.t), bw = rand(r, 1.6, 2.2), y1 = f.h - 2, y0 = Math.max(gH + 2, y1 - bw * 7.5), s = rand(r, -w / 2 + 2, w / 2 - 2), [cx, cz] = W(s, 0.1);
    if (y1 - y0 > 6) { obox(BA[0], cx, y0, cz, tx, tz, bw, y1 - y0, 0.12, cell.uv, cas[0], cas[0], WHITE, cell.gain, 0, 0); STATS.signs++; }
  }
}

// ───────────────────────── lantern strings, gate ─────────────────────────
function catenary(ST, BA, ax, ay, az, bx, by, bz, sag, nLant, R, H, cellPick, gain, r) {
  const N = 8; let px = ax, py = ay, pz = az;
  const at = t => [ax + (bx - ax) * t, ay + (by - ay) * t - sag * 4 * t * (1 - t), az + (bz - az) * t];
  for (let k = 1; k <= N; k++) { const [x, y, z] = at(k / N); tube(ST, px, py, pz, x, y, z, 0.01, 0, 1, 0, WIRE, 0, 0); px = x; py = y; pz = z; }
  for (let k = 0; k < nLant; k++) {
    const t = (k + 0.5) / nLant, [x, y, z] = at(t), drop = 0.1;
    tube(ST, x, y, z, x, y - drop, z, 0.006, 1, 0, 0, WIRE, 0, 0);
    lantern(BA[2], ST, x, y - drop, z, R, H, cellPick(r), gain, 7, 4);
  }
}
function lanternStrings(ST, BA) {
  const r = rng(4242);
  const LL = ZROADS[2]; // Lantern Lane z = -80
  const zA = LL.c - LL.hw - SW + 0.15, zB = LL.c + LL.hw + SW - 0.15;
  const okKind = k => k === 'N' || k === 'M' || k === 'C';
  for (let i = 0; i < XROADS.length - 1; i++) {
    const bN = blockIJ(i, 1), bS = blockIJ(i, 2);
    if (!okKind(bN.kind) || !okKind(bS.kind)) continue;
    const x0 = XROADS[i].c + XROADS[i].hw + 3.5, x1 = XROADS[i + 1].c - XROADS[i + 1].hw - 3.5;
    for (let x = x0; x <= x1; x += rand(r, 5.2, 6.4)) {
      const beni = bN.kind === 'N' || bS.kind === 'N';
      // anchors on the wall line, 6.1 m; lantern bottoms stay above 4.6 m over the road
      catenary(ST, BA, x, 6.1, zA, x + rand(r, -0.6, 0.6), 6.1, zB, 0.6, 5, 0.2, 0.48, rr => CAT.lantern[beni ? (rr() < 0.7 ? 3 : 0) : 3], 1.7, r);
      for (const z of [zA, zB]) obox(ST, x, 5.95, z, 1, 0, 0.12, 0.3, 0.12, null, null, null, STEEL, 0, 0);
    }
  }
  // yokochō alleys through every N block
  for (const b of BLOCKS) {
    if (b.kind !== 'N') continue;
    const L = { x0: b.x0 + SW, x1: b.x1 - SW, z0: b.z0 + SW, z1: b.z1 - SW }, a = 1.6, y = 3.55;
    // east–west alley at z = cz
    let side = 1;
    for (let x = L.x0 + 1.5; x + 2.8 < L.x1 - 1; x += 2.8) {
      if (Math.abs(x + 1.4 - b.cx) < 2.4) { side = -side; continue; }
      catenary(ST, BA, x, y, b.cz + a * side, x + 2.8, y, b.cz - a * side, 0.3, 2, 0.13, 0.32, rr => CAT.lantern[rr() < 0.6 ? 3 : (rr() < 0.5 ? 0 : 1)], 1.8, r);
      side = -side;
    }
    side = 1;
    for (let z = L.z0 + 1.5; z + 2.8 < L.z1 - 1; z += 2.8) {
      if (Math.abs(z + 1.4 - b.cz) < 2.4) { side = -side; continue; }
      catenary(ST, BA, b.cx + a * side, y, z, b.cx - a * side, y, z + 2.8, 0.3, 2, 0.13, 0.32, rr => CAT.lantern[rr() < 0.6 ? 3 : (rr() < 0.5 ? 0 : 2)], 1.8, r);
      side = -side;
    }
    addCand(b.cx, 3.0, b.cz, hexCol('#ff4a20'), 1.6);
  }
}
function gate(ST, BA, NB, SP) {
  const X = XROADS[4].c, CH = ZROADS[3]; // Beni Alley meets Chuo Avenue
  const z = CH.c - CH.hw - 9.5, px = 4.6; // north mouth, beyond the crosswalk and stop line
  for (const sg of [-1, 1]) {
    const x = X + sg * px;
    obox(ST, x, CURB, z, 1, 0, 0.42, 6.9, 0.42, null, null, null, LACQUER, 0, 0);
    obox(ST, x, CURB + 6.9, z, 1, 0, 0.6, 0.18, 0.6, null, null, null, DARKSTEEL, 0, 0);
    obox(ST, x, CURB, z, 1, 0, 0.6, 0.35, 0.6, null, null, null, DARKSTEEL, 0, 0);
    addCircle(x, z, 0.32, 7, 'gate');
    const nc = hexCol('#ff2a50');
    for (const fz of [-1, 1]) tube(NB, x - 0.12, CURB + 0.5, z + fz * 0.23, x - 0.12, CURB + 6.7, z + fz * 0.23, 0.028, 0, 0, fz, nc, 1.1, 0), tube(NB, x + 0.12, CURB + 0.5, z + fz * 0.23, x + 0.12, CURB + 6.7, z + fz * 0.23, 0.028, 0, 0, fz, nc, 1.1, 0);
    // a lantern on each pillar face
    for (const fz of [-1, 1]) lantern(BA[2], ST, x, 3.9, z + fz * 0.5, 0.24, 0.66, CAT.lantern[0], 1.9);
  }
  // beam + sign panel (bottom 5.1 m > 4.6 m clearance)
  obox(ST, X, 6.62, z, 1, 0, px * 2 + 0.6, 0.22, 0.34, null, null, null, LACQUER, 0, 0);
  const g = CAT.gate;
  obox(BA[2], X, 5.1, z, 1, 0, 6.0, 1.5, 0.3, g.uv, g.uv, CAT.casing[2], WHITE, g.gain, g.gain, 0);
  STATS.signs++;
  const nc = hexCol('#ff3d7a'), gold = hexCol('#ffc84a');
  for (const fz of [-1, 1]) {
    const zz = z + fz * 0.17;
    const rect = [[X - 3.08, 5.02], [X + 3.08, 5.02], [X + 3.08, 6.68], [X - 3.08, 6.68], [X - 3.08, 5.02]];
    for (let k = 0; k < 4; k++) tube(NB, rect[k][0], rect[k][1], zz, rect[k + 1][0], rect[k + 1][1], zz, 0.03, 0, 0, fz, gold, 1, 0);
    // arch of light over the beam
    let prev = null;
    for (let k = 0; k <= 16; k++) {
      const t = k / 16, x = X - px + t * px * 2, y = 6.9 + Math.sin(Math.PI * t) * 1.5;
      if (prev) tube(NB, prev[0], prev[1], zz, x, y, zz, 0.035, 0, 0, fz, nc, 1, k % 5 === 0 ? 1077 : 0);
      prev = [x, y];
    }
  }
  for (let k = 1; k < 8; k++) { const t = k / 8, x = X - px + t * px * 2, y = 6.9 + Math.sin(Math.PI * t) * 1.5; tube(ST, x, 6.84, z, x, y, z, 0.025, 0, 0, 1, DARKSTEEL, 0, 0); }
  addCand(X, 3.6, z + 5.5, hexCol('#ff2a50'), 3); // far enough from the panel that it lights the street, not the lettering
  addCand(X, 3.6, z - 5.5, hexCol('#ff2a50'), 2.5);
  const fakeF = { x: X, z: z, nx: 0, nz: 1 };
  spill(SP, fakeF, 0, -6, 7, 7, hexCol('#ff2a50'), 0.35);
}

// ───────────────────────── LED screens ─────────────────────────
// Each of the four channels owns one portrait canvas (aspect = median of the screens it feeds) and plays its own
// programme of invented adverts, 6–9 s each, with cut / wipe / dip / push / blinds / iris transitions. Every TK seconds
// all four channels synchronise for a "takeover" (greeting slide, then the BRUCE RUN poster). Slides are drawn in a
// logical space LH = 640 tall, W = 640 × aspect wide; the canvas is redrawn a few times a second (≤ 1 upload per frame).
const LH = 640;
const LAT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const COND = '"Avenir Next Condensed", "Helvetica Neue", "Arial Narrow", Arial, sans-serif';
const MONO = 'Menlo, "SF Mono", Consolas, monospace';
const TICKER = '灯町スクランブル、今夜も人の波 ▶ 汐見大通り 夜間工事のお知らせ ▶ 夜鷹線 終電は 0:42 発 ▶ 運河スプリント 今週末開催 ▶ 映画「終電のあとで」3月19日公開 ▶ 星空ファイブ 灯町アリーナ公演 チケット発売中 ▶ 雨の日は足元にご注意ください ▶ ';
const STOCKS = [['灯町電力', 2841, 1], ['夜鷹鉄道', 1376, -1], ['ひかる飲料', 3920, 1], ['鶴丸フーズ', 1188, 1], ['汐見重工', 642, -1], ['紅屋百貨店', 2255, -1], ['ネオン通信', 5310, 1], ['月光銀行', 918, 1]];
const PROG = [ // per-channel playlists (the two personal slides sit early so they show within the first minute)
  ['soda', 'hello', 'weather', 'idol', 'ramen', 'film', 'stocks', 'tour', 'rail', 'promo'],
  ['film', 'weather', 'bruce', 'ramen', 'rail', 'soda', 'idol', 'stocks', 'safety', 'tour'],
  ['idol', 'rail', 'stocks', 'soda', 'tour', 'film', 'hello', 'weather', 'promo', 'ramen'],
  ['weather', 'tour', 'film', 'stocks', 'idol', 'bruce', 'ramen', 'safety', 'soda', 'rail'],
];
const TRANS = ['wipe', 'dip', 'push', 'cut', 'blinds', 'iris'];
const TK = 120, TK_OFF = 40, TK_LEN = 16, TR_LEN = 0.6; // takeover every 2 min (first at 40 s), 8 s + 8 s
const PL = PROG.map((list, c) => {
  const r = rng(777 + c * 31), cum = [0], dur = [], tr = [];
  for (let k = 0; k < list.length; k++) { dur.push(rand(r, 6, 9)); cum.push(cum[k] + dur[k]); tr.push(TRANS[(k + c * 2) % TRANS.length]); }
  return { list, cum, tr, total: cum[list.length], off: c * 2.3 };
});
const _sa = { name: '', t0: 0, tr: 'cut' }, _sb = { name: '', t0: 0, tr: 'cut' };
function slideAt(c, t, o) {
  const ph = (((t - TK_OFF) % TK) + TK) % TK, ws = t - ph, d = c * 0.22;
  if (t >= TK_OFF && ph >= d && ph < TK_LEN + d) {
    const second = ph >= d + TK_LEN / 2;
    o.name = second ? 'bruce' : 'hello'; o.t0 = ws + d + (second ? TK_LEN / 2 : 0); o.tr = second ? 'push' : 'iris'; return o;
  }
  const P = PL[c], lt = t + P.off, m = ((lt % P.total) + P.total) % P.total;
  let k = 0; while (k < P.list.length - 1 && P.cum[k + 1] <= m) k++;
  o.name = P.list[k]; o.t0 = t - (m - P.cum[k]); o.tr = P.tr[k];
  const end = ws + d + TK_LEN; // just after a takeover: wipe back into the programme
  if (t >= TK_OFF && t >= end && o.t0 < end) { o.t0 = end; o.tr = 'wipe'; }
  return o;
}
const pad2 = n => String(n).padStart(2, '0');
const hm = h => { h = ((h % 24) + 24) % 24; const hh = Math.floor(h), mm = Math.floor((h - hh) * 60); return [hh, mm]; };
function ltext(ctx, s, x, y, size, col, weight = '800', fam = JP_FONT, align = 'left', maxW = 0) {
  ctx.font = `${weight} ${size}px ${fam}`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = col;
  if (maxW) { const m = ctx.measureText(s).width; if (m > maxW) { ctx.save(); ctx.translate(x, y); ctx.scale(maxW / m, 1); ctx.fillText(s, 0, 0); ctx.restore(); return; } }
  ctx.fillText(s, x, y);
}
function spaced(ctx, s, cx, y, size, col, sp, weight = '700', fam = LAT, maxW = 1e9) {
  ctx.font = `${weight} ${size}px ${fam}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.fillStyle = col;
  const ch = Array.from(s), ws = ch.map(c => ctx.measureText(c).width), tot = ws.reduce((a, b) => a + b, 0) + sp * (ch.length - 1);
  const k = tot > maxW ? maxW / tot : 1; ctx.save(); ctx.translate(cx - tot * k / 2, y); ctx.scale(k, 1);
  let x = 0; for (let i = 0; i < ch.length; i++) { ctx.fillText(ch[i], x, 0); x += ws[i] + sp; } ctx.restore();
}
function tickerBar(ctx, W, y, h, t, bg, fg, text, speed = 120) {
  ctx.fillStyle = bg; ctx.fillRect(0, y, W, h);
  ctx.font = `800 ${Math.round(h * 0.56)}px ${JP_FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = fg;
  const tw = ctx.measureText(text).width, off = (t * speed) % tw; ctx.fillText(text + text, -off, y + h / 2);
}
function skyline(ctx, W, y, col, seed, win) {
  const r = rng(seed); ctx.fillStyle = col; let x = -10;
  while (x < W + 10) {
    const w = rand(r, 18, 46), h = rand(r, 30, 130); ctx.fillRect(x, y - h, w + 1, h + 400);
    if (win) { ctx.fillStyle = win; for (let wy = y - h + 8; wy < y - 6; wy += 11) for (let wx = x + 4; wx < x + w - 6; wx += 9) if (r() < 0.35) ctx.fillRect(wx, wy, 4, 5); ctx.fillStyle = col; }
    x += w + rand(r, 0, 6);
  }
}
function runner(ctx, x, y, s, ph, col) { // simple running figure, ph = stride phase (radians)
  const sw = Math.sin(ph), cw = Math.cos(ph);
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const hip = [0, -40 + Math.abs(cw) * 3], neck = [8, -78 + Math.abs(cw) * 3];
  ctx.beginPath(); ctx.arc(14, -94 + Math.abs(cw) * 3, 11, 0, 7); ctx.fill();
  ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(hip[0], hip[1]); ctx.lineTo(neck[0], neck[1]); ctx.stroke();
  const leg = (a, lw) => { const kx = hip[0] + Math.sin(a) * 22, ky = hip[1] + Math.cos(a) * 22; const b = a - 0.9 - Math.max(0, -Math.sin(a)) * 0.6;
    ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(hip[0], hip[1]); ctx.lineTo(kx, ky); ctx.lineTo(kx + Math.sin(b) * 22, ky + Math.cos(b) * 22); ctx.stroke(); };
  const arm = (a, lw) => { const ex = neck[0] + Math.sin(a) * 18, ey = neck[1] + 4 + Math.cos(a) * 18;
    ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(neck[0], neck[1] + 4); ctx.lineTo(ex, ey); ctx.lineTo(ex + Math.sin(a + 1.6) * 15, ey + Math.cos(a + 1.6) * 15); ctx.stroke(); };
  leg(sw * 0.9, 11); leg(-sw * 0.9, 11); arm(-sw * 1.1, 9); arm(sw * 1.1, 9);
  ctx.restore();
}

const SLIDE = {
  hello(ctx, W, H, t, out) { // おはよう、ブルース — the overnight surprise
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#070b26'); g.addColorStop(0.45, '#2a1a55'); g.addColorStop(0.72, '#b8456a'); g.addColorStop(1, '#ff9a5a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const r = rng(9); for (let i = 0; i < 40; i++) { const x = r() * W, y = r() * H * 0.45, a = 0.3 + 0.5 * Math.abs(Math.sin(t * 1.5 + i)); ctx.fillStyle = `rgba(255,240,220,${a * (1 - Math.min(1, t / 6))})`; ctx.fillRect(x, y, 2, 2); }
    const sy = H * 0.86 - Math.min(1, t / 4) * H * 0.12;
    const sg = ctx.createRadialGradient(W / 2, sy, 10, W / 2, sy, W * 0.7); sg.addColorStop(0, 'rgba(255,214,140,0.9)'); sg.addColorStop(0.25, 'rgba(255,150,90,0.45)'); sg.addColorStop(1, 'rgba(255,120,80,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, H * 0.4, W, H * 0.6);
    ctx.fillStyle = '#ffd78a'; ctx.beginPath(); ctx.arc(W / 2, sy, 46, 0, 7); ctx.fill();
    skyline(ctx, W, H * 0.9, '#1a0f24', 31, 'rgba(255,190,120,0.55)');
    const a1 = Math.min(1, t / 0.8), a2 = Math.min(1, Math.max(0, (t - 0.5) / 0.8)), a3 = Math.min(1, Math.max(0, (t - 1.3) / 0.8)), a4 = Math.min(1, Math.max(0, (t - 2) / 1));
    spaced(ctx, 'YAKŌ  夜行', W / 2, H * 0.08, 20, 'rgba(255,220,200,0.8)', 6, '600', LAT, W * 0.8);
    ctx.globalAlpha = a1; fitText(ctx, 'おはよう、', W / 2, H * 0.22 + (1 - a1) * 20, W * 0.88, W * 0.19, '#fff4e6', '800', JP_FONT);
    ctx.globalAlpha = a2; fitText(ctx, 'ブルース', W / 2, H * 0.37 + (1 - a2) * 20, W * 0.86, W * 0.24, '#ffd27a', '900', JP_FONT);
    ctx.globalAlpha = a3; spaced(ctx, 'GOOD MORNING, BRUCE', W / 2, H * 0.505, W * 0.068, '#ffffff', 3, '800', LAT, W * 0.9);
    ctx.fillStyle = 'rgba(255,215,160,0.7)'; ctx.fillRect(W / 2 - W * 0.3 * a3, H * 0.55, W * 0.6 * a3, 2);
    ctx.globalAlpha = a4; fitText(ctx, 'built overnight, just for you — 夜行', W / 2, H * 0.6, W * 0.9, W * 0.05, '#ffe2cc', 'italic 500', LAT);
    ctx.globalAlpha = 1; out.setRGB(1.0, 0.55, 0.45);
  },
  bruce(ctx, W, H, t, out) { // BRUCE RUN — his endless runner, as an original poster
    ctx.fillStyle = '#080b22'; ctx.fillRect(0, 0, W, H);
    const gy = H * 0.66;
    const g = ctx.createLinearGradient(0, 0, 0, gy); g.addColorStop(0, '#0b0f30'); g.addColorStop(1, '#2b1450'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, gy);
    skyline(ctx, W + 200, gy, '#170c33', 5, 'rgba(255,190,60,0.35)');
    ctx.strokeStyle = 'rgba(255,200,80,0.35)'; ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) { const y = gy - 20 - ((i * 37) % 220), x = W - ((t * (500 + i * 40) + i * 131) % (W + 300)); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 60 + (i % 3) * 40, y); ctx.stroke(); }
    ctx.fillStyle = '#ff9d1a'; ctx.fillRect(0, gy, W, 4);
    ctx.fillStyle = '#100a24'; ctx.fillRect(0, gy + 4, W, H - gy);
    ctx.fillStyle = 'rgba(255,157,26,0.6)'; for (let x = -((t * 420) % 60); x < W; x += 60) ctx.fillRect(x, gy + 22, 30, 4);
    runner(ctx, W * 0.5 + Math.sin(t * 0.8) * W * 0.04, gy, 1.55, t * 11, '#ffc23a');
    const p = 1 + Math.sin(t * 4) * 0.015; ctx.save(); ctx.translate(W / 2, H * 0.2); ctx.scale(p, p); ctx.transform(1, 0, -0.12, 1, 0, 0);
    const tg = ctx.createLinearGradient(0, -110, 0, 110); tg.addColorStop(0, '#ffe15a'); tg.addColorStop(1, '#ff7a1a');
    fitText(ctx, 'BRUCE', 0, -46, W * 0.9, W * 0.27, tg, '900', COND); fitText(ctx, 'RUN', 0, 66, W * 0.9, W * 0.3, '#ffffff', '900', COND);
    ctx.restore();
    fitText(ctx, '走れ、ブルース', W / 2, H * 0.76, W * 0.84, W * 0.11, '#ffffff', '900', JP_FONT);
    spaced(ctx, 'ENDLESS RUNNER', W / 2, H * 0.835, W * 0.04, '#ffb84a', 6, '700', LAT, W * 0.8);
    const pw = W * 0.78, ph = H * 0.07, px = (W - pw) / 2, py = H * 0.87, pa = 0.75 + 0.25 * Math.sin(t * 5);
    ctx.strokeStyle = `rgba(255,194,58,${pa})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(px, py, pw, ph, ph / 2); ctx.stroke();
    spaced(ctx, 'NOW ON THE APP STORE', W / 2, py + ph / 2, ph * 0.4, '#ffffff', 2, '800', LAT, pw * 0.86);
    out.setRGB(1.0, 0.6, 0.15);
  },
  soda(ctx, W, H, t, out) {
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#001a4e'); g.addColorStop(1, '#0094c8'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 3;
    for (let i = 0; i < 30; i++) { const x = (i * 97) % W, y = H - ((t * (50 + (i % 5) * 24) + i * 73) % (H + 80)), rr = 5 + (i % 4) * 5; ctx.beginPath(); ctx.arc(x + Math.sin(t * 2 + i) * 8, y, rr, 0, 7); ctx.stroke(); }
    const cw = W * 0.34, chh = H * 0.42, cx = W / 2 - cw / 2, bob = Math.sin(t * 1.6) * 8, cy = H * 0.28 + bob;
    ctx.save(); ctx.translate(W / 2, cy + chh / 2); ctx.rotate(Math.sin(t * 0.9) * 0.06); ctx.translate(-W / 2, -(cy + chh / 2));
    const cg = ctx.createLinearGradient(cx, 0, cx + cw, 0); cg.addColorStop(0, '#4cc4f0'); cg.addColorStop(0.42, '#eaf8ff'); cg.addColorStop(1, '#075f88');
    ctx.fillStyle = cg; ctx.beginPath(); ctx.roundRect(cx, cy, cw, chh, 16); ctx.fill();
    ctx.fillStyle = '#9fb2c0'; ctx.fillRect(cx + 6, cy - 8, cw - 12, 12);
    vChars(ctx, 'ひかる', W / 2, cy + chh * 0.12, cy + chh * 0.7, cw * 0.42, '#0b2d6b');
    ctx.fillStyle = '#0b2d6b'; ctx.fillRect(cx, cy + chh * 0.78, cw, chh * 0.1);
    ctx.restore();
    fitText(ctx, 'シュワッと、', W / 2, H * 0.09, W * 0.9, W * 0.13, '#ffffff', '900');
    fitText(ctx, '夜を。', W / 2, H * 0.19, W * 0.9, W * 0.13, '#ffffff', '900');
    spaced(ctx, 'HIKARU SODA', W / 2, H * 0.82, W * 0.085, '#e6fbff', 5, '800', LAT, W * 0.9);
    fitText(ctx, '冷えてます。全国のコンビニで', W / 2, H * 0.9, W * 0.86, W * 0.05, '#9fe6ff', '700');
    out.setRGB(0.1, 0.6, 1.0);
  },
  idol(ctx, W, H, t, out) {
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#12002a'); g.addColorStop(1, '#4a0060'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 5; i++) { const a = Math.sin(t * 1.3 + i * 1.7) * 0.5, x0 = W * (0.1 + i * 0.2);
      const bg = ctx.createLinearGradient(0, 0, 0, H * 0.6); bg.addColorStop(0, `hsla(${290 + i * 18},100%,70%,0.32)`); bg.addColorStop(1, 'hsla(300,100%,60%,0)');
      ctx.fillStyle = bg; ctx.beginPath(); ctx.moveTo(x0 - 8, 0); ctx.lineTo(x0 + 8, 0); ctx.lineTo(x0 + Math.sin(a) * H * 0.6 + 50, H * 0.6); ctx.lineTo(x0 + Math.sin(a) * H * 0.6 - 50, H * 0.6); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
    const r = rng(3); for (let i = 0; i < 36; i++) { const x = r() * W, y = r() * H * 0.55, s = 1 + 2.5 * Math.abs(Math.sin(t * 3 + i)); ctx.fillStyle = '#ffe9ff'; ctx.fillRect(x - s / 2, y - s / 2, s, s); }
    for (let i = 0; i < 5; i++) { const x = W * (0.14 + i * 0.18), y = H * 0.56, s = i === 2 ? 1.15 : 1, j = Math.sin(t * 6 + i) * 3;
      ctx.fillStyle = '#0a0014'; ctx.beginPath(); ctx.arc(x, y - 62 * s + j, 13 * s, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 11 * s, y - 48 * s + j); ctx.lineTo(x + 11 * s, y - 48 * s + j); ctx.lineTo(x + 22 * s, y); ctx.lineTo(x - 22 * s, y); ctx.fill(); }
    ctx.fillStyle = 'rgba(255,120,240,0.8)'; ctx.fillRect(0, H * 0.56, W, 3);
    const p = 1 + Math.sin(t * 5.2) * 0.03; ctx.save(); ctx.translate(W / 2, H * 0.12); ctx.scale(p, p);
    fitText(ctx, '星空ファイブ', 0, 0, W * 0.9, W * 0.15, '#ffffff', '900', JP_FONT, 18); ctx.restore();
    spaced(ctx, 'HOSHIZORA FIVE', W / 2, H * 0.205, W * 0.05, '#ff9cf2', 6, '800', LAT, W * 0.86);
    fitText(ctx, 'LIVE TOUR 2027', W / 2, H * 0.65, W * 0.88, W * 0.1, '#ffffff', '900', COND);
    fitText(ctx, '「流れ星を追いかけて」', W / 2, H * 0.72, W * 0.9, W * 0.06, '#ffd6fb', '800');
    const rows = [['2.14', 'SAT', '灯町アリーナ'], ['2.15', 'SUN', '灯町アリーナ'], ['3.01', 'SAT', '汐見ホール']];
    rows.forEach((rw, i) => { const y = H * (0.79 + i * 0.05); ltext(ctx, rw[0], W * 0.1, y, W * 0.055, '#ffffff', '800', LAT); ltext(ctx, rw[1], W * 0.3, y, W * 0.035, '#ff9cf2', '700', LAT); ltext(ctx, rw[2], W * 0.9, y, W * 0.048, '#ffffff', '700', JP_FONT, 'right'); });
    ctx.fillStyle = Math.floor(t * 2) % 2 ? '#ff3fc8' : '#c21a9a'; ctx.fillRect(0, H * 0.94, W, H * 0.06);
    fitText(ctx, 'チケット好評発売中', W / 2, H * 0.97, W * 0.8, H * 0.036, '#ffffff', '900');
    out.setRGB(1.0, 0.2, 0.9);
  },
  rail(ctx, W, H, t, out) {
    ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f08a00'; ctx.fillRect(0, 0, W, H * 0.13);
    fitText(ctx, '夜鷹鉄道  夜鷹線', W / 2, H * 0.045, W * 0.9, H * 0.05, '#ffffff', '900');
    spaced(ctx, 'YOTAKA RAILWAY · NIGHT TIMETABLE', W / 2, H * 0.1, H * 0.022, '#1a0c00', 2, '800', LAT, W * 0.9);
    ltext(ctx, '灯町駅  AKARIMACHI', W * 0.06, H * 0.175, H * 0.03, '#9aa7c0', '700', JP_FONT, 'left', W * 0.88);
    const now = G.clock.hour, mins = Math.floor(((now % 24) + 24) % 24 * 60), last = 42; // last train 0:42
    const late = mins > last && mins < 5 * 60;
    const hdrY = H * 0.24; ctx.fillStyle = '#1a2233'; ctx.fillRect(0, hdrY - H * 0.025, W, H * 0.05);
    ltext(ctx, '種別', W * 0.06, hdrY, H * 0.024, '#9aa7c0', '700'); ltext(ctx, '時刻', W * 0.3, hdrY, H * 0.024, '#9aa7c0', '700'); ltext(ctx, '行先', W * 0.55, hdrY, H * 0.024, '#9aa7c0', '700'); ltext(ctx, '番線', W * 0.94, hdrY, H * 0.024, '#9aa7c0', '700', JP_FONT, 'right');
    if (late) {
      fitText(ctx, '本日の運転は', W / 2, H * 0.42, W * 0.86, H * 0.055, '#ffb040', '900'); fitText(ctx, '終了しました', W / 2, H * 0.5, W * 0.86, H * 0.055, '#ffb040', '900');
      fitText(ctx, '始発 4:58', W / 2, H * 0.6, W * 0.8, H * 0.045, '#ffffff', '800');
    } else {
      const dest = ['汐見埠頭', '灯町環状', '北鷹台', '港南口', '汐見埠頭', '月島台'], kind = [['各停', '#9ad0ff'], ['快速', '#ff6a6a'], ['各停', '#9ad0ff'], ['急行', '#ffb040'], ['各停', '#9ad0ff'], ['終電', '#ff3f5a']];
      let m0 = Math.ceil((mins + 1) / 7) * 7; const lastAbs = mins <= last ? last : 24 * 60 + last;
      for (let i = 0; i < 6; i++) {
        let dm = m0 + i * 7; const isLast = dm >= lastAbs || i === 5 && lastAbs - mins < 60; if (isLast) dm = lastAbs;
        const y = H * (0.31 + i * 0.075), [hh, mm] = hm(dm / 60), k = isLast ? kind[5] : kind[i % 5];
        if (i % 2) { ctx.fillStyle = '#0b0f18'; ctx.fillRect(0, y - H * 0.037, W, H * 0.075); }
        ctx.fillStyle = k[1]; ctx.fillRect(W * 0.05, y - H * 0.022, W * 0.17, H * 0.044);
        fitText(ctx, k[0], W * 0.135, y, W * 0.15, H * 0.032, '#05070c', '900');
        ltext(ctx, `${hh}:${pad2(mm)}`, W * 0.3, y, H * 0.042, '#ffc23a', '700', MONO);
        ltext(ctx, isLast ? dest[0] : dest[i], W * 0.55, y, H * 0.036, '#ffffff', '800', JP_FONT, 'left', W * 0.3);
        ltext(ctx, String(1 + (i % 2)), W * 0.94, y, H * 0.04, '#ffffff', '800', LAT, 'right');
        if (i === 0 && Math.floor(t * 2) % 2) { ctx.fillStyle = '#ff3f5a'; ctx.fillRect(W * 0.28, y + H * 0.024, W * 0.2, 3); }
        if (isLast) break;
      }
    }
    tickerBar(ctx, W, H * 0.9, H * 0.1, t, '#f08a00', '#120800', '終電のご案内 ▶ 夜鷹線 汐見埠頭行き 最終 0:42 ▶ LAST TRAIN 0:42 ▶ お忘れ物にご注意ください ▶ ', 110);
    out.setRGB(1.0, 0.6, 0.15);
  },
  film(ctx, W, H, t, out) {
    ctx.fillStyle = '#030305'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, H * 0.25, 0, H * 0.75); g.addColorStop(0, 'rgba(120,10,30,0)'); g.addColorStop(0.6, 'rgba(160,20,40,0.55)'); g.addColorStop(1, 'rgba(20,0,8,0)');
    ctx.fillStyle = g; ctx.fillRect(0, H * 0.25, W, H * 0.5);
    // lone platform light + figure
    const lx = W * 0.62; const lg = ctx.createRadialGradient(lx, H * 0.3, 2, lx, H * 0.3, H * 0.35); lg.addColorStop(0, 'rgba(255,230,200,0.75)'); lg.addColorStop(0.15, 'rgba(255,170,120,0.25)'); lg.addColorStop(1, 'rgba(255,120,80,0)');
    ctx.fillStyle = lg; ctx.fillRect(0, 0, W, H * 0.7); ctx.fillStyle = '#16080c'; ctx.fillRect(lx - 2, H * 0.3, 4, H * 0.32); ctx.fillRect(0, H * 0.62, W, H * 0.02);
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(W * 0.4, H * 0.5, 9, 0, 7); ctx.fill(); ctx.fillRect(W * 0.4 - 9, H * 0.515, 18, H * 0.105);
    ctx.strokeStyle = 'rgba(200,210,255,0.22)'; ctx.lineWidth = 1.5; const r = rng(77);
    for (let i = 0; i < 60; i++) { const x = r() * W, y = ((r() * H + t * 520) % (H * 0.65)); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 18); ctx.stroke(); }
    spaced(ctx, '監督 早瀬 灯   主演 宮守 凛 · 黒田 迅', W / 2, H * 0.05, H * 0.022, '#c9b8bc', 2, '600', JP_FONT, W * 0.9);
    const fl = Math.min(1, t / 1.2); ctx.globalAlpha = fl;
    fitText(ctx, '終電の', W / 2, H * 0.675, W * 0.8, W * 0.15, '#f4ecee', '700', JP_SERIF);
    fitText(ctx, 'あとで', W / 2, H * 0.79, W * 0.8, W * 0.15, '#f4ecee', '700', JP_SERIF);
    ctx.globalAlpha = 1;
    spaced(ctx, 'AFTER THE LAST TRAIN', W / 2, H * 0.855, W * 0.045, '#e04a5e', 5, '600', LAT, W * 0.86);
    // countdown to 2027.3.19
    const secs = Math.max(0, 101 * 86400 + 6 * 3600 - (G.time || 0) * 1);
    const d = Math.floor(secs / 86400), hh = Math.floor(secs / 3600) % 24, mm = Math.floor(secs / 60) % 60, ss = Math.floor(secs) % 60;
    ctx.fillStyle = 'rgba(224,74,94,0.9)'; ctx.fillRect(W * 0.08, H * 0.89, W * 0.84, 1.5);
    fitText(ctx, '2027.3.19 FRI  ROADSHOW', W / 2, H * 0.915, W * 0.86, W * 0.05, '#ffffff', '800', LAT);
    fitText(ctx, `公開まで あと ${d}日 ${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`, W / 2, H * 0.96, W * 0.86, W * 0.045, '#ff9aa8', '800');
    out.setRGB(0.9, 0.25, 0.3);
  },
  weather(ctx, W, H, t, out) {
    const rain = G.env.rain, wet = rain > 0.15, [hh, mm] = hm(G.clock.hour);
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#04122e'); g.addColorStop(1, '#0a3466'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H * 0.085);
    fitText(ctx, '灯町ウェザー  AKARIMACHI WEATHER', W / 2, H * 0.043, W * 0.9, H * 0.032, '#06204a', '900');
    fitText(ctx, `${pad2(hh)}${Math.floor(t * 2) % 2 ? ':' : ' '}${pad2(mm)}`, W / 2, H * 0.21, W * 0.9, W * 0.3, '#ffffff', '200', LAT);
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(W * 0.08, H * 0.31, W * 0.84, 1.5);
    const ix = W * 0.3, iy = H * 0.42;
    if (!wet) { ctx.fillStyle = '#ffe8a8'; ctx.beginPath(); ctx.arc(ix - 10, iy - 10, 34, 0, 7); ctx.fill(); ctx.fillStyle = '#0a2552'; ctx.beginPath(); ctx.arc(ix + 6, iy - 20, 30, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#b8c8e6'; ctx.beginPath(); ctx.arc(ix - 18, iy + 8, 26, Math.PI, 0); ctx.arc(ix + 14, iy, 32, Math.PI, 0); ctx.arc(ix + 44, iy + 10, 22, Math.PI, 0); ctx.fill(); ctx.fillRect(ix - 44, iy + 8, 110, 22);
    if (wet) { ctx.strokeStyle = '#6fd0ff'; ctx.lineWidth = 4; ctx.lineCap = 'round'; for (let i = 0; i < 6; i++) { const y = iy + 36 + ((t * 60 + i * 11) % 24); ctx.beginPath(); ctx.moveTo(ix - 34 + i * 17, y); ctx.lineTo(ix - 40 + i * 17, y + 12); ctx.stroke(); } ctx.lineCap = 'butt'; }
    const temp = Math.round(13 - rain * 2.5 - Math.abs(((G.clock.hour + 21) % 24) - 12) * 0.12);
    ltext(ctx, wet ? (rain > 0.6 ? '雨' : '小雨') : '晴れ', W * 0.56, iy - 18, W * 0.1, '#ffffff', '900');
    ltext(ctx, `${temp}°C`, W * 0.56, iy + 34, W * 0.11, '#ffffff', '300', LAT);
    const pop = Math.round(wet ? 50 + rain * 45 : 10 + rain * 60);
    ltext(ctx, `降水確率 ${pop}%`, W * 0.08, H * 0.578, H * 0.028, '#9fd2ff', '800');
    const bw = W * 0.84 / 6; for (let i = 0; i < 6; i++) {
      const v = Math.max(0.08, Math.min(1, rain * (1 - i * 0.12) + Math.sin(i * 1.7) * 0.08)), bh = H * 0.1 * v, x = W * 0.08 + i * bw, y = H * 0.72;
      ctx.fillStyle = i === 0 ? '#6fd0ff' : '#3a7fc8'; ctx.fillRect(x + 4, y - bh, bw - 8, bh);
      ltext(ctx, `${(hh + i + 1) % 24}時`, x + bw / 2, y + H * 0.025, H * 0.022, '#b8c8e6', '700', JP_FONT, 'center');
    }
    fitText(ctx, wet ? '傘をお忘れなく  路面が滑りやすくなっています' : '今夜は星がよく見えるでしょう', W / 2, H * 0.83, W * 0.9, H * 0.028, '#ffffff', '700');
    tickerBar(ctx, W, H * 0.9, H * 0.1, t, '#c8102e', '#ffffff', TICKER, 120);
    out.setRGB(0.35, 0.6, 1.0);
  },
  stocks(ctx, W, H, t, out) {
    ctx.fillStyle = '#020806'; ctx.fillRect(0, 0, W, H);
    ltext(ctx, '灯町総合指数', W * 0.06, H * 0.06, H * 0.034, '#9adbb8', '800');
    ltext(ctx, 'AKX', W * 0.94, H * 0.06, H * 0.034, '#9adbb8', '800', LAT, 'right');
    const idx = 38412 + Math.sin(t * 0.7) * 60 + Math.sin(t * 2.3) * 18 + (G.time % 600) * 0.4, up = Math.sin(t * 0.7) > -0.3;
    fitText(ctx, idx.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/, ','), W / 2, H * 0.15, W * 0.9, W * 0.17, '#ffffff', '300', LAT);
    fitText(ctx, `${up ? '▲' : '▼'} ${(Math.abs(Math.sin(t * 0.7)) * 120 + 40).toFixed(2)} (${up ? '+' : '−'}0.${Math.floor(Math.abs(Math.sin(t * 0.7)) * 40 + 12)}%)`, W / 2, H * 0.235, W * 0.86, W * 0.06, up ? '#3dff8a' : '#ff4a5a', '800', LAT);
    const cy0 = H * 0.28, ch = H * 0.2; ctx.strokeStyle = 'rgba(80,140,110,0.3)'; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) { ctx.beginPath(); ctx.moveTo(W * 0.05, cy0 + ch * i / 4); ctx.lineTo(W * 0.95, cy0 + ch * i / 4); ctx.stroke(); }
    const n = 48, reveal = Math.min(1, t / 2.5); ctx.strokeStyle = '#3dff8a'; ctx.lineWidth = 3; ctx.beginPath();
    for (let i = 0; i <= n * reveal; i++) { const x = W * 0.05 + W * 0.9 * i / n, v = 0.5 + 0.28 * Math.sin(i * 0.31 + 1) + 0.12 * Math.sin(i * 1.13) - i * 0.006; ctx.lineTo(x, cy0 + ch * (1 - v)); }
    ctx.stroke();
    const rows = STOCKS, off = Math.floor(t / 2) % 2 * 4;
    for (let i = 0; i < 4; i++) { const s = rows[(i + off) % rows.length], y = H * (0.55 + i * 0.075), d = s[2] * (1 + ((i * 7 + Math.floor(t)) % 9)) * (s[1] > 2000 ? 5 : 1);
      if (i % 2 === 0) { ctx.fillStyle = '#06140e'; ctx.fillRect(0, y - H * 0.037, W, H * 0.075); }
      ltext(ctx, s[0], W * 0.06, y, H * 0.036, '#ffffff', '800', JP_FONT, 'left', W * 0.4);
      ltext(ctx, String(s[1] + d), W * 0.66, y, H * 0.036, '#ffffff', '600', MONO, 'right');
      ltext(ctx, `${d > 0 ? '▲' : '▼'}${Math.abs(d)}`, W * 0.94, y, H * 0.032, d > 0 ? '#3dff8a' : '#ff4a5a', '800', MONO, 'right'); }
    const tk = STOCKS.map(s => `${s[0]} ${s[1]} ${s[2] > 0 ? '▲' : '▼'}`).join('   ') + '   ';
    tickerBar(ctx, W, H * 0.88, H * 0.12, t, '#0a2a1a', '#7dffb4', tk, 90);
    out.setRGB(0.25, 1.0, 0.55);
  },
  tour(ctx, W, H, t, out) {
    const spots = [['紅小路', 'BENI ALLEY', '赤い門の向こうへ', '#ff2a50'], ['提灯横丁', 'LANTERN LANE', '灯りの下で、一杯', '#ffae3a'], ['汐見運河', 'SHIOMI CANAL', '夜風と、水の音', '#3ac8ff']];
    const k = Math.min(2, Math.floor(t / 2.6)), s = spots[k], lt = t - k * 2.6, a = Math.min(1, lt / 0.5);
    ctx.fillStyle = '#0b0614'; ctx.fillRect(0, 0, W, H);
    const ah = H * 0.5, ay = H * 0.18;
    const g = ctx.createLinearGradient(0, ay, 0, ay + ah); g.addColorStop(0, '#120a2a'); g.addColorStop(1, s[3] + '55'); ctx.fillStyle = g; ctx.fillRect(0, ay, W, ah);
    ctx.save(); ctx.beginPath(); ctx.rect(0, ay, W, ah); ctx.clip(); ctx.translate(-lt * 6, 0);
    ctx.fillStyle = '#f6eed8'; ctx.beginPath(); ctx.arc(W * 0.78, ay + ah * 0.2, 22, 0, 7); ctx.fill();
    skyline(ctx, W + 60, ay + ah * 0.8, '#07040e', 11 + k, s[3] + 'aa');
    if (k === 0) { ctx.fillStyle = s[3]; ctx.fillRect(W * 0.3, ay + ah * 0.35, 10, ah * 0.5); ctx.fillRect(W * 0.7, ay + ah * 0.35, 10, ah * 0.5); ctx.fillRect(W * 0.26, ay + ah * 0.33, W * 0.48 + 10, 12); ctx.fillStyle = '#ffd0d8'; ctx.fillRect(W * 0.4, ay + ah * 0.38, W * 0.2 + 10, 22); }
    if (k === 1) for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) { const x = W * (0.05 + i * 0.15) + j * 10, y = ay + ah * (0.25 + j * 0.16) + Math.sin(i / 6 * Math.PI) * 14; ctx.fillStyle = '#ff5a1a'; ctx.beginPath(); ctx.ellipse(x, y, 9, 13, 0, 0, 7); ctx.fill(); }
    if (k === 2) { ctx.fillStyle = '#05101e'; ctx.fillRect(-20, ay + ah * 0.8, W + 80, ah * 0.2); ctx.fillStyle = 'rgba(255,240,200,0.7)'; for (let i = 0; i < 6; i++) ctx.fillRect(W * 0.72 + Math.sin(t * 3 + i) * 10, ay + ah * (0.83 + i * 0.03), 26 - i * 3, 2); }
    ctx.restore();
    spaced(ctx, 'VISIT AKARI WARD', W / 2, H * 0.05, H * 0.024, '#c9b8ff', 6, '700', LAT, W * 0.9);
    fitText(ctx, 'ようこそ、灯町へ。', W / 2, H * 0.115, W * 0.9, W * 0.1, '#ffffff', '900');
    ctx.globalAlpha = a;
    fitText(ctx, s[0], W / 2, H * 0.76 + (1 - a) * 14, W * 0.86, W * 0.16, '#ffffff', '900', JP_SERIF);
    spaced(ctx, s[1], W / 2, H * 0.835, W * 0.045, s[3], 6, '800', LAT, W * 0.86);
    fitText(ctx, s[2], W / 2, H * 0.89, W * 0.86, W * 0.055, '#e8e0ff', '700');
    ctx.globalAlpha = 1;
    for (let i = 0; i < 3; i++) { ctx.fillStyle = i === k ? '#ffffff' : 'rgba(255,255,255,0.3)'; ctx.beginPath(); ctx.arc(W / 2 + (i - 1) * 18, H * 0.95, 4, 0, 7); ctx.fill(); }
    out.copy(hexCol(s[3]));
  },
  ramen(ctx, W, H, t, out) {
    ctx.fillStyle = '#120404'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#c4141c'; ctx.fillRect(0, 0, W, H * 0.24);
    vChars(ctx, '鶴丸', W * 0.16, H * 0.03, H * 0.22, W * 0.14, '#ffffff', 0, '900', JP_SERIF);
    fitText(ctx, 'らーめん', W * 0.6, H * 0.085, W * 0.6, W * 0.11, '#ffffff', '900');
    spaced(ctx, 'TSURUMARU', W * 0.6, H * 0.175, W * 0.05, '#ffd9a0', 6, '800', LAT, W * 0.58);
    const bx = W / 2, by = H * 0.56, br = W * 0.36;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) { ctx.beginPath(); for (let y = 0; y < H * 0.2; y += 6) ctx.lineTo(bx - br * 0.4 + i * br * 0.4 + Math.sin(y * 0.06 - t * 3 + i * 2) * 10, by - br * 0.25 - y); ctx.stroke(); }
    ctx.lineCap = 'butt';
    ctx.fillStyle = '#f2c46a'; ctx.beginPath(); ctx.ellipse(bx, by - 4, br, br * 0.22, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff1d0'; ctx.beginPath(); ctx.ellipse(bx - br * 0.35, by - 8, br * 0.17, br * 0.09, 0.2, 0, 7); ctx.fill(); ctx.fillStyle = '#ffb800'; ctx.beginPath(); ctx.ellipse(bx - br * 0.35, by - 8, br * 0.07, br * 0.05, 0.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#7a3b24'; ctx.beginPath(); ctx.ellipse(bx + br * 0.3, by - 6, br * 0.2, br * 0.08, -0.1, 0, 7); ctx.fill();
    ctx.fillStyle = '#2f7a2a'; for (let i = 0; i < 9; i++) ctx.fillRect(bx - br * 0.05 + (i % 3) * 8, by - 16 + Math.floor(i / 3) * 6, 6, 4);
    ctx.fillStyle = '#1a1010'; ctx.beginPath(); ctx.moveTo(bx - br, by); ctx.quadraticCurveTo(bx - br * 0.9, by + br * 0.85, bx, by + br * 0.85); ctx.quadraticCurveTo(bx + br * 0.9, by + br * 0.85, bx + br, by); ctx.fill();
    ctx.strokeStyle = '#c4141c'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(bx - br * 0.92, by + br * 0.2); ctx.lineTo(bx + br * 0.92, by + br * 0.2); ctx.stroke();
    ctx.strokeStyle = '#8a5a30'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(bx + br * 0.2, by - 10); ctx.lineTo(bx + br * 1.05, by - br * 0.9); ctx.moveTo(bx + br * 0.32, by - 6); ctx.lineTo(bx + br * 1.12, by - br * 0.8); ctx.stroke();
    const sp = 1 + Math.sin(t * 4) * 0.05; ctx.save(); ctx.translate(W * 0.8, H * 0.33); ctx.scale(sp, sp); ctx.rotate(-0.2);
    ctx.fillStyle = '#ffd200'; ctx.beginPath(); ctx.arc(0, 0, W * 0.11, 0, 7); ctx.fill(); fitText(ctx, '¥890', 0, 0, W * 0.18, W * 0.065, '#c4141c', '900', LAT); ctx.restore();
    fitText(ctx, '濃厚とんこつ、深夜三時まで。', W / 2, H * 0.84, W * 0.9, W * 0.065, '#ffffff', '900');
    ctx.fillStyle = '#ffd200'; ctx.fillRect(0, H * 0.9, W, H * 0.1);
    fitText(ctx, '灯町スクランブル店  NOW OPEN', W / 2, H * 0.95, W * 0.86, H * 0.04, '#120404', '900');
    out.setRGB(1.0, 0.35, 0.1);
  },
  promo(ctx, W, H, t, out) {
    ctx.fillStyle = '#0a0004'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, H * 0.55, 0, H); g.addColorStop(0, 'rgba(255,30,60,0)'); g.addColorStop(1, 'rgba(255,30,60,0.7)'); ctx.fillStyle = g; ctx.fillRect(0, H * 0.55, W, H * 0.45);
    ctx.fillStyle = '#ff1e3c'; for (let i = 0; i * 26 < W; i++) { const hh = 50 + ((i * 53) % 150) + Math.sin(t * 2 + i) * 6; ctx.fillRect(i * 26, H - hh, 19, hh); }
    fitText(ctx, '夜', W / 2, H * 0.24, W * 0.8, W * 0.5, '#ffffff', '900', JP_SERIF);
    fitText(ctx, '行', W / 2, H * 0.5, W * 0.8, W * 0.5, '#ffffff', '900', JP_SERIF);
    spaced(ctx, 'Y A K Ō', W / 2, H * 0.67, W * 0.06, '#ff8aa0', 4, '300', LAT, W * 0.8);
    fitText(ctx, '夜は、まだ長い。', W / 2, H * 0.74, W * 0.86, W * 0.075, '#ffd0d8', '800');
    out.setRGB(1.0, 0.15, 0.25);
  },
  safety(ctx, W, H, t, out) {
    ctx.fillStyle = '#003a20'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#062a18'; for (let i = 0; i < 7; i++) ctx.fillRect(W * 0.1, H * (0.58 + i * 0.03), W * 0.8, H * 0.016);
    const walk = Math.floor(t * 2.5) % 2; ctx.save(); ctx.translate(W / 2, H * 0.12); const k = W / 512; ctx.scale(k * 1.2, k * 1.2); ctx.translate(-256, -100);
    ctx.fillStyle = '#7dff9a'; ctx.beginPath(); ctx.arc(256, 120, 30, 0, 7); ctx.fill();
    ctx.lineWidth = 26; ctx.lineCap = 'round'; ctx.strokeStyle = '#7dff9a'; ctx.beginPath();
    ctx.moveTo(256, 160); ctx.lineTo(256, 270); ctx.moveTo(256, 270); ctx.lineTo(walk ? 210 : 240, 350); ctx.moveTo(256, 270); ctx.lineTo(walk ? 300 : 270, 350);
    ctx.moveTo(256, 190); ctx.lineTo(walk ? 206 : 230, 250); ctx.moveTo(256, 190); ctx.lineTo(walk ? 306 : 282, 245); ctx.stroke(); ctx.restore();
    fitText(ctx, '横断は', W / 2, H * 0.72, W * 0.86, W * 0.12, '#ffffff', '900');
    fitText(ctx, 'ゆっくり、安全に', W / 2, H * 0.8, W * 0.9, W * 0.1, '#ffffff', '900');
    spaced(ctx, 'PLEASE CROSS SAFELY', W / 2, H * 0.88, W * 0.05, '#bfffd0', 3, '700', LAT, W * 0.86);
    out.setRGB(0.2, 1.0, 0.4);
  },
};
const _ca = new THREE.Color();
function drawSlide(ch, name, lt) {
  const c = ch.ctx; c.save(); c.scale(ch.k, ch.k); c.beginPath(); c.rect(0, 0, ch.W, LH); c.clip();
  try { (SLIDE[name] || SLIDE.promo)(c, ch.W, LH, lt, _ca); } catch (e) { if (!ch.err) { ch.err = 1; console.error('[signs] slide ' + name, e); } }
  c.restore();
}
function drawChannel(ch) {
  const t = G.time || 0, cur = slideAt(ch.i, t, _sa), lt = t - cur.t0, W = ch.W, ctx = ch.ctx;
  if (lt < TR_LEN && cur.tr !== 'cut') {
    const prev = slideAt(ch.i, cur.t0 - 0.02, _sb), p = lt / TR_LEN, e = p * p * (3 - 2 * p), k = ch.k;
    if (cur.tr === 'dip') { // dip to black
      if (p < 0.5) { drawSlide(ch, prev.name, t - prev.t0); ctx.fillStyle = `rgba(0,0,0,${p * 2})`; } else { drawSlide(ch, cur.name, lt); ctx.fillStyle = `rgba(0,0,0,${2 - p * 2})`; }
      ctx.fillRect(0, 0, ch.cv.width, ch.cv.height);
    } else if (cur.tr === 'push') {
      ctx.save(); ctx.translate(0, -e * LH * k); drawSlide(ch, prev.name, t - prev.t0); ctx.translate(0, LH * k); drawSlide(ch, cur.name, lt); ctx.restore();
    } else {
      drawSlide(ch, prev.name, t - prev.t0);
      ctx.save(); ctx.scale(k, k); ctx.beginPath();
      if (cur.tr === 'wipe') ctx.rect(0, 0, W * e, LH);
      else if (cur.tr === 'blinds') { const n = 8, sh = LH / n; for (let i = 0; i < n; i++) ctx.rect(0, i * sh, W, sh * e); }
      else ctx.arc(W / 2, LH / 2, e * Math.hypot(W, LH) * 0.55, 0, 7);
      ctx.clip(); ctx.scale(1 / k, 1 / k); drawSlide(ch, cur.name, lt); ctx.restore();
      if (cur.tr === 'wipe') { ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(W * e * k - 3 * k, 0, 6 * k, LH * k); }
    }
  } else drawSlide(ch, cur.name, lt);
  ch.col.copy(_ca);
  ch.tex.needsUpdate = true;
}
function screenMaterial(tex) {
  const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: true });
  m.onBeforeCompile = sh => {
    sh.uniforms.uScrGain = U.uScrGain;
    sh.fragmentShader = 'uniform float uScrGain;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { vec2 q = vMapUv * vec2(110.0, 180.0); vec2 gq = abs(fract(q) - 0.5); float m = smoothstep(0.5, 0.3, max(gq.x, gq.y));
        float aa = clamp(1.0 - length(fwidth(q)) * 1.4, 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, 0.5 + 0.7 * m, aa) * uScrGain; }`);
  };
  m.customProgramCacheKey = () => 'yako-led2';
  return m;
}

function fallbackFacades() {
  const out = [];
  for (const b of BLOCKS) {
    if (b.kind === 'S' || b.kind === 'P' || b.kind === 'T') continue;
    const L = { x0: b.x0 + SW, x1: b.x1 - SW, z0: b.z0 + SW, z1: b.z1 - SW };
    const h = { N: 18, C: 40, M: 16, O: 50, R: 9 }[b.kind] || 12;
    const sides = [[0, -1, L.z0, L.x0, L.x1, 'x'], [0, 1, L.z1, L.x0, L.x1, 'x'], [-1, 0, L.x0, L.z0, L.z1, 'z'], [1, 0, L.x1, L.z0, L.z1, 'z']];
    for (const [nx, nz, c, a0, a1, ax] of sides) {
      for (let a = a0 + 1; a + 8 < a1; a += 9) {
        const m = a + 4.5;
        out.push({ x: ax === 'x' ? m : c, z: ax === 'x' ? c : m, nx, nz, w: 8.6, h, floors: Math.round((h - 4) / 3.3) + 1, kind: b.kind, block: b.id, shop: b.kind !== 'R', groundH: 4.2, screen: false, alley: false, roofFrame: null });
      }
    }
  }
  return out;
}

// ───────────────────────── init / update ─────────────────────────
/** Additive light pools / glow quads: no fog (fog turns additive quads into pale blobs) and fade out with view distance. */
function fadeFar(mat, near, far) {
  mat.fog = false;
  const prev = mat.onBeforeCompile, pk = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, rr) => {
    if (prev) prev.call(mat, sh, rr);
    sh.vertexShader = 'varying float vFadeD;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vFadeD = -mvPosition.z;');
    sh.fragmentShader = 'varying float vFadeD;\n' + sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.rgb *= 1.0 - smoothstep(' + near.toFixed(1) + ', ' + far.toFixed(1) + ', vFadeD);');
  };
  mat.customProgramCacheKey = () => pk + '|fadeFar' + near + '_' + far;
  mat.needsUpdate = true;
  return mat;
}
export function init() {
  if (ready) return;
  const q = G.quality || {}, low = q.level === 'low';
  const r = rng(20271207);
  const texs = buildAtlases(r);
  atlasMats = texs.map(atlasMaterial);
  neonMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: true });
  neonMat.onBeforeCompile = sh => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uNeon = U.uNeon;
    sh.vertexShader = 'attribute vec2 aE;\nuniform float uTime;\nuniform float uNeon;\n' + FLICK_GLSL + sh.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n vColor.rgb *= max(aE.x * signFlick(aE.y, uTime) * uNeon, 0.18);');
  };
  neonMat.customProgramCacheKey = () => 'yako-neon';
  steelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 });
  // spill gradient texture: bright at the wall (v = 0), soft edges across u
  const spillTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), id = x.createImageData(64, 64);
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
      const u = (i + 0.5) / 64, v = 1 - (j + 0.5) / 64; // canvas top = v 1
      const a = Math.pow(Math.sin(Math.PI * u), 1.5) * Math.pow(1 - v, 1.6);
      const k = (j * 64 + i) * 4; id.data[k] = id.data[k + 1] = id.data[k + 2] = Math.round(255 * a); id.data[k + 3] = 255;
    }
    x.putImageData(id, 0, 0);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
  })();
  spillMat = new THREE.MeshBasicMaterial({ map: spillTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  spillMat.onBeforeCompile = sh => {
    sh.uniforms.uSpill = U.uSpill; sh.uniforms.uScr = U.uScr;
    sh.vertexShader = 'attribute vec2 aE;\nuniform float uSpill;\nuniform vec3 uScr[4];\n' + sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      if (aE.x > -0.5) { int ci = int(aE.x + 0.5); vec3 sc = ci == 0 ? uScr[0] : ci == 1 ? uScr[1] : ci == 2 ? uScr[2] : uScr[3]; vColor.rgb *= sc; }
      vColor.rgb *= uSpill;`);
  };
  spillMat.customProgramCacheKey = () => 'yako-spill';
  fadeFar(spillMat, 60, 160);

  const BA = [new Buf(), new Buf(), new Buf()], NB = new Buf(), ST = new Buf(), SP = new Buf();
  const facades = FACADES.length ? FACADES : fallbackFacades();
  let screens = facades.filter(f => f.screen);
  facades.forEach((f, i) => {
    if (f.screen) return;
    if (low && f.kind !== 'N' && f.kind !== 'C' && (i % 3 === 0)) return;
    try { dressFacade(f, i, BA, SP, NB, ST); STATS.facades++; } catch (e) { console.error('[signs] facade ' + i, e); }
  });
  try { lanternStrings(ST, BA); } catch (e) { console.error('[signs] lantern strings', e); }
  try { gate(ST, BA, NB, SP); } catch (e) { console.error('[signs] gate', e); }

  // screens: fall back to big C walls facing the scramble if buildings flagged none
  if (!screens.length) {
    const cands = facades.filter(f => f.kind === 'C' && f.w >= 11 && f.h >= 26 && ((SCRAMBLE.x - f.x) * f.nx + (SCRAMBLE.z - f.z) * f.nz) > 0)
      .sort((a, b) => Math.hypot(a.x - SCRAMBLE.x, a.z - SCRAMBLE.z) - Math.hypot(b.x - SCRAMBLE.x, b.z - SCRAMBLE.z)).slice(0, 4);
    screens = cands.map(f => {
      const pw = Math.min(f.w - 2, 14), sy0 = Math.max((f.groundH || 5) + 7, 10), sy1 = Math.min(f.h - 2, sy0 + 10);
      const s = { ...f, x: f.x + f.nx * 0.6, z: f.z + f.nz * 0.6, w: pw, sy0, sy1, screen: true };
      obox(ST, f.x + f.nx * 0.3, sy0 - 0.3, f.z + f.nz * 0.3, f.nz, -f.nx, pw + 0.6, sy1 - sy0 + 0.6, 0.6, null, null, null, DARKSTEEL, 0, 0);
      return s;
    }).filter(s => s.sy1 - s.sy0 > 6);
  }
  // four channels, screens grouped by aspect so each channel's canvas matches its screens (no stretching, little cropping)
  const PXH = low ? 352 : (q.level === 'medium' ? 576 : 704); chRate = low ? 3 : (q.level === 'medium' ? 6 : 9);
  const asp = f => f.w / Math.max(1, f.sy1 - f.sy0);
  const order = screens.map((f, i) => i).sort((x, y) => asp(screens[x]) - asp(screens[y]));
  const chOf = new Array(screens.length);
  order.forEach((si, rank) => { chOf[si] = Math.min(3, Math.floor(rank * 4 / Math.max(1, screens.length))); });
  const SB = [new Buf(), new Buf(), new Buf(), new Buf()];
  for (let i = 0; i < 4; i++) {
    const mine = order.filter(si => chOf[si] === i).map(si => asp(screens[si]));
    const A = clamp(mine.length ? mine[Math.floor(mine.length / 2)] : 0.75, 0.45, 1.2);
    const c = document.createElement('canvas'); c.height = PXH; c.width = Math.round(PXH * A);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    channels.push({ i, cv: c, ctx: c.getContext('2d'), tex, A: c.width / c.height, W: LH * c.width / c.height, k: PXH / LH, col: new THREE.Color(1, 1, 1), acc: i / 4 / chRate, err: 0 });
  }
  screens.forEach((f, i) => {
    const ch = chOf[i], w = f.w, a = asp(f), A = channels[ch].A;
    let uv;
    if (a < A) { const hu = a / A; uv = { u0: 0.5 - hu / 2, u1: 0.5 + hu / 2, v0: 0, v1: 1 }; } else { const hv = A / a; uv = { u0: 0, u1: 1, v0: 0.5 - hv / 2, v1: 0.5 + hv / 2 }; }
    quadV(SB[ch], f.x + f.nx * 0.03, f.z + f.nz * 0.03, f.nz, -f.nx, w / 2, f.sy0, f.sy1, uv, WHITE, 1, 0);
    spill(SP, f, 0, 0.3, 30, w * 1.3, WHITE, 0.55, ch);
    addCand(f.x + f.nx * 9, 7.5, f.z + f.nz * 9, WHITE, 9, ch);
    STATS.screens++;
  });

  const add = (geo, mat, name, layer) => {
    if (!geo.attributes.position.count) return null;
    const m = new THREE.Mesh(geo, mat); m.name = name; m.matrixAutoUpdate = false; m.updateMatrix();
    if (layer !== undefined) m.layers.set(layer);
    G.scene.add(m); return m;
  };
  // round 3.1: the whole-city sign layers are split into 3 × 3 cells (172 m) so three.js culls the cells behind the
  // camera and beyond the wet mirror's 110 m far plane (one mesh for the whole city was always drawn, twice).
  const addSplit = (geo, mat, name, layer, fn) => {
    if (!geo.attributes.position.count) return;
    const parts = splitGeoGrid(geo, { cell: 172, n: 3, maxTri: 200, minTris: 7000 });
    for (const pt of parts) { const m = add(pt.geo, mat, name, layer); if (m && fn) fn(m); }
    if (parts.length) geo.dispose();
  };
  BA.forEach((b, i) => addSplit(b.geo(), atlasMats[i], 'signs.atlas' + i));
  addSplit(NB.geo(), neonMat, 'signs.neon');
  addSplit(ST.geo(), steelMat, 'signs.steel', undefined, st => { st.userData.noMirror = true; }); // brackets, wires, rims: skip the mirror pass
  addSplit(SP.geo(), spillMat, 'signs.spill', LAYER.GROUND, sp => { sp.renderOrder = 5; });
  SB.forEach((b, i) => { const m = add(b.geo(), screenMaterial(channels[i].tex), 'signs.screen' + i); if (m) m.renderOrder = 1; });
  channels.forEach(drawChannel);

  const nL = low ? 2 : 4;
  for (let i = 0; i < nL; i++) {
    const L = new THREE.PointLight(0xffffff, 0, 18, 2); L.castShadow = false; L.name = 'signs.light' + i;
    G.scene.add(L); lights.push(L); slots.push({ cand: null, I: 0 });
  }
  STATS.lights = nL;
  ready = true;
  update(0);
}

const _best = [null, null, null, null], _bs = [0, 0, 0, 0];
function pickLights() {
  const cam = G.camera; if (!cam) return;
  cam.getWorldPosition(_cp);
  const n = lights.length;
  for (let k = 0; k < n; k++) { _best[k] = null; _bs[k] = 0; }
  for (let i = 0; i < CANDS.length; i++) {
    const c = CANDS[i], dx = c.x - _cp.x, dy = c.y - _cp.y, dz = c.z - _cp.z, d2 = dx * dx + dy * dy * 0.5 + dz * dz;
    if (d2 > 1600) continue;
    const s = c.p / (d2 + 9);
    if (s <= _bs[n - 1]) continue;
    let k = n - 1; while (k > 0 && _bs[k - 1] < s) { _bs[k] = _bs[k - 1]; _best[k] = _best[k - 1]; k--; }
    _bs[k] = s; _best[k] = c;
  }
  // keep slots that still hold a chosen candidate, re-assign the rest
  for (let k = 0; k < n; k++) {
    const sl = slots[k]; if (sl.cand && !_best.includes(sl.cand)) sl.cand = null;
  }
  for (let k = 0; k < n; k++) {
    const c = _best[k]; if (!c) continue;
    let held = false; for (let j = 0; j < n; j++) if (slots[j].cand === c) { held = true; break; }
    if (held) continue;
    for (let j = 0; j < n; j++) if (!slots[j].cand) { slots[j].cand = c; slots[j].I = 0; lights[j].position.set(c.x, c.y, c.z); break; }
  }
}

export function update(dt) {
  if (!ready) return;
  const night = G.env ? G.env.night : 1;
  U.uTime.value = G.time;
  U.uGain.value = 0.18 + 0.95 * night;
  U.uNeon.value = 0.35 + 2.4 * night;
  U.uSpill.value = 0.05 + 0.95 * night;
  U.uScrGain.value = 1.0 + 0.6 * night;
  for (let i = 0; i < 4; i++) U.uScr.value[i].copy(channels[i].col);

  // LED screens: at most one channel redraw (= one texture upload) per frame
  for (const ch of channels) ch.acc += dt;
  for (let k = 0; k < 4; k++) {
    const ch = channels[(rrIndex + k) % 4];
    if (ch.acc >= 1 / chRate) { ch.acc = 0; drawChannel(ch); rrIndex = (ch.i + 1) % 4; break; }
  }

  lightTimer -= dt;
  if (lightTimer <= 0) { lightTimer = 0.22; pickLights(); }
  for (let j = 0; j < lights.length; j++) {
    const sl = slots[j], L = lights[j];
    const target = sl.cand ? Math.min(32, sl.cand.p * 8) * night : 0;
    sl.I = dt > 0 ? damp(sl.I, target, 5, dt) : target;
    L.intensity = sl.I;
    if (sl.cand) { if (sl.cand.ch >= 0) L.color.copy(channels[sl.cand.ch].col); else L.color.copy(sl.cand.col); }
  }
}

/** Debug hooks for the LED programme (smoke tests): slide painters, live channels, programme lookup. */
export const LED = { SLIDE, channels, LH, slideAt: (c, t) => ({ ...slideAt(c, t, { name: '', t0: 0, tr: '' }) }) };
