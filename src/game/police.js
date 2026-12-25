// police.js — heat (police attention 0..5), patrol cars + police bikes, pursuit AI, roadblocks with flares,
// the police helicopter with its searchlight, stake-outs at shop doors, busted / respawn.
//
// Police cars and bikes are ordinary dynamic Vehicles (vehicles.js physics). Every frame each unit writes v.controls
// (throttle / steer / handbrake / horn) and v.siren. Routing is a BFS over the lane graph (NODES / node.out);
// steering is pure pursuit along lane centre lines. v2 (fast game): speeds are fractions of each unit's own
// v.spec.maxSpeed; the nearest unit tails him, the others predict his road ahead and race to cut him off at a junction;
// close up they shadow him at speed (no contact above ~85 km/h), PIT-nudge at mid speed (heat ≥ 3) and box him in
// when he slows (heat ≥ 2). Bikes (type 'pbike' when vehicles.js has it) join from heat 2 and filter through traffic.
// Heat 3 adds roadblocks on his likely road (always with one gap), heat 4 the helicopter, heat 5 everything.
//
// Exports: init, update, addHeat(amount, reason), clearHeat(), getUnits() → [{x,z,yaw,type}], isEvading(),
//          getSearchArea() → {x,z,r}|null, getBustProgress() → 0..1, getHeli() → {x,y,z,yaw,beam,bx,bz,state}|null,
//          isStakeout() → true while units wait outside the shop he was seen walking into.
// Events: 'heat', 'busted' (as v1) · 'heli' {on, x, y, z, beam} (on change and ~5×/s while it flies).
//
// PROGRESS NOTES (round 3, police3) — see "round 3: crimes" below.
//   done: 'crime' listener (assault fists +0.5 capped at heat 2 · weapon +1 · kill +2, ≥ heat 3 from the 2nd kill ·
//         body +0.5; unseen crimes add nothing; a unit in sight of the spot counts as a witness) · 'hit' on a police
//         vehicle +2 (3 s cooldown) · units drive to the reported spot first when they have not seen him (siteRep,
//         copSeenT) · armed player in sight of a unit → heat ≥ 1 · G.player.calmUntil cools 1.6× faster ·
//         stake-out when he runs into a room ≤ 8 s after a witnessed crime nearby, or the crime was in his room ·
//         bust LOS ignores the thing he stands on (bigger jump: roof / kiosk next to a unit is still "stopped near") ·
//         old 'pedHit' punch heat is skipped once peds.js has damagePed (it then sends 'crime') · resets on
//         'newgame' / 'respawn'. Crimes with by:'other' are ignored; car-contact crimes count only when fatal
//         (onPedHit already gives 1.2 for the contact). An empty (driverless) police car hit adds nothing unless a unit sees.
//   verified (smoke pl3): every rule by emitted events; real combat+peds: fists capped < 2, katana weapon +1, kill → 3.
//   not verified end to end: 'hit' on a police car (combat.js impact() crashed in that run, before it emitted 'hit').
// REVIEW (rvc): a fatal car hit now totals +2 (legacy 1.2 from 'pedHit' + 0.8 from the 'kill' crime), was 3.2 → two
//   witnessed accidents gave heat 5. Verified end to end: armed in sight → 1, bat on a police car → 2, stake-out in the konbini.
import * as THREE from 'three';
import * as peds from '../entities/peds.js';
import { G, LAYER } from '../core/g.js';
import { clamp, angleDiff, canvasTex, mergeGeos, tint, place } from '../core/util.js';
import { NODES, EDGES, lanePoint, nearestEdge, nearestNode, nextEdges, segmentHit, isBlocked, signalState, POI, ROOMS, roomAt, CURB, groundY, collidersIn } from '../world/layout.js';
import { createVehicle, removeVehicle, VEHICLE_SPECS } from '../entities/vehicles.js';
import { teleport } from '../entities/player.js';

// ───────────────────────── tuning ─────────────────────────
// vf = cruise as a fraction of the unit's own top speed. cars/bikes = pursuing units at this level.
const LV = [
  { cars: 0, bikes: 0, vf: 0.3, ram: false, box: false, aggr: 0 },     // 0: one calm patrol car, no siren
  { cars: 1, bikes: 0, vf: 0.62, ram: false, box: false, aggr: 0.3 },  // 1: one car follows with lights on
  { cars: 2, bikes: 1, vf: 0.76, ram: false, box: true, aggr: 0.55 },  // 2: two cars + a bike, box him in when slow
  { cars: 3, bikes: 1, vf: 0.86, ram: true, box: true, aggr: 0.7 },    // 3: + PIT nudges, roadblocks
  { cars: 3, bikes: 2, vf: 0.93, ram: true, box: true, aggr: 0.85 },   // 4: + helicopter
  { cars: 4, bikes: 2, vf: 0.98, ram: true, box: true, aggr: 1 },      // 5: everything
];
const SPAWN_MIN = 110, SPAWN_MAX = 180, SPAWN_FOOT_MIN = 48, SPAWN_FOOT_MAX = 85;
const SIGHT = 75, DIRECT = 48;
const EVADE_AFTER = 12, EVADE_STEP = 9;
const BUST_HOLD = 2.5, BUST_SEQ = 3.5, BUST_GRACE = 10;
const FAST = 24;            // m/s: above this, units shadow him and never touch
const STAKE_MAX = 40;       // s: how long they wait outside a door before giving up and searching
const HELI_ALT = 45, HELI_VMAX = 60, HELI_ACC = 15, BEAM_R = 7.5, BEAM_V = 56, BEAM_REACH = 72;

// ───────────────────────── state ─────────────────────────
const units = [];        // moving units {v, mode:'patrol'|'chase'|'leave', role:'tail'|'cut', bike, e, ne, ...}
const wrecks = [];       // dead police cars waiting to be cleaned up {v, t}
let roadblock = null;    // {cars:[v], flares:[{x,z,ph}], cones:[{x,z,yaw}], x, z, born}
let spawnT = 0, redeployT = 0, patrolT = 8, rbT = 6, sightT = 0, lastSeenT = -999, evadeAcc = 0, revealT = 0, roleT = 0, predT = 0, crowdT = 0;
let crimeT = -999, evading = false, bustT = 0, shoutDone = false, nextSlot = 0, evadeSaid = false, seenOnce = false;
let noBustUntil = -999, bustWarnT = -999, crowdN = 0, curRoom = null, stake = null, stakeT = 0, stakeSaid = false;
// round 3: copSeenT = a unit really saw him; siteRep = the last report came from witnesses only (units go to the spot)
let copSeenT = -999, siteRep = false, kills = 0, polHitT = -999, armedT = 0, crimeSeenT = -999, crimeX = 0, crimeZ = 0;
const lastKnown = { x: 0, z: 0, t: -999 };
const bust = { active: false, t: 0, done: false, fine: 0 };

// scratch (no per-frame allocations)
const _P = { x: 0, z: 0 }, _A = { x: 0, z: 0 }, _B = { x: 0, z: 0 }, _dir = new THREE.Vector3();
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qFlat = new THREE.Quaternion(), _pos = new THREE.Vector3(), _scl = new THREE.Vector3(), _col = new THREE.Color();
const _unitsOut = []; const _unitPool = [];
const _pred = [], _predD = new Float32Array(8); let _predN = 0, _predSp = 0;

const quality = () => (G.quality && G.quality.level) || 'high';
const bikeType = () => (VEHICLE_SPECS && VEHICLE_SPECS.pbike ? 'pbike' : null);
function lvCfg(lvl) {
  const c = LV[clamp(lvl, 0, 5)], low = quality() === 'low';
  return low ? { ...c, cars: Math.min(c.cars, 2), bikes: Math.min(c.bikes, 1) } : c;
}
const LVQ = [[], [], [], [], [], []]; // per-quality cached configs (no per-frame object spread)
let lvqFor = '';
function cfgFor(lvl) {
  const q = quality();
  if (q !== lvqFor) { lvqFor = q; for (let i = 0; i < 6; i++) LVQ[i] = lvCfg(i); }
  return LVQ[clamp(lvl, 0, 5)];
}
const maxMoving = () => (quality() === 'low' ? 4 : 8);
const vmaxOf = v => (v.spec && v.spec.maxSpeed) || 50;

// ───────────────────────── heat ─────────────────────────
function setHeat(h, reason) {
  const prev = G.heat;
  G.heat = clamp(h, 0, 5);
  const a = Math.floor(prev), b = Math.floor(G.heat);
  if (a !== b) G.emit('heat', { level: b, prev: a, reason });
  if (b > a) { lastSeenT = G.time; evadeAcc = 0; evading = false; markKnown(); if (a === 0) { shoutDone = false; evadeSaid = false; seenOnce = false; spawnT = Math.min(spawnT, 0.6); } }
}
/** Raise heat by an amount (fractions allowed). reason is shown by the HUD. */
export function addHeat(amount, reason = '') {
  if (!(amount > 0) || bust.active) { if (amount < 0) setHeat(G.heat + amount, reason); return; }
  setHeat(G.heat + amount, reason);
  // a fresh crime is a fresh sighting
  crimeT = G.time; lastSeenT = G.time; evadeAcc = 0; evading = false; markKnown(); siteRep = false;
}
/** Drop all heat (body shop, mission scripts). Units switch their sirens off and drive away. */
export function clearHeat() {
  const prev = G.heat; G.heat = 0; evading = false; evadeAcc = 0; bustT = 0; stake = null; kills = 0; siteRep = false; armedT = 0;
  if (prev > 0) G.emit('heat', { level: 0, prev: Math.floor(prev), reason: 'clear' });
  for (const u of units) if (u.mode === 'chase') toLeave(u);
}
/** Police for the minimap (pursuing units, roadblock cars, the helicopter; the calm patrol is not shown).
 * Shared objects {x, z, yaw, type: 'car'|'bike'|'heli'}. */
export function getUnits() {
  _unitsOut.length = 0; let k = 0;
  const put = (x, z, yaw, type) => {
    let o = _unitPool[k]; if (!o) o = _unitPool[k] = { x: 0, z: 0, yaw: 0, type: 'car' };
    o.x = x; o.z = z; o.yaw = yaw; o.type = type; _unitsOut.push(o); k++;
  };
  for (const u of units) if (u.mode === 'chase' && !u.v.removed) put(u.v.pos.x, u.v.pos.z, u.v.yaw, u.bike ? 'bike' : 'car');
  if (roadblock) for (const v of roadblock.cars) if (!v.removed) put(v.pos.x, v.pos.z, v.yaw, 'car');
  if (heli.state !== 'off') put(heli.x, heli.z, heli.yaw, 'heli');
  return _unitsOut;
}
/** True while heat ≥ 1 and nobody has seen the player for a while (heat is falling). */
export function isEvading() { return evading && G.heat >= 1; }
/** True while units wait outside the room he was seen walking into. */
export function isStakeout() { return !!stake && G.heat >= 1 && stakeT < STAKE_MAX; }
/** Minimap search circle while evading (or around the door during a stake-out): {x, z, r}, or null. Shared object. */
const _search = { x: 0, z: 0, r: 0 };
export function getSearchArea() {
  if (G.heat < 1 || bust.active) return null;
  if (stake && curRoom) { _search.x = lastKnown.x; _search.z = lastKnown.z; _search.r = evading ? 40 : 22; return _search; }
  if (!evading) return null;
  const age = Math.max(0, G.time - lastKnown.t);
  _search.x = lastKnown.x; _search.z = lastKnown.z; _search.r = Math.min(150, 45 + Math.floor(G.heat) * 10 + age * 2.5);
  return _search;
}
/** 0..1 — how close the player is to being arrested (for a HUD meter). */
export function getBustProgress() { return bust.active ? 1 : clamp(bustT / BUST_HOLD, 0, 1); }

function markKnown() { const p = G.player; if (!p) return; lastKnown.x = p.pos.x; lastKnown.z = p.pos.z; lastKnown.t = G.time; }

// ───────────────────────── crimes ─────────────────────────
const isCop = v => !!v && (v.type === 'police' || v.type === 'pbike');
function playerVehicle() { return G.player ? G.player.inVehicle : null; }
function busy() { const p = G.player; return !p || bust.active || p.dead || p.state === 'busted' || G.mode !== 'play'; }

function onCarjack(d) {
  if (!d || !d.vehicle) return;
  const v = d.vehicle;
  forgetVehicle(v);
  if (isCop(v)) v.siren = false;
  if (busy()) return;
  if (isCop(v) || d.wasDriver === 'police') { setHeat(Math.max(G.heat + 1, 3), 'stole a police vehicle'); crimeT = lastSeenT = G.time; markKnown(); }
  else addHeat(1, 'carjacking');
}
function onPedHit(d) {
  if (!d || busy()) return;
  const p = G.player, ped = d.ped;
  if (ped) { if (G.time - (ped._polT || -9) < 1.5) return; }
  if (d.by === 'vehicle') {
    if (!d.vehicle || p.inVehicle !== d.vehicle) return;
    if (Math.abs(d.vehicle.speed || 0) < 2.5) return; // a pedestrian walking into a parked car is nobody's crime
    if (ped) ped._polT = G.time;
    addHeat(1.2, 'hit a pedestrian');
  } else if (d.by === 'punch') {
    if (p.inVehicle) return;
    if (typeof peds.damagePed === 'function') return; // round 3: peds.js reports fights as 'crime' (witness-gated)
    if (ped) ped._polT = G.time;
    addHeat(0.5, 'assault');
  }
}
function onCrash(d) {
  if (!d || busy()) return;
  const pv = playerVehicle(); if (!pv) return;
  let other = null;
  if (d.vehicle === pv) other = d.other; else if (d.other === pv) other = d.vehicle; else return;
  if (!other || other.removed) return;
  // only count it when the player drove into them (cops nudging him are not his crime)
  const dx = other.pos.x - pv.pos.x, dz = other.pos.z - pv.pos.z, dl = Math.hypot(dx, dz) || 1;
  const mine = (pv.vel.x * dx + pv.vel.z * dz) / dl, theirs = -(other.vel.x * dx + other.vel.z * dz) / dl;
  if (isCop(other)) {
    if (G.time - (other._polT || -9) < 3) return;
    if (mine < 4 || mine < theirs || theirs > 4) return; // nudges while boxed in, or a cop driving at him: nobody's crime
    other._polT = G.time;
    // mid-chase, shoving the cars that are on him is expected: it adds a little, not a whole star each time
    addHeat(G.heat >= 2 ? 0.4 : 1.5, 'rammed the police');
  } else if ((d.impulse || 0) > 6 && Math.abs(pv.speed || 0) > 3) {
    if (G.time - (other._polT || -9) < 2) return;
    if (mine < 2 || mine < theirs * 0.8) return;
    other._polT = G.time;
    addHeat(0.3, 'reckless driving');
  }
}

// ───────────────────────── round 3: crimes ('crime' from peds.js, 'hit' from combat.js) ─────────────────────────
/** Does any police unit (moving or roadblock) have a clear view of (x, z)? */
function unitSees(x, z, r = SIGHT) {
  for (const u of units) {
    const v = u.v; if (v.removed || v.dead) continue;
    const dx = v.pos.x - x, dz = v.pos.z - z; if (dx * dx + dz * dz > r * r) continue;
    if (segmentHit(v.pos.x, v.pos.z, x, z, 2) > 0.98) return true;
  }
  if (roadblock) for (const v of roadblock.cars) {
    if (v.removed || v.dead) continue;
    const dx = v.pos.x - x, dz = v.pos.z - z; if (dx * dx + dz * dz > r * r) continue;
    if (segmentHit(v.pos.x, v.pos.z, x, z, 2) > 0.98) return true;
  }
  return false;
}
const sameRoom = (a, room) => !!room && !!a && (a === room || a === room.id);
/** A crime somebody saw: raise heat, tell dispatch where. copSaw → they have him; else units go to the spot first. */
function reportCrime(amt, reason, x, z, copSaw, cap = 5, floor = 0) {
  let h = G.heat + amt;
  if (h > cap) h = Math.max(G.heat, cap);
  if (h < floor) h = floor;
  setHeat(h, reason);
  crimeT = G.time; lastSeenT = G.time; evadeAcc = 0; evading = false;
  crimeSeenT = G.time; crimeX = x; crimeZ = z;
  if (copSaw) { copSeenT = G.time; siteRep = false; markKnown(); }
  else if (!(G.time - copSeenT < 3)) {
    // nobody in uniform saw it: the call names the place, not where he went
    siteRep = true; lastKnown.x = x; lastKnown.z = z; lastKnown.t = G.time;
    revealT = Math.max(revealT, 10);
    for (const u of units) if (u.mode === 'chase') { u.roam = false; u.ne = null; }
  } else markKnown();
}
function onCrime(d) {
  if (!d || busy()) return;
  if (d.by === 'other') return; // not his doing
  // car contacts are counted by onPedHit (legacy 'pedHit'); a fatal one is a kill on top
  if ((d.weapon === 'car' || d.weapon === 'vehicle' || d.by === 'vehicle') && d.kind !== 'kill') return;
  const p = G.player, x = Number.isFinite(d.x) ? d.x : p.pos.x, z = Number.isFinite(d.z) ? d.z : p.pos.z;
  const inRoom = d.room != null && d.room !== false;
  const copSaw = !inRoom && unitSees(x, z);
  if (!((d.seen | 0) > 0) && !copSaw) return; // unseen crimes add nothing
  const k = d.kind;
  if (k === 'assault') {
    if (d.weapon && d.weapon !== 'fists') reportCrime(1, 'assault with a weapon', x, z, copSaw);
    else reportCrime(0.5, 'assault', x, z, copSaw, 2); // fists alone never take it above 2
  } else if (k === 'weapon') reportCrime(1, 'assault with a weapon', x, z, copSaw);
  else if (k === 'kill') {
    kills++;
    // a fatal car hit already gave the legacy 1.2 in onPedHit (same frame): top it up to the +2 of a kill, not 3.2
    const car = (d.weapon === 'car' || d.weapon === 'vehicle' || d.by === 'vehicle') && d.ped && d.ped._polT === G.time;
    reportCrime(car ? 0.8 : 2, 'killed someone', x, z, copSaw, 5, kills >= 2 ? 3 : 0);
  }
  else if (k === 'body') reportCrime(0.5, 'a body was found', x, z, copSaw);
  else return;
  // a fight inside the shop he is standing in: they know which door to watch
  if (inRoom && curRoom && sameRoom(d.room, curRoom) && G.heat >= 1) startStake(curRoom);
}
function onHit(d) {
  if (!d || busy()) return;
  let cop = d.target === 'police';
  if (!cop && d.target === 'vehicle' && Number.isFinite(d.x)) {
    const v = d.vehicle || vehicleNear(d.x, d.z, 3.2);
    cop = isCop(v) && v.driver !== 'player';
  }
  // an empty police car (abandoned / wrecked) has nobody in it to mind
  if (cop && d.vehicle && d.vehicle.driver !== 'police' && !unitSees(d.x, d.z, 30)) cop = false;
  if (!cop || G.time - polHitT < 3) return;
  polHitT = G.time;
  reportCrime(2, 'attacked the police', d.x ?? G.player.pos.x, d.z ?? G.player.pos.z, true);
}
function startStake(room) {
  stake = room; stakeT = 0;
  const d = room.door;
  lastKnown.x = d ? d.x + (d.nx || 0) * 2 : room.cx; lastKnown.z = d ? d.z + (d.nz || 0) * 2 : room.cz; lastKnown.t = G.time;
  siteRep = false;
  if (!stakeSaid) { stakeSaid = true; G.toast('見られた · Seen going in', 'They are waiting outside the door', 2800); }
}
function resetRound3() { copSeenT = -999; siteRep = false; kills = 0; polHitT = -999; armedT = 0; crimeSeenT = -999; }

// ───────────────────────── graph helpers ─────────────────────────
const _first = new Array(NODES.length), _seen = new Uint8Array(NODES.length), _queue = new Int16Array(NODES.length);
/** First edge of a shortest (hop) path from node `from` to node `goal`, not going back to node `avoid` first. */
function firstStep(from, goal, avoid) {
  if (from.id === goal.id) return null;
  _seen.fill(0); let h = 0, t = 0; _seen[from.id] = 1;
  for (const e of from.out) {
    if (e.to === avoid && from.out.length > 1) continue;
    if (!_seen[e.to]) { _seen[e.to] = 1; _first[e.to] = e; _queue[t++] = e.to; }
  }
  while (h < t) {
    const n = _queue[h++];
    if (n === goal.id) return _first[n];
    for (const e of NODES[n].out) if (!_seen[e.to]) { _seen[e.to] = 1; _first[e.to] = _first[n]; _queue[t++] = e.to; }
  }
  return avoid >= 0 ? firstStep(from, goal, -1) : from.out[0];
}
function edgeS(e, x, z) { return (x - e.ax) * e.dx + (z - e.az) * e.dz; }
function edgeLat(e, x, z) { return (x - e.ax) * e.lx + (z - e.az) * e.lz; }
const laneFor = (u, e) => (e.lanes === 2 ? (u.mode === 'chase' ? 0 : 1) : 0);
/** Lane target; bikes ride on the line between the two lanes (filtering), cars on their lane centre. */
function laneTarget(u, e, s, out) {
  if (u.bike && u.mode === 'chase' && e.lanes === 2) {
    lanePoint(e, 0, s, out); lanePoint(e, 1, s, _B);
    out.x = (out.x + _B.x) * 0.5; out.z = (out.z + _B.z) * 0.5; return out;
  }
  return lanePoint(e, laneFor(u, e), s, out);
}

// ───────────────────────── his likely road ahead ─────────────────────────
/** The junctions straight ahead of the player (most likely path at speed) with distances, for cut-offs. */
function predictPath() {
  _predN = 0; _predSp = 0;
  const p = G.player, pv = p.inVehicle; if (!pv) return;
  const sp = Math.hypot(p.vel.x, p.vel.z); _predSp = sp; if (sp < 8) return;
  const r = nearestEdge(p.pos.x, p.pos.z, pv.yaw); if (!r || r.dist > 8) return;
  let e = r.edge; if (Math.cos(angleDiff(pv.yaw, e.yaw)) < 0.6) return;
  for (let k = 0; k < 7; k++) {
    const n = NODES[e.to];
    _pred[_predN] = n; _predD[_predN] = Math.abs(n.x - p.pos.x) + Math.abs(n.z - p.pos.z); _predN++;
    let ne = null; for (const o of n.out) if (Math.abs(angleDiff(o.yaw, e.yaw)) < 0.1) ne = o;
    if (!ne) break; e = ne;
  }
}
/** Pick the first junction on his road this unit can reach clearly before him. */
function computeCut(u) {
  u.cut = null;
  if (_predN === 0 || u.bike) return;
  const vu = vmaxOf(u.v) * cfgFor(Math.floor(G.heat)).vf * 0.72, ux = u.v.pos.x, uz = u.v.pos.z;
  for (let k = 0; k < _predN; k++) {
    const n = _pred[k], dp = _predD[k];
    if (dp < 40) continue;
    let taken = false; for (const o of units) if (o !== u && o.cut === n) taken = true;
    if (taken) continue;
    const du = Math.abs(n.x - ux) + Math.abs(n.z - uz);
    if (du / vu < dp / _predSp - 0.8) { u.cut = n; u.cutYaw = Math.atan2(G.player.vel.x, G.player.vel.z); return; }
  }
}
/** Is node n still ahead of him on his predicted road? */
function cutStillAhead(n) { for (let k = 0; k < _predN; k++) if (_pred[k] === n) return _predD[k]; return -1; }

// ───────────────────────── visibility ─────────────────────────
/** Could the camera see a car at (x,z)? (view cone + building occlusion) */
function inView(x, z) {
  const cam = G.camera; if (!cam) return false;
  cam.getWorldDirection(_dir);
  const dx = x - cam.position.x, dy = 1 - cam.position.y, dz = z - cam.position.z, len = Math.hypot(dx, dy, dz) || 1;
  if (len < 12) return true;
  if ((dx * _dir.x + dy * _dir.y + dz * _dir.z) / len < 0.5) return false;
  if (len > 420) return false;
  return segmentHit(cam.position.x, cam.position.z, x, z, 3) > 0.97;
}
function vehicleNear(x, z, r, except = null) {
  for (const v of G.vehicles) {
    if (v === except || v.removed) continue;
    const dx = v.pos.x - x, dz = v.pos.z - z;
    if (dx * dx + dz * dz < r * r) return v;
  }
  return null;
}
function playerNear(x, z, r) { const p = G.player; return (p.pos.x - x) ** 2 + (p.pos.z - z) ** 2 < r * r; }
/** The room the player stands in (player.js sets G.player.room in v2; otherwise look it up). */
function playerRoom() {
  const p = G.player; if (!p || p.inVehicle) return null;
  if (p.room !== undefined) return p.room || null;
  return ROOMS.length ? roomAt(p.pos.x, p.pos.z, p.pos.y != null ? p.pos.y : CURB) : null;
}

// ───────────────────────── units: spawn / remove ─────────────────────────
function findSpawn(minD, maxD) {
  const p = G.player, px = p.pos.x, pz = p.pos.z;
  for (let pass = 0; pass < 2; pass++) {
    for (let tries = 0; tries < 30; tries++) {
      const e = EDGES[(Math.random() * EDGES.length) | 0];
      if (e.len < 24) continue;
      const s = 9 + Math.random() * (e.len - 18);
      lanePoint(e, 0, s, _P);
      const dx = px - _P.x, dz = pz - _P.z, d = Math.hypot(dx, dz);
      if (d < minD || d > maxD) continue;
      const toward = (dx * e.dx + dz * e.dz) / d;
      if (toward < (pass === 0 ? 0.25 : -0.3)) continue;
      if (inView(_P.x, _P.z)) continue;
      if (vehicleNear(_P.x, _P.z, 9)) continue;
      if (isBlocked(_P.x, _P.z, 2.4, 0.3)) continue;
      return { e, s, x: _P.x, z: _P.z };
    }
  }
  return null;
}
/** Incoming edges per node (built once). */
const IN = NODES.map(() => []);
for (const e of EDGES) IN[e.to].push(e);
/** Dispatch from ahead: a spot on a cross street leading into a junction on his road, a few seconds in front of him. */
function findSpawnAhead() {
  if (_predN === 0 || _predSp < 12) return null;
  const p = G.player, hx = p.vel.x / (_predSp || 1), hz = p.vel.z / (_predSp || 1);
  const k0 = (Math.random() * 2) | 0;
  for (let kk = 0; kk < _predN; kk++) {
    const k = (kk + k0) % _predN, n = _pred[k], dp = _predD[k];
    if (dp < Math.max(110, _predSp * 3) || dp > 340) continue;
    const ins = IN[n.id];
    for (let t = 0; t < ins.length; t++) {
      const e = ins[(t + k0) % ins.length];
      if (Math.abs(e.dx * hx + e.dz * hz) > 0.4 || e.len < 30) continue; // cross streets only, not his own road
      const s = Math.max(6, e.len - 22 - Math.random() * 25);
      lanePoint(e, 0, s, _P);
      if (inView(_P.x, _P.z) || vehicleNear(_P.x, _P.z, 9) || isBlocked(_P.x, _P.z, 2.4, 0.3)) continue;
      return { e, s, x: _P.x, z: _P.z };
    }
  }
  return null;
}
function spawnUnit(mode, type = 'police', ahead = false) {
  // on foot he can't outrun a car: start the first units close so the arrest comes in seconds, not half a minute
  const pv = G.player && G.player.inVehicle, foot = mode === 'chase' && G.player && (!pv || Math.abs(pv.speed) < 3);
  let sp = foot ? findSpawn(SPAWN_FOOT_MIN, SPAWN_FOOT_MAX) : ahead ? findSpawnAhead() : null;
  if (!sp) sp = findSpawn(SPAWN_MIN, mode === 'patrol' ? SPAWN_MAX + 40 : SPAWN_MAX);
  if (!sp) return null;
  let v = null;
  try { v = createVehicle(type, sp.x, sp.z, sp.e.yaw, { driver: 'police' }); } catch (err) { v = null; }
  if (!v && type !== 'police') v = createVehicle('police', sp.x, sp.z, sp.e.yaw, { driver: 'police' });
  if (!v) return null;
  const u = makeUnit(v, mode, sp.e, sp.s);
  // initial speed so a new unit doesn't crawl off the line (a fast chase: start near cruise)
  const sp0 = mode === 'chase' ? Math.min(25, 9 + Math.hypot(G.player.vel.x, G.player.vel.z) * 0.4) : 5;
  v.vel.set(Math.sin(v.yaw) * sp0, 0, Math.cos(v.yaw) * sp0);
  return u;
}
function makeUnit(v, mode, e, s) {
  v.lightsOn = true; v.siren = mode === 'chase';
  const u = {
    v, mode, e, ne: null, s, slot: nextSlot++ % 6, bike: !!(v.spec && v.spec.bike), role: 'tail', cut: null, cutYaw: 0, cutT: 0,
    stuckT: 0, revT: 0, revSteer: 0, stuckN: 0, hornT: 0, blockT: 0, passT: 0,
    dist: 999, los: false, clear: false, roam: false, leaveNode: null, born: G.time, checkT: Math.random(),
  };
  v.ai = u;
  units.push(u);
  chooseNext(u);
  return u;
}
/** Chase over: the roadblock crew get back in and drive off (so they never plug a road at heat 0). */
function disbandRoadblock() {
  if (!roadblock) return;
  const p = G.player;
  for (const v of roadblock.cars) {
    if (v.removed || p.inVehicle === v) continue;
    if (v.dead || units.length >= maxMoving() + 3) { if (!inView(v.pos.x, v.pos.z)) killCar(v); else wrecks.push({ v, t: G.time }); if (!v.dead) releaseCar(v); continue; }
    v.driver = 'police'; v.controls.handbrake = false;
    const r = nearestEdge(v.pos.x, v.pos.z, v.yaw) || nearestEdge(v.pos.x, v.pos.z);
    if (!r) { killCar(v); continue; }
    toLeave(makeUnit(v, 'patrol', r.edge, r.s));
  }
  roadblock.cars.length = 0; roadblock.disbanded = G.time;
}
function releaseCar(v) {
  if (!v || v.removed) return;
  v.siren = false;
  if (v.driver === 'police') v.driver = null;
  if (v.ai && v.ai.v === v) v.ai = null;
  const c = v.controls; if (c) { c.throttle = 0; c.steer = 0; c.horn = false; c.handbrake = true; }
}
function killCar(v) {
  if (!v || v.removed) return;
  const p = G.player; if (p && p.inVehicle === v) { releaseCar(v); return; } // never pull a car from under the player
  v.siren = false; v.ai = null;
  removeVehicle(v);
}
function removeUnitAt(i, keepCar = false) {
  const u = units[i]; units.splice(i, 1);
  if (keepCar) releaseCar(u.v); else killCar(u.v);
}
/** The player took this car (or someone else removed it): stop treating it as ours. */
function forgetVehicle(v) {
  for (let i = units.length - 1; i >= 0; i--) if (units[i].v === v) { units.splice(i, 1); if (v.ai) v.ai = null; }
  for (let i = wrecks.length - 1; i >= 0; i--) if (wrecks[i].v === v) wrecks.splice(i, 1);
  if (roadblock) { const k = roadblock.cars.indexOf(v); if (k >= 0) roadblock.cars.splice(k, 1); }
}
function toLeave(u) {
  u.mode = 'leave'; u.v.siren = false; u.roam = false; u.cut = null;
  const p = G.player; let best = NODES[0], bd = -1;
  for (const n of NODES) {
    const d = Math.hypot(n.x - p.pos.x, n.z - p.pos.z) + Math.random() * 60 - Math.hypot(n.x - u.v.pos.x, n.z - u.v.pos.z) * 0.6;
    if (d > bd) { bd = d; best = n; }
  }
  u.leaveNode = best; u.ne = null; chooseNext(u);
}
function removeAll() {
  for (let i = units.length - 1; i >= 0; i--) removeUnitAt(i);
  for (const w of wrecks) killCar(w.v);
  wrecks.length = 0;
  clearRoadblock();
  heliOff();
  stake = null;
}

// ───────────────────────── units: routing ─────────────────────────
function reacquire(u) {
  const v = u.v, r = nearestEdge(v.pos.x, v.pos.z, v.yaw);
  if (r && r.dist < 7) { u.e = r.edge; }
  else {
    const n = nearestNode(v.pos.x, v.pos.z); let best = n.out[0], bd = 9;
    for (const e of n.out) { const d = Math.abs(angleDiff(v.yaw, e.yaw)); if (d < bd) { bd = d; best = e; } }
    u.e = best;
  }
  u.ne = null; chooseNext(u);
}
function goalPoint(u, out) {
  const p = G.player;
  if (u.mode === 'leave' && !u.leaveNode) u.leaveNode = nearestNode(u.v.pos.x, u.v.pos.z);
  if (u.mode === 'leave') { out.x = u.leaveNode.x; out.z = u.leaveNode.z; return; }
  if (u.role === 'cut' && u.cut) { out.x = u.cut.x; out.z = u.cut.z; return; }
  // a witness report (siteRep): head for the reported spot until a unit actually sees him
  if (!curRoom && (siteRep ? G.time - copSeenT < 3 : (G.time - lastSeenT < 3 || G.time - lastKnown.t < 0.5))) { out.x = p.pos.x; out.z = p.pos.z; return; }
  out.x = lastKnown.x; out.z = lastKnown.z;
}
function chooseNext(u) {
  const e = u.e, n = NODES[e.to];
  if (u.mode === 'patrol' || (u.mode === 'chase' && u.roam)) {
    const opts = nextEdges(e);
    // prefer going straight a bit, never U-turn unless forced
    let pick = opts[(Math.random() * opts.length) | 0];
    if (Math.random() < 0.35) for (const o of opts) if (Math.abs(angleDiff(o.yaw, e.yaw)) < 0.1) pick = o;
    u.ne = pick; return;
  }
  goalPoint(u, _A);
  const goal = u.mode === 'leave' ? u.leaveNode : (u.role === 'cut' && u.cut) ? u.cut : nearestNode(_A.x, _A.z);
  let ne = firstStep(n, goal, e.from);
  if (!ne) { // we are arriving at the goal node: take the arm that points at the target
    let bd = -9; const opts = nextEdges(e);
    for (const o of opts) {
      const dx = _A.x - n.x, dz = _A.z - n.z, dl = Math.hypot(dx, dz) || 1;
      const d = (o.dx * dx + o.dz * dz) / dl; if (d > bd) { bd = d; ne = o; }
    }
  }
  u.ne = ne;
}

// ───────────────────────── units: driving ─────────────────────────
/** Road point beside a spot on the pavement, near the kerb on its side; units spread along the kerb by slot. */
function footAim(u, px, pz, out, spread = 6.5) {
  const r = nearestEdge(px, pz); if (!r) return false;
  const e = r.edge, hw = e.road.hw;
  const lat = clamp(edgeLat(e, px, pz), -(hw - 1.3), hw - 1.3);
  const s = clamp(edgeS(e, px, pz) + ((u.slot % 3) - 1) * spread, 2, e.len - 2);
  out.x = e.ax + e.dx * s + e.lx * lat; out.z = e.az + e.dz * s + e.lz * lat;
  return Math.hypot(out.x - px, out.z - pz) < 9 + spread;
}
const _ctl = { thr: 0, steer: 0, hb: false };
function pursuitSteer(v, ax, az) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  const dx = ax - v.pos.x, dz = az - v.pos.z;
  const fwd = dx * s + dz * c, right = -dx * c + dz * s;
  const alpha = Math.atan2(right, fwd), Ld = Math.max(3, Math.hypot(dx, dz));
  const wb = v.spec.wb || 2.7, maxA = v.spec.steer || 0.58;
  _ctl.steer = clamp(Math.atan(2 * wb * Math.sin(alpha) / Ld) / maxA * 1.15, -1, 1);
  return alpha;
}
function speedToThrottle(v, target) {
  const diff = target - v.speed;
  if (diff > 0) return clamp(diff * 0.35 + 0.18, 0, 1);
  if (diff > -0.8) return target < 0.3 && Math.abs(v.speed) < 0.6 ? 0 : 0.05;
  return clamp(diff * 0.3, -1, -0.15);
}

function driveUnit(u, dt) {
  const v = u.v, c = v.controls, p = G.player, pv = p.inVehicle;
  const lvl = Math.floor(G.heat), cfg = cfgFor(lvl);
  const vmax = vmaxOf(v), cruise = vmax * cfg.vf, brakeA = Math.min(9.5, (v.spec.brake || 9) * 0.8);
  const px = p.pos.x, pz = p.pos.z;
  const dxp = px - v.pos.x, dzp = pz - v.pos.z, dist = Math.hypot(dxp, dzp);
  let target = 0, hb = false, alpha = 0;

  // hold still while an arrest is in progress
  if (bust.active || u.mode === 'hold') {
    _ctl.steer = 0; const thr = speedToThrottle(v, 0);
    c.throttle = thr; c.steer = 0; c.handbrake = Math.abs(v.speed) < 1.5; c.horn = false;
    return;
  }

  // keep the route edge in sync with where the car really is
  let e = u.e;
  let s = edgeS(e, v.pos.x, v.pos.z), lat = edgeLat(e, v.pos.x, v.pos.z);
  if (u.ne && s > e.len - 1.5) {
    const ne = u.ne, s2 = edgeS(ne, v.pos.x, v.pos.z), lat2 = edgeLat(ne, v.pos.x, v.pos.z);
    if (s2 > -1.5 && Math.abs(lat2) < ne.road.hw + 4) { u.e = e = ne; u.ne = null; chooseNext(u); s = s2; lat = lat2; }
  }
  if (s > e.len + 32 || s < -22 || Math.abs(lat) > e.road.hw + 9) { reacquire(u); e = u.e; s = edgeS(e, v.pos.x, v.pos.z); }
  if (!u.ne) chooseNext(u);
  u.s = s;

  const chase = u.mode === 'chase';
  const psp = Math.hypot(p.vel.x, p.vel.z);
  const staked = chase && stake && curRoom && stakeT < STAKE_MAX;
  const direct = chase && !curRoom && dist < DIRECT && u.los && (u.clear || dist < 18) && (G.time - lastSeenT < 1.5);
  let waitAt = false;

  if (staked && Math.hypot(lastKnown.x - v.pos.x, lastKnown.z - v.pos.z) < 55 && footAim(u, lastKnown.x, lastKnown.z, _A, 8)) {
    // ── stake-out: pull in at the kerb outside the door and wait ──
    const dA = Math.hypot(_A.x - v.pos.x, _A.z - v.pos.z);
    alpha = pursuitSteer(v, _A.x, _A.z);
    target = dA < 2.5 ? 0 : clamp((dA - 1.5) * 0.9, 0, 12);
    waitAt = true;
  } else if (direct) {
    // ── close pursuit (he is in sight and near) ──
    const pvx = p.vel.x, pvz = p.vel.z;
    const lead = clamp(dist / Math.max(8, Math.abs(v.speed) + 2), 0, 1.3) * (0.55 + 0.45 * cfg.aggr);
    let ax = px + pvx * lead, az = pz + pvz * lead;
    const pyaw = pv ? pv.yaw : p.yaw, fs = Math.sin(pyaw), fc = Math.cos(pyaw);
    const lx = Math.cos(pyaw), lz = -Math.sin(pyaw);
    const side = ((v.pos.x - px) * lx + (v.pos.z - pz) * lz) >= 0 ? 1 : -1;
    const along = (v.pos.x - px) * fs + (v.pos.z - pz) * fc; // + = the unit is ahead of him
    const slotOff = (u.slot % 2 ? -1 : 1) * (0.4 + 0.6 * (u.slot >> 1));
    if (pv && psp > FAST) {
      // shadow at speed: hold a gap behind him, a little off his line; never touch at this speed
      const back = 9 + (u.slot % 3) * 4 + psp * 0.12;
      const off = (u.bike ? 0.6 : 1.3) * (u.slot % 2 ? -1 : 1);
      ax = px - fs * back + pvx * 0.4 + lx * off; az = pz - fc * back + pvz * 0.4 + lz * off;
      target = psp + clamp((-along - back) * 0.45, -12, 9);
      if (along > -back * 0.5) target = Math.min(target, psp - 3); // too close or alongside: drop back
    } else if (pv && psp > 3 && cfg.ram && psp > 12) {
      // PIT nudge at mid speed: aim for his rear quarter, close slowly
      const hl = pv.halfL || 2.2, hw = pv.halfW || 0.85;
      ax += -fs * hl * 0.75 + lx * (side * hw * 0.9 + slotOff * 0.3);
      az += -fc * hl * 0.75 + lz * (side * hw * 0.9 + slotOff * 0.3);
      target = Math.min(cruise * 1.05, psp + (dist > 16 ? 10 : 1.5 + 2 * cfg.aggr));
    } else if (pv && psp > 1.5 && cfg.box && psp <= 12) {
      // box him in when he slows: one in front, one at his side, one behind
      const role = u.slot % 3;
      if (role === 0) { ax = px + fs * 7 + pvx * 0.5; az = pz + fc * 7 + pvz * 0.5; }
      else if (role === 1) { ax = px + lx * side * 3.0 + pvx * 0.3; az = pz + lz * side * 3.0 + pvz * 0.3; }
      else { ax = px - fs * 6.5 + pvx * 0.3; az = pz - fc * 6.5 + pvz * 0.3; }
      const dA = Math.hypot(ax - v.pos.x, az - v.pos.z);
      target = clamp(psp + (dA - 2) * 0.8, 0, psp + 9);
      if (role === 0 && along < 2) ax += lx * side * 2.6, az += lz * side * 2.6; // pass him on the outside, not through him
    } else if (pv && psp > 3) {
      // tail him at a few car lengths, staying a little off his line
      const back = 7 + (u.slot % 3) * 2.5 + psp * 0.25;
      ax = px - fs * back + pvx * lead * 0.5 + lx * side * 1.2;
      az = pz - fc * back + pvz * lead * 0.5 + lz * side * 1.2;
      target = psp + clamp((dist - back) * 0.6, -6, 9);
    } else if (!pv && footAim(u, px, pz, _A)) {
      // on foot: pull in to the kerb beside him (a point on the road, not the pavement) and stop there
      ax = _A.x; az = _A.z;
      const dA = Math.hypot(ax - v.pos.x, az - v.pos.z);
      target = clamp((dA - 0.8) * 1.0, 0, 12);
      if (dA < 10) target = Math.min(target, 1.2 + dA * 0.45);
      if (crowdN >= 4) { target = Math.min(target, 2.5); if (dA < 7) target = 0; } // a crowd: no barging through people
    } else {
      // he is (nearly) stopped or on foot: pull up next to him and stop
      ax = px + lx * side * (pv ? 3.2 : 2.6) + slotOff * fs; az = pz + lz * side * (pv ? 3.2 : 2.6) + slotOff * fc;
      const stopAt = pv ? (cfg.ram ? 2.2 : 3.4) : 4.2;
      target = clamp((dist - stopAt) * 1.1, 0, pv ? 14 : 10);
      if (!pv && dist < 9) target = Math.min(target, crowdN >= 4 ? 0.8 : 3);
    }
    target = Math.min(target, vmax * 0.98);
    alpha = pursuitSteer(v, ax, az);
    // curvature speed limit
    const Ld = Math.max(3, Math.hypot(ax - v.pos.x, az - v.pos.z));
    target = Math.min(target, Math.sqrt(9.5 * Ld / (2 * Math.abs(Math.sin(alpha)) + 1e-3)));
    if (Math.abs(alpha) > 1.3 && Math.abs(v.speed) > 7) hb = true;
    // target behind and close: back up and swing round
    if (Math.abs(alpha) > 2.1 && dist < 14 && Math.abs(v.speed) < 5 && u.revT <= 0) {
      u.revT = 1.0; u.revSteer = alpha > 0 ? -1 : 1;
    }
  } else {
    // ── route following: pure pursuit along lane centre lines ──
    const L = 7 + Math.abs(v.speed) * 0.55;
    const ne = u.ne;
    if (s + L <= e.len || !ne) laneTarget(u, e, Math.min(s + L, e.len + 6), _A);
    else laneTarget(u, ne, Math.min(ne.len, (s + L - e.len) * 0.7), _A);
    alpha = pursuitSteer(v, _A.x, _A.z);

    if (chase) {
      // far behind (or racing to a cut-off) at heat ≥ 2: flat out, within the unit's own top speed
      target = lvl >= 2 && (dist > 70 || u.role === 'cut') ? vmax * 0.97 : cruise;
      if (u.roam) target = cruise * 0.6;
      else if (dist < 30 && u.role !== 'cut' && !curRoom) target = Math.min(target, psp + (cfg.ram ? 4 : 1.5) + 4 * (dist > 12 ? 1 : 0));
      // cut-off: get to the junction ahead of him and wait at its mouth, angled across his road
      if (u.role === 'cut' && u.cut) {
        const dc = Math.hypot(u.cut.x - v.pos.x, u.cut.z - v.pos.z), ahead = cutStillAhead(u.cut);
        const etaP = ahead > 0 && _predSp > 1 ? ahead / _predSp : 0;
        if (dc < 26 && etaP > 1.4) {
          const fs = Math.sin(u.cutYaw), fc = Math.cos(u.cutYaw);
          // his lane is on the left of his travel direction: block it, leave the other half of the road
          const bx = u.cut.x + Math.cos(u.cutYaw) * 2.2 - fs * 4, bz = u.cut.z - Math.sin(u.cutYaw) * 2.2 - fc * 4;
          alpha = pursuitSteer(v, bx, bz);
          const dB = Math.hypot(bx - v.pos.x, bz - v.pos.z);
          target = dB < 2.5 ? 0 : clamp(dB * 0.8, 0, 16);
          waitAt = true;
        }
      }
    } else target = e.speed * (u.mode === 'patrol' ? 0.9 : 1.05);
    // brake for the corner ahead
    if (ne && !waitAt) {
      const turn = Math.abs(angleDiff(e.yaw, ne.yaw));
      const cornerV = turn < 0.3 ? 99 : turn > 2.5 ? 5 : (chase ? (u.bike ? 13.5 : 12.5) : 7.5);
      const dEnd = Math.max(0, e.len - s);
      target = Math.min(target, Math.sqrt(cornerV * cornerV + 2 * brakeA * dEnd));
    }
    if (!waitAt) {
      const Ld = Math.max(3, Math.hypot(_A.x - v.pos.x, _A.z - v.pos.z));
      target = Math.min(target, Math.sqrt(9 * Ld / (2 * Math.abs(Math.sin(alpha)) + 1e-3)));
    }
    // calm cars stop at red lights
    if (!chase) {
      const sig = signalState(NODES[e.to], G.time)[e.axis];
      if (sig !== 'G') {
        const d = e.stopS - s - 2.5;
        if (d > -1 && d < 32 && !(sig === 'Y' && d < 5)) target = Math.min(target, Math.sqrt(Math.max(0, 2 * 4.5 * d)));
      }
    }
    if (u.roam && chase && Math.hypot(lastKnown.x - v.pos.x, lastKnown.z - v.pos.z) > 60 && G.time - lastKnown.t < 2) u.roam = false;
    if (chase && !u.roam && G.time - lastSeenT > 3 && Math.hypot(lastKnown.x - v.pos.x, lastKnown.z - v.pos.z) < 28) { u.roam = true; u.ne = null; chooseNext(u); }
  }

  // ── keep clear of other cars (other units: always; traffic: brake or swerve; bikes filter) ──
  let bias = 0, blocked = false;
  if (u.passT > 0) u.passT -= dt;
  const passing = u.passT > 0;
  const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw), spd = Math.abs(v.speed);
  const scan = Math.min(75, 16 + spd * 0.9), box = scan + 3;
  for (const o of G.vehicles) {
    if (o === v || o.removed) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
    if (dx > box || dx < -box || dz > box || dz < -box) continue;
    const fwd = dx * sn + dz * cs, rgt = -dx * cs + dz * sn;
    if (fwd < 0 || fwd > scan) continue;
    const isPlayer = o === pv;
    if (isPlayer && chase) continue;
    const half = (u.bike ? 0.45 : 1.0) + (o.halfW || 0.85);
    if (Math.abs(rgt) > half + (u.bike ? 0.25 : 0.6)) continue;
    const oSp = o.vel.x * sn + o.vel.z * cs;
    const cop = o.driver === 'police' || isCop(o);
    const gap = (cop ? 7 : 5.5) + Math.max(0, spd - oSp) * 0.35;
    const lim = Math.max(0, oSp + (fwd - gap) * (chase && !cop ? 1.4 : 0.8));
    // a chasing bike slips past slow traffic unless it is dead ahead and close
    const bikeSlip = u.bike && chase && !cop && (Math.abs(rgt) > 0.6 || fwd > 9);
    if (!bikeSlip && (!chase || cop || fwd < 7 + spd * 0.25 || o.parked || Math.abs(oSp) < 2)) {
      if ((chase || passing) && !cop) target = Math.min(target, Math.max(lim, u.bike ? 6 : 4));
      else target = Math.min(target, lim);
      if (fwd < 9 && lim < 2) blocked = true;
    }
    if (chase || passing) bias += (rgt >= 0 ? -1 : 1) * (1 - fwd / scan) * (cop ? 0.45 : u.bike ? 0.85 : 0.6);
  }
  // people in the road ahead: always brake (a chase is no excuse)
  if (spd > 0.5 || target > 0.5) {
    const reach = 6 + spd * 0.7, wHalf = (v.halfW || 0.9) + 0.7;
    for (let i = 0, n = G.peds.length; i < n; i++) {
      const q = G.peds[i]; if (!q || q.state === 'down') continue;
      const dx = q.x - v.pos.x, dz = q.z - v.pos.z;
      if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
      const fwd = dx * sn + dz * cs; if (fwd < 0.5 || fwd > reach) continue;
      const rgt = -dx * cs + dz * sn; if (Math.abs(rgt) > wHalf) continue;
      target = Math.min(target, Math.max(0, (fwd - 3.5) * 1.1));
    }
  }
  _ctl.steer = clamp(_ctl.steer + bias, -1, 1);

  // ── throttle, un-stick ──
  let thr = speedToThrottle(v, target);
  if (u.revT > 0) {
    u.revT -= dt;
    thr = -0.85; _ctl.steer = u.revSteer; hb = false;
    if (u.revT <= 0) u.stuckT = 0;
  } else {
    if (thr > 0.3 && Math.abs(v.speed) < 1.1) u.stuckT += dt; else u.stuckT = Math.max(0, u.stuckT - dt * 2);
    if (u.stuckT > 1.5) {
      u.revT = 1.3; u.revSteer = alpha > 0 ? -1 : 1; if (Math.abs(alpha) < 0.15) u.revSteer = Math.random() < 0.5 ? -1 : 1;
      u.stuckT = 0; u.stuckN++;
    }
  }
  if (thr === 0 && target < 0.3 && Math.abs(v.speed) < 0.6) hb = true;
  if (waitAt && target === 0) { thr = speedToThrottle(v, 0); hb = Math.abs(v.speed) < 1.5; }

  // horn when calm traffic is in the way
  if (blocked && Math.abs(v.speed) < 3) u.blockT += dt; else u.blockT = 0;
  u.hornT -= dt;
  let horn = false;
  if (u.blockT > 1.2 && u.hornT <= 0) { u.hornT = 2.5 + Math.random() * 2; }
  if (u.blockT > 4.5 && !passing) { u.blockT = 0; u.passT = 3.5; u.revT = 0.8; u.revSteer = Math.random() < 0.5 ? -1 : 1; }
  if (u.hornT > 2.1 && u.blockT > 1.2) horn = true;

  c.throttle = thr; c.steer = _ctl.steer; c.handbrake = hb; c.horn = horn;
  u.dist = dist;
}

// ───────────────────────── roadblocks + flares ─────────────────────────
const MAXF = 14, MAXC = 14;
let flareMesh = null, glowMesh = null, haloMesh = null, coneMesh = null, glowTex = null;
const prepGeo = g => { const n = g.index ? g.toNonIndexed() : g; if (n.attributes.uv) n.deleteAttribute('uv'); return n; };
function buildFx() {
  glowTex = canvasTex(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,0.55)');
    r.addColorStop(0.5, 'rgba(255,255,255,0.14)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  }, { srgb: false });

  // flare: red paper casing lying on the road, white-pink flame at one end
  const casing = tint(place(new THREE.CylinderGeometry(0.022, 0.022, 0.3, 7), 0, 0.03, 0, 0, 0, Math.PI / 2), new THREE.Color(0.55, 0.04, 0.03));
  const cap = tint(place(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 7), -0.15, 0.03, 0, 0, 0, Math.PI / 2), new THREE.Color(0.08, 0.08, 0.08));
  const flame = tint(place(new THREE.SphereGeometry(0.045, 8, 6), 0.165, 0.045, 0, 0, 0, 0), new THREE.Color(14, 4.2, 3.0));
  const flame2 = tint(place(new THREE.ConeGeometry(0.03, 0.12, 7), 0.17, 0.1, 0), new THREE.Color(10, 2.0, 1.4));
  const fg = mergeGeos([casing, cap, flame, flame2].map(prepGeo));
  flareMesh = new THREE.InstancedMesh(fg, new THREE.MeshBasicMaterial({ vertexColors: true }), MAXF);
  flareMesh.frustumCulled = false; flareMesh.count = 0; flareMesh.name = 'police-flares';

  // ground glow (red pool on the wet road) — FX layer so the mirror pass does not double it
  const gg = new THREE.PlaneGeometry(1, 1); gg.rotateX(-Math.PI / 2);
  glowMesh = new THREE.InstancedMesh(gg, new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), MAXF);
  glowMesh.frustumCulled = false; glowMesh.count = 0; glowMesh.layers.set(LAYER.FX); glowMesh.renderOrder = 3;
  // camera-facing halo around each flame (haze)
  haloMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), MAXF);
  haloMesh.frustumCulled = false; haloMesh.count = 0; haloMesh.layers.set(LAYER.FX); haloMesh.renderOrder = 4;
  for (let i = 0; i < MAXF; i++) { glowMesh.setColorAt(i, _col.setRGB(1, 0.1, 0.05)); haloMesh.setColorAt(i, _col.setRGB(1, 0.2, 0.12)); }

  // traffic cone: orange body, white reflective band, square rubber base
  const body = tint(place(new THREE.CylinderGeometry(0.032, 0.16, 0.62, 14, 1, true), 0, 0.36, 0), 0xff5a14);
  const band = tint(place(new THREE.CylinderGeometry(0.084, 0.11, 0.12, 14, 1, true), 0, 0.38, 0), 0xf2f2ee);
  const tip = tint(place(new THREE.CylinderGeometry(0.02, 0.034, 0.03, 10), 0, 0.68, 0), 0xff5a14);
  const base = tint(new THREE.BoxGeometry(0.42, 0.045, 0.42).translate(0, 0.0225, 0), 0x2a1a12);
  const cg = mergeGeos([body, band, tip, base].map(prepGeo));
  coneMesh = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, emissive: 0x220800, emissiveIntensity: 0.4 }), MAXC);
  coneMesh.frustumCulled = false; coneMesh.count = 0; coneMesh.name = 'police-cones';

  for (const m of [flareMesh, glowMesh, haloMesh, coneMesh]) { m.visible = false; G.scene.add(m); }
}

/** A roadblock on his likely road: the first straight-ahead edge whose start is a few seconds away at his speed. */
function findRoadblockSite() {
  const p = G.player, pv = p.inVehicle;
  if (!pv || Math.abs(pv.speed) < 5) return null;
  const r = nearestEdge(p.pos.x, p.pos.z, pv.yaw); if (!r || r.dist > 6) return null;
  if (Math.cos(angleDiff(pv.yaw, r.edge.yaw)) < 0.7) return null;
  const sp = Math.abs(pv.speed), near = Math.max(95, sp * 3.2), far = Math.max(240, sp * 7.5);
  let e = r.edge, dist = e.len - r.s;
  for (let k = 0; k < 6; k++) {
    const n = NODES[e.to];
    let ne = null; for (const o of n.out) if (Math.abs(angleDiff(o.yaw, e.yaw)) < 0.1) ne = o;
    if (!ne) return null;
    const box = e.axis === 'ns' ? n.hz * 2 : n.hx * 2;
    const at = dist + box + 13;
    if (at > far) return null;
    if (at > near && ne.len > 30) { const site = layoutRoadblock(ne); if (site) return site; }
    dist += box + ne.len; e = ne;
  }
  return null;
}
/** Cars angled across the road, filling it from kerb to kerb except ONE gap (~3.1 m) a skilled driver can thread. */
const RB_GAP = 3.1, RB_ANG = [1.25, 1.0, 0.75, 0.5, 0.3];
function layoutRoadblock(e) {
  const w = e.road.w, hw = e.road.hw;
  const pick = (Math.random() * 3) | 0;
  const g = pick === 0 ? -hw + RB_GAP / 2 + 0.5 : pick === 2 ? hw - RB_GAP / 2 - 0.5 : (Math.random() - 0.5) * Math.max(0, hw - RB_GAP);
  const spec = VEHICLE_SPECS.police || { len: 4.7, wid: 1.78 };
  const cars = [];
  let alt = 0;
  for (const dir of [-1, 1]) {
    let pos = g + dir * RB_GAP / 2, remaining = dir < 0 ? pos + hw : hw - pos;
    while (remaining > 1.4 && cars.length < 6) {
      let ang = 0, span = 0;
      for (const a of RB_ANG) { span = spec.len * Math.sin(a) + spec.wid * Math.cos(a); ang = a; if (span <= remaining + 0.5) break; }
      if (span > remaining + 1.2) break;
      const latC = pos + dir * span / 2;
      const s = 13 + (alt % 2) * 2.4;
      const x = e.ax + e.dx * s + e.lx * latC, z = e.az + e.dz * s + e.lz * latC;
      if (isBlocked(x, z, 1.2, 0.3) || vehicleNear(x, z, 4.2) || playerNear(x, z, 30)) return null;
      const sign = alt % 2 ? 1 : -1;
      cars.push({ x, z, yaw: e.yaw + sign * ang });
      pos += dir * (span - 0.15); remaining -= span - 0.15; alt++;
    }
  }
  if (!cars.length) return null;
  const flares = [], nF = Math.min(MAXF, Math.max(3, Math.round(w / 3.2)));
  for (let k = 0; k < nF; k++) {
    const l = -hw + 1.1 + (w - 2.2) * (k / (nF - 1)) + (Math.random() - 0.5) * 0.6;
    const s = 5.5 + (Math.random() - 0.5) * 1.4;
    flares.push({ x: e.ax + e.dx * s + e.lx * l, z: e.az + e.dz * s + e.lz * l, yaw: Math.random() * Math.PI * 2, ph: Math.random() * 100 });
  }
  // cones: a line in front of the cars, and two marking the edges of the gap (the gap itself stays clear)
  const cones = [];
  const coneAt = (l, s) => { if (cones.length < MAXC) cones.push({ x: e.ax + e.dx * s + e.lx * l, z: e.az + e.dz * s + e.lz * l, yaw: Math.random() * 3 }); };
  coneAt(g - RB_GAP / 2 - 0.25, 10.5); coneAt(g + RB_GAP / 2 + 0.25, 10.5);
  for (let l = -hw + 0.7; l < hw - 0.5; l += 2.4) if (Math.abs(l - g) > RB_GAP / 2 + 0.9) coneAt(l, 9.5);
  return { e, cars, flares, cones, gap: g };
}
function placeRoadblock(site) {
  const cars = [];
  for (const c of site.cars) {
    const v = createVehicle('police', c.x, c.z, c.yaw, { driver: 'police' });
    v.siren = true; v.lightsOn = true; v.ai = { roadblock: true };
    const k = v.controls; k.throttle = 0; k.steer = 0; k.handbrake = true; k.horn = false;
    cars.push(v);
  }
  const e = site.e;
  roadblock = { cars, flares: site.flares.slice(0, MAXF), cones: site.cones.slice(0, MAXC), x: e.ax + e.dx * 13, z: e.az + e.dz * 13,
    gx: e.ax + e.dx * 13 + e.lx * site.gap, gz: e.az + e.dz * 13 + e.lz * site.gap, born: G.time, checkT: 0 };
  writeStaticFx();
  if (!shoutDone || Math.random() < 0.6) G.toast('検問中', 'Roadblock ahead — find the gap', 2200);
}
function clearRoadblock() {
  if (!roadblock) return;
  for (const v of roadblock.cars) killCar(v);
  roadblock = null;
  for (const m of [flareMesh, glowMesh, haloMesh, coneMesh]) if (m) { m.count = 0; m.visible = false; }
}
function writeStaticFx() {
  if (!flareMesh) return;
  const rb = roadblock;
  const nf = rb ? rb.flares.length : 0, nc = rb ? rb.cones.length : 0;
  for (let i = 0; i < nf; i++) {
    const f = rb.flares[i];
    _q.setFromAxisAngle(_pos.set(0, 1, 0), f.yaw);
    flareMesh.setMatrixAt(i, _m4.compose(_pos.set(f.x, 0, f.z), _q, _scl.set(1, 1, 1)));
    glowMesh.setMatrixAt(i, _m4.compose(_pos.set(f.x, 0.025, f.z), _qFlat.identity(), _scl.set(6.5, 1, 6.5)));
  }
  for (let i = 0; i < nc; i++) {
    const c = rb.cones[i];
    _q.setFromAxisAngle(_pos.set(0, 1, 0), c.yaw);
    coneMesh.setMatrixAt(i, _m4.compose(_pos.set(c.x, 0, c.z), _q, _scl.set(1, 1, 1)));
  }
  flareMesh.count = glowMesh.count = haloMesh.count = nf; coneMesh.count = nc;
  flareMesh.visible = glowMesh.visible = haloMesh.visible = nf > 0; coneMesh.visible = nc > 0;
  flareMesh.instanceMatrix.needsUpdate = glowMesh.instanceMatrix.needsUpdate = coneMesh.instanceMatrix.needsUpdate = true;
}
function updateFx() {
  if (!roadblock || !haloMesh || !haloMesh.visible) return;
  const cam = G.camera, t = G.time, night = 0.55 + 0.45 * (G.env ? G.env.night : 1);
  const fl = roadblock.flares;
  for (let i = 0; i < fl.length; i++) {
    const f = fl[i], ph = f.ph + t;
    const k = 0.72 + 0.16 * Math.sin(ph * 23.1) + 0.12 * Math.sin(ph * 37.7 + 1.3) + (Math.sin(ph * 5.3) > 0.93 ? 0.25 : 0);
    const fx = f.x + Math.cos(f.yaw) * 0.165, fz = f.z - Math.sin(f.yaw) * 0.165; // flame end of the stick
    if (cam) haloMesh.setMatrixAt(i, _m4.compose(_pos.set(fx, 0.16, fz), cam.quaternion, _scl.setScalar(1.25 + 0.25 * k)));
    glowMesh.setColorAt(i, _col.setRGB(1.0 * k * night, 0.09 * k * night, 0.04 * k * night));
    haloMesh.setColorAt(i, _col.setRGB(1.0 * k, 0.28 * k, 0.18 * k));
  }
  haloMesh.instanceMatrix.needsUpdate = true;
  if (glowMesh.instanceColor) glowMesh.instanceColor.needsUpdate = true;
  if (haloMesh.instanceColor) haloMesh.instanceColor.needsUpdate = true;
}

// ───────────────────────── helicopter ─────────────────────────
// A white-and-navy patrol helicopter: one merged body mesh, a spinning 4-blade rotor + faint blur disc, tail rotor,
// nav lights (red port, green starboard, white tail) + a flashing red beacon, and a searchlight that is NOT a light:
// an additive double cone from the nose to the ground and a bright pool where it lands (both on the FX layer).
const heli = {
  state: 'off', grp: null, rotor: null, disc: null, tail: null, beacon: null, cone: null, pool: null,
  x: 0, y: 0, z: 0, vx: 0, vz: 0, yaw: 0, roll: 0, pitch: 0, ang: 0, alt: HELI_ALT, altT: 0,
  bx: 0, bz: 0, lockT: 0, beam: false, emitT: 0, lowT: 0, sx: 0, sz: 0,
};
const _heliOut = { x: 0, y: 0, z: 0, yaw: 0, beam: false, bx: 0, bz: 0, state: 'off' };
const _heliEv = { on: false, x: 0, y: 0, z: 0, beam: false };
/** The helicopter for the HUD / audio / camera: shared object, or null when it is not up. */
export function getHeli() {
  if (heli.state === 'off') return null;
  _heliOut.x = heli.x; _heliOut.y = heli.y; _heliOut.z = heli.z; _heliOut.yaw = heli.yaw;
  _heliOut.beam = heli.beam; _heliOut.bx = heli.bx; _heliOut.bz = heli.bz; _heliOut.state = heli.state;
  return _heliOut;
}
function buildHeli() {
  const lo = quality() === 'low', seg = lo ? 10 : 18;
  const WHITE = 0xe9ebee, NAVY = 0x1b2c5a, DARK = 0x24272c, GLASS = 0x0d1522, STRIPE = 0x2f6fd0;
  const parts = [];
  const add = (g, col) => parts.push(prepGeo(tint(g, col)));
  // fuselage: stretched sphere, navy belly, glass canopy at the front
  add(new THREE.SphereGeometry(1, seg, seg >> 1).scale(0.95, 0.95, 2.05).translate(0, 0, 0.2), WHITE);
  add(new THREE.SphereGeometry(1, seg, seg >> 1, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38).scale(0.97, 0.97, 2.07).translate(0, 0, 0.2), NAVY);
  add(new THREE.SphereGeometry(1, seg, seg >> 1, -Math.PI * 0.5, Math.PI, 0.25, Math.PI * 0.42).scale(0.9, 0.86, 1.25).translate(0, 0.12, 1.15), GLASS);
  // side stripe
  add(new THREE.BoxGeometry(1.94, 0.12, 2.6).translate(0, -0.12, 0.1), STRIPE);
  // engine fairing + mast
  add(new THREE.BoxGeometry(0.9, 0.42, 1.9).translate(0, 0.95, -0.15), WHITE);
  add(new THREE.CylinderGeometry(0.09, 0.12, 0.45, 8).translate(0, 1.32, 0), DARK);
  // tail boom (tapered) + fin + stabiliser
  add(new THREE.CylinderGeometry(0.13, 0.3, 5.0, seg >> 1, 1).rotateX(Math.PI / 2).translate(0, 0.35, -3.9), WHITE);
  add(new THREE.BoxGeometry(0.08, 1.25, 0.9).translate(0, 0.95, -6.25), NAVY);
  add(new THREE.BoxGeometry(1.7, 0.06, 0.55).translate(0, 0.45, -5.5), WHITE);
  // skids + struts
  for (const sx of [-0.85, 0.85]) {
    add(new THREE.CylinderGeometry(0.045, 0.045, 3.3, 6).rotateX(Math.PI / 2).translate(sx, -1.25, 0.2), DARK);
    for (const sz of [-0.55, 0.95]) add(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 5).rotateZ(sx > 0 ? -0.35 : 0.35).translate(sx * 0.85, -0.98, sz), DARK);
  }
  // searchlight turret under the nose
  add(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 10).rotateX(Math.PI / 2).translate(0, -0.85, 1.65), DARK);
  const body = new THREE.Mesh(mergeGeos(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35, envMapIntensity: 0.8 }));
  body.castShadow = !lo;

  // rotor: 4 blades + hub (spins about Y), and a faint blur disc
  const bl = [];
  for (let k = 0; k < 4; k++) bl.push(prepGeo(new THREE.BoxGeometry(0.28, 0.04, 5.0).translate(0, 0, 2.6).rotateY(k * Math.PI / 2)));
  bl.push(prepGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 10)));
  const rotor = new THREE.Mesh(mergeGeos(bl), new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.6, metalness: 0.2 }));
  rotor.position.set(0, 1.58, 0);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(5.6, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x50555e, transparent: true, opacity: 0.035, depthWrite: false, side: THREE.DoubleSide }));
  disc.position.set(0, 1.6, 0); disc.renderOrder = 2;
  // tail rotor (spins about X, on the left of the fin)
  const tr = mergeGeos([prepGeo(new THREE.BoxGeometry(0.03, 1.3, 0.14)), prepGeo(new THREE.BoxGeometry(0.03, 0.14, 1.3))]);
  const tail = new THREE.Mesh(tr, rotor.material);
  tail.position.set(0.12, 1.0, -6.3);

  // nav lights (always on) + searchlight lens: emissive points for bloom
  const nl = [];
  const dot = (x, y, z, r, c) => nl.push(prepGeo(tint(new THREE.SphereGeometry(r, 6, 4).translate(x, y, z), c)));
  dot(0.98, -0.05, 0.4, 0.1, new THREE.Color(7, 0.25, 0.15));     // port (left of forward = +X): red
  dot(-0.98, -0.05, 0.4, 0.1, new THREE.Color(0.2, 6, 0.8));      // starboard: green
  dot(0, 1.55, -6.75, 0.09, new THREE.Color(6, 6, 6));            // tail: white
  dot(0, -0.85, 1.78, 0.13, new THREE.Color(9, 8.6, 7.8));         // searchlight lens
  const nav = new THREE.Mesh(mergeGeos(nl), new THREE.MeshBasicMaterial({ vertexColors: true }));
  const bc = [prepGeo(new THREE.SphereGeometry(0.075, 6, 4).translate(0, 1.18, -0.9)), prepGeo(new THREE.SphereGeometry(0.075, 6, 4).translate(0, -1.0, -0.3))];
  const beacon = new THREE.Mesh(mergeGeos(bc), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 0.3, 0.2) }));

  const grp = new THREE.Group(); grp.name = 'police-heli'; grp.rotation.order = 'YXZ'; grp.userData.noMirror = true;
  grp.add(body, rotor, disc, tail, nav, beacon);
  for (const m of [rotor, disc, tail, nav, beacon]) m.castShadow = false;

  // searchlight beam: two nested open cones (bright core, soft outer), vertex colours fade down the length
  const coneGeo = (rb, k) => {
    const g = new THREE.CylinderGeometry(0.035, rb, 1, lo ? 14 : 24, 6, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2);
    const pa = g.attributes.position, col = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const t = clamp(pa.getZ(i), 0, 1), a = (0.18 + 0.82 * Math.pow(1 - t, 1.6)) * k;
      col[i * 3] = a; col[i * 3 + 1] = a * 0.97; col[i * 3 + 2] = a * 0.9;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return prepGeo(g);
  };
  const cone = new THREE.Mesh(mergeGeos([coneGeo(0.5, 0.22), coneGeo(1.0, 0.09)]), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 1,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
  cone.layers.set(LAYER.FX); cone.renderOrder = 5; cone.frustumCulled = false; cone.name = 'heli-beam';
  const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
  const pool = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(1.5, 1.45, 1.3), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  pool.layers.set(LAYER.FX); pool.renderOrder = 4; pool.frustumCulled = false; pool.name = 'heli-pool';

  Object.assign(heli, { grp, rotor, disc, tail, beacon, cone, pool });
  for (const o of [grp, cone, pool]) { o.visible = false; G.scene.add(o); }
}
function heliEmit(on) {
  _heliEv.on = on; _heliEv.x = heli.x; _heliEv.y = heli.y; _heliEv.z = heli.z; _heliEv.beam = heli.beam;
  G.emit('heli', _heliEv);
}
function heliSpawn() {
  const p = G.player, a = Math.random() * Math.PI * 2;
  heli.x = p.pos.x + Math.cos(a) * 230; heli.z = p.pos.z + Math.sin(a) * 230; heli.y = 75; heli.alt = HELI_ALT;
  heli.vx = -Math.cos(a) * 30; heli.vz = -Math.sin(a) * 30; heli.yaw = Math.atan2(heli.vx, heli.vz);
  heli.ang = a; heli.bx = heli.x; heli.bz = heli.z; heli.lockT = 0; heli.beam = false; heli.lowT = 0;
  heli.state = 'in';
  if (heli.grp) { heli.grp.visible = true; heli.cone.visible = heli.pool.visible = true; }
  G.toast('ヘリ出動', 'Police helicopter — get under cover or outrun the light', 2600);
  heliEmit(true);
}
function heliOff() {
  if (heli.state === 'off') return;
  heli.state = 'off'; heli.beam = false;
  if (heli.grp) heli.grp.visible = heli.cone.visible = heli.pool.visible = false;
  heliEmit(false);
}
function updateHeli(dt) {
  const lvl = Math.floor(G.heat), p = G.player;
  if (heli.state === 'off') { if (lvl >= 4 && !bust.active && G.mode === 'play') heliSpawn(); return; }
  if (dt <= 0) return;
  // fewer than 4 stars for a while (or none): fly home
  if (heli.state !== 'leave') {
    if (lvl < 4) heli.lowT += dt; else heli.lowT = 0;
    if (lvl < 1 || heli.lowT > 6) { heli.state = 'leave'; heli.beam = false; }
  }
  const px = p.pos.x, pz = p.pos.z;
  const room = curRoom;
  // altitude: 45 m above the street, more over tall towers (checked twice a second)
  heli.altT -= dt;
  if (heli.altT <= 0) {
    heli.altT = 0.5; let top = 0;
    const cs = collidersIn(heli.x - 14, heli.z - 14, heli.x + 14, heli.z + 14);
    for (let i = 0; i < cs.length; i++) if (cs[i].h > top && cs[i].h < 400) top = cs[i].h;
    heli.alt = Math.max(HELI_ALT, top + 14);
  }
  // where to fly
  let cx, cz, tx, tz, vmax = HELI_VMAX;
  if (heli.state === 'leave') {
    const dx = heli.x - px, dz = heli.z - pz, d = Math.hypot(dx, dz) || 1;
    tx = heli.x + dx / d * 100; tz = heli.z + dz / d * 100; heli.alt = 80;
    if (d > 330) { heliOff(); return; }
  } else {
    const tracking = heli.lockT > 0 || G.time - lastSeenT < 0.6;
    if (tracking && !room) { cx = px + p.vel.x * 1.2; cz = pz + p.vel.z * 1.2; } else { cx = lastKnown.x; cz = lastKnown.z; }
    const dc = Math.hypot(cx - heli.x, cz - heli.z);
    if (heli.state === 'in' && dc < 60) heli.state = 'orbit';
    heli.ang += dt * (heli.state === 'orbit' ? 0.32 : 0);
    const R = 26;
    tx = cx + Math.cos(heli.ang) * R; tz = cz + Math.sin(heli.ang) * R;
  }
  // velocity steering with an acceleration limit
  const dx = tx - heli.x, dz = tz - heli.z, d = Math.hypot(dx, dz) || 1;
  const want = Math.min(vmax, d * 0.9);
  const wx = dx / d * want, wz = dz / d * want;
  let ax = (wx - heli.vx) * 2.0, az = (wz - heli.vz) * 2.0;
  const al = Math.hypot(ax, az); if (al > HELI_ACC) { ax *= HELI_ACC / al; az *= HELI_ACC / al; }
  heli.vx += ax * dt; heli.vz += az * dt;
  heli.x += heli.vx * dt; heli.z += heli.vz * dt;
  const gy = 0;
  heli.y += ((gy + heli.alt) - heli.y) * Math.min(1, dt * 0.8);
  // heading: into the wind of travel when fast, toward the beam target when hovering
  const hsp = Math.hypot(heli.vx, heli.vz);
  const faceYaw = hsp > 12 ? Math.atan2(heli.vx, heli.vz) : Math.atan2(heli.bx - heli.x, heli.bz - heli.z);
  heli.yaw += angleDiff(faceYaw, heli.yaw) * Math.min(1, dt * 1.6);
  // body attitude from acceleration (nose down to speed up, bank into turns)
  const fs = Math.sin(heli.yaw), fc = Math.cos(heli.yaw);
  const aF = ax * fs + az * fc, aR = -ax * fc + az * fs;
  heli.pitch += (clamp(aF * 0.025 + hsp * 0.0025, -0.35, 0.35) - heli.pitch) * Math.min(1, dt * 3);
  heli.roll += (clamp(aR * 0.03, -0.45, 0.45) - heli.roll) * Math.min(1, dt * 3);

  // searchlight: sweeps toward him (when locked) or searches around where he was; limited sweep speed + reach
  let aimX, aimZ;
  if (heli.state === 'leave') { aimX = heli.x + fs * 20; aimZ = heli.z + fc * 20; }
  else if ((heli.lockT > 0 || G.time - lastSeenT < 0.6) && !room) { aimX = px + p.vel.x * 0.25; aimZ = pz + p.vel.z * 0.25; }
  else {
    const t = G.time, r = room ? 6 : 16;
    aimX = lastKnown.x + Math.cos(t * 0.71) * r + Math.sin(t * 0.37) * r * 0.5; aimZ = lastKnown.z + Math.sin(t * 0.93) * r;
  }
  let bdx = aimX - heli.bx, bdz = aimZ - heli.bz; const bd = Math.hypot(bdx, bdz), step = BEAM_V * dt;
  if (bd > step) { bdx *= step / bd; bdz *= step / bd; }
  heli.bx += bdx; heli.bz += bdz;
  const rx = heli.bx - heli.x, rz = heli.bz - heli.z, rr = Math.hypot(rx, rz);
  if (rr > BEAM_REACH) { heli.bx = heli.x + rx / rr * BEAM_REACH; heli.bz = heli.z + rz / rr * BEAM_REACH; }
  // is he in the light? (inside a room = under cover)
  const inBeam = heli.state !== 'leave' && !room && !p.dead && Math.hypot(px - heli.bx, pz - heli.bz) < BEAM_R;
  if (inBeam) heli.lockT = 2.2; else heli.lockT = Math.max(0, heli.lockT - dt);
  const was = heli.beam; heli.beam = inBeam;
  if (inBeam) { lastSeenT = G.time; markKnown(); seenOnce = true; }
  heli.emitT -= dt;
  if (was !== inBeam || heli.emitT <= 0) { heli.emitT = 0.2; heliEmit(true); }
}
function drawHeli(rawDt) {
  if (heli.state === 'off' || !heli.grp) return;
  const g = heli.grp, t = G.time;
  g.position.set(heli.x, heli.y, heli.z);
  g.rotation.set(heli.pitch, heli.yaw, -heli.roll);
  heli.rotor.rotation.y -= rawDt * 37;
  heli.tail.rotation.x += rawDt * 90;
  const ph = t % 1.1;
  heli.beacon.visible = ph < 0.08 || (ph > 0.2 && ph < 0.26);
  g.updateMatrixWorld(true);
  // beam from the lens to the ground
  _pos.set(0, -0.85, 1.85); g.localToWorld(_pos);
  const gy = groundY(heli.bx, heli.bz) + 0.04;
  const L = Math.hypot(heli.bx - _pos.x, gy - _pos.y, heli.bz - _pos.z);
  const night = G.env ? G.env.night : 1, rain = G.env ? G.env.rain : 0;
  const k = (0.18 + 0.82 * night) * (0.85 + 0.35 * rain) * (heli.state === 'leave' ? 0.6 : 1);
  const R = BEAM_R * 0.95;
  heli.cone.position.copy(_pos);
  heli.cone.lookAt(heli.bx, gy, heli.bz);
  heli.cone.scale.set(R, R, L);
  heli.cone.material.opacity = 0.8 * k;
  heli.pool.position.set(heli.bx, gy, heli.bz);
  heli.pool.scale.set(R * 2.9, 1, R * 2.9);
  heli.pool.material.opacity = (heli.beam ? 1 : 0.85) * (0.25 + 0.75 * night);
}

// ───────────────────────── rooms: hiding in shops ─────────────────────────
function updateRoom(dt) {
  const room = playerRoom();
  if (room !== curRoom) {
    const prev = curRoom; curRoom = room;
    if (room && !prev) {
      // walked in: seen doing it → they wait outside, heat holds; unseen → he is simply hidden
      // round 3: also when he ducks in within 8 s of a witnessed crime near this door (the witnesses point at it)
      const dr = room.door, rx = dr ? dr.x : room.cx, rz = dr ? dr.z : room.cz;
      const fled = G.time - crimeSeenT < 8 && (rx - crimeX) ** 2 + (rz - crimeZ) ** 2 < 45 * 45;
      if (G.heat >= 1 && (G.time - (siteRep ? copSeenT : lastSeenT) < 1.5 || fled)) startStake(room);
      else stake = null;
    } else if (!room && prev) {
      // walked out: if they are still watching the door, they see him at once
      if (stake && stakeT < STAKE_MAX && G.heat >= 1) { lastSeenT = copSeenT = G.time; siteRep = false; markKnown(); }
      stake = null;
    }
  }
  if (curRoom && stake && G.heat >= 1) {
    stakeT += dt;
    if (stakeT < STAKE_MAX) lastSeenT = G.time; // the door is watched: heat holds, no evading yet
  }
}

// ───────────────────────── sightings, evasion, busted ─────────────────────────
/** Can a car drive straight from (x0,z0) to (x1,z1)? (no poles, kerb-side props or building corners in the way) */
function pathClear(x0, z0, x1, z1, d) {
  const n = Math.floor((d - 4) / 2.5);
  for (let k = 1; k <= n; k++) {
    const t = (k * 2.5) / d;
    if (isBlocked(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 1.05, 0.3)) return false;
  }
  return true;
}
function updateSightings(dt) {
  const p = G.player, px = p.pos.x, pz = p.pos.z;
  let seen = false;
  sightT -= dt;
  const doLos = sightT <= 0; if (doLos) sightT = 0.12;
  for (const u of units) {
    const v = u.v, d = Math.hypot(v.pos.x - px, v.pos.z - pz);
    u.dist = d;
    if (doLos) {
      u.los = !curRoom && d < SIGHT + 5 && segmentHit(v.pos.x, v.pos.z, px, pz, 2) > 0.98; u.clear = false;
      if (u.los && d < DIRECT + 2) {
        if (!p.inVehicle && footAim(u, px, pz, _P)) u.clear = pathClear(v.pos.x, v.pos.z, _P.x, _P.z, Math.hypot(_P.x - v.pos.x, _P.z - v.pos.z));
        else u.clear = pathClear(v.pos.x, v.pos.z, px, pz, d);
      }
    }
    if (u.mode === 'chase' && u.los && d < SIGHT) seen = true;
  }
  if (roadblock && doLos && !curRoom) {
    for (const v of roadblock.cars) {
      const d = Math.hypot(v.pos.x - px, v.pos.z - pz);
      if (d < SIGHT && segmentHit(v.pos.x, v.pos.z, px, pz, 2) > 0.98) { roadblock.seen = G.time; }
    }
  }
  if (roadblock && G.time - (roadblock.seen || -99) < 0.3) seen = true;
  if (G.heat >= 1 && seen) { lastSeenT = copSeenT = G.time; siteRep = false; markKnown(); seenOnce = true; }

  // round 3: an armed man in plain view of a unit is a call by itself (heat ≥ 1)
  if (G.heat < 1 && G.combat && G.combat.armed && !p.inVehicle && !curRoom && !p.dead) {
    let saw = false;
    for (const u of units) if (u.los && u.dist < 45 && !u.v.removed && !u.v.dead) { saw = true; break; }
    armedT = saw ? armedT + dt : Math.max(0, armedT - dt);
    if (armedT > 0.6) {
      armedT = 0; setHeat(1, 'armed in public');
      lastSeenT = copSeenT = crimeT = G.time; siteRep = false; markKnown(); evadeAcc = 0;
      G.toast('「武器を下ろしなさい！」', 'Officer: put that down. Slowly.', 2400);
    }
  } else armedT = 0;

  // witnesses phone it in: for a few seconds after a crime dispatch knows where he is (not when they only named a spot)
  if (G.heat >= 1 && G.time - crimeT < 5 && !curRoom && !siteRep) markKnown();
  // dispatch radio from heat 2: they learn where he is now and then, without resetting evasion (not inside a shop)
  if (G.heat >= 2 && !curRoom) {
    revealT -= dt;
    if (revealT <= 0) { revealT = G.heat >= 5 ? 5 : G.heat >= 4 ? 8 : G.heat >= 3 ? 10 : 14; markKnown(); for (const u of units) if (u.roam) { u.roam = false; u.ne = null; } }
  }

  // loudspeaker, once per chase
  if (!shoutDone && G.heat >= 1) {
    for (const u of units) if (u.mode === 'chase' && u.los && u.dist < 32) {
      shoutDone = true;
      if (p.inVehicle) G.toast('「前の車、止まりなさい！」', 'Car in front — pull over, please.', 2600);
      else G.toast('「そこの人、止まって！」', 'You there. Stop right there.', 2600);
      break;
    }
  }
}
function updateEvasion(dt) {
  const calm = G.player && G.player.calmUntil > G.time ? 1.6 : 1; // cat café: heat cools 1.6× faster
  if (G.heat >= 1) {
    const unseen = G.time - lastSeenT;
    const was = evading;
    evading = unseen > EVADE_AFTER;
    if (evading) {
      if (!was) { evadeAcc = 0; if (!evadeSaid && seenOnce) { evadeSaid = true; G.toast('見失った · Out of sight', 'Stay out of the search circle (map) until the lanterns go dark', 3200); } }
      evadeAcc += dt * calm;
      if (evadeAcc >= EVADE_STEP) {
        evadeAcc -= EVADE_STEP;
        setHeat(Math.ceil(G.heat - 1e-6) - 1, 'evaded');
        if (G.heat < 1) { G.heat = 0; evading = false; stake = null; kills = 0; siteRep = false; } // the HUD says "Lost them" on the heat event
      }
    } else evadeAcc = 0;
  } else {
    evading = false; evadeAcc = 0;
    if (G.heat > 0) G.heat = Math.max(0, G.heat - 0.02 * calm * dt); // small stuff is forgotten
  }
}
function updateBustCheck(dt) {
  const p = G.player;
  if (G.heat < 1 || p.dead || p.state === 'busted' || curRoom || G.time < noBustUntil) { bustT = Math.max(0, bustT - dt * 2); return; }
  const pv = p.inVehicle;
  let near = false;
  const test = v => {
    if (!v || v.removed || v.dead || v.driver !== 'police') return;
    if (Math.abs(v.speed) > 6) return; // a unit flying past is not an arrest
    const d = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
    if (pv) { if (d < 6.0) near = true; return; }
    if (d >= 8.5) return;
    // round 3 (big jump): standing on a kiosk / shelter / car next to a unit is still "stopped near a unit" — the
    // sight line may end inside the thing under his feet, so a hit within the last 2.2 m does not count
    const hit = segmentHit(v.pos.x, v.pos.z, p.pos.x, p.pos.z, 2);
    if (hit > 0.98 || (elev && (1 - hit) * d < 2.2)) near = true;
  };
  const elev = !pv && (p.pos.y || 0) > groundY(p.pos.x, p.pos.z) + 0.4 && (p.pos.y || 0) < 6;
  for (const u of units) if (u.mode === 'chase') test(u.v);
  if (roadblock) for (const v of roadblock.cars) test(v);
  const pSpeed = pv ? Math.abs(pv.speed) : Math.hypot(p.vel.x, p.vel.z);
  const stopped = pv ? pSpeed < 1.5 : (pSpeed < 3.2 || p.state === 'down');
  if (near && stopped) bustT += dt; else bustT = Math.max(0, bustT - dt * 1.5);
  if (bustT > BUST_HOLD * 0.3 && G.time - bustWarnT > 12) {
    bustWarnT = G.time;
    if (pv) G.toast('「エンジンを止めなさい！」', 'Boxed in — drive off now or get busted', 2000);
    else G.toast('「動くな！」', 'Officers on you — run!', 2000);
  }
  if (bustT >= BUST_HOLD) startBust();
}
function startBust() {
  const p = G.player;
  bust.active = true; bust.t = 0; bust.done = false; bustT = BUST_HOLD;
  p.state = 'busted';
  if (p.inVehicle) { const c = p.inVehicle.controls; c.throttle = 0; c.steer = 0; c.handbrake = true; }
  for (const u of units) if (u.mode === 'chase') u.v.siren = true;
  G.timeScale = 0.35;
  bust.fine = Math.round(Math.max(0, G.money || 0) * 0.15);
  G.emit('busted', { x: p.pos.x, z: p.pos.z, fine: bust.fine });
}
function updateBust() {
  const rdt = clamp(G.rawDt || 1 / 60, 0, 0.05);
  bust.t += rdt;
  const t = bust.t;
  G.timeScale = t < 1.2 ? 0.35 : t < 2.0 ? 0.35 + (t - 1.2) / 0.8 * 0.65 : 1;
  const p = G.player;
  if (p.state !== 'busted' && !p.dead) p.state = 'busted';
  if (t >= BUST_SEQ && !bust.done) {
    bust.done = true;
    const fine = Math.min(bust.fine || 0, Math.max(0, Math.round(G.money || 0)));
    if (fine > 0) G.addMoney(-fine, 'fine');
    clearHeat();
    removeAll();
    teleport(POI.koban.x, POI.koban.z, POI.koban.yaw);
    G.timeScale = 1;
    bust.active = false; bustT = 0; lastSeenT = -999; patrolT = 25; noBustUntil = G.time + BUST_GRACE;
    G.emit('respawn', { x: POI.koban.x, z: POI.koban.z });
    if (fine > 0) G.toast('罰金 ¥' + fine.toLocaleString('en-US'), 'Paid at the koban. They kept the pen too.', 3200);
  }
}
function cancelBust() {
  if (bust.active) { bust.active = false; G.timeScale = 1; }
  bustT = 0;
}

// ───────────────────────── population management ─────────────────────────
function manage(dt) {
  const p = G.player, lvl = Math.floor(G.heat), cfg = cfgFor(lvl), MAXM = maxMoving();
  // drop dead / taken / removed cars
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i], v = u.v;
    if (v.removed) { units.splice(i, 1); continue; }
    if (v.driver === 'player' || p.inVehicle === v) { units.splice(i, 1); v.ai = null; v.siren = false; continue; }
    if (v.dead || v.health <= 0 || v.driver !== 'police') { units.splice(i, 1); releaseCar(v); wrecks.push({ v, t: G.time }); continue; }
  }
  for (let i = wrecks.length - 1; i >= 0; i--) {
    const w = wrecks[i], v = w.v;
    if (v.removed || p.inVehicle === v) { wrecks.splice(i, 1); continue; }
    const d = Math.hypot(v.pos.x - p.pos.x, v.pos.z - p.pos.z);
    if ((d > 110 && !inView(v.pos.x, v.pos.z)) || d > 260 || (wrecks.length > 4 && i === 0 && d > 40)) { killCar(v); wrecks.splice(i, 1); }
  }

  let cars = 0, bikes = 0, patrol = 0;
  for (const u of units) { if (u.mode === 'chase') { if (u.bike) bikes++; else cars++; } else if (u.mode === 'patrol') patrol++; }
  const bt = bikeType(), wantBikes = bt ? cfg.bikes : 0, wantCars = cfg.cars + (bt ? 0 : Math.max(0, cfg.bikes - 1));

  if (lvl >= 1) {
    for (const u of units) if (u.mode === 'patrol') { u.mode = 'chase'; u.v.siren = true; u.roam = false; u.ne = null; chooseNext(u); if (u.bike) bikes++; else cars++; patrol--; }
    // a unit that was leaving turns back round if things heat up again
    for (const u of units) {
      if (u.mode !== 'leave' || u.dist > 160) continue;
      if (u.bike ? bikes < wantBikes : cars < wantCars) { u.mode = 'chase'; u.v.siren = true; u.ne = null; chooseNext(u); if (u.bike) bikes++; else cars++; }
    }
    spawnT -= dt;
    if (spawnT <= 0 && units.length < MAXM) {
      let u = null, tried = false;
      if (cars < wantCars) { u = spawnUnit('chase', 'police', lvl >= 2 && cars >= 1); tried = true; }
      else if (bikes < wantBikes) { u = spawnUnit('chase', bt); tried = true; }
      if (tried) spawnT = u ? (lvl >= 4 ? 0.8 : 1.4) + Math.random() * 1.4 : 0.4;
    }
    // too many for this level: the farthest one of the kind gives up
    if (cars > wantCars || bikes > wantBikes) {
      const bikeOver = bikes > wantBikes;
      let far = null; for (const u of units) if (u.mode === 'chase' && u.bike === bikeOver && (!far || u.dist > far.dist)) far = u;
      if (far) toLeave(far);
    }
    if (units.length >= MAXM && (cars < wantCars || bikes < wantBikes)) { // make room: drop a leaving unit out of sight
      for (let i = units.length - 1; i >= 0; i--) { const u = units[i]; if (u.mode === 'leave' && !inView(u.v.pos.x, u.v.pos.z)) { removeUnitAt(i); break; } }
    }
    // a car left far behind out of sight is called off; dispatch sends one in from a cross street ahead of him
    redeployT -= dt;
    if (lvl >= 2 && redeployT <= 0 && _predSp > 15 && units.length <= MAXM) {
      for (let i = units.length - 1; i >= 0; i--) {
        const u = units[i], v = u.v;
        if (u.mode !== 'chase' || u.bike || u.dist < 150) continue;
        if ((v.pos.x - p.pos.x) * p.vel.x + (v.pos.z - p.pos.z) * p.vel.z > 0 || inView(v.pos.x, v.pos.z)) continue;
        if (!findSpawnAhead()) break;
        removeUnitAt(i);
        const nu = spawnUnit('chase', 'police', true);
        redeployT = 2.5; if (nu) nu.roleT = 0;
        break;
      }
    }
    // roles: nearest car + every bike tails him; the other cars try to cut him off ahead
    predT -= dt; if (predT <= 0) { predT = 0.5; predictPath(); }
    roleT -= dt;
    if (roleT <= 0) {
      roleT = 0.9;
      let nearest = null; for (const u of units) if (u.mode === 'chase' && !u.bike && (!nearest || u.dist < nearest.dist)) nearest = u;
      for (const u of units) {
        if (u.mode !== 'chase') continue;
        const want = (u.bike || u === nearest || lvl < 2 || curRoom) ? 'tail' : 'cut';
        if (want === 'cut') {
          if (!u.cut || cutStillAhead(u.cut) < 0) { const old = u.cut; computeCut(u); if (u.cut !== old) { u.ne = null; } }
          if (!u.cut) { if (u.role === 'cut') u.ne = null; u.role = 'tail'; continue; }
        } else u.cut = null;
        if (u.role !== want) u.ne = null;
        u.role = want;
      }
    }
  } else {
    for (const u of units) if (u.mode === 'chase') toLeave(u);
    patrolT -= dt;
    if (patrol === 0 && patrolT <= 0 && units.length < MAXM && !bust.active) {
      const u = spawnUnit('patrol'); patrolT = u ? 40 : 3;
    }
  }

  // despawn far / stuck / leaving units that nobody can see
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i], v = u.v;
    u.checkT -= dt; if (u.checkT > 0) continue;
    u.checkT = 0.5;
    const d = u.dist, seen = inView(v.pos.x, v.pos.z);
    let drop = false;
    if (u.mode === 'leave') drop = (d > 130 && !seen) || d > 230 || (G.time - u.born > 240 || u.stuckN > 3) && !seen;
    else if (u.mode === 'patrol') drop = d > 250 && !seen;
    else drop = (d > 290 && !seen) || (u.stuckN > 4 && d > 60 && !seen);
    if (drop) { removeUnitAt(i); if (u.mode === 'patrol') patrolT = 12; }
  }

  // roadblocks
  if (lvl >= 3 && !roadblock && !curRoom) {
    rbT -= dt;
    if (rbT <= 0) {
      const site = findRoadblockSite();
      if (site) { placeRoadblock(site); rbT = lvl >= 5 ? 10 : lvl >= 4 ? 14 : 22; } else rbT = 1.0;
    }
  }
  if (roadblock) {
    roadblock.checkT -= dt;
    if (roadblock.checkT <= 0) {
      roadblock.checkT = 0.6;
      for (let i = roadblock.cars.length - 1; i >= 0; i--) { const v = roadblock.cars[i]; if (v.removed || p.inVehicle === v) roadblock.cars.splice(i, 1); else if (v.dead) v.siren = false; }
      const d = Math.hypot(roadblock.x - p.pos.x, roadblock.z - p.pos.z);
      const seen = inView(roadblock.x, roadblock.z);
      const age = G.time - roadblock.born;
      if (roadblock.disbanded !== undefined) { if (!seen || G.time - roadblock.disbanded > 20) clearRoadblock(); }
      else if (lvl < 1) disbandRoadblock();
      else if (!roadblock.cars.length || (d > 210 && !seen) || (lvl < 3 && !seen && d > 50) || (age > 75 && !seen && d > 60) || d > 320) clearRoadblock();
    }
  }

  // crowd around him on foot (officers back off a little)
  crowdT -= dt;
  if (crowdT <= 0) {
    crowdT = 0.5; crowdN = 0;
    if (!p.inVehicle) for (let i = 0, n = G.peds.length; i < n; i++) { const q = G.peds[i]; if (q && (q.x - p.pos.x) ** 2 + (q.z - p.pos.z) ** 2 < 100) crowdN++; }
  }
}

// ───────────────────────── lifecycle ─────────────────────────
export function init() {
  buildFx();
  buildHeli();
  G.heat = 0;
  G.on('carjack', onCarjack);
  G.on('pedHit', onPedHit);
  G.on('crash', onCrash);
  G.on('wasted', () => { cancelBust(); const prev = Math.floor(G.heat); G.heat = 0; evading = false; if (prev > 0) G.emit('heat', { level: 0, prev, reason: 'wasted' }); removeAll(); patrolT = 25; });
  G.on('crime', onCrime);
  G.on('hit', onHit);
  G.on('respawn', () => { noBustUntil = Math.max(noBustUntil, G.time + BUST_GRACE); resetRound3(); });
  G.on('start', () => { patrolT = 20; });
  G.on('newgame', () => {
    // a bust in progress belongs to the old game: no fine out of the fresh ¥800, no trip to the koban, normal time
    if (bust.active) { cancelBust(); const p = G.player; if (p && p.state === 'busted') p.state = p.inVehicle ? 'drive' : 'foot'; }
    clearHeat(); removeAll(); stakeSaid = false; resetRound3();
  });
}

export function update(dt) {
  const p = G.player; if (!p || !G.scene) return;
  const rawDt = clamp(G.rawDt || dt || 0, 0, 0.05);
  if (bust.active) {
    updateBust();
    for (const u of units) driveUnit(u, dt);
    updateFx();
    drawHeli(rawDt);
    return;
  }
  if (dt > 0) {
    updateRoom(dt);
    manage(dt);
    updateSightings(dt);
    updateHeli(dt);
    updateEvasion(dt);
    updateBustCheck(dt);
    for (const u of units) driveUnit(u, dt);
  }
  updateFx();
  drawHeli(dt > 0 ? rawDt : 0);
}

/** Debug / tests: internal state snapshot. */
export function _debug() {
  return {
    units: units.map(u => ({ type: u.v.type, mode: u.mode, role: u.role, cut: u.cut ? u.cut.id : null, x: +u.v.pos.x.toFixed(1), z: +u.v.pos.z.toFixed(1), speed: +u.v.speed.toFixed(1), dist: Math.round(u.dist), los: u.los, clear: !!u.clear, roam: u.roam, stuckN: u.stuckN, siren: u.v.siren })),
    roadblock: roadblock ? { x: roadblock.x, z: roadblock.z, gx: roadblock.gx, gz: roadblock.gz, cars: roadblock.cars.length } : null,
    heli: heli.state === 'off' ? null : { state: heli.state, x: Math.round(heli.x), y: Math.round(heli.y), z: Math.round(heli.z), beam: heli.beam, lock: +heli.lockT.toFixed(1) },
    wrecks: wrecks.length, lastSeen: +(G.time - lastSeenT).toFixed(1), bustT: +bustT.toFixed(2), evading, stake: stake ? stake.id : null, room: curRoom ? curRoom.id : null,
    heat: +G.heat.toFixed(2), siteRep, kills, lastKnown: { x: +lastKnown.x.toFixed(1), z: +lastKnown.z.toFixed(1) }, copSeen: +(G.time - copSeenT).toFixed(1),
  };
}
