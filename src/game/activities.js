// activities.js — v2 "more ways to play": TIME ATTACK routes with ghosts, DRIFT ZONES, SPEED TRAPS, HOT PURSUIT,
// DEMAE RUSH (scooter delivery rush, only when VEHICLE_SPECS.scooter exists), CHALLENGES (panel on K) and the title
// screen's QUICK START modes. Own DOM overlay (.ya-*, next to the HUD) and own markers: six draw calls in total
// (glow frames, dark poles, sign banners, ground rings, chevron, ghost), all instanced, hidden when far or unused.
// See docs/ARCH2.md. Coordinates: X east, Z south, yaw forward = (sin, cos).
//
// PROGRESS NOTES (round 3, game3 agent): DONE — seven round-3 challenges (tower main deck, top deck, car-roof landing,
//   6 m long jump, three gym-bag wins, karaoke prize, every street-level room, pet the café cats). They read 'room',
//   'venue' (spot.kind 'gym-bag' / 'karaoke' / 'cat') and G.player.airborne; each hides (need) until its room / the new jump
//   exists. Street-room and cat goals follow layout.ROOMS / SPOTS. All new stats live in S.st and reset on 'newgame'.
//   No start point of this module is on layout.TOWER_SITE (all on roads / at the koban / ramen stall).
// REVIEW (round 3, rvg): 'Gone Dark' no longer pays for a chase that had a 'crime' against a person in it.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { POI, EDGES, BOUND, addCircle, surfaceAt, isBlocked, groundY, roadAt } from '../world/layout.js';
import * as LAY from '../world/layout.js';
import { clamp, damp, angleDiff, canvasTex, mergeGeos, JP_FONT } from '../core/util.js';
import * as vehicles from '../entities/vehicles.js';
import * as player from '../entities/player.js';
import * as police from './police.js';
import * as missions from './missions.js';

// ───────────────────────── data ─────────────────────────
const H = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };
/** Time Attack routes. start / gates = [x, z, heading]; the last gate is the finish. avg = bronze/silver/gold average speeds (m/s). */
export const ROUTES = [
  { id: 'scramble', name: 'Scramble Loop', jp: 'スクランブル周回', loop: true, avg: [12.5, 17, 22],
    start: [0, 45, 'N'], gates: [[0, -50, 'N'], [0, -120, 'N'], [-45, -160, 'W'], [-90, -120, 'S'], [-90, -40, 'S'], [-90, 40, 'S'], [-45, 80, 'E'], [0, 45, 'N']] },
  { id: 'ring', name: 'Ring Run', jp: '環状ラン', loop: true, avg: [19, 26, 33],
    start: [250, 40, 'N'], gates: [[250, -150, 'N'], [150, -250, 'W'], [-40, -250, 'W'], [-150, -250, 'W'], [-250, -150, 'S'], [-250, -40, 'S'], [-250, 100, 'S'],
      [-150, 160, 'E'], [60, 160, 'E'], [210, 160, 'E'], [250, 100, 'N'], [250, 40, 'N']] },
  { id: 'beni', name: 'Beni Twist', jp: '紅小路ツイスト', loop: false, avg: [8.5, 11.5, 15],
    start: [90, -35, 'N'], gates: [[150, -80, 'E'], [170, -120, 'N'], [130, -160, 'W'], [90, -205, 'N'], [130, -250, 'E'], [170, -205, 'S']] },
  { id: 'shiomi', name: 'Shiomi Sprint', jp: '汐見スプリント', loop: false, avg: [17, 23.5, 30],
    start: [-215, 160, 'E'], gates: [[-130, 160, 'E'], [-35, 160, 'E'], [45, 160, 'E'], [130, 160, 'E'], [210, 160, 'E'], [250, 205, 'S'], [200, 250, 'W'], [110, 250, 'W'], [20, 250, 'W']] },
];
/** Drift zones: centre, radius, road exits [x, z, heading], medal scores. */
export const DRIFT_ZONES = [
  { id: 'shiomi-cross', name: 'Shiomi Cross', jp: '汐見クロス', x: 0, z: 160, r: 32, medals: [3000, 8000, 16000],
    exits: [[0, 128, 'S'], [0, 192, 'S'], [-32, 160, 'E'], [32, 160, 'E']] },
  { id: 'kita-junction', name: 'Kita Junction', jp: '北町ジャンクション', x: 0, z: -160, r: 28, medals: [2500, 7000, 14000],
    exits: [[0, -188, 'S'], [0, -132, 'S'], [-28, -160, 'E'], [28, -160, 'E']] },
  { id: 'canal-bend', name: 'Canal Bend', jp: '運河ベンド', x: 250, z: 250, r: 40, medals: [2500, 7000, 14000],
    exits: [[250, 210, 'S'], [210, 250, 'E']] },
];
/** Speed cameras: pole position, ns = the road runs north–south, rc = road centre coordinate. */
export const TRAPS = [
  { id: 'chuo', name: 'Chuo Avenue', jp: '中央大通り', px: -130, pz: -9.9, ns: false, rc: 0 },
  { id: 'akari', name: 'Akari Avenue North', jp: '灯大通り北', px: 9.9, pz: -205, ns: true, rc: 0 },
  { id: 'shiomi', name: 'Shiomi Avenue', jp: '汐見大通り', px: -110, pz: 150.1, ns: false, rc: 160 },
  { id: 'east', name: 'East Ring', jp: '東環状', px: 255.3, pz: -80, ns: true, rc: 250 },
  { id: 'canal', name: 'Canal Road', jp: '運河通り', px: 60, pz: 255.4, ns: false, rc: 250 },
  { id: 'west', name: 'West Ring', jp: '西環状', px: -255.3, pz: -100, ns: true, rc: -250 },
];
const TRAP_TIERS = [120, 160, 200], TRAP_PAY = [1000, 2500, 5000];
const PURSUIT = { x: 5.5, z: -27, yaw: 0, r: 4.5, len: 150 };
const DEMAE = { x: 141, z: -84.8, r: 1.8, spawnX: 141, spawnZ: -81.6, spawnYaw: -Math.PI / 2 };
const MEDAL_PAY = [4000, 7000, 12000], DRIFT_PAY = [2500, 5000, 9000];
const MEDAL = [{ k: '完', en: 'FINISHED', cls: 'none' }, { k: '銅', en: 'BRONZE', cls: 'bronze' }, { k: '銀', en: 'SILVER', cls: 'silver' }, { k: '金', en: 'GOLD', cls: 'gold' }];

// derived route geometry
for (const R of ROUTES) {
  const mk = a => { const yaw = H[a[2]]; const x = a[0], z = a[1]; const rd = roadAt(x, z); return { x, z, yaw, dx: Math.sin(yaw), dz: Math.cos(yaw), hw: rd ? rd.hw : 4.5 }; };
  R.s = mk(R.start); R.g = R.gates.map(mk);
  let L = 0, px = R.s.x, pz = R.s.z;
  for (const g of R.g) { L += Math.abs(g.x - px) + Math.abs(g.z - pz); px = g.x; pz = g.z; }
  R.len = L; R.par = R.avg.map(a => L / a); // bronze, silver, gold times (s)
  R.blip = R.jp + ' · ' + R.name + ' (Time Attack)'; R.gateBlip = R.g.map((g, k) => R.name + ' · gate ' + (k + 1));
}
for (const Z of DRIFT_ZONES) Z.blip = Z.jp + ' · ' + Z.name + ' (Drift zone)';
for (const Z of DRIFT_ZONES) Z.ex = Z.exits.map(a => { const yaw = H[a[2]]; const rd = roadAt(a[0], a[1]); return { x: a[0], z: a[1], yaw, hw: rd ? rd.hw : 4.5 }; });
for (const T of TRAPS) { const rd = T.ns ? roadAt(T.rc, T.pz) : roadAt(T.px, T.rc); T.hw = rd ? rd.hw : 4.5; T.blip = 'Speed camera · ' + T.name; T.prev = NaN; T.cool = 0; T.led = 0; }

/** Where each mode starts (for GPS / hints from other modules). */
export const START_POINTS = {
  trial: ROUTES.map(R => ({ id: R.id, x: R.s.x, z: R.s.z, yaw: R.s.yaw, name: R.name, jp: R.jp })),
  drift: DRIFT_ZONES.map(Z => ({ id: Z.id, x: Z.x, z: Z.z, r: Z.r, name: Z.name, jp: Z.jp })),
  trap: TRAPS.map(T => ({ id: T.id, x: T.px, z: T.pz, name: T.name, jp: T.jp })),
  pursuit: { x: PURSUIT.x, z: PURSUIT.z, yaw: PURSUIT.yaw, name: 'Hot Pursuit', jp: '追跡' },
  demae: { x: DEMAE.x, z: DEMAE.z, name: 'Demae Rush', jp: '出前ラッシュ' },
};

// ───────────────────────── save ─────────────────────────
function fresh() {
  return { best: [0, 0, 0, 0], splits: [null, null, null, null], medal: [0, 0, 0, 0], paid: [0, 0, 0, 0], ghost: [null, null, null, null],
    drift: [0, 0, 0], driftPaid: [0, 0, 0], trap: [0, 0, 0, 0, 0, 0], trapPaid: [0, 0, 0, 0, 0, 0], pursuitBest: 0, demaeBest: 0, ch: {},
    st: { top: 0, driftM: 0, near: 0, rooms: [], bikeM: 0, boostS: 0, escape: 0, pursuit: 0, ramen: 0, konbini: 0, crane: 0, sleep: 0, outfit: 0, skydeck: 0, photo: 0, tune: 0,
      deckMain: 0, deckTop: 0, roof: 0, jumpM: 0, gymWins: 0, karaoke: 0, catsPet: [] } };
}
let S = fresh();
let dirty = false, saveT = 0;
function load() {
  const d = G.store ? G.store.get('act', null) : null;
  S = fresh();
  if (d && typeof d === 'object') {
    for (const k of Object.keys(S)) if (d[k] != null) S[k] = k === 'st' ? Object.assign(S.st, d.st) : d[k];
    if (!Array.isArray(S.st.rooms)) S.st.rooms = [];
    if (!Array.isArray(S.st.catsPet)) S.st.catsPet = [];
  }
}
function save() { dirty = true; }
// FREE ROAM (G.sandbox) plays with a sandbox wallet: its records and challenges must not leak into the story save
function flush(force = false) { if (!dirty) return; dirty = false; if (G.sandbox && !force) return; try { G.store && G.store.set('act', S); } catch (e) { /* ignore */ } }

// ───────────────────────── challenges ─────────────────────────
const hasScooter = () => !!(vehicles.VEHICLE_SPECS && vehicles.VEHICLE_SPECS.scooter);
const hasBikes = () => !!(vehicles.VEHICLE_SPECS && (vehicles.VEHICLE_SPECS.scooter || vehicles.VEHICLE_SPECS.bike));
const cnt = a => { let n = 0; for (const x of a) if (x) n++; return n; };
// round 3: rooms / spots that may or may not exist yet (other agents add them) — cheap cached lookups
const roomSeen = {};
function hasRoom(kind) {
  if (roomSeen[kind]) return true;
  for (const r of LAY.ROOMS || []) if (r && r.kind === kind) { roomSeen[kind] = true; return true; }
  return false;
}
const newJump = () => !!(G.player && G.player.airborne !== undefined);
let streetSet = null, streetN = -1;
function streetRooms() {   // ids of every street-level room (the ten round-3 rooms, the v2 ones and the tower lobby)
  const R = LAY.ROOMS || [];
  if (!streetSet || streetN !== R.length) {
    streetN = R.length; streetSet = new Set();
    for (const r of R) if (r && !r.upper && r.id) streetSet.add(r.id);
  }
  return streetSet;
}
function streetVisited() { const st = streetRooms(); let n = 0; for (const id of S.st.rooms) if (st.has(id)) n++; return n; }
let catSpotN = 0, catSpotT = -9;
function catGoal() {
  if (G.time - catSpotT > 5 || catSpotT < 0) { catSpotT = G.time; catSpotN = 0; for (const s of LAY.SPOTS || []) if (s && s.kind === 'cat') catSpotN++; }
  return Math.max(1, Math.min(3, catSpotN));
}
const CH = [
  // round 3 (listed first so the new ones show at the top) — exploring and skill; nothing here ever counts hurting anyone
  { id: 'towerdeck', t: 'Orange Heights', jp: '大展望台', d: 'Ride the Tokyo Tower lift up to the main deck (150 m).', goal: 1, reward: 4000, v: () => S.st.deckMain, need: () => hasRoom('towerdeck') },
  { id: 'towertop', t: 'Top of the Tower', jp: '特別展望台', d: 'Go on up to the Tokyo Tower top deck (250 m).', goal: 1, reward: 6000, v: () => S.st.deckTop, need: () => hasRoom('towertop') },
  { id: 'roof', t: 'Roof Rider', jp: '屋根乗り', d: 'Jump and land on the roof of a car.', goal: 1, reward: 3000, v: () => S.st.roof, need: newJump },
  { id: 'jump6', t: 'Long Jump', jp: '走り幅跳び', d: 'Clear 6 m in one running jump (Shift, then hold Space).', goal: 6, unit: 'm', reward: 4000, v: () => Math.floor(S.st.jumpM * 10) / 10, need: newJump },
  { id: 'gym3', t: 'Three Rounds', jp: '三連勝', d: 'Win three rounds on the heavy bag at the boxing gym.', goal: 3, reward: 5000, v: () => S.st.gymWins, need: () => hasRoom('gym') },
  { id: 'karaoke', t: 'Encore', jp: 'アンコール', d: 'Sing well enough at karaoke to win a prize.', goal: 1, reward: 3000, v: () => S.st.karaoke, need: () => hasRoom('karaoke') },
  { id: 'rooms20', t: 'Every Door', jp: '全店制覇', d: 'Walk into every street-level place in the ward.', goal: 20, reward: 15000, v: streetVisited, dyn: () => Math.max(1, streetRooms().size) },
  { id: 'cats', t: 'Cat Person', jp: '猫好き', d: 'Pet the cats at the cat café.', goal: 3, reward: 3000, v: () => S.st.catsPet.length, need: () => hasRoom('catcafe'), dyn: catGoal },
  { id: 'spd160', t: 'Ton-Sixty', jp: '時速160', d: 'Reach 160 km/h in any vehicle.', goal: 160, unit: 'km/h', reward: 3000, v: () => S.st.top },
  { id: 'spd230', t: 'Night Rocket', jp: '夜の弾丸', d: 'Reach 230 km/h.', goal: 230, unit: 'km/h', reward: 12000, v: () => S.st.top },
  { id: 'drift1k', t: 'Sideways', jp: '横滑り', d: 'Drift 1,000 m in total, anywhere.', goal: 1000, unit: 'm', reward: 5000, v: () => S.st.driftM },
  { id: 'drz10k', t: 'Smoke Show', jp: '白煙', d: 'Score 10,000 in one drift-zone run.', goal: 10000, reward: 8000, v: () => Math.max(S.drift[0], S.drift[1], S.drift[2]) },
  { id: 'near15', t: 'Paper Gap', jp: '紙一重', d: 'Near-miss 15 cars at speed.', goal: 15, reward: 4000, v: () => S.st.near },
  { id: 'escape', t: 'Gone Dark', jp: '闇に消える', d: 'Shake off the police from three lanterns or more.', goal: 1, reward: 8000, v: () => S.st.escape },
  { id: 'pursuit', t: 'Siren Song', jp: '追跡劇', d: 'Survive a full Hot Pursuit from the koban.', goal: 1, reward: 10000, v: () => S.st.pursuit },
  { id: 'gold', t: 'Gold Plate', jp: '金メダル', d: 'Win gold on any Time Attack route.', goal: 1, reward: 8000, v: () => (S.medal.indexOf(3) >= 0 ? 1 : 0) },
  { id: 'routes', t: 'Every Road', jp: '全コース制覇', d: 'Finish all four Time Attack routes.', goal: 4, reward: 10000, v: () => cnt(S.best) },
  { id: 'traps', t: 'Smile Please', jp: '記念撮影', d: 'Get flashed by all six speed cameras.', goal: 6, reward: 6000, v: () => cnt(S.trap) },
  { id: 'trap200', t: 'Two Hundred', jp: '二百', d: 'Pass a speed camera at 200 km/h.', goal: 200, unit: 'km/h', reward: 6000, v: () => Math.max(...S.trap) },
  { id: 'rooms5', t: 'Window Shopper', jp: '寄り道', d: 'Walk into five different places.', goal: 5, reward: 3000, v: () => S.st.rooms.length },
  { id: 'ramen', t: 'Slurp', jp: '替え玉', d: 'Eat a bowl at the ramen counter.', goal: 1, reward: 2000, v: () => S.st.ramen },
  { id: 'konbini', t: 'Night Snack', jp: '夜食', d: 'Buy something at a konbini.', goal: 1, reward: 2000, v: () => S.st.konbini },
  { id: 'crane', t: 'Claw Hand', jp: 'クレーン名人', d: 'Win a prize from a crane game.', goal: 1, reward: 4000, v: () => S.st.crane },
  { id: 'sleep', t: 'Lights Out', jp: 'おやすみ', d: 'Sleep a night in your flat.', goal: 1, reward: 2000, v: () => S.st.sleep },
  { id: 'outfit', t: 'New Look', jp: '衣替え', d: 'Buy a new outfit.', goal: 1, reward: 3000, v: () => S.st.outfit },
  { id: 'skydeck', t: 'Above It All', jp: '展望台', d: 'Ride the lift up to the sky deck.', goal: 1, reward: 3000, v: () => S.st.skydeck },
  { id: 'tune', t: 'Wrench Time', jp: 'チューン', d: 'Tune a car at the showroom.', goal: 1, reward: 3000, v: () => S.st.tune },
  { id: 'photo', t: 'Night Lens', jp: '夜景写真', d: 'Save a photo (V).', goal: 1, reward: 2000, v: () => S.st.photo },
  { id: 'nitro', t: 'Afterburn', jp: 'ニトロ', d: 'Burn nitro for 30 seconds in total.', goal: 30, unit: 's', reward: 4000, v: () => S.st.boostS },
  { id: 'bike5', t: 'Two Wheels', jp: '二輪', d: 'Ride 5 km on a motorbike or scooter.', goal: 5000, unit: 'm', reward: 5000, v: () => S.st.bikeM, need: hasBikes },
  { id: 'demae10', t: 'Hot Delivery', jp: '出前名人', d: 'Make 10 deliveries in one Demae Rush.', goal: 10, reward: 6000, v: () => S.demaeBest, need: hasScooter },
];
function refreshGoals() { for (const c of CH) if (c.dyn) { try { c.goal = c.dyn(); } catch (_) { /* keep */ } if (c.id === 'rooms20') c.d = `Walk into all ${c.goal} street-level places in the ward.`; } }
function checkChallenges() {
  refreshGoals();
  for (const c of CH) {
    if (S.ch[c.id]) continue;
    if (c.need && !c.need()) continue;
    let v = 0; try { v = c.v(); } catch (_) { v = 0; }
    if (v >= c.goal) {
      S.ch[c.id] = 1; save();
      G.addMoney(c.reward, 'Challenge');
      G.toast('挑戦達成  CHALLENGE COMPLETE', `${c.t} · ${yen(c.reward)}`, 4200);
      G.emit('challenge', { id: c.id, title: c.t, reward: c.reward });
      G.emit('ui', { type: 'win' });
    }
  }
}
/** Challenge list for other modules: [{id, title, jp, desc, goal, progress, done, reward}] (fresh array). */
export function getChallenges() {
  refreshGoals();
  return CH.filter(c => !c.need || c.need()).map(c => { let v = 0; try { v = c.v(); } catch (_) { /* */ } return { id: c.id, title: c.t, jp: c.jp, desc: c.d, goal: c.goal, progress: Math.min(v, c.goal), done: !!S.ch[c.id], reward: c.reward }; });
}

// ───────────────────────── helpers ─────────────────────────
const yen = n => '¥' + Math.round(Math.abs(n)).toLocaleString('en-US');
function fmt(t) {
  if (!(t > 0)) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60, si = Math.floor(s), cs = Math.floor((s - si) * 100);
  return m + ':' + (si < 10 ? '0' : '') + si + '.' + (cs < 10 ? '0' : '') + cs;
}
const busyElsewhere = () => !!(missions.isBusy && missions.isBusy()) || !!G.modal;
const vSpeed = v => (v ? Math.hypot(v.vel.x, v.vel.z) : 0);
function emitAct(id, kind, state, o = {}) { G.emit('activity', Object.assign({ id, kind, state }, o)); }

// ───────────────────────── 3D markers ─────────────────────────
let ready = false;
let mFrame, mPole, mBanner, mRing, mChev, mGhost, ghostMat, aCell;
const CAP = { frame: 128, pole: 32, banner: 56, ring: 16 };
const n = { frame: 0, pole: 0, banner: 0, ring: 0 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color(), _Y = new THREE.Vector3(0, 1, 0);
const COL = { start: 0xffb347, next: 0x62f0ff, goal: 0xffd36a, drift: 0xff4fa8, pursuit: 0x6f8cff, demae: 0xff9a3c, led: 0xff3020, white: 0xffffff };
// banner atlas cells (2 columns × 8 rows of 512×128)
const CELL = { route0: 0, check: 4, goal: 5, zone0: 6, pursuit: 9, demae: 10, trap: 11, deliver: 12 };

function inst(mesh, k, x, y, z, yaw, sx, sy, sz, hex, gain) {
  const i = n[k]; if (i >= CAP[k]) return -1;
  _q.setFromAxisAngle(_Y, yaw); _p.set(x, y, z); _s.set(sx, sy, sz); _m.compose(_p, _q, _s);
  mesh.setMatrixAt(i, _m);
  if (hex != null) { _c.setHex(hex).multiplyScalar(gain); mesh.setColorAt(i, _c); }
  n[k] = i + 1; return i;
}
function banner(x, y, z, yaw, w, cell, hex, gain, both = true) {
  const put = yy => {
    const i = inst(mBanner, 'banner', x, y, z, yy, w, w / 4, 1, hex, gain); if (i < 0) return;
    const col = cell % 2, row = (cell / 2) | 0;
    aCell.setXYZW(i, col * 0.5, 1 - (row + 1) / 8, 0.5, 1 / 8);
  };
  put(yaw + Math.PI); // faces drivers arriving along `yaw`
  if (both && G.quality.level !== 'low') put(yaw);
}
/** A gate across the road at g {x, z, yaw, hw}. */
function gate(g, hex, gain, cell, cellGain, tall = 6.2) {
  const lx = Math.cos(g.yaw), lz = -Math.sin(g.yaw), off = g.hw + 0.7, y0 = groundY(g.x, g.z);
  inst(mFrame, 'frame', g.x + lx * off, y0 + tall / 2, g.z + lz * off, g.yaw, 0.22, tall, 0.22, hex, gain);
  inst(mFrame, 'frame', g.x - lx * off, y0 + tall / 2, g.z - lz * off, g.yaw, 0.22, tall, 0.22, hex, gain);
  inst(mFrame, 'frame', g.x, y0 + tall, g.z, g.yaw, off * 2 + 0.22, 0.22, 0.22, hex, gain);
  inst(mFrame, 'frame', g.x, y0 + 0.03, g.z, g.yaw, g.hw * 2, 0.04, 0.35, hex, gain * 0.55);
  if (cell != null) banner(g.x, y0 + tall - 1.25, g.z, g.yaw, Math.min(off * 1.5, 8.5), cell, hex, cellGain);
}
function beacon(x, z, r, hex, cell, ringGain = 1.6) {
  const y0 = groundY(x, z);
  inst(mRing, 'ring', x, y0 + 0.06, z, G.time * 0.3, r, 1, r, hex, ringGain);
  inst(mFrame, 'frame', x, y0 + 5, z, 0, 0.09, 10, 0.09, hex, 1.4);
  if (cell != null) { const yaw = Math.atan2(G.camera.position.x - x, G.camera.position.z - z); banner(x, y0 + 3.4, z, yaw + Math.PI, 3.6, cell, hex, 1.5, false); }
}

function buildAtlas() {
  const cells = [
    ['スクランブル周回', 'SCRAMBLE LOOP', 'TIME ATTACK · STOP + E'], ['環状ラン', 'RING RUN', 'TIME ATTACK · STOP + E'],
    ['紅小路ツイスト', 'BENI TWIST', 'TIME ATTACK · STOP + E'], ['汐見スプリント', 'SHIOMI SPRINT', 'TIME ATTACK · STOP + E'],
    ['チェック', 'CHECKPOINT', ''], ['ゴール', 'GOAL', ''],
    ['汐見クロス', 'DRIFT ZONE', 'SLIDE TO SCORE'], ['北町ジャンクション', 'DRIFT ZONE', 'SLIDE TO SCORE'], ['運河ベンド', 'DRIFT ZONE', 'SLIDE TO SCORE'],
    ['追跡', 'HOT PURSUIT', 'STOP + E · SURVIVE 2:30'], ['出前ラッシュ', 'DEMAE RUSH', 'E · DELIVER AGAINST THE CLOCK'],
    ['速度計測中', 'SPEED CHECK', ''], ['お届け先', 'DELIVERY', ''],
  ];
  return canvasTex(1024, 1024, (x) => {
    x.clearRect(0, 0, 1024, 1024);
    cells.forEach((c, i) => {
      const cx = (i % 2) * 512, cy = ((i / 2) | 0) * 128;
      const trap = i === CELL.trap;
      x.save(); x.translate(cx, cy);
      const gr = x.createLinearGradient(0, 0, 0, 128);
      if (trap) { gr.addColorStop(0, '#1d3f9a'); gr.addColorStop(1, '#122a6e'); } else { gr.addColorStop(0, 'rgba(14,16,26,0.94)'); gr.addColorStop(1, 'rgba(6,7,12,0.94)'); }
      x.fillStyle = gr; x.fillRect(6, 6, 500, 116);
      x.strokeStyle = '#ffffff'; x.lineWidth = 4; x.strokeRect(10, 10, 492, 108);
      x.globalAlpha = 0.35; x.lineWidth = 1.5; x.strokeRect(18, 18, 476, 92); x.globalAlpha = 1;
      x.fillStyle = '#ffffff'; x.textBaseline = 'middle';
      const sub = c[2];
      let fs = 50; x.font = `700 ${fs}px ${JP_FONT}`;
      while (x.measureText(c[0]).width > 300 && fs > 26) { fs -= 2; x.font = `700 ${fs}px ${JP_FONT}`; }
      if (sub) {
        fs = 46; x.font = `700 ${fs}px ${JP_FONT}`;
        while (x.measureText(c[0]).width > 440 && fs > 26) { fs -= 2; x.font = `700 ${fs}px ${JP_FONT}`; }
        x.textAlign = 'left'; x.fillText(c[0], 34, 50);
        x.fillRect(34, 80, 4, 26);
        x.font = `700 22px "Avenir Next","Futura","Segoe UI",sans-serif`;
        if (x.letterSpacing !== undefined) x.letterSpacing = '3px';
        x.fillText(c[1], 48, 94);
        const ew = x.measureText(c[1]).width;
        x.font = `500 14px "Avenir Next","Futura","Segoe UI",sans-serif`; x.globalAlpha = 0.72;
        x.textAlign = 'right'; if (x.measureText(sub).width < 470 - 70 - ew) x.fillText(sub, 480, 94); x.globalAlpha = 1;
        if (x.letterSpacing !== undefined) x.letterSpacing = '0px';
      } else {
        x.textAlign = 'center'; x.fillText(c[0], 256, 52);
        x.font = `600 20px "Avenir Next","Futura","Segoe UI",sans-serif`;
        if (x.letterSpacing !== undefined) x.letterSpacing = '8px';
        x.globalAlpha = 0.8; x.fillText(c[1], 256, 95); x.globalAlpha = 1;
        if (x.letterSpacing !== undefined) x.letterSpacing = '0px';
      }
      x.restore();
    });
  }, { aniso: 4 });
}

function ghostGeometry() {
  // an original low coupé silhouette (side profile extruded across the width) + four wheels
  const P = [[0.05, 0.3], [4.35, 0.3], [4.42, 0.46], [4.4, 0.62], [3.9, 0.72], [3.05, 0.82], [2.6, 1.15], [2.2, 1.25], [1.5, 1.23], [0.95, 1.05], [0.3, 0.93], [0, 0.85], [0, 0.42]];
  const sh = new THREE.Shape(); sh.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) sh.lineTo(P[i][0], P[i][1]); sh.closePath();
  const body = new THREE.ExtrudeGeometry(sh, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 2, curveSegments: 4 });
  body.translate(-2.2, 0, -0.75); body.rotateY(-Math.PI / 2);
  const parts = [body.index ? body.toNonIndexed() : body];
  for (const sx of [-0.82, 0.82]) for (const sz of [-1.35, 1.35]) {
    const w = new THREE.CylinderGeometry(0.33, 0.33, 0.26, 14); w.rotateZ(Math.PI / 2); w.translate(sx, 0.33, sz);
    parts.push(w.toNonIndexed());
  }
  for (const g of parts) { g.deleteAttribute('uv'); }
  return mergeGeos(parts);
}

function buildMarkers() {
  const box = new THREE.BoxGeometry(1, 1, 1);
  mFrame = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true }), CAP.frame);
  mPole = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x3a3e45, roughness: 0.45, metalness: 0.7 }), CAP.pole);
  const plane = new THREE.PlaneGeometry(1, 1);
  aCell = new THREE.InstancedBufferAttribute(new Float32Array(CAP.banner * 4), 4); aCell.setUsage(THREE.DynamicDrawUsage);
  plane.setAttribute('aCell', aCell);
  const bm = new THREE.MeshBasicMaterial({ map: buildAtlas(), transparent: true, depthWrite: false, side: THREE.FrontSide });
  bm.onBeforeCompile = sh => {
    sh.vertexShader = 'attribute vec4 aCell;\n' + sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\n  vMapUv = aCell.xy + vMapUv * aCell.zw;\n#endif');
  };
  bm.customProgramCacheKey = () => 'ya-banner';
  mBanner = new THREE.InstancedMesh(plane, bm, CAP.banner);
  // dashed ground ring (unit radius)
  const segs = [];
  for (let i = 0; i < 36; i++) {
    const a0 = (i / 36) * Math.PI * 2, a1 = a0 + (Math.PI * 2 / 36) * 0.62;
    const rg = new THREE.RingGeometry(0.93, 1, 3, 1, a0, a1 - a0); rg.rotateX(-Math.PI / 2); segs.push(rg.toNonIndexed());
  }
  const ringGeo = mergeGeos(segs);
  mRing = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 }), CAP.ring);
  // chevron (two stacked arrow heads) pointing +Z
  const chev = [];
  for (const oy of [0, -0.8]) {
    const s = new THREE.Shape([[-1, -0.2], [0, 0.8], [1, -0.2], [1, -0.62], [0, 0.38], [-1, -0.62]].map(p => new THREE.Vector2(p[0], p[1] + oy)));
    const g = new THREE.ShapeGeometry(s); g.rotateX(Math.PI / 2); chev.push(g.toNonIndexed());
  }
  const cg = mergeGeos(chev); cg.scale(0.75, 0.75, 0.75);
  mChev = new THREE.Mesh(cg, new THREE.MeshBasicMaterial({ color: new THREE.Color(COL.next).multiplyScalar(2.2), transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  // ghost: fresnel hologram
  ghostMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x3fdcff) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vW;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 v = normalize(cameraPosition - vW); float f = 1.0 - abs(dot(normalize(vN), v));
        float scan = 0.75 + 0.25 * step(0.5, fract(vW.y * 9.0 - uTime * 1.5));
        float a = (0.035 + pow(f, 1.8) * 1.25) * scan * uOpacity; gl_FragColor = vec4(uColor * a * 1.5, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  mGhost = new THREE.Mesh(ghostGeometry(), ghostMat);
  const all = [mFrame, mPole, mBanner, mRing, mChev, mGhost];
  for (const m of all) { m.frustumCulled = false; m.visible = false; m.castShadow = false; m.receiveShadow = false; m.name = 'activities'; G.scene.add(m); }
  for (const m of [mPole, mBanner, mRing, mChev, mGhost]) m.userData.noMirror = true;
  mRing.layers.set(LAYER.FX); mChev.layers.set(LAYER.FX);
  mRing.renderOrder = 940; mBanner.renderOrder = 941; mChev.renderOrder = 960; mGhost.renderOrder = 958;
  for (const m of [mFrame, mPole, mBanner, mRing]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); if (m !== mPole) m.setColorAt(0, _c.setHex(0xffffff)); m.count = 0; }
  // speed-camera poles are solid
  for (const T of TRAPS) addCircle(T.px, T.pz, 0.2, 5, 'trap');
}

// ───────────────────────── DOM ─────────────────────────
const F_LAT = '"Jost","Avenir Next","Futura","Segoe UI",system-ui,sans-serif';
const F_JP = '"Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
const F_MIN = '"Shippori Mincho","Hiragino Mincho ProN","Noto Serif CJK JP","Noto Serif JP","Yu Mincho",serif';
const F_BRUSH = '"Yuji Syuku","Shippori Mincho","Hiragino Mincho ProN","Noto Serif JP","Yu Mincho",serif';
const CSS = `
.ya{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .6s;font-family:${F_LAT};color:#eef1f8;text-shadow:0 1px 3px rgba(0,0,0,.6)}
.ya.on{opacity:1}
.ya.paused .ya-h,body.photo .ya{visibility:hidden}
.ya .jp{font-family:${F_JP}}
.ya-run{position:absolute;top:178px;right:28px;display:flex;flex-direction:row-reverse;gap:12px;padding:6px 0 10px 34px;min-width:240px;text-align:right;background:linear-gradient(270deg,rgba(5,6,10,.6),rgba(5,6,10,.32) 70%,transparent);opacity:0;transform:translateX(10px);transition:opacity .4s,transform .4s}
.ya-run.on{opacity:1;transform:none}
.ya-run .tag{writing-mode:vertical-rl;font-family:${F_JP};font-size:12px;letter-spacing:.35em;color:var(--cy,#62f0ff);border-left:1px solid currentColor;padding-left:6px;box-shadow:-1px 0 6px -2px currentColor}
.ya-run.pursuit .tag{color:#8fb0ff}.ya-run.demae .tag{color:#ffb070}
.ya-run .tt{font-size:12px;letter-spacing:.28em;text-transform:uppercase;color:rgba(255,255,255,.66);margin-top:2px}
.ya-run .tt .jp{letter-spacing:.14em;margin-right:8px;color:#fff;font-size:13px}
.ya-run .meta{justify-content:flex-end}
.ya-run .big{font-size:42px;font-weight:300;font-variant-numeric:tabular-nums;line-height:1.05;margin-top:2px;letter-spacing:.02em}
.ya-run .meta{display:flex;gap:16px;margin-top:4px;font-size:14px;letter-spacing:.1em;font-variant-numeric:tabular-nums;color:var(--cy,#62f0ff)}
.ya-run .meta .up{color:#ff8a80}.ya-run .meta .dn{color:#8dffb8}.ya-run .meta .gold{color:#ffd77a}
.ya-run .warn{color:#ff8170;font-size:13px;letter-spacing:.14em;margin-top:4px;min-height:16px}
.ya-cd{position:absolute;left:50%;top:38%;font-family:${F_MIN};font-weight:600;font-size:150px;line-height:1;color:#fff;text-shadow:0 0 30px rgba(98,240,255,.7),0 4px 14px rgba(0,0,0,.6);opacity:0;transform:translate(-50%,-50%)}
.ya-cd.on{animation:yaCd .95s ease-out forwards}
.ya-cd.go{color:#ffc46b;text-shadow:0 0 34px rgba(255,170,60,.85),0 4px 14px rgba(0,0,0,.6);font-size:120px;letter-spacing:.1em}
@keyframes yaCd{0%{opacity:0;transform:translate(-50%,-50%) scale(1.6)}14%{opacity:1;transform:translate(-50%,-50%) scale(1)}78%{opacity:1}100%{opacity:0;transform:translate(-50%,-50%) scale(.92)}}
.ya-res{position:absolute;left:50%;top:44%;display:flex;transform:translate(calc(-50% + 50px),-50%);opacity:0;transition:transform .7s cubic-bezier(.2,.9,.25,1),opacity .5s}
.ya-res.on{transform:translate(-50%,-50%);opacity:1}
.ya-res .s{background:linear-gradient(180deg,#14100e,#0b0a0c);border:1px solid rgba(255,255,255,.12);padding:20px 16px;position:relative;box-shadow:0 10px 40px rgba(0,0,0,.6)}
.ya-res .s::after{content:"";position:absolute;inset:6px;border:1px solid rgba(255,255,255,.08)}
.ya-res .s .k{font-family:${F_BRUSH};font-size:84px;line-height:1.05;color:#fff}
.ya-res.gold .k{color:#ffd77a;text-shadow:0 0 24px rgba(255,200,90,.7)}
.ya-res.silver .k{color:#e8eef8;text-shadow:0 0 22px rgba(200,220,255,.6)}
.ya-res.bronze .k{color:#e8a274;text-shadow:0 0 22px rgba(230,140,80,.55)}
.ya-res.fail .k{color:#ff6a58;text-shadow:0 0 22px rgba(255,60,40,.55)}
.ya-res .info{padding:20px 24px;display:flex;flex-direction:column;justify-content:flex-end;min-width:290px;max-width:360px;background:linear-gradient(90deg,rgba(6,8,14,.78),rgba(6,8,14,.45))}
.ya-res .h{font-size:12px;letter-spacing:.42em;text-transform:uppercase;opacity:.7}
.ya-res .t{font-size:22px;letter-spacing:.08em;margin-top:6px}
.ya-res .x{font-size:15px;opacity:.85;margin-top:6px;line-height:1.5;font-variant-numeric:tabular-nums}
.ya-res .x b{font-weight:500;color:#ffd77a}
.ya-res .rw{font-size:32px;font-weight:300;color:#8dffb8;margin-top:8px;font-variant-numeric:tabular-nums}
.ya-drift{position:absolute;left:50%;top:14%;transform:translateX(-50%);text-align:center;opacity:0;transition:opacity .3s;min-width:300px}
.ya-drift.on{opacity:1}
.ya-drift .lb{font-size:12px;letter-spacing:.35em;text-transform:uppercase;color:#ff9ccf}
.ya-drift .lb .jp{letter-spacing:.2em;margin-right:10px;color:#ff4fa8;text-shadow:0 0 8px rgba(255,79,168,.8);font-size:14px}
.ya-drift .sc{font-size:60px;font-weight:300;font-variant-numeric:tabular-nums;line-height:1.05;margin-top:2px}
.ya-drift .cb{font-size:26px;color:#ff4fa8;text-shadow:0 0 12px rgba(255,79,168,.9);margin-left:12px;vertical-align:.6em}
.ya-drift .bar{width:240px;height:3px;margin:6px auto 0;background:rgba(255,255,255,.14);position:relative;overflow:hidden}
.ya-drift .bar b{position:absolute;left:0;top:0;bottom:0;width:100%;background:#ff4fa8;box-shadow:0 0 8px rgba(255,79,168,.9);transform-origin:left;transform:scaleX(0)}
.ya-drift .md{font-size:12px;letter-spacing:.2em;margin-top:6px;opacity:.8;font-variant-numeric:tabular-nums}
.ya-drift .st{font-size:14px;letter-spacing:.2em;margin-top:4px;color:#ffd77a;min-height:18px}
.ya-trap{position:absolute;left:50%;top:24%;transform:translateX(-50%);text-align:center;opacity:0;transition:opacity .8s}
.ya-trap.on{opacity:1;transition:none}
.ya-trap .n{font-size:12px;letter-spacing:.35em;text-transform:uppercase;color:#ffc46b}
.ya-trap .n .jp{letter-spacing:.2em;margin-right:10px;font-size:14px;color:#fff}
.ya-trap .v{font-size:112px;font-weight:200;line-height:.95;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.ya-trap .v small{font-size:18px;letter-spacing:.3em;font-weight:400;margin-left:8px;opacity:.75}
.ya-trap .b{font-size:13px;letter-spacing:.14em;opacity:.8;margin-top:2px}
.ya-trap .b em{font-style:normal;color:#8dffb8}
.ya-flash{position:absolute;inset:0;background:#fff;opacity:0}
.ya-flash.on{animation:yaFlash .75s ease-out forwards}
@keyframes yaFlash{0%{opacity:.9}100%{opacity:0}}
.ya-prompt{position:absolute;left:50%;bottom:198px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;font-size:15px;letter-spacing:.05em;opacity:0;transition:opacity .25s;white-space:nowrap;padding:7px 22px;background:linear-gradient(90deg,transparent,rgba(5,6,10,.6) 14%,rgba(5,6,10,.6) 86%,transparent)}
.ya-prompt.on{opacity:1}
.ya-prompt kbd{font-family:${F_LAT};font-size:13px;min-width:26px;height:26px;padding:0 6px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.75);border-radius:4px;box-shadow:0 0 8px -2px rgba(255,255,255,.6)}
.ya-prompt .jp{color:#ffc46b}.ya-prompt small{opacity:.7;font-size:13px;letter-spacing:.08em}
.ya-panel{position:absolute;z-index:30;left:50%;top:50%;transform:translate(-50%,-50%);width:min(880px,calc(100vw - 60px));max-height:84vh;display:none;flex-direction:column;background:rgba(6,8,14,.92);border-top:1px solid rgba(98,240,255,.65);box-shadow:0 20px 70px rgba(0,0,0,.7);pointer-events:auto;backdrop-filter:blur(4px);text-shadow:none}
.ya-panel.on{display:flex}
.ya-panel .hd{display:flex;align-items:baseline;gap:16px;padding:18px 28px 10px}
.ya-panel .hd .k{font-family:${F_BRUSH};font-size:36px;line-height:1;color:#62f0ff;text-shadow:0 0 14px rgba(98,240,255,.5)}
.ya-panel .hd .t{font-size:13px;letter-spacing:.42em;text-transform:uppercase;opacity:.85}
.ya-panel .hd .c{margin-left:auto;font-size:15px;letter-spacing:.1em;color:#ffc46b;font-variant-numeric:tabular-nums}
.ya-panel .bd{overflow:auto;padding:0 28px 6px}
.ya-panel .ls{display:grid;grid-template-columns:1fr 1fr;gap:0 26px}
.ya-panel .row{display:grid;grid-template-columns:18px 1fr auto;gap:2px 10px;padding:8px 0 9px;border-bottom:1px solid rgba(255,255,255,.08)}
.ya-panel .row .m{grid-row:span 3;width:11px;height:11px;border:1px solid rgba(255,255,255,.55);border-radius:50%;margin-top:5px}
.ya-panel .row.done .m{background:#ffc46b;border-color:#ffc46b;box-shadow:0 0 8px #ffc46b}
.ya-panel .row .tt{font-size:15px}.ya-panel .row .tt .jp{font-size:12px;opacity:.6;margin-left:8px}
.ya-panel .row .rw{font-size:13px;color:#8dffb8;font-variant-numeric:tabular-nums}
.ya-panel .row.done .rw{color:rgba(255,255,255,.4)}
.ya-panel .row .ds{grid-column:2/4;font-size:12px;opacity:.68;line-height:1.35}
.ya-panel .row .pg{grid-column:2/4;display:flex;align-items:center;gap:10px;font-size:11px;opacity:.85;font-variant-numeric:tabular-nums;margin-top:3px}
.ya-panel .row .pg i{flex:1;height:2px;background:rgba(255,255,255,.14);position:relative}
.ya-panel .row .pg i b{position:absolute;left:0;top:0;bottom:0;background:#62f0ff;box-shadow:0 0 6px rgba(98,240,255,.7)}
.ya-panel .row.done .pg i b{background:#ffc46b;box-shadow:none}
.ya-panel h4{margin:16px 0 6px;font-weight:400;font-size:12px;letter-spacing:.4em;text-transform:uppercase;opacity:.7}
.ya-panel h4 .jp{letter-spacing:.2em;margin-right:10px}
.ya-panel .rec{display:grid;grid-template-columns:repeat(4,1fr);gap:8px 14px;font-size:13px;font-variant-numeric:tabular-nums}
.ya-panel .rec div{padding:7px 10px;background:rgba(255,255,255,.04);border-left:2px solid rgba(98,240,255,.5)}
.ya-panel .rec div span{display:block;font-size:11px;letter-spacing:.14em;opacity:.65;margin-bottom:2px}
.ya-panel .rec .g{color:#ffd77a}.ya-panel .rec .s{color:#e8eef8}.ya-panel .rec .b{color:#e8a274}
.ya-panel .ft{display:flex;align-items:center;gap:14px;padding:12px 28px 16px;font-size:12px;letter-spacing:.12em;opacity:.8}
.ya-panel .ft kbd{font-family:${F_LAT};font-size:11px;min-width:22px;height:22px;padding:0 5px;display:inline-grid;place-items:center;border:1px solid #62f0ff;border-radius:3px;margin-right:4px}
.ya-panel .ft button{margin-left:auto;background:none;color:#eef1f8;border:1px solid rgba(255,255,255,.4);padding:6px 18px;letter-spacing:.24em;font-size:11px;cursor:pointer;pointer-events:auto}
.ya-panel .ft button:hover{border-color:#62f0ff;color:#62f0ff}
`;
const E = {};
function el(tag, cls, parent, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; if (parent) parent.appendChild(e); return e; }
function txt(e, v) { if (!e) return; v = v == null ? '' : String(v); if (e._t !== v) { e._t = v; e.textContent = v; } }
function htm(e, v) { if (!e) return; if (e._h !== v) { e._h = v; e.innerHTML = v; } }
function on(e, flag, cls = 'on') { if (!e) return; flag = !!flag; const k = '_c_' + cls; if (e[k] !== flag) { e[k] = flag; e.classList.toggle(cls, flag); } }
function pulse(e, cls = 'on') { if (!e) return; e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); e['_c_' + cls] = true; }

function buildDom() {
  const host = G.ui || document.body;
  if (!document.getElementById('ya-style')) { const st = document.createElement('style'); st.id = 'ya-style'; st.textContent = CSS; document.head.appendChild(st); }
  E.root = el('div', 'ya', host);
  E.run = el('div', 'ya-run ya-h', E.root, '<div class="tag"></div><div class="body"><div class="tt"></div><div class="big"></div><div class="meta"></div><div class="warn"></div></div>');
  E.runTag = E.run.querySelector('.tag'); E.runTT = E.run.querySelector('.tt'); E.runBig = E.run.querySelector('.big'); E.runMeta = E.run.querySelector('.meta'); E.runWarn = E.run.querySelector('.warn');
  E.cd = el('div', 'ya-cd ya-h', E.root);
  E.res = el('div', 'ya-res ya-h', E.root, '<div class="s"><div class="k"></div></div><div class="info"><div class="h"></div><div class="t"></div><div class="x"></div><div class="rw"></div></div>');
  E.resK = E.res.querySelector('.k'); E.resH = E.res.querySelector('.h'); E.resT = E.res.querySelector('.t'); E.resX = E.res.querySelector('.x'); E.resRw = E.res.querySelector('.rw');
  E.drift = el('div', 'ya-drift ya-h', E.root, '<div class="lb"></div><div><span class="sc">0</span><span class="cb"></span></div><div class="bar"><b></b></div><div class="md"></div><div class="st"></div>');
  E.dLb = E.drift.querySelector('.lb'); E.dSc = E.drift.querySelector('.sc'); E.dCb = E.drift.querySelector('.cb'); E.dBar = E.drift.querySelector('.bar b'); E.dMd = E.drift.querySelector('.md'); E.dSt = E.drift.querySelector('.st');
  E.flash = el('div', 'ya-flash ya-h', E.root);
  E.trap = el('div', 'ya-trap ya-h', E.root, '<div class="n"></div><div class="v"></div><div class="b"></div>');
  E.tN = E.trap.querySelector('.n'); E.tV = E.trap.querySelector('.v'); E.tB = E.trap.querySelector('.b');
  E.prompt = el('div', 'ya-prompt ya-h', E.root);
  E.panel = el('div', 'ya-panel', E.root);
  E.panel.addEventListener('click', ev => { if (ev.target && ev.target.dataset && ev.target.dataset.close) closePanel(); });
}

// result slab
let resT = 0, trapShowT = 0;
function showResult(medalIdx, head, title, lines, pay, fail = false) {
  const md = MEDAL[medalIdx] || MEDAL[0];
  txt(E.resK, fail ? '失' : md.k);
  E.res.className = 'ya-res ya-h ' + (fail ? 'fail' : md.cls); E.res._c_on = false;
  txt(E.resH, head); htm(E.resT, title); htm(E.resX, lines); txt(E.resRw, pay > 0 ? '+' + yen(pay) : '');
  on(E.res, true); resT = fail ? 3.5 : 5.5;
}

// ───────────────────────── challenge panel ─────────────────────────
let panelOpen = false, pendingClear = false, panelT = 0;
export function openChallenges() {
  if (panelOpen) return true;
  if (G.mode !== 'play' || (G.modal && G.modal !== 'challenges')) return false;
  if (act && (act.kind === 'trial' || act.kind === 'drift')) { G.toast('挑戦一覧 Challenges', 'Finish the run first.', 1800); return false; }
  panelOpen = true; G.modal = 'challenges'; pendingClear = false;
  renderPanel(); on(E.panel, true); G.emit('ui', { type: 'open' });
  return true;
}
export function closeChallenges() { closePanel(); }
function closePanel() {
  if (!panelOpen) return;
  panelOpen = false; on(E.panel, false); pendingClear = true; G.emit('ui', { type: 'close' });
}
function renderPanel() {
  refreshGoals();
  const list = CH.filter(c => !c.need || c.need());
  let done = 0, h = '';
  for (const c of list) {
    let v = 0; try { v = c.v(); } catch (_) { /* */ }
    const ok = !!S.ch[c.id]; if (ok) done++;
    const pv = ok ? c.goal : Math.min(v, c.goal), fr = clamp(pv / c.goal, 0, 1);
    const pt = c.goal === 1 ? (ok ? 'DONE 達成' : '—') : `${c.goal < 20 && c.unit === 'm' ? pv.toFixed(1) : Math.floor(pv).toLocaleString('en-US')} / ${c.goal.toLocaleString('en-US')}${c.unit ? ' ' + c.unit : ''}`;
    h += `<div class="row${ok ? ' done' : ''}"><i class="m"></i><div class="tt">${c.t}<span class="jp">${c.jp}</span></div><div class="rw">${yen(c.reward)}</div>`
      + `<div class="ds">${c.d}</div><div class="pg"><i><b style="width:${(fr * 100).toFixed(1)}%"></b></i><span>${pt}</span></div></div>`;
  }
  let rec = '';
  ROUTES.forEach((R, i) => {
    const b = S.best[i], m = S.medal[i];
    rec += `<div><span class="jp">${R.jp} · ${R.name}</span>${b ? fmt(b) : '—'} <em class="${['', 'b', 's', 'g'][m]}" style="font-style:normal">${m ? MEDAL[m].k : ''}</em><br><small style="opacity:.55">gold ${fmt(R.par[2])}</small></div>`;
  });
  DRIFT_ZONES.forEach((Z, i) => { const s = S.drift[i], m = s >= Z.medals[2] ? 3 : s >= Z.medals[1] ? 2 : s >= Z.medals[0] ? 1 : 0; rec += `<div style="border-color:rgba(255,79,168,.6)"><span class="jp">${Z.jp} · drift</span>${s ? Math.floor(s).toLocaleString('en-US') : '—'} <em class="${['', 'b', 's', 'g'][m]}" style="font-style:normal">${m ? MEDAL[m].k : ''}</em></div>`; });
  rec += `<div style="border-color:rgba(143,176,255,.7)"><span class="jp">追跡 · pursuit</span>${S.pursuitBest ? fmt(S.pursuitBest) : '—'}</div>`;
  if (hasScooter()) rec += `<div style="border-color:rgba(255,154,60,.7)"><span class="jp">出前 · demae</span>${S.demaeBest || '—'}</div>`;
  let traps = '';
  TRAPS.forEach((T, i) => { traps += `<div style="border-color:rgba(255,196,107,.6)"><span class="jp">${T.jp}</span>${S.trap[i] ? S.trap[i] + ' km/h' : '—'}</div>`; });
  htm(E.panel, `<div class="hd"><div class="k">挑戦</div><div class="t">Challenges &amp; records</div><div class="c">${done} / ${list.length}</div></div>`
    + `<div class="bd"><div class="ls">${h}</div><h4><span class="jp">記録</span>Records</h4><div class="rec">${rec}</div>`
    + `<h4><span class="jp">速度計測</span>Speed cameras</h4><div class="rec" style="grid-template-columns:repeat(6,1fr)">${traps}</div></div>`
    + `<div class="ft"><span><kbd>K</kbd><kbd>Esc</kbd><kbd>Q</kbd> close</span><span style="opacity:.7">Time Attack gates, drift zones and cameras are on the map</span><button data-close="1">CLOSE 閉じる</button></div>`);
}

// ───────────────────────── activity state ─────────────────────────
let act = null;          // the running activity, or null
let startCool = 0;       // seconds before a start prompt may fire again
let driftCool = 0;
let promptKind = '', promptIdx = -1;
const AI = { kind: '', id: '', label: '', time: 0, score: 0 }; // shared info object for getActive()

/** True while an activity (time attack, drift run, pursuit, demae rush) is running. */
export function isBusy() { return !!act; }
/** The running activity as a shared object {kind, id, label, time, score}, or null. */
export function getActive() {
  if (!act) return null;
  AI.kind = act.kind; AI.id = act.id; AI.label = act.label; AI.time = act.t || 0; AI.score = act.score || act.n || 0;
  return AI;
}
/** Abort whatever is running (no pay). */
export function abort(reason = 'Cancelled') { if (act) failAct(reason); }

// ── TIME ATTACK ──
const GHOST_MAX = 6000;
const rec = new Float32Array(GHOST_MAX * 3);
/** Start a time attack on route i (0..3) in vehicle v (default: the one the player drives). Returns true when started. */
export function startTrial(i, v) {
  const R = ROUTES[i]; v = v || (G.player && G.player.inVehicle);
  if (!R || !v || act) return false;
  const hx = R.s.x - R.s.dx * 5, hz = R.s.z - R.s.dz * 5;
  v.setPose(hx, hz, R.s.yaw);
  act = { kind: 'trial', id: R.id, label: R.name, r: i, R, v, phase: 'count', cd: 3.6, cdShown: 4, hx, hz, t: 0, next: 0, prevAlong: NaN, minD: 1e9, progT: 0,
    splits: [], recN: 0, recT: 0, lx: hx, lz: hz, deltaT: 0, delta: 0, ghost: S.ghost[i] && S.ghost[i].d ? S.ghost[i].d : null };
  emitAct(R.id, 'trial', 'start', { best: S.best[i] || 0 });
  G.emit('ui', { type: 'select' });
  return true;
}
function trialUpdate(dt, v) {
  const a = act, R = a.R, p = G.player;
  if (p.inVehicle !== a.v || a.v.removed || a.v.dead) return failAct(a.v.dead ? 'Car wrecked' : 'You left the car');
  if (a.phase === 'count') {
    a.v.setPose(a.hx, a.hz, R.s.yaw);
    a.cd -= dt;
    const k = Math.ceil(a.cd);
    if (k !== a.cdShown && k <= 3) {
      a.cdShown = k;
      if (k > 0) { txt(E.cd, String(k)); on(E.cd, false, 'go'); G.emit('ui', { type: 'move' }); }
      else { txt(E.cd, '発進 GO'); on(E.cd, true, 'go'); G.emit('ui', { type: 'win' }); }
      pulse(E.cd);
    }
    if (a.cd <= 0) { a.phase = 'run'; a.t = 0; a.progT = 0; a.minD = 1e9; a.prevAlong = NaN; }
    return;
  }
  a.t += dt;
  // ghost recording, 10 Hz
  while (a.t >= a.recT && a.recN < GHOST_MAX) { const o = a.recN * 3; rec[o] = v.pos.x; rec[o + 1] = v.pos.z; rec[o + 2] = v.yaw; a.recN++; a.recT += 0.1; }
  const g = R.g[a.next];
  const rx = v.pos.x - g.x, rz = v.pos.z - g.z;
  const along = rx * g.dx + rz * g.dz, lat = Math.abs(rx * g.dz - rz * g.dx), d = Math.hypot(rx, rz);
  const crossed = (a.prevAlong < 0 && along >= 0 && lat < g.hw + 3) || d < g.hw * 0.8;
  a.prevAlong = along;
  if (crossed) {
    a.splits.push(a.t);
    const bs = S.splits[a.r];
    if (bs && bs[a.next] != null) { a.delta = a.t - bs[a.next]; a.deltaT = 3; }
    a.next++; a.minD = 1e9; a.progT = 0; a.prevAlong = NaN;
    if (a.next >= R.g.length) return finishTrial();
    emitAct(R.id, 'trial', 'checkpoint', { time: a.t });
    G.emit('ui', { type: 'move' });
    return;
  }
  const moved = dt > 0 ? Math.hypot(v.pos.x - a.lx, v.pos.z - a.lz) / dt : 0; a.lx = v.pos.x; a.lz = v.pos.z;
  if (d < a.minD - 0.5) { a.minD = d; a.progT = 0; } else if (moved > 3) a.progT += dt; // waiting at a light never fails
  if (a.progT > 12) return failAct('Lost the route');
  if (a.deltaT > 0) a.deltaT -= dt;
}
function finishTrial() {
  const a = act, i = a.r, R = a.R, t = a.t;
  const medal = t <= R.par[2] ? 3 : t <= R.par[1] ? 2 : t <= R.par[0] ? 1 : 0;
  const prevBest = S.best[i], record = !prevBest || t < prevBest;
  let pay;
  if (medal > S.paid[i]) { pay = MEDAL_PAY[medal - 1] - (S.paid[i] ? MEDAL_PAY[S.paid[i] - 1] : 0); S.paid[i] = medal; }
  else pay = Math.max(300, Math.round((medal ? MEDAL_PAY[medal - 1] : 3000) * 0.1 / 100) * 100);
  if (record) {
    S.best[i] = t; S.splits[i] = a.splits.slice();
    if (a.recN > 1 && a.recN < GHOST_MAX) {
      const d = new Array(a.recN * 3);
      for (let k = 0; k < a.recN; k++) { const o = k * 3; d[o] = Math.round(rec[o] * 10); d[o + 1] = Math.round(rec[o + 1] * 10); d[o + 2] = Math.round(angleDiff(0, rec[o + 2]) * 1000); }
      S.ghost[i] = { t, d };
    }
  }
  if (medal > S.medal[i]) S.medal[i] = medal;
  save();
  G.addMoney(pay, 'Time Attack');
  const lines = `<b>${fmt(t)}</b>` + (record ? (prevBest ? ` · new record (−${(prevBest - t).toFixed(2)} s)` : ' · first record') : ` · best ${fmt(prevBest)}`)
    + `<br><span style="opacity:.7">gold ${fmt(R.par[2])} · silver ${fmt(R.par[1])} · bronze ${fmt(R.par[0])}</span>`;
  showResult(medal, 'TIME ATTACK · ' + (medal ? MEDAL[medal].en : 'FINISHED'), `<span class="jp">${R.jp}</span>  ${R.name}`, lines, pay);
  G.emit('ui', { type: 'win' });
  emitAct(R.id, 'trial', 'finish', { time: t, best: S.best[i], medal });
  if (record) emitAct(R.id, 'trial', 'record', { time: t, best: t, medal });
  act = null; startCool = 4;
  checkChallenges();
}

// ── DRIFT ──
function startDrift(zi, v) {
  const Z = DRIFT_ZONES[zi];
  act = { kind: 'drift', id: Z.id, label: Z.name, z: zi, Z, v, score: 0, comboT: 0, graceT: 9, idleT: 0, t: 0, ang: 0, combo: 1, spin: 0 };
  emitAct(Z.id, 'drift', 'start', { best: S.drift[zi] });
}
function driftUpdate(dt, v) {
  const a = act, Z = a.Z, p = G.player;
  if (p.inVehicle !== a.v || a.v.removed) return bankDrift('Left the car');
  const dz = Math.hypot(v.pos.x - Z.x, v.pos.z - Z.z);
  if (dz > Z.r + 1) return bankDrift('Left the zone');
  a.t += dt;
  const sp = vSpeed(v), fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  const fwd = v.vel.x * fx + v.vel.z * fz, side = Math.abs(v.vel.x * fz - v.vel.z * fx); // forward / sideways speed (m/s)
  const ang = sp > 1.5 ? Math.acos(clamp(fwd / sp, -1, 1)) * 57.2958 : 0;
  a.ang = damp(a.ang, side, 10, dt);
  if (ang > 105 && sp > 4) { a.spin += dt; if (a.spin > 0.3) return bankDrift('Spun out'); } else a.spin = 0;
  const sliding = fwd > 7 && side > 1.8 && ang < 100;
  if (sliding) {
    a.comboT += dt; a.graceT = 0; a.idleT = 0;
    a.combo = Math.min(5, 1 + Math.floor(a.comboT / 2.5));
    a.score += Math.min(side, 9) * Math.min(fwd, 50) * 3 * a.combo * dt;
  } else {
    a.graceT += dt; a.idleT += dt;
    if (a.graceT > 1.8) { a.comboT = 0; a.combo = 1; }
    if (a.score > 0 && a.idleT > 8) return bankDrift('Time');
  }
}
function bankDrift(why) {
  const a = act, i = a.z, Z = a.Z, sc = Math.floor(a.score);
  act = null; driftCool = 3;
  if (sc < 50) { on(E.drift, false); emitAct(Z.id, 'drift', 'fail', { score: sc }); return; }
  const medal = sc >= Z.medals[2] ? 3 : sc >= Z.medals[1] ? 2 : sc >= Z.medals[0] ? 1 : 0;
  const record = sc > S.drift[i];
  if (record) S.drift[i] = sc;
  let pay;
  if (medal > S.driftPaid[i]) { pay = DRIFT_PAY[medal - 1] - (S.driftPaid[i] ? DRIFT_PAY[S.driftPaid[i] - 1] : 0); S.driftPaid[i] = medal; }
  else pay = Math.min(1500, Math.round(sc / 25 / 50) * 50);
  save();
  if (pay > 0) G.addMoney(pay, 'Drift');
  showResult(medal, 'DRIFT · ' + why.toUpperCase(), `<span class="jp">${Z.jp}</span>  ${Z.name}`,
    `<b>${sc.toLocaleString('en-US')}</b> pts` + (record ? ' · new best' : ` · best ${S.drift[i].toLocaleString('en-US')}`)
    + `<br><span style="opacity:.7">gold ${Z.medals[2].toLocaleString('en-US')} · silver ${Z.medals[1].toLocaleString('en-US')} · bronze ${Z.medals[0].toLocaleString('en-US')}</span>`, pay);
  on(E.drift, false);
  G.emit('ui', { type: medal ? 'win' : 'select' });
  emitAct(Z.id, 'drift', 'finish', { score: sc, best: S.drift[i], medal });
  if (record) emitAct(Z.id, 'drift', 'record', { score: sc, best: sc, medal });
  checkChallenges();
}

// ── HOT PURSUIT ──
/** Start a Hot Pursuit (player should be in a vehicle). */
export function startPursuit() {
  if (act) return false;
  act = { kind: 'pursuit', id: 'pursuit', label: 'Hot Pursuit', t: 0, maxHeat: 2, topT: 0, score: 0 };
  if (police.addHeat) police.addHeat(Math.max(0, 2.05 - G.heat), 'Hot Pursuit');
  G.toast('追跡  HOT PURSUIT', `Survive ${fmt(PURSUIT.len).slice(0, 4)} without being caught. The heat keeps rising.`, 3600);
  emitAct('pursuit', 'pursuit', 'start', { best: S.pursuitBest });
  G.emit('ui', { type: 'select' });
  return true;
}
function pursuitBounty(a) { return Math.round((a.t * 60 + a.maxHeat * 1200 + 3000) / 100) * 100; }
function pursuitUpdate(dt) {
  const a = act;
  a.t += dt; a.topT -= dt;
  const target = a.t > 110 ? 5 : a.t > 70 ? 4 : a.t > 30 ? 3 : 2;
  if (a.topT <= 0) { a.topT = 6; if (Math.floor(G.heat) < target && police.addHeat) police.addHeat(target + 0.05 - G.heat, 'Hot Pursuit'); }
  a.maxHeat = Math.max(a.maxHeat, Math.floor(G.heat));
  a.score = pursuitBounty(a);
  if (a.t >= PURSUIT.len) {
    const pay = pursuitBounty(a);
    act = null; startCool = 5;
    if (police.clearHeat) police.clearHeat();
    S.pursuitBest = Math.max(S.pursuitBest, PURSUIT.len); S.st.pursuit = 1; save();
    G.addMoney(pay, 'Hot Pursuit');
    showResult(3, 'HOT PURSUIT · SURVIVED', '<span class="jp">追跡</span>  The night is yours', `Survived <b>${fmt(PURSUIT.len)}</b> · peak heat ${a.maxHeat}`, pay);
    G.emit('ui', { type: 'win' });
    emitAct('pursuit', 'pursuit', 'finish', { time: PURSUIT.len, best: S.pursuitBest, score: pay });
    checkChallenges();
  }
}

// ── DEMAE RUSH ──
const door = { x: 0, z: 0 };
function pickDoor(fx, fz) {
  for (let tries = 0; tries < 80; tries++) {
    const e = EDGES[(Math.random() * EDGES.length) | 0];
    if (e.len < 30) continue;
    const s = 10 + Math.random() * (e.len - 20), side = Math.random() < 0.5 ? 1 : -1;
    const off = e.road.hw + 1.7;
    const x = e.ax + e.dx * s + e.lx * off * side, z = e.az + e.dz * s + e.lz * off * side;
    if (x < BOUND.x0 + 2 || x > BOUND.x1 - 2 || z < BOUND.z0 + 2 || z > BOUND.z1 - 2) continue;
    const d = Math.hypot(x - fx, z - fz);
    if (d < 80 || d > 210) continue;
    if (surfaceAt(x, z) !== 'sidewalk' || isBlocked(x, z, 0.7)) continue;
    door.x = x; door.z = z; return d;
  }
  door.x = DEMAE.x; door.z = DEMAE.z; return 100;
}
/** Start a Demae Rush (spawns a scooter at the ramen stall). Returns false when the scooter type does not exist. */
export function startDemae() {
  if (act || !hasScooter()) return false;
  const v = vehicles.createVehicle('scooter', DEMAE.spawnX, DEMAE.spawnZ, DEMAE.spawnYaw);
  if (!v) return false;
  player.putInVehicle(v);
  const d = pickDoor(DEMAE.x, DEMAE.z);
  act = { kind: 'demae', id: 'demae', label: 'Demae Rush', v, n: 0, left: 30 + d / 10, t: 0, offT: 0 };
  G.toast('出前ラッシュ  DEMAE RUSH', 'Bowls to the doors — every drop adds time.', 3200);
  emitAct('demae', 'demae', 'start', { best: S.demaeBest });
  G.emit('ui', { type: 'select' });
  return true;
}
function demaeUpdate(dt) {
  const a = act, p = G.player;
  a.t += dt; a.left -= dt;
  a.offT = p.inVehicle === a.v ? 0 : a.offT + dt;
  const px = p.pos.x, pz = p.pos.z;
  if (Math.hypot(px - door.x, pz - door.z) < 4.2) {
    a.n++;
    const d = pickDoor(px, pz);
    a.left += 6 + d / 11;
    G.emit('ui', { type: 'buy' });
    emitAct('demae', 'demae', 'checkpoint', { score: a.n, time: a.t });
  }
  if (a.left <= 0 || a.offT > 10 || (a.v.removed && p.inVehicle !== a.v)) {
    const nn = a.n; act = null; startCool = 4;
    const record = nn > S.demaeBest; if (record) S.demaeBest = nn;
    const pay = nn * 700 + (nn >= 10 ? 3000 : 0);
    save(); if (pay) G.addMoney(pay, 'Demae Rush');
    showResult(nn >= 10 ? 3 : nn >= 6 ? 2 : nn >= 3 ? 1 : 0, 'DEMAE RUSH · ' + (a.left <= 0 ? 'TIME' : 'ENDED'), '<span class="jp">出前ラッシュ</span>  Demae Rush',
      `<b>${nn}</b> deliveries` + (record ? ' · new best' : ` · best ${S.demaeBest}`), pay, nn === 0);
    emitAct('demae', 'demae', 'finish', { score: nn, best: S.demaeBest, time: a.t });
    checkChallenges();
  }
}

function failAct(why) {
  const a = act; if (!a) return;
  act = null; startCool = 4;
  if (a.kind === 'drift') { act = a; bankDrift(why); return; }
  if (a.kind === 'pursuit' && police.clearHeat && why === 'Cancelled') police.clearHeat();
  on(E.cd, false);
  const title = a.kind === 'trial' ? `<span class="jp">${a.R.jp}</span>  ${a.R.name}` : a.kind === 'pursuit' ? '<span class="jp">追跡</span>  Hot Pursuit' : '<span class="jp">出前ラッシュ</span>  Demae Rush';
  const x = a.kind === 'pursuit' ? `Lasted <b>${fmt(a.t)}</b>` + (a.t > S.pursuitBest ? ' · longest yet' : '') : a.kind === 'demae' ? `<b>${a.n}</b> deliveries` : (a.t ? `at ${fmt(a.t)}` : '');
  if (a.kind === 'pursuit' && a.t > S.pursuitBest) { S.pursuitBest = a.t; save(); }
  showResult(0, (a.kind === 'trial' ? 'TIME ATTACK' : a.kind === 'pursuit' ? 'HOT PURSUIT' : 'DEMAE RUSH') + ' · ' + why.toUpperCase(), title, x, 0, true);
  G.emit('ui', { type: 'deny' });
  emitAct(a.id, a.kind, 'fail', { time: a.t || 0 });
}

// ───────────────────────── idle: start prompts ─────────────────────────
function idleUpdate(v) {
  const p = G.player, px = p.pos.x, pz = p.pos.z;
  promptKind = ''; promptIdx = -1;
  if (busyElsewhere() || p.dead || p.state === 'busted') return;
  if (startCool > 0) return;
  const sp = vSpeed(v);
  // time attack gates
  for (let i = 0; i < ROUTES.length; i++) {
    const s = ROUTES[i].s, rx = px - s.x, rz = pz - s.z;
    const along = rx * s.dx + rz * s.dz, lat = Math.abs(rx * s.dz - rz * s.dx);
    if (along > -11 && along < 4 && lat < s.hw + 1.5) { promptKind = 'trial'; promptIdx = i; break; }
  }
  if (!promptKind && Math.hypot(px - PURSUIT.x, pz - PURSUIT.z) < PURSUIT.r + 1) promptKind = 'pursuit';
  if (!promptKind && hasScooter() && Math.hypot(px - DEMAE.x, pz - DEMAE.z) < DEMAE.r + 1.2) promptKind = 'demae';
  const hit = G.input && G.input.actHit('accept');
  if (promptKind === 'trial' && v && sp < 4 && G.heat < 1 && hit) startTrial(promptIdx, v);
  else if (promptKind === 'pursuit' && v && sp < 4 && G.heat < 1 && hit) startPursuit();
  else if (promptKind === 'demae' && hit && !v) startDemae();
  // drift zones start by themselves
  if (!act && v && driftCool <= 0) {
    for (let i = 0; i < DRIFT_ZONES.length; i++) {
      const Z = DRIFT_ZONES[i];
      if (Math.hypot(px - Z.x, pz - Z.z) < Z.r && sp > 6 && roadAt(px, pz)) { startDrift(i, v); break; }
    }
  }
}
function promptHtml(v) {
  if (!promptKind || act) return '';
  const sp = vSpeed(v);
  if (promptKind === 'trial') {
    const R = ROUTES[promptIdx], b = S.best[promptIdx];
    const info = `<small>gold ${fmt(R.par[2])}${b ? ' · best ' + fmt(b) : ''}</small>`;
    if (!v) return `<span class="jp">${R.jp}</span> ${R.name} — bring any vehicle into the gate`;
    if (G.heat >= 1) return `<span class="jp">${R.jp}</span> Lose the police first`;
    if (sp >= 4) return `<span class="jp">${R.jp}</span> Stop in the gate to start ${info}`;
    return `<kbd>E</kbd><span class="jp">${R.jp}</span> ${R.name} · Time Attack ${info}`;
  }
  if (promptKind === 'pursuit') {
    if (!v) return '<span class="jp">追跡</span> Hot Pursuit — bring a vehicle';
    if (G.heat >= 1) return '<span class="jp">追跡</span> Hot Pursuit — lose the police first';
    if (sp >= 4) return '<span class="jp">追跡</span> Stop here to start Hot Pursuit';
    return `<kbd>E</kbd><span class="jp">追跡</span> Hot Pursuit · survive ${fmt(PURSUIT.len).slice(0, 4)} <small>${S.pursuitBest ? 'best ' + fmt(S.pursuitBest) : 'police will come for you'}</small>`;
  }
  if (promptKind === 'demae') {
    if (v) return '<span class="jp">出前ラッシュ</span> Demae Rush — on foot, please';
    return `<kbd>E</kbd><span class="jp">出前ラッシュ</span> Demae Rush · scooter deliveries <small>${S.demaeBest ? 'best ' + S.demaeBest : 'beat the clock'}</small>`;
  }
  return '';
}

// ───────────────────────── speed traps ─────────────────────────
let trapIdx = -1;
function trapsUpdate(dt, v) {
  for (const T of TRAPS) { if (T.cool > 0) T.cool -= dt; if (T.led > 0) T.led -= dt; }
  if (!v) { for (const T of TRAPS) T.prev = NaN; return; }
  const x = v.pos.x, z = v.pos.z;
  for (let i = 0; i < TRAPS.length; i++) {
    const T = TRAPS[i];
    const along = T.ns ? z - T.pz : x - T.px, lat = T.ns ? Math.abs(x - T.rc) : Math.abs(z - T.rc);
    if (Math.abs(along) > 60) { T.prev = NaN; continue; }
    if (T.prev === T.prev && (T.prev < 0) !== (along < 0) && lat < T.hw + 2.5 && T.cool <= 0) {
      const kmh = Math.round(vSpeed(v) * 3.6);
      if (kmh >= 30) triggerTrap(i, kmh);
    }
    T.prev = along;
  }
}
function triggerTrap(i, kmh) {
  const T = TRAPS[i]; T.cool = 3; T.led = 0.5;
  const prev = S.trap[i], record = kmh > prev;
  if (record) S.trap[i] = kmh;
  let tier = 0; for (let k = 0; k < 3; k++) if (kmh >= TRAP_TIERS[k]) tier = k + 1;
  let pay = 0;
  if (tier > S.trapPaid[i]) { pay = TRAP_PAY[tier - 1] - (S.trapPaid[i] ? TRAP_PAY[S.trapPaid[i] - 1] : 0); S.trapPaid[i] = tier; }
  S.st.top = Math.max(S.st.top, kmh);
  save();
  if (pay) G.addMoney(pay, 'Speed camera');
  trapIdx = i; trapShowT = 2.6;
  htm(E.tN, `<span class="jp">${T.jp}</span>Speed camera`);
  htm(E.tV, `${kmh}<small>km/h</small>`);
  htm(E.tB, record ? (prev ? `new best · was ${prev}` : 'first flash') + (pay ? ` · <em>+${yen(pay)}</em>` : '') : `best ${prev} km/h`);
  pulse(E.flash); on(E.trap, true);
  G.emit('ui', { type: record ? 'win' : 'move' });
  emitAct(T.id, 'trap', record ? 'record' : 'finish', { score: kmh, best: S.trap[i] });
  checkChallenges();
}

// ───────────────────────── stats for challenges ─────────────────────────
// round 3 jumps: G.player.airborne (player.js) — take-off and landing points of a jump made on foot
const J = { air: false, ok: false, x: 0, z: 0, y: 0 };
function jumpUpdate(v) {
  const p = G.player;
  if (!p || p.airborne === undefined) return;
  if (v || p.state !== 'foot' || p.dead) { J.air = false; J.ok = false; return; }
  const air = !!p.airborne;
  if (air && !J.air) { J.ok = !G.modal; J.x = p.pos.x; J.z = p.pos.z; J.y = p.pos.y; }
  else if (!air && J.air && J.ok) {
    const dist = Math.hypot(p.pos.x - J.x, p.pos.z - J.z), dy = p.pos.y - J.y;
    // a running jump landed at about the take-off height (< 15 m: anything longer was a teleport or a throw)
    if (Math.abs(dy) < 1 && dist < 15 && dist > S.st.jumpM + 0.05) { S.st.jumpM = dist; dirty = true; }
    if (!S.st.roof && p.pos.y - groundY(p.pos.x, p.pos.z) > 0.9 && vehicles.nearestVehicle) {
      const c = vehicles.nearestVehicle(p.pos.x, p.pos.z, 3.2, o => !o.removed && !(o.spec && o.spec.bike));
      if (c) {
        const roofH = (c.spec && (c.spec.roofH || c.spec.hgt)) || 1.4;
        if (p.pos.y - (c.pos.y || 0) > roofH - 0.35) { S.st.roof = 1; dirty = true; checkChallenges(); }
      }
    }
  }
  J.air = air;
}
let nearSeen = -1, statT = 0;
const _v2 = { x: 0, z: 0 };
function statsUpdate(dt, v) {
  if (v) {
    const sp = vSpeed(v), kmh = sp * 3.6;
    if (kmh > S.st.top + 0.5) { S.st.top = Math.floor(kmh); dirty = true; }
    if (sp > 7) {
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      if (v.vel.x * fx + v.vel.z * fz > 7 && Math.abs(v.vel.x * fz - v.vel.z * fx) > 1.8) S.st.driftM += sp * dt;
    }
    if (v.spec && v.spec.bike) S.st.bikeM += sp * dt;
  }
  if (G.fx && G.fx.boost > 0.05) S.st.boostS += dt;
  jumpUpdate(v);
  statT -= dt;
  if (statT <= 0) {
    statT = 0.5;
    const ex = missions.getExtras ? missions.getExtras() : null;
    if (ex && ex.nearT != null) { if (nearSeen >= 0 && ex.nearT > nearSeen + 0.01) { S.st.near++; dirty = true; } nearSeen = ex.nearT; }
    checkChallenges();
  }
}

// ───────────────────────── visuals ─────────────────────────
const NEAR2 = 270 * 270;
function camNear(x, z, d2 = NEAR2) { const c = G.camera.position; const dx = c.x - x, dz = c.z - z; return dx * dx + dz * dz < d2; }
function visualsUpdate(dt, v) {
  n.frame = n.pole = n.banner = n.ring = 0;
  const night = G.env ? 0.55 + 0.45 * G.env.night : 1;
  const idle = !act && !busyElsewhere();
  // speed cameras (always)
  for (let i = 0; i < TRAPS.length; i++) {
    const T = TRAPS[i]; if (!camNear(T.px, T.pz, 200 * 200)) continue;
    const y0 = groundY(T.px, T.pz);
    // arm reaches over the kerb toward the road
    const ax = T.ns ? Math.sign(T.rc - T.px) : 0, az = T.ns ? 0 : Math.sign(T.rc - T.pz);
    inst(mPole, 'pole', T.px, y0 + 2.6, T.pz, 0, 0.16, 5.2, 0.16);
    inst(mPole, 'pole', T.px + ax * 0.8, y0 + 5.1, T.pz + az * 0.8, 0, ax ? 1.7 : 0.1, 0.1, az ? 1.7 : 0.1);
    const hx = T.px + ax * 1.6, hz = T.pz + az * 1.6;
    inst(mPole, 'pole', hx, y0 + 4.85, hz, 0, 0.42, 0.36, 0.42);
    const fl = T.led > 0 ? 6 : 1.4 + 0.6 * (Math.sin(G.time * 3 + i) > 0.7 ? 1 : 0);
    inst(mFrame, 'frame', hx, y0 + 4.6, hz, 0, 0.12, 0.08, 0.12, T.led > 0 ? COL.white : COL.led, fl);
    const yaw = T.ns ? 0 : Math.PI / 2;
    banner(T.px, y0 + 3.3, T.pz, yaw, 1.7, CELL.trap, COL.white, 1.0);
  }
  // drift zones: exits + floating sign
  if ((idle || (act && act.kind === 'drift'))) {
    for (let i = 0; i < DRIFT_ZONES.length; i++) {
      const Z = DRIFT_ZONES[i]; if (!camNear(Z.x, Z.z, 300 * 300)) continue;
      const live = act && act.kind === 'drift' && act.z === i;
      if (act && !live) continue;
      const k = (live ? 2.2 : 1.5) * night;
      for (const e of Z.ex) {
        const lx = Math.cos(e.yaw), lz = -Math.sin(e.yaw), off = e.hw + 0.5;
        inst(mFrame, 'frame', e.x, 0.03, e.z, e.yaw, e.hw * 2, 0.04, 0.5, COL.drift, k * 0.6);
        inst(mFrame, 'frame', e.x + lx * off, 0.15 + 0.6, e.z + lz * off, e.yaw, 0.22, 1.2, 0.22, COL.drift, k);
        inst(mFrame, 'frame', e.x - lx * off, 0.15 + 0.6, e.z - lz * off, e.yaw, 0.22, 1.2, 0.22, COL.drift, k);
      }
      const yaw = Math.atan2(G.camera.position.x - Z.x, G.camera.position.z - Z.z);
      banner(Z.x, 10.5, Z.z, yaw + Math.PI, 7, CELL.zone0 + i, COL.drift, 1.5 * night, false);
    }
  }
  // start gates
  if (idle) {
    for (let i = 0; i < ROUTES.length; i++) {
      const R = ROUTES[i]; if (!camNear(R.s.x, R.s.z)) continue;
      gate(R.s, COL.start, 2.0 * night, CELL.route0 + i, 1.5);
    }
    if (camNear(PURSUIT.x, PURSUIT.z)) beacon(PURSUIT.x, PURSUIT.z, PURSUIT.r, COL.pursuit, CELL.pursuit, 1.8);
    if (hasScooter() && camNear(DEMAE.x, DEMAE.z)) beacon(DEMAE.x, DEMAE.z, DEMAE.r, COL.demae, CELL.demae, 1.8);
  }
  // running time attack: next gate bright, the one after dim
  let chev = false, cx = 0, cz = 0;
  if (act && act.kind === 'trial') {
    const R = act.R, k = act.next;
    if (act.phase === 'count') gate(R.s, COL.start, 2.2, CELL.route0 + act.r, 1.5);
    const g = R.g[k];
    if (g) {
      const last = k === R.g.length - 1, pul = 2.4 + Math.sin(G.time * 6) * 0.5;
      gate(g, last ? COL.goal : COL.next, pul, last ? CELL.goal : CELL.check, 1.7);
      const g2 = R.g[k + 1];
      if (g2) gate(g2, k + 1 === R.g.length - 1 ? COL.goal : COL.next, 0.55, null, 0);
      chev = act.phase === 'run'; cx = g.x; cz = g.z;
    }
  }
  if (act && act.kind === 'demae') {
    beacon(door.x, door.z, 2.2, COL.demae, CELL.deliver, 2.2);
    chev = true; cx = door.x; cz = door.z;
  }
  // chevron above the car / player
  if (chev) {
    const p = G.player, base = v ? v.pos : p.pos;
    const yaw = Math.atan2(cx - base.x, cz - base.z);
    mChev.position.set(base.x, base.y + (v ? 3.1 : 2.6) + Math.sin(G.time * 4) * 0.12, base.z);
    mChev.rotation.set(0, yaw, 0);
    mChev.material.color.setHex(act.kind === 'demae' ? COL.demae : (act.next === act.R.g.length - 1 ? COL.goal : COL.next)).multiplyScalar(2.2);
    mChev.visible = true;
  } else mChev.visible = false;
  // ghost
  let gv = false;
  if (act && act.kind === 'trial' && act.ghost) {
    const d = act.ghost, N = d.length / 3, k = (act.phase === 'run' ? act.t : 0) * 10, i = Math.floor(k), f = k - i;
    if (i < N - 1) {
      const o = i * 3, x = (d[o] + (d[o + 3] - d[o]) * f) / 10, z = (d[o + 1] + (d[o + 4] - d[o + 1]) * f) / 10;
      const y0 = d[o + 2] / 1000, y1 = d[o + 5] / 1000, yaw = y0 + angleDiff(y0, y1) * f;
      if (camNear(x, z, 320 * 320)) {
        mGhost.position.set(x, groundY(x, z) + 0.02, z); mGhost.rotation.set(0, yaw, 0);
        const pd = v ? Math.hypot(v.pos.x - x, v.pos.z - z) : 99;
        ghostMat.uniforms.uOpacity.value = clamp((pd - 2) / 6, 0.15, 1) * (act.phase === 'run' ? 1 : 0.6);
        ghostMat.uniforms.uTime.value = G.time;
        gv = true;
      }
    }
  }
  mGhost.visible = gv;
  for (const k of ['frame', 'pole', 'banner', 'ring']) {
    const m = k === 'frame' ? mFrame : k === 'pole' ? mPole : k === 'banner' ? mBanner : mRing;
    m.count = n[k]; m.visible = n[k] > 0;
    if (n[k]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }
  if (n.banner) aCell.needsUpdate = true;
}

// ───────────────────────── DOM per frame ─────────────────────────
let domTick = 0;
function domUpdate(dt, v) {
  if (resT > 0) { resT -= dt; if (resT <= 0) on(E.res, false); }
  if (trapShowT > 0) { trapShowT -= dt; if (trapShowT <= 0) on(E.trap, false); }
  if (domTick % 4 === 0) htm(E.prompt, promptHtml(v));
  on(E.prompt, !!promptKind && !act && startCool <= 0 && !busyElsewhere());
  domTick++;
  const a = act;
  // run panel
  const showRun = !!a && a.kind !== 'drift';
  on(E.run, showRun);
  if (showRun && (domTick % 3 === 0)) {
    if (E.run._kind !== a.kind) { E.run._kind = a.kind; E.run.className = 'ya-run ya-h on ' + a.kind; E.run._c_on = true; }
    if (a.kind === 'trial') {
      const R = a.R;
      txt(E.runTag, 'タイムアタック');
      htm(E.runTT, `<span class="jp">${R.jp}</span>${R.name}`);
      txt(E.runBig, a.phase === 'count' ? fmt(0) : fmt(a.t));
      const best = S.best[a.r];
      let meta = `<span>${Math.min(a.next + 1, R.g.length)} / ${R.g.length}</span>`;
      if (a.deltaT > 0) meta += `<span class="${a.delta > 0 ? 'up' : 'dn'}">${a.delta > 0 ? '+' : '−'}${Math.abs(a.delta).toFixed(2)}</span>`;
      meta += best ? `<span>best ${fmt(best)}</span>` : `<span class="gold">gold ${fmt(R.par[2])}</span>`;
      htm(E.runMeta, meta);
      txt(E.runWarn, a.phase === 'run' && a.progT > 5 ? `Wrong way — next gate · ${Math.ceil(12 - a.progT)}` : (a.ghost ? 'ghost: your best run' : ''));
    } else if (a.kind === 'pursuit') {
      txt(E.runTag, '追跡');
      htm(E.runTT, '<span class="jp">追跡</span>Hot Pursuit');
      txt(E.runBig, fmt(Math.max(0, PURSUIT.len - a.t)));
      htm(E.runMeta, `<span>bounty ${yen(a.score)}</span><span>heat ${Math.floor(G.heat)}</span>`);
      txt(E.runWarn, police.getBustProgress && police.getBustProgress() > 0.05 ? 'They have you — break free!' : '');
    } else if (a.kind === 'demae') {
      txt(E.runTag, '出前');
      htm(E.runTT, '<span class="jp">出前ラッシュ</span>Demae Rush');
      txt(E.runBig, fmt(Math.max(0, a.left)));
      htm(E.runMeta, `<span>${a.n} delivered</span>${S.demaeBest ? `<span>best ${S.demaeBest}</span>` : ''}<span>${Math.round(Math.hypot(G.player.pos.x - door.x, G.player.pos.z - door.z))} m</span>`);
      txt(E.runWarn, a.offT > 0 ? `Back on the scooter · ${Math.ceil(10 - a.offT)}` : '');
    }
  }
  // drift readout
  const showD = !!a && a.kind === 'drift';
  on(E.drift, showD);
  if (showD && domTick % 2 === 0) {
    const Z = a.Z, sc = Math.floor(a.score);
    htm(E.dLb, `<span class="jp">${Z.jp}</span>Drift zone`);
    txt(E.dSc, sc.toLocaleString('en-US'));
    txt(E.dCb, a.combo > 1 ? '×' + a.combo : '');
    E.dBar.style.transform = `scaleX(${clamp((a.ang - 1) / 6, 0, 1).toFixed(3)})`;
    const nx = sc < Z.medals[0] ? 0 : sc < Z.medals[1] ? 1 : sc < Z.medals[2] ? 2 : 3;
    txt(E.dMd, nx < 3 ? `${['bronze 銅', 'silver 銀', 'gold 金'][nx]} at ${Z.medals[nx].toLocaleString('en-US')}` : 'GOLD 金');
    txt(E.dSt, sc === 0 ? 'Slide to score · Space = handbrake' : (S.drift[a.z] ? 'best ' + S.drift[a.z].toLocaleString('en-US') : ''));
  }
}

// ───────────────────────── blips ─────────────────────────
const BL = [];
const BLO = Array.from({ length: 24 }, () => ({ x: 0, z: 0, type: '', label: '' }));
function blips() {
  BL.length = 0; let k = 0;
  const add = (x, z, type, label) => { const o = BLO[k++]; if (!o) return; o.x = x; o.z = z; o.type = type; o.label = label; BL.push(o); };
  if (!ready) return BL;
  if (act && act.kind === 'trial') { const g = act.R.g[act.next]; if (g) add(g.x, g.z, 'target', act.R.gateBlip[act.next]); }
  if (act && act.kind === 'demae') add(door.x, door.z, 'target', 'Delivery 出前');
  for (const R of ROUTES) add(R.s.x, R.s.z, 'trial', R.blip);
  for (const Z of DRIFT_ZONES) add(Z.x, Z.z, 'drift', Z.blip);
  for (const T of TRAPS) add(T.px, T.pz, 'trap', T.blip);
  add(PURSUIT.x, PURSUIT.z, 'pursuit', '追跡 · Hot Pursuit');
  if (hasScooter()) add(DEMAE.x, DEMAE.z, 'job', '出前ラッシュ · Demae Rush');
  return BL;
}

// ───────────────────────── quick start ─────────────────────────
function seat(type, x, z, yaw) {
  const v = vehicles.createVehicle(type, x, z, yaw);
  if (v) player.putInVehicle(v);
  return v;
}
function quickstart(mode) {
  if (!ready || !G.player) return;
  if (mode === 'free') {
    G.sandbox = true;
    G.addMoney(3000000, 'Free roam');
    G.toast('自由行動  FREE ROAM', `${yen(3000000)} in your pocket — try everything.`, 4500);
    return;
  }
  if (mode === 'trial') {
    const R = ROUTES[0];
    const v = seat('sport', R.s.x - R.s.dx * 5, R.s.z - R.s.dz * 5, R.s.yaw);
    if (v) startTrial(0, v);
    return;
  }
  if (mode === 'drift') {
    seat('sport', 5.7, 104, 0);
    G.toast('ドリフト  DRIFT ZONE AHEAD', 'Shiomi Cross, straight on. Slide through it — Space = handbrake.', 4500);
    return;
  }
  if (mode === 'pursuit') {
    const v = seat('sport', PURSUIT.x, PURSUIT.z - 4, PURSUIT.yaw);
    if (v) startPursuit();
  }
}

// ───────────────────────── init / update ─────────────────────────
export function init() {
  load();
  buildMarkers();
  buildDom();
  G.blipSources.push(blips);
  G.on('start', () => on(E.root, true));
  G.on('pause', p => on(E.root, !!p, 'paused'));
  G.on('quickstart', d => { try { quickstart(d && d.mode); } catch (e) { console.warn('[activities] quickstart', e); } });
  G.on('menu', d => { if (d && d.open === 'challenges') openChallenges(); });
  G.on('newgame', () => {
    if (act) { const a = act; act = null; if (a.kind === 'pursuit' && police.clearHeat) police.clearHeat(); }
    S = fresh(); dirty = true; flush(true);
    on(E.drift, false); on(E.run, false); on(E.res, false);
  });
  G.on('busted', () => { if (act) failAct('Busted'); });
  G.on('wasted', () => { if (act) failAct('Wasted'); });
  G.on('crash', d => {
    if (!act || act.kind !== 'drift' || !d) return;
    if ((d.vehicle === act.v || d.other === act.v) && d.impulse > 5) bankDrift('Crashed');
  });
  G.on('heat', d => {
    if (!d) return;
    if (d.level > 0) { if (maxHeatSeen <= 0) crimeHeat = false; maxHeatSeen = Math.max(maxHeatSeen, d.level); }
    else { if (d.reason === 'evaded' && maxHeatSeen >= 3 && !crimeHeat && !(act && act.kind === 'pursuit')) { S.st.escape = 1; save(); } maxHeatSeen = 0; crimeHeat = false; }
  });
  // round 3 (ARCH3: hurting people is never rewarded): a chase that had a crime against a person in it ('crime' from peds.js)
  // does not count for 'Gone Dark'. (police.js reacts to the same event first, so the heat event that opens the chase comes before this)
  G.on('crime', d => { if (d && d.by !== 'other') crimeHeat = true; });
  G.on('room', d => {
    const r = d && d.room; if (!r) return;
    const id = r.id || String(r);
    if (S.st.rooms.indexOf(id) < 0) { S.st.rooms.push(id); save(); }
    if (r.kind === 'skydeck') { S.st.skydeck = 1; save(); }
    if (r.kind === 'towerdeck') { S.st.deckMain = 1; save(); }
    if (r.kind === 'towertop') { S.st.deckTop = 1; save(); }
    checkChallenges();
  });
  G.on('venue', d => {
    if (!d) return;
    const sp = d.spot || {}, kind = sp.kind || '';
    const rk = typeof sp.room === 'string' ? sp.room.split('-')[0] : (sp.room && sp.room.kind) || '';
    if (d.type === 'eat' && (kind === 'ramen-seat' || rk === 'ramen')) S.st.ramen = 1;
    if (d.type === 'buy' && (kind === 'counter' || rk === 'konbini')) S.st.konbini = 1;
    if (d.type === 'win' && kind === 'crane') S.st.crane = 1;
    if (d.type === 'sleep') S.st.sleep = 1;
    if (d.type === 'outfit' || (d.type === 'buy' && kind === 'rack')) S.st.outfit = 1;
    if (d.type === 'tune') S.st.tune = 1;
    // round 3 venues (venues.js): a won heavy-bag round, a karaoke prize, petting a café cat
    if (d.type === 'win' && kind === 'gym-bag') S.st.gymWins++;
    if (d.type === 'win' && kind === 'karaoke') S.st.karaoke = 1;
    if (kind === 'cat' && d.type === 'win') {   // venues.js: 'win' {item: 'cat'} once the cat is petted
       const id = sp.id || ((sp.x || 0).toFixed(1) + ',' + (sp.z || 0).toFixed(1)); if (S.st.catsPet.indexOf(id) < 0) S.st.catsPet.push(id); }
    save(); checkChallenges();
  });
  G.on('photo', () => { S.st.photo = 1; save(); checkChallenges(); });
  ready = true;
}
let maxHeatSeen = 0, crimeHeat = false;

export function update(dt) {
  if (!ready) return;
  if (pendingClear) { if (G.modal === 'challenges') G.modal = null; pendingClear = false; }
  const inp = G.input;
  if (panelOpen) {
    if (inp && (inp.hit('Escape') || inp.actHit('back') || inp.actHit('challenges'))) closePanel();
    else if ((panelT -= dt) <= 0) { panelT = 0.5; renderPanel(); }
  } else if (inp && !G.modal && inp.actHit('challenges')) openChallenges();
  const p = G.player; if (!p) return;
  const v = p.inVehicle || null;
  if (startCool > 0) startCool -= dt;
  if (driftCool > 0) driftCool -= dt;
  statsUpdate(dt, v);
  if (act && act.kind !== 'pursuit' && missions.isBusy && missions.isBusy()) failAct('A job started');
  if (act) {
    if (act.kind === 'trial') trialUpdate(dt, v);
    else if (act.kind === 'drift') driftUpdate(dt, v);
    else if (act.kind === 'pursuit') pursuitUpdate(dt);
    else if (act.kind === 'demae') demaeUpdate(dt);
    promptKind = '';
  } else idleUpdate(v);
  trapsUpdate(dt, v);
  visualsUpdate(dt, v);
  domUpdate(dt, v);
  if (dirty && (saveT -= dt) <= 0) { saveT = 3; flush(); }
}

/** Tests: the live activity object (mutable). */
export function _act() { return act; }
/** Tests / debugging. */
export function _debug() { return { act: act ? { kind: act.kind, id: act.id, phase: act.phase, t: act.t, next: act.next, score: act.score, n: act.n } : null, S, promptKind, promptIdx }; }
