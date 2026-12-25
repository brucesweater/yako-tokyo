// layout.js — THE MAP. Roads, blocks, lanes, signals, points of interest, static collision.
// Pure data + math (no three.js). Units: metres. X = east, Z = south (north is -Z), Y = up.
// Heading `yaw`: forward = (sin yaw, cos yaw) in (x,z). Left of forward = (cos yaw, -sin yaw).
// Japan drives on the LEFT.

export const SW = 3.2;        // sidewalk width (outer ring of every block)
export const CURB = 0.15;     // sidewalk / lot height above road
export const CW_GAP = 1.0;    // gap between intersection box edge and crosswalk
export const CW_W = 4.0;      // crosswalk width
export const STOP_BACK = 6.2; // stop line distance before the intersection box edge

const CLS = {
  avenue: { w: 18, lanes: 2, speed: 13.5 },
  street: { w: 9, lanes: 1, speed: 10 },
  lane: { w: 6.5, lanes: 1, speed: 6.5 },
};
function road(c, cls, name, jp) {
  const k = CLS[cls];
  return { c, cls, w: k.w, hw: k.w / 2, lanes: k.lanes, speed: k.speed, name, jp };
}
/** Roads running north–south (constant x = c), west → east. */
export const XROADS = [
  road(-250, 'street', 'West Ring', '西環状通り'),
  road(-170, 'lane', 'Suzu Lane', '鈴ノ小径'),
  road(-90, 'street', 'Tsubaki Street', '椿通り'),
  road(0, 'avenue', 'Akari Avenue', '灯大通り'),
  road(90, 'lane', 'Beni Alley', '紅小路'),
  road(170, 'street', 'Kagura Street', '神楽通り'),
  road(250, 'street', 'East Ring', '東環状通り'),
];
/** Roads running east–west (constant z = c), north → south. */
export const ZROADS = [
  road(-250, 'street', 'Station Front', '駅前通り'),
  road(-160, 'street', 'Kitamachi Street', '北町通り'),
  road(-80, 'lane', 'Lantern Lane', '提灯横丁'),
  road(0, 'avenue', 'Chuo Avenue', '中央大通り'),
  road(80, 'street', 'Minami Street', '南通り'),
  road(160, 'avenue', 'Shiomi Avenue', '汐見大通り'),
  road(250, 'street', 'Canal Road', '運河通り'),
];
XROADS.forEach((r, i) => (r.i = i));
ZROADS.forEach((r, i) => (r.i = i));
const NX = XROADS.length, NZ = ZROADS.length;

/** Outer curb of the ring roads. Inside this square = the playable grid. */
export const BOUND = { x0: -254.5, x1: 254.5, z0: -254.5, z1: 254.5 };
/** Perimeter: N/W/E = sidewalk (SW wide) then a wall of buildings (north = rail viaduct). South = promenade then canal. */
export const PERIM = { wall: 258, promenadeZ: 259.6, waterZ0: 260.5, waterZ1: 310 };
/** Elevated railway along the north edge (built by landmarks.js). */
export const RAIL = { z: -272, y: 7.2, w: 9, x0: -340, x1: 340, platform: { x0: -60, x1: 60 } };

// ───────────────────────── intersections & directed road edges ─────────────────────────
/** NODES[j*7+i]: {id,i,j,x,z,hx,hz,scramble,out:[edge],offset}. hx/hz = half size of the intersection box. */
export const NODES = [];
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  NODES.push({ id: j * NX + i, i, j, x: XROADS[i].c, z: ZROADS[j].c, hx: XROADS[i].hw, hz: ZROADS[j].hw,
    scramble: i === 3 && j === 3, out: [], offset: (i * 5 + j * 9) % 34 });
}
export const nodeAt = (i, j) => NODES[j * NX + i];
export const SCRAMBLE = nodeAt(3, 3);

/** EDGES: directed carriageways between neighbouring intersections.
 * {id,from,to,road,axis:'ns'|'ew',dx,dz,yaw,ax,az,bx,bz,len,lanes,speed,lx,lz,stopS}
 * a = where it leaves the `from` box, b = where it enters the `to` box (both on the road centre line).
 * (lx,lz) = unit vector to the LEFT of travel. stopS = distance along the edge of the stop line. */
export const EDGES = [];
function addEdge(from, to, rd, axis) {
  const dx = Math.sign(to.x - from.x), dz = Math.sign(to.z - from.z);
  const ax = from.x + dx * from.hx, az = from.z + dz * from.hz;
  const bx = to.x - dx * to.hx, bz = to.z - dz * to.hz;
  const yaw = Math.atan2(dx, dz);
  const len = Math.abs(bx - ax) + Math.abs(bz - az);
  const e = { id: EDGES.length, from: from.id, to: to.id, road: rd, axis, dx, dz, yaw, ax, az, bx, bz, len,
    lanes: rd.lanes, speed: rd.speed, lx: Math.cos(yaw), lz: -Math.sin(yaw), stopS: len - STOP_BACK };
  EDGES.push(e); from.out.push(e);
}
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
  const n = nodeAt(i, j);
  if (i + 1 < NX) { addEdge(n, nodeAt(i + 1, j), ZROADS[j], 'ew'); addEdge(nodeAt(i + 1, j), n, ZROADS[j], 'ew'); }
  if (j + 1 < NZ) { addEdge(n, nodeAt(i, j + 1), XROADS[i], 'ns'); addEdge(nodeAt(i, j + 1), n, XROADS[i], 'ns'); }
}
/** Lateral offset (to the left of the centre line) of lane `lane` (0 = inner, lanes-1 = kerb side). */
export function laneOffset(e, lane) {
  return e.lanes === 1 ? e.road.w * 0.25 : (lane === 0 ? 2.2 : 5.7);
}
/** World point at distance s along edge e in the given lane. Writes {x,z} into out. */
export function lanePoint(e, lane, s, out = {}) {
  const o = laneOffset(e, lane);
  out.x = e.ax + e.dx * s + e.lx * o; out.z = e.az + e.dz * s + e.lz * o;
  return out;
}
/** Edges a vehicle may take after edge e (no U-turn unless it is the only way). */
export function nextEdges(e) {
  const outs = NODES[e.to].out.filter(o => o.to !== e.from);
  return outs.length ? outs : NODES[e.to].out;
}
/** Nearest intersection to a point. */
export function nearestNode(x, z) {
  let best = NODES[0], bd = 1e9;
  for (const n of NODES) { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; best = n; } }
  return best;
}
/** Nearest directed edge + lane position for a point on/near a road, travelling roughly along `yaw` (optional).
 * Returns {edge, s, lane, dist} or null. */
export function nearestEdge(x, z, yaw) {
  let best = null, bd = 1e9;
  for (const e of EDGES) {
    const rx = x - e.ax, rz = z - e.az;
    const s = rx * e.dx + rz * e.dz; if (s < -8 || s > e.len + 8) continue;
    const lat = rx * e.lx + rz * e.lz; // + = left of centre line = this direction's side
    if (lat < -1 || lat > e.road.hw + 2) continue;
    let d = Math.abs(lat - e.road.w * 0.25);
    if (yaw !== undefined) d += (1 - Math.cos(yaw - e.yaw)) * 20;
    if (d < bd) { bd = d; best = { edge: e, s: Math.max(0, Math.min(e.len, s)), lane: e.lanes === 2 && lat > 3.95 ? 1 : 0, dist: d }; }
  }
  return best;
}

// ───────────────────────── traffic signals ─────────────────────────
// Every intersection is signalised. state.ns / state.ew: 'G' | 'Y' | 'R' for vehicles travelling along that axis.
// state.pedNS / state.pedEW: 'walk' | 'flash' | 'stop' for pedestrians WALKING along that axis (i.e. crossing the other road).
// The scramble (centre) has an extra all-way pedestrian phase: state.scramble = 'walk' | 'flash' | 'stop'.
const st = (ns, ew, pedNS, pedEW, scramble = 'stop') => Object.freeze({ ns, ew, pedNS, pedEW, scramble });
const PH_NORMAL = [
  [9, st('G', 'R', 'walk', 'stop')], [4, st('G', 'R', 'flash', 'stop')], [2, st('Y', 'R', 'stop', 'stop')], [2, st('R', 'R', 'stop', 'stop')],
  [9, st('R', 'G', 'stop', 'walk')], [4, st('R', 'G', 'stop', 'flash')], [2, st('R', 'Y', 'stop', 'stop')], [2, st('R', 'R', 'stop', 'stop')],
];
const PH_SCRAMBLE = [
  [14, st('G', 'R', 'stop', 'stop')], [2, st('Y', 'R', 'stop', 'stop')], [1.5, st('R', 'R', 'stop', 'stop')],
  [14, st('R', 'G', 'stop', 'stop')], [2, st('R', 'Y', 'stop', 'stop')], [1.5, st('R', 'R', 'stop', 'stop')],
  [11, st('R', 'R', 'walk', 'walk', 'walk')], [5, st('R', 'R', 'flash', 'flash', 'flash')],
];
const total = ph => ph.reduce((a, p) => a + p[0], 0);
export const SIGNAL_T = total(PH_NORMAL), SCRAMBLE_T = total(PH_SCRAMBLE);
/** Signal state of intersection `node` at sim time t (seconds, use G.time). Returns a frozen shared object. */
export function signalState(node, t) {
  const ph = node.scramble ? PH_SCRAMBLE : PH_NORMAL;
  let u = (t + node.offset) % (node.scramble ? SCRAMBLE_T : SIGNAL_T);
  for (const p of ph) { if (u < p[0]) return p[1]; u -= p[0]; }
  return ph[0][1];
}
/** Seconds left in the current phase (for countdown displays). */
export function signalRemaining(node, t) {
  const ph = node.scramble ? PH_SCRAMBLE : PH_NORMAL;
  let u = (t + node.offset) % (node.scramble ? SCRAMBLE_T : SIGNAL_T);
  for (const p of ph) { if (u < p[0]) return p[0] - u; u -= p[0]; }
  return 0;
}
/** Crosswalks of a node: [{ax,az,bx,bz,axis}] kerb-to-kerb centre lines. axis = direction pedestrians walk ('ns'|'ew').
 * The scramble also has two diagonals with axis 'diag'. */
export function crosswalks(node) {
  const out = [], { x, z, hx, hz, i, j } = node, o = CW_GAP + CW_W / 2;
  if (j > 0) out.push({ ax: x - hx, az: z - hz - o, bx: x + hx, bz: z - hz - o, axis: 'ew', arm: 'n' });
  if (j < NZ - 1) out.push({ ax: x - hx, az: z + hz + o, bx: x + hx, bz: z + hz + o, axis: 'ew', arm: 's' });
  if (i > 0) out.push({ ax: x - hx - o, az: z - hz, bx: x - hx - o, bz: z + hz, axis: 'ns', arm: 'w' });
  if (i < NX - 1) out.push({ ax: x + hx + o, az: z - hz, bx: x + hx + o, bz: z + hz, axis: 'ns', arm: 'e' });
  if (node.scramble) {
    out.push({ ax: x - hx - 1, az: z - hz - 1, bx: x + hx + 1, bz: z + hz + 1, axis: 'diag' });
    out.push({ ax: x + hx + 1, az: z - hz - 1, bx: x - hx - 1, bz: z + hz + 1, axis: 'diag' });
  }
  return out;
}

// ───────────────────────── blocks ─────────────────────────
// kind: R residential · M mixed mid-rise shops (zakkyo) · C core towers around the scramble · N neon nightlife
//       O office/bay towers · S shrine · P park
const KIND = [ // [j north→south][i west→east]
  ['R', 'M', 'M', 'M', 'N', 'N'],
  ['R', 'R', 'M', 'C', 'N', 'N'],
  ['S', 'R', 'C', 'C', 'N', 'M'],
  ['T', 'P', 'C', 'C', 'M', 'O'],   // T = the Tokyo Tower block (round 3): tower.js builds it, buildings.js / signs.js skip it
  ['R', 'R', 'M', 'M', 'O', 'O'],
  ['M', 'M', 'O', 'O', 'O', 'O'],
];
export const DISTRICTS = {
  akari: { name: 'Akarimachi', jp: '灯町' },
  beni: { name: 'Beni-kōji', jp: '紅小路' },
  suzu: { name: 'Suzunomori', jp: '鈴ノ森' },
  shiomi: { name: 'Shiomi', jp: '汐見' },
  kita: { name: 'Kitaguchi', jp: '北口' },
};
function districtOf(i, j) {
  if (i <= 1) return 'suzu';
  if (i >= 4 && j <= 2) return 'beni';
  if (j >= 4 || (i >= 4 && j === 3)) return 'shiomi';
  if (j === 0) return 'kita';
  return 'akari';
}
/** BLOCKS[j*6+i]: {id,i,j,x0,x1,z0,z1 (kerb lines),cx,cz,kind,district,reserved:[{x0,x1,z0,z1,use}]}.
 * The outer SW metres are sidewalk; the rest is the building lot. `reserved` rects must stay free of buildings. */
export const BLOCKS = [];
for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) {
  const x0 = XROADS[i].c + XROADS[i].hw, x1 = XROADS[i + 1].c - XROADS[i + 1].hw;
  const z0 = ZROADS[j].c + ZROADS[j].hw, z1 = ZROADS[j + 1].c - ZROADS[j + 1].hw;
  BLOCKS.push({ id: j * (NX - 1) + i, i, j, x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2,
    kind: KIND[j][i], district: districtOf(i, j), reserved: [] });
}
export const blockIJ = (i, j) => BLOCKS[j * (NX - 1) + i];

/** Coin-parking lots carved into blocks: {block,x0,x1,z0,z1,side,spots:[{x,z,yaw}]}. Cars park nose-out. */
export const PARKING = [];
function addLot(i, j, side, off = 0, n = 5) {
  const b = blockIJ(i, j), half = n * 1.4 + 0.6, D = 9.5;
  let r, spots = [];
  if (side === 'n' || side === 's') {
    const cx = b.cx + off, z0 = side === 'n' ? b.z0 + SW : b.z1 - SW - D;
    r = { x0: cx - half, x1: cx + half, z0, z1: z0 + D };
    for (let k = 0; k < n; k++) spots.push({ x: cx + (k - (n - 1) / 2) * 2.8, z: side === 'n' ? z0 + 4.6 : z0 + D - 4.6, yaw: side === 'n' ? Math.PI : 0 });
  } else {
    const cz = b.cz + off, x0 = side === 'w' ? b.x0 + SW : b.x1 - SW - D;
    r = { x0, x1: x0 + D, z0: cz - half, z1: cz + half };
    for (let k = 0; k < n; k++) spots.push({ x: side === 'w' ? x0 + 4.6 : x0 + D - 4.6, z: cz + (k - (n - 1) / 2) * 2.8, yaw: side === 'w' ? -Math.PI / 2 : Math.PI / 2 });
  }
  r.use = 'parking'; b.reserved.push(r);
  PARKING.push({ block: b.id, ...r, side, spots });
}
addLot(3, 4, 'n', -17);  // PARKING[0] — the player's starter car lives in spot 2
addLot(1, 1, 's', 6);
addLot(0, 4, 'e', -8, 4);
addLot(5, 2, 'w', 10);
addLot(1, 5, 'n', 0, 6);
addLot(4, 0, 's', -12, 4);
addLot(4, 4, 'w', -14, 6);
addLot(2, 0, 's', 8, 4);
// Koban (police box) on the north-east corner of the scramble, built by landmarks.js
{ const b = blockIJ(3, 2); b.reserved.push({ x0: b.x0 + SW, x1: b.x0 + SW + 7, z0: b.z1 - SW - 6, z1: b.z1 - SW, use: 'koban' }); }
// Body shop drive-in bay (repairs + respray), block (5,4) west side
{ const b = blockIJ(5, 4); b.reserved.push({ x0: b.x0 + SW, x1: b.x0 + SW + 11, z0: b.cz - 5, z1: b.cz + 5, use: 'garage' }); }

/** Points of interest (all on sidewalks unless noted). yaw = facing of a person standing there. */
export const POI = {
  start: { x: 34.6, z: 85.9, yaw: -0.52, name: 'Coin Parking', jp: 'コインパーキング' }, // v2: on the pavement 7 m from the starter car
  scramble: { x: 11.3, z: 11.6, yaw: -Math.PI * 0.75, name: 'Scramble', jp: '灯町スクランブル' },
  starterCar: { ...PARKING[0].spots[2], name: 'Coin Parking', jp: 'コインパーキング' },
  koban: { x: 11.0, z: -13.0, yaw: Math.PI * 0.75, name: 'Akarimachi Koban', jp: '灯町交番' },
  hospital: { x: -47, z: 170.6, yaw: Math.PI, name: 'Shiomi Hospital', jp: '汐見病院' },
  ramen: { x: 130, z: -84.9, yaw: 0, name: 'Ramen Tatsu', jp: 'らーめん 辰' },
  garage: { x: 183, z: blockIJ(5, 4).cz, yaw: -Math.PI / 2, name: 'Kagura Body Shop', jp: '神楽板金', drive: true },
  taxi: { x: 22, z: -243.9, yaw: Math.PI, name: 'Station Taxi Rank', jp: 'タクシーのりば' },
  courier: { x: -130, z: 170.6, yaw: Math.PI, name: 'Kuroneko-ya Depot', jp: '配送センター' },
  race: { x: -200, z: 247.75, yaw: Math.PI / 2, name: 'Canal Sprint', jp: '運河スプリント', road: true },
  shrine: { x: blockIJ(0, 2).cx, z: blockIJ(0, 2).cz, yaw: 0, name: 'Suzunomori Shrine', jp: '鈴ノ森神社' },
  station: { x: 0, z: -256.5, yaw: 0, name: 'Akarimachi Station', jp: '灯町駅' },
  tower: { x: blockIJ(0, 3).cx, z: blockIJ(0, 3).cz, yaw: 0, name: 'Tokyo Tower', jp: '東京タワー' },
};
/** Round 3: the lot the Tokyo Tower stands on (block (0,3): Chuo Avenue to the north, Minami Street to the south,
 * West Ring to the west, Suzu Lane and the park to the east). Inside the sidewalk ring. */
export const TOWER_SITE = (() => { const b = blockIJ(0, 3); return { block: b.id, x0: b.x0 + SW, x1: b.x1 - SW, z0: b.z0 + SW, z1: b.z1 - SW, cx: b.cx, cz: b.cz }; })();

// ───────────────────────── surface queries ─────────────────────────
function inRoad(v, roads) { for (const r of roads) if (Math.abs(v - r.c) <= r.hw) return r; return null; }
/** 'road' | 'sidewalk' | 'lot' | 'water' | 'out' */
export function surfaceAt(x, z) {
  if (x < BOUND.x0 || x > BOUND.x1 || z < BOUND.z0 || z > BOUND.z1) {
    if (z > BOUND.z1) return z < PERIM.waterZ0 ? 'sidewalk' : (z < PERIM.waterZ1 ? 'water' : 'out');
    const d = Math.max(BOUND.x0 - x, x - BOUND.x1, BOUND.z0 - z);
    return d <= SW ? 'sidewalk' : 'out';
  }
  if (inRoad(x, XROADS) || inRoad(z, ZROADS)) return 'road';
  const b = blockAt(x, z); if (!b) return 'road';
  return (x - b.x0 < SW || b.x1 - x < SW || z - b.z0 < SW || b.z1 - z < SW) ? 'sidewalk' : 'lot';
}
/** Ground height: 0 on roads, CURB elsewhere. */
export function groundY(x, z) {
  if (x < BOUND.x0 || x > BOUND.x1 || z < BOUND.z0 || z > BOUND.z1) return CURB;
  return (inRoad(x, XROADS) || inRoad(z, ZROADS)) ? 0 : CURB;
}
/** Road object under a point (avenue wins at intersections) or null. */
export function roadAt(x, z) {
  const a = inRoad(x, XROADS), b = inRoad(z, ZROADS);
  if (a && b) return a.w >= b.w ? a : b;
  return a || b;
}
/** Block containing a point, or null (roads / outside). */
export function blockAt(x, z) {
  for (const b of BLOCKS) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return b;
  return null;
}
/** District record {name,jp,id} for any point (roads use the nearest block). */
export function districtAt(x, z) {
  let best = BLOCKS[0], bd = 1e9;
  for (const b of BLOCKS) {
    const dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1), d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = b; }
  }
  return { id: best.district, ...DISTRICTS[best.district] };
}

// ───────────────────────── static collision (2D, with heights) ─────────────────────────
// Everything solid registers here: buildings (boxes), poles/trees/vending machines (circles or small boxes).
const CELL = 20, GMIN = -340, GN = 34;
const grid = Array.from({ length: GN * GN }, () => []);
export const COLLIDERS = [];
let stamp = 0;
const ci = v => Math.max(0, Math.min(GN - 1, Math.floor((v - GMIN) / CELL)));
function insert(c) {
  COLLIDERS.push(c); c.stamp = 0;
  for (let gz = ci(c.z0); gz <= ci(c.z1); gz++) for (let gx = ci(c.x0); gx <= ci(c.x1); gx++) grid[gz * GN + gx].push(c);
  return c;
}
/** Axis-aligned solid box. h = height (m). Things lower than the querier's minH are ignored. Returns the collider. */
export function addBox(x0, z0, x1, z1, h = 20, tag = '') {
  return insert({ t: 0, x0: Math.min(x0, x1), z0: Math.min(z0, z1), x1: Math.max(x0, x1), z1: Math.max(z0, z1), h, tag });
}
/** Solid vertical cylinder. */
export function addCircle(x, z, r, h = 3, tag = '') {
  return insert({ t: 1, x, z, r, x0: x - r, z0: z - r, x1: x + r, z1: z + r, h, tag });
}
export function removeCollider(c) {
  for (const cell of grid) { const k = cell.indexOf(c); if (k >= 0) cell.splice(k, 1); }
  const k = COLLIDERS.indexOf(c); if (k >= 0) COLLIDERS.splice(k, 1);
}
const _near = [];
function gather(x0, z0, x1, z1) {
  _near.length = 0; stamp++;
  for (let gz = ci(z0); gz <= ci(z1); gz++) for (let gx = ci(x0); gx <= ci(x1); gx++) {
    const cell = grid[gz * GN + gx];
    for (let k = 0; k < cell.length; k++) { const c = cell[k]; if (c.stamp !== stamp) { c.stamp = stamp; _near.push(c); } }
  }
  return _near;
}
const _res = { hit: false, nx: 0, nz: 0, depth: 0, tag: '', collider: null };
/** Push the circle (p.x,p.z,r) out of all colliders taller than minH. MUTATES p. Returns a shared result
 * {hit,nx,nz,depth,tag,collider} — (nx,nz) is the push-out normal of the deepest contact. */
export function resolveCircle(p, r, minH = 0.4) {
  _res.hit = false; _res.depth = 0; _res.collider = null; _res.tag = '';
  for (let it = 0; it < 2; it++) {
    const near = gather(p.x - r, p.z - r, p.x + r, p.z + r);
    let any = false;
    for (let k = 0; k < near.length; k++) {
      const c = near[k]; if (c.h <= minH) continue;
      let nx, nz, depth;
      if (c.t === 1) {
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), rr = r + c.r;
        if (d >= rr) continue;
        if (d > 1e-6) { nx = dx / d; nz = dz / d; } else { nx = 1; nz = 0; }
        depth = rr - d;
      } else {
        const qx = Math.max(c.x0, Math.min(c.x1, p.x)), qz = Math.max(c.z0, Math.min(c.z1, p.z));
        const dx = p.x - qx, dz = p.z - qz, d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) { const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; depth = r - d; }
        else { // centre inside the box: leave by the nearest face
          const l = p.x - c.x0, rgt = c.x1 - p.x, t = p.z - c.z0, b = c.z1 - p.z, m = Math.min(l, rgt, t, b);
          nx = 0; nz = 0;
          if (m === l) nx = -1; else if (m === rgt) nx = 1; else if (m === t) nz = -1; else nz = 1;
          depth = m + r;
        }
      }
      p.x += nx * depth; p.z += nz * depth; any = true;
      if (depth > _res.depth) { _res.hit = true; _res.nx = nx; _res.nz = nz; _res.depth = depth; _res.tag = c.tag; _res.collider = c; }
    }
    if (!any) break;
  }
  return _res;
}
/** True if a circle would overlap any collider taller than minH. */
export function isBlocked(x, z, r, minH = 0.4) {
  const near = gather(x - r, z - r, x + r, z + r);
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (c.h <= minH) continue;
    if (c.t === 1) { if (Math.hypot(x - c.x, z - c.z) < r + c.r) return true; }
    else { const qx = Math.max(c.x0, Math.min(c.x1, x)), qz = Math.max(c.z0, Math.min(c.z1, z)); if ((x - qx) ** 2 + (z - qz) ** 2 < r * r) return true; }
  }
  return false;
}
/** First hit along the segment (x0,z0)→(x1,z1) against colliders taller than minH. Returns t in [0,1] (1 = clear).
 * Use for camera collision and line of sight. Keep segments short (< 120 m). */
export function segmentHit(x0, z0, x1, z1, minH = 2) {
  const near = gather(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1));
  const dx = x1 - x0, dz = z1 - z0; let best = 1;
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (c.h <= minH) continue;
    if (c.t === 1) {
      const fx = x0 - c.x, fz = z0 - c.z, a = dx * dx + dz * dz, b = 2 * (fx * dx + fz * dz), cc = fx * fx + fz * fz - c.r * c.r;
      const disc = b * b - 4 * a * cc; if (disc < 0 || a < 1e-9) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a); if (t >= 0 && t < best) best = t;
    } else {
      let t0 = 0, t1 = 1;
      if (Math.abs(dx) < 1e-9) { if (x0 < c.x0 || x0 > c.x1) continue; }
      else { let a = (c.x0 - x0) / dx, b = (c.x1 - x0) / dx; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (Math.abs(dz) < 1e-9) { if (z0 < c.z0 || z0 > c.z1) continue; }
      else { let a = (c.z0 - z0) / dz, b = (c.z1 - z0) / dz; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (t0 <= t1 && t0 < best) best = t0;
    }
  }
  return best;
}
/** Colliders overlapping an AABB (shared array — copy if you keep it). */
export function collidersIn(x0, z0, x1, z1) { return gather(x0, z0, x1, z1); }

// ───────────────────────── v2: enterable rooms, interaction spots, road routes ─────────────────────────
/** Rooms the player can walk into. buildings.js registers one per hollowed shop / flat with addRoom() in its init().
 * {id, kind, name, jp, x0, z0, x1, z1 (inner floor rectangle), cx, cz, y (floor height: CURB for street-level rooms),
 *  h (clear height), side ('n'|'s'|'e'|'w': the wall with the street door; null for upper rooms),
 *  door: {x, z, nx, nz, w} | null (centre of the doorway on the facade line, outward unit normal, clear width),
 *  block, upper (true when y > 1), solids: [{x0,z0,x1,z1}] (UPPER rooms only: obstacles inside; street-level rooms use the
 *  normal collision grid), data: {} (free for the furnishing module)} */
export const ROOMS = [];
export function addRoom(r) {
  const room = { kind: 'shop', name: '', jp: '', y: CURB, h: 2.9, side: null, door: null, block: -1, solids: [], data: {}, ...r };
  room.x0 = Math.min(r.x0, r.x1); room.x1 = Math.max(r.x0, r.x1); room.z0 = Math.min(r.z0, r.z1); room.z1 = Math.max(r.z0, r.z1);
  room.cx = (room.x0 + room.x1) / 2; room.cz = (room.z0 + room.z1) / 2; room.upper = room.y > 1;
  if (!room.id) room.id = room.kind + '-' + (ROOMS.filter(q => q.kind === room.kind).length + 1);
  ROOMS.push(room); return room;
}
/** Room containing the point, or null. y = height of the thing you ask about (stacked rooms resolve by height);
 * m = margin in metres added on every side. */
export function roomAt(x, z, y = CURB, m = 0) {
  for (const r of ROOMS) {
    if (x < r.x0 - m || x > r.x1 + m || z < r.z0 - m || z > r.z1 + m) continue;
    if (y >= r.y - 0.6 && y <= r.y + r.h + 0.3) return r;
  }
  return null;
}
export const roomById = id => ROOMS.find(r => r.id === id) || null;

/** Cut a rectangular hole out of every static BOX collider overlapping it; the pieces around the hole stay solid.
 * Use it to hollow a building for a room and for its doorway. Circles and world-boundary boxes are left alone.
 * Returns how many boxes were cut. */
export function carveBox(x0, z0, x1, z1) {
  const hx0 = Math.min(x0, x1), hx1 = Math.max(x0, x1), hz0 = Math.min(z0, z1), hz1 = Math.max(z0, z1);
  const hits = COLLIDERS.filter(c => c.t === 0 && !/^bound/.test(c.tag) && c.x0 < hx1 - 1e-6 && c.x1 > hx0 + 1e-6 && c.z0 < hz1 - 1e-6 && c.z1 > hz0 + 1e-6);
  for (const c of hits) {
    removeCollider(c);
    const E = 0.02, ax0 = Math.max(c.x0, hx0), ax1 = Math.min(c.x1, hx1);
    if (hx0 - c.x0 > E) addBox(c.x0, c.z0, hx0, c.z1, c.h, c.tag);          // west piece
    if (c.x1 - hx1 > E) addBox(hx1, c.z0, c.x1, c.z1, c.h, c.tag);          // east piece
    if (hz0 - c.z0 > E && ax1 - ax0 > E) addBox(ax0, c.z0, ax1, hz0, c.h, c.tag); // north piece
    if (c.z1 - hz1 > E && ax1 - ax0 > E) addBox(ax0, hz1, ax1, c.z1, c.h, c.tag); // south piece
  }
  return hits.length;
}

/** Things the player can use: walk up, press E. Anyone registers them (interiors_*.js, activities.js, …); venues.js runs them.
 * {id, kind, room (room id | null), x, z, y, yaw (the way the player faces while using it), r (use radius, default 1.3),
 *  label, jp, data: {}} */
export const SPOTS = [];
export function addSpot(s) {
  const spot = { room: null, y: CURB, yaw: 0, r: 1.3, label: '', jp: '', data: {}, ...s };
  if (!spot.id) spot.id = spot.kind + '-' + SPOTS.length;
  SPOTS.push(spot); return spot;
}
export function removeSpot(s) { const k = SPOTS.indexOf(s); if (k >= 0) SPOTS.splice(k, 1); }
/** Nearest spot whose use radius (plus `extra` metres) covers the point at about that height, or null. */
export function spotNear(x, z, y = CURB, extra = 0) {
  let best = null, bd = 1e9;
  for (const s of SPOTS) {
    if (Math.abs(s.y - y) > 1.6) continue;
    const d = Math.hypot(s.x - x, s.z - z); if (d <= s.r + extra && d < bd) { bd = d; best = s; }
  }
  return best;
}

function segNear(x, z) { // nearest undirected road segment between two neighbouring intersections
  let best = null, bd = 1e18;
  for (const e of EDGES) {
    if (e.from > e.to) continue;
    const A = NODES[e.from], B = NODES[e.to], dx = B.x - A.x, dz = B.z - A.z, L2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - A.x) * dx + (z - A.z) * dz) / L2));
    const px = A.x + dx * t, pz = A.z + dz * t, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < bd) { bd = d; best = { a: A, b: B, t, px, pz, len: Math.sqrt(L2) }; }
  }
  return best;
}
/** Shortest way along the roads between two points: an array of {x, z} on road centre lines, first = start, last = goal,
 * with .dist = length in metres. For GPS lines, AI and checkpoint routes. Allocates: do not call every frame. */
export function roadRoute(x0, z0, x1, z1) {
  const s = segNear(x0, z0), g = segNear(x1, z1), out = [{ x: x0, z: z0 }, { x: s.px, z: s.pz }];
  if (!(s.a === g.a && s.b === g.b)) {
    const N = NODES.length, dist = new Float64Array(N).fill(Infinity), prev = new Int16Array(N).fill(-1), done = new Uint8Array(N);
    dist[s.a.id] = s.t * s.len; dist[s.b.id] = (1 - s.t) * s.len;
    for (;;) {
      let u = -1, du = Infinity;
      for (let i = 0; i < N; i++) if (!done[i] && dist[i] < du) { du = dist[i]; u = i; }
      if (u < 0) break; done[u] = 1;
      for (const e of NODES[u].out) {
        const nd = du + Math.abs(NODES[e.to].x - NODES[u].x) + Math.abs(NODES[e.to].z - NODES[u].z);
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; }
      }
    }
    let n = dist[g.a.id] + g.t * g.len <= dist[g.b.id] + (1 - g.t) * g.len ? g.a.id : g.b.id;
    const chain = [];
    while (n >= 0) { chain.push(NODES[n]); n = prev[n]; }
    for (let k = chain.length - 1; k >= 0; k--) out.push({ x: chain[k].x, z: chain[k].z });
  }
  out.push({ x: g.px, z: g.pz }, { x: x1, z: z1 });
  let d = 0; for (let k = 1; k < out.length; k++) d += Math.hypot(out[k].x - out[k - 1].x, out[k].z - out[k - 1].z);
  out.dist = d; return out;
}

let inited = false;
/** Registers the world boundary. Called once by main.js before any module init. */
export function initLayout() {
  if (inited) return; inited = true;
  const W = PERIM.wall;
  addBox(-340, -340, 340, -W, 40, 'bound');
  addBox(-340, -W, -W, 340, 40, 'bound');
  addBox(W, -W, 340, 340, 40, 'bound');
  addBox(-W, PERIM.promenadeZ, W, PERIM.promenadeZ + 0.5, 1.1, 'railing');
  addBox(-W, PERIM.promenadeZ + 0.5, W, 340, 0.5, 'bound-water'); // invisible: nothing drives into the canal
}
