// player.js — the player: a procedurally built, procedurally animated young man in a black bomber jacket;
// on-foot control (walk / run / jump / punch), getting in and out of (and taking) cars, health + wasted/respawn,
// and every gameplay camera (third-person orbit on foot, chase / far / bonnet / cinematic in vehicles).
//
// PLAYER CONTRACT — G.player = {
//   pos:THREE.Vector3 (feet; follows the vehicle while driving), yaw, vel:THREE.Vector3, speed,
//   inVehicle: Vehicle|null, health: 0..100, state: 'foot'|'drive'|'enter'|'exit'|'down'|'busted', group:THREE.Group }
// Extra read-only fields: dead (bool), camMode (0..3, vehicle camera), lastHit (G.time of last damage),
//   v2: room (layout room he stands in, or null), riding (true while on a motorbike), outfit (current outfit object).
// Exports: init, update, updateCamera, teleport(x, z, yaw, y), putInVehicle, getPrompt, damage,
//   v2: setOutfit(o), getOutfit(), DEFAULT_OUTFIT, isRiding().
// Events emitted: carjack, enterVehicle, exitVehicle, wasted, respawn, v2: room {room, prev}.
// v3 (round 3, docs/ARCH3.md): export handAnchor() (weapon socket in the right fist, axes documented at the function),
//   G.player.airborne (bool); round 3.1: G.player.runOn (bool, the run toggle) + export setRun(on). Bigger jump: tap ≈ 1.3 m, held ≈ 2.2 m, running long jump ≈ 7 m, air control, coyote time,
//   jump buffer, landing crouch, fall damage only above 9 m; lands ON low colliders (vending machines, planters, low walls,
//   benches …) and vehicles (spec.roofH / bonnetH, else from spec.hgt), rides along on a car roof, vaults thin rails at a
//   run. Map-edge colliders (tags bound*, railing) and anything taller than 2.6 m stay solid at every height; room
//   ceilings and door heads stop the head. Combat animation is driven by G.combat (combat.js): carry poses, punch / swing /
//   slash / throw keys solved with two-bone IK in the chest frame; old J-punch only while G.combat.owner is null.
//   damage(n, 'ped') (or any hit under 12) gives a short flinch, no camera shake.
// PROGRESS NOTES (round 3): done and smoke-tested — jump physics + surfaces (low colliders, car roofs + ride-along +
//   vehicles.landOn), vault, door lintels, room ceilings, jump / land / vault animation, flinch, handAnchor, combat carry
//   (bat on the shoulder, katana / bokken high guard, low trailing blade at a run) + punch / swing / slash / throw keys,
//   camera follow while airborne, teleport camera reset fix, debugPose() for tests. Not verified by hand: jumping onto a
//   vending machine from a run (the drop test lands on it). Not started — nothing.
// PROGRESS NOTES (round 3.1, feel) — walk 2.2 → 4.0 m/s (rooms ×0.82), the walk / run gait still keyed to the old 2.2 m/s
//   reference so the stride stays matched; run is a TOGGLE (actHit('run') on foot flips G.player.runOn, saved in G.store
//   'runOn', kept across deaths / reloads; rooms ×0.8); knock-downs calmer (car throw, stagger, flinch, lie time, shakes).
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import * as LAY from '../world/layout.js';
import { POI, resolveCircle, groundY, segmentHit, isBlocked, surfaceAt, collidersIn, XROADS, ZROADS, CW_GAP, CW_W } from '../world/layout.js';
import { clamp, lerp, damp, dampAngle, angleDiff, smoothstep, mergeGeos, tint, canvasTex } from '../core/util.js';
import { hitPed } from './peds.js';
import * as VEH from './vehicles.js';

// ───────────────────────── tuning ─────────────────────────
const WALK = 4.0, RUN = 7.8, RADIUS = 0.32, MIN_H = 0.4;   // round 3.1: walk 2.2 → 4.0 (a brisk pace), run unchanged
const WALK_A = 2.2;                 // the speed the walk cycle (poseWalk + WALK_STRIDE) was matched to: gait / stride key off it
const ROOM_WALK_K = 0.82, ROOM_RUN_K = 0.8;   // inside a walk-in room: a little slower, so he can stop at a counter
const WALK_STRIDE = 1.62, RUN_STRIDE = 2.85;   // metres per full gait cycle (two steps), matched to the leg swing
const GRAV = 16;                    // knock-down flights (round 3 jumps use G_UP / G_CUT / G_FALL)
const HIP_H = 0.99;                 // hips joint height when standing
const PUNCH_T = 0.35, PUNCH_HIT_AT = 0.15, PUNCH_RANGE = 1.4, PUNCH_COS = Math.cos(0.8);
const ENTER_RANGE = 2.6, JACK_T = 0.62, STEP_IN_T = 0.26, EXIT_T = 0.28, MOUNT_T = 0.32, APPROACH_V = 7.4;
// room camera (inside a walk-in room): close over-the-shoulder
const ROOM_BOOM = 1.85, ROOM_EYE = 1.55, FOV_ROOM = 66, ROOM_BLEND = 0.4;
const REGEN_DELAY = 6, REGEN_RATE = 3.5, RESPAWN_T = 3.5;
const KNOCK_LIE = 1.05, GETUP_T = 0.95;   // round 3.1: was 1.5 / 1.05
const CAM_FOOT_DIST = 4.2, CAM_SHOULDER = 0.36;
const FOV_FOOT = 56, FOV_CAR0 = 58, FOV_CAR1 = 74;
const CAM_MODES = ['chase', 'far', 'bonnet', 'cinema'];
// round 3 jump: rising with the key held uses G_UP (apex 2.2 m), released uses G_CUT (apex 1.3 m), falling G_FALL
const G_UP = 20, G_CUT = 33.8, G_FALL = 27, V_JUMP = Math.sqrt(2 * G_UP * 2.28), MAX_FALL = 40;
const COYOTE = 0.12, JUMP_BUF = 0.15, JUMP_PREP = 0.06, RUN_JUMP_K = 1.06, AIR_ACC = 6;
const FALL_SAFE = 9, STEP_UP = 0.32, LOW_MAX = 2.6, HEAD_H = 1.78, VAULT_T = 0.5, DOOR_HEAD = 2.08;

// ───────────────────────── pose channels ─────────────────────────
const BODY_Y = 0, BODY_X = 1, HIPS_RX = 2, HIPS_RY = 3, HIPS_RZ = 4, SP_RX = 5, SP_RY = 6, SP_RZ = 7, NK_RX = 8, HD_RX = 9, HD_RY = 10,
  L_SH_X = 11, L_SH_Z = 12, L_SH_Y = 13, L_EL = 14, R_SH_X = 15, R_SH_Z = 16, R_SH_Y = 17, R_EL = 18,
  L_HIP_X = 19, L_HIP_Z = 20, L_KNEE = 21, L_ANK = 22, R_HIP_X = 23, R_HIP_Z = 24, R_KNEE = 25, R_ANK = 26, L_WR = 27, R_WR = 28;
const NCH = 29;
const pose = new Float32Array(NCH), cur = new Float32Array(NCH), tmp = new Float32Array(NCH), tmp2 = new Float32Array(NCH);

// ───────────────────────── module state ─────────────────────────
let rig = null, blob = null;
let camYaw = 0, camPitch = 0.16, lastMouse = -99, footDist = CAM_FOOT_DIST, pivotY = 1.6;
let chaseYaw = 0, chaseDist = 6, chaseY = 0, orbitYaw = 0, orbitPitch = 0, lastOrbit = -99, camMode = 0, prevCarYaw = 0, carYawRate = 0;
let fov = FOV_FOOT, shake = 0;
let shoulderS = 1, shoulderK = 1, camX = 0, camZ = 0, camSmoothOk = false, startWide = false;
let blendT = 1, blendDur = 1;
const blendPos = new THREE.Vector3(), blendQuat = new THREE.Quaternion();
let phase = 0, airborne = false, vy = 0, landT = 9, airW = 0;
let punchT = -1, punchHitDone = false, staggerT = -1;
let downT = 0, downW = 0, knockSlide = false, dead = false, respawnT = 0;
let runOn = false;                  // round 3.1: run toggle (G.player.runOn, G.store 'runOn')
let hitCooldown = 0, prevYaw = 0, yawRate = 0, prevSpeed = 0, accelF = 0;
let candidate = null, promptStr = null, slideS = 1, slideT = -99;
// mouse without pointer lock (sandboxed iframes refuse it): left-drag looks around, a click without a drag punches
const drag = { down: false, sx: 0, sy: 0, dx: 0, dy: 0, moved: false, click: false, lx: -1, ly: -1 };
let kbTurn = 0, dragX = 0, dragY = 0;                       // smoothed A/D turn rate while steering the camera with the keyboard
const enter = { v: null, t: 0, phase: '', jack: null, total: 0, sx: 0, sz: 0 };
let exitT = -1;
// v2 state: rooms, bikes, speed camera, outfits
let curRoom = null, roomU = 0, roomK = 0, camSolids = null;
let riding = false, rideV = null, rideType = '', throwImp = 0, bikeVX = 0, bikeVZ = 0;
const seat = { x: 0, y: 0, z: 0 }, visOff = { x: 0, y: 0, z: 0 };
const ridePoses = new Map();
let prevBoost = 0, boostK = 0, kick = 0, driftOff = 0, hadOverride = false, exitBike = '', mountT = 9;
const promptCache = new Map();
// v3 state: jump, surfaces, vault, flinch, combat layer
let jumpKind = '', jumpBufT = 9, offGroundT = 0, jumpUsed = false, prepT = -1, peakY = 0, launchSp = 0, airRun = 0, airMirror = false;
let landK = 0, landDur = 0.3, belowY = 0, refY = 0, curMinH = MIN_H, feetAbove = 0;
let standV = null, svRef = null, svx = 0, svy = 0, svz = 0, svYaw = 0;
let vaultT = -1, vaultC = null, vaultSide = 1, flinchT = -1, flinchS = 1, atkYaw = 0, atkYawT = 0;
let anchor = null, cbW = 0, guardT = 0, cbAtk = false;

const _cp = { x: 0, z: 0 };
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q1 = new THREE.Quaternion();

// ═════════════════════════ character model ═════════════════════════
// One rigid, smooth-shaded mesh per bone (13 meshes, ~2.9k triangles, one shared vertex-coloured material).
const COL = {
  skin: 0xd29d78, skinShade: 0xb07a5c, lip: 0x8a4a40, hair: 0x0b0908, eyeW: 0xd8d0c4, iris: 0x120c09,
  jacket: 0x1b1e25, jacketHi: 0x252933, rib: 0x101114, tip: 0xc8561e, emblem: 0xd8692a, emblem2: 0x56c7d6, zip: 0x6a6d74,
  tee: 0xe6e3dc, trousers: 0x24262b, trousersHi: 0x2c2f35, shoe: 0xeeeeea, sole: 0xcac7bf, lace: 0xdedcd5, heel: 0x2a2c31,
  // v2 parts (unique tag colours; outfits recolour them): cap crown + bill, riding helmet shell + visor
  capTop: 0x1b1e24, capBill: 0x15171c, helm: 0x17191d, visor: 0x0b0d10,
};
// outfit roles: vertex colours matching these entries are rewritten by setOutfit (ratios keep the shading of the default look)
const ROLE_KEYS = ['jacket', 'jacketHi', 'rib', 'tip', 'emblem', 'trousers', 'trousersHi', 'shoe', 'sole', 'lace', 'heel', 'capTop', 'capBill', 'helm'];
export const DEFAULT_OUTFIT = Object.freeze({ id: 'default', jacket: COL.jacket, trim: COL.tip, pants: COL.trousers, shoes: COL.shoe, cap: false });
const _cA = new THREE.Color(), _cB = new THREE.Color();
/** Recompute normals and weld them across UV seams / poles so curved parts shade without creases. */
function smoothN(g) {
  g.computeVertexNormals();
  const P = g.attributes.position, N = g.attributes.normal, acc = new Map(), keys = new Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const k = Math.round(P.getX(i) * 2e4) + ',' + Math.round(P.getY(i) * 2e4) + ',' + Math.round(P.getZ(i) * 2e4); keys[i] = k;
    let a = acc.get(k); if (!a) { a = [0, 0, 0]; acc.set(k, a); }
    a[0] += N.getX(i); a[1] += N.getY(i); a[2] += N.getZ(i);
  }
  for (let i = 0; i < P.count; i++) { const a = acc.get(keys[i]), l = Math.hypot(a[0], a[1], a[2]) || 1; N.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); }
  return g;
}
/** Per-vertex colour from a function of the (final) position. */
function paint(g, fn) {
  const P = g.attributes.position, a = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) { const c = fn(P.getX(i), P.getY(i), P.getZ(i)); _cA.set(c); a[i * 3] = _cA.r; a[i * 3 + 1] = _cA.g; a[i * 3 + 2] = _cA.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
/** Deform every vertex with fn(v) (v is a reusable Vector3), then smooth the normals. */
function deform(g, fn) {
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { _v1.fromBufferAttribute(P, i); fn(_v1); P.setXYZ(i, _v1.x, _v1.y, _v1.z); }
  return smoothN(g);
}
function sph(rx, ry, rz, x, y, z, col, ws = 8, hs = 6) {
  const g = new THREE.SphereGeometry(1, ws, hs); g.scale(rx, ry, rz); g.translate(x, y, z); return tint(g, col);
}
function box(w, h, d, x, y, z, col, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d); g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return tint(g, col);
}
function disc(r, seg, x, y, z, col, ry = 0) {
  const g = new THREE.CircleGeometry(r, seg); g.rotateY(ry); g.translate(x, y, z); return tint(g, col);
}
/** Smooth tapered limb hanging from its joint (y = 0) to y = -len: rounded at both ends, slight bulge. bands: [[y, colour], ...] top→down. */
function limb(len, r0, r1, seg, col, bulge = 1.05, bulgeAt = 0.3, extra = []) {
  const pts = [[1e-4, -len - r1 * 0.7], [r1 * 0.78, -len - r1 * 0.5], [r1, -len]];
  for (const [r, y] of extra) pts.push([r, y]);
  pts.push([lerp(r1, r0, 1 - bulgeAt) * bulge, -len * bulgeAt], [r0, 0], [r0 * 0.74, r0 * 0.66], [1e-4, r0]);
  pts.sort((a, b) => a[1] - b[1]);
  return smoothN(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)), seg));
}
function joint(parent, x, y, z, order) {
  const j = new THREE.Group(); j.position.set(x, y, z); if (order) j.rotation.order = order; parent.add(j); return j;
}
// head shape: an egg with a narrower jaw; faceZ() gives the front surface so features sit on it
const SK = { rx: 0.086, ry: 0.11, rz: 0.097, cy: 0.1, cz: 0.004 };
const jawK = y => { const t = clamp((SK.cy - y) / SK.ry, 0, 1); return [1 - 0.3 * t * t, 1 - 0.12 * t]; };
function faceZ(x, y) {
  const [jx, jz] = jawK(y), ux = x / (SK.rx * jx), uy = (y - SK.cy) / SK.ry;
  return SK.cz + Math.sqrt(Math.max(0, 1 - ux * ux - uy * uy)) * SK.rz * jz;
}
// torso profile (radius before the oval squash) and its front-surface depth
const TORSO = [[1e-4, -0.075], [0.142, -0.075], [0.144, -0.03], [0.147, -0.027], [0.16, 0.03], [0.168, 0.13], [0.18, 0.24], [0.188, 0.31],
  [0.184, 0.365], [0.152, 0.418], [0.104, 0.452], [0.066, 0.47], [1e-4, 0.476]];
const T_SX = 1.17, T_SZ = 0.72;
const shoulderW = y => smoothstep(0.24, 0.35, y) * (1 - smoothstep(0.41, 0.46, y));
function torsoR(y) {
  for (let i = 1; i < TORSO.length; i++) if (y <= TORSO[i][1]) { const a = TORSO[i - 1], b = TORSO[i]; return lerp(a[0], b[0], (y - a[1]) / (b[1] - a[1] || 1)); }
  return 0;
}

function buildRig(root) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.02 });
  const meshes = [];
  const mk = (parent, geos) => {
    const m = new THREE.Mesh(mergeGeos(geos), mat); m.castShadow = true; m.receiveShadow = false; parent.add(m); meshes.push(m); return m;
  };

  const fall = new THREE.Group(); root.add(fall);
  const hips = joint(fall, 0, HIP_H, 0);
  // pelvis (trousers), mostly under the jacket hem
  mk(hips, [sph(0.152, 0.112, 0.108, 0, -0.04, 0, COL.trousers, 10, 6), sph(0.07, 0.05, 0.055, 0, -0.105, 0.02, COL.trousers, 6, 4)]);

  // ── torso: dark bomber, rib hem with an orange tipping line, squared shoulders, rib collar, zip, back emblem ──
  const spine = joint(hips, 0, 0.04, 0);
  const torso = new THREE.LatheGeometry(TORSO.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  deform(torso, v => { const w = shoulderW(v.y); v.x *= T_SX * (1 + 0.11 * w); v.z *= T_SZ * (1 - 0.05 * w); if (v.z < 0) v.z *= 1.04; });
  paint(torso, (x, y, z) => y < -0.029 ? (y < -0.05 && y > -0.058 ? COL.tip : COL.rib) : (y > 0.33 && z < 0 ? COL.jacketHi : COL.jacket));
  const tz = y => torsoR(y) * T_SZ + 0.003;
  const parts = [torso];
  // zip: three short straight runs following the chest curve
  for (const [y0, y1] of [[-0.03, 0.12], [0.12, 0.27], [0.27, 0.41]]) {
    const za = tz(y0), zb = tz(y1), len = Math.hypot(y1 - y0, zb - za);
    parts.push(box(0.009, len, 0.006, 0, (y0 + y1) / 2, (za + zb) / 2, COL.zip, Math.atan2(zb - za, y1 - y0)));
  }
  // welt pockets
  parts.push(box(0.012, 0.11, 0.008, 0.115, 0.1, tz(0.1) - 0.024, COL.rib, 0, 0.62, 0.35), box(0.012, 0.11, 0.008, -0.115, 0.1, tz(0.1) - 0.024, COL.rib, 0, -0.62, -0.35));
  // rib collar: a rounded band round the neck, plus the tee showing at the throat
  const collar = new THREE.LatheGeometry([[0.066, 0.436], [0.094, 0.438], [0.1, 0.468], [0.088, 0.505], [0.071, 0.5], [0.066, 0.436]].map(([r, y]) => new THREE.Vector2(r, y)), 12);
  collar.scale(1.08, 1, 0.96); smoothN(collar); paint(collar, (x, y) => (y > 0.499 ? COL.tip : COL.rib));
  parts.push(collar, sph(0.05, 0.03, 0.02, 0, 0.452, 0.06, COL.tee, 6, 4));
  // back emblem (original): a crescent moon over a small cyan star dot, on the upper back where the camera looks
  const by = 0.27, bz = -(torsoR(by) * T_SZ * 1.04) - 0.0035;
  parts.push(disc(0.056, 14, 0, by, bz, COL.emblem, Math.PI), disc(0.047, 14, -0.022, by + 0.012, bz - 0.0015, COL.jacket, Math.PI),
    disc(0.012, 8, 0.02, by - 0.012, bz - 0.0015, COL.emblem2, Math.PI));
  // neck
  const neckG = new THREE.CylinderGeometry(0.045, 0.05, 0.11, 8, 1, true); neckG.translate(0, 0.47, 0.006); tint(neckG, COL.skin);
  parts.push(neckG);
  mk(spine, parts);

  // ── head ──
  const neck = joint(spine, 0, 0.47, 0.006);
  const head = joint(neck, 0, 0.045, 0);
  const skull = new THREE.SphereGeometry(1, 14, 10);
  deform(skull, v => {
    const y = SK.cy + v.y * SK.ry, [jx, jz] = jawK(y);
    v.set(v.x * SK.rx * jx, y, SK.cz + v.z * SK.rz * (v.z > 0 ? jz : 1.05));
  });
  paint(skull, (x, y, z) => (y < 0.03 || (z < -0.02 && y < 0.07) || (Math.abs(x) > 0.062 && z > 0.02 && y < 0.1) ? COL.skinShade : COL.skin));
  const hp = [skull];
  const nz = faceZ(0, 0.083);
  const nose = new THREE.SphereGeometry(1, 6, 5); nose.scale(0.015, 0.029, 0.024); nose.rotateX(-0.3); nose.translate(0, 0.08, nz + 0.007); smoothN(nose); hp.push(tint(nose, COL.skin));
  for (const s of [1, -1]) {
    const ex = 0.031 * s, ey = 0.104, ez = faceZ(ex, ey);
    hp.push(sph(0.0155, 0.0095, 0.006, ex, ey, ez - 0.0015, COL.eyeW, 6, 4), sph(0.0082, 0.0082, 0.004, ex - 0.002 * s, ey - 0.0005, ez + 0.0016, COL.iris, 5, 3));
    hp.push(box(0.036, 0.0105, 0.01, 0.033 * s, 0.124, faceZ(0.033, 0.124) - 0.0005, COL.hair, 0, 0.3 * s, -0.12 * s));   // brows
    hp.push(sph(0.012, 0.027, 0.019, 0.088 * s, 0.092, -0.008, COL.skinShade, 6, 4));                                   // ears
  }
  hp.push(box(0.034, 0.0065, 0.006, 0, 0.052, faceZ(0, 0.052) - 0.001, COL.lip));
  // short dark hair: a cap tilted back (high at the front, down to the nape) and a soft fringe
  const cap = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, 1.78); cap.scale(SK.rx + 0.008, SK.ry + 0.009, SK.rz + 0.009); cap.rotateX(-0.42); cap.translate(0, SK.cy + 0.008, SK.cz - 0.004);
  smoothN(cap); tint(cap, COL.hair);
  const fringe = new THREE.SphereGeometry(1, 7, 4); fringe.scale(0.07, 0.024, 0.04); fringe.rotateX(0.35); fringe.translate(0.008, 0.183, 0.06); tint(fringe, COL.hair);
  hp.push(cap, fringe);
  // v2 extras baked into the head mesh (no extra draw call); collapsed to a point while not worn
  const capCrown = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, 1.5); capCrown.scale(SK.rx + 0.016, SK.ry + 0.014, SK.rz + 0.016);
  capCrown.rotateX(-0.16); capCrown.translate(0, SK.cy + 0.014, SK.cz - 0.002); smoothN(capCrown); tint(capCrown, COL.capTop);
  const capBillG = sph(0.074, 0.007, 0.058, 0, 0.158, 0.118, COL.capBill, 12, 4); capBillG.rotateX(0.12);
  const capButton = sph(0.011, 0.007, 0.011, 0, SK.cy + SK.ry + 0.024, SK.cz - 0.008, COL.capBill, 6, 3);
  const extraCap = [capCrown, capBillG, capButton];
  const shell = new THREE.SphereGeometry(1, 16, 12); shell.scale(0.134, 0.15, 0.152); shell.translate(0, 0.112, 0.004);
  deform(shell, v => { if (v.y < 0.0) { v.x *= 0.96; v.z *= 0.97; } });
  paint(shell, (x, y, z) => (z > 0.062 && y > 0.066 && y < 0.15 && Math.abs(x) < 0.112 ? COL.visor : (y > 0.2 && y < 0.222 ? COL.tip : COL.helm)));
  const extraHelm = [shell];
  let n0 = 0; for (const g of hp) n0 += g.attributes.position.count;
  let nc = 0; for (const g of extraCap) nc += g.attributes.position.count;
  let nh = 0; for (const g of extraHelm) nh += g.attributes.position.count;
  hp.push(...extraCap, ...extraHelm);
  const headMesh = mk(head, hp);
  const parts2 = { mesh: headMesh, cap: [n0, n0 + nc], helm: [n0 + nc, n0 + nc + nh], orig: Float32Array.from(headMesh.geometry.attributes.position.array) };

  // ── arms (sleeves with rib cuffs; hands baked into the forearm, the wrist joint is fixed) ──
  const arm = s => { // s: +1 = left (+X), -1 = right
    const sh = joint(spine, 0.2 * s, 0.375, -0.005, 'YZX');
    mk(sh, [paint(limb(0.29, 0.066, 0.052, 8, COL.jacket, 1.07, 0.32), () => COL.jacket)]);
    const el = joint(sh, 0, -0.29, 0);
    const fore = limb(0.235, 0.052, 0.041, 8, COL.jacket, 1.04, 0.3, [[0.043, -0.2], [0.045, -0.198]]);
    paint(fore, (x, y) => (y < -0.199 ? (y > -0.212 && y < -0.205 ? COL.tip : COL.rib) : COL.jacket));
    const hand = [
      sph(0.035, 0.05, 0.022, 0, -0.05, 0.004, COL.skin, 7, 5),          // palm
      sph(0.033, 0.03, 0.026, 0, -0.093, 0.012, COL.skin, 6, 4),         // curled fingers
      sph(0.012, 0.028, 0.013, 0.028 * s, -0.05, 0.02, COL.skinShade, 5, 4), // thumb
    ];
    for (const g of hand) { g.rotateX(-0.1); g.translate(0, -0.245, 0); }
    mk(el, [fore, ...hand]);
    const wr = joint(el, 0, -0.245, 0);
    return { sh, el, wr };
  };
  const L = arm(1), R = arm(-1);

  // ── legs: tapered trousers, white trainers ──
  const leg = s => {
    const hp = joint(hips, 0.092 * s, -0.04, 0);
    mk(hp, [paint(limb(0.44, 0.09, 0.06, 10, 0, 1.04, 0.25), (x, y, z) => (z * s < -0.03 && Math.abs(x) < 0.02 ? COL.trousersHi : COL.trousers))]);
    const kn = joint(hp, 0, -0.44, 0);
    mk(kn, [paint(limb(0.43, 0.06, 0.043, 10, 0, 1.03, 0.3), () => COL.trousers)]);
    const an = joint(kn, 0, -0.43, 0);
    const upper = new THREE.SphereGeometry(1, 8, 6); upper.scale(0.05, 0.047, 0.125); upper.translate(0, -0.03, 0.048);
    paint(upper, (x, y, z) => (z < -0.04 && y > -0.05 ? COL.heel : (Math.abs(x) > 0.04 && y < -0.035 && z > -0.02 && z < 0.1 ? COL.sole : COL.shoe)));
    const sole = new THREE.SphereGeometry(1, 8, 4); sole.scale(0.056, 0.022, 0.136); sole.translate(0, -0.066, 0.047);
    deform(sole, v => { if (v.y < -0.074) v.y = -0.074; }); tint(sole, COL.sole);
    mk(an, [upper, sole, sph(0.043, 0.04, 0.05, 0, -0.025, -0.032, COL.shoe, 6, 4), box(0.03, 0.006, 0.075, 0, 0.012, 0.075, COL.lace, -0.42)]);
    return { hp, kn, an };
  };
  const LL = leg(1), RL = leg(-1);
  // outfit roles per vertex (matched against the tag colours above)
  const table = ROLE_KEYS.map(k => new THREE.Color(COL[k]));
  const roles = meshes.map(m => {
    const C = m.geometry.attributes.color, out = new Int8Array(C.count).fill(-1);
    for (let i = 0; i < C.count; i++) {
      const r = C.getX(i), g = C.getY(i), b = C.getZ(i);
      for (let k = 0; k < table.length; k++) { const t = table[k]; if (Math.abs(t.r - r) + Math.abs(t.g - g) + Math.abs(t.b - b) < 2e-4) { out[i] = k; break; } }
    }
    return out;
  });
  return { fall, hips, spine, neck, head, L, R, LL, RL, meshes, roles, extras: parts2 };
}
/** Show / hide the cap and the helmet baked into the head mesh (vertices collapsed to a point inside the head when hidden). */
let capShown = null, helmShown = null;
function setHeadwear(capOn, helmOn) {
  if (!rig || (capShown === capOn && helmShown === helmOn)) return;
  capShown = capOn; helmShown = helmOn;
  const E = rig.extras, P = E.mesh.geometry.attributes.position, a = P.array, o = E.orig;
  const put = (rng, on) => { for (let i = rng[0] * 3; i < rng[1] * 3; i += 3) { if (on) { a[i] = o[i]; a[i + 1] = o[i + 1]; a[i + 2] = o[i + 2]; } else { a[i] = 0; a[i + 1] = 0.1; a[i + 2] = 0; } } };
  put(E.cap, capOn && !helmOn); put(E.helm, helmOn);
  P.needsUpdate = true;
}

// ═════════════════════════ outfits ═════════════════════════
let outfit = { ...DEFAULT_OUTFIT };
const ROLE_BASE = { jacket: 'jacket', jacketHi: 'jacket', rib: 'jacket', capTop: 'jacket', capBill: 'jacket', helm: 'jacket',
  tip: 'trim', emblem: 'trim', trousers: 'pants', trousersHi: 'pants', shoe: 'shoes', sole: 'shoes', lace: 'shoes', heel: 'shoes' };
const ROLE_DEF = { jacket: COL.jacket, trim: COL.tip, pants: COL.trousers, shoes: COL.shoe };
const roleCols = ROLE_KEYS.map(() => new THREE.Color());
const lumOf = c => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
function hexOf(v, def) {
  if (typeof v === 'string') { const s = v.trim().replace(/^#|^0x/i, ''); const n = parseInt(s, 16); return /^[0-9a-f]{6}$/i.test(s) && n >= 0 ? n : def; }
  return typeof v === 'number' && isFinite(v) && v >= 0 ? (v & 0xffffff) : def;
}
function applyOutfit() {
  if (!rig) return;
  for (let k = 0; k < ROLE_KEYS.length; k++) {
    const key = ROLE_KEYS[k], base = ROLE_BASE[key];
    _cA.set(COL[key]); _cB.set(ROLE_DEF[base]);
    const ratio = lumOf(_cA) / Math.max(1e-4, lumOf(_cB));
    const c = roleCols[k].set(outfit[base]);
    c.multiplyScalar(ratio);
    if (ratio > 1) { c.r += 0.003; c.g += 0.003; c.b += 0.003; }  // a black jacket still shows its shoulder highlight
    const mx = Math.max(c.r, c.g, c.b); if (mx > 1) c.multiplyScalar(1 / mx);
  }
  // the back emblem must stay readable: if the trim is too close to the jacket, use pale cream (dark jackets) or ink (light ones)
  const jc = roleCols[ROLE_KEYS.indexOf('jacket')], ec = roleCols[ROLE_KEYS.indexOf('emblem')];
  const lj = lumOf(jc), le = lumOf(ec), contrast = (Math.max(lj, le) + 0.05) / (Math.min(lj, le) + 0.05);
  if (contrast < 2.4) ec.set(lj > 0.18 ? 0x17181c : 0xece4d2);
  for (let mi = 0; mi < rig.meshes.length; mi++) {
    const C = rig.meshes[mi].geometry.attributes.color, R = rig.roles[mi], a = C.array; let any = false;
    for (let i = 0; i < R.length; i++) { const k = R[i]; if (k < 0) continue; const c = roleCols[k]; a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; any = true; }
    if (any) C.needsUpdate = true;
  }
  setHeadwear(!!outfit.cap, riding);
}
/** Wear an outfit: {id, jacket: 0xRRGGBB, trim, pants, shoes, cap: bool} (missing fields = the default look). Remembered in G.store. */
export function setOutfit(o, save = true) {
  const d = DEFAULT_OUTFIT, src = o || d;
  outfit = { id: String(src.id || 'custom'), jacket: hexOf(src.jacket, d.jacket), trim: hexOf(src.trim, d.trim), pants: hexOf(src.pants, d.pants),
    shoes: hexOf(src.shoes, d.shoes), cap: !!src.cap };
  if (G.player) G.player.outfit = outfit;
  applyOutfit();
  if (save) { try { G.store && G.store.set && G.store.set('outfit', outfit); } catch (e) { /* storage refused: memory only */ } }
  return { ...outfit };
}
/** The outfit being worn (a copy). */
export function getOutfit() { return { ...outfit }; }
/** True while the player rides a motorbike (the hero is visible on the seat). */
export function isRiding() { return riding; }

function makeBlob() {
  const tex = canvasTex(64, 64, (c, w, h) => {
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(0.5, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }, { srgb: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 2; m.layers.set(LAYER.FX); m.frustumCulled = false;
  return m;
}

// ═════════════════════════ init ═════════════════════════
export function init() {
  const group = new THREE.Group(); group.name = 'player';
  rig = buildRig(group);
  handAnchor();
  G.scene.add(group);
  G.on('attack', d => { // combat.js aims a strike (auto-aim, shuriken cone): turn to face it quickly
    const p = G.player; if (!p || p.inVehicle || !d || typeof d.yaw !== 'number' || !isFinite(d.yaw)) return;
    atkYaw = d.yaw; atkYawT = 0.14;
  });
  blob = makeBlob(); G.scene.add(blob);
  group.rotation.order = 'YXZ'; // yaw, then pitch / roll (the bike frame); identical to before on foot
  G.player = { pos: group.position, yaw: POI.start.yaw, vel: new THREE.Vector3(), speed: 0, inVehicle: null, health: 100, state: 'foot', group, dead: false, camMode: 0, lastHit: -99,
    room: null, riding: false, outfit, runBoost: null, airborne: false, runOn: false };
  try { runOn = !!(G.store && G.store.get && G.store.get('runOn', false)); } catch (e) { runOn = false; }
  G.player.runOn = runOn;
  teleport(POI.start.x, POI.start.z, POI.start.yaw);
  poseIdle(pose, 0); cur.set(pose); applyPose();
  let saved = null; try { saved = G.store && G.store.get ? G.store.get('outfit', null) : null; } catch (e) { saved = null; }
  setOutfit(saved && typeof saved === 'object' ? saved : DEFAULT_OUTFIT, false);
  G.on('newgame', () => { setOutfit(DEFAULT_OUTFIT, true); if (G.player) G.player.runBoost = null; });
  G.on('crash', d => { // a hard hit while riding a motorbike throws the rider off (handled at the start of the next update)
    const p = G.player, v = p && p.inVehicle; if (!v || !d || !riding || p.state !== 'drive') return;
    if ((d.vehicle === v || d.other === v) && (d.impulse || 0) > 8) throwImp = Math.max(throwImp, d.impulse);
  });

  const cv = G.renderer && G.renderer.domElement;
  if (cv) {
    const isLocked = () => document.pointerLockElement === cv;
    cv.addEventListener('mousedown', e => { if (e.button !== 0) return; drag.down = true; drag.moved = false; drag.sx = drag.lx = e.clientX; drag.sy = drag.ly = e.clientY; });
    addEventListener('mousemove', e => {
      if (!drag.down || isLocked() || !(e.buttons & 1)) { drag.lx = e.clientX; drag.ly = e.clientY; return; }
      const mx = e.movementX != null && (e.movementX || e.movementY) ? e.movementX : e.clientX - drag.lx;
      const my = e.movementY != null && (e.movementX || e.movementY) ? e.movementY : e.clientY - drag.ly;
      drag.lx = e.clientX; drag.ly = e.clientY;
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true;
      if (drag.moved) { drag.dx += mx; drag.dy += my; }
    });
    addEventListener('mouseup', e => { if (e.button !== 0 || !drag.down) return; drag.down = false; if (!drag.moved && !isLocked()) drag.click = true; });
  }
  G.on('crash', d => {
    const v = G.player && G.player.inVehicle; if (!v || !d) return;
    if (d.vehicle === v || d.other === v) shake = Math.max(shake, clamp((d.impulse || 0) / 14, 0.12, 1));
  });
  G.on('start', () => { // opening shot: from behind-right, crossing ahead, never into the corner building
    const p = G.player;
    drag.click = false; drag.dx = drag.dy = 0; // clicks / drags on the title screen are not a punch or a camera swing
    if (p && !p.inVehicle && Math.hypot(p.pos.x - POI.start.x, p.pos.z - POI.start.z) < 3) {
      let want = POI.start.yaw;
      try { // first night: look toward the car the objective sends you to, so the first step is the right one
        const ms = G.mods && G.mods.missions, o = ms && ms.getObjective ? ms.getObjective() : null;
        if (POI.starterCar && (!o || /car/i.test(o.text || ''))) {
          want = Math.atan2(POI.starterCar.x - p.pos.x, POI.starterCar.z - p.pos.z);
          planRoute(p.pos.x, p.pos.z, POI.starterCar.x, POI.starterCar.z);
          const w = routeAim(p.pos.x, p.pos.z);
          if (w) want = Math.atan2(w.x - p.pos.x, w.z - p.pos.z);
        }
      } catch (e) { console.error('[player.route]', e); }
      const cy = clearYaw(p.pos.x, p.pos.z, route.pts.length ? want : walkYaw(p.pos.x, p.pos.z, want));
      p.yaw = cy; p.group.rotation.y = p.yaw; prevYaw = p.yaw;
      snapCamera(); camYaw = cy; camPitch = 0.26; shoulderS = 1; shoulderK = 2.6; startWide = true; // opening: higher, swung wide over the right shoulder, away from the corner shop front
    } else snapCamera();
    startBlend(1.6);
  });
}

// ═════════════════════════ walking route (first-night guide) ═════════════════════════
// A* over a 0.35 m grid that prefers pavement and crosswalks, string-pulled into a few waypoints. The missions chevron
// points straight at its target; while the target is the starter car and we are on foot, updateCamera re-aims that
// chevron at the next waypoint, so following the arrow never walks you into a fence or a vending machine.
const route = { pts: [], i: 0, tx: NaN, tz: NaN, planT: -99, seeT: -99 };
const RC = 0.35;
function cellCost(x, z) {
  if (isBlocked(x, z, 0.18, MIN_H)) return 0;
  const sf = surfaceAt(x, z);
  if (sf === 'water' || sf === 'out') return 0;
  let c = isBlocked(x, z, 0.75, MIN_H) ? (isBlocked(x, z, 0.33, MIN_H) ? 7 : 2.4) : 1; // squeezing past something: allowed, but costly
  if (sf === 'sidewalk' && (surfaceAt(x + 0.8, z) === 'road' || surfaceAt(x - 0.8, z) === 'road' || surfaceAt(x, z + 0.8) === 'road' || surfaceAt(x, z - 0.8) === 'road')) c *= 1.8; // stay off the kerb edge
  if (sf === 'road') {
    let cw = false;
    for (const r of ZROADS) if (Math.abs(z - r.c) <= r.hw) for (const q of XROADS) { const e = Math.abs(x - q.c) - q.hw; if (e >= CW_GAP && e <= CW_GAP + CW_W) cw = true; }
    for (const r of XROADS) if (Math.abs(x - r.c) <= r.hw) for (const q of ZROADS) { const e = Math.abs(z - q.c) - q.hw; if (e >= CW_GAP && e <= CW_GAP + CW_W) cw = true; }
    c *= cw ? 1.5 : 6;
  }
  return c;
}
/** Clear for a walking body: centre line and both shoulders. */
function walkClear(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 1e-3) return true;
  const ox = dz / l * 0.36, oz = -dx / l * 0.36;
  return segmentHit(ax, az, bx, bz, MIN_H) >= 1 && segmentHit(ax + ox, az + oz, bx + ox, bz + oz, MIN_H) >= 1 && segmentHit(ax - ox, az - oz, bx - ox, bz - oz, MIN_H) >= 1;
}
function planRoute(sx, sz, tx, tz) {
  route.pts.length = 0; route.i = 0; route.tx = tx; route.tz = tz; route.planT = G.time || 0;
  const x0 = Math.min(sx, tx) - 14, z0 = Math.min(sz, tz) - 14;
  const W = Math.ceil((Math.abs(tx - sx) + 28) / RC), H = Math.ceil((Math.abs(tz - sz) + 28) / RC), N = W * H;
  if (N > 90000) return false;
  const cost = new Float32Array(N).fill(-1), g = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const idx = (x, z) => clamp(Math.round((z - z0) / RC), 0, H - 1) * W + clamp(Math.round((x - x0) / RC), 0, W - 1);
  const cc = i => { if (cost[i] < 0) cost[i] = cellCost(x0 + (i % W) * RC, z0 + Math.floor(i / W) * RC); return cost[i]; };
  const s0 = idx(sx, sz), goal = idx(tx, tz), gx = goal % W, gz = Math.floor(goal / W);
  const heap = [], hf = [];
  const push = (i, f) => { let k = heap.length; heap.push(i); hf.push(f); while (k > 0) { const pk = (k - 1) >> 1; if (hf[pk] <= f) break; heap[k] = heap[pk]; hf[k] = hf[pk]; k = pk; } heap[k] = i; hf[k] = f; };
  const pop = () => {
    const top = heap[0], li = heap.pop(), lf = hf.pop(); const n = heap.length; if (!n) return top;
    let k = 0; for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && hf[c + 1] < hf[c]) c++; if (hf[c] >= lf) break; heap[k] = heap[c]; hf[k] = hf[c]; k = c; }
    heap[k] = li; hf[k] = lf; return top;
  };
  g[s0] = 0; push(s0, 0);
  let found = false, iter = 0;
  while (heap.length && iter++ < 120000) {
    const i = pop(); if (closed[i]) continue; closed[i] = 1;
    if (i === goal || (Math.abs(i % W - gx) <= 3 && Math.abs(Math.floor(i / W) - gz) <= 3)) { found = true; route._end = i; break; }
    const ix = i % W, iz = Math.floor(i / W);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dz) continue;
      const nx = ix + dx, nz = iz + dz; if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
      const j = nz * W + nx; if (closed[j]) continue;
      const c = cc(j); if (c <= 0 && j !== goal) continue;
      if (dx && dz && (cc(iz * W + nx) <= 0 || cc(nz * W + ix) <= 0)) continue; // no corner cutting
      const ng = g[i] + (dx && dz ? 1.4142 : 1) * RC * Math.max(c, 1);
      if (ng < g[j]) { g[j] = ng; from[j] = i; push(j, ng + Math.hypot(nx - gx, nz - gz) * RC); }
    }
  }
  if (!found) return false;
  const cells = []; for (let i = route._end; i >= 0; i = from[i]) cells.push(i); cells.reverse();
  const P = cells.map(i => ({ x: x0 + (i % W) * RC, z: z0 + Math.floor(i / W) * RC, g: g[i] }));
  P[0].x = sx; P[0].z = sz;
  // string-pull: skip ahead while the straight line is walkable and costs about what the A* path cost
  const lineCost = (a, b) => {
    const l = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(l / RC)); let sum = 0;
    for (let k = 0; k < n; k++) { const u = (k + 0.5) / n, c = cc(idx(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u)); if (c <= 0) return 1e9; sum += c; }
    return sum * l / n;
  };
  const out = [P[0]];
  let a = 0;
  while (a < P.length - 1) {
    let b = a + 1;
    while (b + 1 < P.length && walkClear(P[a].x, P[a].z, P[b + 1].x, P[b + 1].z) && lineCost(P[a], P[b + 1]) <= (P[b + 1].g - P[a].g) * 1.06 + 0.3) b++;
    out.push(P[b]); a = b;
  }
  for (const q of out) route.pts.push({ x: q.x, z: q.z });
  route.i = Math.min(1, route.pts.length - 1);
  return true;
}
/** The waypoint to aim at from (x, z): the furthest of the next few that is in clear view. Advances route.i. */
function routeAim(x, z) {
  const R = route.pts; if (R.length < 2) return null;
  while (route.i < R.length - 1 && Math.hypot(R[route.i].x - x, R[route.i].z - z) < 1.6) route.i++;
  for (let k = Math.min(R.length - 1, route.i + 3); k > route.i; k--) if (walkClear(x, z, R[k].x, R[k].z)) { route.i = k; break; }
  return R[route.i];
}
function distToRoute(x, z) {
  const R = route.pts; let best = 1e9;
  for (let k = Math.max(1, route.i - 1); k <= Math.min(R.length - 1, route.i + 1); k++) {
    const a = R[k - 1], b = R[k], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const u = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1); best = Math.min(best, Math.hypot(a.x + dx * u - x, a.z + dz * u - z));
  }
  return best;
}
let chevron = null, chevYaw = 0, chevOn = false, objT = -99, objCar = false;
/** Re-aim the missions guide chevron along the walking route (on foot, starter-car objective only). */
function steerChevron(dt) {
  const p = G.player;
  if (!chevron) { if (G.frame % 60 === 0 && G.scene) chevron = G.scene.getObjectByName('missions.chevron') || null; if (!chevron) return; }
  if (G.time - objT > 0.5) {
    objT = G.time;
    try { const ms = G.mods && G.mods.missions, o = ms && ms.getObjective ? ms.getObjective() : null; objCar = !!(o && /your car/i.test(o.text || '')); } catch (_) { objCar = false; }
  }
  const sc = POI.starterCar;
  if (!objCar || !sc || p.inVehicle || p.state !== 'foot' || !chevron.visible || Math.hypot(sc.x - p.pos.x, sc.z - p.pos.z) < 14) { chevOn = false; return; }
  if (route.tx !== sc.x || route.tz !== sc.z || !route.pts.length || (distToRoute(p.pos.x, p.pos.z) > 5 && G.time - route.planT > 1.5)) {
    if (G.time - route.planT < 1.5 && route.tx === sc.x) { chevOn = false; return; }
    if (!planRoute(p.pos.x, p.pos.z, sc.x, sc.z)) { chevOn = false; return; }
  }
  let w = route.pts[route.i];
  if (G.time - route.seeT > 0.2) { route.seeT = G.time; w = routeAim(p.pos.x, p.pos.z) || w; }
  if (!w) { chevOn = false; return; }
  const yaw = Math.atan2(w.x - p.pos.x, w.z - p.pos.z);
  if (!chevOn) { chevYaw = chevron.rotation.y; chevOn = true; }
  chevYaw = dampAngle(chevYaw, yaw, 10, dt);
  const cy = Math.sin(chevYaw), cz = Math.cos(chevYaw), off = 1.6 + Math.sin(G.time * 3) * 0.12;
  chevron.rotation.y = chevYaw;
  chevron.position.set(p.pos.x + cy * off, groundY(p.pos.x + cy * off, p.pos.z + cz * off) + 0.06, p.pos.z + cz * off);
}

// ═════════════════════════ public API ═════════════════════════
/** A camera yaw near `want` whose 4.6 m boom (with the shoulder offset) is clear of walls. */
function clearYaw(x, z, want) {
  for (let i = 0; i <= 32; i++) {
    const d = (i & 1 ? 1 : -1) * Math.ceil(i / 2) * 0.1, y = want + d, fx = Math.sin(y), fz = Math.cos(y);
    const px = x - fz * CAM_SHOULDER, pz = z + fx * CAM_SHOULDER;
    if (segmentHit(x, z, px, pz, 0.6) >= 1 && segmentHit(px, pz, px - fx * 4.6, pz - fz * 4.6, 0.9) >= 1 &&
      !isBlocked(px - fx * 4.3, pz - fz * 4.3, 0.75, 0.9)) return y;
  }
  return want;
}
/** A heading near `want` along which the player can walk 12 m without bumping into anything (first W press goes somewhere). */
function walkYaw(x, z, want) {
  for (let i = 0; i <= 40; i++) {
    const y = want + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * 0.06, fx = Math.sin(y), fz = Math.cos(y), lx = fz * 0.36, lz = -fx * 0.36;
    if (segmentHit(x, z, x + fx * 12, z + fz * 12, MIN_H) >= 1 && segmentHit(x + lx, z + lz, x + lx + fx * 12, z + lz + fz * 12, MIN_H) >= 1 &&
      segmentHit(x - lx, z - lz, x - lx + fx * 12, z - lz + fz * 12, MIN_H) >= 1) return y;
  }
  return want;
}
/** Put the player on foot at a point (also used by police after 'busted' and by missions). */
export function teleport(x, z, yaw = 0, y) {
  const p = G.player; if (!p) return;
  if (p.inVehicle) releaseVehicle(p.inVehicle, true);
  let room = null;
  if (typeof y === 'number' && isFinite(y) && LAY.roomAt) room = LAY.roomAt(x, z, y) || null;
  const fy = room ? room.y : groundY(x, z);
  const far = Math.hypot(p.pos.x - x, p.pos.z - z) > 30 || Math.abs(p.pos.y - fy) > 4;
  if (room && room.upper) { x = clamp(x, room.x0 + 0.3, room.x1 - 0.3); z = clamp(z, room.z0 + 0.3, room.z1 - 0.3); }
  p.pos.set(x, fy, z); p.yaw = yaw; p.vel.set(0, 0, 0); p.speed = 0;
  p.state = 'foot'; p.dead = dead = false; p.group.visible = true; p.group.rotation.set(0, yaw, 0);
  airborne = false; vy = 0; punchT = -1; staggerT = -1; downT = 0; downW = 0; exitT = -1; enter.v = null; knockSlide = false; throwImp = 0;
  jumpKind = ''; prepT = -1; jumpBufT = 9; offGroundT = 0; jumpUsed = false; standV = null; vaultT = -1; vaultC = null; flinchT = -1;
  landT = 9; peakY = refY = fy; p.airborne = false;
  visOff.x = visOff.y = visOff.z = 0;
  setRoom(room || (LAY.roomAt ? LAY.roomAt(x, z, fy) || null : null));
  // rooms: the short room boom fits; clearYaw's 4.6 m street boom never does and swung the view sideways
  prevYaw = yaw; camYaw = curRoom ? yaw : clearYaw(x, z, yaw);
  camPitch = curRoom ? 0.1 : 0.16; camSmoothOk = false; orbitYaw = orbitPitch = 0; pivotY = p.pos.y + 1.45; footDist = curRoom ? ROOM_BOOM : CAM_FOOT_DIST;
  if (G.camera && !far) startBlend(0.6); else { blendT = 1; roomU = roomK = curRoom ? 1 : 0; }
}
/** Track the room the player stands in; emits 'room' {room, prev} on change. */
function setRoom(r) {
  const p = G.player; if (!p || r === curRoom) return;
  const prev = curRoom; curRoom = r; p.room = r;
  camSolids = r && r.upper ? (r.solids || []) : null;
  G.emit('room', { room: r, prev });
}
function trackRoom() {
  const p = G.player;
  let r = null;
  if (!p.inVehicle) {
    if (curRoom && curRoom.upper) r = curRoom;                 // upper rooms are sticky: only a teleport (the lift) leaves them
    else if (LAY.roomAt) r = LAY.roomAt(p.pos.x, p.pos.z, p.pos.y) || null;
  }
  setRoom(r);
}
const upperRoom = () => (curRoom && curRoom.upper ? curRoom : null);
/** Floor height under (x, z): the room floor while upstairs, else the street grid. */
function floorAt(x, z) { const u = upperRoom(); return u ? u.y : groundY(x, z); }
const _rh = { hit: false, nx: 0, nz: 0 };
/** Upper rooms: clamp to the room rectangle (0.3 m margin) and collide with its solids only (never the street grid). */
function resolveUpper(pos, r, rad) {
  _rh.hit = false; _rh.nx = 0; _rh.nz = 0;
  const S = r.solids || [];
  for (let it = 0; it < 2; it++) for (let k = 0; k < S.length; k++) {
    const b = S[k]; if (!b) continue;
    const qx = clamp(pos.x, b.x0, b.x1), qz = clamp(pos.z, b.z0, b.z1), dx = pos.x - qx, dz = pos.z - qz, d2 = dx * dx + dz * dz;
    if (d2 >= rad * rad) continue;
    if (d2 > 1e-9) { const d = Math.sqrt(d2); pos.x += dx / d * (rad - d); pos.z += dz / d * (rad - d); _rh.nx = dx / d; _rh.nz = dz / d; }
    else {
      const l = pos.x - b.x0, rg = b.x1 - pos.x, t = pos.z - b.z0, bt = b.z1 - pos.z, m = Math.min(l, rg, t, bt);
      if (m === l) { pos.x = b.x0 - rad; _rh.nx = -1; _rh.nz = 0; } else if (m === rg) { pos.x = b.x1 + rad; _rh.nx = 1; _rh.nz = 0; }
      else if (m === t) { pos.z = b.z0 - rad; _rh.nx = 0; _rh.nz = -1; } else { pos.z = b.z1 + rad; _rh.nx = 0; _rh.nz = 1; }
    }
    _rh.hit = true;
  }
  const m = 0.3;
  if (pos.x < r.x0 + m) { pos.x = r.x0 + m; _rh.hit = true; _rh.nx = 1; _rh.nz = 0; }
  if (pos.x > r.x1 - m) { pos.x = r.x1 - m; _rh.hit = true; _rh.nx = -1; _rh.nz = 0; }
  if (pos.z < r.z0 + m) { pos.z = r.z0 + m; _rh.hit = true; _rh.nx = 0; _rh.nz = 1; }
  if (pos.z > r.z1 - m) { pos.z = r.z1 - m; _rh.hit = true; _rh.nx = 0; _rh.nz = -1; }
  return _rh;
}
/** Seat the player in a vehicle immediately (missions / tests). */
export function putInVehicle(v) {
  const p = G.player; if (!p || !v) return;
  if (p.inVehicle && p.inVehicle !== v) releaseVehicle(p.inVehicle, true);
  const near = Math.hypot(p.pos.x - v.pos.x, p.pos.z - v.pos.z) < 25;
  takeOver(v);
  if (!near) { chaseYaw = v.yaw; blendT = 1; }
}
/** HUD prompt for the action available right now, or null. */
export function getPrompt() { return promptStr; }
/** Debug: the current walking-route waypoints and the planner's cost at a point. */
export function debugRoute(x, z) { return { pts: route.pts.map(q => [+q.x.toFixed(1), +q.z.toFixed(1)]), i: route.i, cost: x != null ? cellCost(x, z) : null }; }
/** Debug (tests): the combat layer and the weapon socket, in the chest frame. */
export function debugPose() {
  if (!rig || !anchor) return null;
  G.player.group.updateMatrixWorld(true);
  const sp = rig.spine, f = v => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
  const a = sp.worldToLocal(anchor.getWorldPosition(new THREE.Vector3())), tip = sp.worldToLocal(anchor.localToWorld(new THREE.Vector3(0, 0.8, 0)));
  const lh = sp.worldToLocal(rig.L.wr.localToWorld(new THREE.Vector3(0, -0.075, 0.014))), hd = sp.worldToLocal(rig.head.getWorldPosition(new THREE.Vector3()));
  const fl = rig.LL.an.getWorldPosition(new THREE.Vector3()), fr = rig.RL.an.getWorldPosition(new THREE.Vector3());
  return { feet: [fl.x, fl.y, fl.z, fr.x, fr.y, fr.z], cbW: +cbW.toFixed(3), atk: cbAtk, r: SMK.r.map(x => +x.toFixed(3)), l: SMK.l.map(x => +x.toFixed(3)), lw: +SMK.lw.toFixed(2), grip: f(a), tip: f(tip), leftHand: f(lh), head: f(hd), airborne, standV: !!standV, feetAbove: +feetAbove.toFixed(2) };
}
/** Round 3.1: run on / off (the toggle the run key flips on foot); remembered in G.store 'runOn'. */
export function setRun(on) {
  runOn = !!on; if (G.player) G.player.runOn = runOn;
  try { G.store && G.store.set && G.store.set('runOn', runOn); } catch (e) { /* memory only */ }
  G.emit && G.emit('runtoggle', { on: runOn });
}
/** Hurt the player. source: a Vehicle, a ped, {x,z}, or a string reason. */
export function damage(amount, source) {
  const p = G.player; if (!p || dead || !(amount > 0) || p.state === 'busted') return;
  p.health = Math.max(0, p.health - amount); p.lastHit = G.time;
  if (p.health <= 0) { die(source); return; }
  if (p.inVehicle || p.state !== 'foot') return;
  // a street fighter's punch (peds.js: damage(8, 'ped')) or any small hit: a short flinch, the camera stays calm
  if (source === 'ped' || amount < 12) { if (flinchT < 0 || flinchT > 0.12) { flinchT = 0; flinchS = Math.random() < 0.5 ? -1 : 1; } }
  else if (amount < 30) staggerT = 0;
}
/** The weapon socket in the right fist (combat.js parents the held weapon to it). Axes, in metres:
 *   origin = centre of the grip inside the fist; +Y = along the weapon from the grip toward the tip (lay a bat, blade or
 *   handle along +Y; the pommel end goes to −Y); +Z = the striking edge / face (a katana's cutting edge faces +Z);
 *   +X = the flat side. Scale 1. player.js turns it every frame so the weapon points where the pose wants it
 *   (it is hidden while driving, riding or getting in / out). Safe to call before init (it attaches when the rig exists). */
export function handAnchor() {
  if (!anchor) { anchor = new THREE.Object3D(); anchor.name = 'player.hand'; anchor.position.set(0, -0.075, 0.014); anchor.quaternion.copy(ANCHOR_REST); }
  if (rig && anchor.parent !== rig.R.wr) rig.R.wr.add(anchor);
  return anchor;
}
const ANCHOR_REST = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 - 0.2, 0, 0));

// ═════════════════════════ vehicles: in / out ═════════════════════════
function isWrecked(v) { return !v || v.removed || v.health <= 0 || v.wrecked === true; }
function doorPoint(v, side, out) { // side +1 = right-hand (driver) side, -1 = left
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw), off = v.halfW + 0.48;
  out.set(v.pos.x - c * off * side + s * 0.15, 0, v.pos.z + s * off * side + c * 0.15);
  return out;
}
function findCandidate() {
  const p = G.player; let best = null, bd = ENTER_RANGE;
  if (upperRoom() || airborne || feetAbove > 0.6) return null;   // on a car roof / a wall: jump down first
  for (const v of G.vehicles) {
    if (Math.abs((v.pos.y || 0) - p.pos.y) > 2.5) continue;
    if (isWrecked(v) || v.driver === 'player' || Math.abs(v.speed) > 3.5) continue;
    const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z;
    if (dx * dx + dz * dz > (v.radius + ENTER_RANGE) ** 2) continue;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw), lf = dx * s + dz * c, ll = dx * c - dz * s;
    const ex = Math.max(0, Math.abs(lf) - v.halfL), ey = Math.max(0, Math.abs(ll) - v.halfW);
    if (ex > 1.0) continue;               // from the sides (and corners), not from far in front / behind
    let d = Math.hypot(ex, ey);
    // prefer the car the player is meant to take (his own, a job car, the starter car while the guide points at it)
    const sc = POI.starterCar;
    if (v.owned || v.missionCar || (objCar && sc && Math.abs(v.pos.x - sc.x) + Math.abs(v.pos.z - sc.z) < 1.5)) d *= 0.55;
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}
function promptFor(v) {
  if (v.locked) return '展示車  Display car · buy it at the desk';
  const jack = v.driver === 'ai' || v.driver === 'police';
  const key = (jack ? 'j:' : 'e:') + v.type;
  let s = promptCache.get(key);
  if (!s) { const n = (v.spec && v.spec.name) || 'Car'; s = jack ? `F  奪う  Take · ${n}` : (v.spec && v.spec.bike ? `F  乗る  Ride · ${n}` : `F  乗る  Get in · ${n}`); promptCache.set(key, s); }
  return s;
}
function beginEnter(v) {
  const p = G.player;
  enter.v = v; enter.t = 0; enter.phase = 'approach';
  enter.jack = v.driver === 'ai' || v.driver === 'police' ? v.driver : null;
  if (enter.jack) G.emit('carjack', { vehicle: v, wasDriver: enter.jack });
  p.state = 'enter'; punchT = -1;
}
const isBike = v => !!(v && v.spec && v.spec.bike);
function takeOver(v) {
  const p = G.player;
  if (blendT >= 1) startBlend(0.9);
  v.driver = 'player'; v.kinematic = false; v.parked = false;
  if (v.controls) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.handbrake = false; v.controls.horn = false; }
  const bike = isBike(v);
  p.inVehicle = v; p.state = 'drive'; p.group.visible = bike; blob.visible = false; enter.v = null;
  airborne = false; p.airborne = false; standV = null; vaultT = -1; vaultC = null; prepT = -1; jumpKind = ''; cbW = 0; if (anchor) anchor.visible = false;
  p.pos.copy(v.pos); p.yaw = v.yaw;
  chaseYaw = camYaw; prevCarYaw = v.yaw; chaseDist = bike ? 5 : 6; chaseY = v.pos.y; orbitYaw = orbitPitch = 0;
  boostK = kick = driftOff = 0; prevBoost = 0;
  if (bike) startRide(v); else riding = false;
  p.riding = riding;
  setRoom(null);
  G.emit('enterVehicle', { vehicle: v });
}
/** Hand the car back to nobody (no animation). */
function releaseVehicle(v, emit) {
  const p = G.player;
  if (v.driver === 'player') v.driver = null;
  if (v.controls) { v.controls.throttle = 0; v.controls.steer = 0; v.controls.horn = false; v.controls.handbrake = Math.abs(v.speed) < 1.5; }
  p.inVehicle = null; p.group.visible = true; blob.visible = true;
  if (riding) endRide();
  if (emit) G.emit('exitVehicle', { vehicle: v });
}

// ═════════════════════════ motorbikes: the hero on the seat ═════════════════════════
// Contact points in the vehicle frame (x = left, y = up, z = forward), matching the bikes' own rider figure in vehicles.js.
const RIDE_PTS = {
  bike: { hip: [0, 0.95, -0.27], sh: [0, 1.24, 0.06], hand: [0.29, 0.99, 0.47], knee: [0.2, 0.83, 0.08], foot: [0.14, 0.45, -0.18] },
  scooter: { hip: [0, 0.86, -0.3], sh: [0, 1.36, -0.22], hand: [0.3, 1.05, 0.36], knee: [0.17, 0.88, 0.14], foot: [0.12, 0.36, 0.13] },
  pbike: { hip: [0, 0.97, -0.3], sh: [0, 1.46, -0.17], hand: [0.33, 1.1, 0.42], knee: [0.21, 0.9, 0.12], foot: [0.16, 0.46, -0.08] },
};
function ridePts(v) {
  const P = RIDE_PTS[v.type]; if (P) return P;
  const r = (v.spec && v.spec.rider) || { y: 0.9, z: -0.25 }; // unknown bike type: build points from its seat
  return { hip: [0, r.y + 0.05, r.z - 0.03], sh: [0, r.y + 0.4, r.z + 0.18], hand: [0.3, r.y + 0.14, r.z + 0.68], knee: [0.19, r.y - 0.05, r.z + 0.36], foot: [0.14, r.y - 0.47, r.z + 0.1] };
}
/** Solve (once per bike type) a seated pose whose hands reach the bars and feet the pegs, on the real rig. */
const _rv = new THREE.Vector3(), _rt = new THREE.Vector3();
function solveRide(v) {
  const key = v.type; let R = ridePoses.get(key); if (R) return R;
  const P = ridePts(v), r = (v.spec && v.spec.rider) || null;
  const seatY = (r ? r.y : P.hip[1] - 0.05) + 0.135 - HIP_H, seatZ = P.hip[2];
  const lean = Math.atan2(P.sh[2] - P.hip[2], P.sh[1] - P.hip[1]);
  const o = new Float32Array(NCH); poseBase(o);
  o[SP_RX] = lean * 0.95; o[HIPS_RX] = lean * 0.12; o[NK_RX] = -lean * 0.45; o[HD_RX] = -lean * 0.5 + 0.05;
  o[L_SH_X] = -1.0; o[R_SH_X] = -1.0; o[L_EL] = -0.5; o[R_EL] = -0.5; o[L_SH_Z] = 0.25; o[R_SH_Z] = -0.25;
  o[L_HIP_X] = -1.3; o[R_HIP_X] = -1.3; o[L_KNEE] = 1.8; o[R_KNEE] = 1.8; o[L_HIP_Z] = 0.12; o[R_HIP_Z] = -0.12;
  // solve on the real rig with the group at the origin (= the vehicle frame)
  const g = G.player.group, sp = _v3.copy(g.position), sr = g.rotation.y, svx = g.rotation.x, svz = g.rotation.z, sv = rig.fall.visible;
  const sSeat = { ...seat };
  g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); seat.x = 0; seat.y = seatY; seat.z = seatZ;
  const keep = new Float32Array(cur); cur.set(o);
  const evalErr = (chs, fn) => { applyPose(); g.updateMatrixWorld(true); return fn(); };
  const dist2 = (obj, off, t) => { obj.localToWorld(_rv.copy(off)); return _rv.distanceToSquared(_rt.set(t[0], t[1], t[2])); };
  const OFF0 = new THREE.Vector3(0, 0, 0), HAND = new THREE.Vector3(0, -0.06, 0.012), ANK = new THREE.Vector3(0, 0, 0);
  const limbs = [
    { chs: [L_SH_X, L_SH_Z, L_EL, L_SH_Y], err: () => dist2(rig.L.wr, HAND, P.hand) },
    { chs: [R_SH_X, R_SH_Z, R_EL, R_SH_Y], err: () => dist2(rig.R.wr, HAND, [-P.hand[0], P.hand[1], P.hand[2]]) },
    { chs: [L_HIP_X, L_HIP_Z, L_KNEE], err: () => dist2(rig.LL.kn, OFF0, P.knee) * 0.6 + dist2(rig.LL.an, ANK, [P.foot[0], P.foot[1] + 0.07, P.foot[2] + 0.02]) },
    { chs: [R_HIP_X, R_HIP_Z, R_KNEE], err: () => dist2(rig.RL.kn, OFF0, [-P.knee[0], P.knee[1], P.knee[2]]) * 0.6 + dist2(rig.RL.an, ANK, [-P.foot[0], P.foot[1] + 0.07, P.foot[2] + 0.02]) },
  ];
  for (const L of limbs) {
    let best = evalErr(L.chs, L.err), step = 0.3;
    for (let it = 0; it < 70 && step > 0.004; it++) {
      let improved = false;
      for (const ch of L.chs) for (const sg of [1, -1]) {
        const old = cur[ch]; cur[ch] = old + sg * step;
        const e = evalErr(L.chs, L.err);
        if (e < best) { best = e; improved = true; } else cur[ch] = old;
      }
      if (!improved) step *= 0.5;
    }
  }
  // flat feet on the pegs, wrists in line
  cur[L_ANK] = -(cur[L_HIP_X] + cur[L_KNEE] + cur[HIPS_RX]) + 0.1; cur[R_ANK] = -(cur[R_HIP_X] + cur[R_KNEE] + cur[HIPS_RX]) + 0.1;
  R = { pose: new Float32Array(cur), seatY, seatZ, lean };
  ridePoses.set(key, R);
  cur.set(keep); seat.x = sSeat.x; seat.y = sSeat.y; seat.z = sSeat.z;
  g.position.copy(sp); g.rotation.set(svx, sr, svz); rig.fall.visible = sv; applyPose(); g.updateMatrixWorld(true);
  return R;
}
function startRide(v) {
  const R = solveRide(v);
  riding = true; rideV = v; rideType = v.type;
  seat.x = 0; seat.y = R.seatY; seat.z = R.seatZ;
  setHeadwear(!!outfit.cap, true);
}
function endRide() {
  riding = false; rideV = null; seat.x = seat.y = seat.z = 0;
  const p = G.player; if (p) { p.riding = false; p.group.rotation.set(0, p.yaw, 0); }
  setHeadwear(!!outfit.cap, false);
}
/** Called from updateCamera (after vehicles moved): pose and place the rider on the bike this frame. */
function updateRider(dt, v) {
  const p = G.player, R = ridePoses.get(v.type) || solveRide(v);
  const as = Math.abs(v.speed || 0), lean = v.lean || 0;
  pose.set(R.pose);
  const fs = clamp(as / 60, 0, 1);
  // tuck down at speed (sport bikes most), head up to see the road, body into the turn
  const tuck = (v.type === 'bike' ? 0.16 : 0.07) * fs;
  pose[SP_RX] += tuck; pose[NK_RX] -= tuck * 0.8; pose[HD_RX] -= tuck * 0.4;
  pose[L_EL] -= tuck * 0.9; pose[R_EL] -= tuck * 0.9; pose[L_SH_X] += tuck * 0.35; pose[R_SH_X] += tuck * 0.35;
  pose[SP_RZ] += clamp(lean * 0.22, -0.16, 0.16); pose[HD_RY] = clamp(-(v.controls ? v.controls.steer : 0) * 0.18, -0.2, 0.2);
  pose[BODY_Y] = Math.sin(G.time * 31) * 0.003 * fs;
  if (mountT < MOUNT_T) { const w = Math.sin(Math.PI * mountT / MOUNT_T); pose[L_HIP_Z] += 0.85 * w; pose[L_HIP_X] -= 0.5 * w; pose[L_KNEE] -= 0.6 * w; }
  // stopped: put the left foot down
  const still = 1 - smoothstep(0.4, 1.6, as);
  if (still > 0.01) {
    tmp.set(pose);
    tmp[L_HIP_X] = -0.35; tmp[L_HIP_Z] = 0.38; tmp[L_KNEE] = 0.3; tmp[L_ANK] = 0.05;
    blendInto(pose, tmp, still);
  }
  const k = 1 - Math.exp(-18 * dt);
  for (let i = 0; i < NCH; i++) cur[i] += (pose[i] - cur[i]) * k;
  downW = 0;
  p.pos.copy(v.pos); p.yaw = v.yaw;
  p.group.rotation.set((v._tp || 0) + (v._pitch || 0), v.yaw, -lean);
  p.group.visible = true;
  decayVisOff(dt);
  applyPose();
  if (blob) blob.visible = false;
}
function decayVisOff(dt) {
  const f = Math.exp(-13 * dt); visOff.x *= f; visOff.y *= f; visOff.z *= f;
  if (Math.abs(visOff.x) + Math.abs(visOff.y) + Math.abs(visOff.z) < 1e-3) visOff.x = visOff.y = visOff.z = 0;
}
/** Thrown off the bike by a hard crash: leave it, fly on with the bike's speed, tumble, land hurt (never an instant kill below ~120 km/h). */
function throwOff(v, imp) {
  const p = G.player;
  const sx = bikeVX, sz = bikeVZ, sp = Math.hypot(sx, sz);
  const seatH = v.pos.y + ((v.spec && v.spec.rider && v.spec.rider.y) || 0.9);
  releaseVehicle(v, false);
  p.pos.set(v.pos.x, seatH, v.pos.z);
  resolveCircle(p.pos, RADIUS, MIN_H);
  const k = Math.min(1, 24 / Math.max(1, sp)) * 0.7;               // fly on, but not across the whole ward
  p.vel.set(sx * k, 0, sz * k);
  p.yaw = sp > 1 ? Math.atan2(sx, sz) : v.yaw;
  airborne = true; vy = 2.2 + Math.min(4, imp * 0.08); prevYaw = p.yaw; jumpKind = ''; peakY = p.pos.y;
  p.state = 'foot'; knockDown();
  camYaw = p.yaw; footDist = CAM_FOOT_DIST; pivotY = p.pos.y + 0.6; camSmoothOk = false; startBlend(0.5);
  G.emit('exitVehicle', { vehicle: v });
  let dmg = (imp - 6) * 2.3 + 8;
  if (imp < 33.5) dmg = Math.min(dmg, 78);                           // below ~120 km/h: hurts a lot, never kills from full health
  damage(dmg, 'crash');
  shake = Math.max(shake, 0.55);
  if (G.input && G.input.rumble) { try { G.input.rumble(260, 1, 0.6); } catch (e) { /* no pad */ } }
}
function vehicleOverlap(x, z, skip) {
  for (const o of G.vehicles) {
    if (o === skip || o.removed) continue;
    const dx = x - o.pos.x, dz = z - o.pos.z, s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    if (Math.abs(dx * s + dz * c) < o.halfL + RADIUS && Math.abs(dx * c - dz * s) < o.halfW + RADIUS) return true;
  }
  return false;
}
function doExit(safe) {
  const p = G.player, v = p.inVehicle; if (!v) return;
  const spd = Math.abs(v.speed || 0);
  const wasRiding = riding;
  let seatWX = 0, seatWY = 0, seatWZ = 0;
  if (wasRiding) { const s = Math.sin(v.yaw), c = Math.cos(v.yaw); seatWX = v.pos.x + s * seat.z; seatWZ = v.pos.z + c * seat.z; seatWY = v.pos.y + seat.y; }
  let side = 0;
  for (const sd of [1, -1]) {
    doorPoint(v, sd, _v1);
    if (!isBlocked(_v1.x, _v1.z, RADIUS, MIN_H) && !vehicleOverlap(_v1.x, _v1.z, v)) { side = sd; break; }
  }
  if (side) doorPoint(v, side, _v1);
  else { // both doors blocked: climb out over the back
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    _v1.set(v.pos.x - s * (v.halfL + 0.55), 0, v.pos.z - c * (v.halfL + 0.55));
  }
  releaseVehicle(v, false);
  p.pos.set(_v1.x, groundY(_v1.x, _v1.z), _v1.z);
  resolveCircle(p.pos, RADIUS, MIN_H);
  exitBike = wasRiding ? v.type : '';
  if (wasRiding) { visOff.x = seatWX - p.pos.x; visOff.y = seatWY - p.pos.y; visOff.z = seatWZ - p.pos.z; } // glide off the seat, no pop
  trackRoom();
  camYaw = v.yaw; camPitch = 0.16; footDist = CAM_FOOT_DIST; pivotY = p.pos.y + 1.2; camSmoothOk = false; startBlend(0.75);
  if (!safe && spd > 5) { // bail out at speed: tumble
    const sd = side || 1;
    p.vel.set(v.vel.x * 0.7 - Math.cos(v.yaw) * 1.8 * sd, 0, v.vel.z * 0.7 + Math.sin(v.yaw) * 1.8 * sd);
    p.yaw = v.yaw + Math.PI; airborne = true; vy = 1.6; jumpKind = ''; peakY = p.pos.y;
    G.emit('exitVehicle', { vehicle: v });
    knockDown();
    damage((spd - 5) * 3.2 + 3, 'tumble');
    shake = Math.max(shake, 0.28);
    return;
  }
  p.vel.set(0, 0, 0); p.yaw = v.yaw; p.state = 'exit'; exitT = 0;
  G.emit('exitVehicle', { vehicle: v });
}

// ═════════════════════════ down / death ═════════════════════════
function knockDown() {
  const p = G.player;
  if (dead) return;
  p.state = 'down'; downT = 0; knockSlide = true; punchT = -1; staggerT = -1;
}
function die(source) {
  const p = G.player;
  if (p.inVehicle) { const v = p.inVehicle; doExit(true); if (v.controls) v.controls.throttle = 0; }
  const sx = source && (source.pos ? source.pos.x : source.x), sz = source && (source.pos ? source.pos.z : source.z);
  if (typeof sx === 'number' && typeof sz === 'number') p.yaw = Math.atan2(sx - p.pos.x, sz - p.pos.z);
  if (p.state !== 'down') downT = 0;
  p.state = 'down'; p.dead = dead = true; respawnT = 0; punchT = -1; staggerT = -1; enter.v = null; exitT = -1;
  p.health = 0;
  G.emit('wasted', { x: p.pos.x, z: p.pos.z });
}
function respawn() {
  const p = G.player;
  const fee = Math.round(G.money * 0.1);
  teleport(POI.hospital.x, POI.hospital.z, POI.hospital.yaw);
  p.health = 100; p.lastHit = G.time;
  if (fee > 0) G.addMoney(-fee, 'Hospital 病院');
  G.emit('respawn', { x: p.pos.x, z: p.pos.z });
}

// ═════════════════════════ round 3: surfaces, jumping, vaulting ═════════════════════════
// Collider heights (layout.js) are measured from the ground they stand on, so a top is groundY + c.h.
const HARD_TAG = /^bound|^railing/;   // the map edge: solid at every height, never jumped over or stood on
const NO_STAND = /ped|contact|sign|aframe|nobori|pole|tree|lamp|signal|bollard|gate|torii|pillar|post|fence|rail/;
const isHard = c => HARD_TAG.test(c.tag || '');
/** Low enough to pass over once the feet are above it (anything taller than LOW_MAX always blocks). */
const isLow = c => c.h > MIN_H && c.h <= LOW_MAX && !isHard(c);
/** Low and broad enough to stand on (not rails, posts, people or signs). */
const isStandable = c => isLow(c) && !NO_STAND.test(c.tag || '') && (c.t === 1 ? c.r >= 0.3 : Math.min(c.x1 - c.x0, c.z1 - c.z0) >= 0.4);
// vehicle roof span along the body as a fraction of its length (back −0.5 … front +0.5)
const ROOF_SPAN = { van: [-0.5, 0.36], bus: [-0.5, 0.5], kei: [-0.44, 0.2], keitruck: [0.085, 0.3], hatch: [-0.46, 0.1], suv: [-0.47, 0.13], taxi: [-0.28, 0.12], police: [-0.28, 0.12] };
const ROOF_DEF = [-0.3, 0.12];
/** Height above the vehicle's ground of the surface at body-frame (lf forward, ll left); −1 outside the footprint.
 * clampIn: measure at the nearest point of the footprint instead (side contact). Bikes: their full height (no standing). */
function vehTop(v, lf, ll, clampIn) {
  const hl = v.halfL || 2.2, hw = v.halfW || 0.85, s = v.spec || {};
  if (clampIn) { lf = clamp(lf, -hl + 0.06, hl - 0.06); ll = clamp(ll, -hw + 0.06, hw - 0.06); }
  else if (Math.abs(lf) > hl - 0.05 || Math.abs(ll) > hw - 0.05) return -1;
  const hgt = s.hgt || 1.45;
  if (s.bike) return hgt;
  const roof = s.roofH || hgt, bon = s.bonnetH || clamp(hgt * 0.6, 0.72, roof - 0.15);
  const z = ROOF_SPAN[v.type] || ROOF_DEF, u = lf / (2 * hl);
  if (u >= z[0] && u <= z[1]) return roof;
  // kei truck (vehicles.js profile): flat cab roof u 0.085…0.3, windscreen down to ≈1.0 at the nose, the cab's back is a
  // vertical wall, the bed is full of produce crates whose tops are at 1.03 (vehicles.js, crate y 0.875 ± 0.15) — before he
  // floated up to 0.75 m over the sloped windscreen and stood on a ramp behind the cab
  const kt = v.type === 'keitruck';
  if (u > z[1]) return lerp(roof, kt ? 1.0 : bon, clamp((u - z[1]) / (kt ? 0.14 : 0.13), 0, 1)); // windscreen down to the bonnet
  return lerp(roof, kt ? 1.03 : bon * 1.04, clamp((z[0] - u) / (kt ? 0.015 : 0.1), 0, 1)); // rear window to the boot / bed
}
let supV = null;
/** Highest surface under the point (x, z) whose top is at most maxY: the floor, a standable low collider or a vehicle
 * (then supV = that vehicle). Upper rooms: their floor only. */
function supportAt(x, z, maxY) {
  supV = null;
  const u = upperRoom(); if (u) return u.y;
  const g0 = groundY(x, z); let best = g0;
  const near = collidersIn(x - 0.1, z - 0.1, x + 0.1, z + 0.1);
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (!isStandable(c)) continue;
    const top = g0 + c.h; if (top <= best || top > maxY) continue;
    if (c.t === 1) { const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz > (c.r + 0.1) ** 2) continue; }
    else if (x < c.x0 - 0.1 || x > c.x1 + 0.1 || z < c.z0 - 0.1 || z > c.z1 + 0.1) continue;
    best = top;
  }
  const V = G.vehicles, pv = G.player && G.player.inVehicle;
  for (let i = 0; i < V.length; i++) {
    const v = V[i]; if (!v || v.removed || v === pv || (v.spec && v.spec.bike)) continue;
    const dx = x - v.pos.x, dz = z - v.pos.z, rr = (v.radius || 3) + 0.2;
    if (dx * dx + dz * dz > rr * rr) continue;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw), h = vehTop(v, dx * s + dz * c, dx * c - dz * s, false);
    if (h < 0) continue;
    const top = (v.pos.y || 0) + h; if (top <= best || top > maxY) continue;
    best = top; supV = v;
  }
  return best;
}
/** Push out of the map-edge colliders whatever the height (resolveCircle skips them once the feet are above them). */
function hardPush(pos, rad, res) {
  const near = collidersIn(pos.x - rad, pos.z - rad, pos.x + rad, pos.z + rad);
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (!isHard(c)) continue;
    let nx = 0, nz = 0, depth = 0;
    if (c.t === 1) {
      const dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), rr = rad + c.r; if (d >= rr) continue;
      if (d > 1e-6) { nx = dx / d; nz = dz / d; } else nx = 1; depth = rr - d;
    } else {
      const qx = clamp(pos.x, c.x0, c.x1), qz = clamp(pos.z, c.z0, c.z1), dx = pos.x - qx, dz = pos.z - qz, d2 = dx * dx + dz * dz;
      if (d2 >= rad * rad) continue;
      if (d2 > 1e-9) { const d = Math.sqrt(d2); nx = dx / d; nz = dz / d; depth = rad - d; }
      else { const l = pos.x - c.x0, rg = c.x1 - pos.x, t = pos.z - c.z0, b = c.z1 - pos.z, m = Math.min(l, rg, t, b);
        if (m === l) nx = -1; else if (m === rg) nx = 1; else if (m === t) nz = -1; else nz = 1; depth = m + rad; }
    }
    pos.x += nx * depth; pos.z += nz * depth;
    if (res) { res.hit = true; res.nx = nx; res.nz = nz; }
  }
}
/** Street collision for the body at the current height: colliders whose top is under minH are passed over. */
function resolveWorld(minH) {
  const p = G.player;
  let vh = 0; if (vaultC) { vh = vaultC.h; vaultC.h = 0; }          // the rail being vaulted (restored at once)
  const r = resolveCircle(p.pos, RADIUS, minH);
  if (vaultC) vaultC.h = vh;
  if (minH > MIN_H + 0.05) hardPush(p.pos, RADIUS, r);
  return r;
}
/** The highest the top of the head may go here: the ceiling of the room he is in, else none. */
function ceilingAt() { return curRoom ? curRoom.y + (curRoom.h || 2.9) : 1e9; }
/** Doorways are carved through the whole height of the collision grid, so the wall above a door (the lintel) is
 * enforced here: with the head above the door head he cannot pass through the door slot (pushed back to his side). */
function doorLintel(px, pz) {
  const p = G.player, R = LAY.ROOMS; if (!R) return;
  for (let i = 0; i < R.length; i++) {
    const r = R[i], d = r && r.door; if (!d || r.upper || !(d.w > 0)) continue;
    const dx = p.pos.x - d.x, dz = p.pos.z - d.z; if (dx * dx + dz * dz > 9) continue;
    if (p.pos.y + HEAD_H <= r.y + DOOR_HEAD) continue;
    const nx = d.nx || 0, nz = d.nz || 0, tx = -nz, tz = nx;
    if (Math.abs(dx * tx + dz * tz) > d.w / 2 + RADIUS) continue;
    // wall thickness: from the facade line to the room's inner rectangle
    const ext = Math.max((r.x0 - d.x) * nx, (r.x1 - d.x) * nx) + Math.max((r.z0 - d.z) * nz, (r.z1 - d.z) * nz);
    const wt = ext < 0 ? Math.min(1.2, -ext) : 0.3;
    const sNow = dx * nx + dz * nz, sPrev = (px - d.x) * nx + (pz - d.z) * nz;
    if (sNow > RADIUS || sNow < -wt - RADIUS) continue;
    if (sPrev <= RADIUS && sPrev >= -wt - RADIUS) {          // already under the lintel (jumped in the doorway): bump the head
      p.pos.y = Math.max(r.y, r.y + DOOR_HEAD - HEAD_H); if (vy > 0) vy = 0; continue;
    }
    const out = sPrev > 0 ? RADIUS : -wt - RADIUS, push = out - sNow;
    p.pos.x += nx * push; p.pos.z += nz * push;
    const vn = p.vel.x * nx + p.vel.z * nz; if (vn * push < 0) { p.vel.x -= nx * vn; p.vel.z -= nz * vn; }
  }
}
/** First t in [0, 1] where the segment a→a+d touches collider c grown by r (2 = no touch). */
function rayGrown(c, ax, az, dx, dz, r) {
  if (c.t === 1) {
    const fx = ax - c.x, fz = az - c.z, a = dx * dx + dz * dz, b = 2 * (fx * dx + fz * dz), cc = fx * fx + fz * fz - (c.r + r) ** 2;
    const disc = b * b - 4 * a * cc; if (disc < 0 || a < 1e-9) return 2;
    const t = (-b - Math.sqrt(disc)) / (2 * a); return t >= 0 && t <= 1 ? t : 2;
  }
  let t0 = 0, t1 = 1;
  const x0 = c.x0 - r, x1 = c.x1 + r, z0 = c.z0 - r, z1 = c.z1 + r;
  if (Math.abs(dx) < 1e-9) { if (ax < x0 || ax > x1) return 2; } else { let a = (x0 - ax) / dx, b = (x1 - ax) / dx; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
  if (Math.abs(dz) < 1e-9) { if (az < z0 || az > z1) return 2; } else { let a = (z0 - az) / dz, b = (z1 - az) / dz; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
  return t0 <= t1 && t0 > 0 ? t0 : 2;
}
/** Running at a thin, low obstacle (guard rail, park fence, bollard): hop it with a hand on top. */
function tryVault(wx, wz, wm) {
  const p = G.player, sp = Math.hypot(p.vel.x, p.vel.z);
  if (sp < 5.2 || wm < 0.5) return false;
  const dx = p.vel.x / sp, dz = p.vel.z / sp; if (dx * wx / wm + dz * wz / wm < 0.8) return false;
  const L = 1.6, ax = p.pos.x, az = p.pos.z, g0 = groundY(ax, az), feet = p.pos.y - g0;
  const near = collidersIn(Math.min(ax, ax + dx * L) - 0.5, Math.min(az, az + dz * L) - 0.5, Math.max(ax, ax + dx * L) + 0.5, Math.max(az, az + dz * L) + 0.5);
  let best = null, bt = 2;
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (!isLow(c) || isStandable(c) || c.h <= feet + MIN_H || c.h > feet + 1.25) continue;
    const t = rayGrown(c, ax, az, dx * L, dz * L, RADIUS); if (t < bt) { bt = t; best = c; }
  }
  if (!best || bt * L < 0.35) return false;
  const land = bt * L + 1.4, lx = ax + dx * land, lz = az + dz * land;
  // a clear landing and nothing taller than the rail in between
  if (isBlocked(lx, lz, RADIUS, MIN_H) || segmentHit(ax, az, lx, lz, best.h + 0.05) < 1 || surfaceAt(lx, lz) === 'water' || surfaceAt(lx, lz) === 'out') return false;
  airborne = true; jumpKind = 'vault'; vy = Math.sqrt(2 * G_UP * (best.h - feet + 0.42)); jumpUsed = true; prepT = -1;
  vaultC = best; vaultT = 0; vaultSide = Math.sin(phase) > 0 ? 1 : -1; peakY = p.pos.y; launchSp = sp; airRun = 1; standV = null;
  return true;
}
function launchJump() {
  const p = G.player;
  prepT = -1; jumpBufT = 9; jumpUsed = true; airborne = true; jumpKind = 'jump'; vy = V_JUMP; vaultT = -1; vaultC = null;
  if (standV && !standV.removed) { // jumping off a moving car keeps its speed
    const v = standV; let vx = v.vel ? v.vel.x : 0, vz = v.vel ? v.vel.z : 0;
    if (Math.abs(vx) + Math.abs(vz) < 0.01 && Math.abs(v.speed || 0) > 0.1) { vx = Math.sin(v.yaw) * v.speed; vz = Math.cos(v.yaw) * v.speed; }
    p.vel.x += clamp(vx, -14, 14); p.vel.z += clamp(vz, -14, 14);
  }
  const hs = Math.hypot(p.vel.x, p.vel.z);
  if (hs > 5.2) { p.vel.x *= RUN_JUMP_K; p.vel.z *= RUN_JUMP_K; }
  launchSp = hs * (hs > 5.2 ? RUN_JUMP_K : 1); airRun = clamp((hs - 3) / 4, 0, 1); airMirror = Math.sin(phase) < 0;
  peakY = p.pos.y; standV = null;
}
function land(sy, st) {
  const p = G.player, impact = -vy, drop = peakY - sy;
  p.pos.y = sy; airborne = false; vy = 0; offGroundT = 0; jumpUsed = false; jumpKind = '';
  standV = supV; vaultT = -1; vaultC = null;
  if (supV) { try { VEH.landOn?.(supV, p.pos.x, p.pos.z, impact); } catch (e) { /* vehicles.js without it */ } }
  landK = st === 'down' ? 0 : clamp((impact - 3) / 12, 0.15, 1); landT = 0; landDur = 0.2 + 0.22 * landK;
  if (st === 'foot' && drop > FALL_SAFE) { damage((drop - FALL_SAFE) * 9 + 8, 'fall'); if (!dead) knockDown(); }
  else if (st === 'foot' && landK > 0.85) { p.vel.x *= 0.75; p.vel.z *= 0.75; }   // a heavy landing sheds some speed
  peakY = sy;
}
/** Ride along on the car he stands on (called after vehicles moved); thrown off when it goes fast. */
function markStand(v) { svRef = v; if (v) { svx = v.pos.x; svy = v.pos.y || 0; svz = v.pos.z; svYaw = v.yaw; } }
function carryOnVehicle() {
  const p = G.player, v = standV;
  if (v !== svRef) markStand(v);
  if (!v) return;
  if (v.removed || airborne || p.inVehicle || p.state === 'enter' || G.vehicles.indexOf(v) < 0) { standV = null; markStand(null); return; }
  const dy = angleDiff(svYaw, v.yaw), c = Math.cos(dy), s = Math.sin(dy), ox = p.pos.x - svx, oz = p.pos.z - svz;
  p.pos.x = v.pos.x + ox * c + oz * s; p.pos.z = v.pos.z - ox * s + oz * c; p.yaw += dy;
  const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw), dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z, h = vehTop(v, dx * sn + dz * cs, dx * cs - dz * sn, false);
  if (h >= 0) p.pos.y = (v.pos.y || 0) + h;
  markStand(v);
  const spd = Math.abs(v.speed || 0);
  if (spd > 15 && p.state === 'foot' && !dead) { // too fast to keep his feet: thrown off the back
    let vx = v.vel ? v.vel.x : 0, vz = v.vel ? v.vel.z : 0;
    if (Math.abs(vx) + Math.abs(vz) < 0.01) { vx = sn * (v.speed || 0); vz = cs * (v.speed || 0); }
    p.vel.set(vx * 0.45, 0, vz * 0.45); airborne = true; vy = 2.6; jumpKind = ''; peakY = p.pos.y; standV = null; markStand(null);
    knockDown(); damage(8, 'fall');
  }
}

// ═════════════════════════ update ═════════════════════════
export function update(dt) {
  const p = G.player, I = G.input; if (!p) return;
  if (dt <= 0) return;
  hitCooldown = Math.max(0, hitCooldown - dt);
  if (p.health > 0 && p.health < 100 && !dead && G.time - p.lastHit > REGEN_DELAY) p.health = Math.min(100, p.health + REGEN_RATE * dt);

  // ── in a vehicle ──
  const modal = !!G.modal;
  if (p.inVehicle) {
    const v = p.inVehicle;
    if (isWrecked(v) || G.vehicles.indexOf(v) < 0) { throwImp = 0; doExit(true); promptStr = null; animate(dt); return; }
    if (throwImp > 0 && riding) { const imp = throwImp; throwImp = 0; throwOff(v, imp); promptStr = null; animate(dt); return; }
    throwImp = 0;
    if (riding && v !== rideV) startRide(v);
    const c = v.controls, ok = p.state === 'drive';
    if (ok && !modal) {
      c.throttle = clamp(I.throttle() - I.brake(), -1, 1); c.steer = clamp(I.moveX(), -1, 1); c.handbrake = I.act('handbrake'); c.horn = I.act('horn');
      if (I.actHit('camera')) { camMode = (camMode + 1) % CAM_MODES.length; p.camMode = camMode; orbitYaw = orbitPitch = 0; chaseYaw = v.yaw; }
    } else if (!ok) { c.throttle = 0; c.steer = 0; c.horn = false; c.handbrake = true; }
    // (while G.modal is set vehicles.js coasts the car itself; we leave its controls alone)
    p.pos.copy(v.pos); p.yaw = v.yaw; p.vel.copy(v.vel); p.speed = Math.abs(v.speed);
    bikeVX = v.vel.x; bikeVZ = v.vel.z;
    if (Math.abs(bikeVX) + Math.abs(bikeVZ) < 0.01 && Math.abs(v.speed || 0) > 0.1) { bikeVX = Math.sin(v.yaw) * v.speed; bikeVZ = Math.cos(v.yaw) * v.speed; }
    mountT += dt;
    promptStr = null; drag.click = false; // a click while driving must not punch later (after a busted / mission teleport)
    if (ok && !modal && I.actHit('enter')) doExit(false);
    return;
  }
  throwImp = 0;

  const st = p.state;
  const allow = st === 'foot' && !modal;
  // round 3.1: run is a toggle — Shift / pad Ⓑ / touch RUN once = run on, once more = walk (Shift in a car stays nitro)
  // (also while lying down / climbing out, so a press during a knock-down is never lost)
  if (I && !modal && !dead && !p.inVehicle && (st === 'foot' || st === 'down' || st === 'exit') && I.actHit('run')) setRun(!runOn);
  p.runOn = runOn;
  candidate = null;

  if (st === 'enter') updateEnter(dt);
  else if (st === 'exit') {
    exitT += dt;
    // walking off early cancels the rest of the climb-out
    if (exitT >= EXIT_T || (!modal && exitT > 0.14 && (Math.abs(I.moveX()) > 0.3 || Math.abs(I.moveY()) > 0.3))) { exitT = -1; p.state = 'foot'; }
  }
  else if (st === 'down') updateDown(dt);
  const upper = upperRoom();

  // ── locomotion ──
  let wx = 0, wz = 0, run = false;
  // keyboard-only play (no pointer lock, mouse idle): A/D turn the camera and the walk direction smoothly
  const kbMode = allow && !dead && !(I.locked && I.locked()) && G.time - lastMouse > 0.8;
  kbTurn = damp(kbTurn, kbMode ? I.moveX() : 0, 9, dt);
  if (allow) {
    let mx = I.moveX(), my = I.moveY();
    if (kbMode) {
      camYaw -= kbTurn * (runOn ? 2.3 : 1.8) * dt;
      if (my !== 0) mx *= 0.3;                                 // mostly forward, curving with the camera
      if (chevOn && my > 0 && mx === 0) {                      // first night: W alone drifts gently along the guide route
        const d = angleDiff(camYaw, chevYaw); if (Math.abs(d) < 1.0) camYaw += d * (1 - Math.exp(-0.7 * dt));
      }
      else if (mx !== 0) { p.yaw = dampAngle(p.yaw, camYaw, 7, dt); mx = 0; } // A / D alone: turn on the spot
    }
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    wx = fx * my - fz * mx; wz = fz * my + fx * mx;
    const m = Math.hypot(wx, wz); if (m > 1) { wx /= m; wz /= m; }
    run = runOn;
    if (punchT >= 0) { wx *= 0.25; wz *= 0.25; }
    if (staggerT >= 0) { wx *= 0.4; wz *= 0.4; }
    if (flinchT >= 0) { wx *= 0.75; wz *= 0.75; }
    const ak = attackSlow(); if (ak < 1) { wx *= ak; wz *= ak; }
    if (landT < landDur && landK > 0.85) { wx *= 0.45; wz *= 0.45; }   // a beat to recover from a heavy landing
  }
  const wm = Math.hypot(wx, wz);
  const rb = p.runBoost, boostRun = rb && rb.k > 0 && G.time < rb.until ? clamp(rb.k, 0.5, 2.5) : 1;
  const inRoom = !!p.room;
  const target = wm * (run ? RUN * boostRun * (inRoom ? ROOM_RUN_K : 1) : WALK * (inRoom ? ROOM_WALK_K : 1));
  if (atkYawT > 0) { atkYawT -= dt; if (st === 'foot') p.yaw = dampAngle(p.yaw, atkYaw, 28, dt); }
  if (st === 'foot' || st === 'exit' || st === 'busted') {
    const tvx = wm > 0.01 ? wx / wm * target : 0, tvz = wm > 0.01 ? wz / wm * target : 0;
    if (airborne) {
      // air control: steer a little toward the input, never brake the jump's own speed (no input = keep it)
      if (wm > 0.05) {
        let dvx = tvx - p.vel.x, dvz = tvz - p.vel.z; const dl = Math.hypot(dvx, dvz), acc = AIR_ACC * dt;
        if (dl > acc) { dvx *= acc / dl; dvz *= acc / dl; }
        p.vel.x += dvx; p.vel.z += dvz;
        const hs = Math.hypot(p.vel.x, p.vel.z), cap = Math.max(launchSp, target, 0.5);
        if (hs > cap) { p.vel.x *= cap / hs; p.vel.z *= cap / hs; }
        if (atkYawT <= 0) p.yaw = dampAngle(p.yaw, Math.atan2(wx, wz), 3, dt);
      }
    } else {
      // snappy: reach a run in about a third of a second, stop in about a quarter; turning sheds less speed
      const accel = (target > p.speed ? (run ? 26 : 18) : 24) * dt;
      let dvx = tvx - p.vel.x, dvz = tvz - p.vel.z; const dl = Math.hypot(dvx, dvz);
      if (dl > accel) { dvx *= accel / dl; dvz *= accel / dl; }
      p.vel.x += dvx; p.vel.z += dvz;
      if (wm > 0.05 && atkYawT <= 0) p.yaw = dampAngle(p.yaw, Math.atan2(wx, wz), run ? 13 : 16, dt);
    }
  } else if (st === 'down' && !airborne) {
    const f = Math.exp(-(knockSlide ? 4.5 : 9) * dt); p.vel.x *= f; p.vel.z *= f;
  }
  if (staggerT >= 0) { // stagger pushes back a little
    const k = Math.max(0, 1 - staggerT / 0.4) * 0.9 * dt;
    p.pos.x -= Math.sin(p.yaw) * k; p.pos.z -= Math.cos(p.yaw) * k;
  }

  // vault a rail at a run (before moving, so the hop starts ahead of it)
  if (allow && !airborne && !upper && prepT < 0 && !dead && feetAbove < 0.3 && !cbAtk && punchT < 0) tryVault(wx, wz, wm);

  if (st !== 'enter') {
    const px0 = p.pos.x, pz0 = p.pos.z;
    p.pos.x += p.vel.x * dt; p.pos.z += p.vel.z * dt;
    if (!upper && (airborne || feetAbove > 0.25)) doorLintel(px0, pz0);
    // height-aware collision: low things under the feet are passed over (walking on a roof steps over small edges)
    const feetRel = upper ? 0 : p.pos.y - groundY(p.pos.x, p.pos.z);
    curMinH = upper ? MIN_H : clamp(airborne ? feetRel - 0.02 : feetRel + STEP_UP - 0.02, MIN_H, LOW_MAX);
    const r = upper ? resolveUpper(p.pos, upper, RADIUS) : resolveWorld(curMinH);
    if (r.hit) {
      const vn = p.vel.x * r.nx + p.vel.z * r.nz; if (vn < 0) { p.vel.x -= r.nx * vn; p.vel.z -= r.nz * vn; }
      // walking into something nearly head-on: slide round it instead of stopping dead
      if (st === 'foot' && wm > 0.3 && !airborne && !upper && feetRel < 0.3) {
        const dx = wx / wm, dz = wz / wm, into = -(dx * r.nx + dz * r.nz);
        if (into > 0.55) {
          const tx = -r.nz, tz = r.nx, along = dx * tx + dz * tz;
          let sg = G.time - slideT < 0.6 ? slideS : (along >= 0 ? 1 : -1);
          if (G.time - slideT >= 0.6) {
            // the side with the nearest gap (probing past the obstacle, 0.5..2.5 m along it)
            for (let k = 0.5; k <= 2.5; k += 0.5) {
              const ax = p.pos.x + tx * k - r.nx * 0.45, az = p.pos.z + tz * k - r.nz * 0.45, bx = p.pos.x - tx * k - r.nx * 0.45, bz = p.pos.z - tz * k - r.nz * 0.45;
              const fa = !isBlocked(ax, az, RADIUS, MIN_H) && !isBlocked(p.pos.x + tx * k, p.pos.z + tz * k, RADIUS, MIN_H);
              const fb = !isBlocked(bx, bz, RADIUS, MIN_H) && !isBlocked(p.pos.x - tx * k, p.pos.z - tz * k, RADIUS, MIN_H);
              if (fa !== fb) { sg = fa ? 1 : -1; break; }
              if (fa && fb) break;
            }
          }
          slideS = sg; slideT = G.time;
          const want = target * 0.7 * into, vt = p.vel.x * tx * sg + p.vel.z * tz * sg;
          if (vt < want) { p.vel.x += tx * sg * (want - vt); p.vel.z += tz * sg * (want - vt); }
        }
      }
    }
    if (!upper) collideVehicles(dt);
    collidePeds(dt);
    if (upper) resolveUpper(p.pos, upper, RADIUS);   // nothing pushes him out of an upper room
  }

  // ── vertical: kerbs, surfaces, jumping (buffered, coyote time, variable height), falling ──
  if (allow && I.actHit('jump')) jumpBufT = 0; else jumpBufT += dt;
  if (allow && !dead && prepT < 0 && jumpBufT < JUMP_BUF && punchT < 0 && !cbStrike()) {
    if (!airborne) prepT = 0;                                                     // a short crouch, then up
    else if (offGroundT < COYOTE && !jumpUsed && jumpKind === 'fall') launchJump(); // just walked off a ledge
  }
  if (prepT >= 0) {
    if (st !== 'foot' || modal) prepT = -1;
    else { prepT += dt; if (prepT >= JUMP_PREP || airborne) launchJump(); }
  }
  if (airborne) {
    const held = !!(I && I.act('jump')) && !modal;
    const g = jumpKind === 'jump' ? (vy > 0 ? (held ? G_UP : G_CUT) : G_FALL) : jumpKind === 'vault' ? (vy > 0 ? G_UP : G_FALL) : (st === 'down' ? GRAV : G_FALL);
    const prevY = p.pos.y;
    vy = Math.max(-MAX_FALL, vy - g * dt); p.pos.y += vy * dt;
    const ceil = ceilingAt();                                                     // room ceilings
    if (p.pos.y + HEAD_H > ceil) { p.pos.y = Math.max(Math.min(prevY, ceil - HEAD_H), upper ? upper.y : -1); if (vy > 0) vy = 0; }
    peakY = Math.max(peakY, p.pos.y); offGroundT += dt;
    belowY = supportAt(p.pos.x, p.pos.z, Math.max(prevY, p.pos.y) + 0.03);
    if (vy <= 0 && p.pos.y <= belowY) land(belowY, st);
    if (vaultT >= 0) { vaultT += dt; if (vaultT > 1.2) { vaultT = -1; vaultC = null; } }
  } else {
    const sy = supportAt(p.pos.x, p.pos.z, p.pos.y + STEP_UP);
    if (sy < p.pos.y - 0.36) { // walked off an edge: fall (a jump is still allowed for a moment)
      airborne = true; jumpKind = 'fall'; vy = 0; peakY = p.pos.y; offGroundT = 0; jumpUsed = false;
      launchSp = Math.hypot(p.vel.x, p.vel.z); airRun = clamp((launchSp - 3) / 4, 0, 1) * 0.5; standV = null; belowY = sy;
    } else {
      if (supV) p.pos.y = sy;                                                      // on a car: exactly on it
      else if (p.pos.y < sy) p.pos.y = sy - p.pos.y > 0.3 ? sy : damp(p.pos.y, sy, 28, dt);
      else p.pos.y = damp(p.pos.y, sy, 22, dt);
      standV = supV; offGroundT = 0; jumpUsed = false; belowY = sy;
    }
  }
  landT += dt;
  feetAbove = upper ? 0 : p.pos.y - groundY(p.pos.x, p.pos.z);
  p.airborne = airborne;

  // ── punch (the old one, only while combat.js has not taken over: G.combat.owner === null) ──
  if (allow && punchT < 0 && !airborne && !combatOn() && punchPressed(I)) startPunch();
  if (punchT >= 0) {
    punchT += dt;
    if (!punchHitDone && punchT >= PUNCH_HIT_AT) { punchHitDone = true; if (!combatOn()) punchHit(); }
    if (punchT >= PUNCH_T) punchT = -1;
  }
  if (staggerT >= 0) { staggerT += dt; if (staggerT > 0.42) staggerT = -1; }
  if (flinchT >= 0) { flinchT += dt; if (flinchT > 0.28) flinchT = -1; }

  // ── get in ──
  if (allow) {
    candidate = findCandidate();
    if (candidate && I.actHit('enter') && !candidate.locked) beginEnter(candidate); // locked = showroom display car
  }
  promptStr = (allow && candidate) ? promptFor(candidate) : null;

  p.speed = Math.hypot(p.vel.x, p.vel.z);
  drag.click = false;
  if (!p.inVehicle) trackRoom();
  animate(dt);
}
/** Punch input: with pointer lock any click; without it a click that was not a drag (dragging looks around). */
function punchPressed(I) {
  if (I.locked && I.locked()) return I.actHit('punch');
  const pad = I.pad;
  return drag.click || I.hit('KeyJ') || !!(pad && pad.on && pad.btn[2] && !pad.prev[2]);
}

function updateEnter(dt) {
  const p = G.player, v = enter.v;
  if (!v || isWrecked(v) || G.vehicles.indexOf(v) < 0) { p.state = 'foot'; enter.v = null; return; }
  enter.t += dt;
  doorPoint(v, 1, _v1);
  const dx = _v1.x - p.pos.x, dz = _v1.z - p.pos.z, d = Math.hypot(dx, dz);
  if (d > 6) { p.state = 'foot'; enter.v = null; return; } // the car got away
  if (enter.phase === 'approach') {
    const step = Math.min(d, APPROACH_V * dt);
    if (d > 0.02) { p.pos.x += dx / d * step; p.pos.z += dz / d * step; p.yaw = dampAngle(p.yaw, Math.atan2(dx, dz), 16, dt); }
    p.vel.set(dx / (d || 1) * (step / dt), 0, dz / (d || 1) * (step / dt));
    if (d < 0.1 || enter.t > 0.6) { enter.phase = enter.jack ? 'jack' : 'step'; enter.t = 0; p.vel.set(0, 0, 0); }
  } else {
    p.pos.x = damp(p.pos.x, _v1.x, 20, dt); p.pos.z = damp(p.pos.z, _v1.z, 20, dt); p.vel.set(0, 0, 0);
    if (enter.phase === 'jack') {
      p.yaw = dampAngle(p.yaw, v.yaw + Math.PI / 2, 14, dt); // face the driver's window
      if (enter.t >= JACK_T) { enter.phase = 'step'; enter.t = 0; }
    } else if (isBike(v)) { // swing a leg over: take the bike now, glide from where he stands onto the seat
      const fx = p.pos.x, fy = p.pos.y, fz = p.pos.z;
      takeOver(v);
      const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
      visOff.x = fx - (v.pos.x + s * seat.z); visOff.y = fy - (v.pos.y + seat.y); visOff.z = fz - (v.pos.z + c * seat.z);
      mountT = 0;
      return;
    } else {
      p.yaw = dampAngle(p.yaw, v.yaw, 12, dt);
      const k = smoothstep(0.1, 1, enter.t / STEP_IN_T) * 0.45; // slide in toward the seat
      p.pos.x += (v.pos.x - _v1.x) * k * 0.5; p.pos.z += (v.pos.z - _v1.z) * k * 0.5;
      if (enter.t >= STEP_IN_T) takeOver(v);
    }
  }
  if (!p.inVehicle) p.pos.y = damp(p.pos.y, groundY(p.pos.x, p.pos.z), 20, dt);
}

function updateDown(dt) {
  const p = G.player;
  downT += dt;
  if (dead) {
    respawnT += dt;
    if (respawnT >= RESPAWN_T) respawn();
    return;
  }
  if (downT > 0.5) knockSlide = false;
  if (downT >= KNOCK_LIE + GETUP_T) { p.state = 'foot'; downT = 0; }
}

/** combat.js owns attacks once it has set G.combat.owner = 'combat'. */
function combatOn() { const C = G.combat; return !!(C && C.owner === 'combat'); }
function cbStrike() { const C = G.combat; return combatOn() && (C.phase === 'windup' || C.phase === 'strike'); }
/** Walking speed factor while an attack plays (heavier weapons root him more). */
function attackSlow() {
  const C = G.combat; if (!combatOn() || !C.phase || C.phase === 'idle') return 1;
  if (C.phase === 'recover') return 0.65;
  return C.style === 'throw' ? 0.75 : C.style === 'punch' ? 0.5 : 0.4;
}
function startPunch() {
  const p = G.player;
  punchT = 0; punchHitDone = false;
  // soft auto-aim at the nearest ped in front
  let best = null, bd = 2.4;
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  for (const q of G.peds) {
    if (!q || q.alive === false || q.state === 'down' || (q.gy != null && Math.abs(q.gy - p.pos.y) > 1.2)) continue;
    const dx = q.x - p.pos.x, dz = q.z - p.pos.z, d = Math.hypot(dx, dz);
    if (d < bd && d > 0.01 && (dx * fx + dz * fz) / d > -0.2) { bd = d; best = q; }
  }
  if (best) p.yaw = Math.atan2(best.x - p.pos.x, best.z - p.pos.z);
}
function punchHit() {
  const p = G.player, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  let best = null, bd = 1e9;
  for (const q of G.peds) {
    if (!q || q.alive === false || q.state === 'down' || (q.gy != null && Math.abs(q.gy - p.pos.y) > 1.2)) continue;
    const dx = q.x - p.pos.x, dz = q.z - p.pos.z, d = Math.hypot(dx, dz);
    if (d > PUNCH_RANGE + (q.r || 0.3) || d < 1e-3) continue;
    if ((dx * fx + dz * fz) / d < PUNCH_COS) continue;
    if (d < bd) { bd = d; best = q; }
  }
  if (best) { try { hitPed(best, fx * 4.5, fz * 4.5, 'punch'); } catch (e) { console.error('[player.punch]', e); } }
}

function collideVehicles() {
  const p = G.player;
  for (const v of G.vehicles) {
    if (v === p.inVehicle || v.removed) continue;
    const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z, rr = v.radius + RADIUS + 0.2;
    if (dx * dx + dz * dz > rr * rr) continue;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw), lf = dx * s + dz * c, ll = dx * c - dz * s;
    const ox = v.halfL + RADIUS - Math.abs(lf), oz = v.halfW + RADIUS - Math.abs(ll);
    if (ox <= 0 || oz <= 0) continue;
    if (p.pos.y >= (v.pos.y || 0) + vehTop(v, lf, ll, true) - 0.12) continue;   // above it: standing on it or jumping over
    let nx, nz, depth;
    if (ox < oz) { const g = lf >= 0 ? 1 : -1; nx = s * g; nz = c * g; depth = ox; }
    else { const g = ll >= 0 ? 1 : -1; nx = c * g; nz = -s * g; depth = oz; }
    p.pos.x += nx * depth; p.pos.z += nz * depth;
    let vvx = v.vel.x, vvz = v.vel.z;
    if (Math.abs(vvx) + Math.abs(vvz) < 0.01 && Math.abs(v.speed || 0) > 0.1) { vvx = s * v.speed; vvz = c * v.speed; } // kinematic owners may not fill vel
    const rel = (vvx - p.vel.x) * nx + (vvz - p.vel.z) * nz;
    const vn = p.vel.x * nx + p.vel.z * nz; if (vn < 0) { p.vel.x -= nx * vn; p.vel.z -= nz * vn; }
    if (rel > 4 && hitCooldown <= 0 && !dead) {
      hitCooldown = 0.6;
      const sp = Math.hypot(vvx, vvz);
      p.yaw = Math.atan2(-nx, -nz);                    // face the car, fall away from it
      // round 3.1: a short, low throw (was vel ×0.6 + 2.2 m/s, vy up to 5.5 m/s, shake 0.5)
      p.vel.set(vvx * 0.35 + nx * 1.6, 0, vvz * 0.35 + nz * 1.6);
      const hs = Math.hypot(p.vel.x, p.vel.z); if (hs > 5) { p.vel.x *= 5 / hs; p.vel.z *= 5 / hs; }
      airborne = true; vy = Math.min(3, 1.0 + sp * 0.12); p.pos.y += 0.02;
      if (p.state !== 'down') knockDown();
      shake = Math.max(shake, 0.3);
      damage((rel - 4) * 5 + 6, v);
    }
  }
  resolveWorld(curMinH);
}
function collidePeds(dt) {
  const p = G.player;
  for (const q of G.peds) {
    if (!q || q.alive === false || q.state === 'down' || (q.gy != null ? Math.abs(q.gy - p.pos.y) > 1.2 : feetAbove > 1.0)) continue;
    const dx = p.pos.x - q.x, dz = p.pos.z - q.z, rr = RADIUS + (q.r || 0.3);
    const d2 = dx * dx + dz * dz; if (d2 >= rr * rr || d2 < 1e-8) continue;
    const d = Math.sqrt(d2), push = (rr - d) * Math.min(1, 12 * dt);
    p.pos.x += dx / d * push; p.pos.z += dz / d * push;
  }
}

// ═════════════════════════ animation ═════════════════════════
function poseBase(o) {
  o.fill(0);
  o[L_SH_Z] = 0.08; o[R_SH_Z] = -0.08; o[L_EL] = -0.16; o[R_EL] = -0.16; o[SP_RX] = 0.02;
}
function poseIdle(o, t) {
  poseBase(o);
  const br = Math.sin(t * 1.6), sh = Math.sin(t * 0.33) * 0.8 + Math.sin(t * 0.71) * 0.2;
  o[BODY_Y] = -0.008 + 0.003 * br - 0.012 * Math.abs(sh);
  o[BODY_X] = 0.022 * sh; o[HIPS_RZ] = -0.04 * sh; o[SP_RZ] = 0.045 * sh;
  o[SP_RX] = 0.015 + 0.014 * br; o[NK_RX] = -0.012 * br;
  o[HD_RY] = 0.3 * Math.sin(t * 0.19) * Math.max(0, Math.sin(t * 0.07 + 1)); o[HD_RX] = 0.04 + 0.03 * Math.sin(t * 0.13);
  o[L_SH_Z] = 0.085 + 0.012 * br; o[R_SH_Z] = -0.085 - 0.012 * br; o[L_SH_X] = 0.03; o[R_SH_X] = 0.05;
  o[L_EL] = -0.2; o[R_EL] = -0.24;
  const kl = 0.04 + 0.16 * Math.max(0, -sh), kr = 0.04 + 0.16 * Math.max(0, sh);
  o[L_KNEE] = kl; o[R_KNEE] = kr; o[L_HIP_X] = -kl * 0.5; o[R_HIP_X] = -kr * 0.5; o[L_ANK] = -kl * 0.5; o[R_ANK] = -kr * 0.5;
  o[L_HIP_Z] = 0.04 * sh + 0.02; o[R_HIP_Z] = 0.04 * sh - 0.02;
}
function poseWalk(o, ph, amp) {
  poseBase(o);
  const s = Math.sin(ph), c = Math.cos(ph);
  const legCycle = (sg, hipK, kneeK, k0) => { // sg: +1 left (forward when s>0), -1 right
    const ss = s * sg, cc = c * sg;
    const hip = -hipK * ss * amp;
    const knee = k0 + kneeK * Math.pow(Math.max(0, cc), 1.4) * amp + 0.1 * Math.max(0, -cc) * Math.max(0, ss) * amp;
    const world = amp * (1.3 * Math.max(0, -ss) * Math.max(0, cc + 0.25) - 0.5 * Math.max(0, ss) * Math.max(0, 0.2 - cc));
    return [hip, knee, world - hip - knee];
  };
  const l = legCycle(1, 0.44, 0.7, 0.09), r = legCycle(-1, 0.44, 0.7, 0.09);
  o[L_HIP_X] = l[0]; o[L_KNEE] = l[1]; o[L_ANK] = l[2];
  o[R_HIP_X] = r[0]; o[R_KNEE] = r[1]; o[R_ANK] = r[2];
  o[L_SH_X] = 0.42 * s * amp - 0.03; o[R_SH_X] = -0.42 * s * amp - 0.03;
  o[L_EL] = -0.2 - 0.3 * Math.max(0, -s) * amp; o[R_EL] = -0.2 - 0.3 * Math.max(0, s) * amp;
  o[L_SH_Z] = 0.09; o[R_SH_Z] = -0.09;
  o[BODY_Y] = -0.022 * amp + 0.03 * amp * c * c;
  o[BODY_X] = 0.012 * c * amp;
  o[HIPS_RY] = -0.12 * s * amp; o[SP_RY] = 0.2 * s * amp; o[HIPS_RZ] = 0.04 * c * amp; o[SP_RZ] = -0.03 * c * amp;
  o[SP_RX] = 0.06 * amp + 0.02; o[HIPS_RX] = 0.02 * amp; o[HD_RX] = -0.04; o[HD_RY] = -0.06 * s * amp;
  o[L_HIP_Z] = 0.02; o[R_HIP_Z] = -0.02;
}
function poseRun(o, ph) {
  poseBase(o);
  const s = Math.sin(ph), c = Math.cos(ph);
  const legCycle = sg => {
    const ss = s * sg, cc = c * sg;
    const hip = -0.86 * ss - 0.18;
    const knee = 0.3 + 1.35 * Math.pow(Math.max(0, cc), 1.1) + 0.25 * Math.max(0, ss) * Math.max(0, -cc);
    const world = 0.75 * Math.max(0, -ss) * Math.max(0, cc + 0.4) - 0.25 * Math.max(0, ss);
    return [hip, knee, world - hip - knee];
  };
  const l = legCycle(1), r = legCycle(-1);
  o[L_HIP_X] = l[0]; o[L_KNEE] = l[1]; o[L_ANK] = l[2];
  o[R_HIP_X] = r[0]; o[R_KNEE] = r[1]; o[R_ANK] = r[2];
  o[L_SH_X] = 0.72 * s - 0.12; o[R_SH_X] = -0.72 * s - 0.12;
  o[L_EL] = -1.45 - 0.2 * Math.max(0, -s); o[R_EL] = -1.45 - 0.2 * Math.max(0, s);
  o[L_SH_Z] = 0.14; o[R_SH_Z] = -0.14; o[L_SH_Y] = -0.1 * s; o[R_SH_Y] = -0.1 * s;
  o[BODY_Y] = -0.075 + 0.07 * s * s;
  o[HIPS_RY] = -0.2 * s; o[SP_RY] = 0.32 * s; o[HIPS_RZ] = 0.05 * c; o[SP_RZ] = -0.04 * c;
  o[SP_RX] = 0.27 + 0.03 * c * c; o[HIPS_RX] = 0.06; o[HD_RX] = -0.18; o[NK_RX] = -0.05;
  o[L_HIP_Z] = 0.03; o[R_HIP_Z] = -0.03;
}
function blendInto(dst, src, w) { if (w <= 0) return; if (w >= 1) { dst.set(src); return; } for (let i = 0; i < NCH; i++) dst[i] += (src[i] - dst[i]) * w; }

// ── round 3: jump key poses ([standing, running] × [push-off, apex, reach for the ground]) ──
const KA = o => { const a = new Float32Array(NCH).fill(NaN); for (const k in o) a[+k] = o[k]; return a; };
const MIRROR_PAIRS = [[L_SH_X, R_SH_X, 1], [L_SH_Z, R_SH_Z, -1], [L_SH_Y, R_SH_Y, -1], [L_EL, R_EL, 1], [L_HIP_X, R_HIP_X, 1], [L_HIP_Z, R_HIP_Z, -1], [L_KNEE, R_KNEE, 1], [L_ANK, R_ANK, 1], [L_WR, R_WR, 1]];
const MIRROR_NEG = [SP_RY, SP_RZ, HIPS_RY, HIPS_RZ, HD_RY, BODY_X];
function mirrorKey(a) {
  const o = Float32Array.from(a);
  for (const [l, r, sg] of MIRROR_PAIRS) { o[l] = a[r] * sg; o[r] = a[l] * sg; }
  for (const c of MIRROR_NEG) o[c] = -a[c];
  return o;
}
const JK = {
  s0: KA({ [L_HIP_X]: 0.12, [L_KNEE]: 0.12, [L_ANK]: 0.55, [R_HIP_X]: 0.28, [R_KNEE]: 0.3, [R_ANK]: 0.5, [L_SH_X]: -2.25, [R_SH_X]: -2.25, [L_EL]: -0.35, [R_EL]: -0.35,
    [L_SH_Z]: 0.3, [R_SH_Z]: -0.3, [SP_RX]: -0.1, [HD_RX]: -0.15, [BODY_Y]: 0, [HIPS_RX]: -0.05 }),
  s1: KA({ [L_HIP_X]: -1.25, [L_KNEE]: 1.8, [L_ANK]: 0.3, [R_HIP_X]: -1.05, [R_KNEE]: 1.65, [R_ANK]: 0.35, [L_SH_X]: -0.85, [R_SH_X]: -0.85, [L_EL]: -0.95, [R_EL]: -0.95,
    [L_SH_Z]: 0.55, [R_SH_Z]: -0.55, [SP_RX]: 0.3, [HD_RX]: -0.2, [BODY_Y]: 0.02, [HIPS_RX]: 0.1 }),
  s2: KA({ [L_HIP_X]: -0.5, [L_KNEE]: 0.42, [L_ANK]: 0.05, [R_HIP_X]: -0.36, [R_KNEE]: 0.36, [R_ANK]: 0.1, [L_SH_X]: -0.45, [R_SH_X]: -0.45, [L_EL]: -0.45, [R_EL]: -0.45,
    [L_SH_Z]: 1.05, [R_SH_Z]: -1.05, [SP_RX]: 0.12, [HD_RX]: 0.12, [BODY_Y]: -0.06, [HIPS_RX]: 0 }),
  r0: KA({ [L_HIP_X]: -1.35, [L_KNEE]: 1.45, [L_ANK]: 0.2, [R_HIP_X]: 0.55, [R_KNEE]: 0.5, [R_ANK]: 0.6, [L_SH_X]: 0.75, [L_EL]: -0.7, [R_SH_X]: -1.45, [R_EL]: -1.25,
    [L_SH_Z]: 0.2, [R_SH_Z]: -0.15, [SP_RX]: 0.22, [HD_RX]: -0.15, [BODY_Y]: 0.02, [SP_RY]: 0.15, [HIPS_RY]: -0.12, [HIPS_RX]: 0.04 }),
  r1: KA({ [L_HIP_X]: -1.15, [L_KNEE]: 1.25, [L_ANK]: 0.15, [R_HIP_X]: -0.25, [R_KNEE]: 1.6, [R_ANK]: 0.45, [L_SH_X]: -1.8, [R_SH_X]: -1.6, [L_EL]: -0.45, [R_EL]: -0.5,
    [L_SH_Z]: 0.5, [R_SH_Z]: -0.5, [SP_RX]: 0.08, [HD_RX]: -0.12, [BODY_Y]: 0.04, [SP_RY]: 0, [HIPS_RY]: 0, [HIPS_RX]: 0.04 }),
  r2: KA({ [L_HIP_X]: -0.9, [L_KNEE]: 0.75, [L_ANK]: -0.1, [R_HIP_X]: -0.8, [R_KNEE]: 0.8, [R_ANK]: -0.05, [L_SH_X]: -1.3, [R_SH_X]: -1.3, [L_EL]: -0.3, [R_EL]: -0.3,
    [L_SH_Z]: 0.3, [R_SH_Z]: -0.3, [SP_RX]: 0.4, [HD_RX]: 0.05, [BODY_Y]: -0.17, [SP_RY]: 0, [HIPS_RY]: 0, [HIPS_RX]: 0.05 }),
};
JK.m0 = mirrorKey(JK.r0); JK.m1 = mirrorKey(JK.r1); JK.m2 = mirrorKey(JK.r2);
/** o holds the locomotion pose; write the jump pose for progress a (0 push, 1 apex, 2 reach) and run mix r into it. */
function jumpPose(o, a, r, mir) {
  const hi = a >= 1, u = smoothstep(0, 1, hi ? a - 1 : a);
  const SA = hi ? JK.s1 : JK.s0, SB = hi ? JK.s2 : JK.s1;
  const RA = mir ? (hi ? JK.m1 : JK.m0) : (hi ? JK.r1 : JK.r0), RB = mir ? (hi ? JK.m2 : JK.m1) : (hi ? JK.r2 : JK.r1);
  for (let i = 0; i < NCH; i++) {
    const b = o[i];
    const sa = isNaN(SA[i]) ? b : SA[i], sb = isNaN(SB[i]) ? b : SB[i], ra = isNaN(RA[i]) ? b : RA[i], rb = isNaN(RB[i]) ? b : RB[i];
    const s = sa + (sb - sa) * u, q = ra + (rb - ra) * u;
    o[i] = s + (q - s) * r;
  }
}
/** Bend both legs by D (knees forward, hips back, feet flat), lowering the body so the feet stay planted. */
function crouch(o, D) {
  o[L_KNEE] += 1.1 * D; o[R_KNEE] += 1.1 * D; o[L_HIP_X] -= 0.5 * D; o[R_HIP_X] -= 0.5 * D;
  o[L_ANK] -= 0.6 * D; o[R_ANK] -= 0.6 * D; o[BODY_Y] -= 0.15 * D;
}

// ── round 3: combat poses. Targets are in the chest (spine joint) frame: +X = his left, +Y up, +Z forward; the
// shoulders sit at (±0.2, 0.375, 0). r = right-hand grip, d = weapon direction, e = edge, l = left hand ('g' = on the
// handle below the right hand, an array = its own target, null = left arm keeps its walk / run swing), b = additive
// body offsets [spine twist, hips twist, spine lean, body height, knee bend, left shoulder X, left shoulder Z, left elbow].
const PR_R = [-0.75, -0.55, -0.35], PR_L = [0.75, -0.55, -0.35], GRIP2 = 0.11;
function CK(r, d, e, l, b, pr) {
  return { r: r.slice(), d: new THREE.Vector3(...d).normalize().toArray(), e: (e || [0, 0, 1]).slice(), l: l === undefined ? null : l, lw: l ? 1 : 0,
    b: (() => { const o = new Float32Array(8); if (b) o.set(b.slice(0, 8)); return o; })(), pr: (pr || PR_R).slice() };
}
const CKEYS = {
  // swing (bat, bokken): forehand right → left, then backhand left → right
  swingA: [
    CK([-0.32, 0.32, -0.02], [-0.25, 0.7, -0.67], [0.3, 0, 1], 'g', [-0.7, -0.25, 0.08, -0.04, 0.08]),
    CK([-0.3, 0.1, 0.32], [-0.72, 0.12, 0.68], [0.68, 0, 0.72], 'g', [-0.1, 0, 0.1, -0.05, 0.12]),
    CK([0.02, 0.1, 0.46], [0.45, 0.02, 0.89], [0.89, 0, -0.45], 'g', [0.55, 0.3, 0.12, -0.06, 0.16]),
    CK([0.22, 0.25, 0.22], [0.6, 0.45, -0.66], [0.3, 0.2, -1], 'g', [0.75, 0.35, 0.08, -0.04, 0.1]),
  ],
  swingB: [
    CK([0.15, 0.3, 0.12], [0.35, 0.65, -0.67], [-0.3, 0, 1], 'g', [0.45, 0.2, 0.08, -0.04, 0.08]),
    CK([0.15, 0.1, 0.38], [0.7, 0.12, 0.7], [-0.7, 0, 0.7], 'g', [0.1, 0.05, 0.1, -0.05, 0.12]),
    CK([-0.12, 0.08, 0.44], [-0.5, 0.0, 0.86], [-0.86, 0, -0.5], 'g', [-0.5, -0.25, 0.12, -0.06, 0.16]),
    CK([-0.3, 0.2, 0.15], [-0.6, 0.4, -0.65], [-0.3, 0.2, -1], 'g', [-0.65, -0.3, 0.08, -0.04, 0.1]),
  ],
  // overhead chop (bokken / katana third hit)
  chop: [
    CK([-0.08, 0.66, 0.18], [0, 0.75, -0.66], [0, 0, 1], 'g', [-0.1, -0.05, -0.08, 0, 0.05]),
    CK([-0.06, 0.45, 0.42], [0, 0.55, 0.83], [0, 0.83, -0.55], 'g', [-0.05, 0, 0.12, -0.04, 0.12]),
    CK([-0.04, 0.05, 0.47], [0, -0.25, 0.97], [0, -0.97, -0.25], 'g', [0, 0.05, 0.3, -0.08, 0.2]),
    CK([-0.06, -0.1, 0.38], [0, -0.6, 0.8], [0, -0.8, -0.6], 'g', [0, 0.05, 0.25, -0.07, 0.18]),
  ],
  // slash (katana): high right → low left, then rising left → right
  slashA: [
    CK([-0.3, 0.55, 0.08], [-0.4, 0.75, -0.53], [0.4, 0.3, 1], 'g', [-0.5, -0.2, 0.05, -0.02, 0.06]),
    CK([-0.15, 0.3, 0.4], [-0.45, 0.35, 0.82], [0.7, -0.5, 0.4], 'g', [-0.05, 0, 0.15, -0.05, 0.12]),
    CK([0.12, -0.05, 0.38], [0.55, -0.45, 0.7], [0.6, -0.7, -0.4], 'g', [0.45, 0.25, 0.3, -0.08, 0.2]),
    CK([0.24, -0.12, 0.18], [0.7, -0.55, -0.45], [0.3, -0.5, -1], 'g', [0.6, 0.3, 0.25, -0.07, 0.18]),
  ],
  slashB: [
    CK([0.18, -0.12, 0.22], [0.65, -0.5, 0.57], [-0.5, 0.3, 0.8], 'g', [0.45, 0.2, 0.2, -0.07, 0.16]),
    CK([0.0, 0.05, 0.45], [0.2, -0.05, 0.98], [-0.9, 0.4, 0.15], 'g', [0.1, 0.05, 0.15, -0.05, 0.12]),
    CK([-0.25, 0.35, 0.3], [-0.5, 0.7, 0.5], [-0.6, 0.6, -0.5], 'g', [-0.45, -0.2, 0.0, -0.03, 0.08]),
    CK([-0.3, 0.45, 0.05], [-0.55, 0.75, -0.35], [-0.4, 0.3, -1], 'g', [-0.55, -0.25, -0.02, -0.02, 0.06]),
  ],
  // throw (shuriken): up by the right ear, flick forward at shoulder height; the left hand points at the target
  throw: [
    CK([-0.32, 0.42, -0.12], [-0.3, 0.9, 0.3], [0, 0, 1], null, [-0.45, -0.15, -0.04, -0.02, 0.06, -1.2, 0.2, -0.2]),
    CK([-0.2, 0.36, 0.25], [0, 0.6, 0.8], [0, 0.8, -0.6], null, [-0.1, 0, 0.06, -0.03, 0.1, -0.9, 0.2, -0.3]),
    CK([-0.05, 0.25, 0.55], [0.05, 0.2, 0.98], [0, 1, -0.2], null, [0.3, 0.12, 0.15, -0.05, 0.14, -0.2, 0.25, -0.9]),
    CK([0.05, 0.05, 0.42], [0.1, -0.3, 0.95], [0, 1, 0.3], null, [0.35, 0.15, 0.12, -0.04, 0.1, 0.1, 0.2, -1.1]),
  ],
  // fists (only once combat.js runs them): jab, cross, hook
  jab: [
    CK([-0.1, 0.27, 0.2], [0, 0, 1], null, [0.13, 0.28, 0.15], [-0.1, -0.05, 0.05, -0.03, 0.1]),
    CK([-0.1, 0.27, 0.2], [0, 0, 1], null, [0.06, 0.31, 0.56], [-0.32, -0.12, 0.1, -0.04, 0.12], PR_R),
    CK([-0.1, 0.27, 0.2], [0, 0, 1], null, [0.1, 0.3, 0.35], [-0.15, -0.06, 0.07, -0.03, 0.1]),
  ],
  cross: [
    CK([-0.14, 0.26, 0.13], [0, 0, 1], null, [0.12, 0.29, 0.22], [0.1, 0.05, 0.05, -0.03, 0.1]),
    CK([-0.04, 0.31, 0.57], [0, 0, 1], null, [0.13, 0.29, 0.18], [0.45, 0.2, 0.12, -0.05, 0.14]),
    CK([-0.08, 0.29, 0.38], [0, 0, 1], null, [0.12, 0.29, 0.22], [0.25, 0.1, 0.08, -0.04, 0.1]),
  ],
  hook: [
    CK([-0.36, 0.26, 0.1], [0, 0, 1], null, [0.12, 0.3, 0.22], [-0.3, -0.12, 0.08, -0.04, 0.14], [-0.9, 0.1, -0.3]),
    CK([0.0, 0.3, 0.38], [0, 0, 1], null, [0.13, 0.29, 0.18], [0.55, 0.25, 0.12, -0.06, 0.18], [-0.9, 0.35, -0.2]),
    CK([-0.08, 0.28, 0.3], [0, 0, 1], null, [0.12, 0.29, 0.22], [0.3, 0.12, 0.08, -0.04, 0.12], [-0.8, 0, -0.3]),
  ],
};
// live keys (mutated every frame, never reallocated)
const READY = CK([-0.2, 0.3, 0.2], [0, 1, 0], null, null), LIVE = CK([-0.2, 0.3, 0.2], [0, 1, 0], null, null), SMK = CK([-0.2, 0.3, 0.2], [0, 1, 0], null, [0.1, 0.3, 0.2]);
const _la = [0, 0, 0], _lb = [0, 0, 0], FIST_L = [0.12, 0.29, 0.22];
function leftOf(K, out) {
  if (K.l === 'g') { out[0] = K.r[0] - K.d[0] * GRIP2; out[1] = K.r[1] - K.d[1] * GRIP2; out[2] = K.r[2] - K.d[2] * GRIP2; }
  else if (K.l) { out[0] = K.l[0]; out[1] = K.l[1]; out[2] = K.l[2]; }
  return K.l ? K.lw : 0;
}
const nrm3 = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; a[0] /= l; a[1] /= l; a[2] /= l; };
function mixKey(o, A, B, u) {
  for (let i = 0; i < 3; i++) { o.r[i] = A.r[i] + (B.r[i] - A.r[i]) * u; o.d[i] = A.d[i] + (B.d[i] - A.d[i]) * u; o.e[i] = A.e[i] + (B.e[i] - A.e[i]) * u; o.pr[i] = A.pr[i] + (B.pr[i] - A.pr[i]) * u; }
  nrm3(o.d);
  const wa = leftOf(A, _la), wb = leftOf(B, _lb);
  if (!wa) { _la[0] = _lb[0]; _la[1] = _lb[1]; _la[2] = _lb[2]; }
  if (!wb) { _lb[0] = _la[0]; _lb[1] = _la[1]; _lb[2] = _la[2]; }
  if (!o.l || o.l === 'g') o.l = [0, 0, 0];
  for (let i = 0; i < 3; i++) o.l[i] = _la[i] + (_lb[i] - _la[i]) * u;
  o.lw = wa + (wb - wa) * u;
  for (let i = 0; i < 8; i++) o.b[i] = A.b[i] + (B.b[i] - A.b[i]) * u;
}
function setKey(K, rx, ry, rz, dx, dy, dz, l, lw) {
  K.r[0] = rx; K.r[1] = ry; K.r[2] = rz; K.d[0] = dx; K.d[1] = dy; K.d[2] = dz; nrm3(K.d);
  K.e[0] = 0; K.e[1] = 0; K.e[2] = 1; K.pr[0] = PR_R[0]; K.pr[1] = PR_R[1]; K.pr[2] = PR_R[2];
  K.l = l; K.lw = lw; K.b.fill(0);
}
/** The weapon carry for this weapon and gait into READY; returns how much it should override the walk / run arms. */
function carryKey(C, gait, moving) {
  const w = C.weapon, st = C.style, bob = 0.012 * Math.sin(phase * 2) * moving;
  if (w === 'bat' || (st === 'swing' && w !== 'bokken')) {
    setKey(READY, -0.2, 0.3 + bob, 0.2, -0.42, 0.62, -0.66, null, 0); READY.e[0] = 0; READY.e[1] = 0.78; READY.e[2] = 0.62;   // over the shoulder, sticking out to the right (reads from behind)
    READY.pr[0] = -0.5; READY.pr[1] = -1; READY.pr[2] = 0.1;
    return 1;
  }
  if (st === 'swing' || st === 'slash') {           // bokken / katana: two hands up by the right shoulder, blade up and back
    const g = gait, sw = Math.sin(phase) * moving;     // (a high guard that reads from behind); one-handed and low at a run
    const rx = lerp(-0.16, -0.31, g), ry = lerp(0.3, -0.15, g) + bob, rz = lerp(0.16, 0.04 + 0.14 * sw, g);
    const dx = lerp(-0.15, -0.38, g), dy = lerp(0.85, -0.3 + 0.08 * sw, g), dz = lerp(-0.5, -0.87, g);   // run: blade trailing low behind
    setKey(READY, rx, ry, rz, dx, dy, dz, 'g', 1 - smoothstep(0.3, 0.8, g));
    READY.e[0] = 0.3; READY.e[1] = lerp(0.4, -0.9, g); READY.e[2] = lerp(0.9, 0.2, g);
    return 1;
  }
  if (st === 'throw') { setKey(READY, -0.24, -0.1 + bob, 0.18, 0.2, 0.3, 0.93, null, 0); return 0; }
  setKey(READY, -0.1, 0.27, 0.2, 0, 0, 1, FIST_L, 1);   // fists: guard (shown for a moment after a punch)
  return clamp(guardT / 0.5, 0, 1) * (1 - gait * 0.6);
}
function attackKeys(C) {
  const st = C.style, n = (C.combo | 0) % 3, w = C.weapon || '';
  if (st === 'throw') return CKEYS.throw;
  if (st === 'punch') return n === 0 ? CKEYS.jab : n === 1 ? CKEYS.cross : CKEYS.hook;
  if (st === 'slash') return n === 2 ? CKEYS.chop : n === 1 ? CKEYS.slashB : CKEYS.slashA;
  if (w === 'bokken' && n === 2) return CKEYS.chop;
  return n === 1 ? CKEYS.swingB : CKEYS.swingA;
}
/** G.combat → LIVE key; returns the target weight of the combat arms (0 = plain walk / run arms). */
function combatKey(C, gait, moving) {
  const carryW = carryKey(C, gait, moving);
  const ph = C.phase, t = clamp(+C.t || 0, 0, 1);
  if (!ph || ph === 'idle') { mixKey(LIVE, READY, READY, 0); return carryW; }
  const K = attackKeys(C), four = K.length === 4;
  const W = K[0], M = four ? K[1] : null, H = four ? K[2] : K[1], F = four ? K[3] : K[2];
  if (ph === 'windup') mixKey(LIVE, READY, W, smoothstep(0, 1, t));
  else if (ph === 'strike') {
    const e = 1 - (1 - t) * (1 - t);
    if (M) { if (e < 0.45) mixKey(LIVE, W, M, e / 0.45); else mixKey(LIVE, M, H, (e - 0.45) / 0.55); }
    else mixKey(LIVE, W, H, e);
  } else if (t < 0.35) mixKey(LIVE, H, F, smoothstep(0, 1, t / 0.35));
  else mixKey(LIVE, F, READY, smoothstep(0, 1, (t - 0.35) / 0.65));
  return 1;
}

// ── two-bone IK for an arm in the chest frame (shoulder rotation order YZX, elbow about X) ──
const ARM_L1 = 0.29, ARM_L2 = 0.32;
const _ikS = new THREE.Vector3(), _ikD = new THREE.Vector3(), _ikA = new THREE.Vector3(), _ikP = new THREE.Vector3(), _ikB = new THREE.Vector3();
const _ikW = new THREE.Vector3(), _ikPl = new THREE.Vector3(), _ikBl = new THREE.Vector3();
const _ikMt = new THREE.Matrix4(), _ikMl = new THREE.Matrix4(), _ikE = new THREE.Euler(0, 0, 0, 'YZX');
const ikOut = new Float32Array(4);
function solveArm(s, T, P) {
  _ikS.set(0.2 * s, 0.375, -0.005);
  _ikD.set(T[0], T[1], T[2]).sub(_ikS);
  let d = _ikD.length(); if (d < 1e-4) { _ikD.set(0, -1, 0); d = 1; }
  _ikA.copy(_ikD).divideScalar(d);
  const dc = clamp(d, ARM_L2 - ARM_L1 + 0.05, ARM_L1 + ARM_L2 - 0.004);
  const e = -Math.acos(clamp((dc * dc - ARM_L1 * ARM_L1 - ARM_L2 * ARM_L2) / (2 * ARM_L1 * ARM_L2), -1, 1));
  _ikW.set(0, -ARM_L1 - ARM_L2 * Math.cos(e), -ARM_L2 * Math.sin(e)).normalize();
  _ikPl.set(0, -1, 0).addScaledVector(_ikW, _ikW.y);                 // towards the elbow, square to the shoulder→hand line
  if (_ikPl.lengthSq() < 1e-6) _ikPl.set(0, 0, -1).addScaledVector(_ikW, _ikW.z);
  _ikPl.normalize();
  _ikP.set(P[0], P[1], P[2]); _ikP.addScaledVector(_ikA, -_ikP.dot(_ikA));
  if (_ikP.lengthSq() < 1e-6) { _ikP.set(0, 0, -1); _ikP.addScaledVector(_ikA, -_ikP.dot(_ikA)); }
  _ikP.normalize();
  _ikBl.crossVectors(_ikW, _ikPl); _ikB.crossVectors(_ikA, _ikP);
  _ikMt.makeBasis(_ikA, _ikP, _ikB); _ikMl.makeBasis(_ikW, _ikPl, _ikBl).transpose();
  _ikMt.multiply(_ikMl);
  _ikE.setFromRotationMatrix(_ikMt, 'YZX');
  ikOut[0] = _ikE.x; ikOut[1] = _ikE.y; ikOut[2] = _ikE.z; ikOut[3] = e;
}
const _qW = new THREE.Quaternion(), _qD = new THREE.Quaternion(), _vX = new THREE.Vector3(), _vY = new THREE.Vector3(), _vZ = new THREE.Vector3();
/** After the body pose is applied: arms onto the combat targets (weight cbW), weapon socket turned to the pose's direction. */
function applyCombatArms() {
  const K = SMK, w = cbW;
  if (w > 0.002) {
    solveArm(-1, K.r, K.pr);
    cur[R_SH_X] += (ikOut[0] - cur[R_SH_X]) * w; cur[R_SH_Y] += (ikOut[1] - cur[R_SH_Y]) * w; cur[R_SH_Z] += (ikOut[2] - cur[R_SH_Z]) * w; cur[R_EL] += (ikOut[3] - cur[R_EL]) * w;
    const lw = w * K.lw;
    if (lw > 0.002) {
      solveArm(1, K.l, PR_L);
      cur[L_SH_X] += (ikOut[0] - cur[L_SH_X]) * lw; cur[L_SH_Y] += (ikOut[1] - cur[L_SH_Y]) * lw; cur[L_SH_Z] += (ikOut[2] - cur[L_SH_Z]) * lw; cur[L_EL] += (ikOut[3] - cur[L_EL]) * lw;
    }
    const r = rig;
    r.L.sh.rotation.set(cur[L_SH_X], cur[L_SH_Y], cur[L_SH_Z]); r.L.el.rotation.x = cur[L_EL];
    r.R.sh.rotation.set(cur[R_SH_X], cur[R_SH_Y], cur[R_SH_Z]); r.R.el.rotation.x = cur[R_EL];
  }
  if (!anchor) return;
  if (w <= 0.002) { anchor.quaternion.copy(ANCHOR_REST); return; }
  // weapon direction in the chest frame → socket rotation relative to the wrist
  _vY.set(K.d[0], K.d[1], K.d[2]).normalize();
  _vZ.set(K.e[0], K.e[1], K.e[2]); _vZ.addScaledVector(_vY, -_vZ.dot(_vY));
  if (_vZ.lengthSq() < 1e-6) { _vZ.set(0, -1, 0); _vZ.addScaledVector(_vY, -_vZ.dot(_vY)); if (_vZ.lengthSq() < 1e-6) _vZ.set(1, 0, 0); }
  _vZ.normalize(); _vX.crossVectors(_vY, _vZ);
  _ikMt.makeBasis(_vX, _vY, _vZ); _qD.setFromRotationMatrix(_ikMt);
  _qW.copy(rig.R.sh.quaternion).multiply(rig.R.el.quaternion).multiply(rig.R.wr.quaternion).invert();
  anchor.quaternion.copy(_qW).multiply(_qD);
  if (w < 0.999) anchor.quaternion.slerp(ANCHOR_REST, 1 - w);
}
/** Combat layer on the pose (before smoothing): body offsets now, arm targets kept in SMK for applyCombatArms. */
function combatPose(dt, o, sp, gait, moving, st) {
  const C = G.combat, p = G.player;
  const active = combatOn() && st === 'foot' && !p.inVehicle && !riding && !dead;
  let want = 0; cbAtk = false;
  if (active) {
    want = combatKey(C, gait, moving);
    cbAtk = !!(C.phase && C.phase !== 'idle');
    if (cbAtk && C.style === 'punch') guardT = 1.4; else guardT = Math.max(0, guardT - dt);
  } else guardT = 0;
  cbW = damp(cbW, want, cbAtk ? 30 : 9, dt);
  if (cbW < 0.002) { cbW = 0; return; }
  // smooth the targets a little (a combo restarting mid-recover never snaps)
  const k = 1 - Math.exp(-(cbAtk ? 38 : 16) * dt), L = LIVE, S = SMK;
  for (let i = 0; i < 3; i++) { S.r[i] += (L.r[i] - S.r[i]) * k; S.d[i] += (L.d[i] - S.d[i]) * k; S.e[i] += (L.e[i] - S.e[i]) * k; S.pr[i] += (L.pr[i] - S.pr[i]) * k; S.l[i] += (L.l[i] - S.l[i]) * k; }
  for (let i = 0; i < 8; i++) S.b[i] += (L.b[i] - S.b[i]) * k;
  S.lw += (L.lw - S.lw) * k; nrm3(S.d);
  const b = S.b, w = cbW;
  o[SP_RY] += b[0] * w; o[HIPS_RY] += b[1] * w; o[SP_RX] += b[2] * w; o[BODY_Y] += b[3] * w;
  if (b[4]) crouch(o, b[4] * w * 0.9);
  o[L_SH_X] += b[5] * w; o[L_SH_Z] += b[6] * w; o[L_EL] += b[7] * w;
  o[HD_RY] -= (b[0] + b[1]) * 0.6 * w;                                     // keep looking at the target through the twist
}

function animate(dt) {
  const p = G.player, t = G.time;
  const sp = Math.hypot(p.vel.x, p.vel.z);
  const st = p.state;

  // turning + acceleration (for leans)
  const dy = angleDiff(prevYaw, p.yaw); prevYaw = p.yaw;
  yawRate = damp(yawRate, dt > 0 ? dy / dt : 0, 8, dt);
  accelF = damp(accelF, dt > 0 ? (sp - prevSpeed) / dt : 0, 6, dt); prevSpeed = sp;

  // ── locomotion layer ──
  const gait = clamp((sp - WALK_A) / (RUN - WALK_A), 0, 1);
  const moving = smoothstep(0.06, 0.9, sp);
  // stride grows with speed so the cadence stays human (≈1.35 Hz walking, ≈2.5 Hz sprinting); energy-drink sprints lengthen it
  const stride = lerp(WALK_STRIDE * clamp(0.75 + sp / WALK_A * 0.25, 0.8, 1), RUN_STRIDE, gait) * (sp > RUN ? 1 + (sp / RUN - 1) * 0.6 : 1);
  if (st !== 'down' && !airborne) phase += dt * Math.PI * 2 * sp / stride;
  poseIdle(pose, t);
  if (moving > 0) {
    poseWalk(tmp, phase, clamp(sp / 1.5, 0.25, 1));
    if (gait > 0) { poseRun(tmp2, phase); blendInto(tmp, tmp2, gait); }
    blendInto(pose, tmp, moving);
  }
  // leans: forward with acceleration, into turns
  if (!airborne) pose[SP_RX] += clamp(accelF * 0.025, -0.12, 0.15);
  pose[HIPS_RZ] += clamp(-yawRate * sp * 0.018, -0.2, 0.2);
  pose[SP_RZ] += clamp(yawRate * sp * 0.008, -0.08, 0.08);

  // ── jump: crouch, push off, tuck, reach for the ground, land ──
  if (prepT >= 0) { const k = smoothstep(0, 1, prepT / JUMP_PREP); crouch(pose, 0.5 * k); pose[SP_RX] += 0.15 * k; pose[L_SH_X] += 0.45 * k; pose[R_SH_X] += 0.45 * k; }
  airW = damp(airW, airborne && st !== 'down' && vaultT < 0 ? 1 : 0, 16, dt);
  if (airW > 0.01) {
    tmp.set(pose);
    let a;
    if (vy > 0) a = clamp(1 - vy / V_JUMP, 0, 1) * (jumpKind === 'fall' ? 0 : 1);
    else {
      const toLand = Math.max(0, p.pos.y - belowY);
      a = 1 + Math.max(clamp(-vy / V_JUMP, 0, 1) * 0.6, 1 - clamp(toLand / 0.9, 0, 1));
    }
    if (jumpKind === 'fall' && vy <= 0) a = Math.max(a, 1.35);
    jumpPose(tmp, a, airRun, airMirror);
    blendInto(pose, tmp, airW);
  }
  if (landT < landDur && st !== 'down') { // landing: quick down, slower up, deeper after a big drop
    const u = landT / landDur, k = u < 0.3 ? smoothstep(0, 1, u / 0.3) : 1 - smoothstep(0, 1, (u - 0.3) / 0.7);
    const D = (0.3 + 0.7 * landK) * k;
    crouch(pose, D); pose[SP_RX] += (0.08 + 0.3 * landK) * k; pose[L_SH_Z] += 0.25 * D; pose[R_SH_Z] -= 0.25 * D; pose[L_SH_X] -= 0.3 * D; pose[R_SH_X] -= 0.3 * D;
  }
  // ── vault: lean over, left hand on the rail, legs swing past on one side ──
  if (vaultT >= 0 && airborne) {
    const u = clamp(vaultT / VAULT_T, 0, 1), w = Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.15)), 0.6), s = vaultSide;
    tmp.set(pose);
    tmp[SP_RX] = 0.5; tmp[SP_RZ] = 0.18 * s; tmp[HIPS_RZ] = -0.35 * s; tmp[HD_RX] = 0.05; tmp[BODY_Y] = 0.05;
    tmp[L_SH_X] = -0.85; tmp[L_SH_Z] = 0.12; tmp[L_EL] = -0.06; tmp[R_SH_X] = -0.35; tmp[R_SH_Z] = -1.15; tmp[R_EL] = -0.4;
    tmp[L_HIP_X] = -1.2; tmp[L_KNEE] = 1.6; tmp[R_HIP_X] = -1.0; tmp[R_KNEE] = 1.75; tmp[L_HIP_Z] = -0.55 * s; tmp[R_HIP_Z] = -0.6 * s; tmp[L_ANK] = 0.3; tmp[R_ANK] = 0.3;
    blendInto(pose, tmp, w);
  }

  // ── punch: right hook ──
  if (punchT >= 0) {
    const u = punchT / PUNCH_T;
    const w = smoothstep(0, 0.14, u) * (1 - smoothstep(0.72, 1, u));
    const k = smoothstep(0.22, 0.5, u);
    tmp.set(pose);
    tmp[R_SH_Z] = lerp(-0.9, -1.32, smoothstep(0, 0.3, u)); tmp[R_SH_Y] = lerp(-0.75, 0.8, k); tmp[R_SH_X] = -0.15;
    tmp[R_EL] = lerp(-2.0, -1.4, k);
    tmp[L_SH_X] = -0.55; tmp[L_SH_Z] = 0.25; tmp[L_EL] = -2.05;                 // guard
    tmp[SP_RY] = lerp(-0.38, 0.5, k); tmp[HIPS_RY] = lerp(-0.12, 0.2, k); tmp[SP_RX] = 0.14; tmp[HD_RY] = lerp(0.2, -0.3, k);
    tmp[R_KNEE] = Math.max(tmp[R_KNEE], 0.2); tmp[L_KNEE] = Math.max(tmp[L_KNEE], 0.18); tmp[BODY_Y] -= 0.03; tmp[R_ANK] -= 0.1;
    blendInto(pose, tmp, w);
  }
  // ── combat (G.combat from combat.js): weapon carry, attack swings; arms are solved after smoothing ──
  combatPose(dt, pose, sp, gait, moving, st);
  // ── flinch: hit by a street fighter (no camera shake) ──
  if (flinchT >= 0) {
    const u = clamp(flinchT / 0.28, 0, 1), w = 0.65 * (u < 0.25 ? smoothstep(0, 1, u / 0.25) : 1 - smoothstep(0, 1, (u - 0.25) / 0.75)), s = flinchS;
    pose[HD_RX] -= 0.28 * w; pose[HD_RY] += 0.32 * s * w; pose[NK_RX] -= 0.08 * w; pose[SP_RX] -= 0.2 * w; pose[SP_RZ] += 0.12 * s * w; pose[SP_RY] -= 0.15 * s * w;
    pose[L_SH_Z] += 0.18 * w; pose[R_SH_Z] -= 0.18 * w; pose[L_EL] -= 0.35 * w; pose[R_EL] -= 0.35 * w; crouch(pose, 0.18 * w);
  }
  // ── stagger ──
  if (staggerT >= 0) {
    const u = staggerT / 0.42, w = 0.65 * Math.sin(Math.PI * clamp(u, 0, 1));
    tmp.set(pose);
    tmp[SP_RX] = -0.32; tmp[HD_RX] = -0.3; tmp[NK_RX] = -0.1; tmp[L_SH_Z] = 0.75; tmp[R_SH_Z] = -0.7; tmp[L_SH_X] = -0.35; tmp[R_SH_X] = -0.2;
    tmp[L_EL] = -0.5; tmp[R_EL] = -0.6; tmp[BODY_Y] = -0.05; tmp[L_KNEE] = 0.25; tmp[R_KNEE] = 0.45; tmp[R_HIP_X] = 0.2; tmp[L_HIP_X] = -0.25;
    blendInto(pose, tmp, w);
  }
  // ── entering a car ──
  if (st === 'enter' && enter.phase !== 'approach') {
    tmp.set(pose);
    if (enter.phase === 'jack') { // reach for the door, yank the driver out
      const u = enter.t / JACK_T, reach = smoothstep(0, 0.35, u), yank = smoothstep(0.4, 0.75, u);
      tmp[R_SH_X] = lerp(-1.3 * reach, -0.35, yank); tmp[R_EL] = lerp(-0.25, -1.7, yank); tmp[R_SH_Z] = -0.2;
      tmp[L_SH_X] = lerp(-0.9 * reach, -0.4, yank); tmp[L_EL] = lerp(-0.3, -1.4, yank);
      tmp[SP_RY] = lerp(0.3 * reach, -0.45, yank); tmp[SP_RX] = lerp(0.22 * reach, -0.12, yank);
      tmp[L_KNEE] = 0.25; tmp[R_KNEE] = 0.35; tmp[R_HIP_X] = 0.15 * yank; tmp[L_HIP_X] = -0.3 * yank; tmp[BODY_Y] = -0.05;
      blendInto(pose, tmp, 1);
    } else { // step in: duck, inside leg first
      const u = clamp(enter.t / STEP_IN_T, 0, 1), w = smoothstep(0, 0.6, u);
      tmp[SP_RX] = 0.6; tmp[HD_RX] = 0.15; tmp[L_HIP_X] = -1.1; tmp[L_KNEE] = 1.3; tmp[L_HIP_Z] = 0.25; tmp[R_HIP_X] = -0.35; tmp[R_KNEE] = 0.6;
      tmp[L_SH_X] = -0.7; tmp[L_EL] = -0.5; tmp[R_SH_X] = -0.5; tmp[R_EL] = -0.7; tmp[BODY_Y] = -0.2; tmp[BODY_X] = 0.06;
      blendInto(pose, tmp, w);
    }
  }
  // ── getting out ──
  if (st === 'exit' && exitT >= 0 && exitBike && ridePoses.get(exitBike)) { // off the bike: unfold from the seated pose, far leg swings over
    const u = clamp(exitT / EXIT_T, 0, 1), w = 1 - smoothstep(0.1, 1, u);
    tmp.set(ridePoses.get(exitBike).pose);
    tmp[L_HIP_Z] += 0.7 * Math.sin(Math.PI * u); tmp[L_HIP_X] -= 0.4 * Math.sin(Math.PI * u);
    blendInto(pose, tmp, w);
  } else if (st === 'exit' && exitT >= 0) {
    const u = clamp(exitT / EXIT_T, 0, 1), w = 1 - smoothstep(0.15, 1, u);
    tmp.set(pose);
    tmp[SP_RX] = 0.5; tmp[R_HIP_X] = -0.9; tmp[R_KNEE] = 1.1; tmp[L_HIP_X] = -0.3; tmp[L_KNEE] = 0.6; tmp[BODY_Y] = -0.18;
    tmp[R_SH_X] = -0.5; tmp[R_EL] = -0.6; tmp[L_SH_X] = -0.3; tmp[L_EL] = -0.5;
    blendInto(pose, tmp, w);
  }
  // ── busted: hands up ──
  if (st === 'busted') {
    tmp.set(pose);
    tmp[L_SH_Z] = 2.55; tmp[R_SH_Z] = -2.55; tmp[L_SH_X] = -0.15; tmp[R_SH_X] = -0.15; tmp[L_EL] = -0.75; tmp[R_EL] = -0.75; tmp[HD_RX] = 0.12; tmp[SP_RX] = -0.02;
    blendInto(pose, tmp, 1);
  }
  // ── down: crumple, lie, get up ──
  let downTarget = 0;
  if (st === 'down') {
    const fallU = clamp(downT / 0.5, 0, 1);
    downTarget = dead || downT < KNOCK_LIE ? fallU * fallU : 1 - smoothstep(0, 1, (downT - KNOCK_LIE) / GETUP_T);
    tmp.set(pose);
    tmp[L_SH_Z] = 1.25; tmp[R_SH_Z] = -1.05; tmp[L_SH_X] = -0.25; tmp[R_SH_X] = 0.2; tmp[L_EL] = -0.45; tmp[R_EL] = -0.9;
    tmp[L_HIP_X] = -0.35; tmp[L_KNEE] = 0.7; tmp[L_ANK] = 0.3; tmp[R_HIP_X] = -0.05; tmp[R_KNEE] = 0.15; tmp[R_ANK] = 0.4; tmp[L_HIP_Z] = 0.12; tmp[R_HIP_Z] = -0.1;
    tmp[HD_RY] = 0.5; tmp[HD_RX] = -0.1; tmp[SP_RX] = 0; tmp[SP_RY] = 0.1; tmp[HIPS_RY] = 0; tmp[BODY_Y] = 0; tmp[BODY_X] = 0;
    blendInto(pose, tmp, Math.min(1, downW * 1.4 + 0.3));
    if (downT < 0.3) { const k = Math.sin(Math.PI * downT / 0.3) * 0.8; pose[L_KNEE] += 0.6 * k; pose[R_KNEE] += 0.5 * k; pose[BODY_Y] -= 0.12 * k; pose[SP_RX] -= 0.2 * k; }
    if (!dead && downT >= KNOCK_LIE) { // push up through a crouch
      const u = clamp((downT - KNOCK_LIE) / GETUP_T, 0, 1), w = Math.sin(Math.PI * u);
      tmp.set(pose);
      tmp[L_HIP_X] = -1.4; tmp[L_KNEE] = 1.6; tmp[R_HIP_X] = -0.9; tmp[R_KNEE] = 1.7; tmp[R_ANK] = -0.4; tmp[L_ANK] = -0.3;
      tmp[SP_RX] = 0.75; tmp[L_SH_X] = -0.5; tmp[R_SH_X] = -0.2; tmp[L_EL] = -0.3; tmp[R_EL] = -0.4; tmp[L_SH_Z] = 0.3; tmp[R_SH_Z] = -0.3;
      tmp[BODY_Y] = -0.35; tmp[HD_RY] = 0; tmp[HD_RX] = -0.2;
      blendInto(pose, tmp, w);
    }
  }
  downW = st === 'down' ? downTarget : damp(downW, 0, 10, dt);

  // smooth everything a touch so state changes never snap
  // light smoothing: fast gaits, jumps and strikes keep their full swing
  const k = 1 - Math.exp(-(st === 'down' ? 14 : (cbAtk || airborne || prepT >= 0 || landT < landDur ? 50 : (sp > WALK_A + 0.5 ? 42 : 30))) * dt);
  for (let i = 0; i < NCH; i++) cur[i] += (pose[i] - cur[i]) * k;
  decayVisOff(dt);
  applyPose();
  try { applyCombatArms(); } catch (e) { cbW = 0; console.error('[player.combat]', e); }
  if (anchor) anchor.visible = st === 'foot' || st === 'down' || st === 'busted';   // no weapon while driving, riding, getting in / out

  p.group.rotation.set(0, p.yaw, 0);
}
/** Contact shadow on whatever is under him (street, car roof, wall top); fades and shrinks with height. */
function placeBlob() {
  const p = G.player; if (!blob || !p) return;
  blob.visible = p.group.visible && !p.inVehicle;
  if (!blob.visible) return;
  const lie = downW, fl = airborne ? belowY : (feetAbove > 0.05 || standV ? p.pos.y : floorAt(p.pos.x, p.pos.z));
  blob.position.set(p.pos.x - Math.sin(p.yaw) * 0.8 * lie, fl + 0.012, p.pos.z - Math.cos(p.yaw) * 0.8 * lie);
  blob.rotation.z = p.yaw;
  const h = Math.max(0, p.pos.y - fl), air = clamp(1 - h * 0.32, 0.3, 1), sc = lerp(0.72, 1, air);
  blob.scale.set((0.95 + lie * 0.25) * sc, (0.8 + lie * 1.3) * sc, 1);
  blob.material.opacity = 0.55 * air;
}
function applyPose() {
  if (!rig) return;
  const c = cur, r = rig;
  // lying down: pivot the whole body backwards about the feet, lifted by the body's thickness
  r.fall.rotation.x = -1.5 * downW;
  // seat offset (motorbike) + a decaying world-space glide (mounting / dismounting), turned into the body frame
  const yw = G.player ? G.player.yaw : 0, cy = Math.cos(yw), sy = Math.sin(yw);
  r.fall.position.set(seat.x + visOff.x * cy - visOff.z * sy, 0.13 * downW + seat.y + visOff.y, seat.z + visOff.x * sy + visOff.z * cy);
  r.hips.position.set(c[BODY_X], HIP_H + c[BODY_Y], 0);
  r.hips.rotation.set(c[HIPS_RX], c[HIPS_RY], c[HIPS_RZ]);
  r.spine.rotation.set(c[SP_RX], c[SP_RY], c[SP_RZ]);
  r.neck.rotation.set(c[NK_RX], c[HD_RY] * 0.35, 0);
  r.head.rotation.set(c[HD_RX], c[HD_RY] * 0.65, 0);
  r.L.sh.rotation.set(c[L_SH_X], c[L_SH_Y], c[L_SH_Z]); r.L.el.rotation.x = c[L_EL]; r.L.wr.rotation.x = c[L_WR] - 0.1;
  r.R.sh.rotation.set(c[R_SH_X], c[R_SH_Y], c[R_SH_Z]); r.R.el.rotation.x = c[R_EL]; r.R.wr.rotation.x = c[R_WR] - 0.1;
  r.LL.hp.rotation.set(c[L_HIP_X], 0, c[L_HIP_Z]); r.LL.kn.rotation.x = c[L_KNEE]; r.LL.an.rotation.x = c[L_ANK];
  r.RL.hp.rotation.set(c[R_HIP_X], 0, c[R_HIP_Z]); r.RL.kn.rotation.x = c[R_KNEE]; r.RL.an.rotation.x = c[R_ANK];
}

// ═════════════════════════ cameras ═════════════════════════
function startBlend(dur) {
  if (!G.camera) return;
  blendPos.copy(G.camera.position); blendQuat.copy(G.camera.quaternion); blendT = 0; blendDur = Math.max(0.05, dur);
}
function snapCamera() {
  const p = G.player; if (!p) return;
  camYaw = p.yaw; camPitch = 0.16; footDist = CAM_FOOT_DIST; pivotY = p.pos.y + 1.45; camSmoothOk = false;
  if (p.inVehicle) { chaseYaw = p.inVehicle.yaw; chaseY = p.inVehicle.pos.y; }
}

/** Position the camera for this frame (called after vehicles have moved). */
export function updateCamera(dt) {
  const p = G.player, cam = G.camera; if (!p || !cam) return;
  const v = p.inVehicle;
  dragX = drag.dx * 1.6; dragY = drag.dy * 1.6; drag.dx = drag.dy = 0;
  if (G.modal) dragX = dragY = 0;               // another screen owns the input: no camera look
  // a camera override (photo mode, mini-game, ride) just ended: ease back from wherever it left the lens
  const ov = !!G.cameraOverride;
  if (hadOverride && !ov) startBlend(0.5);
  hadOverride = ov;
  // room camera blend: 0 → 1 over ROOM_BLEND seconds at the threshold (eased, no pop)
  const inRoom = !!(curRoom && !v);
  roomU = clamp(roomU + (inRoom ? 1 : -1) * dt / ROOM_BLEND, 0, 1); roomK = smoothstep(0, 1, roomU);
  let wantFov;
  if (v && !isWrecked(v)) {
    if (riding && v === rideV) { try { updateRider(dt, v); } catch (e) { console.error('[player.rider]', e); } }
    wantFov = carCamera(dt, v);
  }
  else {
    try { carryOnVehicle(); } catch (e) { standV = null; console.error('[player.carry]', e); }
    wantFov = footCamera(dt);
  }
  placeBlob();
  try { steerChevron(dt); } catch (e) { chevron = null; }

  // blend from the previous camera (entering / leaving cars, game start, short teleports)
  if (blendT < 1) {
    blendT = Math.min(1, blendT + dt / blendDur);
    const k = smoothstep(0, 1, blendT);
    _q1.copy(cam.quaternion);
    cam.position.lerpVectors(blendPos, cam.position, k);
    cam.quaternion.slerpQuaternions(blendQuat, _q1, k);
  }
  // shake
  if (shake > 0.002) {
    const a = shake * shake * 0.22, tt = G.time * 37;
    cam.position.x += Math.sin(tt * 1.3) * a; cam.position.y += Math.sin(tt * 1.7 + 1) * a * 0.7; cam.position.z += Math.sin(tt * 1.1 + 2) * a;
    shake *= Math.exp(-5 * dt);
  } else shake = 0;

  fov = damp(fov, wantFov, v ? 4.5 : 6, dt);
  if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
}

// camera collision ignores thin things (poles, trees, sign posts): clipping past them briefly beats the boom popping in
// (upper rooms: camSolids = room.solids, plain {x0,z0,x1,z1} boxes, replace the street grid, which is solid up there)
const camSolid = c => !!c && (c.h === undefined ? c.t !== 1 : c.h > 0.9) && (c.t === 1 ? c.r >= 0.3 : Math.min(c.x1 - c.x0, c.z1 - c.z0) >= 0.25);
function camHit(x0, z0, x1, z1) {
  const near = camSolids || collidersIn(Math.min(x0, x1), Math.min(z0, z1), Math.max(x0, x1), Math.max(z0, z1));
  const dx = x1 - x0, dz = z1 - z0; let best = 1;
  for (let k = 0; k < near.length; k++) {
    const c = near[k]; if (!camSolid(c)) continue;
    if (c.t === 1) {
      const fx = x0 - c.x, fz = z0 - c.z, a = dx * dx + dz * dz, b = 2 * (fx * dx + fz * dz), cc = fx * fx + fz * fz - c.r * c.r;
      const disc = b * b - 4 * a * cc; if (disc < 0 || a < 1e-9) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a); if (t >= 0 && t < best) best = t;
    } else {
      let t0 = 0, t1 = 1;
      if (Math.abs(dx) < 1e-9) { if (x0 < c.x0 || x0 > c.x1) continue; }
      else { let a = (c.x0 - x0) / dx, b = (c.x1 - x0) / dx; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (Math.abs(dz) < 1e-9) { if (z0 < c.z0 || z0 > c.z1) continue; }
      else { let a = (c.z0 - z0) / dz, b = (c.z1 - z0) / dz; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (t0 <= t1 && t0 < best) best = t0;
    }
  }
  return best;
}
function camPush(q, r) { // push the point q out of solid colliders (2 passes)
  for (let it = 0; it < 2; it++) {
    const near = camSolids || collidersIn(q.x - r, q.z - r, q.x + r, q.z + r);
    for (let k = 0; k < near.length; k++) {
      const c = near[k]; if (!camSolid(c)) continue;
      if (c.t === 1) { const dx = q.x - c.x, dz = q.z - c.z, d = Math.hypot(dx, dz), rr = r + c.r; if (d < rr && d > 1e-6) { q.x += dx / d * (rr - d); q.z += dz / d * (rr - d); } continue; }
      const qx = Math.max(c.x0, Math.min(c.x1, q.x)), qz = Math.max(c.z0, Math.min(c.z1, q.z)), dx = q.x - qx, dz = q.z - qz, d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) { const d = Math.sqrt(d2); q.x += dx / d * (r - d); q.z += dz / d * (r - d); }
      else { const l = q.x - c.x0, rg = c.x1 - q.x, t = q.z - c.z0, b = c.z1 - q.z, m = Math.min(l, rg, t, b);
        if (m === l) q.x = c.x0 - r; else if (m === rg) q.x = c.x1 + r; else if (m === t) q.z = c.z0 - r; else q.z = c.z1 + r; }
    }
  }
}
/** Keep a camera point inside a room box (0.25 m margin, under the ceiling); near the doorway it may trail outside through the door slot. */
function roomClamp(r, q, nearDoor) {
  const m = 0.25;
  let x = clamp(q.x, r.x0 + m, r.x1 - m), z = clamp(q.z, r.z0 + m, r.z1 - m), top = r.y + r.h - 0.2;
  const d = r.door;
  if (nearDoor && d && d.w > 0) {
    const nx = d.nx || 0, nz = d.nz || 0, out = (q.x - x) * nx + (q.z - z) * nz;  // how far past the door wall the lens wants to be
    if (out > 0) {
      const tx = -nz, tz = nx, lat = (q.x - d.x) * tx + (q.z - d.z) * tz, hw = Math.max(0.08, d.w / 2 - 0.22);
      const lc = clamp(lat, -hw, hw);
      x = q.x + (lc - lat) * tx; z = q.z + (lc - lat) * tz;           // through the slot: keep the outward reach, centre laterally
      top = Math.min(top, r.y + 2.0);                                  // and under the door head
    }
  }
  q.x = x; q.z = z; q.y = clamp(q.y, r.y + 0.35, Math.max(r.y + 0.4, top));
}
const _rq = { x: 0, y: 0, z: 0 };
function footCamera(dt) {
  const p = G.player, I = G.input, cam = G.camera;
  const modal = !!G.modal;
  const lx = modal ? 0 : (I ? I.lookX : 0) + dragX, ly = modal ? 0 : (I ? I.lookY : 0) + dragY;
  if ((lx || ly) && !dead) { camYaw -= lx * 0.0024; camPitch = clamp(camPitch + ly * 0.0018, -0.5, 1.05); lastMouse = G.time; }
  const sp = Math.hypot(p.vel.x, p.vel.z);
  const rk = roomK, room = curRoom && !p.inVehicle ? curRoom : null, upper = upperRoom();
  if (dead) { camYaw += dt * 0.22; camPitch = damp(camPitch, 0.62, 1.2, dt); }
  else if (G.time - lastMouse > 1.4) {
    if (sp > 0.4 && p.state === 'foot') {
      const d = angleDiff(camYaw, Math.atan2(p.vel.x, p.vel.z));
      // rooms: follow the walk direction a little quicker (tight spaces, short boom)
      if (Math.abs(d) < 2.2) camYaw += d * (1 - Math.exp(-dt * (0.35 + sp * 0.22 + rk * 0.9)));
    }
    camPitch = damp(camPitch, lerp(0.16, 0.08, rk), 0.9, dt);
  }
  // pivot: upper back (eye height in rooms), lower when lying down
  const ground = floorAt(p.pos.x, p.pos.z);
  const stand = lerp(1.45, ROOM_EYE, rk);
  // airborne: follow only half of the jump's height (no bobbing), catch up on the surface he lands on
  if (!airborne) refY = p.pos.y; else refY = Math.min(refY, p.pos.y);
  const baseY = airborne ? refY + (p.pos.y - refY) * 0.5 : p.pos.y;
  const pivTarget = (p.state === 'down' ? lerp(baseY + stand, ground + 0.55, downW) : baseY + stand + cur[BODY_Y] * 0.5);
  pivotY = damp(pivotY, pivTarget, airborne || Math.abs(pivTarget - pivotY) > 0.3 ? 7 : 12, dt);
  const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
  let px = p.pos.x, pz = p.pos.z;
  if (p.state === 'down') { px -= Math.sin(p.yaw) * 0.7 * downW; pz -= Math.cos(p.yaw) * 0.7 * downW; }
  // shoulder offset: right shoulder by default, swings to the left one when a wall crowds the right side
  const ux = -fz, uz = fx;                                    // camera right
  const tR = camHit(px, pz, px + ux * 1.5, pz + uz * 1.5), tL = camHit(px, pz, px - ux * 1.5, pz - uz * 1.5);
  if (shoulderS > 0) { if (tR < 0.55 && tL > tR + 0.25) shoulderS = -1; }
  else if (tR > 0.8 || (tL < 0.55 && tR > tL + 0.25)) shoulderS = 1;
  if (startWide && (Math.hypot(p.pos.x - POI.start.x, p.pos.z - POI.start.z) > 2.5 || p.state !== 'foot')) startWide = false;
  shoulderK = damp(shoulderK, shoulderS * (startWide ? 2.6 : 1), startWide ? 6 : 2.5, dt);
  const sideFree = lerp(0.5, 0.3, rk);
  const tS = shoulderK >= 0 ? tR : tL, roomSide = Math.max(0, tS * 1.5 - sideFree);  // keep some of the side free
  const off = Math.min(Math.abs(shoulderK) * lerp(CAM_SHOULDER, 0.42, rk), roomSide, 1.0) * Math.sign(shoulderK || 1);
  px += ux * off; pz += uz * off;
  const cp = Math.cos(camPitch), spch = Math.sin(camPitch);
  const want = lerp(dead ? 6.5 : CAM_FOOT_DIST + 0.35 * clamp((sp - WALK) / (RUN - WALK), 0, 1), ROOM_BOOM, rk);
  // boom: three parallel rays (centre and ±0.3 m) so corners and window frames cannot slip between them
  let th = 1;
  const rw = lerp(0.3, 0.18, rk);
  for (let k = -1; k <= 1; k++) {
    const ox = ux * rw * k, oz = uz * rw * k;
    th = Math.min(th, camHit(px + ox, pz + oz, px + ox - fx * cp * want, pz + oz - fz * cp * want));
  }
  const margin = lerp(0.45, 0.22, rk), minB = lerp(0.55, 0.45, rk);
  const allowed = th < 1 ? Math.max(minB, want * th - margin) : want;
  // pull in fast but smoothly, ease back out slowly; a corner may cut the view for a moment, but the lens itself
  // never goes into geometry: if it would, snap to the free length
  footDist = allowed < footDist ? damp(footDist, allowed, 10, dt) : damp(footDist, allowed, 1.8 + rk * 2, dt);
  let d = footDist;
  const pr = lerp(0.55, 0.24, rk), pr2 = lerp(0.4, 0.2, rk);
  _cp.x = px - fx * cp * d; _cp.z = pz - fz * cp * d;
  let bx = _cp.x, bz = _cp.z;
  camPush(_cp, pr); // keep the lens well off wall faces and shop windows (segment tests are zero-width)
  if (Math.hypot(_cp.x - bx, _cp.z - bz) > 0.4 && d > allowed) {
    footDist = d = allowed; _cp.x = bx = px - fx * cp * d; _cp.z = bz = pz - fz * cp * d; camPush(_cp, pr);
  }
  // smooth the sideways push so nothing pops, but never let the smoothing carry the lens into a wall
  if (camSmoothOk) { camX = damp(camX, _cp.x, 14, dt); camZ = damp(camZ, _cp.z, 14, dt); } else { camX = _cp.x; camZ = _cp.z; camSmoothOk = true; }
  if (Math.hypot(camX - _cp.x, camZ - _cp.z) > 1.2) { camX = _cp.x; camZ = _cp.z; }
  _cp.x = camX; _cp.z = camZ; camPush(_cp, pr2); camX = _cp.x; camZ = _cp.z;
  let x = camX, z = camZ;
  const close = clamp((lerp(2.7, 1.2, rk) - d) / 1.9, 0, 1) * (1 - rk * 0.7); // boom squeezed by a wall: lift and look down over the shoulder
  let y = pivotY + spch * d + 0.42 * close;
  y = Math.max(y, floorAt(x, z) + 0.4);
  // inside a room: keep the lens in the room box (it may trail out through the doorway within 1.6 m of it)
  if (room && rk > 0) {
    const dr = room.door, nearDoor = !!(dr && !room.upper && Math.hypot(p.pos.x - dr.x, p.pos.z - dr.z) < 1.6);
    _rq.x = x; _rq.y = y; _rq.z = z; roomClamp(room, _rq, nearDoor);
    const w = room.upper ? 1 : rk;                                   // upstairs there is nothing outside: always clamp
    x = lerp(x, _rq.x, w); y = lerp(y, _rq.y, w); z = lerp(z, _rq.z, w);
    camX = x; camZ = z;
  } else if (upper) {
    _rq.x = x; _rq.y = y; _rq.z = z; roomClamp(upper, _rq, false); x = camX = _rq.x; y = _rq.y; z = camZ = _rq.z;
  }
  cam.position.set(x, y, z);
  // hide the hero when the lens is right at his head
  if (rig) {
    const hd = Math.hypot(x - p.pos.x, z - p.pos.z), dy = y - (p.pos.y + 1.5), lens = Math.hypot(hd, Math.max(0, Math.abs(dy) - 0.25));
    rig.fall.visible = p.state === 'down' || (rk > 0.5 ? lens > 0.5 : hd > 0.62);
  }
  _v1.set(x + fx * cp, y - spch - 0.28 * close, z + fz * cp);
  cam.lookAt(_v1);
  return lerp(FOV_FOOT, FOV_ROOM, rk);
}

/** The speed the camera reacts to: G.fx.speed (vehicles.js), or derived from the vehicle when that is not written. */
function fxSpeed(v, as) {
  const f = G.fx; let s = f && typeof f.speed === 'number' ? f.speed : -1;
  if (!(s >= 0) || (s < 0.01 && as > 4)) s = clamp(as / 70, 0, 1);
  return s;
}
function carCamera(dt, v) {
  const I = G.input, cam = G.camera, modal = !!G.modal;
  const lx = modal ? 0 : (I ? I.lookX : 0) + dragX, ly = modal ? 0 : (I ? I.lookY : 0) + dragY;
  if (lx || ly) { orbitYaw -= lx * 0.004; orbitPitch = clamp(orbitPitch + ly * 0.003, -0.25, 0.9); lastOrbit = G.time; }
  else if (G.time - lastOrbit > 1.3) { orbitYaw = damp(orbitYaw, 0, 2.2, dt); orbitPitch = damp(orbitPitch, 0, 2.2, dt); }
  const back = !modal && I && I.act('lookBack') ? Math.PI : 0;
  const speed = v.speed || 0, as = Math.abs(speed);
  const dy = angleDiff(prevCarYaw, v.yaw); prevCarYaw = v.yaw;
  carYawRate = damp(carYawRate, dt > 0 ? dy / dt : 0, 5, dt);
  chaseY = damp(chaseY, v.pos.y, 9, dt);
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  const hgt = (v.spec && v.spec.hgt) || 1.45;
  const bike = riding && v === rideV;
  const lean = bike ? (v.lean || 0) : 0;
  // speed feel: G.fx.speed 0..1, nitro boost 0..1 → wider lens, pull-back, a kick when the nitro lights, fine high-frequency shake
  const fs = fxSpeed(v, as);
  const boost = clamp((G.fx && G.fx.boost) || (v.boosting ? 1 : 0), 0, 1);
  if (boost > 0.2 && prevBoost <= 0.2) kick = 1;
  prevBoost = boost;
  kick *= Math.exp(-4.5 * dt); if (kick < 0.002) kick = 0;
  boostK = damp(boostK, boost, 3.5, dt);
  if (dt > 0) {
    if (G.input && G.input.rumble && kick > 0.98) { try { G.input.rumble(120, 0.4, 0.8); } catch (e) { /* no pad */ } }
  }
  // heading the chase camera aims to sit behind: between nose and travel direction (shows drifts) — smoothed so it never jitters
  let rawOff = 0;
  if (as > 3 && speed > 0) rawOff = angleDiff(v.yaw, Math.atan2(v.vel.x, v.vel.z)) * 0.45;
  driftOff = damp(driftOff, rawOff, 7, dt);
  const head = v.yaw + driftOff;
  const mode = CAM_MODES[camMode];
  const lam = mode === 'far' ? 4 : 6;
  chaseYaw = dampAngle(chaseYaw, head, lam, dt);
  const lagMax = mode === 'far' ? 0.38 : 0.26, lag = angleDiff(head, chaseYaw);
  if (Math.abs(lag) > lagMax) chaseYaw = head + Math.sign(lag) * lagMax;
  // turn look-ahead: aim toward the inside of the turn and ahead with speed
  const lead = clamp(carYawRate * (0.7 + Math.min(as, 60) * 0.012), -1.4, 1.4), ahead = 1.5 + Math.min(as, 80) * 0.12;
  const fovSpeed = (FOV_CAR1 - FOV_CAR0) * smoothstep(4, 42, as) + 8 * Math.pow(fs, 1.6) + 5 * boostK + 3 * kick;
  if (rig) rig.fall.visible = !(bike && mode === 'bonnet');

  if (mode === 'bonnet') {
    const yaw = v.yaw + orbitYaw + back;
    let x, y, z;
    if (bike) { // helmet view
      const r = (v.spec && v.spec.rider) || { y: 0.9, z: -0.25 };
      x = v.pos.x + s * (r.z + 0.42); z = v.pos.z + c * (r.z + 0.42); y = v.pos.y + r.y + 0.62;
    } else { x = v.pos.x + s * v.halfL * 0.32; z = v.pos.z + c * v.halfL * 0.32; y = v.pos.y + hgt * 0.74; }
    cam.position.set(x, y, z);
    _v1.set(x + Math.sin(yaw) * 10, y - 0.35 - orbitPitch * 6, z + Math.cos(yaw) * 10);
    cam.lookAt(_v1);
    if (bike) cam.rotateZ(lean * 0.75);
    speedShake(fs * 1.3, dt);
    return FOV_CAR0 + 4 + fovSpeed;
  }
  let yaw = chaseYaw + orbitYaw + back, dist, h, side = 0, lookY = 1.0;
  const asC = Math.min(as, 60);
  if (mode === 'far') { dist = 9.6 + asC * 0.05; h = 3.3; }
  else if (mode === 'cinema') { dist = 3.2; h = 0.55; side = 4.1; lookY = 0.75; }
  else if (bike) { dist = 4.6 + asC * 0.03; h = 1.55 - 0.2 * fs; lookY = 1.05; }
  else { dist = 6.1 + asC * 0.022; h = 2.1 - 0.25 * fs; }
  if (mode !== 'cinema') dist += 0.55 * boostK + 0.45 * kick;                // nitro: pull back a little, kick on ignition
  chaseDist = damp(chaseDist, dist, 4, dt);
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  // camera position (behind, optionally swung to the side for the cinematic camera)
  let x = v.pos.x - fx * chaseDist + (-fz) * -side, z = v.pos.z - fz * chaseDist + fx * -side;
  const op = orbitPitch;
  let y = chaseY + h + op * chaseDist * 0.8 - 0.08 * kick;
  // keep out of walls
  const t = segmentHit(v.pos.x, v.pos.z, x, z, 2.2);
  if (t < 1) { const k = Math.max(0.25, t - 0.08); x = v.pos.x + (x - v.pos.x) * k; z = v.pos.z + (z - v.pos.z) * k; y = chaseY + h * k + 1.0 * (1 - k); }
  y = Math.max(y, groundY(x, z) + 0.4);
  cam.position.set(x, y, z);
  // aim: ahead of the car, into the turn (left of heading = (cos, -sin))
  const aimK = back ? -1 : 1;
  _v1.set(v.pos.x + s * ahead * aimK + c * lead * aimK, chaseY + lookY, v.pos.z + c * ahead * aimK - s * lead * aimK);
  if (mode === 'cinema') _v1.set(v.pos.x + s * 1.6, chaseY + lookY, v.pos.z + c * 1.6);
  cam.lookAt(_v1);
  if (bike && mode !== 'cinema') cam.rotateZ(lean * 0.3);                   // roll a little with the bike
  if (mode !== 'cinema') speedShake(fs, dt);
  return FOV_CAR0 + fovSpeed;
}
/** Fine, high-frequency camera shake that grows with speed (rotation only: a few pixels, never swimming), stronger under nitro. */
function speedShake(fs, dt) {
  if (dt <= 0) return;
  const a = 0.0024 * fs * fs * fs + 0.0032 * boostK + 0.009 * kick;
  if (a < 0.00015) return;
  const t = G.time;
  const nx = Math.sin(t * 97.3) * 0.6 + Math.sin(t * 151.7 + 1.3) * 0.4, ny = Math.sin(t * 83.1 + 2.1) * 0.6 + Math.sin(t * 137.9 + 0.4) * 0.4;
  G.camera.rotateX(nx * a); G.camera.rotateY(ny * a * 0.7);
}
