// traffic.js — AI traffic on the lane graph + parked cars.
//
// Moving traffic is kinematic and runs "on rails": every car keeps {edge, lane, s, spd} on a directed carriageway
// (layout.js EDGES), plans its next edge before the stop line (blinker in v.signal: -1 left, +1 right, 0 off),
// and crosses intersections on a cubic curve from the end of its lane to the start of the next one
// (left turns tight, right turns wide — Japan drives on the left). Every frame it writes v.setPose(x, z, yaw, true),
// v.speed, v.vel, v.braking, v.rpm, v.controls.throttle / horn, v.signal and v.hazard.
//
// Behaviour: personal speed (edge limit ±10%), car-following behind anything in its corridor (other AI, the player,
// police, wrecks, pedestrians and the player on foot on the road), red / yellow lights, "don't block the box",
// giving way to pedestrians on the crosswalks it is about to cross, right-turners yielding to oncoming traffic
// in the middle of the box, lane changes on avenues, honking and going round stopped cars, pulling over for sirens.
// Crashes hand a car to physics for a few seconds; it rejoins the lane graph if it can, otherwise it is left as a wreck.
//
// Exports: init, update, release(v), plus stats() for debugging/tests.
// Extra Vehicle fields written here: signal (-1|0|1), hazard (bool), starter (bool, the player's first car),
// ai = this module's per-car state while it drives (null once released).
// PROGRESS NOTES (round 3, cars3): DONE drivers react to violence ('crime', 'hit', v.struckT from vehicles.hitVehicle):
// brake + horn, then reverse away from a threat ahead or drive off fast (turning away at the next junction); riders swerve.
// Cars stop for a person lying in the road (dead / down) and steer round the body. No parking on the tower plaza / its
// entrance or in front of room doors (checked against layout.ROOMS + TOWER_SITE when parking).
import * as THREE from 'three';
import { G } from '../core/g.js';
import {
  EDGES, NODES, PARKING, XROADS, ZROADS, CW_GAP, CW_W, BLOCKS, ROOMS, POI, isBlocked, TOWER_SITE,
  lanePoint, laneOffset, nextEdges, nearestEdge, signalState, segmentHit,
} from '../world/layout.js';
import * as props from '../world/props.js';
import { rng, clamp, angleDiff, damp } from '../core/util.js';
import { createVehicle, removeVehicle, VEHICLE_TYPES, VEHICLE_SPECS, repair as vehRepair } from './vehicles.js';
import { spawnPed } from './peds.js';

// ───────────────────────── tuning ─────────────────────────
const LANE = 0, TURN = 1, LOOSE = 2;
const ACC = 2.0;            // m/s² comfortable acceleration
const BRAKE_MAX = 6.0;      // m/s² hardest braking
const B_PLAN = 3.4;         // m/s² deceleration used for planning stops (leaves margin to BRAKE_MAX)
const S0 = 2.3;             // m gap kept to the car ahead when stopped
const HEADWAY = 1.0;        // s time gap when following
const TURN_L = 4.6, TURN_R = 5.6; // m/s turning speeds (left = tight, right = wide)
const SPAWN_MIN = 85, SPAWN_MAX = 165, DESPAWN = 195;
const BASE_CARS = 40;          // instanced in vehicles.js: more cars cost triangles, not draw calls
const MAX_ABANDONED = 6;
const R_NONE = 0, R_STOP = 1, R_VEH_EXT = 2, R_VEH_AI = 3; // why a car is slowing

const TYPE_MIX = [['kei', 25], ['sedan', 25], ['taxi', 20], ['van', 10], ['keitruck', 8], ['sport', 7], ['bus', 5]];
const PARK_MIX = [['kei', 28], ['sedan', 22], ['van', 10], ['keitruck', 10], ['sport', 7], ['taxi', 3], ['hatch', 9], ['suv', 12]];
// v2 moving-traffic mix: base weights, adjusted per spawn by district, hour and road (pickType). Types missing from
// VEHICLE_SPECS (vehicles.js still being written) simply get weight 0.
const TT = ['kei', 'sedan', 'taxi', 'van', 'keitruck', 'sport', 'bus', 'hatch', 'suv', 'bike', 'scooter', 'supercar'];
const TT_W = [17, 17, 13, 8, 6, 5, 4, 9, 11, 5, 6, 0.8];
const _tw = new Float32Array(TT.length);
const present = Object.create(null); // type → vehicles of that type in G.vehicles (counted once per update)
let distinctTypes = 0;
const COLORS = {
  kei: [0xf1f0ea, 0xe9e6dc, 0xb9bec4, 0x17181c, 0xbfe0cf, 0xe6d6b4, 0xe4b9c2, 0x9fc3dd, 0x6d7a5a, 0xc23b32],
  sedan: [0xeeeeea, 0xe6e5df, 0xa7acb2, 0x8d939a, 0x141518, 0x1c2537, 0x3b3f45, 0x5a1c22, 0x2e3f33],
  taxi: [0x1c5c3a, 0x15171c, 0xd4ad2c, 0x24467f, 0xe9e4d6, 0x8a1f2b],
  van: [0xf2f2ee, 0xeceae2, 0xb3b7bc, 0x2a2d33],
  keitruck: [0xf3f3ef, 0xeeeeea, 0xd9d9d4, 0x9aa1a8],
  sport: [0xb3121b, 0x1d4fa0, 0xf1f1ee, 0x111215, 0xe0b11e, 0x3f6b4a, 0xd25b16],
  bus: [0xe9e6dc, 0xdfe3e6],
  police: [0xf2f2f2],
  hatch: [0xf1f1ee, 0xc8141a, 0x1d4fa0, 0x15171b, 0xa7acb2, 0xe0b11e, 0x2f7d4f],
  suv: [0xeeeeea, 0x15171b, 0x3b3f45, 0x8d939a, 0x2a3c55, 0x5b4a3a, 0x6e2a2a],
  supercar: [0xd8a514, 0xb3121b, 0xeeeeea, 0x111215, 0x2f8f3a],
};
const STARTER_COLOR = 0x2b7a8c; // pearl teal (v1 kei starter)
const STARTER_HATCH = 0xd31f26; // v2: rally red hot hatch

// ───────────────────────── state ─────────────────────────
const cars = [];            // vehicles this module drives (moving or briefly loose after a crash)
const pool = [];            // recycled ai records
let nextId = 1;
let typeMix = [], mixTotal = 0;
let OPP = null;             // OPP[e.id] = edge arriving at the same node from the opposite direction (or null)
let pedRoad = new Uint8Array(512);
let abandonCheckT = 0;
const abandonSeen = new Map(); // vehicle → G.time first seen abandoned
let warnedSpawn = false;
let parkedBikes = 0;
let turnsDone = 0, spawnedTotal = 0, despawnedTotal = 0;

const focus = { x: 0, z: 0 };
let biasRoad = null, biasT = 0;   // the road the player is driving on gets extra traffic
const roadEdges = new Map();      // road → its directed edges
const _p = { x: 0, z: 0 };
const _q = { x: 0, z: 0 };
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _sphere = new THREE.Sphere(new THREE.Vector3(), 3);
// scanObstacles results
let _gap = Infinity, _ov = null, _ovSpd = 0, _ovPed = false, _ovPlayer = false, _ovBody = null;
let _room = null;           // roomToLeave: the vehicle filling our exit
let deadlockT = 0, deadlocksBroken = 0, stallDespawns = 0;
const _chain = [];
/** Deadlock priority: a car already in the box beats one on the approach; ties go to the older car. */
const prio = a => (a.mode === TURN ? 2 : a.committed ? 1 : 0);

function newAI() {
  return pool.pop() || {
    id: 0, mode: LANE, edge: null, lane: 0, s: 0, spd: 0, fac: 1, acc: ACC,
    lat: 0, latTarget: 0, yawOff: 0, next: null, nlane: 0, dir: 0, needLane: -1, prev: null, committed: false,
    p0x: 0, p0z: 0, c1x: 0, c1z: 0, c2x: 0, c2z: 0, p1x: 0, p1z: 0, t: 0, tlen: 1, tspeed: 5,
    obst: null, reason: 0, waitT: 0, stuckT: 0, hornT: 0, hornCool: 0, goRound: null, lcCool: 0, lcSig: 0, lcSigT: 0,
    pull: 0, looseT: 0, hazT: 0, prevSpd: 0, pedT: 0,
    wait4: null, haltT: 0, ghost: null, ghostT: 0, forceGo: 0, pedHonkT: 0,
    panT: 0, panPh: 0, panX: 0, panZ: 0, panPhT: 0, revD: 0, swerve: 0, swerveT: 0, struckSeen: 0, body: null, bodyLat: 0, bodyT: 0,
  };
}
function resetAI(ai) {
  ai.id = nextId++; ai.mode = LANE; ai.edge = null; ai.lane = 0; ai.s = 0; ai.spd = 0;
  ai.fac = 0.9 + Math.random() * 0.2; ai.acc = ACC * (0.85 + Math.random() * 0.35);
  ai.lat = 0; ai.latTarget = 0; ai.yawOff = 0; ai.next = null; ai.nlane = 0; ai.dir = 0; ai.needLane = -1; ai.prev = null;
  ai.committed = false; ai.t = 0; ai.obst = null; ai.reason = 0; ai.waitT = 0; ai.stuckT = 0; ai.hornT = 0;
  ai.hornCool = 0; ai.goRound = null; ai.lcCool = 2 + Math.random() * 4; ai.lcSig = 0; ai.lcSigT = 0; ai.pull = 0;
  ai.looseT = 0; ai.hazT = 0; ai.prevSpd = 0; ai.pedT = 0;
  ai.wait4 = null; ai.haltT = 0; ai.ghost = null; ai.ghostT = 0; ai.forceGo = 0; ai.pedHonkT = 0;
  ai.panT = 0; ai.panPh = 0; ai.panPhT = 0; ai.revD = 0; ai.swerve = 0; ai.swerveT = 0; ai.struckSeen = 0; ai.body = null; ai.bodyLat = 0; ai.bodyT = 0;
  return ai;
}
const isMine = v => !!(v && v.ai && v.ai.__traffic && cars.indexOf(v) >= 0);

// ───────────────────────── helpers ─────────────────────────
function onRoad(x, z) {
  for (let k = 0; k < XROADS.length; k++) { const r = XROADS[k]; if (x >= r.c - r.hw && x <= r.c + r.hw && z > -r.hw - 252 && z < 252 + r.hw) return true; }
  for (let k = 0; k < ZROADS.length; k++) { const r = ZROADS[k]; if (z >= r.c - r.hw && z <= r.c + r.hw && x > -252 - r.hw && x < 252 + r.hw) return true; }
  return false;
}
function pickWeighted(list, total, r) {
  let u = r * total;
  for (let k = 0; k < list.length; k++) { u -= list[k][1]; if (u <= 0) return list[k][0]; }
  return list[list.length - 1][0];
}
/** Paint for a type; undefined = let vehicles.js choose (its own palettes for bikes / scooters / new types). */
function colorFor(type, r) { const c = COLORS[type]; return c ? c[Math.floor(r * c.length) % c.length] : undefined; }
/** Never despawn / recycle these (ARCH2: bought cars, job cars, the starter car). */
const keep = v => !!(v && (v.owned || v.missionCar || v.starter));
function districtId(x, z) {
  let best = BLOCKS[0], bd = 1e9;
  for (let k = 0; k < BLOCKS.length; k++) {
    const b = BLOCKS[k], dx = Math.max(b.x0 - x, 0, x - b.x1), dz = Math.max(b.z0 - z, 0, z - b.z1), d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = b; }
  }
  return best ? best.district : 'akari';
}
function countTypes() {
  for (const k in present) present[k] = 0;
  distinctTypes = 0;
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const v = vs[k]; if (v.removed) continue;
    const n = present[v.type] || 0; if (!n) distinctTypes++;
    present[v.type] = n + 1;
  }
}
/** Distinct vehicle types allowed at once: every type is its own set of instanced meshes (draw calls × passes). */
function typeCap() { const q = G.quality.level; return q === 'low' ? 8 : q === 'medium' ? 10 : 12; }
/** Moving-traffic type for a spawn at (x,z) on edge e: by district, hour and road. */
function pickType(x, z, e) {
  const h = G.clock ? G.clock.hour : 22, day = h >= 7 && h < 19, late = h >= 23 || h < 5;
  const d = districtId(x, z), cls = e.road.cls, cap = typeCap();
  let total = 0;
  for (let k = 0; k < TT.length; k++) {
    const t = TT[k];
    let w = VEHICLE_SPECS[t] ? TT_W[k] : 0;
    if (w > 0) {
      if (t === 'taxi') { if (!day && (d === 'kita' || d === 'beni')) w *= 2.6; else if (!day) w *= 1.3; else w *= 0.8; }
      else if (t === 'van' || t === 'keitruck') { w *= day ? 1.9 : late ? 0.35 : 0.6; if (d === 'suzu' && t === 'keitruck') w *= 1.3; }
      else if (t === 'scooter') { w *= day ? 0.9 : 1.5; if (d === 'beni' || d === 'akari' || d === 'kita') w *= 1.3; if (cls === 'lane') w *= 1.6; }
      else if (t === 'bike') { if (late) w *= 1.3; if (cls === 'lane') w *= 0.7; }
      else if (t === 'bus') { if (cls === 'lane' || late) w = 0; }
      else if (t === 'sport' || t === 'supercar') { if (!day) w *= 1.4; if (d === 'suzu') w *= 0.5; }
      else if (t === 'kei') { if (d === 'suzu') w *= 1.4; if (cls === 'lane') w *= 1.3; }
      else if (t === 'sedan' || t === 'suv') { if (d === 'shiomi') w *= 1.35; }
      // draw-call cap: a type that is not on the map yet only joins while there is room for another type
      if (!present[t] && distinctTypes >= cap) w = 0;
    }
    _tw[k] = w; total += w;
  }
  if (total <= 0) return VEHICLE_SPECS.sedan ? 'sedan' : VEHICLE_TYPES[0];
  let u = Math.random() * total;
  for (let k = 0; k < TT.length; k++) { u -= _tw[k]; if (u <= 0) return TT[k]; }
  return 'sedan';
}
/** Lateral target in a lane: riders on two wheels keep to the kerb side of the kerb lane. */
function laneLat(e, lane, ai) {
  const o = laneOffset(e, lane);
  return ai && ai.bike && lane === e.lanes - 1 ? o + (e.road.cls === 'lane' ? 0.45 : 0.8) : o;
}

// ── fast vehicles that are not traffic (the player, police, job cars): AI must never pull out / turn / change lane
// across their path. Gathered once per frame.
const THR_MAX = 16;
const thrV = new Array(THR_MAX).fill(null), thrS = new Float32Array(THR_MAX);
let thrN = 0;
function gatherThreats() {
  thrN = 0;
  const vs = G.vehicles;
  for (let k = 0; k < vs.length && thrN < THR_MAX; k++) {
    const o = vs[k]; if (o.removed || (o.ai && o.ai.__traffic)) continue;
    const sp = Math.hypot(o.vel.x, o.vel.z); if (sp < 7) continue;
    thrV[thrN] = o; thrS[thrN] = sp; thrN++;
  }
}
/** A fast non-traffic vehicle reaches the box at the end of e within `horizon` s on a path that conflicts with
 * our move (crossing traffic always; oncoming traffic only when we turn right across it). */
function crossThreat(e, ai, horizon) {
  if (!thrN) return false;
  const node = NODES[e.to], R = Math.max(node.hx, node.hz) + 2;
  for (let k = 0; k < thrN; k++) {
    const o = thrV[k], sp = thrS[k], ux = o.vel.x / sp, uz = o.vel.z / sp;
    const rx = node.x - o.pos.x, rz = node.z - o.pos.z;
    const along = rx * ux + rz * uz; if (along < -R || along > 440) continue;
    if (Math.abs(rx * uz - rz * ux) > R + 4) continue;
    const ae = ux * e.dx + uz * e.dz;
    if (ae > 0.7) continue;                       // same way as us: behind / ahead in our own flow
    if (ae < -0.7 && ai.dir !== 1) continue;      // oncoming: only a right turn crosses it
    if ((along - R) / sp < horizon) return true;
  }
  return false;
}
/** Fast non-traffic vehicle coming head-on along e near lateral `lat` within `horizon` s (for going round). */
function headOnThreat(v, e, s, lat, horizon) {
  for (let k = 0; k < thrN; k++) {
    const o = thrV[k], sp = thrS[k];
    const qv = o.vel.x * e.dx + o.vel.z * e.dz; if (qv > -0.6 * sp) continue;
    const rx = o.pos.x - e.ax, rz = o.pos.z - e.az, ds = rx * e.dx + rz * e.dz - s;
    if (ds < -4) continue;
    if (Math.abs(rx * e.lx + rz * e.lz - lat) > 4.5) continue;
    if (ds / -qv < horizon) return true;
  }
  return false;
}
// spawn ring (recomputed every frame from the player's speed: fast = spawn further out, never pop in ahead)
const SP = { u: 0, k: 0, pMin: 85, sMax: SPAWN_MAX, desp: DESPAWN, fwdX: 0, fwdZ: 0, px: 0, pz: 0 };
const sigOf = e => signalState(NODES[e.to], G.time)[e.axis];

function updateFocus() {
  const p = G.player;
  if (G.mode !== 'title' && p && p.pos) {
    const src = p.inVehicle ? p.inVehicle.pos : p.pos;
    focus.x = src.x; focus.z = src.z;
    // driving: centre the living area ahead of the car (≈3.5 s of travel) so the road in front is busy
    // and what is behind thins out unseen
    SP.px = src.x; SP.pz = src.z;
    const pv = p.inVehicle;
    SP.u = pv && pv.vel ? Math.hypot(pv.vel.x, pv.vel.z) : 0;
    SP.k = clamp((SP.u - 20) / 45, 0, 1);
    if (pv && pv.vel) {
      const cap = 70 + 50 * SP.k;
      let ax = pv.vel.x * 3.5, az = pv.vel.z * 3.5; const m = Math.hypot(ax, az);
      if (m > cap) { ax *= cap / m; az *= cap / m; }
      focus.x += ax; focus.z += az;
      if (SP.u > 1) { SP.fwdX = pv.vel.x / SP.u; SP.fwdZ = pv.vel.z / SP.u; }
    }
  } else if (G.camera) {
    // title: the orbiting camera; bias toward where it looks so the scramble is busy
    focus.x = G.camera.position.x * 0.5; focus.z = G.camera.position.z * 0.5;
    SP.px = focus.x; SP.pz = focus.z; SP.u = 0; SP.k = 0;
  }
  // at 250 km/h nothing may appear within ~200 m of the player; the ring and the clean-up radius grow with speed
  SP.pMin = clamp(SP.u * 3.1, 85, 230);
  SP.sMax = SPAWN_MAX + 135 * SP.k;
  SP.desp = Math.max(DESPAWN, SP.sMax + 30);
}
function updateFrustum() {
  const c = G.camera; if (!c) return;
  c.updateMatrixWorld();
  _pm.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
  _frustum.setFromProjectionMatrix(_pm);
}
function inView(x, z, r = 3) {
  if (!G.camera) return false;
  _sphere.center.set(x, 1.2, z); _sphere.radius = r;
  return _frustum.intersectsSphere(_sphere);
}
/** Visible = in the frustum and not behind buildings. */
function visible(x, z) {
  if (!inView(x, z)) return false;
  const c = G.camera.position, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
  if (d < 1) return true;
  if (d < 115) return segmentHit(c.x, c.z, x, z, 4) > 0.97;
  // long sight line: test the last 110 m toward the point (the dense part near it)
  const k = 110 / d;
  return segmentHit(x - dx * k, z - dz * k, x, z, 4) > 0.97;
}

// ───────────────────────── planning ─────────────────────────
function turnDir(e, n) {
  const side = n.dx * e.lx + n.dz * e.lz; // + = toward the left of e
  return side > 0.5 ? -1 : side < -0.5 ? 1 : 0;
}
function plan(ai, forceStraight = false) {
  const e = ai.edge, outs = nextEdges(e);
  let best = outs[0], total = 0;
  for (let k = 0; k < outs.length; k++) total += edgeWeight(e, outs[k], ai.lane, forceStraight);
  let u = Math.random() * total;
  for (let k = 0; k < outs.length; k++) { u -= edgeWeight(e, outs[k], ai.lane, forceStraight); if (u <= 0) { best = outs[k]; break; } }
  setNext(ai, best);
}
function edgeWeight(e, n, lane, forceStraight) {
  const d = turnDir(e, n);
  if (n.to === e.from) return 0.02; // U-turn only when nothing else
  let w = d === 0 ? 0.56 : d < 0 ? 0.24 : 0.2;
  if (forceStraight) w = d === 0 ? 1 : 0.001;
  if (n.road.cls === 'lane') w *= 0.55;
  if (n.road.cls === 'avenue') w *= 1.35;
  if (e.lanes === 2) { // prefer the move the current lane allows
    if (lane === 0 && d < 0) w *= 0.35;
    if (lane === 1 && d > 0) w *= 0.35;
  }
  return w;
}
function setNext(ai, n) {
  const e = ai.edge, d = turnDir(e, n);
  ai.next = n; ai.dir = d;
  ai.nlane = n.lanes === 2 ? (d < 0 ? 1 : d > 0 ? 0 : Math.min(ai.lane, 1)) : 0;
  ai.needLane = e.lanes === 2 ? (d < 0 ? 1 : d > 0 ? 0 : -1) : -1;
}
/** Is the start of the next lane free enough to leave the intersection? */
function roomToLeave(v, ai) {
  const n = ai.next, off = laneOffset(n, ai.nlane), need = v.halfL * 2 + 3.2;
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o === v || o.removed || o._trOff) continue;
    const rx = o.pos.x - n.ax, rz = o.pos.z - n.az;
    const so = rx * n.dx + rz * n.dz; if (so < -3 || so - o.halfL > need) continue;
    const lo = rx * n.lx + rz * n.lz; if (Math.abs(lo - off) > 1.7) continue;
    const ospd = o.vel.x * n.dx + o.vel.z * n.dz;
    if (ospd > 4) continue; // it is pulling away
    _room = o; return false;
  }
  for (let k = 0; k < cars.length; k++) {
    const o = cars[k]; if (o === v) continue;
    const a = o.ai; if (a.mode === TURN && a.next === n && a.nlane === ai.nlane && a.t < 0.85) { _room = o; return false; }
  }
  return true;
}
/** Right-turners (crossing the oncoming lanes) give way to oncoming straight / left traffic. */
function mustYieldRight(v, ai) {
  const oe = OPP[ai.prev ? ai.prev.id : ai.edge.id]; if (!oe) return false;
  for (let k = 0; k < cars.length; k++) {
    const o = cars[k]; if (o === v) continue;
    const a = o.ai;
    if (a.mode === LANE && a.edge === oe && a.dir !== 1 && oe.len - a.s < 34 && a.spd > 1.5 && a.reason !== R_STOP) return true;
    if (a.mode === TURN && a.prev === oe && a.dir !== 1 && a.t < 0.7) return true;
  }
  // non-AI (player, police) coming the other way
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o === v || o.removed || (o.ai && o.ai.__traffic)) continue;
    const rx = o.pos.x - oe.ax, rz = o.pos.z - oe.az, so = rx * oe.dx + rz * oe.dz;
    if (so > oe.len + 22) continue;
    const qv = o.vel.x * oe.dx + o.vel.z * oe.dz; if (qv <= 2) continue;
    // judged by time to arrival, not distance: a car at 250 km/h 250 m away is closer than a kei car at 40 m
    if (so < oe.len - 40 && (oe.len - so) / qv > 4.2) continue;
    const lo = rx * oe.lx + rz * oe.lz, fast = qv > 18;
    if (lo < (fast ? -oe.road.hw - 1 : -1.5) || lo > oe.road.hw + 1) continue;
    return true;
  }
  return false;
}
/** Round 3: a person lying on the ground (knocked out or dead). Cars stop for them and steer round, never over. */
const lying = p => !!(p && (p.dead || p.down || p.state === 'down' || p.state === 'dead' || p.state === 'ko'));
/** Any pedestrian (or the player on foot) inside a zone of edge e: s in [s0,s1], lateral (left of centre) in [l0,l1].
 *  People lying in the road are left to the obstacle scan (stop, then steer round them). */
function pedsInZone(e, s0, s1, l0, l1) {
  const ps = G.peds;
  for (let k = 0; k < ps.length; k++) {
    const p = ps[k]; if (!p || p.alive === false || lying(p) || p.state === 'wait' || p.state === 'stand' || p.state === 'gone') continue;
    const rx = p.x - e.ax, rz = p.z - e.az, s = rx * e.dx + rz * e.dz;
    if (s < s0 || s > s1) continue;
    const l = rx * e.lx + rz * e.lz; if (l >= l0 && l <= l1) return true;
  }
  const pl = G.player;
  if (pl && pl.pos && !pl.inVehicle && G.mode === 'play') {
    const rx = pl.pos.x - e.ax, rz = pl.pos.z - e.az, s = rx * e.dx + rz * e.dz;
    if (s >= s0 && s <= s1) { const l = rx * e.lx + rz * e.lz; if (l >= l0 && l <= l1) return true; }
  }
  return false;
}
/** Is the target lane free around s for a lane change? */
function laneFree(v, ai, e, lane) {
  const off = laneOffset(e, lane), vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o === v || o.removed || o._trOff) continue;
    const rx = o.pos.x - e.ax, rz = o.pos.z - e.az, lo = rx * e.lx + rz * e.lz;
    if (Math.abs(lo - off) > o.halfW + v.halfW + 0.6) continue;
    const ds = rx * e.dx + rz * e.dz - ai.s;
    const ospd = o.vel.x * e.dx + o.vel.z * e.dz;
    const back = Math.max(8, 6 + (ospd - ai.spd) * 3.6); // ≈ 3.6 s of closing speed: never cut in front of a fast car
    if (ds > -back && ds < 12 + v.halfL) return false;
  }
  return true;
}
/** Pedestrians on the road surface this frame (index-aligned with G.peds). */
function markPeds() {
  const ps = G.peds;
  if (ps.length > pedRoad.length) pedRoad = new Uint8Array(ps.length * 2); // rare growth, not per frame
  for (let k = 0; k < ps.length; k++) { const p = ps[k]; pedRoad[k] = p && onRoad(p.x, p.z) ? 1 : 0; }
}
function markVehicles() {
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k];
    o._trOff = !!(o.parked && !o.driver && !onRoad(o.pos.x, o.pos.z));
  }
}

// ───────────────────────── obstacle scan ─────────────────────────
function scanObstacles(v, ai, yaw, look) {
  _gap = Infinity; _ov = null; _ovSpd = 0; _ovPed = false; _ovPlayer = false; _ovBody = null;
  const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;
  const px = v.pos.x, pz = v.pos.z, reach = look + 8;
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o === v || o.removed || o._trOff) continue;
    const dx = o.pos.x - px, dz = o.pos.z - pz;
    if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
    const lon = dx * fx + dz * fz; if (lon <= 0.2) continue;
    const rel = o.yaw - yaw, cr = Math.abs(Math.cos(rel)), sr = Math.abs(Math.sin(rel));
    const lat = dx * lx + dz * lz, oLat = o.halfW * cr + o.halfL * sr;
    if (Math.abs(lat) > v.halfW + oLat + 0.35) continue;
    const gap = lon - v.halfL - (o.halfL * cr + o.halfW * sr);
    if (gap > look || gap >= _gap) continue;
    // two AI cars blocking each other nose-to-side in or at the box: the one with priority goes first
    if (o.ai && o.ai.__traffic && o.ai.obst === v && (ai.mode === TURN || o.ai.mode === TURN)) {
      const pa = prio(ai), pb = prio(o.ai);
      if (pa > pb || (pa === pb && ai.id < o.ai.id)) continue;
    }
    if (o === ai.ghost) continue; // deadlock breaker: allowed to squeeze past this one
    // the car we are steering round: ignore once we are moving past it
    _gap = gap; _ov = o; _ovPed = false; _ovSpd = o.vel.x * fx + o.vel.z * fz;
  }
  const ps = G.peds;
  for (let k = 0; k < ps.length; k++) {
    if (!pedRoad[k]) continue;
    const p = ps[k], dx = p.x - px, dz = p.z - pz;
    if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
    const lon = dx * fx + dz * fz; if (lon <= 0) continue;
    const lie = lying(p);
    const lat = dx * lx + dz * lz; if (Math.abs(lat) > v.halfW + (lie ? 0.75 : 0.6)) continue;
    const gap = lon - v.halfL - (lie ? 1.2 : 0.35); if (gap > look || gap >= _gap) continue;
    _gap = gap; _ov = null; _ovPed = true; _ovSpd = 0; _ovPlayer = false; _ovBody = lie ? p : null;
  }
  const pl = G.player;
  if (pl && pl.pos && !pl.inVehicle && G.mode === 'play' && onRoad(pl.pos.x, pl.pos.z)) {
    const dx = pl.pos.x - px, dz = pl.pos.z - pz, lon = dx * fx + dz * fz;
    if (lon > 0 && Math.abs(dx * lx + dz * lz) < v.halfW + 0.65) {
      const gap = lon - v.halfL - 0.4; if (gap <= look && gap < _gap) { _gap = gap; _ov = null; _ovPed = true; _ovSpd = 0; _ovPlayer = true; _ovBody = null; }
    }
  }
}
/** Highest speed that still lets us stop `d` metres ahead. */
const stopSpeed = d => (d <= 0.05 ? 0 : Math.sqrt(2 * B_PLAN * d));
function followSpeed(gap, vo, spd) {
  vo = Math.max(0, vo);
  const free = gap - S0;
  if (free <= 0) return 0;
  let va = Math.sqrt(vo * vo + 2 * B_PLAN * free);
  const hw = spd * HEADWAY;
  if (free < hw) va = Math.min(va, vo + free / HEADWAY);
  return va;
}
/** Sirens closing in from behind on our road. */
function sirenBehind(v) {
  const vs = G.vehicles, fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (!o.siren || o === v || o.removed) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z, lon = dx * fx + dz * fz;
    if (lon > 2 || lon < -48) continue;
    if (Math.abs(dx * fz - dz * fx) > 6.5) continue;
    if (Math.cos(o.yaw - v.yaw) < 0.3) continue;
    if (o.vel.x * fx + o.vel.z * fz < 2.5) continue;
    if (lon > -v.halfL - o.halfL - 1 && lon > 0) continue;
    return true;
  }
  return false;
}

// ───────────────────────── curves ─────────────────────────
function beginTurn(v, ai) {
  const e = ai.edge, n = ai.next;
  ai.p0x = e.ax + e.dx * e.len + e.lx * ai.lat; ai.p0z = e.az + e.dz * e.len + e.lz * ai.lat;
  lanePoint(n, ai.nlane, 0, _p); const bo = laneLat(n, ai.nlane, ai) - laneOffset(n, ai.nlane); ai.p1x = _p.x + n.lx * bo; ai.p1z = _p.z + n.lz * bo;
  if (ai.dir === 0 || n.to === e.from) {
    const L = Math.hypot(ai.p1x - ai.p0x, ai.p1z - ai.p0z) / 3;
    ai.c1x = ai.p0x + e.dx * L; ai.c1z = ai.p0z + e.dz * L;
    ai.c2x = ai.p1x - n.dx * L; ai.c2z = ai.p1z - n.dz * L;
  } else {
    const cx = e.axis === 'ns' ? ai.p0x : ai.p1x, cz = e.axis === 'ns' ? ai.p1z : ai.p0z, k = 0.552;
    ai.c1x = ai.p0x + (cx - ai.p0x) * k; ai.c1z = ai.p0z + (cz - ai.p0z) * k;
    ai.c2x = ai.p1x + (cx - ai.p1x) * k; ai.c2z = ai.p1z + (cz - ai.p1z) * k;
  }
  // arc length (8 chords)
  let len = 0, lx = ai.p0x, lz = ai.p0z;
  for (let i = 1; i <= 8; i++) { bez(ai, i / 8, _q); len += Math.hypot(_q.x - lx, _q.z - lz); lx = _q.x; lz = _q.z; }
  ai.tlen = Math.max(1, len);
  ai.tspeed = ai.dir === 0 ? Math.min(e.speed, n.speed) * ai.fac : ai.dir < 0 ? TURN_L : TURN_R;
  ai.prev = e; ai.mode = TURN; ai.t = 0; ai.goRound = null; ai.pull = 0;
}
function bez(ai, t, out) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  out.x = a * ai.p0x + b * ai.c1x + c * ai.c2x + d * ai.p1x;
  out.z = a * ai.p0z + b * ai.c1z + c * ai.c2z + d * ai.p1z;
  return out;
}
function bezD(ai, t, out) {
  const u = 1 - t, a = 3 * u * u, b = 6 * u * t, c = 3 * t * t;
  out.x = a * (ai.c1x - ai.p0x) + b * (ai.c2x - ai.c1x) + c * (ai.p1x - ai.c2x);
  out.z = a * (ai.c1z - ai.p0z) + b * (ai.c2z - ai.c1z) + c * (ai.p1z - ai.c2z);
  return out;
}
function endTurn(ai, overflow) {
  const n = ai.next; turnsDone++;
  ai.edge = n; ai.lane = ai.nlane; ai.s = Math.max(0, overflow); ai.mode = LANE; ai.committed = false;
  ai.lat = ai.latTarget = laneLat(n, ai.lane, ai); ai.yawOff = 0; ai.next = null;
  plan(ai);
}

// ───────────────────────── driving ─────────────────────────
function curYaw(ai) {
  if (ai.mode === TURN) { bezD(ai, ai.t, _q); return Math.atan2(_q.x, _q.z); }
  return ai.edge.yaw + ai.yawOff;
}
// ───────────────────────── round 3: violence nearby ─────────────────────────
// panPh: 1 brake hard (horn) → 2 reverse away from a threat in front / 4 hold (threat right in front, cannot back off) /
// 3 drive off fast (turning away from it at the next junction). Riders skip the stop: they swerve and ride off.
const PAN_TIME = 9;
function threatRel(v, ai, out) {
  const yaw = curYaw(ai), fx = Math.sin(yaw), fz = Math.cos(yaw), rx = ai.panX - v.pos.x, rz = ai.panZ - v.pos.z;
  out.x = rx * fx + rz * fz; out.z = rx * fz - rz * fx;   // x = ahead (m), z = to the left (m)
  return out;
}
function planAway(ai) {
  if (ai.mode !== LANE || ai.committed || !ai.edge) return;
  const e = ai.edge; if (ai.s > e.stopS - 12) return;
  const nd = NODES[e.to], ax = nd.x - ai.panX, az = nd.z - ai.panZ, outs = nextEdges(e);
  let best = null, bd = -Infinity;
  for (let k = 0; k < outs.length; k++) { const n = outs[k]; if (n.to === e.from) continue; const d = n.dx * ax + n.dz * az; if (d > bd) { bd = d; best = n; } }
  if (best && best !== ai.next) setNext(ai, best);
}
function panic(v, ai, x, z) {
  if (!(x === x) || !(z === z) || ai.mode === LOOSE) return;
  ai.panX = x; ai.panZ = z;
  if (ai.panT > 0) { ai.panT = Math.max(ai.panT, PAN_TIME * 0.7); return; }
  ai.panT = PAN_TIME * (0.85 + Math.random() * 0.3); ai.goRound = null;
  if (ai.bike) {
    ai.panPh = 3; planAway(ai);
    if (ai.mode === LANE) {   // swerve away from it, never over the centre line
      const e = ai.edge, plat = (x - e.ax) * e.lx + (z - e.az) * e.lz, kerb = e.road.hw - v.halfW - 0.3;
      ai.swerve = plat > ai.lat ? Math.max(0.55, ai.lat - 1.5) : Math.min(kerb, ai.lat + 1.2); ai.swerveT = 2.4;
    }
  } else {
    ai.panPh = 1; ai.panPhT = 0.45 + Math.random() * 0.45;
    if (Math.random() < 0.75) ai.hornT = 0.5 + Math.random() * 1.3;
  }
}
function violence(x, z, r) {
  if (!(x === x) || !(z === z)) return;
  if (G.player && G.player.room) r *= 0.45;          // a fight inside a shop: only the cars right outside notice
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i], ai = v.ai; if (!ai || !ai.__traffic || ai.mode === LOOSE) continue;
    const dx = v.pos.x - x, dz = v.pos.z - z; if (dx * dx + dz * dz < r * r) panic(v, ai, x, z);
  }
}
function onCrime(d) { if (d) violence(d.x, d.z, d.kind === 'kill' ? 40 : d.kind === 'weapon' ? 30 : d.kind === 'body' ? 16 : 24); }
function onHit(d) { if (d && d.target !== 'dummy') violence(d.x, d.z, d.target === 'vehicle' ? 14 : 20); }
function onAttack(d) { if (d && d.weapon && d.weapon !== 'fists') violence(d.x, d.z, 8); }
/** Backing away from a threat in front (ph 2): along the lane, up to ~10 m, never into the junction behind or into
 *  anything behind. Writes the pose itself; returns false once it has stopped reversing (→ hold, ph 4). */
function reverseStep(v, ai, e, dt) {
  threatRel(v, ai, _p);
  let stop = ai.revD > 10 || ai.s < v.halfL + 2 || _p.x > 22 || _p.x < -3;
  if (!stop) { scanObstacles(v, ai, curYaw(ai) + Math.PI, 5); if (_gap < 1.2) stop = true; }
  if (stop) { ai.panPh = 4; ai.revV = 0; ai.spd = 0; ai.prevSpd = 0; v.speed = 0; v.vel.set(0, 0, 0); return false; }
  ai.revV = Math.min(4.2, (ai.revV || 0) + 3.2 * dt);
  const ds = Math.min(ai.revV * dt, ai.s - v.halfL - 2);
  ai.s -= ds; ai.revD += ds; ai.spd = 0; ai.prevSpd = 0;
  if (ai.committed && ai.s < e.stopS - v.halfL - 1) ai.committed = false;
  const yw = e.yaw + ai.yawOff;
  v.setPose(e.ax + e.dx * ai.s + e.lx * ai.lat, e.az + e.dz * ai.s + e.lz * ai.lat, yw, true);
  v.speed = -ai.revV; v.vel.set(-Math.sin(yw) * ai.revV, 0, -Math.cos(yw) * ai.revV);
  v.braking = false; v.rpm = clamp(0.25 + ai.revV / 9, 0, 1); v.signal = 0; v.hazard = true; ai.hazT = Math.max(ai.hazT, 3);
  const c = v.controls; c.throttle = -0.6; c.steer = 0; c.handbrake = false;
  if (ai.hornT > 0) { ai.hornT -= dt; c.horn = ai.hornT > 0; } else c.horn = false;
  return true;
}
/** Steer round a person lying in our lane (LANE mode): pick a strip beside them that is free. */
function bodyRound(v, ai, e, p) {
  const rx = p.x - e.ax, rz = p.z - e.az, plat = rx * e.lx + rz * e.lz, so = rx * e.dx + rz * e.dz;
  const lim = e.road.hw - v.halfW - 0.25;
  let want = plat - v.halfW - 1.05;                       // pass on the centre-line side
  if (want < -lim) { want = plat + v.halfW + 1.05; if (want > lim) return; }   // or the kerb side
  if (headOnThreat(v, e, ai.s, want, 6)) return;
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const q = vs[k]; if (q === v || q.removed || q._trOff) continue;
    const qx = q.pos.x - e.ax, qz = q.pos.z - e.az, qs = qx * e.dx + qz * e.dz - ai.s, qv = q.vel.x * e.dx + q.vel.z * e.dz;
    if (qs < -6 || qs > so - ai.s + 30 + Math.max(0, -qv) * 5) continue;
    if (Math.abs(qx * e.lx + qz * e.lz - want) < v.halfW + q.halfW + 0.5) return;
  }
  ai.body = p; ai.bodyLat = want; ai.bodyEdge = e; ai.bodyT = 0; ai.lcSig = want < ai.lat ? 1 : -1; ai.lcSigT = 2.5;
}
function drive(v, ai, dt) {
  const e = ai.edge;
  let spd = ai.spd;
  let target = ai.mode === TURN ? ai.tspeed : e.speed * ai.fac;
  let reason = R_NONE, soft = false, need = 0; // need = deceleration the tightest constraint asks for (m/s²)
  const yaw = curYaw(ai);
  ai.wait4 = null;
  if (ai.ghostT > 0) { ai.ghostT -= dt; if (ai.ghostT <= 0) ai.ghost = null; }
  if (ai.forceGo > 0) ai.forceGo -= dt;
  // ── round 3: violence nearby (someone struck this car, or a fight / a weapon close by)
  if (v.struckT && v.struckT !== ai.struckSeen) { ai.struckSeen = v.struckT; panic(v, ai, v.struckX ?? v.pos.x, v.struckZ ?? v.pos.z); }
  let panAcc = 1;
  if (ai.panT > 0) {
    ai.panT -= dt;
    const pl = G.player;   // the player is usually the threat: follow him while he stays close to where it happened
    if (pl && pl.pos && !pl.inVehicle) { const qx = pl.pos.x - ai.panX, qz = pl.pos.z - ai.panZ; if (qx * qx + qz * qz < 64) { ai.panX = pl.pos.x; ai.panZ = pl.pos.z; } }
    if (ai.panT <= 0) { ai.panPh = 0; ai.swerveT = 0; }
    else if (ai.panPh === 1) {
      ai.panPhT -= dt;
      if (ai.panPhT <= 0 || spd < 0.3) {
        threatRel(v, ai, _q);
        if (ai.mode === LANE && _q.x > -1 && _q.x < 16 && Math.abs(_q.z) < 7 && ai.s > v.halfL + 5) { ai.panPh = 2; ai.revD = 0; ai.revV = 0; }
        else if (_q.x > -1 && _q.x < 10 && Math.abs(_q.z) < 4.5) ai.panPh = 4;
        else { ai.panPh = 3; planAway(ai); }
      }
    } else if (ai.panPh === 4) {
      threatRel(v, ai, _q);
      if (!(_q.x > -1 && _q.x < 12 && Math.abs(_q.z) < 5)) { ai.panPh = 3; planAway(ai); }
      else if (ai.hornT <= 0 && Math.random() < dt * 0.4) ai.hornT = 0.4 + Math.random() * 0.8;
    }
    if (ai.panPh === 2 && ai.mode === LANE && reverseStep(v, ai, e, dt)) return;
    if (ai.panPh === 1 || ai.panPh === 4) { target = 0; }
    else if (ai.panPh === 3) { panAcc = 2.6; target = ai.mode === TURN ? ai.tspeed * 1.25 : Math.min(e.speed * ai.fac * 1.55, 24); }
  }

  // ── traffic ahead
  const look = ai.mode === TURN ? 7 + spd * spd / 6 : 12 + spd * spd / (2 * B_PLAN) + spd * HEADWAY;
  scanObstacles(v, ai, yaw, look);
  ai.obst = _ov;
  if (_gap < Infinity) {
    let va = followSpeed(_gap, _ovSpd, spd);
    if (ai.goRound && _ov === ai.goRound && _gap > 0.7) va = Math.max(va, 1.2); // creep out round it
    if (va < target) { target = va; reason = _ov ? (_ov.ai && _ov.ai.__traffic ? R_VEH_AI : R_VEH_EXT) : R_STOP; }
    if (spd > va) { const vo = Math.max(0, _ovSpd); need = Math.max(need, (spd * spd - vo * vo) / (2 * Math.max(0.3, _gap - S0))); }
  }

  if (ai.mode === LANE) {
    if (!ai.next) plan(ai);
    const toEnd = e.len - ai.s;
    // ── slow for the turn
    const ts = ai.dir === 0 ? Math.min(e.speed, ai.next.speed) * ai.fac : ai.dir < 0 ? TURN_L : TURN_R;
    const vt = Math.sqrt(ts * ts + 2 * 2.4 * Math.max(0, toEnd - 1));
    if (vt < target) target = vt;
    if (spd > vt) need = Math.max(need, (spd * spd - ts * ts) / (2 * Math.max(0.5, toEnd - 1)));
    // ── stop line, signals, box, crosswalk
    const hw = e.road.hw;
    if (!ai.committed) {
      const dStop = e.stopS - v.halfL - 0.4 - ai.s;
      const sig = sigOf(e);
      let stop = false;
      if (sig === 'R') stop = dStop > -1.8;
      else if (sig === 'Y') stop = (spd * spd) / (2 * 4.5) < dStop + 0.8;
      if (!stop && dStop < 14 && ai.forceGo <= 0 && !roomToLeave(v, ai)) { stop = true; ai.wait4 = _room; }
      // a fast car (the player at 250 km/h, police) closing on the box across our path: wait, even on green.
      // Time to arrival vs the time we need to get through the box; only while we can still stop comfortably.
      if (!stop && thrN && dStop < 40 && dStop > -1.5 && spd * spd / (2 * BRAKE_MAX) < dStop + 1) {
        const nd = NODES[e.to], D = Math.max(0, dStop) + v.halfL * 2 + 2 * Math.max(nd.hx, nd.hz) + 4;
        const tClear = spd > 3 ? D / spd : Math.sqrt(D) + 0.6;
        if (crossThreat(e, ai, Math.min(6.8, tClear + 2))) stop = true;
      }
      // crosswalk: people on the road part of it (not the kerb). After waiting a while (busy scramble: late
      // walkers keep trickling) only people actually in our lane's path hold us, so nobody freezes for ever.
      let pedStop = false;
      if (!stop && dStop < 26) {
        const narrow = ai.pedT > 5, l0 = narrow ? ai.lat - v.halfW - 0.7 : -1.2, l1 = narrow ? ai.lat + v.halfW + 0.7 : hw - 0.3;
        if (pedsInZone(e, e.len - CW_GAP - CW_W - 0.5, e.len - 0.4, l0, l1)) stop = pedStop = true;
      }
      if (pedStop) ai.pedT += dt; else if (spd > 1) ai.pedT = 0;
      if (stop) {
        const va = stopSpeed(dStop);
        if (va < target) { target = va; reason = R_STOP; }
        if (spd > va) need = Math.max(need, spd * spd / (2 * Math.max(0.2, dStop)));
      } else if (dStop <= 0.4 || (sig === 'Y' && dStop < 9)) ai.committed = true; // going on amber: no second thoughts once it turns red
    } else {
      const front = ai.s + v.halfL, cw0 = e.len - CW_GAP - CW_W - 0.4;
      if (front < cw0 + 0.3 && pedsInZone(e, cw0, e.len - 0.4, ai.lat - v.halfW - 0.7, Math.min(hw - 0.3, ai.lat + v.halfW + 0.7))) {
        const va = stopSpeed(cw0 - front); if (va < target) { target = va; reason = R_STOP; }
        if (spd > va) need = Math.max(need, spd * spd / (2 * Math.max(0.2, cw0 - front)));
      }
    }
    // ── siren behind: pull over and stop until it has gone by
    if (sirenBehind(v)) ai.pull = 1.6; else if (ai.pull > 0) ai.pull -= dt;
    if (ai.pull > 0) {
      const kerb = e.road.hw - v.halfW - 0.35;
      ai.latTarget = e.lanes === 2 && ai.lane === 0 ? 1.15 : kerb;
      target = Math.min(target, Math.max(0, spd - 3.2 * dt)); soft = true; reason = R_STOP;
    } else if (!ai.goRound && ai.lcSigT <= 0) ai.latTarget = laneLat(e, ai.lane, ai);
    // ── lanes on avenues
    ai.lcCool -= dt;
    if (e.lanes === 2 && ai.pull <= 0 && !ai.goRound && Math.abs(ai.lat - laneLat(e, ai.lane, ai)) < 0.3) {
      if (ai.needLane >= 0 && ai.lane !== ai.needLane) {
        if (ai.s < e.stopS - 9 && laneFree(v, ai, e, ai.needLane)) changeLane(ai, e, ai.needLane);
        else if (ai.s >= e.stopS - 14 && !ai.committed) {
          // could not get over: go straight instead if possible
          const outs = nextEdges(e); for (let k = 0; k < outs.length; k++) if (turnDir(e, outs[k]) === 0) { setNext(ai, outs[k]); break; }
        }
      } else if (ai.lcCool <= 0 && (reason === R_VEH_AI || reason === R_VEH_EXT) && _ovSpd < e.speed * ai.fac * 0.55 &&
        _gap < 24 && ai.s < e.stopS - 28 && ai.needLane < 0) {
        const other = 1 - ai.lane;
        if (laneFree(v, ai, e, other)) changeLane(ai, e, other);
        else ai.lcCool = 1.5;
      }
    }
    if (ai.lcSigT > 0) ai.lcSigT -= dt;
    // ── blocked by a stopped car that is not traffic: honk, then go round
    handleBlocked(v, ai, e, reason, dt);
  } else {
    // ── TURN: right-turners wait mid-box for oncoming traffic; everyone gives way on the exit crosswalk
    const remaining = (1 - ai.t) * ai.tlen;
    if (ai.dir === 1 && ai.t < 0.32 && mustYieldRight(v, ai)) {
      // wait short of the oncoming lanes (v2: was 0.42)
      const d = (0.32 - ai.t) * ai.tlen, va = stopSpeed(d); if (va < target) { target = va; reason = R_STOP; }
      if (spd > va) need = Math.max(need, spd * spd / (2 * Math.max(0.2, d)));
    }
    const n = ai.next;
    const nl = laneOffset(n, ai.nlane);
    if (pedsInZone(n, 0.4, CW_GAP + CW_W + 0.5, ai.pedT > 5 ? nl - v.halfW - 0.7 : -1.2, ai.pedT > 5 ? nl + v.halfW + 0.7 : n.road.hw - 0.3)) {
      ai.pedT += dt;
      const d = remaining - v.halfL - 0.5;
      if (d > 0.2) { const va = stopSpeed(d); if (va < target) { target = va; reason = R_STOP; } if (spd > va) need = Math.max(need, spd * spd / (2 * d)); }
    } else if (spd > 1) ai.pedT = 0;
    ai.waitT = 0; ai.hornT = 0;
  }
  if (ai.panT > 0 && ai.panPh === 1) { need = Math.max(need, BRAKE_MAX); reason = R_STOP; }
  else if (ai.panT > 0 && ai.panPh === 4) { soft = false; need = Math.max(need, 4); reason = R_STOP; }
  // ── round 3: riders swerve away from trouble; everyone steers round a person lying in the road
  if (ai.mode === LANE) {
    if (ai.swerveT > 0) { ai.swerveT -= dt; ai.latTarget = ai.swerve; }
    if (ai.body) {
      const p = ai.body, so = (p.x - e.ax) * e.dx + (p.z - e.az) * e.dz;
      if (ai.bodyEdge !== e || !lying(p) || so - ai.s < -(v.halfL + 2.5) || G.peds.indexOf(p) < 0) { ai.body = null; ai.latTarget = laneLat(e, ai.lane, ai); }
      else { ai.latTarget = ai.bodyLat; if (target > 3.5) target = 3.5; }
    } else if (_ovBody && spd < 0.6 && _gap < 8) { ai.bodyT += dt; if (ai.bodyT > 1.2) bodyRound(v, ai, e, _ovBody); }
    else ai.bodyT = 0;
  }
  // ── someone standing in the road in front of us: a polite tap of the horn (soon for the player, late for walkers)
  if (spd < 0.5 && _ovPed && !_ovBody && _gap < 5) {
    ai.pedHonkT += dt;
    if (ai.pedHonkT > (_ovPlayer ? 2.5 : 10)) {
      ai.hornCool -= dt;
      if (ai.hornCool <= 0) { ai.hornT = Math.random() < 0.3 ? 0.8 : 0.3; ai.hornCool = 2.5 + Math.random() * 3; }
    }
  } else ai.pedHonkT = 0;

  // ── speed (brake only as hard as the tightest constraint needs: no stamp-and-release)
  if (target > spd) spd = Math.min(target, spd + ai.acc * panAcc * (spd < 4 ? 1.25 : 1) * dt);
  else spd = Math.max(target, spd - (soft ? 3.2 : clamp(need * 1.15 + 0.6, 1.5, BRAKE_MAX)) * dt);
  if (spd < 0) spd = 0;
  let ds = spd * dt;
  if (_gap < Infinity && ds > _gap - 0.25) { ds = Math.max(0, _gap - 0.25); spd = Math.min(spd, ds / Math.max(dt, 1e-4)); }

  // ── waiting bookkeeping (stuck detection)
  ai.reason = reason;
  if (spd < 0.3 && (reason === R_VEH_EXT || reason === R_VEH_AI)) {
    ai.waitT += dt;
    const chain = reason === R_VEH_EXT || (_ov && _ov.ai && _ov.ai.stuckT > 0.5);
    if (chain) ai.stuckT += dt; else ai.stuckT = Math.max(0, ai.stuckT - dt);
  } else if (spd > 1) { ai.waitT = 0; ai.stuckT = 0; }
  if (spd < 0.3) ai.haltT += dt; else if (spd > 1) ai.haltT = 0;

  // ── move
  if (ai.mode === LANE) {
    const d = ai.latTarget - ai.lat;
    const maxRate = ai.swerveT > 0 ? 2.4 : ai.goRound || ai.body ? 1.25 : ai.pull > 0 ? 1.1 : 0.9;
    let rate = clamp(d * (ai.swerveT > 0 ? 3 : 1.6), -maxRate, maxRate);
    if (!ai.goRound && !ai.body) rate *= clamp((spd + 0.4) / 3.5, 0.15, 1);
    if (Math.abs(d) < 0.01) { rate = 0; ai.lat = ai.latTarget; }
    ai.lat += rate * dt;
    ai.yawOff = damp(ai.yawOff, Math.atan2(rate, Math.max(spd, 2)), 9, dt);
    ai.s += ds;
    if (ai.s >= e.len) { const over = ai.s - e.len; ai.s = e.len; beginTurn(v, ai); advanceTurn(ai, over); }
  } else advanceTurn(ai, ds);
  ai.spd = spd;

  // ── pose + outputs
  let x, z, yw;
  if (ai.mode === LANE) {
    const E = ai.edge;
    x = E.ax + E.dx * ai.s + E.lx * ai.lat; z = E.az + E.dz * ai.s + E.lz * ai.lat; yw = E.yaw + ai.yawOff;
  } else {
    bez(ai, ai.t, _p); bezD(ai, ai.t, _q); x = _p.x; z = _p.z; yw = Math.atan2(_q.x, _q.z);
  }
  v.setPose(x, z, yw, true);
  v.speed = spd;
  v.vel.set(Math.sin(yw) * spd, 0, Math.cos(yw) * spd);
  const acc = (spd - ai.prevSpd) / Math.max(dt, 1e-4); ai.prevSpd = spd;
  v.braking = acc < -0.9 || (spd < 0.4 && target < 0.5);
  v.rpm = clamp(0.12 + spd / v.spec.maxSpeed * 1.6 + (acc > 0.5 ? 0.15 : 0), 0, 1);
  const c = v.controls;
  c.throttle = v.braking ? -0.6 : acc > 0.3 ? clamp(acc / 3, 0.2, 1) : 0.08;
  c.steer = ai.mode === TURN ? ai.dir * 0.7 : clamp(-ai.yawOff * 3, -1, 1);
  c.handbrake = false;
  if (ai.hornT > 0) { ai.hornT -= dt; c.horn = ai.hornT > 0; } else c.horn = false;
  // blinker: planned turn when close to the end, or a lane change / pull-over
  const toEnd = ai.mode === LANE ? ai.edge.len - ai.s : 0;
  v.signal = ai.mode === TURN ? ai.dir : (ai.lcSigT > 0 ? ai.lcSig : ai.pull > 0 ? -1 : toEnd < 38 ? ai.dir : 0);
  if (ai.hazT > 0) { ai.hazT -= dt; if (ai.hazT <= 0) v.hazard = false; }
}
function advanceTurn(ai, ds) {
  if (ds <= 0) return;
  // t advances by ds / |B'(t)| (two half steps for accuracy)
  for (let i = 0; i < 2; i++) {
    bezD(ai, ai.t, _q);
    ai.t += (ds * 0.5) / Math.max(0.5, Math.hypot(_q.x, _q.z));
    if (ai.t >= 1) {
      bezD(ai, 1, _q);
      const over = (ai.t - 1) * Math.hypot(_q.x, _q.z) + (i === 0 ? ds * 0.5 : 0);
      ai.t = 1; endTurn(ai, over); return;
    }
  }
}
function changeLane(ai, e, lane) {
  ai.lcSig = lane > ai.lane ? -1 : 1; // toward the kerb = left
  ai.lane = lane; ai.latTarget = laneLat(e, lane, ai); ai.lcSigT = 3.2; ai.lcCool = 7 + Math.random() * 6;
}
function handleBlocked(v, ai, e, reason, dt) {
  // finish a go-round once the obstacle is behind us (or gone)
  if (ai.goRound) {
    const o = ai.goRound;
    const rx = o.pos.x - e.ax, rz = o.pos.z - e.az, so = rx * e.dx + rz * e.dz;
    const passed = so - ai.s < -(v.halfL + o.halfL + 2.5);
    if (o.removed || passed || Math.abs(o.speed) > 2.5 || ai.s > e.stopS - 2 || so < -2) {
      ai.goRound = null; ai.latTarget = laneLat(e, ai.lane, ai);
    } else if (_ov && _ov !== o && _gap < 16 && so - ai.s > v.halfL + o.halfL &&
      (_ov.vel.x * Math.sin(v.yaw) + _ov.vel.z * Math.cos(v.yaw) < -0.5 || Math.cos(_ov.yaw - v.yaw) < -0.5)) {
      // oncoming car and we have not pulled out past the obstacle yet: tuck back in and wait
      ai.goRound = null; ai.latTarget = laneLat(e, ai.lane, ai); ai.waitT = 3.5;
    } else if (so - ai.s > v.halfL + o.halfL && headOnThreat(v, e, ai.s, ai.lat, 3.5)) {
      ai.goRound = null; ai.latTarget = laneLat(e, ai.lane, ai); ai.waitT = 3.5; // something fast coming: tuck back in
    }
  }
  if (reason !== R_VEH_EXT || !_ov || ai.spd > 0.5) return;
  const o = _ov;
  if (Math.abs(o.speed) > 0.6) return; // only stopped / wrecked cars
  // a dead car sitting in the intersection: after a while take another way out of it
  if (ai.waitT > 8 && !ai.goRound) {
    const so = (o.pos.x - e.ax) * e.dx + (o.pos.z - e.az) * e.dz;
    if (so > e.len - 2) {
      const outs = nextEdges(e), k0 = Math.floor(Math.random() * outs.length);
      for (let k = 0; k < outs.length; k++) { const n = outs[(k0 + k) % outs.length]; if (n !== ai.next) { setNext(ai, n); break; } }
      ai.waitT = 4.5; ai.hornCool = 1;
      return;
    }
  }
  // two lanes our way: move over into the other lane round the stopped car (creeping past it as a go-round)
  if (ai.waitT > 2 && e.lanes === 2 && !ai.goRound && ai.pull <= 0 && ai.s < e.stopS - 6) {
    const other = 1 - ai.lane;
    if (laneFree(v, ai, e, other)) {
      changeLane(ai, e, other);
      ai.goRound = o;
      if (ai.needLane >= 0 && ai.needLane !== other) { // the planned turn needs the lane we just left: go straight instead
        const outs = nextEdges(e);
        for (let k = 0; k < outs.length; k++) if (turnDir(e, outs[k]) === 0) { setNext(ai, outs[k]); break; }
        if (ai.needLane >= 0 && ai.needLane !== other) ai.needLane = -1;
      }
      return;
    }
  }
  // horn after ~3 s
  if (ai.waitT > 3) {
    ai.hornCool -= dt;
    if (ai.hornCool <= 0) { ai.hornT = Math.random() < 0.3 ? 0.9 : 0.35; ai.hornCool = 2.2 + Math.random() * 3.5; }
  }
  // go round after ~6 s if the space beside is free
  if (ai.waitT > 6 && !ai.goRound && ai.pull <= 0) {
    const rx = o.pos.x - e.ax, rz = o.pos.z - e.az;
    const olat = rx * e.lx + rz * e.lz, rel = o.yaw - e.yaw;
    const ext = o.halfW * Math.abs(Math.cos(rel)) + o.halfL * Math.abs(Math.sin(rel));
    const lim = e.road.hw - v.halfW - 0.25;
    let want = olat - ext - v.halfW - 0.55;           // pass on the right (toward the centre line)
    if (want < -lim) {
      want = olat + ext + v.halfW + 0.55;             // or squeeze by on the kerb side
      if (want > lim) return;
    }
    // is that strip free (ignoring the obstacle)? look far ahead for oncoming cars
    const so = rx * e.dx + rz * e.dz, vs = G.vehicles;
    for (let k = 0; k < vs.length; k++) {
      const q = vs[k]; if (q === v || q === o || q.removed || q._trOff) continue;
      const qx = q.pos.x - e.ax, qz = q.pos.z - e.az, qs = qx * e.dx + qz * e.dz - ai.s;
      const qv = q.vel.x * e.dx + q.vel.z * e.dz; // < 0 = coming towards us: look as far as 6 s of its speed
      if (qs < -8 || qs > so - ai.s + 48 + Math.max(0, -qv) * 6) continue;
      const ql = qx * e.lx + qz * e.lz;
      if (Math.abs(ql - want) < v.halfW + q.halfW + 0.5) return;
    }
    if (ai.s > e.stopS - 10) return;
    if (headOnThreat(v, e, ai.s, want, 7)) return;
    ai.goRound = o; ai.latTarget = want; ai.lcSig = want < ai.lat ? 1 : -1; ai.lcSigT = 2.5;
  }
}

// ───────────────────────── deadlocks ─────────────────────────
/** Follow "who is waiting for whom" (car ahead, or the car filling our exit). A closed loop of cars that have all
 * stood still for a while can never clear by itself: if one of them is out of sight it is taken away, otherwise
 * the one with priority (in the box, then the oldest) is allowed to squeeze past the car it waits for. */
function breakDeadlocks() {
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i], ai = v.ai;
    if (!ai || ai.mode === LOOSE || ai.haltT < 4) continue;
    _chain.length = 0;
    let o = v, loop = false;
    for (let n = 0; n < 16; n++) {
      const a = o.ai; if (!a || !a.__traffic || a.mode === LOOSE || a.haltT < 4) break;
      _chain.push(o);
      const nx = a.obst || a.wait4; if (!nx) break;
      if (nx === v) { loop = true; break; }
      if (_chain.indexOf(nx) >= 0) break; // a loop further on: found again from one of its own members
      o = nx;
    }
    if (!loop || _chain.length < 2) continue;
    deadlocksBroken++;
    // hidden member → remove it (lowest priority first)
    let victim = null;
    for (const c of _chain) if (!keep(c) && !visible(c.pos.x, c.pos.z) && (!victim || prio(c.ai) < prio(victim.ai))) victim = c;
    if (victim) { despawn(victim); return; }
    let best = _chain[0];
    for (const c of _chain) { const pa = prio(c.ai), pb = prio(best.ai); if (pa > pb || (pa === pb && c.ai.id < best.ai.id)) best = c; }
    const a = best.ai;
    if (a.obst) { a.ghost = a.obst; a.ghostT = 4; }
    if (a.wait4) a.forceGo = 4;
    a.haltT = 0;
    return;
  }
}

// ───────────────────────── crashes, carjacks, release ─────────────────────────
function onCrash(d) {
  if (!d) return;
  for (const v of [d.vehicle, d.other]) {
    if (!v || !isMine(v)) continue;
    const ai = v.ai;
    if (ai.mode === LOOSE) { ai.looseT = Math.min(ai.looseT, 0.5); continue; }
    if ((d.impulse || 0) <= 3) continue;
    ai.mode = LOOSE; ai.looseT = 0; ai.goRound = null;
    v.kinematic = false; v.hazard = true; v.signal = 0;
    const c = v.controls; c.throttle = 0; c.steer = 0; c.handbrake = false; c.horn = false;
  }
}
function onCarjack(d) {
  const v = d && d.vehicle; if (!v || !isMine(v)) return;
  const lx = Math.cos(v.yaw), lz = -Math.sin(v.yaw), off = v.halfW + 0.9;
  const x = v.pos.x + lx * off, z = v.pos.z + lz * off;
  release(v);
  try { spawnPed(x, z, { flee: true, role: 'driver' }); } catch (e) { console.error('[traffic] spawnPed', e); }
}
function handleLoose(v, ai, dt) {
  ai.looseT += dt;
  const c = v.controls; c.throttle = 0; c.steer = 0; c.horn = false;
  c.handbrake = ai.looseT > 1.2;
  const moving = Math.hypot(v.vel.x, v.vel.z) > 0.6 || Math.abs(v.speed) > 0.6;
  if (ai.looseT > 2.6 && !moving) {
    if (v.health > 20) {
      const ne = nearestEdge(v.pos.x, v.pos.z, v.yaw);
      if (ne && ne.dist < 2.2 && Math.abs(angleDiff(ne.edge.yaw, v.yaw)) < 0.7) {
        const e = ne.edge, rx = v.pos.x - e.ax, rz = v.pos.z - e.az;
        ai.mode = LANE; ai.edge = e; ai.s = clamp(rx * e.dx + rz * e.dz, 0, e.len); ai.lane = ne.lane;
        ai.lat = rx * e.lx + rz * e.lz; ai.latTarget = laneLat(e, ai.lane, ai);
        ai.yawOff = angleDiff(e.yaw, v.yaw); ai.spd = 0; ai.prevSpd = 0;
        ai.committed = ai.s > e.stopS - v.halfL - 0.4; ai.next = null; ai.waitT = 0; ai.stuckT = 0;
        ai.hazT = 2.5; plan(ai);
        v.kinematic = true; c.handbrake = false;
        return;
      }
    }
    if (ai.looseT > 7) abandon(v);
  }
}
function forget(v) {
  const k = cars.indexOf(v); if (k >= 0) cars.splice(k, 1);
  const ai = v.ai;
  if (ai && ai.__traffic) { v.ai = null; ai.goRound = null; ai.obst = null; ai.edge = ai.next = ai.prev = null; pool.push(ai); }
}
function abandon(v) {
  forget(v);
  v.driver = null; v.kinematic = false; v.hazard = true; v.signal = 0;
  const c = v.controls; c.throttle = 0; c.steer = 0; c.handbrake = true; c.horn = false;
}
/** Stop driving this vehicle (it was carjacked / wrecked): sets v.kinematic=false, v.driver=null, forgets it. */
export function release(v) {
  if (!v) return;
  const mine = isMine(v);
  if (mine) forget(v);
  if (mine || v.driver === 'ai') {
    v.kinematic = false; v.driver = null; v.signal = 0;
    if (v.controls) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.horn = false; v.controls.handbrake = true; }
  }
}
function despawn(v) {
  if (keep(v)) { release(v); return; } // bought / job / starter cars are never taken away: just stop driving them
  despawnedTotal++; forget(v); removeVehicle(v);
}

// ───────────────────────── population ─────────────────────────
function makeCar(type, e, lane, s, spd) {
  lanePoint(e, lane, s, _p);
  const v = createVehicle(type, _p.x, _p.z, e.yaw, { driver: 'ai', kinematic: true, color: colorFor(type, Math.random()) });
  v.signal = 0; v.hazard = false;
  const ai = resetAI(newAI()); ai.__traffic = true;
  ai.bike = !!(v.spec && v.spec.bike);
  if (v.type === 'scooter') ai.fac *= 0.84; else if (v.type === 'bike') ai.fac *= 1.06; else if (v.type === 'bus') ai.fac *= 0.9;
  ai.edge = e; ai.lane = lane; ai.s = s; ai.lat = ai.latTarget = laneLat(e, lane, ai);
  if (ai.bike) { lanePoint(e, lane, s, _p); const bo = ai.lat - laneOffset(e, lane); v.setPose(_p.x + e.lx * bo, _p.z + e.lz * bo, e.yaw); }
  ai.spd = ai.prevSpd = spd;
  v.ai = ai; cars.push(v);
  plan(ai);
  ai.committed = s > e.stopS - v.halfL - 0.4;
  v.speed = spd; v.vel.set(Math.sin(e.yaw) * spd, 0, Math.cos(e.yaw) * spd);
  return v;
}
function trySpawn(dmin, dmax, wantHidden, camMin = 0) {
  let e, onBias = false;
  const be = biasRoad && roadEdges.get(biasRoad);
  if (be && Math.random() < 0.5 + 0.2 * SP.k) { e = be[Math.floor(Math.random() * be.length)]; onBias = true; }
  else e = EDGES[Math.floor(Math.random() * EDGES.length)];
  if (e.len < 24) return false;
  // avenues carry most of the traffic, back lanes little
  if (e.road.cls === 'lane' ? Math.random() < 0.55 : e.road.cls === 'street' ? Math.random() < 0.2 : false) return false;
  const s = 5 + Math.random() * (e.len - 18);
  const lane = e.lanes === 2 ? (Math.random() < 0.5 ? 0 : 1) : 0;
  lanePoint(e, lane, s, _p);
  const dx = _p.x - focus.x, dz = _p.z - focus.z, d2 = dx * dx + dz * dz;
  if (d2 < dmin * dmin || d2 > dmax * dmax) return false;
  // never close to the player himself: the faster he goes, the further out (≥ 200 m at 250 km/h)
  if (G.mode !== 'title') {
    const px = _p.x - SP.px, pz = _p.z - SP.pz;
    if (px * px + pz * pz < SP.pMin * SP.pMin) return false;
  }
  if (camMin > 0 && G.camera) {
    const c = G.camera.position, cx = _p.x - c.x, cz = _p.z - c.z;
    if (cx * cx + cz * cz < camMin * camMin) return false;
  }
  if (wantHidden && visible(_p.x, _p.z)) {
    // far down the road the player is driving on, haze hides the moment a car appears
    if (!onBias) return false;
    const c = G.camera.position, cx = _p.x - c.x, cz = _p.z - c.z, m = Math.max(125, SP.pMin);
    if (cx * cx + cz * cz < m * m) return false;
  }
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o.removed) continue;
    const ox = o.pos.x - _p.x, oz = o.pos.z - _p.z, r = o.radius + 3 + 9;
    if (ox * ox + oz * oz < r * r) return false;
  }
  if (pedsInZone(e, s - 4, s + 4, -0.5, e.road.hw)) return false;
  const type = pickType(_p.x, _p.z, e);
  // arriving at a red light: already slow
  let spd = e.speed * (0.55 + Math.random() * 0.2);
  const sig = sigOf(e), dStop = e.stopS - 3 - s;
  if (sig !== 'G') spd = Math.min(spd, stopSpeed(Math.max(0, dStop)) * 0.8);
  makeCar(type, e, lane, s, spd); spawnedTotal++;
  return true;
}
function targetCount() { return Math.round(BASE_CARS * clamp(G.quality.density ?? 1, 0.2, 1.5) * (1 + 0.25 * SP.k)); }
function cleanupAbandoned() {
  const pv = G.player && G.player.inVehicle;
  let n = 0;
  for (const v of G.vehicles) {
    const ab = !v.removed && !v.driver && !v.parked && !v.kinematic && v !== pv && v.type !== 'police' && v.type !== 'pbike' && !keep(v) &&
      !(v.ai && !v.ai.__traffic);
    if (ab) { if (!abandonSeen.has(v)) abandonSeen.set(v, G.time); n++; }
    else if (abandonSeen.has(v)) abandonSeen.delete(v);
  }
  for (const v of abandonSeen.keys()) if (v.removed || G.vehicles.indexOf(v) < 0) abandonSeen.delete(v);
  while (n > MAX_ABANDONED) {
    let oldest = null, ot = Infinity;
    for (const [v, t] of abandonSeen) {
      const dx = v.pos.x - focus.x, dz = v.pos.z - focus.z;
      if (dx * dx + dz * dz < 70 * 70 || inView(v.pos.x, v.pos.z, 4)) continue;
      if (t < ot) { ot = t; oldest = v; }
    }
    if (!oldest) break;
    abandonSeen.delete(oldest); removeVehicle(oldest); n--;
  }
}

// ───────────────────────── init / update ─────────────────────────
function buildOpp() {
  OPP = new Array(EDGES.length).fill(null);
  for (const e of EDGES) for (const o of EDGES) if (o.to === e.to && o.dx === -e.dx && o.dz === -e.dz && o !== e) { OPP[e.id] = o; break; }
}
/** Round 3: nobody parks on the tower plaza, at its entrance (the pavement round the lot) or in front of a room door. */
function noParking(x, z, doorR) {
  const T = TOWER_SITE;
  if (T && x > T.x0 - 6 && x < T.x1 + 6 && z > T.z0 - 6 && z < T.z1 + 6) return true;
  for (let k = 0; k < ROOMS.length; k++) {
    const r = ROOMS[k], d = r && r.door; if (!d || r.upper || !(d.x === d.x)) continue;
    if (Math.hypot(x - d.x, z - d.z) < doorR) return true;
  }
  return false;
}
function parkCars() {
  const r = rng(7341);
  const parkTotal = PARK_MIX.reduce((a, m) => a + (VEHICLE_TYPES.includes(m[0]) ? m[1] : 0), 0);
  const parkMix = PARK_MIX.filter(m => VEHICLE_TYPES.includes(m[0]));
  PARKING.forEach((lot, li) => {
    lot.spots.forEach((sp, si) => {
      const starter = li === 0 && si === 2;
      const fill = r();
      if (!starter && fill > 0.7) return;
      if (!starter && noParking(sp.x, sp.z, 5.5)) return;
      const hatch = !!VEHICLE_SPECS.hatch;
      const type = starter ? (hatch ? 'hatch' : 'kei') : pickWeighted(parkMix, parkTotal, r());
      const color = starter ? (hatch ? STARTER_HATCH : STARTER_COLOR) : colorFor(type, r());
      // a little real-world untidiness: not every car is dead straight in its bay
      const jit = starter ? 0 : (r() - 0.5) * 0.08, sx = starter ? 0 : (r() - 0.5) * 0.18;
      const v = createVehicle(type, sp.x + Math.cos(sp.yaw) * sx, sp.z - Math.sin(sp.yaw) * sx, sp.yaw + jit, { parked: true, driver: null, color });
      v.signal = 0; v.hazard = false;
      if (starter) { v.starter = true; v.owned = true; v.lightsOn = false; STARTER_BAY = { x: v.pos.x, z: v.pos.z, yaw: v.yaw, type, color }; }
      else v.lightsOn = false;
    });
  });
}
/** Review fix: New Game ("Your car waits in the coin parking") puts the starter back in its bay, mended, with nothing
 *  else parked on it — unless he is sitting in it. Re-creates it if it is gone. */
let STARTER_BAY = null;
function onNewGame() {
  const B = STARTER_BAY; if (!B) return;
  const pv = G.player && G.player.inVehicle;
  let v = G.vehicles.find(o => o && o.starter && !o.removed) || null;
  if (v && v === pv) return;
  for (const o of G.vehicles.slice()) {
    if (o === v || o === pv || o.removed || o.owned || o.missionCar || o.display || o.locked || o.driver === 'police') continue;
    if (Math.hypot(o.pos.x - B.x, o.pos.z - B.z) < o.halfL + 2.6) { if (isMine(o)) despawn(o); else removeVehicle(o); }
  }
  if (!v) { v = createVehicle(B.type, B.x, B.z, B.yaw, { parked: true, driver: null, color: B.color }); v.starter = true; v.owned = true; }
  else {
    v.setPose(B.x, B.z, B.yaw); v.parked = true; v.driver = null; v._sleep = false;
    if (vehRepair) vehRepair(v);
    v.dents = null; v._glassK = 0; v.hits = 0; if (v.alarm) v._alarmEnd = -1;
  }
  v.signal = 0; v.hazard = false; v.lightsOn = false;
}

// ── parked motorbikes + scooters: small groups on the pavement edge of shop streets and in the back corners of
// coin-parking lots. Never near a room door, the start walk, street furniture, crossings or lot entrances.
const PB_START = { ax: 34.6, az: 85.9 };
function segD(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  const t = L2 > 1e-9 ? clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}
function bikeSpotOk(x, z) {
  if (noParking(x, z, 4.4)) return false;
  if (props.keepBlocked && props.keepBlocked(x, z, 1.1)) return false;
  const sc = POI.starterCar; if (sc && segD(x, z, PB_START.ax, PB_START.az, sc.x, sc.z) < 3.5) return false;
  if (isBlocked(x, z, 0.75, 0.3)) return false;
  const F = props.FURNITURE;
  if (F) for (let k = 0; k < F.length; k++) { const f = F[k]; if (Math.abs(f.x - x) < 1.8 && Math.abs(f.z - z) < 1.8) return false; }
  return true;
}
function clearOfVehicles(v) {
  const vs = G.vehicles;
  for (let k = 0; k < vs.length; k++) {
    const o = vs[k]; if (o === v || o.removed) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z; if (dx * dx + dz * dz > 49) continue;
    if (obbGap(v, o) < 0.22) return false;
  }
  return true;
}
function parkBikes() {
  const two = ['scooter', 'bike'].filter(t => VEHICLE_SPECS[t]);
  if (!two.length) return 0;
  const r = rng(5519), low = G.quality.level === 'low';
  const cap = Math.round((low ? 12 : 30) * clamp(G.quality.density ?? 1, 0.4, 1.2));
  let made = 0;
  const pickT = () => (two.length > 1 && r() < 0.38 ? 'bike' : two[0]);
  const place = (type, x, z, yaw) => {
    if (made >= cap || !bikeSpotOk(x, z)) return false;
    const v = createVehicle(type, x, z, yaw, { parked: true, driver: null, color: colorFor(type, r()) });
    if (!clearOfVehicles(v)) { removeVehicle(v); return false; }
    v.signal = 0; v.hazard = false; v.lightsOn = false; made++;
    return true;
  };
  // 1) coin-parking back corners (not the starter lot): 2–3 bikes side by side, nose out, behind the end bay
  for (let li = 1; li < PARKING.length; li++) {
    const lot = PARKING[li]; if (r() > 0.7) continue;
    const n = 2 + (r() < 0.5 ? 1 : 0), end = r() < 0.5 ? 0 : lot.spots.length - 1;
    const sp = lot.spots[end], ns = lot.side === 'n' || lot.side === 's';
    const fx = Math.sin(sp.yaw), fz = Math.cos(sp.yaw);       // nose (toward the street)
    const sideSign = end === 0 ? -1 : 1;                      // along the lot, toward its outer end
    const ax = ns ? 1 : 0, az = ns ? 0 : 1;
    for (let b = 0; b < n; b++) {
      const lat = sideSign * (1.05 - b * 0.85), back = 3.65;   // spot centre is 4.6 m in; bikes stand 8.25 m in
      place(pickT(), sp.x + ax * lat - fx * back, sp.z + az * lat - fz * back, sp.yaw + (r() - 0.5) * 0.12);
    }
  }
  // 2) shop streets (mixed / core / nightlife blocks): groups of 2–4 parallel to the kerb, 0.6 m in
  const shopBlocks = BLOCKS.filter(b => b.kind === 'M' || b.kind === 'N' || b.kind === 'C');
  for (let pass = 0; pass < 2; pass++) for (const b of shopBlocks) {
    if (made >= cap) break;
    if (r() < (pass ? 0.55 : 0.2)) continue;
    const side = 'nsew'[Math.floor(r() * 4)], ns = side === 'n' || side === 's';
    const a0 = (ns ? b.x0 : b.z0) + 14, a1 = (ns ? b.x1 : b.z1) - 14; if (a1 - a0 < 6) continue;
    const at = a0 + r() * (a1 - a0);
    // not across a lot entrance or a reserved front (koban, garage)
    let bad = false;
    for (const rv of b.reserved) {
      const lo = ns ? rv.x0 : rv.z0, hi = ns ? rv.x1 : rv.z1;
      const touches = side === 'n' ? rv.z0 < b.z0 + 4 : side === 's' ? rv.z1 > b.z1 - 4 : side === 'w' ? rv.x0 < b.x0 + 4 : rv.x1 > b.x1 - 4;
      if (touches && at > lo - 5 && at < hi + 5) bad = true;
    }
    if (bad) continue;
    const n = 2 + Math.floor(r() * 3), dir = r() < 0.5 ? 1 : -1;
    const yaw = ns ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (dir > 0 ? 0 : Math.PI);
    for (let k = 0; k < n; k++) {
      const a = at + (k - (n - 1) / 2) * 2.35, jy = (r() - 0.5) * 0.1;
      const x = ns ? a : side === 'w' ? b.x0 + 0.62 : b.x1 - 0.62;
      const z = ns ? (side === 'n' ? b.z0 + 0.62 : b.z1 - 0.62) : a;
      place(pickT(), x, z, yaw + jy);
    }
  }
  return made;
}
export function init() {
  typeMix = TYPE_MIX.filter(m => VEHICLE_TYPES.includes(m[0]));
  mixTotal = typeMix.reduce((a, m) => a + m[1], 0);
  buildOpp();
  for (const e of EDGES) { if (!roadEdges.has(e.road)) roadEdges.set(e.road, []); roadEdges.get(e.road).push(e); }
  parkCars();
  try { parkedBikes = parkBikes(); } catch (err) { console.error('[traffic] parkBikes', err); }
  G.on('crash', onCrash);
  G.on('carjack', onCarjack);
  G.on('crime', onCrime); G.on('hit', onHit); G.on('attack', onAttack);
  G.on('newgame', onNewGame);
  // fill the city right away (the title screen shows it): anywhere 12..180 m from the focus
  updateFocus(); updateFrustum(); markVehicles(); markPeds();
  const want = targetCount();
  for (let i = 0, made = 0; i < 900 && made < want; i++) if (trySpawn(12, SPAWN_MAX, false)) made++;
}
export function update(dt) {
  if (!dt || dt <= 0) return;
  updateFocus(); updateFrustum(); markVehicles(); markPeds(); gatherThreats(); countTypes();
  let active = 0;
  for (let i = cars.length - 1; i >= 0; i--) {
    const v = cars[i]; if (!v) continue;
    const ai = v.ai;
    if (v.removed || !ai || !ai.__traffic) { cars.splice(i, 1); continue; }
    if (ai.mode !== LOOSE && (!v.kinematic || v.driver !== 'ai')) { forget(v); continue; }   // someone else took it
    if (ai.mode === LOOSE && v.driver !== 'ai') { forget(v); continue; }
    const dx = v.pos.x - focus.x, dz = v.pos.z - focus.z, d2 = dx * dx + dz * dz;
    if (d2 > SP.desp * SP.desp && !inView(v.pos.x, v.pos.z)) { despawn(v); continue; }
    // fast player: what he has left behind (out of view) goes early, so the budget lives on the road ahead
    if (SP.k > 0.2) {
      const bx = v.pos.x - SP.px, bz = v.pos.z - SP.pz;
      if (bx * SP.fwdX + bz * SP.fwdZ < -40 && bx * bx + bz * bz > 140 * 140 && !inView(v.pos.x, v.pos.z)) { despawn(v); continue; }
    }
    if (ai.mode === LOOSE) { handleLoose(v, ai, dt); continue; }
    if (ai.stuckT > 25 && !inView(v.pos.x, v.pos.z)) { despawn(v); continue; }
    // stalled for a very long time (a jam we could not untangle, someone lying in the road...): quietly
    // take it away once nobody can see it — a fresh car appears somewhere else
    if (ai.haltT > 80 && !visible(v.pos.x, v.pos.z)) { stallDespawns++; despawn(v); continue; }
    try { drive(v, ai, dt); }
    catch (err) { if (!warnedSpawn) { console.error('[traffic] drive', err); warnedSpawn = true; } despawn(v); continue; }
    active++;
  }
  biasT -= dt;
  if (biasT <= 0) {
    biasT = 0.5;
    const pv = G.mode === 'play' && G.player && G.player.inVehicle;
    const ne = pv ? nearestEdge(pv.pos.x, pv.pos.z) : null;
    biasRoad = ne && ne.dist < 9 && ne.edge.road.cls !== 'lane' ? ne.edge.road : null;
  }
  deadlockT -= dt;
  if (deadlockT <= 0) { deadlockT = 0.5; breakDeadlocks(); }
  // population: out of sight first; failing that only far away (fog hides the pop)
  const want = targetCount();
  let spawned = 0;
  const smin = Math.min(SPAWN_MIN, SP.sMax - 40), tries = SP.k > 0 ? 22 : 14;
  for (let a = 0; a < tries && active < want && spawned < (SP.k > 0.5 ? 3 : 2); a++) {
    if (a < tries - 4 ? trySpawn(smin, SP.sMax, true) : trySpawn(140, SP.sMax + 10, false, Math.max(115, SP.pMin))) { active++; spawned++; }
  }
  abandonCheckT -= dt;
  if (abandonCheckT <= 0) { abandonCheckT = 1; cleanupAbandoned(); }
}

/** Debug numbers for tests: {cars, moving, minGap, waitingRed, abandoned}. */
export function stats() {
  let minPair = null, moving = 0, waitingRed = 0, minGap = Infinity, stopped = 0, sumSpd = 0, maxStuck = 0, maxWait = 0;
  let stopped20 = 0, wrongWay = 0, overlaps = 0, bikes = 0;
  for (const v of cars) {
    const a = v.ai; if (!a || a.mode === LOOSE) continue;
    if (a.haltT > 20) stopped20++;
    if (a.bike) bikes++;
    if (a.mode === LANE && ((a.lat < -0.3 && !a.goRound) || Math.abs(angleDiff(a.edge.yaw, v.yaw)) > 1.6)) wrongWay++;
    moving++; sumSpd += a.spd; if (a.spd < 0.3) stopped++; maxStuck = Math.max(maxStuck, a.stuckT); maxWait = Math.max(maxWait, a.waitT);
    if (a.mode === LANE && a.reason === R_STOP && a.spd < 0.3 && sigOf(a.edge) === 'R' && a.edge.stopS - a.s < 12) waitingRed++;
  }
  // oriented-box separation (conservative: circle of half width along the body)
  for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
    const a = cars[i], b = cars[j]; if (a.ai.mode === LOOSE || b.ai.mode === LOOSE) continue;
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
    if (dx * dx + dz * dz > 100) { continue; }
    const g = obbGap(a, b);
    if (g < -0.05) overlaps++;
    if (g < minGap) { minGap = g; minPair = [a.ai.id, a.ai.mode, a.ai.edge.id, +a.ai.s.toFixed(1), +a.ai.t.toFixed(2), b.ai.id, b.ai.mode, b.ai.edge.id, +b.ai.s.toFixed(1), +b.ai.t.toFixed(2)]; }
  }
  return { cars: cars.length, moving, minGap: +minGap.toFixed(2), waitingRed, abandoned: abandonSeen.size, target: targetCount(),
    stopped, avgSpd: +(sumSpd / Math.max(1, moving)).toFixed(1), maxStuck: +maxStuck.toFixed(1), maxWait: +maxWait.toFixed(1),
    turnsDone, spawnedTotal, despawnedTotal, deadlocksBroken, stallDespawns, minPair,
    stopped20, wrongWay, overlaps, bikes, parkedBikes, types: distinctTypes, pMin: Math.round(SP.pMin), sMax: Math.round(SP.sMax) };
}
function obbGap(a, b) {
  // sample b's corners against a's box and vice versa; returns the smallest outside distance (negative = overlap)
  let best = Infinity;
  for (let pass = 0; pass < 2; pass++) {
    const A = pass ? b : a, B = pass ? a : b;
    const s = Math.sin(A.yaw), c = Math.cos(A.yaw), sb = Math.sin(B.yaw), cb = Math.cos(B.yaw);
    for (let k = 0; k < 4; k++) {
      const fl = (k & 1 ? 1 : -1) * B.halfL, ll = (k & 2 ? 1 : -1) * B.halfW;
      const px = B.pos.x + sb * fl + cb * ll - A.pos.x, pz = B.pos.z + cb * fl - sb * ll - A.pos.z;
      const lon = Math.abs(px * s + pz * c) - A.halfL, lat = Math.abs(px * c - pz * s) - A.halfW;
      const d = lon > 0 || lat > 0 ? Math.hypot(Math.max(lon, 0), Math.max(lat, 0)) : Math.max(lon, lat);
      if (d < best) best = d;
    }
  }
  return best;
}
