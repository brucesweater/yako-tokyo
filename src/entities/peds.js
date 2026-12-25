// peds.js — pedestrians and crossing crowds.
// PED CONTRACT — each entry of G.peds: {x, z, yaw, r (≈0.3), state:'walk'|'wait'|'cross'|'stand'|'flee'|'stagger'|'down'|'getup'|'wave',
//   alive:boolean, role:''|'stand'|'driver'|'passenger', vx, vz (m/s), h (height m), hard (stays down)}.
// A fixed pool of people walks the sidewalk rings of BLOCKS (keeping left), queues at the kerb on red, floods the
// scramble in its all-way phase (diagonals included), dodges and flees cars, staggers when punched, tumbles when hit.
// Rendering: ~15 InstancedMeshes (torso, hips, thighs, shins, upper arms, forearms, hands, head, hair, long hair,
// masks, bags, phones, clear + coloured umbrellas) whose instance matrices are computed here every frame.
// v2: static people for rooms (spawnStatic / removeStatic, kept OUT of G.peds), uniforms (apron, chef headband, waistcoat,
// guard cap), outdoor life (talking pairs, phone / lean under awnings, bus-stop sitters, taxi queue), couples and small
// groups walking together, district looks (night life in Beni-kōji, school run + commuters elsewhere), rounder heads with
// hair that hugs the skull, fringes, and reactions to fast cars (flinch when one passes close, hold back at the kerb).
// Extra walker fields (v2): pose ''|'talk'|'phone'|'lean'|'sit'|'counter'|'stand', lead (the ped this one walks with, or null),
// anchor (true = stays at a fixed outdoor spot), static (true only for spawnStatic people, never in G.peds).
//
// v3 (round 3, ARCH3) — health, knock-out, death, witnesses:
//   Fields on every G.peds entry: hp, hpMax (100; 'street'/'host'/'deliv' 140; 'elder' 60), dead, down (lying on the ground
//   alive), hostile (squaring up to the player). (The fall pivot height that used to live in p.hp is now p.hy.)
//   New states: 'cower' (crouch, hands over the head), 'call' (phones it in), 'fight' (hostile, punches the player),
//   'dazed' (just got up after a knock-out, wobbles off).
//   Exports: pedsNear(x, z, r, out) · damagePed(ped, dmg, info) → {dead, down, hp} · staticsNear(x, z, r, y, out) ·
//   damageStatic(h, dmg, info) · isHostile(ped).
//   Events: 'pedhit' {ped, x, z, dmg, by, weapon} · 'peddown' {ped, x, z, by, ko} · 'peddead' {ped, x, z, by, weapon} ·
//   'crime' {kind: 'assault'|'weapon'|'kill'|'body', x, z, seen, room, weapon, by, ped}. The legacy 'pedHit' is still emitted
//   for car contacts and for the old hitPed(…, 'punch') path only (NOT for damagePed calls from combat.js).
//
// PROGRESS NOTES (round 3) — done: health/KO/death rules, events, crime + witness count (distance, facing, segmentHit
//   line of sight, rooms), flee (reaction delay, sprint, clear-direction probing, look back, calm down), cower, call,
//   fight-back ('street'/'host'), getup → dazed → walk off, directional stagger, kerb-aware knock-down, natural lying
//   pose, dither fade of bodies (25 s) + slot recycle, cars kill at speed, kids never hurt, statics duck in their room.
//   Verified by smoke scripts (pd3): thresholds per weapon profile, events/payloads, witnesses seen/unseen (facing, corner,
//   across the road), flee paths (0 segments through colliders, median 15 m in 4 s), fight-back → player.damage, body found
//   later, fade + recycle, 60 s soak with 30 attacks (no stuck states, count back to normal). Screenshots: fight stance,
//   cowering walker, clerk ducked behind the konbini counter, backward stagger.
//   Open: the lying KO pose was only seen small / half hidden in a screenshot; the dither fade was checked by numbers only.
//   Tuning knobs: KO_PAST, MAG, MAX_FIGHT / MAX_CALL, carHit (dmg = (closing − 2.5) × 8.5, lethal above 13.5 m/s).
// REVIEW (rvc, round 3): unhook() no longer clears p.xn (a startled walker left in 'wait'/'cross' threw in sigGo every frame
//   and froze the rest of the crowd loop); sigGo / signalRemaining tolerate a null node; bodies keep head and feet out of
//   walls and shelves while settling (slide, or a quarter turn in a narrow aisle).
// PROGRESS NOTES (round 3.1, feel) — calmer knock-downs, same rules (hp, KO / death thresholds, knock-over rule on mag,
//   witnesses, crime events untouched): throw speed ×0.45 capped 4 m/s (was capped 15), lift ≤ 2.2 m/s (was ≤ 5.5),
//   tumble 2 + min(2, mag·0.25) rad/s (was 2.2 + mag·0.85), smaller bounce, more ground friction, a knock-over (not a KO)
//   stays down 1.8–3.2 s (was 2.8–5.3), stagger shorter / smaller, jolts and car shoves of a body softer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { G } from '../core/g.js';
import { clamp, lerp, damp, dampAngle, smoothstep, mergeGeos, tint, rng } from '../core/util.js';
import {
  BLOCKS, XROADS, ZROADS, nodeAt, SCRAMBLE, CW_GAP, CW_W, BOUND, CURB,
  signalState, signalRemaining, groundY, surfaceAt, resolveCircle, isBlocked, POI, districtAt, blockAt,
  segmentHit, roomAt,
} from '../world/layout.js';
import * as props from '../world/props.js';
import * as player from './player.js';   // namespace (circular import is fine: used only at run time) → player.damage

// ───────────────────────── tuning ─────────────────────────
const MAXS = 110;              // static people (rooms) — drawn with the same instanced meshes (round 3: 23 rooms; 44 ran out and staff silently failed to spawn)
const MAXP = 260;              // pool size (hard cap)
const BASE_COUNT = 170;        // × G.quality.density
const DESPAWN_R = 150, SPAWN_R = 145;
const INS = 1.6;               // ring inset from the kerb (sidewalk centre)
const NBX = XROADS.length - 1, NBZ = ZROADS.length - 1;
const TAU = Math.PI * 2;
const HC = 1.6, HS = 4096;     // spatial hash cell size / table size
const ANIM_FAR2 = 90 * 90, DRAW_FAR2 = 135 * 135;
const CQX = [1, -1, -1, 1], CQZ = [1, 1, -1, -1], CNI = [0, 1, 1, 0], CNJ = [0, 0, 1, 1];

// ───────────────────────── module state ─────────────────────────
const pool = [], free = [];
const hHead = new Int32Array(HS), hNext = new Int32Array(MAXP);
const bDist = new Float32Array(BLOCKS.length);
const frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere(new THREE.Vector3(), 1.3);
const MAXV = 160;
const nearV = new Array(MAXV).fill(null);
const vX = new Float32Array(MAXV), vZ = new Float32Array(MAXV), vFx = new Float32Array(MAXV), vFz = new Float32Array(MAXV);
const vVx = new Float32Array(MAXV), vVz = new Float32Array(MAXV), vSp = new Float32Array(MAXV), vSide = new Uint8Array(MAXV);
let nV = 0, focusX = 0, focusZ = 0, camX = 0, camZ = 0, ready = false, lastHorn = -9, frameN = 0;
// clear bubbles: around POI.start (the opening shot) and around the player on foot; cam→player sight line
let bubSX = 0, bubSZ = 0, bubSR = 0, bubPX = 0, bubPZ = 0, bubPR = 0, startT = -99, losOn = false, losX = 0, losZ = 0, losL = 0, losDx = 0, losDz = 0;
function inBubble(x, z, pad = 0) {
  if (bubSR > 0 && (x - bubSX) ** 2 + (z - bubSZ) ** 2 < (bubSR + pad) ** 2) return true;
  return bubPR > 0 && (x - bubPX) ** 2 + (z - bubPZ) ** 2 < (bubPR + pad) ** 2;
}
/** Push (x,z) of object o out of the bubbles; k = 1 snaps, smaller eases. Returns true if it moved. */
function pushOut(o, kx, kz, k) {
  let moved = false;
  for (let b = 0; b < 2; b++) {
    const cx = b ? bubPX : bubSX, cz = b ? bubPZ : bubSZ, r = b ? bubPR : bubSR; if (r <= 0) continue;
    let dx = o[kx] - cx, dz = o[kz] - cz; const d2 = dx * dx + dz * dz; if (d2 >= r * r) continue;
    let d = Math.sqrt(d2); if (d < 1e-3) { dx = 1; dz = 0; d = 1; } else { dx /= d; dz /= d; }
    o[kx] += dx * (r - d) * k; o[kz] += dz * (r - d) * k; moved = true;
  }
  return moved;
}
const liftU = { value: 0.05 };
const meshes = [], M = [], C = [], F = [], FA = [], cnt = new Int32Array(32);
let curFade = 0;                 // v3: per-instance dither fade (0 = solid, 1 = gone) written by put()
const TORSO = 0, HIPS = 1, THIGH = 2, SHIN = 3, UARM = 4, FARM = 5, HAND = 6, HEAD = 7, HAIR = 8, HAIRL = 9,
  MASK = 10, BAG = 11, PHONE = 12, UMBC = 13, UMBK = 14, TAIL = 15, COLLAR = 16, HAIRX = 17,
  FTORSO = 18, FLIMB = 19, FSHIN = 20, FHEAD = 21, FRINGE = 22, APRON = 23, CAP = 24, HBAND = 25, NMESH = 26;
const statics = [], sfree = [];   // static people (spawnStatic)
const lifeSpots = [];             // outdoor anchored spots: {x, z, yaw, pose, seatH, use, p, cool}
const FAR_R2 = 45 * 45;          // beyond this camera distance people use the light far shapes
const _m0 = new THREE.Matrix4(), _mR = new THREE.Matrix4(), _mT = new THREE.Matrix4(), _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _sc = new THREE.Vector3(), _ax = new THREE.Vector3();
const _phoneC = new THREE.Color();

// ───────────────────────── looks ─────────────────────────
const hx = a => a.map(h => new THREE.Color(h));
const SKIN = hx([0xf1d2b6, 0xe8c4a0, 0xdcb08a, 0xecc9a8, 0xc99a74, 0xf5dcc4, 0xd8a77f, 0xb98462, 0x8d5e40]);
const SKIN_W = [14, 16, 12, 12, 7, 8, 6, 3, 1];
const HAIR_C = hx([0x0e0d0d, 0x141110, 0x1d1714, 0x2b2019, 0x4a3324, 0x6e4b30, 0xa47b4f, 0x8f8f8c]);
const HAIR_W = [16, 16, 12, 8, 5, 4, 1, 0];
const SUIT = hx([0x1b1d22, 0x23262e, 0x16181d, 0x2b2e36, 0x1c2233, 0x30323a, 0x262a35]);
const SHIRT = hx([0xd9dde2, 0xc9d3de, 0xe6e6e1]);
const OFFICE_W = hx([0x2a3550, 0xdfe2e8, 0x6b4f32, 0x26262b, 0x5e636e, 0x4a3f5c, 0x3a3f4d, 0x7b2f3a, 0x3d4a3a]);
const DARK_BOT = hx([0x18181c, 0x22232a, 0x2d2d33, 0x3a3c44, 0x6b6560]);
const STUDENT = hx([0x1b2235, 0x141416, 0x232a3f]);
const STUDENT_B = hx([0x3a3d45, 0x1b2235, 0x2a2c33]);
const HOODIE = hx([0x6f7378, 0x1a1b1e, 0x4c5240, 0xd4d8de, 0x7e2c2c, 0x94782c, 0x2f4f6f, 0x3d3a3a, 0x5a3d2a, 0x2e5d57]);
const JEANS = hx([0x2c3a55, 0x1f2738, 0x18181b, 0x5a5650, 0x3b4a66, 0x4a463e]);
const CASUAL_W = hx([0x6b7d5c, 0x9a3b4a, 0xdfe3ea, 0x2b2b30, 0x6d7f8f, 0xb0466a, 0x51624a, 0x9c8440, 0x24304a]);
const COAT = hx([0x2a2622, 0x3b3530, 0x6a5641, 0x1e2026, 0x2f3540, 0x4a4a48, 0x3d4236, 0x55473c, 0x24282f]);
const SKIRT = hx([0x1d1d22, 0x2c3a55, 0x8a8f99, 0x5b4a3e, 0x6a2a35]);
const TIGHTS = hx([0x1a181a, 0x2a2426]);
const DELIV = hx([0x1f8f88, 0xd8661c, 0x2a7a3c]);
const ELDER = hx([0x5a5248, 0x6f6a62, 0x3a4250, 0x4d4a3f, 0x5c4e44]);
const BAGS = hx([0x15161a, 0x1d1f26, 0x2b3f6b, 0x3a3328, 0x5c1f24, 0x2e2e2e]);
const UMB_K = hx([0x16171a, 0x1f2a44, 0x1a1a1a, 0x24262c, 0x101114, 0x2b2236, 0x5e1a24, 0x24332c, 0x6f7177]); // mostly dark
const UMB_CLR = hx([0xffffff, 0xeef4ff, 0xf6fbff]);
const MASKS = hx([0xf2f2ef, 0xf6f6f4, 0xe8e6e0, 0x2a2a2e, 0xd9cfc3]);
// v2 looks: night life, kids, uniforms
const NIGHT_W = hx([0x7a1f3d, 0x111114, 0xc9b9a6, 0x2b5d8a, 0x9a2a2a, 0xd8d2cc, 0x5b2a6e, 0x1d3b3a, 0xb8865a]);
const NIGHT_SK = hx([0x101013, 0x1a1a20, 0x6a1a2a, 0x2a2a34, 0xd8d0c4, 0x3a2a48]);
const HOST_SH = hx([0x6a1c2c, 0x1a1a24, 0xd8dce4, 0x3a2a5a, 0x7a7f88, 0x0e0e10]);
const STREET = hx([0x111113, 0x1b1c1f, 0x6b2020, 0x2a3a2a, 0x3c3c44, 0xc9c9c2]);
const BLEACH = hx([0xb08a58, 0x9c7a50, 0x8a6a48, 0xc8b8a0, 0x6a5a5a]);
const KID_TOP = hx([0x2a4a7a, 0xd8d8d2, 0x8a2a2a, 0x3a5a3a, 0xe0b040]);
const RANDO = hx([0x8a1a1a, 0x141416, 0x5a2a1a, 0x8a3a5a]);
const CLERK_SH = hx([0x9cc4dc, 0xa6d4b4, 0xe8e2d0, 0xd8dce8]);
const CLERK_AP = hx([0x1e6b4a, 0x1d4f8a, 0xc8601a, 0x8a1d2a]);
const GUARD = hx([0x34405a, 0x3a4652, 0x2c3444]);
let R = Math.random;              // dress() randomness (seeded for statics with look.seed)
const pickA = a => a[(R() * a.length) | 0];
function pickW(a, w) {
  let t = 0; for (let i = 0; i < w.length; i++) t += w[i];
  let r = R() * t; for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return a[i]; }
  return a[0];
}

// ───────────────────────── geometry ─────────────────────────
// Budget: ≈1450 triangles for a near, fully dressed person (≈1270 before the smooth pass), ≈480 beyond FAR_R.
// Every part has welded seams and averaged vertex normals (smooth, never faceted); limbs end in ball domes so
// shoulders, elbows, hips and knees stay closed when bent; caps hidden inside a neighbouring part are left open.
const POLE = 1e-4;
/** Smooth lathe. prof = [[r, y], …] bottom→top; r ≤ POLE makes a single pole vertex (a fan cap). The seam is welded,
 *  so computeVertexNormals averages all round. Ends without a pole stay open. Indexed, position + normal only. */
function lathe(prof, seg) {
  const pos = [], idx = [], rows = [];
  for (const q of prof) {
    const r = q[0], y = q[1];
    if (r <= POLE) { rows.push(-1 - pos.length / 3); pos.push(0, y, 0); }
    else { rows.push(pos.length / 3); for (let s = 0; s < seg; s++) { const a = s / seg * TAU; pos.push(r * Math.sin(a), y, r * Math.cos(a)); } }
  }
  for (let k = 0; k < rows.length - 1; k++) {
    const A = rows[k], B = rows[k + 1];
    if (A < 0 && B < 0) continue;
    for (let s = 0; s < seg; s++) {
      const s1 = (s + 1) % seg;
      if (A < 0) idx.push(-1 - A, B + s1, B + s);
      else if (B < 0) idx.push(A + s, A + s1, -1 - B);
      else idx.push(A + s, A + s1, B + s1, A + s, B + s1, B + s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Limb hanging from a joint at y = 0: prof = [[y, r], …] top→bottom. dome: a ball of radius r0 over the joint
 *  (so the parent's open end is always covered when the joint bends); else a low pole. Bottom end open. */
function limb(prof, seg, dome) {
  const pts = [];
  for (let i = prof.length - 1; i >= 0; i--) pts.push([prof[i][1], prof[i][0]]);
  const r0 = prof[0][1], y0 = prof[0][0];
  const dh = dome === true ? 1 : dome; // dome height (1 = a full ball; the shoulder uses a flatter one that stays under the shoulder line)
  if (dome) { pts.push([r0 * 0.74, y0 + r0 * 0.67 * dh]); pts.push([0, y0 + r0 * dh]); } else pts.push([0, y0 + r0 * 0.55]);
  return lathe(pts, seg);
}
/** Average the normals of coincident vertices (sphere seams and poles after a deformation). */
function weldNormals(g) {
  const p = g.attributes.position, n = g.attributes.normal, map = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = Math.round(p.getX(i) * 2e4) + ',' + Math.round(p.getY(i) * 2e4) + ',' + Math.round(p.getZ(i) * 2e4);
    const a = map.get(key); if (a) a.push(i); else map.set(key, [i]);
  }
  for (const a of map.values()) {
    if (a.length < 2) continue;
    let x = 0, y = 0, z = 0; for (const i of a) { x += n.getX(i); y += n.getY(i); z += n.getZ(i); }
    const l = Math.hypot(x, y, z) || 1; for (const i of a) n.setXYZ(i, x / l, y / l, z / l);
  }
  return g;
}
/** Merge, tolerating a mix of indexed / non-indexed inputs and stray uv attributes. */
function merge(geos) {
  for (const g of geos) { if (g.attributes.uv) g.deleteAttribute('uv'); if (!g.attributes.normal) g.computeVertexNormals(); }
  if (geos.some(g => !g.index)) geos = geos.map(g => (g.index ? g.toNonIndexed() : g));
  return mergeGeos(geos);
}
function sph(r, ws, hs, sx, sy, sz, x, y, z, c) { const g = new THREE.SphereGeometry(r, ws, hs).scale(sx, sy, sz).translate(x, y, z); g.deleteAttribute('uv'); return tint(g, c); }
// torso profile [y, r] (hip pivot y=0, neck base ≈0.56) and its section shaping (broad shoulders, shallow chest)
const TP = [[0.012, 0.0], [0.02, 0.136], [0.1, 0.134], [0.2, 0.14], [0.3, 0.153], [0.39, 0.166], [0.45, 0.17], [0.495, 0.156], [0.53, 0.118], [0.552, 0.065], [0.562, 0.0]];
const tXs = y => 1 + 0.17 * smoothstep(0.3, 0.47, y) - 0.05 * smoothstep(0.5, 0.56, y);
const tZs = (y, z) => (0.66 - 0.1 * smoothstep(0.36, 0.52, y)) * (z > 0 ? 1 + 0.07 * smoothstep(0.26, 0.38, y) * (1 - smoothstep(0.42, 0.5, y)) : 1);
function torsoR(y) {
  for (let i = 1; i < TP.length; i++) if (y <= TP[i][0]) { const a = TP[i - 1], b = TP[i]; return lerp(a[1], b[1], (y - a[0]) / (b[0] - a[0])); }
  return 0;
}
/** Front surface z of the torso at (x, y) (for things laid on the chest). */
function torsoFrontZ(x, y) { const r = torsoR(y), rx = r * tXs(y); const u = clamp(x / Math.max(1e-3, rx), -0.98, 0.98); return r * Math.sqrt(1 - u * u) * tZs(y, 1); }
/** Torso lathe (bottom open, inside the hips) with the chest / shoulder shaping applied. */
function torsoGeo(seg, ys) {
  const tor = lathe(TP.filter(q => ys.indexOf(q[0]) >= 0).map(q => [q[1], q[0]]), seg);
  const p = tor.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let ny = y; if (y > 0.47) ny = y - Math.abs(x) * 0.18 * smoothstep(0.47, 0.53, y);
    p.setXYZ(i, x * tXs(y), ny, z * tZs(y, z) - 0.006);
  }
  tor.computeVertexNormals();
  return tint(tor, 0xffffff);
}
/** Skull shape: egg with a narrower jaw, chin forward, rounder back (sphere point in, deformed point out; centre at 0). */
function skullAt(x, y, z, R) {
  const lo = clamp(-y / R, 0, 1);
  x *= 0.88 * (1 - 0.22 * lo * lo); z *= z > 0 ? (1 - 0.12 * lo) : (1 - 0.18 * lo);
  if (z > 0 && y < -0.02 * R / 0.104) z += 0.012 * lo;
  if (z < 0 && y > -0.03 * R / 0.104) z *= 1.06;
  y *= y < 0 ? 1.16 : 1.04;
  _v.set(x, y, z); return _v;
}
const SK_Y = 0.168, SK_Z = 0.012; // skull centre in head space (neck pivot at 0)
/** Skull surface point along direction (x,y,z) (skull-centre space), pushed `off` metres outward. Writes out[]. */
function skullSurf(x, y, z, off, out) {
  const l = Math.hypot(x, y, z) || 1, v = skullAt(x / l * 0.104, y / l * 0.104, z / l * 0.104, 0.104);
  const m = Math.hypot(v.x, v.y, v.z) || 1, k = (m + off) / m;
  out[0] = v.x * k; out[1] = v.y * k; out[2] = v.z * k; return out;
}
/** Skull surface point at azimuth az (0 = front) and height y (skull-centre space, y > 0), pushed out by off. */
function skullAtH(az, y, off, out) {
  const th = Math.acos(clamp(y / (1.04 * 0.104), -1, 1));
  return skullSurf(Math.sin(th) * Math.sin(az), Math.cos(th), Math.sin(th) * Math.cos(az), off, out);
}
/** Grid sheet over the skull: cols azimuths a0..a1, rows heights yTop→yBot(az); off(az, v) thickness. Hair space. */
function skullSheet(cols, rows, a0, a1, yTop, yBot, off) {
  const pos = [], idx = [], o = [0, 0, 0];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const az = lerp(a0, a1, c / cols), v = r / rows, y = lerp(yTop, yBot(az), v);
    skullAtH(az, y, off(az, v), o); pos.push(o[0], o[1] - 0.002, o[2] + 0.009);
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1; idx.push(a, d, e, a, e, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function skullGeo(ws, hs) {
  const g = new THREE.SphereGeometry(0.104, ws, hs); g.deleteAttribute('uv');
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const v = skullAt(p.getX(i), p.getY(i), p.getZ(i), 0.104); p.setXYZ(i, v.x, v.y + SK_Y, v.z + SK_Z); }
  g.computeVertexNormals(); weldNormals(g);
  return g;
}
/** Hand hanging from the wrist (forearm space, wrist at y=−0.25): palm, curled finger block, thumb forward. Symmetric. */
function handGeo() {
  const palm = new THREE.SphereGeometry(0.04, 6, 4).scale(0.56, 1.06, 0.96).translate(0, -0.284, 0.004);
  const fing = new THREE.SphereGeometry(0.034, 5, 3).scale(0.5, 0.95, 0.9).rotateX(0.22).translate(0, -0.33, 0.0);
  const thumb = new THREE.SphereGeometry(0.0135, 4, 3).scale(1, 2.1, 1).rotateX(0.55).translate(0, -0.285, 0.036);
  for (const g of [palm, fing, thumb]) g.deleteAttribute('uv');
  return tint(merge([palm, fing, thumb]), 0xffffff);
}
function buildGeos() {
  const g = [];
  // torso: 12 sides, bottom open inside the hips, slight trapezius slope towards the neck
  g[TORSO] = torsoGeo(12, [0.02, 0.2, 0.3, 0.39, 0.45, 0.495, 0.53, 0.552, 0.562]);
  g[HIPS] = tint(lathe([[0, -0.12], [0.118, -0.11], [0.15, -0.045], [0.148, 0.04], [0.136, 0.085], [0, 0.092]], 10).scale(1, 1, 0.72), 0xffffff);
  // thigh (hip joint at 0, top hidden in the hips) → knee at −0.42; runs a little past the knee into the shin's ball
  g[THIGH] = tint(limb([[0, 0.079], [-0.12, 0.074], [-0.3, 0.06], [-0.44, 0.047]], 10, false), 0xffffff);
  // shin with a knee ball (covers the thigh end when bent) → ankle at −0.41, calf bulge; bottom open inside the shoe
  const shin = tint(limb([[0, 0.05], [-0.1, 0.054], [-0.24, 0.042], [-0.44, 0.03]], 8, true), 0xffffff);
  const shoe = new THREE.SphereGeometry(0.06, 8, 4).scale(0.8, 0.62, 2.05).translate(0, -0.448, 0.048);
  shoe.deleteAttribute('uv');
  { const p = shoe.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); const sole = y < -0.468; if (sole) p.setY(i, -0.474); const v = sole ? 0.16 : 0.24; c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = v; }
    shoe.setAttribute('color', new THREE.BufferAttribute(c, 3)); shoe.computeVertexNormals(); weldNormals(shoe); }
  g[SHIN] = merge([shin, shoe]);
  // upper arm with a shoulder ball; forearm with an elbow ball (radius = upper arm end) and a shirt cuff
  g[UARM] = tint(limb([[-0.004, 0.05], [-0.1, 0.047], [-0.29, 0.04]], 8, 0.42), 0xffffff);
  const fa = tint(limb([[0, 0.041], [-0.09, 0.041], [-0.255, 0.031]], 8, true), 0xffffff);
  const cuff = new THREE.CylinderGeometry(0.035, 0.037, 0.03, 8, 1, true).translate(0, -0.238, 0);
  cuff.deleteAttribute('uv');
  g[FARM] = merge([fa, tint(cuff, 0xc8c8c8)]);
  g[HAND] = handGeo();
  // head: neck, egg skull with a jaw and chin, nose, ears, eyes, brows (dark tints × skin colour)
  const neck = new THREE.CylinderGeometry(0.045, 0.054, 0.14, 8, 1, true).translate(0, 0.04, -0.004); neck.deleteAttribute('uv');
  const skull = skullGeo(13, 9);
  // features sit on the skull surface (measured along +z at their x,y) so nothing floats or sinks
  const front = (x, y) => { // skull front z at head-space (x, y), by bisection on the deformed shape
    let lo = 0, hi = Math.PI / 2, best = 0;
    for (let it = 0; it < 18; it++) { // search the polar angle that lands on y, the azimuth that lands on x
      const th = (lo + hi) / 2; const yy = Math.cos(th) * 0.104; const v = skullAt(0, yy, 0.104 * Math.sin(th), 0.104);
      if (v.y + SK_Y > y) lo = th; else hi = th; best = th;
    }
    const yy = Math.cos(best) * 0.104, rr = Math.sin(best) * 0.104;
    let a0 = 0, a1 = Math.PI / 2, az = 0;
    for (let it = 0; it < 18; it++) { const a = (a0 + a1) / 2; const v = skullAt(rr * Math.sin(a), yy, rr * Math.cos(a), 0.104); if (v.x > Math.abs(x)) a1 = a; else a0 = a; az = a; }
    return skullAt(rr * Math.sin(az), yy, rr * Math.cos(az), 0.104).z + SK_Z;
  };
  const eyeZ = front(0.034, 0.178), noseZ = front(0, 0.152), mouthZ = front(0, 0.121), browZ = front(0.035, 0.199);
  // soft nose: a smooth rounded tip under a faint bridge (no wedge), slightly darker underside
  const nose = sph(0.0155, 6, 4, 0.78, 1.35, 0.95, 0, 0.151, noseZ - 0.006, 0xeeeeee);
  { const p = nose.attributes.position, c = nose.attributes.color;
    for (let i = 0; i < p.count; i++) { if (p.getY(i) < 0.146) c.setXYZ(i, 0.86, 0.86, 0.86); }
    weldNormals(nose); }
  // soft cheeks: shallow pads that round off the flat facial planes
  const chkL = sph(0.028, 5, 3, 0.9, 0.75, 0.45, 0.045, 0.148, front(0.045, 0.148) - 0.009, 0xf4f4f4);
  const chkR = sph(0.028, 5, 3, 0.9, 0.75, 0.45, -0.045, 0.148, front(0.045, 0.148) - 0.009, 0xf4f4f4);
  weldNormals(chkL); weldNormals(chkR);
  const earL = sph(0.023, 4, 3, 0.42, 1, 0.75, 0.089, 0.162, 0.002, 0xe0e0e0);
  const earR = sph(0.023, 4, 3, 0.42, 1, 0.75, -0.089, 0.162, 0.002, 0xe0e0e0);
  const eyeL = sph(0.0132, 6, 3, 1.3, 0.7, 0.5, 0.034, 0.178, eyeZ - 0.0035, 0x120e0d);
  const eyeR = sph(0.0132, 6, 3, 1.3, 0.7, 0.5, -0.034, 0.178, eyeZ - 0.0035, 0x120e0d);
  // shallow eye sockets: a slightly darker lid band above each eye softens the stare
  const lidL = sph(0.017, 5, 3, 1.25, 0.45, 0.35, 0.034, 0.1875, front(0.034, 0.1875) - 0.0035, 0xc8c0bc);
  const lidR = sph(0.017, 5, 3, 1.25, 0.45, 0.35, -0.034, 0.1875, front(0.034, 0.1875) - 0.0035, 0xc8c0bc);
  const box = (w, h, d, rz, x, y, z, c) => { const b = new THREE.BoxGeometry(w, h, d).rotateZ(rz).translate(x, y, z); b.deleteAttribute('uv'); return tint(b, c); };
  const brL = box(0.034, 0.008, 0.006, -0.12, 0.035, 0.199, browZ + 0.0005, 0x2a201c);
  const brR = box(0.034, 0.008, 0.006, 0.12, -0.035, 0.199, browZ + 0.0005, 0x2a201c);
  const mouth = box(0.026, 0.004, 0.005, 0, 0, 0.121, mouthZ - 0.0012, 0x8a5a52);
  g[HEAD] = merge([tint(neck, 0xffffff), tint(skull, 0xffffff), nose, chkL, chkR, earL, earR, lidL, lidR, eyeL, eyeR, brL, brR, mouth]);
  // hair (centred on the skull centre; the renderer scales each person's hair for crop / volume / length)
  // v2: the cap hugs the skull (thin at the hairline, fuller at the crown) so the hairline sits on the head, not off it
  const cap = new THREE.SphereGeometry(0.113, 11, 7, 0, TAU, 0, Math.PI * 0.64); cap.deleteAttribute('uv');
  { const p = cap.attributes.position, o = [0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / 0.113, z = p.getZ(i) / 0.113; let y = p.getY(i) / 0.113;
      // hairline: low at the back, a soft curve over the temples, a rounded line across the forehead
      let minY = lerp(-0.5, 0.42, smoothstep(-0.25, 0.85, z)) + 0.1 * x * x * smoothstep(0.2, 0.9, z);
      minY = Math.max(minY, 0.16 * smoothstep(0.5, 0.8, Math.abs(x)) * (1 - smoothstep(0.25, 0.6, Math.abs(z + 0.05))));
      const edge = 1 - smoothstep(0, 0.35, y - minY);
      if (y < minY) y = minY;
      const ang = Math.atan2(x, z), n = 0.0022 * Math.sin(ang * 9 + y * 4) * (1 - edge);
      skullSurf(x, y, z, 0.005 + 0.016 * smoothstep(minY, 0.85, y) + 0.004 * smoothstep(0.3, 0.9, z) * smoothstep(0.2, 0.7, y) + n, o);
      p.setXYZ(i, o[0], o[1] - 0.002, o[2] + 0.009);
    } }
  cap.computeVertexNormals(); weldNormals(cap);
  g[HAIR] = tint(cap, 0xffffff);
  // fringe / bangs: a sheet over the forehead with an uneven hem
  g[FRINGE] = tint(skullSheet(12, 3, -1.25, 1.25, 0.082, az => 0.036 + 0.007 * Math.abs(Math.sin(az * 6.5)) + 0.022 * smoothstep(0.7, 1.25, Math.abs(az)),
    (az, v) => 0.0075 + 0.003 * v), 0xffffff);
  // headband (twisted towel, chef / festival): band round the brow with a knot at the back
  { const band = new THREE.CylinderGeometry(0.106, 0.103, 0.03, 16, 1, true); band.deleteAttribute('uv');
    const p = band.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getX(i), p.getZ(i)), v = 0.82 + 0.18 * Math.sin(a * 7 + p.getY(i) * 60); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = v; }
    band.setAttribute('color', new THREE.BufferAttribute(c, 3));
    band.scale(1.0, 1, 1.12).rotateX(-0.26).translate(0, 0.04, 0.009);
    const knot = sph(0.022, 6, 4, 1.2, 0.8, 0.8, 0, 0.012, -0.116, 0xdddddd);
    g[HBAND] = merge([band, knot]); }
  // peaked cap (guard, school hat): rounded crown, darker band, stiff peak
  { const crown = new THREE.SphereGeometry(0.116, 11, 4, 0, TAU, 0, Math.PI * 0.5); crown.deleteAttribute('uv');
    crown.scale(0.95, 0.72, 1.02).translate(0, 0.052, 0); tint(crown, 0xffffff);
    const bnd = new THREE.CylinderGeometry(0.11, 0.1, 0.04, 11, 1, true); bnd.deleteAttribute('uv');
    bnd.scale(0.95, 1, 1.02).translate(0, 0.033, 0); tint(bnd, 0x8a8a8a);
    const peak = new THREE.CylinderGeometry(0.098, 0.098, 0.007, 8, 1, false, -Math.PI / 2, Math.PI); peak.deleteAttribute('uv');
    peak.scale(0.98, 1, 0.72).rotateX(0.2).translate(0, 0.022, 0.07); tint(peak, 0x303030);
    g[CAP] = merge([crown, bnd, peak]).rotateX(-0.16).translate(0, 0.01, 0.009); }
  const back = new THREE.SphereGeometry(0.118, 10, 7, Math.PI * 0.92, Math.PI * 1.16, Math.PI * 0.28, Math.PI * 0.44); back.deleteAttribute('uv');
  { const p = back.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < 0) { p.setY(i, y * 2.8); p.setZ(i, p.getZ(i) - 0.012 + y * 0.12); p.setX(i, p.getX(i) * (1 + y * 0.6)); } } }
  back.computeVertexNormals(); weldNormals(back);
  g[HAIRL] = tint(back.scale(0.98, 1, 1.0).translate(0, 0, -0.004), 0xffffff);
  // ponytail / bun (same shape, scaled by the renderer)
  g[HAIRX] = tint(lathe([[0, -0.2], [0.03, -0.17], [0.044, -0.1], [0.046, -0.04], [0.032, 0.0], [0, 0.012]], 8), 0xffffff);
  // mask: the skull's own lower-front shape pushed 5 mm out, draped over the nose (so it neither floats nor clips)
  { const m = new THREE.SphereGeometry(0.104, 10, 4, Math.PI / 2 - 1.12, 2.24, Math.PI * 0.535, Math.PI * 0.215); m.deleteAttribute('uv');
    const p = m.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = skullAt(p.getX(i), p.getY(i), p.getZ(i), 0.104).multiplyScalar(1.05);
      const ny = v.y + SK_Y, band = smoothstep(0.112, 0.128, ny) * (1 - smoothstep(0.16, 0.175, ny));
      const ridge = noseZ + 0.02 - 0.85 * Math.abs(v.x) - SK_Z;
      if (band > 0 && v.z < ridge) v.z = lerp(v.z, ridge, band);
      p.setXYZ(i, v.x, ny, v.z + SK_Z);
    }
    m.computeVertexNormals(); weldNormals(m);
    g[MASK] = tint(m, 0xffffff); }
  const pack = new RoundedBoxGeometry(0.3, 0.38, 0.14, 1, 0.04); pack.deleteAttribute('uv');
  const strapL = new THREE.BoxGeometry(0.035, 0.36, 0.02).translate(0.1, 0.0, 0.085);
  const strapR = new THREE.BoxGeometry(0.035, 0.36, 0.02).translate(-0.1, 0.0, 0.085);
  g[BAG] = merge([tint(pack, 0xffffff), tint(strapL, 0x555555), tint(strapR, 0x555555)]);
  g[PHONE] = new THREE.BoxGeometry(0.068, 0.14, 0.009).translate(0, -0.33, 0.028);
  // umbrella: grip at the origin (held in the hand), shaft up +y, 8-rib canopy with a brighter rim and rib lines
  const canopy = () => {
    const c = lathe([[0.56, 0.0], [0.5, 0.075], [0.39, 0.16], [0.21, 0.225], [0.0, 0.248]], 8).translate(0, 0.68, 0);
    const p = c.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const v = p.getY(i) < 0.69 ? 1.0 : 0.86; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v; }
    c.setAttribute('color', new THREE.BufferAttribute(col, 3)); return c;
  };
  const cyl = (r0, r1, h, s, y, c) => { const k = new THREE.CylinderGeometry(r0, r1, h, s).translate(0, y, 0); k.deleteAttribute('uv'); return tint(k, c); };
  g[UMBC] = merge([canopy(), cyl(0.0065, 0.0065, 0.9, 5, 0.47, 0xdddddd), cyl(0.014, 0.012, 0.13, 6, 0, 0xf4f4f4), cyl(0.006, 0.004, 0.06, 4, 0.955, 0xcccccc)]);
  g[UMBK] = merge([canopy(), cyl(0.0065, 0.0065, 0.9, 5, 0.47, 0x3a3a3a), cyl(0.014, 0.012, 0.13, 6, 0, 0x2a2420), cyl(0.006, 0.004, 0.06, 4, 0.955, 0x555555)]);
  // skirt / coat tail hanging from the waist (hip pivot at 0); open hem and top, double-sided material
  g[TAIL] = tint(lathe([[0.2, -0.5], [0.196, -0.42], [0.18, -0.28], [0.162, -0.14], [0.152, -0.03], [0.142, 0.04]], 12).scale(1, 1, 0.76), 0xffffff);
  // shirt V + tie on the chest (laid on the torso surface)
  { const pos = [], col = [], idx = [];
    const strip = (y0, y1, wf, z0, c) => {
      const base = pos.length / 3, R = 5;
      for (let r = 0; r <= R; r++) {
        const y = lerp(y0, y1, r / R), w = wf(y);
        for (const x of [-w, 0, w]) { pos.push(x, y, torsoFrontZ(x, y) + z0); col.push(c, c, c); }
      }
      for (let r = 0; r < R; r++) for (let k = 0; k < 2; k++) { const a = base + r * 3 + k, b = a + 1, c2 = a + 3, d = a + 4; idx.push(a, b, d, a, d, c2); }
    };
    strip(0.33, 0.545, y => 0.004 + 0.062 * clamp((y - 0.33) / 0.215, 0, 1), 0.004, 1.0);
    strip(0.35, 0.535, y => (y > 0.5 ? 0.012 : 0.009 + 0.006 * clamp((0.38 - y) / 0.03, 0, 1)), 0.008, 0.22);
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    cg.setIndex(idx); cg.computeVertexNormals();
    g[COLLAR] = cg; }
  // collar band where the neck leaves the jacket (merged into the near torso, torso colour, slightly darker)
  { const ring = new THREE.CylinderGeometry(0.06, 0.07, 0.042, 12, 1, true).rotateX(0.1).translate(0, 0.549, -0.004);
    ring.deleteAttribute('uv'); g[TORSO] = merge([g[TORSO], tint(ring, 0xd8d8d8)]); }
  // apron (torso space, hip pivot at 0): bib on the chest, skirt hanging to mid-thigh, follows the body
  { const pos = [], idx = [], cols = 6, rows = 9, ys = [0.43, 0.36, 0.26, 0.14, 0.04, -0.06, -0.16, -0.28, -0.4, -0.48];
    for (let r = 0; r <= rows; r++) {
      const y = ys[r], hw = y > 0.2 ? lerp(0.1, 0.085, (y - 0.2) / 0.23) : y > 0.05 ? lerp(0.15, 0.1, (y - 0.05) / 0.15) : 0.155 + 0.02 * clamp(-y / 0.45, 0, 1);
      for (let c = 0; c <= cols; c++) {
        const x = lerp(-hw, hw, c / cols);
        let z;
        if (y >= 0.05) z = torsoFrontZ(x, y) + 0.007;
        else { const hr = 0.152 * 0.72, u = clamp(x / 0.17, -0.97, 0.97); z = hr * Math.sqrt(1 - u * u) + 0.012 + 0.03 * clamp(-(y + 0.06) / 0.4, 0, 1); }
        pos.push(x, y, z);
      }
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1; idx.push(a, d, e, a, e, b); }
    const ap = new THREE.BufferGeometry(); ap.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); ap.setIndex(idx); ap.computeVertexNormals();
    const st = new THREE.BoxGeometry(0.018, 0.2, 0.006); st.deleteAttribute('uv'); // neck straps
    const sL = st.clone().rotateZ(0.3).translate(0.068, 0.47, torsoFrontZ(0.068, 0.47) + 0.002), sR = st.rotateZ(-0.3).translate(-0.068, 0.47, torsoFrontZ(0.068, 0.47) + 0.002);
    g[APRON] = merge([tint(ap, 0xffffff), tint(sL, 0xcccccc), tint(sR, 0xcccccc)]); }
  // ── far level of detail (beyond FAR_R): same joints and pivots, far fewer triangles
  g[FTORSO] = torsoGeo(7, [0.02, 0.3, 0.45, 0.53, 0.562]);
  g[FLIMB] = tint(lathe([[0.68, -1], [1, 0], [0, 0.06]], 5), 0xffffff);       // unit limb, scaled per bone
  { const s = tint(lathe([[0.03, -0.44], [0.05, 0], [0, 0.05]], 5), 0xffffff);
    const f = new THREE.BoxGeometry(0.075, 0.06, 0.2).translate(0, -0.445, 0.045); f.deleteAttribute('uv');
    g[FSHIN] = merge([s, tint(f, 0x2e2e2e)]); }
  { const n = new THREE.CylinderGeometry(0.045, 0.054, 0.14, 5, 1, true).translate(0, 0.04, -0.004); n.deleteAttribute('uv');
    g[FHEAD] = merge([tint(n, 0xffffff), tint(skullGeo(7, 5), 0xffffff)]); }
  return g;
}

function makeMeshes() {
  const geos = buildGeos();
  const body = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, vertexColors: true });
  const hair = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
  // skin: a little satin, and a soft wrap/lift so faces read warm under shop light instead of flat pink or black
  const skin = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0, vertexColors: true });
  for (const m of [body, hair, skin]) {
    const sk = m === skin;
    m.onBeforeCompile = sh => {
      sh.uniforms.uLift = liftU;
      // v3: bodies fade out with a screen-door dither driven by the per-instance attribute iFade (no transparency sort)
      sh.vertexShader = 'attribute float iFade;\nvarying float vFade;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n\tvFade = iFade;');
      sh.fragmentShader = 'uniform float uLift;\nvarying float vFade;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n\tif (vFade > 0.001 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vFade) discard;')
        .replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * uLift' + (sk ? ' * 1.45' : '') + ';');
    };
    m.customProgramCacheKey = () => (sk ? 'ped-lift-skin' : 'ped-lift');
  }
  const phone = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const clear = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.32,
    depthWrite: false, side: THREE.DoubleSide, vertexColors: true });
  const umb = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
  const caps = [1, 1, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 8, 2, 1, 1, 1, 1, 1];
  const mats = [body, body, body, body, body, body, body, skin, hair, hair, hair, body, phone, clear, umb, hair, body, hair, body, body, body, skin, hair, hair, body, body];
  if (caps.length !== NMESH || mats.length !== NMESH) throw new Error('peds: mesh tables');
  const shadowHigh = G.quality && G.quality.shadows && G.quality.level === 'high';
  for (let k = 0; k < NMESH; k++) {
    const cap = caps[k] * (MAXP + MAXS);
    const m = new THREE.InstancedMesh(geos[k], mats[k], cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    const fa = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1); fa.setUsage(THREE.DynamicDrawUsage);
    geos[k].setAttribute('iFade', fa); FA.push(fa); F.push(fa.array);
    m.count = 0; m.frustumCulled = false; m.name = 'peds-' + k; m.visible = false;
    m.castShadow = !!shadowHigh && (k === TORSO || k === THIGH || k === SHIN || k === HEAD || k === UMBK || k === TAIL);
    m.receiveShadow = false;
    if (k === UMBC) m.renderOrder = 2;
    G.scene.add(m);
    meshes.push(m); M.push(m.instanceMatrix.array); C.push(m.instanceColor.array);
  }
}

// ───────────────────────── pool ─────────────────────────
function newPed(id) {
  return {
    id, x: 0, z: 0, yaw: 0, r: 0.28, state: 'walk', alive: false, role: '', vx: 0, vz: 0, h: 1.7, hard: false,
    s: 1, w: 1, base: 1.35, spd: 1.35, phase: Math.random() * TAU, gy: 0.15, fem: false,
    blk: 0, corner: 0, dir: 1, lane: 0.4, leg: 0, tx: 0, tz: 0, wand: 0, wandT: 0,
    xn: null, xaxis: 0, xax: 0, xaz: 0, xbx: 0, xbz: 0, xdb: 0, xdc: 0, wx: 0, wz: 0, wDelay: 0, faceYaw: 0,
    lastNode: -1, lastAxis: -1, rush: false, turnD: 0,
    t: 0, fleeT: 0, diveT: 0, dvx: 0, dvz: 0, fromX: 0, fromZ: 0, limp: false,
    hp: 0, vy: 0, ta: 0, ta0: 0, tax: 1, taz: 0, tw: 0, downT: 0, getupAt: 4, pivot: 0.9,
    hitCD: 0, startleT: 0, staggerN: 0, lastPunch: -9,
    phone: false, umbType: 0, umbR: 1, mask: false, bag: 0, hairLong: false,
    tail: 0, tailL: 1, collar: false, hairX: 0, hairV: 1, hairY: 1, hairLY: 1, stride: 0.7, shiftPh: Math.random() * TAU,
    cThigh: new THREE.Color(), cShirt: new THREE.Color(), cTail: new THREE.Color(),
    cTop: new THREE.Color(), cBot: new THREE.Color(), cShin: new THREE.Color(), cSkin: new THREE.Color(), cHair: new THREE.Color(),
    cBag: new THREE.Color(), cUmb: new THREE.Color(), cMask: new THREE.Color(), cArm: new THREE.Color(),
    px: 0, pz: 0, stuckT: 0, stuckN: 0, dist2: 0, aU: 0, aP: 0, lean: 0, wavePh: 0, idx: 0,
    hL: 0, lookT: 0, lookX: 0, lookZ: 0, flinchCD: 0,
    // v2
    static: false, pose: '', lead: null, side: 0, back: 0, anchor: false, ax: 0, az: 0, seatH: 0.45, glance: false,
    lifeSpot: null, talkTo: null, hold: 0, arch: '', cap: 0, band: false, apron: false, fringe: false, quiff: 0,
    cCap: new THREE.Color(), cApron: new THREE.Color(), cBand: new THREE.Color(),
    // v3: health and reactions
    hy: 0, hpMax: 100, dead: false, down: false, hostile: false, ko: false, found: true, killedBy: '',
    cr: 0, crouchUntil: 0, fs: 0, roll: 0, sbx: 0, sbz: 0, stT: 1, react: 0, thX: 0, thZ: 0, thP: false,
    fdx: 0, fdz: 1, fRe: 0, calmD: 20, lbT: 0, fightT: 0, punchT: 0, punchCD: 0, punchHit: false, fightAfter: false,
    crimeT: -99, lieV: 0, fade: 0, sRoom: null, comboT: -9, turned: false,
  };
}
function takePed() {
  const p = free.pop(); if (!p) return null;
  p.alive = true; p.idx = G.peds.length; G.peds.push(p);
  return p;
}
function releasePed(p) {
  const a = G.peds, k = a.indexOf(p);
  if (k >= 0) { const last = a.pop(); if (last !== p) { a[k] = last; last.idx = k; } }
  p.alive = false; p.state = 'gone'; p.role = ''; p.xn = null;
  p.lead = null; p.talkTo = null; p.pose = ''; p.anchor = false;
  for (let k = 0; k < a.length; k++) { const q = a[k]; if (q.lead === p) { q.lead = null; if (q.state === 'walk') attach(q); else if (q.state === 'stand' && !q.anchor) q.t = Math.min(q.t, 4 + Math.random() * 10); } if (q.talkTo === p) q.talkTo = null; }
  if (p.lifeSpot) { if (p.lifeSpot.p === p) { p.lifeSpot.p = null; p.lifeSpot.cool = G.time + 20; } p.lifeSpot = null; }
  if (free.indexOf(p) < 0) free.push(p);
}

/** Archetype weights: commuters / school run in most of the ward, night life in Beni-kōji. */
const ARCH = ['salary', 'office', 'student', 'casual', 'casualW', 'deliv', 'elder', 'nightW', 'host', 'street', 'kid'];
const W_DAY = [27, 18, 12, 20, 12, 5, 5, 0, 0, 3, 0], W_NIGHT = [22, 8, 2, 14, 10, 4, 2, 18, 8, 10, 0], W_TMP = new Array(ARCH.length).fill(0);
function pickArch(x, z) {
  let night = false;
  if (x !== undefined) { const d = districtAt(x, z); night = d && d.id === 'beni'; }
  const h = G.clock ? G.clock.hour : 22, school = (h > 6.8 && h < 9) || (h > 14.5 && h < 18);
  const src = night ? W_NIGHT : W_DAY;
  for (let i = 0; i < src.length; i++) W_TMP[i] = src[i];
  if (school && !night) { W_TMP[2] += 15; W_TMP[10] += 8; }
  return pickW(ARCH, W_TMP);
}
/** Dress a ped: archetype, colours, size, accessories. arch: archetype or uniform name (optional), x/z: where (district look). */
function dress(p, arch, x, z) {
  if (!arch) arch = pickArch(x, z);
  let fem = false, base = 1.38;
  p.arch = arch;
  p.bag = 0; p.mask = R() < 0.26; p.phone = R() < 0.12; p.hairLong = false;
  p.tail = 0; p.tailL = 1; p.collar = false; p.hairX = 0;
  p.cap = 0; p.band = false; p.apron = false; p.fringe = false; p.quiff = 0;
  p.cSkin.copy(pickW(SKIN, SKIN_W)); p.cHair.copy(pickW(HAIR_C, HAIR_W));
  p.cBag.copy(pickA(BAGS)); p.cShirt.copy(pickA(SHIRT));
  let armC = null;
  switch (arch) {
    case 'salary': case 'suit': {   // suit + white shirt and tie, sometimes a long coat or shirt sleeves
      const suit = pickA(SUIT); p.cBot.copy(suit); p.collar = true;
      const q = arch === 'suit' ? 0.9 : R();
      if (q < 0.16) p.cTop.copy(p.cShirt);
      else if (q < 0.42) { p.cTop.copy(pickA(COAT)); p.tail = 2; p.tailL = 1.05 + R() * 0.15; p.cTail.copy(p.cTop); }
      else p.cTop.copy(suit);
      p.cShin.copy(suit); base = 1.48;
      if (arch === 'salary') { const b = R(); if (b < 0.3) p.bag = 3; else if (b < 0.45) p.bag = 1; } else p.mask = false;
      break;
    }
    case 'office': {
      fem = true; p.cTop.copy(pickA(OFFICE_W)); p.cBot.copy(pickA(DARK_BOT)); base = 1.36;
      if (R() < 0.3) { p.cTop.copy(pickA(COAT)); p.tail = 2; p.tailL = 1.0 + R() * 0.2; p.cTail.copy(p.cTop); }
      else if (R() < 0.5) { p.tail = 1; p.tailL = 0.78 + R() * 0.2; p.cTail.copy(p.cBot); }
      p.cShin.copy(p.tail === 1 || R() < 0.5 ? pickA(TIGHTS) : p.cBot);
      p.hairLong = R() < 0.7; if (R() < 0.3) p.hairX = R() < 0.5 ? 1 : 2;
      if (R() < 0.55) p.bag = 4;
      break;
    }
    case 'student': {   // blazer, shirt + ribbon / tie
      fem = R() < 0.45; p.cTop.copy(pickA(STUDENT)); p.collar = true; p.cShirt.copy(SHIRT[0]);
      if (fem) { p.cBot.copy(pickA(STUDENT)); p.tail = 1; p.tailL = 0.72 + R() * 0.12; p.cTail.copy(pickA(SKIRT.slice(0, 3))); p.cShin.copy(pickA(TIGHTS)); }
      else { p.cBot.copy(pickA(STUDENT_B)); p.cShin.copy(p.cBot); }
      p.bag = 1; base = 1.4; p.hairLong = fem && R() < 0.75; if (fem && R() < 0.35) p.hairX = 1;
      p.fringe = R() < (fem ? 0.6 : 0.45);
      break;
    }
    case 'kid': {       // primary-school kid: yellow hat, stiff leather backpack
      fem = R() < 0.5; p.cTop.copy(pickA(KID_TOP)); p.cBot.copy(pickA(STUDENT_B)); p.cShin.copy(p.cBot);
      if (fem && R() < 0.5) { p.tail = 1; p.tailL = 0.7; p.cTail.copy(pickA(SKIRT)); p.cShin.copy(p.cSkin); }
      p.bag = 1; p.cBag.copy(pickA(RANDO)); p.cap = 1; p.cCap.setHex(0xe8c22a); p.mask = R() < 0.3; p.phone = false;
      p.fringe = true; p.hairLong = fem && R() < 0.4; base = 1.25;
      break;
    }
    case 'casual': {    // hoodie / casual
      fem = R() < 0.25; p.cTop.copy(pickA(HOODIE)); p.cBot.copy(pickA(JEANS)); p.cShin.copy(p.cBot);
      base = 1.36; const b = R(); if (b < 0.35) p.bag = 1; else if (b < 0.45) p.bag = 4;
      p.hairLong = fem && R() < 0.6; if (fem && R() < 0.4) p.hairX = 2;
      p.fringe = R() < 0.4; if (!fem && R() < 0.25) p.quiff = 1;
      break;
    }
    case 'casualW': {
      fem = true; p.cTop.copy(pickA(CASUAL_W));
      if (R() < 0.45) { p.cBot.copy(pickA(DARK_BOT)); p.tail = 1; p.tailL = 0.75 + R() * 0.35; p.cTail.copy(pickA(SKIRT)); p.cShin.copy(R() < 0.6 ? pickA(TIGHTS) : p.cSkin); }
      else { p.cBot.copy(pickA(JEANS)); p.cShin.copy(p.cBot); }
      if (R() < 0.25 && p.tail === 0) { p.cTop.copy(pickA(COAT)); p.tail = 2; p.tailL = 0.95 + R() * 0.2; p.cTail.copy(p.cTop); }
      base = 1.32; p.hairLong = R() < 0.75; if (R() < 0.3) p.hairX = R() < 0.6 ? 1 : 2;
      p.fringe = R() < 0.5;
      if (R() < 0.5) p.bag = 4;
      break;
    }
    case 'nightW': {    // night out: short skirt or dress, bright top, long hair
      fem = true; p.cTop.copy(pickA(NIGHT_W)); p.cBot.copy(pickA(NIGHT_SK));
      p.tail = 1; p.tailL = 0.62 + R() * 0.2; p.cTail.copy(R() < 0.4 ? p.cTop : p.cBot); p.cShin.copy(R() < 0.55 ? p.cSkin : pickA(TIGHTS));
      if (R() < 0.3) { p.cTop.copy(pickA(COAT)); armC = p.cTop; }
      base = 1.25; p.hairLong = R() < 0.85; p.fringe = R() < 0.45; p.mask = R() < 0.12;
      if (R() < 0.35) p.cHair.copy(pickA(BLEACH));
      if (R() < 0.6) p.bag = 4;
      break;
    }
    case 'host': {      // night-life suit, open shirt, styled light hair
      const suit = pickA(SUIT); p.cTop.copy(suit); p.cBot.copy(suit); p.cShin.copy(suit);
      p.collar = true; p.cShirt.copy(pickA(HOST_SH)); p.cHair.copy(pickA(BLEACH)); p.quiff = 1; p.fringe = R() < 0.5;
      p.mask = false; base = 1.3;
      break;
    }
    case 'street': {    // dark street wear, sometimes bleached hair
      fem = R() < 0.3; p.cTop.copy(pickA(STREET)); p.cBot.copy(pickA(DARK_BOT)); p.cShin.copy(p.cBot);
      if (R() < 0.45) p.cHair.copy(pickA(BLEACH));
      p.fringe = R() < 0.5; p.hairLong = fem && R() < 0.6; if (!fem) p.quiff = R() < 0.4 ? 1 : 0;
      base = 1.4; if (R() < 0.4) p.bag = 1;
      break;
    }
    case 'deliv': {     // delivery rider on foot
      const c = pickA(DELIV); p.cTop.copy(c); p.cBot.copy(DARK_BOT[0]); p.cShin.copy(p.cBot);
      p.cBag.copy(c).multiplyScalar(1.15); p.bag = 2; base = 1.6; p.phone = false;
      break;
    }
    case 'clerk': {     // convenience-store uniform: light shirt, coloured apron
      fem = R() < 0.45; p.cTop.copy(pickA(CLERK_SH)); p.cBot.copy(DARK_BOT[0]); p.cShin.copy(p.cBot);
      p.apron = true; p.cApron.copy(pickA(CLERK_AP)); p.mask = R() < 0.3; p.phone = false;
      p.hairLong = false; p.hairX = fem ? 1 : 0; p.fringe = R() < 0.5;
      break;
    }
    case 'chef': {      // ramen chef: white jacket, twisted headband, dark apron
      p.cTop.copy(SHIRT[2]).multiplyScalar(1.05); p.cBot.copy(DARK_BOT[0]); p.cShin.copy(p.cBot);
      p.band = true; p.cBand.setHex(R() < 0.5 ? 0xf2f2ee : 0x1d2a44);
      p.apron = R() < 0.7; p.cApron.setHex(0x1b2130); p.mask = false; p.phone = false; p.hairY = 0.93;
      break;
    }
    case 'bartender': { // waistcoat over a white shirt, tie
      fem = R() < 0.3; p.cTop.setHex(0x16171b); armC = p.cShirt.copy(SHIRT[2]); p.collar = true;
      p.cBot.copy(DARK_BOT[0]); p.cShin.copy(p.cBot); p.mask = false; p.phone = false;
      p.hairLong = fem && R() < 0.5; p.hairX = fem && !p.hairLong ? 2 : 0;
      break;
    }
    case 'guard': {     // security guard: blue-grey uniform, peaked cap
      const u = pickA(GUARD); p.cTop.copy(u); p.cBot.copy(u); p.cShin.copy(u); p.collar = true; p.cShirt.setHex(0xb8c8dc);
      p.cap = 1; p.cCap.copy(u).multiplyScalar(0.9); p.mask = false; p.phone = false; base = 1.2;
      break;
    }
    default: {          // older person
      fem = R() < 0.5; p.cTop.copy(pickA(ELDER)); p.cBot.copy(DARK_BOT[3]); p.cShin.copy(p.cBot);
      p.cHair.copy(HAIR_C[7]).multiplyScalar(0.8 + R() * 0.5); base = 1.0; p.mask = R() < 0.6;
      if (R() < 0.4) { p.tail = 2; p.tailL = 1.1; p.cTail.copy(p.cTop); }
      if (fem && R() < 0.5) p.hairX = 2;
    }
  }
  p.cArm.copy(armC || p.cTop);
  p.cThigh.copy(p.tail === 1 ? p.cShin : p.cBot);
  p.fem = fem;
  p.h = arch === 'kid' ? 1.22 + R() * 0.18 : fem ? 1.52 + R() * 0.16 : 1.63 + R() * 0.22;
  p.s = p.h / 1.72; p.w = fem ? 0.88 + R() * 0.08 : 0.95 + R() * 0.14;
  if (arch === 'kid') p.w = 0.92;
  if (p.tail === 2) p.w *= 1.03;
  // hair shape: crop / volume / length (fixed per person)
  if (arch !== 'chef') p.hairY = fem ? 1.0 + R() * 0.06 : (R() < 0.3 ? 0.93 : 1.0 + R() * 0.06);
  p.hairV = fem ? 1.02 + R() * 0.06 : 0.97 + R() * 0.08;
  if (p.quiff) { p.hairY = 1.12 + R() * 0.08; p.hairV = 1.04; }
  p.hairLY = p.hairX ? 0.5 : 0.55 + R() * 0.75;
  if (p.hairX && R() < 0.6) p.hairLong = false;
  if (p.fringe && p.hairLong && R() < 0.4) p.hairLY = 0.5 + R() * 0.15; // a bob
  p.base = base * (0.9 + R() * 0.2); p.spd = p.base;
  p.cMask.copy(pickA(MASKS));
  const u = R(); p.umbR = R();
  if (u < 0.56) { p.umbType = 1; p.cUmb.copy(pickA(UMB_CLR)); } else { p.umbType = 2; p.cUmb.copy(pickA(UMB_K)); }
  p.rush = R() < 0.12;
  p.lane = 0.15 + R() * 0.7;
  p.r = 0.28;
  p.hpMax = arch === 'street' || arch === 'host' || arch === 'deliv' ? 140 : arch === 'elder' ? 60 : 100;
  p.hp = p.hpMax;
}
function resetCommon(p) {
  p.vx = p.vz = 0; p.hard = false; p.limp = false; p.t = 0; p.fleeT = 0; p.diveT = 0; p.hitCD = 0; p.startleT = 0;
  p.staggerN = 0; p.ta = 0; p.tw = 0; p.vy = 0; p.downT = 0; p.xn = null; p.lastNode = -1; p.lastAxis = -1;
  p.stuckT = 0; p.stuckN = 0; p.px = p.x; p.pz = p.z; p.gy = groundY(p.x, p.z); p.aU = 0; p.aP = 0; p.lean = 0;
  p.wand = 0; p.wandT = Math.random() * 4; p.role = ''; p.turnD = 0;
  p.hL = 0; p.lookT = 0; p.flinchCD = 0;
  p.pose = ''; p.lead = null; p.talkTo = null; p.anchor = false; p.hold = 0; p.side = 0; p.back = 0;
  if (p.lifeSpot) { if (p.lifeSpot.p === p) p.lifeSpot.p = null; p.lifeSpot = null; }
  p.hp = p.hpMax; p.dead = false; p.down = false; p.hostile = false; p.ko = false; p.found = true; p.killedBy = '';
  p.cr = 0; p.crouchUntil = 0; p.fs = 0; p.roll = 0; p.react = 0; p.thP = false; p.fRe = 0; p.lbT = 0;
  p.fightT = 0; p.punchT = 0; p.punchCD = 0; p.fightAfter = false; p.crimeT = -99; p.fade = 0; p.comboT = -9; p.sRoom = null;
}

// ───────────────────────── ring navigation ─────────────────────────
const cornerX = (b, k) => (k === 0 || k === 3) ? b.x0 + INS : b.x1 - INS;
const cornerZ = (b, k) => (k < 2) ? b.z0 + INS : b.z1 - INS;
const quadCorner = (qx, qz) => qz > 0 ? (qx > 0 ? 0 : 1) : (qx > 0 ? 3 : 2);
function blockInQuad(n, qx, qz) {
  const bi = qx > 0 ? n.i : n.i - 1, bj = qz > 0 ? n.j : n.j - 1;
  if (bi < 0 || bj < 0 || bi >= NBX || bj >= NBZ) return -1;
  return bj * NBX + bi;
}
function blockIndexNear(x, z) {
  let bi = 0, bj = 0;
  for (let i = 0; i < NBX; i++) if (x >= XROADS[i].c) bi = i;
  for (let j = 0; j < NBZ; j++) if (z >= ZROADS[j].c) bj = j;
  return bj * NBX + bi;
}
/** Walk target = target corner + keep-left lane offset of the current segment. */
function setTarget(p) {
  const b = BLOCKS[p.blk], k = p.corner, kp = (k - p.dir + 4) & 3;
  let fx = cornerX(b, k) - cornerX(b, kp), fz = cornerZ(b, k) - cornerZ(b, kp);
  const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;
  p.tx = cornerX(b, k) + fz * p.lane; p.tz = cornerZ(b, k) - fx * p.lane; p.leg = 0;
}
/** Nearest point on the ring of block b to (x,z): writes _rp {x,z,side}. */
const _rp = { x: 0, z: 0, side: 0 };
function ringPoint(b, x, z, ins = INS) {
  const rx0 = b.x0 + ins, rx1 = b.x1 - ins, rz0 = b.z0 + ins, rz1 = b.z1 - ins;
  let cx = clamp(x, rx0, rx1), cz = clamp(z, rz0, rz1);
  const dN = cz - rz0, dS = rz1 - cz, dW = cx - rx0, dE = rx1 - cx, m = Math.min(dN, dS, dW, dE);
  let side;
  if (m === dN) { cz = rz0; side = 0; } else if (m === dE) { cx = rx1; side = 1; } else if (m === dS) { cz = rz1; side = 2; } else { cx = rx0; side = 3; }
  _rp.x = cx; _rp.z = cz; _rp.side = side; return _rp;
}
const SDX = [1, 0, -1, 0], SDZ = [0, 1, 0, -1]; // direction of side s when dir = +1 (clockwise on the map)
/** (Re)join the sidewalk ring of the nearest block, walking in the direction we already face. */
function attach(p) {
  const bAt = blockIndexNear(p.x, p.z);
  const b = BLOCKS[bAt]; p.blk = bAt;
  const rp = ringPoint(b, p.x, p.z), s = rp.side;
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  p.dir = fx * SDX[s] + fz * SDZ[s] >= 0 ? 1 : -1;
  p.corner = p.dir > 0 ? (s + 1) & 3 : s;
  const far = Math.hypot(rp.x - p.x, rp.z - p.z);
  if (far > 1.6) { p.leg = 2; p.tx = rp.x; p.tz = rp.z; } else setTarget(p);
  p.state = 'walk'; p.xn = null;
}

function centreW(bid) { return bid < 0 ? 0 : Math.exp(-bDist[bid] / 140); }
/** Reached a corner: carry on round the block, turn back, or cross. */
function onCorner(p) {
  const b = BLOCKS[p.blk], k = p.corner, n = nodeAt(b.i + CNI[k], b.j + CNJ[k]), qx = CQX[k], qz = CQZ[k];
  const core = !n.scramble && Math.abs(b.cx - SCRAMBLE.x) < 60 && Math.abs(b.cz - SCRAMBLE.z) < 60;
  if (core && Math.random() < 0.6) { p.corner = (k - p.dir + 4) & 3; p.dir = -p.dir; setTarget(p); return; }
  const crossP = n.scramble ? 0.92 : 0.3 + 0.35 * centreW(p.blk);
  if (Math.random() < crossP) {
    const dA = blockInQuad(n, -qx, qz), dB = blockInQuad(n, qx, -qz), dC = n.scramble ? blockInQuad(n, -qx, -qz) : -1;
    let wA = centreW(dA), wB = centreW(dB), wC = centreW(dC) * 0.9;
    if (p.lastNode === n.id) { if (p.lastAxis === 1) wA *= 0.08; if (p.lastAxis === 0) wB *= 0.08; if (p.lastAxis === 2) wC *= 0.08; }
    const tot = wA + wB + wC;
    if (tot > 0) {
      let r = Math.random() * tot;
      const axis = (r -= wA) < 0 ? 1 : (r -= wB) < 0 ? 0 : 2;
      const db = axis === 1 ? dA : axis === 0 ? dB : dC;
      if (db >= 0) { planCross(p, n, qx, qz, axis, db); return; }
    }
  }
  if (Math.random() < 0.08) p.dir = -p.dir;
  p.corner = (k + p.dir + 4) & 3; setTarget(p);
}
/** Set up a crossing of node n from quadrant (qx,qz): axis 0 = walking N–S, 1 = E–W, 2 = diagonal (scramble). */
function planCross(p, n, qx, qz, axis, db, depthMax = 1.9) {
  const o = CW_GAP + CW_W / 2;
  let ax, az, bx, bz, dqx, dqz;
  if (axis === 1) { ax = n.x + qx * n.hx; az = n.z + qz * (n.hz + o); bx = n.x - qx * n.hx; bz = az; dqx = -qx; dqz = qz; }
  else if (axis === 0) { ax = n.x + qx * (n.hx + o); az = n.z + qz * n.hz; bx = ax; bz = n.z - qz * n.hz; dqx = qx; dqz = -qz; }
  else { ax = n.x + qx * (n.hx + 1); az = n.z + qz * (n.hz + 1); bx = n.x - qx * (n.hx + 1); bz = n.z - qz * (n.hz + 1); dqx = -qx; dqz = -qz; }
  let dx = bx - ax, dz = bz - az; const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
  const lx = dz, lz = -dx;
  const lat = axis === 2 ? (Math.random() - 0.35) * 2.2 : -1.0 + Math.random() * 2.8;
  const depth = 0.35 + Math.random() * (axis === 2 ? Math.min(1.5, depthMax) : depthMax);
  p.xn = n; p.xaxis = axis; p.xdb = db; p.xdc = quadCorner(dqx, dqz);
  p.wx = ax - dx * depth + lx * lat; p.wz = az - dz * depth + lz * lat;
  const latEnd = axis === 2 ? lat : clamp(lat + 0.5, 0.1, 1.8); // drift to the left half while crossing
  p.xax = ax + lx * latEnd; p.xaz = az + lz * latEnd;
  p.xbx = bx + lx * latEnd + dx * 0.9; p.xbz = bz + lz * latEnd + dz * 0.9;
  p.faceYaw = Math.atan2(dx, dz);
  p.wDelay = 0.2 + depth * 0.45 + Math.random() * 0.9;
  p.tx = p.wx; p.tz = p.wz; p.leg = 1; p.state = 'walk'; p.t = 0;
}
function sigGo(n, axis) {
  if (!n) return 2; // no crossing node any more: just finish the crossing (never throw inside the crowd loop)
  const s = signalState(n, G.time);
  const v = n.scramble ? s.scramble : (axis === 0 ? s.pedNS : s.pedEW);
  return v === 'walk' ? 2 : v === 'flash' ? 1 : 0;
}
function finishCross(p) {
  const n = p.xn;
  p.lastNode = n ? n.id : -1; p.lastAxis = p.xaxis;
  p.blk = p.xdb; const arr = p.xdc, b = BLOCKS[p.blk];
  // prefer the direction that heads toward the centre
  const d1 = (arr + 1) & 3, d2 = (arr + 3) & 3;
  const c1 = Math.hypot(cornerX(b, d1), cornerZ(b, d1)), c2 = Math.hypot(cornerX(b, d2), cornerZ(b, d2));
  p.dir = (c1 < c2) === (Math.random() < 0.62) ? 1 : -1;
  p.corner = (arr + p.dir + 4) & 3; p.xn = null; p.state = 'walk'; p.spd = p.limp ? p.base * 0.6 : p.base;
  p.turnD = n && n.scramble && Math.random() < 0.72 ? 8 + Math.random() * 26 : 0;
  setTarget(p);
}

// ───────────────────────── spawning ─────────────────────────
function visibleAt(x, z) {
  const dx = x - camX, dz = z - camZ;
  if (dx * dx + dz * dz > 85 * 85) return false;
  _sph.center.set(x, 1, z); return frustum.intersectsSphere(_sph);
}
function placeOnRing(p, b, x, z) {
  const rp = ringPoint(b, x, z), s = rp.side;
  p.blk = b.id; p.dir = Math.random() < 0.5 ? 1 : -1;
  p.corner = p.dir > 0 ? (s + 1) & 3 : s;
  const fx = SDX[s] * p.dir, fz = SDZ[s] * p.dir;
  p.x = rp.x + fz * p.lane; p.z = rp.z - fx * p.lane; p.yaw = Math.atan2(fx, fz);
  setTarget(p); p.state = 'walk';
}
function spawnRandom(initial) {
  const rmin = initial ? 2 : 26;
  for (let a = 0; a < 12; a++) {
    const ang = Math.random() * TAU, rr = rmin + (SPAWN_R - rmin) * Math.sqrt(Math.random());
    const x = focusX + Math.cos(ang) * rr, z = focusZ + Math.sin(ang) * rr;
    if (x < BOUND.x0 + 4 || x > BOUND.x1 - 4 || z < BOUND.z0 + 4 || z > BOUND.z1 - 4) continue;
    if (Math.random() > 0.18 + 0.82 * Math.exp(-Math.hypot(x, z) / 95)) continue;
    const b = BLOCKS[blockIndexNear(x, z)];
    const stand = Math.random() < 0.12;
    const rp = ringPoint(b, x, z, stand ? 2.75 : INS);
    if (!initial && visibleAt(rp.x, rp.z) && !(a > 8 && rr > 60)) continue;
    if (isBlocked(rp.x, rp.z, 0.32) || inBubble(rp.x, rp.z, 0.4)) continue;
    const side = rp.side, rpx = rp.x, rpz = rp.z;
    const p = takePed(); if (!p) return null;
    dress(p, null, rpx, rpz); p.x = rpx; p.z = rpz; resetCommon(p);
    if (stand) {
      p.blk = b.id; p.role = 'stand'; p.state = 'stand'; p.t = 15 + Math.random() * 70;
      const roadYaw = side === 0 ? Math.PI : side === 1 ? Math.PI / 2 : side === 2 ? 0 : -Math.PI / 2;
      p.yaw = roadYaw; p.faceYaw = p.yaw + (Math.random() - 0.5) * 0.8;
      const r2 = Math.random(), tx = SDX[side], tz = SDZ[side];
      const qx = rpx + tx * 0.95, qz = rpz + tz * 0.95;
      if (r2 < 0.5 && !isBlocked(qx, qz, 0.3) && !inBubble(qx, qz, 0.3) && free.length) { // two people talking under the awning
        const q = takePed(); dress(q, null, qx, qz); q.x = qx; q.z = qz; resetCommon(q);
        p.pose = q.pose = 'talk'; p.phone = q.phone = false;
        p.yaw = p.faceYaw = Math.atan2(tx, tz) + (Math.random() - 0.5) * 0.3; q.yaw = q.faceYaw = Math.atan2(-tx, -tz) + (Math.random() - 0.5) * 0.3;
        q.blk = b.id; q.role = 'stand'; q.state = 'stand'; q.t = Infinity; q.lead = p; q.side = 0.7; q.back = 0;
        p.talkTo = q; q.talkTo = p; q.gy = groundY(qx, qz); q.px = qx; q.pz = qz;
      } else if (r2 < 0.78) { p.pose = 'phone'; p.phone = true; }
      else if (r2 < 0.92) { p.pose = 'lean'; p.phone = false; p.faceYaw = roadYaw; p.yaw = roadYaw; }
      else p.phone = Math.random() < 0.5;
    } else {
      placeOnRing(p, b, x, z);
      addBuddies(p, districtAt(p.x, p.z).id === 'beni' ? 0.26 : 0.15);
    }
    p.gy = groundY(p.x, p.z); p.px = p.x; p.pz = p.z;
    return p;
  }
  return null;
}
/** Couples and small groups: 1–2 companions who walk beside (or just behind) p at p's pace. */
const GROUP_OK = { salary: 1, office: 1, student: 1, casual: 1, casualW: 1, nightW: 1, host: 1, street: 1, kid: 1, elder: 1 };
function addBuddies(p, prob) {
  if (p.state !== 'walk' || !GROUP_OK[p.arch] || Math.random() > prob) return;
  const n = Math.random() < 0.3 ? 2 : 1, fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  for (let i = 0; i < n; i++) {
    const side = i === 0 ? (p.lane > 0.5 ? -0.68 : 0.68) : 0, back = i === 0 ? 0 : -0.85;
    const x = p.x + fz * side + fx * back, z = p.z - fx * side + fz * back;
    if (isBlocked(x, z, 0.3) || inBubble(x, z, 0.3)) continue;
    const q = takePed(); if (!q) return;
    // colleagues stay colleagues, classmates stay classmates; otherwise a friend or partner of any casual look
    const a = p.arch;
    const qa = a === 'salary' || a === 'office' ? (Math.random() < 0.7 ? 'salary' : 'office')
      : a === 'student' || a === 'kid' ? a : pickArch(p.x, p.z);
    dress(q, qa === 'elder' || qa === 'deliv' || qa === 'kid' && a !== 'kid' ? 'casual' : qa, p.x, p.z);
    q.x = x; q.z = z; resetCommon(q);
    q.lead = p; q.side = side; q.back = back; q.state = 'walk'; q.leg = 3; q.yaw = p.yaw; q.blk = p.blk; q.role = '';
    const sp = Math.min(p.base, q.base); p.base = p.spd = sp * 0.95; q.base = q.spd = sp * 0.95;
    q.mask = q.mask && Math.random() < 0.5; q.gy = groundY(x, z); q.px = x; q.pz = z;
  }
}
/** A ped on one of the four scramble blocks, walking toward the crossing. */
function spawnCore() {
  const n = SCRAMBLE;
  for (let a = 0; a < 6; a++) {
    const qx = Math.random() < 0.5 ? 1 : -1, qz = Math.random() < 0.5 ? 1 : -1;
    const bid = blockInQuad(n, qx, qz); if (bid < 0) continue;
    const b = BLOCKS[bid], ck = quadCorner(qx, qz), d = 8 + Math.random() * 40;
    const alongX = Math.random() < 0.5;
    const x = cornerX(b, ck) + (alongX ? qx * d : 0), z = cornerZ(b, ck) + (alongX ? 0 : qz * d);
    const dc = Math.hypot(x - camX, z - camZ);
    if (visibleAt(x, z) && dc < 55) continue;
    if (isBlocked(x, z, 0.32) || inBubble(x, z, 0.4)) continue;
    const p = takePed(); if (!p) return null;
    dress(p, null, x, z); p.x = x; p.z = z; resetCommon(p);
    p.blk = bid;
    // side index for this edge, then walk toward the scramble corner
    const rp = ringPoint(b, x, z), sd = rp.side;
    p.dir = (ck === ((sd + 1) & 3)) ? 1 : -1; p.corner = ck;
    const fx = SDX[sd] * p.dir, fz = SDZ[sd] * p.dir;
    p.x = rp.x + fz * p.lane; p.z = rp.z - fx * p.lane; p.yaw = Math.atan2(fx, fz);
    setTarget(p); p.state = 'walk'; p.gy = groundY(p.x, p.z); p.px = p.x; p.pz = p.z;
    addBuddies(p, 0.16);
    return p;
  }
  return null;
}
/** A ped already queued at one of the scramble's corners. */
function spawnQueue(initial) {
  const n = SCRAMBLE;
  for (let a = 0; a < 4; a++) {
    const qx = Math.random() < 0.5 ? 1 : -1, qz = Math.random() < 0.5 ? 1 : -1;
    const axis = (Math.random() * 3) | 0;
    const db = axis === 1 ? blockInQuad(n, -qx, qz) : axis === 0 ? blockInQuad(n, qx, -qz) : blockInQuad(n, -qx, -qz);
    const own = blockInQuad(n, qx, qz);
    if (db < 0 || own < 0) continue;
    const p = takePed(); if (!p) return null;
    dress(p, null, n.x, n.z); p.blk = own; p.corner = quadCorner(qx, qz); p.dir = 1;
    planCross(p, n, qx, qz, axis, db, 2.5);
    p.x = p.wx; p.z = p.wz;
    if (!initial && visibleAt(p.x, p.z) && Math.hypot(p.x - camX, p.z - camZ) < 55) { releasePed(p); return null; }
    if (isBlocked(p.x, p.z, 0.3) || inBubble(p.x, p.z, 0.3)) { releasePed(p); continue; }
    resetCommon(p); p.xn = n; p.state = 'wait'; p.yaw = p.faceYaw + (Math.random() - 0.5) * 0.5;
    p.phone = p.phone || Math.random() < 0.25;
    return p;
  }
  return null;
}

// ───────────────────────── reactions ─────────────────────────
// v3: every hurt goes through hurt(): health, stagger / knock-down / knock-out / death, events, crime + witnesses.
const TOUGH = { street: 1, host: 1 };
const MAG = { fists: 1.6, bokken: 2.0, katana: 2.2, bat: 3.6, shuriken: 1.0 }; // shove (m/s) per weapon; ≥ 3.2 knocks over
const KO_PAST = 40;            // non-lethal hits kill only when they leave hp at −40 or lower
const MAX_FIGHT = 3, MAX_CALL = 3;
function unhook(p) {
  // (p.xn is kept: a walker who is only startled stays in 'wait' / 'cross' / kerb-bound 'walk', which read it every frame;
  //  startFlee() and attach() clear it themselves)
  p.pose = ''; p.anchor = false; p.talkTo = null; p.hold = 0;
  if (p.role === 'stand' || p.role === 'passenger') p.role = '';
}
function startFlee(p, fx, fz, time, speed) {
  if (p.state === 'down' || p.state === 'getup' || p.role === 'passenger' || p.state === 'fight' || p.dead) return;
  if (p.state !== 'flee') { p.fRe = 0; p.lbT = 1 + Math.random() * 1.5; p.react = 0; p.calmD = 20; p.thP = false; p.fleeT = 0; }
  p.state = 'flee'; p.fromX = fx; p.fromZ = fz; p.thX = fx; p.thZ = fz;
  p.fleeT = Math.max(p.fleeT, time); p.spd = speed; p.xn = null;
}
/** A real scare: a short reaction (turn toward it), then a sprint away from (ax, az), calming down far away. */
function panic(p, ax, az, d, byPlayer) {
  const was = p.state === 'flee';
  startFlee(p, ax, az, 9 + Math.random() * 6, p.arch === 'elder' ? 2.8 + Math.random() * 0.5 : 5.0 + Math.random() * 1.4);
  if (p.state !== 'flee') return;
  if (!was) p.react = 0.12 + d * 0.015 + Math.random() * 0.35;
  p.calmD = 38 + Math.random() * 22; p.thP = p.thP || byPlayer;
}
function scatter(x, z, rad, src) {
  const a = G.peds, r2 = rad * rad;
  for (let k = 0; k < a.length; k++) {
    const q = a[k]; if (q === src || q.dead || q.state === 'down' || q.state === 'getup' || q.role === 'passenger' || q.state === 'fight') continue;
    const dx = q.x - x, dz = q.z - z, d2 = dx * dx + dz * dz; if (d2 > r2) continue;
    q.startleT = 0.45;
    if (Math.random() < 0.75) startFlee(q, x, z, 5 + Math.random() * 5, 4.2 + Math.random() * 1.3);
  }
}
function hostileCount() { let n = 0; const a = G.peds; for (let k = 0; k < a.length; k++) if (a[k].hostile) n++; return n; }
function callerCount() { let n = 0; const a = G.peds; for (let k = 0; k < a.length; k++) if (a[k].state === 'call') n++; return n; }
function playerArmed() { const c = G.combat; return !!(c && c.armed); }
function startFight(p) {
  unhook(p); p.state = 'fight'; p.hostile = true; p.fightAfter = false; p.fightT = 20 + Math.random() * 10;
  p.punchT = 0; p.punchCD = 0.5 + Math.random() * 0.6; p.lookT = 0; p.phone = false;
}
function endFight(p, scared) {
  p.hostile = false; p.fightAfter = false; p.punchT = 0;
  if (p.state !== 'fight') return;
  if (scared) { const pl = G.player; panic(p, pl && pl.pos ? pl.pos.x : p.x, pl && pl.pos ? pl.pos.z : p.z, 4, true); if (p.state === 'fight') attach(p); }
  else { p.spd = p.base; attach(p); }
}
function cower(p, ax, az) {
  p.state = 'cower'; p.t = 5 + Math.random() * 5; p.thX = ax; p.thZ = az; p.phone = false;
}
function call(p, ax, az) {
  p.state = 'call'; p.t = 7 + Math.random() * 5; p.thX = ax; p.thZ = az; p.phone = true;
}
function duck(s, secs) { s.crouchUntil = Math.max(s.crouchUntil, G.time + secs); s.startleT = 0.4; }
/** Children are never hurt: they dodge and run. */
function kidDodge(p, dx, dz) {
  if (p.state === 'gone') return;
  unhook(p); p.startleT = 0.45;
  startFlee(p, p.x - dx * 3, p.z - dz * 3, 8 + Math.random() * 4, 4.8);
  if (p.state === 'flee') { p.diveT = 0.3; p.dvx = dx; p.dvz = dz; p.calmD = 40; }
}
function stagger(p, dx, dz, dmg) {
  const T = 0.34 + Math.min(0.26, dmg * 0.004);   // round 3.1: was 0.42 + min(0.5, dmg·0.006)
  unhook(p);
  p.state = 'stagger'; p.t = T; p.stT = T; p.cr = 0;
  const kv = 0.6 + Math.min(0.9, dmg * 0.015);    // round 3.1: was 1.0 + min(2.2, dmg·0.035)
  p.vx = dx * kv; p.vz = dz * kv;
  const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
  p.sbz = dx * fx + dz * fz; p.sbx = dx * fz - dz * fx;  // push direction in the body frame: forward, left
  p.fromX = p.x - dx * 3; p.fromZ = p.z - dz * 3; p.aU = 0; p.aP = 0;
}
/** Physics of going down: (ix, iz) impulse velocity (m/s), mag = how hard (tumble, bounce, time on the ground). */
function fall(p, ix, iz, mag) {
  const m = Math.hypot(ix, iz) || 1, dx = ix / m, dz = iz / m;
  unhook(p);
  p.state = 'down'; p.down = true;
  // round 3.1: short and low — a body slides a metre or two, never flies (was: speed capped 15, lift ≤ 5.5, tumble 2.2 + mag·0.85)
  const cap = Math.min(m * 0.45, 4) / m; p.vx = ix * cap; p.vz = iz * cap;
  p.pivot = 0.9 * p.s; p.hy = p.pivot; p.ta = 0; p.vy = Math.min(2.2, 0.5 + mag * 0.12);
  p.tax = dz; p.taz = -dx; p.tw = 2.0 + Math.min(2, mag * 0.25); p.downT = 0;
  p.getupAt = 1.8 + Math.random() * 1.4 + (mag > 5 ? 0.8 : 0);   // a knock-over (a knock-out sets its own 8–15 s after this)
  p.limp = mag > 4; p.hitCD = 1.2; p.aU = 0; p.aP = 0; p.fromX = p.x - dx * 4; p.fromZ = p.z - dz * 4;
  p.lieV = Math.random(); p.hostile = false; p.cr = 0; p.fs = 0; p.punchT = 0; p.turned = false;
}
/** Hit while already on the ground: a jolt, no new fall. */
function jolt(p, dx, dz, mag) {
  const k = 0.3 + Math.min(mag, 8) * 0.15;   // round 3.1: was 0.5 + mag·0.3, lift 0.7, twist 1.1
  p.vx = p.vx * 0.4 + dx * k; p.vz = p.vz * 0.4 + dz * k; p.vy = Math.max(p.vy, 0.4);
  p.tw += (Math.random() < 0.5 ? -1 : 1) * 0.6; p.hitCD = Math.max(p.hitCD, 0.3);
}
function die(p, by) {
  p.dead = true; p.hard = true; p.alive = false; p.down = false; p.hostile = false; p.ko = false;
  p.getupAt = 1e9; p.killedBy = by; p.limp = false; p.fightAfter = false;
}
/**
 * The one place a walker gets hurt. (ix, iz) impulse (m/s); mag = closing speed / shove strength; crimeOK = the player did
 * it (emit 'crime'); vehicle = the car (or null). Kids never get here hurt (they dodge).
 */
function hurt(p, dmg, by, weapon, lethal, ix, iz, mag, crimeOK, vehicle) {
  const im = Math.hypot(ix, iz), dx = im > 1e-6 ? ix / im : -Math.sin(p.yaw), dz = im > 1e-6 ? iz / im : -Math.cos(p.yaw);
  const x = p.x, z = p.z;
  if (p.arch === 'kid') { kidDodge(p, dx, dz); return; }
  if (p.dead) { jolt(p, dx, dz, Math.min(mag, 3)); return; }   // a body: shoved, nothing else
  dmg = Math.max(0, +dmg || 0);
  p.hp -= dmg;
  G.emit('pedhit', { ped: p, x, z, dmg, by, weapon });
  // people flee from the attacker when he is right there, else (a throw from afar, a car) from the spot itself
  const pl = G.player, near = crimeOK && pl && pl.pos && (pl.pos.x - x) ** 2 + (pl.pos.z - z) ** 2 < 144;
  const ax = near ? pl.pos.x : x - dx * 1.5, az = near ? pl.pos.z : z - dz * 1.5;
  const st = p.state;
  if (p.hp <= 0 && (lethal || p.hp <= -KO_PAST)) {                       // ── death
    if (st !== 'down') fall(p, ix || dx * mag, iz || dz * mag, Math.max(mag, 2.6)); else jolt(p, dx, dz, mag);
    die(p, by);
    G.emit('peddead', { ped: p, x, z, by, weapon });
    if (crimeOK) p.found = crime('kill', x, z, weapon, p, p.gy, ax, az, near) > 0;
    else { p.found = true; react(x, z, 'kill', p, null, p.gy, ax, az, false); }
    return;
  }
  if (p.hp <= 0) {                                                        // ── knock-out
    if (st !== 'down') fall(p, ix || dx * mag, iz || dz * mag, Math.max(mag, 2.2)); else jolt(p, dx, dz, mag);
    const first = !p.ko;
    p.ko = true; p.down = true; p.hostile = false; p.fightAfter = false;
    p.getupAt = first ? p.downT + 8 + Math.random() * 7 : Math.max(p.getupAt, p.downT + 5);
    if (first) G.emit('peddown', { ped: p, x, z, by, ko: true });
  } else if (st === 'down') jolt(p, dx, dz, mag);                         // ── still down from an earlier knock
  else {
    let combo = false;
    if (weapon === 'fists') { if (G.time - p.comboT < 1.6) p.staggerN++; else p.staggerN = 1; p.comboT = G.time; combo = p.staggerN >= 3; }
    if (vehicle || by === 'vehicle' || mag >= 3.2 || combo || st === 'getup') {   // knocked over (gets up again)
      fall(p, ix || dx * Math.max(mag, 3), iz || dz * Math.max(mag, 3), Math.max(mag, 2.5)); p.staggerN = 0;
      G.emit('peddown', { ped: p, x, z, by, ko: false });
    } else stagger(p, dx, dz, dmg);
    // the tough ones may square up after the blow
    if (by === 'player' && TOUGH[p.arch] && p.hp > p.hpMax * 0.4) {
      if (p.hostile || (hostileCount() < MAX_FIGHT && Math.random() < (playerArmed() ? 0.3 : 0.6))) p.fightAfter = true;
    } else if (p.hostile && p.hp <= p.hpMax * 0.4) { p.hostile = false; p.fightAfter = false; }
  }
  const kind = weapon === 'fists' || weapon === 'car' ? 'assault' : 'weapon';
  if (crimeOK) { if (G.time - p.crimeT > 2.5) { p.crimeT = G.time; crime(kind, x, z, weapon, p, p.gy, ax, az, near); } }
  else if (G.time - p.crimeT > 2.5) { p.crimeT = G.time; react(x, z, kind, p, null, p.gy, ax, az, false); }
}
/** Line of sight at eye level: three parallel lines 0.35 m apart (a lamp post or sign pole hides nothing, a building or a
 *  wall hides everything). Colliders ≥ 1.6 m count. */
function sight(x0, z0, x1, z1, d) {
  if (segmentHit(x0, z0, x1, z1, 1.6) > 0.995) return true;
  const ox = (z1 - z0) / (d || 1) * 0.35, oz = -(x1 - x0) / (d || 1) * 0.35;
  return segmentHit(x0 + ox, z0 + oz, x1 + ox, z1 + oz, 1.6) > 0.995 || segmentHit(x0 - ox, z0 - oz, x1 - ox, z1 - oz, 1.6) > 0.995;
}
/** A crime: who saw it (and react), then the 'crime' event. Returns the witness count. */
function crime(kind, x, z, weapon, victim, y, ax, az, here) {   // here: the attacker stands at (ax, az) (people may chase / fight)
  const room = roomAt(x, z, y === undefined ? CURB : y);
  const seen = react(x, z, kind, victim, room, y, ax, az, here);
  G.emit('crime', { kind, x, z, seen, room: room ? room.id : null, weapon, by: 'player', ped: victim });
  return seen;
}
/**
 * Witnesses of something at (x, z, y): walkers within 34 m who face it (or are within 6 m, or already alert) with a clear
 * line of sight (segmentHit through colliders ≥ 1.6 m: buildings, walls, room glass), people in the same room, statics in the
 * same room. Everyone who saw or heard it reacts. Returns how many SAW it.
 */
function react(x, z, kind, victim, room, y, ax, az, byPlayer) {
  let seen = 0;
  const a = G.peds, heavy = kind === 'kill' || kind === 'weapon';
  const hearR = kind === 'kill' ? 12 : heavy ? 10 : kind === 'body' ? 0 : 7;
  const yy = y === undefined ? CURB : y, armed = byPlayer && playerArmed();
  for (let k = 0; k < a.length; k++) {
    const q = a[k];
    if (q === victim || q.dead || q.hostile || q.state === 'down' || q.state === 'getup' || q.state === 'gone' || q.role === 'passenger') continue;
    const dx = q.x - x, dz = q.z - z, d2 = dx * dx + dz * dz;
    if (d2 > 34 * 34 || Math.abs(q.gy - yy) > 3) continue;
    const d = Math.sqrt(d2);
    let sees = false;
    if (room && roomAt(q.x, q.z, q.gy) === room) sees = true;
    else {
      const fx = Math.sin(q.yaw), fz = Math.cos(q.yaw);
      const look = d < 0.01 ? 1 : -(dx * fx + dz * fz) / d;   // 1 = looking straight at it
      const alert = q.state === 'flee' || q.state === 'cower' || q.state === 'call' || q.state === 'stagger';
      if ((d < 6 || alert || look > (d < 15 ? -0.2 : 0.25)) && (!room || d < 16)) sees = sight(q.x, q.z, x, z, d);
    }
    if (sees) seen++;
    if (sees || d < hearR) respond(q, d, kind, sees, ax, az, byPlayer, armed);
  }
  for (let k = 0; k < statics.length; k++) {
    const s = statics[k]; if (s === victim) continue;
    const dx = s.x - x, dz = s.z - z, d2 = dx * dx + dz * dz;
    if (Math.abs(s.gy - yy) > 3 || d2 > 30 * 30) continue;
    if (room ? s.sRoom === room : (!s.sRoom && d2 < 15 * 15 && sight(s.x, s.z, x, z, Math.sqrt(d2)))) { seen++; if (kind !== 'body') duck(s, 20); }
    else if (kind !== 'body' && d2 < (heavy ? 144 : 64)) duck(s, 10);   // heard it next door
  }
  return seen;
}
function respond(q, d, kind, sees, ax, az, byPlayer, armed) {
  q.lookT = 1.4 + Math.random(); q.lookX = ax; q.lookZ = az;
  const st = q.state;
  if (st === 'fight' || st === 'stagger' || st === 'dazed') return;
  if (st === 'flee' || st === 'cower' || st === 'call') {
    q.thX = ax; q.thZ = az; q.thP = q.thP || byPlayer;
    if (st === 'flee') q.fleeT = Math.max(q.fleeT, 6); else q.t = Math.max(q.t, 4);
    return;
  }
  q.startleT = 0.45;
  unhook(q);
  if (q.arch === 'kid') { panic(q, ax, az, d, byPlayer); return; }
  if (!sees) { if (Math.random() < 0.7) panic(q, ax, az, d, byPlayer); return; }
  const r = Math.random();
  if (byPlayer && TOUGH[q.arch] && d < 12 && kind !== 'kill' && kind !== 'body' && r < (armed ? 0.1 : 0.3) && hostileCount() < MAX_FIGHT) { startFight(q); return; }
  if (d < 14 && r > 0.83 && kind !== 'body') { cower(q, ax, az); return; }
  if (d > 8 && r < 0.2 && callerCount() < MAX_CALL) { call(q, ax, az); return; }
  if (kind === 'body' && r < 0.6) { call(q, ax, az); return; }
  panic(q, ax, az, d, byPlayer);
}
/** A car ran into p: impulse (ix, iz), closing speed mag. Fast hits kill (≥ 13.5 m/s ≈ 49 km/h is lethal). */
function carHit(p, ix, iz, mag, vehicle) {
  if (p.arch === 'kid') { const m = Math.hypot(ix, iz) || 1; kidDodge(p, ix / m, iz / m); return; }
  G.emit('pedHit', { ped: p, vehicle, by: 'vehicle', x: p.x, z: p.z });   // legacy event (police v2, audio)
  const mine = !!(vehicle && G.player && G.player.inVehicle === vehicle);
  hurt(p, Math.max(0, mag - 2.5) * 8.5, 'vehicle', 'car', mag > 13.5, ix, iz, mag, mine, vehicle);
}
/** Knock a ped down / shove it. by: 'vehicle' | 'punch'. (ix,iz) = impulse velocity (m/s). Emits 'pedHit'.
 *  (Kept for player.js's old punch and for cars; the new API is damagePed.) */
export function hitPed(ped, ix, iz, by = 'vehicle') {
  if (!ped || ped.static || ped.state === 'gone' || ped.state === 'down') return;
  const mag = Math.hypot(ix, iz);
  if (by === 'punch') {
    const dx = mag > 1e-6 ? ix / mag : 0, dz = mag > 1e-6 ? iz / mag : 1;
    if (ped.arch === 'kid') { kidDodge(ped, dx, dz); return; }
    G.emit('pedHit', { ped, vehicle: null, by: 'punch', x: ped.x, z: ped.z });
    hurt(ped, 12 * ((G.player && G.player.punchK) || 1), 'player', 'fists', false, dx * 1.6, dz * 1.6, 1.6, true, null);
    return;
  }
  carHit(ped, ix, iz, mag, null);
}

// ── v3 public API ──
const _near = [], _snear = [];
/** Living walkers within r of (x, z) (knocked-out people included; dead, kids, taxi passengers and gone ones not).
 *  out: an array to fill (cleared first); defaults to a shared one. */
export function pedsNear(x, z, r, out) {
  out = out || _near; out.length = 0;
  const a = G.peds, r2 = r * r;
  for (let k = 0; k < a.length; k++) {
    const p = a[k];
    if (p.dead || p.state === 'gone' || p.arch === 'kid' || p.role === 'passenger') continue;
    const dx = p.x - x, dz = p.z - z; if (dx * dx + dz * dz <= r2) out.push(p);
  }
  return out;
}
/**
 * Hurt a walker. info: {by: 'player' | 'vehicle' | 'ped', weapon (combat.WEAPONS id; 'car' for vehicles), lethal (default:
 * weapon === 'katana'), dx, dz (direction of the blow, from the attacker to the victim; default: from the player)}.
 * Returns {dead, down, hp}. Non-lethal weapons knock out at 0 hp (up again after 8–15 s) and kill only at −40; lethal ones
 * kill at 0. Children are never hurt (they run). Static people are passed on to damageStatic.
 */
export function damagePed(ped, dmg, info) {
  if (!ped) return { dead: false, down: false, hp: 0 };
  if (ped.static) return damageStatic(ped, dmg, info);
  if (ped.state === 'gone') return { dead: !!ped.dead, down: false, hp: ped.hp };
  const o = info || {};
  const by = o.by || 'player', weapon = o.weapon || (by === 'vehicle' ? 'car' : 'fists');
  const lethal = o.lethal !== undefined ? !!o.lethal : weapon === 'katana';
  let dx = +o.dx, dz = +o.dz;
  if (!(Number.isFinite(dx) && Number.isFinite(dz)) || dx * dx + dz * dz < 1e-8) {
    const pl = G.player;
    if (pl && pl.pos) { dx = ped.x - pl.pos.x; dz = ped.z - pl.pos.z; } else { dx = -Math.sin(ped.yaw); dz = -Math.cos(ped.yaw); }
    if (dx * dx + dz * dz < 1e-8) { dx = -Math.sin(ped.yaw); dz = -Math.cos(ped.yaw); }
  }
  const l = Math.hypot(dx, dz); dx /= l; dz /= l;
  // shove strength: half of combat.js's knock-back speed (info.kb) when given — fists ≈1.6, bat ≈3.5 (knocks over)
  const kb = +o.kb, mag = by === 'vehicle' ? Math.max(3, +o.speed || 8) : kb > 0 ? kb * 0.5 : (MAG[weapon] || 2) * (dmg > 60 ? 1.2 : 1);
  if (ped.arch === 'kid') { kidDodge(ped, dx, dz); return { dead: false, down: false, hp: ped.hp }; }
  hurt(ped, dmg, by, weapon, lethal, dx * mag, dz * mag, mag, by === 'player', null);
  return { dead: !!ped.dead, down: !!(ped.down || ped.state === 'down'), hp: ped.hp };
}
/** Static people (clerks, customers) within r of (x, z); y (optional) = floor height, ±2.2 m. out: array to fill. */
export function staticsNear(x, z, r, y, out) {
  out = out || _snear; out.length = 0;
  const r2 = r * r;
  for (let k = 0; k < statics.length; k++) {
    const s = statics[k];
    if (s.state === 'gone' || (y !== undefined && y !== null && Math.abs(s.gy - y) > 2.2)) continue;
    const dx = s.x - x, dz = s.z - z; if (dx * dx + dz * dz <= r2) out.push(s);
  }
  return out;
}
/** A static person is hit: never killed or knocked out — they duck and stay down; it is a crime in their room. */
export function damageStatic(h, dmg, info) {
  if (!h || !h.static || h.state === 'gone') return { dead: false, down: false, hp: h ? h.hp : 0 };
  const o = info || {}, by = o.by || 'player', weapon = o.weapon || 'fists';
  duck(h, 22); h.startleT = 0.45; h.cr = Math.max(h.cr, 0.35);
  G.emit('pedhit', { ped: h, x: h.x, z: h.z, dmg: Math.max(0, +dmg || 0), by, weapon });
  if (by === 'player' && G.time - h.crimeT > 2.5) {
    h.crimeT = G.time; const pl = G.player;
    crime(weapon === 'fists' ? 'assault' : 'weapon', h.x, h.z, weapon, h, h.gy, pl && pl.pos ? pl.pos.x : h.x, pl && pl.pos ? pl.pos.z : h.z, true);
  }
  return { dead: false, down: false, hp: h.hp };
}
/** True while this walker is squaring up to the player. */
export function isHostile(ped) { return !!(ped && ped.hostile && !ped.dead && ped.state !== 'gone'); }

// ───────────────────────── public spawn / remove ─────────────────────────
/** Spawn a pedestrian at a point. opts: {flee:boolean, role:'driver'|'passenger'|..., look:any, yaw}. Returns the ped (or null). */
export function spawnPed(x, z, opts = {}) {
  if (!ready) return null;
  let p = takePed();
  if (!p) { // pool full: recycle the farthest ordinary ped
    let best = null, bd = -1;
    for (const q of G.peds) if (q.role !== 'passenger' && q.dist2 > bd) { bd = q.dist2; best = q; }
    if (!best) return null; releasePed(best); p = takePed(); if (!p) return null;
  }
  dress(p, null, x, z); p.x = x; p.z = z; resetCommon(p);
  p.yaw = opts.yaw !== undefined ? opts.yaw : Math.random() * TAU;
  p.role = opts.role || '';
  if (p.role === 'passenger') { p.state = 'wave'; p.faceYaw = p.yaw; p.umbR = 0; p.phone = false; }
  else if (opts.flee) {
    const pl = G.player, fx = pl && pl.pos ? pl.pos.x : x - Math.sin(p.yaw), fz = pl && pl.pos ? pl.pos.z : z - Math.cos(p.yaw);
    p.state = 'walk'; startFlee(p, fx, fz, 7 + Math.random() * 4, 4.6 + Math.random() * 0.8); p.startleT = 0.4;
  } else attach(p);
  return p;
}
/** Remove a ped (e.g. a passenger who got in a car). */
export function removePed(ped) { if (ped && ped.state !== 'gone') releasePed(ped); }

// ───────────────────────── static people (rooms) ─────────────────────────
/* STATIC PEOPLE API (v2) — clerks, cooks, customers, guards placed by the furnishing modules.
 *   spawnStatic(x, z, yaw, opts = {}) → handle (a ped-like object) or null (peds not ready / all 44 in use).
 *     x, z, yaw : where the person stands (sit: the seat centre; hips go there) and which way they face (models face +Z).
 *     opts.pose : 'stand' | 'counter' (behind a counter, hands forward on it at ≈0.95 m) | 'sit' (stool or bench: hips and
 *                 knees bent, feet down) | 'lean' (back to a wall, hands in pockets) | 'phone' | 'talk'. Default 'stand'.
 *     opts.y    : floor height (default CURB = street-level room floor). Upper rooms pass their floor y.
 *     opts.seatH: seat height above that floor for 'sit' (default 0.45; bar stools ≈ 0.72).
 *     opts.look : {outfit: 'clerk' | 'chef' | 'bartender' | 'suit' | 'casual' | 'student' | 'guard' | any walker
 *                 archetype ('office', 'casualW', 'nightW', 'host', 'street', 'elder', 'kid'), seed} — same seed = same person.
 *     opts.glance: true → the head turns toward the player when he is within 4 m.
 *   removeStatic(handle) — gone (safe to call twice).  setStaticPose(handle, pose, yaw?) — change pose / facing.
 *   staticCount() — how many are in use.
 * Statics never walk, are never recycled, breathe and shift a little, are not in G.peds (cars, police and punches ignore
 * them) and draw with the shared instanced meshes (no extra draw calls). They are drawn up to 70 m from the camera. */
const STATIC_FAR2 = 70 * 70;
export function spawnStatic(x, z, yaw = 0, opts = {}) {
  if (!ready) return null;
  const p = sfree.pop(); if (!p) return null;
  const look = opts.look || {};
  R = look.seed !== undefined ? rng((look.seed | 0) + 7919) : Math.random;
  try { dress(p, look.outfit || 'casual', x, z); } finally { R = Math.random; }
  p.x = p.ax = x; p.z = p.az = z; p.yaw = p.faceYaw = yaw;
  resetCommon(p); p.anchor = true;
  p.gy = opts.y !== undefined ? opts.y : CURB;
  p.static = true; p.alive = true; p.state = 'stand'; p.role = 'static';
  p.pose = opts.pose || 'stand'; p.seatH = opts.seatH !== undefined ? opts.seatH : 0.45;
  p.glance = !!opts.glance; p.phone = p.pose === 'phone'; p.umbR = 1; p.aU = 0; p.aP = p.phone ? 1 : 0;
  p.vx = p.vz = 0; p.lean = POSE_LEAN[p.pose] || 0; p.dist2 = 0;
  try { p.sRoom = roomAt(x, z, p.gy); } catch (e) { p.sRoom = null; }
  statics.push(p);
  return p;
}
export function removeStatic(h) {
  if (!h || !h.static) return;
  const k = statics.indexOf(h); if (k < 0) return;
  const last = statics.pop(); if (last !== h) statics[k] = last;
  h.alive = false; h.state = 'gone'; if (sfree.indexOf(h) < 0) sfree.push(h);
}
export function setStaticPose(h, pose, yaw) {
  if (!h || !h.static || h.state === 'gone') return;
  if (pose) { h.pose = pose; h.phone = pose === 'phone'; h.lean = POSE_LEAN[pose] || 0; }
  if (yaw !== undefined) h.yaw = h.faceYaw = yaw;
}
export function staticCount() { return statics.length; }
function updateStatics(dt) {
  const pl = G.player, px = pl && pl.pos ? pl.pos.x : 1e9, pz = pl && pl.pos ? pl.pos.z : 1e9;
  const py = pl && pl.pos ? pl.pos.y || 0 : 0;
  for (let k = 0; k < statics.length; k++) {
    const p = statics[k];
    const dx = p.x - camX, dz = p.z - camZ; p.dist2 = dx * dx + dz * dz;
    const duckT = G.time < p.crouchUntil ? 1 : 0;   // v3: duck (behind the counter) while a fight is in their room
    if (p.startleT > 0) p.startleT -= dt;
    if (p.dist2 > STATIC_FAR2) { p.dist2 = 1e9; p.cr = duckT; continue; } // not drawn
    p.cr = damp(p.cr, duckT, duckT ? 7 : 1.6, dt);
    p.shiftPh += dt * (p.pose === 'counter' ? 0.5 : 0.8);
    p.aP = damp(p.aP, p.phone && !duckT ? 1 : 0, 5, dt);
    let hlT = 0;
    if (p.glance && G.mode !== 'title' && !duckT) {
      const qx = px - p.x, qz = pz - p.z;
      if (qx * qx + qz * qz < 16 && Math.abs(py - p.gy) < 2.5) {
        let ang = Math.atan2(qx, qz) - p.yaw; ang = ((ang + Math.PI) % TAU + TAU) % TAU - Math.PI;
        hlT = clamp(ang, -1.15, 1.15);
      }
    }
    p.hL = damp(p.hL, hlT, 4, dt);
    p.lean = damp(p.lean, POSE_LEAN[p.pose] || 0, 4, dt);
  }
}

// ───────────────────────── outdoor life spots ─────────────────────────
/** Anchored outdoor people: bus-stop sitters, a taxi queue. Built once in init(); filled near the player. */
function buildLifeSpots() {
  const r = rng(4471);
  const add = (x, z, yaw, pose, seatH, use) => lifeSpots.push({ x, z, yaw, pose, seatH, use, p: null, cool: 0 });
  const furn = props.FURNITURE || [];
  for (const f of furn) {
    if (!f || f.kind !== 'busstop') continue;
    const b = blockAt(f.x, f.z) || BLOCKS[blockIndexNear(f.x, f.z)];
    const dN = f.z - b.z0, dS = b.z1 - f.z, dW = f.x - b.x0, dE = b.x1 - f.x, m = Math.min(dN, dS, dW, dE);
    const nx = m === dW ? -1 : m === dE ? 1 : 0, nz = m === dN ? -1 : m === dS ? 1 : 0; // outward (toward the road)
    const tx = -nz, tz = nx, yaw = Math.atan2(nx, nz);
    const cx = f.x - nx * 0.5, cz = f.z - nz * 0.5; // bench line (sitters' hips)
    for (const o of [-0.62, 0.62]) add(cx + tx * o, cz + tz * o, yaw + (r() - 0.5) * 0.3, 'sit', 0.49, r() < 0.55);
    add(f.x + nx * 0.3 + tx * 1.3, f.z + nz * 0.3 + tz * 1.3, yaw + (r() - 0.5) * 0.8, r() < 0.5 ? 'phone' : 'stand', 0, r() < 0.4);
  }
  // taxi rank queue: a short line along the kerb, everyone facing the head of the line
  const T = POI.taxi;
  if (T) {
    const fx = Math.sin(T.yaw), fz = Math.cos(T.yaw), lx = Math.cos(T.yaw), lz = -Math.sin(T.yaw);
    for (let i = 0; i < 4; i++) {
      const x = T.x + lx * (0.5 + i * 0.85) - fx * 0.25, z = T.z + lz * (0.5 + i * 0.85) - fz * 0.25;
      const yaw = i === 0 ? T.yaw : Math.atan2(-lx, -lz) + (r() - 0.5) * 0.35;
      add(x, z, yaw, i % 3 === 1 ? 'phone' : 'stand', 0, i < 2 || r() < 0.6);
    }
  }
}
function updateLifeSpots() {
  for (let i = 0; i < lifeSpots.length; i++) {
    const s = lifeSpots[i];
    if (s.p) {
      const p = s.p;
      if (p.lifeSpot !== s || p.state === 'gone') s.p = null;
      else if (p.state !== 'stand') { p.lifeSpot = null; p.anchor = false; p.pose = ''; s.p = null; s.cool = G.time + 40; }
      continue;
    }
    if (!s.use || G.time < s.cool || G.peds.length >= MAXP - 14) continue;
    const dx = s.x - focusX, dz = s.z - focusZ, d2 = dx * dx + dz * dz;
    if (d2 > 95 * 95) continue;
    if (d2 < 30 * 30 && visibleAt(s.x, s.z) && G.mode !== 'title') continue; // never pop in right in front of him
    if (inBubble(s.x, s.z, 0.3) || (s.pose !== 'sit' && isBlocked(s.x, s.z, 0.25))) { s.cool = G.time + 10; continue; }
    const p = takePed(); if (!p) return;
    dress(p, null, s.x, s.z); p.x = s.x; p.z = s.z; resetCommon(p);
    p.role = 'stand'; p.state = 'stand'; p.t = Infinity; p.anchor = true; p.ax = s.x; p.az = s.z;
    p.pose = s.pose; p.seatH = s.seatH; p.yaw = p.faceYaw = s.yaw; p.blk = blockIndexNear(s.x, s.z);
    p.phone = s.pose === 'phone'; if (s.pose === 'sit') p.umbR = 1;
    p.lifeSpot = s; s.p = p; p.gy = groundY(s.x, s.z); p.px = p.x; p.pz = p.z;
  }
}

// ───────────────────────── init ─────────────────────────
/** Test hook (node / smoke): the per-part geometries and pose constants. */
export function _debugPeds() { return { geos: buildGeos(), NMESH, UMB: [UMB_UA, UMB_AB, UMB_TW, UMB_EL, UMB_TILT, UMB_ROLL] }; }
/** Test hook: counts of the v2 features. */
export function _pedStats() {
  let groups = 0, talk = 0, sit = 0, anchored = 0, filled = 0, hold = 0, flinch = 0;
  for (const p of G.peds) { if (p.lead) groups++; if (p.pose === 'talk') talk++; if (p.pose === 'sit') sit++; if (p.anchor) anchored++; if (p.hold > G.time) hold++; if (p.flinchCD > 0) flinch++; }
  for (const s of lifeSpots) if (s.p) filled++;
  return { nV, statics: statics.length, spots: lifeSpots.length, filled, groups, talk, sit, anchored, hold, flinch };
}
export function init() {
  if (ready) return;
  for (let b = 0; b < BLOCKS.length; b++) bDist[b] = Math.hypot(BLOCKS[b].cx, BLOCKS[b].cz);
  for (let i = MAXP - 1; i >= 0; i--) { const p = newPed(i); pool.push(p); free.push(p); }
  for (let i = MAXS - 1; i >= 0; i--) { const p = newPed(MAXP + i); p.static = true; sfree.push(p); }
  G.peds.length = 0;
  makeMeshes();
  ready = true;
  G.on('horn', onHorn);
  G.on('attack', onAttack);
  for (const ev of ['wasted', 'busted', 'respawn', 'newgame']) G.on(ev, calmAll);
  try { buildLifeSpots(); } catch (e) { lifeSpots.length = 0; console.warn('peds: life spots', e); }
  // initial crowd around the scramble (main.js starts the camera there)
  focusX = 0; focusZ = 0;
  bubSX = POI.start.x; bubSZ = POI.start.z; bubSR = 2.5;
  G.on('start', () => { startT = G.time; clearBubbles(); });
  const target = Math.round(BASE_COUNT * densityK());
  const q = Math.round(target * 0.36);
  for (let k = 0; k < Math.round(target * 0.24); k++) spawnCore();
  for (let k = 0; k < q; k++) spawnQueue(true);
  for (let k = 0; G.peds.length < target && k < target * 3; k++) spawnRandom(true);
}
/** v3: an unseen body found later by a passer-by (≤ 9 m, clear sight) → 'crime' {kind: 'body'} once per body. */
function findBodies() {
  const a = G.peds;
  for (let k = 0; k < a.length; k++) {
    const b = a[k]; if (!b.dead || b.found || b.state !== 'down' || b.downT < 2) continue;
    for (let j = 0; j < a.length; j++) {
      const q = a[j]; if (q.dead || q.state === 'down' || q.state === 'gone' || q.hostile) continue;
      const dx = q.x - b.x, dz = q.z - b.z; if (dx * dx + dz * dz > 81) continue;
      if (!sight(q.x, q.z, b.x, b.z, Math.sqrt(dx * dx + dz * dz))) continue;
      b.found = true; crime('body', b.x, b.z, '', b, b.gy, b.x, b.z, false); break;
    }
  }
}
/** v3: the player swings / throws (combat 'attack'): people close by flinch and back off; in a room the staff duck. */
function onAttack(d) {
  if (!d || !ready) return;
  const pl = G.player, y = pl && pl.pos ? pl.pos.y || CURB : CURB;
  const room = roomAt(d.x, d.z, y), armed = d.weapon && d.weapon !== 'fists';
  for (let k = 0; k < statics.length; k++) {
    const s = statics[k]; if (Math.abs(s.gy - y) > 3) continue;
    if (room ? s.sRoom === room : (s.x - d.x) ** 2 + (s.z - d.z) ** 2 < 25) duck(s, armed ? 14 : 8);
  }
  const a = G.peds, r2 = armed ? 36 : 9;
  for (let k = 0; k < a.length; k++) {
    const q = a[k]; if (q.dead || q.hostile || q.state === 'down' || q.state === 'getup' || q.state === 'gone' || q.role === 'passenger') continue;
    const dx = q.x - d.x, dz = q.z - d.z, d2 = dx * dx + dz * dz; if (d2 > r2) continue;
    q.startleT = 0.45; q.lookT = 1.2; q.lookX = d.x; q.lookZ = d.z;
    if ((armed || !TOUGH[q.arch]) && q.state !== 'flee' && q.state !== 'cower' && q.state !== 'call' && q.state !== 'stagger' && q.state !== 'dazed' && q.state !== 'fight' && Math.random() < (armed ? 0.8 : 0.4)) { unhook(q); panic(q, d.x, d.z, Math.sqrt(d2), true); }
  }
}
/** v3: the fight is over (wasted, busted, respawn, new game): everyone stops squaring up. */
function calmAll() {
  const a = G.peds;
  for (let k = 0; k < a.length; k++) { const q = a[k]; if (q.hostile || q.state === 'fight') { q.hostile = false; q.fightAfter = false; if (q.state === 'fight') attach(q); } }
}
/** Snap everyone standing inside a bubble out to its edge (game start, teleports). */
function clearBubbles() {
  const pl = G.player;
  if (pl && pl.pos && !pl.inVehicle) { bubPX = pl.pos.x; bubPZ = pl.pos.z; bubPR = 2.5; }
  for (const p of G.peds) {
    if (p.state === 'down' || p.state === 'getup' || p.role === 'passenger') continue;
    if (pushOut(p, 'x', 'z', 1.04)) { p.px = p.x; p.pz = p.z; }
    if (p.state === 'wait') { pushOut(p, 'wx', 'wz', 1.04); }
  }
}
function densityK() { const d = G.quality && G.quality.density; return clamp(d === undefined ? 1 : d, 0.3, 1.2); }
function onHorn(d) {
  if (!d || G.time - lastHorn < 0.3) return; lastHorn = G.time;
  const v = d.vehicle, a = G.peds;
  const fx = v ? Math.sin(v.yaw) : 0, fz = v ? Math.cos(v.yaw) : 0;
  for (let k = 0; k < a.length; k++) {
    const p = a[k]; if (p.state === 'down' || p.state === 'getup' || p.role === 'passenger') continue;
    const dx = p.x - d.x, dz = p.z - d.z, d2 = dx * dx + dz * dz; if (d2 > 196) continue;
    if (p.startleT <= 0) p.startleT = 0.45;
    p.lookT = 1.2 + Math.random() * 1.4; p.lookX = d.x; p.lookZ = d.z; // turn the head toward the horn
    const ahead = dx * fx + dz * fz;
    if (d2 < 49 && ahead > 0 && Math.random() < 0.6) startFlee(p, d.x, d.z, 1.5 + Math.random() * 1.5, 3.6);
    else if (p.state === 'cross') p.spd = Math.max(p.spd, 2.4);
  }
}

// ───────────────────────── update ─────────────────────────
function buildHash() {
  hHead.fill(-1);
  const a = G.peds;
  for (let k = 0; k < a.length; k++) {
    const p = a[k], key = hkey(Math.floor(p.x / HC), Math.floor(p.z / HC));
    hNext[k] = hHead[key]; hHead[key] = k;
  }
}
const hkey = (cx, cz) => (Math.imul(cx, 92837111) ^ Math.imul(cz, 689287499)) & (HS - 1);

function gatherVehicles() {
  nV = 0; const vs = G.vehicles;
  for (let k = 0; k < vs.length && nV < MAXV; k++) {
    const v = vs[k]; if (!v || v.removed || !v.pos) continue;
    if (v.group && v.group.visible === false) continue;
    const dx = v.pos.x - focusX, dz = v.pos.z - focusZ; if (dx * dx + dz * dz > 160 * 160) continue;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    let vx = v.vel ? v.vel.x : 0, vz = v.vel ? v.vel.z : 0;
    const sp = v.speed || 0;
    if (vx * vx + vz * vz < 0.01 && Math.abs(sp) > 0.3) { vx = fx * sp; vz = fz * sp; }
    nearV[nV] = v; vX[nV] = v.pos.x; vZ[nV] = v.pos.z; vFx[nV] = fx; vFz[nV] = fz; vVx[nV] = vx; vVz[nV] = vz;
    const spd = Math.hypot(vx, vz); vSp[nV] = spd;
    vSide[nV] = spd > 2 && surfaceAt(v.pos.x, v.pos.z) !== 'road' ? 1 : 0;
    nV++;
  }
}

/** Ped vs vehicles: contact (push or hit), danger (dive / flee). */
function vehicleCheck(p) {
  const pr = p.r;
  for (let k = 0; k < nV; k++) {
    const v = nearV[k], dx = p.x - vX[k], dz = p.z - vZ[k], sp = vSp[k];
    const reach = (v.halfL || 2.3) + 2.5 + sp * 1.4;
    if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
    const fx = vFx[k], fz = vFz[k], lx = fz, lz = -fx;
    const lon = dx * fx + dz * fz, lat = dx * lx + dz * lz;
    const hl = (v.halfL || 2.2) + pr, hw = (v.halfW || 0.85) + pr;
    if (Math.abs(lon) < hl && Math.abs(lat) < hw) {
      const penL = hl - Math.abs(lon), penW = hw - Math.abs(lat);
      let nx, nz, pen;
      if (penL < penW) { const sg = lon >= 0 ? 1 : -1; nx = fx * sg; nz = fz * sg; pen = penL; }
      else { const sg = lat >= 0 ? 1 : -1; nx = lx * sg; nz = lz * sg; pen = penW; }
      const closing = (vVx[k] - p.vx) * nx + (vVz[k] - p.vz) * nz;
      if (closing > 2.5 && p.hitCD <= 0) {
        if (p.state === 'down') { // run into a body that is already down: shove it, no new event
          p.vx = vVx[k] * 0.3 + nx * 1.0; p.vz = vVz[k] * 0.3 + nz * 1.0; p.vy = Math.max(p.vy, 0.6); p.tw += Math.min(2, closing * 0.15); p.hitCD = 0.8;
          const bs = Math.hypot(p.vx, p.vz); if (bs > 4) { p.vx *= 4 / bs; p.vz *= 4 / bs; }   // round 3.1: was ×0.7 + 1.5, lift 1.2, twist closing·0.4
        } else if (p.arch === 'kid') { // children are never hurt: thrown clear to the side, they run
          p.x += nx * (pen + 0.25); p.z += nz * (pen + 0.25); kidDodge(p, nx, nz); p.hitCD = 0.8;
        } else {
          carHit(p, vVx[k] * 0.85 + nx * (1.2 + closing * 0.25), vVz[k] * 0.85 + nz * (1.2 + closing * 0.25), closing, v);
        }
        return;
      }
      p.x += nx * pen; p.z += nz * pen;
      const vn = p.vx * nx + p.vz * nz; if (vn < 0) { p.vx -= vn * nx; p.vz -= vn * nz; }
      if (sp > 0.8 && p.state !== 'down' && p.state !== 'flee' && p.state !== 'getup') { p.startleT = 0.45; startFlee(p, vX[k], vZ[k], 3, 3.8); }
      continue;
    }
    if (p.state === 'down' || p.state === 'getup' || p.diveT > 0) continue;
    // a car brushing past: flinch and step back away from it, and look at it
    if (sp > 3 && p.flinchCD <= 0 && p.state !== 'flee' && Math.abs(lat) - hw < 0.75 && Math.abs(lon) - hl < 0.4) {
      const sg = lat >= 0 ? 1 : -1;
      p.vx += lx * sg * 1.7; p.vz += lz * sg * 1.7; p.startleT = Math.max(p.startleT, 0.28);
      p.flinchCD = 2.5; p.lookT = 1.6; p.lookX = vX[k]; p.lookZ = vZ[k];
    }
    // a fast car (≥ 55 km/h) passing close: a bigger flinch, a step back from the kerb, eyes on it
    if (sp > 15 && p.flinchCD <= 0 && p.state !== 'flee' && Math.abs(lat) - hw < 1.2 + sp * 0.035 && Math.abs(lon) - hl < 2 + sp * 0.04) {
      const sg = lat >= 0 ? 1 : -1, kf = clamp((sp - 12) / 30, 0.35, 1);
      if (p.pose !== 'sit') { p.vx += lx * sg * (1.4 + 2.2 * kf); p.vz += lz * sg * (1.4 + 2.2 * kf); }
      p.startleT = Math.max(p.startleT, 0.3 + 0.15 * kf); p.flinchCD = 2.2; p.lookT = 1.8; p.lookX = vX[k]; p.lookZ = vZ[k];
      if (p.state === 'wait' || p.state === 'stand') p.hold = G.time + 1.2;
    }
    if (sp > 4.5) { // bearing down?
      const mx = vVx[k] / sp, mz = vVz[k] / sp;
      const lonM = dx * mx + dz * mz, latM = dx * mz - dz * mx;
      const gap = lonM - (v.halfL || 2.2);
      if (lonM > 0 && Math.abs(latM) < (v.halfW || 0.85) + 0.95 && gap / sp < 1.05) {
        const sg = latM >= 0 ? 1 : -1;
        if (p.state === 'fight') endFight(p, false);
        if (p.state !== 'flee') { p.fRe = 0; p.react = 0; p.calmD = 20; p.thP = false; p.lbT = 1.5; }
        unhook(p); p.cr = 0;
        p.state = 'flee'; p.fromX = vX[k]; p.fromZ = vZ[k]; p.thX = vX[k]; p.thZ = vZ[k]; p.fleeT = 4 + Math.random() * 3; p.spd = 5;
        p.diveT = 0.55; p.dvx = mz * sg; p.dvz = -mx * sg; p.startleT = 0.3; p.xn = null;
        continue;
      }
    }
    if (vSide[k] && p.state !== 'flee' && dx * dx + dz * dz < 144) startFlee(p, vX[k], vZ[k], 5 + Math.random() * 3, 4.8);
  }
}

/** Is a fast car (> 13 m/s) going to pass close to (x,z) within ~3.4 s? (kerb hold, even on a walk signal) */
function fastCarNear(x, z) {
  for (let k = 0; k < nV; k++) {
    const sp = vSp[k]; if (sp < 13) continue;
    const dx = x - vX[k], dz = z - vZ[k], mx = vVx[k] / sp, mz = vVz[k] / sp;
    const along = dx * mx + dz * mz; if (along < -3) continue;
    const lat = Math.abs(dx * mz - dz * mx); if (lat > 12) continue;
    if (along / sp < 3.4) return true;
  }
  return false;
}
const _st = { x: 0, z: 0 };
/** Separation + oncoming sidestep (keep left) + player avoidance. Writes _st. */
function steer(p, k, fx, fz) {
  let sx = 0, sz = 0;
  const a = G.peds, cx = Math.floor(p.x / HC), cz = Math.floor(p.z / HC);
  const myR = p.umbR < umbFrac ? 0.46 : 0.3;
  for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
    for (let j = hHead[hkey(cx + ox, cz + oz)]; j >= 0; j = hNext[j]) {
      if (j === k) continue;
      const q = a[j]; if (q === p.lead || q.lead === p || (p.lead && q.lead === p.lead)) continue;
      const dx = p.x - q.x, dz = p.z - q.z, d2 = dx * dx + dz * dz;
      if (d2 > 6.5 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const qr = q.state === 'down' ? 0.7 : (q.umbR < umbFrac ? 0.46 : 0.3);
      const want = myR + qr + 0.12;
      if (d < want) { const f = (want - d) / want * 2.6; sx += dx / d * f; sz += dz / d * f; }
      // oncoming: someone ahead walking toward us → sidestep left
      const ahead = -(dx * fx + dz * fz);
      if (ahead > 0 && ahead < 2.4 && (q.vx * fx + q.vz * fz) < -0.3) {
        const latq = -(dx * fz - dz * fx); // >0: q is to our left
        if (Math.abs(latq) < 0.8) { const f = (1 - ahead / 2.4) * 0.9; sx += fz * f * (latq > 0 ? -0.4 : 1); sz += -fx * f * (latq > 0 ? -0.4 : 1); }
      }
    }
  }
  const pl = G.player;
  if (pl && pl.pos && !pl.inVehicle) {
    const dx = p.x - pl.pos.x, dz = p.z - pl.pos.z, d2 = dx * dx + dz * dz;
    if (d2 < 2.6 && d2 > 1e-6) {
      const d = Math.sqrt(d2), f = p.state === 'fight' ? Math.max(0, 0.9 - d) * 3 : (1.6 - d) * 1.6; sx += dx / d * f; sz += dz / d * f;
      if (d < 0.62) { p.x += dx / d * (0.62 - d) * 0.6; p.z += dz / d * (0.62 - d) * 0.6; }
    }
  }
  if (losOn) { // someone standing between the camera and the player sidesteps
    const rx = p.x - losX, rz = p.z - losZ, t = rx * losDx + rz * losDz;
    if (t > -0.3 && t < losL - 0.6) {
      const lat = rx * losDz - rz * losDx, al = Math.abs(lat);
      if (al < 0.85) { const f = (0.85 - al) * 3.2, sg = lat >= 0 ? 1 : -1; sx += losDz * sg * f; sz += -losDx * sg * f; }
    }
  }
  _st.x = sx; _st.z = sz;
}

/** v3 flee direction: away from the threat, probing 8 directions 5 m ahead for walls (segmentHit, like the people's own
 *  collision height), keeping roughly the old heading and preferring the pavement. Writes p.fdx, p.fdz. */
const FLEE_A = [0, 0.785, -0.785, 1.571, -1.571, 2.356, -2.356, 3.1416];
function planFlee(p) {
  let ax = p.x - p.thX, az = p.z - p.thZ; const al = Math.hypot(ax, az);
  if (al < 1e-3) { ax = p.fdx; az = p.fdz; } else { ax /= al; az /= al; }
  const base = Math.atan2(ax, az), onRoad = surfaceAt(p.x, p.z) === 'road';
  let best = -1e9, bx = ax, bz = az;
  for (let i = 0; i < 8; i++) {
    const a = base + FLEE_A[i], dx = Math.sin(a), dz = Math.cos(a);
    let sc = dx * ax + dz * az + 0.35 * (dx * p.fdx + dz * p.fdz);
    if (sc + 0.4 < best) continue;   // cannot win even with a clear path
    const ex = p.x + dx * 5, ez = p.z + dz * 5;
    if (ex < BOUND.x0 + 2 || ex > BOUND.x1 - 2 || ez < BOUND.z0 + 2 || ez > BOUND.z1 - 2) sc -= 3;
    const t = segmentHit(p.x, p.z, ex, ez, 0.4);
    if (t < 1) sc -= (1 - t) * 2.4 + (t < 0.2 ? 1 : 0);
    if (!onRoad && surfaceAt(ex, ez) === 'road') sc -= 0.25;
    if (sc > best) { best = sc; bx = dx; bz = dz; }
  }
  p.fdx = bx; p.fdz = bz;
}
let umbFrac = 0;
const POSE_LEAN = { lean: -0.06, sit: 0.05, counter: 0.05, talk: 0, phone: 0.02, stand: 0 };
function updatePed(p, k, dt, near) {
  if (p.hitCD > 0) p.hitCD -= dt;
  if (p.startleT > 0) p.startleT -= dt;
  const st = p.state;
  if (st === 'down') { updateDown(p, dt); return; }
  if (st === 'getup') {
    p.t += dt; const kk = smoothstep(0, 1.3, p.t);
    p.ta = p.ta0 * (1 - kk); p.hy = floorH(p);
    if (p.t >= 1.35) {
      p.ta = 0; p.state = 'walk'; p.fleeT = 0; p.down = false;
      if (p.ko) { // v3: up after a knock-out: dazed for a few seconds, then walks off
        p.ko = false; p.hp = Math.max(p.hp, p.hpMax * 0.35); p.state = 'dazed'; p.t = 3 + Math.random() * 2.5;
        p.thX = p.fromX; p.thZ = p.fromZ; p.fRe = 0; p.limp = true;
      } else if (p.fightAfter && p.hp > p.hpMax * 0.4 && G.player && !G.player.inVehicle) startFight(p);
      else startFlee(p, p.fromX, p.fromZ, 6 + Math.random() * 4, p.limp ? 2.0 : 4.2);
    }
    return;
  }
  let tx = p.x, tz = p.z, want = 0, faceTo = null;
  if (st === 'walk' && p.lead) { // walking with someone: keep beside them at their pace
    const L = p.lead, ls = L.state;
    if (!L.alive || L.lead || (ls !== 'walk' && ls !== 'cross' && ls !== 'wait' && ls !== 'stand')) { p.lead = null; p.leg = 0; attach(p); }
    else {
      const cy = Math.cos(L.yaw), sy = Math.sin(L.yaw);
      tx = L.x + cy * p.side + sy * p.back; tz = L.z - sy * p.side + cy * p.back;
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), ls2 = Math.hypot(L.vx, L.vz);
      want = d < 0.12 && ls2 < 0.2 ? 0 : clamp(ls2 + d * 1.6, 0, 3.2);
      if (ls2 < 0.2) faceTo = L.state === 'wait' ? L.faceYaw : L.yaw;
      if (d > 7) { p.lead = null; p.leg = 0; attach(p); }
    }
  }
  if (!(st === 'walk' && p.lead)) switch (st) {
    case 'walk': {
      if (p.turnD > 0 && p.leg === 0 && Math.abs(p.x - SCRAMBLE.x) + Math.abs(p.z - SCRAMBLE.z) > p.turnD + 18) {
        p.turnD = 0; p.corner = (p.corner - p.dir + 4) & 3; p.dir = -p.dir; setTarget(p);
      }
      tx = p.tx; tz = p.tz;
      want = p.spd * (umbFrac > 0.5 ? 1.06 : 1) * (p.phone && p.aU < 0.5 ? 0.88 : 1);
      const dx = tx - p.x, dz = tz - p.z, d2 = dx * dx + dz * dz;
      if (d2 < (p.leg === 1 ? 0.3 : 0.55)) {
        if (p.leg === 0) onCorner(p);
        else if (p.leg === 2) setTarget(p);
        else { // reached the kerb: go now or queue
          const g = sigGo(p.xn, p.xaxis), rem = p.xn ? signalRemaining(p.xn, G.time) : 99;
          const need = Math.hypot(p.xbx - p.xax, p.xbz - p.xaz) / Math.max(1, p.base) * 0.55;
          if (g === 2 && rem > need && !(nV && fastCarNear(p.x, p.z))) { p.state = 'cross'; }
          else { p.state = 'wait'; p.t = 0; }
        }
      }
      if (p.state === 'walk') { tx = p.tx; tz = p.tz; } else { tx = p.x; tz = p.z; want = 0; }
      break;
    }
    case 'wait': {
      faceTo = p.faceYaw; tx = p.wx; tz = p.wz;
      const dx = tx - p.x, dz = tz - p.z; want = dx * dx + dz * dz > 0.25 ? 0.7 : 0;
      const g = sigGo(p.xn, p.xaxis);
      // a fast car coming: hold back at the kerb even on a walk signal
      if (g && nV && (frameN + p.id) % 4 === 0 && fastCarNear(p.x, p.z)) p.hold = G.time + 0.6;
      if (G.time < p.hold) p.t = Math.min(p.t, p.wDelay * 0.5);
      else if (g === 2) { p.t += dt; if (p.t > p.wDelay) { p.state = 'cross'; p.spd = p.base * (1.02 + Math.random() * 0.12); } }
      else if (g === 1 && p.rush && signalRemaining(p.xn, G.time) > 3) { p.state = 'cross'; p.spd = p.base * 1.6; }
      else p.t = 0;
      break;
    }
    case 'cross': {
      tx = p.xbx; tz = p.xbz;
      const g = sigGo(p.xn, p.xaxis);
      want = g === 2 ? Math.max(p.spd, p.base) : g === 1 ? p.base * 1.55 : Math.max(p.base * 2, 2.7);
      const dx = tx - p.x, dz = tz - p.z;
      if (dx * dx + dz * dz < 0.6) { finishCross(p); tx = p.tx; tz = p.tz; want = p.spd; }
      break;
    }
    case 'stand': {
      faceTo = p.faceYaw; p.t -= dt;
      if (p.anchor) { tx = p.ax; tz = p.az; const dx = tx - p.x, dz = tz - p.z; want = dx * dx + dz * dz > 0.04 ? 0.8 : 0; }
      if (p.talkTo) { // talking: face the other one, glance at them
        const q = p.talkTo;
        if (!q.alive || q.state !== 'stand' || q.talkTo !== p) { p.talkTo = null; p.pose = ''; }
        else { faceTo = Math.atan2(q.x - p.x, q.z - p.z); p.lookT = 0.3; p.lookX = q.x; p.lookZ = q.z; }
      }
      if (p.lead && p.lead.state !== 'stand') { // the one we were talking to walks off: go with them
        p.role = ''; p.pose = ''; p.talkTo = null; p.state = 'walk'; p.leg = 3; p.side = 0.68; p.back = 0; p.t = 0;
      } else if (p.t <= 0) { p.role = ''; p.pose = ''; p.talkTo = null; p.phone = Math.random() < 0.2; p.yaw = p.faceYaw + Math.PI * (Math.random() < 0.5 ? 0.5 : -0.5); attach(p); }
      break;
    }
    case 'wave': {
      const pl = G.player;
      if (pl && pl.pos) faceTo = Math.atan2(pl.pos.x - p.x, pl.pos.z - p.z); else faceTo = p.faceYaw;
      p.wavePh += dt;
      break;
    }
    case 'stagger': {
      p.t -= dt;
      p.vx = damp(p.vx, 0, 3, dt); p.vz = damp(p.vz, 0, 3, dt);
      p.x += p.vx * dt; p.z += p.vz * dt;
      resolveCircle(p, p.r, 0.4);
      p.gy = damp(p.gy, groundY(p.x, p.z), 18, dt);
      if (p.t <= 0) {
        p.state = 'walk';
        if ((p.fightAfter || p.hostile) && p.hp > p.hpMax * 0.4 && G.player && !G.player.inVehicle) startFight(p);
        else { p.hostile = false; p.fightAfter = false; panic(p, p.fromX, p.fromZ, 3, true); p.react = 0; }
      }
      return;
    }
    case 'flee': {
      p.fleeT -= dt;
      if (p.diveT > 0) {
        p.diveT -= dt; const dv = 5.6;
        p.vx = damp(p.vx, p.dvx * dv, 14, dt); p.vz = damp(p.vz, p.dvz * dv, 14, dt);
        p.x += p.vx * dt; p.z += p.vz * dt; resolveCircle(p, p.r, 0.4);
        p.yaw = dampAngle(p.yaw, Math.atan2(p.dvx, p.dvz), 10, dt);
        p.gy = damp(p.gy, groundY(p.x, p.z), 18, dt);
        return;
      }
      if (p.react > 0) { // v3: a beat of shock first: turn toward it
        p.react -= dt; faceTo = Math.atan2(p.thX - p.x, p.thZ - p.z); want = 0; p.fleeT += dt; break;
      }
      const pl = G.player;
      if (p.thP && pl && pl.pos && !pl.inVehicle) { p.thX = pl.pos.x; p.thZ = pl.pos.z; }
      p.fRe -= dt; if (p.fRe <= 0) { planFlee(p); p.fRe = 0.32 + Math.random() * 0.22; }
      tx = p.x + p.fdx * 6; tz = p.z + p.fdz * 6;
      const tdx = p.x - p.thX, tdz = p.z - p.thZ, td2 = tdx * tdx + tdz * tdz;
      if (td2 > p.calmD * p.calmD && p.fleeT > 2) p.fleeT = 2;             // far enough: calm down
      want = p.fleeT < 2 ? Math.min(p.spd, 1.3 + 0.5 * p.fleeT) : p.spd * (td2 > 400 ? 0.85 : 1);
      p.lbT -= dt; // look back over the shoulder now and then
      if (p.lbT <= 0 && p.fleeT > 2) { p.lbT = 1.8 + Math.random() * 2.4; p.lookT = 0.55 + Math.random() * 0.3; p.lookX = p.thX; p.lookZ = p.thZ; }
      if (p.fleeT <= 0) { p.limp = p.limp && Math.random() < 0.7; p.spd = p.limp ? p.base * 0.6 : p.base; p.thP = false; attach(p); }
      break;
    }
    case 'cower': { // v3: crouched, hands over the head, turned away; then off at a run
      p.t -= dt; want = 0; faceTo = Math.atan2(p.x - p.thX, p.z - p.thZ);
      if (p.t <= 0) { p.state = 'walk'; panic(p, p.thX, p.thZ, 10, p.thP); p.react = 0; }
      break;
    }
    case 'call': { // v3: phones it in, watching from a distance; leaves if he comes close
      p.t -= dt; want = 0; faceTo = Math.atan2(p.thX - p.x, p.thZ - p.z); p.phone = true;
      const pl = G.player;
      if (pl && pl.pos && !pl.inVehicle && (pl.pos.x - p.x) ** 2 + (pl.pos.z - p.z) ** 2 < 49) { p.state = 'walk'; p.phone = false; panic(p, pl.pos.x, pl.pos.z, 5, true); p.react = 0; }
      else if (p.t <= 0) { p.phone = Math.random() < 0.5; p.yaw += Math.PI * 0.6; attach(p); }
      break;
    }
    case 'dazed': { // v3: just got up: slow, unsteady steps away
      p.t -= dt;
      p.fRe -= dt; if (p.fRe <= 0) { planFlee(p); p.fRe = 0.6; }
      tx = p.x + p.fdx * 4; tz = p.z + p.fdz * 4; want = 0.55 + 0.25 * Math.sin(G.time * 1.9 + p.id);
      if (p.t <= 0) { p.spd = p.base * 0.75; attach(p); }
      break;
    }
    case 'fight': { // v3: squares up to the player, closes in, punches
      const pl = G.player;
      p.fightT -= dt;
      if (!pl || !pl.pos || pl.inVehicle || pl.dead || G.modal || (pl.state && pl.state !== 'foot') || p.fightT <= 0) { endFight(p, false); break; }
      const dx = pl.pos.x - p.x, dz = pl.pos.z - p.z, d = Math.hypot(dx, dz);
      if (d > 24 || Math.abs((pl.pos.y || 0) - p.gy) > 2) { endFight(p, false); break; }
      faceTo = Math.atan2(dx, dz); p.lookT = 0.3; p.lookX = pl.pos.x; p.lookZ = pl.pos.z;
      if (p.punchT > 0) {
        p.punchT -= dt; want = 0;
        if (!p.punchHit && p.punchT < 0.2) {
          p.punchHit = true;
          let ang = Math.atan2(dx, dz) - p.yaw; ang = ((ang + Math.PI) % TAU + TAU) % TAU - Math.PI;
          if (d < 1.4 && Math.abs(ang) < 0.9 && !pl.airborne) { try { player.damage?.(8, 'ped'); } catch (e) { console.error('[peds.fight]', e); } }
        }
      } else {
        p.punchCD -= dt;
        if (d > 1.05) { tx = pl.pos.x; tz = pl.pos.z; want = d > 4 ? 3.6 : 1.5; }
        else { want = 0; }
        if (d < 1.3 && p.punchCD <= 0) { p.punchT = 0.48; p.punchHit = false; p.punchCD = 0.9 + Math.random() * 0.9; }
      }
      break;
    }
  }
  // steering
  let dx = tx - p.x, dz = tz - p.z; const dl = Math.hypot(dx, dz);
  let fx = 0, fz = 0;
  if (dl > 0.05 && want > 0) { fx = dx / dl; fz = dz / dl; }
  if (p.state === 'walk' && p.leg === 0) { // gentle wander
    p.wandT -= dt; if (p.wandT <= 0) { p.wandT = 2 + Math.random() * 4; p.wand = (Math.random() - 0.5) * 0.5; }
  } else p.wand = damp(p.wand, 0, 2, dt);
  let dvx = fx * want + fz * p.wand * want * 0.3, dvz = fz * want - fx * p.wand * want * 0.3;
  if (near && p.pose !== 'sit') { steer(p, k, fx || Math.sin(p.yaw), fz || Math.cos(p.yaw)); dvx += _st.x; dvz += _st.z; }
  if (p.limp && want > 0) { const lk = 0.75 + 0.25 * Math.sin(p.phase * 2); dvx *= lk; dvz *= lk; }
  const acc = p.state === 'flee' ? 8 : 5;
  p.vx = damp(p.vx, dvx, acc, dt); p.vz = damp(p.vz, dvz, acc, dt);
  const vmax = Math.max(want * 1.25, 1.2);
  const vl = Math.hypot(p.vx, p.vz); if (vl > vmax) { p.vx *= vmax / vl; p.vz *= vmax / vl; }
  p.x += p.vx * dt; p.z += p.vz * dt;
  if (p.pose === 'sit' && p.anchor && st === 'stand') { p.x = p.ax; p.z = p.az; p.vx = p.vz = 0; }
  // clear bubbles: people step out of the way (wait spots inside a bubble move to its edge)
  if (st !== 'stagger' && st !== 'wave' && p.pose !== 'sit' && (bubSR > 0 || bubPR > 0)) {
    if (st === 'wait') pushOut(p, 'wx', 'wz', 1);
    if (st !== 'flee') pushOut(p, 'x', 'z', Math.min(1, dt * 5));
  }
  // stay on the sidewalk unless crossing or fleeing
  const s2 = p.state;
  if (((s2 === 'walk' && p.leg !== 2 && !p.lead) || s2 === 'wait' || s2 === 'stand') && !p.anchor) {
    const b = BLOCKS[p.blk];
    p.x = clamp(p.x, b.x0 + 0.3, b.x1 - 0.3); p.z = clamp(p.z, b.z0 + 0.3, b.z1 - 0.3);
  }
  if (near || (frameN + p.id) % 3 === 0) {
    const res = resolveCircle(p, p.r, 0.4);
    if (res.hit && s2 === 'flee') { // slide along walls instead of pressing into them
      const vn = p.vx * res.nx + p.vz * res.nz; if (vn < 0) { p.vx -= vn * res.nx; p.vz -= vn * res.nz; }
    }
  }
  // facing
  const sp = Math.hypot(p.vx, p.vz);
  if (faceTo !== null && sp < 0.5) p.yaw = dampAngle(p.yaw, faceTo, 4, dt);
  else if (sp > 0.15) p.yaw = dampAngle(p.yaw, Math.atan2(p.vx, p.vz), sp > 3 ? 9 : 6, dt);
  p.gy = damp(p.gy, groundY(p.x, p.z), 16, dt);
  // stuck watchdog
  if ((s2 === 'walk' || s2 === 'cross') && want > 0.5 && !p.lead) {
    p.stuckT += dt;
    if (p.stuckT > 2.5) {
      const moved = Math.hypot(p.x - p.px, p.z - p.pz);
      if (moved < 0.8) {
        p.stuckN++; p.lane = p.lane > 0.5 ? 0.15 + Math.random() * 0.2 : 0.65 + Math.random() * 0.2;
        p.wand = (Math.random() - 0.5) * 2;
        if (s2 === 'walk' && p.leg === 0) setTarget(p);
        if (p.stuckN > 3 && !visibleAt(p.x, p.z)) { p.stuckN = 99; }
      } else p.stuckN = 0;
      p.stuckT = 0; p.px = p.x; p.pz = p.z;
    }
  }
}
function floorH(p) { const lie = 0.13 * p.s; return lie + (p.pivot - lie) * Math.abs(Math.cos(p.ta)); }
function updateDown(p, dt) {
  p.downT += dt;
  p.vy -= 9.8 * dt; p.hy += p.vy * dt;
  const fl = floorH(p);
  let grounded = false;
  if (p.hy <= fl) { p.hy = fl; grounded = true; p.vy = p.vy < -3 ? -p.vy * 0.15 : 0; }   // round 3.1: bounce was −2.2 → ×0.28
  if (grounded) {
    const f = Math.exp(-6.5 * dt); p.vx *= f; p.vz *= f;   // round 3.1: was −5
    p.tw *= Math.exp(-3.2 * dt);
    if (Math.abs(p.tw) < 1.4) {
      const tgt = Math.round((p.ta - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
      p.ta = damp(p.ta, tgt, 5, dt); p.tw *= Math.exp(-6 * dt);
    }
  } else { const f = Math.exp(-0.3 * dt); p.vx *= f; p.vz *= f; }
  p.ta += p.tw * dt;
  const ox = p.x, oz = p.z;
  p.x += p.vx * dt; p.z += p.vz * dt;
  const res = resolveCircle(p, 0.3, 0.4);
  if (res.hit) { const vn = p.vx * res.nx + p.vz * res.nz; if (vn < 0) { p.vx -= 1.4 * vn * res.nx; p.vz -= 1.4 * vn * res.nz; } }
  // v3: the circle above only holds the hips; keep the head and feet out of walls and shelves too. The body lies along
  // (−taz, tax) (head at +, feet at −, scaled by sin ta): slide away from the blocked end; both ends blocked early in
  // the fall (a narrow aisle) → turn the fall a quarter so it lies along the gap.
  const sn = Math.sin(p.ta) * p.s;
  if (sn * sn > 0.09 && p.downT < 3) {   // only while settling (no creeping or jitter in a tight corner later)
    const ux = -p.taz, uz = p.tax;
    const bh = isBlocked(p.x + ux * 0.75 * sn, p.z + uz * 0.75 * sn, 0.12, 0.4);
    const bf = isBlocked(p.x - ux * 0.8 * sn, p.z - uz * 0.8 * sn, 0.12, 0.4);
    if (bh !== bf) {
      const k = (bh ? -1 : 1) * Math.sign(sn) * Math.min(0.08, 3 * dt), nx = p.x + ux * k, nz = p.z + uz * k;
      if (!isBlocked(nx, nz, 0.3, 0.4)) { p.x = nx; p.z = nz; const vn = p.vx * ux + p.vz * uz; if (vn * k < 0) { p.vx -= vn * ux; p.vz -= vn * uz; } }
    } else if (bh && p.downT < 1 && !p.turned) { p.turned = true; const t = p.tax; p.tax = -p.taz; p.taz = t; }
  }
  // a kerb stops a body sliding along the road (it rides up only when thrown fast or through the air)
  const ng = groundY(p.x, p.z);
  if (ng - p.gy > 0.08 && grounded && p.vx * p.vx + p.vz * p.vz < 16) {
    p.x = ox; p.z = oz; p.vx *= -0.25; p.vz *= -0.25; p.tw *= 0.5;
  } else p.gy = damp(p.gy, ng, 20, dt);
  if (!p.hard && p.downT > p.getupAt && grounded) {
    let a = p.ta % TAU; if (a > Math.PI) a -= TAU; if (a < -Math.PI) a += TAU;
    p.ta = a; p.ta0 = a; p.state = 'getup'; p.t = 0; p.vx = p.vz = 0; p.alive = true;
  }
}

export function update(dt) {
  if (!ready || !G.camera) return;
  frameN++;
  const cam = G.camera;
  camX = cam.position.x; camZ = cam.position.z;
  const pl = G.player;
  if (G.mode !== 'title' && pl && pl.pos) { focusX = pl.pos.x; focusZ = pl.pos.z; }
  else { focusX = camX; focusZ = camZ; }
  cam.updateMatrixWorld();
  _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); frustum.setFromProjectionMatrix(_pm);
  const rain = G.env ? G.env.rain || 0 : 0;
  umbFrac = smoothstep(0.22, 0.5, rain) * 0.93;
  liftU.value = 0.025 + 0.04 * (G.env ? G.env.night : 1);
  // bubbles + sight line
  const onFoot = G.mode !== 'title' && pl && pl.pos && !pl.inVehicle;
  const early = G.time - startT < 30;
  bubSR = (G.mode === 'title' || (early && pl && pl.pos && Math.hypot(pl.pos.x - bubSX, pl.pos.z - bubSZ) < 40)) ? 2.5 : 0;
  if (onFoot) { // wide bubble only while he is still at the opening spot; afterwards just personal space
    bubPX = pl.pos.x; bubPZ = pl.pos.z;
    bubPR = early && (pl.pos.x - bubSX) ** 2 + (pl.pos.z - bubSZ) ** 2 < 36 ? 2.5 : 0.75;
  } else bubPR = 0;
  losOn = false;
  if (onFoot) {
    const dx = pl.pos.x - camX, dz = pl.pos.z - camZ, l = Math.hypot(dx, dz);
    if (l > 0.5 && l < 12) { losOn = true; losX = camX; losZ = camZ; losL = l; losDx = dx / l; losDz = dz / l; }
  }

  // despawn / cleanup
  const a = G.peds;
  for (let k = a.length - 1; k >= 0; k--) {
    const p = a[k]; const dx = p.x - focusX, dz = p.z - focusZ; p.dist2 = dx * dx + dz * dz;
    const lim = p.role === 'passenger' ? 320 : DESPAWN_R;
    let kill = p.dist2 > lim * lim || p.stuckN === 99 || p.x < BOUND.x0 - 6 || p.x > BOUND.x1 + 6 || p.z < BOUND.z0 - 6 || p.z > BOUND.z1 + 6;
    if (p.dead) { // v3: a body lies still ~25 s, fades out (dither), then the slot is recycled
      p.fade = p.state === 'down' ? smoothstep(25, 27.5, p.downT) : 1;
      if (p.fade >= 1 || p.downT > 27.6) kill = true;
    } else if (p.state === 'down' && p.hard && p.downT > 60) kill = true;
    if (kill) releasePed(p);
  }
  if (frameN % 20 === 7) findBodies();
  // spawn
  const target = Math.min(MAXP - 12, Math.round(BASE_COUNT * densityK()));
  const nearScr = Math.hypot(focusX - SCRAMBLE.x, focusZ - SCRAMBLE.z) < 110;
  let nScr = 0;
  for (let k = 0; k < a.length; k++) { const p = a[k]; if (Math.abs(p.x - SCRAMBLE.x) < 55 && Math.abs(p.z - SCRAMBLE.z) < 55) nScr++; }
  const quota = nearScr ? Math.round(target * 0.62) : 0;
  for (let n = 0; n < 4 && G.peds.length < target; n++) {
    if (nScr < quota) { if ((Math.random() < 0.45 ? spawnQueue(false) : spawnCore())) nScr++; }
    else spawnRandom(false);
  }
  // keep the scramble busy: recycle a far, unseen ped into the scramble blocks
  if (nScr < quota && G.peds.length >= target && frameN % 4 === 0) {
    let far = null;
    for (let k = 0; k < a.length; k++) { const p = a[k]; if (p.role === '' && p.state === 'walk' && p.dist2 > 70 * 70 && !visibleAt(p.x, p.z)) { far = p; break; } }
    if (far) { releasePed(far); if (Math.random() < 0.45) spawnQueue(false); else spawnCore(); }
  }
  if (frameN % 15 === 0) updateLifeSpots();
  updateStatics(dt);
  if (dt <= 0) { render(); return; }
  gatherVehicles();
  buildHash();
  for (let k = 0; k < a.length; k++) {
    const p = a[k];
    const near = p.dist2 < ANIM_FAR2;
    if (p.state !== 'down' || p.hitCD <= 0) if (near && nV) vehicleCheck(p);
    if (p.state === 'gone') continue;
    updatePed(p, k, dt, near);
    // walk cycle phase
    const sp = Math.hypot(p.vx, p.vz);
    // step length grows with speed (≈0.7 m at a 1.4 m/s walk, ≈1.2 m at a 4 m/s run) so feet do not skate
    const step = p.h * (0.15 + 0.19 * Math.min(sp, 1.6)) + 0.2 * Math.max(0, Math.min(sp, 6) - 1.6);
    p.stride = step;
    p.phase = (p.phase + dt * Math.PI * sp / step) % TAU;
    p.shiftPh += dt * (p.state === 'wait' || p.state === 'stand' ? 0.9 : 0.3);
    // smoothed accessory poses
    const s3 = p.state, busy = s3 === 'down' || s3 === 'getup' || s3 === 'stagger' || s3 === 'wave' || s3 === 'cower' || s3 === 'fight' || s3 === 'dazed';
    const umbOn = p.umbR < umbFrac && p.pose !== 'sit' && !busy && !(s3 === 'flee' && p.spd > 4) && s3 !== 'call' ? 1 : 0;
    const phOn = p.phone && s3 !== 'flee' && !busy ? 1 : 0;
    // v3 pose blends: crouch (cower), fight stance, directional stagger roll
    p.cr = damp(p.cr, s3 === 'cower' ? 1 : 0, s3 === 'cower' ? 7 : 3, dt);
    p.fs = damp(p.fs, s3 === 'fight' || (s3 === 'stagger' && p.hostile) ? 1 : 0, 6, dt);
    if (p.punchT > 0 && s3 !== 'fight') p.punchT = 0;
    p.aU = damp(p.aU, umbOn, 6, dt); p.aP = damp(p.aP, phOn, 5, dt);
    if (p.flinchCD > 0) p.flinchCD -= dt;
    let hlT = 0;
    if (p.lookT > 0) {
      p.lookT -= dt;
      if (p.state !== 'down' && p.state !== 'getup') {
        let ang = Math.atan2(p.lookX - p.x, p.lookZ - p.z) - p.yaw;
        ang = ((ang + Math.PI) % TAU + TAU) % TAU - Math.PI; hlT = clamp(ang, -1.1, 1.1);
      }
    }
    p.hL = damp(p.hL, hlT, 7, dt);
    const stk = p.state === 'stagger' ? clamp(p.t / Math.max(0.1, p.stT), 0, 1) : 0;
    const leanT = p.state === 'flee' ? (p.diveT > 0 ? 0.55 : p.react > 0 ? -0.05 : Math.min(0.2, sp * 0.035)) : p.state === 'stagger' ? 0.17 * p.sbz * stk - 0.03
      : p.state === 'stand' && p.pose ? POSE_LEAN[p.pose] || 0 : p.state === 'dazed' ? 0.08 : sp * 0.02;
    p.lean = damp(p.lean, leanT, p.state === 'stagger' ? 14 : 8, dt);
    const rollT = p.state === 'stagger' ? -0.28 * p.sbx * stk : p.state === 'dazed' ? 0.07 * Math.sin(G.time * 1.7 + p.id) : 0;
    p.roll = damp(p.roll, rollT, p.state === 'stagger' ? 14 : 5, dt);
  }
  render();
}

// ───────────────────────── rendering ─────────────────────────
function local(parent, ox, oy, oz, rx, ry, rz, out) {
  _e.set(rx, ry, rz, 'XYZ'); _m0.makeRotationFromEuler(_e);
  const e = _m0.elements; e[12] = ox; e[13] = oy; e[14] = oz;
  return out.multiplyMatrices(parent, _m0);
}
const _mS = new THREE.Matrix4(), _hand = new THREE.Vector3();
/** put() a copy of m moved down ty along its y axis and scaled (far-LOD unit limbs). */
function putS(k, m, ty, sx, sy, sz, c) {
  _mS.copy(m); const e = _mS.elements;
  e[12] += e[4] * ty; e[13] += e[5] * ty; e[14] += e[6] * ty;
  _mS.scale(_v.set(sx, sy, sz)); put(k, _mS, c);
}
function put(k, m, c) {
  const i = cnt[k]++;
  M[k].set(m.elements, i * 16);
  const ca = C[k], j = i * 3; ca[j] = c.r; ca[j + 1] = c.g; ca[j + 2] = c.b;
  F[k][i] = curFade;
}

const UMB_UA = -0.1, UMB_AB = -0.05, UMB_TW = 0.5, UMB_EL = -1.9, UMB_TILT = -0.3, UMB_ROLL = 0.2;
function putArm(far, m, p) { if (far) putS(FLIMB, m, 0, 0.05, 0.28, 0.05, p.cArm); else put(UARM, m, p.cArm); }
function putFore(far, m, p) {
  if (far) { putS(FLIMB, m, 0, 0.04, 0.255, 0.04, p.cArm); putS(FLIMB, m, -0.245, 0.028, 0.1, 0.034, p.cSkin); }
  else { put(FARM, m, p.cArm); put(HAND, m, p.cSkin); }
}
let lowQ = false;
function drawPed(p) {
  const t = G.time;
  if (p.dist2 > DRAW_FAR2) return;
  const dxc = p.x - camX, dzc = p.z - camZ;
  _sph.center.set(p.x, p.gy + 1, p.z);
  const dc2 = dxc * dxc + dzc * dzc;
  if (dc2 < 0.36) return; // never inside the lens
  if (!frustum.intersectsSphere(_sph)) { if (dc2 > 3600) return; } // keep within 60 m for the wet-road mirror
  const s = p.s, w = p.w, st = p.state;
  const anim = p.dist2 < ANIM_FAR2;
  const sp = Math.hypot(p.vx, p.vz);
  const ph = p.phase;
  // ── pose parameters
  let thL = 0, thR = 0, knL = 0.05, knR = 0.05, uaL = 0.04, uaR = 0.04, abL = 0.09, abR = -0.09, elL = -0.2, elR = -0.2, twL = 0, twR = 0;
  const far = dc2 > FAR_R2;
  let bob = 0, twist = 0, hP = 0, hY = 0, roll = 0, spread = 0.03, spL = 0, spR = 0, shift = 0, tRoll = 0, hRoll = 0, tailZ = 1, amp = 0, tP = 0;
  curFade = p.fade;
  const pose = p.pose && (p.static || st === 'stand') && sp < 0.6 ? p.pose : '';
  if (anim) {
    if (st === 'down' || st === 'getup') {
      const fl = st === 'down' ? Math.min(1, p.tw / 6) : 0;
      const kk = st === 'getup' ? 1 - smoothstep(0, 1.3, p.t) : 1;
      thL = (-0.25 + Math.sin(t * 9 + p.id) * fl) * kk; thR = (0.15 - Math.sin(t * 8 + p.id) * fl) * kk;
      knL = 0.05 + 0.5 * kk; knR = 0.05 + 0.25 * kk;
      abL = 0.1 + (1.1 + Math.sin(t * 7) * fl) * kk; abR = -0.1 - (0.9 + Math.cos(t * 6) * fl) * kk;
      uaL = -0.3 * kk; uaR = 0.2 * kk; elL = -0.3; elR = -0.5; spread = 0.03 + 0.15 * kk; hP = -0.2 * kk;
      if (st === 'down' && (p.dead || p.ko)) { // v3: limp, settled, a little different for everyone
        const v = p.lieV, still = 1 - fl;
        thL = lerp(thL, -0.12 - 0.55 * v, still); knL = lerp(knL, 0.15 + 0.95 * v, still);
        thR = lerp(thR, 0.06 + 0.2 * (1 - v), still); knR = lerp(knR, 0.12 + 0.3 * (1 - v), still);
        abL = lerp(abL, 0.35 + 0.9 * v, still); abR = lerp(abR, -0.25 - 0.8 * (1 - v), still);
        uaL = lerp(uaL, -0.5 * v, still); uaR = lerp(uaR, 0.3 - 0.9 * (1 - v), still);
        elL = lerp(elL, -0.25 - 0.6 * (1 - v), still); elR = lerp(elR, -0.2 - 1.1 * v, still);
        hY = (v - 0.5) * 1.5 * still; hP = lerp(hP, 0.1, still); spread = lerp(spread, 0.1, still);
      }
    } else if (sp > 0.12) {
      const run = smoothstep(2.2, 4.5, sp);
      // thigh swing matched to the step length so the planted foot barely slides
      amp = Math.asin(Math.min(0.85, p.stride / (2 * 0.84 * s))) * lerp(0.92, 1.0, run);
      const sn = Math.sin(ph), cs = Math.cos(ph);
      thL = -amp * sn; thR = amp * sn;
      const kA = lerp(0.62, 1.5, run);
      const kk = Math.min(1, sp / 1.2);
      // swing-leg knee flexion plus a small loading flex just after heel strike
      knL = 0.07 + kk * (kA * Math.max(0, cs) + 0.12 * Math.max(0, -cs) * Math.max(0, -sn));
      knR = 0.07 + kk * (kA * Math.max(0, -cs) + 0.12 * Math.max(0, cs) * Math.max(0, sn));
      if (run > 0) { thL -= 0.2 * run; thR -= 0.2 * run; }
      uaL = amp * 0.75 * sn; uaR = -amp * 0.75 * sn;
      elL = lerp(-0.15 - 0.35 * Math.max(0, -uaL), -1.45, run); elR = lerp(-0.15 - 0.35 * Math.max(0, -uaR), -1.45, run);
      bob = (lerp(0.022, 0.06, run)) * (Math.cos(2 * ph) + 1) * 0.5 - 0.01;
      twist = 0.16 * sn * amp; roll = p.limp ? 0.07 * Math.sin(ph) : 0.006 * Math.sin(ph);
      // weight moves over the stance leg: small lateral shift, shoulders counter-sway, hip drops on the swing side
      shift = -0.012 * (1 - run) * cs; tRoll = 0.022 * cs * (1 - 0.5 * run); hRoll = -0.03 * cs * (1 - 0.5 * run);
      tailZ = 1 + 0.85 * amp * Math.abs(sn) + 0.25 * run;
      if (p.limp) { thR *= 0.4; knR *= 0.4; }
    } else { // idle: weight shifts from leg to leg, relaxed knee, gentle breathing, looking around
      const ws = clamp(Math.sin(p.shiftPh + p.id) * 1.7, -1, 1), wl = Math.max(0, ws), wr = Math.max(0, -ws);
      shift = 0.032 * ws; spL = spR = -shift / 0.89;
      knR = 0.05 + 0.24 * wl; thR = -0.07 * wl; knL = 0.05 + 0.24 * wr; thL = -0.07 * wr;
      spR -= 0.05 * wl; spL += 0.05 * wr;
      hRoll = 0.05 * ws; tRoll = -0.035 * ws; roll = 0;
      twist = 0.04 * Math.sin(t * 0.37 + p.id); bob = 0.003 * Math.sin(t * 1.7 + p.id) - 0.006 * Math.abs(ws);
      hY = 0.3 * Math.sin(t * 0.21 + p.id * 2.3) * (1 - Math.min(1, Math.abs(p.hL) * 3)); hP = 0.04 * Math.sin(t * 0.13 + p.id);
      uaL = 0.03 * ws; uaR = -0.03 * ws; abL += 0.03 * wr; abR -= 0.03 * wl;
    }
    // bags: a briefcase hangs from the left hand, a tote rides under the left arm
    if (p.bag === 3) { uaL *= 0.55; elL = -0.06; abL = 0.14; }
    else if (p.bag === 4) { uaL *= 0.5; abL = 0.2; elL = -0.35; }
    if (pose) { // v2 poses (statics and anchored outdoor people)
      const br = Math.sin(t * 1.55 + p.id);
      if (pose === 'counter') { // behind a counter: hands forward resting on it, a little forward lean
        uaL = uaR = -0.38; abL = 0.17; abR = -0.17; elL = elR = -0.65 + 0.04 * br; twL = twR = 0;
        shift *= 0.4; spL *= 0.4; spR *= 0.4; hP = 0.1 + 0.03 * Math.sin(t * 0.5 + p.id); hY *= 0.5;
      } else if (pose === 'sit') { // seated: hips and knees bent, feet down, hands on the thighs
        thL = thR = -1.5; knL = knR = 1.42; spread = 0.085; spL = spR = 0; shift = 0; hRoll = tRoll = 0;
        thL += 0.04 * Math.sin(t * 0.3 + p.id); knL += 0.06 * Math.sin(t * 0.3 + p.id);
        uaL = uaR = -0.32; elL = elR = -0.75; abL = 0.16; abR = -0.16; bob = 0.002 * br; hP += 0.06;
      } else if (pose === 'lean') { // back to the wall, one ankle crossed, hands in pockets
        shift = 0.02; spL = -0.02; spR = 0.11; thR = -0.06; knR = 0.22; thL = 0.03; knL = 0.05; hRoll = 0.03; tRoll = -0.02;
        uaL = uaR = 0.15; abL = 0.13; abR = -0.13; elL = elR = -0.42; bob = 0.002 * br;
      } else if (pose === 'talk') { // talking: the right hand gestures now and then, small nods
        let g = Math.max(0, Math.sin(t * 0.9 + p.id * 1.3)); g = g * g * g;
        uaR = lerp(uaR, -0.42, g); elR = lerp(elR, -1.35, g) + 0.16 * g * Math.sin(t * 5.5 + p.id); abR -= 0.1 * g;
        if (p.id & 1) { uaL = 0.12; abL = 0.13; elL = -0.42; }
        hP += 0.05 * Math.sin(t * 2.1 + p.id) * (1 - g);
      }
      uaL += 0.008 * br; uaR += 0.008 * br;
    }
    if (st === 'stagger') { // v3: arms thrown out, head snapped away from the blow, a step to catch the weight
      const k3 = clamp(p.t / Math.max(0.1, p.stT), 0, 1);
      abL = 0.5; abR = -0.5; uaL = -0.4 + 0.25 * p.sbz; uaR = -0.32 + 0.25 * p.sbz; elL = elR = -0.6;   // round 3.1: smaller
      tP = 0.2 * p.sbz * k3; tRoll -= 0.13 * p.sbx * k3;   // the chest gives first
      hP = -0.3 * p.sbz * k3 - 0.07; hY += 0.32 * p.sbx * k3; twist += 0.2 * p.sbx * k3;
      if (p.sbz < 0) { thL = -0.35 * k3; knL = 0.3 * k3; thR = 0.25 * k3; } else { thR = -0.4 * k3; knR = 0.35 * k3; }
    }
    if (p.diveT > 0) { uaL = uaR = -1.6; elL = elR = -0.3; knL = 0.9; knR = 0.4; hP = -0.2; }
    if (p.startleT > 0) { const k2 = p.startleT / 0.45; uaL = lerp(uaL, -1.1, k2); uaR = lerp(uaR, -1.1, k2); abL += 0.45 * k2; abR -= 0.45 * k2; elL = lerp(elL, -1.4, k2); elR = lerp(elR, -1.4, k2); bob += 0.04 * k2 * k2; }
    hY += p.hL; // looking toward a horn / a car that just brushed past
    if (st === 'wave') { const wv = Math.sin(p.wavePh * 7); uaR = -2.75; abR = -0.35; elR = -0.45 + 0.4 * wv; hP = -0.08; }
    // accessories: umbrella in the right hand, phone in whichever hand is free
    // umbrella: upper arm close to the body, elbow bent, hand in front of the chest (shaft rests toward the shoulder)
    if (p.aU > 0.01) { const u = p.aU; uaR = lerp(uaR, UMB_UA, u); abR = lerp(abR, UMB_AB, u); twR = lerp(twR, UMB_TW, u); elR = lerp(elR, UMB_EL, u); }
    if (p.aP > 0.01) {
      const u = p.aP;
      if (p.aU > 0.5) { uaL = lerp(uaL, -0.3, u); abL = lerp(abL, -0.2, u); elL = lerp(elL, -1.55, u); }
      else { uaR = lerp(uaR, -0.3, u); abR = lerp(abR, 0.2, u); elR = lerp(elR, -1.55, u); }
      hP = lerp(hP, 0.38, u);
    }
    // ── v3 poses
    if (st === 'call') { // phone at the ear, other hand on the hip, eyes on the scene
      uaR = -0.5; abR = -0.62; elR = -2.45; twR = 0; hP = 0.02; uaL = 0.12; abL = 0.32; elL = -1.1;
    } else if (st === 'dazed') { // head hanging, arms loose
      hP = 0.32 + 0.06 * Math.sin(t * 1.3 + p.id); uaL *= 0.4; uaR *= 0.4; elL = elR = -0.12; hY += 0.25 * Math.sin(t * 0.9 + p.id);
    } else if (st === 'flee' && p.lookT > 0) twist += clamp(p.hL, -1, 1) * 0.35; // looking back over the shoulder
    if (p.fs > 0.01) { // fight stance: guard up, knees bent, one foot forward, bouncing; punch with the right
      const f = p.fs;
      uaL = lerp(uaL, -1.0, f); uaR = lerp(uaR, -0.85, f); abL = lerp(abL, 0.3, f); abR = lerp(abR, -0.3, f);
      elL = lerp(elL, -2.05, f); elR = lerp(elR, -2.0, f);
      if (sp < 0.3) { thL = lerp(thL, -0.34, f); thR = lerp(thR, 0.2, f); knL = lerp(knL, 0.36, f); knR = lerp(knR, 0.5, f); }
      tP = lerp(tP, 0.16, f); hP = lerp(hP, 0.1, f); bob += f * (0.012 * Math.sin(t * 7.5 + p.id) - 0.035);
      if (p.punchT > 0) { // 0.48 s: wind up (0.48→0.26), strike (→0.12), recover
        const u = p.punchT > 0.26 ? -0.4 * smoothstep(0.48, 0.3, p.punchT) : p.punchT > 0.12 ? 1 : smoothstep(0, 0.12, p.punchT);
        uaR = lerp(uaR, -1.55, Math.max(0, u)); elR = lerp(elR, -0.1, Math.max(0, u)); abR = lerp(abR, 0.04, Math.max(0, u));
        twist -= 0.4 * u; tP += 0.08 * Math.max(0, u);
      }
    }
    if (p.cr > 0.01) { // crouch: hands over the head (cowering walkers, staff ducking behind the counter)
      const c = p.cr, seat = pose === 'sit';
      if (!seat) {
        thL = lerp(thL, -1.75, c); thR = lerp(thR, -1.68, c); knL = lerp(knL, 2.1, c); knR = lerp(knR, 2.02, c);
        spread = lerp(spread, 0.13, c); spL *= 1 - c; spR *= 1 - c; shift *= 1 - c; hRoll *= 1 - c; tRoll *= 1 - c;
      }
      tP = lerp(tP, seat ? 0.65 : 0.5, c);
      uaL = lerp(uaL, -2.35, c); uaR = lerp(uaR, -2.35, c); abL = lerp(abL, 0.62, c); abR = lerp(abR, -0.62, c);
      elL = lerp(elL, -2.2, c); elR = lerp(elR, -2.2, c); twL *= 1 - c; twR *= 1 - c;
      hP = lerp(hP, 0.55, c); hY *= 1 - c; twist *= 1 - c;
    }
  }
  // ── root
  if (st === 'down' || st === 'getup') {
    _q.setFromAxisAngle(_ax.set(p.tax, 0, p.taz), p.ta);
    _q2.setFromEuler(_e.set(0, p.yaw, 0)); _q.multiply(_q2);
    _v.set(p.x, p.gy + p.hy, p.z); _sc.set(s * w, s, s * w);
    _mR.compose(_v, _q, _sc); _m0.makeTranslation(0, -0.9, 0); _mR.multiply(_m0);
  } else {
    _e.set(p.lean, p.yaw, roll + p.roll, 'YXZ'); _q.setFromEuler(_e);
    const sh = shift * s; // +x local = the person's left = (cos yaw, −sin yaw)
    let ry = pose === 'sit' ? p.seatH + 0.072 * s - 0.905 * s + bob * s : bob * s;
    if (anim && p.cr > 0.01 && pose !== 'sit') ry -= 0.535 * s * p.cr;
    _v.set(p.x + Math.cos(p.yaw) * sh, p.gy + ry, p.z - Math.sin(p.yaw) * sh); _sc.set(s * w, s, s * w);
    _mR.compose(_v, _q, _sc);
  }
  // torso + hips
  local(_mR, 0, 0.92, 0, tP, twist, tRoll, _mT); put(far ? FTORSO : TORSO, _mT, p.cTop);
  if (p.collar && !far) put(COLLAR, _mT, p.cShirt);
  local(_mR, 0, 0.92, 0, 0, -twist * 0.5, hRoll, _mA); put(HIPS, _mA, p.tail === 1 ? p.cTail : p.cBot);
  if (p.tail) { if (pose === 'sit') _mA.scale(_v.set(1.04, 0.3, 1.3)); else _mA.scale(_v.set(1, p.tailL, tailZ)); put(TAIL, _mA, p.cTail); }
  if (p.apron && !far) { local(_mT, 0, 0, 0, 0, 0, 0, _mB); if (pose === 'sit') _mB.scale(_v.set(1, 0.55, 1)); put(APRON, _mB, p.cApron); }
  // legs (+x is the person's left); hip joints follow the pelvis tilt
  const hipDy = 0.092 * hRoll;
  local(_mR, 0.092, 0.905 + hipDy, 0, thL, 0, spread + spL, _mA); if (far) putS(FLIMB, _mA, 0, 0.074, 0.44, 0.074, p.cThigh); else put(THIGH, _mA, p.cThigh);
  local(_mA, 0, -0.42, 0, knL, 0, 0, _mB); put(far ? FSHIN : SHIN, _mB, p.cShin);
  local(_mR, -0.092, 0.905 - hipDy, 0, thR, 0, -spread + spR, _mA); if (far) putS(FLIMB, _mA, 0, 0.074, 0.44, 0.074, p.cThigh); else put(THIGH, _mA, p.cThigh);
  local(_mA, 0, -0.42, 0, knR, 0, 0, _mB); put(far ? FSHIN : SHIN, _mB, p.cShin);
  // arms
  local(_mT, 0.188, 0.478, -0.004, uaL, twL, abL, _mA); putArm(far, _mA, p);
  local(_mA, 0, -0.27, 0, elL, 0, 0, _mB); putFore(far, _mB, p);
  const phoneLeft = p.aP > 0.5 && p.aU > 0.5;
  if (phoneLeft) put(PHONE, _mB, _phoneC);
  if (p.bag === 3 && !phoneLeft) { local(_mB, 0, -0.5, 0.01, 0, Math.PI / 2, 0, _mA); _mA.scale(_v.set(1.2, 0.78, 0.3)); put(BAG, _mA, p.cBag); }
  local(_mT, -0.188, 0.478, -0.004, uaR, twR, abR, _mA); putArm(far, _mA, p);
  local(_mA, 0, -0.27, 0, elR, 0, 0, _mB); putFore(far, _mB, p);
  _hand.set(0, -0.29, 0.004).applyMatrix4(_mB);
  if (p.aP > 0.5 && !phoneLeft) put(PHONE, _mB, _phoneC);
  // head
  local(_mT, 0, 0.5, 0.005, hP, hY, 0, _mA);
  put(far ? FHEAD : HEAD, _mA, p.cSkin);
  if (p.mask) put(MASK, _mA, p.cMask);
  { const hv = p.hairV;
    if (!p.cap) { local(_mA, 0, 0.17, 0.003 - 0.004 * p.quiff, 0, 0, 0, _mB); _mB.scale(_v.set(hv, hv * p.hairY, hv * (1 + 0.04 * p.quiff))); put(HAIR, _mB, p.cHair); }
    if (p.fringe && !far && !lowQ) { local(_mA, 0, 0.17, 0.003, 0, 0, 0, _mB); _mB.scale(_v.set(hv, hv, hv)); put(FRINGE, _mB, p.cHair); }
    if (p.cap) { local(_mA, 0, 0.17, 0.003, 0, 0, 0, _mB); put(CAP, _mB, p.cCap); }
    if (p.band && !far) { local(_mA, 0, 0.17, 0.003, 0, 0, 0, _mB); _mB.scale(_v.set(hv, hv, hv)); put(HBAND, _mB, p.cBand); }
    if (p.hairLong) { local(_mA, 0, 0.17, 0, 0, 0, 0, _mB); _mB.scale(_v.set(hv, p.hairLY, hv)); put(HAIRL, _mB, p.cHair); }
    if (p.hairX === 1) { local(_mA, 0, 0.2, -0.1, 0.55 + 0.1 * amp * Math.sin(2 * ph), 0, 0.06 * amp * Math.sin(ph), _mB); put(HAIRX, _mB, p.cHair); }
    else if (p.hairX === 2) { local(_mA, 0, 0.255, -0.075, 2.25, 0, 0, _mB); _mB.scale(_v.set(1.2, 0.42, 1.2)); put(HAIRX, _mB, p.cHair); } }
  // bag
  if (p.bag === 1) { local(_mT, 0, 0.29, -0.16, 0.06, 0, 0, _mB); put(BAG, _mB, p.cBag); }
  else if (p.bag === 4) { local(_mT, 0.225, 0.2, -0.02, 0, 0.12, 0.06, _mB); _mB.scale(_v.set(0.95, 1.0, 0.4)); put(BAG, _mB, p.cBag); }
  else if (p.bag === 2) { local(_mT, 0, 0.27, -0.27, 0.04, 0, 0, _mB); _mB.scale(_v.set(1.4, 1.15, 2.4)); put(BAG, _mB, p.cBag); }
  // umbrella
  if (p.aU > 0.6) {
    const sway = anim ? 0.035 * Math.sin(ph) : 0;
    local(_mR, 0, 0, 0, UMB_TILT + sway * 0.4, 0, UMB_ROLL + sway, _mA);
    { const e = _mA.elements; e[12] = _hand.x; e[13] = _hand.y; e[14] = _hand.z; } // grip in the right hand
    // fold the canopy near the camera and on the camera→player sight line
    let fold = smoothstep(1.6, 2.6, Math.sqrt(dc2));
    if (losOn) { const t = dxc * losDx + dzc * losDz; if (t > 0 && t < losL - 0.4) fold = Math.min(fold, smoothstep(0.5, 1.2, Math.abs(dxc * losDz - dzc * losDx))); }
    if (fold < 0.98) { const f = 0.12 + 0.88 * fold; _mA.scale(_v.set(f, 1, f)); }
    put(p.umbType === 1 ? UMBC : UMBK, _mA, p.cUmb);
  }
}
function render() {
  cnt.fill(0); lowQ = !!(G.quality && G.quality.level === 'low');
  const a = G.peds, night = G.env ? G.env.night : 1;
  _phoneC.setRGB(0.55, 0.72, 1.0).multiplyScalar(1.0 + 1.5 * night);
  for (let k = 0; k < a.length; k++) drawPed(a[k]);
  for (let k = 0; k < statics.length; k++) drawPed(statics[k]);
  curFade = 0;
  for (let k = 0; k < NMESH; k++) {
    const m = meshes[k]; m.count = cnt[k]; m.visible = cnt[k] > 0;
    const fa = FA[k];
    if (cnt[k]) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; fa.needsUpdate = true; }
    m.instanceMatrix.clearUpdateRanges(); m.instanceColor.clearUpdateRanges(); fa.clearUpdateRanges();
    if (cnt[k]) { m.instanceMatrix.addUpdateRange(0, cnt[k] * 16); m.instanceColor.addUpdateRange(0, cnt[k] * 3); fa.addUpdateRange(0, cnt[k]); }
  }
}
