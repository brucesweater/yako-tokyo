// missions.js — story missions (chapter one: Tatsu's four jobs; chapter two: Kiriko's four jobs, met inside Bar Lighthouse),
// side jobs (taxi, courier, Canal Sprint), the body shop, world markers (soft light columns + ground rings + floating kanji,
// LAYER.FX), a guidance chevron, minimap blips, first-drive tips, and the save file (story progress, best times, money) in G.store.
//
// Exports: init, update, getBlips(), getObjective(), isBusy(), resetSave(), getExtras(), debugStart(n), _debug(), _reloadSave()
//   getBlips()     → [{x, z, kind, label, color}]  (shared array, rebuilt every frame — do not keep it)
//   getObjective() → {title, text, timer (s) | null, progress: string | null} | null
//   isBusy()       → true while a story mission or a side job is running
//   v2: STORY_TITLES (8 titles), getStory() → {done 0..8, chapter 1|2, next title | null}, getContact() → {x, z, y, room} | null,
//       showTip(id) (tests), _tips().  Events emitted: mission (as v1), newgame, ending, chapter {n} (chapter one finished).
//
// PROGRESS NOTES (round 3, game3 agent): DONE — lucky cats / taxi + courier stops / Flowers shop pool kept out of
//   layout.TOWER_SITE (inTowerLot); round-3 tips (jump, weapon, dojo + a temporary 武 blip, tower within 150 m, first witness
//   report via 'crime'); free-roam / story free objective mention the tower and the dojo; New Game resets the new state.
//   Challenges for round 3 live in activities.js.
// REVIEW (round 3, rvg): story people come from spawnPerson() (borrows a far static slot when peds.js's pool is full —
//   it is full at boot, which left Kiriko unspawned and chapter two unstartable); Tatsu hit at the stall fails Night Flight.
import * as THREE from 'three';
import { G, LAYER } from '../core/g.js';
import * as LAY from '../world/layout.js';
import {
  POI, PARKING, BLOCKS, EDGES, NODES, nodeAt, lanePoint, laneOffset, surfaceAt, groundY, isBlocked, signalState, SW,
} from '../world/layout.js';
import { clamp, lerp, damp, dampAngle, angleDiff, canvasTex, mergeGeos, JP_SERIF, JP_FONT } from '../core/util.js';
import * as vehicles from '../entities/vehicles.js';
import * as peds from '../entities/peds.js';
import * as police from '../game/police.js';
import * as audio from '../game/audio.js';
import * as props from '../world/props.js';
import * as player from '../entities/player.js';
import * as activities from '../game/activities.js';
import * as combat from '../game/combat.js';

// ═════════════════════════ save file (G.store — never localStorage directly) ═════════════════════════
const SAVE_KEY = 'missions';
const STORY_N = 8;
const SAVE0 = { story: 0, bestRace: 0, money: null, drove: false, taxiBest: 0, courierBest: 0, cats: 0, catsSeen: 0, tips: 0 };
const save = Object.assign({}, SAVE0);
let money0 = 800;
let saveDirty = false, saveT = 0;
function loadSave() {
  try {
    const s = G.store && G.store.get(SAVE_KEY, null);
    if (s && typeof s === 'object') {
      if (Number.isFinite(s.story)) save.story = clamp(Math.floor(s.story), 0, STORY_N);
      if (Number.isFinite(s.bestRace) && s.bestRace > 0) save.bestRace = s.bestRace;
      if (Number.isFinite(s.money) && s.money >= 0) save.money = Math.floor(s.money);
      if (Number.isFinite(s.taxiBest)) save.taxiBest = s.taxiBest;
      if (Number.isFinite(s.courierBest)) save.courierBest = s.courierBest;
      save.drove = !!s.drove;
      if (Number.isFinite(s.cats)) save.cats = (s.cats | 0) & 0xfff;
      if (Number.isFinite(s.catsSeen)) save.catsSeen = (s.catsSeen | 0) & 0xfff;
      if (Number.isFinite(s.tips)) save.tips = s.tips | 0;
    }
  } catch (e) { /* storage unavailable or corrupt: start fresh */ }
}
function writeSave() {
  saveDirty = false;
  if (G.smoke) return;
  // FREE ROAM starts with a sandbox wallet: never write that into the story save
  if (!G.sandbox) save.money = G.money;
  try { G.store && G.store.set(SAVE_KEY, Object.assign({}, save)); } catch (e) { /* noop */ }
}

// ═════════════════════════ small helpers ═════════════════════════
const TATSU = 'Tatsu 辰';
const say = (speaker, lines) => G.emit('dialog', { speaker, lines: Array.isArray(lines) ? lines : [lines] });
let quietTatsu = false; // a retry skips Tatsu's briefing (heard it already)
const tatsu = lines => { if (!quietTatsu) say(TATSU, lines); };
const KIRIKO = 'Kiriko 霧子';
const kiriko = lines => { if (!quietTatsu) say(KIRIKO, lines); };
const yen = n => '¥' + Math.round(n).toLocaleString('en-US');
const fmtT = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
const pick = a => a[Math.floor(Math.random() * a.length)];
function pv() { const p = G.player; return p && p.inVehicle && !p.inVehicle.removed ? p.inVehicle : null; }
function ppos() { const p = G.player; return p ? p.pos : null; }
function dist2(ax, az, bx, bz) { return (ax - bx) * (ax - bx) + (az - bz) * (az - bz); }
function pdist(x, z) { const p = ppos(); return p ? Math.hypot(p.x - x, p.z - z) : 1e9; }
function vSpeed(v) { return v ? Math.abs(v.speed || 0) : 0; }
function setHeatAtLeast(level, reason) {
  if (G.heat >= level) return;
  try { police.addHeat(level - G.heat + 0.01, reason); } catch (e) { G.heat = level; G.emit('heat', { level, prev: 0, reason }); }
}
function wrecked(v) { return !v || v.removed || v.dead || v.health <= 0; }
/** Round 3: true when (x,z) is on the Tokyo Tower lot (block (0,3), inside its sidewalk ring) grown by m metres. */
function inTowerLot(x, z, m = 1.5) {
  const T = LAY.TOWER_SITE; if (!T) return false;
  return x > T.x0 - m && x < T.x1 + m && z > T.z0 - m && z < T.z1 + m;
}
const actBusy = () => { try { return !!(activities.isBusy && activities.isBusy()); } catch (e) { return false; } };

// ═════════════════════════ rooms: doors, kerbs, free floor points ═════════════════════════
const streetRooms = () => (LAY.ROOMS || []).filter(r => r && !r.upper && r.door);
const roomOf = kind => (LAY.ROOMS || []).find(r => r && r.kind === kind) || null;
/** True when (x,z) is inside a room or within `m` metres of a street door (mission markers must keep doorways clear). */
function nearDoor(x, z, m = 4.5) {
  for (const r of LAY.ROOMS || []) {
    if (!r) continue;
    if (x > r.x0 - 0.3 && x < r.x1 + 0.3 && z > r.z0 - 0.3 && z < r.z1 + 0.3 && !r.upper) return true;
    if (r.door && !r.upper && Math.hypot(x - r.door.x, z - r.door.z) < m) return true;
  }
  return false;
}
/** The kerb-lane stop nearest (x,z) (the lane on that side of the road), shifted `along` metres down the edge and kept
 * clear of doorways. Returns spotOn(...) = {x, z, yaw, sx, sz, e, s}. Allocates: call when a job starts, not per frame. */
function kerbNear(x, z, along = 0) {
  let best = null, bd = 1e9;
  for (const e of EDGES) {
    if (e.len < 24) continue;
    const s0 = clamp((x - e.ax) * e.dx + (z - e.az) * e.dz, 10, e.len - 10);
    const lp = lanePoint(e, e.lanes - 1, s0, {});
    const d = Math.hypot(lp.x - x, lp.z - z);
    if (d < bd) { bd = d; best = { e, s: s0 }; }
  }
  if (!best) return spotOn(EDGES[0], EDGES[0].len / 2);
  const { e } = best;
  let s = clamp(best.s + along, 10, e.len - 10), sp = spotOn(e, s);
  for (let k = 1; k < 10 && (nearDoor(sp.x, sp.z, 4.5) || nearDoor(sp.sx, sp.sz, 3.2)); k++) {
    s = clamp(best.s + along + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 3, 10, e.len - 10); sp = spotOn(e, s);
  }
  return sp;
}
/** A free standing point inside a street-level room: reachable from the door, >= minIn m in from it, clear of furniture
 * (layout.isBlocked, 0.5 m) and away from every use spot. Upper rooms use their solids instead of the collision grid.
 * Returns {x, z, yaw (facing the door / the arrival point), y} or null. */
function freeRoomPoint(room, opts = {}) {
  if (!room) return null;
  const minIn = opts.minIn ?? 2, step = 0.25, mg = 0.45;
  const nx = Math.max(1, Math.floor((room.x1 - room.x0 - 2 * mg) / step) + 1), nz = Math.max(1, Math.floor((room.z1 - room.z0 - 2 * mg) / step) + 1);
  const X = i => room.x0 + mg + i * step, Z = j => room.z0 + mg + j * step;
  const inSolid = (x, z, r) => { for (const q of room.solids || []) if (x > q.x0 - r && x < q.x1 + r && z > q.z0 - r && z < q.z1 + r) return true; return false; };
  const walk = (x, z, r) => room.upper ? !inSolid(x, z, r) : !isBlocked(x, z, r);
  // start of the flood: just inside the door, or the arrival point of an upper room
  const sx = room.door ? room.door.x - room.door.nx * 0.7 : (opts.from ? opts.from.x : room.cx);
  const sz = room.door ? room.door.z - room.door.nz * 0.7 : (opts.from ? opts.from.z : room.cz);
  const seen = new Uint8Array(nx * nz), q = [];
  let si = clamp(Math.round((sx - room.x0 - mg) / step), 0, nx - 1), sj = clamp(Math.round((sz - room.z0 - mg) / step), 0, nz - 1);
  // nearest walkable cell to the start
  let bd = 1e9, bi = -1;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const d = (i - si) * (i - si) + (j - sj) * (j - sj);
    if (d < bd && walk(X(i), Z(j), 0.3)) { bd = d; bi = j * nx + i; }
  }
  if (bi < 0) return null;
  seen[bi] = 1; q.push(bi);
  for (let h = 0; h < q.length; h++) {
    const c = q[h], i = c % nx, j = (c / nx) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
      const k = b * nx + a; if (seen[k]) continue;
      if (!walk(X(a), Z(b), 0.3)) continue;
      seen[k] = 1; q.push(k);
    }
  }
  const spots = (LAY.SPOTS || []).filter(s => s && Math.abs((s.y ?? 0.15) - room.y) < 1.6 && s.x > room.x0 - 2 && s.x < room.x1 + 2 && s.z > room.z0 - 2 && s.z < room.z1 + 2);
  const avoid = opts.avoid || [];
  let best = null, bs = -1e9;
  for (const c of q) {
    const x = X(c % nx), z = Z((c / nx) | 0);
    if (!walk(x, z, 0.5)) continue;
    let inward = 99;
    if (room.door) { inward = -((x - room.door.x) * room.door.nx + (z - room.door.z) * room.door.nz); if (inward < minIn) continue; }
    let sd = 9;
    for (const s of spots) sd = Math.min(sd, Math.hypot(s.x - x, s.z - z) - Math.max(0, (s.r || 1.3) - 1.3));
    if (sd < 1.2) continue;
    let ad = 9; for (const a of avoid) ad = Math.min(ad, Math.hypot(a.x - x, a.z - z));
    if (ad < 1.5) continue;
    // prefer: well clear of spots (so the two prompts never overlap), standing near a wall, not in the walking line
    let wall = 9;
    if (room.upper) wall = Math.min(x - room.x0, room.x1 - x, z - room.z0, room.z1 - z);
    else for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let t = 0.6; t < 2; t += 0.35) if (isBlocked(x + ux * t, z + uz * t, 0.05)) { wall = Math.min(wall, t); break; }
    const score = Math.min(sd, 3) * 1.5 - Math.abs(wall - 0.9) * 0.6 + Math.min(inward, 4) * 0.25 + (opts.far ? Math.min(ad, 12) * 0.35 : 0);
    if (score > bs) { bs = score; best = { x, z }; }
  }
  if (!best) return null;
  const fx = opts.face ? opts.face.x : room.door ? room.door.x : room.cx, fz = opts.face ? opts.face.z : room.door ? room.door.z : room.cz;
  best.yaw = Math.atan2(fx - best.x, fz - best.z); best.y = room.y;
  return best;
}


// ═════════════════════════ markers (LAYER.FX) ═════════════════════════
const MARK_VS = /* glsl */`
attribute float aK;
varying float vK; varying vec3 vP; varying vec3 vN; varying vec3 vW;
void main() {
  vK = aK; vP = position;
  vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const MARK_FS = /* glsl */`
uniform vec3 uColor; uniform float uTime, uOpacity, uInt, uSeed;
varying float vK; varying vec3 vP; varying vec3 vN; varying vec3 vW;
void main() {
  float a;
  if (vK < 0.5) {                       // the column: soft, rim-lit, slow upward bands, fades to nothing at the top
    float y = clamp(vP.y, 0.0, 1.0);
    float fall = pow(1.0 - y, 2.4);
    vec3 V = cameraPosition - vW; V.y = 0.0; V = normalize(V);
    vec3 N = vN; N.y = 0.0; N = normalize(N + 1e-5);
    float edge = 1.0 - abs(dot(N, V));
    float rim = 0.18 + 0.82 * pow(edge, 1.8);
    float band = 0.78 + 0.22 * sin(y * 34.0 - uTime * 2.2 + uSeed);
    float foot = 1.0 + 1.6 * exp(-y * 26.0);
    a = fall * rim * band * foot * 0.75;
  } else {                              // the ground disc: crisp ring at r = 1, expanding pulse, faint fill
    float r = length(vP.xz);
    float ring = exp(-pow((r - 1.0) * 16.0, 2.0));
    float pr = fract(uTime * 0.42 + uSeed * 0.1) * 1.15;
    float pulse = exp(-pow((r - pr) * 20.0, 2.0)) * (1.0 - pr / 1.15);
    float fill = 0.16 * smoothstep(1.02, 0.15, r);
    float ticks = 0.5 + 0.5 * step(0.5, fract(atan(vP.z, vP.x) * 3.8197 + uTime * 0.15));
    a = ring * (0.75 + 0.45 * ticks) + pulse * 0.55 + fill;
    a *= smoothstep(1.24, 1.1, r);
  }
  gl_FragColor = vec4(uColor * uInt, clamp(a * uOpacity, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
let markGeo = null, markBaseMat = null, chevron = null, chevronMat = null;
const glyphTex = new Map();
const markers = [];      // pool
const _col = new THREE.Color(), _white = new THREE.Color(1, 1, 1);

function glyphTexture(ch) {
  if (glyphTex.has(ch)) return glyphTex.get(ch);
  const t = canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const font = (ch.length > 1 ? '600 52px ' : '700 86px ') + JP_SERIF;
    g.font = font;
    g.shadowColor = 'rgba(255,255,255,0.9)'; g.shadowBlur = 14;
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillText(ch, w / 2, h / 2 + 4);
    g.shadowBlur = 3; g.fillStyle = '#ffffff'; g.fillText(ch, w / 2, h / 2 + 4);
    // thin brushed frame under the glyph
    g.shadowBlur = 6; g.strokeStyle = 'rgba(255,255,255,0.7)'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(24, 116); g.lineTo(104, 116); g.stroke();
  }, { mip: true, aniso: 4 });
  glyphTex.set(ch, t);
  return t;
}
function buildMarkerAssets() {
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true); cyl.translate(0, 0.5, 0);
  const disc = new THREE.CircleGeometry(1.25, 64); disc.rotateX(-Math.PI / 2); disc.translate(0, 0.004, 0);
  const k0 = new Float32Array(cyl.attributes.position.count), k1 = new Float32Array(disc.attributes.position.count).fill(1);
  cyl.setAttribute('aK', new THREE.BufferAttribute(k0, 1)); disc.setAttribute('aK', new THREE.BufferAttribute(k1, 1));
  markGeo = mergeGeos([cyl, disc]);
  markGeo.computeBoundingSphere(); markGeo.boundingSphere.radius = 1.6;
  markBaseMat = new THREE.ShaderMaterial({
    vertexShader: MARK_VS, fragmentShader: MARK_FS,
    uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uTime: { value: 0 }, uOpacity: { value: 1 }, uInt: { value: 2.5 }, uSeed: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  // guidance chevron (hovers above the player, points at the current target)
  const s = new THREE.Shape();
  s.moveTo(0, 1.0); s.lineTo(0.85, -0.2); s.lineTo(0.5, -0.45); s.lineTo(0, 0.25); s.lineTo(-0.5, -0.45); s.lineTo(-0.85, -0.2); s.closePath();
  const cg = new THREE.ShapeGeometry(s); cg.rotateX(Math.PI / 2); // shape +Y → world +Z, lying flat, face up
  chevronMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), transparent: true, opacity: 0.85, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  chevron = new THREE.Mesh(cg, chevronMat);
  chevron.name = 'missions.chevron'; chevron.layers.set(LAYER.FX); chevron.visible = false; chevron.renderOrder = 960; chevron.frustumCulled = false;
  chevron.scale.setScalar(0.75);
  G.scene.add(chevron);
}
/** Get a marker from the pool. opts: {color, r, h, glyph, y}. */
function mkMarker(x, z, opts = {}) {
  let m = markers.find(q => !q.used);
  if (!m) {
    const mat = markBaseMat.clone();
    mat.uniforms = THREE.UniformsUtils.clone(markBaseMat.uniforms);
    const mesh = new THREE.Mesh(markGeo, mat); mesh.layers.set(LAYER.FX); mesh.renderOrder = 950;
    const sm = new THREE.SpriteMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const spr = new THREE.Sprite(sm); spr.layers.set(LAYER.FX); spr.renderOrder = 955;
    const grp = new THREE.Group(); grp.name = 'missions.marker'; grp.add(mesh); grp.add(spr);
    G.scene.add(grp);
    m = { grp, mesh, spr, mat, sm, used: false, x: 0, z: 0, r: 1, h: 1, glyph: '', seed: Math.random() * 6.28, fade: 0, hidden: false };
    markers.push(m);
  }
  m.used = true; m.hidden = false; m.fade = 0;
  m.x = x; m.z = z; m.r = opts.r ?? 1.6; m.h = opts.h ?? 12; m.int = opts.int ?? 2.4;
  m.y = opts.y ?? groundY(x, z);
  m.mat.uniforms.uColor.value.set(opts.color ?? 0xff4fa8);
  m.mat.uniforms.uSeed.value = m.seed;
  m.mesh.scale.set(m.r, m.h, m.r);
  m.grp.position.set(x, m.y, z); m.grp.visible = true;
  m.glyph = opts.glyph || '';
  if (m.glyph) { m.sm.map = glyphTexture(m.glyph); m.sm.needsUpdate = true; m.spr.visible = true; } else m.spr.visible = false;
  _col.set(opts.color ?? 0xff4fa8).lerp(_white, 0.55).multiplyScalar(3.4); m.sm.color.copy(_col);
  return m;
}
function freeMarker(m) { if (!m) return null; m.used = false; m.grp.visible = false; return null; }
function moveMarker(m, x, z) { if (!m) return; m.x = x; m.z = z; m.y = groundY(x, z); m.grp.position.set(x, m.y, z); }
function updateMarkers(dt) {
  const cam = G.camera; if (!cam) return;
  const night = G.env ? G.env.night : 1;
  const cx = cam.position.x, cz = cam.position.z;
  for (const m of markers) {
    if (!m.used) continue;
    const target = m.hidden ? 0 : 1;
    m.fade = damp(m.fade, target, 4, dt);
    const d = Math.hypot(m.x - cx, m.z - cz);
    // fade when the camera is inside / right at the column so it never washes the screen
    const near = clamp((d - m.r * 0.6) / (m.r * 3 + 3), 0.18, 1);
    const far = d > 420 ? clamp(1 - (d - 420) / 200, 0, 1) : 1;
    m.mat.uniforms.uTime.value = G.time;
    m.mat.uniforms.uOpacity.value = m.fade * near * far;
    m.mat.uniforms.uInt.value = m.int * (0.75 + 0.25 * night);
    m.grp.visible = m.fade > 0.01;
    if (m.spr.visible) {
      const s = Math.max(1.5, d * 0.032) * (m.r > 2.5 ? 1.3 : 1);
      m.spr.scale.set(s, s, 1);
      m.spr.position.set(0, Math.min(m.h * 0.55, 3.2 + m.r * 0.6) + Math.sin(G.time * 1.6 + m.seed) * 0.18 + s * 0.3, 0);
      m.sm.opacity = m.fade * far * clamp((d - 1.5) / 4, 0.25, 1);
    }
  }
}

// ═════════════════════════ blips ═════════════════════════
const BLIPS = []; const blipPool = [];
let blipN = 0;
function blip(x, z, kind, label, color) {
  let b = blipPool[blipN]; if (!b) { b = { x: 0, z: 0, kind: '', label: '', color: '' }; blipPool[blipN] = b; }
  b.x = x; b.z = z; b.kind = kind; b.label = label || ''; b.color = color || undefined;
  BLIPS[blipN] = b; blipN++;
  return b;
}

// ═════════════════════════ road spots (stops, addresses, pickups) ═════════════════════════
const ADDRESSES = ['Kōmori Heights 302', 'Hinata-sō 1F', 'Studio Tsukimi', 'Office Kamome 5F', 'Maison Sakuya 204', 'Yūgure Karaoke (staff door)',
  'Kurenai Bldg 3F', 'Mizuho Dental, back door', 'Ichiban-sō 101', 'Hoshizora Apts 7F', 'Mahjong Hakuto', 'Night nursery Tanpopo',
  'Shiomi Fire Station 2', 'Snack Bar Ruri', 'Atelier Kogarashi', 'Ōkami Boxing Gym', 'Rokkaku Print Shop', 'Hotel Fukurō, room 9'];
const _lp = { x: 0, z: 0 };
/** Kerb-lane stop on edge e at distance s, plus the sidewalk point beside it. */
function spotOn(e, s) {
  const lane = e.lanes - 1;
  lanePoint(e, lane, s, _lp);
  const cx = e.ax + e.dx * s, cz = e.az + e.dz * s, o = e.road.hw + SW * 0.45;
  return { x: _lp.x, z: _lp.z, yaw: e.yaw, sx: cx + e.lx * o, sz: cz + e.lz * o, e, s };
}
/** A random kerb stop min..max m from (x,z), away from intersections, with a free sidewalk beside it. */
function randomSpot(x, z, min, max, avoid = []) {
  for (let tries = 0; tries < 200; tries++) {
    const e = EDGES[Math.floor(Math.random() * EDGES.length)];
    if (e.len < 30) continue;
    const s = 12 + Math.random() * (e.len - 24);
    const sp = spotOn(e, s);
    const d = Math.hypot(sp.x - x, sp.z - z);
    const relax = tries > 150 ? 0.6 : 1;
    if (d < min * relax || d > max / relax) continue;
    if (surfaceAt(sp.sx, sp.sz) !== 'sidewalk' || isBlocked(sp.sx, sp.sz, 0.45)) continue;
    if (nearDoor(sp.sx, sp.sz, 6) || nearDoor(sp.x, sp.z, 5)) continue;   // never a stop in a shop doorway
    if (inTowerLot(sp.sx, sp.sz, 2)) continue;                            // round 3: the tower plaza is not an address
    let ok = true;
    for (const a of avoid) if (Math.hypot(a.x - sp.x, a.z - sp.z) < 60 * relax) { ok = false; break; }
    if (!ok) continue;
    return sp;
  }
  const e = EDGES[0]; return spotOn(e, e.len / 2);
}
function edgeBetween(a, b) { return NODES[a.id].out.find(e => e.to === b.id) || null; }

// ═════════════════════════ job framework ═════════════════════════
let job = null;          // the running story mission or side job
let footT = 0;           // seconds out of a vehicle while the job needs one
let abandonArm = 0;      // story: T twice to abandon
const lingering = [];    // mission vehicles left in the world, removed when far from the camera
const cooldown = { race: false, shop: false, talk: false };
let hintT = 0;
let retryT = 0, retryIdx = -1;   // story fail: E restarts it on the spot for a few seconds

/** Start a job. def: {kind:'story'|'taxi'|'courier'|'race', title, text, needVeh, ...}. */
function beginJob(def) {
  job = Object.assign({ phase: '', text: '', timer: null, progress: null, needVeh: false, markers: [], vehs: [], t: 0, crashes: 0 }, def);
  footT = 0; abandonArm = 0; job.f0 = G.frame;
  G.emit('mission', { state: 'start', title: job.title, text: job.intro || job.text });
  return job;
}
function cleanupJob() {
  if (!job) return;
  for (const m of job.markers) freeMarker(m);
  job.markers.length = 0;
  if (job.cleanup) { try { job.cleanup(); } catch (e) { console.error('[missions cleanup]', e); } }
  for (const v of job.vehs) if (v && !v.removed && G.vehicles.indexOf(v) >= 0) {
    if (pv() === v) continue;
    if (v.kinematic) { v.kinematic = false; v.driver = null; v.speed = 0; v.vel && v.vel.set(0, 0, 0); v.parked = true; v.hazard = true; }
    lingering.push({ v, t: 0 });
  }
  job = null; footT = 0;
  // whatever ended the job, the start points nearby must be left first (a finished lap ends ON the race start)
  cooldown.race = true; cooldown.talk = true; cooldown.shop = true; // (a repo delivery ends IN the body-shop bay: no surprise ¥3,000 service)
}
function passJob(text, reward = 0) {
  if (!job) return;
  const title = job.title;
  if (job.kind === 'story' && passT < 0 && !(save.tips & TIP.challenges)) passT = G.time;   // a calm moment for the K tip
  if (job.kind === 'story' && save.story < STORY_N && save.story !== 4) {
    text += save.story < 4 ? ` Next: Tatsu has another job — ${STORY_TITLES[save.story]} (麺 on the map).`
      : ` Next: Kiriko has another job — ${STORY_TITLES[save.story]} (Bar Lighthouse 灯台, Beni Alley).`;
  }
  cleanupJob();
  if (reward > 0) G.addMoney(reward, title);
  G.emit('mission', { state: 'pass', title, text, reward });
  saveDirty = true; writeSave();
}
function failJob(text) {
  if (!job) return;
  const title = job.title, story = job.kind === 'story';
  const onFail = job.onFail;
  cleanupJob();
  const retry = story && !/abandon/i.test(text);
  if (retry) { retryIdx = save.story; retryT = 15; }
  G.emit('mission', { state: 'fail', title, text: text + (retry ? ' E / Enter — try again now.' : story ? (save.story < 4 ? ' Talk to Tatsu when you\'re ready.' : ' Kiriko is still at Bar Lighthouse.') : '') });
  if (onFail) try { onFail(); } catch (e) { /* noop */ }
  writeSave();
}
function note(text) { if (job) G.emit('mission', { state: 'update', title: job.title, text }); }
function jobMarker(x, z, opts) { const m = mkMarker(x, z, opts); job.markers.push(m); return m; }
function dropMarker(m) { if (!job || !m) return null; const k = job.markers.indexOf(m); if (k >= 0) job.markers.splice(k, 1); return freeMarker(m); }

// ═════════════════════════ story: Tatsu's four jobs ═════════════════════════
export const STORY_TITLES = ['出前 Demae Run', '尾行 Tail', '回収 Repo', '夜逃げ Night Flight',
  '開店祝い Opening Flowers', '天空 Sky Deck', '納車 Delivery Day', '最終ラップ Last Lap'];
const COL = { kiriko: 0x9a7bff, mission: 0xff4fa8, target: 0xff5a3c, drop: 0xffd84a, race: 0x62f0ff, garage: 0x7dffa8, taxi: 0xffd84a, courier: 0xff9a3c, start: 0xffb347 };

// ── 1. Demae Run ──
function startDemae() {
  beginJob({ kind: 'story', idx: 0, title: STORY_TITLES[0], intro: 'Four bowls, four doors. Before they go cold.', needVeh: false });
  tatsu(['Four bowls. Four addresses. Noodles go soft in eight minutes, customers in five.',
    'Every bump is soup on the floor mat. Soup is money.', 'Take any car. I won\'t ask whose.']);
  const stops = []; let px = POI.ramen.x, pz = POI.ramen.z, route = 0;
  const names = ADDRESSES.slice().sort(() => Math.random() - 0.5);
  for (let i = 0; i < 4; i++) {
    const sp = randomSpot(px, pz, 110, 260, stops.concat([{ x: POI.ramen.x, z: POI.ramen.z }]));
    sp.name = names[i]; stops.push(sp); route += Math.hypot(sp.x - px, sp.z - pz) * 1.35; px = sp.x; pz = sp.z;
  }
  Object.assign(job, { phase: 'getcar', stops, k: 0, soup: 100, delivered: 0, pay: 0, budget: Math.round(route / 12.5 + 35), mk: null });   // v2 cars are much faster: ≈ 45 km/h average door to door
  job.text = 'Get a car. Any car.';
  job.tick = dt => {
    const v = pv();
    if (job.phase === 'getcar') {
      if (v) { job.phase = 'drive'; job.needVeh = true; job.timer = job.budget; showStop(); note('The clock is running. Soup is ' + Math.round(job.soup) + '% full.'); }
      return;
    }
    const sp = job.stops[job.k];
    job.progress = `Bowl ${job.k + 1}/4 · soup ${Math.round(job.soup)}% · ${Math.round(pdist(sp.x, sp.z))} m`;
    if (v && pdist(sp.x, sp.z) < 5 && vSpeed(v) < 3) {
      const pay = Math.round(2000 * (0.35 + 0.65 * job.soup / 100));
      job.pay += pay; job.k++;
      say('Customer', pick(['Took your time.', 'Is this… my order? Close enough.', 'You smell of broth. Good sign.', 'Exact change. Don\'t look at me like that.', 'Finally. The game\'s on.']));
      if (job.k >= 4) {
        const bonus = Math.round(job.timer * 25);
        tatsu(job.soup > 85 ? 'Not one complaint. That\'s a first for this stall.' : 'They paid. Some of them even ate it.');
        save.story = Math.max(save.story, 1);
        passJob(`Four bowls delivered. Soup kept: ${Math.round(job.soup)}%. Time bonus ${yen(bonus)}.`, job.pay + bonus + 12000);
        return;
      }
      note(`Delivered. ${yen(pay)} in the tin. Next: ${job.stops[job.k].name}.`);
      showStop();
    }
  };
  job.onCrash = imp => {
    if (job.phase !== 'drive') return;
    const loss = clamp(imp * 2.2, 3, 30);
    job.soup = Math.max(0, job.soup - loss);
    if (job.soup <= 15) { tatsu('You delivered bowls of air. Bold, but no.'); failJob('The soup is all over the floor mat.'); return; }
    if (loss > 8) G.toast('スープがこぼれた', `Soup spilled · ${Math.round(job.soup)}% left`, 1800);
  };
  job.onTimeout = () => { tatsu('Cold ramen is a salad. Nobody pays for salad.'); failJob('The noodles went cold.'); };
  function showStop() {
    const sp = job.stops[job.k];
    if (job.mk) dropMarker(job.mk);
    job.mk = jobMarker(sp.x, sp.z, { color: COL.drop, r: 3.2, h: 9, glyph: '届' });
    job.text = 'Deliver to ' + sp.name + '.';
  }
  job.blips = () => {
    if (job.phase === 'getcar') return;
    const sp = job.stops[job.k]; if (sp) blip(sp.x, sp.z, 'dropoff', sp.name);
  };
}

// ── 2. Tail ──
function buildPath(nodeIJ, endFrac) {
  const nodes = nodeIJ.map(([i, j]) => nodeAt(i, j));
  const edges = [];
  for (let k = 0; k + 1 < nodes.length; k++) { const e = edgeBetween(nodes[k], nodes[k + 1]); if (e) edges.push(e); }
  const pts = [], stops = []; // pts: [x,z], stops: {s, edge}
  let acc = 0;
  const push = (x, z) => {
    if (pts.length) { const [lx, lz] = pts[pts.length - 1]; const d = Math.hypot(x - lx, z - lz); if (d < 0.05) return; acc += d; }
    pts.push([x, z, acc]);
  };
  for (let k = 0; k < edges.length; k++) {
    const e = edges[k], ln = e.lanes - 1, last = k === edges.length - 1;
    const a = lanePoint(e, ln, 0, {}), b = lanePoint(e, ln, last ? e.len * endFrac : e.len, {});
    push(a.x, a.z);
    if (!last) stops.push({ s: acc + e.stopS, e });
    push(b.x, b.z);
    if (!last) { // corner bezier into the next edge
      const n = edges[k + 1], c = lanePoint(n, n.lanes - 1, 0, {});
      let qx, qz;
      if (e.axis === n.axis) { qx = (b.x + c.x) / 2; qz = (b.z + c.z) / 2; }
      else if (e.axis === 'ew') { qx = c.x; qz = b.z; } else { qx = b.x; qz = c.z; }
      for (let t = 1; t <= 8; t++) {
        const u = t / 9, iu = 1 - u;
        push(iu * iu * b.x + 2 * iu * u * qx + u * u * c.x, iu * iu * b.z + 2 * iu * u * qz + u * u * c.z);
      }
    }
  }
  const corners = [];
  for (let k = 0; k + 1 < edges.length; k++) if (edges[k].axis !== edges[k + 1].axis) corners.push(k);
  return { pts, stops, len: acc, edges };
}
const _pp = { x: 0, z: 0, yaw: 0, curve: 0 };
function pathAt(path, s, hint = 0) {
  const P = path.pts; s = clamp(s, 0, path.len);
  let i = clamp(hint, 0, P.length - 2);
  while (i < P.length - 2 && P[i + 1][2] < s) i++;
  while (i > 0 && P[i][2] > s) i--;
  const a = P[i], b = P[i + 1], seg = Math.max(1e-6, b[2] - a[2]), t = clamp((s - a[2]) / seg, 0, 1);
  _pp.x = lerp(a[0], b[0], t); _pp.z = lerp(a[1], b[1], t); _pp.yaw = Math.atan2(b[0] - a[0], b[1] - a[1]); _pp.i = i;
  // curvature look-ahead: heading change over the next ~14 m
  let j = i; while (j < P.length - 2 && P[j + 1][2] < s + 14) j++;
  const c = P[j], d = P[j + 1];
  _pp.curve = Math.abs(angleDiff(_pp.yaw, Math.atan2(d[0] - c[0], d[1] - c[1])));
  return _pp;
}
function startTail() {
  beginJob({ kind: 'story', idx: 1, title: STORY_TITLES[1], intro: 'Follow the grey van. Not too close.', needVeh: false });
  tatsu(['A grey van\'s been parked by my stall three nights running. Nobody eats that much ramen.',
    'Follow it. Not too close: they check their mirrors.', 'Not too far either. You\'re tailing, not sightseeing.']);
  const path = buildPath([[4, 1], [5, 1], [5, 2], [5, 3], [4, 3], [3, 3], [3, 4], [3, 5], [4, 5]], 0.55);
  const p0 = pathAt(path, 14);
  const van = vehicles.createVehicle('van', p0.x, p0.z, p0.yaw, { driver: 'ai', kinematic: true, color: 0x8a8f93, plate: '品川 400 さ 13-88' });
  van.hazard = true; van.lightsOn = true; van.missionVan = true;
  Object.assign(job, { phase: 'getcar', path, van, s: 14, sp: 0, hint: 0, sus: 0, lostT: 0, waitT: 0, mk: null, fled: false });
  job.vehs.push(van);
  job.text = 'Get a car and wait near the grey van on Kitamachi Street.';
  job.mk = jobMarker(p0.x, p0.z, { color: COL.target, r: 2.6, h: 7, glyph: '尾' });
  job.tick = dt => {
    const v = pv(), van = job.van;
    if (wrecked(van) || G.vehicles.indexOf(van) < 0) { tatsu('You were meant to follow it, not total it.'); failJob('The van is out of action.'); return; }
    if (v === van) { tatsu('Following means behind it. Not in it.'); failJob('You took the van.'); return; }
    const d = pdist(van.pos.x, van.pos.z);
    if (job.phase === 'getcar') {
      if (job.mk) moveMarker(job.mk, van.pos.x, van.pos.z);
      if (v && d < 90) {
        job.phase = 'tail'; job.needVeh = true; van.hazard = false;
        if (job.mk) job.mk = dropMarker(job.mk);
        note('It\'s moving. Keep 30–90 m back.');
      } else if (!v) job.text = 'Get a car first.';
      else job.text = 'Drive closer to the grey van on Kitamachi Street.';
      return;
    }
    if (job.phase === 'arrived') {
      van.speed = 0; // (job.t advances in update())
      if (job.t > 1.5) {
        tatsu(['Warehouse 7, Shiomi. Lots of crates for a noodle-inspection company.', 'Here. For the petrol. And the nerves.']);
        save.story = Math.max(save.story, 2);
        passJob('Followed the van to a warehouse in Shiomi.', 22000);
      }
      return;
    }
    // drive the van
    const dtS = Math.max(dt, 1e-4);
    let target = job.fled ? 21 : 13;
    const here = pathAt(job.path, job.s, job.hint); job.hint = here.i;
    if (here.curve > 0.25) target = Math.min(target, job.fled ? 10 : 6.5);
    // signals: stop for red / amber
    if (!job.fled) for (const st of job.path.stops) {
      const ds = st.s - job.s; if (ds < 0.5 || ds > 30) continue;
      const sig = signalState(NODES[st.e.to], G.time)[st.e.axis];
      if (sig !== 'G' && !(sig === 'Y' && ds < 4)) target = Math.min(target, Math.max(0, Math.sqrt(2 * 3.2 * Math.max(0, ds - 1.2))));
      break;
    }
    // anything right in front (other cars, the player): slow, then nudge through after a long wait
    const fx = Math.sin(van.yaw), fz = Math.cos(van.yaw);
    let block = 99;
    for (const o of G.vehicles) {
      if (o === van || o.removed) continue;
      const rx = o.pos.x - van.pos.x, rz = o.pos.z - van.pos.z, fw = rx * fx + rz * fz;
      if (fw < 0 || fw > 16) continue;
      if (Math.abs(rx * fz - rz * fx) < 2.1) block = Math.min(block, fw - (o.halfL || 2.2) - van.halfL);
    }
    if (block < 10) {
      target = Math.min(target, Math.max(0, (block - 1.5) * 1.1));
      if (job.sp < 0.3) job.waitT += dt; else job.waitT = 0;
      if (job.waitT > 7) target = Math.max(target, 2.5);
    } else job.waitT = 0;
    job.sp = damp(job.sp, target, target < job.sp ? 3.5 : 1.2, dt);
    job.s += job.sp * dt;
    const np = pathAt(job.path, job.s, job.hint); job.hint = np.i;
    const yaw = dampAngle(van.yaw, np.yaw, 9, dtS);
    van.setPose(np.x, np.z, yaw, true); van.speed = job.sp; van.signal = 0;
    van.braking = target < job.sp - 0.5;
    if (job.s >= job.path.len - 0.3) {
      if (job.fled) { van.speed = 0; tatsu('They made you. Now they\'ll be careful. Wonderful.'); failJob('The van lost you.'); return; }
      job.phase = 'arrived'; job.t = 0; van.speed = 0; van.hazard = true; job.text = 'They\'ve stopped. Stay back.';
      return;
    }
    // suspicion + lost
    if (!job.fled) {
      // (v2: the hatch closes a gap in a heartbeat, so the comfortable band is wider and further back)
      if (d < 20) job.sus += (20 - d) / 20 * 34 * dt + 4 * dt;
      else if (d < 30) job.sus += 3 * dt;
      else if (d < 90) job.sus = Math.max(0, job.sus - 4 * dt);
      if (d > 110) job.lostT += dt; else job.lostT = Math.max(0, job.lostT - dt * 2);
      job.sus = clamp(job.sus, 0, 100);
      if (job.sus >= 100) {
        job.fled = true; job.text = 'They\'ve spotted you!'; van.horn = true;
        say('Van driver', 'We\'ve got a tail. Floor it.');
        failLater(2.5, 'The van made you and ran.', 'They made you. Now they\'ll be careful. Wonderful.');
      } else if (job.lostT > 9) { tatsu('You lost a grey van. In a city of grey vans. Fair, actually.'); failJob('You lost the van.'); return; }
      const bars = Math.round(job.sus / 10);
      job.text = d < 30 ? 'Too close — drop back!' : d > 90 ? 'Don\'t lose it — close up!' : 'Follow the grey van.';
      job.progress = `Suspicion ${'▮'.repeat(bars)}${'▯'.repeat(10 - bars)} ${Math.round(job.sus)}% · ${Math.round(d)} m`;
    }
  };
  job.onCrash = (imp, other) => {
    if (other === job.van && job.phase === 'tail' && !job.fled) { job.sus = 100; }
  };
  job.blips = () => { const v = job.van; if (v && !v.removed) blip(v.pos.x, v.pos.z, 'target', 'Grey van'); };
}
function contactSay(lines) { if (job && job.idx >= 4) kiriko(lines); else tatsu(lines); }
function failLater(t, text, line) { if (!job) return; job.failAt = job.t + t; job.failText = text; job.failLine = line; }

// ── 3. Repo ──
function startRepo() {
  beginJob({ kind: 'story', idx: 2, title: STORY_TITLES[2], intro: 'Take the coupe in Beni-kōji to the body shop. In one piece.', needVeh: false });
  tatsu(['A man owes me eleven months of tab. He also owns a sports coupe. Funny how that works out.',
    'It\'s in a coin parking in Beni-kōji. Bring it to Kagura Body Shop.', 'Seventy percent of it, minimum. The police will notice. Let them.']);
  const lot = PARKING[3];
  let spot = null;
  for (const sp of lot.spots) { if (!vehicles.nearestVehicle(sp.x, sp.z, 1.8)) { spot = sp; break; } }
  if (!spot) { spot = lot.spots[0]; const o = vehicles.nearestVehicle(spot.x, spot.z, 1.8); if (o && pv() !== o) vehicles.removeVehicle(o); }
  const car = vehicles.createVehicle('sport', spot.x, spot.z, spot.yaw, { parked: true, driver: null, color: 0x5b1f8c, plate: '紅 300 ら 8-08' });
  car.lightsOn = false; car.missionCar = true;
  Object.assign(job, { phase: 'find', car, mk: null, gm: null });
  job.vehs.push(car);
  job.text = 'Find the purple coupe in the Beni-kōji coin parking.';
  job.mk = jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.4, h: 7, glyph: '回' });
  job.tick = dt => {
    const car = job.car, v = pv();
    if (wrecked(car) || G.vehicles.indexOf(car) < 0) { tatsu('Seventy percent, I said. That was zero.'); failJob('The coupe is wrecked.'); return; }
    if (car.health < 70) { tatsu('He won\'t take it back like that. Neither will I.'); failJob('The coupe is too damaged (under 70%).'); return; }
    job.progress = `Coupe condition ${Math.round(car.health)}%`;
    if (job.phase === 'find') {
      if (job.mk) moveMarker(job.mk, car.pos.x, car.pos.z);
      if (v === car) {
        job.phase = 'deliver'; job.needVeh = true;
        if (job.mk) job.mk = dropMarker(job.mk);
        job.gm = jobMarker(POI.garage.x, POI.garage.z, { color: COL.garage, r: 3.4, h: 10, glyph: '修' });
        setHeatAtLeast(2, 'car theft');
        note('Alarm\'s gone. Get it to Kagura Body Shop — keep it above 70%.');
      }
      return;
    }
    if (v !== car) { job.text = 'Get back in the coupe.'; job.needVeh = true; }
    else job.text = 'Deliver the coupe to Kagura Body Shop.';
    if (v === car && pdist(POI.garage.x, POI.garage.z) < 5 && vSpeed(v) < 3) {
      const bonus = Math.round((car.health - 70) * 300);
      tatsu('He\'ll walk to work for a while. Good for his heart.');
      save.story = Math.max(save.story, 3);
      passJob(`Coupe delivered at ${Math.round(car.health)}%. Condition bonus ${yen(bonus)}.`, 30000 + bonus);
    }
  };
  // the needVeh timer should only count when out of THE car
  job.isInRightVeh = () => pv() === job.car;
  job.blips = () => {
    if (job.phase === 'find') blip(job.car.pos.x, job.car.pos.z, 'target', 'Coupe');
    else { blip(POI.garage.x, POI.garage.z, 'dropoff', 'Kagura Body Shop'); if (pv() !== job.car) blip(job.car.pos.x, job.car.pos.z, 'target', 'Coupe'); }
  };
}

// ── 4. Night Flight ──
const PICKUP = { x: POI.ramen.x, z: -81.6 };
const STATION_DROP = { x: 14, z: -252.2 };
function startNight() {
  beginJob({ kind: 'story', idx: 3, title: STORY_TITLES[3], intro: 'Get Tatsu to the station before the last train.', needVeh: false });
  tatsu(['Those crates were about me. The men in that van want my recipe, my stall and possibly my kidneys.',
    'The last train leaves Akarimachi at 0:40. I need to be on it.', 'Bring a car round the front. Don\'t stop for anything with a siren.']);
  Object.assign(job, { phase: 'getcar', ped: null, mk: null, timerArmed: false });
  job.text = 'Bring a car to the front of the stall.';
  job.ped = peds.spawnPed(POI.ramen.x, POI.ramen.z - 0.6, { role: 'passenger', yaw: Math.PI });
  job.cleanup = () => { if (job && job.ped) { peds.removePed(job.ped); job.ped = null; } };
  job.mk = jobMarker(PICKUP.x, PICKUP.z, { color: COL.mission, r: 3.0, h: 8, glyph: '辰' });
  job.tick = dt => {
    const v = pv();
    if (job.phase === 'getcar' || job.phase === 'pickup') {
      // round 3: cars can now hurt people — Tatsu knocked down (or worse) waiting at the stall ends the job (retry offered)
      if (job.pedHurt) { job.pedHurt = false; failJob('Tatsu was hit before he got in — the job is off.'); return; }
      job.phase = v ? 'pickup' : 'getcar';
      job.text = v ? 'Pick Tatsu up outside the stall.' : 'Bring a car to the front of the stall.';
      if (v && pdist(PICKUP.x, PICKUP.z) < 6 && vSpeed(v) < 2.5) {
        if (job.ped) { peds.removePed(job.ped); job.ped = null; }
        job.mk = dropMarker(job.mk);
        job.phase = 'lose'; job.needVeh = true; job.timer = 300; job.veh = v;   // (heat 4 now brings the helicopter: losing it takes longer than in v1)
        say(TATSU, ['Drive. The broth is in the boot. Don\'t brake hard.']);
        setHeatAtLeast(4, 'harbouring a fugitive chef');
        note('Lose the police completely, then make the last train.');
      }
      return;
    }
    if (job.phase === 'lose') {
      job.text = 'Lose the police.';
      job.progress = police.isEvading() ? 'They\'ve lost sight of you — stay out of the search circle' : `Heat ${Math.floor(G.heat)} · break their line of sight`;
      if (G.heat < 1) {
        job.phase = 'station';
        job.mk = jobMarker(STATION_DROP.x, STATION_DROP.z, { color: COL.mission, r: 3.4, h: 11, glyph: '駅' });
        tatsu(pick(['That siren was for us, wasn\'t it. Lovely.', 'Quiet again. Station, please. Gently.']));
        note('Clean. Now the station — Akarimachi, north side.');
      }
      return;
    }
    if (job.phase === 'station') {
      if (G.heat >= 1) {
        job.phase = 'lose'; job.mk = dropMarker(job.mk);
        tatsu('They\'re back. Lose them before the platform.');
        return;
      }
      job.text = 'Get Tatsu to Akarimachi Station.';
      job.progress = Math.round(pdist(STATION_DROP.x, STATION_DROP.z)) + ' m to the station';
      if (v && pdist(STATION_DROP.x, STATION_DROP.z) < 6 && vSpeed(v) < 3) {
        tatsu(['Thank you, kid. Keep the stall. The sign looks good at night.',
          'If anyone asks, I went to see my sister in the mountains. I don\'t have a sister.']);
        save.story = Math.max(save.story, 4);
        passJob('Tatsu made the last train. The stall is yours now.', 40000);
        chapterAt = G.time + 6;   // chapter-one card + the call from Kiriko once the pass slab has had its moment
      }
    }
  };
  job.onTimeout = () => { tatsu('…And that was the last train. I\'ll sleep in the stall. Again.'); failJob('Missed the last train.'); };
  job.blips = () => {
    if (job.phase === 'getcar' || job.phase === 'pickup') blip(PICKUP.x, PICKUP.z, 'pickup', 'Tatsu');
    else if (job.phase === 'station') blip(STATION_DROP.x, STATION_DROP.z, 'dropoff', 'Akarimachi Station');
  };
}
// ═════════════════════════ story, chapter two: Kiriko's four jobs (met inside Bar Lighthouse) ═════════════════════════
// Kiriko 霧子 ran the pit wall for a works rally team until the team folded; now she fixes things for people from the
// corner stool of Bar Lighthouse. She heard who drove Tatsu to the last train.
let promptStr = null;         // "E — …" prompt for the HUD while a mission person is in reach (reset every frame)
function inRoom(room) {
  const p = G.player; if (!p || !room) return false;
  if (p.room === room) return true;
  return LAY.roomAt ? LAY.roomAt(p.pos.x, p.pos.z, p.pos.y ?? 0.15) === room : false;
}
/** Make room at a kerb stop: parked strangers' cars standing there are towed (never owned / mission / starter cars). */
function clearKerb(x, z, r = 3.2) {
  for (let k = 0; k < 3; k++) {
    const o = vehicles.nearestVehicle(x, z, r);
    if (!o || o === pv() || o.owned || o.missionCar || o.starter || o.driver === 'police') return;
    vehicles.removeVehicle(o);
  }
}
function jobCar(type, sp, opts = {}) {
  if (!vehicles.VEHICLE_SPECS || !vehicles.VEHICLE_SPECS[type]) type = opts.alt || 'sport';
  clearKerb(sp.x, sp.z);
  const v = vehicles.createVehicle(type, sp.x, sp.z, sp.yaw, { parked: true, driver: null, ...(opts.color != null ? { color: opts.color } : {}), ...(opts.plate ? { plate: opts.plate } : {}) });
  v.missionCar = true; v.lightsOn = false;
  if (job) job.vehs.push(v);
  return v;
}
/** Where a job's first car waits: by the contact's door, or — on a retry far from there — at the nearest kerb. */
function startKerb(x, z, along) {
  const p = ppos();
  if (quietTatsu && p && Math.hypot(p.x - x, p.z - z) > 120) return kerbNear(p.x, p.z, 6);
  return kerbNear(x, z, along);
}
function barDoor() { const r = contactRoom; return r && r.door ? r.door : { x: 96.45, z: -38.76, nx: -1, nz: 0 }; }
/** A pavement point beside a room door (marker / blip place that keeps the doorway itself clear). */
function besideDoor(room, out = 2.0, side = 4.2) {
  const d = room && room.door; if (!d) return null;
  const sx = -d.nz, sz = d.nx;
  for (const sg of [1, -1]) {
    const x = d.x + d.nx * out + sx * side * sg, z = d.z + d.nz * out + sz * side * sg;
    if (surfaceAt(x, z) !== 'road' && !isBlocked(x, z, 0.3)) return { x, z };
  }
  return { x: d.x + d.nx * (out + 1.5) + sx * side, z: d.z + d.nz * (out + 1.5) + sz * side };
}

// ── 5. Opening Flowers ──
function startFlowers() {
  beginJob({ kind: 'story', idx: 4, title: STORY_TITLES[4], intro: 'Four flower stands to four shops, on the scooter, before the petals go.', needVeh: false });
  kiriko(['Four shops on this ward opened, or survived another year. Either way, they get flowers from me.',
    'The scooter outside is yours for the night. Stop at each shop with the lit OPEN sign — they\'ll come out for them.',
    'Petals bruise. So do I, when people are late.']);
  const bd = barDoor();
  const sp = startKerb(bd.x, bd.z, 7);
  const type = vehicles.VEHICLE_SPECS && vehicles.VEHICLE_SPECS.scooter ? 'scooter' : 'keitruck';
  const ride = jobCar(type, sp, { color: 0xf1ede2, alt: 'keitruck' });
  // the four shops: every street room with an OPEN sign except the bar, the flat, the tower lobby, the ramen shop and the
  // showroom (they have their own stories); nearest-neighbour order from the scooter
  const pool = streetRooms().filter(r => !['bar', 'apartment', 'lobby', 'ramen', 'dealer'].includes(r.kind) && !(r.data && r.data.custom) && !inTowerLot(r.door.x, r.door.z, 2));
  const stops = []; let x = sp.x, z = sp.z, route = 0;
  while (stops.length < 4 && pool.length) {
    let bi = 0, bdd = 1e9; pool.forEach((r, i) => { const d = Math.hypot(r.door.x - x, r.door.z - z); if (d < bdd) { bdd = d; bi = i; } });
    const r = pool.splice(bi, 1)[0], k = kerbNear(r.door.x, r.door.z, 6);
    k.name = `${r.jp || ''} ${r.name || r.kind}`.trim(); k.room = r;
    route += Math.hypot(k.x - x, k.z - z) * 1.35; x = k.x; z = k.z; stops.push(k);
  }
  while (stops.length < 4) { // fewer shops than expected: shop-front addresses instead
    const k = randomSpot(x, z, 80, 220, stops); k.name = ADDRESSES[(stops.length * 7) % ADDRESSES.length];
    route += Math.hypot(k.x - x, k.z - z) * 1.35; x = k.x; z = k.z; stops.push(k);
  }
  Object.assign(job, { phase: 'getride', ride, stops, k: 0, petals: 100, mk: null, budget: Math.round(route / 9.5 + 40) });   // scooter ≈ 34 km/h average stop to stop (tops out near 100 km/h)
  job.text = 'Get on the scooter outside the bar.';
  job.mk = jobMarker(ride.pos.x, ride.pos.z, { color: COL.kiriko, r: 1.4, h: 6, glyph: '花' });
  job.isInRightVeh = () => pv() === job.ride;
  job.tick = dt => {
    const r = job.ride, v = pv();
    if (wrecked(r) || G.vehicles.indexOf(r) < 0) { kiriko('Flowers go on the scooter, not under it.'); failJob('The scooter is wrecked.'); return; }
    if (job.phase === 'getride') {
      if (job.mk) moveMarker(job.mk, r.pos.x, r.pos.z);
      if (v === r) {
        job.phase = 'ride'; job.needVeh = true; job.timer = job.budget;
        job.mk = dropMarker(job.mk); showStop();
        note('The clock is running. Stop at each shop with the lit OPEN sign.');
      }
      return;
    }
    const st = job.stops[job.k], d = pdist(st.x, st.z);
    job.text = v === r ? 'Flowers for ' + st.name + '.' : 'Back on the scooter.';
    job.progress = `Stand ${job.k + 1}/4 · petals ${Math.round(job.petals)}% · ${Math.round(d)} m`;
    if (v === r && d < 5 && vSpeed(v) < 2.5) {
      job.k++;
      say(st.room ? 'Shopkeeper' : 'Customer', pick(['From Kiriko? Then I owe her a favour. Again.', 'They\'re beautiful. Tell her we\'re still open.',
        'Put them by the door, where the street can see.', 'Flowers. From her. Should I be worried?', 'Ah! Customers love a flower stand.']));
      if (job.k >= 4) {
        const bonus = Math.round(job.timer * 40 + job.petals * 60);
        kiriko(job.petals > 80 ? 'Not a petal out of place. You can come back.' : 'They arrived. Most of them in one piece.');
        save.story = Math.max(save.story, 5);
        passJob(`Four flower stands delivered, petals ${Math.round(job.petals)}%. Bonus ${yen(bonus)}.`, 18000 + bonus);
        return;
      }
      note(`Delivered. Next: ${job.stops[job.k].name}.`);
      showStop();
    }
  };
  job.onCrash = imp => {
    if (job.phase !== 'ride') return;
    const loss = clamp(imp * 2.4, 3, 30);
    job.petals = Math.max(0, job.petals - loss);
    if (job.petals <= 20) { kiriko('That\'s not a flower stand any more. That\'s compost.'); failJob('The flowers are ruined.'); return; }
    if (loss > 8) G.toast('花びらが散った', `Petals everywhere · ${Math.round(job.petals)}% left`, 1800);
  };
  job.onTimeout = () => { kiriko('The shops closed. Flowers on a shutter look like a funeral.'); failJob('Too late — the shops closed.'); };
  function showStop() {
    const st = job.stops[job.k];
    if (job.mk) dropMarker(job.mk);
    job.mk = jobMarker(st.x, st.z, { color: COL.drop, r: 2.8, h: 8, glyph: '花' });
  }
  job.blips = () => {
    if (job.phase === 'getride') { blip(job.ride.pos.x, job.ride.pos.z, 'target', 'Scooter'); return; }
    const st = job.stops[job.k]; if (st) blip(st.x, st.z, 'dropoff', st.name);
    if (pv() !== job.ride) blip(job.ride.pos.x, job.ride.pos.z, 'target', 'Scooter');
  };
}

// ── 6. Sky Deck ──
function startSkyDeck() {
  beginJob({ kind: 'story', idx: 5, title: STORY_TITLES[5], intro: 'A meeting at the top of Akari Tower, then a fast run across the ward.', needVeh: false });
  kiriko(['A client wants to hand me an envelope, eighty-six metres up. Clients like views. I like envelopes.',
    'Akari Tower, by the scramble. Lift to the sky deck. He\'ll find you.',
    'There\'s a coupe outside the lobby. The envelope has to be across the ward before the ferry office shuts — use the nitro.']);
  const lobby = roomOf('lobby'), deck = roomOf('skydeck');
  const lifts = (LAY.SPOTS || []).filter(s => s && s.kind === 'lift');
  const liftUp = lobby ? lifts.find(s => s.room === lobby.id) : null, liftDown = deck ? lifts.find(s => s.room === deck.id) : null;
  const lobbyDoor = lobby && lobby.door ? lobby.door : { x: -12.2, z: -17.67, nx: 1, nz: 0 };
  const car = jobCar('sport', kerbNear(lobbyDoor.x, lobbyDoor.z, 9), { color: 0x1d3f7a, plate: '灯 330 き 6-21' });
  // the meeting room: the sky deck when the lift exists, else the lobby itself
  const up = !!(deck && liftUp);
  const meetRoom = up ? deck : lobby;
  const arrive = up && liftUp.data && Number.isFinite(liftUp.data.x) ? { x: liftUp.data.x, z: liftUp.data.z } : liftDown ? { x: liftDown.x, z: liftDown.z } : null;
  const dest = kerbNear(150, 247.75, 0);
  dest.name = '汐見フェリー事務所 Shiomi Ferry Office';
  const outside = besideDoor(lobby) || { x: lobbyDoor.x + 3, z: lobbyDoor.z + 4 };
  Object.assign(job, { phase: meetRoom ? 'tower' : 'car', lobby, deck, meetRoom, liftUp, liftDown, car, dest, outside, arrive, up,
    client: null, cpt: null, liftT: 0, mk: null, failCar: false });
  job.mk = meetRoom ? jobMarker(outside.x, outside.z, { color: COL.kiriko, r: 1.3, h: 12, glyph: '塔' }) : jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.2, h: 6, glyph: '車' });
  job.cleanup = () => { if (job && job.client) { try { peds.removeStatic?.(job.client); } catch (e) { /* */ } job.client = null; } };
  job.isInRightVeh = () => job.phase !== 'run' || pv() === job.car;
  const liftFallback = (spot, dt) => { // venues.js runs the lift; if nothing happens after a few seconds at the doors, the lift "arrives" anyway
    if (!spot || pv()) { job.liftT = 0; return; }
    if (pdist(spot.x, spot.z) < 1.6) {
      job.liftT += dt;
      if (job.liftT > 4 && spot.data && Number.isFinite(spot.data.x) && player.teleport) {
        job.liftT = 0; player.teleport(spot.data.x, spot.data.z, spot.data.yaw || 0, spot.data.y);
        G.toast('エレベーター', 'The lift doors open.', 1600);
      }
    } else job.liftT = 0;
  };
  job.tick = dt => {
    const car = job.car, v = pv(), p = G.player;
    if (wrecked(car) || G.vehicles.indexOf(car) < 0) { kiriko('The coupe was the fast part of the plan.'); failJob('The coupe is wrecked.'); return; }
    if (job.phase === 'tower') {
      job.text = 'Go to the lobby of Akari Tower, by the scramble (walk in).';
      job.progress = inRoom(job.lobby) ? null : Math.round(pdist(job.outside.x, job.outside.z)) + ' m';
      if (inRoom(job.lobby) || inRoom(job.meetRoom)) { job.phase = job.up ? 'lift' : 'meet'; job.mk = dropMarker(job.mk); }
      return;
    }
    if (job.phase === 'lift') {
      job.text = 'Take the lift to the sky deck — E at the lift doors.';
      job.progress = null;
      if (inRoom(job.deck) || (p && p.pos.y > job.deck.y - 4)) { job.phase = 'meet'; return; }
      if (!inRoom(job.lobby)) { job.phase = 'tower'; job.mk = jobMarker(job.outside.x, job.outside.z, { color: COL.kiriko, r: 1.3, h: 12, glyph: '塔' }); return; }
      liftFallback(job.liftUp, dt);
      return;
    }
    if (job.phase === 'meet') {
      if (!job.cpt) {
        job.cpt = freeRoomPoint(job.meetRoom, { minIn: job.meetRoom.door ? 2.5 : 0, from: job.arrive, face: job.arrive, far: true, avoid: job.arrive ? [job.arrive] : [] })
          || { x: job.meetRoom.cx, z: job.meetRoom.cz, yaw: 0, y: job.meetRoom.y };
        job.client = spawnPerson(job.cpt.x, job.cpt.z, job.cpt.yaw, { pose: 'stand', y: job.meetRoom.y, look: { outfit: 'suit', seed: 6021 }, glance: true });
      }
      const d = pdist(job.cpt.x, job.cpt.z);
      job.text = 'Find the man in the grey suit by the glass.';
      job.progress = Math.round(d) + ' m';
      if (!inRoom(job.meetRoom) && !(p && job.up && p.pos.y > job.deck.y - 4)) { job.text = 'Back to the meeting — take the lift up.'; if (job.up && inRoom(job.lobby)) liftFallback(job.liftUp, dt); return; }
      if (d < 1.8 && !v && !G.modal) {
        missionKeyBusy = true;
        promptStr = 'E  受け取る  Take the envelope';
        if (G.input && G.input.actHit('accept')) {
          say('Client', ['Kiriko sends a kid. She always did like rookies.', 'Ferry office, Shiomi pier, before it shuts. It doesn\'t open again for anyone.']);
          job.phase = job.up ? 'down' : 'car';
          if (!job.up) job.mk = jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.2, h: 6, glyph: '車' });
          note('Envelope in your jacket. Down to the coupe — the clock starts when you drive.');
        }
      }
      return;
    }
    if (job.phase === 'down') {
      job.text = 'Take the lift back down — the coupe waits outside.';
      job.progress = null;
      if (!inRoom(job.deck) && !(p && p.pos.y > job.deck.y - 4)) {
        job.phase = 'car'; job.mk = jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.2, h: 6, glyph: '車' });
        return;
      }
      liftFallback(job.liftDown, dt);
      return;
    }
    if (job.phase === 'car') {
      job.text = 'Get in the blue coupe outside the lobby.';
      job.progress = Math.round(pdist(car.pos.x, car.pos.z)) + ' m';
      if (job.mk) moveMarker(job.mk, car.pos.x, car.pos.z);
      if (v === car) {
        let dist = Math.hypot(job.dest.x - car.pos.x, job.dest.z - car.pos.z) * 1.3;
        try { const rt = LAY.roadRoute ? LAY.roadRoute(car.pos.x, car.pos.z, job.dest.x, job.dest.z) : null; if (rt && rt.dist > 0) dist = rt.dist; } catch (e) { /* */ }
        job.phase = 'run'; job.needVeh = true; job.veh = car;
        job.timer = Math.round(dist / 22 + 10);  // ≈ 80 km/h average from a standstill through the scramble: needs the nitro
        job.mk = dropMarker(job.mk);
        job.mk = jobMarker(job.dest.x, job.dest.z, { color: COL.drop, r: 3.4, h: 11, glyph: '届' });
        note('Shift / N — nitro. The ferry office shuts in ' + job.timer + ' s.');
      }
      return;
    }
    // run
    const d = pdist(job.dest.x, job.dest.z);
    job.text = v === car ? 'Get the envelope to the Shiomi ferry office.' : 'Back in the coupe!';
    job.progress = `${Math.round(d)} m · nitro ${Math.round((car.nitro ?? 0) * 100)}%`;
    if (v === car && d < 6 && vSpeed(v) < 3) {
      const bonus = Math.round(job.timer * 180);
      kiriko(job.timer > 10 ? 'Early. He\'ll think we\'re showing off. We are.' : 'Through the door as the shutter came down. Stylish.');
      save.story = Math.max(save.story, 6);
      passJob(`Envelope delivered with ${Math.round(job.timer)} s to spare. Bonus ${yen(bonus)}.`, 26000 + bonus);
    }
  };
  job.onTimeout = () => { kiriko('The shutter\'s down. The envelope can sleep at my bar.'); failJob('The ferry office closed.'); };
  job.blips = () => {
    if (job.phase === 'tower') blip(job.outside.x, job.outside.z, 'target', 'Akari Tower lobby');
    else if (job.phase === 'meet' && job.cpt) blip(job.cpt.x, job.cpt.z, 'target', 'Client');
    else if (job.phase === 'car' || job.phase === 'down') blip(job.car.pos.x, job.car.pos.z, 'target', 'Blue coupe');
    else if (job.phase === 'run') { blip(job.dest.x, job.dest.z, 'dropoff', job.dest.name); if (pv() !== job.car) blip(job.car.pos.x, job.car.pos.z, 'target', 'Blue coupe'); }
  };
}

// ── 7. Delivery Day ──
const _rv = { x: 0, z: 0 };
function rivalSpawn(R, tgt) {
  // behind the player's car on the road, out of the way of the camera
  const bx = tgt.pos.x - Math.sin(tgt.yaw) * 48, bz = tgt.pos.z - Math.cos(tgt.yaw) * 48;
  const sp = kerbNear(bx, bz, 0);
  const yaw = Math.atan2(tgt.pos.x - sp.x, tgt.pos.z - sp.z);
  clearKerb(sp.x, sp.z, 3);
  if (!R.v || R.v.removed) {
    const type = vehicles.VEHICLE_SPECS && vehicles.VEHICLE_SPECS.sport ? 'sport' : 'sedan';
    R.v = vehicles.createVehicle(type, sp.x, sp.z, yaw, { driver: 'ai', color: 0x111214, plate: '紅 500 わ 4-04' });
    R.v.missionCar = true; R.v.lightsOn = true; R.v.rival = true;
    if (job) job.vehs.push(R.v);
  } else R.v.setPose(sp.x, sp.z, yaw);
  // come in rolling at the job car's pace (v._u is the physics' own forward speed; harmless if a future vehicles.js renames it)
  const ts = Math.min(vSpeed(tgt), 45), v = R.v;
  v.speed = ts; v.vel && v.vel.set(Math.sin(yaw) * ts, 0, Math.cos(yaw) * ts); if ('_u' in v) { v._u = ts; v._sleep = false; }
  R.route = null; R.t = 0; R.stuck = 0; R.rev = 0;
}
function rivalDrive(R, dt, tgt) {
  const v = R.v; if (!v || v.removed || wrecked(v)) return;
  const c = v.controls; if (!c) return;
  v.parked = false; if (v.driver !== 'ai') v.driver = 'ai';
  const ts = vSpeed(tgt), fx = Math.sin(tgt.yaw), fz = Math.cos(tgt.yaw);
  const rel = (v.pos.x - tgt.pos.x) * fx + (v.pos.z - tgt.pos.z) * fz;           // + = rival ahead of the job car
  const lat = Math.abs((v.pos.x - tgt.pos.x) * fz - (v.pos.z - tgt.pos.z) * fx);
  // behind: aim just ahead of the job car; in front (it got past): hold the job car's line 20 m ahead of itself, to block
  const lead = rel > 3 && lat < 8 ? rel + 20 : clamp(ts * 0.9, 6, 24);
  _rv.x = tgt.pos.x + fx * lead; _rv.z = tgt.pos.z + fz * lead;
  const dx = _rv.x - v.pos.x, dz = _rv.z - v.pos.z, dT = Math.hypot(dx, dz);
  const dP = Math.hypot(tgt.pos.x - v.pos.x, tgt.pos.z - v.pos.z);
  // far away / lost: come back in behind (out of the chase camera's view: 48 m back)
  if (dP > 170 || (dP > 90 && rel < -60)) { rivalSpawn(R, tgt); return; }
  R.t -= dt;
  if (R.t <= 0) { R.t = 0.6; try { R.route = dT > 30 && LAY.roadRoute ? LAY.roadRoute(v.pos.x, v.pos.z, _rv.x, _rv.z) : null; } catch (e) { R.route = null; } R.k = 1; }
  let tx = _rv.x, tz = _rv.z;
  if (R.route && dT > 30) {
    for (let k = R.k; k < R.route.length; k++) { const q = R.route[k]; if (Math.hypot(q.x - v.pos.x, q.z - v.pos.z) > 10) { tx = q.x; tz = q.z; R.k = k; break; } }
  }
  const dyaw = angleDiff(v.yaw, Math.atan2(tx - v.pos.x, tz - v.pos.z));
  let want = ts + 9 + clamp((dP - 30) * 0.15, 0, 18);                             // catches up from behind
  if (rel > 3 && lat < 8) want = rel < 26 && lat < 3 ? ts * 0.45 : ts * 0.8;      // in front: brake-check to block
  if (Math.abs(dyaw) > 0.7) want = Math.min(want, 15);
  want = Math.min(want, 62);
  if (R.rev > 0) { R.rev -= dt; c.throttle = -1; c.steer = dyaw > 0 ? 1 : -1; c.handbrake = false; return; }
  c.steer = clamp(-dyaw * 2.2, -1, 1);
  const sp = vSpeed(v);
  c.throttle = sp < want ? 1 : sp > want + 3 ? -0.9 : 0.15;
  c.handbrake = false; c.horn = dP < 12 && Math.random() < 0.02;
  if (sp < 1.2 && c.throttle > 0) { R.stuck += dt; if (R.stuck > 2.2) { R.stuck = 0; R.rev = 1.1; R.fails = (R.fails || 0) + 1; if (R.fails > 3) { R.fails = 0; rivalSpawn(R, tgt); } } }
  else R.stuck = Math.max(0, R.stuck - dt);
}
function startDelivery() {
  beginJob({ kind: 'story', idx: 6, title: STORY_TITLES[6], intro: 'A customer\'s supercar, from the showroom to the far side of the ward. Not a scratch.', needVeh: false });
  kiriko(['Shiomi Motors sold a supercar to a man who won\'t drive it through Beni-kōji himself. Sensible.',
    'Collect it at the showroom door, deliver it to his garage on the far side. Not a scratch on it.',
    'One more thing. An old rival of mine heard about the car. He drives a black coupe and he hates me.']);
  const dealer = roomOf('dealer');
  const door = dealer && dealer.door ? dealer.door : { x: 48.78, z: 172.2, nx: 0, nz: -1 };
  const car = jobCar('supercar', kerbNear(door.x, door.z, 10), { color: 0xece8de, plate: '汐見 300 す 1-01', alt: 'sport' });
  // the far side: the candidate garage farthest from the showroom
  const C = [[-215, -200], [215, -205], [-205, -215], [205, 205]];
  let bc = C[0], bdd = -1; for (const q of C) { const d = Math.hypot(q[0] - door.x, q[1] - door.z); if (d > bdd) { bdd = d; bc = q; } }
  const dest = kerbNear(bc[0], bc[1], 0); dest.name = 'ガレージ北斗 Garage Hokuto';
  Object.assign(job, { phase: 'collect', car, dest, rival: { v: null }, mk: null, outside: besideDoor(dealer) });
  job.text = 'Collect the white supercar at the Shiomi Motors showroom.';
  job.mk = jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.4, h: 7, glyph: '納' });
  job.isInRightVeh = () => pv() === job.car;
  job.tick = dt => {
    const car = job.car, v = pv();
    if (wrecked(car) || G.vehicles.indexOf(car) < 0) { kiriko('Shiomi Motors will be sending me the bill. Framed.'); failJob('The supercar is wrecked.'); return; }
    if (car.health < 75) { kiriko('"Not a scratch," I said. That\'s a scratch you could park a scooter in.'); failJob('The supercar is badly scratched (under 75%).'); return; }
    if (job.phase === 'collect') {
      if (job.mk) moveMarker(job.mk, car.pos.x, car.pos.z);
      job.progress = Math.round(pdist(car.pos.x, car.pos.z)) + ' m';
      if (v === car) {
        job.phase = 'drive'; job.needVeh = true; job.veh = car;
        let dist = Math.hypot(job.dest.x - car.pos.x, job.dest.z - car.pos.z) * 1.3;
        try { const rt = LAY.roadRoute ? LAY.roadRoute(car.pos.x, car.pos.z, job.dest.x, job.dest.z) : null; if (rt && rt.dist > 0) dist = rt.dist; } catch (e) { /* */ }
        job.timer = Math.round(dist / 13 + 40);
        job.mk = dropMarker(job.mk);
        job.mk = jobMarker(job.dest.x, job.dest.z, { color: COL.drop, r: 3.4, h: 10, glyph: '納' });
        job.rivalAt = job.t + 7;
        note('Keep it above 75%. Garage Hokuto, far side of the ward.');
      }
      return;
    }
    if (job.rivalAt != null && job.t >= job.rivalAt) {
      job.rivalAt = null; rivalSpawn(job.rival, car);
      say('Black coupe', pick(['Kiriko\'s errand boy in a white supercar? Let\'s see how white it stays.', 'Nice car. Shame about the paint.']));
      G.toast('黒いクーペ', 'A black coupe is after the car — don\'t let it touch you', 2600);
    }
    if (job.rival.v && v === car) rivalDrive(job.rival, dt, car);
    else if (job.rival.v && job.rival.v.controls) { const c = job.rival.v.controls; c.throttle = vSpeed(job.rival.v) > 1 ? -1 : 0; c.steer = 0; }
    const d = pdist(job.dest.x, job.dest.z);
    job.text = v === car ? 'Deliver the supercar to Garage Hokuto — not a scratch.' : 'Get back in the supercar.';
    job.progress = `Condition ${Math.round(car.health)}% · ${Math.round(d)} m`;
    if (v === car && d < 6 && vSpeed(v) < 3) {
      const bonus = Math.round((car.health - 75) * 320);
      kiriko(car.health > 97 ? 'Showroom fresh. He\'ll never know what it went through.' : 'He\'ll notice. He\'ll be too happy to say anything.');
      save.story = Math.max(save.story, 7);
      passJob(`Supercar delivered at ${Math.round(car.health)}%. Condition bonus ${yen(bonus)}.`, 32000 + bonus);
    }
  };
  job.onTimeout = () => { kiriko('The customer gave up waiting and bought another one. Rich people.'); failJob('The customer stopped waiting.'); };
  job.blips = () => {
    if (job.phase === 'collect') { blip(job.car.pos.x, job.car.pos.z, 'target', 'White supercar'); return; }
    blip(job.dest.x, job.dest.z, 'dropoff', job.dest.name);
    if (pv() !== job.car) blip(job.car.pos.x, job.car.pos.z, 'target', 'White supercar');
    const r = job.rival.v; if (r && !r.removed) blip(r.pos.x, r.pos.z, 'police', 'Black coupe', '#ff3b3b');
  };
}

// ── 8. Last Lap ──
const LAST_LAP_T = 100;   // a clean supercar lap ≈ 55 s; this leaves room for roadblocks and the helicopter
function startLastLap() {
  beginJob({ kind: 'story', idx: 7, title: STORY_TITLES[7], intro: 'One last lap of the ring roads in Kiriko\'s old team car. The helicopter will be watching.', needVeh: false });
  kiriko(['The team folded the night we set the ring-road record. Nobody ever saw it. I\'d like someone to.',
    'My old team car is outside. Canal Sprint start, one lap, under a minute forty.',
    'The police will come. The helicopter will come. That\'s the audience.']);
  const bd = barDoor();
  const car = jobCar('supercar', startKerb(bd.x, bd.z, -8), { color: 0xc8102e, plate: '霧 1 り 77-77', alt: 'sport' });
  Object.assign(job, { phase: 'getcar', car, cp: 0, mk: null, mk2: null, last: 4, el: 0, veh: null });
  job.text = 'Take Kiriko\'s red car (or any car) to the Canal Sprint start.';
  job.mk = jobMarker(car.pos.x, car.pos.z, { color: COL.target, r: 2.2, h: 6, glyph: '霧' });
  job.tick = dt => {
    const v = pv();
    if (job.phase === 'getcar' || job.phase === 'tostart') {
      job.phase = v ? 'tostart' : 'getcar';
      if (job.phase === 'getcar') {
        if (job.mk && !job.car.removed) moveMarker(job.mk, job.car.pos.x, job.car.pos.z);
        job.text = 'Take Kiriko\'s red car (or any car) to the Canal Sprint start.';
        job.progress = null;
        return;
      }
      if (!job.mk2) { job.mk = dropMarker(job.mk); job.mk2 = jobMarker(POI.race.x, POI.race.z, { color: COL.race, r: 4.5, h: 12, glyph: '競' }); }
      job.text = 'Drive into the Canal Sprint start ring.';
      job.progress = Math.round(pdist(POI.race.x, POI.race.z)) + ' m';
      if (pdist(POI.race.x, POI.race.z) < 5.5) {
        job.mk2 = dropMarker(job.mk2);
        job.phase = 'count'; job.t = 0; job.veh = v; job.needVeh = true; v.setPose(POI.race.x, POI.race.z, POI.race.yaw);
        job.text = 'Get ready…';
      }
      return;
    }
    if (job.phase === 'count') {
      if (v === job.veh) v.setPose(POI.race.x, POI.race.z, POI.race.yaw);
      const n = 3 - Math.floor(job.t);
      if (n !== job.last && n >= 1) { job.last = n; G.toast(String(n), '', 800); }
      job.progress = 'Starting in ' + Math.max(1, n);
      if (job.t >= 3) {
        job.phase = 'race'; job.timer = LAST_LAP_T; G.toast('GO!', 'スタート · the helicopter is up', 1200);
        setHeatAtLeast(4, 'one last lap');
        showCp();
      }
      return;
    }
    job.el += dt;
    const c = RACE_CP[job.cp], fin = job.cp === RACE_CP.length - 1;
    let heli = null; try { heli = police.getHeli ? police.getHeli() : null; } catch (e) { heli = null; }
    job.text = v !== job.veh ? 'Get back in your car!' : fin ? 'Back to the start line!' : 'Hit the checkpoints — the helicopter is filming.';
    job.progress = `CP ${job.cp + 1}/${RACE_CP.length} · ${fmtT(job.el)}` + (heli ? ' · ヘリ overhead' : ` · heat ${Math.floor(G.heat)}`);
    if (v === job.veh && pdist(c[0], c[1]) < (fin ? 8 : 11)) {
      job.cp++;
      if (job.cp >= RACE_CP.length) {
        const t = job.el;
        try { police.clearHeat(); } catch (e) { G.heat = 0; }
        kiriko(['I saw it. Every corner.', 'The helicopter has it on tape, too. Best record we ever kept.']);
        save.story = STORY_N;
        passJob(`Lap in ${fmtT(t)} with the helicopter overhead. The police lose interest — Kiriko made a call.`, 40000);
        endingAt = G.time + 8;   // the end card once the pass slab has had its moment
        return;
      }
      showCp();
    }
  };
  job.onTimeout = () => { kiriko('A minute forty came and went. The helicopter got a nice tour, though.'); failJob('Too slow — the lap took longer than 1:40.'); };
  job.blips = () => {
    if (job.phase === 'getcar') { if (!job.car.removed) blip(job.car.pos.x, job.car.pos.z, 'target', 'Kiriko\'s car'); return; }
    if (job.phase === 'tostart' || job.phase === 'count') { blip(POI.race.x, POI.race.z, 'race', 'Canal Sprint start'); return; }
    const c = RACE_CP[job.cp]; if (c) blip(c[0], c[1], 'race', 'Checkpoint');
    const n = RACE_CP[job.cp + 1]; if (n) blip(n[0], n[1], 'race', 'Next', '#2a8a99');
  };
  function showCp() {
    if (job.mk) job.mk = dropMarker(job.mk); if (job.mk2) job.mk2 = dropMarker(job.mk2);
    const c = RACE_CP[job.cp], n = RACE_CP[job.cp + 1], fin = job.cp === RACE_CP.length - 1;
    job.mk = jobMarker(c[0], c[1], { color: fin ? 0xffffff : COL.race, r: fin ? 5 : 6.5, h: 10, glyph: fin ? '決' : String(job.cp + 1) });
    job.mk2 = n ? jobMarker(n[0], n[1], { color: COL.race, r: 4, h: 5, int: 1.1 }) : null;
  }
}
const STORY_START = [startDemae, startTail, startRepo, startNight, startFlowers, startSkyDeck, startDelivery, startLastLap];

// ═════════════════════════ side jobs ═════════════════════════
// ── Taxi ──
const PAX_LINES = {
  board: ['Akarimachi, please. And no talking.', 'Can you hurry? My cat\'s judging me.', 'Is that a dent? Never mind. Drive.', 'Take the scenic route. I mean the fast one.',
    'My boss thinks I\'m already there.', 'Please don\'t use the radio for the ballads.'],
  crash: ['I felt that in my teeth!', 'Do they let you drive like this?', 'My coffee! My shirt! My coffee!', 'This is going on the review.'],
  good: ['Smooth. Here, keep the change.', 'Faster than the train. Thanks!', 'You\'re hired. As what, I don\'t know.'],
  bad: ['I\'m paying for the ride, not the experience.', 'Next time I\'ll walk. It\'ll be faster.', 'Fare. No tip. You know why.'],
};
function startTaxi() {
  beginJob({ kind: 'taxi', title: 'タクシー Taxi', intro: 'Pick up fares. T to stop.', needVeh: true });
  Object.assign(job, { phase: 'seek', streak: 0, earned: 0, ped: null, pk: null, dest: null, mk: null, fareT: 0, veh: pv() });
  job.cleanup = () => { if (job.ped) { peds.removePed(job.ped); job.ped = null; } if (job.veh) job.veh.vacant = true; };
  newFare();
  job.tick = dt => {
    const v = pv();
    if (v !== job.veh) { job.text = 'Get back in your taxi.'; return; }
    job.mult = Math.min(1.25, 1 + 0.05 * job.streak);
    if (job.phase === 'seek') {
      if (job.ped && (job.ped.state === 'gone' || job.ped.role !== 'passenger')) { job.ped = null; newFare(); return; }
      const px = job.ped ? job.ped.x : job.pk.sx, pz = job.ped ? job.ped.z : job.pk.sz;
      if (job.mk) moveMarker(job.mk, px, pz);
      // the passenger waits on the sidewalk beside a kerb stop: stopping at either counts
      const d = Math.min(pdist(px, pz), pdist(job.pk.x, job.pk.z) + 1);
      job.text = 'Pick up the passenger.';
      job.progress = `${Math.round(d)} m · chain ×${job.mult.toFixed(1)} · earned ${yen(job.earned)}`;
      if (d < 7.5 && vSpeed(v) < 2.5) { job.phase = 'board'; job.t = 0; }
      return;
    }
    if (job.phase === 'board') {
      job.text = 'Passenger getting in…'; // (job.t advances in update())
      if (vSpeed(v) > 3) { job.phase = 'seek'; return; }
      if (job.t > 1.1) {
        if (job.ped) { peds.removePed(job.ped); job.ped = null; }
        job.mk = dropMarker(job.mk);
        job.dest = randomSpot(v.pos.x, v.pos.z, 170, 430, [job.pk]);
        job.dest.name = pick(ADDRESSES);
        job.dist = Math.hypot(job.dest.x - job.pk.x, job.dest.z - job.pk.z);
        job.fare = 600 + Math.round(job.dist * 3 / 10) * 10;
        job.ideal = job.dist * 1.4 / 14 + 12;   // v2: ≈ 50 km/h door to door earns the full tip
        job.fareT = 0; job.crashes = 0; job.phase = 'ride'; v.vacant = false;
        job.mk = jobMarker(job.dest.x, job.dest.z, { color: COL.taxi, r: 3.0, h: 9, glyph: '客' });
        say('Passenger', pick(PAX_LINES.board));
      }
      return;
    }
    if (job.phase === 'ride') {
      job.fareT += dt;
      const tip = tipNow();
      const d = pdist(job.dest.x, job.dest.z);
      job.text = 'Take the passenger to ' + job.dest.name + '.';
      job.progress = `Fare ${yen(job.fare)} · tip ${yen(tip)} · ×${job.mult.toFixed(1)} · ${Math.round(d)} m`;
      if (d < 5.5 && vSpeed(v) < 2.5) {
        const total = Math.round((job.fare + tip) * job.mult);
        job.earned += total; job.streak++;
        G.addMoney(total, 'Taxi fare');
        say('Passenger', pick(tip > job.fare * 0.2 ? PAX_LINES.good : PAX_LINES.bad));
        save.taxiBest = Math.max(save.taxiBest, job.earned); saveDirty = true;
        v.vacant = true; job.mk = dropMarker(job.mk);
        note(`Fare ${yen(job.fare)} + tip ${yen(tip)} ×${job.mult.toFixed(1)} = ${yen(total)}`);
        newFare();
      }
    }
  };
  job.onCrash = imp => { if (job.phase === 'ride' && imp > 3.5) { job.crashes++; if (job.crashes <= 3 || Math.random() < 0.4) say('Passenger', pick(PAX_LINES.crash)); } };
  job.onStop = () => {
    if (job.phase === 'ride') G.toast('The passenger got out without paying', 'Taxi shift over · earned ' + yen(job.earned), 3000);
    const t = job.title, earned = job.earned, fares = job.streak;
    cleanupJob();
    G.emit('mission', { state: 'pass', title: t, text: `Shift over. ${fares} fare${fares === 1 ? '' : 's'}, ${yen(earned)} earned.`, reward: 0 });
    saveDirty = true;
  };
  job.blips = () => {
    if (job.phase === 'ride' && job.dest) blip(job.dest.x, job.dest.z, 'dropoff', job.dest.name);
    else if (job.pk) blip(job.ped ? job.ped.x : job.pk.sx, job.ped ? job.ped.z : job.pk.sz, 'pickup', 'Passenger');
  };
  function tipNow() {
    const tipMax = job.fare * 0.4;
    const late = Math.max(0, job.fareT - job.ideal);
    return Math.round(Math.max(0, tipMax * clamp(1 - late / 30, 0, 1) * (1 - 0.22 * job.crashes)) / 10) * 10;
  }
  function newFare() {
    const v = pv(); const x = v ? v.pos.x : ppos().x, z = v ? v.pos.z : ppos().z;
    job.pk = randomSpot(x, z, 60, 200);
    job.ped = peds.spawnPed(job.pk.sx, job.pk.sz, { role: 'passenger', yaw: job.pk.yaw + Math.PI / 2 * (1) });
    if (job.ped) job.ped.yaw = Math.atan2(job.pk.x - job.pk.sx, job.pk.z - job.pk.sz);
    if (job.mk) dropMarker(job.mk);
    job.mk = jobMarker(job.pk.sx, job.pk.sz, { color: COL.taxi, r: 1.3, h: 5, glyph: '乗' });
    job.phase = 'seek';
  }
}

// ── Courier ──
function startCourier() {
  beginJob({ kind: 'courier', title: '配達 Courier', intro: 'Six parcels, one clock. T to stop.', needVeh: true });
  const v = pv(), stops = [];
  for (let i = 0; i < 6; i++) { const sp = randomSpot(v.pos.x, v.pos.z, 60, 420, stops); sp.name = ADDRESSES[(i * 5 + Math.floor(Math.random() * 18)) % ADDRESSES.length]; stops.push(sp); }
  // nearest-neighbour route estimate for the clock
  let x = v.pos.x, z = v.pos.z, route = 0; const left = stops.slice();
  while (left.length) { let bi = 0, bd = 1e9; left.forEach((s, i) => { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; bi = i; } }); route += bd * 1.35; x = left[bi].x; z = left[bi].z; left.splice(bi, 1); }
  Object.assign(job, { stops, done: 0, veh: v, timer: Math.round(route / 12 + 40), mks: [] });
  for (const sp of stops) sp.mk = jobMarker(sp.x, sp.z, { color: COL.courier, r: 2.6, h: 7, glyph: '配' });
  job.text = 'Deliver six parcels — any order.';
  job.tick = dt => {
    const v = pv();
    if (v !== job.veh) { job.text = 'Get back in the delivery vehicle.'; return; }
    job.text = 'Deliver six parcels — any order.';
    let nd = 1e9;
    for (const sp of job.stops) {
      if (sp.done) continue;
      const d = pdist(sp.x, sp.z); nd = Math.min(nd, d);
      if (d < 5 && vSpeed(v) < 3) {
        sp.done = true; job.done++; dropMarker(sp.mk); sp.mk = null;
        G.addMoney(800, 'Parcel');
        say('Customer', pick(['Ah, the thing I forgot I ordered.', 'Sign here? I\'ll sign anywhere.', 'It\'s rattling. Should it rattle?', 'Leave it by the umbrella stand.']));
        if (job.done >= 6) {
          const bonus = Math.round(job.timer * 35);
          save.courierBest = Math.max(save.courierBest, bonus); saveDirty = true;
          passJob(`All six delivered with ${Math.round(job.timer)} s to spare.`, 1200 + bonus);
          return;
        }
        note(`Parcel delivered (${job.done}/6). ¥800.`);
      }
    }
    job.progress = `Parcels ${job.done}/6 · nearest ${Math.round(nd)} m`;
  };
  job.onTimeout = () => failJob(`Out of time. ${job.done}/6 delivered.`);
  job.onStop = () => failJob(`Round abandoned. ${job.done}/6 delivered.`);
  job.blips = () => { for (const sp of job.stops) if (!sp.done) blip(sp.x, sp.z, 'courier', sp.name); };
}

// ── Canal Sprint ──
const RACE_CP = [
  [-60, 247.75], [110, 247.75], [250, 250], [247.75, 110], [247.75, -60], [250, -250],
  [110, -247.75], [-60, -247.75], [-250, -250], [-247.75, -60], [-247.75, 110], [-250, 250], [POI.race.x, POI.race.z],
];
// lap ≈ 2.0 km of ring road with four hard corners. v2 speeds (measured with a scripted driver): a hot hatch lap with
// one scrape ≈ 1:20, clean ≈ 1:12; a sports coupe ≈ 1:02; a supercar ≈ 0:55. Gold needs a fast car driven well.
const MEDALS = [[64, 'Gold 金', 12000], [76, 'Silver 銀', 6000], [95, 'Bronze 銅', 3000]];
function startRace() {
  const v = pv();
  beginJob({ kind: 'race', title: '運河スプリント Canal Sprint', intro: 'One lap of the ring roads. Gold under ' + fmtT(MEDALS[0][0]).replace(/\.0$/, '') + '.', needVeh: true });
  Object.assign(job, { phase: 'count', t: 0, cp: 0, veh: v, mk: null, mk2: null, el: 0, last: 4 });
  v.setPose(POI.race.x, POI.race.z, POI.race.yaw);
  job.text = 'Get ready…';
  job.tick = dt => {
    const v = pv();
    if (job.phase === 'count') {
      // (job.t already advances in update(): adding dt here too ran the 3-2-1 countdown in 1.5 s)
      if (v === job.veh) v.setPose(POI.race.x, POI.race.z, POI.race.yaw);
      const n = 3 - Math.floor(job.t);
      if (n !== job.last && n >= 1) { job.last = n; G.toast(String(n), '', 800); }
      job.progress = 'Starting in ' + Math.max(1, n);
      if (job.t >= 3) { job.phase = 'race'; G.toast('GO!', 'スタート', 900); showCp(); }
      return;
    }
    if (v !== job.veh) { job.text = 'Get back in your car!'; }
    job.el += dt;
    const c = RACE_CP[job.cp];
    const fin = job.cp === RACE_CP.length - 1;
    job.text = fin ? 'Back to the start line!' : 'Hit the checkpoints.';
    job.progress = `CP ${job.cp + 1}/${RACE_CP.length} · ${fmtT(job.el)}` + (save.bestRace ? ` · best ${fmtT(save.bestRace)}` : '');
    if (v === job.veh && pdist(c[0], c[1]) < (fin ? 8 : 11)) {
      job.cp++;
      if (job.cp >= RACE_CP.length) {
        const t = job.el; const m = MEDALS.find(q => t <= q[0]);
        const best = !save.bestRace || t < save.bestRace;
        if (best) save.bestRace = t;
        saveDirty = true;
        passJob(`${fmtT(t)}${m ? ' — ' + m[1] : ' — no medal (bronze is ' + fmtT(MEDALS[2][0]) + ')'}${best ? ' · new best!' : ''}`, m ? m[2] : 0);
        return;
      }
      showCp();
    }
    if (job.el > 180) failJob('Too slow — the canal ducks finished first.');
  };
  job.onStop = () => failJob('Race abandoned.');
  job.blips = () => {
    const c = RACE_CP[job.cp]; if (c) blip(c[0], c[1], 'race', 'Checkpoint');
    const n = RACE_CP[job.cp + 1]; if (n) blip(n[0], n[1], 'race', 'Next', '#2a8a99');
  };
  function showCp() {
    if (job.mk) dropMarker(job.mk); if (job.mk2) dropMarker(job.mk2);
    const c = RACE_CP[job.cp], n = RACE_CP[job.cp + 1];
    const fin = job.cp === RACE_CP.length - 1;
    job.mk = jobMarker(c[0], c[1], { color: fin ? 0xffffff : COL.race, r: fin ? 5 : 6.5, h: 10, glyph: fin ? '決' : String(job.cp + 1) });
    job.mk2 = n ? jobMarker(n[0], n[1], { color: COL.race, r: 4, h: 5, int: 1.1 }) : null;
  }
}

// ═════════════════════════ free roam: start points, body shop, opening ═════════════════════════
let mkRamen = null, mkRace = null, mkShop = null, mkStarter = null;
let drove = false;
const jobCars = []; // parked taxi + delivery van spawned so the side jobs are easy to find

function spawnJobCars() {
  const place = (lots, type, color) => {
    for (const li of lots) {
      const lot = PARKING[li]; if (!lot) continue;
      for (const sp of lot.spots) {
        if (vehicles.nearestVehicle(sp.x, sp.z, 2.2)) continue;
        const v = vehicles.createVehicle(type, sp.x, sp.z, sp.yaw, { parked: true, driver: null, ...(color ? { color } : {}) });
        v.lightsOn = false; jobCars.push({ v, type, x: sp.x, z: sp.z });
        return v;
      }
    }
    return null;
  };
  try { place([5, 7], 'taxi'); place([4, 2], 'keitruck'); } catch (e) { console.error('[missions] job cars', e); }
}

function serviceAtShop(v) {
  if (G.money < 3000) { G.toast('神楽板金 Kagura Body Shop', 'Repair + respray is ¥3,000. Come back with cash.', 3000); return; }
  const seen = G.heat >= 1 && !police.isEvading();
  G.addMoney(-3000, 'Body shop');
  try { vehicles.repair(v); } catch (e) { v.health = 100; }
  try { vehicles.respray(v); } catch (e) { /* noop */ }
  if (G.heat >= 1 && !seen) { try { police.clearHeat(); } catch (e) { G.heat = 0; } }
  G.toast('神楽板金 Kagura Body Shop', seen ? 'Fixed and resprayed — but they watched you drive in. Lose them first.' : 'Fixed and resprayed. Nobody\'s looking for this car now.', 3800);
}

let missionKeyBusy = false;
let endingAt = -1, chapterAt = -1;
let hintStr = null;          // one-line "how to start this" for the HUD (side jobs, race, body shop)
function sideHints(p, v, shopOpen) {
  hintStr = null;
  if (job || actBusy() || p.dead || (p.state !== 'foot' && p.state !== 'drive')) return;
  if (v) {
    if (v.type === 'taxi') { hintStr = 'T — start taxi work: pick up fares, drop them off'; return; }
    if (v.type === 'van' || v.type === 'keitruck') { hintStr = 'T — start parcel deliveries: six drops against the clock'; return; }
  } else {
    const c = vehicles.nearestVehicle(p.pos.x, p.pos.z, 9, o => !o.removed && !o.driver && !o.missionCar && (o.type === 'taxi' || o.type === 'keitruck' || o.type === 'van'));
    if (c) { hintStr = c.type === 'taxi' ? 'Taxi — get in (F), then T for fare work' : (c.type === 'van' ? 'Van' : 'Kei truck') + ' — get in (F), then T for parcel deliveries'; return; }
  }
  if (pdist(POI.race.x, POI.race.z) < 26) { hintStr = v ? '競 Canal Sprint — drive into the cyan ring to start' : '競 Canal Sprint — bring a car into the cyan ring to race'; return; }
  if (shopOpen && pdist(POI.garage.x, POI.garage.z) < 20) hintStr = v ? '修 Kagura Body Shop — drive into the bay: repair + respray ¥3,000' : '修 Kagura Body Shop — drive a car into the bay: repair + respray ¥3,000';
}

// ── Kiriko, the chapter-two contact: a static person inside Bar Lighthouse (the arcade if the bar is missing) ──
let contactRoom = null, contactPt = null, contactH = null, contactCol = null, contactRetry = 0, kirikoOut = null, mkKiriko = null;
function placeContact() {
  contactRoom = null; contactPt = null;
  for (const kind of ['bar', 'arcade']) {
    const r = roomOf(kind); if (!r || !r.door) continue;
    const pt = freeRoomPoint(r, { minIn: 2 });
    if (pt) { contactRoom = r; contactPt = pt; break; }
  }
  kirikoOut = contactRoom ? besideDoor(contactRoom) : null;
}
function contactStillFree() {
  if (!contactPt || !contactRoom) return false;
  if (isBlocked(contactPt.x, contactPt.z, 0.45)) return false;
  for (const s of LAY.SPOTS || []) if (s && Math.abs((s.y ?? 0.15) - contactRoom.y) < 1.6 && Math.hypot(s.x - contactPt.x, s.z - contactPt.z) < 1.2) return false;
  return true;
}
const chapterTwo = () => save.story >= 4 && save.story < STORY_N;
/** Round 3: spawn a story person as a static (peds.spawnStatic). The shared static pool (peds.js MAXS) is filled by the room
 *  staff at init, so when it is full the static person farthest from here and from the camera (> 90 m: out of sight, statics
 *  draw to 70 m) gives up the slot — the story must never wait for a free slot (Kiriko, the Sky Deck client). */
const _sAll = [];
function spawnPerson(x, z, yaw, opts) {
  let h = null;
  try { h = peds.spawnStatic?.(x, z, yaw, opts) || null; } catch (e) { h = null; }
  if (h || typeof peds.staticsNear !== 'function' || typeof peds.removeStatic !== 'function') return h;
  const cam = G.camera ? G.camera.position : null;
  let best = null, bd = 90;
  for (const s of peds.staticsNear(x, z, 1e5, undefined, _sAll)) {
    if (s === contactH || (job && s === job.client)) continue;
    const d = Math.min(Math.hypot(s.x - x, s.z - z), cam ? Math.hypot(s.x - cam.x, s.z - cam.z) : 1e9);
    if (d > bd) { bd = d; best = s; }
  }
  _sAll.length = 0;
  if (best) { try { peds.removeStatic(best); h = peds.spawnStatic(x, z, yaw, opts) || null; } catch (e) { h = null; } }
  return h;
}
function updateContact(dt) {
  const want = G.mode === 'play' && (chapterTwo() || (job && job.kind === 'story' && job.idx >= 4)) && !!contactRoom;
  if (want && !contactH) {
    const cam = G.camera ? G.camera.position : null;
    if (cam && Math.hypot(cam.x - contactRoom.cx, cam.z - contactRoom.cz) > 110) return;   // spawn when near: statics are a shared pool
    if ((contactRetry -= dt) > 0) return;
    contactRetry = 1;
    if (!contactStillFree()) placeContact();             // furniture moved since init: look again
    if (!contactPt) return;
    contactH = spawnPerson(contactPt.x, contactPt.z, contactPt.yaw, { pose: 'stand', y: contactRoom.y, look: { outfit: 'casual', seed: 1808 }, glance: true });
    if (contactH && !contactCol) { try { contactCol = LAY.addCircle(contactPt.x, contactPt.z, 0.26, 1.7, 'missions-contact'); } catch (e) { contactCol = null; } }
  } else if (!want && contactH) dropContact();
}
function dropContact() {
  if (contactH) { try { peds.removeStatic?.(contactH); } catch (e) { /* */ } contactH = null; }
  if (contactCol) { try { LAY.removeCollider(contactCol); } catch (e) { /* */ } contactCol = null; }
}

// ── first-drive tips: each shown once (saved), one at a time, only when nothing needs the player's attention ──
const TIP = { nitro: 1, rooms: 2, challenges: 4, photo: 8, trial: 16, drift: 32, jump: 64, weapon: 128, dojo: 256, tower: 512, report: 1024 };
const TIP_TEXT = {
  nitro: 'TIP 新 · Shift or N — nitro. Hold it on a straight; the tank refills by itself.',
  rooms: 'TIP 新 · Shops with a lit OPEN sign — get out (F) and walk in. E uses things inside.',
  challenges: 'TIP 新 · K — challenges: small goals all over the ward, each one pays.',
  photo: 'TIP 新 · V — photo mode. Frame it, Space takes the picture.',
  trial: 'TIP 新 · TIME ATTACK gate — stop inside it and press E to race the clock and your ghost.',
  drift: 'TIP 新 · DRIFT zone — slide through the junction to build a score; it banks when you leave clean.',
  jump: 'TIP 新 · Space — jump. Hold it to jump higher; take a run-up to clear a gap or land on a car roof.',
  weapon: 'TIP 新 · Q — draw or switch weapons. J — attack. Hurting people brings the police fast.',
  dojo: 'TIP 新 · 武 The dojo sells bats, bokken and more — Q draws a weapon once you own one. 武 on the map (M).',
  tower: 'TIP 新 · 東京タワー Tokyo Tower — walk into the lobby under the legs; lifts go up to the 150 m and 250 m decks.',
  report: 'TIP 新 · A witness called the police — heat rises fast. Break their line of sight to lose them.',
};
// round 3: tips that answer an event (shown at once, without waiting for the first drive)
let reportAt = -1, dojoAt = -1, dojoBlipUntil = -1, walkT = 0, ownT = 0, ownsWpn = false;
function ownsWeapon() {
  try { if (typeof combat.owns !== 'function') return false; for (const id of ['bat', 'bokken', 'katana', 'shuriken']) if (combat.owns(id)) return true; } catch (e) { /* combat not ready */ }
  return false;
}
let dojoRoom = null, dojoT = -9;
function dojo() {
  if (dojoRoom && dojoRoom.door) return dojoRoom;
  if (G.time - dojoT < 3) return null;
  dojoT = G.time; dojoRoom = (LAY.ROOMS || []).find(r => r && r.kind === 'dojo' && r.door) || null;
  return dojoRoom;
}
let tipCur = null, tipT = 0, tipShownAt = 0, tipGap = 0, firstDriveT = -1, stillT = 0, straightT = 0, playT = 0, passT = -1, quietUntil = 0;
function tipOK(anyHeat = false) {
  const p = G.player;
  return G.mode === 'play' && !job && !G.modal && !actBusy() && (anyHeat || G.heat < 1) && retryT <= 0 && endingAt < 0 && chapterAt < 0 && p && !p.dead &&
    (p.state === 'foot' || p.state === 'drive') && G.time > quietUntil && !document.body.classList.contains('photo');
}
/** Show tip `id` now if it was never shown (tests may call it). */
export function showTip(id) {
  if (!TIP[id] || (save.tips & TIP[id])) return false;
  save.tips |= TIP[id]; saveDirty = true; tipCur = id; tipT = 7.5; tipShownAt = G.time;
  return true;
}
function updateTips(dt) {
  playT += dt;
  const p = G.player; if (!p) return;
  const v = pv();
  stillT = (v ? vSpeed(v) < 1 : (p.speed || 0) < 0.3) ? stillT + dt : 0;
  if (v && vSpeed(v) > 12 && Math.abs((v.controls && v.controls.steer) || 0) < 0.12) straightT += dt; else straightT = 0;
  const onFoot = !v && p.state === 'foot';
  walkT = onFoot && !p.room && (p.speed || 0) > 1.5 ? walkT + dt : (onFoot ? walkT : 0);
  if ((ownT -= dt) <= 0) { ownT = 0.5; ownsWpn = !(save.tips & TIP.weapon) ? ownsWeapon() : false; }
  if (tipCur) {
    tipT -= dt;
    if (!tipOK(tipCur === 'report')) {   // something came up: a tip seen for under 2 s may come back later
      if (G.time - tipShownAt < 2) save.tips &= ~TIP[tipCur];
      tipCur = null; tipGap = 4;
    } else if (tipT <= 0) { tipCur = null; tipGap = 8; }
    return;
  }
  if (tipGap > 0) { tipGap -= dt; return; }
  // round 3, event tips: a witness report (police heat is expected here) and a freshly bought weapon
  if (reportAt >= 0) {
    if (save.tips & TIP.report || G.time - reportAt > 45) reportAt = -1;
    else if (tipOK(true)) { reportAt = -1; showTip('report'); return; }
  }
  if (!tipOK() || G.sandbox && playT < 4) return;
  if (ownsWpn && onFoot) { if (!(save.tips & TIP.dojo)) { save.tips |= TIP.dojo; saveDirty = true; } showTip('weapon'); return; }
  // the HUD's own driving tips run ≈ 17 s after the first time in a car: wait for them
  if (firstDriveT < 0 || G.time - firstDriveT < 17) return;
  if (v) {
    if (!(save.tips & TIP.nitro) && v.nitro !== undefined && straightT > 1.2) { showTip('nitro'); return; }
    let SP = null; try { SP = activities.START_POINTS; } catch (e) { SP = null; }
    if (SP) {
      if (!(save.tips & TIP.trial) && vSpeed(v) > 2) for (const q of SP.trial || []) if (pdist(q.x, q.z) < 28) { showTip('trial'); return; }
      if (!(save.tips & TIP.drift) && vSpeed(v) > 2) for (const q of SP.drift || []) if (pdist(q.x, q.z) < (q.r || 30) + 18 + vSpeed(v) * 3) { showTip('drift'); return; }   // ≥ 2 s before the zone starts (and cancels tips)
    }
  }
  // round 3: Tokyo Tower in sight, the jump, the dojo
  if (!(save.tips & TIP.tower) && !p.room && pdist(POI.tower.x, POI.tower.z) < 150) { showTip('tower'); return; }
  if (!(save.tips & TIP.jump) && walkT > 3) { showTip('jump'); return; }
  if (!(save.tips & TIP.dojo) && onFoot && (save.tips & TIP.jump)) {
    const d = dojo();
    if (d && (dojoAt >= 0 || pdist(d.door.x, d.door.z) < 45)) { dojoAt = -1; if (showTip('dojo')) dojoBlipUntil = G.time + 120; return; }
  }
  if (!(save.tips & TIP.rooms) && stillT > 0.8 && !p.room) {
    for (const r of streetRooms()) if (pdist(r.door.x, r.door.z) < 14) { showTip('rooms'); return; }
  }
  if (!(save.tips & TIP.challenges) && passT >= 0 && G.time - passT > 8) { passT = -1; showTip('challenges'); return; }
  if (!(save.tips & TIP.photo) && ((p.room && p.room.kind === 'skydeck') || (playT > 180 && stillT > 5))) { showTip('photo'); return; }
}

function starterCar() {
  if (starterCar.v && !starterCar.v.removed && starterCar.v.starter) return starterCar.v;
  if (G.time - (starterCar.t || -9) < 2) return null;
  starterCar.t = G.time;
  starterCar.v = G.vehicles.find(o => o && o.starter && !o.removed) || null;
  return starterCar.v;
}

function freeRoam(dt) {
  missionKeyBusy = false;
  const p = G.player; if (!p) return;
  const v = pv();
  const storyLeft = save.story < STORY_N;
  const busy = !!job || actBusy();
  // just failed a story job: E / Enter restarts it right here for a few seconds (no trip back to the contact)
  if (retryT > 0) {
    retryT -= dt;
    if (busy || !storyLeft || retryIdx !== save.story) retryT = 0;
    else if (!p.dead && (p.state === 'foot' || p.state === 'drive')) {
      missionKeyBusy = true;
      if (G.input && G.input.actHit('accept') && !G.modal) { retryT = 0; quietTatsu = true; try { STORY_START[save.story](); } finally { quietTatsu = false; } return; }
    }
  }
  // ramen stall: talk to Tatsu (chapter one)
  if (save.story < 4 && !busy) {
    if (!mkRamen) mkRamen = mkMarker(POI.ramen.x, POI.ramen.z, { color: COL.mission, r: 1.5, h: 16, glyph: '辰' });
    mkRamen.hidden = false;
    const d = pdist(POI.ramen.x, POI.ramen.z);
    if (!v && d < 2.4 && p.state === 'foot' && !G.modal) {
      missionKeyBusy = true;
      if (!cooldown.talk) { cooldown.talk = true; G.toast('らーめん 辰', `E / Enter — talk to Tatsu · ${STORY_TITLES[save.story]}`, 3000); }
      if (G.input && G.input.actHit('accept')) STORY_START[save.story]();
    } else if (d > 4) cooldown.talk = false;
  } else if (mkRamen) mkRamen.hidden = true;
  // Bar Lighthouse: talk to Kiriko (chapter two) — walk in, walk up to her, E
  if (chapterTwo() && !busy && contactRoom && contactPt) {
    if (!mkKiriko && kirikoOut) mkKiriko = mkMarker(kirikoOut.x, kirikoOut.z, { color: COL.kiriko, r: 1.2, h: 15, glyph: '霧' });
    const inside = inRoom(contactRoom);
    if (mkKiriko) mkKiriko.hidden = inside;
    const d = pdist(contactPt.x, contactPt.z);
    if (contactH && !v && inside && d < 1.8 && p.state === 'foot' && !G.modal) {
      missionKeyBusy = true;
      promptStr = `E  話す  Talk to Kiriko · ${STORY_TITLES[save.story]}`;
      if (G.input && G.input.actHit('accept')) STORY_START[save.story]();
    }
  } else if (mkKiriko) mkKiriko.hidden = true;
  // body shop
  if (!mkShop) mkShop = mkMarker(POI.garage.x, POI.garage.z, { color: COL.garage, r: 3.4, h: 9, glyph: '修', int: 1.8 });
  const shopOpen = !job || job.kind !== 'story';
  mkShop.hidden = !shopOpen;
  const ds = pdist(POI.garage.x, POI.garage.z);
  if (shopOpen && v && ds < 4.8 && vSpeed(v) < 4 && !cooldown.shop) { cooldown.shop = true; serviceAtShop(v); }
  if (ds > 10) cooldown.shop = false;
  // race start
  if (!mkRace) mkRace = mkMarker(POI.race.x, POI.race.z, { color: COL.race, r: 4.5, h: 12, glyph: '競' });
  mkRace.hidden = busy;
  const dr = pdist(POI.race.x, POI.race.z);
  if (!busy && v && dr < 5.5 && !cooldown.race) {
    cooldown.race = true;
    if (G.heat >= 1) G.toast('運河スプリント Canal Sprint', 'Not with the police on you — lose them first.', 2600);
    else startRace();
  }
  if (dr > 14) cooldown.race = false;
  sideHints(p, v, shopOpen);
  // opening: the starter car (traffic.js parks it and marks it v.starter)
  if (!drove && G.mode === 'play') {
    const sc = starterCar(), sx = sc ? sc.pos.x : POI.starterCar.x, sz = sc ? sc.pos.z : POI.starterCar.z;
    if (!mkStarter) mkStarter = mkMarker(sx, sz, { color: COL.start, r: 1.9, h: 10, glyph: '車' });
    else if (Math.abs(mkStarter.x - sx) + Math.abs(mkStarter.z - sz) > 0.5) moveMarker(mkStarter, sx, sz);
  } else if (mkStarter) mkStarter = freeMarker(mkStarter);
  // side jobs: T in the right vehicle
  if (!busy && v && !G.modal && G.input && G.input.actHit('job')) {
    if (v.type === 'taxi') startTaxi();
    else if (v.type === 'van' || v.type === 'keitruck') startCourier();
    else G.toast('No side job for this car', 'T works in a taxi (fares) or a van / kei truck (parcels)', 2600);
  }
}

// ═════════════════════════ chapter card and ending ═════════════════════════
function chapterOneCard() {
  G.toast('第一章 完 · Chapter one complete', 'A message from Kiriko 霧子: Bar Lighthouse 灯台, Beni Alley. Walk in and find her.', 7000);
  say(KIRIKO, ['(message) You drove Tatsu to the last train. People talk about drivers like that.',
    'Bar Lighthouse, Beni Alley. Walk in, I\'m the one not drinking.']);
  G.emit('chapter', { n: 1 });
}
function showEnding() {
  // hud.js owns the end card; its text was written for v1 (the story ended with Tatsu). Rewrite the lines when present.
  try {
    const l = document.querySelector('.yk-end .l'), f = document.querySelector('.yk-end .f');
    if (l) l.innerHTML = 'Tatsu caught the last train. Kiriko got her last lap.<br>The stall, the sign and the whole wet ward are yours.<br>Story complete — thank you for playing.';
    if (f) f.textContent = 'Free roam · Tokyo Tower · the dojo · Time Attack · Drift · Hot Pursuit · challenges · shops · lucky cats';
  } catch (e) { /* no DOM */ }
  G.emit('ending', {});
}

// ═════════════════════════ guidance chevron ═════════════════════════
const _tgt = { x: 0, z: 0, ok: false };
function currentTarget() {
  _tgt.ok = false;
  if (!job) {
    if (G.mode !== 'play' || retryT > 0 || actBusy()) return _tgt;
    if (!drove) { const sc = starterCar(); _tgt.x = sc ? sc.pos.x : POI.starterCar.x; _tgt.z = sc ? sc.pos.z : POI.starterCar.z; _tgt.ok = true; }
    else if (G.sandbox) return _tgt;   // free roam: no nagging about the story
    else if (save.story < 4) { _tgt.x = POI.ramen.x; _tgt.z = POI.ramen.z; _tgt.ok = true; }
    else if (chapterTwo() && contactPt && kirikoOut) {
      const t = inRoom(contactRoom) ? contactPt : kirikoOut; _tgt.x = t.x; _tgt.z = t.z; _tgt.ok = !inRoom(contactRoom);
    }
    return _tgt;
  }
  // first job blip = current target
  const n0 = blipN; if (job.blips) job.blips();
  if (blipN > n0) { _tgt.x = BLIPS[n0].x; _tgt.z = BLIPS[n0].z; _tgt.ok = true; }
  blipN = n0; BLIPS.length = n0;
  return _tgt;
}
function updateChevron(dt) {
  if (!chevron) return;
  const p = G.player, t = currentTarget();
  if (!p || !t.ok || G.mode !== 'play' || p.dead) { chevron.visible = false; return; }
  const v = pv(), x = v ? v.pos.x : p.pos.x, z = v ? v.pos.z : p.pos.z;
  const d = Math.hypot(t.x - x, t.z - z);
  if (d < 14) { chevron.visible = false; return; }
  chevron.visible = true;
  const yaw = Math.atan2(t.x - x, t.z - z);
  chevron.rotation.order = 'YXZ';
  chevron.rotation.y = dampAngle(chevron.rotation.y, yaw, 10, dt);
  const cy = Math.sin(chevron.rotation.y), cz = Math.cos(chevron.rotation.y);
  if (v) { // above the roof, nose tilted up so the chase camera sees its face, not its edge
    chevron.rotation.x = -0.95;
    chevron.position.set(x, v.pos.y + (v.spec ? v.spec.hgt : 1.5) + 1.25 + Math.sin(G.time * 2.4) * 0.07, z);
    chevron.scale.setScalar(0.7);
  } else { // on foot: painted on the pavement 1.6 m ahead, pointing the way
    chevron.rotation.x = 0;
    const off = 1.6 + Math.sin(G.time * 3) * 0.12;
    chevron.position.set(x + cy * off, groundY(x + cy * off, z + cz * off) + 0.06, z + cz * off);
    chevron.scale.setScalar(0.5);
  }
  const c = job && job.kind === 'race' ? COL.race : job && job.kind === 'taxi' ? COL.taxi : job && job.kind === 'courier' ? COL.courier : job ? COL.mission : COL.start;
  _col.set(c).multiplyScalar(2.4); chevronMat.color.copy(_col);
  chevronMat.opacity = clamp((d - 14) / 20, 0, 0.85) * (0.8 + 0.2 * Math.sin(G.time * 4));
}

// ═════════════════════════ free-roam pleasures: lucky cats, driving style pay, vending machines ═════════════════════════
// 招き猫: 12 golden beckoning cats hidden at ground level. Positions start from hand-picked anchors and are nudged
// (deterministically, at init) to the nearest free, off-road, reachable spot, so they survive other modules moving props.
const CAT_N = 12, CAT_R = 1.6, CAT_SEEN = 60, CAT_PAY = 2000, CAT_ALL = 50000;
const CATS = [];        // {x, z, y, grp, paw, glow, col, colMat, seed, name}
let catMats = null, catGlowTex = null;
function catAnchors() {
  const bk = (i, j) => BLOCKS[j * 6 + i];
  const n1 = bk(4, 1), n0 = bk(4, 0), sh = bk(0, 2), pk = bk(1, 3), res = bk(0, 4), gar = bk(5, 4), off = bk(4, 5);
  const lot = PARKING[3] || PARKING[0], lot2 = PARKING[4] || PARKING[1] || PARKING[0];
  return [
    { name: '横丁', x: n1.cx + 1.0, z: n1.cz - 14 },                       // yokochō alley, neon block
    { name: '横丁', x: n0.cx - 12, z: n0.cz + 0.8 },                        // second yokochō, by the station side
    { name: '神社', x: sh.cx + 13, z: sh.cz - 12, free: true },             // beside the shrine hall (inside the walls, via the torii)
    { name: '公園', x: pk.x0 + SW + 3, z: pk.z1 - SW - 3, free: true },     // park corner, behind the cherry trees
    { name: '運河', x: 118, z: 259.6 },                                      // canal promenade
    { name: '駐車場', x: lot.x0 + 0.8, z: lot.z1 - 0.8 },                    // coin parking corner
    { name: '高架下', x: -118, z: -256.9 },                                  // under the rail arches
    { name: '駅前', x: 44, z: -256.6 },                                      // station front
    { name: '路地', x: res.cx + 6, z: res.z1 - 9 },                          // residential dead end
    { name: '板金', x: gar.x0 + 4.2, z: gar.cz + 9.5 },                      // beside the body shop bay
    { name: '駐車場', x: lot2.x1 - 0.8, z: lot2.z1 - 0.8 },                  // the other lot's back corner
    { name: '広場', x: off.x0 + 4.6, z: off.z1 - 4.6 },                      // office plaza corner, Shiomi
  ];
}
const AVOID = () => [POI.ramen, POI.garage, POI.race, POI.starterCar, POI.taxi, POI.courier, POI.hospital, POI.koban];
function spotOK(x, z, free) {
  const s = surfaceAt(x, z);
  if (s !== 'sidewalk' && s !== 'lot') return false;
  if (inTowerLot(x, z, 1.5)) return false;   // round 3: block (0,3) is the Tokyo Tower plaza
  if (isBlocked(x, z, 0.55)) return false;
  for (const p of AVOID()) if (p && dist2(x, z, p.x, p.z) < 7 * 7) return false;
  // reachable on foot: walk straight to the nearest kerb line (or it is already sidewalk)
  if (s === 'sidewalk' || free) return true;
  const b = BLOCKS.find(q => x >= q.x0 && x <= q.x1 && z >= q.z0 && z <= q.z1); if (!b) return true;
  const dirs = [[-1, 0, x - b.x0], [1, 0, b.x1 - x], [0, -1, z - b.z0], [0, 1, b.z1 - z]];
  for (const [ux, uz, m] of dirs) {
    let ok = true;
    for (let t = 0.5; t < m - SW + 0.5 && ok; t += 0.5) if (isBlocked(x + ux * t, z + uz * t, 0.35)) ok = false;
    if (ok) return true;
  }
  return false;
}
function findSpot(ax, az, free) {
  if (spotOK(ax, az, free)) return { x: ax, z: az };
  for (let r = 0.5; r <= 14; r += 0.5) {
    const n = Math.max(8, Math.round(r * 6));
    for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2, x = ax + Math.cos(a) * r, z = az + Math.sin(a) * r; if (spotOK(x, z, free)) return { x, z }; }
  }
  return null;
}
function buildCatAssets() {
  const gold = new THREE.MeshStandardMaterial({ color: 0xe8b84a, metalness: 0.55, roughness: 0.28, emissive: new THREE.Color(0xffb640), emissiveIntensity: 0.32 });
  const red = new THREE.MeshStandardMaterial({ color: 0xb8121c, roughness: 0.45, emissive: new THREE.Color(0xff2030), emissiveIntensity: 0.25 });
  const ink = new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 0.35 });
  const coin = new THREE.MeshStandardMaterial({ color: 0xffd979, metalness: 0.7, roughness: 0.2, emissive: new THREE.Color(0xffc850), emissiveIntensity: 0.9 });
  const sph = (r, sx, sy, sz, x, y, z) => { const g = new THREE.SphereGeometry(r, 18, 12); g.scale(sx, sy, sz); g.translate(x, y, z); return g; };
  const goldGeo = mergeGeos([
    sph(1, 0.135, 0.15, 0.115, 0, 0.19, 0),                       // body
    sph(1, 0.118, 0.105, 0.1, 0, 0.405, 0.005),                   // head
    sph(1, 0.04, 0.03, 0.03, 0, 0.375, 0.095),                    // muzzle
    (() => { const g = new THREE.ConeGeometry(0.036, 0.075, 10); g.translate(-0.068, 0.505, 0); g.rotateZ(0); return g; })(),
    (() => { const g = new THREE.ConeGeometry(0.036, 0.075, 10); g.translate(0.068, 0.505, 0); return g; })(),
    sph(1, 0.045, 0.035, 0.06, -0.075, 0.05, 0.075), sph(1, 0.045, 0.035, 0.06, 0.075, 0.05, 0.075), // feet
    sph(1, 0.035, 0.06, 0.035, -0.115, 0.17, 0.07),               // left arm holding the coin
    (() => { const g = new THREE.TorusGeometry(0.05, 0.016, 8, 14, Math.PI); g.rotateY(Math.PI / 2); g.translate(0.06, 0.05, -0.12); return g; })(), // tail curl
  ]);
  const redGeo = mergeGeos([
    (() => { const g = new THREE.TorusGeometry(0.083, 0.017, 8, 24); g.rotateX(Math.PI / 2); g.translate(0, 0.318, 0.006); return g; })(),
    (() => { const g = new THREE.ConeGeometry(0.02, 0.04, 8); g.translate(-0.068, 0.5, 0.012); return g; })(),
    (() => { const g = new THREE.ConeGeometry(0.02, 0.04, 8); g.translate(0.068, 0.5, 0.012); return g; })(),
    (() => { const g = new THREE.CylinderGeometry(0.17, 0.18, 0.05, 20); g.translate(0, 0.0, 0); return g; })(), // red lacquer stand
  ]);
  const inkGeo = mergeGeos([
    sph(1, 0.022, 0.009, 0.01, -0.042, 0.418, 0.094), sph(1, 0.022, 0.009, 0.01, 0.042, 0.418, 0.094), // closed, smiling eyes
    sph(1, 0.012, 0.009, 0.008, 0, 0.392, 0.124),                 // nose
  ]);
  const coinGeo = (() => { const g = new THREE.CylinderGeometry(0.062, 0.062, 0.014, 22); g.rotateX(Math.PI / 2); g.scale(1, 1.3, 1); g.translate(-0.07, 0.17, 0.125); return g; })();
  const bellGeo = (() => { const g = new THREE.SphereGeometry(0.022, 10, 8); g.translate(0, 0.29, 0.09); return g; })();
  // the waving paw: pivot at the shoulder, arm points up
  const pawGeo = mergeGeos([sph(1, 0.034, 0.075, 0.034, 0, 0.06, 0), sph(1, 0.04, 0.036, 0.034, 0, 0.13, 0.008)]);
  catGlowTex = canvasTex(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,220,140,1)'); g.addColorStop(0.35, 'rgba(255,190,80,.45)'); g.addColorStop(1, 'rgba(255,170,40,0)');
    c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  });
  catMats = { gold, red, ink, coin, goldGeo, redGeo, inkGeo, coinGeo, bellGeo, pawGeo };
}
function buildCats() {
  buildCatAssets();
  const A = catAnchors();
  for (let i = 0; i < A.length && CATS.length < CAT_N; i++) {
    const s = findSpot(A[i].x, A[i].z, A[i].free); if (!s) continue;
    const y = groundY(s.x, s.z) + 0.025;
    const grp = new THREE.Group(); grp.name = 'missions.cat' + i;
    const fig = new THREE.Group(); grp.add(fig); fig.position.y = 0.025;
    const M = catMats;
    const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); fig.add(m); return m; };
    add(M.goldGeo, M.gold); add(M.redGeo, M.red); add(M.inkGeo, M.ink); add(M.coinGeo, M.coin); add(M.bellGeo, M.coin);
    const paw = new THREE.Group(); paw.position.set(0.105, 0.29, 0.035); fig.add(paw);
    paw.add(new THREE.Mesh(M.pawGeo, M.gold));
    const sm = new THREE.SpriteMaterial({ map: catGlowTex, color: 0xffd080, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const glow = new THREE.Sprite(sm); glow.scale.setScalar(1.3); glow.position.y = 0.3; glow.layers.set(LAYER.FX); glow.renderOrder = 940; grp.add(glow);
    const colMat = markBaseMat.clone(); colMat.uniforms = THREE.UniformsUtils.clone(markBaseMat.uniforms);
    colMat.uniforms.uColor.value.set(0xffc457); colMat.uniforms.uInt.value = 0.8; colMat.uniforms.uSeed.value = i * 1.7;
    const col = new THREE.Mesh(markGeo, colMat); col.scale.set(0.3, 3.4, 0.3); col.layers.set(LAYER.FX); col.renderOrder = 945; grp.add(col);
    grp.position.set(s.x, y - 0.025, s.z);
    grp.rotation.y = i * 2.39;
    grp.visible = false;
    G.scene.add(grp);
    CATS.push({ x: s.x, z: s.z, y, grp, fig, paw, glow, col, colMat, sm, seed: i * 1.37, name: A[i].name, i: CATS.length });
  }
}
const catCount = () => { let n = 0; for (let k = 0; k < CAT_N; k++) if (save.cats & (1 << k)) n++; return n; };
function collectCat(c) {
  save.cats |= 1 << c.i; saveDirty = true;
  const n = catCount();
  try { audio.sfx('blip'); } catch (e) { /* */ }
  G.addMoney(CAT_PAY, '招き猫');
  if (n >= CATS.length) {
    G.addMoney(CAT_ALL, '招き猫 全部');
    try { audio.sfx('pass'); } catch (e) { /* */ }
    G.toast(`招き猫 ${n} / ${CATS.length} · 商売繁盛`, `Every lucky cat in the ward found — the cats pay out +${yen(CAT_ALL)}`, 6000);
  } else G.toast(`招き猫 ${n} / ${CATS.length}`, `Lucky cat · ${c.name} · +${yen(CAT_PAY)}`, 2600);
  writeSave();
}
function updateCats(dt) {
  const p = G.player; if (!p || !CATS.length) return;
  const v = pv(), px = v ? v.pos.x : p.pos.x, pz = v ? v.pos.z : p.pos.z;
  const cam = G.camera ? G.camera.position : null;
  const canTake = G.mode === 'play' && !p.dead && (p.state === 'foot' || p.state === 'drive');
  for (const c of CATS) {
    const got = (save.cats >> c.i) & 1;
    const d2 = dist2(px, pz, c.x, c.z);
    if (!got && d2 < CAT_SEEN * CAT_SEEN && !((save.catsSeen >> c.i) & 1)) { save.catsSeen |= 1 << c.i; saveDirty = true; }
    const cd = cam ? Math.hypot(cam.x - c.x, cam.z - c.z) : Math.sqrt(d2);
    const show = !got && cd < 90;
    c.grp.visible = show;
    if (!show) continue;
    const t = G.time + c.seed;
    c.fig.rotation.y = t * 0.55;                                       // a slow turn on its stand
    c.fig.position.y = 0.025 + Math.sin(t * 1.6) * 0.012;
    c.paw.rotation.x = -0.25 + Math.sin(t * 2.2) * 0.45;               // the beckon
    const night = G.env ? 0.45 + 0.55 * (G.env.night ?? 1) : 1;
    c.sm.opacity = (0.55 + 0.15 * Math.sin(t * 3.1)) * night;
    c.col.visible = cd < 32;
    if (c.col.visible) { c.colMat.uniforms.uTime.value = G.time; c.colMat.uniforms.uOpacity.value = clamp((32 - cd) / 14, 0, 1) * clamp((cd - 1.5) / 7, 0.18, 1) * 0.5 * night; }
    if (canTake && d2 < CAT_R * CAT_R) collectCat(c);
  }
}
function catBlips() {
  for (const c of CATS) if (!((save.cats >> c.i) & 1) && ((save.catsSeen >> c.i) & 1)) blip(c.x, c.z, 'cat', '招き猫', '#ffcf5a');
}

// Driving style pay: drifts build a counter that banks on a clean exit; near misses pay a flat ¥150. Token bucket caps it.
const STYLE = { drift: 0, driftT: 0, calmT: 0, state: '', stateT: 0, last: 0, nearT: 0, nearN: 0, bucket: 1500 };
const STYLE_RATE = 50, STYLE_CAP = 3000, NEAR_PAY = 150;
const near = [];        // {o, t, min, spoiled}
let styleVeh = null;
function styleLose() {
  if (STYLE.drift >= 40) { STYLE.state = 'lost'; STYLE.stateT = 1.6; STYLE.last = STYLE.drift; }
  STYLE.drift = 0; STYLE.driftT = 0; STYLE.calmT = 0;
}
function updateStyle(dt) {
  STYLE.bucket = Math.min(STYLE_CAP, STYLE.bucket + STYLE_RATE * dt);
  if (STYLE.stateT > 0) STYLE.stateT -= dt;
  if (STYLE.nearT > 0) STYLE.nearT -= dt;
  const v = pv(), p = G.player;
  if (!v || !p || p.dead || G.mode !== 'play' || wrecked(v)) { if (STYLE.drift) styleLose(); near.length = 0; styleVeh = null; return; }
  if (v !== styleVeh) { styleVeh = v; STYLE.drift = 0; STYLE.driftT = 0; near.length = 0; }
  const spd = vSpeed(v), slip = v.slip || 0;
  // drift
  if (slip > 0.42 && spd > 40 / 3.6) {
    STYLE.driftT += dt; STYLE.calmT = 0;
    if (STYLE.driftT > 0.35) {
      const add = Math.min((40 + spd * 5.5 * slip) * dt, Math.max(0, STYLE.bucket - STYLE.drift));
      STYLE.drift += add;
    }
  } else if (STYLE.driftT > 0) {
    STYLE.calmT += dt;
    if (spd < 4 && slip > 0.42) STYLE.calmT += dt;  // slid to a stop: end it quickly
    if (STYLE.calmT > 0.45) {
      const amt = Math.floor(STYLE.drift / 10) * 10;
      if (STYLE.driftT > 0.9 && amt >= 50) {
        STYLE.bucket -= amt; G.addMoney(amt, 'ドリフト');
        STYLE.state = 'bank'; STYLE.stateT = 1.8; STYLE.last = amt;
      }
      STYLE.drift = 0; STYLE.driftT = 0; STYLE.calmT = 0;
    }
  }
  // near misses: other moving cars passing within ~1.2 m of body gap at speed
  const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), hl = v.halfL || 2.2, hw = v.halfW || 0.85;
  for (const o of G.vehicles) {
    if (o === v || o.removed || o.parked) continue;
    const rx = o.pos.x - v.pos.x, rz = o.pos.z - v.pos.z;
    if (rx * rx + rz * rz > 81) continue;
    const lon = rx * fx + rz * fz, lat = Math.abs(rx * fz - rz * fx);
    const ohl = o.halfL || 2.2, ohw = o.halfW || 0.85;
    // other car's half-width as seen across our heading (rotated box extent)
    const ca = Math.abs(Math.cos(o.yaw - v.yaw)), sa = Math.abs(Math.sin(o.yaw - v.yaw));
    const ow = ohw * ca + ohl * sa, ol = ohl * ca + ohw * sa;
    let rec = null; for (const q of near) if (q.o === o) { rec = q; break; }
    if (Math.abs(lon) < hl + ol) {
      const gap = lat - hw - ow;
      if (gap < 1.2 && gap > 0.04 && spd > 50 / 3.6 && vSpeed(o) > 1.5) {
        if (!rec) { rec = { o, t: G.time, spoiled: false, paid: false, cool: 0 }; near.push(rec); }
      }
    } else if (rec && Math.abs(lon) > hl + ol + 0.8) {
      if (!rec.spoiled && !rec.paid && G.time - rec.t < 4 && STYLE.bucket >= NEAR_PAY) {
        rec.paid = true; STYLE.bucket -= NEAR_PAY; G.addMoney(NEAR_PAY, 'ニアミス');
        STYLE.nearT = 1.3; STYLE.nearN++;
      }
    }
  }
  for (let k = near.length - 1; k >= 0; k--) {
    const q = near[k], o = q.o;
    if (o.removed || G.time - q.t > 6 || dist2(o.pos.x, o.pos.z, v.pos.x, v.pos.z) > 400) near.splice(k, 1);
  }
}
function styleCrash(d) {
  const v = pv(); if (!v || !d || (d.vehicle !== v && d.other !== v)) return;
  const other = d.vehicle === v ? d.other : d.vehicle;
  for (const q of near) if (!other || q.o === other) q.spoiled = true;
  if ((d.impulse || 0) > 2.5 && STYLE.drift > 0) styleLose();
}

// Vending machines: on foot within 1.5 m → E buys a drink (¥150, +25 health).
const DRINKS = ['ひかりソーダ', '夜行コーヒー 微糖', '灯町みかん', '運河ラムネ', 'ほうじ茶 ぬくもり', '紅小路ピーチ', '鈴ノ森 緑茶', 'ネオン・スパーク', '汐見レモン水', 'まよなかココア'];
const VEND_R = 1.5, VEND_COST = 150;
let vendNear = null, vendCool = 0, vendLastDrink = -1;
function nearestVend(x, z) {
  let best = null, bd = VEND_R * VEND_R;
  for (const m of props.VENDING || []) { const d = dist2(x, z, m.x, m.z); if (d < bd) { bd = d; best = m; } }
  return best;
}
function updateVending(dt, missionKeyBusy) {
  if (vendCool > 0) vendCool -= dt;
  const p = G.player; vendNear = null;
  if (!p || p.dead || p.state !== 'foot' || pv() || G.mode !== 'play' || missionKeyBusy || G.modal || p.room) return;
  vendNear = nearestVend(p.pos.x, p.pos.z);
  if (!vendNear) return;
  if (vendCool <= 0 && G.input && G.input.actHit('accept')) {
    vendCool = 0.5;
    if ((G.money || 0) < VEND_COST) { G.toast('すみません… Not enough cash', `A drink is ${yen(VEND_COST)}. The machine hums politely.`, 2200); return; }
    let k = Math.floor(Math.random() * DRINKS.length); if (k === vendLastDrink) k = (k + 1) % DRINKS.length; vendLastDrink = k;
    G.addMoney(-VEND_COST, '自販機');
    p.health = Math.min(100, (p.health || 0) + 25);
    try { audio.sfx('door', { x: vendNear.x, z: vendNear.z, open: false }); } catch (e) { /* */ }
    G.toast(DRINKS[k], 'ガコン. +25 health', 1800);
  }
}

// ═════════════════════════ public API ═════════════════════════
let ready = false;
export function init() {
  money0 = Number.isFinite(G.money) ? G.money : 800;
  loadSave();
  if (save.money != null) G.money = save.money;
  drove = save.drove;
  buildMarkerAssets();
  try { buildCats(); } catch (e) { console.warn('[missions] cats', e); }
  spawnJobCars();
  try { placeContact(); } catch (e) { console.warn('[missions] contact', e); contactRoom = null; }
  if (drove) firstDriveT = -100;   // a saved game: the HUD's first driving tips are long done
  G.on('enterVehicle', d => {
    if (firstDriveT === -1 && G.mode === 'play') firstDriveT = G.time;
    if (!drove) {
      drove = true;
      if (!G.sandbox) { save.drove = true; saveDirty = true; }   // a FREE ROAM drive must not skip the story's opening
      setTimeout(() => {
        if (G.mode !== 'play' || job || G.sandbox || actBusy()) return;
        if (save.story < 4) G.toast('Find 辰 Tatsu at the ramen stall', 'He has work · follow the arrow, 麺 on the map (M)', 5200);
        else if (chapterTwo()) G.toast('Kiriko 霧子 waits at Bar Lighthouse', 'Walk in and find her · 霧 on the map (M)', 5200);
      }, 11000);
    }
  });
  G.on('dialog', d => { const n = d && d.lines ? (Array.isArray(d.lines) ? d.lines.length : 1) : 1; quietUntil = Math.max(quietUntil, G.time + 1.5 + 2.8 * n); });
  G.on('challenge', () => { if (!(save.tips & TIP.challenges) && passT < 0) passT = G.time; });
  // round 3: Night Flight — peds.js 'pedhit' (every hit, cars included) on Tatsu while he waits at the stall
  G.on('pedhit', d => { if (job && job.kind === 'story' && job.idx === 3 && job.ped && d && d.ped === job.ped) job.pedHurt = true; });
  // round 3: the first time a bystander reports him (peds.js 'crime' with witnesses) and his first bare-handed swing
  G.on('crime', d => { if (d && (d.seen === true || (+d.seen || 0) > 0) && !(save.tips & TIP.report) && reportAt < 0) reportAt = G.time; });
  G.on('attack', d => { if (d && (d.weapon === 'fists' || !d.weapon) && !(save.tips & TIP.dojo) && dojoAt < 0) dojoAt = G.time; });
  G.on('crash', d => {
    if (!job || !d) return;
    const v = pv(); if (!v) return;
    if (d.vehicle !== v && d.other !== v) return;
    if (job.onCrash) job.onCrash(d.impulse || 0, d.vehicle === v ? d.other : d.vehicle);
  });
  G.on('crash', styleCrash);
  G.on('carjack', d => { if (job && job.kind === 'story' && job.van && d && d.vehicle === job.van) { tatsu('Following means behind it. Not in it.'); failJob('You took the van.'); } });
  G.on('exitVehicle', d => {
    if (!job || !job.needVeh || !d || !d.vehicle) return;
    if (wrecked(d.vehicle) && (!job.veh || job.veh === d.vehicle || (job.car && job.car === d.vehicle) || job.kind === 'story')) failJob('Your vehicle is wrecked.');
  });
  G.on('wasted', () => { if (job) failJob('Wasted.'); });
  G.on('busted', () => { if (job) failJob('Busted.'); });
  G.on('cash', () => { saveDirty = true; });
  G.on('start', () => {
    setTimeout(() => {
      if (!drove || G.sandbox || job || actBusy() || G.mode !== 'play') return;
      if (save.story < 4) G.toast('らーめん 辰', 'Tatsu has work for you — find 麺 on the map.', 4000);
      else if (chapterTwo()) G.toast('バー 灯台 Bar Lighthouse', 'Kiriko has work for you — find 霧 on the map.', 4000);
    }, 2500);
  });
  try { addEventListener('beforeunload', writeSave); addEventListener('pagehide', writeSave); } catch (e) { /* noop */ }
  ready = true;
}

export function update(dt) {
  if (!ready) return;
  blipN = 0; promptStr = null;
  if (G.mode !== 'play') { BLIPS.length = 0; updateMarkers(dt); if (chevron) chevron.visible = false; for (const c of CATS) c.grp.visible = false; vendNear = null; return; }
  // lingering mission vehicles: remove when out of sight and far away
  for (let i = lingering.length - 1; i >= 0; i--) {
    const L = lingering[i]; L.t += dt;
    if (L.v.removed || G.vehicles.indexOf(L.v) < 0) { lingering.splice(i, 1); continue; }
    if (pv() === L.v) { lingering.splice(i, 1); continue; }
    const cam = G.camera.position;
    if (L.t > 8 && dist2(L.v.pos.x, L.v.pos.z, cam.x, cam.z) > 140 * 140) { vehicles.removeVehicle(L.v); lingering.splice(i, 1); }
  }

  try { updateContact(dt); } catch (e) { console.warn('[missions] contact', e); }
  freeRoam(dt);
  if (endingAt >= 0 && G.time >= endingAt) { endingAt = -1; if (!job) showEnding(); }
  if (chapterAt >= 0 && G.time >= chapterAt) { chapterAt = -1; if (!job) chapterOneCard(); }
  try { updateCats(dt); updateStyle(dt); updateVending(dt, missionKeyBusy || !!promptStr); updateTips(dt); } catch (e) { console.warn('[missions] extras', e); }

  if (job) {
    job.t += dt;
    if (job.failAt != null && job.t >= job.failAt) { if (job.failLine) contactSay(job.failLine); failJob(job.failText || 'Failed.'); }
  }
  if (job) {
    // T: stop side jobs at once; story missions need a second press within 3 s
    if (G.input && !G.modal && G.input.actHit('job') && job.f0 !== G.frame) {
      if (job.kind === 'story') {
        if (abandonArm > 0) { contactSay(job.idx >= 4 ? 'Fine. I\'ll be at the bar. I\'m always at the bar.' : 'Fine. The stall\'s not going anywhere. Probably.'); failJob('Mission abandoned.'); }
        else { abandonArm = 3; G.toast('Abandon the mission?', 'Press T again to give up', 2600); }
      } else if (job.onStop) job.onStop(); else failJob('Stopped.');
    }
    if (abandonArm > 0) abandonArm -= dt;
  }
  if (job && job.tick) job.tick(dt);
  if (job) {
    // vehicle requirements
    const v = pv();
    const inRight = job.isInRightVeh ? job.isInRightVeh() : (job.veh ? v === job.veh : !!v);
    if (job.needVeh && !inRight) {
      footT += dt;
      if (footT > 20) {
        if (job.kind === 'story') { contactSay('Walking. Interesting choice.'); failJob('You left the vehicle too long.'); }
        else if (job.onStop) job.onStop(); else failJob('You left the vehicle.');
      } else if (footT > 1) job.progress = `Back in the vehicle: ${Math.ceil(20 - footT)} s`;
    } else footT = 0;
    if (job && job.needVeh && v && wrecked(v) && (job.veh ? v === job.veh : true)) failJob('Your vehicle is wrecked.');
    if (job && job.timer != null) {
      job.timer -= dt;
      if (job.timer <= 0) { job.timer = 0; if (job.onTimeout) job.onTimeout(); else failJob('Out of time.'); }
    }
  }

  // blips
  if (job && job.blips) job.blips();
  if (!job) {
    if (save.story < 4) blip(POI.ramen.x, POI.ramen.z, 'mission', TATSU + ' · ' + STORY_TITLES[save.story]);
    else if (chapterTwo() && kirikoOut) blip(kirikoOut.x, kirikoOut.z, 'mission', KIRIKO + ' · ' + STORY_TITLES[save.story] + ' (Bar Lighthouse)');
    if (!drove) { const sc = starterCar(); blip(sc ? sc.pos.x : POI.starterCar.x, sc ? sc.pos.z : POI.starterCar.z, 'target', 'Your car'); }
    blip(POI.race.x, POI.race.z, 'race', 'Canal Sprint' + (save.bestRace ? ' · best ' + fmtT(save.bestRace) : ''));
    for (const jc of jobCars) {
      const v = jc.v;
      if (v.removed || pv() === v || Math.hypot(v.pos.x - jc.x, v.pos.z - jc.z) > 6) continue;
      blip(v.pos.x, v.pos.z, jc.type === 'taxi' ? 'taxi' : 'courier', jc.type === 'taxi' ? 'Taxi (T: fares)' : 'Kei truck (T: parcels)');
    }
  }
  if (!job || job.kind !== 'story') blip(POI.garage.x, POI.garage.z, 'garage', 'Kagura Body Shop ¥3,000');
  catBlips();
  if (dojoBlipUntil > G.time || tipCur === 'dojo') { const d = dojo(); if (d) blip(d.door.x + d.door.nx * 1.5, d.door.z + d.door.nz * 1.5, 'shop', '武 Dojo · weapons', '#ff6a58'); }
  blip(POI.hospital.x, POI.hospital.z, 'hospital', POI.hospital.name, '#ff8a8a');
  blip(POI.koban.x, POI.koban.z, 'koban', POI.koban.name, '#7fa8ff');
  BLIPS.length = blipN;

  updateMarkers(dt);
  updateChevron(dt);

  saveT += dt;
  if (saveDirty && saveT > 5) { saveT = 0; writeSave(); }
}

/** For the HUD / minimap: [{x, z, kind, label, color}] (shared array, rebuilt every frame). */
export function getBlips() { return BLIPS; }

const OBJ = { title: '', text: '', timer: null, progress: null };
/** Current objective for the HUD or null: {title, text, timer (s) | null, progress: string | null} */
export function getObjective() {
  if (job) {
    OBJ.title = job.title; OBJ.text = job.text || ''; OBJ.timer = job.timer; OBJ.progress = job.progress || null;
    return OBJ;
  }
  if (G.mode !== 'play') return null;
  if (actBusy()) return null;   // a Time Attack / drift / pursuit / Demae run shows its own panel: no story nag on top of it
  OBJ.timer = null;
  if (!drove && !G.sandbox && !(save.story < 4 && pdist(POI.ramen.x, POI.ramen.z) < 30)) {
    OBJ.title = '灯町 Akarimachi'; OBJ.text = 'Walk to your car — follow the arrow.'; OBJ.progress = 'F — get in';
    return OBJ;
  }
  if (retryT > 0 && save.story < STORY_N) {
    OBJ.title = STORY_TITLES[save.story]; OBJ.text = 'Failed. Try again from here?'; OBJ.progress = `E / Enter — retry · ${Math.ceil(retryT)} s`;
    return OBJ;
  }
  if (G.sandbox) {
    OBJ.title = '自由 Free roam';
    OBJ.text = 'Try: the Tokyo Tower decks · the dojo (weapons) · TIME ATTACK gates · DRIFT zones · Hot Pursuit (koban) · shops with a lit OPEN sign';
    OBJ.progress = (!drove ? 'F — get in · ' : '') + 'K challenges · V photo · M map';
    return OBJ;
  }
  if (save.story < 4) {
    const near = pdist(POI.ramen.x, POI.ramen.z) < 30;
    OBJ.title = 'らーめん 辰 Tatsu';
    OBJ.text = near ? (pv() ? 'Park, get out (F) and walk up to the stall.' : 'Walk up to the stall and talk to Tatsu.') : 'Drive to Tatsu\'s ramen stall — follow the arrow.';
    OBJ.progress = `Job: ${STORY_TITLES[save.story]} · 麺 on the map (M)`;
    return OBJ;
  }
  if (chapterTwo() && contactRoom) {
    const inside = inRoom(contactRoom), near = kirikoOut && pdist(kirikoOut.x, kirikoOut.z) < 30;
    OBJ.title = 'バー 灯台 Kiriko 霧子';
    OBJ.text = inside ? 'Walk up to Kiriko and press E.' : near ? (pv() ? 'Park, get out (F) and walk into the bar.' : 'Walk into Bar Lighthouse — the door with the lit OPEN sign.')
      : 'Drive to Bar Lighthouse in Beni Alley — follow the arrow.';
    OBJ.progress = `Job: ${STORY_TITLES[save.story]} · 霧 on the map (M)`;
    return OBJ;
  }
  OBJ.title = '自由 Free roam';
  OBJ.text = 'Tokyo Tower decks · the dojo (weapons) · TIME ATTACK gates · DRIFT zones · Hot Pursuit (koban) · 競 Canal Sprint · T: side jobs';
  OBJ.progress = 'K challenges · V photo · walk into shops';
  return OBJ;
}

/** True while a story mission or side job is running. */
export function isBusy() { return !!job; }

/** Pause menu "New game": forget the save file and put progress, money and the opening back to the start. */
export function resetSave() {
  try { if (job) cleanupJob(); } catch (e) { job = null; }
  Object.assign(save, SAVE0);
  try { G.store && G.store.set(SAVE_KEY, null); } catch (e) { /* storage unavailable */ }
  drove = false; saveDirty = false;
  retryT = 0; endingAt = -1; chapterAt = -1; // no retry offer or story-complete card carried into the new game
  tipCur = null; tipGap = 0; firstDriveT = -1; passT = -1; playT = 0;
  reportAt = -1; dojoAt = -1; dojoBlipUntil = -1; walkT = 0; ownsWpn = false;
  dropContact(); if (mkKiriko) mkKiriko.hidden = true;
  G.money = money0;
  try { if (G.heat > 0) police.clearHeat(); } catch (e) { /* noop */ }
  G.emit('cash', { amount: 0, reason: 'New game', total: G.money });
  G.emit('newgame', {});
}
/** Tests: re-read the save file as a fresh load would (money, story, best times). */
export function _reloadSave() { Object.assign(save, SAVE0); loadSave(); if (save.money != null) G.money = save.money; drove = save.drove; return Object.assign({}, save); }
/** Tests: the running job (read only). */
export function _debug() { return { job, save, drove }; }

/** Tests / debug: start story mission n (0..7) right now, ignoring unlock order. */
export function debugStart(n) { if (job) cleanupJob(); const f = STORY_START[n | 0]; if (f) f(); return !!job; }

/** HUD: lucky-cat counter, driving-style state and the vending prompt (null when none). Shared object, do not keep. */
const _extras = { cats: 0, catsTotal: CAT_N, drift: 0, driftState: '', driftLast: 0, driftStateT: 0, nearT: 0, nearPay: NEAR_PAY, vend: null, hint: null };
export function getExtras() {
  _extras.cats = catCount(); _extras.catsTotal = CATS.length || CAT_N;
  _extras.drift = STYLE.driftT > 0.35 ? Math.floor(STYLE.drift / 10) * 10 : 0;
  _extras.driftState = STYLE.stateT > 0 ? STYLE.state : ''; _extras.driftLast = STYLE.last; _extras.driftStateT = STYLE.stateT;
  _extras.nearT = STYLE.nearT;
  _extras.vend = promptStr || (vendNear ? `E  飲み物を買う  Drink · ${yen(VEND_COST)}` : null);
  _extras.hint = G.mode !== 'play' ? null : tipCur ? TIP_TEXT[tipCur] : !job ? hintStr : null;
  _extras.tip = tipCur;
  return _extras;
}
/** Story progress: {done 0..8, chapter 1 | 2, next: title | null, contact: 'Tatsu' | 'Kiriko' | null}. Shared object. */
const _story = { done: 0, chapter: 1, next: null, contact: null };
export function getStory() {
  _story.done = save.story; _story.chapter = save.story < 4 ? 1 : 2;
  _story.next = save.story < STORY_N ? STORY_TITLES[save.story] : null;
  _story.contact = save.story < 4 ? 'Tatsu' : save.story < STORY_N ? 'Kiriko' : null;
  return _story;
}
/** Where Kiriko stands (null before she is placed): {x, z, y, room (id)}. */
export function getContact() { return contactPt && contactRoom ? { x: contactPt.x, z: contactPt.z, y: contactRoom.y, room: contactRoom.id, spawned: !!contactH } : null; }
/** Tests: tip state. */
export function _tips() { return { cur: tipCur, seen: save.tips, firstDriveT, text: tipCur ? TIP_TEXT[tipCur] : null }; }
/** Tests: cat positions and state. */
export function _cats() { return CATS.map(c => ({ x: +c.x.toFixed(2), z: +c.z.toFixed(2), name: c.name, got: !!((save.cats >> c.i) & 1), seen: !!((save.catsSeen >> c.i) & 1) })); }
