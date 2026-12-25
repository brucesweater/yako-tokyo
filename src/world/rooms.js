// rooms.js — the shell kit for enterable rooms (v2). buildings.js picks the buildings, opens the facades, carves the
// collision and registers every room with layout.addRoom() (room.shell carries the geometry); rooms.init() then builds
// each room's architecture: floor / walls / ceiling, the real shop front (frame, glass, sign fascia, lit OPEN box, mat,
// light spill), the automatic sliding doors, and the ONE interior PointLight. Furnishing modules use the kit below.
//
// ═══════════════════════════════ KIT FOR FURNISHING MODULES (interiors_a.js / interiors_b.js) ═══════════════════════════════
// import * as rooms from './rooms.js';   import { ROOMS, roomById } from './layout.js';
// Rooms by kind: ROOMS.filter(r => r.kind === 'konbini'). Kinds: konbini ×2, arcade, ramen, clothing, bar, apartment,
// dealer, lobby, skydeck (upper room, room.y ≈ 70 m, room.solids = [the lift core]).
//
// rooms.group(room) → THREE.Group (already in the scene, world coordinates). Add ALL furniture of that room to it.
//     rooms.js hides it when the camera is > 70 m away (upper rooms: also when the camera is > 8 m below the floor).
// rooms.toWorld(room, u, v, out?) → out {x, y, z} (y = room.y, the floor height). Room-local frame:
//     street rooms: origin = centre of the street doorway on the facade line, +v = into the room, +u = to your right as
//     you walk in. The walkable floor is u ∈ [-hw, hw], v ∈ [v0, v1] (see bounds()). Glass front at v = 0.12.
//     skydeck: origin = centre of the lift door on the face of the core, +v = away from the core (out to the view).
// rooms.toLocal(room, x, z, out?) → out {u, v}.     rooms.bounds(room) → {u0, u1, v0, v1} (the room rectangle, local).
// rooms.yawIn(room) → heading into the room (street rooms: walking in from the door; skydeck: walking out of the lift).
//     A model facing +Z placed with rotation.y = yawIn(room) faces into the room; yawIn + Math.PI faces the door / lift.
// rooms.litMat(color, opts?) → cached MeshStandardMaterial that looks lit at night with no real light:
//     emissive = color (× map × vertex colour) × glow, glow = LIGHT[kind].glow × (opts.bright ?? 1), scaled every frame
//     by G.env.night. opts: {kind, bright, glow (absolute, overrides), map, vertexColors, roughness, metalness,
//     side, transparent, opacity}. Use it for EVERY interior surface and piece of furniture. Same args → same material.
// rooms.litTexMat(texture, opts?) → litMat(opts.color ?? 0xffffff, {...opts, map: texture}).
// rooms.FINISH[kind] = {floor, wall, ceiling}: finish names (see FINISH_NAMES). rooms.finishTexture(name) → THREE.Texture
//     (repeat already set: shell UVs are in METRES). rooms.setFinish(room, {floor?, wall?, ceiling?}) swaps a room's
//     surfaces: each value is a finish name or your own THREE.Texture (set its .repeat to 1 / tile size in metres).
// rooms.LIGHT[kind] = {color, intensity, glow, spill}: the one real light (moved each frame to the ceiling of the room
//     nearest the camera, within 25 m), the emissive strength of that kind's lit materials, and the pavement glow colour.
// rooms.DOOR = {w: 1.7 (clear doorway width), h: 2.25 (clear height), glassV: 0.12}. Keep the strip v < 1.4, |u| < 1.0
//     free (door swing zone + entrance mat outside). room.shell (read-only) holds the geometry: street rooms {Hs (half
//     width of the whole front), Hw (half inner width), v0, v1, yTop, ...}; skydeck {T (tower top rect), core, yb, yt}.
// rooms.doorOpen(room) → 0..1 (sliding door). Event G.emit('door', {room, open}) when a door starts opening / closing.
// rooms.update(dt): doors, culling, light (called by main.js).
// Rules: interior meshes castShadow = receiveShadow = false, userData.noMirror = true (rooms.prep(mesh) does all three).
// Street-level furniture registers collision with layout.addBox / addCircle; leave a 1.1 m path from the door.
// Draw calls: each empty shell is 4 (floor, walls, ceiling, trim); the shop fronts / doors / glass / signs of all rooms
// are 6 shared meshes.
// Round 3 kinds (street rooms, same kit): dojo, gym, sento, hotel, pharmacy, sushi, karaoke, books, catcafe, electronics —
// each with its own FINISH, LIGHT and front style (fascia, blade sign, noren for sento / sushi, awning for the cat café).
// CUSTOM ROOMS (round 3): a module may register rooms after rooms.init() with layout.addRoom({..., data: {custom: true}})
// and room.shell = null (tower.js). rooms.js builds no shell, front or door for them, but group(room), culling (70 m,
// upper rooms hidden from 8 m below), the one light (LIGHT[kind], LIGHT_DEFAULT for unknown kinds) and doorOpen(room) → 1
// all work. FINISH_DEFAULT / LIGHT_DEFAULT are the fallbacks for unknown kinds.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// PROGRESS NOTES (round 3, shells3): done — FINISH / LIGHT / FRONT for the ten new kinds, new finishes (tatami, bathTile,
// mosaic, cork, rubber), sign atlas grown to 16 rows (slot allocator), blade signs, noren, awning, VACANCY box, custom-room
// support (syncRooms in update). Not started: nothing planned beyond this.
// PROGRESS NOTES (round 3.1, pfs — frame cost): furniture culling measured — it already hid interiors from behind the
// facade (shells to 160 m) and beyond 70 m, so interiors cost 0 at the start, the scramble and on Chuo Avenue. Added:
// furniture also hidden at grazing angles (> ~84° off the glass normal, beyond 14 m) and hysteresis on both tests.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { ROOMS, CURB } from './layout.js';
import { clamp, damp, JP_FONT, JP_SERIF } from '../core/util.js';

/** Floor / wall / ceiling finish of each kind (names from FINISH_NAMES). */
export const FINISH = {
  konbini: { floor: 'vinyl', wall: 'panel', ceiling: 'grid' },
  arcade: { floor: 'carpet', wall: 'arcadeWall', ceiling: 'dark' },
  ramen: { floor: 'darkTile', wall: 'tileWhite', ceiling: 'woodCeil' },
  clothing: { floor: 'concrete', wall: 'plaster', ceiling: 'plain' },
  bar: { floor: 'darkWood', wall: 'brick', ceiling: 'dark' },
  apartment: { floor: 'wood', wall: 'wallpaper', ceiling: 'plain' },
  dealer: { floor: 'showroom', wall: 'panel', ceiling: 'plain' },
  lobby: { floor: 'stone', wall: 'stoneWall', ceiling: 'plain' },
  skydeck: { floor: 'darkWood', wall: 'concreteWall', ceiling: 'dark' },
  // round 3
  dojo: { floor: 'tatami', wall: 'plaster', ceiling: 'woodCeil' },
  gym: { floor: 'rubber', wall: 'concreteWall', ceiling: 'dark' },
  sento: { floor: 'bathTile', wall: 'mosaic', ceiling: 'plain' },
  hotel: { floor: 'stone', wall: 'panel', ceiling: 'plain' },
  pharmacy: { floor: 'vinyl', wall: 'panel', ceiling: 'grid' },
  sushi: { floor: 'stone', wall: 'woodSlat', ceiling: 'woodCeil' },
  karaoke: { floor: 'carpet', wall: 'arcadeWall', ceiling: 'dark' },
  books: { floor: 'cork', wall: 'wallpaper', ceiling: 'plain' },
  catcafe: { floor: 'wood', wall: 'plaster', ceiling: 'woodCeil' },
  electronics: { floor: 'showroom', wall: 'panel', ceiling: 'grid' },
  towerlobby: { floor: 'stone', wall: 'stoneWall', ceiling: 'plain' },
  towerdeck: { floor: 'darkWood', wall: 'concreteWall', ceiling: 'dark' },
  towertop: { floor: 'darkWood', wall: 'concreteWall', ceiling: 'dark' },
};
/** Fallback finish for kinds FINISH does not know. */
export const FINISH_DEFAULT = { floor: 'stone', wall: 'plaster', ceiling: 'plain' };
/** One real light per kind + emissive level (glow) of that kind's lit materials + pavement spill colour. */
export const LIGHT = {
  konbini: { color: 0xeef5ff, intensity: 12, glow: 0.27, spill: 0xdfefff },
  arcade: { color: 0xd9b8ff, intensity: 10, glow: 0.3, spill: 0xd890ff },
  ramen: { color: 0xffd6a0, intensity: 9, glow: 0.3, spill: 0xffc890 },
  clothing: { color: 0xfff1de, intensity: 9, glow: 0.28, spill: 0xffe6c8 },
  bar: { color: 0xffb070, intensity: 6, glow: 0.18, spill: 0xff9a50 },
  apartment: { color: 0xffe2b8, intensity: 7, glow: 0.24, spill: 0xffd8a0 },
  dealer: { color: 0xf2f6ff, intensity: 12, glow: 0.28, spill: 0xe8f0ff },
  lobby: { color: 0xfff0d8, intensity: 9, glow: 0.27, spill: 0xffe8c8 },
  skydeck: { color: 0xffd8a8, intensity: 8, glow: 0.2, spill: 0xffd8a8 },
  // round 3 (pharmacy + electronics brightest with the konbini, karaoke and cat café low and warm)
  dojo: { color: 0xfff0dc, intensity: 9, glow: 0.26, spill: 0xffe4c4 },
  gym: { color: 0xf0f4ff, intensity: 10, glow: 0.26, spill: 0xe2ecff },
  sento: { color: 0xfff6e8, intensity: 10, glow: 0.28, spill: 0xfff0d8 },
  hotel: { color: 0xe6efff, intensity: 9, glow: 0.25, spill: 0xd6e6ff },
  pharmacy: { color: 0xf4faff, intensity: 12, glow: 0.29, spill: 0xe6fff0 },
  sushi: { color: 0xfff2dc, intensity: 10, glow: 0.28, spill: 0xffeacc },
  karaoke: { color: 0xff9ae0, intensity: 9, glow: 0.3, spill: 0xff74d4 },
  books: { color: 0xfff0d8, intensity: 9, glow: 0.27, spill: 0xffe8c8 },
  catcafe: { color: 0xffd6a4, intensity: 8, glow: 0.24, spill: 0xffc890 },
  electronics: { color: 0xf0f6ff, intensity: 12, glow: 0.29, spill: 0xdaecff },
  towerlobby: { color: 0xfff0d8, intensity: 9, glow: 0.27, spill: 0xffe8c8 },
  towerdeck: { color: 0xffd8a8, intensity: 8, glow: 0.2, spill: 0xffd8a8 },
  towertop: { color: 0xffd8a8, intensity: 7, glow: 0.2, spill: 0xffd8a8 },
};
/** Fallback light for kinds LIGHT does not know. */
export const LIGHT_DEFAULT = { color: 0xfff0dc, intensity: 8, glow: 0.26, spill: 0xffe8c8 };
const lightOf = kind => LIGHT[kind] || LIGHT_DEFAULT;
export const FINISH_NAMES = ['vinyl', 'wood', 'darkWood', 'darkTile', 'checker', 'carpet', 'concrete', 'stone', 'showroom',
  'panel', 'plaster', 'woodSlat', 'brick', 'tileWhite', 'arcadeWall', 'wallpaper', 'stoneWall', 'concreteWall',
  'grid', 'plain', 'dark', 'woodCeil', 'tatami', 'bathTile', 'mosaic', 'cork', 'rubber'];

// shop-front looks per kind: frame (aluminium / timber), pilaster, fascia board, sign colours
const FRONT = {
  konbini: { frame: '#c4c9cd', pil: '#d8d8d2', fascia: '#e9ece6', bg: '#eef1ec', stripes: ['#1f8a4c', '#f0a419'], jp: '#17703c', en: '#d0522a', gain: 0.8, box: 0 },
  konbini2: { frame: '#c4c9cd', pil: '#d4d2cc', fascia: '#eceae4', bg: '#f1efe8', stripes: ['#2a5fb0', '#d23a3a'], jp: '#2a4f9a', en: '#c8323a', gain: 0.8, box: 0 },
  arcade: { frame: '#1e1e26', pil: '#2a2830', fascia: '#120c1c', bg: '#150a26', jp: '#ff5ad8', en: '#5ee8ff', neon: true, gain: 1.25, box: 0 },
  ramen: { frame: '#3a2a1c', pil: '#2a2420', fascia: '#1c1612', bg: '#1a1410', jp: '#f3ead8', en: '#e0b060', serif: true, dot: '#c8282a', gain: 1.15, box: 0 },
  clothing: { frame: '#1a1a1a', pil: '#3a3a3a', fascia: '#e2ddd5', bg: '#ece7df', jp: '#1d1d1d', en: '#4a4a4a', thin: true, gain: 0.85, box: 0 },
  bar: { frame: '#241a12', pil: '#2c241e', fascia: '#140e0a', bg: '#130d0a', jp: '#f2b468', en: '#c8955a', serif: true, gain: 1.1, box: 0 },
  apartment: { frame: '#8a8780', pil: '#a8a49a', fascia: '#cfc8ba', bg: '#d8d0c2', jp: '#3a332a', en: '#5a5248', gain: 0.75, box: 1 },
  dealer: { frame: '#b8bcc0', pil: '#3a3e44', fascia: '#0e1a2a', bg: '#0f1b2c', stripes: ['#d8262e'], jp: '#ffffff', en: '#7ec8ff', gain: 1.1, box: 0 },
  lobby: { frame: '#3a3d42', pil: '#4a4c50', fascia: '#1e2024', bg: '#1d1f23', jp: '#f2efe6', en: '#c9b98a', serif: true, gain: 1.0, box: 2 },
  // round 3 — blade: vertical sign standing out from a pilaster; noren: split curtain over the door; awning: striped
  dojo: { frame: '#3a2a1c', pil: '#2a2420', fascia: '#1a1410', bg: '#16110c', jp: '#f4ecdc', en: '#c8a060', serif: true, gain: 1.1, box: 0,
    blade: { text: '武道具', bg: '#f2ead8', fg: '#1a1410', edge: '#6a4424', serif: true } },
  gym: { frame: '#1c1c1e', pil: '#2c2c2e', fascia: '#101010', bg: '#0e0e10', stripes: ['#c8202a'], jp: '#ffffff', en: '#e8c040', gain: 1.1, box: 0,
    blade: { text: 'ボクシング', bg: '#c8202a', fg: '#ffffff', edge: '#1a1a1a' } },
  sento: { frame: '#4a3626', pil: '#3c3a36', fascia: '#2a2018', bg: '#2a1f16', jp: '#f6efe0', en: '#e0b878', serif: true, mark: 'onsen', gain: 1.0, box: -1,
    noren: { text: 'ゆ', bg: '#1d3b6e', fg: '#ffffff', panels: 2 } },
  hotel: { frame: '#2a3038', pil: '#3a4048', fascia: '#0c1424', bg: '#0b1322', jp: '#dfeaff', en: '#7ec0ff', mark: 'stars', gain: 1.1, box: 3,
    blade: { text: 'カプセル', bg: '#0b1322', fg: '#a8d4ff', edge: '#3a6aa8', neon: true } },
  pharmacy: { frame: '#c8ccd0', pil: '#e4e4e0', fascia: '#f4f6f2', bg: '#f6f8f4', stripes: ['#1f9a5a'], jp: '#14804a', en: '#2a6ab0', mark: 'cross', gain: 0.85, box: 0,
    blade: { text: 'くすり', bg: '#14804a', fg: '#ffffff', edge: '#0c5a32' } },
  sushi: { frame: '#5a3e26', pil: '#3a2a20', fascia: '#f0e8d6', bg: '#f2ead8', jp: '#1a1a1a', en: '#a83228', serif: true, dot: '#c8282a', gain: 0.9, box: -1,
    noren: { text: 'すし', bg: '#22324a', fg: '#f4efe4', panels: 3 } },
  karaoke: { frame: '#1e1626', pil: '#2a1e34', fascia: '#140a20', bg: '#12081e', jp: '#ffd34a', en: '#ff5ad8', neon: true, gain: 1.25, box: 0,
    blade: { text: 'カラオケ', bg: '#12081e', fg: '#ff6ad8', edge: '#ffd34a', neon: true } },
  books: { frame: '#2a3a2e', pil: '#3a3a36', fascia: '#1e3428', bg: '#1c3226', jp: '#f4ecd8', en: '#d8c48a', serif: true, mark: 'book', gain: 1.0, box: 0,
    blade: { text: '本・コミック', bg: '#f4ecd8', fg: '#1c3226', edge: '#1c3226', serif: true } },
  catcafe: { frame: '#6a4a30', pil: '#d8cfc0', fascia: '#f4e6cc', bg: '#f6e8ce', jp: '#7a3e1c', en: '#d0762a', mark: 'paw', gain: 0.85, box: 0,
    awning: ['#e0803a', '#f4ede0'] },
  electronics: { frame: '#b8bcc0', pil: '#2a2e34', fascia: '#d8202a', bg: '#d41e28', stripes: ['#ffd200'], jp: '#ffffff', en: '#ffe680', mark: 'bolt', gain: 1.0, box: 0,
    blade: { text: '家電・カメラ', bg: '#ffd200', fg: '#c81a22', edge: '#c81a22' } },
};
const BOXES = [['営業中', 'OPEN'], ['自宅', 'HOME'], ['ようこそ', 'WELCOME'], ['空室あり', 'VACANCY']];
const ROWS = 16;  // sign atlas rows (row ROWS-1 = the light boxes); rows 0..ROWS-2 hold two 1024×128 slots each
let slotN = 0;    // next free slot

const DW = 1.7;          // clear width of every street doorway (m)
const DOOR_TOP = 2.25;   // clear height above the floor
const GLASS_V = 0.12;    // glass line behind the facade
const LEAF_V = 0.19;     // sliding leaves run just behind the glass line
export const DOOR = { w: DW, h: DOOR_TOP, glassV: GLASS_V };

// ───────────────────────── frames ─────────────────────────
const FR = new Map(); // room → {ox, oz, fx, fz, rx, rz}
function frame(room) {
  let f = FR.get(room);
  if (!f) {
    const s = room.shell || {};
    if (s.ox !== undefined) f = { ox: s.ox, oz: s.oz, fx: s.fx, fz: s.fz, rx: s.rx, rz: s.rz };
    else if (room.door) { const fx = -room.door.nx, fz = -room.door.nz; f = { ox: room.door.x, oz: room.door.z, fx, fz, rx: -fz, rz: fx }; }
    else f = { ox: room.cx, oz: room.cz, fx: 0, fz: 1, rx: -1, rz: 0 };
    FR.set(room, f);
  }
  return f;
}
/** Room-local (u, v) → world {x, y, z} (y = floor height). */
export function toWorld(room, u, v, out = {}) {
  const f = frame(room);
  out.x = f.ox + f.rx * u + f.fx * v; out.z = f.oz + f.rz * u + f.fz * v; out.y = room.y;
  return out;
}
/** World (x, z) → room-local {u, v}. */
export function toLocal(room, x, z, out = {}) {
  const f = frame(room), dx = x - f.ox, dz = z - f.oz;
  out.u = dx * f.rx + dz * f.rz; out.v = dx * f.fx + dz * f.fz;
  return out;
}
/** Heading into the room (forward = (sin yaw, cos yaw)). */
export function yawIn(room) { const f = frame(room); return Math.atan2(f.fx, f.fz); }
/** The room rectangle in local coordinates. */
export function bounds(room) {
  const a = toLocal(room, room.x0, room.z0), b = toLocal(room, room.x1, room.z1);
  return { u0: Math.min(a.u, b.u), u1: Math.max(a.u, b.u), v0: Math.min(a.v, b.v), v1: Math.max(a.v, b.v) };
}

// ───────────────────────── lit materials ─────────────────────────
const MATS = new Map();
const litList = [];
let nightK = 1;
function patchLit(m) {
  m.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  totalEmissiveRadiance *= vColor.rgb;
#endif`);
  };
  m.customProgramCacheKey = () => 'yako-lit';
}
/** Cached material that reads as lit at night without a real light. See the header. */
export function litMat(color = 0xffffff, opts = {}) {
  const glow = opts.glow ?? ((opts.kind ? lightOf(opts.kind) : { glow: 0.4 }).glow * (opts.bright ?? 1));
  const key = [new THREE.Color(color).getHexString(), opts.map ? opts.map.uuid : '-', glow.toFixed(3), opts.vertexColors ? 1 : 0,
    opts.roughness ?? 0.7, opts.metalness ?? 0, opts.side ?? 0, opts.transparent ? 1 : 0, opts.opacity ?? 1].join('|');
  let m = MATS.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color, map: opts.map || null, vertexColors: !!opts.vertexColors, roughness: opts.roughness ?? 0.7,
    metalness: opts.metalness ?? 0, side: opts.side ?? THREE.FrontSide, transparent: !!opts.transparent, opacity: opts.opacity ?? 1,
    emissive: color, emissiveMap: opts.map || null, emissiveIntensity: glow * nightK });
  if (opts.transparent) m.depthWrite = false;
  m.userData.glow = glow;
  patchLit(m);
  MATS.set(key, m); litList.push(m);
  return m;
}
export function litTexMat(texture, opts = {}) { return litMat(opts.color ?? 0xffffff, { ...opts, map: texture }); }
// Shell floors: own copy of the lit material pulled forward in depth, so the block's lot concrete under the building
// (ground.js, polygonOffset −1/−2) can never show through the floor at grazing angles (the far floor went black).
const FLOORS = new Map();
function floorMat(tex, kind) {
  const base = litTexMat(tex, { kind, vertexColors: true }), key = base.uuid;
  let m = FLOORS.get(key);
  if (!m) {
    m = base.clone(); m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4;
    m.userData.glow = base.userData.glow; patchLit(m); litList.push(m); FLOORS.set(key, m);
  }
  return m;
}
/** Interior mesh flags: no shadows, kept out of the wet mirror. Returns the mesh. */
export function prep(mesh) {
  mesh.castShadow = false; mesh.receiveShadow = false; mesh.userData.noMirror = true;
  return mesh;
}

// ───────────────────────── finish textures (UVs in metres) ─────────────────────────
const FIN = {}; // name → texture
let TS = 256;
const SIZE = { vinyl: 1.2, wood: 1.6, darkWood: 1.6, darkTile: 1.2, checker: 0.8, carpet: 1.2, concrete: 2.4, stone: 2.4, showroom: 2.0,
  panel: 1.2, plaster: 2.0, woodSlat: 0.6, brick: 1.0, tileWhite: 0.6, arcadeWall: 2.0, wallpaper: 1.0, stoneWall: 2.4, concreteWall: 1.8,
  grid: 1.2, plain: 2.4, dark: 2.0, woodCeil: 1.2, tatami: 1.8, bathTile: 0.6, mosaic: 0.5, cork: 0.6, rubber: 1.0 };
let fr = 1; const frand = () => { fr = (fr * 16807) % 2147483647; return (fr - 1) / 2147483646; };
function paintFinish(c, name, N) {
  const R = (col, x, y, w, h) => { c.fillStyle = col; c.fillRect(x * N, y * N, w * N, h * N); };
  const speck = (n, a, col = '0,0,0') => { for (let i = 0; i < n; i++) { c.fillStyle = `rgba(${col},${a * frand()})`; c.fillRect(frand() * N, frand() * N, 1 + frand() * 2, 1 + frand() * 2); } };
  const tilesG = (n, base, jit, grout, gw = 0.008) => {
    R(grout, 0, 0, 1, 1);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const k = 1 + (frand() - 0.5) * jit; c.fillStyle = shade(base, k); c.fillRect((i / n + gw) * N, (j / n + gw) * N, (1 / n - gw * 2) * N, (1 / n - gw * 2) * N); }
  };
  const planks = (base, jit, n = 8) => {
    R(shade(base, 0.6), 0, 0, 1, 1);
    for (let i = 0; i < n; i++) {
      let y = -frand();
      while (y < 1) { const L = 0.35 + frand() * 0.5, k = 1 + (frand() - 0.5) * jit; c.fillStyle = shade(base, k); c.fillRect((i / n + 0.003) * N, y * N, (1 / n - 0.006) * N, (L - 0.006) * N);
        c.fillStyle = 'rgba(0,0,0,0.08)'; for (let g = 0; g < 4; g++) c.fillRect((i / n + frand() / n) * N, y * N, 1, L * N); y += L; }
    }
  };
  switch (name) {
    case 'vinyl': tilesG(2, '#d9dcdc', 0.05, '#b8bcbc', 0.004); speck(900, 0.12); break;
    case 'wood': planks('#9a6e48', 0.22); break;
    case 'darkWood': planks('#5a3e2a', 0.25); break;
    case 'darkTile': tilesG(2, '#3a3a3c', 0.12, '#1c1c1e'); speck(600, 0.2, '255,255,255'); break;
    case 'checker': for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) R((i + j) % 2 ? '#e8e6e0' : '#2a2a2c', i / 2, j / 2, 0.5, 0.5); speck(500, 0.1); break;
    case 'carpet': R('#1a1838', 0, 0, 1, 1);
      for (let i = 0; i < 70; i++) { c.fillStyle = ['#e04aa0', '#3ac8e8', '#f0c030', '#6a4ae0'][i % 4]; const x = frand() * N, y = frand() * N, s = (0.02 + frand() * 0.03) * N;
        c.save(); c.translate(x, y); c.rotate(frand() * 6); if (i % 3) c.fillRect(-s / 2, -s / 6, s, s / 3); else { c.beginPath(); c.arc(0, 0, s / 2, 0, 7); c.fill(); } c.restore(); }
      speck(1500, 0.25); break;
    case 'concrete': R('#8e8c88', 0, 0, 1, 1); for (let i = 0; i < 40; i++) { c.fillStyle = `rgba(${frand() < 0.5 ? '0,0,0' : '255,255,255'},${0.04 * frand()})`; c.beginPath(); c.arc(frand() * N, frand() * N, frand() * N * 0.2, 0, 7); c.fill(); }
      R('rgba(0,0,0,0.25)', 0, 0, 0.004, 1); R('rgba(0,0,0,0.25)', 0, 0, 1, 0.004); speck(800, 0.15); break;
    case 'stone': tilesG(2, '#cbbfa8', 0.06, '#a89c86', 0.002);
      c.strokeStyle = 'rgba(120,100,80,0.25)'; c.lineWidth = 1; for (let i = 0; i < 14; i++) { c.beginPath(); let x = frand() * N, y = frand() * N; c.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (frand() - 0.3) * N * 0.12; y += (frand() - 0.5) * N * 0.08; c.lineTo(x, y); } c.stroke(); } break;
    case 'showroom': tilesG(2, '#c8ccd0', 0.03, '#a0a4a8', 0.002); speck(300, 0.06); break;
    case 'panel': R('#e6e8e6', 0, 0, 1, 1); R('#c6c9c8', 0, 0, 0.006, 1); R('#c6c9c8', 0.5, 0, 0.006, 1); R('#f4f5f4', 0, 0.9, 1, 0.004); speck(200, 0.05); break;
    case 'plaster': R('#e8e2d8', 0, 0, 1, 1); speck(2500, 0.05); speck(800, 0.06, '255,255,255'); break;
    case 'woodSlat': R('#3a2818', 0, 0, 1, 1); for (let i = 0; i < 6; i++) { R(shade('#a4774c', 1 + (frand() - 0.5) * 0.2), i / 6 + 0.012, 0, 1 / 6 - 0.024, 1); } speck(600, 0.1); break;
    case 'brick': R('#4a3a32', 0, 0, 1, 1);
      for (let row = 0; row < 8; row++) for (let k = -1; k < 4; k++) { const x = k / 4 + (row % 2 ? 0.125 : 0); c.fillStyle = shade('#7a3e2c', 0.75 + frand() * 0.45); c.fillRect((x + 0.006) * N, (row / 8 + 0.008) * N, (0.25 - 0.012) * N, (0.125 - 0.016) * N); }
      speck(900, 0.2); break;
    case 'tileWhite': R('#b8bcbc', 0, 0, 1, 1); for (let row = 0; row < 8; row++) for (let k = -1; k < 4; k++) { const x = k / 4 + (row % 2 ? 0.125 : 0); c.fillStyle = shade('#eef0ee', 0.95 + frand() * 0.06); c.fillRect((x + 0.005) * N, (row / 8 + 0.006) * N, (0.25 - 0.01) * N, (0.125 - 0.012) * N); } break;
    case 'arcadeWall': R('#1a1226', 0, 0, 1, 1); for (let i = 0; i < 4; i++) { R(['#7a3aa8', '#2a7ab0'][i % 2], 0, 0.15 + i * 0.22, 1, 0.006); } speck(600, 0.2); break;
    case 'wallpaper': R('#ddd4c2', 0, 0, 1, 1); for (let i = 0; i < 8; i++) R('rgba(150,130,100,0.12)', i / 8, 0, 0.03, 1); speck(1200, 0.05); break;
    case 'stoneWall': tilesG(2, '#8a8680', 0.06, '#6a6660', 0.003); speck(600, 0.1); break;
    case 'concreteWall': R('#8c8a86', 0, 0, 1, 1); speck(2000, 0.08); R('rgba(0,0,0,0.2)', 0, 0, 1, 0.005); R('rgba(0,0,0,0.2)', 0, 0, 0.005, 1);
      c.fillStyle = 'rgba(30,30,30,0.6)'; for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) { c.beginPath(); c.arc(x * N, y * N, N * 0.012, 0, 7); c.fill(); } break;
    case 'grid': R('#cfd2d2', 0, 0, 1, 1); R('#eceeee', 0.008, 0.008, 0.484, 0.484); R('#eceeee', 0.508, 0.508, 0.484, 0.484); R('#eceeee', 0.508, 0.008, 0.484, 0.484);
      R('#ffffff', 0.04, 0.54, 0.42, 0.42); R('#f8fbff', 0.06, 0.56, 0.38, 0.38); break; // one light panel in four
    case 'plain': R('#e4e2dc', 0, 0, 1, 1); speck(800, 0.04);
      for (const [x, y] of [[0.25, 0.25], [0.75, 0.75]]) { const g = c.createRadialGradient(x * N, y * N, 0, x * N, y * N, N * 0.09); g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, '#fffaf0'); g.addColorStop(1, 'rgba(228,226,220,0)'); c.fillStyle = g; c.fillRect(0, 0, N, N); } break;
    case 'dark': R('#141416', 0, 0, 1, 1); speck(400, 0.2, '255,255,255');
      for (const [x, y] of [[0.25, 0.25], [0.75, 0.75]]) { c.fillStyle = '#fff0d0'; c.beginPath(); c.arc(x * N, y * N, N * 0.02, 0, 7); c.fill(); } break;
    case 'woodCeil': R('#2a1c12', 0, 0, 1, 1); for (let i = 0; i < 8; i++) R(shade('#b08860', 0.85 + frand() * 0.3), 0, i / 8 + 0.01, 1, 1 / 8 - 0.02); break;
    case 'tatami': // two 0.9 × 1.8 m mats: rush weave across, dark cloth border (heri) on the long edges
      for (let m = 0; m < 2; m++) {
        const x0 = m / 2, base = m ? '#b4b07a' : '#aeb075';
        R(base, x0, 0, 0.5, 1);
        for (let y = 0; y < N; y += 2) { c.fillStyle = `rgba(${frand() < 0.5 ? '60,60,20' : '255,250,210'},${0.05 + frand() * 0.07})`; c.fillRect(x0 * N, y, N / 2, 1); }
        R('#20302a', x0, 0, 0.018, 1); R('#20302a', x0 + 0.482, 0, 0.018, 1);
        R('rgba(255,255,255,0.12)', x0 + 0.018, 0, 0.004, 1); R('rgba(40,40,10,0.35)', x0, 0, 0.5, 0.004);
      }
      speck(500, 0.08); break;
    case 'bathTile': tilesG(6, '#c6d2d6', 0.06, '#8e999e', 0.005); speck(400, 0.06); break;
    case 'mosaic': tilesG(16, '#5f90bc', 0.3, '#c9d6dc', 0.0025); R('rgba(255,255,255,0.18)', 0, 0.62, 1, 0.065); break;
    case 'cork': tilesG(2, '#b08254', 0.08, '#86603a', 0.003); speck(3200, 0.3, '70,36,12'); speck(1600, 0.22, '255,228,186'); break;
    case 'rubber': tilesG(1, '#27282b', 0, '#141416', 0.004);
      for (let i = 0; i < 900; i++) { c.fillStyle = ['rgba(200,70,60,0.5)', 'rgba(70,120,200,0.45)', 'rgba(220,220,220,0.35)'][i % 3]; c.fillRect(frand() * N, frand() * N, 1 + frand() * 1.5, 1 + frand() * 1.5); }
      break;
    default: R('#888888', 0, 0, 1, 1);
  }
}
function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${clamp(((n >> 16) & 255) * k, 0, 255) | 0},${clamp(((n >> 8) & 255) * k, 0, 255) | 0},${clamp((n & 255) * k, 0, 255) | 0})`;
}
/** Finish texture by name (repeat set so 1 UV unit = 1 m). */
export function finishTexture(name) {
  if (FIN[name]) return FIN[name];
  const cv = document.createElement('canvas'); cv.width = cv.height = TS;
  fr = 7 + name.length * 131 + name.charCodeAt(0) * 17;
  paintFinish(cv.getContext('2d'), name, TS);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  const s = SIZE[name] || 1.5; t.repeat.set(1 / s, 1 / s);
  FIN[name] = t; return t;
}

// ───────────────────────── geometry buffer ─────────────────────────
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3();
class Buf {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.v = 0; }
  /** Quad a b c d (each [x,y,z]) facing normal N=[nx,ny,nz]; cols = colour or 4 colours; uv = [u0,v0,…] (8) or null. */
  quad(a, b, c, d, N, cols, uv) {
    _a.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _b.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]); _n.crossVectors(_a, _b);
    let P = [a, b, c, d], U = uv, C4 = Array.isArray(cols[0]) ? cols : [cols, cols, cols, cols];
    if (_n.x * N[0] + _n.y * N[1] + _n.z * N[2] < 0) { P = [a, d, c, b]; C4 = [C4[0], C4[3], C4[2], C4[1]]; if (U) U = [U[0], U[1], U[6], U[7], U[4], U[5], U[2], U[3]]; }
    for (let k = 0; k < 4; k++) { this.p.push(P[k][0], P[k][1], P[k][2]); this.n.push(N[0], N[1], N[2]); this.c.push(C4[k][0], C4[k][1], C4[k][2]); this.u.push(U ? U[k * 2] : 0, U ? U[k * 2 + 1] : 0); }
    const v = this.v; this.i.push(v, v + 1, v + 2, v, v + 2, v + 3); this.v += 4;
  }
  /** World axis-aligned box; skip bottom face unless bottom. */
  box(x0, y0, z0, x1, y1, z1, col, bottom = false) {
    const X0 = Math.min(x0, x1), X1 = Math.max(x0, x1), Z0 = Math.min(z0, z1), Z1 = Math.max(z0, z1);
    this.quad([X0, y0, Z1], [X1, y0, Z1], [X1, y1, Z1], [X0, y1, Z1], [0, 0, 1], col, null);
    this.quad([X1, y0, Z0], [X0, y0, Z0], [X0, y1, Z0], [X1, y1, Z0], [0, 0, -1], col, null);
    this.quad([X1, y0, Z1], [X1, y0, Z0], [X1, y1, Z0], [X1, y1, Z1], [1, 0, 0], col, null);
    this.quad([X0, y0, Z0], [X0, y0, Z1], [X0, y1, Z1], [X0, y1, Z0], [-1, 0, 0], col, null);
    this.quad([X0, y1, Z1], [X1, y1, Z1], [X1, y1, Z0], [X0, y1, Z0], [0, 1, 0], col, null);
    if (bottom) this.quad([X0, y0, Z0], [X1, y0, Z0], [X1, y0, Z1], [X0, y0, Z1], [0, -1, 0], col, null);
  }
  geo(uv = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i); g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const colCache = new Map();
function C(hex, k = 1) { const key = hex + k; let c = colCache.get(key); if (!c) { const q = new THREE.Color(hex); c = [q.r * k, q.g * k, q.b * k]; colCache.set(key, c); } return c; }
const grey = k => [k, k, k];

/** Local box (u, v, y ranges) → world AABB into buffer B. */
function lbox(B, room, u0, u1, v0, v1, y0, y1, col, bottom = false) {
  const a = toWorld(room, u0, v0, {}), b = toWorld(room, u1, v1, {});
  B.box(a.x, y0, a.z, b.x, y1, b.z, col, bottom);
}
/** Vertical local quad on plane v = const (spanning u) or u = const (spanning v), facing local normal (nu, nv). */
function lwall(B, room, ua, va, ub, vb, y0, y1, nu, nv, cols, uvs) {
  const f = frame(room), a = toWorld(room, ua, va, {}), b = toWorld(room, ub, vb, {});
  const N = [f.rx * nu + f.fx * nv, 0, f.rz * nu + f.fz * nv];
  B.quad([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], N, cols, uvs);
}

// ───────────────────────── shared exterior meshes ─────────────────────────
let EXT, SIGN, GLASS, SPILL; // Bufs while building
let signCanvas = null, signCtx = null, SW_ = 2048, SH_ = 1024, signTex = null;
let extMat, signMat, glassMat, spillMat, leafMat;
let leafFrame = null, leafGlass = null, light = null;
const ROOMSTATE = new Map(); // room → {group, shell:{floor,walls,ceil,trim}, door:{o, want, idx}, center:Vector3}
const DOORS = [];
const RLIST = [];           // room states as an array (no iterator garbage in update)
const _w = { x: 0, y: 0, z: 0 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _up = new THREE.Vector3(0, 1, 0);

function slotRect(col, row, cols = 1) { // atlas cell (512×128 px at full size) → uv rect
  const cw = SW_ / 4, ch = SH_ / ROWS;
  return { x: col * cw, y: row * ch, w: cw * cols, h: ch, u0: (col * cw) / SW_, u1: ((col + cols) * cw) / SW_, v0: 1 - ((row + 1) * ch) / SH_, v1: 1 - (row * ch) / SH_ };
}
/** Paint a fascia: jp name large, English small. aspect = real width / height, so letters are not stretched. */
function paintFascia(st, rect, jp, en, aspect) {
  const c = signCtx, { x, y, w, h } = rect;
  const sx = (w / h) / aspect; // canvas x is squashed by this much on the sign
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = st.bg; c.fillRect(x, y, w, h);
  if (st.stripes) st.stripes.forEach((col, i) => { c.fillStyle = col; c.fillRect(x, y + h * (0.84 - i * 0.1), w, h * 0.07); });
  if (st.neon) { c.strokeStyle = st.en; c.lineWidth = h * 0.03; c.strokeRect(x + h * 0.08 * sx, y + h * 0.08, w - h * 0.16 * sx, h * 0.84); }
  c.translate(x + w / 2, y + h / 2); c.scale(sx, 1);
  const face = st.serif ? JP_SERIF : JP_FONT, wt = st.thin ? 300 : 800;
  const avail = (w / sx) * 0.9;
  let px = h * (en ? 0.5 : 0.62);
  c.font = `${wt} ${px}px ${face}`;
  let tw = c.measureText(jp).width; if (tw > avail * 0.7) { px *= (avail * 0.7) / tw; c.font = `${wt} ${px}px ${face}`; tw = c.measureText(jp).width; }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  if (st.dot) { c.fillStyle = st.dot; c.beginPath(); c.arc(-tw / 2 - px * 0.55, -h * 0.08, px * 0.32, 0, 7); c.fill(); }
  if (st.mark) paintMark(c, st.mark, -tw / 2 - px * 0.75, en ? -h * 0.1 : 0, px * 0.9, st);
  if (st.neon) { c.shadowColor = st.jp; c.shadowBlur = h * 0.12; }
  c.fillStyle = st.jp; c.fillText(jp, 0, en ? -h * 0.1 : 0);
  c.shadowBlur = 0;
  if (en) { const ep = h * 0.17; c.font = `600 ${ep}px "Helvetica Neue",Arial,sans-serif`; c.fillStyle = st.en; c.letterSpacing = '0px'; c.fillText(en.toUpperCase().split('').join(' '), 0, h * 0.3); }
  c.restore();
}
/** Next free 1024×128 atlas slot (two per row), or null when the atlas is full. */
function nextSlot() { const i = slotN++; if (i >= (ROWS - 1) * 2) return null; return slotRect((i % 2) * 2, Math.floor(i / 2), 2); }
/** Fascia marks drawn left of the name (canvas already translated to the centre, x squashed). */
function paintMark(c, mark, x, y, s, st) {
  c.save(); c.translate(x, y);
  if (mark === 'cross') { c.fillStyle = '#1f9a5a'; c.fillRect(-s * 0.5, -s * 0.17, s, s * 0.34); c.fillRect(-s * 0.17, -s * 0.5, s * 0.34, s); }
  else if (mark === 'paw') {
    c.fillStyle = st.en; c.beginPath(); c.ellipse(0, s * 0.16, s * 0.3, s * 0.25, 0, 0, 7); c.fill();
    for (const [dx, dy] of [[-0.36, -0.12], [-0.13, -0.36], [0.13, -0.36], [0.36, -0.12]]) { c.beginPath(); c.ellipse(dx * s, dy * s, s * 0.11, s * 0.14, 0, 0, 7); c.fill(); }
  } else if (mark === 'bolt') {
    c.fillStyle = '#ffd200'; c.beginPath(); const P = [[0.15, -0.55], [-0.3, 0.08], [-0.02, 0.08], [-0.15, 0.55], [0.3, -0.1], [0.02, -0.1]];
    P.forEach(([a, b], i) => (i ? c.lineTo(a * s, b * s) : c.moveTo(a * s, b * s))); c.closePath(); c.fill();
  } else if (mark === 'onsen') { // bath mark: a bowl and three rising steam lines
    c.strokeStyle = '#c8282a'; c.lineWidth = s * 0.09; c.lineCap = 'round';
    c.beginPath(); c.ellipse(0, s * 0.28, s * 0.42, s * 0.17, 0, 0, Math.PI); c.stroke();
    for (const dx of [-0.2, 0, 0.2]) { c.beginPath(); c.moveTo(dx * s, s * 0.12); c.bezierCurveTo((dx - 0.12) * s, -s * 0.05, (dx + 0.12) * s, -s * 0.22, dx * s, -s * 0.42); c.stroke(); }
  } else if (mark === 'stars') {
    c.fillStyle = st.en; for (const [dx, dy, r] of [[-0.2, -0.2, 0.16], [0.22, 0.05, 0.11], [-0.05, 0.3, 0.08]]) { c.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5 - Math.PI / 2, q = (k % 2 ? 0.42 : 1) * r * s; c.lineTo(dx * s + Math.cos(a) * q, dy * s + Math.sin(a) * q); } c.closePath(); c.fill(); }
  } else if (mark === 'book') {
    c.fillStyle = st.en; c.beginPath(); c.moveTo(0, -s * 0.25); c.quadraticCurveTo(-s * 0.25, -s * 0.38, -s * 0.5, -s * 0.3); c.lineTo(-s * 0.5, s * 0.32); c.quadraticCurveTo(-s * 0.25, s * 0.24, 0, s * 0.36);
    c.quadraticCurveTo(s * 0.25, s * 0.24, s * 0.5, s * 0.32); c.lineTo(s * 0.5, -s * 0.3); c.quadraticCurveTo(s * 0.25, -s * 0.38, 0, -s * 0.25); c.fill();
    c.strokeStyle = st.bg; c.lineWidth = s * 0.05; c.beginPath(); c.moveTo(0, -s * 0.22); c.lineTo(0, s * 0.32); c.stroke();
  }
  c.restore();
}
/** Vertical sign text: characters stacked top → bottom along the slot's x axis (slot left = board top), each upright on
 * the board. len / wid = real board length / width (m). */
function paintVertical(rect, b, len, wid) {
  const c = signCtx, { x, y, w, h } = rect, sx = (w / len) / (h / wid);
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = b.bg; c.fillRect(x, y, w, h);
  c.strokeStyle = b.edge; c.lineWidth = h * 0.07; c.strokeRect(x + h * 0.06 * sx, y + h * 0.06, w - h * 0.12 * sx, h * 0.88);
  const chars = [...b.text], n = chars.length;
  const px = Math.min(h * 0.66, (w * 0.86) / (n * sx * 1.08));
  const face = b.serif ? JP_SERIF : JP_FONT;
  c.font = `800 ${px}px ${face}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = b.fg;
  if (b.neon) { c.shadowColor = b.fg; c.shadowBlur = h * 0.1; }
  const step = (w * 0.9) / n;
  for (let i = 0; i < n; i++) {
    c.save(); c.translate(x + w * 0.05 + step * (i + 0.5), y + h / 2); c.scale(sx, 1); c.rotate(-Math.PI / 2);
    const ch = chars[i];
    if (ch === 'ー') c.rotate(Math.PI / 2); // the long-vowel bar runs along the text
    c.fillText(ch, 0, 0); c.restore();
  }
  c.restore();
}
/** Noren cloth: one big character set across the whole curtain (the slits cut through it), a band at the bottom. */
function paintNoren(rect, nr, aspect) {
  const c = signCtx, { x, y, w, h } = rect, sx = (w / h) / aspect;
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = nr.bg; c.fillRect(x, y, w, h);
  c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(x, y + h * 0.9, w, h * 0.04);
  c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x, y, w, h * 0.05);
  c.translate(x + w / 2, y + h * 0.52); c.scale(sx, 1);
  const px = Math.min(h * 0.7, (w / sx) * 0.8 / [...nr.text].length);
  c.font = `800 ${px}px ${JP_SERIF}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = nr.fg;
  c.fillText(nr.text, 0, 0);
  c.restore();
}
function paintBox(rect, jp, en) {
  const c = signCtx, { x, y, w, h } = rect;
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  c.fillStyle = '#e9f6ec'; c.fillRect(x, y, w, h);
  c.fillStyle = '#13873f'; c.fillRect(x, y, w * 0.06, h); c.fillRect(x + w * 0.94, y, w * 0.06, h);
  c.textBaseline = 'middle'; c.textAlign = 'center';
  c.font = `800 ${h * 0.52}px ${JP_FONT}`; c.fillText(jp, x + w * 0.335, y + h * 0.52, w * 0.5);
  c.font = `700 ${h * 0.36}px "Helvetica Neue",Arial,sans-serif`; c.fillText(en, x + w * 0.755, y + h * 0.54, w * 0.33); // maxWidth: 空室あり + VACANCY never overlap
  c.restore();
}
function spillTexture() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'), img = c.createImageData(64, 64);
  for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
    const v = j / 63, u = Math.abs(i / 63 - 0.5) * 2; // v 0 = facade, 1 = kerb
    const a = Math.pow(1 - v, 1.6) * (1 - Math.pow(u, 3)) * (0.75 + 0.25 * (1 - v));
    const k = (j * 64 + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255 * clamp(a, 0, 1); img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ───────────────────────── per-room builders ─────────────────────────
function shellMeshes(room, B) {
  const st = ROOMSTATE.get(room), fin = FINISH[room.kind] || FINISH_DEFAULT;
  const mk = (geo, name, slot) => {
    const tex = finishTexture(fin[slot] || 'plain');
    const m = prep(new THREE.Mesh(geo, slot === 'floor' ? floorMat(tex, room.kind) : litTexMat(tex, { kind: room.kind, vertexColors: true })));
    m.name = 'room-' + room.id + '-' + name; m.matrixAutoUpdate = false; m.updateMatrix(); G.scene.add(m); return m;
  };
  st.shell = {
    floor: mk(B.floor.geo(), 'floor', 'floor'), walls: mk(B.walls.geo(), 'walls', 'wall'), ceiling: mk(B.ceil.geo(), 'ceiling', 'ceiling'),
    trim: null,
  };
  if (B.trim.v) {
    const t = prep(new THREE.Mesh(B.trim.geo(false), litMat(0xffffff, { kind: room.kind, vertexColors: true, roughness: 0.5, metalness: 0.2 })));
    t.name = 'room-' + room.id + '-trim'; t.matrixAutoUpdate = false; t.updateMatrix(); G.scene.add(t); st.shell.trim = t;
  }
}
/** Floor as a grid with fake ambient occlusion near walls (vertex colours) and world-metre UVs. */
function floorGrid(Bf, pts, y, aoAt, N = [0, 1, 0]) {
  const [x0, z0, x1, z1] = pts, nx = 6, nz = 6;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const xa = x0 + (x1 - x0) * i / nx, xb = x0 + (x1 - x0) * (i + 1) / nx, za = z0 + (z1 - z0) * j / nz, zb = z0 + (z1 - z0) * (j + 1) / nz;
    const P = [[xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb]];
    Bf.quad(P[0], P[1], P[2], P[3], N, P.map(p => grey(aoAt(p[0], p[2]))), [xa, -za, xb, -za, xb, -zb, xa, -zb]);
  }
}
function buildStreetRoom(room) {
  const sh = room.shell, st = FRONT[sh.style] || FRONT[room.kind] || FRONT.konbini;
  const Hs = sh.Hs, Hw = sh.Hw, v1 = sh.v1, y0 = room.y, ceil = room.y + room.h, yTop = sh.yTop;
  const B = { floor: new Buf(), walls: new Buf(), ceil: new Buf(), trim: new Buf() };
  // floor from the glass to the back wall, AO near the side and back walls
  const a = toWorld(room, -Hw, GLASS_V, {}), b = toWorld(room, Hw, v1, {});
  const ao = (x, z) => { const l = toLocal(room, x, z, {}); const d = Math.min(Hw - Math.abs(l.u), v1 - l.v); return 0.66 + 0.34 * clamp(d / 1.6, 0, 1); };
  floorGrid(B.floor, [a.x, a.z, b.x, b.z], y0 + 0.01, ao);
  // walls (left, right, back): darker at the bottom
  const wc = [grey(0.6), grey(0.6), grey(0.96), grey(0.96)], wb = [grey(0.55), grey(0.55), grey(0.86), grey(0.86)];
  const vw = -0.03, L = v1 - vw, H = ceil - y0; // side walls run out to the facade: the reveal beside the glass
  lwall(B.walls, room, -Hw, vw, -Hw, v1, y0, ceil, 1, 0, wc, [0, 0, L, 0, L, H, 0, H]);
  lwall(B.walls, room, Hw, v1, Hw, vw, y0, ceil, -1, 0, wc, [0, 0, L, 0, L, H, 0, H]);
  lwall(B.walls, room, -Hw, v1, Hw, v1, y0, ceil, 0, -1, wb, [0, 0, 2 * Hw, 0, 2 * Hw, H, 0, H]);
  // ceiling
  const P = [[a.x, ceil, a.z], [b.x, ceil, a.z], [b.x, ceil, b.z], [a.x, ceil, b.z]];
  B.ceil.quad(P[0], P[1], P[2], P[3], [0, -1, 0], grey(1), [a.x, a.z, b.x, a.z, b.x, b.z, a.x, b.z]);
  // trim: skirting on three walls, cornice line
  const sk = C(st.frame, 0.9);
  lbox(B.trim, room, -Hw, -Hw + 0.015, GLASS_V + 0.1, v1, y0, y0 + 0.1, sk);
  lbox(B.trim, room, Hw - 0.015, Hw, GLASS_V + 0.1, v1, y0, y0 + 0.1, sk);
  lbox(B.trim, room, -Hw, Hw, v1 - 0.015, v1, y0, y0 + 0.1, sk);
  lbox(B.trim, room, -Hw, Hw, v1 - 0.03, v1, ceil - 0.06, ceil, grey(0.9));
  if (room.kind === 'lobby') liftWall(B.trim, room, 0, v1, -1, y0);
  else { // staff door at the back (flush, off to one side): every real shop has one
    const du = Hw - 0.9;
    lbox(B.trim, room, du - 0.5, du + 0.5, v1 - 0.04, v1, y0, y0 + 2.1, C('#5a5e62'));
    lbox(B.trim, room, du - 0.45, du + 0.45, v1 - 0.05, v1 - 0.04, y0 + 0.05, y0 + 2.05, C('#8a8e92'));
    lbox(B.trim, room, du + 0.3, du + 0.36, v1 - 0.09, v1 - 0.05, y0 + 0.98, y0 + 1.04, C('#c8c8c0'));
  }
  shellMeshes(room, B);

  // ── shop front (shared meshes) ──
  const fc = C(st.frame), pc = C(st.pil), fa = C(st.fascia);
  lbox(EXT, room, -Hs, -Hw - 0.008, -0.04, 0.3, CURB, yTop, pc); // pilasters (kept off the side-wall planes: no z-fight)
  lbox(EXT, room, Hw + 0.008, Hs, -0.04, 0.3, CURB, yTop, pc);
  lbox(EXT, room, -Hs, Hs, -0.06, 0.3, ceil, yTop, fa, true);   // fascia board (bottom face = soffit seen from below)
  const jl = -DW / 2 - 0.04, jr = DW / 2 + 0.04, gv0 = GLASS_V - 0.05, gv1 = GLASS_V + 0.05;
  lbox(EXT, room, -Hw, jl, gv0, gv1, y0, y0 + 0.12, fc);         // kick rails
  lbox(EXT, room, jr, Hw, gv0, gv1, y0, y0 + 0.12, fc);
  lbox(EXT, room, -Hw, Hw, gv0, gv1, y0 + DOOR_TOP, y0 + DOOR_TOP + 0.08, fc); // door head transom bar
  lbox(EXT, room, -Hw, Hw, gv0, gv1, ceil - 0.08, ceil, fc);       // top rail
  for (const u of [jl, jr]) lbox(EXT, room, u - 0.04, u + 0.04, gv0, gv1, y0, ceil, fc); // door jambs
  const side = (ua, ub) => { const n = Math.max(0, Math.round((ub - ua) / 1.7) - 1); for (let k = 1; k <= n; k++) { const u = ua + (ub - ua) * k / (n + 1); lbox(EXT, room, u - 0.03, u + 0.03, gv0, gv1, y0, ceil, fc); } };
  side(-Hw, jl); side(jr, Hw);
  lbox(EXT, room, -Hw, Hw, gv0 - 0.02, gv1, y0, y0 + 0.01, fc);   // sill
  lbox(EXT, room, -DW / 2, DW / 2, -0.03, GLASS_V + 0.2, y0, y0 + 0.012, C('#8a8c8e')); // threshold plate
  lbox(EXT, room, -0.75, 0.75, -1.05, -0.12, y0, y0 + 0.014, C('#2c3a34'));             // entrance mat
  lbox(EXT, room, -0.7, 0.7, -1.0, -0.17, y0 + 0.014, y0 + 0.016, C(st.box === 0 ? '#3c4c44' : '#4a443c'));
  // OPEN light box over the door
  const by0 = y0 + DOOR_TOP + 0.12, by1 = Math.min(by0 + 0.32, ceil - 0.1);
  if (by1 - by0 > 0.14 && st.box >= 0) {
    const bw = (by1 - by0) * 3.9 / 2;
    lbox(EXT, room, -bw - 0.04, bw + 0.04, -0.09, gv0, by0 - 0.03, by1 + 0.03, C('#2a2c2e'));
    signQuad(room, -bw, bw, -0.092, by0, by1, slotRect(st.box, ROWS - 1), 1.35); // the light boxes live in the last atlas row
  }
  // fascia sign
  const fh = yTop - ceil, sh0 = Math.min(fh - 0.14, 0.95), sw = 2 * Hs - 0.3;
  const rect = sh0 > 0.25 ? nextSlot() : null;
  if (rect) {
    const sy0 = ceil + (fh - sh0) / 2;
    paintFascia(st, rect, room.jp, room.name, sw / sh0);
    signQuad(room, -sw / 2, sw / 2, -0.065, sy0, sy0 + sh0, rect, st.gain);
  }
  // round 3 extras (each guarded: a failure leaves the plain front)
  try {
    if (st.blade) bladeSign(room, st.blade, sh.signIdx % 2 ? -1 : 1, y0, yTop);
    if (st.noren) noren(room, st.noren, y0, ceil);
    if (st.awning) awning(room, st.awning, Hs, ceil);
  } catch (e) { console.error('[rooms] front extras ' + room.id, e); }
  // glass: two side panes + transom
  glassQuad(room, -Hw, jl - 0.04, GLASS_V, y0 + 0.12, y0 + DOOR_TOP);
  glassQuad(room, jr + 0.04, Hw, GLASS_V, y0 + 0.12, y0 + DOOR_TOP);
  if (ceil - 0.08 - (y0 + DOOR_TOP + 0.08) > 0.1) glassQuad(room, -Hw, Hw, GLASS_V, y0 + DOOR_TOP + 0.08, ceil - 0.08);
  // pavement light spill
  const L2 = lightOf(room.kind), sc = new THREE.Color(L2.spill), k = room.kind === 'bar' ? 0.35 : room.kind === 'karaoke' || room.kind === 'catcafe' ? 0.5 : 0.6;
  const s0 = toWorld(room, -Hs - 0.6, -0.02, {}), s1 = toWorld(room, Hs + 0.6, -0.02, {}), s2 = toWorld(room, Hs + 0.6, -3.1, {}), s3 = toWorld(room, -Hs - 0.6, -3.1, {});
  const yS = CURB + 0.02, col = [sc.r * k, sc.g * k, sc.b * k];
  SPILL.quad([s0.x, yS, s0.z], [s1.x, yS, s1.z], [s2.x, yS, s2.z], [s3.x, yS, s3.z], [0, 1, 0], col, [0, 1, 1, 1, 1, 0, 0, 0]);
  // door leaves
  ROOMSTATE.get(room).door = { o: 0, want: false, idx: DOORS.length * 2, shown: -1 };
  DOORS.push(room);
}
/** Quad from four local points [u, v, y] (given as seen from the side it faces), local normal (nu, ny, nv). */
function lquad(B, room, P, nu, ny, nv, cols, uv) {
  const f = frame(room), W = P.map(([u, v, y]) => { const w = toWorld(room, u, v, {}); return [w.x, y, w.z]; });
  B.quad(W[0], W[1], W[2], W[3], [f.rx * nu + f.fx * nv, ny, f.rz * nu + f.fz * nv], cols, uv);
}
/** Blade sign: a double-sided vertical board standing out from a pilaster (side ±1), above head height. */
function bladeSign(room, b, side, y0, yTop) {
  const Hs = room.shell.Hs, uc = side * (Hs - 0.08), vA = -0.09, vB = vA - 0.52;
  const yb0 = y0 + 2.55, yb1 = Math.max(yb0 + 1.5, yTop + 1.1), len = yb1 - yb0, wid = vA - vB;
  const rect = nextSlot(); if (!rect) return;
  const dark = C('#26282a'), steel = C('#585c60');
  lbox(EXT, room, uc - 0.035, uc + 0.035, vB - 0.03, vA, yb0 - 0.03, yb1 + 0.03, dark);
  for (const y of [yb0 + 0.12, yb1 - 0.18]) lbox(EXT, room, uc - 0.015, uc + 0.015, vA, -0.02, y, y + 0.05, steel);
  paintVertical(rect, b, len, wid);
  const n = parseInt(b.bg.slice(1), 16), lum = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
  const g = grey(lum > 0.6 ? 0.72 : lum > 0.3 ? 0.95 : 1.2); // light boards would bloom-burn at full gain
  for (const sd of [1, -1]) {
    const u = uc + sd * 0.037;
    // seen from the +u side the board's right edge is the wall side (vA); from the -u side it is the street side (vB)
    const vl = sd > 0 ? vB : vA, vr = sd > 0 ? vA : vB;
    lquad(SIGN, room, [[u, vl, yb0], [u, vr, yb0], [u, vr, yb1], [u, vl, yb1]], sd, 0, 0, g,
      [rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1, rect.u0, rect.v0]);
  }
}
/** Noren: a split cloth curtain on a timber rod over the doorway, outside the sliding doors (head height stays clear). */
function noren(room, nr, y0, ceil) {
  const vN = -0.17, half = DW / 2 + 0.24, yr = Math.min(y0 + DOOR_TOP + 0.42, ceil - 0.1), yn0 = y0 + 1.84;
  if (yr - yn0 < 0.4) return;
  const rect = nextSlot(); if (!rect) return;
  const wood = C('#3a2818');
  lbox(EXT, room, -half - 0.06, half + 0.06, vN - 0.025, vN + 0.025, yr, yr + 0.05, wood);
  for (const sd of [-1, 1]) lbox(EXT, room, sd * (half + 0.02) - 0.02, sd * (half + 0.02) + 0.02, vN, -0.05, yr + 0.01, yr + 0.04, wood);
  paintNoren(rect, nr, (2 * half) / (yr - yn0));
  const n = nr.panels || 2, gap = 0.07, pw = (2 * half - gap * (n - 1)) / n, tu = u => rect.u0 + (u + half) / (2 * half) * (rect.u1 - rect.u0);
  for (let k = 0; k < n; k++) {
    const ua = -half + k * (pw + gap), ub = ua + pw, P = [[ua, vN, yn0], [ub, vN, yn0], [ub, vN, yr], [ua, vN, yr]];
    const uv = [tu(ua), rect.v0, tu(ub), rect.v0, tu(ub), rect.v1, tu(ua), rect.v1];
    lquad(SIGN, room, P, 0, 0, -1, grey(0.62), uv);  // street side
    lquad(SIGN, room, P, 0, 0, 1, grey(0.4), uv);    // inside (the print shows through mirrored)
  }
}
/** Striped fabric awning under the fascia, the full width of the front. */
function awning(room, cols, Hs, ceil) {
  const ya = ceil - 0.03, yb = ceil - 0.5, va = -0.07, vb = -1.0, ua = -Hs + 0.05, ub = Hs - 0.05;
  const dv = vb - va, dy = yb - ya, L = Math.hypot(dv, dy), nv = dy / L, ny = -dv / L; // up-and-out normal
  const n = Math.max(4, Math.round((ub - ua) / 0.38)), cs = cols.map(h => C(h)), csD = cols.map(h => C(h, 0.45));
  for (let k = 0; k < n; k++) {
    const u0 = ua + (ub - ua) * k / n, u1 = ua + (ub - ua) * (k + 1) / n, c = cs[k % 2], cd = csD[k % 2];
    lquad(EXT, room, [[u0, vb, yb], [u1, vb, yb], [u1, va, ya], [u0, va, ya]], 0, ny, nv, c, null);       // top
    lquad(EXT, room, [[u0, vb, yb], [u1, vb, yb], [u1, va, ya], [u0, va, ya]], 0, -ny, -nv, cd, null);    // underside
    lquad(EXT, room, [[u0, vb, yb - 0.22], [u1, vb, yb - 0.22], [u1, vb, yb], [u0, vb, yb]], 0, 0, -1, c, null); // valance
    lquad(EXT, room, [[u0, vb, yb - 0.22], [u1, vb, yb - 0.22], [u1, vb, yb], [u0, vb, yb]], 0, 0, 1, cd, null);
  }
  for (const sd of [-1, 1]) { // side cheeks
    const u = sd < 0 ? ua : ub;
    lquad(EXT, room, [[u, va, ya], [u, vb, yb], [u, vb, yb - 0.22], [u, vb, yb - 0.22]], sd, 0, 0, cs[0], null);
    lquad(EXT, room, [[u, va, ya], [u, vb, yb], [u, vb, yb - 0.22], [u, vb, yb - 0.22]], -sd, 0, 0, csD[0], null);
  }
}
function signQuad(room, u0, u1, v, y0, y1, rect, gain) {
  const a = toWorld(room, u0, v, {}), b = toWorld(room, u1, v, {}), f = frame(room);
  SIGN.quad([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], [-f.fx, 0, -f.fz], grey(gain), [rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1]);
}
function glassQuad(room, u0, u1, v, y0, y1) {
  if (u1 - u0 < 0.05) return;
  const a = toWorld(room, u0, v, {}), b = toWorld(room, u1, v, {}), f = frame(room);
  GLASS.quad([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], [-f.fx, 0, -f.fz], grey(1), null);
}
/** Two lift doors with frames, indicator and call button on the wall plane v = vw; the room lies toward v + dir·d. */
function liftWall(T, room, uc, vw, dir, y0) {
  const steel = C('#9aa0a6'), dark = C('#3a3e44'), lit = C('#ffcf80', 1.6), V = d => vw + dir * d;
  for (const du of [-1.05, 1.05]) {
    const u = uc + du;
    lbox(T, room, u - 0.62, u + 0.62, V(0), V(0.06), y0, y0 + 2.42, dark);              // frame
    lbox(T, room, u - 0.52, u - 0.01, V(0.06), V(0.08), y0, y0 + 2.3, steel);            // leaves
    lbox(T, room, u + 0.01, u + 0.52, V(0.06), V(0.08), y0, y0 + 2.3, steel);
    lbox(T, room, u - 0.22, u + 0.22, V(0.06), V(0.08), y0 + 2.48, y0 + 2.62, lit);     // floor indicator
  }
  lbox(T, room, uc - 0.07, uc + 0.07, V(0), V(0.05), y0 + 1.0, y0 + 1.3, steel);         // call panel
  lbox(T, room, uc - 0.03, uc + 0.03, V(0.05), V(0.07), y0 + 1.12, y0 + 1.18, lit);
}
function buildSkydeck(room) {
  const sh = room.shell, T = sh.T, y0 = room.y, ceil = room.y + room.h, core = sh.core;
  const B = { floor: new Buf(), walls: new Buf(), ceil: new Buf(), trim: new Buf() };
  const g = 0.12; // glass line inside the tower edge
  const X0 = T.x0 + g, X1 = T.x1 - g, Z0 = T.z0 + g, Z1 = T.z1 - g;
  const ao = (x, z) => { const dx = Math.max(core.x0 - x, 0, x - core.x1), dz = Math.max(core.z0 - z, 0, z - core.z1); return 0.62 + 0.38 * clamp(Math.hypot(dx, dz) / 1.8, 0, 1); };
  floorGrid(B.floor, [X0, Z0, X1, Z1], y0 + 0.01, ao);
  B.ceil.quad([X0, ceil, Z0], [X1, ceil, Z0], [X1, ceil, Z1], [X0, ceil, Z1], [0, -1, 0], grey(1), [X0, Z0, X1, Z0, X1, Z1, X0, Z1]);
  // core walls (outward)
  const H = ceil - y0, wc = [grey(0.7), grey(0.7), grey(1), grey(1)], cw = core.x1 - core.x0, cd = core.z1 - core.z0;
  B.walls.quad([core.x0, y0, core.z1], [core.x1, y0, core.z1], [core.x1, ceil, core.z1], [core.x0, ceil, core.z1], [0, 0, 1], wc, [0, 0, cw, 0, cw, H, 0, H]);
  B.walls.quad([core.x1, y0, core.z0], [core.x0, y0, core.z0], [core.x0, ceil, core.z0], [core.x1, ceil, core.z0], [0, 0, -1], wc, [0, 0, cw, 0, cw, H, 0, H]);
  B.walls.quad([core.x1, y0, core.z1], [core.x1, y0, core.z0], [core.x1, ceil, core.z0], [core.x1, ceil, core.z1], [1, 0, 0], wc, [0, 0, cd, 0, cd, H, 0, H]);
  B.walls.quad([core.x0, y0, core.z0], [core.x0, y0, core.z1], [core.x0, ceil, core.z1], [core.x0, ceil, core.z0], [-1, 0, 0], wc, [0, 0, cd, 0, cd, H, 0, H]);
  // trim: lift doors on the core face (local frame origin = lift door centre, -v faces the core), handrail, upstand
  liftWall(B.trim, room, 0, 0, 1, y0);
  const rail = C('#b8bcc0'), up = C('#2a2c2e'), ri = 0.38;
  const sides = [[X0 + ri, Z0 + ri, X1 - ri, Z0 + ri], [X1 - ri, Z0 + ri, X1 - ri, Z1 - ri], [X1 - ri, Z1 - ri, X0 + ri, Z1 - ri], [X0 + ri, Z1 - ri, X0 + ri, Z0 + ri]];
  for (const [ax, az, bx, bz] of sides) {
    B.trim.box(ax - 0.03, y0 + 1.0, az - 0.03, bx + 0.03, y0 + 1.06, bz + 0.03, rail);
    B.trim.box(ax - 0.015, y0 + 0.55, az - 0.015, bx + 0.015, y0 + 0.58, bz + 0.015, rail);
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.6));
    for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n; B.trim.box(x - 0.025, y0, z - 0.025, x + 0.025, y0 + 1.0, z + 0.025, rail); }
  }
  B.trim.box(X0, y0, Z0, X1, y0 + 0.12, Z0 + 0.06, up); B.trim.box(X0, y0, Z1 - 0.06, X1, y0 + 0.12, Z1, up);
  B.trim.box(X0, y0, Z0, X0 + 0.06, y0 + 0.12, Z1, up); B.trim.box(X1 - 0.06, y0, Z0, X1, y0 + 0.12, Z1, up);
  shellMeshes(room, B);
  // exterior: slab-edge band, top band, corner posts, mullions, glass all round
  const band = C('#2c3034'), mul = C('#3a3f44'), e = 0.08;
  const yb = sh.yb, yt = sh.yt;
  EXT.box(T.x0 - e, yb - 0.02, T.z0 - e, T.x1 + e, y0 + 0.02, T.z1 + e, band);
  EXT.box(T.x0 - e, ceil - 0.02, T.z0 - e, T.x1 + e, yt, T.z1 + e, band);
  const edges = [[T.x0, T.z0, T.x1, T.z0, [0, 0, -1]], [T.x1, T.z0, T.x1, T.z1, [1, 0, 0]], [T.x1, T.z1, T.x0, T.z1, [0, 0, 1]], [T.x0, T.z1, T.x0, T.z0, [-1, 0, 0]]];
  for (const [ax, az, bx, bz, N] of edges) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 2.4));
    for (let k = 0; k <= n; k++) { const x = ax + (bx - ax) * k / n, z = az + (bz - az) * k / n, w = k === 0 || k === n ? 0.14 : 0.05; EXT.box(x - w, y0, z - w, x + w, ceil, z + w, mul); }
    const gx = -N[0] * g, gz = -N[2] * g;
    GLASS.quad([ax + gx, y0, az + gz], [bx + gx, y0, bz + gz], [bx + gx, ceil, bz + gz], [ax + gx, ceil, az + gz], N, grey(1), null);
  }
}

// ───────────────────────── init / update ─────────────────────────
export function init() {
  MATS.clear(); FLOORS.clear(); litList.length = 0; ROOMSTATE.clear(); DOORS.length = 0; RLIST.length = 0; FR.clear();
  for (const k in FIN) delete FIN[k];
  const low = G.quality && G.quality.level === 'low';
  TS = low ? 128 : 256; SW_ = low ? 1024 : 2048; SH_ = low ? 1024 : 2048; slotN = 0; knownRooms = 0;
  signCanvas = document.createElement('canvas'); signCanvas.width = SW_; signCanvas.height = SH_;
  signCtx = signCanvas.getContext('2d'); signCtx.fillStyle = '#000'; signCtx.fillRect(0, 0, SW_, SH_);
  BOXES.forEach(([jp, en], i) => paintBox(slotRect(i, ROWS - 1), jp, en));
  EXT = new Buf(); SIGN = new Buf(); GLASS = new Buf(); SPILL = new Buf();
  let si = 0;
  for (const room of ROOMS) {
    if (!room.shell || isCustom(room)) continue;
    const g = new THREE.Group(); g.name = 'room-' + room.id + '-furniture'; G.scene.add(g);
    const st = { room, group: g, shell: null, door: null, c: new THREE.Vector3(room.cx, room.y + room.h * 0.5, room.cz) };
    ROOMSTATE.set(room, st); RLIST.push(st);
    try {
      if (room.shell.upper) buildSkydeck(room);
      else { room.shell.signIdx = si++; buildStreetRoom(room); }
    } catch (e) { console.error('[rooms] ' + room.id, e); }
  }
  // shared meshes
  extMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
  signTex = new THREE.CanvasTexture(signCanvas); signTex.colorSpace = THREE.SRGBColorSpace; signTex.anisotropy = 4;
  signMat = new THREE.MeshBasicMaterial({ map: signTex, vertexColors: true, toneMapped: true });
  glassMat = new THREE.MeshStandardMaterial({ color: 0x5f7280, transparent: true, opacity: 0.24, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });
  spillMat = new THREE.MeshBasicMaterial({ map: spillTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  leafMat = new THREE.MeshStandardMaterial({ color: 0xb4b9be, roughness: 0.4, metalness: 0.6 });
  const add = (B, mat, name, uv = true) => {
    if (!B.v) return null;
    const m = new THREE.Mesh(B.geo(uv), mat); m.name = name; m.castShadow = false; m.receiveShadow = false;
    m.matrixAutoUpdate = false; m.updateMatrix(); G.scene.add(m); return m;
  };
  const ext = add(EXT, extMat, 'rooms-fronts', false); if (ext) ext.userData.noMirror = true;
  add(SIGN, signMat, 'rooms-signs');
  const gl = add(GLASS, glassMat, 'rooms-glass', false); if (gl) { gl.userData.noMirror = true; gl.renderOrder = 2; }
  const sp = add(SPILL, spillMat, 'rooms-spill'); if (sp) { sp.layers.set(LAYER.GROUND); sp.renderOrder = 5; }
  // sliding door leaves: one frame + one glass instanced mesh for every leaf of every street door
  if (DOORS.length) {
    const LW = DW / 2 + 0.045, LH = DOOR_TOP - 0.01, t = 0.04, fw = 0.05;
    const fB = new Buf(), gB = new Buf(), c1 = grey(1);
    fB.box(0, 0, -t / 2, fw, LH, t / 2, c1); fB.box(LW - fw, 0, -t / 2, LW, LH, t / 2, c1);
    fB.box(fw, 0, -t / 2, LW - fw, 0.1, t / 2, c1); fB.box(fw, LH - 0.06, -t / 2, LW - fw, LH, t / 2, c1);
    fB.box(LW - fw - 0.03, 0.95, t / 2, LW - fw - 0.01, 1.15, t / 2 + 0.02, c1); // pull bar
    gB.quad([fw, 0.1, 0], [LW - fw, 0.1, 0], [LW - fw, LH - 0.06, 0], [fw, LH - 0.06, 0], [0, 0, 1], c1, null);
    const fg = fB.geo(false); fg.deleteAttribute('color');
    const gg = gB.geo(false); gg.deleteAttribute('color');
    leafFrame = new THREE.InstancedMesh(fg, leafMat, DOORS.length * 2);
    leafGlass = new THREE.InstancedMesh(gg, glassMat, DOORS.length * 2);
    for (const m of [leafFrame, leafGlass]) { m.name = 'rooms-door-leaves'; m.castShadow = m.receiveShadow = false; m.userData.noMirror = true; m.frustumCulled = false; G.scene.add(m); }
    leafGlass.renderOrder = 2;
    for (const r of DOORS) placeLeaves(r, 0);
    leafFrame.instanceMatrix.needsUpdate = leafGlass.instanceMatrix.needsUpdate = true;
  }
  syncRooms();
  if (!low) {
    light = new THREE.PointLight(0xffffff, 0, 16, 2); light.castShadow = false; light.name = 'rooms.light';
    light.position.set(0, -50, 0); G.scene.add(light);
  }
  update(0);
}
function placeLeaves(room, o) {
  const st = ROOMSTATE.get(room), d = st.door, n = room.door, yaw = Math.atan2(n.nx, n.nz);
  _q.setFromAxisAngle(_up, yaw);
  const half = DW / 2, ul = -half - 0.03 - o * half * 0.98, ur = -0.015 + o * half * 0.98;
  for (let k = 0; k < 2; k++) {
    const w = toWorld(room, k ? ur : ul, LEAF_V, _w);
    _p.set(w.x, room.y + 0.005, w.z); _m.compose(_p, _q, _s);
    leafFrame.setMatrixAt(d.idx + k, _m); leafGlass.setMatrixAt(d.idx + k, _m);
  }
  d.shown = o;
}
/** Sliding-door opening 0..1 of a street room (0 for upper rooms). */
export function doorOpen(room) { if (isCustom(room)) return 1; const s = ROOMSTATE.get(room); return s && s.door ? s.door.o : 0; }
const isCustom = room => !!(room && room.data && room.data.custom);
let knownRooms = 0;
/** Rooms registered after init (custom rooms, tower.js): give each a state (group, culling, light), never a shell. */
function syncRooms() {
  if (ROOMS.length === knownRooms) return;
  knownRooms = ROOMS.length;
  for (let i = 0; i < ROOMS.length; i++) {
    const room = ROOMS[i];
    if (!room || ROOMSTATE.has(room)) continue;
    group(room);
  }
}
/** The THREE.Group holding a room's furniture (world coordinates). */
export function group(room) {
  let s = ROOMSTATE.get(room);
  if (!s) { // before init (or a room without a shell): still hand out a group
    const g = new THREE.Group(); g.name = 'room-' + (room && room.id) + '-furniture'; if (G.scene) G.scene.add(g);
    s = { room, group: g, shell: null, door: null, custom: isCustom(room), c: new THREE.Vector3(room.cx, room.y + room.h * 0.5, room.cz) }; ROOMSTATE.set(room, s); RLIST.push(s);
  }
  return s.group;
}
/** Replace a room's floor / wall / ceiling finish: values are finish names or THREE.Textures (UVs in metres). */
export function setFinish(room, f = {}) {
  const s = ROOMSTATE.get(room); if (!s || !s.shell) return;
  const pickTex = v => (v && v.isTexture ? v : finishTexture(v));
  if (f.floor) s.shell.floor.material = floorMat(pickTex(f.floor), room.kind);
  if (f.wall) s.shell.walls.material = litTexMat(pickTex(f.wall), { kind: room.kind, vertexColors: true });
  if (f.ceiling) s.shell.ceiling.material = litTexMat(pickTex(f.ceiling), { kind: room.kind, vertexColors: true });
}

let lastNight = -1, lightRoom = null, lightI = 0;
export function update(dt) {
  const night = G.env ? G.env.night : 1;
  if (Math.abs(night - lastNight) > 0.002) {
    lastNight = night; nightK = 0.55 + 0.45 * night;
    for (let i = 0; i < litList.length; i++) litList[i].emissiveIntensity = litList[i].userData.glow * nightK;
    if (signMat) signMat.color.setScalar(0.45 + night * 1.15);
    if (spillMat) spillMat.color.setScalar(0.1 + night * 0.9);
  }
  syncRooms();
  const cam = G.camera ? G.camera.position : null;
  if (!cam) return;
  // furniture culling + nearest room for the light
  let best = null, bd = 25 * 25;
  for (let i = 0; i < RLIST.length; i++) {
    const s = RLIST[i], room = s.room, d2 = cam.distanceToSquared(s.c);
    let seen = true, furn = true; // street rooms are only visible through their glass front: skip them from behind the facade
    if (!s.custom && room.shell && room.door) {
      const n = room.door, front = (cam.x - n.x) * n.nx + (cam.z - n.z) * n.nz;
      const inside = cam.x > room.x0 - 0.6 && cam.x < room.x1 + 0.6 && cam.z > room.z0 - 0.6 && cam.z < room.z1 + 0.6;
      seen = inside || (front > -0.3 && d2 < 160 * 160);
      // round 3.1 (pfs): furniture also needs a view through the glass — not from far along the pavement at a grazing
      // angle (the glass front then shows the street's reflection, not the room). Hysteresis (shown → stays until 74 m
      // / 6°; hidden → comes back inside 68 m / 10°) so nothing flickers while he walks past a shop window.
      if (!inside) {
        const was = s.furn !== false, hd = Math.hypot(cam.x - n.x, cam.z - n.z), c = front / Math.max(hd, 1e-3);
        const dMax = was ? 74 : 68, cMin = was ? 0.1 : 0.17;
        furn = seen && d2 < dMax * dMax && (hd < 14 || c > cMin);
      }
    }
    s.furn = furn;
    if (s.shell && s.shell.vis !== seen) { const q = s.shell; q.vis = seen; q.floor.visible = q.walls.visible = q.ceiling.visible = seen; if (q.trim) q.trim.visible = seen; }
    s.group.visible = seen && furn && d2 < (s.custom || !room.door ? 70 * 70 : 74 * 74) && !(room.upper && cam.y < room.y - 8);
    const dx = Math.max(room.x0 - cam.x, 0, cam.x - room.x1), dz = Math.max(room.z0 - cam.z, 0, cam.z - room.z1);
    const dy = Math.max(room.y - cam.y, 0, cam.y - (room.y + room.h));
    const e2 = dx * dx + dz * dz + dy * dy * 4;
    if (e2 < bd && (s.shell || s.custom)) { bd = e2; best = room; }
  }
  // doors
  const p = G.player, onFoot = p && !p.inVehicle && !p.dead && p.pos;
  let changed = false;
  for (let i = 0; i < DOORS.length; i++) {
    const room = DOORS[i], d = ROOMSTATE.get(room).door, n = room.door;
    let want = false;
    if (onFoot && Math.abs(p.pos.y - room.y) < 2) {
      const dist = Math.hypot(p.pos.x - n.x, p.pos.z - n.z);
      want = dist < 2.4 + Math.min(2.2, (p.speed || 0) * 0.35);
    }
    if (want !== d.want) { d.want = want; G.emit && G.emit('door', { room, open: want }); }
    if (dt > 0) d.o = clamp(d.o + (want ? 3.2 : -1.6) * dt, 0, 1);
    else d.o = want ? 1 : d.o;
    if (Math.abs(d.o - d.shown) > 1e-4) { placeLeaves(room, d.o * d.o * (3 - 2 * d.o)); d.shown = d.o; changed = true; }
  }
  if (changed) { leafFrame.instanceMatrix.needsUpdate = true; leafGlass.instanceMatrix.needsUpdate = true; }
  // the one interior light
  if (light) {
    const target = best ? lightOf(best.kind).intensity * (0.5 + 0.5 * night) : 0;
    if (best !== lightRoom) {
      if (lightI < 0.5 || !lightRoom) { lightRoom = best; if (best) { light.position.set(best.cx, best.y + best.h - 0.3, best.cz); light.color.setHex(lightOf(best.kind).color); light.distance = Math.max(12, Math.hypot(best.x1 - best.x0, best.z1 - best.z0) * 1.1); } }
      else lightI = dt > 0 ? damp(lightI, 0, 10, dt) : 0;
    } else lightI = dt > 0 ? damp(lightI, target, 4, dt) : target;
    light.intensity = lightRoom ? lightI : 0;
  }
}
