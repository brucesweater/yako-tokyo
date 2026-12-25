// combat.js — weapons, inventory, attack timing, hit resolution, thrown shuriken, training targets (round 3, docs/ARCH3.md).
//
// PROGRESS NOTES (round 3)
//   done: WEAPONS table, inventory (G.store 'combat', reset on 'newgame', FREE ROAM gets the bat without saving), attack
//         state machine windup → strike → recover with combos and input buffering, soft turn to the nearest target,
//         melee hit resolution (peds / statics / vehicles / police vehicles / own targets) blocked by walls, hit-stop,
//         camera nudge, impact flash + dust (2 Points draw calls, pooled), analytic swing trail (1 draw call), weapon
//         models (bat, bokken, katana, shuriken) parented to player.handAnchor?.(), shuriken projectiles (1 InstancedMesh)
//         that arc, stick in walls / floor for 4 s and never pass walls or room glass, auto-aim cone 14°.
//   verified (smoke 'cmb'): reach in/out for all four melee weapons, combos (fists 3, bokken 3 buffered), hit-stop,
//         walls + konbini/ramen glass block melee and shuriken (doorway does not), shuriken cone + ammo, real peds
//         (fists KO after 3, bat KO, katana kill), statics, parked car dent, modal / vehicle lock-out, save / newgame / sandbox.
//   in progress: —
//   not started: —
//   tune by play: the swing trail brightness (0.3) and band width were only judged on frozen frames.
// PROGRESS NOTES (round 3.1, feel) — calmer hits, same rules: hit-stop about half (fists 45 → 24 ms … bat 85 → 45 ms,
//   finisher ×1.4 → ×1.2), camera nudge half (fists 3.5 → 1.8 cm, bat 7.5 → 3.8 cm, others 5.5 → 2.8 cm; shake 0.6 → 0.4 of
//   it), impact flash smaller / dimmer / shorter (0.75 → 0.5 size, 1.6 → 1.25 brightness, 0.11 → 0.09 s), less dust, softer
//   rumble. Knock-back speeds (kb) unchanged: peds.js uses them for the knock-over rule and softens the throw itself.
//
// Rules kept: no blood, no gore (a hit is a white flash + dust); children (arch 'kid') are never hit; no firearms.
// Fallbacks while other round-3 APIs are missing: peds.damagePed → peds.hitPed; vehicles.hitVehicle → v.damage();
// player.handAnchor → weapon mesh hidden (hits still resolve, the swing trail still draws).
//
// Calls into peds.damagePed(ped, dmg, info): info = {by: 'player', weapon, lethal, dx, dz, kb} where (dx, dz) is the unit
// push direction (player → ped) and kb the knock-back speed in m/s.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import { clamp, damp, dampAngle, angleDiff, canvasTex, mergeGeos, tint, place } from '../core/util.js';
import { segmentHit, groundY, roomAt, CURB } from '../world/layout.js';
import * as peds from '../entities/peds.js';
import * as player from '../entities/player.js';
import * as vehicles from '../entities/vehicles.js';
import * as photo from '../render/photo.js';

// ───────────────────────── weapons ─────────────────────────
// wind / strike / rec = phase lengths (s); reach (m) is measured from the player's centre to the target's edge;
// arc (deg) the swing cone; kb knock-back speed (m/s); stop = hit-stop (real s); hits = max targets per strike;
// car = share of dmg that goes into vehicle health in the fallback path; mul / kbm = per-combo-step multipliers.
export const WEAPONS = {
  fists:    { id: 'fists', name: 'Fists', jp: '素手', price: 0, style: 'punch', dmg: 12, reach: 1.1, arc: 70, combo: 3,
              wind: 0.07, strike: 0.08, rec: 0.24, kb: 3.2, lethal: false, stop: 0.024, hits: 1, car: 0.08,
              mul: [1, 1.05, 1.5], kbm: [1, 1, 1.7] },
  bat:      { id: 'bat', name: 'Bat', jp: 'バット', price: 4000, style: 'swing', dmg: 34, reach: 1.7, arc: 100, combo: 2,
              wind: 0.2, strike: 0.11, rec: 0.36, kb: 7, lethal: false, stop: 0.045, hits: 3, car: 0.3,
              mul: [1, 1.1], kbm: [1, 1.15] },
  bokken:   { id: 'bokken', name: 'Bokken', jp: '木刀', price: 9000, style: 'swing', dmg: 28, reach: 1.9, arc: 90, combo: 3,
              wind: 0.12, strike: 0.08, rec: 0.26, kb: 4.6, lethal: false, stop: 0.032, hits: 2, car: 0.2,
              mul: [1, 1.05, 1.4], kbm: [1, 1, 1.5] },
  katana:   { id: 'katana', name: 'Katana', jp: '刀', price: 60000, style: 'slash', dmg: 70, reach: 2.0, arc: 110, combo: 2,
              wind: 0.15, strike: 0.09, rec: 0.3, kb: 3, lethal: true, stop: 0.04, hits: 3, car: 0.25,
              mul: [1, 1.1], kbm: [1, 1] },
  shuriken: { id: 'shuriken', name: 'Shuriken', jp: '手裏剣', price: 3000, pack: 10, ammo: true, style: 'throw', dmg: 30,
              reach: 28, cone: 14, combo: 1, wind: 0.08, strike: 0.05, rec: 0.22, kb: 1.5, lethal: true, stop: 0.016, hits: 1,
              car: 0.15, mul: [1], kbm: [1] },
};
export const WEAPON_ORDER = ['fists', 'bat', 'bokken', 'katana', 'shuriken'];
const MAX_AMMO = 99;

const S = G.combat; // the shared object (other modules hold this reference): mutate, never replace
let inv = fresh();
function fresh() { return { owned: { fists: true }, ammo: { shuriken: 0 }, weapon: 'fists' }; }

// attack state
let phT = 0, phLen = 0.1, comboN = 0, queued = false, struck = false, curW = WEAPONS.fists, turnYaw = null, chainHits = 0;
let clickFlag = false;
const mouse = { down: false, x: 0, y: 0, moved: false };

// feel
let hsT = 0; const HS_K = 0.0731; // hit-stop time scale (unique value so the watchdog knows it is ours)
const camOff = new THREE.Vector3(); let camAmp = 0, camDirX = 0, camDirZ = 0, camApplied = false, camShake = 0;

// ───────────────────────── public API ─────────────────────────
export function getWeapon() { return WEAPONS[inv.weapon] || WEAPONS.fists; }
export function owns(id) { return id === 'fists' || !!inv.owned[id]; }
export function ammo(id) { return id === 'shuriken' ? inv.ammo.shuriken | 0 : (owns(id) ? Infinity : 0); }
export function isArmed() { return inv.weapon !== 'fists'; }
export function getState() { return S; }
/** Add a weapon (shuriken: adds ammo; default a pack of 10 when ammo is 0). Returns true. */
export function give(id, n = 0) {
  const w = WEAPONS[id]; if (!w) return false;
  inv.owned[id] = true;
  if (w.ammo) inv.ammo.shuriken = Math.min(MAX_AMMO, (inv.ammo.shuriken | 0) + (n > 0 ? n : w.pack));
  save(); return true;
}
/** Hold a weapon you own (shuriken needs ammo). Returns true when it is now in hand. */
export function select(id) {
  if (!WEAPONS[id] || !owns(id)) return false;
  if (id === 'shuriken' && !(inv.ammo.shuriken > 0)) return false;
  if (inv.weapon !== id) { inv.weapon = id; cancel(); save(); }
  syncState(); return true;
}
/** Next (dir 1) / previous (-1) weapon you own. Returns the id now in hand. */
export function cycle(dir = 1) {
  const n = WEAPON_ORDER.length; let k = WEAPON_ORDER.indexOf(inv.weapon);
  for (let i = 0; i < n; i++) {
    k = (k + (dir < 0 ? -1 : 1) + n) % n;
    if (select(WEAPON_ORDER[k])) break;
  }
  return inv.weapon;
}
/** What the attack key does: start an attack, or queue the next combo step. Returns true if it was taken. */
export function attack() {
  if (!canAct()) return false;
  if (S.phase === 'idle') { begin(1); return true; }
  queued = true; return true;
}
/** Training dummies / breakables: {x, z, y (base height, default ground), r (radius), h (height), onHit(dmg, info)}.
 * info = {by: 'player', weapon, lethal, x, z, dx, dz, kb, combo}. Returns the handle (the same object). */
const targets = [];
export function addTarget(t) {
  if (!t) return null;
  if (t.y == null) t.y = groundY(t.x, t.z);
  if (t.r == null) t.r = 0.3; if (t.h == null) t.h = 1.7;
  if (targets.indexOf(t) < 0) targets.push(t);
  return t;
}
export function removeTarget(h) { const k = targets.indexOf(h); if (k >= 0) targets.splice(k, 1); }

// ───────────────────────── save ─────────────────────────
function save() {
  if (G.sandbox) return;
  const owned = []; for (const id of WEAPON_ORDER) if (inv.owned[id] && id !== 'fists') owned.push(id);
  G.store.set('combat', { owned, ammo: inv.ammo.shuriken | 0, weapon: inv.weapon });
}
function load() {
  inv = fresh();
  const s = G.store.get('combat', null);
  if (s && typeof s === 'object') {
    if (Array.isArray(s.owned)) for (const id of s.owned) if (WEAPONS[id]) inv.owned[id] = true;
    inv.ammo.shuriken = clamp(s.ammo | 0, 0, MAX_AMMO);
    if (WEAPONS[s.weapon] && owns(s.weapon) && (s.weapon !== 'shuriken' || inv.ammo.shuriken > 0)) inv.weapon = s.weapon;
  }
  cancel(); syncState();
}
function sandboxKit() { inv = fresh(); inv.owned.bat = true; cancel(); syncState(); }

// ───────────────────────── state ─────────────────────────
function syncState() {
  const w = getWeapon();
  S.weapon = w.id; S.style = w.style; S.armed = w.id !== 'fists';
}
function setPhase(ph, len) { S.phase = ph; phT = 0; phLen = Math.max(0.001, len); S.t = 0; }
function cancel() { setPhase('idle', 0.1); comboN = 0; S.combo = 0; queued = false; struck = false; turnYaw = null; trail.on = false; }

function canAct() {
  const p = G.player;
  if (G.mode !== 'play' || G.modal || !p || p.dead || p.inVehicle || p.riding || p.state !== 'foot') return false;
  try { if (photo.isActive?.()) return false; } catch (_) { /* */ }
  if (document.body && (document.body.classList.contains('photo') || document.body.classList.contains('yk-mapon'))) return false;   // photo mode, full map open
  return true;
}

function begin(n) {
  const w = getWeapon(); curW = w;
  if (w.ammo && !(inv.ammo.shuriken > 0)) { select('fists'); return; }
  comboN = n; S.combo = n; queued = false; struck = false;
  turnYaw = findTurn(w);
  const k = n > 1 ? 0.72 : 1; // chained steps wind up quicker
  setPhase('windup', w.wind * k);
  syncState();
}

// ───────────────────────── input ─────────────────────────
function attackPressed(I) {
  if (I.locked && I.locked()) return I.actHit('punch');
  const pad = I.pad;
  return clickFlag || I.hit('KeyJ') || !!(pad && pad.on && pad.btn && pad.btn[2] && !pad.prev[2]);
}
function hookMouse() {
  const c = G.canvas || (G.renderer && G.renderer.domElement); if (!c) return;
  const locked = () => document.pointerLockElement === c;
  c.addEventListener('mousedown', e => { if (e.button !== 0) return; mouse.down = true; mouse.moved = false; mouse.x = e.clientX; mouse.y = e.clientY; });
  addEventListener('mousemove', e => { if (mouse.down && Math.abs(e.clientX - mouse.x) + Math.abs(e.clientY - mouse.y) > 6) mouse.moved = true; });
  addEventListener('mouseup', e => { if (e.button !== 0 || !mouse.down) return; mouse.down = false; if (!mouse.moved && !locked() && G.mode === 'play') clickFlag = true; });
}

// ───────────────────────── targeting helpers ─────────────────────────
const _pedOut = [], _stOut = [];
function pedOk(q, py) {
  if (!q || q.state === 'gone' || q.dead || q.alive === false && q.state === 'down') return false;
  if (q.arch === 'kid' || q.static && q.arch === 'kid') return false; // children are never hurt
  if (q.role === 'passenger' && q.state === 'gone') return false;
  const qy = q.gy != null ? q.gy : groundY(q.x, q.z);
  return Math.abs(qy - py) < 1.2;
}
function pedList(x, z, r) {
  if (typeof peds.pedsNear === 'function') { try { return peds.pedsNear(x, z, r, _pedOut) || _pedOut; } catch (e) { /* fall through */ } }
  return G.peds;
}
function staticList(x, z, r, y) {
  if (typeof peds.staticsNear === 'function') { try { return peds.staticsNear(x, z, r, y, _stOut) || _stOut; } catch (e) { /* */ } }
  _stOut.length = 0; return _stOut;
}
/** Walls (and room glass) between two points at body height? */
function wallBetween(x0, z0, x1, z1, minH = 1.0) {
  const d = Math.hypot(x1 - x0, z1 - z0); if (d < 0.05) return false;
  const t = segmentHit(x0, z0, x1, z1, minH);
  return t < 1 - Math.min(0.5, 0.12 / d);
}
function sameUpperRoom(x, z, y) {
  const p = G.player, r = p.room; if (!r || !r.upper) return true;
  return x > r.x0 - 0.2 && x < r.x1 + 0.2 && z > r.z0 - 0.2 && z < r.z1 + 0.2 && Math.abs(y - r.y) < 1.5;
}
/** Nearest point of a vehicle's footprint to (x,z) → _vp {x, z, d}. */
const _vp = { x: 0, z: 0, d: 0 };
function vehNearest(v, x, z) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw), dx = x - v.pos.x, dz = z - v.pos.z;
  const lf = dx * s + dz * c, ll = dx * c - dz * s; // forward / left coordinates
  const hl = v.halfL || (v.spec ? v.spec.len / 2 : 2.2), hw = v.halfW || (v.spec ? v.spec.wid / 2 : 0.85);
  const cf = clamp(lf, -hl, hl), cl = clamp(ll, -hw, hw);
  _vp.x = v.pos.x + s * cf + c * cl; _vp.z = v.pos.z + c * cf - s * cl; _vp.d = Math.hypot(x - _vp.x, z - _vp.z);
  return _vp;
}
function vehOk(v) { return v && !v.removed && !v.display && G.vehicles.indexOf(v) >= 0 && v !== G.player.vehicle; }
function isPoliceVeh(v) { return v.driver === 'police' || v.type === 'police' || v.type === 'pbike'; }

/** Yaw to turn toward when a strike starts: nearest person / target in reach (+0.9 m) within ±75° (null = keep). */
function findTurn(w) {
  const p = G.player, px = p.pos.x, pz = p.pos.z, py = p.pos.y;
  let yaw = p.yaw;
  if (w.ammo && G.input && G.input.locked && G.input.locked() && G.camera) { // pointer lock / pad: throw where the camera looks
    const e = G.camera.matrixWorld.elements; const fx = -e[8], fz = -e[10];
    if (fx * fx + fz * fz > 1e-4) yaw = Math.atan2(fx, fz);
  }
  if (w.ammo) return yaw;
  const R = w.reach + 0.9, cosLim = Math.cos(75 * Math.PI / 180), fx = Math.sin(yaw), fz = Math.cos(yaw);
  let best = null, bd = 1e9, bx = 0, bz = 0;
  const consider = (x, z, rad, ref) => {
    const dx = x - px, dz = z - pz, d = Math.hypot(dx, dz) - rad; if (d > R || d >= bd) return;
    const h = Math.hypot(dx, dz); if (h > 0.05 && (dx * fx + dz * fz) / h < cosLim) return;
    if (wallBetween(px, pz, x, z)) return;
    best = ref; bd = d; bx = x; bz = z;
  };
  const list = pedList(px, pz, R + 1);
  for (let k = 0; k < list.length; k++) { const q = list[k]; if (pedOk(q, py)) consider(q.x, q.z, q.r || 0.3, q); }
  for (const t of targets) if (Math.abs(t.y - py) < 1.5 && sameUpperRoom(t.x, t.z, t.y)) consider(t.x, t.z, t.r, t);
  if (!best) return yaw;
  return Math.atan2(bx - px, bz - pz);
}

// ───────────────────────── melee hit resolution ─────────────────────────
const MAXC = 24;
const cands = Array.from({ length: MAXC }, () => ({ kind: '', ref: null, x: 0, z: 0, y: 0, d: 0 }));
let nC = 0;
function pushCand(kind, ref, x, z, y, d) { if (nC >= MAXC) return; const c = cands[nC++]; c.kind = kind; c.ref = ref; c.x = x; c.z = z; c.y = y; c.d = d; }

function strikeMelee(w) {
  const p = G.player, px = p.pos.x, pz = p.pos.z, py = p.pos.y, yaw = p.yaw;
  const fx = Math.sin(yaw), fz = Math.cos(yaw), cosHalf = Math.cos(w.arc * Math.PI / 360);
  const R = w.reach;
  nC = 0;
  const inArc = (dx, dz, d) => { const h = Math.hypot(dx, dz); return h < 0.45 ? (dx * fx + dz * fz) / (h || 1) > -0.3 : (dx * fx + dz * fz) / h >= cosHalf; };
  // walking people
  const list = pedList(px, pz, R + 1);
  for (let k = 0; k < list.length; k++) {
    const q = list[k]; if (!pedOk(q, py) || q.state === 'down' && typeof peds.damagePed !== 'function') continue;
    const dx = q.x - px, dz = q.z - pz, d = Math.hypot(dx, dz) - (q.r || 0.3);
    if (d > R || !inArc(dx, dz, d) || wallBetween(px, pz, q.x, q.z)) continue;
    pushCand('ped', q, q.x, q.z, q.gy != null ? q.gy : py, d);
  }
  // static people (clerks, customers): never killed, peds.js decides what a hit does
  if (typeof peds.damageStatic === 'function') {
    const sl = staticList(px, pz, R + 1, py);
    for (let k = 0; k < sl.length; k++) {
      const q = sl[k]; if (!q || q.state === 'gone' || q.arch === 'kid') continue;
      const qy = q.gy != null ? q.gy : py; if (Math.abs(qy - py) > 1.2) continue;
      const dx = q.x - px, dz = q.z - pz, d = Math.hypot(dx, dz) - 0.3;
      if (d > R || !inArc(dx, dz, d) || wallBetween(px, pz, q.x, q.z) || !sameUpperRoom(q.x, q.z, qy)) continue;
      pushCand('static', q, q.x, q.z, qy, d);
    }
  }
  // own targets (dummies, breakables)
  for (const t of targets) {
    if (py + 1.7 < t.y || py > t.y + t.h) continue;
    const dx = t.x - px, dz = t.z - pz, d = Math.hypot(dx, dz) - t.r;
    if (d > R || !inArc(dx, dz, d) || wallBetween(px, pz, t.x, t.z) || !sameUpperRoom(t.x, t.z, t.y)) continue;
    pushCand('dummy', t, t.x, t.z, t.y, d);
  }
  // vehicles (police vehicles count as 'police')
  for (const v of G.vehicles) {
    if (!vehOk(v)) continue;
    const dx0 = v.pos.x - px, dz0 = v.pos.z - pz; if (dx0 * dx0 + dz0 * dz0 > (R + (v.radius || 3)) ** 2) continue;
    if (Math.abs((v.pos.y || 0) - py) > 1.5) continue;
    const n = vehNearest(v, px, pz); if (n.d > R) continue;
    if (!inArc(n.x - px, n.z - pz, n.d) || wallBetween(px, pz, n.x, n.z)) continue;
    pushCand(isPoliceVeh(v) ? 'police' : 'vehicle', v, n.x, n.z, v.pos.y || 0, n.d);
  }
  if (!nC) return 0;
  // nearest first (insertion sort, tiny n)
  for (let i = 1; i < nC; i++) { const c = cands[i]; let j = i - 1; while (j >= 0 && cands[j].d > c.d) { cands[j + 1] = cands[j]; j--; } cands[j + 1] = c; }
  const step = comboN - 1, dmgK = (w.mul[step] || 1) * (w.id === 'fists' ? clamp(G.player.punchK || 1, 1, 1.3) : 1);
  const kb = w.kb * (w.kbm[step] || 1);
  let n = 0;
  for (let i = 0; i < nC && n < w.hits; i++) {
    const c = cands[i];
    if (applyHit(w, c.kind, c.ref, c.x, c.z, c.y, Math.round(w.dmg * dmgK), kb, px, pz)) n++;
  }
  return n;
}

const _info = { by: 'player', weapon: 'fists', lethal: false, dx: 0, dz: 0, kb: 0, x: 0, z: 0, combo: 0 };
/** Apply one hit; (sx, sz) = where it came from. Returns true when something was hit. */
function applyHit(w, kind, ref, x, z, y, dmg, kb, sx, sz) {
  let ux = x - sx, uz = z - sz; const ul = Math.hypot(ux, uz) || 1; ux /= ul; uz /= ul;
  _info.by = 'player'; _info.weapon = w.id; _info.lethal = !!w.lethal; _info.dx = ux; _info.dz = uz; _info.kb = kb;
  _info.x = x; _info.z = z; _info.combo = comboN;
  let lethal = false, hy = y + 1.2, ok = true;
  try {
    if (kind === 'ped') {
      if (typeof peds.damagePed === 'function') { const r = peds.damagePed(ref, dmg, _info); lethal = !!(r && r.dead); }
      else if (typeof peds.hitPed === 'function') { // round-2 API: punch = stagger (2nd = down); anything else = knock-down
        if (w.id === 'fists') peds.hitPed(ref, ux * kb * 1.3, uz * kb * 1.3, 'punch');
        else { const m = w.lethal ? 9 : Math.min(kb, 7.5); peds.hitPed(ref, ux * m, uz * m, w.id); lethal = !!w.lethal; }
      }
      hy = y + (w.style === 'swing' && comboN === 3 ? 1.5 : 1.25);
    } else if (kind === 'static') {
      peds.damageStatic(ref, dmg, _info); hy = y + 1.2;
    } else if (kind === 'dummy') {
      if (ref.onHit) ref.onHit(dmg, _info); hy = ref.y + Math.min(1.25, ref.h * 0.7);
    } else { // vehicle / police vehicle
      if (typeof vehicles.hitVehicle === 'function') vehicles.hitVehicle(ref, dmg, _info);
      else if (ref.damage) ref.damage(dmg * (w.car || 0.2));
      hy = y + Math.min(1.0, (ref.spec && ref.spec.hgt || 1.4) * 0.65);
    }
  } catch (e) { console.error('[combat.hit]', e); ok = false; }
  if (!ok) return false;
  // feel: flash + dust where it landed, hit-stop, camera nudge, rumble
  const fxX = x - ux * (kind === 'vehicle' || kind === 'police' ? 0.02 : 0.22), fxZ = z - uz * (kind === 'vehicle' || kind === 'police' ? 0.02 : 0.22);
  impact(fxX, hy, fxZ, w.id === 'katana' ? 1.15 : w.id === 'fists' ? 0.7 : 1, kind === 'vehicle' || kind === 'police');
  if (w.style !== 'throw') { hitStop(w.stop * (comboN === w.combo && w.combo > 1 ? 1.2 : 1)); nudge(ux, uz, w.id === 'fists' ? 0.018 : w.id === 'bat' ? 0.038 : 0.028); }
  try { G.input && G.input.rumble && G.input.rumble(w.id === 'fists' ? 40 : 60, w.id === 'bat' ? 0.45 : 0.25, 0.3); } catch (_) { /* */ }
  G.emit('hit', { weapon: w.id, target: kind, x, y: hy, z, dmg, lethal,
    ped: kind === 'ped' || kind === 'static' ? ref : null, vehicle: kind === 'vehicle' || kind === 'police' ? ref : null });
  chainHits++;
  return true;
}

function hitStop(sec) {
  if (!(sec > 0)) return;
  if (G.timeScale === 1 || G.timeScale === HS_K) { G.timeScale = HS_K; hsT = Math.max(hsT, sec); }
}
function nudge(ux, uz, amp) { camDirX = ux; camDirZ = uz; camAmp = Math.max(camAmp, amp); camShake = Math.max(camShake, amp * 0.4); }
function applyCam() {
  if (!G.camera || camAmp < 0.002) return;
  const j = (Math.random() - 0.5) * camShake;
  camOff.set(camDirX * camAmp + j, (Math.random() - 0.5) * camShake * 0.6, camDirZ * camAmp - j);
  G.camera.position.add(camOff); G.camera.updateMatrixWorld(); camApplied = true;
}

// ───────────────────────── geometry helpers ─────────────────────────
/** Swept solid along +Y. fn(t, o) fills o = {x, y, z, rx, rz} (centre + half sizes) for t in 0..1; prof = unit profile
 * [[px, pz] …] (closed loop); col(t, k) → hex colour. Ends are capped. Returns an indexed geometry (position, normal, uv, color). */
function sweep(N, prof, fn, col) {
  const K = prof.length, pos = [], uv = [], cl = [], idx = [], o = { x: 0, y: 0, z: 0, rx: 0, rz: 0 }, cc = new THREE.Color();
  for (let i = 0; i <= N; i++) {
    const t = i / N; fn(t, o);
    for (let k = 0; k < K; k++) {
      pos.push(o.x + prof[k][0] * o.rx, o.y, o.z + prof[k][1] * o.rz); uv.push(k / K, t);
      cc.set(col(t, k)); cl.push(cc.r, cc.g, cc.b);
    }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) {
    const a = i * K + k, b = i * K + (k + 1) % K, c2 = a + K, d = b + K;
    idx.push(a, c2, b, b, c2, d);
  }
  // caps
  for (const end of [0, N]) {
    fn(end / N, o); const ci = pos.length / 3; pos.push(o.x, o.y, o.z); uv.push(0.5, end / N);
    cc.set(col(end / N, 0)); cl.push(cc.r, cc.g, cc.b);
    for (let k = 0; k < K; k++) { const a = end * K + k, b = end * K + (k + 1) % K; if (end === 0) idx.push(ci, b, a); else idx.push(ci, a, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const circ = n => Array.from({ length: n }, (_, k) => [Math.cos(k / n * Math.PI * 2), Math.sin(k / n * Math.PI * 2)]);
function prep(g, color) { // a stock (indexed) geometry made mergeable with sweep(): add the colour attribute
  tint(g, color); return g;
}

// ───────────────────────── weapon models (built once) ─────────────────────────
// All models are laid along +Y in their own frame: the grip point (where the fist closes) is at the origin, the business
// end toward +Y, the cutting edge (katana) toward +Z. `mount` turns that frame to the hand anchor's axes (see attachHeld).
const models = {};
let mount = null, woodMat = null, steelMat = null, edgeMat = null;
function woodTexture() {
  return canvasTex(64, 256, (c, w, h) => {
    c.fillStyle = '#efe2c8'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 46; i++) {
      const x0 = Math.random() * w, a = 0.08 + Math.random() * 0.22, wv = 1 + Math.random() * 3, ph = Math.random() * 6;
      c.strokeStyle = `rgba(${120 + (Math.random() * 30 | 0)},${84 + (Math.random() * 20 | 0)},${46},${a})`;
      c.lineWidth = 0.6 + Math.random() * 1.6; c.beginPath();
      for (let y = 0; y <= h; y += 8) { const x = x0 + Math.sin(y / 40 + ph) * wv; if (y) c.lineTo(x, y); else c.moveTo(x, y); }
      c.stroke();
    }
  }, { aniso: 4 });
}
function buildModels() {
  woodMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: woodTexture(), vertexColors: true, roughness: 0.58, metalness: 0, emissive: 0x24180c, emissiveIntensity: 1 });
  steelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.28, metalness: 0.72, emissive: 0x0a0c10, emissiveIntensity: 1 });
  edgeMat = new THREE.MeshBasicMaterial({ color: 0xe8f4ff });
  const C8 = circ(8), C10 = circ(10);

  // bat: ash barrel, black grip tape, knob
  {
    const R = t => { const y = -0.09 + t * 0.86; return y < -0.075 ? 0.027 : y < -0.06 ? 0.016 : y < 0.2 ? 0.0128 : y < 0.66 ? 0.0128 + (y - 0.2) / 0.46 * 0.0205 : y < 0.74 ? 0.0333 : 0.0333 - (y - 0.74) / 0.03 * 0.012; };
    const g = sweep(22, C10, (t, o) => { o.x = 0; o.z = 0; o.y = -0.09 + t * 0.86; o.rx = o.rz = Math.max(0.006, R(t)); },
      t => { const y = -0.09 + t * 0.86; return y > -0.065 && y < 0.19 ? 0x2a2622 : y < -0.065 ? 0x8a6a44 : 0xd9b98a; });
    const grp = new THREE.Group(); const m = new THREE.Mesh(g, woodMat); grp.add(m); models.bat = grp;
    models.bat.userData.tip = 0.76;
  }
  // bokken: oak, slight curve, black plastic tsuba
  {
    const prof = [[1, 0], [0.55, 0.95], [-0.6, 0.9], [-1, 0], [-0.6, -0.9], [0.55, -0.95]].map(([a, b]) => [b, a]); // oval, edge +Z
    const blade = sweep(20, prof, (t, o) => {
      const y = -0.07 + t * 1.04; o.y = y; o.x = 0;
      const u = clamp((y - 0.2) / 0.77, 0, 1); o.z = -0.03 * u * u; // tip curves back
      const tipK = y > 0.9 ? Math.max(0.15, 1 - (y - 0.9) / 0.07 * 0.85) : 1;
      o.rx = (y < 0.2 ? 0.0135 : 0.0115) * tipK; o.rz = (y < 0.2 ? 0.0165 : 0.0175 - u * 0.004) * tipK;
    }, t => { const y = -0.07 + t * 1.04; return y < 0.18 ? 0x6b4a2c : 0xa87a4c; });
    const tsuba = prep(place(new THREE.CylinderGeometry(0.042, 0.042, 0.012, 14), 0, 0.195, 0), 0x141414);
    const g = mergeGeos([blade, tsuba]);
    const grp = new THREE.Group(); grp.add(new THREE.Mesh(g, woodMat)); models.bokken = grp;
    grp.userData.tip = 0.97;
  }
  // katana: navy wrapped grip (diamond hint), iron tsuba with brass rim, brass habaki, curved steel blade, bright edge line
  {
    const handle = sweep(12, circ(6).map(([a, b]) => [a, b * 1.25]), (t, o) => { o.y = -0.05 + t * 0.29; o.x = 0; o.z = 0; o.rx = 0.0125; o.rz = 0.0125; },
      (t, k) => (t < 0.05 ? 0x8a7a50 : ((Math.round(t * 12) + k) & 1) ? 0x1b2340 : 0xd8d2c0));
    const tsuba = prep(place(new THREE.CylinderGeometry(0.038, 0.038, 0.007, 16), 0, 0.245, 0), 0x2a2522);
    tsuba.scale(1, 1, 1.15);
    const rim = prep(place(new THREE.CylinderGeometry(0.0395, 0.0395, 0.004, 16), 0, 0.245, 0), 0xb8964a); rim.scale(1, 1, 1.15);
    const habaki = prep(place(new THREE.BoxGeometry(0.010, 0.026, 0.032), 0, 0.262, 0), 0xc9a24e);
    const prof = [[0, 1], [1, 0.25], [0.85, -0.85], [0, -1], [-0.85, -0.85], [-1, 0.25]]; // lens, edge at +Z
    const L0 = 0.25, L = 0.72;
    const bladeAt = (t, o) => {
      const y = L0 + t * L; o.y = y; o.x = 0;
      o.z = -0.035 * t * t;                                    // sori: the tip curves back (edge stays convex)
      const tipK = t > 0.93 ? Math.max(0.05, 1 - (t - 0.93) / 0.07 * 0.95) : 1;
      o.rx = 0.0036 * (1 - 0.3 * t) * tipK; o.rz = (0.0155 - 0.004 * t) * tipK;
    };
    const blade = sweep(24, prof, bladeAt, (t, k) => (k === 0 ? 0xf2f6fa : k === 1 || k === 5 ? 0xc9ced6 : 0x8e949c));
    const g = mergeGeos([handle, tsuba, rim, habaki, blade]);
    const grp = new THREE.Group(); grp.add(new THREE.Mesh(g, steelMat));
    // edge line (hamon): a thin bright strip on both faces near the edge
    const ep = [], o = { x: 0, y: 0, z: 0, rx: 0, rz: 0 }, N = 24;
    for (let i = 0; i <= N; i++) {
      bladeAt(i / N, o);
      for (const s of [1, -1]) { ep.push(s * o.rx * 0.55 + s * 0.0004, o.y, o.z + o.rz * 0.97, s * o.rx * 0.8 + s * 0.0004, o.y, o.z + o.rz * 0.62); }
    }
    const ei = [];
    for (let i = 0; i < N; i++) for (let s = 0; s < 2; s++) { const a = i * 4 + s * 2, b = a + 1, c2 = a + 4, d = b + 4; ei.push(a, b, c2, b, d, c2); }
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(ep, 3)); eg.setIndex(ei);
    const edge = new THREE.Mesh(eg, edgeMat); edgeMat.side = THREE.DoubleSide; grp.add(edge);
    models.katana = grp; grp.userData.tip = 0.97;
  }
  // shuriken: four-point star with a centre hole, dark steel with bright points
  models.shurikenGeo = shurikenGeo();
  { const grp = new THREE.Group(); const m = new THREE.Mesh(models.shurikenGeo, steelMat); m.position.set(0, 0.03, 0.02); m.rotation.x = Math.PI / 2; grp.add(m); models.shuriken = grp; grp.userData.tip = 0.06; }

  mount = new THREE.Group(); mount.name = 'combat:held';
  for (const id of ['bat', 'bokken', 'katana', 'shuriken']) {
    const m = models[id]; m.visible = false; m.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.userData.noMirror = true; o.frustumCulled = false; } });
    mount.add(m);
  }
  mount.visible = false;
}
function shurikenGeo() {
  const sh = new THREE.Shape(), Ro = 0.056, Ri = 0.015;
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2 + Math.PI / 4, r = k & 1 ? Ri : Ro;
    const x = Math.cos(a) * r, y = Math.sin(a) * r; if (k) sh.lineTo(x, y); else sh.moveTo(x, y);
  }
  sh.closePath();
  const hole = new THREE.Path(); hole.absarc(0, 0, 0.0065, 0, Math.PI * 2, true); sh.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.0028, bevelEnabled: true, bevelThickness: 0.0009, bevelSize: 0.0012, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -0.0014); g.rotateX(-Math.PI / 2); // flat in XZ, normal +Y
  const p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)), k = clamp((r - 0.02) / 0.036, 0, 1), v = 0.28 + 0.62 * k * k;
    a[i * 3] = v; a[i * 3 + 1] = v * 1.02; a[i * 3 + 2] = v * 1.06;
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

// held weapon: parent the mount to the player's hand anchor when it exists
let anchorRef = null;
const HELD = ['bat', 'bokken', 'katana', 'shuriken'];
function attachHeld() {
  let a = null;
  try { a = typeof player.handAnchor === 'function' ? player.handAnchor() : null; } catch (_) { a = null; }
  if (a !== anchorRef) {
    if (mount.parent) mount.parent.remove(mount);
    anchorRef = a; if (a) a.add(mount);
  }
  const p = G.player;
  const show = !!a && S.armed && p && !p.inVehicle && !p.riding && p.state !== 'enter' && !p.dead;
  const id = S.weapon;
  for (let i = 0; i < HELD.length; i++) models[HELD[i]].visible = show && HELD[i] === id;
  if (show && id === 'shuriken') models.shuriken.visible = !(S.phase === 'strike' || S.phase === 'recover' && S.t < 0.6) && inv.ammo.shuriken > 0;
  mount.visible = show;
}

// ───────────────────────── swing trail (analytic arc, one draw call) ─────────────────────────
const TN = 18;
const trail = { on: false, mesh: null, pos: null, col: null, a0: 0, a1: 0, y0: 0, y1: 0, head: 0, fade: 0, r0: 0.45, r1: 1.6, cr: 1, cg: 1, cb: 1 };
function buildTrail() {
  const g = new THREE.BufferGeometry();
  trail.pos = new Float32Array((TN + 1) * 2 * 3); trail.col = new Float32Array((TN + 1) * 2 * 3);
  g.setAttribute('position', new THREE.BufferAttribute(trail.pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(trail.col, 3).setUsage(THREE.DynamicDrawUsage));
  const idx = []; for (let i = 0; i < TN; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  m.frustumCulled = false; m.layers.set(LAYER.FX); m.renderOrder = 5; m.visible = false; m.userData.noMirror = true;
  trail.mesh = m; G.scene.add(m);
}
/** Set up the arc for this strike: angles (+ = to the player's left), heights. */
function trailSetup(w) {
  const step = comboN; let a0, a1, y0, y1;
  const half = w.arc * Math.PI / 360;
  if (w.id === 'bat') { const back = step === 2; a0 = back ? half : -half; a1 = -a0; y0 = 1.25; y1 = 1.05; }
  else if (w.id === 'bokken') {
    if (step === 3) { a0 = -0.25; a1 = 0.2; y0 = 2.0; y1 = 0.55; } // overhead finisher
    else { const back = step === 2; a0 = back ? half : -half; a1 = -a0; y0 = back ? 1.0 : 1.5; y1 = back ? 1.45 : 0.95; }
  } else { const back = step === 2; a0 = back ? half * 1.05 : -half * 1.05; a1 = -a0; y0 = back ? 0.85 : 1.75; y1 = back ? 1.6 : 0.8; } // katana diagonals
  trail.a0 = a0; trail.a1 = a1; trail.y0 = y0; trail.y1 = y1; trail.head = 0; trail.fade = 1; trail.on = true;
  // a band where the blade travels (arm ≈ 0.55 m + weapon length), not a fan from the chest
  trail.r1 = Math.min(w.reach * 0.92, 0.55 + (w.id === 'bat' ? 0.84 : 0.98)); trail.r0 = trail.r1 - (w.id === 'katana' ? 0.36 : 0.3);
  if (w.id === 'katana') { trail.cr = 0.75; trail.cg = 0.88; trail.cb = 1.25; } else { trail.cr = 0.95; trail.cg = 0.88; trail.cb = 0.74; }
}
function updateTrail(dt) {
  const m = trail.mesh; if (!m) return;
  const w = curW;
  if (!trail.on || w.style === 'punch' || w.style === 'throw') { m.visible = false; return; }
  if (S.phase === 'strike') trail.head = smooth01(S.t);
  else if (S.phase === 'recover') { trail.head = 1; trail.fade = Math.max(0, trail.fade - dt / 0.16); }
  else if (S.phase === 'windup') { m.visible = false; return; }
  else trail.fade = 0;
  if (trail.fade <= 0.01) { m.visible = false; trail.on = false; return; }
  const p = G.player, yaw = p.yaw, px = p.pos.x, pz = p.pos.z, py = p.pos.y;
  const tail = Math.max(0, trail.head - 0.85); // the ribbon spans the last 85 % of the sweep
  const P = trail.pos, C = trail.col, night = 0.55 + 0.45 * (G.env.night || 0);
  for (let i = 0; i <= TN; i++) {
    const s = tail + (trail.head - tail) * (i / TN);                  // 0 = start of the sweep … 1 = end
    const a = yaw + trail.a0 + (trail.a1 - trail.a0) * s, sx = Math.sin(a), sz = Math.cos(a);
    const y = py + trail.y0 + (trail.y1 - trail.y0) * s;
    const k = i * 6;
    P[k] = px + sx * trail.r0; P[k + 1] = y - 0.08; P[k + 2] = pz + sz * trail.r0;
    P[k + 3] = px + sx * trail.r1; P[k + 4] = y; P[k + 5] = pz + sz * trail.r1;
    const al = Math.pow(i / TN, 2) * trail.fade * 0.3 * night;
    C[k] = 0; C[k + 1] = 0; C[k + 2] = 0;
    C[k + 3] = trail.cr * al; C[k + 4] = trail.cg * al; C[k + 5] = trail.cb * al;
  }
  m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.color.needsUpdate = true;
  m.visible = true;
}
const smooth01 = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// ───────────────────────── impact flash + dust (pooled Points) ─────────────────────────
const NFL = 8, NDU = 48;
const fx = { fl: null, du: null, flT: new Float32Array(NFL), duT: new Float32Array(NDU), duV: new Float32Array(NDU * 3), flS: new Float32Array(NFL), flK: 0, duK: 0, any: false };
const PT_VS = `attribute float size; attribute float alpha; varying float vA; varying vec3 vC; uniform float uScale;
void main(){ vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * uScale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`;
const PT_FS = `uniform sampler2D map; varying float vA; varying vec3 vC;
void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.rgb, t.a * vA); if (gl_FragColor.a < 0.004) discard; }`;
function makePoints(n, tex, blending) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({ uniforms: { map: { value: tex }, uScale: { value: 600 } }, vertexShader: PT_VS, fragmentShader: PT_FS,
    vertexColors: true, transparent: true, depthWrite: false, blending });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.layers.set(LAYER.FX); pts.visible = false; pts.renderOrder = 6;
  pts.userData.noMirror = true;
  G.scene.add(pts); return pts;
}
function buildFx() {
  const flashTex = canvasTex(64, 64, (c, w, h) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,0.85)'); g.addColorStop(0.45, 'rgba(255,250,235,0.18)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.globalCompositeOperation = 'lighter';
    for (const [ax, ay, len, wd] of [[1, 0, 31, 2.2], [0, 1, 31, 2.2], [0.707, 0.707, 18, 1.4], [0.707, -0.707, 18, 1.4]]) {
      const gr = c.createLinearGradient(32 - ax * len, 32 - ay * len, 32 + ax * len, 32 + ay * len);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      c.strokeStyle = gr; c.lineWidth = wd; c.beginPath(); c.moveTo(32 - ax * len, 32 - ay * len); c.lineTo(32 + ax * len, 32 + ay * len); c.stroke();
    }
  }, { mip: false });
  const dustTex = canvasTex(32, 32, (c, w, h) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.75)'); g.addColorStop(0.5, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }, { mip: false });
  fx.fl = makePoints(NFL, flashTex, THREE.AdditiveBlending);
  fx.du = makePoints(NDU, dustTex, THREE.NormalBlending);
}
function impact(x, y, z, k = 1, metal = false) {
  if (!fx.fl) return;
  const i = fx.flK; fx.flK = (fx.flK + 1) % NFL;
  const P = fx.fl.geometry.attributes.position.array; P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
  fx.flT[i] = 0.0001; fx.flS[i] = (metal ? 0.4 : 0.5) * k;
  const Cf = fx.fl.geometry.attributes.color.array; Cf[i * 3] = 1.25; Cf[i * 3 + 1] = metal ? 1.15 : 1.2; Cf[i * 3 + 2] = metal ? 0.95 : 1.1;
  const nd = G.quality.level === 'low' ? 3 : metal ? 4 : 5;
  const D = fx.du.geometry.attributes.position.array, Cd = fx.du.geometry.attributes.color.array;
  const lit = 0.32 + 0.25 * (1 - (G.env.night || 0));
  for (let n = 0; n < nd; n++) {
    const j = fx.duK; fx.duK = (fx.duK + 1) % NDU;
    D[j * 3] = x + (Math.random() - 0.5) * 0.12; D[j * 3 + 1] = y + (Math.random() - 0.5) * 0.25; D[j * 3 + 2] = z + (Math.random() - 0.5) * 0.12;
    const a = Math.random() * Math.PI * 2, sp = 0.35 + Math.random() * 0.7;
    fx.duV[j * 3] = Math.cos(a) * sp; fx.duV[j * 3 + 1] = 0.2 + Math.random() * 0.7; fx.duV[j * 3 + 2] = Math.sin(a) * sp;
    fx.duT[j] = 0.0001;
    const g = metal ? lit * 1.4 : lit; Cd[j * 3] = g * 1.05; Cd[j * 3 + 1] = g; Cd[j * 3 + 2] = g * 0.92;
  }
  fx.any = true;
}
const FL_LIFE = 0.09, DU_LIFE = 0.65;
function updateFx(dt) {
  if (!fx.any) return;
  let live = false;
  const fg = fx.fl.geometry, Sf = fg.attributes.size.array, Af = fg.attributes.alpha.array;
  for (let i = 0; i < NFL; i++) {
    if (fx.flT[i] <= 0) { Af[i] = 0; continue; }
    fx.flT[i] += dt; const u = fx.flT[i] / FL_LIFE;
    if (u >= 1) { fx.flT[i] = 0; Af[i] = 0; Sf[i] = 0; continue; }
    live = true; Sf[i] = fx.flS[i] * (0.6 + 0.5 * u); Af[i] = 1 - u * u;
  }
  fg.attributes.size.needsUpdate = true; fg.attributes.alpha.needsUpdate = true; fg.attributes.position.needsUpdate = true; fg.attributes.color.needsUpdate = true;
  const dg = fx.du.geometry, Pd = dg.attributes.position.array, Sd = dg.attributes.size.array, Ad = dg.attributes.alpha.array;
  let dl = false;
  for (let j = 0; j < NDU; j++) {
    if (fx.duT[j] <= 0) { Ad[j] = 0; continue; }
    fx.duT[j] += dt; const u = fx.duT[j] / DU_LIFE;
    if (u >= 1) { fx.duT[j] = 0; Ad[j] = 0; continue; }
    dl = true;
    const dr = Math.exp(-3.2 * dt);
    fx.duV[j * 3] *= dr; fx.duV[j * 3 + 2] *= dr; fx.duV[j * 3 + 1] = fx.duV[j * 3 + 1] * dr - 0.35 * dt;
    Pd[j * 3] += fx.duV[j * 3] * dt; Pd[j * 3 + 1] += fx.duV[j * 3 + 1] * dt; Pd[j * 3 + 2] += fx.duV[j * 3 + 2] * dt;
    Sd[j] = 0.16 + 0.42 * u; Ad[j] = 0.42 * (1 - u) * Math.min(1, u * 8);
  }
  dg.attributes.position.needsUpdate = true; dg.attributes.size.needsUpdate = true; dg.attributes.alpha.needsUpdate = true; dg.attributes.color.needsUpdate = true;
  fx.fl.visible = live; fx.du.visible = dl; fx.any = live || dl;
}

// ───────────────────────── shuriken projectiles (one InstancedMesh) ─────────────────────────
const NP = 24, SPEED = 36, GRAV = 5.5, STICK_T = 4, FLY_MAX = 1.6;
const pr = { mesh: null, st: new Uint8Array(NP), p: new Float32Array(NP * 3), v: new Float32Array(NP * 3), t: new Float32Array(NP),
  spin: new Float32Array(NP), yaw: new Float32Array(NP), tilt: new Float32Array(NP), room: new Array(NP).fill(null), live: 0, dirty: false };
const _m4 = new THREE.Matrix4(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e1 = new THREE.Euler(), _p1 = new THREE.Vector3(), _s1 = new THREE.Vector3(), _v1 = new THREE.Vector3();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
function buildProjectiles() {
  const m = new THREE.InstancedMesh(models.shurikenGeo, steelMat, NP);
  for (let i = 0; i < NP; i++) m.setMatrixAt(i, ZERO_M);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = false; m.visible = false;
  m.userData.noMirror = true; pr.mesh = m; G.scene.add(m);
}
function throwShuriken(w) {
  if (!(inv.ammo.shuriken > 0) || !pr.mesh) return;
  inv.ammo.shuriken--; save();
  const p = G.player, yaw = p.yaw, fxv = Math.sin(yaw), fzv = Math.cos(yaw);
  let ox = p.pos.x + fxv * 0.42 - fzv * 0.12, oz = p.pos.z + fzv * 0.42 + fxv * 0.12, oy = p.pos.y + 1.38;
  if (anchorRef && mount.visible) { anchorRef.getWorldPosition(_v1); if (Math.hypot(_v1.x - p.pos.x, _v1.z - p.pos.z) < 1) { ox = _v1.x + fxv * 0.15; oy = _v1.y; oz = _v1.z + fzv * 0.15; } }
  if (wallBetween(p.pos.x, p.pos.z, ox, oz, 0.4)) { ox = p.pos.x + fxv * 0.1; oz = p.pos.z + fzv * 0.1; }
  // auto-aim: nearest person / target / vehicle within the cone with a clear line
  const cosC = Math.cos(w.cone * Math.PI / 180), R = w.reach;
  let best = null, bd = 1e9, ax = 0, ay = 0, az = 0;
  const consider = (x, y, z, ref) => {
    const dx = x - ox, dz = z - oz, d = Math.hypot(dx, dz); if (d > R || d < 0.3 || d >= bd) return;
    if ((dx * fxv + dz * fzv) / d < cosC) return;
    if (wallBetween(ox, oz, x, z, Math.max(0.4, Math.min(oy, y) - groundY(x, z) - 0.1))) return;
    if (!sameUpperRoom(x, z, y - 1)) return;
    best = ref; bd = d; ax = x; ay = y; az = z;
  };
  const list = pedList(p.pos.x, p.pos.z, R + 1);
  for (let k = 0; k < list.length; k++) { const q = list[k]; if (!q || q.state === 'gone' || q.dead || q.arch === 'kid' || q.state === 'down') continue; consider(q.x, (q.gy != null ? q.gy : groundY(q.x, q.z)) + 1.2, q.z, q); }
  for (const t of targets) consider(t.x, t.y + Math.min(1.2, t.h * 0.65), t.z, t);
  let vx, vy, vz;
  if (best) {
    const dx = ax - ox, dy = ay - oy, dz = az - oz, d = Math.hypot(dx, dz), tt = d / SPEED;
    vx = dx / tt; vz = dz / tt; vy = dy / tt + 0.5 * GRAV * tt;
    p.yaw = Math.atan2(dx, dz);
  } else { vx = fxv * SPEED; vz = fzv * SPEED; vy = 1.1; }
  // slot: a free one, else the oldest stuck one
  let i = -1, old = -1, ot = -1;
  for (let k = 0; k < NP; k++) { if (pr.st[k] === 0) { i = k; break; } if (pr.st[k] === 2 && pr.t[k] > ot) { ot = pr.t[k]; old = k; } }
  if (i < 0) i = old >= 0 ? old : 0;
  pr.st[i] = 1; pr.t[i] = 0; pr.p[i * 3] = ox; pr.p[i * 3 + 1] = oy; pr.p[i * 3 + 2] = oz;
  pr.v[i * 3] = vx; pr.v[i * 3 + 1] = vy; pr.v[i * 3 + 2] = vz; pr.spin[i] = Math.random() * 6; pr.yaw[i] = Math.atan2(vx, vz);
  pr.tilt[i] = 0.12 + Math.random() * 0.1;
  pr.room[i] = p.room && p.room.upper ? p.room : null;
  pr.mesh.visible = true; pr.dirty = true;
  if (!(inv.ammo.shuriken > 0)) queued = false;
}
/** Does the segment (x0,y0,z0)→(x1,y1,z1) touch a person / target / vehicle? → first hit kind in _ph. */
const _ph = { kind: '', ref: null, t: 1, x: 0, y: 0, z: 0 };
function projectileHit(x0, y0, z0, x1, y1, z1) {
  _ph.kind = ''; _ph.ref = null; _ph.t = 1;
  const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1e-9;
  const test = (cx, cz, r, yb, yt, kind, ref) => {
    let t = ((cx - x0) * dx + (cz - z0) * dz) / L2; t = clamp(t, 0, 1);
    if (t >= _ph.t) return;
    const qx = x0 + dx * t - cx, qz = z0 + dz * t - cz; if (qx * qx + qz * qz > r * r) return;
    const y = y0 + (y1 - y0) * t; if (y < yb || y > yt) return;
    _ph.kind = kind; _ph.ref = ref; _ph.t = t; _ph.x = x0 + dx * t; _ph.y = y; _ph.z = z0 + dz * t;
  };
  const list = pedList((x0 + x1) / 2, (z0 + z1) / 2, Math.sqrt(L2) / 2 + 1.5);
  for (let k = 0; k < list.length; k++) {
    const q = list[k]; if (!q || q.state === 'gone' || q.dead || q.arch === 'kid' || q.state === 'down') continue;
    const gy = q.gy != null ? q.gy : groundY(q.x, q.z); test(q.x, q.z, 0.34, gy + 0.1, gy + 1.78, 'ped', q);
  }
  if (typeof peds.damageStatic === 'function') {
    const sl = staticList(x1, z1, 2, y1);
    for (let k = 0; k < sl.length; k++) { const q = sl[k]; if (!q || q.state === 'gone' || q.arch === 'kid') continue; const gy = q.gy != null ? q.gy : CURB; test(q.x, q.z, 0.32, gy + 0.1, gy + 1.75, 'static', q); }
  }
  for (const t of targets) test(t.x, t.z, t.r, t.y, t.y + t.h, 'dummy', t);
  for (const v of G.vehicles) {
    if (!vehOk(v)) continue;
    const ddx = v.pos.x - x1, ddz = v.pos.z - z1; if (ddx * ddx + ddz * ddz > (v.radius || 3) ** 2 + 4) continue;
    const h = v.spec && v.spec.hgt || 1.4;
    for (let s = 1; s <= 3; s++) { // sample the segment against the footprint
      const f = s / 3, px = x0 + dx * f, pz = z0 + dz * f, py = y0 + (y1 - y0) * f;
      if (f >= _ph.t) break;
      if (vehNearest(v, px, pz).d < 0.02 && py < (v.pos.y || 0) + h && py > (v.pos.y || 0) + 0.15) { _ph.kind = isPoliceVeh(v) ? 'police' : 'vehicle'; _ph.ref = v; _ph.t = f; _ph.x = px; _ph.y = py; _ph.z = pz; break; }
    }
  }
  return _ph.kind;
}
const STUCK_EVT = { x: 0, z: 0, stuck: true };
function stick(i, x, y, z, ground) {
  pr.st[i] = 2; pr.t[i] = 0; pr.p[i * 3] = x; pr.p[i * 3 + 1] = y; pr.p[i * 3 + 2] = z;
  STUCK_EVT.x = x; STUCK_EVT.z = z; G.emit('shuriken', STUCK_EVT);   // audio.js plays the stick sound
  pr.tilt[i] = ground ? 0.9 + Math.random() * 0.3 : pr.tilt[i] + (Math.random() - 0.5) * 0.5;
  impact(x, y, z, 0.35, true);
}
function updateProjectiles(dt) {
  if (!pr.mesh || !pr.mesh.visible) return;
  let live = 0;
  const w = WEAPONS.shuriken;
  for (let i = 0; i < NP; i++) {
    const st = pr.st[i]; if (!st) continue;
    live++;
    pr.t[i] += dt;
    if (st === 1) {
      const x0 = pr.p[i * 3], y0 = pr.p[i * 3 + 1], z0 = pr.p[i * 3 + 2];
      pr.v[i * 3 + 1] -= GRAV * dt;
      let x1 = x0 + pr.v[i * 3] * dt, y1 = y0 + pr.v[i * 3 + 1] * dt, z1 = z0 + pr.v[i * 3 + 2] * dt;
      pr.spin[i] += dt * 38;
      const sp = Math.hypot(pr.v[i * 3], pr.v[i * 3 + 2]) || 1, nx = pr.v[i * 3] / sp, nz = pr.v[i * 3 + 2] / sp;
      // walls / room glass: colliders taller than the shuriken's height above the ground stop it
      const gy0 = groundY(x0, z0), wt = segmentHit(x0, z0, x1, z1, Math.max(0.3, y0 - gy0 - 0.05));
      // people, targets, vehicles before the wall?
      const kind = projectileHit(x0, y0, z0, x1, y1, z1);
      if (kind && _ph.t <= wt) {
        const dmg = w.dmg;
        applyHit(w, kind, _ph.ref, kind === 'vehicle' || kind === 'police' ? _ph.x : _ph.ref.x, kind === 'vehicle' || kind === 'police' ? _ph.z : _ph.ref.z,
          kind === 'dummy' ? _ph.ref.y : kind === 'vehicle' || kind === 'police' ? (_ph.ref.pos.y || 0) : (_ph.ref.gy != null ? _ph.ref.gy : groundY(_ph.x, _ph.z)), dmg, w.kb, x0 - nx, z0 - nz);
        pr.st[i] = 0; pr.dirty = true; continue;
      }
      if (wt < 1) { const ex = x0 + (x1 - x0) * wt + nx * 0.02, ez = z0 + (z1 - z0) * wt + nz * 0.02; stick(i, ex, y0 + (y1 - y0) * wt, ez, false); pr.dirty = true; continue; }
      // upper rooms: glass all round, floor and ceiling
      const rm = pr.room[i];
      if (rm) {
        if (x1 < rm.x0 + 0.03 || x1 > rm.x1 - 0.03 || z1 < rm.z0 + 0.03 || z1 > rm.z1 - 0.03) { stick(i, clamp(x1, rm.x0 + 0.02, rm.x1 - 0.02), y1, clamp(z1, rm.z0 + 0.02, rm.z1 - 0.02), false); pr.dirty = true; continue; }
        if (y1 > rm.y + rm.h - 0.03) { stick(i, x1, rm.y + rm.h - 0.02, z1, false); pr.dirty = true; continue; }
        if (y1 < rm.y + 0.01) { stick(i, x1, rm.y + 0.012, z1, true); pr.dirty = true; continue; }
      } else {
        const gy = groundY(x1, z1);
        if (y1 < gy + 0.01) { stick(i, x1, gy + 0.012, z1, true); pr.dirty = true; continue; }
        const r = roomAt(x1, z1, y1);
        if (r && !r.upper && y1 > r.y + r.h - 0.03) { stick(i, x1, r.y + r.h - 0.02, z1, false); pr.dirty = true; continue; }
      }
      pr.p[i * 3] = x1; pr.p[i * 3 + 1] = y1; pr.p[i * 3 + 2] = z1;
      if (pr.t[i] > FLY_MAX) { pr.st[i] = 0; }
      pr.dirty = true;
    } else if (pr.t[i] > STICK_T + 0.3) { pr.st[i] = 0; pr.dirty = true; }
    else if (pr.t[i] > STICK_T) pr.dirty = true;
  }
  if (!pr.dirty) return;
  pr.dirty = false;
  for (let i = 0; i < NP; i++) {
    const st = pr.st[i];
    if (!st) { pr.mesh.setMatrixAt(i, ZERO_M); continue; }
    const sc = st === 2 && pr.t[i] > STICK_T ? Math.max(0.001, 1 - (pr.t[i] - STICK_T) / 0.3) : 1;
    _q1.setFromEuler(_e1.set(pr.tilt[i], pr.yaw[i], 0, 'YXZ'));
    _q2.setFromAxisAngle(_v1.set(0, 1, 0), pr.spin[i]); _q1.multiply(_q2);
    _m4.compose(_p1.set(pr.p[i * 3], pr.p[i * 3 + 1], pr.p[i * 3 + 2]), _q1, _s1.set(sc, sc, sc));
    pr.mesh.setMatrixAt(i, _m4);
  }
  pr.mesh.instanceMatrix.needsUpdate = true;
  pr.mesh.visible = live > 0;
}

// ───────────────────────── init / update ─────────────────────────
// main.js does not list 'combat' in INIT_ORDER (only in PLAY), so the module also starts itself: listeners at load time,
// meshes on 'ready' (after every init) or on the first update — whichever comes first. init() stays for when it is listed.
let inited = false;
function ensureInit() {
  if (inited || !G.scene) return;
  inited = true;
  try { buildModels(); buildTrail(); buildFx(); buildProjectiles(); } catch (e) { console.error('[combat.build]', e); }
  // camera nudge on a hit: added just before the scene renders (after player.updateCamera placed the lens) and taken off
  // again at the start of the next combat.update — no G.cameraOverride, so player.js never starts a camera blend
  const prev = G.scene.onBeforeRender;
  G.scene.onBeforeRender = function (r, sc, cam, rt) {
    if (prev) prev.call(this, r, sc, cam, rt);
    if (cam === G.camera && !camApplied && camAmp > 0.002 && G.mode === 'play') applyCam();
  };
  hookMouse();
}
export function init() { S.owner = 'combat'; ensureInit(); }
S.owner = 'combat';
load();
G.on('ready', () => { try { ensureInit(); } catch (e) { console.error('[combat.init]', e); } });
G.on('start', () => load());
G.on('quickstart', d => { if (d && d.mode === 'free') { sandboxKit(); G.toast('Bat バット', 'Free roam: Q draws the bat, J / click swings', 4500); } else load(); });
G.on('newgame', () => { inv = fresh(); cancel(); syncState(); G.store.set('combat', { owned: [], ammo: 0, weapon: 'fists' }); });
for (const ev of ['respawn', 'wasted', 'busted', 'enterVehicle']) G.on(ev, () => cancel());

export function update(dt) {
  if (!inited) ensureInit();
  // undo last frame's camera nudge before the player camera runs again
  if (camApplied && G.camera) { G.camera.position.sub(camOff); camApplied = false; }
  const raw = G.rawDt || dt;
  if (hsT > 0) { hsT -= raw; if (hsT <= 0 && G.timeScale === HS_K) G.timeScale = 1; }
  else if (G.timeScale === HS_K) G.timeScale = 1; // watchdog (photo mode etc. restored our value)
  if (camAmp > 0.002) { camAmp *= Math.exp(-raw / 0.05); camShake *= Math.exp(-raw / 0.04); } else camAmp = 0;

  const I = G.input, p = G.player;
  const ok = canAct();
  if (!ok && S.phase !== 'idle') cancel();
  if (ok && I) {
    if (attackPressed(I)) attack();
    if (I.actHit('weapon')) cycle(1);
  }
  clickFlag = false;

  // night: keep the weapons readable under the sodium light without glowing
  if (woodMat) { const n = G.env.night || 0; woodMat.emissiveIntensity = 0.4 + 0.9 * n; steelMat.emissiveIntensity = 0.5 + 1.2 * n; }

  // phase machine
  if (S.phase !== 'idle' && p) {
    const w = curW;
    phT += dt; S.t = clamp(phT / phLen, 0, 1);
    if (S.phase === 'windup') {
      if (turnYaw != null) p.yaw = dampAngle(p.yaw, turnYaw, 22, dt);
      if (phT >= phLen) {
        if (turnYaw != null) p.yaw = turnYaw;
        setPhase('strike', w.strike); struck = false;
        G.emit('attack', { weapon: w.id, style: w.style, x: p.pos.x, z: p.pos.z, yaw: p.yaw, combo: comboN });
        if (w.style === 'throw') { throwShuriken(w); struck = true; }
        else { trailSetup(w); }
      }
    } else if (S.phase === 'strike') {
      // resolve the hit a third of the way into the strike: the weapon is in front of the body then
      if (!struck && phT >= phLen * 0.34) { struck = true; strikeMelee(w); }
      if (phT >= phLen) { if (!struck) { struck = true; strikeMelee(w); } setPhase('recover', w.rec * (comboN >= w.combo && w.combo > 1 ? 1.3 : 1)); }
    } else if (S.phase === 'recover') {
      const canChain = w.ammo ? phT >= phLen * 0.45 && inv.ammo.shuriken > 0 : comboN < w.combo && phT >= phLen * 0.22;
      if (queued && canChain) begin(w.ammo ? 1 : comboN + 1);
      else if (phT >= phLen) {
        cancel();
        if (w.ammo && !(inv.ammo.shuriken > 0)) select('fists');
      }
    }
  }
  syncState();
  updateTrail(dt);
  updateFx(dt);
  updateProjectiles(dt);
  if (mount) attachHeld();
  if (fx.fl) { const h = G.renderer ? G.renderer.domElement.height : 720, fov = G.camera ? G.camera.fov : 58; const sc = h / (2 * Math.tan(fov * Math.PI / 360)); fx.fl.material.uniforms.uScale.value = sc; fx.du.material.uniforms.uScale.value = sc; }
}

// test hooks (smoke scripts)
export function _debug() { return { inv: JSON.parse(JSON.stringify(inv)), phase: S.phase, combo: comboN, targets: targets.length, live: pr.st.reduce((a, b) => a + (b ? 1 : 0), 0), stuck: pr.st.reduce((a, b) => a + (b === 2 ? 1 : 0), 0), hsT, timeScale: G.timeScale,
  shots: Array.from({ length: NP }, (_, i) => i).filter(i => pr.st[i]).map(i => [pr.st[i], +pr.p[i * 3].toFixed(2), +pr.p[i * 3 + 1].toFixed(2), +pr.p[i * 3 + 2].toFixed(2)]), held: !!(mount && mount.visible), anchor: !!anchorRef }; }
