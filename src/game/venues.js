// venues.js — what the player can DO at interaction spots (layout.SPOTS): shop, eat, sleep, outfits, mini-games,
// car dealer and tuning. See docs/ARCH2.md. Spots are read at run time, so spots added by any module work by themselves.
//
// Exports: init, update, getState(), owns(id), collection(kind), buffs(), isOpen(), use(spot), close(),
//          OUTFITS, PLUSH, CAPSULES, carPrice(type), forSale(), SPOT_KINDS.
// Events out: 'venue' {type: open|close|buy|eat|sleep|outfit|win|deny|tune|lift, spot, item, cost}, 'ui' {type}.
// Store key: G.store 'venues' (outfits, plush, caps, cars, hi, rumour). Reset on 'newgame'.
//
// PROGRESS NOTES (round 3, venues3) — see docs/ARCH3.md spot table.
//   done: new spot kinds armory, gym-bag (timing game), bath, capsule, pharmacy (medkits auto-used < 25 hp), sushi-seat,
//         karaoke (40 s three-lane rhythm game), bookshelf, cat, cafe-seat, gadgets, souvenir; lift data.price;
//         shops refuse service 120 s after a 'crime' in their room; shared fields G.player.punchK / calmUntil /
//         scanner / radar / medkits; collection('souvenir'); city-guide cat blips; magazine tuning discount.
//   verified (smoke vn3, stand-in spots): every panel opens/closes, gym 3 wins → punchK 1.1, karaoke autoplay → rank S
//         ¥3,000, touch lanes + taps, refusal toast, medkit auto-use, lift ticket, newgame reset.
//   karaoke clock: audio.playTune('karaoke', {bpm, lead, notes}) + audio.tuneClock('karaoke') when audio.js offers them
//         (falls back to our own clock + 'ui' guide ticks if that clock stalls for 0.6 s). Mini-games run on G.rawDt.
//   in progress: —   not started: —
import { Vector3 } from 'three';
import { G } from '../core/g.js';
import * as layout from '../world/layout.js';
import * as player from '../entities/player.js';
import * as vehicles from '../entities/vehicles.js';
import * as env from '../render/env.js';
import * as missions from './missions.js';
import * as activities from './activities.js';
import * as combat from './combat.js';
import * as audio from './audio.js';

// ───────────────────────── helpers ─────────────────────────
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const yen = n => '¥' + Math.round(Math.abs(n)).toLocaleString('en-US');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hex = n => '#' + (n >>> 0 & 0xffffff).toString(16).padStart(6, '0');
const pick = a => a[(Math.random() * a.length) | 0];
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
const roomOf = s => (s && s.room && layout.roomById ? layout.roomById(s.room) : null);
const busyJob = () => !!(missions.isBusy && missions.isBusy()) || !!(activities.isBusy && activities.isBusy());
const ease = t => t * t * (3 - 2 * t);

const F_LAT = '"Jost","Avenir Next","Futura","Segoe UI",system-ui,sans-serif';
const F_JP = '"Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
const F_MIN = '"Shippori Mincho","Hiragino Mincho ProN","Noto Serif CJK JP","Noto Serif JP","Yu Mincho",serif';

// ───────────────────────── catalogue ─────────────────────────
const KONBINI = [
  { id: 'onigiri', label: 'Salmon Onigiri', jp: '鮭おにぎり', price: 150, glyph: '結', heal: 20, desc: 'Rice, salmon, crisp nori. The wrapper opens in three pulls.', eff: '+20 health' },
  { id: 'bento', label: 'Karaage Bento', jp: '唐揚げ弁当', price: 480, glyph: '弁', heal: 60, desc: 'Fried chicken, rice, pickles. They warm it up for you.', eff: '+60 health' },
  { id: 'energy', label: 'Volt Energy Drink', jp: 'ボルト', price: 250, glyph: '電', boost: 90, desc: 'Tastes like a battery and grapefruit. You will run faster.', eff: 'Run 20 % faster · 90 s' },
  { id: 'coffee', label: 'Hot Can Coffee', jp: 'ホット缶コーヒー', price: 180, glyph: '珈', heal: 10, desc: 'From the warmer by the till. Holds your hands for a minute.', eff: '+10 health' },
  { id: 'scratch', label: 'Hoshi Scratch Card', jp: '星くじ', price: 200, glyph: '運', desc: 'Three windows. Three matching symbols win. Top prize ¥20,000.', eff: 'Match three to win' },
];
const SCRATCH_SYM = [
  { id: 'cat', k: '招', col: '#f2c230', fg: '#5a3a00', prize: 20000, p: 0.001, name: 'Golden cat' },
  { id: 'lantern', k: '灯', col: '#e8463a', fg: '#fff2d0', prize: 2000, p: 0.012, name: 'Lantern' },
  { id: 'daruma', k: '達', col: '#c81e3a', fg: '#ffffff', prize: 1000, p: 0.03, name: 'Daruma' },
  { id: 'fish', k: '鯛', col: '#ff8a6a', fg: '#4a1208', prize: 400, p: 0.08, name: 'Sea bream' },
  { id: 'rice', k: '結', col: '#f4f1e8', fg: '#1d2a20', prize: 200, p: 0.17, name: 'Onigiri' },
  { id: 'moon', k: '月', col: '#8ea2d8', fg: '#101830', prize: 0, p: 0, name: 'Moon' },
  { id: 'leaf', k: '葉', col: '#6ac27a', fg: '#0e2a12', prize: 0, p: 0, name: 'Leaf' },
];
const RAMEN = [
  { id: 'ramen', label: 'Shōyu Tonkotsu', jp: '醤油豚骨', price: 900, glyph: '麺', fed: 300, desc: 'Rich pork broth, soy tare, thin noodles, chāshū, half an egg.', eff: 'Full health · Well fed 5 min' },
  { id: 'ramen-x', label: 'Tokusei (everything on top)', jp: '特製', price: 1400, glyph: '特', fed: 480, desc: 'Double chāshū, two eggs, extra nori. You will need a minute after.', eff: 'Full health · Well fed 8 min' },
];
const BAR = [
  { id: 'oolong', label: 'Iced Oolong', jp: 'ウーロン茶', price: 300, glyph: '烏', heal: 5, desc: 'Cold, bitter, honest.', eff: '+5 health' },
  { id: 'melon', label: 'Melon Cream Soda', jp: 'メロンクリームソーダ', price: 450, glyph: '瓜', heal: 8, desc: 'Electric green with a scoop of vanilla and a cherry.', eff: '+8 health' },
  { id: 'lagoon', label: 'Neon Lagoon (house)', jp: 'ネオンラグーン', price: 900, glyph: '潟', relax: 180, desc: 'Butterfly-pea tea that turns violet when the lime goes in.', eff: 'Relaxed 3 min: heat cools faster' },
  { id: 'lantern', label: 'Paper Lantern (house)', jp: '提灯', price: 800, glyph: '灯', relax: 180, heal: 10, desc: 'Yuzu, ginger and honey over crushed ice. Warm and cold at once.', eff: 'Relaxed 3 min · +10 health' },
  { id: 'lasttrain', label: 'Last Train (house)', jp: '終電', price: 1200, glyph: '終', relax: 300, heal: 15, desc: 'Smoked tea, black sugar, a long orange peel. For when you missed it.', eff: 'Relaxed 5 min · +15 health' },
];
const RUMOURS = [
  'Twelve little lucky cats sit around the ward. They say there is one in each of the yokochō alleys.',
  'There is a cat beside the shrine hall, inside the walls. Walk in under the torii, not over the fence.',
  'The speed cameras on the big avenues pay out. Over 120 a little, over 160 more, over 200 they pay five thousand.',
  'The tall tower at the scramble has a lift in its lobby. Up top there is a sky deck with coin telescopes. You can see the whole ward.',
  'Under the rail arches by the station, look low. Something gold keeps catching the headlights.',
  'Drift zones: Shiomi Cross, Kita Junction and Canal Bend. Keep it sideways and the points keep coming.',
  'Time trials start all over the ward. Gold pays twelve thousand. Press K and you can see them all.',
  'Kagura Body Shop in the east fixes a car without questions. The showroom desk tunes them too: engine, tyres, nitro.',
  'Nitro is Shift, or N. A bigger tank at the tuning desk and it lasts half as long again.',
  'Police lose interest if they cannot see you. Duck into a shop. They wait outside the door for a while, then give up.',
  'There is a cat in the corner of the coin parking by the starter lot. People walk right past it.',
  'Down on the canal promenade, by the water, another cat. Go at night: the gold shows.',
  'Your flat has a bed. Sleep through to the morning if the night has been long. Not with the police on you, though.',
  'The claw machine likes tall prizes. Round ones slip. Line the claw up from the side before you send it back.',
];
const FORTUNES = [
  { k: '大吉', en: 'Great Blessing', w: 16, lines: ['The lights turn green all the way home.', 'A stranger returns what you lost before you notice it was gone.'], buff: 'great' },
  { k: '中吉', en: 'Middle Blessing', w: 20, lines: ['A quiet street finds you when you need one.', 'Your patience is noticed by someone who matters.'], buff: 'relax' },
  { k: '小吉', en: 'Small Blessing', w: 18, lines: ['Warm noodles are closer than you think.', 'Small coins add up. Keep the change today.'], buff: 'heal' },
  { k: '吉', en: 'Blessing', w: 22, lines: ['Your feet know the shortcut.', 'Take the second alley, not the first.'], buff: 'run' },
  { k: '末吉', en: 'Future Blessing', w: 14, lines: ['Patience. The last train still runs.', 'What starts slowly tonight ends well next week.'], buff: 'small' },
  { k: '凶', en: 'Bad Luck', w: 10, lines: ['Leave your umbrella at home and the rain will notice.', 'Do not argue with taxi drivers tonight.'], buff: null },
];
const FORT_BUFF = { great: 'Full health and quick feet for 2 minutes', relax: 'Relaxed for 4 minutes: heat cools faster', heal: '+30 health', run: 'Quick feet for 60 seconds', small: '+10 health' };
const WAKE = [
  { h: 7, label: '07:00 — morning', jp: '朝' }, { h: 12, label: '12:00 — noon', jp: '昼' }, { h: 17.5, label: '17:30 — dusk', jp: '夕方' },
  { h: 21, label: '21:00 — night', jp: '夜' }, { h: 1, label: '01:00 — small hours', jp: '深夜' },
];

/** Outfits. 'default' is the hero's own clothes (owned from the start). Prices follow the ARCH2 economy (¥6,000–30,000). */
export const OUTFITS = [
  { id: 'default', name: 'Own Clothes', jp: 'いつもの服', price: 0, jacket: 0x2a2e38, trim: 0x62f0ff, pants: 0x1c1f27, shoes: 0xdedede, cap: false, desc: 'What you came to the city in.' },
  { id: 'canal', name: 'Canal Windbreaker', jp: '運河ウインドブレーカー', price: 6000, jacket: 0x1f7f86, trim: 0xffc46b, pants: 0x5f5a48, shoes: 0x2a2a2a, cap: true, desc: 'Teal nylon, amber piping, a cap to keep the drizzle off.' },
  { id: 'matcha', name: 'Matcha Workwear', jp: '抹茶ワーク', price: 7500, jacket: 0x5d7a3a, trim: 0xe8dcb0, pants: 0x3a3a30, shoes: 0x6a4a2a, cap: false, desc: 'Heavy canvas chore coat. Pockets for everything.' },
  { id: 'sakura', name: 'Sakura Bomber', jp: '桜ボンバー', price: 8000, jacket: 0xe86a9a, trim: 0xffe0ea, pants: 0x22232b, shoes: 0xf2f2f2, cap: false, desc: 'Satin bomber the colour of April. Loud in the best way.' },
  { id: 'redtrack', name: 'Lantern Red Track', jp: '提灯トラック', price: 9500, jacket: 0xc8281e, trim: 0xffc46b, pants: 0x1e1e24, shoes: 0xf0f0f0, cap: true, desc: 'Track jacket with gold stripes. Made for running for a train.' },
  { id: 'rider', name: 'Neon Rider', jp: 'ネオンライダー', price: 14000, jacket: 0x15161b, trim: 0x62f0ff, pants: 0x15161b, shoes: 0x0e0e10, cap: false, desc: 'Black leather, cyan seams that catch every sign.' },
  { id: 'kumo', name: 'Kumo Down Jacket', jp: '雲ダウン', price: 16000, jacket: 0xe8eaee, trim: 0x9aa4b8, pants: 0x2a3042, shoes: 0x2a3042, cap: false, desc: 'White down, light as a cloud, warm as a kotatsu.' },
  { id: 'suit', name: 'Last-Train Suit', jp: '終電スーツ', price: 18000, jacket: 0x2a2c33, trim: 0xd0d4dc, pants: 0x2a2c33, shoes: 0x1a1410, cap: false, desc: 'Charcoal two-piece, tie loosened. Looks like overtime.' },
  { id: 'koi', name: 'Gold Koi Sukajan', jp: '金鯉スカジャン', price: 24000, jacket: 0x1b2546, trim: 0xd8a838, pants: 0x15161b, shoes: 0xf0f0f0, cap: false, desc: 'Navy satin, a gold carp stitched across the back.' },
  { id: 'chrome', name: 'Midnight Chrome', jp: '真夜中クローム', price: 30000, jacket: 0xa8b0bc, trim: 0xff4fa8, pants: 0x15161b, shoes: 0x15161b, cap: false, desc: 'Liquid-silver shell with magenta trim. Pure showing off.' },
];
/** Crane-game plush prizes. grip: how well the claw holds it (round = slippery, tall/boxy = good). w: footprint (machine x units). */
export const PLUSH = [
  { id: 'luckycat', name: 'Lucky Cat', jp: '招き猫', w: 0.1, h: 62, grip: 0.82 },
  { id: 'tanuki', name: 'Tanuki', jp: 'たぬき', w: 0.1, h: 60, grip: 0.78 },
  { id: 'daruma', name: 'Daruma', jp: 'だるま', w: 0.09, h: 52, grip: 0.55 },
  { id: 'onigiri', name: 'Onigiri', jp: 'おにぎり', w: 0.1, h: 46, grip: 0.72 },
  { id: 'ramen', name: 'Ramen Bowl', jp: 'らーめん', w: 0.11, h: 40, grip: 0.5 },
  { id: 'keicar', name: 'Kei Car', jp: '軽カー', w: 0.12, h: 40, grip: 0.86 },
  { id: 'cone', name: 'Traffic Cone', jp: 'コーンくん', w: 0.07, h: 64, grip: 0.9 },
  { id: 'nikuman', name: 'Steamed Bun', jp: '肉まん', w: 0.09, h: 40, grip: 0.46 },
  { id: 'ebi', name: 'Shrimp Tempura', jp: 'えび天', w: 0.12, h: 34, grip: 0.62 },
  { id: 'tako', name: 'Headband Octopus', jp: 'はちまきタコ', w: 0.1, h: 50, grip: 0.66 },
  { id: 'kaeru', name: 'Rain Frog', jp: 'あまがえる', w: 0.1, h: 44, grip: 0.7 },
  { id: 'obake', name: 'Little Ghost', jp: 'おばけ', w: 0.09, h: 56, grip: 0.6 },
];
/** Capsule toys (gacha). w = draw weight. */
export const CAPSULES = [
  { id: 'vending', name: 'Tiny Vending Machine', jp: 'ミニ自販機', w: 12 },
  { id: 'manhole', name: 'Manhole Cover Pin', jp: 'マンホールピン', w: 12 },
  { id: 'signal', name: 'Crossing Signal', jp: '歩行者信号', w: 12 },
  { id: 'lantern', name: 'Red Lantern', jp: '赤ちょうちん', w: 11 },
  { id: 'taxisign', name: 'Taxi Roof Sign', jp: 'タクシー行灯', w: 11 },
  { id: 'umbrella', name: 'Clear Umbrella', jp: 'ビニール傘', w: 11 },
  { id: 'scootercat', name: 'Cat on a Scooter', jp: 'スクーター猫', w: 9 },
  { id: 'jelly', name: 'Glow Jellyfish', jp: 'ひかるクラゲ', w: 9 },
  { id: 'ticket', name: 'Ramen Ticket Machine', jp: '券売機', w: 9 },
  { id: 'goldcat', name: 'Golden Lucky Cat', jp: '金の招き猫', w: 4 },
];
const CAR_COLORS = [
  { c: 0xf2f2ee, n: 'Pearl White' }, { c: 0x14151a, n: 'Midnight Black' }, { c: 0x4a4f58, n: 'Gunmetal' }, { c: 0xc81e24, n: 'Signal Red' },
  { c: 0xd0257a, n: 'Neon Magenta' }, { c: 0x1f5fd6, n: 'Electric Blue' }, { c: 0x7fd6c0, n: 'Mint' }, { c: 0x9ad42a, n: 'Lime' },
  { c: 0xf07a1a, n: 'Sunset Orange' }, { c: 0xf2d22e, n: 'Lemon' },
];
const CAR_PRICE = { kei: 60000, keitruck: 55000, scooter: 90000, van: 140000, sedan: 180000, hatch: 220000, suv: 280000, bike: 350000, sport: 600000, supercar: 2400000 };
const NOT_FOR_SALE = new Set(['police', 'pbike', 'bus', 'taxi']);
const ZERO100 = { kei: 9.5, hatch: 6.0, sedan: 7.2, taxi: 8.5, suv: 7.8, sport: 4.2, supercar: 2.9, van: 10, keitruck: 11.5, bike: 3.0, pbike: 3.4, police: 5.0 };
const TUNE = {
  engine: { name: 'Engine', jp: 'エンジン', max: 3, cost: [25000, 45000, 90000], per: '+12 % acceleration and +7 % top speed per level' },
  tyres: { name: 'Tyres', jp: 'タイヤ', max: 2, cost: [25000, 50000], per: '+5 % grip per level' },
  nitro: { name: 'Nitro tank', jp: 'ニトロ', max: 2, cost: [30000, 60000], per: '+50 % nitro tank per level' },
  armor: { name: 'Armour', jp: 'アーマー', max: 2, cost: [30000, 65000], per: '−20 % damage per level' },
};
const RESPRAY_COST = 4000, BRING_COST = 500;

/** Price of a vehicle type in the showroom (null = not for sale). New types price themselves from spec.value. */
export function carPrice(type) {
  const s = vehicles.VEHICLE_SPECS && vehicles.VEHICLE_SPECS[type]; if (!s || NOT_FOR_SALE.has(type) || !s.value) return null;
  if (CAR_PRICE[type]) return CAR_PRICE[type];
  return clamp(Math.round(s.value * 0.12 / 5000) * 5000, 50000, 3000000);
}
/** Types the showroom sells, cheapest first. */
export function forSale() {
  const S = vehicles.VEHICLE_SPECS || {};
  return Object.keys(S).filter(t => carPrice(t) != null).sort((a, b) => carPrice(a) - carPrice(b));
}
const slowType = type => { const s = vehicles.VEHICLE_SPECS[type]; return !!s && (s.maxSpeed || 0) * 3.6 < 125; };
function zeroTo100(type) {
  const s = vehicles.VEHICLE_SPECS[type]; if (!s) return null;
  const goal = slowType(type) ? 16.67 : 27.78;
  if (type === 'scooter') return 4.5;
  if (goal > 20 && ZERO100[type]) return ZERO100[type];
  const vmax = s.maxSpeed || 50, P = s.power || 50, A = s.accel || 5, k = P / (vmax * vmax * vmax);
  let v = 0, t = 0; const dt = 0.02;
  while (v < goal && t < 40) { v += (Math.min(A, P / Math.max(v, 0.1)) - k * v * v) * dt; t += dt; }
  return t >= 40 ? null : +(t + 0.5).toFixed(1);
}

// ───────────────────────── state ─────────────────────────
const KEY = 'venues';
const S0 = () => ({ v: 1, outfits: ['default'], wear: 'default', plush: {}, caps: {}, cars: [], carSeq: 0, hi: { cabinet: 0, darts: 0 }, rumour: 0, plays: 0,
  punch: 0, gymBest: 0, kara: 0, medkits: 0, nitroCans: 0, books: {}, gadgets: {}, souv: {} });
let S = S0();
const isObj = o => !!o && typeof o === 'object' && !Array.isArray(o);
function load() {
  let s = null; try { s = G.store ? G.store.get(KEY, null) : null; } catch (_) { s = null; }
  S = Object.assign(S0(), s && typeof s === 'object' ? s : {});
  if (!Array.isArray(S.outfits)) S.outfits = ['default']; if (!S.outfits.includes('default')) S.outfits.unshift('default');
  if (!Array.isArray(S.cars)) S.cars = []; if (!S.plush || typeof S.plush !== 'object') S.plush = {}; if (!S.caps || typeof S.caps !== 'object') S.caps = {};
  if (!S.hi || typeof S.hi !== 'object') S.hi = { cabinet: 0, darts: 0 };
  for (const k of ['books', 'gadgets', 'souv']) if (!isObj(S[k])) S[k] = {};
  S.punch = Math.max(0, S.punch | 0); S.medkits = clamp(S.medkits | 0, 0, 3); S.nitroCans = clamp(S.nitroCans | 0, 0, 2);
}
function save() { try { G.store && G.store.set(KEY, S); } catch (_) { /* memory only */ } }
const BUFF = { fed: 0, relaxed: 0, fresh: 0 };   // G.time until
/** Persistent venue state (read-only for others). */
export function getState() { return S; }
/** True when the player owns an outfit / plush / capsule toy / car type / souvenir / book / gadget with that id. */
export function owns(id) { return S.outfits.includes(id) || !!S.plush[id] || !!S.caps[id] || !!S.souv[id] || !!S.books[id] || !!S.gadgets[id] || S.cars.some(c => c.type === id || c.id === id); }
/** Collection: 'plush' | 'caps' | 'souvenir' → [{id, name, jp, count}] of what has been won / bought. */
export function collection(kind = 'plush') {
  const sv = kind === 'souvenir' || kind === 'souvenirs';
  const L = sv ? SOUVENIRS : kind === 'caps' ? CAPSULES : PLUSH, M = sv ? S.souv : kind === 'caps' ? S.caps : S.plush;
  return L.filter(p => M[p.id]).map(p => ({ id: p.id, name: p.name, jp: p.jp, count: M[p.id] }));
}
/** Active buffs: seconds left. */
export function buffs() {
  const p = G.player, rb = p && p.runBoost;
  return { fed: Math.max(0, BUFF.fed - G.time), relaxed: Math.max(0, BUFF.relaxed - G.time), run: rb ? Math.max(0, rb.until - G.time) : 0,
    fresh: Math.max(0, BUFF.fresh - G.time), calm: p && p.calmUntil ? Math.max(0, p.calmUntil - G.time) : 0 };
}
/** Round 3 shared fields on G.player (ARCH3 "Small shared fields"). Cheap: assigns only on change. */
function punchK() { return 1 + 0.1 * Math.min(3, Math.floor((S.punch | 0) / 3)); }
function syncPlayer() {
  const p = G.player; if (!p) return;
  const k = punchK(); if (p.punchK !== k) p.punchK = k;
  const m = clamp(S.medkits | 0, 0, 3); if (p.medkits !== m) p.medkits = m;
  const sc = !!S.gadgets.scanner; if (p.scanner !== sc) p.scanner = sc;
  const ra = !!S.gadgets.radar; if (p.radar !== ra) p.radar = ra;
  if (p.calmUntil == null) p.calmUntil = 0;
}

// ───────────────────────── DOM ─────────────────────────
const CSS = `
.vn-root{position:absolute;inset:0;z-index:6;pointer-events:none}
.vn-prompt{position:absolute;left:50%;bottom:74px;transform:translate(-50%,6px);display:flex;align-items:center;gap:10px;font-size:15px;letter-spacing:.06em;
  opacity:0;transition:opacity .2s,transform .2s;white-space:nowrap;padding:7px 22px;pointer-events:none;
  background:linear-gradient(90deg,transparent,rgba(5,6,10,.62) 14%,rgba(5,6,10,.62) 86%,transparent)}
.vn-prompt.on{opacity:1;transform:translate(-50%,0);pointer-events:auto;cursor:pointer}
.vn-prompt kbd{font-family:${F_LAT};font-size:13px;min-width:26px;height:26px;padding:0 6px;display:grid;place-items:center;border:1px solid var(--cy,#62f0ff);border-radius:4px;box-shadow:0 0 9px -2px var(--cy,#62f0ff)}
.vn-prompt .jp{font-family:${F_JP};color:var(--am,#ffc46b);font-size:13px;letter-spacing:.12em}
.vn-prompt small{font-size:12px;letter-spacing:.14em;color:rgba(255,255,255,.6);border-left:1px solid rgba(255,255,255,.25);padding-left:10px}
body.touch #ui .vn-prompt{bottom:150px}
#ui.modal .vn-prompt{opacity:0!important;pointer-events:none!important}
.vn-buffs{position:absolute;top:178px;right:28px;display:flex;flex-direction:column;align-items:flex-end;gap:4px;pointer-events:none}
.vn-buffs span{font-size:11px;letter-spacing:.18em;padding:2px 8px;border-right:1px solid var(--am,#ffc46b);background:linear-gradient(270deg,rgba(5,6,10,.5),transparent);font-variant-numeric:tabular-nums}
.vn-buffs b{font-family:${F_JP};font-weight:500;color:var(--am,#ffc46b);margin-right:7px;letter-spacing:.1em}
#ui.modal .vn-buffs{opacity:0}
.vn-fade{position:absolute;inset:0;background:#020306;opacity:0;pointer-events:none;display:grid;place-items:center}
.vn-fade div{font-family:${F_MIN};font-size:26px;letter-spacing:.2em;color:#eef1f8;text-align:center;line-height:1.6}
.vn-fade div small{display:block;font-family:${F_LAT};font-size:13px;letter-spacing:.35em;color:var(--cy,#62f0ff);text-transform:uppercase}
.vn-panel{position:absolute;top:50%;right:4vw;width:min(540px,44vw);max-height:88vh;transform:translate(14px,-50%);display:flex;flex-direction:column;
  padding:20px 24px 14px;background:linear-gradient(165deg,rgba(16,18,30,.86),rgba(6,7,12,.92));backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
  border:1px solid rgba(255,255,255,.1);box-shadow:0 24px 70px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,255,255,.05);
  opacity:0;visibility:hidden;transition:opacity .22s,transform .22s,visibility 0s .22s;pointer-events:auto;text-shadow:none}
.vn-panel.on{opacity:1;visibility:visible;transform:translate(0,-50%);transition:opacity .22s,transform .22s}
.vn-panel.center{right:50%;width:min(1000px,94vw);transform:translate(50%,-50%) scale(.98)}
.vn-panel.center.on{transform:translate(50%,-50%)}
.vn-panel::before{content:"";position:absolute;left:0;right:0;top:0;height:1px;background:linear-gradient(90deg,var(--mg,#ff4fa8),rgba(255,79,168,.2) 40%,rgba(98,240,255,.2) 60%,var(--cy,#62f0ff));box-shadow:0 0 10px rgba(255,79,168,.6)}
.vn-panel::after{content:"";position:absolute;left:-1px;bottom:-1px;width:18px;height:18px;border-left:1px solid var(--cy,#62f0ff);border-bottom:1px solid var(--cy,#62f0ff)}
.vn-head{display:flex;align-items:flex-end;gap:14px;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,.12);margin-bottom:10px;position:relative}
.vn-head .k{white-space:nowrap;font-family:${F_MIN};font-weight:600;font-size:30px;line-height:1;letter-spacing:.12em;color:#fff;text-shadow:0 0 16px rgba(255,79,168,.45)}
.vn-head .k.long{font-size:23px}
.vn-head .e{white-space:nowrap;font-size:11px;letter-spacing:.42em;text-transform:uppercase;color:var(--cy,#62f0ff);padding-bottom:3px}
.vn-head .s{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;margin-left:auto;font-size:11px;letter-spacing:.16em;color:rgba(255,255,255,.55);text-align:right;padding-bottom:3px;padding-right:30px;font-family:${F_JP}}
.vn-x{position:absolute;right:-6px;top:-8px;width:28px;height:28px;border:1px solid rgba(255,255,255,.25);background:rgba(0,0,0,.3);color:#fff;font-size:15px;line-height:1;cursor:pointer;border-radius:2px}
.vn-x:hover{border-color:var(--mg,#ff4fa8);color:var(--mg,#ff4fa8)}
.vn-body{display:flex;flex-direction:column;gap:12px;min-height:0;flex:1}
.vn-list{flex:0 1 auto;min-height:0;overflow-y:auto;max-height:44vh;padding-bottom:12px!important;-webkit-mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);mask-image:linear-gradient(to bottom,#000 calc(100% - 16px),transparent);scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.2) transparent;margin:0 -8px;padding:0 8px}
.vn-it{display:grid;grid-template-columns:1fr auto;align-items:center;gap:2px 12px;padding:8px 12px 8px 14px;border-left:2px solid transparent;cursor:pointer;position:relative;transition:background .12s}
.vn-it .l{font-size:15px;letter-spacing:.03em;color:#eef1f8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vn-it .l i{font-style:normal;font-family:${F_JP};font-size:12px;color:var(--am,#ffc46b);opacity:.8;margin-left:9px;letter-spacing:.08em}
.vn-it .p{font-size:14px;color:var(--am,#ffc46b);font-variant-numeric:tabular-nums;letter-spacing:.04em;text-align:right}
.vn-it .n{grid-column:1/3;font-size:11px;letter-spacing:.1em;color:rgba(255,255,255,.5)}
.vn-it .t{font-size:9px;letter-spacing:.24em;padding:2px 6px;border:1px solid currentColor;color:var(--cy,#62f0ff);margin-left:8px;vertical-align:2px}
.vn-it .t.w{color:var(--mg,#ff4fa8)}
.vn-it .sw{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:9px;vertical-align:-1px;box-shadow:0 0 0 1px rgba(255,255,255,.35)}
.vn-it:hover{background:rgba(255,255,255,.04)}
.vn-it.on{background:linear-gradient(90deg,rgba(98,240,255,.15),rgba(98,240,255,.02) 70%,transparent);border-left-color:var(--cy,#62f0ff)}
.vn-it.on::before{content:"";position:absolute;left:-2px;top:0;bottom:0;width:2px;box-shadow:0 0 10px var(--cy,#62f0ff)}
.vn-it.dis .l,.vn-it.dis .p{opacity:.38}
.vn-it.sep{margin-top:6px;border-top:1px solid rgba(255,255,255,.08)}
.vn-card{flex:none;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.025);padding:14px 16px;display:flex;gap:16px;align-items:flex-start;min-height:92px}
.vn-card:empty{display:none}
.vn-card .g{flex:none;width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-family:${F_MIN};font-weight:700;font-size:30px;color:#fff;
  border:1px solid var(--mg,#ff4fa8);box-shadow:0 0 16px -4px var(--mg,#ff4fa8),inset 0 0 16px -6px var(--mg,#ff4fa8);background:radial-gradient(circle,rgba(255,79,168,.18),transparent 70%)}
.vn-card .g.sq{border-radius:4px}
.vn-card .b{flex:1;min-width:0}
.vn-card h4{margin:0 0 2px;font-size:17px;font-weight:500;letter-spacing:.04em}
.vn-card h4 i{font-style:normal;font-family:${F_JP};font-size:13px;color:var(--am,#ffc46b);margin-left:10px}
.vn-card p{margin:4px 0 0;font-size:13px;line-height:1.5;color:rgba(238,241,248,.75)}
.vn-card .ef{margin-top:8px;font-size:12px;letter-spacing:.14em;color:var(--cy,#62f0ff);text-transform:uppercase}
.vn-card .q{font-family:${F_JP};font-size:15px;line-height:1.7;color:#f3eadb}
.vn-stats{display:grid;grid-template-columns:auto 1fr auto;gap:5px 10px;align-items:center;margin-top:8px;font-size:11px;letter-spacing:.14em;color:rgba(255,255,255,.6)}
.vn-stats u{display:block;height:3px;background:rgba(255,255,255,.1);position:relative;text-decoration:none}
.vn-stats u b{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,var(--cy,#62f0ff),var(--mg,#ff4fa8));box-shadow:0 0 6px rgba(98,240,255,.6)}
.vn-stats em{font-style:normal;color:#eef1f8;font-variant-numeric:tabular-nums;text-align:right}
.vn-pips{display:inline-flex;gap:4px;margin-left:8px;vertical-align:1px}.vn-pips s{width:12px;height:5px;border:1px solid rgba(255,255,255,.4)}.vn-pips s.f{background:var(--cy,#62f0ff);border-color:var(--cy,#62f0ff);box-shadow:0 0 5px var(--cy,#62f0ff)}
.vn-swatch{width:64px;height:64px;flex:none;border-radius:6px;box-shadow:0 0 0 1px rgba(255,255,255,.3),0 0 22px -6px currentColor}
.vn-game{display:none;gap:18px;align-items:stretch}
.vn-panel.game .vn-game{display:flex;flex:1 1 auto;min-height:0}
.vn-panel.game .vn-list,.vn-panel.game .vn-card{display:none}
.vn-cv{flex:1 1 auto;min-width:0;max-width:640px;width:100%;aspect-ratio:4/3;display:block;background:#05060a;border:1px solid rgba(255,255,255,.14);box-shadow:0 0 30px -10px rgba(255,79,168,.6);touch-action:none;cursor:pointer}
.vn-cv.px{image-rendering:pixelated}
.vn-side{flex:0 0 250px;display:flex;flex-direction:column;gap:10px;font-size:13px;line-height:1.5;color:rgba(238,241,248,.8);overflow:hidden auto;min-height:0;scrollbar-width:thin}
.vn-side h5{margin:0;font-size:11px;letter-spacing:.34em;text-transform:uppercase;color:var(--cy,#62f0ff);font-weight:500}
.vn-side .big{font-size:26px;font-weight:300;color:#fff;font-variant-numeric:tabular-nums;letter-spacing:.04em}
.vn-side kbd{font-family:${F_LAT};font-size:11px;border:1px solid rgba(255,255,255,.45);border-radius:3px;padding:0 5px;margin:0 2px}
.vn-coll{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}
.vn-coll div{aspect-ratio:1;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03) center/86% no-repeat;position:relative;display:grid;place-items:center;font-family:${F_MIN};color:rgba(255,255,255,.2);font-size:16px}
.vn-coll div.got{border-color:rgba(255,196,107,.4);color:transparent}
.vn-coll div.nw{border-color:var(--mg,#ff4fa8);box-shadow:0 0 10px -2px var(--mg,#ff4fa8)}
.vn-coll div i{position:absolute;right:2px;bottom:0;font-style:normal;font-size:9px;color:var(--am,#ffc46b);font-family:${F_LAT}}
.vn-msg{min-height:20px;margin-top:8px;font-size:13px;letter-spacing:.05em;color:#bfe9ff;transition:opacity .3s}
.vn-msg.bad{color:#ff9d92}.vn-msg.good{color:#9dffc4}
.vn-foot{display:flex;justify-content:space-between;align-items:center;margin-top:8px;padding-top:9px;border-top:1px solid rgba(255,255,255,.08);font-size:11px;letter-spacing:.14em;color:rgba(255,255,255,.55)}
.vn-foot kbd{font-family:${F_LAT};font-size:10px;border:1px solid rgba(255,255,255,.4);border-radius:3px;padding:0 5px;margin-right:5px}
.vn-foot span{margin-right:12px}
.vn-foot b{font-size:18px;font-weight:300;color:#fff;letter-spacing:.04em;font-variant-numeric:tabular-nums}
.vn-foot b em{font-style:normal;color:var(--am,#ffc46b);font-size:.8em;margin-right:3px}
.vn-scope{position:absolute;inset:0;display:none;pointer-events:auto;cursor:grab;touch-action:none;
  background:radial-gradient(circle at 50% 50%,transparent 0,transparent 37vmin,rgba(0,0,0,.6) 37.6vmin,#000 39vmin)}
.vn-scope.on{display:block}
.vn-scope .ring{position:absolute;left:50%;top:50%;width:75vmin;height:75vmin;transform:translate(-50%,-50%);border-radius:50%;box-shadow:inset 0 0 50px 12px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.15)}
.vn-scope .ring::before,.vn-scope .ring::after{content:"";position:absolute;background:rgba(255,255,255,.35)}
.vn-scope .ring::before{left:50%;top:44%;width:1px;height:12%}.vn-scope .ring::after{top:50%;left:44%;height:1px;width:12%}
.vn-scope .tm{position:absolute;left:50%;bottom:5vh;transform:translateX(-50%);font-size:30px;font-weight:300;letter-spacing:.1em;font-variant-numeric:tabular-nums;color:#fff}
.vn-scope .tm small{font-size:11px;letter-spacing:.3em;color:var(--cy,#62f0ff);margin-left:10px}
.vn-scope .hn{position:absolute;left:50%;top:4vh;transform:translateX(-50%);font-size:12px;letter-spacing:.22em;color:rgba(255,255,255,.65);white-space:nowrap}
.vn-scope .hn b{font-family:${F_JP};color:var(--am,#ffc46b);font-weight:500;margin-right:12px}
.vn-scope .bar{position:absolute;left:50%;bottom:calc(5vh + 46px);width:200px;height:2px;transform:translateX(-50%);background:rgba(255,255,255,.15)}
.vn-scope .bar b{position:absolute;left:0;top:0;bottom:0;background:var(--cy,#62f0ff);box-shadow:0 0 8px var(--cy,#62f0ff)}
.vn-tt{flex:none;width:96px;height:96px;border:1px solid rgba(255,255,255,.12);background:radial-gradient(circle at 50% 70%,rgba(98,240,255,.12),transparent 70%)}
@media (max-width:900px){.vn-panel{right:2vw;width:min(540px,94vw)}.vn-side{flex-basis:190px;font-size:12px}}
@media (max-height:700px){.vn-panel.game .vn-cv{height:calc(88vh - 150px);width:auto;max-width:100%;flex:0 0 auto}.vn-panel.game .vn-msg{min-height:0;margin-top:4px}}
@media (max-height:560px){.vn-list{max-height:36vh}.vn-head .k{font-size:22px}.vn-card{min-height:0;padding:8px 12px}}
`;
const ui = {};
function el(tag, cls, parent, html) {
  const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e;
}
function buildDom() {
  if (ui.root || typeof document === 'undefined') return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const host = G.ui || document.body;
  ui.root = el('div', 'vn-root', host);
  ui.prompt = el('div', 'vn-prompt', ui.root);
  ui.prompt.addEventListener('click', () => { if (promptSpot && !scr) use(promptSpot); });
  ui.buffs = el('div', 'vn-buffs', ui.root);
  ui.scope = el('div', 'vn-scope', ui.root, '<div class="ring"></div><div class="hn"><b>望遠鏡</b>ARROWS / DRAG TO LOOK · W S ZOOM · ESC LEAVE</div><div class="bar"><b></b></div><div class="tm"></div>');
  ui.scopeT = ui.scope.querySelector('.tm'); ui.scopeBar = ui.scope.querySelector('.bar b');
  ui.panel = el('div', 'vn-panel', ui.root);
  const head = el('div', 'vn-head', ui.panel);
  ui.hk = el('div', 'k', head); ui.he = el('div', 'e', head); ui.hs = el('div', 's', head);
  ui.x = el('button', 'vn-x', head, '✕'); ui.x.title = 'Close (Esc)';
  ui.x.addEventListener('click', e => { e.stopPropagation(); pendingBack = true; });
  const body = el('div', 'vn-body', ui.panel);
  ui.list = el('div', 'vn-list', body);
  ui.card = el('div', 'vn-card', body);
  ui.game = el('div', 'vn-game', body);
  ui.cv = el('canvas', 'vn-cv', ui.game); ui.cv.width = 640; ui.cv.height = 480;
  ui.ctx = ui.cv.getContext('2d');
  ui.side = el('div', 'vn-side', ui.game);
  ui.msg = el('div', 'vn-msg', ui.panel);
  ui.foot = el('div', 'vn-foot', ui.panel);
  ui.keys = el('div', '', ui.foot); ui.money = el('b', '', ui.foot);
  ui.fade = el('div', 'vn-fade', ui.root, '<div></div>'); ui.fadeT = ui.fade.firstChild;
  // list: mouse / touch
  ui.list.addEventListener('click', e => {
    const it = e.target.closest('.vn-it'); if (!it || !scr || !scr.view) return;
    const i = +it.dataset.i; if (i !== scr.view.sel) setSel(i); pendingPick = true;
  });
  ui.list.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const it = e.target.closest('.vn-it'); if (!it || !scr || !scr.view) return;
    const i = +it.dataset.i; if (i !== scr.view.sel) setSel(i);
  });
  // canvas pointer (mini-games): hold / tap, with position
  const setP = e => { const r = ui.cv.getBoundingClientRect(); ptr.x = (e.clientX - r.left) / Math.max(1, r.width); ptr.y = (e.clientY - r.top) / Math.max(1, r.height); };
  ui.cv.addEventListener('pointerdown', e => { ptr.down = true; ptr.hit = true; setP(e); try { ui.cv.setPointerCapture(e.pointerId); } catch (_) { /* */ } e.preventDefault(); });
  ui.cv.addEventListener('pointermove', e => { if (ptr.down) setP(e); });
  const up = () => { ptr.down = false; };
  ui.cv.addEventListener('pointerup', up); ui.cv.addEventListener('pointercancel', up); ui.cv.addEventListener('lostpointercapture', up);
  // scope drag
  ui.scope.addEventListener('pointerdown', e => { ptr.drag = true; ptr.lx = e.clientX; ptr.ly = e.clientY; try { ui.scope.setPointerCapture(e.pointerId); } catch (_) { /* */ } });
  ui.scope.addEventListener('pointermove', e => { if (!ptr.drag) return; ptr.dx += e.clientX - ptr.lx; ptr.dy += e.clientY - ptr.ly; ptr.lx = e.clientX; ptr.ly = e.clientY; });
  const sup = () => { ptr.drag = false; };
  ui.scope.addEventListener('pointerup', sup); ui.scope.addEventListener('pointercancel', sup);
}
const ptr = { down: false, hit: false, x: 0.5, y: 0.5, drag: false, lx: 0, ly: 0, dx: 0, dy: 0 };
let pendingPick = false, pendingBack = false;

// ───────────────────────── screen machinery ─────────────────────────
let scr = null;            // {spot, kind, view, prevCam, ...} while a screen (or a transition) owns the keyboard
let openFrame = -1, closedFrame = -1, clearModal = false, promptSpot = null, promptShown = null, promptLabel = null;
let msgT = 0, moneyShown = -1;
const IN = { up: false, down: false, left: false, right: false, ok: false, back: false, hold: false, l: false, r: false, tap: false };

/** True while a venue screen is open. */
export function isOpen() { return !!scr; }

function openScreen(spot) {
  if (G.input && G.input.unlock) G.input.unlock();
  scr = { spot, kind: spot.kind, view: null };
  G.modal = 'venue'; clearModal = false; openFrame = G.frame;
  pendingPick = pendingBack = false; ptr.down = false; ptr.hit = false;
  face(spot); if (ui.msg) { ui.msg.textContent = ''; msgT = 0; }
  G.emit('venue', { type: 'open', spot }); G.emit('ui', { type: 'open' });
}
/** Close whatever venue screen is open (others may call it, e.g. on a cut-scene). */
export function close() {
  if (!scr) return;
  const s = scr; scr = null;
  if (s.onClose) try { s.onClose(); } catch (e) { console.warn('[venues] close', e); }
  if (G.cameraOverride === outfitCam || G.cameraOverride === scopeCam) G.cameraOverride = null;
  if (s.prevFov && G.camera) { G.camera.fov = s.prevFov; G.camera.updateProjectionMatrix(); }
  ui.panel && ui.panel.classList.remove('on');
  ui.scope && ui.scope.classList.remove('on');
  if (ui.fade) { ui.fade.style.opacity = '0'; ui.fadeT.innerHTML = ''; }
  closedFrame = G.frame; clearModal = true;  // G.modal is cleared at the start of the next frame (this Esc must not reach the pause menu)
  G.emit('venue', { type: 'close', spot: s.spot }); G.emit('ui', { type: 'close' });
}
function face(spot) {
  const p = G.player; if (!p || spot.yaw == null) return;
  p.yaw = spot.yaw; if (p.group) p.group.rotation.y = spot.yaw;
}
/** Show a menu view: {title, jp, sub, items:[{label, jp, price, note, tag, dis, act, card}], sel, card(it), focus(it), back(), hint}. */
function menu(v) {
  v.sel = clamp(v.sel || 0, 0, Math.max(0, v.items.length - 1));
  while (v.items[v.sel] && v.items[v.sel].dis === 'skip' && v.sel < v.items.length - 1) v.sel++;
  scr.view = v; renderView();
  if (v.focus) v.focus(v.items[v.sel]);
}
function gameView(v) { scr.view = v; v.game = true; renderView(); }
function renderView() {
  const v = scr.view, P = ui.panel;
  P.classList.toggle('center', !!v.center || !!v.game);
  P.classList.toggle('game', !!v.game);
  ui.cv.classList.toggle('px', !!v.px);
  ui.hk.textContent = v.jp || ''; ui.hk.classList.toggle('long', (v.jp || '').length > 7); ui.he.textContent = v.title || ''; ui.hs.textContent = v.sub || '';
  if (!v.game) renderList(); else { ui.list.innerHTML = ''; ui.card.innerHTML = ''; refreshSide(); }
  ui.keys.innerHTML = v.hint || (v.game ? '<span><kbd>E</kbd>play</span><span><kbd>Esc</kbd>leave</span>'
    : '<span><kbd>↑↓</kbd>choose</span><span><kbd>E</kbd>select</span><span><kbd>Esc</kbd>back</span>');
  P.classList.add('on');
  moneyShown = -1;
}
function itemHtml(it, i, sel) {
  const price = it.price != null ? (it.price ? yen(it.price) : 'free') : (it.right || '');
  return `<div class="vn-it${i === sel ? ' on' : ''}${it.dis ? ' dis' : ''}${it.sep ? ' sep' : ''}" data-i="${i}"><div class="l">${it.sw != null ? `<span class="sw" style="background:${hex(it.sw)}"></span>` : ''}${esc(it.label)}${it.jp ? `<i>${esc(it.jp)}</i>` : ''}${it.tag ? `<span class="t${it.tagW ? ' w' : ''}">${esc(it.tag)}</span>` : ''}</div><div class="p">${price}</div>${it.note ? `<div class="n">${esc(it.note)}</div>` : ''}</div>`;
}
function renderList() {
  const v = scr.view; let h = '';
  for (let i = 0; i < v.items.length; i++) h += itemHtml(v.items[i], i, v.sel);
  ui.list.innerHTML = h; renderCard();
  const e = ui.list.children[v.sel]; if (e && e.scrollIntoView) e.scrollIntoView({ block: 'nearest' });
}
function renderCard() {
  const v = scr.view, it = v.items[v.sel];
  ui.card.innerHTML = it ? (it.card ? it.card() : v.card ? v.card(it) : defaultCard(it)) : '';
  ttCv = ui.card.querySelector ? ui.card.querySelector('canvas.vn-tt') : null;   // armory turntable preview
}
function defaultCard(it) {
  if (!it.desc && !it.glyph) return '';
  return `${it.glyph ? `<div class="g">${esc(it.glyph)}</div>` : ''}<div class="b"><h4>${esc(it.label)}${it.jp ? `<i>${esc(it.jp)}</i>` : ''}</h4>${it.desc ? `<p>${esc(it.desc)}</p>` : ''}${it.eff ? `<div class="ef">${esc(it.eff)}</div>` : ''}</div>`;
}
function setSel(i) {
  const v = scr.view; if (!v || v.game) return;
  const n = v.items.length; if (!n) return;
  i = ((i % n) + n) % n;
  if (i === v.sel) return;
  const a = ui.list.children[v.sel], b = ui.list.children[i];
  if (a) a.classList.remove('on'); if (b) { b.classList.add('on'); if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); }
  v.sel = i; renderCard();
  G.emit('ui', { type: 'move' });
  if (v.focus) v.focus(v.items[i]);
}
function refresh() { if (scr && scr.view && !scr.view.game) { const v = scr.view; if (v.rebuild) v.items = v.rebuild(); v.sel = clamp(v.sel, 0, v.items.length - 1); renderList(); } }
function refreshSide() { if (scr && scr.view && scr.view.game && scr.view.side) ui.side.innerHTML = scr.view.side(); }
function msg(text, cls = '', sec = 3.2) {
  ui.msg.textContent = text || ''; ui.msg.className = 'vn-msg' + (cls ? ' ' + cls : ''); msgT = sec;
}
function pay(cost, item, reason) {
  if (G.money < cost) { deny(`Not enough cash: ${yen(cost - G.money)} short.`); return false; }
  G.addMoney(-cost, reason || item || 'shop');
  G.emit('venue', { type: 'buy', spot: scr && scr.spot, item, cost }); G.emit('ui', { type: 'buy' });
  return true;
}
function deny(text) {
  if (text) msg(text, 'bad');
  G.emit('venue', { type: 'deny', spot: scr && scr.spot }); G.emit('ui', { type: 'deny' });
}
function win(amount, item, reason) {
  if (amount > 0) G.addMoney(amount, reason || item);
  G.emit('venue', { type: 'win', spot: scr && scr.spot, item, cost: -amount }); G.emit('ui', { type: 'win' });
}
function heal(n) { const p = G.player; if (!p || p.dead) return; p.health = Math.min(100, (p.health || 0) + n); }
function runBoost(sec, k = 1.2) { const p = G.player; if (!p) return; p.runBoost = { k, until: G.time + sec }; }
const LEAVE = () => ({ id: 'leave', label: 'Leave', jp: '出る', sep: true, act: () => close() });

// ───────────────────────── spot kinds ─────────────────────────
export const SPOT_KINDS = {
  counter: { label: 'Shop', jp: 'レジ', open: openCounter },
  'ramen-seat': { label: 'Eat ramen', jp: 'らーめん', price: '¥900', open: openRamen },
  crane: { label: 'Claw machine', jp: 'クレーンゲーム', price: '¥100', open: openCrane },
  cabinet: { label: 'Play Midnight Parcel', jp: '深夜便', price: '¥100', open: openCabinet },
  rack: { label: 'Browse outfits', jp: '服を見る', open: s => openOutfits(s, true) },
  wardrobe: { label: 'Wardrobe', jp: 'クローゼット', open: s => openOutfits(s, false) },
  bed: { label: 'Sleep', jp: '寝る', open: openBed },
  'bar-seat': { label: 'Sit at the bar', jp: 'カウンター', open: openBar },
  darts: { label: 'Darts', jp: 'ダーツ', price: '¥500 stake', open: openDarts },
  'dealer-desk': { label: 'Car showroom', jp: 'ショールーム', open: openDealer },
  'tuner-desk': { label: 'Tuning desk', jp: 'チューニング', open: openTuner },
  lift: { label: 'Take the lift', jp: 'エレベーター', open: openLift },
  scope: { label: 'Coin telescope', jp: '望遠鏡', price: '¥100', open: openScope },
  omikuji: { label: 'Draw a fortune', jp: 'おみくじ', price: '¥100', open: openOmikuji },
  gacha: { label: 'Capsule toys', jp: 'ガチャ', price: '¥200', open: openGacha },
  // round 3
  armory: { label: 'Weapon counter', jp: '武具', open: openArmory, ok: () => weaponsReady() },
  'gym-bag': { label: 'Hit the heavy bag', jp: 'サンドバッグ', price: '¥300 a round', open: openGym },
  bath: { label: 'Take a bath', jp: 'お風呂', price: '¥500', open: openBath },
  capsule: { label: 'Rent a capsule', jp: 'カプセル', price: '¥3,000', open: openCapsule },
  pharmacy: { label: 'Drugstore counter', jp: '薬局', open: openPharmacy },
  'sushi-seat': { label: 'Sit at the belt', jp: '回転寿司', price: '¥200–¥600', open: openSushi },
  karaoke: { label: 'Sing karaoke', jp: 'カラオケ', price: '¥500 a song', open: openKaraoke },
  bookshelf: { label: 'Browse the shelves', jp: '本棚', open: openBooks },
  cat: { label: 'Pet the cat', jp: '猫をなでる', open: openCat },
  'cafe-seat': { label: 'Order a drink', jp: 'カフェ', open: s => openBar(s, true) },
  gadgets: { label: 'Gadget counter', jp: 'ガジェット', open: openGadgets },
  souvenir: { label: 'Souvenir shop', jp: 'おみやげ', open: openSouvenir },
};
// shops close up for two minutes after a crime in their room (peds.js emits 'crime' {room})
const REFUSE = new Map();   // room id → G.time until
const NO_REFUSE = new Set(['lift', 'scope', 'bed', 'wardrobe']);
function refused(s) { if (!s || !s.room || NO_REFUSE.has(s.kind)) return false; const u = REFUSE.get(s.room); return u != null && G.time < u; }
/** Use a spot now (the E key does this; tests and other modules may call it). Returns true when something opened. */
export function use(spot) {
  if (!spot || scr) return false;
  const K = SPOT_KINDS[spot.kind]; if (!K) return false;
  if (K.ok && !K.ok()) return false;
  if (refused(spot)) {
    G.toast('The staff are hiding', '店員が隠れている · come back in a couple of minutes', 2600);
    G.emit('venue', { type: 'deny', spot }); G.emit('ui', { type: 'deny' });
    return false;
  }
  try { K.open(spot); } catch (e) { console.error('[venues] open ' + spot.kind, e); if (scr) close(); return false; }
  return !!scr;
}

// ── counter (konbini) ──
function openCounter(spot) { openScreen(spot); counterMenu(); }
function counterMenu() {
  const r = roomOf(scr.spot);
  menu({
    title: (r && r.name) || 'Konbini', jp: (r && r.jp) || 'コンビニ', sub: '24時間営業 · OPEN ALL NIGHT',
    items: [...KONBINI.map(k => ({ ...k, act: () => buyKonbini(k) })), LEAVE()],
  });
}
function buyKonbini(k) {
  if (k.id === 'scratch') { if (pay(k.price, 'scratch', 'Scratch card')) startScratch(); return; }
  if (!pay(k.price, k.id, k.label)) return;
  if (k.heal) heal(k.heal);
  if (k.boost) runBoost(k.boost, 1.2);
  const hp = Math.round((G.player && G.player.health) || 0);
  msg(`${k.label}. ${k.eff}.` + (k.heal ? ` Health ${hp}.` : ''), 'good');
  G.emit('venue', { type: 'eat', spot: scr.spot, item: k.id, cost: k.price });
}
// scratch card
const SC = { syms: [0, 0, 0], prog: [0, 0, 0], cur: 0, t: 0, prize: 0, done: false, rows: null };
function startScratch() {
  // decide the outcome first (fair odds ≈ 70 % return), then lay out symbols that show it
  let r = Math.random(), win = -1;
  for (let i = 0; i < SCRATCH_SYM.length; i++) { const s = SCRATCH_SYM[i]; if (s.p && r < s.p) { win = i; break; } r -= s.p; }
  if (win >= 0) SC.syms[0] = SC.syms[1] = SC.syms[2] = win;
  else {
    const n = SCRATCH_SYM.length;
    do { for (let k = 0; k < 3; k++) SC.syms[k] = (Math.random() * n) | 0; if (Math.random() < 0.45) { SC.syms[1] = SC.syms[0]; } }
    while (SC.syms[0] === SC.syms[1] && SC.syms[1] === SC.syms[2]);
    if (Math.random() < 0.5) { const t = SC.syms[2]; SC.syms[2] = SC.syms[1]; SC.syms[1] = t; }
  }
  SC.prize = win >= 0 ? SCRATCH_SYM[win].prize : 0;
  SC.prog[0] = SC.prog[1] = SC.prog[2] = 0; SC.cur = 0; SC.t = 0; SC.done = false; SC.paid = false;
  gameView({
    title: 'Hoshi Scratch', jp: '星くじ', sub: 'MATCH THREE',
    hint: '<span><kbd>E</kbd>scratch</span><span><kbd>Esc</kbd>back to the shop</span>',
    side: () => `<h5>Prizes</h5>${SCRATCH_SYM.filter(s => s.prize).map(s => `<div><b style="color:${s.col}">${s.k}${s.k}${s.k}</b> &nbsp;${esc(s.name)} <span style="float:right">${yen(s.prize)}</span></div>`).join('')}<h5 style="margin-top:8px">How</h5><div>Press <kbd>E</kbd> or tap the card to scratch each window.</div>`,
    update: updScratch, draw: drawScratch, back: () => { if (SC.cur < 3 && !SC.done) finishScratch(true); counterMenu(); },
  });
}
function finishScratch(silent) {
  if (SC.done) return; SC.done = true;
  if (SC.prize > 0) { win(SC.prize, 'scratch', 'Scratch card'); if (!silent) msg(`Three of a kind! You win ${yen(SC.prize)}.`, 'good', 5); }
  else if (!silent) msg('No match. Better luck next card.', '', 4);
}
function updScratch(dt) {
  if (SC.cur < 3) {
    if (SC.prog[SC.cur] > 0) { SC.prog[SC.cur] = Math.min(1, SC.prog[SC.cur] + dt * 2.2); if (SC.prog[SC.cur] >= 1) { SC.cur++; G.emit('ui', { type: 'move' }); if (SC.cur === 3) finishScratch(false); } }
    else if (IN.ok || IN.tap) { SC.prog[SC.cur] = 0.001; G.emit('ui', { type: 'select' }); }
  } else if (IN.ok || IN.tap) {
    if (pay(200, 'scratch', 'Scratch card')) startScratch();
  }
  SC.t += dt;
}
function drawScratch(c) {
  c.fillStyle = '#0a0b12'; c.fillRect(0, 0, 640, 480);
  // the card
  const x = 70, y = 60, w = 500, h = 340;
  const g = c.createLinearGradient(x, y, x + w, y + h); g.addColorStop(0, '#1b1440'); g.addColorStop(0.55, '#3a1a5a'); g.addColorStop(1, '#0f2a4a');
  c.fillStyle = g; c.beginPath(); c.roundRect(x, y, w, h, 14); c.fill();
  c.strokeStyle = 'rgba(255,214,120,.8)'; c.lineWidth = 2; c.beginPath(); c.roundRect(x + 8, y + 8, w - 16, h - 16, 10); c.stroke();
  for (let i = 0; i < 40; i++) { const sx = x + 20 + ((i * 97) % (w - 40)), sy = y + 20 + ((i * 53) % 70); c.fillStyle = `rgba(255,240,200,${0.25 + (i % 3) * 0.2})`; c.fillRect(sx, sy, 2, 2); }
  c.textAlign = 'center'; c.fillStyle = '#ffd678'; c.font = `700 44px ${F_MIN}`; c.fillText('星くじ', 320, y + 70);
  c.font = `600 14px ${F_LAT}`; c.fillStyle = '#e8dcff'; c.fillText('H O S H I   S C R A T C H   ·   M A T C H   T H R E E', 320, y + 98);
  for (let k = 0; k < 3; k++) {
    const px = x + 40 + k * 150, py = y + 130, pw = 120, ph = 150;
    c.fillStyle = '#f6f0e2'; c.beginPath(); c.roundRect(px, py, pw, ph, 8); c.fill();
    const s = SCRATCH_SYM[SC.syms[k]];
    c.fillStyle = s.col; c.beginPath(); c.arc(px + pw / 2, py + 68, 42, 0, TAU); c.fill();
    c.fillStyle = s.fg; c.font = `700 46px ${F_MIN}`; c.fillText(s.k, px + pw / 2, py + 84);
    c.fillStyle = '#4a4058'; c.font = `500 12px ${F_LAT}`; c.fillText(s.name.toUpperCase(), px + pw / 2, py + 134);
    // silver coating with a ragged scratched edge
    const pr = SC.prog[k], rows = 12, rh = ph / rows;
    if (pr < 1) {
      for (let r = 0; r < rows; r++) {
        const gone = clamp(pr * rows * 1.15 - r * 0.9, 0, 1), cw = pw * (1 - gone);
        if (cw <= 0.5) continue;
        const off = (r % 2) ? 0 : pw - cw;
        c.fillStyle = r % 2 ? '#b9bcc8' : '#c4c7d2'; c.fillRect(px + off, py + r * rh, cw, rh + 0.6);
      }
      if (pr === 0) { c.fillStyle = 'rgba(80,84,100,.85)'; c.font = `700 30px ${F_MIN}`; c.fillText('？', px + pw / 2, py + 86); }
    }
  }
  c.font = `500 15px ${F_LAT}`; c.fillStyle = '#fff';
  const tl = SC.cur < 3 ? (SC.prog[SC.cur] > 0 ? 'scratching…' : `press E to scratch window ${SC.cur + 1}`)
    : SC.prize > 0 ? `WINNER — ${yen(SC.prize)}` : 'no match · press E for another card (¥200)';
  c.fillText(tl, 320, y + h - 26);
  if (SC.cur >= 3 && SC.prize > 0) { c.fillStyle = `rgba(255,214,120,${0.5 + 0.5 * Math.sin(SC.t * 8)})`; c.font = `700 22px ${F_LAT}`; c.fillText('★ 当たり ★', 320, y + 120); }
  c.textAlign = 'left';
}

// ── ramen ──
function openRamen(spot) {
  const r = roomOf(spot);
  openScreen(spot);
  menu({
    title: (r && r.name) || 'Ramen', jp: (r && r.jp) || 'らーめん', sub: 'いらっしゃい！ · TAKE A SEAT',
    items: [...RAMEN.map(k => ({ ...k, act: () => eatRamen(k) })), LEAVE()],
  });
}
const RB = { t: 0, item: null };
function eatRamen(k) {
  if (!pay(k.price, k.id, k.label)) return;
  const s = scr.spot, p = G.player;
  if (p && Math.hypot(p.pos.x - s.x, p.pos.z - s.z) > 0.3 && player.teleport) player.teleport(s.x, s.z, s.yaw || 0, s.y);
  face(s);
  RB.t = 0; RB.item = k; RB.done = false;
  gameView({ title: k.label, jp: k.jp, sub: 'いただきます', hint: '<span>enjoy</span>', side: () => `<h5>Tonight</h5><div class="big">${esc(k.jp)}</div><div>${esc(k.desc)}</div><h5>Effect</h5><div>${esc(k.eff)}</div>`, update: updRamen, draw: drawRamen, back: () => {} });
}
function updRamen(dt) {
  RB.t += dt;
  if (RB.t > 3.4 && !RB.done) {
    RB.done = true;
    const p = G.player; if (p && !p.dead) p.health = 100;
    BUFF.fed = G.time + RB.item.fed;
    G.emit('venue', { type: 'eat', spot: scr.spot, item: RB.item.id, cost: RB.item.price });
    G.emit('ui', { type: 'win' });
    G.toast('Well fed', `満腹 · slow healing for ${Math.round(RB.item.fed / 60)} min`, 3200);
    close();
  }
}
function drawRamen(c) {
  const t = RB.t;
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#2a1608'); g.addColorStop(1, '#0c0604'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  // counter wood
  c.fillStyle = '#6a3e1e'; c.fillRect(0, 330, 640, 150); c.fillStyle = '#82502a'; c.fillRect(0, 330, 640, 8);
  for (let i = 0; i < 9; i++) { c.fillStyle = 'rgba(0,0,0,.08)'; c.fillRect(0, 350 + i * 14, 640, 2); }
  // noren strip at the top
  for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? '#1c2a5a' : '#22336a'; c.fillRect(i * 128, 0, 124, 70); }
  c.fillStyle = '#f3eadb'; c.font = `700 30px ${F_MIN}`; c.textAlign = 'center'; c.fillText('ら ー め ん', 320, 46);
  // bowl
  const cx = 320, cy = 300;
  c.fillStyle = '#1a0e0a'; c.beginPath(); c.ellipse(cx, cy + 62, 150, 18, 0, 0, TAU); c.fill();
  c.fillStyle = '#b8241c'; c.beginPath(); c.moveTo(cx - 170, cy); c.quadraticCurveTo(cx - 150, cy + 96, cx, cy + 100); c.quadraticCurveTo(cx + 150, cy + 96, cx + 170, cy); c.closePath(); c.fill();
  c.strokeStyle = '#f3eadb'; c.lineWidth = 3; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(cx - 110 + i * 44, cy + 40, 10, 0, Math.PI); c.stroke(); }
  const eat = clamp((t - 0.8) / 2.2, 0, 1);
  c.fillStyle = '#d89a48'; c.beginPath(); c.ellipse(cx, cy, 170, 34, 0, 0, TAU); c.fill();       // broth
  c.fillStyle = 'rgba(255,230,160,.35)'; c.beginPath(); c.ellipse(cx - 40, cy - 6, 70, 10, -0.1, 0, TAU); c.fill();
  if (eat < 0.95) {
    c.strokeStyle = '#f6dc8a'; c.lineWidth = 3;
    for (let i = 0; i < 9; i++) { c.beginPath(); const yy = cy - 14 + i * 3; c.moveTo(cx - 120 + eat * 60, yy); for (let x = -120 + eat * 60; x < 110 - eat * 50; x += 14) c.quadraticCurveTo(cx + x + 7, yy + (i % 2 ? 4 : -4), cx + x + 14, yy); c.stroke(); }
    c.fillStyle = '#e8b0a0'; c.beginPath(); c.ellipse(cx + 70, cy - 8, 34, 16, 0.2, 0, TAU); c.fill(); c.fillStyle = '#c8806a'; c.beginPath(); c.ellipse(cx + 70, cy - 8, 22, 9, 0.2, 0, TAU); c.fill();
    c.fillStyle = '#fff6e8'; c.beginPath(); c.ellipse(cx - 60, cy - 6, 22, 15, 0, 0, TAU); c.fill(); c.fillStyle = '#f2a81e'; c.beginPath(); c.arc(cx - 60, cy - 6, 9, 0, TAU); c.fill();
    c.fillStyle = '#16301a'; c.fillRect(cx + 110, cy - 50, 26, 46);
    c.fillStyle = '#fff'; c.beginPath(); c.arc(cx + 10, cy - 16, 14, 0, TAU); c.fill(); c.strokeStyle = '#e85a8a'; c.lineWidth = 2.5; c.beginPath(); c.arc(cx + 10, cy - 16, 8, 0, 5); c.stroke();
    c.fillStyle = '#4ea84a'; for (let i = 0; i < 10; i++) { c.fillRect(cx - 20 + (i * 37) % 90 - 40, cy + 4 - (i * 13) % 18, 5, 4); }
  }
  // chopsticks lifting noodles
  const lift = Math.max(0, Math.sin(clamp((t - 0.8) * 2.6, 0, 20))) * (eat < 1 ? 1 : 0);
  c.strokeStyle = '#d8b07a'; c.lineWidth = 6; c.lineCap = 'round';
  c.beginPath(); c.moveTo(cx + 40, cy - 20 - lift * 90); c.lineTo(cx + 230, cy - 160 - lift * 60); c.stroke();
  c.beginPath(); c.moveTo(cx + 30, cy - 10 - lift * 90); c.lineTo(cx + 236, cy - 140 - lift * 60); c.stroke();
  if (lift > 0.1) { c.strokeStyle = '#f6dc8a'; c.lineWidth = 3; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(cx + 34 + i * 3, cy - 14 - lift * 90); c.lineTo(cx + 30 + i * 4, cy - 4); c.stroke(); } }
  c.lineCap = 'butt';
  // steam
  for (let i = 0; i < 5; i++) {
    const ph = t * 1.4 + i * 1.3, a = 0.18 + 0.12 * Math.sin(ph);
    c.strokeStyle = `rgba(255,255,255,${a})`; c.lineWidth = 8; c.beginPath();
    for (let k = 0; k < 8; k++) { const yy = cy - 40 - k * 22, xx = cx - 90 + i * 45 + Math.sin(ph + k * 0.7) * 14; if (k) c.lineTo(xx, yy); else c.moveTo(xx, yy); }
    c.stroke();
  }
  c.fillStyle = '#fff'; c.font = `600 28px ${F_MIN}`;
  c.fillText(t < 1.0 ? 'いただきます' : t < 2.6 ? 'ずるずる…' : 'ごちそうさまでした', 320, 130);
  c.font = `500 13px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.7)';
  c.fillText(t < 1.0 ? 'thanks for the food' : t < 2.6 ? 'slurp' : 'that was wonderful', 320, 154);
  c.textAlign = 'left';
}

// ───────────────────────── sprites (drawn once) ─────────────────────────
const SPR = {};
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function ell(c, x, y, rx, ry, col) { c.fillStyle = col; c.beginPath(); c.ellipse(x, y, Math.abs(rx), Math.abs(ry), 0, 0, TAU); c.fill(); }
function poly(c, col, ...p) { c.fillStyle = col; c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.closePath(); c.fill(); }
function rr(c, x, y, w, h, r, col) { c.fillStyle = col; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
function eyes(c, x1, x2, y, r = 3.2, col = '#1a1418') { ell(c, x1, y, r, r * 1.15, col); ell(c, x2, y, r, r * 1.15, col); ell(c, x1 + r * 0.35, y - r * 0.4, r * 0.35, r * 0.35, '#fff'); ell(c, x2 + r * 0.35, y - r * 0.4, r * 0.35, r * 0.35, '#fff'); }
function blush(c, x1, x2, y) { ell(c, x1, y, 5, 3, 'rgba(255,120,140,.55)'); ell(c, x2, y, 5, 3, 'rgba(255,120,140,.55)'); }
function arcEye(c, x, y, r = 3.5) { c.strokeStyle = '#1a1418'; c.lineWidth = 2.2; c.lineCap = 'round'; c.beginPath(); c.arc(x, y + 1, r, Math.PI * 1.15, Math.PI * 1.85); c.stroke(); }
const PLUSH_DRAW = {
  luckycat(c) {
    ell(c, 0, -22, 25, 22, '#f6f2ea'); ell(c, -11, -14, 7, 5, '#e3a24a');
    ell(c, 18, -46, 6, 11, '#fbf8f2'); ell(c, 19, -60, 7, 7, '#fbf8f2'); ell(c, 19, -62, 3, 2, '#ffb0b8');
    ell(c, 0, -50, 21, 18, '#fbf8f2');
    poly(c, '#fbf8f2', -19, -56, -14, -76, -3, -64); poly(c, '#fbf8f2', 19, -56, 14, -76, 3, -64);
    poly(c, '#ffb0b8', -15, -60, -13, -70, -7, -63); poly(c, '#ffb0b8', 15, -60, 13, -70, 7, -63);
    ell(c, 11, -62, 5, 4, '#3a3236');
    arcEye(c, -8, -51); arcEye(c, 8, -51); poly(c, '#ff8a9a', -2, -45, 2, -45, 0, -42.5); blush(c, -13, 13, -44);
    c.strokeStyle = 'rgba(60,50,50,.5)'; c.lineWidth = 1; for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 6, -44); c.lineTo(s * 20, -46); c.moveTo(s * 6, -42); c.lineTo(s * 20, -40); c.stroke(); }
    rr(c, -16, -36, 32, 5, 2.5, '#d8262c'); ell(c, 0, -30, 4.5, 4.5, '#f2c230'); ell(c, -1, -31, 1.4, 1.4, '#fff6c8');
    ell(c, -12, -6, 7, 5, '#fbf8f2'); ell(c, 12, -6, 7, 5, '#fbf8f2');
  },
  tanuki(c) {
    ell(c, 0, -24, 25, 24, '#8a5a34'); ell(c, 0, -20, 16, 16, '#f0dcb8');
    ell(c, 0, -50, 21, 17, '#9a6a40'); ell(c, -15, -64, 6, 6, '#6a4224'); ell(c, 15, -64, 6, 6, '#6a4224'); ell(c, -15, -64, 3, 3, '#2a1a10'); ell(c, 15, -64, 3, 3, '#2a1a10');
    ell(c, -8, -50, 8, 6, '#3a2414'); ell(c, 8, -50, 8, 6, '#3a2414'); ell(c, 0, -43, 9, 6, '#f0dcb8');
    eyes(c, -8, 8, -51, 2.6, '#0a0606'); ell(c, 0, -45, 2.6, 2, '#1a0e08');
    poly(c, '#5ab04a', -4, -67, 6, -78, 10, -66); c.strokeStyle = '#3a8030'; c.lineWidth = 1; c.beginPath(); c.moveTo(-2, -67); c.lineTo(8, -72); c.stroke();
    ell(c, -13, -4, 7, 5, '#6a4224'); ell(c, 13, -4, 7, 5, '#6a4224'); ell(c, 22, -14, 6, 10, '#7a4a28');
  },
  daruma(c) {
    ell(c, 0, -26, 26, 26, '#c81e2a'); ell(c, 0, -34, 16, 14, '#f6ecd8');
    c.strokeStyle = '#1a1010'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(-12, -42); c.quadraticCurveTo(-6, -46, -2, -42); c.moveTo(2, -42); c.quadraticCurveTo(6, -46, 12, -42); c.stroke();
    ell(c, -6, -35, 4, 4, '#fff'); ell(c, -6, -35, 2.4, 2.4, '#111'); ell(c, 6, -35, 4, 4, '#fff'); c.strokeStyle = '#111'; c.lineWidth = 1; c.beginPath(); c.arc(6, -35, 4, 0, TAU); c.stroke();
    c.strokeStyle = '#1a1010'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(-6, -27); c.quadraticCurveTo(0, -24, 6, -27); c.stroke();
    c.strokeStyle = '#f2c230'; c.lineWidth = 2; c.beginPath(); c.arc(0, -14, 12, 0.2, Math.PI - 0.2); c.stroke(); c.beginPath(); c.moveTo(-10, -12); c.lineTo(10, -12); c.stroke();
    ell(c, -12, -46, 4, 6, 'rgba(255,255,255,.18)');
  },
  onigiri(c) {
    c.fillStyle = '#fbfaf5'; c.beginPath(); c.moveTo(0, -46); c.quadraticCurveTo(6, -46, 26, -10); c.quadraticCurveTo(30, 0, 18, 0); c.lineTo(-18, 0); c.quadraticCurveTo(-30, 0, -26, -10); c.quadraticCurveTo(-6, -46, 0, -46); c.fill();
    rr(c, -12, -18, 24, 18, 2, '#1c2a1e'); c.fillStyle = 'rgba(80,120,80,.4)'; c.fillRect(-10, -16, 3, 14);
    eyes(c, -7, 7, -26, 2.6); blush(c, -13, 13, -22); c.strokeStyle = '#1a1418'; c.lineWidth = 1.6; c.beginPath(); c.arc(0, -24, 2.5, 0.2, Math.PI - 0.2); c.stroke();
  },
  ramen(c) {
    ell(c, 0, -26, 30, 8, '#d89a48');
    c.strokeStyle = '#f6dc8a'; c.lineWidth = 2; for (let i = -2; i <= 2; i++) { c.beginPath(); c.moveTo(-22, -26 + i * 2); c.quadraticCurveTo(0, -30 + i * 2, 22, -26 + i * 2); c.stroke(); }
    ell(c, 12, -30, 7, 5, '#fff6e8'); ell(c, 12, -30, 3, 3, '#f2a81e'); ell(c, -10, -31, 6, 4, '#fff'); c.strokeStyle = '#e85a8a'; c.lineWidth = 1.2; c.beginPath(); c.arc(-10, -31, 2.5, 0, 5); c.stroke();
    c.fillStyle = '#b8241c'; c.beginPath(); c.moveTo(-32, -26); c.quadraticCurveTo(-28, 0, 0, 0); c.quadraticCurveTo(28, 0, 32, -26); c.closePath(); c.fill();
    c.strokeStyle = '#f3eadb'; c.lineWidth = 1.6; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(-15 + i * 10, -14, 3, 0, Math.PI); c.stroke(); }
    eyes(c, -7, 7, -14, 2.4, '#2a0a08'); c.strokeStyle = '#d8b07a'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(4, -32); c.lineTo(26, -50); c.moveTo(8, -31); c.lineTo(30, -46); c.stroke();
  },
  keicar(c) {
    rr(c, -28, -30, 56, 26, 7, '#7fd6c0'); rr(c, -20, -42, 40, 16, 6, '#7fd6c0');
    rr(c, -16, -39, 14, 10, 3, '#1c2a3a'); rr(c, 2, -39, 14, 10, 3, '#1c2a3a'); ell(c, -10, -37, 3, 2, 'rgba(255,255,255,.4)');
    ell(c, -18, -18, 5, 5, '#fff8d0'); ell(c, 18, -18, 5, 5, '#fff8d0'); ell(c, -18, -18, 2.4, 2.4, '#1a1418'); ell(c, 18, -18, 2.4, 2.4, '#1a1418');
    c.strokeStyle = '#2a4a44'; c.lineWidth = 1.6; c.beginPath(); c.arc(0, -14, 5, 0.3, Math.PI - 0.3); c.stroke(); blush(c, -10, 10, -12);
    ell(c, -16, -4, 7, 6, '#1a1a1e'); ell(c, 16, -4, 7, 6, '#1a1a1e'); ell(c, -16, -4, 3, 3, '#999'); ell(c, 16, -4, 3, 3, '#999');
  },
  cone(c) {
    rr(c, -24, -7, 48, 7, 2, '#222'); poly(c, '#f26a1a', -18, -7, 18, -7, 4, -64, -4, -64);
    poly(c, '#f4f4f0', -13.5, -24, 13.5, -24, 10.4, -34, -10.4, -34); poly(c, '#f4f4f0', -8, -44, 8, -44, 6, -51, -6, -51);
    eyes(c, -5, 5, -16, 2.2); c.strokeStyle = '#1a1418'; c.lineWidth = 1.4; c.beginPath(); c.arc(0, -13, 2.4, 0.2, Math.PI - 0.2); c.stroke();
  },
  nikuman(c) {
    c.fillStyle = '#f8f4ec'; c.beginPath(); c.moveTo(-28, -4); c.quadraticCurveTo(-30, -36, 0, -40); c.quadraticCurveTo(30, -36, 28, -4); c.quadraticCurveTo(0, 2, -28, -4); c.fill();
    c.strokeStyle = 'rgba(180,160,130,.7)'; c.lineWidth = 1.2; for (let i = -3; i <= 3; i++) { c.beginPath(); c.moveTo(0, -39); c.quadraticCurveTo(i * 5, -34, i * 7, -28); c.stroke(); }
    ell(c, 0, -39, 3, 2, '#e8dcc8'); eyes(c, -8, 8, -18, 2.4); blush(c, -14, 14, -14); c.strokeStyle = '#1a1418'; c.lineWidth = 1.4; c.beginPath(); c.arc(0, -15, 2.2, 0.2, Math.PI - 0.2); c.stroke();
  },
  ebi(c) {
    c.fillStyle = '#e8a83a'; c.beginPath(); c.moveTo(-30, -10); c.quadraticCurveTo(-28, -30, 0, -30); c.quadraticCurveTo(22, -30, 26, -18); c.quadraticCurveTo(22, -4, 0, -4); c.quadraticCurveTo(-24, -2, -30, -10); c.fill();
    for (let i = 0; i < 14; i++) ell(c, -24 + (i * 37) % 46, -10 - (i * 17) % 18, 3, 2.4, '#f6c860');
    poly(c, '#e8463a', 24, -20, 36, -32, 38, -20, 36, -8); poly(c, '#c8282a', 26, -18, 36, -22, 34, -14);
    eyes(c, -18, -8, -18, 2.2);
  },
  tako(c) {
    for (let i = 0; i < 6; i++) { const x = -20 + i * 8; ell(c, x, -8, 4.5, 9, '#e8506a'); ell(c, x, -4, 2, 2, '#ffb8c4'); }
    ell(c, 0, -30, 22, 20, '#ee5a74'); rr(c, -22, -40, 44, 6, 3, '#f4f4f0'); poly(c, '#f4f4f0', 18, -40, 30, -46, 28, -36);
    eyes(c, -8, 8, -28, 2.6); ell(c, 0, -20, 4, 3, '#c83a54'); ell(c, 0, -20, 2, 1.6, '#7a1a2a'); blush(c, -14, 14, -23);
  },
  kaeru(c) {
    ell(c, 0, -18, 26, 18, '#5ac04a'); ell(c, 0, -14, 16, 11, '#d8f0a8');
    ell(c, -12, -36, 9, 9, '#5ac04a'); ell(c, 12, -36, 9, 9, '#5ac04a'); ell(c, -12, -37, 6, 6, '#fff'); ell(c, 12, -37, 6, 6, '#fff');
    ell(c, -11, -37, 3.2, 3.6, '#111'); ell(c, 13, -37, 3.2, 3.6, '#111');
    c.strokeStyle = '#2a6a20'; c.lineWidth = 1.8; c.beginPath(); c.arc(0, -24, 10, 0.25, Math.PI - 0.25); c.stroke(); blush(c, -16, 16, -24);
    ell(c, -18, -2, 8, 4, '#4aa83c'); ell(c, 18, -2, 8, 4, '#4aa83c');
  },
  obake(c) {
    c.fillStyle = '#f2f4ff'; c.beginPath(); c.moveTo(-22, -4); c.lineTo(-22, -34); c.quadraticCurveTo(-22, -56, 0, -56); c.quadraticCurveTo(22, -56, 22, -34); c.lineTo(22, -4);
    for (let i = 0; i < 4; i++) c.quadraticCurveTo(16.5 - i * 11, 4 - (i % 2) * 6, 11 - i * 11, -4); c.closePath(); c.fill();
    eyes(c, -8, 8, -36, 2.8, '#1a1a3a'); c.fillStyle = '#1a1a3a'; c.beginPath(); c.ellipse(0, -27, 5, 4, 0, 0, Math.PI); c.fill(); ell(c, 0, -25, 2.6, 2, '#6a8aff');
    blush(c, -14, 14, -30); ell(c, -10, -46, 4, 6, 'rgba(255,255,255,.7)');
  },
};
const CAP_DRAW = {
  vending(c) { rr(c, -18, -60, 36, 60, 3, '#e8f0f4'); rr(c, -14, -56, 28, 24, 2, '#1a2a4a'); for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) rr(c, -12 + i * 7, -54 + j * 11, 5, 9, 1, ['#e84a4a', '#4ac0e8', '#f2c230', '#5ac04a'][(i + j) % 4]); rr(c, -14, -28, 28, 4, 1, '#88aacc'); rr(c, -12, -14, 24, 8, 1, '#222'); },
  manhole(c) { ell(c, 0, -30, 28, 28, '#5a5e66'); ell(c, 0, -30, 23, 23, '#7a7f88'); c.strokeStyle = '#4a4e56'; c.lineWidth = 2; for (let i = 0; i < 8; i++) { c.beginPath(); c.arc(0, -30, 6 + i * 2, i, i + 2.4); c.stroke(); } ell(c, 0, -30, 7, 7, '#e8506a'); },
  signal(c) { rr(c, -3, -20, 6, 20, 1, '#666'); rr(c, -14, -64, 28, 46, 3, '#2a2e34'); ell(c, 0, -52, 9, 9, '#1a1a1a'); ell(c, 0, -30, 9, 9, '#3ae07a'); poly(c, '#0a3a1a', -3, -36, 3, -36, 4, -24, -4, -24); },
  lantern(c) { ell(c, 0, -32, 20, 26, '#e8302a'); c.strokeStyle = 'rgba(80,0,0,.4)'; c.lineWidth = 1.2; for (let i = -3; i <= 3; i++) { c.beginPath(); c.ellipse(0, -32, Math.abs(20 * Math.cos(i * 0.4)), 26, 0, 0, TAU); c.stroke(); } rr(c, -10, -60, 20, 5, 1, '#1a1a1a'); rr(c, -10, -9, 20, 5, 1, '#1a1a1a'); c.fillStyle = '#1a1a1a'; c.font = `700 16px ${F_MIN}`; c.textAlign = 'center'; c.fillText('酒', 0, -26); c.textAlign = 'left'; },
  taxisign(c) { rr(c, -26, -14, 52, 10, 2, '#222'); c.fillStyle = '#f2d22e'; c.beginPath(); c.moveTo(-24, -14); c.quadraticCurveTo(-22, -46, 0, -46); c.quadraticCurveTo(22, -46, 24, -14); c.fill(); c.fillStyle = '#1a1a1a'; c.font = `700 13px ${F_LAT}`; c.textAlign = 'center'; c.fillText('TAXI', 0, -24); c.textAlign = 'left'; },
  umbrella(c) { c.strokeStyle = '#ddd'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(0, -48); c.lineTo(0, -6); c.arc(-5, -6, 5, 0, Math.PI); c.stroke(); c.fillStyle = 'rgba(220,235,255,.55)'; c.beginPath(); c.moveTo(-32, -38); c.quadraticCurveTo(0, -78, 32, -38); for (let i = 0; i < 4; i++) c.quadraticCurveTo(24 - i * 16, -44, 16 - i * 16, -38); c.closePath(); c.fill(); c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 1; c.stroke(); },
  scootercat(c) { ell(c, -16, -6, 7, 7, '#222'); ell(c, 18, -6, 7, 7, '#222'); rr(c, -20, -18, 40, 10, 5, '#e8506a'); rr(c, 12, -40, 5, 24, 2, '#e8506a'); ell(c, -4, -30, 11, 10, '#f0a040'); ell(c, -4, -46, 10, 9, '#f0a040'); poly(c, '#f0a040', -13, -50, -11, -60, -5, -53); poly(c, '#f0a040', 5, -50, 3, -60, -3, -53); arcEye(c, -8, -47, 2.4); arcEye(c, 0, -47, 2.4); rr(c, 10, -44, 12, 3, 1, '#ccc'); },
  jelly(c) { c.strokeStyle = 'rgba(160,220,255,.8)'; c.lineWidth = 2; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(-12 + i * 6, -30); c.quadraticCurveTo(-16 + i * 6, -16, -10 + i * 6, -2); c.stroke(); } c.fillStyle = 'rgba(140,200,255,.85)'; c.beginPath(); c.moveTo(-20, -30); c.quadraticCurveTo(-20, -58, 0, -58); c.quadraticCurveTo(20, -58, 20, -30); c.closePath(); c.fill(); ell(c, 0, -44, 8, 6, 'rgba(255,255,255,.6)'); eyes(c, -6, 6, -38, 2, '#1a2a4a'); },
  ticket(c) { rr(c, -22, -62, 44, 62, 3, '#d8dce4'); rr(c, -18, -58, 36, 10, 1, '#c81e2a'); c.fillStyle = '#fff'; c.font = `700 8px ${F_JP}`; c.textAlign = 'center'; c.fillText('食券', 0, -50); c.textAlign = 'left'; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) rr(c, -16 + i * 11, -44 + j * 9, 9, 7, 1, j === 0 && i === 0 ? '#f2c230' : '#fff'); rr(c, -10, -12, 20, 6, 1, '#222'); },
  goldcat(c) { c.save(); c.scale(0.86, 0.86); PLUSH_DRAW.luckycat(c); c.restore(); c.globalCompositeOperation = 'source-atop'; const g = c.createLinearGradient(-30, -70, 30, 0); g.addColorStop(0, 'rgba(255,230,120,.85)'); g.addColorStop(0.5, 'rgba(220,160,30,.8)'); g.addColorStop(1, 'rgba(255,220,100,.85)'); c.fillStyle = g; c.fillRect(-40, -80, 80, 80); c.globalCompositeOperation = 'source-over'; },
};
function makeSprite(fn, size = 128, k = 1.45) {
  const cv = mkCanvas(size, size), c = cv.getContext('2d');
  c.translate(size / 2, size - 6); c.scale(k, k); fn(c);
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-atop';
  const g = c.createLinearGradient(0, 0, size * 0.3, size); g.addColorStop(0, 'rgba(255,255,255,.14)'); g.addColorStop(0.55, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.28)');
  c.fillStyle = g; c.fillRect(0, 0, size, size); c.globalCompositeOperation = 'source-over';
  return cv;
}
function sprites() {
  if (SPR.ok) return SPR; SPR.ok = true;
  SPR.plush = {}; SPR.plushUrl = {}; SPR.cap = {}; SPR.capUrl = {};
  for (const p of PLUSH) { try { const s = makeSprite(PLUSH_DRAW[p.id]); SPR.plush[p.id] = s; SPR.plushUrl[p.id] = s.toDataURL(); } catch (_) { /* */ } }
  for (const p of CAPSULES) { try { const s = makeSprite(CAP_DRAW[p.id], 128, 1.3); SPR.cap[p.id] = s; SPR.capUrl[p.id] = s.toDataURL(); } catch (_) { /* */ } }
  return SPR;
}
function collHtml(list, map, urls, fresh) {
  let h = '<div class="vn-coll">';
  for (const p of list) {
    const n = map[p.id] || 0;
    h += n ? `<div class="got${fresh === p.id ? ' nw' : ''}" title="${esc(p.name)}" style="background-image:url(${urls[p.id] || ''})">${n > 1 ? `<i>×${n}</i>` : ''}</div>` : '<div title="?">？</div>';
  }
  return h + '</div>';
}

// ── crane ──
const CR = { st: 'ready', x: 0.07, z: 0.05, d: 0, open: 1, t: 0, prizes: [], target: null, slip: -1, held: null, moved: false, dT: 0, fresh: null, wonT: 0, won: null, wasNew: false, order: [], idle: 0, chance: 0 };
const crSx = (x, z) => 320 + (x - 0.5) * 500 * (1 - 0.32 * z);
const crFy = z => 430 - z * 140;
const crSc = z => 1 - 0.32 * z;
const RAIL = 92, PS = 1.5;                 // PS: prize / claw drawing scale in the machine window
const pw = p => p.def.w * 1.4;            // prize footprint in machine x units
function crRefill() {
  while (CR.prizes.length < 11) {
    const def = PLUSH[(Math.random() * PLUSH.length) | 0];
    let x = 0, z = 0, ok = false;
    for (let tries = 0; tries < 30 && !ok; tries++) {
      x = 0.26 + Math.random() * 0.68; z = 0.1 + Math.random() * 0.78; ok = true;
      for (const q of CR.prizes) if (Math.abs(q.x - x) < (pw(q) + def.w * 1.4) * 0.4 && Math.abs(q.z - z) < 0.13) { ok = false; break; }
    }
    CR.prizes.push({ def, x, z, a: 0, va: 0, gone: false, chute: false });
  }
}
function openCrane(spot) {
  sprites(); openScreen(spot);
  if (!CR.prizes.length) crRefill();
  CR.st = 'ready'; CR.x = 0.07; CR.z = 0.05; CR.d = 0; CR.open = 1; CR.held = null; CR.won = null;
  gameView({
    title: 'Tsukami-ya Claw', jp: 'つかみ屋', sub: '1 PLAY ¥100', center: true,
    hint: '<span><kbd>E</kbd>/<kbd>Space</kbd> hold to move, release to stop</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>How to play</h5><div>1 · <b>Hold</b> <kbd>E</kbd> (or the glass) — the claw slides <b>right</b>. Let go to stop.<br>2 · <b>Hold</b> again — it moves <b>back</b>. Let go and it drops.<br>Watch its shadow. Tall prizes hold best; round ones slip.</div><h5>Collection · ${Object.keys(S.plush).length}/12</h5>${collHtml(PLUSH, S.plush, SPR.plushUrl, CR.fresh)}`,
    update: updCrane, draw: drawCrane, back: () => close(),
  });
}
function crHoldAny() { const k = G.input.key; return IN.hold || k('ArrowRight') || k('KeyD') || k('ArrowUp') || k('KeyW'); }
function crHoldKey() {
  const k = G.input.key;
  return IN.hold || (CR.st === 'm1' && (k('ArrowRight') || k('KeyD'))) || (CR.st === 'm2' && (k('ArrowUp') || k('KeyW')));
}
function updCrane(dt) {
  CR.t += dt;
  const hold = crHoldKey();
  switch (CR.st) {
    case 'ready':
      if (IN.ok || IN.tap || (G.input.hit('ArrowRight'))) {
        if (pay(100, 'crane', 'Claw machine')) { CR.st = 'w1'; CR.moved = false; CR.idle = 0; msg('Hold to move right.', ''); S.plays++; }
      }
      break;
    case 'm1':
      CR.idle += dt;
      if (hold) { CR.x = Math.min(0.97, CR.x + 0.26 * dt); CR.moved = true; if (CR.x >= 0.97) { CR.st = 'w2'; } }
      else if (CR.moved || CR.idle > 12) CR.st = 'w2';
      if (CR.st === 'w2') { G.emit('ui', { type: 'move' }); CR.moved = false; CR.idle = 0; msg('Now hold to move it back.', ''); }
      break;
    case 'w1': if (!crHoldAny()) CR.st = 'm1'; break;   // the coin press must come up before step 1
    case 'w2': if (!crHoldAny()) CR.st = 'm2'; break;   // wait for the button to come up between the two steps   // wait for the button to come up between the two steps
    case 'm2':
      CR.idle += dt;
      if (hold) { CR.z = Math.min(0.98, CR.z + 0.32 * dt); CR.moved = true; if (CR.z >= 0.98) crDrop(); }
      else if (CR.moved || CR.idle > 12) crDrop();
      break;
    case 'drop':
      CR.d = Math.min(CR.dT, CR.d + 120 * dt);
      if (CR.d >= CR.dT) { CR.st = 'close'; CR.t = 0; }
      break;
    case 'close':
      CR.open = Math.max(CR.held === null && CR.target ? 0.32 : 0.05, CR.open - dt * 2);
      if (CR.t > 0.55) crGrab();
      break;
    case 'lift':
      CR.d = Math.max(0, CR.d - 95 * dt);
      if (CR.held && CR.slip >= 0 && CR.d <= CR.slip) crRelease(false);
      if (CR.d <= 0) { CR.st = 'ret'; }
      break;
    case 'ret': {
      const tx = 0.07, tz = 0.05;
      CR.x += clamp(tx - CR.x, -0.3 * dt, 0.3 * dt); CR.z += clamp(tz - CR.z, -0.36 * dt, 0.36 * dt);
      if (Math.abs(CR.x - tx) < 1e-3 && Math.abs(CR.z - tz) < 1e-3) { CR.st = 'open'; CR.t = 0; if (CR.held) crRelease(true); }
      break;
    }
    case 'open':
      CR.open = Math.min(1, CR.open + dt * 2.2);
      if (CR.t > 0.7 && !crChuteBusy()) { CR.st = CR.won ? 'won' : 'ready'; CR.t = 0; if (!CR.won) msg('So close. ¥100 for another go.', ''); }
      break;
    case 'won':
      if (CR.t > 2.4 || ((IN.ok || IN.tap) && CR.t > 0.6)) { CR.st = 'ready'; CR.won = null; CR.t = 0; }
      break;
  }
  if (CR.held) { CR.held.x = CR.x; CR.held.z = CR.z; }
  // prizes falling
  for (const p of CR.prizes) {
    if (p === CR.held || p.gone) continue;
    if (p.chute) { p.va += 900 * dt; p.a -= p.va * dt; if (p.a < -120) { p.gone = true; crAward(p); } continue; }
    if (p.a > 0 || p.va) {
      p.va += 900 * dt; p.a -= p.va * dt;
      if (p.a <= 0) { p.a = 0; if (p.va > 140) { p.va = -p.va * 0.32; G.emit('ui', { type: 'move' }); } else p.va = 0; }
    }
  }
  for (let i = CR.prizes.length - 1; i >= 0; i--) if (CR.prizes[i].gone) CR.prizes.splice(i, 1);
}
function crChuteBusy() { for (const p of CR.prizes) if (p.chute && !p.gone) return true; return false; }
function crTipFloor(z) { return crFy(z) - 8 - RAIL; }
function crDrop() {
  CR.st = 'drop'; CR.t = 0; G.emit('ui', { type: 'select' });
  // the prize under the claw: within reach on both axes, the highest one wins
  let best = null, top = 1e9;
  for (const p of CR.prizes) {
    if (p.gone || p.chute) continue;
    if (Math.abs(p.x - CR.x) < pw(p) * 0.7 + 0.03 && Math.abs(p.z - CR.z) < 0.11) {
      const t = crFy(p.z) - p.def.h * PS * crSc(p.z); if (t < top) { top = t; best = p; }
    }
  }
  CR.target = best;
  CR.dT = best ? Math.max(10, top - RAIL + 4 * PS * crSc(best.z)) : crTipFloor(CR.z) - 22 * PS * crSc(CR.z);
}
function crGrab() {
  const p = CR.target; CR.st = 'lift'; CR.slip = -1;
  if (!p) { msg('Nothing under the claw.', ''); return; }
  const aX = 1 - Math.abs(p.x - CR.x) / (pw(p) * 0.55 + 0.015), aZ = 1 - Math.abs(p.z - CR.z) / 0.075;
  const align = clamp(Math.min(aX, aZ), 0, 1);
  const chance = p.def.grip * (0.2 + 0.8 * align); CR.chance = chance;
  const r = Math.random();
  if (r < chance) { CR.held = p; CR.open = 0.3; }
  else if (align > 0.12 && r < chance + 0.38) { CR.held = p; CR.open = 0.34; CR.slip = CR.dT * (0.2 + Math.random() * 0.65); }
  else { p.x += Math.sign(p.x - CR.x || 1) * 0.02; p.va = -60; p.a = 0.01; CR.open = 0.12; msg(align < 0.3 ? 'The claw closed on air.' : 'It slid out of the claw.', ''); }
}
function crRelease(chute) {
  const p = CR.held; if (!p) return; CR.held = null;
  const tip = RAIL + CR.d + p.def.h * PS * crSc(p.z) * 0.95;
  p.a = Math.max(0, crFy(p.z) - tip); p.va = 0;
  if (chute) { p.chute = true; G.emit('ui', { type: 'select' }); }
  else { CR.open = 0.8; msg('Ahh, it slipped!', 'bad'); G.emit('ui', { type: 'deny' }); }
}
function crAward(p) {
  const id = p.def.id, wasNew = !S.plush[id];
  S.plush[id] = (S.plush[id] || 0) + 1; save();
  CR.won = p.def; CR.wasNew = wasNew; CR.fresh = id; CR.t = 0;
  win(0, id, 'Claw prize');
  msg(`You won ${p.def.name}!` + (wasNew ? ' New to your collection.' : ''), 'good', 5);
  crRefill(); refreshSide();
}
function drawCrane(c) {
  // cabinet + window
  c.fillStyle = '#0d0716'; c.fillRect(0, 0, 640, 480);
  const g = c.createLinearGradient(0, 40, 0, 440); g.addColorStop(0, '#2a1450'); g.addColorStop(0.6, '#1a0e36'); g.addColorStop(1, '#100820'); c.fillStyle = g; c.fillRect(40, 40, 560, 410);
  // back wall pattern: stars
  for (let i = 0; i < 26; i++) { const x = 60 + (i * 211) % 520, y = 60 + (i * 97) % 170; c.fillStyle = `rgba(255,200,240,${0.12 + (i % 4) * 0.06})`; c.beginPath(); c.arc(x, y, 1.5 + (i % 3), 0, TAU); c.fill(); }
  // floor (perspective)
  c.fillStyle = '#3a1e5a'; c.beginPath(); c.moveTo(crSx(0, 1) - 20, crFy(1)); c.lineTo(crSx(1, 1) + 20, crFy(1)); c.lineTo(crSx(1, 0) + 30, crFy(0) + 10); c.lineTo(crSx(0, 0) - 30, crFy(0) + 10); c.closePath(); c.fill();
  c.strokeStyle = 'rgba(255,255,255,.05)'; c.lineWidth = 1;
  for (let i = 0; i <= 8; i++) { const z = i / 8; c.beginPath(); c.moveTo(crSx(0, z) - 20, crFy(z)); c.lineTo(crSx(1, z) + 20, crFy(z)); c.stroke(); }
  // chute (front left)
  const cx0 = crSx(0, 0) - 26, cx1 = crSx(0.15, 0) + 4;
  c.fillStyle = '#05030a'; c.beginPath(); c.moveTo(cx0, crFy(0.14)); c.lineTo(crSx(0.15, 0.14), crFy(0.14)); c.lineTo(cx1, crFy(0) + 10); c.lineTo(cx0, crFy(0) + 10); c.closePath(); c.fill();
  // claw shadow on the floor (shows depth)
  if (CR.st !== 'won') { const sx = crSx(CR.x, CR.z), sy = crFy(CR.z); c.fillStyle = 'rgba(0,0,0,.35)'; c.beginPath(); c.ellipse(sx, sy, 30 * crSc(CR.z), 8 * crSc(CR.z), 0, 0, TAU); c.fill(); c.strokeStyle = 'rgba(98,240,255,.55)'; c.beginPath(); c.ellipse(sx, sy, 30 * crSc(CR.z), 8 * crSc(CR.z), 0, 0, TAU); c.stroke(); }
  // prizes back to front (the held one drawn with the claw)
  const L = CR.order; L.length = 0; for (const p of CR.prizes) if (p !== CR.held) L.push(p);
  L.sort(byZ);
  for (const p of L) drawPrize(c, p, crFy(p.z) - p.a);
  // acrylic chute walls (in front of the pile)
  c.fillStyle = 'rgba(160,220,255,.12)'; c.fillRect(cx0, crFy(0.14) - 44, cx1 - cx0, 54 + (crFy(0) - crFy(0.14)));
  c.strokeStyle = 'rgba(190,235,255,.5)'; c.strokeRect(cx0, crFy(0.14) - 44, cx1 - cx0, 54 + (crFy(0) - crFy(0.14)));
  c.fillStyle = 'rgba(255,255,255,.7)'; c.font = `600 11px ${F_JP}`; c.textAlign = 'center'; c.fillText('取り出し口', (cx0 + cx1) / 2, crFy(0) - 2);
  // rail + carriage + claw
  const s = crSc(CR.z) * PS, hx = crSx(CR.x, CR.z), railY = 62 + (1 - crSc(CR.z)) * 40;
  c.fillStyle = '#8a8fa0'; c.fillRect(60, railY - 4, 520, 5); c.fillStyle = '#c8ccd8'; c.fillRect(60, railY - 4, 520, 1.5);
  c.fillStyle = '#c8ccd8'; c.fillRect(hx - 16 * s, railY - 10, 32 * s, 14);
  const tipY = RAIL + CR.d;
  c.strokeStyle = '#d8dce8'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(hx, railY + 4); c.lineTo(hx, tipY - 12 * s); c.stroke();
  if (CR.held) drawPrize(c, CR.held, tipY + CR.held.def.h * PS * crSc(CR.held.z) * 0.95);
  c.fillStyle = '#e4e8f2'; c.beginPath(); c.roundRect(hx - 11 * s, tipY - 16 * s, 22 * s, 12 * s, 3); c.fill();
  c.fillStyle = '#ff4fa8'; c.fillRect(hx - 11 * s, tipY - 7 * s, 22 * s, 2);
  const o = CR.open;
  c.strokeStyle = '#e4e8f2'; c.lineWidth = 4 * s; c.lineCap = 'round';
  for (const sd of [-1, 1]) {
    const ax = hx + sd * 8 * s, ay = tipY - 5 * s, mx = hx + sd * (12 + 14 * o) * s, my = tipY + 14 * s, ex = hx + sd * (4 + 10 * o) * s, ey = tipY + 28 * s;
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(mx, my); c.lineTo(ex, ey); c.stroke();
  }
  c.lineCap = 'butt';
  // glass reflections + frame
  c.fillStyle = 'rgba(255,255,255,.045)'; c.beginPath(); c.moveTo(380, 40); c.lineTo(450, 40); c.lineTo(250, 450); c.lineTo(180, 450); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(480, 40); c.lineTo(500, 40); c.lineTo(300, 450); c.lineTo(280, 450); c.closePath(); c.fill();
  c.lineWidth = 6; c.strokeStyle = '#ff4fa8'; c.shadowColor = '#ff4fa8'; c.shadowBlur = 16; c.strokeRect(40, 40, 560, 410); c.shadowBlur = 0;
  c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.5)'; c.strokeRect(46, 46, 548, 398);
  // marquee
  c.fillStyle = '#ff4fa8'; c.font = `700 22px ${F_MIN}`; c.textAlign = 'center'; c.shadowColor = '#ff4fa8'; c.shadowBlur = 12; c.fillText('つかみ屋 ★ TSUKAMI-YA', 320, 28); c.shadowBlur = 0;
  // state text
  const st = CR.st; let line = '';
  if (st === 'ready') line = G.money >= 100 ? 'PRESS E — INSERT ¥100' : 'NOT ENOUGH CASH';
  else if (st === 'm1' || st === 'w1') line = CR.moved ? 'MOVING ▶' : 'HOLD ▶  move right';
  else if (st === 'w2') line = 'RELEASE…';
  else if (st === 'm2') line = CR.moved ? 'MOVING ▲' : 'HOLD ▲  move back';
  if (line) { c.font = `600 15px ${F_LAT}`; c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(200, 452, 240, 24); c.fillStyle = (st === 'ready' && (CR.t % 1) < 0.5) ? '#ffc46b' : '#fff'; c.fillText(line, 320, 469); }
  if (st === 'won' && CR.won) {
    const k = clamp(CR.t / 0.35, 0, 1);
    c.fillStyle = `rgba(6,2,14,${0.72 * k})`; c.fillRect(40, 40, 560, 410);
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU + CR.t; c.strokeStyle = `rgba(255,214,120,${0.3 * k})`; c.lineWidth = 6; c.beginPath(); c.moveTo(320 + Math.cos(a) * 90, 220 + Math.sin(a) * 90); c.lineTo(320 + Math.cos(a) * 200, 220 + Math.sin(a) * 200); c.stroke(); }
    const spr = SPR.plush[CR.won.id], sz = 170 * (0.6 + 0.4 * ease(k));
    if (spr) c.drawImage(spr, 320 - sz / 2, 230 - sz * 0.8, sz, sz);
    c.fillStyle = '#ffd678'; c.font = `700 40px ${F_LAT}`; c.fillText('GET!', 320, 110);
    c.fillStyle = '#fff'; c.font = `600 24px ${F_JP}`; c.fillText(CR.won.jp, 320, 330); c.font = `500 15px ${F_LAT}`; c.fillText(CR.won.name.toUpperCase(), 320, 354);
    if (CR.wasNew) { c.save(); c.translate(440, 150); c.rotate(-0.25 + Math.sin(CR.t * 6) * 0.05); c.fillStyle = '#ff4fa8'; c.beginPath(); for (let i = 0; i < 20; i++) { const r = i % 2 ? 26 : 40, a = i / 20 * TAU; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.fill(); c.fillStyle = '#fff'; c.font = `800 18px ${F_LAT}`; c.fillText('NEW!', 0, 7); c.restore(); }
  }
  c.textAlign = 'left';
}
function byZ(a, b) { return b.z - a.z; }
function drawPrize(c, p, bottom) {
  const spr = SPR.plush[p.def.id]; if (!spr) return;
  const s = crSc(p.z) * PS, h = p.def.h * s, sz = h * 128 / (p.def.h * 1.45 + 8);
  const x = crSx(p.x, p.z);
  if (p.a <= 0.5 && !p.chute) { c.fillStyle = 'rgba(0,0,0,.3)'; c.beginPath(); c.ellipse(x, crFy(p.z), pw(p) * 200 * crSc(p.z), 5 * s, 0, 0, TAU); c.fill(); }
  c.drawImage(spr, x - sz / 2, bottom - sz + 6 * sz / 128, sz, sz);
}

// ── cabinet: MIDNIGHT PARCEL 深夜便 (original pixel game) ──
const PF = {
  0: '75557', 1: '26227', 2: '71747', 3: '71317', 4: '55711', 5: '74717', 6: '74757', 7: '71222', 8: '75757', 9: '75717',
  A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', H: '55755', I: '72227', J: '11152', K: '55655', L: '44447', M: '57755',
  N: '65555', O: '25552', P: '65644', Q: '25563', R: '65655', S: '34216', T: '72222', U: '55557', V: '55552', W: '55775', X: '55255', Y: '55222', Z: '71247',
  ':': '02020', '!': '22202', '-': '00700', '.': '00002', '/': '11244', '+': '02720', 'x': '00525', ' ': '00000', '¥': '55272',
};
function pfText(c, str, x, y, s, col, center) {
  if (center) x -= (str.length * 4 - 1) * s / 2;
  c.fillStyle = col;
  for (let i = 0; i < str.length; i++) {
    const g = PF[str[i]] || PF[' '];
    for (let r = 0; r < 5; r++) { const d = g.charCodeAt(r) - 48; if (!d) continue; for (let b = 0; b < 3; b++) if (d & (4 >> b)) c.fillRect(x + (i * 4 + b) * s, y + r * s, s, s); }
  }
}
const CB = { st: 'attract', t: 0, x: 80, speed: 40, dist: 0, time: 60, elapsed: 0, score: 0, parcels: 0, combo: 1, inv: 0, skid: 0, scroll: 0, spawnT: 0, itemT: 0, newHi: false, flash: 0, pop: 0, popTxt: '' };
const CB_CARS = []; const CB_ITEMS = []; const CB_DECO = [];
const CB_LANES = [38, 66, 94, 122];
const CB_COLS = ['#e8463a', '#f2f2ee', '#3a8ae8', '#f2c230', '#7fd6c0', '#9a6ad8', '#2a2e38'];
let pxCv = null, pxC = null, scanCv = null;
function cbInit() {
  if (pxCv) return;
  pxCv = mkCanvas(160, 120); pxC = pxCv.getContext('2d');
  scanCv = mkCanvas(640, 480); const s = scanCv.getContext('2d');
  for (let y = 0; y < 480; y += 4) { s.fillStyle = 'rgba(0,0,0,.22)'; s.fillRect(0, y + 3, 640, 1); }
  const vg = s.createRadialGradient(320, 240, 160, 320, 240, 420); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)'); s.fillStyle = vg; s.fillRect(0, 0, 640, 480);
  for (let i = 0; i < 10; i++) CB_CARS.push({ on: false, x: 0, y: 0, v: 0, col: '' });
  for (let i = 0; i < 8; i++) CB_ITEMS.push({ on: false, x: 0, y: 0, k: 0 });
  const colsN = ['#ff4fa8', '#62f0ff', '#ffc46b', '#8dffb8', '#ff6a5a', '#b48aff'];
  for (let side = 0; side < 2; side++) { let y = 0; for (let i = 0; i < 7; i++) { const h = 14 + ((i * 7 + side * 5) % 4) * 6; CB_DECO.push({ side, y, h, col: colsN[(i + side * 2) % colsN.length], w: 6 + (i % 3) * 3 }); y += h + 4; } }
}
function openCabinet(spot) {
  cbInit(); openScreen(spot);
  CB.st = 'attract'; CB.t = 0;
  gameView({
    title: 'Midnight Parcel', jp: '深夜便', sub: '1 PLAY ¥100 · HI ' + S.hi.cabinet, center: true, px: true,
    hint: '<span><kbd>←</kbd><kbd>→</kbd> steer</span><span><kbd>E</kbd> start</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>Midnight Parcel</h5><div>Ride the night scooter. Weave through traffic, grab <b style="color:#ffc46b">parcels</b> for points (combo up to ×5), <b style="color:#ff6a5a">lanterns</b> add time. Puddles make you slide. A crash costs five seconds.</div><h5>Controls</h5><div><kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd> · touch: hold the left or right half of the screen</div><h5>High score</h5><div class="big">${String(S.hi.cabinet).padStart(6, '0')}</div>`,
    update: updCabinet, draw: drawCabinet, back: () => close(),
  });
}
function cbStart() {
  CB.st = 'play'; CB.t = 0; CB.x = 80; CB.speed = 60; CB.dist = 0; CB.time = 60; CB.elapsed = 0; CB.score = 0; CB.parcels = 0; CB.combo = 1; CB.inv = 1.2; CB.skid = 0;
  CB.spawnT = 0.6; CB.itemT = 1.2; CB.newHi = false; CB.pop = 0;
  for (const o of CB_CARS) o.on = false; for (const o of CB_ITEMS) o.on = false;
  G.emit('ui', { type: 'select' });
}
function cbFreeLane(y) {
  for (let tries = 0; tries < 6; tries++) {
    const L = CB_LANES[(Math.random() * 4) | 0]; let ok = true;
    for (const o of CB_CARS) if (o.on && Math.abs(o.x - L) < 4 && o.y < y + 34) { ok = false; break; }
    if (ok) for (const o of CB_ITEMS) if (o.on && Math.abs(o.x - L) < 4 && o.y < y + 14) { ok = false; break; }
    if (ok) return L;
  }
  return -1;
}
function updCabinet(dt) {
  CB.t += dt;
  const run = CB.st === 'play';
  const sc = run ? CB.speed : 40;
  CB.scroll = (CB.scroll + sc * dt) % 16;
  for (const d of CB_DECO) { d.y += sc * dt; if (d.y > 120) d.y -= 140; }
  if (CB.st === 'attract' || CB.st === 'over') {
    if ((IN.ok || IN.tap) && CB.t > (CB.st === 'over' ? 0.8 : 0.1)) { if (pay(100, 'cabinet', 'Midnight Parcel')) cbStart(); }
    return;
  }
  // play
  CB.elapsed += dt; CB.time -= dt; CB.inv = Math.max(0, CB.inv - dt); CB.flash = Math.max(0, CB.flash - dt); CB.pop = Math.max(0, CB.pop - dt);
  CB.speed = Math.min(175, CB.speed + dt * (CB.speed < 70 ? 30 : 1.9));
  const L = G.input.key('ArrowLeft') || G.input.key('KeyA') || IN.l, R = G.input.key('ArrowRight') || G.input.key('KeyD') || IN.r;
  let steer = (R ? 1 : 0) - (L ? 1 : 0);
  if (CB.skid > 0) { CB.skid -= dt; steer += Math.sin(CB.t * 18) * 0.9; }
  CB.x = clamp(CB.x + steer * 78 * dt, 28, 132);
  CB.dist += CB.speed * dt;
  // spawn traffic + items
  CB.spawnT -= dt;
  if (CB.spawnT <= 0) {
    CB.spawnT = Math.max(0.42, 1.05 - CB.elapsed * 0.011) * (0.7 + Math.random() * 0.6);
    const lane = cbFreeLane(-24); const o = CB_CARS.find(q => !q.on);
    if (lane > 0 && o) { o.on = true; o.x = lane; o.y = -24; o.v = 18 + Math.random() * 30; o.col = pick(CB_COLS); }
  }
  CB.itemT -= dt;
  if (CB.itemT <= 0) {
    CB.itemT = 0.7 + Math.random() * 0.9;
    const lane = cbFreeLane(-10); const o = CB_ITEMS.find(q => !q.on);
    if (lane > 0 && o) { const r = Math.random(); o.on = true; o.x = lane; o.y = -10; o.k = r < 0.62 ? 0 : r < 0.74 && CB.elapsed < 82 ? 1 : 2; }
  }
  const py = 98;
  for (const o of CB_CARS) {
    if (!o.on) continue;
    o.y += (CB.speed - o.v) * dt; if (o.y > 140) { o.on = false; continue; }
    if (CB.inv <= 0 && Math.abs(o.x - CB.x) < 8 && Math.abs(o.y - py) < 15) {
      CB.time -= 5; CB.inv = 1.6; CB.flash = 0.4; CB.combo = 1; CB.speed *= 0.55; o.v = CB.speed + 30; CB.popTxt = '-5 S'; CB.pop = 1;
      G.emit('ui', { type: 'deny' });
    }
  }
  for (const o of CB_ITEMS) {
    if (!o.on) continue;
    o.y += CB.speed * dt; if (o.y > 130) { o.on = false; continue; }
    if (Math.abs(o.x - CB.x) < 7 && Math.abs(o.y - py) < 9) {
      o.on = false;
      if (o.k === 0) { const pts = 50 * CB.combo; CB.score += pts; CB.parcels++; CB.combo = Math.min(5, CB.combo + 1); CB.popTxt = '+' + pts; CB.pop = 0.8; G.emit('ui', { type: 'select' }); }
      else if (o.k === 1) { CB.time += 4; CB.popTxt = '+4 S'; CB.pop = 0.8; G.emit('ui', { type: 'buy' }); }
      else { CB.skid = 0.8; G.emit('ui', { type: 'move' }); }
    }
  }
  if (CB.time <= 0 || CB.elapsed >= 90) {
    CB.time = 0; CB.st = 'over'; CB.t = 0;
    CB.final = CB.score + Math.floor(CB.dist / 10);
    if (CB.final > S.hi.cabinet) { S.hi.cabinet = CB.final; CB.newHi = true; save(); win(0, 'cabinet-hi'); msg('New high score!', 'good', 5); refreshSide(); ui.hs.textContent = '1 PLAY ¥100 · HI ' + S.hi.cabinet; }
    else { G.emit('ui', { type: 'close' }); msg(`Score ${CB.final}. High score ${S.hi.cabinet}.`, ''); }
  }
}
function cbCar(c, x, y, col) {
  x = Math.round(x); y = Math.round(y);
  c.fillStyle = '#000'; c.fillRect(x - 7, y - 9, 2, 5); c.fillRect(x + 5, y - 9, 2, 5); c.fillRect(x - 7, y + 4, 2, 5); c.fillRect(x + 5, y + 4, 2, 5);
  c.fillStyle = col; c.fillRect(x - 5, y - 10, 10, 20);
  c.fillStyle = 'rgba(0,0,0,.25)'; c.fillRect(x - 4, y - 3, 8, 8);
  c.fillStyle = '#1a2a4a'; c.fillRect(x - 4, y - 7, 8, 3); c.fillRect(x - 4, y + 5, 8, 2);
  c.fillStyle = '#ff2a2a'; c.fillRect(x - 5, y + 8, 2, 2); c.fillRect(x + 3, y + 8, 2, 2);
}
function drawCabinet(c) {
  const p = pxC;
  p.fillStyle = '#07060e'; p.fillRect(0, 0, 160, 120);
  // pavements + buildings with neon
  p.fillStyle = '#1a1826'; p.fillRect(0, 0, 22, 120); p.fillRect(138, 0, 22, 120);
  for (const d of CB_DECO) {
    const x = d.side ? 160 - d.w - 2 : 2, y = Math.round(d.y);
    p.fillStyle = '#26223a'; p.fillRect(d.side ? 140 : 0, y, 20, d.h);
    p.fillStyle = d.col; p.fillRect(x, y + 2, d.w, 2); p.fillRect(d.side ? 157 : 1, y + 4, 2, d.h - 6);
    p.fillStyle = 'rgba(255,220,150,.5)'; p.fillRect(d.side ? 146 : 6, y + 7, 2, 2); p.fillRect(d.side ? 150 : 10, y + 7, 2, 2);
  }
  // road
  p.fillStyle = '#14161f'; p.fillRect(22, 0, 116, 120);
  p.fillStyle = '#d8d8d8'; p.fillRect(23, 0, 1, 120); p.fillRect(136, 0, 1, 120);
  // lamp pools on the kerbs, a crosswalk every 260 px of road, a few manholes (all scroll with the road)
  const off = CB.st === 'play' ? CB.dist : CB.t * 40;
  for (let k = 0; k < 4; k++) { const y = ((k * 40 + off) % 160) - 20; p.fillStyle = 'rgba(255,200,120,.07)'; p.fillRect(24, y, 14, 18); p.fillRect(122, y + 20, 14, 18); p.fillStyle = 'rgba(255,200,120,.05)'; p.fillRect(26, y + 3, 10, 12); }
  const cw = ((off % 260) - 30); if (cw > -20 && cw < 130) { p.fillStyle = 'rgba(220,220,230,.55)'; for (let x = 26; x < 134; x += 6) p.fillRect(x, Math.round(cw), 3, 9); }
  for (let k = 0; k < 2; k++) { const y = Math.round(((off * 1 + k * 97) % 180) - 30), x = k ? 104 : 50; p.fillStyle = '#23262f'; p.fillRect(x - 2, y - 1, 5, 3); p.fillRect(x - 1, y - 2, 3, 5); }
  p.fillStyle = '#5a5e6a';
  for (let k = 1; k < 4; k++) { const x = 22 + k * 29; for (let y = -16 + Math.round(CB.scroll); y < 120; y += 16) p.fillRect(x, y, 1, 8); }
  // items
  for (const o of CB_ITEMS) {
    if (!o.on) continue; const x = Math.round(o.x), y = Math.round(o.y);
    if (o.k === 0) { p.fillStyle = '#e8b04a'; p.fillRect(x - 3, y - 3, 7, 6); p.fillStyle = '#8a5a20'; p.fillRect(x, y - 3, 1, 6); p.fillRect(x - 3, y, 7, 1); }
    else if (o.k === 1) { p.fillStyle = '#ff3a2a'; p.fillRect(x - 2, y - 3, 5, 7); p.fillStyle = '#ffd060'; p.fillRect(x - 1, y - 4, 3, 1); p.fillRect(x - 1, y + 4, 3, 1); p.fillStyle = 'rgba(255,90,60,.35)'; p.fillRect(x - 4, y - 5, 9, 11); }
    else { p.fillStyle = '#2a4a8a'; p.fillRect(x - 5, y - 2, 11, 4); p.fillRect(x - 3, y - 3, 7, 6); p.fillStyle = '#6aa0ff'; p.fillRect(x - 2, y - 1, 3, 1); }
  }
  for (const o of CB_CARS) if (o.on) cbCar(p, o.x, o.y, o.col);
  // the hero's scooter
  if (CB.st === 'play' && !(CB.inv > 0 && Math.floor(CB.t * 12) % 2)) {
    const x = Math.round(CB.x), y = 98;
    for (let i = 1; i < 14; i++) { const w = 1 + Math.floor(i * 0.5); p.fillStyle = `rgba(255,236,170,${(0.2 * (1 - i / 14)).toFixed(3)})`; p.fillRect(x - w, y - 7 - i, w * 2 + 1, 1); }
    p.fillStyle = '#111'; p.fillRect(x - 1, y - 7, 3, 3); p.fillRect(x - 1, y + 5, 3, 3);
    p.fillStyle = '#ff4fa8'; p.fillRect(x - 2, y - 5, 5, 10);
    p.fillStyle = '#e8b04a'; p.fillRect(x - 3, y + 2, 7, 4);
    p.fillStyle = '#f4f4f4'; p.fillRect(x - 1, y - 2, 3, 3);
    p.fillStyle = '#fff6c0'; p.fillRect(x, y - 7, 1, 1);
  }
  // HUD
  if (CB.st === 'play') {
    p.fillStyle = 'rgba(0,0,0,.6)'; p.fillRect(0, 0, 160, 8);
    pfText(p, String(CB.score + Math.floor(CB.dist / 10)).padStart(6, '0'), 2, 1, 1, '#fff');
    pfText(p, 'T' + String(Math.max(0, Math.ceil(CB.time))).padStart(2, '0'), 132, 1, 1, CB.time < 10 && Math.floor(CB.t * 4) % 2 ? '#ff4a3a' : '#ffc46b');
    if (CB.combo > 1) pfText(p, 'x' + CB.combo, 72, 1, 1, '#62f0ff');
    if (CB.pop > 0) pfText(p, CB.popTxt, Math.round(CB.x), 82 - Math.round((1 - CB.pop) * 10), 1, CB.popTxt[0] === '-' ? '#ff4a3a' : '#8dffb8', true);
    if (CB.flash > 0) { p.fillStyle = `rgba(255,60,40,${CB.flash})`; p.fillRect(0, 0, 160, 120); }
  }
  c.imageSmoothingEnabled = false;
  c.drawImage(pxCv, 0, 0, 640, 480);
  if (CB.st !== 'play') {
    c.fillStyle = 'rgba(4,3,10,.62)'; c.fillRect(0, 0, 640, 480);
    if (CB.st === 'attract') {
      c.textAlign = 'center'; c.fillStyle = '#ff4fa8'; c.font = `800 92px ${F_MIN}`; c.shadowColor = '#ff4fa8'; c.shadowBlur = 18; c.fillText('深夜便', 320, 170); c.shadowBlur = 0; c.textAlign = 'left';
      pfText(c, 'MIDNIGHT PARCEL', 320, 200, 5, '#62f0ff', true);
      pfText(c, 'HI ' + String(S.hi.cabinet).padStart(6, '0'), 320, 268, 4, '#ffc46b', true);
      if (Math.floor(CB.t * 2) % 2 === 0) pfText(c, G.money >= 100 ? 'INSERT ¥100 - PRESS E' : 'NO CASH', 320, 330, 4, '#fff', true);
      pfText(c, 'STEER: LEFT/RIGHT', 320, 400, 3, '#8a8fa0', true);
    } else {
      pfText(c, 'TIME UP', 320, 110, 8, '#ff4a3a', true);
      pfText(c, 'SCORE ' + String(CB.final).padStart(6, '0'), 320, 200, 5, '#fff', true);
      pfText(c, 'PARCELS ' + CB.parcels, 320, 250, 4, '#ffc46b', true);
      if (CB.newHi && Math.floor(CB.t * 3) % 2 === 0) pfText(c, 'NEW HI-SCORE!', 320, 300, 5, '#8dffb8', true);
      pfText(c, 'E: AGAIN ¥100  ESC: LEAVE', 320, 380, 3, '#d8d8e8', true);
    }
  }
  c.drawImage(scanCv, 0, 0);
  c.imageSmoothingEnabled = true;
}

// ── outfits (rack + wardrobe) ──
const _cp = new Vector3(), _ct = new Vector3(), _c0 = new Vector3(), _t0 = new Vector3(), _tmp = new Vector3();
let camK = 0;
function outfitCam(rawDt) {
  camK = Math.min(1, camK + (rawDt || 0.016) / 0.7); const k = ease(camK), c = G.camera;
  c.position.lerpVectors(_c0, _cp, k); _tmp.lerpVectors(_t0, _ct, k); c.lookAt(_tmp);
}
function startOutfitCam(spot) {
  const p = G.player, c = G.camera; if (!p || !c) return;
  const r = roomOf(spot) || (layout.roomAt ? layout.roomAt(p.pos.x, p.pos.z, p.pos.y) : null);
  // the hero turns to face into the shop; the camera stands in front of him, 3/4 to his left
  let fy = spot.yaw || 0;
  if (r) fy = Math.atan2(r.cx - p.pos.x, r.cz - p.pos.z);
  p.yaw = fy; if (p.group) p.group.rotation.y = fy;
  const inside = (x, z) => !r || (x > r.x0 + 0.35 && x < r.x1 - 0.35 && z > r.z0 + 0.35 && z < r.z1 - 0.35);
  let best = null;
  for (const off of [0.6, -0.6, 0.3, -0.3, 0]) {
    for (let d = 2.7; d >= 1.4; d -= 0.15) {
      const x = p.pos.x + Math.sin(fy + off) * d, z = p.pos.z + Math.cos(fy + off) * d;
      if (inside(x, z)) { best = [x, z]; break; }
    }
    if (best) break;
  }
  if (!best) best = [p.pos.x + Math.sin(fy + 0.6) * 1.6, p.pos.z + Math.cos(fy + 0.6) * 1.6];
  c.updateMatrixWorld();
  _c0.setFromMatrixPosition(c.matrixWorld); c.getWorldDirection(_tmp); _t0.copy(_c0).addScaledVector(_tmp, 4);
  _cp.set(best[0], p.pos.y + 1.4, best[1]);
  _ct.set(p.pos.x, p.pos.y + 1.0, p.pos.z);
  // panel sits on the right: shift the hero left in frame
  _tmp.set(_ct.x - _cp.x, 0, _ct.z - _cp.z).normalize();
  const sh = Math.hypot(_cp.x - _ct.x, _cp.z - _ct.z) * 0.36; _ct.x -= _tmp.z * sh; _ct.z += _tmp.x * sh;
  camK = 0; G.cameraOverride = outfitCam;
}
function wearing() { return (player.getOutfit && player.getOutfit()) || null; }
function outfitObj(o) { return { id: o.id, jacket: o.jacket, trim: o.trim, pants: o.pants, shoes: o.shoes, cap: !!o.cap }; }
function outfitById(id) { return OUTFITS.find(o => o.id === id) || OUTFITS[0]; }
function openOutfits(spot, shop) {
  const r = roomOf(spot);
  openScreen(spot);
  const before = wearing(); const beforeId = (before && before.id) || S.wear;
  scr.onClose = () => { // put back what he wore if he only browsed
    const w = outfitById(S.wear);
    if (player.setOutfit) player.setOutfit(S.wear === beforeId && before ? before : outfitObj(w), false);
  };
  startOutfitCam(spot);
  const build = () => {
    const L = shop ? OUTFITS : OUTFITS.filter(o => S.outfits.includes(o.id));
    const items = L.map(o => {
      const own = S.outfits.includes(o.id), worn = S.wear === o.id;
      return {
        id: o.id, label: o.name, jp: o.jp, sw: o.jacket, price: shop && !own ? o.price : null, right: worn ? '' : own ? '' : '',
        tag: worn ? 'WEARING' : own && shop ? 'OWNED' : '', tagW: worn, o,
        act: () => chooseOutfit(o, shop),
        card: () => `<div class="vn-swatch" style="background:linear-gradient(135deg,${hex(o.jacket)} 0 58%,${hex(o.trim)} 58% 66%,${hex(o.pants)} 66% 92%,${hex(o.shoes)} 92%);color:${hex(o.jacket)}"></div><div class="b"><h4>${esc(o.name)}<i>${esc(o.jp)}</i></h4><p>${esc(o.desc)}</p><div class="ef">${own ? (worn ? 'Wearing now' : 'Owned · press E to wear') : `${yen(o.price)} · press E to buy and wear`}${o.cap ? ' · with cap' : ''}</div></div>`,
      };
    });
    items.push(LEAVE());
    return items;
  };
  const items = build();
  const sel = Math.max(0, items.findIndex(i => i.id === S.wear));
  menu({
    title: shop ? ((r && r.name) || 'Boutique') : 'Wardrobe', jp: shop ? ((r && r.jp) || 'ブティック') : 'クローゼット',
    sub: shop ? `${S.outfits.length}/${OUTFITS.length} OWNED` : 'WHAT YOU OWN', items, sel, rebuild: build,
    focus: it => { if (it && it.o && player.setOutfit) player.setOutfit(outfitObj(it.o), false); },
    hint: '<span><kbd>↑↓</kbd>try on</span><span><kbd>E</kbd>' + (shop ? 'buy / wear' : 'wear') + '</span><span><kbd>Esc</kbd>done</span>',
  });
  if (!player.setOutfit) msg('(Preview unavailable right now.)', '');
}
function chooseOutfit(o, shop) {
  const own = S.outfits.includes(o.id);
  if (!own) { if (!shop) return; if (!pay(o.price, 'outfit:' + o.id, o.name)) return; S.outfits.push(o.id); }
  S.wear = o.id; save();
  if (player.setOutfit) player.setOutfit(outfitObj(o), true);
  G.emit('venue', { type: 'outfit', spot: scr.spot, item: o.id, cost: own ? 0 : o.price });
  if (own) G.emit('ui', { type: 'select' });
  msg(own ? `Wearing the ${o.name}.` : `Bought the ${o.name}. Looks good on you.`, 'good');
  if (shop) ui.hs.textContent = `${S.outfits.length}/${OUTFITS.length} OWNED`;
  refresh();
}

// ── bed ──
const SL = { t: 0, h: 7, phase: 0 };
function openBed(spot) {
  openScreen(spot);
  const hot = G.heat > 0.05, job = busyJob();
  if (hot || job) {
    menu({ title: 'Bed', jp: 'ベッド', sub: 'おやすみ？', items: [LEAVE()],
      card: () => `<div class="g">眠</div><div class="b"><h4>Not now</h4><p>${hot ? 'Sirens outside. You will never sleep with the police looking for you. Lose them first.' : 'You have a job running. Finish it, then sleep.'}</p></div>` });
    deny();
    return;
  }
  const hr = G.clock.hour;
  menu({
    title: 'Bed', jp: 'ベッド', sub: `NOW ${fmtHour(hr)} · SLEEP UNTIL…`,
    items: [...WAKE.map(w => ({ label: w.label, jp: w.jp, desc: `Sleep ${fmtDur(((w.h - hr) % 24 + 24) % 24)} and wake at ${fmtHour(w.h)}. Full health.`, glyph: '眠', act: () => startSleep(w.h) })), LEAVE()],
  });
}
const fmtHour = h => { h = ((h % 24) + 24) % 24; const H = Math.floor(h), M = Math.floor((h - H) * 60); return String(H).padStart(2, '0') + ':' + String(M).padStart(2, '0'); };
const fmtDur = d => { if (d < 0.05) d = 24; const H = Math.floor(d), M = Math.round((d - H) * 60); return H ? `${H} h${M ? ' ' + M + ' min' : ''}` : `${M} min`; };
function startSleep(h) {
  SL.t = 0; SL.h = h; SL.phase = 0;
  ui.panel.classList.remove('on');
  scr.view = { game: true, update: updSleep, draw: null, back: () => {} };
}
function updSleep(dt) {
  SL.t += dt; const f = ui.fade;
  if (SL.phase === 0) { f.style.opacity = String(clamp(SL.t / 0.9, 0, 1)); if (SL.t >= 0.9) { SL.phase = 1; SL.t = 0; doSleep(); } }
  else if (SL.phase === 1) { if (SL.t >= 2.0) { SL.phase = 2; SL.t = 0; } }
  else { f.style.opacity = String(clamp(1 - SL.t / 0.9, 0, 1)); ui.fadeT.style.opacity = String(clamp(1 - SL.t / 0.5, 0, 1)); if (SL.t >= 0.9) { ui.fadeT.style.opacity = ''; close(); } }
}
function doSleep() {
  if (env.setTime) env.setTime(SL.h); else G.clock.hour = SL.h;
  const p = G.player; if (p && !p.dead) p.health = 100;
  ui.fadeT.innerHTML = `You slept until ${fmtHour(SL.h)}.<small>よく眠れた · Full health</small>`;
  G.emit('venue', { type: 'sleep', spot: scr && scr.spot, item: fmtHour(SL.h), cost: 0 });
}

// ── bar ──
function openBar(spot, cafe) {
  const r = roomOf(spot);
  openScreen(spot);
  let rumour = '';
  const ask = cafe
    ? { id: 'ask', label: 'Ask about the cats', jp: '猫のこと', sep: true, glyph: '猫', act: () => { rumour = pick(CAT_TALK); G.emit('ui', { type: 'select' }); renderCard(); },
      card: () => `<div class="g">猫</div><div class="b"><h4>The café owner<i>店長</i></h4><p class="q">${rumour ? '“' + esc(rumour) + '”' : 'She is brushing a grey cat that is pretending not to enjoy it. Press E to ask.'}</p></div>` }
    : { id: 'ask', label: 'Ask the bartender', jp: 'マスターに聞く', sep: true, glyph: '話', act: () => { rumour = RUMOURS[S.rumour % RUMOURS.length]; S.rumour++; save(); G.emit('ui', { type: 'select' }); renderCard(); },
      card: () => `<div class="g">話</div><div class="b"><h4>The bartender<i>マスター</i></h4><p class="q">${rumour ? '“' + esc(rumour) + '”' : 'He polishes a glass and waits. Press E and he will tell you something.'}</p></div>` };
  const build = () => [...(cafe ? CAFE : BAR).map(k => ({ ...k, act: () => buyDrink(k) })), ask, LEAVE()];
  if (cafe) menu({ title: (r && r.name) || 'Cat Café', jp: (r && r.jp) || '猫カフェ', sub: 'DRINKS · SHOES OFF, VOICES DOWN', items: build(), rebuild: build });
  else menu({ title: (r && r.name) || 'Bar', jp: (r && r.jp) || 'バー', sub: 'ZERO-PROOF HOUSE · ノンアルコール', items: build(), rebuild: build });
}
function buyDrink(k) {
  if (!pay(k.price, k.id, k.label)) return;
  if (k.heal) heal(k.heal);
  if (k.relax) BUFF.relaxed = Math.max(BUFF.relaxed, G.time) + k.relax;
  msg(`${k.label}. ${k.eff}.`, 'good');
  G.emit('venue', { type: 'eat', spot: scr.spot, item: k.id, cost: k.price });
}

// ── darts ──
const DA = { st: 'ready', t: 0, ax: 0, ay: 0, darts: [], house: [], you: 0, hs: 0, n: 0, fly: 0, result: '', hn: 0 };
const DA_STAKE = 500, DA_PAY = 1200;
const DB = { x: 250, y: 245, R: 175 };
const SECT = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
let boardCv = null;
function dartScore(dx, dy) {
  const r = Math.hypot(dx, dy) / DB.R;
  if (r <= 6.35 / 170) return 50; if (r <= 15.9 / 170) return 25; if (r > 1) return 0;
  const a = (Math.atan2(dx, -dy) + TAU + Math.PI / 20) % TAU, n = SECT[Math.floor(a / (Math.PI / 10)) % 20];
  if (r >= 99 / 170 && r <= 107 / 170) return n * 3; if (r >= 162 / 170) return n * 2; return n;
}
function drawBoard() {
  if (boardCv) return; boardCv = mkCanvas(440, 440); const c = boardCv.getContext('2d'), cx = 220, cy = 220, R = DB.R;
  c.fillStyle = '#111'; c.beginPath(); c.arc(cx, cy, R * 1.24, 0, TAU); c.fill();
  const ring = (r0, r1, colA, colB) => { for (let i = 0; i < 20; i++) { const a0 = -Math.PI / 2 - Math.PI / 20 + i * Math.PI / 10, a1 = a0 + Math.PI / 10; c.fillStyle = i % 2 ? colB : colA; c.beginPath(); c.arc(cx, cy, r1 * R, a0, a1); c.arc(cx, cy, r0 * R, a1, a0, true); c.closePath(); c.fill(); } };
  ring(15.9 / 170, 99 / 170, '#1a1a1a', '#efe4c8'); ring(99 / 170, 107 / 170, '#c8282a', '#1f8a4a'); ring(107 / 170, 162 / 170, '#1a1a1a', '#efe4c8'); ring(162 / 170, 1, '#c8282a', '#1f8a4a');
  c.fillStyle = '#1f8a4a'; c.beginPath(); c.arc(cx, cy, 15.9 / 170 * R, 0, TAU); c.fill(); c.fillStyle = '#c8282a'; c.beginPath(); c.arc(cx, cy, 6.35 / 170 * R, 0, TAU); c.fill();
  c.strokeStyle = 'rgba(200,200,210,.55)'; c.lineWidth = 1; for (const r of [15.9, 99, 107, 162, 170]) { c.beginPath(); c.arc(cx, cy, r / 170 * R, 0, TAU); c.stroke(); }
  c.fillStyle = '#f0f0f0'; c.font = `600 15px ${F_LAT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let i = 0; i < 20; i++) { const a = -Math.PI / 2 + i * Math.PI / 10; c.fillText(String(SECT[i]), cx + Math.cos(a) * R * 1.12, cy + Math.sin(a) * R * 1.12); }
}
function openDarts(spot) {
  drawBoard(); openScreen(spot);
  DA.st = 'ready'; DA.t = 0; DA.darts.length = 0; DA.house.length = 0; DA.result = '';
  gameView({
    title: 'Darts', jp: 'ダーツ', sub: `STAKE ${yen(DA_STAKE)} · WIN ${yen(DA_PAY)}`, center: true,
    hint: '<span><kbd>E</kbd>/<kbd>Space</kbd>/tap stop the marker</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>Beat the house</h5><div>Three darts against the bartender. Stop the sweeping line once to aim across, once to aim up and down. Your hand sways a little.</div><h5>Stake</h5><div>${yen(DA_STAKE)} a round · win ${yen(DA_PAY)} · a draw returns the stake.</div><h5>Best round</h5><div class="big">${S.hi.darts}</div>`,
    update: updDarts, draw: drawDarts, back: () => close(),
  });
}
function updDarts(dt) {
  DA.t += dt;
  const go = IN.ok || IN.tap;
  switch (DA.st) {
    case 'ready': case 'done':
      if (go && DA.t > 0.4) { if (pay(DA_STAKE, 'darts', 'Darts stake')) { DA.st = 'aimx'; DA.t = 0; DA.darts.length = 0; DA.house.length = 0; DA.you = 0; DA.hs = 0; DA.result = ''; } }
      break;
    case 'aimx': DA.ax = Math.sin(DA.t * 2.3) * DB.R * 1.08 + Math.sin(DA.t * 7.1) * 3; if (go) { DA.st = 'aimy'; DA.t = 0; G.emit('ui', { type: 'move' }); } break;
    case 'aimy': DA.ay = Math.sin(DA.t * 2.7 + 1.2) * DB.R * 1.08 + Math.sin(DA.t * 6.3) * 3; if (go) { DA.st = 'fly'; DA.t = 0;
      const lx = DA.ax + gauss() * DB.R * 0.045, ly = DA.ay + gauss() * DB.R * 0.045, sc = dartScore(lx, ly);
      DA.darts.push({ x: lx, y: ly, s: sc }); DA.you += sc; G.emit('ui', { type: 'select' }); }
      break;
    case 'fly':
      if (DA.t > 0.5) {
        if (DA.darts.length < 3) { DA.st = 'aimx'; DA.t = 0; }
        else { DA.st = 'house'; DA.t = 0; DA.hn = 0; }
      }
      break;
    case 'house':
      if (DA.t > 0.7 && DA.hn < 3) {
        DA.t = 0; DA.hn++;
        const aim = Math.random() < 0.35 ? [0, 0] : [0, -DB.R * 103 / 170];
        const hx = aim[0] + gauss() * DB.R * 0.15, hy = aim[1] + gauss() * DB.R * 0.15, sc = dartScore(hx, hy);
        DA.house.push({ x: hx, y: hy, s: sc }); DA.hs += sc; G.emit('ui', { type: 'move' });
      } else if (DA.hn >= 3 && DA.t > 0.9) {
        DA.st = 'done'; DA.t = 0;
        if (DA.you > S.hi.darts) { S.hi.darts = DA.you; save(); refreshSide(); }
        if (DA.you > DA.hs) { DA.result = 'YOU WIN'; win(DA_PAY, 'darts', 'Darts win'); msg(`You win ${yen(DA_PAY)}: ${DA.you} to ${DA.hs}.`, 'good', 5); }
        else if (DA.you === DA.hs) { DA.result = 'DRAW'; G.addMoney(DA_STAKE, 'Darts draw'); msg('A draw. Stake returned.', '', 4); G.emit('ui', { type: 'select' }); }
        else { DA.result = 'HOUSE WINS'; deny(`The house wins, ${DA.hs} to ${DA.you}.`); }
      }
      break;
  }
}
function drawDarts(c) {
  const g = c.createRadialGradient(250, 240, 60, 250, 240, 420); g.addColorStop(0, '#2a1a16'); g.addColorStop(1, '#0a0606'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  c.drawImage(boardCv, DB.x - 220, DB.y - 220);
  const dart = (d, col, k) => {
    const x = DB.x + d.x, y = DB.y + d.y;
    c.fillStyle = 'rgba(0,0,0,.4)'; c.beginPath(); c.arc(x + 3, y + 3, 4, 0, TAU); c.fill();
    c.strokeStyle = '#ccc'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y); c.lineTo(x + 10 * k, y + 14 * k); c.stroke();
    c.fillStyle = col; c.beginPath(); c.moveTo(x + 10 * k, y + 14 * k); c.lineTo(x + 20 * k, y + 16 * k); c.lineTo(x + 13 * k, y + 24 * k); c.closePath(); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(x, y, 2, 0, TAU); c.fill();
  };
  for (const d of DA.house) dart(d, '#62f0ff', 1);
  for (let i = 0; i < DA.darts.length; i++) { const k = DA.st === 'fly' && i === DA.darts.length - 1 ? 1 + (1 - clamp(DA.t / 0.18, 0, 1)) * 2 : 1; dart(DA.darts[i], '#ff4fa8', k); }
  // aim lines
  if (DA.st === 'aimx' || DA.st === 'aimy') {
    c.strokeStyle = 'rgba(255,214,120,.9)'; c.lineWidth = 2; c.shadowColor = '#ffc46b'; c.shadowBlur = 10;
    c.beginPath(); c.moveTo(DB.x + DA.ax, DB.y - DB.R * 1.15); c.lineTo(DB.x + DA.ax, DB.y + DB.R * 1.15); c.stroke();
    if (DA.st === 'aimy') { c.beginPath(); c.moveTo(DB.x - DB.R * 1.15, DB.y + DA.ay); c.lineTo(DB.x + DB.R * 1.15, DB.y + DA.ay); c.stroke(); c.beginPath(); c.arc(DB.x + DA.ax, DB.y + DA.ay, 9, 0, TAU); c.stroke(); }
    c.shadowBlur = 0;
  }
  // scoreboard (chalk)
  c.fillStyle = '#16201a'; c.fillRect(470, 40, 150, 400); c.strokeStyle = '#6a4a2a'; c.lineWidth = 6; c.strokeRect(470, 40, 150, 400);
  c.fillStyle = '#eef'; c.textAlign = 'center'; c.font = `600 13px ${F_LAT}`; c.fillText('Y O U', 545, 72);
  c.font = `500 20px ${F_LAT}`;
  for (let i = 0; i < 3; i++) { const d = DA.darts[i]; c.fillStyle = d ? '#fff' : 'rgba(255,255,255,.25)'; c.fillText(d ? String(d.s) : '·', 545, 104 + i * 28); }
  c.fillStyle = '#ff9ac8'; c.font = `300 34px ${F_LAT}`; c.fillText(String(DA.you), 545, 200);
  c.fillStyle = '#eef'; c.font = `600 13px ${F_LAT}`; c.fillText('H O U S E', 545, 252);
  c.font = `500 20px ${F_LAT}`;
  for (let i = 0; i < 3; i++) { const d = DA.house[i]; c.fillStyle = d ? '#fff' : 'rgba(255,255,255,.25)'; c.fillText(d ? String(d.s) : '·', 545, 284 + i * 28); }
  c.fillStyle = '#9af4ff'; c.font = `300 34px ${F_LAT}`; c.fillText(String(DA.hs), 545, 380);
  let line = '';
  if (DA.st === 'ready') line = `PRESS E — STAKE ${yen(DA_STAKE)}`; else if (DA.st === 'aimx') line = 'STOP ↔'; else if (DA.st === 'aimy') line = 'STOP ↕'; else if (DA.st === 'house') line = 'THE HOUSE THROWS…';
  else if (DA.st === 'done') line = DA.result + ' · E: AGAIN';
  if (line) { c.font = `600 15px ${F_LAT}`; c.fillStyle = 'rgba(0,0,0,.6)'; c.fillRect(110, 446, 280, 26); c.fillStyle = DA.st === 'done' && DA.result === 'YOU WIN' ? '#8dffb8' : '#fff'; c.fillText(line, 250, 464); }
  c.textAlign = 'left';
}

// ── dealer ──
function specCard(type, color, extra = '') {
  const s = vehicles.VEHICLE_SPECS[type]; if (!s) return '';
  const z = zeroTo100(type), top = Math.round((s.maxSpeed || 0) * 3.6), price = carPrice(type);
  const slow = slowType(type), aK = z ? clamp(((slow ? 7 : 12) - z) / (slow ? 6 : 10), 0.05, 1) : 0.1, tK = clamp(top / 340, 0.05, 1);
  return `<div class="vn-swatch" style="background:linear-gradient(160deg,${hex(color)} 0 62%,#0b0c12 62% 70%,${hex(color)} 70%);color:${hex(color)}"></div><div class="b"><h4>${esc(s.name)}<i>${esc(s.jp || '')}</i></h4>
  <div class="vn-stats"><span>${slow ? '0–60' : '0–100'}</span><u><b style="width:${(aK * 100).toFixed(0)}%"></b></u><em>${z ? '≈ ' + z.toFixed(1) + ' s' : '—'}</em>
  <span>TOP</span><u><b style="width:${(tK * 100).toFixed(0)}%"></b></u><em>${top} km/h</em>
  <span>DRIVE</span><span>${s.bike ? 'Motorbike · rear' : esc(s.drive || '—')}</span><em>${s.seats || 2} seat${(s.seats || 2) > 1 ? 's' : ''}</em></div>
  ${price ? `<div class="ef">${yen(price)}</div>` : ''}${extra}</div>`;
}
function openDealer(spot) {
  const r = roomOf(spot);
  openScreen(spot);
  dealerMain(r);
}
function dealerMain(r) {
  r = r || roomOf(scr.spot);
  const types = forSale();
  const mine = S.cars.length;
  const items = [
    { id: 'mine', label: `My cars (${mine})`, jp: 'マイカー', right: mine ? 'bring here' : '', act: () => dealerMine(), card: () => `<div class="g">車</div><div class="b"><h4>My cars<i>マイカー</i></h4><p>${mine ? `You own ${mine}. Pick one and we bring it round to the kerb outside for ${yen(BRING_COST)}.` : 'Nothing yet. Every car you buy here is kept on file: if you lose it, we bring it back.'}</p></div>` },
    ...types.map((t, i) => {
      const s = vehicles.VEHICLE_SPECS[t];
      return { id: t, label: s.name, jp: s.jp, price: carPrice(t), sep: i === 0, tag: S.cars.some(c => c.type === t) ? 'OWNED' : '', act: () => dealerColour(t), card: () => specCard(t, CAR_COLORS[0].c) };
    }),
    LEAVE(),
  ];
  menu({ title: (r && r.name) || 'Showroom', jp: (r && r.jp) || 'ショールーム', sub: 'NEW & NEARLY NEW', items, sel: types.length ? 1 : 0, back: null });
}
function dealerColour(type) {
  const s = vehicles.VEHICLE_SPECS[type], price = carPrice(type);
  const items = CAR_COLORS.map(cc => ({ label: cc.n, sw: cc.c, price, act: () => buyCar(type, cc.c), card: () => specCard(type, cc.c, `<p>Delivered to the kerb outside, ready to drive.</p>`) }));
  items.push({ label: 'Back', jp: '戻る', sep: true, act: () => dealerMain() });
  menu({ title: s.name, jp: 'カラーを選ぶ', sub: 'CHOOSE A COLOUR', items, back: () => dealerMain() });
}
function vehicleNear(x, z, r) { for (const v of G.vehicles) { if (v.removed) continue; if ((v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < r * r) return true; } return false; }
/** A free kerbside place outside the spot's room, facing along the road (left-hand traffic: kerb on the car's left). */
export function kerbPlace(spot) {
  const r = roomOf(spot);
  let ox, oz, nx, nz;
  if (r && r.door && isFinite(r.door.nx)) { ox = r.door.x; oz = r.door.z; nx = r.door.nx; nz = r.door.nz; }
  else { ox = spot.x; oz = spot.z; nx = -Math.sin(spot.yaw || 0); nz = -Math.cos(spot.yaw || 0); }
  const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
  const tx = -nz, tz = nx, yaw = Math.atan2(nz, -nx), fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (const out of [4.5, 5.2, 4.0, 6.2, 7.5]) {
    for (const along of [0, 5.5, -5.5, 11, -11, 16.5, -16.5, 22, -22]) {
      const x = ox + nx * out + tx * along, z = oz + nz * out + tz * along;
      if (layout.roadAt && !layout.roadAt(x, z)) continue;
      if (layout.isBlocked(x, z, 1.1, 0.3) || layout.isBlocked(x + fx * 1.9, z + fz * 1.9, 0.9, 0.3) || layout.isBlocked(x - fx * 1.9, z - fz * 1.9, 0.9, 0.3)) continue;
      if (vehicleNear(x, z, 4.6)) continue;
      return { x, z, yaw };
    }
  }
  return null;
}
function spawnOwned(rec) {
  const at = kerbPlace(scr.spot); if (!at || !vehicles.createVehicle) return null;
  const v = vehicles.createVehicle(rec.type, at.x, at.z, at.yaw, { color: rec.color, parked: true });
  v.owned = true; v.ownedId = rec.id;
  if (rec.tune) v.tune = { engine: rec.tune.engine | 0, tyres: rec.tune.tyres | 0, nitro: rec.tune.nitro | 0, armor: rec.tune.armor | 0 };
  return v;
}
function buyCar(type, color) {
  const price = carPrice(type); if (G.money < price) { deny(`Not enough cash: ${yen(price - G.money)} short.`); return; }
  const rec = { id: 'car' + (++S.carSeq), type, color, tune: { engine: 0, tyres: 0, nitro: 0, armor: 0 } };
  const v = spawnOwned(rec);
  if (!v) { S.carSeq--; deny('No free space at the kerb right now. Try again in a moment.'); return; }
  pay(price, 'car:' + type, vehicles.VEHICLE_SPECS[type].name);
  S.cars.push(rec); save();
  msg(`The ${vehicles.VEHICLE_SPECS[type].name} is waiting at the kerb outside. Enjoy it.`, 'good', 5);
  G.toast('Delivered outside', `${vehicles.VEHICLE_SPECS[type].jp || ''} · ${vehicles.VEHICLE_SPECS[type].name}`, 3000);
  dealerMain();
}
function liveOwned(id) { return G.vehicles.find(v => !v.removed && v.ownedId === id) || null; }
function dealerMine() {
  const items = S.cars.map(rec => {
    const s = vehicles.VEHICLE_SPECS[rec.type] || { name: rec.type }, cn = (CAR_COLORS.find(c => c.c === rec.color) || { n: 'Custom' }).n, t = rec.tune || {};
    const live = liveOwned(rec.id), here = live && Math.hypot(live.pos.x - scr.spot.x, live.pos.z - scr.spot.z) < 40;
    return { label: s.name, jp: cn, sw: rec.color, price: here ? null : BRING_COST, right: here ? 'outside' : '', act: () => bringCar(rec),
      card: () => specCard(rec.type, rec.color, `<p>Tune: engine ${t.engine | 0}/3 · tyres ${t.tyres | 0}/2 · nitro ${t.nitro | 0}/2 · armour ${t.armor | 0}/2</p><p>${here ? 'Parked right outside.' : live ? 'Somewhere in the ward. We can fetch it.' : 'In our garage. We can bring it out.'}</p>`) };
  });
  if (!items.length) items.push({ label: 'No cars yet', dis: true, act: () => {} });
  items.push({ label: 'Back', jp: '戻る', sep: true, act: () => dealerMain() });
  menu({ title: 'My cars', jp: 'マイカー', sub: `BRING ONE ROUND · ${yen(BRING_COST)}`, items, back: () => dealerMain() });
}
function bringCar(rec) {
  const live = liveOwned(rec.id), p = G.player;
  if (live && Math.hypot(live.pos.x - scr.spot.x, live.pos.z - scr.spot.z) < 40) { msg('It is already parked right outside.', ''); return; }
  if (live && p && p.inVehicle === live) return;
  if (G.money < BRING_COST) { deny(`Not enough cash: ${yen(BRING_COST - G.money)} short.`); return; }
  if (live) { rec.tune = { ...live.tune }; rec.color = live.color; vehicles.removeVehicle && vehicles.removeVehicle(live); }
  const v = spawnOwned(rec);
  if (!v) { deny('No free space at the kerb right now.'); return; }
  pay(BRING_COST, 'bring:' + rec.type, 'Car delivery'); save();
  msg(`Your ${(vehicles.VEHICLE_SPECS[rec.type] || {}).name || 'car'} is waiting outside.`, 'good', 4);
  dealerMine();
}

// ── tuner ──
let lastExit = null;
function tunerCar() {
  const v = lastExit, s = scr && scr.spot;
  if (!v || v.removed || !s) return null;
  return Math.hypot(v.pos.x - s.x, v.pos.z - s.z) <= 60 ? v : null;
}
function syncRec(v) { const rec = v && v.ownedId ? S.cars.find(c => c.id === v.ownedId) : null; if (rec) { rec.tune = { ...v.tune }; rec.color = v.color; save(); } }
function openTuner(spot) {
  openScreen(spot);
  scr.onClose = () => { if (paintPrev) { if (vehicles.respray && !paintPrev.v.removed) vehicles.respray(paintPrev.v, paintPrev.orig); paintPrev = null; } };
  tunerMain();
}
function tunerMain() {
  if (paintPrev) { if (vehicles.respray) vehicles.respray(paintPrev.v, paintPrev.orig); paintPrev = null; }
  const r = roomOf(scr.spot), v = tunerCar();
  if (!v) {
    menu({ title: 'Tuning desk', jp: 'チューニング', sub: 'BRING THE CAR', items: [LEAVE()],
      card: () => `<div class="g">工</div><div class="b"><h4>No car to work on</h4><p>Drive the car you want tuned here, park it outside (within 60 m) and walk in. We work on the last car you got out of.</p></div>` });
    return;
  }
  if (!v.tune) v.tune = { engine: 0, tyres: 0, nitro: 0, armor: 0 };
  const s = v.spec || vehicles.VEHICLE_SPECS[v.type] || { name: v.type };
  const build = () => {
    const items = Object.keys(TUNE).map(k => {
      const T = TUNE[k], lv = v.tune[k] | 0, maxed = lv >= T.max, cost = maxed ? null : tuneCost(T.cost[lv]);
      const pips = `<span class="vn-pips">${Array.from({ length: T.max }, (_, i) => `<s class="${i < lv ? 'f' : ''}"></s>`).join('')}</span>`;
      return { id: k, label: `${T.name}  ${lv}/${T.max}`, jp: T.jp, price: cost, right: maxed ? 'MAX' : '', dis: maxed,
        act: () => { if (maxed) { deny('Already at the top level.'); return; } if (!pay(cost, 'tune:' + k, T.name + ' tune')) return; v.tune[k] = lv + 1; syncRec(v); G.emit('venue', { type: 'tune', spot: scr.spot, item: k, cost }); msg(`${T.name} → level ${lv + 1}. ${T.per}.`, 'good'); refresh(); },
        card: () => `<div class="g">${k === 'engine' ? '機' : k === 'tyres' ? '輪' : k === 'nitro' ? '噴' : '鎧'}</div><div class="b"><h4>${esc(T.name)}<i>${esc(T.jp)}</i>${pips}</h4><p>${esc(T.per)}.</p><div class="ef">${maxed ? 'Fully tuned' : `Level ${lv} → ${lv + 1} · ${yen(cost)}`}</div></div>` };
    });
    const dmg = Math.max(0, 100 - (v.health == null ? 100 : v.health)), rcost = dmg < 1 ? 0 : Math.max(500, Math.round(dmg * 60 / 100) * 100);
    items.push({ id: 'respray', label: 'Respray', jp: '塗装', price: RESPRAY_COST, sep: true, sw: v.color, act: () => tunerPaint(v), card: () => `<div class="vn-swatch" style="background:${hex(v.color)};color:${hex(v.color)}"></div><div class="b"><h4>Respray<i>塗装</i></h4><p>New paint in an hour. Ten colours. Police do not recognise a car they last saw in another colour.</p><div class="ef">${yen(RESPRAY_COST)}</div></div>` });
    items.push({ id: 'repair', label: dmg < 1 ? 'Repair — not needed' : `Repair (${Math.round(100 - dmg)} %)`, jp: '修理', price: rcost || null, dis: dmg < 1,
      act: () => { if (dmg < 1) { msg('Not a scratch on it.', ''); return; } if (!pay(rcost, 'repair', 'Repair')) return; if (vehicles.repair) vehicles.repair(v); else v.health = 100; syncRec(v); G.emit('venue', { type: 'tune', spot: scr.spot, item: 'repair', cost: rcost }); msg('Good as new.', 'good'); refresh(); },
      card: () => `<div class="g">修</div><div class="b"><h4>Repair<i>修理</i></h4><p>Body ${Math.round(100 - dmg)} %. Panels, glass and engine back to new.</p><div class="ef">${dmg < 1 ? 'No damage' : yen(rcost)}</div></div>` });
    items.push(LEAVE());
    return items;
  };
  menu({ title: 'Tuning desk', jp: 'チューニング', sub: `${s.name}${v.plate ? ' · ' + v.plate : ''}${S.books.mag ? ' · MAGAZINE −10 %' : ''}`, items: build(), rebuild: build });
}
let paintPrev = null;   // {v, orig} while the respray list previews colours on the car
function tunerPaint(v) {
  const orig = v.color;
  const items = CAR_COLORS.map(cc => ({ label: cc.n, sw: cc.c, price: RESPRAY_COST, cc,
    act: () => { if (!pay(RESPRAY_COST, 'respray', 'Respray')) { if (vehicles.respray) vehicles.respray(v, orig); return; } if (vehicles.respray) vehicles.respray(v, cc.c); paintPrev = null; syncRec(v); G.emit('venue', { type: 'tune', spot: scr.spot, item: 'respray', cost: RESPRAY_COST }); msg(`Resprayed ${cc.n}.`, 'good'); tunerMain(); },
    card: () => `<div class="vn-swatch" style="background:${hex(cc.c)};color:${hex(cc.c)}"></div><div class="b"><h4>${esc(cc.n)}</h4><p>Preview shown on the car outside.</p><div class="ef">${yen(RESPRAY_COST)}</div></div>` }));
  items.push({ label: 'Back', jp: '戻る', sep: true, act: () => { if (vehicles.respray) vehicles.respray(v, orig); tunerMain(); } });
  menu({ title: 'Respray', jp: '塗装', sub: 'PREVIEW ON THE CAR', items,
    focus: it => { if (vehicles.respray) vehicles.respray(v, it && it.cc ? it.cc.c : orig); },
    back: () => { if (vehicles.respray) vehicles.respray(v, orig); tunerMain(); } });
  paintPrev = { v, orig };
}

// ── lift ──
const LF = { t: 0, phase: 0, spot: null };
function openLift(spot) {
  const d = spot.data || {};
  let to = d.to ? layout.roomById(d.to) : null, x = d.x, z = d.z, yaw = d.yaw, y = d.y;
  if (x == null || z == null) {
    const other = layout.SPOTS.find(s => s.kind === 'lift' && s !== spot && (!d.to || s.room === d.to));
    if (!other) return;
    x = other.x - Math.sin(other.yaw || 0) * 0.9; z = other.z - Math.cos(other.yaw || 0) * 0.9; yaw = (other.yaw || 0) + Math.PI; y = other.y;
    if (!to) to = roomOf(other);
  }
  if (y == null) y = to ? to.y : layout.CURB;
  const price = priceOf(d.price);   // tower lifts charge on the way up (ARCH3)
  if (price > 0 && G.money < price) { G.toast('Lift ticket ' + yen(price), `you have ${yen(G.money)}`, 2400); G.emit('venue', { type: 'deny', spot }); G.emit('ui', { type: 'deny' }); return; }
  openScreen(spot);
  if (price > 0) { G.addMoney(-price, 'Lift ticket'); G.emit('venue', { type: 'buy', spot, item: 'lift', cost: price }); }
  LF.t = 0; LF.phase = 0; LF.x = x; LF.z = z; LF.yaw = yaw || 0; LF.y = y; LF.to = to;
  ui.fadeT.innerHTML = '';
  scr.view = { game: true, update: updLift, draw: null, back: () => {} };
  G.emit('ui', { type: 'select' });
}
function updLift(dt) {
  LF.t += dt; const f = ui.fade;
  if (LF.phase === 0) { f.style.opacity = String(clamp(LF.t / 0.5, 0, 1)); if (LF.t >= 0.5) {
    LF.phase = 1; LF.t = 0;
    if (player.teleport) player.teleport(LF.x, LF.z, LF.yaw, LF.y);
    ui.fadeT.innerHTML = LF.to ? `${esc(LF.to.jp || '')}<small>${esc(LF.to.name || '')}</small>` : '';
    G.emit('venue', { type: 'lift', spot: scr.spot, item: LF.to ? LF.to.id : null, cost: 0 });
  } }
  else if (LF.phase === 1) { if (LF.t >= 0.9) { LF.phase = 2; LF.t = 0; G.emit('ui', { type: 'win' }); } }
  else { f.style.opacity = String(clamp(1 - LF.t / 0.6, 0, 1)); if (LF.t >= 0.6) close(); }
}

// ── scope ──
const SCO = { t: 0, yaw: 0, pitch: 0, fov: 12, x: 0, y: 0, z: 0, yaw0: 0 };
const SCOPE_TIME = 40;
function scopeCam() {
  const c = G.camera, cp = Math.cos(SCO.pitch);
  c.position.set(SCO.x, SCO.y, SCO.z);
  _tmp.set(SCO.x + Math.sin(SCO.yaw) * cp * 50, SCO.y + Math.sin(SCO.pitch) * 50, SCO.z + Math.cos(SCO.yaw) * cp * 50);
  c.lookAt(_tmp);
  if (Math.abs(c.fov - SCO.fov) > 0.01) { c.fov = SCO.fov; c.updateProjectionMatrix(); }
}
function openScope(spot) {
  if (G.money < 100) { G.toast('Coin telescope', `¥100 a look · you have ${yen(G.money)}`, 2400); G.emit('ui', { type: 'deny' }); return; }
  openScreen(spot);
  G.addMoney(-100, 'Telescope'); G.emit('venue', { type: 'buy', spot, item: 'scope', cost: 100 }); G.emit('ui', { type: 'buy' });
  const yaw = spot.yaw || 0;
  SCO.t = SCOPE_TIME; SCO.yaw0 = SCO.yaw = yaw; SCO.pitch = -0.08; SCO.fov = 12;
  SCO.x = spot.x + Math.sin(yaw) * 0.55; SCO.z = spot.z + Math.cos(yaw) * 0.55; SCO.y = (spot.y || 0) + 1.55;
  if (SCO.y > 120) {   // tower decks: the lens sits just outside the glass (from inside, a look down hits the deck's own steel) and starts aimed down at the city
    const rm = roomOf(spot); let d = 0.55;
    if (rm) { while (d < 8) { const px = spot.x + Math.sin(yaw) * d, pz = spot.z + Math.cos(yaw) * d; if (px < rm.x0 || px > rm.x1 || pz < rm.z0 || pz > rm.z1) break; d += 0.25; } d += 1.3; }
    SCO.x = spot.x + Math.sin(yaw) * d; SCO.z = spot.z + Math.cos(yaw) * d;
    SCO.pitch = -clamp(Math.atan2(SCO.y - 30, 230), 0.08, 0.95);
  }
  scr.prevFov = G.camera ? G.camera.fov : 58;
  ptr.dx = ptr.dy = 0;
  ui.scope.classList.add('on');
  G.cameraOverride = scopeCam;
  scr.view = { game: true, update: updScope, draw: null, back: () => close() };
}
let scopeShown = -1;
function updScope(dt) {
  SCO.t -= dt;
  const k = G.input.key, rate = 0.5 * SCO.fov / 12;
  const lx = (k('ArrowRight') || k('KeyD') ? 1 : 0) - (k('ArrowLeft') || k('KeyA') ? 1 : 0), ly = (k('ArrowUp') ? 1 : 0) - (k('ArrowDown') ? 1 : 0);
  SCO.yaw -= lx * rate * dt + ptr.dx * 0.0016 * SCO.fov / 12; SCO.pitch += ly * rate * dt + ptr.dy * 0.0016 * SCO.fov / 12; ptr.dx = ptr.dy = 0;
  if (k('KeyW')) SCO.fov = Math.max(9, SCO.fov - 6 * dt); if (k('KeyS')) SCO.fov = Math.min(14, SCO.fov + 6 * dt);
  if (G.input.wheel) SCO.fov = clamp(SCO.fov + G.input.wheel * 0.6, 9, 14);
  let dy = SCO.yaw - SCO.yaw0; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); SCO.yaw = SCO.yaw0 + clamp(dy, -1.5, 1.5);
  SCO.pitch = clamp(SCO.pitch, SCO.y > 120 ? -1.15 : -0.7, 0.25);
  const s = Math.max(0, Math.ceil(SCO.t));
  if (s !== scopeShown) { scopeShown = s; ui.scopeT.innerHTML = `0:${String(s).padStart(2, '0')}<small>望遠鏡</small>`; }
  ui.scopeBar.style.width = (clamp(SCO.t / SCOPE_TIME, 0, 1) * 100).toFixed(1) + '%';
  if (SCO.t <= 0) { G.emit('ui', { type: 'close' }); close(); }
}

// ── omikuji ──
const OM = { st: 'ready', t: 0, f: null, line: '', num: 0 };
function openOmikuji(spot) {
  openScreen(spot);
  OM.st = 'ready'; OM.t = 0; OM.f = null;
  gameView({
    title: 'Omikuji', jp: 'おみくじ', sub: '一回 ¥100', center: true,
    hint: '<span><kbd>E</kbd>draw a fortune (¥100)</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>Fortunes</h5><div>Shake the box, a numbered stick slides out, the shrine keeper hands you the slip with that number.</div><h5>Ranks</h5><div style="font-family:${F_JP}">大吉 · 中吉 · 小吉 · 吉 · 末吉 · 凶</div><div>A good fortune brings a small blessing. A bad one, tie it to the rack and let the wind keep it.</div>`,
    update: updOmikuji, draw: drawOmikuji, back: () => close(),
  });
}
function updOmikuji(dt) {
  OM.t += dt;
  if ((OM.st === 'ready' || OM.st === 'show') && (IN.ok || IN.tap) && OM.t > 0.4) {
    if (!pay(100, 'omikuji', 'Omikuji')) return;
    let w = Math.random() * 100, f = FORTUNES[FORTUNES.length - 1];
    for (const F of FORTUNES) { if (w < F.w) { f = F; break; } w -= F.w; }
    OM.f = f; OM.line = pick(f.lines); OM.num = 1 + ((Math.random() * 48) | 0); OM.st = 'shake'; OM.t = 0;
  }
  if (OM.st === 'shake' && OM.t > 1.5) {
    OM.st = 'show'; OM.t = 0; const f = OM.f;
    switch (f.buff) {
      case 'great': heal(100); runBoost(120, 1.15); break;
      case 'relax': BUFF.relaxed = Math.max(BUFF.relaxed, G.time) + 240; break;
      case 'heal': heal(30); break;
      case 'run': runBoost(60, 1.15); break;
      case 'small': heal(10); break;
    }
    if (f.buff) { win(0, 'omikuji:' + f.k); msg(`${f.k} ${f.en}. ${FORT_BUFF[f.buff]}.`, 'good', 5); }
    else { G.emit('ui', { type: 'deny' }); msg('凶. You tie the slip to the rack. The wind can keep it.', '', 5); }
  }
}
function drawOmikuji(c) {
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#1a0c10'); g.addColorStop(1, '#2a1208'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  // shrine beam
  c.fillStyle = '#b8261c'; c.fillRect(0, 30, 640, 22); c.fillStyle = '#8a1a12'; c.fillRect(0, 52, 640, 6);
  c.fillStyle = '#f2c230'; for (let i = 0; i < 7; i++) { c.beginPath(); c.arc(50 + i * 90, 66, 5, 0, TAU); c.fill(); }
  c.textAlign = 'center';
  if (OM.st !== 'show') {
    const sh = OM.st === 'shake' ? Math.sin(OM.t * 30) * 0.22 * (1 - OM.t / 1.6) : Math.sin(OM.t * 1.5) * 0.02;
    c.save(); c.translate(320, 300); c.rotate(sh);
    c.fillStyle = '#c8a26a'; c.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; c.lineTo(Math.cos(a) * 60, -150 + Math.sin(a) * 18); } c.closePath(); c.fill();
    c.fillStyle = '#d8b07a'; c.fillRect(-60, -150, 120, 220);
    c.fillStyle = '#b88a52'; c.fillRect(-60, -150, 18, 220); c.fillRect(42, -150, 18, 220);
    c.fillStyle = '#1a0a06'; c.font = `700 40px ${F_MIN}`; c.fillText('御', 0, -70); c.fillText('籤', 0, -20);
    if (OM.st === 'shake' && OM.t > 1.0) { const k = clamp((OM.t - 1.0) / 0.4, 0, 1); c.fillStyle = '#efe4c8'; c.fillRect(-4, -150 - 60 * k, 8, 60 * k); c.fillStyle = '#c81e2a'; c.fillRect(-4, -150 - 60 * k, 8, 8); }
    c.restore();
    c.fillStyle = '#fff'; c.font = `600 18px ${F_LAT}`;
    c.fillText(OM.st === 'shake' ? 'shake, shake…' : G.money >= 100 ? 'press E — ¥100' : 'not enough cash', 320, 440);
  } else {
    const f = OM.f, k = ease(clamp(OM.t / 0.6, 0, 1));
    // the slip unrolls
    const h = 360 * k;
    c.fillStyle = '#f7f1e2'; c.fillRect(220, 80, 200, h);
    c.strokeStyle = '#c81e2a'; c.lineWidth = 3; c.strokeRect(232, 92, 176, Math.max(0, h - 24));
    if (k > 0.6) {
      c.fillStyle = '#c81e2a'; c.font = `600 14px ${F_JP}`; c.fillText(`第${OM.num}番`, 320, 120);
      c.fillStyle = f.buff ? '#1a0a06' : '#3a3a48'; c.font = `800 ${f.k.length > 1 ? 72 : 96}px ${F_MIN}`;
      if (f.k.length > 1) { c.fillText(f.k[0], 320, 210); c.fillText(f.k[1], 320, 290); } else c.fillText(f.k, 320, 250);
      c.fillStyle = '#7a1a12'; c.font = `600 14px ${F_LAT}`; c.fillText(f.en.toUpperCase(), 320, 330);
      c.fillStyle = '#2a1a10'; c.font = `italic 400 14px ${F_LAT}`; wrapText(c, OM.line, 320, 360, 160, 18);
    }
    c.fillStyle = 'rgba(255,255,255,.75)'; c.font = `500 14px ${F_LAT}`; c.fillText('E: draw again (¥100) · Esc: leave', 320, 466);
  }
  c.textAlign = 'left';
}
function wrapText(c, s, x, y, w, lh) {
  const words = s.split(' '); let line = '', yy = y;
  for (const wd of words) { const t = line ? line + ' ' + wd : wd; if (c.measureText(t).width > w && line) { c.fillText(line, x, yy); yy += lh; line = wd; } else line = t; }
  if (line) c.fillText(line, x, yy);
}

// ── gacha ──
const GA = { st: 'ready', t: 0, item: null, isNew: false, col: '#ff4fa8', col2: '#fff' };
function openGacha(spot) {
  sprites(); openScreen(spot);
  GA.st = 'ready'; GA.t = 0; GA.item = null;
  gameView({
    title: 'Capsule Toys', jp: 'ガチャガチャ', sub: '一回 ¥200 · TOKYO NIGHT MINIS', center: true,
    hint: '<span><kbd>E</kbd>turn the handle (¥200)</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>Tokyo Night Minis · ${Object.keys(S.caps).length}/${CAPSULES.length}</h5>${collHtml(CAPSULES, S.caps, SPR.capUrl, GA.item && GA.isNew ? GA.item.id : null)}<div>Ten tiny pieces of the city. One of them is gold.</div>`,
    update: updGacha, draw: drawGacha, back: () => close(),
  });
}
function updGacha(dt) {
  GA.t += dt;
  if ((GA.st === 'ready' || GA.st === 'show') && (IN.ok || IN.tap) && GA.t > 0.4) {
    if (!pay(200, 'gacha', 'Capsule toy')) return;
    let tot = 0; for (const c of CAPSULES) tot += c.w; let w = Math.random() * tot, it = CAPSULES[0];
    for (const c of CAPSULES) { if (w < c.w) { it = c; break; } w -= c.w; }
    GA.item = it; GA.isNew = !S.caps[it.id]; GA.st = 'turn'; GA.t = 0;
    GA.col = pick(['#ff4fa8', '#62f0ff', '#ffc46b', '#8dffb8', '#b48aff', '#ff6a5a']);
    G.emit('ui', { type: 'move' });
  }
  if (GA.st === 'turn' && GA.t > 2.2) {
    GA.st = 'show'; GA.t = 0; S.caps[GA.item.id] = (S.caps[GA.item.id] || 0) + 1; save();
    win(0, 'gacha:' + GA.item.id); msg(`${GA.item.name}${GA.isNew ? ' — new!' : ''}`, 'good', 4); refreshSide();
  }
}
function drawGacha(c) {
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#0e1630'); g.addColorStop(1, '#070a14'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  c.textAlign = 'center';
  // machine
  const mx = 320;
  c.fillStyle = '#e8e8ee'; c.beginPath(); c.roundRect(mx - 120, 40, 240, 30, 8); c.fill();
  c.fillStyle = 'rgba(180,220,255,.15)'; c.fillRect(mx - 110, 70, 220, 170); c.strokeStyle = 'rgba(200,235,255,.6)'; c.lineWidth = 2; c.strokeRect(mx - 110, 70, 220, 170);
  const cols = ['#ff4fa8', '#62f0ff', '#ffc46b', '#8dffb8', '#b48aff', '#ff6a5a'];
  for (let i = 0; i < 22; i++) { const x = mx - 92 + (i * 53) % 184, y = 228 - Math.floor(i / 6) * 30 - (i % 2) * 8, r = 14; c.fillStyle = cols[i % 6]; c.beginPath(); c.arc(x, y, r, Math.PI, 0); c.fill(); c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.arc(x, y, r, 0, Math.PI); c.fill(); }
  c.fillStyle = '#d8263a'; c.beginPath(); c.roundRect(mx - 120, 240, 240, 190, 10); c.fill();
  c.fillStyle = '#fff'; c.font = `800 26px ${F_JP}`; c.fillText('ガチャ', mx, 278);
  c.font = `600 11px ${F_LAT}`; c.fillText('TOKYO NIGHT MINIS · ¥200', mx, 296);
  // handle
  const ang = GA.st === 'turn' ? Math.min(1, GA.t / 1.0) * TAU : 0;
  c.save(); c.translate(mx - 40, 350); c.fillStyle = '#c8ccd8'; c.beginPath(); c.arc(0, 0, 30, 0, TAU); c.fill(); c.rotate(ang); c.fillStyle = '#8a8fa0'; c.fillRect(-28, -6, 56, 12); c.restore();
  c.fillStyle = '#1a0a10'; c.beginPath(); c.roundRect(mx + 20, 330, 70, 60, 8); c.fill();
  // capsule drop
  if (GA.st === 'turn' && GA.t > 1.0) {
    const k = clamp((GA.t - 1.0) / 0.5, 0, 1), bounce = GA.t > 1.5 ? Math.abs(Math.sin((GA.t - 1.5) * 9)) * 12 * Math.max(0, 1 - (GA.t - 1.5) * 1.6) : 0;
    const y = 330 + 45 * k - bounce;
    c.fillStyle = GA.col; c.beginPath(); c.arc(mx + 55, y, 16, Math.PI, 0); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.arc(mx + 55, y, 16, 0, Math.PI); c.fill();
  }
  if (GA.st === 'show' && GA.item) {
    const k = ease(clamp(GA.t / 0.5, 0, 1));
    c.fillStyle = `rgba(4,6,14,${0.78 * k})`; c.fillRect(0, 0, 640, 480);
    const cy = 210;
    c.fillStyle = GA.col; c.beginPath(); c.arc(mx - 90 * k, cy - 40 * k, 50, Math.PI, 0); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(mx + 90 * k, cy - 40 * k + 10, 50, 0, Math.PI); c.fill();
    const spr = SPR.cap[GA.item.id], sz = 180 * k;
    if (spr) c.drawImage(spr, mx - sz / 2, cy + 40 - sz * 0.85, sz, sz);
    c.fillStyle = '#fff'; c.font = `700 24px ${F_JP}`; c.fillText(GA.item.jp, mx, 330); c.font = `500 15px ${F_LAT}`; c.fillText(GA.item.name.toUpperCase(), mx, 354);
    if (GA.isNew) { c.fillStyle = '#ff4fa8'; c.font = `800 22px ${F_LAT}`; c.fillText('★ NEW! ★', mx, 120); }
    c.fillStyle = 'rgba(255,255,255,.7)'; c.font = `500 14px ${F_LAT}`; c.fillText('E: another (¥200) · Esc: leave', mx, 450);
  } else if (GA.st === 'ready') { c.fillStyle = '#fff'; c.font = `600 16px ${F_LAT}`; c.fillText(G.money >= 200 ? 'press E — ¥200' : 'not enough cash', mx, 460); }
  c.textAlign = 'left';
}

// ───────────────────────── round 3 spot kinds (ARCH3) ─────────────────────────
const priceOf = v => (typeof v === 'number' ? v : typeof v === 'string' ? (+v.replace(/[^\d]/g, '') || 0) : 0);
const tuneCost = c => (S.books && S.books.mag ? Math.round(c * 0.9 / 100) * 100 : c);
const CAFE = [
  { id: 'catlatte', label: 'Cat Latte', jp: 'ねこラテ', price: 600, glyph: '猫', heal: 10, desc: 'A cat face drawn in the foam. It looks at you while you drink.', eff: '+10 health' },
  { id: 'hojicha', label: 'Roasted Hōjicha', jp: 'ほうじ茶', price: 450, glyph: '焙', relax: 180, desc: 'Brown, toasty, served in a cup with a paw print on the bottom.', eff: 'Relaxed 3 min: heat cools faster' },
  { id: 'float', label: 'Matcha Float', jp: '抹茶フロート', price: 700, glyph: '抹', relax: 180, heal: 8, desc: 'Green tea, vanilla ice cream, a wafer shaped like a tail.', eff: 'Relaxed 3 min · +8 health' },
  { id: 'milktea', label: 'Royal Milk Tea', jp: 'ロイヤルミルクティー', price: 500, glyph: '茶', heal: 8, desc: 'Sweet, hot, in a mug too big for one hand.', eff: '+8 health' },
];
const CAT_TALK = [
  'The grey one is Nezumi. Yes, the cat is called Mouse. He thinks it is funny too.',
  'Kinako only sits on people wearing black. Nobody knows why.',
  'Mochi was found in a box outside the konbini. Now she owns the best cushion in the room.',
  'If the orange one headbutts you, that means you are forgiven. For what, he will not say.',
  'They sleep eighteen hours a day. The other six they spend judging the customers.',
  'Please no flash photos. Sumi will stare at you until you apologise.',
];
const PHARM = [
  { id: 'medkit', label: 'First-aid Kit', jp: '救急キット', price: 1500, glyph: '救', desc: 'Bandages, cold spray, a sugar tablet. You carry up to three; one opens by itself when your health falls under 25 %.', eff: '+60 health · used automatically' },
  { id: 'energy', label: 'Genki Max', jp: '元気マックス', price: 300, glyph: '元', boost: 120, desc: 'A small brown bottle of vitamins and nerve. Drink it at the counter.', eff: 'Run 25 % faster · 2 min' },
  { id: 'patch', label: 'Cooling Patch', jp: '冷却シート', price: 250, glyph: '冷', heal: 15, desc: 'Peel, stick on your forehead, feel ten degrees calmer.', eff: '+15 health' },
];
const SUSHI = [
  { id: 'tamago', label: 'Tamago', jp: '玉子', price: 200, col: '#f2d22e', heal: 12, fed: 90, desc: 'Sweet folded omelette on rice. Yellow plate.' },
  { id: 'salmon', label: 'Salmon', jp: 'サーモン', price: 300, col: '#e8463a', heal: 20, fed: 120, desc: 'Torched salmon with a little mayo. Red plate.' },
  { id: 'maguro', label: 'Tuna', jp: 'まぐろ', price: 400, col: '#3a8ae8', heal: 30, fed: 150, desc: 'Lean red tuna, a dab of wasabi underneath. Blue plate.' },
  { id: 'ikura', label: 'Salmon Roe', jp: 'いくら', price: 500, col: '#d8a838', heal: 40, fed: 180, desc: 'Orange pearls in a ring of nori. Gold plate.' },
  { id: 'otoro', label: 'Fatty Tuna', jp: '大トロ', price: 600, col: '#2a2a30', heal: 55, fed: 240, desc: 'Melts before you can say anything about it. Black plate.' },
];
const BOOKS = [
  { id: 'guide', label: 'Night Walker City Guide', jp: '夜歩きガイド', price: 2000, glyph: '案', desc: 'A pocket guide by a writer who clearly never sleeps. The back pages mark every lucky cat in the ward.', eff: 'Lucky cats you have not found show on the map' },
  { id: 'drift', label: 'Sideways — a Drift Manual', jp: 'ドリフト教本', price: 1500, glyph: '漂', desc: 'Dog-eared, oil on the cover. Chapter one is just the word “commit”.', eff: 'Drift-zone tips · press E to read' },
  { id: 'mag', label: 'Monthly Tune-Up', jp: '月刊チューンナップ', price: 800, glyph: '誌', desc: 'This month: a coupon stapled inside the cover. The showroom tuning desk honours it.', eff: '−10 % on every tuning step' },
];
const GADGETS = [
  { id: 'scanner', label: 'Police Scanner', jp: '警察無線スキャナー', price: 18000, glyph: '波', desc: 'Pocket receiver on the patrol channel. You know where the cars are before they know where you are.', eff: 'Police units on the minimap' },
  { id: 'radar', label: 'Radar Detector', jp: 'レーダー探知機', price: 12000, glyph: '探', desc: 'Clips to the sun visor and beeps politely before every speed camera.', eff: 'Speed cameras on the map' },
  { id: 'nitro', label: 'Nitro Canister', jp: 'ニトロ缶', price: 6000, glyph: '噴', desc: 'A spare bottle. When the tank runs dry under boost it refills it once. You can carry two.', eff: 'Refills nitro once · carry 2' },
];
/** Tokyo Tower souvenirs (collection('souvenir')); the flat's shelf may show them. */
export const SOUVENIRS = [
  { id: 'postcard', name: 'Glass Floor Postcard', jp: 'ガラス床ポストカード', price: 300, glyph: '絵', desc: 'The street 150 m straight down, in one card. Your stomach drops again.' },
  { id: 'keyring', name: 'Tower Keyring', jp: 'タワーキーホルダー', price: 600, glyph: '鍵', desc: 'A tiny orange-and-white tower on a ring. It clinks against everything.' },
  { id: 'pennant', name: 'Pennant', jp: 'ペナント', price: 900, glyph: '旗', desc: 'Felt triangle, gold letters. Every flat in the country had one once.' },
  { id: 'snowglobe', name: 'Night Snow Globe', jp: 'スノードーム', price: 1800, glyph: '雪', desc: 'Shake it and the lit tower stands in a quiet blizzard.' },
  { id: 'lamp', name: 'Tower Night Light', jp: 'ナイトライト', price: 2400, glyph: '灯', desc: 'A frosted tower that glows warm orange. Good for a dark shelf.' },
  { id: 'model', name: 'Lattice Model', jp: '鉄塔模型', price: 3000, glyph: '塔', desc: 'Die-cast, every cross-brace there. Comes with a tiny name plate.' },
];

/** Generic shop list: {title, jp, sub, items() → [...]} (+ Leave). Room name/jp win over the defaults. */
function openShop(spot, cfg) {
  const r = roomOf(spot);
  openScreen(spot);
  const build = () => [...cfg.items(), LEAVE()];
  menu({ title: (r && r.name) || cfg.title, jp: (r && r.jp) || cfg.jp, sub: cfg.sub, items: build(), rebuild: build });
}

// ── pharmacy ──
function openPharmacy(spot) {
  openShop(spot, { title: 'Drugstore', jp: 'ドラッグストア', sub: 'OPEN TILL LATE · お大事に', items: () => PHARM.map(k => {
    const full = k.id === 'medkit' && S.medkits >= 3;
    return { ...k, tag: k.id === 'medkit' ? `${S.medkits}/3` : '', dis: full, act: () => buyPharm(k) };
  }) });
}
function buyPharm(k) {
  if (k.id === 'medkit') {
    if (S.medkits >= 3) { deny('You already carry three.'); return; }
    if (!pay(k.price, 'medkit', k.label)) return;
    S.medkits++; save(); syncPlayer(); msg(`First-aid kit packed. You carry ${S.medkits}.`, 'good'); refresh(); return;
  }
  if (!pay(k.price, k.id, k.label)) return;
  if (k.heal) heal(k.heal);
  if (k.boost) runBoost(k.boost, 1.25);
  msg(`${k.label}. ${k.eff}.`, 'good');
  G.emit('venue', { type: 'eat', spot: scr.spot, item: k.id, cost: k.price });
}

// ── sushi ──
function openSushi(spot) {
  openShop(spot, { title: 'Conveyor Sushi', jp: '回転寿司', sub: 'TAKE A PLATE OFF THE BELT', items: () => SUSHI.map(k => ({ ...k,
    act: () => eatSushi(k),
    card: () => `<div class="g" style="border-color:${k.col};box-shadow:0 0 16px -4px ${k.col},inset 0 0 18px -6px ${k.col};background:radial-gradient(circle,${k.col}44,transparent 72%)">寿</div><div class="b"><h4>${esc(k.label)}<i>${esc(k.jp)}</i></h4><p>${esc(k.desc)}</p><div class="ef">+${k.heal} health · Well fed</div></div>` })) });
}
function eatSushi(k) {
  if (!pay(k.price, k.id, k.label)) return;
  heal(k.heal);
  const was = BUFF.fed > G.time;
  BUFF.fed = Math.min(G.time + 480, Math.max(BUFF.fed, G.time) + k.fed);
  msg(`${k.label}. Health ${Math.round((G.player && G.player.health) || 0)}. Well fed ${Math.round((BUFF.fed - G.time) / 60)} min.`, 'good');
  if (!was) G.toast('Well fed', '満腹 · slow healing', 2200);
  G.emit('venue', { type: 'eat', spot: scr.spot, item: k.id, cost: k.price });
}

// ── books ──
function openBooks(spot) {
  openShop(spot, { title: 'Bookshop', jp: '本屋', sub: 'BOOKS · MANGA · MAGAZINES', items: () => BOOKS.map(k => {
    const own = !!S.books[k.id];
    return { ...k, price: own ? null : k.price, right: own ? 'read' : '', tag: own ? 'OWNED' : '', act: () => buyBook(k), card: own ? () => bookPage(k) : null };
  }) });
}
function bookPage(k) {
  let body = esc(k.desc);
  if (k.id === 'guide') body = `The back pages list ${catN || 'the'} lucky cat${catN === 1 ? '' : 's'} you have not found yet. They are on your map now (猫).`;
  else if (k.id === 'drift') {
    const Z = activities.DRIFT_ZONES || [];
    body = 'Arrive fast. Tap the handbrake (Space) to kick the tail out, steer into the slide and stay on the throttle. The points keep coming while you stay sideways.'
      + (Z.length ? '<br>' + Z.map(z => `${esc(z.name)} ${esc(z.jp || '')}${z.medals ? ` — gold ${Number(z.medals[2]).toLocaleString('en-US')}` : ''}`).join('<br>') : '');
  } else if (k.id === 'mag') body = 'The coupon is in your wallet: every tuning step at the showroom desk costs 10 % less.';
  return `<div class="g sq">${esc(k.glyph)}</div><div class="b"><h4>${esc(k.label)}<i>${esc(k.jp)}</i></h4><p>${body}</p></div>`;
}
function buyBook(k) {
  if (S.books[k.id]) { G.emit('ui', { type: 'select' }); renderCard(); return; }
  if (!pay(k.price, 'book:' + k.id, k.label)) return;
  S.books[k.id] = 1; save(); catsDirty = true; catT = 0;
  msg(k.id === 'guide' ? 'Bought. The lucky cats are marked on your map.' : `Bought: ${k.label}.`, 'good', 4);
  refresh();
}

// ── gadgets ──
function openGadgets(spot) {
  openShop(spot, { title: 'Electronics', jp: '電気屋', sub: 'TAX FREE · DUTY-FREE COUNTER', items: () => GADGETS.map(k => {
    const own = k.id === 'nitro' ? S.nitroCans >= 2 : !!S.gadgets[k.id];
    return { ...k, price: own ? null : k.price, tag: k.id === 'nitro' ? `${S.nitroCans}/2` : own ? 'OWNED' : '', dis: own, act: () => buyGadget(k) };
  }) });
}
function buyGadget(k) {
  if (k.id === 'nitro') {
    if (S.nitroCans >= 2) { deny('You already carry two.'); return; }
    if (!pay(k.price, 'nitro-can', k.label)) return;
    S.nitroCans++; save(); msg(`Canister in the boot. You carry ${S.nitroCans}.`, 'good'); refresh(); return;
  }
  if (S.gadgets[k.id]) { msg('You already have one.', ''); return; }
  if (!pay(k.price, 'gadget:' + k.id, k.label)) return;
  S.gadgets[k.id] = 1; save(); syncPlayer();
  msg(`${k.label}: ${k.eff}.`, 'good', 4); refresh();
}

// ── souvenirs ──
function openSouvenir(spot) {
  openShop(spot, { title: 'Tower Souvenirs', jp: 'おみやげ', sub: `${Object.keys(S.souv).length}/${SOUVENIRS.length} ON YOUR SHELF`, items: () => SOUVENIRS.map(k => {
    const own = !!S.souv[k.id];
    return { ...k, label: k.name, price: own ? null : k.price, tag: own ? 'OWNED' : '', dis: own,
      act: () => { if (own) { msg('You already have this one.', ''); return; } if (!pay(k.price, 'souvenir:' + k.id, k.name)) return; S.souv[k.id] = 1; save(); msg(`${k.name} — a keepsake from the tower.`, 'good', 4); ui.hs.textContent = `${Object.keys(S.souv).length}/${SOUVENIRS.length} ON YOUR SHELF`; refresh(); } };
  }) });
}

// ── armory (combat.WEAPONS; silent while combat.js has no catalogue) ──
const WDESC = {
  bat: 'Ash, taped grip. Knocks people back and leaves dents in car doors.',
  bokken: 'White-oak practice sword. Light and quick: three strikes in a row.',
  katana: 'A real blade in a lacquered scabbard. It does not knock out. Think before you swing it.',
  shuriken: 'Steel stars in a cloth wrap. Thrown, they find the nearest target ahead of you.',
};
const WL = [];
let wReadyF = -999, wReady = false;
function weaponList() {
  WL.length = 0;
  const W = combat.WEAPONS; if (!W || typeof W !== 'object') return WL;
  const ids = Array.isArray(W) ? null : Object.keys(W), n = ids ? ids.length : W.length;
  for (let i = 0; i < n; i++) {
    const w = ids ? W[ids[i]] : W[i]; if (!w || typeof w !== 'object') continue;
    const id = w.id || (ids && ids[i]); if (!id || id === 'fists' || !(w.price > 0)) continue;
    WL.push({ id, w });
  }
  return WL;
}
function weaponsReady() {
  if (G.frame - wReadyF > 60 || G.frame < wReadyF) { wReadyF = G.frame; try { wReady = weaponList().length > 0; } catch (_) { wReady = false; } }
  return wReady;
}
const isThrow = w => w.style === 'throw' || !!w.thrown || w.ammo === true;
const packOf = w => w.pack || w.ammoPack || w.packSize || (isThrow(w) ? 10 : 0);
function wName(id, w) {
  const nm = String(w.name || w.label || id), jp = w.jp || '';
  if (jp) return [nm, jp];
  const m = /^(.*?)\s*([　-鿿＀-￯].*)$/.exec(nm);
  return m && m[1] ? [m[1], m[2]] : [nm, ''];
}
function openArmory(spot) {
  if (!weaponsReady()) return;
  openShop(spot, { title: 'Martial Arts Supply', jp: '武道具', sub: 'TRAINING GEAR · NO FIREARMS, EVER', items: armoryItems });
}
function armoryItems() {
  const out = [];
  for (const { id, w } of weaponList()) {
    const [nm, jp] = wName(id, w), thrown = isThrow(w), pack = packOf(w);
    const own = !!(combat.owns && combat.owns(id)), am = thrown && combat.ammo ? combat.ammo(id) | 0 : 0;
    const gw = combat.getWeapon ? combat.getWeapon() : null, held = gw === id || (!!gw && gw.id === id) || (!!G.combat && G.combat.weapon === id);
    const dmg = +(w.damage != null ? w.damage : w.dmg) || 0, reach = +w.reach || 0;
    out.push({ id, label: thrown ? `${nm} ×${pack}` : nm, jp, price: own && !thrown ? null : w.price, right: own && !thrown ? (held ? 'in hand' : 'equip') : '',
      tag: thrown ? (am ? `${am} CARRIED` : '') : own ? 'OWNED' : '', act: () => buyWeapon(id, w, nm),
      card: () => `<canvas class="vn-tt" width="192" height="192" data-w="${esc(id)}"></canvas><div class="b"><h4>${esc(nm)}<i>${esc(jp)}</i></h4><p>${esc(w.desc || WDESC[id] || '')}</p>
        <div class="vn-stats"><span>DAMAGE</span><u><b style="width:${clamp(dmg / 70 * 100, 4, 100).toFixed(0)}%"></b></u><em>${dmg || '—'}</em>
        <span>${thrown ? 'RANGE' : 'REACH'}</span><u><b style="width:${clamp(reach / (thrown ? 30 : 2.2) * 100, 4, 100).toFixed(0)}%"></b></u><em>${reach ? reach + ' m' : '—'}</em></div>
        <div class="ef">${own && !thrown ? (held ? 'In your hand' : 'Owned · press E to hold it') : thrown ? `${yen(w.price)} for ${pack}${am ? ` · you carry ${am}` : ''}` : yen(w.price)}</div></div>` });
  }
  return out;
}
function buyWeapon(id, w, nm) {
  const thrown = isThrow(w), pack = packOf(w), own = !!(combat.owns && combat.owns(id));
  if (own && !thrown) { if (combat.select) combat.select(id); G.emit('ui', { type: 'select' }); msg(`${nm} in hand. Q switches weapons.`, 'good'); refresh(); return; }
  if (own && thrown && combat.ammo && (combat.ammo(id) | 0) + pack > (w.max || w.maxAmmo || 99)) { deny('Your pouch is full.'); return; }
  if (!pay(w.price, 'weapon:' + id, nm)) return;
  try { if (combat.give) combat.give(id, thrown ? pack : 0); if (!own && combat.select) combat.select(id); } catch (e) { console.warn('[venues] give', e); }
  msg(own ? `+${pack}. You carry ${combat.ammo ? combat.ammo(id) : pack}.` : `${nm} is yours and in your hand. Q switches weapons; J or click attacks.`, 'good', 5);
  refresh();
}
// turntable: a slow fake-3D spin of the weapon silhouette on the card (2D canvas, drawn only while the card shows)
let ttCv = null, ttA = 0;
function drawTT(dt) {
  if (!ttCv || !ttCv.isConnected) { ttCv = null; return; }
  ttA += dt * 1.3;
  const c = ttCv.getContext('2d'), id = ttCv.dataset.w || '';
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, 192, 192);
  c.fillStyle = 'rgba(98,240,255,.16)'; c.beginPath(); c.ellipse(96, 176, 62, 9, 0, 0, TAU); c.fill();
  c.translate(96, 96);
  if (id === 'shuriken') { c.rotate(ttA * 2); c.scale(1, 0.55 + 0.45 * Math.abs(Math.cos(ttA * 0.5))); drawWeapon(c, id, 1); return; }
  const k = Math.cos(ttA); c.rotate(-0.5); c.scale(Math.max(0.06, Math.abs(k)), 1);
  drawWeapon(c, id, k >= 0 ? 1 : 0.7);
}
function drawWeapon(c, id, lit) {
  const L = (a, b) => `rgba(${a},${lit})`;
  if (id === 'bat') {
    c.fillStyle = L('200,150,90'); c.beginPath(); c.moveTo(-4, 78); c.lineTo(4, 78); c.quadraticCurveTo(6, 10, 13, -60); c.quadraticCurveTo(14, -84, 0, -84); c.quadraticCurveTo(-14, -84, -13, -60); c.quadraticCurveTo(-6, 10, -4, 78); c.fill();
    c.fillStyle = 'rgba(255,240,210,.35)'; c.fillRect(-9, -76, 4, 90);
    c.fillStyle = L('30,30,34'); c.fillRect(-5, 44, 10, 34); c.fillStyle = L('60,60,66'); for (let y = 46; y < 78; y += 6) c.fillRect(-5, y, 10, 2);
    c.fillStyle = L('200,150,90'); c.beginPath(); c.ellipse(0, 82, 8, 4, 0, 0, TAU); c.fill();
  } else if (id === 'bokken' || id === 'katana') {
    const steel = id === 'katana';
    c.fillStyle = steel ? L('214,222,232') : L('224,196,148');
    c.beginPath(); c.moveTo(-4, 34); c.quadraticCurveTo(-8, -30, 2, -88); c.lineTo(5, -84); c.quadraticCurveTo(0, -30, 4, 34); c.closePath(); c.fill();
    if (steel) { c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(1, 30); c.quadraticCurveTo(-3, -30, 3, -84); c.stroke(); }
    c.fillStyle = steel ? L('200,160,60') : L('60,40,30'); c.beginPath(); c.ellipse(0, 36, 12, 4, 0, 0, TAU); c.fill();
    c.fillStyle = steel ? L('24,24,30') : L('200,170,120'); c.fillRect(-4, 38, 8, 44);
    if (steel) { c.fillStyle = L('120,30,40'); for (let y = 42; y < 80; y += 7) { c.beginPath(); c.moveTo(-4, y); c.lineTo(4, y + 3); c.lineTo(-4, y + 6); c.fill(); } }
  } else if (id === 'shuriken') {
    c.fillStyle = L('170,178,190'); c.beginPath();
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, r = i % 2 ? 14 : 58; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    c.closePath(); c.fill(); c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1.5; c.stroke();
    c.fillStyle = '#0b0c12'; c.beginPath(); c.arc(0, 0, 7, 0, TAU); c.fill();
  } else {
    c.fillStyle = L('200,200,210'); c.beginPath(); c.arc(0, 0, 40, 0, TAU); c.fill();
    c.fillStyle = '#0b0c12'; c.font = `700 40px ${F_MIN}`; c.textAlign = 'center'; c.fillText('武', 0, 14); c.textAlign = 'left';
  }
}

// ── bath (sento) ──
const BA = { t: 0, done: false };
function openBath(spot) {
  const r = roomOf(spot);
  openScreen(spot);
  menu({ title: (r && r.name) || 'Public Bath', jp: (r && r.jp) || '銭湯', sub: 'ゆ · HOT WATER TILL 2 AM', items: [
    { id: 'soak', label: 'Soak in the hot bath', jp: '入浴', price: 500, glyph: '湯', desc: 'Wash first at the low stools, then into the big tub under the mountain mural. Thirty minutes go by.', eff: 'Full health · Refreshed 6 min · clock +30 min', act: startBath },
    LEAVE()] });
}
function startBath() {
  if (!pay(500, 'bath', 'Bath')) return;
  BA.t = 0; BA.done = false;
  gameView({ title: 'Public Bath', jp: 'ゆ', sub: 'ごくらく', hint: '<span>relax</span>', side: () => '<h5>Soaking</h5><div>Hot water up to the chin. Somewhere a bucket clacks on tile. Thirty minutes pass.</div><h5>Effect</h5><div>Full health · Refreshed 6 min (slow healing) · clock +30 min</div>', update: updBath, draw: drawBath, back: () => {} });
}
function updBath(dt) {
  BA.t += dt;
  if (BA.t > 3.6 && !BA.done) {
    BA.done = true;
    const p = G.player; if (p && !p.dead) p.health = 100;
    BUFF.fresh = G.time + 360;
    const h = ((G.clock.hour + 0.5) % 24 + 24) % 24; if (env.setTime) env.setTime(h); else G.clock.hour = h;
    G.emit('venue', { type: 'eat', spot: scr.spot, item: 'bath', cost: 500 }); G.emit('ui', { type: 'win' });
    G.toast('Refreshed', 'さっぱり · full health, slow healing for 6 min', 3000);
    close();
  }
}
function drawBath(c) {
  const t = BA.t;
  c.fillStyle = '#cfe2ea'; c.fillRect(0, 0, 640, 480);
  // mural: an original mountain-and-sea painting on the tiles
  const g = c.createLinearGradient(0, 0, 0, 250); g.addColorStop(0, '#5aa8e0'); g.addColorStop(1, '#bfe4f4'); c.fillStyle = g; c.fillRect(0, 0, 640, 250);
  poly(c, '#3a5a9a', 120, 250, 330, 70, 540, 250); poly(c, '#f4f8fc', 290, 105, 330, 70, 372, 108, 352, 116, 330, 102, 310, 118);
  poly(c, '#4a7a5a', 0, 250, 90, 190, 200, 250); poly(c, '#4a7a5a', 440, 250, 560, 180, 640, 220, 640, 250);
  c.fillStyle = 'rgba(255,255,255,.7)'; for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(80 + i * 160, 40 + (i % 2) * 20, 46, 12, 0, 0, TAU); c.fill(); }
  c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 1; for (let x = 0; x <= 640; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 480); c.stroke(); } for (let y = 0; y <= 480; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(640, y); c.stroke(); }
  // tub edge and water
  c.fillStyle = '#e8eef2'; c.fillRect(0, 290, 640, 26);
  const wg = c.createLinearGradient(0, 316, 0, 480); wg.addColorStop(0, '#7cc6d8'); wg.addColorStop(1, '#2a7a96'); c.fillStyle = wg; c.fillRect(0, 316, 640, 164);
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 2;
  for (let i = 0; i < 6; i++) { c.beginPath(); for (let x = 0; x <= 640; x += 20) { const y = 330 + i * 24 + Math.sin(x * 0.03 + t * 1.6 + i) * 3; if (x) c.lineTo(x, y); else c.moveTo(x, y); } c.stroke(); }
  // a bucket on the edge
  c.fillStyle = '#e8c070'; c.beginPath(); c.moveTo(470, 260); c.lineTo(530, 260); c.lineTo(522, 296); c.lineTo(478, 296); c.closePath(); c.fill(); c.fillStyle = '#c89a48'; c.fillRect(472, 270, 56, 3); c.fillRect(475, 286, 50, 3);
  // steam
  for (let i = 0; i < 7; i++) {
    const ph = t * 1.1 + i * 0.9; c.strokeStyle = `rgba(255,255,255,${0.22 + 0.1 * Math.sin(ph)})`; c.lineWidth = 14; c.beginPath();
    for (let k = 0; k < 7; k++) { const yy = 330 - k * 34, xx = 40 + i * 92 + Math.sin(ph + k * 0.6) * 16; if (k) c.lineTo(xx, yy); else c.moveTo(xx, yy); }
    c.stroke();
  }
  c.textAlign = 'center'; c.fillStyle = '#18324a'; c.font = `700 30px ${F_MIN}`;
  c.fillText(t < 1.2 ? 'ふう…' : t < 2.6 ? 'ああ、極楽…' : 'さっぱりした', 320, 420);
  c.font = `500 13px ${F_LAT}`; c.fillStyle = 'rgba(10,30,50,.75)'; c.fillText(t < 1.2 ? 'phew' : t < 2.6 ? 'pure bliss' : 'feeling brand new', 320, 444);
  c.textAlign = 'left';
}

// ── capsule hotel ──
function openCapsule(spot) {
  const r = roomOf(spot);
  openScreen(spot);
  const hot = G.heat > 0.05, job = busyJob();
  const title = (r && r.name) || 'Capsule Hotel', jp = (r && r.jp) || 'カプセル';
  if (hot || job) {
    menu({ title, jp, sub: 'FRONT DESK', items: [LEAVE()],
      card: () => `<div class="g">眠</div><div class="b"><h4>Not now</h4><p>${hot ? 'The clerk looks at the sirens outside, then at you. Lose the police first.' : 'You have a job running. Finish it, then sleep.'}</p></div>` });
    deny(); return;
  }
  menu({ title, jp, sub: `NOW ${fmtHour(G.clock.hour)} · ONE NIGHT`, items: [
    { id: 'sleep', label: 'Sleep until 07:00', jp: '朝まで', price: 3000, glyph: '眠', desc: `A pod, a curtain, a reading light, crisp sheets. Sleep ${fmtDur(((7 - G.clock.hour) % 24 + 24) % 24)} and wake at 07:00.`, eff: 'Full health · clock to 07:00',
      act: () => { if (!pay(3000, 'capsule', 'Capsule hotel')) return; startSleep(7); } },
    LEAVE()] });
}

// ── cat café: pet a cat ──
const CT = { t: 0, done: false, seed: 0 };
const CAT_COLS = [['#8a8e98', '#5a5e68'], ['#e8a050', '#c07830'], ['#f4f0e8', '#d8d0c0'], ['#4a4a54', '#2a2a32'], ['#d8b890', '#a88860']];
function openCat(spot) {
  openScreen(spot);
  CT.t = 0; CT.done = false; CT.seed = (Math.random() * CAT_COLS.length) | 0;
  gameView({ title: 'Cat Café', jp: '猫', sub: 'なでなで', hint: '<span>purr…</span><span><kbd>Esc</kbd>leave</span>', side: () => '<h5>Petting</h5><div>Slow strokes, head to tail. The purring starts like a small engine.</div><h5>Effect</h5><div>Calm for 5 minutes: police heat cools faster.</div>', update: updCat, draw: drawCat, back: () => close() });
}
function updCat(dt) {
  CT.t += dt;
  if (CT.t > 3.2 && !CT.done) {
    CT.done = true;
    const p = G.player; if (p) p.calmUntil = G.time + 300;
    G.emit('venue', { type: 'win', spot: scr.spot, item: 'cat', cost: 0 }); G.emit('ui', { type: 'win' });
    G.toast('Calm', '和み · heat cools faster for 5 min', 3000);
    close();
  }
}
function drawCat(c) {
  const t = CT.t, [fur, dark] = CAT_COLS[CT.seed];
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#3a2a22'); g.addColorStop(1, '#1a120e'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  c.fillStyle = '#c89a68'; c.fillRect(0, 360, 640, 120); c.fillStyle = '#e8c8a0'; c.beginPath(); c.ellipse(320, 372, 220, 40, 0, 0, TAU); c.fill();   // cushion
  const br = Math.sin(t * 3) * 3;
  // tail
  c.strokeStyle = fur; c.lineWidth = 18; c.lineCap = 'round'; c.beginPath(); c.moveTo(430, 350); c.quadraticCurveTo(500 + Math.sin(t * 2) * 20, 330, 470 + Math.sin(t * 2.6) * 26, 270); c.stroke(); c.lineCap = 'butt';
  ell(c, 330, 318 - br * 0.5, 133, 65 + br, 'rgba(255,214,170,.35)');
  ell(c, 330, 320 - br * 0.5, 130, 62 + br, fur);                              // loaf body
  for (let i = 0; i < 4; i++) { c.strokeStyle = dark; c.lineWidth = 6; c.beginPath(); c.arc(330 + (i - 1.5) * 40, 300, 40, 1.2, 1.9); c.stroke(); }
  ell(c, 220, 299, 65, 57, 'rgba(255,214,170,.35)');
  ell(c, 220, 300, 62, 54, fur);                                                // head
  poly(c, fur, 170, 270, 178, 210, 214, 254); poly(c, fur, 270, 270, 262, 210, 226, 254);
  poly(c, '#f0a0a8', 178, 262, 182, 226, 204, 254); poly(c, '#f0a0a8', 262, 262, 258, 226, 236, 254);
  const shut = t > 0.8;
  if (shut) { arcEye(c, 198, 298, 9); arcEye(c, 242, 298, 9); } else eyes(c, 198, 242, 298, 6);
  poly(c, '#e87a8a', 214, 314, 226, 314, 220, 320);
  c.strokeStyle = 'rgba(40,30,30,.6)'; c.lineWidth = 1.5; for (const s of [-1, 1]) { c.beginPath(); c.moveTo(220 + s * 14, 318); c.lineTo(220 + s * 54, 312); c.moveTo(220 + s * 14, 322); c.lineTo(220 + s * 52, 326); c.stroke(); }
  // the hand, stroking head to back
  const k = (t * 0.9) % 1, hx = 210 + k * 220, hy = 246 + clamp((k - 0.15) * 4, 0, 1) * 16 - Math.sin(k * Math.PI) * 5;
  c.strokeStyle = '#2a2e38'; c.lineWidth = 36; c.lineCap = 'round'; c.beginPath(); c.moveTo(hx - 170, hy - 200); c.lineTo(hx - 40, hy - 18); c.stroke();   // sleeve reaching in from above
  c.strokeStyle = '#62f0ff'; c.lineWidth = 3; c.beginPath(); c.moveTo(hx - 72, hy - 58); c.lineTo(hx - 40, hy - 62); c.stroke(); c.lineCap = 'butt';
  ell(c, hx - 18, hy - 4, 40, 17, '#e8b896');                                   // palm flat on the fur, fingers toward the tail
  for (let i = 0; i < 4; i++) ell(c, hx + 22 + (i === 0 || i === 3 ? -6 : 0), hy - 14 + i * 7, 17, 6, i % 2 ? '#e2b090' : '#e8b896');
  ell(c, hx - 34, hy + 8, 12, 7, '#dca684');                                    // thumb
  ell(c, hx - 20, hy - 12, 24, 4, 'rgba(255,255,255,.22)');
  // hearts and purr
  for (let i = 0; i < 5; i++) { const p = (t * 0.5 + i * 0.2) % 1, x = 150 + i * 90 + Math.sin(p * 6 + i) * 12, y = 230 - p * 180; c.globalAlpha = (1 - p) * clamp(t - 0.4, 0, 1); heart(c, x, y, 10 + i % 2 * 4); c.globalAlpha = 1; }
  c.textAlign = 'center'; c.fillStyle = '#fff'; c.font = `600 26px ${F_MIN}`; c.fillText(t < 1 ? 'なでなで…' : 'ゴロゴロ…', 320, 440);
  c.font = `500 13px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.7)'; c.fillText(t < 1 ? 'pat pat' : 'purrrr', 320, 462); c.textAlign = 'left';
}
function heart(c, x, y, s) { c.fillStyle = '#ff7aa8'; c.beginPath(); c.moveTo(x, y + s * 0.9); c.bezierCurveTo(x - s * 1.4, y - s * 0.1, x - s * 0.6, y - s * 1.1, x, y - s * 0.35); c.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.4, y - s * 0.1, x, y + s * 0.9); c.fill(); }

// ── gym heavy bag: timing game ──
const GB_N = 12, GB_WIN = 16, GB_FEE = 300, GB_R = 26;
const GB = { st: 'ready', t: 0, n: 0, score: 0, combo: 0, p: 0, dur: 1.1, tx: 0, ty: 0, active: false, gap: 0, judge: '', judgeT: 0, a: 0, va: 0, flash: 0, fist: 0, hand: 0, won: false, perfect: 0 };
function openGym(spot) {
  openScreen(spot);
  GB.st = 'ready'; GB.t = 0; GB.active = false; GB.a = 0; GB.va = 0;
  gameView({
    title: 'Heavy Bag', jp: 'サンドバッグ', sub: `ROUND ${yen(GB_FEE)} · ${GB_N} PUNCHES`, center: true,
    hint: '<span><kbd>E</kbd>/<kbd>Space</kbd>/tap punch when the rings meet</span><span><kbd>Esc</kbd>leave</span>',
    side: gymSide, update: updGym, draw: drawGym, back: () => close(),
  });
}
function gymSide() {
  const tier = Math.min(3, Math.floor(S.punch / 3)), next = tier >= 3 ? 0 : 3 - (S.punch % 3);
  const pip = n => `<span class="vn-pips">${[0, 1, 2].map(i => `<s class="${i < n ? 'f' : ''}"></s>`).join('')}</span>`;
  return `<h5>How</h5><div>A ring closes on the target on the bag. Punch the moment it meets the inner circle. ${GB_N} punches a round: perfect 2, good 1. ${GB_WIN} points wins the round.</div>
    <h5>Punch power</h5><div class="big">+${tier * 10} %</div><div>${pip(tier)}${tier >= 3 ? ' fully trained' : ` · ${next} more winning round${next > 1 ? 's' : ''} for +${(tier + 1) * 10} %`}</div>
    <h5>Best round</h5><div>${S.gymBest} / ${GB_N * 2}</div>`;
}
function gbNext() {
  GB.active = true; GB.p = 0; GB.dur = Math.max(0.6, 1.12 - GB.n * 0.045);
  GB.tx = (Math.random() - 0.5) * 56; GB.ty = 70 + Math.random() * 120;
}
function updGym(dt) {
  dt = G.rawDt || dt;
  GB.t += dt; GB.judgeT = Math.max(0, GB.judgeT - dt); GB.flash = Math.max(0, GB.flash - dt * 3); GB.fist = Math.max(0, GB.fist - dt * 5);
  // the bag swings on its chain
  GB.va += (-14 * GB.a - 1.6 * GB.va) * dt; GB.a += GB.va * dt;
  const go = IN.ok || IN.tap || (G.input.actHit && G.input.actHit('punch'));
  if (GB.st === 'ready' || GB.st === 'done') {
    if (go && GB.t > (GB.st === 'done' ? 0.6 : 0.25)) { if (pay(GB_FEE, 'gym', 'Heavy bag round')) { GB.st = 'play'; GB.n = 0; GB.score = 0; GB.combo = 0; GB.perfect = 0; GB.gap = 0.6; GB.active = false; GB.t = 0; } }
    return;
  }
  if (!GB.active) { GB.gap -= dt; if (GB.gap <= 0) { if (GB.n >= GB_N) gbEnd(); else gbNext(); } return; }
  GB.p += dt / GB.dur;
  let res = -1;
  if (go) { const err = Math.abs(GB.p - 1); res = err < 0.08 ? 2 : err < 0.2 ? 1 : 0; GB.fist = 1; GB.hand ^= 1; }
  else if (GB.p > 1.22) res = 0;
  if (res < 0) return;
  GB.active = false; GB.n++; GB.gap = 0.38;
  if (res > 0) {
    GB.score += res; GB.combo++; if (res === 2) GB.perfect++;
    GB.va += (GB.hand ? 1 : -1) * (res === 2 ? 1.5 : 0.9); GB.flash = 1;
    GB.judge = res === 2 ? 'PERFECT' : 'GOOD'; G.emit('ui', { type: 'select' });
    if (res === 2 && G.input.rumble) G.input.rumble(70, 0.6, 0.3);
  } else { GB.combo = 0; GB.judge = 'MISS'; GB.va += (GB.hand ? 0.2 : -0.2); }
  GB.judgeT = 0.6;
}
function gbEnd() {
  GB.st = 'done'; GB.t = 0; GB.won = GB.score >= GB_WIN;
  if (GB.score > S.gymBest) S.gymBest = GB.score;
  if (GB.won) {
    const before = Math.min(3, Math.floor(S.punch / 3)); S.punch++; const after = Math.min(3, Math.floor(S.punch / 3));
    syncPlayer(); win(0, 'gym-win', 'Heavy bag');
    if (after > before) { G.toast('Stronger punches', `拳 · +${after * 10} % punch damage`, 3400); msg(`Round won, ${GB.score} points. Your punches hit ${after * 10} % harder now.`, 'good', 6); }
    else msg(`Round won: ${GB.score} points.` + (after < 3 ? ` ${3 - (S.punch % 3)} more for the next level.` : ''), 'good', 5);
  } else { deny(`${GB.score} points. ${GB_WIN} wins the round.`); }
  save(); refreshSide();
}
function drawGym(c) {
  const t = GB.t;
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#22181a'); g.addColorStop(1, '#0c0809'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  c.fillStyle = 'rgba(120,60,50,.18)'; for (let y = 0; y < 330; y += 22) for (let x = (y / 22) % 2 ? -20 : 0; x < 640; x += 60) c.fillRect(x + 2, y + 2, 56, 18);   // brick
  c.fillStyle = 'rgba(255,79,168,.07)'; c.font = `800 260px ${F_MIN}`; c.textAlign = 'center'; c.fillText('拳', 500, 290);
  c.fillStyle = '#2a2224'; c.fillRect(0, 330, 640, 150); c.fillStyle = '#3a2e30'; c.fillRect(0, 330, 640, 4);
  for (let i = 0; i < 3; i++) { c.fillStyle = i === 1 ? '#c8282a' : '#e8e8ee'; c.fillRect(0, 344 + i * 12, 640, 3); }   // ring ropes
  // bag on its chain
  c.save(); c.translate(320, 0); c.rotate(GB.a * 0.12);
  c.strokeStyle = '#8a8e98'; c.lineWidth = 3; for (let y = 0; y < 52; y += 8) { c.beginPath(); c.ellipse(0, y + 4, 3, 5, 0, 0, TAU); c.stroke(); }
  const bg = c.createLinearGradient(-64, 0, 64, 0); bg.addColorStop(0, '#5a0e0c'); bg.addColorStop(0.35, '#c8281e'); bg.addColorStop(0.6, '#a81c16'); bg.addColorStop(1, '#3a0808');
  c.fillStyle = bg; c.beginPath(); c.roundRect(-64, 52, 128, 270, 26); c.fill();
  c.fillStyle = '#1a1416'; c.fillRect(-64, 80, 128, 10); c.fillRect(-64, 286, 128, 10);
  c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(-40, 60, 10, 250);
  c.fillStyle = '#f2f2f2'; c.font = `700 22px ${F_MIN}`; c.fillText('稽古', 0, 140);
  if (GB.st === 'play' && GB.active) {
    const x = GB.tx, y = 52 + GB.ty, rr2 = GB_R * (3.2 - 2.2 * Math.min(GB.p, 1.25));
    c.strokeStyle = '#62f0ff'; c.lineWidth = 3; c.shadowColor = '#62f0ff'; c.shadowBlur = 10; c.beginPath(); c.arc(x, y, GB_R, 0, TAU); c.stroke();
    c.fillStyle = 'rgba(98,240,255,.25)'; c.beginPath(); c.arc(x, y, GB_R * 0.35, 0, TAU); c.fill();
    const near = Math.abs(GB.p - 1) < 0.08;
    c.strokeStyle = near ? '#8dffb8' : '#ffc46b'; c.shadowColor = c.strokeStyle; c.lineWidth = 4; c.beginPath(); c.arc(x, y, Math.max(2, rr2), 0, TAU); c.stroke(); c.shadowBlur = 0;
  }
  if (GB.flash > 0) {   // impact flash and dust, no blood
    const x = GB.tx, y = 52 + GB.ty; c.fillStyle = `rgba(255,240,200,${GB.flash * 0.9})`; c.beginPath();
    for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, r = (i % 2 ? 16 : 44) * (1.4 - GB.flash * 0.4); c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    c.fill();
    for (let i = 0; i < 8; i++) { const a = i * 0.8 + t, r = 50 + (1 - GB.flash) * 40; c.fillStyle = `rgba(220,210,190,${GB.flash * 0.4})`; c.beginPath(); c.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, 5, 0, TAU); c.fill(); }
  }
  c.restore();
  // gloves (one jabs up on each punch)
  for (const sd of [0, 1]) {
    const jab = GB.hand === sd ? GB.fist : 0, gx = sd ? 430 - jab * 90 : 210 + jab * 90, gy = 440 - jab * 170, s = 1 - jab * 0.35;
    ell(c, gx, gy, 46 * s, 40 * s, '#c81e1a'); ell(c, gx + (sd ? -24 : 24) * s, gy - 6 * s, 16 * s, 20 * s, '#a8160f');
    ell(c, gx - 10 * s, gy - 14 * s, 16 * s, 9 * s, 'rgba(255,255,255,.22)'); c.fillStyle = '#f2f2f2'; c.fillRect(gx - 34 * s, gy + 28 * s, 68 * s, 14 * s);
  }
  // HUD
  c.textAlign = 'left'; c.font = `600 15px ${F_LAT}`; c.fillStyle = '#fff';
  if (GB.st === 'play') {
    c.fillText(`PUNCH ${Math.min(GB.n + (GB.active ? 1 : 0), GB_N)}/${GB_N}`, 24, 34); c.textAlign = 'right'; c.fillText(`SCORE ${GB.score}`, 616, 34);
    if (GB.combo > 2) { c.fillStyle = '#62f0ff'; c.fillText(`COMBO ×${GB.combo}`, 616, 56); }
    c.textAlign = 'center';
    if (GB.judgeT > 0) { const k = GB.judgeT / 0.6; c.font = `800 ${34 + (1 - k) * 8}px ${F_LAT}`; c.fillStyle = GB.judge === 'MISS' ? `rgba(255,120,110,${k})` : GB.judge === 'PERFECT' ? `rgba(141,255,184,${k})` : `rgba(255,214,120,${k})`; c.fillText(GB.judge, 140, 200); }
  } else {
    c.fillStyle = 'rgba(8,4,6,.62)'; c.fillRect(0, 0, 640, 480); c.textAlign = 'center';
    if (GB.st === 'ready') {
      c.fillStyle = '#fff'; c.font = `700 40px ${F_MIN}`; c.fillText('サンドバッグ', 320, 170);
      c.font = `500 15px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.8)'; c.fillText('Punch when the closing ring meets the target.', 320, 210);
      c.fillStyle = (t % 1) < 0.6 ? '#ffc46b' : '#fff'; c.font = `600 18px ${F_LAT}`; c.fillText(G.money >= GB_FEE ? `PRESS E — ROUND ${yen(GB_FEE)}` : 'NOT ENOUGH CASH', 320, 290);
    } else {
      c.fillStyle = GB.won ? '#8dffb8' : '#ff9d92'; c.font = `800 46px ${F_LAT}`; c.fillText(GB.won ? 'ROUND WON' : 'ROUND LOST', 320, 160);
      c.fillStyle = '#fff'; c.font = `300 64px ${F_LAT}`; c.fillText(`${GB.score}`, 320, 245); c.font = `500 14px ${F_LAT}`; c.fillText(`OF ${GB_N * 2} · ${GB.perfect} PERFECT · ${GB_WIN} TO WIN`, 320, 272);
      c.fillStyle = 'rgba(255,255,255,.75)'; c.fillText(`E: another round (${yen(GB_FEE)}) · Esc: leave`, 320, 330);
    }
  }
  c.textAlign = 'left';
}

// ── karaoke: three-lane rhythm game, 40 s, original tune ──
const KA_BPM = 96, KA_SPB = 60 / KA_BPM, KA_LEAD = 4, KA_FEE = 500, KA_SPEED = 300, KA_HIT = 404;
// "Yakō Ressha" (夜行列車) — written for this game. [beat in bar, MIDI note]; lanes by pitch: C–E low, F–G mid, A–C high
const KA_BARS = [
  [[0, 60], [1, 64], [2, 67], [3, 69]], [[0, 67], [1.5, 64], [2, 62], [3, 60]], [[0, 62], [1, 64], [2, 65], [2.5, 64], [3, 62]], [[0, 67], [2, 67]],
  [[0, 60], [1, 64], [2, 67], [3, 72]], [[0, 71], [1, 69], [2, 67], [3, 64]], [[0, 65], [1, 67], [2, 69], [3, 67]], [[0, 64], [2, 60]],
  [[0, 69], [0.5, 69], [1, 71], [2, 72], [3, 69]], [[0, 67], [0.5, 67], [1, 69], [2, 67], [3, 64]], [[0, 65], [1, 65], [1.5, 67], [2, 69], [3, 71]], [[0, 72], [2, 67], [3, 67]],
  [[0, 60], [1, 64], [2, 67], [3, 69]], [[0, 72], [1, 71], [2, 69], [2.5, 67], [3, 64]], [[0, 62], [1, 67], [2, 60]],
];
const KA_LYR = [
  { b: 0, n: 4, jp: '夜の街に 灯りがともる', en: 'one by one the night town lights up' },
  { b: 4, n: 4, jp: '濡れた道を 走り抜けて', en: 'running down the rain-wet road' },
  { b: 8, n: 4, jp: '誰かの声が 遠く響く', en: 'somebody’s voice rings far away' },
  { b: 12, n: 3, jp: '夜行列車 朝まで', en: 'night train, all the way to morning' },
];
const KA_NOTES = [];
for (let i = 0; i < KA_BARS.length; i++) for (const [o, m] of KA_BARS[i]) KA_NOTES.push({ b: KA_LEAD + i * 4 + o, t: (KA_LEAD + i * 4 + o) * KA_SPB, lane: m < 65 ? 0 : m < 69 ? 1 : 2, m, st: 0 });
const KA_END = (KA_LEAD + KA_BARS.length * 4) * KA_SPB + 0.5;   // ≈ 40 s
const KA_COL = ['#ff4fa8', '#62f0ff', '#ffc46b'];
const KA_KEYS = ['←  A', '↓  S', '→  D'];
const KA = { st: 'ready', t: 0, song: 0, score: 0, combo: 0, maxCombo: 0, hits: [0, 0, 0, 0], tick: 0, beat: -1, flash: [0, 0, 0], jt: [0, 0, 0], jw: ['', '', ''], acc: 0, rank: '', prize: 0, ext: false, newHi: false, lastClk: -1, stall: 0 };
function openKaraoke(spot) {
  openScreen(spot);
  KA.st = 'ready'; KA.t = 0;
  scr.onClose = () => { if (KA.ext && audio.stopTune) try { audio.stopTune('karaoke'); } catch (_) { /* */ } KA.ext = false; };
  gameView({
    title: 'Karaoke', jp: 'カラオケ', sub: `1 SONG ${yen(KA_FEE)} · 夜行列車`, center: true,
    hint: '<span><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> sing · tap the lanes</span><span><kbd>Esc</kbd>leave</span>',
    side: () => `<h5>Tonight's song</h5><div class="big" style="font-family:${F_JP}">夜行列車</div><div>Yakō Ressha · 40 seconds. Hit each note as it reaches the line.</div>
      <h5>Lanes</h5><div><b style="color:${KA_COL[0]}">●</b> left · <kbd>←</kbd> <kbd>A</kbd><br><b style="color:${KA_COL[1]}">●</b> middle · <kbd>↓</kbd> <kbd>S</kbd> <kbd>E</kbd><br><b style="color:${KA_COL[2]}">●</b> right · <kbd>→</kbd> <kbd>D</kbd><br>Gamepad: D-pad or A · touch: tap the lane</div>
      <h5>Prizes</h5><div>S ¥3,000 · A ¥1,500 · B ¥600</div><h5>Best</h5><div class="big">${S.kara ? S.kara + ' %' : '—'}</div>`,
    update: updKaraoke, draw: drawKaraoke, back: () => close(),
  });
}
function kaStart() {
  KA.st = 'play'; KA.t = 0; KA.song = 0; KA.score = 0; KA.combo = 0; KA.maxCombo = 0; KA.tick = 0; KA.beat = -1; KA.newHi = false;
  KA.hits[0] = KA.hits[1] = KA.hits[2] = KA.hits[3] = 0;
  for (const n of KA_NOTES) n.st = 0;
  KA.ext = false; KA.lastClk = -1; KA.stall = 0;
  if (audio.playTune) try { KA.ext = !!audio.playTune('karaoke', { bpm: KA_BPM, lead: KA_LEAD, notes: KA_NOTES }); } catch (_) { KA.ext = false; }
}
function kaPress(lane) {
  KA.flash[lane] = 1;
  let best = null, bd = 0.17;
  for (const n of KA_NOTES) { if (n.st || n.lane !== lane) continue; const d = Math.abs(n.t - KA.song); if (d < bd) { bd = d; best = n; } if (n.t - KA.song > 0.2) break; }
  if (!best) return;
  const j = bd < 0.06 ? 0 : bd < 0.11 ? 1 : 2;
  best.st = 1; KA.score += j === 0 ? 100 : j === 1 ? 70 : 40; KA.hits[j]++; KA.combo++; if (KA.combo > KA.maxCombo) KA.maxCombo = KA.combo;
  KA.jw[lane] = j === 0 ? 'PERFECT' : j === 1 ? 'GREAT' : 'GOOD'; KA.jt[lane] = 0.5;
  G.emit('ui', { type: 'select', tune: 'karaoke', note: best.m });
}
function updKaraoke(dt) {
  dt = G.rawDt || dt;   // rhythm runs on real time (hit-stop / slow-mo must not stretch the song)
  KA.t += dt;
  for (let i = 0; i < 3; i++) { KA.flash[i] = Math.max(0, KA.flash[i] - dt * 5); KA.jt[i] = Math.max(0, KA.jt[i] - dt); }
  if (KA.st !== 'play') {
    if ((IN.ok || IN.tap) && KA.t > (KA.st === 'done' ? 1.0 : 0.3)) { if (pay(KA_FEE, 'karaoke', 'Karaoke')) kaStart(); }
    return;
  }
  // audio.js plays the tune and owns the clock while KA.ext; if that clock stalls (audio suspended / muted tab) we carry on alone
  const clk = KA.ext && audio.tuneClock ? audio.tuneClock('karaoke') : null, okClk = typeof clk === 'number' && isFinite(clk);
  if (KA.ext) {
    if (okClk && clk > KA.lastClk + 1e-4) { KA.lastClk = clk; KA.stall = 0; } else KA.stall += dt;
    if (KA.stall > 0.6) { KA.ext = false; if (audio.stopTune) try { audio.stopTune('karaoke'); } catch (_) { /* */ } KA.beat = Math.floor(KA.song / KA_SPB); while (KA.tick < KA_NOTES.length && KA_NOTES[KA.tick].t <= KA.song) KA.tick++; }
  }
  KA.song = KA.ext && okClk ? Math.max(KA.song, clk) : KA.song + dt;
  const I = G.input;
  if (I.hit('ArrowLeft') || I.hit('KeyA') || I.hit('KeyJ')) kaPress(0);
  if (IN.ok || I.hit('ArrowDown') || I.hit('ArrowUp') || I.hit('KeyS') || I.hit('KeyK')) kaPress(1);
  if (I.hit('ArrowRight') || I.hit('KeyD') || I.hit('KeyL')) kaPress(2);
  if (IN.tap) kaPress(clamp(Math.floor((ptr.x * 640 - 80) / 160), 0, 2));
  // misses
  for (const n of KA_NOTES) { if (n.t > KA.song) break; if (!n.st && KA.song - n.t > 0.17) { n.st = 2; KA.combo = 0; KA.hits[3]++; KA.jw[n.lane] = 'MISS'; KA.jt[n.lane] = 0.45; } }
  // our own guide beeps when audio.js has no tune: the count-in on the beat, then each note of the melody as it lands
  if (!KA.ext) {
    const beat = Math.floor(KA.song / KA_SPB);
    if (beat !== KA.beat) { KA.beat = beat; if (beat < KA_LEAD) G.emit('ui', { type: 'move', tune: 'karaoke', beat }); }
    while (KA.tick < KA_NOTES.length && KA_NOTES[KA.tick].t <= KA.song) { const n = KA_NOTES[KA.tick++]; if (!n.st) G.emit('ui', { type: 'move', tune: 'karaoke', note: n.m }); }
  }
  if (KA.song >= KA_END) kaEnd();
}
function kaEnd() {
  KA.st = 'done'; KA.t = 0;
  if (KA.ext && audio.stopTune) try { audio.stopTune('karaoke'); } catch (_) { /* */ }
  KA.ext = false;
  KA.acc = Math.round(KA.score / (KA_NOTES.length * 100) * 100);
  KA.rank = KA.acc >= 90 ? 'S' : KA.acc >= 75 ? 'A' : KA.acc >= 55 ? 'B' : 'C';
  KA.prize = KA.rank === 'S' ? 3000 : KA.rank === 'A' ? 1500 : KA.rank === 'B' ? 600 : 0;
  if (KA.acc > S.kara) { S.kara = KA.acc; KA.newHi = true; save(); refreshSide(); }
  if (KA.prize) { win(KA.prize, 'karaoke', 'Karaoke prize'); msg(`Rank ${KA.rank}, ${KA.acc} %. The machine pays out ${yen(KA.prize)}.`, 'good', 6); }
  else { G.emit('ui', { type: 'close' }); msg(`Rank C, ${KA.acc} %. Everyone clapped anyway.`, '', 5); }
}
function drawKaraoke(c) {
  const t = KA.t, s = KA.st === 'play' ? KA.song : 0;
  const g = c.createLinearGradient(0, 0, 0, 480); g.addColorStop(0, '#1c0a34'); g.addColorStop(1, '#06030f'); c.fillStyle = g; c.fillRect(0, 0, 640, 480);
  for (let i = 0; i < 14; i++) { const x = ((i * 97 + t * 14 * (1 + i % 3)) % 720) - 40, y = 90 + (i * 53) % 300, r = 18 + (i % 4) * 10; c.fillStyle = KA_COL[i % 3] + '14'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  // lyrics band with a karaoke wipe
  c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(0, 0, 640, 66);
  const bar = (s / KA_SPB - KA_LEAD) / 4;
  let L = KA_LYR[0]; for (const l of KA_LYR) if (bar >= l.b) L = l;
  const prog = clamp((bar - L.b) / L.n, 0, 1);
  c.font = `700 28px ${F_JP}`; c.textAlign = 'left';
  const w = c.measureText(L.jp).width, x0 = 320 - w / 2;
  c.fillStyle = 'rgba(255,255,255,.85)'; c.fillText(L.jp, x0, 38);
  if (KA.st === 'play' && bar >= 0) { c.save(); c.beginPath(); c.rect(x0, 0, w * prog, 50); c.clip(); c.fillStyle = '#ff4fa8'; c.shadowColor = '#ff4fa8'; c.shadowBlur = 10; c.fillText(L.jp, x0, 38); c.restore(); }
  c.textAlign = 'center'; c.font = `500 12px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.55)'; c.fillText(L.en, 320, 58);
  // highway
  for (let i = 0; i < 3; i++) { const x = 80 + i * 160; c.fillStyle = i % 2 ? 'rgba(255,255,255,.04)' : 'rgba(255,255,255,.025)'; c.fillRect(x, 70, 160, 410); if (KA.flash[i] > 0) { c.fillStyle = KA_COL[i] + Math.round(KA.flash[i] * 40).toString(16).padStart(2, '0'); c.fillRect(x, 70, 160, 410); } }
  c.strokeStyle = 'rgba(255,255,255,.1)'; c.lineWidth = 1; for (let i = 0; i <= 3; i++) { c.beginPath(); c.moveTo(80 + i * 160, 70); c.lineTo(80 + i * 160, 480); c.stroke(); }
  for (let b = Math.ceil(s / KA_SPB); b < s / KA_SPB + 2; b++) { const y = KA_HIT - (b * KA_SPB - s) * KA_SPEED; if (y > 70) { c.fillStyle = b % 4 ? 'rgba(255,255,255,.05)' : 'rgba(255,255,255,.12)'; c.fillRect(80, y, 480, 1); } }
  // notes
  if (KA.st === 'play') for (const n of KA_NOTES) {
    const y = KA_HIT - (n.t - s) * KA_SPEED; if (y < 50) break; if (y > 490 || n.st === 1) continue;
    const x = 80 + n.lane * 160 + 20; c.fillStyle = n.st === 2 ? 'rgba(140,140,160,.35)' : KA_COL[n.lane];
    if (!n.st) { c.shadowColor = KA_COL[n.lane]; c.shadowBlur = 14; }
    c.beginPath(); c.roundRect(x, y - 11, 120, 22, 11); c.fill(); c.shadowBlur = 0;
    if (!n.st) { c.fillStyle = 'rgba(255,255,255,.55)'; c.beginPath(); c.roundRect(x + 10, y - 7, 100, 5, 3); c.fill(); }
  }
  // hit line + pads
  c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 12; c.fillRect(80, KA_HIT - 1, 480, 2); c.shadowBlur = 0;
  for (let i = 0; i < 3; i++) {
    const x = 80 + i * 160; c.strokeStyle = KA_COL[i]; c.lineWidth = 2 + KA.flash[i] * 3; c.beginPath(); c.roundRect(x + 14, KA_HIT - 16, 132, 32, 14); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.75)'; c.font = `600 14px ${F_LAT}`; c.fillText(KA_KEYS[i], x + 80, 452);
    if (KA.jt[i] > 0) { const k = KA.jt[i] / 0.5; c.font = `800 ${20 + (1 - k) * 6}px ${F_LAT}`; c.fillStyle = KA.jw[i] === 'MISS' ? `rgba(255,140,130,${k})` : KA.jw[i] === 'PERFECT' ? `rgba(141,255,184,${k})` : `rgba(255,230,160,${k})`; c.fillText(KA.jw[i], x + 80, KA_HIT - 34 - (1 - k) * 16); }
  }
  // score, combo, progress
  c.textAlign = 'right'; c.fillStyle = '#fff'; c.font = `300 26px ${F_LAT}`; c.fillText(String(KA.score).padStart(5, '0'), 628, 98);
  c.textAlign = 'center';
  if (KA.st === 'play' && KA.combo >= 5) { c.font = `800 30px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.9)'; c.fillText(String(KA.combo), 320, 200); c.font = `600 11px ${F_LAT}`; c.fillText('C O M B O', 320, 216); }
  c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(0, 476, 640, 4); c.fillStyle = '#ff4fa8'; c.fillRect(0, 476, 640 * clamp(s / KA_END, 0, 1), 4);
  if (KA.st === 'play' && s < KA_LEAD * KA_SPB) { const n = KA_LEAD - Math.floor(s / KA_SPB); c.font = `800 90px ${F_LAT}`; c.fillStyle = `rgba(255,255,255,${0.9 - (s / KA_SPB % 1) * 0.7})`; c.fillText(n > 3 ? 'READY' : String(n), 320, 250); }
  if (KA.st !== 'play') {
    c.fillStyle = 'rgba(6,3,14,.7)'; c.fillRect(0, 66, 640, 414);
    if (KA.st === 'ready') {
      c.fillStyle = '#ff4fa8'; c.font = `800 64px ${F_JP}`; c.shadowColor = '#ff4fa8'; c.shadowBlur = 18; c.fillText('夜行列車', 320, 200); c.shadowBlur = 0;
      c.fillStyle = '#62f0ff'; c.font = `600 15px ${F_LAT}`; c.fillText('Y A K Ō   R E S S H A   ·   N I G H T   T R A I N', 320, 232);
      c.fillStyle = (t % 1) < 0.6 ? '#ffc46b' : '#fff'; c.font = `600 18px ${F_LAT}`; c.fillText(G.money >= KA_FEE ? `PRESS E — ONE SONG ${yen(KA_FEE)}` : 'NOT ENOUGH CASH', 320, 320);
      c.fillStyle = 'rgba(255,255,255,.6)'; c.font = `500 13px ${F_LAT}`; c.fillText('←↓→ or A S D · hit each note on the line', 320, 352);
    } else {
      c.fillStyle = KA.rank === 'S' ? '#ffd678' : KA.rank === 'C' ? '#c8c8d8' : '#8dffb8'; c.font = `800 120px ${F_LAT}`; c.fillText(KA.rank, 320, 230);
      c.fillStyle = '#fff'; c.font = `300 30px ${F_LAT}`; c.fillText(`${KA.acc} %`, 320, 276);
      c.font = `500 13px ${F_LAT}`; c.fillStyle = 'rgba(255,255,255,.75)';
      c.fillText(`PERFECT ${KA.hits[0]} · GREAT ${KA.hits[1]} · GOOD ${KA.hits[2]} · MISS ${KA.hits[3]} · MAX COMBO ${KA.maxCombo}`, 320, 306);
      if (KA.prize) { c.fillStyle = '#ffc46b'; c.font = `700 20px ${F_LAT}`; c.fillText(`PRIZE ${yen(KA.prize)}`, 320, 344); }
      if (KA.newHi && (t % 0.8) < 0.5) { c.fillStyle = '#ff4fa8'; c.font = `800 18px ${F_LAT}`; c.fillText('NEW BEST!', 320, 372); }
      c.fillStyle = 'rgba(255,255,255,.7)'; c.font = `500 13px ${F_LAT}`; c.fillText(`E: sing again (${yen(KA_FEE)}) · Esc: leave`, 320, 410);
    }
  }
  c.textAlign = 'left';
}

// ───────────────────────── blips (spots outside rooms: shrine omikuji, street gacha) ─────────────────────────
const BLIPS = [], OUTB = [], CATB = []; let blipN = -1, catsDirty = true, catN = 0, catT = 0;
function blipSource() {
  const S2 = layout.SPOTS; if (!S2) return OUTB;
  if (S2.length !== blipN) {
    blipN = S2.length; BLIPS.length = 0; catsDirty = true;
    for (const s of S2) {
      if (s.room) continue;
      if (s.kind === 'gacha') BLIPS.push({ x: s.x, z: s.z, type: 'arcade', label: 'Capsule toys · ガチャ' });
      else if (s.kind === 'omikuji') BLIPS.push({ x: s.x, z: s.z, type: 'omikuji', label: 'Omikuji · おみくじ', glyph: '籤', color: '#ff6a5a' });
    }
  }
  if (catsDirty) {
    catsDirty = false; OUTB.length = 0;
    for (const b of BLIPS) OUTB.push(b);
    if (S.books.guide) for (let i = 0; i < catN; i++) OUTB.push(CATB[i]);
  }
  return OUTB;
}
// city guide: the lucky cats not found yet (missions.js keeps them; re-read every ~2 s, they get collected and may move)
function updCats(dt) {
  if (!S.books.guide) { if (catN) { catN = 0; catsDirty = true; } return; }
  catT -= dt; if (catT > 0) return; catT = 2;
  const L = missions._cats ? missions._cats() : null; if (!Array.isArray(L)) return;
  let n = 0;
  for (const c of L) {
    if (!c || c.got || !isFinite(c.x)) continue;
    const b = CATB[n] || (CATB[n] = { x: 0, z: 0, type: 'cat', label: '', glyph: '猫', color: '#f2c230' });
    if (b.x !== c.x || b.z !== c.z) catsDirty = true;
    b.x = c.x; b.z = c.z; b.label = 'Lucky cat · 招き猫' + (c.name ? ' (' + c.name + ')' : ''); n++;
  }
  if (n !== catN) catsDirty = true;
  catN = n;
}

// ───────────────────────── init / update ─────────────────────────
export function init() {
  load();
  buildDom();
  G.on('exitVehicle', e => { if (e && e.vehicle) lastExit = e.vehicle; });
  G.on('newgame', () => {
    S = S0(); save(); BUFF.fed = BUFF.relaxed = BUFF.fresh = 0; lastExit = null; CR.fresh = null; REFUSE.clear();
    if (G.player) G.player.calmUntil = 0;
    syncPlayer(); catsDirty = true;
    if (player.setOutfit) player.setOutfit(outfitObj(OUTFITS[0]), true);
  });
  G.on('crime', e => {
    if (!e) return;
    let id = e.room || null;
    if (!id && layout.roomAt && isFinite(e.x) && isFinite(e.z)) { const r = layout.roomAt(e.x, e.z, G.player && G.player.pos ? G.player.pos.y : undefined); id = r ? r.id : null; }
    if (!id) return;
    REFUSE.set(id, G.time + 120);
    if (scr && scr.spot && scr.spot.room === id && !NO_REFUSE.has(scr.spot.kind)) { close(); G.toast('The staff are hiding', '店員が隠れている', 2400); }
  });
  syncPlayer();
  const bail = () => { if (scr) close(); };
  G.on('busted', bail); G.on('wasted', bail);
  if (Array.isArray(G.blipSources)) G.blipSources.push(blipSource);
  const d = player.DEFAULT_OUTFIT;   // the hero's own clothes = the player module's default look
  if (d) Object.assign(OUTFITS[0], { jacket: d.jacket, trim: d.trim, pants: d.pants, shoes: d.shoes, cap: !!d.cap });
}

let buffShown = '';
function updBuffs(dt) {
  const p = G.player; if (!p) return;
  const t = G.time;
  if ((BUFF.fed > t || BUFF.fresh > t) && p.health > 0 && p.health < 100 && !p.dead) p.health = Math.min(100, p.health + 0.6 * dt);
  if ((BUFF.relaxed > t || p.calmUntil > t) && G.heat > 0 && G.heat < 1) G.heat = Math.max(0, G.heat - 0.03 * dt);
  if (BUFF.fed && BUFF.fed <= t) { BUFF.fed = 0; G.toast('No longer well fed', '満腹 終了', 2200); }
  if (BUFF.relaxed && BUFF.relaxed <= t) { BUFF.relaxed = 0; }
  if (BUFF.fresh && BUFF.fresh <= t) { BUFF.fresh = 0; }
  // medkits apply themselves below 25 % health
  if (S.medkits > 0 && !p.dead && p.health > 0 && p.health < 25 && G.mode === 'play' && t > medT) {
    S.medkits--; medT = t + 1.5; p.health = Math.min(100, p.health + 60); save(); syncPlayer();
    G.toast('Medkit used', `救急キット · +60 health · ${S.medkits} left`, 2400);
    G.emit('venue', { type: 'eat', spot: null, item: 'medkit', cost: 0 });
  }
  // nitro canister: refills the tank once when it runs dry under boost
  const v = p.inVehicle;
  if (S.nitroCans > 0 && v && v.nitro != null && v.nitro < 0.02 && !G.modal && G.input && G.input.act && G.input.act('boost') && t > medT) {
    S.nitroCans--; medT = t + 1; v.nitro = 1; save();
    G.toast('Nitro canister', `ニトロ補充 · ${S.nitroCans} left`, 2000);
  }
  if ((G.frame & 31) === 7) syncPlayer();
  // chips, refreshed once a second
  if ((G.frame & 31) === 0) {
    const f = BUFF.fed > t ? BUFF.fed - t : 0, r = BUFF.relaxed > t ? BUFF.relaxed - t : 0, rb = p.runBoost && p.runBoost.until > t ? p.runBoost.until - t : 0;
    const fr = BUFF.fresh > t ? BUFF.fresh - t : 0, ca = p.calmUntil > t ? p.calmUntil - t : 0;
    const mm = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
    const h = (f ? `<span><b>満腹</b>WELL FED ${mm(f)}</span>` : '') + (r ? `<span><b>のんびり</b>RELAXED ${mm(r)}</span>` : '') + (rb ? `<span><b>元気</b>QUICK FEET ${mm(rb)}</span>` : '')
      + (fr ? `<span><b>さっぱり</b>REFRESHED ${mm(fr)}</span>` : '') + (ca ? `<span><b>和み</b>CALM ${mm(ca)}</span>` : '');
    if (h !== buffShown) { buffShown = h; ui.buffs.innerHTML = h; }
  }
}
let medT = 0;
let promptRf = false;
function setPrompt(s) {
  promptSpot = s;
  const rf = s ? refused(s) : false;
  if (s === promptShown && (!s || (s.label === promptLabel && rf === promptRf))) return;
  promptShown = s; promptLabel = s ? s.label : null; promptRf = rf;
  if (!s) { ui.prompt.classList.remove('on'); return; }
  const K = SPOT_KINDS[s.kind];
  if (rf) ui.prompt.innerHTML = `<span>The staff are hiding</span><span class="jp">店員が隠れている</span><small>COME BACK LATER</small>`;
  else {
    const pr = (s.data && s.data.price) || K.price, lab = s.label || K.label;
    let prs = typeof pr === 'number' ? yen(pr) : pr;
    if (prs && String(lab).includes(prs)) prs = '';   // the room already wrote the price into its label ("Telescope ¥100")
    ui.prompt.innerHTML = `<kbd>E</kbd><span>${esc(lab)}</span>${(s.jp || K.jp) ? `<span class="jp">${esc(s.jp || K.jp)}</span>` : ''}${prs ? `<small>${esc(prs)}</small>` : ''}`;
  }
  ui.prompt.classList.add('on');
}
function readInput() {
  const I = G.input;
  IN.up = I.hit('ArrowUp') || I.hit('KeyW'); IN.down = I.hit('ArrowDown') || I.hit('KeyS');
  IN.left = I.hit('ArrowLeft') || I.hit('KeyA'); IN.right = I.hit('ArrowRight') || I.hit('KeyD');
  IN.ok = I.actHit('accept') || I.hit('Space') || pendingPick;
  IN.back = I.hit('Escape') || I.actHit('back') || pendingBack;
  IN.hold = I.key('Space') || I.key('Enter') || I.key('KeyE') || I.act('accept') || ptr.down;
  IN.tap = ptr.hit;
  IN.l = ptr.down && ptr.x < 0.5; IN.r = ptr.down && ptr.x >= 0.5;
  pendingPick = pendingBack = false; ptr.hit = false;
}

/** Test hooks (smoke scripts): live mini-game state. */
export function _debug() { return { CR, CB, DA, OM, GA, SC, BUFF, scr, GB, KA, KAN: KA_NOTES, REFUSE, S, setRefuse: (id, sec = 120) => REFUSE.set(id, G.time + sec) }; }

export function update(dt) {
  if (!ui.root) return;
  if (clearModal) { clearModal = false; if (G.modal === 'venue' && !scr) G.modal = null; }
  updBuffs(dt); updCats(dt);
  if (msgT > 0) { msgT -= dt; if (msgT <= 0) ui.msg.textContent = ''; }
  if (!scr) {
    const p = G.player; let s = null;
    if (G.mode === 'play' && !G.modal && p && !p.inVehicle && !p.dead && (p.state === 'foot' || p.state == null) && G.frame !== closedFrame && layout.spotNear) {
      s = layout.spotNear(p.pos.x, p.pos.z, p.pos.y);
      if (s && (!SPOT_KINDS[s.kind] || (SPOT_KINDS[s.kind].ok && !SPOT_KINDS[s.kind].ok()))) s = null;
    }
    setPrompt(s);
    if (s && G.input.actHit('accept')) use(s);
    return;
  }
  // a screen is open
  setPrompt(null);
  if (G.modal !== 'venue') G.modal = 'venue';
  const p = G.player;
  if (p && (p.dead || p.inVehicle)) { close(); return; }
  if (G.frame === openFrame) { pendingPick = pendingBack = false; ptr.hit = false; return; }
  readInput();
  const v = scr.view; if (!v) return;
  if (v.game) {
    if (IN.back && v.back) { v.back(); if (!scr) return; }
    else if (v.update) v.update(dt);
    if (scr && scr.view === v && v.draw) v.draw(ui.ctx);
  } else {
    if (IN.up) setSel(v.sel - 1);
    else if (IN.down) setSel(v.sel + 1);
    if (IN.back) { if (v.back) v.back(); else close(); }
    else if (IN.ok) { const it = v.items[v.sel]; if (it && it.act) it.act(); }
  }
  if (ttCv && scr && scr.view && !scr.view.game) drawTT(dt);
  if (scr && G.money !== moneyShown) { moneyShown = G.money; ui.money.innerHTML = `<em>¥</em>${Math.round(G.money).toLocaleString('en-US')}`; }
}
